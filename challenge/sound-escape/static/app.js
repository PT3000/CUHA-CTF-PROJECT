'use strict';

(() => {
  const $ = (selector) => document.querySelector(selector);
  const root = $('#game');
  const dialogs = [...document.querySelectorAll('dialog')];
  const emojiButtons = [...document.querySelectorAll('[data-emoji]')];
  const replayButtons = [...document.querySelectorAll('[data-replay]')];
  const curtainButtons = [...document.querySelectorAll('[data-curtain]')];
  const roomBooks = [...document.querySelectorAll('[data-room-book]')];
  const roomDrawers = [...document.querySelectorAll('[data-room-drawer]')];
  const roomNotes = [...document.querySelectorAll('[data-room-note]')];
  const discoveredRoomNotes = new Set();
  const pendingRoomNotes = new Map();
  const audio = $('#audio');
  const speaker = $('#speaker');
  const speakers = [...document.querySelectorAll('[data-speaker]')];
  const answerInput = $('#answer');
  const safeStatus = $('#safe-status');
  const leaveButton = $('#leave-room');
  const escapeResult = $('#escape-result');
  const takeBookmark = $('#take-bookmark');
  const songBoard = $('#song-board');
  const songStencil = $('#song-stencil');
  const rotateBookmark = $('#rotate-bookmark');
  const bookmarkArrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const trackMetadata = new Map();
  const boltReleaseMs = 260;
  const sceneFadeMs = 220;
  let state = null;
  let deviceGeneration = 0;
  let submitting = false;
  let selecting = false;
  let pendingDeviceButton = null;
  let loadingAudio = false;
  let answerUntil = 0;
  let emojiUntil = 0;
  let finalUntil = 0;
  let audioKind = null;
  let playbackActive = false;
  let playbackFinished = false;
  let playingTrack = null;
  let playbackGeneration = 0;
  let audioStart = 0;
  let audioEnd = 10;
  let clipDuration = 10;
  let animationFrame = null;
  let youtubeTimer = null;
  let youtubeApiPromise = null;
  let youtubePlayer = null;
  let youtubeReady = false;
  let youtubeClip = null;
  let youtubeEnteredClip = false;
  let toastTimer = null;
  let restartOriginDialog = null;
  let restartCommitted = false;
  let releasingBolt = false;
  let leavingRoom = false;
  let leftRoom = false;
  let latchAudio = null;
  let bookmarkTaken = false;
  let songCard = null;
  let bookmarkPose = null;
  let bookmarkSolved = false;
  let bookmarkGesture = null;
  let checkingBookmark = false;
  let openingRoomNote = 0;
  let roomGeneration = 0;

  function toast(message, isError = false) {
    clearTimeout(toastTimer);
    const element = $('#toast');
    element.textContent = message;
    element.classList.toggle('is-error', isError);
    element.hidden = false;
    toastTimer = setTimeout(() => { element.hidden = true; }, 6500);
  }

  function showDialog(id) {
    const dialog = $(`#${id}`);
    dialogs.forEach((other) => { if (other !== dialog && other.open && !other.classList.contains('audio-only')) other.close(); });
    if (!dialog.open) dialog.showModal();
  }

  function prefersReducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  }

  function prepareLatchAudio() {
    if (!window.AudioContext || !Number($('#volume').value)) return;
    try {
      latchAudio ??= new window.AudioContext();
      latchAudio.resume().catch(() => {});
    } catch {}
  }

  function playLatchClick() {
    if (latchAudio?.state !== 'running') return;
    const sound = latchAudio.createBuffer(1, Math.ceil(latchAudio.sampleRate * .11), latchAudio.sampleRate);
    const samples = sound.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const elapsed = i / latchAudio.sampleRate;
      const contact = elapsed >= .045 ? .6 * Math.exp(-145 * (elapsed - .045)) : 0;
      const strike = Math.exp(-108 * elapsed) + contact;
      samples[i] = (Math.random() * 2 - 1) * strike;
    }
    const source = latchAudio.createBufferSource();
    const tone = latchAudio.createBiquadFilter();
    const gain = latchAudio.createGain();
    source.buffer = sound;
    tone.type = 'bandpass';
    tone.frequency.value = 1050;
    gain.gain.value = Number($('#volume').value) / 100 * .7;
    source.connect(tone).connect(gain).connect(latchAudio.destination);
    source.start();
  }

  async function request(path, body) {
    const options = { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      options.method = 'POST';
      options.headers['Content-Type'] = 'application/json';
      options.headers['X-CSRF-Token'] = state?.csrfToken || '';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.message || '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function roomAction(action, spot, extra) {
    const generation = roomGeneration;
    const revision = state.room.revision;
    const result = await request('/api/room', { action, spot, revision, ...extra });
    return generation === roomGeneration ? result : null;
  }

  function setFeedback(selector, message, type = '') {
    const element = $(selector);
    element.textContent = message;
    element.classList.toggle('is-error', type === 'error');
    element.classList.toggle('is-success', type === 'success');
  }

  function syncCooldowns(cooldowns = {}) {
    const now = Date.now();
    answerUntil = now + Math.max(0, Number(cooldowns.answerMs) || 0);
    emojiUntil = now + Math.max(0, Number(cooldowns.emojiMs) || 0);
    finalUntil = now + Math.max(0, Number(cooldowns.finalMs) || 0);
  }

  function setCurtainsOpen(open) {
    $('#room-window').classList.toggle('curtains-closed', !open);
    curtainButtons.forEach((button) => {
      button.setAttribute('aria-expanded', String(open));
      button.setAttribute('aria-label', open ? '커튼 닫기' : '커튼 열기');
    });
  }

  function clearDeviceSelections() {
    emojiButtons.forEach((button) => setDeviceMoved(button, false));
  }

  function setDeviceMoved(button, moved) {
    button.classList.toggle('is-moved', moved);
    button.setAttribute('aria-pressed', String(moved));
  }

  function resetRoomObjects() {
    setCurtainsOpen(true);
    clearDeviceSelections();
    discoveredRoomNotes.clear();
    pendingRoomNotes.clear();
    openingRoomNote++;
    roomGeneration++;
    bookmarkTaken = false;
    songCard = null;
    bookmarkPose = null;
    bookmarkSolved = false;
    bookmarkGesture = null;
    checkingBookmark = false;
    takeBookmark.hidden = true;
    renderSongCard();
    roomBooks.forEach((button) => {
      button.classList.remove('is-pulled');
      button.setAttribute('aria-pressed', 'false');
      if (button.dataset.roomBook === 'upper') button.setAttribute('aria-expanded', 'false');
    });
    roomDrawers.forEach((button) => {
      button.classList.remove('is-open');
      button.setAttribute('aria-expanded', 'false');
    });
    $('#room-rug')?.classList.remove('is-lifted');
    $('#rug-corner')?.setAttribute('aria-expanded', 'false');
    const noteText = $('#room-note-text');
    if (noteText) noteText.textContent = '';
    syncRoomNotes();
  }

  function syncRoomNotes() {
    const enabled = state?.started && state.hintAvailable && state.room;
    const visible = {
      rug: $('#room-rug').classList.contains('is-lifted'),
      'tree-gift': roomDrawers.find((button) => button.dataset.roomDrawer === 'tree-gift')?.classList.contains('is-open'),
      'desk-second': roomDrawers.find((button) => button.dataset.roomDrawer === 'desk-second')?.classList.contains('is-open'),
      'song-card': roomDrawers.find((button) => button.dataset.roomDrawer === 'desk-cabinet')?.classList.contains('is-open'),
      'orange-book': roomBooks.find((button) => button.dataset.roomBook === 'upper')?.classList.contains('is-pulled'),
      'bookcase-left': roomDrawers.find((button) => button.dataset.roomDrawer === 'bookcase-left')?.classList.contains('is-open')
    };
    roomNotes.forEach((button) => {
      const spot = button.dataset.roomNote;
      const showing = enabled && visible[spot];
      button.hidden = !showing;
      if (showing && !discoveredRoomNotes.has(spot) && !pendingRoomNotes.has(spot)) {
        discoverRoomNote(spot).catch(() => {});
      }
    });
  }

  function discoverRoomNote(spot) {
    if (discoveredRoomNotes.has(spot)) return Promise.resolve(true);
    const pending = pendingRoomNotes.get(spot);
    if (pending) return pending;

    const generation = roomGeneration;
    const discovery = roomAction('discover', spot).then(result => {
      if (!result) return false;
      discoveredRoomNotes.add(spot);
      return true;
    }).finally(() => {
      if (generation === roomGeneration) pendingRoomNotes.delete(spot);
    });
    pendingRoomNotes.set(spot, discovery);
    return discovery;
  }

  function drawBookmark() {
    songStencil.style.setProperty('--stencil-x', `${bookmarkPose.x}%`);
    songStencil.style.setProperty('--stencil-y', `${bookmarkPose.y}%`);
    songStencil.style.setProperty('--stencil-turn', `${bookmarkPose.angle}deg`);
  }

  function renderSongCard() {
    const placed = bookmarkPose !== null;
    songStencil.hidden = !placed;
    songStencil.classList.toggle('is-dragging', bookmarkGesture !== null);
    songStencil.classList.toggle('is-aligned', bookmarkSolved);
    songBoard.classList.toggle('is-solved', bookmarkSolved);
    songStencil.setAttribute('tabindex', bookmarkSolved ? '-1' : '0');
    rotateBookmark.hidden = bookmarkSolved;
    if (placed) drawBookmark();
    [...$('#song-card-words').children].forEach((cell, index) => { cell.textContent = songCard?.words[index] ?? ''; });
    $('#song-card-title').textContent = songCard?.clue?.title ?? '선곡표';
    $('#place-bookmark').hidden = !bookmarkTaken || placed;
    $('#song-card-instructions').hidden = !placed || bookmarkSolved;
    const status = $('#song-card-status');
    if (bookmarkSolved) {
      status.textContent = songCard.clue.text;
    } else if (placed) {
      status.textContent = `책갈피 위치는 가로 ${Math.round(bookmarkPose.x)}%, 세로 ${Math.round(bookmarkPose.y)}%, 회전 ${Math.round(bookmarkPose.angle)}도입니다.`;
    } else {
      status.textContent = '선곡표에는 길이가 다른 끊긴 선이 두 개 있습니다.';
    }
  }

  function setBookmarkPose(x, y, angle) {
    bookmarkPose = {
      x: Math.max(22, Math.min(78, x)),
      y: Math.max(22, Math.min(78, y)),
      angle: ((angle % 360 + 540) % 360) - 180
    };
    drawBookmark();
  }

  function loadSongCard(card) {
    if (bookmarkSolved && !card.clue) return;
    songCard = card;
    bookmarkSolved = Boolean(card.clue);
    if (bookmarkSolved) bookmarkPose = card.pose;
    renderSongCard();
  }

  async function finishBookmarkMove() {
    if (!bookmarkPose || bookmarkSolved || checkingBookmark) return;
    const generation = roomGeneration;
    checkingBookmark = true;
    renderSongCard();
    try {
      const result = await roomAction('align-bookmark', 'song-card', bookmarkPose);
      if (result?.card) {
        loadSongCard(result.card);
        if ($('#song-card-dialog').open) $('#song-card-close').focus();
      }
    } catch (error) {
      if (generation === roomGeneration) toast(error.message, true);
    } finally {
      if (generation === roomGeneration) checkingBookmark = false;
    }
  }

  function angleFromBookmarkCenter(x, y, gesture) {
    const centerX = gesture.board.left + gesture.pose.x * gesture.board.width / 100;
    const centerY = gesture.board.top + gesture.pose.y * gesture.board.height / 100;
    return Math.atan2(y - centerY, x - centerX) * 180 / Math.PI;
  }

  function moveBookmarkGesture(event) {
    if (!bookmarkGesture || bookmarkGesture.id !== event.pointerId) return;
    const gesture = bookmarkGesture;
    const { pose, board } = gesture;
    if (gesture.rotating) {
      const delta = angleFromBookmarkCenter(event.clientX, event.clientY, gesture) - gesture.startAngle;
      setBookmarkPose(pose.x, pose.y, pose.angle + delta);
    } else {
      const x = pose.x + (event.clientX - gesture.x) * 100 / board.width;
      const y = pose.y + (event.clientY - gesture.y) * 100 / board.height;
      setBookmarkPose(x, y, pose.angle);
    }
  }

  function renderDeviceState() {
    const progress = Math.max(0, Math.min(4, Number(state?.deviceProgress) || 0));
    [...$('#safe-lights').children].forEach((light, index) => light.classList.toggle('is-green', index < progress));
    const status = state?.hintUnlocked ? '금고 열림' : progress ? `금고 장치 ${progress}/4 연결` : '금고 잠김';
    if (safeStatus.textContent !== status) safeStatus.textContent = status;
    updateControls();
  }

  function updateControls() {
    const now = Date.now();
    const active = Boolean(state?.started && !state?.completed);
    const final = state?.stage === 5;
    const answerRemaining = Math.max(0, (final ? finalUntil : answerUntil) - now);
    const emojiRemaining = Math.max(0, emojiUntil - now);
    const safeLocked = state?.hintAvailable !== false && !state?.hintUnlocked;
    $('#start').disabled = submitting || !state;
    $('#restart').disabled = submitting || releasingBolt || leavingRoom || !state?.started;
    $('#restart-success').disabled = submitting;
    $('#restart-confirm').disabled = submitting;
    $('#restart-confirm').textContent = submitting ? '시작 중…' : '새로 시작';
    $('#restart-cancel').disabled = submitting;
    speakers.forEach((button) => { button.disabled = !active || loadingAudio; });
    $('#terminal').disabled = !active;
    $('#dialog-play').disabled = loadingAudio || !active;
    $('#submit-answer').disabled = submitting || selecting || !active || answerRemaining > 0;
    $('#submit-answer').textContent = submitting ? '확인 중…' : answerRemaining > 0 ? `${Math.ceil(answerRemaining / 1000)}초 후` : '제출';
    answerInput.disabled = submitting;
    emojiButtons.forEach((button) => {
      const returning = button === pendingDeviceButton || button.classList.contains('is-moved');
      button.disabled = !active || submitting || (safeLocked && !returning && (selecting || emojiRemaining > 0));
    });
    replayButtons.forEach((button) => { button.disabled = !final || loadingAudio; });
    $('#stop-audio').disabled = !playbackActive && !loadingAudio;
    leaveButton.hidden = !state?.completed || releasingBolt || leftRoom;
    leaveButton.disabled = leavingRoom;
    escapeResult.disabled = leavingRoom;
  }

  function renderExitScene() {
    $('#room').hidden = leftRoom;
    $('#escape-living-room').hidden = !leftRoom;
    if (state.completed) {
      $('#stage-label').textContent = leftRoom ? '탈출 완료' : '잠금 해제';
      $('#room-message').textContent = leftRoom ? '따뜻한 불빛이 비치는 거실로 나왔다.' : '빗장이 풀렸다. 손잡이를 눌러 방을 나가세요.';
    }
    $('#flag').textContent = leftRoom && typeof state.flag === 'string' ? state.flag : '';
    $('#copy-flag').disabled = !leftRoom || !state.flag;
  }

  async function leaveRoom() {
    if (!state?.completed || releasingBolt || leavingRoom || leftRoom) return;
    const animate = !prefersReducedMotion();
    leavingRoom = true;
    updateControls();
    if (animate) {
      root.classList.add('is-leaving');
      await new Promise(resolve => setTimeout(resolve, sceneFadeMs));
    }
    leftRoom = true;
    const history = window.history;
    if (history) history.replaceState({ ...history.state, soundEscapeLeft: true }, '');
    renderExitScene();
    root.classList.remove('is-leaving');
    if (animate) await new Promise(resolve => setTimeout(resolve, sceneFadeMs));
    leavingRoom = false;
    updateControls();
    escapeResult.focus();
    showDialog('success-dialog');
  }

  function applyState(next) {
    if (!next || !Number.isInteger(next.stage)) return;
    const previousStage = state?.stage;
    if (state?.room && (state.room.revision !== next.room?.revision || state.csrfToken !== next.csrfToken)) resetRoomObjects();
    state = next;
    for (const spot of state.room?.discovered ?? []) discoveredRoomNotes.add(spot);
    bookmarkTaken ||= state.room?.bookmarkTaken === true;
    syncCooldowns(state.cooldowns);
    const changedStage = previousStage !== undefined && previousStage !== state.stage;
    if (changedStage) {
      stopPlayback();
      answerInput.value = '';
      setFeedback('#answer-feedback', '');
    }
    const final = state.stage === 5;
    const completed = state.completed === true;
    const history = window.history;
    if (previousStage === undefined) leftRoom = completed && history?.state?.soundEscapeLeft === true;
    if (!completed) {
      leftRoom = false;
      if (history?.state?.soundEscapeLeft) history.replaceState({ ...history.state, soundEscapeLeft: false }, '');
    }
    root.classList.toggle('is-final', final);
    root.classList.toggle('is-complete', completed);
    root.classList.toggle('hint-revealed', Boolean(state.hintUnlocked));
    root.classList.remove('is-loading');
    $('#loading-room').hidden = true;
    $('#stage-label').textContent = state.started ? `${String(state.stage).padStart(2, '0')} / 05` : '입장 전';
    $('#answer-stage').textContent = final ? '05 / 05 · LAST SOUND' : `${String(state.stage).padStart(2, '0')} / 05`;
    $('#answer-label').textContent = final ? '최종 정답' : '노래 제목';
    answerInput.placeholder = final ? '최종 정답을 입력하세요' : '노래 제목을 입력하세요';
    $('#final-tools').hidden = !final;
    $('#door').setAttribute('aria-label', completed ? '빗장이 풀린 출입문' : '빗장이 걸린 출입문');
    const lights = [...$('#door-lights').children];
    lights.forEach((light, index) => light.classList.toggle('is-lit', index < (completed ? 5 : state.solved)));
    $('#door-lights').setAttribute('aria-label', `완료한 문제 ${completed ? 5 : state.solved}개`);
    const hint = state.hintUnlocked && typeof state.hint === 'string' ? state.hint : '';
    $('#hint-text').textContent = hint;
    $('#hint-dialog-text').textContent = hint;
    $('#hint-safe').hidden = state.hintAvailable === false;
    $('#unlocked-hint').hidden = !hint;
    $('#revealed-note').hidden = !hint;
    if (final) {
      $('#room-message').textContent = state.hintAvailable === false
        ? '마지막 문제의 정답을 단말기에 입력하세요.'
        : '마지막 소리와 방 안의 장치를 살펴보세요.';
    } else {
      $('#room-message').textContent = '스피커에서 소리를 듣고, 책상 위 단말기에 답을 입력하세요.';
    }
    renderDeviceState();
    syncRoomNotes();
    if (!state.started) {
      showDialog('intro-dialog');
    } else if ($('#intro-dialog').open) {
      $('#intro-dialog').close();
    }
    if (completed && previousStage === 5) {
      stopPlayback();
      releasingBolt = true;
      setTimeout(() => {
        releasingBolt = false;
        updateControls();
        if (state?.completed) {
          leaveButton.focus();
          playLatchClick();
        }
      }, prefersReducedMotion() ? 0 : boltReleaseMs);
    }
    renderExitScene();
    updateControls();
  }

  async function refreshState() { applyState(await request('/api/state')); }

  async function startGame() {
    if (submitting) return;
    submitting = true;
    setFeedback('#intro-status', '');
    updateControls();
    try { const result = await request('/api/start', {}); applyState(result.state); }
    catch (error) { if (error.data?.state) applyState(error.data.state); setFeedback('#intro-status', error.message, 'error'); }
    finally { submitting = false; updateControls(); }
  }

  function askRestart() {
    if (submitting || releasingBolt || leavingRoom) return;
    restartOriginDialog = dialogs.find((dialog) => dialog.open && dialog.id !== 'restart-dialog')?.id || null;
    restartCommitted = false;
    setFeedback('#restart-status', '');
    showDialog('restart-dialog');
    $('#restart-cancel').focus();
  }

  async function restartGame() {
    if (submitting) return;
    submitting = true;
    deviceGeneration++;
    selecting = false;
    pendingDeviceButton = null;
    stopPlayback();
    setFeedback('#restart-status', '새 게임을 준비하고 있습니다.');
    updateControls();
    try {
      const result = await request('/api/restart', {});
      trackMetadata.clear();
      restartCommitted = true;
      answerInput.value = '';
      setFeedback('#emoji-feedback', '');
      dialogs.forEach((dialog) => { if (dialog.open) dialog.close(); });
      $('#toast').hidden = true;
      setFeedback('#copy-status', '');
      applyState(result.state);
    } catch (error) { if (error.data?.state) applyState(error.data.state); setFeedback('#restart-status', error.message, 'error'); }
    finally { submitting = false; updateControls(); }
  }

  async function submitAnswer(event) {
    event.preventDefault();
    if (submitting || selecting || !state?.started || state.completed) return;
    const answer = answerInput.value.trim();
    if (!answer) { setFeedback('#answer-feedback', '정답을 입력해 주세요.', 'error'); answerInput.focus(); return; }
    const final = state.stage === 5;
    if ((final ? finalUntil : answerUntil) > Date.now()) return;
    if (final) prepareLatchAudio();
    const submittedStage = state.stage;
    submitting = true;
    setFeedback('#answer-feedback', '답을 확인하고 있습니다.');
    updateControls();
    try {
      const result = await request(final ? '/api/final' : '/api/answer', final ? { answer } : { stage: submittedStage, answer });
      if (result.state) applyState(result.state);
      if (result.correct) {
        answerInput.value = '';
        if ($('#answer-dialog').open) $('#answer-dialog').close();
        if (!state.completed) toast('정답입니다. 잠금장치 하나가 풀렸습니다.');
      } else {
        if (result.retryAfterMs) { if (final) finalUntil = Date.now() + result.retryAfterMs; else answerUntil = Date.now() + result.retryAfterMs; }
        setFeedback('#answer-feedback', result.message || '다른 답을 생각해 보세요.', 'error');
      }
    } catch (error) {
      if (error.data?.state) applyState(error.data.state);
      if (error.data?.retryAfterMs) { if (final) finalUntil = Date.now() + error.data.retryAfterMs; else answerUntil = Date.now() + error.data.retryAfterMs; }
      setFeedback('#answer-feedback', error.message, 'error');
      if (error.status === 403) await refreshState().catch(() => {});
    } finally { submitting = false; updateControls(); if ($('#answer-dialog').open) answerInput.focus(); }
  }

  async function operateDevice(id) {
    if (submitting || !state?.started || state.completed) return;
    const button = emojiButtons.find((item) => item.dataset.emoji === id);
    if (!button) return;
    const moved = button.classList.contains('is-moved');
    const checksSequence = state.hintAvailable !== false && !state.hintUnlocked;
    if (moved || !checksSequence) {
      setDeviceMoved(button, !moved);
      updateControls();
      return;
    }
    if (button === pendingDeviceButton) {
      pendingDeviceButton = null;
      updateControls();
      return;
    }
    if (selecting || emojiUntil > Date.now()) return;
    const generation = ++deviceGeneration;
    const progress = Number(state.deviceProgress) || 0;
    setFeedback('#emoji-feedback', '');
    selecting = true;
    pendingDeviceButton = button;
    renderDeviceState();
    try {
      const result = await request('/api/emoji', { device: id, progress });
      if (generation !== deviceGeneration) return;
      if (result.state) applyState(result.state);
      if (result.correct) {
        if (button === pendingDeviceButton) setDeviceMoved(button, true);
      } else {
        clearDeviceSelections();
        if (result.retryAfterMs) emojiUntil = Date.now() + result.retryAfterMs;
      }
    } catch (error) {
      if (generation !== deviceGeneration) return;
      if (error.data?.state) applyState(error.data.state);
      if (error.data?.retryAfterMs) emojiUntil = Date.now() + error.data.retryAfterMs;
      setFeedback('#emoji-feedback', error.message, 'error');
      toast(error.message, true);
    } finally {
      if (generation === deviceGeneration) {
        selecting = false;
        pendingDeviceButton = null;
        renderDeviceState();
      }
    }
  }

  function updateAudioProgress(elapsed, duration = clipDuration) {
    const value = Math.max(0, Math.min(elapsed, duration));
    const time = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    $('#audio-fill').style.width = `${duration > 0 ? value / duration * 100 : 0}%`;
    $('#audio-time').textContent = `${time(value)} / ${time(duration)}`;
    $('#audio-meter').setAttribute('aria-valuemax', String(duration));
    $('#audio-meter').setAttribute('aria-valuenow', value.toFixed(1));
  }

  function playbackUI(playing) {
    playbackActive = Boolean(playing);
    speakers.forEach((button) => button.setAttribute('aria-pressed', String(playing)));
    const status = playing ? '재생 중' : playbackFinished ? '재생 완료' : loadingAudio ? '불러오는 중…' : '일시정지';
    $('#audio-caption').textContent = playingTrack ? `${playingTrack}번 음원 · ${status}` : '음원';
    $('#audio-progress').hidden = !playingTrack;
    updateControls();
  }

  function clearPlaybackTimers() {
    if (animationFrame !== null) cancelAnimationFrame(animationFrame);
    animationFrame = null;
    if (youtubeTimer !== null) clearInterval(youtubeTimer);
    youtubeTimer = null;
  }

  function stopPlayback(invalidate = true) {
    if (invalidate) playbackGeneration++;
    clearPlaybackTimers();
    audio.pause();
    try { audio.currentTime = audioStart; } catch {}
    if (youtubeReady) { try { youtubePlayer.pauseVideo(); } catch {} }
    audioKind = null;
    playbackActive = false;
    playbackFinished = false;
    playingTrack = null;
    loadingAudio = false;
    if ($('#video-dialog').open) $('#video-dialog').close();
    $('#video-dialog').classList.remove('audio-only');
    $('#video-dialog').removeAttribute('aria-hidden');
    $('#video-dialog').inert = false;
    speakers.forEach((button) => button.setAttribute('aria-pressed', 'false'));
    $('#audio-progress').hidden = true;
    updateControls();
  }

  function localTick() {
    if (audioKind !== 'local') return;
    const elapsed = Math.max(0, audio.currentTime - audioStart);
    updateAudioProgress(elapsed);
    if (audio.currentTime >= audioEnd || audio.ended) {
      finishPlayback();
      return;
    }
    if (!audio.paused) animationFrame = requestAnimationFrame(localTick);
  }

  function finishPlayback() {
    playbackFinished = true;
    clearPlaybackTimers();
    if (audioKind === 'local') audio.pause();
    else if (audioKind === 'youtube' && youtubeReady) youtubePlayer.pauseVideo();
    updateAudioProgress(clipDuration);
    playbackUI(false);
  }

  function loadYouTubeAPI() {
    if (window.YT?.Player) return Promise.resolve();
    if (youtubeApiPromise) return youtubeApiPromise;
    youtubeApiPromise = new Promise((resolve, reject) => {
      const previousCallback = window.onYouTubeIframeAPIReady;
      const timeout = setTimeout(() => reject(new Error('영상 플레이어를 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.')), 18000);
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timeout);
        if (typeof previousCallback === 'function') previousCallback();
        resolve();
      };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => { clearTimeout(timeout); reject(new Error('영상 플레이어에 연결하지 못했습니다.')); };
      document.head.append(script);
    }).catch((error) => { youtubeApiPromise = null; throw error; });
    return youtubeApiPromise;
  }

  function youtubeStateChanged(event) {
    if (audioKind !== 'youtube' || !youtubeClip) return;
    clearPlaybackTimers();
    if (event.data === 1) {
      setFeedback('#video-status', '지정된 구간을 재생하고 있습니다.');
      playbackUI(true);
      youtubeTimer = setInterval(() => {
        if (audioKind !== 'youtube' || !youtubeReady) return;
        const currentTime = Number(youtubePlayer.getCurrentTime());
        if (!Number.isFinite(currentTime)) return;
        if (currentTime >= youtubeClip.start) youtubeEnteredClip = true;
        if (youtubeEnteredClip && currentTime < youtubeClip.start - 0.25) {
          youtubePlayer.pauseVideo();
          clearPlaybackTimers();
          updateAudioProgress(0, youtubeClip.duration);
          playbackUI(false);
          setFeedback('#video-status', '재생 구간 밖으로 이동했습니다. 스피커를 눌러 다시 들어 주세요.');
          return;
        }
        const elapsed = currentTime - youtubeClip.start;
        updateAudioProgress(elapsed, youtubeClip.duration);
        if (currentTime >= youtubeClip.end) {
          finishPlayback();
          setFeedback('#video-status', '구간 재생이 끝났습니다. 다시 들을 수 있습니다.');
        }
      }, 100);
    } else {
      playbackUI(false);
      if (event.data === 0) {
        finishPlayback();
        setFeedback('#video-status', '구간 재생이 끝났습니다. 다시 들을 수 있습니다.');
      }
    }
  }

  function loadYouTubeClip() {
    if (!youtubeReady || !youtubeClip || audioKind !== 'youtube' || !$('#video-dialog').open) return;
    youtubeEnteredClip = false;
    updateAudioProgress(0, youtubeClip.duration);
    youtubePlayer.setVolume(Number($('#volume').value));
    youtubePlayer.loadVideoById({ videoId: youtubeClip.videoId, startSeconds: youtubeClip.start, endSeconds: youtubeClip.end });
  }

  async function playTrack(id) {
    if (!state?.started || state.completed || loadingAudio) return;
    const generation = ++playbackGeneration;
    stopPlayback(false);
    loadingAudio = true;
    playbackFinished = false;
    playingTrack = id;
    updateControls();
    try {
      const meta = trackMetadata.get(id) || await request(`/api/tracks/${id}`);
      if (generation !== playbackGeneration) return;
      if (!meta.ready) throw new Error(meta.message || '이 음원은 아직 준비되지 않았습니다.');
      trackMetadata.set(id, meta);
      clipDuration = Number(meta.durationSeconds) > 0 ? Number(meta.durationSeconds) : 10;
      updateAudioProgress(0);
      if (meta.kind === 'youtube') {
        audioKind = 'youtube';
        youtubeClip = { videoId: meta.videoId, start: Number(meta.startSeconds) || 0, end: Number(meta.endSeconds) || (Number(meta.startSeconds) || 0) + clipDuration, duration: clipDuration };
        const videoDialog = $('#video-dialog');
        videoDialog.classList.add('audio-only');
        videoDialog.inert = true;
        videoDialog.setAttribute('aria-hidden', 'true');
        const focused = document.activeElement;
        videoDialog.show();
        focused?.focus({ preventScroll: true });
        setFeedback('#video-status', '플레이어를 준비하고 있습니다.');
        playbackUI(false);
        await loadYouTubeAPI();
        if (generation !== playbackGeneration || !$('#video-dialog').open) return;
        if (!youtubePlayer) {
          youtubePlayer = new window.YT.Player('youtube-player', {
            width: '100%', height: '270',
            playerVars: { playsinline: 1, controls: 1, origin: location.origin, rel: 0 },
            events: {
              onReady: () => { youtubeReady = true; youtubePlayer.getIframe().setAttribute('tabindex', '-1'); loadYouTubeClip(); },
              onStateChange: youtubeStateChanged,
              onError: () => { const message = '이 영상은 재생할 수 없습니다. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.'; playbackUI(false); clearPlaybackTimers(); setFeedback('#video-status', message, 'error'); toast(message, true); },
              onAutoplayBlocked: () => { const message = '브라우저가 재생을 보류했습니다. 스피커를 한 번 더 눌러 주세요.'; playbackUI(false); setFeedback('#video-status', message); toast(message); }
            }
          });
        } else {
          if (youtubeReady) youtubePlayer.getIframe().setAttribute('tabindex', '-1');
          loadYouTubeClip();
        }
        playbackUI(false);
      } else {
        audioKind = 'local';
        audioStart = Number(meta.startSeconds) || 0;
        audioEnd = audioStart + clipDuration;
        audio.src = meta.audioUrl;
        audio.volume = Number($('#volume').value) / 100;
        audio.currentTime = audioStart;
        await audio.play();
        if (generation !== playbackGeneration) return;
        playbackUI(true);
        localTick();
      }
    } catch (error) {
      if (generation !== playbackGeneration) return;
      if (error.data?.state) applyState(error.data.state);
      stopPlayback();
      const message = error.message || '음원을 재생하지 못했습니다.';
      toast(message, true);
      if ($('#answer-dialog').open) setFeedback('#answer-feedback', message, 'error');
    } finally {
      if (generation === playbackGeneration) { loadingAudio = false; updateControls(); }
    }
  }

  $('#start').addEventListener('click', startGame);
  $('#restart').addEventListener('click', askRestart);
  $('#restart-success').addEventListener('click', askRestart);
  $('#restart-confirm').addEventListener('click', restartGame);
  leaveButton.addEventListener('click', leaveRoom);
  escapeResult.addEventListener('click', () => { if (leftRoom) showDialog('success-dialog'); });
  speakers.forEach((button) => button.addEventListener('click', () => {
    if (playingTrack === state?.stage && playbackActive) stopPlayback();
    else playTrack(state.stage);
  }));
  $('#stop-audio').addEventListener('click', () => stopPlayback());
  $('#terminal').addEventListener('click', () => { setFeedback('#answer-feedback', ''); showDialog('answer-dialog'); answerInput.focus(); });
  $('#answer-form').addEventListener('submit', submitAnswer);
  $('#dialog-play').addEventListener('click', () => playTrack(state.stage));
  replayButtons.forEach((button) => button.addEventListener('click', () => playTrack(Number(button.dataset.replay))));
  emojiButtons.forEach((button) => button.addEventListener('click', () => operateDevice(button.dataset.emoji)));
  curtainButtons.forEach((button) => button.addEventListener('click', () => {
    setCurtainsOpen($('#room-window').classList.contains('curtains-closed'));
  }));
  roomBooks.forEach((button) => button.addEventListener('click', () => {
    const pulled = button.classList.toggle('is-pulled');
    button.setAttribute('aria-pressed', String(pulled));
    if (button.dataset.roomBook === 'upper') button.setAttribute('aria-expanded', String(pulled));
    syncRoomNotes();
  }));
  roomDrawers.forEach((button) => button.addEventListener('click', () => {
    const open = button.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(open));
    syncRoomNotes();
  }));
  $('#rug-corner')?.addEventListener('click', () => {
    const lifted = $('#room-rug').classList.toggle('is-lifted');
    $('#rug-corner').setAttribute('aria-expanded', String(lifted));
    syncRoomNotes();
  });
  roomNotes.forEach((button) => button.addEventListener('click', async () => {
    const note = button.dataset.roomNote;
    if (button.hidden) return;
    const opening = ++openingRoomNote;
    const generation = roomGeneration;
    try {
      if (!await discoverRoomNote(note) || opening !== openingRoomNote || button.hidden) return;
      const result = await roomAction('read', note);
      if (!result || opening !== openingRoomNote || button.hidden) return;
      if (result.card) {
        loadSongCard(result.card);
        showDialog('song-card-dialog');
        return;
      }
      $('#room-note-title').textContent = result.note.title;
      $('#room-note-text').textContent = result.note.text;
      takeBookmark.hidden = note !== 'rug';
      takeBookmark.disabled = bookmarkTaken;
      $('#take-bookmark-label').textContent = bookmarkTaken ? '책갈피를 챙겼습니다.' : '구멍 뚫린 책갈피 챙기기';
      showDialog('room-note-dialog');
    } catch (error) {
      if (generation === roomGeneration && opening === openingRoomNote) toast(error.message, true);
    }
  }));
  takeBookmark.addEventListener('click', async () => {
    if (takeBookmark.hidden || takeBookmark.disabled) return;
    const generation = roomGeneration;
    takeBookmark.disabled = true;
    try {
      const result = await roomAction('take-bookmark', 'rug');
      if (!result) return;
      bookmarkTaken = result.bookmarkTaken;
      $('#take-bookmark-label').textContent = '책갈피를 챙겼습니다.';
    } catch (error) {
      if (generation === roomGeneration) {
        takeBookmark.disabled = false;
        toast(error.message, true);
      }
    }
  });
  $('#place-bookmark').addEventListener('click', () => {
    if (!bookmarkTaken || bookmarkPose) return;
    bookmarkPose = { x: 66, y: 43, angle: 150 };
    renderSongCard();
    songStencil.focus();
  });
  songStencil.addEventListener('keydown', (event) => {
    if (event.target !== songStencil || !bookmarkPose || bookmarkSolved || checkingBookmark) return;
    const direction = bookmarkArrows[event.key];
    if (!direction) return;
    event.preventDefault();
    const step = event.shiftKey ? 7 : 2;
    setBookmarkPose(bookmarkPose.x + direction[0] * step, bookmarkPose.y + direction[1] * step, bookmarkPose.angle);
  });
  rotateBookmark.addEventListener('keydown', (event) => {
    if (!bookmarkPose || bookmarkSolved || checkingBookmark || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const turn = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 15 : 3);
    setBookmarkPose(bookmarkPose.x, bookmarkPose.y, bookmarkPose.angle + turn);
  });
  songStencil.addEventListener('keyup', (event) => {
    if (bookmarkArrows[event.key]) finishBookmarkMove();
  });
  songStencil.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !bookmarkPose || bookmarkSolved || bookmarkGesture || checkingBookmark) return;
    bookmarkGesture = {
      id: event.pointerId,
      rotating: event.target === rotateBookmark,
      pose: bookmarkPose,
      board: songBoard.getBoundingClientRect(),
      x: event.clientX,
      y: event.clientY
    };
    bookmarkGesture.startAngle = angleFromBookmarkCenter(event.clientX, event.clientY, bookmarkGesture);
    songStencil.classList.add('is-dragging');
    songStencil.setPointerCapture(event.pointerId);
  });
  songStencil.addEventListener('pointermove', moveBookmarkGesture);
  songStencil.addEventListener('pointerup', (event) => {
    if (!bookmarkGesture || bookmarkGesture.id !== event.pointerId) return;
    moveBookmarkGesture(event);
    bookmarkGesture = null;
    finishBookmarkMove();
  });
  songStencil.addEventListener('lostpointercapture', (event) => {
    if (!bookmarkGesture || bookmarkGesture.id !== event.pointerId) return;
    bookmarkGesture = null;
    renderSongCard();
  });
  $('#revealed-note').addEventListener('click', () => { if (state?.hintUnlocked && state.hint) showDialog('hint-dialog'); });
  $('#volume').addEventListener('input', () => {
    const value = Number($('#volume').value);
    $('#volume-value').textContent = `${value}%`;
    audio.volume = value / 100;
    if (youtubeReady) youtubePlayer.setVolume(value);
  });
  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => { const dialog = $(`#${button.dataset.close}`); if (dialog.open) dialog.close(); }));
  $('#intro-dialog').addEventListener('cancel', (event) => event.preventDefault());
  $('#restart-dialog').addEventListener('cancel', (event) => { if (submitting) event.preventDefault(); });
  $('#restart-dialog').addEventListener('close', () => {
    const returnTo = restartOriginDialog;
    restartOriginDialog = null;
    if (!restartCommitted && !submitting && returnTo) showDialog(returnTo);
  });
  $('#video-dialog').addEventListener('close', () => { if (!$('#video-dialog').open && audioKind === 'youtube') stopPlayback(); });
  dialogs.forEach((dialog) => dialog.addEventListener('click', (event) => { if (dialog.id === 'intro-dialog' || (dialog.id === 'restart-dialog' && submitting)) return; const box = dialog.getBoundingClientRect(); if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) dialog.close(); }));
  audio.addEventListener('timeupdate', () => { if (audioKind === 'local' && audio.currentTime >= audioEnd) finishPlayback(); });
  audio.addEventListener('ended', () => { if (audioKind === 'local') finishPlayback(); });
  audio.addEventListener('pause', () => { if (audioKind === 'local' && audio.paused) playbackUI(false); });
  audio.addEventListener('error', () => { if (audioKind === 'local') { stopPlayback(); const message = '음원을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'; toast(message, true); if ($('#answer-dialog').open) setFeedback('#answer-feedback', message, 'error'); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && (audioKind || loadingAudio)) stopPlayback(); });
  $('#copy-flag').addEventListener('click', async () => {
    if (!leftRoom || !state?.flag) return;
    try { await navigator.clipboard.writeText(state.flag); setFeedback('#copy-status', '플래그를 복사했습니다.'); }
    catch { const range = document.createRange(); range.selectNodeContents($('#flag')); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); setFeedback('#copy-status', '플래그를 선택했습니다. 복사해 주세요.'); }
  });
  setInterval(updateControls, 200);
  refreshState().catch((error) => {
    root.classList.remove('is-loading');
    $('#loading-room').hidden = true;
    $('#room-message').textContent = '방에 연결하지 못했습니다. 페이지를 새로고침해 주세요.';
    toast(error.message || '서버에 연결하지 못했습니다.', true);
  });
})();
