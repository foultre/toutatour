// TOUTATOUR — riverside.js : décor « rivière des dinosaures ».
// Berges (terrain toon), forêt préhistorique instanciée, 12 espèces de dinosaures animées par squelette léger,
// ptéranodons, crocodiles, pêcheurs et spectateurs qui applaudissent.
// API : TT.Riverside.{ build(scene, opts) → handle, SPECIES, createDino(key, opts) } — voir CONTRACT_V3_riverside.md.
// Règles : TT.toon-like (MeshToonMaterial + TT.toonGradient), contours « inverted hull » cuits, LinearEncoding,
// zéro allocation dans update(), matériaux propres au module avec userData.noUnderwater (le niveau de la rivière
// descend par paliers : la teinte sous-marine de water.js, calée sur la mer y≈0, serait fausse ici ; le lit de
// la rivière est teinté directement dans les couleurs de sommets).
(function () {
  'use strict';
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI, TAU = Math.PI * 2;
  const clamp = TT.clamp, lerp = TT.lerp, sstep = TT.smoothstep;
  const X_AXIS = [1, 0, 0], Z_AXIS = [0, 0, 1];

  // ---------------------------------------------------------------------------
  // Bruit
  // ---------------------------------------------------------------------------
  function hash3(x, y, z) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const fade = (t) => t * t * (3 - 2 * t);
  function vnoise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = fade(x - xi), yf = fade(y - yi), zf = fade(z - zi);
    const a = lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), xf);
    const b = lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), xf);
    const c = lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), xf);
    const d = lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), xf);
    return lerp(lerp(a, b, yf), lerp(c, d, yf), zf) * 2 - 1;
  }
  const vnoise2 = (x, z, s) => vnoise3(x, s || 0, z);
  function fbm2(x, z, s, oct) {
    let a = 0, amp = 1, f = 1, n = 0;
    for (let i = 0; i < (oct || 3); i++) { a += vnoise3(x * f, s + i * 17.3, z * f) * amp; n += amp; amp *= 0.5; f *= 2.03; }
    return a / n;
  }

  // ---------------------------------------------------------------------------
  // Contexte : matériaux / géométries / textures propres à un build (libérés par dispose)
  // ---------------------------------------------------------------------------
  function makeCtx(quality) {
    const ctx = { quality: quality === 'low' ? 'low' : 'high', geoms: [], mats: [], texs: [], cache: new Map(), uTime: { value: 0 } };
    ctx.hi = ctx.quality === 'high';
    const reg = (m) => { m.userData.noUnderwater = true; ctx.mats.push(m); return m; };
    ctx.reg = reg;
    ctx.toonVC = (opts) => reg(new THREE.MeshToonMaterial(Object.assign({ color: 0xffffff, vertexColors: true, gradientMap: TT.toonGradient() }, opts || {})));
    ctx.ink = (opts) => reg(new THREE.MeshBasicMaterial(Object.assign({ color: TT.PALETTE.ink, side: THREE.BackSide }, opts || {})));
    ctx.matDino = ctx.toonVC();
    ctx.matInk = ctx.ink();
    ctx.geo = (g) => { ctx.geoms.push(g); return g; };
    ctx.once = (key, fn) => { let v = ctx.cache.get(key); if (v === undefined) ctx.cache.set(key, (v = fn())); return v; };
    ctx.dispose = () => {
      for (const g of ctx.geoms) g.dispose();
      for (const m of ctx.mats) m.dispose();
      for (const t of ctx.texs) t.dispose();
      ctx.geoms.length = ctx.mats.length = ctx.texs.length = 0;
      ctx.cache.clear();
    };
    return ctx;
  }

  // Balancement au vent (flore instanciée) : injecté dans begin_vertex, identique pour la coque de contour.
  function addSway(mat, uTime, amp, y0) {
    mat.userData.swayAmp = { value: amp };
    mat.userData.swayY0 = { value: y0 };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uSwT = uTime;
      sh.uniforms.uSwA = mat.userData.swayAmp;
      sh.uniforms.uSwY = mat.userData.swayY0;
      sh.vertexShader = 'uniform float uSwT; uniform float uSwA; uniform float uSwY;\n' + sh.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          float hh = max(position.y - uSwY, 0.0);
          #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
          #else
          float ph = 0.0;
          #endif
          float k = uSwA * hh * hh;
          transformed.x += (sin(uSwT * 1.35 + ph) + 0.35 * sin(uSwT * 3.1 + ph * 2.3)) * k;
          transformed.z += cos(uSwT * 1.05 + ph * 1.7) * k * 0.7;
        }`
      );
    };
    mat.customProgramCacheKey = () => 'ttRiverSway1';
    return mat;
  }

  // ---------------------------------------------------------------------------
  // Constructeur de géométrie fusionnée (couleurs par sommet, skinning 2 os, coque de contour)
  // ---------------------------------------------------------------------------
  function GB() {
    return { p: [], n: [], c: [], i: [], s: [], h: [], hi: [], nv: 0 };
  }
  const _c = new THREE.Color(), _c2 = new THREE.Color();
  const _v = new V3(), _v2 = new V3(), _v3 = new V3(), _nrm = new V3();
  const _m4 = new THREE.Matrix4(), _m3 = new THREE.Matrix3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const RIGID = (b) => [b, 1, b, 0];
  let LO_BUILD = false; // construction d'un LOD lointain : on saute les petits détails (yeux, dents, griffes, ongles)
  const COLOR_K = 0.6;

  function vert(gb, x, y, z, col, sk, ink) {
    gb.p.push(x, y, z);
    gb.n.push(0, 0, 0);
    gb.c.push(col.r, col.g, col.b);
    gb.s.push(sk[0], sk[1], sk[2], sk[3]);
    gb.h.push(ink);
    return gb.nv++;
  }
  function tri(gb, a, b, c, ink) {
    gb.i.push(a, b, c);
    if (ink > 0) gb.hi.push(a, b, c);
  }
  // normales lisses d'une pièce (sommets [v0, nv), triangles depuis i0)
  function pieceNormals(gb, v0, i0) {
    const P = gb.p, N = gb.n, I = gb.i;
    for (let k = i0; k < I.length; k += 3) {
      const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz;
      N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
      N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
    for (let v = v0; v < gb.nv; v++) {
      const o = v * 3, l = Math.hypot(N[o], N[o + 1], N[o + 2]) || 1;
      N[o] /= l; N[o + 1] /= l; N[o + 2] /= l;
    }
  }

  // Catmull-Rom uniforme sur la composante k des nœuds
  function crv(nodes, i, t, k) {
    const n = nodes.length;
    const p0 = nodes[Math.max(i - 1, 0)][k], p1 = nodes[i][k], p2 = nodes[Math.min(i + 1, n - 1)][k], p3 = nodes[Math.min(i + 2, n - 1)][k];
    const t2 = t * t, t3 = t2 * t;
    return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  }
  function crd(nodes, i, t, k) {
    const n = nodes.length;
    const p0 = nodes[Math.max(i - 1, 0)][k], p1 = nodes[i][k], p2 = nodes[Math.min(i + 1, n - 1)][k], p3 = nodes[Math.min(i + 2, n - 1)][k];
    return 0.5 * (-p0 + p2 + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * t + 3 * (-p0 + 3 * p1 - 3 * p2 + p3) * t * t);
  }

  // Poids de skinning le long d'un ensemble de chaînes d'os (segments {b, a, c}).
  const _sk = [0, 1, 0, 0];
  function chainW(cs, x, y, z) {
    let bc = null, bk = 0, bu = 0, bd = Infinity;
    for (const ch of cs) {
      for (let k = 0; k < ch.length; k++) {
        const s = ch[k];
        const ax = s.c[0] - s.a[0], ay = s.c[1] - s.a[1], az = s.c[2] - s.a[2];
        const L2 = ax * ax + ay * ay + az * az || 1e-9;
        const u = clamp(((x - s.a[0]) * ax + (y - s.a[1]) * ay + (z - s.a[2]) * az) / L2, 0, 1);
        const dx = s.a[0] + ax * u - x, dy = s.a[1] + ay * u - y, dz = s.a[2] + az * u - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < bd - 1e-9) { bd = d; bc = ch; bk = k; bu = u; }
      }
    }
    const s = bc[bk];
    _sk[0] = s.b; _sk[1] = 1; _sk[2] = s.b; _sk[3] = 0;
    if (bu < 0.5 && bk > 0) { _sk[1] = 0.5 + bu; _sk[2] = bc[bk - 1].b; _sk[3] = 0.5 - bu; }
    else if (bu >= 0.5 && bk < bc.length - 1) { _sk[1] = 1.5 - bu; _sk[2] = bc[bk + 1].b; _sk[3] = bu - 0.5; }
    return _sk;
  }

  // Loft : tube lissé (Catmull-Rom) à section super-elliptique asymétrique haut/bas.
  // nodes : [[x, y, z, w (demi-largeur), hu (demi-hauteur haut), hd (bas)], ...]
  // o : { seg, res, ex, side, color(u, a, x, y, z, out) | hex, bone | chain, ink, cap0, cap1, radial(u, a) }
  function loft(gb, nodes, o) {
    const seg = o.seg || 12, res = o.res || 0.15, pe = 2 / (o.ex || 2);
    const n = nodes.length;
    const T = [];
    for (let i = 0; i < n - 1; i++) {
      const a = nodes[i], b = nodes[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const m = Math.max(1, Math.ceil(L / res));
      for (let j = 0; j < m; j++) T.push(i, j / m);
    }
    T.push(n - 2, 1);
    const R = T.length / 2;
    const cen = new Float32Array(R * 3), rad = new Float32Array(R * 3), tg = new Float32Array(R * 3), us = new Float32Array(R);
    let L = 0;
    for (let r = 0; r < R; r++) {
      const i = T[r * 2], t = T[r * 2 + 1];
      for (let k = 0; k < 3; k++) {
        cen[r * 3 + k] = crv(nodes, i, t, k);
        rad[r * 3 + k] = Math.max(0.002, crv(nodes, i, t, k + 3));
        tg[r * 3 + k] = crd(nodes, i, t, k);
      }
      if (r > 0) L += Math.hypot(cen[r * 3] - cen[r * 3 - 3], cen[r * 3 + 1] - cen[r * 3 - 2], cen[r * 3 + 2] - cen[r * 3 - 1]);
      us[r] = L;
    }
    for (let r = 0; r < R; r++) us[r] /= L || 1;
    const side = o.side || X_AXIS;
    const ink = o.ink || 0;
    const v0 = gb.nv, i0 = gb.i.length;
    const colFn = typeof o.color === 'function' ? o.color : null;
    if (!colFn) _c.set(o.color == null ? 0xffffff : o.color);
    const tv = _v, nv = _nrm, sv = _v2;
    const frames = [];
    for (let r = 0; r < R; r++) {
      tv.set(tg[r * 3], tg[r * 3 + 1], tg[r * 3 + 2]).normalize();
      nv.set(side[0], side[1], side[2]);
      nv.crossVectors(tv, nv);
      if (nv.lengthSq() < 1e-6) nv.set(0, 1, 0);
      nv.normalize();
      sv.crossVectors(nv, tv).normalize();
      frames.push(tv.x, tv.y, tv.z);
      const cx = cen[r * 3], cy = cen[r * 3 + 1], cz = cen[r * 3 + 2];
      const sk = o.chain ? chainW(o.chain, cx, cy, cz) : RIGID(o.bone || 0);
      const w = rad[r * 3], hu = rad[r * 3 + 1], hd = rad[r * 3 + 2];
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * TAU;
        const c = Math.cos(a), s = Math.sin(a);
        const fx = Math.sign(c) * Math.pow(Math.abs(c), pe), fy = Math.sign(s) * Math.pow(Math.abs(s), pe);
        const rr = o.radial ? o.radial(us[r], a) : 1;
        const px = w * fx * rr, py = (fy > 0 ? hu : hd) * fy * rr;
        const x = cx + sv.x * px + nv.x * py, y = cy + sv.y * px + nv.y * py, z = cz + sv.z * px + nv.z * py;
        if (colFn) colFn(us[r], a, x, y, z, _c);
        vert(gb, x, y, z, _c, sk, ink);
      }
    }
    for (let r = 0; r < R - 1; r++) {
      for (let j = 0; j < seg; j++) {
        const a = v0 + r * seg + j, b = v0 + r * seg + ((j + 1) % seg), c = b + seg, d = a + seg;
        tri(gb, a, b, c, ink);
        tri(gb, a, c, d, ink);
      }
    }
    const cap = (r, ext, flip) => {
      const cx = cen[r * 3], cy = cen[r * 3 + 1], cz = cen[r * 3 + 2];
      const k = Math.min(rad[r * 3], rad[r * 3 + 1], rad[r * 3 + 2]) * ext * (flip ? -1 : 1);
      const x = cx + frames[r * 3] * k, y = cy + frames[r * 3 + 1] * k, z = cz + frames[r * 3 + 2] * k;
      const sk = o.chain ? chainW(o.chain, cx, cy, cz) : RIGID(o.bone || 0);
      if (colFn) colFn(us[r], 0, x, y, z, _c);
      const ci = vert(gb, x, y, z, _c, sk, ink);
      const rb = v0 + r * seg;
      for (let j = 0; j < seg; j++) {
        const a = rb + j, b = rb + ((j + 1) % seg);
        if (flip) tri(gb, ci, b, a, ink);
        else tri(gb, ci, a, b, ink);
      }
    };
    if (o.cap0 !== false) cap(0, o.cap0 == null ? 0.6 : o.cap0, true);
    if (o.cap1 !== false) cap(R - 1, o.cap1 == null ? 0.6 : o.cap1, false);
    pieceNormals(gb, v0, i0);
    return { R, cen, rad, us };
  }

  // Pièce rigide depuis une géométrie THREE (indexée ou non) : matrice, couleur (hex | fn(lx,ly,lz, x,y,z, out)), os, encre.
  function gpiece(gb, g, m, color, bone, ink) {
    const P = g.attributes.position, N = g.attributes.normal, I = g.index;
    _m3.getNormalMatrix(m);
    const v0 = gb.nv;
    const fn = typeof color === 'function' ? color : null;
    if (!fn) _c.set(color);
    const sk = RIGID(bone || 0);
    for (let k = 0; k < P.count; k++) {
      _v.fromBufferAttribute(P, k);
      const lx = _v.x, ly = _v.y, lz = _v.z;
      _v.applyMatrix4(m);
      if (fn) fn(lx, ly, lz, _v.x, _v.y, _v.z, _c);
      vert(gb, _v.x, _v.y, _v.z, _c, sk, ink || 0);
      _v2.fromBufferAttribute(N, k).applyMatrix3(_m3).normalize();
      const o = (gb.nv - 1) * 3;
      gb.n[o] = _v2.x; gb.n[o + 1] = _v2.y; gb.n[o + 2] = _v2.z;
    }
    const flip = m.determinant() < 0;
    const cnt = I ? I.count : P.count;
    for (let k = 0; k < cnt; k += 3) {
      const a = v0 + (I ? I.getX(k) : k), b = v0 + (I ? I.getX(k + 1) : k + 1), c = v0 + (I ? I.getX(k + 2) : k + 2);
      if (flip) tri(gb, a, c, b, ink || 0);
      else tri(gb, a, b, c, ink || 0);
    }
  }

  // Géométries unitaires partagées (construction uniquement)
  const UNIT = {};
  const unit = (k, fn) => UNIT[k] || (UNIT[k] = fn());
  const sphG = (q) => unit('sph' + q, () => new THREE.SphereGeometry(1, q === 2 ? 16 : q === 1 ? 12 : 8, q === 2 ? 12 : q === 1 ? 8 : 6));
  const coneG = (s) => unit('cone' + s, () => new THREE.ConeGeometry(1, 1, s || 6, 1).translate(0, 0.5, 0));
  const cylG = (s) => unit('cyl' + s, () => new THREE.CylinderGeometry(1, 1, 1, s || 6, 1).translate(0, 0.5, 0));
  const icoG = (d) => unit('ico' + d, () => new THREE.IcosahedronGeometry(1, d));

  // matrice : position, euler [x,y,z,ordre] | quaternion, échelle nombre | [x,y,z]
  function M(pos, rot, sc) {
    if (rot && rot.isQuaternion) _q.copy(rot);
    else if (rot) _q.setFromEuler(_e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, rot[3] || 'XYZ'));
    else _q.identity();
    _v3.set(pos[0], pos[1], pos[2]);
    if (sc == null) _v2.set(1, 1, 1);
    else if (typeof sc === 'number') _v2.setScalar(sc);
    else _v2.set(sc[0], sc[1], sc[2]);
    return new THREE.Matrix4().compose(_v3, _q, _v2);
  }
  const _qa = new THREE.Quaternion();
  const UP = new V3(0, 1, 0);
  function qDir(dir, roll) {
    _v.set(dir[0], dir[1], dir[2]).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, _v);
    if (roll) q.multiply(_qa.setFromAxisAngle(UP, roll));
    return q;
  }

  // q : 2 / 1 / 0 = sphères 16×12 / 12×8 / 8×6, -1 = icosaèdre (20 triangles) pour les détails minuscules
  function ell(gb, c, r, rot, color, bone, ink, q) {
    if (LO_BUILD && Math.max(r[0], r[1], r[2]) < 0.07) return;
    gpiece(gb, q != null && q < 0 ? icoG(0) : sphG(q == null ? 1 : q), M(c, rot, r), color, bone, ink);
  }
  // cône de la base vers dir, longueur len, rayon rad
  function cone(gb, base, dir, len, rad, color, bone, ink, segs) {
    if (LO_BUILD && len < 0.25) return;
    gpiece(gb, coneG(segs || 6), M(base, qDir(dir), [rad, len, rad]), color, bone, ink);
  }
  // Œil BD : sclérotique, iris, pupille (ronde | fente), reflet, paupière supérieure (expression).
  // c centre, dir direction du regard (sortante), r rayon. o : { iris, pupil:'slit'|'round', lid (couleur), lidTilt, cover, bone, ink }
  function eye(gb, c, dir, r, o) {
    if (LO_BUILD) return;
    const z = new V3(dir[0], dir[1], dir[2]).normalize();
    const x = new V3().crossVectors(UP, z).normalize();
    const y = new V3().crossVectors(z, x).normalize();
    const basis = new THREE.Matrix4().makeBasis(x, y, z);
    const at = (lx, ly, lz) => [c[0] + x.x * lx + y.x * ly + z.x * lz, c[1] + x.y * lx + y.y * ly + z.y * lz, c[2] + x.z * lx + y.z * ly + z.z * lz];
    const mk = (p, sx, sy, sz, extra) => {
      const m = new THREE.Matrix4().makeTranslation(p[0], p[1], p[2]).multiply(basis);
      if (extra) m.multiply(extra);
      return m.multiply(new THREE.Matrix4().makeScale(sx, sy, sz));
    };
    const ink = o.ink || 0;
    gpiece(gb, sphG(1), mk(c, r, r, r * 0.8), 0xfdfbf2, o.bone, ink);
    gpiece(gb, sphG(1), mk(at(0, 0, r * 0.56), r * 0.7, r * 0.72, r * 0.3), o.iris || 0x8a5a24, o.bone, ink * 0.5);
    if (o.pupil === 'slit') gpiece(gb, sphG(0), mk(at(0, 0, r * 0.74), r * 0.14, r * 0.52, r * 0.18), 0x15101a, o.bone, 0);
    else gpiece(gb, sphG(0), mk(at(0, 0, r * 0.74), r * 0.36, r * 0.38, r * 0.18), 0x15101a, o.bone, 0);
    gpiece(gb, sphG(0), mk(at(r * 0.22, r * 0.3, r * 0.86), r * 0.17, r * 0.17, r * 0.08), 0xffffff, o.bone, 0);
    if (o.lid != null) {
      const cover = o.cover || 0.42;
      const lidG = unit('lid' + cover, () => new THREE.SphereGeometry(1, 14, 6, 0, TAU, 0, PI * cover));
      const tilt = new THREE.Matrix4().makeRotationX(o.lidTilt || 0.35).multiply(new THREE.Matrix4().makeRotationZ(o.lidRoll || 0));
      gpiece(gb, lidG, mk(c, r * 1.13, r * 1.1, r * 0.95, tilt), o.lid, o.bone, ink);
    }
  }

  // Interpolation linéaire d'un nœud de corps à une coordonnée z donnée (nœuds triés par z croissant).
  function bodyAt(nodes, z) {
    let i = 0;
    while (i < nodes.length - 2 && nodes[i + 1][2] < z) i++;
    const a = nodes[i], b = nodes[i + 1];
    const t = clamp((z - a[2]) / (b[2] - a[2] || 1), 0, 1);
    return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), z, lerp(a[3], b[3], t), lerp(a[4], b[4], t), lerp(a[5], b[5], t)];
  }

  // Point de surface d'un loft (approx. linéaire) à z et angle a (0 = flanc, π/2 = dessus), côté sx ; normale approx.
  function surf(nodes, z, a, sx, ex) {
    const n = bodyAt(nodes, z), pe = 2 / (ex || 2);
    const c = Math.cos(a), s = Math.sin(a);
    const fx = Math.sign(c) * Math.pow(Math.abs(c), pe), fy = Math.sign(s) * Math.pow(Math.abs(s), pe);
    const h = s > 0 ? n[4] : n[5];
    const p = [(n[0] + n[3] * fx) * sx, n[1] + h * fy, z];
    const nx = c / Math.max(0.01, n[3]), ny = s / Math.max(0.01, h), l = Math.hypot(nx, ny) || 1;
    return { p, n: [(nx / l) * sx, ny / l, 0] };
  }
  // Œil posé sur la surface d'un loft (enfoncé de 30 %), regard = normale inclinée vers l'avant
  function eyeOn(gb, nodes, z, a, r, sx, o, fwd, ex) {
    const S = surf(nodes, z, a, sx, ex);
    const f = fwd == null ? 0.45 : fwd;
    const dir = [S.n[0] * (1 - f), S.n[1] * (1 - f) + 0.05, f];
    const c = [S.p[0] - S.n[0] * r * 0.3, S.p[1] - S.n[1] * r * 0.3, S.p[2]];
    eye(gb, c, dir, r, o);
    return { c, S };
  }

  // Finalisation → { geo, hull } (BufferGeometry indexées, attributs de skinning si skinned)
  // k : gain de couleur (les lumières du jeu ≈ ×1.9 sur la face éclairée : on auteurise en « couleur perçue »)
  function gbFinish(ctx, gb, skinned, k) {
    const nv = gb.nv;
    k = k == null ? COLOR_K : k;
    if (k !== 1) for (let i = 0; i < gb.c.length; i++) gb.c[i] *= k;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(gb.p), nor = new Float32Array(gb.n);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(gb.c), 3));
    const IA = nv > 65535 ? Uint32Array : Uint16Array;
    geo.setIndex(new THREE.BufferAttribute(new IA(gb.i), 1));
    let si, sw;
    if (skinned) {
      si = new Uint16Array(nv * 4); sw = new Float32Array(nv * 4);
      for (let v = 0; v < nv; v++) {
        si[v * 4] = gb.s[v * 4]; sw[v * 4] = gb.s[v * 4 + 1];
        si[v * 4 + 1] = gb.s[v * 4 + 2]; sw[v * 4 + 1] = gb.s[v * 4 + 3];
      }
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    }
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    ctx.geo(geo);
    let hull = null;
    if (gb.hi.length) {
      // normales de coque moyennées par position (soudure des coutures)
      const key = (k) => Math.round(pos[k] * 500) + ',' + Math.round(pos[k + 1] * 500) + ',' + Math.round(pos[k + 2] * 500);
      const acc = new Map();
      for (let v = 0; v < nv; v++) {
        const k = key(v * 3);
        let s = acc.get(k);
        if (!s) acc.set(k, (s = [0, 0, 0]));
        s[0] += nor[v * 3]; s[1] += nor[v * 3 + 1]; s[2] += nor[v * 3 + 2];
      }
      const hp = new Float32Array(nv * 3);
      for (let v = 0; v < nv; v++) {
        const s = acc.get(key(v * 3)), l = Math.hypot(s[0], s[1], s[2]) || 1, t = gb.h[v];
        hp[v * 3] = pos[v * 3] + (s[0] / l) * t;
        hp[v * 3 + 1] = pos[v * 3 + 1] + (s[1] / l) * t;
        hp[v * 3 + 2] = pos[v * 3 + 2] + (s[2] / l) * t;
      }
      hull = new THREE.BufferGeometry();
      hull.setAttribute('position', new THREE.BufferAttribute(hp, 3));
      hull.setIndex(new THREE.BufferAttribute(new IA(gb.hi), 1));
      if (skinned) {
        hull.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(si), 4));
        hull.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(sw), 4));
      }
      hull.computeBoundingSphere();
      ctx.geo(hull);
    }
    return { geo, hull };
  }

  // ---------------------------------------------------------------------------
  // Peaux : dos / flancs / ventre, rayures et taches (couleur par sommet)
  // ---------------------------------------------------------------------------
  // o : { back, belly, side?, stripe?, sf (fréq. rayures / m en z), sw (largeur 0..1), s0 (sin min des rayures),
  //       spot?, spf, line (ligne du ventre en sin), dorsal? (ligne dorsale) , z0, z1 (zone des rayures) }
  function skin(o) {
    const cb = new THREE.Color(o.back), cy = new THREE.Color(o.belly);
    const cs = o.side != null ? new THREE.Color(o.side) : null;
    const cst = o.stripe != null ? new THREE.Color(o.stripe) : null;
    const csp = o.spot != null ? new THREE.Color(o.spot) : null;
    const cd = o.dorsal != null ? new THREE.Color(o.dorsal) : null;
    const line = o.line == null ? -0.3 : o.line;
    const sf = o.sf || 1.2, swd = o.sw == null ? 0.35 : o.sw, s0 = o.s0 == null ? -0.2 : o.s0;
    const z0 = o.z0 == null ? -1e9 : o.z0, z1 = o.z1 == null ? 1e9 : o.z1;
    const spf = o.spf || 2.2, sps = o.sps == null ? 0.55 : o.sps;
    return function (u, a, x, y, z, out) {
      const s = Math.sin(a);
      out.copy(cb);
      if (cs) out.lerp(cs, sstep(0.75, -0.1, s));
      if (cd) out.lerp(cd, sstep(0.72, 0.97, s));
      if (cst && z > z0 && z < z1) {
        const ph = z * sf + 0.35 * Math.cos(a * 2) + 0.25 * vnoise3(x * 2, y * 2, z * 2);
        const st = Math.abs(((ph % 1) + 1) % 1 - 0.5) * 2; // 0 au centre de la rayure
        const k = sstep(swd + 0.12, swd - 0.05, st) * sstep(s0 - 0.25, s0 + 0.3, s);
        out.lerp(cst, k * 0.9);
      }
      if (csp) {
        const nz = vnoise3(x * spf, y * spf, z * spf);
        out.lerp(csp, sstep(sps, sps + 0.12, nz) * sstep(line - 0.1, line + 0.4, s) * 0.85);
      }
      out.lerp(cy, sstep(line + 0.22, line - 0.22, s));
    };
  }
  const grad = (c0, c1, ax, a0, a1) => {
    const A = new THREE.Color(c0), B = new THREE.Color(c1);
    return (lx, ly, lz, x, y, z, out) => out.copy(A).lerp(B, sstep(a0, a1, ax === 0 ? lx : ax === 1 ? ly : lz));
  };

  // ---------------------------------------------------------------------------
  // Squelettes
  // ---------------------------------------------------------------------------
  // P : { pelvis, tail:[...], chest, neck:[...], head, jaw, leg:{hip,knee,ankle,ball?}, arm:{sh,el,wr?} }
  // noms : pelvis, t1..tN, chest, n1..nK, head, jaw, th/sh/ft/to{L,R} (jambes arrière), ua/fa/ha{L,R} (bras / pattes avant)
  function bonesStd(P) {
    const L = [['pelvis', null, P.pelvis]];
    (P.tail || []).forEach((p, i) => L.push(['t' + (i + 1), i ? 't' + i : 'pelvis', p]));
    L.push(['chest', 'pelvis', P.chest]);
    (P.neck || []).forEach((p, i) => L.push(['n' + (i + 1), i ? 'n' + i : 'chest', p]));
    const nk = (P.neck || []).length;
    L.push(['head', nk ? 'n' + nk : 'chest', P.head]);
    if (P.jaw) L.push(['jaw', 'head', P.jaw]);
    for (const S of ['L', 'R']) {
      const sx = S === 'L' ? 1 : -1, m = (p) => [p[0] * sx, p[1], p[2]];
      if (P.leg) {
        L.push(['th' + S, 'pelvis', m(P.leg.hip)], ['sh' + S, 'th' + S, m(P.leg.knee)], ['ft' + S, 'sh' + S, m(P.leg.ankle)]);
        if (P.leg.ball) L.push(['to' + S, 'ft' + S, m(P.leg.ball)]);
      }
      if (P.arm) {
        L.push(['ua' + S, 'chest', m(P.arm.sh)], ['fa' + S, 'ua' + S, m(P.arm.el)]);
        if (P.arm.wr) L.push(['ha' + S, 'fa' + S, m(P.arm.wr)]);
      }
    }
    if (P.extra) for (const e of P.extra) L.push(e);
    return L;
  }
  function boneIndexer(list) {
    const idx = new Map(), pos = new Map();
    list.forEach((b, i) => { idx.set(b[0], i); pos.set(b[0], b[2]); });
    const B = {
      i: (n) => { if (!idx.has(n)) throw new Error('riverside: os inconnu ' + n); return idx.get(n); },
      has: (n) => idx.has(n),
      p: (n) => pos.get(n),
      chain: (names, tip) => names.filter((n) => idx.has(n)).map((n, k, arr) => ({ b: idx.get(n), a: pos.get(n), c: k + 1 < arr.length ? pos.get(arr[k + 1]) : tip })),
    };
    return B;
  }
  const mirror = (sx) => (p) => (p.length > 3 ? [p[0] * sx, p[1], p[2], p[3], p[4], p[5]] : [p[0] * sx, p[1], p[2]]);
  const sym = (fn) => { fn(1, 'L'); fn(-1, 'R'); };

  // Pied de théropode : 3 orteils vers l'avant + griffes (+ ergot arrière)
  function theroFoot(gb, ball, len, rad, bone, sx, colToe, colClaw, ink, opt) {
    opt = opt || {};
    const spread = opt.spread || 0.33;
    for (let k = -1; k <= 1; k++) {
      const yaw = k * spread * sx + (opt.yaw || 0) * sx;
      const L = len * (k === 0 ? 1 : 0.78);
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      const x0 = ball[0] + k * rad * 0.9 * sx, y0 = ball[1], z0 = ball[2];
      const tip = [x0 + dx * L, Math.max(rad * 0.45, y0 - 0.12 * L - rad * 0.5), z0 + dz * L];
      loft(gb, [[x0, y0, z0, rad, rad, rad], [x0 + dx * L * 0.5, (y0 + tip[1]) * 0.5, z0 + dz * L * 0.5, rad * 0.8, rad * 0.8, rad * 0.75], [tip[0], tip[1], tip[2], rad * 0.55, rad * 0.55, rad * 0.5]],
        { seg: 7, res: 0.08 * Math.max(1, len), bone, color: colToe, ink, cap0: false });
      cone(gb, [tip[0] - dx * rad * 0.3, tip[1], tip[2] - dz * rad * 0.3], [dx, -0.35, dz], rad * 2.2, rad * 0.5, colClaw, bone, ink * 0.6, 5);
    }
    if (opt.sickle) {
      const x0 = ball[0] + rad * 0.5 * sx, y0 = ball[1] + rad * 0.6, z0 = ball[2] + len * 0.25;
      cone(gb, [x0, y0, z0], [0, 0.55, 1], opt.sickle, rad * 0.55, colClaw, bone, ink * 0.6, 6);
    }
  }
  // Ongles d'un pied de quadrupède (pied en piloner)
  function nails(gb, c, r, n, bone, col, ink, sx) {
    if (LO_BUILD) return;
    for (let k = 0; k < n; k++) {
      const a = (k / (n - 1) - 0.5) * 1.5;
      ell(gb, [c[0] + Math.sin(a) * r * 0.95, c[1] + r * 0.18, c[2] + Math.cos(a) * r * 0.95], [r * 0.22, r * 0.2, r * 0.18], [0, a, 0], col, bone, ink * 0.5, 0);
    }
  }
  function teethRow(gb, a, b, n, len, rad, up, bone, col) {
    if (LO_BUILD) return;
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? 0.5 : k / (n - 1);
      const p = [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
      const l = len * (0.75 + 0.35 * Math.sin(t * PI));
      cone(gb, p, [0, up ? 1 : -1, 0.15], l, rad, col == null ? 0xfff4d6 : col, bone, 0, 4);
    }
  }
  // couleurs de tête avec intérieur de bouche
  const mouthSkin = (base, mouth, upper, thr) => (u, a, x, y, z, out) => {
    base(u, a, x, y, z, out);
    const s = Math.sin(a);
    if (upper ? s < -(thr || 0.82) : s > (thr || 0.78)) out.set(mouth);
  };
  const tipDark = (base, dark, zFrom) => {
    const D = new THREE.Color(dark);
    return (u, a, x, y, z, out) => { base(u, a, x, y, z, out); out.lerp(D, sstep(zFrom, zFrom + 0.15, z)); };
  };

  // ---------------------------------------------------------------------------
  // Espèces
  // ---------------------------------------------------------------------------
  const IVORY = 0xf6ecd0, CLAW = 0x3a3028, MOUTH = 0xc8566a, TONGUE = 0xe07a86;
  const SPECIES = {};

  // --- Tyrannosaure -----------------------------------------------------------
  SPECIES.trex = {
    name: 'Tyrannosaure', danger: true, len: 12, cull: 650, anim: 'biped', act: 'roar', idle: 14, roar: 'trex', jawIdle: 2,
    P: {
      pelvis: [0, 3.75, 0], tail: [[0, 3.72, -0.7], [0, 3.5, -2.3], [0, 3.2, -3.8], [0, 2.88, -5.2], [0, 2.6, -6.4]], tailTip: [0, 2.35, -7.7],
      chest: [0, 3.88, 1.3], neck: [[0, 4.15, 2.25], [0, 4.55, 2.8]], head: [0, 4.9, 3.2], jaw: [0, 4.8, 3.3], headTip: [0, 4.78, 4.9],
      leg: { hip: [0.62, 3.5, -0.35], knee: [0.72, 2.12, 0.48], ankle: [0.7, 0.8, -0.36], ball: [0.7, 0.24, 0.2] }, legTip: [0.7, 0.06, 0.9],
      arm: { sh: [0.52, 3.62, 1.75], el: [0.68, 3.18, 2.05] }, armTip: [0.62, 3.22, 2.45],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.06;
      const sk = skin({ back: 0x5d8a3a, side: 0x84a94a, belly: 0xeedfb0, stripe: 0x33522a, sf: 0.95, sw: 0.32, s0: 0.0, dorsal: 0x3b5a28, z0: -7.2, z1: 2.4, line: -0.38 });
      const body = [[0, 2.35, -7.7, 0.03, 0.03, 0.03], [0, 2.6, -6.4, 0.15, 0.16, 0.17], [0, 2.88, -5.2, 0.26, 0.28, 0.31], [0, 3.2, -3.8, 0.4, 0.42, 0.48], [0, 3.5, -2.3, 0.56, 0.57, 0.67],
        [0, 3.78, -0.9, 0.74, 0.72, 0.92], [0, 3.86, 0.25, 0.86, 0.8, 1.15], [0, 3.88, 1.2, 0.8, 0.76, 1.08], [0, 4.02, 2.0, 0.62, 0.62, 0.8], [0, 4.35, 2.6, 0.48, 0.5, 0.56], [0, 4.72, 3.0, 0.42, 0.46, 0.46], [0, 4.92, 3.3, 0.38, 0.42, 0.38]];
      loft(gb, body, { seg: Q.seg, res: 0.17 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4', 't5'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = skin({ back: 0x5d8a3a, side: 0x86ab4c, belly: 0xeedfb0, dorsal: 0x3b5a28, line: -0.2 });
      const skull = [[0, 5.02, 2.98, 0.33, 0.38, 0.22], [0, 5.14, 3.28, 0.47, 0.52, 0.28], [0, 5.1, 3.66, 0.47, 0.48, 0.26], [0, 5.0, 4.03, 0.38, 0.39, 0.22], [0, 4.91, 4.36, 0.31, 0.32, 0.18], [0, 4.85, 4.6, 0.25, 0.25, 0.14], [0, 4.81, 4.77, 0.17, 0.17, 0.1]];
      loft(gb, skull, { seg: Q.seg, res: 0.1 * Q.res, ex: 2.4, bone: B.i('head'), color: mouthSkin(hs, MOUTH, true, 0.62), ink });
      const jaw = [[0, 4.84, 3.05, 0.33, 0.1, 0.38], [0, 4.82, 3.45, 0.38, 0.09, 0.36], [0, 4.78, 3.9, 0.31, 0.08, 0.26], [0, 4.73, 4.3, 0.25, 0.07, 0.17], [0, 4.71, 4.64, 0.17, 0.06, 0.1]];
      loft(gb, jaw, { seg: Q.seg, res: 0.1 * Q.res, ex: 2.2, bone: B.i('jaw'), color: mouthSkin(hs, MOUTH, false, 0.55), ink });
      ell(gb, [0, 4.8, 3.95], [0.2, 0.05, 0.55], null, TONGUE, B.i('jaw'), 0, 0);
      const legSk = skin({ back: 0x5d8a3a, side: 0x7ea548, belly: 0xd9cc98, dorsal: 0x4a7030, line: -0.6 });
      sym((sx, S) => {
        const X = mirror(sx);
        const leg = [[0.6, 3.95, -0.5, 0.44, 0.52, 0.58], [0.67, 3.25, -0.05, 0.5, 0.66, 0.64], [0.72, 2.15, 0.48, 0.31, 0.34, 0.32], [0.71, 1.45, 0.08, 0.25, 0.26, 0.32], [0.7, 0.8, -0.36, 0.17, 0.17, 0.18], [0.7, 0.3, 0.18, 0.15, 0.15, 0.13]].map(X);
        loft(gb, leg, { seg: Q.lseg, res: 0.15 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S, 'to' + S], X(P.legTip))], color: legSk, ink });
        theroFoot(gb, X([0.7, 0.24, 0.2]), 0.62, 0.11, B.i('to' + S), sx, 0x557a34, CLAW, ink);
        const arm = [[0.48, 3.66, 1.7, 0.15, 0.15, 0.15], [0.6, 3.42, 1.92, 0.12, 0.12, 0.12], [0.68, 3.18, 2.05, 0.09, 0.09, 0.09], [0.64, 3.2, 2.3, 0.07, 0.07, 0.07], [0.62, 3.22, 2.4, 0.06, 0.06, 0.06]].map(X);
        loft(gb, arm, { seg: 8, res: 0.1, chain: [B.chain(['ua' + S, 'fa' + S], X(P.armTip))], color: legSk, ink: ink * 0.7 });
        for (let k = -1; k <= 1; k += 2) cone(gb, X([0.62 + k * 0.025, 3.2, 2.42]), [0, -0.5, 1], 0.14, 0.025, IVORY, B.i('fa' + S), ink * 0.4, 5);
        const E = eyeOn(gb, skull, 3.58, 0.48, 0.155, sx, { iris: 0xf4a81c, pupil: 'slit', lid: 0x4d7a30, lidTilt: 0.5, cover: 0.38, bone: B.i('head'), ink: ink * 0.5 }, 0.5, 2.4);
        ell(gb, [E.c[0] - 0.03 * sx, E.c[1] + 0.13, E.c[2] - 0.03], [0.08, 0.045, 0.2], [0.25, 0.35 * sx, 0.12 * sx], 0x47702c, B.i('head'), ink * 0.5, 0);
        ell(gb, X([0.11, 4.96, 4.74]), [0.045, 0.028, 0.06], null, 0x26301c, B.i('head'), 0, 0);
        teethRow(gb, X([0.36, 4.86, 3.45]), X([0.15, 4.72, 4.72]), 8, 0.13, 0.036, false, B.i('head'));
        teethRow(gb, X([0.28, 4.86, 3.6]), X([0.13, 4.75, 4.65]), 6, 0.09, 0.03, true, B.i('jaw'));
        // bosses / écailles sur le museau
      });
    },
  };

  // --- Diplodocus ------------------------------------------------------------
  SPECIES.diplo = {
    name: 'Diplodocus', danger: false, len: 26, cull: 900, anim: 'quad', act: 'browse',
    P: {
      pelvis: [0, 4.3, -1.0], tail: [[0, 4.15, -2.2], [0, 3.6, -4.5], [0, 3.0, -7.0], [0, 2.4, -9.5], [0, 1.9, -12]], tailTip: [0, 1.35, -15.2],
      chest: [0, 4.15, 2.2], neck: [[0, 4.1, 3.6], [0, 4.5, 5.4], [0, 5.0, 7.0], [0, 5.6, 8.6]], head: [0, 6.02, 9.95], jaw: [0, 5.92, 10.1], headTip: [0, 5.9, 11.45],
      leg: { hip: [0.85, 3.7, -1.0], knee: [0.9, 1.95, -0.62], ankle: [0.9, 0.5, -0.85] }, legTip: [0.9, 0.0, -0.75],
      arm: { sh: [0.85, 3.3, 2.6], el: [0.9, 1.75, 2.75], wr: [0.9, 0.42, 2.7] }, armTip: [0.9, 0.0, 2.78],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.08;
      const sk = skin({ back: 0x5b93a3, side: 0x7fb0b8, belly: 0xece0bf, dorsal: 0x3c6a80, spot: 0x3f7088, spf: 1.1, sps: 0.35, stripe: 0x467c90, sf: 0.55, sw: 0.22, s0: 0.35, z0: -9, z1: 4, line: -0.35 });
      const body = [[0, 1.35, -15.2, 0.03, 0.03, 0.03], [0, 1.9, -12, 0.14, 0.15, 0.16], [0, 2.4, -9.5, 0.25, 0.27, 0.3], [0, 3.0, -7.0, 0.4, 0.43, 0.48], [0, 3.6, -4.5, 0.62, 0.64, 0.72], [0, 4.18, -2.2, 0.92, 0.88, 1.05],
        [0, 4.4, -0.6, 1.15, 1.02, 1.35], [0, 4.33, 1.0, 1.25, 1.0, 1.55], [0, 4.12, 2.4, 1.05, 0.92, 1.28], [0, 4.05, 3.5, 0.7, 0.7, 0.84], [0, 4.45, 5.3, 0.46, 0.46, 0.53], [0, 5.0, 7.0, 0.35, 0.35, 0.4], [0, 5.6, 8.6, 0.28, 0.28, 0.31], [0, 6.0, 9.85, 0.24, 0.25, 0.26], [0, 6.06, 10.2, 0.22, 0.23, 0.22]];
      loft(gb, body, { seg: Q.seg, res: 0.3 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'n3', 'n4', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4', 't5'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = skin({ back: 0x5b93a3, side: 0x80b0b8, belly: 0xece0bf, dorsal: 0x3c6a80, line: -0.25 });
      loft(gb, [[0, 6.06, 9.92, 0.24, 0.27, 0.17], [0, 6.12, 10.3, 0.27, 0.29, 0.15], [0, 6.03, 10.75, 0.22, 0.2, 0.12], [0, 5.95, 11.2, 0.18, 0.14, 0.09], [0, 5.93, 11.42, 0.13, 0.1, 0.07]],
        { seg: Q.seg, res: 0.08 * Q.res, bone: B.i('head'), color: mouthSkin(hs, MOUTH, true), ink: ink * 0.7, ex: 2.3 });
      loft(gb, [[0, 5.95, 10.05, 0.22, 0.06, 0.17], [0, 5.92, 10.6, 0.2, 0.05, 0.12], [0, 5.88, 11.15, 0.15, 0.04, 0.07], [0, 5.88, 11.36, 0.11, 0.03, 0.05]], { seg: Q.seg, res: 0.08 * Q.res, bone: B.i('jaw'), color: mouthSkin(hs, MOUTH, false), ink: ink * 0.7 });
      ell(gb, [0, 6.22, 10.32], [0.1, 0.07, 0.14], null, 0x3c6a80, B.i('head'), 0, 0);
      const legSk = skin({ back: 0x5b93a3, side: 0x76a6b0, belly: 0xd6cdb0, line: -0.8 });
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.82, 4.55, -1.15, 0.58, 0.62, 0.62], [0.87, 3.3, -0.92, 0.52, 0.58, 0.62], [0.9, 1.95, -0.62, 0.34, 0.34, 0.36], [0.9, 1.1, -0.78, 0.29, 0.31, 0.29], [0.9, 0.32, -0.82, 0.31, 0.34, 0.31], [0.9, 0.04, -0.76, 0.36, 0.39, 0.36]].map(X),
          { seg: Q.lseg, res: 0.2 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S], X(P.legTip))], color: legSk, ink, cap1: 0.2 });
        loft(gb, [[0.78, 4.0, 2.55, 0.5, 0.55, 0.55], [0.85, 3.0, 2.65, 0.44, 0.48, 0.5], [0.9, 1.75, 2.75, 0.29, 0.3, 0.3], [0.9, 1.0, 2.7, 0.25, 0.26, 0.26], [0.9, 0.3, 2.72, 0.27, 0.29, 0.27], [0.9, 0.04, 2.78, 0.31, 0.33, 0.31]].map(X),
          { seg: Q.lseg, res: 0.2 * Q.res, chain: [B.chain(['ua' + S, 'fa' + S, 'ha' + S], X(P.armTip))], color: legSk, ink, cap1: 0.2 });
        nails(gb, X([0.9, 0.0, -0.76]), 0.36, 3, B.i('ft' + S), IVORY, ink);
        nails(gb, X([0.9, 0.0, 2.78]), 0.31, 3, B.i('ha' + S), IVORY, ink);
        eye(gb, X([0.205, 6.17, 10.36]), [0.85 * sx, 0.18, 0.35], 0.085, { iris: 0x7a4a1e, pupil: 'round', lid: 0x4a7f93, lidTilt: 0.2, cover: 0.38, bone: B.i('head'), ink: ink * 0.35 });
        ell(gb, X([0.07, 6.12, 11.25]), [0.03, 0.02, 0.04], null, 0x23343c, B.i('head'), 0, 0);
        teethRow(gb, X([0.13, 5.92, 11.0]), X([0.06, 5.9, 11.36]), 4, 0.05, 0.02, false, B.i('head'));
      });
    },
  };

  // --- Brachiosaure -----------------------------------------------------------
  SPECIES.brachio = {
    name: 'Brachiosaure', danger: false, len: 20, cull: 1000, anim: 'quad', act: ['browseUp', 'browse'], idle: 7, neckSway: 0.05, headFrac: 0.35, lookY: 0.8,
    P: {
      pelvis: [0, 4.1, -1.5], tail: [[0, 4.0, -2.6], [0, 3.45, -4.5], [0, 2.85, -6.5], [0, 2.25, -8.3]], tailTip: [0, 1.7, -10.2],
      chest: [0, 5.45, 1.8], neck: [[0, 5.95, 2.75], [0, 7.3, 3.5], [0, 8.95, 4.15], [0, 10.5, 4.6]], head: [0, 11.85, 4.85], jaw: [0, 11.78, 5.0], headTip: [0, 11.82, 5.9],
      leg: { hip: [0.85, 3.7, -1.6], knee: [0.9, 1.95, -1.3], ankle: [0.9, 0.45, -1.5] }, legTip: [0.9, 0, -1.42],
      arm: { sh: [0.9, 5.0, 1.9], el: [0.95, 2.85, 2.05], wr: [0.95, 0.5, 2.0] }, armTip: [0.95, 0, 2.06],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.08;
      const sk = skin({ back: 0xa98a58, side: 0xc4a36c, belly: 0xf0dfb4, dorsal: 0x7f6440, spot: 0x8a6a42, spf: 0.9, sps: 0.3, line: -0.35 });
      const body = [[0, 1.7, -10.2, 0.04, 0.04, 0.04], [0, 2.25, -8.3, 0.17, 0.18, 0.2], [0, 2.85, -6.5, 0.32, 0.34, 0.38], [0, 3.45, -4.5, 0.55, 0.56, 0.63], [0, 4.05, -2.6, 0.85, 0.8, 0.95], [0, 4.55, -1.0, 1.1, 0.95, 1.25],
        [0, 5.0, 0.5, 1.2, 1.0, 1.4], [0, 5.45, 1.75, 1.05, 0.92, 1.25], [0, 5.95, 2.7, 0.8, 0.78, 0.92], [0, 7.3, 3.55, 0.58, 0.56, 0.6], [0, 8.95, 4.2, 0.44, 0.42, 0.46], [0, 10.5, 4.6, 0.35, 0.34, 0.37], [0, 11.6, 4.8, 0.29, 0.29, 0.3], [0, 11.95, 4.88, 0.26, 0.26, 0.26]];
      loft(gb, body, { seg: Q.seg, res: 0.28 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'n3', 'n4', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = skin({ back: 0xa98a58, side: 0xc4a36c, belly: 0xf0dfb4, dorsal: 0x7f6440, line: -0.25 });
      const skull = [[0, 11.98, 4.62, 0.24, 0.3, 0.2], [0, 12.12, 4.95, 0.28, 0.44, 0.18], [0, 12.0, 5.3, 0.25, 0.3, 0.14], [0, 11.86, 5.62, 0.2, 0.18, 0.1], [0, 11.82, 5.85, 0.15, 0.12, 0.08]];
      loft(gb, skull, { seg: Q.seg, res: 0.08 * Q.res, bone: B.i('head'), color: mouthSkin(hs, MOUTH, true), ink: ink * 0.7, ex: 2.2 });
      loft(gb, [[0, 11.8, 4.75, 0.22, 0.06, 0.17], [0, 11.75, 5.3, 0.2, 0.05, 0.12], [0, 11.72, 5.78, 0.13, 0.04, 0.07]], { seg: Q.seg, res: 0.08 * Q.res, bone: B.i('jaw'), color: mouthSkin(hs, MOUTH, false), ink: ink * 0.7 });
      ell(gb, [0, 12.5, 5.0], [0.12, 0.09, 0.16], null, 0x8f5a3a, B.i('head'), ink * 0.4, 0);
      const legSk = skin({ back: 0xa98a58, side: 0xb89a66, belly: 0xd8c8a0, line: -0.8 });
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.82, 4.45, -1.7, 0.56, 0.62, 0.62], [0.87, 3.2, -1.5, 0.5, 0.56, 0.6], [0.9, 1.95, -1.3, 0.33, 0.33, 0.35], [0.9, 1.1, -1.45, 0.28, 0.3, 0.28], [0.9, 0.3, -1.5, 0.3, 0.33, 0.3], [0.9, 0.04, -1.42, 0.35, 0.38, 0.35]].map(X),
          { seg: Q.lseg, res: 0.2 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S], X(P.legTip))], color: legSk, ink, cap1: 0.2 });
        loft(gb, [[0.85, 5.6, 1.85, 0.55, 0.6, 0.6], [0.9, 4.2, 1.95, 0.45, 0.5, 0.52], [0.95, 2.85, 2.05, 0.3, 0.31, 0.31], [0.95, 1.6, 2.0, 0.26, 0.27, 0.27], [0.95, 0.35, 2.02, 0.27, 0.29, 0.27], [0.95, 0.04, 2.06, 0.31, 0.33, 0.31]].map(X),
          { seg: Q.lseg, res: 0.22 * Q.res, chain: [B.chain(['ua' + S, 'fa' + S, 'ha' + S], X(P.armTip))], color: legSk, ink, cap1: 0.2 });
        nails(gb, X([0.9, 0.0, -1.42]), 0.35, 3, B.i('ft' + S), IVORY, ink);
        nails(gb, X([0.95, 0.0, 2.06]), 0.31, 3, B.i('ha' + S), IVORY, ink);
        eyeOn(gb, skull, 4.95, 0.42, 0.085, sx, { iris: 0x6a3f1a, pupil: 'round', lid: 0x8f7048, lidTilt: 0.15, cover: 0.36, bone: B.i('head'), ink: ink * 0.35 }, 0.35, 2.2);
        ell(gb, X([0.08, 12.42, 5.12]), [0.035, 0.025, 0.05], null, 0x3c2c1c, B.i('head'), 0, 0);
        teethRow(gb, X([0.13, 11.8, 5.45]), X([0.06, 11.78, 5.8]), 4, 0.05, 0.02, false, B.i('head'));
      });
    },
  };

  // --- Tricératops ------------------------------------------------------------
  SPECIES.trike = {
    name: 'Tricératops', danger: false, len: 9, cull: 600, anim: 'quad', act: ['drink', 'graze'], idle: 5, headFrac: 0.55, lookY: 0.7, lookP: 0.3,
    P: {
      pelvis: [0, 2.55, -0.6], tail: [[0, 2.5, -1.6], [0, 2.1, -2.8], [0, 1.65, -3.8]], tailTip: [0, 1.25, -4.7],
      chest: [0, 2.3, 1.3], neck: [[0, 2.08, 2.3]], head: [0, 2.0, 2.85], jaw: [0, 1.78, 3.05], headTip: [0, 1.6, 4.45],
      leg: { hip: [0.75, 2.25, -0.7], knee: [0.8, 1.15, -0.3], ankle: [0.8, 0.35, -0.55] }, legTip: [0.8, 0, -0.42],
      arm: { sh: [0.85, 1.75, 1.6], el: [0.95, 0.95, 1.75], wr: [0.95, 0.3, 1.8] }, armTip: [0.95, 0, 1.9],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.055;
      const sk = skin({ back: 0xc0753a, side: 0xd69a55, belly: 0xf2dcaa, dorsal: 0x8a4a26, stripe: 0x7a4224, sf: 0.9, sw: 0.25, s0: 0.25, z0: -5, z1: 2, line: -0.35 });
      const body = [[0, 1.25, -4.7, 0.04, 0.04, 0.04], [0, 1.65, -3.8, 0.22, 0.24, 0.27], [0, 2.1, -2.8, 0.44, 0.48, 0.54], [0, 2.5, -1.6, 0.8, 0.78, 0.92], [0, 2.66, -0.3, 1.1, 0.96, 1.3],
        [0, 2.56, 0.9, 1.08, 0.9, 1.25], [0, 2.32, 1.8, 0.84, 0.75, 0.92], [0, 2.12, 2.5, 0.6, 0.6, 0.64], [0, 2.05, 2.8, 0.5, 0.52, 0.5]];
      loft(gb, body, { seg: Q.seg, res: 0.16 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'head'], P.headTip), B.chain(['t1', 't2', 't3'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0xc0753a, side: 0xd69a55, belly: 0xf2dcaa, dorsal: 0x8a4a26, line: -0.25 }), MOUTH, true), 0x4a3a30, 4.0);
      const skull = [[0, 2.15, 2.55, 0.45, 0.45, 0.35], [0, 2.12, 2.92, 0.5, 0.5, 0.36], [0, 1.96, 3.42, 0.41, 0.42, 0.28], [0, 1.8, 3.88, 0.29, 0.32, 0.2], [0, 1.66, 4.25, 0.16, 0.2, 0.12], [0, 1.56, 4.45, 0.07, 0.09, 0.06]];
      loft(gb, skull, { seg: Q.seg, res: 0.1 * Q.res, bone: B.i('head'), color: hs, ink, ex: 2.2 });
      const js = tipDark(mouthSkin(skin({ back: 0xc0753a, side: 0xd69a55, belly: 0xf2dcaa, line: -0.25 }), MOUTH, false), 0x4a3a30, 3.95);
      loft(gb, [[0, 1.8, 2.8, 0.4, 0.1, 0.3], [0, 1.72, 3.4, 0.33, 0.08, 0.24], [0, 1.6, 4.0, 0.18, 0.06, 0.13], [0, 1.53, 4.3, 0.07, 0.04, 0.05]], { seg: Q.seg, res: 0.1 * Q.res, bone: B.i('jaw'), color: js, ink });
      // collerette
      const cF = new THREE.Color(0xe8a24a), cE = new THREE.Color(0xc8402a), cS = new THREE.Color(0x7a2a1e), cB = new THREE.Color(0xc0753a), cIn = new THREE.Color(0xffd54a);
      const frillCol = (lx, ly, lz, x, y, z, out) => {
        const r = Math.hypot(lx, ly);
        out.copy(cF);
        const sp = Math.min(Math.hypot(lx - 0.42, ly - 0.3), Math.hypot(lx + 0.42, ly - 0.3));
        out.lerp(cS, sstep(0.25, 0.2, sp)).lerp(cIn, sstep(0.12, 0.08, sp));
        out.lerp(cE, sstep(0.72, 0.8, r));
        if (lz < -0.35) out.copy(cB);
      };
      const FT = -0.82, FC = new V3(0, 2.72, 2.22), FR = [1.02, 0.98, 0.26]; // grande collerette bien dressée : lisible de profil
      const fm = new THREE.Matrix4().compose(FC, new THREE.Quaternion().setFromEuler(new THREE.Euler(FT, 0, 0)), new V3(FR[0], FR[1], FR[2]));
      gpiece(gb, unit('frill', () => new THREE.SphereGeometry(1, 30, 18)), fm, frillCol, B.i('head'), ink);
      const rx = new THREE.Matrix4().makeRotationX(FT);
      for (let k = 0; k <= 12; k++) {
        const a = -1.85 + (k / 12) * 3.7;
        const pp = new V3(Math.sin(a) * FR[0] * 0.97, Math.cos(a) * FR[1] * 0.97, 0).applyMatrix4(rx).add(FC);
        const dd = new V3(Math.sin(a) * FR[1], Math.cos(a) * FR[0], 0).normalize().applyMatrix4(rx);
        cone(gb, [pp.x, pp.y, pp.z], [dd.x, dd.y, dd.z], 0.16, 0.055, IVORY, B.i('head'), ink * 0.6, 5);
      }
      // cornes
      const horn = grad(IVORY, 0x8a7a62, 1, 0.2, 1.0);
      sym((sx, S) => {
        const X = mirror(sx);
        gpiece(gb, coneG(8), M(X([0.24, 2.35, 3.1]), qDir([0.14 * sx, 0.5, 0.86]), [0.115, 1.15, 0.115]), horn, B.i('head'), ink * 0.6);
        eyeOn(gb, skull, 3.18, 0.32, 0.1, sx, { iris: 0x7a4a1e, pupil: 'round', lid: 0xa0602e, lidTilt: 0.25, cover: 0.38, bone: B.i('head'), ink: ink * 0.4 }, 0.35, 2.2);
        ell(gb, X([0.12, 1.83, 4.12]), [0.04, 0.03, 0.05], null, 0x3a2a20, B.i('head'), 0, 0);
        const legSk = skin({ back: 0xb06a34, side: 0xc88a4c, belly: 0xd8c09a, line: -0.8 });
        loft(gb, [[0.75, 2.65, -0.85, 0.5, 0.56, 0.62], [0.8, 1.9, -0.5, 0.45, 0.5, 0.5], [0.8, 1.15, -0.3, 0.27, 0.28, 0.3], [0.8, 0.7, -0.45, 0.22, 0.24, 0.22], [0.8, 0.28, -0.52, 0.22, 0.25, 0.22], [0.8, 0.04, -0.44, 0.27, 0.3, 0.27]].map(X),
          { seg: Q.lseg, res: 0.13 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S], X(P.legTip))], color: legSk, ink, cap1: 0.2 });
        loft(gb, [[0.75, 2.1, 1.55, 0.4, 0.44, 0.46], [0.88, 1.45, 1.68, 0.32, 0.35, 0.35], [0.95, 0.95, 1.75, 0.22, 0.24, 0.24], [0.95, 0.3, 1.8, 0.18, 0.2, 0.2], [0.95, 0.04, 1.88, 0.24, 0.27, 0.24]].map(X),
          { seg: Q.lseg, res: 0.13 * Q.res, chain: [B.chain(['ua' + S, 'fa' + S, 'ha' + S], X(P.armTip))], color: legSk, ink, cap1: 0.2 });
        nails(gb, X([0.8, 0, -0.44]), 0.27, 3, B.i('ft' + S), IVORY, ink);
        nails(gb, X([0.95, 0, 1.88]), 0.24, 3, B.i('ha' + S), IVORY, ink);
      });
      gpiece(gb, coneG(7), M([0, 1.98, 3.92], qDir([0, 0.85, 0.5]), [0.09, 0.38, 0.09]), horn, B.i('head'), ink * 0.6);
    },
  };

  // --- Stégosaure -------------------------------------------------------------
  SPECIES.stego = {
    name: 'Stégosaure', danger: false, len: 9, cull: 600, anim: 'quad', act: ['graze', 'tailswing'], idle: 5, headFrac: 0.5, lookY: 0.7, lookP: 0.3, tailAmp: 0.09,
    P: {
      pelvis: [0, 2.9, -0.8], tail: [[0, 2.82, -2.0], [0, 2.4, -3.4], [0, 1.95, -4.7], [0, 1.6, -5.8]], tailTip: [0, 1.35, -6.7],
      chest: [0, 2.3, 1.2], neck: [[0, 1.68, 2.2]], head: [0, 1.32, 2.75], jaw: [0, 1.18, 2.9], headTip: [0, 1.15, 3.65],
      leg: { hip: [0.6, 2.6, -0.8], knee: [0.65, 1.4, -0.4], ankle: [0.65, 0.4, -0.65] }, legTip: [0.65, 0, -0.52],
      arm: { sh: [0.6, 1.6, 1.5], el: [0.65, 0.9, 1.55], wr: [0.65, 0.3, 1.55] }, armTip: [0.65, 0, 1.62],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.05;
      const sk = skin({ back: 0x72a03c, side: 0x92b84e, belly: 0xece0a6, dorsal: 0x4b762a, spot: 0x4f7a2c, spf: 1.6, sps: 0.38, line: -0.3 });
      const body = [[0, 1.35, -6.7, 0.04, 0.04, 0.04], [0, 1.6, -5.8, 0.13, 0.14, 0.15], [0, 1.95, -4.7, 0.25, 0.27, 0.3], [0, 2.4, -3.4, 0.45, 0.5, 0.55], [0, 2.85, -2.0, 0.7, 0.75, 0.85],
        [0, 3.0, -0.6, 0.85, 0.85, 1.05], [0, 2.75, 0.6, 0.82, 0.8, 1.0], [0, 2.25, 1.5, 0.62, 0.62, 0.72], [0, 1.75, 2.2, 0.36, 0.36, 0.38], [0, 1.42, 2.65, 0.26, 0.27, 0.27]];
      loft(gb, body, { seg: Q.seg, res: 0.15 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0x72a03c, side: 0x92b84e, belly: 0xece0a6, dorsal: 0x4b762a, line: -0.25 }), MOUTH, true), 0x4a4a30, 3.45);
      const skull = [[0, 1.42, 2.62, 0.21, 0.22, 0.15], [0, 1.4, 2.95, 0.22, 0.21, 0.12], [0, 1.28, 3.32, 0.15, 0.14, 0.09], [0, 1.2, 3.6, 0.09, 0.09, 0.06]];
      loft(gb, skull, { seg: Q.seg, res: 0.07 * Q.res, bone: B.i('head'), color: hs, ink: ink * 0.8 });
      loft(gb, [[0, 1.22, 2.78, 0.18, 0.05, 0.12], [0, 1.15, 3.28, 0.12, 0.04, 0.08], [0, 1.12, 3.56, 0.07, 0.03, 0.05]], { seg: Q.seg, res: 0.07 * Q.res, bone: B.i('jaw'), color: mouthSkin(skin({ back: 0x72a03c, belly: 0xece0a6, line: -0.2 }), MOUTH, false), ink: ink * 0.8 });
      // plaques dorsales alternées
      const pc0 = new THREE.Color(0x72a03c), pc1 = new THREE.Color(0xe0562e), pc2 = new THREE.Color(0xffc84a);
      const plateCol = (lx, ly, lz, x, y, z, out) => { const t = (ly + 1) * 0.5; out.copy(pc0).lerp(pc1, sstep(0.15, 0.45, t)).lerp(pc2, sstep(0.78, 0.97, t) * 0.9); };
      const spineN = B.chain(['pelvis', 'chest', 'n1'], P.head).concat(B.chain(['t1', 't2', 't3', 't4'], P.tailTip));
      const near = (x, y, z) => { let bb = 0, bd = Infinity; for (const sg of spineN) { const mx = (sg.a[1] + sg.c[1]) * 0.5, mz = (sg.a[2] + sg.c[2]) * 0.5; const dd = (mx - y) * (mx - y) + (mz - z) * (mz - z); if (dd < bd) { bd = dd; bb = sg.b; } } return bb; };
      const NP = 15;
      for (let k = 0; k < NP; k++) {
        const z = 1.9 - (k / (NP - 1)) * 6.7;
        const n = bodyAt(body, z);
        const top = n[1] + n[4];
        const big = Math.exp(-Math.pow((z + 0.9) / 2.6, 2));
        const h = 0.25 + 0.75 * big, w = 0.2 + 0.5 * big;
        const sx = k % 2 ? 1 : -1;
        const z1 = bodyAt(body, z + 0.2), slope = Math.atan2(z1[1] + z1[4] - top, 0.2);
        gpiece(gb, sphG(1), M([sx * 0.1, top + h * 0.38, z], [-slope, 0, sx * 0.08], [0.05, h * 0.55, w * 0.5]), plateCol, near(0, top, z), ink * 0.7);
      }
      // thagomizer
      const spk = grad(IVORY, 0x9a8a6a, 1, 0.2, 1);
      sym((sx, S) => {
        const X = mirror(sx);
        for (let k = 0; k < 2; k++) gpiece(gb, coneG(6), M(X([0.08, 1.7 - k * 0.12, -5.5 - k * 0.55]), qDir([0.75 * sx, 0.45, -0.45]), [0.06, 0.75, 0.06]), spk, B.i('t4'), ink * 0.6);
        eyeOn(gb, skull, 2.95, 0.35, 0.065, sx, { iris: 0x5a3a1a, pupil: 'round', lid: 0x5f8a34, lidTilt: 0.2, cover: 0.38, bone: B.i('head'), ink: ink * 0.4 }, 0.3);
        const legSk = skin({ back: 0x6a9638, side: 0x82a848, belly: 0xd6cc96, line: -0.8 });
        loft(gb, [[0.6, 3.0, -0.95, 0.42, 0.5, 0.55], [0.63, 2.2, -0.7, 0.36, 0.42, 0.44], [0.65, 1.4, -0.4, 0.22, 0.24, 0.24], [0.65, 0.8, -0.55, 0.17, 0.18, 0.18], [0.65, 0.28, -0.62, 0.17, 0.19, 0.17], [0.65, 0.04, -0.54, 0.21, 0.24, 0.21]].map(X),
          { seg: Q.lseg, res: 0.13 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S], X(P.legTip))], color: legSk, ink, cap1: 0.2 });
        loft(gb, [[0.55, 1.95, 1.42, 0.32, 0.36, 0.38], [0.62, 1.3, 1.5, 0.24, 0.26, 0.26], [0.65, 0.9, 1.55, 0.17, 0.18, 0.18], [0.65, 0.28, 1.55, 0.14, 0.16, 0.15], [0.65, 0.04, 1.62, 0.18, 0.21, 0.18]].map(X),
          { seg: Q.lseg, res: 0.12 * Q.res, chain: [B.chain(['ua' + S, 'fa' + S, 'ha' + S], X(P.armTip))], color: legSk, ink, cap1: 0.2 });
        nails(gb, X([0.65, 0, -0.54]), 0.21, 3, B.i('ft' + S), IVORY, ink);
        nails(gb, X([0.65, 0, 1.62]), 0.18, 3, B.i('ha' + S), IVORY, ink);
      });
    },
  };

  // --- Ankylosaure ------------------------------------------------------------
  SPECIES.ankylo = {
    name: 'Ankylosaure', danger: false, len: 7, cull: 500, anim: 'quad', act: ['tailswing', 'graze'], idle: 4, headFrac: 0.6, lookY: 0.6, lookP: 0.25, tailAmp: 0.12,
    P: {
      pelvis: [0, 1.5, -0.5], tail: [[0, 1.45, -1.6], [0, 1.3, -2.6], [0, 1.12, -3.5]], tailTip: [0, 0.95, -4.4],
      chest: [0, 1.45, 1.0], neck: [[0, 1.32, 1.8]], head: [0, 1.18, 2.2], jaw: [0, 1.0, 2.4], headTip: [0, 1.05, 3.05],
      leg: { hip: [0.75, 1.25, -0.5], knee: [0.88, 0.68, -0.3], ankle: [0.88, 0.22, -0.4] }, legTip: [0.88, 0, -0.3],
      arm: { sh: [0.75, 1.15, 1.2], el: [0.92, 0.62, 1.3], wr: [0.92, 0.22, 1.3] }, armTip: [0.92, 0, 1.4],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.045;
      const sk = skin({ back: 0x8a7148, side: 0xa88a58, belly: 0xe2d0a0, dorsal: 0x6a5634, line: -0.2 });
      const body = [[0, 0.95, -4.4, 0.05, 0.05, 0.05], [0, 1.12, -3.5, 0.15, 0.15, 0.15], [0, 1.3, -2.6, 0.3, 0.25, 0.3], [0, 1.45, -1.6, 0.62, 0.42, 0.5], [0, 1.55, -0.5, 1.05, 0.6, 0.65],
        [0, 1.56, 0.55, 1.1, 0.6, 0.65], [0, 1.45, 1.4, 0.8, 0.5, 0.55], [0, 1.3, 1.9, 0.46, 0.38, 0.4], [0, 1.22, 2.15, 0.4, 0.33, 0.33]];
      loft(gb, body, { seg: Q.seg, res: 0.13 * Q.res, ex: 2.4, chain: [B.chain(['pelvis', 'chest', 'n1', 'head'], P.headTip), B.chain(['t1', 't2', 't3'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0x8a7148, side: 0xa88a58, belly: 0xe2d0a0, dorsal: 0x6a5634, line: -0.2 }), MOUTH, true), 0x4a3a2a, 2.85);
      const skull = [[0, 1.27, 1.98, 0.38, 0.3, 0.2], [0, 1.27, 2.35, 0.42, 0.28, 0.18], [0, 1.16, 2.75, 0.3, 0.2, 0.12], [0, 1.08, 3.0, 0.18, 0.13, 0.08]];
      loft(gb, skull, { seg: Q.seg, res: 0.07 * Q.res, ex: 2.5, bone: B.i('head'), color: hs, ink: ink * 0.9 });
      loft(gb, [[0, 1.04, 2.2, 0.32, 0.06, 0.14], [0, 0.99, 2.7, 0.24, 0.05, 0.1], [0, 0.96, 2.96, 0.14, 0.04, 0.06]], { seg: Q.seg, res: 0.07 * Q.res, bone: B.i('jaw'), color: mouthSkin(skin({ back: 0x8a7148, belly: 0xe2d0a0, line: -0.2 }), MOUTH, false), ink: ink * 0.8 });
      // armure : rangées d'ostéodermes
      const oc = grad(0xd8bf86, 0x9a7f50, 1, -0.2, 1);
      const spine = B.chain(['pelvis', 'chest', 'n1'], P.head).concat(B.chain(['t1', 't2', 't3'], P.tailTip));
      const near = (y, z) => { let bb = 0, bd = Infinity; for (const sg of spine) { const mz = (sg.a[2] + sg.c[2]) * 0.5, my = (sg.a[1] + sg.c[1]) * 0.5; const dd = (mz - z) * (mz - z) + (my - y) * (my - y) * 0.2; if (dd < bd) { bd = dd; bb = sg.b; } } return bb; };
      for (let z = -2.9; z <= 1.75; z += 0.42) {
        const n = bodyAt(body, z), bi = near(n[1], z);
        const nr = n[3] > 0.7 ? 4 : n[3] > 0.4 ? 3 : 2;
        for (let r = -nr; r <= nr; r++) {
          const a = PI / 2 + (r / (nr + 0.6)) * 1.35;
          const S = surf(body, z, a, 1, 2.4);
          const kk = 1 - Math.abs(r) / (nr + 1) * 0.4;
          gpiece(gb, coneG(6), M(S.p, qDir(S.n), [0.11 * kk, 0.13 * kk, 0.11 * kk]), oc, bi, ink * 0.5);
        }
        if (z > -1.9 && z < 1.4) sym((sx) => { const S = surf(body, z, 0.12, sx, 2.4); gpiece(gb, coneG(6), M(S.p, qDir([S.n[0], 0.15, -0.2]), [0.08, 0.32, 0.08]), oc, bi, ink * 0.5); });
      }
      // massue
      ell(gb, [0, 0.96, -4.35], [0.42, 0.24, 0.36], null, 0xc8ad78, B.i('t3'), ink, 1);
      sym((sx) => ell(gb, [0.3 * sx, 0.96, -4.25], [0.2, 0.18, 0.22], null, 0xc0a270, B.i('t3'), ink, 0));
      sym((sx, S) => {
        const X = mirror(sx);
        cone(gb, X([0.36, 1.32, 2.0]), [0.6 * sx, 0.15, -0.75], 0.28, 0.07, oc, B.i('head'), ink * 0.5);
        cone(gb, X([0.36, 1.18, 2.15]), [0.8 * sx, -0.3, -0.4], 0.2, 0.06, oc, B.i('head'), ink * 0.5);
        eyeOn(gb, skull, 2.42, 0.3, 0.065, sx, { iris: 0x8a5a1e, pupil: 'round', lid: 0x7a6038, lidTilt: 0.3, cover: 0.4, bone: B.i('head'), ink: ink * 0.4 }, 0.35, 2.5);
        const legSk = skin({ back: 0x7f6842, side: 0x957a4e, belly: 0xcab890, line: -0.8 });
        loft(gb, [[0.72, 1.45, -0.6, 0.32, 0.36, 0.38], [0.84, 0.9, -0.4, 0.27, 0.3, 0.3], [0.88, 0.62, -0.32, 0.2, 0.22, 0.22], [0.88, 0.2, -0.4, 0.16, 0.18, 0.17], [0.88, 0.04, -0.32, 0.2, 0.22, 0.2]].map(X),
          { seg: Q.lseg, res: 0.1 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S], X(P.legTip))], color: legSk, ink, cap1: 0.2 });
        loft(gb, [[0.7, 1.3, 1.15, 0.28, 0.3, 0.32], [0.85, 0.85, 1.25, 0.22, 0.24, 0.24], [0.92, 0.6, 1.3, 0.17, 0.18, 0.18], [0.92, 0.2, 1.3, 0.14, 0.16, 0.15], [0.92, 0.04, 1.4, 0.18, 0.2, 0.18]].map(X),
          { seg: Q.lseg, res: 0.1 * Q.res, chain: [B.chain(['ua' + S, 'fa' + S, 'ha' + S], X(P.armTip))], color: legSk, ink, cap1: 0.2 });
        nails(gb, X([0.88, 0, -0.32]), 0.2, 3, B.i('ft' + S), IVORY, ink);
        nails(gb, X([0.92, 0, 1.4]), 0.18, 3, B.i('ha' + S), IVORY, ink);
      });
    },
  };

  // --- Parasaurolophus --------------------------------------------------------
  SPECIES.para = {
    name: 'Parasaurolophus', danger: false, len: 9.5, cull: 600, anim: 'biped', act: ['honk', 'graze', 'drink'], idle: 6, roar: 'parasaurolophus', headFrac: 0.45, lookY: 0.9,
    P: {
      pelvis: [0, 2.9, 0], tail: [[0, 2.86, -0.8], [0, 2.7, -2.2], [0, 2.45, -3.5], [0, 2.2, -4.6]], tailTip: [0, 2.0, -5.7],
      chest: [0, 3.15, 1.3], neck: [[0, 3.5, 2.0], [0, 4.0, 2.4]], head: [0, 4.35, 2.62], jaw: [0, 4.22, 2.75], headTip: [0, 4.15, 3.6],
      leg: { hip: [0.55, 2.62, -0.1], knee: [0.62, 1.55, 0.45], ankle: [0.6, 0.6, -0.25], ball: [0.6, 0.15, 0.22] }, legTip: [0.6, 0.05, 0.65],
      arm: { sh: [0.45, 2.92, 1.55], el: [0.55, 2.22, 1.72] }, armTip: [0.55, 1.68, 1.92],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.05;
      const sk = skin({ back: 0x7fae44, side: 0xa8c95a, belly: 0xf0e4b0, dorsal: 0x4f7a2e, stripe: 0x557f30, sf: 1.1, sw: 0.22, s0: -0.1, z0: -5, z1: 1.6, line: -0.35 });
      const body = [[0, 2.0, -5.7, 0.04, 0.04, 0.04], [0, 2.2, -4.6, 0.14, 0.19, 0.21], [0, 2.45, -3.5, 0.27, 0.34, 0.38], [0, 2.7, -2.2, 0.44, 0.52, 0.6], [0, 2.94, -0.8, 0.64, 0.66, 0.82],
        [0, 3.05, 0.4, 0.74, 0.7, 0.9], [0, 3.15, 1.3, 0.6, 0.6, 0.74], [0, 3.46, 1.96, 0.38, 0.4, 0.45], [0, 3.96, 2.36, 0.27, 0.28, 0.3], [0, 4.32, 2.6, 0.24, 0.24, 0.24]];
      loft(gb, body, { seg: Q.seg, res: 0.15 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0x7fae44, side: 0xa8c95a, belly: 0xf0e4b0, dorsal: 0x4f7a2e, line: -0.25 }), MOUTH, true), 0xd8a050, 3.35);
      const skull = [[0, 4.42, 2.45, 0.2, 0.22, 0.15], [0, 4.45, 2.75, 0.22, 0.22, 0.13], [0, 4.33, 3.1, 0.17, 0.16, 0.1], [0, 4.22, 3.4, 0.15, 0.11, 0.07], [0, 4.17, 3.56, 0.16, 0.08, 0.06]];
      loft(gb, skull, { seg: Q.seg, res: 0.07 * Q.res, bone: B.i('head'), color: hs, ink: ink * 0.8 });
      loft(gb, [[0, 4.24, 2.6, 0.18, 0.05, 0.13], [0, 4.17, 3.1, 0.14, 0.04, 0.08], [0, 4.12, 3.5, 0.13, 0.04, 0.05]], { seg: Q.seg, res: 0.07 * Q.res, bone: B.i('jaw'), color: tipDark(mouthSkin(skin({ back: 0x7fae44, belly: 0xf0e4b0, line: -0.2 }), MOUTH, false), 0xd8a050, 3.3), ink: ink * 0.8 });
      // crête tubulaire
      const cc0 = new THREE.Color(0xd8452a), cc1 = new THREE.Color(0xffc23a);
      loft(gb, [[0, 4.5, 2.95, 0.07, 0.09, 0.07], [0, 4.62, 2.68, 0.08, 0.1, 0.08], [0, 4.88, 2.3, 0.085, 0.1, 0.085], [0, 5.1, 1.85, 0.08, 0.1, 0.08], [0, 5.2, 1.48, 0.065, 0.075, 0.065], [0, 5.2, 1.32, 0.04, 0.04, 0.04]],
        { seg: 10, res: 0.07, bone: B.i('head'), color: (u, a, x, y, z, o) => { o.copy(cc0).lerp(cc1, sstep(0.3, 0.9, Math.sin(a)) * 0.8 * sstep(0.1, 0.3, u)); }, ink: ink * 0.8 });
      const legSk = skin({ back: 0x76a23e, side: 0x96bc50, belly: 0xdcd4a0, dorsal: 0x557f30, line: -0.6 });
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.52, 3.05, -0.25, 0.34, 0.42, 0.46], [0.58, 2.4, 0.05, 0.36, 0.48, 0.46], [0.62, 1.58, 0.42, 0.2, 0.22, 0.22], [0.61, 1.05, 0.08, 0.16, 0.16, 0.2], [0.6, 0.62, -0.24, 0.12, 0.12, 0.12], [0.6, 0.2, 0.18, 0.12, 0.12, 0.1]].map(X),
          { seg: Q.lseg, res: 0.13 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S, 'to' + S], X(P.legTip))], color: legSk, ink });
        theroFoot(gb, X([0.6, 0.17, 0.2]), 0.42, 0.09, B.i('to' + S), sx, 0x6a9238, 0x7a6a50, ink, { spread: 0.3 });
        loft(gb, [[0.42, 3.0, 1.5, 0.12, 0.12, 0.12], [0.5, 2.6, 1.62, 0.1, 0.1, 0.1], [0.55, 2.22, 1.72, 0.08, 0.08, 0.08], [0.55, 1.9, 1.84, 0.07, 0.07, 0.07], [0.55, 1.68, 1.92, 0.07, 0.07, 0.07]].map(X),
          { seg: 8, res: 0.1, chain: [B.chain(['ua' + S, 'fa' + S], X(P.armTip))], color: legSk, ink: ink * 0.7 });
        eyeOn(gb, skull, 2.8, 0.36, 0.07, sx, { iris: 0x7a4a1e, pupil: 'round', lid: 0x5f8a34, lidTilt: 0.2, cover: 0.36, bone: B.i('head'), ink: ink * 0.4 }, 0.35);
        ell(gb, X([0.1, 4.3, 3.4]), [0.035, 0.022, 0.05], null, 0x3a3020, B.i('head'), 0, 0);
      });
    },
  };

  // --- Vélociraptor (taille « film », plumes) --------------------------------
  function raptorBuild(gb, B, Q, P, C, ink, feathers) {
    const sk = skin({ back: C.back, side: C.side, belly: C.belly, dorsal: C.dorsal, stripe: C.stripe, sf: 4.2 / (P.k || 1), sw: 0.3, s0: 0.0, z0: -2.4 * (P.k || 1), z1: 0.7 * (P.k || 1), line: -0.35 });
    const k = P.k || 1, S = (v) => v * k;
    const body = [[0, 0.98, -2.4, 0.02, 0.02, 0.02], [0, 1.0, -1.8, 0.05, 0.05, 0.05], [0, 1.02, -1.3, 0.08, 0.08, 0.085], [0, 1.02, -0.8, 0.12, 0.12, 0.13], [0, 1.01, -0.3, 0.17, 0.17, 0.2],
      [0, 1.03, 0.1, 0.2, 0.2, 0.25], [0, 1.1, 0.45, 0.18, 0.18, 0.22], [0, 1.25, 0.75, 0.12, 0.12, 0.14], [0, 1.45, 0.9, 0.09, 0.09, 0.1], [0, 1.6, 0.98, 0.085, 0.085, 0.085]].map((n) => n.map(S));
    loft(gb, body, { seg: Q.seg, res: 0.05 * k * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4'], P.tailTip)], color: sk, ink, cap1: false });
    const hs = mouthSkin(skin({ back: C.back, side: C.side, belly: C.belly, dorsal: C.dorsal, line: -0.25 }), MOUTH, true);
    const skull = [[0, 1.66, 0.9, 0.08, 0.095, 0.06], [0, 1.68, 1.04, 0.09, 0.095, 0.06], [0, 1.63, 1.22, 0.07, 0.07, 0.045], [0, 1.58, 1.37, 0.05, 0.05, 0.035], [0, 1.56, 1.45, 0.035, 0.035, 0.025]].map((n) => n.map(S));
    loft(gb, skull, { seg: Q.seg, res: 0.03 * k * Q.res, ex: 2.3, bone: B.i('head'), color: hs, ink: ink * 0.8 });
    loft(gb, [[0, 1.57, 0.96, 0.075, 0.03, 0.065], [0, 1.54, 1.2, 0.06, 0.02, 0.045], [0, 1.52, 1.42, 0.035, 0.015, 0.02]].map((n) => n.map(S)), { seg: Q.seg, res: 0.03 * k * Q.res, bone: B.i('jaw'), color: mouthSkin(skin({ back: C.back, belly: C.belly, line: -0.2 }), MOUTH, false), ink: ink * 0.8 });
    const legSk = skin({ back: C.back, side: C.side, belly: C.belly, dorsal: C.dorsal, line: -0.6 });
    const F = feathers ? new THREE.Color(C.feather) : null, F2 = feathers ? new THREE.Color(C.feather2) : null;
    const featherCol = (lx, ly, lz, x, y, z, out) => out.copy(F).lerp(F2, sstep(-0.2, 0.9, ly));
    sym((sx, Sd) => {
      const X = (p) => mirror(sx)(p.map(S));
      loft(gb, [[0.17, 1.06, -0.12, 0.13, 0.15, 0.17], [0.2, 0.85, 0.02, 0.13, 0.16, 0.16], [0.24, 0.57, 0.17, 0.07, 0.07, 0.07], [0.235, 0.4, 0.04, 0.055, 0.055, 0.06], [0.23, 0.22, -0.1, 0.04, 0.04, 0.04], [0.23, 0.08, 0.06, 0.04, 0.04, 0.035]].map(X),
        { seg: Q.lseg, res: 0.04 * k * Q.res, chain: [B.chain(['th' + Sd, 'sh' + Sd, 'ft' + Sd, 'to' + Sd], X(P.legTip.map((v) => v / k)))], color: legSk, ink });
      theroFoot(gb, X([0.23, 0.06, 0.07]), S(0.2), S(0.03), B.i('to' + Sd), sx, C.toe, CLAW, ink, { sickle: P.sickle ? S(0.12) : 0 });
      loft(gb, [[0.14, 1.12, 0.55, 0.045, 0.045, 0.045], [0.2, 1.0, 0.63, 0.035, 0.035, 0.035], [0.24, 0.92, 0.68, 0.03, 0.03, 0.03], [0.23, 0.88, 0.82, 0.025, 0.025, 0.025], [0.22, 0.86, 0.9, 0.02, 0.02, 0.02]].map(X),
        { seg: 7, res: 0.04 * k, chain: [B.chain(['ua' + Sd, 'fa' + Sd], X(P.armTip.map((v) => v / k)))], color: legSk, ink: ink * 0.7 });
      for (let c = -1; c <= 1; c++) cone(gb, X([0.22 + c * 0.012, 0.86, 0.9]), [0, -0.6, 0.8], S(0.06), S(0.01), IVORY, B.i('fa' + Sd), 0, 4);
      if (feathers) {
        for (let f = 0; f < 4; f++) gpiece(gb, sphG(0), M(X([0.245, 0.86 - f * 0.01, 0.84 - f * 0.065]), [-0.7, 0, 0], [S(0.008), S(0.1 - f * 0.012), S(0.03)]), featherCol, B.i('fa' + Sd), ink * 0.3);
      }
      eyeOn(gb, skull, S(1.07), 0.45, S(0.03), sx, { iris: C.iris, pupil: 'slit', lid: C.dorsal, lidTilt: 0.55, cover: 0.42, bone: B.i('head'), ink: ink * 0.4 }, 0.45, 2.3);
      teethRow(gb, X([0.075, 1.6, 1.0]), X([0.033, 1.555, 1.42]), 6, S(0.025), S(0.008), false, B.i('head'));
    });
    if (feathers) {
      for (let f = 0; f < 5; f++) cone(gb, [0, S(1.72 - f * 0.02), S(0.98 - f * 0.05)], [0, 0.6, -0.8], S(0.08 - f * 0.008), S(0.018), featherCol, B.i('head'), ink * 0.4, 4);
      for (let f = 0; f < 7; f++) { const z = -1.7 - f * 0.11, a = (f % 2 ? 1 : -1) * 0.35; gpiece(gb, sphG(0), M([0, S(1.0), S(z)], [0, a, 0], [S(0.08), S(0.012), S(0.14)]), featherCol, B.i('t4'), ink * 0.5); }
      for (let f = 0; f < 6; f++) cone(gb, [0, S(1.18 - f * 0.025), S(0.42 - f * 0.18)], [0, 0.9, -0.35], S(0.07), S(0.02), featherCol, f < 2 ? B.i('chest') : B.i('pelvis'), ink * 0.4, 4);
    }
  }
  const raptorP = (k) => {
    const S = (p) => p.map((v) => v * k);
    return {
      k, pelvis: S([0, 1.0, 0]), tail: [S([0, 1.0, -0.3]), S([0, 1.02, -0.8]), S([0, 1.02, -1.3]), S([0, 1.0, -1.8])], tailTip: S([0, 0.98, -2.4]),
      chest: S([0, 1.1, 0.45]), neck: [S([0, 1.25, 0.75]), S([0, 1.45, 0.9])], head: S([0, 1.6, 0.98]), jaw: S([0, 1.55, 1.04]), headTip: S([0, 1.56, 1.45]),
      leg: { hip: S([0.2, 0.95, -0.05]), knee: S([0.24, 0.56, 0.17]), ankle: S([0.23, 0.22, -0.1]), ball: S([0.23, 0.07, 0.07]) }, legTip: S([0.23, 0.03, 0.28]),
      arm: { sh: S([0.16, 1.12, 0.58]), el: S([0.24, 0.92, 0.68]) }, armTip: S([0.22, 0.86, 0.92]),
    };
  };
  SPECIES.raptor = {
    name: 'Vélociraptor', danger: true, len: 3.4, cull: 320, anim: 'biped', act: 'hop', idle: 1.6, lookK: 7, lookY: 1.2, lookP: 0.5, tailAmp: 0.04, tailSpd: 2.4, breath: 3, roar: 'raptor',
    P: Object.assign(raptorP(1), { sickle: true }),
    build(gb, B, Q) { raptorBuild(gb, B, Q, this.P, { back: 0xb4643a, side: 0xcc8a52, belly: 0xf2dcb8, dorsal: 0x6a3420, stripe: 0x4a2618, toe: 0x9a5530, iris: 0xffd23a, feather: 0x8a3e22, feather2: 0x2a9ab0 }, 0.025, true); },
  };
  SPECIES.compy = {
    name: 'Compsognathus', danger: false, len: 1.3, cull: 160, anim: 'biped', act: 'hop', idle: 0.8, lookK: 9, lookY: 1.3, lookP: 0.6, tailAmp: 0.08, tailSpd: 4, breath: 5,
    P: raptorP(0.4),
    build(gb, B, Q) { raptorBuild(gb, B, { seg: Math.min(Q.seg, 10), lseg: 7, res: Q.res * 1.5 }, this.P, { back: 0x6faa38, side: 0x9ccc4e, belly: 0xf4ecb8, dorsal: 0x3f7426, stripe: 0x2f5a1e, toe: 0x5a8a30, iris: 0xff9a2a }, 0.012, false); },
  };

  // --- Spinosaure -------------------------------------------------------------
  SPECIES.spino = {
    name: 'Spinosaure', danger: true, len: 14, cull: 700, anim: 'biped', act: ['fish', 'fish', 'roar'], idle: 4, roar: 'spinosaurus', headFrac: 0.45, lookY: 0.9,
    P: {
      pelvis: [0, 2.7, -0.5], tail: [[0, 2.65, -1.4], [0, 2.4, -3.0], [0, 2.1, -4.5], [0, 1.8, -5.8], [0, 1.55, -7.0]], tailTip: [0, 1.35, -8.3],
      chest: [0, 2.75, 1.2], neck: [[0, 2.95, 2.3], [0, 3.1, 3.05]], head: [0, 3.18, 3.5], jaw: [0, 3.05, 3.65], headTip: [0, 3.03, 5.3],
      leg: { hip: [0.55, 2.42, -0.6], knee: [0.62, 1.45, -0.05], ankle: [0.6, 0.6, -0.55], ball: [0.6, 0.15, -0.1] }, legTip: [0.6, 0.04, 0.45],
      arm: { sh: [0.5, 2.5, 1.5], el: [0.65, 1.9, 1.85] }, armTip: [0.62, 1.55, 2.3],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.06;
      const sk = skin({ back: 0x5a7584, side: 0x7d98a2, belly: 0xece2c8, dorsal: 0x3a5464, stripe: 0x3d5866, sf: 0.8, sw: 0.25, s0: 0.1, z0: -8, z1: 2.5, line: -0.4 });
      const body = [[0, 1.35, -8.3, 0.03, 0.05, 0.05], [0, 1.55, -7.0, 0.1, 0.25, 0.25], [0, 1.8, -5.8, 0.18, 0.38, 0.38], [0, 2.1, -4.5, 0.27, 0.45, 0.45], [0, 2.4, -3.0, 0.4, 0.5, 0.55],
        [0, 2.65, -1.4, 0.58, 0.6, 0.7], [0, 2.75, 0.0, 0.72, 0.7, 0.85], [0, 2.75, 1.2, 0.68, 0.65, 0.8], [0, 2.86, 2.1, 0.45, 0.45, 0.5], [0, 3.02, 2.9, 0.3, 0.3, 0.33], [0, 3.16, 3.42, 0.24, 0.26, 0.24]];
      const chains = [B.chain(['pelvis', 'chest', 'n1', 'n2', 'head'], P.headTip), B.chain(['t1', 't2', 't3', 't4', 't5'], P.tailTip)];
      loft(gb, body, { seg: Q.seg, res: 0.17 * Q.res, chain: chains, color: sk, ink, cap1: false });
      // voile dorsale
      const s0 = new THREE.Color(0x5a7584), s1 = new THREE.Color(0xe8763a), s2 = new THREE.Color(0xc23a2a), sb = new THREE.Color(0x8a2a22);
      const sailN = [];
      for (let z = 2.0; z >= -3.6; z -= 0.4) {
        const n = bodyAt(body, z), top = n[1] + n[4];
        const h = 2.3 * Math.pow(Math.sin(clamp((z + 3.6) / 5.6, 0, 1) * PI), 0.8) + 0.05;
        sailN.unshift([0, top - 0.25 + h * 0.5, z, 0.06, h * 0.5 + 0.25, h * 0.5 + 0.25]);
      }
      loft(gb, sailN, { seg: 10, res: 0.12 * Q.res, chain: chains, ink: ink * 0.8, color: (u, a, x, y, z, o) => {
        const n = bodyAt(body, z), t = clamp((y - n[1] - n[4]) / 2.3, 0, 1);
        o.copy(s0).lerp(s1, sstep(0.0, 0.3, t)).lerp(s2, sstep(0.5, 0.85, t));
        const band = Math.abs(((z * 2.2) % 1 + 1) % 1 - 0.5);
        if (band < 0.08 && t > 0.1) o.lerp(sb, 0.6);
      } });
      const hs = mouthSkin(skin({ back: 0x5a7584, side: 0x7d98a2, belly: 0xece2c8, dorsal: 0x3a5464, line: -0.25 }), MOUTH, true);
      const skull = [[0, 3.3, 3.22, 0.22, 0.25, 0.15], [0, 3.32, 3.58, 0.24, 0.23, 0.13], [0, 3.2, 4.0, 0.15, 0.15, 0.1], [0, 3.11, 4.5, 0.11, 0.1, 0.08], [0, 3.06, 5.0, 0.1, 0.09, 0.07], [0, 3.04, 5.25, 0.12, 0.09, 0.06]];
      loft(gb, skull, { seg: Q.seg, res: 0.09 * Q.res, ex: 2.2, bone: B.i('head'), color: hs, ink: ink * 0.8 });
      loft(gb, [[0, 3.08, 3.42, 0.21, 0.05, 0.15], [0, 3.03, 4.0, 0.13, 0.04, 0.09], [0, 2.99, 4.6, 0.1, 0.04, 0.07], [0, 2.97, 5.2, 0.1, 0.04, 0.06]], { seg: Q.seg, res: 0.09 * Q.res, bone: B.i('jaw'), color: mouthSkin(skin({ back: 0x5a7584, belly: 0xece2c8, line: -0.2 }), MOUTH, false), ink: ink * 0.8 });
      ell(gb, [0, 3.56, 3.62], [0.06, 0.08, 0.2], null, 0xc23a2a, B.i('head'), ink * 0.5, 0);
      const legSk = skin({ back: 0x55707e, side: 0x6f8a96, belly: 0xd6ccb4, dorsal: 0x3a5464, line: -0.6 });
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.52, 2.85, -0.75, 0.38, 0.45, 0.5], [0.58, 2.2, -0.4, 0.38, 0.5, 0.48], [0.62, 1.48, -0.06, 0.2, 0.22, 0.22], [0.61, 1.0, -0.3, 0.16, 0.16, 0.18], [0.6, 0.62, -0.54, 0.12, 0.12, 0.13], [0.6, 0.2, -0.12, 0.12, 0.12, 0.1]].map(X),
          { seg: Q.lseg, res: 0.14 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S, 'to' + S], X(P.legTip))], color: legSk, ink });
        theroFoot(gb, X([0.6, 0.15, -0.1]), 0.55, 0.1, B.i('to' + S), sx, 0x4f6a78, CLAW, ink);
        loft(gb, [[0.45, 2.55, 1.45, 0.16, 0.16, 0.16], [0.56, 2.22, 1.65, 0.14, 0.14, 0.14], [0.65, 1.9, 1.85, 0.11, 0.11, 0.11], [0.63, 1.7, 2.1, 0.09, 0.09, 0.09], [0.62, 1.58, 2.28, 0.08, 0.08, 0.08]].map(X),
          { seg: 8, res: 0.1, chain: [B.chain(['ua' + S, 'fa' + S], X(P.armTip))], color: legSk, ink: ink * 0.7 });
        for (let c = -1; c <= 1; c++) cone(gb, X([0.62 + c * 0.04, 1.56, 2.3]), [0, -0.6, 0.8], 0.22, 0.035, IVORY, B.i('fa' + S), ink * 0.4, 5);
        eyeOn(gb, skull, 3.56, 0.5, 0.075, sx, { iris: 0xf08a1a, pupil: 'slit', lid: 0x46606e, lidTilt: 0.5, cover: 0.42, bone: B.i('head'), ink: ink * 0.4 }, 0.4, 2.2);
        teethRow(gb, X([0.2, 3.2, 3.6]), X([0.1, 2.97, 5.2]), 9, 0.08, 0.022, false, B.i('head'));
        ell(gb, X([0.06, 3.18, 4.55]), [0.025, 0.02, 0.06], null, 0x26323a, B.i('head'), 0, 0);
      });
    },
  };

  // --- Pachycéphalosaure ------------------------------------------------------
  SPECIES.pachy = {
    name: 'Pachycéphalosaure', danger: false, len: 4.5, cull: 380, anim: 'biped', act: 'headbutt', idle: 3.5, roar: 'pachycephalosaurus', headFrac: 0.6, lookY: 1.0, tailAmp: 0.06,
    P: {
      pelvis: [0, 1.35, 0], tail: [[0, 1.33, -0.4], [0, 1.25, -1.0], [0, 1.15, -1.6]], tailTip: [0, 1.05, -2.35],
      chest: [0, 1.45, 0.6], neck: [[0, 1.65, 0.95]], head: [0, 1.88, 1.12], jaw: [0, 1.76, 1.22], headTip: [0, 1.78, 1.58],
      leg: { hip: [0.28, 1.25, -0.05], knee: [0.32, 0.72, 0.25], ankle: [0.3, 0.3, -0.12], ball: [0.3, 0.07, 0.12] }, legTip: [0.3, 0.03, 0.33],
      arm: { sh: [0.22, 1.42, 0.75], el: [0.28, 1.25, 0.85] }, armTip: [0.27, 1.22, 1.02],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.03;
      const sk = skin({ back: 0x9c7c4c, side: 0xbc9c62, belly: 0xf0e0b4, dorsal: 0x6e5432, spot: 0x6e5432, spf: 4, sps: 0.4, line: -0.35 });
      const body = [[0, 1.05, -2.35, 0.03, 0.03, 0.03], [0, 1.15, -1.6, 0.1, 0.11, 0.12], [0, 1.25, -1.0, 0.18, 0.2, 0.22], [0, 1.33, -0.4, 0.27, 0.28, 0.33], [0, 1.4, 0.15, 0.33, 0.32, 0.4], [0, 1.47, 0.6, 0.3, 0.3, 0.36], [0, 1.62, 0.92, 0.18, 0.18, 0.2], [0, 1.82, 1.1, 0.15, 0.15, 0.15]];
      loft(gb, body, { seg: Q.seg, res: 0.07 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'head'], P.headTip), B.chain(['t1', 't2', 't3'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0x9c7c4c, side: 0xbc9c62, belly: 0xf0e0b4, dorsal: 0x6e5432, line: -0.25 }), MOUTH, true), 0x5a4a38, 1.47);
      const skull = [[0, 1.9, 0.98, 0.16, 0.2, 0.13], [0, 1.92, 1.18, 0.17, 0.2, 0.12], [0, 1.85, 1.38, 0.12, 0.13, 0.08], [0, 1.79, 1.53, 0.07, 0.07, 0.05]];
      loft(gb, skull, { seg: Q.seg, res: 0.04 * Q.res, bone: B.i('head'), color: hs, ink });
      loft(gb, [[0, 1.8, 1.05, 0.14, 0.04, 0.1], [0, 1.76, 1.35, 0.09, 0.03, 0.06], [0, 1.74, 1.5, 0.05, 0.02, 0.03]], { seg: Q.seg, res: 0.04 * Q.res, bone: B.i('jaw'), color: mouthSkin(skin({ back: 0x9c7c4c, belly: 0xf0e0b4, line: -0.2 }), MOUTH, false), ink });
      const d0 = new THREE.Color(0xe8a43a), d1 = new THREE.Color(0xc0502a), d2 = new THREE.Color(0xfff0b0);
      gpiece(gb, sphG(2), M([0, 2.02, 1.12], [0.4, 0, 0], [0.2, 0.17, 0.22]), (lx, ly, lz, x, y, z, o) => { o.copy(d0).lerp(d1, sstep(0.55, 0.75, vnoise3(lx * 3, ly * 3, lz * 3) * 0.5 + 0.5)).lerp(d2, sstep(0.8, 0.98, ly) * 0.7); }, B.i('head'), ink);
      for (let k = 0; k < 9; k++) {
        const a = -1.5 + (k / 8) * 3.0;
        cone(gb, [Math.sin(a) * 0.19, 1.94, 1.1 - Math.cos(a) * 0.18], [Math.sin(a), 0.3, -Math.cos(a)], 0.08, 0.028, IVORY, B.i('head'), ink * 0.5, 4);
      }
      for (let k = 0; k < 3; k++) sym((sx) => cone(gb, [0.05 * sx, 1.86 - k * 0.02, 1.32 + k * 0.08], [0.3 * sx, 1, 0.3], 0.045, 0.018, IVORY, B.i('head'), 0, 4));
      const legSk = skin({ back: 0x947446, side: 0xb0905a, belly: 0xdccca0, line: -0.6 });
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.27, 1.4, -0.12, 0.18, 0.22, 0.24], [0.3, 1.05, 0.05, 0.19, 0.24, 0.23], [0.32, 0.73, 0.24, 0.1, 0.11, 0.11], [0.31, 0.5, 0.06, 0.08, 0.08, 0.09], [0.3, 0.3, -0.11, 0.06, 0.06, 0.06], [0.3, 0.09, 0.1, 0.06, 0.06, 0.05]].map(X),
          { seg: Q.lseg, res: 0.06 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S, 'to' + S], X(P.legTip))], color: legSk, ink });
        theroFoot(gb, X([0.3, 0.07, 0.12]), 0.2, 0.045, B.i('to' + S), sx, 0x8a6a40, CLAW, ink);
        loft(gb, [[0.2, 1.45, 0.72, 0.06, 0.06, 0.06], [0.28, 1.25, 0.85, 0.045, 0.045, 0.045], [0.27, 1.22, 1.0, 0.035, 0.035, 0.035]].map(X), { seg: 7, res: 0.05, chain: [B.chain(['ua' + S, 'fa' + S], X(P.armTip))], color: legSk, ink: ink * 0.7 });
        eyeOn(gb, skull, 1.2, 0.42, 0.05, sx, { iris: 0x5a8a2a, pupil: 'round', lid: 0x7a5e38, lidTilt: 0.35, cover: 0.4, bone: B.i('head'), ink: ink * 0.5 }, 0.4);
      });
    },
  };

  // --- Gallimimus -------------------------------------------------------------
  SPECIES.galli = {
    name: 'Gallimimus', danger: false, len: 6, cull: 450, anim: 'biped', act: 'graze', idle: 3, headFrac: 0.4, lookK: 4, lookY: 1.0, tailAmp: 0.05,
    P: {
      pelvis: [0, 1.9, 0], tail: [[0, 1.88, -0.4], [0, 1.8, -1.2], [0, 1.68, -2.0]], tailTip: [0, 1.55, -2.95],
      chest: [0, 2.0, 0.6], neck: [[0, 2.15, 0.9], [0, 2.6, 1.2], [0, 3.05, 1.35]], head: [0, 3.25, 1.43], jaw: [0, 3.19, 1.52], headTip: [0, 3.18, 1.95],
      leg: { hip: [0.25, 1.8, -0.05], knee: [0.28, 1.15, 0.35], ankle: [0.27, 0.55, -0.15], ball: [0.27, 0.08, 0.12] }, legTip: [0.27, 0.03, 0.38],
      arm: { sh: [0.2, 1.85, 0.75], el: [0.27, 1.55, 0.85] }, armTip: [0.26, 1.42, 1.05],
    },
    build(gb, B, Q) {
      const P = this.P, ink = 0.03;
      const sk = skin({ back: 0xcf9a52, side: 0xe2b874, belly: 0xf6ead0, dorsal: 0x8a5a2e, stripe: 0x9a6232, sf: 2.4, sw: 0.18, s0: 0.3, z0: -3, z1: 0.8, line: -0.3 });
      const body = [[0, 1.55, -2.95, 0.02, 0.02, 0.02], [0, 1.68, -2.0, 0.07, 0.07, 0.08], [0, 1.8, -1.2, 0.13, 0.14, 0.16], [0, 1.88, -0.4, 0.24, 0.25, 0.3], [0, 1.95, 0.2, 0.3, 0.3, 0.38], [0, 2.02, 0.65, 0.25, 0.25, 0.3],
        [0, 2.2, 0.92, 0.13, 0.13, 0.15], [0, 2.6, 1.2, 0.09, 0.09, 0.1], [0, 3.05, 1.35, 0.075, 0.075, 0.08], [0, 3.25, 1.43, 0.07, 0.07, 0.07]];
      loft(gb, body, { seg: Q.seg, res: 0.07 * Q.res, chain: [B.chain(['pelvis', 'chest', 'n1', 'n2', 'n3', 'head'], P.headTip), B.chain(['t1', 't2', 't3'], P.tailTip)], color: sk, ink, cap1: false });
      const hs = tipDark(mouthSkin(skin({ back: 0xcf9a52, side: 0xe2b874, belly: 0xf6ead0, dorsal: 0x8a5a2e, line: -0.25 }), MOUTH, true), 0x6a5a48, 1.65);
      const skull = [[0, 3.32, 1.36, 0.08, 0.09, 0.06], [0, 3.33, 1.5, 0.085, 0.085, 0.05], [0, 3.27, 1.66, 0.05, 0.05, 0.032], [0, 3.21, 1.86, 0.03, 0.028, 0.02], [0, 3.18, 1.95, 0.015, 0.014, 0.01]];
      loft(gb, skull, { seg: Q.seg, res: 0.03 * Q.res, bone: B.i('head'), color: hs, ink: ink * 0.8 });
      loft(gb, [[0, 3.22, 1.45, 0.07, 0.025, 0.05], [0, 3.19, 1.68, 0.042, 0.02, 0.03], [0, 3.16, 1.9, 0.018, 0.01, 0.012]], { seg: Q.seg, res: 0.03 * Q.res, bone: B.i('jaw'), color: tipDark(mouthSkin(skin({ back: 0xcf9a52, belly: 0xf6ead0, line: -0.2 }), MOUTH, false), 0x6a5a48, 1.62), ink: ink * 0.8 });
      const legSk = skin({ back: 0xc08c48, side: 0xd4a866, belly: 0xe8dcc0, line: -0.6 });
      const F = new THREE.Color(0x8a5a2e), F2 = new THREE.Color(0xf0d8a8);
      const fc = (lx, ly, lz, x, y, z, o) => o.copy(F).lerp(F2, sstep(-0.5, 0.9, ly));
      sym((sx, S) => {
        const X = mirror(sx);
        loft(gb, [[0.23, 1.95, -0.15, 0.17, 0.21, 0.23], [0.26, 1.5, 0.12, 0.17, 0.22, 0.21], [0.28, 1.16, 0.33, 0.08, 0.09, 0.09], [0.275, 0.85, 0.1, 0.06, 0.06, 0.07], [0.27, 0.55, -0.14, 0.045, 0.045, 0.045], [0.27, 0.1, 0.1, 0.04, 0.04, 0.035]].map(X),
          { seg: Q.lseg, res: 0.06 * Q.res, chain: [B.chain(['th' + S, 'sh' + S, 'ft' + S, 'to' + S], X(P.legTip))], color: legSk, ink });
        theroFoot(gb, X([0.27, 0.07, 0.12]), 0.26, 0.04, B.i('to' + S), sx, 0xa8783e, CLAW, ink);
        loft(gb, [[0.18, 1.88, 0.72, 0.05, 0.05, 0.05], [0.24, 1.7, 0.8, 0.04, 0.04, 0.04], [0.27, 1.55, 0.85, 0.035, 0.035, 0.035], [0.265, 1.47, 0.97, 0.03, 0.03, 0.03], [0.26, 1.43, 1.04, 0.025, 0.025, 0.025]].map(X),
          { seg: 7, res: 0.05, chain: [B.chain(['ua' + S, 'fa' + S], X(P.armTip))], color: legSk, ink: ink * 0.7 });
        for (let f = 0; f < 3; f++) gpiece(gb, sphG(0), M(X([0.28, 1.56 - f * 0.01, 0.8 - f * 0.05]), [0.6, 0.1 * sx, 0], [0.012, 0.1, 0.045]), fc, B.i('fa' + S), ink * 0.5);
        eyeOn(gb, skull, 1.46, 0.4, 0.04, sx, { iris: 0x3a7ab0, pupil: 'round', lid: 0x9a6a38, lidTilt: 0.15, cover: 0.34, bone: B.i('head'), ink: ink * 0.5 }, 0.35);
      });
      for (let f = 0; f < 6; f++) { const z = -2.3 - f * 0.11; gpiece(gb, sphG(0), M([0, 1.6, z], [0, (f % 2 ? 1 : -1) * 0.3, 0], [0.07, 0.012, 0.13]), fc, B.i('t3'), ink * 0.5); }
    },
  };

  // --- Ptéranodon (reptile volant) -------------------------------------------
  SPECIES.ptero = {
    name: 'Ptéranodon', danger: false, len: 6.5, cull: 700, anim: 'ptero', roar: 'pteranodon', lookY: 1.2, lookP: 0.5, lookK: 4,
    P: { pelvis: [0, 0, 0], head: [0, 0.38, 0.62] },
    bonesFn() {
      const L = [['pelvis', null, [0, 0, 0]], ['n1', 'pelvis', [0, 0.18, 0.35]], ['head', 'n1', [0, 0.38, 0.6]], ['jaw', 'head', [0, 0.34, 0.68]]];
      for (const S of LR) {
        const sx = S === 'L' ? 1 : -1;
        L.push(['w1' + S, 'pelvis', [0.15 * sx, 0.1, 0.18]], ['w2' + S, 'w1' + S, [1.45 * sx, 0.15, 0.2]], ['th' + S, 'pelvis', [0.1 * sx, -0.02, -0.38]]);
      }
      return L;
    },
    build(gb, B, Q) {
      const ink = 0.022;
      const bs = skin({ back: 0x8a6a5a, side: 0xe8e0d0, belly: 0xf6f0e4, dorsal: 0x5a4438, line: -0.1 });
      const body = [[0, 0, -0.62, 0.035, 0.035, 0.035], [0, 0, -0.36, 0.1, 0.1, 0.12], [0, 0.02, 0.0, 0.16, 0.17, 0.2], [0, 0.08, 0.3, 0.12, 0.13, 0.14], [0, 0.22, 0.5, 0.075, 0.075, 0.075], [0, 0.36, 0.6, 0.065, 0.065, 0.065]];
      loft(gb, body, { seg: Q.seg, res: 0.05 * Q.res, chain: [B.chain(['pelvis', 'n1', 'head'], [0, 0.4, 1.4])], color: bs, ink, cap1: false });
      const hs = skin({ back: 0xeae2d2, side: 0xf2ecdf, belly: 0xf6f0e4, line: -0.2 });
      const beak = new THREE.Color(0xe8a83a);
      const bk = (u, a, x, y, z, o) => { hs(u, a, x, y, z, o); o.lerp(beak, sstep(0.75, 0.95, z)); };
      const skull = [[0, 0.42, 0.52, 0.06, 0.08, 0.05], [0, 0.42, 0.68, 0.065, 0.07, 0.04], [0, 0.38, 0.98, 0.04, 0.04, 0.03], [0, 0.35, 1.32, 0.02, 0.02, 0.015], [0, 0.34, 1.48, 0.008, 0.008, 0.006]];
      loft(gb, skull, { seg: Q.seg, res: 0.04 * Q.res, bone: B.i('head'), color: mouthSkin(bk, MOUTH, true), ink });
      loft(gb, [[0, 0.37, 0.64, 0.05, 0.015, 0.035], [0, 0.35, 1.0, 0.03, 0.01, 0.02], [0, 0.335, 1.43, 0.008, 0.004, 0.004]], { seg: 8, res: 0.04 * Q.res, bone: B.i('jaw'), color: mouthSkin(bk, MOUTH, false), ink });
      const cr0 = new THREE.Color(0xe8a83a), cr1 = new THREE.Color(0xd23a2a);
      loft(gb, [[0, 0.46, 0.62, 0.02, 0.05, 0.05], [0, 0.6, 0.34, 0.02, 0.08, 0.06], [0, 0.72, 0.08, 0.016, 0.05, 0.04], [0, 0.76, -0.04, 0.01, 0.02, 0.02]], { seg: 8, res: 0.04, bone: B.i('head'), color: (u, a, x, y, z, o) => o.copy(cr0).lerp(cr1, sstep(0.2, 0.7, u)), ink });
      const m0 = new THREE.Color(0xb05e34), m1 = new THREE.Color(0x7a3a24), m2 = new THREE.Color(0xe8b080);
      sym((sx, S) => {
        const X = mirror(sx);
        const wn = [[0.12, 0.08, -0.05, 0.5, 0.035, 0.035], [0.75, 0.12, -0.08, 0.56, 0.03, 0.03], [1.45, 0.15, 0.02, 0.44, 0.028, 0.028], [2.2, 0.14, -0.04, 0.32, 0.024, 0.024], [2.9, 0.12, -0.12, 0.17, 0.018, 0.018], [3.25, 0.1, -0.16, 0.03, 0.01, 0.01]].map(X);
        loft(gb, wn, { seg: 10, res: 0.12 * Q.res, side: Z_AXIS, chain: [B.chain(['w1' + S, 'w2' + S], X([3.3, 0.1, -0.16]))], ink, color: (u, a, x, y, z, o) => {
          const top = Math.sin(a) < 0; // nrm = -Y pour l'aile gauche
          const up = sx > 0 ? top : !top;
          o.copy(up ? m0 : m2).lerp(m1, sstep(0.55, 0.95, Math.abs(Math.cos(a))) * 0.6);
        } });
        loft(gb, [[0.1, -0.02, -0.38, 0.03, 0.03, 0.03], [0.12, -0.08, -0.62, 0.02, 0.02, 0.02], [0.12, -0.1, -0.78, 0.015, 0.015, 0.015]].map(X), { seg: 6, res: 0.06, bone: B.i('th' + S), color: 0x8a6a5a, ink: ink * 0.7 });
        eyeOn(gb, skull, 0.66, 0.35, 0.03, sx, { iris: 0xffc23a, pupil: 'round', lid: 0xd8d0c0, lidTilt: 0.4, cover: 0.38, bone: B.i('head'), ink: ink * 0.5 }, 0.4);
      });
    },
  };

  // --- Crocodile (Deinosuchus) -----------------------------------------------
  SPECIES.croc = {
    name: 'Crocodile', danger: true, len: 6.4, cull: 300, anim: 'quad', act: 'snap', idle: 7, tailAmp: 0.12, tailSpd: 0.6, lookY: 0.3, lookP: 0.1, headFrac: 1,
    P: { pelvis: [0, 0.33, -0.6], head: [0, 0.34, 1.45] },
    bonesFn() {
      return [['pelvis', null, [0, 0.33, -0.6]], ['t1', 'pelvis', [0, 0.32, -1.0]], ['t2', 't1', [0, 0.3, -1.7]], ['t3', 't2', [0, 0.28, -2.4]], ['chest', 'pelvis', [0, 0.33, 0.6]], ['head', 'chest', [0, 0.36, 1.45]], ['jaw', 'chest', [0, 0.27, 1.45]]];
    },
    build(gb, B, Q) {
      const ink = 0.03;
      const sk = skin({ back: 0x4e6230, side: 0x6a7c3c, belly: 0xe0d494, dorsal: 0x34441e, spot: 0x2e3c1a, spf: 3, sps: 0.35, line: -0.25 });
      const body = [[0, 0.24, -3.4, 0.03, 0.1, 0.03], [0, 0.27, -2.6, 0.08, 0.2, 0.08], [0, 0.3, -1.8, 0.16, 0.24, 0.12], [0, 0.32, -1.0, 0.3, 0.24, 0.17], [0, 0.33, -0.2, 0.48, 0.25, 0.21], [0, 0.33, 0.6, 0.45, 0.24, 0.2], [0, 0.32, 1.2, 0.32, 0.2, 0.17], [0, 0.31, 1.5, 0.27, 0.17, 0.15]];
      loft(gb, body, { seg: Q.seg, res: 0.1 * Q.res, ex: 2.6, chain: [B.chain(['pelvis', 'chest'], [0, 0.33, 1.5]), B.chain(['t1', 't2', 't3'], [0, 0.24, -3.4])], color: sk, ink, cap1: false });
      // écailles dorsales (double crête)
      const sc = new THREE.Color(0x34441e);
      for (let z = -3.1; z < 1.2; z += 0.22) {
        const n = bodyAt(body, z), bi = z > -0.6 ? (z > 0.6 ? B.i('chest') : B.i('pelvis')) : z > -1.0 ? B.i('pelvis') : z > -1.7 ? B.i('t1') : z > -2.4 ? B.i('t2') : B.i('t3');
        const off = z < -1.6 ? 0.025 : Math.min(0.16, n[3] * 0.35);
        sym((sx) => gpiece(gb, coneG(4), M([off * sx, n[1] + n[4] * 0.92, z], [-0.25, 0, 0], [0.04, 0.08, 0.06]), sc, bi, ink * 0.5));
      }
      const hs = mouthSkin(skin({ back: 0x4e6230, side: 0x6a7c3c, belly: 0xe0d494, dorsal: 0x34441e, spot: 0x2e3c1a, spf: 6, sps: 0.4, line: -0.4 }), MOUTH, true, 0.5);
      const skull = [[0, 0.37, 1.32, 0.27, 0.17, 0.08], [0, 0.37, 1.7, 0.26, 0.12, 0.06], [0, 0.32, 2.2, 0.17, 0.08, 0.05], [0, 0.3, 2.75, 0.12, 0.06, 0.04], [0, 0.3, 3.02, 0.12, 0.06, 0.04]];
      loft(gb, skull, { seg: Q.seg, res: 0.07 * Q.res, ex: 2.4, bone: B.i('head'), color: hs, ink });
      loft(gb, [[0, 0.27, 1.4, 0.26, 0.06, 0.13], [0, 0.25, 2.2, 0.17, 0.05, 0.09], [0, 0.23, 2.85, 0.11, 0.04, 0.06], [0, 0.23, 3.02, 0.1, 0.03, 0.05]], { seg: Q.seg, res: 0.07 * Q.res, ex: 2.4, bone: B.i('jaw'), color: mouthSkin(skin({ back: 0x4e6230, side: 0x6a7c3c, belly: 0xe0d494, line: -0.3 }), MOUTH, false, 0.5), ink });
      sym((sx, S) => {
        const X = mirror(sx);
        ell(gb, X([0.15, 0.48, 1.55]), [0.08, 0.07, 0.1], null, 0x4e6230, B.i('head'), ink * 0.6, 0);
        eye(gb, X([0.15, 0.52, 1.58]), [0.4 * sx, 0.55, 0.6], 0.055, { iris: 0xe8c23a, pupil: 'slit', lid: 0x4e6230, lidTilt: 0.7, cover: 0.45, bone: B.i('head'), ink: ink * 0.5 });
        ell(gb, X([0.05, 0.37, 2.95]), [0.04, 0.035, 0.04], null, 0x34441e, B.i('head'), 0, 0);
        teethRow(gb, X([0.24, 0.3, 1.6]), X([0.11, 0.26, 2.95]), 9, 0.06, 0.016, false, B.i('head'));
        teethRow(gb, X([0.22, 0.28, 1.7]), X([0.1, 0.26, 2.9]), 8, 0.05, 0.015, true, B.i('jaw'));
        // pattes étalées
        for (const [zb, bn, ln] of [[-0.6, 'pelvis', 0.62], [0.7, 'chest', 0.5]]) {
          loft(gb, [[0.32, 0.3, zb, 0.13, 0.12, 0.12], [0.55, 0.2, zb + 0.05, 0.1, 0.09, 0.09], [ln + 0.18, 0.09, zb + 0.1, 0.07, 0.07, 0.07], [ln + 0.25, 0.04, zb + 0.22, 0.08, 0.04, 0.04]].map(X), { seg: 8, res: 0.08, bone: B.i(bn), color: sk, ink: ink * 0.8 });
          for (let c = -1; c <= 1; c++) cone(gb, X([ln + 0.25 + c * 0.04, 0.03, zb + 0.28]), [c * 0.4 * sx, -0.1, 1], 0.12, 0.02, CLAW, B.i(bn), 0, 4);
        }
      });
    },
  };


  // ---------------------------------------------------------------------------
  // Instances de dinosaures (SkinnedMesh + coque de contour partageant le squelette)
  // ---------------------------------------------------------------------------
  function speciesQ(ctx) {
    return ctx.hi ? { seg: 16, lseg: 10, res: 1 } : { seg: 11, lseg: 8, res: 1.7 };
  }
  function speciesGeo(ctx, key, lo) {
    return ctx.once('sp:' + key + (lo ? ':lo' : ''), () => {
      const def = SPECIES[key];
      if (!def.bones) def.bones = def.bonesFn ? def.bonesFn(def.P) : bonesStd(def.P);
      const gb = GB();
      LO_BUILD = !!lo;
      try { def.build(gb, boneIndexer(def.bones), lo ? { seg: 8, lseg: 6, res: 2.6 } : speciesQ(ctx)); } finally { LO_BUILD = false; }
      const G = gbFinish(ctx, gb, true);
      G.geo.boundingSphere.radius *= 1.25;
      if (G.hull) G.hull.boundingSphere.radius *= 1.25;
      return G;
    });
  }

  // table d'os à forme fixe (même classe cachée pour toutes les espèces → accès monomorphes en boucle chaude)
  function boneMap() {
    return { pelvis: null, chest: null, head: null, jaw: null, n1: null, uaL: null, uaR: null, faL: null, faR: null, haL: null, haR: null,
      thL: null, thR: null, shL: null, shR: null, ftL: null, ftR: null, toL: null, toR: null, w1L: null, w1R: null, w2L: null, w2R: null,
      t1: null, t2: null, t3: null, t4: null, t5: null, t6: null, n2: null, n3: null, n4: null, n5: null };
  }
  function makeDino(ctx, key, scale, rand, withLod) {
    const def = SPECIES[key];
    const G = speciesGeo(ctx, key);
    const list = def.bones;
    const bones = [], map = boneMap(), posOf = {};
    for (const [name, parent, p] of list) {
      const b = new THREE.Bone();
      b.name = name;
      const pp = parent ? posOf[parent] : [0, 0, 0];
      b.position.set(p[0] - pp[0], p[1] - pp[1], p[2] - pp[2]);
      b.rotation.order = 'YXZ';
      if (parent) map[parent].add(b);
      bones.push(b);
      map[name] = b;
      posOf[name] = p;
    }
    if (!ctx.matInkSkin) ctx.matInkSkin = ctx.ink();
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    const mesh = new THREE.SkinnedMesh(G.geo, ctx.matDino);
    mesh.add(bones[0]);
    root.add(mesh);
    let hull = null, lo = null;
    if (G.hull) { hull = new THREE.SkinnedMesh(G.hull, ctx.matInkSkin); hull.userData.isOutline = true; root.add(hull); }
    if (withLod) { lo = new THREE.SkinnedMesh(speciesGeo(ctx, key, true).geo, ctx.matDino); lo.visible = false; root.add(lo); }
    root.updateMatrixWorld(true);
    const skel = new THREE.Skeleton(bones);
    mesh.bind(skel);
    if (hull) hull.bind(skel, mesh.bindMatrix);
    if (lo) lo.bind(skel, mesh.bindMatrix);
    root.scale.setScalar(scale);
    const hp = def.P.head;
    const d = {
      key, def, root, mesh, hull, lo, b: map, bones, sc: scale,
      ph: rand() * TAU, ly: 0.001, lp: 0.001, act: null, actT: 0.5, actDur: 1.5, next: 2 + rand() * 8, cool: 0.5,
      hm: [hp[0], hp[1], hp[2] + 0.4], restY: bones[0].position.y, restZ: bones[0].position.z,
      tails: [], necks: [], rand, home: null, path: null, pair: null, legs: null,
      A: { neckX: 0.5, headX: 0.5, jaw: 0.5, chestX: 0.5, tailY: 0.5, tailLift: 0.5, armX: 0.5, crouch: 0.5, dy: 0.5, fwd: 0.5 },
      // tous les champs déclarés ici (forme d'objet stable, pas de boîtes de nombres en boucle chaude)
      cull2: 0.5, slot: 0, acc: 0.5, sideRef: null, onAct: null, wander: 0, swim: 0, fly: null, flying: false, perch: 0,
      tgtD2: 0.5, pk: 0, pu: 0.5, pv: 0.5, lat: 0.5, runPh: 0.5, isPtero: def.anim === 'ptero', fdt: 0.5, ft: 0.5,
      // paramètres numériques copiés (lecture monomorphe : pas de boîtes de nombres en boucle chaude)
      C: { idle: def.idle || 6.5, lookY: def.lookY || 1.01, lookP: def.lookP || 0.45, lookK: def.lookK || 2.2, breath: def.breath || 1.5, tailAmp: def.tailAmp == null ? 0.07 : def.tailAmp + 1e-6,
        tailSpd: def.tailSpd || 1.1, headFrac: def.headFrac || 0.4, neckSway: def.neckSway || 0.000001, jawIdle: def.jawIdle || 0.000001, biped: def.anim === 'biped' },
    };
    resetA(d.A);
    for (let i = 1; map['t' + i]; i++) d.tails.push(map['t' + i]);
    if (map.thL && map.shL && map.ftL) d.legs = LR.map((S) => ({ th: map['th' + S], sh: map['sh' + S], ft: map['ft' + S], to: map['to' + S] || null }));
    for (let i = 1; map['n' + i]; i++) d.necks.push(map['n' + i]);
    return d;
  }

  // enveloppe d'action : montée / tenue / descente (0..1)
  const env = (u, a, b) => sstep(0, a, u) * (1 - sstep(1 - b, 1, u));

  // Regard vers une cible (monde) — d.ly / d.lp (yaw / pitch locaux)
  function lookAt(d, tgt) {
    const C = d.C, t = d.ft, dt = d.fdt, maxY = C.lookY, maxP = C.lookP;
    let dy = Math.sin(t * 0.23 + d.ph) * 0.35, dp = Math.sin(t * 0.31 + d.ph * 2) * 0.08;
    if (tgt) {
      const r = d.root, c = Math.cos(r.rotation.y), s = Math.sin(r.rotation.y), sc = d.sc;
      const hx = d.hm[0] * sc, hz = d.hm[2] * sc;
      const tx = tgt.x - (r.position.x + hx * c + hz * s);
      const ty = tgt.y + 1.2 - (r.position.y + d.hm[1] * sc);
      const tz = tgt.z - (r.position.z - hx * s + hz * c);
      const lx = tx * c - tz * s, lz = tx * s + tz * c;
      const yaw = Math.atan2(lx, lz);
      if (Math.abs(yaw) < maxY + 0.7) {
        dy = clamp(yaw, -maxY, maxY);
        dp = clamp(-Math.atan2(ty, Math.sqrt(lx * lx + lz * lz)), -maxP, maxP);
      }
    }
    const f = 1 - Math.exp(-C.lookK * dt);
    d.ly += (dy - d.ly) * f;
    d.lp += (dp - d.lp) * f;
  }

  function resetA(A) {
    A.neckX = A.headX = A.jaw = A.chestX = A.tailY = A.tailLift = A.armX = A.crouch = A.dy = A.fwd = 0;
  }

  // Actions spécifiques : écrit dans d.A selon la progression u (0..1) de l'action en cours
  const ACTIONS = {
    roar: { dur: 2.6, run(d, u, t, A) { const e = env(u, 0.15, 0.25); A.neckX -= 0.22 * e; A.headX -= 0.38 * e; A.jaw += (0.8 + 0.05 * Math.sin(t * 40)) * e; A.chestX -= 0.05 * e; A.tailLift += 0.5 * e; A.armX -= 0.7 * e * (0.6 + 0.4 * Math.sin(t * 9)); } },
    browse: { dur: 9, run(d, u, t, A) { const e = env(u, 0.3, 0.3); A.neckX += 0.3 * e; A.headX += 0.45 * e; A.jaw += 0.14 * Math.max(0, Math.sin(t * 5.5)) * sstep(0.35, 0.45, u) * (1 - sstep(0.6, 0.7, u)); } },
    browseUp: { dur: 8, run(d, u, t, A) { const e = env(u, 0.3, 0.3); A.neckX -= 0.07 * e; A.headX -= 0.25 * e; A.jaw += 0.12 * Math.max(0, Math.sin(t * 5)) * e; } },
    drink: { dur: 7, run(d, u, t, A) { const e = env(u, 0.25, 0.25); A.neckX += 0.4 * e; A.headX += 0.5 * e; A.jaw += 0.12 * Math.max(0, Math.sin(t * 7)) * sstep(0.3, 0.4, u) * (1 - sstep(0.7, 0.8, u)); } },
    graze: { dur: 5, run(d, u, t, A) { const e = env(u, 0.25, 0.3); A.neckX += 0.32 * e; A.headX += 0.45 * e; A.jaw += 0.1 * Math.max(0, Math.sin(t * 6)) * e; } },
    tailswing: { dur: 3.2, run(d, u, t, A) { const e = env(u, 0.2, 0.2); A.tailY += Math.sin(u * TAU * 2) * 0.45 * e; } },
    fish: { dur: 3.2, run(d, u, t, A) { const e = env(u, 0.18, 0.35); A.neckX += 0.42 * e; A.headX += 0.55 * e; A.chestX += 0.08 * e; A.jaw += 0.55 * Math.sin(u * PI) * sstep(0.2, 0.35, u); } },
    headbutt: { dur: 2.4, run(d, u, t, A) { const e = env(u, 0.45, 0.4); A.fwd += 0.35 * e; A.chestX += 0.32 * e; A.neckX += 0.25 * e; A.headX += 0.5 * e; A.tailLift += 0.4 * e; } },
    honk: { dur: 2.2, run(d, u, t, A) { const e = env(u, 0.2, 0.3); A.neckX -= 0.25 * e; A.headX -= 0.45 * e; A.jaw += 0.3 * e; } },
    snap: { dur: 2.0, run(d, u, t, A) { const e = env(u, 0.12, 0.3); A.headX -= 0.55 * e; A.jaw += 0.08 * e; } },
    hop: { dur: 1.1, run(d, u, t, A) {
      if (u < 0.3) A.crouch += sstep(0, 0.3, u);
      else if (u < 0.82) { const v = (u - 0.3) / 0.52; A.dy += 4 * v * (1 - v) * 0.55; A.crouch += 0.5; A.tailLift += 0.3; }
      else A.crouch += 1 - sstep(0.82, 1, u);
    } },
  };

  // Animation générique (bipèdes / quadrupèdes) — écrit les rotations d'os, sans allocation
  function animDino(d, dt, t, tgt) {
    const def = d.def, A = d.A, B = d.b, C = d.C;
    resetA(A);
    // déclenchement des actions
    if (d.act) {
      d.actT += dt;
      const u = d.actT / d.actDur;
      if (u >= 1) { d.act = null; d.next = C.idle * (0.6 + d.rand() * 0.9); }
      else d.act.run(d, u, t, A);
    } else if (!d.path) {
      d.next -= dt;
      if (d.next <= 0 && !d.pair) startAct(d, def.act);
    }
    if (d.cool > 0) d.cool -= dt;
    d.fdt = dt; d.ft = t;
    lookAt(d, d.act && d.act !== ACTIONS.hop ? null : tgt);
    const br = Math.sin(t * C.breath + d.ph);
    if (B.chest) B.chest.rotation.x = br * 0.012 + A.chestX;
    const nt = d.tails.length, ta = C.tailAmp, ts = C.tailSpd;
    for (let i = 0; i < nt; i++) {
      const b = d.tails[i];
      b.rotation.y = Math.sin(t * ts - i * 0.65 + d.ph) * ta * (0.5 + i * 0.25) + A.tailY * (0.4 + i * 0.15);
      b.rotation.x = -A.tailLift * 0.12 + Math.sin(t * 0.8 + d.ph + i) * 0.012;
    }
    const nn = d.necks.length, fh = C.headFrac, fn = nn ? (1 - fh) / nn : 0;
    for (let i = 0; i < nn; i++) {
      const b = d.necks[i];
      b.rotation.y = d.ly * fn + (C.neckSway > 0 ? Math.sin(t * 0.45 + d.ph - i * 0.5) * C.neckSway : 0);
      b.rotation.x = d.lp * fn + A.neckX + br * 0.01;
    }
    if (B.head) { B.head.rotation.y = d.ly * (nn ? fh : 1); B.head.rotation.x = d.lp * (nn ? fh : 1) + A.headX; }
    if (B.jaw) B.jaw.rotation.x = Math.max(0, A.jaw + (C.jawIdle > 0 ? Math.max(0, Math.sin(t * 0.7 + d.ph) - 0.85) * C.jawIdle : 0));
    if (B.uaL && C.biped) {
      const ax = A.armX + br * 0.04;
      B.uaL.rotation.x = ax; B.uaR.rotation.x = ax;
      B.faL.rotation.x = -ax * 0.5; B.faR.rotation.x = -ax * 0.5;
    }
    // jambes : accroupi / course
    const p = B.pelvis;
    if (d.path) runLegs(d, t, A);
    else if (d.legs && (A.crouch > 0 || C.biped)) {
      const c = A.crouch;
      for (let k = 0; k < d.legs.length; k++) {
        const g = d.legs[k];
        g.th.rotation.x = -0.55 * c; g.sh.rotation.x = 1.0 * c; g.ft.rotation.x = -0.75 * c;
        if (g.to) g.to.rotation.x = 0.3 * c;
      }
    }
    p.position.y = d.restY * (1 - 0.12 * A.crouch) + A.dy + br * 0.01 * d.restY;
    p.position.z = d.restZ + A.fwd;
    p.rotation.z = Math.sin(t * 0.5 + d.ph) * 0.012;
    p.rotation.x = A.chestX * 0.25;
  }
  const LR = ['L', 'R'];

  function startAct(d, name) {
    const a = ACTIONS[Array.isArray(name) ? name[(d.rand() * name.length) | 0] : name];
    if (!a) { d.next = 5; return; }
    d.act = a; d.actT = 0; d.actDur = a.dur * (0.85 + d.rand() * 0.3);
    if (d.onAct) d.onAct(d, a);
  }

  // Cycle de course (gallimimus) : d.runPh avance avec la distance parcourue
  function runLegs(d, t, A) {
    const ph = d.runPh || 0;
    for (let k = 0; k < d.legs.length; k++) {
      const g = d.legs[k];
      const q = ph + (k ? PI : 0);
      const s = Math.sin(q), c = Math.cos(q);
      g.th.rotation.x = -0.75 * s - 0.1;
      g.sh.rotation.x = 0.35 + 0.55 * Math.max(0, -c) + 0.25 * Math.max(0, s);
      g.ft.rotation.x = -0.45 * Math.max(0, -c) - 0.15;
      if (g.to) g.to.rotation.x = 0.5 * Math.max(0, c) * Math.max(0, -s) + 0.2 * Math.max(0, s);
    }
    A.dy += -Math.abs(Math.cos(ph)) * 0.08 * d.restY + 0.05 * d.restY;
    A.neckX += 0.18;
    A.headX -= 0.12;
    A.armX += 0.5;
  }

  // Ptéranodon : battements d'ailes (os w1/w2 L/R), vol plané ou perché
  function animPtero(d, dt, t, tgt) {
    const B = d.b;
    const fl = d.flying;
    let flap, a1, a2;
    if (fl) {
      const cyc = (t * 0.17 + d.ph) % 1;
      const glide = cyc > 0.45;
      flap = Math.sin(t * 5.2 + d.ph);
      a1 = glide ? 0.06 + Math.sin(t * 1.3) * 0.04 : flap * 0.55 + 0.08;
      a2 = glide ? -0.05 : Math.sin(t * 5.2 + d.ph - 0.8) * 0.4;
    } else {
      const f = Math.max(0, Math.sin(t * 0.35 + d.ph) - 0.9) * 10; // battement occasionnel
      flap = Math.sin(t * 6 + d.ph);
      a1 = lerp(-0.85, 0.35 + flap * 0.45, f);
      a2 = lerp(-1.9, flap * 0.3, f);
      d.fdt = dt; d.ft = t;
      lookAt(d, tgt);
      if (B.n1) { B.n1.rotation.y = d.ly * 0.5; B.n1.rotation.x = d.lp * 0.5 - 0.5; }
      B.head.rotation.y = d.ly * 0.5; B.head.rotation.x = d.lp * 0.5 + 0.35;
    }
    B.w1L.rotation.z = a1; B.w1R.rotation.z = -a1;
    B.w2L.rotation.z = a2; B.w2R.rotation.z = -a2;
    if (B.jaw) B.jaw.rotation.x = Math.max(0, Math.sin(t * 0.6 + d.ph * 3) - 0.92) * 4;
  }

  // ---------------------------------------------------------------------------
  // Galerie / outillage : un dinosaure isolé animé
  // ---------------------------------------------------------------------------
  function createDino(key, opts) {
    opts = opts || {};
    const ctx = opts.ctx || makeCtx(opts.quality);
    const rand = TT.rng(opts.seed || 7);
    const d = makeDino(ctx, key, opts.scale || 1, rand);
    if (SPECIES[key].anim === 'ptero') d.flying = !!opts.flying;
    return {
      root: d.root, dino: d, ctx,
      act(name) { startAct(d, name || d.def.act); },
      update(dt, t, target) { if (d.isPtero) animPtero(d, dt, t, target); else animDino(d, dt, t, target); },
      dispose() { if (d.root.parent) d.root.parent.remove(d.root); if (!opts.ctx) ctx.dispose(); },
    };
  }

  // ---------------------------------------------------------------------------
  // Flore préhistorique (géométries unitaires, couleurs par sommet, instanciées par tronçon)
  // ---------------------------------------------------------------------------
  // Ruban de feuille (fronde) : chemin courbe, largeur sin(πt), nervure centrale relevée, bord dentelé.
  function frond(gb, base, dir, len, rise, droop, width, steps, cRib, cEdge, cBase, serr) {
    const v0 = gb.nv, i0 = gb.i.length;
    const dx = dir[0], dz = dir[1];
    const sxp = -dz, szp = dx; // perpendiculaire horizontale
    const sk = RIGID(0);
    const A = new THREE.Color(cRib), E = new THREE.Color(cEdge), Bc = new THREE.Color(cBase);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const h = len * t;
      const y = base[1] + (rise * t - droop * t * t) * len;
      const cx = base[0] + dx * h, cz = base[2] + dz * h;
      let w = width * len * Math.pow(Math.sin(PI * Math.min(1, t * 1.05 + 0.02)), 0.75);
      if (serr && k % 2 === 1) w *= 0.62;
      _c.copy(Bc).lerp(A, sstep(0, 0.35, t));
      vert(gb, cx, y + w * 0.18, cz, _c, sk, 0);
      _c2.copy(Bc).lerp(E, sstep(0, 0.3, t));
      vert(gb, cx + sxp * w, y - w * 0.12, cz + szp * w, _c2, sk, 0);
      vert(gb, cx - sxp * w, y - w * 0.12, cz - szp * w, _c2, sk, 0);
    }
    for (let k = 0; k < steps; k++) {
      const a = v0 + k * 3, b = a + 3;
      tri(gb, a, a + 1, b + 1, 0); tri(gb, a, b + 1, b, 0);
      tri(gb, a, b, b + 2, 0); tri(gb, a, b + 2, a + 2, 0);
    }
    pieceNormals(gb, v0, i0);
  }
  // tronc : loft vertical, couleur à bandes
  function trunk(gb, pts, seg, c0, c1, bandF, ink, res) {
    const A = new THREE.Color(c0), Bc = new THREE.Color(c1);
    loft(gb, pts, { seg, res: res || 0.8, color: (u, a, x, y, z, o) => { o.copy(A).lerp(Bc, (Math.sin(y * bandF) * 0.5 + 0.5) * 0.7); }, ink: ink || 0, cap0: false });
  }
  // blob de feuillage (icosaèdre bosselé), couleur haut clair / bas sombre
  function blob(gb, c, r, cTop, cBot, rough, ink, det, seed) {
    const g = icoG(det == null ? 1 : det);
    const T = new THREE.Color(cTop), Bc = new THREE.Color(cBot);
    const m = M(c, null, r);
    const v0 = gb.nv;
    gpiece(gb, g, m, (lx, ly, lz, x, y, z, o) => o.copy(Bc).lerp(T, sstep(-0.6, 0.7, ly)), 0, ink || 0);
    // bosselage (déplacement radial bruité, en place)
    const P = gb.p;
    for (let v = v0; v < gb.nv; v++) {
      const o = v * 3, lx = (P[o] - c[0]) / r[0], ly = (P[o + 1] - c[1]) / r[1], lz = (P[o + 2] - c[2]) / r[2];
      const k = 1 + rough * vnoise3(lx * 1.7 + (seed || 0), ly * 1.7, lz * 1.7);
      P[o] = c[0] + lx * r[0] * k; P[o + 1] = c[1] + ly * r[1] * k; P[o + 2] = c[2] + lz * r[2] * k;
    }
  }

  const FLORA = {
    treefern: { sway: [0.004, 2.5], hull: false, build(gb, hi) {
      trunk(gb, [[0, -0.3, 0, 0.24, 0.24, 0.24], [0.05, 1.4, 0, 0.17, 0.17, 0.17], [0.12, 2.9, 0.05, 0.15, 0.15, 0.15], [0.16, 4.1, 0.1, 0.19, 0.19, 0.19], [0.17, 4.35, 0.1, 0.14, 0.14, 0.14]], hi ? 6 : 4, 0x6a4a30, 0x3e2a1c, 9, 0, hi ? 0.9 : 2.5);
      const n = hi ? 8 : 5;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + 0.3;
        frond(gb, [0.17, 4.3, 0.1], [Math.cos(a), Math.sin(a)], 2.6 + (k % 3) * 0.25, 0.75, 1.25, hi ? 0.2 : 0.24, hi ? 5 : 3, 0x9ad04a, 0x3f8a2a, 0x5a7a2a, hi);
      }
      ell(gb, [0.17, 4.35, 0.1], [0.18, 0.12, 0.18], null, 0x6a5a2a, 0, 0, -1);
    } },
    cycad: { sway: [0.01, 0.8], hull: false, build(gb, hi) {
      const A = new THREE.Color(0x8a6a3a), Bc = new THREE.Color(0x5a4024);
      loft(gb, [[0, -0.2, 0, 0.36, 0.36, 0.36], [0, 0.6, 0, 0.33, 0.33, 0.33], [0, 1.15, 0, 0.27, 0.27, 0.27], [0, 1.3, 0, 0.18, 0.18, 0.18]], { seg: hi ? 7 : 5, res: hi ? 0.3 : 0.7, cap0: false, color: (u, a, x, y, z, o) => { o.copy(A).lerp(Bc, (Math.sin(y * 18 + a * 3) > 0.3) ? 0.8 : 0); } });
      const n = hi ? 10 : 6;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU;
        frond(gb, [0, 1.25, 0], [Math.cos(a), Math.sin(a)], 1.6 + (k % 2) * 0.3, 0.9, 1.0, 0.16, hi ? 4 : 2, 0x7cc040, 0x2f7a2a, 0x4a6a24, hi);
      }
      ell(gb, [0, 1.38, 0], [0.16, 0.26, 0.16], null, 0xe8a03a, 0, 0, -1);
    } },
    araucaria: { sway: [0.0006, 6], hull: true, build(gb, hi) {
      trunk(gb, [[0, -0.4, 0, 0.32, 0.32, 0.32], [0, 4, 0, 0.26, 0.26, 0.26], [0, 9, 0, 0.2, 0.2, 0.2], [0, 12.6, 0, 0.14, 0.14, 0.14]], hi ? 6 : 4, 0x7a5a3e, 0x5a3e2a, 3, 0.07, hi ? 2.2 : 5);
      const d = hi ? 1 : 0;
      blob(gb, [0, 9.6, 0], [3.6, 1.1, 3.6], 0x4f9a3c, 0x2c5e2c, 0.18, 0.12, d, 1);
      blob(gb, [0.3, 11.0, 0.2], [2.8, 1.0, 2.8], 0x5aa842, 0x2f642e, 0.18, 0.12, d, 2);
      blob(gb, [0.1, 12.2, 0], [1.8, 0.9, 1.8], 0x68b648, 0x346a30, 0.18, 0.12, d, 3);
    } },
    conifer: { sway: [0.0012, 3], hull: true, build(gb, hi) {
      trunk(gb, [[0, -0.3, 0, 0.22, 0.22, 0.22], [0, 3, 0, 0.16, 0.16, 0.16], [0, 7.5, 0, 0.08, 0.08, 0.08]], hi ? 5 : 4, 0x6a4a32, 0x4a3222, 4, 0.06, hi ? 2.5 : 5);
      const sg = hi ? 9 : 6;
      const T = new THREE.Color(0x3f8a4a), Bc = new THREE.Color(0x1f4f34);
      for (let k = 0; k < (hi ? 4 : 3); k++) {
        const y0 = 1.8 + k * (hi ? 1.45 : 1.9), r = 2.0 - k * (hi ? 0.42 : 0.55), h = 2.4 - k * 0.25;
        gpiece(gb, coneG(sg), M([0, y0, 0], [0, k * 0.5, 0], [r, h, r]), (lx, ly, lz, x, y, z, o) => o.copy(Bc).lerp(T, sstep(0.0, 0.9, ly) * 0.8 + 0.2 * sstep(0.3, 1, lx)), 0, 0.07);
      }
    } },
    palm: { sway: [0.003, 3.5], hull: false, build(gb, hi) {
      trunk(gb, [[0, -0.3, 0, 0.22, 0.22, 0.22], [0.25, 2, 0, 0.17, 0.17, 0.17], [0.7, 4.2, 0, 0.14, 0.14, 0.14], [1.0, 5.6, 0, 0.15, 0.15, 0.15]], hi ? 6 : 4, 0x9a7a4e, 0x6a4e30, 14, 0, hi ? 0.8 : 2.5);
      const n = hi ? 7 : 5;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + 0.2;
        frond(gb, [1.0, 5.6, 0], [Math.cos(a), Math.sin(a)], 2.9, 0.5, 1.2, hi ? 0.16 : 0.19, hi ? 5 : 3, 0x8ac848, 0x357a2c, 0x5a7a2a, hi);
      }
    } },
    bush: { sway: [0.004, 0.4], hull: true, build(gb, hi) {
      const d = hi ? 1 : 0;
      blob(gb, [0, 0.55, 0], [1.1, 0.8, 1.0], 0x6ab040, 0x2f6a2a, 0.22, 0.05, d, 4);
      blob(gb, [0.75, 0.42, 0.35], [0.75, 0.6, 0.7], 0x7cbc48, 0x346e2c, 0.22, 0.05, d, 5);
      if (hi) for (let k = 0; k < 4; k++) { const a = k * 1.7; ell(gb, [Math.cos(a) * 0.8, 0.85 + (k % 2) * 0.2, Math.sin(a) * 0.75], [0.09, 0.09, 0.09], null, k % 2 ? 0xf0506a : 0xffd84a, 0, 0, -1); }
    } },
    fern: { sway: [0.03, 0.15], hull: false, build(gb, hi) {
      const n = hi ? 7 : 5;
      for (let k = 0; k < n; k++) { const a = (k / n) * TAU + (k % 2) * 0.3; frond(gb, [0, 0.05, 0], [Math.cos(a), Math.sin(a)], 1.0 + (k % 3) * 0.2, 1.0, 1.15, 0.2, hi ? 3 : 2, 0x8ccc4a, 0x3a8a2c, 0x4a6a24, hi); }
    } },
    horsetail: { sway: [0.04, 0.3], hull: false, build(gb, hi) {
      const A = new THREE.Color(0x7aaa3c), Bc = new THREE.Color(0x3a5a22);
      for (let k = 0; k < (hi ? 6 : 4); k++) {
        const a = k * 2.4, r = 0.12 + (k % 3) * 0.1, h = 1.1 + (k % 4) * 0.35;
        loft(gb, [[Math.cos(a) * r, -0.1, Math.sin(a) * r, 0.035, 0.035, 0.035], [Math.cos(a) * r * 1.3, h * 0.6, Math.sin(a) * r * 1.3, 0.03, 0.03, 0.03], [Math.cos(a) * r * 1.6, h, Math.sin(a) * r * 1.6, 0.012, 0.012, 0.012]],
          { seg: 3, res: hi ? 0.4 : 1, cap0: false, color: (u, aa, x, y, z, o) => o.copy(A).lerp(Bc, Math.sin(y * 16) > 0.75 ? 0.8 : 0) });
        if (hi) ell(gb, [Math.cos(a) * r * 1.6, h, Math.sin(a) * r * 1.6], [0.04, 0.09, 0.04], null, 0x9a7a3a, 0, 0, -1);
      }
    } },
    rock: { sway: [0, 100], hull: true, build(gb, hi) {
      const T = new THREE.Color(0x7aa04a), Bc = new THREE.Color(0x8a8070), R2 = new THREE.Color(0xb8ad98);
      const v0 = gb.nv;
      gpiece(gb, icoG(hi ? 1 : 0), M([0, 0.35, 0], null, [1.2, 0.85, 1.0]), (lx, ly, lz, x, y, z, o) => { o.copy(Bc).lerp(R2, sstep(-0.5, 0.5, lx * 0.5 + lz * 0.5 + 0.3 * vnoise3(lx * 3, ly * 3, lz * 3))); if (ly > 0.62) o.lerp(T, 0.85); }, 0, 0.06);
      const P = gb.p;
      for (let v = v0; v < gb.nv; v++) { const o = v * 3; const k = 1 + 0.25 * vnoise3(P[o] * 1.6, P[o + 1] * 1.6 + 3, P[o + 2] * 1.6); P[o] *= k; P[o + 1] = Math.max(-0.3, (P[o + 1] - 0.35) * k + 0.35); P[o + 2] *= k; }
    } },
    flowers: { sway: [0.05, 0.1], hull: false, build(gb, hi) {
      const cols = [0xff6fa8, 0xffffff, 0xffd23f, 0xb07aff, 0xff8a3a];
      for (let k = 0; k < (hi ? 5 : 3); k++) {
        const a = k * 2.1, r = 0.15 + (k % 3) * 0.18, h = 0.35 + (k % 2) * 0.2;
        loft(gb, [[Math.cos(a) * r, -0.05, Math.sin(a) * r, 0.015, 0.015, 0.015], [Math.cos(a) * r, h, Math.sin(a) * r, 0.012, 0.012, 0.012]], { seg: 3, res: 1, cap0: false, cap1: false, color: 0x4a8a2a });
        ell(gb, [Math.cos(a) * r, h + 0.02, Math.sin(a) * r], [0.13, 0.035, 0.13], [0, a, 0], cols[k % cols.length], 0, 0, -1);
        ell(gb, [Math.cos(a) * r, h + 0.05, Math.sin(a) * r], [0.04, 0.03, 0.04], null, 0xffc23a, 0, 0, -1);
      }
    } },
    canopy: { sway: [0.0008, 4], hull: true, build(gb, hi) {
      trunk(gb, [[0, -0.4, 0, 0.35, 0.35, 0.35], [0, 4.5, 0, 0.26, 0.26, 0.26], [0, 7, 0, 0.2, 0.2, 0.2]], hi ? 5 : 4, 0x6a4e36, 0x4a3424, 3, 0, hi ? 2.5 : 5);
      blob(gb, [0, 8.4, 0], [4.2, 3.0, 4.0], 0x5aa040, 0x2c5a2a, 0.2, 0.12, hi ? 1 : 0, 6);
      blob(gb, [1.6, 10.2, 0.8], [2.6, 2.0, 2.5], 0x68b048, 0x346430, 0.2, 0.12, hi ? 1 : 0, 7);
    } },
  };
  function floraGeo(ctx, key, hi) {
    return ctx.once('fl:' + key + (hi ? ':h' : ':l'), () => {
      const gb = GB();
      FLORA[key].build(gb, hi);
      const G = gbFinish(ctx, gb, false);
      const sw = FLORA[key].sway;
      const mk = ctx.once('flm:' + key, () => ({ mat: addSway(ctx.toonVC({ side: THREE.DoubleSide }), ctx.uTime, sw[0], sw[1]), hmat: addSway(ctx.ink(), ctx.uTime, sw[0], sw[1]) }));
      G.mat = mk.mat;
      if (G.hull && FLORA[key].hull) G.hmat = mk.hmat;
      else G.hull = null;
      return G;
    });
  }

  // ---------------------------------------------------------------------------
  // Humains (style BD chibi) : pièces instanciées, couleur par instance
  // ---------------------------------------------------------------------------
  const HIP = 0.74, SHO_Y = 1.08, SHO_X = 0.2, ARM_L = 0.43;
  const PEOPLE_PARTS = {
    legs(gb) {
      sym((sx) => {
        loft(gb, [[0.085 * sx, HIP + 0.02, 0, 0.085, 0.085, 0.085], [0.088 * sx, 0.42, 0, 0.075, 0.075, 0.075], [0.09 * sx, 0.12, 0.0, 0.065, 0.065, 0.065]], { seg: 7, res: 0.3, color: 0xffffff, ink: 0.018, cap0: 0.4 });
        ell(gb, [0.09 * sx, 0.06, 0.05], [0.08, 0.06, 0.13], null, 0x332c2c, 0, 0.018, -1);
      });
    },
    torso(gb) {
      loft(gb, [[0, 0.66, 0, 0.17, 0.13, 0.13], [0, 0.82, 0, 0.19, 0.14, 0.14], [0, 1.0, 0, 0.18, 0.13, 0.13], [0, 1.12, 0, 0.14, 0.11, 0.11], [0, 1.17, 0, 0.07, 0.07, 0.07]], { seg: 10, res: 0.12, color: 0xffffff, ink: 0.02, cap0: 0.4 });
      sym((sx) => ell(gb, [0.18 * sx, 1.06, 0], [0.075, 0.08, 0.075], null, 0xffffff, 0, 0.018, 0));
      ell(gb, [0, 0.69, 0], [0.175, 0.06, 0.135], null, 0x9a9a9a, 0, 0, -1);
    },
    head(gb) {
      loft(gb, [[0, 1.12, 0, 0.055, 0.055, 0.055], [0, 1.22, 0, 0.055, 0.055, 0.055]], { seg: 6, res: 0.2, color: 0xffffff, cap0: false, cap1: false });
      ell(gb, [0, 1.36, 0], [0.2, 0.2, 0.19], null, 0xffffff, 0, 0.022, 1);
      sym((sx) => {
        ell(gb, [0.07 * sx, 1.375, 0.168], [0.03, 0.045, 0.02], null, 0x1a1420, 0, 0, -1);
        ell(gb, [0.078 * sx, 1.39, 0.183], [0.011, 0.011, 0.006], null, 0xffffff, 0, 0, -1);
        ell(gb, [0.12 * sx, 1.31, 0.14], [0.035, 0.022, 0.012], null, 0xff8a8a, 0, 0, -1);
        ell(gb, [0.195 * sx, 1.35, 0], [0.035, 0.05, 0.03], null, 0xffffff, 0, 0.012, -1);
      });
      ell(gb, [0, 1.335, 0.195], [0.03, 0.025, 0.025], null, 0xffffff, 0, 0, -1);
      ell(gb, [0, 1.275, 0.172], [0.05, 0.018, 0.016], [0.25, 0, 0], 0x8a2a2a, 0, 0, -1);
    },
    hairA(gb) {
      gpiece(gb, unit('hairdome', () => new THREE.SphereGeometry(1, 12, 6, 0, TAU, 0, PI * 0.55)), M([0, 1.38, -0.015], [-0.25, 0, 0], [0.215, 0.215, 0.205]), 0xffffff, 0, 0.02);
      for (let k = 0; k < 4; k++) cone(gb, [(k - 1.5) * 0.06, 1.56, 0.08 - k * 0.04], [(k - 1.5) * 0.4, 1, 0.5], 0.09, 0.05, 0xffffff, 0, 0.012, 5);
    },
    hairB(gb) {
      gpiece(gb, unit('hairdome', () => new THREE.SphereGeometry(1, 12, 6, 0, TAU, 0, PI * 0.55)), M([0, 1.38, -0.015], [-0.25, 0, 0], [0.215, 0.215, 0.205]), 0xffffff, 0, 0.02);
      sym((sx) => ell(gb, [0.22 * sx, 1.36, -0.05], [0.08, 0.1, 0.08], null, 0xffffff, 0, 0.015, 0));
      ell(gb, [0, 1.3, -0.1], [0.18, 0.2, 0.12], null, 0xffffff, 0, 0.018, -1);
    },
    hat(gb) {
      loft(gb, [[0, 1.46, 0, 0.21, 0.2, 0.2], [0, 1.58, 0, 0.17, 0.16, 0.16], [0, 1.6, 0, 0.1, 0.1, 0.1]], { seg: 12, res: 0.1, color: 0xffffff, ink: 0.015, cap0: false });
      gpiece(gb, cylG(14), M([0, 1.45, 0], null, [0.34, 0.025, 0.34]), 0xffffff, 0, 0.012);
      gpiece(gb, cylG(14), M([0, 1.49, 0], null, [0.205, 0.035, 0.205]), 0x6a6a6a, 0, -1);
    },
    arm(gb) {
      loft(gb, [[0, 0.02, 0, 0.055, 0.055, 0.055], [0, -0.2, 0, 0.05, 0.05, 0.05], [0, -0.38, 0, 0.045, 0.045, 0.045]], { seg: 6, res: 0.2, color: 0xffffff, ink: 0.015, cap0: 0.4 });
      ell(gb, [0, -0.43, 0], [0.06, 0.065, 0.055], null, 0xffffff, 0, 0.015, -1);
    },
    flag(gb) {
      loft(gb, [[0, -0.4, 0.03, 0.013, 0.013, 0.013], [0, -1.3, 0.03, 0.011, 0.011, 0.011]], { seg: 4, res: 1, color: 0xd8d0c0, cap0: false });
      const v0 = gb.nv, i0 = gb.i.length, sk = RIGID(0);
      _c.set(0xffffff);
      const a = vert(gb, 0, -1.28, 0.03, _c, sk, 0), b = vert(gb, 0, -0.98, 0.03, _c, sk, 0), c = vert(gb, 0.02, -1.15, 0.5, _c, sk, 0);
      tri(gb, a, b, c, 0);
      pieceNormals(gb, v0, i0);
    },
  };
  // panneaux / banderoles : atlas 2×2
  const MESSAGES = [['ALLEZ !', '#ff4a1c', '#ffd23f'], ['BRAVO !', '#1f6bff', '#ffffff'], ['VROUM !', '#2fcc3f', '#fff6a0'], ['GO GO GO !', '#ff3fa4', '#ffffff']];
  function messageAtlas(ctx) {
    return ctx.once('atlas', () => {
      const W = 1024, H = 512;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      MESSAGES.forEach(([txt, bg, fg], i) => {
        const x = (i % 2) * 512, y = Math.floor(i / 2) * 256;
        g.fillStyle = bg; g.fillRect(x, y, 512, 256);
        g.lineWidth = 18; g.strokeStyle = '#1d1a2e'; g.strokeRect(x + 9, y + 9, 494, 238);
        g.font = '900 ' + (txt.length > 8 ? 84 : 104) + 'px "Luckiest Guy", "Arial Black", Impact, sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.lineWidth = 14; g.strokeStyle = '#1d1a2e'; g.strokeText(txt, x + 256, y + 134);
        g.fillStyle = fg; g.fillText(txt, x + 256, y + 134);
      });
      const tex = new THREE.CanvasTexture(cv);
      tex.anisotropy = 4;
      ctx.texs.push(tex);
      return tex;
    });
  }

  // ---------------------------------------------------------------------------
  // Berges : échantillonnage des polylignes, normales sortantes, niveau d'eau, gorges des chutes
  // ---------------------------------------------------------------------------
  const DS = 5;
  function resample(poly) {
    const n = poly.length, cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].z - poly[i - 1].z);
    const L = cum[n - 1], N = Math.max(3, Math.round(L / DS) + 1), ds = L / (N - 1);
    const px = new Float32Array(N), pz = new Float32Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const s = i * ds;
      while (j < n - 2 && cum[j + 1] < s) j++;
      const t = clamp((s - cum[j]) / (cum[j + 1] - cum[j] || 1), 0, 1);
      px[i] = lerp(poly[j].x, poly[j + 1].x, t);
      pz[i] = lerp(poly[j].z, poly[j + 1].z, t);
    }
    return { px, pz, N, L, ds };
  }
  function smoothNormals2(nx, nz, N, w) {
    const ox = new Float32Array(N), oz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      let ax = 0, az = 0;
      for (let k = -w; k <= w; k++) { const j = clamp(i + k, 0, N - 1), wt = 1 - Math.abs(k) / (w + 1); ax += nx[j] * wt; az += nz[j] * wt; }
      const l = Math.hypot(ax, az) || 1;
      ox[i] = ax / l; oz[i] = az / l;
    }
    return [ox, oz];
  }
  function nearestIdx(O, x, z, j0, win) {
    let bd = Infinity, bj = 0;
    const a = j0 == null ? 0 : Math.max(0, j0 - win), b = j0 == null ? O.N : Math.min(O.N, j0 + win);
    for (let j = a; j < b; j++) { const d = (O.px[j] - x) ** 2 + (O.pz[j] - z) ** 2; if (d < bd) { bd = d; bj = j; } }
    return [bj, Math.sqrt(bd)];
  }
  function mkSide(R, O, waterY, seed) {
    const { px, pz, N } = R;
    const tx = new Float32Array(N), tz = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 2), b = Math.min(N - 1, i + 2);
      const dx = px[b] - px[a], dz = pz[b] - pz[a], l = Math.hypot(dx, dz) || 1;
      tx[i] = dx / l; tz[i] = dz / l;
    }
    let acc = 0;
    for (let k = 0; k < 16; k++) {
      const i = Math.round((k * (N - 1)) / 15);
      const [j] = nearestIdx(O, px[i], pz[i]);
      acc += (px[i] - O.px[j]) * -tz[i] + (pz[i] - O.pz[j]) * tx[i];
    }
    const sg = acc >= 0 ? 1 : -1;
    const rx = new Float32Array(N), rz = new Float32Array(N);
    for (let i = 0; i < N; i++) { rx[i] = -tz[i] * sg; rz[i] = tx[i] * sg; }
    const [nnx, nnz] = smoothNormals2(rx, rz, N, 2);
    const [fnx, fnz] = smoothNormals2(rx, rz, N, 12);
    const wl = new Float32Array(N), hw = new Float32Array(N), G = new Float32Array(N), Rk = new Float32Array(N);
    let jPrev = null;
    for (let i = 0; i < N; i++) {
      wl[i] = waterY(px[i] - nnx[i] * 3, pz[i] - nnz[i] * 3);
      const [j, d] = nearestIdx(O, px[i], pz[i], jPrev, jPrev == null ? 0 : 40);
      jPrev = j;
      hw[i] = d * 0.5;
    }
    return { px, pz, N, L: R.L, ds: R.ds, tx, tz, nnx, nnz, fnx, fnz, wl, hw, G, R: Rk, seed: seed * 31 + 7, sgn: sg };
  }
  // point (x, z) à l'indice fractionnaire fi, décalage d (> 0 = vers la terre)
  const _sp = { x: 0, z: 0 };
  function sidePoint(sd, fi, d) {
    const i = clamp(Math.floor(fi), 0, sd.N - 2), f = clamp(fi - i, 0, 1);
    const k = d <= 0 ? 0 : sstep(4, 60, d);
    let nx = lerp(lerp(sd.nnx[i], sd.nnx[i + 1], f), lerp(sd.fnx[i], sd.fnx[i + 1], f), k);
    let nz = lerp(lerp(sd.nnz[i], sd.nnz[i + 1], f), lerp(sd.fnz[i], sd.fnz[i + 1], f), k);
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    _sp.x = lerp(sd.px[i], sd.px[i + 1], f) + nx * d;
    _sp.z = lerp(sd.pz[i], sd.pz[i + 1], f) + nz * d;
    return _sp;
  }
  const lerpA = (A, fi) => { const i = clamp(Math.floor(fi), 0, A.length - 2), f = clamp(fi - i, 0, 1); return lerp(A[i], A[i + 1], f); };
  function heightAt(sd, fi, d, x, z) {
    const W = lerpA(sd.wl, fi), g = lerpA(sd.G, fi), r = lerpA(sd.R, fi), sdd = sd.seed;
    if (d <= 0) return W + 0.22 - 2.7 * sstep(0, -10, d) - 0.04 * Math.max(0, -d - 10);
    const n1 = fbm2(x / 95, z / 95, sdd, 3) * 0.5 + 0.5;
    const n2 = vnoise2(x / 28, z / 28, sdd + 5) * 0.5 + 0.5;
    const beach = 0.22 + d * 0.055 + 0.5 * sstep(3, 12, d);
    const hills = sstep(7, 48, d) * (2 + 9 * n1 + 3 * n2);
    const ridge = sstep(85, 146, d) * (12 + 14 * (vnoise2(x / 150, z / 150, sdd + 9) * 0.5 + 0.5));
    const bump = 0.28 * vnoise2(x / 4.5, z / 4.5, sdd + 2) * sstep(1.5, 5, d);
    let h = beach + hills + ridge + bump;
    if (g > 0) h = Math.max(h, g * sstep(0.1, 2.0, d) + (h - beach) * 0.6 + 0.8 * r * (vnoise2(x / 3, z / 3, sdd + 11) * 0.5 + 0.5) * sstep(0.5, 3, d));
    else if (r > 0) h += r * 0.9 * (vnoise2(x / 3.5, z / 3.5, sdd + 12) * 0.5 + 0.5) * sstep(0.3, 2.5, d) * (1 - sstep(8, 16, d));
    return W + h;
  }
  function applyFalls(sd, falls, waterY) {
    for (const F of falls) {
      const [iF, dist] = nearestIdx(sd, F.x, F.z);
      if (dist > Math.max(80, (F.width || 60) * 1.5)) continue;
      const dl = Math.hypot(F.dirX, F.dirZ) || 1, dx = F.dirX / dl, dz = F.dirZ / dl;
      const Wu = waterY(F.x - dx * 20, F.z - dz * 20);
      const dirS = dx * sd.tx[iF] + dz * sd.tz[iF] >= 0 ? 1 : -1;
      for (let i = 0; i < sd.N; i++) {
        const ds = (i - iF) * sd.ds * dirS;
        let g = 0;
        if (ds >= -3) g = Math.max(0, Wu - sd.wl[i] + 3.5) * (1 - sstep(35, 170, ds)) * sstep(-3, 2, ds);
        if (ds < 0) g = Math.max(g, 2.4 * sstep(-45, -3, ds));
        sd.G[i] = Math.max(sd.G[i], g);
        sd.R[i] = Math.max(sd.R[i], 1 - sstep(30, 130, Math.abs(ds)));
      }
      (sd.fallIdx || (sd.fallIdx = [])).push({ i: iF, dirS });
    }
  }

  // Table de hachage spatiale (réservations : dinos, humains, accessoires)
  function SpatialHash(cell) {
    const m = new Map();
    const k = (i, j) => i * 73856093 ^ j * 19349663;
    return {
      add(x, z, r) {
        for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++)
          for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++) { const kk = k(i, j); let a = m.get(kk); if (!a) m.set(kk, (a = [])); a.push(x, z, r); }
      },
      free(x, z, r) {
        const a = m.get(k(Math.floor(x / cell), Math.floor(z / cell)));
        if (!a) return true;
        for (let q = 0; q < a.length; q += 3) { const dx = a[q] - x, dz = a[q + 1] - z, rr = a[q + 2] + r; if (dx * dx + dz * dz < rr * rr) return false; }
        return true;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Couleurs du terrain (couleur « perçue », gain COLOR_K appliqué ensuite)
  // ---------------------------------------------------------------------------
  const TC = {
    deep: new THREE.Color(0x1f6f78), wet: new THREE.Color(0xb89a68), sand: new THREE.Color(0xecd49a), mud: new THREE.Color(0x9a7a4e),
    g1: new THREE.Color(0x5fa83a), g2: new THREE.Color(0x8cc44c), g3: new THREE.Color(0x4a8e34), dirt: new THREE.Color(0xa8824e),
    r1: new THREE.Color(0xa49884), r2: new THREE.Color(0x7c7266), r3: new THREE.Color(0xc4b8a0), ochre: new THREE.Color(0xc8946a), rust: new THREE.Color(0xa8644a),
  };
  function terrainColor(sd, fi, d, h, ny, x, z, out) {
    const W = lerpA(sd.wl, fi), r = lerpA(sd.R, fi), sdd = sd.seed;
    const depth = W - h;
    if (depth > -0.06) return out.copy(TC.wet).lerp(TC.deep, sstep(0.0, 2.4, depth));
    const nb = vnoise2(x / 60, z / 60, sdd + 21) * 0.5 + 0.5;
    const beachW = 2 + 6 * nb;
    const n = vnoise2(x / 14, z / 14, sdd + 22) * 0.5 + 0.5, n2 = vnoise2(x / 40, z / 40, sdd + 23) * 0.5 + 0.5;
    _c2.copy(TC.g1).lerp(TC.g2, sstep(0.35, 0.75, n)).lerp(TC.g3, sstep(0.55, 0.9, n2) * 0.7);
    if (vnoise2(x / 9, z / 9, sdd + 24) > 0.55) _c2.lerp(TC.dirt, 0.7);
    out.copy(TC.wet).lerp(nb < 0.3 ? TC.mud : TC.sand, sstep(0.0, 0.6, h - W));
    out.lerp(_c2, sstep(beachW, beachW + 2.5, d));
    const rock = Math.max(sstep(0.86, 0.62, ny), r * sstep(0.9, 0.7, ny));
    if (rock > 0) {
      _c.copy(TC.r1).lerp(TC.r2, sstep(0.3, 0.7, n)).lerp(TC.r3, sstep(0.6, 0.9, n2) * 0.6);
      if (r > 0.05) { // strates des gorges (falaises à la Niagara)
        const b = Math.sin(h * 1.7 + 1.3 * vnoise2(x / 7, z / 7, sdd + 25));
        _c.lerp(b > 0.45 ? TC.ochre : b < -0.55 ? TC.r2 : TC.r3, 0.55 * r).lerp(TC.rust, sstep(0.75, 0.95, Math.sin(h * 0.6 + 2)) * 0.4 * r);
      }
      out.lerp(_c, rock);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------
  const OFFS = [-16, -9, -4.5, -2, -0.7, 0.4, 1.4, 2.6, 4.2, 6.4, 9.2, 12.6, 17, 23, 31, 41, 53, 67, 83, 101, 122, 146];
  const CHUNK = 60; // échantillons (≈ 300 m)
  const DANGER = { trex: 1, raptor: 1, spino: 1, crocs: 1 }, HUMAN = { spect: 1, fisher: 1 };
  const SCENES = ['spect', 'trex', 'diplo', 'trike', 'raptor', 'stego', 'fisher', 'para', 'spino', 'ankylo', 'galli', 'brachio', 'pachy', 'crocs', 'compy',
    'spect', 'trex', 'fisher', 'diplo', 'trike', 'crocs', 'stego', 'para', 'raptor', 'brachio', 'spect', 'galli', 'spino', 'compy', 'fisher', 'ankylo', 'crocs', 'pachy',
    'trex', 'spect', 'diplo', 'trike', 'para', 'crocs', 'compy', 'fisher', 'stego', 'raptor', 'galli', 'brachio', 'ankylo', 'pachy', 'spect'];
  // densités (instances / 100 m²) par bande de distance à l'eau
  const BANDS = [
    { d0: 0.6, d1: 5.5, t: { horsetail: 0.9, rock: 0.35, fern: 0.4, flowers: 0.35 } },
    { d0: 5, d1: 19, t: { fern: 1.1, flowers: 0.45, bush: 0.7, cycad: 0.4, treefern: 0.42, palm: 0.22, rock: 0.15 } },
    { d0: 18, d1: 48, t: { treefern: 0.85, araucaria: 0.22, conifer: 0.4, palm: 0.28, cycad: 0.3, bush: 0.75, fern: 0.7 } },
    { d0: 46, d1: 80, t: { treefern: 0.35, araucaria: 0.2, conifer: 0.45, canopy: 0.35, bush: 0.3 } },
    { d0: 78, d1: 150, t: { canopy: 0.55, conifer: 0.45, araucaria: 0.12 } },
  ];
  const FLORA_R = { treefern: 1.6, cycad: 1.2, araucaria: 3.2, conifer: 1.8, palm: 1.8, bush: 1.2, fern: 0.6, horsetail: 0.5, rock: 1.0, flowers: 0.4, canopy: 3.6 };
  const FLORA_S = { treefern: [0.75, 1.3], cycad: [0.7, 1.3], araucaria: [0.8, 1.35], conifer: [0.8, 1.5], palm: [0.8, 1.25], bush: [0.6, 1.4], fern: [0.7, 1.5], horsetail: [0.7, 1.4], rock: [0.5, 2.2], flowers: [0.8, 1.4], canopy: [0.8, 1.4] };
  const MINOR = { fern: 1, horsetail: 1, flowers: 1, bush: 2, cycad: 2, rock: 2 };
  const BIGTREE = { araucaria: 1, canopy: 1, conifer: 1 };
  const FRONT_D = 30;

  function build(scene, opts) {
    opts = opts || {};
    const ctx = makeCtx(opts.quality);
    const hi = ctx.hi;
    const seed = opts.seed == null ? 1 : opts.seed;
    const rand = TT.rng(seed * 7919 + 13);
    const waterY = opts.waterY || (() => 0);
    const falls = opts.falls || [];
    const dinoScale = opts.dinoScale || 1;
    const group = new THREE.Group();
    group.name = 'TT.Riverside';
    scene.add(group);
    const RL = resample(opts.left), RR = resample(opts.right);
    const sides = [mkSide(RL, RR, waterY, seed * 2 + 1), mkSide(RR, RL, waterY, seed * 2 + 2)];
    for (const sd of sides) applyFalls(sd, falls, waterY);
    const hash = new SpatialHash(16);
    const dinos = [], groups = [], people = [], extraRocks = [];
    const propsGB = GB(), K = hi ? 1 : 0.62;

    // --- utilitaires de placement
    const fiOf = (sd, s) => clamp(s / sd.ds, 0, sd.N - 1.001);
    const P0 = { x: 0, y: 0, z: 0, yaw: 0, tyaw: 0, W: 0 };
    function at(sd, s, d) {
      const fi = fiOf(sd, s);
      const p = sidePoint(sd, fi, d);
      P0.x = p.x; P0.z = p.z;
      P0.y = heightAt(sd, fi, d, p.x, p.z);
      const i = Math.floor(fi);
      P0.yaw = Math.atan2(-sd.nnx[i], -sd.nnz[i]); // face à la rivière
      P0.tyaw = Math.atan2(sd.tx[i], sd.tz[i]);
      P0.W = lerpA(sd.wl, fi);
      return P0;
    }
    function addDino(key, sd, s, d, yaw, scale, extra) {
      const p = at(sd, s, d);
      const def = SPECIES[key];
      const dd = makeDino(ctx, key, scale * dinoScale, TT.rng((rand() * 1e9) | 0), true);
      dd.root.position.set(p.x, p.y, p.z);
      dd.root.rotation.y = yaw == null ? p.yaw : yaw;
      dd.root.updateMatrixWorld = cullableUpdate;
      group.add(dd.root);
      dd.cull2 = Math.pow(def.cull * (hi ? 1 : 0.7), 2);
      dd.slot = dinos.length % 4;
      dd.acc = 0;
      dd.home = { x: p.x, y: p.y, z: p.z, yaw: dd.root.rotation.y };
      dd.sideRef = sd;
      if (extra) Object.assign(dd, extra);
      hash.add(p.x, p.z, def.len * 0.5 * dd.sc + 2);
      dinos.push(dd);
      return dd;
    }
    const jit = (a) => (rand() * 2 - 1) * a;

    // --- scènes
    function placeScene(key, sd, s) {
      const n = (a, b) => Math.max(1, Math.round((a + rand() * (b - a)) * (hi ? 1 : 0.67)));
      switch (key) {
        case 'trex': {
          const dd = addDino('trex', sd, s, 6.5 + rand() * 3.5, null, 1.0 + rand() * 0.15);
          dd.root.rotation.y += jit(0.5);
          for (let k = 0; k < 3; k++) { const p = at(sd, s + (rand() < 0.5 ? -1 : 1) * (8 + rand() * 5), 5 + rand() * 6); extraRocks.push([sd, p.x, p.y, p.z, 1.0 + rand() * 1.0]); }
          break;
        }
        case 'diplo': {
          const c = n(2, 3);
          for (let k = 0; k < c; k++) {
            const sk = s + k * 26 - (c - 1) * 13, wade = k === 0 && rand() < 0.45, dd0 = wade ? -4 : 8 + rand() * 3;
            const p = at(sd, sk, dd0);
            addDino('diplo', sd, sk, dd0, p.yaw + (rand() < 0.5 ? 1 : -1) * (wade ? 1.4 : 0.9 + jit(0.3)), 0.9 + rand() * 0.2);
          }
          if (rand() < 0.7) { const p = at(sd, s + 8, 6); addDino('diplo', sd, s + 8, 6, p.yaw + 1.2, 0.42); }
          break;
        }
        case 'brachio': {
          const c = n(1, 2);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 18, 11); addDino('brachio', sd, s + k * 18, 10 + jit(2), p.yaw + jit(0.9), 0.95 + rand() * 0.15); }
          break;
        }
        case 'trike': {
          const c = n(2, 3);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 9, 4.6); addDino('trike', sd, s + k * 9 + jit(2), 4.6 + jit(0.6), p.yaw + jit(0.3), 0.85 + rand() * 0.25); }
          break;
        }
        case 'stego': {
          const c = n(1, 2);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 12, 9); addDino('stego', sd, s + k * 12, 6 + jit(1.5), p.yaw + (rand() < 0.5 ? 1 : -1) * (0.9 + jit(0.4)), 0.85 + rand() * 0.25); }
          break;
        }
        case 'ankylo': {
          const c = n(1, 2);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 9, 7); addDino('ankylo', sd, s + k * 9, 5 + jit(1.5), p.yaw + jit(1.0), 0.9 + rand() * 0.2); }
          break;
        }
        case 'para': {
          const c = n(3, 4);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 6, 7); addDino('para', sd, s + k * 6 + jit(1.5), 4 + rand() * 4, p.yaw + jit(0.8), 0.8 + rand() * 0.3); }
          break;
        }
        case 'raptor': {
          const c = n(3, 4);
          for (let k = 0; k < c; k++) { const p = at(sd, s + k * 3.5, 4); addDino('raptor', sd, s + k * 3.5 + jit(1), 2.5 + rand() * 3, p.yaw + jit(0.6), 1.0 + rand() * 0.2); }
          for (let k = 0; k < 3; k++) { const p = at(sd, s + jit(9), 8 + rand() * 3); extraRocks.push([sd, p.x, p.y, p.z, 1.0 + rand() * 1.2]); }
          break;
        }
        case 'spino': { const p = at(sd, s, -1.4); addDino('spino', sd, s, -1.4, p.yaw + jit(0.4), 0.9 + rand() * 0.15); break; }
        case 'pachy': {
          const p = at(sd, s, 5), ty = p.tyaw;
          const gap = 3.6;
          const a = addDino('pachy', sd, s - gap / 2, 5, ty, 1.1), b = addDino('pachy', sd, s + gap / 2, 5, ty + PI, 1.1);
          a.ph = b.ph = rand() * TAU;
          b.next = a.next = 2 + rand() * 2;
          a.pair = b; b.pair = a;
          break;
        }
        case 'galli': {
          const c = n(4, 6);
          const len = 110, d1 = 2.6, d2 = 7.5;
          const path = buildLoop(sd, s - len / 2, s + len / 2, d1, d2);
          const v = 7.5 + rand() * 2;
          for (let k = 0; k < c; k++) {
            addDino('galli', sd, s, 5, 0, 0.85 + rand() * 0.25, { path, pu: (k * 7 + jit(2) + path.L) % path.L, pv: v * (0.95 + rand() * 0.1), lat: jit(1.2), runPh: rand() * TAU });
          }
          break;
        }
        case 'compy': {
          const c = n(3, 5);
          for (let k = 0; k < c; k++) { const dd = addDino('compy', sd, s + jit(5), 1.5 + rand() * 3, rand() * TAU, 0.9 + rand() * 0.3); dd.wander = 1; }
          break;
        }
        case 'crocs': {
          const c = n(2, 3);
          for (let k = 0; k < c; k++) {
            const inWater = rand() < 0.55;
            const d = inWater ? -3 - rand() * 4 : 0.6 + rand() * 1.4;
            const p = at(sd, s + k * 8 + jit(2), d);
            const dd = addDino('croc', sd, s + k * 8, d, p.yaw + (inWater ? PI * 0.5 * (rand() < 0.5 ? 1 : -1) + jit(0.5) : jit(0.6)), 0.85 + rand() * 0.3);
            if (inWater) { dd.root.position.y = dd.home.y = p.W - 0.44 * dd.sc; dd.swim = 1; }
          }
          break;
        }
        case 'spect': placeSpectators(sd, s); break;
        case 'fisher': placeFishers(sd, s); break;
      }
    }
    // boucle de course (aller à d1, retour à d2) pour les gallimimus
    function buildLoop(sd, s0, s1, d1, d2) {
      const pts = [];
      const r = (d2 - d1) / 2, dm = (d1 + d2) / 2;
      for (let s = s0; s <= s1; s += 2) pts.push([s, d1]);
      for (let a = 0; a <= PI; a += PI / 8) pts.push([s1 + Math.sin(a) * r, dm - Math.cos(a) * r]);
      for (let s = s1; s >= s0; s -= 2) pts.push([s, d2]);
      for (let a = 0; a <= PI; a += PI / 8) pts.push([s0 - Math.sin(a) * r, dm + Math.cos(a) * r]);
      const X = [], Y = [], Z = [], C = [0];
      for (const [s, d] of pts) { const p = at(sd, s, d); X.push(p.x); Y.push(p.y); Z.push(p.z); }
      for (let k = 1; k < X.length; k++) C.push(C[k - 1] + Math.hypot(X[k] - X[k - 1], Z[k] - Z[k - 1]));
      for (const [s, d] of pts) { const p = at(sd, s, d); hash.add(p.x, p.z, 2.5); }
      return { X: new Float32Array(X), Y: new Float32Array(Y), Z: new Float32Array(Z), C: new Float32Array(C), L: C[C.length - 1], n: X.length };
    }

    // --- humains
    const SKIN = [0xffd6b8, 0xf2bf94, 0xd69a6c, 0xa86c48, 0x7a4e34, 0xffe2cc];
    const SHIRT = [0xff4a1c, 0x1f6bff, 0xffc200, 0x2fcc3f, 0xff3fa4, 0x8b3dff, 0x1ec8ff, 0xffffff, 0xff7a1a];
    const PANTS = [0x3a5aa8, 0x2a2a3a, 0x8a6a40, 0x4a7a3a, 0xc23a3a, 0x5a5a6a];
    const HAIR = [0x3a2418, 0x8a4a1e, 0xffc62e, 0x1a1414, 0xe8622a, 0x6a4a3a];
    const pick = (a) => a[(rand() * a.length) | 0];
    function addPerson(x, y, z, yaw, sc, o) {
      const p = { x, y, z, yaw, sc, sit: o.sit || 0, mode: o.mode || 'cheer', ph: rand() * TAU, hair: o.hair == null ? (rand() < 0.45 ? 0 : rand() < 0.5 ? 1 : 2) : o.hair,
        skin: pick(SKIN), shirt: pick(SHIRT), pants: pick(PANTS), haircol: pick(HAIR), hatcol: pick([0xf2e2a0, 0xff8a3a, 0x3aa8ff, 0xffffff]), flag: o.flag || 0, sign: o.sign == null ? -1 : o.sign, kid: sc < 0.8, hk: null, sg: null };
      people.push(p);
      hash.add(x, z, 0.6);
      return p;
    }
    function placeSpectators(sd, s) {
      const len = 22, gi = groups.length;
      const g = { fish: false, cx: 0.5, cy: 0.5, cz: 0.5, i0: people.length, n: 0, e: 0.001, cool: 0.5, cheering: false, act: false, pos: new V3() };
      // barrière en bois
      for (let k = 0; k <= 10; k++) {
        const p = at(sd, s - len / 2 + k * (len / 10), 2.2);
        gpiece(propsGB, cylG(6), M([p.x, p.y - 0.3, p.z], null, [0.07, 1.35, 0.07]), 0x8a5a32, 0, 0.025);
      }
      for (const yy of [0.45, 0.85]) {
        for (let k = 0; k < 10; k++) {
          const a = at(sd, s - len / 2 + k * (len / 10), 2.2), ax = a.x, ay = a.y, az = a.z;
          const b = at(sd, s - len / 2 + (k + 1) * (len / 10), 2.2);
          const dx = b.x - ax, dy = b.y - ay, dz = b.z - az, L = Math.hypot(dx, dy, dz);
          gpiece(propsGB, unit('box', () => new THREE.BoxGeometry(1, 1, 1)), M([(ax + b.x) / 2, (ay + b.y) / 2 + yy, (az + b.z) / 2], qDir([dx / L, dy / L, dz / L], 0), [0.06, L + 0.1, 0.12]), 0xb07a44, 0, 0.02);
        }
      }
      // mâts + guirlande de fanions
      const e0 = at(sd, s - len / 2 - 1, 3), x0 = e0.x, y0 = e0.y, z0 = e0.z;
      const e1 = at(sd, s + len / 2 + 1, 3), x1 = e1.x, y1 = e1.y, z1 = e1.z;
      for (const [x, y, z] of [[x0, y0, z0], [x1, y1, z1]]) gpiece(propsGB, cylG(6), M([x, y - 0.3, z], null, [0.08, 4.0, 0.08]), 0xe8e0d0, 0, 0.025);
      const NF = 16, cols = [0xff4a1c, 0xffd23f, 0x2fcc3f, 0x1f6bff, 0xff3fa4, 0xffffff];
      for (let k = 0; k < NF; k++) {
        const t0 = k / NF, t1 = (k + 0.75) / NF;
        const sag = (t) => -1.1 * 4 * t * (1 - t);
        const ax = lerp(x0, x1, t0), az = lerp(z0, z1, t0), ay = lerp(y0, y1, t0) + 3.6 + sag(t0);
        const bx = lerp(x0, x1, t1), bz = lerp(z0, z1, t1), by = lerp(y0, y1, t1) + 3.6 + sag(t1);
        const v0 = propsGB.nv, i0 = propsGB.i.length;
        _c.set(cols[k % cols.length]);
        const sk = RIGID(0);
        const a = vert(propsGB, ax, ay, az, _c, sk, 0), b = vert(propsGB, bx, by, bz, _c, sk, 0), c = vert(propsGB, (ax + bx) / 2, (ay + by) / 2 - 0.5, (az + bz) / 2, _c, sk, 0);
        tri(propsGB, a, b, c, 0);
        pieceNormals(propsGB, v0, i0);
      }
      // banderole sur la barrière (atlas)
      const bm = at(sd, s, 2.05);
      banners.push({ x: bm.x, y: bm.y + 0.66, z: bm.z, yaw: bm.yaw, cell: gi % 4 });
      // spectateurs
      const cnt = Math.round((hi ? 12 : 8) + rand() * 4);
      let tries = 0;
      while (g.n < cnt && tries++ < 200) {
        const kid = rand() < 0.4;
        const ds = jit(len / 2 - 1), dd = kid ? 3.0 + rand() * 1.4 : 3.4 + rand() * 3.4;
        const p = at(sd, s + ds, dd);
        if (!hash.free(p.x, p.z, 0.55)) continue;
        const r = rand();
        addPerson(p.x, p.y, p.z, p.yaw + jit(0.35), kid ? 0.66 + rand() * 0.08 : 0.92 + rand() * 0.14, { mode: r < 0.5 ? 'cheer' : r < 0.75 ? 'clap' : 'flag', flag: r >= 0.75 ? 1 : 0, sign: !kid && rand() < 0.22 ? (rand() * 4) | 0 : -1 });
        g.n++;
      }
      const p = at(sd, s, 4.5);
      g.cx = p.x; g.cy = p.y + 1; g.cz = p.z; g.pos.set(g.cx, g.cy, g.cz);
      groups.push(g);
      hash.add(p.x, p.z, 14);
    }
    function placeFishers(sd, s) {
      const p = at(sd, s, 0.5), W = p.W, yaw = p.yaw;
      const deck = W + 0.65, cx = Math.sin(yaw), cz = Math.cos(yaw), px = Math.cos(yaw), pz = -Math.sin(yaw);
      // ponton
      for (let k = 0; k < 9; k++) {
        const t = -0.6 + k * 0.75;
        gpiece(propsGB, unit('box', () => new THREE.BoxGeometry(1, 1, 1)), M([p.x + cx * t, deck, p.z + cz * t], [0, yaw, 0], [2.1, 0.12, 0.62]), k % 2 ? 0xb07a44 : 0x9a6a3a, 0, 0.025);
      }
      for (const t of [0.2, 3.2, 5.6]) for (const side of [-1, 1]) gpiece(propsGB, cylG(6), M([p.x + cx * t + px * side * 0.95, W - 2.5, p.z + cz * t + pz * side * 0.95], null, [0.09, 3.2, 0.09]), 0x6a4a2a, 0, 0.02);
      const nf = rand() < 0.5 ? 2 : 1;
      groups.push({ fish: true, cx: p.x, cy: p.y, cz: p.z, i0: people.length, n: nf, e: 0.001, cool: 0.5, cheering: false, act: false, pos: new V3(p.x, p.y, p.z) });
      for (let f = 0; f < nf; f++) {
        const lat = nf === 2 ? (f ? 0.5 : -0.5) : 0;
        const fx = p.x + cx * 5.4 + px * lat, fz = p.z + cz * 5.4 + pz * lat;
        const sc = 0.95 + rand() * 0.1;
        addPerson(fx, deck + 0.06 - HIP * sc, fz, yaw, sc, { sit: 1, mode: 'fish', hair: 2 });
        // canne + ligne + bouchon
        const hx = fx + cx * 0.42 * sc, hz = fz + cz * 0.42 * sc, hy = deck + 0.06 - HIP * sc + 0.86 * sc;
        const side = lat || (rand() < 0.5 ? -0.4 : 0.4);
        const tx = hx + cx * 3.0 + px * side * 2, tz = hz + cz * 3.0 + pz * side * 2, ty = hy + 1.9;
        const dx = tx - hx, dy = ty - hy, dz = tz - hz, L = Math.hypot(dx, dy, dz);
        gpiece(propsGB, cylG(5), M([hx, hy, hz], qDir([dx / L, dy / L, dz / L]), [0.025, L, 0.025]), 0x5a3a22, 0, 0.012);
        const bx = tx + cx * 1.2, bz = tz + cz * 1.2;
        const ly = ty - W;
        gpiece(propsGB, cylG(3), M([bx, W, bz], qDir([(tx - bx) / ly, 1, (tz - bz) / ly]), [0.008, Math.hypot(tx - bx, ly, tz - bz), 0.008]), 0xf0f0f0, 0, 0);
        ell(propsGB, [bx, W + 0.05, bz], [0.09, 0.11, 0.09], null, 0xff3a2a, 0, 0.015, 0);
        ell(propsGB, [bx, W + 0.15, bz], [0.06, 0.06, 0.06], null, 0xffffff, 0, 0.012, 0);
      }
      // seau
      gpiece(propsGB, cylG(10), M([p.x + cx * 4.6 + px * 0.75, deck + 0.06, p.z + cz * 4.6 + pz * 0.75], null, [0.18, 0.32, 0.18]), 0x2f8fff, 0, 0.02);
      hash.add(p.x + cx * 2, p.z + cz * 2, 5);
    }
    const banners = [];

    // --- programme des scènes le long des deux rives
    const SLOT = 52;
    const slots = [];
    sides.forEach((sd, k) => {
      for (let s = 70 + k * SLOT * 0.5; s < sd.L - 70; s += SLOT) {
        const fi = fiOf(sd, s);
        let nearFall = false;
        if (sd.fallIdx) for (const f of sd.fallIdx) if (Math.abs(fi - f.i) * sd.ds < 50) nearFall = true;
        slots.push({ sd, k, s: s + jit(8), nearFall });
      }
    });
    slots.sort((a, b) => a.s - b.s);
    const placed = [];
    let queue = SCENES.slice();
    const fill = hi ? 0.62 : 0.42;
    let budget = Math.round(slots.length * fill), lastKey = [null, null];
    for (const sl of slots) {
      if (budget <= 0) break;
      if (sl.nearFall) continue;
      if (rand() > fill * 1.25) continue;
      let chosen = -1;
      for (let t = 0; t < Math.min(8, queue.length); t++) {
        const key = queue[t];
        if (key === lastKey[sl.k]) continue;
        let ok = true;
        for (const pl of placed) {
          if (pl.k !== sl.k || Math.abs(pl.s - sl.s) > 140) continue;
          if ((HUMAN[key] && DANGER[pl.key]) || (DANGER[key] && HUMAN[pl.key])) { ok = false; break; }
        }
        if (ok) { chosen = t; break; }
      }
      if (chosen < 0) continue;
      const key = queue.splice(chosen, 1)[0];
      if (!queue.length) queue = SCENES.slice();
      placeScene(key, sl.sd, sl.s);
      placed.push({ key, k: sl.k, s: sl.s });
      lastKey[sl.k] = key;
      budget--;
    }
    // ptéranodons : perchés sur les falaises des chutes + en vol au-dessus de la rivière
    sides.forEach((sd) => {
      if (!sd.fallIdx) return;
      for (const f of sd.fallIdx) {
        for (let k = 0; k < (hi ? 3 : 2); k++) {
          const s = (f.i + f.dirS * (4 + k * 5 + rand() * 3)) * sd.ds;
          const dd = addDino('ptero', sd, s, 3 + rand() * 2, null, 0.9 + rand() * 0.2);
          dd.root.rotation.y += jit(0.6);
          dd.perch = 1;
          extraRocks.push([sd, dd.root.position.x, dd.root.position.y - 0.5, dd.root.position.z, 1.4]);
        }
      }
    });
    // éboulis : pied des falaises (dans l'eau) et rebord supérieur
    sides.forEach((sd) => {
      for (let i = 0; i < sd.N; i += 1) {
        const g = sd.G[i], r = sd.R[i];
        if (g < 1.5 && r < 0.5) continue;
        const s = i * sd.ds;
        if (rand() < (g > 1.5 ? 0.55 : 0.25)) { const p = at(sd, s + jit(2), -1.2 - rand() * 3); extraRocks.push([sd, p.x, p.y, p.z, 1.2 + rand() * 1.8]); }
        if (rand() < (g > 1.5 ? 0.35 : 0.2)) { const p = at(sd, s + jit(2), 3 + rand() * 5); if (hash.free(p.x, p.z, 1.5)) extraRocks.push([sd, p.x, p.y, p.z, 0.8 + rand() * 1.5]); }
      }
    });
    const nFly = hi ? 7 : 4;
    for (let k = 0; k < nFly; k++) {
      const sd = sides[k % 2], s = ((k + 0.5) / nFly) * sd.L, fi = fiOf(sd, s);
      const i = Math.floor(fi), hw = sd.hw[i];
      const p = at(sd, s, -hw);
      const dd = addDino('ptero', sd, s, 2, 0, 0.9 + rand() * 0.25);
      dd.fly = { cx: p.x, cz: p.z, R: 22 + rand() * 26, h: p.W + 16 + rand() * 18, w: (rand() < 0.5 ? 1 : -1) * (8 + rand() * 3), a: rand() * TAU };
      dd.fly.w /= dd.fly.R;
      dd.flying = true;
      dd.cull2 = Math.pow(900, 2);
    }

    // ---------------------------------------------------------------------------
    // Terrain + flore, par tronçons
    // ---------------------------------------------------------------------------
    const chunks = [];
    const rowStep = hi ? 1 : 2, NC = OFFS.length;
    const floraK = (hi ? 1 : 0.45) * (opts.density == null ? 1 : opts.density);
    for (const sd of sides) {
      const rows = [];
      for (let i = 0; i < sd.N; i += rowStep) rows.push(i);
      if (rows[rows.length - 1] !== sd.N - 1) rows.push(sd.N - 1);
      const NR = rows.length;
      const X = new Float32Array(NR * NC), Y = new Float32Array(NR * NC), Z = new Float32Array(NR * NC);
      for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
        const g = sd.G[rows[r]];
        let d = OFFS[c];
        if (g > 0.8 && d > -1 && d < 4) d += 0.9 * vnoise2(rows[r] * 0.71, c * 1.37, sd.seed + 31) * sstep(0.8, 3, g); // face de falaise déchiquetée
        const p = sidePoint(sd, rows[r], d), o = r * NC + c;
        X[o] = p.x; Z[o] = p.z; Y[o] = heightAt(sd, rows[r], d, p.x, p.z);
      }
      // normales de grille (différences centrées), orientées vers le haut
      const NX = new Float32Array(NR * NC), NY = new Float32Array(NR * NC), NZ = new Float32Array(NR * NC);
      for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
        const o = r * NC + c, r0 = Math.max(0, r - 1) * NC + c, r1 = Math.min(NR - 1, r + 1) * NC + c, c0 = r * NC + Math.max(0, c - 1), c1 = r * NC + Math.min(NC - 1, c + 1);
        const ax = X[r1] - X[r0], ay = Y[r1] - Y[r0], az = Z[r1] - Z[r0], bx = X[c1] - X[c0], by = Y[c1] - Y[c0], bz = Z[c1] - Z[c0];
        let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
        const l = Math.hypot(nx, ny, nz) || 1;
        NX[o] = nx / l; NY[o] = ny / l; NZ[o] = nz / l;
      }
      const COL = new Float32Array(NR * NC * 3);
      for (let r = 0; r < NR; r++) for (let c = 0; c < NC; c++) {
        const o = r * NC + c;
        terrainColor(sd, rows[r], OFFS[c], Y[o], NY[o], X[o], Z[o], _c);
        COL[o * 3] = _c.r * COLOR_K; COL[o * 3 + 1] = _c.g * COLOR_K; COL[o * 3 + 2] = _c.b * COLOR_K;
      }
      // sens d'enroulement : la face doit regarder vers le haut
      const o00 = (NR >> 1) * NC + 8, o01 = o00 + 1, o10 = o00 + NC;
      const ux = X[o01] - X[o00], uz = Z[o01] - Z[o00], vx = X[o10] - X[o00], vz = Z[o10] - Z[o00];
      const upABE = uz * vx - ux * vz > 0;
      const rowsPerChunk = Math.max(2, Math.round(CHUNK / rowStep));
      for (let r0 = 0; r0 < NR - 1; r0 += rowsPerChunk) {
        const r1 = Math.min(NR - 1, r0 + rowsPerChunk), nr = r1 - r0 + 1;
        const pos = new Float32Array(nr * NC * 3), nor = new Float32Array(nr * NC * 3), col = new Float32Array(nr * NC * 3);
        for (let r = 0; r < nr; r++) for (let c = 0; c < NC; c++) {
          const o = (r0 + r) * NC + c, q = (r * NC + c) * 3;
          pos[q] = X[o]; pos[q + 1] = Y[o]; pos[q + 2] = Z[o];
          nor[q] = NX[o]; nor[q + 1] = NY[o]; nor[q + 2] = NZ[o];
          col[q] = COL[o * 3]; col[q + 1] = COL[o * 3 + 1]; col[q + 2] = COL[o * 3 + 2];
        }
        const idx = [];
        for (let r = 0; r < nr - 1; r++) for (let c = 0; c < NC - 1; c++) {
          const a = r * NC + c, b = a + 1, d = a + NC, e = d + 1;
          if (upABE) idx.push(a, b, e, a, e, d); else idx.push(a, e, b, a, d, e);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setIndex(idx);
        g.computeBoundingSphere();
        ctx.geo(g);
        if (!ctx.matTerrain) ctx.matTerrain = ctx.toonVC();
        const mesh = new THREE.Mesh(g, ctx.matTerrain);
        const cg = new THREE.Group();
        cg.add(mesh);
        group.add(cg);
        const bs = g.boundingSphere;
        // points de rive du tronçon (distance caméra → tronçon = distance au point de rive le plus proche)
        const pts = new Float32Array(8 * 3);
        for (let k = 0; k < 8; k++) { const rr = r0 + Math.round(((r1 - r0) * k) / 7), o = rr * NC + 6; pts[k * 3] = X[o]; pts[k * 3 + 1] = Y[o]; pts[k * 3 + 2] = Z[o]; }
        chunks.push({ group: cg, sphere: new THREE.Sphere(bs.center.clone(), bs.radius + 15), items: [], sd, i0: rows[r0], i1: rows[r1], pts });
      }
    }
    // flore instanciée par tronçon
    const _fm = new THREE.Matrix4(), _fq = new THREE.Quaternion(), _fe = new THREE.Euler(), _fp = new V3(), _fs = new V3();
    const occ = new SpatialHash(8);
    for (const ch of chunks) {
      const sd = ch.sd, sA = ch.i0 * sd.ds, sB = ch.i1 * sd.ds;
      const lists = {};
      const put = (key, x, y, z, sc, yaw, tilt, d) => {
        _fe.set(tilt ? jit(0.08) : 0, yaw, tilt ? jit(0.08) : 0);
        _fq.setFromEuler(_fe);
        _fm.compose(_fp.set(x, y, z), _fq, _fs.set(sc, sc * (0.9 + rand() * 0.2), sc));
        (lists[key] || (lists[key] = [])).push({ d, m: _fm.elements.slice() });
      };
      for (const band of BANDS) {
        const area = (sB - sA) * (band.d1 - band.d0);
        for (const key in band.t) {
          const cnt = Math.round(band.t[key] * area / 100 * floraK);
          const rr = FLORA_R[key], big = rr > 1.1;
          for (let k = 0; k < cnt; k++) {
            const s = sA + rand() * (sB - sA), d = band.d0 + Math.pow(rand(), 1.15) * (band.d1 - band.d0);
            const fi = fiOf(sd, s), p = sidePoint(sd, fi, d), x = p.x, z = p.z;
            if (!hash.free(x, z, rr * 0.7)) continue;
            if (big && !occ.free(x, z, rr * 0.8)) continue;
            const y = heightAt(sd, fi, d, x, z);
            if (y < lerpA(sd.wl, fi) + 0.15) continue;
            const sr = FLORA_S[key];
            put(key, x, y - 0.12, z, sr[0] + rand() * (sr[1] - sr[0]), rand() * TAU, key !== 'rock', d);
            if (big) occ.add(x, z, rr * 0.8);
          }
        }
      }
      for (const r of extraRocks) {
        if (r[0] !== sd) continue;
        const fi = r[5] == null ? (r[5] = nearestIdx(sd, r[1], r[3])[0]) : r[5];
        if (fi < ch.i0 || fi > ch.i1) continue;
        put('rock', r[1], r[2] - 0.25, r[3], r[4], rand() * TAU, false, 0);
      }
      // instances triées par distance à l'eau : le LOD proche (géométrie détaillée) ne dessine que le premier
      // rang (d < FRONT_D, préfixe de A) ; le LOD lointain lit un tampon B en ordre inverse (arrière-plan d'abord).
      for (const key in lists) {
        const L = lists[key].sort((a, b) => a.d - b.d), n = L.length;
        let nF = 0;
        while (nF < n && L[nF].d < FRONT_D) nF++;
        const A = new Float32Array(n * 16), Bm = new Float32Array(n * 16);
        for (let k = 0; k < n; k++) { A.set(L[k].m, k * 16); Bm.set(L[n - 1 - k].m, k * 16); }
        const G = floraGeo(ctx, key, hi), Gf = hi ? floraGeo(ctx, key, false) : null;
        const mkIM = (geo, mat, arr, tag) => {
          const im = new THREE.InstancedMesh(geo, mat, n);
          im.userData.key = key + tag;
          im.instanceMatrix.array.set(arr);
          im.frustumCulled = false;
          ch.group.add(im);
          return im;
        };
        const it = { near: mkIM(G.geo, G.mat, A, ''), far: null, hull: null, hullF: null, minor: MINOR[key] || 0, n, nF };
        if (Gf) it.far = mkIM(Gf.geo, Gf.mat, Bm, ':far');
        if (G.hull && hi) { it.hull = mkIM(G.hull, G.hmat, A, ':ink'); it.hull.instanceMatrix = it.near.instanceMatrix; }
        if (Gf && Gf.hull && BIGTREE[key]) { it.hullF = mkIM(Gf.hull, Gf.hmat, Bm, ':inkfar'); it.hullF.instanceMatrix = it.far.instanceMatrix; }
        ch.items.push(it);
      }
      ch.cx = ch.sphere.center.x; ch.cy = ch.sphere.center.y; ch.cz = ch.sphere.center.z; ch.r = ch.sphere.radius;
    }

    // ---------------------------------------------------------------------------
    // Arrière-plan : volcans et montagnes lointaines
    // ---------------------------------------------------------------------------
    const bgGB = GB();
    // point lointain : repoussé vers l'extérieur tant qu'il est trop près d'une rive (méandres)
    const farSpot = (sd, s, d0, clear) => {
      let d = d0, p = null;
      for (let it = 0; it < 8; it++) {
        p = at(sd, s, d);
        let md = Infinity;
        for (const o of sides) for (let i = 0; i < o.N; i += 6) md = Math.min(md, Math.hypot(o.px[i] - p.x, o.pz[i] - p.z));
        if (md > clear) break;
        d += 120;
      }
      return { x: p.x, y: Math.min(p.y, lerpA(sd.wl, fiOf(sd, s)) + 25), z: p.z };
    };
    sides.forEach((sd, k) => {
      const spots = k === 0 ? [0.3, 0.78] : [0.55];
      for (const t of spots) {
        const H = 150 + rand() * 60, R = H * 1.25;
        const p = farSpot(sd, t * sd.L, 560 + rand() * 160, 380 + R);
        const lava = new THREE.Color(0xff5a1c), rk = new THREE.Color(0x7a6a5c), rk2 = new THREE.Color(0x5a4c44), gr = new THREE.Color(0x4f8a3a);
        gpiece(bgGB, unit('volc', () => new THREE.CylinderGeometry(0.18, 1, 1, 20, 6, true).translate(0, 0.5, 0)), M([p.x, p.y - 10, p.z], [0, rand() * TAU, 0], [R, H, R]), (lx, ly, lz, x, y, z, o) => {
          const a = Math.atan2(lz, lx);
          o.copy(gr).lerp(rk, sstep(0.25, 0.55, ly)).lerp(rk2, sstep(0.7, 0.95, ly) * 0.6);
          if (ly > 0.6 && Math.sin(a * 5) > 0.8 - (ly - 0.6) * 1.5) o.lerp(lava, sstep(0.6, 0.9, ly));
        }, 0, 1.5);
        for (let q = 0; q < 7; q++) ell(bgGB, [p.x + jit(15) + q * 6, p.y - 10 + H + 15 + q * 16, p.z + jit(15)], [16 + q * 4, 12 + q * 3, 16 + q * 4], null, q < 2 ? 0x8a8078 : 0xd8d0c8, 0, 1.2, 0);
      }
      for (let q = 0; q < 5; q++) {
        const H = 60 + rand() * 70, R = H * (1.4 + rand() * 0.5);
        const p = farSpot(sd, ((q + 0.5) / 5) * sd.L, 450 + rand() * 300, 320 + R);
        gpiece(bgGB, coneG(9), M([p.x, p.y - 8, p.z], [0, rand() * TAU, 0], [R, H, R]), grad(0x4a8a3a, 0x8a9a7a, 1, 0.2, 1), 0, 1.4);
      }
    });
    const bg = gbFinish(ctx, bgGB, false);
    const bgMesh = new THREE.Mesh(bg.geo, ctx.matDino);
    group.add(bgMesh);
    if (bg.hull) group.add(new THREE.Mesh(bg.hull, ctx.matInk));

    // ---------------------------------------------------------------------------
    // Accessoires (barrières, pontons, cannes) + banderoles + humains instanciés
    // ---------------------------------------------------------------------------
    if (propsGB.nv) {
      const pr = gbFinish(ctx, propsGB, false);
      if (!ctx.matDS) ctx.matDS = ctx.toonVC({ side: THREE.DoubleSide });
      group.add(new THREE.Mesh(pr.geo, ctx.matDS));
      if (pr.hull) group.add(new THREE.Mesh(pr.hull, ctx.matInk));
    }
    const atlas = (banners.length || people.some((p) => p.sign >= 0)) ? messageAtlas(ctx) : null;
    if (banners.length) {
      const pos = [], uv = [], idx = [];
      banners.forEach((b, k) => {
        const cx = Math.cos(b.yaw), cz = -Math.sin(b.yaw), fx = Math.sin(b.yaw) * 0.08, fz = Math.cos(b.yaw) * 0.08;
        const u0 = (b.cell % 2) * 0.5, v0 = 1 - Math.floor(b.cell / 2) * 0.5 - 0.5;
        const w = 2.6, h = 0.62;
        const base = pos.length / 3;
        for (const [sx, sy, u, v] of [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]]) {
          pos.push(b.x + cx * sx * w / 2 + fx, b.y + sy * h / 2, b.z + cz * sx * w / 2 + fz);
          uv.push(u0 + u * 0.5, v0 + v * 0.5);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      ctx.geo(g);
      group.add(new THREE.Mesh(g, ctx.reg(new THREE.MeshBasicMaterial({ map: atlas, side: THREE.DoubleSide }))));
    }
    const crowd = buildCrowd(ctx, people, groups, group, atlas, hi);

    // ---------------------------------------------------------------------------
    // Mise à jour
    // ---------------------------------------------------------------------------
    const _pm = new THREE.Matrix4(), _fr = new THREE.Frustum();
    const lastEmit = {};
    let frame = 0, disposed = false;
    const roarEv = { position: null, species: '' }, cheerEv = { position: null, intensity: 0 };
    const chunkFar = hi ? 950 : 700, hullFar = hi ? 150 : 0, hullFarFar = hi ? 320 : 0, underFar = hi ? 220 : 150, minorFar = hi ? 420 : 300, lodNear = 130, dinoHull2 = Math.pow(hi ? 110 : 60, 2), dinoNear2 = Math.pow(hi ? 115 : 70, 2);
    let camRef = null, timeRef = 0;
    function emitRoar(d) {
      if (!camRef) return;
      const sp = d.def.roar || d.key;
      const p = d.root.position, c = camRef.position;
      if ((p.x - c.x) ** 2 + (p.z - c.z) ** 2 > 260 * 260) return;
      if (timeRef - (lastEmit[sp] || -99) < 3) return;
      lastEmit[sp] = timeRef;
      roarEv.position = p; roarEv.species = sp;
      TT.emit('dinoRoar', roarEv);
    }
    for (const d of dinos) {
      if (d.def.act === 'roar' || (Array.isArray(d.def.act) && d.def.act.indexOf('roar') >= 0) || d.def.act === 'honk' || (Array.isArray(d.def.act) && d.def.act.indexOf('honk') >= 0))
        d.onAct = (dd, a) => { if (a === ACTIONS.roar || a === ACTIONS.honk) emitRoar(dd); };
      if (d.wander) d.onAct = (dd) => {
        const h = dd.home, p = dd.root.position;
        const far = (p.x - h.x) ** 2 + (p.z - h.z) ** 2 > 16;
        dd.root.rotation.y = far ? Math.atan2(h.x - p.x, h.z - p.z) + jit(0.4) : dd.root.rotation.y + jit(1.2);
      };
      if (d.key === 'trex') d.next = 4 + d.rand() * 10;
    }
    function nearest(d, racers, range) {
      let best = null, bd = range * range;
      const p = d.root.position;
      for (let i = 0; i < racers.length; i++) {
        const r = racers[i], sp = r && r.ski && r.ski.position;
        if (!sp) continue;
        const dd = (sp.x - p.x) ** 2 + (sp.z - p.z) ** 2 * 1 + (r.isPlayer ? -400 : 0);
        if (dd < bd) { bd = dd; best = sp; }
      }
      d.tgtD2 = best ? bd : 1e9;
      return best;
    }
    const RACERS0 = [];
    function update(dt, time, camera, racers) {
      if (disposed || !camera) return;
      dt = dt > 0 ? Math.min(dt, 0.1) : 0;
      racers = racers || RACERS0;
      frame++;
      camRef = camera; timeRef = time;
      ctx.uTime.value = time;
      _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _fr.setFromProjectionMatrix(_pm);
      const cp = camera.position;
      for (let i = 0; i < chunks.length; i++) {
        const ch = chunks[i];
        const P = ch.pts;
        let d2 = Infinity;
        for (let k = 0; k < 24; k += 3) { const q = (P[k] - cp.x) ** 2 + (P[k + 1] - cp.y) ** 2 + (P[k + 2] - cp.z) ** 2; if (q < d2) d2 = q; }
        const dist = Math.sqrt(d2);
        const vis = dist < chunkFar && _fr.intersectsSphere(ch.sphere);
        ch.group.visible = vis;
        if (!vis) continue;
        const useNear = dist < lodNear;
        for (let k = 0; k < ch.items.length; k++) {
          const it = ch.items[k];
          const show = it.minor === 1 ? dist < underFar : it.minor === 2 ? dist < minorFar : true;
          if (!it.far) {
            it.near.visible = show;
            if (it.hull) it.hull.visible = show && dist < hullFar;
            continue;
          }
          const nN = useNear ? it.nF : 0, nFar = it.n - nN;
          it.near.visible = show && nN > 0;
          it.near.count = nN;
          it.far.visible = show && nFar > 0;
          it.far.count = nFar;
          if (it.hull) { it.hull.visible = it.near.visible && dist < hullFar; it.hull.count = nN; }
          if (it.hullF) { it.hullF.visible = it.far.visible && dist < hullFarFar; it.hullF.count = nFar; }
        }
      }
      for (let i = 0; i < dinos.length; i++) {
        const d = dinos[i], R = d.root;
        if (d.path) advancePath(d, dt);
        else if (d.fly) advanceFly(d, dt, time);
        const dx = R.position.x - cp.x, dz = R.position.z - cp.z, dd2 = dx * dx + dz * dz;
        const vis = dd2 < d.cull2;
        R.visible = vis;
        if (!vis) { d.acc = 0; continue; }
        const near = !d.lo || dd2 < dinoNear2;
        d.mesh.visible = near;
        if (d.lo) d.lo.visible = !near;
        if (d.hull) d.hull.visible = near && dd2 < dinoHull2;
        d.acc += dt;
        const every = dd2 < 14400 ? 1 : dd2 < 90000 ? 2 : 4;
        if ((frame + d.slot) % every) continue;
        const tg = nearest(d, racers, 95);
        if (d.key === 'trex' && tg && d.tgtD2 < 75 * 75 && d.cool <= 0 && !d.act) { startAct(d, 'roar'); d.cool = 11 + d.rand() * 8; }
        else if (d.key === 'raptor' && tg && d.tgtD2 < 40 * 40 && d.cool <= 0) { emitRoar(d); d.cool = 9 + d.rand() * 6; }
        else if (d.key === 'croc' && d.act === null && d.next < 0.05 && tg && d.tgtD2 < 50 * 50) { emitRoar(d); }
        else if (d.key === 'ptero' && d.fly && d.cool <= 0 && dd2 < 3600) { emitRoar(d); d.cool = 14 + d.rand() * 8; }
        if (d.pair && d.act === null && d.pair.act === null && d.next < 0 && d.pair.next < 0) { startAct(d.pair, 'headbutt'); d.pair.actDur = d.actDur = 2.4; startAct(d, 'headbutt'); d.actDur = d.pair.actDur; }
        if (d.isPtero) animPtero(d, d.acc, time, tg);
        else animDino(d, d.acc, time, tg);
        if (d.wander && d.act === ACTIONS.hop) { const u = d.actT / d.actDur; if (u > 0.3 && u < 0.82) { const sp = 2.2 * d.acc; R.position.x += Math.sin(R.rotation.y) * sp; R.position.z += Math.cos(R.rotation.y) * sp; } }
        if (d.swim) R.position.y = d.home.y + Math.sin(time * 0.8 + d.ph) * 0.03;
        d.acc = 0;
      }
      crowd.update(dt, time, cp, racers, cheer);
    }
    function cheer(g, intensity) {
      if (timeRef - (lastEmit.crowd || -99) < 1.5) return;
      lastEmit.crowd = timeRef;
      cheerEv.position = g.pos; cheerEv.intensity = intensity;
      TT.emit('crowdCheer', cheerEv);
    }
    function advancePath(d, dt) {
      const P = d.path;
      d.pu = (d.pu + d.pv * dt) % P.L;
      let k = d.pk || 0;
      while (k < P.n - 2 && P.C[k + 1] < d.pu) k++;
      while (k > 0 && P.C[k] > d.pu) k--;
      d.pk = k;
      const f = clamp((d.pu - P.C[k]) / (P.C[k + 1] - P.C[k] || 1), 0, 1);
      const dx = P.X[k + 1] - P.X[k], dz = P.Z[k + 1] - P.Z[k], l = Math.sqrt(dx * dx + dz * dz) || 1;
      const R = d.root;
      R.position.set(lerp(P.X[k], P.X[k + 1], f) + (dz / l) * d.lat, lerp(P.Y[k], P.Y[k + 1], f), lerp(P.Z[k], P.Z[k + 1], f) - (dx / l) * d.lat);
      const yaw = Math.atan2(dx, dz);
      R.rotation.y = R.rotation.y + TT.wrapAngle(yaw - R.rotation.y) * Math.min(1, dt * 6);
      d.runPh += (d.pv * dt) / (1.9 * d.sc) * PI;
    }
    function advanceFly(d, dt, t) {
      const F = d.fly, R = d.root;
      F.a += F.w * dt;
      const ca = Math.cos(F.a), sa = Math.sin(F.a), sg = F.w > 0 ? 1 : -1;
      R.position.set(F.cx + ca * F.R, F.h + Math.sin(F.a * 2 + d.ph) * 2.5, F.cz + sa * F.R);
      R.rotation.y = Math.atan2(-sa * sg, ca * sg);
      R.rotation.z = -0.35 * sg;
      R.rotation.x = -Math.cos(F.a * 2 + d.ph) * 0.1;
    }

    const handle = {
      group, dinos, groups, people, sides, chunks,
      update,
      // hauteur du terrain des berges (debug / placement externe) : side 0 = gauche, 1 = droite
      groundAt(side, s, d) { const sd = sides[side]; const fi = fiOf(sd, s); const p = sidePoint(sd, fi, d); return heightAt(sd, fi, d, p.x, p.z); },
      stats() {
        const st = { dinos: dinos.length, species: {}, people: people.length, chunks: chunks.length, instances: 0 };
        for (const d of dinos) st.species[d.key] = (st.species[d.key] || 0) + 1;
        for (const ch of chunks) ch.group.traverse((o) => { if (o.isInstancedMesh && !o.userData.isOutline) st.instances += o.count; });
        return st;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (group.parent) group.parent.remove(group);
        group.traverse((o) => { if (o.isSkinnedMesh && o.skeleton) o.skeleton.dispose(); if (o.isInstancedMesh && o.dispose) o.dispose(); });
        ctx.dispose();
        dinos.length = 0; chunks.length = 0;
      },
    };
    return handle;
  }
  // updateMatrixWorld qui saute les sous-arbres invisibles (squelettes des dinosaures lointains)
  function cullableUpdate(force) {
    if (!this.visible) return;
    THREE.Object3D.prototype.updateMatrixWorld.call(this, force);
  }

  // ---------------------------------------------------------------------------
  // Foule instanciée (spectateurs + pêcheurs) : seuls les groupes proches de la caméra sont « tassés »
  // en tête des InstancedMesh (count réduit) — coût nul quand aucun groupe n'est à portée.
  // ---------------------------------------------------------------------------
  function buildCrowd(ctx, people, groups, group, atlas, hi) {
    const parts = {}, list = [];
    const mk = (key, count, withHull) => {
      if (!count) return null;
      const G = ctx.once('pp:' + key, () => { const gb = GB(); PEOPLE_PARTS[key](gb); return gbFinish(ctx, gb, false); });
      if (!ctx.matPeople) ctx.matPeople = ctx.toonVC();
      if (!ctx.matPeopleDS) ctx.matPeopleDS = ctx.toonVC({ side: THREE.DoubleSide });
      const im = new THREE.InstancedMesh(G.geo, key === 'flag' ? ctx.matPeopleDS : ctx.matPeople, count);
      im.userData.key = 'p:' + key;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.count = 0;
      im.setColorAt(0, _c.set(0xffffff));
      group.add(im);
      let h = null;
      if (withHull && G.hull && hi) {
        h = new THREE.InstancedMesh(G.hull, ctx.matInk, count);
        h.instanceMatrix = im.instanceMatrix;
        h.frustumCulled = false;
        h.userData.isOutline = true;
        h.count = 0;
        group.add(h);
      }
      const P = { im, h, n: 0 };
      list.push(P);
      return (parts[key] = P);
    };
    const n = people.length;
    const cnt = (f) => people.filter(f).length;
    mk('legs', n, true); mk('torso', n, true); mk('head', n, true); mk('arm', n * 2, true);
    mk('hairA', cnt((p) => p.hair === 0), true); mk('hairB', cnt((p) => p.hair === 1), true); mk('hat', cnt((p) => p.hair === 2), true); mk('flag', cnt((p) => p.flag), false);
    for (let c = 0; c < 4; c++) {
      const k = cnt((p) => p.sign === c);
      if (!k || !atlas) continue;
      const g = new THREE.PlaneGeometry(0.78, 0.42);
      const uv = g.attributes.uv;
      for (let q = 0; q < uv.count; q++) uv.setXY(q, (c % 2) * 0.5 + uv.getX(q) * 0.5, 0.5 - Math.floor(c / 2) * 0.5 + uv.getY(q) * 0.5);
      g.translate(0, 1.76, 0.12);
      ctx.geo(g);
      if (!ctx.matSign) ctx.matSign = ctx.reg(new THREE.MeshBasicMaterial({ map: atlas, side: THREE.DoubleSide }));
      const im = new THREE.InstancedMesh(g, ctx.matSign, k);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.count = 0;
      group.add(im);
      const P = { im, h: null, n: 0 };
      list.push(P);
      parts['sign' + c] = P;
    }
    for (const p of people) { p.hk = parts[p.hair === 0 ? 'hairA' : p.hair === 1 ? 'hairB' : 'hat']; p.sg = p.sign >= 0 ? parts['sign' + p.sign] || null : null; }
    const _P = new THREE.Matrix4(), _A = new THREE.Matrix4(), _T = new THREE.Matrix4(), _R = new THREE.Matrix4(), _q2 = new THREE.Quaternion(), _e2 = new THREE.Euler(), _p2 = new V3(), _s2 = new V3();
    const FLAGC = [0xff4a1c, 0xffd23f, 0x1f6bff, 0x2fcc3f, 0xff3fa4];
    // écrit la personne p dans les emplacements courants (colors = true : réécrit aussi les couleurs)
    const W = { jump: 0.5, raise: 0.5, spread: 0.5, t: 0.5, clap: false, colors: false };
    function writePerson(p) {
      const jump = W.jump, raise = W.raise, spread = W.spread, clap = W.clap, t = W.t, colors = W.colors;
      const iA = parts.legs.n++;
      parts.torso.n++; parts.head.n++;
      const iArm = parts.arm.n; parts.arm.n += 2;
      const iH = p.hk.n++;
      _p2.set(p.x, p.y + jump, p.z);
      _q2.setFromEuler(_e2.set(0, p.yaw, 0));
      _P.compose(_p2, _q2, _s2.setScalar(p.sc));
      parts.torso.im.setMatrixAt(iA, _P);
      parts.head.im.setMatrixAt(iA, _P);
      p.hk.im.setMatrixAt(iH, _P);
      if (p.sit) {
        _T.makeTranslation(0, HIP, 0).multiply(_A.makeRotationX(-1.3)).multiply(_R.makeTranslation(0, -HIP, 0));
        _A.multiplyMatrices(_P, _T);
        parts.legs.im.setMatrixAt(iA, _A);
      } else parts.legs.im.setMatrixAt(iA, _P);
      let iF = -1;
      if (p.flag) iF = parts.flag.n++;
      for (let k = 0; k < 2; k++) {
        const sx = k ? -1 : 1;
        const rz = sx * (spread + (clap ? -Math.abs(Math.sin(t * 13 + p.ph)) * 0.45 : 0));
        _q2.setFromEuler(_e2.set(-raise - (k && p.flag ? 0.25 : 0), 0, rz, 'XYZ'));
        _T.compose(_p2.set(sx * SHO_X, SHO_Y, 0), _q2, _s2.set(1, 1, 1));
        _A.multiplyMatrices(_P, _T);
        parts.arm.im.setMatrixAt(iArm + k, _A);
        if (k === 1 && iF >= 0) parts.flag.im.setMatrixAt(iF, _A);
      }
      let iS = -1;
      if (p.sg) { iS = p.sg.n++; p.sg.im.setMatrixAt(iS, _P); }
      if (colors) {
        parts.legs.im.setColorAt(iA, _c.set(p.pants));
        parts.torso.im.setColorAt(iA, _c.set(p.mode === 'fish' ? 0x4a7a3a : p.shirt));
        parts.head.im.setColorAt(iA, _c.set(p.skin));
        parts.arm.im.setColorAt(iArm, _c.set(p.skin));
        parts.arm.im.setColorAt(iArm + 1, _c);
        p.hk.im.setColorAt(iH, _c.set(p.hair === 2 ? p.hatcol : p.haircol));
        if (iF >= 0) parts.flag.im.setColorAt(iF, _c.set(FLAGC[p.ph * 10 % 5 | 0]));
      }
    }
    let sig = -1;
    return {
      update(dt, t, cp, racers, cheer) {
        // excitation + évènements (tous les groupes de spectateurs)
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          if (g.fish) continue;
          let md = 1e9, pl = false;
          for (let i = 0; i < racers.length; i++) {
            const r = racers[i], sp = r && r.ski && r.ski.position;
            if (!sp) continue;
            const ex = sp.x - g.cx, ez = sp.z - g.cz, d = Math.sqrt(ex * ex + ez * ez);
            if (d < md) { md = d; pl = !!r.isPlayer; }
          }
          const target = clamp(1 - (md - 30) / 60, 0, 1); // rivière très large : on acclame les jet skis à ~55 m
          g.e = TT.damp(g.e, target, target > g.e ? 3 : 0.8, dt);
          if (g.cool > 0) g.cool -= dt;
          if (g.e > 0.55 && !g.cheering && g.cool <= 0) { g.cheering = true; g.cool = 5; cheer(g, clamp(g.e * (pl ? 1 : 0.7), 0, 1)); }
          if (g.e < 0.3) g.cheering = false;
        }
        // groupes actifs (proches de la caméra) → tassés en tête
        let h = 0;
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          g.act = (g.cx - cp.x) ** 2 + (g.cz - cp.z) ** 2 < 240 * 240;
          if (g.act) h = (Math.imul(h ^ (gi + 1), 2654435761) + gi) | 0;
        }
        const colors = h !== sig;
        sig = h;
        for (let k = 0; k < list.length; k++) list[k].n = 0;
        for (let gi = 0; gi < groups.length; gi++) {
          const g = groups[gi];
          if (!g.act) continue;
          const e = g.e || 0;
          for (let k = g.i0; k < g.i0 + g.n; k++) {
            const p = people[k];
            W.t = t; W.colors = colors;
            if (p.mode === 'fish') { W.jump = 0; W.raise = 1.1; W.spread = 0.12; W.clap = false; writePerson(p); continue; }
            const kid = p.kid ? 1.25 : 1;
            const hop = Math.max(0, Math.sin(t * 7.5 * kid + p.ph));
            const jump = e * 0.32 * kid * hop * hop;
            let raise, spread, clap = false;
            if (p.sg) { raise = 2.9; spread = 0.2; }
            else if (p.mode === 'clap') { raise = lerp(0.12, 1.35, e); spread = lerp(0.12, 0.42, e); clap = e > 0.2; }
            else { raise = lerp(0.12, 2.75, e) + Math.sin(t * 9 + p.ph) * 0.3 * e; spread = lerp(0.12, 0.45, e); }
            W.jump = jump; W.raise = raise; W.spread = spread; W.clap = clap;
            writePerson(p);
          }
        }
        for (let k = 0; k < list.length; k++) {
          const P = list[k];
          P.im.count = P.n;
          if (P.h) P.h.count = P.n;
          if (P.n) { P.im.instanceMatrix.needsUpdate = true; if (colors && P.im.instanceColor) P.im.instanceColor.needsUpdate = true; }
        }
      },
    };
  }

  TT.Riverside = { build, SPECIES, FLORA_KEYS: Object.keys(FLORA), createDino, _ctx: makeCtx };
})();
