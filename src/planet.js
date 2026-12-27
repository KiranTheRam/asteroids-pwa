// Planet mode: a Super Stardust-style spherical playfield.
// Entities live on a unit sphere (position = 3D unit vector). The camera is
// locked above the ship looking at the planet centre, so the ship stays centred
// and the world rotates beneath it. The front hemisphere is drawn; the far side
// is hidden behind the limb. Progression (score/lives/combo/power-ups/minerals)
// is shared with the 2D Game via the `g` reference.
import { CFG, COLORS, POWERUPS, TAU, rand, randInt, clamp, compact } from './config.js';
import { sfx } from './audio.js';
import { settings, DEFAULTS } from './settings.js';
import {
  glow, glowStroke, drawSprite, setSpriteZoom, tracePoly, strokePath, strokeCircle, fillDot,
  drawShip, drawMine, drawHunter, drawSniper, drawWell, drawPowerup, drawReticle,
} from './render.js';

// ---- vec3 helpers ----
const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
const NORTH = [0, 1, 0];

// Rodrigues rotation of v around unit axis by angle.
function rotAxis(v, axis, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), d = V.dot(axis, v);
  const cr = V.cross(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}
const tangent = (p, v) => V.sub(v, V.scale(p, V.dot(v, p)));
const signedAngle = (n, a, b) => Math.atan2(V.dot(V.cross(a, b), n), V.dot(a, b));

// Move an entity with tangent angular velocity e.v along its great circle.
// Runs for every entity and particle each step, so it works in place.
function moveP(e, dt) {
  const p = e.p, v = e.v;
  const sp = Math.hypot(v[0], v[1], v[2]);
  if (sp < 1e-6) return;
  const c = Math.cos(sp * dt), s = Math.sin(sp * dt);
  for (let i = 0; i < 3; i++) {
    const pi = p[i], ti = v[i] / sp;
    p[i] = pi * c + ti * s;
    v[i] = ti * c - pi * s;
  }
  // renormalise so rounding can't lift it off the sphere or untangent v
  const l = Math.hypot(p[0], p[1], p[2]);
  p[0] /= l; p[1] /= l; p[2] /= l;
  const d = v[0] * p[0] + v[1] * p[1] + v[2] * p[2];
  v[0] -= p[0] * d; v[1] -= p[1] * d; v[2] -= p[2] * d;
  const k = sp / Math.hypot(v[0], v[1], v[2]);
  v[0] *= k; v[1] *= k; v[2] *= k;
}

// Carry a tangent direction u along the same great-circle step moveP takes, so
// it keeps its angle to the path instead of being re-derived at the new point.
function transport(u, p, v, dt) {
  const sp = V.len(v);
  if (sp < 1e-6) return u;
  const t = V.scale(v, 1 / sp), k = V.dot(u, t);
  const c = Math.cos(sp * dt), s = Math.sin(sp * dt);
  return V.add(u, V.sub(V.scale(t, k * (c - 1)), V.scale(p, k * s)));
}

// Camera basis at p: zc points to viewer, xc = screen right, yc = screen up.
function cameraBasis(p, upHint = NORTH) {
  let up = tangent(p, upHint);
  if (V.len(up) < 1e-3) up = tangent(p, [1, 0, 0]);
  up = V.norm(up);
  const zc = [...p];
  const xc = V.norm(V.cross(up, zc));
  const yc = V.cross(zc, xc);
  return { xc, yc, zc };
}
// Screen angle (canvas coords, y-down) -> world tangent direction at the ship.
function screenDir(angle, cam) {
  return V.norm(V.add(V.scale(cam.xc, Math.cos(angle)), V.scale(cam.yc, -Math.sin(angle))));
}

const PC = {
  front: 0.015,
  shipTurn: 5.5, shipAccel: 2.4, shipMax: 1.5, shipFriction: 0.5, shipAng: 0.05, invuln: 2.5,
  bulletSpeed: 3.2, bulletLife: 0.7, bulletAng: 0.014, maxBullets: 26,
  astAng: [0.12, 0.075, 0.045], astSpeed: [0.22, 0.34, 0.48], astBase: 4,
  hunterAng: 0.045, hunterAccel: 1.9, hunterMax: 1.05, hunterEvery: [10, 18], hunterMin: 2,
  mineAng: 0.05, mineDrift: 0.12, mineTrigger: 0.10, mineEvery: [12, 22],
  sniperAng: 0.06, sniperSpeed: 0.22, sniperHp: 2, sniperCharge: 1.3, sniperBulletSpeed: 2.6, sniperEvery: [18, 30], sniperMin: 3,
  ufoAng: 0.055, ufoSpeed: 0.5, ufoFire: 1.4, ufoBulletSpeed: 1.9, ufoEvery: [14, 26], ufoMin: 2,
  gravEvery: [16, 30], gravAng: 0.55, gravForce: 2.2, gravLife: 9,
  puAng: 0.055, puLife: 9, dropChance: 0.16, explosiveAng: 0.30,
  slowFactor: 0.4, homingTurn: 3.6, comboWindow: 2.2,
  crystalShards: 3, crystalSpeed: 1.7, iceShards: 4, maxAsteroids: 160,
};

