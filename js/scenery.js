// TOUTATOUR — décor (scenery.js) : ciel BD, nuages, îles de conte, bouées, arche ARRIVÉE,
// vortex magique, requin, bulle SUPERVITESSE, ponton de départ.
// API : TT.Scenery.{ createSky, createIsland, createBuoy, createBuoyField, createFinishArch,
//                    createVortex, createShark, createBonus, createStartPontoon, triangles }
// Toutes les géométries sont fusionnées par objet (couleurs par sommet) pour limiter les draw calls.
// Contours : « inverted hull » cuit dans une géométrie séparée (extrusion le long des normales
// moyennées) rendue avec TT.outlineMaterial — même rendu que TT.addOutline, mais correct sur des
// formes concaves/fusionnées et compatible InstancedMesh.
(function () {
  'use strict';
  const TT = window.TT;
  const P = TT.PALETTE;
  const PI = Math.PI, TAU = Math.PI * 2;
  const SUN = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const FONT = '"Luckiest Guy", "Bangers", "Lilita One", "Arial Black", "Arial Rounded MT Bold", Impact, "Helvetica Neue", Arial, sans-serif';

  // ---------------------------------------------------------------------------
  // Utilitaires de construction (jamais appelés dans les update)
  // ---------------------------------------------------------------------------
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler();
  const _p = new THREE.Vector3(), _sc = new THREE.Vector3(), _col = new THREE.Color();
  const C = (hex) => new THREE.Color(hex);

  function flat(g) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    return g;
  }

  // Transforme la géométrie en place (rotation Euler XYZ puis translation, échelle optionnelle).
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

  function paint(g, hex) {
    g = flat(g);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    _col.setHex(hex);
    for (let i = 0; i < n; i++) { a[i * 3] = _col.r; a[i * 3 + 1] = _col.g; a[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }

  // fn(x, y, z, nx, ny, nz, out: THREE.Color)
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

  // Fusion non indexée (position, normal, color ; couleur absente = blanc).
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
      else col.fill(1, o, o + c);
      o += c;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }

  const key = (a, i) => Math.round(a[i] * 256) + ',' + Math.round(a[i + 1] * 256) + ',' + Math.round(a[i + 2] * 256);

  // Normales lisses par position (gère les coutures UV des sphères/lathe/tubes).
  function smoothNormals(g) {
    g = flat(g);
    const p = g.attributes.position.array, n = p.length;
    const acc = new Map(), keys = new Array(n / 3);
    for (let i = 0; i < n; i += 9) {
      const ax = p[i], ay = p[i + 1], az = p[i + 2];
      const ux = p[i + 3] - ax, uy = p[i + 4] - ay, uz = p[i + 5] - az;
      const vx = p[i + 6] - ax, vy = p[i + 7] - ay, vz = p[i + 8] - az;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      for (let j = 0; j < 3; j++) {
        const k = key(p, i + j * 3);
        keys[i / 3 + j] = k;
        let s = acc.get(k);
        if (!s) { s = [0, 0, 0]; acc.set(k, s); }
        s[0] += cx; s[1] += cy; s[2] += cz;
      }
    }
    const nr = new Float32Array(n);
    for (let v = 0; v < n / 3; v++) {
      const s = acc.get(keys[v]);
      const l = Math.hypot(s[0], s[1], s[2]) || 1;
      nr[v * 3] = s[0] / l; nr[v * 3 + 1] = s[1] / l; nr[v * 3 + 2] = s[2] / l;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    return g;
  }

  // Coque de contour : copie extrudée de t le long des normales moyennées par position.
  function hullGeom(g0, t) {
    const src = flat(g0);
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(src.attributes.position.array);
    const nr = src.attributes.normal.array, n = p.length / 3;
    const acc = new Map(), keys = new Array(n);
    for (let v = 0; v < n; v++) {
      const k = key(p, v * 3);
      keys[v] = k;
      let s = acc.get(k);
      if (!s) { s = [0, 0, 0]; acc.set(k, s); }
      s[0] += nr[v * 3]; s[1] += nr[v * 3 + 1]; s[2] += nr[v * 3 + 2];
    }
    for (let v = 0; v < n; v++) {
      const s = acc.get(keys[v]);
      const l = Math.hypot(s[0], s[1], s[2]);
      if (l > 1e-5) { p[v * 3] += (s[0] / l) * t; p[v * 3 + 1] += (s[1] / l) * t; p[v * 3 + 2] += (s[2] / l) * t; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nr), 3));
    g.computeBoundingSphere();
    return g;
  }

  function clampY(g, yMin, yMax) {
    const p = g.attributes.position.array, n = g.attributes.normal ? g.attributes.normal.array : null;
    for (let i = 1; i < p.length; i += 3) {
      if (yMin != null && p[i] < yMin) { p[i] = yMin; if (n) { n[i - 1] = 0; n[i] = -1; n[i + 1] = 0; } }
      else if (yMax != null && p[i] > yMax) { p[i] = yMax; if (n) { n[i - 1] = 0; n[i] = 1; n[i + 1] = 0; } }
    }
    g.attributes.position.needsUpdate = true;
    return g;
  }

  function inkMesh(geom) {
    const o = new THREE.Mesh(geom, TT.outlineMaterial);
    o.renderOrder = -1;
    o.userData.isOutline = true;
    return o;
  }

  const vcMat = (side) => TT.toon(0xffffff, side ? { vertexColors: true, side } : { vertexColors: true });

  function triangles(obj) {
    let n = 0;
    obj.traverse((m) => {
      if ((m.isMesh || m.isPoints) && m.geometry) {
        const g = m.geometry;
        n += (g.index ? g.index.count : g.attributes.position.count) / (m.isPoints ? 1 : 3);
      }
    });
    return Math.round(n);
  }

  // Bruit lisse seedé (somme de sinus orientés), ~[-1, 1].
  function makeNoise(rand, oct) {
    oct = oct || 5;
    const W = [];
    let norm = 0;
    for (let i = 0; i < oct; i++) {
      const x = rand() * 2 - 1, y = rand() * 2 - 1, z = rand() * 2 - 1;
      const l = Math.hypot(x, y, z) || 1;
      const amp = 1 / (1 + i * 0.8);
      norm += amp;
      W.push(x / l, y / l, z / l, 1.1 + i * 0.85 + rand() * 0.6, rand() * TAU, amp);
    }
    norm *= 0.6;
    return (x, y, z) => {
      let s = 0;
      for (let i = 0; i < W.length; i += 6) s += Math.sin((W[i] * x + W[i + 1] * y + W[i + 2] * z) * W[i + 3] + W[i + 4]) * W[i + 5];
      return s / norm;
    };
  }

  const VS_UV = 'varying vec2 vUv;\nvoid main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  const VS_NV = [
    'varying vec2 vUv; varying vec3 vN; varying vec3 vV;',
    'void main(){',
    '  vUv = uv;',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  vN = normalize(normalMatrix * normal); vV = -mv.xyz;',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Textures canvas (bandeaux, damier, halo)
  // ---------------------------------------------------------------------------
  function bannerTexture(text, o) {
    const cw = 2048, ch = 256;
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 8;
    function draw() {
      const g = cv.getContext('2d');
      const grd = g.createLinearGradient(0, 0, 0, ch);
      grd.addColorStop(0, o.bg1); grd.addColorStop(1, o.bg2);
      g.fillStyle = grd;
      g.fillRect(0, 0, cw, ch);
      // rayons BD
      g.save();
      g.globalAlpha = 0.13;
      g.fillStyle = '#ffffff';
      for (let i = 0; i < 26; i++) {
        const x = (i * cw) / 26;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 34, 0); g.lineTo(x - 26, ch); g.lineTo(x - 60, ch); g.fill();
      }
      g.restore();
      // damier haut / bas
      const cs = 22;
      for (let x = 0, c = 0; x < cw; x += cs, c++) {
        for (let r = 0; r < 2; r++) {
          g.fillStyle = (c + r) % 2 ? '#1d1a2e' : '#ffffff';
          g.fillRect(x, r * cs, cs, cs);
          g.fillRect(x, ch - (2 - r) * cs, cs, cs);
        }
      }
      g.fillStyle = '#1d1a2e';
      g.fillRect(0, 2 * cs, cw, 4);
      g.fillRect(0, ch - 2 * cs - 4, cw, 4);
      // texte lettre par lettre, rebondi
      let size = Math.round(ch * 0.62);
      const letters = Array.from(text);
      const gap = () => size * 0.07;
      let widths, total;
      const measure = () => {
        g.font = '900 ' + size + 'px ' + FONT;
        widths = letters.map((l) => g.measureText(l).width);
        total = widths.reduce((a, b) => a + b, 0) + gap() * (letters.length - 1);
      };
      measure();
      if (total > cw * 0.86) { size = Math.floor((size * cw * 0.86) / total); measure(); }
      const sx = TT.clamp((cw * 0.66) / total, 1, 1.9); // lettres étirées pour remplir le bandeau
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.lineJoin = 'round';
      let x = cw / 2 - (total * sx) / 2;
      const baseY = ch * 0.5 + size * 0.36;
      for (let i = 0; i < letters.length; i++) {
        const l = letters[i], cx = x + (widths[i] * sx) / 2;
        g.save();
        g.translate(cx, baseY + (i % 2 ? -5 : 5));
        g.rotate((i % 2 ? 1 : -1) * 0.05);
        g.scale(sx, 1);
        g.lineWidth = size * 0.2;
        g.strokeStyle = 'rgba(29,26,46,0.45)';
        g.strokeText(l, 6, 8);
        g.strokeStyle = '#1d1a2e';
        g.strokeText(l, 0, 0);
        const fg = g.createLinearGradient(0, -size * 0.78, 0, 0);
        fg.addColorStop(0, o.fg1 || '#fff4a8');
        fg.addColorStop(0.45, o.fg2 || '#f6c744');
        fg.addColorStop(1, o.fg3 || '#ef8a1e');
        g.fillStyle = fg;
        g.fillText(l, 0, 0);
        g.lineWidth = size * 0.025;
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.strokeText(l, -size * 0.015, -size * 0.02);
        g.restore();
        x += (widths[i] + gap()) * sx;
      }
      if (o.check) {
        // pastille verte avec coche, de chaque côté
        for (const cx of [cw * 0.08, cw * 0.92]) {
          g.beginPath(); g.arc(cx, ch / 2, ch * 0.3, 0, Math.PI * 2);
          g.fillStyle = '#ffffff'; g.fill();
          g.lineWidth = 10; g.strokeStyle = '#1d1a2e'; g.stroke();
          g.beginPath(); g.moveTo(cx - ch * 0.15, ch * 0.52); g.lineTo(cx - ch * 0.03, ch * 0.64); g.lineTo(cx + ch * 0.17, ch * 0.36);
          g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 26; g.strokeStyle = '#1d1a2e'; g.stroke();
          g.lineWidth = 14; g.strokeStyle = '#3fbf6a'; g.stroke();
        }
      }
      if (o.arrows) {
        for (const [cx, dir] of [[cw * 0.08, 1], [cw * 0.92, -1]]) {
          g.beginPath();
          g.moveTo(cx - dir * ch * 0.2, ch * 0.28); g.lineTo(cx + dir * ch * 0.15, ch * 0.5); g.lineTo(cx - dir * ch * 0.2, ch * 0.72);
          g.closePath(); g.fillStyle = '#ffffff'; g.fill(); g.lineWidth = 9; g.strokeStyle = '#1d1a2e'; g.stroke();
        }
      }
    }
    draw();
    // redessin (changement d'état d'une porte, etc.)
    tex.userData.set = (t2, o2) => { text = t2; o = o2; draw(); tex.needsUpdate = true; };
    try {
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { draw(); tex.needsUpdate = true; });
    } catch (e) { /* ignore */ }
    return tex;
  }

  let _checker = null;
  function checkerTexture() {
    if (_checker) return _checker;
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 96;
    const g = cv.getContext('2d');
    for (let y = 0; y < 6; y++) for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 ? '#1d1a2e' : '#ffffff';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
    _checker = new THREE.CanvasTexture(cv);
    _checker.anisotropy = 4;
    return _checker;
  }

  let _flagMat = null, _flagGeo = null;
  function checkerFlag() {
    if (!_flagMat) {
      _flagMat = new THREE.MeshToonMaterial({ map: checkerTexture(), side: THREE.DoubleSide, gradientMap: TT.toonGradient() });
      _flagGeo = new THREE.PlaneGeometry(2.2, 1.5, 8, 1);
      const p = _flagGeo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + 1.1;
        p.setXYZ(i, x, p.getY(i) - x * 0.06, Math.sin(x * 2.4) * 0.16 * (x / 2.2));
      }
      _flagGeo.computeVertexNormals();
    }
    return new THREE.Mesh(_flagGeo, _flagMat);
  }

  let _halo = null;
  function haloTexture() {
    if (_halo) return _halo;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,230,1)');
    grd.addColorStop(0.25, 'rgba(255,236,140,0.75)');
    grd.addColorStop(0.6, 'rgba(255,200,90,0.22)');
    grd.addColorStop(1, 'rgba(255,190,80,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    _halo = new THREE.CanvasTexture(cv);
    return _halo;
  }

  // ---------------------------------------------------------------------------
  // CIEL : dôme dégradé + soleil, couronne de cumulus BD, mouettes
  // ---------------------------------------------------------------------------
  const SKY_VS = [
    'varying vec3 vDir;',
    'void main(){',
    '  vDir = position;',
    '  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);', // toujours au fond, quel que soit camera.far
    '}',
  ].join('\n');
  const SKY_FS = [
    'uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uWarm; uniform vec3 uGlow; uniform vec3 uSun;',
    'uniform float uDisc; uniform float uFlash; uniform vec3 uFlashDir; uniform vec3 uDiscCol;',
    'varying vec3 vDir;',
    'void main(){',
    '  vec3 d = normalize(vDir);',
    '  float h = d.y;',
    '  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));',
    '  c = mix(c, uTop, smoothstep(0.14, 0.75, h));',
    '  vec2 sh = normalize(uSun.xz);',
    '  float az = max(dot(normalize(d.xz + vec2(1e-5)), sh), 0.0);',
    '  float band = 1.0 - smoothstep(0.0, 0.09, abs(h - 0.02));',
    '  c = mix(c, uWarm, band * (0.2 + 0.35 * az));',
    '  c = mix(c, uHorizon, 1.0 - smoothstep(-0.03, 0.0, h));',
    '  float s = max(dot(d, uSun), 0.0);',
    '  c += uGlow * (pow(s, 6.0) * 0.2 + pow(s, 40.0) * 0.45) * (0.3 + 0.7 * uDisc);',
    '  c = mix(c, uDiscCol, smoothstep(0.9986, 0.9991, s) * uDisc);',
    '  float fl = max(dot(d, uFlashDir), 0.0);',
    '  c += vec3(0.75, 0.72, 1.0) * uFlash * (pow(fl, 10.0) * 0.8 + 0.12);',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  // Nuages V3 : lobes sphériques instanciés (3 niveaux de détail), base plate, normales mêlées
  // à la normale « globale » du nuage (ombrage doux d'ensemble), cel-shading 3 tons adouci,
  // liseré lumineux côté soleil, bords fondus (alphaToCoverage), fondu vers l'horizon, gonflement lent.
  const CLOUD_VS = [
    'uniform float uTime;',
    'attribute vec4 aCloud;', // (centre x, base y, centre z, taille) en repère du groupe nuages
    'attribute vec3 aTint;',
    'attribute float aSeed;',
    'varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying float vH;',
    'void main(){',
    '  float puff = 1.0 + 0.035 * sin(uTime * 0.35 + aSeed * 6.2831);',
    '  vec4 wp = modelMatrix * instanceMatrix * vec4(position * puff, 1.0);',
    '  vec3 cb = (modelMatrix * vec4(aCloud.xyz, 1.0)).xyz;',
    '  float sc = length(modelMatrix[0].xyz);',
    '  float size = aCloud.w * sc;',
    '  vec3 ln = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);',
    '  vec3 gd = (wp.xyz - (cb + vec3(0.0, size * 0.22, 0.0))) / (vec3(1.0, 0.62, 1.0) * size);',
    '  vec3 n = normalize(mix(ln, normalize(gd), 0.55));',
    '  if (wp.y < cb.y) { wp.y = cb.y; n = normalize(vec3(n.x * 0.3, -1.0, n.z * 0.3)); }',
    '  vN = n; vW = wp.xyz; vTint = aTint; vH = (wp.y - cb.y) / size;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}',
  ].join('\n');
  const CLOUD_FS = [
    'uniform vec3 uLight; uniform vec3 uMid; uniform vec3 uShade; uniform vec3 uRim; uniform vec3 uHorizon;',
    'uniform vec3 uSun; uniform vec3 uCam; uniform float uScale; uniform float uFlash; uniform vec3 uFlashDir;',
    'varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying float vH;',
    'void main(){',
    '  vec3 n = normalize(vN);',
    '  vec3 v = normalize(uCam - vW);',
    '  float ndv = max(dot(n, v), 0.0);',
    '  float l = dot(n, uSun) * 0.6 + n.y * 0.3 + (vH - 0.3) * 0.35;',
    '  vec3 c = mix(uShade, uMid, smoothstep(-0.2, -0.1, l));',
    '  c = mix(c, uLight, smoothstep(0.18, 0.28, l));',
    '  c *= vTint;',
    '  float fres = pow(1.0 - ndv, 2.5);',
    '  float rimSun = fres * smoothstep(-0.05, 0.45, dot(n, uSun));',
    '  float back = fres * pow(max(dot(-v, uSun), 0.0), 3.0);',
    '  c = mix(c, uRim, clamp(rimSun * 0.75 + back * 0.9, 0.0, 1.0));',
    '  float d = length(vW.xz - uCam.xz) / uScale;',
    '  float low = 1.0 - smoothstep(-25.0, 70.0, vW.y / uScale);',
    '  c = mix(c, uHorizon, clamp(low * 0.5 + smoothstep(1600.0, 3000.0, d) * 0.22, 0.0, 0.8));',
    '  vec3 dir = normalize(vW - uCam);',
    '  c += vec3(0.6, 0.58, 0.85) * uFlash * (0.15 + 0.85 * pow(max(dot(dir, uFlashDir), 0.0), 6.0));',
    '  float alpha = 1.0 - smoothstep(0.6, 0.98, 1.0 - ndv) * 0.85;',
    '  gl_FragColor = vec4(c, alpha);',
    '}',
  ].join('\n');

  // Cumulus procédural : [x, y, z, r] (y au-dessus de la base). Lobes de tailles très différentes :
  // rangée de base large, dôme central, petits choux-fleurs au sommet.
  function cumulusLobes(rand, W, H, n) {
    const L = [];
    const peak = (rand() - 0.5) * 0.3; // sommet décentré
    const env = (x) => {
      const t = TT.clamp((x / (W * 0.5) - peak) / (1 + Math.abs(peak)), -1, 1);
      return H * Math.pow(1 - t * t, 0.6) * (0.85 + 0.15 * Math.sin(x * 9.1 / W + peak * 7));
    };
    // base large et plate
    const nb = 4 + Math.floor(rand() * 3);
    for (let i = 0; i < nb; i++) {
      const x = (-0.5 + (i + 0.5) / nb) * W * 0.9 + (rand() - 0.5) * W * 0.05;
      const r = Math.min(env(x) * 0.6, W * 0.16) * (0.8 + rand() * 0.4) + W * 0.04;
      L.push([x, r * 0.25, (rand() - 0.5) * W * 0.16, r]);
    }
    // corps : lobes qui remplissent l'enveloppe, gros en bas, petits en haut
    for (let i = 0; i < n; i++) {
      const x = (rand() + rand() - 1) * W * 0.45;
      const e = env(x);
      const r = e * (0.22 + rand() * 0.28) + W * 0.025;
      const y = TT.clamp(e - r * (0.55 + rand() * 0.5), r * 0.3, e);
      L.push([x, y, (rand() - 0.5) * W * 0.22, r]);
    }
    // choux-fleurs au sommet
    const nt = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < nt; i++) {
      const x = (rand() + rand() - 1) * W * 0.3 + peak * W * 0.4;
      const r = W * (0.04 + rand() * 0.05);
      L.push([x, env(x) - r * 0.25, (rand() - 0.5) * W * 0.12, r]);
    }
    return L;
  }

  // Thèmes de ciel (couleurs affichées telles quelles : LinearEncoding).
  const v3 = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
  const SKY_THEMES = {
    day: {
      name: 'day', top: P.skyTop, mid: P.skyMid, horizon: P.horizon, warm: 0xffbfb3, glow: P.sunGlow,
      disc: 1, discCol: 0xfffcee, sunDir: SUN.clone(),
      cloudLight: 0xfff4ea, cloudMid: 0xf9c6c0, cloudShade: 0xc9a6d0, cloudRim: 0xfff8e8,
      fogNear: 300, fogFar: 2600, birds: true, lightning: false,
      sunColor: 0xfff0d8, sunIntensity: 1.2, hemiSky: 0x8fe0ea, hemiGround: 0xffd9b8, hemiIntensity: 0.6,
    },
    afternoon: {
      name: 'afternoon', top: 0x2a9fd0, mid: 0x9fd9dc, horizon: 0xffc58a, warm: 0xffa868, glow: 0xffd88a,
      disc: 1, discCol: 0xfff2c8, sunDir: v3(0.55, 0.42, 0.45),
      cloudLight: 0xfff0d6, cloudMid: 0xf8b898, cloudShade: 0xc99ab8, cloudRim: 0xffe9b8,
      fogNear: 300, fogFar: 2500, birds: true, lightning: false,
      sunColor: 0xffd49a, sunIntensity: 1.2, hemiSky: 0x9fd6dc, hemiGround: 0xffc48c, hemiIntensity: 0.6,
    },
    storm: {
      name: 'storm', top: 0x4b4f8c, mid: 0x7d82b6, horizon: 0xb9a9cf, warm: 0xc79bc0, glow: 0xd8d0ff,
      disc: 0, discCol: 0xeae6ff, sunDir: v3(0.3, 0.75, 0.4),
      cloudLight: 0xbdb6e0, cloudMid: 0x9189c2, cloudShade: 0x665c99, cloudRim: 0xdcd4ff,
      fogNear: 220, fogFar: 2100, birds: false, lightning: true,
      sunColor: 0xd8d4f0, sunIntensity: 0.85, hemiSky: 0x8f93c8, hemiGround: 0xb4a2c8, hemiIntensity: 0.75,
    },
    // jungle préhistorique : jour tropical humide, horizon laiteux vert d'eau, brume légère au loin
    jungle: {
      name: 'jungle', top: 0x27a9c4, mid: 0x9fe2d6, horizon: 0xdff2d2, warm: 0xffe6b0, glow: 0xfff3c4,
      disc: 1, discCol: 0xfffbe6, sunDir: v3(0.35, 0.82, 0.35),
      cloudLight: 0xfdfff4, cloudMid: 0xd8f0dc, cloudShade: 0xa9c8bc, cloudRim: 0xffffff,
      fogNear: 170, fogFar: 1700, birds: true, lightning: false,
      sunColor: 0xfff2d2, sunIntensity: 1.18, hemiSky: 0x9fe6cf, hemiGround: 0xd8e0a0, hemiIntensity: 0.62,
    },
    sunset: {
      name: 'sunset', top: 0x37378a, mid: 0xb066a6, horizon: 0xff9a5c, warm: 0xff6e74, glow: 0xffb866,
      disc: 1, discCol: 0xffe7a8, sunDir: v3(0.5, 0.1, -0.86),
      cloudLight: 0xffc89c, cloudMid: 0xf08a8e, cloudShade: 0x8e5fa0, cloudRim: 0xffdc8a,
      fogNear: 260, fogFar: 2400, birds: true, lightning: false,
      sunColor: 0xffa66e, sunIntensity: 1.05, hemiSky: 0xb27cba, hemiGround: 0xff9e70, hemiIntensity: 0.65,
    },
  };

  function createSky(scene) {
    scene.fog = new THREE.Fog(P.horizon, 300, 2600);
    scene.background = new THREE.Color(P.horizon);

    // dôme
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(4000, 32, 16),
      new THREE.ShaderMaterial({
        uniforms: {
          uTop: { value: C(P.skyTop) }, uMid: { value: C(P.skyMid) }, uHorizon: { value: C(P.horizon) },
          uWarm: { value: C(0xffbfb3) }, uGlow: { value: C(P.sunGlow) }, uSun: { value: SUN.clone() },
          uDisc: { value: 1 }, uDiscCol: { value: C(0xfffcee) }, uFlash: { value: 0 }, uFlashDir: { value: new THREE.Vector3(1, 0.1, 0) },
        },
        vertexShader: SKY_VS, fragmentShader: SKY_FS,
        side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      })
    );
    dome.name = 'skyDome';
    const domeU = dome.material.uniforms;
    dome.renderOrder = -1000;
    dome.frustumCulled = false;
    scene.add(dome);

    // nuages : 3 InstancedMesh (lobes gros / moyens / petits) → 3 draw calls, ~40k triangles
    const rand = TT.rng(1337);
    const lobes = []; // { x, y, z, r, cx, by, cz, size, tint, seed, a }
    const kinds = [];
    const pattern = ['huge', 'mid', 'small', 'huge', 'mid', 'huge', 'small', 'mid'];
    const NC = 22;
    for (let k = 0; k < NC; k++) {
      const kind = pattern[k % pattern.length];
      const ang = (k / NC) * TAU + (rand() - 0.5) * 0.2;
      let D, W, H, base, tint;
      let nL; if (kind === 'huge') { nL = 11; D = 2250 + rand() * 350; W = 750 + rand() * 550; H = W * (0.38 + rand() * 0.2); base = -50 + rand() * 50; tint = rand() < 0.5 ? 0xfff0e6 : 0xffe6dc; }
      else if (kind === 'mid') { nL = 8; D = 1500 + rand() * 600; W = 260 + rand() * 260; H = W * (0.4 + rand() * 0.25); base = 70 + rand() * 200; tint = rand() < 0.6 ? 0xffffff : 0xfff6f2; }
      else { nL = 4; D = 650 + rand() * 300; W = 70 + rand() * 70; H = W * (0.35 + rand() * 0.15); base = 170 + rand() * 120; tint = 0xffffff; }
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const cx = sa * D, cz = ca * D;
      for (const [lx, ly, lz, r] of cumulusLobes(rand, W, H, nL)) {
        // repère local du nuage : x tangent, z radial
        lobes.push({ x: cx + lx * ca + lz * sa, y: base + ly, z: cz - lx * sa + lz * ca, r, cx, by: base, cz, size: W * 0.5, tint, seed: rand(), a: r / D });
      }
    }
    lobes.sort((p, q) => q.a - p.a);
    const tiers = [[], [], []];
    for (const lb of lobes) {
      if (tiers[0].length < 9 && lb.a > 0.05) tiers[0].push(lb);
      else if (tiers[1].length < 66 && lb.a > 0.014) tiers[1].push(lb);
      else tiers[2].push(lb);
    }
    const cloudMat = new THREE.ShaderMaterial({
      uniforms: {
        uLight: { value: C(0xfff4ea) }, uMid: { value: C(0xf9c6c0) }, uShade: { value: C(0xc9a6d0) }, uRim: { value: C(0xfff8e8) },
        uHorizon: { value: C(P.horizon) }, uSun: { value: SUN.clone() },
        uCam: { value: new THREE.Vector3() }, uScale: { value: 1 }, uTime: { value: 0 },
        uFlash: domeU.uFlash, uFlashDir: domeU.uFlashDir,
      },
      vertexShader: CLOUD_VS, fragmentShader: CLOUD_FS, alphaToCoverage: true,
    });
    const clouds = new THREE.Group();
    clouds.name = 'clouds';
    const tierGeo = [3, 2, 1];
    let cloudTris = 0;
    for (let t = 0; t < 3; t++) {
      const list = tiers[t];
      if (!list.length) continue;
      const geo = new THREE.IcosahedronGeometry(1, tierGeo[t]);
      const n = list.length;
      const aCloud = new Float32Array(n * 4), aTint = new Float32Array(n * 3), aSeed = new Float32Array(n);
      const mesh = new THREE.InstancedMesh(geo, cloudMat, n);
      for (let i = 0; i < n; i++) {
        const lb = list[i];
        _p.set(lb.x, lb.y, lb.z);
        _q.identity();
        _sc.set(lb.r, lb.r * 0.92, lb.r);
        _m.compose(_p, _q, _sc);
        mesh.setMatrixAt(i, _m);
        aCloud[i * 4] = lb.cx; aCloud[i * 4 + 1] = lb.by; aCloud[i * 4 + 2] = lb.cz; aCloud[i * 4 + 3] = lb.size;
        _col.setHex(lb.tint);
        aTint[i * 3] = _col.r; aTint[i * 3 + 1] = _col.g; aTint[i * 3 + 2] = _col.b;
        aSeed[i] = lb.seed;
      }
      geo.setAttribute('aCloud', new THREE.InstancedBufferAttribute(aCloud, 4));
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(aTint, 3));
      geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 1));
      mesh.frustumCulled = false;
      clouds.add(mesh);
      cloudTris += (geo.attributes.position.count / 3) * n;
    }
    clouds.userData = { triangles: cloudTris, lobes: tiers.map((x) => x.length) };
    scene.add(clouds);

    // mouettes stylisées (V d'encre) qui tournent autour d'un centre qui suit mollement la caméra
    const wingR = new THREE.BufferGeometry();
    wingR.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, -0.3, 0.8, 0.28, -0.12, 0, 0, 0.3,
      0, 0, 0.3, 0.8, 0.28, -0.12, 0.8, 0.28, 0.22,
      0.8, 0.28, -0.12, 1.75, -0.08, 0.32, 0.8, 0.28, 0.22,
    ]), 3));
    wingR.computeVertexNormals();
    const wingL = wingR.clone();
    { const a = wingL.attributes.position.array; for (let i = 0; i < a.length; i += 3) a[i] = -a[i]; }
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x3b3150, side: THREE.DoubleSide });
    const birds = new THREE.Group();
    birds.name = 'birds';
    const flock = [];
    for (let i = 0; i < 7; i++) {
      const b = new THREE.Group();
      const r = new THREE.Mesh(wingR, birdMat), l = new THREE.Mesh(wingL, birdMat);
      b.add(r, l);
      b.scale.setScalar(0.9 + rand() * 0.4);
      birds.add(b);
      flock.push({ obj: b, r, l, rad: 50 + rand() * 90, h: 30 + rand() * 35, w: (0.12 + rand() * 0.1) * (i % 2 ? 1 : -1), ph: rand() * TAU });
    }
    scene.add(birds);
    let fx = 0, fz = 0, lastT = null;

    function update(t, camera) {
      const cp = camera.position;
      dome.position.copy(cp);
      const far = camera.far || 5000;
      const sc = Math.min(1, (far * 0.9) / 2800);
      clouds.scale.setScalar(sc);
      clouds.position.set(cp.x, 0, cp.z);
      clouds.rotation.y = t * 0.0035;
      cloudMat.uniforms.uCam.value.copy(cp);
      cloudMat.uniforms.uScale.value = sc;
      cloudMat.uniforms.uTime.value = t;
      // éclairs lointains et doux (thème orage)
      let fl = 0;
      if (theme.lightning) {
        const per = 7.3, k = Math.floor(t / per), ph = t - k * per;
        fl = Math.exp(-ph * 12) + (ph > 0.28 ? 0.7 * Math.exp(-(ph - 0.28) * 10) : 0);
        const a = k * 2.399;
        domeU.uFlashDir.value.set(Math.cos(a), 0.12 + 0.1 * Math.sin(k * 1.7), Math.sin(a)).normalize();
      }
      domeU.uFlash.value = fl * 0.9;
      api.flash = fl;
      const dt = lastT === null ? 1 : TT.clamp(t - lastT, 0, 0.2);
      lastT = t;
      if (dt >= 1) { fx = cp.x; fz = cp.z; } else { fx = TT.damp(fx, cp.x, 0.25, dt); fz = TT.damp(fz, cp.z, 0.25, dt); }
      for (let i = 0; i < flock.length; i++) {
        const f = flock[i];
        const a = f.ph + t * f.w;
        f.obj.position.set(fx + Math.cos(a) * f.rad, f.h + Math.sin(t * 0.7 + i) * 3, fz + Math.sin(a) * f.rad);
        const s = f.w > 0 ? 1 : -1;
        const dx = -Math.sin(a) * s, dz = Math.cos(a) * s;
        f.obj.rotation.set(0, Math.atan2(-dx, -dz), 0.25 * s);
        const glide = Math.sin(t * 0.5 + f.ph) > 0.2 ? 1 : 0.15;
        const flap = Math.sin(t * 7 + f.ph) * 0.5 * glide + 0.1;
        f.r.rotation.z = flap;
        f.l.rotation.z = -flap;
      }
    }
    let theme = SKY_THEMES.day;
    function setTheme(name) {
      theme = SKY_THEMES[name] || SKY_THEMES.day;
      domeU.uTop.value.setHex(theme.top);
      domeU.uMid.value.setHex(theme.mid);
      domeU.uHorizon.value.setHex(theme.horizon);
      domeU.uWarm.value.setHex(theme.warm);
      domeU.uGlow.value.setHex(theme.glow);
      domeU.uDisc.value = theme.disc;
      domeU.uDiscCol.value.setHex(theme.discCol);
      domeU.uSun.value.copy(theme.sunDir);
      const cu = cloudMat.uniforms;
      cu.uLight.value.setHex(theme.cloudLight);
      cu.uMid.value.setHex(theme.cloudMid);
      cu.uShade.value.setHex(theme.cloudShade);
      cu.uRim.value.setHex(theme.cloudRim);
      cu.uHorizon.value.setHex(theme.horizon);
      cu.uSun.value.copy(theme.sunDir);
      scene.fog.color.setHex(theme.horizon);
      scene.fog.near = theme.fogNear;
      scene.fog.far = theme.fogFar;
      scene.background.setHex(theme.horizon);
      birds.visible = theme.birds;
      domeU.uFlash.value = 0;
      api.flash = 0;
      api.theme = theme.name;
      api.sunDirection.copy(theme.sunDir);
      return {
        sunColor: theme.sunColor, sunIntensity: theme.sunIntensity,
        hemiSky: theme.hemiSky, hemiGround: theme.hemiGround, hemiIntensity: theme.hemiIntensity,
        sunDirection: theme.sunDir.clone(), fogColor: theme.horizon,
      };
    }
    const api = { update, setTheme, dome, clouds, birds, sunDirection: SUN.clone(), theme: 'day', flash: 0 };
    return api;
  }

  // ---------------------------------------------------------------------------
  // ÎLE de conte : plage, rochers rose-orangé empilés, palmiers, château optionnel
  // ---------------------------------------------------------------------------
  function createIsland(opts) {
    opts = opts || {};
    const R = TT.clamp(opts.radius || 25, 6, 80);
    const seed = opts.seed == null ? 1 : opts.seed;
    const castle = !!opts.castle;
    const nPalms = Math.max(0, Math.min(8, opts.palms == null ? 2 : opts.palms | 0));
    const rand = TT.rng(seed * 9973 + 17);
    const H = 10 + (TT.clamp(R, 10, 60) - 10) * 0.6;
    const ink = 0.08 + R * 0.0035;
    const parts = [], hulls = [];

    // --- plage (anneau déformé, base à y = -1.5) ---
    const prof = [[1.08, -1.5], [1.0, -0.25], [0.92, 0.35], [0.76, 0.72], [0.45, 0.95], [0.0, 1.05]];
    const S = 28;
    const shore = makeNoise(rand, 4);
    const bp = [], bi = [];
    for (let k = 0; k < prof.length; k++) {
      for (let j = 0; j < S; j++) {
        const a = (j / S) * TAU;
        const f = 1 + 0.1 * shore(Math.cos(a) * 1.3, 0.2, Math.sin(a) * 1.3);
        const r = prof[k][0] * R * f;
        bp.push(Math.cos(a) * r, prof[k][1], Math.sin(a) * r);
      }
    }
    for (let k = 0; k < prof.length - 1; k++) {
      for (let j = 0; j < S; j++) {
        const a = k * S + j, b = k * S + ((j + 1) % S), c = (k + 1) * S + j, d = (k + 1) * S + ((j + 1) % S);
        bi.push(a, c, b, b, c, d);
      }
    }
    const beachG = new THREE.BufferGeometry();
    beachG.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
    beachG.setIndex(bi);
    beachG.computeVertexNormals();
    const cSand = C(P.sand).lerp(C(0xf0c27e), 0.45), cWet = C(0xdcaa70);
    parts.push(paintBy(beachG, (x, y, z, nx, ny, nz, o) => o.lerpColors(cWet, cSand, TT.smoothstep(-0.2, 0.45, y))));
    const groundY = (rn) => {
      for (let k = prof.length - 1; k > 0; k--) {
        const a = prof[k], b = prof[k - 1];
        if (rn <= b[0]) return TT.lerp(a[1], b[1], (rn - a[0]) / (b[0] - a[0]));
      }
      return -1.5;
    };

    // --- rochers ---
    const cRockL = C(P.rockLight).lerp(C(0xee9a76), 0.45 + rand() * 0.3), cRockS = C(P.rockShade).lerp(C(0xc4675f), 0.45), cRockW = C(0x9a5458);
    function addRock(cx, cy, cz, rx, ry, rz, yTop, rough, detail, t) {
      const nz = makeNoise(rand, 4);
      const build = (det, inflate) => {
        const g = flat(new THREE.IcosahedronGeometry(1, det));
        const p = g.attributes.position.array;
        for (let i = 0; i < p.length; i += 3) {
          let x = p[i], y = p[i + 1], z = p[i + 2];
          const l = Math.hypot(x, y, z);
          x /= l; y /= l; z /= l;
          const r = (1 + rough * nz(x * 1.2, y * 1.2, z * 1.2)) * inflate;
          p[i] = cx + x * r * rx;
          p[i + 1] = Math.max(-1.5, cy + y * r * ry);
          p[i + 2] = cz + z * r * rz;
          if (yTop != null && p[i + 1] > yTop) p[i + 1] = yTop;
        }
        return smoothNormals(g);
      };
      const g = paintBy(build(detail, 1), (x, y, z, nx, ny, nzz, o) => {
        const v = TT.smoothstep(-0.6, 1.1, ny * 0.9 + 0.35 * nz(x * 0.15, y * 0.15, z * 0.15) + 0.12 * Math.sin(y * 0.9));
        o.lerpColors(cRockS, cRockL, v);
        if (y < 0.5) o.lerp(cRockW, TT.smoothstep(0.5, -0.8, y) * 0.55);
      });
      parts.push(g);
      hulls.push(hullGeom(build(1, detail === 1 ? 1 : 1.06), t));
    }
    const ox = (rand() - 0.5) * R * 0.15, oz = (rand() - 0.5) * R * 0.15;
    const levels = castle ? [0.55, 1.0] : [0.42, 0.74, 1.0];
    const rockTop = castle ? H * 0.58 : H;
    let prevTop = -1.5, prevBottom = -1.5, cx = ox, cz = oz, rx = R * 0.4;
    let plateau = null;
    for (let i = 0; i < levels.length; i++) {
      const top = rockTop * levels[i];
      const bottom = i === 0 ? -1.5 : prevTop - (prevTop - prevBottom) * 0.3;
      const ry = (top - bottom) / 2;
      const cy = (top + bottom) / 2;
      const isPlateau = castle && i === levels.length - 1;
      const yTop = isPlateau ? cy + ry * 0.7 : null;
      addRock(cx, cy, cz, rx, ry * 1.12, rx * (0.85 + rand() * 0.3), yTop, 0.22, 2, ink);
      if (isPlateau) plateau = { x: cx, y: yTop, z: cz, r: rx * 0.6 };
      prevBottom = bottom; prevTop = top;
      cx += (rand() - 0.5) * rx * 0.3;
      cz += (rand() - 0.5) * rx * 0.3;
      rx *= castle ? 0.86 : 0.7;
    }
    const nSat = R < 20 ? 2 : 3;
    for (let i = 0; i < nSat; i++) {
      const a = rand() * TAU, d = R * (0.62 + rand() * 0.24), sr = R * (0.08 + rand() * 0.07);
      addRock(Math.cos(a) * d, -0.4 + sr * 0.15, Math.sin(a) * d, sr, sr * (0.7 + rand() * 0.4), sr * (0.8 + rand() * 0.4), null, 0.2, 1, ink * 0.8);
    }

    // --- palmiers ---
    const cTrunkA = C(0xb98455), cTrunkB = C(0x8f6040);
    const cLeaf = C(P.leaf), cLeafL = C(0x7ade72), cLeafD = C(0x23804c);
    function frond(top, az, L, W, lift) {
      const ca = Math.cos(az), sa = Math.sin(az), sx = -sa, sz = ca;
      const segs = 3, pos = [], col = [], idx = [];
      for (let k = 0; k <= segs; k++) {
        const t = k / segs;
        const px = top.x + ca * L * t, pz = top.z + sa * L * t;
        const py = top.y + L * (lift * t - (lift + 0.55) * t * t);
        const w = W * Math.pow(Math.max(0, Math.sin(PI * Math.pow(t, 0.8))), 0.8);
        const th = 0.05 + w * 0.18, dr = w * 0.35;
        pos.push(px - sx * w, py - dr, pz - sz * w, px, py + th, pz, px + sx * w, py - dr, pz + sz * w, px, py - th * 0.6, pz);
        for (const c of [cLeaf, cLeafL, cLeaf, cLeafD]) col.push(c.r, c.g, c.b);
      }
      for (let k = 0; k < segs; k++) {
        for (let q = 0; q < 4; q++) {
          const a = k * 4 + q, b = k * 4 + ((q + 1) % 4), c = (k + 1) * 4 + q, d = (k + 1) * 4 + ((q + 1) % 4);
          idx.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      return smoothNormals(g);
    }
    function addPalm(x, y, z, h, la) {
      const lean = 0.18 + rand() * 0.22;
      const dx = Math.cos(la), dz = Math.sin(la);
      const pts = [
        new THREE.Vector3(x, y, z),
        new THREE.Vector3(x + dx * h * lean * 0.12, y + h * 0.35, z + dz * h * lean * 0.12),
        new THREE.Vector3(x + dx * h * lean * 0.45, y + h * 0.7, z + dz * h * lean * 0.45),
        new THREE.Vector3(x + dx * h * lean, y + h, z + dz * h * lean),
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      const T = 6, RS = 5;
      const tube = new THREE.TubeGeometry(curve, T, 0.3, RS, false);
      const pa = tube.attributes.position;
      for (let i = 0; i <= T; i++) {
        curve.getPointAt(i / T, _p);
        const f = 1 - 0.45 * (i / T);
        for (let j = 0; j <= RS; j++) {
          const k = i * (RS + 1) + j;
          pa.setXYZ(k, _p.x + (pa.getX(k) - _p.x) * f, _p.y + (pa.getY(k) - _p.y) * f, _p.z + (pa.getZ(k) - _p.z) * f);
        }
      }
      const tg = paintBy(smoothNormals(tube), (px, py, pz, nx, ny, nz, o) => o.copy(Math.round(((py - y) / h) * T) % 2 ? cTrunkB : cTrunkA));
      parts.push(tg);
      hulls.push(hullGeom(tg, 0.05));
      const top = pts[3];
      const nF = 6;
      for (let f = 0; f < nF; f++) {
        const az = (f / nF) * TAU + rand() * 0.5;
        const L = h * (0.5 + rand() * 0.12);
        const fg = frond(top, az, L, L * 0.2, 0.3 + rand() * 0.35);
        parts.push(fg);
        hulls.push(hullGeom(fg, 0.045));
      }
      for (let c = 0; c < 2; c++) {
        const a = la + c * 2.2;
        parts.push(paint(place(new THREE.IcosahedronGeometry(0.24, 0), top.x + Math.cos(a) * 0.3, top.y - 0.3, top.z + Math.sin(a) * 0.3), 0x7a4a2a));
      }
    }
    for (let i = 0; i < nPalms; i++) {
      const a = rand() * TAU, rn = 0.62 + rand() * 0.2;
      const x = Math.cos(a) * rn * R, z = Math.sin(a) * rn * R;
      addPalm(x, groundY(rn) - 0.3, z, (5.5 + rand() * 2.5) * (R > 40 ? 1.2 : 1), a + (rand() - 0.5) * 0.8);
    }

    // --- château de conte ---
    if (castle && plateau) {
      const s = TT.clamp(plateau.r / 5, 0.5, 2.4);
      const bx = plateau.x, by = plateau.y - 0.3 * s, bz = plateau.z;
      const cW = C(P.castleWall).lerp(C(0xe9b4c8), 0.35), cWD = C(0xd39fb6), cWin = 0x3f2d5c;
      const tInk = 0.05 + 0.03 * s;
      const roofCols = [P.castleRoof, 0xee6a45, 0xd94f4a];
      const tops = [];
      function tower(x, z, r, h, rr, rh, seg) {
        let cyl = place(new THREE.CylinderGeometry(r, r * 1.06, h, seg, 1), x, by + h / 2, z);
        cyl = paintBy(cyl, (px, py, pz, nx, ny, nz, o) => o.lerpColors(cWD, cW, TT.smoothstep(by, by + h * 0.6, py)));
        let cone = place(new THREE.ConeGeometry(rr, rh, seg, 1), x, by + h + rh / 2 - 0.02 * s, z);
        cone = paint(cone, roofCols[Math.floor(rand() * roofCols.length)]);
        parts.push(cyl, cone);
        hulls.push(hullGeom(cyl, tInk), hullGeom(cone, tInk));
        // fenêtre tournée vers l'extérieur du château
        let dx = x - bx, dz = z - bz;
        const dl = Math.hypot(dx, dz);
        if (dl < 1e-3) { dx = 0; dz = 1; } else { dx /= dl; dz /= dl; }
        const win = place(new THREE.PlaneGeometry(0.42 * s, 0.75 * s), x + dx * (r * 1.02 + 0.02), by + h * 0.72, z + dz * (r * 1.02 + 0.02), 0, Math.atan2(dx, dz), 0);
        parts.push(paint(win, cWin));
        tops.push({ x, y: by + h + rh, z });
      }
      // donjon
      tower(bx, bz, 1.7 * s, 6 * s, 2.2 * s, 4.2 * s, 10);
      for (let k = 0; k < 2; k++) {
        const a = rand() * TAU;
        const win = place(new THREE.PlaneGeometry(0.42 * s, 0.75 * s), bx + Math.sin(a) * 1.75 * s, by + 3.6 * s, bz + Math.cos(a) * 1.75 * s, 0, a, 0);
        parts.push(paint(win, cWin));
      }
      const doorA = rand() * TAU;
      parts.push(paint(place(new THREE.PlaneGeometry(1.0 * s, 1.5 * s), bx + Math.sin(doorA) * 1.78 * s, by + 0.75 * s, bz + Math.cos(doorA) * 1.78 * s, 0, doorA, 0), 0x6b3f3a));
      // tours d'angle
      const a0 = rand() * TAU, ring = 3.6 * s, corners = [];
      for (let k = 0; k < 4; k++) {
        const a = a0 + (k * PI) / 2 + (rand() - 0.5) * 0.3;
        const x = bx + Math.cos(a) * ring, z = bz + Math.sin(a) * ring;
        corners.push([x, z]);
        if (k === 1) tower(x, z, 0.7 * s, 8.2 * s, 0.95 * s, 2.6 * s, 8);
        else tower(x, z, 0.9 * s, (3.6 + rand() * 1.8) * s, 1.2 * s, 2.7 * s, 8);
      }
      // remparts + créneaux
      for (let k = 0; k < 4; k++) {
        const [x1, z1] = corners[k], [x2, z2] = corners[(k + 1) % 4];
        const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), ry = Math.atan2(-dz, dx);
        let wall = place(new THREE.BoxGeometry(len, 2.6 * s, 0.55 * s), (x1 + x2) / 2, by + 1.3 * s, (z1 + z2) / 2, 0, ry, 0);
        wall = paintBy(wall, (px, py, pz, nx, ny, nz, o) => o.lerpColors(cWD, cW, TT.smoothstep(by, by + 2.6 * s, py)));
        parts.push(wall);
        hulls.push(hullGeom(wall, tInk));
        for (let m = 1; m <= 3; m++) {
          const f = m / 4;
          parts.push(paint(place(new THREE.BoxGeometry(0.5 * s, 0.5 * s, 0.6 * s), x1 + dx * f, by + 2.85 * s, z1 + dz * f, 0, ry, 0), P.castleWall));
        }
      }
      // fanions sur le donjon et la grande tour
      for (const tp of [tops[0], tops[2]]) {
        const ph = 1.6 * s;
        parts.push(paint(place(new THREE.CylinderGeometry(0.05 * s, 0.05 * s, ph, 4, 1, true), tp.x, tp.y + ph / 2 - 0.2 * s, tp.z), 0x5a4a60));
        const y1 = tp.y + ph - 0.25 * s, y0 = y1 - 0.55 * s, L = 1.1 * s;
        const fg = new THREE.BufferGeometry();
        fg.setAttribute('position', new THREE.Float32BufferAttribute([0, y1, 0, 0, y0, 0, L, (y0 + y1) / 2, 0, 0, y1, 0, L, (y0 + y1) / 2, 0, 0, y0, 0], 3));
        fg.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1], 3));
        place(fg, tp.x, 0, tp.z, 0, rand() * TAU, 0);
        parts.push(paint(fg, rand() < 0.5 ? P.gold : P.buoyRed));
      }
    }

    const group = new THREE.Group();
    group.name = 'island';
    const mesh = new THREE.Mesh(merge(parts), vcMat());
    group.add(mesh);
    group.add(inkMesh(merge(hulls)));
    group.userData = { radius: R, collisionRadius: R * 0.92, height: H, castle, triangles: triangles(group) };
    return group;
  }

  // ---------------------------------------------------------------------------
  // BOUÉE de course (toupie + bande blanche + mât + fanion). Origine = ligne de flottaison.
  // Géométries partagées ; 136 triangles contour compris.
  // ---------------------------------------------------------------------------
  let _buoy = null;
  function buoyGeoms() {
    if (_buoy) return _buoy;
    const V = (a) => a.map(([x, y]) => new THREE.Vector2(x, y));
    const body = smoothNormals(new THREE.LatheGeometry(V([[0, -0.2], [0.45, 0.08], [0.45, 0.24], [0.28, 0.47], [0, 0.55]]), 8));
    const band = place(new THREE.CylinderGeometry(0.462, 0.462, 0.16, 8, 1, true), 0, 0.16, 0);
    const mast = place(new THREE.CylinderGeometry(0.022, 0.022, 0.55, 3, 1, true), 0, 0.78, 0);
    const flag = new THREE.BufferGeometry();
    flag.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.04, 0, 0, 0.84, 0, 0.3, 0.94, 0, 0, 1.04, 0, 0.3, 0.94, 0, 0, 0.84, 0], 3));
    flag.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1], 3));
    const hullSrc = smoothNormals(new THREE.LatheGeometry(V([[0.45, 0.08], [0.45, 0.24], [0.28, 0.47], [0, 0.55]]), 8));
    _buoy = {
      tinted: merge([body, flag]),
      fixed: merge([paint(band, 0xffffff), paint(mast, 0x4a4560)]),
      hull: hullGeom(hullSrc, 0.035),
    };
    return _buoy;
  }

  function createBuoy(color) {
    const g = buoyGeoms();
    const group = new THREE.Group();
    group.name = 'buoy';
    group.add(new THREE.Mesh(g.tinted, TT.toon(color == null ? P.buoyRed : color)));
    group.add(new THREE.Mesh(g.fixed, vcMat()));
    group.add(inkMesh(g.hull));
    return group;
  }

  // Version instanciée : 3 draw calls pour toutes les bouées.
  //   const f = TT.Scenery.createBuoyField(150, [P.buoyRed, P.buoyYellow]); scene.add(f.group);
  //   f.setMatrixAt(i, matrix4)  ou  f.setTransform(i, x, y, z, yaw, tiltX, tiltZ, scale)
  //   f.setColorAt(i, hex)
  // Les flags needsUpdate sont posés automatiquement. frustumCulled = false.
  const _rm = new THREE.Matrix4(), _rq = new THREE.Quaternion(), _re = new THREE.Euler(0, 0, 0, 'YXZ');
  const _rp = new THREE.Vector3(), _rs = new THREE.Vector3(), _rc = new THREE.Color();
  function createBuoyField(count, colors) {
    const g = buoyGeoms();
    const group = new THREE.Group();
    group.name = 'buoyField';
    const body = new THREE.InstancedMesh(g.tinted, new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: TT.toonGradient() }), count);
    const fixed = new THREE.InstancedMesh(g.fixed, new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: TT.toonGradient() }), count);
    const hull = new THREE.InstancedMesh(g.hull, new THREE.MeshBasicMaterial({ color: P.ink, side: THREE.BackSide }), count);
    hull.renderOrder = -1;
    hull.userData.isOutline = true;
    for (const m of [body, fixed, hull]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(m);
    }
    function setColorAt(i, hex) {
      _rc.setHex(hex);
      body.setColorAt(i, _rc);
      body.instanceColor.needsUpdate = true;
    }
    for (let i = 0; i < count; i++) {
      const c = Array.isArray(colors) ? colors[i % colors.length] : colors == null ? P.buoyRed : colors;
      setColorAt(i, c);
    }
    function setMatrixAt(i, m) {
      body.setMatrixAt(i, m); fixed.setMatrixAt(i, m); hull.setMatrixAt(i, m);
      body.instanceMatrix.needsUpdate = fixed.instanceMatrix.needsUpdate = hull.instanceMatrix.needsUpdate = true;
    }
    function setTransform(i, x, y, z, yaw, tiltX, tiltZ, scale) {
      _re.set(tiltX || 0, yaw || 0, tiltZ || 0);
      _rq.setFromEuler(_re);
      _rp.set(x, y, z);
      _rs.setScalar(scale || 1);
      _rm.compose(_rp, _rq, _rs);
      setMatrixAt(i, _rm);
    }
    return { group, meshes: [body, fixed, hull], count, setMatrixAt, setTransform, setColorAt };
  }

  // ---------------------------------------------------------------------------
  // ARCHE gonflable « ARRIVÉE » — plan XY, ouverture traversée selon ±Z local
  // ---------------------------------------------------------------------------
  function createFinishArch(width) {
    const W = width || 36;
    const tr = 0.95, rc = 3.2, y0 = 0.7, yTop = 9 - tr;
    const xL = -W / 2, xR = W / 2;
    const Lv = yTop - rc - y0, La = (PI * rc) / 2, Lh = W - 2 * rc, total = 2 * Lv + 2 * La + Lh;
    class ArchCurve extends THREE.Curve {
      getPoint(u, target) {
        target = target || new THREE.Vector3();
        let s = u * total;
        if (s < Lv) return target.set(xL, y0 + s, 0);
        s -= Lv;
        if (s < La) { const a = s / rc; return target.set(xL + rc - rc * Math.cos(a), yTop - rc + rc * Math.sin(a), 0); }
        s -= La;
        if (s < Lh) return target.set(xL + rc + s, yTop, 0);
        s -= Lh;
        if (s < La) { const a = s / rc; return target.set(xR - rc + rc * Math.sin(a), yTop - rc + rc * Math.cos(a), 0); }
        s -= La;
        return target.set(xR, Math.max(y0, yTop - rc - s), 0);
      }
    }
    const curve = new ArchCurve();
    const T = 84, RS = 10, N = 14;
    const tube = new THREE.TubeGeometry(curve, T, tr, RS, false);
    const pa = tube.attributes.position;
    const cols = new Float32Array(pa.count * 3);
    const cRed = C(P.buoyRed), cWhite = C(0xfff4ea);
    for (let i = 0; i <= T; i++) {
      const u = i / T;
      curve.getPointAt(u, _p);
      const fu = (u * N) % 1;
      const f = 0.86 + 0.16 * Math.pow(Math.sin(PI * fu), 0.5);
      const cc = Math.floor(u * N + 1e-6) % 2 ? cWhite : cRed;
      for (let j = 0; j <= RS; j++) {
        const k = i * (RS + 1) + j;
        pa.setXYZ(k, _p.x + (pa.getX(k) - _p.x) * f, _p.y + (pa.getY(k) - _p.y) * f, _p.z + (pa.getZ(k) - _p.z) * f);
        cols[k * 3] = cc.r; cols[k * 3 + 1] = cc.g; cols[k * 3 + 2] = cc.b;
      }
    }
    tube.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const tubeG = smoothNormals(tube);
    const parts = [tubeG], hulls = [hullGeom(tubeG, 0.08)];
    // flotteurs
    for (const x of [xL, xR]) {
      const fl = place(new THREE.CylinderGeometry(0.95, 0.95, 5.5, 14), x, 0.15, 0, PI / 2, 0, 0);
      parts.push(paint(fl, P.buoyYellow));
      hulls.push(hullGeom(fl, 0.06));
      for (const z of [-2.75, 2.75]) {
        const cap = place(new THREE.SphereGeometry(0.95, 12, 6, 0, TAU, 0, PI / 2), x, 0.15, z, z > 0 ? PI / 2 : -PI / 2, 0, 0, 1, 0.5, 1);
        parts.push(paint(cap, P.buoyYellow));
      }
    }
    const group = new THREE.Group();
    group.name = 'finishArch';
    group.add(new THREE.Mesh(merge(parts), vcMat()));
    group.add(inkMesh(merge(hulls)));

    // bandeau ARRIVÉE (double face)
    const bw = Math.min(W * 0.6, 22), bh = bw / 8;
    const tex = bannerTexture('ARRIVÉE', { bg1: '#f0433a', bg2: '#b8241f' });
    const face = new THREE.MeshBasicMaterial({ map: tex });
    const side = TT.toon(0xb8241f);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.14), [side, side, side, side, face, face]);
    banner.position.y = yTop - tr * 0.8 - bh / 2;
    banner.add(inkMesh(hullGeom(new THREE.BoxGeometry(bw, bh, 0.14), 0.06)));
    group.add(banner);
    // drapeaux à damier au sommet
    for (const sx of [-1, 1]) {
      const x = sx * (W / 2 - rc * 0.6);
      const pole = TT.toonMesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 5), 0x4a4560, 0.03);
      pole.position.set(x, yTop + tr * 0.6 + 1.3, 0);
      group.add(pole);
      const fl = checkerFlag();
      fl.position.set(x, yTop + tr * 0.6 + 1.9, 0);
      fl.rotation.y = sx > 0 ? PI : 0;
      fl.scale.setScalar(0.8);
      group.add(fl);
    }
    group.userData = { width: W, height: 9, triangles: triangles(group) };
    return group;
  }

  // ---------------------------------------------------------------------------
  // VORTEX : portail vertical (plan XY) centré à y = 0.5 R, traversé selon −Z local
  // ---------------------------------------------------------------------------
  const VORTEX_FS = [
    'uniform float uTime; varying vec2 vUv;',
    'void main(){',
    '  vec2 p = (vUv - 0.5) * 3.6;',
    '  float r = length(p);',
    '  if (r > 1.8) discard;',
    '  float a = atan(p.y, p.x);',
    '  float lr = log(max(r, 0.02));',
    '  float spiral = sin(a * 3.0 + lr * 7.5 + uTime * 4.0);',
    '  float rings = sin(r * 26.0 + uTime * 7.0);',
    '  float pat = (0.5 + 0.5 * spiral) * 0.7 + 0.3 * (0.5 + 0.5 * rings);',
    '  vec3 turq = vec3(0.22, 0.93, 0.95);',
    '  vec3 viol = vec3(0.56, 0.24, 0.93);',
    '  vec3 deep = vec3(0.2, 0.06, 0.42);',
    '  vec3 col = mix(viol, turq, smoothstep(0.25, 0.95, r));',
    '  col = mix(deep, col, 0.35 + 0.65 * pat);',
    '  col = mix(col, vec3(1.0, 0.97, 1.0), 1.0 - smoothstep(0.0, 0.32, r));',
    '  float sparkle = pow(max(0.0, sin(a * 11.0 - lr * 15.0 - uTime * 6.0)), 18.0) * smoothstep(1.0, 0.4, r);',
    '  col += sparkle * 0.6;',
    '  float inside = 1.0 - smoothstep(0.96, 1.02, r);',
    '  float alpha = inside * (0.82 + 0.18 * pat);',
    '  float glow = (1.0 - inside) * exp(-(r - 1.0) * 4.0) * 0.5;',
    '  col = mix(col, turq * 1.1, 1.0 - inside);',
    '  alpha = max(alpha, glow);',
    '  float rim = smoothstep(0.86, 0.96, r) * (1.0 - smoothstep(0.96, 1.02, r));',
    '  col = mix(col, vec3(0.92, 1.0, 1.0), rim * 0.8);',
    '  gl_FragColor = vec4(col, alpha);',
    '}',
  ].join('\n');
  const RIM_FS = [
    'uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV;',
    'float hash(float n){ return fract(sin(n) * 43758.5453123); }',
    'float vnoise(float x){ float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }',
    'void main(){',
    '  float fres = 1.0 - max(dot(normalize(vN), normalize(vV)), 0.0);',
    '  float band = 0.5 + 0.5 * sin(vUv.x * 6.2831 * 9.0 - uTime * 6.0);',
    '  vec3 c = mix(vec3(0.42, 0.18, 0.85), vec3(0.18, 0.86, 0.95), band);',
    '  c = mix(c, vec3(1.0), smoothstep(0.5, 0.95, fres) * 0.55);',
    '  float bolt = smoothstep(0.78, 0.95, vnoise(vUv.x * 60.0 + floor(uTime * 12.0) * 7.0));',
    '  c = mix(c, vec3(1.0, 1.0, 0.85), bolt);',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');
  const DASH_FS = [
    'uniform float uTime; uniform vec3 uColor; uniform float uDash; uniform float uSpeed; varying vec2 vUv;',
    'void main(){',
    '  float d = fract(vUv.x * uDash + uTime * uSpeed);',
    '  float a = smoothstep(0.0, 0.08, d) * (1.0 - smoothstep(0.45, 0.55, d));',
    '  gl_FragColor = vec4(uColor * a, 1.0);',
    '}',
  ].join('\n');
  const PART_VS = [
    'uniform float uTime; uniform float uR;',
    'attribute vec4 aSeed;',
    'varying float vLife; varying float vMix;',
    'void main(){',
    '  float life = fract(uTime * aSeed.y + aSeed.z);',
    '  float r = uR * (0.12 + 1.75 * pow(1.0 - life, 1.4));',
    '  float ang = aSeed.x + life * 5.0 + uTime * 0.8;',
    '  float zz = sin(aSeed.x * 7.0 + aSeed.z * 13.0) * 2.5 * (1.0 - life);',
    '  vec4 mv = modelViewMatrix * vec4(cos(ang) * r, sin(ang) * r, zz, 1.0);',
    '  gl_PointSize = min(64.0, aSeed.w * (1.0 + life) * 320.0 / max(-mv.z, 1.0));',
    '  vLife = life; vMix = fract(aSeed.z * 7.13);',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');
  const PART_FS = [
    'varying float vLife; varying float vMix;',
    'void main(){',
    '  float d = length(gl_PointCoord - 0.5);',
    '  if (d > 0.5) discard;',
    '  float a = 1.0 - d * 2.0; a *= a;',
    '  a *= smoothstep(0.0, 0.15, vLife) * (1.0 - smoothstep(0.85, 1.0, vLife));',
    '  vec3 c = mix(vec3(0.3, 0.95, 1.0), vec3(0.85, 0.6, 1.0), vMix);',
    '  c = mix(c, vec3(1.0), vLife * 0.6);',
    '  gl_FragColor = vec4(c * a, 1.0);',
    '}',
  ].join('\n');
  const FUNNEL_FS = [
    'uniform float uTime; varying vec2 vUv;',
    'void main(){',
    '  float a = vUv.x * 6.2831; float v = vUv.y;',
    '  float s = sin(a * 5.0 + v * 16.0 - uTime * 5.0);',
    '  float foam = smoothstep(0.35, 0.9, s) * (1.0 - v * 0.6);',
    '  vec3 w = mix(vec3(0.33, 0.86, 0.86), vec3(0.03, 0.22, 0.42), smoothstep(0.1, 0.9, v));',
    '  vec3 c = mix(w, vec3(0.95, 1.0, 1.0), foam);',
    '  gl_FragColor = vec4(c, smoothstep(0.0, 0.35, v) * 0.92);',
    '}',
  ].join('\n');

  function createVortex(radius) {
    const R = radius || 7;
    const cy = R * 0.5;
    const group = new THREE.Group();
    group.name = 'vortex';
    const uTime = { value: 0 };

    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(R * 3.6, R * 3.6),
      new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: VS_UV, fragmentShader: VORTEX_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide })
    );
    disc.position.y = cy;
    disc.renderOrder = 5;
    group.add(disc);

    const rimGeo = new THREE.TorusGeometry(R, R * 0.06, 10, 72);
    const rim = new THREE.Mesh(rimGeo, new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: VS_NV, fragmentShader: RIM_FS }));
    rim.position.y = cy;
    rim.add(inkMesh(hullGeom(rimGeo, 0.07)));
    group.add(rim);

    const rings = [];
    const ringDefs = [[1.14, 0x55f0ff, 24, 0.6], [1.28, 0xb07cff, 16, -0.4], [1.44, 0xffffff, 36, 0.9]];
    for (let i = 0; i < ringDefs.length; i++) {
      const d = ringDefs[i];
      const m = new THREE.Mesh(
        new THREE.TorusGeometry(R * d[0], 0.07 + R * 0.006, 4, 96),
        new THREE.ShaderMaterial({
          uniforms: { uTime, uColor: { value: C(d[1]) }, uDash: { value: d[2] }, uSpeed: { value: d[3] } },
          vertexShader: VS_UV, fragmentShader: DASH_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        })
      );
      m.position.y = cy;
      m.renderOrder = 6;
      group.add(m);
      rings.push(m);
    }

    const NP = 180;
    const pg = new THREE.BufferGeometry();
    const seeds = new Float32Array(NP * 4), rnd = TT.rng(4242);
    for (let i = 0; i < NP; i++) {
      seeds[i * 4] = rnd() * TAU;
      seeds[i * 4 + 1] = 0.25 + rnd() * 0.35;
      seeds[i * 4 + 2] = rnd();
      seeds[i * 4 + 3] = 0.25 + rnd() * 0.4;
    }
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NP * 3), 3));
    pg.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    const pts = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: { uTime, uR: { value: R } }, vertexShader: PART_VS, fragmentShader: PART_FS,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    pts.position.y = cy;
    pts.frustumCulled = false;
    pts.renderOrder = 7;
    group.add(pts);

    const fprof = [[1.55, 0.35], [1.2, 0.28], [0.85, 0.12], [0.55, -0.15], [0.3, -0.5], [0.08, -1.1]].map(([r, y]) => new THREE.Vector2(r * R, y));
    const funnel = new THREE.Mesh(
      new THREE.LatheGeometry(fprof, 48),
      new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: VS_UV, fragmentShader: FUNNEL_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide })
    );
    funnel.renderOrder = 4;
    group.add(funnel);

    function update(t) {
      uTime.value = t;
      for (let i = 0; i < rings.length; i++) {
        rings[i].rotation.x = Math.sin(t * 0.6 + i * 2) * 0.18;
        rings[i].rotation.y = Math.cos(t * 0.5 + i) * 0.18;
      }
      const pulse = 1 + Math.sin(t * 3) * 0.02;
      disc.scale.set(pulse, pulse, 1);
    }
    return { group, update, radius: R, centerY: cy };
  }

  // ---------------------------------------------------------------------------
  // REQUIN cartoon (~3.5 m), avant −Z. y = 0 = surface : seuls l'aileron et le dos dépassent.
  // ---------------------------------------------------------------------------
  let _sharkN = 0;
  function createShark() {
    const off = (_sharkN++ * 2.7) % 8.5;
    const group = new THREE.Group();
    group.name = 'shark';
    const rig = new THREE.Group();
    const BASE_Y = -0.42;
    rig.position.y = BASE_Y;
    group.add(rig);
    const cTop = C(0x5d87ad), cBelly = C(0xeef5f7);
    const shade = (g) => paintBy(g, (x, y, z, nx, ny, nz, o) => o.lerpColors(cBelly, cTop, TT.smoothstep(-0.28, 0.02, y + ny * 0.08)));
    const V = (a) => a.map(([x, y]) => new THREE.Vector2(x, y));
    const body = (prof, seg) => {
      const g = new THREE.LatheGeometry(V(prof), seg);
      g.rotateX(PI / 2);
      g.scale(0.85, 1, 1);
      return smoothNormals(g);
    };

    // avant : corps + yeux + sourcils + bouche + dents + nageoires
    const fParts = [], fHulls = [];
    const front = shade(body([[0, -1.75], [0.2, -1.68], [0.36, -1.48], [0.48, -1.15], [0.55, -0.7], [0.56, -0.2], [0.535, 0.4]], 12));
    fParts.push(front);
    fHulls.push(hullGeom(front, 0.03));
    const ds = new THREE.Shape();
    ds.moveTo(-0.42, 0);
    ds.quadraticCurveTo(-0.05, 0.25, 0.3, 0.95);
    ds.quadraticCurveTo(0.18, 0.42, 0.42, 0.02);
    ds.lineTo(-0.42, 0);
    const dorsal = new THREE.ExtrudeGeometry(ds, { depth: 0.12, bevelEnabled: false, curveSegments: 5 });
    dorsal.translate(0, 0, -0.06);
    dorsal.rotateY(-PI / 2);
    dorsal.translate(0, 0.46, -0.15);
    const dorsalP = paint(dorsal, 0x4c7398);
    fParts.push(dorsalP);
    fHulls.push(hullGeom(dorsalP, 0.03));
    const pecS = new THREE.Shape();
    pecS.moveTo(0, -0.18);
    pecS.quadraticCurveTo(0.35, -0.05, 0.6, 0.35);
    pecS.quadraticCurveTo(0.3, 0.2, 0, 0.18);
    pecS.lineTo(0, -0.18);
    for (const sd of [1, -1]) {
      const g = new THREE.ExtrudeGeometry(pecS, { depth: 0.05, bevelEnabled: false, curveSegments: 3 });
      g.translate(0, 0, -0.025);
      g.rotateX(PI / 2);
      if (sd < 0) g.rotateZ(PI);
      g.rotateZ(-0.45 * sd);
      g.translate(0.34 * sd, -0.25, -0.75);
      const gp = paint(g, 0x557ea3);
      fParts.push(gp);
      fHulls.push(hullGeom(gp, 0.025));
      const eye = paint(place(new THREE.SphereGeometry(0.11, 10, 8), 0.3 * sd, 0.1, -1.28), 0xffffff);
      fParts.push(eye);
      fHulls.push(hullGeom(eye, 0.02));
      fParts.push(paint(place(new THREE.SphereGeometry(0.055, 8, 6), 0.37 * sd, 0.11, -1.34), P.ink));
      fParts.push(paint(place(new THREE.BoxGeometry(0.2, 0.045, 0.07), 0.29 * sd, 0.24, -1.3, 0, 0, 0.35 * sd), P.ink));
    }
    fParts.push(paint(place(new THREE.SphereGeometry(1, 10, 6), 0, -0.33, -1.33, 0, 0, 0, 0.27, 0.07, 0.26), 0x7a1f3d));
    for (let k = 0; k < 7; k++) {
      const a = -1.1 + (k / 6) * 2.2;
      fParts.push(paint(place(new THREE.ConeGeometry(0.04, 0.11, 4), Math.sin(a) * 0.3, -0.33, -1.22 - Math.cos(a) * 0.33, PI, 0, 0), 0xffffff));
    }
    const frontMesh = new THREE.Mesh(merge(fParts), vcMat());
    frontMesh.add(inkMesh(merge(fHulls)));
    rig.add(frontMesh);

    // mâchoire inférieure articulée
    const jaw = new THREE.Group();
    jaw.position.set(0, -0.34, -1.0);
    const jParts = [];
    const jawG = paint(place(new THREE.SphereGeometry(1, 10, 6, 0, TAU, PI / 2, PI / 2), 0, 0, -0.27, 0, 0, 0, 0.27, 0.12, 0.3), 0xe4eef2);
    jParts.push(jawG);
    for (let k = 0; k < 6; k++) {
      const a = -1.0 + (k / 5) * 2.0;
      jParts.push(paint(place(new THREE.ConeGeometry(0.035, 0.09, 4), Math.sin(a) * 0.22, 0.03, -0.27 - Math.cos(a) * 0.25), 0xffffff));
    }
    const jawMesh = new THREE.Mesh(merge(jParts), vcMat(THREE.DoubleSide));
    jawMesh.add(inkMesh(hullGeom(jawG, 0.02)));
    jaw.add(jawMesh);
    rig.add(jaw);

    // arrière + queue (chaîne articulée pour l'ondulation)
    const rear = new THREE.Group();
    rear.position.z = 0.35;
    const rearG = shade(body([[0.56, 0.2], [0.52, 0.55], [0.4, 0.95], [0.26, 1.28], [0.14, 1.52], [0.07, 1.68]], 10));
    rearG.translate(0, 0, -0.35);
    const rearMesh = new THREE.Mesh(rearG, vcMat());
    rearMesh.add(inkMesh(hullGeom(rearG, 0.03)));
    rear.add(rearMesh);
    rig.add(rear);
    const tail = new THREE.Group();
    tail.position.z = 1.28;
    const cs = new THREE.Shape();
    cs.moveTo(0, 0.08);
    cs.quadraticCurveTo(0.15, 0.45, 0.5, 0.8);
    cs.quadraticCurveTo(0.32, 0.35, 0.28, 0.0);
    cs.quadraticCurveTo(0.34, -0.2, 0.36, -0.45);
    cs.quadraticCurveTo(0.12, -0.25, 0, -0.08);
    cs.lineTo(0, 0.08);
    const caud = new THREE.ExtrudeGeometry(cs, { depth: 0.07, bevelEnabled: false, curveSegments: 4 });
    caud.translate(0, 0, -0.035);
    caud.rotateY(-PI / 2);
    const caudP = paint(caud, 0x4c7398);
    const tailMesh = new THREE.Mesh(caudP, vcMat());
    tailMesh.add(inkMesh(hullGeom(caudP, 0.025)));
    tail.add(tailMesh);
    rear.add(tail);

    // écume en V autour de l'aileron (reste à la surface)
    const fp = [], fc = [], fi = [];
    for (const sd of [-1, 1]) {
      const b = fp.length / 3;
      for (let k = 0; k < 4; k++) {
        const z = -0.75 + k * 0.75, al = 0.9 * (1 - k / 3);
        fp.push(sd * (0.1 + k * 0.22), 0, z, sd * (0.24 + k * 0.4), 0, z);
        fc.push(1, 1, 1, al, 1, 1, 1, al * 0.6);
      }
      for (let k = 0; k < 3; k++) {
        const a = b + k * 2;
        if (sd > 0) fi.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        else fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const foamG = new THREE.BufferGeometry();
    foamG.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    foamG.setAttribute('color', new THREE.Float32BufferAttribute(fc, 4));
    foamG.setIndex(fi);
    const foamMat = new THREE.MeshBasicMaterial({ color: P.foam, vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    const foam = new THREE.Mesh(foamG, foamMat);
    foam.position.set(0, 0.07, -0.2);
    foam.renderOrder = 2;
    group.add(foam);

    function update(t, speed) {
      const v = speed == null ? 3 : speed;
      const ph = t * (2.2 + Math.min(v, 10) * 0.7) + off;
      rear.rotation.y = Math.sin(ph) * 0.26;
      tail.rotation.y = Math.sin(ph - 1.2) * 0.5;
      const c = (t + off) % 8.5;
      const rise = TT.smoothstep(0, 0.45, c) * (1 - TT.smoothstep(1.7, 2.3, c));
      rig.position.y = BASE_Y + rise * 0.34 + Math.sin(t * 1.3 + off) * 0.035;
      rig.rotation.set(rise * 0.3, -Math.sin(ph) * 0.06, Math.sin(ph * 0.5) * 0.05);
      jaw.rotation.x = -rise * (0.35 + 0.25 * Math.abs(Math.sin(t * 9)));
      foamMat.opacity = 0.6 + 0.15 * Math.sin(t * 5 + off) + rise * 0.2;
      foam.scale.set(1, 1, 0.7 + Math.min(v, 8) * 0.12);
    }
    return { group, update, radius: 1.8 };
  }

  // ---------------------------------------------------------------------------
  // BONUS « SUPERVITESSE » : bulle irisée + éclair + étoiles + halo. Origine = surface.
  // ---------------------------------------------------------------------------
  const BUBBLE_FS = [
    'uniform float uTime; varying vec2 vUv; varying vec3 vN; varying vec3 vV;',
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(vV);',
    '  float f = 1.0 - max(dot(n, v), 0.0);',
    '  vec3 irid = 0.5 + 0.5 * cos(6.2831 * (f * 1.3 + uTime * 0.12 + vec3(0.0, 0.33, 0.67)));',
    '  vec3 c = mix(vec3(0.85, 1.0, 1.0), irid, 0.55);',
    '  float a = 0.1 + pow(f, 2.2) * 0.75;',
    '  float spec = smoothstep(0.93, 0.96, dot(n, normalize(vec3(-0.45, 0.55, 0.7))));',
    '  float spec2 = smoothstep(0.985, 0.99, dot(n, normalize(vec3(0.5, -0.35, 0.8))));',
    '  float sp = max(spec, spec2 * 0.8);',
    '  c = mix(c, vec3(1.0), sp);',
    '  a = max(a, sp * 0.95);',
    '  c = mix(c, vec3(1.0), smoothstep(0.82, 0.93, f) * 0.4);',
    '  gl_FragColor = vec4(c, a);',
    '}',
  ].join('\n');

  let _bonus = null;
  function bonusAssets() {
    if (_bonus) return _bonus;
    const s = new THREE.Shape();
    s.moveTo(0, 0.62); s.lineTo(0.3, 0.62); s.lineTo(0.06, 0.1); s.lineTo(0.3, 0.1);
    s.lineTo(-0.18, -0.66); s.lineTo(0, -0.02); s.lineTo(-0.26, -0.02); s.lineTo(0, 0.62);
    const bolt = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 1, curveSegments: 1 });
    bolt.center();
    bolt.scale(1.25, 1.25, 1.25);
    const st = new THREE.Shape();
    for (let i = 0; i <= 10; i++) {
      const a = PI / 2 + (i * PI) / 5, r = i % 2 ? 0.09 : 0.21;
      if (i === 0) st.moveTo(Math.cos(a) * r, Math.sin(a) * r); else st.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const starsP = [];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.ExtrudeGeometry(st, { depth: 0.07, bevelEnabled: false });
      g.translate(0, 0, -0.035);
      const a = (i / 5) * TAU;
      place(g, Math.sin(a) * 1.45, Math.sin(i * 2.1) * 0.45, Math.cos(a) * 1.45, 0.2 * Math.sin(i), a, 0.3 * i, 1 + 0.25 * (i % 2));
      starsP.push(paint(g, i % 2 ? 0xffffff : P.gold));
    }
    const starsG = merge(starsP);
    _bonus = {
      bolt, boltHull: hullGeom(bolt, 0.035),
      stars: starsG, starsHull: hullGeom(starsG, 0.025),
      bubbleGeo: new THREE.SphereGeometry(1, 32, 20),
      bubbleMat: new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 } }, vertexShader: VS_NV, fragmentShader: BUBBLE_FS, transparent: true, depthWrite: false }),
      haloMat: new THREE.SpriteMaterial({ map: haloTexture(), color: 0xfff2a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
      ringGeo: new THREE.RingGeometry(1.0, 1.35, 32).rotateX(-PI / 2),
      ringMat: new THREE.MeshBasicMaterial({ color: P.foam, transparent: true, opacity: 0.55, depthWrite: false }),
    };
    return _bonus;
  }

  let _bonusN = 0;
  function createBonus() {
    const A = bonusAssets();
    const off = _bonusN++ * 1.3;
    const group = new THREE.Group();
    group.name = 'bonus';
    const ring = new THREE.Mesh(A.ringGeo, A.ringMat);
    ring.position.y = 0.06;
    ring.renderOrder = 2;
    group.add(ring);
    const fl = new THREE.Group();
    fl.position.y = 1.6;
    group.add(fl);
    const bolt = new THREE.Mesh(A.bolt, TT.toon(P.gold, { emissive: 0x6a4800 }));
    bolt.add(inkMesh(A.boltHull));
    fl.add(bolt);
    const stars = new THREE.Mesh(A.stars, TT.toon(0xffffff, { vertexColors: true, emissive: 0x3a3000 }));
    stars.add(inkMesh(A.starsHull));
    fl.add(stars);
    const bubble = new THREE.Mesh(A.bubbleGeo, A.bubbleMat);
    bubble.renderOrder = 3;
    fl.add(bubble);
    const halo = new THREE.Sprite(A.haloMat);
    halo.scale.setScalar(4.6);
    halo.renderOrder = 4;
    fl.add(halo);

    function update(t) {
      A.bubbleMat.uniforms.uTime.value = t;
      fl.position.y = 1.6 + Math.sin(t * 2.4 + off) * 0.22;
      const sq = Math.sin(t * 4.8 + off) * 0.035;
      bubble.scale.set(1 + sq, 1 - sq, 1 + sq);
      bolt.rotation.y = t * 1.8 + off;
      stars.rotation.set(Math.sin(t * 0.7 + off) * 0.15, -t * 0.9, 0);
      halo.scale.setScalar(4.4 + Math.sin(t * 3 + off) * 0.35);
      ring.scale.setScalar(1 + 0.12 * Math.sin(t * 2.4 + off));
    }
    return { group, update, radius: 1.2 };
  }

  // ---------------------------------------------------------------------------
  // PONTON DE DÉPART : deux pontons latéraux, mâts rayés, guirlande de fanions,
  // banderole « DÉPART », ligne de petits flotteurs, bouées décorées. Ligne selon X local.
  // ---------------------------------------------------------------------------
  function createStartPontoon(width) {
    const W = width || 36;
    const group = new THREE.Group();
    group.name = 'startPontoon';
    const parts = [], hulls = [], pennants = [];
    const px = W / 2 + 3.2, mastH = 8.6, mastY0 = 0.9;
    const PEN = [P.buoyRed, P.gold, 0x2fc6d6, P.leaf, 0xff7fb0, 0x8a5cf0];
    let penI = 0;
    function addPennants(curve, n, skip) {
      for (let k = 0; k < n; k++) {
        const u = (k + 0.5) / n;
        curve.getPointAt(u, _p);
        if (skip && skip(_p)) continue;
        const x = _p.x, y = _p.y, z = _p.z;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([x - 0.36, y, z, x, y - 0.8, z, x + 0.36, y, z, x - 0.36, y, z, x + 0.36, y, z, x, y - 0.8, z], 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1], 3));
        pennants.push(paint(g, PEN[penI++ % PEN.length]));
      }
    }
    const tops = [];
    for (const s of [-1, 1]) {
      const cx = s * px;
      for (const fx of [-1.4, 1.4]) {
        const f = place(new THREE.CylinderGeometry(0.55, 0.55, 8, 12), cx + fx, 0.12, 0, PI / 2, 0, 0);
        parts.push(paint(f, 0x3fa9f5));
        hulls.push(hullGeom(f, 0.05));
      }
      for (let k = 0; k < 7; k++) {
        parts.push(paint(place(new THREE.BoxGeometry(4.6, 0.22, 1.08), cx, 0.78, -3.6 + k * 1.2), k % 2 ? 0xc98a55 : 0xb5784a));
      }
      hulls.push(hullGeom(place(new THREE.BoxGeometry(4.6, 0.22, 8.4), cx, 0.78, 0), 0.05));
      const mx = cx - s * 1.6;
      for (let k = 0; k < 5; k++) {
        const h = (mastH - mastY0) / 5;
        parts.push(paint(place(new THREE.CylinderGeometry(0.16, 0.18, h, 8, 1, k > 0), mx, mastY0 + h / 2 + k * h, 0), k % 2 ? 0xffffff : P.buoyRed));
      }
      hulls.push(hullGeom(place(new THREE.CylinderGeometry(0.17, 0.17, mastH - mastY0, 8), mx, (mastH + mastY0) / 2, 0), 0.05));
      const ball = place(new THREE.SphereGeometry(0.3, 10, 8), mx, mastH + 0.2, 0);
      parts.push(paint(ball, P.gold));
      hulls.push(hullGeom(ball, 0.04));
      tops.push(new THREE.Vector3(mx, mastH - 0.2, 0));
      // hauban décoré vers l'extérieur
      const stay = new THREE.LineCurve3(new THREE.Vector3(mx, mastH - 0.3, 0), new THREE.Vector3(cx + s * 2.2, 1.0, 0));
      parts.push(paint(new THREE.TubeGeometry(stay, 2, 0.035, 3, false), 0x6b4b3a));
      addPennants(stay, 6, null);
      const fl = checkerFlag();
      fl.position.set(mx, mastH - 0.1, 0);
      fl.rotation.y = s > 0 ? 0 : PI;
      group.add(fl);
    }
    // corde principale + fanions + banderole
    const sag = 1.2, half = tops[1].x;
    const ropePts = [];
    for (let k = 0; k <= 10; k++) {
      const x = -half + (2 * half * k) / 10;
      ropePts.push(new THREE.Vector3(x, tops[0].y - sag * (1 - (x / half) * (x / half)), 0));
    }
    const rope = new THREE.CatmullRomCurve3(ropePts);
    parts.push(paint(new THREE.TubeGeometry(rope, 24, 0.045, 4, false), 0x6b4b3a));
    const bw = Math.min(W * 0.45, 16), bh = bw / 8;
    addPennants(rope, Math.round((2 * half) / 1.25), (p) => Math.abs(p.x) < bw / 2 + 0.4);
    const ropeLow = tops[0].y - sag;
    const tex = bannerTexture('DÉPART', { bg1: '#2fa8e8', bg2: '#2453c4' });
    const face = new THREE.MeshBasicMaterial({ map: tex });
    const side = TT.toon(0x2453c4);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.12), [side, side, side, side, face, face]);
    banner.position.y = ropeLow - 0.15 - bh / 2;
    banner.add(inkMesh(hullGeom(new THREE.BoxGeometry(bw, bh, 0.12), 0.05)));
    group.add(banner);
    for (const sx of [-1, 1]) {
      const x = (sx * bw) / 2 * 0.95;
      const yr = tops[0].y - sag * (1 - (x / half) * (x / half));
      const y1 = banner.position.y + bh / 2;
      parts.push(paint(place(new THREE.CylinderGeometry(0.03, 0.03, yr - y1, 3, 1, true), x, (yr + y1) / 2, 0), 0x6b4b3a));
    }
    // ligne de départ : petits flotteurs blanc/rouge
    const nF = Math.max(2, Math.round(W / 2.4));
    for (let k = 0; k <= nF; k++) {
      parts.push(paint(place(new THREE.IcosahedronGeometry(0.22, 1), -W / 2 + (W * k) / nF, 0.05, 0), k % 2 ? P.buoyRed : 0xffffff));
    }
    group.add(new THREE.Mesh(merge(parts), vcMat()));
    group.add(inkMesh(merge(hulls)));
    group.add(new THREE.Mesh(merge(pennants), vcMat(THREE.DoubleSide)));
    // bouées décorées aux coins
    for (const s of [-1, 1]) {
      for (const z of [-5, 5]) {
        const b = createBuoy(z < 0 ? P.buoyRed : P.buoyYellow);
        b.position.set(s * (W / 2 + 0.6), 0, z);
        b.scale.setScalar(1.4);
        group.add(b);
      }
    }
    group.userData = { width: W, triangles: triangles(group) };
    return group;
  }


  // ---------------------------------------------------------------------------
  // BATEAUX-OBSTACLES rigolos (V2). Avant −Z, origine à la flottaison.
  // Géométries partagées par type ; seules les voiles/drapeaux ont un tableau de positions par instance.
  // ---------------------------------------------------------------------------
  // Coque : demi-sphère déformée (proue pincée, tonture), + pont.
  function boatHull(L, W, depth, free, hullCol, stripeCol, deckCol) {
    const g = flat(new THREE.SphereGeometry(1, 14, 5, 0, TAU, PI / 2, PI / 2));
    const p = g.attributes.position.array;
    const shapeXZ = (x, z) => {
      const bow = z < 0 ? 1 - 0.62 * Math.pow(-z, 1.7) : 1 - 0.18 * z * z;
      return x * bow;
    };
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      p[i] = (shapeXZ(x, z) * W) / 2;
      p[i + 2] = (z * L) / 2;
      p[i + 1] = free + y * (depth + free) + (z < 0 ? 0.35 * free * z * z * (1 + y) : 0);
    }
    const cS = C(stripeCol), cH = C(hullCol);
    const hull = paintBy(smoothNormals(g), (x, y, z, nx, ny, nz, o) => o.copy(y > free * 0.55 ? cS : cH));
    const d = flat(new THREE.CircleGeometry(1, 14).rotateX(-PI / 2));
    const q = d.attributes.position.array;
    for (let i = 0; i < q.length; i += 3) {
      const x = q[i], z = q[i + 2];
      q[i] = (shapeXZ(x, z) * W * 0.94) / 2;
      q[i + 2] = (z * L * 0.96) / 2;
      q[i + 1] = free - 0.06 + (z < 0 ? 0.3 * free * z * z : 0);
    }
    const deck = paint(smoothNormals(d), deckCol);
    return { hull, deck };
  }

  // Voile / drapeau triangulaire ou quadrangulaire en grille : P(u,v) = A + u(B−A) + v(1−u·tri)(C−A).
  function sailDef(A, B, Cc, rows, cols, tri, color, axis, amp, mat) {
    const pos = [], idx = [], w1 = [], w2 = [], uu = [];
    for (let r = 0; r <= rows; r++) {
      const u = r / rows;
      for (let c = 0; c <= cols; c++) {
        const v = c / cols, f = v * (tri ? 1 - u : 1);
        pos.push(A[0] + u * (B[0] - A[0]) + f * (Cc[0] - A[0]), A[1] + u * (B[1] - A[1]) + f * (Cc[1] - A[1]), A[2] + u * (B[2] - A[2]) + f * (Cc[2] - A[2]));
        w1.push(tri ? Math.sin(PI * v) * (1 - u) : v);
        w2.push(v);
        uu.push(u);
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const n = pos.length / 3, nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    _col.setHex(color);
    for (let i = 0; i < n; i++) {
      nor[i * 3] = axis[0]; nor[i * 3 + 1] = axis[1]; nor[i * 3 + 2] = axis[2];
      col[i * 3] = _col.r; col[i * 3 + 1] = _col.g; col[i * 3 + 2] = _col.b;
    }
    return {
      base: new Float32Array(pos), index: idx, w1: new Float32Array(w1), w2: new Float32Array(w2), uu: new Float32Array(uu),
      normal: new THREE.BufferAttribute(nor, 3), color: new THREE.BufferAttribute(col, 3), axis, amp, tri, mat,
    };
  }

  function flagTexture() {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 160;
    const g = cv.getContext('2d');
    g.fillStyle = '#1d1a2e'; g.fillRect(0, 0, 256, 160);
    g.strokeStyle = '#ffffff'; g.lineCap = 'round'; g.lineWidth = 16;
    g.beginPath(); g.moveTo(78, 108); g.lineTo(178, 148); g.moveTo(178, 108); g.lineTo(78, 148); g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(128, 66, 42, 0, TAU); g.fill();
    g.fillRect(104, 88, 48, 26);
    g.fillStyle = '#1d1a2e';
    g.beginPath(); g.arc(112, 62, 11, 0, TAU); g.arc(144, 62, 11, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(128, 72); g.lineTo(121, 84); g.lineTo(135, 84); g.fill();
    g.lineWidth = 4; g.strokeStyle = '#1d1a2e';
    g.beginPath(); g.arc(128, 86, 16, 0.15 * PI, 0.85 * PI); g.stroke(); // sourire
    for (const x of [116, 128, 140]) { g.beginPath(); g.moveTo(x, 94); g.lineTo(x, 112); g.stroke(); }
    const t = new THREE.CanvasTexture(cv);
    t.anisotropy = 4;
    return t;
  }

  const SKIN = 0xf2c29b;
  function figureHead(parts, x, y, z, r, opt) {
    parts.push(paint(place(new THREE.SphereGeometry(r, 10, 8), x, y, z), opt.skin || SKIN));
    parts.push(paint(place(new THREE.SphereGeometry(r * 0.38, 8, 6), x, y - r * 0.05, z - r * 0.95), opt.nose || 0xf0907e));
    for (const sd of [-1, 1]) {
      parts.push(paint(place(new THREE.SphereGeometry(r * 0.2, 8, 6), x + sd * r * 0.38, y + r * 0.3, z - r * 0.82), 0xffffff));
      parts.push(paint(place(new THREE.SphereGeometry(r * 0.1, 6, 4), x + sd * r * 0.38, y + r * 0.3, z - r * 0.99), P.ink));
    }
  }

  const _boatDefs = {};
  function boatDef(type) {
    if (_boatDefs[type]) return _boatDefs[type];
    const stat = [], ink = [], movers = [], sails = [];
    let radius = 2;
    const mover = (pivot, list, inkList, anim, mat) => movers.push({ pivot, geom: merge(list), hull: inkList && inkList.length ? merge(inkList) : null, anim, mat });
    const H = (g, t) => { ink.push(hullGeom(g, t)); return g; };

    if (type === 'sailboat') {
      radius = 2.6;
      const { hull, deck } = boatHull(4.6, 1.8, 0.5, 0.5, 0xffffff, 0x2f6fe0, 0xc98a55);
      stat.push(H(hull, 0.035), deck);
      stat.push(H(paint(place(new THREE.BoxGeometry(1.0, 0.45, 1.3), 0, 0.65, 0.4), 0xfff6ef), 0.03));
      for (const sd of [-1, 1]) stat.push(paint(place(new THREE.PlaneGeometry(0.5, 0.2), sd * 0.505, 0.68, 0.4, 0, sd * PI / 2, 0), 0x2f6fe0));
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.06, 0.07, 5.6, 6), 0, 3.2, -0.4), 0xe8e2d8), 0.025));
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.05, 0.05, 2.3, 5), 0, 1.6, 0.75, PI / 2, 0, 0), 0x8a6a4a), 0.02));
      stat.push(paint(place(new THREE.SphereGeometry(0.12, 8, 6), 0, 6.05, -0.4), P.gold));
      sails.push(sailDef([0, 1.7, -0.32], [0, 5.8, -0.32], [0, 1.7, 1.85], 6, 4, true, 0xfffaf0, [1, 0, 0], 0.32,
        TT.toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide })));
      sails.push(sailDef([0, 0.75, -2.1], [0, 5.2, -0.48], [0, 1.2, -0.55], 5, 3, true, 0xff7a59, [1, 0, 0], 0.22,
        TT.toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide })));
    } else if (type === 'rowboat') {
      radius = 2.0;
      const { hull, deck } = boatHull(3.4, 1.4, 0.35, 0.42, 0x3fa9f5, 0xffffff, 0xb5784a);
      stat.push(H(hull, 0.03), deck);
      for (const z of [-0.6, 0.55]) stat.push(paint(place(new THREE.BoxGeometry(1.25, 0.08, 0.32), 0, 0.42, z), 0x8f6040));
      for (const sd of [-1, 1]) {
        stat.push(H(paint(place(new THREE.CylinderGeometry(0.035, 0.035, 2.0, 4), sd * 0.95, 0.45, 0.1, 0.25, 0, sd * 1.35), 0x9a6b42), 0.015));
        stat.push(paint(place(new THREE.BoxGeometry(0.06, 0.2, 0.5), sd * 1.85, 0.18, 0.35, 0, 0, sd * 1.35), 0x9a6b42));
      }
      // pêcheur : ciré jaune, gros nez, moustache
      const body = paint(place(new THREE.CylinderGeometry(0.24, 0.32, 0.7, 8), 0, 0.82, 0.55), 0xffd23f);
      stat.push(H(body, 0.025));
      const head = [], headInk = [];
      figureHead(head, 0, 0, 0, 0.24, {});
      head[0] = paint(place(new THREE.SphereGeometry(0.24, 10, 8), 0, 0, 0), SKIN);
      headInk.push(hullGeom(head[0], 0.02));
      head.push(paint(place(new THREE.BoxGeometry(0.26, 0.06, 0.08), 0, -0.13, -0.24, 0, 0, 0), 0xf3efe6));
      const brim = paint(place(new THREE.CylinderGeometry(0.4, 0.42, 0.04, 12), 0, 0.12, 0.02, -0.12, 0, 0), 0xffd23f);
      const dome = paint(place(new THREE.SphereGeometry(0.25, 10, 6, 0, TAU, 0, PI / 2), 0, 0.13, 0.02), 0xffd23f);
      head.push(brim, dome);
      headInk.push(hullGeom(brim, 0.02), hullGeom(dome, 0.02));
      // il regarde un peu vers le côté +X où pend sa ligne
      for (const g of head) g.rotateY(-0.7);
      for (const g of headInk) g.rotateY(-0.7);
      mover([0, 1.42, 0.55], head, headInk, (o, t) => { o.rotation.x = Math.sin(t * 1.7) * 0.12; o.rotation.z = Math.sin(t * 0.9) * 0.08; });
      // canne + ligne + bouchon
      const rod = [];
      const rodC = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2.2, 1.5, -0.3));
      rod.push(paint(new THREE.TubeGeometry(rodC, 2, 0.03, 4, false), 0x6b4b3a));
      rod.push(paint(place(new THREE.CylinderGeometry(0.008, 0.008, 2.45, 3, 1, true), 2.2, 0.275, -0.3), 0xffffff));
      rod.push(paint(place(new THREE.SphereGeometry(0.09, 8, 6), 2.2, -0.95, -0.3), P.buoyRed));
      rod.push(paint(place(new THREE.SphereGeometry(0.1, 8, 6), 0.05, 0.02, 0), SKIN));
      mover([0.22, 0.95, 0.35], rod, null, (o, t) => { o.rotation.z = Math.sin(t * 2.3) * 0.05 + (Math.sin(t * 0.37) > 0.85 ? 0.12 : 0); });
    } else if (type === 'catamaran') {
      radius = 3.2;
      for (const sd of [-1, 1]) {
        const { hull, deck } = boatHull(5.0, 0.75, 0.35, 0.45, 0xffffff, 0xf0433a, 0xffffff);
        hull.translate(sd * 1.35, 0, 0); deck.translate(sd * 1.35, 0, 0);
        stat.push(H(hull, 0.03), deck);
      }
      for (const z of [-1.1, 1.3]) stat.push(H(paint(place(new THREE.CylinderGeometry(0.08, 0.08, 2.9, 6), 0, 0.5, z, 0, 0, PI / 2), 0xd8d2c8), 0.02));
      const tramp = place(new THREE.PlaneGeometry(2.0, 2.3).rotateX(-PI / 2), 0, 0.52, 0.1);
      stat.push(paint(tramp, 0x2fc6d6));
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.07, 0.08, 7.0, 6), 0, 3.9, -0.9), 0xe8e2d8), 0.025));
      stat.push(paint(place(new THREE.SphereGeometry(0.13, 8, 6), 0, 7.45, -0.9), P.gold));
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 5), 0, 1.25, 0.4, PI / 2, 0, 0), 0x8a6a4a), 0.02));
      sails.push(sailDef([0, 1.3, -0.82], [0, 7.2, -0.82], [0, 1.3, 1.65], 7, 4, true, 0xffd23f, [1, 0, 0], 0.38,
        TT.toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide })));
      sails.push(sailDef([0, 0.6, -2.4], [0, 6.2, -0.98], [0, 0.9, -1.0], 5, 3, true, 0xff7fb0, [1, 0, 0], 0.25,
        TT.toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide })));
    } else if (type === 'duckPedalo') {
      radius = 2.0;
      const { hull, deck } = boatHull(2.8, 1.9, 0.3, 0.55, 0xffd23f, 0xffd23f, 0x3fa9f5);
      stat.push(H(hull, 0.035), deck);
      for (const x of [-0.42, 0.42]) {
        const seat = paint(place(new THREE.BoxGeometry(0.62, 0.5, 0.12), x, 0.82, 0.55, -0.2, 0, 0), 0xf0433a);
        stat.push(H(seat, 0.025));
        stat.push(paint(place(new THREE.BoxGeometry(0.62, 0.1, 0.55), x, 0.56, 0.3), 0xf0433a));
      }
      const tail = paint(place(new THREE.ConeGeometry(0.4, 0.8, 8), 0, 0.85, 1.45, -1.0, 0, 0), 0xffd23f);
      stat.push(H(tail, 0.03));
      stat.push(H(paint(place(new THREE.SphereGeometry(0.5, 10, 6), 0, 0.75, -0.75, 0, 0, 0, 1, 0.9, 1.1), 0xffd23f), 0.03));
      // tête de canard géante qui hoche
      const head = [], headInk = [];
      const neck = paint(place(new THREE.CylinderGeometry(0.38, 0.48, 1.2, 10), 0, 0.55, 0), 0xffd23f);
      const hd = paint(place(new THREE.SphereGeometry(0.62, 12, 10), 0, 1.35, -0.05), 0xffd23f);
      const beak = paint(place(new THREE.SphereGeometry(0.5, 10, 6), 0, 1.18, -0.68, 0, 0, 0, 0.7, 0.22, 0.6), 0xff8a2a);
      head.push(neck, hd, beak);
      headInk.push(hullGeom(neck, 0.03), hullGeom(hd, 0.035), hullGeom(beak, 0.03));
      for (const sd of [-1, 1]) {
        const eye = paint(place(new THREE.SphereGeometry(0.17, 10, 8), sd * 0.3, 1.55, -0.45), 0xffffff);
        head.push(eye);
        headInk.push(hullGeom(eye, 0.02));
        head.push(paint(place(new THREE.SphereGeometry(0.08, 8, 6), sd * 0.33, 1.57, -0.6), P.ink));
      }
      head.push(paint(place(new THREE.CylinderGeometry(0.3, 0.42, 0.18, 10), 0, 1.95, 0.0), 0xffffff));
      head.push(paint(place(new THREE.CylinderGeometry(0.43, 0.43, 0.06, 10), 0, 1.86, 0.0), 0x2f6fe0));
      mover([0, 0.6, -1.0], head, headInk, (o, t) => { o.rotation.x = Math.sin(t * 2.2) * 0.12; o.rotation.y = Math.sin(t * 0.8) * 0.15; });
    } else if (type === 'flamingo' || type === 'unicorn') {
      radius = 1.45;
      const fl = type === 'flamingo';
      const main = fl ? 0xff8fb8 : 0xfff6fb, shade2 = fl ? 0xff6fa0 : 0xd8c8ff;
      const ring = paintBy(place(new THREE.TorusGeometry(0.9, 0.34, 8, 16), 0, 0.12, 0.1, PI / 2, 0, 0), (x, y, z, nx, ny, nz, o) => o.setHex(ny > -0.2 ? main : shade2));
      stat.push(H(ring, 0.035));
      if (!fl) {
        // queue arc-en-ciel
        const rain = [0xf0433a, 0xff9a3c, P.gold, P.leaf, 0x2fc6d6, 0x8a5cf0];
        for (let k = 0; k < rain.length; k++) stat.push(paint(place(new THREE.SphereGeometry(0.17, 6, 4), (k - 2.5) * 0.12, 0.45 + Math.sin(k) * 0.05, 1.05 + (k % 2) * 0.08), rain[k]));
      }
      const head = [], headInk = [];
      const nc = fl
        ? new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.55, -0.05), new THREE.Vector3(0, 1.0, 0.25), new THREE.Vector3(0, 1.5, 0.05), new THREE.Vector3(0, 1.75, -0.2)])
        : new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.5, -0.05), new THREE.Vector3(0, 1.0, -0.15), new THREE.Vector3(0, 1.35, -0.25)]);
      const neck = paint(new THREE.TubeGeometry(nc, 7, fl ? 0.16 : 0.24, 7, false), main);
      head.push(neck);
      headInk.push(hullGeom(neck, 0.03));
      const tip = nc.getPoint(1);
      if (fl) {
        const hd = paint(place(new THREE.SphereGeometry(0.22, 10, 8), tip.x, tip.y, tip.z, 0, 0, 0, 1, 0.95, 1.15), main);
        const beak = paint(place(new THREE.ConeGeometry(0.1, 0.38, 8), tip.x, tip.y - 0.12, tip.z - 0.27, -2.3, 0, 0), 0xffffff);
        const bt = paint(place(new THREE.ConeGeometry(0.07, 0.16, 8), tip.x, tip.y - 0.27, tip.z - 0.36, -2.6, 0, 0), P.ink);
        head.push(hd, beak, bt);
        headInk.push(hullGeom(hd, 0.025), hullGeom(beak, 0.02));
        for (const sd of [-1, 1]) {
          head.push(paint(place(new THREE.SphereGeometry(0.06, 8, 6), tip.x + sd * 0.15, tip.y + 0.06, tip.z - 0.12), 0xffffff));
          head.push(paint(place(new THREE.SphereGeometry(0.035, 6, 4), tip.x + sd * 0.17, tip.y + 0.06, tip.z - 0.15), P.ink));
        }
      } else {
        const hd = paint(place(new THREE.SphereGeometry(0.33, 12, 8), tip.x, tip.y + 0.05, tip.z - 0.1, 0, 0, 0, 0.9, 0.95, 1.2), main);
        const snout = paint(place(new THREE.SphereGeometry(0.22, 10, 6), tip.x, tip.y - 0.06, tip.z - 0.45, 0, 0, 0, 1, 0.85, 1), 0xffd8ec);
        const horn = paint(place(new THREE.ConeGeometry(0.09, 0.55, 8), tip.x, tip.y + 0.48, tip.z - 0.22, -0.35, 0, 0), P.gold);
        head.push(hd, snout, horn);
        headInk.push(hullGeom(hd, 0.025), hullGeom(snout, 0.02), hullGeom(horn, 0.02));
        for (const sd of [-1, 1]) {
          head.push(paint(place(new THREE.ConeGeometry(0.08, 0.22, 6), tip.x + sd * 0.17, tip.y + 0.38, tip.z + 0.0, 0, 0, -sd * 0.3), 0xff9ccc));
          head.push(paint(place(new THREE.SphereGeometry(0.06, 8, 6), tip.x + sd * 0.25, tip.y + 0.12, tip.z - 0.3), P.ink));
          head.push(paint(place(new THREE.BoxGeometry(0.08, 0.02, 0.02), tip.x + sd * 0.29, tip.y + 0.2, tip.z - 0.3, 0, 0, sd * 0.5), P.ink));
        }
        const mane = [0xf0433a, 0xff9a3c, P.gold, P.leaf, 0x2fc6d6, 0x8a5cf0];
        for (let k = 0; k < mane.length; k++) {
          const p0 = nc.getPoint(0.25 + k * 0.13);
          head.push(paint(place(new THREE.SphereGeometry(0.15, 7, 5), p0.x, p0.y + 0.08, p0.z + 0.22), mane[k]));
        }
      }
      mover([0, 0.3, -0.75], head, headInk, (o, t) => { o.rotation.z = Math.sin(t * 1.3) * 0.12; o.rotation.x = Math.sin(t * 0.9) * 0.06; });
    } else if (type === 'pirateRaft') {
      radius = 2.4;
      for (let k = 0; k < 6; k++) {
        const x = -1.1 + k * 0.44;
        const lg = paint(place(new THREE.CylinderGeometry(0.22, 0.22, 3.4 - (k % 2) * 0.3, 8), x, 0.1, 0, PI / 2, 0, 0), k % 2 ? 0xa06a3c : 0x8a5a32);
        stat.push(H(lg, 0.03));
      }
      for (const z of [-1.2, 1.2]) stat.push(paint(place(new THREE.CylinderGeometry(0.12, 0.12, 2.8, 6), 0, 0.34, z, 0, 0, PI / 2), 0x6e4526));
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.07, 0.08, 4.2, 6), 0, 2.4, 0.6), 0x6e4526), 0.025));
      const barrel = paint(place(new THREE.CylinderGeometry(0.32, 0.32, 0.7, 10), -0.65, 0.68, -0.85), 0xb5784a);
      stat.push(H(barrel, 0.025));
      for (const y of [0.45, 0.9]) stat.push(paint(place(new THREE.CylinderGeometry(0.335, 0.335, 0.06, 10, 1, true), -0.65, y, -0.85), 0x4a4560));
      const chest = paint(place(new THREE.BoxGeometry(0.8, 0.45, 0.5), 0.6, 0.55, 0.95), 0x8f4a2a);
      stat.push(H(chest, 0.025));
      stat.push(paint(place(new THREE.BoxGeometry(0.84, 0.08, 0.54), 0.6, 0.72, 0.95), P.gold));
      stat.push(paint(place(new THREE.SphereGeometry(0.2, 10, 6, 0, TAU, 0, PI / 2), 0.6, 0.78, 0.95, 0, 0, 0, 1.9, 0.6, 1.2), 0x8f4a2a));
      // petit pirate qui brandit son épée en bois
      const kid = [], kidInk = [];
      const torso = paintBy(place(new THREE.CylinderGeometry(0.2, 0.24, 0.6, 8, 3), 0, 0.3, 0), (x, y, z, nx, ny, nz, o) => o.setHex(Math.round(y * 10) % 2 ? 0xffffff : P.buoyRed));
      kid.push(torso);
      kidInk.push(hullGeom(torso, 0.02));
      const kh = [];
      figureHead(kh, 0, 0.82, 0, 0.22, { nose: 0xf2a68e });
      kid.push(...kh);
      kidInk.push(hullGeom(kh[0], 0.02));
      kid.push(paint(place(new THREE.SphereGeometry(0.235, 10, 6, 0, TAU, 0, PI / 2), 0, 0.86, 0), P.buoyRed));
      kid.push(paint(place(new THREE.BoxGeometry(0.16, 0.13, 0.04), 0.085, 0.89, -0.21), P.ink));
      kid.push(paint(place(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5), 0.3, 0.6, -0.05, 0, 0, -0.6), SKIN));
      kid.push(paint(place(new THREE.BoxGeometry(0.06, 0.7, 0.03), 0.56, 1.05, -0.08, 0, 0, -0.3), 0xd9b27a));
      mover([0.35, 0.33, -0.2], kid, kidInk, (o, t) => { o.rotation.z = Math.sin(t * 2.6) * 0.1; o.rotation.y = Math.sin(t * 0.7) * 0.4; });
      sails.push(sailDef([0, 3.6, 0.6], [0, 4.4, 0.6], [0, 3.6, 2.0], 3, 6, false, 0xffffff, [1, 0, 0], 0.16,
        new THREE.MeshToonMaterial({ map: flagTexture(), side: THREE.DoubleSide, gradientMap: TT.toonGradient() })));
      // UV du drapeau : u = hauteur, v = longueur
      const sd0 = sails[sails.length - 1];
      const uv = [];
      for (let r = 0; r <= 3; r++) for (let c = 0; c <= 6; c++) uv.push(c / 6, r / 3);
      sd0.uv = new THREE.Float32BufferAttribute(uv, 2);
      sd0.flag = true;
    } else if (type === 'canoe') {
      // canoë canadien rouge, deux pagayeurs (casque d'explorateur) qui pagaient en rythme
      radius = 2.3;
      const { hull, deck } = boatHull(4.6, 0.95, 0.32, 0.36, 0xe8442e, 0xfff2d8, 0xb5784a);
      stat.push(H(hull, 0.03), deck);
      for (const z of [-1.0, 1.05]) stat.push(paint(place(new THREE.BoxGeometry(0.86, 0.06, 0.2), 0, 0.33, z), 0x8f6040));
      const SH = [0x2fc6d6, 0xffd23f];
      for (let k = 0; k < 2; k++) {
        const z = k ? 1.05 : -1.0;
        const body = paint(place(new THREE.CylinderGeometry(0.2, 0.26, 0.62, 8), 0, 0.64, z), SH[k]);
        stat.push(H(body, 0.022));
        const head = [], headInk = [];
        figureHead(head, 0, 0, 0, 0.2, {});
        head[0] = paint(place(new THREE.SphereGeometry(0.2, 10, 8), 0, 0, 0), SKIN);
        headInk.push(hullGeom(head[0], 0.02));
        const helm = paint(place(new THREE.SphereGeometry(0.23, 10, 6, 0, TAU, 0, PI / 2), 0, 0.06, 0), 0xf2e2a0);
        const brim = paint(place(new THREE.CylinderGeometry(0.33, 0.33, 0.03, 12), 0, 0.07, 0), 0xf2e2a0);
        head.push(helm, brim);
        headInk.push(hullGeom(helm, 0.02));
        mover([0, 1.12, z], head, headInk, (o, t) => { o.rotation.y = Math.sin(t * 0.8 + k) * 0.35; });
        // pagaie (bras + manche + pale), balayage alterné gauche / droite
        const pad = [];
        pad.push(paint(place(new THREE.CylinderGeometry(0.03, 0.03, 1.6, 5), 0, 0, 0, 0, 0, 0.35), 0x9a6b42));
        pad.push(paint(place(new THREE.BoxGeometry(0.2, 0.42, 0.04), 0.3, -0.72, 0, 0, 0, 0.35), k ? 0xffd23f : 0x2fc6d6));
        pad.push(paint(place(new THREE.SphereGeometry(0.08, 6, 5), -0.16, 0.42, 0), SKIN));
        const ph = k * PI;
        mover([0.28, 0.86, z - 0.15], pad, null, (o, t) => {
          const a = Math.sin(t * 2.4 + ph);
          o.rotation.x = a * 0.6;
          o.rotation.z = (Math.sin(t * 0.6 + ph) > 0 ? 1 : -1) * 0.35;
        });
      }
    } else if (type === 'log') {
      // gros tronc flottant tout doux, avec une grenouille qui fait coucou et une petite branche feuillue
      radius = 2.1;
      const trunk = paintBy(place(new THREE.CylinderGeometry(0.45, 0.52, 4.6, 12, 4), 0, 0.05, 0, PI / 2, 0, 0.08),
        (x, y, z, nx, ny, nz, o) => o.setHex(Math.sin(z * 3.1 + Math.atan2(y, x) * 2) > 0.55 ? 0x6e4526 : 0x8a5a32));
      stat.push(H(trunk, 0.035));
      for (const sd of [-1, 1]) {
        stat.push(paintBy(place(new THREE.CircleGeometry(sd < 0 ? 0.45 : 0.52, 12), 0, 0.05, sd * 2.31, 0, sd > 0 ? 0 : PI, 0),
          (x, y, z, nx, ny, nz, o) => o.setHex(Math.round(Math.hypot(x, y - 0.05) * 9) % 2 ? 0xe2b778 : 0xc8955a)));
      }
      stat.push(H(paint(place(new THREE.CylinderGeometry(0.07, 0.11, 1.2, 6), 0.25, 0.75, -0.9, 0.2, 0, -0.5), 0x6e4526), 0.02));
      for (let k = 0; k < 3; k++) stat.push(H(paint(place(new THREE.SphereGeometry(0.32, 7, 5), 0.55 + k * 0.18, 1.25 + (k % 2) * 0.12, -0.95 + k * 0.15, 0, 0, 0, 1, 0.7, 1), k % 2 ? 0x4fb84a : 0x3f9e3f), 0.02));
      stat.push(paint(place(new THREE.SphereGeometry(0.5, 8, 4, 0, TAU, 0, PI / 2), -0.1, 0.38, 1.2, 0, 0, 0, 0.9, 0.25, 1.4), 0x5fa83a)); // mousse
      const frog = [], frogInk = [];
      const fb = paint(place(new THREE.SphereGeometry(0.26, 10, 8), 0, 0, 0, 0, 0, 0, 1, 0.75, 1.1), 0x6fd23c);
      frog.push(fb);
      frogInk.push(hullGeom(fb, 0.02));
      for (const sd of [-1, 1]) {
        const ey = paint(place(new THREE.SphereGeometry(0.1, 8, 6), sd * 0.12, 0.17, -0.12), 0xffffff);
        frog.push(ey, paint(place(new THREE.SphereGeometry(0.05, 6, 4), sd * 0.13, 0.19, -0.2), P.ink));
        frogInk.push(hullGeom(ey, 0.015));
        frog.push(paint(place(new THREE.SphereGeometry(0.09, 6, 4), sd * 0.22, -0.12, -0.12, 0, 0, 0, 1.4, 0.5, 1.6), 0x5fc030));
      }
      frog.push(paint(place(new THREE.BoxGeometry(0.2, 0.025, 0.02), 0, 0.02, -0.27), 0xb8303a));
      mover([0, 0.68, 0.3], frog, frogInk, (o, t) => {
        const hop = Math.max(0, Math.sin(t * 1.3)) ;
        o.position.y = 0.68 + (hop > 0.97 ? (hop - 0.97) * 8 : 0);
        o.rotation.y = Math.sin(t * 0.5) * 0.8;
      });
    } else {
      return boatDef('rowboat');
    }
    const def = { stat: merge(stat), ink: merge(ink), movers, sails, radius };
    _boatDefs[type] = def;
    return def;
  }

  let _boatN = 0;
  const BOAT_TYPES = ['sailboat', 'rowboat', 'catamaran', 'duckPedalo', 'flamingo', 'unicorn', 'pirateRaft', 'canoe', 'log'];
  function createBoat(type) {
    if (BOAT_TYPES.indexOf(type) < 0) type = 'rowboat';
    const def = boatDef(type);
    const off = (_boatN++ * 1.73) % 10;
    const group = new THREE.Group();
    group.name = 'boat-' + type;
    group.add(new THREE.Mesh(def.stat, vcMat()));
    group.add(inkMesh(def.ink));
    const piv = [];
    for (const m of def.movers) {
      const o = new THREE.Group();
      o.position.set(m.pivot[0], m.pivot[1], m.pivot[2]);
      o.add(new THREE.Mesh(m.geom, m.mat || vcMat()));
      if (m.hull) o.add(inkMesh(m.hull));
      group.add(o);
      piv.push(o);
    }
    const sails = [];
    for (const sd of def.sails) {
      const g = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(new Float32Array(sd.base), 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', attr);
      g.setAttribute('normal', sd.normal);
      g.setAttribute('color', sd.color);
      if (sd.uv) g.setAttribute('uv', sd.uv);
      g.setIndex(sd.index);
      g.computeBoundingSphere();
      g.boundingSphere.radius += 1;
      const mesh = new THREE.Mesh(g, sd.mat);
      group.add(mesh);
      sails.push({ sd, attr });
    }
    function update(t) {
      const tt = t + off;
      for (let i = 0; i < piv.length; i++) def.movers[i].anim(piv[i], tt);
      for (let s = 0; s < sails.length; s++) {
        const sd = sails[s].sd, a = sails[s].attr.array, b = sd.base, ax = sd.axis;
        const n = b.length / 3;
        for (let i = 0; i < n; i++) {
          const u = sd.uu[i];
          let k;
          if (sd.flag) k = sd.w1[i] * sd.amp * Math.sin(tt * 6 - sd.w1[i] * 7 + u * 1.5);
          else k = sd.w1[i] * sd.amp * (1 + 0.22 * Math.sin(tt * 2.3 + u * 4)) + sd.w2[i] * 0.04 * Math.sin(tt * 9 + u * 12);
          a[i * 3] = b[i * 3] + ax[0] * k;
          a[i * 3 + 1] = b[i * 3 + 1] + ax[1] * k;
          a[i * 3 + 2] = b[i * 3 + 2] + ax[2] * k;
        }
        sails[s].attr.needsUpdate = true;
      }
    }
    update(0);
    return { group, radius: def.radius, update, type };
  }

  // ---------------------------------------------------------------------------
  // PORTE : deux piliers gonflables (~7 m) à x = ±halfWidth, banderole « PORTE n ». Traversée selon Z.
  // setState('next' | 'passed' | 'idle'). Le clignotement de 'next' est autonome (onBeforeRender).
  // ---------------------------------------------------------------------------
  let _pillar = null;
  function pillarGeoms() {
    if (_pillar) return _pillar;
    const pts = [], N = 30, y0 = 0.35, y1 = 6.3, pill = 5;
    for (let k = 0; k <= N; k++) {
      const y = y0 + ((y1 - y0) * k) / N;
      const f = (((y - y0) / (y1 - y0)) * pill) % 1;
      const r = k === 0 ? 0.5 : 0.6 + 0.16 * Math.sqrt(Math.max(0, Math.sin(PI * f)));
      pts.push(new THREE.Vector2(r, y));
    }
    const lathe = new THREE.LatheGeometry(pts, 12);
    // bandes : blanc / gris clair (multipliés par la couleur d'état du matériau)
    const pa = lathe.attributes.position, cols = new Float32Array(pa.count * 3);
    for (let i = 0; i < pa.count; i++) {
      const f = Math.floor(((pa.getY(i) - y0) / (y1 - y0)) * pill + 1e-4) % 2 ? 0.72 : 1;
      cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = f;
    }
    lathe.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const body = smoothNormals(lathe);
    const ball = paint(place(new THREE.SphereGeometry(0.9, 14, 10), 0, 6.95, 0), 0xffffff);
    const tinted = merge([body, ball]);
    const base = paint(place(new THREE.CylinderGeometry(1.15, 1.25, 0.6, 14), 0, 0.05, 0), 0x3b2f6b);
    _pillar = { tinted, tintedHull: merge([hullGeom(body, 0.06), hullGeom(ball, 0.05)]), base, baseHull: hullGeom(base, 0.05) };
    return _pillar;
  }
  let _check = null;
  function checkGeom() {
    if (_check) return _check;
    const s = new THREE.Shape();
    s.moveTo(-0.9, 0.1); s.lineTo(-0.35, -0.45); s.lineTo(0.95, 0.85); s.lineTo(0.7, 1.1); s.lineTo(-0.35, 0.05); s.lineTo(-0.65, 0.35); s.lineTo(-0.9, 0.1);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 1 });
    g.center();
    _check = { g, hull: hullGeom(g, 0.06) };
    return _check;
  }
  const GATE_COLORS = [0xff6fb0, 0x8a5cf0, 0x2fc6d6, 0xff8a3d];
  const _haloCol = new THREE.Color();
  function createGate(index, halfWidth) {
    const hw = halfWidth || 15;
    const n = index == null ? 1 : index;
    const label = 'PORTE ' + n;
    const idleCol = GATE_COLORS[(Math.max(1, n) - 1) % GATE_COLORS.length];
    const pg = pillarGeoms();
    const group = new THREE.Group();
    group.name = 'gate';
    const mat = new THREE.MeshToonMaterial({ color: idleCol, vertexColors: true, gradientMap: TT.toonGradient() });
    const haloMat = new THREE.SpriteMaterial({ map: haloTexture(), color: 0xfff2a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const halos = [];
    let state = 'idle';
    const statics = [];
    for (const sx of [-1, 1]) {
      const m = new THREE.Mesh(pg.tinted, mat);
      m.position.x = sx * hw;
      m.add(inkMesh(pg.tintedHull));
      group.add(m);
      const b = new THREE.Mesh(pg.base, vcMat());
      b.add(inkMesh(pg.baseHull));
      m.add(b);
      const h = new THREE.Sprite(haloMat);
      h.position.set(sx * hw, 6.95, 0);
      h.scale.setScalar(4.5);
      h.visible = false;
      group.add(h);
      halos.push(h);
      statics.push(m);
    }
    statics[0].onBeforeRender = () => {
      if (state !== 'next') return;
      const k = 0.5 + 0.5 * Math.sin(performance.now() * 0.009);
      mat.emissive.setRGB(0.45 * k, 0.32 * k, 0.02);
      const sc = 3.8 + 1.6 * k;
      halos[0].scale.setScalar(sc);
      halos[1].scale.setScalar(sc);
      _haloCol.setRGB(1, 0.95, 0.6 + 0.3 * k);
      haloMat.color.copy(_haloCol);
    };
    // corde + banderole
    const sag = 0.9, topY = 6.5;
    const ropePts = [];
    for (let k = 0; k <= 10; k++) {
      const x = -hw + (2 * hw * k) / 10;
      ropePts.push(new THREE.Vector3(x, topY - sag * (1 - (x / hw) * (x / hw)), 0));
    }
    const ropeG = paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropePts), 24, 0.05, 4, false), 0x4a4560);
    const bw = Math.min(2 * hw * 0.55, 14), bh = bw / 8;
    const ropeLow = topY - sag;
    const strapParts = [ropeG];
    for (const sx of [-1, 1]) {
      const x = (sx * bw) / 2 * 0.95;
      const yr = topY - sag * (1 - (x / hw) * (x / hw)), y1 = ropeLow - 0.15;
      strapParts.push(paint(place(new THREE.CylinderGeometry(0.03, 0.03, Math.max(0.05, yr - y1), 3, 1, true), x, (yr + y1) / 2, 0), 0x4a4560));
    }
    group.add(new THREE.Mesh(merge(strapParts), vcMat()));
    const STY = {
      idle: { bg1: '#6a5cf0', bg2: '#3b2f9b' },
      next: { bg1: '#ffb43a', bg2: '#f0433a', arrows: true },
      passed: { bg1: '#4fd27a', bg2: '#25924a', check: true },
    };
    const tex = bannerTexture(label, STY.idle);
    const face = new THREE.MeshBasicMaterial({ map: tex });
    const side = new THREE.MeshToonMaterial({ color: 0x3b2f9b, gradientMap: TT.toonGradient() });
    const banner = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.12), [side, side, side, side, face, face]);
    banner.position.y = ropeLow - 0.15 - bh / 2;
    banner.add(inkMesh(hullGeom(new THREE.BoxGeometry(bw, bh, 0.12), 0.05)));
    group.add(banner);
    const cg = checkGeom();
    const check = new THREE.Mesh(cg.g, TT.toon(0x3fbf6a, { emissive: 0x0f4020 }));
    check.add(inkMesh(cg.hull));
    check.position.y = topY + 0.9;
    check.scale.setScalar(1.3);
    check.visible = false;
    group.add(check);
    function setState(s) {
      if (s !== 'next' && s !== 'passed') s = 'idle';
      if (s === state) return;
      state = s;
      tex.userData.set(label, STY[s]);
      side.color.setHex(s === 'next' ? 0xf0433a : s === 'passed' ? 0x25924a : 0x3b2f9b);
      mat.color.setHex(s === 'next' ? P.buoyYellow : s === 'passed' ? 0x3fbf6a : idleCol);
      mat.emissive.setRGB(0, 0, 0);
      halos[0].visible = halos[1].visible = s === 'next';
      check.visible = s === 'passed';
    }
    group.userData = { index: n, halfWidth: hw };
    return { group, setState, get state() { return state; }, halfWidth: hw };
  }

  // ---------------------------------------------------------------------------
  // BOOST PAD : plaque flottante 4 m (X) × 6 m (Z) à chevrons lumineux qui défilent vers −Z.
  // ---------------------------------------------------------------------------
  const PAD_FS = [
    'uniform float uTime; varying vec2 vUv;',
    'void main(){',
    '  float x = abs(vUv.x - 0.5) * 2.0;',
    '  float s = vUv.y * 3.5 + x * 0.7;',
    '  float f = fract(s - uTime * 1.8);',
    '  float chev = smoothstep(0.0, 0.04, f) * (1.0 - smoothstep(0.55, 0.6, f));',
    '  float glow = 0.8 + 0.2 * sin(uTime * 8.0 - vUv.y * 12.0);',
    '  vec3 c1 = mix(vec3(1.0, 0.5, 0.08), vec3(1.0, 0.95, 0.35), clamp(f * 2.2, 0.0, 1.0));',
    '  vec3 col = mix(vec3(0.24, 0.15, 0.5), c1 * glow, chev);',
    '  float edge = max(smoothstep(0.88, 0.94, x), 1.0 - smoothstep(0.02, 0.05, min(vUv.y, 1.0 - vUv.y)));',
    '  col = mix(col, vec3(1.0, 0.82, 0.25), edge);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');
  const PADGLOW_FS = [
    'uniform float uTime; varying vec2 vUv;',
    'void main(){',
    '  vec2 q = abs(vUv - 0.5) * 2.0;',
    '  float d = max(q.x * 1.0, q.y);',
    '  float a = (1.0 - smoothstep(0.62, 1.0, d)) * smoothstep(0.45, 0.7, d) * (0.65 + 0.35 * sin(uTime * 6.0));',
    '  gl_FragColor = vec4(vec3(1.0, 0.7, 0.2) * a, 1.0);',
    '}',
  ].join('\n');
  let _pad = null;
  function padAssets() {
    if (_pad) return _pad;
    const parts = [], hulls = [];
    const slab = paint(place(new THREE.BoxGeometry(4.3, 0.3, 6.3), 0, 0.02, 0), 0x2b2060);
    parts.push(slab);
    hulls.push(hullGeom(slab, 0.05));
    for (const sx of [-1, 1]) {
      const fl = paint(place(new THREE.CylinderGeometry(0.32, 0.32, 6.4, 10), sx * 2.0, -0.12, 0, PI / 2, 0, 0), 0xff8a2a);
      parts.push(fl);
      hulls.push(hullGeom(fl, 0.04));
      for (const z of [-3.0, 3.0]) {
        const cone = paint(place(new THREE.ConeGeometry(0.22, 0.55, 8), sx * 2.0, 0.42, z), P.buoyYellow);
        parts.push(cone);
        hulls.push(hullGeom(cone, 0.03));
      }
    }
    const uTime = { value: 0 };
    _pad = {
      uTime,
      stat: merge(parts), hull: merge(hulls),
      topGeo: new THREE.PlaneGeometry(3.9, 5.9).rotateX(-PI / 2),
      topMat: new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: VS_UV, fragmentShader: PAD_FS, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
      glowGeo: new THREE.PlaneGeometry(6.4, 8.6).rotateX(-PI / 2),
      glowMat: new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: VS_UV, fragmentShader: PADGLOW_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    };
    return _pad;
  }
  function createBoostPad() {
    const A = padAssets();
    const group = new THREE.Group();
    group.name = 'boostPad';
    group.add(new THREE.Mesh(A.stat, vcMat()));
    group.add(inkMesh(A.hull));
    const top = new THREE.Mesh(A.topGeo, A.topMat);
    top.position.y = 0.175;
    group.add(top);
    const glow = new THREE.Mesh(A.glowGeo, A.glowMat);
    glow.position.y = 0.2;
    glow.renderOrder = 3;
    group.add(glow);
    function update(t) { A.uTime.value = t; }
    return { group, update, halfSize: { x: 2.15, z: 3.15 } };
  }


  // ---------------------------------------------------------------------------
  // TREMPLIN SOLIDE : rampe gonflable BD (pont jaune, bordures rouge/blanc, boudins rayés, flancs bleus,
  // lèvre rayée, fanions) — toutes les rampes d'un niveau en InstancedMesh (corps, contour, pad, halo).
  // Repère local : pied (bord d'attaque) à l'origine, montée vers −Z, lèvre en z = −L ; l'échelle Y de la
  // matrice d'instance règle la hauteur (shape.lip = hauteur de référence).
  // shape = { L, hw, lip, toe, c1, c2, padU0, padU1, padHW }
  // ---------------------------------------------------------------------------
  const VS_UV_INST = [
    'varying vec2 vUv;',
    'void main(){ vUv = uv; vec4 p = vec4(position, 1.0);',
    '#ifdef USE_INSTANCING',
    '  p = instanceMatrix * p;',
    '#endif',
    '  gl_Position = projectionMatrix * modelViewMatrix * p; }',
  ].join('\n');
  function rampProfile(S, u) {
    const t = Math.max(0, Math.min(1, u / S.L));
    return S.toe + (S.lip - S.toe) * (S.c1 * t + S.c2 * t * t);
  }
  // bande de pont entre x0 et x1, NU segments le long de u, couleur colorAt(i) par segment
  function deckStrip(S, x0, x1, u0, u1, nu, dy, colorAt) {
    const pos = [], col = [], c = new THREE.Color();
    for (let i = 0; i < nu; i++) {
      const ua = u0 + ((u1 - u0) * i) / nu, ub = u0 + ((u1 - u0) * (i + 1)) / nu;
      const ya = rampProfile(S, ua) + dy, yb = rampProfile(S, ub) + dy;
      c.setHex(colorAt(i, ua));
      pos.push(x0, ya, -ua, x1, ya, -ua, x1, yb, -ub, x0, ya, -ua, x1, yb, -ub, x0, yb, -ub);
      for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }
  // paroi verticale sous le bord du pont (x = xs) de yBot au pont ; normale vers sgn·X
  function sideWall(S, xs, sgn, nu, yBot, hex) {
    const pos = [];
    for (let i = 0; i < nu; i++) {
      const ua = (S.L * i) / nu, ub = (S.L * (i + 1)) / nu;
      const ya = rampProfile(S, ua), yb = rampProfile(S, ub);
      if (sgn > 0) pos.push(xs, yBot, -ua, xs, yBot, -ub, xs, yb, -ub, xs, yBot, -ua, xs, yb, -ub, xs, ya, -ua);
      else pos.push(xs, yBot, -ua, xs, yb, -ub, xs, yBot, -ub, xs, yBot, -ua, xs, ya, -ua, xs, yb, -ub);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return paint(g, hex);
  }
  // chevron plat (flèche « ^ » pointant vers −Z) posé sur le pont à l'abscisse u
  function deckChevron(S, u, w, depth, thick, hex) {
    const y = rampProfile(S, u) + 0.025;
    const sl = Math.atan2(rampProfile(S, u + 0.5) - rampProfile(S, u - 0.5), 1);
    const shape = new THREE.Shape();
    shape.moveTo(-w, 0); shape.lineTo(0, depth); shape.lineTo(w, 0);
    shape.lineTo(w, -thick); shape.lineTo(0, depth - thick * 1.4); shape.lineTo(-w, -thick); shape.closePath();
    const g = new THREE.ShapeGeometry(shape).rotateX(-PI / 2); // (x, y) → (x, −z)
    g.rotateX(sl);
    g.translate(0, y, -u);
    return paint(g, hex);
  }
  function rampAssets(S) {
    const parts = [], hulls = [];
    const L = S.L, hw = S.hw, NU = 28, yBot = -1.1;
    const kerbW = 0.9;
    // pont : bordures rouge/blanc, voies jaunes, centre orange
    parts.push(deckStrip(S, -hw, -hw + kerbW, 0, L, 14, 0, (i) => (i & 1 ? 0xffffff : 0xf0433a)));
    parts.push(deckStrip(S, hw - kerbW, hw, 0, L, 14, 0, (i) => (i & 1 ? 0xffffff : 0xf0433a)));
    parts.push(deckStrip(S, -hw + kerbW, -S.padHW, 0, L, NU, 0, () => P.buoyYellow));
    parts.push(deckStrip(S, S.padHW, hw - kerbW, 0, L, NU, 0, () => P.buoyYellow));
    parts.push(deckStrip(S, -S.padHW, S.padHW, 0, L, NU, 0, () => 0xff8a2a));
    // flèches peintes : au pied et avant la lèvre
    for (const u of [1.2, 2.4, L - 2.6, L - 1.4]) parts.push(deckChevron(S, u, 1.6, 0.9, 0.38, 0xffffff));
    for (const sx of [-1, 1]) for (const u of [3, 7, 11]) parts.push(deckChevron(S, u, 0.55, 0.4, 0.18, 0xf0433a).translate(sx * (hw - kerbW - 0.9), 0, 0));
    // flancs (bleu) + arrière (violet) + dessous
    parts.push(sideWall(S, hw, 1, NU, yBot, 0x2f6bd8));
    parts.push(sideWall(S, -hw, -1, NU, yBot, 0x2f6bd8));
    // arrière : face vers −Z (côté atterrissage)
    parts.push(paint(new THREE.PlaneGeometry(2 * hw, S.lip - yBot).rotateY(PI).translate(0, (S.lip + yBot) / 2, -L), 0x7b3fe0));
    // étoile jaune sur l'arrière (vue après le saut)
    const star = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU + PI / 2, rr = k & 1 ? 0.45 : 1.05;
      if (k) star.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else star.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    parts.push(paint(new THREE.ShapeGeometry(star).rotateY(PI).translate(0, (S.lip + yBot) / 2 + 0.25, -L - 0.03), P.buoyYellow));
    const body = merge(parts);
    // contour du corps : coque extrudée (pont + flancs + arrière)
    const shell = merge([
      deckStrip(S, -hw, hw, 0, L, NU, 0, () => 0),
      sideWall(S, hw, 1, NU, yBot, 0), sideWall(S, -hw, -1, NU, yBot, 0),
      paint(new THREE.PlaneGeometry(2 * hw, S.lip - yBot).rotateY(PI).translate(0, (S.lip + yBot) / 2, -L), 0),
    ]);
    hulls.push(hullGeom(shell, 0.07));
    // boudins gonflables rayés le long des bords
    const tubeR = 0.42, extra = [];
    for (const sx of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 10; i++) { const u = (L * i) / 10; pts.push(new THREE.Vector3(sx * (hw + 0.08), rampProfile(S, u) + 0.12, -u)); }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = paintBy(new THREE.TubeGeometry(curve, 32, tubeR, 10, false), (x, y, z, nx, ny, nz, out) =>
        out.setHex(Math.floor(-z / 1.75) & 1 ? 0xffffff : 0xf0433a));
      hulls.push(hullGeom(tube, 0.05));
      extra.push(tube);
      for (const u of [0, L]) {
        const cap = paint(place(new THREE.SphereGeometry(tubeR, 10, 8), sx * (hw + 0.08), rampProfile(S, u) + 0.12, -u), u ? 0xffffff : 0xf0433a);
        hulls.push(hullGeom(cap, 0.05));
        extra.push(cap);
      }
    }
    // lèvre : barre rayée affleurante
    const lip = paintBy(place(new THREE.CylinderGeometry(0.24, 0.24, 2 * hw, 16, 1), 0, S.lip - 0.22, -L + 0.22, 0, 0, PI / 2), (x, y, z, nx, ny, nz, out) =>
      out.setHex(Math.floor((x + hw) / 1.0) & 1 ? 0xffffff : 0x3b2f9b));
    hulls.push(hullGeom(lip, 0.04));
    // fanions aux coins de la lèvre
    const flags = [];
    for (const sx of [-1, 1]) {
      const pole = paint(place(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 6), sx * (hw + 0.08), S.lip + 1.3, -L + 0.3), 0xfff6ef);
      const tri = new THREE.BufferGeometry();
      tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.6, 0, -sx * 0.0, -0.3, 0.9], 3));
      tri.computeVertexNormals();
      const fl = paint(place(tri, sx * (hw + 0.08), S.lip + 2.15, -L + 0.3), sx > 0 ? 0x3fbf6a : P.buoyYellow);
      flags.push(pole, fl);
      hulls.push(hullGeom(pole, 0.03));
    }
    const all = merge([body].concat(extra, [lip], flags));
    // pad (chevrons animés) et halo : bandes qui épousent le profil
    function padStrip(hwp, u0, u1, dy) {
      const nu = 12, pos = [], uv = [];
      for (let i = 0; i <= nu; i++) {
        const u = u0 + ((u1 - u0) * i) / nu, y = rampProfile(S, u) + dy;
        pos.push(-hwp, y, -u, hwp, y, -u);
        uv.push(0, i / nu, 1, i / nu);
      }
      const idx = [];
      for (let i = 0; i < nu; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      return g;
    }
    const pa = padAssets();
    return {
      body: all,
      hull: merge(hulls),
      padGeo: padStrip(S.padHW - 0.15, S.padU0, S.padU1, 0.035),
      glowGeo: padStrip(S.padHW + 0.9, S.padU0 - 1.1, S.padU1 + 1.1, 0.07),
      padMat: new THREE.ShaderMaterial({ uniforms: { uTime: pa.uTime }, vertexShader: VS_UV_INST, fragmentShader: PAD_FS, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      glowMat: new THREE.ShaderMaterial({ uniforms: { uTime: pa.uTime }, vertexShader: VS_UV_INST, fragmentShader: PADGLOW_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
      uTime: pa.uTime,
    };
  }
  // count rampes, padCount pads ; setRamp(i, m) / setPad(j, m) : matrices d'instance ; commit() après mise à jour
  function createRampField(count, padCount, shape) {
    const A = rampAssets(shape);
    const group = new THREE.Group();
    group.name = 'ramps';
    const mk = (geo, mat, n, ro) => {
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
      im.count = n;
      im.frustumCulled = false;
      if (ro) im.renderOrder = ro;
      group.add(im);
      return im;
    };
    const body = mk(A.body, vcMat(THREE.DoubleSide), count);
    const hull = mk(A.hull, TT.outlineMaterial, count, -1);
    hull.userData.isOutline = true;
    const pad = mk(A.padGeo, A.padMat, padCount);
    const glow = mk(A.glowGeo, A.glowMat, padCount, 3);
    return {
      group,
      setRamp(i, m) { body.setMatrixAt(i, m); hull.setMatrixAt(i, m); },
      setPad(j, m) { pad.setMatrixAt(j, m); glow.setMatrixAt(j, m); },
      commit() {
        body.instanceMatrix.needsUpdate = true; hull.instanceMatrix.needsUpdate = true;
        pad.instanceMatrix.needsUpdate = true; glow.instanceMatrix.needsUpdate = true;
      },
      update(t) { A.uTime.value = t; },
    };
  }

  TT.Scenery = {
    createSky, createIsland, createBuoy, createBuoyField, createFinishArch,
    createVortex, createShark, createBonus, createStartPontoon, triangles,
    createBoat, createGate, createBoostPad, createRampField, BOAT_TYPES, SKY_THEMES: Object.keys(SKY_THEMES),
  };
})();
