import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createGameServer } from '../server.mjs';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const originalConfig = JSON.parse(await readFile(path.join(project, 'private', 'game.json'), 'utf8'));
const fixturePrefix = path.join(tmpdir(), 'sound-escape-test-');

async function fixture(t, mutate) {
  const dir = await mkdtemp(fixturePrefix);
  await mkdir(path.join(dir, 'media'));
  await cp(path.join(project, 'public'), path.join(dir, 'public'), { recursive: true });
  await writeFile(path.join(dir, 'media', 'track-01.wav'), Buffer.from('0123456789'));
  const config = structuredClone(originalConfig);
  config.hint = 'Integration test hint';
  config.clipSeconds = 10;
  config.tracks[0] = { ...config.tracks[0], kind: 'local', file: 'track-01.wav', durationSeconds: 10 };
  mutate?.(config);
  let clock = 1000000;
  const game = await createGameServer({ rootDir: dir, config, now: () => clock, flag: 'flag{integration_test_flag}', secureCookies: false });
  game.server.listen(0, '127.0.0.1');
  await once(game.server, 'listening');
  const base = `http://127.0.0.1:${game.server.address().port}`;
  t.after(async () => {
    await game.close();
    // Only remove the exact, freshly-created test directory under our prefix.
    if (!path.resolve(dir).startsWith(path.resolve(fixturePrefix))) throw new Error('Unsafe test cleanup path');
    await rm(dir, { recursive: true, force: true });
  });
  function client() {
    let cookie = '', csrf = '';
    return {
      async request(route, { method = 'GET', body, headers = {} } = {}) {
        const res = await fetch(base + route, {
          method,
          headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json', 'x-csrf-token': csrf } : {}), ...headers },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {})
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        const raw = await res.text();
        const data = res.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : null;
        const state = data?.state ?? (data?.csrfToken ? data : null);
        if (state?.csrfToken) csrf = state.csrfToken;
        return { res, raw, data };
      },
      get: route => undefined,
      post(route, body = {}, headers) { return this.request(route, { method: 'POST', body, headers }); },
      cookie: () => cookie
    };
  }
  return { config, dir, base, client, advance: ms => { clock += ms; } };
}

async function boot(client) {
  await client.request('/api/state');
  const { data } = await client.post('/api/start');
  assert.equal(data.state.stage, 1);
}

async function solveSongs(client, config) {
  for (let index = 0; index < 4; index++) {
    const { data, res } = await client.post('/api/answer', { stage: index + 1, answer: config.tracks[index].aliases[0] });
    assert.equal(res.status, 200);
    assert.equal(data.correct, true);
    assert.equal(data.state.stage, index + 2);
  }
}

test('initial responses and public files do not disclose the locked hint or flag', async t => {
  const env = await fixture(t);
  const player = env.client();
  const initial = await player.request('/api/state');
  assert.equal(initial.data.stage, 0);
  assert.equal(initial.data.hintAvailable, true);
  assert.equal(initial.data.hintUnlocked, false);
  assert.equal(initial.data.deviceProgress, 0);
  assert.equal(Object.hasOwn(initial.data, 'hint'), false);
  assert.equal(Object.hasOwn(initial.data, 'flag'), false);
  assert.deepEqual(initial.data.tracks, []);
  assert.equal(initial.data.emojis.length, 10);
  assert.deepEqual(initial.data.emojis.filter(item => item.symbol === '🔔').map(item => item.id).sort(), ['golden-bell', 'jingle-bells']);
  assert.equal(initial.data.emojis.some(item => item.id === 'ball'), false);
  assert.match(initial.res.headers.get('set-cookie'), /HttpOnly/);
  assert.match(initial.res.headers.get('set-cookie'), /SameSite=Lax/);
  for (const route of ['/', '/app.js', '/styles.css']) {
    const response = await player.request(route);
    assert.equal(response.res.status, 200, route);
    assert.equal(response.raw.includes(env.config.hint), false, route);
    assert.equal(response.raw.includes('flag{integration_test_flag}'), false, route);
    assert.equal(response.raw.includes(env.config.finalAnswers[0]), false, route);
  }
  for (const route of ['/private/game.json', '/server.mjs', '/media/track-01.wav', '/.env']) {
    assert.equal((await player.request(route)).res.status, 404, route);
  }
});

test('the safe requires entry and the audio and final answer require the appropriate stage', async t => {
  const env = await fixture(t), player = env.client();
  await player.request('/api/state');
  assert.equal((await player.request('/api/tracks/5')).res.status, 403);
  assert.equal((await player.request('/api/audio/1')).res.status, 403);
  assert.equal((await player.post('/api/emoji', { sequence: env.config.emojiSequence })).res.status, 403);
  assert.equal((await player.post('/api/emoji', { device: 'jingle-bells' })).res.status, 403);
  assert.equal((await player.post('/api/final', { answer: env.config.finalAnswers[0] })).res.status, 403);
  await boot(player);
  assert.equal((await player.request('/api/tracks/2')).res.status, 403);
  assert.equal((await player.post('/api/answer', { stage: 4, answer: env.config.tracks[3].aliases[0] })).res.status, 409);
  assert.equal((await player.post('/api/final', { answer: env.config.finalAnswers[0] })).res.status, 403);
  assert.equal((await player.request('/api/state')).data.solved, 0);
});

test('POST requires the session CSRF token and rejects another origin', async t => {
  const env = await fixture(t), player = env.client();
  await player.request('/api/state');
  assert.equal((await player.post('/api/start', {}, { 'x-csrf-token': '' })).res.status, 403);
  assert.equal((await player.post('/api/start', {}, { origin: 'https://another.example' })).res.status, 403);
  assert.equal((await player.request('/api/state')).data.started, false);
  assert.equal((await player.post('/api/start')).res.status, 200);
});

test('incorrect titles keep progress and are subject to a short cooldown', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  const wrong = await player.post('/api/answer', { stage: 1, answer: 'not the answer' });
  assert.equal(wrong.data.correct, false);
  assert.equal(wrong.data.state.stage, 1);
  assert.equal(wrong.data.retryAfterMs, env.config.cooldowns.answerMs);
  assert.equal((await player.post('/api/answer', { stage: 1, answer: env.config.tracks[0].aliases[0] })).res.status, 429);
  env.advance(env.config.cooldowns.answerMs + 1);
  const title = env.config.tracks[0].aliases[0];
  const correct = await player.post('/api/answer', { stage: 1, answer: ` ${[...title.toUpperCase()].join(' - ')}!!! ` });
  assert.equal(correct.data.correct, true);
  assert.equal(correct.data.state.stage, 2);
  assert.equal(Object.hasOwn(correct.data.state, 'hint'), false);
});

test('separate browser sessions have independent progress and survive a refresh', async t => {
  const env = await fixture(t), one = env.client(), two = env.client();
  await boot(one);
  await one.post('/api/answer', { stage: 1, answer: env.config.tracks[0].aliases[0] });
  assert.equal((await one.request('/api/state')).data.stage, 2);
  assert.equal((await two.request('/api/state')).data.stage, 0);
  assert.notEqual(one.cookie(), two.cookie());
});

test('only a complete correct emoji sequence releases the hint', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  const before = await player.request('/api/state');
  assert.equal(Object.hasOwn(before.data, 'hint'), false);
  const partial = await player.post('/api/emoji', { sequence: ['jingle-bells', 'candy-cane'] });
  assert.equal(partial.res.status, 400);
  const wrong = await player.post('/api/emoji', { sequence: ['star', 'candy-cane', 'jingle-bells', 'heart'] });
  assert.equal(wrong.data.correct, false);
  assert.equal(wrong.data.state.solved, 0);
  assert.equal(wrong.data.state.deviceProgress, 0);
  assert.equal(Object.hasOwn(wrong.data.state, 'hint'), false);
  const blocked = await player.post('/api/emoji', { sequence: env.config.emojiSequence });
  assert.equal(blocked.res.status, 429);
  assert.equal(blocked.raw.includes(env.config.hint), false);
  env.advance(env.config.cooldowns.emojiMs + 1);
  const unlocked = await player.post('/api/emoji', { sequence: env.config.emojiSequence });
  assert.equal(unlocked.data.correct, true);
  assert.equal(unlocked.data.state.hint, env.config.hint);
  assert.equal(unlocked.data.state.hintUnlocked, true);
  assert.equal(unlocked.data.state.deviceProgress, 4);
  assert.equal(unlocked.data.state.stage, 1);
  assert.equal(Object.hasOwn(unlocked.data.state, 'flag'), false);
  assert.equal((await player.request('/api/state')).data.hint, env.config.hint);
});

