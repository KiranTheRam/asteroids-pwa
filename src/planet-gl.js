// WebGL2 renderer for Planet mode: a planet with a baked surface, instanced
// low-poly meshes with glowing edges, ground decals (shadows, shockwaves) and
// additive glow sprites. It sits on its own canvas under the 2D one, which
// keeps drawing the HUD and touch controls.
import { MESH_DATA, MESH_RANGES, discGrid } from './planet-mesh.js';
import { settings } from './settings.js';

const FACE = 1024;                 // surface texture size per cube face
const MESH_STRIDE = 16, SPRITE_STRIDE = 12, DECAL_STRIDE = 10;

export const DECAL = { shadow: 0, ring: 1, target: 2, well: 3, glow: 4 };

const HEAD = '#version 300 es\nprecision highp float;\n';
const NOISE = `
float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= .5; } return s; }`;

const QUAD_VS = `${HEAD}in vec2 a; out vec2 v; void main() { v = a; gl_Position = vec4(a, 0., 1.); }`;

// Surface: dark land and sea, drawn like a glowing topographic map. Kept dim on
// purpose so rocks and shots always stand out. Alpha marks what pulses.
const BAKE_FS = `${HEAD}${NOISE}
uniform mat3 uFace; uniform vec3 uSea, uLand, uLine, uHot; uniform vec4 uShape; // seed, scale, ridges, sea level
in vec2 v; out vec4 o;
float height(vec3 d) {
  vec3 p = d * uShape.y + uShape.x;
  vec3 w = vec3(fbm(p + 3.), fbm(p + 11.), fbm(p + 23.)) - .5;
  float h = fbm(p + w * 1.6);
  float r = 1. - abs(2. * fbm(p * 1.3 + w + 40.) - 1.);
  return mix(h, r * r * .85, uShape.z);
}
void main() {
  vec3 d = normalize(uFace * vec3(v, 1.));
  float h = height(d), e = .004;
  vec3 t = normalize(cross(d, abs(d.y) < .9 ? vec3(0,1,0) : vec3(1,0,0))), b = cross(d, t);
  vec2 g = vec2(height(normalize(d + t * e)) - h, height(normalize(d + b * e)) - h) / e;
  float land = smoothstep(uShape.w - .012, uShape.w + .012, h);
  float lift = clamp((h - uShape.w) * 3., 0., 1.);
  vec3 c = mix(uSea * (.75 + .5 * h), uLand * (.55 + .9 * lift), land);
  c *= 1. + clamp(dot(g, vec2(.32, .24)), -.55, .8) * land;            // relief shading
  float k = h * 26., w = fwidth(k);
  float iso = 1. - smoothstep(w * .6, w * 1.5, abs(fract(k - .5) - .5));
  float coast = 1. - smoothstep(0., .007, abs(h - uShape.w));
  c += uLine * (iso * (.10 + .30 * lift) * land + coast * .55);
  float hot = smoothstep(.62, .8, fbm(d * uShape.y * 2.6 + 60.)) * (1. - smoothstep(0., .05, abs(fract(h * 9.) - .5))) * land;
  c += uHot * hot * .6;
  o = vec4(c, hot + coast * .35);
}`;

