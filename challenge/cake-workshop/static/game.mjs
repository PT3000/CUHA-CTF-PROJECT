import { addStirPoint, createStirState, getRecipe, REQUIRED_TURNS } from './stir.mjs';
import { CAKE, DECORATION_STEPS, FLAVORS, MAX_TOPPINGS, PIPING_ROWS, TOPPINGS, TOPPING_RADIUS, getToolZone, pipingPoint } from './decoration.mjs';
import { BOWL, HEIGHT, WIDTH, drawScene, loadToppingArt } from './scene.mjs';

const STAGES = ['ingredients', 'mix', 'bake', 'decorate', 'complete'];
const SCENE_LABELS = ['재료를 담는 볼', '반죽 볼과 거품기', '케이크를 굽는 오븐', '크림과 토핑을 올리는 케이크', '완성된 케이크'];
const MAX_STIR_POINTS = 240_000;
const TOPPING_INSET_RADIUS = 43;
const TOPPING_FOOTPRINTS = {
  berry: [16, 11],
  'berry-half': [13.5, 9],
  blueberry: [7.5, 6.5],
  cherry: [10, 7.5],
  raspberry: [9, 7.5],
  'golden-raspberry': [9, 7.5],
  blackberry: [9, 7.5],
  'sugar-star': [10, 8],
  'sugar-heart': [9.5, 7.5],
  chocolate: [11.5, 7],
  flower: [14, 9],
};
const PIPE_HOLD_MS = 90;
const DECORATION_HELP = {
  coat: '크림을 골라 시트를 바르고 원하면 가루를 뿌리세요.',
  pipe: '짤주머니를 누른 채 케이크 밑선을 천천히 따라가세요. 깍지가 머문 자리에 크림이 붙어요.',
  topping: '트레이에서 토핑을 집어 케이크 위에 올리세요. 같은 토핑도 여러 개 올릴 수 있어요.',
};

const get = id => document.getElementById(id);
const canvas = get('scene');
const scene = canvas.parentElement;
const steps = [...document.querySelectorAll('[data-step]')];
const decorationStepButtons = [...document.querySelectorAll('[data-decoration-step]')];
const powderButtons = [...document.querySelectorAll('[data-powder]')];
const decorationTools = get('decoration-tools');
const nextDecorationButton = get('next-decoration');
const ingredientInputs = [...document.querySelectorAll('[data-ingredient]')];
const ingredientStatus = get('ingredient-status');
const startMixButton = get('start-mix');
const bakeButton = get('bake');
const bakeRetryButton = get('bake-retry');
const bakeHelp = get('bake-help');
const initialBakeHelp = bakeHelp.textContent;
const submitButton = get('submit');
const clearButton = get('clear-decoration');
const mixStatus = get('mix-status');
const decorateStatus = get('decorate-status');
const turnsOutput = get('turns');
const stirProgress = get('stir-progress');
const formatTurns = new Intl.NumberFormat('ko-KR');

let stage = 'ingredients';
let ingredients = [];
let recipe = getRecipe(ingredients);
let baking = false;
let bakeFailed = false;
let submitting = false;
let frame = null;

let stirState = createStirState(recipe);
let stirPointer = null;
let stirPoints = [];
let whisk = null;

let decorationStep = 'coat';
let coating = null;
let powder = 'none';
let pipeFlavor = 'strawberry';
let toppingTool = 'berry';
let piping = [];
let decorationDrag = null;
let pipingTip = null;
let draggedTopping = null;
let toppings = [];

function paint() {
  if (frame !== null) return;
  frame = requestAnimationFrame(() => {
    frame = null;
    drawScene(canvas, {
      stage, ingredients, recipe, baking, bakeFailed, whisk,
      decorationStep, coating, powder, piping, toppings, pipingTip, draggedTopping,
      activeTool: selectedTool(),
      flour: stage === 'mix',
      turns: stirState.turns,
      working: stirPointer !== null,
    });
  });
}

function setStatus(element, message) {
  element.hidden = !message;
  element.textContent = message;
}

