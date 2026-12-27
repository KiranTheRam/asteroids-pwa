// 2D overlay for Planet mode: multiplier, banners, boss bar, off-screen
// markers, and the boost / weapon / bomb buttons.
import { COLORS, TAU, clamp } from './config.js';
import { planetGL } from './planet-gl.js';
import { WEAPONS, MAX_LEVEL } from './planet.js';
import { V } from './sphere.js';
import { glowText, setSpriteZoom, fillDot } from './render.js';

const FONT = 'ui-monospace, monospace';
const MAT_COLORS = Object.fromEntries(WEAPONS.map((w) => [w.mat, w.color]));

export function drawPlanetHud(ctx, pf, play, view, playing) {
  const gl = planetGL();
  if (!gl?.cam || !pf.ship) return;
  if (pf.fade > 0) {
    ctx.fillStyle = `rgba(5,5,8,${pf.fade})`;
    ctx.fillRect(play.x, play.y, play.w, play.h);
  }
  if (playing) drawMarkers(ctx, pf, gl, play, view);

  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const x of pf.texts) {
    const q = gl.project(V.scale(x.p, 1.1));
    if (!q.front) continue;
    ctx.globalAlpha = clamp(x.t * 2.5, 0, 1);
    ctx.fillStyle = x.color; ctx.font = `700 14px ${FONT}`;
    ctx.fillText(x.text, q.x, q.y - 26 - (1 - Math.min(1, x.t)) * 22);
  }
  ctx.globalAlpha = 1;

  // score multiplier, under the high score
  const top = 18 + view.top, left = 18 + view.left;
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillStyle = pf.mult > 1 ? COLORS.combo : COLORS.dim;
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText('x' + pf.mult.toFixed(1), left, top + 48);

  if (pf.boss) {
    const w = Math.min(300, play.w - 48), x = play.x + (play.w - w) / 2, y = Math.max(play.y, view.top) + 100;
    const color = MAT_COLORS[pf.boss.mat];
    ctx.fillStyle = 'rgba(10,10,13,0.75)'; ctx.fillRect(x - 3, y - 3, w + 6, 14);
    ctx.fillStyle = '#2a2a30'; ctx.fillRect(x, y, w, 8);
    ctx.fillStyle = color; ctx.fillRect(x, y, w * clamp(pf.boss.hp / pf.boss.maxHp, 0, 1), 8);
    ctx.font = `700 11px ${FONT}`; ctx.textAlign = 'center';
    ctx.fillText('CORE  ·  weak to ' + WEAPONS.find((v) => v.mat === pf.boss.mat).name, play.x + play.w / 2, y + 16);
  }

  const b = pf.banner;
  if (b && playing) {
    const x = play.x + play.w / 2, y = play.y + play.h * 0.27;
    setSpriteZoom(1);
    ctx.globalAlpha = clamp(Math.min(b.t * 2, (b.max - b.t) * 5), 0, 1);
    glowText(ctx, b.title, x, y, Math.min(34, play.w * 0.085), b.color, 10);
    if (b.sub) {
      ctx.fillStyle = COLORS.fg; ctx.font = `600 13px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.sub, x, y + 32);
    }
    ctx.globalAlpha = 1;
  }
}

// Chevrons around the edge for anything out of sight, so the action is always
// findable. Rocks use their material colour; enemies are solid red.
function drawMarkers(ctx, pf, gl, play, view) {
  const cx = play.x + play.w / 2, cy = play.y + play.h / 2;
  const rx = play.w / 2 - 16, ry = play.h / 2 - 16, topY = view.top + 92;
  const { X } = gl.cam, up = pf.up, s = pf.ship.p;
  const mark = (p, color, size, ang = 0) => {
    const q = gl.project(V.scale(p, 1.05)), pad = ang * gl.cam.F * 0.5; // on screen if its edge is
    if (q.front && Math.abs(q.x - cx) < rx + pad && Math.abs(q.y - cy) < ry + pad) return;
    const a = Math.atan2(-V.dot(p, up), V.dot(p, X)), c = Math.cos(a), sn = Math.sin(a);
    const k = Math.min(rx / Math.max(1e-6, Math.abs(c)), ry / Math.max(1e-6, Math.abs(sn)));
    const x = cx + c * k, y = Math.max(cy + sn * k, topY);
    const near = clamp((V.dot(p, s) + 1) / 1.6, 0.25, 1); // closer = bolder
    ctx.globalAlpha = 0.3 + 0.7 * near;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.scale(size * (0.6 + 0.4 * near), size * (0.6 + 0.4 * near));
    ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-4, -7); ctx.lineTo(-1, 0); ctx.lineTo(-4, 7); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.restore();
  };
  let n = 0;
  for (const a of pf.rocks) if (n++ < 24) mark(a.p, MAT_COLORS[a.mat], [1, 0.8, 0.6][a.tier], a.ang);
  for (const f of pf.foes) if (f.type !== 'drone') mark(f.p, COLORS.ufo, f.type === 'boss' ? 1.6 : 1, f.ang);
  for (const c of pf.pickups) mark(c.p, COLORS.fg, 0.8);
  ctx.globalAlpha = 1;
}

// ---------------- boost / weapon / bomb ----------------
// `keys` labels them with controller buttons instead of names.
export function drawActions(ctx, pf, at, keys) {
  if (!pf.ship) return;
  const w = WEAPONS[pf.weapon], level = pf.levels[pf.weapon];
  const base = (b, color, lit) => {
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU);
    ctx.fillStyle = 'rgba(10,10,13,0.72)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = lit ? color : '#3a3a44'; ctx.stroke();
  };
  // On the smallest phones the stacked buttons leave no room for names.
  const apart = Math.hypot(at.boost.x - at.weapon.x, at.boost.y - at.weapon.y) - at.boost.r - at.weapon.r;
  const label = (b, text) => {
    if (apart < 13) return;
    ctx.fillStyle = '#9a9aa3'; ctx.font = `700 9px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, b.x, b.y + b.r + 9);
  };

  // boost: the ring refills as it recharges
  const b = at.boost, ready = pf.boostCharge >= 1;
  base(b, COLORS.thrust, ready);
  if (!ready) {
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, -TAU / 4, -TAU / 4 + TAU * pf.boostCharge);
    ctx.strokeStyle = COLORS.thrust; ctx.globalAlpha = 0.6; ctx.stroke(); ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = ready ? COLORS.thrust : COLORS.dim; ctx.lineWidth = 3; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const dx of [-5, 3]) { ctx.moveTo(b.x + dx - 3, b.y - 7); ctx.lineTo(b.x + dx + 4, b.y); ctx.lineTo(b.x + dx - 3, b.y + 7); }
  ctx.stroke();
  label(b, keys ? 'A' : 'BOOST');

  // weapon: shape matches the material it beats; pips show its level
  const g = at.weapon;
  base(g, w.color, true);
  drawMaterial(ctx, g.x, g.y - 3, g.r * 0.38, w.mat, w.color);
  for (let i = 0; i < MAX_LEVEL; i++) fillDot(ctx, g.x + (i - 2) * 6, g.y + g.r * 0.6, 1.9, i < level ? w.color : '#3a3a44');
  label(g, keys ? 'LB  RB' : w.name);

  const m = at.bomb, armed = pf.bombs > 0;
  base(m, COLORS.bomb, armed);
  ctx.strokeStyle = armed ? COLORS.bomb : COLORS.dim; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(m.x - 5, m.y, 5, 0, TAU); ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; ctx.moveTo(m.x - 5 + Math.cos(a) * 7.5, m.y + Math.sin(a) * 7.5); ctx.lineTo(m.x - 5 + Math.cos(a) * 10, m.y + Math.sin(a) * 10); }
  ctx.stroke();
  ctx.fillStyle = armed ? COLORS.fg : COLORS.dim; ctx.font = `800 14px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(String(pf.bombs), m.x + 8, m.y + 1);
  label(m, keys ? 'B' : 'BOMB');
}

function drawMaterial(ctx, x, y, r, mat, color) {
  const pts = { stone: [0.1, -1, 0.95, -0.4, 0.8, 0.6, 0, 1, -0.9, 0.5, -0.7, -0.6], ice: [0, -1.25, 0.65, 0, 0, 1.25, -0.65, 0], gold: [-0.85, -0.85, 0.85, -0.85, 0.85, 0.85, -0.85, 0.85] }[mat];
  ctx.beginPath();
  for (let i = 0; i < pts.length; i += 2) ctx[i ? 'lineTo' : 'moveTo'](x + pts[i] * r, y + pts[i + 1] * r);
  ctx.closePath();
  ctx.globalAlpha = 0.25; ctx.fillStyle = color; ctx.fill();
  ctx.globalAlpha = 1; ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
}
