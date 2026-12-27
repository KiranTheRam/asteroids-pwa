// Planet mode: a twin-stick arena shooter on the surface of a small planet.
// The left stick sets the ship's velocity directly, the right stick aims, and
// rocks come in three materials that each fall fastest to one weapon. Clear
// four waves and a boss to move on to the next planet.
//
// Entities live on a unit sphere (see sphere.js). Score, lives, wave number and
// timed power-ups are shared with the flat modes through the Game reference.
import { CFG, COLORS, POWERUPS, TAU, rand, randInt, clamp, compact } from './config.js';
import { sfx } from './audio.js';
import { settings, DEFAULTS } from './settings.js';
import {
  V, tangent, signedAngle, angleBetween, toward, anyTangent, rotAxis, travel, randomTangent,
  moveP, carry, quatAxis, quatBasis,
} from './sphere.js';
import { planetGL, DECAL } from './planet-gl.js';
import { ROCK_MESHES } from './planet-mesh.js';

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const WHITE = [1, 1, 1], DARK = [0.05, 0.05, 0.07];

// ---------------- tunables (angles in radians, speeds in rad/s) ----------------
const PC = {
  alt: 0.055,                       // hover height above the ground
  shipSpeed: 0.86, shipAccel: 9, shipBrake: 6, shipTurn: 14,
  shipAng: 0.036, shipHit: 0.022,   // drawn size vs. the smaller size that can be hit
  invuln: 2.4, respawn: 1.15,
  boostTime: 0.42, boostSpeed: 2.5, boostRecharge: 4.5, boostDamage: 45,
  bombs: 2, maxBombs: 4, bombReach: 1.15, bombDamage: 60,
  rockAng: [0.12, 0.078, 0.048], rockHp: [26, 11, 4], rockSpeed: [0.15, 0.23, 0.33], rockScore: [50, 30, 20],
  matchBonus: 2.5,                  // damage multiplier for the right weapon
  maxRocks: 70, maxShots: 170, maxDrones: 28,
  gemReach: 0.42, gemMult: 0.05, maxMult: 10,
  wellAng: 0.5, wellForce: 1.5, wellLife: 9,
  wavesPerPlanet: 5,
};

// `mat` is the rock material a weapon is strong against. Arrays are per level.
export const WEAPONS = [
  { name: 'BREAKER', mat: 'stone', color: '#a3e635', cd: 0.11, speed: 2.7, life: 0.46, ang: 0.02,
    count: [2, 3, 3, 4, 5], dmg: [1, 1, 1.3, 1.3, 1.5] },
  { name: 'SPLITTER', mat: 'ice', color: '#38bdf8', cd: 0.15, speed: 3.0, life: 0.36, ang: 0.017,
    count: [3, 4, 5, 6, 7], dmg: [0.9, 0.9, 1, 1.05, 1.15] },
  { name: 'MELTER', mat: 'gold', color: '#ffb020', cd: 0.045, speed: 2.0, life: 0.24, ang: 0.038,
    count: [1, 1, 1, 1, 1], dmg: [0.65, 0.8, 0.95, 1.15, 1.35] },
].map((w) => ({ ...w, rgb: rgb(w.color) }));
export const MAX_LEVEL = 5;

const MATS = {
  stone: { face: [0.30, 0.29, 0.34], edge: WEAPONS[0].rgb },
  ice: { face: [0.20, 0.38, 0.50], edge: WEAPONS[1].rgb },
  gold: { face: [0.50, 0.33, 0.10], edge: WEAPONS[2].rgb },
};
const MAT_KEYS = ['stone', 'ice', 'gold'];

// Everything hostile is red or pink; lime, blue and amber belong to rocks.
const FOES = {
  drone: { hp: 2, ang: 0.034, score: 25, speed: 0.40, turn: 2.2, color: rgb('#ff5a8a') },
  hunter: { hp: 6, ang: 0.042, score: 150, speed: 0.66, turn: 1.7, color: rgb(COLORS.hunter) },
  mine: { hp: 5, ang: 0.042, score: 80, speed: 0.05, turn: 0, color: rgb('#ff3b3b') },
  sniper: { hp: 12, ang: 0.052, score: 300, speed: 0.16, turn: 0.8, color: rgb(COLORS.sniper) },
  ufo: { hp: 14, ang: 0.056, score: 200, speed: 0.30, turn: 0.9, color: rgb(COLORS.ufo) },
  boss: { hp: 900, ang: 0.2, score: 5000, speed: 0.15, turn: 0.5, color: rgb(COLORS.ufo) },
};
const ENEMY_SHOT = rgb('#ff6b5e');

// shape: noise seed, feature scale, ridged-ness (0 = continents, 1 = canyons), sea level
export const THEMES = [
  { name: 'VESPER', sea: '#0a0a1e', land: '#1f1a40', line: '#8b7cf6', atm: '#7c6cf0', hot: '#ff36f5', shape: [1.7, 1.9, 0.15, 0.49] },
  { name: 'CINDER', sea: '#1a0906', land: '#2b1510', line: '#d8622f', atm: '#ff6a3d', hot: '#ff4a1c', shape: [8.3, 1.8, 0.45, 0.44] },
  { name: 'RIME', sea: '#061522', land: '#16384a', line: '#7dd3fc', atm: '#5cc8ff', hot: '#bae6fd', shape: [15.1, 1.7, 0.4, 0.47] },
  { name: 'VERDANT', sea: '#04160f', land: '#12331f', line: '#4ade80', atm: '#34d399', hot: '#a3e635', shape: [23.9, 2.6, 0.05, 0.47] },
  { name: 'ASHEN', sea: '#0b0c12', land: '#24262f', line: '#8f9ab2', atm: '#a5b4fc', hot: '#7dd3fc', shape: [31.3, 1.7, 0.25, 0.47] },
].map((t) => ({ ...t, sea: rgb(t.sea), land: rgb(t.land), line: rgb(t.line), atm: rgb(t.atm), hot: rgb(t.hot) }));

// ---------------- particles ----------------
// Debris flies in free 3D and falls back to the ground. Structure of arrays:
// there can be over a thousand and they are touched every step.
class Particles {
  constructor(max = 1500) {
    this.max = max; this.n = 0;
    this.d = new Float32Array(max * 12); // x y z  vx vy vz  life maxLife  size r g b
  }
  add(x, y, z, vx, vy, vz, life, size, c) {
    if (this.n >= this.max) return;
    this.d.set([x, y, z, vx, vy, vz, life, life, size, c[0], c[1], c[2]], this.n++ * 12);
  }
  update(dt) {
    const d = this.d, drag = Math.pow(0.16, dt);
    for (let i = 0; i < this.n; i++) {
      const o = i * 12;
      if ((d[o + 6] -= dt) <= 0) { this.n--; d.copyWithin(o, this.n * 12, this.n * 12 + 12); i--; continue; }
      const x = d[o], y = d[o + 1], z = d[o + 2], r = Math.hypot(x, y, z), g = (1.1 * dt) / r;
      d[o + 3] = d[o + 3] * drag - x * g; d[o + 4] = d[o + 4] * drag - y * g; d[o + 5] = d[o + 5] * drag - z * g;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      if (r < 1.004) { const k = 1.004 / r; d[o] *= k; d[o + 1] *= k; d[o + 2] *= k; } // skid along the ground
    }
  }
  draw(gl) {
    const d = this.d, dir = [0, 0, 0], c = [0, 0, 0];
    for (let i = 0; i < this.n; i++) {
      const o = i * 12, k = d[o + 6] / d[o + 7];
      const sp = Math.hypot(d[o + 3], d[o + 4], d[o + 5]);
      c[0] = d[o + 9]; c[1] = d[o + 10]; c[2] = d[o + 11];
      if (sp > 0.12) {
        dir[0] = d[o + 3] / sp; dir[1] = d[o + 4] / sp; dir[2] = d[o + 5] / sp;
        gl.sprite(d[o], d[o + 1], d[o + 2], d[o + 8], c, Math.min(1, k * 1.6), dir, sp * 0.028);
      } else gl.sprite(d[o], d[o + 1], d[o + 2], d[o + 8], c, Math.min(1, k * 1.6));
    }
  }
}

