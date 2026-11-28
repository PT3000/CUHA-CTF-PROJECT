import { CAKE, DECORATION_STEPS, FLAVORS, getToolZone, PIPING_ROWS, pipingPoint, POWDERS, TOPPINGS } from './decoration.mjs';

export { CAKE };
export const WIDTH = 700;
export const HEIGHT = 520;
export const BOWL = { x: 350, y: 308, radius: 155 };

const INK = '#602e33';
const RED = '#b53040';
const CREAM = '#fff1cc';
const TAU = Math.PI * 2;
const SPONGE = { light: '#fff1be', shade: '#eab474' };
const CREAM_COLORS = {
  ...FLAVORS,
  strawberry: { light: '#fff0f5', fill: '#f8b5ce', shade: '#df8eae', edge: '#ba7290' },
};

function ellipse(ctx, x, y, rx, ry, fill, outline) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function roundedBox(ctx, x, y, width, height, radius, fill, outline) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function linear(ctx, x1, y1, x2, y2, first, last) {
  const gradient = ctx.createLinearGradient(x1, y1, x2, y2);
  gradient.addColorStop(0, first);
  gradient.addColorStop(1, last);
  return gradient;
}

function softShadow(ctx, x, y, rx, ry) {
  ellipse(ctx, x, y, rx, ry, 'rgba(93, 40, 52, .13)');
  ellipse(ctx, x, y - 2, rx * 0.86, ry * 0.72, 'rgba(93, 40, 52, .11)');
}

function drawBowl(ctx, view) {
  const { x, y, radius } = BOWL;
  softShadow(ctx, x, y + 163, 151, 21);

  ctx.beginPath();
  ctx.moveTo(x - radius, y);
  ctx.bezierCurveTo(x - 153, y + 107, x - 91, y + 171, x, y + 170);
  ctx.bezierCurveTo(x + 92, y + 171, x + 153, y + 107, x + radius, y);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, x - radius, y, x + radius, y + 120, '#f79894', RED);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x - 119, y + 80);
  ctx.quadraticCurveTo(x - 99, y + 128, x - 52, y + 139);
  ctx.strokeStyle = '#ffc1b3';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.lineWidth = 3;

  ellipse(ctx, x, y, radius, radius, '#ffb0a7', INK);
  ellipse(ctx, x, y, radius - 12, radius - 12, linear(ctx, x - 75, y - 80, x + 89, y + 81, '#bc4f58', '#f58f89'), '#94434b');
  if (view.stage === 'ingredients') {
    ctx.beginPath();
    ctx.ellipse(x - 2, y + 6, 113, 113, 0, Math.PI * 0.82, Math.PI * 1.43);
    ctx.strokeStyle = '#feaba3';
    ctx.stroke();
    drawIngredients(ctx, x, y, view.ingredients ?? []);
    return;
  }

  const stiff = view.recipe?.stiff;
  const batter = linear(ctx, x - 35, y - 87, x + 60, y + 109, stiff ? '#f9dda2' : '#fff2bd', stiff ? '#d69555' : '#e8aa66');
  ellipse(ctx, x, y, radius - 15, radius - 15, batter, '#bd7b50');
  drawBatterSwirls(ctx, x, y, view.turns);
  drawStirGuide(ctx, x, y, radius, view.recipe);
}

function drawStirGuide(ctx, x, y, bowlRadius, recipe) {
  if (!recipe) return;
  const inner = bowlRadius * recipe.minRadius / 1000;
  const outer = bowlRadius * recipe.maxRadius / 1000;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, TAU);
  ctx.moveTo(x + inner, y);
  ctx.arc(x, y, inner, 0, TAU);
  ctx.fillStyle = recipe.stiff ? 'rgba(255, 247, 202, .48)' : 'rgba(255, 247, 202, .2)';
  ctx.fill('evenodd');
  ctx.setLineDash([7, 10]);
  ctx.lineWidth = recipe.stiff ? 2.5 : 2;
  ctx.strokeStyle = recipe.stiff ? '#91493f' : '#99634a';
  ctx.stroke();
  ctx.restore();
}

function drawPowder(ctx, x, y, width, tint, edge) {
  ctx.beginPath();
  ctx.moveTo(x - width, y + 8);
  ctx.bezierCurveTo(x - width, y - 2, x - width * 0.83, y - 18, x - width * 0.5, y - 20);
  ctx.bezierCurveTo(x - width * 0.14, y - 36, x + width * 0.27, y - 31, x + width * 0.53, y - 16);
  ctx.bezierCurveTo(x + width * 0.85, y - 12, x + width, y - 2, x + width, y + 8);
  ctx.quadraticCurveTo(x, y + 36, x - width, y + 8);
  ctx.fillStyle = tint;
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.stroke();
  for (const [dx, dy] of [[-0.55, 3], [-0.3, -10], [-0.08, 12], [0.14, -5], [0.36, 6], [0.66, 4]]) {
    ellipse(ctx, x + dx * width, y + dy, 1.8, 1.3, edge);
  }
}

