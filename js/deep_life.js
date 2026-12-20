// TOUTATOUR — niveau 10 « Le Tunnel des Abysses » : la vie autour du tube transparent, d'après le croquis d'Eliot.
// Pieuvres rigolotes, requins à dents carrées, baudroies « oreilles de lapin » à lampion, piranhas, poissons à crête
// rayée, crabes qui marchent sur le tube, tortues, raies, baleine géante, méduses, boules de poissons argentés,
// rayons de lumière, plancton et lueurs lointaines. Aucun sable, aucun fond : du bleu, puis la nuit.
// API : L = TT.DeepLife.build(scene, { tube, quality, seed }) ; L.update(dt, time, camera, playerPos) ; L.dispose()
//       L.talkers [{ kind, group, pos, near, name }] ; L.setTalking(i, bool) ; L.stats()
// Technique : surfaces implicites (SDF) maillées une fois au chargement → modèles lisses d'un seul tenant ; une espèce =
// un InstancedMesh opaque (corps + coque d'encre dans la même géométrie) animé dans le vertex shader = 1 draw call.
// Placement en coordonnées de tube (s : abscisse, th : angle autour de l'axe, d : distance à l'axe), toujours d > R + gabarit.
// Repère des modèles : face vers +Z, haut vers +Y. update() n'alloue rien.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  if (!window.THREE) return;
  const PI = Math.PI, TAU = PI * 2, DEG = PI / 180;
  const clamp = TT.clamp, lerp = TT.lerp, sstep = TT.smoothstep, damp = TT.damp;

  const CLEAR = 10.95;      // m : rien ne s'approche plus près de l'axe du tube (R = 10)
  const AHEAD = 205, BEHIND = 45; // m : fenêtre d'activité autour du joueur
  const DOME_R = 190;       // m : rayon du fond d'abysse (au-delà, tout est dans la brume)

  const rgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];

  // ---------------------------------------------------------------------------
  // Surfaces implicites
  // ---------------------------------------------------------------------------
  const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
  const smax = (a, b, k) => -smin(-a, -b, k);
  function ell(x, y, z, cx, cy, cz, rx, ry, rz) {
    x -= cx; y -= cy; z -= cz;
    const ax = x / rx, ay = y / ry, az = z / rz;
    const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
    if (k0 < 1e-4) return -Math.min(rx, ry, rz);
    const bx = ax / rx, by = ay / ry, bz = az / rz;
    return (k0 * (k0 - 1)) / Math.sqrt(bx * bx + by * by + bz * bz);
  }
  // capsule conique de a vers b
  function rc(x, y, z, ax, ay, az, bx, by, bz, r1, r2) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const h = clamp(((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
    const ex = x - ax - dx * h, ey = y - ay - dy * h, ez = z - az - dz * h;
    return Math.sqrt(ex * ex + ey * ey + ez * ez) - (r1 + (r2 - r1) * h);
  }
  // nageoire : polygone (u, v) d'épaisseur th(u, v), arrondie ; (u, v, w) = coordonnées dans son plan
  function fin(pts, u, v, w, th, r) {
    const n = pts.length;
    let d = (u - pts[0][0]) * (u - pts[0][0]) + (v - pts[0][1]) * (v - pts[0][1]), s = 1;
    for (let i = 0, j = n - 1; i < n; j = i, i++) {
      const ex = pts[j][0] - pts[i][0], ey = pts[j][1] - pts[i][1], wx = u - pts[i][0], wy = v - pts[i][1];
      const t = clamp((wx * ex + wy * ey) / (ex * ex + ey * ey), 0, 1);
      const bx = wx - ex * t, by = wy - ey * t;
      d = Math.min(d, bx * bx + by * by);
      const c1 = v >= pts[i][1], c2 = v < pts[j][1], c3 = ex * wy > ey * wx;
      if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
    }
    const a = s * Math.sqrt(d) + r, b = Math.abs(w) - th + r;
    const ma = Math.max(a, 0), mb = Math.max(b, 0);
    return Math.sqrt(ma * ma + mb * mb) + Math.min(Math.max(a, b), 0) - r;
  }

  const _g = [0, 0, 0];
  function gradN(f, x, y, z) {
    const e = 0.02;
    let gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
    const l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
    _g[0] = gx / l; _g[1] = gy / l; _g[2] = gz / l;
    return _g;
  }
  // maillage « surface nets » : sommets lissés puis recalés sur la surface. b = [x0,y0,z0,x1,y1,z1]
  function mesher(f, b, h) {
    const x0 = Math.floor(b[0] / h) * h - h * 0.5, y0 = b[1], z0 = b[2];
    const nx = Math.ceil((b[3] - x0) / h) + 1, ny = Math.ceil((b[4] - y0) / h) + 1, nz = Math.ceil((b[5] - z0) / h) + 1;
    const V = new Float32Array(nx * ny * nz);
    for (let k = 0, o = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, o++) V[o] = f(x0 + i * h, y0 + j * h, z0 + k * h);
    const id = new Int32Array(nx * ny * nz).fill(-1);
    const P = [], N = [], I = [];
    const sy = nx, sz = nx * ny;
    const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const c = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const o = i + j * sy + k * sz;
      let m = 0;
      for (let q = 0; q < 8; q++) { c[q] = V[o + (q & 1) + (q & 2 ? sy : 0) + (q & 4 ? sz : 0)]; if (c[q] < 0) m++; }
      if (m === 0 || m === 8) continue;
      let px = 0, py = 0, pz = 0, n = 0;
      for (let e = 0; e < 12; e++) {
        const a = E[e][0], d = E[e][1];
        if (c[a] < 0 === c[d] < 0) continue;
        const t = c[a] / (c[a] - c[d]);
        px += (a & 1) + ((d & 1) - (a & 1)) * t;
        py += ((a >> 1) & 1) + (((d >> 1) & 1) - ((a >> 1) & 1)) * t;
        pz += ((a >> 2) & 1) + (((d >> 2) & 1) - ((a >> 2) & 1)) * t;
        n++;
      }
      let x = x0 + (i + px / n) * h, y = y0 + (j + py / n) * h, z = z0 + (k + pz / n) * h;
      for (let it = 0; it < 2; it++) {
        const d = clamp(f(x, y, z), -h * 0.4, h * 0.4), g = gradN(f, x, y, z);
        x -= g[0] * d * 0.9; y -= g[1] * d * 0.9; z -= g[2] * d * 0.9;
      }
      const g = gradN(f, x, y, z);
      id[o] = P.length / 3;
      P.push(x, y, z); N.push(g[0], g[1], g[2]);
    }
    const quad = (a, b2, c2, d, fl) => { if (a < 0 || b2 < 0 || c2 < 0 || d < 0) return; if (fl) I.push(a, b2, c2, a, c2, d); else I.push(a, c2, b2, a, d, c2); };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const o = i + j * sy + k * sz, s = V[o] < 0;
      if (s !== V[o + 1] < 0) quad(id[o - sy - sz], id[o - sz], id[o], id[o - sy], s);
      if (s !== V[o + sy] < 0) quad(id[o - 1 - sz], id[o - 1], id[o], id[o - sz], s);
      if (s !== V[o + sz] < 0) quad(id[o - 1 - sy], id[o - sy], id[o], id[o - 1], s);
    }
    return { P, N, I };
  }
  // point de la surface vu depuis c dans la direction d (marche depuis l'intérieur) → [x,y,z,nx,ny,nz]
  function proj(f, cx, cy, cz, dx, dy, dz, off) {
    const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    let t = 0;
    for (let i = 0; i < 60; i++) { const v = f(cx + dx * t, cy + dy * t, cz + dz * t); if (v > -0.0008) break; t += Math.max(0.002, -v * 0.85); }
    const x = cx + dx * t, y = cy + dy * t, z = cz + dz * t, g = gradN(f, x, y, z);
    return [x + g[0] * off, y + g[1] * off, z + g[2] * off, g[0], g[1], g[2]];
  }

  // géométrie three → { P, N, I } (option : matrice)
  const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
  function conv(g, m) {
    if (m) g.applyMatrix4(m);
    const r = { P: Array.from(g.attributes.position.array), N: Array.from(g.attributes.normal.array), I: g.index ? Array.from(g.index.array) : [...Array(g.attributes.position.count).keys()] };
    g.dispose();
    return r;
  }
  const M = (x, y, z, rx, ry, rz, sx, sy, sz) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
    new THREE.Vector3(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz));
  const ball = (x, y, z, r, w, h, sx, sy, sz) => {
    const g = conv(new THREE.SphereGeometry(1, w || 14, h || 10), M(x, y, z, 0, 0, 0, r * (sx || 1), r * (sy || 1), r * (sz || 1)));
    return g;
  };
  // tube effilé le long d'une polyligne (points [x,y,z], rayons r(u))
  function pipe(pts, r, sides) {
    const n = pts.length, P = [], N = [], I = [];
    const t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), ref = new THREE.Vector3(0.3, 0.1, 1).normalize();
    for (let i = 0; i < n; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(n - 1, i + 1)];
      t.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
      a.crossVectors(t, ref).normalize(); b.crossVectors(t, a);
      const rr = r(i / (n - 1));
      for (let j = 0; j < sides; j++) {
        const an = (j / sides) * TAU, c = Math.cos(an), s = Math.sin(an);
        const nx = a.x * c + b.x * s, ny = a.y * c + b.y * s, nz = a.z * c + b.z * s;
        P.push(pts[i][0] + nx * rr, pts[i][1] + ny * rr, pts[i][2] + nz * rr); N.push(nx, ny, nz);
        if (i < n - 1) { const q = i * sides + j, w = i * sides + ((j + 1) % sides); I.push(q, w, q + sides, w, w + sides, q + sides); }
      }
    }
    return { P, N, I };
  }

  // ---------------------------------------------------------------------------
  // Assemblage : couleur + données d'animation par sommet, puis coque d'encre (triangles retournés) à la suite
  // aMorph : déplacement bouche ouverte · aSkin : 4 poids propres à l'espèce
  // aFx : (épaisseur d'encre, lueur propre, masque de teinte 0 brut / 1 teinte A / 2 teinte B, matière)
  // matière : 0 peau · 1 œil · 2 encre · 3 lampion · 4 bouche / dents · 5 spéciale
  // ---------------------------------------------------------------------------
  function Builder() { this.p = []; this.n = []; this.c = []; this.mo = []; this.sk = []; this.fx = []; this.i = []; this.skin = null; }
  Builder.prototype.add = function (g, o) {
    const nv = g.P.length / 3, b0 = this.p.length / 3;
    const fc = typeof o.c === 'function', col = fc ? null : rgb(o.c), sk = o.skin !== undefined ? o.skin : this.skin;
    for (let i = 0; i < nv; i++) {
      const x = g.P[i * 3], y = g.P[i * 3 + 1], z = g.P[i * 3 + 2];
      this.p.push(x, y, z); this.n.push(g.N[i * 3], g.N[i * 3 + 1], g.N[i * 3 + 2]);
      const cc = fc ? rgb(o.c(x, y, z, g.N[i * 3], g.N[i * 3 + 1], g.N[i * 3 + 2])) : col;
      this.c.push(cc[0], cc[1], cc[2]);
      if (g.Mo) this.mo.push(g.Mo[i * 3], g.Mo[i * 3 + 1], g.Mo[i * 3 + 2]);
      else if (o.morph) { const q = o.morph(x, y, z); this.mo.push(q[0], q[1], q[2]); } else this.mo.push(0, 0, 0);
      const s = sk ? sk(x, y, z) : null;
      if (s) this.sk.push(s[0] || 0, s[1] || 0, s[2] || 0, s[3] || 0); else this.sk.push(0, 0, 0, 0);
      const msk = typeof o.mask === 'function' ? o.mask(x, y, z) : o.mask || 0;
      this.fx.push(o.ink || 0, o.em || 0, msk, o.mat || 0);
    }
    for (const k of g.I) this.i.push(b0 + k);
    return this;
  };
  Builder.prototype.build = function () {
    const n0 = this.p.length / 3, nt = this.i.length, map = new Int32Array(n0).fill(-1);
    const copy = (a, o, w) => { for (let k = 0; k < w; k++) a.push(a[o * w + k]); };
    for (let t = 0; t < nt; t += 3) {
      const tri = [this.i[t], this.i[t + 2], this.i[t + 1]];
      if (!(this.fx[tri[0] * 4] > 0)) continue;
      for (const v of tri) {
        if (map[v] < 0) {
          map[v] = this.p.length / 3;
          copy(this.p, v, 3); copy(this.n, v, 3); copy(this.c, v, 3); copy(this.mo, v, 3); copy(this.sk, v, 4); copy(this.fx, v, 4);
          this.fx[this.fx.length - 1] = 2;
        }
        this.i.push(map[v]);
      }
    }
    for (let v = 0; v < n0; v++) this.fx[v * 4] = 0; // la peau elle-même n'est pas gonflée
    const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
    g.setAttribute('position', new F(this.p, 3)); g.setAttribute('normal', new F(this.n, 3)); g.setAttribute('color', new F(this.c, 3));
    g.setAttribute('aMorph', new F(this.mo, 3)); g.setAttribute('aSkin', new F(this.sk, 4)); g.setAttribute('aFx', new F(this.fx, 4));
    g.setIndex(this.i);
    return g;
  };

  // Bouche posée sur la surface : sourire (bande sombre) dont la lèvre du bas descend quand ça parle (aMorph).
  // o : c centre de projection, w demi-largeur (rad), p0 hauteur (rad), k courbure du sourire, g0 / g1 ouverture fermée / ouverte (rad)
  function mouth(B, f, o) {
    const n = o.n || 18, R = 5, P = [], N = [], Mo = [], I = [], col = [];
    for (let i = 0; i <= n; i++) {
      const a = -1 + (2 * i) / n, yaw = a * o.w, e = Math.pow(Math.max(0, 1 - a * a), 0.45);
      const top = o.p0 + o.k * a * a;
      for (let j = 0; j < R; j++) {
        const v = j / (R - 1);
        const at = (gap) => { const pt = top - gap * e * v; return proj(f, o.c[0], o.c[1], o.c[2], Math.sin(yaw) * Math.cos(pt), Math.sin(pt), Math.cos(yaw) * Math.cos(pt), o.off || 0.03); };
        const q = at(o.g0), w = at(o.g1);
        P.push(q[0], q[1], q[2]); N.push(q[3], q[4], q[5]); Mo.push(w[0] - q[0], w[1] - q[1], w[2] - q[2]);
        col.push(j >= 3 && Math.abs(a) < 0.62 ? 0xff6f91 : j === 0 ? 0x35102c : 0x5c1638);
        if (i < n && j < R - 1) { const q0 = i * R + j; I.push(q0, q0 + 1, q0 + R, q0 + R, q0 + 1, q0 + R + 1); }
      }
    }
    let c = 0;
    B.add({ P, N, I, Mo }, { c: () => col[c++], mat: 4, skin: o.skin });
    // lèvre : trait d'encre épais au-dessus de la bouche
    return { top: (a) => { const yaw = a * o.w, pt = o.p0 + o.k * a * a; return proj(f, o.c[0], o.c[1], o.c[2], Math.sin(yaw) * Math.cos(pt), Math.sin(pt), Math.cos(yaw) * Math.cos(pt), o.off || 0.03); },
      low: (a, open) => { const yaw = a * o.w, e = Math.pow(Math.max(0, 1 - a * a), 0.45), pt = o.p0 + o.k * a * a - (open ? o.g1 : o.g0) * e; return proj(f, o.c[0], o.c[1], o.c[2], Math.sin(yaw) * Math.cos(pt), Math.sin(pt), Math.cos(yaw) * Math.cos(pt), o.off || 0.03); } };
  }
  // dent : boîte (carrée) ou pointe, posée au point q = [pos, normale], vers le bas (dir −1) ou le haut (+1)
  function tooth(B, q, w, h, t, sharp, dir, o) {
    const g = sharp ? new THREE.ConeGeometry(w * 0.62, h, 5, 1) : new THREE.BoxGeometry(w, h, t, 2, 2, 1);
    if (!sharp) { // coins adoucis : légèrement évasée
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const y = p.getY(i) / h; p.setX(i, p.getX(i) * (1 - 0.1 * (y + 0.5))); if (Math.abs(p.getX(i)) > w * 0.4 && y < -0.4) p.setY(i, p.getY(i) + h * 0.07); }
      g.computeVertexNormals();
    } else if (dir < 0) g.rotateX(PI);
    const z = new THREE.Vector3(q[3], q[4] * (sharp ? 0.35 : 0.05), q[5]).normalize(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = new THREE.Vector3().crossVectors(z, x);
    const m = new THREE.Matrix4().makeBasis(x, y, z);
    m.setPosition(q[0] + y.x * dir * h * 0.42 + z.x * t * 0.15, q[1] + y.y * dir * h * 0.42 + z.y * t * 0.15, q[2] + y.z * dir * h * 0.42 + z.z * t * 0.15);
    B.add(conv(g, m), Object.assign({ c: 0xfffdf2, mat: 4, ink: 0.03, em: 0.12 }, o));
  }

  // ---------------------------------------------------------------------------
  // Shaders
  // ---------------------------------------------------------------------------
  const BG = `
uniform vec3 uBgTop; uniform vec3 uBgMid; uniform vec3 uBgLow;
vec3 abyssBg(vec3 d) {
  vec3 c = mix(uBgMid, uBgTop, smoothstep(0.02, 0.85, d.y));
  return mix(c, uBgLow, smoothstep(0.10, -0.50, d.y));
}
`;
  const VS = (pars, deform) => `
attribute vec3 aMorph; attribute vec4 aSkin; attribute vec4 aFx;
attribute vec4 aInst; attribute vec3 aTA; attribute vec3 aTB;
uniform float uTime; uniform vec3 uPlayer; uniform vec4 uSwim; uniform vec4 uEye; uniform float uTurn;
varying vec3 vP; varying vec3 vRN; varying vec3 vN; varying vec3 vW; varying vec3 vCol; varying vec3 vTA; varying vec3 vTB;
varying vec4 vFx; varying vec4 vS; varying vec3 vLook; varying vec2 vI;
${pars}
void main() {
  mat4 M = instanceMatrix;
  mat3 M3 = mat3(M);
  float sc = length(M3[1]);
  float ph = aInst.x, seed = aInst.y, talk = aInst.z, act = aInst.w;
  vec3 p = position + aMorph * talk;
  vec3 n = normal;
  vP = position; vRN = normal; vS = aSkin; vFx = aFx; vI = aInst.zw;
  vec3 toP = normalize(transpose(M3) * (uPlayer - M[3].xyz));
  ${deform}
  float dist = distance(M[3].xyz, cameraPosition);
  p += n * aFx.x * (0.75 + dist * 0.016 / sc);
  vec4 wp = M * vec4(p, 1.0);
  // regard : axe de l'œil dévié vers le joueur
  vec3 ax = normalize(vec3(sign(position.x) * uEye.x, uEye.y, uEye.z));
  vec3 lk = toP; lk.y -= 0.06;
  vLook = normalize(ax * uEye.w + lk * (0.35 + 0.65 * step(0.0, dot(ax, lk))));
  vW = wp.xyz;
  vN = M3 * n;
  vTA = aTA; vTB = aTB;
  vCol = aFx.z > 1.5 ? color * aTB : (aFx.z > 0.5 ? color * aTA : color);
  #ifdef TT_AXIS
  gl_Position = projectionMatrix * viewMatrix * ttAxis(wp);
  #else
  gl_Position = projectionMatrix * viewMatrix * wp;
  #endif
}
`;
  const FS = (paint) => `
uniform float uTime; uniform vec3 uInk; uniform float uFogD; uniform vec4 uLid; uniform vec3 uIris; uniform float uCaust; uniform vec3 uRim;
varying vec3 vP; varying vec3 vRN; varying vec3 vN; varying vec3 vW; varying vec3 vCol; varying vec3 vTA; varying vec3 vTB;
varying vec4 vFx; varying vec4 vS; varying vec3 vLook; varying vec2 vI;
${BG}
float aa(float e, float v) { float w = fwidth(v) * 0.75 + 1e-5; return smoothstep(e - w, e + w, v); }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec3 N = normalize(vN), V = cameraPosition - vW;
  float dist = length(V); V /= dist;
  if (!gl_FrontFacing && vFx.w < 1.5) N = -N;
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float mat = floor(vFx.w + 0.5), em = vFx.y, gloss = 0.5;
  vec3 col = vCol;
  vec3 P = vP, RN = normalize(vRN);
  if (mat == 2.0) { em = 1.0; col = uInk; }
  else if (mat == 1.0) {
    // œil : iris, pupille, reflets et paupière dessinés ici → toujours nets
    vec3 L = normalize(vLook);
    float a = acos(clamp(dot(RN, L), -1.0, 1.0));
    vec3 ir = mix(uIris * 1.1, uIris * 0.55, smoothstep(0.34, 0.75, a));
    col = mix(ir, vec3(1.0), aa(uLid.z, a));
    col = mix(vec3(0.06, 0.04, 0.12), col, aa(uLid.w, a));
    col = mix(col, vec3(0.06, 0.04, 0.12), (1.0 - aa(0.045, abs(a - uLid.z))) * 0.8);
    vec3 h1 = normalize(L + vec3(0.16, 0.30, 0.0)), h2 = normalize(L + vec3(-0.18, -0.20, 0.0));
    col = mix(vec3(1.0), col, aa(0.15, acos(clamp(dot(RN, h1), -1.0, 1.0))));
    col = mix(vec3(0.85, 0.95, 1.0), col, aa(0.07, acos(clamp(dot(RN, h2), -1.0, 1.0))));
    float bl = fract(uTime * 0.23 + vS.w * 0.37 + vI.y * 0.0 + dot(floor(vTA * 9.0), vec3(0.13, 0.29, 0.41)));
    float lid = mix(uLid.x, -1.0, smoothstep(0.955, 0.972, bl) * (1.0 - smoothstep(0.982, 1.0, bl)));
    float ly = RN.y + uLid.y * abs(RN.x) * sign(RN.x * vP.x) ;
    float cl = aa(lid, ly);
    col = mix(col, vTA * 0.82, cl);
    col = mix(col, uInk, (1.0 - aa(0.05, abs(ly - lid))) * 0.9);
    em = mix(0.45, 0.0, cl); gloss = 1.0;
  }
  else if (mat != 4.0) { ${paint} }
  if (mat != 2.0) {
    float l = dot(N, normalize(vec3(0.12, 0.85, 0.0) + V * 0.62));
    float w = 0.05;
    vec3 sh = mix(vec3(0.50, 0.55, 0.90), vec3(0.80, 0.87, 1.0), smoothstep(-0.02 - w, -0.02 + w, l));
    sh = mix(sh, vec3(1.10, 1.10, 1.04), smoothstep(0.50 - w, 0.50 + w, l));
    vec3 lit = col * sh;
    lit += col * vec3(0.30, 0.12, 0.55) * max(-N.y, 0.0) * 0.35;             // rebond violet de l'abysse
    vec2 q = vW.xz * 0.55 + vW.y * 0.2;                                      // caustiques
    float ca = abs(sin(q.x * 1.7 + sin(q.y * 1.3 + uTime * 0.8) * 1.5 + uTime) + sin(q.y * 1.9 + sin(q.x * 1.5 - uTime * 0.6) * 1.4));
    ca = 1.0 - ca * 0.5; ca *= ca; ca *= ca;
    lit += (col * 0.6 + 0.25) * ca * max(N.y, 0.0) * uCaust;
    lit += uRim * smoothstep(0.52, 0.86, 1.0 - nv) * (0.30 + 0.70 * max(N.y * 0.6 + 0.4, 0.0)) * 0.75;
    vec3 H = normalize(V + normalize(vec3(0.3, 1.0, 0.2)));
    lit += gloss * 0.42 * smoothstep(0.972, 0.982, dot(N, H));
    col = mix(lit, col, em);
  }
  // teinte de profondeur : sujets nets jusqu'à ~45 m puis fondu exact dans le fond
  float f = max(dist - 24.0, 0.0) / uFogD;
  f = 1.0 - exp(-f * f * 1.35 - f * 0.22);
  f *= 1.0 - 0.30 * em * step(mat, 3.5) * (1.0 - step(1.5, mat) * step(mat, 2.5));
  f = max(f, smoothstep(150.0, 185.0, dist));
  gl_FragColor = vec4(mix(col, abyssBg(-V), clamp(f, 0.0, 1.0)), 1.0);
}
`;

  // ondulation de poisson (uSwim : amplitude, nombre d'onde, z de départ, longueur)
  const DEF_FISH = `
  { float yw = clamp(atan(toP.x, toP.z), -1.0, 1.0) * uTurn * act, k = smoothstep(uSwim.z - 0.42 * uSwim.w, uSwim.z + 0.12 * uSwim.w, p.z), z0 = uSwim.z - 0.36 * uSwim.w;
    float c = cos(yw * k), s = sin(yw * k); p.z -= z0; p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x); p.z += z0; n.xz = vec2(c * n.x + s * n.z, c * n.z - s * n.x); }
  { float w = clamp((uSwim.z - p.z) / uSwim.w, 0.0, 1.4); float f = uSwim.x * w * w, a = ph + p.z * uSwim.y;
    float dx = f * uSwim.y * cos(a) - 2.0 * uSwim.x * w / uSwim.w * sin(a);
    p.x += f * sin(a); n.z -= dx * n.x;
    p.y += aSkin.x * sin(ph * 0.5 + 0.8) ; n = normalize(n); }
`;

  // ---------------------------------------------------------------------------
  // Espèces — chacune renvoie { geo, deform, pars, paint, ... }
  // ---------------------------------------------------------------------------
  const ARM_PHI = [12, 40, 70, 101], ARM_Z = [0.30, -0.22, 0.20, -0.06], ARM_LEN = [4.9, 5.3, 5.5, 5.2];
  const ARMS = [];
  for (let i = 0; i < 8; i++) {
    const s = i < 4 ? 1 : -1, k = i % 4, a = (ARM_PHI[k] + (s > 0 ? 0 : 5)) * DEG;
    const d = new THREE.Vector3(s * Math.sin(a), -Math.cos(a), ARM_Z[k] * (s > 0 ? 1 : -0.9)).normalize();
    ARMS.push({ d, r: d.clone().multiplyScalar(0.95).add(new THREE.Vector3(0, -0.25, 0)), L: ARM_LEN[k] - (s > 0 ? 0 : 0.25) });
  }
  const SPEC = {};

  SPEC.octopus = (lo, H) => {
    const armR = (h) => 0.44 + 0.26 * (1 - h) * (1 - h) + 0.13 * sstep(0.72, 1, h);
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, 2.45, 0, 1.85, 1.85, 1.62);
      d = smin(d, ell(x, y, z, 0.35, 3.45, -0.35, 1.35, 1.25, 1.2), 0.9);
      d = smin(d, ell(x, y, z, 0, 0.15, 0, 1.35, 1.15, 1.05), 1.1);
      return d;
    };
    const arm = (a, x, y, z) => {
      const ex = x - a.r.x, ey = y - a.r.y, ez = z - a.r.z;
      const t = clamp((ex * a.d.x + ey * a.d.y + ez * a.d.z) / a.L, 0, 1);
      const qx = ex - a.d.x * a.L * t, qy = ey - a.d.y * a.L * t, qz = ez - a.d.z * a.L * t;
      return Math.sqrt(qx * qx + qy * qy + qz * qz) - armR(t);
    };
    const f = (x, y, z) => {
      let d = body(x, y, z);
      for (const a of ARMS) d = smin(d, arm(a, x, y, z), 0.42);
      return d;
    };
    const skin = (x, y, z) => {
      let b = 0, bd = 1e9;
      for (let i = 0; i < 8; i++) { const d = arm(ARMS[i], x, y, z); if (d < bd) { bd = d; b = i; } }
      const a = ARMS[b], s = clamp((x - a.r.x) * a.d.x + (y - a.r.y) * a.d.y + (z - a.r.z) * a.d.z, 0, a.L);
      const onBody = body(x, y, z);
      const k = sstep(0.0, 0.55, onBody);
      return [b, s * k, 0, sstep(0.75, 1.5, y) * (1 - sstep(0.35, 0.9, onBody))];
    };
    const head = (x, y, z) => [0, 0, 0, sstep(0.75, 1.5, y)];
    const B = new Builder();
    B.add(mesher(f, [-7.4, -7.0, -2.8, 7.4, 5.1, 2.8], 0.185 * H), { c: 0xffffff, mask: 1, ink: 0.07, skin });
    for (const s of [-1, 1]) B.add(ball(s * 0.74, 2.95, 1.28, 0.8, lo ? 14 : 20, lo ? 10 : 14, 0.94, 1.08, 0.8), { c: 0xffffff, mat: 1, ink: 0.06, skin: (x, y, z) => [0, 0, 0, 1] });
    mouth(B, body, { c: [0, 1.85, 0], w: 0.82, p0: -0.36, k: 0.34, g0: 0.11, g1: 0.62, skin: head, off: 0.035, n: lo ? 14 : 22 });
    return {
      geo: B.build(), eye: [0.1, 0.0, 1, 0.9], lid: [0.93, 0.0, 0.76, 0.46], iris: 0x35cdf5, grip: true, g: 2.4,
      pars: `attribute vec4 aGrip; uniform vec3 uRoot[8]; uniform vec3 uDir[8]; uniform float uLen[8];
        varying vec4 vArm;`,
      deform: `
  vArm = vec4(0.0);
  { // tête tournée vers le joueur
    float yaw = clamp(atan(toP.x, toP.z), -1.15, 1.15) * aSkin.w, pit = clamp(toP.y, -0.5, 0.5) * 0.7 * aSkin.w;
    float bob = sin(ph * 0.9) * 0.05 * aSkin.w;
    vec3 o = vec3(0.0, 1.7, 0.0);
    p -= o; p.xz *= 1.0 + bob; p.y *= 1.0 - bob;
    float c = cos(pit), s = sin(pit);
    p.yz = vec2(c * p.y + s * p.z, c * p.z - s * p.y); n.yz = vec2(c * n.y + s * n.z, c * n.z - s * n.y);
    c = cos(yaw); s = sin(yaw);
    p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x); n.xz = vec2(c * n.x + s * n.z, c * n.z - s * n.x);
    p += o;
  }
  if (aSkin.y > 0.0) {
    int ia = int(aSkin.x + 0.5);
    vec3 R0 = uRoot[ia], D = uDir[ia]; float LA = uLen[ia], sl = aSkin.y;
    float sg = D.x >= 0.0 ? 1.0 : -1.0, fi = float(ia), g = aGrip.w;
    vec3 S = normalize(cross(vec3(0.0, 0.0, 1.0), D)) * sg, Z = cross(D, S);
    Z *= sign(Z.z + 1e-4);
    vec3 o = p - (R0 + D * sl);
    float oD = dot(o, D), oS = dot(o, S), oZ = dot(o, Z);
    vArm = vec4(sl, oS, oZ, LA - sl);
    float up = step(0.5, abs(D.x)) * step(-0.4, D.y);                       // bras du haut : ceux qui font coucou
    float wv = act * up * (sg > 0.0 ? 1.0 : 0.35 + 0.65 * step(0.5, seed));
    vec3 C = R0; float ds = sl / 8.0; float al = 0.0, be = 0.0;
    vec3 T = D, SS = S, ZZ = Z;
    float dr = g * up * 0.9;
    float curl = (0.55 + 0.35 * sin(fi * 2.4 + seed * 6.0)) * (1.0 - 0.6 * g);
    for (int i = 0; i < 9; i++) {
      float sm = i < 8 ? (float(i) + 0.5) * ds : sl, u = sm / LA;
      al = curl * u * u * 1.5 + smoothstep(0.08, 0.4, u) * (0.20 + 0.55 * u) * u * 0.95 * sin(u * 4.4 - ph + fi * 1.9) * (1.0 - 0.65 * g)
         - dr * smoothstep(0.05, 0.6, u) + wv * (0.95 * smoothstep(0.1, 0.55, u) + 0.75 * u * sin(ph * 2.6 + sg - u * 1.5));
      float be0 = smoothstep(0.08, 0.4, u) * (0.16 + 0.5 * u) * sin(u * 3.2 - ph * 0.8 + fi * 1.1) * 0.8;
      float beG = 1.15 * smoothstep(0.0, 0.5, sm) * (1.0 - smoothstep(1.4, 3.6, sm)) + D.y * D.y * sm * sc / 11.5;
      be = mix(be0, beG, g);
      float ca = cos(al), sa = sin(al), cb = cos(be), sb = sin(be);
      vec3 A = D * ca + S * sa;
      T = A * cb + Z * sb; SS = S * ca - D * sa; ZZ = Z * cb - A * sb;
      if (i < 8) C += T * ds;
    }
    float nD = dot(n, D), nS = dot(n, S), nZ = dot(n, Z);
    p = C + T * oD + SS * oS + ZZ * oZ;
    n = normalize(T * nD + SS * nS + ZZ * nZ);
  }
  if (aGrip.w > 0.01) { // contact avec le verre : rien ne traverse, les bras s'aplatissent dessus
    vec2 ctr = vec2(0.0, aGrip.x) + aGrip.yz * p.x * p.x * 0.5;
    vec2 r = p.yz - ctr; float l = length(r), mn = ${(CLEAR + 0.3).toFixed(2)} / sc, th = 0.55;
    if (l < mn + th) { float q = clamp((l - mn + th * 1.5) / (th * 2.5), 0.0, 1.0); p.yz = ctr + r / l * (mn + th * q); }
  }`,
      fsPars: 'varying vec4 vArm;',
      paint: `
    float TBm = 0.0;
    if (vArm.x > 0.45) { // ventouses : deux rangées de ronds clairs sur le dessous du bras
      float sd = sign(vArm.y), q = vArm.x / 0.60 + sd * 0.25, r = length(vec2((fract(q) - 0.5) * 0.60, abs(vArm.y) - 0.215));
      float big = mix(0.185, 0.13, smoothstep(1.0, 5.0, vArm.x)), on = aa(0.14, vArm.z);
      col = mix(col, mix(col, vTB, 0.30), on * smoothstep(0.12, 0.30, vArm.z) * smoothstep(0.45, 1.6, vArm.x));
      on *= step(1.5, floor(q)) * step(0.02, vArm.w) * step(0.62 * (1.0 - fract(q)), vArm.w + 0.1);
      col = mix(col, vTB, on * (1.0 - aa(big, r)));
      col = mix(col, vTA * 0.72, on * (1.0 - aa(big * 0.45, r)));
    }
    float ck = min(length((P.xy - vec2(1.45, 2.02)) * vec2(1.0, 1.35)), length((P.xy - vec2(-1.45, 2.02)) * vec2(1.0, 1.35)));
    if (P.z > 0.0) col = mix(col, vec3(1.0, 0.42, 0.55), (1.0 - smoothstep(0.26, 0.36, ck)) * 0.65);
    if (P.y > 3.2 || (P.z < 0.1 && P.y > 1.2)) { // taches de rousseur
      vec2 g = vec2(atan(P.x, P.z + 0.2) * 1.9, P.y * 1.25), id = floor(g); vec2 o = vec2(h21(id), h21(id + 7.1)) * 0.4 + 0.3;
      float r = length(fract(g) - o), R = 0.10 + 0.16 * h21(id + 3.3);
      col = mix(col, vTB, (1.0 - aa(R, r)) * 0.75);
    }
    col *= mix(0.86, 1.05, smoothstep(-5.0, 4.0, P.y));`,
    };
  };

  SPEC.shark = (lo, H) => {
    const dors = [[1.25, 0.6], [-0.15, 3.15], [-0.75, 0.6]], tail = [[-3.9, 0.02], [-5.7, 2.25], [-5.35, 0.1], [-5.75, -1.9]];
    const pec = [[1.15, 0.7], [-0.75, 3.35], [-0.95, 2.6], [-0.15, 0.6]];
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, 0, 0.1, 1.32, 1.38, 3.4);
      d = smin(d, rc(x, y, z, 0, 0.06, 2.1, 0, 0.36, 4.25, 1.0, 0.24), 0.7);
      d = smin(d, rc(x, y, z, 0, 0.0, -2.2, 0, 0.1, -4.4, 0.78, 0.2), 0.6);
      return d;
    };
    const f = (x, y, z) => {
      let d = body(x, y, z);
      d = smin(d, fin(dors, z, y, x, 0.14 + 0.14 * clamp((3.2 - y) / 2, 0, 1), 0.13), 0.35);
      d = smin(d, fin(tail, z, y, x, 0.17, 0.14), 0.3);
      const ax = Math.abs(x), c = 0.89, s = 0.45, u = ax * c - (y + 0.35) * s, w = ax * s + (y + 0.35) * c;
      d = smin(d, fin(pec, z, u, w, 0.15 + 0.07 * clamp((3.2 - u) / 2.4, 0, 1), 0.14), 0.3);
      return d;
    };
    const B = new Builder();
    B.skin = (x, y, z) => [Math.max(0, Math.abs(x) - 1.2) * 0.16, 0, 0, 0];
    B.add(mesher(f, [-3.6, -2.4, -6.1, 3.6, 3.5, 4.8], 0.15 * H), { c: 0xffffff, mask: 1, ink: 0.06 });
    for (const s of [-1, 1]) B.add(ball(s * 0.80, 0.66, 2.72, 0.40, 14, 10, 0.75, 1.05, 1), { c: 0xffffff, mat: 1, ink: 0.045 });
    const mo = mouth(B, body, { c: [0, -0.05, 2.1], w: 1.18, p0: -0.17, k: 0.20, g0: 0.17, g1: 0.62, off: 0.03, n: lo ? 16 : 26 });
    const K = 7; // grandes dents carrées du croquis
    for (let i = 0; i < K; i++) {
      const a = -0.74 + (1.48 * i) / (K - 1), q = mo.top(a), big = 1 - 0.2 * Math.abs(a) + (i % 3 === 1 ? 0.1 : 0);
      tooth(B, q, 0.35 * (1 - 0.15 * Math.abs(a)), 0.54 * big, 0.2, false, -1, { ink: 0.045 });
    }
    return {
      geo: B.build(), eye: [1, 0.15, 0.55, 1.2], lid: [0.72, 0.15, 0.60, 0.40], iris: 0xffc53a, swim: [0.95, 0.62, 2.6, 8.2], g: 3.9, turn: 1.0, deform: DEF_FISH,
      paint: `
    float e = P.y + 0.34 + 0.16 * sin(P.z * 1.3 + 0.6) - 0.32 * smoothstep(2.4, 4.2, P.z) + 0.5 * smoothstep(-2.4, -4.2, P.z);
    float belly = (1.0 - aa(0.0, e)) * (1.0 - step(1.45, abs(P.x)) * step(0.0, RN.y));
    col = mix(col, vTB, belly);
    if (P.z > 0.95 && P.z < 2.05 && abs(P.x) > 0.6 && P.y > -0.55 && P.y < 0.72) { // ouïes
      float g = abs(fract((P.z + 0.22 * P.y - 0.95) / 0.34) - 0.5) * 0.34;
      col = mix(col, uInk, (1.0 - aa(0.035, g)) * smoothstep(-0.55, -0.45, P.y) * (1.0 - smoothstep(0.6, 0.72, P.y)));
    }
    float ck = length((P.zy - vec2(2.25, 0.16)) * vec2(1.0, 1.3));
    col = mix(col, vec3(1.0, 0.50, 0.62), (1.0 - smoothstep(0.16, 0.26, ck)) * 0.6);
    col *= 1.0 - 0.16 * smoothstep(0.9, 2.6, P.y) ;`,
    };
  };

  SPEC.angler = (lo, H) => {
    const LP = [0, 4.75, 2.7]; // lampion
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, 0, 0, 2.0, 1.85, 2.0);
      d = smin(d, ell(x, y, z, 0, -0.55, 0.7, 1.75, 1.25, 1.55), 0.5);
      return d;
    };
    const ear = (x, y, z) => { // « oreilles de lapin » : longues nageoires à bout rond
      const ax = Math.abs(x);
      const h = clamp((y - 1.2) / 3.4, 0, 1), cx = 0.72 + 0.62 * h, cz = -0.55 - 1.25 * h * h, r = 0.36 + 0.2 * Math.sin(h * PI * 0.8);
      const qy = y - (1.2 + 3.4 * h), u = (ax - cx) / 1.15, w = (z - cz) / 0.55;
      return (Math.sqrt(u * u + qy * qy + w * w) - r) * 0.55;
    };
    const tailP = [[-2.2, 0.0], [-3.9, 1.35], [-3.65, 0.0], [-3.9, -1.2]];
    const f = (x, y, z) => {
      let d = smin(body(x, y, z), ear(x, y, z), 0.3);
      d = smin(d, rc(x, y, z, 0, 0, -1.5, 0, 0.05, -2.9, 0.75, 0.25), 0.5);
      d = smin(d, fin(tailP, z, y, x, 0.13, 0.08), 0.25);
      const ax = Math.abs(x);
      d = smin(d, ell(ax, y, z, 2.25, -0.45, -0.55, 0.75, 0.45, 0.28), 0.25);
      return d;
    };
    const B = new Builder();
    B.skin = (x, y, z) => { const e = y > 1.5 && z < 0.3 ? sstep(1.5, 4.6, y) : 0; return [0, e, Math.max(0, Math.abs(x) - 1.9), 0]; };
    B.add(mesher(f, [-3.2, -2.1, -4.1, 3.2, 5.4, 2.5], 0.16 * H), { c: 0xffffff, mask: 1, ink: 0.06 });
    for (const s of [-1, 1]) B.add(ball(s * 0.95, 0.85, 1.52, 0.52, 16, 12, 1, 1.05, 0.8), { c: 0xffffff, mat: 1, ink: 0.05 });
    const mo = mouth(B, body, { c: [0, -0.35, 0.3], w: 1.12, p0: -0.10, k: 0.36, g0: 0.2, g1: 0.66, off: 0.035, n: lo ? 16 : 26 });
    for (let i = 0; i < 7; i++) { const a = -0.78 + (1.56 * i) / 6; tooth(B, mo.top(a), 0.26, i % 2 ? 0.3 : 0.46, 0.12, true, -1); }
    for (let i = 0; i < 6; i++) {
      const a = -0.62 + (1.24 * i) / 5, q = mo.low(a, 0), w = mo.low(a, 1), dl = [w[0] - q[0], w[1] - q[1], w[2] - q[2]];
      tooth(B, q, 0.26, i % 2 ? 0.44 : 0.3, 0.12, true, 1, { morph: () => dl });
    }
    // tige souple + lampion ovale rayé (incliné, comme sur le dessin)
    const rod = [];
    for (let i = 0; i <= 12; i++) { const u = i / 12; rod.push([0, 1.55 + 4.1 * Math.sin(u * 1.9) * (1 - 0.18 * u), 0.55 + 0.1 * u + 2.05 * u * u]); }
    const rw = (y, z) => clamp((z - 0.55) / 2.15, 0, 1);
    B.add(pipe(rod, (u) => 0.13 - 0.05 * u, 6), { c: 0xffffff, mask: 1, ink: 0.04, skin: (x, y, z) => [rw(y, z), 0, 0, 0] });
    LP[1] = rod[12][1] - 0.62; LP[2] = rod[12][2] + 0.05;
    const lan = conv(new THREE.SphereGeometry(1, 20, 14), M(0, LP[1], LP[2], 0.35, 0, 0.45, 0.62, 0.9, 0.62));
    B.add(lan, { c: 0xffd84a, mat: 3, em: 1, ink: 0.05, skin: () => [1, 0, 0, 0] });
    B.add(conv(new THREE.CylinderGeometry(0.2, 0.28, 0.22, 10), M(-0.36, LP[1] + 0.72, LP[2] + 0.28, 0.35, 0, 0.45)), { c: 0x6b3a1e, ink: 0.04, skin: () => [1, 0, 0, 0] });
    return {
      geo: B.build(), eye: [0.35, 0.1, 1, 0.9], lid: [0.70, -0.25, 0.70, 0.42], iris: 0x39e0c0, g: 3.4, lamp: LP,
      deform: `
  { float w = clamp((-1.2 - p.z) / 2.6, 0.0, 1.0); p.x += 0.5 * w * w * sin(ph + p.z * 0.9);
    float r = aSkin.x * aSkin.x; p.x += r * 0.55 * sin(ph * 0.45); p.y += r * 0.18 * sin(ph * 0.9 + 1.0); p.z += r * 0.25 * cos(ph * 0.45);
    float e = aSkin.y * aSkin.y; p.x += sign(position.x) * e * (0.16 + 0.22 * sin(ph * 0.6 + sign(position.x) * 0.5)); p.z += e * 0.35 * sin(ph * 0.5 + position.x);
    p.y += aSkin.z * 0.8 * sin(ph * 1.3); }`,
      paint: `
    vec3 LP = vec3(0.0, ${LP[1].toFixed(2)}, ${LP[2].toFixed(2)});
    if (mat == 3.0) { // lampion rayé
      vec3 q = P - LP; float b = q.y * 0.86 + q.x * -0.42 + q.z * 0.28;
      float st = aa(0.0, sin(b * 9.5));
      col = mix(vec3(1.0, 0.47, 0.12), vec3(1.0, 0.93, 0.45), st);
      col += 0.35 * nv * nv; em = 1.0;
    } else {
      float b = 1.0 - aa(0.0, P.y + 0.75 + 0.1 * sin(P.x * 3.0)); if (P.y < 1.0) col = mix(col, vTB, b * step(-2.2, P.z));
      if (P.y > 1.75 && P.z < 0.2) { // intérieur rose des oreilles
        float cx = 0.72 + 0.62 * clamp((P.y - 1.2) / 3.4, 0.0, 1.0);
        float d = length(vec2((abs(P.x) - cx) / 0.30, (P.y - 3.4) / 1.35));
        if (RN.z > 0.15) col = mix(vec3(1.0, 0.55, 0.78), col, aa(1.0, d));
      }
      vec2 g = vec2(atan(P.x, P.z) * 2.6, P.y * 1.6), id = floor(g); float r = length(fract(g) - 0.5);
      if (P.z < 0.7 && P.y < 1.6 && h21(id) > 0.45) { float k = 1.0 - aa(0.15, r); col = mix(col, vec3(0.35, 1.0, 0.85), k); em = max(em, k * (0.6 + 0.4 * sin(uTime * 2.0 + id.x))); }
      vec3 L = LP - P; float ld = length(L); float k = max(dot(RN, L / ld), 0.0) / (1.0 + ld * ld * 0.05);
      col += vec3(1.0, 0.62, 0.18) * k * 0.55 * (0.4 + col);
    }`,
    };
  };

  SPEC.piranha = (lo, H) => {
    const tail = [[-0.75, 0.0], [-1.62, 0.62], [-1.3, 0.0], [-1.62, -0.56]], dors = [[0.15, 0.5], [-0.35, 1.22], [-0.7, 0.4]], anal = [[-0.2, -0.45], [-0.75, -0.98], [-0.8, -0.2]];
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, 0, 0.1, 0.44, 0.74, 0.95);
      d = smin(d, ell(x, y, z, 0, -0.22, 0.5, 0.42, 0.5, 0.62), 0.25);
      return smin(d, rc(x, y, z, 0, 0, -0.6, 0, 0, -1.0, 0.3, 0.12), 0.25);
    };
    const f = (x, y, z) => {
      let d = smin(body(x, y, z), fin(tail, z, y, x, 0.06, 0.04), 0.12);
      d = smin(d, fin(dors, z, y, x, 0.06, 0.04), 0.1);
      d = smin(d, fin(anal, z, y, x, 0.06, 0.04), 0.1);
      const ax = Math.abs(x);
      return smin(d, ell(ax, y + (ax - 0.4) * 0.5, z, 0.62, -0.2, 0.05, 0.3, 0.07, 0.18), 0.1);
    };
    const B = new Builder();
    B.skin = (x) => [Math.max(0, Math.abs(x) - 0.45) * 0.5, 0, 0, 0];
    B.add(mesher(f, [-1.1, -1.15, -1.8, 1.1, 1.35, 1.25], 0.072 * H), { c: 0xffffff, mask: 1, ink: 0.028 });
    for (const s of [-1, 1]) B.add(ball(s * 0.33, 0.30, 0.62, 0.25, 14, 10, 0.75, 1, 1), { c: 0xffffff, mat: 1, ink: 0.022 });
    const mo = mouth(B, body, { c: [0, -0.15, 0.3], w: 1.28, p0: -0.10, k: 0.10, g0: 0.36, g1: 0.95, off: 0.014, n: lo ? 12 : 18 });
    for (let i = 0; i < 9; i++) { const a = -0.84 + (1.68 * i) / 8; tooth(B, mo.top(a), 0.15, 0.19 + 0.03 * (i % 2), 0.05, true, -1, { ink: 0.012 }); }
    for (let i = 0; i < 8; i++) {
      const a = -0.72 + (1.44 * i) / 7, q = mo.low(a, 0), w = mo.low(a, 1), dl = [w[0] - q[0], w[1] - q[1], w[2] - q[2]];
      tooth(B, q, 0.15, 0.19, 0.05, true, 1, { ink: 0.012, morph: () => dl });
    }
    return {
      geo: B.build(), eye: [1, 0.1, 0.6, 1.1], lid: [0.42, -0.55, 0.62, 0.40], iris: 0xffe04a, swim: [0.30, 2.6, 0.7, 2.3], g: 1.4, turn: 0.6, deform: DEF_FISH,
      paint: `
    float e = P.y + 0.12 + 0.28 * P.z; col = mix(vTB, col, aa(0.0, e + 0.05 * sin(P.z * 12.0)));
    vec2 g = P.zy * 4.6; g.x += step(1.0, mod(g.y, 2.0)) * 0.5; float r = length(fract(g) - 0.5);
    if (e > 0.05 && P.z < 0.35 && P.z > -0.85 && abs(P.x) > 0.08) col = mix(col, vec3(1.0, 0.92, 0.55), (1.0 - aa(0.16, r)) * 0.7);`,
    };
  };

  SPEC.crest = (lo, H) => { // poisson à crête rayée, dos arqué, queue en éventail
    const arc = (z) => 0.30 * (1 - (z * z) / 1.7);
    const body = (x, y, z) => {
      y -= arc(z);
      let d = ell(x, y, z, 0, 0, 0.05, 0.34, 0.46, 1.12);
      d = smin(d, ell(x, y, z, 0, 0.04, 0.92, 0.27, 0.27, 0.36), 0.22);
      return smin(d, rc(x, y, z, 0, 0, -0.8, 0, -0.04, -1.28, 0.2, 0.075), 0.2) * 0.85;
    };
    const crest = (x, y, z) => { // bande haute tout le long du dos
      const yy = y - arc(z), top = 0.46 * Math.sqrt(Math.max(0, 1 - (z * z) / 1.3)) + 0.34 * sstep(-1.15, -0.7, z) * (1 - sstep(0.55, 0.95, z));
      const a = Math.max(yy - top, -yy + 0.1, z - 0.86, -z - 1.1);
      return smax(a * 0.75, Math.abs(x) - 0.085, 0.09);
    };
    const f = (x, y, z) => {
      let d = smin(body(x, y, z), crest(x, y, z), 0.07);
      for (let i = -2; i <= 2; i++) { // éventail : 5 rayons
        const a = i * 0.30 - 0.1; const by = arc(-1.25);
        d = smin(d, rc(x * 1.5, y, z, 0, by - 0.04, -1.22, 0, by - 0.04 + Math.sin(a) * 0.95, -1.22 - Math.cos(a) * 0.85, 0.06, 0.12), 0.06);
      }
      const ax = Math.abs(x);
      return smin(d, ell(ax, y + (ax - 0.3) * 0.5, z + (ax - 0.3) * 0.6, 0.52, 0.18, 0.2, 0.3, 0.07, 0.17), 0.08);
    };
    const B = new Builder();
    B.skin = (x) => [Math.max(0, Math.abs(x) - 0.35) * 0.6, 0, 0, 0];
    B.add(mesher(f, [-1.0, -0.95, -2.3, 1.0, 1.3, 1.45], 0.078 * H), { c: 0xffffff, mask: 1, ink: 0.026 });
    for (const s of [-1, 1]) B.add(ball(s * 0.215, 0.30, 0.90, 0.165, lo ? 10 : 12, 8, 0.75, 1.05, 1), { c: 0xffffff, mat: 1, ink: 0.02 });
    mouth(B, body, { c: [0, 0.10, 0.85], w: 1.15, p0: -0.36, k: 0.36, g0: 0.22, g1: 0.75, off: 0.012, n: 10 });
    return {
      geo: B.build(), eye: [1, 0.1, 0.75, 1.0], lid: [0.82, 0, 0.72, 0.46], iris: 0x5a3bd6, swim: [0.34, 2.1, 0.8, 2.8], g: 1.5, turn: 0.7, deform: DEF_FISH,
      paint: `
    float ya = P.y - 0.30 * (1.0 - P.z * P.z / 1.7), yt = 0.40 * sqrt(max(0.0, 1.0 - P.z * P.z / 1.3));
    float cr = aa(yt, ya) * step(-1.12, P.z) * step(P.z, 0.9);
    float st = aa(0.0, sin(P.z * 19.0 + ya * 2.0));
    col = mix(col, mix(vec3(1.0, 0.98, 0.9), vTB, st), cr);
    col = mix(col, uInk, (1.0 - aa(0.018, abs(ya - yt))) * step(-1.05, P.z) * step(P.z, 0.82) * 0.9);
    if (cr < 0.5) col = mix(col, mix(vTA, vec3(1.0), 0.72), 1.0 - aa(-0.06, ya));
    if (P.z < -1.28) { float a = atan(P.y - 0.02, -(P.z + 1.2)) + 0.1; col = mix(vTB, vec3(1.0, 0.98, 0.9), aa(0.0, cos(a / 0.30 * 6.2832) - 0.1) * 0.0); col = mix(col, uInk, (1.0 - aa(0.16, abs(fract(a / 0.30) - 0.5) )) * 0.35); }
    float ck = length((P.zy - vec2(0.72, 0.12)) * vec2(1.0, 1.2));
    col = mix(col, vec3(1.0, 0.45, 0.55), (1.0 - smoothstep(0.07, 0.11, ck)) * 0.7);`,
    };
  };

  SPEC.crab = (lo, H) => {
    const body = (x, y, z) => ell(x, y, z, 0, 0, 0, 1.45, 1.05, 1.1);
    const LEG = [];
    for (let i = 0; i < 4; i++) { const a = (-0.62 + i * 0.42), c = Math.cos(a), s = -Math.sin(a); LEG.push([[1.15 * c, -0.35, 0.75 * s], [2.15 * c, 0.1, 1.45 * s], [2.6 * c, -1.25, 1.85 * s]]); }
    const legD = (i, x, y, z) => { const L = LEG[i]; return Math.min(rc(x, y, z, ...L[0], ...L[1], 0.2, 0.17), rc(x, y, z, ...L[1], ...L[2], 0.17, 0.07)); };
    const claw = (x, y, z) => { // bras levé + pince en C
      let d = Math.min(rc(x, y, z, 1.2, 0.2, 0.4, 2.05, 0.45, 0.75, 0.17, 0.19), rc(x, y, z, 2.05, 0.45, 0.75, 2.2, 1.15, 0.8, 0.19, 0.25));
      d = smin(d, ell(x, y, z, 2.22, 1.5, 0.82, 0.48, 0.42, 0.32), 0.15);
      d = smin(d, rc(x, y, z, 2.55, 1.6, 0.82, 2.62, 2.25, 0.82, 0.24, 0.1), 0.12);
      d = smin(d, rc(x, y, z, 2.62, 2.25, 0.82, 2.3, 2.55, 0.82, 0.14, 0.05), 0.08);
      d = smin(d, rc(x, y, z, 1.95, 1.65, 0.82, 1.82, 2.1, 0.82, 0.19, 0.12), 0.1);
      return smin(d, rc(x, y, z, 1.82, 2.1, 0.82, 2.0, 2.38, 0.82, 0.12, 0.05), 0.06);
    };
    const f = (x, y, z) => {
      let d = body(x, y, z); const ax = Math.abs(x);
      for (let i = 0; i < 4; i++) d = smin(d, legD(i, ax, y, z), 0.14);
      d = smin(d, claw(ax, y, z), 0.12);
      return smin(d, rc(ax, y, z, 0.5, 0.8, 0.62, 0.58, 1.42, 0.72, 0.13, 0.12), 0.1);
    };
    const B = new Builder();
    const skin = (x, y, z) => {
      const ax = Math.abs(x); let b = 0, bd = 1e9;
      for (let i = 0; i < 4; i++) { const d = legD(i, ax, y, z); if (d < bd) { bd = d; b = i; } }
      const cl = claw(ax, y, z) < bd && y > 0 ? sstep(1.4, 2.4, ax + Math.max(0, y - 0.4)) : 0;
      return [cl > 0 || y > 0.35 ? 0 : sstep(1.5, 2.6, Math.hypot(x, z)), b * 1.7 + (x > 0 ? 0 : PI), cl, 0];
    };
    B.add(mesher(f, [-3.1, -1.5, -2.4, 3.1, 2.9, 2.2], 0.098 * H), { c: 0xffffff, mask: 1, ink: 0.045, skin });
    for (const s of [-1, 1]) B.add(ball(s * 0.6, 1.72, 0.78, 0.42, 14, 10), { c: 0xffffff, mat: 1, ink: 0.04 });
    mouth(B, body, { c: [0, 0.1, 0], w: 0.72, p0: -0.12, k: 0.42, g0: 0.12, g1: 0.6, off: 0.03, n: lo ? 12 : 18 });
    return {
      geo: B.build(), eye: [0.12, 0.05, 1, 0.8], lid: [0.86, 0, 0.66, 0.42], iris: 0x2a1a3a, g: 1.3,
      deform: `
  { float w = aSkin.x; p.y += w * max(0.0, sin(ph * 3.0 + aSkin.y)) * 0.42; p.x += w * cos(ph * 3.0 + aSkin.y) * 0.28;
    float c = aSkin.z, sx = sign(position.x); p.x += sx * c * 0.22 * sin(ph * 1.6 + sx); p.y += c * (0.28 * sin(ph * 2.2 + sx * 1.2) + act * 0.2);
    p.y += (1.0 - w) * 0.05 * sin(ph * 6.0); }`,
      paint: `
    if (abs(P.x) < 1.5 && P.y < 1.0) {
      col = mix(col, vTB, (1.0 - aa(-0.42, P.y)) * step(length(P.xz), 1.5));
      float ck = length((vec2(abs(P.x), P.y) - vec2(0.92, 0.12)) * vec2(1.0, 1.3));
      if (P.z > 0.0) col = mix(col, vec3(1.0, 0.72, 0.62), (1.0 - smoothstep(0.17, 0.25, ck)) * 0.9);
      vec2 g = P.xz * 1.7, id = floor(g); float r = length(fract(g) - 0.5);
      if (P.y > 0.45 && P.z < 0.35 && h21(id) > 0.4) col = mix(col, vTB, (1.0 - aa(0.2, r)) * 0.8);
    }
    if (P.y > 2.0 && abs(P.x) > 1.5) col = mix(col, vTB, aa(2.12, P.y) * 0.7);`,
    };
  };

  SPEC.turtle = (lo, H) => {
    const ff = [[1.25, 0.9], [0.75, 2.2], [-0.25, 3.15], [-0.5, 2.9], [0.25, 1.7], [0.25, 0.8]], bf = [[-1.0, 0.7], [-1.9, 1.45], [-2.2, 1.2], [-1.6, 0.4]];
    const headF = (x, y, z) => ell(x, y, z, 0, 0.22, 2.35, 0.62, 0.58, 0.72);
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, -0.1, 0, 1.25, 0.42, 1.55);
      d = smin(d, rc(x, y, z, 0, 0, 1.1, 0, 0.12, 2.1, 0.42, 0.4), 0.3);
      d = smin(d, headF(x, y, z), 0.25);
      const ax = Math.abs(x);
      d = smin(d, fin(ff, z, ax, y + 0.1, 0.15, 0.1), 0.15);
      d = smin(d, fin(bf, z, ax, y + 0.12, 0.13, 0.09), 0.15);
      return smin(d, rc(x, y, z, 0, -0.1, -1.4, 0, -0.1, -2.05, 0.18, 0.05), 0.15);
    };
    const shell = (x, y, z) => { const d = ell(x, y, z, 0, 0.0, -0.05, 1.5, 1.0, 1.8), b = -y - 0.06; const h = Math.max(0.25 - Math.abs(d - b), 0) / 0.25; return Math.max(d, b) + h * h * 0.0625; };
    const B = new Builder();
    B.skin = (x, y, z) => { const ax = Math.abs(x), fr = z > -0.7; return [fr ? Math.pow(Math.max(0, ax - 0.95), 1.25) : 0, fr ? 0 : Math.max(0, ax - 0.6), x, z > 1.5 ? 1 : 0]; };
    const h = 0.125 * H;
    B.add(mesher(body, [-3.4, -0.9, -2.5, 3.4, 1.1, 3.3], h), { c: 0xffffff, mask: 1, ink: 0.045 });
    B.add(mesher(shell, [-1.8, -0.4, -2.1, 1.8, 1.3, 2.0], h), { c: 0xffffff, mask: 2, mat: 5, ink: 0.05, skin: () => null });
    for (const s of [-1, 1]) B.add(ball(s * 0.40, 0.46, 2.68, 0.27, 14, 10, 0.85, 1.05, 0.95), { c: 0xffffff, mat: 1, ink: 0.03 });
    mouth(B, headF, { c: [0, 0.2, 2.3], w: 1.0, p0: -0.26, k: 0.36, g0: 0.13, g1: 0.6, off: 0.02, n: lo ? 10 : 16 });
    return {
      geo: B.build(), eye: [0.8, 0.05, 0.8, 1.0], lid: [0.90, 0.0, 0.68, 0.44], iris: 0x8a4a1c, g: 3.1, turn: 0.9,
      deform: `
  { float yw = clamp(atan(toP.x, toP.z), -1.0, 1.0) * uTurn * act * smoothstep(1.2, 2.1, p.z) * step(abs(p.x), 0.95), c = cos(yw), s = sin(yw); p.z -= 1.5; p.xz = vec2(c * p.x + s * p.z, c * p.z - s * p.x); p.z += 1.5;
    n.xz = vec2(c * n.x + s * n.z, c * n.z - s * n.x); }
  { float a = sin(ph), w = aSkin.x; p.y += w * (0.62 * a + 0.1); p.z += w * 0.30 * cos(ph); n.x -= sign(position.x) * 0.5 * a * step(0.01, w); n = normalize(n);
    p.y += aSkin.y * 0.3 * sin(ph + 2.2); p.y += aSkin.w * 0.05 * sin(ph + 1.0); p.y += 0.06 * sin(ph - 1.2); }`,
      paint: `
    if (mat == 5.0) { // carapace : grandes écailles hexagonales
      vec2 q = P.xz * vec2(1.25, 1.15) + vec2(0.0, 0.1); vec2 r = vec2(1.0, 1.7320508);
      vec2 a = mod(q, r) - r * 0.5, b = mod(q - r * 0.5, r) - r * 0.5; vec2 g = dot(a, a) < dot(b, b) ? a : b; vec2 id = q - g;
      vec2 ag = abs(g); float hx = max(dot(ag, normalize(vec2(1.0, 1.7320508))), ag.x);
      col *= 0.82 + 0.38 * h21(floor(id * 4.0 + 0.5) * 0.37 + 1.7);
      col = mix(col, col * 1.35 + 0.05, 1.0 - aa(0.26, hx));
      col = mix(col, vec3(1.0, 0.93, 0.62), aa(0.435, hx));
      col = mix(col, vec3(1.0, 0.90, 0.55), 1.0 - aa(0.13, P.y));
    } else {
      if (P.y < -0.15 && abs(P.x) < 1.2 && P.z < 1.6) col = vec3(1.0, 0.93, 0.68);
      vec2 g = P.xz * 2.6, id = floor(g); vec2 o = vec2(h21(id), h21(id + 4.0)) * 0.3 + 0.35; float r = length(fract(g) - o);
      if (RN.y > 0.1 && P.z < 2.2) col = mix(col, vTA * 0.62, (1.0 - aa(0.2 + 0.1 * h21(id + 9.0), r)) * 0.8);
      float ck = length(vec2(P.z - 2.45, P.y - 0.12) * vec2(1.0, 1.2));
      if (P.z > 2.0 && abs(P.x) > 0.3) col = mix(col, vec3(1.0, 0.55, 0.55), (1.0 - smoothstep(0.10, 0.17, ck)) * 0.7);
    }`,
    };
  };

  SPEC.manta = (lo, H) => {
    const wing = [[2.15, -2], [2.1, 0.3], [1.75, 1.1], [0.3, 4.2], [-0.35, 4.35], [-0.55, 2.6], [-1.6, 0.9], [-1.9, 0.2], [-1.9, -2]];
    const f = (x, y, z) => {
      const ax = Math.abs(x);
      let d = fin(wing, z, ax, y, 0.14 + 0.5 * Math.pow(Math.max(0, 1 - ax / 3.6), 1.5) * clamp(1 - Math.abs(z - 0.2) / 2.4, 0.05, 1), 0.13);
      d = smin(d, rc(ax, y, z, 0.72, 0, 1.7, 0.62, -0.1, 2.75, 0.24, 0.16), 0.2);
      return smin(d, rc(x, y, z, 0, 0, -1.6, 0, 0, -5.6, 0.13, 0.035), 0.15) * 0.9;
    };
    const B = new Builder();
    B.add(mesher(f, [-4.6, -0.9, -5.9, 4.6, 0.9, 3.2], 0.14 * H), { c: 0xffffff, mask: 1, ink: 0.05 });
    for (const s of [-1, 1]) B.add(ball(s * 0.98, 0.12, 1.75, 0.24, 12, 9), { c: 0xffffff, mat: 1, ink: 0.03 });
    mouth(B, (x, y, z) => ell(x, y, z, 0, -0.12, 0.6, 1.05, 0.5, 1.5), { c: [0, -0.2, 0.6], w: 1.0, p0: -0.40, k: 0.34, g0: 0.12, g1: 0.5, off: 0.09, n: 16 });
    return {
      geo: B.build(), eye: [1, 0, 0.5, 0.9], lid: [0.8, 0, 0.7, 0.45], iris: 0x1c9be0, g: 4.4,
      deform: `
  { float ax = abs(p.x), w = pow(ax / 4.2, 1.5), a = ph - ax * 0.55; p.y += w * 1.5 * sin(a); p.x *= 1.0 - 0.07 * w * (1.0 + cos(a));
    n.x -= sign(p.x) * 0.55 * w * sin(a + 0.3); float t = clamp((-1.6 - p.z) / 4.0, 0.0, 1.0); p.x += t * t * 0.7 * sin(ph * 0.8 + p.z); p.y += 0.12 * sin(ph - 1.6); n = normalize(n); }`,
      paint: `
    float ax = abs(P.x);
    if (RN.y < -0.05) { col = vTB; for (int i = 0; i < 4; i++) { float g = abs(P.z - 0.75 + float(i) * 0.3 + ax * 0.25); if (ax > 0.35 && ax < 0.95) col = mix(col, uInk, (1.0 - aa(0.035, g)) * 0.6); } }
    else {
      float m = aa(0.0, 0.42 - length(vec2(ax - 1.25, P.z - 0.75) * vec2(0.62, 1.0))); col = mix(col, vTB, m);
      float edge = length(vec2(ax - 2.4, P.z + 0.1)); vec2 g = vec2(ax * 1.9, P.z * 1.9), id = floor(g);
      float r = length(fract(g) - 0.5); if (m < 0.5 && h21(id) > 0.5 && ax > 0.4) { float k = 1.0 - aa(0.16, r); col = mix(col, vec3(0.4, 1.0, 0.95), k); em = max(em, k * 0.9); }
    }`,
    };
  };

  SPEC.whale = (lo, H) => {
    const fl = [[-5.4, 0], [-6.0, 1.0], [-7.2, 2.55], [-7.35, 2.2], [-6.7, 0.55], [-6.75, 0]], pf = [[2.1, 0.9], [1.1, 2.6], [-0.4, 3.9], [-0.75, 3.7], [0.35, 2.1], [0.7, 0.9]];
    const body = (x, y, z) => {
      let d = ell(x, y, z, 0, 0, 1.7, 1.85, 1.72, 4.2);
      d = smin(d, ell(x, y, z, 0, -0.45, 2.4, 1.8, 1.45, 3.1), 0.6);
      return smin(d, rc(x, y, z, 0, 0.1, -1.2, 0, 0.35, -5.7, 1.2, 0.26), 1.2);
    };
    const f = (x, y, z) => {
      const ax = Math.abs(x);
      let d = smin(body(x, y, z), fin(fl, z, ax, y - 0.35, 0.2, 0.16), 0.35);
      const c = 0.93, s = 0.36, u = ax * c - (y + 0.7) * s, w = ax * s + (y + 0.7) * c;
      d = smin(d, fin(pf, z, u, w, 0.22, 0.18), 0.35);
      return smin(d, fin([[-1.6, 1.0], [-2.6, 1.75], [-3.0, 0.8]], z, y, x, 0.1, 0.08), 0.3);
    };
    const B = new Builder();
    B.skin = (x) => [Math.max(0, Math.abs(x) - 1.9), 0, 0, 0];
    B.add(mesher(f, [-4.4, -2.9, -7.6, 4.4, 2.2, 6.2], 0.18 * H), { c: 0xffffff, mask: 1, ink: 0.05 });
    for (const s of [-1, 1]) B.add(ball(s * 1.62, 0.2, 3.7, 0.42, 16, 12, 0.7, 1.05, 1), { c: 0xffffff, mat: 1, ink: 0.04 });
    mouth(B, body, { c: [0, -0.1, 2.6], w: 1.42, p0: -0.14, k: 0.16, g0: 0.045, g1: 0.42, off: 0.03, n: lo ? 18 : 30 });
    return {
      geo: B.build(), eye: [1, 0, 0.3, 1.0], lid: [0.55, 0, 0.72, 0.46], iris: 0x2a6fd0, g: 2.6, fog: 1.55,
      deform: `
  { float w = clamp((1.0 - p.z) / 8.0, 0.0, 1.1), f = 1.15 * w * w, a = ph + p.z * 0.35; p.y += f * sin(a); n.z -= (f * 0.35 * cos(a)) * n.y;
    p.y += aSkin.x * 0.42 * sin(ph * 0.8 + 1.0); n = normalize(n); }`,
      paint: `
    float e = P.y + 0.42 - 0.30 * sin(clamp((P.z - 0.5) * 0.45, -1.5, 1.6)) + 0.7 * smoothstep(-0.5, -4.0, P.z);
    float b = (1.0 - aa(0.0, e)) * step(abs(P.x), 1.95);
    if (P.z < -5.2 && RN.y < 0.0) b = 1.0;
    float gr = aa(0.0, cos(atan(P.x, -(P.y - 0.4)) * 17.0) + 0.55);
    vec3 bc = P.z > -1.6 ? mix(vTB * vec3(0.62, 0.74, 0.92), vTB, gr) : vTB;
    col = mix(col, bc, b);
    vec2 g = vec2(P.z * 1.15, atan(P.x, P.y + 0.3) * 2.4), id = floor(g); vec2 o = vec2(h21(id), h21(id + 5.0)) * 0.5 + 0.25; float r = length(fract(g) - o);
    if (b < 0.5 && h21(id + 2.0) > 0.35) { float k = 1.0 - aa(0.05 + 0.09 * h21(id + 8.0), r); col = mix(col, vec3(0.55, 0.95, 1.0), k * 0.9); em = max(em, k * 0.85); }
    float ck = length((P.zy - vec2(3.15, -0.42)) * vec2(1.0, 1.3)); if (abs(P.x) > 1.0) col = mix(col, vec3(1.0, 0.55, 0.72), (1.0 - smoothstep(0.2, 0.32, ck)) * 0.6);`,
    };
  };

  SPEC.jelly = (lo, H) => {
    const B = new Builder();
    const prof = [];
    for (let i = 0; i <= 9; i++) { const a = (i / 9) * PI * 0.58; prof.push(new THREE.Vector2(Math.max(0.001, Math.sin(a) * 1.25), Math.cos(a) * 1.15)); }
    prof.push(new THREE.Vector2(1.05, -0.34), new THREE.Vector2(0.75, -0.05), new THREE.Vector2(0.001, 0.15));
    const g = new THREE.LatheGeometry(prof, lo ? 18 : 28);
    const G = conv(g);
    { // normales vers l'extérieur (dessus de la cloche vers le haut), puis triangles accordés aux normales
      let k = 0; for (let i = 0; i < G.P.length / 3; i++) if (G.P[i * 3 + 1] > 0.5) k += G.N[i * 3 + 1];
      if (k < 0) for (let i = 0; i < G.N.length; i++) G.N[i] = -G.N[i];
      for (let i = 0; i < G.I.length; i += 3) {
        const a = G.I[i] * 3, b = G.I[i + 1] * 3, c = G.I[i + 2] * 3;
        _v.set(G.P[b] - G.P[a], G.P[b + 1] - G.P[a + 1], G.P[b + 2] - G.P[a + 2]); _v2.set(G.P[c] - G.P[a], G.P[c + 1] - G.P[a + 1], G.P[c + 2] - G.P[a + 2]); _v.cross(_v2);
        if (_v.x * (G.N[a] + G.N[b] + G.N[c]) + _v.y * (G.N[a + 1] + G.N[b + 1] + G.N[c + 1]) + _v.z * (G.N[a + 2] + G.N[b + 2] + G.N[c + 2]) < 0) { G.I[i + 1] = c / 3; G.I[i + 2] = b / 3; }
      }
    }
    B.add(G, { c: 0xffffff, mask: 1, em: 0.45, ink: 0.04, skin: (x, y, z) => [1 - clamp((y + 0.3) / 1.4, 0, 1), 0, 0, 0] });
    const nT = lo ? 6 : 8;
    for (let i = 0; i < nT; i++) {
      const a = (i / nT) * TAU, L = 3.4 + 1.3 * Math.sin(i * 2.7), pts = [];
      for (let k = 0; k <= 8; k++) { const u = k / 8; pts.push([Math.sin(a) * (0.95 - 0.35 * u), -0.15 - L * u, Math.cos(a) * (0.95 - 0.35 * u)]); }
      B.add(pipe(pts, (u) => 0.055 * (1 - 0.6 * u), 4), { c: 0xffffff, mask: 2, em: 0.7, mat: 5, skin: (x, y) => [1, Math.max(0, -y - 0.1), a, 0] });
    }
    for (let i = 0; i < 4; i++) { // bras froufroutants
      const a = (i / 4) * TAU + 0.4, pts = [];
      for (let k = 0; k <= 8; k++) { const u = k / 8; pts.push([Math.sin(a) * 0.3, 0.1 - 2.6 * u, Math.cos(a) * 0.3]); }
      B.add(pipe(pts, (u) => (0.2 + 0.05 * Math.sin(u * 25)) * (1 - 0.75 * u), 5), { c: 0xffffff, mask: 2, em: 0.55, mat: 5, skin: (x, y) => [0.3, Math.max(0, -y), a + 1, 0] });
    }
    for (const s of [-1, 1]) B.add(ball(s * 0.36, 0.42, 1.0, 0.2, 10, 8, 1, 1.15, 0.6), { c: 0xffffff, mat: 1, skin: () => [0.45, 0, 0, 0] });
    return {
      geo: B.build(), eye: [0.1, 0, 1, 0.9], lid: [0.95, 0, 0.0, 0.72], iris: 0x2a1a5a, g: 2.2,
      deform: `
  { float u = sin(ph), k = aSkin.x; float sq = 1.0 + k * 0.20 * u; p.xz *= sq; p.y += (1.0 - k) * 0.12 * -u;
    float l = aSkin.y; p.x += l * 0.16 * sin(ph * 0.7 - l * 1.3 + aSkin.z); p.z += l * 0.16 * cos(ph * 0.6 - l * 1.1 + aSkin.z * 1.7); p.y += l * 0.06 * u; }`,
      paint: `
    if (mat == 0.0) {
      float a = atan(P.x, P.z); float r = length(P.xz);
      col = mix(mix(vTA, vec3(1.0), 0.35), vTA, smoothstep(0.1, 1.0, r));
      col = mix(col, vTB, (1.0 - aa(0.10, abs(fract(a / 6.2832 * 8.0) - 0.5) * r)) * aa(0.35, r) * step(-0.1, P.y));
      col = mix(col, vTB, 1.0 - aa(0.02, P.y + 0.06 * cos(a * 16.0)));
      col += vTA * 0.55 * smoothstep(0.35, 0.95, 1.0 - nv); em = 0.55;
    } else col *= 1.0 + 0.4 * sin(P.y * 3.0 + uTime * 3.0);`,
    };
  };

  // ---------------------------------------------------------------------------
  // Géométries gardées d'une partie à l'autre (une fois par qualité)
  // ---------------------------------------------------------------------------
  const cache = {};
  const LODH = [1, 1.3, 1.95]; // pas de maille : près (haute) · près (mobile) · loin
  function specOf(name, q) { const k = name + q; return cache[k] || (cache[k] = SPEC[name](q > 0, LODH[q])); }

  const CAPS = { octopus: 4, shark: 5, angler: 3, piranha: 8, crest: 40, crab: 6, turtle: 7, manta: 4, whale: 2, jelly: 18 };
  // distance (× échelle) au-delà de laquelle le maillage lointain suffit
  const LODD = { octopus: 42, shark: 40, angler: 38, piranha: 16, crest: 17, crab: 26, turtle: 26, manta: 34, whale: 34, jelly: 22 };
  // taille hors-tout (rayon englobant du modèle à l'échelle 1) pour le tri par la vue
  const BR = { octopus: 8, shark: 7, angler: 6, piranha: 2.2, crest: 2.4, crab: 4, turtle: 4.5, manta: 7, whale: 9, jelly: 6 };

  // ---------------------------------------------------------------------------
  // Couleurs : [teinte A, teinte B]
  // ---------------------------------------------------------------------------
  const COL = {
    corail: [0xff6a45, 0xffe3b0], violet: [0x9a5cff, 0xffc4f4], menthe: [0x1fd6a6, 0xf2ffbe], rose: [0xff5fa8, 0xfff0a6], soleil: [0xffb21f, 0xfff4cf],
    bleu: [0x4f8ef0, 0xf4fbff], gris: [0x7c93c9, 0xf6faff], petrole: [0x2fb6c8, 0xf2fff8], indigo: [0x6a6cf0, 0xf3efff],
    prune: [0x7a3fd0, 0xffb07a], nuit: [0x3f4fd6, 0x8ff5e2], braise: [0xe8437a, 0xffd27a],
    piranha: [0x22b59a, 0xff4b3a], piranha2: [0x3d7bf0, 0xff7a2e],
    crabe: [0xff4d3a, 0xffd9a0], crabe2: [0xff8a1f, 0xfff0b8],
    tortue: [0x8fdc6a, 0x35b36a], tortue2: [0x6fe0c0, 0xe07a3a], tortue3: [0xb9e45e, 0x2f9fc0],
    manta: [0x3b56d8, 0xf6f8ff], manta2: [0x8a45e0, 0xfff0fa], baleine: [0x2f7df2, 0xe2f6ff], baleine2: [0x5a5cf0, 0xf0eaff],
    c1: [0xffc21a, 0xff4a3d], c2: [0xff6fb0, 0x7a3cff], c3: [0x2fe0c8, 0xff7a1f], c4: [0xff8433, 0x1f9cff], c5: [0xb6f03a, 0xff3d8a], c6: [0x58b8ff, 0xffd21f],
    m1: [0xff62c8, 0xffe1fb], m2: [0x38e6ff, 0xd8fff6], m3: [0xa56bff, 0xffd0ff], m4: [0xffa63a, 0xfff2b8],
  };
  for (const k in COL) COL[k] = [rgb(COL[k][0]), rgb(COL[k][1])];
  const SCHOOLS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'];

  // ---------------------------------------------------------------------------
  // Mise en scène. Par tube : [genre, fraction de la longueur, angle (° ; 0 droite, 90 dessus, 180 gauche), distance à l'axe, options]
  // ---------------------------------------------------------------------------
  const SHOW = [
    [ // 1 — la découverte
      ['crest', 0.14, 28, 17, { n: 7, c: 'c1' }], ['octopus', 0.24, 165, 20, { c: 'corail', s: 1.2 }], ['turtles', 0.33, 35, 18, { n: 3 }],
      ['escort', 0.42, 2, 18.5, { c: 'bleu', s: 1.6, len: 120 }], ['crab', 0.50, 122, 0, { c: 'crabe' }], ['ball', 0.56, 160, 27], ['angler', 0.66, 168, 18.5, { c: 'prune', s: 1.4 }],
      ['crest', 0.72, 60, 18, { n: 6, c: 'c2' }], ['cling', 0.79, 140, 0, { c: 'violet', s: 1.1 }], ['jelly', 0.88, 25, 20, { n: 5, c: 'm1' }],
    ],
    [ // 2 — la baleine
      ['chase', 0.15, 58, 17, { c: 'c3' }], ['cling', 0.25, 140, 0, { c: 'menthe', s: 1.15 }], ['crest', 0.32, 40, 19, { n: 7, c: 'c4' }], ['sharks', 0.40, 166, 21, { n: 2, c: 'gris', s: 1.05 }],
      ['whale', 0.42, 90, 19.5, { c: 'baleine', s: 2.7 }], ['angler', 0.58, 168, 19, { c: 'nuit', s: 1.4 }], ['turtles', 0.68, 150, 19, { n: 3 }], ['ball', 0.74, 160, 27],
      ['octopus', 0.79, 16, 20, { c: 'soleil', s: 1.2 }], ['crab', 0.88, 110, 0, { c: 'crabe2' }],
    ],
    [ // 3 — la nuit lumineuse
      ['jelly', 0.14, 20, 19, { n: 6, c: 'm2' }], ['angler', 0.22, 170, 17.5, { c: 'prune', s: 1.45 }], ['jelly', 0.30, 150, 22, { n: 6, c: 'm3' }], ['manta', 0.38, 60, 19, { n: 2, c: 'manta' }],
      ['octopus', 0.48, 15, 19.5, { c: 'rose', s: 1.25 }], ['angler', 0.56, 160, 20, { c: 'braise', s: 1.3 }], ['escort', 0.60, 178, 18.5, { c: 'indigo', s: 1.7, len: 130 }], ['ball', 0.68, 25, 26],
      ['crest', 0.74, 45, 18, { n: 7, c: 'c5' }], ['cling', 0.82, 48, 0, { c: 'corail', s: 1.1 }], ['jelly', 0.90, 20, 21, { n: 5, c: 'm4' }],
    ],
    [ // 4 — le grand bal
      ['ball', 0.14, 155, 26], ['crab', 0.20, 70, 0, { c: 'crabe' }], ['crab', 0.215, 100, 0, { c: 'crabe2' }], ['crab', 0.23, 130, 0, { c: 'crabe' }], ['chase', 0.30, 114, 17, { c: 'c6' }],
      ['octopus', 0.38, 16, 20, { c: 'menthe', s: 1.25 }], ['turtles', 0.45, 140, 18, { n: 4 }], ['whale', 0.42, 90, 19.5, { c: 'baleine2', s: 2.6 }], ['crest', 0.64, 25, 18, { n: 8, c: 'c2' }],
      ['sharks', 0.71, 168, 20, { n: 3, c: 'petrole', s: 0.95 }], ['angler', 0.53, 12, 18.5, { c: 'nuit', s: 1.4 }], ['cling', 0.79, 42, 0, { c: 'soleil', s: 1.1 }], ['jelly', 0.88, 155, 19, { n: 6, c: 'm2' }],
    ],
    [ // 5 — la fête
      ['crest', 0.12, 155, 17, { n: 8, c: 'c4' }], ['cling', 0.20, 135, 0, { c: 'rose', s: 1.15 }], ['cling', 0.25, 45, 0, { c: 'menthe', s: 1.05 }], ['turtles', 0.31, 146, 20.5, { n: 3 }],
      ['escort', 0.38, 2, 18.5, { c: 'petrole', s: 1.75, len: 140 }], ['angler', 0.46, 172, 18, { c: 'braise', s: 1.45 }], ['chase', 0.54, 122, 18, { c: 'c1' }], ['manta', 0.64, 70, 19, { n: 2, c: 'manta2' }],
      ['whale', 0.42, 90, 19.5, { c: 'baleine', s: 2.8 }], ['octopus', 0.79, 163, 20, { c: 'violet', s: 1.3 }], ['ball', 0.85, 22, 25], ['jelly', 0.90, 25, 20, { n: 5, c: 'm1' }],
    ],
  ];
  const SPECIES = { octopus: 'octopus', cling: 'octopus', angler: 'angler', escort: 'shark', sharks: 'shark', crest: 'crest', chase: 'piranha', turtles: 'turtle', manta: 'manta', whale: 'whale', crab: 'crab', jelly: 'jelly' };
  const TALK = { octopus: 'pieuvre', cling: 'pieuvre', angler: 'baudroie', escort: 'requin', sharks: 'requin', crest: 'poisson', chase: 'piranha', turtles: 'tortue', whale: 'baleine', crab: 'crabe' };
  // position de la tête (repère du modèle) : bulle de dialogue, voix
  const HEAD = { octopus: [0, 3, 0.8], shark: [0, 0.6, 2.8], angler: [0, 0.8, 1], crest: [0, 0.5, 0.8], piranha: [0, 0.4, 0.5], turtle: [0, 0.6, 2.3], whale: [0, 0.6, 3.2], crab: [0, 1.2, 0.5], manta: [0, 0.2, 1.5], jelly: [0, 0.6, 0] };

  const HIGH = { octopus: 6, shark: 3.2, angler: 6.4, crest: 1.3, piranha: 1.3, turtle: 1.3, manta: 2, whale: 2.2, crab: 3, jelly: 1.5 }; // hauteur au-dessus du centre

  // ===========================================================================
  function build(scene, opt) {
    opt = opt || {};
    const T = opt.tube, lo = opt.quality === 'low';
    const rnd = TT.rng((opt.seed == null ? 10 : opt.seed) * 7919 + 17);
    const R0 = (T && T.R) || 10;
    const root = new THREE.Group();
    root.name = 'DeepLife'; root.userData.noUnderwater = true; root.visible = false;
    scene.add(root);
    const mats = [], geos = [];

    // --- tubes échantillonnés tous les 2 m : repère sans allocation ---
    const DS = 2, tubes = [];
    const _o = new THREE.Vector3(), _o2 = new THREE.Vector3();
    (T ? T.tubes : []).forEach((tb) => {
      const n = Math.max(2, Math.ceil((tb.s1 - tb.s0) / DS) + 1), ds = (tb.s1 - tb.s0) / (n - 1), a = new Float32Array(n * 6);
      for (let i = 0; i < n; i++) {
        const s = tb.s0 + i * ds, p = T.axisAt(s, _o) || _o;
        a[i * 6] = p.x; a[i * 6 + 1] = p.y; a[i * 6 + 2] = p.z;
      }
      for (let i = 0; i < n; i++) {
        const p = Math.max(0, i - 1) * 6, q = Math.min(n - 1, i + 1) * 6;
        _o2.set(a[q] - a[p], a[q + 1] - a[p + 1], a[q + 2] - a[p + 2]).normalize();
        a[i * 6 + 3] = _o2.x; a[i * 6 + 4] = _o2.y; a[i * 6 + 5] = _o2.z;
      }
      tubes.push({ s0: tb.s0, s1: tb.s1, len: tb.s1 - tb.s0, n, ds, a, other: false, ev: [], deepest: 0 });
    });
    for (const t of tubes) { let m = 0; for (let i = 0; i < t.n; i++) m = Math.min(m, t.a[i * 6 + 1]); t.deepest = m; }
    // tubes voisins à moins de 90 m ? (contrôle fin des gabarits seulement dans ce cas)
    for (let i = 0; i < tubes.length; i++) for (let j = 0; j < tubes.length; j++) {
      if (i === j) continue;
      const A = tubes[i], B = tubes[j];
      for (let u = 0; u < A.n && !A.other; u += 4) for (let w = 0; w < B.n; w += 4) {
        const dx = A.a[u * 6] - B.a[w * 6], dy = A.a[u * 6 + 1] - B.a[w * 6 + 1], dz = A.a[u * 6 + 2] - B.a[w * 6 + 2];
        if (dx * dx + dy * dy + dz * dz < 8100) { A.other = true; break; }
      }
    }
    const F = { ax: 0, ay: 0, az: 0, tx: 0, ty: 0, tz: 1, nx: 1, ny: 0, nz: 0, ux: 0, uy: 1, uz: 0 };
    function frame(t, s) {
      const f = (s - t.s0) / t.ds, i = clamp(Math.floor(f), 0, t.n - 2), k = f - i, kk = clamp(k, 0, 1), a = t.a, o = i * 6, q = o + 6;
      let tx = a[o + 3] + (a[q + 3] - a[o + 3]) * kk, ty = a[o + 4] + (a[q + 4] - a[o + 4]) * kk, tz = a[o + 5] + (a[q + 5] - a[o + 5]) * kk;
      const l = 1 / Math.sqrt(tx * tx + ty * ty + tz * tz); tx *= l; ty *= l; tz *= l;
      const ex = (k - kk) * t.ds;
      F.ax = a[o] + (a[q] - a[o]) * kk + tx * ex; F.ay = a[o + 1] + (a[q + 1] - a[o + 1]) * kk + ty * ex; F.az = a[o + 2] + (a[q + 2] - a[o + 2]) * kk + tz * ex;
      F.tx = tx; F.ty = ty; F.tz = tz;
      const h = 1 / Math.sqrt(tx * tx + tz * tz + 1e-9);
      F.nx = -tz * h; F.ny = 0; F.nz = tx * h;                 // droite
      F.ux = F.ny * tz - F.nz * ty; F.uy = F.nz * tx - F.nx * tz; F.uz = F.nx * ty - F.ny * tx; // haut
      return F;
    }
    // projection du joueur : tube le plus proche, abscisse (prolongée au-delà des bouts), distance
    const PJ = { t: -1, s: 0, d: 1e9 };
    function project(x, y, z) {
      let bd = 1e18, bt = -1, bi = 0;
      for (let k = 0; k < tubes.length; k++) {
        const t = tubes[k], a = t.a;
        for (let i = 0; i < t.n; i += 4) { const dx = x - a[i * 6], dz = z - a[i * 6 + 2], d = dx * dx + dz * dz; if (d < bd) { bd = d; bt = k; bi = i; } }
        const i = t.n - 1, dx = x - a[i * 6], dz = z - a[i * 6 + 2], d = dx * dx + dz * dz; if (d < bd) { bd = d; bt = k; bi = i; }
      }
      PJ.t = bt; if (bt < 0) return PJ;
      const t = tubes[bt], a = t.a;
      for (let i = Math.max(0, bi - 4), e = Math.min(t.n - 1, bi + 4); i <= e; i++) { const dx = x - a[i * 6], dz = z - a[i * 6 + 2], d = dx * dx + dz * dz; if (d < bd) { bd = d; bi = i; } }
      const o = bi * 6, h = Math.sqrt(a[o + 3] * a[o + 3] + a[o + 5] * a[o + 5]) || 1;
      const al = ((x - a[o]) * a[o + 3] + (z - a[o + 2]) * a[o + 5]) / h;
      PJ.s = t.s0 + bi * t.ds + al / h; PJ.d = Math.sqrt(bd);
      return PJ;
    }

    // --- uniforms partagés ---
    const U = {
      time: { value: 0 }, player: { value: new THREE.Vector3() }, ink: { value: new THREE.Color(0x14123a) }, fogD: { value: lo ? 90 : 96 }, caust: { value: 0.55 },
      rim: { value: new THREE.Color(0x66e0ff) },
      top: { value: new THREE.Color(0x2fa4ea) }, mid: { value: new THREE.Color(0x0c4f9e) }, low: { value: new THREE.Color(0x070a30) },
    };
    const AB = TT.Water && TT.Water.abyssGLSL && TT.Water.abyssGLSL.uniforms; // même fond que la mer : uniforms partagés (ils suivent la profondeur)
    if (AB && AB.uAbyTop && AB.uAbyMid && AB.uAbyLow) { U.top = AB.uAbyTop; U.mid = AB.uAbyMid; U.low = AB.uAbyLow; }
    const bgU = { uBgTop: U.top, uBgMid: U.mid, uBgLow: U.low };
    const reg = (m) => { m.userData.noUnderwater = true; m.fog = false; mats.push(m); return m; };

    // --- espèces ---
    const SP = {}, dynA = THREE.DynamicDrawUsage;
    function species(name, far) {
      const key = far ? name + '~' : name;
      if (SP[key]) return SP[key];
      const sp = specOf(name, far ? 2 : lo ? 1 : 0), cap = Math.max(1, Math.round(CAPS[name] * (lo && CAPS[name] > 10 ? 0.7 : 1)));
      const g = new THREE.BufferGeometry(); // partage les attributs (cache), ajoute ceux des instances
      for (const k in sp.geo.attributes) g.setAttribute(k, sp.geo.attributes[k]);
      g.setIndex(sp.geo.index);
      const at = (w) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * w), w); a.setUsage(dynA); return a; };
      const S = { name, cap, n: 0, sp, far: null, inst: at(4), ta: at(3), tb: at(3), grip: sp.grip ? at(4) : null };
      g.setAttribute('aInst', S.inst); g.setAttribute('aTA', S.ta); g.setAttribute('aTB', S.tb); if (S.grip) g.setAttribute('aGrip', S.grip);
      const u = {
        uTime: U.time, uPlayer: U.player, uInk: U.ink, uFogD: { value: U.fogD.value * (sp.fog || 1) }, uCaust: U.caust, uRim: U.rim, uBgTop: U.top, uBgMid: U.mid, uBgLow: U.low,
        uTurn: { value: sp.turn || 0 }, uSwim: { value: new THREE.Vector4().fromArray(sp.swim || [0, 1, 0, 1]) }, uEye: { value: new THREE.Vector4().fromArray(sp.eye) },
        uLid: { value: new THREE.Vector4().fromArray(sp.lid) }, uIris: { value: new THREE.Color().fromArray(rgb(sp.iris)) },
      };
      if (S.grip) { u.uRoot = { value: ARMS.map((a) => a.r) }; u.uDir = { value: ARMS.map((a) => a.d) }; u.uLen = { value: ARMS.map((a) => a.L) }; }
      const m = reg(new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS(sp.pars || '', sp.deform), fragmentShader: FS(sp.paint).replace('void main', (sp.fsPars || '') + '\nvoid main'), vertexColors: true }));
      m.extensions.derivatives = true;
      S.mesh = new THREE.InstancedMesh(g, m, cap);
      S.mesh.name = 'DeepLife.' + key; S.mesh.frustumCulled = false; S.mesh.matrixAutoUpdate = false; S.mesh.userData.noUnderwater = true;
      S.mesh.instanceMatrix.setUsage(dynA); S.mesh.count = 0;
      root.add(S.mesh); geos.push(g);
      SP[key] = S; if (!far) S.far = species(name, true);
      return S;
    }

    // --- tri par la vue ---
    const fru = new THREE.Frustum(), pm = new THREE.Matrix4(), cam = new THREE.Vector3();
    const inView = (x, y, z, r) => {
      const P = fru.planes;
      for (let i = 0; i < 6; i++) { const p = P[i]; if (i !== 4 && p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) return false; }
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, m = DOME_R + r;
      return dx * dx + dy * dy + dz * dz < m * m;
    };
    let LS = null; // espèce (près ou loin) réellement écrite par put()
    let minClear = 1e9; // contrôle : plus petite marge gabarit → axe vue pendant la partie
    // écrit une instance ; (fx,fy,fz) avant, (ux,uy,uz) haut approché
    function put(S, x, y, z, fx, fy, fz, ux, uy, uz, s, ph, seed, talk, act, col) {
      if (!inView(x, y, z, BR[S.name] * s)) return -1;
      const ex = x - cam.x, ey = y - cam.y, ez = z - cam.z, fr = LODD[S.name] * s * (lo ? 0.7 : 1);
      if (S.far && ex * ex + ey * ey + ez * ez > fr * fr) S = S.far;
      if (S.n >= S.cap) return -1;
      LS = S;
      const i = S.n++, m = S.mesh.instanceMatrix.array, o = i * 16;
      let l = 1 / (Math.sqrt(fx * fx + fy * fy + fz * fz) || 1); fx *= l; fy *= l; fz *= l;
      let rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx; l = 1 / (Math.sqrt(rx * rx + ry * ry + rz * rz) || 1); rx *= l; ry *= l; rz *= l;
      m[o] = rx * s; m[o + 1] = ry * s; m[o + 2] = rz * s; m[o + 3] = 0;
      m[o + 4] = (fy * rz - fz * ry) * s; m[o + 5] = (fz * rx - fx * rz) * s; m[o + 6] = (fx * ry - fy * rx) * s; m[o + 7] = 0;
      m[o + 8] = fx * s; m[o + 9] = fy * s; m[o + 10] = fz * s; m[o + 11] = 0;
      m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
      let a = S.inst.array; a[i * 4] = ph; a[i * 4 + 1] = seed; a[i * 4 + 2] = talk; a[i * 4 + 3] = act;
      a = S.ta.array; const A = col[0], B = col[1]; a[i * 3] = A[0]; a[i * 3 + 1] = A[1]; a[i * 3 + 2] = A[2];
      a = S.tb.array; a[i * 3] = B[0]; a[i * 3 + 1] = B[1]; a[i * 3 + 2] = B[2];
      if (S.grip) { a = S.grip.array; a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = a[i * 4 + 3] = 0; }
      return i;
    }

    // --- lueurs (halos additifs) ---
    const GCAP = lo ? 40 : 64, gP = new Float32Array(GCAP * 4), gC = new Float32Array(GCAP * 4);
    let gN = 0;
    const quad = () => { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); geos.push(g); return g; };
    const gGeo = quad(), gAP = new THREE.InstancedBufferAttribute(gP, 4).setUsage(dynA), gAC = new THREE.InstancedBufferAttribute(gC, 4).setUsage(dynA);
    gGeo.setAttribute('aP', gAP); gGeo.setAttribute('aC', gAC); gGeo.instanceCount = 0;
    const glow = new THREE.Mesh(gGeo, reg(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: Object.assign({ uTime: U.time }, bgU),
      vertexShader: `attribute vec4 aP; attribute vec4 aC; varying vec2 vQ; varying vec4 vC; varying float vK;
void main() { vQ = position.xy; vC = aC; vec4 v = viewMatrix * vec4(aP.xyz, 1.0); float d = length(v.xyz); vK = exp(-max(d - 20.0, 0.0) / (aC.w > 1.5 ? 260.0 : 120.0)) * smoothstep(2.0, 9.0, d) * (1.0 - smoothstep(150.0, 185.0, d) * step(aC.w, 1.5));
  v.xy += position.xy * aP.w; gl_Position = projectionMatrix * v; }`,
      fragmentShader: `uniform float uTime; varying vec2 vQ; varying vec4 vC; varying float vK;
void main() { float r = length(vQ); if (r > 1.0) discard; float k = pow(1.0 - r, 2.4);
  if (vC.w > 0.5 && vC.w < 1.5) { float a = atan(vQ.y, vQ.x); float ray = pow(abs(cos(a * 6.0 + sin(uTime * 0.7) * 0.5)), 12.0); k = k * 0.75 + ray * smoothstep(1.0, 0.45, r) * smoothstep(0.12, 0.3, r) * 0.40; }
  gl_FragColor = vec4(vC.rgb * k * vK, 1.0); }`,
    })), );
    glow.name = 'DeepLife.lueurs'; glow.frustumCulled = false; glow.renderOrder = 4; glow.userData.noUnderwater = true; root.add(glow);
    function putGlow(x, y, z, r, cr, cg, cb, type) {
      if (gN >= GCAP || !inView(x, y, z, r)) return;
      const o = gN++ * 4; gP[o] = x; gP[o + 1] = y; gP[o + 2] = z; gP[o + 3] = r; gC[o] = cr; gC[o + 1] = cg; gC[o + 2] = cb; gC[o + 3] = type;
    }

    // --- fond d'abysse : dégradé + grands rayons + lueurs lointaines ; masque tout ce qui est au-delà de la brume ---
    const dome = new THREE.Mesh(new THREE.SphereGeometry(DOME_R, lo ? 24 : 36, lo ? 16 : 24), reg(new THREE.ShaderMaterial({
      side: THREE.BackSide, transparent: true, depthWrite: false, uniforms: Object.assign({ uTime: U.time, uK: { value: 1 } }, bgU),
      vertexShader: `varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uK; varying vec3 vD; ${BG}
void main() { vec3 d = normalize(vD); vec3 c = abyssBg(d); float a = atan(d.x, d.z);
  float r = sin(a * 9.0 + uTime * 0.05) * 0.5 + sin(a * 17.0 - uTime * 0.07 + 1.3) * 0.3 + sin(a * 31.0 + uTime * 0.11) * 0.2;
  c += vec3(0.20, 0.50, 0.62) * smoothstep(0.1, 0.9, r) * smoothstep(-0.12, 0.65, d.y) * 0.34;
  c += vec3(0.75, 0.95, 1.0) * pow(max(d.y, 0.0), 5.0) * 0.45;
  float lo = smoothstep(0.10, -0.25, d.y) * smoothstep(-0.85, -0.2, d.y);
  c += lo * (vec3(0.30, 0.05, 0.42) * pow(max(0.0, cos(a - 0.6 + sin(uTime * 0.05) * 0.3)), 3.0) + vec3(0.0, 0.26, 0.34) * pow(max(0.0, cos(a - 2.9)), 4.0) + vec3(0.06, 0.12, 0.45) * pow(max(0.0, cos(a + 1.7)), 3.0)) * (0.8 + 0.2 * sin(uTime * 0.4));
  gl_FragColor = vec4(c, uK); }`,
    })));
    geos.push(dome.geometry); dome.name = 'DeepLife.fond'; dome.frustumCulled = false; dome.renderOrder = -100; dome.userData.noUnderwater = true; root.add(dome);

    // --- rayons de lumière descendant de la surface ---
    const RCAP = lo ? 8 : 16, rP = new Float32Array(RCAP * 4), rC = new Float32Array(RCAP * 4), rGeo = quad();
    const rAP = new THREE.InstancedBufferAttribute(rP, 4).setUsage(dynA), rAC = new THREE.InstancedBufferAttribute(rC, 4).setUsage(dynA);
    rGeo.setAttribute('aP', rAP); rGeo.setAttribute('aC', rAC); rGeo.instanceCount = 0;
    const rays = new THREE.Mesh(rGeo, reg(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: U.time },
      vertexShader: `attribute vec4 aP; attribute vec4 aC; uniform float uTime; varying vec2 vQ; varying float vK;
void main() { vQ = position.xy; float u = position.y * 0.5 + 0.5; vec3 b = vec3(aP.x, aP.y, aP.z), t = b + vec3(aC.x, aC.y, aC.z);
  vec3 c = mix(b, t, u); vec3 s = normalize(cross(t - b, cameraPosition - c)); c += s * position.x * aP.w * mix(1.5, 0.6, u);
  float d = distance(c, cameraPosition); vK = smoothstep(10.0, 34.0, d) * exp(-d / 95.0) * (0.75 + 0.25 * sin(uTime * 0.5 + aC.w));
  gl_Position = projectionMatrix * viewMatrix * vec4(c, 1.0); }`,
      fragmentShader: `uniform float uTime; varying vec2 vQ; varying float vK;
void main() { float u = vQ.y * 0.5 + 0.5; float e = 1.0 - vQ.x * vQ.x; float st = 0.72 + 0.28 * sin(vQ.x * 9.0 + uTime * 0.35);
  gl_FragColor = vec4(vec3(0.36, 0.78, 1.0) * e * e * st * smoothstep(0.0, 0.6, u) * smoothstep(1.0, 0.72, u) * vK * 0.60, 1.0); }`,
    })));
    rays.name = 'DeepLife.rayons'; rays.frustumCulled = false; rays.renderOrder = 3; rays.userData.noUnderwater = true; root.add(rays);
    let rN = 0;

    // --- neige marine / plancton lumineux (boîte qui suit la caméra ; jamais à l'intérieur du tube) ---
    const NS = lo ? 420 : 1100, sPos = new Float32Array(NS * 3), sD = new Float32Array(NS * 3);
    for (let i = 0; i < NS; i++) { sPos[i * 3] = rnd(); sPos[i * 3 + 1] = rnd(); sPos[i * 3 + 2] = rnd(); sD[i * 3] = rnd(); sD[i * 3 + 1] = rnd(); sD[i * 3 + 2] = rnd(); }
    const snG = new THREE.BufferGeometry(); snG.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); snG.setAttribute('aD', new THREE.BufferAttribute(sD, 3)); geos.push(snG);
    const axA = { value: new THREE.Vector3() }, axT = { value: new THREE.Vector3(0, 0, 1) }, axK = { value: new THREE.Vector3() }, px = { value: 800 }, mouthK = { value: 0 };
    const snow = new THREE.Points(snG, reg(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: U.time, uA: axA, uT: axT, uK: axK, uPx: px, uOn: mouthK },
      vertexShader: `attribute vec3 aD; uniform float uTime; uniform vec3 uA, uT, uK; uniform float uPx, uOn; varying vec3 vC;
void main() { const float B = 90.0; vec3 p = position * B; p.y -= uTime * (0.25 + aD.x * 0.5); p.x += sin(uTime * 0.3 + aD.y * 40.0) * 1.2;
  p = mod(p - cameraPosition + B * 0.5, B) - B * 0.5 + cameraPosition;
  vec3 q = p - uA; float s = dot(q, uT); q -= uT * s + uK * s * s * 0.5; float r = length(q);
  float d = distance(p, cameraPosition); float lum = step(0.80, aD.x), tw = 0.5 + 0.5 * sin(uTime * (1.5 + aD.y * 2.0) + aD.z * 30.0);
  float k = smoothstep(${(R0 + 0.7).toFixed(1)}, ${(R0 + 1.8).toFixed(1)}, r) * smoothstep(45.0, 28.0, d) * smoothstep(-0.5, -3.0, p.y) * uOn;
  vC = mix(vec3(0.55, 0.78, 0.95) * 0.55, mix(vec3(0.2, 1.0, 0.8), vec3(1.0, 0.45, 0.9), step(0.5, aD.z)) * (0.35 + 1.0 * tw), lum) * k;
  vec4 v = viewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * v;
  gl_PointSize = k <= 0.001 ? 0.0 : clamp(uPx * (0.10 + aD.y * 0.13 + lum * 0.20) / max(1.0, -v.z), 1.0, 26.0); }`,
      fragmentShader: `varying vec3 vC; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; float k = 1.0 - r; gl_FragColor = vec4(vC * (k * k * 1.3 + 0.25 * step(r, 0.45)), 1.0); }`,
    })));
    snow.name = 'DeepLife.neige'; snow.frustumCulled = false; snow.renderOrder = 5; snow.userData.noUnderwater = true; root.add(snow);

    // --- boules de poissons argentés : tout dans le vertex shader ---
    const NB = lo ? 130 : 260;
    function makeBall() {
      const B = new Builder();
      const g = new THREE.SphereGeometry(1, 6, 5); g.rotateX(PI / 2);
      const G = conv(g, M(0, 0, 0, 0, 0, 0, 0.15, 0.34, 0.66));
      B.add(G, { c: 0xffffff });
      const t = [0, 0, -0.45, 0, 0.42, -1.05, 0, 0, -0.82, 0, -0.42, -1.05];
      B.add({ P: t, N: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], I: [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2] }, { c: 0xbfe6ff });
      const b = B.build(), ig = new THREE.InstancedBufferGeometry();
      ig.setAttribute('position', b.attributes.position); ig.setAttribute('normal', b.attributes.normal); ig.setIndex(b.index);
      const a = new Float32Array(NB * 4);
      for (let i = 0; i < NB; i++) { a[i * 4] = rnd() * TAU; a[i * 4 + 1] = rnd() * 2 - 1; a[i * 4 + 2] = 0.55 + 0.45 * Math.sqrt(rnd()); a[i * 4 + 3] = rnd(); }
      ig.setAttribute('aS', new THREE.InstancedBufferAttribute(a, 4)); ig.instanceCount = NB; geos.push(ig);
      return ig;
    }
    const ballG = makeBall(), BALLS = [];
    for (let i = 0; i < 2; i++) {
      const u = { uTime: U.time, uC: { value: new THREE.Vector4(0, 0, 0, 5) }, uX: { value: new THREE.Vector4(0, 1, 0, 0) }, uFogD: U.fogD, uBgTop: U.top, uBgMid: U.mid, uBgLow: U.low };
      const m = new THREE.Mesh(ballG, reg(new THREE.ShaderMaterial({
        side: THREE.DoubleSide, uniforms: u,
        vertexShader: `attribute vec4 aS; uniform float uTime; uniform vec4 uC; uniform vec4 uX; varying vec3 vN; varying vec3 vW; varying float vY; varying float vF;
void main() { float dir = 1.0, w = (0.75 + aS.w * 0.35) * dir; float a = aS.x + uTime * w + uX.w * 1.5 * aS.w; float h = aS.y * 0.92 + 0.08 * sin(uTime * 0.7 + aS.x * 3.0);
  float rr = sqrt(max(0.02, 1.0 - h * h)) * aS.z; float R = uC.w * (1.0 + uX.w * (0.35 + 0.5 * aS.w));
  vec3 c = vec3(cos(a) * rr, h, sin(a) * rr) * R; c.y += sin(a * 2.0 + uTime) * 0.3;
  vec3 f = normalize(vec3(-sin(a), 0.25 * cos(a * 2.0 + uTime), cos(a))), r = normalize(cross(vec3(0.0, 1.0, 0.0), f)), u = cross(f, r);
  vec3 p = position; p.x += 0.14 * sin(uTime * 11.0 + aS.x * 9.0 + p.z * 3.0) * clamp(0.6 - p.z, 0.0, 1.5);
  vec3 wp = uC.xyz + c + (r * p.x + u * p.y + f * p.z) * 0.78; vN = r * normal.x + u * normal.y + f * normal.z; vW = wp; vY = position.y; vF = sin(a * 3.0 + uTime * 2.0 + aS.w * 5.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0); }`,
        fragmentShader: `uniform float uFogD; varying vec3 vN; varying vec3 vW; varying float vY; varying float vF; ${BG}
void main() { vec3 V = cameraPosition - vW; float d = length(V); V /= d; vec3 N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
  vec3 c = mix(vec3(0.80, 0.93, 1.0), vec3(0.22, 0.50, 0.86), smoothstep(0.02, 0.10, vY)); c = mix(c, vec3(1.0, 0.86, 0.35), (1.0 - smoothstep(0.012, 0.03, abs(vY - 0.05))) * 0.8);
  c *= 0.72 + 0.38 * clamp(N.y * 0.6 + 0.6, 0.0, 1.0); c += vec3(0.55, 0.6, 0.6) * smoothstep(0.72, 0.98, vF);
  float f = max(d - 24.0, 0.0) / uFogD; f = 1.0 - exp(-f * f * 1.35 - f * 0.22); f = max(f, smoothstep(150.0, 185.0, d)); gl_FragColor = vec4(mix(c, abyssBg(-V), f), 1.0); }`,
      })));
      m.name = 'DeepLife.argent'; m.frustumCulled = false; m.visible = false; m.userData.noUnderwater = true; root.add(m);
      BALLS.push({ mesh: m, c: u.uC.value, x: u.uX.value, used: false });
    }

    // -------------------------------------------------------------------------
    // Événements
    // -------------------------------------------------------------------------
    const talkers = [], G = (k) => specOf(k, lo ? 1 : 0).g;
    const minD = (sp, s) => CLEAR + 0.15 + G(sp) * s;
    tubes.forEach((t, ti) => {
      // tunnel géant : plusieurs mises en scène à la suite (la fête, puis la baleine, la nuit lumineuse, le grand bal…)
      const parts = Math.max(1, Math.round(t.len / 330)), show = [];
      for (let j = 0; j < parts; j++) for (const r of SHOW[(ti + j) % SHOW.length]) show.push([r[0], (r[1] + j) / parts, r[2], r[3], r[4]]);
      for (let j = 0; j < parts; j++) for (let i = 0; i < (lo ? 3 : 5); i++) show.push(['crest', (j + 0.2 + i * (lo ? 0.27 : 0.15) + rnd() * 0.05) / parts, [160, 18, 197, 30, -15][i], (i === 2 || i === 4 ? 22 : 30) + rnd() * 8, { n: lo ? 4 : 6, c: SCHOOLS[(rnd() * 6) | 0], bg: true }]); // bancs d'arrière-plan
      for (const r of show) {
        const kind = r[0], o = r[4] || {}, sp = SPECIES[kind];
        const e = {
          kind, sp, t: ti, s0: t.s0 + r[1] * t.len, th0: (r[2] + (rnd() - 0.5) * 8) * DEG, d0: r[3], sc: o.s || 1, n: o.n || 1, col: COL[o.c] || null, len: o.len || 0,
          seed: rnd(), on: false, s: 0, th: 0, d: 0, v: 0, ph: rnd() * 50, act: 0, tk: 0, talking: false, idx: -1, fx: 0, fy: 0, fz: 1, age: 0, flee: 0, state: 0,
          hx: 0, hy: 0, hz: 0, shown: false, off: null,
        };
        if (sp && kind !== 'cling' && kind !== 'crab') e.d0 = Math.max(e.d0, minD(sp, e.sc) + 0.5);
        if (kind === 'whale') { frame(t, e.s0 + 50); e.sc = Math.min(e.sc, (-F.ay - 13.5) / 4.6); if (e.sc < 1.2) continue; }
        if (kind === 'cling') e.d0 = 13.2 + (e.sc - 1) * 2.4;
        // formation (bancs, groupes) : décalages fixes
        if (e.n > 1 || kind === 'chase') {
          const n = kind === 'chase' ? 6 : e.n; e.off = [];
          for (let i = 0; i < n; i++) e.off.push({ a: (rnd() - 0.5), b: rnd() * TAU, c: rnd(), s: 0.8 + rnd() * 0.45, ph: rnd() * 50 });
          e.off[0].s = 1.15;
        }
        if (TALK[kind] && !o.bg) {
          const g = new THREE.Object3D(); g.name = 'DeepLife.voix.' + TALK[kind]; g.userData.noUnderwater = true; root.add(g);
          e.idx = talkers.length; talkers.push({ kind: TALK[kind], group: g, pos: new THREE.Vector3(0, -1e3, 0), near: false, name: kind, s: e.s0, tube: ti });
        }
        t.ev.push(e);
      }
      // décor lumineux : rayons et lueurs lointaines
      t.rays = []; t.glows = [];
      for (let s = t.s0 + 8; s < t.s1 - 8; s += lo ? 19 : 13) {
        const side = rnd() < 0.5 ? -1 : 1; frame(t, s); const d = 17 + rnd() * 34;
        t.rays.push({ s, x: F.ax + F.nx * side * d, z: F.az + F.nz * side * d, w: 1.6 + rnd() * 3.4, p: rnd() * TAU, lx: 6 + rnd() * 5, lz: (rnd() - 0.5) * 8, y: F.ay });
      }
      const GC = [[1, 0.25, 0.75], [0.2, 0.9, 0.95], [0.5, 0.3, 1], [1, 0.55, 0.2], [0.25, 0.55, 1]];
      for (let s = t.s0; s < t.s1 + 60; s += lo ? 24 : 15) {
        const side = rnd() < 0.5 ? -1 : 1; frame(t, s); const d = 42 + rnd() * 60, c = GC[(rnd() * GC.length) | 0];
        t.glows.push({ s, x: F.ax + F.nx * side * d, y: F.ay - 8 - rnd() * 34, z: F.az + F.nz * side * d, r: 10 + rnd() * 20, c, p: rnd() * TAU, b: 0.16 + rnd() * 0.22 });
      }
    });
    for (const k in SPECIES) species(SPECIES[k]);

    // tous les événements qui partagent un tube voisin : contrôle de distance aux AUTRES tubes
    function hitsOther(ti, x, y, z, r) {
      if (!tubes[ti].other) return false;
      for (let k = 0; k < tubes.length; k++) {
        if (k === ti) continue;
        const t = tubes[k], a = t.a, m = (CLEAR + r + 2) * (CLEAR + r + 2);
        for (let i = 0; i < t.n; i += 3) { const dx = x - a[i * 6], dy = y - a[i * 6 + 1], dz = z - a[i * 6 + 2]; if (dx * dx + dy * dy + dz * dz < m) return true; }
      }
      return false;
    }

    // -------------------------------------------------------------------------
    // Mise à jour (zéro allocation)
    // -------------------------------------------------------------------------
    const pl = new THREE.Vector3();
    let sp = 0, vp = 0, lastT = -1, lastS = 0, warm = 3, nInst = 0;
    const W = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, th: 0 }; // point + direction radiale sortante
    function at(t, s, th, d) {
      frame(t, s); const c = Math.cos(th), n = Math.sin(th);
      W.rx = F.nx * c + F.ux * n; W.ry = F.ny * c + F.uy * n; W.rz = F.nz * c + F.uz * n;
      W.x = F.ax + W.rx * d; W.y = F.ay + W.ry * d; W.z = F.az + W.rz * d;
      return W;
    }
    // idem, mais le sommet (top m au-dessus du centre) reste sous la mer : l'angle est rabaissé ; false si impossible
    function under(t, s, th, d, top) {
      frame(t, s); const lim = (-1.2 - top - F.ay) / (d * Math.max(0.5, F.uy)), n = Math.sin(th);
      if (n > lim) { if (lim < -0.72) return false; const a = Math.asin(clamp(lim, -1, 1)); th = Math.cos(th) >= 0 ? a : PI - a; }
      W.th = th; at(t, s, th, d); return true;
    }
    // pose un nageur : position de tube + direction (composantes tangentielle, circulaire, radiale)
    function swim(S, e, t, s, th, d, vt, vc, vr, sc, ph, act, talk, col, head) {
      const g = S.sp.g * sc; d = Math.max(d, CLEAR + 0.1 + g);
      if (!under(t, s, th, d, HIGH[S.name] * sc) || hitsOther(e.t, W.x, W.y, W.z, g)) return -1;
      th = W.th;
      const c = Math.cos(th), n = Math.sin(th), cx = -F.nx * n + F.ux * c, cy = -F.ny * n + F.uy * c, cz = -F.nz * n + F.uz * c;
      const fx = F.tx * vt + cx * vc + W.rx * vr, fy = F.ty * vt + cy * vc + W.ry * vr, fz = F.tz * vt + cz * vc + W.rz * vr;
      minClear = Math.min(minClear, d - g);
      const i = put(S, W.x, W.y, W.z, fx, fy, fz, 0, 1, 0, sc, ph, e.seed, talk, act, col);
      if (head) headOf(S, e, W.x, W.y, W.z, i, sc);
      return i;
    }
    function headOf(S, e, x, y, z, i, sc) {
      const h = HEAD[S.name]; e.shown = true;
      if (i >= 0) {
        const m = LS.mesh.instanceMatrix.array, o = i * 16;
        e.hx = x + m[o] * h[0] + m[o + 4] * h[1] + m[o + 8] * h[2]; e.hy = y + m[o + 1] * h[0] + m[o + 5] * h[1] + m[o + 9] * h[2]; e.hz = z + m[o + 2] * h[0] + m[o + 6] * h[1] + m[o + 10] * h[2];
      } else { e.hx = x; e.hy = y + h[1] * sc; e.hz = z; }
    }
    function start(e) {
      e.on = true; e.s = e.s0; e.th = e.th0; e.d = e.d0; e.v = 0; e.act = 0; e.tk = 0; e.age = 0; e.flee = 0; e.state = 0;
    }

    const RUN = {
      // pieuvre qui flotte : tourne la tête, salue, donne un coup de jet quand on passe
      octopus(e, t, dt, rel, near) {
        const S = SP.octopus, bob = Math.sin(e.ph * 0.31) * 1.1;
        e.flee = damp(e.flee, near ? 1 : 0, 1.2, dt);
        const d = e.d0 + 1.2 * Math.sin(e.ph * 0.17) + e.flee * 1.2, s = e.s0 + e.flee * 3;
        if (!under(t, s, e.th, d, 6 * e.sc + 1)) return; const x = W.x, y = W.y + bob, z = W.z;
        // corps tourné à mi-chemin entre l'arrivant et l'axe
        const fx = -F.tx * 0.8 - W.rx * 0.75, fy = -W.ry * 0.25, fz = -F.tz * 0.8 - W.rz * 0.75, r = 0.14 * Math.sin(e.ph * 0.4);
        minClear = Math.min(minClear, d - 7.2 * e.sc * 0.0 - S.sp.g * e.sc);
        const i = put(S, x, y, z, fx, fy, fz, F.nx * r, 1, F.nz * r, e.sc, e.ph, e.seed, e.tk, e.act, e.col);
        if (i >= 0) grip(S, i, t, s, e.th, d, e.sc, 0.02, fx, fy, fz, x, y, z);
        headOf(S, e, x, y, z, i, e.sc);
      },
      // pieuvre agrippée au tube
      cling(e, t, dt) {
        const S = SP.octopus, s = e.s0, th = e.th0 + 0.03 * Math.sin(e.ph * 0.2), d = e.d0;
        at(t, s, th, d);
        const c = Math.cos(th), n = Math.sin(th), sg = c >= 0 ? 1 : -1; // haut du modèle : vers le haut du tube
        const ux = (-F.nx * n + F.ux * c) * sg, uy = (-F.ny * n + F.uy * c) * sg, uz = (-F.nz * n + F.uz * c) * sg;
        const x = W.x, y = W.y, z = W.z, fx = -W.rx, fy = -W.ry, fz = -W.rz;
        const i = put(S, x, y, z, fx, fy, fz, ux, uy, uz, e.sc, e.ph, e.seed, e.tk, e.act * 0.12, e.col);
        if (i >= 0) grip(S, i, t, s, th, d, e.sc, 1, fx, fy, fz, x, y, z);
        headOf(S, e, x, y, z, i, e.sc);
      },
      angler(e, t, dt, rel, near) {
        const S = SP.angler, s = e.s0 + 2 * Math.sin(e.ph * 0.11), d = e.d0 + 0.8 * Math.sin(e.ph * 0.19);
        if (!under(t, s, e.th, d, 6.4 * e.sc + 1)) return; const x = W.x, y = W.y + 0.8 * Math.sin(e.ph * 0.27), z = W.z;
        const fx = -F.tx * 0.95 - W.rx * 0.62, fy = -W.ry * 0.2, fz = -F.tz * 0.95 - W.rz * 0.62;
        minClear = Math.min(minClear, d - S.sp.g * e.sc);
        const i = put(S, x, y, z, fx, fy, fz, 0.06 * Math.sin(e.ph * 0.3), 1, 0, e.sc, e.ph, e.seed, e.tk, e.act, e.col);
        headOf(S, e, x, y, z, i, e.sc);
        if (i >= 0) {
          const m = LS.mesh.instanceMatrix.array, o = i * 16, L = S.sp.lamp, lx = L[0] + 0.55 * Math.sin(e.ph * 0.45), ly = L[1] + 0.18 * Math.sin(e.ph * 0.9 + 1), lz = L[2] + 0.25 * Math.cos(e.ph * 0.45);
          const k = 0.85 + 0.15 * Math.sin(e.ph * 1.7);
          putGlow(x + m[o] * lx + m[o + 4] * ly + m[o + 8] * lz, y + m[o + 1] * lx + m[o + 5] * ly + m[o + 9] * lz, z + m[o + 2] * lx + m[o + 6] * ly + m[o + 10] * lz, 5.4 * e.sc, 1.0 * k, 0.62 * k, 0.18 * k, 1);
        }
      },
      // grand requin qui longe le tube à la vitesse du joueur, puis s'en va
      escort(e, t, dt, rel) {
        const S = SP.shark, end = Math.min(e.s0 + e.len, t.s1 - 55);
        if (e.state === 0 && rel < 62) e.state = 1;
        if (e.state === 1 && e.s > end) e.state = 2;
        const want = e.state === 1 ? vp + 0.9 * (31 + 6 * Math.sin(e.ph * 0.13) - (e.s - sp)) : e.state === 0 ? 3 : Math.max(6, vp * 0.8);
        e.v = damp(e.v, clamp(want, 2, 55), e.state === 1 ? 3.2 : 1.5, dt); e.s += e.v * dt;
        const vr = e.state === 2 ? 11 : 0; if (e.state === 2) { e.d += vr * dt; if (e.d > 110) { e.gone = true; return; } }
        const sg = Math.cos(e.th0) >= 0 ? 1 : -1, w = 0.16 * Math.sin(e.ph * 0.16);
        e.th = e.th0 + sg * (0.10 + w);
        const d = e.d + 1.3 + 1.3 * Math.sin(e.ph * 0.11), snap = e.state === 1 ? 0.35 * Math.max(0, Math.sin(e.ph * 0.23)) : 0;
        swim(S, e, t, e.s, e.th, d, Math.max(6, e.v), sg * 1.5 * Math.cos(e.ph * 0.16), vr - 1.2, e.sc, e.ph, e.act, Math.max(e.tk, snap), e.col, true);
      },
      sharks(e, t, dt, rel) {
        const S = SP.shark; cruise(e, t, dt, rel, -4, -0.12);
        for (let i = 0; i < e.n; i++) { const o = e.off[i]; swim(S, e, t, e.s + i * 11, e.th + i * 0.24 + 0.08 * Math.sin(e.ph * 0.2 + o.b), e.d + i * 3.5 + Math.sin(e.ph * 0.15 + o.b), -8, 0.8 * Math.cos(e.ph * 0.2 + o.b), 0.5, e.sc * (i ? 0.85 : 1), e.ph * 0.9 + o.ph, e.act, i ? 0 : e.tk, e.col, i === 0); }
      },
      crest(e, t, dt, rel) {
        const S = SP.crest; cruise(e, t, dt, rel, 5, 0.5);
        for (let i = 0; i < e.n; i++) {
          const o = e.off[i], r = i === 0 ? 0 : 1.6 + 2.2 * o.c, wob = e.ph * 0.23 + o.b;
          const ds = i === 0 ? 3 : -2.2 * i * 0.8 + o.a * 3, dy = r * Math.sin(o.b) + 0.5 * Math.sin(wob), dd = r * Math.cos(o.b) + 2.2 + 0.4 * Math.cos(wob);
          const d = e.d + dd + e.flee * (2 + 3 * o.c);
          swim(S, e, t, e.s + ds, e.th + dy / 17, d, Math.max(4, e.v), Math.cos(wob) * 0.9, e.flee * 2 * (1 - e.flee) * 4 + 0.35 * Math.sin(wob), o.s * 1.15, e.ph * 1.5 + o.ph, e.act, i ? 0 : e.tk, e.col, i === 0);
        }
      },
      // piranha qui poursuit trois poissons à crête : zigzags et dents qui claquent
      chase(e, t, dt, rel) {
        cruise(e, t, dt, rel, 7, 0.62); const P = SP.piranha, C = SP.crest;
        for (let i = 0; i < 4; i++) {
          const o = e.off[i], s = e.s + 8 + i * 2.6, w = e.ph * 0.42 - i * 0.5;
          swim(C, e, t, s, e.th + 0.17 * Math.sin(w), e.d + 1.5 + 1.8 * Math.sin(w * 0.7 + i), Math.max(6, e.v), 3.2 * Math.cos(w), 1.4 * Math.cos(w * 0.7 + i), 0.85 * o.s, e.ph * 2.6 + o.ph, 0, 0.5, e.col, false);
        }
        for (let i = 0; i < 2; i++) {
          const s = e.s - i * 4.5, w = e.ph * 0.42 + 0.8 + i * 0.6;
          swim(P, e, t, s, e.th + 0.17 * Math.sin(w), e.d + 1.5 + 1.8 * Math.sin(w * 0.7), Math.max(6, e.v), 3.2 * Math.cos(w), 1.4 * Math.cos(w * 0.7), i ? 1.7 : 2.5, e.ph * 2.2 + i * 2, e.act, Math.max(i ? 0 : e.tk, 0.75 * Math.max(0, Math.sin(e.ph * 1.3 + i * 2))), i ? COL.piranha2 : COL.piranha, i === 0);
        }
      },
      turtles(e, t, dt, rel) {
        const S = SP.turtle; cruise(e, t, dt, rel, 3, 0.55);
        for (let i = 0; i < e.n; i++) {
          const o = e.off[i], sc = i === 0 ? 1.45 : i === 1 ? 1.1 : 0.75, w = e.ph * 0.12 + o.b;
          swim(S, e, t, e.s - i * 6.5, e.th + (i % 2 ? 0.22 : -0.1 * i) + 0.07 * Math.sin(w), e.d + i * 1.6 + 1.1 * Math.sin(w * 1.3), Math.max(3, e.v), 0.5 * Math.cos(w), 0.3 * Math.cos(w * 1.3), sc, e.ph * (0.62 + 0.18 * i) + o.ph, e.act, i ? 0 : e.tk, i === 0 ? COL.tortue : i === 1 ? COL.tortue2 : COL.tortue3, i === 0);
        }
      },
      // raies : passent par-dessus le tube en planant
      manta(e, t, dt, rel) {
        const S = SP.manta; cruise(e, t, dt, rel, 4, 0.5);
        const k = sstep(70, 5, e.s - sp), sg = Math.cos(e.th0) >= 0 ? 1 : -1;
        for (let i = 0; i < e.n; i++) swim(S, e, t, e.s - i * 10, e.th0 + sg * (k * 1.25 + i * 0.25), e.d + i * 3, Math.max(5, e.v), sg * 4 * k * (1 - k), 0, 1.15 - 0.25 * i, e.ph * 0.42 + i * 1.4, e.act, e.tk, e.col, i === 0);
      },
      // la baleine : arrive du large, passe lentement au-dessus du tube juste devant le joueur, repart
      whale(e, t, dt, rel) {
        const S = SP.whale, g = 3.0 * e.sc, u = clamp((e.s0 + 25 - sp) / 130, -1.2, 1.35); // u = 0 : à la verticale du tube, 25 m avant d'arriver dessous
        const sg = e.seed < 0.5 ? 1 : -1, au = Math.abs(u), lat = sg * Math.sign(u) * 64 * Math.pow(au, 1.8);
        e.s = e.s0 + 50; frame(t, e.s); let x = F.ax + F.nx * lat, z = F.az + F.nz * lat, y = F.ay + CLEAR + 1.4 + g + 0.6 * Math.sin(e.ph * 0.2);
        y = Math.min(y, -1.2 - 2.1 * e.sc); // ne crève pas la surface
        const far = Math.abs(lat); if (y - F.ay < CLEAR + 2.35 * e.sc && far < CLEAR + 4.2 * e.sc) return;
        minClear = Math.min(minClear, far > CLEAR + 4.4 * e.sc ? 99 : y - F.ay - 2.35 * e.sc);
        const c1 = -(1 - 0.72 * Math.min(1, au * 1.3)), c2 = -sg * Math.min(1, au * 1.6), fx = F.tx * c1 + F.nx * c2, fz = F.tz * c1 + F.nz * c2; // vient vers nous, de trois quarts
        const i = put(S, x, y, z, fx, 0.04 * Math.sin(e.ph * 0.2), fz, F.nx * 0.1 * sg, 1, F.nz * 0.1 * sg, e.sc, e.ph * 0.3, e.seed, e.tk, e.act, e.col);
        headOf(S, e, x, y, z, i, e.sc);
      },
      // crabe : se promène en crabe SUR le tube, face au joueur, penché pour regarder dedans
      crab(e, t, dt, rel) {
        const S = SP.crab, sc = 1.25, w = e.ph * 0.16, th = e.th0 + 0.30 * Math.sin(w), d = CLEAR + 1.42 * sc;
        at(t, e.s0, th, d);
        const fx = -F.tx - W.rx * 0.10, fy = -F.ty - W.ry * 0.10, fz = -F.tz - W.rz * 0.10;
        minClear = Math.min(minClear, d - S.sp.g * sc);
        if (W.y > -2) return;
        const i = put(S, W.x, W.y, W.z, fx, fy, fz, W.rx, W.ry, W.rz, sc, e.ph, e.seed, e.tk, e.act, e.col);
        headOf(S, e, W.x, W.y, W.z, i, sc);
      },
      jelly(e, t, dt) {
        const S = SP.jelly, c = e.col[0];
        for (let i = 0; i < e.n; i++) {
          const o = e.off[i], sc = 0.75 + o.c * 0.9, s = e.s0 + (i - e.n / 2) * 7 + o.a * 6, d = Math.max(e.d0 + (i % 3) * 5.5, CLEAR + 0.6 + 2.2 * sc), th = e.th0 + (o.a * 0.9) * (Math.cos(e.th0) > 0 ? 1 : -1);
          if (!under(t, s, th, d, 1.5 * sc + 2)) continue; const y = W.y + 1.6 * Math.sin(e.ph * 0.1 + o.b), g = 2.2 * sc;
          minClear = Math.min(minClear, d - 1.6 * sc - 1.6 * Math.abs(W.ry));
          const j = put(S, W.x, y, W.z, -F.tx, 0, -F.tz, 0.12 * Math.sin(e.ph * 0.13 + o.b), 1, 0.12 * Math.cos(e.ph * 0.11 + o.b), sc, e.ph * 0.75 + o.ph, e.seed, 0, 0, e.col);
          if (j >= 0) putGlow(W.x, y, W.z, g * 2.1, c[0] * 0.42, c[1] * 0.42, c[2] * 0.42, 0);
        }
      },
      ball(e, t, dt, rel, near) {
        let b = null; for (let i = 0; i < BALLS.length; i++) if (!BALLS[i].used) { b = BALLS[i]; break; }
        if (!b) return;
        e.flee = damp(e.flee, near ? 1 : 0, near ? 3 : 0.8, dt);
        const R = 5.6; at(t, e.s0, e.th0, Math.max(e.d0, CLEAR + R * 1.9 + 1.4));
        const y = Math.min(W.y, -R * 1.6 - 1.5);
        if (!inView(W.x, y, W.z, R * 2)) return;
        b.used = true; b.c.set(W.x, y, W.z, R); b.x.w = e.flee;
      },
    };
    // avance d'un groupe : vitesse propre + fraction de la vitesse du joueur quand il arrive
    function cruise(e, t, dt, rel, base, k) {
      const near = rel < 85 ? sstep(85, 45, rel) : 0;
      e.v = damp(e.v, base + k * vp * near, 1.6, dt);
      if (e.s < t.s1 - 25 && e.s > t.s0 + 15) e.s += e.v * dt;
      e.flee = damp(e.flee, rel < 16 && rel > -12 ? 1 : 0, 2.2, dt);
      e.d = e.d0 + e.flee * 1.5;
    }
    // données de contact : l'axe du tube dans le repère de la pieuvre (parabole locale)
    function grip(S, i, t, s, th, d, sc, g, fx, fy, fz, x, y, z) {
      const a = LS.grip.array, m = LS.mesh.instanceMatrix.array, o = i * 16;
      // courbure de l'axe : différence de tangente sur ± 5 m, projetée sur Y et Z du modèle
      frame(t, s + 5); const kx = F.tx, ky = F.ty, kz = F.tz; frame(t, s - 5);
      const cx = (kx - F.tx) * 0.1, cy = (ky - F.ty) * 0.1, cz = (kz - F.tz) * 0.1;
      a[i * 4] = d / sc;
      a[i * 4 + 1] = (cx * m[o + 4] + cy * m[o + 5] + cz * m[o + 6]);
      a[i * 4 + 2] = (cx * m[o + 8] + cy * m[o + 9] + cz * m[o + 10]);
      a[i * 4 + 3] = g < 0.5 ? 0 : g;
    }

    const L = {
      group: root, talkers, dome, uniforms: U,
      setTalking(i, on) { const t = talkers[i]; if (t) t.talking = !!on; },
      update(dt, time, camera, playerPos) {
        if (!tubes.length || !camera) return;
        dt = Math.min(0.1, Math.max(0, dt || 0));
        cam.setFromMatrixPosition(camera.matrixWorld); if (camera.position) cam.copy(camera.position);
        pl.copy(playerPos || cam);
        project(pl.x, pl.y, pl.z);
        const t = tubes[PJ.t];
        const on = PJ.s > t.s0 - 130 && PJ.s < t.s1 + 70 && PJ.d < 150;
        // joueur loin de tout tube : rien n'est dessiné (sauf les toutes premières images, pour compiler les shaders)
        if (!on) {
          if (root.visible) { for (let i = 0; i < t.ev.length; i++) t.ev[i].on = false; for (let i = 0; i < talkers.length; i++) talkers[i].near = false; lastT = -1; }
          root.visible = warm > 0; if (warm > 0) preheat();
          return;
        }
        root.visible = true;
        U.time.value = time % 3600; U.player.value.copy(pl); U.player.value.y += 1;
        camera.updateMatrixWorld(); pm.multiplyMatrices(camera.projectionMatrix, _m4.copy(camera.matrixWorld).invert()); fru.setFromProjectionMatrix(pm);
        if (PJ.t !== lastT || Math.abs(PJ.s - lastS) > 60) { // nouveau tube, départ ou téléportation
          if (lastT >= 0) for (let i = 0; i < tubes[lastT].ev.length; i++) tubes[lastT].ev[i].on = false;
          for (let i = 0; i < talkers.length; i++) talkers[i].near = false;
          lastT = PJ.t; lastS = PJ.s; vp = 22;
        }
        sp = PJ.s; if (dt > 1e-4) vp = damp(vp, clamp((sp - lastS) / dt, 0, 45), 4, dt); lastS = sp;

        for (const k in SP) SP[k].n = 0;
        BALLS[0].used = BALLS[1].used = false; gN = 0; rN = 0;
        for (let i = 0; i < t.ev.length; i++) {
          const e = t.ev[i], T0 = e.idx >= 0 ? talkers[e.idx] : null;
          const rel0 = (e.on ? e.s : e.s0) - sp, lead = e.kind === 'whale' ? 1e9 : AHEAD;
          e.shown = false;
          if (!(rel0 > -BEHIND - (e.kind === 'whale' ? 60 : 0) && rel0 < lead)) { e.on = false; e.gone = false; if (T0) T0.near = false; continue; }
          if (!e.on) start(e);
          if (e.gone) { if (T0) T0.near = false; continue; }
          e.ph += dt * (e.kind === 'escort' ? 2.2 + e.v * 0.16 : 2.2); e.age += dt;
          if (T0) e.talking = !!T0.talking;
          const m = e.talking ? 0.25 + 0.75 * Math.abs(Math.sin(time * 10.5 + e.seed * 9)) * (0.6 + 0.4 * Math.sin(time * 3.7)) : 0;
          e.tk = damp(e.tk, m, 22, dt);
          const rel = e.s - sp, close = rel < 70 && rel > -15;
          e.act = damp(e.act, close || e.talking ? 1 : 0, 2.5, dt);
          RUN[e.kind](e, t, dt, rel, rel < 14 && rel > -14);
          if (T0) {
            T0.pos.set(e.hx, e.hy, e.hz); T0.group.position.copy(T0.pos); T0.s = e.s;
            const dx = e.hx - pl.x, dy = e.hy - pl.y, dz = e.hz - pl.z, r = e.kind === 'whale' ? 80 : 58;
            T0.near = e.shown && rel > -6 && dx * dx + dy * dy + dz * dz < r * r;
          }
        }
        // décor lumineux
        for (let i = 0; i < t.rays.length && rN < RCAP; i++) {
          const r = t.rays[i], q = r.s - sp; if (q < -20 || q > 135) continue;
          const yb = r.y - 16, o = rN++ * 4;
          rP[o] = r.x; rP[o + 1] = yb; rP[o + 2] = r.z; rP[o + 3] = r.w; rC[o] = r.lx * -yb / 45; rC[o + 1] = -yb; rC[o + 2] = r.lz * -yb / 45; rC[o + 3] = r.p;
        }
        for (let i = 0; i < t.glows.length; i++) { const g = t.glows[i], q = g.s - sp; if (q < -40 || q > 190) continue; const k = g.b * (0.75 + 0.25 * Math.sin(time * 0.5 + g.p)); putGlow(g.x, g.y, g.z, g.r, g.c[0] * k, g.c[1] * k, g.c[2] * k, 2); }

        // envoi au GPU
        nInst = 0;
        for (const k in SP) {
          const S = SP[k]; S.mesh.count = S.n; S.mesh.visible = S.n > 0; nInst += S.n;
          if (!S.n) continue;
          upd(S.mesh.instanceMatrix, S.n); upd(S.inst, S.n); upd(S.ta, S.n); upd(S.tb, S.n); if (S.grip) upd(S.grip, S.n);
        }
        for (let i = 0; i < 2; i++) BALLS[i].mesh.visible = BALLS[i].used;
        if (warm > 0) preheat();
        gGeo.instanceCount = gN; glow.visible = gN > 0; gAP.needsUpdate = gAC.needsUpdate = true;
        rGeo.instanceCount = rN; rays.visible = rN > 0; rAP.needsUpdate = rAC.needsUpdate = true;
        // neige : repère du tube près de la caméra (déjà proche du joueur)
        frame(t, sp + 5); const kx = F.tx, ky = F.ty, kz = F.tz; frame(t, sp - 5); const k2x = F.tx, k2y = F.ty, k2z = F.tz; frame(t, sp);
        axA.value.set(F.ax, F.ay, F.az); axT.value.set(F.tx, F.ty, F.tz); axK.value.set((kx - k2x) * 0.1, (ky - k2y) * 0.1, (kz - k2z) * 0.1);
        px.value = camera.projectionMatrix.elements[5] * (window.innerHeight || 600) * 0.5 * Math.min(2, window.devicePixelRatio || 1);
        // le fond ne remplace le ciel qu'une fois la caméra bien sous la mer
        const k = sstep(-2, -8, cam.y); mouthK.value = sstep(-1, -6, cam.y); snow.visible = mouthK.value > 0.01;
        dome.position.copy(cam); dome.material.uniforms.uK.value = k; dome.visible = k > 0.004;
      },
      stats() {
        let tris = 0, calls = 0;
        root.traverse((o) => { if (!o.visible || !(o.isMesh || o.isPoints)) return; calls++; const g = o.geometry, n = (g.index ? g.index.count : 0) / 3; tris += n * (o.isInstancedMesh ? o.count : g.isInstancedBufferGeometry ? g.instanceCount : 1); });
        return { calls, tris: Math.round(tris), inst: nInst, minClear, s: sp, tube: lastT, speed: vp };
      },
      debug: { SP, tubes, put, frame, COL },
      dispose() {
        scene.remove(root);
        for (const k in SP) SP[k].mesh.dispose();
        geos.forEach((g) => { // les attributs partagés (cache) restent en mémoire pour la prochaine partie
          g.dispose();
        });
        mats.forEach((m) => m.dispose());
        talkers.length = 0; tubes.length = 0;
      },
    };
    // premières images : chaque espèce absente dessine une instance nulle → shaders compilés au départ, pas de saccade au premier tube
    function preheat() {
      warm--;
      for (const k in SP) if (!SP[k].n) { SP[k].mesh.count = warm ? 1 : 0; SP[k].mesh.visible = warm > 0; }
      for (let i = 0; i < 2; i++) if (!BALLS[i].used) { BALLS[i].c.y = -1e4; BALLS[i].mesh.visible = warm > 0; }
    }
    function upd(a, n) { a.updateRange.offset = 0; a.updateRange.count = n * a.itemSize; a.needsUpdate = true; }
    for (const k in SP) { SP[k].mesh.instanceMatrix.array.fill(0); }
    return L;
  }

  TT.DeepLife = { build };
})();
