export const REQUIRED_TURNS = 1000;
export const MIN_STIR_RADIUS = 150;
export const MAX_STIR_RADIUS = 1020;

const MIN_STIFF_RADIUS = 580;
const INGREDIENT_IDS = new Set(['cake-flour', 'egg', 'sugar', 'butter', 'milk', 'bread-flour']);
const FULL_TURN = 2 * Math.PI;
const MAX_ANGLE_STEP = (2 * Math.PI) / 3;
const ANGLE_TOLERANCE = 1e-8;

export function getRecipe(ingredients) {
  const isArray = Array.isArray(ingredients);
  const selected = new Set(isArray ? ingredients : []);
  const valid = isArray && selected.size === ingredients.length &&
    [...selected].every((ingredient) => INGREDIENT_IDS.has(ingredient));
  const canMix = valid && selected.has('cake-flour') && selected.has('egg') && selected.has('sugar');
  const hasDairy = selected.has('butter') && selected.has('milk');
  const stiff = !hasDairy || selected.has('bread-flour');

  return {
    canMix,
    canBake: canMix && hasDairy,
    stiff,
    minRadius: stiff ? MIN_STIFF_RADIUS : MIN_STIR_RADIUS,
    maxRadius: MAX_STIR_RADIUS,
  };
}

export function createStirState(recipe) {
  return {
    turns: 0,
    previousAngle: null,
    progress: 0,
    canMix: recipe?.canMix ?? true,
    minRadius: recipe?.minRadius ?? MIN_STIR_RADIUS,
    maxRadius: recipe?.maxRadius ?? MAX_STIR_RADIUS,
  };
}

export function addStirPoint(state, x, y) {
  if (!state.canMix || state.turns === REQUIRED_TURNS) return state.turns;

  const radius = Math.hypot(x, y);
  if (radius < state.minRadius || radius > state.maxRadius) {
    state.previousAngle = null;
    state.progress = 0;
    return state.turns;
  }

  const angle = Math.atan2(y, x);
  const previousAngle = state.previousAngle;
  state.previousAngle = angle;
  if (previousAngle === null) return state.turns;

  let step = angle - previousAngle;
  if (step > Math.PI) step -= FULL_TURN;
  if (step < -Math.PI) step += FULL_TURN;

  if (Math.abs(step) > MAX_ANGLE_STEP) {
    state.progress = 0;
    return state.turns;
  }

  state.progress += step;
  const travel = Math.abs(state.progress);
  if (travel >= FULL_TURN - ANGLE_TOLERANCE) {
    state.turns += 1;
    state.progress = Math.sign(state.progress) * Math.max(0, travel - FULL_TURN);
  }
  return state.turns;
}

export function countStirTurns(points, recipe) {
  const state = createStirState(recipe);
  for (const [x, y] of points) {
    addStirPoint(state, x, y);
    if (state.turns === REQUIRED_TURNS) break;
  }
  return state.turns;
}