function setStage(next) {
  stage = next;
  const index = STAGES.indexOf(next);
  scene.dataset.stage = next;
  scene.classList.toggle('ready', next === 'mix');
  canvas.setAttribute('aria-label', SCENE_LABELS[index]);
  for (const name of STAGES) get(`${name}-panel`).hidden = name !== next;
  steps.forEach((step, stepIndex) => {
    step.classList.toggle('done', stepIndex < index);
    if (stepIndex === index) step.setAttribute('aria-current', 'step');
    else step.removeAttribute('aria-current');
  });
  get(`${next}-title`).focus({ preventScroll: true });
  paint();
}

function showTurns() {
  turnsOutput.value = formatTurns.format(stirState.turns);
  stirProgress.value = stirState.turns;
}

function resetStir() {
  stirState = createStirState(recipe);
  stirPoints = [];
  whisk = null;
  showTurns();
}

function updateIngredients() {
  ingredients = ingredientInputs.filter(input => input.checked).map(input => input.dataset.ingredient);
  recipe = getRecipe(ingredients);
  startMixButton.disabled = !recipe.canMix;
  setStatus(ingredientStatus, recipe.canMix ? '' : '박력분, 계란, 설탕이 있어야 반죽할 수 있어요.');
  paint();
}

function returnToIngredients() {
  endStir('');
  resetStir();
  setStatus(mixStatus, '');
  bakeFailed = false;
  bakeButton.hidden = false;
  bakeButton.disabled = false;
  bakeRetryButton.hidden = true;
  bakeHelp.textContent = initialBakeHelp;
  setStage('ingredients');
}

function scenePoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * WIDTH / bounds.width,
    y: (event.clientY - bounds.top) * HEIGHT / bounds.height,
  };
}

function boundedInteger(value, limit) {
  return Math.min(limit, Math.max(-limit, Math.round(value)));
}

function bowlPoint(point) {
  return [
    boundedInteger((point.x - BOWL.x) * 1000 / BOWL.radius, 1000),
    boundedInteger((point.y - BOWL.y) * 1000 / BOWL.radius, 1000),
  ];
}

function releasePointer(pointerId) {
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}

function releaseWhisk() {
  const pointerId = stirPointer;
  stirPointer = null;
  whisk = null;
  scene.classList.remove('dragging');
  if (pointerId !== null) releasePointer(pointerId);
}

function endStir(message) {
  if (stirPointer === null) return;
  releaseWhisk();
  resetStir();
  setStatus(mixStatus, message);
  paint();
}

function sampleStir(point) {
  const [x, y] = bowlPoint(point);
  const radius = Math.hypot(x, y);
  whisk = {
    x: BOWL.x + x * BOWL.radius / 1000,
    y: BOWL.y + y * BOWL.radius / 1000,
    inRange: radius >= recipe.minRadius && radius <= recipe.maxRadius,
  };
  const lastPoint = stirPoints.at(-1);
  if (lastPoint?.[0] === x && lastPoint[1] === y) return;
  if (stirPoints.length === MAX_STIR_POINTS) {
    endStir('반죽 동작을 너무 많이 기록했어요. 볼 안에서 원을 그리며 다시 시작해 주세요.');
    return;
  }

  stirPoints.push([x, y]);
  const oldTurns = stirState.turns;
  addStirPoint(stirState, x, y);
  if (oldTurns === stirState.turns) return;
  showTurns();
  if (stirState.turns === REQUIRED_TURNS) {
    releaseWhisk();
    setStage('bake');
  } else if (stirState.turns % 250 === 0) {
    setStatus(mixStatus, `${formatTurns.format(stirState.turns)}바퀴 완료. 계속 저어 주세요.`);
  }
}

function startStir(event) {
  if (stirPointer !== null) return;
  const point = scenePoint(event);
  if (Math.hypot(point.x - BOWL.x, point.y - BOWL.y) > BOWL.radius * 1.25) return;
  event.preventDefault();
  if (stirPoints.length) resetStir();
  canvas.setPointerCapture(event.pointerId);
  stirPointer = event.pointerId;
  scene.classList.add('dragging');
  setStatus(mixStatus, '');
  sampleStir(point);
  paint();
}