export class PlanetField {
  constructor(game) {
    this.g = game;
    this.t = 0;
    this.focus = [0, 0, 1];  // surface point the camera looks at
    this.up = [0, 1, 0];     // tangent there that points up the screen
    this.particles = new Particles();
    this._clear();
    this.setPlanet(0);
  }

  _clear() {
    this.ship = null;
    this.rocks = []; this.drops = []; this.foes = []; this.shots = []; this.enemyShots = [];
    this.pickups = []; this.gems = []; this.wells = [];
    this.rings = []; this.chunks = []; this.flashes = []; this.texts = [];
    this.events = [];        // things scheduled for later in the wave: { at, run }
    this.boss = null;
  }

  setPlanet(i) {
    this.planet = i;
    this.theme = THEMES[i % THEMES.length];
    this.themeRgb = this.theme.atm;
    planetGL()?.setTheme(this.theme);
  }

  start() {
    this._clear();
    this.particles.n = 0;
    this.focus = [0, 0, 1]; this.up = [0, 1, 0];
    this.ship = {
      p: [0, 0, 1], v: [0, 0, 0], h: [0, 1, 0], aim: [0, 1, 0], ang: PC.shipHit,
      invuln: PC.invuln, alive: true, thrust: 0, bank: 0, puff: 0,
    };
    this.weapon = 0; this.levels = [1, 1, 1];
    this.fireCd = 0; this.muzzle = 0;
    this.boostCharge = 1; this.boostT = 0; this.boostHit = null;
    this.bombs = PC.bombs;
    this.mult = 1;
    this.slowmo = 0; this.respawn = 0; this.warp = 0; this.kick = 0;
    this.killsSincePickup = 0;
    this.banner = null;
    this.g.grantStartShield(PC.invuln);
    this.setPlanet(0);
    this._startWave(1);
  }

  // ---------------- waves ----------------
  _startWave(n) {
    const g = this.g, phase = (n - 1) % PC.wavesPerPlanet;
    g.wave = n;
    this.waveT = 0; this.events = []; this.reserve = 0;
    this.heat = Math.min(1.6, 1 + (n - 1) * 0.04); // everything hostile speeds up with it
    this.waveMats = n === 1 ? ['stone'] : n === 2 ? ['stone', 'ice'] : MAT_KEYS;
    sfx.wave();
    if (phase === PC.wavesPerPlanet - 1) {
      this._say('WARNING', 'the core is waking up', 2.6, COLORS.ufo);
      this._at(1.6, () => this._spawnBoss());
      return;
    }
    if (phase === 0) this._say(this.theme.name, `planet ${this.planet + 1}`, 2.4);
    else this._say('WAVE ' + n, n === 2 ? 'match your weapon to the rock' : '', 1.8);

    const count = Math.min(13, 4 + Math.floor(n * 0.75));
    const first = Math.ceil(count * 0.6);
    for (let i = 0; i < first; i++) this._meteor(0, this._pickMat(i), 0.5 + i * 0.32);
    this.reserve = count - first;

    const gap = Math.max(5.5, 10.5 - n * 0.45);
    this._at(n === 1 ? 7 : 4.5, () => this._swarm(), gap);
    const pool = this._specials(n);
    if (pool.length) this._at(rand(6, 9), () => this._spawnSpecial(pool[randInt(0, pool.length - 1)]), Math.max(5, 11.5 - n * 0.45));
    if (n > 1) this._at(rand(3, 6), () => this._dropPickup(this._nearPoint(0.4, 0.8), 'core'));
  }

  // Run something `at` seconds into the wave, optionally repeating.
  _at(at, run, every = 0) { this.events.push({ at: this.waveT + at, run, every }); }

  _runEvents(dt) {
    this.waveT += dt;
    for (const e of [...this.events]) {
      if (this.waveT < e.at) continue;
      e.run();
      if (e.every) e.at = this.waveT + e.every * rand(0.85, 1.15); else e.done = true;
    }
    compact(this.events, (e) => e.done);
  }

  _advance() {
    if (this.boss || this.warp > 0) return;
    const left = this.rocks.length + this.drops.length;
    // keep the pressure up: the rest arrives as the first volley thins out
    if (this.reserve > 0 && left <= 3) {
      for (let i = 0; i < this.reserve; i++) this._meteor(0, this._pickMat(i), 0.2 + i * 0.35);
      this.reserve = 0;
    } else if (left === 0 && this.reserve === 0 && this.waveT > 2 && (this.g.wave % PC.wavesPerPlanet)) {
      this._startWave(this.g.wave + 1);
    }
  }

  _pickMat(i) { return i < this.waveMats.length ? this.waveMats[i] : this.waveMats[randInt(0, this.waveMats.length - 1)]; }

  // A surface point between lo and hi radians from the ship.
  _nearPoint(lo, hi) {
    const p = this.ship ? this.ship.p : this.focus;
    return travel(p, randomTangent(p), rand(lo, hi));
  }

  // A rock falling from orbit; its landing spot is marked on the ground.
  _meteor(tier, mat, delay) {
    const p = this._nearPoint(0.38, 0.95);
    this.drops.push({ p, dir: randomTangent(p), tier, mat, t: -delay, dur: 1.35, rock: this._makeRock(tier, mat, p) });
  }

  _makeRock(tier, mat, p) {
    const list = ROCK_MESHES[mat];
    return {
      p: [...p], v: V.scale(randomTangent(p), PC.rockSpeed[tier] * this.heat * rand(0.75, 1.25)),
      tier, mat, ang: PC.rockAng[tier], hp: PC.rockHp[tier], mesh: list[randInt(0, list.length - 1)],
      axis: V.norm([rand(-1, 1), rand(-1, 1), rand(-1, 1)]), rot: rand(0, TAU), spin: rand(0.5, 1.4) * (tier + 1) * 0.7,
      flash: 0, pop: 0, volatile: tier === 0 && this.g.flags.explosive && Math.random() < 0.14, dead: false,
    };
  }

  // ---------------- enemies ----------------
  _specials(n) {
    const f = this.g.flags, pool = [];
    if (f.mine) pool.push('mine');
    if (n >= 2) pool.push('ufo');
    if (f.hunter && n >= 2) pool.push('hunter');
    if (f.gravity && n >= 2) pool.push('well');
    if (f.sniper && n >= 3) pool.push('sniper');
    return pool;
  }

  _spawnSpecial(type) {
    if (type === 'well') {
      if (this.wells.length < 2) this.wells.push({ p: this._nearPoint(0.6, 1.0), life: PC.wellLife });
      return;
    }
    if (type === 'mine') for (let i = 0; i < 3; i++) this._foe('mine', this._nearPoint(0.45, 0.95));
    else if (type === 'hunter') for (let i = 0; i < (this.g.wave > 7 ? 3 : 2); i++) this._foe('hunter', this._nearPoint(0.8, 1.1));
    else if (this.foes.filter((f) => f.type === type).length < 2) { this._foe(type, this._nearPoint(0.75, 1.0)); sfx.ufo(); }
  }

