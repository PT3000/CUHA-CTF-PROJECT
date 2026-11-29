import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
const safeHint = '5장: 곧 ?이 온다. 너와 만난 ?이 온다. 네가 없는 ?이 온다.';

const greenLights = game => game.byId('safe-lights').children.filter(light => light.classList.contains('is-green')).length;

function setup({ apiLoaded = true, metadataFailure = false, delayEmojiResponse = false, delayDeviceRequest = 1, initialDeviceProgress = 0, initialStage = 5, localFinalTrack = false, hintAvailable = true } = {}) {
  const pendingClose = [], intervals = new Map(), timeouts = new Map(), animationFrames = new Map(), players = [], fetches = [];
  let timerId = 0, clock = 1000000, document, releaseEmojiResponse, deviceRequests = 0;
  class ClockDate extends Date { static now() { return clock; } }
  const emojiResponseReady = delayEmojiResponse ? new Promise(resolve => { releaseEmojiResponse = resolve; }) : Promise.resolve();
  class Element {
    constructor(id = '', attributes = '') {
      this.id = id; this.dataset = {}; this.children = []; this.listeners = new Map(); this.attributes = new Map();
      this.style = {}; this.value = ''; this.textContent = ''; this.open = false; this.modal = false;
      this.disabled = /\bdisabled\b/.test(attributes); this.hidden = /\bhidden\b/.test(attributes);
      this.paused = true; this.currentTime = 0; this.ended = false;
      const classes = new Set((/class="([^"]*)"/.exec(attributes)?.[1] || '').split(/\s+/).filter(Boolean));
      this.classList = {
        contains: name => classes.has(name),
        add: name => classes.add(name), remove: name => classes.delete(name),
        toggle: (name, force) => { const enabled = force ?? !classes.has(name); if (enabled) classes.add(name); else classes.delete(name); return enabled; }
      };
      Object.defineProperty(this, 'className', { get: () => [...classes].join(' '), set: value => { classes.clear(); value.split(/\s+/).filter(Boolean).forEach(name => classes.add(name)); } });
      for (const [, name, value] of attributes.matchAll(/([\w-]+)="([^"]*)"/g)) {
        this.attributes.set(name, value);
        if (name === 'value') this.value = value;
        if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = value;
      }
    }
    addEventListener(type, listener) { const list = this.listeners.get(type) || []; list.push(listener); this.listeners.set(type, list); }
    emit(type, extra = {}) { const event = { target: this, preventDefault() {}, ...extra }; for (const listener of this.listeners.get(type) || []) listener(event); }
    click() { if (!this.disabled) { document.activeElement = this; this.emit('click'); } }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    removeAttribute(name) { this.attributes.delete(name); }
    append(child) { this.children.push(child); child.parent = this; }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    querySelector(selector) {
      if (selector.startsWith('.')) return this.children.find(child => child.classList.contains(selector.slice(1))) || null;
      if (selector === 'span') { if (!this.span) this.span = new Element(); return this.span; }
      return null;
    }
    show() { this.open = true; this.modal = false; }
    showModal() { this.open = true; this.modal = true; }
    close() { if (!this.open) return; this.open = false; this.modal = false; pendingClose.push(() => this.emit('close')); }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    getBoundingClientRect() { return { left: 0, top: 0, right: 400, bottom: 300 }; }
    pause() { this.paused = true; }
    play() { this.paused = false; this.ended = false; return Promise.resolve(); }
  }
  const elements = new Map();
  for (const [, , attributes, id] of html.matchAll(/<([\w-]+)\b([^>]*\bid="([^"]+)"[^>]*)>/g)) elements.set(id, new Element(id, attributes));
  const byId = id => { assert.ok(elements.has(id), `Missing real DOM element #${id}`); return elements.get(id); };
  const dialogs = [...html.matchAll(/<dialog\b[^>]*\bid="([^"]+)"/g)].map(match => byId(match[1]));
  const roomButtons = [...html.matchAll(/<button\b([^>]*)>/g)].map(([, attributes]) => {
    const id = /\bid="([^"]+)"/.exec(attributes)?.[1];
    return { attributes, button: id ? byId(id) : new Element('', attributes) };
  });
  const buttonsWith = attribute => roomButtons.filter(({ attributes }) => new RegExp(`(?:^|\\s)${attribute}(?:[=\\s]|$)`).test(attributes)).map(({ button }) => button);
  const emojiButtons = buttonsWith('data-emoji');
  const replayButtons = buttonsWith('data-replay');
  const closeButtons = buttonsWith('data-close');
  const curtainButtons = buttonsWith('data-curtain');
  const roomBooks = buttonsWith('data-room-book');
  const roomDrawers = buttonsWith('data-room-drawer');
  const roomNotes = buttonsWith('data-room-note');
  const speakerButtons = [byId('speaker'), byId('speaker-right')];
  byId('door-lights').children = Array.from({ length: 5 }, () => new Element());
  byId('safe-lights').children = Array.from({ length: 4 }, () => new Element());
  const documentEvents = new Map();
  document = {
    hidden: false, activeElement: byId('speaker'), head: new Element(),
    querySelector: selector => selector.startsWith('#') ? byId(selector.slice(1)) : null,
    querySelectorAll: selector => ({ dialog: dialogs, '[data-emoji]': emojiButtons, '[data-replay]': replayButtons, '[data-close]': closeButtons, '[data-speaker]': speakerButtons, '[data-curtain]': curtainButtons, '[data-room-book]': roomBooks, '[data-room-drawer]': roomDrawers, '[data-room-note]': roomNotes })[selector] || [],
    createElement: () => new Element(), addEventListener: (type, listener) => documentEvents.set(type, listener)
  };
  let state = {
    stage: initialStage, solved: initialStage - 1, started: true, completed: false, csrfToken: 'test-csrf', hintAvailable, hintUnlocked: false, deviceProgress: initialDeviceProgress,
    cooldowns: {}, emojis: emojiButtons.map(button => ({ id: button.dataset.emoji, symbol: button.dataset.emoji })),
    tracks: Array.from({ length: initialStage }, (_, index) => ({ id: index + 1, kind: index === 4 && !localFinalTrack ? 'youtube' : 'local', ready: true, durationSeconds: index === 4 ? 20 : 10 }))
  };
  let rejectMetadata = metadataFailure;
  const metadata = localFinalTrack
    ? { id: 5, kind: 'local', ready: true, audioUrl: '/api/audio/5?token=0123456789abcdef0123456789abcdef0123456789abcdef', startSeconds: 0, endSeconds: 20, durationSeconds: 20 }
    : { id: 5, kind: 'youtube', ready: true, videoId: '_gd0ZYkhT2k', startSeconds: 270, endSeconds: 290, durationSeconds: 20 };
  async function fetch(path, options = {}) {
    fetches.push({ path, options });
    let data;
    if (path === '/api/state') data = structuredClone(state);
    else if (path === '/api/tracks/5') {
      if (rejectMetadata) return { ok: false, status: 503, json: async () => ({ message: '음원 연결 실패' }) };
      data = metadata;
    } else if (path === '/api/answer') {
      const { stage } = JSON.parse(options.body);
      state = { ...state, stage: stage + 1, solved: stage };
      data = { correct: true, state: structuredClone(state) };
    } else if (path === '/api/final') {
      state = { ...state, stage: 6, completed: true, flag: 'flag{playback_test}' };
      data = { correct: true, state: structuredClone(state) };
    } else if (path === '/api/restart') {
      state = { ...state, stage: 1, solved: 0, completed: false, hintUnlocked: false, deviceProgress: 0, cooldowns: {}, tracks: [state.tracks[0]] };
      delete state.flag;
      delete state.hint;
      data = { state: structuredClone(state) };
    } else if (path === '/api/emoji') {
      const { device } = JSON.parse(options.body);
      const correct = ['jingle-bells', 'candy-cane', 'golden-bell', 'snowflake'][state.deviceProgress] === device;
      deviceRequests++;
      if (deviceRequests === delayDeviceRequest) await emojiResponseReady;
      const progress = correct ? state.deviceProgress + 1 : 0;
      state = { ...state, deviceProgress: progress, cooldowns: correct ? {} : { emojiMs: 3000 } };
      if (progress === 4) state = { ...state, hintUnlocked: true, hint: safeHint };
      data = { correct, message: correct ? progress === 4 ? '금고의 잠금이 풀렸습니다.' : '금고의 표시등 하나가 초록색으로 바뀌었습니다.' : '순서가 맞지 않습니다. 장치가 원위치로 돌아갑니다.', state: structuredClone(state), ...(correct ? {} : { retryAfterMs: 3000 }) };
    } else throw new Error(`Unexpected fetch: ${path}`);
    return { ok: true, status: 200, json: async () => structuredClone(data) };
  }
  class Player {
    constructor(id, options) { this.options = options; this.loads = []; this.pauses = 0; this.time = 270; this.iframe = new Element(); players.push(this); }
    ready() { this.options.events.onReady({ target: this }); }
    change(data) { this.options.events.onStateChange({ data, target: this }); }
    loadVideoById(value) { this.loads.push(JSON.parse(JSON.stringify(value))); }
    pauseVideo() { this.pauses++; }
    getCurrentTime() { return this.time; }
    getIframe() { return this.iframe; }
    setVolume(value) { this.volume = value; }
  }
  const window = apiLoaded ? { YT: { Player } } : {};
  vm.runInNewContext(app, {
    document, window, fetch, Date: ClockDate, location: { origin: 'http://127.0.0.1:8787' }, navigator: { clipboard: { writeText: async () => {} } },
    setInterval: (callback, delay) => { const id = ++timerId; intervals.set(id, { callback, delay }); return id; },
    clearInterval: id => intervals.delete(id),
    setTimeout: (callback, delay) => { const id = ++timerId; timeouts.set(id, { callback, delay, at: clock + delay }); return id; },
    clearTimeout: id => timeouts.delete(id),
    requestAnimationFrame: callback => { const id = ++timerId; animationFrames.set(id, callback); return id; },
    cancelAnimationFrame: id => animationFrames.delete(id), console
  }, { filename: 'public/app.js' });
  return {
    byId, players, fetches, document, emojiButtons, curtainButtons, roomBooks, roomDrawers, roomNotes,
    async click(id) { byId(id).click(); await flush(); },
    async clickEmoji(id) { const button = emojiButtons.find(button => button.dataset.emoji === id); assert.ok(button, id); button.click(); await flush(); },
    async clickDrawer(id) { const button = roomDrawers.find(button => button.dataset.roomDrawer === id); assert.ok(button, id); button.click(); await flush(); },
    async clickNote(id) { const button = roomNotes.find(button => button.dataset.roomNote === id); assert.ok(button, id); button.click(); await flush(); },
    async submitFinal() { byId('answer').value = '1시즌'; byId('answer-form').emit('submit'); await flush(); },
    tick() { for (const timer of [...intervals.values()]) if (timer.delay === 100) timer.callback(); },
    frameTick() { const callbacks = [...animationFrames.values()]; animationFrames.clear(); callbacks.forEach(callback => callback()); },
    drainClose() { while (pendingClose.length) pendingClose.shift()(); },
    installAPI() { window.YT = { Player }; window.onYouTubeIframeAPIReady(); },
    allowMetadata() { rejectMetadata = false; },
    async releaseEmojiResponse() { releaseEmojiResponse?.(); await flush(); },
    advance(ms) {
      clock += ms;
      for (const [id, timer] of [...timeouts]) if (timer.at <= clock) { timeouts.delete(id); timer.callback(); }
      for (const timer of [...intervals.values()]) if (timer.delay === 200) timer.callback();
    }
  };
}