function drawIngredients(ctx, x, y, ingredients) {
  ctx.save();
  ctx.lineWidth = 2.4;
  if (ingredients.includes('milk')) {
    ellipse(ctx, x + 2, y + 27, 99, 58, '#fff1dc', '#d9ad99');
    ellipse(ctx, x - 48, y + 48, 19, 4, '#fffbf2');
    ellipse(ctx, x + 37, y + 60, 22, 4, '#fffbf2');
  }
  if (ingredients.includes('bread-flour')) drawPowder(ctx, x - 68, y + 8, 43, '#e8c493', '#c59a73');
  if (ingredients.includes('cake-flour')) drawPowder(ctx, x - 34, y - 39, 49, '#fff3d5', '#e6c5a6');
  if (ingredients.includes('sugar')) drawPowder(ctx, x + 64, y - 25, 41, '#fff8ed', '#e0b6a3');
  if (ingredients.includes('egg')) {
    const eggX = x - 5;
    const eggY = y + 16;
    ctx.beginPath();
    ctx.moveTo(eggX - 38, eggY + 7);
    ctx.bezierCurveTo(eggX - 48, eggY - 6, eggX - 22, eggY - 32, eggX + 1, eggY - 23);
    ctx.bezierCurveTo(eggX + 34, eggY - 32, eggX + 45, eggY + 1, eggX + 35, eggY + 14);
    ctx.bezierCurveTo(eggX + 14, eggY + 37, eggX - 48, eggY + 29, eggX - 38, eggY + 7);
    ctx.fillStyle = '#ffefce';
    ctx.fill();
    ctx.strokeStyle = '#e7ba94';
    ctx.stroke();
    ellipse(ctx, eggX + 1, eggY + 1, 20, 17, '#f7ac48', '#d98436');
    ellipse(ctx, eggX - 5, eggY - 6, 7, 3.5, '#ffd983');
  }
  if (ingredients.includes('butter')) {
    ctx.translate(x + 57, y + 44);
    ctx.rotate(-0.22);
    roundedBox(ctx, -28, -10, 51, 33, 7, '#e8b26b', '#c79766');
    roundedBox(ctx, -28, -18, 51, 28, 7, '#ffe6a4', '#d6a273');
    roundedBox(ctx, -19, -12, 27, 4, 2, '#fff2c8');
  }
  ctx.restore();
}

function drawBatterSwirls(ctx, x, y, turns) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((turns % 24) * Math.PI / 12);
  ctx.globalAlpha = 0.67;
  ctx.strokeStyle = '#fff8d6';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(-75, 19);
  ctx.bezierCurveTo(-102, -57, 41, -105, 71, -18);
  ctx.bezierCurveTo(101, 66, -63, 92, -53, 17);
  ctx.bezierCurveTo(-46, -30, 39, -43, 38, 2);
  ctx.bezierCurveTo(36, 29, -18, 42, -16, 12);
  ctx.stroke();

  ctx.strokeStyle = '#cd8d5f';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(14, -44);
  ctx.bezierCurveTo(42, -47, 61, -37, 61, -11);
  ctx.moveTo(-59, 46);
  ctx.quadraticCurveTo(-48, 62, -24, 65);
  ctx.stroke();
  ctx.restore();
}

function drawWhisk(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 3.5;

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-21, -16, 7, -47, 45, -42);
  ctx.bezierCurveTo(49, -14, 15, 16, 0, 0);
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-9, -14, 13, -39, 45, -42);
  ctx.bezierCurveTo(39, -20, 8, 7, 0, 0);
  ctx.moveTo(-2, 1);
  ctx.lineTo(45, -41);
  ctx.strokeStyle = '#5e4f5e';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(43, -40);
  ctx.lineTo(94, -96);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 22;
  ctx.stroke();
  ctx.strokeStyle = RED;
  ctx.lineWidth = 16;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(47, -47);
  ctx.lineTo(88, -92);
  ctx.strokeStyle = '#ff9d9c';
  ctx.lineWidth = 5;
  ctx.stroke();
  ellipse(ctx, 95, -96, 3.2, 3.2, '#fce197');
  ctx.restore();
}

