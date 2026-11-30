import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_NAME = 'sound_escape_session';
const MIME = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.opus': 'audio/ogg', '.flac': 'audio/flac' };
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/illustrated-room.css', ['illustrated-room.css', 'text/css; charset=utf-8']],
  ['/winter-study-animated.webp', ['winter-study-animated.webp', 'image/webp']],
  ['/winter-study-animated-closed.webp', ['winter-study-animated-closed.webp', 'image/webp']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);
const NOTE_SPOTS = ['rug', 'tree-gift', 'desk-second', 'orange-book', 'bookcase-left'];
const SONG_CARD_WORDS = [
  '가수', '가사', '제목', '연도',
  '연도', '제목', '가사', '가수',
  '가수', '가사', '연도', '제목',
  '제목', '가사', '가수', '연도'
];
const SONG_BOARD_HEIGHT = 232 / 360;
// The proportions match the two ink marks drawn on the illustrated card.
const BOOKMARK_INK_ENDS = [[-.29, -.29], [.29, .16]];
// The order describes the room layout, not the solution.
const EMOJIS = [
  { id: 'clock', symbol: '🕰️', label: '탁상시계' },
  { id: 'star', symbol: '⭐', label: '별 장식' },
  { id: 'books', symbol: '📚', label: '책장' },
  { id: 'cup', symbol: '☕', label: '커피잔' },
  { id: 'snowflake', symbol: '❄️', label: '눈꽃 장식' },
  { id: 'jingle-bells', symbol: '🔔', label: '트리에 달린 방울' },
  { id: 'candy-cane', symbol: '🍬', label: '지팡이 사탕' },
  { id: 'moon', symbol: '🌙', label: '달 전등' },
  { id: 'heart', symbol: '❤️', label: '하트 장식' },
  { id: 'golden-bell', symbol: '🔔', label: '황금종' }
];

export function normalizeAnswer(value) {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\s\p{P}\p{S}]/gu, '');
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function validClipDuration(value) {
  return Number.isFinite(value) && value >= 1 && value <= 60;
}

function clipDuration(config, track) {
  return track.durationSeconds ?? config.clipSeconds;
}