const PLANET_FS = `${HEAD}${NOISE}
uniform vec3 uE, uX, uY, uZ, uAtm, uHot, uSun; uniform vec4 uRay; uniform mat4 uVP; uniform samplerCube uMap; uniform float uT, uGlow;
in vec2 v; out vec4 o;
vec3 sky(vec3 d) {
  vec3 c = uAtm * .05 * smoothstep(.35, .8, noise(d * 2.4 + 5.));
  for (int i = 0; i < 2; i++) {
    float s = i == 0 ? 42. : 90.; vec3 q = d * s, g = floor(q); float r = hash(g + float(i) * 19.);
    if (r > .955) { float m = (r - .955) / .045; c += (1. - smoothstep(0., .16 + .1 * m, length(fract(q) - .5))) * (.35 + .65 * m) * mix(vec3(1.), uAtm * 1.4, fract(r * 91.)); }
  }
  return c;
}
void main() {
  vec3 d = normalize(uX * (v.x - uRay.z) * uRay.x + uY * (v.y - uRay.w) * uRay.y - uZ);
  float b = dot(uE, d), q = dot(uE, uE) - b * b, r = sqrt(max(q, 0.));  // r: ray's closest distance to the centre
  float cover = clamp((1. - r) / max(fwidth(r), 1e-5) + .5, 0., 1.);
  float halo = exp(-max(r - 1., 0.) * 9.);
  vec3 c = sky(d) + uAtm * halo * halo * (.25 + .5 * uGlow);
  gl_FragDepth = 1.;
  if (cover > 0. && b < 0.) {
    vec3 n = normalize(uE + d * (-b - sqrt(max(1. - q, 0.))));
    vec4 t = texture(uMap, n);
    float light = .5 + .75 * max(dot(n, uSun), 0.), rim = pow(1. - max(dot(n, -d), 0.), 2.6);
    vec3 s = t.rgb * light + uHot * t.a * (.10 + .08 * sin(uT * 1.7 + n.x * 9.)) * uGlow;
    s = mix(s, uAtm * .85, rim * .75);
    c = mix(c, s, cover);
    vec4 k = uVP * vec4(n, 1.); gl_FragDepth = cover > .5 ? k.z / k.w * .5 + .5 : 1.;
  }
  o = vec4(c + (hash(vec3(gl_FragCoord.xy, 1.)) - .5) / 255., 1.);
}`;

const MESH_VS = `${HEAD}
layout(location=0) in vec3 aP; layout(location=1) in vec3 aB; layout(location=2) in vec4 iP; layout(location=3) in vec4 iQ;
layout(location=4) in vec4 iC; layout(location=5) in vec4 iL; // iP pos+scale, iC face+flash, iL edge+edge strength
uniform mat4 uVP; out vec3 vW, vB; flat out vec4 vC, vL;
void main() {
  vec3 p = aP * iP.w; p += 2. * cross(iQ.xyz, cross(iQ.xyz, p) + iQ.w * p);
  vW = p + iP.xyz; vB = aB; vC = iC; vL = iL; gl_Position = uVP * vec4(vW, 1.);
}`;
const MESH_FS = `${HEAD}
uniform vec3 uE, uSun, uAtm; in vec3 vW, vB; flat in vec4 vC, vL; out vec4 o;
void main() {
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW))), e = normalize(uE - vW);
  float light = .30 + .95 * max(dot(n, uSun), 0.) + .15 * max(dot(n, normalize(vW)), 0.);
  vec3 a = smoothstep(vec3(0.), fwidth(vB) * 1.7, vB);
  float edge = 1. - min(min(a.x, a.y), a.z);
  vec3 c = vC.rgb * light + uAtm * .25 * pow(1. - max(dot(n, e), 0.), 2.);
  float near = 1. - smoothstep(0., .3, min(min(vB.x, vB.y), vB.z));
  c += vL.rgb * near * near * .22 * vL.a;                                 // light bleeding off the edges
  c = mix(c, vL.rgb, edge * vL.a * (.45 + .55 * light));
  o = vec4(mix(c, vec3(1.), vC.a), 1.);
}`;

