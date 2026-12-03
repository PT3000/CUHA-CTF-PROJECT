import './scene-export.js?v=b02204d4f48e';
import { setupDrawPanel } from './draw-panel.js?v=4dcd7b7b6646';

(() => {
  const treePage = document.querySelector('.christmas-tree');
  const submitButton = document.querySelector('#submit-tree');
  const submitStatus = document.querySelector('#tree-submit-status');
  const teamFeedback = document.querySelector('#team-feedback');
  const layoutFeedback = document.querySelector('#layout-feedback');
  const treeTitle = document.querySelector('#tree-title');
  const tray = document.querySelector('#ornament-tray');
  const unlockedCount = document.querySelector('#unlocked-count');
  const placedCount = document.querySelector('#placed-count');
  const decorations = document.querySelector('#tree-decorations');
  const santa = document.querySelector('#santa');
  const santaParcel = santa.querySelector('.santa-parcel');
  const giftPackages = document.querySelector('#gift-packages').content.querySelectorAll('img');
  const giftRow = document.querySelector('#gift-row');
  const openNextGift = document.querySelector('#open-next-gift');
  const stageStatus = document.querySelector('#stage-status');
  const resetLayout = document.querySelector('#reset-layout');
  const removeDecoration = document.querySelector('#remove-decoration');
  const sizeControl = document.querySelector('#ornament-size-control');
  const sizeLabel = document.querySelector('#ornament-size-label');
  const sizeInput = document.querySelector('#ornament-size');
  const sizeValue = document.querySelector('#ornament-size-value');
  const pointBalance = document.querySelector('#point-balance');
  const pointAdjustment = document.querySelector('#point-adjustment');
  const solvedCount = document.querySelector('#solved-count');
  const challengeCount = document.querySelector('#challenge-count');
  const effectsPanel = document.querySelector('#effects-panel');
  const effectList = document.querySelector('#owned-effects');
  const effectsFeedback = document.querySelector('#effects-feedback');
  const scene = document.querySelector('.tree-scene');
  const scenePicker = document.querySelector('#scene-picker');
  const sceneChoices = Array.from(scenePicker.querySelectorAll('[data-scene-choice]'));
  const sceneIds = new Set(sceneChoices.map(choice => choice.dataset.sceneChoice));
  const dollTemplate = document.getElementById('draw-doll-template');
  const treeArt = document.querySelector('#tree-art');
  const lightCords = document.querySelector('#light-cords');
  const growthName = document.querySelector('#growth-name');
  const growthPicker = document.querySelector('#growth-picker');
  const growthChoices = Array.from(growthPicker.querySelectorAll('button[data-growth-choice]'));

  const ornaments = new Map(
    Array.from(tray.querySelectorAll('button[data-ornament]'), (button) => [button.dataset.ornament, button]),
  );
  const effectButtons = new Map();
  let owned = new Map();
  const placed = new Map();
  let ownedEffects = new Set();
  let activeEffects = new Set();
  const pointFormat = new Intl.NumberFormat('ko-KR');
  const presentId = '10';
  const presentColors = Array.from(giftPackages, (image) => image.getAttribute('src'));
  const remainingPresentColors = [...presentColors];
  const cordId = '8';
  const ledStrandId = '9';
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const growthStages = ['묘목', '어린 전나무', '성탄 전나무', '별빛 전나무', '세계수'];
  const defaultPositions = {
    1: { x: 0.5, y: 0.095 },
    2: { x: 0.39, y: 0.44 },
    3: { x: 0.62, y: 0.5 },
    4: { x: 0.32, y: 0.67 },
    5: { x: 0.68, y: 0.73 },
    6: { x: 0.48, y: 0.68 },
    7: { x: 0.5, y: 0.24 },
    8: { x: 0.8, y: 0.48 },
    9: { x: 0.6, y: 0.62 },
    10: { x: 0.13, y: 0.9 },
    11: { x: 0.79, y: 0.83 },
    13: { x: 0.55, y: 0.55 },
    14: { x: 0.43, y: 0.76 },
    15: { x: 0.56, y: 0.37 },
    16: { x: 0.44, y: 0.34 },
    17: { x: 0.38, y: 0.56 },
  };

  let selection = null;
  let nextPlacementId = 1;
  let growthIndex = -1;
  let pointer = null;
  let suppressPointerClick = false;
  let points = 0;
  let solved = 0;
  let totalChallenges = 0;
  let pendingGiftIds = [];
  let giftStorageKey = '';
  let unconfirmedGift = '';
  let deliverySlot = 0;
  let csrfToken = '';
  let ready = false;
  let economyBusy = false;
  let refreshing = false;
  let pendingRequests = 0;
  let requestQueue = Promise.resolve();
  let maxPlacements = Infinity;
  let layoutVersion = 0;
  let activeTeamId = null;
  let layoutDirty = false;
  let savingLayout = false;
  let saveTimer = 0;
  let refreshTimer = 0;
  let pageActive = true;
  let teamPollingAllowed = true;
  let renderedView = null;
  const drawPanel = setupDrawPanel(runEconomyAction);

  function addOwnedDolls(items) {
    for (const item of items) {
      const id = item.ornamentId;
      if (!id || !quantityOwned(id) || ornaments.has(id)) continue;
      const button = dollTemplate.content.firstElementChild.cloneNode(true);
      button.dataset.ornament = id;
      button.dataset.name = item.name;
      button.querySelector('img').src = item.asset;
      button.querySelector('.doll-name').textContent = item.name;
      ornaments.set(id, button);
      tray.append(button);
    }
  }

  function currentScene() {
    if (activeEffects.has('santa-miku')) return 'santa-miku';
    return activeEffects.has('indoor') ? 'indoor' : 'outdoor';
  }

  function syncEffectButtons(items) {
    for (const [effect, button] of effectButtons) {
      if (!ownedEffects.has(effect)) {
        button.remove();
        effectButtons.delete(effect);
      }
    }
    for (const { effect, name } of items) {
      if (!ownedEffects.has(effect) || sceneIds.has(effect) || effectButtons.has(effect)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tree-effect';
      button.dataset.effect = effect;
      button.textContent = name;
      effectButtons.set(effect, button);
      effectList.append(button);
    }
    effectsPanel.hidden = effectButtons.size === 0;
  }

  function ornamentName(id) {
    const button = ornaments.get(id);
    return button.dataset.name || button.getAttribute('aria-label') || button.textContent.trim();
  }

  function drawPresentColor() {
    if (remainingPresentColors.length === 0) remainingPresentColors.push(...presentColors);

    const colorIndex = Math.floor(Math.random() * remainingPresentColors.length);
    return remainingPresentColors.splice(colorIndex, 1)[0];
  }

  function cloneIcon(id, presentColor) {
    const icon = ornaments.get(id).querySelector('.ornament-icon').cloneNode(true);
    icon.setAttribute('aria-hidden', 'true');
    if (presentColor) icon.querySelector('img').src = presentColor;
    return icon;
  }

  function quantityOwned(id) {
    return owned.get(id) ?? 0;
  }

  function quantityAvailable(id) {
    let available = quantityOwned(id);
    for (const entry of placed.values()) {
      if (entry.ornamentId === id) available -= 1;
    }
    return available;
  }

  function updateSizeControl(entry) {
    sizeControl.hidden = !entry;
    if (!entry) return;

    sizeLabel.textContent = entry.start ? '전구 줄 길이' : '장식 크기';
    sizeInput.value = entry.size;
    sizeValue.value = `${entry.size}%`;
    sizeInput.setAttribute('aria-valuetext', sizeValue.value);
  }

  function updateInterface() {
    let total = 0;
    const layoutFull = placed.size >= maxPlacements;
    for (const [id, button] of ornaments) {
      const count = quantityOwned(id);
      const available = quantityAvailable(id);
      total += count;
      const unavailable = layoutFull || available <= 0;
      button.setAttribute('aria-disabled', String(unavailable));
      button.toggleAttribute('disabled', unavailable);

      if (count > 0) button.dataset.unlocked = 'true';
      if (count > 0 && available === 0) button.dataset.exhausted = 'true';
      else delete button.dataset.exhausted;

      const quantity = button.querySelector('.ornament-quantity');
      quantity.textContent = count > 0 ? `${available}/${count}` : '';
      const availableLabel = layoutFull ? '배치 한도 도달' : `배치 가능 ${available}개`;
      button.setAttribute('aria-label', count > 0 ? `${ornamentName(id)}, ${availableLabel}, 보유 ${count}개` : `${ornamentName(id)}, 잠김`);
      button.setAttribute('aria-pressed', String(selection?.ornamentId === id));
    }

    for (const [id, { button, start }] of placed) {
      const selected = selection?.placementId === id;
      button.setAttribute('aria-pressed', String(selected && selection.cordEnd !== 'start'));
      if (start) start.button.setAttribute('aria-pressed', String(selected && selection.cordEnd === 'start'));
    }

    tray.dataset.count = String(total);
    unlockedCount.textContent = total;
    placedCount.textContent = placed.size;
    resetLayout.disabled = placed.size === 0;
    removeDecoration.disabled = !selection?.placementId;
    updateSizeControl(placed.get(selection?.placementId));
    scene.toggleAttribute('data-placing', selection !== null || Boolean(pointer?.preview));
  }

  function announce(message) {
    stageStatus.textContent = message;
  }

  function updateEconomyControls() {
    pointBalance.textContent = ready ? pointFormat.format(points) : '—';
    pointAdjustment.hidden = !ready || points >= 0;
    solvedCount.textContent = ready ? solved : '—';
    challengeCount.textContent = ready ? totalChallenges : '—';
    for (const choice of sceneChoices) {
      const id = choice.dataset.sceneChoice;
      const unlocked = id === 'outdoor' || ownedEffects.has(id);
      choice.hidden = id === 'santa-miku' && !unlocked;
      choice.disabled = !ready || economyBusy || !unlocked;
      choice.setAttribute('aria-pressed', String(id === currentScene()));
    }
    drawPanel.setBusy(economyBusy);

    for (const [effect, button] of effectButtons) {
      button.disabled = !ready || economyBusy;
      button.setAttribute('aria-pressed', String(activeEffects.has(effect)));
    }
  }

  function showEffectsFeedback(state, message) {
    setFeedback(effectsPanel.hidden ? teamFeedback : effectsFeedback, state, message);
  }

  function setFeedback(element, state, message) {
    element.dataset.state = state;
    if (element.textContent !== message) element.textContent = message;
  }

  function showTeamFeedback(state, message) {
    setFeedback(teamFeedback, state, message);
  }

  function enqueueRequest(task) {
    pendingRequests += 1;
    const run = requestQueue.then(task).finally(() => { pendingRequests -= 1; });
    requestQueue = run.catch(() => {});
    return run;
  }

  async function requestTeam(payload, expectedTeamId = activeTeamId) {
    const response = await fetch(payload ? './api/action' : './api/state', {
      method: payload ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      headers: payload
        ? { 'Accept': 'application/json', 'Content-Type': 'application/json', 'CSRF-Token': csrfToken }
        : { 'Accept': 'application/json' },
      body: payload ? JSON.stringify({ ...payload, expectedTeamId }) : undefined,
    });
    const expired = response.redirected || response.status === 401 || response.status === 403;
    if (!payload && expired) {
      teamPollingAllowed = false;
      stopTeamPolling();
    }
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      throw new Error(expired ? '다시 로그인하고 팀 트리를 열어 주세요.' : '팀 트리 서버에 연결하지 못했어요.');
    }
    return { response, data: await response.json() };
  }

  function applyTeamState(state, forceLayout = false) {
    activeTeamId = state.teamId;
    const initial = !ready;
    const nextGiftKey = `christmas-tree:gift:${location.pathname}:${state.teamId}`;
    const teamChanged = nextGiftKey !== giftStorageKey;
    if (teamChanged) {
      window.clearTimeout(saveTimer);
      saveTimer = 0;
      layoutDirty = false;
      pointer = null;
      giftStorageKey = nextGiftKey;
      unconfirmedGift = '';
      try { unconfirmedGift = sessionStorage.getItem(nextGiftKey) || ''; } catch { /* Storage is optional. */ }
    }
    const { csrfToken: nextToken, layoutVersion: version, placements, growth, ...view } = state;
    const viewKey = JSON.stringify(view);
    const needsLayout = initial || teamChanged || forceLayout || (version !== layoutVersion && !layoutDirty && !savingLayout && !pointer);
    csrfToken = nextToken ?? '';
    if (!needsLayout && viewKey === renderedView) return;

    ready = true;
    if (submitButton.dataset.open === 'yes' && !submitButton.hasAttribute('aria-busy')) {
      submitButton.disabled = false;
    }
    points = state.points;
    solved = state.solved;
    totalChallenges = state.total;
    maxPlacements = state.maxPlacements ?? Infinity;
    owned = new Map(Object.entries(state.inventory));
    ownedEffects = new Set(state.purchasedEffects);
    syncEffectButtons(state.drawItems);
    addOwnedDolls(state.drawItems);
    drawPanel.sync(state);
    const nextEffects = new Set(state.activeEffects);
    for (const effect of new Set([...activeEffects, ...nextEffects])) {
      scene.toggleAttribute(`data-effect-${effect}`, nextEffects.has(effect));
    }
    activeEffects = nextEffects;

    treeTitle.textContent = `${state.teamName} 팀 트리`;

    const giftIds = state.pendingGiftIds ?? [];
    const receivedGift = !teamChanged && giftIds.length > pendingGiftIds.length;
    pendingGiftIds = giftIds;
    if (receivedGift) {
      showTeamFeedback('success', '문제 풀이 보상으로 선물이 도착했어요.');
      if (pendingGiftIds.length <= giftPackages.length) deliverGift(pendingGiftIds.length);
    }
    renderGifts();

    if (needsLayout) {
      layoutVersion = version;
      restoreLayout(placements, growth);
    }
    updateInterface();
    updateEconomyControls();
    updateGrowthChoices();
    renderedView = viewKey;
  }

  async function refreshTeam() {
    if (refreshing || pendingRequests) return;
    refreshing = true;
    try {
      await enqueueRequest(async () => {
        const { response, data } = await requestTeam();
        if (!response.ok || !data.state) throw new Error(data.error || '팀 트리 정보를 불러오지 못했어요.');
        const initial = !ready;
        applyTeamState(data.state);
        if (initial || teamFeedback.dataset.state === 'error') showTeamFeedback('success', '팀 트리와 연동됐어요.');
      });
    } catch (error) {
      showTeamFeedback('error', error instanceof TypeError ? '서버 연결이 끊겼어요. 잠시 후 다시 시도해 주세요.' : error.message);
    } finally {
      refreshing = false;
    }
  }

  async function runEconomyAction(payload, onSuccess, feedback, onRejected) {
    if (!ready || economyBusy) return false;
    const expectedTeamId = activeTeamId;
    economyBusy = true;
    updateEconomyControls();
    renderGifts();
    try {
      return await enqueueRequest(async () => {
        const { response, data } = await requestTeam(payload, expectedTeamId);
        if (!response.ok || !data.state) {
          if (data.state && (response.status === 400 || response.status === 409)) onRejected?.();
          if (data.state) applyTeamState(data.state);
          throw new Error(data.error || '요청을 처리하지 못했어요.');
        }
        onSuccess(data.reward);
        applyTeamState(data.state);
        return true;
      });
    } catch (error) {
      feedback('error', error instanceof TypeError ? '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.' : error.message);
      return false;
    } finally {
      economyBusy = false;
      updateEconomyControls();
      renderGifts();
    }
  }

  function layoutSnapshot() {
    const placements = Array.from(placed.values(), (entry) => {
      const data = { ornamentId: entry.ornamentId, ...entry.position, size: entry.size };
      if (entry.start) {
        data.startX = entry.start.position.x;
        data.startY = entry.start.position.y;
      }
      if (entry.ornamentId === presentId) data.presentColor = presentColors.indexOf(entry.presentColor);
      return data;
    });
    return { layoutVersion, placements, growth: growthIndex + 1 };
  }

  async function saveLayout() {
    if (!layoutDirty) return true;
    layoutDirty = false;
    savingLayout = true;
    try {
      const { response, data } = await requestTeam({ action: 'save-layout', ...layoutSnapshot() });
      if (response.status >= 400 && response.status < 500 && data.state) {
        layoutDirty = false;
        window.clearTimeout(saveTimer);
        saveTimer = 0;
        applyTeamState(data.state, true);
        const conflictMessage = '팀원이 먼저 저장한 배치를 불러왔어요. 방금 변경하려던 장식은 다시 배치해 주세요.';
        setFeedback(layoutFeedback, 'error', response.status === 409 ? conflictMessage : data.error || '배치를 저장하지 못했어요.');
        return false;
      }
      if (!response.ok || !data.state) throw new Error(data.error || '배치를 저장하지 못했어요.');
      layoutVersion = data.state.layoutVersion;
      applyTeamState(data.state);
      if (!layoutDirty) setFeedback(layoutFeedback, 'success', '팀 트리에 저장했어요.');
      return !layoutDirty;
    } catch {
      layoutDirty = true;
      setFeedback(layoutFeedback, 'error', '배치를 저장하지 못했어요. 연결이 복구되면 다시 시도해요.');
      return false;
    } finally {
      savingLayout = false;
    }
  }

  async function submitTree() {
    if (!ready || pointer || submitButton.disabled) return;
    const teamId = activeTeamId;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    setFeedback(submitStatus, '', '트리 사진을 제출하는 중이에요.');
    window.clearTimeout(saveTimer);
    saveTimer = 0;

    try {
      await enqueueRequest(async () => {
        if (teamId !== activeTeamId || pointer || !await saveLayout() || teamId !== activeTeamId) {
          throw new Error('장식 배치를 먼저 확인해 주세요.');
        }
        const response = await fetch(submitButton.dataset.url, {
          method: 'POST',
          credentials: 'same-origin',
          signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/json', 'CSRF-Token': csrfToken },
          body: JSON.stringify({ teamId, layoutVersion }),
        });
        const result = await response.json().catch(() => ({}));
        if (result.closed) submitButton.dataset.open = 'no';
        if (!response.ok || !result.submitted) {
          throw new Error(result.error || '트리 사진을 제출하지 못했어요. 다시 시도해 주세요.');
        }
      });
      setFeedback(submitStatus, 'success', '우리 팀 트리를 제출했어요. 마감 전까지 다시 제출할 수 있어요.');
    } catch (error) {
      setFeedback(submitStatus, 'error', error instanceof TypeError || error instanceof DOMException
        ? '트리 사진을 제출하지 못했어요. 다시 시도해 주세요.' : error.message);
    } finally {
      submitButton.removeAttribute('aria-busy');
      submitButton.disabled = submitButton.dataset.open !== 'yes';
    }
  }

  function scheduleLayoutSave(delay = 450) {
    if (!ready) return;
    layoutDirty = true;
    setFeedback(layoutFeedback, '', '팀 트리에 저장하는 중이에요.');
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = 0;
      enqueueRequest(saveLayout);
    }, delay);
  }

  scenePicker.addEventListener('click', (event) => {
    const choice = event.target.closest('button[data-scene-choice]');
    if (!choice || choice.disabled) return;

    const next = choice.dataset.sceneChoice;
    const current = currentScene();
    if (next === current) return;
    const active = next !== 'outdoor';
    runEconomyAction({ action: 'toggle-effect', effect: active ? next : current, active }, () => {
      showEffectsFeedback('success', `${choice.textContent} 배경을 적용했어요.`);
    }, showEffectsFeedback);
  });

  effectList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-effect]');
    if (!button || button.disabled) return;
    const effect = button.dataset.effect;
    const active = !activeEffects.has(effect);
    runEconomyAction({ action: 'toggle-effect', effect, active }, () => {
      showEffectsFeedback('success', `${button.textContent} 효과를 ${active ? '켰어요' : '껐어요'}.`);
    }, showEffectsFeedback);
  });

  function positionOnScene(clientX, clientY) {
    const bounds = scene.getBoundingClientRect();
    return {
      x: (clientX - bounds.left) / bounds.width,
      y: (clientY - bounds.top) / bounds.height,
    };
  }

  function isOnScene({ x, y }) {
    return x >= 0 && x <= 1 && y >= 0 && y <= 1;
  }

  function renderCords(dragPosition) {
    const viewWidth = 1000;
    const viewHeight = 600;
    const paths = [];

    for (const [id, cord] of placed) {
      if (!cord.start) continue;

      const isLed = cord.ornamentId === ledStrandId;
      const dragging = dragPosition && pointer?.placementId === id;
      const start = dragging && pointer.cordEnd === 'start' ? dragPosition : cord.start.position;
      const end = dragging && pointer.cordEnd === 'end' ? dragPosition : cord.position;
      const startX = start.x * viewWidth;
      const startY = start.y * viewHeight;
      const endX = end.x * viewWidth;
      const endY = end.y * viewHeight;
      const span = Math.hypot(endX - startX, endY - startY);
      const controlX = (startX + endX) / 2;
      const controlY = Math.min(viewHeight, (startY + endY) / 2 + Math.min(85, span * 0.2));
      const group = document.createElementNS(svgNamespace, 'g');
      if (isLed) group.setAttribute('class', 'led-strand');
      const line = document.createElementNS(svgNamespace, 'path');
      line.setAttribute('class', 'cord-line');
      line.setAttribute('fill', 'none');
      line.setAttribute('d', `M ${startX} ${startY} Q ${controlX} ${controlY} ${endX} ${endY}`);
      group.append(line);

      const bulbs = isLed ? Math.min(24, Math.max(2, Math.round(span / 29))) : Math.min(16, Math.max(1, Math.round(span / 48)));
      const bulbRadius = isLed ? 5.5 : 4;
      for (let index = 1; index <= bulbs; index += 1) {
        const t = index / (bulbs + 1);
        const startWeight = (1 - t) ** 2;
        const controlWeight = 2 * (1 - t) * t;
        const endWeight = t ** 2;
        const bulb = document.createElementNS(svgNamespace, 'circle');
        bulb.setAttribute('class', isLed ? 'cord-bulb led-bulb' : 'cord-bulb');
        bulb.setAttribute('cx', startWeight * startX + controlWeight * controlX + endWeight * endX);
        const bulbY = 5 + startWeight * startY + controlWeight * controlY + endWeight * endY;
        bulb.setAttribute('cy', Math.min(viewHeight - bulbRadius, bulbY));
        bulb.setAttribute('r', bulbRadius);
        group.append(bulb);
      }

      paths.push(group);
    }

    lightCords.replaceChildren(...paths);
  }

  function createPlacementButton(ornamentId, placementId, cordEnd, presentColor) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tree-ornament';
    button.dataset.ornament = ornamentId;
    button.dataset.placementId = placementId;
    if (cordEnd) button.dataset.cordEnd = cordEnd;
    const name = ornamentName(ornamentId);
    const label = cordEnd ? `${name} ${cordEnd === 'start' ? '시작점' : '끝점'}` : `${name} 장식`;
    button.setAttribute('aria-label', `${label}, 방향키로 이동, Delete 키로 빼기`);
    button.append(cloneIcon(ornamentId, presentColor));
    decorations.append(button);
    return button;
  }

  function handleInsets(button, bounds) {
    const { width, height } = button.getBoundingClientRect();
    return {
      x: Math.min(0.5, width / (2 * Math.max(bounds.width, 1))),
      y: Math.min(0.5, height / (2 * Math.max(bounds.height, 1))),
    };
  }

  function setHandlePosition(handle, position, bounds) {
    const inset = handleInsets(handle.button, bounds);
    const x = Math.min(1 - inset.x, Math.max(inset.x, position.x));
    const y = Math.min(1 - inset.y, Math.max(inset.y, position.y));
    positionHandle(handle, x, y);
  }

  function positionHandle(handle, x, y) {
    handle.position = { x, y };
    handle.button.style.left = `${x * 100}%`;
    handle.button.style.top = `${y * 100}%`;
  }

  function rebaseCord(entry) {
    entry.cordHalfSpan = {
      x: (entry.position.x - entry.start.position.x) * 50 / entry.size,
      y: (entry.position.y - entry.start.position.y) * 50 / entry.size,
    };
  }

  function restoreLayout(placements, growth) {
    clearPointer();
    selection = null;
    placed.clear();
    decorations.replaceChildren();

    for (const { ornamentId, x, y, size, startX, startY, presentColor } of placements) {
      const placementId = String(nextPlacementId++);
      const isCord = ornamentId === cordId || ornamentId === ledStrandId;
      const color = presentColors[presentColor];
      const button = createPlacementButton(ornamentId, placementId, isCord ? 'end' : undefined, color);
      const entry = { button, ornamentId, size, presentColor: color };
      positionHandle(entry, x, y);
      if (isCord) {
        entry.start = { button: createPlacementButton(ornamentId, placementId, 'start') };
        positionHandle(entry.start, startX, startY);
        rebaseCord(entry);
      } else {
        button.style.setProperty('--ornament-scale', size / 100);
      }
      placed.set(placementId, entry);
    }

    selectGrowth(growth - 1);
    renderCords();
  }

  function resizeCord(entry, bounds) {
    const { x: startX, y: startY } = entry.start.position;
    const { x: endX, y: endY } = entry.position;
    const middleX = (startX + endX) / 2;
    const middleY = (startY + endY) / 2;
    const inset = handleInsets(entry.button, bounds);
    const spaceX = Math.max(0, Math.min(middleX, 1 - middleX) - inset.x);
    const spaceY = Math.max(0, Math.min(middleY, 1 - middleY) - inset.y);
    const { x: spanX, y: spanY } = entry.cordHalfSpan;
    const scale = Math.min(
      entry.size / 100,
      spanX === 0 ? Infinity : spaceX / Math.abs(spanX),
      spanY === 0 ? Infinity : spaceY / Math.abs(spanY),
    );

    setHandlePosition(entry.start, { x: middleX - spanX * scale, y: middleY - spanY * scale }, bounds);
    setHandlePosition(entry, { x: middleX + spanX * scale, y: middleY + spanY * scale }, bounds);
    renderCords();
  }

  function addOrMovePlacement(ornamentId, position, placementId, cordEnd, presentColor) {
    if (!ready) return;
    let entry = placed.get(placementId);
    const isNew = !entry;
    const bounds = scene.getBoundingClientRect();

    if (isNew) {
      if (quantityAvailable(ornamentId) <= 0 || placed.size >= maxPlacements) return;

      placementId = String(nextPlacementId++);
      cordEnd = ornamentId === cordId || ornamentId === ledStrandId ? 'end' : undefined;
      if (ornamentId === presentId) presentColor ??= drawPresentColor();
      const button = createPlacementButton(ornamentId, placementId, cordEnd, presentColor);
      entry = { button, ornamentId, presentColor, size: 100 };
      if (cordEnd) {
        entry.start = { button: createPlacementButton(ornamentId, placementId, 'start') };
        const { x: inset } = handleInsets(button, bounds);
        const halfSpan = Math.min(0.09, 0.5 - inset);
        const center = Math.min(1 - inset - halfSpan, Math.max(inset + halfSpan, position.x));
        setHandlePosition(entry.start, { x: center - halfSpan, y: position.y }, bounds);
        position = { x: center + halfSpan, y: position.y };
      }
      placed.set(placementId, entry);
    }

    const handle = cordEnd === 'start' ? entry.start : entry;
    setHandlePosition(handle, position, bounds);
    selection = { placementId, cordEnd };
    updateInterface();
    if (entry.start) {
      // Rebase the span after an endpoint moves so the size slider can reverse a border-limited resize.
      rebaseCord(entry);
      renderCords();
    }
    const name = ornamentName(entry.ornamentId);
    announce(isNew ? `${name} 장식을 놓았어요.` : `${name} 장식을 옮겼어요.`);
    scheduleLayoutSave();
    return handle.button;
  }

  function keyboardPlacement(ornamentId) {
    const preferred = defaultPositions[ornamentId] ?? { x: 0.5, y: 0.52 };
    const options = [preferred, ...Object.values(defaultPositions), { x: 0.24, y: 0.3 }, { x: 0.75, y: 0.3 }, { x: 0.2, y: 0.75 }, { x: 0.8, y: 0.75 }];
    const positions = Array.from(placed.values(), (entry) => entry.position);
    return options.find((option) => positions.every(({ x, y }) => Math.hypot(x - option.x, y - option.y) >= 0.1)) ?? preferred;
  }

  function selectOrnament(id) {
    selection = selection?.ornamentId === id ? null : { ornamentId: id };
    updateInterface();
    announce(selection ? `${ornamentName(id)} 장식을 놓을 위치를 선택하세요.` : '장식 선택을 취소했어요.');
  }

  function selectPlacement(placementId, cordEnd) {
    const { ornamentId } = placed.get(placementId);
    selection = { placementId, cordEnd };
    updateInterface();
    announce(`${ornamentName(ornamentId)} 장식을 선택했어요.`);
  }

  function removePlacement(placementId) {
    if (!ready) return;
    const entry = placed.get(placementId);
    if (!entry) return;

    clearPointer();
    selection = null;
    placed.delete(placementId);
    entry.button.remove();
    if (entry.start) entry.start.button.remove();
    updateInterface();
    if (entry.start) renderCords();
    ornaments.get(entry.ornamentId).focus({ preventScroll: true });
    announce(`${ornamentName(entry.ornamentId)} 장식 한 개를 장식함으로 돌려놓았어요.`);
    scheduleLayoutSave();
  }

  function updateGrowthChoices() {
    for (const button of growthChoices) {
      const choiceIndex = Number(button.dataset.growthChoice) - 1;
      button.disabled = !ready;
      button.setAttribute('aria-pressed', String(choiceIndex === growthIndex));
    }
  }

  function selectGrowth(index) {
    const name = growthStages[index];
    if (!name || index === growthIndex) return false;

    growthIndex = index;
    const level = String(index + 1);
    scene.dataset.growth = level;
    growthName.textContent = name;
    const source = treeArt.getAttribute(`data-growth-${level}`);
    if (treeArt.getAttribute('src') !== source) treeArt.src = source;
    treeArt.alt = `${name} 크리스마스 트리`;
    updateGrowthChoices();
    return true;
  }

  growthPicker.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-growth-choice]');
    if (!button || button.disabled) return;

    const index = Number(button.dataset.growthChoice) - 1;
    if (selectGrowth(index)) {
      announce(`${growthStages[index]} 트리로 바꿨어요.`);
      scheduleLayoutSave();
    }
  });

  function renderGifts() {
    const slots = Math.min(pendingGiftIds.length, giftPackages.length);
    const occupied = new Set();
    for (const parcel of Array.from(giftRow.children)) {
      const slot = Number(parcel.dataset.gift);
      if (parcel.classList.contains('gift-box')) {
        if (slot > slots || pendingGiftIds[slot - 1] !== parcel.dataset.giftId) {
          parcel.remove();
          continue;
        }
        parcel.disabled = economyBusy || Boolean(unconfirmedGift);
      }
      occupied.add(slot);
    }
    for (let slot = 1; slot <= slots; slot += 1) {
      if (!occupied.has(slot) && slot !== deliverySlot) showGift(slot);
    }
    openNextGift.hidden = !unconfirmedGift && pendingGiftIds.length === 0;
    openNextGift.disabled = economyBusy || (!unconfirmedGift && !giftRow.querySelector('.gift-box'));
    if (unconfirmedGift) openNextGift.textContent = '지난 선물 결과 확인';
    else openNextGift.textContent = pendingGiftIds.length > 1 ? `선물 열기 · ${pendingGiftIds.length}개` : '선물 열기';
  }

  function showGift(number, justDelivered = false) {
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'gift-box';
    box.disabled = economyBusy || Boolean(unconfirmedGift);
    box.dataset.gift = number;
    box.dataset.giftId = pendingGiftIds[number - 1];
    box.title = `선물 상자 ${number} 열기`;
    box.setAttribute('aria-label', box.title);
    box.toggleAttribute('data-just-delivered', justDelivered);
    box.append(giftPackages[number - 1].cloneNode());
    giftRow.append(box);
  }

  function revealGift(box, reward) {
    const id = reward?.ornamentId;
    const reveal = document.createElement('div');
    reveal.className = 'gift-reveal';
    reveal.setAttribute('aria-hidden', 'true');

    const parcel = box?.querySelector('.gift-package');
    if (id) {
      reveal.append(cloneIcon(id));
      const note = reward.alreadyOwned ? '이미 보유한 장식이에요.' : '장식을 획득했어요.';
      showTeamFeedback('success', `${ornamentName(id)} · ${note}`);
    } else {
      const bonus = document.createElement('span');
      bonus.className = 'gift-points';
      bonus.textContent = `+${pointFormat.format(reward.points)}pt`;
      reveal.append(bonus);
      showTeamFeedback('success', `선물 보너스 ${pointFormat.format(reward.points)}pt를 받았어요.`);
    }

    if (!box?.isConnected) return;
    if (parcel) reveal.prepend(parcel);
    reveal.dataset.gift = box.dataset.gift;
    box.replaceWith(reveal);
    window.setTimeout(() => {
      reveal.remove();
      renderGifts();
    }, reducedMotion.matches ? 240 : 750);
  }

  function rememberGift(id) {
    unconfirmedGift = id;
    try {
      if (id) sessionStorage.setItem(giftStorageKey, id);
      else sessionStorage.removeItem(giftStorageKey);
    } catch { /* The current tab can still retry this gift. */ }
  }

  async function openGift(giftId, keyboard) {
    if (!ready || economyBusy || !giftId) return;
    const key = giftStorageKey;
    const box = Array.from(giftRow.children).find(parcel => parcel.dataset.giftId === giftId);
    rememberGift(giftId);
    let receivedOrnament;
    const opened = await runEconomyAction({ action: 'open-gift', giftId }, (reward) => {
      if (key !== giftStorageKey) return;
      rememberGift('');
      receivedOrnament = reward?.ornamentId;
      revealGift(box, reward);
    }, showTeamFeedback, () => {
      if (key === giftStorageKey) rememberGift('');
    });
    if (opened && keyboard) {
      const nextControl = openNextGift.disabled || openNextGift.hidden ? document.querySelector('#download-scene') : openNextGift;
      (ornaments.get(receivedOrnament) ?? nextControl).focus({ preventScroll: true });
    }
  }

  giftRow.addEventListener('click', (event) => {
    const box = event.target.closest('.gift-box');
    if (box && !box.disabled) openGift(box.dataset.giftId, event.detail === 0);
  });

  openNextGift.addEventListener('click', (event) => {
    const box = giftRow.querySelector('.gift-box');
    openGift(unconfirmedGift || box?.dataset.giftId, event.detail === 0);
  });

  function animateSleigh(phase) {
    santa.dataset.phase = phase;
    return Promise.allSettled(santa.getAnimations().map((animation) => animation.finished));
  }

  async function deliverGift(slot) {
    if (!santa.hidden) return;
    deliverySlot = slot;
    santa.dataset.gift = slot;
    santaParcel.setAttribute('src', giftPackages[slot - 1].getAttribute('src'));
    santa.hidden = false;
    try {
      await animateSleigh('arriving');
      santa.dataset.phase = 'delivering';
      deliverySlot = 0;
      if (slot <= pendingGiftIds.length && !giftRow.querySelector(`[data-gift="${slot}"]`)) showGift(slot, true);
      renderGifts();
      await new Promise((resolve) => window.setTimeout(resolve, reducedMotion.matches ? 220 : 360));
      await animateSleigh('departing');
    } finally {
      deliverySlot = 0;
      santa.hidden = true;
      delete santa.dataset.phase;
      renderGifts();
    }
  }

  tray.addEventListener('click', (event) => {
    if (!ready) return;
    const button = event.target.closest('button[data-ornament]');
    const id = button?.dataset.ornament;
    if (quantityAvailable(id) === 0) return;

    if (event.detail === 0) {
      const stageButton = addOrMovePlacement(id, keyboardPlacement(id));
      stageButton?.focus();
      return;
    }

    selectOrnament(id);
  });

  scene.addEventListener('click', (event) => {
    if (!ready) return;
    if (event.target.closest('.gift-box, .gift-reveal')) return;

    const position = positionOnScene(event.clientX, event.clientY);
    const button = event.target.closest('.tree-ornament');

    if (selection?.ornamentId && event.detail !== 0 && isOnScene(position)) {
      addOrMovePlacement(selection.ornamentId, position);
    } else if (button) {
      selectPlacement(button.dataset.placementId, button.dataset.cordEnd);
    } else if (selection?.placementId && event.detail !== 0 && isOnScene(position)) {
      addOrMovePlacement(null, position, selection.placementId, selection.cordEnd);
    }
  });

  for (const area of [tray, decorations]) {
    area.addEventListener('pointerdown', (event) => {
      if (!ready) return;
      const source = event.target.closest('button[data-ornament]');
      const id = source?.dataset.ornament;
      const placementId = source?.dataset.placementId;
      const cordEnd = source?.dataset.cordEnd;
      if (pointer || !event.isPrimary || event.button !== 0) return;
      if (!placementId && quantityAvailable(id) === 0) return;

      pointer = { id, placementId, cordEnd, source, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, preview: null };
    });
    area.addEventListener('dragstart', (event) => event.preventDefault());
  }

  function clearPointer() {
    if (!pointer) return;

    const restoreCords = pointer.preview && pointer.cordEnd;
    if (pointer.preview) {
      pointer.preview.remove();
      delete pointer.source.dataset.dragging;
      delete scene.dataset.dropTarget;
      treePage.removeAttribute('data-dragging-ornament');
    }

    pointer = null;
    updateInterface();
    if (restoreCords) renderCords();
  }

  window.addEventListener('pointermove', (event) => {
    if (pointer?.pointerId !== event.pointerId) return;

    if (!pointer.preview) {
      const distance = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
      if (distance < 6) return;

      const preview = document.createElement('div');
      preview.className = 'drag-preview';
      preview.dataset.ornament = pointer.id;
      if (pointer.cordEnd) preview.dataset.cordEnd = pointer.cordEnd;
      const entry = placed.get(pointer.placementId);
      if (entry && !entry.start) preview.style.setProperty('--ornament-scale', entry.size / 100);
      if (pointer.id === presentId) pointer.presentColor = entry?.presentColor ?? drawPresentColor();
      preview.setAttribute('aria-hidden', 'true');
      preview.append(cloneIcon(pointer.id, pointer.presentColor));
      treePage.append(preview);

      pointer.preview = preview;
      pointer.source.dataset.dragging = 'true';
      treePage.setAttribute('data-dragging-ornament', '');
      selection = null;
      updateInterface();
    }

    pointer.preview.style.left = `${event.clientX}px`;
    pointer.preview.style.top = `${event.clientY}px`;
    const position = positionOnScene(event.clientX, event.clientY);
    const onScene = isOnScene(position);
    scene.toggleAttribute('data-drop-target', onScene);
    if (pointer.cordEnd) {
      renderCords(onScene ? position : undefined);
    }
  });

  window.addEventListener('pointerup', (event) => {
    if (pointer?.pointerId !== event.pointerId) return;

    if (pointer.preview) {
      suppressPointerClick = true;
      const position = positionOnScene(event.clientX, event.clientY);
      const { id, placementId, cordEnd, presentColor } = pointer;

      if (isOnScene(position)) addOrMovePlacement(id, position, placementId, cordEnd, presentColor);
      else announce('트리 화면 안에 장식을 놓아 주세요.');
    }

    clearPointer();
  });

  window.addEventListener('pointercancel', (event) => {
    if (pointer?.pointerId === event.pointerId) clearPointer();
  });
  window.addEventListener('blur', clearPointer);

  document.addEventListener('pointerdown', () => {
    suppressPointerClick = false;
  }, true);

  document.addEventListener('click', (event) => {
    if (!suppressPointerClick || event.detail === 0) return;
    suppressPointerClick = false;
    if (event.target.closest('.gift-box') || (!scene.contains(event.target) && !tray.contains(event.target))) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  decorations.addEventListener('keydown', (event) => {
    if (!ready) return;
    const button = event.target.closest('.tree-ornament');
    if (!button) return;

    const { placementId, cordEnd } = button.dataset;
    if (event.key === 'Delete') {
      event.preventDefault();
      removePlacement(placementId);
      return;
    }

    const directions = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!Array.isArray(direction)) return;

    event.preventDefault();
    const entry = placed.get(placementId);
    const { position } = cordEnd === 'start' ? entry.start : entry;
    const step = event.shiftKey ? 0.05 : 0.02;
    const nextPosition = { x: position.x + direction[0] * step, y: position.y + direction[1] * step };

    addOrMovePlacement(null, nextPosition, placementId, cordEnd);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || (!selection && !pointer)) return;

    if (document.activeElement === sizeInput) {
      const entry = placed.get(selection?.placementId);
      const handle = selection?.cordEnd === 'start' ? entry?.start : entry;
      handle?.button.focus({ preventScroll: true });
    }
    selection = null;
    clearPointer();
    updateInterface();
    announce('장식 선택을 취소했어요.');
  });

  resetLayout.addEventListener('click', () => {
    if (!ready) return;
    const first = placed.get(selection?.placementId) ?? placed.values().next().value;
    selection = null;
    clearPointer();
    placed.clear();
    decorations.replaceChildren();
    updateInterface();
    renderCords();
    ornaments.get(first?.ornamentId)?.focus({ preventScroll: true });
    announce('배치한 장식을 모두 장식함으로 돌려놓았어요.');
    scheduleLayoutSave();
  });

  removeDecoration.addEventListener('click', () => removePlacement(selection?.placementId));

  sizeInput.addEventListener('input', () => {
    if (!ready) return;
    const entry = placed.get(selection?.placementId);
    if (!entry) return;

    entry.size = sizeInput.valueAsNumber;
    const bounds = scene.getBoundingClientRect();
    if (entry.start) {
      resizeCord(entry, bounds);
    } else {
      entry.button.style.setProperty('--ornament-scale', entry.size / 100);
      setHandlePosition(entry, entry.position, bounds);
    }
    updateSizeControl(entry);
    scheduleLayoutSave();
  });

  function stopTeamPolling() {
    window.clearTimeout(refreshTimer);
    refreshTimer = 0;
  }

  function scheduleTeamPoll() {
    stopTeamPolling();
    if (teamPollingAllowed && pageActive && !document.hidden) {
      refreshTimer = window.setTimeout(pollTeam, 8000);
    }
  }

  async function pollTeam() {
    stopTeamPolling();
    if (!teamPollingAllowed || !pageActive || document.hidden) return;
    if (layoutDirty && !saveTimer && !pendingRequests) scheduleLayoutSave(0);
    else await refreshTeam();
    scheduleTeamPoll();
  }

  submitButton.addEventListener('click', submitTree);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTeamPolling();
    else pollTeam();
  });
  window.addEventListener('pagehide', () => {
    pageActive = false;
    stopTeamPolling();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    pageActive = true;
    pollTeam();
  });
  window.addEventListener('beforeunload', (event) => {
    if (!layoutDirty && !savingLayout) return;
    event.preventDefault();
    event.returnValue = '';
  });
  updateInterface();
  updateEconomyControls();
  selectGrowth(0);
  refreshTeam().finally(scheduleTeamPoll);
})();
