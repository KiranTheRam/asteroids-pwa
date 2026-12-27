// Bootstrap: canvas/DPR sizing, control-deck layout, FOV zoom, game loop,
// input wiring, FPS meter, SW registration.
import { CFG, COLORS, clamp, TAU } from './config.js';
import { Game, STATE } from './game.js';
import { Input } from './input.js';
import {
  setPixelRatio, setSpriteZoom, drawSprite, glow, glowStroke, strokePath, strokeCircle, fillDot,
} from './render.js';
import { unlock, toggleMute, getMuted } from './audio.js';
import { settings } from './settings.js';
import { initSettingsUI, openSettings } from './settings-ui.js';
import { initUpgradesUI, openUpgrades } from './upgrades-ui.js';
import { isDialogOpen, padNavigate } from './dialog.js';
import { GamepadInput } from './gamepad.js';
import { planetGL } from './planet-gl.js';
import { drawActions } from './planet-hud.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const planetCanvas = document.getElementById('planet');

const world = { w: window.innerWidth, h: window.innerHeight }; // virtual gameplay field
const screen = { w: window.innerWidth, h: window.innerHeight }; // canvas in CSS px
const view = { top: 0, right: 0, bottom: 0, left: 0 };

// Control layout (screen px), recomputed on resize.
const layout = {
  deckTop: 0,
  landscape: false,
  controlsVisible: true,
  controlsOverlay: false,
  play: { x: 0, y: 0, w: 0, h: 0 },
  steer: { cx: 0, cy: 0, r: 0, zone: { x: 0, y: 0, w: 0, h: 0 } },
  fire: { cx: 0, cy: 0, r: 0, zone: { x: 0, y: 0, w: 0, h: 0 } },
  center: { cx: 0, pauseY: 0, muteY: 0 },
  twinStick: false, // right pad aims (always so in Planet mode)
  // Planet mode's extra buttons: centre + radius
  actions: { boost: { x: 0, y: 0, r: 0 }, weapon: { x: 0, y: 0, r: 0 }, bomb: { x: 0, y: 0, r: 0 } },
};

let controllerConnected = false;
let padIsStandard = false;
let lastDraw = -Infinity; // rAF time of the last rendered frame

// Hidden probe to read safe-area insets (notches, home indicator).
const probe = document.createElement('div');
probe.style.cssText =
  'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
  'padding:env(safe-area-inset-top) env(safe-area-inset-right) ' +
  'env(safe-area-inset-bottom) env(safe-area-inset-left);';
document.body.appendChild(probe);