const SPRITE_VS = `${HEAD}
layout(location=0) in vec2 aP; layout(location=2) in vec4 iP; layout(location=3) in vec4 iC; layout(location=4) in vec4 iD; // pos+size, colour+alpha, dir+length
uniform mat4 uVP; uniform vec3 uE, uX, uY; out vec2 vU; flat out float vL; flat out vec4 vC;
void main() {
  vec3 x = uX, y = uY; float k = 0.;
  if (iD.w > 0.) { x = iD.xyz; y = normalize(cross(x, uE - iP.xyz)); k = iD.w / iP.w; }
  vU = vec2(aP.x * (1. + k), aP.y); vL = k; vC = iC;
  gl_Position = uVP * vec4(iP.xyz + (x * vU.x + y * vU.y) * iP.w, 1.);
}`;
const SPRITE_FS = `${HEAD}
uniform float uGlow; in vec2 vU; flat in float vL; flat in vec4 vC; out vec4 o;
void main() {
  float d = length(vec2(max(abs(vU.x) - vL, 0.), vU.y));
  if (d > 1.) discard;
  float f = 1. - d, core = smoothstep(.62, .9, f), halo = f * f * f * .75 * uGlow;
  o = vec4((mix(vC.rgb, vec3(1.), core * .65) * core + vC.rgb * halo) * vC.a, 0.);
}`;

const DECAL_VS = `${HEAD}
layout(location=0) in vec2 aP; layout(location=2) in vec4 iP; layout(location=3) in vec4 iC; layout(location=4) in vec2 iK; // centre+angle, colour+alpha, kind+param
uniform mat4 uVP; out vec3 vN; out vec2 vU; flat out vec4 vC; flat out vec2 vK;
void main() {
  vec3 n = iP.xyz, t = normalize(cross(n, abs(n.y) < .9 ? vec3(0,1,0) : vec3(1,0,0))), b = cross(n, t);
  float a = aP.x * iP.w;
  vN = n * cos(a) + (t * cos(aP.y) + b * sin(aP.y)) * sin(a); vU = aP; vC = iC; vK = iK;
  gl_Position = uVP * vec4(vN * 1.002, 1.);
}`;
const DECAL_FS = `${HEAD}
uniform vec3 uE; uniform float uT; in vec3 vN; in vec2 vU; flat in vec4 vC; flat in vec2 vK; out vec4 o;
void main() {
  if (dot(normalize(vN), uE) < 1.) discard;                              // over the horizon
  float r = vU.x, k = vK.x, a = 0.;
  if (k < .5) { o = vec4(0., 0., 0., vC.a * (1. - smoothstep(.35, 1., r))); return; }
  if (k < 1.5) { float w = vK.y; a = smoothstep(1. - w, 1. - w * .25, r) * (1. - smoothstep(1. - w * .18, 1., r)); a += .12 * r * r * (1. - smoothstep(.97, 1., r)); }
  else if (k < 2.5) { float q = 1. - vK.y * .8; a = (1. - smoothstep(.0, .09, abs(r - .9))) * step(.45, fract(vU.y * 6. / 6.28318 + uT * .4)) + (1. - smoothstep(.0, .07, abs(r - q))) + .12; a *= step(r, .99); }
  else if (k < 3.5) { a = pow(.5 + .5 * sin(vU.y * 3. + 14. * r + uT * 5.), 3.) * (1. - r) * .8 + (1. - smoothstep(0., .035, abs(r - .96))) * .5; }
  else { a = (1. - r) * (1. - r); }
  o = vec4(vC.rgb * a * vC.a, 0.);
}`;