  _foe(type, p, extra = {}) {
    const d = FOES[type];
    const f = {
      type, p: [...p], v: V.scale(randomTangent(p), d.speed * 0.4), h: anyTangent(p), ang: d.ang, hp: d.hp, score: d.score,
      color: d.color, born: 0.7, t: rand(0, 9), timer: rand(1, 2), flash: 0, hold: 0, dead: false, ...extra,
    };
    this.foes.push(f);
    return f;
  }

  // Drones arrive in formation: a closing ring, or a column that sweeps past.
  _swarm() {
    if (!this.ship?.alive) return;
    const n = Math.min(PC.maxDrones - this.foes.filter((f) => f.type === 'drone').length, 7 + Math.floor(this.g.wave * 0.7), 16);
    if (n < 4) return;
    const s = this.ship.p, a0 = rand(0, TAU), side = randomTangent(s);
    if (Math.random() < 0.55) {
      for (let i = 0; i < n; i++) {
        const p = travel(s, rotAxis(side, s, a0 + (i / n) * TAU), 0.78);
        this._foe('drone', p, { v: V.scale(toward(p, s), 0.2), hold: 1.1 });
      }
    } else {
      const start = travel(s, side, 0.95), across = V.cross(start, toward(start, s));
      for (let i = 0; i < n; i++) {
        const p = travel(start, V.norm(tangent(start, V.sub(V.scale(across, (i % 2) * 2 - 1), V.scale(toward(start, s), 1.2)))), 0.05 + i * 0.03);
        this._foe('drone', p, { v: V.scale(toward(p, s), 0.45), hold: 0.4 + i * 0.05 });
      }
    }
    sfx.swarm();
  }

  _spawnBoss() {
    const p = this._nearPoint(0.7, 0.75);
    this.boss = this._foe('boss', p, { hp: FOES.boss.hp + this.planet * 450, born: 1.6, mat: 'stone', timer: 3, cycle: 0, phase: 0 });
    this.boss.maxHp = this.boss.hp;
    this._ring(p, 0.8, this.themeRgb, 1.2, 0.25);
    this.g.shake.add(18); sfx.explode(1.6);
    this._at(9, () => this._swarm(), 11);
    this._at(5, () => { for (let i = 0; i < 2; i++) this._meteor(1, MAT_KEYS[randInt(0, 2)], i * 0.3); }, 8);
    this._at(7, () => this._dropPickup(this._nearPoint(0.35, 0.6), 'core'), 14);
  }

  _updateFoes(dt) {
    const s = this.ship, target = s.p;
    for (const f of this.foes) {
      f.t += dt; f.flash = Math.max(0, f.flash - dt * 7);
      if (f.born > 0) { f.born -= dt; continue; } // still materialising: harmless
      const d = FOES[f.type], dir = toward(f.p, target), dist = angleBetween(f.p, target);
      if (f.hold > 0) f.hold -= dt;
      else if (d.turn) {
        // snipers and UFOs keep their distance; everything else closes in
        let want = dir;
        if ((f.type === 'sniper' || f.type === 'ufo') && dist < 0.62) want = V.norm(V.add(V.scale(dir, -0.6), V.cross(f.p, dir)));
        if (f.type === 'drone') want = V.norm(V.mad(want, V.cross(f.p, dir), 0.55 * Math.sin(f.t * 2.1)));
        if (!s.alive) want = V.scale(dir, -1);
        f.v = V.add(f.v, V.scale(V.sub(V.scale(want, d.speed * (f.type === 'boss' ? 1 : this.heat)), f.v), Math.min(1, d.turn * dt)));
      }
      moveP(f, dt);
      f.h = f.type === 'boss' ? V.norm(tangent(f.p, f.h)) : V.len(f.v) > 0.02 ? V.norm(tangent(f.p, f.v)) : V.norm(tangent(f.p, f.h));
      this['_think_' + f.type]?.(f, dt, dir, dist);
    }
    compact(this.foes, (f) => f.dead);
  }

  _shoot(f, dir, speed, life = 2.6) {
    this.enemyShots.push({ p: travel(f.p, dir, f.ang * 0.9), v: V.scale(dir, speed), life, ang: 0.017, color: f.type === 'sniper' ? f.color : ENEMY_SHOT });
    const e = this.enemyShots[this.enemyShots.length - 1];
    e.v = V.scale(carry(dir, f.p, e.p), speed);
  }

  _think_ufo(f, dt, dir) {
    if ((f.timer -= dt) > 0 || !this.ship.alive) return;
    f.volley = (f.volley || 0) + 1;
    f.timer = f.volley % 3 ? 0.16 : 2.0;
    this._shoot(f, rotAxis(dir, f.p, rand(-0.12, 0.12)), 0.72);
    sfx.ufoFire();
  }

  _think_sniper(f, dt, dir) {
    if (!this.ship.alive) { f.charge = 0; return; }
    f.charge = (f.charge || 0) + dt;
    if (f.charge < 2.05) f.lock = dir;            // tracks, then holds its aim before firing
    else f.lock = V.norm(tangent(f.p, f.lock));
    if (f.charge >= 2.4) { f.charge = 0; this._shoot(f, f.lock, 2.1, 1.2); sfx.ufoFire(); }
  }

  _think_mine(f, dt, dir, dist) {
    if (f.fuse != null) {
      if ((f.fuse -= dt) <= 0) { f.dead = true; this._blast(f.p, 0.26, 14, f.color, true); }
    } else if (this.ship.alive && dist < 0.17) { f.fuse = 0.55; sfx.arm(); }
  }

  _think_boss(f, dt, dir) {
    // Its shell cycles through the materials, so the best weapon keeps changing.
    f.cycle += dt;
    const mat = MAT_KEYS[Math.floor(f.cycle / 7) % 3];
    if (mat !== f.mat) { f.mat = mat; this._ring(f.p, 0.45, MATS[mat].edge, 0.5, 0.3); sfx.swap(); }
    if (!this.ship.alive || (f.timer -= dt) > 0) return;
    const angry = f.hp < f.maxHp * 0.5, level = Math.min(3, this.planet);
    if (f.phase++ % 2) {
      f.timer = angry ? 0.9 : 1.4;
      const n = level ? 5 : 3;
      for (let i = 0; i < n; i++) this._shoot(f, rotAxis(dir, f.p, (i - (n - 1) / 2) * 0.24), 0.56 + level * 0.06);
    } else {
      f.timer = angry ? 1.3 : 2.0;
      const n = 10 + level * 2 + (angry ? 4 : 0), off = rand(0, TAU);
      for (let i = 0; i < n; i++) this._shoot(f, rotAxis(dir, f.p, off + (i / n) * TAU), 0.42 + level * 0.04, 2.6);
    }
    sfx.ufoFire();
  }

  // ---------------- main step ----------------
  update(rdt) {
    const g = this.g;
    this.slowmo = Math.max(0, this.slowmo - rdt);
    const dt = this.slowmo > 0 ? rdt * 0.28 : rdt;       // the world holds its breath on a big hit
    const hdt = g.pu.slow > 0 ? dt * CFG.slowFactor : dt; // Time-slow affects hazards, not the player
    this.t += dt;
    if (this.banner && (this.banner.t -= rdt) <= 0) this.banner = null;
    for (const k of ['rapid', 'slow', 'shield']) g.pu[k] = Math.max(0, g.pu[k] - dt);

    if (this.warp > 0) this._updateWarp(dt);
    else this._runEvents(hdt);
    this._updateShip(dt);
    if (g.state !== 'playing') return; // that was the last life
    this._updateDrops(hdt);
    this._updateRocks(hdt);
    this._updateFoes(hdt);
    for (const list of [this.shots, this.enemyShots]) {
      const d = list === this.shots ? dt : hdt;
      for (const b of list) { moveP(b, d); b.life -= d; }
    }
    this._updateItems(dt);
    this._collide();
    compact(this.shots, (b) => b.life <= 0);
    compact(this.enemyShots, (b) => b.life <= 0);
    compact(this.rocks, (a) => a.dead);
    this._updateFx(dt);
    this._updateCamera(dt);
    this._advance();
  }

