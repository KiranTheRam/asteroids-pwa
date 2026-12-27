// Drawing primitives + screen shake. Everything is vector strokes with optional glow.
//
// Glow policy: ctx.shadowBlur is by far the most expensive thing this game can
// do (a dozen glowing circles cost ~2ms per frame), so it is never used while
// drawing a frame. Fixed shapes are rendered once, blur included, into small
// cached bitmaps (drawSprite); shapes whose size changes every frame get a
// cheap wide-and-faint halo stroke instead (glowStroke).
import { COLORS, CFG, TAU } from './config.js';
import { settings } from './settings.js';

// The canvas is always fully painted, so let the compositor skip blending it.
export const CTX_OPTS = { alpha: false };

// ---------------- sprite cache ----------------
const BLEED = 28;       // device px of padding so the blur is never clipped
const layers = new Map(); // scale -> Map(key -> { c, hw, hh })
let pixelRatio = 1;
let scale = 1;
let layer = new Map();
let cachedGlow = null;

export function setPixelRatio(r) {
  if (r === pixelRatio) return;
  pixelRatio = r;
  layers.clear();
}

// Select the bitmap resolution for what is drawn next. `zoom` is the extra
// scale on the context (world zoom, or 1 for HUD/menus), so bitmaps map 1:1 to
// device pixels.
export function setSpriteZoom(zoom) {
  if (cachedGlow !== settings.glow) { layers.clear(); cachedGlow = settings.glow; }
  scale = pixelRatio * zoom;
  layer = layers.get(scale);
  if (layer) return;
  if (layers.size > 3) layers.clear(); // e.g. while the FOV slider is dragged
  layer = new Map();
  layers.set(scale, layer);
}

// Draw a cached shape centred on (x, y). `paint(c)` draws it around the origin
// and runs only on a cache miss; hw/hh are its half-extents.
export function drawSprite(ctx, key, x, y, rot, hw, hh, paint) {
  let s = layer.get(key);
  if (!s) {
    const px = Math.ceil(hw * scale) + BLEED, py = Math.ceil(hh * scale) + BLEED;
    const c = document.createElement('canvas');
    c.width = px * 2; c.height = py * 2;
    const g = c.getContext('2d');
    g.setTransform(scale, 0, 0, scale, px, py);
    paint(g);
    s = { c, hw: px / scale, hh: py / scale };
    layer.set(key, s);
  }
  if (rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.drawImage(s.c, -s.hw, -s.hh, s.hw * 2, s.hh * 2);
    ctx.restore();
  } else {
    ctx.drawImage(s.c, x - s.hw, y - s.hh, s.hw * 2, s.hh * 2);
  }
}

// Glowing text. Snapped to whole device pixels so the bitmap stays sharp.
export function glowText(ctx, text, x, y, size, color, blur, weight = 700) {
  const snap = (v) => Math.round(v * scale) / scale;
  drawSprite(ctx, `text|${text}|${size}|${color}`, snap(x), snap(y), 0,
    text.length * size * 0.36, size * 0.8, (c) => {
      glow(c, color, blur);
      c.fillStyle = color;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `${weight} ${size}px ui-monospace, monospace`;
      c.fillText(text, 0, 0);
    });
}

// ---------------- primitives ----------------
// Only for use inside sprite painters (see the glow policy above).
export function glow(ctx, color, amount = CFG.glow) {
  if (!settings.glow) { ctx.shadowBlur = 0; return; }
  ctx.shadowColor = color;
  ctx.shadowBlur = amount;
}