test('speaker plays only the configured 270–290 second clip without a visible modal', async () => {
  const game = setup(); await flush();
  assert.equal(Number(game.byId('volume').value), 10);
  await game.click('speaker');
  assert.equal(game.players.length, 1);
  const player = game.players[0]; player.ready();
  assert.equal(player.volume, 10);
  assert.deepEqual(player.loads, [{ videoId: '_gd0ZYkhT2k', startSeconds: 270, endSeconds: 290 }]);
  const dialog = game.byId('video-dialog');
  assert.equal(dialog.open, true); assert.equal(dialog.modal, false);
  assert.equal(dialog.classList.contains('audio-only'), true); assert.equal(dialog.inert, true);
  assert.equal(dialog.getAttribute('aria-hidden'), 'true');
  assert.equal(game.byId('audio-time').textContent, '0:00 / 0:20');
  player.change(1); player.time = 289.9; game.tick();
  assert.equal(player.pauses, 0);
  player.time = 290; game.tick();
  assert.equal(player.pauses, 1);
  assert.equal(game.byId('audio-time').textContent, '0:20 / 0:20');
  assert.equal(game.byId('speaker').getAttribute('aria-pressed'), 'false');
  assert.equal(game.byId('speaker-right').getAttribute('aria-pressed'), 'false');
  assert.equal(game.byId('stop-audio').disabled, true);
  await game.click('speaker-right'); player.change(1);
  assert.equal(game.byId('stop-audio').disabled, false);
  player.change(2);
  assert.equal(game.byId('stop-audio').disabled, true);
});