function drawOven(ctx, baking, failed) {
  softShadow(ctx, 350, 429, 184, 20);
  roundedBox(ctx, 190, 375, 55, 46, 13, '#86444a', INK);
  roundedBox(ctx, 455, 375, 55, 46, 13, '#86444a', INK);
  roundedBox(ctx, 160, 161, 380, 242, 31, linear(ctx, 160, 161, 538, 400, '#eb7983', '#bc4452'), INK);
  roundedBox(ctx, 171, 172, 358, 73, 24, '#ffc9bf', INK);

  roundedBox(ctx, 192, 189, 111, 38, 9, '#573338', INK);
  roundedBox(ctx, 202, 199, 59, 6, 3, baking ? '#ffe387' : '#ae6260');
  roundedBox(ctx, 202, 211, 40, 5, 2, baking ? '#ffd096' : '#ae6260');
  ellipse(ctx, 283, 209, 6, 6, baking ? '#f88648' : '#926066');
  for (const [index, x] of [374, 428, 482].entries()) {
    ellipse(ctx, x, 209, 17, 17, index === 0 && baking ? '#f5d487' : '#fff0d2', INK);
    ctx.beginPath();
    ctx.moveTo(x, 202);
    ctx.lineTo(x + 5, 194);
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  roundedBox(ctx, 185, 244, 330, 141, 20, '#713d46', INK);
  roundedBox(ctx, 200, 258, 300, 109, 12, linear(ctx, 236, 266, 453, 363, baking ? '#d68258' : '#654650', baking ? '#fbba68' : '#432b36'), INK);
  ctx.beginPath();
  ctx.moveTo(220, 274);
  ctx.lineTo(263, 274);
  ctx.moveTo(221, 281);
  ctx.lineTo(246, 281);
  ctx.strokeStyle = '#f8e6d1a8';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(285, 336);
  if (failed) {
    ctx.bezierCurveTo(322, 318, 328, 338, 350, 338);
    ctx.bezierCurveTo(381, 338, 382, 320, 413, 336);
  } else {
    ctx.quadraticCurveTo(348, baking ? 288 : 320, 413, 336);
  }
  ctx.lineTo(404, 352);
  ctx.lineTo(295, 352);
  ctx.closePath();
  ctx.fillStyle = failed ? '#91605a' : (baking ? '#ffcb82' : '#a77368');
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.stroke();
  roundedBox(ctx, 272, 340, 156, 12, 6, '#8a5d54', INK);
  roundedBox(ctx, 277, 260, 146, 17, 8, '#f9b2a9', INK);
}

function cakeTopGradient(ctx, frosting) {
  const { x, y, radiusY } = CAKE;
  const finish = frosting ?? SPONGE;
  return linear(ctx, x - 46, y - radiusY, x + 38, y + radiusY, finish.light, frosting?.fill ?? finish.shade);
}

function drawCake(ctx, coating, powder) {
  const { x, y, radius, radiusY, depth } = CAKE;
  const frosting = CREAM_COLORS[coating];
  const plateY = y + 106;
  softShadow(ctx, x, plateY + 64, 197, 20);
  ellipse(ctx, x, plateY + 10, 198, 62, '#dd8f91', INK);
  ellipse(ctx, x, plateY + 1, 198, 63, '#fff1e5', INK);
  ellipse(ctx, x, plateY + 1, 185, 54, '#fff7ec', '#d8a0a0');

  const sidePath = new Path2D();
  sidePath.moveTo(x - radius, y);
  sidePath.lineTo(x - radius, y + depth);
  sidePath.ellipse(x, y + depth, radius, radiusY, 0, Math.PI, 0, true);
  sidePath.lineTo(x + radius, y);
  if (frosting) {
    const side = ctx.createLinearGradient(x - radius, y, x + radius, y);
    side.addColorStop(0, frosting.shade);
    side.addColorStop(0.19, frosting.fill);
    side.addColorStop(0.52, frosting.light);
    side.addColorStop(0.86, frosting.fill);
    side.addColorStop(1, frosting.shade);
    ctx.fillStyle = side;
  } else {
    ctx.fillStyle = linear(ctx, x - radius, y, x + radius, y + 140, '#ffdaa3', '#dc9567');
  }
  ctx.fill(sidePath);
  ctx.save();
  ctx.clip(sidePath);

  if (frosting) {
    const fold = ctx.createLinearGradient(x, y + radiusY - 24, x, y + radiusY + 35);
    fold.addColorStop(0, `${frosting.shade}78`);
    fold.addColorStop(0.6, `${frosting.shade}20`);
    fold.addColorStop(1, `${frosting.shade}00`);
    ctx.fillStyle = fold;
    ctx.fillRect(x - radius, y, radius * 2, radiusY + depth);
  } else {
    ctx.lineWidth = 17;
    ctx.strokeStyle = '#c65f72';
    ctx.beginPath();
    ctx.ellipse(x, y + 46, radius, radiusY, 0, 0, Math.PI);
    ctx.stroke();
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#f6a7a4';
    ctx.stroke();

    for (const fraction of [-0.82, -0.55, -0.27, 0, 0.29, 0.58, 0.82]) {
      const strawberryX = x + fraction * radius;
      const strawberryY = y + radiusY * Math.sqrt(1 - fraction ** 2) + 46;
      ellipse(ctx, strawberryX, strawberryY, 7, 4, '#dc7180');
      ellipse(ctx, strawberryX - 2, strawberryY - 1, 2, 1.4, '#ffd0b4');
    }
  }
  ctx.restore();

  ctx.lineWidth = frosting ? 1.5 : 2.8;
  ctx.strokeStyle = frosting ? `${frosting.edge}91` : INK;
  ctx.stroke(sidePath);

  const top = cakeTopGradient(ctx, frosting);
  ellipse(ctx, x, y, radius, radiusY, top, frosting ? `${frosting.edge}63` : INK);
  const dust = POWDERS[powder];
  if (!frosting || dust) drawCakeSpeckles(ctx, dust);
  if (frosting) {
    ctx.beginPath();
    ctx.ellipse(x, y, radius - 8, radiusY - 6, 0, Math.PI * 0.19, Math.PI * 0.81);
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff68';
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
  ctx.lineWidth = 3;
}

function drawCakeSpeckles(ctx, powderColor) {
  const { x, y, radius, radiusY } = CAKE;
  const count = powderColor ? 100 : 62;
  ctx.save();
  ctx.globalAlpha = powderColor ? 0.44 : 0.4;
  for (let i = 0; i < count; i += 1) {
    const angle = i * 2.39996323;
    const distance = Math.sqrt((i + 0.5) / count) * (powderColor ? 0.87 : 0.91);
    const size = (powderColor ? 1 : 0.7) + (i % 5) * 0.27;
    ellipse(ctx, x + Math.cos(angle) * distance * radius, y + Math.sin(angle) * distance * radiusY, size, size * 0.62, powderColor ?? '#bf7e4b');
  }
  ctx.restore();
}

function cakePoint({ x, y }) {
  return {
    x: CAKE.x + (x - 50) * CAKE.radius / 50,
    y: CAKE.y + (y - 50) * CAKE.radiusY / 50,
  };
}

function drawDollop(ctx, { x, y }, flavor) {
  const colors = CREAM_COLORS[flavor];
  const size = 11;
  ellipse(ctx, x, y + 3, size + 2, size * 0.63, '#81454938');
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, 0.78);
  ctx.beginPath();
  for (let point = 0; point < 28; point += 1) {
    const angle = point * TAU / 28;
    const ridge = size * (point % 4 === 0 ? 1 : point % 4 === 2 ? 0.68 : 0.84);
    ctx.lineTo(Math.cos(angle) * ridge, Math.sin(angle) * ridge);
  }
  ctx.closePath();
  ctx.fillStyle = linear(ctx, -size, -size, size, size, colors.light, colors.shade);
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = colors.edge;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-1, -1.5, size * 0.45, Math.PI * 0.5, Math.PI * 1.78);
  ctx.strokeStyle = colors.light;
  ctx.lineWidth = 2.7;
  ctx.stroke();
  ctx.restore();
}