function cakePoint(point) {
  const dx = (point.x - CAKE.x) * 50 / CAKE.radius;
  const dy = (point.y - CAKE.y) * 50 / CAKE.radiusY;
  const radius = Math.hypot(dx, dy);
  if (radius > TOPPING_RADIUS) return null;
  const inset = Math.max(1, radius / TOPPING_INSET_RADIUS);
  return { x: Math.round(50 + dx / inset), y: Math.round(50 + dy / inset) };
}

function toolAt(point) {
  for (const [index, tool] of DECORATION_STEPS[decorationStep].entries()) {
    const zone = getToolZone(index, decorationStep);
    if (point.x >= zone.x && point.x <= zone.x + zone.width &&
        point.y >= zone.y && point.y <= zone.y + zone.height) return tool;
  }
  return null;
}

function selectedTool() {
  if (decorationStep === 'coat') return coating;
  return decorationStep === 'pipe' ? pipeFlavor : toppingTool;
}

function selectTool(tool) {
  if (decorationStep === 'coat') coating = tool;
  else if (decorationStep === 'pipe') pipeFlavor = tool;
  else toppingTool = tool;
  setStatus(decorateStatus, '');
  updateDecoration();
  paint();
}

function canOpenDecoration(step) {
  return step === 'coat' || Boolean(coating && (step === 'pipe' || piping.length));
}