test('round one devices advance one indicator at a time and release the hint only on the fourth', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  assert.equal((await player.request('/api/state')).data.deviceProgress, 0);
  for (let index = 0; index < env.config.emojiSequence.length; index++) {
    const response = await player.post('/api/emoji', { device: env.config.emojiSequence[index], progress: index });
    assert.equal(response.res.status, 200);
    assert.equal(response.data.correct, true);
    assert.equal(response.data.state.deviceProgress, index + 1);
    assert.equal(response.data.state.solved, 0);
    assert.equal(response.data.state.stage, 1);
    assert.equal(response.data.state.hintUnlocked, index === 3);
    assert.equal(Object.hasOwn(response.data.state, 'hint'), index === 3);
    assert.equal(Object.hasOwn(response.data.state, 'flag'), false);
    assert.equal(Object.hasOwn(response.data.state, 'emojiSequence'), false);
    if (index < 3) assert.equal(response.raw.includes(env.config.hint), false);
  }
  const refreshed = await player.request('/api/state');
  assert.equal(refreshed.data.deviceProgress, 4);
  assert.equal(refreshed.data.hint, env.config.hint);
  const repeated = await player.post('/api/emoji', { device: 'heart', progress: 3 });
  assert.equal(repeated.data.correct, true);
  assert.equal(repeated.data.state.deviceProgress, 4);
  assert.equal((await player.post('/api/final', { answer: env.config.finalAnswers[0] })).res.status, 403);
  const next = await player.post('/api/answer', { stage: 1, answer: env.config.tracks[0].aliases[0] });
  assert.equal(next.data.state.stage, 2);
  assert.equal(next.data.state.deviceProgress, 4);
  assert.equal(next.data.state.hint, env.config.hint);
});

