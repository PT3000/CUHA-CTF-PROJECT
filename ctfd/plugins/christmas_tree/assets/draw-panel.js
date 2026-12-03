function newRequestId() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  // getRandomValues also works when the event is served over plain HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const effectIcons = {
  stars: ['effect-stars', '✧'],
  moon: ['effect-moon', '◕'],
  night: ['effect-night', '☾'],
  snowcover: ['effect-snowbank', ''],
  snowfall: ['', '❄︎'],
};

function rewardIcon(item, reward) {
  if (item?.asset) {
    const image = new Image();
    image.alt = '';
    image.src = item.asset;
    return image;
  }
  const icon = document.createElement('span');
  icon.className = 'ornament-icon';
  if (reward.ornamentId === '9') {
    icon.classList.add('ornament-led');
  } else {
    const [style, symbol] = effectIcons[reward.effect] ?? ['', reward.name];
    icon.classList.add('effect-icon');
    if (style) icon.classList.add(style);
    icon.textContent = symbol;
  }
  return icon;
}

export function setupDrawPanel(runEconomyAction) {
  const button = document.getElementById('draw-once');
  const buttonLabel = document.getElementById('draw-button-label');
  const feedback = document.getElementById('draw-feedback');
  const stage = document.getElementById('draw-stage');
  const preview = document.getElementById('draw-preview');
  const resultName = document.getElementById('draw-result-name');
  const collected = document.getElementById('draw-collected');
  const odds = document.getElementById('draw-odds');
  const rows = document.getElementById('draw-odds-rows');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let team = null;
  let items = [];
  let remainingWeight = 0;
  let busy = false;
  let presenting = false;
  let storageKey = '';
  let pendingId = '';

  function updateButton() {
    const canDraw = remainingWeight > 0 && team.points >= team.drawCost;
    button.disabled = presenting || busy || (!pendingId && !canDraw);
    if (presenting && stage.dataset.phase === 'opening') buttonLabel.textContent = '상자를 여는 중…';
    else if (presenting) buttonLabel.textContent = '획득 완료';
    else if (busy) buttonLabel.textContent = '처리 중…';
    else if (pendingId) buttonLabel.textContent = '지난 뽑기 결과 확인';
    else if (!remainingWeight && items.some(item => item.reserved)) buttonLabel.textContent = '남은 장식은 선물에서 열어 주세요';
    else if (!remainingWeight) buttonLabel.textContent = '모두 획득했어요';
    else if (!canDraw) buttonLabel.textContent = '포인트 부족';
    else buttonLabel.textContent = `1회 뽑기 · ${team.drawCost}pt`;
  }

  function renderOdds() {
    if (!odds.open || !team) return;
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = item.name;
      row.append(heading);
      row.insertCell().textContent = `${(item.weight / 100).toFixed(2)}%`;
      const chance = row.insertCell();
      if (item.owned) chance.textContent = '보유 중';
      else if (item.reserved) chance.textContent = '선물에 포함';
      else chance.textContent = `${(item.weight * 100 / remainingWeight).toFixed(2)}%`;
      fragment.append(row);
    }
    rows.replaceChildren(fragment);
  }
  odds.addEventListener('toggle', renderOdds);

  function savePending(id) {
    pendingId = id;
    try {
      if (id) sessionStorage.setItem(storageKey, id);
      else sessionStorage.removeItem(storageKey);
    } catch { /* The in-memory ID still covers retries on this page. */ }
  }

  function showFeedback(state, message) {
    feedback.dataset.state = state;
    feedback.textContent = message;
  }

  function clearResult() {
    preview.replaceChildren();
    resultName.textContent = '';
    delete stage.dataset.special;
  }

  function pauseMotion(ms) {
    if (ms <= 0 || reducedMotion.matches) return Promise.resolve();
    return new Promise(resolve => window.setTimeout(resolve, ms));
  }

  function reportFailure(message) {
    showFeedback('error', pendingId ? '결과를 받지 못했어요. 지난 뽑기 결과를 다시 확인해 주세요.' : message || '뽑기 결과를 확인하지 못했어요.');
  }

  button.addEventListener('click', async () => {
    if (button.disabled || !team) return;
    if (!pendingId) savePending(newRequestId());
    const key = storageKey;
    const start = performance.now();
    let reward;
    let errorMessage = '';
    presenting = true;
    clearResult();
    stage.dataset.phase = 'opening';
    showFeedback('', '상자를 여는 중이에요.');
    updateButton();
    try {
      await runEconomyAction({ action: 'draw', requestId: pendingId }, value => {
        reward = value;
      }, (_state, message) => {
        errorMessage = message;
      }, () => {
        if (storageKey === key) savePending('');
      });
      if (storageKey !== key) return;
      if (!reward?.name) {
        reportFailure(errorMessage);
        return;
      }

      await pauseMotion(650 - (performance.now() - start));
      if (storageKey !== key) return;
      const item = items.find(entry => reward.ornamentId ? entry.ornamentId === reward.ornamentId : entry.effect === reward.effect);
      preview.replaceChildren(rewardIcon(item, reward));
      resultName.textContent = reward.name;
      if (item?.weight === 50) stage.dataset.special = 'true';
      stage.dataset.phase = 'reveal';
      // A reload before the reveal can still recover the confirmed server receipt.
      savePending('');
      const hint = reward.effect ? '트리 꾸미기에서 적용할 수 있어요.' : '장식함에서 트리에 배치할 수 있어요.';
      showFeedback('success', `${reward.name} 획득! ${hint}`);
      updateButton();
      await pauseMotion(500);
    } catch (error) {
      if (storageKey === key) reportFailure(error.message);
    } finally {
      if (storageKey === key) {
        presenting = false;
        if (stage.dataset.phase === 'opening') stage.dataset.phase = 'idle';
        updateButton();
      }
    }
  });

  return {
    sync(state) {
      const key = `christmas-tree:draw:${location.pathname}:${state.teamId}`;
      if (storageKey !== key) {
        presenting = false;
        stage.dataset.phase = 'idle';
        clearResult();
        showFeedback('', '');
        storageKey = key;
        pendingId = '';
        try { pendingId = sessionStorage.getItem(key) || ''; } catch { /* Storage is optional. */ }
      }
      team = state;
      const reserved = new Set(state.reservedOrnamentIds);
      items = state.drawItems.map(item => ({
        ...item,
        owned: item.ornamentId ? (state.inventory[item.ornamentId] || 0) > 0 : state.purchasedEffects.includes(item.effect),
        reserved: reserved.has(item.ornamentId),
      }));
      remainingWeight = items.reduce((sum, item) => sum + (item.owned || item.reserved ? 0 : item.weight), 0);
      collected.textContent = `${items.filter(item => item.owned).length} / ${items.length}`;
      updateButton();
      renderOdds();
    },
    setBusy(value) {
      busy = value;
      if (team) updateButton();
    },
  };
}