function validateConfig(config) {
  if (!config || !Array.isArray(config.tracks) || config.tracks.length !== 5) throw new Error('game.json에는 다섯 곡이 필요합니다.');
  for (const spot of NOTE_SPOTS) {
    const note = config.roomNotes?.[spot];
    if (typeof note?.title !== 'string' || !note.title.trim() || typeof note.text !== 'string' || !note.text.trim()) {
      throw new Error(`game.json의 roomNotes.${spot}에 메모 제목과 본문을 설정해 주세요.`);
    }
  }
  const { reading, pose } = config.songCard ?? {};
  if (!Array.isArray(reading) || reading.length !== 4 || reading.some(entry =>
    !Array.isArray(entry) || !Number.isInteger(entry[0]) || entry[0] < 0 || entry[0] >= SONG_CARD_WORDS.length || typeof entry[1] !== 'string' || !entry[1].trim()
  ) || new Set(reading.map(([index]) => index)).size !== 4) {
    throw new Error('game.json의 songCard.reading에 서로 다른 네 칸과 읽을 단어를 설정해 주세요.');
  }
  if (![pose?.x, pose?.y, pose?.angle].every(Number.isFinite) || pose.x < 22 || pose.x > 78 || pose.y < 22 || pose.y > 78 || Math.abs(pose.angle) > 180) {
    throw new Error('game.json의 songCard.pose에 책갈피 위치와 각도를 설정해 주세요.');
  }
  const ids = new Set(EMOJIS.map(item => item.id));
  if (!Array.isArray(config.emojiSequence) || config.emojiSequence.length !== 4 || new Set(config.emojiSequence).size !== 4 || config.emojiSequence.some(id => !ids.has(id))) throw new Error('이모지 정답은 서로 다른 유효한 ID 네 개여야 합니다.');
  if (config.hint != null && (typeof config.hint !== 'string' || !config.hint.trim())) throw new Error('힌트는 비어 있지 않은 문자열 또는 null이어야 합니다.');
  if (!Array.isArray(config.finalAnswers) || !config.finalAnswers.length) throw new Error('최종 정답을 설정해 주세요.');
  config.tracks.forEach((track, index) => {
    if (track.id !== index + 1 || !['local', 'youtube'].includes(track.kind)) throw new Error('음원 ID/종류를 확인해 주세요.');
    if (index < 4 && (!Array.isArray(track.aliases) || !track.aliases.length)) throw new Error('1~4번 곡에 허용 정답을 설정해 주세요.');
    if (!Number.isFinite(track.startSeconds) || track.startSeconds < 0) throw new Error('시작 시각은 0 이상의 초 단위 숫자여야 합니다.');
    if (track.durationSeconds !== undefined && !validClipDuration(track.durationSeconds)) throw new Error('곡별 재생 구간은 1~60초 사이의 숫자여야 합니다.');
    if (track.kind === 'youtube' && track.videoId && !/^[A-Za-z0-9_-]{11}$/.test(track.videoId)) throw new Error('유튜브 영상 ID를 확인해 주세요.');
  });
  for (const list of [...config.tracks.slice(0, 4).map(track => track.aliases), config.finalAnswers]) {
    if (list.some(answer => typeof answer !== 'string' || !normalizeAnswer(answer))) throw new Error('비어 있는 정답은 사용할 수 없습니다.');
  }
  if (!validClipDuration(config.clipSeconds)) throw new Error('기본 재생 구간은 1~60초 사이의 숫자여야 합니다.');
  for (const name of ['answerMs', 'emojiMs', 'finalMs']) {
    if (!Number.isFinite(config.cooldowns?.[name]) || config.cooldowns[name] < 0) throw new Error('재시도 대기 시간을 확인해 주세요.');
  }
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readCookie(header) {
  if (typeof header !== 'string') return null;
  const entry = header.split(';').map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
  const value = entry?.slice(COOKIE_NAME.length + 1);
  return /^[a-f0-9]{64}$/.test(value ?? '') ? value : null;
}

function checkMediaRequestContext(req, { allowDocumentNavigation = false } = {}) {
  // Browser hints deter navigation and hotlinking; they are not DRM or proof
  // of a trusted client. A same-session Network request can still be replayed.
  const site = req.headers['sec-fetch-site'];
  const destination = req.headers['sec-fetch-dest'];
  const documentNavigation = allowDocumentNavigation &&
    req.headers['sec-fetch-mode'] === 'navigate' && destination === 'document';
  if ((site && site !== 'same-origin' && !(documentNavigation && site === 'none')) ||
      (req.headers['sec-fetch-mode'] === 'navigate' && !documentNavigation) ||
      (destination && !['audio', 'empty'].includes(destination) && !documentNavigation)) {
    throw new HttpError(403, 'media_context_required', '게임 안에서 음원을 재생해 주세요.');
  }
  for (const name of ['origin', 'referer']) {
    const value = req.headers[name];
    if (!value) continue;
    let source;
    try { source = new URL(value); } catch {}
    if (!source || !['http:', 'https:'].includes(source.protocol) || source.host !== req.headers.host) {
      throw new HttpError(403, 'media_context_required', '같은 게임 화면에서 음원을 재생해 주세요.');
    }
  }
  return documentNavigation;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'json_required', 'JSON 형식으로 요청해 주세요.');
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) throw new HttpError(413, 'body_too_large', '입력 내용이 너무 깁니다.');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'invalid_json', '입력 형식을 확인해 주세요.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'invalid_json', '입력 형식을 확인해 주세요.');
  return body;
}

function answerFrom(body) {
  if (typeof body.answer !== 'string' || body.answer.length > 160 || !body.answer.trim()) throw new HttpError(400, 'invalid_answer', '정답을 입력해 주세요.');
  return normalizeAnswer(body.answer);
}

function createRoomProgress(revision = 0) {
  return { revision, discovered: new Set(), bookmarkTaken: false, cardSolved: false };
}