function resize() {
  // Cap DPR at 2: on a 3x ProMotion screen the extra pixels cost frame time
  // without visible benefit for vector art, and headroom is what keeps us at 120Hz.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // Measure the canvas element (CSS 100dvh) rather than window.innerHeight,
  // which disagrees on mobile and left a gap at the bottom.
  const rect = canvas.getBoundingClientRect();
  const w = Math.round(rect.width) || window.innerWidth;
  const h = Math.round(rect.height) || window.innerHeight;
  // Rotating fires several of these; only reallocate when the size changes.
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  setPixelRatio(dpr);
  lastDraw = -Infinity; // resizing clears the canvas: redraw right away
  screen.w = w; screen.h = h;

  const cs = getComputedStyle(probe);
  view.top = parseFloat(cs.paddingTop) || 0;
  view.right = parseFloat(cs.paddingRight) || 0;
  view.bottom = parseFloat(cs.paddingBottom) || 0;
  view.left = parseFloat(cs.paddingLeft) || 0;

  const isLandscape = w > h;
  layout.landscape = isLandscape;
  layout.controlsVisible = !controllerConnected;
  layout.controlsOverlay = isLandscape && layout.controlsVisible;

  if (isLandscape) {
    // Landscape uses the whole canvas. Safe-area insets still position UI, but
    // not the playable world.
    layout.play.x = 0;
    layout.play.y = 0;
    layout.play.w = w;
    layout.play.h = h;
  } else {
    // Keep portrait gameplay out of safe-area insets. That strip stays plain
    // black instead of hidden play area.
    layout.play.x = view.left;
    layout.play.y = view.top;
    layout.play.w = w - view.left - view.right;
    layout.play.h = h - view.top - view.bottom;
  }

  const place = (b, x, y, r) => { b.x = x; b.y = y; b.r = r; };
  const { boost, weapon, bomb } = layout.actions;

  const emptyZone = { x: -1, y: -1, w: 0, h: 0 };
  if (!layout.controlsVisible) {
    layout.deckTop = h - view.bottom;
    layout.steer.zone = emptyZone;
    layout.fire.zone = emptyZone;
    layout.center.cx = w / 2;
    layout.center.pauseY = -100;
    layout.center.muteY = -100;
    // read-outs only: a controller has buttons for these
    const y = h - view.bottom - 44;
    place(boost, w / 2 - 66, y, 21); place(weapon, w / 2, y, 21); place(bomb, w / 2 + 66, y, 21);
    return;
  }

  // ---- deck / overlay zones ----
  const steerLeft = !settings.swapSides;

  if (isLandscape) {
    // Landscape keeps the playfield full-size and overlays the touch pads in
    // the bottom corners. Zones stay local so normal playfield taps still work.
    layout.deckTop = h - view.bottom;
    const margin = clamp(Math.min(w, h) * 0.08, 28, 52);
    const usableH = h - view.top - view.bottom;
    const r = clamp(Math.min(usableH * 0.24, w * 0.10), 48, 86);
    const cy = h - view.bottom - margin - r;
    const leftCx = view.left + margin + r;
    const rightCx = w - view.right - margin - r;
    const zoneW = r * 2.6;
    const zoneH = r * 2.6;
    const leftZone = { x: leftCx - zoneW / 2, y: cy - zoneH / 2, w: zoneW, h: zoneH };
    const rightZone = { x: rightCx - zoneW / 2, y: cy - zoneH / 2, w: zoneW, h: zoneH };

    layout.steer.zone = steerLeft ? leftZone : rightZone;
    layout.steer.cx = steerLeft ? leftCx : rightCx; layout.steer.cy = cy;
    layout.steer.r = r;

    layout.fire.zone = steerLeft ? rightZone : leftZone;
    layout.fire.cx = steerLeft ? rightCx : leftCx; layout.fire.cy = cy;
    layout.fire.r = clamp(r * 0.9, 44, 78);

    layout.center.cx = w / 2;
    layout.center.pauseY = h - view.bottom - margin - 58;
    layout.center.muteY = h - view.bottom - margin - 18;
    // beside the pads, a short thumb slide away
    const inL = steerLeft ? 1 : -1, sx = layout.steer.cx + inL * (r + 42), fx = layout.fire.cx - inL * (r + 42);
    place(boost, sx, cy + r * 0.45, 26); place(weapon, fx, cy + r * 0.55, 26); place(bomb, fx, cy - r * 0.45, 26);
    return;
  }

  const deckUsable = clamp(h * 0.24, 140, 220); // touch area, excludes home indicator
  const deckH = deckUsable + view.bottom;
  layout.deckTop = h - deckH;
  layout.play.h = layout.deckTop - view.top;

  const centerW = 84;
  const sideW = (w - centerW) / 2;
  const cy = layout.deckTop + deckUsable / 2;
  const fitR = Math.min(sideW, deckUsable) / 2;

  const leftCx = sideW / 2, rightCx = w - sideW / 2;
  const leftZone = { x: 0, y: layout.deckTop, w: sideW, h: deckH };
  const rightZone = { x: w - sideW, y: layout.deckTop, w: sideW, h: deckH };

  layout.steer.zone = steerLeft ? leftZone : rightZone;
  layout.steer.cx = steerLeft ? leftCx : rightCx; layout.steer.cy = cy;
  layout.steer.r = clamp(fitR - 12, 50, 110);

  layout.fire.zone = steerLeft ? rightZone : leftZone;
  layout.fire.cx = steerLeft ? rightCx : leftCx; layout.fire.cy = cy;
  layout.fire.r = clamp(fitR - 16, 44, 92);

  layout.center.cx = w / 2;
  layout.center.pauseY = layout.deckTop + deckUsable * 0.34;
  layout.center.muteY = layout.deckTop + deckUsable * 0.66;
  const br = clamp(deckUsable * 0.12, 17, 25);
  place(boost, w / 2, layout.deckTop + deckUsable * 0.14, br);
  place(weapon, w / 2, layout.deckTop + deckUsable * 0.45, br);
  place(bomb, w / 2, layout.deckTop + deckUsable * 0.76, br);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
resize();

let appliedSwap = settings.swapSides; // relayout trigger when this changes
let appliedLandscape = layout.landscape;

const game = new Game(world);
const input = new Input(canvas, layout);
const gamepad = new GamepadInput();

// Unlock audio on every press until the context is actually running. Touch only
// counts as a user gesture on release, so pointerdown alone left the first run
// silent; unlock() is cheap and self-guards after priming.
for (const type of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(type, unlock);

// UI buttons: pause + mute live in the deck's centre column.
const BTN = 44;
const offscreenRect = () => ({ x: -100, y: -100, w: 0, h: 0 });
// In Planet mode the centre column holds weapons, so pause moves to the corner
// (exactly where the settings gear appears once paused).
const cornerRect = () => ({ x: screen.w - view.right - 14 - BTN, y: view.top + 14, w: BTN, h: BTN });
const pauseRect = () => layout.controlsVisible
  ? game.planetMode ? cornerRect() : ({ x: layout.center.cx - BTN / 2, y: layout.center.pauseY - BTN / 2, w: BTN, h: BTN })
  : offscreenRect();
const muteShown = () => !game.planetMode || game.state === STATE.PAUSED;
const muteRect = () => layout.controlsVisible && muteShown()
  ? ({ x: layout.center.cx - BTN / 2, y: layout.center.muteY - BTN / 2, w: BTN, h: BTN })
  : offscreenRect();

let muted = getMuted();
initSettingsUI({
  onSoundChange: (m) => { muted = m; },
  isRunActive: () => game.state === STATE.PAUSED,
});
initUpgradesUI();
input.addButton(pauseRect, () => {
  if (game.state === STATE.PLAYING || game.state === STATE.PAUSED) game.togglePause();
});
input.addButton(muteRect, () => { unlock(); muted = toggleMute(); });

const actionRect = (name) => () => {
  const b = layout.actions[name], r = b.r + 5;
  return layout.controlsVisible && game.planetMode && game.state === STATE.PLAYING
    ? { x: b.x - r, y: b.y - r, w: r * 2, h: r * 2 } : offscreenRect();
};
input.addButton(actionRect('boost'), () => game.pf.boost());
input.addButton(actionRect('weapon'), () => game.pf.nextWeapon());
input.addButton(actionRect('bomb'), () => game.pf.bomb());

// Auto-pause when tab/app is hidden.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  input.reset(); // releases that happen while hidden are never delivered
  if (game.state === STATE.PLAYING) game.togglePause();
});

