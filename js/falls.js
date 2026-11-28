// TOUTATOUR — falls.js : la partie « 3D » des grandes chutes (niveau 6, Rivière des Dinosaures).
// Rideau d'eau balistique au rebord, écume bouillonnante au pied, embruns, brume qui monte, arc-en-ciel BD,
// rochers noirs mouillés. La surface de l'eau (paliers, rebord, bassin) est rendue par water.js.
// API : TT.Falls.build(scene, { falls: [F...], quality, seed }) → { group, update(dt, time, camera), dispose() }
//       TT.Falls.profile : constantes du profil (BRINK, DD…) + helpers (surfaceY, curtainU, crest).
// F = { x, z, dirX, dirZ, halfWidth, bow, drop, yTop, yBottom } (même descripteur que water.js).
// Rendu : ShaderMaterial non éclairés (couleurs = couleurs perçues, LinearEncoding), toon calculé dans le shader
// avec un soleil fixe (0.4, 0.8, 0.3) ; rochers en MeshToonMaterial (couleurs × 0.6) + coque d'encre.
// Toute l'animation est faite dans les shaders : update() ne fait qu'écrire quelques uniforms (zéro allocation).
// Draw calls : 6 par chute (rideau, écume+gouttes, brume, arc-en-ciel, rochers, encre des rochers).
(function () {
  'use strict';
  const TT = window.TT;

  // ---------------------------------------------------------------------------
  // Profil (doit coïncider avec water.js)
  // ---------------------------------------------------------------------------
  const P = {
    BRINK: 2.5,      // longueur (m) de la face du rebord : 0 < u < BRINK
    DD: 0.35,        // descente d'approche (m) sur les APPROACH m avant la crête
    APPROACH: 40,
    TURB: 45,        // turbulences du bassin jusqu'à u = TURB
    V0: 3.4,         // vitesse de lancement de l'eau au rebord (m/s)
    G: 9.81,
    LIP: 0.7,        // le rideau commence LIP m en amont de la crête (recouvre la jonction)
    LIFT: 0.04,      // hauteur du rideau au-dessus de la surface au départ
    SINK: 1.1,       // le rideau s'enfonce de SINK m sous yBottom
  };
  const sstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  // Hauteur de la surface (sans turbulences) en fonction de u (distance signée vers l'aval depuis la crête).
  P.surfaceY = (F, u) => {
    const yTop = F.yTop, drop = F.drop != null ? F.drop : F.yTop - F.yBottom;
    if (u <= 0) { const s = sstep(-P.APPROACH, 0, u); return yTop - P.DD * s * s; }
    if (u < P.BRINK) { const k = u / P.BRINK; return yTop - P.DD - (drop - P.DD) * k * k; }
    return yTop - drop;
  };
  // Distance horizontale parcourue par l'eau du rideau après une chute de `depth` m.
  P.curtainU = (depth, v0) => (v0 || P.V0) * Math.sqrt(2 * Math.max(0, depth) / P.G);
  // Point de la crête à l'abscisse latérale l (out = { x, z }).
  P.crest = (F, l, out) => {
    const hw = F.halfWidth, b = F.bow || 0, k = l / hw, s = b * (1 - k * k);
    out.x = F.x - F.dirZ * l - F.dirX * s;
    out.z = F.z + F.dirX * l - F.dirZ * s;
    return out;
  };

  // ---------------------------------------------------------------------------
  // GLSL commun
  // ---------------------------------------------------------------------------
  const SUN = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const f3 = (v) => `vec3(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;
  const col3 = (hex) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };
  const GLSL_NOISE = `
    float fhash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float fvn(vec2 p) {
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(fhash(i), fhash(i + vec2(1.0, 0.0)), f.x), mix(fhash(i + vec2(0.0, 1.0)), fhash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
  `;
  const SUN_GLSL = f3(SUN);
  // Masque « vu à travers l'eau d'amont » : si le rayon caméra → fragment traverse le plan d'eau supérieur en amont de
  // la crête, le fragment est sous l'eau de la rivière amont (rien à voir : water.js est semi-transparent de près).
  const GLSL_HIDE = `
    uniform vec4 uF0;   // x, z (point de référence de la chute), dirX, dirZ
    uniform vec4 uF1;   // niveau amont au rebord (yTop - DD), bow, halfWidth, -
    bool fallHidden(vec3 p) {
      float yT = uF1.x, cy = cameraPosition.y;
      if (cy <= yT + 0.02 || p.y >= yT) return false;
      float t = (cy - yT) / (cy - p.y);
      vec2 o = cameraPosition.xz + (p.xz - cameraPosition.xz) * t - uF0.xy;
      float l = dot(o, vec2(-uF0.w, uF0.z));
      float k = clamp(l / uF1.z, -1.0, 1.0);
      float u = dot(o, uF0.zw) + uF1.y * (1.0 - k * k);
      return u < -0.05 && abs(l) < uF1.z + 25.0;
    }
  `;
  const INK = col3(0x1c2f57);
  const FOAM_PAD = '1.16';

  // --- Rideau : stries qui tombent avec l'eau (coordonnée = temps de vol), 4 tons cel, encre aux bandes.
  const CURTAIN_VS = `
    attribute vec4 aA;   // l (m), tau (s, temps de vol), fraction de hauteur 0..1, langue 0..1
    attribute vec2 aE;   // distance à l'extrémité (m), graine
    varying vec4 vA; varying vec2 vE; varying vec3 vN; varying vec3 vW; varying float vD;
    void main() {
      vA = aA; vE = aE;
      vN = normalize(mat3(modelMatrix) * normal);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vW = wp.xyz;
      vD = distance(wp.xyz, cameraPosition);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
  const CURTAIN_FS = `
    uniform float uTime;
    varying vec4 vA; varying vec2 vE; varying vec3 vN; varying vec3 vW; varying float vD;
    ${GLSL_NOISE}
    ${GLSL_HIDE}
    void main() {
      if (fallHidden(vW)) discard;
      float l = vA.x, tau = vA.y, fr = vA.z, tg = vA.w, edge = vE.x, sd = vE.y;
      // extrémités déchiquetées (elles entrent dans la roche)
      float rag = 0.25 + 2.2 * fvn(vec2(l * 0.3 + sd, tau * 5.0 - uTime * 2.5)) + fr * 0.8;
      if (edge < rag) discard;
      float ph = tau * 3.0 - uTime * 3.3;
      float n = fvn(vec2(l * 1.1 + sd, ph)) * 0.55 + fvn(vec2(l * 2.9 + 7.0 + sd, ph * 1.5 + 3.0)) * 0.3
              + fvn(vec2(l * 6.5 + sd, ph * 2.4)) * 0.15;
      float nearEnd = 1.0 - smoothstep(0.0, 3.5, edge - rag);
      float w = n + fr * 0.95 + tg * 0.75 - 0.42 + nearEnd * 0.45;
      vec3 col = w < 0.26 ? ${col3(0x1a8fbf)} : (w < 0.5 ? ${col3(0x3cc3db)} : (w < 0.74 ? ${col3(0xa6eef2)} : ${col3(0xf5ffff)}));
      // reflet blanc juste après la crête (l'eau s'enroule sur le rebord)
      float hl = smoothstep(0.035, 0.05, tau) * (1.0 - smoothstep(0.085, 0.11, tau));
      col = mix(col, ${col3(0xe9fdff)}, hl * 0.85);
      vec3 N = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
      float ndl = dot(N, ${SUN_GLSL});
      col *= ndl > -0.2 ? 1.0 : 0.84;
      // encre : contour des bandes claires + trait de crête
      float fade = 1.0 - smoothstep(45.0, 140.0, vD);
      float fw = fwidth(w);
      float band = 1.0 - smoothstep(fw * 0.6, fw * 1.6, abs(w - 0.5));
      float ft = fwidth(tau);
      float brink = 1.0 - smoothstep(ft * 0.7, ft * 1.7, abs(tau));
      col = mix(col, ${INK}, max(band * 0.75 * fade, brink * 0.9));
      gl_FragColor = vec4(col, 1.0);
      #include <encodings_fragment>
    }
  `;

  // --- Écume (blobs) + gouttelettes : sphères « imposteurs » face caméra, toon 3 tons + contour encré.
  // Profondeur écrite par fragment (sphère vraie) : les blobs qui se chevauchent fusionnent en un seul amas et
  // l'anneau d'encre, repoussé derrière, ne reste visible qu'au contour extérieur de l'amas (trait BD).
  const FOAM_VS = `
    uniform float uTime;
    attribute vec4 aP;   // base x, y, z, rayon
    attribute vec4 aQ;   // écume : dirX, dirZ, trajet, phase | goutte : vx, vz, -, phase
    attribute vec4 aR;   // mode (0 écume, 1 goutte, 2 écume plate), fréquence, vy, durée de vol / vitesse de pulsation
    varying vec2 vUv; varying vec3 vW; varying vec4 vS;
    void main() {
      vec3 p = aP.xyz; float r = aP.w;
      float sq = 1.0;
      if (aR.x < 0.5 || aR.x > 1.5) {
        if (aR.x > 1.5) sq = 0.5;
        float life = fract(uTime * aR.y + aQ.w);
        p.xz += aQ.xy * (life * aQ.z);
        p.y += 0.18 * sin(uTime * 2.1 + aQ.w * 37.0);
        float env = smoothstep(0.0, 0.2, life) * (1.0 - smoothstep(0.55, 1.0, life));
        r *= env * (0.78 + 0.22 * sin(uTime * aR.w + aQ.w * 29.0));
      } else {
        float per = 1.0 / aR.y;
        float t = fract(uTime * aR.y + aQ.w) * per;
        if (t > aR.w) r = 0.0;
        p.xz += aQ.xy * t;
        p.y += aR.z * t - 4.905 * t * t;
        r *= 1.0 - smoothstep(0.75, 1.0, t / aR.w);
      }
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      vS = vec4(mv.z, r, projectionMatrix[2][2], projectionMatrix[3][2]);
      mv.xy += position.xy * vec2(1.0, sq) * (r * ${FOAM_PAD});
      vUv = position.xy * ${FOAM_PAD};
      vW = (mv.xyz - viewMatrix[3].xyz) * mat3(viewMatrix);
      gl_Position = projectionMatrix * mv;
    }
  `;
  const FOAM_FS = `
    varying vec2 vUv; varying vec3 vW; varying vec4 vS;
    ${GLSL_HIDE}
    void main() {
      float r2 = dot(vUv, vUv);
      float rr = sqrt(r2);
      float fw = fwidth(rr);
      float ringW = clamp(2.2 * fw, 0.04, ${(FOAM_PAD - 1).toFixed(3)});
      if (rr > 1.0 + ringW) discard;
      if (fallHidden(vW)) discard;
      vec3 col; float z;
      if (rr > 1.0) {
        col = ${INK};
        z = vS.x - vS.y * 0.6;
      } else {
        vec3 nV = vec3(vUv, sqrt(1.0 - r2));
        vec3 nW = (vec4(nV, 0.0) * viewMatrix).xyz;
        float ndl = dot(nW, ${SUN_GLSL});
        col = ndl > 0.2 ? ${col3(0xf7ffff)} : (ndl > -0.3 ? ${col3(0xc4e6f4)} : ${col3(0x8fbfe0)});
        z = vS.x + vS.y * nV.z;
      }
      #if defined(GL_EXT_frag_depth) || defined(gl_FragDepthEXT)
      float ndc = (vS.z * z + vS.w) / -z;
      gl_FragDepthEXT = ndc * 0.5 + 0.5;
      #endif
      gl_FragColor = vec4(col, 1.0);
      #include <encodings_fragment>
    }
  `;

  // --- Brume : grosses bouffées BD (bord net, 2 tons), montent du pied de chute au-dessus du rebord.
  const MIST_VS = `
    uniform float uTime;
    attribute vec4 aP;   // base x, y, z, rayon initial
    attribute vec4 aQ;   // dirX, dirZ, dérive, phase
    attribute vec4 aR;   // fréquence, montée (m), rayon final, opacité
    varying vec2 vUv; varying float vA; varying vec3 vW;
    void main() {
      float life = fract(uTime * aR.x + aQ.w);
      float rise = 1.0 - (1.0 - life) * (1.0 - life);
      vec3 p = aP.xyz;
      p.y += aR.y * rise;
      p.xz += aQ.xy * (aQ.z * life);
      p.x += 1.6 * sin(uTime * 0.31 + aQ.w * 21.0) * life;
      p.z += 1.6 * cos(uTime * 0.27 + aQ.w * 17.0) * life;
      float r = mix(aP.w, aR.z, sqrt(life));
      float a = aR.w * smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.5, 1.0, life));
      float d = distance((modelMatrix * vec4(p, 1.0)).xyz, cameraPosition);
      a *= smoothstep(r * 0.4 + 2.0, r * 0.4 + 16.0, d);
      a = min(0.85, a * (1.0 + 2.2 * smoothstep(60.0, 320.0, d)));   // plus dense de loin : repère visible de 300 m
      if (a < 0.01) r = 0.0;
      vA = a;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      mv.xy += position.xy * r;
      vUv = position.xy;
      vW = (mv.xyz - viewMatrix[3].xyz) * mat3(viewMatrix);
      gl_Position = projectionMatrix * mv;
    }
  `;
  const MIST_FS = `
    varying vec2 vUv; varying float vA; varying vec3 vW;
    ${GLSL_HIDE}
    void main() {
      float r2 = dot(vUv, vUv);
      if (r2 > 1.0) discard;
      if (fallHidden(vW)) discard;
      vec3 nV = vec3(vUv, sqrt(1.0 - r2));
      vec3 nW = (vec4(nV, 0.0) * viewMatrix).xyz;
      float ndl = dot(nW, ${SUN_GLSL});
      vec3 col = mix(${col3(0xcfe8f4)}, ${col3(0xffffff)}, smoothstep(-0.35, 0.45, ndl));
      float k = 1.0 - r2;
      float a = vA * k * sqrt(k);
      if (a < 0.004) discard;
      gl_FragColor = vec4(col, a);
      #include <encodings_fragment>
    }
  `;

  // --- Arc-en-ciel : arc à bandes nettes, pivote autour de la verticale pour faire face à la caméra.
  const BOW_VS = `
    attribute vec2 aB;   // bande 0..1 (intérieur → extérieur), angle 0..1
    varying vec2 vB; varying float vD; varying vec3 vW;
    void main() {
      vec3 c = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      vec3 to = cameraPosition - c; to.y = 0.0;
      float hl = length(to);
      vec3 f = hl > 0.001 ? to / hl : vec3(0.0, 0.0, 1.0);
      vec3 rt = vec3(f.z, 0.0, -f.x);
      vec3 wp = c + rt * position.x + vec3(0.0, position.y, 0.0);
      vB = aB; vD = hl; vW = wp;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }
  `;
  const BOW_FS = `
    uniform float uAlpha;
    varying vec2 vB; varying float vD; varying vec3 vW;
    ${GLSL_HIDE}
    void main() {
      if (fallHidden(vW)) discard;
      float b = vB.x * 6.0;
      vec3 col = b < 1.0 ? ${col3(0x8a4dff)} : b < 2.0 ? ${col3(0x2f7bff)} : b < 3.0 ? ${col3(0x38d66b)}
               : b < 4.0 ? ${col3(0xffe83a)} : b < 5.0 ? ${col3(0xff9a2e)} : ${col3(0xff3b3b)};
      float t = vB.y;
      float a = uAlpha * smoothstep(0.0, 0.2, t) * (1.0 - smoothstep(0.8, 1.0, t));
      a *= smoothstep(16.0, 42.0, vD) * (1.0 - smoothstep(650.0, 1100.0, vD));
      // liserés plus clairs entre bandes (effet « dessiné »)
      float fb = fract(b); float fw = fwidth(b);
      a *= 1.0 - 0.35 * (1.0 - smoothstep(0.0, fw * 1.5, min(fb, 1.0 - fb)));
      if (a < 0.004) discard;
      gl_FragColor = vec4(col, a);
      #include <encodings_fragment>
    }
  `;

  // --- Encre des rochers : coque inversée poussée le long de la normale.
  const INK_VS = `
    uniform float uThick;
    void main() {
      vec3 p = position + normal * uThick;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `;
  const INK_FS = `void main() { gl_FragColor = vec4(${INK}, 1.0); }`;

  // ---------------------------------------------------------------------------
  // Construction
  // ---------------------------------------------------------------------------
  const QUAD_POS = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  const QUAD_IDX = [0, 1, 2, 0, 2, 3];

  function normFall(src) {
    const F = Object.assign({}, src);
    let dX = F.dirX || 0, dZ = F.dirZ || 0;
    const dl = Math.hypot(dX, dZ);
    if (dl < 1e-6) { dX = 0; dZ = -1; } else { dX /= dl; dZ /= dl; }
    F.dirX = dX; F.dirZ = dZ;
    F.halfWidth = F.halfWidth || (F.width ? F.width / 2 : 60);
    F.bow = F.bow || 0;
    F.yTop = F.yTop != null ? F.yTop : 0;
    if (F.drop == null) F.drop = F.yBottom != null ? F.yTop - F.yBottom : 8;
    F.yBottom = F.yTop - F.drop;
    F.px = -F.dirZ; F.pz = F.dirX;
    return F;
  }

  function build(scene, opts) {
    opts = opts || {};
    const hi = opts.quality !== 'low';
    const rnd = TT.rng((opts.seed == null ? 1 : opts.seed) * 9973 + 17);
    const R = (a, b) => a + (b - a) * rnd();
    const group = new THREE.Group();
    group.name = 'falls';
    group.userData.noUnderwater = true;
    const geoms = [], mats = [];
    // Forme d'objet propre ({ ttFalls, value } et non { value }) : le champ `value` reste en représentation double
    // et l'écriture du temps chaque frame se fait en place (sinon V8 alloue un HeapNumber par écriture).
    const U = { uTime: { ttFalls: 1, value: 0.5 } };
    const reg = (m) => { m.userData.noUnderwater = true; mats.push(m); return m; };
    const mark = (o) => { o.userData.noUnderwater = true; return o; };

    const uAlpha = { value: 0.42 };
    // Matériaux propres à chaque chute (uniforms uF0/uF1 du masque amont) ; même programme GPU pour toutes.
    function fallMats(F) {
      const u = { uTime: U.uTime, uF0: { value: new THREE.Vector4(F.x, F.z, F.dirX, F.dirZ) }, uF1: { value: new THREE.Vector4(F.yTop - P.DD, F.bow, F.halfWidth, 0) } };
      const sh = (vs, fs, extra) => {
        const m = new THREE.ShaderMaterial(Object.assign({ uniforms: Object.assign({}, u), vertexShader: vs, fragmentShader: fs }, extra || {}));
        m.extensions.derivatives = true;
        return reg(m);
      };
      return {
        curtain: sh(CURTAIN_VS, CURTAIN_FS, { side: THREE.DoubleSide }),
        foam: sh(FOAM_VS, FOAM_FS, { extensions: { derivatives: true, fragDepth: true } }),
        mist: sh(MIST_VS, MIST_FS, { transparent: true, depthWrite: false }),
        bow: (() => { const m = sh(BOW_VS, BOW_FS, { transparent: true, depthWrite: false }); m.uniforms.uAlpha = uAlpha; return m; })(),
      };
    }
    const rockMat = reg(new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: TT.toonGradient() }));
    const inkMat = reg(new THREE.ShaderMaterial({ uniforms: { uThick: { value: 0.07 } }, vertexShader: INK_VS, fragmentShader: INK_FS, side: THREE.BackSide }));

    const falls = (opts.falls || []).map(normFall);
    const items = [];
    const crestP = { x: 0, z: 0 };
    const box = new THREE.Box3(), tmpV = new THREE.Vector3();

    function instGeo(n) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(QUAD_POS, 3));
      g.setIndex(QUAD_IDX);
      const mk = (name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); g.setAttribute(name, a); return a.array; };
      g.instanceCount = n;
      geoms.push(g);
      return { g, aP: mk('aP'), aQ: mk('aQ'), aR: mk('aR') };
    }
    function setSphere(g, b, pad) {
      b.expandByScalar(pad);
      g.boundingSphere = new THREE.Sphere();
      b.getBoundingSphere(g.boundingSphere);
      g.boundingBox = b.clone();
    }

    falls.forEach((F, fi) => {
      const fg = new THREE.Group();
      fg.name = 'fall' + fi;
      mark(fg);
      group.add(fg);
      const hw = F.halfWidth, drop = F.drop, dx = F.dirX, dz = F.dirZ, px = F.px, pz = F.pz;
      const y0 = F.yTop - P.DD + P.LIFT;       // départ du rideau
      const dTot = y0 - (F.yBottom - P.SINK);  // hauteur totale du rideau
      const uImp = P.curtainU(y0 - F.yBottom); // point d'impact (u) sans langue
      const seedOff = R(0, 100);
      const M = fallMats(F);

      // ---------------- langues (le rideau bombe localement vers l'aval)
      const tongues = [];
      const nT = Math.max(3, Math.round((2 * hw) / 11));
      for (let i = 0; i < nT; i++) tongues.push([R(-hw + 6, hw - 6), R(1.2, 4.0), R(0.12, 0.42)]);
      const tongue = (l) => { let s = 0; for (const t of tongues) { const k = (l - t[0]) / t[1]; s += t[2] * Math.exp(-k * k); } return Math.min(0.6, s); };

      // ---------------- rideau
      {
        const seg = hi ? 0.9 : 2.2;
        const NL = Math.max(8, Math.ceil((2 * hw) / seg));
        const NR = hi ? 22 : 12;
        const rows = [];
        rows.push({ u: -P.LIP, lip: true }, { u: -P.LIP * 0.45, lip: true });
        for (let k = 0; k <= NR; k++) rows.push({ s: Math.pow(k / NR, 1.6) });
        const nRow = rows.length, nCol = NL + 1, nv = nRow * nCol;
        const pos = new Float32Array(nv * 3), aA = new Float32Array(nv * 4), aE = new Float32Array(nv * 2);
        let v = 0;
        for (let c = 0; c < nCol; c++) {
          const l = -hw + (2 * hw * c) / NL;
          P.crest(F, l, crestP);
          const tg = tongue(l), v0 = P.V0 * (1 + tg);
          for (let r = 0; r < nRow; r++, v++) {
            const row = rows[r];
            let u, y, tau, fr;
            if (row.lip) { u = row.u; y = P.surfaceY(F, u) + P.LIFT; tau = (row.u / P.LIP) * 0.12; fr = 0; }
            else {
              const dd = row.s * dTot;
              tau = Math.sqrt((2 * dd) / P.G);
              u = v0 * tau; y = y0 - dd; fr = row.s;
              // garde-fou : toujours devant / au-dessus de la face du rebord
              const ys = P.surfaceY(F, u) + 0.05;
              if (y < ys && u < P.BRINK) y = ys;
            }
            pos[v * 3] = crestP.x + dx * u; pos[v * 3 + 1] = y; pos[v * 3 + 2] = crestP.z + dz * u;
            aA[v * 4] = l; aA[v * 4 + 1] = tau; aA[v * 4 + 2] = fr; aA[v * 4 + 3] = tg / 0.6;
            aE[v * 2] = hw - Math.abs(l); aE[v * 2 + 1] = seedOff;
          }
        }
        const idx = [];
        for (let c = 0; c < NL; c++) for (let r = 0; r < nRow - 1; r++) {
          const a = c * nRow + r, b = a + 1, cc = a + nRow, d = cc + 1;
          idx.push(a, cc, b, b, cc, d);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aA', new THREE.BufferAttribute(aA, 4));
        g.setAttribute('aE', new THREE.BufferAttribute(aE, 2));
        g.setIndex(idx);
        g.computeVertexNormals();
        g.computeBoundingSphere();
        geoms.push(g);
        const m = mark(new THREE.Mesh(g, M.curtain));
        m.name = 'fallCurtain';
        fg.add(m);
      }

      // ---------------- écume du pied + gouttelettes
      {
        const nFoam = Math.round(((2 * hw) / (hi ? 0.32 : 0.6)));
        const nFar = Math.round(((2 * hw) / (hi ? 3.2 : 6.0)));
        const nDrop = Math.round(((2 * hw) / (hi ? 0.55 : 1.1)));
        const n = nFoam + nFar + nDrop;
        const I = instGeo(n);
        box.makeEmpty();
        let i = 0;
        const put = (x, y, z, r, q0, q1, q2, q3, r0, r1, r2, r3) => {
          const o = i * 4;
          I.aP[o] = x; I.aP[o + 1] = y; I.aP[o + 2] = z; I.aP[o + 3] = r;
          I.aQ[o] = q0; I.aQ[o + 1] = q1; I.aQ[o + 2] = q2; I.aQ[o + 3] = q3;
          I.aR[o] = r0; I.aR[o + 1] = r1; I.aR[o + 2] = r2; I.aR[o + 3] = r3;
          i++;
        };
        for (let k = 0; k < nFoam; k++) {
          const l = R(-hw + 2.5, hw - 2.5);
          P.crest(F, l, crestP);
          const ui = P.curtainU(y0 - F.yBottom, P.V0 * (1 + tongue(l)));
          const u = ui + R(-1.0, 1.6), tr = R(2.5, 5.5);
          const bigger = 1 + 0.5 * Math.min(1, drop / 10);
          const rad = R(0.7, 1.9) * bigger;
          const x = crestP.x + dx * u, z = crestP.z + dz * u, y = F.yBottom + R(0.05, 0.45);
          const ldr = R(-0.25, 0.25);
          put(x, y, z, rad, dx + px * ldr, dz + pz * ldr, tr, rnd(), 0, 1 / R(2.6, 4.8), 0, R(2.0, 4.5));
          box.expandByPoint(tmpV.set(x, y, z)); box.expandByPoint(tmpV.set(x + dx * tr, y, z + dz * tr));
        }
        for (let k = 0; k < nFar; k++) { // écume éparse qui part vers l'aval
          const l = R(-hw * 0.92, hw * 0.92);
          P.crest(F, l, crestP);
          const u = uImp + R(4, 10), tr = R(10, 22);
          const rf = R(0.35, 0.8);
          const x = crestP.x + dx * u, z = crestP.z + dz * u, y = F.yBottom - 0.2 * rf;
          const ldr = R(-0.35, 0.35);
          put(x, y, z, rf, dx + px * ldr, dz + pz * ldr, tr, rnd(), 2, 1 / R(5, 9), 0, R(1.5, 3.0));
          box.expandByPoint(tmpV.set(x, y, z)); box.expandByPoint(tmpV.set(x + dx * tr, y, z + dz * tr));
        }
        let vyMax = 0;
        for (let k = 0; k < nDrop; k++) { // gouttes projetées
          const l = R(-hw + 3, hw - 3);
          P.crest(F, l, crestP);
          const u = uImp + R(-0.5, 2.5);
          const vy = R(3.5, 8.5) * (0.8 + 0.25 * Math.min(1.2, drop / 8)), T = (2 * vy) / P.G + 0.15;
          const vf = R(-1.5, 5.5), vl = R(-2.2, 2.2);
          const x = crestP.x + dx * u, z = crestP.z + dz * u, y = F.yBottom + 0.3;
          put(x, y, z, R(0.08, 0.24), dx * vf + px * vl, dz * vf + pz * vl, 0, rnd(), 1, 1 / (T + R(0.1, 1.6)), vy, T);
          vyMax = Math.max(vyMax, vy);
          box.expandByPoint(tmpV.set(x, y, z));
        }
        box.max.y += (vyMax * vyMax) / (2 * P.G) + 1;
        setSphere(I.g, box, 8);
        const m = mark(new THREE.Mesh(I.g, M.foam));
        m.name = 'fallFoam';
        fg.add(m);
      }

      // ---------------- brume
      {
        const n = Math.round(((2 * hw) / (hi ? 1.25 : 2.6)));
        const I = instGeo(n);
        box.makeEmpty();
        let rMax = 0, i = 0;
        for (let k = 0; k < n; k++) {
          const plume = rnd() < 0.3; // quelques bouffées qui montent très haut : repère lointain
          const l = R(-hw * 0.93, hw * 0.93);
          P.crest(F, l, crestP);
          const u = uImp + (plume ? R(5, 20) : R(-0.5, 7));
          const x = crestP.x + dx * u, z = crestP.z + dz * u, y = F.yBottom + 0.6;
          const rise = plume ? drop + R(16, 30) : drop + R(3, 11);
          const r0 = R(2.2, 4.2), r1 = plume ? R(11, 18) : R(6.5, 12);
          const drift = R(4, 14), ldr = R(-0.3, 0.3);
          const o = i * 4;
          I.aP[o] = x; I.aP[o + 1] = y; I.aP[o + 2] = z; I.aP[o + 3] = r0;
          I.aQ[o] = dx + px * ldr; I.aQ[o + 1] = dz + pz * ldr; I.aQ[o + 2] = drift; I.aQ[o + 3] = rnd();
          I.aR[o] = 1 / R(plume ? 11 : 7, plume ? 16 : 12); I.aR[o + 1] = rise; I.aR[o + 2] = r1; I.aR[o + 3] = (plume ? R(0.22, 0.32) : R(0.2, 0.32)) * (hi ? 1 : 1.35);
          i++;
          rMax = Math.max(rMax, r1);
          box.expandByPoint(tmpV.set(x, y, z));
          box.expandByPoint(tmpV.set(x + dx * drift, y + rise, z + dz * drift));
        }
        setSphere(I.g, box, rMax + 3);
        const m = mark(new THREE.Mesh(I.g, M.mist));
        m.name = 'fallMist';
        m.renderOrder = 12;
        fg.add(m);
      }

      // ---------------- arc-en-ciel
      {
        const Rad = Math.min(26, Math.max(14, hw * 0.33)), bw = Rad * 0.17;
        const NA = hi ? 56 : 28, th0 = 0.1 * Math.PI, th1 = 0.9 * Math.PI;
        const pos = [], aB = [], idx = [];
        for (let k = 0; k <= NA; k++) {
          const t = k / NA, th = th0 + (th1 - th0) * t, c = Math.cos(th), s = Math.sin(th);
          for (let j = 0; j <= 1; j++) {
            const rr = Rad - bw + bw * j;
            pos.push(c * rr, s * rr, 0); aB.push(j, t);
          }
          if (k) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('aB', new THREE.Float32BufferAttribute(aB, 2));
        g.setIndex(idx);
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Rad + 0.5);
        geoms.push(g);
        const m = mark(new THREE.Mesh(g, M.bow));
        P.crest(F, 0, crestP);
        const ub = uImp + 7;
        m.position.set(crestP.x + dx * ub, F.yBottom - Rad * 0.22, crestP.z + dz * ub);
        m.name = 'fallRainbow';
        m.renderOrder = 13;
        fg.add(m);
      }

      // ---------------- rochers noirs mouillés (cuits dans un seul maillage + encre) ; opts.rocks === false : aucun
      if (opts.rocks !== false) {
        const rocks = [];
        const side = (sg, a, b) => sg * R(a, b) * hw;
        const nC = hi ? 2 : 1, nFoot = hi ? 3 : 2;
        for (const sg of [-1, 1]) {
          for (let k = 0; k < nC; k++) rocks.push({ l: side(sg, 0.6, 0.9), u: R(-1.6, 0.2), y: F.yTop - P.DD - R(0.4, 0.8), s: R(1.2, 2.2), h: R(0.9, 1.5) });
          for (let k = 0; k < nFoot; k++) rocks.push({ l: side(sg, 0.5, 0.94), u: uImp + R(2.5, 11), y: F.yBottom - R(0.4, 0.9), s: R(1.4, 3.0), h: R(1.0, 2.2) });
          rocks.push({ l: sg * (hw - R(2, 5)), u: uImp + R(-1, 3), y: F.yBottom - 0.8, s: R(3.2, 4.5), h: R(2.5, 4) });
        }
        const pos = [], colr = [], idx = [];
        const base = new THREE.SphereGeometry(1, hi ? 10 : 7, hi ? 7 : 5);
        const bp = base.attributes.position, bi = base.index.array;
        const cWet = new THREE.Color(0x3d4a5e).multiplyScalar(0.6), cDark = new THREE.Color(0x232733).multiplyScalar(0.6);
        const g = new THREE.BufferGeometry();
        let vOff = 0;
        for (const rk of rocks) {
          P.crest(F, rk.l, crestP);
          const cx = crestP.x + dx * rk.u, cz = crestP.z + dz * rk.u;
          const rot = R(0, Math.PI * 2), cr = Math.cos(rot), sr = Math.sin(rot);
          const sx = rk.s * R(0.8, 1.2), sz = rk.s * R(0.7, 1.1), sy = rk.h, sd = R(0, 50);
          for (let k = 0; k < bp.count; k++) {
            let x = bp.getX(k), y = bp.getY(k), z = bp.getZ(k);
            const n = 0.78 + 0.32 * (Math.sin(x * 3.1 + sd) * Math.sin(y * 2.7 + sd * 1.3) * Math.sin(z * 3.4 + sd * 0.7) + 0.5 * Math.sin((x + z) * 5.3 + sd));
            if (y < -0.2) y = -0.2 + (y + 0.2) * 0.4; // base aplatie
            x *= n * sx; y *= n * sy; z *= n * sz;
            pos.push(cx + x * cr - z * sr, rk.y + y, cz + x * sr + z * cr);
          }
          for (let k = 0; k < bi.length; k++) idx.push(bi[k] + vOff);
          vOff += bp.count;
        }
        base.dispose();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        const nA = g.attributes.normal;
        for (let k = 0; k < nA.count; k++) { const c = nA.getY(k) > 0.55 ? cWet : cDark; colr.push(c.r, c.g, c.b); }
        g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
        g.computeBoundingSphere();
        geoms.push(g);
        const m = mark(new THREE.Mesh(g, rockMat));
        m.name = 'fallRocks';
        const ink = mark(new THREE.Mesh(g, inkMat));
        ink.name = 'fallRocksInk';
        fg.add(m, ink);
      }

      P.crest(F, 0, crestP);
      items.push({ g: fg, x: crestP.x + dx * 10, z: crestP.z + dz * 10 });
    });

    scene.add(group);
    const FAR2 = 2600 * 2600;

    return {
      group,
      falls,
      update(dt, time, camera) {
        U.uTime.value = time % 1000;
        if (camera) {
          const cp = camera.position;
          for (let i = 0; i < items.length; i++) {
            const it = items[i], ddx = cp.x - it.x, ddz = cp.z - it.z;
            it.g.visible = ddx * ddx + ddz * ddz < FAR2;
          }
        }
      },
      dispose() {
        if (group.parent) group.parent.remove(group);
        for (const g of geoms) g.dispose();
        for (const m of mats) m.dispose();
        geoms.length = mats.length = 0;
      },
    };
  }

  TT.Falls = { build, profile: P };
})();
