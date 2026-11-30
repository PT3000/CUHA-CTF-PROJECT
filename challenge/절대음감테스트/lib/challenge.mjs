// Server-only challenge state. Never import this module into a client component.
import { readSmallJson, RequestBodyError } from "./request-body.mjs";
import { sessionSecret } from "./server-secret.mjs";
import { isCorrectAnswer } from "./expected-answer.mjs";
const COOKIE = "pitch_session";
const TTL = 60 * 60 * 24;
const encoder = new TextEncoder();
const HINTS = [
  { at: 10, text: "hint1: 완벽한 귀가 없어도 좋다." },
  { at: 20, text: "hint2: 음계를 표현하는 방법은 도레미만 있는 것이 아니다." },
  { at: 30, text: "hint3: 힌트가 더 있을 줄 알았나요?" },
  { at: 50, text: "hint4: midiviewer..." },
];

function publicState(state) {
  return {
    ...state,
    hints: state.stage === 2 ? HINTS.filter(hint => state.attempts >= hint.at).map(hint => hint.text) : [],
    ...(state.complete ? { flag: flag() } : {}),
  };
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid cookie");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
}

async function key() {
  return crypto.subtle.importKey("raw", encoder.encode(sessionSecret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function readState(request) {
  const initial = { stage: 1, complete: false, attempts: 0 };
  const cookie = request.headers.get("cookie")?.split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!cookie || cookie.length > 1024) return initial;
  try {
    const [payload, signature, extra] = cookie.split(".");
    if (extra || !payload || !signature) return initial;
    if (!await crypto.subtle.verify("HMAC", await key(), fromBase64(signature), encoder.encode(payload))) return initial;
    const state = JSON.parse(new TextDecoder().decode(fromBase64(payload)));
    if (![1, 2].includes(state.stage) || typeof state.complete !== "boolean" || typeof state.exp !== "number" || state.exp <= Date.now() || (state.complete && state.stage !== 2)) return initial;
    // Cookies issued before attempt-based hints keep their existing progress.
    const attempts = state.attempts ?? 0;
    if (!Number.isSafeInteger(attempts) || attempts < 0) return initial;
    return { stage: state.stage, complete: state.complete, attempts };
  } catch { return initial; }
}

async function stateCookie(request, state) {
  const payload = toBase64(encoder.encode(JSON.stringify({ ...state, exp: Date.now() + TTL * 1000 })));
  const signature = toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", await key(), encoder.encode(payload))));
  return `${COOKIE}=${payload}.${signature}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}

function flag() { return process.env.CTF_FLAG; }

function json(data, status = 200, cookie) {
  const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(JSON.stringify(data), { status, headers });
}

export async function session(request) {
  const state = await readState(request);
  return json(publicState(state));
}

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

export async function answer(request) {
  if (!sameOrigin(request)) return json({ message: "같은 문제 화면에서 제출해 주세요." }, 403);
  if (!request.headers.get("content-type")?.includes("application/json")) return json({ message: "JSON 형식으로 제출해 주세요." }, 415);
  let input;
  try {
    input = await readSmallJson(request);
  } catch (error) {
    return json({ message: error instanceof RequestBodyError ? error.message : "입력을 확인해 주세요." }, error instanceof RequestBodyError ? error.status : 400);
  }
  if (!input || ![1, 2].includes(input.stage) || typeof input.answer !== "string" || input.answer.length > 100) return json({ message: "입력을 확인해 주세요." }, 400);
  const state = await readState(request);
  if (input.stage === 2 && state.stage !== 2) return json({ correct: false, ...publicState(state), message: "먼저 1단계를 완료해 주세요." }, 403);
  const value = input.answer.normalize("NFC").replace(/\s/g, "");
  if (!value) return json({ message: "답안을 입력해 주세요." }, 400);
  const attempted = {
    ...state,
    attempts: input.stage === 2 && !state.complete ? Math.min(Number.MAX_SAFE_INTEGER, state.attempts + 1) : state.attempts,
  };
  const correct = isCorrectAnswer(input.stage, value);
  if (!correct) return json({ correct, ...publicState(attempted), message: "빠진 음과 입력 순서를 다시 확인해 주세요." }, 200, input.stage === 2 ? await stateCookie(request, attempted) : undefined);
  const next = { ...attempted, stage: 2, complete: input.stage === 2 || state.complete };
  return json({ correct, ...publicState(next) }, 200, await stateCookie(request, next));
}

export async function reset(request) {
  if (!sameOrigin(request)) return json({ message: "같은 문제 화면에서 요청해 주세요." }, 403);
  return json(publicState({ stage: 1, complete: false, attempts: 0 }), 200, `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`);
}
