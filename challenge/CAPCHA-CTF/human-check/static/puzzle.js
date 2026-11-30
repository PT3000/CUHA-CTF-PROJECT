"use strict";

(() => {
  const embedded = window.parent !== window;
  if (embedded) document.body.classList.add("embedded-puzzle");
  const $ = (id) => document.getElementById(id);
  const boardElement = $("board"), trayElement = $("tray"), stationElement = $("rotation-station");
  const referenceCanvas = $("reference");
  const submitButton = $("submit"), resetButton = $("reset"), returnButton = $("return-piece"), rotateButton = $("rotate-piece");
  const horizontalButton = $("flip-horizontal"), verticalButton = $("flip-vertical"), numberInput = $("number-answer");
  let puzzle = null, board = Array(9).fill(null), tray = Array(9).fill(null), station = [null];
  let selected = null, submitting = false, solved = false;
  let animationTime = 0, animationStart = null, displayedFrame = -1;
  let animationRequest = null;
  let drag = null, ghost = null, suppressClickUntil = 0;
  const rotationQueue = [];
  let rotationSyncing = false, rotationSyncFailed = false;
  const rotationFailureMessage = "조각의 방향을 저장하지 못했습니다. 서버 연결을 확인한 뒤 ‘처음부터’를 누르거나 페이지를 새로고침해 주세요.";
  const images = new Map();
  const pieceLabels = new Map();
  const rotations = new Map();
  const flips = new Map();
  const contexts = new Map();
  const lockedSlots = new Set();
  const lockedPieces = new Set();
  let initialBoard = Array(9).fill(null);

  const isPhoto = () => puzzle?.mode === "photo";
  const stationName = () => isPhoto() ? "반전 칸" : "회전 칸";
  const submitLabel = () => isPhoto() ? "정답 확인" : "배치 확인";
  const hasFixedPieces = () => lockedSlots.size > 0;
  const movablePieces = () => puzzle.pieces.filter((piece) => !lockedPieces.has(piece.id));

  function configureFixedPieces() {
    initialBoard = Array(9).fill(null);
    lockedSlots.clear();
    lockedPieces.clear();
    if (!isPhoto() || !Array.isArray(puzzle.initial_board) || puzzle.initial_board.length !== 9 || !Array.isArray(puzzle.locked_slots)) return;
    const available = new Set(puzzle.pieces.map((piece) => piece.id));
    for (const index of puzzle.locked_slots) {
      const id = puzzle.initial_board[index];
      if (!Number.isInteger(index) || index < 0 || index > 8 || !available.has(id) || lockedPieces.has(id)) throw new Error("미리 채운 조각 정보가 올바르지 않습니다.");
      initialBoard[index] = id;
      lockedSlots.add(index);
      lockedPieces.add(id);
    }
  }

  function configureMode() {
    const photo = isPhoto();
    document.body.classList.toggle("photo-mode", photo);
    $("puzzle").setAttribute("aria-label", photo ? "사진 조각 맞추기 퍼즐" : "Dynamic Jigsaw 퍼즐");
    document.title = photo ? "당신은 인간입니까? · Photo Jigsaw" : "당신은 인간입니까? · Dynamic Jigsaw";
    $("page-title").innerHTML = photo ? '사진을 맞추고<br class="mobile-break"> 숫자를 찾아보세요<span class="title-dot">.</span>' : '움직이는 조각을<br class="mobile-break"> 맞춰 보세요<span class="title-dot">.</span>';
    $("intro-copy").textContent = photo ? (hasFixedPieces() ? `${lockedSlots.size}칸은 미리 채워져 있습니다. 남은 ${9 - lockedSlots.size}조각을 맞추고 그림 속 숫자를 입력하세요.` : "뒤집힌 사진 9조각을 맞추고, 완성된 그림 속 숫자를 입력하세요.") : "조각 안의 도형이 움직입니다. 9조각을 모두 배치하세요.";
    $("reference-title").innerHTML = `<span class="section-number">01</span> ${photo ? "조립 안내" : "완성본"}`;
    $("reference-note").textContent = photo ? "HOW TO PLAY" : "REFERENCE";
    $("reference-preview").hidden = photo;
    $("photo-instructions").hidden = !photo;
    $("fixed-instructions").hidden = !hasFixedPieces();
    $("fixed-instructions").textContent = `${[...lockedSlots].sort((a, b) => a - b).map((index) => index + 1).join("·")}번 칸은 맞춰져 있으며 움직이지 않습니다.`;
    $("move-instructions").textContent = hasFixedPieces() ? `남은 ${9 - lockedSlots.size}조각을 골라 빈칸에 놓으세요.` : "조각을 골라 빈칸에 놓으세요.";
    $("reference-caption").hidden = photo;
    $("rotation-title").textContent = photo ? "방향 바꾸기" : "회전 칸";
    stationElement.setAttribute("aria-label", `조각 한 개를 놓는 ${stationName()}`);
    $("orientation-caption").textContent = photo ? "조각을 반전 칸에 놓고 좌우·상하로 뒤집으세요. 같은 버튼을 다시 누르면 되돌아갑니다." : "조각을 회전 칸에 놓고 90도씩 돌릴 수 있습니다.";
    rotateButton.hidden = photo;
    horizontalButton.hidden = verticalButton.hidden = !photo;
    $("number-entry").hidden = !photo;
    numberInput.required = photo;
    trayElement.setAttribute("aria-label", photo ? `사진 퍼즐 조각 ${9 - lockedSlots.size}개` : "움직이는 퍼즐 조각 9개");
    trayElement.classList.toggle("compact-tray", hasFixedPieces());
    $("number-hint").textContent = hasFixedPieces() ? "남은 조각의 위치와 방향을 맞춘 뒤, 완성된 사진에서 보이는 숫자를 입력하세요." : "9조각의 위치와 방향을 모두 맞춘 뒤, 사진에서 보이는 숫자를 입력하세요.";
    $("footer-label").textContent = photo ? "PHOTO JIGSAW" : "DYNAMIC JIGSAW";
    $("footer-copy").textContent = photo ? "사진은 움직이지 않습니다. 조각의 위치와 반전 방향을 함께 맞춰 주세요." : "화면 속 위치는 고정되어 있고, 조각 안의 도형만 움직입니다.";
    $("upstream-link").hidden = photo;
    submitButton.innerHTML = `${submitLabel()} <span aria-hidden="true">→</span>`;
  }

  function feedback(message, kind = "info") {
    if (rotationSyncFailed && !submitting) { message = rotationFailureMessage; kind = "error"; }
    $("feedback").textContent = message;
    $("feedback").parentElement.dataset.kind = kind;
    $("feedback-symbol").textContent = kind === "success" ? "✓" : kind === "error" ? "!" : "◌";
  }

  function rotationsPending() {
    return rotationSyncing || rotationQueue.length > 0;
  }

  function updateControls() {
    const pending = rotationsPending();
    submitButton.disabled = !puzzle || submitting || solved || pending || rotationSyncFailed;
    resetButton.disabled = !puzzle || submitting || pending || (embedded && solved);
    returnButton.disabled = !selected || lockedPieces.has(selected) || !(board.includes(selected) || station.includes(selected)) || submitting || solved;
    rotateButton.disabled = !puzzle || !station[0] || submitting || solved || rotationSyncFailed;
    rotateButton.setAttribute("aria-busy", String(pending));
    horizontalButton.disabled = verticalButton.disabled = !puzzle || !station[0] || submitting || solved || rotationSyncFailed;
    horizontalButton.setAttribute("aria-busy", String(pending));
    verticalButton.setAttribute("aria-busy", String(pending));
    numberInput.disabled = !puzzle || submitting || solved;
  }

  function makeSlot(zone, index, id) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tile-slot";
    button.dataset.zone = zone;
    button.dataset.index = String(index);
    const position = zone === "station" ? stationName() : zone === "board" ? `퍼즐 ${Math.floor(index / 3) + 1}행 ${index % 3 + 1}열` : `보관함 ${index + 1}번 칸`;
    const flip = flips.get(id) || 0;
    const direction = isPhoto() ? `${flip & 1 ? "좌우 반전 적용" : "좌우 반전 없음"}, ${flip & 2 ? "상하 반전 적용" : "상하 반전 없음"}` : `시계 방향 ${(rotations.get(id) || 0) * 90}도 회전`;
    const fixed = zone === "board" && lockedSlots.has(index);
    button.setAttribute("aria-label", `${position}, ${fixed ? "미리 맞춘 고정 조각" : id ? `조각 ${pieceLabels.get(id)}, ${direction}` : "빈칸"}`);
    button.disabled = !puzzle || solved || submitting || fixed;
    if (fixed) button.classList.add("fixed-tile");
    if (id) {
      button.dataset.piece = id;
      const canvas = document.createElement("canvas");
      canvas.width = puzzle.tile_size;
      canvas.height = puzzle.tile_size;
      canvas.setAttribute("aria-hidden", "true");
      button.append(canvas);
      contexts.set(canvas, { context: canvas.getContext("2d"), id, size: puzzle.tile_size });
      if (fixed) {
        const badge = document.createElement("span");
        badge.className = "fixed-badge";
        badge.textContent = "고정";
        badge.setAttribute("aria-hidden", "true");
        button.append(badge);
      }
      if (id === selected) button.classList.add("selected");
      button.setAttribute("aria-pressed", String(id === selected));
    } else {
      const number = document.createElement("span");
      number.className = "slot-number";
      number.textContent = String(index + 1).padStart(2, "0");
      number.setAttribute("aria-hidden", "true");
      const cross = document.createElement("span");
      cross.className = "slot-cross";
      cross.textContent = "+";
      cross.setAttribute("aria-hidden", "true");
      button.append(number, cross);
    }
    return button;
  }

  function render(focus = null) {
    contexts.clear();
    boardElement.replaceChildren(...board.map((id, index) => makeSlot("board", index, id)));
    trayElement.replaceChildren(...tray.map((id, index) => makeSlot("tray", index, id)));
    stationElement.replaceChildren(makeSlot("station", 0, station[0]));
    const count = board.filter(Boolean).length;
    $("placement-count").innerHTML = `${count} <span>/ 9</span>`;
    $("placement-count").setAttribute("aria-label", `${count}조각 배치, 전체 9조각${hasFixedPieces() ? `, 미리 맞춘 ${lockedSlots.size}조각 포함` : ""}`);
    updateControls();
    drawFrame(Math.floor(animationTime / (puzzle?.frame_ms || 100)) % (puzzle?.frame_count || 30));
    if (focus) document.querySelector(`[data-zone="${focus.zone}"][data-index="${focus.index}"]`)?.focus({ preventScroll: true });
  }

  function drawAtlas(context, image, size, frame, turns = 0, flip = 0) {
    const columns = puzzle.atlas_columns;
    context.clearRect(0, 0, size, size);
    context.save();
    context.translate(size / 2, size / 2);
    context.rotate(turns * Math.PI / 2);
    context.scale(flip & 1 ? -1 : 1, flip & 2 ? -1 : 1);
    context.drawImage(image, (frame % columns) * size, Math.floor(frame / columns) * size, size, size, -size / 2, -size / 2, size, size);
    context.restore();
  }

  function drawFrame(frame) {
    if (!puzzle) return;
    if (images.has("reference")) drawAtlas(referenceCanvas.getContext("2d"), images.get("reference"), puzzle.size, frame);
    for (const { context, id, size } of contexts.values()) drawAtlas(context, images.get(id), size, frame, rotations.get(id) || 0, flips.get(id) || 0);
    if (ghost && drag) drawAtlas(ghost.firstElementChild.getContext("2d"), images.get(drag.id), puzzle.tile_size, frame, rotations.get(drag.id) || 0, flips.get(drag.id) || 0);
    displayedFrame = frame;
  }

  function animate(now) {
    if (!puzzle || puzzle.frame_count <= 1) { animationRequest = null; return; }
    if (puzzle) {
      if (animationStart === null) animationStart = now;
      animationTime = now - animationStart;
      const frame = Math.floor(animationTime / puzzle.frame_ms) % puzzle.frame_count;
      if (frame !== displayedFrame) drawFrame(frame);
    }
    animationRequest = requestAnimationFrame(animate);
  }

  function locate(id) {
    if (station[0] === id) return { zone: "station", index: 0 };
    const boardIndex = board.indexOf(id);
    return boardIndex >= 0 ? { zone: "board", index: boardIndex } : { zone: "tray", index: tray.indexOf(id) };
  }

  function slots(zone) {
    return zone === "station" ? station : zone === "board" ? board : tray;
  }

  function move(id, zone, index) {
    if (!id || solved || submitting || lockedPieces.has(id) || (zone === "board" && lockedSlots.has(index))) return false;
    const destination = slots(zone);
    if (destination[index]) {
      feedback("이미 조각이 있는 칸입니다. 빈칸에 놓아 주세요.", "error");
      return false;
    }
    const source = locate(id);
    slots(source.zone)[source.index] = null;
    destination[index] = id;
    selected = null;
    render({ zone, index });
    feedback(zone === "station" ? (isPhoto() ? "반전 칸에 조각을 놓았습니다. 좌우 반전·상하 반전 버튼으로 방향을 바꿔 주세요." : "회전 칸에 조각을 놓았습니다. 90도 회전 버튼으로 돌릴 수 있습니다.") : board.every(Boolean) ? (isPhoto() ? "9조각을 모두 놓았습니다. 그림 속 숫자를 입력하고 정답 확인을 눌러 주세요." : "9조각을 모두 놓았습니다. 배치 확인을 눌러 주세요.") : "조각을 놓았습니다. 남은 조각도 이어서 맞춰 보세요.");
    return true;
  }

  function clickSlot(event) {
    if (!puzzle || solved || submitting || performance.now() < suppressClickUntil) return;
    const button = event.target.closest(".tile-slot");
    if (!button || button.disabled || lockedPieces.has(button.dataset.piece)) return;
    const zone = button.dataset.zone, index = Number(button.dataset.index), id = button.dataset.piece;
    if (id) {
      selected = selected === id ? null : id;
      render({ zone, index });
      feedback(selected ? `조각 ${pieceLabels.get(id)} 선택. 놓을 빈칸을 눌러 주세요.` : "선택을 해제했습니다.");
    } else if (selected) move(selected, zone, index);
    else feedback("먼저 조각을 선택해 주세요.");
  }

  function pointerDown(event) {
    if (!puzzle || solved || submitting || event.button !== 0) return;
    const button = event.target.closest(".tile-slot[data-piece]");
    if (!button || button.disabled || lockedPieces.has(button.dataset.piece)) return;
    drag = { id: button.dataset.piece, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false, button, width: button.getBoundingClientRect().width };
    button.setPointerCapture(event.pointerId);
  }

  function pointerMove(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 7) {
      drag.active = true;
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.setAttribute("aria-hidden", "true");
      const width = Math.min(drag.width * 1.08, 145);
      ghost.style.width = `${width}px`;
      ghost.style.height = `${width}px`;
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = puzzle.tile_size;
      ghost.append(canvas);
      document.body.append(ghost);
      drawFrame(displayedFrame);
    }
    if (!drag.active) return;
    event.preventDefault();
    const width = ghost.getBoundingClientRect().width;
    ghost.style.left = `${event.clientX - width / 2}px`;
    ghost.style.top = `${event.clientY - width / 2}px`;
    document.querySelectorAll(".drop-target").forEach((node) => node.classList.remove("drop-target"));
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tile-slot");
    if (target && !target.disabled && !target.dataset.piece) target.classList.add("drop-target");
  }

  function endDrag(event, cancel = false) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const previous = drag;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tile-slot");
    if (previous.button.hasPointerCapture(event.pointerId)) previous.button.releasePointerCapture(event.pointerId);
    ghost?.remove(); ghost = null; drag = null;
    document.querySelectorAll(".drop-target").forEach((node) => node.classList.remove("drop-target"));
    if (previous.active) {
      suppressClickUntil = performance.now() + 400;
      if (!cancel && target) move(previous.id, target.dataset.zone, Number(target.dataset.index));
      else feedback("조각은 원래 자리에 두었습니다. 빈칸에 놓아 주세요.");
    }
  }

  boardElement.addEventListener("click", clickSlot);
  trayElement.addEventListener("click", clickSlot);
  stationElement.addEventListener("click", clickSlot);
  $("puzzle").addEventListener("pointerdown", pointerDown);
  document.addEventListener("pointermove", pointerMove, { passive: false });
  document.addEventListener("pointerup", (event) => endDrag(event));
  document.addEventListener("pointercancel", (event) => endDrag(event, true));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      selected = null;
      if (drag) endDrag({ pointerId: drag.pointerId, clientX: -1, clientY: -1 }, true);
      render();
      feedback("선택을 해제했습니다.");
    }
  });

  returnButton.addEventListener("click", () => {
    const index = tray.indexOf(null);
    if (selected && index >= 0) move(selected, "tray", index);
  });

  async function syncRotations() {
    if (rotationSyncing || rotationSyncFailed || !rotationQueue.length) return;
    rotationSyncing = true;
    updateControls();
    try {
      while (rotationQueue.length) {
        const turn = rotationQueue.shift();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(turn.axis ? "/api/flip" : "/api/rotate", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", signal: controller.signal, body: JSON.stringify({ challenge_id: turn.challengeId, csrf_token: turn.csrfToken, piece_id: turn.id, ...(turn.axis ? { axis: turn.axis } : {}) }) });
          const result = await response.json();
          if (!response.ok || result.status !== (turn.axis ? "flipped" : "rotated") || result.piece_id !== turn.id || result[turn.axis ? "flip" : "rotation"] !== turn.expectedTurn) throw new Error("방향 저장 결과가 화면과 일치하지 않습니다.");
        } finally { clearTimeout(timeout); }
      }
    } catch (_) {
      rotationQueue.length = 0;
      rotationSyncFailed = true;
      feedback(rotationFailureMessage, "error");
    } finally {
      rotationSyncing = false;
      updateControls();
      if (!rotationSyncFailed) feedback("방향을 저장했습니다. 조각을 원하는 빈칸으로 옮겨 주세요.");
    }
  }

  rotateButton.addEventListener("click", () => {
    const id = station[0];
    if (!puzzle || !id || lockedPieces.has(id) || submitting || solved || rotationSyncFailed) return;
    const expectedTurn = ((rotations.get(id) || 0) + 1) % 4;
    rotations.set(id, expectedTurn);
    rotationQueue.push({ id, expectedTurn, challengeId: puzzle.challenge_id, csrfToken: puzzle.csrf_token });
    selected = null;
    render();
    feedback("시계 방향으로 90도 돌렸습니다. 회전 내용을 저장하고 있습니다…");
    void syncRotations();
  });

  function flipPiece(axis) {
    const id = station[0];
    if (!isPhoto() || !id || lockedPieces.has(id) || submitting || solved || rotationSyncFailed) return;
    const expectedTurn = (flips.get(id) || 0) ^ (axis === "horizontal" ? 1 : 2);
    flips.set(id, expectedTurn);
    rotationQueue.push({ id, axis, expectedTurn, challengeId: puzzle.challenge_id, csrfToken: puzzle.csrf_token });
    selected = null;
    render();
    feedback(`${axis === "horizontal" ? "좌우" : "상하"}로 뒤집었습니다. 방향을 저장하고 있습니다…`);
    void syncRotations();
  }
  horizontalButton.addEventListener("click", () => flipPiece("horizontal"));
  verticalButton.addEventListener("click", () => flipPiece("vertical"));

  resetButton.addEventListener("click", async () => {
    if (!puzzle || submitting) return;
    if (rotationsPending()) { feedback("방향을 저장한 뒤 처음부터 다시 시작할 수 있습니다."); return; }
    if (solved) { load(); return; }
    submitting = true;
    selected = null;
    render();
    feedback("배치와 방향을 처음 상태로 되돌리고 있습니다…");
    try {
      const response = await fetch("/api/reset", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ challenge_id: puzzle.challenge_id, csrf_token: puzzle.csrf_token }) });
      const result = await response.json();
      if (!response.ok || result.status !== "reset") throw new Error(result.message || "처음 상태로 되돌리지 못했습니다.");
      board = initialBoard.slice();
      station = [null];
      tray = movablePieces().map((piece) => piece.id);
      for (const piece of puzzle.pieces) { rotations.set(piece.id, result.rotations?.[piece.id] || 0); flips.set(piece.id, result.flips?.[piece.id] || 0); }
      numberInput.value = "";
      rotationSyncFailed = false;
      boardElement.classList.remove("correct");
      submitButton.innerHTML = `${submitLabel()} <span aria-hidden="true">→</span>`;
      feedback(result.message || "모든 조각의 방향을 처음 상태로 되돌려 보관함에 놓았습니다.");
    } catch (error) {
      feedback(error.message || "서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.", "error");
    } finally { submitting = false; render(); }
  });

  submitButton.addEventListener("click", async () => {
    if (!puzzle || submitting || solved) return;
    if (rotationSyncFailed) { feedback(rotationFailureMessage, "error"); return; }
    if (rotationsPending()) { feedback("방향을 저장하고 있습니다. 잠시 뒤 확인해 주세요."); return; }
    if (station[0] || !board.every(Boolean)) { feedback(`빈칸이 남아 있습니다. ${stationName()}의 조각도 옮겨 9조각을 모두 놓아 주세요.`, "error"); return; }
    if (isPhoto() && !/^[0-9]+$/.test(numberInput.value.trim())) { feedback("완성된 그림 속 숫자를 입력해 주세요.", "error"); numberInput.focus(); return; }
    submitting = true;
    selected = null;
    render();
    feedback("배치를 확인하고 있습니다…");
    try {
      const response = await fetch("/api/submit", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ challenge_id: puzzle.challenge_id, csrf_token: puzzle.csrf_token, placements: board, ...(isPhoto() ? { number: numberInput.value.trim() } : {}) }) });
      const result = await response.json();
      if (result.status === "reset") {
        solved = true;
        rotationQueue.length = 0;
        feedback(result.message || "퍼즐의 정답이 맞지 않아 첫 단계로 돌아갑니다.", "error");
        if (embedded) window.parent.postMessage({ type: "human-check-reset" }, location.origin);
        else window.location.assign("/");
        return;
      }
      solved = response.ok && result.status === "correct";
      feedback(result.message || (solved ? "정답입니다! 퍼즐을 완성했습니다." : "아직 맞지 않습니다. 조각의 위치와 방향을 다시 확인해 보세요."), solved ? "success" : "error");
      if (solved) {
        boardElement.classList.add("correct"); submitButton.innerHTML = '퍼즐 완성 <span aria-hidden="true">✓</span>'; resetButton.textContent = "다시 맞추기";
        if (embedded) window.parent.postMessage({ type: "human-check-completed" }, location.origin);
        if (isPhoto() && result.reference?.atlas_url) {
          try {
            images.set("reference", await loadImage(result.reference.atlas_url));
            $("reference-preview").hidden = false;
            $("reference-caption").hidden = false;
            $("reference-caption").textContent = "완성한 사진입니다. 조각의 위치와 반전 방향, 숫자가 모두 맞았습니다.";
          } catch (_) { /* The assembled board remains the completed picture. */ }
        }
      }
    } catch (_) {
      feedback("서버에 연결하지 못했습니다. 잠시 후 다시 확인해 주세요.", "error");
    } finally { submitting = false; render(); }
  });

  numberInput.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); submitButton.click(); } });

  function loadImage(url) {
    return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error("이미지를 불러오지 못했습니다.")); image.src = url; });
  }

  function restoreLayoutFromHash() {
    // Preserve a participant's existing placements when updating a loaded demo.
    // Directions are always read from the server; this carries no answer data.
    const encoded = new URLSearchParams(window.location.hash.slice(1)).get("resume");
    if (!encoded) return false;
    try {
      const saved = JSON.parse(encoded);
      if (!Array.isArray(saved.board) || saved.board.length !== 9 || !Array.isArray(saved.tray) || saved.tray.length !== movablePieces().length || !Array.isArray(saved.station) || saved.station.length !== 1) return false;
      const slots = [...saved.board, ...saved.tray, ...saved.station];
      const ids = slots.filter((id) => id !== null);
      if (ids.length !== 9 || new Set(ids).size !== 9 || ids.some((id) => !images.has(id) || id === "reference")) return false;
      if ([...lockedSlots].some((index) => saved.board[index] !== initialBoard[index])) return false;
      if ([...saved.tray, ...saved.station].some((id) => lockedPieces.has(id))) return false;
      board = saved.board;
      tray = saved.tray;
      station = saved.station;
      return true;
    } catch (_) { return false; }
    finally { history.replaceState(null, "", window.location.pathname + window.location.search); }
  }

  async function load() {
    if (animationRequest !== null) cancelAnimationFrame(animationRequest);
    animationRequest = null;
    puzzle = null;
    board = Array(9).fill(null);
    tray = Array(9).fill(null);
    station = [null];
    selected = null;
    solved = false;
    rotationQueue.length = 0;
    rotationSyncFailed = false;
    images.clear();
    pieceLabels.clear();
    rotations.clear();
    flips.clear();
    lockedSlots.clear();
    lockedPieces.clear();
    initialBoard = Array(9).fill(null);
    numberInput.value = "";
    animationTime = 0;
    displayedFrame = -1;
    animationStart = null;
    boardElement.classList.remove("correct");
    $("puzzle").setAttribute("aria-busy", "true");
    submitButton.innerHTML = '배치 확인 <span aria-hidden="true">→</span>';
    resetButton.textContent = "처음부터";
    feedback("퍼즐 조각을 불러오고 있습니다…");
    render();
    try {
      const response = await fetch("/api/puzzle", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("퍼즐을 불러오지 못했습니다. 페이지를 새로고침해 주세요.");
      const data = await response.json();
      if (!Array.isArray(data.pieces) || data.pieces.length !== 9) throw new Error("퍼즐 데이터가 올바르지 않습니다.");
      const entries = [...(data.reference?.atlas_url ? [["reference", data.reference.atlas_url]] : []), ...data.pieces.map((piece) => [piece.id, piece.atlas_url])];
      await Promise.all(entries.map(async ([id, url]) => { images.set(id, await loadImage(url)); }));
      puzzle = data;
      configureFixedPieces();
      board = initialBoard.slice();
      let movableLabel = 0;
      for (const piece of puzzle.pieces) {
        if (!lockedPieces.has(piece.id)) pieceLabels.set(piece.id, ++movableLabel);
        rotations.set(piece.id, Number.isInteger(piece.rotation) ? piece.rotation : 0);
        flips.set(piece.id, Number.isInteger(piece.flip) ? piece.flip : 0);
      }
      tray = movablePieces().map((piece) => piece.id);
      const restored = restoreLayoutFromHash();
      referenceCanvas.width = referenceCanvas.height = puzzle.size;
      configureMode();
      $("puzzle").setAttribute("aria-busy", "false");
      render();
      feedback(restored ? "놓아 둔 조각을 그대로 복원했습니다. 방향 바꾸기 버튼으로 조각을 조정하세요." : isPhoto() ? (hasFixedPieces() ? `${lockedSlots.size}칸은 미리 맞춰 두었습니다. 남은 ${9 - lockedSlots.size}조각의 위치와 방향을 맞춘 뒤 그림 속 숫자를 입력하세요.` : "사진 9조각이 모두 뒤집혀 있습니다. 위치와 방향을 맞춘 뒤 그림 속 숫자를 입력하세요.") : "조각을 끌어 빈칸에 놓아 주세요. 클릭이나 터치로도 맞출 수 있습니다.");
      if (puzzle.frame_count > 1) animationRequest = requestAnimationFrame(animate);
    } catch (error) { feedback(error.message || "불러오기에 실패했습니다. 페이지를 새로고침해 주세요.", "error"); }
  }

  if (embedded) {
    const sendHeight = () => window.parent.postMessage({ type: "human-check-resize", height: Math.ceil(document.querySelector(".archive").getBoundingClientRect().height) + 12 }, location.origin);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(sendHeight).observe(document.querySelector(".archive"));
    window.addEventListener("load", sendHeight);
  }
  load();
})();