  // After game over: let the dust settle while the camera drifts on.
  idle(dt) {
    this.t += dt;
    this._updateDrops(dt);
    this._updateRocks(dt);
    this._updateFx(dt);
    this._drift(dt);
  }

  _drift(dt) {
    const f = travel(this.focus, V.norm(tangent(this.focus, V.add(V.cross(this.up, this.focus), V.scale(this.up, 0.3)))), dt * 0.07);
    this.up = carry(this.up, this.focus, f); this.focus = f;
  }

  _updateShip(dt) {
    const s = this.ship, g = this.g;
    this.boostCharge = Math.min(1, this.boostCharge + dt / PC.boostRecharge);
    this.muzzle = Math.max(0, this.muzzle - dt * 12);
    if (!s.alive) {
      if ((this.respawn -= dt) > 0) return;
      if (g.lives <= 0) { g.endRun(); return; }
      s.alive = true; s.invuln = PC.invuln; s.v = [0, 0, 0];
      g.grantStartShield(PC.invuln);
      this._blast(s.p, 0.5, 30, WHITE, false); // room to breathe
    }
    s.invuln = Math.max(0, s.invuln - dt);

    // Direct control: the stick is a target velocity, reached almost at once.
    const steer = g.steer, on = steer.active && steer.thrust > 0;
    if (this.boostT > 0) {
      this.boostT -= dt;
      const sp = PC.boostSpeed * (0.35 + 0.65 * clamp(this.boostT / PC.boostTime, 0, 1));
      s.v = V.scale(s.h, sp);
      if (this.boostT <= 0) s.invuln = Math.max(s.invuln, 0.3);
      this._trail(s, 3, 0.03);
    } else {
      const max = PC.shipSpeed * (g.rlShipSpeed / CFG.shipMaxSpeed) * Math.sqrt(settings.thruster);
      const want = on ? V.scale(this._screenDir(steer.angle), max * Math.min(1, steer.thrust * 1.15)) : [0, 0, 0];
      const k = 1 - Math.exp(-(on ? PC.shipAccel * settings.thruster : PC.shipBrake) * dt);
      s.v = V.add(s.v, V.scale(V.sub(want, s.v), k));
    }
    for (const w of this.wells) this._pull(s, w, dt, 0.55);

    s.thrust += ((on ? steer.thrust : 0) - s.thrust) * Math.min(1, dt * 12);
    if (on || this.boostT > 0) {
      const dir = this.boostT > 0 ? s.h : this._screenDir(steer.angle), d = signedAngle(s.p, s.h, dir);
      s.h = V.norm(tangent(s.p, rotAxis(s.h, s.p, d * Math.min(1, PC.shipTurn * settings.turn * dt))));
      s.bank += (clamp(-d * 0.9, -0.7, 0.7) - s.bank) * Math.min(1, dt * 10);
      if ((s.puff -= dt) <= 0) { s.puff = 0.03; this._trail(s, 1, 0.016); if (Math.random() < 0.4) sfx.thrust(); }
    } else s.bank *= Math.pow(0.02, dt);

    const before = [...s.p];
    moveP(s, dt);
    s.h = carry(s.h, before, s.p); s.aim = carry(s.aim, before, s.p);

    if (g.firing) s.aim = g.aimHasDir ? this._screenDir(g.fireAngle) : s.h;
    this.fireCd -= dt;
    if (g.firing && this.fireCd <= 0) this._fire(s.aim);
  }

  _trail(s, n, size) {
    const back = V.scale(s.h, -1), c = this.boostT > 0 ? mix(WEAPONS[this.weapon].rgb, WHITE, 0.4) : rgb(COLORS.thrust);
    const q = V.mad(V.scale(s.p, 1 + PC.alt), back, PC.shipAng * 0.9), side = V.cross(s.p, s.h);
    for (let i = 0; i < n; i++) {
      const j = rand(-0.02, 0.02) * n;
      this.particles.add(q[0] + side[0] * j, q[1] + side[1] * j, q[2] + side[2] * j,
        back[0] * 0.35 + side[0] * j * 4, back[1] * 0.35 + side[1] * j * 4, back[2] * 0.35 + side[2] * j * 4, rand(0.2, 0.4), size, c);
    }
  }

  // ---------------- weapons ----------------
  _fire(dir) {
    const s = this.ship, g = this.g, w = WEAPONS[this.weapon], l = this.levels[this.weapon] - 1;
    const quick = g.rlFireCooldown / CFG.fireCooldown * (g.pu.rapid > 0 ? 0.6 : 1);
    this.fireCd = Math.max(0, this.fireCd + w.cd * quick);
    const n = Math.min(w.count[l], PC.maxShots - this.shots.length);
    const speed = w.speed * (g.rlBulletSpeed / CFG.bulletSpeed), side = V.cross(s.p, dir);
    for (let i = 0; i < n; i++) {
      const k = i - (n - 1) / 2;
      let from = s.p, d = dir;
      if (this.weapon === 0) { from = travel(s.p, side, k * 0.026); d = carry(rotAxis(dir, s.p, k * 0.012), s.p, from); }
      else if (this.weapon === 1) d = rotAxis(dir, s.p, k * 0.105 + rand(-0.02, 0.02));
      else d = rotAxis(dir, s.p, rand(-0.17, 0.17));
      const p = travel(from, d, PC.shipAng * 1.1);
      this.shots.push({
        p, v: V.scale(carry(d, from, p), speed * (this.weapon === 2 ? rand(0.8, 1.15) : 1)),
        life: w.life + (this.weapon === 2 ? l * 0.025 : 0), max: w.life, ang: w.ang * (1 + (this.weapon === 2 ? l * 0.1 : 0)),
        dmg: w.dmg[l], w: this.weapon, hits: this.weapon === 2 ? [] : null,
      });
    }
    this.muzzle = 1;
    sfx.weapon(this.weapon);
  }

  nextWeapon(step = 1) {
    if (!this.ship?.alive) return;
    this.weapon = (this.weapon + step + 3) % 3;
    this.fireCd = Math.min(this.fireCd, 0.05);
    sfx.swap();
  }

  boost() {
    const s = this.ship;
    if (!s?.alive || this.boostT > 0 || this.warp > 0) return;
    if (this.boostCharge < 1) { sfx.empty(); return; }
    const steer = this.g.steer;
    if (steer.active && steer.thrust > 0) s.h = this._screenDir(steer.angle);
    this.boostCharge = 0; this.boostT = PC.boostTime; this.boostHit = new Set();
    this._ring(s.p, 0.16, WHITE, 0.35, 0.3);
    this.kick = 1;
    sfx.boost();
  }

  bomb() {
    if (!this.ship?.alive || this.warp > 0) return;
    if (this.bombs <= 0) { sfx.empty(); return; }
    this.bombs--;
    this.enemyShots.length = 0;
    this._blast(this.ship.p, PC.bombReach, PC.bombDamage, rgb(COLORS.bomb), false);
    this.ship.invuln = Math.max(this.ship.invuln, 0.8);
    this.slowmo = 0.22; this.kick = 1.4;
    this.g.shake.add(26);
    sfx.bomb();
  }