// ---------------- loop ----------------
let last = performance.now();
let fps = 60;     // 1 / interval-between-frames (== display refresh when capped)
let workMs = 0;   // time actually spent rendering one frame (the meaningful number)

// Nothing on the menus needs full frame rate, so idle there to save battery.
const MENU_FRAME_MS = 30, DIALOG_FRAME_MS = 100;

function frame(now) {
  requestAnimationFrame(frame); // first, so one bad frame can't end the loop
  const dt = Math.min(CFG.maxFrame, Math.max(0, (now - last) / 1000));
  last = now;
  if (dt > 0) fps += (1 / dt - fps) * 0.1; // smoothed frame rate

  // relayout if the user swapped control sides in settings
  if (settings.swapSides !== appliedSwap) { appliedSwap = settings.swapSides; resize(); }
  // held touches are anchored to where the pads were before rotating
  if (layout.landscape !== appliedLandscape) { appliedLandscape = layout.landscape; input.reset(); }

  input.update();
  const gp = gamepad.poll(dt, now);
  if (gp) padIsStandard = gp.standard;
  if (gamepad.known !== controllerConnected) {
    controllerConnected = gamepad.known;
    input.reset();
    resize();
    game.autofireOn = false; // its on/off pad has just been hidden or shown
    // The pad died or was switched off mid-fight: don't fly on without a pilot.
    if (!controllerConnected && game.state === STATE.PLAYING) game.togglePause();
  }
  const wt0 = performance.now();

  // FOV: world is the play area scaled up by `fov`, so more space is visible.
  const fov = settings.fov;
  const zoom = 1 / fov;
  game.resizeWorld(layout.play.w * fov, layout.play.h * fov);

  const playing = game.state === STATE.PLAYING;
  document.body.classList.toggle('playing', playing);
  layout.twinStick = settings.twinStick || game.planetMode;

  if (playing) {
    game.steer = input.steer;
    if (layout.twinStick) {
      // right stick: fire while touched, in its aimed direction
      input.consumeFireToggles();
      game.firing = input.aim.active;
      game.aimHasDir = input.aim.hasDir;
      if (input.aim.hasDir) game.fireAngle = input.aim.angle;
      else if (game.ship) game.fireAngle = game.ship.angle;
      game.autofireOn = false;
    } else {
      // right pad: each tap flips autofire; shots go where the ship points
      if (input.consumeFireToggles() % 2 === 1) game.autofireOn = !game.autofireOn;
      game.firing = game.autofireOn;
      game.aimHasDir = false;
      if (game.ship) game.fireAngle = game.ship.angle;
    }
    input.consumeMenuTap();
    // controller overrides touch when a stick/button is active
    if (gp) {
      if (gp.lmag > 0) game.steer = { active: true, angle: Math.atan2(gp.ly, gp.lx), thrust: Math.min(1, gp.lmag) };
      if (gp.rmag > 0) { game.firing = true; game.aimHasDir = true; game.fireAngle = Math.atan2(gp.ry, gp.rx); }
      else if (game.planetMode ? gp.planet.fire : gp.fire) { game.firing = true; game.aimHasDir = false; if (game.ship) game.fireAngle = game.ship.angle; }
      if (gp.startEdge) game.togglePause();
    }
    if (game.planetMode) {
      const swap = gp?.planet.swap || (input.consumeDoubleTap('aim') ? 1 : 0);
      if (swap) game.pf.nextWeapon(swap);
      if (gp?.planet.boost || input.consumeDoubleTap('steer')) game.pf.boost();
      if (gp?.planet.bomb) game.pf.bomb();
    }
  } else if (isDialogOpen()) {
    input.consumeFireToggles(); input.consumeMenuTap();
    game.firing = false;
    if (gp) padNavigate(gp.nav);
  } else {
    if (input.consumeMenuTap() > 0) game.tap();
    if (gp?.yEdge) openSettings();
    else if (gp?.xEdge) openUpgrades();
    else if (gp && (gp.startEdge || gp.aEdge)) game.tap(); // start / restart / resume
    input.consumeFireToggles();
    game.firing = false;
  }

  // Split the frame into equal steps no longer than CFG.step. Every frame then
  // moves the world by exactly its own duration; carrying a remainder instead
  // made 120Hz frames advance by 0, 1 or 2 steps at random, which stuttered.
  const steps = Math.max(1, Math.ceil(dt / CFG.step - 0.1));
  if (dt > 0) for (let i = 0; i < steps; i++) game.update(dt / steps);

  const inGame = game.state === STATE.PLAYING || game.state === STATE.PAUSED;
  const minGap = game.state === STATE.PLAYING ? 0 : isDialogOpen() ? DIALOG_FRAME_MS : MENU_FRAME_MS;
  if (now - lastDraw < minGap - 2) return;
  lastDraw = now;

  // ---- draw ----
  // The planet is drawn by WebGL on its own canvas underneath, so leave a hole
  // for it. Menus show it full-screen; in play it stays inside the play area.
  const planet = game.showsPlanet, inGameView = inGame ? layout.play : { x: 0, y: 0, w: screen.w, h: screen.h };
  planetCanvas.style.display = planet ? 'block' : 'none';
  if (planet) planetGL().resize(screen.w, screen.h, canvas.width / screen.w);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, screen.w, screen.h);
  if (planet) ctx.clearRect(inGameView.x, inGameView.y, inGameView.w, inGameView.h);

  game.renderWorld(ctx, zoom, inGameView);
  // HUD only while playing/paused — on title & game-over it's zeros/redundant
  // and clutters the clean start screen (the overlay shows score there).
  if (inGame) game.renderHud(ctx, screen, layout.play, view);
  setSpriteZoom(1);
  if (playing) drawShipIndicator(zoom); // flat modes only: planet has no game.ship

  if (inGame && layout.controlsVisible) drawDeck(playing);
  if (playing && game.planetMode) drawActions(ctx, game.pf, layout.actions, !layout.controlsVisible);

  game.renderOverlay(ctx, screen);
  if (!playing && controllerConnected && !isDialogOpen()) drawControllerHint();
  if (settings.showFps) drawFps();

  // actual render cost this frame (excludes the wait between frames)
  workMs += (performance.now() - wt0 - workMs) * 0.1;
}