test('the local final excerpt plays from zero for twenty seconds and replays without an external player', async () => {
  const game = setup({ localFinalTrack: true, apiLoaded: false }); await flush();
  await game.click('speaker');
  const audio = game.byId('audio');
  assert.match(audio.src, /^\/api\/audio\/5\?token=[a-f0-9]{48}$/);
  assert.equal(audio.volume, 0.1);
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.paused, false);
  assert.equal(game.byId('audio-time').textContent, '0:00 / 0:20');
  assert.equal(game.players.length, 0);
  assert.equal(game.document.head.children.length, 0);
  assert.equal(game.byId('video-dialog').open, false);

  audio.currentTime = 19.9; game.frameTick();
  assert.equal(audio.paused, false);
  assert.equal(game.byId('speaker').getAttribute('aria-pressed'), 'true');
  audio.currentTime = 20; game.frameTick();
  assert.equal(audio.paused, true);
  assert.equal(game.byId('speaker').getAttribute('aria-pressed'), 'false');
  assert.equal(game.byId('audio-time').textContent, '0:20 / 0:20');
  assert.equal(game.byId('stop-audio').disabled, true);

  await game.click('speaker-right');
  assert.equal(audio.currentTime, 0);
  assert.equal(audio.paused, false);
  assert.equal(game.byId('speaker').getAttribute('aria-pressed'), 'true');
  assert.equal(game.byId('speaker-right').getAttribute('aria-pressed'), 'true');
  assert.equal(game.byId('stop-audio').disabled, false);
  assert.equal(game.byId('audio-time').textContent, '0:00 / 0:20');
  assert.equal(game.fetches.filter(entry => entry.path === '/api/tracks/5').length, 1);
  assert.equal(game.document.head.children.length, 0);
  audio.currentTime = 8;
  await game.click('stop-audio');
  assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 0);
  assert.equal(game.byId('speaker-right').getAttribute('aria-pressed'), 'false');
  assert.equal(game.byId('stop-audio').disabled, true);

  await game.click('speaker');
  audio.currentTime = 20; audio.emit('timeupdate');
  assert.equal(game.byId('stop-audio').disabled, true);
  assert.equal(game.byId('audio-time').textContent, '0:20 / 0:20');
  await game.click('speaker-right');
  audio.currentTime = 20; audio.paused = true; audio.ended = true; audio.emit('ended');
  assert.equal(game.byId('stop-audio').disabled, true);
  assert.equal(game.byId('speaker').getAttribute('aria-pressed'), 'false');
  assert.equal(game.byId('speaker-right').getAttribute('aria-pressed'), 'false');
});