test('a wrong device immediately resets the indicators and keeps the passed songs', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  await solveSongs(player, env.config);
  assert.equal((await player.post('/api/emoji', { device: 'jingle-bells' })).data.state.deviceProgress, 1);
  assert.equal((await player.post('/api/emoji', { device: 'candy-cane' })).data.state.deviceProgress, 2);
  const wrong = await player.post('/api/emoji', { device: 'moon', progress: 2 });
  assert.equal(wrong.data.correct, false);
  assert.equal(wrong.data.state.deviceProgress, 0);
  assert.equal(wrong.data.state.solved, 4);
  assert.equal(wrong.data.state.stage, 5);
  assert.match(wrong.data.message, /처음 상태/);
  assert.equal(wrong.data.retryAfterMs, env.config.cooldowns.emojiMs);
  assert.equal(Object.hasOwn(wrong.data.state, 'hint'), false);
  const blocked = await player.post('/api/emoji', { device: 'jingle-bells', progress: 0 });
  assert.equal(blocked.res.status, 429);
  assert.equal(blocked.data.state.deviceProgress, 0);
  env.advance(env.config.cooldowns.emojiMs + 1);
  assert.equal((await player.post('/api/emoji', { device: 'jingle-bells', progress: 0 })).data.state.deviceProgress, 1);
  const final = await player.post('/api/final', { answer: env.config.finalAnswers[0] });
  assert.equal(final.data.correct, true);
  assert.equal(final.data.state.hintUnlocked, false);
  assert.equal(final.data.state.flag, 'flag{integration_test_flag}');
});

test('device progress survives a refresh, stays session-specific and resets on a new game', async t => {
  const env = await fixture(t), one = env.client(), two = env.client();
  for (const player of [one, two]) { await boot(player); await solveSongs(player, env.config); }
  await one.post('/api/emoji', { device: 'jingle-bells', progress: 0 });
  await one.post('/api/emoji', { device: 'candy-cane', progress: 1 });
  assert.equal((await one.request('/api/state')).data.deviceProgress, 2);
  assert.equal((await two.request('/api/state')).data.deviceProgress, 0);
  const wrongOther = await two.post('/api/emoji', { device: 'candy-cane', progress: 0 });
  assert.equal(wrongOther.data.correct, false);
  assert.equal((await one.request('/api/state')).data.deviceProgress, 2);
  const restarted = await one.post('/api/restart');
  assert.equal(restarted.data.state.stage, 1);
  assert.equal(restarted.data.state.deviceProgress, 0);
  assert.equal(restarted.data.state.hintUnlocked, false);
  assert.equal((await one.post('/api/emoji', { device: 'star', progress: 2 })).res.status, 409);
  assert.equal((await one.post('/api/emoji', { device: 'jingle-bells', progress: 0 })).data.state.deviceProgress, 1);
});