function updateDecoration() {
  const coatingStep = decorationStep === 'coat';
  const pipingStep = decorationStep === 'pipe';
  const toppingStep = decorationStep === 'topping';
  get('powder-controls').hidden = !coatingStep;
  nextDecorationButton.hidden = toppingStep;
  nextDecorationButton.textContent = coatingStep ? '짤주머니 단계' : '토핑 단계';
  nextDecorationButton.disabled = submitting || !canOpenDecoration(coatingStep ? 'pipe' : 'topping');
  submitButton.hidden = !toppingStep;
  submitButton.disabled = submitting || !coating || !piping.length || !toppings.length;

  for (const button of decorationStepButtons) {
    const step = button.dataset.decorationStep;
    button.disabled = submitting || !canOpenDecoration(step);
    if (step === decorationStep) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
  for (const button of decorationTools.children) {
    button.disabled = submitting;
    button.setAttribute('aria-pressed', String(button.dataset.tool === selectedTool()));
  }
  for (const button of powderButtons) button.setAttribute('aria-pressed', String(button.dataset.powder === powder));
  clearButton.disabled = submitting || !(coatingStep ? coating || powder !== 'none' : pipingStep ? piping.length : toppings.length);
  clearButton.textContent = coatingStep ? '크림·가루 지우기' : pipingStep ? '짤주 장식 지우기' : '토핑 지우기';
}

function setDecorationStep(step) {
  if (submitting || !canOpenDecoration(step)) return;
  endDecoration();
  decorationStep = step;
  get('decoration-help').textContent = DECORATION_HELP[step];
  decorationTools.replaceChildren();
  for (const tool of DECORATION_STEPS[step]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tool';
    button.dataset.tool = tool;
    button.textContent = step === 'topping' ? TOPPINGS[tool] : FLAVORS[tool].name;
    button.addEventListener('click', () => selectTool(tool));
    decorationTools.append(button);
  }
  setStatus(decorateStatus, '');
  updateDecoration();
  paint();
}

function pipeAt(point, flavor) {
  const row = 'bottom';
  let nearestSlot = -1;
  let nearestDistance = 24;
  for (let slot = 0; slot < PIPING_ROWS[row]; slot += 1) {
    const target = pipingPoint(row, slot);
    const distance = Math.hypot(point.x - target.x, point.y - target.y);
    if (distance < nearestDistance) {
      nearestSlot = slot;
      nearestDistance = distance;
    }
  }
  const drag = decorationDrag;
  if (drag.slot !== nearestSlot) {
    clearTimeout(drag.pipingTimer);
    drag.slot = nearestSlot;
    if (nearestSlot >= 0) {
      drag.pipingTimer = setTimeout(() => {
        if (decorationDrag !== drag || drag.slot !== nearestSlot) return;
        const existing = piping.find(piece => piece.row === row && piece.slot === nearestSlot);
        if (existing) existing.flavor = flavor;
        else piping.push({ flavor, row, slot: nearestSlot });
        updateDecoration();
        paint();
      }, PIPE_HOLD_MS);
    }
  }
  return nearestSlot >= 0 ? { ...pipingPoint(row, nearestSlot), squeezing: true } : point;
}

function placeTopping(tool, point) {
  if (toppings.length >= MAX_TOPPINGS) return false;
  const [width, depth] = TOPPING_FOOTPRINTS[tool];
  const positionOccupied = toppings.some(topping => {
    const [otherWidth, otherDepth] = TOPPING_FOOTPRINTS[topping.id];
    const dx = (topping.x - point.x) * CAKE.radius / 50;
    const dy = (topping.y - point.y) * CAKE.radiusY / 50;
    return Math.hypot(dx / (width + otherWidth), dy / (depth + otherDepth)) < 1;
  });
  if (positionOccupied) return false;
  toppings.push({ id: tool, ...point });
  return true;
}

function startDecoration(event) {
  if (submitting || decorationDrag) return;
  const point = scenePoint(event);
  const trayTool = toolAt(point);
  if (trayTool) selectTool(trayTool);
  if (decorationStep === 'coat') return;
  if (decorationStep === 'topping' && !trayTool && !cakePoint(point)) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  decorationDrag = { pointerId: event.pointerId, tool: selectedTool(), slot: -1, pipingTimer: null };
  scene.classList.add('dragging');
  setStatus(decorateStatus, '');
  moveDecoration(point);
}

function moveDecoration(point) {
  if (decorationStep === 'pipe') {
    pipingTip = pipeAt(point, decorationDrag.tool);
  } else {
    draggedTopping = { id: decorationDrag.tool, ...point, contact: cakePoint(point) };
  }
  paint();
}

function endDecoration(point = null) {
  if (!decorationDrag) return;
  const { pointerId, tool } = decorationDrag;
  clearTimeout(decorationDrag.pipingTimer);
  if (point && decorationStep === 'topping') {
    const position = cakePoint(point);
    if (position && !placeTopping(tool, position)) {
      setStatus(decorateStatus, '빈 자리에 올리거나 토핑을 지운 뒤 다시 올려 주세요.');
    }
  }
  decorationDrag = null;
  pipingTip = null;
  draggedTopping = null;
  scene.classList.remove('dragging');
  releasePointer(pointerId);
  updateDecoration();
  paint();
}

function pointerEnded(event) {
  if (event.pointerId === stirPointer) endStir('거품기를 놓았어요. 0회부터 다시 시작합니다.');
  if (event.pointerId === decorationDrag?.pointerId) {
    endDecoration(event.type === 'pointerup' ? scenePoint(event) : null);
  }
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  if (stage === 'mix') startStir(event);
  if (stage === 'decorate') startDecoration(event);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) {
    pointerEnded(event);
    return;
  }
  if (event.pointerId === stirPointer) {
    sampleStir(scenePoint(event));
    paint();
  } else if (event.pointerId === decorationDrag?.pointerId) {
    moveDecoration(scenePoint(event));
  }
});

for (const eventName of ['pointerup', 'pointercancel']) {
  window.addEventListener(eventName, pointerEnded);
}

canvas.addEventListener('lostpointercapture', event => {
  const pointerId = event.pointerId;
  if (pointerId !== stirPointer && pointerId !== decorationDrag?.pointerId) return;
  if (canvas.hasPointerCapture(pointerId)) return;
  if (event.buttons & 1) canvas.setPointerCapture(pointerId);
  else pointerEnded(event);
});

window.addEventListener('blur', () => {
  endStir('거품기를 놓았어요. 0회부터 다시 시작합니다.');
  endDecoration();
});

for (const input of ingredientInputs) input.addEventListener('change', updateIngredients);