test('answer dialog preserves quiz audio and a queued old close does not stop replay', async () => {
  const game = setup(); await flush(); await game.click('speaker');
  const player = game.players[0]; player.ready(); player.change(1);
  await game.click('terminal');
  assert.equal(game.byId('answer-dialog').modal, true);
  assert.equal(game.byId('video-dialog').open, true);
  assert.equal(player.pauses, 0);
  await game.click('stop-audio');
  assert.equal(game.byId('video-dialog').open, false);
  await game.click('dialog-play');
  assert.equal(player.loads.length, 2);
  const pausesBeforeClose = player.pauses;
  game.drainClose();
  assert.equal(player.pauses, pausesBeforeClose);
  assert.equal(game.byId('video-dialog').open, true);
  assert.equal(game.fetches.filter(entry => entry.path === '/api/tracks/5').length, 1);
});

test('completion stops audio without exposing source controls or allowing more playback', async () => {
  const game = setup(); await flush(); await game.click('speaker');
  const player = game.players[0]; player.ready(); player.change(1);
  await game.submitFinal();
  assert.equal(game.byId('success-dialog').modal, true);
  assert.equal(game.byId('flag').textContent, 'flag{playback_test}');
  const dialog = game.byId('video-dialog');
  assert.equal(dialog.open, false);
  assert.ok(player.pauses > 0);
  assert.equal(game.byId('speaker').disabled, true);
  assert.equal(game.byId('speaker-right').disabled, true);
  assert.ok(game.emojiButtons.every(button => button.disabled));
  assert.equal(greenLights(game), 0);
  assert.doesNotMatch(html, /watch-source|credits-link|\/credits|마지막 원본 영상 보기|음원 출처/);
  const loads = player.loads.length;
  game.byId('speaker').emit('click'); game.byId('dialog-play').emit('click'); await flush();
  assert.equal(player.loads.length, loads);
  assert.equal(dialog.open, false);
  await game.click('restart'); await game.click('restart-confirm'); game.drainClose();
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
  assert.equal(game.byId('speaker').disabled, false);
  assert.equal(dialog.open, false);
});

test('metadata errors restore controls and allow a fresh playback request', async () => {
  const game = setup({ metadataFailure: true }); await flush(); await game.click('speaker');
  assert.equal(game.players.length, 0);
  assert.equal(game.byId('speaker').disabled, false);
  assert.equal(game.byId('toast').textContent, '음원 연결 실패');
  assert.equal(game.byId('video-dialog').open, false);
  game.allowMetadata(); await game.click('speaker');
  assert.equal(game.players.length, 1);
  game.players[0].ready();
  assert.equal(game.players[0].loads.length, 1);
});

test('stopping during API loading prevents late initialization from starting playback', async () => {
  const game = setup({ apiLoaded: false }); await flush(); await game.click('speaker');
  assert.equal(game.players.length, 0); assert.equal(game.document.head.children.length, 1);
  assert.equal(game.byId('stop-audio').disabled, false);
  await game.click('stop-audio'); game.installAPI(); await flush();
  assert.equal(game.players.length, 0); assert.equal(game.byId('video-dialog').open, false);
  await game.click('speaker');
  assert.equal(game.players.length, 1); game.players[0].ready();
  assert.equal(game.players[0].loads.length, 1);
});

