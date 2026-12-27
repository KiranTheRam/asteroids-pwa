// Vector maths for moving around on a unit sphere. Positions are unit vectors;
// velocities are tangent to the surface, in radians per second.
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  mad: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], // a + b*s
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};

export const tangent = (p, v) => V.mad(v, p, -V.dot(v, p));
export const signedAngle = (n, a, b) => Math.atan2(V.dot(V.cross(a, b), n), V.dot(a, b));
export const angleBetween = (a, b) => Math.acos(Math.min(1, Math.max(-1, V.dot(a, b))));

// Unit tangent at p pointing along the surface toward q.
export function toward(p, q) {
  const t = tangent(p, q);
  return V.len(t) < 1e-6 ? anyTangent(p) : V.norm(t);
}

export function anyTangent(p, hint = [0, 1, 0]) {
  let t = tangent(p, hint);
  if (V.len(t) < 1e-3) t = tangent(p, [1, 0, 0]);
  return V.norm(t);
}

// Rodrigues rotation of v around a unit axis.
export function rotAxis(v, axis, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), d = V.dot(axis, v) * (1 - c), x = V.cross(axis, v);
  return [v[0] * c + x[0] * s + axis[0] * d, v[1] * c + x[1] * s + axis[1] * d, v[2] * c + x[2] * s + axis[2] * d];
}

// The surface point reached from p by travelling `ang` along unit tangent t.
export const travel = (p, t, ang) => V.norm(V.mad(V.scale(p, Math.cos(ang)), t, Math.sin(ang)));

export function randomTangent(p) {
  return rotAxis(anyTangent(p), p, Math.random() * Math.PI * 2);
}

// Move an entity {p, v} along its great circle. Runs for every entity each
// step, so it works in place.
export function moveP(e, dt) {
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

// Rotate a tangent direction u by the same turn that carries p to q, so it
// keeps its angle to the path (no snapping at any "pole").
export function carry(u, p, q) {
  const axis = V.cross(p, q), s = V.len(axis);
  if (s < 1e-9) return V.norm(tangent(q, u));
  const r = rotAxis(u, V.scale(axis, 1 / s), Math.atan2(s, V.dot(p, q)));
  return V.norm(tangent(q, r));
}

// ---- quaternions [x, y, z, w] ----
export function quatAxis(a, ang) {
  const s = Math.sin(ang / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(ang / 2)];
}

// Orientation whose local x/z axes are `x` (forward) and `z` (away from ground).
export function quatBasis(x, z) {
  const y = V.cross(z, x);
  const t = x[0] + y[1] + z[2];
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4];
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
    return [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
  }
  if (y[1] > z[2]) {
    const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
    return [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
  }
  const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
  return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s];
}