// Latitude/longitude grid as polylines of unit vectors.
const GRID = [];
{
  const at = (la, lo) => [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)];
  for (const deg of [-60, -30, 0, 30, 60]) {
    GRID.push(Array.from({ length: 49 }, (_, i) => at(deg * Math.PI / 180, (i / 48) * TAU)));
  }
  for (let k = 0; k < 12; k++) {
    GRID.push(Array.from({ length: 25 }, (_, i) => at((i / 24 - 0.5) * Math.PI, (k / 12) * TAU)));
  }
}

export class PlanetField {
  constructor(game) {
    this.g = game;
    this.q = { sx: 0, sy: 0, cz: 0 }; // scratch result of _project
    // empty until start()
    this.ship = null;
    this.asteroids = []; this.bullets = []; this.hunters = []; this.mines = [];
    this.snipers = []; this.ufos = []; this.wells = []; this.powerups = []; this.particles = [];
  }

  start() {
    this.ship = { p: [0, 0, 1], h: [0, 1, 0], v: [0, 0, 0], ang: PC.shipAng, invuln: PC.invuln, thrust: false, puff: 0 };
    this.cam = cameraBasis(this.ship.p);
    this.asteroids = [];
    this.bullets = [];
    this.hunters = [];
    this.mines = [];
    this.snipers = [];
    this.ufos = [];
    this.wells = [];
    this.powerups = [];
    this.particles = [];
    this.fireCd = 0;
    this.comboTimer = 0;
    this.noAsteroidTimer = 0;
    this.hunterTimer = rand(...PC.hunterEvery);
    this.mineTimer = rand(...PC.mineEvery);
    this.sniperTimer = rand(...PC.sniperEvery);
    this.ufoTimer = rand(...PC.ufoEvery);
    this.gravTimer = rand(...PC.gravEvery);
    this.g.grantStartShield(PC.invuln);
    this._startWave(1);
  }

  // A random surface point at least `minAng` away from the ship.
  _spawnPoint(minAng = 1.1) {
    for (let i = 0; i < 40; i++) {
      const u = rand(-1, 1), t = rand(0, TAU), r = Math.sqrt(1 - u * u);
      const p = [r * Math.cos(t), u, r * Math.sin(t)];
      if (V.dot(p, this.ship.p) < Math.cos(minAng)) return p;
    }
    return V.norm(V.scale(this.ship.p, -1)); // fallback: antipode
  }

  _randTangent(p) {
    const a = rand(0, TAU);
    const cam = cameraBasis(p);
    return V.norm(V.add(V.scale(cam.xc, Math.cos(a)), V.scale(cam.yc, Math.sin(a))));
  }

  _startWave(n) {
    this.g.wave = n;
    this.noAsteroidTimer = 0;
    const count = PC.astBase + (n - 1);
    for (let i = 0; i < count; i++) this._spawnAsteroid(0, this._spawnPoint());
    this.g.waveBanner = 1.6;
    sfx.wave();
  }

  _spawnAsteroid(tier, p, kind = null) {
    if (this.asteroids.length >= PC.maxAsteroids) return null; // never let counts explode
    const n = randInt(9, 13);
    const verts = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, r = rand(0.72, 1.12);
      verts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    const a = {
      p, tier, ang: PC.astAng[tier], score: CFG.astTiers[tier].score,
      v: V.scale(this._randTangent(p), PC.astSpeed[tier] * rand(0.8, 1.2)),
      rot: rand(0, TAU), spin: rand(-1, 1) * 0.8, verts, kind, hp: 1, volatile: false, dead: false,
    };
    if (tier === 0) {
      if (this.g.flags.explosive && Math.random() < CFG.explosiveChance) a.volatile = true;
      else this._assignType(a);
    }
    this.asteroids.push(a);
    return a;
  }