function drawBorderGuide(ctx) {
  ctx.save();
  ctx.beginPath();
  const first = pipingPoint('bottom', 0);
  ctx.moveTo(first.x, first.y);
  for (let slot = 1; slot < PIPING_ROWS.bottom; slot += 1) {
    const { x, y } = pipingPoint('bottom', slot);
    ctx.lineTo(x, y);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#b0798580';
  ctx.setLineDash([2, 4]);
  ctx.stroke();
  ctx.restore();
}

function drawRopeSegment(ctx, slot, flavor) {
  const { x, y } = pipingPoint('bottom', slot);
  const before = pipingPoint('bottom', Math.max(0, slot - 1));
  const after = pipingPoint('bottom', Math.min(PIPING_ROWS.bottom - 1, slot + 1));
  const intervals = slot === 0 || slot === PIPING_ROWS.bottom - 1 ? 1 : 2;
  const span = Math.hypot(after.x - before.x, after.y - before.y) / intervals + 13;
  const colors = CREAM_COLORS[flavor];
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 8, span * 0.45, 5.5, '#743c472b');
  ctx.rotate(Math.atan2(after.y - before.y, after.x - before.x) * 0.60 + 0.49);
  ctx.scale(1, 1.18);

  ctx.beginPath();
  ctx.moveTo(-span * 0.51, -1.2);
  ctx.bezierCurveTo(-span * 0.51, -8.6, -span * 0.25, -11.5, -span * 0.02, -11.2);
  ctx.bezierCurveTo(span * 0.24, -11.1, span * 0.51, -6.9, span * 0.51, -0.9);
  ctx.bezierCurveTo(span * 0.52, 5.3, span * 0.28, 8.4, span * 0.05, 8.2);
  ctx.bezierCurveTo(-span * 0.22, 8, -span * 0.50, 6.5, -span * 0.51, -1.2);
  ctx.closePath();
  const cream = ctx.createLinearGradient(-span * 0.13, -11.5, span * 0.12, 8.5);
  cream.addColorStop(0, colors.light);
  cream.addColorStop(0.48, colors.fill);
  cream.addColorStop(1, colors.shade);
  ctx.fillStyle = cream;
  ctx.fill();

  ctx.save();
  ctx.clip();
  for (const height of [-7.5, -3.4, 0.7, 4.4]) {
    ctx.beginPath();
    ctx.moveTo(-span * 0.45, height + 1.4);
    ctx.bezierCurveTo(-span * 0.20, height - 2.1, span * 0.19, height + 2.9, span * 0.45, height + 1.3);
    ctx.strokeStyle = colors.shade;
    ctx.globalAlpha = 0.43;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-span * 0.43, height);
    ctx.bezierCurveTo(-span * 0.20, height - 3.0, span * 0.16, height + 1.1, span * 0.42, height - 0.3);
    ctx.strokeStyle = colors.light;
    ctx.globalAlpha = 0.87;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function drawPiping(ctx, piping) {
  const bottom = piping.filter(piece => piece.row === 'bottom').sort((first, second) => first.slot - second.slot);
  for (const { flavor, row, slot } of piping) {
    if (row === 'top') drawDollop(ctx, pipingPoint(row, slot), flavor);
  }
  for (const { slot, flavor } of bottom) drawRopeSegment(ctx, slot, flavor);
}

// The anchor sits inside the visible base so the topping covers its contact shadow.
const TOPPING_ATLAS = 'cupcake-toppings.png';
const STRAWBERRY_IMAGE = 'hulled-strawberry.png';
const TOPPING_ART = {
  berry: { width: 34, height: 37, contact: [15, 5], tilt: 0.11, anchor: 0.86, flatten: 0.91, placedScale: 1.37, sitsInCream: true, image: STRAWBERRY_IMAGE, sprite: [331, 321, 585, 636], paint: drawStrawberry },
  'berry-half': { width: 33, height: 32, contact: [14, 5], tilt: 0.23, anchor: 0.81, flatten: 0.76, placedScale: 1.25, sitsInCream: true, sprite: [510, 137, 225, 219], paint: drawStrawberryHalf },
  blueberry: { width: 18, height: 18, contact: [7, 3.2], tilt: 0.27, anchor: 0.81, flatten: 0.9, sitsInCream: true, sprite: [909, 154, 196, 192], paint: drawSingleBlueberry },
  cherry: { width: 25, height: 28, contact: [8.5, 4], tilt: 0.2, anchor: 0.86, anchorX: 0.6, flatten: 0.91, placedScale: 1.15, sitsInCream: true, sprite: [138, 489, 227, 257] },
  raspberry: { width: 21, height: 22, contact: [9, 4], tilt: 0.21, anchor: 0.82, flatten: 0.88, sprite: [507, 504, 232, 235] },
  'golden-raspberry': { width: 21, height: 21, contact: [9, 4], tilt: 0.24, anchor: 0.82, flatten: 0.88, sprite: [891, 513, 223, 218] },
  blackberry: { width: 22, height: 22, contact: [9, 4], tilt: 0.25, anchor: 0.83, flatten: 0.88, sprite: [131, 900, 223, 225] },
  'sugar-star': { width: 26, height: 25, contact: [12, 5], tilt: 0.35, anchor: 0.68, flatten: 0.62, sprite: [512, 893, 231, 224] },
  'sugar-heart': { width: 25, height: 21, contact: [11, 4.5], tilt: 0.3, anchor: 0.66, flatten: 0.68, sprite: [898, 911, 223, 192] },
  chocolate: { width: 32, height: 22, contact: [13, 4], tilt: 0.17, anchor: 0.79, anchorX: 0.43, flatten: 0.87, sitsInCream: true, paint: drawChocolateCurl },
  flower: { width: 36, height: 36, contact: [15, 5], tilt: 0.11, anchor: 0.86, flatten: 0.94, paint: drawCreamRosette },
};
const toppingImages = new Map();

export async function loadToppingArt() {
  await Promise.allSettled([TOPPING_ATLAS, STRAWBERRY_IMAGE].map(async filename => {
    const image = new Image();
    image.src = new URL(`./assets/${filename}`, import.meta.url).href;
    await image.decode();
    toppingImages.set(filename, image);
  }));
}

function drawStrawberry(ctx) {
  ctx.beginPath();
  ctx.moveTo(17, 2);
  ctx.bezierCurveTo(23, 1.6, 27.1, 12.5, 30.3, 20.1);
  ctx.bezierCurveTo(34.7, 31.1, 29.7, 36.3, 20.4, 37.3);
  ctx.bezierCurveTo(11.1, 38.4, 3.9, 35.3, 3.3, 29);
  ctx.bezierCurveTo(2.7, 22.3, 11.5, 2.2, 17, 2);
  ctx.closePath();
  const skin = linear(ctx, 6, 9, 29, 34, '#ff9a77', '#b83538');
  skin.addColorStop(0.52, '#e45e4d');
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = '#843b37';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(8.6, 21.5);
  ctx.quadraticCurveTo(10.1, 15.6, 14.4, 9.3);
  ctx.strokeStyle = '#ffe0b195';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (const [x, y, slant] of [
    [17.4, 8.7, 0], [14.2, 14, 0.37], [21.7, 14.7, -0.33],
    [11.4, 21.1, 0.47], [18.4, 20, 0.05], [25.6, 22.2, -0.35],
    [7.5, 27.9, 0.46], [15.1, 27.2, 0.18], [22.2, 27.5, -0.15],
    [28.6, 29.4, -0.46], [12.1, 32.8, 0.53], [19.2, 33, 0], [25, 33, -0.43],
  ]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(slant);
    ellipse(ctx, 0.19, 0.26, 0.93, 1.47, '#9f483e');
    ellipse(ctx, -0.1, -0.15, 0.52, 0.93, '#ffd399');
    ctx.restore();
  }
}

function drawStrawberryHalf(ctx) {
  ctx.beginPath();
  ctx.moveTo(17.5, 2);
  ctx.bezierCurveTo(22.4, 2, 30.8, 19.4, 31.8, 25.6);
  ctx.bezierCurveTo(33.5, 32.2, 26, 34.4, 17.1, 34.3);
  ctx.bezierCurveTo(8.9, 34.5, 1.5, 32, 2.3, 26.5);
  ctx.bezierCurveTo(3.4, 18.9, 12.8, 2, 17.5, 2);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, 6, 7, 29, 34, '#fb9579', '#cf4b46');
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#923e39';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(17.5, 6.2);
  ctx.bezierCurveTo(20.8, 6.2, 27.5, 23.6, 28, 27.6);
  ctx.bezierCurveTo(28.5, 31, 21.3, 32.2, 16.9, 31.5);
  ctx.bezierCurveTo(9.9, 31.9, 5.6, 29.9, 6, 27.6);
  ctx.bezierCurveTo(6.8, 22.2, 14.8, 6.2, 17.5, 6.2);
  ctx.fillStyle = linear(ctx, 17, 8, 17, 31, '#ffe1bb', '#ffa18d');
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(17.4, 10.4);
  ctx.bezierCurveTo(15.2, 17, 18.6, 21.1, 15.5, 30.5);
  ctx.moveTo(11, 21);
  ctx.quadraticCurveTo(14.4, 21.2, 17.1, 25.6);
  ctx.moveTo(23.5, 20);
  ctx.quadraticCurveTo(19.9, 22.5, 17.1, 26);
  ctx.strokeStyle = '#fff1d5cf';
  ctx.lineWidth = 1.1;
  ctx.stroke();
}