function songCardFor(room, { reading, pose }) {
  const words = [...SONG_CARD_WORDS];
  if (!room.cardSolved) return { words };
  for (const [index, word] of reading) words[index] = word;
  const text = reading.map(([, word], index) => `${index + 1}장${index ? ':' : ''} ${word}`).join('\n');
  return { words, clue: { title: '금고의 힌트 2', text }, pose };
}

function bookmarkFits({ x, y, angle }, target) {
  const radians = (angle - target.angle) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const shiftX = (x - target.x) / 100;
  const shiftY = (y - target.y) / 100 * SONG_BOARD_HEIGHT;
  return BOOKMARK_INK_ENDS.every(([inkX, yProportion]) => {
    const inkY = yProportion * SONG_BOARD_HEIGHT;
    const differenceX = shiftX + (cos - 1) * inkX - sin * inkY;
    const differenceY = shiftY + sin * inkX + (cos - 1) * inkY;
    return Math.hypot(differenceX, differenceY) <= .032;
  });
}

export async function createGameServer(options = {}) {
  const rootDir = options.rootDir ?? APP_ROOT;
  const dataDir = path.resolve(options.dataDir ?? process.env.SOUND_ESCAPE_DATA_DIR ?? path.join(rootDir, 'data'));
  const config = options.config ?? JSON.parse(await readFile(path.join(dataDir, 'game.json'), 'utf8'));
  validateConfig(config);
  const roomNotes = new Map(NOTE_SPOTS.map(spot => [spot, config.roomNotes[spot]]));
  const hintAvailable = Boolean(config.hint);
  const sqlQuizAliases = Array.isArray(config.sqlQuizAliases) ? config.sqlQuizAliases : [];
  const now = options.now ?? Date.now;
  const flag = options.flag ?? process.env.FLAG ?? 'flag{test1}';
  const secureCookies = options.secureCookies ?? process.env.COOKIE_SECURE === '1';
  const ttl = options.sessionTtlMs ?? Number(process.env.SESSION_TTL_SECONDS ?? 21600) * 1000;
  if (!Number.isFinite(ttl) || ttl < 1000) throw new Error('SESSION_TTL_SECONDS를 확인해 주세요.');
  const mediaDir = path.join(dataDir, 'media');
  const sessions = new Map();
  const sessionLimit = options.sessionLimit ?? 10000;
  let cleanupAt = 0;

  async function mediaFile(track) {
    if (track.kind !== 'local' || typeof track.file !== 'string' || !track.file) return null;
    const base = path.resolve(mediaDir, track.file);
    if (!base.startsWith(`${mediaDir}${path.sep}`)) return null;
    const candidates = path.extname(base) ? [base] : Object.keys(MIME).map(ext => base + ext);
    for (const filename of candidates) {
      if (!MIME[path.extname(filename).toLowerCase()]) continue;
      try { const info = await stat(filename); if (info.isFile() && info.size > 0) return { filename, info }; } catch {}
    }
    return null;
  }

  async function trackReady(track) {
    return track.kind === 'youtube' ? Boolean(track.videoId) : Boolean(await mediaFile(track));
  }

  function getSession(req, res) {
    if (now() >= cleanupAt) {
      for (const [id, session] of sessions) if (session.expiresAt <= now()) sessions.delete(id);
      cleanupAt = now() + 60000;
    }
    const id = readCookie(req.headers.cookie);
    let session = id && sessions.get(id);
    if (session && session.expiresAt <= now()) { sessions.delete(id); session = null; }
    if (!session) {
      if (sessions.size >= sessionLimit) throw new HttpError(503, 'session_capacity', '잠시 후 다시 접속해 주세요.');
      const nextId = randomBytes(32).toString('hex');
      session = { id: nextId, csrfToken: randomBytes(32).toString('hex'), started: false, solved: 0, completed: false, hintUnlocked: false, deviceProgress: 0, deviceRevision: 0, room: createRoomProgress(), audioTokens: {}, retries: { answerMs: 0, emojiMs: 0, finalMs: 0 }, expiresAt: now() + ttl };
      sessions.set(nextId, session);
      res.setHeader('Set-Cookie', `${COOKIE_NAME}=${nextId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttl / 1000)}${secureCookies ? '; Secure' : ''}`);
    }
    session.expiresAt = now() + ttl;
    return session;
  }

  function stageOf(session) { return session.completed ? 6 : !session.started ? 0 : session.solved + 1; }

  async function publicState(session) {
    const stage = stageOf(session);
    const result = {
      stage, solved: session.solved, started: session.started, completed: session.completed,
      csrfToken: session.csrfToken, emojis: EMOJIS, hintAvailable, hintUnlocked: session.hintUnlocked, deviceProgress: session.deviceProgress,
      room: { revision: session.room.revision, discovered: [...session.room.discovered], bookmarkTaken: session.room.bookmarkTaken },
      cooldowns: Object.fromEntries(Object.entries(session.retries).map(([name, until]) => [name, Math.max(0, until - now())]))
    };
    if (result.hintUnlocked) result.hint = config.hint;
    if (result.completed) result.flag = flag;
    result.tracks = await Promise.all(config.tracks.filter(track => track.id <= Math.min(5, stage)).map(async track => ({ id: track.id, kind: track.kind, ready: await trackReady(track), durationSeconds: clipDuration(config, track) })));
    return result;
  }

  function headers(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://www.youtube.com https://s.ytimg.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com; media-src 'self' blob:; connect-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; frame-src https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
  }

  function json(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  }

  function showTrackTitle(req, res, track) {
    const title = escapeHtml(track.title ?? '음원');
    const page = Buffer.from(`<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} · 방탈출</title><link rel="stylesheet" href="/styles.css"></head>
<body><main style="max-width:720px;margin:12vh auto;padding:32px 24px"><p class="eyebrow">${track.id}단계 음원</p><h1 style="margin:12px 0 28px;overflow-wrap:anywhere">${title}</h1><a href="/">방으로 돌아가기</a></main></body></html>`, 'utf8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': page.length, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    res.end(req.method === 'HEAD' ? undefined : page);
  }

  async function checkCooldown(res, session, type) {
    const remaining = Math.max(0, session.retries[type] - now());
    if (!remaining) return false;
    res.setHeader('Retry-After', String(Math.ceil(remaining / 1000)));
    json(res, 429, { error: 'cooldown', message: '잠시 기다린 뒤 다시 시도해 주세요.', retryAfterMs: remaining, state: await publicState(session) });
    return true;
  }

  async function checkFinalStage(session) {
    if (!session.started || session.solved !== 4 || session.completed) throw new HttpError(403, 'stage_locked', '앞선 네 문제를 먼저 풀어 주세요.');
  }

  function checkSafeStage(session) {
    if (!session.started || session.completed) throw new HttpError(403, 'stage_locked', '방에 입장해 게임을 진행하는 동안 금고를 조작할 수 있습니다.');
  }

  async function serveAudio(req, res, track, file) {
    if (!file) throw new HttpError(404, 'audio_not_ready', '아직 음원이 연결되지 않았습니다.');
    const size = file.info.size;
    const extension = path.extname(file.filename).toLowerCase();
    const filename = encodeURIComponent(`${track.id}단계 음원${extension}`);
    const baseHeaders = { 'Content-Type': MIME[extension], 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'Content-Disposition': `inline; filename="stage-${track.id}${extension}"; filename*=UTF-8''${filename}` };
    let start = 0, end = size - 1, partial = false;
    if (req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2])) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
      if (match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1; }
      else { const count = Number(match[2]); start = Math.max(0, size - count); }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); res.end(); return; }
      partial = true;
    }
    res.writeHead(partial ? 206 : 200, { ...baseHeaders, 'Content-Length': end - start + 1, ...(partial ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    if (req.method === 'HEAD') { res.end(); return; }
    const stream = createReadStream(file.filename, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    headers(res);
    let session;
    try {
      const url = new URL(req.url, 'http://localhost');
      const route = url.pathname;
      if (STATIC_FILES.has(route) && ['GET', 'HEAD'].includes(req.method)) {
        const [filename, type] = STATIC_FILES.get(route);
        const content = await readFile(path.join(rootDir, 'static', filename));
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
        res.end(req.method === 'HEAD' ? undefined : content);
        return;
      }
      if (route === '/healthz' && req.method === 'GET') { json(res, 200, { ok: true }); return; }
      if (!route.startsWith('/api/')) throw new HttpError(404, 'not_found', '찾을 수 없습니다.');
      if (!['GET', 'HEAD', 'POST'].includes(req.method)) throw new HttpError(405, 'method_not_allowed', '허용되지 않은 요청입니다.');
      session = getSession(req, res);
      if (req.method === 'POST') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'invalid_origin', '같은 사이트에서 요청해 주세요.');
        if (!safeEqual(req.headers['x-csrf-token'], session.csrfToken)) throw new HttpError(403, 'invalid_csrf', '페이지를 새로고침한 뒤 다시 시도해 주세요.');
      }
      if (route === '/api/state' && req.method === 'GET') { json(res, 200, await publicState(session)); return; }
      const trackMatch = /^\/api\/(tracks|audio)\/([1-5])$/.exec(route);
      if (trackMatch && ['GET', 'HEAD'].includes(req.method)) {
        const titleNavigation = checkMediaRequestContext(req, { allowDocumentNavigation: trackMatch[1] === 'audio' });
        const id = Number(trackMatch[2]);
        if (!session.started || id > Math.min(5, stageOf(session))) throw new HttpError(403, 'track_locked', '아직 열리지 않은 음원입니다.');
        const track = config.tracks[id - 1];
        const ready = await trackReady(track);
        if (trackMatch[1] === 'tracks') {
          const durationSeconds = clipDuration(config, track);
          const result = { id, kind: track.kind, ready, durationSeconds, startSeconds: track.startSeconds, endSeconds: track.startSeconds + durationSeconds };
          if (ready) {
            if (track.kind === 'youtube') result.videoId = track.videoId;
            else {
              // Keep the grant stable for repeat plays and byte-range requests.
              const token = session.audioTokens[id] ??= randomBytes(24).toString('hex');
              result.audioUrl = `/api/audio/${id}?token=${token}`;
            }
          } else result.message = '아직 음원이 연결되지 않았습니다.';
          json(res, 200, result);
        } else {
          if (track.kind !== 'local') throw new HttpError(404, 'not_found', '이 음원은 외부 플레이어에서 재생합니다.');
          const token = url.searchParams.get('token');
          if (!/^[a-f0-9]{48}$/.test(token ?? '') || !safeEqual(token, session.audioTokens[id])) {
            throw new HttpError(403, 'media_token_required', '게임 안에서 음원을 다시 선택해 주세요.');
          }
          if (titleNavigation) {
            if (!ready) throw new HttpError(404, 'audio_not_ready', '아직 음원이 연결되지 않았습니다.');
            showTrackTitle(req, res, track);
          } else await serveAudio(req, res, track, await mediaFile(track));
        }
        return;
      }
      if (req.method !== 'POST') throw new HttpError(404, 'not_found', '찾을 수 없습니다.');
      const body = await readJson(req);
      if (route === '/api/start') {
        session.started = true;
        json(res, 200, { state: await publicState(session) });
        return;
      }
      if (route === '/api/restart') {
        Object.assign(session, { started: true, solved: 0, completed: false, hintUnlocked: false, deviceProgress: 0, deviceRevision: session.deviceRevision + 1, room: createRoomProgress(session.room.revision + 1), audioTokens: {}, retries: { answerMs: 0, emojiMs: 0, finalMs: 0 } });
        json(res, 200, { state: await publicState(session) });
        return;
      }
      if (route === '/api/room') {
        if (!session.started || !hintAvailable) throw new HttpError(403, 'notes_unavailable', '게임에 입장한 뒤 메모를 찾아 주세요.');
        const room = session.room;
        if (body.revision !== room.revision) throw new HttpError(409, 'stale_room', '방의 상태가 바뀌었습니다. 다시 살펴봐 주세요.');
        const { action, spot } = body;
        if (spot !== 'song-card' && !roomNotes.has(spot)) throw new HttpError(400, 'invalid_room_spot', '방에서 살펴본 곳을 선택해 주세요.');
        if (action === 'discover') {
          room.discovered.add(spot);
          json(res, 200, {});
          return;
        }
        if (!room.discovered.has(spot)) throw new HttpError(403, 'note_hidden', '먼저 숨겨진 메모를 찾아 주세요.');
        if (action === 'read') {
          json(res, 200, spot === 'song-card' ? { card: songCardFor(room, config.songCard) } : { note: roomNotes.get(spot) });
          return;
        }
        if (action === 'take-bookmark' && spot === 'rug') {
          room.bookmarkTaken = true;
          json(res, 200, { bookmarkTaken: true });
          return;
        }
        if (action === 'align-bookmark' && spot === 'song-card') {
          if (!room.bookmarkTaken) throw new HttpError(403, 'bookmark_missing', '먼저 책갈피를 찾아 주세요.');
          const { x, y, angle } = body;
          if (![x, y, angle].every(Number.isFinite) || x < 22 || x > 78 || y < 22 || y > 78 || Math.abs(angle) > 180) {
            throw new HttpError(400, 'invalid_bookmark_pose', '책갈피의 위치를 다시 확인해 주세요.');
          }
          room.cardSolved ||= bookmarkFits({ x, y, angle }, config.songCard.pose);
          json(res, 200, room.cardSolved ? { card: songCardFor(room, config.songCard) } : {});
          return;
        }
        throw new HttpError(400, 'invalid_room_action', '방에서 할 수 있는 동작을 선택해 주세요.');
      }
      if (route === '/api/answer') {
        if (!session.started || session.completed || session.solved >= 4) throw new HttpError(403, 'stage_locked', '현재 단계에서는 노래 제목을 제출할 수 없습니다.');
        if (!Number.isInteger(body.stage) || body.stage !== stageOf(session)) throw new HttpError(409, 'stale_stage', '단계가 바뀌었습니다. 화면을 갱신해 주세요.');
        if (await checkCooldown(res, session, 'answerMs')) return;
        // An overlapping request may have advanced the shared session while the
        // previous await yielded. Never grade a stale answer against a new song.
        if (body.stage !== stageOf(session)) throw new HttpError(409, 'stale_stage', '단계가 바뀌었습니다. 화면을 갱신해 주세요.');
        const submitted = answerFrom(body);
        const correct = config.tracks[session.solved].aliases.some(alias => normalizeAnswer(alias) === submitted)
          || sqlQuizAliases.includes(body.answer);
        if (correct) { session.solved += 1; session.retries.answerMs = 0; }
        else session.retries.answerMs = now() + config.cooldowns.answerMs;
        json(res, 200, { correct, message: correct ? '잠금장치 하나가 풀렸습니다.' : '일치하지 않습니다. 다시 들어 보세요.', state: await publicState(session), ...(!correct ? { retryAfterMs: config.cooldowns.answerMs } : {}) });
        return;
      }
      if (route === '/api/emoji') {
        const revision = session.deviceRevision;
        checkSafeStage(session);
        if (!hintAvailable) throw new HttpError(403, 'hint_unavailable', '현재 사용할 수 있는 금고 힌트가 없습니다.');
        const hasDevice = Object.hasOwn(body, 'device');
        const hasSequence = Object.hasOwn(body, 'sequence');
        if (hasDevice === hasSequence) throw new HttpError(400, 'invalid_device_request', '조작할 장치 하나를 선택해 주세요.');
        const seq = body.sequence;
        if (hasDevice) {
          if (typeof body.device !== 'string' || !EMOJIS.some(item => item.id === body.device)) throw new HttpError(400, 'invalid_device', '방 안의 장치를 선택해 주세요.');
          if (Object.hasOwn(body, 'progress') && (!Number.isInteger(body.progress) || body.progress < 0 || body.progress > 4)) throw new HttpError(400, 'invalid_device_progress', '표시등 상태를 확인해 주세요.');
        } else if (!Array.isArray(seq) || seq.length !== 4 || new Set(seq).size !== 4 || seq.some(id => typeof id !== 'string' || !EMOJIS.some(item => item.id === id))) {
          throw new HttpError(400, 'invalid_sequence', '서로 다른 장치 네 개를 순서대로 조작해 주세요.');
        }
        if (session.hintUnlocked) { json(res, 200, { correct: true, message: '메모를 이미 찾았습니다.', state: await publicState(session) }); return; }
        if (await checkCooldown(res, session, 'emojiMs')) return;
        // Cooldown checking yields. Do not grade an overlapping click against a
        // newer device position, or let an in-flight request survive a restart.
        checkSafeStage(session);
        if (session.deviceRevision !== revision) throw new HttpError(409, 'stale_device_state', '장치 상태가 바뀌었습니다. 표시등을 확인하고 다시 조작해 주세요.');
        if (hasDevice && Object.hasOwn(body, 'progress') && body.progress !== session.deviceProgress) throw new HttpError(409, 'stale_device_state', '장치 상태가 바뀌었습니다. 표시등을 확인하고 다시 조작해 주세요.');
        const correct = hasDevice ? body.device === config.emojiSequence[session.deviceProgress] : seq.every((id, index) => id === config.emojiSequence[index]);
        session.deviceRevision += 1;
        if (correct) {
          session.deviceProgress = hasDevice ? session.deviceProgress + 1 : 4;
          session.hintUnlocked = session.deviceProgress === 4;
          session.retries.emojiMs = 0;
        } else {
          session.deviceProgress = 0;
          session.retries.emojiMs = now() + config.cooldowns.emojiMs;
        }
        const message = !correct ? '순서가 맞지 않습니다. 잠금장치가 처음 상태로 돌아갔습니다.' : session.hintUnlocked ? '금고가 열렸습니다. 숨겨진 메모를 확인해 주세요.' : '금고의 표시등 하나가 초록색으로 바뀌었습니다.';
        json(res, 200, { correct, message, state: await publicState(session), ...(!correct ? { retryAfterMs: config.cooldowns.emojiMs } : {}) });
        return;
      }
      if (route === '/api/final') {
        await checkFinalStage(session);
        if (await checkCooldown(res, session, 'finalMs')) return;
        const submitted = answerFrom(body);
        const correct = config.finalAnswers.some(answer => normalizeAnswer(answer) === submitted)
          || sqlQuizAliases.includes(body.answer);
        if (correct) { session.completed = true; session.retries.finalMs = 0; }
        else session.retries.finalMs = now() + config.cooldowns.finalMs;
        json(res, 200, { correct, message: correct ? '문이 열렸습니다. 탈출에 성공했습니다.' : '마지막 잠금장치는 아직 열리지 않았습니다.', state: await publicState(session), ...(!correct ? { retryAfterMs: config.cooldowns.finalMs } : {}) });
        return;
      }
      throw new HttpError(404, 'not_found', '찾을 수 없습니다.');
    } catch (error) {
      if (res.headersSent) { res.destroy(); return; }
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error('Request failed:', error.message);
      json(res, status, { error: error instanceof HttpError ? error.code : 'server_error', message: error instanceof HttpError ? error.message : '잠시 후 다시 시도해 주세요.', ...(session ? { state: await publicState(session) } : {}) });
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return { server, config, close: () => new Promise((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeIdleConnections(); }) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8021);
  const host = process.env.HOST ?? '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT를 확인해 주세요.');
  const app = await createGameServer();
  app.server.listen(port, host, () => {
    console.log(`음악 방탈출: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    if (!process.env.FLAG) console.log('개발용 플래그를 사용 중입니다. 운영 시 .env의 FLAG를 설정하세요.');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { app.server.close(() => process.exit(0)); app.server.closeIdleConnections(); });
}
