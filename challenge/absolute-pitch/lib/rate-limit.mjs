import { isIP } from "node:net";
import { sessionSecret } from "./server-secret.mjs";

const DAY = 86_400_000;
export const ANSWER_POLICY = Object.freeze({ gapMs: 2000 });
export const API_POLICY = Object.freeze({ gapMs: 0, windowMs: 60_000, windowLimit: 120, dayLimit: 5000 });

// A conditional write owns admission. No read/then-write race, cookie state, or
// isolate-local allowance can grant a request across concurrent Workers.
const ADMIT = `INSERT INTO challenge_rate_limits
  (key, next_allowed_at, window_ends_at, window_count, day_ends_at, day_count)
  VALUES (?1, ?2 + ?3, ?2 + ?4, 1, ?2 + ?6, 1)
  ON CONFLICT(key) DO UPDATE SET
    next_allowed_at = ?2 + ?3,
    window_ends_at = CASE WHEN window_ends_at <= ?2 THEN ?2 + ?4 ELSE window_ends_at END,
    window_count = CASE WHEN window_ends_at <= ?2 THEN 1 ELSE window_count + 1 END,
    day_ends_at = CASE WHEN day_ends_at <= ?2 THEN ?2 + ?6 ELSE day_ends_at END,
    day_count = CASE WHEN day_ends_at <= ?2 THEN 1 ELSE day_count + 1 END
  WHERE next_allowed_at <= ?2
    AND (?5 IS NULL OR window_ends_at <= ?2 OR window_count < ?5)
    AND (?7 IS NULL OR day_ends_at <= ?2 OR day_count < ?7)
  RETURNING next_allowed_at, window_ends_at, window_count, day_ends_at, day_count`;

export async function consumeQuota(db, key, policy, now = Date.now()) {
  if (!db) throw new Error("Rate limit database is required");
  const result = await db.prepare(ADMIT).bind(key, now, policy.gapMs, policy.windowMs ?? 0, policy.windowLimit ?? null, policy.dayLimit == null ? 0 : DAY, policy.dayLimit ?? null).all();
  if (!result.success) throw new Error("Rate limit write failed");
  if (result.results.length) return { allowed: true, retryAfterSeconds: 0 };
  const state = await db.prepare("SELECT next_allowed_at, window_ends_at, window_count, day_ends_at, day_count FROM challenge_rate_limits WHERE key = ?").bind(key).first();
  const until = Math.max(now + 1000, state?.next_allowed_at ?? 0,
    policy.windowLimit != null && state?.window_count >= policy.windowLimit ? state.window_ends_at : 0,
    policy.dayLimit != null && state?.day_count >= policy.dayLimit ? state.day_ends_at : 0);
  return { allowed: false, retryAfterSeconds: Math.ceil((until - now) / 1000) };
}

export function networkIdentity(value) {
  if (!value || value.length > 64) return "unknown-network";
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6 || value.includes("%")) return "unknown-network";
  const canonical = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const [left, right] = canonical.split("::");
  const front = left ? left.split(":") : [];
  const back = right ? right.split(":") : [];
  const words = right === undefined ? front : [...front, ...Array(8 - front.length - back.length).fill("0"), ...back];
  const numbers = words.map(word => parseInt(word, 16));
  if (numbers.slice(0, 5).every(n => n === 0) && numbers[5] === 0xffff) {
    return [numbers[6] >> 8, numbers[6] & 255, numbers[7] >> 8, numbers[7] & 255].join(".");
  }
  // IPv6 privacy-address rotation within a normal subnet does not reset quotas.
  return numbers.slice(0, 4).map(n => n.toString(16)).join(":") + "::/64";
}

export async function requestIdentities(request) {
  // Cloudflare supplies CF-Connecting-IP. Never use client-selected forwarding
  // headers or a cookie. Missing identity shares a restrictive fallback bucket.
  const identities = ["ip:" + networkIdentity(request.headers.get("cf-connecting-ip"))];
  const account = request.headers.get("oai-authenticated-user-id");
  // Sites supplies this optional identity. It supplements, never replaces, IP.
  if (account && account.length <= 256) identities.push("account:" + account);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(sessionSecret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Promise.all(identities.map(async identity => {
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode("rate-limit:v1:" + identity)));
    return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
  }));
}

export async function pruneQuotas(db, now) {
  // Indexed, bounded cleanup; active windows are never deleted.
  const result = await db.prepare("DELETE FROM challenge_rate_limits WHERE key IN (SELECT key FROM challenge_rate_limits WHERE day_ends_at <= ? AND window_ends_at <= ? AND next_allowed_at <= ? LIMIT 64)").bind(now, now, now).run();
  if (!result.success) throw new Error("Rate limit cleanup failed");
}
