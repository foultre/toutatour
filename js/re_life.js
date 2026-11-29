// TOUTATOUR — niveau 9 « Île de Ré » : la vie de l'île.
// Figurants instanciés animés dans le vertex shader (touristes, enfants qui font des châteaux de sable, plein de
// petits Eliot blonds aux cheveux mi-longs en slip de bain), Alma (le vrai modèle de models.js) qui joue dans l'eau
// le long du parcours, parasols, serviettes, vélos, crabes, châteaux de sable que la mer défait (et que les enfants
// refont), mouettes qui font caca sur la tête des gens (et parfois du joueur), surfeurs / planches à voile /
// kitesurfs / foils dans la tempête, kayaks / paddles / bouée tractée / voiliers au soleil.
// Aucun figurant sur la piste ; les nageurs plongent quand un jet ski arrive (jamais de piège).
// API : TT.ReLife.build(scene, group, { world, course, quality, ll, places, rnd }) → { update, postCamera, dispose, stats }
(function () {
  'use strict';
  const TT = window.TT;
  if (!TT || !window.THREE) return;
  const V3 = THREE.Vector3;
  const PI = Math.PI, TAU = PI * 2;
  const clamp = TT.clamp, lerp = TT.lerp, sstep = TT.smoothstep;

  // ---------------------------------------------------------------------------
  // Personnage générique (≈ 1 m de haut, face +Z, pieds à y = 0) : parties animables + 3 coiffures
  // aPart : 0 corps · 1 bras G · 2 bras D · 3 jambe G · 4 jambe D · 5/6/7 coiffure 0/1/2 · 8 caca de mouette
  // aMat  : 0 peau · 1 cheveux · 2 bas (slip / maillot) · 3 haut (ou peau) · 4 encre · 5 joues · 6 blanc
  // ---------------------------------------------------------------------------
  function personGeo(U) {
    const L = [];
    const add = (g, mat, part, m) => { if (m) g.applyMatrix4(m); L.push([g, mat, part]); };
    const S = (r, w, h, t0, t1) => new THREE.SphereGeometry(r, w || 8, h || 6, 0, TAU, t0 || 0, t1 || PI);
    const M = U.M;
    for (const s of [-1, 1]) {
      const part = s < 0 ? 3 : 4;
      add(new THREE.CylinderGeometry(0.055, 0.048, 0.3, 5, 1, true), 0, part, M(s * 0.075, 0.19, 0));
      add(S(0.058, 5, 4), 0, part, M(s * 0.075, 0.035, 0.03, 0, 0, 0, 1, 0.55, 1.5));
    }
    add(S(0.165, 8, 5), 2, 0, M(0, 0.375, 0, 0, 0, 0, 0.98, 0.5, 0.82)); // slip / bas du maillot
    add(S(0.155, 8, 6), 3, 0, M(0, 0.5, 0.005, 0, 0, 0, 1, 1.12, 0.85)); // torse (bonne bedaine)
    add(S(0.175, 10, 7), 0, 0, M(0, 0.8, 0)); // tête
    for (const s of [-1, 1]) {
      add(S(0.026, 5, 3), 4, 0, M(s * 0.06, 0.825, 0.157)); // yeux
      add(S(0.034, 5, 3), 5, 0, M(s * 0.1, 0.77, 0.132, 0, 0, 0, 1, 0.7, 0.45)); // joues roses
      add(S(0.03, 4, 3), 0, 0, M(s * 0.172, 0.8, 0, 0, 0, 0, 0.5, 1, 0.8)); // oreilles
    }
    const smile = new THREE.TorusGeometry(0.045, 0.012, 3, 6, PI);
    smile.rotateZ(PI);
    add(smile, 4, 0, M(0, 0.76, 0.16));
    for (const s of [-1, 1]) {
      const part = s < 0 ? 1 : 2;
      add(new THREE.CylinderGeometry(0.043, 0.038, 0.27, 5, 1, true), 0, part, M(s * 0.195, 0.495, 0));
      add(S(0.05, 5, 4), 0, part, M(s * 0.195, 0.345, 0));
    }
    // coiffure 0 : Eliot (blond, mi-longs ébouriffés : calotte, mèches sur les côtés jusqu'à la mâchoire, frange)
    add(S(0.19, 10, 5, 0, PI * 0.56), 1, 5, M(0, 0.815, -0.012, -0.18));
    for (const s of [-1, 1]) add(S(0.1, 6, 4), 1, 5, M(s * 0.148, 0.74, -0.03, 0, 0, s * 0.2, 0.5, 1.15, 0.85));
    add(S(0.15, 7, 4), 1, 5, M(0, 0.74, -0.085, 0, 0, 0, 1.15, 0.95, 0.62));
    for (let k = -1; k <= 1; k++) add(S(0.06, 5, 3), 1, 5, M(k * 0.075, 0.9 - Math.abs(k) * 0.015, 0.13 - Math.abs(k) * 0.012, 0.3, 0, k * 0.3, 0.95, 0.6, 0.6));
    add(S(0.05, 5, 3), 1, 5, M(0.03, 0.99, 0.02, 0, 0, 0.5, 0.6, 1.2, 0.6)); // épi
    // coiffure 1 : courts
    add(S(0.183, 10, 5, 0, PI * 0.5), 1, 6, M(0, 0.815, -0.01, -0.2));
    // coiffure 2 : longs + queue de cheval
    add(S(0.188, 10, 5, 0, PI * 0.55), 1, 7, M(0, 0.815, -0.01, -0.18));
    add(S(0.15, 7, 4), 1, 7, M(0, 0.66, -0.1, 0, 0, 0, 1.15, 1.4, 0.55));
    add(S(0.06, 5, 4), 1, 7, M(0, 0.86, -0.2, 0, 0, 0, 0.9, 1.5, 0.9));
    // caca de mouette (affiché quand une mouette a visé juste)
    add(S(0.07, 6, 4), 6, 8, M(0.02, 0.99, 0.02, 0, 0, 0, 1, 0.45, 1));
    add(S(0.035, 5, 3), 6, 8, M(0.06, 0.95, 0.09, 0, 0, 0, 0.8, 1.3, 0.8));
    // assemblage
    let nv = 0, ni = 0;
    for (const [g] of L) { nv += g.attributes.position.count; ni += g.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), part = new Float32Array(nv), mat = new Float32Array(nv), col = new Float32Array(nv * 3).fill(1);
    const idx = new Uint16Array(ni);
    let ov = 0, oi = 0;
    for (const [g, m, p] of L) {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, ov * 3);
      nor.set(g.attributes.normal.array, ov * 3);
      part.fill(p, ov, ov + n);
      mat.fill(m, ov, ov + n);
      const I = g.index.array;
      for (let i = 0; i < I.length; i++) idx[oi + i] = I[i] + ov;
      oi += I.length; ov += n;
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    geo.setAttribute('aMat', new THREE.BufferAttribute(mat, 1));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  // animations (aAnim.x) : 0 repos · 1 coucou · 2 saute de joie · 3 creuse (château) · 4 nage / éclabousse ·
  // 5 marche · 6 surf accroupi · 7 rame à plat ventre · 8 assis · 9 court en agitant les bras · 10 « beurk ! »
  // · 11 debout bras tendus (planche à voile, kite, paddle) · 12 roulé-boulé
  const PERSON_PARS = `
attribute float aPart;
attribute float aMat;
attribute vec3 aSkin;
attribute vec3 aHair;
attribute vec3 aBot;
attribute vec4 aTop;
attribute vec4 aAnim;
attribute vec4 aAnim2;
uniform float uTimeP;
mat3 rePX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rePZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
vec3 reAnimate(vec3 p) {
  float type = aAnim.x;
  float ph = uTimeP * aAnim.z + aAnim.y;
  float upL = 0.12, upR = 0.12, fwL = 0.0, fwR = 0.0, lgL = 0.0, lgR = 0.0, spL = 0.0, spR = 0.0, lift = 0.0, pitch = 0.0;
  if (type < 0.5) { upL = 0.14 + 0.06 * sin(ph); upR = 0.14 - 0.06 * sin(ph); lift = 0.006 * sin(ph * 2.0); }
  else if (type < 1.5) { upR = 2.55 + 0.35 * sin(ph * 7.0); upL = 0.2; }
  else if (type < 2.5) { upL = 2.7 + 0.25 * sin(ph * 9.0); upR = 2.7 + 0.25 * sin(ph * 9.0 + 1.0); lift = 0.3 * abs(sin(ph * 3.3)); lgL = lgR = -0.3 * abs(sin(ph * 3.3)); }
  else if (type < 3.5) { lgL = lgR = -1.5; lift = -0.27; fwL = 1.2 + 0.5 * sin(ph * 6.0); fwR = 1.2 + 0.5 * sin(ph * 6.0 + 2.0); pitch = 0.35; upL = upR = 0.25; }
  else if (type < 4.5) { fwL = 2.3 + 1.3 * sin(ph * 5.0); fwR = 2.3 - 1.3 * sin(ph * 5.0); upL = upR = 0.5; lift = 0.06 * sin(ph * 2.5); }
  else if (type < 5.5) { lgL = 0.55 * sin(ph * 7.0); lgR = -lgL; fwL = -lgL * 0.8; fwR = lgL * 0.8; lift = 0.025 * abs(sin(ph * 14.0)); }
  else if (type < 6.5) { spL = spR = 0.32; upL = 1.35 + 0.18 * sin(ph * 2.0); upR = 1.25 + 0.18 * sin(ph * 2.0 + 1.3); lift = -0.05; pitch = 0.25; lgL = lgR = -0.25; }
  else if (type < 7.5) { fwL = ph * 4.0; fwR = ph * 4.0 + 3.14159; upL = upR = 0.2; }
  else if (type < 8.5) { lgL = lgR = -1.45; lift = -0.3; fwL = fwR = -0.55; upL = upR = 0.25; pitch = -0.12; }
  else if (type < 9.5) { lgL = 0.75 * sin(ph * 10.0); lgR = -lgL; upL = 2.4 + 0.5 * sin(ph * 12.0); upR = 2.4 + 0.5 * sin(ph * 13.0 + 1.0); lift = 0.05 * abs(sin(ph * 20.0)); }
  else if (type < 10.5) { upL = upR = 2.35; fwL = fwR = 0.55; lift = 0.2 * abs(sin(ph * 8.0)); }
  else if (type < 11.5) { fwL = fwR = 1.35 + 0.08 * sin(ph * 2.0); upL = upR = 0.35; spL = spR = 0.18; pitch = -0.08; }
  else { pitch = ph * 7.0; upL = upR = 2.0; lgL = lgR = -1.2; lift = 0.2; }
  if (aPart > 0.5 && aPart < 2.5) {
    bool left = aPart < 1.5;
    vec3 piv = vec3(left ? -0.195 : 0.195, 0.62, 0.0);
    float up = left ? -upL : upR;
    float fw = left ? fwL : fwR;
    p = piv + rePZ(up) * (rePX(-fw) * (p - piv));
  } else if (aPart > 2.5 && aPart < 4.5) {
    bool left = aPart < 3.5;
    vec3 piv = vec3(left ? -0.075 : 0.075, 0.34, 0.0);
    float lg = left ? lgL : lgR;
    float sp = left ? -spL : spR;
    p = piv + rePZ(sp) * (rePX(lg) * (p - piv));
  } else if (aPart > 4.5 && aPart < 7.5) {
    if (abs(aPart - 5.0 - aAnim.w) > 0.5) p *= 0.0;
  } else if (aPart > 7.5) {
    if (aAnim2.z < 0.5) p *= 0.0;
  }
  vec3 hip = vec3(0.0, 0.34, 0.0);
  p = hip + rePX(pitch) * (p - hip);
  p.y += lift;
  return p;
}
`;
  const PERSON_MAIN = `
  transformed = reAnimate(transformed);
  if (aAnim2.x > 0.5) {
    vec4 rb = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float rsc = max(length(instanceMatrix[1].xyz), 0.01);
    transformed.y += (ttwSurface(rb.xz) - rb.y - aAnim2.y) / rsc;
  }
`;
  function personMaterial(U) {
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TT.toonGradient() });
    m.userData.uTimeP = { value: 0 };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTimeP = m.userData.uTimeP;
      sh.vertexShader = PERSON_PARS + sh.vertexShader
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + PERSON_MAIN)
        .replace('#include <color_vertex>', `#include <color_vertex>
  {
    vec3 cc = aMat < 0.5 ? aSkin : aMat < 1.5 ? aHair : aMat < 2.5 ? aBot : aMat < 3.5 ? mix(aSkin, aTop.rgb, aTop.a)
      : aMat < 4.5 ? vec3(0.06, 0.05, 0.1) : aMat < 5.5 ? vec3(0.66, 0.36, 0.38) : vec3(0.66);
    vColor = cc;
  }`);
    };
    m.customProgramCacheKey = () => 'rePerson1';
    if (TT.Water && TT.Water.applyUnderwater) TT.Water.applyUnderwater(m);
    return m;
  }
  function personInk(th) {
    const m = new THREE.MeshBasicMaterial({ color: TT.PALETTE.ink, side: THREE.BackSide });
    m.userData.uTimeP = { value: 0 };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTimeP = m.userData.uTimeP;
      sh.vertexShader = PERSON_PARS + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  transformed += normal * ' + th.toFixed(3) + ';\n' + PERSON_MAIN);
    };
    m.customProgramCacheKey = () => 'rePersonInk1';
    if (TT.Water && TT.Water.applyUnderwater) TT.Water.applyUnderwater(m);
    return m;
  }

  // Lot de figurants instanciés : add(...) puis commit()
  function PeopleBatch(geo, mat, ink, cap) {
    const im = new THREE.InstancedMesh(geo, mat, cap);
    im.count = 0;
    im.frustumCulled = false;
    const A = {};
    for (const [k, n] of [['aSkin', 3], ['aHair', 3], ['aBot', 3], ['aTop', 4], ['aAnim', 4], ['aAnim2', 4]]) {
      A[k] = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n);
      A[k].setUsage(THREE.DynamicDrawUsage);
    }
    // géométrie propre au lot (attributs d'instance distincts), mêmes tampons de sommets
    const g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color', 'aPart', 'aMat']) g.setAttribute(k, geo.attributes[k]);
    g.setIndex(geo.index);
    for (const k in A) g.setAttribute(k, A[k]);
    g.boundingSphere = new THREE.Sphere(new V3(), 1e5);
    im.geometry = g;
    const io = ink ? new THREE.InstancedMesh(g, ink, cap) : null;
    if (io) { io.count = 0; io.frustumCulled = false; io.instanceMatrix = im.instanceMatrix; }
    const list = [];
    const _c = new THREE.Color();
    const setC = (attr, i, hex) => { _c.setHex(hex); attr.setXYZ(i, _c.r * 0.66, _c.g * 0.66, _c.b * 0.66); };
    return {
      mesh: im, ink: io, list, attrs: A,
      add(o) {
        // o = { x, y, z, yaw, s, skin, hair, bot, top (hex|null), anim, phase, speed, style, swim (profondeur m) }
        const i = list.length;
        if (i >= cap) return -1;
        list.push(o);
        o.i = i;
        this.setMatrix(i, o.x, o.y, o.z, o.yaw || 0, o.s || 1, o.pitch || 0, o.roll || 0);
        setC(A.aSkin, i, o.skin);
        setC(A.aHair, i, o.hair);
        setC(A.aBot, i, o.bot);
        _c.setHex(o.top == null ? 0xffffff : o.top);
        A.aTop.setXYZW(i, _c.r * 0.66, _c.g * 0.66, _c.b * 0.66, o.top == null ? 0 : 1);
        A.aAnim.setXYZW(i, o.anim || 0, o.phase || 0, o.speed || 1, o.style || 0);
        A.aAnim2.setXYZW(i, o.swim != null ? 1 : 0, o.swim || 0, 0, 0);
        im.count = list.length;
        if (io) io.count = list.length;
        return i;
      },
      setMatrix(i, x, y, z, yaw, s, pitch, roll) {
        _e.set(pitch || 0, yaw, roll || 0, 'YXZ');
        _q.setFromEuler(_e);
        _p.set(x, y, z); _s.set(s, s, s);
        _m.compose(_p, _q, _s);
        im.setMatrixAt(i, _m);
      },
      setAnim(i, a) { A.aAnim.setX(i, a); A.aAnim.needsUpdate = true; },
      setPoop(i, on) { A.aAnim2.setZ(i, on ? 1 : 0); A.aAnim2.needsUpdate = true; },
      setSwim(i, on, depth) { A.aAnim2.setX(i, on ? 1 : 0); A.aAnim2.setY(i, depth || 0); A.aAnim2.needsUpdate = true; },
      commit() {
        im.instanceMatrix.needsUpdate = true;
        for (const k in A) A[k].needsUpdate = true;
      },
    };
  }
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new V3(), _s = new V3();

  // Foule découpée en lots (un par plage) : lots lointains masqués, contours encrés seulement de près
  function Crowd(geo, mat, ink) {
    const pending = [], batches = [];
    let cur = 0;
    return {
      batches, list: pending,
      group(key) { cur = key; },
      add(o) { o.key = cur; o.pi = pending.length; pending.push(o); return o.pi; },
      commit(root) {
        const by = new Map();
        for (const o of pending) { if (!by.has(o.key)) by.set(o.key, []); by.get(o.key).push(o); }
        for (const list of by.values()) {
          const B = PeopleBatch(geo, mat, ink, list.length);
          let cx = 0, cz = 0;
          for (const o of list) { B.add(o); o.batch = B; cx += o.x; cz += o.z; }
          B.cx = cx / list.length; B.cz = cz / list.length;
          B.r = 0;
          for (const o of list) B.r = Math.max(B.r, Math.hypot(o.x - B.cx, o.z - B.cz));
          B.commit();
          root.add(B.mesh);
          if (B.ink) root.add(B.ink);
          batches.push(B);
        }
      },
      setAnim(o, a) { if (o.batch) o.batch.setAnim(o.i, a); },
      setPoop(o, on) { if (o.batch) o.batch.setPoop(o.i, on); },
      setSwim(o, on, d) { if (o.batch) o.batch.setSwim(o.i, on, d); },
      cull(cp, farD, inkD) {
        for (const B of batches) {
          const d = Math.hypot(B.cx - cp.x, B.cz - cp.z) - B.r;
          B.mesh.visible = d < farD;
          if (B.ink) B.ink.visible = d < inkD;
        }
      },
    };
  }

  // couleurs
  const SKINS = [0xffd9b8, 0xf6c7a0, 0xe8b48c, 0xc98d64, 0x9c6644, 0xffe3cf];
  const HAIRS = [0x3b2a20, 0x6b4630, 0xa4703f, 0xe6c06a, 0x1d1a1a, 0xc95a2a, 0x9a9a9a];
  const SUITS = [0xe8442e, 0x2f7fe0, 0xffc21a, 0x2fcc8f, 0xff5fa8, 0x8b3dff, 0x1fb5c9, 0xffffff, 0xff8a1f];
  const TOPS = [0xffffff, 0xff6f61, 0x6fc3ff, 0xfff176, 0x9be38f, 0xf7a8d8, 0x2b3a67];
  const ELIOT_HAIR = 0xffd54a, ELIOT_SKIN = 0xffcfa6;
  const ELIOT_TRUNKS = [0xe8442e, 0x1f6bff, 0xff8a1f, 0x18b57a, 0xffc21a];

  // ---------------------------------------------------------------------------
  // Petits objets instanciés
  // ---------------------------------------------------------------------------
  function parasolGeo() {
    const pole = new THREE.CylinderGeometry(0.03, 0.035, 2.3, 5);
    pole.translate(0, 1.15, 0);
    const can = new THREE.ConeGeometry(1.25, 0.5, 10, 1, true);
    can.translate(0, 2.25, 0);
    const n = can.attributes.position.count;
    const c = new Float32Array(n * 3);
    const P = can.attributes.position.array;
    for (let i = 0; i < n; i++) {
      const a = Math.atan2(P[i * 3 + 2], P[i * 3]);
      const k = Math.floor(((a + PI) / TAU) * 10 + 0.5) % 2;
      c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k;
    }
    can.setAttribute('color', new THREE.BufferAttribute(c, 3));
    const pc = new Float32Array(pole.attributes.position.count * 3).fill(0.5);
    pole.setAttribute('color', new THREE.BufferAttribute(pc, 3));
    return mergeRaw([pole, can]);
  }
  function mergeRaw(list) {
    let nv = 0, ni = 0;
    for (const g of list) { nv += g.attributes.position.count; ni += g.index.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), idx = new Uint16Array(ni);
    let ov = 0, oi = 0;
    for (const g of list) {
      const n = g.attributes.position.count;
      pos.set(g.attributes.position.array, ov * 3);
      nor.set(g.attributes.normal.array, ov * 3);
      col.set(g.attributes.color.array, ov * 3);
      const I = g.index.array;
      for (let i = 0; i < I.length; i++) idx[oi + i] = I[i] + ov;
      oi += I.length; ov += n;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }
  // parasol : rayures blanches / couleur de l'instance (color.r = 1 → couleur, 0 → blanc ; 0.5 = mât gris)
  function parasolMat() {
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TT.toonGradient(), side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
  #ifdef USE_INSTANCING_COLOR
  vColor = color.r > 0.75 ? instanceColor.rgb : color.r > 0.25 ? vec3(0.5, 0.5, 0.52) : vec3(0.66, 0.66, 0.64);
  #endif`);
    };
    m.customProgramCacheKey = () => 'reParasol1';
    return m;
  }
  function castleGeo(U) {
    const M = U.M, SAND = 0xf0cf8a, SAND2 = 0xe2b86e;
    const p = [];
    p.push({ g: U.CYL(0.75, 0.9, 0.35, 10), c: SAND2, m: M(0, 0.17, 0) });
    p.push({ g: U.BOX(), c: SAND, m: M(0, 0.55, 0, 0, 0, 0, 0.9, 0.45, 0.9) });
    for (const [x, z] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
      p.push({ g: U.CYL(0.17, 0.2, 0.7, 7), c: SAND, m: M(x, 0.7, z) });
      p.push({ g: U.CONE(0.2, 0.3, 7), c: SAND2, m: M(x, 1.2, z) });
    }
    p.push({ g: U.CYL(0.22, 0.26, 0.6, 8), c: SAND, m: M(0, 1.05, 0) });
    p.push({ g: U.CYL(0.012, 0.012, 0.5, 4), c: 0x6b4a2e, m: M(0, 1.6, 0) });
    p.push({ g: U.BOX(), c: 0xe8442e, m: M(0.1, 1.78, 0, 0, 0, 0, 0.2, 0.12, 0.02) });
    p.push({ g: U.CYL(0.2, 0.12, 0.25, 8), c: 0xff4f6a, m: M(1.1, 0.13, 0.4) }); // seau
    return U.merge(p);
  }
  function bikeGeo(U) {
    const M = U.M, p = [];
    for (const x of [-0.55, 0.55]) {
      const t = new THREE.TorusGeometry(0.33, 0.035, 5, 14);
      p.push({ g: t, c: 0x2a2a30, m: M(x, 0.36, 0, 0, PI / 2, 0) });
    }
    p.push({ g: U.BOX(), c: 0xffffff, m: M(0, 0.55, 0, 0, 0, 0.35, 1.0, 0.06, 0.06) });
    p.push({ g: U.BOX(), c: 0xffffff, m: M(-0.2, 0.62, 0, 0, 0, -0.8, 0.55, 0.06, 0.06) });
    p.push({ g: U.BOX(), c: 0x3a3550, m: M(-0.3, 0.9, 0, 0, 0, 0, 0.26, 0.06, 0.12) }); // selle
    p.push({ g: U.BOX(), c: 0xcfcfcf, m: M(0.5, 0.95, 0, 0, 0, 0, 0.06, 0.06, 0.5) }); // guidon
    p.push({ g: U.BOX(), c: 0xc8a46a, m: M(0.66, 0.8, 0, 0, 0, 0, 0.3, 0.22, 0.32) }); // panier
    return U.merge(p);
  }
  function crabGeo(U) {
    const M = U.M, p = [];
    p.push({ g: new THREE.SphereGeometry(0.16, 8, 5), c: 0xe8442e, m: M(0, 0.1, 0, 0, 0, 0, 1.3, 0.55, 1) });
    for (const s of [-1, 1]) {
      p.push({ g: new THREE.SphereGeometry(0.07, 6, 4), c: 0xff5a3a, m: M(s * 0.2, 0.13, 0.16, 0, 0, 0, 1, 0.8, 1.3) });
      p.push({ g: new THREE.SphereGeometry(0.03, 5, 3), c: 0x1d1a2e, m: M(s * 0.05, 0.2, 0.12) });
      for (let k = 0; k < 3; k++) p.push({ g: U.BOX(), c: 0xc8331f, m: M(s * 0.2, 0.05, -0.05 - k * 0.08, 0, 0, s * 0.5, 0.18, 0.025, 0.025) });
    }
    return U.merge(p);
  }
  function boardGeo(U, len, col) {
    const g = new THREE.SphereGeometry(0.5, 10, 4);
    g.scale(0.55, 0.08, len);
    return U.merge([{ g, c: col }, { g: U.BOX(), c: 0x1d1a2e, m: U.M(0, -0.03, -len * 0.42, 0, 0, 0, 0.02, 0.18, 0.12) }]);
  }
  function sailGeo(U, col) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.4, 0, 0, 4.4, 0, 0, 0.6, 2.2, 0, 4.4, 0, 0, 0.4, 0, 0, 0.6, 2.2], 3));
    g.computeVertexNormals();
    g.setIndex([0, 1, 2, 3, 4, 5]);
    return U.merge([{ g, c: col }, { g: U.CYL(0.03, 0.03, 4.2, 5), c: 0xdddddd, m: U.M(0, 2.4, 0) }, { g: U.BOX(), c: 0x333333, m: U.M(0, 1.6, 1.0, 0, 0, 0, 0.04, 0.04, 2.1) }]);
  }
  function kiteGeo(U, col) {
    const g = new THREE.SphereGeometry(4, 12, 4, 0, PI, 0, PI * 0.35);
    g.rotateX(-PI / 2);
    g.scale(1, 0.35, 1);
    return U.merge([{ g, c: col }]);
  }
  function paddleGeo(U) {
    return U.merge([{ g: U.CYL(0.02, 0.02, 1.9, 4), c: 0x333333, m: U.M(0, 0, 0) }, { g: U.BOX(), c: 0xffc21a, m: U.M(0, -0.9, 0, 0, 0, 0, 0.18, 0.4, 0.03) }]);
  }
  function kayakGeo(U, col) {
    const g = new THREE.SphereGeometry(0.5, 10, 5);
    g.scale(0.65, 0.35, 3.6);
    return U.merge([{ g, c: col }, { g: U.CYL(0.26, 0.3, 0.12, 9), c: 0x1d1a2e, m: U.M(0, 0.14, 0.1) }]);
  }
  function tubeGeo(U) {
    const t = new THREE.TorusGeometry(0.8, 0.35, 7, 14);
    t.rotateX(PI / 2);
    return U.merge([{ g: t, c: 0xff5f8f }]);
  }
  function gullGeo(U) {
    const M = U.M;
    const body = U.merge([
      { g: new THREE.SphereGeometry(0.22, 8, 6), c: 0xffffff, m: M(0, 0, 0, 0, 0, 0, 0.8, 0.8, 1.6) },
      { g: new THREE.SphereGeometry(0.13, 7, 5), c: 0xffffff, m: M(0, 0.12, 0.3) },
      { g: U.CONE(0.04, 0.16, 5), c: 0xffc21a, m: M(0, 0.1, 0.48, PI / 2) },
      { g: new THREE.SphereGeometry(0.025, 4, 3), c: 0x111111, m: M(0.07, 0.16, 0.38) },
      { g: new THREE.SphereGeometry(0.025, 4, 3), c: 0x111111, m: M(-0.07, 0.16, 0.38) },
      { g: U.CONE(0.12, 0.25, 4), c: 0xe6e6e6, m: M(0, 0.02, -0.42, -PI / 2) },
    ]);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.15, 0, 0, -0.15, 0.6, 0, 0.1, 0.6, 0, 0.1, 0, 0, -0.15, 0.62, 0, -0.12, 0.6, 0, 0.1, 0.62, 0, -0.12, 1.05, -0.05, -0.12], 3));
    wg.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    wg.computeVertexNormals();
    const wing = U.merge([{ g: wg, c: 0xb7c0d0 }, { g: U.BOX(), c: 0x23202f, m: M(0.9, -0.04, -0.1, 0, 0, -0.1, 0.25, 0.01, 0.06) }]);
    return { body, wing };
  }

  // bulle de BD (sprite, texte court)
  function bubbleSprite(text) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const g = cv.getContext('2d');
    g.fillStyle = '#fffaf0'; g.strokeStyle = '#1d1a2e'; g.lineWidth = 8;
    g.beginPath();
    g.moveTo(40, 14); g.lineTo(216, 14); g.quadraticCurveTo(246, 14, 246, 44); g.lineTo(246, 70); g.quadraticCurveTo(246, 98, 216, 98);
    g.lineTo(120, 98); g.lineTo(96, 122); g.lineTo(98, 98); g.lineTo(40, 98); g.quadraticCurveTo(10, 98, 10, 70); g.lineTo(10, 44); g.quadraticCurveTo(10, 14, 40, 14);
    g.fill(); g.stroke();
    g.fillStyle = '#1d1a2e';
    g.font = '900 44px "Baloo 2","Trebuchet MS",system-ui,sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, 128, 57);
    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true, fog: false });
    mat.userData.noUnderwater = true;
    const sp = new THREE.Sprite(mat);
    sp.scale.set(2.4, 1.2, 1);
    sp.visible = false;
    sp.renderOrder = 40;
    return sp;
  }

  // ---------------------------------------------------------------------------
  // build
  // ---------------------------------------------------------------------------
  TT.ReLife = {};
  TT.ReLife.build = function (scene, group, opts) {
    const U = TT.Re._util;
    const W = opts.world, course = opts.course, ll = opts.ll, PL = opts.places;
    const low = opts.quality === 'low';
    const rnd = TT.rng(4242);
    const root = new THREE.Group();
    root.name = 'TT.ReLife';
    group.add(root);
    const HALF = (course.width || 40) * 0.5;
    const offTrack = (x, z, m) => course.distanceToCenterline(x, z) > HALF + (m == null ? 4 : m);
    const sOf = (x, z) => course.progress(_p.set(x, 0, z)).s;
    const L = { root, people: 0, eliots: 0 };
    const pmat = personMaterial(U), pink = personInk(0.022);
    const pgeo = personGeo(U);

    // --- points de plage le long de la côte de Ré (tous les ~5 m) : position, normale vers la mer, météo ---
    const re = TT.Re.GEO.polys.re;
    const coast = [];
    for (let i = 0; i < re.length; i++) {
      const a = re[i], b = re[(i + 1) % re.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(len / 5));
      for (let k = 0; k < n; k++) {
        const x = a[0] + (b[0] - a[0]) * (k / n), z = a[1] + (b[1] - a[1]) * (k / n);
        const h = 1.25;
        let gx = W.landD(x + h, z) - W.landD(x - h, z), gz = W.landD(x, z + h) - W.landD(x, z - h);
        const gl = Math.hypot(gx, gz) || 1;
        coast.push({ x, z, nx: -gx / gl, nz: -gz / gl }); // n : vers la mer
      }
    }
    for (const c of coast) {
      c.dc = course.distanceToCenterline(c.x, c.z);
      c.s = sOf(c.x, c.z);
      c.w = W.weatherAt(c.s);
    }
    const nearestCoast = (x, z) => {
      let best = null, bd = 1e18;
      for (const c of coast) { const d = (c.x - x) ** 2 + (c.z - z) ** 2; if (d < bd) { bd = d; best = c; } }
      return best;
    };
    // point de plage : à d mètres dans les terres (d > 0) ou en mer (d < 0) depuis le point de côte c, décalé de t le long
    const onCoast = (c, d, t) => {
      const tx = -c.nz, tz = c.nx;
      return [c.x - c.nx * d + tx * t, c.z - c.nz * d + tz * t];
    };

    // --- figurants statiques (plages) + nageurs (bougent avec l'eau dans le shader) ---
    const P = Crowd(pgeo, pmat, pink);
    const parasols = [], parasolCol = [], towels = [], towelCol = [], bikes = [], bikeCol = [], castles = [], crabs = [];
    const swimmers = []; // { i, x, z, ...}
    const beachPeople = []; // cibles des mouettes
    const eliot = (x, y, z, yaw, anim, swim, s) => {
      const o = { x, y, z, yaw, s: s || (0.95 + rnd() * 0.2), skin: ELIOT_SKIN, hair: ELIOT_HAIR, bot: ELIOT_TRUNKS[Math.floor(rnd() * ELIOT_TRUNKS.length)], top: null, anim, phase: rnd() * 10, speed: 0.8 + rnd() * 0.5, style: 0, swim, eliot: true };
      P.add(o);
      L.eliots++;
      return o;
    };
    const tourist = (x, y, z, yaw, anim, kid) => {
      const girl = rnd() < 0.5;
      const o = {
        x, y, z, yaw, s: kid ? 0.95 + rnd() * 0.2 : 1.45 + rnd() * 0.3,
        skin: SKINS[Math.floor(rnd() * SKINS.length)], hair: HAIRS[Math.floor(rnd() * HAIRS.length)], bot: SUITS[Math.floor(rnd() * SUITS.length)],
        top: girl ? SUITS[Math.floor(rnd() * SUITS.length)] : rnd() < 0.35 ? TOPS[Math.floor(rnd() * TOPS.length)] : null,
        anim, phase: rnd() * 10, speed: 0.7 + rnd() * 0.6, style: girl ? 2 : 1,
      };
      P.add(o);
      return o;
    };
    const SUNNY_BEACHES = ["Plage de l'Arnerault", 'Plage nord de Rivedoux-plage', 'Plage sud de Rivedoux-plage', 'Plage de Port Notre-Dame', 'Plage du Lizay', 'Plage de la Saucière', 'Plage du Grand Marchais',
      'Plage de la Redoute', 'Plage de la Loge', 'Plage de Trousse Chemise', 'Plage du Grouin', 'Plage de la Tonille', 'La Cible', 'Plage du Petit Bec', 'Plage de la Conche des Baleines'];
    const STORM_BEACHES = ['Plage de Montamer', 'Plage des Grenettes', 'Plage de Gros Jonc', 'Plage des Gollandières', 'Plage du Peu des Hommes', 'Plage du Martray', 'Plage de la Grange'];
    const ySand = (x, z) => W.groundAt(x, z);
    const castleList = [];
    function beachCluster(name, storm) {
      const p = PL[name];
      if (!p) return;
      const c0 = nearestCoast(p[0], p[1]);
      if (!c0) return;
      P.group(name);
      const nPeople = storm ? 3 : low ? 7 : 12;
      for (let k = 0; k < nPeople; k++) {
        const t = (rnd() - 0.5) * 30, d = 2.5 + rnd() * 5;
        const [x, z] = onCoast(c0, d, t);
        if (W.landD(x, z) < 1.2) continue;
        const y = ySand(x, z) - 0.02;
        const yaw = Math.atan2(c0.nx, c0.nz) + (rnd() - 0.5) * 1.2; // face à la mer
        const r = rnd();
        let o;
        if (storm) o = tourist(x, y, z, yaw + PI, 9, rnd() < 0.3); // ils filent sous la pluie !
        else if (r < 0.4) o = eliot(x, y, z, yaw, rnd() < 0.5 ? 1 : 2, null);
        else if (r < 0.75) o = tourist(x, y, z, yaw, rnd() < 0.5 ? 8 : 0, rnd() < 0.3);
        else o = tourist(x, y, z, yaw, 5, rnd() < 0.5);
        if (o) beachPeople.push(o);
        if (!storm && rnd() < 0.55) {
          const a = rnd() * TAU;
          towels.push(U.M(x + Math.cos(a) * 0.9, y + 0.03, z + Math.sin(a) * 0.9, 0, yaw + (rnd() - 0.5) * 0.5, 0));
          towelCol.push(SUITS[Math.floor(rnd() * SUITS.length)]);
        }
      }
      if (!storm) {
        for (let k = 0; k < 6; k++) {
          const [x, z] = onCoast(c0, 3 + rnd() * 5, (rnd() - 0.5) * 30);
          if (W.landD(x, z) < 1.5) continue;
          parasols.push(U.M(x, ySand(x, z) - 0.25, z, (rnd() - 0.5) * 0.25, rnd() * TAU, (rnd() - 0.5) * 0.25));
          parasolCol.push([0xe8442e, 0x2f7fe0, 0xffc21a, 0x2fcc8f, 0xff5fa8, 0x1fb5c9][Math.floor(rnd() * 6)]);
        }
        // châteaux de sable au bord de l'eau + enfants qui creusent (un petit Eliot, souvent)
        for (let k = 0; k < 2; k++) {
          const t = (rnd() - 0.5) * 24;
          const [x, z] = onCoast(c0, 1.0 + rnd() * 0.8, t);
          if (W.landD(x, z) < 0.3) continue;
          const y = ySand(x, z) - 0.05;
          const yaw = Math.atan2(c0.nx, c0.nz);
          const cst = { x, y, z, yaw, h: 0, phase: rnd() * 30, kids: [] };
          castleList.push(cst);
          for (const side of [-1, 1]) {
            const kx = x + -c0.nz * side * 1.4 + c0.nx * -0.5, kz = z + c0.nx * side * 1.4 + c0.nz * -0.5;
            const kid = rnd() < 0.6 ? eliot(kx, ySand(kx, kz) - 0.02, kz, yaw + PI + side * 0.9, 3, null) : tourist(kx, ySand(kx, kz) - 0.02, kz, yaw + PI + side * 0.9, 3, true);
            if (kid) cst.kids.push(kid);
          }
        }
        // vélos garés en rang derrière la plage
        const [bx, bz] = onCoast(c0, 10 + rnd() * 3, (rnd() - 0.5) * 10);
        if (W.landD(bx, bz) > 6) {
          const yaw = Math.atan2(-c0.nz, c0.nx);
          const n = 3 + Math.floor(rnd() * 4);
          for (let k = 0; k < n; k++) {
            const x = bx + Math.cos(yaw) * 0, z = bz;
            const ox = -c0.nz * (k - n / 2) * 0.7, oz = c0.nx * (k - n / 2) * 0.7;
            bikes.push(U.M(x + ox, ySand(x + ox, z + oz), z + oz, 0, Math.atan2(c0.nx, c0.nz) + PI / 2 + (rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.15));
            bikeCol.push([0xe8442e, 0x2f7fe0, 0xffc21a, 0x2fcc8f, 0xffffff, 0xff8a1f][Math.floor(rnd() * 6)]);
          }
        }
        // crabes sur l'estran
        for (let k = 0; k < 3; k++) {
          const [x, z] = onCoast(c0, -0.5 + rnd() * 1.5, (rnd() - 0.5) * 30);
          crabs.push({ x, z, tx: -c0.nz, tz: c0.nx, ph: rnd() * 10, sp: 0.6 + rnd() * 0.6, y: ySand(x, z) });
        }
      }
      // baigneurs : petits Eliot qui éclaboussent dans l'eau peu profonde (jamais sur la piste)
      const nSwim = storm ? 0 : low ? 3 : 6;
      for (let k = 0; k < nSwim; k++) {
        const [x, z] = onCoast(c0, -(2 + rnd() * 7), (rnd() - 0.5) * 32);
        if (W.landD(x, z) > -1.2 || !offTrack(x, z, 4)) continue;
        const s = 0.95 + rnd() * 0.2;
        const yaw = Math.atan2(-c0.nx, -c0.nz) + (rnd() - 0.5) * 2;
        const o = rnd() < 0.75 ? eliot(x, 0, z, yaw, rnd() < 0.6 ? 4 : 2, 0.62 * s, s) : tourist(x, 0, z, yaw, 4, true);
        if (o.swim == null) o.swim = 0.62 * o.s;
        swimmers.push({ o, x, z, duck: 0 });
      }
    }
    for (const n of SUNNY_BEACHES) beachCluster(n, false);
    for (const n of STORM_BEACHES) beachCluster(n, true);
    // encore des petits Eliot un peu partout dans l'eau au bord (côté soleil)
    for (let k = 0; k < (low ? 12 : 30); k++) {
      const c = coast[Math.floor(rnd() * coast.length)];
      if (c.w > 0.2) continue;
      const [x, z] = onCoast(c, -(2 + rnd() * 6), 0);
      if (W.landD(x, z) > -1.2 || !offTrack(x, z, 4)) continue;
      const s = 0.95 + rnd() * 0.2;
      P.group('eau' + Math.round(x / 120) + '_' + Math.round(z / 120));
      const o = eliot(x, 0, z, rnd() * TAU, rnd() < 0.7 ? 4 : 1, 0.62 * s, s);
      swimmers.push({ o, x, z, duck: 0 });
    }
    P.commit(root);
    L.people = P.list.length;

    // instances simples
    const addInst = (geo, mat, mats, cols) => {
      if (!mats.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      const c = new THREE.Color();
      for (let i = 0; i < mats.length; i++) {
        im.setMatrixAt(i, mats[i]);
        if (cols) im.setColorAt(i, c.setHex(cols[i]).multiplyScalar(0.66));
      }
      im.frustumCulled = false;
      root.add(im);
      return im;
    };
    addInst(parasolGeo(), parasolMat(), parasols, parasolCol);
    const towelGeo = new THREE.BoxGeometry(1.7, 0.03, 0.85);
    addInst(towelGeo, new THREE.MeshToonMaterial({ gradientMap: TT.toonGradient() }), towels, towelCol);
    addInst(bikeGeo(U), new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: TT.toonGradient() }), bikes, bikeCol);
    const castleIM = (() => {
      const im = new THREE.InstancedMesh(castleGeo(U), U.vcMat(), Math.max(1, castleList.length));
      im.count = castleList.length;
      im.frustumCulled = false;
      root.add(im);
      return im;
    })();
    const crabIM = (() => {
      const im = new THREE.InstancedMesh(crabGeo(U), U.vcMat(), Math.max(1, crabs.length));
      im.count = crabs.length;
      im.frustumCulled = false;
      root.add(im);
      return im;
    })();
    L.counts = { parasols: parasols.length, towels: towels.length, bikes: bikes.length, castles: castleList.length, crabs: crabs.length, swimmers: swimmers.length };

    // --- figurants dynamiques (surf, planche à voile, kite, foil, paddle, kayak, bouée tractée) ---
    const D = PeopleBatch(pgeo, pmat, pink, 64);
    root.add(D.mesh);
    if (D.ink) root.add(D.ink);
    const dyn = []; // { kind, o (personne), parts: [Object3D], x, z, ... }
    const mkMesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat || U.vcMat()); m.matrixAutoUpdate = true; root.add(m); return m; };
    const boards = [boardGeo(U, 2.1, 0xffffff), boardGeo(U, 2.1, 0xffc21a), boardGeo(U, 2.1, 0x2fcc8f), boardGeo(U, 2.6, 0xff5f8f)];
    const sails = [sailGeo(U, 0xff4f6a), sailGeo(U, 0x2fb5ff), sailGeo(U, 0xffd23f)];
    const kites = [kiteGeo(U, 0xff2f6f), kiteGeo(U, 0x2fcc8f), kiteGeo(U, 0xffa41a)];
    const paddleG = paddleGeo(U);
    const lineMat = new THREE.LineBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.6 });
    // zone de tempête : côte exposée à la houle (masque de la houle de tempête au large du point de côte)
    const _sm = { mask: 0, height: 0, eta: 0 };
    const maskAt = (x, z) => (TT.Water && TT.Water.stormAt ? TT.Water.stormAt(x, z, _sm).mask : 0);
    for (const c of coast) c.m = maskAt(c.x - c.nx * -40, c.z - c.nz * -40);
    const stormPts = coast.filter((c) => c.m > 0.5);
    const sunPts = coast.filter((c) => c.w < 0.05 && c.m < 0.01);
    // point en mer à d ∈ [dmin, dmax] de la côte, hors piste ; R : rayon du circuit (entièrement dans l'eau)
    function seaPoint(list, dmin, dmax, R, needMask) {
      for (let k = 0; k < 60; k++) {
        const c = list[Math.floor(rnd() * list.length)];
        if (!c) return null;
        const d = dmin + rnd() * (dmax - dmin);
        const [x, z] = onCoast(c, -d, 0);
        if (W.landD(x, z) > -8 || !offTrack(x, z, 8)) continue;
        if (needMask && maskAt(x, z) < needMask) continue;
        let ok = true;
        if (R) {
          for (let q = 0; q < 12 && ok; q++) {
            const a = (q / 12) * TAU, px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R * 0.55;
            if (W.landD(px, pz) > -6 || !offTrack(px, pz, 6)) ok = false;
          }
        }
        if (!ok) continue;
        return [x, z, c];
      }
      return null;
    }
    const addDyn = (kind, list, dmin, dmax, extra) => {
      const pnt = seaPoint(list, dmin, dmax, extra && extra.R, kind === 'surf' ? 0.3 : kind === 'paddle' || kind === 'kayak' ? 0 : 0.1);
      if (!pnt) return;
      const [x, z] = pnt;
      const isEliot = rnd() < 0.35;
      // combinaisons de couleurs vives : bien lisibles sur la mer sombre de la tempête
      const WET = [0xff3b5c, 0xffd23f, 0x2fb5ff, 0x2fe08f, 0xff8a1f];
      const wet = kind === 'surf' || kind === 'wind' || kind === 'kite' || kind === 'foil';
      const o = { x, y: 0, z, yaw: 0, s: isEliot ? 1.2 : 1.7, skin: isEliot ? ELIOT_SKIN : SKINS[Math.floor(rnd() * 4)], hair: isEliot ? ELIOT_HAIR : HAIRS[Math.floor(rnd() * HAIRS.length)],
        bot: wet ? 0x1d1a2e : SUITS[Math.floor(rnd() * SUITS.length)], top: wet ? WET[Math.floor(rnd() * WET.length)] : null,
        anim: 0, phase: rnd() * 10, speed: 1, style: isEliot ? 0 : 1 };
      if (D.add(o) < 0) return;
      const it = Object.assign({ kind, o, x, z, ax: x, az: z, yaw: rnd() * TAU, t: rnd() * 10, st: 0, stT: 0, parts: [] }, extra || {});
      dyn.push(it);
      return it;
    };
    const nSurf = low ? 6 : 12;
    for (let k = 0; k < nSurf; k++) { const it = addDyn('surf', stormPts, 8, 60); if (it) it.parts.push(mkMesh(boards[k % 4])); }
    for (let k = 0; k < (low ? 2 : 4); k++) { const it = addDyn('wind', stormPts, 20, 150, { R: 14 + rnd() * 12 }); if (it) { it.parts.push(mkMesh(boards[k % 4]), mkMesh(sails[k % 3])); } }
    for (let k = 0; k < (low ? 2 : 4); k++) {
      const it = addDyn('kite', stormPts.concat(coast.filter((c) => c.w > 0.15 && c.w < 0.6)), 15, 150, { R: 15 + rnd() * 12 });
      if (it) {
        const kite = mkMesh(kites[k % 3]);
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
        const line = new THREE.Line(lg, lineMat);
        line.frustumCulled = false;
        root.add(line);
        it.parts.push(mkMesh(boards[k % 4]), kite, line);
      }
    }
    for (let k = 0; k < (low ? 2 : 3); k++) {
      const it = addDyn('foil', coast.filter((c) => c.w > 0.2), 15, 120, { R: 12 + rnd() * 10 });
      if (it) {
        const mast = mkMesh(U.merge([{ g: U.CYL(0.03, 0.03, 0.9, 5), c: 0x333333, m: U.M(0, -0.45, 0) }, { g: U.BOX(), c: 0x333333, m: U.M(0, -0.9, 0, 0, 0, 0, 0.9, 0.03, 0.2) }]));
        it.parts.push(mkMesh(boards[(k + 1) % 4]), mast);
      }
    }
    for (let k = 0; k < (low ? 4 : 8); k++) {
      const it = addDyn(k % 2 ? 'paddle' : 'kayak', sunPts, 10, 60, { R: 8 + rnd() * 8 });
      if (it) {
        if (it.kind === 'paddle') it.parts.push(mkMesh(boards[3]), mkMesh(paddleG));
        else it.parts.push(mkMesh(kayakGeo(U, [0xffc21a, 0xe8442e, 0x2fcc8f][k % 3])), mkMesh(paddleG));
      }
    }
    // petits voiliers au soleil (modèle de scenery.js), sur de grands cercles loin de la piste
    const sails2 = [];
    for (let k = 0; k < (low ? 2 : 5); k++) {
      const R = 18 + rnd() * 14;
      const pnt = seaPoint(sunPts, 30, 120, R, 0);
      if (!pnt || !TT.Scenery || !TT.Scenery.createBoat) continue;
      const b = TT.Scenery.createBoat(k % 3 === 2 ? 'catamaran' : 'sailboat');
      const obj = b && b.group ? b.group : b;
      if (!obj) continue;
      root.add(obj);
      sails2.push({ obj, upd: b && b.update ? b.update.bind(b) : null, cx: pnt[0], cz: pnt[1], R, ph: rnd() * TAU, dir: rnd() < 0.5 ? 1 : -1 });
    }
    // bouée tractée : bateau à moteur (scenery) + bouée avec deux petits Eliot hurlant de joie
    const tows = [];
    for (let k = 0; k < (low ? 1 : 2); k++) {
      const pnt = seaPoint(sunPts, 22, 55);
      if (!pnt) continue;
      const boat = TT.Scenery && TT.Scenery.createBoat ? TT.Scenery.createBoat('rowboat') : null;
      const bobj = boat && boat.group ? boat.group : boat;
      if (bobj) root.add(bobj);
      const tube = mkMesh(tubeGeo(U));
      const kids = [];
      for (let j = 0; j < 2; j++) {
        const o = { x: pnt[0], y: 0, z: pnt[1], yaw: 0, s: 1, skin: ELIOT_SKIN, hair: ELIOT_HAIR, bot: ELIOT_TRUNKS[j], top: null, anim: 2, phase: j, speed: 1.2, style: 0 };
        if (D.add(o) >= 0) kids.push(o);
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const rope = new THREE.Line(lg, lineMat);
      rope.frustumCulled = false;
      root.add(rope);
      tows.push({ boat: bobj, tube, kids, rope, cx: pnt[0], cz: pnt[1], R: 16 + rnd() * 8, ph: rnd() * TAU });
    }
    D.commit();

    // --- Alma (vrai modèle) : joue dans l'eau à plusieurs endroits du parcours ---
    const almaChar = (TT.Characters || []).find((c) => c.id === 'alma');
    const almas = [];
    const almaSpots = [];
    let twin = null;
    const buddies = []; // petits Eliot qui nagent à côté d'Alma (ils se parlent)
    if (almaChar && TT.Models && TT.Models.createRider) {
      // points le long de la piste, côté terre, dans l'eau peu profonde (soleil surtout, un dans la tempête)
      for (let s = 90; s < course.finishS - 40; s += 70) {
        const T = course.tangentAt(s, new V3()), Pp = course.pointAt(s, new V3());
        for (const side of [1, -1]) {
          const lat = side * (HALF + 7 + rnd() * 5);
          const x = Pp.x - T.z * lat, z = Pp.z + T.x * lat;
          if (W.landD(x, z) > -3) continue;
          if ((W.decorPts || []).some((q) => (q[0] - x) ** 2 + (q[1] - z) ** 2 < 64)) continue;
          almaSpots.push({ x, z, s, yaw: Math.atan2(T.z * side, -T.x * side), w: W.weatherAt(s), tx: T.x, tz: T.z });
          break;
        }
      }
      for (let k = 0; k < 2; k++) {
        const r = TT.Models.createRider(almaChar);
        r.scale.setScalar(1.3);
        r.visible = false;
        if (r.userData.setVest) r.userData.setVest(false);
        root.add(r);
        almas.push({ m: r, spot: null, t: 0, jump: 0, act: 0 });
      }
      // une Alma sur trois a une jumelle à côté (elles se parlent : re_talk.js)
      for (let i = 1; i < almaSpots.length; i += 3) {
        const sp = almaSpots[i], x = sp.x + sp.tx * 2.6, z = sp.z + sp.tz * 2.6;
        if (W.landD(x, z) < -3) sp.twin = { x, z };
      }
      if (almaSpots.some((sp) => sp.twin)) {
        const r = TT.Models.createRider(almaChar);
        r.scale.setScalar(1.3);
        r.visible = false;
        if (r.userData.setVest) r.userData.setVest(false);
        root.add(r);
        twin = { m: r, spot: null };
      }
      // aux autres points (un sur trois), un petit Eliot nage à côté d'Alma
      for (let i = 2; i < almaSpots.length; i += 3) {
        const sp = almaSpots[i], x = sp.x - sp.tx * 3, z = sp.z - sp.tz * 3;
        if (W.landD(x, z) > -2) continue;
        const o = { x, y: 0, z, yaw: Math.atan2(sp.x - x, sp.z - z), s: 1.05, skin: ELIOT_SKIN, hair: ELIOT_HAIR, bot: ELIOT_TRUNKS[i % ELIOT_TRUNKS.length], top: null, anim: 4, phase: i, speed: 1, style: 0, swim: 0.65, eliot: true };
        if (D.add(o) >= 0) buddies.push(o);
      }
      D.commit();
    }
    const bubbles = [bubbleSprite('Coucou !'), bubbleSprite('Beurk !'), bubbleSprite('Beurk !'), bubbleSprite('Youpi !')];
    for (const b of bubbles) root.add(b);
    const bubT = [0, 0, 0, 0];
    const say = (k, x, y, z, dur) => { const b = bubbles[k]; b.position.set(x, y, z); b.visible = true; bubT[k] = dur || 1.6; };

    // --- mouettes qui font caca ---
    const GG = gullGeo(U);
    const NG = low ? 6 : 10;
    const gBody = new THREE.InstancedMesh(GG.body, U.vcMat(), NG), gWing = new THREE.InstancedMesh(GG.wing, U.vcMat(), NG * 2);
    gBody.frustumCulled = gWing.frustumCulled = false;
    root.add(gBody, gWing);
    const gulls = [];
    for (let k = 0; k < NG; k++) gulls.push({ cx: 0, cz: 0, r: 6 + rnd() * 8, h: 7 + rnd() * 5, ph: rnd() * TAU, w: (0.35 + rnd() * 0.3) * (k % 2 ? 1 : -1), x: 0, y: -50, z: 0, target: null, home: null });
    const drops = [];
    const dropGeo = new THREE.SphereGeometry(0.09, 6, 4);
    const dropMat = U.vcMat();
    const dropG = U.merge([{ g: dropGeo, c: 0xffffff }]);
    for (let k = 0; k < 4; k++) { const m = new THREE.Mesh(dropG, dropMat); m.visible = false; root.add(m); drops.push({ m, on: false, vx: 0, vy: 0, vz: 0, t: 0, target: null }); }
    let poopT = 3, playerPoopT = 14, playerSplat = null, playerSplatT = 0;
    const poopIdx = new Set();
    const poopTimers = []; // { o, t, back, done } (tableau : pas d'itérateur alloué à chaque image)

    // ---------------------------------------------------------------------------
    // update
    // ---------------------------------------------------------------------------
    const _v = new V3(), _w = { height: 0, normal: new V3(0, 1, 0), velocity: new V3() };
    let castleT = 0;
    function update(dt, time, camera, racers, w) {
      const cp = camera.position;
      pmat.userData.uTimeP.value = time % 1000;
      pink.userData.uTimeP.value = time % 1000;
      // visibilité grossière : figurants lointains masqués par le brouillard
      const far = lerp(900, 420, w);
      P.cull(cp, far, 120);
      // nageurs : plongent (masqués) quand un jet ski arrive à moins de 5 m
      for (const sw of swimmers) {
        let near = false;
        for (let r = 0; r < racers.length; r++) {
          const sp = racers[r].ski.position;
          const dx = sp.x - sw.x, dz = sp.z - sw.z;
          if (dx * dx + dz * dz < 30) { near = true; break; }
        }
        const target = near ? 1 : 0;
        if (target !== sw.duckT) {
          sw.duckT = target;
          P.setSwim(sw.o, true, sw.o.swim + (near ? 1.6 * sw.o.s : 0));
        }
      }
      // châteaux de sable : construits par les enfants, défaits par la vague qui monte, refaits
      castleT += dt;
      if (castleT > 0.08) {
        for (let i = 0; i < castleList.length; i++) {
          const c = castleList[i];
          const cyc = (time + c.phase) % 26;
          let h, kidAnim;
          if (cyc < 14) { h = sstep(0, 13, cyc); kidAnim = 3; c.splashed = false; }
          else if (cyc < 18) { h = 1; kidAnim = 2; }
          else if (cyc < 22) {
            h = 1 - sstep(18, 22, cyc) * 0.92; kidAnim = 10;
            // la vague qui monte lèche le château
            if (!c.splashed && TT.FX && TT.FX.splash && (c.x - cp.x) ** 2 + (c.z - cp.z) ** 2 < 70 * 70) { c.splashed = true; TT.FX.splash(_p.set(c.x, c.y + 0.1, c.z), 0.3); }
          }
          else { h = 0.08; kidAnim = 3; }
          _m.compose(_p.set(c.x, c.y, c.z), _q.setFromAxisAngle(_v.set(0, 1, 0), c.yaw), _s.set(0.9 + 0.1 * h, Math.max(0.05, h), 0.9 + 0.1 * h));
          castleIM.setMatrixAt(i, _m);
          for (const kd of c.kids) if (kd.anim !== kidAnim) { kd.anim = kidAnim; P.setAnim(kd, kidAnim); }
        }
        castleIM.instanceMatrix.needsUpdate = true;
        castleT = 0;
      }
      // crabes : de côté, aller-retour sur l'estran
      for (let i = 0; i < crabs.length; i++) {
        const c = crabs[i];
        const o = Math.sin(time * 0.6 * c.sp + c.ph) * 1.5;
        const wig = Math.sin(time * 14 + c.ph) * 0.06;
        _m.compose(_p.set(c.x + c.tx * o, c.y + Math.abs(wig) * 0.3, c.z + c.tz * o), _q.setFromAxisAngle(_v.set(0, 1, 0), Math.atan2(c.tz, -c.tx) + wig), _s.set(1, 1, 1));
        crabIM.setMatrixAt(i, _m);
      }
      crabIM.instanceMatrix.needsUpdate = true;
      updateDyn(dt, time, cp);
      updateAlma(dt, time, cp, racers);
      updateGulls(dt, time, cp, racers, w);
      for (let k = 0; k < bubbles.length; k++) if (bubT[k] > 0) { bubT[k] -= dt; if (bubT[k] <= 0) bubbles[k].visible = false; }
      // dialogues des figurants (re_talk.js)
      if (TT.ReTalk && talkOn) { try { TT.ReTalk.update(dt, camera, racers); } catch (e) { talkOn = false; console.warn('[ReLife] ReTalk', e); } }
    }

    // surfeurs : attendent la vague en ramant, la prennent sur la face (glissent avec elle), se font rouler, recommencent
    const SW = W.stormWave;
    const sw0 = TT.Water && TT.Water.storm && TT.Water.storm.waves && TT.Water.storm.waves[0];
    const wdx = sw0 ? sw0.dirX : Math.cos(SW.dir), wdz = sw0 ? sw0.dirZ : Math.sin(SW.dir), wc = sw0 ? sw0.speed : 16;
    const _sa = { mask: 0, height: 0, eta: 0 };
    function updateDyn(dt, time, cp) {
      for (let k = 0; k < dyn.length; k++) {
        const it = dyn[k], o = it.o;
        const dx = it.x - cp.x, dz = it.z - cp.z;
        const far = dx * dx + dz * dz > 330 * 330;
        for (const p of it.parts) p.visible = !far;
        if (far) { D.setMatrix(o.i, it.x, -60, it.z, 0, 0.01); continue; }
        it.t += dt;
        let yaw = it.yaw, pitch = 0, roll = 0, y = 0, anim = 0, lift = 0;
        if (it.kind === 'surf') {
          TT.Water.stormAt(it.x, it.z, _sa);
          const amp = SW.A;
          if (it.st === 0) { // rame vers le large
            anim = 7;
            it.x -= wdx * 1.2 * dt; it.z -= wdz * 1.2 * dt;
            yaw = Math.atan2(-wdx, -wdz);
            pitch = PI / 2 - 0.1;
            if (_sa.mask > 0.25 && _sa.eta > -0.1 * amp && _sa.eta < 0.45 * amp && it.t > 3) { it.st = 1; it.t = 0; it.side = rnd() < 0.5 ? -1 : 1; }
          } else if (it.st === 1) { // glisse sur la face
            anim = 6;
            const lat = it.side * 5;
            it.x += (wdx * wc * 0.98 + -wdz * lat) * dt; it.z += (wdz * wc * 0.98 + wdx * lat) * dt;
            yaw = Math.atan2(-(wdx + -wdz * it.side * 0.6), -(wdz + wdx * it.side * 0.6));
            if (it.t > 4 + (k % 3) || _sa.mask < 0.2) { it.st = 2; it.t = 0; if (TT.FX && TT.FX.splash && (it.x - cp.x) ** 2 + (it.z - cp.z) ** 2 < 90 * 90) TT.FX.splash(_p.set(it.x, TT.Water.heightAt(it.x, it.z), it.z), 0.35); }
          } else { // roulé-boulé puis retour au point de départ
            anim = 12;
            lift = -0.8 * sstep(0, 1.2, it.t);
            if (it.t > 1.4) { it.st = 0; it.t = 0; it.x = it.ax; it.z = it.az; }
          }
          TT.Water.sample(it.x, it.z, _w);
          y = _w.height;
          if (it.st === 1) { pitch = -Math.asin(clamp(_w.normal.x * Math.sin(yaw) + _w.normal.z * Math.cos(yaw), -0.6, 0.6)); }
          const b = it.parts[0];
          b.position.set(it.x, y + 0.05 + lift, it.z);
          b.rotation.set(it.st === 0 ? 0 : pitch, yaw, 0, 'YXZ');
          if (it.st === 0) D.setMatrix(o.i, it.x + Math.sin(yaw) * 0.45, y + 0.16, it.z + Math.cos(yaw) * 0.45, yaw + PI, o.s, PI / 2 - 0.12, 0);
          else D.setMatrix(o.i, it.x, y + 0.1 + lift, it.z, yaw + PI / 2 * it.side, o.s, 0, it.st === 2 ? time * 9 : 0);
        } else {
          // circuits elliptiques (planche à voile, kite, foil, paddle, kayak)
          const R = it.R || 20;
          const sp = it.kind === 'wind' || it.kind === 'kite' ? 7 : it.kind === 'foil' ? 6 : 1.2;
          const a = it.t * sp / R;
          it.x = it.ax + Math.cos(a) * R; it.z = it.az + Math.sin(a) * R * 0.55;
          const tx = -Math.sin(a) * R, tz = Math.cos(a) * R * 0.55;
          yaw = Math.atan2(-tx, -tz);
          TT.Water.sample(it.x, it.z, _w);
          y = _w.height;
          const b = it.parts[0];
          if (it.kind === 'foil') {
            b.position.set(it.x, y + 0.9, it.z);
            b.rotation.set(0, yaw, 0.15);
            it.parts[1].position.set(it.x, y + 0.9, it.z);
            it.parts[1].rotation.set(0, yaw, 0);
            D.setMatrix(o.i, it.x, y + 0.95, it.z, yaw + PI / 2, o.s, 0, 0);
            anim = 6;
          } else if (it.kind === 'paddle' || it.kind === 'kayak') {
            b.position.set(it.x, y + 0.04, it.z);
            b.rotation.set(0, yaw, 0);
            const pd = it.parts[1];
            const st = Math.sin(time * 2.2 + k);
            if (it.kind === 'paddle') {
              D.setMatrix(o.i, it.x, y + 0.1, it.z, yaw + PI, o.s, 0, 0);
              anim = 11;
              pd.position.set(it.x + Math.cos(yaw) * 0.45 * (st > 0 ? 1 : -1), y + 1.3, it.z - Math.sin(yaw) * 0.45 * (st > 0 ? 1 : -1));
              pd.rotation.set(0.5 * st, yaw, 0, 'YXZ');
            } else {
              D.setMatrix(o.i, it.x, y - 0.25, it.z, yaw + PI, o.s, 0, 0);
              anim = 8;
              pd.position.set(it.x, y + 0.75, it.z);
              pd.rotation.set(0, yaw, PI / 2 + 0.6 * st, 'YXZ');
            }
          } else {
            // planche à voile / kite : vitesse, gîte au vent
            roll = 0.35;
            b.position.set(it.x, y + 0.05, it.z);
            b.rotation.set(0, yaw, 0);
            D.setMatrix(o.i, it.x, y + 0.12, it.z, yaw + PI / 2, o.s, 0, -0.25);
            anim = 11;
            if (it.kind === 'wind') {
              const s = it.parts[1];
              s.position.set(it.x, y + 0.1, it.z);
              s.rotation.set(0, yaw + PI, roll, 'YXZ');
            } else {
              const kite = it.parts[1], line = it.parts[2];
              const kx = it.x + wdx * 18 + Math.cos(time * 0.7 + k) * 4, kz = it.z + wdz * 18 + Math.sin(time * 0.6 + k) * 4, ky = y + 15 + Math.sin(time * 0.9 + k) * 2;
              kite.position.set(kx, ky, kz);
              kite.rotation.set(0.3, Math.atan2(wdx, wdz), Math.sin(time * 0.7 + k) * 0.3, 'YXZ');
              const a2 = line.geometry.attributes.position.array;
              a2[0] = it.x; a2[1] = y + 1.4; a2[2] = it.z; a2[3] = kx; a2[4] = ky - 1.2; a2[5] = kz;
              line.geometry.attributes.position.needsUpdate = true;
            }
          }
        }
        if (anim !== o.anim) { o.anim = anim; D.setAnim(o.i, anim); }
      }
      for (const sb of sails2) {
        const dx = sb.cx - cp.x, dz = sb.cz - cp.z;
        sb.obj.visible = dx * dx + dz * dz < 400 * 400;
        if (!sb.obj.visible) continue;
        const a = sb.ph + sb.dir * time * 0.08;
        const x = sb.cx + Math.cos(a) * sb.R, z = sb.cz + Math.sin(a) * sb.R * 0.6;
        const tx = -Math.sin(a) * sb.dir, tz = Math.cos(a) * 0.6 * sb.dir;
        sb.obj.position.set(x, TT.Water.heightAt(x, z), z);
        sb.obj.rotation.set(0.04 * Math.sin(time * 1.3 + sb.ph), Math.atan2(-tx, -tz), 0.12 + 0.05 * Math.sin(time * 0.9 + sb.ph), 'YXZ');
        if (sb.upd) { try { sb.upd(time, 2); } catch (e) { sb.upd = null; } }
      }
      for (const tw of tows) {
        const dx = tw.cx - cp.x, dz = tw.cz - cp.z;
        const vis = dx * dx + dz * dz < 330 * 330;
        if (tw.boat) tw.boat.visible = vis;
        tw.tube.visible = tw.rope.visible = vis;
        if (!vis) { for (const kd of tw.kids) D.setMatrix(kd.i, tw.cx, -60, tw.cz, 0, 0.01); continue; }
        const a = tw.ph + time * 0.38;
        const bx = tw.cx + Math.cos(a) * tw.R, bz = tw.cz + Math.sin(a) * tw.R;
        const yawB = Math.atan2(Math.sin(a), -Math.cos(a));
        const a2 = a - 0.55;
        const tx = tw.cx + Math.cos(a2) * (tw.R + 1.5), tz = tw.cz + Math.sin(a2) * (tw.R + 1.5);
        const hb = TT.Water.heightAt(bx, bz), ht = TT.Water.heightAt(tx, tz);
        if (tw.boat) { tw.boat.position.set(bx, hb, bz); tw.boat.rotation.set(0, yawB, 0); }
        tw.tube.position.set(tx, ht + 0.15 + 0.15 * Math.abs(Math.sin(time * 3)), tz);
        tw.tube.rotation.set(0.15 * Math.sin(time * 2.3), 0, 0.15 * Math.cos(time * 1.9));
        tw.kids.forEach((kd, j) => D.setMatrix(kd.i, tx + (j ? 0.35 : -0.35), ht + 0.15, tz, yawB + PI, kd.s, 0, 0));
        const r = tw.rope.geometry.attributes.position.array;
        r[0] = bx; r[1] = hb + 0.6; r[2] = bz; r[3] = tx; r[4] = ht + 0.5; r[5] = tz;
        tw.rope.geometry.attributes.position.needsUpdate = true;
      }
      D.mesh.instanceMatrix.needsUpdate = true;
    }

    // Alma : apparaît aux deux prochains points devant le joueur, saute, éclabousse, fait coucou
    function updateAlma(dt, time, cp, racers) {
      if (!almas.length) return;
      let pl = null;
      for (const r of racers) if (r.isPlayer) pl = r;
      const s0 = pl && pl.progress ? pl.progress.s : 0;
      // deux points les plus proches devant (ou juste passés) ; almaSpots est trié par s
      let first = -1;
      for (let i = 0; i < almaSpots.length; i++) if (almaSpots[i].s > s0 - 25) { first = i; break; }
      for (let k = 0; k < almas.length; k++) {
        const c = first >= 0 ? almaSpots[first + k] : null;
        const A = almas[k], sp = c && c.s < s0 + 190 ? c : null;
        if (sp !== A.spot) { A.spot = sp; A.t = 0; A.jumpT = 1.5 + k; }
        A.m.visible = !!sp;
        if (!sp) continue;
        A.t += dt;
        const h = TT.Water.heightAt(sp.x, sp.z);
        const dx = cp.x - sp.x, dz = cp.z - sp.z;
        const look = Math.atan2(dx, dz);
        let y = h - 0.15, cheer = 0.3 + 0.7 * Math.max(0, Math.sin(time * 5 + k));
        A.jumpT -= dt;
        if (A.jumpT <= 0 && A.jumpT > -1.0) { // saut en boule hors de l'eau
          const u = -A.jumpT;
          y = h - 0.15 + 4 * 1.8 * u * (1 - u);
          cheer = 1;
          if (A.jumpT > -dt * 1.5 && TT.FX && TT.FX.splash) TT.FX.splash(_p.set(sp.x, h, sp.z), 0.5);
        } else if (A.jumpT <= -1.0) {
          A.jumpT = 2.5 + rnd() * 2.5;
          if (TT.FX && TT.FX.splash) TT.FX.splash(_p.set(sp.x, h, sp.z), 0.6);
        }
        A.m.position.set(sp.x, y, sp.z);
        A.m.rotation.set(0, look + PI, 0);
        A.m.userData.setPose({ cheer, lean: 0.15 * Math.sin(time * 3 + k) });
        if (A.m.userData.updateHair) A.m.userData.updateHair(dt);
        const d2 = dx * dx + dz * dz;
        if (d2 < 30 * 30 && !A.said) { A.said = true; say(k === 0 ? 0 : 3, sp.x, y + 2.6, sp.z, 1.8); }
        if (d2 > 60 * 60) A.said = false;
      }
      // la jumelle : à côté de l'Alma dont le point en a une, saute en décalé
      if (twin) {
        let host = null;
        for (let k = 0; k < almas.length; k++) if (almas[k].spot && almas[k].spot.twin) { host = almas[k]; break; }
        twin.m.visible = !!host;
        if (host) {
          const tw = host.spot.twin, h = TT.Water.heightAt(tw.x, tw.z);
          const u = (time * 0.7) % 3;
          const y = h - 0.15 + (u < 1 ? 4 * 1.6 * u * (1 - u) : 0);
          twin.m.position.set(tw.x, y, tw.z);
          twin.m.rotation.set(0, Math.atan2(cp.x - tw.x, cp.z - tw.z) + PI, 0);
          twin.m.userData.setPose({ cheer: u < 1 ? 1 : 0.3 + 0.7 * Math.max(0, Math.sin(time * 5 + 2)), lean: 0.15 * Math.sin(time * 3 + 2) });
          if (twin.m.userData.updateHair) twin.m.userData.updateHair(dt);
        }
      }
    }

    // mouettes : tournent au-dessus des plages ensoleillées proches ; de temps en temps, plouf, sur une tête
    const sunnyPeople = beachPeople.filter((o) => o.anim !== 9);
    function updateGulls(dt, time, cp, racers, w) {
      // centre des vols : le groupe de plagistes le plus proche de la caméra
      let best = null, bd = 1e18;
      for (const o of sunnyPeople) { const d = (o.x - cp.x) ** 2 + (o.z - cp.z) ** 2; if (d < bd) { bd = d; best = o; } }
      const active = best && bd < 160 * 160 && w < 0.4;
      for (let k = 0; k < gulls.length; k++) {
        const g = gulls[k];
        if (!g.home || (active && Math.hypot(g.home.x - best.x, g.home.z - best.z) > 40)) g.home = best;
        if (!g.home || !active) { g.y = -80; }
        else {
          g.ph += g.w * dt;
          if (g.target) {
            // vole vers la cible puis lâche sa bombe
            const tx = g.target.x, tz = g.target.z;
            g.x += (tx - g.x) * Math.min(1, dt * 1.5);
            g.z += (tz - g.z) * Math.min(1, dt * 1.5);
            g.y += (g.target.y + 6 - g.y) * Math.min(1, dt * 1.5);
          } else {
            g.x = g.home.x + Math.cos(g.ph) * g.r;
            g.z = g.home.z + Math.sin(g.ph) * g.r;
            g.y = W.groundAt(g.home.x, g.home.z) + g.h + Math.sin(time * 0.8 + k) * 0.6;
          }
        }
        const yaw = Math.atan2(-Math.sin(g.ph) * g.w, Math.cos(g.ph) * g.w) + (g.w > 0 ? 0 : PI);
        const flap = Math.sin(time * 9 + k) * 0.55 * (Math.sin(time * 0.6 + k) > -0.2 ? 1 : 0.15);
        _m.compose(_p.set(g.x, g.y, g.z), _q.setFromEuler(_e.set(0, yaw, g.w > 0 ? -0.25 : 0.25, 'YXZ')), _s.set(1.2, 1.2, 1.2));
        gBody.setMatrixAt(k, _m);
        for (const side of [-1, 1]) {
          _m.compose(_p.set(g.x, g.y + 0.05, g.z), _q.setFromEuler(_e.set(0, yaw, side * flap + (g.w > 0 ? -0.25 : 0.25), 'YXZ')), _s.set(side * 1.2, 1.2, 1.2));
          gWing.setMatrixAt(k * 2 + (side > 0 ? 1 : 0), _m);
        }
      }
      gBody.instanceMatrix.needsUpdate = gWing.instanceMatrix.needsUpdate = true;
      // nouveau caca ?
      poopT -= dt;
      if (active && poopT <= 0) {
        poopT = 3 + rnd() * 4;
        const g = gulls[Math.floor(rnd() * gulls.length)];
        const cands = sunnyPeople.filter((o) => (o.x - best.x) ** 2 + (o.z - best.z) ** 2 < 25 * 25 && !poopIdx.has(o));
        if (cands.length && !g.target) g.target = { o: cands[Math.floor(rnd() * cands.length)], x: 0, y: 0, z: 0, t: 0 };
      }
      for (const g of gulls) {
        if (!g.target) continue;
        const T = g.target;
        if (T.o) { T.x = T.o.x; T.z = T.o.z; T.y = T.o.y + T.o.s * 1.0; }
        else if (T.player) { const pp = T.player.ski.position; T.x = pp.x; T.z = pp.z; T.y = pp.y + 1.6; }
        T.t += dt;
        if (Math.hypot(g.x - T.x, g.z - T.z) < 1.2 || T.t > 4) {
          const d = drops.find((q) => !q.on);
          if (d) {
            d.on = true; d.m.visible = true; d.t = 0; d.target = T;
            d.m.position.set(g.x, g.y - 0.2, g.z);
            if (TT.Re.sfx) TT.Re.sfx.gull(0.8);
          }
          g.target = null;
        }
      }
      for (const d of drops) {
        if (!d.on) continue;
        d.t += dt;
        const T = d.target;
        const p = d.m.position;
        p.x += (T.x - p.x) * Math.min(1, dt * 4);
        p.z += (T.z - p.z) * Math.min(1, dt * 4);
        p.y -= (2 + d.t * 9.81) * dt;
        if (p.y <= T.y) {
          d.on = false; d.m.visible = false;
          if (TT.Re.sfx) TT.Re.sfx.splotch(0.8);
          if (T.o) {
            P.setPoop(T.o, true);
            poopIdx.add(T.o);
            const prev = T.o.anim;
            P.setAnim(T.o, 10);
            say(1 + (poopTimers.length % 2), T.o.x, T.o.y + T.o.s * 1.6 + 0.6, T.o.z, 1.6);
            poopTimers.push({ t: 2.2, back: prev, o: T.o, done: false });
          } else if (T.player) {
            hitPlayer(T.player);
          }
        }
      }
      for (let i = poopTimers.length - 1; i >= 0; i--) {
        const pt = poopTimers[i];
        pt.t -= dt;
        if (pt.t <= 0 && !pt.done) { pt.done = true; P.setAnim(pt.o, pt.back); }
        if (pt.t < -25) { P.setPoop(pt.o, false); poopIdx.delete(pt.o); poopTimers.splice(i, 1); }
      }
      // le joueur près d'une plage ensoleillée : une mouette le vise de temps en temps
      playerPoopT -= dt;
      let pl = null;
      for (const r of racers) if (r.isPlayer) pl = r;
      if (pl && active && playerPoopT <= 0 && pl.ski && bd < 70 * 70) {
        playerPoopT = 20 + rnd() * 15;
        const g = gulls.find((q) => !q.target);
        if (g) { g.target = { player: pl, x: 0, y: 0, z: 0, t: 0 }; g.x = pl.ski.position.x + 8; g.z = pl.ski.position.z + 8; g.y = pl.ski.position.y + 10; }
      }
      if (playerSplat) {
        playerSplatT -= dt;
        if (playerSplatT <= 0) { if (playerSplat.parent) playerSplat.parent.remove(playerSplat); playerSplat = null; }
      }
    }
    function hitPlayer(pl) {
      const rider = pl.model && pl.model.userData && pl.model.userData.rider;
      const head = rider && rider.userData.parts && rider.userData.parts.head;
      if (head && !playerSplat) {
        playerSplat = new THREE.Mesh(dropG, dropMat);
        playerSplat.scale.set(2.2, 0.9, 2.2);
        playerSplat.position.set(0.02, (rider.userData.rig && rider.userData.rig.headR) || 0.3, 0.02);
        head.add(playerSplat);
        playerSplatT = 9;
      }
      if (TT.UI && TT.UI.toast) TT.UI.toast('Splotch ! Une mouette t’a fait caca sur la tête !', 'info');
    }

    function postCamera() {}

    // dialogues : figurants parlants (petits Eliot, Alma et sa jumelle) ; hush(k) efface la bulle « Coucou » de l'Alma k
    let talkOn = !!TT.ReTalk;
    if (talkOn) {
      try { TT.ReTalk.attach({ P, swimmers, buddies, almas, twin, hush: (k) => { const b = k === 0 ? 0 : k === 1 ? 3 : -1; if (b >= 0) { bubbles[b].visible = false; bubT[b] = 0; } } }); }
      catch (e) { talkOn = false; console.warn('[ReLife] ReTalk.attach', e); }
    }

    function dispose() {
      // géométries / matériaux libérés par disposeRoot (course.js) ; on détache le caca du joueur
      if (playerSplat && playerSplat.parent) playerSplat.parent.remove(playerSplat);
      if (talkOn && TT.ReTalk.detach) { try { TT.ReTalk.detach(); } catch (e) {} }
      for (const b of bubbles) { if (b.material.map) b.material.map.dispose(); }
    }
    L.update = update;
    L.postCamera = postCamera;
    L.dispose = dispose;
    L.stats = () => ({ people: L.people, eliots: L.eliots, dyn: dyn.length, almaSpots: almaSpots.length, gulls: gulls.length, counts: L.counts });
    L.debug = { P, D, swimmers, gulls, almas, twin, almaSpots, dyn, castles: castleList, beachPeople, hitPlayer, coast };
    return L;
  };
})();
