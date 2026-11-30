export const MAX_BODY_BYTES = 4096;
export const BODY_TIMEOUT_MS = 5000;

export class RequestBodyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Do not wait for cancellation: an uncooperative sender must not hold a response open.
export function discardBody(request) {
  if (request.body && !request.body.locked) void request.body.cancel().catch(() => {});
}

export async function readSmallJson(request, { maxBytes = MAX_BODY_BYTES, timeoutMs = BODY_TIMEOUT_MS } = {}) {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    discardBody(request);
    throw new RequestBodyError(413, "입력 내용이 너무 깁니다.");
  }
  if (!request.body) throw new RequestBodyError(400, "입력을 확인해 주세요.");
  const reader = request.body.getReader();
  const deadline = performance.now() + timeoutMs;
  let finished = false;
  let succeeded = false;
  let timer;
  let onAbort;
  try {
    const expired = () => new RequestBodyError(408, "입력 전송 시간이 초과되었습니다. 다시 제출해 주세요.");
    const read = async () => {
      const chunks = [];
      let length = 0;
      while (!finished) {
        if (performance.now() >= deadline) throw expired();
        const { done, value } = await reader.read();
        if (finished) throw expired();
        if (done) break;
        length += value.byteLength;
        if (length > maxBytes) throw new RequestBodyError(413, "입력 내용이 너무 깁니다.");
        chunks.push(value);
      }
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
      catch { throw new RequestBodyError(400, "입력을 확인해 주세요."); }
    };
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(expired()), timeoutMs); });
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(expired());
      request.signal.addEventListener("abort", onAbort, { once: true });
      if (request.signal.aborted) onAbort();
    });
    const result = await Promise.race([read(), timeout, aborted]);
    succeeded = true;
    return result;
  } finally {
    finished = true;
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
    if (!succeeded) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