  // Radial damage. `hostile` blasts hurt the ship too.
  _blast(p, reach, dmg, color, hostile) {
    this._ring(p, reach, color, 0.35 + reach * 0.35, 0.3);
    this._flash(p, 0.10 + reach * 0.22, color, 0.35);
    this._sparks(p, 24, color, 0.9);
    if (hostile) { sfx.explode(1); this.g.shake.add(9); }
    for (const a of this.rocks) if (!a.dead && angleBetween(a.p, p) < reach + a.ang) this._hitRock(a, dmg);
    for (const f of this.foes) if (!f.dead && f.born <= 0 && angleBetween(f.p, p) < reach + f.ang) this._hitFoe(f, dmg);
    if (hostile && this.ship.alive && angleBetween(this.ship.p, p) < reach) this._hurt();
  }

  // ---------------- rocks ----------------
  _updateDrops(dt) {
    for (const d of this.drops) {
      d.t += dt;
      if (d.t < d.dur) {
        if (d.t > 0 && Math.random() < dt * 90) {
          const q = this._dropPos(d), c = mix(MATS[d.mat].edge, [1, 0.6, 0.3], 0.5);
          this.particles.add(q[0], q[1], q[2], rand(-0.1, 0.1), rand(-0.1, 0.1), rand(-0.1, 0.1), rand(0.3, 0.6), 0.03, c);
        }
        continue;
      }
      d.done = true;
      const a = d.rock;
      this.rocks.push(a);
      this._ring(d.p, a.ang * 2.6, MATS[d.mat].edge, 0.5, 0.35);
      this._sparks(d.p, 16, mix(this.themeRgb, WHITE, 0.3), 0.7);
      this.g.shake.add(Math.max(2, 9 - angleBetween(d.p, this.ship.p) * 7));
      sfx.impact();
      if (this.ship.alive && angleBetween(d.p, this.ship.p) < a.ang + this.ship.ang) this._hurt();
    }
    compact(this.drops, (d) => d.done);
  }

  _dropPos(d) {
    const k = 1 - clamp(d.t / d.dur, 0, 1), q = travel(d.p, d.dir, k * 0.42);
    return V.scale(q, 1 + PC.alt + k * 0.95);
  }

  _updateRocks(dt) {
    const s = this.ship;
    for (const a of this.rocks) {
      a.flash = Math.max(0, a.flash - dt * 8);
      a.pop = Math.max(0, a.pop - dt * 5);
      // Rocks on the far side curl back, so a wave never ends in a search.
      if (V.dot(a.p, s.p) < 0.3) {
        const sp = V.len(a.v), d = signedAngle(a.p, V.norm(a.v), toward(a.p, s.p));
        a.v = V.scale(V.norm(tangent(a.p, rotAxis(a.v, a.p, clamp(d, -0.9 * dt, 0.9 * dt)))), Math.max(sp, 0.2));
      }
      for (const w of this.wells) this._pull(a, w, dt, 0.4, PC.rockSpeed[a.tier] * 2.2);
      moveP(a, dt);
      a.rot += a.spin * dt;
    }
  }

  _pull(e, w, dt, k, cap = Infinity) {
    const d = angleBetween(e.p, w.p);
    if (d > PC.wellAng || d < 1e-3) return;
    const limit = Math.max(V.len(e.v), cap);
    e.v = V.add(e.v, V.scale(toward(e.p, w.p), PC.wellForce * k * (1 - d / PC.wellAng) * dt * 4));
    const sp = V.len(e.v);
    if (sp > limit) e.v = V.scale(e.v, limit / sp);
  }

  _hitRock(a, dmg) {
    a.hp -= dmg; a.flash = 1;
    if (a.hp <= 0) this._breakRock(a);
  }

  _breakRock(a) {
    if (a.dead) return;
    a.dead = true;
    const m = MATS[a.mat], big = 2 - a.tier;
    this._score(PC.rockScore[a.tier], a.p);
    this._sparks(a.p, 14 + big * 16, m.edge, 0.55 + big * 0.3);
    this._debris(a, 3 + big * 4);
    this._flash(a.p, a.ang * 1.9, mix(m.edge, WHITE, 0.4), 0.22);
    if (big) this._ring(a.p, a.ang * 2.4, m.edge, 0.4, 0.3);
    this.g.shake.add(2 + big * 4);
    sfx.explode(0.45 + big * 0.42);
    const gems = [3, 1, Math.random() < 0.35 ? 1 : 0][a.tier];
    for (let i = 0; i < gems; i++) this._gem(a.p);
    this._maybePickup(a.p, a.tier < 2 ? 1 : 0.4);
    if (a.volatile) { this._blast(a.p, 0.36, 18, rgb(COLORS.volatile), false); return; }
    if (a.tier === 2) return;
    const n = a.tier === 0 ? 3 : 2, spin = randomTangent(a.p);
    for (let i = 0; i < n && this.rocks.length < PC.maxRocks; i++) {
      const dir = rotAxis(spin, a.p, (i / n) * TAU), c = this._makeRock(a.tier + 1, a.mat, travel(a.p, dir, a.ang * 0.5));
      c.v = V.scale(carry(dir, a.p, c.p), PC.rockSpeed[c.tier] * this.heat * rand(0.9, 1.4));
      c.pop = 1;
      this.rocks.push(c);
    }
  }

  _hitFoe(f, dmg, w = -1) {
    if (f.type === 'boss' && w >= 0 && WEAPONS[w].mat === f.mat) dmg *= PC.matchBonus;
    f.hp -= dmg; f.flash = 1;
    if (f.hp > 0 || f.dead) return;
    f.dead = true;
    const big = f.type === 'boss' ? 3 : f.type === 'drone' ? 0 : 1;
    this._score(f.score, f.p, big > 0);
    this._sparks(f.p, 14 + big * 22, f.color, 0.6 + big * 0.3);
    this._flash(f.p, f.ang * 2.4, f.color, 0.25);
    this._ring(f.p, f.ang * 3, f.color, 0.4, 0.3);
    this.g.shake.add(3 + big * 5);
    sfx.explode(0.4 + big * 0.4);
    if (big || Math.random() < 0.3) this._gem(f.p);
    if (f.type !== 'boss') { this._maybePickup(f.p, big ? 2 : 0.4); return; }
    this._bossDown(f);
  }

  _bossDown(f) {
    const g = this.g;
    this.boss = null; this.events = []; this.reserve = 0;
    this.enemyShots.length = 0; this.drops.length = 0;
    this.slowmo = 0.9; this.kick = 1.5;
    g.shake.add(34); sfx.bomb();
    for (let i = 0; i < 5; i++) this._ring(f.p, 0.35 + i * 0.28, MATS[MAT_KEYS[i % 3]].edge, 0.6 + i * 0.2, 0.22);
    this._debris({ p: f.p, ang: f.ang, mat: 'stone' }, 26);
    for (let i = 0; i < 14; i++) this._gem(f.p, 0.7);
    for (const x of this.foes) if (x !== f && !x.dead) this._hitFoe(x, 999);
    for (const a of this.rocks) { a.volatile = false; a.tier = 2; this._breakRock(a); }
    g.lives = Math.min(g.maxLives, g.lives + 1);
    this.bombs = Math.min(PC.maxBombs, this.bombs + 1);
    this._say('PLANET CLEARED', '+1 life  ·  +1 bomb', 3, COLORS.life);
    this.warp = 5;
  }

  // Leave for the next planet: pull the camera out, swap worlds while the
  // screen is dark, and drop back in.
  _updateWarp(dt) {
    const was = this.warp;
    this.warp = Math.max(0, was - dt);
    this.ship.invuln = Math.max(this.ship.invuln, 1);
    if (was > 1.6 && this.warp <= 1.6) { this.setPlanet(this.planet + 1); this.wells.length = 0; this.particles.n = 0; this.chunks.length = 0; }
    if (this.warp === 0) this._startWave(this.g.wave + 1);
    if (was > 3 && this.warp <= 3) sfx.boost();
  }
  // 0 = clear, 1 = fully dark
  get fade() { return this.warp > 0 ? clamp(1 - Math.abs(this.warp - 1.6) / 0.7, 0, 1) : 0; }

