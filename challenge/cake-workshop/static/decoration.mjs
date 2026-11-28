export const FLAVORS = {
  vanilla: { name: '생크림', light: '#fffaf0', fill: '#ffe8ca', shade: '#eebd9e', edge: '#985452' },
  strawberry: { name: '딸기', light: '#ffe1ed', fill: '#ff9cb9', shade: '#e66b91', edge: '#a53e65' },
  cocoa: { name: '초코', light: '#e6b29b', fill: '#b9755c', shade: '#8e4e41', edge: '#603037' },
  berry: { name: '블루베리', light: '#eee3ff', fill: '#c9a9ed', shade: '#996bca', edge: '#694b95' },
};

export const TOPPINGS = {
  berry: '통딸기',
  'berry-half': '딸기 반쪽',
  blueberry: '블루베리',
  cherry: '체리',
  raspberry: '산딸기',
  'golden-raspberry': '노랑 산딸기',
  blackberry: '블랙베리',
  'sugar-star': '별 장식',
  'sugar-heart': '하트 장식',
  chocolate: '초콜릿 조각',
  flower: '생크림 꽃',
};

export const POWDERS = {
  none: null,
  strawberry: '#d85b79',
  cocoa: '#844839',
  matcha: '#719549',
};

export const DECORATION_STEPS = {
  coat: Object.keys(FLAVORS),
  pipe: Object.keys(FLAVORS),
  topping: ['berry', 'blueberry', 'cherry', 'chocolate', 'flower'],
};

export const CAKE = { x: 294, y: 315, radius: 169, radiusY: 85, depth: 65 };
export const PIPING_ROWS = { top: 18, bottom: 24 };
export const MAX_TOPPINGS = 24;
export const TOPPING_RADIUS = 48;

// Sample the same front ellipse that draws the cake's lower edge. Equal
// distances along it keep the shells evenly spaced as it turns at the sides.
function makeBottomPipingPoints() {
  const samples = [];
  let length = 0;
  for (let index = 0; index <= 180; index += 1) {
    const angle = Math.PI * (1 - index / 180);
    const x = CAKE.x + CAKE.radius * Math.cos(angle);
    const y = CAKE.y + CAKE.depth + CAKE.radiusY * Math.sin(angle);
    const previous = samples.at(-1);
    if (previous) length += Math.hypot(x - previous.x, y - previous.y);
    samples.push({ x, y, length });
  }
  return Array.from({ length: PIPING_ROWS.bottom }, (_, slot) => {
    const distance = length * (slot + 0.5) / PIPING_ROWS.bottom;
    const nextIndex = samples.findIndex(sample => sample.length >= distance);
    const first = samples[nextIndex - 1];
    const next = samples[nextIndex];
    const blend = (distance - first.length) / (next.length - first.length);
    return {
      x: first.x + (next.x - first.x) * blend,
      y: first.y + (next.y - first.y) * blend - 2,
    };
  });
}

const bottomPipingPoints = makeBottomPipingPoints();

function hasId(catalog, id) {
  return typeof id === 'string' && Object.hasOwn(catalog, id);
}

function validPipingSlot(row, slot) {
  return hasId(PIPING_ROWS, row) && Number.isInteger(slot) && slot >= 0 && slot < PIPING_ROWS[row];
}

export function getToolZone(index, step) {
  if (!Number.isInteger(index) || index < 0 || index >= (DECORATION_STEPS[step]?.length ?? 0)) return null;
  if (step === 'pipe') return { x: 300 + index * 96, y: 123, width: 86, height: 96 };
  const width = 88;
  const height = 76;
  const centerX = 541 + (index % 2) * 96;
  const centerY = 244 + Math.floor(index / 2) * 91;
  return { x: centerX - width / 2, y: centerY - height / 2, width, height };
}

export function pipingPoint(row, slot) {
  if (!validPipingSlot(row, slot)) return null;

  if (row === 'top') {
    const angle = -Math.PI / 2 + slot * 2 * Math.PI / PIPING_ROWS.top;
    return { x: CAKE.x + 142 * Math.cos(angle), y: CAKE.y + 70 * Math.sin(angle) };
  }

  return bottomPipingPoints[slot];
}

function validTopping(topping) {
  if (!hasId(TOPPINGS, topping?.id)) return false;
  const { x, y } = topping;
  return Number.isInteger(x) && Number.isInteger(y)
    && x >= 0 && x <= 100 && y >= 0 && y <= 100
    && (x - 50) ** 2 + (y - 50) ** 2 <= TOPPING_RADIUS ** 2;
}

export function validDecoration(decoration) {
  const { coating, powder, piping, toppings } = decoration ?? {};
  if (!hasId(FLAVORS, coating) || !hasId(POWDERS, powder)) return false;
  if (!Array.isArray(piping) || piping.length === 0 || piping.length > PIPING_ROWS.top + PIPING_ROWS.bottom) return false;
  if (!Array.isArray(toppings) || toppings.length === 0 || toppings.length > MAX_TOPPINGS) return false;

  const filledSlots = new Set();
  for (const piece of piping) {
    if (!hasId(FLAVORS, piece?.flavor) || !validPipingSlot(piece.row, piece.slot)) return false;
    const slotKey = `${piece.row}:${piece.slot}`;
    if (filledSlots.has(slotKey)) return false;
    filledSlots.add(slotKey);
  }

  for (const topping of toppings) {
    if (!validTopping(topping)) return false;
  }
  return true;
}