test('late player readiness after restarting cannot replay the old final clip', async () => {
  const game = setup(); await flush(); await game.click('speaker');
  const player = game.players[0];
  await game.click('restart'); await game.click('restart-confirm'); game.drainClose();
  player.ready();
  assert.equal(player.loads.length, 0);
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
});

test('API script failures surface an error and retry can initialize the player', async () => {
  const game = setup({ apiLoaded: false }); await flush(); await game.click('speaker');
  game.document.head.children[0].onerror(); await flush();
  assert.equal(game.players.length, 0);
  assert.equal(game.byId('speaker').disabled, false);
  assert.match(game.byId('toast').textContent, /플레이어에 연결하지 못했습니다/);
  await game.click('speaker');
  assert.equal(game.document.head.children.length, 2);
  game.installAPI(); await flush();
  assert.equal(game.players.length, 1); game.players[0].ready();
  assert.equal(game.players[0].loads.length, 1);
});

test('room objects stay moved and toggle back without a configured safe hint', async () => {
  for (let initialStage = 1; initialStage <= 4; initialStage++) {
    const game = setup({ initialStage, hintAvailable: false }); await flush();
    const stageLabel = `${String(initialStage).padStart(2, '0')} / 05`;
    assert.equal(game.byId('stage-label').textContent, stageLabel);
    assert.ok(game.emojiButtons.every(button => !button.disabled));
    for (const button of game.emojiButtons) {
      await game.clickEmoji(button.dataset.emoji);
      assert.equal(button.classList.contains('is-moved'), true);
      assert.equal(button.getAttribute('aria-pressed'), 'true');
      assert.ok(game.emojiButtons.every(button => !button.disabled));
      assert.equal(greenLights(game), 0);
      assert.equal(game.byId('safe-status').textContent, '잠김');
    }
    game.advance(1000);
    assert.ok(game.emojiButtons.every(button => button.classList.contains('is-moved') && !button.disabled));
    for (const button of game.emojiButtons) {
      await game.clickEmoji(button.dataset.emoji);
      assert.equal(button.classList.contains('is-moved'), false);
      assert.equal(button.getAttribute('aria-pressed'), 'false');
    }
    assert.equal(game.fetches.filter(entry => entry.path === '/api/emoji').length, 0);
    assert.equal(game.byId('stage-label').textContent, stageLabel);
    assert.equal(game.byId('hint-text').textContent, '');
    assert.equal(game.byId('emoji-feedback').textContent, '');
    assert.equal(game.byId('game').classList.contains('device-error'), false);
    assert.ok(game.emojiButtons.every(button => !button.disabled));
  }
});

test('round one device lamps advance only after each server confirmation and reveal the hint on the fourth step', async () => {
  const game = setup({ initialStage: 1, delayEmojiResponse: true }); await flush();
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
  assert.equal(game.byId('final-tools').hidden, true);
  assert.equal(greenLights(game), 0);
  assert.equal(game.byId('hint-text').textContent, '');
  assert.equal(game.byId('revealed-note').hidden, true);
  await game.clickEmoji('jingle-bells');
  const firstRequest = game.fetches.find(entry => entry.path === '/api/emoji');
  assert.deepEqual(JSON.parse(firstRequest.options.body), { device: 'jingle-bells', progress: 0 });
  assert.equal(greenLights(game), 0);
  assert.equal(game.byId('submit-answer').disabled, true);
  const jingleBells = game.emojiButtons.find(button => button.dataset.emoji === 'jingle-bells');
  assert.equal(jingleBells.classList.contains('is-moved'), true);
  assert.equal(jingleBells.disabled, false);
  assert.ok(game.emojiButtons.filter(button => button !== jingleBells).every(button => button.disabled));
  await game.clickEmoji('jingle-bells');
  assert.equal(jingleBells.classList.contains('is-moved'), false);
  assert.equal(jingleBells.getAttribute('aria-pressed'), 'false');
  assert.ok(game.emojiButtons.every(button => button.disabled));
  await game.clickEmoji('candy-cane');
  assert.equal(game.fetches.filter(entry => entry.path === '/api/emoji').length, 1);
  await game.releaseEmojiResponse();
  assert.equal(greenLights(game), 1);
  assert.equal(game.byId('submit-answer').disabled, false);
  assert.equal(jingleBells.classList.contains('is-moved'), false);
  assert.equal(jingleBells.getAttribute('aria-pressed'), 'false');
  assert.ok(game.emojiButtons.every(button => !button.disabled));
  assert.equal(game.byId('emoji-feedback').textContent, '');
  assert.equal(game.byId('toast').hidden, true);
  for (const [index, id] of ['candy-cane', 'golden-bell'].entries()) {
    await game.clickEmoji(id);
    assert.equal(greenLights(game), index + 2);
    assert.equal(game.byId('hint-text').textContent, '');
    assert.equal(game.byId('revealed-note').hidden, true);
    assert.equal(game.byId('emoji-feedback').textContent, '');
    assert.equal(game.byId('toast').hidden, true);
  }
  await game.clickEmoji('snowflake');
  const requests = game.fetches.filter(entry => entry.path === '/api/emoji');
  assert.deepEqual(requests.map(entry => JSON.parse(entry.options.body)), [{ device: 'jingle-bells', progress: 0 }, { device: 'candy-cane', progress: 1 }, { device: 'golden-bell', progress: 2 }, { device: 'snowflake', progress: 3 }]);
  assert.equal(greenLights(game), 4);
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
  assert.equal(game.byId('safe-status').textContent, '열림');
  assert.equal(game.byId('hint-text').textContent, safeHint);
  assert.equal(game.byId('revealed-note').hidden, false);
  assert.ok(game.emojiButtons.every(button => !button.disabled));
  assert.ok(game.byId('game').classList.contains('hint-revealed'));
  assert.equal(game.byId('emoji-feedback').textContent, '');
  assert.equal(game.byId('toast').hidden, true);
  assert.doesNotMatch(html, /id="sequence"|id="clear-sequence"|선택한 그림/);
  assert.ok(game.emojiButtons.every(button => button.querySelector('.selection-number') === null));
  await game.clickEmoji('snowflake'); await game.clickEmoji('jingle-bells');
  assert.equal(game.emojiButtons.find(button => button.dataset.emoji === 'snowflake').classList.contains('is-moved'), false);
  assert.equal(jingleBells.classList.contains('is-moved'), true);
  assert.equal(game.fetches.filter(entry => entry.path === '/api/emoji').length, 4);
  assert.equal(greenLights(game), 4);
});

