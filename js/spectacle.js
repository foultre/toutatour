// TOUTATOUR — spectacle du niveau 1 « Lagon Turquoise » : méga feu d'artifice pendant le compte à rebours, puis
// bombardement (obus qui éclatent en l'air, geysers) et 5 à 7 baleines qui tombent du ciel pendant les ~50 premières
// secondes de course. Chaque chute de baleine émet une vraie onde (TT.Water.addImpactWave) : la même surface pour la
// physique (sample / heightAt) et pour le rendu. Les baleines ne sont pas blessées : elles remontent, soufflent, plongent.
// API : TT.Spectacle.init(scene, renderer) · start(levelId, ctx) · stop() · update(dt, time, state, raceTime) · stats()
//       extras : dropWhale(opts) (débogage), active, enabled
// URL : ?show=0 désactive ; ?show=now déclenche à chaque course, quel que soit le niveau (exploration comprise).
// Événement émis : 'spectacle' { shake?, toast?, kind?, dip? } (main.js : secousse caméra, bulle, caméra sous l'eau).
// Physique : g = 9,81 ; chute libre sans traînée (40–80 m → 28–40 m/s) ; son à 343 m/s (boum décalé selon la distance).
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const G = 9.81;
  const SOUND = 343;
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const rr = (a, b) => a + (b - a) * Math.random();
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  const QS = /[?&]show=([^&#]*)/.exec(location.search);
  const MODE = QS ? decodeURIComponent(QS[1]) : '';
  const OFF = MODE === '0' || MODE === 'off';
  const NOW = MODE === 'now';
  const MANUAL = MODE === 'manual'; // tests : actif, mais rien d'automatique (dropWhale, etc.)
  const LOW = !!(TT.isTouch && TT.isTouch());

  // ---------------------------------------------------------------- budgets (mobile : réduits)
  const MAX_SPARK = LOW ? 2600 : 7000; // étincelles (× 3 sommets avec la traînée, 1 draw call)
  const MAX_DROP = LOW ? 1200 : 3000; // gouttes et embruns (1 draw call)
  const MAX_PUFF = LOW ? 36 : 72; // fumées des obus (toon instancié + contour)
  const MAX_ROCKET = 48; // fusées et obus en vol
  const MAX_COL = 6; // colonnes d'eau (jet de Worthington, geysers, souffles)
  const MAX_CROWN = 6; // couronnes d'éclaboussures
  const MAX_WHALE = 4;
  const MAX_FLASH = 8;
  const MAX_SND = 64;
  const PK = LOW ? 0.45 : 1; // densité des bouquets

  // ---------------------------------------------------------------- déroulé (s)
  const CD = 3.0; // durée du compte à rebours (ui.js : 3, 2, 1, PARTEZ !)
  const BOMB_START = 1.0; // obus : de GO + 1 s …
  const BOMB_END = 48; // … à GO + 48 s ; plus aucun impact après ~50 s
  const WHALE_FIRST = 5; // première baleine (impact) à GO + 5 s
  const WHALE_LAST = 45;
  // Vague d'une baleine : A0 ≈ 3,2–3,6 m (crête-à-creux ~7 m, k·A ≤ 0,4), L ≈ 50–60 m (c ≈ 8,8–9,7 m/s, c_g = c/2)
  const WHALE_WAVE = { ampMin: 3.2, ampMax: 3.6, Lmin: 50, Lmax: 60, decayMin: 28, decayMax: 36, life: 95 };
  const SHELL_WAVE = { amp: 0.8, L: 26, decay: 7, life: 30 };

  // couleurs vives (style BD)
  const FW_COLS = [
    [1.0, 0.12, 0.22], [1.0, 0.8, 0.05], [0.1, 0.9, 0.35], [0.15, 0.45, 1.0], [0.9, 0.15, 1.0],
    [1.0, 0.45, 0.0], [0.0, 0.85, 0.9], [1.0, 0.3, 0.6], [0.55, 0.25, 1.0], [1.0, 0.95, 0.2],
  ];
  const GOLD = [1.0, 0.68, 0.12];
  const WHITE = [1, 1, 1];

  // ---------------------------------------------------------------- état
  let scene = null;
  let renderer = null;
  let root = null;
  let built = false;
  let active = false;
  let levelId = 0;
  let ctx = null; // { racers, player, camera }
  let showT = 0; // horloge du spectacle (s depuis le début du compte à rebours)
  let goT = -1; // showT au « PARTEZ »
  let lastTime = 0; // temps du jeu (même base que TT.Water.time)
  let frame = 0;
  let ambBase = null; // couleur / intensité de la lumière ambiante d'origine
  const camPos = new THREE.Vector3();
  const camRight = new THREE.Vector3(1, 0, 0);
  const _v = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const _ax = new THREE.Vector3();
  const _bx = new THREE.Vector3();
  const _c = new THREE.Color();
  const wsOut = { height: 0, envelope: 0, vy: 0 };

  const stat = {
    rockets: 0, bursts: 0, shellsAir: 0, shellsWater: 0, whales: 0, impacts: 0, maxSparks: 0, maxDrops: 0,
    maxWaveAmpNearPlayer: 0, maxWaveHNearPlayer: 0, airMax: [], airHMax: [], dunks: 0, ms: 0, msMax: 0,
  };

  // ---------------------------------------------------------------- utilitaires monde
  function waterH(x, z) {
    const W = TT.Water;
    if (W && W.heightAt) {
      const h = W.heightAt(x, z);
      if (h > -50 && h < 50) return h;
    }
    return 0;
  }
  function course() {
    const C = TT.Course;
    if (!C || !(C.finishS > 100) || !C.pointAt || (C.isFreeRoam && C.isFreeRoam())) return null;
    return C;
  }
  function player() {
    return ctx && ctx.player ? ctx.player : null;
  }
  function racers() {
    return (ctx && ctx.racers) || [];
  }
  function camDist(x, y, z) {
    const dx = x - camPos.x, dy = y - camPos.y, dz = z - camPos.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  function emit(d) {
    if (TT.emit) TT.emit('spectacle', d);
  }

  // ---------------------------------------------------------------- sons (file d'attente : vitesse du son)
  const snd = [];
  for (let i = 0; i < MAX_SND; i++) snd.push({ on: false, t: 0, name: '', k: 0, pan: 0 });
  let boomBudget = 0; // anti-cacophonie : quelques boums par fenêtre de 80 ms
  // Son émis en (x, y, z) maintenant : entendu après d / 343 s, volume 1 / (1 + (d/ref)²)
  function soundAt(name, x, y, z, k, ref, extraDelay) {
    const d = camDist(x, y, z);
    const att = k / (1 + (d / ref) * (d / ref));
    if (att < 0.02) return;
    _v.set(x - camPos.x, 0, z - camPos.z);
    const l = _v.length() || 1;
    const pan = clamp((_v.x * camRight.x + _v.z * camRight.z) / l, -1, 1) * 0.7;
    queueSound(name, showT + d / SOUND + (extraDelay || 0), att, pan);
  }
  function queueSound(name, t, k, pan) {
    for (let i = 0; i < MAX_SND; i++) {
      const s = snd[i];
      if (s.on) continue;
      s.on = true;
      s.t = t;
      s.name = name;
      s.k = k;
      s.pan = pan || 0;
      return;
    }
  }
  function pumpSounds(dt) {
    boomBudget = Math.max(0, boomBudget - dt * 40);
    const A = TT.Audio;
    for (let i = 0; i < MAX_SND; i++) {
      const s = snd[i];
      if (!s.on || s.t > showT) continue;
      s.on = false;
      if (!A || !A.sfx) continue;
      const boom = s.name === 'fwBoom' || s.name === 'fwBoomFar';
      if (boom) {
        if (boomBudget > 3) continue;
        boomBudget += 1;
      }
      try {
        A.sfx(s.name, s.k, s.pan);
      } catch (e) { /* son facultatif */ }
    }
  }

  // ---------------------------------------------------------------- étincelles (feux, obus) : Points additifs
  const K_STAR = 0, K_EMBER = 1, K_WILLOW = 2, K_CRACKLE = 3, K_BOMBLET = 4, K_POP = 6, K_HEAD = 7, K_STROBE = 8;
  const SP = {
    n: 0,
    px: new Float32Array(MAX_SPARK), py: new Float32Array(MAX_SPARK), pz: new Float32Array(MAX_SPARK),
    vx: new Float32Array(MAX_SPARK), vy: new Float32Array(MAX_SPARK), vz: new Float32Array(MAX_SPARK),
    age: new Float32Array(MAX_SPARK), life: new Float32Array(MAX_SPARK), size: new Float32Array(MAX_SPARK),
    r: new Float32Array(MAX_SPARK), g: new Float32Array(MAX_SPARK), b: new Float32Array(MAX_SPARK),
    a: new Float32Array(MAX_SPARK), drag: new Float32Array(MAX_SPARK), grav: new Float32Array(MAX_SPARK),
    ev: new Float32Array(MAX_SPARK), kind: new Uint8Array(MAX_SPARK),
  };
  let sparkPts = null;
  function spark(kind, x, y, z, vx, vy, vz, life, size, r, g, b, a, drag, grav) {
    if (SP.n >= MAX_SPARK) return -1;
    const i = SP.n++;
    SP.px[i] = x; SP.py[i] = y; SP.pz[i] = z;
    SP.vx[i] = vx; SP.vy[i] = vy; SP.vz[i] = vz;
    SP.age[i] = 0; SP.life[i] = life; SP.size[i] = size;
    SP.r[i] = r; SP.g[i] = g; SP.b[i] = b; SP.a[i] = a;
    SP.drag[i] = drag; SP.grav[i] = grav; SP.kind[i] = kind; SP.ev[i] = 0;
    return i;
  }
  function killSpark(i) {
    const j = --SP.n;
    if (i === j) return;
    SP.px[i] = SP.px[j]; SP.py[i] = SP.py[j]; SP.pz[i] = SP.pz[j];
    SP.vx[i] = SP.vx[j]; SP.vy[i] = SP.vy[j]; SP.vz[i] = SP.vz[j];
    SP.age[i] = SP.age[j]; SP.life[i] = SP.life[j]; SP.size[i] = SP.size[j];
    SP.r[i] = SP.r[j]; SP.g[i] = SP.g[j]; SP.b[i] = SP.b[j]; SP.a[i] = SP.a[j];
    SP.drag[i] = SP.drag[j]; SP.grav[i] = SP.grav[j]; SP.kind[i] = SP.kind[j]; SP.ev[i] = SP.ev[j];
  }

  // Étoiles en mélange normal (lisibles sur un ciel de jour) : pastille saturée, cœur blanc, bord plus sombre (BD),
  // + 2 échantillons de traînée (p − v·Δ) par étoile. Les lueurs (ciel qui s'illumine) sont additives, à part.
  const TRAIL = 4;
  const SPARK_VS = `
attribute vec2 aSz;   // taille (m), drapeaux : 1 = cœur blanc, 2 = bord sombre
attribute vec4 aCol;  // rgb, alpha
uniform float uScale; // px par m à 1 m
varying vec4 vCol;
varying vec2 vMisc;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float ps = aSz.x * uScale / max(-mv.z, 0.5);
  vCol = aCol;
  vMisc = vec2(mod(aSz.y, 2.0), step(1.5, aSz.y));
  if (ps < 2.5) { vCol.a *= ps * 0.4; ps = 2.5; } // minuscule : 2,5 px plus pâle (pas de scintillement)
  gl_PointSize = min(ps, 256.0);
  gl_Position = projectionMatrix * mv;
  if (aCol.a <= 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
  const SPARK_FS = `
varying vec4 vCol;
varying vec2 vMisc;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = dot(q, q);
  if (r > 1.0) discard;
  vec3 c = vCol.rgb;
  c = mix(c, vec3(1.0), (1.0 - smoothstep(0.04, 0.22, r)) * vMisc.x);
  c = mix(c, c * 0.45, smoothstep(0.5, 0.82, r) * vMisc.y);
  gl_FragColor = vec4(c, vCol.a * (1.0 - smoothstep(0.8, 1.0, r)));
}`;
  const GLOW_VS = `
attribute float aSize;
attribute vec4 aCol;
uniform float uScale;
varying vec4 vCol;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vCol = aCol;
  gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.5), 1.0, 512.0);
  gl_Position = projectionMatrix * mv;
  if (aCol.a <= 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
  const GLOW_FS = `
varying vec4 vCol;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = dot(q, q);
  if (r > 1.0) discard;
  float h = 1.0 - r;
  gl_FragColor = vec4(vCol.rgb * (h * h * 0.8 + 0.6 * (1.0 - smoothstep(0.0, 0.08, r))), vCol.a);
}`;
  // lueurs : petit pool additif
  const MAX_GLOW = 48;
  const GL = { n: 0, x: new Float32Array(MAX_GLOW), y: new Float32Array(MAX_GLOW), z: new Float32Array(MAX_GLOW), age: new Float32Array(MAX_GLOW),
    life: new Float32Array(MAX_GLOW), size: new Float32Array(MAX_GLOW), r: new Float32Array(MAX_GLOW), g: new Float32Array(MAX_GLOW), b: new Float32Array(MAX_GLOW), a: new Float32Array(MAX_GLOW) };
  let glowPts = null;
  function glow(x, y, z, life, size, r, g, b, a) {
    let i = GL.n;
    if (i >= MAX_GLOW) {
      i = 0;
      for (let j = 1; j < MAX_GLOW; j++) if (GL.age[j] / GL.life[j] > GL.age[i] / GL.life[i]) i = j;
    } else GL.n++;
    GL.x[i] = x; GL.y[i] = y; GL.z[i] = z; GL.age[i] = 0; GL.life[i] = life; GL.size[i] = size;
    GL.r[i] = r; GL.g[i] = g; GL.b[i] = b; GL.a[i] = a;
  }
  function updateGlows(dt) {
    const pos = glowPts.geometry.attributes.position.array;
    const col = glowPts.geometry.attributes.aCol.array;
    const sz = glowPts.geometry.attributes.aSize.array;
    for (let i = 0; i < GL.n;) {
      GL.age[i] += dt;
      const u = GL.age[i] / GL.life[i];
      if (u >= 1) {
        const j = --GL.n;
        GL.x[i] = GL.x[j]; GL.y[i] = GL.y[j]; GL.z[i] = GL.z[j]; GL.age[i] = GL.age[j]; GL.life[i] = GL.life[j]; GL.size[i] = GL.size[j];
        GL.r[i] = GL.r[j]; GL.g[i] = GL.g[j]; GL.b[i] = GL.b[j]; GL.a[i] = GL.a[j];
        continue;
      }
      const q = 1 - u;
      pos[i * 3] = GL.x[i]; pos[i * 3 + 1] = GL.y[i]; pos[i * 3 + 2] = GL.z[i];
      col[i * 4] = GL.r[i]; col[i * 4 + 1] = GL.g[i]; col[i * 4 + 2] = GL.b[i]; col[i * 4 + 3] = GL.a[i] * q * q;
      sz[i] = GL.size[i] * (0.8 + 0.4 * u);
      i++;
    }
    const g = glowPts.geometry;
    g.setDrawRange(0, GL.n);
    g.attributes.position.needsUpdate = g.attributes.aCol.needsUpdate = g.attributes.aSize.needsUpdate = GL.n > 0;
    glowPts.visible = GL.n > 0;
  }

  // ---------------------------------------------------------------- gouttes / embruns : Points opaques BD
  const DR = {
    n: 0,
    px: new Float32Array(MAX_DROP), py: new Float32Array(MAX_DROP), pz: new Float32Array(MAX_DROP),
    vx: new Float32Array(MAX_DROP), vy: new Float32Array(MAX_DROP), vz: new Float32Array(MAX_DROP),
    age: new Float32Array(MAX_DROP), life: new Float32Array(MAX_DROP), size: new Float32Array(MAX_DROP),
    kind: new Uint8Array(MAX_DROP),
  };
  let dropPts = null;
  function drop(kind, x, y, z, vx, vy, vz, life, size) {
    if (DR.n >= MAX_DROP) return;
    const i = DR.n++;
    DR.px[i] = x; DR.py[i] = y; DR.pz[i] = z;
    DR.vx[i] = vx; DR.vy[i] = vy; DR.vz[i] = vz;
    DR.age[i] = 0; DR.life[i] = life; DR.size[i] = size; DR.kind[i] = kind;
  }
  function killDrop(i) {
    const j = --DR.n;
    if (i === j) return;
    DR.px[i] = DR.px[j]; DR.py[i] = DR.py[j]; DR.pz[i] = DR.pz[j];
    DR.vx[i] = DR.vx[j]; DR.vy[i] = DR.vy[j]; DR.vz[i] = DR.vz[j];
    DR.age[i] = DR.age[j]; DR.life[i] = DR.life[j]; DR.size[i] = DR.size[j]; DR.kind[i] = DR.kind[j];
  }
  const DROP_VS = `
attribute vec2 aSz; // taille (m), genre (0 goutte, 1 embrun)
uniform float uScale;
varying float vKind;
varying float vPx;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float ps = aSz.x * uScale / max(-mv.z, 0.5);
  vKind = aSz.y;
  vPx = ps;
  gl_PointSize = clamp(ps, 1.5, 256.0);
  gl_Position = projectionMatrix * mv;
  if (aSz.x <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
  const DROP_FS = `
varying float vKind;
varying float vPx;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = dot(q, q);
  if (r > 1.0) discard;
  vec3 c;
  if (vKind < 0.5) {
    float lit = smoothstep(0.35, -0.4, q.x * 0.55 + q.y * 0.85);
    c = mix(vec3(0.62, 0.9, 0.97), vec3(0.98, 1.0, 1.0), lit);
    c = mix(c, vec3(1.0), 1.0 - smoothstep(0.02, 0.06, dot(q + vec2(0.3, 0.35), q + vec2(0.3, 0.35))));
    c = mix(c, vec3(0.42, 0.76, 0.9), smoothstep(0.72, 0.95, r) * 0.8);
  } else {
    float lit = smoothstep(0.4, -0.5, q.x * 0.5 + q.y * 0.9);
    c = mix(vec3(0.78, 0.93, 0.97), vec3(1.0), lit);
    c = mix(c, vec3(0.6, 0.85, 0.93), smoothstep(0.75, 0.95, r));
  }
  gl_FragColor = vec4(c, 1.0);
}`;

  // ---------------------------------------------------------------- éclaboussures (couronnes, colonnes) : toon eau
  const SPLASH_VS = `
