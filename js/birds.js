// TOUTATOUR — mouettes décoratives (aucun effet de jeu).
//
// API :
//   TT.Birds.init(scene)                       crée les mouettes (2 draw calls : corps toon + contour encré)
//   TT.Birds.update(dt, time, camera[, racers]) à chaque frame ; racers optionnel (sinon : joueur estimé depuis la
//                                              caméra + jet skis découverts via les événements 'land'/'launch'/'gate'…)
//   TT.Birds.setLevel(level)                   level = objet TT.Levels[i] ou index : 'storm' → vol bas, 'sunset' → dorées
//   TT.Birds.setRacers(racers)                 optionnel, alternative au 4e argument d'update
//   TT.Birds.setVisible(bool) / TT.Birds.root  groupe THREE contenant les 2 InstancedMesh
// Émet 'gullCall' { position } (Vector3 réutilisé : lire immédiatement) quand des mouettes sont à < 40 m de la caméra.
//
// Budget : ≤ 48 oiseaux, ~580 triangles/oiseau, 2 draw calls, animation des ailes (épaule + poignet), des pattes,
// de la tête et du poisson dans le vertex shader (attributs d'instance aBird/aBird2), zéro allocation par frame.
(function () {
  const TT = window.TT;
  if (!TT || !window.THREE) return;
  const P = TT.PALETTE;
  const TAU = Math.PI * 2;
  const V3 = THREE.Vector3;

  // ---------------------------------------------------------------------------
  // Couleurs (LinearEncoding : affichées telles quelles)
  // ---------------------------------------------------------------------------
  const COL = {
    white: 0xffffff,
    belly: 0xfbfbff,
    pearl: 0x646c82,      // dos / dessus des ailes, gris perle bleuté (≈ ×1.7 une fois éclairé)
    pearlDark: 0x4c5266,
    under: 0xf1f4fb,      // dessous des ailes
    black: 0x23202f,      // bouts d'ailes
    mirror: 0xffffff,     // « miroirs » blancs sur les bouts noirs
    beak: 0xffc21a,
    beakRed: 0xe8322a,
    leg: 0xff8a2a,
    pupil: 0x15121f,
    brow: 0x434a66,
    fishTop: 0xff8f1f,
    fishBelly: 0xffe36b,
  };

  // ---------------------------------------------------------------------------
  // Géométrie : une seule BufferGeometry non indexée, couleur par face (aplats nets), normales lissées par pièce.
  // aSkin = (côté aile −1/0/+1, poids segment externe 0..1, type de pièce, pas de contour)
  //   type : 0 corps · 1 aile · 2 patte · 3 tête · 4 poisson (dans le bec, porté par la tête)
  // ---------------------------------------------------------------------------
  const KIND = { body: 0, wing: 1, leg: 2, head: 3, fish: 4 };
  const pieces = [];
  const _c = new THREE.Color();

  function smoothNormals(g) {
    g.computeVertexNormals();
    const p = g.attributes.position.array, n = g.attributes.normal.array;
    const acc = new Map();
    const key = (i) => Math.round(p[i] * 2e4) + ',' + Math.round(p[i + 1] * 2e4) + ',' + Math.round(p[i + 2] * 2e4);
    for (let i = 0; i < p.length; i += 3) {
      const k = key(i);
      let a = acc.get(k);
      if (!a) acc.set(k, (a = [0, 0, 0]));
      a[0] += n[i]; a[1] += n[i + 1]; a[2] += n[i + 2];
    }
    for (let i = 0; i < p.length; i += 3) {
      const a = acc.get(key(i));
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      n[i] = a[0] / l; n[i + 1] = a[1] / l; n[i + 2] = a[2] / l;
    }
    return g;
  }

  // geo : géométrie déjà placée dans l'espace oiseau. colorFn(cx,cy,cz, nx,ny,nz, faceIndex) → hex.
  function addPiece(geo, kind, colorFn, opts) {
    opts = opts || {};
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (!opts.keepNormals) smoothNormals(g);
    const pos = g.attributes.position.array, nor = g.attributes.normal.array;
    const nv = pos.length / 3;
    const col = new Float32Array(nv * 3), skin = new Float32Array(nv * 4);
    for (let v = 0; v < nv; v += 3) {
      const i = v * 3;
      const cx = (pos[i] + pos[i + 3] + pos[i + 6]) / 3, cy = (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, cz = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
      let nx = nor[i] + nor[i + 3] + nor[i + 6], ny = nor[i + 1] + nor[i + 4] + nor[i + 7], nz = nor[i + 2] + nor[i + 5] + nor[i + 8];
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      _c.setHex(typeof colorFn === 'function' ? colorFn(cx, cy, cz, nx, ny, nz, v / 3) : colorFn);
      for (let k = 0; k < 3; k++) { col[(v + k) * 3] = _c.r; col[(v + k) * 3 + 1] = _c.g; col[(v + k) * 3 + 2] = _c.b; }
    }
    for (let v = 0; v < nv; v++) {
      const x = pos[v * 3];
      if (opts.skin) opts.skin(x, pos[v * 3 + 1], pos[v * 3 + 2], skin, v * 4);
      else { skin[v * 4] = 0; skin[v * 4 + 1] = 0; skin[v * 4 + 2] = kind; skin[v * 4 + 3] = opts.noInk ? 1 : 0; }
    }
    pieces.push({ pos, nor, col, skin });
  }

  const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new V3(), _p = new V3();
  function xf(g, x, y, z, rx, ry, rz, sx, sy, sz) {
    _e.set(rx || 0, ry || 0, rz || 0, 'YXZ');
    _q.setFromEuler(_e);
    _s.set(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz);
    _p.set(x, y, z);
    g.applyMatrix4(_m4.compose(_p, _q, _s));
    return g;
  }
  function eachVertex(g, fn) {
    const a = g.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) {
      _p.set(a[i], a[i + 1], a[i + 2]);
      fn(_p);
      a[i] = _p.x; a[i + 1] = _p.y; a[i + 2] = _p.z;
    }
    g.attributes.position.needsUpdate = true;
    return g;
  }

  // retourne les triangles (liste plate non indexée) dont la normale pointe vers le centre donné
  function orientOut(v, cx, cy, cz) {
    for (let i = 0; i < v.length; i += 9) {
      const ax = v[i], ay = v[i + 1], az = v[i + 2];
      const ux = v[i + 3] - ax, uy = v[i + 4] - ay, uz = v[i + 5] - az;
      const wx = v[i + 6] - ax, wy = v[i + 7] - ay, wz = v[i + 8] - az;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const gx = (v[i] + v[i + 3] + v[i + 6]) / 3 - cx, gy = (v[i + 1] + v[i + 4] + v[i + 7]) / 3 - cy, gz = (v[i + 2] + v[i + 5] + v[i + 8]) / 3 - cz;
      if (nx * gx + ny * gy + nz * gz < 0) for (let k = 0; k < 3; k++) { const t = v[i + 3 + k]; v[i + 3 + k] = v[i + 6 + k]; v[i + 6 + k] = t; }
    }
    return v;
  }

  // --- aile droite (side=+1) ou gauche (−1) : 8 stations × anneau de 5 points ---
  // [x, bord d'attaque z, bord de fuite z, épaisseur]
  const WING = [
    [0.0, -0.125, 0.150, 0.046],
    [0.21, -0.140, 0.150, 0.036],
    [0.38, -0.150, 0.118, 0.028],   // poignet
    [0.48, -0.128, 0.130, 0.021],
    [0.57, -0.108, 0.078, 0.017],
    [0.66, -0.084, 0.092, 0.013],
    [0.74, -0.054, 0.030, 0.009],
    [0.80, -0.008, 0.026, 0.004],
  ];
  const WING_Y = 0.06;
  const RING = [ // [u le long de la corde, y relatif à l'épaisseur]
    [0.0, 0.05], [0.24, 0.62], [0.82, 0.32], [1.0, 0.0], [0.42, -0.34],
  ];
  function wingColor(seg, k, top) {
    const black = seg >= 4;
    if (top) {
      if (black) return seg === 6 && k === 1 ? COL.mirror : COL.black;
      if (k === 2) return COL.white;                // liseré blanc du bord de fuite
      return COL.pearl;
    }
    return black ? (seg === 4 ? COL.pearlDark : COL.black) : COL.under;
  }
  function buildWing(side) {
    const ns = WING.length, nr = RING.length;
    const ring = [];
    for (let s = 0; s < ns; s++) {
      const [x, le, te, th] = WING[s];
      const pts = [];
      for (let k = 0; k < nr; k++) {
        const [u, yy] = RING[k];
        const camber = Math.sin(Math.PI * u) * th * 0.45;
        pts.push([x * side, WING_Y + yy * th + camber, le + (te - le) * u]);
      }
      ring.push(pts);
    }
    const pos = [], cols = [];
    const tri = (a, b, c, cent, hex) => {
      // orientation : normale vers l'extérieur de l'anneau
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const gx = (a[0] + b[0] + c[0]) / 3 - cent[0], gy = (a[1] + b[1] + c[1]) / 3 - cent[1], gz = (a[2] + b[2] + c[2]) / 3 - cent[2];
      if (nx * gx + ny * gy + nz * gz < 0) { const t = b; b = c; c = t; }
      pos.push(...a, ...b, ...c);
      cols.push(hex);
    };
    const centerOf = (s, shift) => {
      const [x, le, te] = WING[s];
      return [(x - shift) * side, WING_Y + 0.004, (le + te) / 2];
    };
    for (let s = 0; s < ns - 1; s++) {
      const c0 = centerOf(s, 0), c1 = centerOf(s + 1, 0);
      const cent = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2, (c0[2] + c1[2]) / 2];
      for (let k = 0; k < nr; k++) {
        const k2 = (k + 1) % nr;
        const top = k < 3;
        const hex = wingColor(s, k, top);
        const a = ring[s][k], b = ring[s][k2], c = ring[s + 1][k2], d = ring[s + 1][k];
        tri(a, b, c, cent, hex);
        tri(a, c, d, cent, hex);
      }
    }
    // capuchon de bout d'aile
    const last = ring[ns - 1], cl = centerOf(ns - 1, 0.03);
    for (let k = 1; k < nr - 1; k++) tri(last[0], last[k], last[k + 1], cl, COL.black);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    addPiece(g, KIND.wing, (cx, cy, cz, nx, ny, nz, f) => cols[f], {
      skin(x, y, z, out, o) {
        const ax = Math.abs(x);
        out[o] = side;
        out[o + 1] = TT.smoothstep(0.32, 0.44, ax);
        out[o + 2] = KIND.wing;
        out[o + 3] = 0;
      },
    });
  }

  function buildGeometry() {
    // corps : œuf allongé, pôles devant/derrière, queue effilée qui remonte
    {
      const g = new THREE.SphereGeometry(1, 9, 7);
      g.rotateX(Math.PI / 2);
      g.scale(0.125, 0.12, 0.29);
      eachVertex(g, (p) => {
        if (p.z > 0) {
          const t = p.z / 0.29, t2 = t * t;
          p.x *= 1 - 0.5 * t2;
          p.y = p.y * (1 - 0.58 * t2) + 0.03 * t2;
        } else {
          const t = -p.z / 0.29;
          p.y += 0.012 * t; // poitrail bombé vers le haut
        }
        if (p.y < 0) p.y *= 1.06;
      });
      addPiece(g, KIND.body, (cx, cy, cz, nx, ny, nz) => (ny > 0.5 && cz > -0.13 ? COL.pearl : cy > 0 ? COL.white : COL.belly));
    }
    // queue blanche
    {
      const g = new THREE.BoxGeometry(0.16, 0.022, 0.15);
      eachVertex(g, (p) => { if (p.z < 0) p.x *= 0.55; else p.x *= 1.08; });
      xf(g, 0, 0.04, 0.345, -0.12, 0, 0);
      addPiece(g, KIND.body, COL.white);
    }
    // tête ronde
    const HC = [0, 0.118, -0.265], HR = 0.108;
    {
      const g = new THREE.SphereGeometry(HR, 10, 7);
      g.scale(0.94, 0.96, 1.04);
      g.translate(HC[0], HC[1], HC[2]);
      addPiece(g, KIND.head, COL.white);
    }
    // yeux expressifs : globe blanc, grosse pupille (première couronne), reflet, sourcil
    for (const sd of [-1, 1]) {
      const dir = new V3(0.6 * sd, 0.32, -0.73).normalize();
      const er = 0.04;
      const g = new THREE.SphereGeometry(er, 8, 3, 0, TAU, 0, Math.PI * 0.6);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), dir));
      const c = new V3(HC[0], HC[1], HC[2]).addScaledVector(dir, HR * 0.86);
      g.translate(c.x, c.y, c.z);
      addPiece(g, KIND.head, (cx, cy, cz) => {
        _p.set(cx - c.x, cy - c.y, cz - c.z).normalize();
        return _p.dot(dir) > Math.cos(Math.PI * 0.6 / 3 + 0.02) ? COL.pupil : COL.white;
      });
      // reflet (sans contour)
      const hd = dir.clone().add(new V3(0.12 * sd, 0.5, -0.25)).normalize();
      const h = new THREE.CircleGeometry(0.0105, 5);
      h.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 0, 1), hd));
      const hp = c.clone().addScaledVector(hd, er * 1.03);
      h.translate(hp.x, hp.y, hp.z);
      addPiece(h, KIND.head, COL.white, { noInk: true, keepNormals: true });
      // sourcil (air malin : bout intérieur plus bas)
      const bd = new V3(0.5 * sd, 0.7, -0.52).normalize();
      const b = new THREE.BoxGeometry(0.06, 0.011, 0.02);
      const bp = new V3(HC[0], HC[1], HC[2]).addScaledVector(bd, HR * 1.0);
      xf(b, bp.x, bp.y, bp.z, -0.5, 0.75 * sd, -0.38 * sd);
      addPiece(b, KIND.head, COL.brow);
    }
    // bec jaune crochu avec point rouge sur la mandibule inférieure
    {
      const L = 0.175, z0 = -0.35;
      const g = new THREE.ConeGeometry(0.031, L, 6, 3, true);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -L / 2);
      eachVertex(g, (p) => {
        const t = -p.z / L;
        p.x *= 0.78;
        if (p.y < 0) p.y -= 0.007 * Math.sin(Math.PI * Math.min(1, t * 1.25)); // gonys
        p.y -= 0.024 * t * t * t; // crochet
        p.z += z0;
        p.y += 0.093;
      });
      addPiece(g, KIND.head, (cx, cy, cz) => {
        const t = (z0 - cz) / L;
        const axis = 0.093 - 0.024 * t * t * t;
        return t > 0.45 && t < 0.86 && cy < axis - 0.003 ? COL.beakRed : COL.beak;
      });
    }
    // poisson tenu en travers du bec (visible après un plongeon)
    {
      const g = new THREE.SphereGeometry(1, 5, 3);
      g.rotateZ(Math.PI / 2);
      g.scale(0.075, 0.028, 0.016);
      g.translate(0.005, 0.082, -0.475);
      addPiece(g, KIND.fish, (cx, cy) => (cy > 0.082 ? COL.fishTop : COL.fishBelly));
      const t = new THREE.BufferGeometry();
      const X0 = 0.075, X1 = 0.115, Y = 0.082, Z = -0.475, w = 0.006;
      const A = [X0, Y, Z], B = [X1, Y + 0.03, Z], C = [X1, Y - 0.03, Z];
      const v = [];
      const q = (a, b, c) => v.push(...a, ...b, ...c);
      const off = (p, dz) => [p[0], p[1], p[2] + dz];
      q(off(A, w), off(B, w), off(C, w)); q(off(A, -w), off(C, -w), off(B, -w));
      q(off(A, w), off(A, -w), off(B, -w)); q(off(A, w), off(B, -w), off(B, w));
      q(off(B, w), off(B, -w), off(C, -w)); q(off(B, w), off(C, -w), off(C, w));
      q(off(C, w), off(C, -w), off(A, -w)); q(off(C, w), off(A, -w), off(A, w));
      orientOut(v, (X0 + X1) / 2, Y, Z);
      t.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      addPiece(t, KIND.fish, COL.fishTop);
    }
    // pattes orange + pieds palmés (rentrées en vol)
    for (const sd of [-1, 1]) {
      const g = new THREE.CylinderGeometry(0.011, 0.013, 0.15, 4, 1, true);
      xf(g, 0.05 * sd, -0.145, 0.04, 0.12, 0, 0);
      addPiece(g, KIND.leg, COL.leg);
      const f = new THREE.BufferGeometry();
      const y0 = -0.226, y1 = -0.216, cx = 0.05 * sd, cz = 0.0;
      const T = [[cx, cz + 0.035], [cx - 0.036, cz - 0.05], [cx + 0.036, cz - 0.05]];
      const v = [];
      const top = (i) => [T[i][0], y1, T[i][1]], bot = (i) => [T[i][0], y0, T[i][1]];
      v.push(...top(0), ...top(2), ...top(1), ...bot(0), ...bot(1), ...bot(2));
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        v.push(...top(i), ...bot(i), ...bot(j), ...top(i), ...bot(j), ...top(j));
      }
      orientOut(v, cx, (y0 + y1) / 2, cz - 0.015);
      f.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      addPiece(f, KIND.leg, COL.leg);
    }
    buildWing(1);
    buildWing(-1);

    // fusion
    let n = 0;
    for (const p of pieces) n += p.pos.length / 3;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), skin = new Float32Array(n * 4);
    let o = 0;
    for (const p of pieces) {
      pos.set(p.pos, o * 3); nor.set(p.nor, o * 3); col.set(p.col, o * 3); skin.set(p.skin, o * 4);
      o += p.pos.length / 3;
    }
    pieces.length = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSkin', new THREE.BufferAttribute(skin, 4));
    g.boundingSphere = new THREE.Sphere(new V3(), 1.2);
    return g;
  }

  // ---------------------------------------------------------------------------
  // Shaders : déformation commune (corps toon + contour)
  // ---------------------------------------------------------------------------
  const DEFORM = /* glsl */ `
uniform float uTime;
attribute vec4 aSkin;
attribute vec4 aBird;   // phase de battement, battement 0..1.4, repli 0..1, pattes 0..1
attribute vec4 aBird2;  // poisson 0..1, tête lacet, tête roulis, graine
mat3 ttRotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 ttRotZ(float a){ float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
void ttDeform(inout vec3 p, inout vec3 n){
  float kind = aSkin.z;
  float ph = aBird.x;
  float flap = aBird.y;
  float fold = aBird.z;
  float f = clamp(flap, 0.0, 1.0);
  float A = min(flap, 1.4);
  float sp = sin(ph);
  if (kind > 0.5 && kind < 1.5) {
    float side = aSkin.x;
    float w = aSkin.y;
    p.x *= side; n.x *= side;
    float sway = 0.045 * sin(uTime * 1.6 + aBird2.w * 6.2832) + 0.025 * sin(uTime * 3.7 + aBird2.w * 17.0);
    // plané en M : épaule relevée, poignet en avant, main abaissée et rejetée en arrière
    float r1g = 0.13 + sway, s1g = 0.17, r2g = -0.24 - sway * 0.6, s2g = -0.40;
    // battement : la main suit avec retard, se replie en remontée
    float r1f = 0.16 + 0.82 * A * sp;
    float r2f = -0.04 + 0.42 * A * sin(ph - 1.15);
    float s1f = 0.05 + 0.06 * A * cos(ph);
    float s2f = -0.12 - 0.55 * min(A, 1.0) * max(cos(ph), 0.0);
    float r1 = mix(r1g, r1f, f), r2 = mix(r2g, r2f, f), s1 = mix(s1g, s1f, f), s2 = mix(s2g, s2f, f);
    // repli le long du corps (posée / piqué)
    r1 = mix(r1, -0.92, fold); s1 = mix(s1, -1.50, fold); r2 = mix(r2, -0.30, fold); s2 = mix(s2, -0.16, fold);
    vec3 S = vec3(0.05, 0.06, -0.01);
    vec3 W = vec3(0.38, 0.06, -0.015);
    float ks = mix(1.0, 0.56, fold), kc = mix(1.0, 0.62, fold);
    vec3 q = p;
    q.x = S.x + (q.x - S.x) * ks;
    q.z = S.z + (q.z - S.z) * kc;
    vec3 Wc = W; Wc.x = S.x + (W.x - S.x) * ks;
    mat3 R1 = ttRotZ(r1) * ttRotY(s1);
    mat3 R2 = ttRotZ(r2) * ttRotY(s2);
    vec3 pin = S + R1 * (q - S);
    vec3 pout = S + R1 * ((Wc - S) + R2 * (q - Wc));
    p = mix(pin, pout, w) + fold * vec3(0.042, 0.018, 0.03);
    n = normalize(mix(R1 * n, R1 * (R2 * n), w));
    p.x *= side; n.x *= side;
  } else if (kind > 1.5 && kind < 2.5) {
    vec3 H = vec3(sign(p.x) * 0.05, -0.07, 0.04);
    p = H + (p - H) * max(aBird.w, 0.002);
  } else if (kind > 2.5) {
    if (kind > 3.5) {
      vec3 F = vec3(0.0, 0.085, -0.46);
      p = F + (p - F) * max(aBird2.x, 0.002);
    }
    vec3 N = vec3(0.0, 0.07, -0.2);
    mat3 Rh = ttRotY(aBird2.y) * ttRotZ(aBird2.z);
    p = N + Rh * (p - N);
    n = Rh * n;
  }
  p.y -= 0.03 * f * A * sp;
}
`;

  // ---------------------------------------------------------------------------
  // État
  // ---------------------------------------------------------------------------
  const U = {
    uTime: { value: 0 },
    uGold: { value: 0 },
    uGoldCol: { value: new THREE.Color(0xffc24a) },
    uGoldTint: { value: new THREE.Color(0xffd7a0) },
    uInk: { value: 0.013 },
    uInkPx: { value: 0.0015 },
  };
  const M = { CIRCLE: 0, FOLLOW: 1, PERCH: 2, TAKEOFF: 3, TRANSIT: 4, LAND: 5, APPROACH: 6, DIVE: 7, UNDER: 8, EMERGE: 9 };
  const GROUP_SIZES = [7, 9, 6, 8];
  const N_PERCH = 18;
  const N_WATER_SPOTS = 16;
  const MAXB = 60;
  const MIN_CAM = 8.5;
  const rnd = TT.rng(0x60a11);
  const R = (a, b) => a + (b - a) * rnd();

  let root = null, mesh = null, ink = null, geo = null, aBird = null, aBird2 = null, nBirds = 0;
  const birds = [], groups = [];
  let spots = [], waterSpots = [];
  let lastBuoys = null, lastIslands = null, lastBuoyN = -1, lastIslandN = -1;
  let placed = false, altK = 1, theme = 'day';
  let lastCall = -99, followTimer = 4, diveTimer = 5, callTimer = 2, callX = 0, callY = 0, callZ = 0, callArmed = false;
  let explicitRacers = null;
  const known = []; // jet skis découverts par les événements
  const threats = [];
  for (let i = 0; i < 16; i++) threats.push({ x: 0, z: 0 });
  let nThreat = 0;

  // caméra / joueur
  const cam = new V3(), lastCam = new V3(), camVel = new V3(), camDir = new V3();
  let fwdX = 0, fwdZ = -1, camInit = false;
  const ply = new V3(), plyVel = new V3();
  let pfX = 0, pfZ = -1;

  const evt = { position: new V3() };
  const _v = new V3(), _w = new V3(), _mat = new THREE.Matrix4(), _quat = new THREE.Quaternion(), _eul = new THREE.Euler(0, 0, 0, 'YXZ'), _scl = new V3();
  const ray = new THREE.Raycaster();
  const hits = [];
  const DOWN = new V3(0, -1, 0);

  function waterH(x, z) {
    const W = TT.Water;
    if (W && typeof W.heightAt === 'function') {
      const h = W.heightAt(x, z);
      if (Number.isFinite(h)) return h;
    }
    return 0;
  }
  function course() { return TT.Course || null; }
  function islandsList() { const C = course(); return C && Array.isArray(C.islands) ? C.islands : null; }
  function buoysList() { const C = course(); return C && Array.isArray(C.buoys) ? C.buoys : null; }
  function insideIsland(x, z, margin) {
    const L = islandsList();
    if (!L) return false;
    for (let i = 0; i < L.length; i++) {
      const I = L[i];
      const r = (I.radius || I.r || 0) + margin;
      const dx = x - I.x, dz = z - I.z;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
  function islandTop(I, x, z) {
    const g = I.group;
    if (!g || !g.isObject3D) return null;
    g.updateWorldMatrix(true, true);
    _v.set(x, 250, z);
    ray.set(_v, DOWN);
    ray.far = 400;
    hits.length = 0;
    ray.intersectObject(g, true, hits);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i], o = h.object;
      if (!o.isMesh || o.userData.isOutline || !o.visible) continue;
      const mt = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!mt || mt.side === THREE.BackSide || mt.transparent) continue;
      return h.point.y;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  function makeBird(i) {
    const b = {
      i, mode: M.CIRCLE, pos: new V3(), vel: new V3(), tgt: new V3(),
      yaw: 0, yawRate: 0, bank: 0, pitch: 0, pitchBias: 0,
      phase: R(0, TAU), freq: R(2.6, 3.2), flap: 0, flapT: 0, fold: 0, foldT: 0, legs: 0, legsT: 0,
      fish: 0, fishT: 0, fishTime: 0, look: 0, lookT: 0, tilt: 0, tiltT: 0, seed: rnd(), scale: R(1.12, 1.3),
      group: 0, ang: R(0, TAU), radOff: R(-5, 5), altOff: R(-4, 4), burst: R(0, 6), bursting: false,
      timer: 0, t2: 0, spot: null, home: 'group', side: 1, lat: 12, up: 14, along: 0,
      dx: 0, dz: 0, cruise: 10, lookTimer: R(0.5, 2), stretch: R(6, 20), flushDelay: -1, fleeX: 0, fleeZ: 0,
    };
    return b;
  }

  function init(scene) {
    if (root) { if (scene && root.parent !== scene) scene.add(root); return TT.Birds; }
    geo = buildGeometry();
    nBirds = 0;
    for (const s of GROUP_SIZES) nBirds += s;
    nBirds = Math.min(MAXB, nBirds + N_PERCH);
    aBird = new THREE.InstancedBufferAttribute(new Float32Array(nBirds * 4), 4);
    aBird2 = new THREE.InstancedBufferAttribute(new Float32Array(nBirds * 4), 4);
    aBird.setUsage(THREE.DynamicDrawUsage);
    aBird2.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aBird', aBird);
    geo.setAttribute('aBird2', aBird2);

    const mat = new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: TT.toonGradient() });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.uniforms.uGold = U.uGold;
      sh.uniforms.uGoldCol = U.uGoldCol;
      sh.uniforms.uGoldTint = U.uGoldTint;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + DEFORM)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( normal );\nvec3 ttP = vec3( position );\nttDeform( ttP, objectNormal );')
        .replace('#include <begin_vertex>', 'vec3 transformed = ttP;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGold;\nuniform vec3 uGoldCol;\nuniform vec3 uGoldTint;')
        .replace('#include <output_fragment>', `#include <output_fragment>
        if (uGold > 0.001) {
          float ttRim = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
          ttRim = smoothstep(0.5, 0.85, ttRim);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * uGoldTint, uGold) + uGoldCol * (ttRim * 0.75 * uGold);
        }`);
    };
    mat.customProgramCacheKey = () => 'tt-gull-toon';

    const inkU = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uInkCol: { value: new THREE.Color(P.ink) } }]);
    inkU.uTime = U.uTime; inkU.uInk = U.uInk; inkU.uInkPx = U.uInkPx;
    const inkMat = new THREE.ShaderMaterial({
      uniforms: inkU,
      fog: true,
      side: THREE.BackSide,
      vertexShader: `#include <common>
#include <fog_pars_vertex>
uniform float uInk;
uniform float uInkPx;
${DEFORM}
void main() {
  if (aSkin.w > 0.5) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 p = position;
  vec3 n = normal;
  ttDeform(p, n);
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
  vec3 nv = normalize(normalMatrix * (mat3(instanceMatrix) * n));
  float th = clamp(max(uInk, -mvPosition.z * uInkPx), 0.0, 0.32);
  mvPosition.xyz += nv * th;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`,
      fragmentShader: `uniform vec3 uInkCol;
#include <common>
#include <fog_pars_fragment>
void main() {
  gl_FragColor = vec4(uInkCol, 1.0);
  #include <fog_fragment>
}`,
    });

    mesh = new THREE.InstancedMesh(geo, mat, nBirds);
    ink = new THREE.InstancedMesh(geo, inkMat, nBirds);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ink.instanceMatrix = mesh.instanceMatrix; // même buffer, une seule mise à jour
    mesh.frustumCulled = ink.frustumCulled = false;
    mesh.name = 'gulls';
    ink.name = 'gullsInk';
    ink.renderOrder = -1;
    ink.userData.isOutline = true;
    root = new THREE.Group();
    root.name = 'gullsRoot';
    root.add(ink, mesh);
    if (scene) scene.add(root);

    birds.length = 0;
    for (let i = 0; i < nBirds; i++) birds.push(makeBird(i));
    groups.length = 0;
    let k = 0;
    for (let g = 0; g < GROUP_SIZES.length; g++) {
      groups.push({ cx: 0, cz: 0, alt: 20, dir: g % 2 ? 1 : -1, rad: 24, spd: 9.5, island: null });
      for (let j = 0; j < GROUP_SIZES[g] && k < nBirds; j++, k++) {
        birds[k].home = 'group';
        birds[k].group = g;
        birds[k].mode = M.CIRCLE;
      }
    }
    for (; k < nBirds; k++) { birds[k].home = 'perch'; birds[k].mode = M.PERCH; }
    waterSpots = [];
    for (let i = 0; i < N_WATER_SPOTS; i++) waterSpots.push({ type: 'water', ref: null, x: 0, y: 0, z: 0, ox: 0, oz: 0, lift: 0.05, occ: null, yaw: R(0, TAU) });
    for (let i = 0; i < nBirds; i++) writeInstance(birds[i]);
    commit();

    const grab = (d) => {
      const ski = d && (d.ski || (d.racer && d.racer.ski));
      if (!ski || !ski.position) return;
      for (let i = 0; i < known.length; i++) if (known[i].ski === ski) { known[i].last = U.uTime.value; return; }
      if (known.length < 10) known.push({ ski, last: U.uTime.value });
    };
    if (TT.on) ['land', 'launch', 'gate', 'boostPad', 'itemPickup', 'buoyHit', 'boatBump', 'bonus'].forEach((n) => TT.on(n, grab));
    return TT.Birds;
  }

  // ---------------------------------------------------------------------------
  // Perchoirs : bouées, îles, radeaux sur l'eau
  // ---------------------------------------------------------------------------
  function rebuildSpots() {
    const B = buoysList(), I = islandsList();
    lastBuoys = B; lastIslands = I;
    lastBuoyN = B ? B.length : -1; lastIslandN = I ? I.length : -1;
    const list = [];
    if (B) for (let i = 0; i < B.length; i++) {
      const b = B[i];
      if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.z)) continue;
      const a = R(0, TAU);
      list.push({ type: 'buoy', ref: b, x: b.x, y: 0, z: b.z, ox: Math.cos(a) * 0.2, oz: Math.sin(a) * 0.2, lift: 0.225, occ: null, yaw: R(0, TAU) });
    }
    if (I) for (let i = 0; i < I.length; i++) {
      const isl = I[i];
      const rad = isl.radius || isl.r || 6;
      let got = 0;
      const pts = [];
      for (let t = 0; t < 14 && got < 3; t++) {
        const a = R(0, TAU), rr = rad * R(0.12, 0.72);
        const x = isl.x + Math.cos(a) * rr, z = isl.z + Math.sin(a) * rr;
        const y = islandTop(isl, x, z);
        if (y == null || y < 0.4 || y > 40) continue;
        let ok = true;
        for (const q of pts) if ((q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < 1.6) ok = false;
        if (!ok) continue;
        const s = { type: 'island', ref: isl, x, y, z, ox: 0, oz: 0, lift: 0.225, occ: null, yaw: R(0, TAU) };
        pts.push(s);
        list.push(s);
        got++;
      }
    }
    for (const w of waterSpots) { w.occ = null; list.push(w); }
    spots = list;
    for (let i = 0; i < nBirds; i++) birds[i].spot = null;
  }

  function spotPos(s, out) {
    if (s.type === 'buoy') {
      const b = s.ref;
      s.x = b.x + s.ox; s.z = b.z + s.oz;
      s.y = (Number.isFinite(b.y) ? b.y : 0) - 0.05 + 0.465;
    } else if (s.type === 'water') {
      s.y = waterH(s.x, s.z);
    }
    return out.set(s.x, s.y, s.z);
  }

  // place un perchoir sur l'eau (radeau de mouettes qui flottent)
  function placeWater(s, near, dmin, dmax, path) {
    for (let t = 0; t < 12; t++) {
      let x, z;
      if (near && rnd() < 0.65) {
        x = near.x + R(-3.5, 3.5); z = near.z + R(-3.5, 3.5);
      } else {
        const d = R(dmin, dmax), lat = path ? R(-11, 11) : R(-0.75, 0.75) * d;
        x = ply.x + pfX * d - pfZ * lat;
        z = ply.z + pfZ * d + pfX * lat;
      }
      if (insideIsland(x, z, 3)) continue;
      s.x = x; s.z = z; s.y = waterH(x, z); s.yaw = R(0, TAU);
      return true;
    }
    return false;
  }
  function onTrack(x, z, margin) {
    const C = course();
    if (!C || typeof C.distanceToCenterline !== 'function' || !C.width) return false;
    try { return C.distanceToCenterline(x, z) < C.width * 0.5 + margin; } catch (e) { return false; }
  }

  // choisit un perchoir libre ; mode 'init' (autour de la caméra), 'recycle' (loin devant), 'flee' (plus loin que b)
  function pickSpot(b, mode) {
    let best = null, bestScore = -1e9;
    // un tiers des perchées flotte en radeaux sur la trajectoire du joueur : il les fait s'envoler en passant
    const path = mode !== 'flee' && b.i % 3 === 0;
    for (let i = 0; i < spots.length && !path; i++) {
      const s = spots[i];
      if (s.occ || s.type === 'water') continue;
      spotPos(s, _w);
      const dx = _w.x - ply.x, dz = _w.z - ply.z;
      const along = dx * pfX + dz * pfZ, lat = Math.abs(-dx * pfZ + dz * pfX);
      const dc = Math.hypot(_w.x - cam.x, _w.z - cam.z);
      let score = rnd() * 40;
      if (mode === 'init') {
        if (dc < 22 || dc > 240 || along < -40) continue;
        score -= Math.abs(dc - 90) * 0.4;
      } else if (mode === 'recycle') {
        if (along < 140 || dc > 300) continue;
        score -= Math.abs(along - 200) * 0.3;
      } else {
        const db = Math.hypot(_w.x - b.pos.x, _w.z - b.pos.z);
        if (db < 30 || db > 150 || dc < 30) continue;
        score -= Math.abs(db - 70) * 0.4;
        if (lat < 16 && along > -10 && along < 120) score -= 60; // sur la trajectoire du joueur : bof
      }
      if (s.type === 'island') score += 15;
      // éviter d'empiler les voisins sur la même bouée
      if (score > bestScore) { bestScore = score; best = s; }
    }
    if (best) return best;
    // repli : radeau sur l'eau
    let ws = null;
    for (let i = 0; i < waterSpots.length; i++) if (!waterSpots[i].occ) { ws = waterSpots[i]; break; }
    if (!ws) return null;
    let near = null;
    for (let i = 0; i < waterSpots.length; i++) {
      const o = waterSpots[i];
      if (o === ws || !o.occ) continue;
      const dx = o.x - ply.x, dz = o.z - ply.z;
      const along = dx * pfX + dz * pfZ;
      if (mode === 'recycle' ? along > 120 : mode === 'init' ? along > 20 : Math.hypot(o.x - b.pos.x, o.z - b.pos.z) < 140 && along > 30) { near = o; break; }
    }
    let ok;
    if (mode === 'flee') {
      // plus loin, à l'écart de la trajectoire
      const side = -b.fleeZ * pfX + b.fleeX * pfZ >= 0 ? 1 : -1;
      ok = false;
      for (let t = 0; t < 10 && !ok; t++) {
        const d = R(40, 90), lat = side * R(22, 45);
        const x = b.pos.x + pfX * d * 0.6 - pfZ * lat, z = b.pos.z + pfZ * d * 0.6 + pfX * lat;
        if (insideIsland(x, z, 3) || onTrack(x, z, 2)) continue;
        ws.x = x; ws.z = z; ws.y = waterH(x, z); ok = true;
      }
    } else ok = placeWater(ws, path ? null : near, mode === 'recycle' ? 150 : path ? 40 : 25, mode === 'recycle' ? 250 : 200, path);
    return ok ? ws : null;
  }

  function perchAt(b, s) {
    if (b.spot && b.spot !== s) b.spot.occ = null;
    b.spot = s;
    s.occ = b;
    spotPos(s, b.pos);
    b.pos.y += s.lift * b.scale;
    b.vel.set(0, 0, 0);
    b.mode = M.PERCH;
    b.fold = b.foldT = 1;
    b.flap = b.flapT = 0;
    b.legs = b.legsT = s.type === 'water' ? 0 : 1;
    b.yaw = s.yaw;
    b.bank = 0; b.pitch = 0.06; b.yawRate = 0;
  }

  // ---------------------------------------------------------------------------
  // Groupes en cercles
  // ---------------------------------------------------------------------------
  function placeGroup(g, gi, initial) {
    const I = islandsList();
    let done = false;
    if (I && I.length && rnd() < 0.7) {
      let best = null, bs = -1e9;
      for (let i = 0; i < I.length; i++) {
        const isl = I[i];
        let used = false;
        for (let j = 0; j < groups.length; j++) if (j !== gi && groups[j].island === isl) used = true;
        if (used) continue;
        const dx = isl.x - cam.x, dz = isl.z - cam.z;
        const d = Math.hypot(dx, dz), along = dx * fwdX + dz * fwdZ;
        if (initial ? d > 240 || along < 20 : along < 100 || d > 280) continue;
        const s = rnd() * 60 - Math.abs(d - (initial ? 100 : 180)) * 0.3;
        if (s > bs) { bs = s; best = isl; }
      }
      if (best) {
        g.island = best;
        g.cx = best.x; g.cz = best.z;
        const top = islandTop(best, best.x, best.z);
        g.rad = R(14, 22) + (best.radius || 8) * 0.4;
        g.alt = Math.max(R(15, 26) * altK, (top || 0) + 7);
        done = true;
      }
    }
    if (!done) {
      g.island = null;
      const d = initial ? R(50, 170) : R(120, 230);
      const lat = R(-0.6, 0.6) * d;
      g.cx = cam.x + fwdX * d - fwdZ * lat;
      g.cz = cam.z + fwdZ * d + fwdX * lat;
      g.rad = R(16, 32);
      g.alt = R(15, 30) * altK;
    }
    g.dir = rnd() < 0.5 ? 1 : -1;
    g.spd = R(8.5, 11);
    for (let i = 0; i < nBirds; i++) {
      const b = birds[i];
      if (b.group !== gi || b.mode !== M.CIRCLE) continue;
      const along = (b.pos.x - cam.x) * fwdX + (b.pos.z - cam.z) * fwdZ;
      if (initial || along < 5 || b.pos.distanceTo(cam) > 150) circleSnap(b, g); // hors champ : téléportées
    }
  }
  function circleTarget(b, g, lead, out) {
    const r = Math.max(8, g.rad + b.radOff);
    const a = b.ang + g.dir * lead;
    return out.set(g.cx + Math.cos(a) * r, g.alt + b.altOff * altK + 1.6 * Math.sin(U.uTime.value * 0.35 + b.seed * 9), g.cz + Math.sin(a) * r);
  }
  function circleSnap(b, g) {
    b.ang = R(0, TAU);
    circleTarget(b, g, 0, b.pos);
    const r = Math.max(8, g.rad + b.radOff);
    const tx = -Math.sin(b.ang) * g.dir, tz = Math.cos(b.ang) * g.dir;
    b.vel.set(tx * g.spd, 0, tz * g.spd);
    b.yaw = Math.atan2(-b.vel.x, -b.vel.z);
    b.bank = g.dir * 0.3 * (g.spd * g.spd) / (r * 9.81) * 3;
    b.fold = b.foldT = 0; b.legs = b.legsT = 0; b.flap = b.flapT = 0;
  }
  function joinNearestGroup(b) {
    let best = 0, bd = 1e18;
    for (let g = 0; g < groups.length; g++) {
      const G = groups[g];
      const d = (G.cx - b.pos.x) * (G.cx - b.pos.x) + (G.cz - b.pos.z) * (G.cz - b.pos.z);
      if (d < bd) { bd = d; best = g; }
    }
    b.group = best;
    b.mode = M.CIRCLE;
    const G = groups[best];
    b.ang = Math.atan2(b.pos.z - G.cz, b.pos.x - G.cx);
    b.foldT = 0; b.legsT = 0;
  }

  function placeAll() {
    rebuildSpots();
    for (let g = 0; g < groups.length; g++) placeGroup(groups[g], g, true);
    for (let i = 0; i < nBirds; i++) {
      const b = birds[i];
      b.spot = null;
      if (b.home === 'perch') {
        const s = pickSpot(b, 'init');
        if (s) perchAt(b, s);
        else { b.group = i % groups.length; b.mode = M.CIRCLE; circleSnap(b, groups[b.group]); }
      } else {
        b.mode = M.CIRCLE;
        circleSnap(b, groups[b.group]);
      }
    }
    placed = true;
  }

  // ---------------------------------------------------------------------------
  // Vol
  // ---------------------------------------------------------------------------
  function steer(b, tx, ty, tz, speed, arrive, k, dt) {
    const dx = tx - b.pos.x, dy = ty - b.pos.y, dz = tz - b.pos.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    const s = arrive > 0 ? Math.min(speed, d * arrive) : speed;
    const a = 1 - Math.exp(-k * dt);
    b.vel.x += (dx / d * s - b.vel.x) * a;
    b.vel.y += (dy / d * s - b.vel.y) * a;
    b.vel.z += (dz / d * s - b.vel.z) * a;
    return d;
  }

  function flush(b, tx, tz) {
    if (b.spot) { b.spot.occ = null; b.spot = null; }
    let ax = b.pos.x - tx, az = b.pos.z - tz;
    const l = Math.hypot(ax, az) || 1;
    ax /= l; az /= l;
    b.fleeX = ax; b.fleeZ = az;
    b.mode = M.TAKEOFF;
    b.timer = R(1.0, 1.4);
    b.vel.set(ax * 3.5, 3.2, az * 3.5);
    b.yaw = Math.atan2(-ax, -az) + R(-0.4, 0.4);
    b.flapT = 1.35; b.flap = Math.max(b.flap, 0.9);
    b.foldT = 0; b.legsT = 0;
    b.lookT = 0; b.tiltT = 0;
    const dc = b.pos.distanceTo(cam);
    if (dc < 40 && U.uTime.value - lastCall > 3) { callArmed = true; callX = b.pos.x; callY = b.pos.y; callZ = b.pos.z; if (callTimer > 0.35) callTimer = R(0.05, 0.35); }
  }

  function threatNear(x, y, z, r) {
    for (let i = 0; i < nThreat; i++) {
      const t = threats[i];
      const dx = x - t.x, dz = z - t.z;
      if (dx * dx + dz * dz < r * r) return t;
    }
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    if (dx * dx + dy * dy + dz * dz < 14 * 14) { threats[15].x = cam.x; threats[15].z = cam.z; return threats[15]; }
    return null;
  }

  function updateBird(b, dt, time) {
    const g = groups[b.group];
    switch (b.mode) {
      case M.CIRCLE: {
        const r = Math.max(8, g.rad + b.radOff);
        b.ang += g.dir * (g.spd / r) * dt;
        if (b.ang > TAU) b.ang -= TAU; else if (b.ang < 0) b.ang += TAU;
        circleTarget(b, g, 0.45, b.tgt);
        steer(b, b.tgt.x, b.tgt.y, b.tgt.z, g.spd * 1.12, 0, 1.6, dt);
        b.burst -= dt;
        if (b.burst <= 0) { b.bursting = !b.bursting; b.burst = b.bursting ? R(0.9, 2.0) : R(4, 10); }
        const low = b.tgt.y - b.pos.y > 2.5;
        b.flapT = b.bursting || low ? R(0.75, 0.85) : 0;
        if (b.fishTime > 0) { b.fishTime -= dt; if (b.fishTime <= 0) b.fishT = 0; }
        break;
      }
      case M.FOLLOW: {
        const rx = -pfZ, rz = pfX;
        const tx = ply.x + rx * b.side * b.lat + pfX * b.along;
        const tz = ply.z + rz * b.side * b.lat + pfZ * b.along;
        const ty = Math.max(ply.y, 0) + b.up + 1.2 * Math.sin(time * 0.6 + b.seed * 7);
        const dx = tx - b.pos.x, dy = ty - b.pos.y, dz = tz - b.pos.z;
        const a = 1 - Math.exp(-2.2 * dt);
        let vx = plyVel.x + dx * 0.9, vy = dy * 0.9, vz = plyVel.z + dz * 0.9;
        const vl = Math.hypot(vx, vy, vz);
        if (vl > 34) { vx *= 34 / vl; vy *= 34 / vl; vz *= 34 / vl; }
        b.vel.x += (vx - b.vel.x) * a; b.vel.y += (vy - b.vel.y) * a; b.vel.z += (vz - b.vel.z) * a;
        const sp = Math.hypot(b.vel.x, b.vel.z);
        const dist = Math.hypot(dx, dy, dz);
        b.flapT = dist > 5 || sp > 14 || dy > 1.5 ? 0.9 + (sp > 22 ? 0.25 : 0) : 0.05;
        b.timer -= dt;
        if (b.timer <= 0 || dist > 120) joinNearestGroup(b);
        break;
      }
      case M.PERCH: {
        const s = b.spot;
        if (!s) { joinNearestGroup(b); break; }
        spotPos(s, b.pos);
        b.pos.y += s.lift * b.scale;
        if (s.type === 'water') b.pos.y += 0.02 * Math.sin(time * 1.9 + b.seed * 10);
        b.vel.set(0, 0, 0);
        b.lookTimer -= dt;
        if (b.lookTimer <= 0) {
          b.lookTimer = R(0.5, 2.4);
          b.lookT = rnd() < 0.25 ? 0 : R(-0.95, 0.95);
          b.tiltT = rnd() < 0.35 ? R(-0.32, 0.32) : 0;
          if (rnd() < 0.18) s.yaw += R(-0.8, 0.8);
        }
        b.yaw += TT.wrapAngle(s.yaw - b.yaw) * (1 - Math.exp(-3 * dt));
        b.stretch -= dt;
        if (b.stretch <= 0) {
          if (b.foldT > 0.5) { b.foldT = 0.0; b.stretch = R(0.7, 1.1); b.flapT = rnd() < 0.5 ? 0.35 : 0; }
          else { b.foldT = 1; b.flapT = 0; b.stretch = R(9, 24); }
        }
        if (b.flushDelay >= 0) {
          b.flushDelay -= dt;
          if (b.flushDelay < 0) flush(b, b.fleeX, b.fleeZ);
          break;
        }
        const t = threatNear(b.pos.x, b.pos.y, b.pos.z, 12);
        if (t) {
          const tx = t.x, tz = t.z;
          flush(b, tx, tz);
          // les voisines s'envolent aussi, un poil après
          for (let j = 0; j < nBirds; j++) {
            const o = birds[j];
            if (o === b || o.mode !== M.PERCH || o.flushDelay >= 0) continue;
            if (o.pos.distanceToSquared(b.pos) < 49) { o.flushDelay = R(0.08, 0.45); o.fleeX = tx; o.fleeZ = tz; }
          }
          break;
        }
        // recyclage des perchées laissées loin derrière
        const dx = b.pos.x - cam.x, dz = b.pos.z - cam.z;
        const along = dx * fwdX + dz * fwdZ;
        if (along < -110 || dx * dx + dz * dz > 340 * 340) {
          const ns = pickSpot(b, 'recycle');
          if (ns) perchAt(b, ns);
        }
        break;
      }
      case M.TAKEOFF: {
        b.timer -= dt;
        steer(b, b.pos.x + b.fleeX * 8, b.pos.y + 6, b.pos.z + b.fleeZ * 8, 8.5, 0, 2.5, dt);
        b.flapT = 1.35;
        if (b.timer <= 0) {
          const s = pickSpot(b, 'flee');
          if (s) { b.spot = s; s.occ = b; b.mode = M.TRANSIT; b.cruise = R(9.5, 12); }
          else joinNearestGroup(b);
        }
        break;
      }
      case M.TRANSIT:
      case M.LAND: {
        const s = b.spot;
        if (!s) { joinNearestGroup(b); break; }
        spotPos(s, b.tgt);
        b.tgt.y += s.lift * b.scale;
        const dh = Math.hypot(b.tgt.x - b.pos.x, b.tgt.z - b.pos.z);
        if (b.mode === M.TRANSIT) {
          const alt = b.tgt.y + TT.clamp(dh * 0.22, 2.5, 11);
          steer(b, b.tgt.x, alt, b.tgt.z, b.cruise, 0, 1.8, dt);
          b.burst -= dt;
          if (b.burst <= 0) { b.bursting = !b.bursting; b.burst = b.bursting ? R(1.2, 2.4) : R(1.5, 3.5); }
          b.flapT = alt - b.pos.y > 1.5 || b.bursting ? 0.85 : 0.05;
          if (dh < 13) { b.mode = M.LAND; b.legsT = s.type === 'water' ? 0 : 1; }
        } else {
          const d = steer(b, b.tgt.x, b.tgt.y, b.tgt.z, 8, 1.1, 3.0, dt);
          b.flapT = d < 4 ? 1.1 : 0.15;
          if (d < 0.3) { perchAt(b, s); break; }
        }
        const t = threatNear(b.tgt.x, b.tgt.y, b.tgt.z, 12);
        if (t) {
          // le perchoir est menacé : on repart ailleurs
          s.occ = null; b.spot = null;
          b.fleeX = b.pos.x - t.x; b.fleeZ = b.pos.z - t.z;
          const l = Math.hypot(b.fleeX, b.fleeZ) || 1;
          b.fleeX /= l; b.fleeZ /= l;
          b.mode = M.TAKEOFF; b.timer = 0.6; b.legsT = 0;
        }
        break;
      }
      case M.APPROACH: {
        const d = steer(b, b.dx, 13 * Math.max(altK, 0.75), b.dz, 13, 0, 2.0, dt);
        b.flapT = 0.8;
        b.timer -= dt;
        if (Math.hypot(b.dx - b.pos.x, b.dz - b.pos.z) < 5 || b.timer <= 0 || d < 6) {
          b.mode = M.DIVE;
          b.foldT = 1; b.flapT = 0; // ailes plaquées : piqué en flèche
        }
        break;
      }
      case M.DIVE: {
        const wy = waterH(b.dx, b.dz);
        const dx = b.dx - b.pos.x, dy = wy - b.pos.y, dz = b.dz - b.pos.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        const a = 1 - Math.exp(-3.5 * dt);
        const s = 19;
        b.vel.x += (dx / d * s - b.vel.x) * a;
        b.vel.y += (dy / d * s - b.vel.y) * a - 9.81 * dt * 0.5;
        b.vel.z += (dz / d * s - b.vel.z) * a;
        b.flapT = 0;
        if (b.pos.y <= wy + 0.15) {
          b.pos.y = wy;
          evt.position.set(b.pos.x, wy, b.pos.z);
          if (TT.FX && typeof TT.FX.splash === 'function') { try { TT.FX.splash(evt.position, 0.42); } catch (e) {} }
          b.mode = M.UNDER;
          b.timer = 0.38;
          b.vel.set(b.vel.x * 0.1, 0, b.vel.z * 0.1);
        }
        break;
      }
      case M.UNDER: {
        b.pos.y = waterH(b.pos.x, b.pos.z) - 0.35;
        b.timer -= dt;
        if (b.timer <= 0) {
          b.mode = M.EMERGE;
          b.timer = 1.7;
          b.fishT = 1; b.fish = 1;
          b.foldT = 0; b.flapT = 1.4; b.flap = 1;
          const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
          b.vel.set(fx * 3, 5.5, fz * 3);
          b.pos.y += 0.3;
          evt.position.set(b.pos.x, b.pos.y, b.pos.z);
          if (TT.FX && typeof TT.FX.splash === 'function') { try { TT.FX.splash(evt.position, 0.22); } catch (e) {} }
          if (b.pos.distanceTo(cam) < 40 && U.uTime.value - lastCall > 3) { callArmed = true; callX = b.pos.x; callY = b.pos.y; callZ = b.pos.z; callTimer = Math.min(callTimer, 0.25); }
        }
        break;
      }
      case M.EMERGE: {
        b.timer -= dt;
        const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
        steer(b, b.pos.x + fx * 10, b.pos.y + 7, b.pos.z + fz * 10, 8, 0, 2.2, dt);
        b.flapT = 1.3;
        if (b.timer <= 0) { joinNearestGroup(b); b.fishTime = R(4, 7); }
        break;
      }
    }
  }

  function integrateFlight(b, dt) {
    if (b.mode === M.PERCH) {
      b.bank = TT.damp(b.bank, 0, 6, dt);
      b.pitch = TT.damp(b.pitch, 0.06, 6, dt);
      return;
    }
    if (b.mode !== M.UNDER) {
      b.pos.x += b.vel.x * dt; b.pos.y += b.vel.y * dt; b.pos.z += b.vel.z * dt;
    }
    // jamais dans l'eau (sauf plongeon)
    if (b.mode === M.CIRCLE || b.mode === M.FOLLOW || b.mode === M.TRANSIT || b.mode === M.APPROACH) {
      const floor = waterH(b.pos.x, b.pos.z) + 1.2;
      if (b.pos.y < floor) { b.pos.y = floor; if (b.vel.y < 0) b.vel.y = 0; }
    }
    const vh = Math.hypot(b.vel.x, b.vel.z);
    const old = b.yaw;
    if (vh > 0.6) {
      const ty = Math.atan2(-b.vel.x, -b.vel.z);
      b.yaw += TT.wrapAngle(ty - b.yaw) * (1 - Math.exp(-7 * dt));
    }
    const yr = dt > 0 ? TT.wrapAngle(b.yaw - old) / dt : 0;
    b.yawRate = TT.damp(b.yawRate, yr, 5, dt);
    const bankT = TT.clamp(b.yawRate * vh * 0.11, -0.9, 0.9);
    b.bank = TT.damp(b.bank, bankT, 4, dt);
    let pt = TT.clamp(Math.atan2(b.vel.y, Math.max(vh, 0.5)) * 0.75, -1.35, 0.7);
    if (b.mode === M.LAND) pt += 0.45 * b.legs;
    if (b.mode === M.TAKEOFF) pt += 0.25;
    b.pitch = TT.damp(b.pitch, pt, 5, dt);
  }

  function animate(b, dt) {
    b.flap = TT.damp(b.flap, b.flapT, b.flapT > b.flap ? 4.5 : 2.5, dt);
    b.fold = TT.damp(b.fold, b.foldT, 6, dt);
    b.legs = TT.damp(b.legs, b.legsT, 5, dt);
    b.look = TT.damp(b.look, b.lookT, 7, dt);
    b.tilt = TT.damp(b.tilt, b.tiltT, 6, dt);
    b.fish = TT.damp(b.fish, b.fishT, 9, dt);
    if (b.flap > 0.01) {
      b.phase += dt * TAU * b.freq * (0.85 + 0.3 * Math.min(b.flap, 1.4));
      if (b.phase > TAU * 64) b.phase -= TAU * 64;
    }
    if (b.mode !== M.PERCH && b.mode !== M.UNDER) {
      // en vol, la tête reste stable, petit coup d'œil de temps en temps
      b.lookTimer -= dt;
      if (b.lookTimer <= 0) { b.lookTimer = R(1.5, 4); b.lookT = rnd() < 0.5 ? 0 : R(-0.45, 0.45); b.tiltT = -b.bank * 0.6; }
    }
  }

  function writeInstance(b) {
    _eul.set(b.pitch, b.yaw, b.bank, 'YXZ');
    _quat.setFromEuler(_eul);
    _scl.setScalar(b.scale);
    _mat.compose(b.pos, _quat, _scl);
    mesh.setMatrixAt(b.i, _mat);
    const o = b.i * 4;
    const A = aBird.array, B = aBird2.array;
    A[o] = b.phase; A[o + 1] = b.flap; A[o + 2] = b.fold; A[o + 3] = b.legs;
    B[o] = b.fish; B[o + 1] = b.look; B[o + 2] = b.tilt; B[o + 3] = b.seed;
  }
  function commit() {
    mesh.instanceMatrix.needsUpdate = true;
    aBird.needsUpdate = true;
    aBird2.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Contexte par frame : caméra, joueur, menaces
  // ---------------------------------------------------------------------------
  function readContext(dt, camera, racers) {
    cam.copy(camera.position);
    camera.getWorldDirection(camDir);
    let hl = Math.hypot(camDir.x, camDir.z);
    if (hl > 1e-3) { fwdX = camDir.x / hl; fwdZ = camDir.z / hl; }
    let jumped = !camInit;
    if (camInit && dt > 0) {
      const jx = cam.x - lastCam.x, jy = cam.y - lastCam.y, jz = cam.z - lastCam.z;
      if (jx * jx + jy * jy + jz * jz > 150 * 150) jumped = true;
      else {
        const a = 1 - Math.exp(-4 * dt);
        camVel.x += (jx / dt - camVel.x) * a; camVel.y += (jy / dt - camVel.y) * a; camVel.z += (jz / dt - camVel.z) * a;
      }
    }
    if (jumped) camVel.set(0, 0, 0);
    lastCam.copy(cam);
    camInit = true;

    nThreat = 0;
    let player = null;
    const list = racers || explicitRacers;
    if (list && list.length) {
      for (let i = 0; i < list.length && nThreat < 14; i++) {
        const r = list[i], sk = r && r.ski;
        if (!sk || !sk.position) continue;
        threats[nThreat].x = sk.position.x; threats[nThreat].z = sk.position.z; nThreat++;
        if (r.isPlayer) player = sk;
      }
    } else {
      const now = U.uTime.value;
      for (let i = known.length - 1; i >= 0; i--) {
        if (now - known[i].last > 45 || now < known[i].last - 1) { known.splice(i, 1); continue; }
        const sp = known[i].ski.position;
        if (nThreat < 14 && Number.isFinite(sp.x)) { threats[nThreat].x = sp.x; threats[nThreat].z = sp.z; nThreat++; }
      }
    }
    if (player) {
      ply.copy(player.position);
      if (player.velocity) plyVel.copy(player.velocity); else plyVel.copy(camVel);
    } else {
      // joueur estimé : ~9 m devant la caméra de poursuite
      ply.set(cam.x + fwdX * 9, 0, cam.z + fwdZ * 9);
      plyVel.copy(camVel);
      if (nThreat < 14) { threats[nThreat].x = ply.x; threats[nThreat].z = ply.z; nThreat++; }
    }
    plyVel.y = 0;
    const ps = Math.hypot(plyVel.x, plyVel.z);
    if (ps > 2) { pfX = plyVel.x / ps; pfZ = plyVel.z / ps; } else { pfX = fwdX; pfZ = fwdZ; }
    return jumped;
  }

  function spotsChanged() {
    const B = buoysList(), I = islandsList();
    return B !== lastBuoys || I !== lastIslands || (B ? B.length : -1) !== lastBuoyN || (I ? I.length : -1) !== lastIslandN;
  }

  // ---------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------
  function update(dt, time, camera, racers) {
    if (!mesh || !camera) return;
    dt = Number.isFinite(dt) ? TT.clamp(dt, 0, 0.1) : 0;
    if (Number.isFinite(time)) U.uTime.value = time;
    const jumped = readContext(dt, camera, racers);
    if (spotsChanged()) placed = false;
    if (!placed || jumped) placeAll();

    // groupes laissés derrière → replacés loin devant
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const dx = g.cx - cam.x, dz = g.cz - cam.z;
      const along = dx * fwdX + dz * fwdZ;
      if (along < -45 || dx * dx + dz * dz > 330 * 330) placeGroup(g, gi, false);
    }

    // suiveuses : 1 à 3 mouettes accompagnent le joueur un moment
    followTimer -= dt;
    if (followTimer <= 0) {
      followTimer = R(5, 11);
      let nf = 0;
      for (let i = 0; i < nBirds; i++) if (birds[i].mode === M.FOLLOW) nf++;
      if (nf < 3) {
        let pick = null, pd = 1e9;
        for (let i = 0; i < nBirds; i++) {
          const b = birds[i];
          if (b.mode !== M.CIRCLE) continue;
          const d = Math.hypot(b.pos.x - ply.x, b.pos.z - ply.z);
          if (d > 25 && d < 170 && d + rnd() * 40 < pd) { pd = d + rnd() * 40; pick = b; }
        }
        if (pick) {
          pick.mode = M.FOLLOW;
          pick.timer = R(14, 26);
          pick.side = rnd() < 0.5 ? -1 : 1;
          pick.lat = R(9, 17);
          pick.up = R(10, 18) * (altK < 1 ? 0.7 : 1);
          pick.along = R(14, 32); // un peu devant : visible depuis la caméra de poursuite
        }
      }
    }

    // plongeon pour attraper un poisson
    diveTimer -= dt;
    if (diveTimer <= 0) {
      diveTimer = R(7, 13);
      let busy = false;
      for (let i = 0; i < nBirds; i++) { const m = birds[i].mode; if (m === M.APPROACH || m === M.DIVE || m === M.UNDER || m === M.EMERGE) busy = true; }
      if (!busy) {
        let pick = null, pd = 1e9;
        for (let i = 0; i < nBirds; i++) {
          const b = birds[i];
          if (b.mode !== M.CIRCLE) continue;
          const d = b.pos.distanceTo(cam);
          if (d > 25 && d < 150 && d < pd) { pd = d; pick = b; }
        }
        if (pick) {
          for (let t = 0; t < 8; t++) {
            const d = R(45, 85), lat = (rnd() < 0.5 ? -1 : 1) * R(14, 30);
            const x = ply.x + pfX * d - pfZ * lat, z = ply.z + pfZ * d + pfX * lat;
            if (insideIsland(x, z, 4)) continue;
            pick.dx = x; pick.dz = z;
            pick.mode = M.APPROACH;
            pick.timer = 7;
            break;
          }
        }
      }
    }

    for (let i = 0; i < nBirds; i++) {
      const b = birds[i];
      updateBird(b, dt, U.uTime.value);
      integrateFlight(b, dt);
      // jamais à moins de 8 m de la caméra
      _v.subVectors(b.pos, cam);
      const d2 = _v.lengthSq();
      if (d2 < MIN_CAM * MIN_CAM) {
        const d = Math.sqrt(d2) || 1e-3;
        if (d < 1e-3) _v.set(0, 1, 0);
        b.pos.copy(cam).addScaledVector(_v, MIN_CAM / Math.max(d, 1e-3));
        if (b.mode === M.PERCH) flush(b, cam.x, cam.z);
      }
      animate(b, dt);
      writeInstance(b);
    }
    commit();

    // cris de mouettes
    callTimer -= dt;
    if (callTimer <= 0) {
      let found = callArmed;
      if (!found) {
        let bd = 40 * 40;
        for (let i = 0; i < nBirds; i++) {
          const b = birds[i];
          const d2 = b.pos.distanceToSquared(cam);
          if (d2 < bd && (b.mode !== M.PERCH || rnd() < 0.3)) { bd = d2; callX = b.pos.x; callY = b.pos.y; callZ = b.pos.z; found = true; }
        }
      }
      callArmed = false;
      if (found) {
        evt.position.set(callX, callY, callZ);
        if (TT.emit) TT.emit('gullCall', evt);
        lastCall = U.uTime.value;
        callTimer = R(4.5, 9);
      } else callTimer = 0.7;
    }
  }

  function setLevel(level) {
    let L = level;
    if (typeof level === 'number' && TT.Levels) L = TT.Levels[level];
    const sky = (L && L.sky) || (typeof level === 'string' ? level : 'day');
    theme = sky;
    altK = sky === 'storm' ? 0.5 : 1;
    U.uGold.value = sky === 'sunset' ? 1 : sky === 'afternoon' ? 0.25 : 0;
    if (sky === 'sunset') { U.uGoldCol.value.setHex(0xffb347); U.uGoldTint.value.setHex(0xffcf9a); }
    else { U.uGoldCol.value.setHex(0xffd27a); U.uGoldTint.value.setHex(0xffeccc); }
    placed = false; // repositionne tout au prochain update (le parcours a pu changer)
  }

  TT.Birds = {
    init,
    update,
    setLevel,
    setRacers(r) { explicitRacers = r && r.length ? r : null; },
    setVisible(v) { if (root) root.visible = !!v; },
    get root() { return root; },
    get count() { return nBirds; },
    get trianglesPerBird() { return geo ? geo.attributes.position.count / 3 : 0; },
    get theme() { return theme; },
    _birds: birds,
    _M: M,
  };
})();
