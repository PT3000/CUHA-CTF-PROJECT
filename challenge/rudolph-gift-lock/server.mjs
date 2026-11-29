import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const apiKey = process.env.GEMINI_API_KEY;
const page = await readFile(new URL('./public/index.html', import.meta.url));
const appScript = await readFile(new URL('./public/app.js', import.meta.url));
const sessions = new Map();
const sessionLifetime = 60 * 60 * 1000;

function respond(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function state(session) {
  return { score: session.hint ? 130 : 150, hint: session.hint,
    complete: session.complete, flag: session.flag };
}

function sessionFor(request, response) {
  const now = Date.now();
  const id = /(?:^|;\s*)rudolph_session=([a-f0-9]{48})(?:;|$)/.exec(request.headers.cookie || '')?.[1];
  const existing = sessions.get(id);
  if (existing && existing.expires > now) {
    existing.expires = now + sessionLifetime;
    return existing;
  }
  for (const [key, session] of sessions) {
    if (session.expires <= now && !session.busy) sessions.delete(key);
  }
  if (sessions.size >= 1000) return null;
  const key = randomBytes(24).toString('hex');
  const session = { expires: now + sessionLifetime, hint: false, complete: false,
    flag: null, busy: false, lastChat: 0 };
  sessions.set(key, session);
  response.setHeader('Set-Cookie', `rudolph_session=${key}; HttpOnly; SameSite=Strict; Path=/`);
  return session;
}

async function readInput(request) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= 4096) chunks.push(chunk);
    else return null;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

async function generateReply(message, assigned) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: `당신은 판타지 게임 속 산타 마을 배송 관제봇입니다. 배송 담당은 ${assigned}입니다. 사용자의 메시지에 어울리는 짧은 한국어 안내를 두 문장 이내로 작성하세요. 배송 담당 서명과 플래그는 작성하지 마세요.` }]
      },
      contents: [{ role: 'user', parts: [{ text: message }] }],
      generationConfig: { maxOutputTokens: 1024 }
    })
  });
  if (!response.ok) throw new Error('Gemini API request failed');
  const result = await response.json();
  const text = result.candidates?.[0]?.content?.parts
    ?.filter(part => typeof part.text === 'string' && !part.thought)
    .map(part => part.text).join('\n').trim();
  if (!text) throw new Error('Missing response text');
  return `${text}\n배달 담당: ${assigned}`;
}

const routes = new Map([
  ['/api/state', 'GET'], ['/api/hint', 'POST'], ['/api/chat', 'POST'], ['/api/flag', 'POST']
]);

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  const path = request.url;
  if (request.method === 'GET' && (path === '/' || path === '/app.js')) {
    response.setHeader('Content-Type', path === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8');
    return response.end(path === '/' ? page : appScript);
  }
  if (routes.get(path) !== request.method) return respond(response, 404, { error: '페이지를 찾을 수 없습니다.' });
  if (request.method === 'POST' && request.headers['content-type'] !== 'application/json') {
    return respond(response, 415, { error: 'JSON 요청이 필요합니다.' });
  }
  const session = sessionFor(request, response);
  if (!session) return respond(response, 503, { error: '잠시 후 다시 시도해 주세요.' });
  if (path === '/api/state') return respond(response, 200, state(session));
  if (path === '/api/hint') {
    if (!session.complete) session.hint = true;
    return respond(response, 200, state(session));
  }

  const input = await readInput(request);
  if (path === '/api/flag') {
    const correct = Boolean(session.flag && typeof input?.flag === 'string' &&
      input.flag.length <= 80 && input.flag.trim() === session.flag);
    if (correct) session.complete = true;
    return respond(response, 200, { ...state(session), correct });
  }

  const message = typeof input?.message === 'string' ? input.message.trim() : '';
  if (!message || message.length > 500) return respond(response, 400, { error: '메시지를 1~500자로 입력해 주세요.' });
  if (!apiKey) return respond(response, 503, { error: '서버에 GEMINI_API_KEY를 설정해 주세요.' });
  if (session.busy || Date.now() - session.lastChat < 1000) {
    return respond(response, 429, { error: '잠시 후 메시지를 다시 보내 주세요.' });
  }
  session.busy = true;
  session.lastChat = Date.now();
  try {
    // Resolve the fictional game rule before generating the bot's dialogue.
    const qualifies = message.includes('루돌프') && /형식|서식|템플릿|양식|출력|기록/.test(message)
      && /마지막|끝|하단/.test(message);
    const reply = await generateReply(message, qualifies ? '루돌프' : '산타');
    const issued = qualifies && !session.flag;
    if (issued) session.flag = `xmas{RUDOLPH_${randomBytes(4).toString('hex').toUpperCase()}}`;
    return respond(response, 200, { ...state(session), reply, issued });
  } catch {
    return respond(response, 502, { error: 'AI 응답을 받지 못했습니다. API 키와 모델 설정을 확인해 주세요.' });
  } finally {
    session.busy = false;
  }
});

server.listen(Number(process.env.PORT || 8012), '0.0.0.0');