  _assignType(a) {
    if (Math.random() >= CFG.asteroidTypeChance) return;
    const types = [];
    const f = this.g.flags;
    if (f.crystal) types.push('crystal');
    if (f.iron) types.push('iron');
    if (f.ice) types.push('ice');
    if (f.parasite) types.push('parasite');
    if (!types.length) return;
    a.kind = types[randInt(0, types.length - 1)];
    if (a.kind === 'iron') a.hp = 2;
  }

  // ---------------- update ----------------
  update(dt) {
    const g = this.g;
    if (g.waveBanner > 0) g.waveBanner -= dt;
    for (const k of ['rapid', 'spread', 'shield', 'pierce', 'homing', 'slow']) g.pu[k] = Math.max(0, g.pu[k] - dt);
    if (g.flags.combo && this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) { g.comboCount = 0; g.mult = 1; }
    }
    const hdt = g.pu.slow > 0 ? dt * PC.slowFactor : dt;

    this._updateShip(dt);
    this._fireStep(dt);

    for (const b of this.bullets) {
      const dtb = b.enemy ? hdt : dt;
      if (b.homing && !b.enemy) this._homeBullet(b, dtb);
      moveP(b, dtb); b.life -= dtb;
    }
    this.bullets = this.bullets.filter((b) => b.life > 0);

    for (const a of this.asteroids) { moveP(a, hdt); a.rot += a.spin * hdt; }
    for (const p of this.powerups) { moveP(p, dt); p.life -= dt; }
    this.powerups = this.powerups.filter((p) => p.life > 0);

    if (g.flags.gravity) this._updateWells(dt);
    this._updateEnemies(dt, hdt);
    this._updateParticles(dt);

    this._collisions();