// Edge arrow that follows the ship when it's at/near a play-area border
// (where the wrap seam can hide it).
function drawShipIndicator(zoom) {
  if (!game.ship) return;
  const play = layout.play;
  const sx = play.x + game.shake.x + game.ship.x * zoom;
  const sy = play.y + game.shake.y + game.ship.y * zoom;
  const inset = 22;
  const left = play.x + inset, right = play.x + play.w - inset;
  const top = play.y + inset, bottom = play.y + play.h - inset;
  if (sx >= left && sx <= right && sy >= top && sy <= bottom) return; // clearly visible

  const cx = clamp(sx, left, right), cy = clamp(sy, top, bottom);
  const ang = Math.atan2(sy - cy, sx - cx); // points outward toward the ship
  drawSprite(ctx, 'edge', cx, cy, ang, 11, 11, (c) => {
    glow(c, COLORS.thrust, 8);
    c.fillStyle = COLORS.thrust;
    c.beginPath();
    c.moveTo(11, 0); c.lineTo(-6, -7); c.lineTo(-1, 0); c.lineTo(-6, 7);
    c.closePath();
    c.fill();
  });
}

// ---------------- deck chrome ----------------
function drawDeck(playing) {
  if (!layout.controlsOverlay) {
    ctx.beginPath();
    ctx.moveTo(0, layout.deckTop); ctx.lineTo(screen.w, layout.deckTop);
    strokePath(ctx, '#1c1c20');
  }

  drawPad('STEER', layout.steer);
  if (playing && settings.indicator && input.steer.active) {
    drawThumb(input.steer, layout.steer.r, 0.5 + 0.5 * input.steer.thrust);
  }

  const f = layout.fire;
  if (layout.twinStick) {
    // right pad is an aim stick (mirrors the steer pad)
    drawPad('AIM', f);
    if (playing && settings.indicator && input.aim.active) drawThumb(input.aim, f.r, 1);
  } else {
    // fire pad — toggles autofire; lit when ON
    const on = playing && game.autofireOn;
    const col = on ? COLORS.thrust : COLORS.fg;
    const alpha = on ? 1 : (input.fireActive ? 0.85 : 0.55);
    ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.arc(f.cx, f.cy, f.r, 0, TAU);
    if (on || input.fireActive) {
      ctx.fillStyle = on ? 'rgba(34,211,238,0.15)' : 'rgba(244,244,245,0.08)';
      ctx.fill();
    }
    if (on) glowStroke(ctx, col, 3); else strokePath(ctx, col);
    fillDot(ctx, f.cx, f.cy, 5, col);
    deckLabel(on ? 'AUTO ON' : 'FIRE', f.cx, f.cy + f.r + 14);
    ctx.globalAlpha = 1;
  }

  if (playing || !game.planetMode) drawIcon(playing ? 'pause' : 'play', pauseRect());
  if (muteShown()) drawIcon(muted ? 'muted' : 'sound', muteRect());
}