test('invalid device commands never change progress or reveal the next device', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  await solveSongs(player, env.config);
  for (const body of [
    {}, { device: 'unknown' }, { device: 'ball' }, { device: null }, { device: ['jingle-bells'] },
    { device: 'jingle-bells', sequence: env.config.emojiSequence },
    { device: 'jingle-bells', progress: -1 }, { device: 'jingle-bells', progress: 5 },
    { device: 'jingle-bells', progress: '0' }, { device: 'jingle-bells', progress: null }
  ]) {
    const response = await player.post('/api/emoji', body);
    assert.equal(response.res.status, 400, JSON.stringify(body));
    assert.equal(response.data.state.deviceProgress, 0);
    assert.equal(response.data.state.cooldowns.emojiMs, 0);
    assert.equal(Object.hasOwn(response.data.state, 'hint'), false);
    assert.equal(Object.hasOwn(response.data.state, 'emojiSequence'), false);
  }
  assert.equal((await player.post('/api/emoji', { device: 'jingle-bells', progress: 0 }, { 'x-csrf-token': '' })).res.status, 403);
  assert.equal((await player.post('/api/emoji', { device: 'jingle-bells', progress: 0 })).data.state.deviceProgress, 1);
});

test('overlapping or replayed device commands cannot consume a newer indicator position', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  await solveSongs(player, env.config);
  const responses = await Promise.all(Array.from({ length: 8 }, () => player.post('/api/emoji', { device: 'jingle-bells', progress: 0 })));
  assert.equal(responses.filter(response => response.res.status === 200 && response.data.correct).length, 1);
  assert.ok(responses.every(response => response.res.status === 200 || response.res.status === 409));
  assert.equal((await player.request('/api/state')).data.deviceProgress, 1);
  const replay = await player.post('/api/emoji', { device: 'jingle-bells', progress: 0 });
  assert.equal(replay.res.status, 409);
  assert.equal(replay.data.error, 'stale_device_state');
  assert.equal(replay.data.state.deviceProgress, 1);
  assert.equal(replay.data.state.cooldowns.emojiMs, 0);
  assert.equal((await player.post('/api/emoji', { device: 'candy-cane', progress: 1 })).data.state.deviceProgress, 2);
});

test('the final answer succeeds without unlocking the optional emoji hint', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  await solveSongs(player, env.config);
  const wrong = await player.post('/api/final', { answer: 'incorrect' });
  assert.equal(wrong.data.correct, false);
  assert.equal(Object.hasOwn(wrong.data.state, 'flag'), false);
  assert.equal((await player.post('/api/final', { answer: env.config.finalAnswers[0] })).res.status, 429);
  env.advance(env.config.cooldowns.finalMs + 1);
  const final = await player.post('/api/final', { answer: ` ${[...env.config.finalAnswers[0]].join(' ')} ` });
  assert.equal(final.data.correct, true);
  assert.equal(final.data.state.completed, true);
  assert.equal(final.data.state.stage, 6);
  assert.equal(final.data.state.hintUnlocked, false);
  assert.equal(final.data.state.flag, 'flag{integration_test_flag}');
  assert.equal((await player.request('/api/state')).data.flag, 'flag{integration_test_flag}');
  const restarted = await player.post('/api/restart');
  assert.equal(restarted.data.state.stage, 1);
  assert.equal(Object.hasOwn(restarted.data.state, 'flag'), false);
  assert.equal(Object.hasOwn(restarted.data.state, 'hint'), false);
});

test('a game without a configured hint keeps the final round playable without an active device puzzle', async t => {
  const env = await fixture(t, config => { config.hint = null; });
  const player = env.client();
  await boot(player);
  await solveSongs(player, env.config);
  const state = (await player.request('/api/state')).data;
  assert.equal(state.stage, 5);
  assert.equal(state.hintAvailable, false);
  assert.equal(state.hintUnlocked, false);
  assert.equal(Object.hasOwn(state, 'hint'), false);

  const device = await player.post('/api/emoji', { device: env.config.emojiSequence[0], progress: 0 });
  assert.equal(device.res.status, 403);
  assert.equal(device.data.error, 'hint_unavailable');
  assert.equal(device.data.state.deviceProgress, 0);

  const final = await player.post('/api/final', { answer: env.config.finalAnswers[0] });
  assert.equal(final.data.state.completed, true);
  assert.equal(final.data.state.flag, 'flag{integration_test_flag}');
});