test('safe progress and pressed devices remain when the answer moves the game to round five', async () => {
  const game = setup({ initialStage: 4 }); await flush();
  const jingleBells = game.emojiButtons.find(button => button.dataset.emoji === 'jingle-bells');
  await game.clickEmoji('jingle-bells');
  assert.equal(jingleBells.getAttribute('aria-pressed'), 'true');
  assert.equal(greenLights(game), 1);
  await game.clickDrawer('tree-gift');

  game.byId('answer').value = 'test song';
  game.byId('answer-form').emit('submit');
  await flush();
  assert.equal(game.byId('stage-label').textContent, '05 / 05');
  assert.equal(jingleBells.getAttribute('aria-pressed'), 'true');
  assert.equal(greenLights(game), 1);
  assert.equal(game.roomDrawers.find(drawer => drawer.dataset.roomDrawer === 'tree-gift').getAttribute('aria-expanded'), 'true');

  await game.clickEmoji('candy-cane');
  assert.equal(greenLights(game), 2);
  assert.equal(game.byId('safe-lights').getAttribute('aria-label'), '금고 장치 2/4 연결');
});

test('a wrong device resets the safe without text alerts and the cooldown preserves solved songs before a correct retry', async () => {
  const game = setup(); await flush();
  await game.clickEmoji('jingle-bells'); await game.clickEmoji('candy-cane');
  assert.equal(greenLights(game), 2);
  await game.clickEmoji('moon');
  assert.equal(greenLights(game), 0);
  assert.ok(game.byId('game').classList.contains('device-error'));
  assert.equal(game.byId('emoji-feedback').textContent, '');
  assert.equal(game.byId('toast').hidden, true);
  assert.ok(game.emojiButtons.every(button => button.disabled && !button.classList.contains('is-moved') && button.getAttribute('aria-pressed') === 'false'));
  assert.equal(game.byId('hint-text').textContent, '');
  assert.equal(game.byId('revealed-note').hidden, true);
  assert.equal(game.byId('stage-label').textContent, '05 / 05');
  await game.clickEmoji('jingle-bells');
  assert.equal(game.fetches.filter(entry => entry.path === '/api/emoji').length, 3);
  game.advance(3001);
  assert.ok(game.emojiButtons.every(button => !button.disabled));
  assert.equal(game.byId('game').classList.contains('device-error'), false);
  assert.equal(game.byId('emoji-feedback').textContent, '');
  assert.equal(game.byId('toast').hidden, true);
  for (const id of ['jingle-bells', 'candy-cane', 'golden-bell', 'snowflake']) await game.clickEmoji(id);
  assert.equal(greenLights(game), 4);
  assert.equal(game.byId('revealed-note').hidden, false);
  await game.click('restart'); await game.click('restart-confirm'); game.drainClose();
  assert.equal(greenLights(game), 0);
  assert.equal(game.byId('safe-status').textContent, '잠김');
  assert.ok(game.emojiButtons.every(button => button.querySelector('.selection-number') === null));
});

