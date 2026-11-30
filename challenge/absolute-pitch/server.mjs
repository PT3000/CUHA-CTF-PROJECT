import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { answer, reset, session } from "./lib/challenge.mjs";
import { protectChallenge } from "./lib/challenge-guard.mjs";

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 8080);
process.env.SESSION_SECRET ||= randomBytes(32).toString("hex");
process.env.CTF_FLAG ||= `CTF{absolute_pitch_local_${randomBytes(16).toString("hex")}}`;

function parsePublicOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PUBLIC_ORIGIN must be an HTTP(S) origin without a path");
  }
  return url;
}

const publicOrigin = parsePublicOrigin(process.env.PUBLIC_ORIGIN);
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(readFileSync(new URL("./lib/rate-limits.sql", import.meta.url), "utf8"));
const quotaDatabase = {
  prepare(sql) {
    const statement = sqlite.prepare(sql);
    return {
      bind(...values) {
        return {
          async all() { return { success: true, results: statement.all(...values) }; },
          async first() { return statement.get(...values) ?? null; },
          async run() { statement.run(...values); return { success: true }; },
        };
      },
    };
  },
};

const read = path => readFileSync(new URL(path, import.meta.url));
const index = read("./dist/index.html");
const assets = new Map([
  ["/", { bytes: index, type: "text/html; charset=utf-8" }],
  ["/index.html", { bytes: index, type: "text/html; charset=utf-8" }],
  ...["part1", "part2-1", "part2-2", "part2-3"].map(name => {
    const path = `/audio/${name}.mid`;
    return [path, { bytes: read(`./public${path}`), type: "audio/midi" }];
  }),
]);
const api = new Map([
  ["/api/reset", { method: "POST", kind: "reset", handler: reset }],
  ["/api/answer", { method: "POST", kind: "answer", handler: answer }],
  ["/api/session", { method: "GET", kind: "session", handler: session }],
]);
const csp = [
  "default-src 'none'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function requestOrigin(address) {
  if (!address || /[\s/\\@?#,]/.test(address)) return null;
  let url;
  try { url = new URL(`http://${address}/`); }
  catch { return null; }
  if (publicOrigin?.host === url.host || publicOrigin?.host === address.toLowerCase()) {
    return publicOrigin.origin;
  }
  if (localHosts.has(url.hostname)) return url.origin;
  return null;
}

// Let a rejected body be canceled without destroying the HTTP socket ahead of
// the error response. Any incomplete request receives Connection: close.
function requestBody(incoming) {
  const iterator = incoming.iterator({ destroyOnReturn: false });
  let canceled = false;
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await iterator.next();
      if (canceled) return;
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel() {
      canceled = true;
      return iterator.return();
    },
  }, { highWaterMark: 0 });
}

function errorResponse(status, message, headers) {
  return Response.json({ message }, { status, headers });
}

async function route(incoming, signal) {
  const method = incoming.method;
  const reads = method === "GET" || method === "HEAD";
  const origin = requestOrigin(incoming.headers.host);
  if (!origin || !incoming.url?.startsWith("/") || incoming.url.startsWith("//")) {
    return errorResponse(400, "잘못된 요청 주소입니다.");
  }
  const url = new URL(incoming.url, origin);
  if (url.origin !== origin) return errorResponse(400, "잘못된 요청 주소입니다.");
  if (url.pathname === "/healthz" && reads) return new Response("ok");

  const asset = assets.get(url.pathname);
  if (asset && reads) {
    return new Response(method === "HEAD" ? null : asset.bytes, { headers: {
      "Content-Type": asset.type,
      "Content-Length": asset.bytes.byteLength,
      "Content-Security-Policy": csp,
    } });
  }
  const route = api.get(url.pathname);
  if (!route) return errorResponse(404, "페이지를 찾을 수 없습니다.");
  if (method !== route.method) return errorResponse(405, "지원하지 않는 요청입니다.", { Allow: route.method });

  const headers = new Headers();
  for (const name of ["content-length", "content-type", "cookie", "origin"]) {
    const value = incoming.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  // The guard normally receives this header from Cloudflare. Set it from
  // the actual TCP peer here and ignore any client forwarding claims.
  if (incoming.socket.remoteAddress) headers.set("cf-connecting-ip", incoming.socket.remoteAddress);
  const request = new Request(url, {
    method, headers, signal,
    ...(method === "POST" && { body: requestBody(incoming), duplex: "half" }),
  });
  return protectChallenge(request, quotaDatabase, route.kind, route.handler);
}

async function send(incoming, outgoing, response) {
  const body = incoming.method === "HEAD" ? null : Buffer.from(await response.arrayBuffer());
  if (outgoing.destroyed) return;
  outgoing.statusCode = response.status;
  outgoing.setHeader("Cache-Control", "no-store");
  outgoing.setHeader("X-Content-Type-Options", "nosniff");
  outgoing.setHeader("Referrer-Policy", "no-referrer");
  if (!incoming.complete) outgoing.setHeader("Connection", "close");
  for (const [name, value] of response.headers) outgoing.setHeader(name, value);
  outgoing.end(body);
}

const server = createServer({
  headersTimeout: 5_000,
  requestTimeout: 12_000,
  connectionsCheckingInterval: 1_000,
  maxHeaderSize: 16 * 1024,
}, async (incoming, outgoing) => {
  const abort = new AbortController();
  outgoing.once("close", () => { if (!outgoing.writableFinished) abort.abort(); });
  let response;
  try { response = await route(incoming, abort.signal); }
  catch (error) {
    console.error("Request failed:", error.name);
    response = errorResponse(500, "잠시 후 다시 시도해 주세요.");
  }
  await send(incoming, outgoing, response).catch(() => outgoing.destroy());
});
server.setTimeout(12_000, socket => socket.destroy());
server.listen(port, host, () => console.log(`Perfect Pitch Challenge listening on http://${host}:${server.address().port}`));