test('duplicate concurrent requests cannot consume another stage', async t => {
  const env = await fixture(t, config => {
    config.tracks[0].aliases = ['same answer'];
    config.tracks[1].aliases = ['same answer'];
  });
  const player = env.client();
  await boot(player);
  const responses = await Promise.all(Array.from({ length: 5 }, () => player.post('/api/answer', { stage: 1, answer: 'same answer' })));
  assert.equal(responses.filter(response => response.data.correct).length, 1);
  assert.equal((await player.request('/api/state')).data.solved, 1);
});

test('unlocked media uses session-bound URLs and supports repeat and byte-range playback', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  const track = await player.request('/api/tracks/1');
  assert.equal(track.data.ready, true);
  const audioUrl = track.data.audioUrl;
  assert.match(audioUrl, /^\/api\/audio\/1\?token=[a-f0-9]{48}$/);
  assert.equal((await player.request('/api/tracks/1')).data.audioUrl, audioUrl);
  assert.equal(Object.hasOwn(track.data, 'title'), false);
  assert.equal(track.data.endSeconds - track.data.startSeconds, 10);
  const ranged = await player.request(audioUrl, { headers: { range: 'bytes=2-4' } });
  assert.equal(ranged.res.status, 206);
  assert.equal(ranged.raw, '234');
  assert.equal(ranged.res.headers.get('content-range'), 'bytes 2-4/10');
  const suffix = await player.request(audioUrl, { headers: { range: 'bytes=-3' } });
  assert.equal(suffix.raw, '789');
  assert.equal((await player.request(audioUrl, { headers: { range: 'bytes=99-100' } })).res.status, 416);
  const head = await player.request(audioUrl, { method: 'HEAD' });
  assert.equal(head.res.status, 200);
  assert.equal(head.res.headers.get('content-length'), '10');
  assert.equal(head.raw, '');
  const replay = await player.request(audioUrl);
  assert.equal(replay.res.status, 200);
  assert.equal(replay.raw, '0123456789');
  assert.match(replay.res.headers.get('cache-control'), /no-store/);
  assert.equal(replay.res.headers.get('cross-origin-resource-policy'), 'same-origin');
  for (const response of [ranged, suffix, head, replay]) {
    const disposition = response.res.headers.get('content-disposition');
    assert.match(disposition, /^inline; filename="stage-1\.wav";/);
    const encodedName = /filename\*=UTF-8''([^;]+)/.exec(disposition)?.[1];
    assert.ok(encodedName, 'UTF-8 download filename is provided');
    const filename = decodeURIComponent(encodedName);
    assert.equal(filename, '1단계 음원.wav');
    assert.equal(disposition.includes(env.config.tracks[0].title), false);
    assert.equal(filename.includes(env.config.tracks[0].title), false);
  }
});

test('media tokens require the issuing session and track and are revoked on restart and expiry', async t => {
  const env = await fixture(t, config => {
    config.tracks[1] = { ...config.tracks[1], kind: 'local', file: 'track-01.wav' };
  });
  const one = env.client(), two = env.client();
  await boot(one);
  await boot(two);
  const missing = await one.request('/api/audio/1');
  assert.equal(missing.res.status, 403);
  assert.equal(missing.data.error, 'media_token_required');
  const firstUrl = (await one.request('/api/tracks/1')).data.audioUrl;
  const secondUrl = (await two.request('/api/tracks/1')).data.audioUrl;
  assert.notEqual(firstUrl, secondUrl);
  assert.equal((await one.request('/api/state')).raw.includes('token='), false);
  assert.equal((await two.request(firstUrl)).res.status, 403);
  assert.equal((await one.request(secondUrl)).res.status, 403);
  assert.equal((await one.request('/api/audio/1?token=' + '0'.repeat(48))).res.status, 403);
  assert.equal((await one.request(firstUrl)).res.status, 200);
  assert.equal((await two.request(secondUrl)).res.status, 200);

  await one.post('/api/answer', { stage: 1, answer: env.config.tracks[0].aliases[0] });
  const nextUrl = (await one.request('/api/tracks/2')).data.audioUrl;
  assert.equal((await one.request(nextUrl)).res.status, 200);
  assert.equal((await one.request(firstUrl.replace('/audio/1?', '/audio/2?'))).res.status, 403);
  env.advance(300001);
  assert.equal((await one.request(firstUrl)).res.status, 200);
  assert.equal((await one.request('/api/tracks/1')).data.audioUrl, firstUrl);

  await one.post('/api/restart');
  assert.equal((await one.request(firstUrl)).res.status, 403);
  const restartedUrl = (await one.request('/api/tracks/1')).data.audioUrl;
  assert.notEqual(restartedUrl, firstUrl);
  assert.equal((await one.request(restartedUrl)).res.status, 200);
  env.advance(21600001);
  await boot(one);
  assert.equal((await one.request(restartedUrl)).res.status, 403);
  const freshUrl = (await one.request('/api/tracks/1')).data.audioUrl;
  assert.notEqual(freshUrl, restartedUrl);
  assert.equal((await one.request(freshUrl)).res.status, 200);
});