function drawSingleBlueberry(ctx) {
  const skin = linear(ctx, 3, 2, 15, 17, '#aeb4d2', '#4c587e');
  skin.addColorStop(0.48, '#818eb6');
  ctx.lineWidth = 0.9;
  ellipse(ctx, 9, 9.1, 8.1, 8, skin, '#4a4260');
  ellipse(ctx, 4.8, 6.2, 1.2, 1.75, '#dce5ed83');

  ctx.save();
  ctx.translate(9.7, 4.9);
  ctx.rotate(0.23);
  ctx.scale(1, 0.72);
  ctx.beginPath();
  ctx.moveTo(3.6, 0);
  for (let lobe = 0; lobe < 5; lobe += 1) {
    const angle = (lobe + 1) * TAU / 5;
    const middle = angle - Math.PI / 5;
    ctx.quadraticCurveTo(Math.cos(middle) * 1.3, Math.sin(middle) * 1.3, Math.cos(angle) * 3.6, Math.sin(angle) * 3.6);
  }
  ctx.closePath();
  ctx.fillStyle = '#3d4266';
  ctx.fill();
  ctx.strokeStyle = '#a7acd487';
  ctx.lineWidth = 0.65;
  ctx.stroke();
  ellipse(ctx, 0, 0.15, 1.2, 0.9, '#2e3050');
  ctx.restore();
}