startMixButton.addEventListener('click', () => {
  if (stage !== 'ingredients' || !recipe.canMix) return;
  resetStir();
  const guide = recipe.stiff
    ? '반죽이 뻑뻑해요. 볼 바깥쪽에 표시된 띠를 따라 큰 원을 그리세요.'
    : '반죽이 부드러워요. 볼 안에서는 작은 원이나 큰 원을 그려도 돼요.';
  get('mix-help').textContent = `${guide} 거품기를 누른 채 1,000바퀴 저어 주세요. 중간에 놓으면 0회부터 다시 시작합니다.`;
  setStage('mix');
});

get('change-ingredients').addEventListener('click', returnToIngredients);
bakeRetryButton.addEventListener('click', returnToIngredients);

bakeButton.addEventListener('click', () => {
  if (stage !== 'bake' || baking || bakeFailed) return;
  baking = true;
  bakeButton.disabled = true;
  bakeHelp.textContent = '오븐에서 시트를 굽고 있어요.';
  paint();
  setTimeout(() => {
    baking = false;
    if (recipe.canBake) {
      setStage('decorate');
      return;
    }
    bakeFailed = true;
    bakeHelp.textContent = '반죽이 케이크 시트로 구워지지 않았어요. 우유와 버터를 모두 넣고 다시 반죽해 주세요.';
    bakeButton.hidden = true;
    bakeRetryButton.hidden = false;
    bakeRetryButton.focus({ preventScroll: true });
    paint();
  }, 1200);
});

for (const button of decorationStepButtons) {
  button.addEventListener('click', () => setDecorationStep(button.dataset.decorationStep));
}

for (const button of powderButtons) {
  button.addEventListener('click', () => {
    powder = button.dataset.powder;
    updateDecoration();
    paint();
  });
}

nextDecorationButton.addEventListener('click', () => {
  setDecorationStep(decorationStep === 'coat' ? 'pipe' : 'topping');
});

clearButton.addEventListener('click', () => {
  endDecoration();
  if (decorationStep === 'coat') {
    coating = null;
    powder = 'none';
  } else if (decorationStep === 'pipe') piping = [];
  else toppings = [];
  setStatus(decorateStatus, '');
  updateDecoration();
  paint();
});

submitButton.addEventListener('click', async () => {
  if (submitButton.disabled || stage !== 'decorate') return;
  submitting = true;
  endDecoration();
  updateDecoration();
  setStatus(decorateStatus, '케이크를 확인하고 있어요.');
  const submission = {
    ingredients,
    points: stirPoints,
    decoration: { coating, powder, piping, toppings },
  };

  try {
    const response = await fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(submission),
    });
    const result = await response.json();
    if (response.ok && typeof result.flag === 'string') {
      get('flag').textContent = result.flag;
      setStage('complete');
    } else {
      setStatus(decorateStatus, result.error || '케이크를 다시 제출해 주세요.');
    }
  } catch {
    setStatus(decorateStatus, '제출에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  } finally {
    submitting = false;
    updateDecoration();
  }
});

get('restart').addEventListener('click', () => {
  coating = null;
  powder = 'none';
  pipeFlavor = 'strawberry';
  toppingTool = 'berry';
  piping = [];
  toppings = [];
  setDecorationStep('coat');
  for (const input of ingredientInputs) input.checked = false;
  updateIngredients();
  get('flag').textContent = '';
  returnToIngredients();
});

updateIngredients();
setDecorationStep('coat');
loadToppingArt().then(paint);

// 콘솔에서 `for (let i = 0; i < 1000; i++) whiskTurn();`를 실행해보세요.
window.whiskTurn = function whiskTurn() {
  if (stage !== 'mix' || stirPointer !== null || !recipe.canMix) return stirState.turns;

  const segments = 12;
  const radius = (recipe.minRadius + recipe.maxRadius) / 2000 * BOWL.radius;
  for (let segment = 0; segment <= segments && stage === 'mix'; segment += 1) {
    const angle = segment * 2 * Math.PI / segments;
    sampleStir({
      x: BOWL.x + radius * Math.cos(angle),
      y: BOWL.y + radius * Math.sin(angle),
    });
  }
  paint();
  return stirState.turns;
};
