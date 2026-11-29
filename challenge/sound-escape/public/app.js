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
  const roomNoteText = {
    rug: '이 방은 들려온 순서대로 기억한다.',
    'tree-gift': '1장: 산타의 썰매가 지나갈 때',
    'desk-second': '2장: 달콤한 제목',
    'orange-book': '3장: 멀리서 들려오는 금빛 소리',
    'bookcase-left': '4장: 아이유가 부른 눈 내리는 성탄절'
  };
  const audio = $('#audio');
  const speaker = $('#speaker');
  const speakers = [...document.querySelectorAll('[data-speaker]')];
  const answerInput = $('#answer');
  const trackMetadata = new Map();
  let state = null;
  let deviceGeneration = 0;
  let deviceErrorTimer = null;
  let submitting = false;
  let selecting = false;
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
    emojiButtons.forEach((button) => {
      button.classList.remove('is-moved');
      button.setAttribute('aria-pressed', 'false');
    });
  }

  function resetRoomObjects() {
    setCurtainsOpen(true);
    clearDeviceSelections();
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
    if (!roomNotes.length) return;
    const visible = {
      rug: $('#room-rug').classList.contains('is-lifted'),
      'tree-gift': roomDrawers.find((button) => button.dataset.roomDrawer === 'tree-gift')?.classList.contains('is-open'),
      'desk-second': roomDrawers.find((button) => button.dataset.roomDrawer === 'desk-second')?.classList.contains('is-open'),
      'orange-book': roomBooks.find((button) => button.dataset.roomBook === 'upper')?.classList.contains('is-pulled'),
      'bookcase-left': roomDrawers.find((button) => button.dataset.roomDrawer === 'bookcase-left')?.classList.contains('is-open')
    };
    roomNotes.forEach((button) => { button.hidden = state?.hintAvailable === false || !visible[button.dataset.roomNote]; });
  }

  function renderDeviceState() {
    const progress = Math.max(0, Math.min(4, Number(state?.deviceProgress) || 0));
    [...$('#safe-lights').children].forEach((light, index) => light.classList.toggle('is-green', index < progress));
    $('#safe-lights').setAttribute('aria-label', `금고 장치 ${progress}/4 연결`);
    $('#safe-status').textContent = state?.hintUnlocked ? '열림' : selecting ? '확인 중…' : progress ? `연결 ${progress}/4` : '잠김';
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
    $('#restart').disabled = submitting || !state?.started;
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
      const returning = button.classList.contains('is-moved');
      button.disabled = !active || submitting || (safeLocked && !returning && (selecting || emojiRemaining > 0));
    });
    replayButtons.forEach((button) => { button.disabled = !final || loadingAudio; });
    $('#stop-audio').disabled = !playbackActive && !loadingAudio;
  }

  function applyState(next) {
    if (!next || !Number.isInteger(next.stage)) return;
    const previousStage = state?.stage;
    state = next;
    syncCooldowns(state.cooldowns);
    const changedStage = previousStage !== undefined && previousStage !== state.stage;
    if (changedStage) {
      stopPlayback();
      answerInput.value = '';
      setFeedback('#answer-feedback', '');
    }
    const final = state.stage === 5;
    const completed = state.completed === true;
    root.classList.toggle('is-final', final);
    root.classList.toggle('is-complete', completed);
    root.classList.toggle('hint-revealed', Boolean(state.hintUnlocked));
    root.classList.remove('is-loading');
    $('#loading-room').hidden = true;
    $('#stage-label').textContent = completed ? '탈출 완료' : state.started ? `${String(state.stage).padStart(2, '0')} / 05` : '입장 전';
    $('#answer-stage').textContent = final ? '05 / 05 · LAST SOUND' : `${String(state.stage).padStart(2, '0')} / 05`;
    $('#answer-label').textContent = final ? '최종 정답' : '노래 제목';
    answerInput.placeholder = final ? '최종 정답을 입력하세요' : '노래 제목을 입력하세요';
    $('#final-tools').hidden = !final;
    $('#door-label').textContent = completed ? '열림' : '잠김';
    $('#door').setAttribute('aria-label', completed ? '열린 출입문' : '잠긴 출입문');
    const lights = [...$('#door-lights').children];
    lights.forEach((light, index) => light.classList.toggle('is-lit', index < (completed ? 5 : state.solved)));
    $('#door-lights').setAttribute('aria-label', `완료한 문제 ${completed ? 5 : state.solved}개`);
    const hint = state.hintUnlocked && typeof state.hint === 'string' ? state.hint : '';
    $('#hint-text').textContent = hint;
    $('#hint-dialog-text').textContent = hint;
    $('#hint-safe').hidden = state.hintAvailable === false;
    $('#unlocked-hint').hidden = !hint;
    $('#revealed-note').hidden = !hint;
    if (completed) {
      $('#room-message').textContent = '모든 소리가 하나로 이어졌다. 이제 문이 열려 있다.';
    } else if (final) {
      $('#room-message').textContent = state.hintAvailable === false
        ? '마지막 노래의 제목을 단말기에 입력하세요.'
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
    if (completed) {
      stopPlayback();
      $('#flag').textContent = typeof state.flag === 'string' ? state.flag : '';
      $('#copy-flag').disabled = !state.flag;
      if (!$('#success-dialog').open && previousStage !== 6) showDialog('success-dialog');
    } else {
      $('#flag').textContent = '';
    }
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
    if (submitting) return;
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
    stopPlayback();
    setFeedback('#restart-status', '새 게임을 준비하고 있습니다.');
    updateControls();
    try {
      const result = await request('/api/restart', {});
      trackMetadata.clear();
      restartCommitted = true;
      clearTimeout(deviceErrorTimer);
      root.classList.remove('device-error');
      resetRoomObjects();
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
    const returning = button.classList.contains('is-moved');
    const checksSequence = state.hintAvailable !== false && !state.hintUnlocked;
    if (checksSequence && !returning && (selecting || emojiUntil > Date.now())) return;
    const moved = button.classList.toggle('is-moved');
    button.setAttribute('aria-pressed', String(moved));
    syncRoomNotes();
    if (!moved || !checksSequence) { updateControls(); return; }
    const generation = ++deviceGeneration;
    const progress = Number(state.deviceProgress) || 0;
    clearTimeout(deviceErrorTimer);
    root.classList.remove('device-error');
    setFeedback('#emoji-feedback', '');
    selecting = true;
    renderDeviceState();
    try {
      const result = await request('/api/emoji', { device: id, progress });
      if (generation !== deviceGeneration) return;
      if (result.state) applyState(result.state);
      if (!result.correct) {
        clearDeviceSelections();
        if (result.retryAfterMs) emojiUntil = Date.now() + result.retryAfterMs;
        root.classList.add('device-error');
        deviceErrorTimer = setTimeout(() => root.classList.remove('device-error'), 1000);
      }
    } catch (error) {
      if (generation !== deviceGeneration) return;
      if (error.data?.state) applyState(error.data.state);
      if (error.data?.retryAfterMs) emojiUntil = Date.now() + error.data.retryAfterMs;
      setFeedback('#emoji-feedback', error.message, 'error');
      toast(error.message, true);
    } finally {
      if (generation === deviceGeneration) { selecting = false; renderDeviceState(); }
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
  roomNotes.forEach((button) => button.addEventListener('click', () => {
    const text = roomNoteText[button.dataset.roomNote];
    if (button.hidden || !text) return;
    $('#room-note-title').textContent = '발견한 메모';
    $('#room-note-text').textContent = text;
    showDialog('room-note-dialog');
  }));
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
    if (!state?.completed || !state.flag) return;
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
