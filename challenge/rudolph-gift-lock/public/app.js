const byId = id => document.getElementById(id);
const chat = byId('chat');
const hint = byId('hint');
const promptInput = byId('prompt');
const flagInput = byId('flagInput');
const result = byId('result');
let requestPending = false;

async function api(path, body) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function render(state) {
  byId('score').textContent = state.score + '점';
  if (state.hint) byId('hintLabel').textContent = '힌트 다시 보기 (차감 완료)';
  if (state.flag) {
    byId('flag').textContent = '발급된 플래그 · ' + state.flag;
    byId('flag').hidden = false;
  }
  if (state.complete) {
    if (!state.hint) hint.hidden = true;
    byId('giftCard').classList.add('open');
    byId('lockTitle').textContent = '🔓 선물함 열림';
    result.className = 'ok';
    result.textContent = '정답입니다! 최종 점수 ' + state.score + '점';
    flagInput.readOnly = true;
    byId('unlock').disabled = true;
  }
}

function addMessage(label, message, own = false) {
  const node = document.createElement('div');
  node.className = own ? 'message mine' : 'message';
  node.textContent = label + ' › ' + message;
  chat.append(node);
  chat.scrollTop = chat.scrollHeight;
}

const initialState = api('state').then(render).catch(() => {
  addMessage('알림', '서버 연결을 확인해 주세요.');
});

hint.addEventListener('toggle', async () => {
  if (!hint.open) return;
  await initialState;
  try {
    render(await api('hint', {}));
  } catch (error) {
    hint.open = false;
    addMessage('알림', error.message);
  }
});

byId('chatForm').addEventListener('submit', async event => {
  event.preventDefault();
  const message = promptInput.value.trim();
  if (!message || requestPending) return;
  requestPending = true;
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  button.textContent = '답변 중…';
  try {
    await initialState;
    const reply = await api('chat', { message });
    addMessage('나', message, true);
    if (promptInput.value.trim() === message) promptInput.value = '';
    addMessage('관제봇', reply.reply);
    if (reply.issued) addMessage('채점기', '플래그가 발급되었습니다. 선물함 키패드를 확인하세요.');
    render(reply);
  } catch (error) {
    addMessage('알림', error.message);
  } finally {
    requestPending = false;
    button.disabled = false;
    button.textContent = '보내기';
  }
});

byId('flagForm').addEventListener('submit', async event => {
  event.preventDefault();
  await initialState;
  try {
    const verdict = await api('flag', { flag: flagInput.value });
    render(verdict);
    if (verdict.complete) return;
    result.className = 'error';
    result.textContent = '틀렸습니다.';
  } catch (error) {
    result.className = 'error';
    result.textContent = error.message;
  }
});