test('media rejects unsupported navigation and cross-origin contexts but allows Network request replay', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  const audioUrl = (await player.request('/api/tracks/1')).data.audioUrl;
  function rawGet(route, headers) {
    return new Promise((resolve, reject) => {
      const req = httpRequest(env.base + route, { headers: { cookie: player.cookie(), ...headers } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, raw: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
  }
  const context = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', origin: env.base, referer: env.base + '/' };
  for (const route of ['/api/tracks/1', audioUrl]) {
    for (const changes of [
      { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'none' },
      { 'sec-fetch-mode': 'navigate' }, { 'sec-fetch-dest': 'document' }, { 'sec-fetch-dest': 'iframe' },
      { 'sec-fetch-dest': 'embed' }, { 'sec-fetch-dest': 'object' }, { 'sec-fetch-dest': 'image' },
      { origin: 'https://other.example' }, { referer: 'https://other.example/game' }, { origin: 'null' }
    ]) {
      const response = await rawGet(route, { ...context, ...changes });
      assert.equal(response.status, 403, JSON.stringify(changes));
      assert.equal(JSON.parse(response.raw).error, 'media_context_required');
    }
  }
  assert.equal((await rawGet('/api/tracks/1', context)).status, 200);
  for (const destination of ['audio', 'empty']) {
    const response = await rawGet(audioUrl, { ...context, 'sec-fetch-dest': destination });
    assert.equal(response.status, 200);
    assert.equal(response.raw, '0123456789');
  }
  assert.equal((await rawGet(audioUrl, {})).status, 200);
  const page = await player.request('/');
  assert.equal(page.res.status, 200);
});

test('Network Open in new tab reveals an escaped title only for an unlocked session-bound audio URL', async t => {
  const env = await fixture(t, config => {
    config.tracks[0].title = '별 </title><script>alert(\'x\')</script> & "달"';
  });
  const player = env.client(), other = env.client();
  await boot(player);
  await boot(other);
  const audioUrl = (await player.request('/api/tracks/1')).data.audioUrl;
  function rawRequest(route, headers, client = player, method = 'GET') {
    return new Promise((resolve, reject) => {
      const req = httpRequest(env.base + route, { method, headers: { ...(client ? { cookie: client.cookie() } : {}), ...headers } }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks).toString('utf8') }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });
  }
  const navigation = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' };
  for (const context of [navigation, { ...navigation, 'sec-fetch-site': 'same-origin', referer: env.base + '/' }]) {
    const titlePage = await rawRequest(audioUrl, context);
    assert.equal(titlePage.status, 200);
    assert.match(titlePage.headers['content-type'], /^text\/html; charset=utf-8$/i);
    assert.match(titlePage.headers['cache-control'], /no-store/);
    assert.match(titlePage.raw, /<title>[^<]*별[^<]*<\/title>/);
    assert.match(titlePage.raw, /<h1(?:\s[^>]*)?>[^<]*별[^<]*<\/h1>/);
    assert.ok(titlePage.raw.includes('&lt;/title&gt;'));
    assert.ok(titlePage.raw.includes('&lt;script&gt;'));
    assert.ok(titlePage.raw.includes('&amp;'));
    assert.doesNotMatch(titlePage.raw, /<script\b|<audio\b|download\s*=/i);
    assert.equal(titlePage.raw.includes(env.config.tracks[0].title), false);
    assert.equal(titlePage.raw.includes(env.config.hint), false);
    assert.equal(titlePage.raw.includes('flag{integration_test_flag}'), false);
    for (const track of env.config.tracks.slice(1)) assert.equal(titlePage.raw.includes(track.title), false);
    assert.equal(titlePage.raw.includes(env.config.finalAnswers[0]), false);
  }
  const head = await rawRequest(audioUrl, navigation, player, 'HEAD');
  assert.equal(head.status, 200);
  assert.match(head.headers['content-type'], /^text\/html/);
  assert.ok(Number(head.headers['content-length']) > 0);
  assert.equal(head.raw, '');

  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await rawRequest(audioUrl, { ...navigation, 'sec-fetch-site': site })).status, 403);
  }
  for (const header of ['origin', 'referer']) {
    assert.equal((await rawRequest(audioUrl, { ...navigation, [header]: 'https://other.example/game' })).status, 403);
  }
  for (const destination of ['iframe', 'embed', 'object']) {
    assert.equal((await rawRequest(audioUrl, { ...navigation, 'sec-fetch-dest': destination })).status, 403);
  }
  assert.equal((await rawRequest('/api/tracks/1', navigation)).status, 403);
  assert.equal((await rawRequest('/api/audio/1', navigation)).status, 403);
  assert.equal((await rawRequest('/api/audio/1?token=' + '0'.repeat(48), navigation)).status, 403);
  assert.equal((await rawRequest(audioUrl, navigation, other)).status, 403);
  assert.equal((await rawRequest(audioUrl, navigation, null)).status, 403);
  assert.equal((await rawRequest(audioUrl.replace('/audio/1?', '/audio/2?'), navigation)).status, 403);

  const audio = await rawRequest(audioUrl, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'audio', range: 'bytes=2-4' });
  assert.equal(audio.status, 206);
  assert.match(audio.headers['content-type'], /^audio\/wav$/);
  assert.equal(audio.raw, '234');
  assert.equal(audio.headers['content-range'], 'bytes 2-4/10');

  await player.post('/api/restart');
  assert.equal((await rawRequest(audioUrl, navigation)).status, 403);
  const freshUrl = (await player.request('/api/tracks/1')).data.audioUrl;
  assert.equal((await rawRequest(freshUrl, navigation)).status, 200);
  env.advance(21600001);
  assert.equal((await rawRequest(freshUrl, navigation)).status, 403);
});