// Stroke the current path with a halo that fakes the blur.
export function glowStroke(ctx, color, width = 2, alpha = 1) {
  ctx.strokeStyle = color;
  if (settings.glow) {
    ctx.globalAlpha = alpha * 0.18;
    ctx.lineWidth = width + 6;
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// Trace a flat [x0, y0, x1, y1, ...] outline, rotated and moved to (x, y).
export function tracePoly(ctx, pts, x = 0, y = 0, rot = 0, close = true, k = 1) {
  const c = Math.cos(rot) * k, s = Math.sin(rot) * k;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) {
    const px = x + pts[i] * c - pts[i + 1] * s;
    const py = y + pts[i] * s + pts[i + 1] * c;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  if (close) ctx.closePath();
}

export function strokePath(ctx, color, width = 2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

export function strokeCircle(ctx, x, y, r, color = COLORS.fg, width = 2) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function fillDot(ctx, x, y, r, color = COLORS.fg) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

// Shapes shared by the flat and planet renderers; r is the entity radius.
export const SHAPES = {
  ship: (r) => [r * 1.4, 0, -r, -r * 0.8, -r * 0.55, 0, -r, r * 0.8],
  flame: (r, len) => [-r * 0.55, -r * 0.45, -r * len, 0, -r * 0.55, r * 0.45],
  diamond: (r) => [0, -r, r, 0, 0, r, -r, 0],
};

const FLAMES = [0.95, 1.2, 1.45, 1.7]; // flicker frames

export function drawShip(ctx, x, y, r, angle, thrusting, shielded) {
  if (thrusting) {
    const f = Math.floor(Math.random() * FLAMES.length);
    drawSprite(ctx, `flame${f}|${r}`, x, y, angle, r * 2, r * 2, (c) => {
      glow(c, COLORS.thrust, 12);
      tracePoly(c, SHAPES.flame(r, FLAMES[f]), 0, 0, 0, false);
      strokePath(c, COLORS.thrust);
    });
  }
  drawSprite(ctx, `ship|${r}`, x, y, angle, r * 1.5, r * 1.5, (c) => {
    glow(c, COLORS.fg);
    tracePoly(c, SHAPES.ship(r));
    strokePath(c, COLORS.fg);
  });
  if (shielded) {
    drawSprite(ctx, `shield|${r}`, x, y, 0, r * 2, r * 2, (c) => {
      glow(c, COLORS.shield, 14);
      strokeCircle(c, 0, 0, r * 1.9, COLORS.shield);
    });
  }
}

export function drawMine(ctx, x, y, r, pulse) {
  drawSprite(ctx, `mine|${r}`, x, y, 0, r + 6, r + 6, (c) => {
    glow(c, COLORS.mine, 8);
    strokeCircle(c, 0, 0, r, COLORS.mine);
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      c.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5));
    }
    strokePath(c, COLORS.mine);
  });
  ctx.globalAlpha = 0.6 + 0.4 * Math.sin(pulse);
  fillDot(ctx, x, y, 3, COLORS.mine);
  ctx.globalAlpha = 1;
}

export function drawHunter(ctx, x, y, r, angle) {
  drawSprite(ctx, `hunter|${r}`, x, y, angle, r * 1.7, r * 1.7, (c) => {
    glow(c, COLORS.hunter, 8);
    tracePoly(c, [r * 1.6, 0, -r, -r, -r * 0.4, 0, -r, r]);
    strokePath(c, COLORS.hunter);
  });
}

export function drawSniper(ctx, x, y, r) {
  drawSprite(ctx, `sniper|${r}`, x, y, 0, r + 2, r + 2, (c) => {
    glow(c, COLORS.sniper, 10);
    tracePoly(c, SHAPES.diamond(r));
    strokePath(c, COLORS.sniper);
    strokeCircle(c, 0, 0, r * 0.5, COLORS.sniper);
  });
}

export function drawWell(ctx, x, y, r, life, t) {
  const alpha = 0.2 + 0.5 * life;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1, r * (0.3 + i * 0.3) + Math.sin(t * 2 + i) * 4), 0, TAU);
    glowStroke(ctx, COLORS.well, 2, alpha);
  }
  ctx.globalAlpha = alpha;
  fillDot(ctx, x, y, 4, COLORS.well);
  ctx.globalAlpha = 1;
}

// The box spins (flat mode) while its letter stays upright.
export function drawPowerup(ctx, x, y, r, type, def, rot = 0) {
  drawSprite(ctx, `pu|${type}|${r}`, x, y, rot, r * 1.1, r * 1.1, (c) => {
    glow(c, def.color, 14);
    tracePoly(c, [-r, -r, r, -r, r, r, -r, r]);
    strokePath(c, def.color);
  });
  drawSprite(ctx, `glyph|${type}|${r}`, x, y + 1, 0, r, r, (c) => {
    glow(c, def.color, 14);
    c.fillStyle = def.color;
    c.font = `bold ${r}px ui-monospace, monospace`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(def.glyph, 0, 0);
  });
}

// Twin-stick aim reticle: shows where shots are going.
export function drawReticle(ctx, x, y, r, angle) {
  const c = Math.cos(angle), s = Math.sin(angle), end = r + 34;
  ctx.globalAlpha = 0.8;
  ctx.beginPath();
  ctx.moveTo(x + c * r, y + s * r);
  ctx.lineTo(x + c * end, y + s * end);
  strokePath(ctx, COLORS.thrust);
  fillDot(ctx, x + c * end, y + s * end, 3, COLORS.thrust);
  ctx.globalAlpha = 1;
}

export class Shake {
  constructor() { this.t = 0; this.mag = 0; this.x = 0; this.y = 0; }
  add(mag) { mag *= settings.shake; if (mag <= 0) return; this.mag = Math.max(this.mag, mag); this.t = 1; }
  update(dt) {
    if (this.t > 0) {
      this.t = Math.max(0, this.t - dt * CFG.shakeDecay);
      const m = this.mag * this.t;
      this.x = (Math.random() * 2 - 1) * m;
      this.y = (Math.random() * 2 - 1) * m;
    } else {
      this.x = this.y = 0;
      this.mag = 0;
    }
  }
}
