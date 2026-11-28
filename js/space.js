// TOUTATOUR — space.js : décor « Descente de la Lune vers la Terre ».
// Tout l'environnement autour d'une ligne centrale (le toboggan est construit ailleurs) :
// Lune (sol à cratères, rochers, base lunaire, drapeau, rover, astronaute), espace profond (dôme étoilé + voie lactée,
// étoiles scintillantes, étoiles filantes, astéroïdes qui tournent, météores enflammés, satellites, station spatiale,
// astronaute en jetpack, Saturne, Mars, Soleil), la Terre qui grossit (océans, continents, nuages qui tournent, halo),
// entrée dans l'atmosphère (ciel noir → bleu, lueur orangée), mer de nuages 3D traversée, puis montagnes enneigées,
// vallées, forêts, village et grand lac d'arrivée.
// API : TT.Space.build(scene, opts) → handle — voir CONTRACT_V3_space.md.
// Règles : MeshToonMaterial + TT.toonGradient (couleurs par sommet), contours « inverted hull », LinearEncoding,
// zéro allocation dans update(), matériaux propres au module (userData.noUnderwater), dispose() libère tout.
// Objets « à l'infini » (étoiles, planètes, Terre, Soleil, dôme d'atmosphère) : groupe qui suit la caméra, profondeur
// forcée au fond (gl_Position.z = 0.99999·w, comme le dôme de scenery.js) → jamais coupés par camera.far, toujours
// derrière la géométrie du monde.
(function () {
  'use strict';
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI, TAU = Math.PI * 2, DEG = Math.PI / 180;
  const clamp = TT.clamp, lerp = TT.lerp, sstep = TT.smoothstep;
  const COLK = 0.6; // couleurs « perçues » × 0.6 (les lumières donnent ≈ ×1.7–1.9 côté éclairé)

  // ---------------------------------------------------------------------------
  // Bruit (construction uniquement)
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
  function fbm3(x, y, z, oct) {
    let a = 0, amp = 1, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { a += vnoise3(x * f + i * 17.3, y * f, z * f) * amp; n += amp; amp *= 0.5; f *= 2.03; }
    return a / n;
  }
  function ridged(x, z, s, oct) {
    let a = 0, amp = 1, f = 1, n = 0, w = 1;
    for (let i = 0; i < oct; i++) {
      let r = 1 - Math.abs(vnoise3(x * f, s + i * 7.1, z * f));
      r = r * r * w;
      w = clamp(r * 1.6, 0, 1);
      a += r * amp; n += amp; amp *= 0.5; f *= 2.1;
    }
    return a / n;
  }

  // ---------------------------------------------------------------------------
  // Géométrie (construction uniquement)
  // ---------------------------------------------------------------------------
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler();
  const _p = new V3(), _sc = new V3(), _col = new THREE.Color();

  function flat(g) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    return g;
  }
  function place(g, x, y, z, rx, ry, rz, sx, sy, sz) {
    _eu.set(rx || 0, ry || 0, rz || 0, 'XYZ');
    _q.setFromEuler(_eu);
    _p.set(x || 0, y || 0, z || 0);
    if (sx === undefined) sx = 1;
    _sc.set(sx, sy === undefined ? sx : sy, sz === undefined ? sx : sz);
    _m.compose(_p, _q, _sc);
    g.applyMatrix4(_m);
    return g;
  }
  function paint(g, hex, k) {
    g = flat(g);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    _col.setHex(hex).multiplyScalar(k === undefined ? COLK : k);
    for (let i = 0; i < n; i++) { a[i * 3] = _col.r; a[i * 3 + 1] = _col.g; a[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  function paintBy(g, fn) {
    g = flat(g);
    const p = g.attributes.position.array, nr = g.attributes.normal.array, n = p.length / 3;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      fn(p[k], p[k + 1], p[k + 2], nr[k], nr[k + 1], nr[k + 2], _col);
      a[k] = _col.r; a[k + 1] = _col.g; a[k + 2] = _col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  function merge(list) {
    let n = 0;
    const fl = [];
    for (const g0 of list) { const g = flat(g0); fl.push(g); n += g.attributes.position.count; }
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    for (const g of fl) {
      const c = g.attributes.position.count * 3;
      pos.set(g.attributes.position.array, o);
      nor.set(g.attributes.normal.array, o);
      if (g.attributes.color && g.attributes.color.itemSize === 3) col.set(g.attributes.color.array, o);
      else col.fill(COLK, o, o + c);
      o += c;
      g.dispose();
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }
  const vkey = (a, i) => Math.round(a[i] * 256) + ',' + Math.round(a[i + 1] * 256) + ',' + Math.round(a[i + 2] * 256);
  // normales moyennées par position (pour extruder une coque de contour sans fissure)
  function avgNormals(g) {
    const p = g.attributes.position.array, nr = g.attributes.normal.array, n = p.length / 3;
    const acc = new Map(), keys = new Array(n);
    for (let v = 0; v < n; v++) {
      const k = vkey(p, v * 3);
      keys[v] = k;
      let s = acc.get(k);
      if (!s) { s = [0, 0, 0]; acc.set(k, s); }
      s[0] += nr[v * 3]; s[1] += nr[v * 3 + 1]; s[2] += nr[v * 3 + 2];
    }
    const out = new Float32Array(n * 3);
    for (let v = 0; v < n; v++) {
      const s = acc.get(keys[v]);
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      out[v * 3] = s[0] / l; out[v * 3 + 1] = s[1] / l; out[v * 3 + 2] = s[2] / l;
    }
    return out;
  }
  function hullGeom(g, t) {
    const p = new Float32Array(g.attributes.position.array);
    const an = avgNormals(g);
    for (let i = 0; i < p.length; i++) p[i] += an[i] * t;
    const h = new THREE.BufferGeometry();
    h.setAttribute('position', new THREE.BufferAttribute(p, 3));
    h.setAttribute('normal', new THREE.BufferAttribute(an, 3));
    h.computeBoundingSphere();
    return h;
  }
  // double face (copie retournée, normales inversées) : paraboles, voiles
  function twoSided(g) {
    g = flat(g);
    const b = g.clone();
    const p = b.attributes.position.array, n = b.attributes.normal.array;
    for (let i = 0; i < p.length; i += 9) for (let j = 0; j < 3; j++) { const t = p[i + 3 + j]; p[i + 3 + j] = p[i + 6 + j]; p[i + 6 + j] = t; const u = n[i + 3 + j]; n[i + 3 + j] = n[i + 6 + j]; n[i + 6 + j] = u; }
    for (let i = 0; i < n.length; i++) { n[i] = -n[i]; p[i] += n[i] * 0.04; }
    if (b.attributes.color) { const c = b.attributes.color.array; for (let i = 0; i < c.length; i += 9) for (let j = 0; j < 3; j++) { const t = c[i + 3 + j]; c[i + 3 + j] = c[i + 6 + j]; c[i + 6 + j] = t; } }
    const m = merge([g, b]);
    return m;
  }
  const cyl = (rt, rb, h, seg) => new THREE.CylinderGeometry(rt, rb, h, seg || 10);
  const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const sph = (r, w, h) => new THREE.SphereGeometry(r, w || 12, h || 8);
  // cylindre orienté selon un segment A→B
  function rod(ax, ay, az, bx, by, bz, r, seg) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz) || 1;
    const g = cyl(r, r, L, seg || 6);
    _q.setFromUnitVectors(_p.set(0, 1, 0), _sc.set(dx / L, dy / L, dz / L));
    _m.compose(_p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _sc.set(1, 1, 1));
    g.applyMatrix4(_m);
    return g;
  }
  // panneau solaire : cadre clair + cellules bleues (léger relief)
  function solarPanel(parts, w, h, cx, cy, cz, ry, rz, nx, ny, cellCol, frameCol) {
    nx = nx || 4; ny = ny || 2;
    const fr = paint(box(w, 0.25, h), frameCol || 0xb8c4e8);
    place(fr, 0, 0, 0);
    const cells = [fr];
    const cw = w / nx, ch = h / ny;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const c = paint(box(cw * 0.86, 0.32, ch * 0.86), (i + j) % 2 ? (cellCol || 0x2f58d0) : 0x3c6ae0);
      place(c, -w / 2 + cw * (i + 0.5), 0.02, -h / 2 + ch * (j + 0.5));
      cells.push(c);
    }
    for (const c of cells) { place(c, 0, 0, 0, 0, ry || 0, rz || 0); place(c, cx, cy, cz); parts.push(c); }
  }

  // ---------------------------------------------------------------------------
  // GLSL partagé
  // ---------------------------------------------------------------------------
  const GLSL_NOISE = [
    'float h31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }',
    'float vn3(vec3 x){ vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(mix(h31(i), h31(i + vec3(1.0,0.0,0.0)), f.x), mix(h31(i + vec3(0.0,1.0,0.0)), h31(i + vec3(1.0,1.0,0.0)), f.x), f.y),',
    '             mix(mix(h31(i + vec3(0.0,0.0,1.0)), h31(i + vec3(1.0,0.0,1.0)), f.x), mix(h31(i + vec3(0.0,1.0,1.0)), h31(i + vec3(1.0,1.0,1.0)), f.x), f.y), f.z); }',
    'float fbm(vec3 p, int oct){ float a = 0.0, s = 0.5, n = 0.0; for (int i = 0; i < 6; i++) { if (i >= oct) break; a += vn3(p) * s; n += s; s *= 0.5; p = p * 2.03 + 11.7; } return a / n; }',
  ].join('\n');
  // vertex shader « à l'infini » : direction depuis la caméra, profondeur au fond
  const SKY_VS = [
    'varying vec3 vD; varying vec3 vO; varying vec3 vN;',
    'void main(){',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vD = wp.xyz - cameraPosition; vO = position; vN = normalize(mat3(modelMatrix) * normal);',
    '  vec4 p = projectionMatrix * viewMatrix * wp;',
    '  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);',
    '}',
  ].join('\n');
  const FOG_FS = 'uniform vec3 uFogC; uniform float uFogN; uniform float uFogF;\n' +
    'vec3 applyFog(vec3 c, float d){ return mix(c, uFogC, smoothstep(uFogN, uFogF, d)); }\n';

  const SPACE_DOME_FS = [
    'uniform vec3 uTop; uniform vec3 uBot; uniform vec3 uMW1; uniform vec3 uMW2; uniform vec3 uMWC; uniform vec3 uMWN;',
    'uniform vec3 uNeb1; uniform vec3 uNeb2; uniform vec3 uNebD1; uniform vec3 uNebD2; uniform int uOct;',
    'varying vec3 vD;',
    GLSL_NOISE,
    'void main(){',
    '  vec3 d = normalize(vD);',
    '  vec3 c = mix(uBot, uTop, smoothstep(-0.6, 0.9, d.y));',
    '  float b = dot(d, uMWN);',
    '  float n = fbm(d * 3.2, uOct);',
    '  float n2 = vn3(d * 11.0);',
    '  float band = exp(-b * b * 16.0) * (0.25 + 1.1 * n * n);',
    '  float core = exp(-b * b * 120.0) * (0.4 + 0.8 * n2);',
    '  float lane = exp(-pow((b - 0.015) * 40.0, 2.0)) * smoothstep(0.35, 0.7, n);',
    '  c += mix(uMW1, uMW2, smoothstep(0.35, 0.75, n)) * band * (1.0 - 0.7 * lane);',
    '  c += uMWC * core * (1.0 - 0.8 * lane) * band;',
    '  float e1 = pow(max(dot(d, uNebD1), 0.0), 10.0) * smoothstep(0.3, 0.8, fbm(d * 5.0 + 3.0, uOct));',
    '  float e2 = pow(max(dot(d, uNebD2), 0.0), 14.0) * smoothstep(0.35, 0.85, fbm(d * 6.0 + 9.0, uOct));',
    '  c += uNeb1 * e1 + uNeb2 * e2;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  const STAR_VS = [
    'uniform float uTime; uniform float uPx; uniform float uAlpha;',
    'attribute float aSize; attribute vec3 aCol; attribute float aSeed;',
    'varying vec3 vC; varying float vA;',
    'void main(){',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vec4 p = projectionMatrix * viewMatrix * wp;',
    '  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);',
    '  float tw = 0.7 + 0.3 * sin(uTime * (1.3 + aSeed * 3.7) + aSeed * 61.0) * sin(uTime * (0.7 + aSeed) + aSeed * 13.0);',
    '  gl_PointSize = max(1.0, aSize * uPx * (0.8 + 0.35 * tw));',
    '  vC = aCol * (0.7 + 0.5 * tw); vA = uAlpha;',
    '}',
  ].join('\n');
  const STAR_FS = [
    'varying vec3 vC; varying float vA;',
    'void main(){',
    '  float r = length(gl_PointCoord - 0.5) * 2.0;',
    '  float a = max(0.0, 1.0 - r); a = a * a * (1.5 - 0.5 * a);',
    '  gl_FragColor = vec4(vC, a * vA);',
    '}',
  ].join('\n');
  const SPARKLE_FS = [
    'varying vec3 vC; varying float vA;',
    'void main(){',
    '  vec2 q = (gl_PointCoord - 0.5) * 2.0; float r = length(q);',
    '  float core = smoothstep(0.2, 0.05, r);',
    '  float glow = exp(-r * r * 9.0) * 0.55;',
    '  float sx = exp(-abs(q.y) * 30.0) * max(0.0, 1.0 - abs(q.x));',
    '  float sy = exp(-abs(q.x) * 30.0) * max(0.0, 1.0 - abs(q.y));',
    '  float a = core + glow + (sx + sy) * 0.95;',
    '  gl_FragColor = vec4(mix(vC, vec3(1.0), core), clamp(a, 0.0, 1.0) * vA);',
    '}',
  ].join('\n');

  const STREAK_VS = [
    'attribute float aT; attribute float aV; attribute float aA;',
    'varying float vT; varying float vV; varying float vA;',
    'void main(){',
    '  vT = aT; vV = aV; vA = aA;',
    '  vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);',
    '  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);',
    '}',
  ].join('\n');
  const STREAK_FS = [
    'uniform vec3 uTail; uniform vec3 uHead;',
    'varying float vT; varying float vV; varying float vA;',
    'void main(){',
    '  float w = 1.0 - vV * vV;',
    '  float a = pow(vT, 1.8) * w * vA;',
    '  vec3 c = mix(uTail, uHead, smoothstep(0.55, 1.0, vT));',
    '  gl_FragColor = vec4(c, a);',
    '}',
  ].join('\n');

  const SUN_VS = [
    'uniform vec3 uDir; uniform float uSize;',
    'varying vec2 vUv;',
    'void main(){',
    '  vUv = position.xy;',
    '  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);',
    '  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);',
    '  vec3 wp = cameraPosition + uDir * 900.0 + (right * position.x + up * position.y) * uSize;',
    '  vec4 p = projectionMatrix * viewMatrix * vec4(wp, 1.0);',
    '  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);',
    '}',
  ].join('\n');
  const SUN_FS = [
    'uniform float uTime; uniform float uAlpha; uniform vec3 uGlow;',
    'varying vec2 vUv;',
    'void main(){',
    '  float r = length(vUv);',
    '  float disc = smoothstep(0.155, 0.14, r);',
    '  float ring = smoothstep(0.2, 0.155, r) * (1.0 - disc);',
    '  float a = atan(vUv.y, vUv.x);',
    '  float rays = pow(abs(cos(a * 6.0 + uTime * 0.05)), 18.0) * 0.6 + pow(abs(cos(a * 9.0 - uTime * 0.04)), 30.0) * 0.4;',
    '  float glow = exp(-r * 5.5) * 0.7 + exp(-r * 16.0) * 0.6;',
    '  rays *= exp(-r * 3.2) * smoothstep(0.14, 0.2, r);',
    '  vec3 c = vec3(1.0, 0.99, 0.92) * disc + vec3(1.0, 0.92, 0.6) * ring + uGlow * (glow + rays);',
    '  float al = clamp(disc + ring + glow + rays, 0.0, 1.0) * uAlpha * (1.0 - smoothstep(0.85, 1.0, r));',
    '  gl_FragColor = vec4(c, al);',
    '}',
  ].join('\n');

  // Planètes : cel-shading 3 tons, contour d'encre au limbe (épaisseur uInk en fraction du rayon apparent)
  const PLANET_FS = [
    'uniform vec3 uSun; uniform vec3 uA; uniform vec3 uB; uniform vec3 uC; uniform vec3 uInkC; uniform float uInk; uniform float uAlpha; uniform float uKind;',
    'varying vec3 vD; varying vec3 vO; varying vec3 vN;',
    GLSL_NOISE,
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(-vD); vec3 p = normalize(vO);',
    '  float ndv = max(dot(n, v), 0.0); float ndl = dot(n, uSun);',
    '  vec3 c;',
    '  if (uKind < 0.5) {', // Saturne : bandes
    '    float b = sin(p.y * 20.0 + vn3(p * 3.0) * 2.5) * 0.5 + 0.5;',
    '    c = mix(uA, uB, smoothstep(0.3, 0.7, b));',
    '    c = mix(c, uC, smoothstep(0.55, 0.85, abs(p.y)));',
    '  } else {', // Mars : taches sombres + calottes
    '    float m = vn3(p * 3.5) * 0.65 + vn3(p * 9.0) * 0.35;',
    '    c = mix(uA, uB, smoothstep(0.45, 0.62, m));',
    '    c = mix(c, uC, smoothstep(0.83, 0.88, abs(p.y) + m * 0.05));',
    '  }',
    '  float l = ndl > 0.25 ? 1.0 : (ndl > -0.02 ? 0.68 : 0.2);',
    '  c *= l;',
    '  c = mix(c, vec3(1.0, 0.9, 0.85), pow(1.0 - ndv, 3.0) * 0.35 * step(-0.02, ndl));',
    '  c = mix(c, uInkC, smoothstep(uInk, uInk * 0.55, ndv));',
    '  gl_FragColor = vec4(c, uAlpha);',
    '}',
  ].join('\n');
  const RING_FS = [
    'uniform vec3 uSun; uniform vec3 uPC; uniform float uPR; uniform float uAlpha; uniform vec3 uA; uniform vec3 uB;',
    'varying vec3 vD; varying vec3 vO; varying vec3 vN;',
    GLSL_NOISE,
    'void main(){',
    '  vec3 d = normalize(vD); float t = length(vD);',
    '  float bb = dot(d, uPC); float cc = dot(uPC, uPC) - uPR * uPR; float disc = bb * bb - cc;',
    '  if (disc > 0.0 && bb - sqrt(disc) < t) discard;', // derrière la planète
    '  float r = length(vO.xy);',
    '  float band = sin(r * 26.0) * 0.5 + 0.5; band = band * 0.45 + vn3(vec3(r * 40.0, 0.0, 0.0)) * 0.55;',
    '  float gap = smoothstep(1.83, 1.86, r) * (1.0 - smoothstep(1.92, 1.95, r));',
    '  float a = smoothstep(1.24, 1.3, r) * (1.0 - smoothstep(2.25, 2.32, r)) * (0.55 + 0.45 * band) * (1.0 - gap * 0.85);',
    '  vec3 c = mix(uA, uB, band);',
    '  vec3 q = vD - uPC; float b2 = dot(q, uSun); float c2 = dot(q, q) - uPR * uPR;', // ombre de la planète
    '  if (b2 < 0.0 && b2 * b2 - c2 > 0.0) c *= 0.3;',
    '  gl_FragColor = vec4(c, a * uAlpha);',
    '}',
  ].join('\n');

  const EARTH_FS = [
    'uniform vec3 uSun; uniform float uAlpha; uniform float uHaze; uniform vec3 uHazeC; uniform vec3 uRimC; uniform float uInk; uniform int uOct;',
    'varying vec3 vD; varying vec3 vO; varying vec3 vN;',
    GLSL_NOISE,
    'void main(){',
    '  vec3 p = normalize(vO); vec3 n = normalize(vN); vec3 v = normalize(-vD);',
    '  float ndv = max(dot(n, v), 0.0); float ndl = dot(n, uSun);',
    '  float h = fbm(p * 1.5 + vec3(3.1, 1.2, 7.7), uOct);',
    '  float fw = fwidth(h) * 0.8 + 0.0004;',
    '  float land = smoothstep(0.505 - fw, 0.505 + fw, h);',
    '  float coast = smoothstep(0.43, 0.505, h);',
    '  float lat = abs(p.y);',
    '  vec3 ocean = mix(vec3(0.08, 0.3, 0.82), vec3(0.2, 0.72, 0.95), smoothstep(0.75, 1.0, coast));',
    '  ocean = mix(ocean, vec3(0.05, 0.2, 0.62), smoothstep(0.5, 0.2, coast) * 0.6);',
    '  float m1 = vn3(p * 7.0 + 5.0), m2 = vn3(p * 3.0 + 11.0);',
    '  vec3 g = mix(vec3(0.38, 0.8, 0.32), vec3(0.18, 0.56, 0.28), step(0.55, m1));',
    '  g = mix(g, vec3(0.95, 0.78, 0.45), step(0.62, m2) * (1.0 - step(0.42, lat)));',
    '  g = mix(g, vec3(0.6, 0.45, 0.35), step(0.62, h));',
    '  g = mix(g, vec3(0.98, 0.98, 1.0), step(0.69, h + lat * 0.08));',
    '  vec3 c = mix(ocean, g, land);',
    '  float ice = lat + (m1 - 0.5) * 0.07; float fi = fwidth(ice) + 0.0005;',
    '  c = mix(c, vec3(0.94, 0.98, 1.0), smoothstep(0.8 - fi, 0.8 + fi, ice));',
    '  vec3 day = c * (ndl > 0.28 ? 1.0 : 0.82);',
    '  vec3 r = reflect(-uSun, n); float sp = smoothstep(0.975, 0.985, dot(r, v)) * (1.0 - land);',
    '  day = mix(day, vec3(0.85, 0.95, 1.0), sp * 0.45);',
    '  float city = land * step(0.8, vn3(p * 80.0)) * step(0.4, vn3(p * 11.0));',
    '  vec3 night = vec3(0.03, 0.06, 0.18) + c * 0.1 + vec3(1.0, 0.8, 0.4) * city;',
    '  float fd = fwidth(ndl) + 0.004;',
    '  float dk = smoothstep(-0.02 - fd, -0.02 + fd, ndl);',
    '  vec3 col = mix(night, day, dk);',
    '  col = mix(col, vec3(1.0, 0.6, 0.42), (1.0 - smoothstep(0.0, 0.09, abs(ndl - 0.02))) * 0.45);',
    '  float rim = pow(1.0 - ndv, 2.4);',
    '  col = mix(col, uRimC, rim * (0.2 + 0.65 * dk));',
    '  col = mix(col, vec3(0.06, 0.1, 0.3), smoothstep(uInk, uInk * 0.55, ndv) * 0.85);',
    '  col = mix(col, uHazeC, uHaze);',
    '  gl_FragColor = vec4(col, uAlpha);',
    '}',
  ].join('\n');
  const EARTH_CLOUD_FS = [
    'uniform vec3 uSun; uniform float uAlpha; uniform float uHaze; uniform vec3 uHazeC; uniform int uOct; uniform float uCover;',
    'varying vec3 vD; varying vec3 vO; varying vec3 vN;',
    GLSL_NOISE,
    'void main(){',
    '  vec3 p = normalize(vO); vec3 n = normalize(vN); vec3 v = normalize(-vD);',
    '  float ndv = max(dot(n, v), 0.0); float ndl = dot(n, uSun);',
    '  vec3 q = p * 2.6; q.x += sin(p.y * 7.0) * 0.4; q.z += cos(p.y * 5.0) * 0.3;',
    '  float cl = fbm(q + vec3(1.0, 7.0, 3.0), uOct) + 0.05 * sin(abs(p.y) * 16.0);',
    '  float fw = fwidth(cl) + 0.0008;',
    '  float a = smoothstep(0.565 - uCover - fw, 0.565 - uCover + fw, cl) * 0.97;',
    '  float sh = smoothstep(0.61 - uCover - fw, 0.61 - uCover + fw, cl);',
    '  vec3 c = ndl > 0.25 ? mix(vec3(0.86, 0.9, 1.0), vec3(1.0), sh) : (ndl > -0.03 ? vec3(0.78, 0.8, 0.95) : vec3(0.1, 0.12, 0.28));',
    '  c = mix(c, vec3(1.0, 0.72, 0.58), (1.0 - smoothstep(0.0, 0.09, abs(ndl - 0.02))) * 0.6);',
    '  c = mix(c, uHazeC, uHaze);',
    '  gl_FragColor = vec4(c, a * uAlpha * (1.0 - smoothstep(0.8, 1.0, 1.0 - ndv) * 0.6));',
    '}',
  ].join('\n');
  const HALO_FS = [
    'uniform vec3 uC; uniform float uR; uniform float uRh; uniform vec3 uCol1; uniform vec3 uCol2; uniform vec3 uSun; uniform float uAlpha;',
    'varying vec3 vD;',
    'void main(){',
    '  vec3 d = normalize(vD);',
    '  float tc = dot(uC, d);',
    '  float b = tc > 0.0 ? sqrt(max(dot(uC, uC) - tc * tc, 0.0)) : length(uC);',
    '  float t = (b - uR) / (uRh - uR);',
    '  if (t < -0.004) discard;',
    '  t = max(t, 0.0);',
    '  float g = pow(clamp(1.0 - t, 0.0, 1.0), 3.0);',
    '  float inner = 1.0 - smoothstep(0.06, 0.1, t);',
    '  vec3 q = normalize(d * max(tc, 0.0) - uC);',
    '  float lit = 0.3 + 0.7 * smoothstep(-0.4, 0.5, dot(q, uSun));',
    '  vec3 c = mix(uCol2, uCol1, g * 0.7 + inner * 0.3);',
    '  gl_FragColor = vec4(c, (g * 0.85 + inner * 0.35) * lit * uAlpha);',
    '}',
  ].join('\n');
  const AIR_FS = [
    'uniform vec3 uZen; uniform vec3 uMid; uniform vec3 uHor; uniform vec3 uGlowC; uniform vec3 uSun; uniform vec3 uSunC;',
    'uniform float uA; uniform float uGlow;',
    'varying vec3 vD;',
    'void main(){',
    '  vec3 d = normalize(vD); float h = d.y;',
    '  vec3 c = mix(uHor, uMid, smoothstep(-0.01, 0.22, h));',
    '  c = mix(c, uZen, smoothstep(0.18, 0.85, h));',
    '  float gb = exp(-pow((h - 0.03) * 7.0, 2.0));',
    '  c = mix(c, uGlowC, gb * uGlow);',
    '  c = mix(c, uHor, smoothstep(0.0, -0.08, h));',
    '  float s = max(dot(d, uSun), 0.0);',
    '  c += uSunC * (pow(s, 8.0) * 0.22 + pow(s, 80.0) * 0.5);',
    '  gl_FragColor = vec4(c, uA);',
    '}',
  ].join('\n');

  // Nuages (lobes instanciés) — dérivé de scenery.js (V3) avec brouillard du module et apparition progressive
  const CLOUD_VS = [
    'uniform float uTime;',
    'attribute vec4 aCloud; attribute vec3 aTint; attribute float aSeed;',
    'varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying float vH;',
    'void main(){',
    '  float puff = 1.0 + 0.03 * sin(uTime * 0.35 + aSeed * 6.2831);',
    '  vec4 wp = modelMatrix * instanceMatrix * vec4(position * puff, 1.0);',
    '  vec3 cb = (modelMatrix * vec4(aCloud.xyz, 1.0)).xyz;',
    '  float size = aCloud.w;',
    '  vec3 ln = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);',
    '  vec3 gd = (wp.xyz - (cb + vec3(0.0, size * 0.22, 0.0))) / (vec3(1.0, 0.62, 1.0) * size);',
    '  vec3 n = normalize(mix(ln, normalize(gd), 0.55));',
    '  if (wp.y < cb.y) { wp.y = cb.y; n = normalize(vec3(n.x * 0.3, -1.0, n.z * 0.3)); }',
    '  vN = n; vW = wp.xyz; vTint = aTint; vH = (wp.y - cb.y) / size;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}',
  ].join('\n');
  const CLOUD_FS = [
    'uniform vec3 uLight; uniform vec3 uMid; uniform vec3 uShade; uniform vec3 uRim; uniform vec3 uSun; uniform float uVis; uniform float uBelow;',
    FOG_FS,
    'varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying float vH;',
    'void main(){',
    '  vec3 n = normalize(vN);',
    '  vec3 v = normalize(cameraPosition - vW);',
    '  float ndv = max(dot(n, v), 0.0);',
    '  float l = dot(n, uSun) * 0.6 + n.y * 0.3 + (vH - 0.3) * 0.35;',
    '  vec3 c = mix(uShade, uMid, smoothstep(-0.2, -0.1, l));',
    '  c = mix(c, uLight, smoothstep(0.18, 0.28, l));',
    '  c *= vTint;',
    '  float fres = pow(1.0 - ndv, 2.5);',
    '  c = mix(c, uRim, clamp(fres * smoothstep(-0.05, 0.45, dot(n, uSun)) * 0.75 + fres * pow(max(dot(-v, uSun), 0.0), 3.0) * 0.9, 0.0, 1.0));',
    '  c = applyFog(c, length(vW - cameraPosition));',
    '  float dd = length(vW - cameraPosition);',
    '  float grazing = smoothstep(0.03, 0.09, (vW.y - cameraPosition.y) / max(dd, 1.0));',
    '  float alpha = (1.0 - smoothstep(0.6, 0.98, 1.0 - ndv) * 0.85) * uVis * mix(1.0, grazing, uBelow);',
    '  gl_FragColor = vec4(c, alpha);',
    '}',
  ].join('\n');
  // Mer de nuages : nappe supérieure bosselée (géométrie) / plafond plat vu de dessous
  const DECK_VS = [
    'varying vec3 vN; varying vec3 vW; varying float vR; varying float vH;',
    'uniform vec3 uCenter; attribute float aH;',
    'void main(){',
    '  vH = aH;',
    '  vec4 wp = modelMatrix * vec4(position, 1.0);',
    '  vW = wp.xyz; vN = normalize(mat3(modelMatrix) * normal); vR = length(wp.xz - uCenter.xz);',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}',
  ].join('\n');
  const DECK_FS = [
    'uniform vec3 uLight; uniform vec3 uMid; uniform vec3 uShade; uniform vec3 uSun; uniform float uVis; uniform float uRD; uniform float uUnder;',
    FOG_FS,
    GLSL_NOISE,
    'varying vec3 vN; varying vec3 vW; varying float vR; varying float vH;',
    'void main(){',
    '  vec3 n = normalize(vN);',
    '  float nz = vn3(vW * 0.012) * 0.6 + vn3(vW * 0.035) * 0.4;',
    '  vec3 c;',
    '  float al = 1.0;',
    '  if (uUnder > 0.5) {',
    '    float gp = vn3(vW * 0.0011 + 3.0) * 0.6 + vn3(vW * 0.0037 + 7.0) * 0.3 + vn3(vW * 0.011) * 0.1;',
    '    float th = 0.46 + 0.1 * smoothstep(uRD * 0.04, uRD * 0.3, vR);',
    '    float fw = fwidth(gp) + 0.002;',
    '    al = smoothstep(th - fw, th + fw, gp) * (1.0 - smoothstep(uRD * 0.12, uRD * 0.32, vR)) * (1.0 - smoothstep(500.0, 1300.0, length(vW - cameraPosition)));',
    '    float e = smoothstep(th + 0.07, th + 0.015, gp);',
    '    c = mix(uMid, uShade, smoothstep(0.55, 0.62, nz + gp * 0.3));',
    '    c = mix(c, uLight, e);',
    '  } else {',
    '    float l = dot(n, uSun) * 0.7 + n.y * 0.3 + (vH - 0.35) * 0.5 + (nz - 0.5) * 0.15;',
    '    c = mix(uShade, uMid, smoothstep(-0.05, 0.35, l));',
    '    c = mix(c, uLight, smoothstep(0.38, 0.7, l));',
    '    c = mix(uShade * 0.92, c, smoothstep(0.02, 0.2, vH));',
    '    float rimL = pow(1.0 - max(dot(n, normalize(cameraPosition - vW)), 0.0), 3.0);',
    '    c = mix(c, uLight, rimL * 0.5);',
    '  }',
    '  float d = length(vW - cameraPosition);',
    '  c = applyFog(c, d);',
    '  float edge = smoothstep(uRD * 0.55, uRD, vR) * (1.0 - uUnder);',
    '  c = mix(c, uFogC, edge);',
    '  gl_FragColor = vec4(c, uVis * al * (1.0 - smoothstep(0.92, 1.0, vR / uRD)));',
    '}',
  ].join('\n');
  // Poussière / brume / braises autour de la caméra (boîte qui se replie : zéro CPU)
  const DUST_VS = [
    'uniform vec3 uCam; uniform float uBox; uniform float uSizeW; uniform float uProj; uniform float uTime; uniform float uMaxPx;',
    'attribute float aSeed;',
    'varying float vA; varying float vS;',
    'void main(){',
    '  vec3 base = position * uBox + vec3(0.0, -uTime * 0.0, 0.0);',
    '  vec3 w = uCam + mod(base - uCam + uBox * 0.5, uBox) - uBox * 0.5;',
    '  vec4 mv = viewMatrix * vec4(w, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float d = length(w - uCam);',
    '  vA = (1.0 - smoothstep(uBox * 0.3, uBox * 0.5, d)) * smoothstep(1.0, 4.0, d);',
    '  vS = aSeed;',
    '  gl_PointSize = clamp(uSizeW * (0.6 + aSeed * 0.8) * uProj / max(-mv.z, 0.5), 1.0, uMaxPx);',
    '}',
  ].join('\n');
  const DUST_FS = [
    'uniform vec3 uColor; uniform float uAlpha; uniform float uSoft;',
    'varying float vA; varying float vS;',
    'void main(){',
    '  float r = length(gl_PointCoord - 0.5) * 2.0;',
    '  float a = mix(1.0 - smoothstep(0.6, 1.0, r), pow(max(0.0, 1.0 - r), 1.6), uSoft);',
    '  gl_FragColor = vec4(uColor, a * vA * uAlpha * (0.6 + 0.4 * vS));',
    '}',
  ].join('\n');
  // Beacons (feux clignotants des satellites / de la base)
  const BEACON_VS = [
    'uniform float uTime; uniform float uPx;',
    'attribute vec3 aCol; attribute float aSeed;',
    'varying vec3 vC; varying float vB;',
    'void main(){',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float ph = fract(uTime * (0.6 + aSeed * 0.5) + aSeed * 7.0);',
    '  vB = ph < 0.18 ? 1.0 : 0.15;',
    '  vC = aCol;',
    '  gl_PointSize = clamp(2600.0 * uPx / max(-mv.z, 1.0), 3.0, 40.0) * (0.6 + 0.4 * vB);',
    '}',
  ].join('\n');
  const BEACON_FS = [
    'varying vec3 vC; varying float vB;',
    'void main(){',
    '  vec2 q = (gl_PointCoord - 0.5) * 2.0; float r = length(q);',
    '  float a = smoothstep(0.35, 0.1, r) + exp(-r * r * 6.0) * 0.6 * vB + (exp(-abs(q.x) * 25.0) + exp(-abs(q.y) * 25.0)) * (1.0 - r) * vB * 0.8;',
    '  gl_FragColor = vec4(mix(vC, vec3(1.0), smoothstep(0.25, 0.0, r)), clamp(a, 0.0, 1.0) * (0.35 + 0.65 * vB));',
    '}',
  ].join('\n');
  // traînée de météore enflammé (monde)
  const FIRE_VS = [
    'attribute float aT; attribute float aV; attribute float aA;',
    'varying float vT; varying float vV; varying float vA;',
    'void main(){ vT = aT; vV = aV; vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  ].join('\n');
  const FIRE_FS = [
    'varying float vT; varying float vV; varying float vA;',
    'void main(){',
    '  float w = 1.0 - smoothstep(0.2, 1.0, abs(vV));',
    '  float core = 1.0 - smoothstep(0.0, 0.45, abs(vV));',
    '  vec3 c = mix(vec3(0.95, 0.25, 0.25), vec3(1.0, 0.75, 0.25), vT);',
    '  c = mix(c, vec3(1.0, 1.0, 0.85), core * smoothstep(0.5, 1.0, vT));',
    '  gl_FragColor = vec4(c, w * pow(vT, 1.4) * vA);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Contexte (ressources libérées par dispose)
  // ---------------------------------------------------------------------------
  function makeCtx(quality) {
    const ctx = { hi: quality !== 'low', geoms: [], mats: [], texs: [], uTime: { value: 0 } };
    ctx.reg = (m) => { m.userData.noUnderwater = true; ctx.mats.push(m); return m; };
    ctx.geo = (g) => { ctx.geoms.push(g); return g; };
    ctx.toonVC = (opts) => ctx.reg(new THREE.MeshToonMaterial(Object.assign({ color: 0xffffff, vertexColors: true, gradientMap: TT.toonGradient() }, opts || {})));
    ctx.ink = () => ctx.reg(new THREE.MeshBasicMaterial({ color: TT.PALETTE.ink, side: THREE.BackSide }));
    ctx.shader = (o) => ctx.reg(new THREE.ShaderMaterial(o));
    ctx.matVC = ctx.toonVC();
    ctx.matInk = ctx.ink();
    ctx.dispose = () => {
      for (const g of ctx.geoms) g.dispose();
      for (const m of ctx.mats) m.dispose();
      for (const t of ctx.texs) t.dispose();
      ctx.geoms.length = ctx.mats.length = ctx.texs.length = 0;
    };
    return ctx;
  }
  // Mesh fusionné + coque d'encre
  function inked(ctx, parts, t, mat) {
    const g = ctx.geo(merge(parts));
    const m = new THREE.Mesh(g, mat || ctx.matVC);
    if (t > 0) {
      const h = new THREE.Mesh(ctx.geo(hullGeom(g, t)), ctx.matInk);
      h.renderOrder = -1;
      h.userData.isOutline = true;
      m.add(h);
    }
    return m;
  }

  // matériaux instanciés qui tournent sur eux-mêmes (attribut aSpin = axe xyz, vitesse w) + encre extrudée en shader
  const SPIN_GLSL = 'attribute vec4 aSpin; uniform float uTime;\n' +
    'vec3 spinV(vec3 v, vec3 ax, float a){ float c = cos(a), s = sin(a); return v * c + cross(ax, v) * s + ax * dot(ax, v) * (1.0 - c); }\n';
  function spinToon(ctx) {
    const m = ctx.toonVC();
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = ctx.uTime;
      sh.vertexShader = SPIN_GLSL + sh.vertexShader
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = spinV(vec3(normal), aSpin.xyz, uTime * aSpin.w);')
        .replace('#include <begin_vertex>', 'vec3 transformed = spinV(vec3(position), aSpin.xyz, uTime * aSpin.w);');
    };
    m.customProgramCacheKey = () => 'ttspace-spin-toon';
    return m;
  }
  function spinInk(ctx, k, tMin, tMax) {
    const m = ctx.reg(new THREE.MeshBasicMaterial({ color: TT.PALETTE.ink, side: THREE.BackSide }));
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = ctx.uTime;
      sh.vertexShader = SPIN_GLSL + 'attribute vec3 aHullN;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', [
          'float scI = length(instanceMatrix[0].xyz);',
          'float thI = clamp(' + k.toFixed(4) + ' * scI, ' + tMin.toFixed(3) + ', ' + tMax.toFixed(3) + ') / scI;',
          'vec3 transformed = spinV(position + aHullN * thI, aSpin.xyz, uTime * aSpin.w);',
        ].join('\n'));
    };
    m.customProgramCacheKey = () => 'ttspace-spin-ink-' + k + tMin + tMax;
    return m;
  }

  // ---------------------------------------------------------------------------
  // Chemin : rééchantillonnage, projection
  // ---------------------------------------------------------------------------
  function buildPath(pts) {
    const m = pts.length;
    const cum = new Float64Array(m);
    for (let i = 1; i < m; i++) cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    const L = Math.max(1, cum[m - 1]);
    const n = Math.max(2, Math.ceil(L / 4) + 1);
    const xs = new Float32Array(n), ys = new Float32Array(n), zs = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = (L * i) / (n - 1);
      while (j < m - 2 && cum[j + 1] < s) j++;
      const seg = cum[j + 1] - cum[j] || 1;
      const f = clamp((s - cum[j]) / seg, 0, 1);
      const a = pts[j], b = pts[Math.min(m - 1, j + 1)];
      xs[i] = lerp(a.x, b.x, f); ys[i] = lerp(a.y, b.y, f); zs[i] = lerp(a.z, b.z, f);
    }
    return { n, L, step: L / (n - 1), xs, ys, zs };
  }
  function pathAt(P, s, out) {
    const u = clamp(s / P.step, 0, P.n - 1.0001);
    const i = Math.floor(u), f = u - i;
    out.set(lerp(P.xs[i], P.xs[i + 1], f), lerp(P.ys[i], P.ys[i + 1], f), lerp(P.zs[i], P.zs[i + 1], f));
    return out;
  }
  // projection sur les segments [i0, i1) → abscisse s ; P.d2 = distance² au plus proche
  function projectPath(P, x, y, z, i0, i1) {
    i0 = Math.max(0, i0 | 0); i1 = Math.min(P.n - 1, i1 | 0);
    let best = Infinity, bs = 0;
    const xs = P.xs, ys = P.ys, zs = P.zs;
    for (let i = i0; i < i1; i++) {
      const ax = xs[i], ay = ys[i], az = zs[i];
      const dx = xs[i + 1] - ax, dy = ys[i + 1] - ay, dz = zs[i + 1] - az;
      const l2 = dx * dx + dy * dy + dz * dz || 1;
      let t = ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + dx * t - x, ey = ay + dy * t - y, ez = az + dz * t - z;
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 < best) { best = d2; bs = (i + t) * P.step; }
    }
    P.d2 = best;
    return bs;
  }
  // distance minimale (échantillons) — construction uniquement
  function distPath(P, x, y, z, i0, i1) {
    i0 = i0 === undefined ? 0 : Math.max(0, i0 | 0); i1 = i1 === undefined ? P.n : Math.min(P.n, i1 | 0);
    let best = Infinity;
    for (let i = i0; i < i1; i++) {
      const dx = P.xs[i] - x, dy = P.ys[i] - y, dz = P.zs[i] - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  }

  // images-clés lissées
  function kf(K, V, k) {
    if (k <= K[0]) return V[0];
    for (let i = 1; i < K.length; i++) {
      if (k <= K[i]) { const t = (k - K[i - 1]) / (K[i] - K[i - 1]); return V[i - 1] + (V[i] - V[i - 1]) * t * t * (3 - 2 * t); }
    }
    return V[V.length - 1];
  }
  const EARTH_TH_K = [0, 0.1, 0.3, 0.45, 0.58, 0.68, 0.76, 0.82];
  const EARTH_TH_V = [6.5, 8, 11.5, 17, 28, 50, 76, 87];
  const EARTH_EL_K = [0, 0.08, 0.3, 0.5, 0.64, 0.76, 0.84];
  const EARTH_EL_V = [6, 2.5, -14, -26, -45, -80, -90];

  // ---------------------------------------------------------------------------
  // BUILD
  // ---------------------------------------------------------------------------
  function build(scene, opts) {
    opts = opts || {};
    const pts = opts.path;
    if (!pts || pts.length < 2) throw new Error('TT.Space.build : opts.path requis');
    const quality = opts.quality === 'low' ? 'low' : 'high';
    const ctx = makeCtx(quality);
    const hi = ctx.hi;
    const seed = opts.seed == null ? 1 : opts.seed;
    const rand = TT.rng(seed * 7919 + 13);
    const P = buildPath(pts);
    const L = P.L;
    const pxRatio = opts.pixelRatio || Math.min(window.devicePixelRatio || 1, 2);
    const t0 = performance.now();

    const root = new THREE.Group(); root.name = 'space';
    const skyG = new THREE.Group(); skyG.name = 'space.sky';
    root.add(skyG);
    scene.add(root);

    // repère global : F = direction horizontale départ → arrivée
    const sx0 = P.xs[0], sy0 = P.ys[0], sz0 = P.zs[0];
    const ex = P.xs[P.n - 1], ey = P.ys[P.n - 1], ez = P.zs[P.n - 1];
    const F = new V3(ex - sx0, 0, ez - sz0);
    if (F.length() < L * 0.15) { const i = Math.min(P.n - 1, 30); F.set(P.xs[i] - sx0, 0, P.zs[i] - sz0); }
    if (F.lengthSq() < 1e-6) F.set(0, 0, -1);
    F.normalize();
    const RT = new V3(-F.z, 0, F.x);
    const UP = new V3(0, 1, 0);
    const frameDir = (az, el, out) => {
      const ce = Math.cos(el * DEG), se = Math.sin(el * DEG), ca = Math.cos(az * DEG), sa = Math.sin(az * DEG);
      return out.set(F.x * ce * ca + RT.x * ce * sa, se, F.z * ce * ca + RT.z * ce * sa).normalize();
    };
    const sAtK = (k) => clamp(k, 0, 1) * L;
    const yAtK = (k) => pathAt(P, sAtK(k), _p).y;

    const SUN_DIR = frameDir(-128, 34, new V3());
    const SUN_K = [0, 0.62, 0.76, 0.86, 0.96], SUN_AZV = [-128, -128, -78, -96, -118], SUN_ELV = [34, 34, 17, 30, 42];
    // repère « cap » (lissé) : soleil, planètes et Terre restent du bon côté même si le toboggan tourne
    const hDir = (fx, fz, az, el, out) => {
      const ce = Math.cos(el * DEG), se = Math.sin(el * DEG), ca = Math.cos(az * DEG), sa = Math.sin(az * DEG);
      return out.set(fx * ce * ca - fz * ce * sa, se, fz * ce * ca + fx * ce * sa).normalize();
    };
    const inkNdv = (sinTh, projH, px) => { const w = Math.min(0.5, px / Math.max(1, sinTh * projH)); return Math.sqrt(1 - (1 - w) * (1 - w)); };
    const fogC = new THREE.Color(0x050818);
    const myFog = new THREE.Fog(fogC.getHex(), 1e5, 2e5);
    const myBg = new THREE.Color(0x050818);
    const prevFog = scene.fog, prevBg = scene.background;
    scene.fog = myFog;
    scene.background = myBg;
    const fogU = { uFogC: { value: myFog.color }, uFogN: { value: 1e5 }, uFogF: { value: 2e5 } };

    const stats = { drawables: 0 };
    const shared = { time: { value: 0 } };

    // =========================================================================
    // 1) CIEL « À L'INFINI »
    // =========================================================================
    const domeMat = ctx.shader({
      uniforms: {
        uTop: { value: new THREE.Color(0x0b1236) }, uBot: { value: new THREE.Color(0x020309) },
        uMW1: { value: new THREE.Color(0x2b2f6a) }, uMW2: { value: new THREE.Color(0x6a4a8c) }, uMWC: { value: new THREE.Color(0x9a90c0) },
        uMWN: { value: frameDir(20, 62, new V3()) },
        uNeb1: { value: new THREE.Color(0x8a2a66) }, uNeb2: { value: new THREE.Color(0x15707e) },
        uNebD1: { value: frameDir(55, 30, new V3()) }, uNebD2: { value: frameDir(-70, 45, new V3()) },
        uOct: { value: hi ? 4 : 3 },
      },
      vertexShader: SKY_VS, fragmentShader: SPACE_DOME_FS, side: THREE.BackSide, depthWrite: false, fog: false,
    });
    const dome = new THREE.Mesh(ctx.geo(new THREE.SphereGeometry(1500, 32, 16)), domeMat);
    dome.renderOrder = -1000; dome.frustumCulled = false; dome.name = 'space.dome';
    skyG.add(dome);

    // étoiles
    const mwN = domeMat.uniforms.uMWN.value;
    const mwA = new V3().crossVectors(mwN, UP).normalize();
    if (mwA.lengthSq() < 0.5) mwA.set(1, 0, 0);
    const mwB = new V3().crossVectors(mwN, mwA).normalize();
    const STAR_COLS = [0xdfe8ff, 0xdfe8ff, 0xffffff, 0x9ec4ff, 0xfff0b0, 0xffbe88, 0xff9ad0, 0xa8ffe8];
    function starCloud(n, sizeFn, bandFrac) {
      const pos = new Float32Array(n * 3), size = new Float32Array(n), col = new Float32Array(n * 3), sd = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let x, y, z;
        if (rand() < bandFrac) {
          const a = rand() * TAU, g = ((rand() + rand() + rand()) / 3 - 0.5) * 0.5;
          x = mwA.x * Math.cos(a) + mwB.x * Math.sin(a) + mwN.x * g;
          y = mwA.y * Math.cos(a) + mwB.y * Math.sin(a) + mwN.y * g;
          z = mwA.z * Math.cos(a) + mwB.z * Math.sin(a) + mwN.z * g;
        } else {
          const u = rand() * 2 - 1, a = rand() * TAU, r = Math.sqrt(1 - u * u);
          x = r * Math.cos(a); y = u; z = r * Math.sin(a);
        }
        const l = Math.hypot(x, y, z) || 1;
        pos[i * 3] = (x / l) * 1000; pos[i * 3 + 1] = (y / l) * 1000; pos[i * 3 + 2] = (z / l) * 1000;
        size[i] = sizeFn();
        const r = rand();
        _col.setHex(STAR_COLS[r < 0.6 ? (i % 3) : 3 + Math.floor(rand() * 5)]);
        col[i * 3] = _col.r; col[i * 3 + 1] = _col.g; col[i * 3 + 2] = _col.b;
        sd[i] = rand();
      }
      const g = ctx.geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
      g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
      return g;
    }
    const starU = { uTime: shared.time, uPx: { value: pxRatio }, uAlpha: { value: 1 } };
    const starsDim = new THREE.Points(starCloud(hi ? 6500 : 2800, () => 1.1 + Math.pow(rand(), 3) * 2.6, 0.45),
      ctx.shader({ uniforms: starU, vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    starsDim.renderOrder = -990; starsDim.frustumCulled = false;
    const starsBright = new THREE.Points(starCloud(hi ? 170 : 90, () => 7 + Math.pow(rand(), 2) * 14, 0.25),
      ctx.shader({ uniforms: starU, vertexShader: STAR_VS, fragmentShader: SPARKLE_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    starsBright.renderOrder = -989; starsBright.frustumCulled = false;
    skyG.add(starsDim, starsBright);

    // étoiles filantes : rubans sur la sphère r=900 centrée caméra
    const NSS = hi ? 10 : 6;
    const ssPos = new Float32Array(NSS * 12), ssT = new Float32Array(NSS * 4), ssV = new Float32Array(NSS * 4), ssA = new Float32Array(NSS * 4);
    const ssIdx = [];
    for (let i = 0; i < NSS; i++) {
      ssT.set([0, 0, 1, 1], i * 4); ssV.set([-1, 1, -1, 1], i * 4);
      const b = i * 4; ssIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    const ssGeo = ctx.geo(new THREE.BufferGeometry());
    ssGeo.setAttribute('position', new THREE.BufferAttribute(ssPos, 3).setUsage(THREE.DynamicDrawUsage));
    ssGeo.setAttribute('aT', new THREE.BufferAttribute(ssT, 1));
    ssGeo.setAttribute('aV', new THREE.BufferAttribute(ssV, 1));
    ssGeo.setAttribute('aA', new THREE.BufferAttribute(ssA, 1).setUsage(THREE.DynamicDrawUsage));
    ssGeo.setIndex(ssIdx);
    const streaks = new THREE.Mesh(ssGeo, ctx.shader({
      uniforms: { uTail: { value: new THREE.Color(0x5a8cff) }, uHead: { value: new THREE.Color(0xfffbe8) } },
      vertexShader: STREAK_VS, fragmentShader: STREAK_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
    }));
    streaks.renderOrder = -987; streaks.frustumCulled = false;
    skyG.add(streaks);
    const SS = [];
    for (let i = 0; i < NSS; i++) SS.push({ on: false, t: 0, dur: 1, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, ang: 0, len: 0, w: 1 });

    // Soleil
    const sunU = { uDir: { value: SUN_DIR }, uSize: { value: 900 * Math.tan(15 * DEG) }, uTime: shared.time, uAlpha: { value: 1 }, uGlow: { value: new THREE.Color(0xffd890) } };
    const sunMesh = new THREE.Mesh(ctx.geo(new THREE.PlaneGeometry(2, 2)), ctx.shader({
      uniforms: sunU, vertexShader: SUN_VS, fragmentShader: SUN_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    }));
    sunMesh.renderOrder = -986; sunMesh.frustumCulled = false;
    skyG.add(sunMesh);

    // planètes
    const planetGeo = ctx.geo(new THREE.SphereGeometry(1, hi ? 48 : 32, hi ? 32 : 20));
    const mkPlanet = (kind, a, b, c, ro) => {
      const m = new THREE.Mesh(planetGeo, ctx.shader({
        uniforms: {
          uSun: { value: SUN_DIR }, uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, uC: { value: new THREE.Color(c) },
          uInkC: { value: new THREE.Color(0x14102a) }, uInk: { value: 0.1 }, uAlpha: { value: 1 }, uKind: { value: kind },
        },
        vertexShader: SKY_VS, fragmentShader: PLANET_FS, transparent: true, depthWrite: false, fog: false,
      }));
      m.renderOrder = ro; m.frustumCulled = false;
      skyG.add(m);
      return m;
    };
    const saturn = mkPlanet(0, 0xf1d39a, 0xd9a868, 0xe9c58a, -982);
    saturn.rotation.set(0.35, 0, 0.42);
    const ring = new THREE.Mesh(ctx.geo(new THREE.RingGeometry(1.2, 2.35, hi ? 96 : 64, 1)), ctx.shader({
      uniforms: {
        uSun: { value: SUN_DIR }, uPC: { value: new V3() }, uPR: { value: 1 }, uAlpha: { value: 1 },
        uA: { value: new THREE.Color(0xc9a77a) }, uB: { value: new THREE.Color(0xf5e2b8) },
      },
      vertexShader: SKY_VS, fragmentShader: RING_FS, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    }));
    ring.renderOrder = -981; ring.frustumCulled = false;
    ring.rotation.x = -PI / 2;
    saturn.add(ring);
    const mars = mkPlanet(1, 0xe0663a, 0xa8412c, 0xfff0ea, -983);
    mars.rotation.set(0.2, 0, 0.1);

    // dôme d'atmosphère (apparaît à l'entrée)
    const airMat = ctx.shader({
      uniforms: {
        uZen: { value: new THREE.Color(0x0b1d5c) }, uMid: { value: new THREE.Color(0x3a6fd0) }, uHor: { value: new THREE.Color(0xbfe6f5) },
        uGlowC: { value: new THREE.Color(0xff9a6a) }, uSun: { value: SUN_DIR }, uSunC: { value: new THREE.Color(0xfff2c8) },
        uA: { value: 0 }, uGlow: { value: 0 },
      },
      vertexShader: SKY_VS, fragmentShader: AIR_FS, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    });
    const airDome = new THREE.Mesh(ctx.geo(new THREE.SphereGeometry(1400, 32, 16)), airMat);
    airDome.renderOrder = -975; airDome.frustumCulled = false; airDome.visible = false;
    skyG.add(airDome);

    // Terre
    const earthG = new THREE.Group(); earthG.name = 'space.earth';
    skyG.add(earthG);
    const earthGeo = ctx.geo(new THREE.SphereGeometry(1, hi ? 128 : 72, hi ? 80 : 48));
    const hazeC = new THREE.Color(0xbfe6f5);
    const earthMat = ctx.shader({
      uniforms: { uSun: { value: SUN_DIR }, uAlpha: { value: 1 }, uHaze: { value: 0 }, uHazeC: { value: hazeC }, uRimC: { value: new THREE.Color(0x8fd4ff) }, uInk: { value: 0.05 }, uOct: { value: hi ? 6 : 4 } },
      vertexShader: SKY_VS, fragmentShader: EARTH_FS, transparent: true, depthWrite: false, fog: false, extensions: { derivatives: true },
    });
    const earth = new THREE.Mesh(earthGeo, earthMat);
    earth.renderOrder = -971; earth.frustumCulled = false;
    const earthSpin = new THREE.Group();
    earthSpin.add(earth);
    earthG.add(earthSpin);
    const cloudsMat = ctx.shader({
      uniforms: { uSun: { value: SUN_DIR }, uAlpha: { value: 1 }, uHaze: { value: 0 }, uHazeC: { value: hazeC }, uOct: { value: hi ? 5 : 3 }, uCover: { value: 0 } },
      vertexShader: SKY_VS, fragmentShader: EARTH_CLOUD_FS, transparent: true, depthWrite: false, fog: false, extensions: { derivatives: true },
    });
    const eClouds = new THREE.Mesh(earthGeo, cloudsMat);
    eClouds.renderOrder = -970; eClouds.frustumCulled = false; eClouds.scale.setScalar(1.012);
    earthSpin.add(eClouds);
    const haloU = {
      uC: { value: new V3() }, uR: { value: 1 }, uRh: { value: 1.1 }, uCol1: { value: new THREE.Color(0xd8f6ff) }, uCol2: { value: new THREE.Color(0x3a8cff) },
      uSun: { value: SUN_DIR }, uAlpha: { value: 1 },
    };
    const halo = new THREE.Mesh(ctx.geo(new THREE.SphereGeometry(1, 48, 24)), ctx.shader({
      uniforms: haloU, vertexShader: SKY_VS, fragmentShader: HALO_FS, side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    }));
    halo.renderOrder = -972; halo.frustumCulled = false;
    earthG.add(halo);
    const earthTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.41, 0.3, 0.2));
    const earthAxis = new V3(0, 1, 0);

    // =========================================================================
    // 2) LUNE
    // =========================================================================
    const moonG = new THREE.Group(); moonG.name = 'space.moon';
    root.add(moonG);
    // direction initiale du toboggan
    const F0 = new V3();
    {
      const i = Math.min(P.n - 1, Math.max(3, Math.round(120 / P.step)));
      F0.set(P.xs[i] - sx0, 0, P.zs[i] - sz0);
      if (F0.lengthSq() < 1e-4) F0.copy(F);
      F0.normalize();
    }
    const S0 = new V3(-F0.z, 0, F0.x); // droite au départ
    let Rm = 0, Cx = 0, Cy = 0, Cz = 0;
    {
      const radii = [opts.moonRadius || 720, 560, 440, 340, 260];
      search: for (const R of radii) {
        for (const af of [0.16, 0.26, 0.4, 0.55, 0.75]) {
          const a = af * R;
          const cx = sx0 - F0.x * a, cz = sz0 - F0.z * a, cy = sy0 - 3 - Math.sqrt(R * R - a * a);
          let ok = true;
          for (let i = 0; i < P.n; i += 2) {
            const dx = P.xs[i] - cx, dz = P.zs[i] - cz, dy = P.ys[i] - cy;
            const d3 = Math.hypot(dx, dy, dz);
            if (d3 >= R + 45) continue;
            const r = Math.hypot(dx, dz);
            if (r < R * 0.93 && P.ys[i] >= cy + Math.sqrt(R * R - r * r) - 30) continue;
            ok = false; break;
          }
          if (ok) { Rm = R; Cx = cx; Cy = cy; Cz = cz; break search; }
        }
      }
      if (!Rm) { Rm = 260; const a = 0.75 * Rm; Cx = sx0 - F0.x * a; Cz = sz0 - F0.z * a; Cy = sy0 - 3 - Math.sqrt(Rm * Rm - a * a); }
    }
    // échantillons de chemin au-dessus de la Lune (pour creuser la tranchée)
    const carve = [];
    for (let i = 0; i < P.n; i++) {
      const r = Math.hypot(P.xs[i] - Cx, P.zs[i] - Cz);
      if (r < Rm * 1.05 && P.ys[i] > Cy - Rm * 0.2) carve.push(P.xs[i], P.ys[i], P.zs[i]);
    }
    // cratères + aires aplanies
    const pads = [];
    const padAt = (fx, sx, r) => { // position relative au départ : fx mètres devant, sx à droite
      let x = sx0 + F0.x * fx + S0.x * sx, z = sz0 + F0.z * fx + S0.z * sx;
      // garder le couloir libre
      for (let it = 0; it < 12 && distPath(P, x, sy0, z, 0, Math.min(P.n, 200)) < 40 + r * 0.6; it++) { x += S0.x * Math.sign(sx || 1) * 8; z += S0.z * Math.sign(sx || 1) * 8; }
      const p = { x, z, r, d: 0 };
      pads.push(p);
      return p;
    };
    const padBase = padAt(70, -95, 34);
    const padRover = padAt(115, 80, 22);
    const padFlag = padAt(28, 50, 10);
    const craters = [];
    {
      const nC = hi ? 130 : 70;
      // direction du départ vue du centre
      const d0x = (sx0 - Cx) / Rm, d0y = (sy0 - Cy) / Rm, d0z = (sz0 - Cz) / Rm, d0l = Math.hypot(d0x, d0y, d0z);
      for (let tries = 0; craters.length < nC && tries < nC * 30; tries++) {
        let dx, dy, dz, r;
        if (craters.length < nC * 0.45) { // petits cratères autour du départ
          const a = rand() * TAU, ang = (25 + rand() * 380) / Rm;
          const ux = d0x / d0l, uy = d0y / d0l, uz = d0z / d0l;
          let tx = -uz, tz = ux; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
          const bx = uy * tz, by = uz * tx - ux * tz, bz = -uy * tx;
          dx = ux * Math.cos(ang) + (tx * Math.cos(a) + bx * Math.sin(a)) * Math.sin(ang);
          dy = uy * Math.cos(ang) + by * Math.sin(a) * Math.sin(ang);
          dz = uz * Math.cos(ang) + (tz * Math.cos(a) + bz * Math.sin(a)) * Math.sin(ang);
          r = 8 + Math.pow(rand(), 1.5) * 26;
        } else {
          const phi = Math.pow(rand(), 0.8) * 70 * DEG, th = rand() * TAU;
          dx = Math.sin(phi) * Math.cos(th); dy = Math.cos(phi); dz = Math.sin(phi) * Math.sin(th);
          r = rand() < 0.15 ? 60 + rand() * 90 : 14 + Math.pow(rand(), 2) * 45;
        }
        const wx = Cx + dx * Rm, wy = Cy + dy * Rm, wz = Cz + dz * Rm;
        let bad = false;
        for (let i = 0; i < carve.length; i += 3) {
          if (Math.hypot(carve[i] - wx, carve[i + 2] - wz) < r * 1.05 + 14) { bad = true; break; }
        }
        for (const c of craters) if (Math.hypot(c.dx - dx, c.dy - dy, c.dz - dz) * Rm < (c.r + r) * 0.7) bad = true;
        for (const p of pads) if (Math.hypot(p.x - wx, p.z - wz) < r * 1.3 + p.r + 10) bad = true;
        if (bad) continue;
        craters.push({ dx, dy, dz, r });
      }
    }
    function moonDisp(dx, dy, dz) {
      let d = fbm3(dx * 9, dy * 9, dz * 9, 3) * 6 + vnoise3(dx * 40, dy * 40, dz * 40) * 1.2;
      let cr = 0;
      for (let i = 0; i < craters.length; i++) {
        const c = craters[i];
        const ex = dx - c.dx, ey = dy - c.dy, ez = dz - c.dz;
        const dd = Math.sqrt(ex * ex + ey * ey + ez * ez) * Rm;
        if (dd > c.r * 1.8) continue;
        const x = dd / c.r;
        let h = 0.075 * c.r * Math.exp(-((x - 1) / 0.22) * ((x - 1) / 0.22));
        if (x < 1) h += -0.24 * c.r * (1 - x * x) * (x < 0.45 ? 0.75 + 0.25 * (x / 0.45) : 1);
        d += h;
        if (x < 1.0) cr = Math.max(cr, x > 0.72 ? 2 : 1 - x);
        else if (x < 1.3 && cr < 0.01) cr = -1;
      }
      moonDisp.crater = cr;
      return d;
    }
    for (const p of pads) {
      const rx = (p.x - Cx) / Rm, rz = (p.z - Cz) / Rm, ry = Math.sqrt(Math.max(0, 1 - rx * rx - rz * rz));
      p.d = moonDisp(rx, ry, rz);
    }
    // position de surface pour une direction (avec aplanissement + tranchée sous le chemin)
    const moonOut = { x: 0, y: 0, z: 0, carved: 0, crater: 0, pad: 0 };
    function moonSurf(dx, dy, dz) {
      let d = moonDisp(dx, dy, dz);
      moonOut.crater = moonDisp.crater;
      let wx = Cx + dx * (Rm + d), wz = Cz + dz * (Rm + d);
      let padF = 0;
      for (const p of pads) {
        const dd = Math.hypot(wx - p.x, wz - p.z);
        const f = 1 - sstep(p.r * 0.75, p.r * 1.6, dd);
        if (f > padF) { padF = f; d = lerp(d, p.d, f); }
      }
      moonOut.pad = padF;
      wx = Cx + dx * (Rm + d); wz = Cz + dz * (Rm + d);
      let wy = Cy + dy * (Rm + d);
      moonOut.carved = 0;
      if (dy > -0.1) {
        let cap = Infinity;
        for (let i = 0; i < carve.length; i += 3) {
          const dh = Math.hypot(carve[i] - wx, carve[i + 2] - wz);
          if (dh > 160) continue;
          const c = carve[i + 1] - 3.5 + Math.max(0, dh - 16) * 1.25;
          if (c < cap) cap = c;
        }
        if (wy > cap) { moonOut.carved = wy - cap; wy = cap; }
      }
      moonOut.x = wx; moonOut.y = wy; moonOut.z = wz;
      return moonOut;
    }
    // maillage de la Lune : grille polaire autour de l'axe vertical, dense au sommet
    {
      const NR = hi ? 124 : 72, NSg = hi ? 210 : 128;
      const pos = new Float32Array((NR + 1) * NSg * 3), col = new Float32Array((NR + 1) * NSg * 3);
      const cHigh = new THREE.Color(0xbdbdcc), cMar = new THREE.Color(0x8e8cae), cFloor = new THREE.Color(0x7e7ca4), cRim = new THREE.Color(0xe6e6f0), cInk = new THREE.Color(0x524e7c);
      const cUnder = new THREE.Color(0x8888a0), cTrench = new THREE.Color(0xb0aec0);
      for (let i = 0; i <= NR; i++) {
        const u = i / NR;
        const phi = u < 0.7 ? 0.5 * PI * u * u : 0.245 * PI + (u - 0.7) / 0.3 * 0.755 * PI;
        for (let j = 0; j < NSg; j++) {
          const th = (j / NSg) * TAU;
          const dx = Math.sin(phi) * Math.cos(th), dy = Math.cos(phi), dz = Math.sin(phi) * Math.sin(th);
          const o = moonSurf(dx, dy, dz);
          const k = (i * NSg + j) * 3;
          pos[k] = o.x - Cx; pos[k + 1] = o.y - Cy; pos[k + 2] = o.z - Cz;
          const mar = sstep(0.1, 0.3, fbm3(dx * 3 + 5, dy * 3, dz * 3, 2));
          _col.copy(cHigh).lerp(cMar, mar * 0.8);
          if (o.crater > 1.5) _col.lerp(cInk, 0.8);
          else if (o.crater < -0.5) _col.lerp(cRim, 0.7);
          else if (o.crater > 0) _col.lerp(cFloor, sstep(0.05, 0.3, o.crater));
          const rimN = vnoise3(dx * 60, dy * 60, dz * 60);
          _col.lerp(cRim, clamp(rimN * 0.3, 0, 0.3));
          if (o.carved > 0.5) _col.lerp(cTrench, sstep(0.5, 6, o.carved));
          if (dy < 0.2) _col.lerp(cUnder, sstep(0.2, -0.3, dy));
          _col.multiplyScalar(COLK);
          col[k] = _col.r; col[k + 1] = _col.g; col[k + 2] = _col.b;
        }
      }
      const idx = [];
      for (let i = 0; i < NR; i++) for (let j = 0; j < NSg; j++) {
        const a = i * NSg + j, b = i * NSg + ((j + 1) % NSg), c = (i + 1) * NSg + j, d = (i + 1) * NSg + ((j + 1) % NSg);
        idx.push(a, b, c, b, d, c);
      }
      const g = ctx.geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const moonMesh = new THREE.Mesh(g, ctx.matVC);
      moonMesh.position.set(Cx, Cy, Cz);
      moonMesh.name = 'space.moonGround';
      moonG.add(moonMesh);
    }
    const moonY = (x, z) => {
      const rx = (x - Cx) / Rm, rz = (z - Cz) / Rm, q = 1 - rx * rx - rz * rz;
      if (q <= 0.02) return null;
      return moonSurf(rx, Math.sqrt(q), rz).y;
    };

    // ---------- roches (Lune) + astéroïdes : 3 formes instanciées, rotation en shader ----------
    const rockShapes = [];
    for (let s = 0; s < 3; s++) {
      const g = new THREE.IcosahedronGeometry(1, s === 2 ? 2 : 1);
      const p = g.attributes.position;
      const ns = s * 31.7;
      for (let i = 0; i < p.count; i++) {
        _p.fromBufferAttribute(p, i);
        const n = 1 + fbm3(_p.x * 1.3 + ns, _p.y * 1.3, _p.z * 1.3, 3) * 0.42 + (s === 1 ? -0.15 * Math.abs(_p.y) : 0);
        _p.multiplyScalar(n);
        if (s === 0) _p.x *= 1.35;
        p.setXYZ(i, _p.x, _p.y, _p.z);
      }
      g.computeVertexNormals();
      const gf = paintBy(g, (x, y, z, nx, ny, nz, o) => {
        const v = 0.82 + vnoise3(x * 2.5 + ns, y * 2.5, z * 2.5) * 0.2;
        const crater = vnoise3(x * 3.3 + 50, y * 3.3, z * 3.3) > 0.45 ? 0.72 : 1;
        o.setScalar(v * crater * 0.5);
      });
      g.dispose();
      gf.setAttribute('aHullN', new THREE.BufferAttribute(avgNormals(gf), 3));
      gf.computeBoundingSphere();
      rockShapes.push(ctx.geo(gf));
    }
    const rockList = [[], [], []]; // {x,y,z,r,sx,sy,sz,rx,ry,rz,ax,ay,az,w,col,kind}
    const addRock = (x, y, z, r, col, spin) => {
      const k = Math.floor(rand() * 3);
      const ax = rand() - 0.5, ay = rand() - 0.5, az = rand() - 0.5, al = Math.hypot(ax, ay, az) || 1;
      rockList[k].push({ x, y, z, r, sy: 0.7 + rand() * 0.5, rx: rand() * TAU, ry: rand() * TAU, rz: rand() * TAU,
        ax: ax / al, ay: ay / al, az: az / al, w: spin ? (0.05 + rand() * 0.25) * (rand() < 0.5 ? -1 : 1) / Math.sqrt(Math.max(1, r / 8)) : 0, col });
    };
    // roches lunaires
    {
      const nR = hi ? 150 : 70;
      for (let tries = 0, c = 0; c < nR && tries < nR * 20; tries++) {
        const fx = -150 + rand() * 600, sx = (rand() - 0.5) * 700;
        const x = sx0 + F0.x * fx + S0.x * sx, z = sz0 + F0.z * fx + S0.z * sx;
        const big = rand() < 0.1;
        const r = big ? 4 + rand() * 7 : 0.5 + Math.pow(rand(), 2) * 3.5;
        const y = moonY(x, z);
        if (y === null) continue;
        if (distPath(P, x, y, z, 0, Math.round(900 / P.step)) < 30 + r) continue;
        let bad = false;
        for (const p of pads) if (Math.hypot(p.x - x, p.z - z) < p.r + r) bad = true;
        if (bad) continue;
        const g = 0.85 + rand() * 0.25;
        addRock(x, y - r * 0.3, z, r, [g, g, g * 1.08], false);
        c++;
      }
    }
    // astéroïdes : k 0.08–0.66, couloir libre ±40 m
    const ASTEROID_COLS = [[0.78, 0.5, 0.34], [0.58, 0.44, 0.8], [0.86, 0.52, 0.3], [0.42, 0.62, 0.72], [0.84, 0.7, 0.48], [0.78, 0.46, 0.58], [0.62, 0.6, 0.7]];
    const _t1 = new V3(), _t2 = new V3(), _t3 = new V3(), _t4 = new V3(), _t5 = new V3();
    const tangentAt = (s, out) => {
      pathAt(P, s + 6, _t4); pathAt(P, s - 6, _t5);
      return out.subVectors(_t4, _t5).normalize();
    };
    const perpBasis = (T, A, B) => { // A, B ⟂ T
      A.crossVectors(T, UP);
      if (A.lengthSq() < 1e-4) A.set(1, 0, 0);
      A.normalize();
      B.crossVectors(A, T).normalize();
    };
    {
      const nA = hi ? 150 : 75;
      const _T = new V3(), _A = new V3(), _B = new V3();
      for (let tries = 0, c = 0; c < nA && tries < nA * 30; tries++) {
        const k = 0.12 + Math.pow(rand(), 0.9) * 0.54;
        const s = k * L;
        pathAt(P, s, _t1); tangentAt(s, _T); perpBasis(_T, _A, _B);
        const u = rand();
        let r, d;
        if (u < 0.3 && k > 0.15) { r = 3 + rand() * 18; d = r * 1.2 + 40 + 8 + rand() * 70; }
        else if (u < 0.78) { r = 6 + rand() * 40; d = r * 1.2 + 40 + 70 + rand() * 380; }
        else { r = 40 + rand() * 130; d = r + 500 + rand() * 900; }
        // près de la Lune : seulement sur les côtés / en dessous (on ne doit pas boucher la vue du départ)
        const a = k < 0.26 ? (rand() < 0.5 ? 0.1 - rand() * 1.4 : PI - 0.1 + rand() * 1.4) : rand() * TAU;
        const x = _t1.x + (_A.x * Math.cos(a) + _B.x * Math.sin(a)) * d + _T.x * (rand() - 0.5) * 60;
        const y = _t1.y + (_A.y * Math.cos(a) + _B.y * Math.sin(a)) * d;
        const z = _t1.z + (_A.z * Math.cos(a) + _B.z * Math.sin(a)) * d + _T.z * (rand() - 0.5) * 60;
        if (distPath(P, x, y, z) < r * 1.35 + 40) continue;
        if (Math.hypot(x - Cx, y - Cy, z - Cz) < Rm + r + 140) continue;
        if (y < yAtK(0.8) + 100) continue;
        // ciel de la Lune dégagé : rien qui flotte au-dessus de l'horizon lunaire près du départ
        { const hd = Math.hypot(x - sx0, z - sz0); if (hd < 2600 && (y + r - sy0) / Math.max(1, hd) > -0.2) continue; }
        const cc = ASTEROID_COLS[Math.floor(rand() * ASTEROID_COLS.length)];
        addRock(x, y, z, r, cc, true);
        c++;
      }
    }
    const rockMat = spinToon(ctx);
    const rockInk = spinInk(ctx, 0.022, 0.06, 1.4);
    const rockMeshes = [];
    for (let s = 0; s < 3; s++) {
      const list = rockList[s];
      if (!list.length) continue;
      const n = list.length;
      const g = rockShapes[s];
      const spin = new Float32Array(n * 4);
      const mesh = new THREE.InstancedMesh(g, rockMat, n);
      const ink = new THREE.InstancedMesh(g, rockInk, n);
      for (let i = 0; i < n; i++) {
        const o = list[i];
        _eu.set(o.rx, o.ry, o.rz); _q.setFromEuler(_eu);
        _m.compose(_p.set(o.x, o.y, o.z), _q, _sc.set(o.r, o.r * o.sy, o.r));
        mesh.setMatrixAt(i, _m);
        mesh.setColorAt(i, _col.setRGB(o.col[0], o.col[1], o.col[2]));
        spin[i * 4] = o.ax; spin[i * 4 + 1] = o.ay; spin[i * 4 + 2] = o.az; spin[i * 4 + 3] = o.w;
      }
      ink.instanceMatrix = mesh.instanceMatrix;
      g.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spin, 4));
      mesh.frustumCulled = false; ink.frustumCulled = false;
      ink.renderOrder = -1;
      root.add(mesh, ink);
      rockMeshes.push(mesh, ink);
    }

    // ---------- base lunaire ----------
    function yawToward(obj, tx, tz) { obj.rotation.y = Math.atan2(tx - obj.position.x, tz - obj.position.z); }
    {
      const parts = [];
      const W = 0xf2f4fa, GR = 0xa4aabd, BL = 0x7fe0ff, RD = 0xe8553f, OR = 0xff9a3a, GO = 0xf2c040, DK = 0x3a3f55;
      parts.push(paint(place(sph(9, 24, 12), 0, 0.8, 0), W));
      parts.push(paint(place(cyl(9.4, 9.8, 1.2, 24), 0, 0.6, 0), GR));
      parts.push(paint(place(new THREE.TorusGeometry(8.0, 0.55, 6, 28), 0, 4.6, 0, PI / 2, 0, 0), BL));
      parts.push(paint(place(box(3.2, 4.2, 3), 0, 2.3, 8.6), GR));
      parts.push(paint(place(box(2, 3, 0.4), 0, 2.2, 10.2), DK));
      parts.push(paint(place(sph(1.2, 10, 6), 0, 9.6, 0), RD));
      // module cylindrique
      parts.push(paint(place(cyl(3.6, 3.6, 16, 16), 17, 3.6, 0, 0, 0, PI / 2), W));
      for (const xx of [11, 17, 23]) parts.push(paint(place(cyl(3.75, 3.75, 0.9, 16), xx, 3.6, 0, 0, 0, PI / 2), xx === 17 ? RD : OR));
      parts.push(paint(place(sph(3.6, 14, 8), 25, 3.6, 0, 0, 0, PI / 2, 1, 1, 0.5), W));
      for (const xx of [13, 20]) parts.push(paint(place(cyl(1.0, 1.0, 0.4, 12), xx, 4.6, 3.55, PI / 2, 0, 0), BL));
      // pieds du module
      for (const xx of [12, 22]) for (const zz of [-2.5, 2.5]) parts.push(paint(place(cyl(0.3, 0.5, 1.6, 6), xx, 0.6, zz), GR));
      // tunnel + serre
      parts.push(paint(place(cyl(1.7, 1.7, 8, 12), -12, 1.8, 0, 0, 0, PI / 2), GR));
      parts.push(paint(place(sph(5.5, 18, 10, 0, TAU, 0, PI / 2), -19, 0.5, 0), 0xa8f0c8));
      parts.push(paint(place(cyl(5.8, 6.0, 1, 18), -19, 0.5, 0), GR));
      for (let i = 0; i < 4; i++) parts.push(paint(place(new THREE.TorusGeometry(5.5, 0.18, 4, 24, PI), -19, 0.5, 0, 0, (i / 4) * PI, 0), W));
      // antenne parabolique
      parts.push(paint(place(cyl(0.35, 0.5, 12, 8), 7, 6, -11), GR));
      const dishPts = []; for (let i = 0; i <= 8; i++) { const r = (i / 8) * 4.5; dishPts.push(new THREE.Vector2(r, r * r * 0.09)); }
      const dish = new THREE.LatheGeometry(dishPts, 18);
      parts.push(twoSided(paint(place(place(dish, 0, 0, 0, -0.9, 0, 0), 7, 12.5, -11), W)));
      parts.push(paint(place(cyl(0.12, 0.12, 3.2, 5), 7, 13.8, -10.2, -0.9, 0, 0), GR));
      parts.push(paint(place(sph(0.45, 8, 6), 7, 14.6, -9.0), RD));
      // panneaux solaires
      for (let i = 0; i < 3; i++) {
        const xx = -6 + i * 7.5;
        parts.push(paint(place(cyl(0.2, 0.2, 2.6, 5), xx, 1.3, -16), GR));
        solarPanel(parts, 6.5, 3.6, xx, 2.8, -16, 0, 0, 4, 2);
      }
      // module lunaire (LEM)
      const lx = -6, lz = 17;
      parts.push(paint(place(cyl(2.6, 2.6, 2.2, 8), lx, 2.4, lz), GO));
      parts.push(paint(place(box(3.4, 2.6, 3.0), lx, 4.8, lz, 0, 0.4, 0), 0xc8ccd8));
      parts.push(paint(place(box(1.2, 0.9, 0.3), lx + 0.6, 5.2, lz + 1.55, 0, 0.4, 0), DK));
      parts.push(paint(place(cyl(0.1, 0.1, 2.4, 4), lx, 7.2, lz), GR));
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + PI / 4, ox = Math.cos(a), oz = Math.sin(a);
        parts.push(paint(rod(lx + ox * 2.2, 2.2, lz + oz * 2.2, lx + ox * 3.8, 0.25, lz + oz * 3.8, 0.16), GR));
        parts.push(paint(place(cyl(0.6, 0.7, 0.2, 8), lx + ox * 3.9, 0.15, lz + oz * 3.9), GR));
      }
      const base = inked(ctx, parts, 0.12);
      const by = moonY(padBase.x, padBase.z);
      base.position.set(padBase.x, (by === null ? sy0 - 3 : by) - 0.3, padBase.z);
      yawToward(base, sx0 + F0.x * 140, sz0 + F0.z * 140);
      base.rotation.y += PI / 2;
      moonG.add(base);
      stats.base = base;
    }
    // drapeau (texture canvas) + astronaute qui fait coucou
    const astronauts = [];
    function makeAstronaut(scale) {
      const W = 0xf6f6fa, GR = 0xb4b8c8, GO = 0xf6c744, OR = 0xff8a3a, BL = 0x4a7cff, RD = 0xe8553f;
      const p = [];
      p.push(paint(place(sph(0.38, 16, 12), 0, 1.66, 0), W));
      p.push(paint(place(sph(0.3, 14, 10), 0, 1.66, 0.14, 0, 0, 0, 1, 0.78, 0.72), GO));
      p.push(paint(place(sph(0.07, 6, 4), -0.1, 1.74, 0.36), 0xffffff, 1.2));
      p.push(paint(place(new THREE.CapsuleGeometry(0.32, 0.42, 4, 12), 0, 1.08, 0), W));
      p.push(paint(place(box(0.28, 0.2, 0.08), 0, 1.16, 0.3), BL));
      p.push(paint(place(sph(0.04, 6, 4), -0.07, 1.16, 0.35), RD));
      p.push(paint(place(sph(0.04, 6, 4), 0.07, 1.16, 0.35), 0x5ce07a));
      p.push(paint(place(box(0.6, 0.72, 0.32), 0, 1.15, -0.36), 0xdde0ea));
      p.push(paint(place(cyl(0.34, 0.34, 0.08, 12), 0, 0.85, 0), OR));
      // bras gauche (le long du corps)
      p.push(paint(place(new THREE.CapsuleGeometry(0.11, 0.42, 4, 8), -0.42, 1.08, 0, 0, 0, 0.25), W));
      p.push(paint(place(cyl(0.12, 0.12, 0.06, 8), -0.45, 1.18, 0, 0, 0, 0.25), OR));
      p.push(paint(place(sph(0.12, 8, 6), -0.53, 0.78, 0), GR));
      // jambes
      for (const sx of [-0.15, 0.15]) {
        p.push(paint(place(new THREE.CapsuleGeometry(0.13, 0.45, 4, 8), sx, 0.5, 0), W));
        p.push(paint(place(box(0.24, 0.16, 0.36), sx, 0.1, 0.05), GR));
      }
      const body = inked(ctx, p, 0.035);
      const armP = [];
      armP.push(paint(place(new THREE.CapsuleGeometry(0.11, 0.42, 4, 8), 0, 0.3, 0), W));
      armP.push(paint(place(cyl(0.12, 0.12, 0.06, 8), 0, 0.12, 0), OR));
      armP.push(paint(place(sph(0.13, 8, 6), 0, 0.62, 0), GR));
      const arm = inked(ctx, armP, 0.03);
      arm.position.set(0.4, 1.3, 0);
      const g = new THREE.Group();
      g.add(body, arm);
      g.scale.setScalar(scale);
      const a = { root: g, arm, ph: rand() * TAU, base: new V3(), yaw: 0 };
      astronauts.push(a);
      return a;
    }
    {
      const fy = moonY(padFlag.x, padFlag.z);
      const y0 = fy === null ? sy0 - 3 : fy;
      const parts = [];
      parts.push(paint(place(cyl(0.1, 0.12, 7.5, 6), 0, 3.75, 0), 0xe8e8f0));
      parts.push(paint(place(cyl(0.07, 0.07, 4.2, 5), 2.1, 7.3, 0, 0, 0, PI / 2), 0xe8e8f0));
      parts.push(paint(place(sph(0.25, 8, 6), 0, 7.6, 0), 0xf6c744));
      const pole = inked(ctx, parts, 0.05);
      pole.position.set(padFlag.x, y0 - 0.2, padFlag.z);
      yawToward(pole, sx0 + F0.x * 20, sz0 + F0.z * 20);
      pole.rotation.y -= PI / 2;
      // tissu avec texture
      const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
      const c2 = cv.getContext('2d');
      const gr = c2.createLinearGradient(0, 0, 0, 160); gr.addColorStop(0, '#2f7fe0'); gr.addColorStop(1, '#2a5cc0');
      c2.fillStyle = gr; c2.fillRect(0, 0, 256, 160);
      c2.fillStyle = '#ffd23f'; c2.fillRect(0, 118, 256, 22); c2.fillStyle = '#f0433a'; c2.fillRect(0, 140, 256, 20);
      c2.fillStyle = '#ffd23f';
      c2.beginPath();
      for (let i = 0; i < 10; i++) { const a = -PI / 2 + (i * PI) / 5, r = i % 2 ? 16 : 38; c2.lineTo(52 + Math.cos(a) * r, 60 + Math.sin(a) * r); }
      c2.fill();
      c2.font = 'bold 34px "Luckiest Guy", "Arial Black", Impact, sans-serif';
      c2.fillStyle = '#ffffff'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
      c2.lineWidth = 6; c2.strokeStyle = '#1d1a2e';
      c2.strokeText('TOUTA', 168, 42); c2.fillText('TOUTA', 168, 42);
      c2.strokeText('TOUR', 168, 84); c2.fillText('TOUR', 168, 84);
      c2.strokeStyle = '#1d1a2e'; c2.lineWidth = 8; c2.strokeRect(0, 0, 256, 160);
      const tex = new THREE.CanvasTexture(cv);
      ctx.texs.push(tex);
      const fg = new THREE.PlaneGeometry(4.0, 2.5, 8, 1);
      const fp = fg.attributes.position;
      for (let i = 0; i < fp.count; i++) fp.setZ(i, Math.sin((fp.getX(i) + 2) * 1.6) * 0.18);
      fg.computeVertexNormals();
      const flag = new THREE.Mesh(ctx.geo(fg), ctx.reg(new THREE.MeshToonMaterial({ map: tex, gradientMap: TT.toonGradient(), side: THREE.DoubleSide, color: 0x9a9a9a })));
      flag.position.set(2.05, 6.0, 0);
      pole.add(flag);
      moonG.add(pole);
      const a = makeAstronaut(2.0);
      a.root.position.set(padFlag.x + S0.x * 5, y0 - 0.1, padFlag.z + S0.z * 5);
      a.base.copy(a.root.position);
      a.float = false;
      moonG.add(a.root);
    }
    // rover mignon
    const rover = { root: new THREE.Group(), head: null, wheels: null, a: 0, cx: padRover.x, cz: padRover.z, y: 0, R: 12 };
    {
      const parts = [];
      const W = 0xf4f4f8, OR = 0xff9a3a, GR = 0x9aa0b4, DK = 0x2c2f40;
      parts.push(paint(place(box(3.2, 1.1, 4.4), 0, 1.6, 0), W));
      parts.push(paint(place(box(3.3, 0.35, 4.5), 0, 1.0, 0), OR));
      parts.push(paint(place(box(0.3, 0.3, 4.6), -1.65, 1.6, 0), OR));
      parts.push(paint(place(box(0.3, 0.3, 4.6), 1.65, 1.6, 0), OR));
      solarPanel(parts, 3.6, 3.0, 0, 2.3, -0.4, 0, 0, 3, 2);
      parts.push(paint(place(cyl(0.12, 0.12, 2.4, 6), 1.1, 3.2, -1.6), GR));
      parts.push(paint(place(sph(0.25, 8, 6), 1.1, 4.5, -1.6), 0xe8553f));
      for (const sx of [-1.75, 1.75]) for (const zz of [-1.6, 0, 1.6]) parts.push(paint(rod(sx * 0.7, 1.0, zz, sx, 0.75, zz, 0.12), GR));
      parts.push(paint(place(cyl(0.16, 0.16, 1.6, 6), 0, 2.9, 1.5), GR));
      const body = inked(ctx, parts, 0.06);
      rover.root.add(body);
      const hp = [];
      hp.push(paint(place(box(1.6, 0.8, 0.8), 0, 0, 0), W));
      for (const sx of [-0.4, 0.4]) {
        hp.push(paint(place(cyl(0.3, 0.3, 0.3, 14), sx, 0, 0.45, PI / 2, 0, 0), DK));
        hp.push(paint(place(cyl(0.18, 0.18, 0.32, 12), sx, 0, 0.48, PI / 2, 0, 0), 0x6ad0ff));
        hp.push(paint(place(sph(0.07, 6, 4), sx - 0.07, 0.08, 0.64), 0xffffff, 1.3));
      }
      hp.push(paint(place(box(0.5, 0.12, 0.1), 0, -0.3, 0.4), OR));
      const head = inked(ctx, hp, 0.04);
      head.position.set(0, 3.9, 1.5);
      rover.root.add(head);
      rover.head = head;
      const wg = paintBy(new THREE.CylinderGeometry(0.75, 0.75, 0.6, 14), (x, y, z, nx, ny, nz, o) => {
        const hub = Math.abs(ny) > 0.9 && Math.hypot(x, z) < 0.4;
        const tread = Math.abs(ny) < 0.5 && (Math.floor(Math.atan2(z, x) / (TAU / 14) + 7) % 2) === 0;
        o.setHex(hub ? 0xff9a3a : tread ? 0x3a3d4c : 0x5a5e70).multiplyScalar(COLK);
      });
      place(wg, 0, 0, 0, 0, 0, PI / 2);
      wg.setAttribute('aHullN', new THREE.BufferAttribute(avgNormals(wg), 3));
      wg.setAttribute('aSpin', new THREE.InstancedBufferAttribute(new Float32Array(6 * 4), 4));
      ctx.geo(wg);
      // matériau distinct : r149 ne recompile pas si un même matériau sert à des InstancedMesh avec / sans instanceColor
      const wm = new THREE.InstancedMesh(wg, spinToon(ctx), 6);
      const wi = new THREE.InstancedMesh(wg, spinInk(ctx, 0.05, 0.04, 0.06), 6);
      wi.instanceMatrix = wm.instanceMatrix;
      wm.frustumCulled = wi.frustumCulled = false;
      wi.renderOrder = -1;
      rover.root.add(wm, wi);
      rover.wheels = wm;
      rover.wheelPos = [[-1.95, 0.75, -1.6], [-1.95, 0.75, 0], [-1.95, 0.75, 1.6], [1.95, 0.75, -1.6], [1.95, 0.75, 0], [1.95, 0.75, 1.6]];
      const ry = moonY(padRover.x, padRover.z);
      rover.y = ry === null ? sy0 - 3 : ry;
      moonG.add(rover.root);
    }

    // =========================================================================
    // 3) ESPACE : satellites, station, astronaute, feux, météores
    // =========================================================================
    const spaceG = new THREE.Group(); spaceG.name = 'space.objects';
    root.add(spaceG);
    const GOLD = 0xf0c040, WHT = 0xf2f3f7, SIL = 0xc5cad6, DKG = 0x3a3f50, RED = 0xe25b4a, ORA = 0xff9a3a;
    const SAT_BUILDERS = {
      comsat() {
        const p = [];
        p.push(paint(box(6, 6, 7), GOLD));
        p.push(paint(place(box(6.2, 0.6, 7.2), 0, 3.1, 0), WHT));
        p.push(paint(rod(-3, 0, 0, -8, 0, 0, 0.3), SIL)); p.push(paint(rod(3, 0, 0, 8, 0, 0, 0.3), SIL));
        solarPanel(p, 15, 6, -15.5, 0, 0, 0, 0, 5, 2);
        solarPanel(p, 15, 6, 15.5, 0, 0, 0, 0, 5, 2);
        const dp = []; for (let i = 0; i <= 8; i++) { const r = (i / 8) * 4; dp.push(new THREE.Vector2(r, r * r * 0.1)); }
        p.push(twoSided(paint(place(new THREE.LatheGeometry(dp, 18), 0, 4, 2.5, -0.6, 0, 0), WHT)));
        p.push(paint(rod(0, 3.5, 0, 0, 7.5, 1.5, 0.2), SIL));
        p.push(paint(place(sph(0.6, 8, 6), 0, 7.6, 1.5), RED));
        return { parts: p, ink: 0.18, r: 24, beacons: [[-23, 0, 0, 1], [23, 0, 0, 2], [0, 7.6, 1.5, 0]] };
      },
      station() {
        const p = [];
        p.push(paint(box(84, 2.6, 2.6), SIL));
        for (let i = -4; i <= 4; i++) p.push(paint(place(box(0.5, 3.4, 3.4), i * 9.5, 0, 0), DKG));
        for (const sx of [-1, 1]) for (const xx of [30, 40]) for (const sy of [-1, 1]) {
          solarPanel(p, 7, 26, sx * xx, 0, sy * 15, 0, 0, 2, 6, 0x3d4fc8, 0xf0c040);
        }
        p.push(paint(place(cyl(2.4, 2.4, 14, 14), 0, -4.5, -5, PI / 2, 0, 0), WHT));
        p.push(paint(place(cyl(2.4, 2.4, 12, 14), 0, -4.5, 8, PI / 2, 0, 0), WHT));
        p.push(paint(place(sph(2.8, 12, 8), 0, -4.5, 1.6), WHT));
        p.push(paint(place(cyl(2.2, 2.2, 10, 14), 6, -4.5, 1.6, 0, 0, PI / 2), WHT));
        p.push(paint(place(cyl(2.2, 2.2, 10, 14), -6, -4.5, 1.6, 0, 0, PI / 2), 0xe8e0d0));
        for (const zz of [-10, 13]) p.push(paint(place(cyl(2.5, 2.5, 0.8, 14), 0, -4.5, zz, PI / 2, 0, 0), ORA));
        p.push(paint(place(box(10, 0.4, 5), 14, -2, -8), WHT));
        p.push(paint(place(box(10, 0.4, 5), -14, -2, -8), WHT));
        // capsule amarrée
        p.push(paint(place(cyl(0.8, 2.2, 3.4, 12), 0, -4.5, 16, PI / 2, 0, 0), 0xe0e4ee));
        p.push(paint(place(cyl(2.2, 2.2, 3, 12), 0, -4.5, 19.2, PI / 2, 0, 0), DKG));
        for (const xx of [-11, 11]) for (const zz of [-1, 1]) p.push(paint(place(box(5, 0.3, 3), xx, 2.2, zz * 1.8), WHT));
        return { parts: p, ink: 0.28, r: 52, beacons: [[-44, 0, 0, 1], [44, 0, 0, 2], [0, -4.5, 21, 0], [0, 2, 0, 0]] };
      },
      telescope() {
        const p = [];
        p.push(paint(place(cyl(3.2, 3.2, 14, 18), 0, 0, 0, PI / 2, 0, 0), SIL));
        p.push(paint(place(cyl(3.3, 3.3, 1.0, 18), 0, 0, 4, PI / 2, 0, 0), DKG));
        p.push(paint(place(cyl(3.0, 3.2, 6, 18), 0, 0, -10, PI / 2, 0, 0), GOLD));
        p.push(paint(place(cyl(2.6, 2.6, 0.4, 18), 0, 0, 7.2, PI / 2, 0, 0), 0x141830));
        p.push(paint(place(box(6.2, 0.3, 6.2), 0, 3.5, 9.6, -1.1, 0, 0), SIL));
        solarPanel(p, 3.4, 13, -6.5, 0, -2, 0, 0, 1, 5);
        solarPanel(p, 3.4, 13, 6.5, 0, -2, 0, 0, 1, 5);
        for (const sx of [-1, 1]) p.push(paint(rod(sx * 3, 0, -2, sx * 4.8, 0, -2, 0.25), SIL));
        p.push(paint(place(cyl(0.2, 0.2, 5, 5), 0, 4.5, -6), SIL));
        p.push(paint(place(sph(0.5, 8, 6), 0, 7, -6), RED));
        return { parts: p, ink: 0.12, r: 15, beacons: [[0, 7, -6, 1], [0, -3.4, -12, 0]] };
      },
      sputnik() {
        const p = [];
        p.push(paint(sph(2.6, 18, 12), 0xe8ecf4));
        p.push(paint(place(new THREE.TorusGeometry(2.6, 0.2, 6, 24), 0, 0, 0, PI / 2, 0, 0), SIL));
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU + PI / 4;
          p.push(paint(rod(Math.cos(a) * 1.6, Math.sin(a) * 1.6, -1.5, Math.cos(a) * 4.5, Math.sin(a) * 4.5, -16, 0.13, 5), SIL));
        }
        p.push(paint(place(sph(0.5, 8, 6), 0, 0, 2.6), RED));
        return { parts: p, ink: 0.09, r: 12, beacons: [[0, 0, 2.7, 1]] };
      },
      dish() {
        const p = [];
        p.push(paint(box(4, 4, 4), 0xe8d8b0));
        p.push(paint(place(box(4.2, 0.5, 4.2), 0, 2, 0), ORA));
        solarPanel(p, 10, 4, -9, 0, 0, 0, 0, 4, 2);
        solarPanel(p, 10, 4, 9, 0, 0, 0, 0, 4, 2);
        const dp = []; for (let i = 0; i <= 10; i++) { const r = (i / 10) * 9; dp.push(new THREE.Vector2(r, r * r * 0.05)); }
        p.push(twoSided(paint(place(new THREE.LatheGeometry(dp, 24), 0, 2.5, 0), WHT)));
        p.push(paint(rod(0, 3, 0, 0, 9, 0, 0.18), SIL));
        p.push(paint(place(cyl(0.5, 0.3, 1.2, 8), 0, 9.5, 0), GOLD));
        return { parts: p, ink: 0.14, r: 15, beacons: [[-14, 0, 0, 1], [14, 0, 0, 2]] };
      },
      weather() {
        const p = [];
        p.push(paint(place(cyl(2.5, 2.5, 6, 6), 0, 0, 0), 0x4fd0c0));
        p.push(paint(place(cyl(2.6, 2.6, 0.6, 6), 0, 3, 0), WHT));
        p.push(paint(place(cyl(2.6, 2.6, 0.6, 6), 0, -3, 0), WHT));
        p.push(paint(place(new THREE.TorusGeometry(6, 0.35, 6, 32), 0, 0, 0, PI / 2, 0, 0), GOLD));
        for (let i = 0; i < 3; i++) { const a = (i / 3) * TAU; p.push(paint(rod(Math.cos(a) * 2.4, 0, Math.sin(a) * 2.4, Math.cos(a) * 5.8, 0, Math.sin(a) * 5.8, 0.15), SIL)); }
        p.push(paint(place(cyl(0.8, 1.2, 1.8, 10), 0, -4.4, 0), DKG));
        p.push(paint(place(box(3, 0.25, 9), 0, 4.2, 0), 0x2f58d0));
        return { parts: p, ink: 0.1, r: 10, beacons: [[6, 0, 0, 1], [-6, 0, 0, 2]] };
      },
    };
    const satDefs = hi
      ? [['comsat', 0.16], ['telescope', 0.24], ['station', 0.33], ['sputnik', 0.42], ['dish', 0.5], ['weather', 0.58]]
      : [['comsat', 0.17], ['station', 0.32], ['telescope', 0.45], ['dish', 0.56]];
    const sats = [];
    const beaconData = [];
    {
      const _T = new V3(), _A = new V3(), _B = new V3();
      let side = 1;
      for (const [type, k] of satDefs) {
        const def = SAT_BUILDERS[type]();
        const mesh = inked(ctx, def.parts, def.ink);
        const s = k * L;
        pathAt(P, s, _t1); tangentAt(s, _T); perpBasis(_T, _A, _B);
        const orbitR = type === 'station' ? 6 : 14 + rand() * 10;
        const drift = type === 'station' ? 20 : 50 + rand() * 60;
        let ok = false, ax = 0, ay = 0, az = 0, dx = 0, dy = 0, dz = 0;
        for (let tr = 0; tr < 40 && !ok; tr++) {
          const ang = side * (0.35 + rand() * 0.55) + (rand() < 0.3 ? PI * 0.5 : 0);
          const d = 40 + def.r + orbitR + 25 + rand() * 60 + tr * 6;
          ax = _t1.x + (_A.x * Math.cos(ang) + _B.x * Math.sin(ang)) * d;
          ay = _t1.y + (_A.y * Math.cos(ang) + _B.y * Math.sin(ang)) * d;
          az = _t1.z + (_A.z * Math.cos(ang) + _B.z * Math.sin(ang)) * d;
          // dérive le long d'une corde parallèle au toboggan
          dx = _T.x * drift; dy = _T.y * drift * 0.3; dz = _T.z * drift;
          ok = true;
          for (let q = -1; q <= 1.001 && ok; q += 0.25) {
            const qx = ax + dx * q, qy = ay + dy * q, qz = az + dz * q;
            if (distPath(P, qx, qy, qz) < 40 + def.r + orbitR + 4) ok = false;
            // pas d'astéroïde dans la trajectoire du satellite
            for (let li = 0; li < 3 && ok; li++) for (const o of rockList[li]) {
              if (o.w !== 0 && Math.hypot(o.x - qx, o.y - qy, o.z - qz) < o.r * 1.4 + def.r + orbitR + 12) { ok = false; break; }
            }
          }
        }
        side = -side;
        if (!ok) continue;
        mesh.position.set(ax, ay, az);
        spaceG.add(mesh);
        const sat = {
          type, mesh, ax, ay, az, dx, dy, dz, orbitR, r: def.r,
          w: (0.05 + rand() * 0.05) * (rand() < 0.5 ? -1 : 1), ph: rand() * TAU,
          spinAx: new V3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(), spinW: type === 'station' ? 0.02 : 0.06 + rand() * 0.12,
          baseQ: new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * TAU, rand() * TAU, rand() * TAU)),
          near: false, beacons: [],
        };
        if (type === 'station') { sat.baseQ.setFromEuler(new THREE.Euler(0.2, Math.atan2(_T.x, _T.z) + 0.6, 0.15)); }
        for (const b of def.beacons) { sat.beacons.push(beaconData.length); beaconData.push({ sat, lx: b[0], ly: b[1], lz: b[2], c: b[3] }); }
        sats.push(sat);
      }
    }
    // astronaute en jetpack près de la station
    {
      const st = sats.find((s) => s.type === 'station') || sats[0];
      if (st) {
        const a = makeAstronaut(4.2);
        const jp = [];
        jp.push(paint(place(box(1.0, 1.1, 0.5), 0, 1.15, -0.62), 0xdde0ea));
        jp.push(paint(place(cyl(0.12, 0.2, 0.4, 8), -0.3, 0.45, -0.62), DKG));
        jp.push(paint(place(cyl(0.12, 0.2, 0.4, 8), 0.3, 0.45, -0.62), DKG));
        jp.push(paint(place(cyl(0.02, 0.18, 0.6, 8), -0.3, 0.05, -0.62, PI, 0, 0), ORA, 1.4));
        jp.push(paint(place(cyl(0.02, 0.18, 0.6, 8), 0.3, 0.05, -0.62, PI, 0, 0), ORA, 1.4));
        a.root.add(inked(ctx, jp, 0.03));
        // entre la station et le toboggan, hors couloir
        const s = projectPath(P, st.ax, st.ay, st.az, 0, P.n - 1);
        pathAt(P, s, _t1);
        _t2.set(st.ax - _t1.x, st.ay - _t1.y, st.az - _t1.z);
        const dd = _t2.length();
        _t2.normalize();
        const off = Math.max(46 + 8, dd - st.r - 14);
        a.base.set(_t1.x + _t2.x * off, _t1.y + _t2.y * off + 6, _t1.z + _t2.z * off);
        for (let it = 0; it < 20 && distPath(P, a.base.x, a.base.y, a.base.z) < 50; it++) a.base.addScaledVector(_t2, 5);
        a.root.position.copy(a.base);
        a.float = true;
        spaceG.add(a.root);
      }
    }
    // beacons (1 draw call) : satellites + base lunaire
    const NB = beaconData.length + 3;
    const bPos = new Float32Array(NB * 3), bCol = new Float32Array(NB * 3), bSeed = new Float32Array(NB);
    const BCOL = [0xffffff, 0xff4040, 0x40ff70];
    for (let i = 0; i < NB; i++) {
      const c = i < beaconData.length ? beaconData[i].c : (i % 2) + 1;
      _col.setHex(BCOL[c]); bCol[i * 3] = _col.r; bCol[i * 3 + 1] = _col.g; bCol[i * 3 + 2] = _col.b;
      bSeed[i] = rand();
    }
    {
      // feux fixes de la base (antenne, dôme)
      const b = stats.base;
      b.updateMatrixWorld(true);
      const loc = [[0, 10.6, 0], [7, 15.2, -9], [25, 7.5, 0]];
      for (let j = 0; j < 3; j++) {
        _p.set(loc[j][0], loc[j][1], loc[j][2]).applyMatrix4(b.matrixWorld);
        const i = beaconData.length + j;
        bPos[i * 3] = _p.x; bPos[i * 3 + 1] = _p.y; bPos[i * 3 + 2] = _p.z;
      }
    }
    const bGeo = ctx.geo(new THREE.BufferGeometry());
    bGeo.setAttribute('position', new THREE.BufferAttribute(bPos, 3).setUsage(THREE.DynamicDrawUsage));
    bGeo.setAttribute('aCol', new THREE.BufferAttribute(bCol, 3));
    bGeo.setAttribute('aSeed', new THREE.BufferAttribute(bSeed, 1));
    const beacons = new THREE.Points(bGeo, ctx.shader({
      uniforms: { uTime: shared.time, uPx: { value: pxRatio } }, vertexShader: BEACON_VS, fragmentShader: BEACON_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    beacons.frustumCulled = false; beacons.renderOrder = 5;
    root.add(beacons);

    // météores enflammés (monde) : roche + traînée, jamais dans le couloir
    const NF = hi ? 3 : 2;
    const fireRock = new THREE.InstancedMesh(rockShapes[0], ctx.reg(new THREE.MeshBasicMaterial({ color: 0xff8a3a })), NF);
    fireRock.frustumCulled = false;
    const fPos = new Float32Array(NF * 4 * 3), fT = new Float32Array(NF * 4), fV = new Float32Array(NF * 4), fA = new Float32Array(NF * 4);
    const fIdx = [];
    for (let i = 0; i < NF; i++) { fT.set([0, 0, 1, 1], i * 4); fV.set([-1, 1, -1, 1], i * 4); const b = i * 4; fIdx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    const fGeo = ctx.geo(new THREE.BufferGeometry());
    fGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3).setUsage(THREE.DynamicDrawUsage));
    fGeo.setAttribute('aT', new THREE.BufferAttribute(fT, 1));
    fGeo.setAttribute('aV', new THREE.BufferAttribute(fV, 1));
    fGeo.setAttribute('aA', new THREE.BufferAttribute(fA, 1).setUsage(THREE.DynamicDrawUsage));
    fGeo.setIndex(fIdx);
    const fireTrail = new THREE.Mesh(fGeo, ctx.shader({ vertexShader: FIRE_VS, fragmentShader: FIRE_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    fireTrail.frustumCulled = false; fireTrail.renderOrder = 6;
    spaceG.add(fireRock, fireTrail);
    const FB = [];
    for (let i = 0; i < NF; i++) FB.push({ on: false, t: 0, dur: 3, ox: 0, oy: 0, oz: 0, vx: 0, vy: 0, vz: 0, r: 3, len: 60 });
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < NF; i++) fireRock.setMatrixAt(i, _m);

    // =========================================================================
    // 4) MER DE NUAGES
    // =========================================================================
    const deckG = new THREE.Group(); deckG.name = 'space.clouds';
    deckG.visible = false;
    root.add(deckG);
    let deckTop = yAtK(0.84), deckBase = yAtK(0.875);
    {
      let th = deckTop - deckBase;
      if (th < 40) { const m = (deckTop + deckBase) / 2; deckTop = m + 20; deckBase = m - 20; }
      if (th > 220) { const m = (deckTop + deckBase) / 2; deckTop = m + 110; deckBase = m - 110; }
    }
    const deckTh = deckTop - deckBase;
    const deckC = pathAt(P, sAtK(0.86), new V3());
    const RD = hi ? 3800 : 3200;
    const cloudCols = { uLight: { value: new THREE.Color(0xfffaf2) }, uMid: { value: new THREE.Color(0xf8d4dc) }, uShade: { value: new THREE.Color(0xa4a4e2) } };
    const deckTopMat = ctx.shader({
      uniforms: Object.assign({ uSun: { value: SUN_DIR }, uVis: { value: 0 }, uRD: { value: RD }, uUnder: { value: 0 }, uCenter: { value: deckC } }, cloudCols, fogU),
      vertexShader: DECK_VS, fragmentShader: DECK_FS, transparent: true, extensions: { derivatives: true },
    });
    const deckBotMat = ctx.shader({ depthWrite: false,
      uniforms: Object.assign({ uSun: { value: SUN_DIR }, uVis: { value: 0 }, uRD: { value: RD }, uUnder: { value: 1 }, uCenter: { value: deckC },
        uLight: { value: new THREE.Color(0xffffff) }, uMid: { value: new THREE.Color(0xf0eefa) }, uShade: { value: new THREE.Color(0xc6c8f0) } }, fogU),
      vertexShader: DECK_VS, fragmentShader: DECK_FS, transparent: true, extensions: { derivatives: true },
    });
    const topY = deckTop - deckTh * 0.35;
    function deckDisc(y, bumps, down) {
      const NR = bumps ? (hi ? 110 : 70) : (hi ? 48 : 32), NSg = bumps ? (hi ? 160 : 110) : (hi ? 96 : 64);
      const pos = [], idx = [], hs = [];
      pos.push(deckC.x, y, deckC.z); hs.push(0.4);
      for (let i = 1; i <= NR; i++) {
        const r = RD * Math.pow(i / NR, bumps ? 2.0 : 1.6);
        for (let j = 0; j < NSg; j++) {
          const a = (j / NSg) * TAU;
          const x = deckC.x + Math.cos(a) * r, z = deckC.z + Math.sin(a) * r;
          let yy = y, hh = 0;
          if (bumps) {
            let amp = 1, f = 0.0048, nn = 0;
            for (let o = 0; o < 3; o++) { hh += Math.pow(Math.abs(vnoise3(x * f, 3.3 + o * 5.1, z * f)), 0.7) * amp; nn += amp; amp *= 0.42; f *= 2.3; }
            hh /= nn;
            yy += (hh - 0.35) * deckTh * 1.35;
          }
          pos.push(x, yy, z); hs.push(hh);
        }
      }
      for (let j = 0; j < NSg; j++) { const b = 1 + j, c = 1 + ((j + 1) % NSg); if (down) idx.push(0, b, c); else idx.push(0, c, b); }
      for (let i = 1; i < NR; i++) for (let j = 0; j < NSg; j++) {
        const a = 1 + (i - 1) * NSg + j, b = 1 + (i - 1) * NSg + ((j + 1) % NSg), c = 1 + i * NSg + j, d = 1 + i * NSg + ((j + 1) % NSg);
        if (down) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
      }
      const g = ctx.geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aH', new THREE.Float32BufferAttribute(hs, 1));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    }
    const deckTopMesh = new THREE.Mesh(deckDisc(topY, true, false), deckTopMat);
    const deckBotMesh = new THREE.Mesh(deckDisc(deckBase, false, true), deckBotMat);
    deckTopMesh.renderOrder = 1; deckBotMesh.renderOrder = 1;
    deckG.add(deckTopMesh, deckBotMesh);
    // lobes de cumulus
    function cumulusLobes(W, H, n) {
      const Lb = [];
      const peak = (rand() - 0.5) * 0.3;
      const env = (x) => {
        const t = clamp((x / (W * 0.5) - peak) / (1 + Math.abs(peak)), -1, 1);
        return H * Math.pow(1 - t * t, 0.6) * (0.85 + 0.15 * Math.sin(x * 9.1 / W + peak * 7));
      };
      const nb = 4 + Math.floor(rand() * 3);
      for (let i = 0; i < nb; i++) {
        const x = (-0.5 + (i + 0.5) / nb) * W * 0.9;
        const r = Math.min(env(x) * 0.6, W * 0.16) * (0.8 + rand() * 0.4) + W * 0.04;
        Lb.push([x, r * 0.25, (rand() - 0.5) * W * 0.2, r]);
      }
      for (let i = 0; i < n; i++) {
        const x = (rand() + rand() - 1) * W * 0.45;
        const e = env(x);
        const r = e * (0.22 + rand() * 0.28) + W * 0.025;
        const y = clamp(e - r * (0.55 + rand() * 0.5), r * 0.3, e);
        Lb.push([x, y, (rand() - 0.5) * W * 0.26, r]);
      }
      const nt = 3 + Math.floor(rand() * 3);
      for (let i = 0; i < nt; i++) {
        const x = (rand() + rand() - 1) * W * 0.3 + peak * W * 0.4;
        const r = W * (0.04 + rand() * 0.05);
        Lb.push([x, env(x) - r * 0.25, (rand() - 0.5) * W * 0.14, r]);
      }
      return Lb;
    }
    const lobes = [];
    {
      const nCl = hi ? 74 : 40;
      for (let c = 0; c < nCl; c++) {
        // densité plus forte près du point de traversée (la nappe sert de « remplissage » entre les choux-fleurs)
        const near = c < nCl * 0.6;
        const rr = near ? 140 + Math.pow(rand(), 0.8) * 1300 : 1400 + Math.pow(rand(), 0.7) * (RD * 0.6);
        const a = rand() * TAU;
        const cx = deckC.x + Math.cos(a) * rr, cz = deckC.z + Math.sin(a) * rr;
        const tower = !near && rr > 2000 && rand() < 0.3;
        const W = tower ? 240 + rand() * 200 : 110 + rand() * 220;
        const H = W * (tower ? 0.75 + rand() * 0.4 : near ? 0.22 + rand() * 0.14 : 0.3 + rand() * 0.2);
        const by = topY - deckTh * 0.15 + rand() * deckTh * 0.15;
        const ca = Math.cos(rand() * TAU), sa = Math.sin(Math.acos(ca));
        const tint = rand() < 0.5 ? [1, 1, 1] : [1, 0.97, 0.96];
        for (const [lx, ly, lz, r] of cumulusLobes(W, H, tower ? 10 : 7)) {
          lobes.push({ x: cx + lx * ca + lz * sa, y: by + ly, z: cz - lx * sa + lz * ca, r, cx, by, cz, size: W * 0.5, tint, seed: rand() });
        }
      }
    }
    const cloudMat = ctx.shader({
      uniforms: Object.assign({ uSun: { value: SUN_DIR }, uRim: { value: new THREE.Color(0xffffff) }, uTime: shared.time, uVis: { value: 0 }, uBelow: { value: 0 } }, cloudCols, fogU),
      vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, alphaToCoverage: true,
    });
    {
      lobes.sort((p, q) => q.r - p.r);
      const tiers = [[], [], []];
      for (const lb of lobes) {
        if (lb.r > 70 && tiers[0].length < 24) tiers[0].push(lb);
        else if (lb.r > 30) tiers[1].push(lb);
        else tiers[2].push(lb);
      }
      const det = hi ? [3, 2, 1] : [2, 1, 1];
      for (let t = 0; t < 3; t++) {
        const list = tiers[t];
        if (!list.length) continue;
        const g = ctx.geo(new THREE.IcosahedronGeometry(1, det[t]));
        const n = list.length;
        const aCloud = new Float32Array(n * 4), aTint = new Float32Array(n * 3), aSeed = new Float32Array(n);
        const mesh = new THREE.InstancedMesh(g, cloudMat, n);
        for (let i = 0; i < n; i++) {
          const lb = list[i];
          _m.compose(_p.set(lb.x, lb.y, lb.z), _q.identity(), _sc.set(lb.r, lb.r * 0.92, lb.r));
          mesh.setMatrixAt(i, _m);
          aCloud[i * 4] = lb.cx; aCloud[i * 4 + 1] = lb.by; aCloud[i * 4 + 2] = lb.cz; aCloud[i * 4 + 3] = lb.size;
          aTint[i * 3] = lb.tint[0]; aTint[i * 3 + 1] = lb.tint[1]; aTint[i * 3 + 2] = lb.tint[2];
          aSeed[i] = lb.seed;
        }
        g.setAttribute('aCloud', new THREE.InstancedBufferAttribute(aCloud, 4));
        g.setAttribute('aTint', new THREE.InstancedBufferAttribute(aTint, 3));
        g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
        mesh.frustumCulled = false;
        deckG.add(mesh);
      }
    }

    // poussière / brume / braises autour de la caméra
    const ND = hi ? 320 : 160;
    const dPos = new Float32Array(ND * 3), dSeed = new Float32Array(ND);
    for (let i = 0; i < ND; i++) { dPos[i * 3] = rand(); dPos[i * 3 + 1] = rand(); dPos[i * 3 + 2] = rand(); dSeed[i] = rand(); }
    const dGeo = ctx.geo(new THREE.BufferGeometry());
    dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
    dGeo.setAttribute('aSeed', new THREE.BufferAttribute(dSeed, 1));
    const dustU = { uMaxPx: { value: 3 }, uCam: { value: new V3() }, uBox: { value: 160 }, uSizeW: { value: 0.35 }, uProj: { value: 600 }, uTime: shared.time,
      uColor: { value: new THREE.Color(0xc8d8ff) }, uAlpha: { value: 0.6 }, uSoft: { value: 0 } };
    const dust = new THREE.Points(dGeo, ctx.shader({ uniforms: dustU, vertexShader: DUST_VS, fragmentShader: DUST_FS, transparent: true, depthWrite: false }));
    dust.frustumCulled = false; dust.renderOrder = 8;
    root.add(dust);

    // =========================================================================
    // 5) TERRE : montagnes, vallées, forêts, village, lac d'arrivée
    // =========================================================================
    const landG = new THREE.Group(); landG.name = 'space.land';
    landG.visible = false;
    root.add(landG);
    const Lw = ey; // niveau de l'eau = y du dernier point
    const lakeR = opts.lakeRadius || 430;
    const endDir = new V3();
    {
      const i = Math.max(0, P.n - 1 - Math.round(80 / P.step));
      endDir.set(ex - P.xs[i], 0, ez - P.zs[i]);
      if (endDir.lengthSq() < 1e-4) endDir.copy(F);
      endDir.normalize();
    }
    const lakeC = new V3(ex + endDir.x * lakeR * 0.55, Lw, ez + endDir.z * lakeR * 0.55);
    // collines sous le plafond nuageux près du lac, grands sommets enneigés au loin (qui percent la mer de nuages)
    const nearH = clamp((deckBase - Lw) * 0.8, 60, 650);
    const farH = clamp((deckTop - Lw) * 1.9 + 640, 850, 1600);
    const Hm = farH;
    // échantillons du chemin bas (valley + tranchée)
    const lowS = [];
    for (let i = 0; i < P.n; i += 2) if (P.ys[i] < deckTop + 400) lowS.push(P.xs[i], P.ys[i], P.zs[i]);
    const lakeShore = (a) => lakeR * (1 + 0.14 * vnoise3(Math.cos(a) * 2.2, 1.7, Math.sin(a) * 2.2) + 0.06 * vnoise3(Math.cos(a) * 6, 4.4, Math.sin(a) * 6));
    const landOut = { h: 0, shoreD: 0, dPath: 0 };
    function landH(x, z) {
      const dx = x - lakeC.x, dz = z - lakeC.z, r = Math.hypot(dx, dz);
      const sr = lakeShore(Math.atan2(dz, dx));
      let dP = Infinity, cap = Infinity;
      for (let i = 0; i < lowS.length; i += 3) {
        const dh = Math.hypot(lowS[i] - x, lowS[i + 2] - z);
        if (dh < dP) dP = dh;
        if (dh < 420) { const c = lowS[i + 1] - 16 + Math.max(0, dh - 34) * 1.05; if (c < cap) cap = c; }
      }
      const valley = sstep(70, 650, dP);
      const away = sstep(sr * 0.95, sr + 700, r);
      const rid = ridged(x * 0.0011, z * 0.0011, 3.1, 5);
      const big = sstep(0.25, 0.9, fbm3(x * 0.0005, 9.7, z * 0.0005, 2) * 0.5 + 0.5);
      let h = Lw + 4 + 26 * sstep(sr, sr + 500, r) + fbm3(x * 0.004, 1.3, z * 0.004, 3) * 18 * sstep(sr, sr + 200, r);
      const amp = lerp(nearH, farH, sstep(lakeR + 250, lakeR + 1700, r));
      h += amp * Math.pow(rid, 1.3) * (0.55 + 0.8 * big) * away * Math.max(valley, 0.15);
      const shoreT = sstep(sr - 50, sr + 50, r);
      h = lerp(Lw - 22 * (1 - Math.pow(Math.min(1, r / sr), 2)) - 3, h, shoreT);
      if (h > cap) h = cap;
      landOut.shoreD = r - sr; landOut.dPath = dP;
      landOut.h = h;
      return h;
    }
    let landMesh;
    {
      const NR = hi ? 112 : 64, NSg = hi ? 200 : 120, RMAX = 4300;
      const nv = 1 + NR * NSg;
      const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3), slopeA = new Float32Array(nv);
      const rings = [0];
      for (let i = 1; i <= NR; i++) rings.push(RMAX * Math.pow(i / NR, 1.75));
      let vi = 0;
      const put = (x, z) => { const h = landH(x, z); pos[vi * 3] = x; pos[vi * 3 + 1] = h; pos[vi * 3 + 2] = z; vi++; };
      put(lakeC.x, lakeC.z);
      for (let i = 1; i <= NR; i++) for (let j = 0; j < NSg; j++) {
        const a = (j / NSg) * TAU + (i % 2) * (PI / NSg);
        put(lakeC.x + Math.cos(a) * rings[i], lakeC.z + Math.sin(a) * rings[i]);
      }
      const idx = [];
      for (let j = 0; j < NSg; j++) idx.push(0, 1 + ((j + 1) % NSg), 1 + j);
      for (let i = 1; i < NR; i++) for (let j = 0; j < NSg; j++) {
        const a = 1 + (i - 1) * NSg + j, b = 1 + (i - 1) * NSg + ((j + 1) % NSg), c = 1 + i * NSg + j, d = 1 + i * NSg + ((j + 1) % NSg);
        if (i % 2) idx.push(a, d, c, a, b, d); else idx.push(a, b, c, b, d, c);
      }
      const g = ctx.geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const nr = g.attributes.normal.array;
      const cSnow = new THREE.Color(0xfbfcff), cSnowS = new THREE.Color(0xd6e2ff), cRock = new THREE.Color(0xa8908a), cRock2 = new THREE.Color(0x8c7a88);
      const cGrass = new THREE.Color(0x7fd65a), cGrass2 = new THREE.Color(0x56b85a), cForest = new THREE.Color(0x2f8c4e), cSand = new THREE.Color(0xf4dca0), cBed = new THREE.Color(0x3aa6b8);
      const snowLine = Lw + Math.max(nearH * 0.95, farH * 0.46);
      for (let v = 0; v < nv; v++) {
        const x = pos[v * 3], h = pos[v * 3 + 1], z = pos[v * 3 + 2], ny = nr[v * 3 + 1];
        const n1 = vnoise3(x * 0.01, 2.2, z * 0.01), n2 = vnoise3(x * 0.003, 5.5, z * 0.003);
        _col.copy(cGrass).lerp(cGrass2, sstep(-0.3, 0.4, n1));
        _col.lerp(cForest, sstep(0.1, 0.35, n2) * sstep(Lw + 8, Lw + 30, h) * (1 - sstep(Lw + 380, Lw + 520, h)));
        _col.lerp(cRock, sstep(0.86, 0.72, ny) * 0.9);
        _col.lerp(cRock2, sstep(Lw + 260, Lw + 520, h) * 0.6);
        const snow = sstep(snowLine - 40, snowLine + 30, h + n1 * 60) * sstep(0.45, 0.62, ny + 0.1);
        _col.lerp(ny > 0.75 ? cSnow : cSnowS, snow);
        if (h < Lw + 3.5) _col.lerp(cSand, sstep(Lw + 3.5, Lw + 1.5, h));
        if (h < Lw - 0.5) _col.lerp(cBed, sstep(Lw - 0.5, Lw - 8, h));
        _col.multiplyScalar(COLK);
        col[v * 3] = _col.r; col[v * 3 + 1] = _col.g; col[v * 3 + 2] = _col.b;
        slopeA[v] = ny;
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeBoundingSphere();
      landMesh = new THREE.Mesh(g, ctx.matVC);
      landMesh.name = 'space.terrain';
      landG.add(landMesh);
    }
    // lac (plan simple, remplaçable par TT.Water)
    let lakeMesh = null;
    if (opts.lake !== false) {
      const NR = 26, NSg = 96, RR = lakeR * 1.7;
      const pos = [Math.fround(lakeC.x), Lw, lakeC.z], col = [];
      const cDeep = new THREE.Color(0x1a6fd0), cShal = new THREE.Color(0x46d6d8);
      _col.copy(cDeep).multiplyScalar(COLK); col.push(_col.r, _col.g, _col.b);
      for (let i = 1; i <= NR; i++) for (let j = 0; j < NSg; j++) {
        const a = (j / NSg) * TAU, r = RR * Math.pow(i / NR, 0.8);
        const x = lakeC.x + Math.cos(a) * r, z = lakeC.z + Math.sin(a) * r;
        pos.push(x, Lw, z);
        const depth = Lw - landH(x, z);
        _col.copy(cShal).lerp(cDeep, sstep(1, 12, depth)).multiplyScalar(COLK);
        col.push(_col.r, _col.g, _col.b);
      }
      const idx = [];
      for (let j = 0; j < NSg; j++) idx.push(0, 1 + ((j + 1) % NSg), 1 + j);
      for (let i = 1; i < NR; i++) for (let j = 0; j < NSg; j++) {
        const a = 1 + (i - 1) * NSg + j, b = 1 + (i - 1) * NSg + ((j + 1) % NSg), c = 1 + i * NSg + j, d = 1 + i * NSg + ((j + 1) % NSg);
        idx.push(a, b, c, b, d, c);
      }
      const g = ctx.geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      lakeMesh = new THREE.Mesh(g, ctx.toonVC({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      lakeMesh.name = 'space.lake';
      landG.add(lakeMesh);
    }
    // arbres (pins + feuillus), contours encrés
    {
      const mkTree = (pine) => {
        const parts = [];
        if (pine) {
          parts.push(paint(place(cyl(0.35, 0.5, 3, 6), 0, 1.5, 0), 0x8a5a3a));
          parts.push(paint(place(cyl(0, 3.4, 5.5, 7), 0, 5.2, 0), 0x3f9a50));
          parts.push(paint(place(cyl(0, 2.7, 4.5, 7), 0, 7.6, 0), 0x47aa58));
          parts.push(paint(place(cyl(0, 1.8, 3.4, 7), 0, 9.8, 0), 0x52b862));
        } else {
          parts.push(paint(place(cyl(0.4, 0.6, 4, 6), 0, 2, 0), 0x8a5a3a));
          parts.push(paint(place(new THREE.IcosahedronGeometry(3.4, 1), 0, 6.2, 0), 0x6cc85a));
          parts.push(paint(place(new THREE.IcosahedronGeometry(2.4, 1), 1.8, 5.2, 0.8), 0x5cb850));
        }
        const g = merge(parts);
        g.setAttribute('aHullN', new THREE.BufferAttribute(avgNormals(g), 3));
        return ctx.geo(g);
      };
      const nT = hi ? 800 : 320;
      const lists = [[], []];
      for (let tries = 0, c = 0; c < nT && tries < nT * 12; tries++) {
        const a = rand() * TAU, r = lakeR * 0.8 + Math.pow(rand(), 0.8) * 1900;
        const x = lakeC.x + Math.cos(a) * r, z = lakeC.z + Math.sin(a) * r;
        const h = landH(x, z);
        if (landOut.shoreD < 25 || landOut.dPath < 36) continue;
        if (h > Lw + 420 || h < Lw + 1.5) continue;
        const forest = vnoise3(x * 0.003, 5.5, z * 0.003);
        if (forest < -0.05 && rand() < 0.75) continue;
        // pente
        const hx = landH(x + 6, z), hz = landH(x, z + 6);
        if (Math.hypot(hx - h, hz - h) / 6 > 0.75) continue;
        const pine = h > Lw + 120 ? rand() < 0.9 : rand() < 0.45;
        lists[pine ? 0 : 1].push([x, h - 0.5, z, 1.0 + rand() * 1.1, rand() * TAU]);
        c++;
      }
      const tMat = spinToon(ctx), tInk = spinInk(ctx, 0.0, 0.18, 0.18);
      for (let t = 0; t < 2; t++) {
        const list = lists[t];
        if (!list.length) continue;
        const g = mkTree(t === 0);
        g.setAttribute('aSpin', new THREE.InstancedBufferAttribute(new Float32Array(list.length * 4), 4));
        const m = new THREE.InstancedMesh(g, tMat, list.length);
        const ink = new THREE.InstancedMesh(g, tInk, list.length);
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          _q.setFromAxisAngle(UP, o[4]);
          _m.compose(_p.set(o[0], o[1], o[2]), _q, _sc.set(o[3], o[3] * (0.9 + rand() * 0.3), o[3]));
          m.setMatrixAt(i, _m);
          const v = 0.85 + rand() * 0.3;
          m.setColorAt(i, _col.setRGB(v, v * (0.95 + rand() * 0.1), v));
        }
        ink.instanceMatrix = m.instanceMatrix;
        m.frustumCulled = ink.frustumCulled = false;
        ink.renderOrder = -1;
        landG.add(m, ink);
      }
    }
    // village au bord du lac + bateaux
    {
      let best = null;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        const sr = lakeShore(a);
        const x = lakeC.x + Math.cos(a) * (sr + 70), z = lakeC.z + Math.sin(a) * (sr + 70);
        const h = landH(x, z);
        const dP = landOut.dPath;
        const hx = landH(x + 20, z), hz = landH(x, z + 20);
        const sl = Math.hypot(hx - h, hz - h) / 20;
        const score = Math.min(dP, 400) - sl * 600 - Math.abs(h - Lw - 8) * 2;
        if (dP > 120 && (!best || score > best.score)) best = { a, sr, score };
      }
      const parts = [];
      if (best) {
        const WALL = [0xfff3e0, 0xffe4c8, 0xf8f0ff, 0xfff8d8], ROOF = [0xe25b4a, 0xf0843a, 0xc8483c, 0x7a5ad0];
        for (let i = 0; i < 9; i++) {
          const a = best.a + (i - 4) * 0.045 + (rand() - 0.5) * 0.02;
          const sr = lakeShore(a);
          const rr = sr + 45 + rand() * 70;
          const x = lakeC.x + Math.cos(a) * rr, z = lakeC.z + Math.sin(a) * rr;
          const h = landH(x, z);
          if (h < Lw + 1.5) continue;
          const yaw = -a + PI / 2;
          const w = 7 + rand() * 4, d = 6 + rand() * 3, hh = 5 + rand() * 3;
          const ca = Math.cos(yaw), sa = Math.sin(yaw);
          const P2 = (g, lx, ly, lz) => place(g, x + lx * ca + lz * sa, h + ly, z - lx * sa + lz * ca, 0, yaw, 0);
          parts.push(P2(paint(box(w, hh + 2, d), WALL[i % 4]), 0, hh / 2 - 1, 0));
          const roof = new THREE.CylinderGeometry(d * 0.62, d * 0.62, w + 1, 3, 1);
          place(roof, 0, 0, 0, 0, 0, PI / 2);
          place(roof, 0, 0, 0, -PI / 2, 0, 0);
          parts.push(P2(paint(place(roof, 0, 0, 0, 0, 0, 0, 1, 0.75, 1), ROOF[i % 4]), 0, hh + 1.2, 0));
          parts.push(P2(paint(box(1, 3, 1), 0xb8a8a0), w * 0.25, hh + 2.4, 0));
          parts.push(P2(paint(box(1.6, 1.6, 0.3), 0x6ac8ff), -w * 0.22, hh * 0.55, d / 2 + 0.1));
          parts.push(P2(paint(box(1.6, 2.6, 0.3), 0x8a5a3a), w * 0.2, 0.3, d / 2 + 0.1));
          if (i === 4) {
            parts.push(P2(paint(box(4, 18, 4), 0xfff3e0), 0, 8, -d));
            parts.push(P2(paint(cyl(0.01, 3.4, 9, 4), 0x7a5ad0), 0, 21.5, -d));
            parts.push(P2(paint(sph(0.8, 8, 6), 0xf6c744), 0, 26.5, -d));
          }
        }
        // ponton
        const ax = Math.cos(best.a), az = Math.sin(best.a);
        const px = lakeC.x + ax * (best.sr - 10), pz = lakeC.z + az * (best.sr - 10);
        parts.push(paint(place(box(4, 0.8, 60), px - ax * 20, Lw + 1.2, pz - az * 20, 0, Math.atan2(ax, az), 0), 0xc08a5a));
        // voiliers
        for (let i = 0; i < 4; i++) {
          const a = best.a + (i - 1.5) * 0.35;
          const rr = lakeR * (0.35 + rand() * 0.4);
          const x = lakeC.x + Math.cos(a) * rr, z = lakeC.z + Math.sin(a) * rr;
          if (Math.hypot(x - ex, z - ez) < 120) continue;
          const yaw = rand() * TAU;
          const hull = new THREE.CylinderGeometry(1.6, 0.9, 9, 6, 1);
          place(hull, 0, 0, 0, PI / 2, 0, 0, 1, 1, 0.5);
          parts.push(paint(place(hull, x, Lw + 0.6, z, 0, yaw, 0), i % 2 ? 0xffffff : 0xe25b4a));
          parts.push(paint(place(cyl(0.15, 0.15, 10, 5), x, Lw + 5.5, z), 0xc8b8a0));
          const sail = new THREE.BufferGeometry();
          sail.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.5, 0.3, 0, 10, 0.3, 0, 1.5, 4.5, 0, 1.5, 0.3, 0, 1.5, 4.5, 0, 10, 0.3], 3));
          sail.computeVertexNormals();
          const s2 = sail.clone();
          { const a2 = s2.attributes.position.array; for (let q = 0; q < a2.length; q += 9) { const t0 = [a2[q + 3], a2[q + 4], a2[q + 5]]; a2[q + 3] = a2[q + 6]; a2[q + 4] = a2[q + 7]; a2[q + 5] = a2[q + 8]; a2[q + 6] = t0[0]; a2[q + 7] = t0[1]; a2[q + 8] = t0[2]; } }
          s2.computeVertexNormals();
          parts.push(paint(place(sail, x, Lw, z, 0, yaw, 0), 0xfffbf0));
          parts.push(paint(place(s2, x, Lw, z, 0, yaw, 0), 0xfffbf0));
        }
      }
      if (parts.length) landG.add(inked(ctx, parts, 0.3));
    }

    // =========================================================================
    // ÉTAT / UPDATE
    // =========================================================================
    const lights = opts.lights || null;
    const prevLights = lights ? {
      sunC: lights.sun ? lights.sun.color.getHex() : 0, sunI: lights.sun ? lights.sun.intensity : 0,
      sunP: lights.sun ? lights.sun.position.clone() : null,
      hemiC: lights.hemi ? lights.hemi.color.getHex() : 0, hemiG: lights.hemi ? lights.hemi.groundColor.getHex() : 0, hemiI: lights.hemi ? lights.hemi.intensity : 0,
      ambI: lights.ambient ? lights.ambient.intensity : 0,
    } : null;
    const lighting = {
      sunDirection: SUN_DIR.clone(), sunColor: new THREE.Color(0xffffff), sunIntensity: 1.3,
      hemiSky: new THREE.Color(0x3a4a8a), hemiGround: new THREE.Color(0x2a5fa8), hemiIntensity: 0.45,
    };
    // palettes par phase (interpolées)
    const C_ = (h) => new THREE.Color(h);
    const PAL = {
      spaceBg: C_(0x050818),
      airZenA: C_(0x0b1d5c), airZenB: C_(0x1d66d0), airZenC: C_(0x2fb0e0),
      airMidA: C_(0x2a4fa8), airMidB: C_(0x5aa8ea), airMidC: C_(0x8fe0ea),
      horA: C_(0xff9a7a), horB: C_(0xffcfb8), horC: C_(0xd2eef2),
      glow: C_(0xff8a5a), white: C_(0xf3f5fb), deckWhite: C_(0xfbf2f2),
      sunSpace: C_(0xffffff), sunEntry: C_(0xffd2a0), sunDay: C_(0xfff0d8),
      hemiSkySpace: C_(0x3a4a8a), hemiGroundSpace: C_(0x2a5fa8),
      hemiSkyDay: C_(0x8fe0ea), hemiGroundDay: C_(0xffd9b8),
      haloA: C_(0xd8f6ff), haloB: C_(0x3a8cff), haloGlowA: C_(0xffd0a0), haloGlowB: C_(0xff6a5a),
      dustSpace: C_(0xc8d8ff), dustEmber: C_(0xffa040), dustMist: C_(0xffffff),
    };
    const _c1 = new THREE.Color(), _c2 = new THREE.Color();
    const _v1 = new V3(), _v2 = new V3(), _v3 = new V3(), _fwd = new V3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
    const st = {
      k: 0, s: 0, idx: 0, first: true, below: 0, phase: '', phaseIdx: -1, inCloud: false, fogIn: 0,
      hx: F.x, hz: F.z, fx: F.x, fz: F.z, firstH: true, ssTimer: 1.5, ssCool: 0, fbTimer: 4, satCool: 0, time: 0,
    };
    const EV_SS = { position: new V3() };
    const EV_SAT = { position: new V3(), type: '' };
    const EV_PH = { phase: '', index: 0, k: 0 };
    const EV_CL = { k: 0 };
    const EV_MET = { position: new V3() };
    const PHASES = ['moon', 'space', 'approach', 'atmosphere', 'clouds', 'land'];
    const PHASE_K = [0, 0.1, 0.6, 0.72, 0.8, 0.9];

    function camProgress(cp) {
      const W0 = 40, W1 = 90;
      let s;
      if (st.first) { s = projectPath(P, cp.x, cp.y, cp.z, 0, P.n - 1); st.first = false; }
      else {
        s = projectPath(P, cp.x, cp.y, cp.z, st.idx - W0, st.idx + W1);
        if (P.d2 > 150 * 150) s = projectPath(P, cp.x, cp.y, cp.z, 0, P.n - 1);
      }
      st.idx = Math.round(s / P.step);
      return s;
    }

    function spawnStreak(camera, strength) {
      let o = null;
      for (let i = 0; i < NSS; i++) if (!SS[i].on) { o = SS[i]; break; }
      if (!o) return;
      camera.getWorldDirection(_fwd);
      // direction de départ autour du regard, plutôt en haut
      const yaw = (rand() - 0.5) * 1.6, pitch = -0.05 + rand() * 0.55;
      _v1.set(_fwd.x, 0, _fwd.z);
      if (_v1.lengthSq() < 1e-4) _v1.set(st.hx, 0, st.hz);
      _v1.normalize();
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const fx = _v1.x * cy - _v1.z * sy, fz = _v1.x * sy + _v1.z * cy;
      const el = Math.max(-0.3, Math.asin(clamp(_fwd.y, -1, 1)) * 0.6 + pitch);
      o.ax = fx * Math.cos(el); o.ay = Math.sin(el); o.az = fz * Math.cos(el);
      // direction de déplacement ⟂, vers le bas
      _v2.set(rand() - 0.5, -0.6 - rand() * 0.5, rand() - 0.5);
      _v3.set(o.ax, o.ay, o.az);
      _v2.addScaledVector(_v3, -_v2.dot(_v3)).normalize();
      o.bx = _v2.x; o.by = _v2.y; o.bz = _v2.z;
      o.ang = (16 + rand() * 22) * DEG;
      o.len = (5 + rand() * 9) * DEG;
      o.dur = 0.6 + rand() * 0.8;
      o.w = (0.8 + rand() * 0.8) * strength;
      o.t = 0; o.on = true;
      if (st.ssCool <= 0) {
        st.ssCool = 1.2;
        EV_SS.position.set(camera.position.x + o.ax * 600, camera.position.y + o.ay * 600, camera.position.z + o.az * 600);
        TT.emit('shootingStar', EV_SS);
      }
    }
    function writeStreak(i, o) {
      const p = clamp(o.t / o.dur, 0, 1);
      const ph = o.ang * p, pt = Math.max(0, ph - o.len * (0.4 + 0.6 * Math.min(1, p * 3)));
      const env = Math.min(1, p * 6) * (1 - sstep(0.65, 1, p));
      // tête et queue sur le grand cercle
      const hx = o.ax * Math.cos(ph) + o.bx * Math.sin(ph), hy = o.ay * Math.cos(ph) + o.by * Math.sin(ph), hz = o.az * Math.cos(ph) + o.bz * Math.sin(ph);
      const tx = o.ax * Math.cos(pt) + o.bx * Math.sin(pt), ty = o.ay * Math.cos(pt) + o.by * Math.sin(pt), tz = o.az * Math.cos(pt) + o.bz * Math.sin(pt);
      // côté = (tête - queue) × tête
      const dx = hx - tx, dy = hy - ty, dz = hz - tz;
      let sx = dy * hz - dz * hy, sy = dz * hx - dx * hz, sz = dx * hy - dy * hx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl; sy /= sl; sz /= sl;
      const R = 900, wH = 2.4 * o.w, wT = 0.5 * o.w;
      const b = i * 12;
      ssPos[b] = tx * R - sx * wT; ssPos[b + 1] = ty * R - sy * wT; ssPos[b + 2] = tz * R - sz * wT;
      ssPos[b + 3] = tx * R + sx * wT; ssPos[b + 4] = ty * R + sy * wT; ssPos[b + 5] = tz * R + sz * wT;
      ssPos[b + 6] = hx * R - sx * wH; ssPos[b + 7] = hy * R - sy * wH; ssPos[b + 8] = hz * R - sz * wH;
      ssPos[b + 9] = hx * R + sx * wH; ssPos[b + 10] = hy * R + sy * wH; ssPos[b + 11] = hz * R + sz * wH;
      const a = env * Math.min(1, o.w);
      ssA[i * 4] = ssA[i * 4 + 1] = ssA[i * 4 + 2] = ssA[i * 4 + 3] = a;
    }

    function spawnFireball(camera) {
      let o = null, oi = -1;
      for (let i = 0; i < NF; i++) if (!FB[i].on) { o = FB[i]; oi = i; break; }
      if (!o) return;
      const sAhead = st.s + 180 + rand() * 260;
      if (sAhead > L * 0.66) return;
      pathAt(P, sAhead, _v1);
      tangentAt(sAhead, _v2);
      perpBasis(_v2, _v3, _fwd);
      const a = rand() * TAU, d = 90 + rand() * 180;
      const cx = _v1.x + (_v3.x * Math.cos(a) + _fwd.x * Math.sin(a)) * d;
      const cy = _v1.y + (_v3.y * Math.cos(a) + _fwd.y * Math.sin(a)) * d + 40;
      const cz = _v1.z + (_v3.z * Math.cos(a) + _fwd.z * Math.sin(a)) * d;
      // direction : à travers le champ de vision, en descendant
      let vx = _v3.x * (rand() < 0.5 ? -1 : 1) + _v2.x * 0.3, vy = -0.45 - rand() * 0.3, vz = _v3.z * (rand() < 0.5 ? -1 : 1) + _v2.z * 0.3;
      const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl;
      const half = 260, speed = 150 + rand() * 80;
      // vérifie le couloir sur toute la trajectoire (échantillons locaux)
      const i0 = Math.round((sAhead - 600) / P.step), i1 = Math.round((sAhead + 600) / P.step);
      for (let q = -1; q <= 1.001; q += 0.1) {
        if (distPath(P, cx + vx * half * q, cy + vy * half * q, cz + vz * half * q, i0, i1) < 55) return;
      }
      o.ox = cx - vx * half; o.oy = cy - vy * half; o.oz = cz - vz * half;
      o.vx = vx * speed; o.vy = vy * speed; o.vz = vz * speed;
      o.dur = (2 * half) / speed; o.t = 0; o.on = true;
      o.r = 2.5 + rand() * 3; o.len = 70 + rand() * 60;
      o.passed = false;
      o.idx = oi;
    }

    // écrit un uniform scalaire seulement s'il change (évite les nombres « boxés » par V8 à chaque frame)
    const su = (u, v) => { if (u.value !== v) u.value = v; };
    let lastPhaseI = -1;
    function update(dt, time, camera, racers) {
      if (!camera) return;
      dt = dt > 0.1 ? 0.1 : dt < 0 ? 0 : dt;
      st.time = time;
      su(shared.time, time);
      su(ctx.uTime, time);
      const cp = camera.position;
      const s = camProgress(cp);
      st.s = s;
      const k = s / L;
      st.k = k;

      // ---- facteurs de phase ----
      const sp = 1 - sstep(0.64, 0.8, k);
      const atmo = sstep(0.66, 0.79, k);
      const glow = sstep(0.66, 0.72, k) * (1 - sstep(0.77, 0.84, k));
      const dayK = sstep(0.78, 0.92, k);
      const earthA = 1 - sstep(0.75, 0.775, k);
      const starsA = 1 - sstep(0.64, 0.77, k);

      // ---- cap lissé (regard 500 m plus loin sur le toboggan) + soleil ----
      pathAt(P, s, _v1); pathAt(P, Math.min(L, s + 500), _v2);
      {
        let hx = _v2.x - _v1.x, hz = _v2.z - _v1.z;
        const hl = Math.hypot(hx, hz);
        if (hl > 20) { hx /= hl; hz /= hl; } else { hx = st.hx; hz = st.hz; }
        if (st.firstH) { st.hx = hx; st.hz = hz; st.firstH = false; }
        st.hx = TT.damp(st.hx, hx, 0.5, dt); st.hz = TT.damp(st.hz, hz, 0.5, dt);
        const nl = Math.hypot(st.hx, st.hz) || 1;
        st.fx = st.hx / nl; st.fz = st.hz / nl;
      }
      const fx = st.fx, fz = st.fz;
      hDir(fx, fz, kf(SUN_K, SUN_AZV, k), kf(SUN_K, SUN_ELV, k), SUN_DIR);
      const projH = ((window.innerHeight || 720) * 0.5) / Math.tan((camera.fov || 60) * 0.5 * DEG);

      // ---- ciel qui suit la caméra ----
      skyG.position.copy(cp);
      su(starU.uAlpha, starsA);
      starsDim.visible = starsBright.visible = starsA > 0.01;
      dome.visible = atmo < 0.999;
      airDome.visible = atmo > 0.001;
      su(airMat.uniforms.uA, atmo);
      su(airMat.uniforms.uGlow, glow * 0.85);
      {
        const u = airMat.uniforms;
        const t1 = sstep(0.66, 0.77, k), t2 = Math.max(sstep(0.82, 0.93, k), st.below);
        u.uZen.value.copy(PAL.airZenA).lerp(PAL.airZenB, t1).lerp(PAL.airZenC, t2);
        u.uMid.value.copy(PAL.airMidA).lerp(PAL.airMidB, t1).lerp(PAL.airMidC, t2);
        u.uHor.value.copy(PAL.horA).lerp(PAL.horB, t1).lerp(PAL.horC, t2);
      }
      su(sunU.uAlpha, 1 - atmo * 0.55);
      su(sunU.uSize, 900 * Math.tan((15 - atmo * 6) * DEG));

      // planètes (dérive vers l'arrière, fondu à l'entrée)
      const plA = 1 - sstep(0.62, 0.72, k);
      saturn.visible = mars.visible = plA > 0.01;
      if (plA > 0.01) {
        hDir(fx, fz, 36 + 34 * k, 20 - 6 * k, _v1);
        const thS = (4.0 + 2.2 * sstep(0.05, 0.5, k)) * DEG;
        const rS = 1000 * Math.sin(thS);
        saturn.position.copy(_v1).multiplyScalar(1000);
        saturn.scale.setScalar(rS);
        su(saturn.material.uniforms.uAlpha, plA);
        su(saturn.material.uniforms.uInk, inkNdv(Math.sin(thS), projH, 1.8));
        ring.material.uniforms.uPC.value.copy(saturn.position);
        su(ring.material.uniforms.uPR, rS);
        su(ring.material.uniforms.uAlpha, plA);
        hDir(fx, fz, -44 - 24 * k, 9 + 4 * k, _v1);
        const thM = (1.9 + 0.8 * k) * DEG, rM = 1000 * Math.sin(thM);
        mars.position.copy(_v1).multiplyScalar(1000);
        mars.scale.setScalar(rM);
        su(mars.material.uniforms.uAlpha, plA);
        su(mars.material.uniforms.uInk, inkNdv(Math.sin(thM), projH, 1.6));
        mars.rotation.y = time * 0.03;
      }

      // ---- Terre ----
      earthG.visible = earthA > 0.002;
      if (earthG.visible) {
        const th = kf(EARTH_TH_K, EARTH_TH_V, k) * DEG;
        const el = kf(EARTH_EL_K, EARTH_EL_V, k) * DEG;
        const D = 1000, R = D * Math.sin(th);
        _v3.set(fx * Math.cos(el), Math.sin(el), fz * Math.cos(el));
        earthG.position.copy(_v3).multiplyScalar(D);
        earth.scale.setScalar(R);
        eClouds.scale.setScalar(R * 1.012);
        halo.scale.setScalar(R * 1.1);
        haloU.uC.value.copy(earthG.position);
        su(haloU.uR, R); su(haloU.uRh, R * 1.1);
        su(haloU.uAlpha, earthA * (1 - sstep(0.7, 0.79, k)));
        haloU.uCol1.value.copy(PAL.haloA).lerp(PAL.haloGlowA, glow);
        haloU.uCol2.value.copy(PAL.haloB).lerp(PAL.haloGlowB, glow);
        _q1.setFromAxisAngle(earthAxis, time * 0.012 + 2.2);
        earthSpin.quaternion.multiplyQuaternions(earthTilt, _q1);
        eClouds.rotation.y = time * 0.006;
        su(earthMat.uniforms.uInk, inkNdv(Math.sin(th), projH, 2.0));
        su(earthMat.uniforms.uAlpha, earthA);
        su(cloudsMat.uniforms.uAlpha, earthA);
        const haze = sstep(0.68, 0.75, k) * 0.45;
        su(earthMat.uniforms.uHaze, haze);
        su(cloudsMat.uniforms.uHaze, haze * 0.5);
        su(cloudsMat.uniforms.uCover, 0.2 * sstep(0.65, 0.745, k));
        hazeC.copy(PAL.deckWhite);
      }

      // ---- étoiles filantes ----
      st.ssCool -= dt;
      const ssRate = k < 0.1 ? 0.5 : sp;
      if (ssRate > 0.05) {
        st.ssTimer -= dt * ssRate;
        if (st.ssTimer <= 0) { spawnStreak(camera, ssRate); st.ssTimer = 0.5 + rand() * 1.4; }
      }
      let anySS = false;
      for (let i = 0; i < NSS; i++) {
        const o = SS[i];
        if (!o.on) { if (ssA[i * 4] !== 0) { ssA[i * 4] = ssA[i * 4 + 1] = ssA[i * 4 + 2] = ssA[i * 4 + 3] = 0; anySS = true; } continue; }
        o.t += dt;
        if (o.t >= o.dur) { o.on = false; }
        writeStreak(i, o);
        anySS = true;
      }
      if (anySS) { ssGeo.attributes.position.needsUpdate = true; ssGeo.attributes.aA.needsUpdate = true; }
      streaks.visible = starsA > 0.01;

      // ---- visibilité des groupes ----
      moonG.visible = k < 0.72;
      spaceG.visible = k < 0.735;
      for (let i = 0; i < rockMeshes.length; i++) rockMeshes[i].visible = k < 0.735;
      deckG.visible = k > 0.733;
      landG.visible = k > 0.745;
      beacons.visible = k < 0.735;

      // ---- satellites ----
      if (spaceG.visible) {
        st.satCool -= dt;
        for (let i = 0; i < sats.length; i++) {
          const o = sats[i];
          const q = Math.sin(time * 0.04 + o.ph);
          const a = time * o.w + o.ph;
          o.mesh.position.set(o.ax + o.dx * q + Math.cos(a) * o.orbitR, o.ay + o.dy * q + Math.sin(a * 0.7) * o.orbitR * 0.35, o.az + o.dz * q + Math.sin(a) * o.orbitR);
          _q1.setFromAxisAngle(o.spinAx, time * o.spinW);
          o.mesh.quaternion.multiplyQuaternions(o.baseQ, _q1);
          const d = o.mesh.position.distanceTo(cp);
          if (!o.near && d < o.r + 170) {
            o.near = true;
            if (st.satCool <= 0) { st.satCool = 2.5; EV_SAT.position.copy(o.mesh.position); EV_SAT.type = o.type; TT.emit('satellitePass', EV_SAT); }
          } else if (o.near && d > o.r + 320) o.near = false;
        }
        for (let i = 0; i < beaconData.length; i++) {
          const b = beaconData[i];
          _v1.set(b.lx, b.ly, b.lz).applyQuaternion(b.sat.mesh.quaternion).add(b.sat.mesh.position);
          bPos[i * 3] = _v1.x; bPos[i * 3 + 1] = _v1.y; bPos[i * 3 + 2] = _v1.z;
        }
        bGeo.attributes.position.needsUpdate = true;
        // météores enflammés
        if (k > 0.1 && k < 0.62) {
          st.fbTimer -= dt;
          if (st.fbTimer <= 0) { spawnFireball(camera); st.fbTimer = 4 + rand() * 5; }
        }
        let anyF = false;
        for (let i = 0; i < NF; i++) {
          const o = FB[i];
          const b = i * 12;
          if (!o.on) {
            if (fA[i * 4] !== 0) { fA[i * 4] = fA[i * 4 + 1] = fA[i * 4 + 2] = fA[i * 4 + 3] = 0; anyF = true; _m.makeScale(0, 0, 0); fireRock.setMatrixAt(i, _m); fireRock.instanceMatrix.needsUpdate = true; }
            continue;
          }
          o.t += dt;
          if (o.t >= o.dur) o.on = false;
          const hx = o.ox + o.vx * o.t, hy = o.oy + o.vy * o.t, hz = o.oz + o.vz * o.t;
          const vl = Math.hypot(o.vx, o.vy, o.vz);
          const ux = o.vx / vl, uy = o.vy / vl, uz = o.vz / vl;
          const tl = o.len * Math.min(1, o.t * 2);
          const tx = hx - ux * tl, ty = hy - uy * tl, tz = hz - uz * tl;
          // côté ⟂ (direction, regard)
          const wx = hx - cp.x, wy = hy - cp.y, wz = hz - cp.z;
          let sx = uy * wz - uz * wy, sy = uz * wx - ux * wz, sz = ux * wy - uy * wx;
          const sl = Math.hypot(sx, sy, sz) || 1;
          const wH = o.r * 1.5, wT = o.r * 0.3;
          sx /= sl; sy /= sl; sz /= sl;
          fPos[b] = tx - sx * wT; fPos[b + 1] = ty - sy * wT; fPos[b + 2] = tz - sz * wT;
          fPos[b + 3] = tx + sx * wT; fPos[b + 4] = ty + sy * wT; fPos[b + 5] = tz + sz * wT;
          fPos[b + 6] = hx - sx * wH + ux * o.r; fPos[b + 7] = hy - sy * wH + uy * o.r; fPos[b + 8] = hz - sz * wH + uz * o.r;
          fPos[b + 9] = hx + sx * wH + ux * o.r; fPos[b + 10] = hy + sy * wH + uy * o.r; fPos[b + 11] = hz + sz * wH + uz * o.r;
          const env = o.on ? Math.min(1, o.t * 3) * (1 - sstep(0.8, 1, o.t / o.dur)) : 0;
          fA[i * 4] = fA[i * 4 + 1] = fA[i * 4 + 2] = fA[i * 4 + 3] = env;
          _q.setFromAxisAngle(UP, o.t * 2);
          _m.compose(_v1.set(hx, hy, hz), _q, _v2.set(o.r, o.r, o.r).multiplyScalar(o.on ? 1 : 0));
          fireRock.setMatrixAt(i, _m);
          fireRock.instanceMatrix.needsUpdate = true;
          anyF = true;
          if (!o.passed && wx * wx + wy * wy + wz * wz < 320 * 320) { o.passed = true; EV_MET.position.set(hx, hy, hz); TT.emit('meteorPass', EV_MET); }
        }
        if (anyF) { fGeo.attributes.position.needsUpdate = true; fGeo.attributes.aA.needsUpdate = true; }
      }

      // ---- astronautes ----
      for (let i = 0; i < astronauts.length; i++) {
        const a = astronauts[i];
        if (!a.root.parent || !a.root.parent.visible) continue;
        a.arm.rotation.z = -0.45 + Math.sin(time * 6 + a.ph) * 0.42;
        let tx = cp.x - a.root.position.x, tz = cp.z - a.root.position.z;
        const want = Math.atan2(tx, tz);
        a.yaw = a.yaw + TT.wrapAngle(want - a.yaw) * Math.min(1, dt * 2);
        a.root.rotation.y = a.yaw;
        if (a.float) {
          a.root.position.set(a.base.x, a.base.y + Math.sin(time * 0.8 + a.ph) * 1.5, a.base.z);
          a.root.rotation.z = Math.sin(time * 0.5 + a.ph) * 0.15;
          a.root.rotation.x = Math.sin(time * 0.37) * 0.1;
        }
      }
      // ---- rover ----
      if (moonG.visible) {
        rover.a += dt * 0.09;
        const ra = rover.a;
        rover.root.position.set(rover.cx + Math.cos(ra) * rover.R, rover.y + Math.abs(Math.sin(time * 5)) * 0.05, rover.cz + Math.sin(ra) * rover.R);
        rover.root.rotation.y = -ra; // tangent au cercle
        const wa = time * 1.4;
        for (let i = 0; i < 6; i++) {
          const w = rover.wheelPos[i];
          _q.setFromAxisAngle(_v1.set(1, 0, 0), wa);
          _m.compose(_v2.set(w[0], w[1], w[2]), _q, _v3.set(1, 1, 1));
          rover.wheels.setMatrixAt(i, _m);
        }
        rover.wheels.instanceMatrix.needsUpdate = true;
        // la tête regarde la caméra
        _v1.copy(cp); rover.root.worldToLocal(_v1);
        const hy = Math.atan2(_v1.x, _v1.z);
        rover.head.rotation.y = clamp(hy, -1.4, 1.4) * 0.8 + Math.sin(time * 1.3) * 0.15;
      }

      // ---- nuages : dedans / dehors ----
      let fogIn = 0;
      if (deckG.visible) {
        const vis = sstep(0.735, 0.752, k);
        su(deckTopMat.uniforms.uVis, vis);
        su(deckBotMat.uniforms.uVis, vis * (1 - 0.7 * sstep(0.885, 0.97, k)));
        su(cloudMat.uniforms.uVis, vis);
        deckTopMesh.material.depthWrite = vis > 0.95;
        const hr = Math.hypot(cp.x - deckC.x, cp.z - deckC.z);
        if (hr < RD * 0.85) fogIn = sstep(deckTop + 30, deckTop - 10, cp.y) * sstep(deckBase - 30, deckBase + 10, cp.y);
        st.below = deckG.visible ? sstep(deckBase + 5, deckBase - 25, cp.y) : 0;
        su(cloudMat.uniforms.uBelow, st.below);
        // vue de dessous : la nappe supérieure bosselée montrerait ses flancs en incidence rasante
        deckTopMesh.visible = cp.y > deckBase - 4;
      }
      st.fogIn = fogIn;
      if (!st.inCloud && fogIn > 0.6) { st.inCloud = true; EV_CL.k = k; TT.emit('cloudEnter', EV_CL); }
      else if (st.inCloud && fogIn < 0.3) { st.inCloud = false; EV_CL.k = k; TT.emit('cloudExit', EV_CL); }

      // ---- brouillard / fond ----
      {
        // au-dessus des nuages : espace → horizon d'atmosphère, brouillard très léger ;
        // sous les nuages : brume d'horizon ; dans les nuages : brume blanche serrée
        const hor = airMat.uniforms.uHor.value;
        _c1.copy(PAL.spaceBg).lerp(hor, atmo);
        _c1.lerp(hor, st.below);
        _c1.lerp(PAL.white, fogIn);
        myBg.copy(_c1);
        myFog.color.copy(_c1);
        let near = Math.exp(lerp(Math.log(1e5), Math.log(1800), atmo)), far = Math.exp(lerp(Math.log(2e5), Math.log(7500), atmo));
        near = lerp(near, 900, st.below); far = lerp(far, 9000, st.below);
        near = lerp(near, 2, fogIn); far = lerp(far, 85, fogIn);
        myFog.near = near; myFog.far = far;
        su(fogU.uFogN, near); su(fogU.uFogF, far);
      }

      // ---- poussière autour de la caméra ----
      {
        dustU.uCam.value.copy(cp);
        const h = (window.innerHeight || 720) * pxRatio;
        su(dustU.uProj, (h * 0.5) / Math.tan((camera.fov || 60) * 0.5 * DEG));
        const ember = glow;
        if (fogIn > 0.02) {
          dustU.uColor.value.copy(PAL.dustMist); su(dustU.uMaxPx, 260 * pxRatio); su(dustU.uSizeW, 9); su(dustU.uBox, 140); su(dustU.uAlpha, fogIn * fogIn * 0.75); su(dustU.uSoft, 1);
        } else if (ember > 0.05) {
          dustU.uColor.value.copy(PAL.dustEmber); su(dustU.uMaxPx, 7 * pxRatio); su(dustU.uSizeW, 0.9); su(dustU.uBox, 150); su(dustU.uAlpha, ember); su(dustU.uSoft, 0.6);
        } else {
          dustU.uColor.value.copy(PAL.dustSpace); su(dustU.uMaxPx, 2.6 * pxRatio); su(dustU.uSizeW, 0.32); su(dustU.uBox, 160); su(dustU.uAlpha, sp * 0.55 * (k > 0.04 ? 1 : 0.3)); su(dustU.uSoft, 0);
        }
        dust.visible = dustU.uAlpha.value > 0.01;
      }

      // ---- lumières ----
      {
        const ent = sstep(0.64, 0.76, k);
        lighting.sunColor.copy(PAL.sunSpace).lerp(PAL.sunEntry, ent).lerp(PAL.sunDay, dayK);
        lighting.sunIntensity = lerp(lerp(1.35, 1.25, ent), 1.2, dayK) * (1 - fogIn * 0.25);
        lighting.hemiSky.copy(PAL.hemiSkySpace).lerp(PAL.hemiSkyDay, atmo);
        lighting.hemiGround.copy(PAL.hemiGroundSpace).lerp(PAL.hemiGroundDay, atmo);
        lighting.hemiIntensity = lerp(0.45, 0.62, atmo) + fogIn * 0.25;
        if (lights) {
          if (lights.sun) {
            lights.sun.color.copy(lighting.sunColor); lights.sun.intensity = lighting.sunIntensity;
            const tg = lights.sun.target ? lights.sun.target.position : null;
            lights.sun.position.copy(SUN_DIR).multiplyScalar(200);
            if (tg) lights.sun.position.add(tg);
          }
          if (lights.hemi) { lights.hemi.color.copy(lighting.hemiSky); lights.hemi.groundColor.copy(lighting.hemiGround); lights.hemi.intensity = lighting.hemiIntensity; }
        }
      }

      // ---- phase ----
      let pi = 0;
      for (let i = PHASE_K.length - 1; i >= 0; i--) if (k >= PHASE_K[i]) { pi = i; break; }
      if (pi !== lastPhaseI) {
        // hystérésis légère
        const edge = PHASE_K[Math.max(pi, lastPhaseI)];
        if (lastPhaseI < 0 || Math.abs(k - edge) > 0.004) {
          lastPhaseI = pi;
          st.phase = PHASES[pi]; st.phaseIdx = pi;
          EV_PH.phase = st.phase; EV_PH.index = pi; EV_PH.k = k;
          TT.emit('spacePhase', EV_PH);
        }
      }
    }

    function progressAt(pos) {
      const s = projectPath(P, pos.x, pos.y, pos.z, 0, P.n - 1);
      return clamp(s / L, 0, 1);
    }

    let disposed = false;
    function dispose() {
      if (disposed) return;
      disposed = true;
      if (root.parent) root.parent.remove(root);
      root.traverse((o) => { if (o.isInstancedMesh && o.dispose) o.dispose(); });
      ctx.dispose();
      if (scene.fog === myFog) scene.fog = prevFog;
      if (scene.background === myBg) scene.background = prevBg;
      if (lights && prevLights) {
        if (lights.sun) { lights.sun.color.setHex(prevLights.sunC); lights.sun.intensity = prevLights.sunI; if (prevLights.sunP) lights.sun.position.copy(prevLights.sunP); }
        if (lights.hemi) { lights.hemi.color.setHex(prevLights.hemiC); lights.hemi.groundColor.setHex(prevLights.hemiG); lights.hemi.intensity = prevLights.hemiI; }
        if (lights.ambient) lights.ambient.intensity = prevLights.ambI;
      }
    }

    const buildMs = performance.now() - t0;
    const handle = {
      group: root,
      update, dispose, progressAt,
      sky: { background: myBg, fog: myFog },
      lighting,
      water: { x: lakeC.x, y: Lw, z: lakeC.z, radius: lakeR, mesh: lakeMesh },
      moon: { x: Cx, y: Cy, z: Cz, radius: Rm },
      clouds: { top: deckTop, base: deckBase, x: deckC.x, z: deckC.z, radius: RD },
      groups: { sky: skyG, moon: moonG, space: spaceG, clouds: deckG, land: landG },
      objects: { satellites: sats.map((o) => ({ type: o.type, mesh: o.mesh, r: o.r })), astronauts: astronauts.map((a) => a.root), rover: rover.root, base: stats.base },
      get k() { return st.k; },
      get phase() { return st.phase; },
      get inCloud() { return st.inCloud; },
      groundAt(x, z) { return landH(x, z); },
      // outillage / tests : force une étoile filante ou un météore devant la caméra
      debugSpawn(kind, camera) { if (kind === 'meteor') { st.fbTimer = 0; for (let i = 0; i < 6; i++) spawnFireball(camera); } else spawnStreak(camera, 1); },
      stats() {
        let rocks = 0; for (const l of rockList) rocks += l.length;
        return { buildMs: Math.round(buildMs), satellites: sats.length, rocks, lobes: lobes.length, craters: craters.length, moonRadius: Rm, phase: st.phase, k: +st.k.toFixed(4) };
      },
    };
    return handle;
  }

  TT.Space = { build };
})();
