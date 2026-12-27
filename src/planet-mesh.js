// Low-poly models for Planet mode, generated in code so there are no assets to
// load. Every mesh is a plain triangle list, 6 floats per vertex: position,
// then barycentric coordinates the shader uses to draw glowing edges.
// Local axes: +x forward, +z away from the ground.
import { V } from './sphere.js';

const out = [];
const ranges = {};

// Only creases sharper than `crease` (radians) get a glowing edge, so solid
// shapes read as facets instead of a wireframe ball.
function add(name, tris, crease = 0) {
  const first = out.length / 6;
  const key = (a, b) => [a, b].map((p) => p.map((x) => Math.round(x * 1e4)).join()).sort().join('|');
  const normal = ([a, b, c]) => V.norm(V.cross(V.sub(b, a), V.sub(c, a)));
  const sides = new Map();
  for (const t of tris) for (let i = 0; i < 3; i++) { const k = key(t[i], t[(i + 1) % 3]); sides.set(k, [...(sides.get(k) || []), normal(t)]); }
  const hideEdge = (a, b) => { const n = sides.get(key(a, b)); return n.length === 2 && V.dot(n[0], n[1]) > Math.cos(crease); };
  for (const [a, b, c] of tris) {
    // An edge vanishes when the barycentric opposite it is 1 all along it.
    const ha = hideEdge(b, c) ? 1 : 0, hb = hideEdge(a, c) ? 1 : 0, hc = hideEdge(a, b) ? 1 : 0;
    out.push(...a, 1, hb, hc, ...b, ha, 1, hc, ...c, ha, hb, 1);
  }
  ranges[name] = { first, count: out.length / 6 - first };
}

// ---- icosphere ----
function icosphere(subdivisions) {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(V.norm);
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4],
    [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]].map((q) => q.map((i) => v[i]));
  for (let n = 0; n < subdivisions; n++) {
    f = f.flatMap(([a, b, c]) => {
      const ab = V.norm(V.add(a, b)), bc = V.norm(V.add(b, c)), ca = V.norm(V.add(c, a));
      return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
    });
  }
  return f;
}

const random = (seed) => (i) => { const s = Math.sin(seed * 91.7 + i * 47.3) * 43758.5453; return s - Math.floor(s); };

// Push vertices in and out: a few broad dents, then a rough jitter. Shared
// corners stay shared because the displacement depends only on position.
function rockify(tris, seed, depth, rough) {
  const r = random(seed);
  const dents = Array.from({ length: 7 }, (_, i) => ({
    d: V.norm([r(i) - 0.5, r(i + 20) - 0.5, r(i + 40) - 0.5]), k: (r(i + 60) - 0.62) * depth,
  }));
  const move = (p) => {
    let q = 1 + (r(p[0] * 13.7 + p[1] * 71.3 + p[2] * 37.9) - 0.5) * rough;
    for (const { d, k } of dents) q += k * Math.max(0, V.dot(p, d)) ** 2;
    return V.scale(p, q);
  };
  return tris.map((f) => f.map(move));
}

const place = (tris, seed, scale, offset) => { // tilt, scale, move
  const r = random(seed), x = V.norm([r(1) - 0.5, r(2) - 0.5, r(3) - 0.5]);
  const y = V.norm(V.cross(x, [r(4), r(5) - 0.5, r(6) - 0.7])), z = V.cross(x, y);
  return tris.map((t) => t.map((p) => V.add(offset, V.scale(V.add(V.add(V.scale(x, p[0]), V.scale(y, p[1])), V.scale(z, p[2])), scale))));
};

// Six-sided quartz point, long axis x.
function crystal(len, rad) {
  const ring = (x, k) => Array.from({ length: 6 }, (_, i) => [x, Math.cos(i * Math.PI / 3) * rad * k, Math.sin(i * Math.PI / 3) * rad * k]);
  const a = ring(-len * 0.45, 1), b = ring(len * 0.5, 0.86), A = [-len, 0, 0], B = [len, 0.08, 0.05], t = [];
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; t.push([a[j], a[i], A], [a[i], a[j], b[j]], [a[i], b[j], b[i]], [b[i], b[j], B]); }
  return t;
}

const CUBE = [[0, 1, 2], [1, 2, 0], [2, 0, 1]].flatMap(([x, y, z]) => [-1, 1].flatMap((s) => {
  const p = (a, b) => { const q = [0, 0, 0]; q[x] = s; q[y] = a * s; q[z] = b; return q; };
  return [[p(-1, -1), p(1, -1), p(1, 1)], [p(-1, -1), p(1, 1), p(-1, 1)]];
}));

// Each material has its own silhouette, so telling them apart never relies on
// colour alone: craggy stone, ice crystals, and gold in fused cubes like pyrite.
export const ROCK_MESHES = { stone: ['stone0', 'stone1', 'stone2'], ice: ['ice0', 'ice1'], gold: ['gold0', 'gold1'] };
ROCK_MESHES.stone.forEach((n, i) => add(n, rockify(icosphere(1), i + 1, 0.7, 0.42), 0.55));
ROCK_MESHES.ice.forEach((n, i) => add(n, [
  ...crystal(1.32, 0.68), ...place(crystal(0.72, 0.36), i + 3, 1, [0.1, 0.5, 0.35]), ...place(crystal(0.62, 0.3), i + 8, 1, [-0.3, -0.5, 0.2 - i * 0.5]),
], 0.1));
ROCK_MESHES.gold.forEach((n, i) => add(n, [
  ...place(CUBE, i + 1, 0.62, [0, 0, 0]), ...place(CUBE, i + 5, 0.42, [0.42, 0.34, 0.2]), ...place(CUBE, i + 9, 0.38, [-0.4, 0.1, -0.42]), ...place(CUBE, i + 13, 0.3, [0.05, -0.62, 0.3]),
], 0.1));
add('chunk', rockify(icosphere(0), 9, 0.9, 0.3));