export class PlanetGL {
  constructor(canvas) {
    this.canvas = canvas;
    this.lost = false;
    this.theme = null;
    this.sprites = new Float32Array(2600 * SPRITE_STRIDE); this.nSprites = 0;
    this.decals = new Float32Array(160 * DECAL_STRIDE); this.nDecals = 0;
    this.meshes = new Map(Object.keys(MESH_RANGES).map((k) => [k, []]));
    this.meshBuf = new Float32Array(512 * MESH_STRIDE);
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
    this.ok = !!gl;
    if (!gl) return;
    // Phones drop the GPU context when backgrounded; rebuild when it returns.
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this._init(); const t = this.theme; this.theme = null; if (t) this.setTheme(t); });
    this._init();
  }

  _program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    }
    gl.linkProgram(p);
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  _init() {
    const gl = this.gl;
    this.progs = {
      bake: this._program(QUAD_VS, BAKE_FS), planet: this._program(QUAD_VS, PLANET_FS),
      mesh: this._program(MESH_VS, MESH_FS), sprite: this._program(SPRITE_VS, SPRITE_FS), decal: this._program(DECAL_VS, DECAL_FS),
    };
    const buffer = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
    const attribs = (list, stride, divisor, base = 0) => {
      for (const [loc, size, off] of list) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, (base + off) * 4);
        gl.vertexAttribDivisor(loc, divisor);
      }
    };
    this._attribs = attribs;
    const vao = (geometry, geoAttribs, geoStride) => {
      const a = gl.createVertexArray(); gl.bindVertexArray(a);
      buffer(geometry); attribs(geoAttribs, geoStride, 0);
      const inst = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      return { a, inst };
    };
    const QUAD = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.quad = vao(QUAD, [[0, 2, 0]], 2);
    for (const { p } of [this.progs.bake, this.progs.planet]) { gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); }
    for (const k of ['bake', 'planet']) for (const name of Object.keys(this.progs[k].u)) this.progs[k].u[name] = gl.getUniformLocation(this.progs[k].p, name);
    this.meshVao = vao(MESH_DATA, [[0, 3, 0], [1, 3, 3]], 6);
    this.spriteVao = vao(QUAD, [[0, 2, 0]], 2); attribs([[2, 4, 0], [3, 4, 4], [4, 4, 8]], SPRITE_STRIDE, 1);
    const disc = discGrid(); this.discCount = disc.length / 2;
    this.decalVao = vao(disc, [[0, 2, 0]], 2); attribs([[2, 4, 0], [3, 4, 4], [4, 2, 8]], DECAL_STRIDE, 1);
    gl.bindVertexArray(null);
    this.map = null;
  }

  // Bake a planet's surface into a cube map: once per planet, then it's a
  // single texture lookup per pixel.
  setTheme(theme) {
    if (!this.ok || this.theme === theme) return;
    this.theme = theme;
    if (this.lost) return;
    const gl = this.gl;
    if (!this.map) {
      this.map = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.map);
      gl.texStorage2D(gl.TEXTURE_CUBE_MAP, Math.log2(FACE) + 1, gl.RGBA8, FACE, FACE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      this.fb = gl.createFramebuffer();
    }
    const { p, u } = this.progs.bake;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.viewport(0, 0, FACE, FACE);
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.useProgram(p); gl.bindVertexArray(this.quad.a);
    gl.uniform3fv(u.uSea, theme.sea); gl.uniform3fv(u.uLand, theme.land); gl.uniform3fv(u.uLine, theme.line); gl.uniform3fv(u.uHot, theme.hot);
    gl.uniform4fv(u.uShape, theme.shape);
    const faces = [[0, 0, -1, 0, -1, 0, 1, 0, 0], [0, 0, 1, 0, -1, 0, -1, 0, 0], [1, 0, 0, 0, 0, 1, 0, 1, 0],
      [1, 0, 0, 0, 0, -1, 0, -1, 0], [1, 0, 0, 0, -1, 0, 0, 0, 1], [-1, 0, 0, 0, -1, 0, 0, 0, -1]];
    faces.forEach((m, i) => {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, this.map, 0);
      gl.uniformMatrix3fv(u.uFace, false, m);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.map);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
  }

  resize(w, h, dpr) {
    this.dpr = dpr; this.h = h;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) { this.canvas.width = pw; this.canvas.height = ph; }
  }

  // cam: { E, X, Y, Z } eye position and axes (looking along -Z), F focal length
  // in px, ox/oy screen offset in px. rect: the part of the screen to draw in.
  begin(cam, rect) {
    this.cam = cam; this.rect = rect;
    const { E, X, Y, Z, F } = cam, near = 0.05, far = 12;
    const ox = this.ox = (cam.ox * 2) / rect.w, oy = this.oy = (-cam.oy * 2) / rect.h;
    const sx = (2 * F) / rect.w, sy = (2 * F) / rect.h, a = (far + near) / (near - far), b = (2 * far * near) / (near - far);
    const tx = -(X[0] * E[0] + X[1] * E[1] + X[2] * E[2]), ty = -(Y[0] * E[0] + Y[1] * E[1] + Y[2] * E[2]), tz = -(Z[0] * E[0] + Z[1] * E[1] + Z[2] * E[2]);
    const m = this.vp = this.vp || new Float32Array(16);
    for (let i = 0; i < 3; i++) {
      m[i * 4] = sx * X[i] - ox * Z[i]; m[i * 4 + 1] = sy * Y[i] - oy * Z[i]; m[i * 4 + 2] = a * Z[i]; m[i * 4 + 3] = -Z[i];
    }
    m[12] = sx * tx - ox * tz; m[13] = sy * ty - oy * tz; m[14] = a * tz + b; m[15] = -tz;
    this.nSprites = this.nDecals = 0;
    for (const l of this.meshes.values()) l.length = 0;
  }

  // World position -> CSS px. `front` is false when the planet hides it.
  project(p) {
    const m = this.vp, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
    const E = this.cam.E;
    return { x: this.rect.x + (x + 1) * this.rect.w / 2, y: this.rect.y + (1 - y) * this.rect.h / 2, front: w > 0 && p[0] * E[0] + p[1] * E[1] + p[2] * E[2] > 1 };
  }

  mesh(name, p, scale, q, face, edge, edgeK = 1, flash = 0) { this.meshes.get(name).push(p, scale, q, face, edge, edgeK, flash); }

  sprite(x, y, z, size, c, alpha, dir = null, len = 0) {
    const i = this.nSprites * SPRITE_STRIDE, s = this.sprites;
    if (i >= s.length || alpha <= 0) return;
    s[i] = x; s[i + 1] = y; s[i + 2] = z; s[i + 3] = size; s[i + 4] = c[0]; s[i + 5] = c[1]; s[i + 6] = c[2]; s[i + 7] = alpha;
    if (dir) { s[i + 8] = dir[0]; s[i + 9] = dir[1]; s[i + 10] = dir[2]; }
    s[i + 11] = dir ? len : 0;
    this.nSprites++;
  }

  decal(kind, n, ang, c, alpha, param = 0) {
    const i = this.nDecals * DECAL_STRIDE;
    if (i >= this.decals.length || alpha <= 0) return;
    this.decals.set([n[0], n[1], n[2], ang, c[0], c[1], c[2], alpha, kind, param], i);
    this.nDecals++;
  }

  end(t) {
    if (this.lost || !this.map) return;
    const gl = this.gl, { cam, rect, theme, dpr } = this, glow = settings.glow ? 1 : 0;
    // light comes over the camera's shoulder so the play area is never in shade
    const sun = [0, 1, 2].map((i) => cam.Y[i] * 0.62 - cam.X[i] * 0.5 + cam.Z[i] * 0.6);
    gl.enable(gl.SCISSOR_TEST);
    const vx = Math.round(rect.x * dpr), vy = Math.round((this.h - rect.y - rect.h) * dpr), vw = Math.round(rect.w * dpr), vh = Math.round(rect.h * dpr);
    gl.viewport(vx, vy, vw, vh); gl.scissor(vx, vy, vw, vh);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.ALWAYS); gl.disable(gl.BLEND);

    let { p, u } = this.progs.planet;
    gl.useProgram(p); gl.bindVertexArray(this.quad.a);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.map);
    const common = () => { gl.uniformMatrix4fv(u.uVP, false, this.vp); gl.uniform3fv(u.uE, cam.E); };
    common();
    gl.uniform3fv(u.uX, cam.X); gl.uniform3fv(u.uY, cam.Y); gl.uniform3fv(u.uZ, cam.Z);
    gl.uniform4f(u.uRay, rect.w / (2 * cam.F), rect.h / (2 * cam.F), this.ox, this.oy);
    gl.uniform3fv(u.uAtm, theme.atm); gl.uniform3fv(u.uHot, theme.hot); gl.uniform3fv(u.uSun, sun);
    gl.uniform1f(u.uT, t); gl.uniform1f(u.uGlow, glow); gl.uniform1i(u.uMap, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // alpha 0 adds, alpha 1 covers
    const instanced = (vao, data, n, stride, verts, mode) => {
      if (!n) return;
      gl.bindVertexArray(vao.a); gl.bindBuffer(gl.ARRAY_BUFFER, vao.inst);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, n * stride), gl.STREAM_DRAW);
      gl.drawArraysInstanced(mode, 0, verts, n);
    };
    gl.disable(gl.DEPTH_TEST);
    ({ p, u } = this.progs.decal); gl.useProgram(p); common(); gl.uniform1f(u.uT, t);
    instanced(this.decalVao, this.decals, this.nDecals, DECAL_STRIDE, this.discCount, gl.TRIANGLES);

    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
    ({ p, u } = this.progs.mesh); gl.useProgram(p); common();
    gl.uniform3fv(u.uSun, sun); gl.uniform3fv(u.uAtm, theme.atm);
    this._drawMeshes();

    gl.enable(gl.BLEND); gl.depthMask(false);
    ({ p, u } = this.progs.sprite); gl.useProgram(p); common();
    gl.uniform3fv(u.uX, cam.X); gl.uniform3fv(u.uY, cam.Y); gl.uniform1f(u.uGlow, glow);
    instanced(this.spriteVao, this.sprites, this.nSprites, SPRITE_STRIDE, 4, gl.TRIANGLE_STRIP);
    gl.depthMask(true); gl.bindVertexArray(null);
  }

  _drawMeshes() {
    const gl = this.gl, FIELDS = 7;
    let n = 0;
    for (const l of this.meshes.values()) n += l.length / FIELDS;
    if (!n) return;
    if (this.meshBuf.length < n * MESH_STRIDE) this.meshBuf = new Float32Array(n * 2 * MESH_STRIDE);
    const b = this.meshBuf, draws = [];
    let i = 0;
    for (const [name, l] of this.meshes) {
      if (!l.length) continue;
      draws.push([MESH_RANGES[name], i, l.length / FIELDS]);
      for (let k = 0; k < l.length; k += FIELDS) {
        const p = l[k], q = l[k + 2], f = l[k + 3], e = l[k + 4], o = i * MESH_STRIDE;
        b[o] = p[0]; b[o + 1] = p[1]; b[o + 2] = p[2]; b[o + 3] = l[k + 1];
        b[o + 4] = q[0]; b[o + 5] = q[1]; b[o + 6] = q[2]; b[o + 7] = q[3];
        b[o + 8] = f[0]; b[o + 9] = f[1]; b[o + 10] = f[2]; b[o + 11] = l[k + 6];
        b[o + 12] = e[0]; b[o + 13] = e[1]; b[o + 14] = e[2]; b[o + 15] = l[k + 5];
        i++;
      }
    }
    gl.bindVertexArray(this.meshVao.a); gl.bindBuffer(gl.ARRAY_BUFFER, this.meshVao.inst);
    gl.bufferData(gl.ARRAY_BUFFER, b.subarray(0, n * MESH_STRIDE), gl.STREAM_DRAW);
    for (const [range, base, count] of draws) {
      this._attribs([[2, 4, 0], [3, 4, 4], [4, 4, 8], [5, 4, 12]], MESH_STRIDE, 1, base * MESH_STRIDE);
      gl.drawArraysInstanced(gl.TRIANGLES, range.first, range.count, count);
    }
  }
}

let shared;
// One renderer for the page, created the first time a planet is shown. Null
// when the device has no WebGL2.
export function planetGL() {
  if (shared === undefined) {
    try { shared = new PlanetGL(document.getElementById('planet')); if (!shared.ok) shared = null; } catch (e) { console.error(e); shared = null; }
  }
  return shared;
}