  // ---------------- items ----------------
  _score(points, p, show = false) {
    const n = Math.round(points * this.mult);
    this.g.score += n;
    if (show && this.texts.length < 10) this.texts.push({ p: [...p], text: '+' + n, t: 0.9, color: COLORS.fg });
  }

  _gem(p, spread = 0.35) {
    if (this.gems.length < 60) this.gems.push({ p: [...p], v: V.scale(randomTangent(p), rand(0.2, 1) * spread), life: 9, ang: 0.03 });
  }

  // Pickups arrive on a steady rhythm rather than pure luck.
  _maybePickup(p, weight) {
    this.killsSincePickup += weight;
    if (Math.random() > (this.killsSincePickup - 7) * 0.045) return;
    this.killsSincePickup = 0;
    const r = Math.random();
    const type = r < 0.5 ? 'core' : r < 0.66 ? 'shield' : r < 0.78 ? 'rapid' : r < 0.86 ? 'slow' : r < 0.94 ? 'bomb' : 'life';
    this._dropPickup(p, type);
  }

  _dropPickup(p, type) { this.pickups.push({ p: [...p], v: V.scale(randomTangent(p), 0.05), type, life: 12, ang: 0.055, t: 0 }); }

  // Weapon cores keep changing colour; grab one while it shows what you want.
  coreWeapon(c) { return Math.floor(c.t / 1.3) % 3; }

  _collect(c) {
    const g = this.g;
    let color = rgb(POWERUPS[c.type]?.color || '#ffffff'), label = '';
    if (c.type === 'core') {
      const w = this.coreWeapon(c);
      color = WEAPONS[w].rgb;
      if (this.levels[w] < MAX_LEVEL) { this.levels[w]++; label = WEAPONS[w].name + ' UP'; } else { this._score(500, c.p, true); }
    } else if (c.type === 'bomb') { this.bombs = Math.min(PC.maxBombs, this.bombs + 1); label = '+BOMB'; }
    else if (c.type === 'life') { g.lives = Math.min(g.maxLives, g.lives + 1); label = '+LIFE'; }
    else { g.pu[c.type] = POWERUPS[c.type].duration * g.rlPuMult; label = { shield: 'SHIELD', rapid: 'OVERDRIVE', slow: 'TIME SLOW' }[c.type]; }
    if (label) this.texts.push({ p: [...c.p], text: label, t: 1.2, color: `rgb(${color.map((v) => Math.round(v * 255)).join()})` });
    this._ring(c.p, 0.2, color, 0.4, 0.3); this._sparks(c.p, 16, color, 0.6);
    sfx.powerup();
  }

  _updateItems(dt) {
    const s = this.ship;
    for (const c of this.pickups) {
      c.t += dt; c.life -= dt; moveP(c, dt);
      if (s.alive && angleBetween(c.p, s.p) < c.ang + PC.shipAng + 0.02) { c.life = 0; this._collect(c); }
    }
    compact(this.pickups, (c) => c.life <= 0);

    for (const m of this.gems) {
      m.life -= dt;
      const d = angleBetween(m.p, s.p);
      if (s.alive && d < PC.gemReach) m.v = V.add(V.scale(m.v, Math.pow(0.02, dt)), V.scale(toward(m.p, s.p), dt * (3 + 9 * (1 - d / PC.gemReach))));
      else m.v = V.scale(m.v, Math.pow(0.2, dt));
      moveP(m, dt);
      if (s.alive && d < 0.055) {
        m.life = 0;
        this.mult = Math.min(PC.maxMult, this.mult + PC.gemMult);
        this._score(10, m.p);
        sfx.gem(this.mult / PC.maxMult);
      }
    }
    compact(this.gems, (m) => m.life <= 0);

    for (const w of this.wells) w.life -= dt;
    compact(this.wells, (w) => w.life <= 0);
  }

  // ---------------- collisions ----------------
  _collide() {
    const s = this.ship, near = (a, b, pad = 0) => V.dot(a.p, b.p) > Math.cos(a.ang + b.ang + pad);

    for (const b of this.shots) {
      if (b.life <= 0) continue;
      const strike = (t, fn) => {
        if (b.hits) { if (b.hits.includes(t)) return; b.hits.push(t); } else b.life = 0;
        fn();
        if (Math.random() < (b.hits ? 0.25 : 0.7)) this._sparks(b.p, 2, WEAPONS[b.w].rgb, 0.4, 0.3);
      };
      for (let i = 0, n = this.rocks.length; i < n && b.life > 0; i++) {
        const a = this.rocks[i];
        if (a.dead || !near(a, b)) continue;
        const match = WEAPONS[b.w].mat === a.mat;
        strike(a, () => { a.v = V.mad(a.v, tangent(a.p, b.v), 0.0016 * b.dmg * (a.tier + 1)); this._hitRock(a, b.dmg * (match ? PC.matchBonus : 1)); });
      }
      for (const f of this.foes) {
        if (b.life <= 0) break;
        if (!f.dead && f.born <= 0 && near(f, b)) strike(f, () => this._hitFoe(f, b.dmg, b.w));
      }
    }

    if (!s.alive) return;
    if (this.boostT > 0) { // ramming speed
      const once = (t) => !this.boostHit.has(t) && this.boostHit.add(t);
      for (const a of [...this.rocks]) if (!a.dead && near(a, s, 0.03) && once(a)) { this._hitRock(a, PC.boostDamage); this.g.shake.add(8); }
      for (const f of this.foes) if (!f.dead && f.born <= 0 && near(f, s, 0.03) && once(f)) this._hitFoe(f, PC.boostDamage);
      return;
    }
    if (s.invuln > 0) return;
    for (const b of this.enemyShots) if (b.life > 0 && near(b, s)) { b.life = 0; this._hurt(); return; }
    for (const a of this.rocks) if (!a.dead && near(a, s, -a.ang * 0.12)) { this._hurt(); this._hitRock(a, 12); return; }
    for (const f of this.foes) if (!f.dead && f.born <= 0 && near(f, s)) { this._hurt(); if (f.type !== 'boss') this._hitFoe(f, 20); return; }
  }

  _hurt() {
    const s = this.ship, g = this.g;
    if (!s.alive || s.invuln > 0 || this.boostT > 0) return;
    if (g.pu.shield > 0) {
      g.pu.shield = 0; s.invuln = 1.2;
      this._ring(s.p, 0.3, rgb(COLORS.shield), 0.45, 0.35); this._sparks(s.p, 24, rgb(COLORS.shield), 0.8);
      g.shake.add(9); sfx.explode(0.8);
      return;
    }
    s.alive = false; this.respawn = PC.respawn; this.slowmo = 0.5;
    this.levels[this.weapon] = Math.max(1, this.levels[this.weapon] - 1);
    this.mult = Math.max(1, Math.floor(this.mult * 5) / 10); // half, to one decimal
    this._sparks(s.p, 70, rgb(COLORS.thrust), 1.2); this._sparks(s.p, 40, WHITE, 0.8);
    this._debris({ p: s.p, ang: 0.05, mat: 'stone' }, 9);
    this._ring(s.p, 0.5, WHITE, 0.6, 0.25); this._flash(s.p, 0.3, WHITE, 0.4);
    g.loseLife();
  }

