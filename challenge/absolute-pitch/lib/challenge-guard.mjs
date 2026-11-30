import { ANSWER_POLICY, API_POLICY, consumeQuota, pruneQuotas, requestIdentities } from "./rate-limit.mjs";
import { discardBody } from "./request-body.mjs";

function refusal(request, status, seconds, message) {
  discardBody(request);
  return Response.json({ message, retryAfterSeconds: seconds }, { status, headers: {
    "Retry-After": String(seconds), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } });
}

export function createChallengeGuard({ now = Date.now } = {}) {
  // This bounded cache can only reject. D1 is always required to grant access.
  const blocked = new Map();
  let unavailableUntil = 0;
  function remember(key, until) {
    if (blocked.size >= 2048) blocked.delete(blocked.keys().next().value);
    blocked.set(key, until);
  }
  return async function protect(request, db, kind, handler) {
    const time = now();
    if (!db || time < unavailableUntil) return refusal(request, 503, 10, "잠시 후 다시 시도해 주세요.");
    let keys;
    let deadline;
    try {
      keys = await requestIdentities(request);
      const scopes = kind === "answer" ? ["answer"] : ["api"];
      const remaining = Math.max(0, ...scopes.flatMap(scope => keys.map(key => (blocked.get(`${scope}:${key}`) ?? 0) - time)));
      if (remaining > 0) return refusal(request, 429, Math.ceil(remaining / 1000), "요청이 너무 잦습니다. 표시된 시간이 지난 뒤 다시 시도해 주세요.");
      const admission = async () => {
        // Reset/session traffic has a separate budget. Answer submission uses
        // only its cooldown, with no cumulative attempt ceiling.
        for (const scope of scopes) {
          const policy = scope === "answer" ? ANSWER_POLICY : API_POLICY;
          for (const key of keys) {
            const bucket = `${scope}:${key}`;
            const result = await consumeQuota(db, bucket, policy, time);
            if (!result.allowed) {
              remember(bucket, time + result.retryAfterSeconds * 1000);
              return result;
            }
          }
        }
        await pruneQuotas(db, time);
        return { allowed: true, retryAfterSeconds: 0 };
      };
      const result = await Promise.race([admission(), new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error("Admission timeout")), 5000);
      })]);
      if (!result.allowed) return refusal(request, 429, result.retryAfterSeconds, "요청이 너무 잦습니다. 표시된 시간이 지난 뒤 다시 시도해 주세요.");
    } catch {
      unavailableUntil = now() + 10_000;
      return refusal(request, 503, 10, "잠시 후 다시 시도해 주세요.");
    } finally { clearTimeout(deadline); }
    if (kind === "answer") for (const key of keys) remember(`answer:${key}`, time + ANSWER_POLICY.gapMs);
    else discardBody(request);
    const response = await handler(request);
    if (kind === "answer") response.headers.set("X-Answer-Cooldown", String(ANSWER_POLICY.gapMs / 1000));
    return response;
  };
}

export const protectChallenge = createChallengeGuard();