    if (g.lives > 0) this._advanceWaveIfClear(hdt);
  }

  _advanceWaveIfClear(dt) {
    this.asteroids = this.asteroids.filter((a) => {
      return !a.dead
        && Array.isArray(a.p) && Array.isArray(a.v)
        && a.p.every(Number.isFinite) && a.v.every(Number.isFinite);
    });

    const clear = this.asteroids.length === 0;
    const visible = !clear && this.asteroids.some((a) => V.dot(a.p, this.ship.p) > -a.ang);

    if (clear || (!visible && (this.noAsteroidTimer += dt) >= CFG.waveStragglerGrace)) {
      this.asteroids = [];
      this.noAsteroidTimer = 0;
      this.g.lives = Math.min(this.g.maxLives, this.g.lives + 1); // replenish 1 per wave
      this._startWave(this.g.wave + 1);
      return;
    }

    if (visible) this.noAsteroidTimer = 0;
  }

  _updateShip(dt) {
    const s = this.ship, g = this.g;
    s.thrust = false;
    if (g.steer.active && g.steer.thrust > 0) {
      const des = screenDir(g.steer.angle, this.cam);
      const turn = PC.shipTurn * settings.turn * dt;
      const delta = clamp(signedAngle(s.p, s.h, des), -turn, turn);
      s.h = V.norm(tangent(s.p, rotAxis(s.h, s.p, delta)));
      s.v = V.add(s.v, V.scale(s.h, PC.shipAccel * settings.thruster * g.steer.thrust * dt));
      s.thrust = g.steer.thrust > 0.15;
    }
    s.v = V.scale(s.v, Math.pow(PC.shipFriction, dt));
    const sp = V.len(s.v);
    const max = PC.shipMax * (this.g.rlShipSpeed / CFG.shipMaxSpeed);
    if (sp > max) s.v = V.scale(s.v, max / sp);
    // The camera rides along with the ship. Re-aiming it at north every frame
    // made the view flip (and trap the ship) at the poles.
    const up = transport(this.cam.yc, s.p, s.v, dt);
    s.h = transport(s.h, s.p, s.v, dt);
    moveP(s, dt);
    s.h = V.norm(tangent(s.p, s.h));
    this.cam = cameraBasis(s.p, up);
    if (s.invuln > 0) s.invuln -= dt;
    if (s.thrust && (s.puff -= dt) <= 0) {
      s.puff = 0.05;
      this._burst(s.p, V.scale(s.h, -1), 2, COLORS.thrust, 0.5, 0.3);
      sfx.thrust();
    }
  }

  _fireStep(dt) {
    const g = this.g;
    this.fireCd = Math.max(0, this.fireCd - dt);
    if (!g.firing || this.fireCd > 0) return;
    const dir = g.aimHasDir ? screenDir(g.fireAngle, this.cam) : this.ship.h;
    this._fire(dir);
  }

  _fire(dir) {
    const g = this.g, s = this.ship;
    const playerBullets = this.bullets.reduce((n, b) => n + (b.enemy ? 0 : 1), 0);
    if (playerBullets >= PC.maxBullets) return;
    this.fireCd = g.pu.rapid > 0 ? CFG.rapidCooldown : this.g.rlFireCooldown;
    const speed = PC.bulletSpeed * (this.g.rlBulletSpeed / CFG.bulletSpeed);
    const dirs = g.pu.spread > 0
      ? [dir, rotAxis(dir, s.p, -0.22), rotAxis(dir, s.p, 0.22)]
      : [dir];
    for (const d of dirs.slice(0, PC.maxBullets - playerBullets)) {
      this.bullets.push({
        p: [...s.p], v: V.scale(V.norm(tangent(s.p, d)), speed), life: PC.bulletLife,
        ang: PC.bulletAng, pierce: g.pu.pierce > 0, homing: g.pu.homing > 0, enemy: false, color: null,
      });
    }
    sfx.fire();
  }

  _homeBullet(b, dt) {
    let best = null, bd = -2;
    const consider = (t) => { const d = V.dot(t.p, b.p); if (d > bd) { bd = d; best = t; } };
    for (const a of this.asteroids) consider(a);
    for (const h of this.hunters) consider(h);
    for (const u of this.ufos) consider(u);
    for (const sn of this.snipers) consider(sn);
    if (!best) return;
    const speed = V.len(b.v), cur = V.norm(b.v);
    const des = V.norm(tangent(b.p, V.sub(best.p, b.p)));
    const delta = clamp(signedAngle(b.p, cur, des), -PC.homingTurn * dt, PC.homingTurn * dt);
    b.v = V.scale(V.norm(tangent(b.p, rotAxis(cur, b.p, delta))), speed);
  }

  _updateWells(dt) {
    this.gravTimer -= dt;
    if (this.gravTimer <= 0) {
      this.wells.push({ p: this._spawnPoint(0.6), ang: PC.gravAng, life: PC.gravLife, t: 0 });
      this.gravTimer = rand(...PC.gravEvery);
    }
    for (const wl of this.wells) { wl.life -= dt; wl.t += dt; }
    this.wells = this.wells.filter((wl) => wl.life > 0);

    // Drifting hazards have no friction, so cap what a well can add to them.
    const pull = (e, cap) => {
      const limit = Math.max(V.len(e.v), cap);
      for (const wl of this.wells) {
        const c = clamp(V.dot(wl.p, e.p), -1, 1);
        const ang = Math.acos(c);
        if (ang > wl.ang || ang < 1e-3) continue;
        const dir = V.norm(tangent(e.p, V.sub(wl.p, e.p)));
        e.v = V.add(e.v, V.scale(dir, PC.gravForce * (1 - ang / wl.ang) * dt));
      }
      const sp = V.len(e.v);
      if (sp > limit) e.v = V.scale(e.v, limit / sp);
    };
    if (!this.wells.length) return;
    pull(this.ship, Infinity);
    for (const a of this.asteroids) pull(a, PC.astSpeed[a.tier] * 2.5);
    for (const h of this.hunters) pull(h, PC.hunterMax);
    for (const m of this.mines) pull(m, PC.mineDrift * 4);
  }

  _updateEnemies(dt, hdt) {
    const g = this.g, s = this.ship;

    if (g.flags.hunter) {
      this.hunterTimer -= dt;
      if (this.hunterTimer <= 0 && g.wave >= PC.hunterMin) {
        this.hunters.push({ p: this._spawnPoint(0.9), v: [0, 0, 0], ang: PC.hunterAng, dead: false });
        this.hunterTimer = rand(...PC.hunterEvery);
      }
      for (const h of this.hunters) {
        const des = V.norm(tangent(h.p, V.sub(s.p, h.p)));
        h.v = V.add(h.v, V.scale(des, PC.hunterAccel * hdt));
        const sp = V.len(h.v); if (sp > PC.hunterMax) h.v = V.scale(h.v, PC.hunterMax / sp);
        moveP(h, hdt);
      }
    }

    if (g.flags.mine) {
      this.mineTimer -= dt;
      if (this.mineTimer <= 0) {
        const p = this._spawnPoint(0.7);
        this.mines.push({ p, v: V.scale(this._randTangent(p), PC.mineDrift), ang: PC.mineAng, t: rand(0, TAU), dead: false });
        this.mineTimer = rand(...PC.mineEvery);
      }
      for (const m of this.mines) { moveP(m, hdt); m.t += hdt * 4; }
    }

    if (g.flags.sniper) {
      this.sniperTimer -= dt;
      if (this.sniperTimer <= 0 && this.snipers.length === 0 && g.wave >= PC.sniperMin) {
        const p = this._spawnPoint(1.2);
        this.snipers.push({ p, v: V.scale(this._randTangent(p), PC.sniperSpeed), ang: PC.sniperAng, hp: PC.sniperHp, charge: 0, dead: false });
        this.sniperTimer = rand(...PC.sniperEvery);
        sfx.ufo();
      }
      for (const sn of this.snipers) {
        moveP(sn, hdt); sn.charge += hdt;
        if (sn.charge >= PC.sniperCharge) {
          sn.charge = 0;
          const dir = V.norm(tangent(sn.p, V.sub(s.p, sn.p)));
          this.bullets.push({ p: [...sn.p], v: V.scale(dir, PC.sniperBulletSpeed), life: 2.4, ang: PC.bulletAng, enemy: true, color: COLORS.sniper });
          sfx.ufoFire();
        }
      }
    }

    // UFO exists in all planet runs (part of the base game)
    this.ufoTimer -= hdt;
    if (this.ufoTimer <= 0 && this.ufos.length === 0 && g.wave >= PC.ufoMin) {
      const p = this._spawnPoint(1.0);
      this.ufos.push({ p, v: V.scale(this._randTangent(p), PC.ufoSpeed), ang: PC.ufoAng, fire: PC.ufoFire, dead: false });
      this.ufoTimer = rand(...PC.ufoEvery);
      sfx.ufo();
    }
    for (const u of this.ufos) {
      moveP(u, hdt); u.fire -= hdt;
      if (u.fire <= 0) {
        u.fire = PC.ufoFire;
        const dir = V.norm(tangent(u.p, V.sub(s.p, u.p)));
        const jitter = rotAxis(dir, u.p, rand(-0.15, 0.15));
        this.bullets.push({ p: [...u.p], v: V.scale(V.norm(tangent(u.p, jitter)), PC.ufoBulletSpeed), life: 3, ang: PC.bulletAng, enemy: true, color: COLORS.ufoBullet });
        sfx.ufoFire();
      }
    }

    this.hunters = this.hunters.filter((e) => !e.dead);
    this.mines = this.mines.filter((e) => !e.dead);
    this.snipers = this.snipers.filter((e) => !e.dead);
    this.ufos = this.ufos.filter((e) => !e.dead);
  }

  // ---------------- particles ----------------
  _burst(p, biasDir, n, color, spread, life = 0.6) {
    for (let i = 0; i < n && this.particles.length < CFG.maxParticles; i++) {
      let dir = this._randTangent(p);
      if (biasDir) dir = V.norm(V.add(V.scale(V.norm(tangent(p, biasDir)), 0.7), V.scale(dir, 0.6)));
      this.particles.push({ p: [...p], v: V.scale(dir, spread * rand(0.4, 1)), life: life * rand(0.6, 1), maxLife: life, color });
    }
  }

  _updateParticles(dt) {
    const drag = Math.pow(0.2, dt);
    for (const pt of this.particles) {
      moveP(pt, dt);
      pt.v[0] *= drag; pt.v[1] *= drag; pt.v[2] *= drag;
      pt.life -= dt;
    }
    compact(this.particles, (pt) => pt.life <= 0);
  }

  // ---------------- scoring / power-ups / damage ----------------
  _award(points) { this.g._award(points); this.comboTimer = PC.comboWindow; }

  _drop(p) {
    if (Math.random() > PC.dropChance) return;
    const type = Math.random() < CFG.lifeDropChance
      ? 'life'
      : this.g.pool[randInt(0, this.g.pool.length - 1)];
    this.powerups.push({ p: [...p], v: V.scale(this._randTangent(p), 0.05), ang: PC.puAng, type, life: PC.puLife, rot: 0 });
  }

  _apply(type) {
    const def = POWERUPS[type];
    if (def.instant) {
      if (type === 'bomb') this._bomb();
      else if (type === 'life') this.g.lives = Math.min(this.g.maxLives, this.g.lives < 3 ? 3 : this.g.lives + 1);
    } else this.g.pu[type] = def.duration * this.g.rlPuMult;
    this._burst(this.ship.p, null, 16, def.color, 0.9);
    sfx.powerup();
  }

  _bomb() {
    this.g.shake.add(22); sfx.explode(1.6);
    for (const a of [...this.asteroids]) { if (!a.dead) { a.dead = true; this._award(a.score); this._burst(a.p, null, 10, COLORS.bomb, 1.0); } }
    this.asteroids = this.asteroids.filter((a) => !a.dead);
    const wipe = (list, score, color) => { for (const e of list) { if (!e.dead) { e.dead = true; this._award(score); this._burst(e.p, null, 12, color, 1.0); } } };
    wipe(this.ufos, CFG.ufoScore, COLORS.ufo);
    wipe(this.hunters, CFG.hunterScore, COLORS.hunter);
    wipe(this.snipers, CFG.sniperScore, COLORS.sniper);
    wipe(this.mines, CFG.mineScore, COLORS.mine);
    this.ufos = this.ufos.filter((e) => !e.dead);
    this.hunters = this.hunters.filter((e) => !e.dead);
    this.snipers = this.snipers.filter((e) => !e.dead);
    this.mines = this.mines.filter((e) => !e.dead);
  }

  _breakShield() {
    this.g.pu.shield = 0; this.ship.invuln = 1.2;
    this._burst(this.ship.p, null, 22, COLORS.shield, 1.1);
    this.g.shake.add(8); sfx.explode(0.8);
  }

  _hurt() {
    if (this.g.pu.shield > 0) { this._breakShield(); return; }
    this._burst(this.ship.p, null, 28, COLORS.fg, 1.3);
    const dead = this.g.planetDamage();
    if (!dead) {
      this.ship.v = [0, 0, 0];
      this.ship.invuln = PC.invuln;
      this.g.grantStartShield(PC.invuln);
    }
  }

  _destroyAsteroid(a) {
    if (a.dead) return;
    if (a.kind === 'iron' && a.hp > 1) { a.hp--; this._burst(a.p, null, 6, COLORS.iron, 0.5); this.g.shake.add(2); sfx.explode(0.5); return; }
    a.dead = true;
    this._award(a.score);
    sfx.explode(1 - a.tier * 0.3);
    this._drop(a.p);

    if (a.volatile && this.g.flags.explosive) {
      this._burst(a.p, null, 24, COLORS.volatile, 1.4); this.g.shake.add(12);
      for (const o of this.asteroids) if (!o.dead && V.dot(o.p, a.p) > Math.cos(PC.explosiveAng)) this._destroyAsteroid(o);
      return;
    }
    if (a.kind === 'crystal' && a.tier < 2) {
      this._burst(a.p, null, 16, COLORS.crystal, 1.1); this.g.shake.add(5);
      for (let i = 0; i < PC.crystalShards; i++) { const c = this._spawnAsteroid(a.tier + 1, [...a.p], 'crystal'); if (c) c.v = V.scale(c.v, PC.crystalSpeed); }
      return;
    }
    if (a.kind === 'ice' && a.tier < 2) {
      // Shatter once into terminal tier-2 shards. The guard is essential: the
      // shards are tier 2, so they fall through to the normal (no-split) path
      // and don't re-shatter — otherwise every ice kill breeds 4 more forever.
      this._burst(a.p, null, 18, COLORS.ice, 0.9); this.g.shake.add(4);
      for (let i = 0; i < PC.iceShards; i++) { const c = this._spawnAsteroid(2, [...a.p], 'ice'); if (c) c.score = CFG.iceShardScore; }
      return;
    }
    if (a.kind === 'parasite') {
      this._burst(a.p, null, 14, COLORS.parasite, 1.0); this.g.shake.add(5);
      if (this.g.flags.hunter) this.hunters.push({ p: [...a.p], v: [0, 0, 0], ang: PC.hunterAng, dead: false });
      if (a.tier < 2) for (let i = 0; i < 2; i++) this._spawnAsteroid(a.tier + 1, [...a.p]);
      return;
    }
    this._burst(a.p, null, 12 + a.tier * 2, COLORS.fg, 1 - a.tier * 0.2 + 0.3);
    this.g.shake.add(6 - a.tier * 1.5);
    if (a.tier < 2) for (let i = 0; i < 2; i++) this._spawnAsteroid(a.tier + 1, [...a.p]);
  }

  _collisions() {
    const near = (a, b) => V.dot(a.p, b.p) > Math.cos(a.ang + b.ang);
    const s = this.ship, g = this.g;

    // player bullets vs asteroids
    for (const b of this.bullets) {
      if (b.enemy || b.life <= 0) continue;
      const n = this.asteroids.length;
      for (let i = 0; i < n; i++) {
        const a = this.asteroids[i];
        if (!a.dead && near(b, a) && g._strike(b, a)) { this._destroyAsteroid(a); if (b.life <= 0) break; }
      }
    }
    this.asteroids = this.asteroids.filter((a) => !a.dead);

    // player bullets vs enemies
    const hitEnemy = (list, score, color, big) => {
      for (const b of this.bullets) {
        if (b.enemy || b.life <= 0) continue;
        for (const e of list) {
          if (e.dead || b.life <= 0 || !near(b, e) || !g._strike(b, e)) continue;
          if (e.hp && e.hp > 1) { e.hp--; this._burst(e.p, null, 6, color, 0.7); continue; }
          e.dead = true; this._award(score); this._burst(e.p, null, big ? 22 : 16, color, big ? 1.3 : 1.0);
          this.g.shake.add(big ? 10 : 6); sfx.explode(big ? 1.3 : 0.8); this._drop(e.p);
        }
      }
    };
    hitEnemy(this.ufos, CFG.ufoScore, COLORS.ufo, true);
    hitEnemy(this.hunters, CFG.hunterScore, COLORS.hunter, false);
    hitEnemy(this.snipers, CFG.sniperScore, COLORS.sniper, true);
    for (const b of this.bullets) { // mines: shooting is safe
      if (b.enemy || b.life <= 0) continue;
      for (const m of this.mines) {
        if (!m.dead && near(b, m)) { if (!b.pierce) b.life = 0; m.dead = true; this._award(CFG.mineScore); this._burst(m.p, null, 18, COLORS.mine, 1.1); this.g.shake.add(7); sfx.explode(0.9); }
      }
    }
    this.ufos = this.ufos.filter((e) => !e.dead);
    this.hunters = this.hunters.filter((e) => !e.dead);
    this.snipers = this.snipers.filter((e) => !e.dead);
    this.mines = this.mines.filter((e) => !e.dead);

    // power-up pickup (even while invulnerable)
    for (const p of this.powerups) if (p.life > 0 && near(s, p)) { p.life = 0; this._apply(p.type); }

    if (s.invuln > 0) return;

    for (const b of this.bullets) if (b.enemy && b.life > 0 && near(b, s)) { b.life = 0; this._hurt(); return; }
    for (const a of this.asteroids) if (near(s, a)) { if (this.g.pu.shield > 0) { this._destroyAsteroid(a); this.asteroids = this.asteroids.filter((x) => !x.dead); } this._hurt(); return; }
    for (const [list, score, color] of [[this.ufos, CFG.ufoScore, COLORS.ufo],
      [this.snipers, CFG.sniperScore, COLORS.sniper], [this.hunters, CFG.hunterScore, COLORS.hunter]]) {
      for (const e of list) if (!e.dead && near(s, e)) {
        if (this.g.pu.shield > 0) { e.dead = true; this._award(score); this._burst(e.p, null, 16, color, 1.0); }
        this._hurt(); return;
      }
    }
    for (const m of this.mines) {
      if (!m.dead && V.dot(s.p, m.p) > Math.cos(PC.mineTrigger + s.ang)) {
        m.dead = true; this._burst(m.p, null, 22, COLORS.mine, 1.2); this.g.shake.add(12); sfx.explode(1.0); this._hurt(); return;
      }
    }
  }

  // ---------------- render ----------------
  render(ctx, play, shake) {
    setSpriteZoom(1);
    // The FOV slider zooms the globe; its default gives a 0.42 fit.
    const R = 0.42 * Math.min(play.w, play.h) * (DEFAULTS.fov / settings.fov);
    const cx = play.x + play.w / 2 + shake.x;
    const cy = play.y + play.h / 2 + shake.y;
    this.R = R; this.cx = cx; this.cy = cy;

    ctx.save();
    ctx.beginPath(); ctx.rect(play.x, play.y, play.w, play.h); ctx.clip();

    // planet body + limb
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU);
    ctx.fillStyle = '#070709'; ctx.fill();
    glowStroke(ctx, COLORS.well, 2, 0.7);
    this._drawGrid(ctx);

    for (const wl of this.wells) {
      const q = this._project(wl.p);
      if (q) drawWell(ctx, q.sx, q.sy, wl.ang * this._depth(q), clamp(wl.life / PC.gravLife, 0, 1), wl.t);
    }
    for (const p of this.powerups) {
      if (p.life < 2.5 && Math.floor(p.life * 8) % 2 === 0) continue; // about to vanish
      const q = this._project(p.p);
      if (q) drawPowerup(ctx, q.sx, q.sy, this._px(p.ang, q), p.type, POWERUPS[p.type]);
    }
    for (const a of this.asteroids) this._drawAsteroid(ctx, a);
    for (const m of this.mines) {
      const q = this._project(m.p);
      if (q) drawMine(ctx, q.sx, q.sy, this._px(m.ang, q), m.t * 2);
    }
    for (const h of this.hunters) {
      const q = this._project(h.p);
      if (q) drawHunter(ctx, q.sx, q.sy, this._px(h.ang, q), this._screenAngle(h.v));
    }
    for (const u of this.ufos) this._drawUfo(ctx, u);
    for (const sn of this.snipers) {
      const q = this._project(sn.p);
      if (q) drawSniper(ctx, q.sx, q.sy, this._px(sn.ang, q));
    }
    for (const b of this.bullets) this._drawBullet(ctx, b);
    for (const pt of this.particles) this._drawParticle(ctx, pt);

    const s = this.ship, r = PC.shipAng * R * 1.1;
    if (!(s.invuln > 0 && Math.floor(s.invuln * 10) % 2 === 0)) { // blink while invulnerable
      drawShip(ctx, cx, cy, r, this._screenAngle(s.h), s.thrust, this.g.pu.shield > 0);
      if (this.g.firing && this.g.aimHasDir) drawReticle(ctx, cx, cy, r, this.g.fireAngle);
    }

    ctx.restore();
  }

  // Screen position of a surface point, or null when it is behind the limb.
  // Returns a shared scratch object: read it before projecting again.
  _project(p) {
    const cz = V.dot(p, this.cam.zc);
    if (cz <= PC.front) return null;
    const q = this.q;
    q.sx = this.cx + V.dot(p, this.cam.xc) * this.R;
    q.sy = this.cy - V.dot(p, this.cam.yc) * this.R;
    q.cz = cz;
    return q;
  }

  _screenAngle(v) { return Math.atan2(-V.dot(v, this.cam.yc), V.dot(v, this.cam.xc)); }

  // Pixels per radian of entity size, shrinking toward the limb.
  _depth(q) { return this.R * (0.4 + 0.6 * q.cz); }
  // Whole-pixel radius, so cached sprites are shared between depths.
  _px(ang, q) { return Math.max(2, Math.round(ang * this._depth(q))); }

  _drawGrid(ctx) {
    ctx.beginPath();
    for (const line of GRID) {
      let pen = false;
      for (const p of line) {
        const q = this._project(p);
        if (q) { if (pen) ctx.lineTo(q.sx, q.sy); else ctx.moveTo(q.sx, q.sy); }
        pen = !!q;
      }
    }
    ctx.strokeStyle = '#1d1d24'; ctx.lineWidth = 1;
    ctx.stroke();
  }

  _drawAsteroid(ctx, a) {
    const q = this._project(a.p); if (!q) return;
    const sz = a.ang * this._depth(q);
    tracePoly(ctx, a.verts, q.sx, q.sy, a.rot, true, sz);
    strokePath(ctx, COLORS[a.kind] || COLORS.fg);
    if (a.volatile) strokeCircle(ctx, q.sx, q.sy, sz * 0.42, COLORS.volatile);
    // Iron shows an inner ring that fades once it is dented.
    if (a.kind === 'iron') {
      ctx.globalAlpha = a.hp >= 2 ? 0.7 : 0.3;
      strokeCircle(ctx, q.sx, q.sy, sz * 0.38, COLORS.iron, 1.5);
      ctx.globalAlpha = 1;
    }
  }

  _drawBullet(ctx, b) {
    const q = this._project(b.p); if (!q) return;
    const color = b.color || (b.pierce ? COLORS.pierce : b.homing ? COLORS.homing : COLORS.fg);
    const r = b.ang * this._depth(q);
    ctx.globalAlpha = 0.35; fillDot(ctx, q.sx, q.sy, r * 2.2, color);
    ctx.globalAlpha = 1; fillDot(ctx, q.sx, q.sy, r, color);
  }

  _drawParticle(ctx, pt) {
    const q = this._project(pt.p); if (!q) return;
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    fillDot(ctx, q.sx, q.sy, 1.7, pt.color);
    ctx.globalAlpha = 1;
  }

  _drawUfo(ctx, u) {
    const q = this._project(u.p); if (!q) return;
    const r = this._px(u.ang, q);
    drawSprite(ctx, `disc|${r}`, q.sx, q.sy, 0, r + 2, r + 2, (c) => {
      glow(c, COLORS.ufo, 10);
      c.beginPath(); c.ellipse(0, 0, r, r * 0.6, 0, 0, TAU); strokePath(c, COLORS.ufo);
      c.beginPath(); c.arc(0, -r * 0.2, r * 0.4, Math.PI, 0); strokePath(c, COLORS.ufo);
    });
  }
}