  // ---------------- effects ----------------
  _sparks(p, n, c, speed, up = 0.55) {
    const q = V.scale(p, 1 + PC.alt), t = anyTangent(p), b = V.cross(p, t);
    for (let i = 0; i < n; i++) {
      const a = rand(0, TAU), v = speed * rand(0.25, 1), x = Math.cos(a) * v, y = Math.sin(a) * v, z = rand(-0.1, 1) * speed * up;
      this.particles.add(q[0], q[1], q[2], t[0] * x + b[0] * y + p[0] * z, t[1] * x + b[1] * y + p[1] * z, t[2] * x + b[2] * y + p[2] * z,
        rand(0.35, 0.9), rand(0.007, 0.014), Math.random() < 0.25 ? WHITE : c);
    }
  }

  // Solid tumbling pieces of whatever just broke.
  _debris(a, n) {
    for (let i = 0; i < n && this.chunks.length < 90; i++) {
      const dir = V.add(randomTangent(a.p), V.scale(a.p, rand(0.2, 1.1)));
      this.chunks.push({
        x: V.mad(V.scale(a.p, 1 + PC.alt), dir, a.ang * 0.4), v: V.scale(dir, rand(0.25, 0.75)),
        axis: V.norm([rand(-1, 1), rand(-1, 1), rand(-1, 1)]), rot: rand(0, 6), spin: rand(3, 10),
        size: a.ang * rand(0.10, 0.24), life: rand(0.7, 1.3), mat: a.mat,
      });
    }
  }

  _ring(p, ang, c, dur, width) { if (this.rings.length < 40) this.rings.push({ p: [...p], ang, c, t: 0, dur, width }); }
  _flash(p, size, c, dur) { if (this.flashes.length < 30) this.flashes.push({ p: [...p], size, c, t: dur, dur }); }
  _say(title, sub, t, color = COLORS.fg) { this.banner = { title, sub, t, max: t, color }; }

  _updateFx(dt) {
    this.particles.update(dt);
    for (const c of this.chunks) {
      c.life -= dt; c.rot += c.spin * dt;
      c.v = V.mad(c.v, c.x, -1.3 * dt);
      c.x = V.mad(c.x, c.v, dt);
      const r = V.len(c.x);
      if (r < 1.01) { c.x = V.scale(c.x, 1.01 / r); c.v = V.scale(tangent(V.scale(c.x, 1 / 1.01), c.v), 0.6); }
    }
    compact(this.chunks, (c) => c.life <= 0);
    for (const r of this.rings) r.t += dt;
    compact(this.rings, (r) => r.t >= r.dur);
    for (const f of this.flashes) f.t -= dt;
    compact(this.flashes, (f) => f.t <= 0);
    for (const x of this.texts) x.t -= dt;
    compact(this.texts, (x) => x.t <= 0);
    this.kick = Math.max(0, this.kick - dt * 2.6);
  }

  // ---------------- camera ----------------
  // Stick angle (screen space, y down) -> direction along the ground at the ship.
  _screenDir(angle) {
    const x = V.cross(this.up, this.focus);
    return V.norm(tangent(this.ship.p, V.add(V.scale(x, Math.cos(angle)), V.scale(this.up, -Math.sin(angle)))));
  }

  // Follow the ship with a little lead. `up` is carried along rather than
  // pinned to a pole, so the view never flips however far you fly.
  _updateCamera(dt) {
    const s = this.ship, sp = V.len(s.v);
    const want = sp > 0.01 ? travel(s.p, V.scale(s.v, 1 / sp), Math.min(0.16, sp * 0.13)) : s.p;
    const d = angleBetween(this.focus, want);
    if (d < 1e-5) return;
    const f = travel(this.focus, toward(this.focus, want), d * (1 - Math.exp(-7 * dt)));
    this.up = carry(this.up, this.focus, f);
    this.focus = f;
  }

  _camera(play, shake, zoom = 1, tilt = 0.2) {
    const f = this.focus, up = this.up, D = 2.7;
    const E = V.add(V.scale(f, Math.cos(tilt) * D), V.scale(up, -Math.sin(tilt) * D));
    const Z = V.norm(V.sub(E, V.scale(f, 1.02))), X = V.cross(up, f), Y = V.cross(Z, X);
    // Size the globe to overfill the short side of the screen.
    const R = 0.68 * Math.min(play.w, play.h) * (DEFAULTS.fov / settings.fov) * zoom;
    return { E, X, Y, Z, F: R * Math.sqrt(D * D - 1), ox: shake.x, oy: shake.y };
  }

  // ---------------- render ----------------
  render(play, shake) {
    const gl = planetGL();
    if (!gl) return;
    const out = this.warp > 1.6 ? clamp((3 - this.warp) / 1.4, 0, 1) : this.warp > 0 ? this.warp / 1.6 * 0.5 : 0;
    const cam = this.cam = this._camera(play, shake, (1 - 0.06 * Math.min(1, this.kick)) * (1 - 0.6 * out * out));
    gl.setTheme(this.theme);
    gl.begin(cam, play);
    const at = (p, alt) => V.scale(p, 1 + alt);
    // shadows fall away from the light, further for higher things
    const cast = V.add(V.scale(cam.X, 0.55), V.scale(this.up, -0.6));
    const shadow = (p, ang, alt, k = 0.6) => gl.decal(DECAL.shadow, V.norm(V.mad(p, cast, alt * 0.55)), ang * (1.25 + alt), DARK, k / (1 + alt * 2.5));

    for (const w of this.wells) {
      const k = Math.min(1, w.life, (PC.wellLife - w.life) * 2);
      gl.decal(DECAL.well, w.p, PC.wellAng * k, rgb(COLORS.well), 0.8 * k);
      const q = at(w.p, 0.03); gl.sprite(q[0], q[1], q[2], 0.07, rgb(COLORS.well), k);
    }
    for (const d of this.drops) {
      if (d.t < 0) continue;
      const k = d.t / d.dur, m = MATS[d.mat], q = this._dropPos(d);
      gl.decal(DECAL.target, d.p, d.rock.ang * 1.5, m.edge, 0.35 + 0.65 * k, k);
      shadow(d.p, d.rock.ang * k, 0.02, 0.6 * k);
      this._drawRock(gl, d.rock, q, Math.min(1, k * 5));
      gl.sprite(q[0], q[1], q[2], d.rock.ang * 2.6, [1, 0.55, 0.25], 0.55 * Math.min(1, k * 4));
    }
    for (const a of this.rocks) {
      shadow(a.p, a.ang, PC.alt);
      this._drawRock(gl, a, at(a.p, PC.alt), 1 - 0.55 * a.pop);
      if (a.volatile) { const q = at(a.p, PC.alt); gl.sprite(q[0], q[1], q[2], a.ang * 2.1, rgb(COLORS.volatile), 0.4 + 0.3 * Math.sin(this.t * 9)); }
    }
    for (const f of this.foes) this._drawFoe(gl, f, at, shadow);
    for (const c of this.chunks) {
      const m = MATS[c.mat], k = Math.min(1, c.life * 2.5);
      gl.mesh('chunk', c.x, c.size * k, quatAxis(c.axis, c.rot), m.face, m.edge, 0.7);
    }
    for (const m of this.gems) {
      if (m.life < 2 && Math.floor(m.life * 9) % 2) continue;
      const q = at(m.p, 0.04), c = rgb(COLORS.mineral);
      gl.mesh('gem', q, 0.022, quatBasis(rotAxis(anyTangent(m.p), m.p, this.t * 4 + m.life), m.p), mix(c, DARK, 0.4), mix(c, WHITE, 0.4));
      gl.sprite(q[0], q[1], q[2], 0.05, c, 0.5);
    }
    for (const c of this.pickups) {
      if (c.life < 3 && Math.floor(c.life * 7) % 2) continue;
      const col = c.type === 'core' ? WEAPONS[this.coreWeapon(c)].rgb : rgb(POWERUPS[c.type].color), q = at(c.p, 0.07 + 0.012 * Math.sin(c.t * 3));
      shadow(c.p, 0.045, 0.06);
      gl.decal(DECAL.ring, c.p, 0.085, col, 0.55, 0.3);
      gl.mesh('pickup', q, 0.045 * Math.min(1, c.t * 4), quatBasis(rotAxis(anyTangent(c.p), c.p, c.t * 2), c.p), mix(col, DARK, 0.6), col);
      gl.sprite(q[0], q[1], q[2], 0.12, col, 0.4);
    }
    for (const r of this.rings) {
      const k = r.t / r.dur, e = 1 - (1 - k) ** 3;
      gl.decal(DECAL.ring, r.p, Math.max(0.01, r.ang * e), r.c, (1 - k) * 0.95, r.width * (1 - 0.6 * k));
    }

    for (const b of this.shots) {
      const q = at(b.p, PC.alt), sp = V.len(b.v), dir = V.scale(b.v, 1 / sp), c = WEAPONS[b.w].rgb;
      if (b.w === 2) { const k = clamp(1 - b.life / b.max, 0, 1); gl.sprite(q[0], q[1], q[2], 0.022 + 0.05 * k, mix([1, 0.85, 0.4], [1, 0.3, 0.1], k), 0.85 * (1 - k * 0.7), dir, 0.02); }
      else gl.sprite(q[0], q[1], q[2], b.w ? 0.017 : 0.024, c, 1, dir, b.w ? 0.05 : 0.04);
    }
    for (const b of this.enemyShots) {
      const q = at(b.p, PC.alt), k = 1 + 0.2 * Math.sin(this.t * 22 + b.life * 9);
      gl.sprite(q[0], q[1], q[2], 0.042 * k, b.color, 1);
    }
    for (const f of this.flashes) { const q = at(f.p, 0.08), k = f.t / f.dur; gl.sprite(q[0], q[1], q[2], f.size * (1.5 - 0.5 * k), f.c, k * k); }
    this.particles.draw(gl);
    if (this.ship?.alive) this._drawShip(gl, at, shadow);
    gl.end(this.t);
  }

