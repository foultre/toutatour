// TOUTATOUR — faune et fond marin (décor uniquement, aucun effet de jeu).
// API : TT.SeaLife.init(scene) · update(dt, time, camera, racers?) · setLevel(level)
//       extras : stats(), triggerShow('dolphin'|'orca'), triggerFlyingFish(), triggerWhale()
// - 18 espèces (poisson-clown, chirurgiens bleu/jaune, poisson-ange, poisson-papillon, perroquet, ballon, sardines en
//   bancs, mérou, barracuda, thons, poisson-lune, méduses, hippocampes, tortues, raies manta, pastenagues, dauphins),
//   une InstancedMesh par espèce (les 5 petits poissons de récif partagent une mesh à variantes), nage animée dans le
//   vertex shader (ondulation corps/queue, battements d'ailes/nageoires, pulsation), positions CPU recyclées en tore
//   autour de la caméra.
// - 3 tortues de mer géantes (carapace 2,5–3,5 m) : chacune nage sa propre route (0,6–1,2 m/s, cap qui dérive).
//   Parfois l'une croise ou longe le parcours devant le joueur, puis est distancée. Décor uniquement (pas de collision).
// - Fond marin : sable ondulé procédural (−9 m, lagon −2…−4 m autour des îles), rochers, coraux, kelp, étoiles de mer,
//   coquillages, herbiers (grilles d'instances recyclées, déterministes par cellule monde).
// - Spectacles : dauphins / orques qui sautent devant le joueur, baleine qui souffle, poissons volants.
// - Rivière (niveau avec level.river) : faune d'eau douce (truites arc-en-ciel, carpes koï, perches, poissons-chats,
//   brochets, piranhas rigolos, bancs de vairons, crocodiles sous l'eau près des berges, tortues), fond de rivière
//   (lit en ruban le long du tracé sur TT.Course.riverBedY, galets colorés, herbiers, bois morts, nénuphars près des
//   berges). Tout nage relativement à TT.Water.baseLevel (paliers des chutes). Ni requins/dauphins/baleine/raies/méduses.
// Événements émis : 'dolphinShow' {position, kind}, 'whaleSpout' {position, strength} (jamais sur la rivière).
// Rendu : ShaderMaterial maison (toon 3 tons + contour encré au bord + caustiques) + TT.Water.underwaterGLSL.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const TAU = Math.PI * 2;
  const G = 9.81;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rr = (a, b) => a + (b - a) * Math.random();
  const INK = 0x1d1a2e;
  const WHITE = 0xffffff;
  const _c = new THREE.Color();
  const _v = new THREE.Vector3();

  // ---------------------------------------------------------------------------
  // Hash / bruit déterministes
  // ---------------------------------------------------------------------------
  function hash2(ix, iz, s) {
    let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul((s | 0) + 1, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function vnoise(x, z, s) {
    const ix = Math.floor(x), iz = Math.floor(z);
    let fx = x - ix, fz = z - iz;
    fx = fx * fx * (3 - 2 * fx);
    fz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz, s), b = hash2(ix + 1, iz, s), c = hash2(ix, iz + 1, s), d = hash2(ix + 1, iz + 1, s);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }
  const hf = (f, s) => hash2(f, s || 0, 91);

  // ---------------------------------------------------------------------------
  // Fond : hauteur (même formule CPU / GPU)
  // ---------------------------------------------------------------------------
  const MAX_ISL = 16;
  const ISL = new Float32Array(MAX_ISL * 3); // x, z, rayon du pied de plage
  let islN = 0;
  const LAGOON_Y = -1.7, LAGOON_W = 40;
  function floorBase(x, z) {
    return -9 + 0.45 * Math.sin(x * 0.061 + 1.7 * Math.sin(z * 0.043)) + 0.35 * Math.sin(z * 0.083 + 0.9 * Math.sin(x * 0.05));
  }
  function lagoonAt(x, z) {
    let L = 0;
    for (let i = 0; i < islN; i++) {
      const dx = x - ISL[i * 3], dz = z - ISL[i * 3 + 1];
      const d = Math.sqrt(dx * dx + dz * dz) - ISL[i * 3 + 2];
      if (d < LAGOON_W) {
        const t = 1 - smooth(0, LAGOON_W, d);
        if (t > L) L = t;
      }
    }
    return L;
  }
  // Haute mer (level.deep, niveau 10) : aucun fond. Le sable et son décor sont masqués, la faune de surface flotte dans le bleu.
  let DEEP = false;
  const DEEP_Y = -400;
  function floorY(x, z) {
    if (DEEP) return DEEP_Y;
    const b = floorBase(x, z);
    return b + (LAGOON_Y - b) * lagoonAt(x, z);
  }

  // ---------------------------------------------------------------------------
  // GLSL
  // ---------------------------------------------------------------------------
  const FALLBACK_UW = {
    vertexPars: 'varying vec4 vTTUw;\nvoid ttUnderwaterVertex(vec3 worldPos) { vTTUw = vec4(worldPos, 0.0); }\n',
    fragmentPars: [
      'uniform vec3 ttUwColor;',
      'uniform vec4 ttUwParams;',
      'varying vec4 vTTUw;',
      'vec3 ttUnderwater(vec3 col) {',
      '  float depth = vTTUw.w - vTTUw.y;',
      '  float sub = smoothstep(-0.03, 0.18, depth);',
      '  if (sub <= 0.0) return col;',
      '  float dist = length(vTTUw.xyz - cameraPosition);',
      '  float od = ttUwParams.x * max(depth, 0.0) + ttUwParams.y * dist;',
      '  vec3 tr = exp(-od * vec3(1.2, 0.9, 0.75)) * (1.0 - ttUwParams.z);',
      '  vec3 c = mix(ttUwColor, col, tr);',
      '  float l = dot(c, vec3(0.299, 0.587, 0.114));',
      '  c = clamp(mix(vec3(l), c, 1.0 + ttUwParams.w * (1.0 - tr.g)), 0.0, 1.0);',
      '  return mix(col, c, sub);',
      '}',
    ].join('\n') + '\n',
    fragmentMain: 'gl_FragColor.rgb = ttUnderwater(gl_FragColor.rgb);',
  };

  const CAUSTIC_GLSL = `
float slCaustic(vec2 p, float t) {
  p *= 0.45;
  float a = sin(p.x * 2.1 + sin(p.y * 1.7 + t * 0.9) * 1.4 + t * 1.1);
  float b = sin(p.y * 2.3 + sin(p.x * 1.9 - t * 0.7) * 1.3 - t * 0.8);
  float c = 1.0 - abs(a + b) * 0.5;
  c = c * c;
  return c * c;
}
`;

  function faunaVS(uw) {
    return `
attribute vec4 aAnim;
attribute vec2 aMisc;
#ifdef USE_INSTANCING
attribute vec4 aInst;
#else
uniform vec4 uInst;
#endif
uniform float uTime;
uniform float uPulse;
uniform float uLift;
uniform float uNear;
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
${uw.vertexPars}
void main() {
#ifdef USE_INSTANCING
  vec4 inst = aInst;
  mat4 M = modelMatrix * instanceMatrix;
#else
  vec4 inst = uInst;
  mat4 M = modelMatrix;
#endif
  vCol = color;
  vN = vec3(0.0, 1.0, 0.0);
  vW = vec3(0.0);
  if ((aMisc.y > -0.5 && abs(aMisc.y - inst.z) > 0.5) || dot(M[1].xyz, M[1].xyz) < 1e-10) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float s = sin(uTime * inst.y + inst.x - aMisc.x);
  vec3 p = position;
  p.x += aAnim.x * s;
  p.y += (aAnim.y + aAnim.z) * s;
  p.xz *= 1.0 + uPulse * aAnim.w * s;
  p.y += uLift * aAnim.w;
  vec4 wp = M * vec4(p, 1.0);
  if (uNear > 0.5) {
    vec3 c = M[3].xyz;
    float f = smoothstep(6.0, 9.0, distance(c, cameraPosition));
    wp.xyz = c + (wp.xyz - c) * f;
  }
  vW = wp.xyz;
  vN = normalize(mat3(M) * normal);
#ifdef USE_INSTANCING_COLOR
  vCol *= instanceColor;
#endif
  ttUnderwaterVertex(wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  }

  function faunaFS(uw) {
    return `
uniform vec3 uSunDir;
uniform vec3 uLightCol;
uniform vec3 uInk;
uniform float uRim;
uniform float uSpec;
uniform float uAlpha;
uniform float uCaust;
uniform float uEmis;
uniform float uTime;
uniform float uRelSurf;
varying vec3 vCol;
varying vec3 vN;
varying vec3 vW;
${uw.fragmentPars}
${CAUSTIC_GLSL}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float nv = dot(N, V);
  if (nv < 0.0) { N = -N; nv = -nv; }
  float d = dot(N, uSunDir);
  float l = d > 0.4 ? 1.0 : (d > -0.15 ? 0.82 : 0.64);
  vec3 col = vCol * l * mix(0.8, 1.06, N.y * 0.5 + 0.5);
  float under = smoothstep(0.3, -0.6, vW.y - uRelSurf * vTTUw.w);
  col += uCaust * under * slCaustic(vW.xz, uTime) * max(N.y, 0.0) * (0.55 * vCol + 0.25);
  vec3 H = normalize(uSunDir + V);
  col += uSpec * step(0.955, dot(N, H)) * 0.3;
  col = mix(col * uLightCol, vCol, uEmis);
  col = mix(col, uInk, smoothstep(0.66, 0.8, 1.0 - nv) * uRim);
  gl_FragColor = vec4(col, uAlpha);
  ${uw.fragmentMain}
}
`;
  }

  function sandVS(uw) {
    return `
uniform vec3 uOrigin;
uniform vec4 uIsl[${MAX_ISL}];
uniform float uIslN;
varying vec3 vW;
varying vec3 vN;
varying float vLag;
${uw.vertexPars}
float flBase(vec2 p) {
  return -9.0 + 0.45 * sin(p.x * 0.061 + 1.7 * sin(p.y * 0.043)) + 0.35 * sin(p.y * 0.083 + 0.9 * sin(p.x * 0.05));
}
float flLag(vec2 p) {
  float L = 0.0;
  for (int i = 0; i < ${MAX_ISL}; i++) {
    if (float(i) >= uIslN) break;
    vec4 q = uIsl[i];
    float d = length(p - q.xy) - q.z;
    L = max(L, 1.0 - smoothstep(0.0, ${LAGOON_W.toFixed(1)}, d));
  }
  return L;
}
float flY(vec2 p, out float L) {
  L = flLag(p);
  float b = flBase(p);
  return b + (${LAGOON_Y.toFixed(2)} - b) * L;
}
void main() {
  vec2 p = position.xz + uOrigin.xz;
  float L, L2;
  float y = flY(p, L);
  float yx = flY(p + vec2(1.5, 0.0), L2);
  float yz = flY(p + vec2(0.0, 1.5), L2);
  vN = normalize(vec3(y - yx, 1.5, y - yz));
  vW = vec3(p.x, y, p.y);
  vLag = L;
  ttUnderwaterVertex(vW);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;
  }

  function sandFS(uw) {
    return `
uniform vec3 uSand;
uniform vec3 uSunDir;
uniform vec3 uLightCol;
uniform float uTime;
varying vec3 vW;
varying vec3 vN;
varying float vLag;
${uw.fragmentPars}
${CAUSTIC_GLSL}
float h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vn(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vW.xz;
  float n1 = vn(p * 0.07);
  float n2 = vn(p * 0.23 + 17.0);
  float n3 = vn(p * 0.9);
  vec3 c = uSand;
  c = mix(c, c * vec3(0.84, 0.78, 0.7), smoothstep(0.5, 0.72, n1) * 0.7);
  c = mix(c, vec3(1.0, 0.8, 0.82), smoothstep(0.66, 0.82, n2) * 0.5);
  c *= 0.94 + 0.08 * n3;
  float r = sin(dot(p, vec2(0.84, 0.54)) * 2.2 + n1 * 8.0 + n2 * 3.0);
  c *= 1.0 - 0.1 * smoothstep(0.55, 0.95, r);
  c = mix(c, vec3(1.0, 0.97, 0.88), vLag * 0.35);
  float d = dot(normalize(vN), uSunDir);
  c *= d > 0.86 ? 1.0 : 0.9;
  c += slCaustic(p, uTime) * 0.5 * vec3(1.0, 1.0, 0.92);
  gl_FragColor = vec4(c * uLightCol, 1.0);
  ${uw.fragmentMain}
}
`;
  }

  // Lit de la rivière : ruban (positions monde déjà calculées sur le CPU depuis TT.Course.riverBedY).
  function bedVS(uw) {
    return `
varying vec3 vW;
varying vec3 vN;
${uw.vertexPars}
void main() {
  vW = position;
  vN = normal;
  ttUnderwaterVertex(vW);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;
  }
  function bedFS(uw) {
    return `
uniform vec3 uSand;
uniform vec3 uSilt;
uniform vec3 uSunDir;
uniform vec3 uLightCol;
uniform float uTime;
varying vec3 vW;
varying vec3 vN;
${uw.fragmentPars}
${CAUSTIC_GLSL}
float h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vn(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), f.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vW.xz;
  float n1 = vn(p * 0.08);
  float n2 = vn(p * 0.27 + 11.0);
  float n3 = vn(p * 1.1);
  vec3 c = uSand;
  c = mix(c, uSilt, smoothstep(0.42, 0.74, n1) * 0.8);
  c = mix(c, c * vec3(1.08, 0.92, 0.8), smoothstep(0.6, 0.85, n2) * 0.5);
  float g = smoothstep(0.74, 0.8, vn(p * 2.6 + 5.0));
  c = mix(c, c * vec3(0.7, 0.66, 0.62), g * 0.55);
  c *= 0.93 + 0.1 * n3;
  float r = sin(dot(p, vec2(0.6, 0.8)) * 1.7 + n1 * 7.0 + n2 * 2.0);
  c *= 1.0 - 0.08 * smoothstep(0.55, 0.95, r);
  float d = dot(normalize(vN), uSunDir);
  c *= d > 0.8 ? 1.0 : 0.88;
  c += slCaustic(p, uTime) * 0.45 * vec3(1.0, 1.0, 0.9);
  gl_FragColor = vec4(c * uLightCol, 1.0);
  ${uw.fragmentMain}
}
`;
  }

  // ---------------------------------------------------------------------------
  // Construction de géométries (non indexées, couleur par face, poids d'animation par sommet)
  // aAnim = (latéral m, aile m, vertical m, pulsation/levée) · aMisc = (retard de phase, variante ; −1 = toujours)
  // ---------------------------------------------------------------------------
  const _a4 = [0, 0, 0, 0];
  function Builder() {
    this.P = []; this.N = []; this.C = []; this.A = []; this.M = [];
    this.anim = null; this.lag = null; this.part = -1;
  }
  Builder.prototype.add = function (geo, paint, opt) {
    opt = opt || {};
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position.array, nor = g.attributes.normal.array;
    const anim = opt.anim !== undefined ? opt.anim : this.anim;
    const lag = opt.lag !== undefined ? opt.lag : this.lag;
    const part = opt.part !== undefined ? opt.part : this.part;
    const nt = pos.length / 9;
    for (let t = 0; t < nt; t++) {
      const i = t * 9;
      const cx = (pos[i] + pos[i + 3] + pos[i + 6]) / 3;
      const cy = (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3;
      const cz = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3;
      let nx = nor[i] + nor[i + 3] + nor[i + 6], ny = nor[i + 1] + nor[i + 4] + nor[i + 7], nz = nor[i + 2] + nor[i + 5] + nor[i + 8];
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      _c.setHex(typeof paint === 'function' ? paint(cx, cy, cz, nx, ny, nz, t) : paint);
      for (let k = 0; k < 3; k++) {
        const j = i + k * 3;
        const x = pos[j], y = pos[j + 1], z = pos[j + 2];
        this.P.push(x, y, z);
        this.N.push(nor[j], nor[j + 1], nor[j + 2]);
        this.C.push(_c.r, _c.g, _c.b);
        _a4[0] = _a4[1] = _a4[2] = _a4[3] = 0;
        if (anim) anim(x, y, z, _a4);
        this.A.push(_a4[0], _a4[1], _a4[2], _a4[3]);
        this.M.push(lag ? lag(x, y, z) : 0, part);
      }
    }
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  };
  Builder.prototype.build = function () {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('aAnim', new THREE.Float32BufferAttribute(this.A, 4));
    g.setAttribute('aMisc', new THREE.Float32BufferAttribute(this.M, 2));
    g.computeBoundingSphere();
    return g;
  };

  // ellipsoïde dont l'axe des pôles est Z (tête −Z, queue +Z)
  function ellip(segA, segL, rx, ry, rz, fn) {
    const g = new THREE.SphereGeometry(1, segA, segL);
    g.rotateX(Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.set(p.getX(i) * rx, p.getY(i) * ry, p.getZ(i) * rz);
      if (fn) fn(_v);
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    g.computeVertexNormals();
    return g;
  }
  function deform(g, fn) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.set(p.getX(i), p.getY(i), p.getZ(i));
      fn(_v, i);
      p.setXYZ(i, _v.x, _v.y, _v.z);
    }
    g.computeVertexNormals();
    return g;
  }
  function triGeo(arr) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    g.computeVertexNormals();
    return g;
  }
  // polygone en éventail depuis pts[0]
  function fan(pts, both) {
    const a = [];
    for (let i = 1; i < pts.length - 1; i++) {
      a.push(pts[0][0], pts[0][1], pts[0][2], pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2]);
      if (both) a.push(pts[0][0], pts[0][1], pts[0][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], pts[i][0], pts[i][1], pts[i][2]);
    }
    return triGeo(a);
  }
  // ruban entre deux polylignes
  function strip(L, R, both) {
    const a = [];
    const push = (p) => a.push(p[0], p[1], p[2]);
    for (let i = 0; i < L.length - 1; i++) {
      push(L[i]); push(R[i]); push(L[i + 1]);
      push(R[i]); push(R[i + 1]); push(L[i + 1]);
      if (both) { push(L[i]); push(L[i + 1]); push(R[i]); push(R[i]); push(L[i + 1]); push(R[i + 1]); }
    }
    return triGeo(a);
  }
  // cylindre orienté de a vers b
  const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
  function limb(a, b, r0, r1, seg, open) {
    _dir.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _dir.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, open !== false);
    g.translate(0, len / 2, 0);
    _q.setFromUnitVectors(_up, _dir.normalize());
    g.applyQuaternion(_q);
    g.translate(a[0], a[1], a[2]);
    return g;
  }

  // Poisson générique : corps ellipsoïde effilé + queue + nageoires + yeux. u ∈ [−1 tête, 1 queue], v ∈ [−1, 1].
  function fish(B, o) {
    const L = o.L, H = o.H, W = o.W, hl = L / 2, hh = H / 2, hw = W / 2;
    const taper = o.taper == null ? 0.7 : o.taper;
    const snout = o.snout || 0, hump = o.hump || 0;
    const kf = (u) => {
      if (u > 0) return Math.max(0.12, 1 - taper * Math.pow(u, 1.3));
      if (snout && u < -0.35) return Math.max(0.15, 1 - snout * Math.pow((-u - 0.35) / 0.65, 1.4));
      return 1;
    };
    const yTop = (u) => hh * Math.sqrt(Math.max(0, 1 - u * u)) * kf(u) * (1 + hump * (1 - u * u));
    const yBot = (u) => -hh * Math.sqrt(Math.max(0, 1 - u * u)) * kf(u);
    const xAt = (u, v) => hw * kf(u) * Math.sqrt(Math.max(0.06, 1 - u * u - v * v));
    const tailL = o.tail ? o.tail.l * L : 0;
    const zEnd = hl * 0.78 + tailL;
    const z0 = -0.2 * hl;
    const A = (o.amp == null ? 0.1 : o.amp) * L;
    const waves = o.waves == null ? 0.75 : o.waves;
    if (!o.keepAnim) {
      B.anim = (x, y, z, a) => { const w = clamp((z - z0) / (zEnd - z0), 0, 1); a[0] = A * w * w; };
      B.lag = (x, y, z) => ((z + hl) / (zEnd + hl)) * TAU * waves;
    }
    const body = ellip(o.segA || 8, o.segL || 10, hw, hh, hl, (v) => {
      const u = v.z / hl;
      const k = kf(u);
      v.x *= k; v.y *= k;
      if (hump && v.y > 0) v.y *= 1 + hump * (1 - u * u);
      if (o.flatBack && u > o.flatBack) v.z = o.flatBack * hl + (v.z - o.flatBack * hl) * 0.25;
    });
    B.add(body, (cx, cy, cz, nx, ny, nz, f) => o.paint(cz / hl, cy / hh, f, cx, ny));
    const fc = o.finColor;
    if (o.tail) {
      const t = o.tail, tz = hl * 0.78, th = t.h * H, fork = t.fork || 0;
      const yb = Math.max(yTop(0.78) * 0.9, 0.01 * L);
      B.add(fan([[0, 0, tz], [0, yb, tz], [0, th / 2, tz + tailL], [0, 0, tz + tailL * (1 - 0.55 * fork)], [0, -th / 2, tz + tailL], [0, -yb, tz]]), t.color != null ? t.color : fc);
    }
    const finPoly = (f, top) => {
      const s = top ? 1 : -1;
      const yf = top ? yTop : yBot;
      const a = f.a, b = f.b, pk = f.pk == null ? a + (b - a) * 0.35 : f.pk, h = f.h * H, back = (f.back || 0) * L;
      return fan([[0, yf(a) * 0.85, a * hl], [0, yf(pk) + s * h, pk * hl + back], [0, yf(b) + s * h * (f.tailH == null ? 0.45 : f.tailH), b * hl + back * 0.5], [0, yf(b) * 0.85, b * hl]]);
    };
    if (o.dorsal) B.add(finPoly(o.dorsal, true), o.dorsal.color != null ? o.dorsal.color : fc);
    if (o.dorsal2) B.add(finPoly(o.dorsal2, true), o.dorsal2.color != null ? o.dorsal2.color : fc);
    if (o.anal) B.add(finPoly(o.anal, false), o.anal.color != null ? o.anal.color : fc);
    if (o.pect) {
      const p = o.pect, u = p.u, sz = p.size * L;
      for (const s of [-1, 1]) {
        const bx = s * xAt(u, -0.25) * 0.85;
        B.add(fan([[bx, -0.25 * hh, u * hl], [s * (Math.abs(bx) + sz * 0.75), -0.25 * hh - sz * 0.35, u * hl + sz * 0.85], [bx, -0.25 * hh, u * hl + sz * 0.5]]), p.color != null ? p.color : fc, p.anim ? { anim: p.anim, lag: p.lag } : undefined);
      }
    }
    if (o.eye) {
      const e = o.eye, r = e.r * L;
      for (const s of [-1, 1]) {
        const ex = s * xAt(e.u, e.v) * 0.9;
        if (!e.lite) {
          const g1 = new THREE.IcosahedronGeometry(r, 0);
          g1.translate(ex, e.v * hh, e.u * hl);
          B.add(g1, e.white != null ? e.white : WHITE);
        }
        const pr = e.lite ? r : r * 0.6;
        const g2 = new THREE.OctahedronGeometry(pr, 0);
        g2.translate(ex + s * (e.lite ? 0 : r * 0.62), e.v * hh + (e.lite ? 0 : r * 0.12), e.u * hl - (e.lite ? 0 : r * 0.2));
        B.add(g2, INK);
      }
    }
    return { kf, yTop, yBot, xAt, hl, hh, hw };
  }

  // Raie (manta / pastenague) : deux nappes (dessus / dessous) sur une grille en losange.
  function rayBody(B, o) {
    const R = o.rows, Cn = o.cols;
    const grid = (top) => {
      const pos = [], idx = [];
      for (let i = 0; i <= R; i++) {
        const v = i / R;
        const w = o.hs * o.shape(v);
        for (let j = 0; j <= Cn; j++) {
          const u = -1 + (2 * j) / Cn;
          const prof = (1 - u * u) * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, v * 1.1 + 0.05)));
          pos.push(u * w, top ? o.th * prof : -o.bt * prof, -o.L / 2 + v * o.L + (o.sweep || 0) * u * u);
        }
      }
      for (let i = 0; i < R; i++) {
        for (let j = 0; j < Cn; j++) {
          const a = i * (Cn + 1) + j, b = a + 1, c = a + Cn + 1, d = c + 1;
          if (top) idx.push(a, c, b, b, c, d);
          else idx.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    B.add(grid(true), (cx, cy, cz, nx, ny, nz, f) => o.topPaint(cx / o.hs, (cz + o.L / 2) / o.L, f));
    B.add(grid(false), o.botColor);
    // bord avant
    const L0 = [], R0 = [];
    const w0 = o.hs * o.shape(0);
    for (let j = 0; j <= Cn; j++) {
      const u = -1 + (2 * j) / Cn;
      const prof = (1 - u * u) * (0.35 + 0.65 * Math.sin(Math.PI * 0.05));
      L0.push([u * w0, o.th * prof, -o.L / 2 + (o.sweep || 0) * u * u]);
      R0.push([u * w0, -o.bt * prof, -o.L / 2 + (o.sweep || 0) * u * u]);
    }
    B.add(strip(L0, R0), o.botColor);
  }

  // ---------------------------------------------------------------------------
  // Espèces
  // ---------------------------------------------------------------------------
  function buildReef() {
    const B = new Builder();
    // 0 — poisson-clown
    B.part = 0;
    fish(B, {
      L: 0.26, H: 0.13, W: 0.08, taper: 0.5, segA: 8, segL: 12, amp: 0.12,
      paint: (u) => {
        const bands = [[-0.4, 0.1], [0.12, 0.11], [0.68, 0.07]];
        for (let i = 0; i < 3; i++) {
          const d = Math.abs(u - bands[i][0]);
          if (d < bands[i][1]) return WHITE;
          if (d < bands[i][1] + 0.06) return INK;
        }
        return 0xff9a14;
      },
      finColor: 0xff9a14,
      tail: { l: 0.26, h: 0.9, fork: -0.5, color: (cx, cy, cz) => (cz > 0.148 ? INK : 0xff9a14) },
      dorsal: { a: -0.35, b: 0.62, h: 0.32, color: (cx, cy) => (cy > 0.1 ? INK : 0xff9a14) },
      anal: { a: 0.2, b: 0.62, h: 0.3, color: 0xff9a14 },
      pect: { u: -0.32, size: 0.18 },
      eye: { u: -0.64, v: 0.2, r: 0.075 },
    });
    // 1 — chirurgien bleu
    B.part = 1;
    fish(B, {
      L: 0.34, H: 0.22, W: 0.07, taper: 0.62, segA: 8, segL: 10, amp: 0.1, snout: 0.25,
      paint: (u, v) => {
        if (u > 0.74) return 0xffe23a;
        if (v > -0.05 && v < 0.82 && u > -0.55 && u < 0.72) {
          const e = ((u - 0.12) * (u - 0.12)) / 0.13 + ((v - 0.36) * (v - 0.36)) / 0.045;
          return e < 1 ? 0x3b86ff : INK;
        }
        return 0x2f78ff;
      },
      finColor: (cx, cy) => (Math.abs(cy) > 0.118 ? INK : 0x2f78ff),
      tail: { l: 0.24, h: 0.8, fork: 0.35, color: 0xffe23a },
      dorsal: { a: -0.45, b: 0.72, h: 0.16, tailH: 0.9 },
      anal: { a: -0.05, b: 0.72, h: 0.14, tailH: 0.9 },
      pect: { u: -0.35, size: 0.16, color: 0xffe23a },
      eye: { u: -0.68, v: 0.24, r: 0.06 },
    });
    // 2 — chirurgien jaune
    B.part = 2;
    fish(B, {
      L: 0.28, H: 0.26, W: 0.06, taper: 0.7, segA: 8, segL: 10, amp: 0.1, snout: 0.45,
      paint: (u, v) => (u > 0.62 && u < 0.74 && Math.abs(v) < 0.22 ? WHITE : 0xfff03a),
      finColor: 0xffe41f,
      tail: { l: 0.22, h: 0.75, fork: 0.1 },
      dorsal: { a: -0.4, b: 0.7, h: 0.3, tailH: 0.7 },
      anal: { a: -0.05, b: 0.7, h: 0.28, tailH: 0.7 },
      pect: { u: -0.3, size: 0.15 },
      eye: { u: -0.55, v: 0.3, r: 0.065 },
    });
    // 3 — poisson-ange empereur (rayé)
    B.part = 3;
    fish(B, {
      L: 0.38, H: 0.28, W: 0.07, taper: 0.65, segA: 8, segL: 12, amp: 0.09, snout: 0.2,
      paint: (u, v) => {
        if (u > 0.76) return 0xffd23f;
        if (Math.abs(u + 0.5) < 0.08) return INK;
        if (u < -0.58) return v > -0.25 ? 0x9ff0ff : WHITE;
        const s = v * 2.6 + u * 1.1 + 10;
        return s - Math.floor(s) < 0.42 ? 0xffe95a : 0x3a62ff;
      },
      finColor: 0x3a62ff,
      tail: { l: 0.2, h: 0.7, fork: -0.3, color: 0xffd23f },
      dorsal: { a: -0.35, b: 0.75, h: 0.18, tailH: 1.0, color: (cx, cy) => (cy > 0.152 ? 0x9ff0ff : 0x3a62ff) },
      anal: { a: -0.1, b: 0.75, h: 0.16, tailH: 1.0 },
      pect: { u: -0.35, size: 0.15, color: 0xffd23f },
      eye: { u: -0.7, v: 0.22, r: 0.055 },
    });
    // 4 — poisson-papillon
    B.part = 4;
    fish(B, {
      L: 0.26, H: 0.22, W: 0.05, taper: 0.7, segA: 8, segL: 10, amp: 0.1, snout: 0.55,
      paint: (u, v) => {
        if (Math.abs(u + 0.56) < 0.09) return INK;
        if ((u - 0.48) * (u - 0.48) + (v - 0.32) * (v - 0.32) < 0.025) return INK;
        return u < -0.05 ? 0xfffdf2 : 0xffd81f;
      },
      finColor: 0xffd81f,
      tail: { l: 0.2, h: 0.7, fork: -0.2, color: (cx, cy, cz) => (cz > 0.138 ? WHITE : 0xffd81f) },
      dorsal: { a: -0.3, b: 0.75, h: 0.22, tailH: 0.8 },
      anal: { a: 0.0, b: 0.75, h: 0.2, tailH: 0.8 },
      pect: { u: -0.3, size: 0.15, color: 0xfffdf2 },
      eye: { u: -0.58, v: 0.22, r: 0.06 },
    });
    return B.build();
  }

  function buildParrot() {
    const B = new Builder();
    fish(B, {
      L: 0.75, H: 0.32, W: 0.2, taper: 0.62, segA: 10, segL: 12, amp: 0.08,
      paint: (u, v, f) => {
        if (u < -0.86) return 0xfff8e8;
        if (v < -0.55) return 0xb2fbe6;
        if (u < -0.45 && Math.abs(v - 0.1 - 0.5 * (u + 0.45)) < 0.12) return 0xff7ac0;
        return (f >> 1) % 3 === 0 ? 0x22c9a2 : 0x45f0c6;
      },
      finColor: 0xff8ac8,
      tail: { l: 0.22, h: 0.95, fork: 0.6, color: (cx, cy) => (Math.abs(cy) > 0.11 ? 0xff7ac0 : 0x45f0c6) },
      dorsal: { a: -0.45, b: 0.72, h: 0.12, tailH: 0.9 },
      anal: { a: 0.2, b: 0.72, h: 0.12, tailH: 0.9 },
      pect: { u: -0.3, size: 0.14, color: 0xffd0ea },
      eye: { u: -0.62, v: 0.3, r: 0.05, white: 0xfff3a0 },
    });
    return B.build();
  }

  function buildPuffer() {
    const B = new Builder();
    const f = fish(B, {
      L: 0.4, H: 0.34, W: 0.32, taper: 0.35, segA: 10, segL: 9, amp: 0.06,
      paint: (u, v, fi) => (v < -0.25 ? 0xfffaf0 : hf(fi, 3) < 0.22 ? 0x9a5f22 : 0xffe05a),
      finColor: 0xfff2b0,
      tail: { l: 0.2, h: 0.55, fork: -0.4 },
      dorsal: { a: 0.3, b: 0.62, h: 0.14 },
      pect: { u: -0.15, size: 0.16 },
      eye: { u: -0.55, v: 0.34, r: 0.09 },
    });
    const rnd = TT.rng(41);
    for (let i = 0; i < 12; i++) {
      const u = -0.6 + rnd() * 1.1, a = rnd() * Math.PI;
      const ca = Math.cos(a), sa = Math.sin(a);
      const k = f.kf(u) * Math.sqrt(Math.max(0.05, 1 - u * u));
      const g = new THREE.ConeGeometry(0.014, 0.05, 3);
      g.rotateZ(-Math.atan2(ca, sa));
      g.translate(ca * f.hw * k, sa * f.hh * k, u * f.hl);
      B.add(g, 0xfff0c0);
    }
    const m = new THREE.IcosahedronGeometry(0.028, 0);
    m.translate(0, -0.035, -f.hl * 0.98);
    B.add(m, 0xff7a9a);
    return B.build();
  }

  function buildSardine() {
    const B = new Builder();
    fish(B, {
      L: 0.22, H: 0.055, W: 0.038, taper: 0.75, segA: 6, segL: 7, amp: 0.12,
      paint: (u, v) => (v > 0.3 ? 0x3a86e0 : v > 0.08 ? 0x8fd0ff : 0xf2fbff),
      finColor: 0xb5dcf5,
      tail: { l: 0.25, h: 1.6, fork: 0.85, color: 0x9fd0f0 },
      dorsal: { a: -0.1, b: 0.2, h: 0.5 },
      eye: { u: -0.7, v: 0.15, r: 0.05, lite: true },
    });
    return B.build();
  }

  function buildGrouper() {
    const B = new Builder();
    const f = fish(B, {
      L: 1.35, H: 0.52, W: 0.44, taper: 0.55, segA: 10, segL: 12, amp: 0.07, waves: 0.6,
      paint: (u, v, fi) => (v < -0.45 ? 0xffd0a8 : hf(fi, 5) < 0.28 ? 0xa8452a : 0xf07a48),
      finColor: 0xc85a38,
      tail: { l: 0.2, h: 0.75, fork: -0.4 },
      dorsal: { a: -0.35, b: 0.62, h: 0.16, tailH: 0.9 },
      anal: { a: 0.25, b: 0.62, h: 0.14, tailH: 0.9 },
      pect: { u: -0.3, size: 0.18, color: 0xf08a5a },
      eye: { u: -0.62, v: 0.36, r: 0.045, white: 0xfff4c0 },
    });
    const jaw = ellip(6, 4, 0.17, 0.075, 0.15);
    jaw.translate(0, -0.11, -f.hl * 0.86);
    B.add(jaw, 0xffa070);
    return B.build();
  }

  function buildBarracuda() {
    const B = new Builder();
    const f = fish(B, {
      L: 1.5, H: 0.2, W: 0.16, taper: 0.72, snout: 0.55, segA: 8, segL: 12, amp: 0.06,
      paint: (u, v) => {
        if (v > 0.42) return 0x4f73a8;
        if (v > -0.15 && u > -0.55 && u < 0.75 && Math.floor((u + 1) * 9) % 2 === 0) return 0x5a7aa6;
        return v < -0.4 ? 0xffffff : 0xe2ecf6;
      },
      finColor: 0x4f73a8,
      tail: { l: 0.16, h: 1.5, fork: 0.85 },
      dorsal: { a: -0.1, b: 0.12, h: 0.35 },
      dorsal2: { a: 0.5, b: 0.64, h: 0.3 },
      anal: { a: 0.5, b: 0.64, h: 0.28 },
      pect: { u: -0.45, size: 0.06 },
      eye: { u: -0.72, v: 0.3, r: 0.028, white: 0xfff59a },
    });
    const jaw = ellip(5, 4, 0.035, 0.022, 0.13);
    jaw.translate(0, -0.035, -f.hl * 0.95);
    B.add(jaw, 0xe2ecf6);
    for (const s of [-1, 1]) {
      const t = new THREE.ConeGeometry(0.008, 0.025, 3);
      t.rotateX(Math.PI);
      t.translate(s * 0.018, -0.015, -f.hl * 0.98);
      B.add(t, WHITE);
    }
    return B.build();
  }

  function buildTuna() {
    const B = new Builder();
    const f = fish(B, {
      L: 1.2, H: 0.36, W: 0.3, taper: 0.82, segA: 10, segL: 11, amp: 0.05, waves: 0.5,
      paint: (u, v) => (v > 0.22 ? 0x2a5ad0 : v > -0.05 ? 0x8fd6ff : 0xf2f8ff),
      finColor: 0x2a5ad0,
      tail: { l: 0.24, h: 1.7, fork: 0.92 },
      dorsal: { a: -0.2, b: 0.1, h: 0.35, tailH: 0.2 },
      anal: { a: 0.3, b: 0.45, h: 0.2 },
      pect: { u: -0.35, size: 0.22, color: 0x3a6ae0 },
      eye: { u: -0.72, v: 0.25, r: 0.035 },
    });
    for (let i = 0; i < 4; i++) {
      const u = 0.5 + i * 0.07;
      const z = u * f.hl;
      const yt = f.yTop(u), yb = f.yBot(u);
      B.add(fan([[0, yt * 0.9, z], [0, yt + 0.04, z + 0.02], [0, yt * 0.9, z + 0.035]], true), 0xffe01f);
      B.add(fan([[0, yb * 0.9, z], [0, yb - 0.04, z + 0.02], [0, yb * 0.9, z + 0.035]], true), 0xffe01f);
    }
    return B.build();
  }

  function buildMola() {
    const B = new Builder();
    const finAnim = (x, y, z, a) => { a[0] = 0.28 * clamp((Math.abs(y) - 0.45) / 0.75, 0, 1); };
    const f = fish(B, {
      L: 1.6, H: 1.3, W: 0.32, taper: 0.0, segA: 8, segL: 10, amp: 0.0, flatBack: 0.5,
      paint: (u, v, fi) => (v > 0.55 ? 0x9fb3cc : hf(fi, 9) < 0.18 ? 0xeef4fa : 0xc8d6e6),
      finColor: 0xa9bdd4,
      eye: { u: -0.55, v: 0.22, r: 0.04 },
    });
    B.anim = null; B.lag = null;
    const zb = 0.5 * f.hl;
    B.add(fan([[0, 0, zb], [0, 0.42, zb + 0.02], [0, 0.32, zb + 0.18], [0, 0.0, zb + 0.24], [0, -0.32, zb + 0.18], [0, -0.42, zb + 0.02]], false), 0xb5c7da);
    B.add(fan([[0, 0.48, 0.05], [0, 1.25, 0.32], [0, 1.15, 0.48], [0, 0.45, 0.42]]), 0x9fb3cc, { anim: finAnim, lag: null });
    B.add(fan([[0, -0.48, 0.05], [0, -1.25, 0.32], [0, -1.15, 0.48], [0, -0.45, 0.42]]), 0x9fb3cc, { anim: finAnim, lag: null });
    for (const s of [-1, 1]) B.add(fan([[s * 0.13, -0.05, -0.2], [s * 0.3, -0.1, -0.05], [s * 0.13, -0.1, -0.08]]), 0xa9bdd4, { anim: (x, y, z, a) => { a[0] = 0.04; }, lag: null });
    const m = new THREE.IcosahedronGeometry(0.05, 0);
    m.translate(0, -0.05, -f.hl * 0.98);
    B.add(m, 0xe0a8b8);
    return B.build();
  }

  function buildJelly() {
    const B = new Builder();
    const bell = new THREE.SphereGeometry(0.28, 10, 4, 0, TAU, 0, Math.PI * 0.5);
    deform(bell, (v) => { v.y *= 0.85; });
    B.add(bell, (cx, cy, cz) => (Math.floor((Math.atan2(cx, cz) + Math.PI) / (TAU / 10)) % 2 ? WHITE : 0xffe0f6), {
      anim: (x, y, z, a) => { a[3] = 0.13 * (1 - y / 0.24); }, lag: null,
    });
    const tent = (ang, r, len, w, col, seg) => {
      const Ls = [], Rs = [];
      const cx = Math.sin(ang) * r, cz = Math.cos(ang) * r;
      const tx = Math.cos(ang) * w, tz = -Math.sin(ang) * w;
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, y = 0.02 - t * len, ww = 1 - t * 0.7;
        Ls.push([cx - tx * ww, y, cz - tz * ww]);
        Rs.push([cx + tx * ww, y, cz + tz * ww]);
      }
      B.add(strip(Ls, Rs, true), col, {
        anim: (x, y, z, a) => { a[0] = 0.09 * clamp(-y / len, 0, 1); },
        lag: (x, y) => -y * 5 + ang,
      });
    };
    for (let i = 0; i < 8; i++) tent((i / 8) * TAU, 0.24, 0.8, 0.012, 0xffd0f2, 4);
    for (let i = 0; i < 4; i++) tent((i / 4) * TAU + 0.4, 0.05, 0.5, 0.045, 0xffffff, 4);
    return B.build();
  }

  function buildSeahorse() {
    const B = new Builder();
    B.anim = (x, y, z, a) => { a[0] = 0.012 * clamp(-y / 0.14, 0, 1); };
    B.lag = (x, y) => -y * 18;
    const paint = (cx, cy, cz, nx, ny, nz, f) => (hf(f, 13) < 0.15 ? 0xfff0a0 : cz > 0.02 ? 0xff9a1f : 0xffc247);
    const part = (g, x, y, z) => { g.translate(x, y, z); B.add(g, paint); };
    part(ellip(6, 5, 0.034, 0.042, 0.05), 0, 0.135, -0.01);
    part(limb([0, 0.125, -0.04], [0, 0.115, -0.1], 0.016, 0.012, 6, false), 0, 0, 0);
    part(ellip(7, 6, 0.04, 0.07, 0.045), 0, 0.055, 0.012);
    part(ellip(7, 5, 0.046, 0.05, 0.052), 0, -0.01, -0.006);
    const tail = [[0, -0.06, 0.02, 0.032], [0, -0.1, 0.03, 0.025], [0, -0.13, 0.016, 0.02], [0, -0.142, -0.008, 0.016], [0, -0.13, -0.03, 0.013], [0, -0.108, -0.034, 0.011]];
    for (const t of tail) part(new THREE.IcosahedronGeometry(t[3], 0), t[0], t[1], t[2]);
    const cor = new THREE.ConeGeometry(0.014, 0.04, 4);
    part(cor, 0, 0.18, 0.0);
    B.add(fan([[0, 0.0, 0.05], [0, 0.075, 0.06], [0, 0.065, 0.095], [0, 0.0, 0.085]], true), 0xfff2a8, {
      anim: (x, y, z, a) => { a[0] = 0.012; }, lag: (x, y) => y * 40,
    });
    for (const s of [-1, 1]) {
      const e = new THREE.IcosahedronGeometry(0.013, 0);
      e.translate(s * 0.03, 0.14, -0.02);
      B.add(e, WHITE);
      const p = new THREE.OctahedronGeometry(0.008, 0);
      p.translate(s * 0.04, 0.142, -0.024);
      B.add(p, INK);
    }
    return B.build();
  }

  function buildTurtle() {
    const B = new Builder();
    const shell = ellip(10, 8, 0.42, 1, 0.55, (v) => { v.y = v.y > 0 ? v.y * 0.22 : v.y * 0.07; });
    B.add(shell, (cx, cy, cz) => {
      if (cy < 0) return 0xfff0a8;
      const r = Math.sqrt((cx / 0.42) * (cx / 0.42) + (cz / 0.55) * (cz / 0.55));
      if (r > 0.86) return 0xf0d070;
      if (r < 0.36) return 0x4cc85f;
      const id = Math.floor((Math.atan2(cx, cz) + Math.PI) / (TAU / 6));
      return id % 2 ? 0x4cc85f : 0x34a44a;
    });
    const skin = (cx, cy, cz, nx, ny, nz, f) => (hf(f, 17) < 0.2 ? 0x6fb84a : 0xa8ec7a);
    const neck = ellip(6, 4, 0.09, 0.07, 0.11);
    neck.translate(0, 0.0, -0.55);
    B.add(neck, skin);
    const head = ellip(7, 6, 0.1, 0.085, 0.13);
    head.translate(0, 0.025, -0.68);
    B.add(head, skin);
    for (const s of [-1, 1]) {
      const e = new THREE.IcosahedronGeometry(0.026, 0);
      e.translate(s * 0.075, 0.055, -0.74);
      B.add(e, WHITE);
      const p = new THREE.OctahedronGeometry(0.015, 0);
      p.translate(s * 0.092, 0.06, -0.755);
      B.add(p, INK);
      const fa = (x, y, z, a) => { a[1] = 0.3 * clamp((Math.abs(x) - 0.3) / 0.7, 0, 1); };
      B.add(fan([[s * 0.3, 0.0, -0.32], [s * 0.95, -0.03, -0.12], [s * 1.02, -0.04, 0.0], [s * 0.62, -0.02, -0.08], [s * 0.32, 0.0, -0.16]], true), skin, { anim: fa, lag: null });
      const ra = (x, y, z, a) => { a[1] = 0.07 * clamp((Math.abs(x) - 0.22) / 0.3, 0, 1); };
      B.add(fan([[s * 0.24, 0, 0.36], [s * 0.5, -0.02, 0.55], [s * 0.42, -0.02, 0.63], [s * 0.2, 0, 0.46]], true), skin, { anim: ra, lag: () => Math.PI });
    }
    B.add(fan([[0.03, 0, 0.55], [0, -0.01, 0.72], [-0.03, 0, 0.55]], true), 0xa8ec7a);
    return B.build();
  }

  // Tortue géante, taille réelle (carapace ≈ 2,95 m à l'échelle 1). Tête vers −Z.
  // Écailles en relief sur fond encre, plastron clair, nageoires épaisses (lues de dessous).
  function buildGiantTurtle() {
    const B = new Builder();
    const RX = 1.18, RY = 0.62, RZ = 1.48;
    const INK_S = 0x1a1524;
    const skinTop = (cx, cy, cz, nx, ny, nz, f) => {
      if (cy < -0.04) return hf(f, 11) < 0.22 ? 0xf7ffe6 : 0xd8f4a4;
      if (hf(f, 13) < 0.14) return 0x3c9a2a;
      if (hf(f, 19) < 0.16) return 0xd4f56e;
      return 0x86d44a;
    };
    const shell = ellip(16, 12, RX, RY, RZ, (v) => { if (v.y < 0) v.y *= 0.04; });
    // Dessous crème (la caméra sous-marine voit le plastron), flancs verts, dôme sombre entre les écailles.
    B.add(shell, (cx, cy, cz, nx, ny) => (ny < 0.05 ? 0xfff6dc : ny < 0.4 ? 0x4eae38 : 0x241c30));

    function domeAt(x, z) {
      const qx = (x / RX) * (x / RX) + (z / RZ) * (z / RZ);
      if (qx >= 0.96) return null;
      const y = RY * Math.sqrt(1 - qx);
      let nx = x / (RX * RX), ny = y / (RY * RY), nz = z / (RZ * RZ);
      const nl = Math.hypot(nx, ny, nz) || 1;
      return [x, y, z, nx / nl, ny / nl, nz / nl];
    }
    function addPlate(x, y, z, nx, ny, nz, ru, rv, rise, fill) {
      x += nx * 0.035; y += ny * 0.035; z += nz * 0.035;
      let ux, uy, uz;
      if (Math.abs(nz) < 0.92) { ux = -nx * nz; uy = -ny * nz; uz = 1 - nz * nz; }
      else { ux = 1 - nx * nx; uy = -ny * nx; uz = -nz * nx; }
      let ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
      const N = 6;
      const top = [x + nx * rise, y + ny * rise, z + nz * rise];
      const ring = [], outer = [];
      for (let i = 0; i < N; i++) {
        const a = (i / N) * TAU;
        const cu = Math.cos(a) * ru, cv = Math.sin(a) * rv;
        ring.push([x + ux * cu + vx * cv + nx * rise * 0.42, y + uy * cu + vy * cv + ny * rise * 0.42, z + uz * cu + vz * cv + nz * rise * 0.42]);
        outer.push([x + ux * cu * 1.26 + vx * cv * 1.26 + nx * rise * 0.06, y + uy * cu * 1.26 + vy * cv * 1.26 + ny * rise * 0.06, z + uz * cu * 1.26 + vz * cv * 1.26 + nz * rise * 0.06]);
      }
      const fanPts = [top];
      for (let i = 0; i < N; i++) fanPts.push(ring[i]);
      fanPts.push(ring[0]);
      B.add(fan(fanPts, false), fill);
      B.add(strip(ring.concat([ring[0]]), outer.concat([outer[0]]), false), INK_S);
    }
    const verts = [[-1.02, 0xfff2ae, 0.22, 0.1], [-0.5, 0xffd23a, 0.24, 0.12], [0, 0xfffbe4, 0.28, 0.15], [0.5, 0xffc82e, 0.24, 0.12], [1.02, 0xfff2ae, 0.2, 0.09]];
    for (let i = 0; i < verts.length; i++) {
      const v = verts[i], d = domeAt(0, v[0]);
      if (d) addPlate(d[0], d[1], d[2], d[3], d[4], d[5], v[2], v[2] * 0.92, v[3], v[1]);
    }
    const costZ = [-0.76, -0.24, 0.28, 0.78];
    const costC = [0x7dff55, 0xfff0a0, 0x4eefe4, 0xc8ff6e, 0xffe14a, 0x62f0c4, 0xb6ff62, 0xfff6bc];
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < costZ.length; i++) {
        const d = domeAt(s * 0.56, costZ[i]);
        if (d) addPlate(d[0], d[1], d[2], d[3], d[4], d[5], 0.24, 0.26, 0.1, costC[(s < 0 ? 0 : 4) + i]);
      }
    }
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * TAU;
      const cs = Math.cos(a), sn = Math.sin(a);
      if (cs < -0.72 || (cs > 0.88 && Math.abs(sn) < 0.4)) continue;
      const x = sn * RX * 0.9, z = cs * RZ * 0.9;
      const d = domeAt(x, z);
      if (!d) continue;
      const y = Math.max(0.05, d[1] * 0.72);
      addPlate(d[0] + d[3] * 0.06, y, d[2] + d[5] * 0.06, d[3], d[4], d[5], 0.18, 0.15, 0.07, i % 2 ? 0xffe45c : 0xd8ff7a);
    }

    const belly = ellip(14, 10, 1.1, 0.28, 1.36, (v) => { if (v.y > 0) v.y = 0; });
    belly.translate(0, -0.02, 0.02);
    B.add(belly, (cx, cy, cz) => {
      const u = cz / 1.15, v = cx / 0.95;
      if (Math.abs(v) < 0.055 && u > -0.85 && u < 0.8) return 0xc9a15a;
      if (Math.abs(Math.abs(u) - 0.28) < 0.045 || Math.abs(u + 0.62) < 0.04) return 0xd7b46a;
      return ((u + 1.2) * 2.2 | 0) % 2 ? 0xfff8e4 : 0xffe8b4;
    });

    const neck = ellip(7, 5, 0.26, 0.2, 0.34);
    neck.translate(0, 0.16, -1.62);
    B.add(neck, skinTop);
    const head = ellip(10, 8, 0.48, 0.42, 0.5, (v) => { if (v.y < -0.05) v.y *= 0.75; });
    head.translate(0, 0.28, -2.08);
    B.add(head, skinTop);
    const jaw = ellip(6, 4, 0.3, 0.12, 0.22);
    jaw.translate(0, 0.08, -2.32);
    B.add(jaw, 0xe9f8b8);
    const beak = new THREE.ConeGeometry(0.13, 0.32, 5);
    beak.rotateX(-Math.PI / 2);
    beak.translate(0, 0.16, -2.48);
    B.add(beak, (cx, cy) => (cy > 0.16 ? 0xf0b43e : 0xfff1c2));
    for (const s of [-1, 1]) {
      const dot = new THREE.OctahedronGeometry(0.022, 0);
      dot.translate(s * 0.06, 0.2, -2.66);
      B.add(dot, INK);
    }
    B.add(strip(
      [[-0.2, 0.08, -2.52], [-0.09, -0.02, -2.6], [0.09, -0.02, -2.6], [0.2, 0.08, -2.52]],
      [[-0.16, 0.14, -2.46], [-0.06, 0.05, -2.54], [0.06, 0.05, -2.54], [0.16, 0.14, -2.46]],
      true
    ), INK);
    for (const s of [-1, 1]) {
      const eye = ellip(7, 6, 0.18, 0.22, 0.1);
      eye.translate(s * 0.36, 0.48, -2.36);
      B.add(eye, WHITE);
      const pu = new THREE.IcosahedronGeometry(0.11, 0);
      pu.translate(s * 0.4, 0.46, -2.46);
      B.add(pu, INK);
      const gl = new THREE.OctahedronGeometry(0.045, 0);
      gl.translate(s * 0.32, 0.56, -2.42);
      B.add(gl, WHITE);
      const brow = ellip(5, 3, 0.16, 0.045, 0.06);
      brow.rotateZ(s * -0.4);
      brow.translate(s * 0.34, 0.66, -2.28);
      B.add(brow, INK);
      const cheek = new THREE.IcosahedronGeometry(0.1, 0);
      cheek.translate(s * 0.4, 0.24, -2.22);
      B.add(cheek, 0xff9bb8);
      const sh = ellip(6, 4, 0.2, 0.11, 0.16);
      sh.translate(s * 0.86, 0.0, -0.34);
      B.add(sh, skinTop);
    }

    function addPaddle(sd, secs, amp, lagBase) {
      const n = secs.length, sx0 = secs[0][0], sz0 = secs[0][1];
      const topL = [], topT = [], botL = [], botT = [];
      for (let i = 0; i < n; i++) {
        const x = secs[i][0] * sd, z = secs[i][1], hw = secs[i][2], y = secs[i][3], th = secs[i][4];
        let dx, dz;
        if (i < n - 1) { dx = secs[i + 1][0] * sd - x; dz = secs[i + 1][1] - z; }
        else { dx = x - secs[i - 1][0] * sd; dz = z - secs[i - 1][1]; }
        const dl = Math.hypot(dx, dz) || 1;
        let px = -dz / dl, pz = dx / dl;
        if (pz > 0) { px = -px; pz = -pz; }
        const lx = x + px * hw, lz = z + pz * hw, tx = x - px * hw, tz = z - pz * hw;
        topL.push([lx, y + th, lz]); topT.push([tx, y + th * 0.55, tz]);
        botL.push([lx, y - th * 0.45, lz]); botT.push([tx, y - th * 0.9, tz]);
      }
      const anim = (x, y, z, a) => {
        const w = Math.min(1, Math.hypot(Math.abs(x) - sx0, z - sz0) / 1.75);
        const k = w * w;
        a[1] = amp * k;
        a[0] = (x >= 0 ? 1 : -1) * 0.2 * k;
      };
      const lag = (x, y, z) => lagBase + Math.min(1, Math.hypot(Math.abs(x) - sx0, z - sz0) / 1.75) * 0.85;
      const topC = (cx, cy, cz, nx, ny, nz, f) => (hf(f, 41) < 0.2 ? 0x3d9c2c : hf(f, 43) < 0.14 ? 0xe6fa8c : 0x8ad64c);
      const botC = (cx, cy, cz, nx, ny, nz, f) => (hf(f, 47) < 0.2 ? 0xf8ffe6 : 0xd6f2a4);
      B.add(strip(topL, topT, false), topC, { anim, lag });
      B.add(strip(botL, botT, false), botC, { anim, lag });
      B.add(strip(topL, botL, false), INK_S, { anim, lag });
      B.add(strip(topT, botT, false), INK_S, { anim, lag });
    }
    const FRONT = [[0.78, -0.22, 0.16, 0.02, 0.07], [1.12, -0.46, 0.38, 0.015, 0.055], [1.5, -0.74, 0.48, 0.0, 0.04], [1.86, -1.05, 0.4, -0.01, 0.03], [2.16, -1.34, 0.22, -0.015, 0.02], [2.36, -1.56, 0.05, -0.02, 0.012]];
    const REAR = [[0.42, 0.92, 0.11, -0.03, 0.045], [0.68, 1.16, 0.22, -0.04, 0.03], [0.9, 1.42, 0.16, -0.045, 0.02], [0.98, 1.6, 0.045, -0.05, 0.01]];
    addPaddle(1, FRONT, 0.82, 0);
    addPaddle(-1, FRONT, 0.82, 0);
    addPaddle(1, REAR, 0.28, Math.PI);
    addPaddle(-1, REAR, 0.28, Math.PI);
    B.add(fan([[0.1, 0.02, 1.32], [0, 0.04, 1.7], [-0.1, 0.02, 1.32]], true), 0x9ee060, {
      anim: (x, y, z, a) => { a[0] = 0.1 * clamp((z - 1.3) / 0.4, 0, 1); },
      lag: () => 0.6,
    });
    return B.build();
  }

  function buildManta() {
    const B = new Builder();
    B.anim = (x, y, z, a) => { a[1] = 0.55 * Math.pow(Math.min(1, Math.abs(x) / 2.0), 1.4); };
    B.lag = (x, y, z) => z * 1.6;
    rayBody(B, {
      hs: 2.0, L: 1.7, th: 0.2, bt: 0.08, rows: 6, cols: 10, sweep: 0.45,
      shape: (v) => (v < 0.4 ? 0.22 + 0.78 * Math.sin((v / 0.4) * Math.PI * 0.5) : Math.pow(Math.cos(((v - 0.4) / 0.6) * Math.PI * 0.5), 0.8)),
      topPaint: (u, v) => (v < 0.45 && Math.abs(u) > 0.3 && Math.abs(u) < 0.75 && v > 0.15 ? 0xf2f6ff : 0x3d5aa8),
      botColor: 0xf6f8ff,
    });
    for (const s of [-1, 1]) {
      B.add(fan([[s * 0.16, 0.02, -0.8], [s * 0.26, 0.0, -1.08], [s * 0.1, -0.02, -0.98]], true), 0x3d5aa8);
      const e = new THREE.IcosahedronGeometry(0.045, 0);
      e.translate(s * 0.27, 0.04, -0.72);
      B.add(e, WHITE);
      const p = new THREE.OctahedronGeometry(0.026, 0);
      p.translate(s * 0.3, 0.05, -0.74);
      B.add(p, INK);
    }
    B.add(fan([[0.025, 0, 0.8], [0, 0, 2.0], [-0.025, 0, 0.8]], true), 0x2c4486, { anim: (x, y, z, a) => { a[0] = 0.12 * clamp((z - 0.8) / 1.2, 0, 1); }, lag: (x, y, z) => z * 3 });
    return B.build();
  }

  function buildStingray() {
    const B = new Builder();
    B.anim = (x, y, z, a) => { a[1] = 0.09 * Math.pow(Math.min(1, Math.abs(x) / 0.55), 1.3); };
    B.lag = (x, y, z) => z * 6;
    rayBody(B, {
      hs: 0.55, L: 0.95, th: 0.08, bt: 0.03, rows: 5, cols: 8,
      shape: (v) => Math.pow(Math.sin(Math.PI * Math.min(1, v * 0.95 + 0.05)), 0.6),
      topPaint: (u, v, f) => (hf(f, 23) < 0.2 ? 0x4ab8ff : 0xe8c07a),
      botColor: 0xfff6ea,
    });
    B.add(fan([[0.022, 0, 0.42], [0, 0.0, 1.45], [-0.022, 0, 0.42]], true), 0x5a9cf0, { anim: (x, y, z, a) => { a[0] = 0.06 * clamp((z - 0.45) / 1.0, 0, 1); }, lag: (x, y, z) => z * 3 });
    for (const s of [-1, 1]) {
      const e = new THREE.IcosahedronGeometry(0.03, 0);
      e.translate(s * 0.08, 0.065, -0.22);
      B.add(e, 0xfff4c8);
      const p = new THREE.OctahedronGeometry(0.018, 0);
      p.translate(s * 0.09, 0.085, -0.23);
      B.add(p, INK);
    }
    return B.build();
  }

  // Cétacés : 0 = dauphin, 1 = orque
  function cetacean(B, o) {
    const L = o.L, H = o.H, W = o.W, hl = L / 2, hh = H / 2, hw = W / 2;
    const zEnd = hl * 0.9 + 0.13 * L;
    B.anim = (x, y, z, a) => { const w = clamp(z / zEnd, 0, 1); a[2] = 0.07 * L * w * w; };
    B.lag = (x, y, z) => (z / L) * TAU * 0.6;
    const kf = (u) => (u > 0 ? Math.max(0.1, 1 - 0.85 * Math.pow(u, 1.25)) : u < -0.6 && o.beak ? 1 - 0.3 * Math.pow((-u - 0.6) / 0.4, 1.2) : 1);
    const body = ellip(10, 12, hw, hh, hl, (v) => { const k = kf(v.z / hl); v.x *= k; v.y *= k; });
    B.add(body, (cx, cy, cz, nx, ny, nz, f) => o.paint(cz / hl, cy / hh, f));
    const yTop = (u) => hh * Math.sqrt(Math.max(0, 1 - u * u)) * kf(u);
    if (o.beak) {
      const b = new THREE.ConeGeometry(0.075, o.beak, 6);
      b.rotateX(-Math.PI / 2);
      b.translate(0, -0.05 * H, -hl * 0.92 - o.beak / 2 + 0.05);
      B.add(b, o.beakColor);
    }
    const d = o.dorsal;
    B.add(fan([[0, yTop(d.a) * 0.9, d.a * hl], [0, yTop(d.a) + d.h, d.tip * hl], [0, yTop(d.b) * 0.95, d.b * hl]], true), o.finColor);
    for (const s of [-1, 1]) {
      B.add(fan([[s * hw * 0.75, -0.2 * H, -0.38 * hl], [s * (hw * 0.75 + o.flip), -0.42 * H, -0.12 * hl], [s * hw * 0.75, -0.24 * H, -0.24 * hl]], true), o.finColor);
    }
    const z0 = hl * 0.88, span = o.fluke;
    B.add(fan([[0, 0, z0], [span / 2, 0, z0 + 0.13 * L], [span * 0.12, 0, z0 + 0.1 * L], [0, 0, z0 + 0.075 * L], [-span * 0.12, 0, z0 + 0.1 * L], [-span / 2, 0, z0 + 0.13 * L]], true), o.finColor);
    const e = o.eye;
    for (const s of [-1, 1]) {
      const ex = s * hw * kf(e.u) * Math.sqrt(Math.max(0.06, 1 - e.u * e.u - e.v * e.v)) * 0.92;
      if (e.white) {
        const g1 = new THREE.IcosahedronGeometry(e.r, 0);
        g1.translate(ex, e.v * hh, e.u * hl);
        B.add(g1, WHITE);
      }
      const g2 = new THREE.OctahedronGeometry(e.r * 0.6, 0);
      g2.translate(ex + s * e.r * 0.6, e.v * hh + e.r * 0.1, e.u * hl - e.r * 0.2);
      B.add(g2, INK);
    }
  }
  function buildCetaceans() {
    const B = new Builder();
    B.part = 0;
    cetacean(B, {
      L: 2.2, H: 0.5, W: 0.48, beak: 0.32, beakColor: 0x9ccaf5, finColor: 0x5b92e0, flip: 0.3, fluke: 0.62,
      dorsal: { a: -0.12, b: 0.3, tip: 0.3, h: 0.33 },
      paint: (u, v) => (v > 0.25 ? 0x5b92e0 : v > -0.25 ? 0x9ccaf5 : 0xf6fbff),
      eye: { u: -0.66, v: 0.08, r: 0.045, white: true },
    });
    B.part = 1;
    cetacean(B, {
      L: 4.6, H: 1.15, W: 1.05, beak: 0, finColor: 0x1b1d30, flip: 0.75, fluke: 1.4,
      dorsal: { a: -0.12, b: 0.2, tip: 0.02, h: 1.0 },
      paint: (u, v) => {
        if (u > -0.55 && u < -0.3 && v > 0.05 && v < 0.42) return WHITE;
        if (u > 0.02 && u < 0.32 && v > 0.62) return 0xb8c0d0;
        if (v < -0.2) return WHITE;
        if (u > 0.15 && u < 0.55 && v < 0.12) return WHITE;
        return 0x1b1d30;
      },
      eye: { u: -0.62, v: 0.12, r: 0.06, white: false },
    });
    return B.build();
  }

  function buildWhale() {
    const B = new Builder();
    const L = 12, H = 3.2, W = 3.4, hl = L / 2, hh = H / 2, hw = W / 2;
    const zEnd = hl * 0.9 + 0.14 * L;
    B.anim = (x, y, z, a) => {
      const w = clamp(z / zEnd, 0, 1);
      a[2] = 0.22 * w * w;
      a[3] = Math.pow(clamp((z - 2.5) / (zEnd - 2.5), 0, 1), 2);
    };
    B.lag = (x, y, z) => (z / L) * TAU * 0.5;
    const kf = (u) => (u > 0 ? Math.max(0.1, 1 - 0.85 * Math.pow(u, 1.2)) : 1);
    const body = ellip(12, 14, hw, hh, hl, (v) => {
      const k = kf(v.z / hl);
      v.x *= k; v.y *= k;
      if (v.y < 0) v.y *= 0.85;
    });
    B.add(body, (cx, cy, cz) => {
      const u = cz / hl, v = cy / hh;
      if (u < -0.42 && u > -0.95 && Math.abs(v - (-0.1 + 0.6 * (u + 0.7) * (u + 0.7))) < 0.06) return 0x1d2a5a;
      if (u > -0.62 && u < -0.42 && v > -0.05 && v < 0.12 && Math.abs(cx) > hw * 0.6) return 0xff9fc8;
      if (v < -0.32 && u < 0.35) return Math.floor(Math.abs(cx) * 2.4) % 2 ? 0xd6efff : 0xaedcff;
      return 0x4a92f0;
    });
    B.add(fan([[0, 0, hl * 0.85], [2.3, 0, hl * 0.85 + 0.15 * L], [0.5, 0, hl * 0.85 + 0.11 * L], [0, 0, hl * 0.85 + 0.08 * L], [-0.5, 0, hl * 0.85 + 0.11 * L], [-2.3, 0, hl * 0.85 + 0.15 * L]], true), 0x3a80e0);
    for (const s of [-1, 1]) {
      B.add(fan([[s * 1.3, -0.75, -2.3], [s * 3.9, -1.55, -0.7], [s * 3.7, -1.5, -0.25], [s * 1.4, -0.85, -1.4]], true), 0x4a92f0);
      const ex = s * hw * 0.82;
      const e = new THREE.IcosahedronGeometry(0.24, 1);
      e.translate(ex, 0.25, -3.6);
      B.add(e, WHITE);
      const p = new THREE.IcosahedronGeometry(0.15, 0);
      p.translate(ex + s * 0.16, 0.28, -3.72);
      B.add(p, INK);
      const hlt = new THREE.OctahedronGeometry(0.05, 0);
      hlt.translate(ex + s * 0.27, 0.36, -3.78);
      B.add(hlt, WHITE);
    }
    B.add(fan([[0, hh * 0.8, 1.2], [0, hh * 0.8 + 0.5, 2.0], [0, hh * 0.65, 2.6]], true), 0x3a80e0);
    const bh = ellip(6, 4, 0.22, 0.08, 0.3);
    bh.translate(0, hh * 0.98, -2.6);
    B.add(bh, 0x2a5aa8);
    return B.build();
  }

  function buildSpout() {
    const B = new Builder();
    B.anim = (x, y, z, a) => { a[0] = 0.12 * y; a[3] = 0; };
    B.lag = (x, y) => y * 6;
    const g = new THREE.CylinderGeometry(1.0, 0.3, 1, 10, 3, true);
    g.translate(0, 0.5, 0);
    B.add(g, (cx, cy, cz, nx, ny, nz, f) => (f % 3 === 0 ? 0xffffff : 0xdaf6ff));
    return B.build();
  }

  function buildDrop() {
    // Goutte lisse, allongée sur Y (sens de la chute). Pas d'icosaèdre à facettes.
    const g = new THREE.SphereGeometry(1, 12, 9);
    g.scale(0.62, 1.2, 0.62);
    const B = new Builder();
    B.add(g, (cx, cy) => (cy > 0.35 ? 0xf7fcff : 0xb9e7ff));
    return B.build();
  }

  function buildFlyingFish() {
    const B = new Builder();
    fish(B, {
      L: 0.32, H: 0.07, W: 0.06, taper: 0.75, segA: 6, segL: 8, amp: 0.1,
      paint: (u, v) => (v > 0.2 ? 0x2f86ff : 0xf4faff),
      finColor: 0x2f86ff,
      tail: { l: 0.3, h: 1.4, fork: 0.8 },
      eye: { u: -0.7, v: 0.2, r: 0.05, lite: true },
    });
    for (const s of [-1, 1]) {
      B.add(fan([[s * 0.025, 0.012, -0.06], [s * 0.26, 0.03, 0.02], [s * 0.23, 0.02, 0.11], [s * 0.025, 0.01, 0.03]], true), 0xaee8ff, {
        anim: (x, y, z, a) => { a[1] = 0.025 * Math.abs(x) / 0.26; }, lag: () => 0,
      });
    }
    return B.build();
  }

  // --- décor du fond ---
  function buildRocks() {
    const B = new Builder();
    const rock = (sx, sy, sz, ox, oy, oz, seed) => {
      const g = new THREE.IcosahedronGeometry(1, 1);
      deform(g, (v) => {
        const n = 1 + 0.22 * Math.sin(v.x * 3.1 + seed) * Math.cos(v.z * 2.9 - seed) + 0.12 * Math.sin(v.y * 4.3 + v.x * 2.1 + seed);
        v.multiplyScalar(n);
        v.set(v.x * sx + ox, Math.max(v.y * sy, -0.3 * sy) + oy, v.z * sz + oz);
      });
      return g;
    };
    const paint = (cx, cy, cz, nx, ny, nz, f) => {
      if (ny > 0.62) return hf(f, 31) < 0.5 ? 0x86e07a : 0xa8ec8a;
      if (hf(f, 37) < 0.1) return 0xff9fc8;
      return ny > 0.1 ? 0xffcfb0 : 0xd68f80;
    };
    B.add(rock(1.6, 1.05, 1.3, 0, 0, 0, 1.3), paint);
    B.add(rock(0.7, 0.55, 0.6, 1.55, -0.1, 0.6, 4.1), paint);
    B.add(rock(0.5, 0.45, 0.5, -1.15, -0.1, -0.9, 7.7), paint);
    return B.build();
  }

  function buildCorals() {
    const B = new Builder();
    // 0 — corail cerveau
    B.part = 0;
    const brain = new THREE.SphereGeometry(0.5, 10, 5, 0, TAU, 0, Math.PI * 0.5);
    deform(brain, (v) => { v.y *= 0.72; });
    B.add(brain, (cx, cy, cz) => (Math.sin(cx * 22 + Math.sin(cz * 17) * 2.5) > 0.2 ? WHITE : 0xc8c8c8));
    // 1 — corail branchu (acropore)
    B.part = 1;
    const rnd = TT.rng(77);
    const br = [];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + rnd() * 0.5, tilt = 0.25 + rnd() * 0.55, len = 0.5 + rnd() * 0.45;
      const b0 = [Math.cos(a) * 0.06, 0.05, Math.sin(a) * 0.06];
      const b1 = [b0[0] + Math.cos(a) * Math.sin(tilt) * len, b0[1] + Math.cos(tilt) * len, b0[2] + Math.sin(a) * Math.sin(tilt) * len];
      br.push([b0, b1]);
      if (i % 2 === 0) {
        const t2 = tilt + 0.5, l2 = len * 0.5;
        const m = [(b0[0] + b1[0]) / 2, (b0[1] + b1[1]) / 2, (b0[2] + b1[2]) / 2];
        br.push([m, [m[0] + Math.cos(a + 0.7) * Math.sin(t2) * l2, m[1] + Math.cos(t2) * l2, m[2] + Math.sin(a + 0.7) * Math.sin(t2) * l2]]);
      }
    }
    for (const [a, b] of br) {
      B.add(limb(a, b, 0.055, 0.03, 5), 0xd0d0d0);
      const tip = new THREE.OctahedronGeometry(0.045, 0);
      tip.translate(b[0], b[1], b[2]);
      B.add(tip, WHITE);
    }
    // 2 — gorgone éventail (plan YZ, ondule en X)
    B.part = 2;
    const fp = [[0, 0.12, 0]];
    for (let i = 0; i <= 8; i++) { const a = 0.15 + (i / 8) * (Math.PI - 0.3); fp.push([0, 0.12 + Math.sin(a) * 0.75, Math.cos(a) * 0.7]); }
    B.add(fan(fp, true), (cx, cy, cz, nx, ny, nz, f) => (f % 2 ? WHITE : 0xb0b0b0), {
      anim: (x, y, z, a) => { a[0] = 0.07 * y; }, lag: () => 0,
    });
    B.add(limb([0, 0, 0], [0, 0.16, 0], 0.04, 0.03, 4), 0xc0c0c0, { anim: null, lag: null });
    // 3 — éponges tubes
    B.part = 3;
    const tubes = [[0, 0, 0, 0.55, 0.12], [0.2, 0, 0.1, 0.4, 0.1], [-0.12, 0, 0.18, 0.32, 0.09]];
    for (const t of tubes) {
      const g = new THREE.CylinderGeometry(t[4], t[4] * 0.65, t[3], 7, 1, true);
      g.translate(t[0], t[3] / 2, t[2]);
      B.add(g, WHITE);
      const cap = new THREE.CircleGeometry(t[4] * 0.92, 7);
      cap.rotateX(-Math.PI / 2);
      cap.translate(t[0], t[3] * 0.97, t[2]);
      B.add(cap, 0x6a5a7a);
    }
    // 4 — anémone
    B.part = 4;
    const base = new THREE.CylinderGeometry(0.15, 0.19, 0.12, 8, 1, true);
    base.translate(0, 0.06, 0);
    B.add(base, 0xffd0e0);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU, r = i % 2 ? 0.07 : 0.12;
      const p0 = [Math.cos(a) * r, 0.1, Math.sin(a) * r];
      const p1 = [Math.cos(a) * (r + 0.12), 0.38, Math.sin(a) * (r + 0.12)];
      B.add(limb(p0, p1, 0.028, 0.012, 3), WHITE, { anim: (x, y, z, aa) => { aa[0] = 0.05 * clamp((y - 0.1) / 0.28, 0, 1); }, lag: (x, y) => y * 8 + a });
    }
    return B.build();
  }

  function buildKelp() {
    const B = new Builder();
    const strand = (ox, oz, h, w, ph) => {
      const seg = 8, Ls = [], Rs = [];
      for (let i = 0; i <= seg; i++) {
        const t = i / seg, y = t * h, half = w * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.1)));
        const x = ox + Math.sin(t * 2.2 + ph) * 0.15;
        Ls.push([x, y, oz - half]);
        Rs.push([x, y, oz + half]);
      }
      const anim = (x, y, z, a) => { a[0] = 0.75 * Math.pow(clamp(y / h, 0, 1), 1.5) * (h / 6); };
      const lag = (x, y) => y * 0.45 + ph;
      B.add(strip(Ls, Rs, true), (cx, cy, cz, nx, ny, nz, f) => (cy > h * 0.7 ? 0xa8ec5a : (f >> 2) % 2 ? 0x4aa83f : 0x6fcf4a), { anim, lag });
      for (let k = 1; k <= 4; k++) {
        const y = (k / 5) * h, s = k % 2 ? 1 : -1, x = ox + Math.sin((y / h) * 2.2 + ph) * 0.15;
        B.add(fan([[x, y, oz], [x + 0.06, y + 0.35, oz + s * 0.42], [x, y + 0.55, oz + s * 0.3]], true), 0x8fe05a, { anim, lag });
      }
    };
    strand(0, 0, 5.5, 0.16, 0.0);
    strand(0.4, 0.25, 4.4, 0.14, 1.7);
    strand(-0.3, 0.35, 6.4, 0.17, 3.1);
    return B.build();
  }

  function buildSmall() {
    const B = new Builder();
    // 0 — étoile de mer
    B.part = 0;
    const sp = [[0, 0.045, 0]];
    for (let i = 0; i <= 10; i++) { const a = (i / 10) * TAU, r = i % 2 ? 0.08 : 0.24; sp.push([Math.cos(a) * r, 0.01, Math.sin(a) * r]); }
    B.add(fan(sp), (cx, cy, cz, nx, ny, nz, f) => (f % 2 ? WHITE : 0xf0f0f0));
    // 1 — coquille Saint-Jacques
    B.part = 1;
    const sc = [[0, 0.01, 0.09]];
    for (let i = 0; i <= 8; i++) { const a = Math.PI * 1.15 + (i / 8) * Math.PI * 0.7; sc.push([Math.cos(a) * 0.17, 0.035 + (i % 2) * 0.012, 0.09 + Math.sin(a) * 0.17]); }
    B.add(fan(sc), (cx, cy, cz, nx, ny, nz, f) => (f % 2 ? WHITE : 0xffe4d8));
    // 2 — conque
    B.part = 2;
    const co = new THREE.ConeGeometry(0.075, 0.24, 7);
    co.rotateZ(Math.PI / 2);
    co.translate(0, 0.06, 0);
    B.add(co, (cx) => (Math.floor((cx + 0.2) * 30) % 2 ? WHITE : 0xffcfa8));
    const op = new THREE.IcosahedronGeometry(0.055, 0);
    op.translate(-0.1, 0.05, 0.02);
    B.add(op, 0xff9fc0);
    // 3 — herbier
    B.part = 3;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU, x = Math.cos(a) * 0.08, z = Math.sin(a) * 0.08, h = 0.45 + (i % 3) * 0.18;
      B.add(fan([[x - 0.025, 0, z], [x + 0.025, 0, z], [x * 2.5, h, z * 2.5]], true), i % 2 ? 0x7fdc5a : 0xa8f07a, {
        anim: (xx, y, zz, aa) => { aa[0] = 0.14 * (y / h); }, lag: (xx, y) => y * 3 + a,
      });
    }
    return B.build();
  }

  // ---------------------------------------------------------------------------
  // Rivière : espèces d'eau douce (style BD) et décor du lit
  // ---------------------------------------------------------------------------
  function buildTrout() {
    const B = new Builder();
    fish(B, {
      L: 0.46, H: 0.12, W: 0.075, taper: 0.62, segA: 8, segL: 12, amp: 0.1,
      paint: (u, v, f) => {
        if (v > 0.3) return hf(f, 61) < 0.2 ? 0x2c3a22 : 0x7aa44c;
        if (v > -0.28) return u < -0.62 ? 0xff9aa8 : hf(f, 63) < 0.1 ? 0x2c3a22 : 0xff6f8f;
        return 0xf8f4ea;
      },
      finColor: 0xe0b8a0,
      tail: { l: 0.22, h: 0.95, fork: 0.25, color: (cx, cy, cz, nx, ny, nz, f) => (hf(f, 65) < 0.3 ? 0x2c3a22 : 0xa8bc78) },
      dorsal: { a: -0.25, b: 0.15, h: 0.4, color: 0x93b070 },
      dorsal2: { a: 0.55, b: 0.68, h: 0.18, color: 0x7aa44c },
      anal: { a: 0.35, b: 0.6, h: 0.28 },
      pect: { u: -0.42, size: 0.12 },
      eye: { u: -0.7, v: 0.2, r: 0.05 },
    });
    return B.build();
  }

  // 3 robes de koï (variantes) : kohaku, ogon, sanke
  function buildKoi() {
    const B = new Builder();
    const blob = (u, v, k) => vnoise(u * 2.4 + k, v * 1.7 + k * 0.7, k);
    const base = {
      L: 0.52, H: 0.16, W: 0.13, taper: 0.6, segA: 9, segL: 12, amp: 0.1, snout: 0.12,
      finColor: 0xfff4ea,
      tail: { l: 0.3, h: 1.05, fork: 0.25, color: 0xfff0e0 },
      dorsal: { a: -0.3, b: 0.55, h: 0.22, tailH: 0.6 },
      anal: { a: 0.35, b: 0.62, h: 0.2 },
      pect: { u: -0.4, size: 0.2, color: 0xfff4ea },
      eye: { u: -0.66, v: 0.15, r: 0.05 },
    };
    const robes = [
      { paint: (u, v) => (v < -0.45 ? 0xfffaf2 : blob(u, v, 3) > 0.47 ? 0xff4a22 : 0xfffaf2) },
      { paint: (u, v) => (u < -0.72 ? 0xffd27a : v < -0.5 ? 0xffe0a0 : 0xff8a1a), finColor: 0xffc070, tail: { l: 0.3, h: 1.05, fork: 0.25, color: 0xffb04a } },
      { paint: (u, v) => (v < -0.45 ? 0xfffaf2 : blob(u, v, 7) > 0.52 ? 0xff6a1a : blob(u, v, 11) > 0.66 ? INK : 0xfffaf2) },
    ];
    for (let k = 0; k < 3; k++) {
      B.part = k;
      const f = fish(B, Object.assign({}, base, robes[k]));
      for (const s of [-1, 1]) {
        B.add(limb([s * 0.025, -0.035, -f.hl * 0.95], [s * 0.07, -0.06, -f.hl * 1.08], 0.007, 0.003, 3), 0xffd8b0, { anim: null, lag: null });
      }
    }
    return B.build();
  }

  function buildPerch() {
    const B = new Builder();
    fish(B, {
      L: 0.3, H: 0.12, W: 0.065, taper: 0.62, hump: 0.25, segA: 8, segL: 11, amp: 0.1,
      paint: (u, v) => {
        if (v < -0.4) return 0xfff0c0;
        const bar = Math.floor((u + 1) * 4.2) % 2 === 1 && u > -0.6 && u < 0.7;
        return bar && v > -0.35 ? 0x3f5f22 : 0xd6e04a;
      },
      finColor: 0xff6a2a,
      tail: { l: 0.22, h: 0.9, fork: 0.25, color: 0xff7a30 },
      dorsal: { a: -0.4, b: 0.12, h: 0.45, tailH: 0.5, color: (cx, cy, cz) => (cz > 0.02 && cz < 0.045 ? INK : 0x9aa83a) },
      dorsal2: { a: 0.2, b: 0.55, h: 0.3, color: 0x9aa83a },
      anal: { a: 0.3, b: 0.58, h: 0.28 },
      pect: { u: -0.35, size: 0.14, color: 0xffa040 },
      eye: { u: -0.65, v: 0.25, r: 0.065, white: 0xfff27a },
    });
    return B.build();
  }

  function buildCatfish() {
    const B = new Builder();
    const f = fish(B, {
      L: 1.0, H: 0.17, W: 0.22, taper: 0.72, segA: 10, segL: 12, amp: 0.08, waves: 0.6,
      paint: (u, v, fi) => (v < -0.35 ? 0xf0e6d2 : hf(fi, 71) < 0.25 ? 0x3a3f52 : 0x66728a),
      finColor: 0x4a5266,
      tail: { l: 0.16, h: 0.9, fork: -0.2 },
      dorsal: { a: -0.35, b: -0.15, h: 0.4, tailH: 0.3 },
      anal: { a: 0.15, b: 0.72, h: 0.18, tailH: 0.9 },
      pect: { u: -0.5, size: 0.12 },
      eye: { u: -0.8, v: 0.3, r: 0.028, white: 0xfff4c0 },
    });
    // grosse tête plate + lèvre claire
    const head = ellip(8, 6, 0.13, 0.065, 0.14);
    head.translate(0, -0.005, -f.hl * 0.82);
    B.add(head, (cx, cy, cz, nx, ny) => (ny < -0.3 ? 0xf0e6d2 : 0x5a6680), { anim: null, lag: null });
    const lip = ellip(6, 4, 0.1, 0.02, 0.03);
    lip.translate(0, -0.035, -f.hl * 0.98);
    B.add(lip, 0xffc8a8, { anim: null, lag: null });
    // moustaches (barbillons) qui ondulent
    const wa = (x, y, z, a) => { a[1] = 0.05 * clamp((Math.abs(x) - 0.06) / 0.4, 0, 1); };
    const wl = (x) => Math.abs(x) * 7;
    for (const s of [-1, 1]) {
      const pts = [[s * 0.07, 0.0, -0.5], [s * 0.2, -0.02, -0.57], [s * 0.34, -0.06, -0.55], [s * 0.46, -0.11, -0.47]];
      for (let k = 0; k < pts.length - 1; k++) B.add(limb(pts[k], pts[k + 1], 0.011 - k * 0.002, 0.009 - k * 0.002, 4), 0x2a2a38, { anim: wa, lag: wl });
      B.add(limb([s * 0.03, -0.06, -0.47], [s * 0.07, -0.15, -0.43], 0.006, 0.004, 3), 0x2a2a38, { anim: wa, lag: wl });
      B.add(limb([s * 0.08, -0.05, -0.45], [s * 0.15, -0.13, -0.4], 0.006, 0.004, 3), 0x2a2a38, { anim: wa, lag: wl });
    }
    return B.build();
  }

  function buildPike() {
    const B = new Builder();
    const f = fish(B, {
      L: 1.05, H: 0.15, W: 0.12, taper: 0.66, snout: 0.5, segA: 8, segL: 13, amp: 0.07,
      paint: (u, v, fi) => (v < -0.35 ? 0xfaf2d0 : v > 0.55 ? 0x3f6a2a : hf(fi, 81) < 0.28 ? 0xe8e27a : 0x5f8f3a),
      finColor: 0xd0803a,
      tail: { l: 0.16, h: 1.1, fork: 0.5, color: 0xc87a3a },
      dorsal: { a: 0.42, b: 0.7, h: 0.35, tailH: 0.7 },
      anal: { a: 0.45, b: 0.7, h: 0.3, tailH: 0.7 },
      pect: { u: -0.45, size: 0.07 },
      eye: { u: -0.62, v: 0.35, r: 0.03, white: 0xfff59a },
    });
    const jaw = ellip(6, 5, 0.05, 0.022, 0.14);
    jaw.translate(0, -0.03, -f.hl * 0.9);
    B.add(jaw, 0xf4ecc8);
    return B.build();
  }

  function buildPiranha() {
    const B = new Builder();
    const f = fish(B, {
      L: 0.26, H: 0.2, W: 0.08, taper: 0.62, hump: 0.15, segA: 8, segL: 10, amp: 0.11,
      paint: (u, v, fi) => (v < -0.15 ? 0xff4a2a : hf(fi, 91) < 0.2 ? 0xe8f0ff : 0x9aa8c0),
      finColor: 0x5a6680,
      tail: { l: 0.22, h: 0.85, fork: 0.15, color: (cx, cy, cz) => (cz > 0.15 ? INK : 0x5a6680) },
      dorsal: { a: -0.1, b: 0.45, h: 0.25 },
      anal: { a: 0.1, b: 0.55, h: 0.22, color: 0xff5a3a },
      pect: { u: -0.3, size: 0.14, color: 0xff7a5a },
      eye: { u: -0.55, v: 0.32, r: 0.11 },
    });
    // menton en galoche + quatre dents (rigolo, pas méchant)
    const jaw = ellip(6, 5, 0.032, 0.026, 0.036);
    jaw.translate(0, -0.045, -f.hl * 0.92);
    B.add(jaw, 0xff6a4a);
    for (const k of [-1.5, -0.5, 0.5, 1.5]) {
      const t = new THREE.ConeGeometry(0.008, 0.022, 3);
      t.translate(k * 0.013, -0.022, -f.hl * 1.0);
      B.add(t, WHITE);
    }
    return B.build();
  }

  function buildMinnow() {
    const B = new Builder();
    fish(B, {
      L: 0.15, H: 0.036, W: 0.025, taper: 0.75, segA: 6, segL: 7, amp: 0.12,
      paint: (u, v) => (v > 0.4 ? 0x86a65a : v > 0.08 ? 0x47584a : 0xf4f8f0),
      finColor: 0xc8d4b8,
      tail: { l: 0.25, h: 1.5, fork: 0.75, color: 0xe0c890 },
      dorsal: { a: -0.1, b: 0.2, h: 0.5 },
      eye: { u: -0.7, v: 0.15, r: 0.06, lite: true },
    });
    return B.build();
  }

  // Crocodile toon (tête −Z), queue qui ondule, pattes repliées de nageur.
  function buildCroc() {
    const B = new Builder();
    const BACK = 0x5d8a36, SIDE = 0x86b04c, BELLY = 0xf0e2a8, SCUTE = 0x3c6326;
    B.anim = (x, y, z, a) => { const w = clamp((z + 0.2) / 3.0, 0, 1); a[0] = 0.34 * w * w; };
    B.lag = (x, y, z) => Math.max(0, z + 0.2) * 1.5;
    const skin = (cx, cy, cz, nx, ny, nz, f) => (ny < -0.35 ? BELLY : ny > 0.55 ? (hf(f, 51) < 0.14 ? SCUTE : BACK) : SIDE);
    B.add(ellip(12, 12, 0.46, 0.24, 0.95, (v) => { if (v.y < 0) v.y *= 0.7; }), skin);
    const TR = 1.25, TZ = 1.75;
    const tk = (z) => 1 - 0.9 * Math.pow(clamp(((z - TZ) / TR + 1) / 2, 0, 1), 0.9);
    const tail = ellip(10, 14, 0.32, 0.2, TR, (v) => { const k = tk(v.z + TZ); v.x *= k; v.y *= k; if (v.y < 0) v.y *= 0.7; });
    tail.translate(0, 0, TZ);
    B.add(tail, skin);
    const head = ellip(10, 8, 0.3, 0.17, 0.36, (v) => { if (v.y < 0) v.y *= 0.6; });
    head.translate(0, 0.02, -1.05);
    B.add(head, skin);
    const snout = ellip(10, 10, 0.17, 0.085, 0.62, (v) => { const u = (-v.z / 0.62 + 1) / 2; v.x *= 1 - 0.3 * u; if (v.y < 0) v.y *= 0.8; });
    snout.translate(0, -0.02, -1.75);
    B.add(snout, skin);
    // crête d'écailles : deux rangées sur le dos, une sur la queue
    const topAt = (z) => {
      if (z < 0.6) return 0.24 * Math.sqrt(Math.max(0, 1 - (z / 0.95) * (z / 0.95)));
      const u = (z - TZ) / TR;
      return 0.2 * tk(z) * Math.sqrt(Math.max(0, 1 - u * u));
    };
    for (let z = -0.75; z < 2.7; z += 0.19) {
      const yt = topAt(z);
      if (yt < 0.02) continue;
      if (z < 0.7) {
        for (const s of [-1, 1]) {
          const c = new THREE.ConeGeometry(0.035, 0.08, 4);
          c.translate(s * 0.12, yt + 0.025, z);
          B.add(c, SCUTE);
        }
      } else {
        const c = new THREE.ConeGeometry(0.03 + 0.03 * tk(z), 0.06 + 0.08 * tk(z), 4);
        c.translate(0, yt + 0.03, z);
        B.add(c, SCUTE);
      }
    }
    B.anim = null; B.lag = null;
    for (const s of [-1, 1]) {
      // yeux sur bosses
      const bump = ellip(6, 5, 0.08, 0.07, 0.09);
      bump.translate(s * 0.13, 0.15, -1.12);
      B.add(bump, SIDE);
      const ball = new THREE.IcosahedronGeometry(0.062, 1);
      ball.translate(s * 0.14, 0.21, -1.15);
      B.add(ball, 0xfff27a);
      const pup = new THREE.OctahedronGeometry(0.03, 0);
      pup.scale(0.45, 1.4, 1);
      pup.translate(s * 0.165, 0.225, -1.2);
      B.add(pup, INK);
      // dents (BD)
      for (let k = 0; k < 6; k++) {
        const t = new THREE.ConeGeometry(0.022, 0.07, 4);
        t.rotateX(Math.PI);
        t.translate(s * (0.158 - k * 0.014), -0.07, -1.32 - k * 0.17);
        B.add(t, WHITE);
      }
      // narines
      const n = new THREE.IcosahedronGeometry(0.025, 0);
      n.translate(s * 0.045, 0.06, -2.28);
      B.add(n, SCUTE);
      // pattes repliées
      const legs = [[[s * 0.38, -0.05, -0.55], [s * 0.64, -0.14, -0.32]], [[s * 0.36, -0.06, 0.55], [s * 0.62, -0.16, 0.95]]];
      for (const [a, b] of legs) {
        B.add(limb(a, b, 0.1, 0.07, 6, false), SIDE);
        const foot = ellip(6, 4, 0.12, 0.04, 0.1);
        foot.translate(b[0] + s * 0.06, b[1] - 0.02, b[2] + 0.06);
        B.add(foot, BACK);
      }
    }
    return B.build();
  }

  // Galets ronds colorés : un amas (2 gros galets lisses + 6 petits)
  function buildPebbles() {
    const B = new Builder();
    const PAL = [0xffe6b8, 0xff9a50, 0xff6a5a, 0xffd04a, 0xffb0d8, 0xc0e870, 0xffffff, 0xb8a8ff, 0xd8a070];
    const rnd = TT.rng(57);
    const stone = (x, z, r, seed) => {
      const g = new THREE.IcosahedronGeometry(1, r > 0.22 ? 1 : 0);
      const ax = 1 + 0.3 * Math.sin(seed * 3.1), az = 1 + 0.3 * Math.cos(seed * 2.3);
      deform(g, (v) => {
        const n = 1 + 0.07 * Math.sin(v.x * 3 + seed) * Math.cos(v.z * 3 - seed);
        v.multiplyScalar(n);
        v.set(v.x * r * ax, Math.max(v.y, -0.25) * r * 0.55, v.z * r * az);
      });
      g.translate(x, r * 0.18, z);
      return g;
    };
    for (let i = 0; i < 8; i++) {
      const big = i < 2;
      const a = rnd() * TAU, d = big ? 0.25 + 0.3 * i : 0.3 + Math.sqrt(rnd()) * 0.85, r = big ? 0.26 + rnd() * 0.12 : 0.09 + rnd() * 0.11;
      const col = PAL[Math.floor(rnd() * PAL.length)];
      B.add(stone(Math.cos(a) * d, Math.sin(a) * d, r, rnd() * 10), col);
    }
    return B.build();
  }

  // Herbiers : 0 = vallisnéries (longs rubans), 1 = touffe d'élodée
  function buildWeeds() {
    const B = new Builder();
    const rnd = TT.rng(63);
    B.part = 0;
    for (let i = 0; i < 10; i++) {
      const a = rnd() * TAU, d = rnd() * 0.4, h = 1.1 + rnd() * 1.1, w = 0.04 + rnd() * 0.02, ph = rnd() * TAU;
      const ox = Math.cos(a) * d, oz = Math.sin(a) * d;
      const da = rnd() * TAU, bx = Math.cos(da), bz = Math.sin(da);
      const seg = 6, Ls = [], Rs = [];
      for (let k = 0; k <= seg; k++) {
        const t = k / seg, y = t * h, lean = 0.22 * t * t * h;
        const x = ox + bx * lean, z = oz + bz * lean, half = w * (1 - 0.55 * t);
        Ls.push([x - bz * half, y, z + bx * half]);
        Rs.push([x + bz * half, y, z - bx * half]);
      }
      const anim = (x, y, z, aa) => { aa[0] = 0.3 * Math.pow(clamp(y / h, 0, 1), 1.4) * (h / 2); };
      const lag = (x, y) => y * 1.3 + ph;
      B.add(strip(Ls, Rs, true), (cx, cy) => (cy > h * 0.72 ? 0xa8e85a : cy > h * 0.35 ? 0x62c446 : 0x3f9a3a), { anim, lag });
    }
    B.part = 1;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rnd() * 0.5, d = 0.12 + rnd() * 0.15, h = 0.6 + rnd() * 0.5, ph = rnd() * TAU;
      const ox = Math.cos(a) * d, oz = Math.sin(a) * d;
      const anim = (x, y, z, aa) => { aa[0] = 0.12 * clamp(y / h, 0, 1); };
      const lag = (x, y) => y * 2 + ph;
      B.add(limb([ox, 0, oz], [ox * 1.4, h, oz * 1.4], 0.018, 0.012, 4), 0x3f8a3a, { anim, lag });
      for (let k = 1; k <= 4; k++) {
        const t = k / 5, y = t * h, cx = ox * (1 + 0.4 * t), cz = oz * (1 + 0.4 * t);
        for (let j = 0; j < 4; j++) {
          const b = (j / 4) * TAU + k * 0.7, l = 0.16 * (1.1 - t * 0.5);
          B.add(fan([[cx, y, cz], [cx + Math.cos(b + 0.3) * l * 0.5, y + 0.05, cz + Math.sin(b + 0.3) * l * 0.5], [cx + Math.cos(b) * l, y + 0.09, cz + Math.sin(b) * l]], true), j % 2 ? 0x5fbf45 : 0x86d65a, { anim, lag });
        }
      }
    }
    return B.build();
  }

  // Bois morts : 0 = tronc couché, 1 = souche et racines
  function buildWood() {
    const B = new Builder();
    const bark = (cx, cy, cz, nx, ny, nz, f) => (ny > 0.72 ? (hf(f, 41) < 0.5 ? 0x7fb84a : 0x62a040) : hf(f, 43) < 0.25 ? 0x5a3f28 : 0x8a6440);
    B.part = 0;
    B.add(limb([-1.4, 0.18, 0], [1.4, 0.22, 0.1], 0.2, 0.15, 8, false), bark);
    B.add(limb([-0.4, 0.3, 0.02], [-0.2, 0.75, -0.25], 0.06, 0.03, 5), bark);
    B.add(limb([0.6, 0.3, 0.05], [0.95, 0.6, 0.45], 0.05, 0.025, 5), bark);
    B.add(limb([1.1, 0.25, 0.05], [1.6, 0.45, -0.3], 0.05, 0.02, 5), bark);
    B.part = 1;
    B.add(limb([0, -0.1, 0], [0.05, 0.7, 0], 0.32, 0.26, 8, false), bark);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3 * Math.sin(i * 2.1);
      const c = Math.cos(a), s = Math.sin(a);
      const p0 = [c * 0.22, 0.38, s * 0.22], p1 = [c * 0.7, 0.3, s * 0.7], p2 = [c * 1.15, -0.05, s * 1.15];
      B.add(limb(p0, p1, 0.1, 0.075, 5), bark);
      B.add(limb(p1, p2, 0.075, 0.04, 5), bark);
    }
    // 2 — gros rocher rond moussu
    B.part = 2;
    const g = new THREE.IcosahedronGeometry(1, 1);
    deform(g, (v) => {
      const n = 1 + 0.12 * Math.sin(v.x * 2.7 + 1.1) * Math.cos(v.z * 3.1 - 0.4) + 0.06 * Math.sin(v.y * 4.1 + v.x);
      v.multiplyScalar(n);
      v.set(v.x * 0.95, Math.max(v.y, -0.3) * 0.62, v.z * 0.78);
    });
    B.add(g, (cx, cy, cz, nx, ny, nz, f) => (ny > 0.62 ? (hf(f, 33) < 0.5 ? 0x8fc85a : 0xa8d86a) : ny > 0.1 ? 0xd0c0a0 : 0xa89a86));
    return B.build();
  }

  // Nénuphars : 0 = feuilles, 1 = feuilles + fleur
  function buildLily() {
    const B = new Builder();
    const rnd = TT.rng(71);
    const pad = (x, z, r, rot) => {
      const g = new THREE.CircleGeometry(r, 14, rot + 0.25, TAU - 0.5);
      g.rotateX(-Math.PI / 2);
      g.translate(x, 0, z);
      return g;
    };
    for (let p = 0; p < 2; p++) {
      B.part = p;
      for (let i = 0; i < 5; i++) {
        const a = rnd() * TAU, d = i ? 0.55 + rnd() * 0.9 : 0, r = 0.32 + rnd() * 0.3;
        B.add(pad(Math.cos(a) * d, Math.sin(a) * d, r, rnd() * TAU), (cx, cy, cz, nx, ny, nz, f) => (f % 4 === 0 ? 0x4fae3a : 0x6fcf4a));
      }
      if (p === 1) {
        for (let k = 0; k < 2; k++) {
          const n = k ? 6 : 8, R = k ? 0.13 : 0.22, H = k ? 0.17 : 0.12, col = k ? 0xffd6ec : 0xff9fd2;
          for (let i = 0; i < n; i++) {
            const a = (i / n) * TAU + k * 0.4, w = k ? 0.3 : 0.24;
            B.add(fan([[0, 0.03, 0], [Math.cos(a - w) * R * 0.55, H * 0.6, Math.sin(a - w) * R * 0.55], [Math.cos(a) * R, H, Math.sin(a) * R], [Math.cos(a + w) * R * 0.55, H * 0.6, Math.sin(a + w) * R * 0.55]], true), col);
          }
        }
        const c = new THREE.IcosahedronGeometry(0.05, 0);
        c.translate(0, 0.1, 0);
        B.add(c, 0xffe04a);
      }
    }
    return B.build();
  }

  // ---------------------------------------------------------------------------
  // État
  // ---------------------------------------------------------------------------
  let ready = false;
  let root = null;
  let UW = null;
  const U = {
    time: { value: 0 },
    sunDir: { value: new THREE.Vector3(0.25, 0.92, 0.2).normalize() },
    light: { value: new THREE.Vector3(1, 1, 1) },
    ink: { value: new THREE.Color(INK) },
    relSurf: { value: 0 },
  };
  const SEABED_PARAMS = { value: new THREE.Vector4(0.1, 0.004, 0.05, 1.1) };
  const RIVERBED_PARAMS = { value: new THREE.Vector4(0.06, 0.0028, 0.03, 1.3) }; // lit peu profond : couleurs plus lisibles
  const lightTarget = new THREE.Vector3(1, 1, 1);
  const meshes = []; // { mesh, tris }
  let VS = '', FS = '';

  function material(o) {
    const u = Object.assign({
      uTime: U.time, uSunDir: U.sunDir, uLightCol: U.light, uInk: U.ink, uRelSurf: U.relSurf,
      uRim: { value: o.rim == null ? 0.8 : o.rim },
      uSpec: { value: o.spec == null ? 1 : o.spec },
      uAlpha: { value: o.alpha == null ? 1 : o.alpha },
      uCaust: { value: o.caust == null ? 0.35 : o.caust },
      uEmis: { value: o.emis || 0 },
      uPulse: { value: o.pulse || 0 },
      uLift: { value: 0 },
      uNear: { value: o.near ? 1 : 0 },
      uInst: { value: new THREE.Vector4(0, o.omega || 1, -1, 0) },
    }, UW.uniforms);
    if (o.seabed) u.ttUwParams = SEABED_PARAMS;
    if (o.uwParams) u.ttUwParams = o.uwParams;
    const m = new THREE.ShaderMaterial({
      uniforms: u, vertexShader: VS, fragmentShader: FS, vertexColors: true,
      side: o.side != null ? o.side : THREE.DoubleSide, transparent: !!o.transparent, depthWrite: !o.transparent,
      fog: false, lights: false,
    });
    m.userData.noUnderwater = true;
    return m;
  }

  function instMesh(geo, mat, cap, name) {
    geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.name = 'SeaLife.' + name;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.userData.noUnderwater = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceMatrix.array.fill(0);
    for (let i = 0; i < cap; i++) m.setColorAt(i, _c.setRGB(1, 1, 1));
    root.add(m);
    meshes.push({ mesh: m, tris: geo.attributes.position.count / 3 });
    return m;
  }
  function plainMesh(geo, mat, name) {
    const m = new THREE.Mesh(geo, mat);
    m.name = 'SeaLife.' + name;
    m.userData.noUnderwater = true;
    m.visible = false;
    root.add(m);
    meshes.push({ mesh: m, tris: geo.attributes.position.count / 3 });
    return m;
  }

  // matrice = T · Ry(yaw) · Rx(pitch) · Rz(roll) · S
  function writeM(a, o, x, y, z, yaw, pitch, roll, s) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    a[o] = (cy * cr + sy * sp * sr) * s; a[o + 1] = cp * sr * s; a[o + 2] = (-sy * cr + cy * sp * sr) * s; a[o + 3] = 0;
    a[o + 4] = (-cy * sr + sy * sp * cr) * s; a[o + 5] = cp * cr * s; a[o + 6] = (sy * sr + cy * sp * cr) * s; a[o + 7] = 0;
    a[o + 8] = sy * cp * s; a[o + 9] = -sp * s; a[o + 10] = cy * cp * s; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
  }
  function zeroM(a, o) { for (let k = 0; k < 16; k++) a[o + k] = 0; }

  // ---------------------------------------------------------------------------
  // Populations
  // ---------------------------------------------------------------------------
  // kind : free | school | jelly | seahorse | bottom | pod
  const DEFS = [
    { id: 'clown', mesh: 'reef', variant: 0, n: 34, size: [1.6, 2.1], depth: [0.6, 1.8], speed: [0.35, 0.6], omega: [9, 12], turn: 0.8, R: 26, hh: 0.065 },
    { id: 'blueTang', mesh: 'reef', variant: 1, n: 26, size: [1.5, 2.0], depth: [0.6, 2.2], speed: [0.5, 0.8], omega: [7, 9], turn: 0.6, R: 28, hh: 0.11 },
    { id: 'yellowTang', mesh: 'reef', variant: 2, n: 26, size: [1.5, 2.0], depth: [0.6, 2.0], speed: [0.45, 0.7], omega: [7, 9], turn: 0.6, R: 32, hh: 0.13 },
    { id: 'angel', mesh: 'reef', variant: 3, n: 18, size: [1.4, 1.8], depth: [0.7, 2.4], speed: [0.35, 0.55], omega: [6, 8], turn: 0.5, R: 32, hh: 0.14 },
    { id: 'butterfly', mesh: 'reef', variant: 4, n: 24, size: [1.5, 2.0], depth: [0.6, 2.0], speed: [0.4, 0.6], omega: [8, 10], turn: 0.7, R: 30, hh: 0.11 },
    { id: 'parrot', mesh: 'parrot', n: 10, size: [1.1, 1.5], depth: [0.8, 2.4], speed: [0.6, 1.0], omega: [5, 6.5], turn: 0.4, R: 40, hh: 0.16 },
    { id: 'puffer', mesh: 'puffer', n: 8, size: [1.4, 1.8], depth: [0.6, 1.8], speed: [0.2, 0.35], omega: [6, 8], turn: 0.5, R: 34, hh: 0.17 },
    { id: 'sardine', mesh: 'sardine', kind: 'school', schools: 4, per: 30, size: [1.3, 1.6], depth: [0.8, 2.2], speed: [1.6, 2.2], omega: [16, 20], turn: 0.35, R: 40, hh: 0.03, spread: [3.5, 0.9, 5] },
    { id: 'grouper', mesh: 'grouper', n: 4, size: [1.0, 1.3], depth: [2.2, 3.6], speed: [0.35, 0.55], omega: [3, 4], turn: 0.25, R: 45, hh: 0.26 },
    { id: 'barracuda', mesh: 'barracuda', n: 6, n3: 14, size: [0.9, 1.15], depth: [0.9, 2.8], speed: [0.6, 1.3], omega: [3, 4.5], turn: 0.2, R: 45, hh: 0.1 },
    { id: 'tuna', mesh: 'tuna', kind: 'school', schools: 2, per: 4, size: [0.9, 1.1], depth: [1.2, 3.0], speed: [3, 4], omega: [8, 10], turn: 0.2, R: 60, hh: 0.18, spread: [2.5, 0.6, 3.5] },
    { id: 'mola', mesh: 'mola', n: 2, size: [0.9, 1.1], depth: [1.2, 2.2], speed: [0.3, 0.5], omega: [2, 2.6], turn: 0.15, R: 50, hh: 1.2 },
    { id: 'jelly', mesh: 'jelly', kind: 'jelly', n: 12, size: [1.2, 1.8], depth: [0.9, 2.6], speed: [0.08, 0.18], omega: [2.2, 3], turn: 0.2, R: 32, hh: 0.25 },
    { id: 'seahorse', mesh: 'seahorse', kind: 'seahorse', n: 10, size: [1.8, 2.4], depth: [0.7, 1.8], speed: [0.05, 0.12], omega: [10, 14], turn: 0.3, R: 26, hh: 0.2 },
    { id: 'turtle', mesh: 'turtle', n: 5, size: [1.1, 1.4], depth: [1.0, 2.4], speed: [0.6, 0.9], omega: [1.8, 2.4], turn: 0.18, R: 45, hh: 0.2 },
    { id: 'manta', mesh: 'manta', n: 3, n3: 6, size: [0.85, 1.1], depth: [2.0, 3.6], speed: [1.0, 1.4], omega: [1.2, 1.6], turn: 0.12, R: 55, hh: 0.6 },
    { id: 'stingray', mesh: 'stingray', kind: 'bottom', n: 6, n3: 12, size: [1.2, 1.6], depth: [0, 0], speed: [0.4, 0.7], omega: [3, 4], turn: 0.3, R: 38, hh: 0.1 },
    { id: 'dolphin', mesh: 'ceta', variant: 0, kind: 'pod', schools: 1, per: 4, size: [0.95, 1.05], depth: [1.4, 2.4], speed: [5, 6], omega: [6, 7], turn: 0.12, R: 80, hh: 0.3, spread: [4, 0.6, 5] },
  ];
  // Rivière (kind nearbed = près du lit ; croc = sous l'eau près des berges, bank = bande depuis la berge en m)
  const RIVER_DEFS = [
    { id: 'trout', mesh: 'trout', n: 16, size: [1.3, 1.7], depth: [0.7, 2.0], speed: [0.5, 0.9], omega: [7, 9], turn: 0.5, R: 34, hh: 0.06 },
    { id: 'koiK', mesh: 'koi', variant: 0, n: 6, size: [1.2, 1.6], depth: [0.6, 1.6], speed: [0.3, 0.5], omega: [4, 5.5], turn: 0.5, R: 30, hh: 0.08 },
    { id: 'koiO', mesh: 'koi', variant: 1, n: 5, size: [1.2, 1.6], depth: [0.6, 1.6], speed: [0.3, 0.5], omega: [4, 5.5], turn: 0.5, R: 30, hh: 0.08 },
    { id: 'koiS', mesh: 'koi', variant: 2, n: 5, size: [1.2, 1.6], depth: [0.6, 1.6], speed: [0.3, 0.5], omega: [4, 5.5], turn: 0.5, R: 30, hh: 0.08 },
    { id: 'perch', mesh: 'perch', n: 18, size: [1.5, 2.0], depth: [0.6, 1.8], speed: [0.35, 0.6], omega: [7, 9], turn: 0.6, R: 28, hh: 0.06 },
    { id: 'catfish', mesh: 'catfish', kind: 'nearbed', n: 6, size: [1.0, 1.3], depth: [0, 0], speed: [0.25, 0.45], omega: [2.5, 3.5], turn: 0.3, R: 38, hh: 0.09 },
    { id: 'pike', mesh: 'pike', n: 5, size: [1.0, 1.2], depth: [0.8, 2.0], speed: [0.4, 1.0], omega: [3, 4], turn: 0.2, R: 40, hh: 0.08 },
    { id: 'piranha', mesh: 'piranha', kind: 'school', schools: 2, per: 9, size: [1.5, 1.8], depth: [0.9, 1.8], speed: [0.8, 1.2], omega: [9, 12], turn: 0.5, R: 36, hh: 0.1, spread: [1.6, 0.45, 2.0] },
    { id: 'minnow', mesh: 'minnow', kind: 'school', schools: 5, per: 24, size: [1.4, 1.7], depth: [0.7, 1.6], speed: [1.4, 2.0], omega: [16, 20], turn: 0.35, R: 40, hh: 0.02, spread: [2.6, 0.5, 3.6] },
    { id: 'croc', mesh: 'croc', kind: 'croc', n: 2, size: [0.72, 0.9], depth: [1.0, 1.4], speed: [0.35, 0.55], omega: [1.1, 1.5], turn: 0.08, R: 60, hh: 0.3, bank: 15, bankMargin: 4 },
  ];
  const SHOW_SLOTS = 4;
  const pops = [];
  const rpops = []; // populations de la rivière (créées au premier niveau rivière)
  const M = {}; // meshes par nom

  function makePop(def, mesh, start, list) {
    const school = def.kind === 'school' || def.kind === 'pod';
    const cap = school ? def.schools * def.per : Math.max(def.n, def.n3 || 0);
    const nsc = def.schools || 1;
    const P = {
      // cache rivière : niveau de surface / lit échantillonnés à (rsx, rsz) ; idem par banc
      rb: new Float32Array(cap), rf: new Float32Array(cap), rsx: new Float32Array(cap).fill(1e9), rsz: new Float32Array(cap),
      cb: new Float32Array(nsc), cf: new Float32Array(nsc), csx: new Float32Array(nsc).fill(1e9), csz: new Float32Array(nsc),
      def, mesh, start, cap, n: school ? cap : def.n, school,
      px: new Float32Array(cap), py: new Float32Array(cap), pz: new Float32Array(cap), yaw: new Float32Array(cap),
      sp: new Float32Array(cap), ph: new Float32Array(cap), dep: new Float32Array(cap), scl: new Float32Array(cap),
      ox: new Float32Array(cap), oy: new Float32Array(cap), oz: new Float32Array(cap),
      ns: school ? def.schools : 0,
      cx: new Float32Array(def.schools || 1), cy: new Float32Array(def.schools || 1), cz: new Float32Array(def.schools || 1),
      cyaw: new Float32Array(def.schools || 1), csp: new Float32Array(def.schools || 1), cdep: new Float32Array(def.schools || 1), cph: new Float32Array(def.schools || 1),
      inited: false,
    };
    const inst = mesh.geometry.attributes.aInst.array;
    for (let i = 0; i < cap; i++) {
      P.ph[i] = Math.random() * TAU;
      P.sp[i] = rr(def.speed[0], def.speed[1]);
      P.dep[i] = rr(def.depth[0], def.depth[1]);
      P.scl[i] = rr(def.size[0], def.size[1]);
      const j = (start + i) * 4;
      inst[j] = P.ph[i];
      inst[j + 1] = rr(def.omega[0], def.omega[1]);
      inst[j + 2] = def.variant == null ? -1 : def.variant;
      inst[j + 3] = 0;
      if (school) {
        const s = def.spread;
        let x, y, z;
        do { x = rr(-1, 1); y = rr(-1, 1); z = rr(-1, 1); } while (x * x + y * y + z * z > 1);
        P.ox[i] = x * s[0]; P.oy[i] = y * s[1]; P.oz[i] = z * s[2];
        if (def.kind === 'pod') { const k = i % def.per; P.ox[i] = (k - (def.per - 1) / 2) * 2.4; P.oy[i] = rr(-0.3, 0.3); P.oz[i] = (k % 2) * 3 - 1.5; }
      }
    }
    for (let k = 0; k < (def.schools || 1); k++) {
      P.csp[k] = rr(def.speed[0], def.speed[1]);
      P.cdep[k] = rr(def.depth[0], def.depth[1]);
      P.cph[k] = Math.random() * TAU;
    }
    if (def.variant != null) mesh.geometry.attributes.aInst.needsUpdate = true;
    (list || pops).push(P);
    return P;
  }

  function scatter(P, cx, cz) {
    const R = P.def.R;
    if (P.school) {
      for (let k = 0; k < P.ns; k++) {
        P.cx[k] = cx + rr(-R, R); P.cz[k] = cz + rr(-R, R); P.cyaw[k] = Math.random() * TAU; P.cy[k] = -P.cdep[k];
      }
    } else {
      for (let i = 0; i < P.cap; i++) {
        P.px[i] = cx + rr(-R, R); P.pz[i] = cz + rr(-R, R); P.yaw[i] = Math.random() * TAU; P.py[i] = -P.dep[i];
      }
    }
    P.rsx.fill(1e9); P.csx.fill(1e9);
    P.inited = true;
  }

  // îles proches (pour écarter les poissons)
  const NEAR_ISL = new Int32Array(MAX_ISL);
  let nearIslN = 0;
  function avoidIslands(P, i, isSchool) {
    const ax = isSchool ? P.cx : P.px, az = isSchool ? P.cz : P.pz, ay = isSchool ? P.cyaw : P.yaw;
    for (let k = 0; k < nearIslN; k++) {
      const j = NEAR_ISL[k] * 3;
      const rad = ISL[j + 2] + 5;
      const dx = ax[i] - ISL[j], dz = az[i] - ISL[j + 1];
      const d2 = dx * dx + dz * dz;
      if (d2 < rad * rad) {
        const d = Math.sqrt(d2) || 1;
        ax[i] = ISL[j] + (dx / d) * rad;
        az[i] = ISL[j + 1] + (dz / d) * rad;
        ay[i] = Math.atan2(-dx, -dz) + Math.PI; // s'éloigne : avant = (dx, dz)/d
      }
    }
  }

  let ampMax = 0.9;
  let camX = 0, camZ = 0;
  function surfaceClampY(x, z, y, top) {
    // top = demi-hauteur au-dessus du centre
    const W = TT.Water;
    let lim = -0.45 - top;
    if (y > -(ampMax + 0.6) - top) {
      const dx = x - camX, dz = z - camZ;
      if (dx * dx + dz * dz < 2025 && W && W.heightAt) lim = W.heightAt(x, z) - 0.45 - top;
      else lim = -ampMax - 0.45 - top;
    }
    return y < lim ? y : lim;
  }

  // ---------------------------------------------------------------------------
  // Rivière : échantillonnage défensif (TT.Water.baseLevel, TT.Course.progress / halfWidthAt / riverBedY)
  // ---------------------------------------------------------------------------
  let RIVER = false;
  let camLat = 0, camBase = 0, camS = 0, camOK = false;
  const _rvA = new THREE.Vector3(), _rvT = new THREE.Vector3();
  let rvHint = -1;
  const _rvP = new THREE.Vector3();
  const _rvOut = { s: 0, lateral: 0, index: 0, tangent: new THREE.Vector3(), onCourse: true };
  const RS = { ok: false, base: 0, bed: -3.5, lat: 0, hw: 1e9, s: 0, tx: 0, tz: -1 };
  function riverSample(x, z) {
    const C = TT.Course, W = TT.Water;
    let base = 0;
    if (W && typeof W.baseLevel === 'function') {
      try { const b = W.baseLevel(x, z); if (Number.isFinite(b)) base = b; } catch (e) { /* décor */ }
    }
    RS.base = base;
    RS.ok = false; RS.lat = 0; RS.hw = 1e9;
    if (C && typeof C.progress === 'function' && C.length > 0) {
      _rvP.set(x, 0, z);
      let q = null;
      try { q = C.progress(_rvP, rvHint >= 0 ? rvHint : undefined, _rvOut); } catch (e) { q = null; }
      if (q && Number.isFinite(q.lateral) && Number.isFinite(q.s)) {
        rvHint = Number.isFinite(q.index) ? q.index : -1;
        RS.s = q.s; RS.lat = q.lateral;
        const t = q.tangent;
        if (t && Number.isFinite(t.x) && Number.isFinite(t.z)) { RS.tx = t.x; RS.tz = t.z; }
        let hw = NaN;
        if (typeof C.halfWidthAt === 'function') { try { hw = C.halfWidthAt(q.s); } catch (e) { hw = NaN; } }
        if (!Number.isFinite(hw)) hw = Number.isFinite(C.halfWidth) ? C.halfWidth : 45;
        RS.hw = hw;
        RS.ok = true;
      }
    }
    let bed = null;
    if (C && typeof C.riverBedY === 'function') { try { bed = C.riverBedY(x, z); } catch (e) { bed = null; } }
    if (Number.isFinite(bed)) {
      // course.js dessine son propre lit ('riverBed') = riverBedY + petites bosses : on suit le même relief
      if (RV.courseBed) { const bx = x * 1.7, bz = z * 1.7; bed += 0.25 * Math.sin(bx * 0.21 + Math.sin(bz * 0.13) * 2) * Math.cos(bz * 0.17 - bx * 0.05); }
      RS.bed = bed;
    } else RS.bed = base - 3.5;
    return RS;
  }
  // hauteur de surface à partir de TT.Water.heightAt (qui doit inclure le niveau de base ; sinon on l'ajoute)
  function surfR(h, base) {
    return Math.abs(h - base) > ampMax + 1.5 ? h + base : h;
  }
  function surfaceClampR(x, z, y, top, base) {
    const W = TT.Water;
    let lim = base - 0.45 - top;
    if (y > base - (ampMax + 0.6) - top) {
      const dx = x - camX, dz = z - camZ;
      if (dx * dx + dz * dz < 2025 && W && W.heightAt) lim = surfR(W.heightAt(x, z), base) - 0.45 - top;
      else lim = base - ampMax - 0.45 - top;
    }
    return y < lim ? y : lim;
  }
  // Garde un individu (ou un centre de banc) dans l'eau, loin des berges ; met à jour son cache surface / lit.
  // Rééchantillonne quand il a bougé de > 1,5 m. Après une téléportation (recyclage), latéral tiré près de la caméra.
  function rvFix(P, i, school) {
    const ax = school ? P.cx : P.px, az = school ? P.cz : P.pz, ay = school ? P.cyaw : P.yaw;
    const SX = school ? P.csx : P.rsx, SZ = school ? P.csz : P.rsz;
    let x = ax[i], z = az[i];
    const dx = x - SX[i], dz = z - SZ[i];
    if (dx * dx + dz * dz < 2.25) return;
    const force = SX[i] > 1e8 || dx * dx + dz * dz > 400;
    const def = P.def;
    const r = riverSample(x, z);
    if (r.ok) {
      const margin = def.bankMargin || (school ? 3 + def.spread[0] : 3);
      const lim = Math.max(0, r.hw - margin);
      const band = def.bank ? Math.max(0, r.hw - def.bank) : -1;
      const al = Math.abs(r.lat), sg = r.lat < 0 ? -1 : 1;
      const out = al > lim, inner = band >= 0 && al < band;
      let target = NaN, inw = 0;
      if (force && (out || inner) && camOK && courseOK()) {
        // recyclage hors de l'eau : replacé dans la rivière près de la caméra (même tronçon)
        const C = TT.Course, sN = camS + rr(-0.8, 0.8) * def.R;
        let hw = NaN;
        if (typeof C.halfWidthAt === 'function') { try { hw = C.halfWidthAt(sN); } catch (e) { hw = NaN; } }
        if (!Number.isFinite(hw)) hw = r.hw;
        const lim2 = Math.max(0, hw - margin), band2 = def.bank ? Math.max(0, hw - def.bank) : -1;
        const lat = band2 >= 0 ? (camLat < 0 ? -1 : 1) * rr(Math.min(band2, lim2), lim2) : clamp(camLat + rr(-0.8, 0.8) * def.R, -lim2, lim2);
        C.pointAt(sN, _rvA); C.tangentAt(sN, _rvT);
        const tl = Math.hypot(_rvT.x, _rvT.z) || 1;
        x = _rvA.x - (_rvT.z / tl) * lat; z = _rvA.z + (_rvT.x / tl) * lat;
        ax[i] = x; az[i] = z;
        ay[i] = Math.atan2(_rvT.x, _rvT.z) + (Math.random() < 0.5 ? 0 : Math.PI) + rr(-0.5, 0.5);
        riverSample(x, z);
      } else if (force && (out || inner)) {
        if (band >= 0) target = (camLat < 0 ? -1 : 1) * rr(Math.min(band, lim), lim);
        else target = clamp(camLat + rr(-def.R, def.R), -lim, lim);
      } else if (out) { target = sg * lim; inw = -sg; }
      else if (inner) inw = sg * 0.5;
      if (Number.isFinite(target)) {
        const push = target - r.lat;
        x += -r.tz * push; z += r.tx * push;
        ax[i] = x; az[i] = z;
      }
      if (inw !== 0) {
        const fx = -Math.sin(ay[i]), fz = -Math.cos(ay[i]);
        const along = fx * r.tx + fz * r.tz >= 0 ? 1 : -1;
        const hx = r.tx * along - r.tz * inw * 0.6, hz = r.tz * along + r.tx * inw * 0.6;
        ay[i] = Math.atan2(-hx, -hz);
      }
      if (Number.isFinite(target)) riverSample(x, z);
    }
    if (school) { P.cb[i] = RS.base; P.cf[i] = RS.bed; } else { P.rb[i] = RS.base; P.rf[i] = RS.bed; }
    SX[i] = x; SZ[i] = z;
  }

  function wrap(v, c, R) {
    const d = v - c;
    return d > R ? v - 2 * R : d < -R ? v + 2 * R : v;
  }

  function updatePop(P, dt, t) {
    const def = P.def, R = def.R, arr = P.mesh.instanceMatrix.array;
    if (!P.inited) scatter(P, camX, camZ);
    const kind = def.kind || 'free';
    if (DEEP && kind === 'bottom') { // pas de fond : pas d'animaux de fond
      for (let i = 0; i < P.cap; i++) zeroM(arr, (P.start + i) * 16);
      return;
    }
    if (P.school) {
      for (let k = 0; k < P.ns; k++) {
        const ph = P.cph[k];
        P.cyaw[k] += def.turn * (Math.sin(t * 0.17 + ph * 7.1) + 0.5 * Math.sin(t * 0.43 + ph * 3.3)) * dt;
        const fx = -Math.sin(P.cyaw[k]), fz = -Math.cos(P.cyaw[k]);
        P.cx[k] += fx * P.csp[k] * dt;
        P.cz[k] += fz * P.csp[k] * dt;
        const ox = P.cx[k], oz = P.cz[k];
        P.cx[k] = wrap(P.cx[k], camX, R);
        P.cz[k] = wrap(P.cz[k], camZ, R);
        if (ox !== P.cx[k] || oz !== P.cz[k]) P.cdep[k] = rr(def.depth[0], def.depth[1]);
        if (RIVER) {
          rvFix(P, k, true);
          const base = P.cb[k];
          let y = base - P.cdep[k] + 0.3 * Math.sin(t * 0.3 + ph);
          const fl = P.cf[k] + 0.4 + def.spread[1];
          if (y < fl) y = fl;
          P.cy[k] = surfaceClampR(P.cx[k], P.cz[k], y, def.spread[1] + def.hh, base);
          continue;
        }
        avoidIslands(P, k, true);
        let y = -P.cdep[k] + 0.3 * Math.sin(t * 0.3 + ph);
        if (kind === 'pod') y = -P.cdep[k] + 0.55 * Math.sin(t * 1.1 + ph);
        const fl = floorY(P.cx[k], P.cz[k]) + 1.2;
        if (y < fl) y = fl;
        P.cy[k] = surfaceClampY(P.cx[k], P.cz[k], y, def.spread[1] + def.hh);
      }
      const per = def.per;
      for (let i = 0; i < P.cap; i++) {
        const k = (i / per) | 0;
        const ph = P.ph[i];
        const cyaw = P.cyaw[k], c = Math.cos(cyaw), s = Math.sin(cyaw);
        const lx = P.ox[i] + 0.15 * Math.sin(t * 1.1 + ph), ly = P.oy[i] + 0.08 * Math.sin(t * 0.9 + ph * 2), lz = P.oz[i] + 0.2 * Math.sin(t * 0.7 + ph * 3);
        const x = P.cx[k] + lx * c + lz * s, z = P.cz[k] - lx * s + lz * c;
        let y = P.cy[k] + ly;
        let pitch = 0;
        if (kind === 'pod') { y = P.cy[k] + ly + 0.25 * Math.sin(t * 1.1 + ph); pitch = 0.45 * Math.cos(t * 1.1 + P.cph[k]); }
        writeM(arr, (P.start + i) * 16, x, y, z, cyaw + 0.12 * Math.sin(t * 1.3 + ph), pitch, 0, P.scl[i]);
      }
      return;
    }
    for (let i = 0; i < P.cap; i++) {
      const o = (P.start + i) * 16;
      if (i >= P.n) { zeroM(arr, o); continue; }
      const ph = P.ph[i];
      const turn = def.turn * (Math.sin(t * 0.23 + ph * 7.1) + 0.5 * Math.sin(t * 0.61 + ph * 3.3));
      P.yaw[i] += turn * dt;
      const yaw = P.yaw[i];
      const sp = P.sp[i] * (kind === 'jelly' ? 0.6 + 0.4 * Math.max(0, Math.sin(t * 0.8 + ph)) : 1);
      P.px[i] += -Math.sin(yaw) * sp * dt;
      P.pz[i] += -Math.cos(yaw) * sp * dt;
      const ox = P.px[i], oz = P.pz[i];
      P.px[i] = wrap(P.px[i], camX, R);
      P.pz[i] = wrap(P.pz[i], camZ, R);
      if (ox !== P.px[i] || oz !== P.pz[i]) P.dep[i] = rr(def.depth[0], def.depth[1]);
      if (RIVER) {
        rvFix(P, i, false);
        const x = P.px[i], z = P.pz[i], s = P.scl[i], base = P.rb[i], fl = P.rf[i];
        let y, pitch = 0.12 * Math.cos(t * 0.3 + ph), roll = -turn * 0.25;
        if (kind === 'nearbed') { y = fl + def.hh * s + 0.22 + 0.06 * Math.sin(t * 0.7 + ph); pitch = 0.04 * Math.sin(t * 0.5 + ph); }
        else {
          y = base - P.dep[i] + (kind === 'croc' ? 0.1 : 0.25) * Math.sin(t * 0.3 + ph);
          if (kind === 'croc') { pitch = 0.03 * Math.sin(t * 0.4 + ph); roll *= 0.3; }
          const minY = fl + def.hh * s + 0.3;
          if (y < minY) y = minY;
        }
        y = surfaceClampR(x, z, y, def.hh * s, base);
        writeM(arr, o, x, y, z, P.yaw[i], pitch, roll, s);
        continue;
      }
      avoidIslands(P, i, false);
      const x = P.px[i], z = P.pz[i], s = P.scl[i];
      const fl = floorY(x, z);
      let y, pitch = 0, roll = -turn * 0.25, yawOut = yaw;
      if (kind === 'bottom') {
        y = fl + 0.14 * s + 0.05 * Math.sin(t * 0.7 + ph);
        roll = 0;
      } else {
        y = -P.dep[i] + 0.25 * Math.sin(t * 0.3 + ph);
        if (kind === 'jelly') { y += 0.15 * Math.sin(t * 2.6 + ph); yawOut = ph + t * 0.1; roll = 0.12 * Math.sin(t * 0.5 + ph); }
        else if (kind === 'seahorse') { y += 0.08 * Math.sin(t * 1.4 + ph); roll = 0; pitch = 0.1 * Math.sin(t * 0.9 + ph); }
        else pitch = 0.12 * Math.cos(t * 0.3 + ph);
        const minY = fl + def.hh * s + 0.3;
        if (y < minY) y = minY;
        y = surfaceClampY(x, z, y, def.hh * s);
      }
      writeM(arr, o, x, y, z, yawOut, pitch, roll, s);
    }
  }

  // ---------------------------------------------------------------------------
  // Fond : grilles d'instances recyclées
  // ---------------------------------------------------------------------------
  const lattices = [];
  const rlattices = [];
  function makeLattice(mesh, K, cell, place, list) {
    const L = { mesh, K, cell, place, ccx: 1e9, ccz: 1e9, wx: new Int32Array(K * K).fill(1 << 30), wz: new Int32Array(K * K).fill(1 << 30) };
    (list || lattices).push(L);
    return L;
  }
  function updateLattice(L, force) {
    const ccx = Math.floor(camX / L.cell), ccz = Math.floor(camZ / L.cell);
    if (!force && ccx === L.ccx && ccz === L.ccz) return;
    L.ccx = ccx; L.ccz = ccz;
    const K = L.K, h = K >> 1;
    const bx = ccx - h, bz = ccz - h;
    let changed = false;
    for (let j = 0; j < K; j++) {
      const wz = bz + ((((j - bz) % K) + K) % K);
      for (let i = 0; i < K; i++) {
        const wx = bx + ((((i - bx) % K) + K) % K);
        const s = j * K + i;
        if (!force && L.wx[s] === wx && L.wz[s] === wz) continue;
        L.wx[s] = wx; L.wz[s] = wz;
        L.place(s, wx, wz, L.cell);
        changed = true;
      }
    }
    if (changed) {
      L.mesh.instanceMatrix.needsUpdate = true;
      if (L.mesh.instanceColor) L.mesh.instanceColor.needsUpdate = true;
      L.mesh.geometry.attributes.aInst.needsUpdate = true;
    }
  }
  const CORAL_TINTS = [0xff5fa8, 0xb46cff, 0xff8a3a, 0xffe04a, 0x3fe0d0, 0xff4a5a, 0x7fb0ff, 0x9fff6a, 0xff7ad8];
  const STAR_TINTS = [0xff8a3a, 0xff4a5a, 0xb46cff, 0xffd84a, 0x5fa8ff, 0xff6fb5];
  const SHELL_TINTS = [0xffffff, 0xffe0e8, 0xfff0c8, 0xffd8c0];
  function setInst(mesh, s, phase, omega, variant) {
    const a = mesh.geometry.attributes.aInst.array, j = s * 4;
    a[j] = phase; a[j + 1] = omega; a[j + 2] = variant; a[j + 3] = 0;
  }
  function cellPos(wx, wz, cell, seed) {
    _v.x = (wx + 0.15 + 0.7 * hash2(wx, wz, seed)) * cell;
    _v.z = (wz + 0.15 + 0.7 * hash2(wx, wz, seed + 1)) * cell;
    return _v;
  }
  function insideIsland(x, z) {
    for (let i = 0; i < islN; i++) {
      const dx = x - ISL[i * 3], dz = z - ISL[i * 3 + 1], r = ISL[i * 3 + 2] * 0.9;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }
  function placeRock(s, wx, wz, cell) {
    const m = M.rocks, a = m.instanceMatrix.array;
    const h = hash2(wx, wz, 101);
    const p = cellPos(wx, wz, cell, 102);
    const x = p.x, z = p.z;
    const L = lagoonAt(x, z);
    const reef = vnoise(x / 40, z / 40, 11);
    if (h > 0.12 + 0.45 * reef + 0.35 * L || insideIsland(x, z)) { zeroM(a, s * 16); return; }
    const sc = (0.6 + 1.6 * hash2(wx, wz, 103)) * (L > 0.3 ? 0.8 : 1.15);
    writeM(a, s * 16, x, floorY(x, z) - 0.15 * sc, z, hash2(wx, wz, 104) * TAU, 0, 0, sc);
    const b = 0.85 + 0.3 * hash2(wx, wz, 105);
    m.setColorAt(s, _c.setRGB(b, b, b));
  }
  function placeCoral(s, wx, wz, cell) {
    const m = M.corals, a = m.instanceMatrix.array;
    const p = cellPos(wx, wz, cell, 202);
    const x = p.x, z = p.z;
    const L = lagoonAt(x, z);
    const reef = vnoise(x / 30, z / 30, 12);
    const prob = L > 0.15 ? 0.85 : reef > 0.55 ? 0.75 : 0.1;
    if (hash2(wx, wz, 201) > prob || insideIsland(x, z)) { zeroM(a, s * 16); return; }
    const hv = hash2(wx, wz, 203);
    const v = hv < 0.25 ? 0 : hv < 0.5 ? 1 : hv < 0.7 ? 2 : hv < 0.85 ? 3 : 4;
    const sc = (0.75 + 0.8 * hash2(wx, wz, 204)) * (L > 0.3 ? 1.0 : 1.5);
    writeM(a, s * 16, x, floorY(x, z) - 0.05, z, hash2(wx, wz, 205) * TAU, 0, 0, sc);
    m.setColorAt(s, _c.setHex(CORAL_TINTS[Math.floor(hash2(wx, wz, 206) * CORAL_TINTS.length)]));
    setInst(m, s, hash2(wx, wz, 207) * TAU, 1.3, v);
  }
  function placeKelp(s, wx, wz, cell) {
    const m = M.kelp, a = m.instanceMatrix.array;
    const p = cellPos(wx, wz, cell, 302);
    const x = p.x, z = p.z;
    const L = lagoonAt(x, z);
    const forest = vnoise(x / 55 + 3, z / 55, 21);
    if (L > 0.05 || forest < 0.5 || hash2(wx, wz, 301) > 0.75) { zeroM(a, s * 16); return; }
    const sc = 0.85 + 0.4 * hash2(wx, wz, 303);
    writeM(a, s * 16, x, floorY(x, z) - 0.1, z, hash2(wx, wz, 304) * TAU, 0, 0, sc);
    const b = 0.85 + 0.3 * hash2(wx, wz, 305);
    m.setColorAt(s, _c.setRGB(b, b, b * 0.9));
    setInst(m, s, hash2(wx, wz, 306) * TAU, 0.9, -1);
  }
  function placeSmall(s, wx, wz, cell) {
    const m = M.small, a = m.instanceMatrix.array;
    const p = cellPos(wx, wz, cell, 402);
    const x = p.x, z = p.z;
    const L = lagoonAt(x, z);
    if (hash2(wx, wz, 401) > 0.45 + 0.4 * L || insideIsland(x, z)) { zeroM(a, s * 16); return; }
    const hv = hash2(wx, wz, 403);
    const v = hv < 0.3 ? 0 : hv < 0.5 ? 1 : hv < 0.65 ? 2 : 3;
    const sc = (0.8 + 0.6 * hash2(wx, wz, 404)) * (L > 0.3 ? 1.0 : 1.6);
    writeM(a, s * 16, x, floorY(x, z) - 0.02, z, hash2(wx, wz, 405) * TAU, 0, 0, sc);
    const tints = v === 0 ? STAR_TINTS : v === 3 ? [0xffffff] : SHELL_TINTS;
    m.setColorAt(s, _c.setHex(tints[Math.floor(hash2(wx, wz, 406) * tints.length)]));
    setInst(m, s, hash2(wx, wz, 407) * TAU, 1.6, v);
  }

  // --- fond de rivière ---
  const PEBBLE_TINTS = [0xffffff, 0xf4f0ff, 0xfff0e4, 0xe8f4ff, 0xfff8e0];
  function rvWater(x, z, inset) {
    const r = riverSample(x, z);
    if (!r.ok || Math.abs(r.lat) > r.hw - inset || r.bed > r.base - 0.35) return null;
    return r;
  }
  function nearFall(x, z, d) {
    const F = TT.Water && TT.Water.falls;
    if (!Array.isArray(F)) return false;
    for (let i = 0; i < F.length; i++) {
      const f = F[i];
      if (!f) continue;
      const a = (x - f.x) * f.dirX + (z - f.z) * f.dirZ;
      const b = -(x - f.x) * f.dirZ + (z - f.z) * f.dirX;
      if (a > -d - (f.bow || 0) && a < d && Math.abs(b) < (f.halfWidth || 60) + 10) return true;
    }
    return false;
  }
  function placePebble(s, wx, wz, cell) {
    const m = M.rPebbles, a = m.instanceMatrix.array;
    if (hash2(wx, wz, 501) > 0.5) { zeroM(a, s * 16); return; }
    const p = cellPos(wx, wz, cell, 502);
    const x = p.x, z = p.z;
    const r = rvWater(x, z, -1.5);
    if (!r) { zeroM(a, s * 16); return; }
    const sc = 0.75 + 0.75 * hash2(wx, wz, 504);
    writeM(a, s * 16, x, r.bed - 0.03, z, hash2(wx, wz, 505) * TAU, 0, 0, sc);
    const b = 0.88 + 0.24 * hash2(wx, wz, 507);
    _c.setHex(PEBBLE_TINTS[Math.floor(hash2(wx, wz, 508) * PEBBLE_TINTS.length)]).multiplyScalar(b);
    m.setColorAt(s, _c);
    setInst(m, s, 0, 1, -1);
  }
  function placeWeed(s, wx, wz, cell) {
    const m = M.rWeeds, a = m.instanceMatrix.array;
    const p = cellPos(wx, wz, cell, 602);
    const x = p.x, z = p.z;
    const patch = vnoise(x / 22 + 7, z / 22, 41);
    if (patch < 0.42 || hash2(wx, wz, 601) > 0.85) { zeroM(a, s * 16); return; }
    const r = rvWater(x, z, 1);
    if (!r) { zeroM(a, s * 16); return; }
    const v = hash2(wx, wz, 603) < 0.68 ? 0 : 1;
    const H = v === 0 ? 2.2 : 1.15;
    const room = r.base - 0.55 - r.bed;
    if (room < 0.5) { zeroM(a, s * 16); return; }
    const sc = clamp(room / H, 0.4, 1.0 + 0.3 * hash2(wx, wz, 604)) * (0.85 + 0.15 * hash2(wx, wz, 605));
    writeM(a, s * 16, x, r.bed - 0.05, z, hash2(wx, wz, 606) * TAU, 0, 0, Math.min(sc, room / H));
    const b = 0.85 + 0.3 * hash2(wx, wz, 607);
    m.setColorAt(s, _c.setRGB(b * 0.95, b, b * 0.85));
    setInst(m, s, hash2(wx, wz, 608) * TAU, 1.0 + 0.3 * hash2(wx, wz, 609), v);
  }
  function placeWood(s, wx, wz, cell) {
    const m = M.rWood, a = m.instanceMatrix.array;
    if (hash2(wx, wz, 701) > 0.5) { zeroM(a, s * 16); return; }
    const p = cellPos(wx, wz, cell, 702);
    const x = p.x, z = p.z;
    const r = rvWater(x, z, 2);
    if (!r) { zeroM(a, s * 16); return; }
    const hv = hash2(wx, wz, 703);
    const v = hv < 0.4 ? 2 : Math.abs(r.lat) > r.hw - 22 && hv < 0.75 ? 1 : 0;
    let sc = v === 2 ? 0.7 + 0.8 * hash2(wx, wz, 708) : 0.8 + 0.5 * hash2(wx, wz, 704);
    const room = r.base - 0.6 - r.bed;
    sc = Math.min(sc, room / (v === 1 ? 0.85 : v === 2 ? 0.55 : 0.8));
    if (sc < 0.45) { zeroM(a, s * 16); return; }
    writeM(a, s * 16, x, r.bed - (v === 2 ? 0.12 * sc : 0.1), z, hash2(wx, wz, 705) * TAU, 0, v === 2 ? 0 : 0.06 * (hash2(wx, wz, 706) - 0.5), sc);
    const b = 0.85 + 0.3 * hash2(wx, wz, 707);
    m.setColorAt(s, _c.setRGB(b, b, b));
    setInst(m, s, 0, 1, v);
  }
  function placeLily(s, wx, wz, cell) {
    const m = M.rLily, a = m.instanceMatrix.array;
    const p = cellPos(wx, wz, cell, 802);
    const x = p.x, z = p.z;
    if (hash2(wx, wz, 801) > 0.55 || vnoise(x / 18, z / 18 + 3, 43) < 0.38) { zeroM(a, s * 16); return; }
    const r = rvWater(x, z, 2.5);
    if (!r || Math.abs(r.lat) < r.hw - 15 || nearFall(x, z, 16)) { zeroM(a, s * 16); return; }
    const v = hash2(wx, wz, 803) < 0.4 ? 1 : 0;
    const sc = 0.85 + 0.5 * hash2(wx, wz, 804);
    writeM(a, s * 16, x, r.base + 0.1, z, hash2(wx, wz, 805) * TAU, 0, 0, sc);
    const b = 0.9 + 0.2 * hash2(wx, wz, 806);
    m.setColorAt(s, _c.setRGB(b, b, b));
    setInst(m, s, 0, 1, v);
  }

  // ---------------------------------------------------------------------------
  // Îles (lagon) : lues défensivement sur TT.Course
  // ---------------------------------------------------------------------------
  let islRef = null, islLen = -1;
  let sandMat = null;
  function refreshIslands() {
    const C = TT.Course;
    const list = C && Array.isArray(C.islands) && C.islands.length ? C.islands : C && Array.isArray(C.obstacles) ? C.obstacles : null;
    const len = list ? list.length : 0;
    if (list === islRef && len === islLen) return false;
    islRef = list; islLen = len;
    islN = 0;
    if (list) {
      for (let i = 0; i < list.length && islN < MAX_ISL; i++) {
        const o = list[i];
        if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.z)) continue;
        const rad = Number.isFinite(o.radius) ? o.radius : Number.isFinite(o.r) ? o.r / 0.92 : 0;
        if (!(rad > 0)) continue;
        ISL[islN * 3] = o.x; ISL[islN * 3 + 1] = o.z; ISL[islN * 3 + 2] = rad * 1.08;
        islN++;
      }
    }
    if (sandMat) {
      const arr = sandMat.uniforms.uIsl.value;
      for (let i = 0; i < MAX_ISL; i++) arr[i].set(ISL[i * 3] || 0, ISL[i * 3 + 1] || 0, i < islN ? ISL[i * 3 + 2] : 0, 0);
      sandMat.uniforms.uIslN.value = islN;
    }
    return true;
  }
  function refreshNearIslands() {
    nearIslN = 0;
    for (let i = 0; i < islN; i++) {
      const dx = ISL[i * 3] - camX, dz = ISL[i * 3 + 1] - camZ, r = ISL[i * 3 + 2] + 110;
      if (dx * dx + dz * dz < r * r) NEAR_ISL[nearIslN++] = i;
    }
  }

  // ---------------------------------------------------------------------------
  // Spectacles : joueur, piste
  // ---------------------------------------------------------------------------
  const PL = { ok: false, x: 0, z: 0, y: 0, vx: 0, vz: 0, speed: 0, s: 0 };
  const _prOut = { s: 0, lateral: 0, index: 0, tangent: new THREE.Vector3(), onCourse: true };
  const _tp = new THREE.Vector3(), _tt = new THREE.Vector3();
  function courseOK() {
    const C = TT.Course;
    return !!(C && typeof C.pointAt === 'function' && typeof C.tangentAt === 'function' && C.length > 100);
  }
  function readPlayer(racers, camera) {
    PL.ok = false;
    let r = null;
    if (Array.isArray(racers)) for (let i = 0; i < racers.length; i++) if (racers[i] && racers[i].isPlayer) { r = racers[i]; break; }
    if (!r) return;
    const ski = r.ski || r;
    const p = PLO.on ? PLO : ski.position;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) return;
    PL.x = p.x; PL.z = p.z;
    PL.y = PLO.on && Number.isFinite(PLO.y) ? PLO.y : (Number.isFinite(p.y) ? p.y : (ski.position && Number.isFinite(ski.position.y) ? ski.position.y : 0));
    const v = PLO.on ? null : ski.velocity;
    PL.vx = PLO.on ? PLO.vx : v && Number.isFinite(v.x) ? v.x : 0;
    PL.vz = PLO.on ? PLO.vz : v && Number.isFinite(v.z) ? v.z : 0;
    PL.speed = Math.hypot(PL.vx, PL.vz);
    let s = r.progress && Number.isFinite(r.progress.s) ? r.progress.s : NaN;
    if (!Number.isFinite(s) && !PLO.on && courseOK() && typeof TT.Course.progress === 'function') {
      try { const q = TT.Course.progress(p, (r.progress && r.progress.index) || 0, _prOut); s = q && q.s; } catch (e) { s = NaN; }
    }
    PL.s = Number.isFinite(s) ? s : 0;
    PL.ok = true;
  }
  function splashAt(x, y, z, k) {
    if (TT.FX && typeof TT.FX.splash === 'function') {
      try { TT.FX.splash(_v.set(x, y, z), k); } catch (e) { /* décor */ }
    }
  }

  // --- dauphins / orques ---
  const actors = [];
  for (let i = 0; i < SHOW_SLOTS; i++) actors.push({ on: false, kind: 0, x: 0, y: 0, z: 0, vy: 0, dx: 0, dz: -1, sp: 9, phase: 0, timer: 0, jumps: 0, airT: 0, airDur: 1, pitchX: 0, rollX: 0, pitch: 0, roll: 0, big: 0.6 });
  let showStart = 0; // index de la première instance de spectacle dans M.ceta
  let nextShow = 14, nextFly = 24;
  function startShow(kind) {
    if (RIVER) return false;
    if (!courseOK() && !PL.ok) return false;
    const orca = kind === 'orca';
    const C = TT.Course;
    let px, pz, tx, tz;
    const v = Math.max(PL.speed, 8);
    if (courseOK()) {
      const lead = v * 3.0 + 20;
      let sC = PL.s + lead;
      const spots = C.dolphinSpots;
      if (Array.isArray(spots)) {
        let best = null;
        for (let i = 0; i < spots.length; i++) {
          const sp = typeof spots[i] === 'number' ? spots[i] : spots[i] && spots[i].s;
          if (Number.isFinite(sp) && sp > PL.s + lead - 6 && sp < PL.s + lead + 25 && (best == null || Math.abs(sp - PL.s - lead) < Math.abs(best - PL.s - lead))) best = sp;
        }
        if (best != null) sC = best;
      }
      if (Number.isFinite(C.length) && sC > C.length - 20) return false;
      C.pointAt(sC, _tp); C.tangentAt(sC, _tt);
      px = _tp.x; pz = _tp.z; tx = _tt.x; tz = _tt.z;
    } else {
      const sp = PL.speed > 1 ? PL.speed : 1;
      tx = PL.speed > 1 ? PL.vx / sp : 0; tz = PL.speed > 1 ? PL.vz / sp : -1;
      px = PL.x + tx * (v * 3.0 + 20); pz = PL.z + tz * (v * 3.0 + 20);
    }
    const side = Math.random() < 0.5 ? -1 : 1;
    const nx = -tz * side, nz = tx * side; // traverse de -side vers +side
    let dx = nx - tx * 0.35, dz = nz - tz * 0.35;
    const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
    const n = orca ? (Math.random() < 0.6 ? 1 : 2) : 2 + Math.floor(Math.random() * 3);
    const sp = orca ? 7 : 9.5;
    const jumps = orca ? 2 : 3;
    const back = orca ? 18 : 30;
    let used = 0;
    for (let k = 0; k < SHOW_SLOTS && used < n; k++) {
      const A = actors[k];
      if (A.on) continue;
      const off = (used - (n - 1) / 2) * (orca ? 5 : 2.8);
      A.on = true; A.kind = orca ? 1 : 0;
      A.x = px - dx * back + -dz * off; A.z = pz - dz * back + dx * off;
      A.y = -2; A.vy = 0; A.dx = dx; A.dz = dz; A.sp = sp * rr(0.95, 1.05);
      A.phase = 1; A.timer = 0.6 + used * 0.28 + Math.random() * 0.15; A.jumps = jumps;
      A.pitch = 0; A.roll = 0; A.pitchX = 0; A.rollX = 0;
      setInst(M.ceta, showStart + k, Math.random() * TAU, orca ? 4.5 : 6.5, A.kind);
      used++;
    }
    if (!used) return false;
    M.ceta.geometry.attributes.aInst.needsUpdate = true;
    TT.emit && TT.emit('dolphinShow', { position: new THREE.Vector3(px, 0, pz), kind: orca ? 'orca' : 'dolphin' });
    return true;
  }
  function launch(A) {
    const orca = A.kind === 1;
    const r = Math.random();
    A.pitchX = 0; A.rollX = 0; A.big = orca ? 1.0 : 0.6;
    let vy;
    if (orca) {
      if (r < 0.5) { vy = rr(7.5, 9); }
      else { vy = rr(9.5, 10.5); A.rollX = (Math.random() < 0.5 ? -1 : 1) * Math.PI * 0.55; A.big = 1.4; A.sp *= 0.4; }
    } else if (r < 0.3) { vy = rr(6, 7.5); }
    else if (r < 0.55) { vy = rr(7, 8.2); A.rollX = (Math.random() < 0.5 ? -1 : 1) * TAU * (Math.random() < 0.5 ? 1 : 2); }
    else if (r < 0.8) { vy = rr(8.3, 9.2); A.pitchX = -TAU; }
    else { vy = rr(8.3, 9.2); A.pitchX = TAU; }
    A.vy = vy; A.airT = 0; A.airDur = (2 * vy) / G; A.phase = 2; A.y = 0;
    splashAt(A.x, 0, A.z, orca ? 0.6 : 0.4);
  }
  function updateActors(dt) {
    const arr = M.ceta.instanceMatrix.array;
    for (let k = 0; k < SHOW_SLOTS; k++) {
      const A = actors[k];
      const o = (showStart + k) * 16;
      if (!A.on) { zeroM(arr, o); continue; }
      const yaw = Math.atan2(-A.dx, -A.dz);
      if (A.phase === 2) {
        A.x += A.dx * A.sp * dt; A.z += A.dz * A.sp * dt;
        A.vy -= G * dt; A.y += A.vy * dt; A.airT += dt;
        const pr = smooth(0.08, 0.92, A.airT / A.airDur);
        A.pitch = Math.atan2(A.vy, A.sp) + A.pitchX * pr;
        A.roll = A.rollX * pr;
        if (A.y < 0 && A.vy < 0) {
          splashAt(A.x, 0, A.z, A.big);
          A.jumps--;
          A.phase = A.jumps > 0 ? 1 : 3;
          A.timer = A.phase === 1 ? rr(0.45, 0.75) : 2.2;
          if (A.rollX && Math.abs(A.rollX) < 2) A.roll = 0;
          if (A.kind === 1 && A.sp < 4) A.sp /= 0.4;
          A.vy = -3;
        }
      } else {
        A.x += A.dx * A.sp * dt; A.z += A.dz * A.sp * dt;
        A.timer -= dt;
        const target = A.phase === 3 ? -4.5 : A.timer < 0.3 ? -0.4 : -1.6;
        const ny = A.y + (target - A.y) * (1 - Math.exp(-6 * dt));
        const vy = (ny - A.y) / Math.max(dt, 1e-4);
        A.y = ny;
        A.pitch = clamp(Math.atan2(vy, A.sp), -0.7, 0.7);
        A.roll *= Math.exp(-5 * dt);
        if (A.phase === 1 && A.timer <= 0) launch(A);
        else if (A.phase === 3 && A.timer <= 0) { A.on = false; zeroM(arr, o); continue; }
      }
      writeM(arr, o, A.x, A.y, A.z, yaw, A.pitch, A.roll, A.kind === 1 ? 1.15 : 1.3);
    }
  }

  // --- poissons volants ---
  const FLY_N = 12;
  const fly = { on: false, t: 0, x: new Float32Array(FLY_N), y: new Float32Array(FLY_N), z: new Float32Array(FLY_N), vx: new Float32Array(FLY_N), vy: new Float32Array(FLY_N), vz: new Float32Array(FLY_N), delay: new Float32Array(FLY_N), glide: new Float32Array(FLY_N), st: new Uint8Array(FLY_N) };
  // joueur dans un tube, ou qui va y entrer (entonnoir) pendant le spectacle : pas de dauphins ni de poissons volants
  function tubeAhead(T) {
    for (let i = 0; i < T.tubes.length; i++) if (PL.s > T.tubes[i].s0 - 150 && PL.s < T.tubes[i].s1 + 4) return true;
    return false;
  }
  function startFly() {
    if (RIVER) return false;
    let px, pz, tx, tz;
    if (courseOK()) {
      const sB = PL.s + Math.max(PL.speed, 8) * 1.0 + 24;
      if (Number.isFinite(TT.Course.length) && sB > TT.Course.length - 20) return false;
      TT.Course.pointAt(sB, _tp); TT.Course.tangentAt(sB, _tt);
      px = _tp.x; pz = _tp.z; tx = _tt.x; tz = _tt.z;
    } else if (PL.ok && PL.speed > 1) {
      tx = PL.vx / PL.speed; tz = PL.vz / PL.speed; px = PL.x + tx * 50; pz = PL.z + tz * 50;
    } else return false;
    const side = Math.random() < 0.5 ? -1 : 1, lat = rr(9, 15) * side;
    const nx = -tz, nz = tx; // + = droite
    const bx = px + nx * lat, bz = pz + nz * lat;
    const n = 8 + Math.floor(Math.random() * 5);
    for (let i = 0; i < FLY_N; i++) {
      if (i >= n) { fly.st[i] = 0; continue; }
      const a = rr(-6, 6), b = rr(-3, 3);
      fly.x[i] = bx + tx * a + nx * b; fly.z[i] = bz + tz * a + nz * b; fly.y[i] = -0.4;
      const v = rr(14, 18), w = rr(-1.2, 1.2);
      fly.vx[i] = tx * v + nx * w; fly.vz[i] = tz * v + nz * w; fly.vy[i] = rr(3.2, 4.6);
      fly.delay[i] = i * 0.11 + Math.random() * 0.3; fly.glide[i] = rr(1.3, 2.2); fly.st[i] = 1;
    }
    fly.on = true; fly.t = 0;
    return true;
  }
  function updateFly(dt) {
    const m = M.fly;
    if (!fly.on) { m.visible = false; return; }
    m.visible = true;
    fly.t += dt;
    const arr = m.instanceMatrix.array;
    let alive = 0;
    for (let i = 0; i < FLY_N; i++) {
      const o = i * 16;
      if (fly.st[i] === 0 || fly.t < fly.delay[i]) { zeroM(arr, o); if (fly.st[i]) alive++; continue; }
      alive++;
      const age = fly.t - fly.delay[i];
      if (fly.st[i] === 1) { fly.st[i] = 2; if (i % 3 === 0) splashAt(fly.x[i], 0, fly.z[i], 0.2); }
      const g = age < fly.glide[i] ? (fly.y[i] < 0.6 && fly.vy[i] < 0 ? -3 : 2.2) : G;
      fly.vy[i] -= g * dt;
      fly.x[i] += fly.vx[i] * dt; fly.y[i] += fly.vy[i] * dt; fly.z[i] += fly.vz[i] * dt;
      if (age > 0.3 && fly.y[i] < -0.3) {
        if (i % 3 === 1) splashAt(fly.x[i], 0, fly.z[i], 0.2);
        fly.st[i] = 0; zeroM(arr, o); alive--; continue;
      }
      const vh = Math.hypot(fly.vx[i], fly.vz[i]);
      writeM(arr, o, fly.x[i], fly.y[i], fly.z[i], Math.atan2(-fly.vx[i], -fly.vz[i]), Math.atan2(fly.vy[i], vh) * 0.6, 0.15 * Math.sin(age * 5 + i), 2.0);
    }
    m.instanceMatrix.needsUpdate = true;
    if (!alive) { fly.on = false; m.visible = false; }
  }

  // --- gouttes 3D (jet de la baleine, pluie autour du joueur) ---
  const DROP_N = 280;
  const drops = { n: 0, x: new Float32Array(DROP_N), y: new Float32Array(DROP_N), z: new Float32Array(DROP_N), vx: new Float32Array(DROP_N), vy: new Float32Array(DROP_N), vz: new Float32Array(DROP_N), s: new Float32Array(DROP_N), life: new Float32Array(DROP_N) };
  function addDrop(x, y, z, vx, vy, vz, s) {
    if (drops.n >= DROP_N || !(y < 9)) return;
    const i = drops.n++;
    drops.x[i] = x; drops.y[i] = y; drops.z[i] = z;
    drops.vx[i] = vx; drops.vy[i] = vy; drops.vz[i] = vz;
    drops.s[i] = s > 0.1 ? 0.1 : (s > 0.02 ? s : 0.02);
    drops.life[i] = 0;
  }
  // Y local = vitesse. side = rayon, along = longueur. Pas d'allocation.
  function writeDrop(a, o, x, y, z, dx, dy, dz, side, along) {
    let rx = 0, ry = 1, rz = 0;
    if (dy > 0.85 || dy < -0.85) { rx = 1; ry = 0; }
    let xx = ry * dz - rz * dy, xy = rz * dx - rx * dz, xz = rx * dy - ry * dx;
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx = (xx / xl) * side; xy = (xy / xl) * side; xz = (xz / xl) * side;
    a[o] = xx; a[o + 1] = xy; a[o + 2] = xz; a[o + 3] = 0;
    a[o + 4] = dx * along; a[o + 5] = dy * along; a[o + 6] = dz * along; a[o + 7] = 0;
    a[o + 8] = dy * xz - dz * xy; a[o + 9] = dz * xx - dx * xz; a[o + 10] = dx * xy - dy * xx; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
  }
  function updateDrops(dt) {
    const m = M.drops;
    if (!drops.n) { m.visible = false; return; }
    m.visible = true;
    const arr = m.instanceMatrix.array;
    let w = 0;
    for (let i = 0; i < drops.n; i++) {
      drops.vy[i] -= G * dt;
      const k = Math.exp(-0.4 * dt);
      drops.vx[i] *= k; drops.vz[i] *= k;
      drops.x[i] += drops.vx[i] * dt; drops.y[i] += drops.vy[i] * dt; drops.z[i] += drops.vz[i] * dt;
      drops.life[i] += dt;
      if ((drops.y[i] < 0.02 && drops.vy[i] < 0) || drops.life[i] > 1.7) continue;
      if (w !== i) {
        drops.x[w] = drops.x[i]; drops.y[w] = drops.y[i]; drops.z[w] = drops.z[i];
        drops.vx[w] = drops.vx[i]; drops.vy[w] = drops.vy[i]; drops.vz[w] = drops.vz[i]; drops.s[w] = drops.s[i]; drops.life[w] = drops.life[i];
      }
      let vx = drops.vx[w], vy = drops.vy[w], vz = drops.vz[w];
      const sp = Math.hypot(vx, vy, vz);
      let dx, dy, dz;
      if (sp < 0.6) { dx = 0; dy = -1; dz = 0; }
      else { dx = vx / sp; dy = vy / sp; dz = vz / sp; }
      const rad = drops.s[w] * Math.min(1, drops.life[w] * 8);
      const along = rad * (1.15 + Math.min(0.9, sp * 0.08));
      writeDrop(arr, w * 16, drops.x[w], drops.y[w], drops.z[w], dx, dy, dz, rad * 0.85, along);
      w++;
    }
    drops.n = w;
    m.count = Math.max(1, w);
    if (!w) zeroM(arr, 0);
    m.instanceMatrix.needsUpdate = true;
  }

  // --- baleine ---
  const whale = { y: -1.2, len: 0, placed: false, ref: null, x: 0, z: 0, yaw: 0, armed: true, spoutT: -1, liftT: -1, nextLift: 8, bx: 0, by: 0, bz: 0, tx: 0, tz: 0, splashed: false, rainAcc: 0, emitAcc: 0, levelKey: null };
  function placeWhale(force) {
    const C = TT.Course;
    const m = M.whale;
    if (!courseOK()) { m.visible = false; whale.placed = false; return; }
    const spots = C.whaleSpots;
    const key = (Array.isArray(spots) ? spots : null);
    if (!force && whale.placed && whale.ref === key && whale.len === C.length) return;
    whale.ref = key; whale.len = C.length;
    let x = NaN, z = NaN, s = NaN, lat = NaN, tx = NaN, tz = NaN;
    const sp = Array.isArray(spots) && spots.length ? spots[0] : null;
    if (typeof sp === 'number') s = sp;
    else if (sp) {
      const P = sp.position || sp;
      if (Number.isFinite(P.x) && Number.isFinite(P.z)) { x = P.x; z = P.z; }
      if (Number.isFinite(sp.s)) s = sp.s;
      if (Number.isFinite(sp.lateral)) lat = sp.lateral;
      else if (Number.isFinite(sp.lat)) lat = sp.lat;
      if (sp.tangent && Number.isFinite(sp.tangent.x) && Number.isFinite(sp.tangent.z)) { tx = sp.tangent.x; tz = sp.tangent.z; }
    }
    if (!Number.isFinite(x) && !Number.isFinite(s)) {
      // ligne droite la plus calme entre 20 % et 80 % du parcours
      let best = Infinity;
      for (let q = C.length * 0.2; q < C.length * 0.8; q += 10) {
        C.tangentAt(q - 25, _tp); C.tangentAt(q + 25, _tt);
        const bend = 1 - (_tp.x * _tt.x + _tp.z * _tt.z);
        if (bend < best) { best = bend; s = q; }
      }
    }
    if (!Number.isFinite(tx) && Number.isFinite(s)) { C.tangentAt(s, _tt); tx = _tt.x; tz = _tt.z; }
    if (!Number.isFinite(tx)) { tx = 0; tz = -1; }
    if (!Number.isFinite(x)) {
      C.pointAt(s, _tp);
      if (!Number.isFinite(lat)) {
        // côté le plus dégagé des îles
        let bestLat = 36, bestClear = -Infinity;
        for (const L of [36, -36]) {
          const qx = _tp.x - tz * L, qz = _tp.z + tx * L;
          let clear = 1e9;
          for (let i = 0; i < islN; i++) clear = Math.min(clear, Math.hypot(qx - ISL[i * 3], qz - ISL[i * 3 + 1]) - ISL[i * 3 + 2]);
          if (clear > bestClear) { bestClear = clear; bestLat = L; }
        }
        lat = bestLat;
      }
      x = _tp.x - tz * lat; z = _tp.z + tx * lat;
    }
    whale.x = x; whale.z = z;
    // tournée vers les pilotes qui arrivent, légèrement vers la piste
    whale.yaw = Math.atan2(tx, tz) + (Number.isFinite(lat) ? -Math.sign(lat) * 0.25 : 0);
    whale.placed = true; whale.armed = true; whale.spoutT = -1;
    m.visible = true;
  }
  function startSpout() {
    if (RIVER) return;
    const cy = Math.cos(whale.yaw), sy = Math.sin(whale.yaw);
    // évent : local (0, 1.55, −2.6) → monde
    const lz = -2.6;
    whale.bx = whale.x + lz * sy;
    whale.bz = whale.z + lz * cy;
    whale.by = whale.y + 1.85;
    const T = 1.7;
    whale.tx = PL.ok ? PL.x + PL.vx * T : whale.x;
    whale.tz = PL.ok ? PL.z + PL.vz * T : whale.z;
    whale.spoutT = 0; whale.splashed = false; whale.emitAcc = 0; whale.rainAcc = 0;
    TT.emit && TT.emit('whaleSpout', { position: new THREE.Vector3(whale.bx, whale.by, whale.bz), strength: 1 });
  }
  function updateWhale(dt, t, camera) {
    const m = M.whale;
    if (!whale.placed) { m.visible = false; M.spout.visible = false; return; }
    const dx = whale.x - camX, dz = whale.z - camZ;
    const far = dx * dx + dz * dz > 600 * 600;
    m.visible = !far;
    whale.y = -0.55 + 0.12 * Math.sin(t * 0.4);
    m.position.set(whale.x, whale.y, whale.z);
    m.rotation.set(0.12 + 0.03 * Math.sin(t * 0.3), whale.yaw, 0, 'YXZ');
    // queue qui se lève de temps en temps
    whale.nextLift -= dt;
    if (whale.liftT < 0 && whale.nextLift <= 0 && !far) { whale.liftT = 0; whale.nextLift = rr(9, 16); }
    let lift = 0;
    if (whale.liftT >= 0) {
      whale.liftT += dt;
      const u = whale.liftT / 4.5;
      lift = 2.8 * Math.sin(Math.PI * clamp(u, 0, 1));
      if (u >= 1) {
        whale.liftT = -1;
        const cy = Math.cos(whale.yaw), sy = Math.sin(whale.yaw);
        splashAt(whale.x + 7 * sy, 0, whale.z + 7 * cy, 0.7);
      }
    }
    m.material.uniforms.uLift.value = lift;
    // jet d'eau au passage du joueur
    if (PL.ok) {
      const d = Math.hypot(PL.x - whale.x, PL.z - whale.z);
      // déclenché tant que la baleine est encore devant (dans le champ de la caméra), au plus tard à 45 m
      const ahead = PL.speed > 1 ? ((whale.x - PL.x) * PL.vx + (whale.z - PL.z) * PL.vz) / (PL.speed * Math.max(d, 1)) : 0;
      if (whale.armed && whale.spoutT < 0 && (d < 45 || (d < 72 && ahead > 0.45))) { whale.armed = false; startSpout(); }
      else if (!whale.armed && d > 110) whale.armed = true;
    }
    const sp = M.spout;
    if (whale.spoutT >= 0) {
      const st = (whale.spoutT += dt);
      const h = st < 0.45 ? 10 * smooth(0, 0.45, st) : st < 1.6 ? 10 + 0.6 * Math.sin(st * 9) : 10 * (1 - smooth(1.6, 2.6, st));
      const w = 0.7 + 1.3 * smooth(0, 0.8, st);
      sp.visible = h > 0.05;
      sp.position.set(whale.bx, whale.by, whale.bz);
      sp.scale.set(w, Math.max(h, 0.05), w);
      sp.material.uniforms.uAlpha.value = 0.62 * (1 - smooth(2.0, 2.7, st));
      // Bruine le long du jet (déjà en chute, jamais au-dessus de la colonne).
      if (st < 2.3 && h > 0.5) {
        whale.emitAcc += dt * 32;
        while (whale.emitAcc >= 1) {
          whale.emitAcc -= 1;
          const u = Math.random();
          const y = whale.by + Math.min(h, 8) * (0.12 + 0.7 * u);
          const spread = 0.12 + 0.45 * u;
          const a = Math.random() * TAU;
          addDrop(whale.bx + Math.cos(a) * spread, y, whale.bz + Math.sin(a) * spread,
            Math.cos(a) * rr(0.15, 0.8), rr(-2.4, -0.4) - u * 1.5, Math.sin(a) * rr(0.15, 0.8), rr(0.03, 0.055));
        }
      }
      // Bruine fine sur le joueur, 2,5–4,5 m, déjà en chute rapide.
      if (st > 1.05 && st < 3.2 && PL.ok) {
        whale.rainAcc += dt * 26;
        while (whale.rainAcc >= 1) {
          whale.rainAcc -= 1;
          const a = Math.random() * TAU, r = rr(2.2, 6.5);
          const x = PL.x + Math.cos(a) * r + PL.vx * 0.3, z = PL.z + Math.sin(a) * r + PL.vz * 0.3;
          if ((x - camX) * (x - camX) + (z - camZ) * (z - camZ) < 6.5 * 6.5) continue;
          addDrop(x, rr(2.6, 4.4), z, PL.vx * 0.25 + rr(-0.35, 0.35), rr(-8, -4.5), PL.vz * 0.25 + rr(-0.35, 0.35), rr(0.028, 0.05));
        }
      }
      if (!whale.splashed && st > 2.4) { whale.splashed = true; if (PL.ok) { const a = Math.random() * TAU; splashAt(PL.x + PL.vx * 0.4 + Math.cos(a) * 4, 0, PL.z + PL.vz * 0.4 + Math.sin(a) * 4, 0.7); } }
      if (st > 3.6) { whale.spoutT = -1; sp.visible = false; }
    } else sp.visible = false;
  }

  // ---------------------------------------------------------------------------
  // Rivière : construction paresseuse (au premier niveau rivière), lit en ruban, visibilités
  // ---------------------------------------------------------------------------
  const SEA_ONLY = ['sand', 'rocks', 'corals', 'kelp', 'small', 'reef', 'parrot', 'puffer', 'sardine', 'grouper', 'barracuda', 'tuna', 'mola', 'jelly', 'seahorse', 'manta', 'stingray', 'ceta'];
  const RV = { built: false, meshes: [], sig0: null, sig1: -1, sig2: NaN, chunks: [], bedMat: null, buildMs: 0, force: true, courseBed: false };
  let fishMatRef = null;
  function ensureRiver() {
    if (RV.built || !root) return;
    RV.built = true;
    const geos = { trout: buildTrout, koi: buildKoi, perch: buildPerch, catfish: buildCatfish, pike: buildPike, piranha: buildPiranha, minnow: buildMinnow, croc: buildCroc };
    const caps = {};
    const capOf = (d) => (d.kind === 'school' ? d.schools * d.per : d.n);
    for (const d of RIVER_DEFS) caps[d.mesh] = (caps[d.mesh] || 0) + capOf(d);
    const crocMat = material({ rim: 0.85, caust: 0.4, spec: 0.6 });
    for (const name in geos) {
      const m = instMesh(geos[name](), name === 'croc' ? crocMat : fishMatRef, caps[name], 'river.' + name);
      M['r_' + name] = m;
      RV.meshes.push(m);
    }
    const offs = {};
    for (const d of RIVER_DEFS) {
      const start = offs[d.mesh] || 0;
      const P = makePop(d, M['r_' + d.mesh], start, rpops);
      offs[d.mesh] = start + P.cap;
    }
    const MINNOW_TINTS = [0xffffff, 0xf0fff0, 0xfff4d8, 0xffe0a0, 0xe8f4ff];
    for (const P of rpops) {
      for (let i = 0; i < P.cap; i++) {
        if (P.def.id === 'minnow') _c.setHex(MINNOW_TINTS[((i / P.def.per) | 0) % MINNOW_TINTS.length]);
        else { const b = rr(0.9, 1.1); _c.setRGB(b, b, b); }
        P.mesh.setColorAt(P.start + i, _c);
      }
      if (P.mesh.instanceColor) P.mesh.instanceColor.needsUpdate = true;
      P.mesh.geometry.attributes.aInst.needsUpdate = true;
    }
    const rdeco = material({ uwParams: RIVERBED_PARAMS, rim: 0.55, spec: 0, caust: 0.6 });
    M.rPebbles = instMesh(buildPebbles(), rdeco, 16 * 16, 'river.pebbles');
    M.rWeeds = instMesh(buildWeeds(), rdeco, 12 * 12, 'river.weeds');
    M.rWood = instMesh(buildWood(), rdeco, 9 * 9, 'river.wood');
    M.rLily = instMesh(buildLily(), material({ rim: 0.45, spec: 0.4, caust: 0, emis: 0.05 }), 12 * 12, 'river.lily');
    RV.meshes.push(M.rPebbles, M.rWeeds, M.rWood, M.rLily);
    makeLattice(M.rPebbles, 16, 4.2, placePebble, rlattices);
    makeLattice(M.rWeeds, 12, 5, placeWeed, rlattices);
    makeLattice(M.rWood, 9, 11, placeWood, rlattices);
    makeLattice(M.rLily, 12, 6.5, placeLily, rlattices);
    const u = Object.assign({
      uTime: U.time, uSunDir: U.sunDir, uLightCol: U.light,
      uSand: { value: new THREE.Color(0xe6cc96) }, uSilt: { value: new THREE.Color(0xa4a46a) },
    }, UW.uniforms, { ttUwParams: RIVERBED_PARAMS });
    RV.bedMat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: bedVS(UW), fragmentShader: bedFS(UW), fog: false, lights: false });
    RV.bedMat.userData.noUnderwater = true;
  }

  function disposeBed() {
    for (const m of RV.chunks) {
      if (m.parent) m.parent.remove(m);
      m.geometry.dispose();
      for (let k = meshes.length - 1; k >= 0; k--) if (meshes[k].mesh === m) meshes.splice(k, 1);
    }
    RV.chunks.length = 0;
  }
  // Ruban le long du tracé : lignes tous les 3 m, 26 colonnes sur [−(hw + 6), hw + 6], y = riverBedY (≤ surface − 0,3).
  function buildBed() {
    disposeBed();
    const C = TT.Course;
    if (!courseOK()) return;
    const t0 = performance.now();
    const STEP = 3, COLS = 26, CH = 100;
    const s0 = -60, s1 = C.length + 150;
    const rows = Math.ceil((s1 - s0) / STEP) + 1;
    const W = TT.Water;
    const P = new Float32Array(rows * (COLS + 1) * 3);
    for (let j = 0; j < rows; j++) {
      const sj = s0 + j * STEP;
      C.pointAt(sj, _tp); C.tangentAt(sj, _tt);
      const tl = Math.hypot(_tt.x, _tt.z) || 1, tx = _tt.x / tl, tz = _tt.z / tl;
      let hw = NaN;
      if (typeof C.halfWidthAt === 'function') { try { hw = C.halfWidthAt(sj); } catch (e) { hw = NaN; } }
      if (!Number.isFinite(hw)) hw = Number.isFinite(C.halfWidth) ? C.halfWidth : 45;
      const ext = hw + 6;
      for (let c = 0; c <= COLS; c++) {
        const lat = -ext + (2 * ext * c) / COLS;
        const x = _tp.x - tz * lat, z = _tp.z + tx * lat;
        let base = 0;
        if (W && typeof W.baseLevel === 'function') { const b = W.baseLevel(x, z); if (Number.isFinite(b)) base = b; }
        let y = null;
        if (typeof C.riverBedY === 'function') { try { y = C.riverBedY(x, z); } catch (e) { y = null; } }
        if (!Number.isFinite(y)) y = Math.abs(lat) > hw ? base - 0.3 : base - 3.5;
        if (y > base - 0.3) y = base - 0.3;
        const o = (j * (COLS + 1) + c) * 3;
        P[o] = x; P[o + 1] = y; P[o + 2] = z;
      }
    }
    for (let j0 = 0; j0 < rows - 1; j0 += CH) {
      const j1 = Math.min(rows - 1, j0 + CH);
      const nr = j1 - j0 + 1;
      const pos = P.slice(j0 * (COLS + 1) * 3, (j1 + 1) * (COLS + 1) * 3);
      const idx = [];
      for (let j = 0; j < nr - 1; j++) for (let c = 0; c < COLS; c++) {
        const a = j * (COLS + 1) + c, b = a + 1, d = a + COLS + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, RV.bedMat);
      m.name = 'SeaLife.river.bed';
      m.matrixAutoUpdate = false;
      m.userData.noUnderwater = true;
      m.visible = RIVER;
      root.add(m);
      meshes.push({ mesh: m, tris: idx.length / 3 });
      RV.chunks.push(m);
    }
    RV.buildMs = performance.now() - t0;
  }
  // (re)construit le lit si le tracé a changé (nouveau niveau, ou course.js reconstruit)
  function checkBed() {
    const C = TT.Course;
    const s0 = C ? C.centerline : null, s1 = C ? C.length : -1, s2 = C && typeof C.riverBedY === 'function' ? 1 : 0;
    if (s0 === RV.sig0 && s1 === RV.sig1 && s2 === RV.sig2) return false;
    RV.sig0 = s0; RV.sig1 = s1; RV.sig2 = s2;
    // course.js fournit déjà un lit (mesh 'riverBed') : on ne double pas ; sinon ruban de repli
    const sc = root && root.parent;
    let ext = null;
    if (sc && s2) sc.traverse((o) => { if (!ext && o.name === 'riverBed' && o.isMesh) ext = o; });
    RV.courseBed = !!ext;
    if (ext) disposeBed();
    else buildBed();
    return true;
  }
  const BED_ONLY = ['sand', 'rocks', 'corals', 'kelp', 'small', 'seahorse'];
  function applyRiverVis() {
    const sea = !RIVER;
    for (const k of SEA_ONLY) if (M[k]) M[k].visible = sea;
    if (DEEP) for (const k of BED_ONLY) if (M[k]) M[k].visible = false;
    if (RIVER) {
      if (M.whale) M.whale.visible = false;
      if (M.spout) M.spout.visible = false;
      if (M.drops) M.drops.visible = false;
      if (M.fly) M.fly.visible = false;
    }
    for (const m of RV.meshes) m.visible = RIVER;
    for (const m of RV.chunks) m.visible = RIVER;
    U.relSurf.value = RIVER ? 1 : 0;
  }

  // ---------------------------------------------------------------------------
  // Niveaux
  // ---------------------------------------------------------------------------
  let levelId = 1;
  let lastTime = 0;
  let skyName = 'day';
  function applyLevelCounts() {
    for (const P of pops) {
      const d = P.def;
      if (P.school) continue;
      P.n = Math.min(P.cap, levelId === 3 && d.n3 ? d.n3 : d.n);
    }
  }
  function applyLevelLight() {
    if (skyName === 'storm') lightTarget.set(0.72, 0.78, 0.88);
    else if (skyName === 'sunset') lightTarget.set(1.1, 0.86, 0.74);
    else if (skyName === 'afternoon') lightTarget.set(1.03, 0.98, 0.9);
    else if (skyName === 'jungle') lightTarget.set(1.0, 1.0, 0.94);
    else lightTarget.set(1, 1, 1);
    U.light.value.copy(lightTarget);
  }

  // ---------------------------------------------------------------------------
  // Init
  // ---------------------------------------------------------------------------
  function init(scene) {
    if (ready) {
      if (scene && root.parent !== scene) scene.add(root);
      return root;
    }
    const W = TT.Water;
    let uw = null;
    try { uw = W && W.underwaterGLSL; } catch (e) { uw = null; }
    if (uw && uw.vertexPars && uw.fragmentPars && uw.uniforms) {
      UW = { uniforms: uw.uniforms, vertexPars: uw.vertexPars, fragmentPars: uw.fragmentPars, fragmentMain: uw.fragmentMain || FALLBACK_UW.fragmentMain, native: true };
    } else {
      const col = W && W.underwaterColor && W.underwaterColor.isColor ? W.underwaterColor : new THREE.Color((TT.PALETTE && TT.PALETTE.seaDeep) || 0x0b6f9c);
      UW = Object.assign({ uniforms: { ttUwColor: { value: col }, ttUwParams: { value: new THREE.Vector4(0.3, 0.005, 0.06, 0.9) } }, native: false }, FALLBACK_UW);
    }
    VS = faunaVS(UW);
    FS = faunaFS(UW);

    root = new THREE.Group();
    root.name = 'TT.SeaLife';
    root.userData.noUnderwater = true;
    root.matrixAutoUpdate = false;
    if (scene) scene.add(root);

    // --- sable ---
    {
      const N = 64, R = 360;
      const pos = [], idx = [];
      const map = (s) => R * (0.22 * s + 0.78 * s * s * s);
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) pos.push(map(-1 + (2 * i) / N), 0, map(-1 + (2 * j) / N));
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const islArr = [];
      for (let i = 0; i < MAX_ISL; i++) islArr.push(new THREE.Vector4());
      const u = Object.assign({
        uTime: U.time, uSunDir: U.sunDir, uLightCol: U.light,
        uSand: { value: new THREE.Color((TT.PALETTE && TT.PALETTE.sand) || 0xffe2a8) },
        uOrigin: { value: new THREE.Vector3() }, uIsl: { value: islArr }, uIslN: { value: 0 },
      }, UW.uniforms, { ttUwParams: SEABED_PARAMS });
      sandMat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: sandVS(UW), fragmentShader: sandFS(UW), fog: false, lights: false });
      sandMat.userData.noUnderwater = true;
      const sand = new THREE.Mesh(g, sandMat);
      sand.name = 'SeaLife.sand';
      sand.frustumCulled = false;
      sand.userData.noUnderwater = true;
      root.add(sand);
      meshes.push({ mesh: sand, tris: idx.length / 3 });
      M.sand = sand;
    }

    // --- décor ---
    const deco = material({ seabed: true, rim: 0.55, spec: 0, caust: 0.6 });
    M.rocks = instMesh(buildRocks(), deco, 12 * 12, 'rocks');
    M.corals = instMesh(buildCorals(), deco, 14 * 14, 'corals');
    M.kelp = instMesh(buildKelp(), deco, 10 * 10, 'kelp');
    M.small = instMesh(buildSmall(), deco, 16 * 16, 'small');
    makeLattice(M.rocks, 12, 9, placeRock);
    makeLattice(M.corals, 14, 3.6, placeCoral);
    makeLattice(M.kelp, 10, 5.5, placeKelp);
    makeLattice(M.small, 16, 3, placeSmall);

    // --- faune ---
    const fishMat = material({});
    fishMatRef = fishMat;
    const capOf = (d) => (d.kind === 'school' || d.kind === 'pod' ? d.schools * d.per : Math.max(d.n, d.n3 || 0));
    const geos = {
      reef: buildReef, parrot: buildParrot, puffer: buildPuffer, sardine: buildSardine, grouper: buildGrouper,
      barracuda: buildBarracuda, tuna: buildTuna, mola: buildMola, jelly: buildJelly, seahorse: buildSeahorse,
      turtle: buildTurtle, manta: buildManta, stingray: buildStingray, ceta: buildCetaceans,
    };
    const caps = {};
    for (const d of DEFS) caps[d.mesh] = (caps[d.mesh] || 0) + capOf(d);
    caps.ceta += SHOW_SLOTS;
    const jellyMat = material({ transparent: true, alpha: 0.72, emis: 0.35, pulse: 1, rim: 0.35, spec: 0.5, side: THREE.FrontSide });
    for (const name in geos) {
      const m = instMesh(geos[name](), name === 'jelly' ? jellyMat : fishMat, caps[name], name);
      if (name === 'jelly') m.renderOrder = -60; // avant l'eau (−50)
      M[name] = m;
    }
    const offs = {};
    for (const d of DEFS) {
      const start = offs[d.mesh] || 0;
      const P = makePop(d, M[d.mesh], start);
      offs[d.mesh] = start + P.cap;
    }
    showStart = offs.ceta;
    for (let k = 0; k < SHOW_SLOTS; k++) setInst(M.ceta, showStart + k, 0, 6.5, 0);
    for (const name in geos) M[name].geometry.attributes.aInst.needsUpdate = true;
    // couleurs individuelles (légère variation, méduses multicolores)
    const JELLY_TINTS = [0xff8fd8, 0xc89cff, 0x8fdcff, 0xffb070, 0xff9fb0, 0xa0ffd8];
    for (const P of pops) {
      for (let i = 0; i < P.cap; i++) {
        if (P.def.kind === 'jelly') _c.setHex(JELLY_TINTS[i % JELLY_TINTS.length]);
        else { const b = rr(0.92, 1.08); _c.setRGB(b, b, b); }
        P.mesh.setColorAt(P.start + i, _c);
      }
      if (P.mesh.instanceColor) P.mesh.instanceColor.needsUpdate = true;
    }

    // --- spectacles ---
    M.whale = plainMesh(buildWhale(), material({ omega: 0.8, rim: 0.7 }), 'whale');
    M.whale.geometry.boundingSphere.radius += 4;
    const spoutMat = material({ transparent: true, alpha: 0.6, emis: 0.55, rim: 0, spec: 0, caust: 0, omega: 9, side: THREE.FrontSide });
    M.spout = plainMesh(buildSpout(), spoutMat, 'spout');
    M.spout.renderOrder = 5;
    M.spout.frustumCulled = false;
    M.drops = instMesh(buildDrop(), material({ near: true, transparent: true, alpha: 0.72, emis: 0.25, rim: 0.15, spec: 1.1, caust: 0 }), DROP_N, 'drops');
    M.drops.renderOrder = 5;
    M.drops.visible = false;
    M.fly = instMesh(buildFlyingFish(), fishMat, FLY_N, 'flyingFish');
    for (let i = 0; i < FLY_N; i++) setInst(M.fly, i, Math.random() * TAU, 28, -1);
    M.fly.visible = false;

    // Tortues géantes : teinte sous-marine allégée pour rester lisibles à travers l'eau (le mesh d'eau fait le reste).
    M.giant = instMesh(buildGiantTurtle(), material({ rim: 0.95, emis: 0.28, caust: 0.36, spec: 0.7, uwParams: GT_UW }), GT_N, 'giant');
    for (let i = 0; i < GT_N; i++) {
      setInst(M.giant, i, gt[i].ph, gt[i].om, -1);
      M.giant.setColorAt(i, _c.setHex(gt[i].tint));
    }
    M.giant.geometry.attributes.aInst.setUsage(THREE.DynamicDrawUsage);
    M.giant.geometry.attributes.aInst.needsUpdate = true;
    if (M.giant.instanceColor) M.giant.instanceColor.needsUpdate = true;

    const L = TT.Course && TT.Course.level;
    if (L) setLevel(L);
    else applyLevelCounts();
    ready = true;
    return root;
  }

  function setLevel(level) {
    if (level == null) return;
    if (typeof level === 'number') {
      const Ls = TT.Levels;
      level = Array.isArray(Ls) && Ls[level] ? Ls[level] : { id: level + 1 };
    }
    levelId = Number.isFinite(level.id) ? level.id : 1;
    skyName = typeof level.sky === 'string' ? level.sky : levelId === 4 ? 'storm' : levelId === 5 ? 'sunset' : 'day';
    const wasRiver = RIVER;
    RIVER = !!level.river;
    DEEP = !!level.deep;
    canalHide = false;
    if (M.turtle) M.turtle.visible = true;
    if (RIVER) ensureRiver();
    if (RIVER !== wasRiver || RIVER) {
      // repart d'une répartition propre autour de la caméra (pas d'état résiduel d'un mode à l'autre)
      for (const P of pops) P.inited = false;
      for (const P of rpops) P.inited = false;
      rvHint = -1;
      RV.force = true;
      for (const L of lattices) L.ccx = 1e9;
    }
    applyRiverVis();
    applyLevelCounts();
    applyLevelLight();
    whale.placed = false;
    nextShow = lastTime + rr(10, 16);
    nextFly = lastTime + rr(20, 30);
    for (const A of actors) A.on = false;
    fly.on = false;
    drops.n = 0;
    gtReset(lastTime);
  }

  // ---------------------------------------------------------------------------
  // Tortues géantes. Chacune nage dans le monde (cap lent, 0,6–1,2 m/s).
  // Toutes les ~20–40 s, une tortue déjà loin est posée sur un passage
  // (25–40 m devant, 10–25 m de côté) puis n'écoute plus le joueur.
  // Couloir interdit : ±6 m sur les 20 m devant le jet ski → plongée et écart doux (sauf jet ski lent, < GT_SKI_V :
  // elles restent, remontent en surface et on peut monter dessus). Contact jet ski : la tortue s'écarte, rien d'autre.
  // ---------------------------------------------------------------------------
  const GT_N = 3;
  const GT_UW = { value: new THREE.Vector4(0.08, 0.0016, 0, 1.35) };
  const GT_AHEAD0 = [32, 40, 27];
  const GT_LAT0 = [13, 15, 12];
  const GT_CROSS0 = [0, 1, 0];
  const GT_SPD0 = [0.75, 1.05, 0.9];
  const gt = [];
  {
    const scl = [0.9, 1.04, 1.16];
    const tint = [0xffffff, 0xfff3e6, 0xeefff6];
    for (let i = 0; i < GT_N; i++) {
      gt.push({
        phase: 0, x: 0, y: -4, z: 0, yaw: 0, pitch: 0.06, roll: 0,
        spd: GT_SPD0[i], turn: 0, turnGoal: 0, turnT: 4 + i,
        depth: 1.2, depth0: 1.05, breath: 0, breathT: 8 + i * 3, breathU: -1, splash: 0,
        side: i === 1 ? -1 : 1, scl: scl[i], om: 1.5, ph: i * 2.094, tint: tint[i], age: 0,
        ctrl: 0, spd0: GT_SPD0[i], yawRate: 0, // ctrl = 1 : pilotée par le joueur (driveTurtle)
        rollT: 0, pose: false, py: 0, pp: 0, pr: 0, air: false, // pose imposée par le corps physique (driveTurtle avec d.y)
        call: 0, callT: 0, cOx: 0, cOz: 0, cSide: 1, wake: 1, // call : 1 = vient vers le nageur, 2 = attend à côté de lui (callTurtle)
        ss: 0, slat: 0, // abscisse / latéral sur le toboggan pendant l'approche (call)
        up: 0, // 0..1 : remonte à la surface (carapace qui dépasse) près d'un joueur lent
      });
    }
  }
  let gtNext = 1e9, gtSerial = 0, gtRng = 0x6d2b79f5, gtBoot = 0;
  let gtShy = true; // false : les tortues ne fuient plus le couloir devant le joueur (il nage et veut en attraper une)
  let gtPsOk = false, gtPs = 0, gtVs = 0; // ds/dt lissé du joueur le long du toboggan (l'appel nage plus vite que lui)
  let canalHide = false; // faune marine masquée tant qu'on est sur le canal (seule la tortue appelée reste)
  const _gtP = new THREE.Vector3(), _gtT = new THREE.Vector3();
  const _gtLo = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };
  const PLO = { on: false, x: 0, z: 0, vx: 0, vz: 0, y: 0 }; // position joueur imposée (nageur / tortue) au lieu du jet ski
  let gtFx = 0, gtFz = -1, gtRx = 1, gtRz = 0, gtPX = 0, gtPZ = 0;
  let camFx = 0, camFz = -1; // avant horizontal de la caméra (appel de tortue : arrivée hors champ)
  const GT_CALL_WAIT = 45; // s : la tortue appelée reste à côté du nageur
  const GT_CALL_SIDE = 3.4; // m : centre de la tortue à côté du nageur (bord de carapace ≈ 2 m)
  const GT_CALL_FAR = 30; // m : point de départ hors champ quand aucune tortue n'est assez proche
  const GT_SKI_V = 13; // m/s : jet ski plus lent → les tortues proches ne fuient plus, remontent et se laissent monter
  const GT_UP_R = 16; // m : rayon (centre) où une tortue remonte à la surface près du joueur lent
  const GT_UP_TOP = 0.36; // m : haut de carapace au-dessus de l'eau quand elle a fait surface
  let gtSkiCall = false; // appel lancé depuis le jet ski (arrêté) : survit au mode timide tant que le jet ski reste lent
  const _gtBank = { nx: 0, nz: 0, pen: 0 }, _gtPr = { s: 0, lateral: 0, index: 0, tangent: new THREE.Vector3(), onCourse: true };

  function gtRand() {
    gtRng = (gtRng * 1664525 + 1013904223) >>> 0;
    return gtRng / 4294967296;
  }
  function gtYaw(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }
  function gtReset(t0) {
    gtNext = t0 + 1e9;
    gtSerial = 0;
    gtBoot = 0;
    gtRng = 0x6d2b79f5;
    for (let i = 0; i < GT_N; i++) { gt[i].phase = 0; gt[i].ctrl = 0; gt[i].call = 0; }
    gtPsOk = false; gtVs = 0;
    if (M.giant) {
      const arr = M.giant.instanceMatrix.array;
      for (let i = 0; i < GT_N; i++) zeroM(arr, i * 16);
      M.giant.instanceMatrix.needsUpdate = true;
    }
  }
  function gtFrame() {
    // Repère du parcours (tangente), pas le nez du jet ski : un virage ne doit pas
    // faire croire qu'une tortue sur le côté est dans l'axe.
    let got = false;
    if (courseOK()) {
      TT.Course.tangentAt(PL.s, _tt);
      const len = Math.hypot(_tt.x, _tt.z);
      if (len > 0.2) { gtFx = _tt.x / len; gtFz = _tt.z / len; got = true; }
    }
    if (!got && PL.speed > 1.2) { gtFx = PL.vx / PL.speed; gtFz = PL.vz / PL.speed; }
    const flen = Math.hypot(gtFx, gtFz) || 1;
    gtFx /= flen; gtFz /= flen;
    gtRx = -gtFz; gtRz = gtFx;
  }
  function gtPush(x, z) {
    gtPX = x; gtPZ = z;
    for (let k = 0; k < nearIslN; k++) {
      const j = NEAR_ISL[k] * 3;
      const rad = ISL[j + 2] + 4;
      const dx = gtPX - ISL[j], dz = gtPZ - ISL[j + 1];
      const d2 = dx * dx + dz * dz;
      if (d2 < rad * rad && d2 > 0.04) {
        const d = Math.sqrt(d2);
        gtPX = ISL[j] + (dx / d) * rad;
        gtPZ = ISL[j + 1] + (dz / d) * rad;
      }
    }
  }
  // Pose une tortue sur une route qui passe par un point devant le joueur.
  // Le cap est figé à cet instant : ensuite updateGiants ne la ramène plus.
  function gtLaunch(i) {
    const G = gt[i];
    const early = gtSerial < GT_N;
    const ahead = early ? GT_AHEAD0[gtSerial] : 26 + gtRand() * 14;
    const cross = early ? GT_CROSS0[gtSerial] : (gtRand() < 0.45 ? 1 : 0);
    const side = early ? (gtSerial === 1 ? -1 : 1) : ((gtSerial & 1) ? -1 : 1);
    let lat = early ? GT_LAT0[gtSerial] : 11 + gtRand() * 6;
    if (!early && gtRand() < 0.3) lat = 16 + gtRand() * 6;
    if (lat < 10) lat = 10;
    if (lat > 22) lat = 22;
    const spd = early ? GT_SPD0[gtSerial] : 0.6 + gtRand() * 0.6;
    const alongYaw = Math.atan2(-gtFx, -gtFz);
    const ang = cross ? 0.85 + gtRand() * 0.5 : 0.05 + gtRand() * 0.18;
    const yaw = cross ? alongYaw + side * ang : alongYaw - side * ang;
    const eta = ahead / Math.max(PL.speed, 8);
    const back = spd * Math.min(eta, 4);
    const hx = -Math.sin(yaw), hz = -Math.cos(yaw);
    let x = PL.x + gtFx * ahead + gtRx * side * lat - hx * back;
    let z = PL.z + gtFz * ahead + gtRz * side * lat - hz * back;
    gtPush(x, z);
    x = gtPX; z = gtPZ;
    for (let k = 0; k < GT_N; k++) {
      if (k === i || !gt[k].phase) continue;
      const ox = x - gt[k].x, oz = z - gt[k].z;
      const d2 = ox * ox + oz * oz;
      if (d2 < 100 && d2 > 0.01) {
        const d = Math.sqrt(d2);
        x += (ox / d) * (10 - d);
        z += (oz / d) * (10 - d);
      }
    }
    let dx = x - PL.x, dz = z - PL.z;
    let along = dx * gtFx + dz * gtFz;
    let lt = dx * gtRx + dz * gtRz;
    if (along < 25) { x += gtFx * (25 - along); z += gtFz * (25 - along); }
    else if (along > 42) { x -= gtFx * (along - 40); z -= gtFz * (along - 40); }
    dx = x - PL.x; dz = z - PL.z;
    lt = dx * gtRx + dz * gtRz;
    if (Math.abs(lt) < 10) {
      const sgn = lt < 0 ? -1 : (lt > 0 ? 1 : side);
      x += gtRx * sgn * (10 - Math.abs(lt));
      z += gtRz * sgn * (10 - Math.abs(lt));
    }
    G.phase = 1;
    G.x = x; G.z = z; G.y = -2.5;
    G.yaw = yaw;
    G.spd = spd < 0.6 ? 0.6 : spd > 1.2 ? 1.2 : spd;
    G.side = side;
    G.turn = (gtRand() - 0.5) * 0.04;
    G.turnGoal = (gtRand() - 0.5) * 0.22;
    G.turnT = 4 + gtRand() * 4;
    G.depth0 = 0.64 * G.scl - 0.12;
    if (G.depth0 < 0.42) G.depth0 = 0.42;
    G.depth = G.depth0;
    G.breath = 0; G.breathU = -1; G.breathT = 7 + gtRand() * 10; G.splash = 0;
    G.pitch = 0.06; G.roll = 0; G.age = 0;
    G.om = TAU * G.spd / (3.1 * G.scl);
    G.spd0 = G.spd;
    G.ctrl = 0;
    G.call = 0;
    G.up = 0;
    gtSerial++;
  }
  // fréquence des nageoires sans saut de phase (le shader calcule sin(uTime * om + ph))
  function setGtOmega(G, i, inst, ut, om) {
    if (om !== G.om) {
      G.ph += ut * (G.om - om);
      G.ph %= TAU * 64;
      G.om = om;
    }
    inst[i * 4] = G.ph;
    inst[i * 4 + 1] = G.om;
  }
  // tortue pilotée : position / cap / vitesse imposés par driveTurtle, nage juste sous la surface
  // (tête et haut de carapace hors de l'eau), nageoires plus rapides avec la vitesse, écume à l'avant
  function updateDriven(G, i, dt, ut, W, arr, inst, o) {
    const om = TAU * (0.5 + Math.min(G.spd, 12) * 0.28) / (1.6 * G.scl);
    setGtOmega(G, i, inst, ut, om);
    const flap = Math.sin(ut * G.om + G.ph);
    let surf = 0;
    if (W && W.heightAt) {
      const h = W.heightAt(G.x, G.z, undefined, G.y);
      if (Number.isFinite(h)) surf = h;
    }
    let bed = -99;
    if (RIVER) {
      const r = riverSample(G.x, G.z);
      const base = r.ok ? RS.base : 0;
      surf = W && W.heightAt ? surfR(surf, base) : base;
      if (r.ok) bed = RS.bed;
    } else bed = floorY(G.x, G.z);
    G.rollT += (clamp(-G.yawRate * 0.45, -0.3, 0.3) - G.rollT) * (1 - Math.exp(-5 * dt)); // gîte de virage
    if (G.pose) {
      // corps physique (main.js) : hauteur / tangage / roulis imposés (vagues, tremplins, vol), nage par-dessus
      G.y = G.py - flap * 0.025;
      G.pitch = G.pp + 0.07 - Math.min(G.spd, 12) * 0.006 - flap * 0.03;
      G.roll = G.pr + G.rollT;
    } else {
      const top = 0.64 * G.scl;
      // montée (0,85 s, pas encore de corps physique) : sur le toboggan, même assiette que le canal
      // (pente + relevé). Sans yHint, heightAt prendrait une autre spire de l'hélice.
      let slidePitch = null, slideRoll = null;
      const Sld = slideOf();
      if (Sld && Sld.locate(G.x, G.z, G.y, _gtLo) && _gtLo.s < Sld.sExit - 0.5) {
        surf = _gtLo.h;
        const yaw = G.yaw;
        slidePitch = Math.atan(-Math.sin(yaw) * _gtLo.gx - Math.cos(yaw) * _gtLo.gz);
        slideRoll = -Math.atan(Math.cos(yaw) * _gtLo.gx - Math.sin(yaw) * _gtLo.gz);
      }
      let y = surf + 0.16 - top - flap * 0.025;
      if (slidePitch == null && y < bed + 0.35) y = bed + 0.35;
      G.y += (y - G.y) * (1 - Math.exp(-6 * dt));
      G.pitch = (slidePitch == null ? 0.07 - Math.min(G.spd, 12) * 0.006 : slidePitch + 0.04) - flap * 0.03;
      G.roll = (slideRoll == null ? 0 : slideRoll) + G.rollT;
    }
    G.breath = 0; G.breathU = -1;
    G.age += dt;
    G.splash += dt;
    const fast = G.spd > 12 ? G.spd - 12 : 0; // au-delà de 12 m/s : écume plus serrée + gerbes de sillage
    if (!G.air && G.spd > 3 && G.splash > (fast > 0 ? Math.max(0.06, 0.21 - fast * 0.0045) : 0.45 - G.spd * 0.02)) {
      G.splash = 0;
      const hx = -Math.sin(G.yaw), hz = -Math.cos(G.yaw);
      splashAt(G.x + hx * G.scl * 1.9, surf, G.z + hz * G.scl * 1.9, 0.12 + Math.min(G.spd, 12) * 0.015 + Math.min(fast, 40) * 0.006);
      if (fast > 4) {
        G.wake = -G.wake;
        const rx = Math.cos(G.yaw), rz = -Math.sin(G.yaw);
        splashAt(G.x - hx * G.scl * 1.3 + rx * G.wake * G.scl * 1.3, surf, G.z - hz * G.scl * 1.3 + rz * G.wake * G.scl * 1.3, 0.14 + Math.min(fast, 40) * 0.004);
      }
    }
    writeM(arr, o, G.x, G.y, G.z, G.yaw, G.pitch, G.roll, G.scl);
  }
  // ---- API de contrôle des tortues géantes (V3 : le nageur peut monter dessus) ----
  // indice de la tortue libre la plus proche de (x,z) dont le BORD de carapace est à moins de r m, sinon -1
  function giantTurtleNear(pos, r) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < GT_N; i++) {
      const G = gt[i];
      if (!G.phase || G.ctrl) continue;
      const d = Math.hypot(G.x - pos.x, G.z - pos.z) - 1.25 * G.scl;
      if (d < r && d < bd) { bd = d; best = i; }
    }
    return best;
  }
  // { x, y, z, yaw, scl, top (y monde du haut de la carapace), len (demi-longueur), edge (distance au bord depuis pos) }
  function giantTurtleInfo(i, out, pos) {
    const G = gt[i];
    if (!G || !G.phase) return null;
    out = out || {};
    out.x = G.x; out.y = G.y; out.z = G.z; out.yaw = G.yaw; out.pitch = G.pitch; out.roll = G.roll; out.rollT = G.rollT; out.scl = G.scl;
    out.top = G.y + 0.64 * G.scl; out.len = 1.48 * G.scl; out.speed = G.spd; out.ctrl = !!G.ctrl;
    out.edge = pos ? Math.hypot(G.x - pos.x, G.z - pos.z) - 1.25 * G.scl : 0;
    return out;
  }
  function takeTurtle(i) {
    const G = gt[i];
    if (!G || !G.phase || G.ctrl) return false;
    G.ctrl = 1; G.yawRate = 0; G.splash = 0; G.call = 0; G.rollT = G.roll; G.pose = false; G.air = false;
    return true;
  }
  // d = { x, z, yaw, speed, yawRate } (monde, m, rad, m/s, rad/s) ; optionnel (corps physique) : y (origine du modèle),
  // pitch, roll (assiette du corps, hors gîte de virage), air (en vol : pas d'écume)
  function driveTurtle(i, d) {
    const G = gt[i];
    if (!G || !G.ctrl || !d) return false;
    if (Number.isFinite(d.x)) G.x = d.x;
    if (Number.isFinite(d.z)) G.z = d.z;
    if (Number.isFinite(d.yaw)) G.yaw = gtYaw(d.yaw);
    if (Number.isFinite(d.speed)) G.spd = Math.abs(d.speed);
    G.yawRate = Number.isFinite(d.yawRate) ? d.yawRate : 0;
    G.pose = Number.isFinite(d.y);
    if (G.pose) { G.py = d.y; G.pp = Number.isFinite(d.pitch) ? d.pitch : 0; G.pr = Number.isFinite(d.roll) ? d.roll : 0; }
    G.air = !!d.air;
    return true;
  }
  // rend la tortue à sa vie autonome : cap actuel figé, vitesse de croisière d'origine, elle s'éloigne tranquillement
  function releaseTurtle(i) {
    const G = gt[i];
    if (!G || !G.ctrl) return false;
    G.ctrl = 0; G.pose = false; G.air = false;
    if (!(G.spd0 > 0)) G.spd0 = 0.9;
    if (!(G.spd >= G.spd0)) G.spd = G.spd0; // garde son élan : ralentit en douceur (updateGiants)
    G.turn = 0; G.turnGoal = (gtRand() - 0.5) * 0.2; G.turnT = 5 + gtRand() * 4;
    G.breathT = 6 + gtRand() * 8;
    G.splash = 0; G.depth = G.depth0;
    return true;
  }
  function releaseAllTurtles() {
    for (let i = 0; i < GT_N; i++) releaseTurtle(i);
  }
  // point (x,z) valable pour une tortue : dans l'eau (pas dans une île, pas dans/près d'une berge)
  function gtSpotOK(x, z) {
    for (let k = 0; k < nearIslN; k++) {
      const j = NEAR_ISL[k] * 3, rad = ISL[j + 2] + 6;
      const dx = x - ISL[j], dz = z - ISL[j + 1];
      if (dx * dx + dz * dz < rad * rad) return false;
    }
    const C = TT.Course;
    if (RIVER) {
      const r = riverSample(x, z);
      if (!r.ok || Math.abs(r.lat) > r.hw - 5) return false;
    }
    if (C && typeof C.bankContact === 'function' && C.isSlide && C.isSlide()) {
      _tp.set(x, 0, z);
      try { if (C.bankContact(_tp, _gtPr, _gtBank, 3)) return false; } catch (e) { return false; }
    }
    return true;
  }
  // Toboggan du niveau 7 : la surface du canal (hauteur, pente, relevé) vient de slide.locate.
  function slideOf() {
    const C = TT.Course;
    if (tubeInfo()) return inTube() ? C.tubeChannel(PL.s) : null; // dans un tube : le tube est le canal
    if (!C || !C.isSlide || !C.isSlide()) return null;
    const S = C.slideInfo && C.slideInfo();
    return S && S.locate && S.pointAt ? S : null;
  }
  // Tubes sous-marins (niveau 10) : objet TT.Tube, et le joueur est-il dedans ?
  function tubeInfo() {
    const C = TT.Course;
    return C && C.isTube && C.isTube() ? C.tubeInfo() : null;
  }
  const _tubeLo = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
  function inTube() {
    const T = tubeInfo();
    return !!(T && PL.ok && T.locate(PL.x, PL.y, PL.z, _tubeLo));
  }
  // faune de surface qui passerait à l'intérieur d'un tube (près des embouchures) : pas dessinée
  function cullInTube(camera) {
    const T = tubeInfo();
    if (!T || !camera) return;
    for (const P of pops) {
      const arr = P.mesh.instanceMatrix.array;
      for (let i = 0; i < P.cap; i++) {
        const o = (P.start + i) * 16;
        if (arr[o + 15] !== 0 && T.locate(arr[o + 12], arr[o + 13], arr[o + 14], _tubeLo)) zeroM(arr, o);
      }
    }
  }
  function canalNow() {
    const S = slideOf();
    return !!(S && PL.ok && PL.s < S.sExit - 6);
  }
  // ds/dt du joueur le long du tracé. Le courant du nageur n'est pas dans PL.vx : on lit la progression.
  function notePlayerS(dt) {
    if (!gtPsOk) { gtPs = PL.s; gtPsOk = true; gtVs = 0; return; }
    const raw = clamp((PL.s - gtPs) / Math.max(dt, 1e-3), -8, 40);
    gtPs = PL.s;
    gtVs += (raw - gtVs) * (1 - Math.exp(-3 * dt));
  }
  // Approche cinématique sur le canal : intégrée en (s, latéral), posée sur la surface, cap vers l'aval.
  // Repère : tangent (tx, tz) vers l'aval, droite R = (−tz, tx), yaw 0 = face à −Z (writeM, avant local −Z).
  // Contrôle : tangent (0, −1) → yaw = atan2(0, 1) = 0.
  function slideCalled(G, i, dt, ut, arr, inst, o) {
    const S = slideOf();
    if (!S || gtShy) { G.call = 0; G.phase = 0; zeroM(arr, o); return; }
    let s = Number.isFinite(G.ss) ? G.ss : PL.s - 20;
    let lat = Number.isFinite(G.slat) ? G.slat : 0;
    if (!S.locate(PL.x, PL.z, PL.y, _gtLo)) {
      _gtLo.s = PL.s; _gtLo.lat = 0; _gtLo.hw = S.hwAt ? S.hwAt(PL.s) : (S.UW || 14);
    }
    const lim0 = Math.max(2, (_gtLo.hw || 14) - 2.6);
    const side = G.cSide || 1;
    const targetS = _gtLo.s + 2.2;
    const targetLat = clamp(_gtLo.lat + side * 3.1, -lim0, lim0);
    const ds = targetS - s;
    const dlat = targetLat - lat;
    if (G.call === 2 && (Math.abs(ds) > 6 || Math.abs(dlat) > 3.5)) G.call = 1;
    // ~42 m en amont, +4,5 m/s sur le nageur : arrivée vers 10 s (callAt = 1 s déjà écoulée).
    let extra = G.call === 2 ? clamp(ds * 0.5, -2, 2.2) : clamp(ds * 0.35, -3.5, 4.5);
    let vs = gtVs + extra;
    if (vs < -1) vs = -1;
    const vl = clamp(dlat * 1.4, -3.5, 3.5);
    s += vs * dt;
    lat += vl * dt;
    s = clamp(s, S.s0 + 6, S.sExit - 2);
    S.pointAt(s, _gtP);
    S.tangentAt(s, _gtT);
    let hw = S.hwAt ? S.hwAt(s) : (S.UW || 14);
    lat = clamp(lat, -(hw - 2.6), hw - 2.6);
    let x = _gtP.x - _gtT.z * lat, z = _gtP.z + _gtT.x * lat;
    if (!S.locate(x, z, _gtP.y, _gtLo)) {
      x = _gtP.x; z = _gtP.z; lat = 0;
      if (!S.locate(x, z, _gtP.y, _gtLo)) { zeroM(arr, o); return; }
    }
    const lim = Math.max(2, _gtLo.hw - 2.6);
    if (Math.abs(_gtLo.lat) > lim) {
      lat = clamp(_gtLo.lat, -lim, lim);
      const x2 = _gtP.x - _gtT.z * lat, z2 = _gtP.z + _gtT.x * lat;
      if (S.locate(x2, z2, _gtP.y, _gtLo)) { x = x2; z = z2; }
    }
    G.ss = _gtLo.s; G.slat = _gtLo.lat;
    const want = Math.atan2(-_gtLo.tx, -_gtLo.tz);
    const da = gtYaw(want - G.yaw);
    G.yaw = gtYaw(G.yaw + clamp(da * 4, -2.2, 2.2) * dt);
    const gx = _gtLo.gx, gz = _gtLo.gz;
    const inv = 1 / Math.sqrt(gx * gx + gz * gz + 1);
    const sink = 0.16 - 0.64 * G.scl; // origine sous l'eau, haut de carapace à +0,16 le long de la normale
    const yT = _gtLo.h + inv * sink;
    const pitchT = Math.atan(-Math.sin(G.yaw) * gx - Math.cos(G.yaw) * gz);
    const rollT = -Math.atan(Math.cos(G.yaw) * gx - Math.sin(G.yaw) * gz);
    if (G.age < 0.05) { G.y = yT; G.pitch = pitchT; G.roll = rollT; }
    else {
      const k = 1 - Math.exp(-12 * dt);
      G.y += (yT - G.y) * k;
      G.pitch += (pitchT - G.pitch) * k;
      G.roll += (rollT - G.roll) * k;
    }
    G.x = x + (-gx * inv) * sink;
    G.z = z + (-gz * inv) * sink;
    G.spd = Math.max(0, vs);
    const ts = clamp(targetS, S.s0 + 6, S.sExit - 2);
    S.pointAt(ts, _gtP);
    S.tangentAt(ts, _gtT);
    G.cOx = _gtP.x - _gtT.z * targetLat - PL.x;
    G.cOz = _gtP.z + _gtT.x * targetLat - PL.z;
    if (G.call === 1 && Math.abs(ds) < 2.4 && Math.abs(dlat) < 1.5) {
      G.call = 2; G.callT = 0;
      splashAt(G.x, _gtLo.h, G.z, 0.35);
    } else if (G.call === 2) G.callT += dt;
    const om = TAU * (0.5 + Math.min(G.spd, 12) * 0.28) / (1.6 * G.scl);
    setGtOmega(G, i, inst, ut, om);
    G.age += dt;
    writeM(arr, o, G.x, G.y, G.z, G.yaw, G.pitch, G.roll, G.scl);
  }
  // Départ en amont, sur la surface, hors champ (la caméra est derrière le nageur, qui regarde l'aval).
  function slideCallSpawn(G, S) {
    const spawnS = Math.max(S.s0 + 6, Math.min(PL.s - 42, PL.s - 8)); // toboggan ou tube : en amont
    S.pointAt(spawnS, _gtP);
    S.tangentAt(spawnS, _gtT);
    let side = 1;
    if (S.locate(PL.x, PL.z, PL.y, _gtLo)) {
      const roomR = _gtLo.hw - _gtLo.lat, roomL = _gtLo.hw + _gtLo.lat;
      side = Math.abs(_gtLo.lat) < 2 ? (roomR >= roomL ? 1 : -1) : -Math.sign(_gtLo.lat);
    }
    const hw = S.hwAt ? S.hwAt(spawnS) : (S.UW || 14);
    const lat0 = clamp(side * 3.1, -(hw - 2.6), hw - 2.6);
    const x = _gtP.x - _gtT.z * lat0, z = _gtP.z + _gtT.x * lat0;
    G.phase = 1; G.ctrl = 0; G.pose = false; G.air = false;
    G.x = x; G.z = z;
    G.y = _gtP.y;
    if (S.locate(x, z, _gtP.y, _gtLo)) {
      const inv = 1 / Math.sqrt(_gtLo.gx * _gtLo.gx + _gtLo.gz * _gtLo.gz + 1);
      G.y = _gtLo.h + inv * (0.16 - 0.64 * G.scl);
      G.ss = _gtLo.s; G.slat = _gtLo.lat;
    } else { G.ss = spawnS; G.slat = lat0; }
    G.yaw = Math.atan2(-_gtT.x, -_gtT.z);
    G.pitch = 0; G.roll = 0; G.spd = 4; G.age = 0;
    G.cSide = side; G.call = 1; G.callT = 0;
    G.depth = 0.2; G.breath = 0; G.breathU = -1;
  }
  function concealAmbient() {
    canalHide = true;
    // tout sauf la tortue géante : y compris les petites tortues (hors de SEA_ONLY, elles restent visibles en rivière)
    for (const k in M) if (k !== 'giant' && M[k]) M[k].visible = false;
  }
  function revealAmbient() {
    if (!canalHide) return;
    canalHide = false;
    applyRiverVis();
    if (M.turtle) M.turtle.visible = !RIVER;
  }
  // Le nageur attend depuis un moment : une tortue libre vient s'arrêter à côté de lui (à portée de E).
  // Si aucune n'est assez proche, l'une d'elles part d'un point hors champ (derrière la caméra) et nage jusqu'à lui.
  // Sur le toboggan elle part de l'amont et suit la surface du canal (pas de téléport devant la caméra).
  // fromSki : appel depuis le jet ski arrêté (s'arrête un peu plus loin sur le côté, annulé s'il repart vite).
  // Renvoie l'indice de la tortue appelée, ou −1.
  function callTurtle(fromSki) {
    if (!PL.ok) return -1;
    gtSkiCall = !!fromSki;
    let best = -1, bd = Infinity;
    for (let i = 0; i < GT_N; i++) {
      const G = gt[i];
      if (G.ctrl) continue;
      if (G.call) return i; // déjà en route
      const d = G.phase ? Math.hypot(G.x - PL.x, G.z - PL.z) : Infinity;
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) for (let i = 0; i < GT_N; i++) if (!gt[i].ctrl) { best = i; break; }
    if (best < 0) return -1;
    const G = gt[best];
    const Sld = slideOf();
    if (Sld && PL.s < Sld.sExit - 6) { slideCallSpawn(G, Sld); return best; }
    if (bd > 42 || !G.phase) {
      // départ hors champ : derrière la caméra (± un peu), sinon sur le tracé derrière le joueur
      const base = Math.atan2(-camFx, -camFz);
      let ok = false, x = 0, z = 0;
      for (let k = 0; k < 7 && !ok; k++) {
        const a = base + (k === 0 ? 0 : ((k + 1) >> 1) * 0.45 * (k & 1 ? 1 : -1));
        x = PL.x + Math.sin(a) * GT_CALL_FAR;
        z = PL.z + Math.cos(a) * GT_CALL_FAR;
        const vx = x - camX, vz = z - camZ, vl = Math.hypot(vx, vz) || 1;
        ok = (vx * camFx + vz * camFz) / vl < 0.3 && gtSpotOK(x, z);
      }
      if (!ok && courseOK()) {
        TT.Course.pointAt(Math.max(0, PL.s - GT_CALL_FAR), _tp);
        x = _tp.x; z = _tp.z;
      }
      if (!G.phase) { gtLaunch(best); }
      G.x = x; G.z = z;
      G.age = 0; G.depth = G.depth0 + 0.7; G.breathU = -1; G.breath = 0;
      G.yaw = Math.atan2(-(PL.x - x), -(PL.z - z));
    }
    // point d'arrêt : un peu devant le nageur (vu de la caméra) et sur le côté d'où elle arrive → bien visible à l'écran ;
    // l'autre côté si celui-ci est dans une île / trop près d'une berge
    const k = GT_CALL_SIDE * 0.72 * (fromSki ? 1.3 : 1);
    let sx = -camFz * k, sz = camFx * k; // droite caméra
    if ((G.x - PL.x) * sx + (G.z - PL.z) * sz < 0) { sx = -sx; sz = -sz; }
    const fx = camFx * k, fz = camFz * k;
    if (!gtSpotOK(PL.x + sx + fx, PL.z + sz + fz) && gtSpotOK(PL.x - sx + fx, PL.z - sz + fz)) { sx = -sx; sz = -sz; }
    G.cOx = sx + fx; G.cOz = sz + fz;
    G.call = 1; G.callT = 0;
    return best;
  }
  function cancelTurtleCall() {
    gtSkiCall = false;
    for (let i = 0; i < GT_N; i++) if (gt[i].call) gt[i].call = 0;
  }

  function updateGiants(dt, t) {
    const mesh = M.giant;
    if (!mesh) return;
    const arr = mesh.instanceMatrix.array;
    const inst = mesh.geometry.attributes.aInst.array;
    if (!PL.ok) {
      for (let i = 0; i < GT_N; i++) zeroM(arr, i * 16);
      mesh.instanceMatrix.needsUpdate = true;
      return;
    }
    gtFrame();
    const canal = canalNow();
    if (canal && tubeInfo()) gtBoot = 0; // à la sortie du tube, de nouvelles tortues sont posées devant le joueur
    if (canal) notePlayerS(dt);
    // Sur le canal on n'allume pas les tortues ambiantes (seule l'appelée). Au lac, le boot
    // ne reprend pas une tortue déjà montée ou en train d'arriver.
    if (!canal) {
      if (!gtBoot) {
        for (let i = 0; i < GT_N; i++) if (!gt[i].ctrl && !gt[i].call) gtLaunch(i);
        gtNext = t + 20 + gtRand() * 20;
        gtBoot = 1;
      } else if (t >= gtNext) {
        let pick = -1, best = 0, bestAge = -1;
        for (let i = 0; i < GT_N; i++) {
          const G = gt[i];
          let e = 0;
          if (G.ctrl || G.call) continue; // tortue montée / appelée par le nageur : jamais relancée
          if (!G.phase) e = 3;
          else {
            const dx = G.x - PL.x, dz = G.z - PL.z;
            const along = dx * gtFx + dz * gtFz;
            if (along < -28 || dx * dx + dz * dz > 6400) e = 1;
          }
          if (e > best || (e === best && e > 0 && G.age > bestAge)) { best = e; pick = i; bestAge = G.age; }
        }
        if (pick >= 0) {
          gtLaunch(pick);
          gtNext = t + 20 + gtRand() * 20;
        } else gtNext = t + 4;
      }
    }

    const ut = t % 1000;
    const W = TT.Water;
    let live = 0;
    for (let i = 0; i < GT_N; i++) {
      const G = gt[i];
      const o = i * 16;
      if (!G.phase) { zeroM(arr, o); continue; }
      live = 1;
      if (G.ctrl) { updateDriven(G, i, dt, ut, W, arr, inst, o); continue; }
      if (canal) {
        if (G.call) slideCalled(G, i, dt, ut, arr, inst, o);
        else { G.phase = 0; zeroM(arr, o); }
        continue;
      }
      G.turnT -= dt;
      if (G.turnT <= 0) {
        G.turnT = 5 + gtRand() * 4;
        G.turnGoal = (gtRand() - 0.5) * 0.28;
      }
      G.turn += (G.turnGoal - G.turn) * (1 - Math.exp(-0.28 * dt));

      let dx = G.x - PL.x, dz = G.z - PL.z;
      const along = dx * gtFx + dz * gtFz;
      const lt = dx * gtRx + dz * gtRz;
      let yawRate = G.turn;
      let dive = 0;
      // le joueur est remonté sur son jet ski (ou repart vite après l'avoir appelée depuis le jet ski) : elle redevient timide
      if (G.call && gtShy && (!gtSkiCall || PL.speed > GT_SKI_V + 2)) G.call = 0;
      if (G.call) {
        // appelée par le nageur : nage vers un point à côté de lui, ralentit, puis reste disponible
        const tx = PL.x + G.cOx - G.x, tz = PL.z + G.cOz - G.z;
        const d = Math.hypot(tx, tz);
        const da = gtYaw(Math.atan2(-tx, -tz) - G.yaw);
        let spdT;
        if (G.call === 1) {
          yawRate = clamp(da * 1.3, -1, 1);
          spdT = clamp(d * 0.45, 0.6, 5.5) * (0.45 + 0.55 * Math.max(0, Math.cos(da)));
          dive = d > 14 ? 0.7 : 0;
          if (d < 2) { G.call = 2; G.callT = 0; }
        } else {
          G.callT += dt;
          yawRate = d > 1.2 ? clamp(da * 0.9, -0.6, 0.6) : G.turn * 0.3;
          spdT = d > 1.2 ? clamp(d * 0.4, 0.2, 4.5) : 0.12;
          if (d > 7) G.call = 1;
          if (G.callT > GT_CALL_WAIT) G.call = 0;
        }
        G.spd += (spdT - G.spd) * (1 - Math.exp(-1.6 * dt));
      } else if (G.spd > G.spd0 + 0.01) {
        G.spd = G.spd0 + (G.spd - G.spd0) * Math.exp(-1.2 * dt); // élan après la course / l'appel : ralentit en douceur
      }
      const slow = !gtShy || PL.speed < GT_SKI_V;
      if (gtShy && !slow && along > 0 && along < 20 && lt > -6 && lt < 6) {
        const sgn = lt > 0.35 ? 1 : lt < -0.35 ? -1 : G.side;
        const want = Math.atan2(-(gtRx * sgn), -(gtRz * sgn));
        const da = Math.atan2(Math.sin(want - G.yaw), Math.cos(want - G.yaw));
        yawRate += clamp(da * 0.85, -0.4, 0.4);
        dive = 1.8 * (1 - Math.abs(lt) / 6);
        const slide = (6 - Math.abs(lt)) * 0.35;
        G.x += gtRx * sgn * slide * dt;
        G.z += gtRz * sgn * slide * dt;
      }
      G.yaw = gtYaw(G.yaw + yawRate * dt);
      const hx = -Math.sin(G.yaw), hz = -Math.cos(G.yaw);
      G.x += hx * G.spd * dt;
      G.z += hz * G.spd * dt;
      // joueur lent tout près : elle remonte, carapace hors de l'eau (on la voit, on peut monter dessus)
      G.up += ((slow && dive < 0.5 && dx * dx + dz * dz < GT_UP_R * GT_UP_R ? 1 : 0) - G.up) * (1 - Math.exp(-1.5 * dt));
      // contact doux avec le jet ski (tortue pas plongée) : c'est elle qui s'écarte, le jet ski n'est pas freiné
      if (!PLO.on && G.depth < G.depth0 + 0.6) {
        const cr = 1.25 * G.scl + 1.3;
        const cx = G.x - PL.x, cz = G.z - PL.z, c2 = cx * cx + cz * cz;
        if (c2 < cr * cr) {
          const c = Math.sqrt(c2);
          if (c > 0.01) { G.x = PL.x + (cx / c) * cr; G.z = PL.z + (cz / c) * cr; }
          else { G.x = PL.x + gtRx * cr; G.z = PL.z + gtRz * cr; }
        }
      }

      for (let k = 0; k < nearIslN; k++) {
        const j = NEAR_ISL[k] * 3;
        const rad = ISL[j + 2] + 3.2;
        const ix = G.x - ISL[j], iz = G.z - ISL[j + 1];
        const d2 = ix * ix + iz * iz;
        if (d2 >= rad * rad || d2 <= 0.04) continue;
        const d = Math.sqrt(d2);
        const ox = ix / d, oz = iz / d;
        const want = Math.atan2(-ox, -oz);
        const da = Math.atan2(Math.sin(want - G.yaw), Math.cos(want - G.yaw));
        const kick = clamp(da, -0.7, 0.7) * dt;
        G.yaw = gtYaw(G.yaw + kick);
        const pen = rad - d;
        G.x += ox * pen * dt * 1.5;
        G.z += oz * pen * dt * 1.5;
      }

      let gBase = 0, gBed = 0;
      if (RIVER) {
        const r = riverSample(G.x, G.z);
        if (r.ok) {
          const lim = Math.max(0, r.hw - 5);
          if (Math.abs(r.lat) > lim) {
            const tl = Math.hypot(r.tx, r.tz) || 1;
            const tx = r.tx / tl, tz = r.tz / tl;
            const inX = r.lat > 0 ? tz : -tz;
            const inZ = r.lat > 0 ? -tx : tx;
            const want = Math.atan2(-inX, -inZ);
            const da = Math.atan2(Math.sin(want - G.yaw), Math.cos(want - G.yaw));
            G.yaw = gtYaw(G.yaw + clamp(da, -0.6, 0.6) * dt);
            const pen = Math.abs(r.lat) - lim;
            const nudge = (pen < 2 ? pen : 2) * dt * 0.9 + (pen > 2.5 ? pen - 2.5 : 0); // lancée (après la course) : jamais dans la berge
            G.x += inX * nudge;
            G.z += inZ * nudge;
          }
        }
        gBase = RS.base; gBed = RS.bed;
      }

      if (G.breathU >= 0) {
        G.breathU += dt / 2.3;
        if (G.breathU >= 1) {
          G.breathU = -1; G.breath = 0; G.splash = 0;
          G.breathT = 14 + gtRand() * 14;
        } else G.breath = Math.sin(G.breathU * Math.PI);
      } else {
        G.breathT -= dt;
        if (G.breathT <= 0) { G.breathU = 0; G.splash = 0; }
      }

      const bob = 0.035 * Math.sin(ut * 0.33 + G.ph);
      G.depth += (G.depth0 + dive + bob - G.depth) * (1 - Math.exp(-0.75 * dt));
      setGtOmega(G, i, inst, ut, TAU * G.spd / (3.1 * G.scl));
      const flap = Math.sin(ut * G.om + G.ph);

      let surf = 0;
      if (W && W.heightAt) {
        const h = W.heightAt(G.x, G.z);
        if (Number.isFinite(h)) surf = h;
      }
      if (RIVER) surf = W && W.heightAt ? surfR(surf, gBase) : gBase;
      const top = 0.64 * G.scl;
      let y = surf - G.depth + G.breath * 0.62 - flap * 0.03;
      if (G.up > 0.001) y += (surf + GT_UP_TOP - top - flap * 0.03 - y) * G.up;
      const rise = Math.max(G.breath > 0.35 ? 0.48 : 0.18, (GT_UP_TOP + 0.03) * G.up);
      if (y + top > surf + rise) y = surf + rise - top;
      const fy = (RIVER ? gBed : floorY(G.x, G.z)) + 0.35;
      if (y < fy) y = fy;
      if (G.age === 0) G.y = y;
      else G.y += (y - G.y) * (1 - Math.exp(-(3.2 + 5 * G.up) * dt)); // en surface : suit mieux la houle (flotte)

      G.pitch = 0.05 + G.breath * 0.5 - flap * 0.04;
      G.roll = clamp(-yawRate * 1.05, -0.28, 0.28);
      if (G.splash === 0 && G.breath > 0.72) {
        G.splash = 1;
        splashAt(G.x + hx * G.scl * 2.2, surf, G.z + hz * G.scl * 2.2, 0.28);
      }
      G.age += dt;
      writeM(arr, o, G.x, G.y, G.z, G.yaw, G.pitch, G.roll, G.scl);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (live) mesh.geometry.attributes.aInst.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------
  function update(dt, time, camera, racers) {
    if (!ready) return;
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0.016;
    const t = Number.isFinite(time) ? time : lastTime + dt;
    if (t < lastTime - 1) { nextShow = t + rr(10, 16); nextFly = t + rr(20, 30); gtReset(t); } // nouvelle course : horloge remise à zéro
    lastTime = t;
    U.time.value = t % 1000;
    if (camera && camera.position) {
      camX = camera.position.x; camZ = camera.position.z;
      if (camera.getWorldDirection) {
        camera.getWorldDirection(_v);
        const l = Math.hypot(_v.x, _v.z);
        if (l > 1e-3) { camFx = _v.x / l; camFz = _v.z / l; }
      }
    }

    const W = TT.Water;
    const ss = W && W.params && Number.isFinite(W.params.swellScale) ? W.params.swellScale : 1;
    ampMax = ((W && W.params && W.params.sumAmplitude) || 0.87) * ss;
    if (UW.native && UW.uniforms.ttUwParams) {
      const p = UW.uniforms.ttUwParams.value;
      SEABED_PARAMS.value.set(p.x * 0.33, p.y * 0.8, p.z, p.w * 1.2);
      if (RIVER) RIVERBED_PARAMS.value.set(p.x * 0.2, p.y * 0.55, p.z * 0.6, p.w * 1.35);
    }

    if (RIVER) { updateRiver(dt, t, racers, camera); return; }

    // Toboggan, avant le lac : pas de poissons, baleine, dauphins. La tortue appelée, oui.
    readPlayer(racers, camera);
    const TB = tubeInfo();
    if (TB ? PL.ok && PL.y < (canalHide ? -20 : -23) : canalNow()) { // tube : seulement au fond (deep_life.js prend le relais)
      concealAmbient();
      updateGiants(dt, t);
      U.light.value.lerp(lightTarget, 1 - Math.exp(-2 * dt));
      return;
    }
    if (canalHide) revealAmbient();

    const islChanged = refreshIslands();
    refreshNearIslands();
    if (!DEEP) {
      M.sand.material.uniforms.uOrigin.value.set(Math.round(camX / 4) * 4, 0, Math.round(camZ / 4) * 4);
      for (const L of lattices) updateLattice(L, islChanged);
    }

    for (const P of pops) updatePop(P, dt, t);
    if (TB) cullInTube(camera);

    readPlayer(racers, camera);
    updateGiants(dt, t);
    if (!whale.placed || whale.ref !== (TT.Course && TT.Course.whaleSpots) || whale.len !== (TT.Course && TT.Course.length)) placeWhale(false);
    const racing = PL.ok && !(TB && tubeAhead(TB)) && PL.speed > 5 && (!courseOK() || (PL.s > 20 && PL.s < TT.Course.length - 160));
    if (racing && t >= nextShow) {
      const kind = Math.random() < 0.3 ? 'orca' : 'dolphin';
      if (startShow(kind)) nextShow = t + rr(18, 35);
      else nextShow = t + 3;
      if (nextFly - t < 7) nextFly = t + 9;
    }
    if (racing && t >= nextFly && !fly.on) {
      if (startFly()) nextFly = t + rr(24, 40);
      else nextFly = t + 4;
      if (nextShow - t < 7) nextShow = t + 9;
    }
    updateActors(dt);
    updateWhale(dt, t, camera);
    updateDrops(dt);
    updateFly(dt);

    for (const P of pops) P.mesh.instanceMatrix.needsUpdate = true;
    U.light.value.lerp(lightTarget, 1 - Math.exp(-2 * dt));
  }

  // Rivière : faune d'eau douce + tortues, fond de rivière ; aucun spectacle marin (dauphins, baleine, poissons volants).
  let turtlePop = null;
  function updateRiver(dt, t, racers, camera) {
    if (!RV.built) { ensureRiver(); applyRiverVis(); }
    const bedNew = checkBed();
    nearIslN = 0;
    const r = riverSample(camX, camZ);
    camLat = r.ok ? r.lat : 0;
    camS = r.s;
    camOK = r.ok;
    camBase = r.base;
    const force = RV.force || bedNew;
    RV.force = false;
    for (const L of rlattices) updateLattice(L, force);
    if (!turtlePop) for (const P of pops) if (P.def.id === 'turtle') turtlePop = P;
    if (turtlePop) { updatePop(turtlePop, dt, t); turtlePop.mesh.instanceMatrix.needsUpdate = true; }
    for (const P of rpops) { updatePop(P, dt, t); P.mesh.instanceMatrix.needsUpdate = true; }
    readPlayer(racers, camera);
    updateGiants(dt, t);
    U.light.value.lerp(lightTarget, 1 - Math.exp(-2 * dt));
  }

  function stats() {
    let draws = 0, tris = 0;
    for (const e of meshes) {
      const m = e.mesh;
      if (!m.visible) continue;
      draws++;
      tris += e.tris * (m.isInstancedMesh ? m.count : 1);
    }
    let fish = 0;
    if (RIVER) {
      for (const P of rpops) fish += P.school ? P.cap : P.n;
      if (turtlePop) fish += turtlePop.n;
    } else for (const P of pops) fish += P.school ? P.cap : P.n;
    return { drawCalls: draws, maxDrawCalls: meshes.length, triangles: tris, individuals: fish + GT_N, islands: islN, species: RIVER ? RIVER_DEFS.length - 2 + 1 : DEFS.length, river: RIVER, bedChunks: RV.chunks.length, bedBuildMs: Math.round(RV.buildMs) };
  }

  TT.SeaLife = {
    init,
    update,
    setLevel,
    stats,
    floorY,
    triggerShow(kind) { const ok = startShow(kind === 'orca' ? 'orca' : 'dolphin'); return ok; },
    triggerFlyingFish() { return startFly(); },
    triggerWhale() { if (RIVER) return false; if (whale.placed) startSpout(); return whale.placed; },
    // tortues géantes pilotables (V3, voir CONTRACT_V3_swim.md)
    giantTurtleNear, giantTurtleInfo, takeTurtle, driveTurtle, releaseTurtle, releaseAllTurtles, callTurtle, cancelTurtleCall,
    setGiantShy(on) { gtShy = on !== false; },
    // position du joueur quand il n'est plus sur son jet ski (null : on relit racers[joueur].ski)
    setPlayerOverride(x, z, vx, vz, y) {
      if (x == null || !Number.isFinite(x) || !Number.isFinite(z)) { PLO.on = false; return; }
      PLO.on = true; PLO.x = x; PLO.z = z; PLO.vx = Number.isFinite(vx) ? vx : 0; PLO.vz = Number.isFinite(vz) ? vz : 0;
      PLO.y = Number.isFinite(y) ? y : 0;
    },
    get giantCount() { return GT_N; },
    get root() { return root; },
    get meshes() { return M; },
    _debug: { whale, actors, pops, rpops, PL, gt, RV, get river() { return RIVER; }, riverSample },
  };
})();