uniform float uTime;
uniform float uWob;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 p = position;
  float a = atan(p.z, p.x);
  p.xz *= 1.0 + uWob * 0.09 * sin(a * 5.0 + p.y * 3.0 - uTime * 9.0);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
  const SPLASH_FS = `
uniform vec3 uSun;
varying vec3 vN;
varying vec3 vW;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float nv = dot(N, V);
  if (nv < 0.0) { N = -N; nv = -nv; }
  float d = dot(N, uSun);
  vec3 c = d > 0.15 ? vec3(0.98, 1.0, 1.0) : (d > -0.35 ? vec3(0.78, 0.94, 0.98) : vec3(0.55, 0.84, 0.94));
  c = mix(c, vec3(0.114, 0.102, 0.18), smoothstep(0.86, 0.95, 1.0 - nv) * 0.6);
  gl_FragColor = vec4(c, 1.0);
}`;
  const splashU = { uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() } };
  function splashMat(wob) {
    return new THREE.ShaderMaterial({
      uniforms: { uTime: splashU.uTime, uSun: splashU.uSun, uWob: { value: wob } },
      vertexShader: SPLASH_VS, fragmentShader: SPLASH_FS, side: THREE.DoubleSide, fog: false, lights: false,
    });
  }
  // Jet de Worthington : colonne effilée surmontée d'une grosse goutte ; aussi les geysers (plus larges)
  function columnGeometry() {
    const pts = [];
    const prof = [[0, 1.0], [0.08, 0.86], [0.25, 0.62], [0.5, 0.44], [0.72, 0.36], [0.84, 0.36], [0.9, 0.5], [0.95, 0.54], [0.985, 0.4], [1.0, 0.0]];
    for (const [y, r] of prof) pts.push(new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(pts, 14);
    return g;
  }
  // Couronne : paroi évasée, bord supérieur en pointes (dents de la couronne de Rayleigh-Plateau)
  function crownGeometry() {
    const seg = 28, rows = 5, spikes = 14;
    const pos = [];
    const idx = [];
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * TAU;
        const sp = Math.pow(Math.abs(Math.cos((a * spikes) / 2)), 3);
        const h = v * (0.72 + 0.4 * sp);
        const r = 1 + 0.38 * v * v + 0.06 * sp * v;
        pos.push(Math.cos(a) * r, h, Math.sin(a) * r);
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * (seg + 1) + i, b = a + seg + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  // ---------------------------------------------------------------- fumées des obus (toon instancié + contour encré)
  const PF = {
    n: 0,
    x: new Float32Array(MAX_PUFF), y: new Float32Array(MAX_PUFF), z: new Float32Array(MAX_PUFF),
    vx: new Float32Array(MAX_PUFF), vy: new Float32Array(MAX_PUFF), vz: new Float32Array(MAX_PUFF),
    age: new Float32Array(MAX_PUFF), life: new Float32Array(MAX_PUFF), s0: new Float32Array(MAX_PUFF), s1: new Float32Array(MAX_PUFF),
    hot: new Float32Array(MAX_PUFF),
  };
  let puffMesh = null;
  let puffInk = null;
  function puff(x, y, z, vx, vy, vz, life, s0, s1, hot) {
    if (PF.n >= MAX_PUFF) return;
    const i = PF.n++;
    PF.x[i] = x; PF.y[i] = y; PF.z[i] = z; PF.vx[i] = vx; PF.vy[i] = vy; PF.vz[i] = vz;
    PF.age[i] = 0; PF.life[i] = life; PF.s0[i] = s0; PF.s1[i] = s1; PF.hot[i] = hot;
  }
  function killPuff(i) {
    const j = --PF.n;
    if (i === j) return;
    PF.x[i] = PF.x[j]; PF.y[i] = PF.y[j]; PF.z[i] = PF.z[j]; PF.vx[i] = PF.vx[j]; PF.vy[i] = PF.vy[j]; PF.vz[i] = PF.vz[j];
    PF.age[i] = PF.age[j]; PF.life[i] = PF.life[j]; PF.s0[i] = PF.s0[j]; PF.s1[i] = PF.s1[j]; PF.hot[i] = PF.hot[j];
  }

  // ---------------------------------------------------------------- pools d'objets
  const rockets = [];
  for (let i = 0; i < MAX_ROCKET; i++) {
    rockets.push({ on: false, mode: 'rocket', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, burstY: 0, T: 0, type: 'peony', c1: WHITE, c2: WHITE, scale: 1, trailAcc: 0, tx: 0, tz: 0 });
  }
  const cols = [];
  const crowns = [];
  const whales = [];
  const flashes = [];
  for (let i = 0; i < MAX_FLASH; i++) flashes.push({ k: 0, r: 1, g: 1, b: 1, x: 0, z: 0, decay: 6 });

  // ---------------------------------------------------------------- construction
  function build() {
    if (built || !scene) return;
    built = true;
    root = new THREE.Group();
    root.name = 'TT.Spectacle';
    scene.add(root);

    // étincelles
    {
      const g = new THREE.BufferGeometry();
      const nv = MAX_SPARK * TRAIL;
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(nv * 4), 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aSz', new THREE.BufferAttribute(new Float32Array(nv * 2), 2).setUsage(THREE.DynamicDrawUsage));
      g.setDrawRange(0, 0);
      const m = new THREE.ShaderMaterial({
        uniforms: { uScale: { value: 600 } }, vertexShader: SPARK_VS, fragmentShader: SPARK_FS,
        transparent: true, depthWrite: false, fog: false, lights: false,
      });
      sparkPts = new THREE.Points(g, m);
      sparkPts.frustumCulled = false;
      sparkPts.renderOrder = 8;
      sparkPts.userData.noUnderwater = true;
      root.add(sparkPts);
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_GLOW * 3), 3).setUsage(THREE.DynamicDrawUsage));
      gg.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(MAX_GLOW * 4), 4).setUsage(THREE.DynamicDrawUsage));
      gg.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_GLOW), 1).setUsage(THREE.DynamicDrawUsage));
      gg.setDrawRange(0, 0);
      glowPts = new THREE.Points(gg, new THREE.ShaderMaterial({
        uniforms: { uScale: m.uniforms.uScale }, vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, lights: false,
      }));
      glowPts.frustumCulled = false;
      glowPts.renderOrder = 7;
      glowPts.userData.noUnderwater = true;
      root.add(glowPts);
    }
    // gouttes
    {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_DROP * 3), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aSz', new THREE.BufferAttribute(new Float32Array(MAX_DROP * 2), 2).setUsage(THREE.DynamicDrawUsage));
      g.setDrawRange(0, 0);
      const m = new THREE.ShaderMaterial({
        uniforms: { uScale: sparkPts.material.uniforms.uScale }, vertexShader: DROP_VS, fragmentShader: DROP_FS, fog: false, lights: false,
      });
      dropPts = new THREE.Points(g, m);
      dropPts.frustumCulled = false;
      dropPts.userData.noUnderwater = true;
      root.add(dropPts);
    }
    // colonnes / couronnes
    const colGeo = columnGeometry();
    const crownGeo = crownGeometry();
    for (let i = 0; i < MAX_COL; i++) {
      const mesh = new THREE.Mesh(colGeo, splashMat(1));
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.userData.noUnderwater = true;
      root.add(mesh);
      cols.push({ on: false, mesh, kind: 'jet', x: 0, z: 0, y0: 0, t: 0, H: 20, W: 2, delay: 0, dur: 3, emitAcc: 0 });
    }
    for (let i = 0; i < MAX_CROWN; i++) {
      const mesh = new THREE.Mesh(crownGeo, splashMat(0.6));
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.userData.noUnderwater = true;
      root.add(mesh);
      crowns.push({ on: false, mesh, x: 0, z: 0, y0: 0, t: 0, R0: 6, Rv: 8, H: 8, dur: 1.6 });
    }
    // fumées
    {
      const geo = new THREE.IcosahedronGeometry(1, 1);
      const mat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: TT.toonGradient ? TT.toonGradient() : null });
      mat.userData.noUnderwater = true;
      puffMesh = new THREE.InstancedMesh(geo, mat, MAX_PUFF);
      puffMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < MAX_PUFF; i++) puffMesh.setColorAt(i, _c.setRGB(1, 1, 1));
      puffMesh.count = 0;
      puffMesh.frustumCulled = false;
      puffMesh.userData.noUnderwater = true;
      const ink = new THREE.MeshBasicMaterial({ color: (TT.PALETTE && TT.PALETTE.ink) || 0x1d1a2e, side: THREE.BackSide });
      ink.userData.noUnderwater = true;
      puffInk = new THREE.InstancedMesh(geo, ink, MAX_PUFF);
      puffInk.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      puffInk.count = 0;
      puffInk.frustumCulled = false;
      puffInk.userData.noUnderwater = true;
      root.add(puffMesh);
      root.add(puffInk);
    }
    buildOverlay();
  }

  // Baleines : géométrie et shader de TT.SeaLife (buildWhale), matériaux clonés qui partagent les uniforms communs
  // (temps, lumière, eau) mais gardent leur propre levée de queue (uLift) et leur phase de nage (uInst).
  function cloneShared(base, own) {
    const m = base.clone();
    for (const k in base.uniforms) if (own.indexOf(k) < 0) m.uniforms[k] = base.uniforms[k];
    m.userData.noUnderwater = true;
    return m;
  }
  function buildWhales() {
    if (whales.length || !root) return;
    const SL = TT.SeaLife;
    const M = SL && SL.meshes;
    if (!M || !M.whale || !M.whale.geometry || !M.whale.material) return;
    for (let i = 0; i < MAX_WHALE; i++) {
      const mat = cloneShared(M.whale.material, ['uLift', 'uInst']);
      mat.uniforms.uInst.value.x = i * 1.7;
      const mesh = new THREE.Mesh(M.whale.geometry, mat);
      mesh.name = 'Spectacle.whale';
      mesh.visible = false;
      mesh.userData.noUnderwater = true;
      mesh.rotation.order = 'YXZ';
      root.add(mesh);
      let spout = null;
      if (M.spout && M.spout.material && M.spout.material.uniforms) {
        spout = new THREE.Mesh(M.spout.geometry, cloneShared(M.spout.material, ['uAlpha']));
        spout.visible = false;
        spout.frustumCulled = false;
        spout.renderOrder = 5;
        spout.userData.noUnderwater = true;
        root.add(spout);
      }
      whales.push({ on: false, mesh, spout, phase: 'off', t: 0, x: 0, y: 0, z: 0, vy: 0, y0: 0, T: 3, H: 60, yaw: 0, pitch: 0, roll: 0,
        p0: 0, r0: 0, rollW: 0, scale: 1.3, mark: -1, tImp: 0, spoutT: -1, dir: 1, wave: null, near: 0 });
    }
  }

  // ---------------------------------------------------------------- gouttes à l'écran (DOM léger, style BD)
  let overlay = null;
  const screenDrops = [];
  function buildOverlay() {
    if (overlay || typeof document === 'undefined') return;
    overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:14;overflow:hidden;display:none';
    const flashEl = document.createElement('div');
    flashEl.style.cssText = 'position:absolute;inset:0;background:radial-gradient(ellipse at 50% 60%,rgba(255,255,255,0) 30%,rgba(210,245,255,.75) 100%);opacity:0';
    overlay.appendChild(flashEl);
    overlay._flash = flashEl;
    for (let i = 0; i < 14; i++) {
      const d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:0;top:0;border-radius:50% 50% 46% 54%/55% 50% 50% 45%;' +
        'background:radial-gradient(circle at 34% 30%,rgba(255,255,255,.95) 0 14%,rgba(225,248,255,.45) 26%,rgba(150,215,235,.22) 62%,rgba(90,170,210,.32) 100%);' +
        'border:3px solid rgba(29,26,46,.5);box-shadow:inset -4px -6px 0 rgba(60,140,190,.25);opacity:0;will-change:transform,opacity';
      overlay.appendChild(d);
      screenDrops.push({ el: d, t: -1, life: 1, x: 0, y: 0, s: 1, vy: 0 });
    }
    document.body.appendChild(overlay);
  }
  let flashScr = 0;
  // k 0..1 : nombre / taille des gouttes
  function splashScreen(k) {
    if (!overlay) return;
    overlay.style.display = 'block';
    flashScr = Math.max(flashScr, 0.35 + 0.5 * k);
    const n = Math.round(4 + 9 * k);
    let c = 0;
    for (let i = 0; i < screenDrops.length && c < n; i++) {
      const d = screenDrops[i];
      if (d.t >= 0 && d.t < d.life * 0.5) continue;
      c++;
      d.t = 0;
      d.life = rr(1.4, 2.6);
      d.x = rr(3, 92);
      d.y = rr(2, 80);
      d.s = rr(40, 70 + 90 * k);
      d.vy = rr(2, 9);
      d.el.style.width = d.s + 'px';
      d.el.style.height = d.s * rr(1.0, 1.25) + 'px';
    }
  }
  function updateOverlay(dt) {
    if (!overlay || overlay.style.display === 'none') return;
    let any = flashScr > 0.01;
    flashScr = Math.max(0, flashScr - dt * 2.5);
    overlay._flash.style.opacity = flashScr.toFixed(3);
    for (let i = 0; i < screenDrops.length; i++) {
      const d = screenDrops[i];
      if (d.t < 0) continue;
      d.t += dt;
      if (d.t >= d.life) {
        d.t = -1;
        d.el.style.opacity = '0';
        continue;
      }
      any = true;
      d.y += d.vy * dt * (0.4 + d.t);
      const u = d.t / d.life;
      const sc = u < 0.08 ? 0.6 + 5 * u : 1;
      d.el.style.opacity = (u < 0.65 ? 1 : 1 - (u - 0.65) / 0.35).toFixed(3);
      d.el.style.transform = 'translate(' + d.x.toFixed(1) + 'vw,' + d.y.toFixed(1) + 'vh) scale(' + sc.toFixed(3) + ')';
    }
    if (!any) overlay.style.display = 'none';
  }
  function clearOverlay() {
    flashScr = 0;
    for (const d of screenDrops) {
      d.t = -1;
      d.el.style.opacity = '0';
    }
    if (overlay) overlay.style.display = 'none';
  }

  // ---------------------------------------------------------------- lumière des feux (ambiante + reflet sur l'eau)
  function addFlash(x, z, c, k, decay) {
    let best = flashes[0];
    for (let i = 0; i < MAX_FLASH; i++) if (flashes[i].k < best.k) best = flashes[i];
    best.k = k;
    best.r = c[0]; best.g = c[1]; best.b = c[2];
    best.x = x; best.z = z;
    best.decay = decay || 6;
  }
  function updateFlashes(dt) {
    let sum = 0, r = 0, g = 0, b = 0, top = null;
    for (let i = 0; i < MAX_FLASH; i++) {
      const f = flashes[i];
      if (f.k <= 0.002) { f.k = 0; continue; }
      f.k *= Math.exp(-f.decay * dt);
      sum += f.k;
      r += f.r * f.k; g += f.g * f.k; b += f.b * f.k;
      if (!top || f.k > top.k) top = f;
    }
    const L = TT.Course && TT.Course.lights;
    const amb = L && L.ambient;
    if (amb && ambBase) {
      const s = Math.min(sum, 2.5);
      if (s > 0.002) {
        const inv = 1 / Math.max(sum, 1e-6);
        amb.color.setRGB(ambBase.r + (r * inv - ambBase.r) * Math.min(1, s), ambBase.g + (g * inv - ambBase.g) * Math.min(1, s), ambBase.b + (b * inv - ambBase.b) * Math.min(1, s));
        amb.intensity = ambBase.i + 0.42 * s;
      } else {
        amb.color.setRGB(ambBase.r, ambBase.g, ambBase.b);
        amb.intensity = ambBase.i;
      }
    }
    const W = TT.Water;
    if (W && W.setFlash) {
      if (top) W.setFlash(top.x, top.z, 70, top.r, top.g, top.b, Math.min(0.55, top.k * 0.5));
      else W.setFlash(0, 0, 1, 0, 0, 0, 0);
    }
  }

  // ---------------------------------------------------------------- bouquets
  // Étoile : sphère de Fibonacci (répartition régulière) + petit bruit
  function sphereDir(i, n, out) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.399963 + Math.random() * 0.15;
    return out.set(Math.cos(a) * r, y, Math.sin(a) * r);
  }
  function burst(type, x, y, z, c1, c2, scale) {
    stat.bursts++;
    const s = scale || 1;
    const d = camDist(x, y, z);
    let boom = 1;
    // lueur (le ciel s'éclaire) + éclair sur l'eau
    glow(x, y, z, 0.42, 34 * s, 0.5 + 0.5 * c1[0], 0.5 + 0.5 * c1[1], 0.5 + 0.5 * c1[2], 0.5);
    glow(x, y, z, 0.12, 12 * s, 1, 1, 1, 0.9);
    addFlash(x, z, c1, 0.9 * s, 5);
    if (type === 'peony' || type === 'chrys' || type === 'strobe') {
      const n = Math.round(190 * s * PK);
      const v0 = 38 * s;
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = v0 * rr(0.92, 1.06);
        spark(type === 'strobe' ? K_STROBE : K_STAR, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(1.5, 2.1), rr(1.05, 1.3) * s, c1[0], c1[1], c1[2], 1, 2.2, 0.35);
      }
      if (type === 'chrys') {
        const m = Math.round(60 * s * PK);
        for (let i = 0; i < m; i++) {
          sphereDir(i, m, _v);
          const v = v0 * 0.5 * rr(0.9, 1.1);
          spark(K_STAR, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(1.2, 1.6), 1.1 * s, c2[0], c2[1], c2[2], 1, 2.2, 0.35);
        }
      }
    } else if (type === 'willow') {
      const n = Math.round(100 * s * PK);
      const v0 = 28 * s;
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = v0 * rr(0.9, 1.05);
        const k = spark(K_WILLOW, x, y, z, _v.x * v, _v.y * v + 3, _v.z * v, rr(2.8, 3.6), 1.25 * s, GOLD[0], GOLD[1], GOLD[2], 1, 1.7, 0.55);
        if (k >= 0) SP.ev[k] = Math.random() * 0.05;
      }
    } else if (type === 'ring') {
      // un ou deux anneaux inclinés (plan aléatoire, plutôt face à la caméra)
      const rings = Math.random() < 0.5 ? 2 : 1;
      for (let q = 0; q < rings; q++) {
        _t.set(rr(-0.5, 0.5), rr(0.3, 1), rr(-0.5, 0.5)).normalize();
        _p.set(1, 0, 0);
        if (Math.abs(_t.x) > 0.9) _p.set(0, 0, 1);
        const ax = _ax.crossVectors(_t, _p).normalize();
        const bx = _bx.crossVectors(_t, ax);
        const n = Math.round(80 * s * PK);
        const col = q === 0 ? c1 : c2;
        const v0 = 36 * s;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU;
          const ca = Math.cos(a), sa = Math.sin(a);
          spark(K_STAR, x, y, z, (ax.x * ca + bx.x * sa) * v0, (ax.y * ca + bx.y * sa) * v0, (ax.z * ca + bx.z * sa) * v0, rr(1.4, 1.8), 1.3 * s, col[0], col[1], col[2], 1, 2.2, 0.3);
        }
      }
      // petit cœur
      const m = Math.round(30 * s * PK);
      for (let i = 0; i < m; i++) {
        sphereDir(i, m, _v);
        spark(K_STAR, x, y, z, _v.x * 9, _v.y * 9, _v.z * 9, 1.2, 1.7 * s, 1, 1, 0.85, 1, 2.2, 0.3);
      }
    } else if (type === 'crackle') {
      const n = Math.round(150 * s * PK);
      const v0 = 32 * s;
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = v0 * rr(0.6, 1.05);
        spark(K_CRACKLE, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(0.7, 1.3), 1.0 * s, 1, 0.85, 0.3, 1, 2.4, 0.45);
      }
      soundAt('fwCrackle', x, y, z, 1, 140, 0.75);
    } else if (type === 'double') {
      const n = 12;
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = 26 * s * rr(0.9, 1.1);
        const k = spark(K_BOMBLET, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(0.55, 0.8), 1.6 * s, c2[0], c2[1], c2[2], 1, 1.2, 0.5);
        if (k >= 0) SP.ev[k] = 0;
      }
      boom = 0.7;
      // second éclatement : boums décalés
      soundAt('fwBoomFar', x, y, z, 0.8, 140, 0.7);
    } else if (type === 'salute') {
      // salve blanche du final : éclair, étincelles rapides, gros boum
      glow(x, y, z, 0.3, 60 * s, 1, 1, 1, 0.8);
      const n = Math.round(80 * s * PK);
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = 48 * s * rr(0.8, 1.1);
        spark(K_STAR, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(0.35, 0.6), 1.5 * s, 1, 0.97, 0.8, 1, 3.5, 0.2);
      }
      addFlash(x, z, WHITE, 1.6, 7);
      boom = 1.4;
    } else if (type === 'shell') {
      // obus du bombardement : boule de feu orange, éclats, fumée BD
      glow(x, y, z, 0.5, 40 * s, 1, 0.6, 0.2, 0.75);
      const n = Math.round(130 * s * PK);
      for (let i = 0; i < n; i++) {
        sphereDir(i, n, _v);
        const v = 30 * s * rr(0.5, 1.1);
        const hot = Math.random();
        spark(K_STAR, x, y, z, _v.x * v, _v.y * v, _v.z * v, rr(0.6, 1.1), rr(1.5, 2.2) * s, 1, 0.45 + 0.45 * hot, 0.05 + 0.25 * hot, 1, 2.8, 0.5);
      }
      for (let i = 0; i < 9; i++) {
        sphereDir(i, 9, _v);
        puff(x + _v.x * 2, y + _v.y * 2, z + _v.z * 2, _v.x * 6, _v.y * 4 + 1.5, _v.z * 6, rr(1.6, 2.4), 2.2 * s, rr(4.5, 6.5) * s, i < 4 ? 1 : 0.6);
      }
      addFlash(x, z, [1, 0.6, 0.25], 1.2 * s, 5);
      boom = 1.25;
    }
    soundAt(d < 90 ? 'fwBoom' : 'fwBoomFar', x, y, z, boom, 150);
  }

  // ---------------------------------------------------------------- fusées / obus
  function getRocket() {
    for (let i = 0; i < MAX_ROCKET; i++) if (!rockets[i].on) return rockets[i];
    return null;
  }
  // Fusée tirée depuis la surface en (x, z) : éclate à burstY (montée ~50 m/s, freinée par la gravité)
  function launchRocket(x, z, burstY, type, c1, c2, scale, whistle) {
    const r = getRocket();
    if (!r) return;
    r.on = true;
    r.mode = 'rocket';
    r.x = x; r.y = waterH(x, z) + 0.5; r.z = z;
    const v = rr(46, 54);
    r.vx = rr(-2, 2); r.vy = v; r.vz = rr(-2, 2);
    r.burstY = burstY;
    r.type = type; r.c1 = c1; r.c2 = c2; r.scale = scale; r.t = 0; r.trailAcc = 0;
    stat.rockets++;
    if (whistle) soundAt('fwLaunch', x, r.y, z, 0.9, 110);
  }
  // Obus : arrive du ciel en T s, éclate en l'air (burst) ou plonge dans l'eau (geyser)
  function fireShell(tx, ty, tz, dirX, dirZ, water) {
    const r = getRocket();
    if (!r) return;
    const T = water ? 2.2 : 1.4;
    const vh = water ? 22 : 26;
    const vy = water ? -10 : -8;
    r.on = true;
    r.mode = water ? 'shellW' : 'shellA';
    r.vx = dirX * vh; r.vz = dirZ * vh; r.vy = vy;
    r.x = tx - r.vx * T; r.z = tz - r.vz * T;
    r.y = ty - vy * T + 0.5 * G * T * T;
    r.T = T; r.t = 0; r.trailAcc = 0; r.tx = tx; r.tz = tz; r.burstY = ty;
    r.scale = water ? 1 : rr(0.9, 1.2);
    soundAt('shellWhistle', r.x, r.y, r.z, 0.9, 120);
    if (water) stat.shellsWater++;
    else stat.shellsAir++;
  }
  function updateRockets(dt) {
    for (let i = 0; i < MAX_ROCKET; i++) {
      const r = rockets[i];
      if (!r.on) continue;
      r.t += dt;
      r.vy -= G * dt;
      r.x += r.vx * dt; r.y += r.vy * dt; r.z += r.vz * dt;
      // traînée
      r.trailAcc += dt;
      const shell = r.mode !== 'rocket';
      while (r.trailAcc > 0.016) {
        r.trailAcc -= 0.016;
        const hot = Math.random();
        spark(K_EMBER, r.x, r.y, r.z, rr(-1.5, 1.5) - r.vx * 0.05, rr(-1.5, 1) - r.vy * 0.05, rr(-1.5, 1.5) - r.vz * 0.05,
          rr(0.35, 0.7), shell ? 1.4 : 0.9, 1, 0.5 + 0.4 * hot, 0.1 + 0.2 * hot, 0.9, 1.5, 0.2);
      }
      spark(K_HEAD, r.x, r.y, r.z, 0, 0, 0, 0.001, shell ? 3.2 : 1.8, 1, 0.9, 0.55, 1, 0, 0);
      if (r.mode === 'rocket') {
        if (r.y >= r.burstY || r.vy < 6) {
          r.on = false;
          burst(r.type, r.x, r.y, r.z, r.c1, r.c2, r.scale);
        }
      } else if (r.mode === 'shellA') {
        if (r.t >= r.T) {
          r.on = false;
          burst('shell', r.x, r.y, r.z, WHITE, WHITE, r.scale);
          nearKick(r.x, r.y, r.z, 60, 0.25);
        }
      } else if (r.y <= waterH(r.x, r.z) || r.t > r.T + 0.5) {
        r.on = false;
        geyser(r.x, r.z);
      }
    }
  }

  // ---------------------------------------------------------------- eau : couronnes, colonnes, gouttes
  function getSlot(pool) {
    let best = null;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].on) return pool[i];
      if (!best || pool[i].t > best.t) best = pool[i];
    }
    return best;
  }
  function crown(x, z, R0, Rv, H, dur) {
    const c = getSlot(crowns);
    if (!c) return;
    c.on = true; c.x = x; c.z = z; c.y0 = waterH(x, z); c.t = 0; c.R0 = R0; c.Rv = Rv; c.H = H; c.dur = dur;
    c.mesh.visible = true;
  }
  function column(kind, x, z, H, W, delay, dur) {
    const c = getSlot(cols);
    if (!c) return;
    c.on = true; c.kind = kind; c.x = x; c.z = z; c.y0 = waterH(x, z); c.t = -delay; c.H = H; c.W = W; c.dur = dur; c.delay = delay; c.emitAcc = 0;
    c.mesh.visible = false;
  }
  function spray(x, y, z, n, vMin, vMax, upMin, upMax, rad, sMin, sMax) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const rr0 = rad * Math.sqrt(Math.random());
      const v = rr(vMin, vMax);
      const up = rr(upMin, upMax);
      drop(0, x + Math.cos(a) * rr0, y + rr(0, 1), z + Math.sin(a) * rr0, Math.cos(a) * v, up, Math.sin(a) * v, 6, rr(sMin, sMax));
    }
  }
  function mist(x, y, z, n, rad, v, sMin, sMax) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const r0 = rad * Math.sqrt(Math.random());
      drop(1, x + Math.cos(a) * r0, y + rr(0, 3), z + Math.sin(a) * r0, Math.cos(a) * v * rr(0.3, 1), rr(1, 5), Math.sin(a) * v * rr(0.3, 1), rr(1.4, 2.4), rr(sMin, sMax));
    }
  }
  function updateWaterFx(dt) {
    splashU.uTime.value = lastTime % 1000;
    // couronnes : s'élèvent en s'évasant puis retombent
    for (const c of crowns) {
      if (!c.on) continue;
      c.t += dt;
      const u = c.t / c.dur;
      if (u >= 1) {
        c.on = false;
        c.mesh.visible = false;
        continue;
      }
      const R = c.R0 + c.Rv * c.t;
      const h = c.H * Math.sin(Math.PI * Math.min(1, u * 1.15)) * (1 - 0.25 * u);
      c.mesh.position.set(c.x, c.y0 - 0.6, c.z);
      c.mesh.scale.set(R, Math.max(0.05, h), R);
    }
    // colonnes : jet de Worthington / geyser / souffle — monte (balistique du sommet), s'épaissit, s'effondre
    for (const c of cols) {
      if (!c.on) continue;
      c.t += dt;
      if (c.t < 0) continue;
      const u = c.t / c.dur;
      if (u >= 1) {
        c.on = false;
        c.mesh.visible = false;
        continue;
      }
      // hauteur : montée rapide (sommet en vol libre, v0 = √(2gH)) puis effondrement
      const tUp = Math.sqrt((2 * c.H) / G);
      let h;
      if (c.t < tUp) {
        const v0 = G * tUp;
        h = v0 * c.t - 0.5 * G * c.t * c.t;
      } else {
        const tf = c.t - tUp;
        h = Math.max(0, c.H - 0.5 * G * 0.55 * tf * tf);
      }
      const w = c.W * (0.75 + 0.6 * smooth(0, 1, u));
      c.mesh.visible = h > 0.3;
      c.mesh.position.set(c.x, waterH(c.x, c.z) - 0.8, c.z);
      c.mesh.scale.set(w, h + 0.8, w);
      // gouttes arrachées au sommet
      c.emitAcc += dt * (c.kind === 'spout' ? 30 : 70);
      while (c.emitAcc >= 1) {
        c.emitAcc -= 1;
        const a = Math.random() * TAU;
        const vy = c.t < tUp ? G * (tUp - c.t) : 0;
        drop(0, c.x + Math.cos(a) * w * 0.4, c.mesh.position.y + h, c.z + Math.sin(a) * w * 0.4,
          Math.cos(a) * rr(1, 5), vy * rr(0.6, 1) + rr(0, 3), Math.sin(a) * rr(1, 5), 6, rr(0.2, c.kind === 'spout' ? 0.35 : 0.6));
      }
    }
    // gouttes : balistique + petite traînée ; meurent en touchant l'eau
    const pos = dropPts.geometry.attributes.position.array;
    const sz = dropPts.geometry.attributes.aSz.array;
    for (let i = 0; i < DR.n;) {
      DR.age[i] += dt;
      const mistK = DR.kind[i] === 1;
      const drag = mistK ? 1.6 : 0.12;
      const f = Math.exp(-drag * dt);
      DR.vx[i] *= f; DR.vz[i] *= f; DR.vy[i] = DR.vy[i] * f - G * (mistK ? 0.15 : 1) * dt;
      DR.px[i] += DR.vx[i] * dt; DR.py[i] += DR.vy[i] * dt; DR.pz[i] += DR.vz[i] * dt;
      let dead = DR.age[i] >= DR.life[i];
      if (!dead && DR.vy[i] < 0 && DR.py[i] < 5 && ((i + frame) & 3) === 0) dead = DR.py[i] < waterH(DR.px[i], DR.pz[i]);
      if (!dead && DR.py[i] < -6) dead = true;
      if (dead) {
        killDrop(i);
        continue;
      }
      pos[i * 3] = DR.px[i]; pos[i * 3 + 1] = DR.py[i]; pos[i * 3 + 2] = DR.pz[i];
      let s = DR.size[i];
      if (mistK) {
        const u = DR.age[i] / DR.life[i];
        s *= (0.6 + 1.2 * u) * (1 - smooth(0.6, 1, u));
      }
      sz[i * 2] = s;
      sz[i * 2 + 1] = DR.kind[i];
      i++;
    }
    dropPts.geometry.setDrawRange(0, DR.n);
    dropPts.geometry.attributes.position.needsUpdate = DR.n > 0;
    dropPts.geometry.attributes.aSz.needsUpdate = DR.n > 0;
    dropPts.visible = DR.n > 0;
    if (DR.n > stat.maxDrops) stat.maxDrops = DR.n;
  }

  // ---------------------------------------------------------------- étincelles : intégration + attributs
  function updateSparks(dt) {
    const pos = sparkPts.geometry.attributes.position.array;
    const colA = sparkPts.geometry.attributes.aCol.array;
    const szA = sparkPts.geometry.attributes.aSz.array;
    for (let i = 0; i < SP.n;) {
      const k = SP.kind[i];
      if (k === K_HEAD) {
        // tête de fusée : dessinée une seule frame (réémise à chaque frame par la fusée)
        if (SP.age[i] > 0) {
          killSpark(i);
          continue;
        }
        SP.age[i] = 1e-6;
        writeSpark(pos, colA, szA, i, SP.r[i], SP.g[i], SP.b[i], SP.a[i], SP.size[i], 1, 0, 0);
        i++;
        continue;
      }
      SP.age[i] += dt;
      const age = SP.age[i], life = SP.life[i];
      if (age >= life) {
        if (k === K_CRACKLE) {
          // pop : éclair blanc + 2 paillettes
          spark(K_POP, SP.px[i], SP.py[i], SP.pz[i], 0, 0, 0, 0.09, 2.2, 1, 1, 1, 1, 0, 0);
          if (Math.random() < 0.5) spark(K_POP, SP.px[i] + rr(-1, 1), SP.py[i] + rr(-1, 1), SP.pz[i] + rr(-1, 1), 0, -1, 0, 0.07, 1.6, 1, 0.95, 0.7, 1, 0, 0);
        } else if (k === K_BOMBLET) {
          // second éclatement : petite pivoine
          const n = Math.round(38 * PK) + 6;
          for (let q = 0; q < n; q++) {
            sphereDir(q, n, _v);
            const v = 17 * rr(0.9, 1.1);
            spark(K_STAR, SP.px[i], SP.py[i], SP.pz[i], _v.x * v + SP.vx[i] * 0.3, _v.y * v + SP.vy[i] * 0.3, _v.z * v + SP.vz[i] * 0.3,
              rr(1.0, 1.4), 1.05, SP.r[i], SP.g[i], SP.b[i], 1, 2.4, 0.35);
          }
          glow(SP.px[i], SP.py[i], SP.pz[i], 0.25, 12, 0.5 + 0.5 * SP.r[i], 0.5 + 0.5 * SP.g[i], 0.5 + 0.5 * SP.b[i], 0.5);
        }
        killSpark(i);
        continue;
      }
      const f = Math.exp(-SP.drag[i] * dt);
      SP.vx[i] *= f; SP.vz[i] *= f;
      SP.vy[i] = SP.vy[i] * f - G * SP.grav[i] * dt;
      SP.px[i] += SP.vx[i] * dt; SP.py[i] += SP.vy[i] * dt; SP.pz[i] += SP.vz[i] * dt;
      if (SP.py[i] < -0.3) {
        killSpark(i);
        continue;
      }
      const u = age / life;
      let a = SP.a[i];
      let size = SP.size[i];
      let core = 1;
      let wh = 0; // blanchiment (chaud au début)
      if (k === K_STAR || k === K_STROBE || k === K_CRACKLE || k === K_WILLOW) {
        wh = 1 - smooth(0, 0.18, age);
        a *= 1 - smooth(0.62, 1, u);
        if (k === K_STROBE && u > 0.35) a *= Math.sin(age * 38 + i) > 0 ? 1 : 0.15;
        if (k === K_WILLOW) {
          SP.ev[i] -= dt;
          if (SP.ev[i] <= 0) {
            SP.ev[i] += LOW ? 0.16 : 0.09;
            spark(K_EMBER, SP.px[i], SP.py[i], SP.pz[i], SP.vx[i] * 0.1, SP.vy[i] * 0.1 - 0.5, SP.vz[i] * 0.1, rr(0.5, 0.8), 1.1, GOLD[0], GOLD[1] * 0.85, GOLD[2], 0.7 * (1 - u), 2, 0.25);
          }
        }
      } else if (k === K_EMBER) {
        const q = 1 - u;
        a *= q * Math.sqrt(q);
        core = 0.4;
      } else if (k === K_POP) {
        a *= 1 - u;
      } else if (k === K_BOMBLET) {
        wh = 0.3;
      }
      const tr = k === K_WILLOW ? 0.12 : k === K_STAR || k === K_STROBE || k === K_BOMBLET || k === K_CRACKLE ? 0.06 : 0;
      writeSpark(pos, colA, szA, i, SP.r[i] + (1 - SP.r[i]) * wh, SP.g[i] + (1 - SP.g[i]) * wh, SP.b[i] + (1 - SP.b[i]) * wh, a, size, core, k === K_BOMBLET ? 1 : 0, tr);
      i++;
    }
    const g = sparkPts.geometry;
    const nv = SP.n * TRAIL;
    g.setDrawRange(0, nv);
    // envoi partiel : seulement la partie utilisée des tampons
    g.attributes.position.updateRange.count = nv * 3;
    g.attributes.aCol.updateRange.count = nv * 4;
    g.attributes.aSz.updateRange.count = nv * 2;
    g.attributes.position.needsUpdate = g.attributes.aCol.needsUpdate = g.attributes.aSz.needsUpdate = nv > 0;
    sparkPts.visible = SP.n > 0;
    if (SP.n > stat.maxSparks) stat.maxSparks = SP.n;
  }

  // particule i → TRAIL sommets : tête + échantillons de traînée (p − v·tr·q), plus petits et plus pâles
  const TRAIL_A = [1, 0.75, 0.5, 0.28];
  function writeSpark(pos, col, sz, i, r, g, b, a, size, core, rim, tr) {
    const x = SP.px[i], y = SP.py[i], z = SP.pz[i];
    const flags = (core > 0.5 ? 1 : 0) + (rim > 0.5 ? 2 : 0);
    for (let q = 0; q < TRAIL; q++) {
      const v = i * TRAIL + q;
      const back = tr * q;
      pos[v * 3] = x - SP.vx[i] * back;
      pos[v * 3 + 1] = y - SP.vy[i] * back;
      pos[v * 3 + 2] = z - SP.vz[i] * back;
      col[v * 4] = r; col[v * 4 + 1] = g; col[v * 4 + 2] = b;
      col[v * 4 + 3] = q === 0 ? a : tr > 0 ? a * TRAIL_A[q] : 0;
      sz[v * 2] = size * (1 - 0.16 * q);
      sz[v * 2 + 1] = q === 0 ? flags : 0;
    }
  }

  function updatePuffs(dt) {
    const a = puffMesh.instanceMatrix.array;
    const b = puffInk.instanceMatrix.array;
    for (let i = 0; i < PF.n;) {
      PF.age[i] += dt;
      const u = PF.age[i] / PF.life[i];
      if (u >= 1) {
        killPuff(i);
        continue;
      }
      const f = Math.exp(-2.2 * dt);
      PF.vx[i] *= f; PF.vy[i] = PF.vy[i] * f + 0.8 * dt; PF.vz[i] *= f;
      PF.x[i] += PF.vx[i] * dt; PF.y[i] += PF.vy[i] * dt; PF.z[i] += PF.vz[i] * dt;
      const s = (PF.s0[i] + (PF.s1[i] - PF.s0[i]) * smooth(0, 0.45, u)) * (1 - smooth(0.7, 1, u));
      const o = i * 16;
      a[o] = s; a[o + 1] = 0; a[o + 2] = 0; a[o + 3] = 0;
      a[o + 4] = 0; a[o + 5] = s; a[o + 6] = 0; a[o + 7] = 0;
      a[o + 8] = 0; a[o + 9] = 0; a[o + 10] = s; a[o + 11] = 0;
      a[o + 12] = PF.x[i]; a[o + 13] = PF.y[i]; a[o + 14] = PF.z[i]; a[o + 15] = 1;
      const si = s * 1.07 + 0.05;
      b[o] = si; b[o + 1] = 0; b[o + 2] = 0; b[o + 3] = 0;
      b[o + 4] = 0; b[o + 5] = si; b[o + 6] = 0; b[o + 7] = 0;
      b[o + 8] = 0; b[o + 9] = 0; b[o + 10] = si; b[o + 11] = 0;
      b[o + 12] = PF.x[i]; b[o + 13] = PF.y[i]; b[o + 14] = PF.z[i]; b[o + 15] = 1;
      // jaune → orange → fumée violette (palette BD)
      const hot = PF.hot[i] * (1 - smooth(0.05, 0.4, u));
      _c.setRGB(0.58 + 0.42 * hot, 0.52 + 0.4 * hot * (1 - 0.4 * u), 0.66 - 0.4 * hot);
      puffMesh.setColorAt(i, _c);
      i++;
    }
    puffMesh.count = PF.n;
    puffInk.count = PF.n;
    puffMesh.visible = puffInk.visible = PF.n > 0;
    if (PF.n) {
      puffMesh.instanceMatrix.needsUpdate = true;
      puffInk.instanceMatrix.needsUpdate = true;
      if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- impacts : geyser d'obus, baleine
  // Secousse / gouttes / bulle selon la distance au joueur
  function nearKick(x, y, z, R, k) {
    const P = player();
    if (!P || !P.ski) return;
    const p = P.ski.position;
    const d = Math.hypot(p.x - x, p.y - y, p.z - z);
    if (d < R) emit({ shake: k * (1 - d / R) });
  }
  function geyser(x, z) {
    const y = waterH(x, z);
    const W = TT.Water;
    if (W && W.addImpactWave) W.addImpactWave({ x, z, t0: lastTime, amp: SHELL_WAVE.amp, L: SHELL_WAVE.L, decay: SHELL_WAVE.decay, life: SHELL_WAVE.life });
    crown(x, z, 2.2, 5, 4.5, 1.1);
    column('geyser', x, z, rr(9, 14), 1.9, 0.08, 2.1);
    spray(x, y, z, Math.round(160 * PK), 3, 9, 6, 15, 2.5, 0.15, 0.45);
    mist(x, y, z, Math.round(8 * PK) + 2, 4, 4, 1.2, 2.4);
    glow(x, y + 1, z, 0.2, 14, 1, 0.75, 0.4, 0.6);
    soundAt('splashBig', x, y, z, 0.75, 70);
    soundAt('fwBoomFar', x, y, z, 0.6, 110);
    stat.impacts++;
    const P = player();
    if (P && P.ski) {
      const p = P.ski.position;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < 50) emit({ shake: 0.35 * (1 - d / 50) });
      if (d < 18) splashScreen(0.4 * (1 - d / 18) + 0.2);
    }
  }

  let whaleToastShown = false;
  let lastSplashToast = -99;
  function whaleImpact(w) {
    const x = w.x, z = w.z;
    const y = waterH(x, z);
    const W = TT.Water;
    const A = rr(WHALE_WAVE.ampMin, WHALE_WAVE.ampMax);
    const L = rr(WHALE_WAVE.Lmin, WHALE_WAVE.Lmax);
    if (W && W.addImpactWave) W.addImpactWave({ x, z, t0: lastTime, amp: A, L, decay: rr(WHALE_WAVE.decayMin, WHALE_WAVE.decayMax), life: WHALE_WAVE.life });
    stat.impacts++;
    // couronne géante, jet de Worthington (15–30 m), pluie de gouttes, embruns
    crown(x, z, 7.5 * w.scale / 1.3, 9, 9.5, 1.7);
    column('jet', x, z, rr(18, 28), 3.2, 0.45, 3.4);
    spray(x, y, z, Math.round(520 * PK), 5, 17, 8, 24, 7, 0.2, 0.6);
    spray(x, y, z, Math.round(160 * PK), 12, 22, 2, 7, 6, 0.25, 0.7);
    mist(x, y, z, Math.round(18 * PK) + 4, 10, 7, 1.6, 3.2);
    soundAt('splashBig', x, y, z, 1.4, 90);
    soundAt('fwBoomFar', x, y, z, 1.0, 120);
    const P = player();
    if (P && P.ski) {
      const p = P.ski.position;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < 120) emit({ shake: 0.6 * (1 - d / 120) });
      if (d < 35) {
        splashScreen(clamp(1.15 - d / 35, 0.35, 1));
        if (showT - lastSplashToast > 6) {
          lastSplashToast = showT;
          emit({ toast: pick(['SPLASH ! Une baleine !', 'PLOUF ! Quelle baleine !', 'Trempé par une baleine !']), kind: 'bonus' });
        }
      }
    }
  }

  // ---------------------------------------------------------------- baleines
  function dropWhaleAt(x, z, H, scale) {
    buildWhales();
    let w = null;
    for (const q of whales) if (!q.on) { w = q; break; }
    if (!w) return null;
    w.on = true;
    w.phase = 'fall';
    w.t = 0;
    w.x = x; w.z = z;
    w.H = H;
    w.y0 = H;
    w.T = Math.sqrt((2 * H) / G);
    w.y = H;
    w.vy = 0;
    w.scale = scale || rr(1.25, 1.45);
    w.yaw = Math.random() * TAU;
    w.p0 = rr(0.25, 0.45) * (Math.random() < 0.5 ? -1 : 1); // tangage initial, à plat (ventre) à l'impact
    w.r0 = rr(-0.5, 0.5);
    w.rollW = rr(-0.5, 0.5);
    w.spoutT = -1;
    w.near = 0;
    w.mesh.visible = true;
    w.mesh.scale.setScalar(w.scale);
    w.mesh.material.uniforms.uLift.value = 0;
    // repère au sol
    w.mark = -1;
    for (let i = 0; i < 4; i++) {
      if (!whales.some((q) => q.on && q.mark === i && q !== w)) { w.mark = i; break; }
    }
    stat.whales++;
    // sifflement de chute : ~2 s avant l'impact
    queueWhaleWhistle(w);
    if (!whaleToastShown) {
      whaleToastShown = true;
      emit({ toast: 'Attention ! Des baleines tombent du ciel !', kind: 'info' });
    }
    return w;
  }
  function queueWhaleWhistle(w) {
    const tw = Math.max(0, w.T - 2.1);
    const d = camDist(w.x, w.H * 0.4, w.z);
    const att = 1.1 / (1 + (d / 110) * (d / 110));
    if (att > 0.03) queueSound('whaleFall', showT + tw + d / SOUND, att, 0);
  }
  function updateWhales(dt) {
    const W = TT.Water;
    for (const w of whales) {
      if (!w.on) continue;
      w.t += dt;
      const m = w.mesh;
      if (w.phase === 'fall') {
        // chute libre (pas de traînée sensible pour 40 t sur 4 s) : y = H − ½ g t²
        w.y = w.y0 - 0.5 * G * w.t * w.t;
        w.vy = -G * w.t;
        const u = clamp(w.t / w.T, 0, 1);
        w.pitch = w.p0 * (1 - u * u);
        w.roll = w.r0 * (1 - u) + 0.12 * Math.sin(w.t * 2.3);
        w.yaw += w.rollW * dt * (1 - u);
        if (w.mark >= 0 && W && W.setMark) {
          const k = smooth(w.T - 2.3, w.T - 0.3, w.t);
          W.setMark(w.mark, w.x, w.z, 7.5 * w.scale, k);
        }
        const belly = 1.35 * w.scale;
        if (w.y - belly <= waterH(w.x, w.z)) {
          w.phase = 'plunge';
          w.t = 0;
          if (w.mark >= 0 && W && W.setMark) W.setMark(w.mark, 0, 0, 1, 0);
          whaleImpact(w);
        }
      } else if (w.phase === 'plunge') {
        // s'enfonce, freinée par l'eau (traînée), puis la flottabilité la ramène : surface vers ~4 s
        w.vy = w.vy * Math.exp(-2.8 * dt) + (w.y < -2 ? 2.2 : 0) * dt;
        w.y += w.vy * dt;
        w.pitch *= Math.exp(-2 * dt);
        w.roll *= Math.exp(-2 * dt);
        if (w.t > 1.2 && w.vy > 0.2) {
          w.phase = 'rise';
          w.t = 0;
        }
        if (w.t > 3) {
          w.phase = 'rise';
          w.t = 0;
        }
      } else if (w.phase === 'rise') {
        const target = waterH(w.x, w.z) - 0.55 * w.scale;
        w.y += (target - w.y) * (1 - Math.exp(-2.0 * dt));
        w.pitch = -0.12 * smooth(0, 1.5, w.t);
        if (w.t > 2.2) {
          w.phase = 'surface';
          w.t = 0;
        }
      } else if (w.phase === 'surface') {
        w.y = waterH(w.x, w.z) - 0.55 * w.scale + 0.1 * Math.sin(w.t * 1.3);
        w.pitch = 0.08 * Math.sin(w.t * 0.7);
        if (w.spoutT < 0 && w.t > 0.6) startSpout(w);
        if (w.t > 4.2) {
          w.phase = 'dive';
          w.t = 0;
        }
      } else if (w.phase === 'dive') {
        // plonge : tête en bas, queue levée, s'éloigne
        const u = w.t / 4.5;
        const fx = -Math.sin(w.yaw), fz = -Math.cos(w.yaw);
        w.x += fx * 3 * dt; w.z += fz * 3 * dt;
        w.pitch = -0.5 * smooth(0, 0.4, u);
        w.y = waterH(w.x, w.z) - 0.55 * w.scale - 9 * smooth(0.1, 1, u);
        m.material.uniforms.uLift.value = 2.8 * Math.sin(Math.PI * clamp(u * 1.4, 0, 1));
        if (u > 0.55 && !w.tail) {
          w.tail = true;
          const tx = w.x - fx * 6 * w.scale, tz = w.z - fz * 6 * w.scale;
          spray(tx, waterH(tx, tz), tz, Math.round(60 * PK), 2, 5, 3, 7, 2, 0.2, 0.5);
          soundAt('splash', tx, 0, tz, 0.8, 45);
        }
        if (u >= 1) {
          w.on = false;
          w.phase = 'off';
          m.visible = false;
          continue;
        }
      }
      if (w.phase !== 'dive') w.tail = false;
      m.position.set(w.x, w.y, w.z);
      m.rotation.set(w.pitch, w.yaw, w.roll, 'YXZ');
      // souffle (évent : local (0, 1.55, −2.6))
      if (w.spout && w.spoutT >= 0) {
        const st = (w.spoutT += dt);
        const sp = w.spout;
        const h = (st < 0.45 ? 10 * smooth(0, 0.45, st) : st < 1.6 ? 10 + 0.6 * Math.sin(st * 9) : 10 * (1 - smooth(1.6, 2.6, st))) * w.scale * 0.9;
        const wd = (0.7 + 1.3 * smooth(0, 0.8, st)) * w.scale;
        const cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
        sp.visible = h > 0.05;
        sp.position.set(w.x - 2.6 * w.scale * sy, w.y + 1.75 * w.scale, w.z - 2.6 * w.scale * cy);
        sp.scale.set(wd, Math.max(h, 0.05), wd);
        sp.material.uniforms.uAlpha.value = 0.62 * (1 - smooth(2.0, 2.7, st));
        if (st > 2.8) {
          w.spoutT = -1;
          sp.visible = false;
        }
      }
    }
  }
  function startSpout(w) {
    w.spoutT = 0;
    const cy = Math.cos(w.yaw), sy = Math.sin(w.yaw);
    const bx = w.x - 2.6 * w.scale * sy, bz = w.z - 2.6 * w.scale * cy, by = w.y + 1.75 * w.scale;
    mist(bx, by + 6, bz, Math.round(12 * PK) + 3, 2, 2, 1.5, 3);
    // son + « La baleine t'arrose » (main.js écoute 'whaleSpout')
    if (TT.emit) TT.emit('whaleSpout', { position: new THREE.Vector3(bx, by, bz), strength: 1.2 });
  }

  // ---------------------------------------------------------------- placement (devant le peloton, jamais sur un concurrent)
  const cand = { x: 0, z: 0, s: 0, lat: 0 };
  function trackFrame(s, lat, out) {
    const C = course();
    if (!C) return null;
    C.trackToWorld(s, lat, _p);
    out.x = _p.x;
    out.z = _p.z;
    out.s = s;
    out.lat = lat;
    return out;
  }
  function playerS() {
    const P = player();
    if (!P) return 0;
    return (P.progress && P.progress.s) || 0;
  }
  function speedAlong(r) {
    const C = course();
    const v = r.ski && r.ski.velocity;
    if (!v) return 0;
    if (!C || !r.progress || !r.progress.tangent) return Math.hypot(v.x, v.z);
    const t = r.progress.tangent;
    return v.x * t.x + v.z * t.z;
  }
  // Point d'impact valide ? T = temps avant impact (prédiction des concurrents), clear = distance mini (m)
  function spotOK(x, z, T, clear, islandMargin) {
    const C = TT.Course;
    if (C && C.islands) {
      for (const isl of C.islands) if (Math.hypot(x - isl.x, z - isl.z) < (isl.radius || isl.r || 10) + islandMargin) return false;
    }
    if (C && C.whirlpools) for (const wp of C.whirlpools) if (Math.hypot(x - wp.x, z - wp.z) < wp.radius + 30) return false;
    if (C && C.ramps) for (const rp of C.ramps) if (Math.hypot(x - rp.x, z - rp.z) < 45) return false;
    const Cr = course();
    for (const r of racers()) {
      if (!r || !r.ski || r.inVortex) continue;
      const p = r.ski.position;
      const v = r.ski.velocity;
      // le concurrent peut être n'importe où entre sa position prédite à vitesse actuelle et +8 m/s
      for (let q = 0; q <= 4; q++) {
        let px, pz;
        if (Cr && r.progress && r.progress.tangent) {
          const sv = Math.max(4, speedAlong(r));
          const sp = (r.progress.s || 0) + (sv + 2 * q) * T;
          Cr.trackToWorld(sp, r.progress.lateral || 0, _t);
          px = _t.x; pz = _t.z;
        } else {
          px = p.x + v.x * T * (1 + 0.1 * q);
          pz = p.z + v.z * T * (1 + 0.1 * q);
        }
        if (Math.hypot(x - px, z - pz) < clear) return false;
        if (Math.hypot(x - p.x, z - p.z) < clear) return false;
      }
    }
    return true;
  }
  // Cherche un point d'impact à ~[dMin, dMax] m devant le joueur (au moment de l'impact), décalé de [latMin, latMax] m
  function findSpot(T, dMin, dMax, latMin, latMax, side, clear, islandMargin, out) {
    const P = player();
    if (!P || !P.ski) return null;
    const C = course();
    const v0 = Math.max(6, speedAlong(P));
    for (let tries = 0; tries < 40; tries++) {
      const d = rr(dMin, dMax);
      const sg = side || (Math.random() < 0.5 ? -1 : 1);
      const lat = sg * rr(latMin, latMax);
      if (C) {
        const s = playerS() + v0 * T + d;
        if (s > C.finishS - 40) continue;
        trackFrame(s, lat, out);
      } else {
        // exploration : devant le joueur selon son cap
        const f = P.ski.forward ? P.ski.forward(_t) : _t.set(0, 0, -1);
        f.y = 0;
        f.normalize();
        const p = P.ski.position;
        const ahead = v0 * T + d;
        out.x = p.x + f.x * ahead - f.z * lat;
        out.z = p.z + f.z * ahead + f.x * lat;
        out.s = 0;
        out.lat = lat;
      }
      if (spotOK(out.x, out.z, T, clear, islandMargin)) return out;
    }
    return null;
  }

  // ---------------------------------------------------------------- programmation
  let fwPlan = []; // { t, x, z, y, type, c1, c2, scale, whistle }
  let whalePlan = []; // { t (impact, relatif à GO), pair, done }
  let nextShell = 0;
  function makeFireworkPlan() {
    fwPlan = [];
    const P = player();
    let ox = 0, oz = 0, fx = 0, fz = -1;
    const g = ctx && ctx.gridCenter;
    const gf = ctx && ctx.gridFwd;
    if (g) { ox = g.x; oz = g.z; }
    else if (P && P.ski) { ox = P.ski.position.x; oz = P.ski.position.z; }
    if (gf) { fx = gf.x; fz = gf.z; }
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl; fz /= fl;
    const rx = -fz, rz = fx;
    const types = ['peony', 'chrys', 'willow', 'ring', 'crackle', 'double', 'strobe'];
    const at = (t, type, n, opts) => {
      for (let i = 0; i < n; i++) {
        const d = rr(70, 175);
        const lat = rr(-90, 90);
        const c1 = pick(FW_COLS);
        let c2 = pick(FW_COLS);
        if (c2 === c1) c2 = WHITE;
        fwPlan.push({
          t: t + rr(0, 0.12), x: ox + fx * d + rx * lat, z: oz + fz * d + rz * lat,
          y: rr(12, 22) + d * 0.035, type: type || pick(types), c1, c2, scale: (opts && opts.scale) || rr(0.9, 1.25), whistle: Math.random() < 0.45,
        });
      }
    };
    // pré-salve : dès le « 3 »
    at(0.0, 'peony', 2, { scale: 1.1 });
    at(0.0, null, 2);
    at(0.3, null, 2);
    at(0.55, 'willow', 1);
    at(0.7, null, 2);
    at(0.95, 'ring', 1);
    at(1.05, null, 2);
    at(1.3, 'double', 1);
    at(1.35, null, 2);
    at(1.55, 'crackle', 1);
    at(1.6, null, 3);
    // final : bouquets serrés, crépitements, salves blanches juste avant « PARTEZ »
    at(1.8, null, 4);
    at(1.95, 'willow', 2);
    at(2.05, 'crackle', 2);
    at(2.1, null, 3);
    at(2.2, 'salute', 3, { scale: 1.2 });
    at(2.3, 'chrys', 2, { scale: 1.3 });
    // après le départ : ça continue un peu
    at(3.4, null, 2);
    at(4.2, 'willow', 1);
    at(5.0, null, 2);
    at(6.2, 'crackle', 1);
    at(7.5, null, 1);
    fwPlan.sort((a, b) => a.t - b.t);
    // rafraîchit les positions de la phase de course : centrées sur le joueur à ce moment-là (marquées rel)
    fwPlan.forEach((f) => (f.rel = f.t > CD + 0.2));
  }
  function makeWhalePlan() {
    whalePlan = [];
    const n = 5 + ((Math.random() * 3) | 0); // 5 à 7 baleines
    // une paire (une de chaque côté) quand il y en a 6 ou 7
    const events = n >= 6 ? n - 1 : n;
    const pairAt = n >= 6 ? 1 + ((Math.random() * (events - 2)) | 0) : -1;
    for (let i = 0; i < events; i++) {
      const t = WHALE_FIRST + (i * (WHALE_LAST - WHALE_FIRST)) / Math.max(1, events - 1) + rr(-1.2, 1.2);
      whalePlan.push({ t: clamp(t, WHALE_FIRST, WHALE_LAST + 1), pair: i === pairAt, done: false, tries: 0, H: rr(40, 80) });
    }
  }

  function schedule() {
    // feux du compte à rebours
    while (fwPlan.length && fwPlan[0].t <= showT) {
      const f = fwPlan.shift();
      let x = f.x, z = f.z;
      if (f.rel) {
        const P = player();
        const C = course();
        if (P && P.ski && C) {
          const s = playerS() + rr(110, 220);
          trackFrame(s, rr(-90, 90), cand);
          x = cand.x;
          z = cand.z;
        }
      }
      // la fusée met ~1 s à monter : on la tire un peu avant
      launchRocket(x, z, f.y, f.type, f.c1, f.c2, f.scale, f.whistle);
    }
    if (goT < 0) return;
    const rt = showT - goT; // temps de course
    // obus
    if (rt >= BOMB_START && rt <= BOMB_END && rt >= nextShell) {
      nextShell = rt + rr(1.1, 2.4);
      const water = Math.random() < 0.38;
      const P = player();
      if (P && P.ski) {
        const T = water ? 2.2 : 1.4;
        const C = course();
        let dirX = 0, dirZ = 1;
        if (C) {
          C.tangentAt(playerS() + 150, _t);
          dirX = -_t.x; dirZ = -_t.z; // arrive de devant (face au joueur)
        }
        const side = rr(-0.6, 0.6);
        const dx = dirX - dirZ * side, dz = dirZ + dirX * side;
        const dl = Math.hypot(dx, dz) || 1;
        if (water) {
          const sp = findSpot(T, 45, 170, 18, 70, 0, 20, 25, cand);
          if (sp) fireShell(sp.x, 0, sp.z, dx / dl, dz / dl, true);
        } else {
          const sp = findSpot(T, 50, 220, 0, 90, 0, 0, -1e3, cand);
          if (sp) fireShell(sp.x, rr(28, 65), sp.z, dx / dl, dz / dl, false);
        }
      }
    }
    // baleines : on lâche chaque baleine T s avant son heure d'impact
    for (const wp of whalePlan) {
      if (wp.done) continue;
      const T = Math.sqrt((2 * wp.H) / G);
      if (rt < wp.t - T) continue;
      const sides = wp.pair ? [-1, 1] : [0];
      let ok = 0;
      const spots = [];
      for (const sd of sides) {
        const sp = findSpot(T, 60, 160, 15, 50, sd, 24, 40, { x: 0, z: 0, s: 0, lat: 0 });
        if (sp) spots.push(sp);
      }
      if (spots.length === sides.length || wp.tries > 6) {
        for (const sp of spots) if (dropWhaleAt(sp.x, sp.z, wp.H)) ok++;
        wp.done = true;
      } else {
        wp.tries++;
        wp.t += 0.4; // on réessaie un peu plus tard
      }
      if (ok) break;
    }
  }

  // ---------------------------------------------------------------- mesures (stats)
  const air = [];
  function measure() {
    const R = racers();
    const W = TT.Water;
    const P = player();
    if (P && P.ski && W && W.impactAt) {
      const p = P.ski.position;
      W.impactAt(p.x, p.z, undefined, wsOut);
      if (wsOut.envelope > stat.maxWaveAmpNearPlayer) stat.maxWaveAmpNearPlayer = wsOut.envelope;
      if (Math.abs(wsOut.height) > stat.maxWaveHNearPlayer) stat.maxWaveHNearPlayer = Math.abs(wsOut.height);
      // passage sous une crête : coque totalement immergée dans une grosse onde → caméra sous l'eau un instant
      const st = P.ski.state;
      if (st && st.submerged > 0.97 && wsOut.envelope > 1.2 && !st.airborne && showT - lastDunk > 5) {
        lastDunk = showT;
        stat.dunks++;
        emit({ dip: 9, toast: 'Glouglou ! Sous la vague !', kind: 'info' });
      }
    }
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (!r || !r.ski || !r.ski.state) continue;
      let a = air[i];
      if (!a) a = air[i] = { t0: -1, y0: 0, ymax: 0 };
      const st = r.ski.state, p = r.ski.position;
      if (st.airborne) {
        if (a.t0 < 0) { a.t0 = showT; a.y0 = p.y; a.ymax = p.y; }
        if (p.y > a.ymax) a.ymax = p.y;
      } else if (a.t0 >= 0) {
        const d = showT - a.t0;
        stat.airMax[i] = Math.max(stat.airMax[i] || 0, d);
        stat.airHMax[i] = Math.max(stat.airHMax[i] || 0, a.ymax - Math.max(a.y0, 0));
        a.t0 = -1;
      }
    }
  }
  let lastDunk = -99;

  // ---------------------------------------------------------------- API
  function init(sc, rd) {
    scene = sc || scene;
    renderer = rd || renderer;
    if (OFF) return;
    try {
      build();
    } catch (e) {
      console.error('[TT.Spectacle] init', e);
    }
  }
  function clearAll() {
    SP.n = 0;
    GL.n = 0;
    DR.n = 0;
    PF.n = 0;
    for (const r of rockets) r.on = false;
    for (const c of cols) { c.on = false; c.mesh.visible = false; }
    for (const c of crowns) { c.on = false; c.mesh.visible = false; }
    for (const w of whales) {
      w.on = false;
      w.phase = 'off';
      w.mesh.visible = false;
      if (w.spout) w.spout.visible = false;
    }
    for (const f of flashes) f.k = 0;
    for (const s of snd) s.on = false;
    const W = TT.Water;
    if (W) {
      if (W.clearImpactWaves) W.clearImpactWaves();
      if (W.setMark) for (let i = 0; i < 4; i++) W.setMark(i, 0, 0, 1, 0);
      if (W.setFlash) W.setFlash(0, 0, 1, 0, 0, 0, 0);
    }
    if (sparkPts) {
      sparkPts.geometry.setDrawRange(0, 0);
      glowPts.geometry.setDrawRange(0, 0);
      dropPts.geometry.setDrawRange(0, 0);
      puffMesh.count = puffInk.count = 0;
    }
    clearOverlay();
    restoreAmbient();
  }
  function restoreAmbient() {
    const L = TT.Course && TT.Course.lights;
    if (L && L.ambient && ambBase) {
      L.ambient.color.setRGB(ambBase.r, ambBase.g, ambBase.b);
      L.ambient.intensity = ambBase.i;
    }
    ambBase = null;
  }
  // start(levelId, ctx) : ctx = { racers, player, camera, gridCenter, gridFwd }. Niveau 1 seulement (sauf ?show=now).
  function start(id, c) {
    stop();
    levelId = id;
    if (OFF || !(id === 1 || NOW || MANUAL)) return false;
    if (!built) init(scene, renderer);
    if (!built) return false;
    buildWhales();
    ctx = c || {};
    active = true;
    showT = 0;
    goT = -1;
    nextShell = BOMB_START;
    whaleToastShown = false;
    lastSplashToast = -99;
    lastDunk = -99;
    air.length = 0;
    stat.rockets = stat.bursts = stat.shellsAir = stat.shellsWater = stat.whales = stat.impacts = 0;
    stat.maxSparks = stat.maxDrops = stat.maxWaveAmpNearPlayer = stat.maxWaveHNearPlayer = stat.dunks = 0;
    stat.airMax = [];
    stat.airHMax = [];
    stat.msMax = 0;
    const L = TT.Course && TT.Course.lights;
    if (L && L.ambient) ambBase = { r: L.ambient.color.r, g: L.ambient.color.g, b: L.ambient.color.b, i: L.ambient.intensity };
    // îles : l'onde s'éteint sur les plages (les 12 plus proches du tracé)
    const C = TT.Course;
    const W = TT.Water;
    if (W && W.setImpactIslands) {
      const isl = ((C && C.islands) || []).map((i) => ({ x: i.x, z: i.z, radius: i.radius || i.r || 10, d: C.distanceToCenterline ? C.distanceToCenterline(i.x, i.z) - (i.radius || 0) : 0 }));
      isl.sort((a, b) => a.d - b.d);
      W.setImpactIslands(isl.slice(0, 12));
    }
    if (MANUAL) {
      fwPlan = [];
      whalePlan = [];
      nextShell = 1e9;
    } else {
      makeFireworkPlan();
      makeWhalePlan();
    }
    return true;
  }
  function stop() {
    if (!active && !built) return;
    active = false;
    ctx = null;
    fwPlan = [];
    whalePlan = [];
    if (built) clearAll();
  }
  // update(dt, time, state, raceTime) : appelé à chaque frame par main.js (avant TT.Water.update)
  function update(dt, time, state, raceTime) {
    if (!active || !built) return;
    const t0 = performance.now();
    frame++;
    lastTime = time;
    if (!(dt > 0)) return;
    if (dt > 0.05) dt = 0.05;
    showT += dt;
    if (goT < 0 && state && state !== 'countdown') goT = showT - (raceTime > 0 ? raceTime : 0);
    const cam = (ctx && ctx.camera) || (TT._dbg && TT._dbg.camera);
    if (cam) {
      camPos.copy(cam.position);
      camRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
      // taille des points : px par mètre à 1 m
      if (renderer && renderer.getDrawingBufferSize) {
        renderer.getDrawingBufferSize(_sizeV);
        sparkPts.material.uniforms.uScale.value = _sizeV.y / (2 * Math.tan((cam.fov * Math.PI) / 360));
      }
    }
    if (state === 'countdown' || state === 'race' || NOW) schedule();
    updateRockets(dt);
    updateSparks(dt);
    updateGlows(dt);
    updateWaterFx(dt);
    updatePuffs(dt);
    updateWhales(dt);
    updateFlashes(dt);
    updateOverlay(dt);
    pumpSounds(dt);
    measure();
    const ms = performance.now() - t0;
    stat.ms = stat.ms * 0.95 + ms * 0.05;
    if (ms > stat.msMax && showT > 1) stat.msMax = ms;
  }
  const _sizeV = new THREE.Vector2();

  // Débogage : lâche une baleine (devant le joueur si pas de position)
  function dropWhale(o) {
    o = o || {};
    if (!built) return null;
    const H = o.H || 60;
    let x = o.x, z = o.z;
    if (x == null || z == null) {
      const sp = findSpot(Math.sqrt((2 * H) / G), o.d || 90, o.d || 90, o.lat || 25, o.lat || 25, o.side || 1, 0, 0, cand);
      if (!sp) return null;
      x = sp.x;
      z = sp.z;
    }
    if (!active) {
      active = true;
      showT = 0;
      goT = 0;
      ctx = ctx || { racers: TT._dbg && TT._dbg.racers, player: TT._dbg && TT._dbg.player, camera: TT._dbg && TT._dbg.camera };
      fwPlan = [];
      whalePlan = [];
      nextShell = 1e9;
    }
    const w = dropWhaleAt(x, z, H, o.scale);
    return w ? { x, z, T: w.T } : null;
  }

  TT.Spectacle = {
    init,
    start,
    stop,
    update,
    dropWhale,
    get active() { return active; },
    get enabled() { return !OFF; },
    stats() {
      return {
        active, level: levelId, showT: +showT.toFixed(2), go: goT >= 0, raceT: goT >= 0 ? +(showT - goT).toFixed(2) : 0,
        sparks: SP.n, drops: DR.n, puffs: PF.n, rockets: stat.rockets, bursts: stat.bursts, shellsAir: stat.shellsAir, shellsWater: stat.shellsWater,
        whales: stat.whales, whalesActive: whales.filter((w) => w.on).length, impacts: stat.impacts, waves: TT.Water && TT.Water.impactCount,
        maxSparks: stat.maxSparks, maxDrops: stat.maxDrops,
        maxWaveAmpNearPlayer: +stat.maxWaveAmpNearPlayer.toFixed(2), maxWaveHNearPlayer: +stat.maxWaveHNearPlayer.toFixed(2),
        airMax: stat.airMax.map((v) => +(v || 0).toFixed(2)), airHMax: stat.airHMax.map((v) => +(v || 0).toFixed(2)), dunks: stat.dunks,
        ms: +stat.ms.toFixed(2), msMax: +stat.msMax.toFixed(2), whalesPlanned: whalePlan.length + whalePlan.filter((w) => w.pair).length,
        low: LOW,
      };
    },
  };
})();