function drawChocolateCurl(ctx) {
  ctx.beginPath();
  ctx.moveTo(7, 7.1);
  ctx.lineTo(22.9, 2.5);
  ctx.bezierCurveTo(28.5, 1.6, 32.4, 8, 29.7, 12.2);
  ctx.quadraticCurveTo(28.4, 14.2, 25.8, 15.3);
  ctx.lineTo(10, 21);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, 15, 4, 20, 19, '#c5906b', '#744430');
  ctx.fill();
  ctx.strokeStyle = '#654032';
  ctx.lineWidth = 0.9;
  ctx.stroke();
  for (const x of [12, 17, 22]) {
    ctx.beginPath();
    ctx.moveTo(x, 6.3 - (x - 12) * 0.29);
    ctx.bezierCurveTo(x + 4.6, 6.5, x + 6.3, 12.4, x + 3.5, 17 - (x - 12) * 0.25);
    ctx.strokeStyle = '#6c402e83';
    ctx.lineWidth = 0.75;
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(8.7, 13.85);
  ctx.rotate(-0.33);
  ellipse(ctx, 0, 0, 6.2, 7.25, linear(ctx, -3, -7, 4, 7, '#ddae84', '#a36c4f'), '#684133');
  ctx.beginPath();
  ctx.moveTo(4.7, -3.2);
  ctx.bezierCurveTo(1.4, -7.5, -5.3, -4.8, -4, 1.6);
  ctx.bezierCurveTo(-2.9, 7, 4.1, 5.5, 3.9, 0.9);
  ctx.bezierCurveTo(3.7, -3.5, -2.7, -3.1, -2.1, 0.5);
  ctx.bezierCurveTo(-1.7, 2.9, 1.2, 3.1, 1.1, 0.6);
  ctx.strokeStyle = '#754331';
  ctx.lineWidth = 1.15;
  ctx.stroke();
  ctx.restore();
}

function drawCreamRosette(ctx) {
  ctx.beginPath();
  ctx.moveTo(18, 2);
  ctx.bezierCurveTo(19, 9, 29, 10, 27, 16);
  ctx.bezierCurveTo(33, 18, 36, 22, 33, 27);
  ctx.bezierCurveTo(35, 33, 26, 34, 19, 34);
  ctx.bezierCurveTo(10, 34, 1, 33, 2, 27);
  ctx.bezierCurveTo(1, 23, 6, 20, 8, 19);
  ctx.bezierCurveTo(5, 13, 13, 12, 16, 9);
  ctx.quadraticCurveTo(19, 6, 18, 2);
  ctx.closePath();
  const cream = linear(ctx, 11, 9, 24, 34, '#fffaf0', '#deb196');
  cream.addColorStop(0.57, '#fff0d9');
  ctx.fillStyle = cream;
  ctx.fill();
  ctx.strokeStyle = '#c8977e';
  ctx.lineWidth = 0.95;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(6, 26);
  ctx.bezierCurveTo(12, 30, 24, 29, 31, 23);
  ctx.moveTo(10, 20);
  ctx.bezierCurveTo(17, 23, 24, 20, 27, 16);
  ctx.moveTo(13, 14);
  ctx.bezierCurveTo(18, 15, 24, 12, 21, 9);
  ctx.strokeStyle = '#cd9e8382';
  ctx.lineWidth = 1.65;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(7, 24);
  ctx.bezierCurveTo(12, 27, 23, 26, 29, 22);
  ctx.moveTo(11, 18);
  ctx.quadraticCurveTo(20, 20, 25, 15);
  ctx.strokeStyle = '#fffaf1';
  ctx.lineWidth = 2.2;
  ctx.stroke();
}