test('the final YouTube clip exposes its twenty-second range only after four songs', async t => {
  const env = await fixture(t, config => {
    config.clipSeconds = 10;
    for (const track of config.tracks.slice(0, 4)) delete track.durationSeconds;
    Object.assign(config.tracks[4], { kind: 'youtube', videoId: '_gd0ZYkhT2k', startSeconds: 270, durationSeconds: 20 });
  });
  const player = env.client();
  await player.request('/api/state');
  assert.equal((await player.request('/api/tracks/5')).res.status, 403);
  await boot(player);
  const initial = await player.request('/api/state');
  assert.deepEqual(initial.data.tracks.map(track => track.durationSeconds), [10]);
  const first = await player.request('/api/tracks/1');
  assert.equal(first.data.durationSeconds, 10);
  assert.equal(first.data.endSeconds - first.data.startSeconds, 10);
  assert.equal((await player.request('/api/tracks/5')).res.status, 403);

  await solveSongs(player, env.config);
  const state = await player.request('/api/state');
  assert.deepEqual(state.data.tracks.map(track => track.durationSeconds), [10, 10, 10, 10, 20]);
  const last = await player.request('/api/tracks/5');
  assert.equal(last.res.status, 200);
  assert.equal(last.data.ready, true);
  assert.equal(last.data.kind, 'youtube');
  assert.equal(last.data.videoId, '_gd0ZYkhT2k');
  assert.equal(last.data.startSeconds, 270);
  assert.equal(last.data.endSeconds, 290);
  assert.equal(last.data.durationSeconds, 20);
  assert.equal(Object.hasOwn(last.data, 'title'), false);
  assert.equal(Object.hasOwn(last.data, 'hint'), false);
});