  _drawRock(gl, a, q, scale) {
    const m = MATS[a.mat], hurt = 1 - clamp(a.hp / PC.rockHp[a.tier], 0, 1);
    gl.mesh(a.mesh, q, a.ang * scale, quatAxis(a.axis, a.rot), mix(m.face, m.edge, hurt * 0.35), m.edge, 0.75 + 0.25 * hurt, a.flash * 0.45);
  }

  _drawFoe(gl, f, at, shadow) {
    const born = clamp(1 - f.born / 0.7, 0, 1), alt = f.type === 'boss' ? 0.15 : PC.alt + (1 - born) * 0.2;
    const q = at(f.p, alt), blink = f.fuse != null && Math.floor(f.fuse * 16) % 2;
    if (born <= 0) return;
    shadow(f.p, f.ang, alt, 0.6 * born);
    let rot = quatBasis(f.h, f.p), color = f.color, scale = f.ang * born;
    if (f.type === 'drone' || f.type === 'ufo') rot = quatBasis(rotAxis(f.h, f.p, this.t * (f.type === 'ufo' ? 2 : 5) + f.t), f.p);
    if (f.type === 'mine') rot = quatAxis(f.h, f.t * 0.8);
    if (f.type === 'boss') {
      rot = quatAxis(V.norm([0.3, 0.9, 0.2]), this.t * 0.5); color = MATS[f.mat].edge;
      const wind = clamp(1 - f.timer / 0.45, 0, 1); // swells just before it fires
      scale *= 1 + 0.07 * wind;
      gl.sprite(q[0], q[1], q[2], f.ang * (1.9 + 0.5 * wind), color, 0.35 + 0.1 * Math.sin(this.t * 5) + 0.4 * wind);
    }
    gl.mesh(f.type, q, scale, rot, mix(color, DARK, f.type === 'boss' ? 0.72 : 0.62), color, 1, blink ? 0.8 : f.flash * (f.type === 'boss' ? 0.2 : 0.5));
    if (f.type !== 'boss') gl.sprite(q[0], q[1], q[2], f.ang * 1.9, color, 0.32 * born);
    if (f.type === 'mine') gl.decal(DECAL.ring, f.p, f.fuse != null ? 0.26 : 0.17, color, f.fuse != null ? 0.9 : 0.35, 0.12);
    if (f.type === 'sniper' && f.lock && f.charge > 0.8) { // telegraph, hugging the curve
      const hot = f.charge > 2.05;
      for (let i = 1; i < 14; i++) {
        const p = travel(f.p, f.lock, i * 0.075), d = carry(f.lock, f.p, p), k = at(p, PC.alt);
        gl.sprite(k[0], k[1], k[2], hot ? 0.012 : 0.006, color, hot ? 1 : 0.55, d, 0.032);
      }
    }
  }

  _drawShip(gl, at, shadow) {
    const s = this.ship, g = this.g, alt = PC.alt + 0.006 * Math.sin(this.t * 2.4), q = at(s.p, alt), w = WEAPONS[this.weapon].rgb;
    shadow(s.p, PC.shipAng * 1.1, alt);
    if (s.invuln > 0 && this.boostT <= 0 && this.warp <= 0 && Math.floor(s.invuln * 12) % 2) return;
    const up = V.norm(rotAxis(s.p, s.h, s.bank));
    gl.mesh('ship', q, PC.shipAng, quatBasis(s.h, up), [0.34, 0.36, 0.44], mix(w, WHITE, 0.55), 1, this.boostT > 0 ? 0.6 : 0);
    const back = V.mad(q, s.h, -PC.shipAng * 0.75), burn = Math.max(s.thrust, this.boostT > 0 ? 2.2 : 0);
    if (burn > 0.05) gl.sprite(back[0], back[1], back[2], 0.02 + 0.012 * burn, rgb(COLORS.thrust), 0.9, V.scale(s.h, -1), 0.03 * burn * rand(0.7, 1.2));
    if (this.muzzle > 0 && g.firing) { const m = V.mad(q, s.aim, PC.shipAng * 1.3); gl.sprite(m[0], m[1], m[2], 0.05 * this.muzzle, w, 0.8); }
    if (g.pu.shield > 0) {
      const k = g.pu.shield < 1.5 && Math.floor(g.pu.shield * 8) % 2 ? 0.3 : 1;
      gl.decal(DECAL.ring, s.p, 0.085, rgb(COLORS.shield), k, 0.3);
      gl.sprite(q[0], q[1], q[2], 0.1, rgb(COLORS.shield), 0.4 * k);
    }
    if (g.firing && g.aimHasDir) { // aim reticle
      const p = travel(s.p, s.aim, 0.3), k = at(p, PC.alt);
      gl.sprite(k[0], k[1], k[2], 0.02, w, 0.75);
    }
  }
}

// A slowly turning planet for behind the title screen.
let attract = null;
export function renderTitlePlanet(play, dt) {
  const gl = planetGL();
  if (!gl) return;
  attract ??= { focus: V.norm([0.4, 0.5, 1]), up: null, t: 0, cam: PlanetField.prototype._camera, drift: PlanetField.prototype._drift };
  attract.up ??= anyTangent(attract.focus);
  attract.t += dt;
  attract.drift(dt);
  gl.setTheme(THEMES[0]);
  gl.begin(attract.cam(play, { x: 0, y: 0 }, 0.82, 0.1), play);
  gl.end(attract.t);
}