test('saved device progress hydrates the safe lights and allows continuing the remaining devices', async () => {
  const game = setup({ initialDeviceProgress: 2 }); await flush();
  assert.equal(greenLights(game), 2);
  assert.ok(game.emojiButtons.every(button => !button.classList.contains('is-moved') && button.getAttribute('aria-pressed') === 'false'));
  assert.equal(game.byId('revealed-note').hidden, true);
  await game.clickEmoji('golden-bell');
  assert.equal(greenLights(game), 3);
  await game.clickEmoji('snowflake');
  assert.equal(greenLights(game), 4);
  assert.equal(game.byId('revealed-note').hidden, false);
});

test('restarting while a device request is pending ignores its late response', async () => {
  const game = setup({ delayEmojiResponse: true }); await flush();
  await game.clickEmoji('jingle-bells');
  assert.equal(greenLights(game), 0);
  await game.click('restart'); await game.click('restart-confirm'); game.drainClose();
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
  await game.releaseEmojiResponse();
  assert.equal(game.byId('stage-label').textContent, '01 / 05');
  assert.equal(greenLights(game), 0);
  assert.ok(game.emojiButtons.every(button => !button.classList.contains('is-moved') && button.getAttribute('aria-pressed') === 'false'));
  assert.equal(game.byId('revealed-note').hidden, true);
});

test('either curtain control toggles the shared curtains and synchronizes both accessible actions without puzzle requests', async () => {
  const game = setup(); await flush();
  assert.equal(game.curtainButtons.length, 2);
  const requests = game.fetches.length;
  const assertCurtainsOpen = open => {
    assert.equal(game.byId('room-window').classList.contains('curtains-closed'), !open);
    for (const button of game.curtainButtons) {
      assert.equal(button.getAttribute('aria-expanded'), String(open));
      assert.match(button.getAttribute('aria-label'), open ? /커튼 닫기/ : /커튼 열기/);
    }
  };
  assertCurtainsOpen(true);
  game.curtainButtons[0].click(); await flush();
  assertCurtainsOpen(false);
  game.curtainButtons[1].click(); await flush();
  assertCurtainsOpen(true);
  assert.equal(game.fetches.length, requests);
  assert.equal(greenLights(game), 0);
});

test('books and hiding places remain independent across a stage change and a new game resets the room', async () => {
  const game = setup(); await flush();
  assert.equal(game.roomBooks.length, 2);
  const requests = game.fetches.length;
  const assertBooksPulled = expected => {
    game.roomBooks.forEach((book, index) => {
      assert.equal(book.classList.contains('is-pulled'), expected[index]);
      assert.equal(book.getAttribute('aria-pressed'), String(expected[index]));
    });
  };
  assertBooksPulled([false, false]);
  game.roomBooks[0].click(); await flush();
  assertBooksPulled([true, false]);
  game.roomBooks[1].click(); await flush();
  assertBooksPulled([true, true]);
  game.roomBooks[0].click(); await flush();
  assertBooksPulled([false, true]);
  game.curtainButtons[0].click(); await flush();
  assertBooksPulled([false, true]);
  assert.equal(game.byId('room-window').classList.contains('curtains-closed'), true);
  game.roomBooks[0].click(); await flush();
  assertBooksPulled([true, true]);
  for (const drawer of game.roomDrawers) await game.clickDrawer(drawer.dataset.roomDrawer);
  await game.click('rug-corner');
  assert.equal(game.fetches.length, requests);
  assert.equal(greenLights(game), 0);
  await game.clickEmoji('jingle-bells');
  const jingleBells = game.emojiButtons.find(button => button.dataset.emoji === 'jingle-bells');
  assert.equal(jingleBells.classList.contains('is-moved'), true);

  await game.submitFinal();
  assertBooksPulled([true, true]);
  assert.equal(game.byId('room-window').classList.contains('curtains-closed'), true);
  assert.equal(jingleBells.classList.contains('is-moved'), true);
  assert.ok(game.roomDrawers.every(drawer => drawer.classList.contains('is-open')));
  assert.equal(game.byId('room-rug').classList.contains('is-lifted'), true);
  await game.click('restart-success'); await game.click('restart-confirm'); game.drainClose();
  assertBooksPulled([false, false]);
  assert.equal(game.byId('room-window').classList.contains('curtains-closed'), false);
  assert.ok(game.curtainButtons.every(button => button.getAttribute('aria-expanded') === 'true'));
  assert.ok(game.emojiButtons.every(button => !button.classList.contains('is-moved') && button.getAttribute('aria-pressed') === 'false'));
  assert.ok(game.roomDrawers.every(drawer => !drawer.classList.contains('is-open') && drawer.getAttribute('aria-expanded') === 'false'));
  assert.equal(game.byId('room-rug').classList.contains('is-lifted'), false);
  assert.equal(game.byId('rug-corner').getAttribute('aria-expanded'), 'false');
  assert.ok(game.roomNotes.every(note => note.hidden));
});