// Static base ring + centre dot.
function drawPad(label, p) {
  ctx.globalAlpha = 0.5;
  strokeCircle(ctx, p.cx, p.cy, p.r, COLORS.dim);
  fillDot(ctx, p.cx, p.cy, 3, COLORS.dim);
  deckLabel(label, p.cx, p.cy + p.r + 14);
  ctx.globalAlpha = 1;
}

// Line from the pad centre to the finger, with a knob clamped to the ring.
function drawThumb(st, r, alpha) {
  const dx = st.x - st.ox, dy = st.y - st.oy;
  const k = Math.min(1, r / (Math.hypot(dx, dy) || 1));
  const kx = st.ox + dx * k, ky = st.oy + dy * k;
  ctx.beginPath(); ctx.moveTo(st.ox, st.oy); ctx.lineTo(kx, ky);
  glowStroke(ctx, COLORS.thrust, 3, alpha);
  ctx.globalAlpha = alpha;
  fillDot(ctx, kx, ky, 10, COLORS.thrust);
  ctx.globalAlpha = 1;
}

function deckLabel(text, x, y) {
  ctx.fillStyle = COLORS.dim;
  ctx.font = '700 11px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function drawControllerHint() {
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = COLORS.life;
  ctx.font = '700 12px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  // Button letters only mean something on a standard mapping.
  const hint = padIsStandard ? 'Y/△ settings  ·  X/□ upgrades' : 'CONTROLLER CONNECTED';
  ctx.fillText(hint, screen.w / 2, screen.h - 24 - view.bottom);
  ctx.globalAlpha = 1;
}

