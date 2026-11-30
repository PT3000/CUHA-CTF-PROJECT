(() => {
'use strict';

const board = document.querySelector('#board');
const marks = document.querySelector('#marks');
const score = document.querySelector('#score');
const feedback = document.querySelector('#feedback');
const completion = document.querySelector('#completion');
const flag = document.querySelector('#flag');
const width = 640;
const height = 480;
let pending = false;
let finished = false;
let retryUntil = 0;
let cooldownTimer;

function position(element, x, y) {
  element.style.left = `${x / width * 100}%`;
  element.style.top = `${y / height * 100}%`;
}

function renderCooldown() {
  const seconds = Math.ceil((retryUntil - performance.now()) / 1000);
  board.dataset.cooldown = String(seconds > 0);
  if (seconds > 0) {
    const message = `오답 · ${seconds}초 뒤에 다시 시도할 수 있어요.`;
    if (feedback.textContent !== message) feedback.textContent = message;
    cooldownTimer = setTimeout(renderCooldown, Math.min(1000, retryUntil - performance.now()));
  } else {
    feedback.textContent = '다시 시도할 수 있어요.';
  }
}

function render(state) {
  marks.replaceChildren(...state.found.map(({ x, y }) => {
    const ring = document.createElement('span');
    ring.className = 'mark';
    position(ring, x, y);
    ring.style.width = `${26 / width * 100}%`;
    return ring;
  }));
  score.textContent = `${state.found.length} / 5`;
  finished = state.found.length === 5;
  board.dataset.done = String(finished);
  completion.hidden = !finished;
  flag.textContent = state.flag ?? '';

  clearTimeout(cooldownTimer);
  retryUntil = performance.now() + state.retryMs;
  if (state.retryMs > 0) {
    renderCooldown();
    return;
  }
  board.dataset.cooldown = 'false';
  feedback.textContent = {
    correct: '맞았어요. 빨간 원으로 표시했습니다.',
    repeated: '이미 찾은 곳이에요.',
    complete: '모든 정답을 찾았습니다.',
    ready: '틀린 그림에서 달라진 곳을 누르세요.',
  }[state.outcome];
}

async function requestState(point) {
  pending = true;
  board.setAttribute('aria-busy', 'true');
  try {
    const response = point ? await fetch('./api/guess', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(point),
    }) : await fetch('./api/game');

    if (!response.ok && response.status !== 429) throw new Error('Could not load puzzle state');
    render(await response.json());
  } catch {
    feedback.textContent = '연결에 문제가 생겼어요. 잠시 뒤 다시 눌러 주세요.';
  } finally {
    pending = false;
    board.setAttribute('aria-busy', 'false');
  }
}

board.addEventListener('click', event => {
  if (pending || finished || performance.now() < retryUntil) return;
  const rect = board.getBoundingClientRect();
  const x = Math.min(width, Math.max(0, (event.clientX - rect.left) * width / rect.width));
  const y = Math.min(height, Math.max(0, (event.clientY - rect.top) * height / rect.height));
  void requestState({ x, y });
});

void requestState();

})();