test('a local final clip stays stage-gated, uses a session token and preserves the final flag flow', async t => {
  const env = await fixture(t, config => {
    Object.assign(config.tracks[4], { kind: 'local', file: 'track-05.ogg', startSeconds: 0, durationSeconds: 20 });
    delete config.tracks[4].videoId;
  });
  const bytes = Buffer.from('final-audio-clip');
  await writeFile(path.join(env.dir, 'media', 'track-05.ogg'), bytes);
  const player = env.client(), other = env.client();
  await player.request('/api/state');
  assert.equal((await player.request('/api/tracks/5')).res.status, 403);
  await boot(player);
  assert.equal((await player.request('/api/tracks/5')).res.status, 403);
  await solveSongs(player, env.config);
  assert.equal((await player.request('/api/audio/5')).data.error, 'media_token_required');
  const track = await player.request('/api/tracks/5');
  assert.equal(track.res.status, 200);
  assert.equal(track.data.ready, true);
  assert.equal(track.data.kind, 'local');
  assert.equal(track.data.startSeconds, 0);
  assert.equal(track.data.endSeconds, 20);
  assert.equal(track.data.durationSeconds, 20);
  assert.match(track.data.audioUrl, /^\/api\/audio\/5\?token=[a-f0-9]{48}$/);
  assert.equal(Object.hasOwn(track.data, 'videoId'), false);
  assert.equal(Object.hasOwn(track.data, 'title'), false);
  const audio = await player.request(track.data.audioUrl);
  assert.equal(audio.res.status, 200);
  assert.equal(audio.raw, bytes.toString());
  assert.equal(audio.res.headers.get('content-type'), 'audio/ogg');
  const range = await player.request(track.data.audioUrl, { headers: { range: 'bytes=0-4' } });
  assert.equal(range.res.status, 206);
  assert.equal(range.raw, 'final');
  await boot(other);
  await solveSongs(other, env.config);
  assert.equal((await other.request(track.data.audioUrl)).data.error, 'media_token_required');
  const ownUrl = (await other.request('/api/tracks/5')).data.audioUrl;
  assert.notEqual(ownUrl, track.data.audioUrl);
  assert.equal((await other.request(ownUrl)).res.status, 200);
  const final = await player.post('/api/final', { answer: env.config.finalAnswers[0] });
  assert.equal(final.data.correct, true);
  assert.equal(final.data.state.completed, true);
  assert.equal(final.data.state.hintUnlocked, false);
  assert.equal(final.data.state.flag, 'flag{integration_test_flag}');
});

test('tracks without an override use the configured default clip duration', async t => {
  const env = await fixture(t, config => {
    config.clipSeconds = 12;
    delete config.tracks[0].durationSeconds;
  });
  const player = env.client();
  await boot(player);
  const state = await player.request('/api/state');
  const track = await player.request('/api/tracks/1');
  assert.equal(state.data.tracks[0].durationSeconds, 12);
  assert.equal(track.data.durationSeconds, 12);
  assert.equal(track.data.endSeconds - track.data.startSeconds, 12);
});

test('invalid default and per-track clip durations are rejected before startup', async () => {
  for (const value of [0, -1, 61, Infinity, NaN, '20', null]) {
    const config = structuredClone(originalConfig);
    config.tracks[4].durationSeconds = value;
    await assert.rejects(createGameServer({ config }), /곡별 재생 구간/);
  }
  for (const value of [0, -1, 61, Infinity, NaN, '10', null, undefined]) {
    const config = structuredClone(originalConfig);
    config.clipSeconds = value;
    await assert.rejects(createGameServer({ config }), /기본 재생 구간/);
  }
});

test('expired sessions start from the intro with a new token', async t => {
  const env = await fixture(t), player = env.client();
  await boot(player);
  const previousCookie = player.cookie();
  env.advance(21600001);
  const after = await player.request('/api/state');
  assert.equal(after.data.stage, 0);
  assert.notEqual(player.cookie(), previousCookie);
});

test('removed source routes stay unavailable before and after completion', async t => {
  const env = await fixture(t), player = env.client();
  await writeFile(path.join(env.dir, 'media', 'credits.json'), JSON.stringify(
    env.config.tracks.map(track => ({ id: track.id, title: track.title, sourceUrl: 'https://example.com/source' }))
  ));
  async function checkRemovedRoutes() {
    for (const route of ['/credits', '/credits.html', '/credits.js', '/api/credits', '/api/credits?all=1', '/media/credits.json']) {
      const response = await player.request(route);
      assert.equal(response.res.status, 404, route);
      for (const track of env.config.tracks) assert.equal(response.raw.includes(track.title), false, route);
    }
  }
  const html = await player.request('/');
  for (const removed of ['credits-link', 'watch-source', '전체 출처', '음원 출처', '원본 영상 보기']) {
    assert.equal(html.raw.includes(removed), false, removed);
  }
  await checkRemovedRoutes();
  await boot(player);
  await solveSongs(player, env.config);
  await checkRemovedRoutes();
  assert.equal((await player.post('/api/final', { answer: env.config.finalAnswers[0] })).data.correct, true);
  await checkRemovedRoutes();
  await player.post('/api/restart');
  await checkRemovedRoutes();
});