function drawToppingPiece(ctx, id, x, y, scale = 1, placed = null) {
  const art = TOPPING_ART[id];
  if (!art) return;
  const image = toppingImages.get(art.image ?? TOPPING_ATLAS);
  const sprite = image && art.sprite;
  if (!sprite && !art.paint) return;

  const fit = scale * (placed ? 1 : Math.min(47 / art.width, 44 / art.height));
  const verticalFit = fit * (placed ? art.flatten ?? 1 : 1);
  ctx.save();
  ctx.translate(x, y);
  if (placed) {
    if (placed.preview) ctx.globalAlpha = 0.76;
    const [contactX, contactY] = art.contact;
    ctx.save();
    ctx.translate(1.2, 1.15);
    ctx.scale(contactX * scale, contactY * scale);
    const shadow = ctx.createRadialGradient(-0.15, -0.1, 0, 0, 0, 1);
    shadow.addColorStop(0, '#5d303758');
    shadow.addColorStop(0.47, '#69343f3d');
    shadow.addColorStop(1, '#69343f00');
    ellipse(ctx, 0, 0, 1, 1, shadow);
    ctx.restore();
    ctx.rotate(placed.tilt);
  }
  const anchor = placed ? art.anchor : 0.5;
  const anchorX = placed ? art.anchorX ?? 0.5 : 0.5;
  ctx.translate(-art.width * fit * anchorX, -art.height * verticalFit * anchor);
  ctx.scale(fit, verticalFit);
  if (sprite) ctx.drawImage(image, ...sprite, 0, 0, art.width, art.height);
  else art.paint(ctx);
  ctx.restore();
}

function drawCreamContact(ctx, x, y, width, depth, surface, shade) {
  const front = new Path2D();
  front.moveTo(x - width, y + depth * 0.48);
  front.bezierCurveTo(
    x - width * 0.63, y - depth * 0.24, x - width * 0.37, y + depth * 0.62, x, y + depth * 0.6,
  );
  front.bezierCurveTo(
    x + width * 0.37, y + depth * 0.59, x + width * 0.66, y + depth * 0.15, x + width, y + depth * 0.53,
  );
  const raisedCream = new Path2D(front);
  raisedCream.bezierCurveTo(
    x + width * 0.69, y + depth * 2, x - width * 0.75, y + depth * 1.94, x - width, y + depth * 0.48,
  );
  raisedCream.closePath();

  ctx.save();
  ctx.fillStyle = surface;
  ctx.fill(raisedCream);
  const crease = linear(ctx, x - width, y, x + width, y, `${shade}00`, `${shade}00`);
  crease.addColorStop(0.48, `${shade}a0`);
  ctx.strokeStyle = crease;
  ctx.lineWidth = Math.min(1.5, depth * 0.28);
  ctx.stroke(front);
  ctx.restore();
}

function drawCakeToppings(ctx, toppings, preview, coating) {
  const frosting = CREAM_COLORS[coating];
  const surface = frosting && cakeTopGradient(ctx, frosting);
  const pieces = preview ? [...toppings, preview] : [...toppings];
  for (const topping of pieces.sort((first, second) => first.y - second.y)) {
    const { x, y } = cakePoint(topping);
    const art = TOPPING_ART[topping.id];
    const sizeVariant = ((topping.x * 17 + topping.y * 29) % 19) / 18;
    const leanVariant = ((topping.x * 31 + topping.y * 11) % 23) / 11 - 1;
    const scale = (0.87 + 0.17 * sizeVariant + 0.085 * topping.y / 100) * (art.placedScale ?? 1);
    const lean = (topping.x - 50) / 110 + leanVariant * 0.66;
    drawToppingPiece(ctx, topping.id, x, y, scale, {
      tilt: lean * art.tilt,
      preview: topping === preview,
    });
    if (surface && art.sitsInCream && topping !== preview) {
      const [width, depth] = art.contact;
      drawCreamContact(ctx, x, y, width * scale, depth * scale, surface, frosting.shade);
    }
  }
}

function drawPipingBag(ctx, x, y, flavor, scale = 1, squeezing = false) {
  const colors = CREAM_COLORS[flavor];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(squeezing ? 0.32 : 0.43);
  ctx.scale(scale * (squeezing ? 0.94 : 1), scale);
  ctx.lineWidth = 1.8;

  // The folded seam is at the wide end, and the tip is at local (0, 0).
  ctx.beginPath();
  ctx.moveTo(-25, -76);
  ctx.quadraticCurveTo(-26, -80, -22, -80);
  ctx.lineTo(25, -71);
  ctx.quadraticCurveTo(28, -70, 25, -65);
  ctx.bezierCurveTo(22, -45, 12, -31, 5, -18);
  ctx.lineTo(-5.5, -18);
  ctx.bezierCurveTo(-10, -28, -28, -60, -25, -76);
  ctx.closePath();
  const bag = linear(ctx, -23, -62, 23, -49, colors.light, colors.shade);
  bag.addColorStop(0.5, colors.fill);
  ctx.fillStyle = bag;
  ctx.fill();
  ctx.strokeStyle = colors.edge;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-22, -75);
  ctx.quadraticCurveTo(-2, -67, 23, -68);
  ctx.strokeStyle = '#fff9f2c7';
  ctx.lineWidth = 2.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-17, -66);
  ctx.bezierCurveTo(-17, -51, -8, -34, -3.5, -28);
  ctx.moveTo(-10, -66);
  ctx.quadraticCurveTo(-8, -57, -5, -51);
  ctx.strokeStyle = '#fff9f29e';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(18, -64);
  ctx.quadraticCurveTo(16, -46, 5, -32);
  ctx.strokeStyle = colors.edge;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-6, -18);
  ctx.lineTo(6, -18);
  ctx.lineTo(2.9, -2);
  ctx.lineTo(1.5, -3.1);
  ctx.lineTo(0, 0);
  ctx.lineTo(-1.5, -3.1);
  ctx.lineTo(-2.9, -2);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, -7, -15, 6, -12, '#eef2f3', '#89919b');
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = '#55505b';
  ctx.stroke();
  roundedBox(ctx, -7.4, -22, 14.8, 5.5, 1.3, '#e1e0dc', '#746471');
  if (squeezing) ellipse(ctx, 0, 1.5, 2.8, 3, colors.light);
  ctx.restore();
}

