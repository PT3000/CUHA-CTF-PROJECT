"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const titles = ["문자 인증", "사람 확인", "사물 선택", "시각 검사", "최종 조립"];
  const descriptions = ["이미지에 보이는 문자를 입력하세요.", "아래 확인란을 선택해 주세요.", "신호등이 있는 그림을 모두 선택하세요.", "이미지를 보고 정답을 입력하세요.", "남은 사진 조각의 위치와 방향을 맞추고, 그림 속 숫자를 입력하세요."];
  const input = $("answer"), submit = $("answer-submit"), frame = $("puzzle-frame"), checkbox = $("human-checkbox");
  const grid = $("selection-grid"), selectionSubmit = $("selection-submit");
  let state = null, busy = false, loadingState = null, activePhoto = null, flag = "";
  let readyChallengeId = null, interactionChallengeId = null, interactionStarted = 0, interactionMode = "mouse";
  let interactionPoints = [], selectedIds = new Set();

  function message(text, kind = "info") {
    $("feedback").textContent = text;
    $("feedback").parentElement.dataset.kind = kind;
    $("feedback-symbol").textContent = kind === "error" ? "!" : kind === "success" ? "✓" : "◌";
  }

  function controls() {
    const active = state && !state.completed;
    const textReady = active && state.type === "text";
    const interactionReady = active && readyChallengeId === state.challenge_id;
    input.disabled = !textReady || busy;
    submit.disabled = !textReady || busy;
    checkbox.disabled = !interactionReady || state?.type !== "checkbox" || busy;
    selectionSubmit.disabled = !interactionReady || state?.type !== "selection" || busy;
    for (const button of grid.querySelectorAll("button")) button.disabled = !interactionReady || busy;
    $("restart").disabled = !state || busy;
    $("restart-complete").disabled = !state || busy;
    $("refresh-state").disabled = busy;
    $("challenge").setAttribute("aria-busy", String(busy));
  }

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options, signal: controller.signal });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data.message || "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        error.status = data.status;
        throw error;
      }
      return data;
    } finally { clearTimeout(timeout); }
  }
  const post = (url, body) => request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const auth = () => ({ challenge_id: state.challenge_id, csrf_token: state.csrf_token });

  function resetInteraction() {
    interactionChallengeId = state?.challenge_id || null;
    interactionStarted = performance.now();
    interactionMode = "mouse";
    interactionPoints = [];
    selectedIds.clear();
    readyChallengeId = null;
    checkbox.checked = false;
    input.value = "";
    grid.replaceChildren();
    grid.hidden = true;
  }

  function collectPointer(event) {
    if (!state || state.completed || !["checkbox", "selection"].includes(state.type)) return;
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    interactionMode = ["mouse", "touch", "pen"].includes(event.pointerType) ? event.pointerType : "mouse";
    const now = performance.now();
    const time = Number.isFinite(event.timeStamp) && Math.abs(event.timeStamp - now) < 60000 ? event.timeStamp : now;
    const previous = interactionPoints.at(-1)?.[2] || 0;
    const elapsed = Math.max(previous, Math.round(Math.max(0, time - interactionStarted) * 1000) / 1000);
    interactionPoints.push([Math.max(0, Math.min(Math.round(window.innerWidth), Math.round(event.clientX))), Math.max(0, Math.min(Math.round(window.innerHeight), Math.round(event.clientY))), elapsed]);
    if (interactionPoints.length > 120) interactionPoints.shift();
  }
  document.addEventListener("pointermove", collectPointer, { passive: true });
  document.addEventListener("pointerdown", collectPointer, { passive: true });
  window.addEventListener("resize", () => { interactionPoints = []; });
  document.addEventListener("keydown", (event) => {
    if (!state || !["checkbox", "selection"].includes(state.type)) return;
    if ((event.key === " " || event.key === "Enter") && event.target.closest?.("#checkbox-panel, #selection-form")) interactionMode = "keyboard";
  }, { passive: true });
  function markActivation(event) { if (event.detail === 0) interactionMode = "keyboard"; }
  function interaction() { return { mode: interactionMode, points: interactionPoints.map((point) => point.slice()), viewport: [Math.max(1, Math.round(window.innerWidth)), Math.max(1, Math.round(window.innerHeight))] }; }

  function progress() {
    [...$("progress").children].forEach((item, index) => {
      const done = state.completed || index + 1 < state.stage;
      const current = !state.completed && index + 1 === state.stage;
      item.classList.toggle("done", done);
      item.classList.toggle("current", current);
      if (current) item.setAttribute("aria-current", "step"); else item.removeAttribute("aria-current");
      item.querySelector(".step-status").textContent = done ? "완료 ✓" : current ? "진행 중" : "잠김";
      item.setAttribute("aria-label", `${index + 1}단계 ${titles[index]}, ${done ? "완료" : current ? "진행 중" : "잠김"}`);
    });
  }

  function render() {
    progress();
    $("demo-note").hidden = !state.demo_mode;
    $("completion").hidden = !state.completed;
    $("challenge").hidden = !!state.completed;
    $("restart").hidden = !!state.completed;
    if (state.completed) { frame.src = "about:blank"; activePhoto = null; controls(); return; }
    const stage = Math.min(5, Math.max(1, Number(state.stage) || 1));
    const number = String(stage).padStart(2, "0"), photo = state.type === "photo";
    const prompt = typeof state.prompt === "string" && state.prompt.trim() ? state.prompt : descriptions[stage - 1];
    const inputHint = typeof state.input_hint === "string" && state.input_hint.trim() ? state.input_hint : prompt;
    $("stage-counter").textContent = `ACCESS CHECK / ${number}`;
    $("stage-title").textContent = titles[stage - 1];
    $("stage-tag").textContent = `${number} / 05`;
    $("stage-description").textContent = prompt;
    $("placeholder-note").hidden = !(stage === 4 && state.stage4_placeholder);
    $("challenge").classList.toggle("photo-stage", photo);
    $("challenge").classList.toggle("image-stage", stage === 4);
    $("answer-form").hidden = state.type !== "text";
    $("checkbox-panel").hidden = state.type !== "checkbox";
    $("selection-form").hidden = state.type !== "selection";
    $("photo-panel").hidden = !photo;
    input.inputMode = "text";
    input.setAttribute("autocapitalize", stage === 1 ? "characters" : "off");
    $("answer-hint").textContent = inputHint;
    if (photo) {
      if (activePhoto !== state.challenge_id) { activePhoto = state.challenge_id; frame.src = "/puzzle"; }
      message("사진 조립을 마치면 마지막 기록이 열립니다.");
    } else {
      if (activePhoto !== null) { frame.src = "about:blank"; activePhoto = null; }
      if (state.type === "text") {
        if (state.image_url && $("captcha-image").getAttribute("src") !== state.image_url) $("captcha-image").src = state.image_url;
        $("captcha-image").alt = `${stage}단계 ${titles[stage - 1]} 문제 이미지`;
        message("이미지를 보고 정답을 입력해 주세요.");
      } else message(state.type === "selection" ? "그림을 불러오고 있습니다…" : "확인란을 준비하고 있습니다…");
    }
    controls();
  }

  function loadImage(url, label) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.alt = label;
      image.onload = async () => {
        try { if (typeof image.decode === "function") await image.decode(); resolve(image); }
        catch (_) { reject(new Error("그림을 표시하지 못했습니다. 다시 불러오기를 눌러 주세요.")); }
      };
      image.onerror = () => reject(new Error("그림을 불러오지 못했습니다. 다시 불러오기를 눌러 주세요."));
      image.src = url;
    });
  }
  function updateSelectionCount() { $("selection-count").textContent = `${selectedIds.size}개 선택`; }

  async function prepareInteraction() {
    if (!["checkbox", "selection"].includes(state.type)) return;
    const challengeId = state.challenge_id;
    if (state.type === "selection") {
      if (!Array.isArray(state.choices) || state.choices.length !== 9) throw new Error("그림 정보를 확인하지 못했습니다. 다시 불러오기를 눌러 주세요.");
      const images = await Promise.all(state.choices.map((choice, index) => loadImage(choice.image_url, `그림 ${index + 1}`)));
      if (state.challenge_id !== challengeId) return;
      const buttons = state.choices.map((choice, index) => {
        const button = document.createElement("button");
        button.type = "button"; button.className = "image-choice"; button.disabled = true;
        button.setAttribute("aria-label", `그림 ${index + 1}`);
        button.setAttribute("aria-pressed", String(selectedIds.has(choice.id)));
        button.classList.toggle("selected", selectedIds.has(choice.id));
        const number = document.createElement("span"); number.className = "choice-number"; number.textContent = String(index + 1); number.setAttribute("aria-hidden", "true");
        button.append(images[index], number);
        button.addEventListener("click", (event) => {
          if (busy || readyChallengeId !== state.challenge_id) return;
          markActivation(event);
          if (selectedIds.has(choice.id)) selectedIds.delete(choice.id); else selectedIds.add(choice.id);
          button.setAttribute("aria-pressed", String(selectedIds.has(choice.id)));
          button.classList.toggle("selected", selectedIds.has(choice.id));
          updateSelectionCount();
        });
        return button;
      });
      // These same decoded image elements are mounted; no second image requests are made.
      grid.replaceChildren(...buttons); grid.hidden = false; updateSelectionCount();
    }
    // Wait for the visible controls and decoded images to be painted before starting server timing.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (state.challenge_id !== challengeId) return;
    if (readyChallengeId !== challengeId) {
      const result = await post("/api/ready", auth());
      if (result.ready !== true) throw new Error(result.message || "검사를 준비하지 못했습니다. 다시 불러오기를 눌러 주세요.");
      readyChallengeId = challengeId;
    }
    message(state.type === "checkbox" ? "‘로봇이 아닙니다’를 선택해 주세요." : "그림을 충분히 살펴본 뒤, 신호등이 있는 그림을 모두 선택하세요.");
  }

  async function loadFlag() {
    $("completion-feedback").textContent = "마지막 기록을 불러오고 있습니다…"; $("retry-flag").hidden = true;
    try {
      const result = await request("/api/flag");
      if (typeof result.flag !== "string" || !result.flag) throw new Error("마지막 기록을 확인하지 못했습니다. 다시 불러오기를 눌러 주세요.");
      flag = result.flag; $("flag").textContent = flag; $("copy-flag").disabled = false;
      $("completion-feedback").textContent = "플래그를 복사해 대회 채점 시스템에 제출하세요.";
    } catch (error) { $("completion-feedback").textContent = error.message || "서버 연결을 확인하고 페이지를 새로고침해 주세요."; $("copy-flag").disabled = true; $("retry-flag").hidden = false; }
  }

  async function loadState(focus = false, notice = null) {
    if (loadingState) return loadingState;
    loadingState = (async () => {
      busy = true; controls();
      try {
        const data = await request("/api/state");
        if (!Number.isInteger(data.stage) || data.stage < 1 || data.stage > 5 || typeof data.completed !== "boolean") throw new Error("진행 정보를 확인하지 못했습니다. 다시 불러오기를 눌러 주세요.");
        state = data;
        if (interactionChallengeId !== state.challenge_id) resetInteraction();
        $("refresh-state").hidden = true; render();
        if (state.completed) await loadFlag(); else await prepareInteraction();
        if (notice && (!notice.stage || state.stage === notice.stage)) message(notice.text, notice.kind || "info");
      } catch (error) { message(error.name === "AbortError" ? "응답이 늦어지고 있습니다. 다시 불러오기를 눌러 주세요." : error.message || "서버에 연결하지 못했습니다.", "error"); $("refresh-state").hidden = false; }
      finally {
        busy = false; controls(); loadingState = null;
        if (focus && state && !state.completed) {
          if (state.type === "text") input.focus({ preventScroll: true });
          else if (state.type === "checkbox") checkbox.focus({ preventScroll: true });
          else if (state.type === "selection") grid.querySelector("button")?.focus({ preventScroll: true });
        }
      }
    })();
    return loadingState;
  }

  async function resetFromServer(text) {
    input.value = ""; checkbox.checked = false; selectedIds.clear(); interactionPoints = [];
    $("photo-panel").hidden = true; frame.src = "about:blank"; activePhoto = null;
    $("checkbox-panel").hidden = true; $("selection-form").hidden = true;
    busy = false;
    await loadState(true, { text: text || "검사에 통과하지 못해 첫 단계로 돌아왔습니다.", kind: "error", stage: 1 });
  }

  async function sendAnswer(payload) {
    if (!state || busy || state.completed) return;
    busy = true; controls(); message("입력 내용을 확인하고 있습니다…");
    try {
      const result = await post("/api/answer", { ...auth(), ...payload });
      if (result.status === "reset") await resetFromServer(result.message);
      else if (result.status === "correct") { input.value = ""; busy = false; await loadState(true); }
      else { message(result.message || "아직 맞지 않습니다. 다시 확인해 주세요.", "error"); if (state.type === "checkbox") checkbox.checked = false; }
    } catch (error) {
      if (error.status === "reset") await resetFromServer(error.message);
      else {
        message(error.name === "AbortError" ? "응답이 늦어지고 있습니다. 잠시 후 다시 확인해 주세요." : error.message || "서버에 연결하지 못했습니다.", "error");
        if (state.type === "checkbox") checkbox.checked = false;
        if (error.status === "expired") $("refresh-state").hidden = false;
      }
    } finally { busy = false; controls(); }
  }

  $("answer-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state || busy || state.type !== "text") return;
    const answer = input.value.trim();
    if (!answer) { message("정답을 입력해 주세요.", "error"); input.focus(); return; }
    void sendAnswer({ answer });
  });
  checkbox.addEventListener("click", markActivation);
  checkbox.addEventListener("change", () => { if (checkbox.checked && !busy && readyChallengeId === state?.challenge_id) void sendAnswer({ checked: true, interaction: interaction() }); });
  selectionSubmit.addEventListener("click", markActivation);
  $("selection-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state || busy || state.type !== "selection" || readyChallengeId !== state.challenge_id) return;
    void sendAnswer({ selected_ids: [...selectedIds], interaction: interaction() });
  });

  async function restart() {
    if (!state || busy) return;
    busy = true; controls();
    try {
      await post("/api/restart", auth()); flag = ""; $("flag").textContent = ""; $("copy-flag").disabled = true;
      input.value = ""; activePhoto = null; frame.src = "about:blank"; busy = false; await loadState(true);
    } catch (error) { const text = error.message || "처음부터 시작하지 못했습니다. 잠시 후 다시 시도해 주세요."; if (state.completed) $("completion-feedback").textContent = text; else message(text, "error"); }
    finally { busy = false; controls(); }
  }
  $("restart").addEventListener("click", restart);
  $("restart-complete").addEventListener("click", restart);
  $("refresh-state").addEventListener("click", () => loadState(true));
  $("retry-flag").addEventListener("click", () => loadState());
  $("captcha-image").addEventListener("error", () => { message("문제 이미지를 불러오지 못했습니다. 다시 불러오기를 눌러 주세요.", "error"); $("refresh-state").hidden = false; });
  $("copy-flag").addEventListener("click", async () => {
    if (!flag) return;
    try { await navigator.clipboard.writeText(flag); $("completion-feedback").textContent = "플래그를 복사했습니다."; }
    catch (_) { const selection = window.getSelection(), range = document.createRange(); range.selectNodeContents($("flag")); selection.removeAllRanges(); selection.addRange(range); $("completion-feedback").textContent = "자동 복사를 사용할 수 없습니다. 선택된 플래그를 직접 복사해 주세요."; }
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow || !event.data || typeof event.data !== "object") return;
    if (event.data.type === "human-check-resize" && Number.isFinite(event.data.height)) frame.style.height = `${Math.max(300, Math.min(4500, Math.ceil(event.data.height)))}px`;
    if (event.data.type === "human-check-completed" && state?.stage === 5 && !state.completed) void loadState();
    if (event.data.type === "human-check-reset" && state?.stage === 5 && !state.completed) void resetFromServer("퍼즐의 정답이 맞지 않아 첫 단계로 돌아왔습니다.");
  });
  loadState();
})();