test('the desk, bookcase and gift can be explored independently without puzzle requests', async () => {
  const game = setup({ initialStage: 1 }); await flush();
  assert.deepEqual(game.roomDrawers.map(drawer => drawer.dataset.roomDrawer).sort(), ['bookcase-left', 'bookcase-right', 'desk-cabinet', 'desk-second', 'desk-top', 'tree-gift']);
  const requests = game.fetches.length;
  const opened = new Set();
  const assertDrawers = () => game.roomDrawers.forEach(drawer => {
    const open = opened.has(drawer.dataset.roomDrawer);
    assert.equal(drawer.classList.contains('is-open'), open);
    assert.equal(drawer.getAttribute('aria-expanded'), String(open));
  });
  assertDrawers();
  for (const drawer of game.roomDrawers) {
    await game.clickDrawer(drawer.dataset.roomDrawer);
    opened.add(drawer.dataset.roomDrawer);
    assertDrawers();
  }
  for (const drawer of game.roomDrawers) {
    await game.clickDrawer(drawer.dataset.roomDrawer);
    opened.delete(drawer.dataset.roomDrawer);
    assertDrawers();
  }
  assert.equal(game.fetches.length, requests);
  assert.equal(greenLights(game), 0);
});

test('papers appear only while their hiding places are open and show the corresponding clue when read', async () => {
  const game = setup({ initialStage: 1 }); await flush();
  const requests = game.fetches.length;
  const upperBook = game.roomBooks.find(book => book.dataset.roomBook === 'upper');
  assert.ok(upperBook);
  const clues = [
    ['rug', '이 방은 들려온 순서대로 기억한다.', () => game.click('rug-corner')],
    ['tree-gift', '1장: 산타의 썰매가 지나갈 때', () => game.clickDrawer('tree-gift')],
    ['desk-second', '2장: 달콤한 제목', () => game.clickDrawer('desk-second')],
    ['orange-book', '3장: 멀리서 들려오는 금빛 소리', async () => { upperBook.click(); await flush(); }],
    ['bookcase-left', '4장: 아이유가 부른 눈 내리는 성탄절', () => game.clickDrawer('bookcase-left')]
  ];
  assert.deepEqual(game.roomNotes.map(note => note.dataset.roomNote).sort(), clues.map(([id]) => id).sort());
  assert.ok(game.roomNotes.every(note => note.hidden));
  for (const [id, text, toggle] of clues) {
    const note = game.roomNotes.find(note => note.dataset.roomNote === id);
    const dialog = game.byId('room-note-dialog');
    note.emit('click'); await flush();
    assert.equal(dialog.open, false);
    await toggle();
    assert.equal(note.hidden, false);
    assert.ok(game.roomNotes.filter(other => other !== note).every(other => other.hidden));
    await game.clickNote(id);
    assert.equal(dialog.modal, true);
    assert.equal(game.byId('room-note-title').textContent, '발견한 메모');
    assert.equal(game.byId('room-note-text').textContent, text);
    dialog.close(); game.drainClose();
    await toggle();
    assert.equal(note.hidden, true);
    note.emit('click'); await flush();
    assert.equal(dialog.open, false);
  }
  assert.equal(game.byId('room-rug').classList.contains('is-lifted'), false);
  assert.equal(game.byId('rug-corner').getAttribute('aria-expanded'), 'false');
  assert.equal(game.roomDrawers.find(button => button.dataset.roomDrawer === 'tree-gift').getAttribute('aria-expanded'), 'false');
  assert.equal(upperBook.getAttribute('aria-expanded'), 'false');
  assert.equal(game.fetches.length, requests);
  assert.equal(greenLights(game), 0);
});

test('without hints the final room keeps objects interactive and all clues hidden', async () => {
  const game = setup({ hintAvailable: false }); await flush();
  assert.equal(game.byId('hint-safe').hidden, true);
  await game.clickDrawer('tree-gift');
  await game.click('rug-corner');
  await game.clickDrawer('desk-second');
  await game.clickDrawer('bookcase-left');
  const upperBook = game.roomBooks.find(book => book.dataset.roomBook === 'upper');
  assert.ok(upperBook);
  upperBook.click(); await flush();
  assert.equal(game.roomDrawers.find(button => button.dataset.roomDrawer === 'tree-gift').getAttribute('aria-expanded'), 'true');
  assert.equal(game.byId('rug-corner').getAttribute('aria-expanded'), 'true');
  assert.ok(game.roomNotes.every(note => note.hidden));
  assert.equal(game.fetches.some(entry => entry.path === '/api/emoji'), false);
});