function drawFps() {
  // "work" is what our code costs per frame; if it's well under the refresh
  // budget (8.3ms for 120Hz) yet FPS stays 60, the cap is iOS/WebKit, not us.
  const txt = Math.round(fps) + ' FPS · work ' + workMs.toFixed(1) + 'ms';
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = fps >= 90 ? COLORS.thrust : COLORS.dim;
  ctx.font = '700 13px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(txt, screen.w / 2, view.top + 10);
  ctx.globalAlpha = 1;
}

const ICONS = {
  pause(c) { c.fillRect(-8, -9, 5, 18); c.fillRect(3, -9, 5, 18); },
  play(c) {
    c.beginPath();
    c.moveTo(-6, -9); c.lineTo(10, 0); c.lineTo(-6, 9);
    c.closePath(); c.fill();
  },
  speaker(c) {
    c.beginPath();
    c.moveTo(-9, -4); c.lineTo(-4, -4); c.lineTo(1, -9);
    c.lineTo(1, 9); c.lineTo(-4, 4); c.lineTo(-9, 4);
    c.closePath(); c.fill();
    c.beginPath();
  },
  muted(c) {
    ICONS.speaker(c);
    c.moveTo(5, -6); c.lineTo(13, 6);
    c.moveTo(13, -6); c.lineTo(5, 6);
    c.stroke();
  },
  sound(c) {
    ICONS.speaker(c);
    c.arc(4, 0, 5, -0.7, 0.7);
    c.moveTo(4 + 9 * Math.cos(0.7), -9 * Math.sin(0.7));
    c.arc(4, 0, 9, -0.7, 0.7);
    c.stroke();
  },
};

function drawIcon(name, r) {
  ctx.globalAlpha = 0.8;
  drawSprite(ctx, name, r.x + r.w / 2, r.y + r.h / 2, 0, 15, 11, (c) => {
    glow(c, COLORS.fg, 4);
    c.fillStyle = c.strokeStyle = COLORS.fg;
    c.lineWidth = 2;
    ICONS[name](c);
  });
  ctx.globalAlpha = 1;
}

requestAnimationFrame(frame);

// ---------------- PWA service worker ----------------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline-first; ignore */ });
  });
}
