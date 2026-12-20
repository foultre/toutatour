// TOUTATOUR — effets d'eau et de fête (TT.FX), tout en vraie géométrie 3D (aucun sprite billboard).
//
// Continu, par jet ski attaché :
//   - sillage d'écume blanc sur l'eau : deux rubans latéraux qui partent des flancs arrière, sur l'eau,
//     hors de la coque. Coupés en l'air (nouveau segment au retour, fondu ~0,25 s). Le centre est un
//     filet étroit derrière la buse. Suit la houle (TT.Water.sample), s'élargit et se dissout avec l'âge ;
//   - jet de pompe (tuyère) : piloté par le gaz (ski.input.throttle) et la pompe (intakeWet, rpm),
//     pas par la vitesse. Plein gaz = jet visible même à l'arrêt. Gaz coupé = plus d'eau neuve, extinction
//     en ~0,3 s. Gaz partiel = proportionnel. Boost = plus long et plus haut. Frein / marche arrière =
//     pas de jet arrière. Pompe hors de l'eau = rien, juste une giclée au décrochage.
//     Joueur : filet étroit (≈0,3 m à la buse, s'évase un peu), parti à la flottaison sous le tableau,
//     arc qui monte vers l'arrière puis retombe. Les ~2,5 m côté caméra restent transparents pour
//     laisser voir toute la coque ; l'on/off se lit sur l'écume de buse, la crête et les gouttes.
//     IA : nappe plus large. Fondu près de la caméra (1,4→3,8 m) ;
//   - vague d'étrave : deux nappes d'écume en V au ras de l'eau, plus marquée côté extérieur en virage.
// Ponctuel (événements uniquement) : couronne d'eau (cylindre ouvert qui s'élève, s'évase, retombe),
//   gouttes 3D instanciées (icosaèdres toon, balistique g = 9.81 + traînée), anneau d'écume plat.
//
// API (contrat) : init(scene[, renderer]), attach(racer), update(dt, camera), splash(pos, intensity),
//   sparkle(pos, color), bubbleBurst(pos), confetti(pos), setSpeedLines(on) [no-op], clear()
// Extras : detach(racer), stats().
// Événements écoutés (main.js ne doit PAS appeler en double) :
//   'land'     → splash si impact ≥ 3.5 m/s ET state.lastAirTime ≥ 0.35 s (intensity = clamp(impact/8, 0.3, 1.6))
//   'bonus'    → sparkle     'sharkHit' → bubbleBurst     'buoyHit' → petit plouf (0.35)
// Gouttes / éclats : rien à moins de 6 m de la caméra (fondu 6→9 m). Celles du jet fondent comme la
// gerbe (1,6→3,6 m) pour rester lisibles derrière le joueur. Draw calls FX ≤ 10.
// clear() détache tous les racers : rappeler attach() ensuite (attach est idempotent).
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const PAL = TT.PALETTE || {};
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const GRAV = (TT.CONFIG && TT.CONFIG.gravity) || 9.81;
  const rand = Math.random;
  const rr = (a, b) => a + (b - a) * rand();
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);

  // ---------------------------------------------------------------- budgets
  const MAX_R = 8;           // slots racers (sillage / étrave / gerbe partagés : 1 draw call chacun)
  const MAX_DROPS = 600;     // gouttes + bulles (InstancedMesh)
  const MAX_STARS = 80;      // éclats bonus (InstancedMesh)
  const MAX_CONF = 320;      // confettis (InstancedMesh)
  const MAX_RINGS = 48;      // anneaux d'écume (InstancedMesh)
  const MAX_CROWNS = 4;      // couronnes d'eau
  const WAKE_N = 44;         // points de sillage par racer
  const WAKE_LIFE = 3.6;     // s
  const NB = 6;              // points le long de chaque bras d'étrave
  const FU = 10, FV = 7;     // grille de la nappe arrière
  const NEAR0 = 6, NEAR1 = 9; // fondu près de la caméra (m)

  // ---------------------------------------------------------------- état
  let scene = null;
  let renderer = null;
  let built = false;
  let time = 0;
  let frame = 0;
  const camPos = new THREE.Vector3();
  let haveCam = false;
  const entries = []; // { racer, slot, lastLand, air, fanStr, gnd, foam, wake }

  const _v = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _noz = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  const _m = new THREE.Matrix4();
  const _e = new THREE.Euler();
  const _up = new THREE.Vector3(0, 1, 0);
  // Repère coque (pose rendue) et point d'émission du sillage. Réutilisés, jamais réalloués.
  const basis = { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0, m20: 0, m21: 0, m22: 1, px: 0, py: 0, pz: 0 };
  const EM = { cy: 0, cx: 0, cz: 0, lx: 0, lz: 0, rx: 0, rz: 0, hx: 0, hz: 0 };
  let hx = 0, hy = 0, hz = 0, ax = 0, az = 0;
  const _n = new THREE.Vector3();
  const _c = new THREE.Color();
  const ZERO = new THREE.Vector3();
  const EMPTY_STATE = {};

  const col = (hex, fb) => new THREE.Color(hex != null ? hex : fb);
  const C_FOAM = col(PAL.foam, 0xf3fffe);
  const C_SHAL = col(PAL.seaShallow, 0x52d4cf);
  const C_MID = col(PAL.seaMid, 0x17a3c7);
  const C_DEEP = col(PAL.seaDeep, 0x0b6f9c);
  const C_GOLD = col(PAL.gold, 0xf6c744);
  const C_RIM = new THREE.Color().copy(C_MID).lerp(C_DEEP, 0.35);
  const C_SHADE = new THREE.Color().copy(C_FOAM).lerp(C_SHAL, 0.55);
  const C_DROP_A = new THREE.Color().copy(C_FOAM);
  const C_DROP_B = new THREE.Color().copy(C_FOAM).lerp(C_SHAL, 0.6);
  const CONFETTI_COLORS = [
    PAL.buoyRed || 0xf0433a, PAL.buoyYellow || 0xffd23f, PAL.leaf || 0x3fbf6a, PAL.seaShallow || 0x52d4cf,
    0xff6fb5, 0x9a5cf0, 0xff9a2e, PAL.skyTop || 0x2fb8d6,
  ].map((h) => new THREE.Color(h));

  // ---------------------------------------------------------------- eau (défensif)
  const wOut = { height: 0, normal: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3() };
  // y (facultatif) : hauteur de l'objet. N'est transmise qu'au niveau des tubes sous-marins (choix mer / eau du tube) ;
  // ailleurs l'appel est strictement le même qu'avant.
  let TUBE = false;
  function refreshTube() { TUBE = !!(TT.Course && TT.Course.isTube && TT.Course.isTube()); }
  function waterH(x, z, y) {
    const W = TT.Water;
    if (W) {
      try {
        let h;
        if (typeof W.heightAt === 'function') h = TUBE ? W.heightAt(x, z, W.time, y) : W.heightAt(x, z, W.time);
        else if (typeof W.sample === 'function') h = W.sample(x, z, wOut).height;
        if (Number.isFinite(h)) return h;
      } catch (e) { /* eau pas prête */ }
    }
    return 0;
  }
  function sampleWater(x, z, y) {
    const W = TT.Water;
    let ok = false;
    if (W && typeof W.sample === 'function') {
      try {
        const r = TUBE ? W.sample(x, z, wOut, undefined, y) : W.sample(x, z, wOut);
        if (r && r !== wOut) { wOut.height = r.height; if (r.normal) wOut.normal.copy(r.normal); }
        ok = Number.isFinite(wOut.height);
      } catch (e) { ok = false; }
    }
    if (!ok) { wOut.height = waterH(x, z, y); wOut.normal.set(0, 1, 0); }
    else if (!(wOut.normal.y > 0.05)) wOut.normal.set(0, 1, 0);
    return wOut;
  }
  const camDist2 = (x, y, z) => {
    const dx = x - camPos.x, dy = y - camPos.y, dz = z - camPos.z;
    return dx * dx + dy * dy + dz * dz;
  };
  const nearFactor = (x, y, z) => (haveCam ? smooth(NEAR0, NEAR1, Math.sqrt(camDist2(x, y, z))) : 1);
  // Gouttes du jet (ring < 0) : même fenêtre que la nappe, sinon elles disparaissent dans la chase.
  const plumeNear = (x, y, z) => (haveCam ? smooth(1.6, 3.6, Math.sqrt(camDist2(x, y, z))) : 1);

  // ---------------------------------------------------------------- GLSL
  const GLSL_NOISE = `
    float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
      float a = hash12(i), b = hash12(i+vec2(1.0,0.0)), c = hash12(i+vec2(0.0,1.0)), d = hash12(i+vec2(1.0,1.0));
      return mix(mix(a,b,f.x), mix(c,d,f.x), f.y); }
  `;
  const GLSL_OUT = `
    #include <encodings_fragment>
  `;
  const NEAR_GLSL = `smoothstep(${NEAR0.toFixed(1)}, ${NEAR1.toFixed(1)}, -mv.z)`;
  // Gerbe : fondue seulement si elle entre dans l'objectif. La chase est à ~8 m, le jet doit rester plein.
  const FAN_NEAR_GLSL = `smoothstep(1.4, 3.8, -mv.z)`;

  // ================================================================ POOLS INSTANCIÉS (gouttes, éclats, confettis)
  // mode 0 = goutte (étirée dans le sens de la vitesse), 1 = rotation libre (étoiles, confettis)
  function toonMat(opts) {
    return new THREE.MeshToonMaterial(Object.assign({ color: 0xffffff, gradientMap: TT.toonGradient ? TT.toonGradient() : null }, opts));
  }
  function makePool(max, geom, mat, mode, name) {
    const mesh = new THREE.InstancedMesh(geom, mat, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.name = name;
    const F = (k) => new Float32Array(max * (k || 1));
    return {
      max, mesh, mode, n: 0,
      pos: F(3), vel: F(3), col: mesh.instanceColor.array,
      life: F(), maxLife: F(), size: F(), grav: F(), drag: F(), ring: F(), floor: F(), spin: F(), aux: F(),
      flt: new Uint8Array(max),
    };
  }
  let DROPS = null, STARS = null, CONF = null;

  function spawn(P, x, y, z, vx, vy, vz, life, size, c, grav, drag, ring, floorY) {
    if (!P || P.n >= P.max) return -1;
    const i = P.n++, i3 = i * 3;
    P.pos[i3] = x; P.pos[i3 + 1] = y; P.pos[i3 + 2] = z;
    P.vel[i3] = vx; P.vel[i3 + 1] = vy; P.vel[i3 + 2] = vz;
    P.col[i3] = c.r; P.col[i3 + 1] = c.g; P.col[i3 + 2] = c.b;
    P.life[i] = life; P.maxLife[i] = life; P.size[i] = size;
    P.grav[i] = grav; P.drag[i] = drag; P.ring[i] = ring; P.floor[i] = floorY;
    P.spin[i] = 0; P.aux[i] = rand() * 6.283; P.flt[i] = 0;
    return i;
  }
  function kill(P, i) {
    const l = --P.n;
    if (i === l) return;
    const i3 = i * 3, l3 = l * 3;
    for (let k = 0; k < 3; k++) { P.pos[i3 + k] = P.pos[l3 + k]; P.vel[i3 + k] = P.vel[l3 + k]; P.col[i3 + k] = P.col[l3 + k]; }
    P.life[i] = P.life[l]; P.maxLife[i] = P.maxLife[l]; P.size[i] = P.size[l]; P.grav[i] = P.grav[l];
    P.drag[i] = P.drag[l]; P.ring[i] = P.ring[l]; P.floor[i] = P.floor[l]; P.spin[i] = P.spin[l];
    P.aux[i] = P.aux[l]; P.flt[i] = P.flt[l];
  }
  function dropColor() { return _c.copy(C_DROP_A).lerp(C_DROP_B, rand() * rand()); }

  function updatePool(P, dt, isConf) {
    const pos = P.pos, vel = P.vel;
    let ringsLeft = 3;
    let i = 0;
    while (i < P.n) {
      const life = (P.life[i] -= dt);
      if (life <= 0) { kill(P, i); continue; }
      const i3 = i * 3;
      let vx = vel[i3], vy = vel[i3 + 1], vz = vel[i3 + 2];
      vy -= GRAV * P.grav[i] * dt;
      let k = P.drag[i];
      if (isConf) {
        const age = P.maxLife[i] - life;
        k = Math.min(k, 0.15 + age * 3.5); // tir puis voletage
        vx += Math.sin(time * 3.1 + P.aux[i]) * 2.0 * dt;
        vz += Math.cos(time * 2.7 + P.aux[i] * 1.3) * 2.0 * dt;
      }
      const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const f = 1 / (1 + k * sp * dt); // traînée quadratique (implicite, stable)
      vx *= f; vy *= f; vz *= f;
      const x = (pos[i3] += vx * dt);
      let y = (pos[i3 + 1] += vy * dt);
      const z = (pos[i3 + 2] += vz * dt);
      if (y < P.floor[i] + 2.5 && ((i + frame) & 3) === 0) P.floor[i] = waterH(x, z, P.floor[i] + 0.3);
      const fl = P.floor[i];
      if (y < fl && vy < 0) {
        if (isConf) {
          pos[i3 + 1] = y = fl + 0.02; vy = 0; vx *= 0.5; vz *= 0.5; P.grav[i] = 0; P.flt[i] = 1;
          if (life > 0.8) P.life[i] = 0.8;
        } else {
          if (P.ring[i] > 0 && ringsLeft > 0 && rand() < P.ring[i] && R.count < MAX_RINGS - 12) {
            const s = P.size[i];
            spawnRing(x, z, s * 1.5, 0.25 + s * 6, 0.5 + s * 4, 0, 0.8, 0, fl);
            ringsLeft--;
          }
          kill(P, i);
          continue;
        }
      }
      vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      i++;
    }
    // matrices
    const mesh = P.mesh;
    for (i = 0; i < P.n; i++) {
      const i3 = i * 3;
      const x = pos[i3], y = pos[i3 + 1], z = pos[i3 + 2];
      const life = P.life[i], ml = P.maxLife[i];
      const nf = P.mode === 0 && P.ring[i] < 0 ? plumeNear(x, y, z) : nearFactor(x, y, z);
      let s = P.size[i] * nf;
      if (P.mode === 0) {
        s *= Math.min(1, life * 4);
        const vx = vel[i3], vy = vel[i3 + 1], vz = vel[i3 + 2];
        const sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (sp > 0.05) { _n.set(vx / sp, vy / sp, vz / sp); _q.setFromUnitVectors(_up, _n); } else _q.identity();
        const st = 1 + Math.min(1.25, sp * 0.09);
        _s.set(s, s * st, s);
      } else {
        const age = ml - life;
        if (isConf) s *= Math.min(1, life * 2);
        else s *= Math.min(1, age * 8) * (0.4 + 0.6 * life / ml);
        const a = P.aux[i], w = P.spin[i];
        _e.set(a + time * w, a * 1.7 + time * w * 0.6, a * 0.3 + time * w * 0.25);
        _q.setFromEuler(_e);
        _s.set(s, s, s);
      }
      _v.set(x, y, z);
      _m.compose(_v, _q, _s);
      mesh.setMatrixAt(i, _m);
    }
    mesh.count = P.n;
    if (P.n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
  }

  function buildPools() {
    const dropGeo = new THREE.SphereGeometry(1, 12, 9);
    dropGeo.scale(0.62, 1.22, 0.62);
    DROPS = makePool(MAX_DROPS, dropGeo,
      toonMat({ emissive: 0x14303c, transparent: true, opacity: 0.82, depthWrite: false }), 0, 'fx-drops');
    DROPS.mesh.renderOrder = 4;
    // étoile 5 branches extrudée
    const sh = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2 + Math.PI / 2, r = k % 2 === 0 ? 1 : 0.45;
      if (k === 0) sh.moveTo(Math.cos(a) * r, Math.sin(a) * r); else sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.35, bevelEnabled: false });
    sg.translate(0, 0, -0.175);
    STARS = makePool(MAX_STARS, sg, toonMat({ emissive: 0x6a4800 }), 1, 'fx-stars');
    STARS.mesh.renderOrder = 4;
    CONF = makePool(MAX_CONF, new THREE.PlaneGeometry(1, 0.55), toonMat({ side: THREE.DoubleSide }), 1, 'fx-confetti');
    CONF.mesh.renderOrder = 4;
  }

  // ================================================================ ANNEAUX D'ÉCUME (InstancedMesh)
  const R = {
    count: 0,
    x: new Float32Array(MAX_RINGS), z: new Float32Array(MAX_RINGS), y: new Float32Array(MAX_RINGS),
    t: new Float32Array(MAX_RINGS), life: new Float32Array(MAX_RINGS),
    r0: new Float32Array(MAX_RINGS), r1: new Float32Array(MAX_RINGS),
    fill: new Float32Array(MAX_RINGS), alpha: new Float32Array(MAX_RINGS), seed: new Float32Array(MAX_RINGS),
    mesh: null, data: null,
  };
  function spawnRing(x, z, r0, r1, life, fill, alpha, delay, y) {
    if (R.count >= MAX_RINGS) return;
    if (haveCam && (x - camPos.x) * (x - camPos.x) + (z - camPos.z) * (z - camPos.z) > 160 * 160) return;
    const i = R.count++;
    R.x[i] = x; R.z[i] = z; R.y[i] = y || 0; R.t[i] = -(delay || 0); R.life[i] = life;
    R.r0[i] = r0; R.r1[i] = r1; R.fill[i] = fill; R.alpha[i] = alpha; R.seed[i] = rand() * 50;
  }
  function killRing(i) {
    const l = --R.count;
    if (i === l) return;
    R.x[i] = R.x[l]; R.z[i] = R.z[l]; R.y[i] = R.y[l]; R.t[i] = R.t[l]; R.life[i] = R.life[l];
    R.r0[i] = R.r0[l]; R.r1[i] = R.r1[l]; R.fill[i] = R.fill[l]; R.alpha[i] = R.alpha[l]; R.seed[i] = R.seed[l];
  }
  const RING_VS = `
    attribute vec4 aRing; varying vec4 vRing; varying vec2 vLocal; varying float vNear;
    void main(){
      vRing = aRing; vLocal = position.xz;
      vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      vNear = ${NEAR_GLSL};
      gl_Position = projectionMatrix * mv;
    }
  `;
  const RING_FS = `
    uniform vec3 uFoam; uniform vec3 uShade; uniform vec3 uRim;
    varying vec4 vRing; varying vec2 vLocal; varying float vNear;
    ${GLSL_NOISE}
    void main(){
      float age = vRing.x; float seed = vRing.w;
      float r = length(vLocal); float an = atan(vLocal.y, vLocal.x);
      float wob = 0.05 * sin(an * 7.0 + seed) + 0.035 * sin(an * 13.0 - seed * 2.0);
      float inner = vRing.y > 0.5 ? mix(0.0, 0.84, sqrt(age)) : mix(0.5, 0.86, age);
      float outer = 0.96 + wob * 0.5;
      if (r > outer || r < inner + wob) discard;
      float n = vnoise(vLocal * 5.0 + seed) * 0.7 + vnoise(vLocal * 11.0 - seed) * 0.3;
      if (n < age * 1.05 - 0.15) discard;
      vec3 c = uFoam;
      if (r < inner + wob + 0.07 || n < age * 1.05 - 0.03) c = uShade;
      if (r > outer - 0.05) c = uRim;
      float al = vRing.z * (1.0 - age * age * 0.6) * vNear;
      if (al < 0.02) discard;
      gl_FragColor = vec4(c, al);
      ${GLSL_OUT}
    }
  `;
  function buildRings() {
    const g = new THREE.CircleGeometry(1, 40);
    g.rotateX(-Math.PI / 2);
    R.data = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RINGS * 4), 4);
    R.data.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aRing', R.data);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uFoam: { value: C_FOAM.clone() }, uShade: { value: C_SHADE.clone() }, uRim: { value: new THREE.Color().copy(C_SHAL).lerp(C_MID, 0.3) } },
      vertexShader: RING_VS, fragmentShader: RING_FS,
      transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6,
      toneMapped: false,
    });
    R.mesh = new THREE.InstancedMesh(g, mat, MAX_RINGS);
    R.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    R.mesh.count = 0;
    R.mesh.frustumCulled = false;
    R.mesh.renderOrder = 3;
    R.mesh.name = 'fx-rings';
  }
  function updateRings(dt) {
    let i = 0;
    while (i < R.count) {
      const t = (R.t[i] += dt);
      if (t >= R.life[i]) { killRing(i); continue; }
      i++;
    }
    const d = R.data.array;
    for (i = 0; i < R.count; i++) {
      const t = R.t[i];
      const f = Math.max(0, t / R.life[i]);
      const e = 1 - (1 - f) * (1 - f);
      const rad = t < 0 ? 0.0001 : R.r0[i] + (R.r1[i] - R.r0[i]) * e;
      const w = sampleWater(R.x[i], R.z[i], R.y[i]);
      _q.setFromUnitVectors(_up, w.normal);
      _v.set(R.x[i], w.height + 0.07, R.z[i]);
      _s.set(rad, rad, rad);
      _m.compose(_v, _q, _s);
      R.mesh.setMatrixAt(i, _m);
      d[i * 4] = f; d[i * 4 + 1] = R.fill[i]; d[i * 4 + 2] = R.alpha[i]; d[i * 4 + 3] = R.seed[i];
    }
    R.mesh.count = R.count;
    if (R.count > 0) { R.mesh.instanceMatrix.needsUpdate = true; R.data.needsUpdate = true; }
  }

  // ================================================================ COURONNES D'EAU
  const crowns = [];
  const CROWN_VS = `
    uniform float uFlare;
    varying float vH; varying float vAng; varying float vNear; varying float vFres;
    void main(){
      vec3 p = position; float h = p.y;
      float rad = 1.0 + uFlare * h * h;
      vAng = atan(p.z, p.x); vH = h;
      vec4 mv = modelViewMatrix * vec4(p.x * rad, h, p.z * rad, 1.0);
      vNear = ${NEAR_GLSL};
      vec3 nv = normalize(normalMatrix * vec3(p.x, -uFlare * h * 0.6, p.z));
      vFres = abs(dot(nv, normalize(-mv.xyz)));
      gl_Position = projectionMatrix * mv;
    }
  `;
  const CROWN_FS = `
    uniform float uAge; uniform float uSeed; uniform float uSpikes; uniform float uAlpha;
    uniform vec3 uFoam; uniform vec3 uShal; uniform vec3 uRim;
    varying float vH; varying float vAng; varying float vNear; varying float vFres;
    ${GLSL_NOISE}
    void main(){
      float a = vAng / 6.2831853 * uSpikes + uSeed;
      float cell = floor(a); float f = fract(a);
      float tip = 0.6 + 0.4 * hash12(vec2(cell, uSeed));
      float spike = pow(1.0 - abs(f - 0.5) * 2.0, 1.5);
      float cut = mix(0.42, 1.0, spike) * tip * (1.0 - 0.4 * uAge);
      if (vH > cut) discard;
      float n = vnoise(vec2(vAng * 3.0, vH * 5.0 - uAge * 2.0) + uSeed);
      if (n < (uAge - 0.45) * 2.2) discard;
      vec3 c = gl_FrontFacing ? uFoam : mix(uFoam, uShal, 0.6);
      if (vH < 0.25) c = mix(c, uShal, 0.5);
      float st = abs(fract(vAng * 1.1140846 + uSeed * 0.37) - 0.5);
      if (st < 0.035 && vH > 0.18 && vH < cut - 0.15) c = mix(c, uShal, 0.6);
      if (vH > cut - 0.06) c = uRim;
      // nappe translucide : plus opaque vue de biais (bords), plus claire de face
      float al = uAlpha * vNear * mix(0.95, 0.4, vFres);
      if (al < 0.02) discard;
      gl_FragColor = vec4(c, al);
      ${GLSL_OUT}
    }
  `;
  function buildCrowns() {
    const g = new THREE.CylinderGeometry(1, 1, 1, 40, 5, true);
    g.translate(0, 0.5, 0);
    const base = new THREE.ShaderMaterial({
      uniforms: {
        uFlare: { value: 0.7 }, uAge: { value: 0 }, uSeed: { value: 0 }, uSpikes: { value: 13 }, uAlpha: { value: 1 },
        uFoam: { value: C_FOAM.clone() }, uShal: { value: C_SHAL.clone() }, uRim: { value: C_RIM.clone() },
      },
      vertexShader: CROWN_VS, fragmentShader: CROWN_FS,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    for (let i = 0; i < MAX_CROWNS; i++) {
      const m = new THREE.Mesh(g, i === 0 ? base : base.clone());
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 8;
      m.name = 'fx-crown';
      crowns.push({ mesh: m, active: false, t: 0, life: 1, x: 0, y: 0, z: 0, r0: 1, r1: 2, h: 1 });
    }
  }
  function spawnCrown(x, z, r0, r1, h, life, y) {
    let c = null;
    for (let i = 0; i < crowns.length; i++) if (!crowns[i].active) { c = crowns[i]; break; }
    if (!c) {
      c = crowns[0];
      for (let i = 1; i < crowns.length; i++) if (crowns[i].t / crowns[i].life > c.t / c.life) c = crowns[i];
    }
    c.active = true; c.t = 0; c.life = life; c.x = x; c.y = y || 0; c.z = z; c.r0 = r0; c.r1 = r1; c.h = h;
    const u = c.mesh.material.uniforms;
    u.uSeed.value = rand() * 40;
    u.uSpikes.value = Math.round(rr(10, 15));
    c.mesh.visible = true;
  }
  function updateCrowns(dt) {
    for (let i = 0; i < crowns.length; i++) {
      const c = crowns[i];
      if (!c.active) continue;
      c.t += dt;
      const f = c.t / c.life;
      if (f >= 1) { c.active = false; c.mesh.visible = false; continue; }
      const w = sampleWater(c.x, c.z, c.y);
      const e = 1 - (1 - f) * (1 - f);
      const rad = c.r0 + (c.r1 - c.r0) * e;
      const hh = c.h * Math.pow(Math.sin(Math.PI * Math.min(1, f * 1.15)), 0.6) + 0.02;
      c.mesh.position.set(c.x, w.height - 0.12, c.z);
      _n.copy(w.normal).lerp(_up, 0.5).normalize();
      c.mesh.quaternion.setFromUnitVectors(_up, _n);
      c.mesh.scale.set(rad, hh, rad);
      const u = c.mesh.material.uniforms;
      u.uAge.value = f;
      u.uAlpha.value = 0.92 * (1 - Math.max(0, (f - 0.7) / 0.3));
    }
  }

  // ================================================================ SILLAGE + VAGUE D'ÉTRAVE (1 géométrie, 1 draw call)
  const WAKE_VS = `
    attribute vec4 aData; varying vec4 vData; varying vec2 vW;
    void main(){
      vData = aData;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vW = wp.xz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
  const WAKE_FS = `
    uniform vec3 uFoam; uniform vec3 uShade;
    varying vec4 vData; varying vec2 vW;
    ${GLSL_NOISE}
    void main(){
      float t = vData.y; float str = vData.z;
      if (t >= 1.0 || str < 0.02) discard;
      float edge = 1.0 - abs(vData.x);
      float n = vnoise(vW * 0.55) * 0.55 + vnoise(vW * 1.7 + 4.0) * 0.30 + vnoise(vW * 4.2 + 1.7) * 0.15;
      // Jeune : bande pleine, bords fondus (pas de traits cassés à la coque). Vieux : l'écume se déchire.
      float young = 1.0 - smoothstep(0.2, 0.9, t);
      float core = smoothstep(0.0, 0.16, edge);
      float torn = core * 0.45 + n * 0.85 - 0.42;
      float band = mix(torn, core, young);
      if (band < 0.12) discard;
      vec3 c = band < 0.22 ? uShade : uFoam;
      float a = str * (0.4 + 0.5 * young) * smoothstep(0.12, 0.4, band);
      gl_FragColor = vec4(c, a);
      ${GLSL_OUT}
    }
  `;
  const WV = WAKE_N * 6;           // sommets sillage par slot
  const BV = 2 * NB * 2;           // sommets étrave par slot
  const SV = WV + BV;              // sommets par slot
  const IDX_PER_SLOT = (WAKE_N - 1) * 18 + 2 * (NB - 1) * 6;
  const W = { geom: null, mesh: null, pos: null, dat: null, idx: null, index: null };
  function buildWake() {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uFoam: { value: C_FOAM.clone() }, uShade: { value: C_SHADE.clone() } },
      vertexShader: WAKE_VS, fragmentShader: WAKE_FS,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      toneMapped: false,
    });
    const idx = new Uint16Array(MAX_R * IDX_PER_SLOT);
    let o = 0;
    for (let sl = 0; sl < MAX_R; sl++) {
      const base = sl * SV;
      for (let k = 0; k < WAKE_N - 1; k++) {
        const a = base + k * 6, b = base + (k + 1) * 6;
        for (let s = 0; s < 6; s += 2) {
          idx[o++] = a + s; idx[o++] = a + s + 1; idx[o++] = b + s;
          idx[o++] = b + s; idx[o++] = a + s + 1; idx[o++] = b + s + 1;
        }
      }
      for (let side = 0; side < 2; side++) {
        const sb = base + WV + side * NB * 2;
        for (let j = 0; j < NB - 1; j++) {
          const a = sb + j * 2, b = sb + (j + 1) * 2;
          idx[o++] = a; idx[o++] = a + 1; idx[o++] = b;
          idx[o++] = b; idx[o++] = a + 1; idx[o++] = b + 1;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    W.pos = new THREE.BufferAttribute(new Float32Array(MAX_R * SV * 3), 3);
    W.dat = new THREE.BufferAttribute(new Float32Array(MAX_R * SV * 4), 4);
    W.pos.setUsage(THREE.DynamicDrawUsage);
    W.dat.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', W.pos);
    g.setAttribute('aData', W.dat);
    W.idx = idx;
    W.index = new THREE.BufferAttribute(idx, 1);
    g.setIndex(W.index);
    W.geom = g;
    W.mesh = new THREE.Mesh(g, mat);
    W.mesh.frustumCulled = false;
    W.mesh.renderOrder = 2;
    W.mesh.name = 'fx-wake';
  }
  function zeroSlot(slot) {
    W.pos.array.fill(0, slot * SV * 3, (slot + 1) * SV * 3);
    W.dat.array.fill(0, slot * SV * 4, (slot + 1) * SV * 4);
    W.pos.needsUpdate = true; W.dat.needsUpdate = true;
    F.pos.array.fill(0, slot * FU * FV * 3, (slot + 1) * FU * FV * 3);
    F.dat.array.fill(0, slot * FU * FV * 4, (slot + 1) * FU * FV * 4);
    F.pos.needsUpdate = true; F.dat.needsUpdate = true;
  }
  function createWakeState() {
    const A = () => new Float32Array(WAKE_N);
    return {
      py: A(), px: A(), pz: A(), elx: A(), elz: A(), erx: A(), erz: A(), rx: A(), rz: A(),
      birth: A(), str: A(), spd: A(), fd: A(),
      hc: A(), cx: A(), cz: A(), hl: A(), lx: A(), lz: A(), hr: A(), rxs: A(), rzs: A(),
      sampled: new Uint8Array(WAKE_N), brk: new Uint8Array(WAKE_N),
      saL: 0.1, soL: 0.08, saR: 0.1, soR: 0.08,
      h: 0, n: 0, cut: true,
    };
  }
  function wakeSetHead(w, str, spd, fd, brk) {
    const h = w.h;
    w.px[h] = EM.cx; w.pz[h] = EM.cz; w.py[h] = EM.cy;
    w.elx[h] = EM.lx; w.elz[h] = EM.lz; w.erx[h] = EM.rx; w.erz[h] = EM.rz;
    w.rx[h] = EM.hx; w.rz[h] = EM.hz;
    w.str[h] = str; w.spd[h] = spd; w.fd[h] = fd; w.birth[h] = time;
    w.brk[h] = brk; w.sampled[h] = 0;
  }
  function wakeCommit(w) {
    const o = w.h, h = (w.h + 1) % WAKE_N;
    w.px[h] = w.px[o]; w.pz[h] = w.pz[o]; w.py[h] = w.py[o];
    w.elx[h] = w.elx[o]; w.elz[h] = w.elz[o]; w.erx[h] = w.erx[o]; w.erz[h] = w.erz[o];
    w.rx[h] = w.rx[o]; w.rz[h] = w.rz[o];
    w.str[h] = w.str[o]; w.spd[h] = w.spd[o]; w.fd[h] = w.fd[o]; w.birth[h] = w.birth[o];
    w.brk[h] = 0; w.sampled[h] = 0;
    w.h = h;
    if (w.n < WAKE_N) w.n++;
  }
  function wakeRecord(w, emitting, fd, speed) {
    if (!emitting) { w.cut = true; return; }
    if (w.n > 0 && !w.cut) {
      const tx = EM.cx - w.px[w.h], tz = EM.cz - w.pz[w.h];
      if (tx * tx + tz * tz > 196) { w.n = 0; w.cut = true; }
    }
    const str = smooth(1.2, 8, speed) * fd;
    if (w.cut || w.n === 0) {
      // Fin de l'ancien ruban figée, puis un point de coupure (pas de quad vers l'atterrissage),
      // puis la tête vivante qui s'en éloigne. Rien ne relie le décollage à l'amerrissage.
      if (w.n > 0) wakeCommit(w);
      else { w.n = 1; wakeSetHead(w, 0, speed, 0, 1); }
      wakeSetHead(w, str, speed, fd, 1);
      wakeCommit(w);
      wakeSetHead(w, str, speed, fd, 0);
      w.cut = false;
      return;
    }
    wakeSetHead(w, str, speed, fd, 0);
    const prev = (w.h - 1 + WAKE_N) % WAKE_N;
    if (w.n < 2) { wakeCommit(w); return; }
    const dx = EM.cx - w.px[prev], dz = EM.cz - w.pz[prev];
    const seg = clamp(speed * 0.05, 0.4, 1.25);
    if (dx * dx + dz * dz > seg * seg) wakeCommit(w);
  }
  function sampleAt(x, z, H, GX, GZ, i, y) {
    const s = sampleWater(x, z, y);
    const ny = s.normal.y > 0.3 ? s.normal.y : 0.3;
    H[i] = s.height;
    GX[i] = -s.normal.x / ny;
    GZ[i] = -s.normal.z / ny;
  }
  function setV(A, v, x, y, z) { const o = v * 3; A[o] = x; A[o + 1] = y; A[o + 2] = z; }
  function setD(A, v, a, b, c, d) { const o = v * 4; A[o] = a; A[o + 1] = b; A[o + 2] = c; A[o + 3] = d; }
  function copyPoint(P3, D4, dst, src) { // copie les 6 sommets d'un point (segments dégénérés)
    for (let j = 0; j < 6; j++) {
      const d3 = (dst + j) * 3, s3 = (src + j) * 3, d4 = (dst + j) * 4;
      P3[d3] = P3[s3]; P3[d3 + 1] = P3[s3 + 1]; P3[d3 + 2] = P3[s3 + 2];
      D4[d4] = 0; D4[d4 + 1] = 1; D4[d4 + 2] = 0; D4[d4 + 3] = 0;
    }
  }
  // Coupe le quad entre le sommet k-1 et k (k >= 1). Sinon le rétablit.
  function setWakeLink(slot, k, cut) {
    const A = W.idx;
    let o = slot * IDX_PER_SLOT + (k - 1) * 18;
    const base = slot * SV;
    const a = base + (k - 1) * 6;
    const b = base + k * 6;
    if (cut) {
      for (let s = 0; s < 18; s++) A[o++] = a;
    } else {
      for (let s = 0; s < 6; s += 2) {
        A[o++] = a + s; A[o++] = a + s + 1; A[o++] = b + s;
        A[o++] = b + s; A[o++] = a + s + 1; A[o++] = b + s + 1;
      }
    }
  }
  function wakeBuild(w, slot, stride) {
    const P3 = W.pos.array, D4 = W.dat.array;
    const base = slot * SV;
    const n = w.n;
    if (n < 2) {
      P3.fill(0, base * 3, (base + WV) * 3);
      D4.fill(0, base * 4, (base + WV) * 4);
      for (let k = 1; k < WAKE_N; k++) setWakeLink(slot, k, true);
      return;
    }
    const oldest = (w.h - n + 1 + WAKE_N) % WAKE_N;
    let k0 = 0;
    while (k0 < n - 1 && time - w.birth[(oldest + k0) % WAKE_N] > WAKE_LIFE) k0++;
    const start = Math.max(0, k0 - 1);
    const YL = 0.08;
    for (let k = start; k < n; k++) {
      const i = (oldest + k) % WAKE_N;
      const age = time - w.birth[i];
      const t = age > 0 ? (age < WAKE_LIFE ? age / WAKE_LIFE : 1) : 0;
      const spd = w.spd[i];
      const fd = w.fd[i];
      const ws = 0.6 + 0.4 * fd;
      const hwA = (0.045 + 0.16 * Math.sqrt(t)) * ws;
      const drift = age * (0.11 + 0.012 * spd) * (0.4 + 0.6 * fd);
      let prx = w.rx[i], prz = w.rz[i];
      if (k > 0 && !w.brk[i]) {
        const i0 = (oldest + k - 1) % WAKE_N;
        let tx = w.px[i] - w.px[i0], tz = w.pz[i] - w.pz[i0];
        const tl = Math.hypot(tx, tz);
        if (tl > 0.08) {
          tx /= tl; tz /= tl;
          let sx = -tz, sz = tx;
          if (sx * prx + sz * prz < 0) { sx = -sx; sz = -sz; }
          prx = sx; prz = sz;
        }
      }
      const cx = w.px[i], cz = w.pz[i];
      // Bord interne sur l'ancre (hors bau). Toute la largeur part vers l'extérieur.
      const outB = hwA;
      const lx = w.elx[i] - prx * (drift + outB), lz = w.elz[i] - prz * (drift + outB);
      const rxp = w.erx[i] + prx * (drift + outB), rzp = w.erz[i] + prz * (drift + outB);
      if (!w.sampled[i] || i === w.h || ((i + frame) % stride) === 0) {
        sampleAt(cx, cz, w.hc, w.cx, w.cz, i, w.py[i]);
        sampleAt(lx, lz, w.hl, w.lx, w.lz, i, w.py[i]);
        sampleAt(rxp, rzp, w.hr, w.rxs, w.rzs, i, w.py[i]);
        w.sampled[i] = 1;
      }
      const v = base + k * 6;
      // Filet central : pas dessiné (les deux bras latéraux suffisent, il passait sous la coque).
      setV(P3, v, cx, w.hc[i] + YL, cz);
      setV(P3, v + 1, cx, w.hc[i] + YL, cz);
      const adx = -prx * hwA, adz = -prz * hwA;
      setV(P3, v + 2, lx + adx, w.hl[i] + w.lx[i] * adx + w.lz[i] * adz + YL, lz + adz);
      setV(P3, v + 3, lx - adx, w.hl[i] - w.lx[i] * adx - w.lz[i] * adz + YL, lz - adz);
      setV(P3, v + 4, rxp + adx, w.hr[i] + w.rxs[i] * adx + w.rzs[i] * adz + YL, rzp + adz);
      setV(P3, v + 5, rxp - adx, w.hr[i] - w.rxs[i] * adx - w.rzs[i] * adz + YL, rzp - adz);
      const str = w.str[i];
      setD(D4, v, 0, 1, 0, 0); setD(D4, v + 1, 0, 1, 0, 0);
      setD(D4, v + 2, -1, t, str, 1); setD(D4, v + 3, 1, t, str, 1);
      setD(D4, v + 4, -1, t, str, 1); setD(D4, v + 5, 1, t, str, 1);
    }
    for (let k = 0; k < start; k++) copyPoint(P3, D4, base + k * 6, base + start * 6);
    for (let k = n; k < WAKE_N; k++) copyPoint(P3, D4, base + k * 6, base + (n - 1) * 6);
    for (let k = 1; k < WAKE_N; k++) {
      if (k < n) setWakeLink(slot, k, w.brk[(oldest + k) % WAKE_N] === 1);
      else setWakeLink(slot, k, false);
    }
  }
  // vague d'étrave : deux bras d'écume en V au ras de l'eau
  function bowBuild(slot, px, pz, fx, fz, rx, rz, speed, carve, gnd) {
    const P3 = W.pos.array, D4 = W.dat.array;
    const base = slot * SV + WV;
    const k2 = clamp((speed - 2) / 16, 0, 1);
    for (let side = 0; side < 2; side++) {
      const s = side === 0 ? -1 : 1;
      const outer = carve > 0 ? (s < 0 ? carve : 0) : (s > 0 ? -carve : 0);
      const inner = carve > 0 ? (s > 0 ? carve : 0) : (s < 0 ? -carve : 0);
      const str = gnd * smooth(0.05, 0.3, k2) * clamp(0.55 + 0.7 * outer - 0.4 * inner, 0, 1);
      const bx = px + fx * 1.05 + rx * s * 0.22, bz = pz + fz * 1.05 + rz * s * 0.22;
      const ex = px - fx * (0.6 + 0.9 * k2) + rx * s * (0.85 + 1.0 * k2 + 0.6 * outer);
      const ez = pz - fz * (0.6 + 0.9 * k2) + rz * s * (0.85 + 1.0 * k2 + 0.6 * outer);
      let dx = ex - bx, dz = ez - bz;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const qx = -dz, qz = dx; // perpendiculaire
      for (let j = 0; j < NB; j++) {
        const u = j / (NB - 1);
        const cx = bx + (ex - bx) * u, cz = bz + (ez - bz) * u;
        const hw = 0.07 + 0.28 * u;
        const h = str > 0.02 ? waterH(cx, cz, basis.py) + 0.07 : 0;
        const v = base + side * NB * 2 + j * 2;
        setV(P3, v, cx - qx * hw, h, cz - qz * hw);
        setV(P3, v + 1, cx + qx * hw, h, cz + qz * hw);
        const t = 0.15 + 0.75 * u;
        setD(D4, v, -1, t, str, 1);
        setD(D4, v + 1, 1, t, str, 1);
      }
    }
  }

  // ================================================================ GERBE ARRIÈRE (nappe translucide en éventail)
  const F = { geom: null, mesh: null, pos: null, dat: null, mat: null };
  const FAN_VS = `
    attribute vec4 aF; varying vec4 vF; varying float vNear;
    void main(){
      vF = aF;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vNear = ${FAN_NEAR_GLSL};
      gl_Position = projectionMatrix * mv;
    }
  `;
  const FAN_FS = `
    uniform float uTime; uniform vec3 uFoam; uniform vec3 uShal; uniform vec3 uRim;
    varying vec4 vF; varying float vNear;
    ${GLSL_NOISE}
    void main(){
      float u = vF.x, v = vF.y, str = vF.z, seed = vF.w;
      if (str < 0.025 || vNear < 0.02) discard;
      float player = step(0.0, -seed);
      float edge = 1.0 - abs(v);
      float n2 = vnoise(vec2(v * 5.5 + 2.4, u * 8.0 - uTime * 16.0));
      vec3 c; float a;
      if (player > 0.5) {
        // seed < 0 : -seed = distance (m) depuis la buse, vers la caméra.
        // Les ~2,5 m qui se projettent sur la coque restent clairs. La crête
        // lisible est au-delà, dans le trou entre la poupe et le bas de l'image.
        float dist = -seed;
        float n = vnoise(vec2(v * 2.4, u * 3.4 - uTime * 9.0));
        float along = smoothstep(2.2, 3.8, dist);
        float body = mix(0.04, 0.22, along);
        body *= mix(0.35, 1.0, smoothstep(0.0, 0.35, edge)) * (0.65 + 0.35 * n);
        float crest = smoothstep(0.38, 0.92, edge);
        crest *= smoothstep(0.85, 1.7, dist) * (1.0 - smoothstep(4.3, 5.4, dist));
        float crestA = crest * (0.82 + 0.16 * n2);
        float boil = (1.0 - smoothstep(0.15, 1.7, dist)) * smoothstep(0.05, 0.45, edge);
        c = mix(uShal, uFoam, clamp(0.2 + edge * 0.3 + boil + crest * 0.55, 0.0, 1.0));
        float tip = 1.0 - smoothstep(0.9, 1.0, u);
        a = str * vNear * tip * (body + crestA);
        a = max(a, boil * str * vNear * 0.96);
      } else {
        float nseed = abs(seed);
        float n = vnoise(vec2(v * 1.7 + nseed, u * 3.2 - uTime * 10.0)) * 0.6 + n2 * 0.4;
        float boil = smoothstep(0.22, 0.0, u);
        float tip = 1.0 - smoothstep(0.82, 1.0, u);
        float core = smoothstep(0.05, 0.38, edge);
        float lace = smoothstep(0.18, 0.78, n);
        float body = mix(smoothstep(0.0, 0.16, edge) * lace, 1.0, core * 0.78);
        body *= mix(1.0, 0.45 + 0.55 * n, smoothstep(0.72, 1.0, u));
        c = mix(uShal, uFoam, clamp(edge * 0.75 + boil * 1.15 + 0.2, 0.0, 1.0));
        c = mix(c, uRim, smoothstep(0.28, 0.0, edge) * 0.35 * (1.0 - boil));
        a = str * vNear * body * tip * 0.82;
        a = max(a, boil * smoothstep(0.0, 0.12, edge) * str * vNear * 0.98);
      }
      if (a < 0.03) discard;
      gl_FragColor = vec4(c, a);
      ${GLSL_OUT}
    }
  `;
  function buildFan() {
    const nv = MAX_R * FU * FV;
    const idx = new Uint16Array(MAX_R * (FU - 1) * (FV - 1) * 6);
    let o = 0;
    for (let sl = 0; sl < MAX_R; sl++) {
      const b = sl * FU * FV;
      for (let i = 0; i < FU - 1; i++) {
        for (let j = 0; j < FV - 1; j++) {
          const a = b + i * FV + j, c = a + FV;
          idx[o++] = a; idx[o++] = c; idx[o++] = a + 1;
          idx[o++] = a + 1; idx[o++] = c; idx[o++] = c + 1;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    F.pos = new THREE.BufferAttribute(new Float32Array(nv * 3), 3);
    F.dat = new THREE.BufferAttribute(new Float32Array(nv * 4), 4);
    F.pos.setUsage(THREE.DynamicDrawUsage);
    F.dat.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', F.pos);
    g.setAttribute('aF', F.dat);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    F.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uFoam: { value: C_FOAM.clone() }, uShal: { value: C_SHAL.clone() }, uRim: { value: C_RIM.clone() } },
      vertexShader: FAN_VS, fragmentShader: FAN_FS,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    F.geom = g;
    F.mesh = new THREE.Mesh(g, F.mat);
    F.mesh.frustumCulled = false;
    F.mesh.renderOrder = 6;
    F.mesh.name = 'fx-rooster';
  }
  // Longueur / hauteur du jet. Écrit jetL, jetH (pas d'objet par frame).
  let jetL = 0.4, jetH = 0.2;
  function jetMetrics(flow, crest, isPlayer, boost) {
    const f = flow > 0 ? flow : 0;
    const c = crest > 0 ? crest : 0;
    jetL = (isPlayer ? 0.55 + 4.7 * f : 0.28 + 1.9 * f) * (boost ? 1.18 : 1);
    jetH = (isPlayer ? 0.06 + 0.95 * c : 0.1 + 1.05 * c) * (boost ? 1.12 : 1);
  }
  // Arc IA : monte sec puis retombe.
  function arc01(u) {
    const p = 0.28;
    if (u <= p) return Math.sin((u / p) * 1.5707963);
    return Math.cos(((u - p) / (1 - p)) * 1.5707963);
  }
  // Joueur : reste sous le tableau près de la buse, monte vers l'arrière, retombe.
  function arcPlayer(u) {
    const p = 0.58;
    if (u <= p) {
      const t = u / p;
      return t * t * t;
    }
    const t = (u - p) / (1 - p);
    return Math.cos(t * 1.5707963);
  }
  function fanBuild(slot, nz, fx, fz, rx, rz, str, isPlayer) {
    const P3 = F.pos.array, D4 = F.dat.array;
    const base = slot * FU * FV;
    const bx = -fx, bz = -fz;
    const L = jetL, H = jetH;
    const flow = str > 1 ? 1 : (str > 0 ? str : 0);
    const w0 = waterH(nz.x, nz.z, nz.y);
    const yStart = Math.max(nz.y + 0.04, w0 + 0.03);
    const h1 = waterH(nz.x + bx * L, nz.z + bz * L, nz.y);
    const seed = slot * 3.7 + 0.2;
    const flare = 0.14 + 0.52 * flow;
    const throat = 0.07;
    const bulb = 0.1 * (0.4 + 0.6 * flow);
    for (let i = 0; i < FU; i++) {
      const u = i / (FU - 1);
      const cx = nz.x + bx * (0.05 + L * u), cz = nz.z + bz * (0.05 + L * u);
      if (isPlayer) {
        // Filet : ~0,32 m à la buse, s'évase un peu. Reste au ras de l'eau sous le
        // tableau, l'arc ne monte qu'une fois passé derrière la coque.
        const half = (0.13 + 0.03 * flow) + (0.04 + 0.08 * flow) * Math.pow(u, 0.85);
        const puff = u < 0.22 ? Math.pow(1 - u / 0.22, 0.7) : 0;
        const halfF = half + puff * 0.03;
        const y0 = w0 + 0.05;
        const cy = y0 + (h1 + 0.02 - y0) * u + H * arcPlayer(u) + puff * 0.12 * flow;
        const dist = 0.08 + L * u;
        for (let j = 0; j < FV; j++) {
          const v = (j / (FV - 1)) * 2 - 1;
          const sx = v * halfF;
          const sy = -Math.abs(v) * (halfF * 0.28 * (0.3 + u) + puff * 0.12);
          const vi = base + i * FV + j;
          setV(P3, vi, cx + rx * sx, cy + sy, cz + rz * sx);
          setD(D4, vi, u, v, flow, -dist);
        }
      } else {
        const rise = arc01(u);
        const boil = u < 0.2 ? 1 - u / 0.2 : 0;
        const cy = yStart + (h1 + 0.02 - yStart) * u + H * rise + boil * 0.06 * flow;
        let r = throat + flare * Math.pow(u, 0.55);
        if (boil > 0) r += bulb * boil;
        const drape = (0.2 + 0.8 * u) * 0.42;
        for (let j = 0; j < FV; j++) {
          const v = (j / (FV - 1)) * 2 - 1;
          const th = v * 0.8;
          const sx = Math.sin(th) * r;
          const sy = (Math.cos(th) - 1) * r * drape;
          const vi = base + i * FV + j;
          setV(P3, vi, cx + rx * sx, cy + sy, cz + rz * sx);
          setD(D4, vi, u, v, flow, seed);
        }
      }
    }
  }

  // ================================================================ PAR JET SKI
  function findEntry(ski) {
    for (let i = 0; i < entries.length; i++) if (entries[i].racer.ski === ski) return entries[i];
    return null;
  }
  function setBasis(pos, q) {
    const qx = q.x || 0, qy = q.y || 0, qz = q.z || 0, qw = q.w == null ? 1 : q.w;
    const b = basis;
    b.m00 = 1 - 2 * (qy * qy + qz * qz);
    b.m01 = 2 * (qx * qy - qz * qw);
    b.m02 = 2 * (qx * qz + qy * qw);
    b.m10 = 2 * (qx * qy + qz * qw);
    b.m11 = 1 - 2 * (qx * qx + qz * qz);
    b.m12 = 2 * (qy * qz - qx * qw);
    b.m20 = 2 * (qx * qz - qy * qw);
    b.m21 = 2 * (qy * qz + qx * qw);
    b.m22 = 1 - 2 * (qx * qx + qy * qy);
    b.px = pos.x; b.py = pos.y; b.pz = pos.z;
  }
  function xform(lx, ly, lz) {
    const b = basis;
    hx = b.px + b.m00 * lx + b.m01 * ly + b.m02 * lz;
    hy = b.py + b.m10 * lx + b.m11 * ly + b.m12 * lz;
    hz = b.pz + b.m20 * lx + b.m21 * ly + b.m22 * lz;
  }
  // Ancre de flanc : ligne de flottaison du tableau (demi-bau 0,50), juste derrière, hors coque.
  // Le décalage s'amortit pour ne pas trancher la coque quand elle s'enfonce. Avant = −Z.
  function sideAnchor(w, side, dt) {
    xform(side * 0.5, 0, 1.52);
    const gap = sampleWater(hx, hz, hy).height - hy;
    const sink = gap > 0 ? (gap < 0.85 ? gap : 0.85) : 0;
    const aftT = 0.1 + sink * 0.4;
    const outT = 0.08 + sink * 0.18;
    const k = dt > 0 ? 1 - Math.exp(-10 * dt) : 1;
    let aft, out;
    if (side < 0) {
      w.saL += (aftT - w.saL) * k; w.soL += (outT - w.soL) * k;
      aft = w.saL; out = w.soL;
    } else {
      w.saR += (aftT - w.saR) * k; w.soR += (outT - w.soR) * k;
      aft = w.saR; out = w.soR;
    }
    xform(side * (0.5 + out), -0.02, 1.52 + aft);
    ax = hx; az = hz;
    return gap < 0.85 ? 1 : 0;
  }
  function placeWake(w, dt) {
    const b = basis;
    const rl = Math.hypot(b.m00, b.m20) || 1;
    EM.hx = b.m00 / rl; EM.hz = b.m20 / rl;
    const lok = sideAnchor(w, -1, dt);
    EM.lx = ax; EM.lz = az;
    const rok = sideAnchor(w, 1, dt);
    EM.rx = ax; EM.rz = az;
    if (!lok && !rok) return false;
    const aft = (w.saL + w.saR) * 0.5;
    xform(0, -0.04, 1.62 + aft);
    EM.cx = hx; EM.cz = hz; EM.cy = hy;
    return true;
  }
  function nozzleWorld(racer, ski) {
    const nz = racer.model && racer.model.userData && racer.model.userData.nozzle;
    if (nz && nz.updateWorldMatrix) {
      nz.updateWorldMatrix(true, false);
      _noz.setFromMatrixPosition(nz.matrixWorld);
      if (Number.isFinite(_noz.x)) return _noz;
    }
    return _noz.copy(ski.position).addScaledVector(_fwd, -1.35);
  }
  function jetDropColor(boil) {
    if (boil) return _c.copy(C_DROP_A);
    return _c.copy(C_DROP_A).lerp(C_DROP_B, 0.25 + rand() * 0.75);
  }
  // ring < 0 : goutte du jet, fondu proche caméra comme la nappe.
  function sprayBurst(nx, ny, nzz, bx, bz, rx, rz, n, back, up, spread, life, size) {
    if (!DROPS || DROPS.n + n >= MAX_DROPS - 8) return;
    const floorY = waterH(nx, nzz, ny) - 0.05;
    for (let i = 0; i < n; i++) {
      const side = (rand() - 0.5) * 2;
      const u = rand() * 0.4;
      const boil = rand() < 0.45;
      spawn(DROPS,
        nx + bx * (0.1 + u * 0.7) + rx * side * spread,
        ny + 0.06 + rand() * 0.22,
        nzz + bz * (0.1 + u * 0.7) + rz * side * spread,
        bx * back * (0.45 + rand()) + rx * side * 1.1,
        up * (0.4 + rand() * 0.7),
        bz * back * (0.45 + rand()) + rz * side * 1.1,
        life * (0.65 + rand() * 0.5),
        size * (0.7 + rand() * 0.6),
        jetDropColor(boil), 1, 0.06, -1, floorY);
    }
  }
  function sprayStream(e, nx, ny, nzz, bx, bz, rx, rz, vel, dt, isPlayer) {
    if (!DROPS || DROPS.n > MAX_DROPS - 20) return;
    e.dAcc += dt * (isPlayer ? 32 : 20) * e.emit;
    const cap = isPlayer ? 4 : 2;
    const floorY = waterH(nx, nzz, ny) - 0.05;
    const vx0 = vel.x || 0, vz0 = vel.z || 0;
    const crest = e.crest > 0 ? e.crest : 0;
    let n = 0;
    while (e.dAcc >= 1 && n < cap) {
      e.dAcc -= 1;
      n++;
      const boil = rand() < (isPlayer ? 0.45 : 0.3);
      const u = boil ? rand() * 0.16 : (isPlayer ? 0.42 + rand() * 0.45 : rand() * rand());
      const side = (rand() - 0.5) * 2;
      const reach = boil && isPlayer ? 0.3 + rand() * 0.75 : jetL * (0.04 + 0.7 * u);
      const lat = side * (isPlayer ? (boil ? 0.1 : 0.04 + 0.08 * u) : (0.04 + 0.32 * u));
      const back = boil ? 2.2 : 6.5 + 6.5 * e.emit;
      const up = (boil ? (isPlayer ? 0.9 : 1.3) : 2.2 + 3.4 * crest) * (1 - u * 0.5);
      const arc = isPlayer ? arcPlayer(u) : arc01(u);
      const y = boil && isPlayer
        ? floorY + 0.08 + rand() * 0.22
        : ny + 0.05 + jetH * arc * (0.45 + 0.55 * rand());
      spawn(DROPS,
        nx + bx * reach + rx * lat,
        y,
        nzz + bz * reach + rz * lat,
        bx * back + rx * side * (boil ? 0.25 : 1.5) + vx0 * 0.2,
        up * (0.6 + 0.55 * rand()),
        bz * back + rz * side * (boil ? 0.25 : 1.5) + vz0 * 0.2,
        (boil ? 0.22 : 0.32) + rand() * 0.22,
        (boil ? (isPlayer ? 0.085 : 0.05) : 0.048) * (0.75 + rand() * 0.5) * (isPlayer ? 1 : 0.85),
        jetDropColor(boil), 1, boil ? 0.14 : 0.05, -1, floorY);
    }
    if (e.dAcc > 4) e.dAcc = 4;
  }
  function churnReverse(e, nx, ny, nzz, bx, bz, rx, rz, dt) {
    if (!DROPS || DROPS.n > MAX_DROPS - 16) return;
    e.dAcc += dt * 9;
    const floorY = waterH(nx, nzz, ny) - 0.05;
    let n = 0;
    while (e.dAcc >= 1 && n < 2) {
      e.dAcc -= 1;
      n++;
      const side = (rand() - 0.5) * 0.3;
      spawn(DROPS,
        nx - bx * 0.2 + rx * side,
        ny + 0.04 + rand() * 0.08,
        nzz - bz * 0.2 + rz * side,
        -bx * (0.35 + rand() * 0.7),
        0.45 + rand() * 0.8,
        -bz * (0.35 + rand() * 0.7),
        0.22 + rand() * 0.18, 0.032 + rand() * 0.02,
        jetDropColor(false), 1, 0.25, -1, floorY);
    }
    if (e.dAcc > 2) e.dAcc = 2;
  }
  function updateEntry(e, dt) {
    const racer = e.racer, ski = racer.ski;
    if (!ski || !ski.position || e.slot < 0) return;
    const st = ski.state || EMPTY_STATE;
    const pose = (racer.model && racer.model.position && racer.model.quaternion) ? racer.model : ski;
    setBasis(pose.position, pose.quaternion || ski.quaternion);
    let fx = -basis.m02, fz = -basis.m22;
    const fl = Math.hypot(fx, fz);
    if (fl < 1e-4) { fx = 0; fz = -1; } else { fx /= fl; fz /= fl; }
    const rx = -fz, rz = fx;
    _fwd.set(fx, 0, fz);
    const vel = ski.velocity || ZERO;
    const speed = Number.isFinite(st.speed) ? st.speed : Math.hypot(vel.x, vel.z);
    const air = !!st.airborne;
    e.air = air ? e.air + dt : 0;
    e.gnd = damp(e.gnd, air ? 0 : 1, air ? 14 : 5, dt);
    const px = pose.position.x, pz = pose.position.z;
    const dist = haveCam ? Math.hypot(px - camPos.x, pz - camPos.z) : 0;
    const sinking = (st.submerged > 0.88) || (st.sink > 0.75);
    e.deepHold = e.deepHold ? ((st.submerged > 0.55) || (st.sink > 0.4)) : sinking;
    let want = !air && !e.deepHold && speed > (e.onWake ? 0.45 : 0.85);
    if (want) want = placeWake(e.wake, dt);
    if (!want) {
      e.foam = 0; e.wake.cut = true;
      e.wake.saL = e.wake.saR = 0.1; e.wake.soL = e.wake.soR = 0.08;
    } else e.foam = e.foam < 1 ? Math.min(1, e.foam + dt * 3.8) : 1;
    e.onWake = want;

    // Jet de pompe : gaz × entrée d'eau. La vitesse ne le fait pas jaillir (le sillage, lui, reste lié à la vitesse).
    const thr = ski.input && Number.isFinite(ski.input.throttle) ? clamp(ski.input.throttle, 0, 1) : 0;
    const rpm = Number.isFinite(st.rpm) ? st.rpm : 0.2;
    const fspd = Number.isFinite(st.forwardSpeed) ? st.forwardSpeed : 0;
    let pumpWet = !air;
    if (st.intakeWet === false) pumpWet = false;
    const uiIn = TT.UI && TT.UI.input;
    const braking = (!!racer.isPlayer && !!(uiIn && uiIn.down)) || (fspd < -0.7 && thr < 0.15);
    let cmd = 0;
    if (pumpWet && !braking && thr > 0.02) {
      const spin = clamp((rpm - 0.1) / 0.6, 0, 1);
      cmd = thr * (0.88 + 0.12 * spin);
    }
    if (!(e.crest >= 0)) e.crest = 0;
    if (!(e.emit >= 0)) e.emit = 0;
    if (!(e.dAcc >= 0)) e.dAcc = 0;
    if (!(e.burstT >= 0)) e.burstT = 0;
    const boost = !!(ski.boost > 0 && (cmd > 0.12 || e.fanStr > 0.08));
    e.fanStr = damp(e.fanStr, cmd, cmd > e.fanStr ? 18 : 8.5, dt);
    e.crest = damp(e.crest, cmd, 14, dt);
    e.emit = damp(e.emit, cmd, cmd > e.emit ? 22 : 16, dt);
    if (e.fanStr < 0.004) e.fanStr = 0;
    if (e.crest < 0.004) e.crest = 0;
    if (e.emit < 0.004) e.emit = 0;
    if (e.burstT > 0) e.burstT -= dt;
    const on = cmd > 0.08;
    const nearSki = dist < 90;
    if (nearSki && e.burstT <= 0) {
      const leaving = e.pumpWet && !pumpWet && (e.fanStr > 0.1 || e.emit > 0.08);
      const cutting = e.wasOn && !on && pumpWet;
      if (leaving || cutting) {
        const nzB = nozzleWorld(racer, ski);
        sprayBurst(nzB.x, nzB.y, nzB.z, -fx, -fz, rx, rz, leaving ? 9 : 7, leaving ? 2.2 : 4.0, leaving ? 2.5 : 2.8, 0.48, leaving ? 0.36 : 0.4, 0.05);
        e.burstT = leaving ? 0.55 : 0.28;
      }
    }
    e.wasOn = on ? 1 : 0;
    e.pumpWet = pumpWet ? 1 : 0;

    if (dist > 260) {
      wakeRecord(e.wake, want, e.foam, speed);
      zeroSlot(e.slot);
      e.dAcc = 0;
      return;
    }
    wakeRecord(e.wake, want, e.foam, speed);
    wakeBuild(e.wake, e.slot, dist < 60 ? 1 : dist < 130 ? 2 : 4);
    const carve = Number.isFinite(st.carve) ? clamp(st.carve, -1, 1) : 0;
    bowBuild(e.slot, px, pz, fx, fz, rx, rz, speed, carve, e.gnd);
    const isPlayer = !!racer.isPlayer;
    jetMetrics(e.fanStr, e.crest, isPlayer, boost);
    const nz = nozzleWorld(racer, ski);
    fanBuild(e.slot, nz, fx, fz, rx, rz, e.fanStr > 1 ? 1 : e.fanStr, isPlayer);
    if (nearSki && e.emit > 0.06 && pumpWet && !braking) {
      sprayStream(e, nz.x, nz.y, nz.z, -fx, -fz, rx, rz, vel, dt, isPlayer);
    } else if (nearSki && braking && pumpWet && thr < 0.15 && (speed > 1.2 || fspd < -0.8)) {
      churnReverse(e, nz.x, nz.y, nz.z, -fx, -fz, rx, rz, dt);
    } else e.dAcc = 0;
  }

  // ================================================================ EFFETS PONCTUELS
  function playerNear(x, z, r) {
    for (let i = 0; i < entries.length; i++) {
      const rc = entries[i].racer;
      if (rc.isPlayer && rc.ski && rc.ski.position) {
        const dx = rc.ski.position.x - x, dz = rc.ski.position.z - z;
        if (dx * dx + dz * dz < r * r) return true;
      }
    }
    return false;
  }
  // capH : hauteur max (couronne + gouttes) — 1.5 m pour le joueur (sous les yeux de la caméra)
  function splashAt(x, y, z, I, ivx, ivz, capH) {
    if (!built) return;
    I = clamp(Number.isFinite(I) ? I : 1, 0.1, 2.0);
    ivx = ivx || 0; ivz = ivz || 0;
    if (!(capH > 0)) capH = playerNear(x, z, 4) ? 1.5 : 4;
    const hw = waterH(x, z, y);
    let lod = 1;
    if (haveCam) {
      const d = Math.hypot(x - camPos.x, z - camPos.z);
      if (d > 200) return;
      lod = d < 60 ? 1 : Math.max(0.25, 1 - (d - 60) / 140);
    }
    const R0 = 0.35 + 0.5 * I;
    spawnCrown(x + ivx * 0.04, z + ivz * 0.04, R0, 0.9 + 1.9 * I, Math.min(capH < 2 ? 1.1 : capH, 0.4 + 1.3 * I), 0.55 + 0.4 * I, hw);
    spawnRing(x, z, 0.4 + 0.5 * I, 1.8 + 3.4 * I, 1.5 + 1.4 * I, 1, 0.95, 0, hw);
    if (I > 0.6) spawnRing(x, z, 0.3, 1.0 + 1.6 * I, 1.2 + I, 0, 0.85, 0.35, hw);
    const vyMax = Math.sqrt(2 * GRAV * capH);
    const nd = Math.min(120, Math.round((30 + 60 * I) * lod));
    for (let k = 0; k < nd; k++) {
      const a = rand() * 6.283, ca = Math.cos(a), sa = Math.sin(a);
      const el = rr(0.8, 1.3);
      const sp = (2.4 + 4.0 * I) * rr(0.6, 1.15);
      const ch = Math.cos(el) * sp, cv = Math.min(vyMax, Math.sin(el) * sp);
      spawn(DROPS, x + ca * R0 * 0.9, hw + 0.05, z + sa * R0 * 0.9,
        ca * ch + ivx * 0.2, cv, sa * ch + ivz * 0.2,
        rr(1.2, 2.2), rr(0.04, 0.1) * (0.85 + 0.2 * I), dropColor(), 1, 0.06, 0.12, hw);
    }
    const nb = Math.round(2 + 4 * I);
    for (let k = 0; k < nb; k++) {
      const a = rand() * 6.283, sp = rr(0.4, 1.6) * I;
      spawn(DROPS, x + rr(-0.3, 0.3), hw + 0.1, z + rr(-0.3, 0.3),
        Math.cos(a) * sp + ivx * 0.1, Math.min(vyMax, (3 + 3.5 * I) * rr(0.75, 1.05)), Math.sin(a) * sp + ivz * 0.1,
        rr(1.4, 2.4), rr(0.09, 0.12), dropColor(), 1, 0.04, 1, hw);
    }
  }

  function readPos(p) {
    if (!p) return null;
    if (p.position && Number.isFinite(p.position.x)) p = p.position;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return null;
    return p;
  }

  function sparkleAt(x, y, z, color) {
    if (!built) return;
    let base = C_GOLD;
    if (color != null) { try { base = color.isColor ? color : new THREE.Color(color); } catch (e) { base = C_GOLD; } }
    const hw = waterH(x, z, y);
    const yc = Math.max(y, hw) + 0.9;
    // direction vers la caméra (horizontale) : on retire cette composante des vitesses
    let tx = 0, tz = 0;
    if (haveCam) { tx = camPos.x - x; tz = camPos.z - z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l; }
    for (let k = 0; k < 26; k++) {
      const a = rand() * 6.283;
      const sp = rr(2.2, 4.5);
      let vx = Math.cos(a) * sp, vz = Math.sin(a) * sp;
      const d = vx * tx + vz * tz;
      if (d > 0) { vx -= tx * d * 1.3; vz -= tz * d * 1.3; }
      _c.copy(base).lerp(C_FOAM, rand() < 0.25 ? 0.6 : 0);
      const i = spawn(STARS, x + Math.cos(a) * 0.6, yc + rr(-0.4, 0.4), z + Math.sin(a) * 0.6,
        vx, rr(1.5, 4), vz, rr(0.7, 1.1), rr(0.09, 0.17), _c, 0.35, 0.8, 0, hw);
      if (i >= 0) STARS.spin[i] = rr(-9, 9);
    }
  }

  function bubbleAt(x, y, z) {
    if (!built) return;
    splashAt(x, y, z, 0.6, 0, 0, 0);
    const hw = waterH(x, z, y);
    for (let k = 0; k < 22; k++) {
      _c.copy(C_SHAL).lerp(C_FOAM, rr(0.2, 0.7));
      spawn(DROPS, x + rr(-0.9, 0.9), hw + rr(0.05, 0.4), z + rr(-0.9, 0.9),
        rr(-0.6, 0.6), rr(0.6, 1.6), rr(-0.6, 0.6), rr(0.8, 1.5), rr(0.06, 0.13), _c, -0.03, 1.2, 0, hw - 5);
    }
  }

  // Bulles de plongée : elles montent, sans gerbe ni rond à la surface.
  const C_SAND = new THREE.Color(0xe6d2a4);
  const C_SAND2 = new THREE.Color(0xb99262);
  function sand(x, y, z) {
    if (!built) return;
    for (let k = 0; k < 7; k++) {
      const a = rand() * 6.283;
      _c.copy(C_SAND).lerp(C_SAND2, rand());
      spawn(DROPS, x + Math.cos(a) * 0.12, y + 0.06, z + Math.sin(a) * 0.12,
        Math.cos(a) * rr(0.5, 1.6), rr(0.7, 2.1), Math.sin(a) * rr(0.5, 1.6),
        rr(0.22, 0.42), rr(0.045, 0.09), _c, 0.5, 2.4, 0, y);
    }
  }

  function bubbles(x, y, z) {
    if (!built) return;
    const hw = waterH(x, z, y);
    for (let k = 0; k < 8; k++) {
      _c.copy(C_SHAL).lerp(C_FOAM, rr(0.25, 0.85));
      spawn(DROPS, x + rr(-0.25, 0.25), y + rr(0, 0.35), z + rr(-0.25, 0.25),
        rr(-0.35, 0.35), rr(0.8, 1.8), rr(-0.35, 0.35), rr(0.7, 1.3), rr(0.05, 0.11), _c, -0.15, 0.6, 0, hw);
    }
  }

  function confettiAt(x, y, z) {
    if (!built) return;
    const hw = waterH(x, z, y);
    const y0 = Math.max(y, hw) + 1.2;
    for (let k = 0; k < 160; k++) {
      const a = rand() * 6.283, cone = rr(0, 0.55), sp = rr(7, 12);
      const c = CONFETTI_COLORS[(rand() * CONFETTI_COLORS.length) | 0];
      const i = spawn(CONF, x + rr(-1, 1), y0 + rr(-0.3, 0.3), z + rr(-1, 1),
        Math.cos(a) * Math.sin(cone) * sp, Math.cos(cone) * sp, Math.sin(a) * Math.sin(cone) * sp,
        rr(4, 6.5), rr(0.12, 0.2), c, 1, 2.4, 0, hw);
      if (i >= 0) CONF.spin[i] = rr(-6, 6);
    }
  }

  // ================================================================ API
  function init(sc, rend) {
    if (!built) {
      buildPools();
      buildRings();
      buildCrowns();
      buildWake();
      buildFan();
      built = true;
    }
    if (rend) renderer = rend;
    scene = sc || scene;
    if (!scene) return;
    scene.add(W.mesh);
    scene.add(F.mesh);
    scene.add(R.mesh);
    scene.add(DROPS.mesh);
    scene.add(STARS.mesh);
    scene.add(CONF.mesh);
    for (let i = 0; i < crowns.length; i++) scene.add(crowns[i].mesh);
  }

  function attach(racer) {
    if (!racer || !racer.ski) return;
    if (!built) init(scene);
    for (let i = 0; i < entries.length; i++) if (entries[i].racer === racer) return;
    let slot = -1;
    for (let s = 0; s < MAX_R && slot < 0; s++) {
      let used = false;
      for (let i = 0; i < entries.length; i++) if (entries[i].slot === s) used = true;
      if (!used) slot = s;
    }
    if (slot >= 0) zeroSlot(slot);
    entries.push({
      racer, slot, lastLand: -10, air: 0, fanStr: 0, crest: 0, emit: 0, dAcc: 0,
      wasOn: 0, pumpWet: 0, burstT: 0, gnd: 1, foam: 0, onWake: false, deepHold: false, wake: createWakeState(),
    });
  }
  function detachEntry(i) {
    const e = entries[i];
    if (e.slot >= 0) zeroSlot(e.slot);
    entries.splice(i, 1);
  }
  function detach(racer) {
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].racer === racer) detachEntry(i);
  }

  function update(dt, camera) {
    if (!built) return;
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.05);
    time += dt;
    frame++;
    refreshTube();
    if (camera) {
      if (camera.getWorldPosition) camera.getWorldPosition(camPos); else camPos.copy(camera.position);
      haveCam = true;
    }
    for (let i = 0; i < entries.length; i++) updateEntry(entries[i], dt);
    W.pos.needsUpdate = true; W.dat.needsUpdate = true;
    if (W.index) W.index.needsUpdate = true;
    F.pos.needsUpdate = true; F.dat.needsUpdate = true;
    F.mat.uniforms.uTime.value = time;
    updatePool(DROPS, dt, false);
    updatePool(STARS, dt, false);
    updatePool(CONF, dt, true);
    updateRings(dt);
    updateCrowns(dt);
  }

  function clear() {
    if (!built) { entries.length = 0; return; }
    DROPS.n = STARS.n = CONF.n = 0;
    DROPS.mesh.count = STARS.mesh.count = CONF.mesh.count = 0;
    R.count = 0; R.mesh.count = 0;
    for (let i = 0; i < crowns.length; i++) { crowns[i].active = false; crowns[i].mesh.visible = false; }
    for (let i = entries.length - 1; i >= 0; i--) detachEntry(i);
  }

  TT.FX = {
    init,
    attach,
    detach,
    update,
    clear,
    splash(position, intensity) {
      const p = readPos(position);
      if (p) splashAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z, intensity == null ? 1 : intensity, 0, 0, 0);
    },
    sparkle(position, color) {
      const p = readPos(position);
      if (p) sparkleAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z, color);
    },
    bubbleBurst(position) {
      const p = readPos(position);
      if (p) bubbleAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z);
    },
    bubbles,
    sand,
    confetti(position) {
      const p = readPos(position);
      if (p) confettiAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z);
    },
    setSpeedLines() { /* volontairement sans effet : pas d'overlay écran */ },
    stats() {
      let c = 0;
      for (let i = 0; i < crowns.length; i++) if (crowns[i].active) c++;
      return { drops: DROPS ? DROPS.n : 0, stars: STARS ? STARS.n : 0, confetti: CONF ? CONF.n : 0, rings: R.count, crowns: c, racers: entries.length };
    },
  };

  // ================================================================ ÉVÉNEMENTS
  if (typeof TT.on === 'function') {
    TT.on('land', (ev) => {
      if (!built || !ev || !ev.ski || !ev.ski.position) return;
      const ski = ev.ski, st = ski.state || EMPTY_STATE;
      const impact = Number.isFinite(ev.impact) ? ev.impact : 0;
      const e = findEntry(ski);
      const airT = Number.isFinite(st.lastAirTime) ? st.lastAirTime : (e ? e.air : 0);
      if (impact < 3.5 || airT < 0.35) return; // petits sauts de houle : rien
      if (e) {
        if (time - e.lastLand < 0.3) return;
        e.lastLand = time;
      }
      const p = ski.position, v = ski.velocity;
      const isPlayer = e ? !!e.racer.isPlayer : playerNear(p.x, p.z, 1);
      splashAt(p.x, p.y, p.z, clamp(impact / 8, 0.3, 1.6), v ? v.x : 0, v ? v.z : 0, isPlayer ? 1.25 : 4);
    });
    TT.on('bonus', (ev) => {
      if (!ev) return;
      const p = readPos(ev.position) || readPos(ev.ski) || (ev.racer && readPos(ev.racer.ski));
      if (p) sparkleAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z, null);
    });
    TT.on('sharkHit', (ev) => {
      if (!ev) return;
      const p = readPos(ev.position) || readPos(ev.ski) || (ev.racer && readPos(ev.racer.ski));
      if (p) bubbleAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z);
    });
    TT.on('buoyHit', (ev) => {
      if (!ev) return;
      const p = readPos(ev.position) || readPos(ev.ski) || (ev.racer && readPos(ev.racer.ski));
      if (p) splashAt(p.x, Number.isFinite(p.y) ? p.y : 0, p.z, 0.35, 0, 0, 0);
    });
  }
})();