function drawPitcher(ctx, x, y, flavor) {
  const colors = CREAM_COLORS[flavor];
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = 2.5;
  ellipse(ctx, 1, 14, 22, 4.5, '#9f5c5c35');
  ellipse(ctx, 16, -5, 10, 10, '#bf79844b', colors.edge);
  ellipse(ctx, 17, -5, 5.5, 5, '#fff6ea', colors.edge);
  ctx.beginPath();
  ctx.moveTo(-18, -13);
  ctx.lineTo(-25, -19);
  ctx.quadraticCurveTo(-14, -20, -9, -15);
  ctx.quadraticCurveTo(8, -19, 16, -12);
  ctx.quadraticCurveTo(17, 3, 8, 12);
  ctx.quadraticCurveTo(-4, 20, -14, 11);
  ctx.quadraticCurveTo(-18, 5, -18, -13);
  ctx.closePath();
  ctx.fillStyle = linear(ctx, -20, -9, 14, 11, colors.light, colors.fill);
  ctx.fill();
  ctx.strokeStyle = colors.edge;
  ctx.stroke();
  ellipse(ctx, 0, -11, 14, 5, colors.shade, colors.edge);
  ellipse(ctx, -1, -10, 10, 2.7, colors.light);
  ellipse(ctx, -9, 0, 2.2, 7, '#ffffffae');
  ctx.restore();
}

function drawDecorationTools(ctx, step, activeTool, holdingBag) {
  const tools = DECORATION_STEPS[step];
  const zones = tools.map((id, index) => ({ id, ...getToolZone(index, step) }));
  const left = Math.min(...zones.map(zone => zone.x)) - 9;
  const top = Math.min(...zones.map(zone => zone.y)) - 10;
  const width = Math.max(...zones.map(zone => zone.x + zone.width)) - left + 5;
  const height = Math.max(...zones.map(zone => zone.y + zone.height)) - top + 10;
  ctx.save();
  ctx.lineWidth = 2.2;
  roundedBox(ctx, left + 2, top + 4, width, height, 22, '#ba6f6e82');
  roundedBox(ctx, left, top, width, height, 22, '#ffd4bd', '#9c615f');

  for (const { id, x: left, y: top, width, height } of zones) {
    const selected = id === activeTool;
    const x = left + width / 2;
    const y = top + height / 2;
    roundedBox(ctx, left, top, width, height, 14, selected ? '#ffe0e0' : '#fff4e8', selected ? '#b64661' : '#cd9290');
    ctx.beginPath();
    ctx.moveTo(left + 13, top + 7);
    ctx.lineTo(left + width - 13, top + 7);
    ctx.strokeStyle = '#fffaf4';
    ctx.stroke();
    if (step === 'coat') drawPitcher(ctx, x, y - 5, id);
    else if (step === 'pipe') {
      if (!holdingBag || !selected) drawPipingBag(ctx, x - 10, y + 17, id, 0.69);
    }
    else drawToppingPiece(ctx, id, x, y - 7, 0.9);

    ctx.fillStyle = selected ? '#893a4b' : '#6e4b46';
    ctx.font = '700 15px "Malgun Gothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(step === 'topping' ? TOPPINGS[id] : FLAVORS[id].name, x, y + (step === 'pipe' ? 32 : 25), width - 8);
  }
  ctx.restore();
}

export function drawScene(canvas, view) {
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (view.stage === 'ingredients' || view.stage === 'mix') {
    drawBowl(ctx, view);
    if (view.stage === 'mix') {
      const whisk = view.whisk ?? { x: 376, y: 359 };
      drawWhisk(ctx, whisk.x, whisk.y);
      if (view.working) {
        const fill = whisk.inRange ? '#fff7dd' : '#f4a6a7';
        const edge = whisk.inRange ? '#41624e' : '#882536';
        ellipse(ctx, whisk.x, whisk.y, 7, 7, fill, edge);
      }
    }
  } else if (view.stage === 'bake') {
    drawOven(ctx, view.baking, view.bakeFailed);
  } else {
    const step = view.decorationStep ?? 'coat';
    const piping = view.piping ?? [];
    const drag = view.stage === 'decorate' ? view.draggedTopping : null;
    const preview = drag?.contact ? { id: drag.id, ...drag.contact } : null;
    drawCake(ctx, view.coating, view.powder);
    if (view.stage === 'decorate' && step === 'pipe') drawBorderGuide(ctx);
    drawPiping(ctx, piping);
    drawCakeToppings(ctx, view.toppings ?? [], preview, view.coating);
    if (view.stage === 'decorate') {
      drawDecorationTools(ctx, step, view.activeTool, Boolean(view.pipingTip));
      if (step === 'pipe' && view.pipingTip && Object.hasOwn(FLAVORS, view.activeTool)) {
        const { x, y, squeezing } = view.pipingTip;
        drawPipingBag(ctx, x, y, view.activeTool, 0.88, squeezing);
      }
      if (drag && !preview) {
        const { id, x, y } = drag;
        drawToppingPiece(ctx, id, x, y, 1.15);
      }
    }
  }
  ctx.restore();
}