// ---- ships ----
const mirror = (tris) => tris.concat(tris.map(([a, b, c]) => {
  const m = (p) => [p[0], -p[1], p[2]];
  return [m(a), m(c), m(b)];
}));

{
  const nose = [1.55, 0, 0.02], top = [-0.15, 0, 0.42], tail = [-0.75, 0, 0.2], belly = [-0.2, 0, -0.22];
  const hip = [-0.25, 0.42, 0.08], tip = [-0.95, 1.15, -0.05], notch = [-0.62, 0.42, 0.05], fin = [-1.05, 0.5, 0.4];
  add('ship', mirror([
    [nose, hip, top], [top, hip, tail], [hip, tip, notch], [hip, notch, tail], [notch, fin, tail],
    [nose, belly, hip], [hip, belly, tip], [belly, notch, tip], [belly, tail, notch],
  ]));
}
{
  const n = [1.3, 0, 0], t = [-0.4, 0, 0.45], b = [-0.4, 0, -0.35], w = [-1, 0.95, 0], q = [-0.35, 0.3, 0];
  add('hunter', mirror([[n, q, t], [q, w, t], [n, b, q], [q, b, w]]));
}
{
  // drone: a stubby spinning star
  const tris = [], n = 6;
  for (let i = 0; i < n; i++) {
    const a = (k) => (k / n) * Math.PI, at = (k, r) => [Math.cos(a(k)) * r, Math.sin(a(k)) * r, 0];
    const p0 = at(2 * i, 1.1), p1 = at(2 * i + 1, 0.5), p2 = at(2 * i + 2, 1.1), up = [0, 0, 0.55], dn = [0, 0, -0.45];
    tris.push([p0, p1, up], [p1, p2, up], [p1, p0, dn], [p2, p1, dn]);
  }
  add('drone', tris);
}
{
  const tris = [], n = 10, at = (i, r, z) => [Math.cos((i / n) * 2 * Math.PI) * r, Math.sin((i / n) * 2 * Math.PI) * r, z];
  for (let i = 0; i < n; i++) {
    tris.push([at(i, 1.2, 0), at(i + 1, 1.2, 0), at(i, 0.55, 0.3)], [at(i + 1, 1.2, 0), at(i + 1, 0.55, 0.3), at(i, 0.55, 0.3)]);
    tris.push([at(i, 0.55, 0.3), at(i + 1, 0.55, 0.3), [0, 0, 0.75]], [at(i + 1, 1.2, 0), at(i, 1.2, 0), [0, 0, -0.35]]);
  }
  add('ufo', tris);
}
{
  const top = [0, 0, 1], bot = [0, 0, -0.8], ring = [[1.35, 0, 0], [0, 0.6, 0], [-0.8, 0, 0], [0, -0.6, 0]];
  add('sniper', ring.flatMap((p, i) => [[p, ring[(i + 1) % 4], top], [ring[(i + 1) % 4], p, bot]]));
}
// Every face of a ball raised into a spike.
const spiked = (tris, h, inner) => tris.flatMap(([a, b, c]) => {
  const tip = V.scale(V.norm(V.add(V.add(a, b), c)), h);
  const [p, q, r] = [a, b, c].map((x) => V.scale(x, inner));
  return [[p, q, tip], [q, r, tip], [r, p, tip]];
});
add('mine', spiked(icosphere(0), 1.25, 0.7));
add('boss', spiked(icosphere(1), 1.18, 0.88));
{
  // pickup: a chunky octahedral capsule
  const e = [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]];
  add('pickup', e.flatMap((p, i) => [[p, e[(i + 1) % 4], [0, 0, 1]], [e[(i + 1) % 4], p, [0, 0, -1]]]));
  add('gem', e.flatMap((p, i) => [[V.scale(p, 0.6), V.scale(e[(i + 1) % 4], 0.6), [0, 0, 1.1]],
    [V.scale(e[(i + 1) % 4], 0.6), V.scale(p, 0.6), [0, 0, -1.1]]]));
}

export const MESH_DATA = new Float32Array(out);
export const MESH_RANGES = ranges;

// Unit disc in polar coordinates (radius, angle) for ground decals; fine enough
// to hug the sphere when a shockwave gets large.
export function discGrid(rings = 8, sectors = 40) {
  const v = [];
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < sectors; j++) {
      const r0 = i / rings, r1 = (i + 1) / rings, a0 = (j / sectors) * 2 * Math.PI, a1 = ((j + 1) / sectors) * 2 * Math.PI;
      v.push(r0, a0, r1, a0, r1, a1, r0, a0, r1, a1, r0, a1);
    }
  }
  return new Float32Array(v);
}
