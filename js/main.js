// TOUTATOUR — intégration : renderer, scène, caméra, boucle à pas fixe, machine à états, chrono, classement.
// États : title → select (pilote) → levels → countdown → race → vortex → results
//         (→ countdown via « rejouer » / « niveau suivant », → title via « menu »).
(function () {
  'use strict';
  const TT = window.TT;

  const WEBGL_MSG =
    'Oups ! Ce navigateur ne peut pas afficher la 3D (WebGL indisponible). ' +
    'Essaie avec Chrome, Safari ou Firefox à jour, ou active l’accélération matérielle.';

  let started = false;

  function hideLoading() {
    const l = document.getElementById('tt-loading');
    if (l && l.parentNode) l.parentNode.removeChild(l);
  }
  function showFatal(msg) {
    hideLoading();
    const e = document.getElementById('tt-error');
    if (e) {
      e.textContent = msg;
      e.style.display = 'flex';
    }
  }

  function start() {
    if (started) return;
    started = true;
    if (!TT || typeof THREE === 'undefined') {
      showFatal('Impossible de charger le jeu (Three.js absent). Vérifie la connexion puis recharge la page.');
      return;
    }
    const canvas = document.getElementById('tt-canvas');
    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (e) {
      renderer = null;
    }
    if (!renderer || !renderer.getContext()) {
      showFatal(WEBGL_MSG);
      return;
    }
    try {
      run(renderer, canvas);
    } catch (e) {
      console.error('[TOUTATOUR] init', e);
      showFatal('Oups, le jeu n’a pas pu démarrer : ' + (e && e.message ? e.message : e));
    }
  }

  function run(renderer, canvas) {
    const V3 = THREE.Vector3;
    const Quat = THREE.Quaternion;
    const UP = new V3(0, 1, 0);
    const EMPTY = [];
    const clamp = TT.clamp;
    const damp = TT.damp;
    const smoothstep = TT.smoothstep;
    const PAL = TT.PALETTE || { skyTop: 0x2fb8d6 };
    const CFG = TT.CONFIG || {};
    const FIXED = CFG.fixedDt || 1 / 120;
    const N = CFG.racers || 6;
    // Règle du joueur : AUCUN malus/bonus de temps. Les obstacles ralentissent, c'est tout ;
    // l'ordre de passage de la ligne fait le classement.
    CFG.sharkPenalty = 0;
    CFG.bonusReward = 0;
    CFG.missilePenalty = 0;
    const BOOST_DUR = CFG.boostDuration != null ? CFG.boostDuration : 3;
    const EST_SPEED = 18; // m/s : estimation du temps restant + équivalence pénalité ↔ distance
    const RESPAWN_FAR = 80; // m du centre : respawn automatique (IA seulement : le joueur explore librement, touche R)
    const PLAYER_STUCK_NET = 15; // s coincé (gaz à fond, vitesse nulle) avant le filet de sécurité du joueur
    const GATE_BACK_PLAYER = 8;  // m avant la porte ratée (joueur)
    const RESPAWN_SPEED = 7;     // m/s : vitesse modérée après un retour (porte / parcours)
    const VORTEX_DUR = 2.0;

    // --- erreurs : 1re occurrence par étiquette seulement (pas de spam console) ---
    const logged = {};
    function logErr(where, e) {
      if (logged[where]) return;
      logged[where] = true;
      console.error('[TOUTATOUR] ' + where, e);
    }
    const TRACE = /trace/.test(location.search);
    const AUTOPILOT = TRACE && /autopilot/.test(location.search); // test : le joueur est piloté par l'IA
    function safe(where, fn) {
      try {
        if (TRACE && !logged['t:' + where]) { logged['t:' + where] = 1; const t0 = performance.now(); console.log('[TR] > ' + where); const r = fn(); console.log('[TR] < ' + where + ' ' + Math.round(performance.now() - t0) + 'ms'); return r; }
        return fn();
      } catch (e) {
        logErr(where, e);
        return undefined;
      }
    }

    // ------------------------------------------------------------------ renderer
    const touch = TT.isTouch ? TT.isTouch() : false;
    const bigScreen = Math.max(screen.width || 0, screen.height || 0) >= 1000;
    const pixelRatio = () => Math.min(window.devicePixelRatio || 1, touch && bigScreen ? 1.5 : 2);
    renderer.setPixelRatio(pixelRatio());
    renderer.outputEncoding = THREE.LinearEncoding; // palette affichée telle quelle (toon)
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setClearColor(PAL.skyTop, 1);
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault(), false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PAL.skyTop);

    const sun = new THREE.DirectionalLight(0xfff0d6, 1.15);
    sun.position.set(0.4, 0.8, 0.3).normalize().multiplyScalar(200);
    scene.add(sun);
    scene.add(sun.target);
    const hemi = new THREE.HemisphereLight(0x8fe0ea, 0xffd9b8, 0.65);
    scene.add(hemi);
    const ambient = new THREE.AmbientLight(0xffffff, 0.12);
    scene.add(ambient);
    if (TT.Course) TT.Course.lights = { sun, hemi, ambient }; // pilotées par le décor spatial (niveau 7)

    const camera = new THREE.PerspectiveCamera(62, window.innerWidth / Math.max(1, window.innerHeight), 0.3, 5000);
    let baseFov = 62;
    let curFov = 62;
    let lastW = 0, lastH = 0, lastPR = 0;

    function resize() {
      const w = Math.max(1, window.innerWidth | 0);
      const h = Math.max(1, window.innerHeight | 0);
      const pr = pixelRatio();
      if (w === lastW && h === lastH && pr === lastPR) return;
      lastW = w; lastH = h; lastPR = pr;
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      baseFov = w / h < 0.8 ? 72 : 62;
      camera.updateProjectionMatrix();
    }
    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', () => {
      setTimeout(resize, 120);
      setTimeout(resize, 450);
    });
    if (typeof ResizeObserver !== 'undefined') {
      try {
        new ResizeObserver(resize).observe(canvas);
      } catch (e) {}
    }

    // ------------------------------------------------------------------ modules
    safe('Water.init', () => TT.Water && TT.Water.init && TT.Water.init(scene, renderer));
    const sky = safe('Scenery.createSky', () => (TT.Scenery && TT.Scenery.createSky ? TT.Scenery.createSky(scene) : null)) || null;
    safe('SeaLife.init', () => TT.SeaLife && TT.SeaLife.init && TT.SeaLife.init(scene));
    safe('Items.init', () => TT.Items && TT.Items.init && TT.Items.init(scene));
    safe('Birds.init', () => {
      if (!TT.Birds) return;
      if (TT.Birds.init) TT.Birds.init(scene);
      const old = scene.getObjectByName('birds'); // vieux vol d'oiseaux du ciel (scenery.js) remplacé par birds.js
      if (old) old.visible = false;
    });
    safe('FX.init', () => TT.FX && TT.FX.init && TT.FX.init(scene));
    safe('Spectacle.init', () => TT.Spectacle && TT.Spectacle.init && TT.Spectacle.init(scene, renderer));
    // Course.build(scene, niveau) : appelé par applyLevel() (fin d'init et à chaque course)
    const levels = TT.Levels && TT.Levels.length
      ? TT.Levels
      : [{ id: 1, name: 'Lagon Turquoise', subtitle: '', difficulty: 1, swell: 1, sky: 'day', aiSkill: null, aiAggression: null, itemUseRate: 0.5 }];

    // Personnages (repli minimal si models.js manque)
    const FALLBACK_CHARS = [
      { id: 'eliot', name: 'Eliot', color: 0xf6c744, accent: 0xe25b4a },
      { id: 'alma', name: 'Alma', color: 0x8b3dff, accent: 0x2ee6b8 },
      { id: 'malo', name: 'Malo', color: 0x2f7fe0, accent: 0xffd23f },
      { id: 'lena', name: 'Léna', color: 0xe25bb0, accent: 0xfff6ef },
      { id: 'sacha', name: 'Sacha', color: 0xf0433a, accent: 0x1d1a2e },
      { id: 'noe', name: 'Noé', color: 0x9b5de5, accent: 0xffd23f },
    ];
    const chars = TT.Characters && TT.Characters.length >= N ? TT.Characters : FALLBACK_CHARS;

    // Repli cinématique si physics.js manque (le jeu reste jouable, sans vraie physique).
    function StubSki() {
      this.position = new V3();
      this.quaternion = new Quat();
      this.velocity = new V3();
      this.angularVelocity = new V3();
      this.input = { throttle: 0, steer: 0 };
      this.boost = 0;
      this.stun = 0;
      this._yaw = 0;
      this.state = {
        airborne: false, submerged: 0.5, speed: 0, forwardSpeed: 0, rpm: 0, intakeWet: true,
        sprayRate: 0, carve: 0, lean: 0, pitch: 0, airTime: 0, lastImpact: 0,
      };
    }
    StubSki.prototype.setPose = function (p, yaw) {
      this.position.copy(p);
      this._yaw = yaw || 0;
      this.velocity.set(0, 0, 0);
      this.state.forwardSpeed = 0;
      this.quaternion.setFromAxisAngle(UP, this._yaw);
    };
    StubSki.prototype.step = function (dt) {
      const st = this.state, inp = this.input;
      const thr = clamp(inp.throttle || 0, 0, 1), steer = clamp(inp.steer || 0, -1, 1);
      const vmax = (this.boost > 0 ? 30 : 22) * (this.stun > 0 ? 0.4 : 1);
      st.forwardSpeed = damp(st.forwardSpeed, vmax * thr, 0.8, dt);
      this._yaw -= steer * 1.5 * dt * clamp(st.forwardSpeed / 5, 0.25, 1);
      const fx = -Math.sin(this._yaw), fz = -Math.cos(this._yaw);
      this.position.x += fx * st.forwardSpeed * dt;
      this.position.z += fz * st.forwardSpeed * dt;
      const W = TT.Water;
      this.position.y = W && W.heightAt ? W.heightAt(this.position.x, this.position.z, W.time || 0) || 0 : 0;
      this.velocity.set(fx * st.forwardSpeed, 0, fz * st.forwardSpeed);
      st.speed = Math.abs(st.forwardSpeed);
      st.rpm = damp(st.rpm, 0.2 + 0.8 * thr, 4, dt);
      st.carve = steer * Math.min(1, st.speed / 10);
      st.lean = damp(st.lean, -steer * 0.35 * Math.min(1, st.speed / 10), 5, dt);
      st.sprayRate = thr * Math.min(1, st.speed / 15);
      this.quaternion.setFromAxisAngle(UP, this._yaw);
      this.boost = Math.max(0, this.boost - dt);
      this.stun = Math.max(0, this.stun - dt);
    };
    StubSki.prototype.forward = function (out) {
      return out.set(-Math.sin(this._yaw), 0, -Math.cos(this._yaw));
    };
    StubSki.prototype.up = function (out) {
      return out.set(0, 1, 0);
    };

    function makeSki() {
      let ski = null;
      if (TT.Physics && TT.Physics.JetSki) ski = safe('Physics.JetSki', () => new TT.Physics.JetSki({ mass: 320 }));
      if (!ski) ski = new StubSki();
      if (!ski.input) ski.input = { throttle: 0, steer: 0 };
      if (!ski.state) ski.state = new StubSki().state;
      if (ski.boost == null) ski.boost = 0;
      if (ski.stun == null) ski.stun = 0;
      return ski;
    }

    function makeStubModel(character) {
      const g = new THREE.Group();
      const geom = new THREE.BoxGeometry(1.1, 0.6, 2.8);
      const mesh = TT.toonMesh ? TT.toonMesh(geom, character.color || 0xffffff, 0.04) : new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color: character.color || 0xffffff }));
      mesh.position.y = 0.2;
      g.add(mesh);
      const nozzle = new THREE.Object3D();
      nozzle.position.set(0, -0.1, 1.4);
      g.add(nozzle);
      g.userData = { rider: null, setPose() {}, nozzle };
      return g;
    }

    // ------------------------------------------------------------------ racers
    const racers = [];
    const aux = []; // état interne main.js, indexé par racer.id (garde le format racer du contrat)
    for (let i = 0; i < N; i++) {
      const character = chars[i % chars.length];
      const ski = makeSki();
      let model = safe('Models.createJetSki', () => (TT.Models && TT.Models.createJetSki ? TT.Models.createJetSki(character) : null));
      if (!model) model = makeStubModel(character);
      if (!model.userData) model.userData = {};
      scene.add(model);
      const racer = {
        id: i,
        character,
        ski,
        model,
        isPlayer: false,
        ai: null,
        progress: { s: 0, lateral: 0, index: 0, onCourse: true, tangent: new V3(0, 0, -1) },
        finished: false,
        finishTime: null,
        penalty: 0,
        inVortex: false,
        place: i + 1,
        nextGate: 0,
        item: null,
      };
      racers.push(racer);
      aux.push({
        prevPos: new V3(),
        prevQuat: new Quat(),
        steerVis: 0,
        crouch: 0,
        crouchT: 0,
        cheer: 0,
        cheerVis: 0,
        sharkHits: 0,
        bonusCount: 0,
        missileHits: 0,
        effS: 0,
        gateMiss: -1,
        gateMissT: 0,
        offWarned: false,
        stuck: 0,
        vortexT: 0,
        vEnterPos: new V3(),
        vEnterQuat: new Quat(),
        pose: { lean: 0, steer: 0, crouch: 0, cheer: 0 },
        rank: { name: character.name, color: character.color, isPlayer: false, finished: false },
        finalTime: 0,
        dist: 0,
        picked: false,
      });
      safe('FX.attach', () => TT.FX && TT.FX.attach && TT.FX.attach(racer));
    }
    const order = racers.slice(); // classement live (trié en place, sans allocation)
    const rankingArr = racers.map((r) => aux[r.id].rank);
    const activeSkis = [];

    // ------------------------------------------------------------------ grille de départ (recalculée à chaque build de niveau)
    const gridSlots = [];
    for (let i = 0; i < N; i++) gridSlots.push({ position: new V3(), yaw: 0 });
    const gridFwd = new V3(0, 0, -1);
    const gridRight = new V3(1, 0, 0);
    const gridCenter = new V3();
    let playerSlot = 4;
    let aiSlots = [0, 1, 2, 3, 5];
    function computeGrid() {
      for (let i = 0; i < N; i++) {
        const g = TT.Course && TT.Course.startGrid ? safe('Course.startGrid', () => TT.Course.startGrid(i)) : null;
        if (g && g.position) gridSlots[i].position.copy(g.position);
        else gridSlots[i].position.set(((i % 3) - 1) * 5, 0, 8 + Math.floor(i / 3) * 7);
        gridSlots[i].yaw = g && isFinite(g.yaw) ? g.yaw : 0;
      }
      const gridYaw = gridSlots[0].yaw;
      gridFwd.set(-Math.sin(gridYaw), 0, -Math.cos(gridYaw));
      gridRight.set(Math.cos(gridYaw), 0, -Math.sin(gridYaw));
      gridCenter.set(0, 0, 0);
      for (const sl of gridSlots) gridCenter.add(sl.position);
      gridCenter.multiplyScalar(1 / N);
      if (!slideOn()) gridCenter.y = 0; // toboggan : la grille est en haut, sur la Lune
      // Slots triés de l'avant vers l'arrière ; joueur = 2e rangée, au milieu.
      const slotOrder = gridSlots.map((sl, i) => ({ i, s: sl.position.dot(gridFwd), lat: sl.position.dot(gridRight) }));
      slotOrder.sort((a, b) => b.s - a.s);
      const rows = [];
      for (const so of slotOrder) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(row[0].s - so.s) < 1.5) row.push(so);
        else rows.push([so]);
      }
      const playerRow = rows[1] || rows[rows.length - 1];
      let rowMean = 0;
      for (const so of playerRow) rowMean += so.lat;
      rowMean /= playerRow.length;
      playerSlot = playerRow[0].i;
      let bestD = Infinity;
      for (const so of playerRow) {
        const d = Math.abs(so.lat - rowMean);
        if (d < bestD) { bestD = d; playerSlot = so.i; }
      }
      aiSlots = slotOrder.filter((so) => so.i !== playerSlot).map((so) => so.i); // avant → arrière
    }

    // ------------------------------------------------------------------ état de jeu
    let state = 'title';
    let time = 0;
    let raceTime = 0;
    let cdT = 0;      // temps depuis le début du compte à rebours
    let introT = 99;  // travelling vue large → poursuite
    let vT = 0;       // temps dans la séquence vortex
    let fadeT = 0;
    let finishedAt = 0;
    let postFinishT = 0; // temps « libre » après l'arrivée (hors nage) avant le vortex automatique
    const AUTO_VORTEX = 45;
    let acc = 0;
    let player = null;
    let playerIndex = 0;
    let raceSeed = 0;
    let raceToken = 0;
    let pendingGo = null;
    let lastPlace = N;
    let overtakeCd = 0;
    let speedLinesOn = false;
    let mmAcc = 0;
    let shake = 0;
    let levelIndex = 0;
    let builtLevel = -1;
    let record = null; // record du niveau courant
    let unlocked = levels.length; // tous les niveaux sont ouverts d'office (plus de déblocage progressif)
    const pickupHints = { missile: 0, mushroom: 0 };
    let paused = false;
    let userMuted = !!(TT.store && TT.store.get('muted', false));
    let audioReady = false;
    let currentMusic = undefined;

    // temporaires réutilisés
    const tmpV = new V3();
    const tmpP = new V3();
    const tmpT = new V3();
    const tmpQ = new Quat();
    const camPos = new V3();
    const camLook = new V3();
    const widePos = new V3();
    const wideLook = new V3();
    const vCenter = new V3();
    const chase = { yaw: 0, relX: 0, relZ: 0, vX: 0, vZ: 0, y: 0, vY: 0, lookY: 0, speed: 0, roll: 0, snap: true, tubeK: 0, wCam: 0, wBody: 0, under: false };
    let camRoll = 0;
    let camOverride = null;
    let fovTarget = 62;
    const camTgt = new V3();
    const XAXIS = new V3(1, 0, 0);
    const sV1 = new V3(), sV2 = new V3(), sV3 = new V3(), sQ1 = new Quat(), sQ2 = new Quat(), sQ3 = new Quat();
    const sSample = { height: 0, normal: new V3(0, 1, 0), velocity: new V3() };

    // --- nage (touche N) : le pilote plonge, nage en surface, remonte (touche E) ---
    const SWIM = { speed: 3.7, back: -0.8, turn: 1.6, boardDist: 2.5, stopMax: 1.4, diveDur: 0.9, boardDur: 1.0 };
    const FOOT_MOUNT_R = 4; // E depuis la terre, une fois le jet ski ramené au bord
    // tortue géante pilotée : pointe ≈ 2 × la vmax du jet ski sans boost (demande joueur : ≈ 200 km/h → 55 m/s),
    // montée en vitesse très progressive (≈ 11 s de 0 à 97 %), roue libre longue (pas de retombée brutale)
    const TURTLE = {
      max: 55, back: -2, accel: 11.5, brake: 4, brakeK: 0.12, coast: 0.5, coastK: 0.045,
      boostMax: 62, // pointe pendant un boost (pad, bonus, champignon) ; impulsion +8 m/s plafonnée ici
      turnLo: 1.5, turnHi: 0.84, // rad/s à l'arrêt / à la pointe (rayon ≈ 55 m à fond)
      mountR: 3.5, mountDur: 0.85, dismountDur: 0.6,
      callAt: 1, // s de nage avant qu'une tortue géante vienne d'elle-même près du nageur
      // depuis le jet ski : bouton TORTUE si le bord d'une carapace est à moins de skiR m et le jet ski sous skiV m/s ;
      // arrêté (< skiCallV) pendant skiCallT s : une tortue vient ; réarmé au-dessus de skiRearmV
      skiR: 9, skiV: 13, skiCallV: 3, skiCallT: 2, skiRearmV: 8,
    };
    // tortue chevauchée = corps physique du jet ski (TT.Physics.JetSki) avec une coque large et lourde et une propulsion
    // « nageoires » (turtleDrive) qui suit la loi de vitesse TURTLE : vagues, tremplins, vol, atterrissage, boost pads,
    // îles, berges, parois, jet skis, bouées, requins… exactement comme un jet ski. Traînées avant de la coque à 0 :
    // la roue libre est dans la loi.
    const TURTLE_PHYS = {
      mass: 650, length: 3.2, beam: 2.4, height: 1.0, cg: [0, -0.05, 0], hullScale: [1.9, 2, 1.15], intake: [0, -0.27, 0.3],
      fwdLin: 0, fwdQuad: 0, humpDrag: 0, humpPitch: 0, lift: 0, liftHeaveDamp: 0, dampHoriz: 0,
      // coque lourde et profonde (sinon à 55 m/s elle saute de crête en crête) : suit la houle,
      // ne décolle que sur une vraie vague ou un tremplin ; nageoires qui gardent de l'appui sur un petit saut
      slopeFollow: 0.7, dampUp: 1, dampDown: 1.2, intakeDrain: 0.8, airSteps: 5,
      landSoft: 0.1, landSoftDamp: 1, landRebound: 0.5, // réception : pas d'enfoncement prolongé (sinon invisible sous l'écume)
      latLin: 3200, latQuad: 7000, drift: 0, clrArm: 0, yawDamp: 0, bankYaw: 0, leanMax: 0, trimTarget: 0,
      airCdA: 0.1, boostKickDv: 8, boostCap: TURTLE.boostMax, boostDvK: 1.25, boostCapK: 1.94, maxSpeed: 66,
      // toboggan : plus vite qu'un jet ski (36 / 40 en boost) mais le relevé est calculé pour ~30 m/s.
      // 55 m/s sort des virages ; 45 (48 en boost) reste dans le canal.
      slideCap: 45, slideCapBoost: 48, rampSideR: 1.2, driveYawGain: 10,
    };
    let tb = null; // corps physique de la tortue chevauchée (créé à la première monture)
    const tIn = { fwd: false, back: false, steer: 0 }; // commandes de la tortue (posées à chaque pas physique)
    let tCtl = null; // tests : commandes imposées { fwd, back, steer } (TT._dbg.turtleControl)
    const tRacer = { ski: null, progress: null, inVortex: false }; // tortue vue par Course.applyForces (courant, tourbillons)
    const forceList = [];
    const tQ = new Quat(), tEul = new THREE.Euler(0, 0, 0, 'YXZ'), tV = new V3();
    let lastAlpha = 1;
    const SWIM_P0 = Math.PI / 2 - 0.2 + 0.15; // tangage de la racine qui remet debout la pose de plongeon (models.js)
    const swim = {
      mode: null, // null | 'stop' (le jet ski freine) | 'dive' | 'swim' | 'board'
      t: 0, style: 'crawl', rider: null,
      pos: new V3(), y: 0, yaw: 0, speed: 0, phase: 0, stroke: 0,
      from: new V3(), to: new V3(), fromYaw: 0, toYaw: 0, fromPitch: 0,
      tilt: new Quat(), near: false, dist: 99, entered: false,
      camP: new V3(), camYaw: 0, camBlend: 0,
      pose: { style: 'crawl', phase: 0, stroke: 0, dive: 0 },
      seat: { crouch: 0, cheer: 0, lean: 0, steer: 0 },
      // tortue : indice SeaLife, état piloté, invite la plus proche
      tur: -1, tPos: new V3(), tYaw: 0, tSpeed: 0, tYawRate: 0, tSteer: 0, tPhase: 0, tInfo: {},
      tDrive: { x: 0, y: NaN, z: 0, yaw: 0, speed: 0, yawRate: 0, pitch: 0, roll: 0, air: false },
      nearTur: -1, turEdge: 99, target: null, // target = 'ski' | 'turtle' : ce que E ferait maintenant
      ride: { lean: 0, steer: 0, speed: 0, phase: 0 }, wooT: 0, strokeT: 0,
      swimT: 0, called: false, callIdx: -1, // appel automatique d'une tortue géante après TURTLE.callAt s de nage
      skiTur: -1, skiCallT: 0, skiCalled: false, // jet ski lent près d'une tortue : indice montable ; appel depuis le jet ski arrêté
      fromSki: false, mDur: 0.85, hop: 0.8, // monture : saut depuis la selle du jet ski (durée / hauteur selon la distance)
      camDist: 4.4, camH: 1.7,
      depth: 0, air: 1, // plongée (K / I) : 0 = surface. Inerte tant que K n'est pas pressé.
      beach: false, // montée depuis le sable : le saut part des pieds, pas de la surface
    };
    let beachPark = null; // jet ski du départ, tenu au bord tant qu'on n'est pas monté dessus
    // pilote hors du jet ski (nage, plongeon, remontée, tortue, à pied, aspiré par le vortex)
    const offSki = () => swim.mode === 'dive' || swim.mode === 'swim' || swim.mode === 'board' ||
      swim.mode === 'mount' || swim.mode === 'turtle' || swim.mode === 'dismount' || swim.mode === 'vortex' ||
      swim.mode === 'foot';
    // position du corps du joueur quand il n'est plus sur le jet ski (nageur ou tortue), sinon null
    function bodyPos() {
      if (!offSki() || !swim.rider) return null;
      if (swim.mode === 'swim') return swim.pos;
      if (swim.mode === 'turtle') return swim.tPos;
      return swim.rider.position;
    }
    const swapSki = new V3();
    // tortue chevauchée pilotée par son corps physique ?
    const turtleOn = () => swim.mode === 'turtle' && !!tb && swim.tur >= 0 && !!player && !player.inVortex;
    // corps qui porte le joueur (boost, vol, HUD) : la tortue quand il la chevauche, sinon son jet ski
    const activeSki = () => (turtleOn() ? tb : player.ski);
    function bodySpeed() {
      if (swim.mode === 'foot' && TT.OnFoot) return TT.OnFoot.speed();
      return swim.mode === 'turtle' || swim.mode === 'mount' ? Math.abs(swim.tSpeed) : swim.mode === 'swim' ? Math.abs(swim.speed) : 0;
    }
    let lastShy = true;
    // faune : quand le joueur nage / chevauche une tortue, les tortues géantes se repèrent sur lui (et ne le fuient plus)
    function syncSeaLifePlayer() {
      const SL = TT.SeaLife;
      if (!SL) return;
      const bp = player && offSki() && swim.mode !== 'vortex' ? bodyPos() : null;
      if (SL.setPlayerOverride) {
        if (bp) {
          const yaw = swim.mode === 'turtle' ? swim.tYaw : swim.yaw, v = bodySpeed();
          const py = swim.mode === 'swim' ? swim.y : swim.mode === 'turtle' ? swim.tPos.y : bp.y;
          SL.setPlayerOverride(bp.x, bp.z, -Math.sin(yaw) * v, -Math.cos(yaw) * v, py);
        } else SL.setPlayerOverride(null);
      }
      const shy = !(player && swim.mode);
      if (shy !== lastShy && SL.setGiantShy) {
        lastShy = shy;
        SL.setGiantShy(shy);
      }
    }
    const swimPr = { s: 0, lateral: 0, index: 0, tangent: new V3(0, 0, -1), onCourse: true };
    const swimBank = { nx: 0, nz: 0, pen: 0 };
    const turLoc = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };

    // --- caméra qui plonge sous l'eau après une grosse réception ---
    const dip = { t: -1, dur: 0.7, depth: 1, last: -99, count: 0 };
    let airAcc = 0;      // temps en l'air du joueur (repli si physics n'expose pas lastAirTime)
    let camUnder = false;
    let uwOverlay = null;

    // --- bord du monde : courant doux qui ramène vers le parcours au-delà du décor ---
    let worldLimit = 450;
    const edge = { k: 0, x: 0, z: 0, warnAt: -99 };
    const edgeP = new V3();
    const uiCtx = { prompt: null, swim: false, board: false, boardKind: 'ski', back: false, swimming: false };
    let vR0 = 20, vA0 = 0, vH0 = 6, vFov0 = 62;

    const hudGates = { passed: 0, total: 0 };
    const hudLevel = { id: 1, name: '' };
    const hud = {
      time: 0, record: null, ranking: rankingArr, speedKmh: 0, boost: 0, progress01: 0,
      item: null, gates: hudGates, gateArrow: null, level: hudLevel,
      skiArrow: null, skiDist: 0, skiColor: '#ff7e68',
    };
    let skiColorOf = null; // personnage dont skiColor est la couleur (chaîne recalculée seulement au changement)
    const engineP = { rpm: 0, throttle: 0, airborne: false, submerged: 0, speed: 0, boost: 0 };
    const IDLE_ENGINE = { rpm: 0, throttle: 0, airborne: false, submerged: 0, speed: 0, boost: 0 };
    const waterP = { speed: 0, airborne: false };
    const CALM_WATER = { speed: 0, airborne: false };
    const oppPool = [{ distance: 0, rpm: 0 }, { distance: 0, rpm: 0 }, { distance: 0, rpm: 0 }];
    const oppArr = [];

    // Overlay de fondu (DOM propre à main.js)
    const fade = document.createElement('div');
    fade.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:9000;visibility:hidden';
    document.body.appendChild(fade);
    let fadeVal = 0;
    function setFade(v) {
      v = clamp(v, 0, 1);
      if (Math.abs(v - fadeVal) < 0.003 && !(v === 0 && fadeVal !== 0)) return;
      fadeVal = v;
      fade.style.opacity = v.toFixed(3);
      fade.style.visibility = v > 0 ? 'visible' : 'hidden';
    }

    // ------------------------------------------------------------------ audio / ui helpers
    function ensureAudio() {
      const A = TT.Audio;
      if (!A || !A.init) return;
      try {
        A.init();
        audioReady = true;
        if (A.setMuted) A.setMuted(userMuted || document.hidden);
      } catch (e) {
        logErr('Audio.init', e);
      }
    }
    function sfx(name, intensity) {
      if (!audioReady || !TT.Audio || !TT.Audio.sfx) return;
      try {
        TT.Audio.sfx(name, intensity == null ? 1 : intensity);
      } catch (e) {
        logErr('Audio.sfx', e);
      }
    }
    function music(name, variant) {
      const key = name + ':' + (variant == null ? '' : variant);
      if (!audioReady || !TT.Audio || !TT.Audio.music || currentMusic === key) return;
      currentMusic = key;
      safe('Audio.music', () => (variant == null ? TT.Audio.music(name) : TT.Audio.music(name, variant)));
    }
    function sfxLater(name, delayMs, intensity) {
      const tok = raceToken;
      setTimeout(() => { if (tok === raceToken) sfx(name, intensity); }, delayMs);
    }
    function toast(text, kind) {
      safe('UI.toast', () => TT.UI && TT.UI.toast && TT.UI.toast(text, kind));
    }
    function uiShow(screenName) {
      safe('UI.show', () => TT.UI && TT.UI.show && TT.UI.show(screenName));
    }
    function setSpeedLines(on) {
      if (on === speedLinesOn) return;
      speedLinesOn = on;
      safe('FX.setSpeedLines', () => TT.FX && TT.FX.setSpeedLines && TT.FX.setSpeedLines(on));
    }
    // atténuation d'un son selon la distance à la caméra
    function attenuation(pos) {
      if (!pos) return 0.5;
      const d = camera.position.distanceTo(pos);
      return 1 / (1 + (d / 18) * (d / 18));
    }

    // Débloque l'audio au tout premier geste, quel qu'il soit (iOS).
    function unlockOnce() {
      ensureAudio();
      if (audioReady) {
        if (isMenu()) music('title');
        ['pointerdown', 'touchend', 'click', 'keydown'].forEach((ev) => window.removeEventListener(ev, unlockOnce, true));
      }
    }
    ['pointerdown', 'touchend', 'click', 'keydown'].forEach((ev) => window.addEventListener(ev, unlockOnce, true));

    // ------------------------------------------------------------------ placement
    function teleport(r, pos, yaw) {
      const a = aux[r.id];
      try {
        r.ski.setPose(pos.clone(), yaw);
      } catch (e) {
        logErr('ski.setPose', e);
        r.ski.position.copy(pos);
      }
      a.prevPos.copy(r.ski.position);
      a.prevQuat.copy(r.ski.quaternion);
      r.model.position.copy(r.ski.position);
      r.model.quaternion.copy(r.ski.quaternion);
      a.stuck = 0;
      if (r.model.userData.resetHair) safe('model.resetHair', () => { r.model.updateMatrixWorld(true); r.model.userData.resetHair(); });
      const C = TT.Course;
      if (C && C.progress) {
        const q = safe('Course.progress', () => C.progress(r.ski.position, r.progress.index || 0));
        if (q) copyProgress(r.progress, q);
      }
    }

    function resetRacers() {
      resetTube();
      forceBoard(); // pilote remis sur son jet ski (gilet, cheveux) avant tout replacement
      dip.t = -1;
      airAcc = 0;
      edge.k = 0;
      for (let i = 0; i < N; i++) {
        const r = racers[i], a = aux[i];
        r.isPlayer = false;
        r.ai = null;
        r.ski.speedScale = 1; // posé par TT.AI (difficulté) : un ski d'IA peut devenir celui du joueur
        r.finished = false;
        r.finishTime = null;
        r.penalty = 0;
        r.inVortex = false;
        r.place = i + 1;
        r.nextGate = 0;
        r.item = null;
        r.progress.index = 0;
        r.ski.boost = 0;
        r.ski.stun = 0;
        r.ski.input.throttle = 0;
        r.ski.input.steer = 0;
        r.model.visible = true;
        r.model.scale.setScalar(1);
        a.steerVis = a.crouch = a.crouchT = a.cheer = a.cheerVis = 0;
        a.sharkHits = a.bonusCount = a.missileHits = 0;
        a.gateMiss = -1;
        a.gateMissT = 0;
        a.offWarned = false;
        a.effS = 0;
        a.stuck = a.vortexT = a.finalTime = 0;
        a.vortexIn = false;
        a.rank.isPlayer = false;
        a.rank.finished = false;
      }
    }

    function makeAI(racer, k) {
      if (!(TT.AI && TT.AI.Driver)) return null;
      const L = currentLevel();
      const d = TT.AI.defaults;
      let opts = {};
      if (Array.isArray(d) && d.length) {
        const e = d[k % d.length];
        opts = typeof e === 'number' ? { skill: e } : Object.assign({}, e);
      } else if (d && typeof d === 'object') {
        opts = Object.assign({}, d);
      }
      // skills du niveau (5 IA, croissants : les plus faibles devant sur la grille)
      if (L.aiSkill && L.aiSkill.length && isFinite(L.aiSkill[k % L.aiSkill.length])) opts.skill = L.aiSkill[k % L.aiSkill.length];
      if (isFinite(L.aiAggression)) opts.aggression = L.aiAggression;
      if (opts.skill == null) opts.skill = 0.55 + 0.1 * k; // 0.55..0.95
      if (opts.aggression == null) opts.aggression = 0.25 + 0.12 * k;
      if (opts.seed == null) opts.seed = 1234 + k * 7919 + raceSeed * 31;
      opts.rank = k; // rang dans le peloton (difficulté : vitesse de base échelonnée)
      return safe('AI.Driver', () => new TT.AI.Driver(racer, opts)) || null;
    }

    // ------------------------------------------------------------------ niveaux
    // niveau jouable : débloqué par la progression, ou ouvert d'office (L.alwaysOpen : la rivière)
    function levelOpen(i) {
      return i >= 0 && i < levels.length && (i < unlocked || !!(levels[i] && levels[i].alwaysOpen));
    }
    function currentLevel() {
      return levels[levelIndex] || levels[0];
    }
    function freeOn() {
      const L = currentLevel();
      return !!(L && L.freeRoam && TT.Course && TT.Course.isFreeRoam && TT.Course.isFreeRoam());
    }
    // île de Ré : course avec une terre marchable
    function reFootOn() {
      const L = currentLevel(), C = TT.Course;
      return !!(L && L.re && C && C.reWorld && C.reWorld() && C.reWorld().foot);
    }
    // monde où l'on marche (Karaoun ou île de Ré), sinon null
    function footWorld() {
      const C = TT.Course;
      if (freeOn()) return C.world();
      return reFootOn() ? C.reWorld().foot : null;
    }
    function footOn() {
      return !!(TT.OnFoot && footWorld());
    }
    function levelKey(L, i) {
      // un record par difficulté (Normal garde l'ancienne clé)
      const d = TT.Difficulty ? TT.Difficulty.get() : 'normal';
      return 'record:' + (L && L.recKey ? L.recKey : L && L.id != null ? L.id : i + 1) + (d === 'normal' ? '' : ':' + d);
    }
    function readRecord(L, i) {
      const v = TT.store ? TT.store.get(levelKey(L, i), null) : null;
      return typeof v === 'number' && isFinite(v) ? v : null;
    }
    function applyTheme(name) {
      // valeurs par défaut (contrat V1), puis celles du thème
      sun.color.set(0xfff0d6);
      sun.intensity = 1.15;
      hemi.color.set(0x8fe0ea);
      hemi.groundColor.set(0xffd9b8);
      if (!sky || !sky.setTheme || !name) return;
      const t = safe('sky.setTheme', () => sky.setTheme(name));
      if (!t) return;
      safe('theme.lights', () => {
        if (t.sunColor != null) sun.color.set(t.sunColor);
        if (isFinite(t.sunIntensity)) sun.intensity = t.sunIntensity;
        if (t.hemiSky != null) hemi.color.set(t.hemiSky);
        if (t.hemiGround != null) hemi.groundColor.set(t.hemiGround);
      });
    }
    // construit le niveau i (si besoin) et règle houle / ciel / lumières / faune / minimap / record
    function applyLevel(i) {
      levelIndex = clamp(i | 0, 0, levels.length - 1);
      const L = currentLevel();
      if (builtLevel !== levelIndex) {
        safe('Course.build', () => TT.Course && TT.Course.build && TT.Course.build(scene, levelIndex));
        builtLevel = levelIndex;
        computeGrid();
        computeWorldLimit();
        safe('UI.setMinimap', () => {
          const C = TT.Course;
          if (TT.UI && TT.UI.setMinimap && C) TT.UI.setMinimap(C.centerline, C.minimapExtras ? C.minimapExtras() : {});
        });
      }
      safe('Water.setSwellScale', () => TT.Water && TT.Water.setSwellScale && isFinite(L.swell) && TT.Water.setSwellScale(L.swell));
      // toboggan de l'espace : le décor spatial (space.js) remplace ciel, brouillard et lumières
      const sl = slideOn();
      safe('sky.visible', () => {
        if (sky && sky.dome) sky.dome.visible = !sl;
        if (sky && sky.clouds) sky.clouds.visible = !sl;
        if (sky && sky.birds) sky.birds.visible = false;
        if (TT.Birds && TT.Birds.setVisible) TT.Birds.setVisible(!sl);
      });
      if (!sl) applyTheme(L.sky);
      safe('SeaLife.setLevel', () => TT.SeaLife && TT.SeaLife.setLevel && TT.SeaLife.setLevel(L));
      safe('Birds.setLevel', () => TT.Birds && TT.Birds.setLevel && TT.Birds.setLevel(L));
      hudLevel.id = L.id != null ? L.id : levelIndex + 1;
      hudLevel.name = L.name || '';
      record = readRecord(L, levelIndex);
    }
    function clearRaceStuff() {
      safe('Course.reset', () => TT.Course && TT.Course.reset && TT.Course.reset());
      safe('Items.clear', () => TT.Items && TT.Items.clear && TT.Items.clear());
      safe('FX.clear', () => TT.FX && TT.FX.clear && TT.FX.clear());
      // FX.clear() détache les racers : on les rattache
      for (let i = 0; i < N; i++) safe('FX.attach', () => TT.FX && TT.FX.attach && TT.FX.attach(racers[i]));
    }

    function goTitle() {
      const wasFree = freeOn();
      state = 'title';
      player = null;
      pendingGo = null;
      raceToken++;
      resetRacers();
      if (wasFree) {
        builtLevel = -1;
        if (TT.Talk && TT.Talk.reset) TT.Talk.reset();
        applyLevel(0);
      }
      if (TT.UI && TT.UI.setFreeRoam) TT.UI.setFreeRoam(false);
      safe('Spectacle.stop', () => TT.Spectacle && TT.Spectacle.stop && TT.Spectacle.stop());
      for (let i = 0; i < N; i++) teleport(racers[i], gridSlots[i].position, gridSlots[i].yaw);
      clearRaceStuff();
      setSpeedLines(false);
      setFade(0);
      uiShow('title');
      music('title');
    }

    function showLevelsScreen() {
      state = 'levels';
      const recs = levels.map((L, i) => readRecord(L, i));
      let ok = false;
      if (TT.UI && TT.UI.showLevels) {
        try {
          TT.UI.showLevels(levels, unlocked, recs, () => levels.map((L, i) => readRecord(L, i)));
          ok = true;
        } catch (e) {
          logErr('UI.showLevels', e);
        }
      }
      if (!ok) startRace(playerIndex, 0); // pas d'écran niveaux : niveau 1 direct
    }

    // Jet ski au bord : eau peu profonde, coque qui ne mord pas la terre, pieds sur le sable à ~3 m.
    // Avant du jeu = −Z. yaw = atan2(−dx, −dz) regarde (dx, dz), ici du sable vers le large.
    function beachBerth(W, px, pz, seaX, seaZ) {
      const TAU = Math.PI * 2;
      const sample = (x, z) => {
        const h = W.heightAt(x, z);
        const w = W.waterAt ? W.waterAt(x, z) : null;
        const depth = (w == null || !isFinite(h)) ? -1 : w - h;
        const land = W.isLand ? !!W.isLand(x, z) : (isFinite(h) && h > 0.05);
        return { h: h, w: w, depth: depth, land: land };
      };
      const dry = (q) => q.land && isFinite(q.h) && q.h > 0.06 && q.h < 8 && (q.w == null || q.depth < 0.12);
      const clearOf = (x, z) => {
        if (!W.landContact) return true;
        const c = W.landContact(x, z, 1.2);
        return !c || !(c.pen > 0.02);
      };
      const seaL = Math.hypot(seaX || 0, seaZ || 0);
      const find = (needSea, lo, hi) => {
        let best = null;
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * TAU, cx = Math.cos(a), cz = Math.sin(a);
          if (needSea && seaL > 5 && (cx * seaX + cz * seaZ) / seaL < 0.15) continue;
          let hit = null;
          for (let s = 2; s <= 160; s += 1.5) {
            const x = px + cx * s, z = pz + cz * s, q = sample(x, z);
            if (!(q.w != null && !q.land && q.depth >= lo && q.depth <= hi)) continue;
            if (!clearOf(x, z)) continue;
            hit = { x: x, z: z, q: q, cx: cx, cz: cz };
            break;
          }
          if (!hit) continue;
          const further = sample(hit.x + cx * 12, hit.z + cz * 12);
          if (further.land && !(further.w != null && further.depth > 0.2)) continue;
          let foot = null;
          for (let r = 2.6; r <= 3.35; r += 0.25) {
            for (let k = 0; k < 16; k++) {
              const b = (k / 16) * TAU;
              const x = hit.x + Math.cos(b) * r, z = hit.z + Math.sin(b) * r, q = sample(x, z);
              if (!dry(q)) continue;
              const spawnD = Math.hypot(x - px, z - pz);
              if (!foot || spawnD < foot.spawnD) foot = { x: x, z: z, spawnD: spawnD, h: q.h };
            }
          }
          if (!foot) continue;
          const score = foot.spawnD;
          if (best && score >= best.score) continue;
          const dx = hit.x - foot.x, dz = hit.z - foot.z;
          best = {
            score: score,
            skiX: hit.x, skiZ: hit.z, skiY: hit.q.w,
            footX: foot.x, footZ: foot.z, footH: foot.h,
            yaw: Math.atan2(-dx, -dz),
            dist: Math.hypot(dx, dz),
            moved: foot.spawnD,
          };
        }
        return best;
      };
      return find(true, 0.18, 0.85) || find(true, 0.12, 1.5) || find(false, 0.12, 1.5);
    }

    function startRace(idx, lvl) {
      idx = clamp(idx | 0, 0, N - 1);
      playerIndex = idx;
      if (TT.store && lvl != null) TT.store.set('lastLevel', clamp(lvl | 0, 0, levels.length - 1)); // présélection de l'écran niveaux
      applyLevel(lvl == null ? levelIndex : lvl);
      raceSeed++;
      const token = ++raceToken;
      resetRacers();
      player = racers[idx];
      player.isPlayer = true;
      aux[idx].rank.isPlayer = true;
      let k = 0;
      const roam = freeOn();
      for (let j = 0; j < N; j++) {
        if (j === idx) continue;
        const r = racers[j];
        if (roam) {
          r.ai = null;
          r.model.visible = false;
          r.inVortex = true;
          teleport(r, tmpP.set(8000, -40, 8000 + j * 30), 0);
          r.ski.velocity.set(0, 0, 0);
        } else {
          r.ai = makeAI(r, k);
          const sl = gridSlots[aiSlots[k]];
          teleport(r, sl.position, sl.yaw);
          k++;
        }
      }
      teleport(player, gridSlots[playerSlot].position, gridSlots[playerSlot].yaw);
      beachPark = null;
      swim.beach = false;
      if (roam) {
        const W = TT.Course.world && TT.Course.world();
        const sp = W && W.spawns;
        let berth = null;
        if (W && W.heightAt && sp && sp.player) {
          try {
            const sea = sp.ski || sp.player;
            berth = beachBerth(W, sp.player.x, sp.player.z, sea.x - sp.player.x, sea.z - sp.player.z);
          } catch (e) { logErr('beachBerth', e); }
        }
        if (berth) {
          teleport(player, tmpP.set(berth.skiX, berth.skiY, berth.skiZ), berth.yaw);
          enterFoot(berth.footX, berth.footZ, berth.yaw);
          beachPark = berth;
          console.log('[TOUTATOUR] plage ski ' + berth.dist.toFixed(1) + ' m, pieds déplacés ' + berth.moved.toFixed(1) + ' m');
        } else if (sp && sp.ski) {
          teleport(player, tmpP.set(sp.ski.x, 0, sp.ski.z), sp.ski.yaw || 0);
          if (sp.player) {
            const yaw = Math.atan2(-(sp.ski.x - sp.player.x), -(sp.ski.z - sp.player.z));
            enterFoot(sp.player.x, sp.player.z, yaw);
          }
        }
      }
      if (TT.UI && TT.UI.setFreeRoam) TT.UI.setFreeRoam(roam);
      if (AUTOPILOT) player.ai = makeAI(player, +((/apk=(\d)/.exec(location.search) || [0, 4])[1]));
      clearRaceStuff();
      if (roam && beachPark && TT.OnFoot && TT.OnFoot.placeWelcome) {
        try { TT.OnFoot.placeWelcome(beachPark.footX, beachPark.footZ, beachPark.yaw, beachPark.skiX, beachPark.skiZ); }
        catch (e) { logErr('placeWelcome', e); }
      }

      state = 'countdown';
      phaseSeen = 'moon';
      cdT = 0;
      introT = roam ? 99 : 0;
      raceTime = 0;
      acc = 0;
      shake = 0;
      chase.snap = true;
      setSpeedLines(false);
      setFade(0);
      // vue large de départ : haut, derrière la grille, légèrement décalée
      widePos.copy(gridCenter).addScaledVector(gridFwd, -30).addScaledVector(gridRight, 12);
      widePos.y = gridCenter.y + 13;
      wideLook.copy(gridCenter).addScaledVector(gridFwd, 14);
      wideLook.y = gridCenter.y + 0.5;
      // spectacle du niveau 1 (feu d'artifice, baleines, vagues géantes) : à chaque départ, « rejouer » compris
      safe('Spectacle.start', () => TT.Spectacle && TT.Spectacle.start && TT.Spectacle.start(hudLevel.id, { racers, player, camera, gridCenter, gridFwd }));

      updateProgress();
      updateRanking(0);
      lastPlace = player.place;

      uiShow('race');
      music('race', hudLevel.id);
      const go = () => {
        if (token !== raceToken || state !== 'countdown') return;
        pendingGo = null;
        state = 'race';
        raceTime = 0;
      };
      pendingGo = go;
      let ok = false;
      if (TT.UI && TT.UI.countdown) {
        try {
          TT.UI.countdown(go, freeOn() ? { welcome: 'Bienvenue dans le monde de Karaoun !' } : undefined);
          ok = true;
        } catch (e) {
          logErr('UI.countdown', e);
        }
      }
      if (!ok) setTimeout(go, 3000);
    }

    // ------------------------------------------------------------------ événements
    function racerOf(d) {
      if (!d) return null;
      if (d.racer) return d.racer;
      if (d.ski && tb && d.ski === tb) return player; // événements physiques de la tortue chevauchée
      if (d.ski) for (let i = 0; i < N; i++) if (racers[i].ski === d.ski) return racers[i];
      return null;
    }
    const inPlay = () => state === 'countdown' || state === 'race' || state === 'vortex' || state === 'results';
    const isMenu = () => state === 'title' || state === 'select' || state === 'levels';
    // plus de pénalité de temps : penalty forcé à 0 (au cas où un autre module y écrirait)
    function updatePenalty(r) {
      r.penalty = 0;
    }
    // compte un ajustement seulement avant le passage de la ligne
    // (r.finished est posé par course.js avant 'finish' : c'est voulu ici, on veut « déjà arrivé »)
    const canAdjust = (r) => !r.finished && r.finishTime == null;
    function guarded(name, fn) {
      TT.on(name, (d) => {
        try {
          fn(d);
        } catch (e) {
          logErr('on:' + name, e);
        }
      });
    }
    function posOf(d, r) {
      return (d && d.position) || (r && r.model.position) || null;
    }
    // son : plein pot pour le joueur, atténué selon la distance pour les autres
    function sfxAt(name, intensity, r, d) {
      if (r && r.isPlayer) return sfx(name, intensity);
      const att = attenuation(posOf(d, r));
      if (att > 0.04) sfx(name, intensity * att);
    }

    guarded('bonus', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      if (r.isPlayer && swim.mode && swim.mode !== 'turtle') return; // pas de boost à la nage (la tortue, oui)
      const a = aux[r.id];
      const counted = canAdjust(r);
      if (counted) {
        a.bonusCount++;
        updatePenalty(r);
      }
      r.ski.boost = Math.max(r.ski.boost || 0, BOOST_DUR);
      a.cheer = 1.2;
      if (r.isPlayer) {
        if (counted) toast('SUPERVITESSE !', 'bonus');
        sfx('bonus');
      }
    });

    guarded('sharkHit', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const a = aux[r.id];
      const counted = canAdjust(r);
      if (counted) {
        a.sharkHits++;
        updatePenalty(r);
      }
      // pas de stun ni de freinage ici : course.js gère une collision douce
      if (r.isPlayer) {
        if (counted) toast('REQUIN ! Ça freine !', 'shark');
        sfx('shark');
        shake = Math.max(shake, 0.45);
      }
    });

    guarded('missileHit', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const a = aux[r.id];
      const counted = canAdjust(r);
      if (counted) {
        a.missileHits++;
        updatePenalty(r);
      }
      const byPlayer = d && d.by && d.by.isPlayer;
      if (r.isPlayer) {
        if (counted) toast('Touché par un missile !', 'shark');
        sfx('missileHit');
        shake = Math.max(shake, 0.5);
      } else {
        if (byPlayer) sfx('missileHit');
        else sfxAt('missileHit', 1, r, d);
      }
    });

    guarded('missileIncoming', (d) => {
      const r = racerOf(d);
      if (!r || !r.isPlayer || state !== 'race') return;
      toast('Missile en approche !', 'shark');
      sfx('gateMissed', 0.7); // petit « oh-oh »
    });

    guarded('itemPickup', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      if (!r.isPlayer) return;
      sfx('itemPickup');
      const type = (d && d.type) || r.item;
      if (pickupHints[type] != null && pickupHints[type] < 2 && !(AUTOPILOT && r.ai)) {
        pickupHints[type]++;
        const how = touch ? 'touche OBJET' : 'appuie sur ESPACE';
        toast((type === 'missile' ? 'MISSILE ! ' : 'CHAMPIGNON ! ') + how, 'info');
      }
    });

    guarded('itemUse', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const type = d && d.type;
      const name = type === 'missile' ? 'missileLaunch' : type === 'mushroom' ? 'mushroom' : null;
      if (name) sfxAt(name, 1, r, d);
    });

    guarded('gate', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const a = aux[r.id];
      if (a.gateMiss >= 0 && (r.nextGate | 0) > a.gateMiss) a.gateMiss = -1;
      if (r.isPlayer) sfx('gate');
    });

    guarded('gateMissed', (d) => {
      const r = racerOf(d);
      if (!r || !(state === 'race' || state === 'vortex' || state === 'results')) return;
      if (r.finishTime != null || r.inVortex) return;
      const gi = d && isFinite(d.index) ? d.index : r.nextGate | 0;
      if (r.isPlayer) {
        if (state !== 'race') return;
        const a = aux[r.id];
        if (a.gateMiss !== gi) {
          a.gateMiss = gi;
          a.gateMissT = 0;
          sfx('gateMissed');
          toast('Porte ratée !', 'info'); // bref (≈ 1,8 s) ; ensuite seulement la petite boussole en haut
        }
      } else {
        respawnAtGate(r, gi); // IA : retour direct
      }
    });

    guarded('boostPad', (d) => {
      const r = racerOf(d);
      if (r && r.isPlayer && inPlay()) sfx('boostPad');
    });

    guarded('boatBump', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const k = clamp(((r.ski.state && r.ski.state.speed) || 8) / 18, 0.25, 1);
      sfxAt('boatBump', k, r, d);
      if (r.isPlayer) shake = Math.max(shake, 0.15 * k);
    });

    // faune (sealife.js) : décor, aucun effet de jeu
    let whaleToastAt = -99;
    guarded('whaleSpout', (d) => {
      const pos = d && d.position;
      if (!pos) return;
      const dc = camera.position.distanceTo(pos);
      const att = 1 / (1 + (dc / 40) * (dc / 40));
      const strength = clamp(d.strength != null ? d.strength : 1, 0, 1.5);
      if (att > 0.03) sfx('whaleSpout', clamp(strength, 0.3, 1) * att);
      if (player && !player.inVortex && (state === 'race' || state === 'countdown')) {
        const dp = player.model.position.distanceTo(pos);
        if (dp < 30) {
          shake = Math.max(shake, 0.18 * strength * (1 - dp / 30));
          if (dp < 22 && time - whaleToastAt > 10) {
            whaleToastAt = time;
            toast('Pfff ! La baleine t’arrose !', 'info');
          }
        }
      }
    });
    // spectacle du niveau 1 (spectacle.js) : secousse, bulle, caméra sous l'eau quand une vague passe sur le joueur
    guarded('spectacle', (d) => {
      if (!d || !player || !(state === 'countdown' || state === 'race')) return;
      if (d.shake > 0) shake = Math.max(shake, Math.min(d.shake, 0.7));
      if (d.toast) toast(d.toast, d.kind || 'info');
      if (d.dip > 0 && state === 'race' && !swim.mode) triggerDip(d.dip, 1.4);
    });
    guarded('dolphinShow', (d) => {
      const pos = d && d.position;
      if (!pos) return;
      const dc = camera.position.distanceTo(pos);
      const att = 1 / (1 + (dc / 30) * (dc / 30));
      if (att > 0.04) sfx(d.kind === 'orca' ? 'orca' : 'dolphin', att);
    });

    guarded('gullCall', (d) => {
      const pos = d && d.position;
      if (!pos) return;
      const dc = camera.position.distanceTo(pos);
      const att = 1 / (1 + (dc / 35) * (dc / 35));
      if (att > 0.04) sfx('gull', att);
    });

    // toboggan de l'espace (space.js) : étoiles filantes, satellites, météores, nuages — sons discrets + petites annonces
    const PHASE_TOAST = { space: 'En route vers la Terre !', approach: 'La Terre est toute proche !', atmosphere: 'On entre dans l’atmosphère !', clouds: 'Attention, les nuages !', land: 'Les montagnes ! Le lac est en bas !' };
    let phaseSeen = '';
    guarded('spacePhase', (d) => {
      if (!d || !inPlay() || !slideOn()) return;
      if (state === 'race' && d.phase !== phaseSeen && PHASE_TOAST[d.phase] && (d.index | 0) > phaseIndex(phaseSeen)) toast(PHASE_TOAST[d.phase], 'info');
      if ((d.index | 0) > phaseIndex(phaseSeen)) phaseSeen = d.phase;
    });
    function phaseIndex(p) { return ['moon', 'space', 'approach', 'atmosphere', 'clouds', 'land'].indexOf(p); }
    guarded('shootingStar', () => { if (inPlay() && slideOn()) sfx('shootingStar', 0.6); });
    guarded('satellitePass', () => { if (inPlay() && slideOn()) sfx('satellite', 0.7); });
    guarded('meteorPass', () => { if (inPlay() && slideOn()) sfx('meteor', 0.8); });
    guarded('cloudEnter', () => { if (inPlay() && slideOn()) sfx('cloudWhoosh', 0.9); });
    guarded('cloudExit', () => { if (inPlay() && slideOn()) sfx('cloudWhoosh', 0.6); });

    // rivière des dinosaures (riverside.js) : rugissements et foule, atténués selon la distance au joueur
    const DINO_SFX = { trex: 'dinoTrex', spinosaurus: 'dinoSpino', parasaurolophus: 'dinoPara', raptor: 'dinoRaptor',
      pteranodon: 'dinoPtero', croc: 'dinoCroc', pachycephalosaurus: 'dinoHonk', diplodocus: 'dinoHonk', brachiosaurus: 'dinoHonk' };
    function earDist(pos) {
      const ref = player && (state === 'race' || state === 'countdown') ? player.model.position : camera.position;
      const dx = pos.x - ref.x, dy = pos.y - ref.y, dz = pos.z - ref.z;
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    guarded('dinoRoar', (d) => {
      const pos = d && d.position;
      if (!pos || !inPlay()) return;
      const name = DINO_SFX[d.species] || 'dinoHonk';
      const big = name === 'dinoTrex' || name === 'dinoSpino' || name === 'dinoPara';
      const ref = big ? 70 : 38; // les gros s'entendent de loin
      const dd = earDist(pos);
      const att = 1 / (1 + (dd / ref) * (dd / ref));
      if (att > 0.04) sfx(name, clamp(att * 1.15, 0, 1));
    });
    guarded('crowdCheer', (d) => {
      const pos = d && d.position;
      if (!pos || !inPlay()) return;
      const dd = earDist(pos);
      const att = 1 / (1 + (dd / 45) * (dd / 45));
      const k = clamp((d.intensity != null ? d.intensity : 0.7) * att * 1.2, 0, 1);
      if (k > 0.04) sfx('crowdCheer', k);
    });
    guarded('bankBump', (d) => {
      const r = racerOf(d);
      if (!r || !inPlay()) return;
      const k = clamp(((d && d.speed) || 3) / 10, 0.2, 0.8);
      if (r.isPlayer) {
        sfx('bump', k);
        shake = Math.max(shake, 0.1 * k);
      } else sfxAt('bump', k * 0.7, r, d);
    });

    guarded('land', (d) => {
      const r = racerOf(d);
      const impact = d && d.impact > 0 ? d.impact : 0;
      if (r) {
        const a = aux[r.id];
        a.crouchT = Math.max(a.crouchT, clamp(impact / 7, 0.25, 1));
      }
      if (!inPlay()) return;
      const base = clamp(impact / 9, 0.12, 1);
      if (r && r.isPlayer) {
        sfx('splash', base);
        shake = Math.max(shake, clamp((impact - 1.5) / 9, 0, 1) * 0.4);
        const st = r.ski.state;
        const air = st && isFinite(st.lastAirTime) && st.lastAirTime > 0 ? st.lastAirTime : airAcc;
        // « gigas saut » seulement : très long vol, ou long vol + réception très dure (sinon la caméra reste au-dessus)
        if (state === 'race' && !swim.mode && time - dip.last > 6 &&
          (air >= 1.4 || (air >= 1.0 && (impact >= 11 || (impact >= 8 && (st.submerged || 0) > 0.95))))) triggerDip(impact, air);
      } else {
        const att = attenuation(r ? r.model.position : d && d.ski ? d.ski.position : null);
        if (att > 0.04) sfx('splash', base * att);
      }
    });

    guarded('launch', (d) => {
      const r = racerOf(d);
      if (r && r.isPlayer && inPlay()) sfx('launch', clamp((((d.ski || r.ski).state || {}).speed || 0) / 20, 0.4, 1));
    });

    guarded('buoyHit', (d) => {
      if (!inPlay()) return;
      const r = racerOf(d);
      const att = r && r.isPlayer ? 1 : attenuation((d && d.position) || (r && r.model.position));
      if (att > 0.05) sfx('buoy', clamp(((d && d.speed) || 8) / 14, 0.25, 1) * att);
    });

    function markFinish(r) {
      if (r.finishTime != null) return; // course.js pose déjà r.finished = true avant d'émettre 'finish'
      r.finished = true;
      r.finishTime = raceTime;
      aux[r.id].cheer = 1.2;
      updatePenalty(r);
      if (r.isPlayer) {
        finishedAt = time;
        postFinishT = 0;
        sfx('finish');
        safe('FX.confetti', () => TT.FX && TT.FX.confetti && TT.FX.confetti((bodyPos() || r.model.position).clone()));
        toast('ARRIVÉE !', 'info');
      }
    }
    guarded('finish', (d) => {
      const r = racerOf(d);
      if (r && (state === 'race' || state === 'vortex' || state === 'results')) markFinish(r);
    });

    function enterVortex(r) {
      const a = aux[r.id];
      if (a.vortexIn) return; // pas r.inVortex : course.js le pose avant d'émettre 'vortex'
      if (!(state === 'race' || state === 'vortex' || state === 'results')) return;
      // à la nage / sur la tortue : seul le pilote est aspiré, le jet ski reste derrière
      const riderIn = r.isPlayer && offSki() && swim.rider && swim.mode !== 'board';
      if (r.isPlayer && !riderIn) forceBoard();
      if (r.finishTime == null) markFinish(r);
      a.vortexIn = true;
      r.inVortex = true;
      a.vortexT = 0;
      if (riderIn) {
        releaseTur();
        swim.mode = 'vortex';
        a.vEnterPos.copy(swim.rider.position);
        a.vEnterQuat.copy(swim.rider.quaternion);
      } else {
        a.vEnterPos.copy(r.model.position);
        a.vEnterQuat.copy(r.model.quaternion);
      }
      r.ski.input.throttle = 0;
      r.ski.input.steer = 0;
      // le ski n'est plus simulé : neutralise l'état lu par FX (sinon gerbe/sillage figés au point d'entrée)
      const st = r.ski.state;
      st.sprayRate = 0; st.carve = 0; st.speed = 0; st.forwardSpeed = 0; st.rpm = 0; st.airborne = true;
      r.ski.velocity.set(0, 0, 0);
      r.ski.angularVelocity.set(0, 0, 0);
      r.ski.boost = 0;
      if (r.isPlayer && state === 'race') startVortexSequence();
    }
    guarded('vortex', (d) => {
      const r = racerOf(d);
      if (r) enterVortex(r);
    });

    function vortexCenter(out) {
      const C = TT.Course;
      if (C && C.vortexPosition) return out.copy(C.vortexPosition);
      return out.copy(player ? aux[player.id].vEnterPos : gridCenter);
    }

    function startVortexSequence() {
      state = 'vortex';
      vT = 0;
      vortexCenter(vCenter);
      const dx = camera.position.x - vCenter.x, dz = camera.position.z - vCenter.z;
      vR0 = Math.max(4, Math.sqrt(dx * dx + dz * dz));
      vA0 = Math.atan2(dx, dz);
      vH0 = camera.position.y - vCenter.y;
      vFov0 = camera.fov;
      setSpeedLines(false);
      sfx('vortex');
    }

    function finalTimeOf(r) {
      return r.finishTime || 0;
    }

    function effS(r) {
      const C = TT.Course;
      if (C && C.effectiveS) {
        const v = C.effectiveS(r);
        if (isFinite(v)) return v;
      }
      return r.progress.s || 0;
    }

    function enterResults() {
      state = 'results';
      fadeT = 0;
      const C = TT.Course;
      const L = currentLevel();
      const finishS = C && C.finishS != null ? C.finishS : (C && C.length) || 0;
      for (let i = 0; i < N; i++) {
        const r = racers[i], a = aux[i];
        updatePenalty(r);
        a.effS = safe('Course.effectiveS', () => effS(r)) || r.progress.s || 0;
        // temps = passage de la ligne ; non arrivés : estimation (distance restante à 18 m/s)
        a.finalTime = r.finishTime != null ? r.finishTime : raceTime + Math.max(0, finishS - a.effS) / EST_SPEED;
      }
      // ordre de passage de la ligne ; non arrivés derrière, triés par progression
      const sorted = racers.slice().sort((x, y) => {
        const fx = x.finishTime != null, fy = y.finishTime != null;
        if (fx && fy) return x.finishTime - y.finishTime;
        if (fx !== fy) return fx ? -1 : 1;
        return aux[y.id].effS - aux[x.id].effS;
      });
      sorted.forEach((r, i) => (r.place = i + 1));
      const ranking = sorted.map((r) => ({
        name: r.character.name,
        color: r.character.color,
        isPlayer: r.isPlayer,
        time: aux[r.id].finalTime,
        finished: r.finishTime != null,
      }));
      const playerTime = aux[player.id].finalTime;
      const newRecord = record == null || playerTime < record - 1e-6;
      if (newRecord) {
        record = playerTime;
        if (TT.store) TT.store.set(levelKey(L, levelIndex), playerTime);
      }
      // déblocage du niveau suivant : top 3 au classement final
      const hasNext = levelIndex + 1 < levels.length;
      let justUnlocked = false;
      if (hasNext && player.place <= 3 && unlocked < levelIndex + 2) {
        justUnlocked = !levelOpen(levelIndex + 1); // un niveau ouvert d'office n'est pas « débloqué »
        unlocked = levelIndex + 2;
        if (TT.store) TT.store.set('unlocked', unlocked);
      }
      const nextUnlocked = hasNext && levelOpen(levelIndex + 1);
      setSpeedLines(false);
      uiShow('results');
      safe('UI.showResults', () => TT.UI && TT.UI.showResults && TT.UI.showResults({
        ranking, playerTime, record, newRecord, level: L, hasNext, nextUnlocked, justUnlocked,
        playerPlace: player.place,
      }));
      music('results');
      if (newRecord) sfxLater('newRecord', 3200);
      if (justUnlocked) sfxLater('levelUnlock', newRecord ? 4400 : 3200);
    }

    // ------------------------------------------------------------------ pause (touche P / bouton, gérés par ui.js)
    // gèle chrono, physique, IA, missiles, faune, course ; le rendu continue (scène figée)
    function setPausedState(p) {
      p = !!p;
      if (p === paused) return;
      paused = p;
      lastNow = -1; // reprise sans saut de dt
      const A = TT.Audio;
      if (!audioReady || !A) return;
      safe('Audio.pause', () => {
        if (p) {
          if (A.setEngine) A.setEngine(IDLE_ENGINE);
          if (A.setWater) A.setWater(CALM_WATER);
          if (A.setOpponents) A.setOpponents(EMPTY);
          if (A.setVolume) A.setVolume('music', 0.07);
          else if (A.setMuted) A.setMuted(true);
        } else {
          if (A.setVolume) A.setVolume('music', 0.2);
          else if (A.setMuted) A.setMuted(userMuted || document.hidden);
        }
      });
    }
    // RECOMMENCER / MENU depuis l'overlay pause : on sort de la pause proprement
    function leavePause() {
      if (!paused) return;
      setPausedState(false);
      safe('UI.setPaused', () => TT.UI && TT.UI.setPaused && TT.UI.setPaused(false));
    }

    // ------------------------------------------------------------------ UI
    const callbacks = {
      onPause(p) {
        setPausedState(p);
        if (TT.Talk && TT.Talk.setPaused) TT.Talk.setPaused(!!p);
      },
      onStart() {
        ensureAudio();
        music('title');
        if (state === 'title') state = 'select';
        uiShow('select');
      },
      onSelect(index) {
        ensureAudio();
        leavePause();
        playerIndex = clamp(index | 0, 0, N - 1);
        showLevelsScreen();
      },
      onLevel(li) {
        ensureAudio();
        leavePause();
        li = li | 0;
        if (li < 0 || li >= levels.length || !levelOpen(li)) return; // verrouillé
        startRace(playerIndex, li);
      },
      onNextLevel() {
        ensureAudio();
        leavePause();
        if (levelIndex + 1 < levels.length && levelOpen(levelIndex + 1)) startRace(playerIndex, levelIndex + 1);
        else showLevelsScreen();
      },
      onRestart() {
        ensureAudio();
        leavePause();
        startRace(playerIndex, levelIndex);
      },
      onMenu() {
        ensureAudio();
        leavePause();
        goTitle();
      },
      onToggleMute() {
        ensureAudio();
        userMuted = !userMuted;
        if (TT.store) TT.store.set('muted', userMuted);
        safe('Audio.setMuted', () => TT.Audio && TT.Audio.setMuted && TT.Audio.setMuted(userMuted));
        safe('UI.setMuted', () => TT.UI && TT.UI.setMuted && TT.UI.setMuted(userMuted));
        if (TT.Talk && TT.Talk.setMuted) TT.Talk.setMuted(userMuted);
      },
    };
    safe('UI.init', () => TT.UI && TT.UI.init && TT.UI.init(Object.assign({ characters: chars }, callbacks)));
    safe('UI.setMuted', () => TT.UI && TT.UI.setMuted && TT.UI.setMuted(userMuted));

    if (TT.Models && TT.Models.renderPortrait) {
      const portraits = chars.slice(0, N).map((c) => safe('Models.renderPortrait', () => TT.Models.renderPortrait(c, renderer)) || '');
      // renderPortrait peut avoir changé taille / cible / couleur de fond du renderer
      safe('renderer.restore', () => {
        renderer.setRenderTarget(null);
        renderer.setClearColor(PAL.skyTop, 1);
        lastW = 0;
        resize();
      });
      safe('UI.setPortraits', () => TT.UI && TT.UI.setPortraits && TT.UI.setPortraits(portraits));
    }
    // ------------------------------------------------------------------ simulation
    function copyProgress(dst, q) {
      if (isFinite(q.s)) dst.s = q.s;
      if (isFinite(q.lateral)) dst.lateral = q.lateral;
      if (q.index != null) dst.index = q.index;
      if (q.onCourse != null) dst.onCourse = q.onCourse;
      if (q.tangent && dst.tangent) dst.tangent.copy(q.tangent);
    }

    function updateProgress() {
      const C = TT.Course;
      const has = C && C.progress;
      for (let i = 0; i < N; i++) {
        const r = racers[i];
        if (r.inVortex) continue;
        if (has) {
          const bp = r.isPlayer ? bodyPos() : null; // hors du jet ski : la progression suit le joueur lui-même
          const q = C.progress(bp || r.ski.position, r.progress); // mise à jour en place (zéro allocation)
          if (q) copyProgress(r.progress, q);
        } else {
          r.progress.s = -r.ski.position.z;
          r.progress.lateral = r.ski.position.x;
        }
      }
    }

    function physicsStep() {
      const C = TT.Course;
      const UIin = TT.UI && TT.UI.input;
      const aiOn = state === 'race' || state === 'vortex' || state === 'results';
      for (let i = 0; i < N; i++) {
        const r = racers[i], a = aux[i], inp = r.ski.input;
        a.prevPos.copy(r.ski.position);
        a.prevQuat.copy(r.ski.quaternion);
        if (r.inVortex) {
          inp.throttle = 0;
          inp.steer = 0;
        } else if (r.isPlayer && swim.mode) {
          // pilote parti nager (ou en train de s'arrêter) : gaz coupés, le jet ski freine puis dérive avec la houle
          inp.throttle = 0;
          inp.steer = 0;
          r.ski.boost = 0;
          const v = r.ski.velocity, k = Math.exp(-(swim.mode === 'stop' ? 2.6 : slideOn() || r.ski.state.inTube ? 3 : 0.7) * FIXED);
          v.x *= k;
          v.z *= k;
          if (slideOn() || r.ski.state.inTube) v.y *= k; // toboggan : le jet ski vide reste (presque) sur place, retenu par la pente
        } else if (r.isPlayer && !(AUTOPILOT && r.ai)) {
          if (state === 'race' && UIin) {
            inp.throttle = clamp(+UIin.throttle || 0, 0, 1);
            inp.steer = clamp(+UIin.steer || 0, -1, 1);
          } else {
            inp.throttle = 0;
            inp.steer = 0;
          }
        } else if (aiOn && r.ai && r.ai.update) {
          try {
            r.ai.update(FIXED, racers);
          } catch (e) {
            logErr('AI.update', e);
          }
        } else {
          inp.throttle = 0;
          inp.steer = 0;
        }
      }
      const tOn = turtleOn();
      if (tOn) {
        // tortue chevauchée : flèches avant / arrière / direction (comme la nage), loi de vitesse dans turtleDrive
        const ui = (TT.UI && TT.UI.input) || {};
        const live = state === 'race' && !(AUTOPILOT && player.ai);
        tIn.fwd = tCtl ? !!tCtl.fwd : live && (ui.up != null ? !!ui.up : (+ui.throttle || 0) > 0.5);
        tIn.back = tCtl ? !!tCtl.back : live && !!ui.down;
        tIn.steer = tCtl ? clamp(+tCtl.steer || 0, -1, 1) : live ? clamp(+ui.steer || 0, -1, 1) : 0;
        tb.input.throttle = tIn.fwd ? 1 : 0;
        tb.input.steer = tIn.steer;
      }
      if (C && C.applyForces) {
        // courant de rivière / tourbillons : aussi sur la tortue (pseudo-pilote qui partage la progression du joueur)
        let fr = racers;
        if (tOn) {
          forceList.length = 0;
          for (let i = 0; i < N; i++) forceList.push(racers[i]);
          tRacer.ski = tb;
          tRacer.progress = player.progress;
          forceList.push(tRacer);
          fr = forceList;
        }
        try {
          C.applyForces(fr, FIXED);
        } catch (e) {
          logErr('Course.applyForces', e);
        }
      }
      // bord du monde : courant qui repousse gentiment vers le parcours (pas un mur)
      if (player && edge.k > 0 && !player.inVortex) {
        const v = (tOn ? tb : player.ski).velocity, k = edge.k;
        v.x += edge.x * 3.5 * k * FIXED;
        v.z += edge.z * 3.5 * k * FIXED;
        const out = -(v.x * edge.x + v.z * edge.z); // composante qui s'éloigne
        if (out > 0) {
          const f = out * (1 - Math.exp(-1.2 * k * FIXED));
          v.x += edge.x * f;
          v.z += edge.z * f;
        }
      }
      activeSkis.length = 0;
      for (let i = 0; i < N; i++) {
        const r = racers[i];
        if (r.inVortex) continue;
        try {
          r.ski.step(FIXED);
        } catch (e) {
          logErr('ski.step', e);
        }
        activeSkis.push(r.ski);
      }
      if (tOn) {
        try {
          tb.step(FIXED);
        } catch (e) {
          logErr('turtle.step', e);
        }
        activeSkis.push(tb); // îles, berges, parois, jet skis (dont le sien, abandonné : poussable)
      }
      if (TT.Physics && TT.Physics.collide) {
        try {
          TT.Physics.collide(activeSkis, (C && C.obstacles) || EMPTY);
        } catch (e) {
          logErr('Physics.collide', e);
        }
      }
      if (freeOn() && player && TT.OnFoot && TT.OnFoot.nudgeSki && !player.inVortex) {
        try { TT.OnFoot.nudgeSki(turtleOn() ? tb : player.ski); } catch (e) { logErr('OnFoot.nudgeSki', e); }
      }
      // le jet ski du départ reste dans l'eau du bord (la houle et la berge le repoussent sinon)
      if (beachPark && player && swim.mode === 'foot' && !player.inVortex) {
        const sk = player.ski, bp = beachPark;
        const dx = sk.position.x - bp.skiX, dz = sk.position.z - bp.skiZ;
        const yawOff = Math.atan2(Math.sin(skiYaw(player) - bp.yaw), Math.cos(skiYaw(player) - bp.yaw));
        if (dx * dx + dz * dz > 0.55 * 0.55 || Math.abs(yawOff) > 0.35) {
          teleport(player, sV3.set(bp.skiX, bp.skiY, bp.skiZ), bp.yaw);
        }
      }
    }

    // a devant b ?
    function ahead(a, b) {
      const fa = a.finishTime != null, fb = b.finishTime != null;
      if (fa && fb) return a.finishTime < b.finishTime;
      if (fa !== fb) return fa;
      return aux[a.id].effS > aux[b.id].effS;
    }
    function updateRanking(dt) {
      for (let i = 0; i < N; i++) {
        const r = racers[i];
        let v = r.progress.s || 0;
        try {
          v = effS(r);
        } catch (e) {
          logErr('Course.effectiveS', e);
        }
        aux[i].effS = v;
      }
      for (let i = 1; i < N; i++) {
        const x = order[i];
        let j = i - 1;
        while (j >= 0 && ahead(x, order[j])) {
          order[j + 1] = order[j];
          j--;
        }
        order[j + 1] = x;
      }
      for (let i = 0; i < N; i++) {
        const r = order[i];
        r.place = i + 1;
        const rk = aux[r.id].rank;
        rk.finished = r.finished;
        rankingArr[i] = rk;
      }
      overtakeCd -= dt;
      if (player) {
        if (state === 'race' && !player.finished && raceTime > 1.5 && player.place < lastPlace && overtakeCd <= 0) {
          sfx('overtake');
          overtakeCd = 0.7;
        }
        lastPlace = player.place;
      }
    }

    function gateOf(i) {
      const g = TT.Course && TT.Course.gates;
      return g && i >= 0 && i < g.length ? g[i] : null;
    }
    function allGatesPassed(r) {
      const g = TT.Course && TT.Course.gates;
      return !g || !g.length || (r.nextGate | 0) >= g.length;
    }

    // élan modéré dans l'axe du cap après un retour (le joueur repart tout de suite)
    function kickForward(r, yaw, speed) {
      const v = r.ski.velocity;
      if (!v) return;
      v.set(-Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed);
    }

    // 15 m (IA) / 8 m (joueur) avant la porte gi, centré (petit décalage par IA), cap = tangente
    function respawnAtGate(r, gi) {
      const g = gateOf(gi);
      if (!g || !g.position) return false;
      const C = TT.Course;
      if (g.tangent) tmpT.copy(g.tangent);
      else if (C && C.tangentAt && isFinite(g.s)) C.tangentAt(g.s, tmpT);
      else tmpT.set(0, 0, -1);
      tmpT.y = 0;
      if (tmpT.lengthSq() < 1e-6) tmpT.set(0, 0, -1);
      tmpT.normalize();
      const yaw = Math.atan2(-tmpT.x, -tmpT.z);
      tmpP.copy(g.position).addScaledVector(tmpT, r.isPlayer ? -GATE_BACK_PLAYER : -15);
      const off = r.isPlayer ? 0 : (r.id - (N - 1) / 2) * 1.6;
      tmpP.x += Math.cos(yaw) * off;
      tmpP.z += -Math.sin(yaw) * off;
      tmpP.y = baseLevelAt(tmpP.x, tmpP.z, tubeOn() ? g.position.y : undefined);
      teleport(r, tmpP, yaw);
      aux[r.id].gateMiss = -1;
      aux[r.id].gateMissT = 0;
      if (r.isPlayer) {
        chase.snap = true;
        kickForward(r, yaw, RESPAWN_SPEED);
      }
      return true;
    }

    // niveau de l'eau sans vagues (paliers de la rivière ; 0 en mer)
    function baseLevelAt(x, z, yHint) {
      const W = TT.Water;
      if (!W || !W.baseLevel) return 0;
      const h = W.baseLevel(x, z, yHint);
      return isFinite(h) ? h : 0;
    }
    const riverOn = () => !!(TT.Course && TT.Course.isRiver && TT.Course.isRiver());
    const slideOn = () => !!(TT.Course && TT.Course.isSlide && TT.Course.isSlide());
    // tubes sous-marins (niveau 10)
    const tubeOn = () => !!(TT.Course && TT.Course.isTube && TT.Course.isTube());
    // canal où se trouve le joueur, pour la tortue géante : toboggan, ou tube s'il est dedans ; sinon null
    function channelOf() {
      const C = TT.Course;
      if (slideOn()) return C.slideInfo();
      return tubeNow() && C.tubeChannel ? C.tubeChannel(player.progress.s || 0) : null;
    }
    const tubeLoc = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
    const tubeP = new V3();
    // hauteur du corps du joueur (jet ski, nageur, tortue)
    function bodyY() {
      return swim.mode === 'swim' ? swim.y : swim.mode === 'turtle' || swim.mode === 'mount' ? swim.tPos.y
        : offSki() && swim.rider ? swim.rider.position.y : player.ski.position.y;
    }
    // le joueur est-il dans un tube en ce moment ? (tubeLoc rempli)
    function tubeNow() {
      if (!player || !tubeOn() || player.inVortex) return false;
      const bp = bodyPos() || player.ski.position;
      tubeP.set(bp.x, bodyY(), bp.z);
      return TT.Course.inTubeAt(tubeP, tubeLoc);
    }
    // parcours sous la mer mais pilote resté au-dessus (entrée du tube contournée) ou sorti du verre
    function offTube(r) {
      if (!tubeOn() || !r) return false;
      const bp = (r.isPlayer && bodyPos()) || r.ski.position;
      tubeP.set(bp.x, r.isPlayer ? bodyY() : bp.y, bp.z);
      return TT.Course.offTube(tubeP, r.progress.s || 0);
    }
    // toboggan : le point est-il tombé du canal (plus de 25 m sous la surface au centre) ?
    function fellOff(r) {
      if (!slideOn()) return false;
      const S = TT.Course.slideInfo(), s = r.progress.s || 0;
      if (!S || s >= S.sExit - 5) return false;
      return r.ski.position.y < S.yAt(clamp(s, S.s0, S.sExit)) - 25;
    }
    function turtleFell() {
      if (!turtleOn() || !slideOn()) return false;
      const S = TT.Course.slideInfo(), s = player.progress.s || 0;
      if (!S || s >= S.sExit - 5) return false;
      return tb.position.y < S.yAt(clamp(s, S.s0, S.sExit)) - 25;
    }

    function respawn(r) {
      // porte suivante pas encore passée et déjà dépassée (ou presque) : on repart devant elle
      const gi = r.nextGate | 0;
      const g = r.finishTime == null ? gateOf(gi) : null;
      if (g && isFinite(g.s) && (r.progress.s || 0) > g.s - 15 && respawnAtGate(r, gi)) {
        if (r.isPlayer) toast('Hop, retour sur le parcours !', 'info');
        return;
      }
      const C = TT.Course;
      const len = C && C.length > 0 ? C.length : Infinity;
      const s = clamp(r.progress.s || 0, 0, len);
      if (C && C.pointAt) C.pointAt(s, tmpP);
      else tmpP.set(0, 0, -s);
      if (C && C.tangentAt) C.tangentAt(s, tmpT);
      else tmpT.set(0, 0, -1);
      const yaw = Math.atan2(-tmpT.x, -tmpT.z);
      // petit décalage latéral par pilote pour ne pas empiler deux skis au même endroit (joueur : centré)
      const off = r.isPlayer ? 0 : (r.id - (N - 1) / 2) * 2;
      tmpP.x += Math.cos(yaw) * off;
      tmpP.z += -Math.sin(yaw) * off;
      tmpP.y = baseLevelAt(tmpP.x, tmpP.z, slideOn() || tubeOn() ? tmpP.y : undefined);
      teleport(r, tmpP, yaw);
      if (r.isPlayer) {
        chase.snap = true;
        kickForward(r, yaw, RESPAWN_SPEED * 0.8);
        toast('Hop, retour sur le parcours !', 'info');
      }
    }

    // repose la tortue chevauchée sur la surface (pente / relevé), sans toucher au jet ski abandonné
    function placeTurtleBody(pos, yaw, speed) {
      if (!tb) return false;
      tb.boost = 0;
      tb.setPose(pos, yaw);
      if (slideOn() || tubeOn()) {
        const SL = slideOn() ? TT.Course.slideInfo() : TT.Course.tubeChannel(player.progress.s || 0);
        if (SL && SL.locate && SL.locate(pos.x, pos.z, pos.y, turLoc) && turLoc.s < SL.sExit) {
          const pitch = Math.atan(-Math.sin(yaw) * turLoc.gx - Math.cos(yaw) * turLoc.gz);
          const roll = -Math.atan(Math.cos(yaw) * turLoc.gx - Math.sin(yaw) * turLoc.gz);
          tEul.set(pitch, yaw, roll, 'YXZ');
          tb.quaternion.setFromEuler(tEul);
          tb.prevQuaternion.copy(tb.quaternion);
        }
      }
      const sp = speed > 0 ? speed : RESPAWN_SPEED * 0.8;
      tb.velocity.set(-Math.sin(yaw) * sp, 0, -Math.cos(yaw) * sp);
      swim.tSpeed = sp;
      swim.tYaw = yaw;
      swim.tPos.copy(tb.position);
      chase.snap = true;
      const C = TT.Course;
      if (C && C.progress) {
        const q = C.progress(tb.position, player.progress);
        if (q) copyProgress(player.progress, q);
      }
      return true;
    }
    function respawnTurtleAtGate(gi) {
      const g = gateOf(gi);
      if (!g || !g.position || !tb) return false;
      const C = TT.Course;
      if (g.tangent) tmpT.copy(g.tangent);
      else if (C && C.tangentAt && isFinite(g.s)) C.tangentAt(g.s, tmpT);
      else tmpT.set(0, 0, -1);
      tmpT.y = 0;
      if (tmpT.lengthSq() < 1e-6) tmpT.set(0, 0, -1);
      tmpT.normalize();
      const yaw = Math.atan2(-tmpT.x, -tmpT.z);
      tmpP.copy(g.position).addScaledVector(tmpT, -GATE_BACK_PLAYER);
      tmpP.y = baseLevelAt(tmpP.x, tmpP.z, g.position.y);
      placeTurtleBody(tmpP, yaw, RESPAWN_SPEED);
      aux[player.id].gateMiss = -1;
      aux[player.id].gateMissT = 0;
      return true;
    }
    function respawnTurtle() {
      const gi = player.nextGate | 0;
      const g = player.finishTime == null ? gateOf(gi) : null;
      if (g && isFinite(g.s) && (player.progress.s || 0) > g.s - 15 && respawnTurtleAtGate(gi)) {
        toast('Hop, retour sur le parcours !', 'info');
        return;
      }
      const C = TT.Course;
      const len = C && C.length > 0 ? C.length : Infinity;
      const s = clamp(player.progress.s || 0, 0, len);
      if (C && C.pointAt) C.pointAt(s, tmpP);
      else tmpP.set(0, 0, -s);
      if (C && C.tangentAt) C.tangentAt(s, tmpT);
      else tmpT.set(0, 0, -1);
      const yaw = Math.atan2(-tmpT.x, -tmpT.z);
      tmpP.y = baseLevelAt(tmpP.x, tmpP.z, slideOn() || tubeOn() ? tmpP.y : undefined);
      placeTurtleBody(tmpP, yaw, RESPAWN_SPEED * 0.8);
      toast('Hop, retour sur le parcours !', 'info');
    }

    function checkRespawnAndFallbacks(dt) {
      const C = TT.Course;
      const finishS = C && C.finishS != null ? C.finishS : (C && C.length) || 0;
      const vp = C && C.vortexPosition;
      const racing = state === 'race' || state === 'vortex' || state === 'results';
      for (let i = 0; i < N; i++) {
        const r = racers[i], a = aux[i];
        if (a.vortexIn) continue;
        if (freeOn()) continue; // balade : pas d'arrivée, pas de retour automatique
        // filets de sécurité si course.js n'émet pas finish / vortex
        if (racing && r.finishTime == null && finishS > 0 && r.progress.s > finishS + 15 && allGatesPassed(r) &&
          (!r.isPlayer || Math.abs(r.progress.lateral || 0) < courseHalf() + 20)) markFinish(r);
        if (r.finishTime != null && vp) {
          const rp = (r.isPlayer && bodyPos()) || r.ski.position;
          const dx = rp.x - vp.x, dz = rp.z - vp.z;
          if (dx * dx + dz * dz < 16) {
            enterVortex(r);
            continue;
          }
        }
        if (r.isPlayer && r.finishTime != null && state === 'race') {
          if (!swim.mode) postFinishT += dt;
          // le nageur peut aussi entrer dans le vortex à la nage
          const bpv = bodyPos();
          if (bpv && swim.mode !== 'vortex' && vp) {
            const dx = bpv.x - vp.x, dz = bpv.z - vp.z;
            const rr = (C.vortexRadius || 9) * 0.8;
            if (dx * dx + dz * dz < rr * rr) { enterVortex(r); continue; }
          }
          if (postFinishT > AUTO_VORTEX && !swim.mode) {
            enterVortex(r);
            continue;
          }
        }
        if (!racing || (r.isPlayer && state !== 'race')) continue;
        // toboggan : tombé du canal (saut hors des parois…) → retour doux sur le toboggan
        if (r.isPlayer && turtleFell()) {
          respawnTurtle();
          continue;
        }
        if (r.finishTime == null && !(r.isPlayer && swim.mode) && fellOff(r)) {
          respawn(r);
          continue;
        }
        // tube : IA (ou pilote auto) au-dessus du tube au lieu d'être dedans → retour dans le tube ; le joueur a l'invite R
        if (r.finishTime == null && (!r.isPlayer || (AUTOPILOT && r.ai && !swim.mode)) && offTube(r)) {
          a.offTubeT = (a.offTubeT || 0) + dt;
          if (a.offTubeT > 1.2) {
            a.offTubeT = 0;
            a.tubeBack = (a.tubeBack || 0) + 1; // tests
            respawn(r);
            continue;
          }
        } else a.offTubeT = 0;

        // portes
        if (r.finishTime == null) {
          const gi = r.nextGate | 0;
          const g = gateOf(gi);
          const over = g && isFinite(g.s) ? (r.progress.s || 0) - g.s : -1;
          if (r.isPlayer) {
            if (g && over > 12 && a.gateMiss !== gi) { // filet si 'gateMissed' n'arrive pas
              a.gateMiss = gi;
              a.gateMissT = 0;
              sfx('gateMissed');
            }
            if (a.gateMiss >= 0) {
              // plus de téléport automatique : flèche + invite « ESPACE / R : revenir à la porte »
              const gm = gateOf(a.gateMiss);
              if (!gm || (r.nextGate | 0) > a.gateMiss) a.gateMiss = -1;
              else a.gateMissT += dt;
              // pilote auto des tests (?autopilot) : ancien filet (6 s) pour que les courses automatiques finissent
              if (a.gateMiss >= 0 && AUTOPILOT && r.ai && a.gateMissT > 6) {
                respawnAtGate(r, a.gateMiss);
                continue;
              }
            }
          } else if (g && over > 30) {
            respawnAtGate(r, gi);
            continue;
          }
        }

        // hors parcours / coincé
        const lat = Math.abs(r.progress.lateral || 0);
        const offOk = r.finishTime == null; // après la ligne : il file vers le vortex
        const st = r.ski.state;
        if ((r.ski.input.throttle || 0) > 0.3 && (st.speed || 0) < 0.5) a.stuck += dt;
        else a.stuck = 0;
        if (r.isPlayer) {
          // exploration libre : jamais de retour automatique hors piste (invite « R : revenir sur le parcours »),
          // filet de sécurité seulement si vraiment coincé longtemps
          if (a.stuck > PLAYER_STUCK_NET && !swim.mode) respawn(r);
          else if (AUTOPILOT && r.ai && !swim.mode && ((offOk && lat > RESPAWN_FAR) || a.stuck > 6)) respawn(r); // tests
        } else if ((offOk && lat > RESPAWN_FAR) || a.stuck > 6) {
          respawn(r);
          a.offWarned = false;
        }
      }
    }

    // flèche HUD vers la porte ratée : angle relatif à l'avant caméra (0 = devant, + = à droite)
    function gateArrow() {
      if (!player || state !== 'race') return null;
      if (player.finishTime != null && !player.inVortex) {
        // après l'arrivée : la flèche montre le vortex
        const C = TT.Course, vp = C && C.vortexPosition;
        if (!vp) return null;
        const ref = offSki() ? swim.pos : player.model.position;
        const dx = vp.x - ref.x, dz = vp.z - ref.z;
        if (dx * dx + dz * dz < 18 * 18) return null;
        camera.getWorldDirection(tmpV);
        const fx = tmpV.x, fz = tmpV.z, fl = Math.sqrt(fx * fx + fz * fz) || 1;
        const rx = -fz / fl, rz = fx / fl;
        const a = Math.atan2(dx * rx + dz * rz, (dx * fx + dz * fz) / fl);
        return Math.abs(a) < 0.35 ? null : a; // déjà en face : pas de flèche
      }
      const a = aux[player.id];
      if (a.gateMiss < 0) return null;
      const g = gateOf(a.gateMiss);
      if (!g || !g.position) return null;
      camera.getWorldDirection(tmpV);
      const fx = tmpV.x, fz = tmpV.z;
      const fl = Math.sqrt(fx * fx + fz * fz) || 1;
      const dx = g.position.x - camera.position.x, dz = g.position.z - camera.position.z;
      const rx = -fz / fl, rz = fx / fl; // droite caméra (horizontale)
      return Math.atan2(dx * rx + dz * rz, (dx * fx + dz * fz) / fl);
    }

    // flèche HUD vers son jet ski quand on l'a quitté (nage, tortue) : angle relatif à l'avant caméra, distance dans skiDist
    let skiDist = 0;
    function skiArrow() {
      skiDist = 0;
      if (!player || state !== 'race' || player.inVortex || !offSki() || swim.mode === 'board' || swim.mode === 'vortex') return null;
      const bp = bodyPos(), sk = player.model.position;
      if (!bp) return null;
      const dx = sk.x - bp.x, dz = sk.z - bp.z;
      skiDist = Math.sqrt(dx * dx + dz * dz);
      if (skiDist < 4) return null; // juste à côté : l'invite « E : remonter » suffit
      camera.getWorldDirection(tmpV);
      const fx = tmpV.x, fz = tmpV.z, fl = Math.sqrt(fx * fx + fz * fz) || 1;
      const rx = -fz / fl, rz = fx / fl;
      return Math.atan2(dx * rx + dz * rz, (dx * fx + dz * fz) / fl);
    }
    // repère 3D au-dessus du jet ski abandonné (pointe vers le bas, couleur du perso, grossit avec la distance)
    let skiMark = null, skiMarkCol = -1;
    function updateSkiMark() {
      const on = hud.skiArrow != null && state === 'race' && !paused;
      if (!on) {
        if (skiMark && skiMark.visible) skiMark.visible = false;
        return;
      }
      if (!skiMark) {
        skiMark = new THREE.Group();
        skiMark.name = 'skiMark';
        const mat = new THREE.MeshBasicMaterial({ color: 0xff7e68, fog: false });
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.1, 14), mat);
        cone.rotation.x = Math.PI; // pointe vers le bas
        TT.addOutline(cone, 0.07);
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 10), mat);
        ball.position.y = 0.95;
        TT.addOutline(ball, 0.06);
        skiMark.add(cone, ball);
        skiMark.userData.mat = mat;
        skiMark.renderOrder = 5;
        scene.add(skiMark);
      }
      const c = player.character && isFinite(player.character.color) ? player.character.color : 0xff7e68;
      if (c !== skiMarkCol) {
        skiMarkCol = c;
        skiMark.userData.mat.color.setHex(c);
      }
      const k = clamp(skiDist / 22, 1, 4);
      const p = player.model.position;
      skiMark.position.set(p.x, p.y + 2.3 + 0.9 * k + 0.25 * Math.sin(time * 3.2), p.z);
      skiMark.rotation.y = time * 1.6;
      skiMark.scale.setScalar(k);
      // caméra qui recule à travers le repère (on s'éloigne à pied du jet ski) : on le masque au lieu de remplir l'écran
      skiMark.visible = camera.position.distanceTo(skiMark.position) > 3 + 1.6 * k;
    }

    // ------------------------------------------------------------------ exploration libre / retours (touches R, Espace)
    function courseHalf() {
      const C = TT.Course;
      return C && C.width > 0 ? C.width / 2 : 18;
    }
    // limite douce du monde = un peu au-delà de l'île la plus lointaine (là où le décor s'arrête)
    function computeWorldLimit() {
      const C = TT.Course;
      let lim = 0;
      safe('worldLimit', () => {
        if (C && C.islands && C.distanceToCenterline) {
          for (const is of C.islands) {
            if (!is || !isFinite(is.x) || !isFinite(is.z)) continue;
            const d = C.distanceToCenterline(is.x, is.z) + (is.radius || is.r || 0);
            if (d > lim) lim = d;
          }
        }
      });
      worldLimit = lim > 0 ? clamp(lim + 40, 260, 1200) : 450;
    }
    // distance au tracé (point de progression le plus proche) → courant de retour au-delà de worldLimit
    function updateEdge(pos, dt) {
      edge.k = 0;
      if (freeOn()) return;
      const C = TT.Course;
      if (!C || !C.pointAt || !player || state !== 'race' || player.inVortex) return;
      const len = C.length > 0 ? C.length : 0;
      C.pointAt(clamp(player.progress.s || 0, 0, len), edgeP);
      const dx = edgeP.x - pos.x, dz = edgeP.z - pos.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d <= worldLimit || d < 1e-3) return;
      edge.k = clamp((d - worldLimit) / 60, 0, 2);
      edge.x = dx / d;
      edge.z = dz / d;
      if (time - edge.warnAt > 12) {
        edge.warnAt = time;
        toast('Le courant te ramène doucement…', 'info');
      }
    }
    function isOffCourse(r) {
      if (riverOn()) return edge.k > 0; // rivière : les berges sont solides, on ne peut pas sortir
      if (slideOn()) return edge.k > 0 || fellOff(r); // toboggan : parois solides
      if (tubeOn() && offTube(r)) return true; // au-dessus du tube
      return Math.abs(r.progress.lateral || 0) > courseHalf() + 10 || edge.k > 0;
    }
    // touche R (ou Espace sur porte ratée sans objet) : retour à la porte ratée, sinon sur le parcours
    function doBack(fromSpace) {
      if (freeOn()) return false;
      if (!player || state !== 'race' || player.inVortex || player.finishTime != null) return false;
      const a = aux[player.id];
      if (fromSpace && a.gateMiss < 0) return false;
      // toboggan : R recentre la tortue chevauchée (le jet ski abandonné reste où il est)
      const inTb = tubeNow();
      if (turtleOn() && (slideOn() || inTb)) {
        if (a.gateMiss >= 0) {
          if (respawnTurtleAtGate(a.gateMiss)) {
            toast('Hop ! Retour à la porte', 'info');
            sfx('gate', 0.4);
            return true;
          }
          a.gateMiss = -1;
        }
        if (fromSpace) return false;
        const lat = Math.abs(player.progress.lateral || 0);
        const slow = Math.abs(swim.tSpeed) < 2;
        if (lat > 3 || slow || turtleFell() || !player.progress.onCourse) {
          respawnTurtle();
          a.stuck = 0;
          return true;
        }
        toast('Tu es déjà sur le parcours !', 'info');
        return false;
      }
      if (swim.mode) forceBoard();
      if (a.gateMiss >= 0) {
        if (respawnAtGate(player, a.gateMiss)) {
          toast('Hop ! Retour à la porte', 'info');
          sfx('gate', 0.4);
          return true;
        }
        a.gateMiss = -1;
      }
      if (fromSpace) return false;
      // rivière : R remet au milieu de la rivière (dès qu'on s'est un peu écarté, ou coincé contre la berge)
      const riverBack = (riverOn() || slideOn() || inTb) && (Math.abs(player.progress.lateral || 0) > (slideOn() || inTb ? 3 : 6) || (player.ski.state.speed || 0) < 2);
      if (riverBack || isOffCourse(player) || a.stuck > 1 || !player.progress.onCourse) {
        respawn(player);
        a.stuck = 0;
        return true;
      }
      toast('Tu es déjà sur le parcours !', 'info');
      return false;
    }

    // ------------------------------------------------------------------ nage
    function playerRider() {
      return player && player.model && player.model.userData ? player.model.userData.rider || null : null;
    }
    function skiYaw(r) {
      sV1.set(0, 0, -1).applyQuaternion(r.model.quaternion);
      return Math.atan2(-sV1.x, -sV1.z);
    }
    function canSwim() {
      const rd = playerRider();
      return !!(rd && rd.userData && rd.userData.setSwimPose && state === 'race' && player && !paused && !swim.mode &&
        !player.inVortex);
    }
    function startSwim() {
      if (!canSwim()) return false;
      if (player.ski.state && player.ski.state.airborne) {
        toast('Attends d’être sur l’eau !', 'info');
        return false;
      }
      const rd = playerRider();
      swim.rider = rd;
      swim.racer = player;
      swim.style = rd.userData.swimStyle || player.character.swim || 'crawl';
      swim.mode = 'stop';
      swim.t = 0;
      swim.swimT = 0;
      swim.called = false;
      player.ski.boost = 0;
      swim.depth = 0;
      swim.air = 1;
      sfx('click');
      return true;
    }
    function enterFoot(px, pz, pyaw) {
      const rd = swim.rider || playerRider();
      if (!rd || !player) return false;
      swim.rider = rd;
      swim.racer = player;
      const m = player.model;
      if (rd.parent !== scene) scene.attach(rd);
      safe('model.setVest', () => m && m.userData.setVest && m.userData.setVest(false));
      swim.mode = 'foot';
      swim.depth = 0;
      swim.air = 1;
      swim.speed = 0;
      swim.near = false;
      swim.target = null;
      if (TT.OnFoot) TT.OnFoot.begin(rd, px, pz, pyaw || 0);
      const d = TT.OnFoot && TT.OnFoot.debug ? TT.OnFoot.debug() : null;
      const fy = d ? d.y : 0;
      swim.pos.set(px, fy, pz);
      swim.y = fy;
      swim.yaw = pyaw || 0;
      swim.camP.set(px, fy + 1.05, pz);
      swim.camYaw = pyaw || 0;
      swim.camDist = 6.4;
      swim.camH = 3.35;
      chase.snap = true;
      return true;
    }
    function enterSwimFromFoot() {
      const end = TT.OnFoot ? TT.OnFoot.end() : { x: swim.pos.x, y: swim.y, z: swim.pos.z, yaw: swim.yaw };
      const rd = swim.rider;
      if (!rd) return;
      swim.mode = 'swim';
      swim.t = 0;
      swim.depth = 0;
      swim.air = 1;
      swim.beach = false;
      swim.pos.set(end.x, 0, end.z);
      swim.y = waterH(end.x, end.z) - 0.04;
      swim.yaw = end.yaw;
      swim.speed = 1.2;
      swim.phase = 0;
      swim.stroke = 0.4;
      swim.swimT = 0;
      swim.called = false;
      swim.camP.set(end.x, swim.y, end.z);
      swim.camYaw = end.yaw;
      rd.position.set(end.x, swim.y, end.z);
      if (rd.userData.setSwimPose) {
        swim.pose.style = swim.style;
        swim.pose.dive = 0;
        swim.pose.phase = 0;
        swim.pose.stroke = 0.4;
        rd.userData.setSwimPose(swim.pose);
      }
      toast('Plouf !', 'info');
      sfx('dive');
    }
    function mountFromBeach() {
      if (swim.mode !== 'foot' || !TT.OnFoot) return false;
      const end = TT.OnFoot.end();
      swim.mode = 'board';
      swim.beach = true;
      beachPark = null;
      swim.t = 0.32 * SWIM.boardDur;
      swim.from.set(end.x, end.y + 0.2, end.z);
      swim.fromYaw = end.yaw;
      swim.depth = 0;
      swim.air = 1;
      sfx('swimStroke', 1);
      return true;
    }
    function dismountHere() {
      if (!footOn() || swim.mode || !player) return false;
      const land = TT.OnFoot.dismountLand(player.ski);
      if (!land) return false;
      if (!freeOn()) player.ski.velocity.set(0, 0, 0); // île de Ré : le jet ski reste garé au bord
      return enterFoot(land.x, land.z, skiYaw(player));
    }
    function tryBeach() {
      if (!footOn() || swim.mode !== 'swim' || swim.depth > 0.2) return;
      const W = footWorld();
      if (!W || !W.isLand || !W.isLand(swim.pos.x, swim.pos.z)) return;
      const h = W.heightAt ? W.heightAt(swim.pos.x, swim.pos.z) : 0;
      const w = W.waterAt ? W.waterAt(swim.pos.x, swim.pos.z) : 0;
      if (w != null && (w - h) >= 0.28) return;
      enterFoot(swim.pos.x, swim.pos.z, swim.yaw);
    }
    // île de Ré : le nageur ne passe ni sous l'île ni sous le sable ; arrivé sur la terre, il refait surface (→ plage)
    function reSwimGuard() {
      if (!reFootOn()) return;
      const W = footWorld();
      const x = swim.pos.x, z = swim.pos.z;
      if (W.isLand(x, z)) swim.depth = Math.min(swim.depth || 0, 0.18);
      const floor = W.heightAt(x, z) + 0.3;
      if (isFinite(floor) && swim.y < floor) swim.y = floor;
    }
    function setRiderRoot(rd, pos, yaw, pitch, tilt) {
      rd.position.copy(pos);
      sQ1.setFromAxisAngle(UP, yaw);
      sQ2.setFromAxisAngle(XAXIS, pitch);
      if (tilt) rd.quaternion.copy(tilt).multiply(sQ1).multiply(sQ2);
      else rd.quaternion.copy(sQ1).multiply(sQ2);
    }
    function seatWorld(out) {
      const m = player.model;
      m.updateMatrixWorld(true);
      const rp = m.userData.riderPosition || (TT.Models && TT.Models.dims && TT.Models.dims.riderPosition);
      if (rp) out.copy(rp);
      else out.set(0, 0.5, 0.2);
      return out.applyMatrix4(m.matrixWorld);
    }
    // côté par lequel on quitte le jet ski ou la tortue : droite (1) ; dans un tube, gauche (−1) si la paroi est à droite
    function tubeSide(yaw) {
      if (!tubeNow()) return 1;
      const right = Math.cos(yaw) * -tubeLoc.tz - Math.sin(yaw) * tubeLoc.tx; // droite du corps · droite du parcours
      return tubeLoc.lat * right > 0.5 ? -1 : 1;
    }
    function beginDive() {
      const m = player.model, rd = swim.rider;
      m.updateMatrixWorld(true);
      rd.getWorldPosition(swim.from);
      const yaw = skiYaw(player);
      swim.fromYaw = yaw;
      const sd = tubeSide(yaw);
      swim.toYaw = yaw - (Math.PI / 2) * sd; // plongeon par la droite du jet ski (dans un tube : vers le milieu)
      const rx = Math.cos(yaw) * sd, rz = -Math.sin(yaw) * sd, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      swim.to.set(swim.from.x + rx * 2.5 + fx * 0.3, 0, swim.from.z + rz * 2.5 + fz * 0.3);
      scene.attach(rd); // garde la transformation monde
      safe('model.setVest', () => m.userData.setVest && m.userData.setVest(false)); // le gilet reste sur la selle
      swim.tilt.identity();
      swim.mode = 'dive';
      swim.t = 0;
      swim.entered = false;
      swim.camP.copy(swim.from);
      swim.camYaw = yaw;
      sfx('swimJump');
    }
    function finishBoard(silent) {
      const pr = swim.racer || player;
      const m = pr && pr.model, rd = swim.rider;
      releaseTur();
      safe('SeaLife.cancelTurtleCall', () => TT.SeaLife && TT.SeaLife.cancelTurtleCall && TT.SeaLife.cancelTurtleCall());
      if (TT.OnFoot) TT.OnFoot.end();
      swim.called = false;
      swim.mode = null;
      swim.beach = false;
      swim.depth = 0;
      swim.air = 1;
      swim.speed = 0;
      swim.near = false;
      swim.nearTur = -1;
      swim.target = null;
      if (!m || !rd) return;
      if (rd.parent !== m) m.add(rd);
      rd.visible = true;
      const rp = m.userData.riderPosition || (TT.Models && TT.Models.dims && TT.Models.dims.riderPosition);
      if (rp) rd.position.copy(rp);
      rd.quaternion.identity();
      rd.scale.setScalar(1);
      safe('model.setVest', () => m.userData.setVest && m.userData.setVest(true));
      safe('model.setPose', () => m.userData.setPose && m.userData.setPose(aux[pr.id].pose));
      safe('model.resetHair', () => {
        m.updateMatrixWorld(true);
        if (m.userData.resetHair) m.userData.resetHair();
      });
      if (!silent) {
        toast('C’est reparti !', 'info');
        sfx('climb');
      }
    }
    // remet le pilote sur son jet ski immédiatement (restart, menu, arrivée, R)
    function forceBoard() {
      if (!swim.mode) return;
      if (swim.mode === 'stop') {
        swim.mode = null;
        return;
      }
      finishBoard(true);
      chase.snap = true;
    }
    function startBoard() {
      if (swim.mode !== 'swim') return false;
      if (!swim.near) {
        toast('Nage jusqu’à ton jet ski !', 'info');
        return false;
      }
      swim.mode = 'board';
      swim.beach = false;
      beachPark = null;
      swim.t = 0;
      swim.from.copy(swim.rider.position);
      swim.fromYaw = swim.yaw;
      sfx('swimStroke', 1);
      return true;
    }
    const frac = (x) => x - Math.floor(x);
    const bumpF = (u, c, w) => { const d = (u - c) / w; return d * d < 1 ? (1 - d * d) * (1 - d * d) : 0; };
    function swimSplash(x, z, k) {
      sV2.set(x, waterH(x, z), z);
      safe('FX.splash', () => TT.FX && TT.FX.splash && TT.FX.splash(sV2, k));
    }
    // pousse un point (x,z) hors d'un disque ; renvoie true si poussé
    function pushOut(p, cx, cz, rad) {
      const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= rad * rad) return false;
      const d = Math.sqrt(d2) || 1e-3;
      p.x = cx + (dx / d) * rad;
      p.z = cz + (dz / d) * rad;
      return true;
    }
    // ---- tortue géante (SeaLife) : monter, piloter, descendre ----
    function releaseTur() {
      if (swim.tur >= 0) safe('SeaLife.releaseTurtle', () => TT.SeaLife && TT.SeaLife.releaseTurtle && TT.SeaLife.releaseTurtle(swim.tur));
      swim.tur = -1;
    }
    function startMount() {
      const SL = TT.SeaLife;
      if (swim.mode !== 'swim' || swim.nearTur < 0 || !SL || !SL.takeTurtle || !SL.giantTurtleInfo) return false;
      const i = swim.nearTur;
      const inf = SL.giantTurtleInfo(i, swim.tInfo, swim.pos);
      if (!inf || !SL.takeTurtle(i)) return false;
      swim.tur = i;
      swim.tPos.set(inf.x, inf.y, inf.z);
      swim.tYaw = inf.yaw;
      swim.tSpeed = Math.min(inf.speed || 0, 1.2);
      swim.tYawRate = 0;
      swim.tSteer = 0;
      swim.mode = 'mount';
      swim.t = 0;
      swim.fromSki = false;
      swim.mDur = TURTLE.mountDur;
      swim.hop = 0.8;
      swim.from.copy(swim.rider.position);
      swim.fromYaw = swim.yaw;
      swim.wooT = 0;
      sfx('swimStroke', 1);
      return true;
    }
    // depuis le jet ski (lent, tortue à portée) : le pilote quitte la selle et saute directement sur la carapace.
    // Le jet ski est abandonné comme pour la nage (il dérive, flèche, remontée habituelle après la descente).
    function startSkiMount() {
      const SL = TT.SeaLife;
      const i = swim.skiTur;
      if (i < 0 || !canSwim() || !SL || !SL.takeTurtle || !SL.giantTurtleInfo) return false;
      if (player.ski.state && player.ski.state.airborne) return false;
      const inf = SL.giantTurtleInfo(i, swim.tInfo, player.ski.position);
      if (!inf || !SL.takeTurtle(i)) return false;
      const rd = playerRider(), m = player.model;
      swim.rider = rd;
      swim.racer = player;
      swim.style = rd.userData.swimStyle || player.character.swim || 'crawl';
      m.updateMatrixWorld(true);
      rd.getWorldPosition(swim.from);
      swim.fromYaw = skiYaw(player);
      swim.yaw = swim.fromYaw;
      swim.pos.set(swim.from.x, 0, swim.from.z);
      swim.y = player.ski.position.y;
      scene.attach(rd); // garde la transformation monde
      safe('model.setVest', () => m.userData.setVest && m.userData.setVest(false)); // le gilet reste sur la selle
      swim.tilt.identity();
      player.ski.boost = 0;
      swim.swimT = 0;
      swim.called = false;
      swim.depth = 0;
      swim.air = 1;
      swim.skiTur = -1;
      swim.skiCalled = true; // pas de nouvel appel avant d'être reparti vite en jet ski
      swim.tur = i;
      swim.tPos.set(inf.x, inf.y, inf.z);
      swim.tYaw = inf.yaw;
      swim.tSpeed = Math.min(inf.speed || 0, 1.2);
      swim.tYawRate = 0;
      swim.tSteer = 0;
      const dist = Math.hypot(inf.x - swim.from.x, inf.z - swim.from.z);
      swim.fromSki = true;
      swim.mDur = clamp(0.75 + dist * 0.07, TURTLE.mountDur, 1.5);
      swim.hop = 0.9 + dist * 0.1;
      swim.mode = 'mount';
      swim.t = 0.3 * swim.mDur; // pas de phase « nageur qui se redresse » : saut direct depuis la selle
      swim.camP.copy(swim.from);
      swim.camYaw = swim.fromYaw;
      swim.wooT = 0;
      sfx('swimJump');
      return true;
    }
    // jet ski lent près d'une tortue géante libre : swim.skiTur (bouton TORTUE) ; arrêté quelques secondes : une tortue vient
    function updateSkiTurtle(dt) {
      swim.skiTur = -1;
      const SL = TT.SeaLife;
      if (!SL || !SL.giantTurtleNear || !SL.root || !SL.root.visible || swim.mode || !canSwim()) { swim.skiCallT = 0; return; }
      const sk = player.ski;
      if (sk.state && sk.state.airborne) return;
      if (tubeNow()) { swim.skiCallT = 0; return; } // dans un tube : la tortue ne vient que pour un nageur
      const Sld = slideOn() ? TT.Course.slideInfo() : null;
      if (Sld && (player.progress.s || 0) < Sld.sExit - 6) return; // canal du toboggan : pas ici
      const v = Math.hypot(sk.velocity.x, sk.velocity.z);
      if (!Number.isFinite(v)) return;
      if (v < TURTLE.skiV) swim.skiTur = SL.giantTurtleNear(sk.position, TURTLE.skiR);
      if (v > TURTLE.skiRearmV) { swim.skiCalled = false; swim.skiCallT = 0; }
      else if (v < TURTLE.skiCallV && swim.skiTur < 0 && !swim.skiCalled && SL.callTurtle) {
        swim.skiCallT += dt;
        if (swim.skiCallT >= TURTLE.skiCallT) {
          swim.skiCalled = true;
          swim.skiCallT = 0;
          SL.callTurtle(true);
        }
      } else swim.skiCallT = 0;
    }
    function startDismount() {
      if (swim.mode !== 'turtle') return false;
      if (tb && tb.state.airborne) {
        toast('Attends d’être sur l’eau !', 'info');
        return false;
      }
      swim.mode = 'dismount';
      swim.t = 0;
      swim.from.copy(swim.rider.position);
      swim.fromYaw = swim.tYaw;
      const sc = (swim.tInfo && swim.tInfo.scl) || 1;
      const sd = tubeSide(swim.tYaw), rx = Math.cos(swim.tYaw) * sd, rz = -Math.sin(swim.tYaw) * sd;
      swim.to.set(swim.tPos.x + rx * (1.9 * sc + 0.6), 0, swim.tPos.z + rz * (1.9 * sc + 0.6));
      releaseTur(); // elle reprend sa route autonome (cap actuel), sans revenir vers le joueur
      sfx('swimJump');
      return true;
    }
    // point d'assise sur le dôme de la carapace (un peu en avant du centre)
    function turtleSeat(out) {
      const inf = swim.tInfo, sc = inf.scl || 1;
      const fx = -Math.sin(swim.tYaw), fz = -Math.cos(swim.tYaw);
      return out.set(swim.tPos.x + fx * 0.5 * sc, (isFinite(inf.y) ? inf.y : swim.tPos.y) + 0.58 * sc + 0.08, swim.tPos.z + fz * 0.5 * sc);
    }
    // tortue → SeaLife : pose libre (approche, monture) ou, chevauchée, pose du corps physique (y / tangage / roulis)
    function driveTur(posed) {
      const d = swim.tDrive, sc = (swim.tInfo && swim.tInfo.scl) || 1;
      if (posed) {
        // origine du modèle : sous le point de flottaison du corps, selon son « haut » (vagues, tremplin, vol)
        tV.set(0, 0.16 - 0.64 * sc, 0).applyQuaternion(tQ).add(swim.tPos);
        d.x = tV.x; d.y = tV.y; d.z = tV.z;
        d.pitch = tEul.x; d.roll = tEul.z; d.air = !!tb.state.airborne;
        d.yawRate = tb.state.yawRate || 0;
      } else {
        d.x = swim.tPos.x; d.y = NaN; d.z = swim.tPos.z; d.air = false;
        d.yawRate = swim.tYawRate;
      }
      d.yaw = swim.tYaw; d.speed = swim.tSpeed;
      const SL = TT.SeaLife;
      if (swim.tur >= 0 && SL && SL.driveTurtle) SL.driveTurtle(swim.tur, d);
      if (swim.tur >= 0 && SL && SL.giantTurtleInfo) SL.giantTurtleInfo(swim.tur, swim.tInfo, null);
    }
    // pilote à califourchon : siège sur le dôme (un peu en avant), orienté comme le corps (tQ) + contre-gîte
    function setRideRoot(rd, roll) {
      const sc = (swim.tInfo && swim.tInfo.scl) || 1;
      rd.position.set(0, 0.24 - 0.06 * sc, -0.5 * sc).applyQuaternion(tQ).add(swim.tPos);
      sQ2.setFromAxisAngle(sV2.set(0, 0, 1), roll || 0);
      rd.quaternion.copy(tQ).multiply(sQ2);
    }
    // monture : la tortue (cinématique jusque-là) devient un corps physique, élan et cap conservés
    function initTurtleBody() {
      if (!tb) tb = new TT.Physics.JetSki({ params: TURTLE_PHYS, drive: turtleDrive });
      const sc = (swim.tInfo && swim.tInfo.scl) || 1;
      tb.params.collR = 1.7 * sc - 0.3; // + 1,4 (jet ski) = ancien rayon de contact tortue ↔ jet ski
      tb.params.islR = 1.5 * sc;
      tb.bankPad = Math.max(0, 1.5 * sc - 1.3);
      const hint = isFinite(swim.y) ? swim.y : swim.tPos.y;
      sV1.set(swim.tPos.x, waterH(swim.tPos.x, swim.tPos.z, hint), swim.tPos.z);
      tb.boost = 0;
      tb.stun = 0;
      tb.setPose(sV1, swim.tYaw);
      if (slideOn() || tubeOn()) {
        const SL = channelOf();
        if (SL && SL.locate && SL.locate(sV1.x, sV1.z, sV1.y, turLoc) && turLoc.s < SL.sExit) {
          const yaw = swim.tYaw;
          const pitch = Math.atan(-Math.sin(yaw) * turLoc.gx - Math.cos(yaw) * turLoc.gz);
          const roll = -Math.atan(Math.cos(yaw) * turLoc.gx - Math.sin(yaw) * turLoc.gz);
          tEul.set(pitch, yaw, roll, 'YXZ');
          tb.quaternion.setFromEuler(tEul);
          tb.prevQuaternion.copy(tb.quaternion);
        }
      }
      tb.velocity.set(-Math.sin(swim.tYaw) * swim.tSpeed, 0, -Math.cos(swim.tYaw) * swim.tSpeed);
      tb.state.skid = 0;
      swim.tYawRate = 0;
      tQ.copy(tb.quaternion);
      tEul.setFromQuaternion(tQ, 'YXZ');
    }
    // pointe réduite au bord du monde (le courant ramène, la tortue est guidée vers l'intérieur dans turtleDrive)
    function turtleVmax() {
      let m = edge.k > 0 ? Math.max(10, TURTLE.max * (1 - 0.85 * clamp(edge.k, 0, 1))) : TURTLE.max;
      // sur le canal seulement : dans le lac la pointe reste 55 m/s
      if (slideOn() && tb && tb.state.onSlide > 0.2) m = Math.min(m, 45);
      else if (tubeOn() && tb && tb.state.inTube) m = Math.min(m, 34); // tube étroit, virages sans relevé
      return m;
    }
    // loi des nageoires (appelée par physics.js à chaque pas, u = vitesse avant / eau) : accélération douce puis forte,
    // roue libre longue, frein / recul ; consigne de lacet vive à l'arrêt, plus large à la pointe
    function turtleDrive(b, u, dt, out) {
      const T = TURTLE;
      const vmax = turtleVmax() * (b.boost > 0 ? T.boostMax / T.max : 1);
      const x01 = clamp(u / T.max, 0, 1);
      let a;
      if (tIn.fwd && u < vmax) a = Math.min(T.accel * (0.3 + 1.2 * x01) * Math.pow(1 - x01, 0.7) + (u < 0 ? T.brake : 0), (vmax - u) / dt);
      else if (tIn.back) a = u > T.back ? Math.max(-(T.brake + T.brakeK * Math.max(0, u)), (T.back - u) / dt) : 0;
      else if (u > 0) a = Math.max(-(T.coast + T.coastK * u) - (tIn.fwd ? 1.5 * (u - vmax) : 0), -u / dt);
      else a = Math.min(T.brake, -u / dt);
      // la loi est la décélération totale dans l'eau : on rend la traînée de l'air (appliquée par physics.js)
      out.acc = a + (0.6 * b.params.airCdA * u * Math.abs(u)) / b.mass;
      const k01 = clamp(Math.abs(u) / T.max, 0, 1);
      swim.tYawRate = damp(swim.tYawRate, -tIn.steer * T.turnLo + tIn.steer * (T.turnLo - T.turnHi) * Math.sqrt(k01), 4, dt);
      let yr = swim.tYawRate;
      if (edge.k > 0) yr += TT.wrapAngle(Math.atan2(-edge.x, -edge.z) - b.yaw) * clamp(edge.k, 0, 1) * 0.9;
      out.yawRate = yr;
    }
    function updateSwim(dt) {
      if (!swim.mode || !player || swim.mode === 'vortex') return; // vortex : animé par syncModels
      const rd = swim.rider;
      if (!rd || !(state === 'race' || state === 'countdown')) { forceBoard(); return; }
      swim.t += dt;
      const ud = rd.userData, pose = swim.pose;
      pose.style = swim.style;

      if (swim.mode === 'stop') {
        const sp = player.ski.state.speed || 0;
        if ((sp < 2.5 && swim.t > 0.25) || swim.t > SWIM.stopMax) beginDive();
        else return;
      }

      if (swim.mode === 'dive') {
        const u = clamp(swim.t / SWIM.diveDur, 0, 1);
        const e = smoothstep(0, 1, u);
        const surf = waterH(swim.to.x, swim.to.z);
        sV1.lerpVectors(swim.from, swim.to, e);
        sV1.y = TT.lerp(swim.from.y, surf - 0.04, e) + 1.15 * 4 * u * (1 - u);
        const yaw = swim.fromYaw + TT.wrapAngle(swim.toYaw - swim.fromYaw) * smoothstep(0, 0.6, u);
        // debout → tête la première (entrée) → à plat
        const pitch = u < 0.68 ? TT.lerp(SWIM_P0, -0.55, smoothstep(0, 0.68, u)) : TT.lerp(-0.55, 0, smoothstep(0.68, 1, u));
        setRiderRoot(rd, sV1, yaw, pitch, null);
        pose.phase = 0;
        pose.stroke = 0;
        pose.dive = u < 0.8 ? 1 : 1 - smoothstep(0.8, 1, u);
        ud.setSwimPose(pose);
        if (!swim.entered && u >= 0.64) {
          swim.entered = true;
          swimSplash(swim.to.x, swim.to.z, 0.45);
          sfx('dive');
        }
        swim.camP.copy(sV1);
        swim.camP.y = Math.min(sV1.y, surf + 0.6);
        swim.camYaw = yaw;
        if (u >= 1) {
          swim.mode = 'swim';
          swim.t = 0;
          swim.pos.set(swim.to.x, 0, swim.to.z);
          swim.y = surf - 0.04;
          swim.yaw = swim.toYaw;
          swim.speed = 2.2; // glisse du plongeon
          swim.phase = 0;
          swim.stroke = 0.6;
          toast('Plouf ! Baignade !', 'info');
        }
      } else if (swim.mode === 'swim') {
        const inp = (TT.UI && TT.UI.input) || {};
        const auto = AUTOPILOT && player.ai; // tests : pas d'entrée → nage sur place
        const fwd = !auto && (inp.up != null ? !!inp.up : (+inp.throttle || 0) > 0.5);
        const back = !auto && !!inp.down;
        const steer = auto ? 0 : clamp(+inp.steer || 0, -1, 1);
        const target = fwd ? SWIM.speed : back ? SWIM.back : 0;
        swim.speed = damp(swim.speed, target, fwd ? 1.25 : 1.0, dt);
        swim.yaw -= steer * SWIM.turn * dt;
        const act = clamp(Math.abs(swim.speed) / SWIM.speed + Math.abs(steer) * 0.45, 0, 1);
        swim.stroke = damp(swim.stroke, Math.max(act, fwd ? 1 : 0), 3, dt);
        const breast = swim.style === 'breast';
        const sk01 = clamp(Math.abs(swim.speed) / SWIM.speed, 0, 1);
        const rate = breast ? 0.55 + 0.25 * swim.stroke + 0.45 * sk01 : 0.62 + 0.3 * swim.stroke + 0.6 * sk01; // cycles / s
        const ph0 = swim.phase;
        swim.phase += Math.PI * 2 * rate * dt * (swim.speed < 0 ? -0.7 : 1);
        let v = swim.speed;
        if (breast && v > 0) v *= 0.62 + 0.95 * bumpF(frac(swim.phase / (Math.PI * 2)), 0.8, 0.16); // poussée du ciseau
        const fx = -Math.sin(swim.yaw), fz = -Math.cos(swim.yaw);
        swim.pos.x += fx * v * dt;
        swim.pos.z += fz * v * dt;
        // courant du bord du monde, îles, jet skis (on ne passe pas au travers)
        if (edge.k > 0) {
          swim.pos.x += edge.x * 1.4 * Math.min(edge.k, 1.5) * dt;
          swim.pos.z += edge.z * 1.4 * Math.min(edge.k, 1.5) * dt;
        }
        const C = TT.Course, obs = C && C.obstacles;
        if (obs) for (let i = 0; i < obs.length; i++) { const o = obs[i]; if (o && isFinite(o.r)) pushOut(swim.pos, o.x, o.z, o.r + 0.6); }
        // rivière / toboggan : le courant emporte doucement le nageur, la berge (terre, paroi) l'arrête
        if (C && C.bankContact && (riverOn() || slideOn() || tubeOn())) {
          if (tubeOn()) swim.pos.y = swim.y + 0.04;
          if (C.currentAt) {
            swim.pos.y = swim.y;
            C.currentAt(swim.pos, swimPr, sV2);
            const ck = slideOn() ? 0.35 : tubeOn() ? 0.12 : 0.5; // tube : courant très léger, on peut rejoindre le jet ski
            swim.pos.x += sV2.x * ck * dt;
            swim.pos.z += sV2.z * ck * dt;
          }
          if (C.bankContact(swim.pos, swimPr, swimBank, 0.5) && swimBank.pen > 0) {
            swim.pos.x += swimBank.nx * swimBank.pen;
            swim.pos.z += swimBank.nz * swimBank.pen;
          }
        }
        for (let i = 0; i < N; i++) {
          const sk = racers[i].ski.position;
          pushOut(swim.pos, sk.x, sk.z, racers[i] === player ? 1.3 : 1.5);
        }
        let flowed = false;
        if (freeOn() && TT.OnFoot && TT.OnFoot.flowBody) {
          const body = { pos: swim.pos, y: swim.y, yaw: swim.yaw, speed: Math.abs(swim.speed) };
          flowed = !!TT.OnFoot.flowBody(body, dt);
          swim.yaw = body.yaw;
          if (flowed) { swim.speed = body.speed; swim.y = body.y; }
          if (TT.OnFoot.block) {
            const b = TT.OnFoot.block(swim.pos.x, swim.pos.z, swim.y, 0.4);
            swim.pos.x = b.x; swim.pos.z = b.z;
          }
        }
        // suit la houle (hauteur + inclinaison douce)
        let h = 0;
        const W = TT.Water;
        if (W && W.sample) {
          const smp = W.sample(swim.pos.x, swim.pos.z, sSample, time, swim.y);
          h = smp && isFinite(smp.height) ? smp.height : 0;
          if (smp && smp.normal) {
            sV2.copy(UP).lerp(smp.normal, 0.7).normalize();
            sQ3.setFromUnitVectors(UP, sV2);
            swim.tilt.slerp(sQ3, 1 - Math.exp(-5 * dt));
          }
        } else h = waterH(swim.pos.x, swim.pos.z);
        if ((swim.air || 1) <= 0) swim.depth = Math.max(0, (swim.depth || 0) - dt * 0.95);
        else if (inp.dive) swim.depth = Math.min(1, (swim.depth || 0) + dt * 0.85);
        else if (inp.rise) swim.depth = Math.max(0, (swim.depth || 0) - dt * 0.95);
        swim.air = swim.air == null ? 1 : swim.air;
        swim.air += (swim.depth > 0.12 ? -dt / 14 : dt * 0.45);
        if (swim.air < 0) swim.air = 0;
        else if (swim.air > 1) swim.air = 1;
        if (swim.air <= 0 && swim.depth > 0) swim.depth = Math.max(0, swim.depth - dt * 0.95);
        if (!flowed) swim.y = damp(swim.y, h - 0.04 - swim.depth * 2.4, 9, dt);
        reSwimGuard();
        sV1.set(swim.pos.x, swim.y, swim.pos.z);
        setRiderRoot(rd, sV1, swim.yaw, 0, swim.tilt);
        pose.phase = swim.phase;
        pose.stroke = swim.stroke;
        pose.dive = swim.depth * 1.15;
        if (swim.depth > 0.25 && TT.FX && TT.FX.bubbles && Math.random() < dt * 7) TT.FX.bubbles(swim.pos.x, swim.y + 0.2, swim.pos.z);
        ud.setSwimPose(pose);
        // petites éclaboussures + son à chaque mouvement
        const strong = swim.stroke > 0.45 && Math.abs(swim.speed) > 0.25;
        if (breast) {
          const u0 = frac(ph0 / (Math.PI * 2)), u1 = frac(swim.phase / (Math.PI * 2));
          if (swim.speed >= 0 && u0 < 0.72 && u1 >= 0.72 && strong) {
            swimSplash(swim.pos.x - fx * 0.75, swim.pos.z - fz * 0.75, 0.1 + 0.08 * sk01);
            sfx('swimStroke', 0.5 + 0.5 * swim.stroke);
          }
        } else if (Math.floor(ph0 / Math.PI) !== Math.floor(swim.phase / Math.PI) && strong) {
          const side = Math.floor(swim.phase / Math.PI) % 2 === 0 ? -1 : 1;
          const rx = -fz, rz = fx; // droite
          swimSplash(swim.pos.x + fx * 0.85 + rx * side * 0.2, swim.pos.z + fz * 0.85 + rz * side * 0.2, 0.1 + 0.08 * sk01);
          sfx('swimStroke', 0.45 + 0.45 * swim.stroke);
        }
        tryBeach();
        if (swim.mode === 'swim') {
          swim.camP.set(swim.pos.x, swim.y, swim.pos.z);
          swim.camYaw = swim.yaw;
        }
      } else if (swim.mode === 'mount') {
        // monte sur la carapace : se redresse, puis petit saut à califourchon
        const u = clamp(swim.t / (swim.mDur || TURTLE.mountDur), 0, 1);
        const hx = -Math.sin(swim.tYaw), hz = -Math.cos(swim.tYaw);
        swim.tPos.x += hx * swim.tSpeed * dt;
        swim.tPos.z += hz * swim.tSpeed * dt;
        swim.tSpeed = damp(swim.tSpeed, 0.6, 2, dt);
        driveTur();
        const toYaw = Math.atan2(-(swim.tPos.x - swim.from.x), -(swim.tPos.z - swim.from.z));
        if (u < 0.3) {
          const e = smoothstep(0, 0.3, u);
          const yaw = swim.fromYaw + TT.wrapAngle(toYaw - swim.fromYaw) * e;
          sV1.copy(swim.from);
          sV1.y = waterH(sV1.x, sV1.z, swim.tPos.y) - 0.04 - 0.2 * e;
          setRiderRoot(rd, sV1, yaw, SWIM_P0 * e, swim.tilt);
          pose.phase = swim.phase;
          pose.stroke = 0.3 * (1 - e);
          pose.dive = e;
          ud.setSwimPose(pose);
          swim.camP.copy(sV1);
          swim.camYaw = yaw;
        } else {
          const e = smoothstep(0.3, 1, u);
          turtleSeat(sV2);
          sV1.copy(swim.from).lerp(sV2, e);
          const y0 = swim.fromSki ? swim.from.y : waterH(swim.from.x, swim.from.z, swim.from.y) - 0.25; // selle ou eau
          sV1.y = TT.lerp(y0, sV2.y, e) + swim.hop * 4 * e * (1 - e);
          rd.position.copy(sV1);
          sQ1.setFromAxisAngle(UP, toYaw);
          sQ2.setFromAxisAngle(UP, swim.tYaw);
          rd.quaternion.copy(sQ1).slerp(sQ2, e);
          const rp = swim.ride;
          rp.lean = 0; rp.steer = 0; rp.speed = 0; rp.phase = 0;
          if (ud.setRidePose) ud.setRidePose(rp);
          else ud.setPose(swim.seat);
          swim.camP.lerpVectors(sV1, swim.tPos, e);
          swim.camYaw = toYaw + TT.wrapAngle(swim.tYaw - toYaw) * e;
          if (u >= 1) {
            initTurtleBody();
            swim.fromSki = false;
            swim.mode = 'turtle';
            swim.t = 0;
            toast('Youpi ! En route sur la tortue !', 'info');
            sfx('climb');
          }
        }
      } else if (swim.mode === 'turtle') {
        // tortue pilotée : le corps physique (pas fixe, physicsStep) porte la tortue, le pilote et la caméra
        if (!tb) initTurtleBody();
        const inp = (TT.UI && TT.UI.input) || {};
        const auto = AUTOPILOT && player.ai;
        const steer = tCtl ? clamp(+tCtl.steer || 0, -1, 1) : auto ? 0 : clamp(+inp.steer || 0, -1, 1);
        const v0 = swim.tSpeed;
        swim.tPos.lerpVectors(tb.prevPosition, tb.position, lastAlpha);
        tQ.copy(tb.prevQuaternion).slerp(tb.quaternion, lastAlpha);
        // affichage : sur l'eau, la carapace ne passe jamais plus de 0,3 m sous la surface (crête, réception), lissé
        const sink = tb.state.airborne ? 0 : Math.max(0, waterH(swim.tPos.x, swim.tPos.z, swim.tPos.y) - 0.3 - swim.tPos.y);
        swim.tLift = damp(swim.tLift || 0, sink, sink > (swim.tLift || 0) ? 25 : 6, dt);
        swim.tPos.y += swim.tLift;
        tEul.setFromQuaternion(tQ, 'YXZ');
        swim.tYaw = tEul.y;
        swim.tSpeed = tb.state.forwardSpeed || 0;
        const k01 = clamp(Math.abs(swim.tSpeed) / TURTLE.max, 0, 1);
        swim.tSteer = damp(swim.tSteer, steer, 6, dt);
        driveTur(true);
        const om = (0.5 + Math.min(Math.abs(swim.tSpeed), 12) * 0.28) / (1.6 * ((swim.tInfo && swim.tInfo.scl) || 1));
        const ph0 = swim.tPhase;
        swim.tPhase += Math.PI * 2 * om * dt;
        const rp = swim.ride;
        rp.lean = clamp(swim.tYawRate * 0.3 * (1 + 0.6 * k01), -0.5, 0.5);
        rp.steer = swim.tSteer;
        rp.speed = k01;
        rp.phase = swim.tPhase;
        setRideRoot(rd, -(swim.tInfo.rollT || 0) * 0.5);
        if (ud.setRidePose) ud.setRidePose(rp);
        else ud.setPose(swim.seat);
        // son : nageoires (dans l'eau) + « wouhou » quand on file
        if (Math.floor(ph0 / Math.PI) !== Math.floor(swim.tPhase / Math.PI) && Math.abs(swim.tSpeed) > 1 && !tb.state.airborne) sfx('swimStroke', 0.35 + 0.55 * k01);
        swim.wooT -= dt;
        if (((v0 < 7.5 && swim.tSpeed >= 7.5) || (v0 < 35 && swim.tSpeed >= 35)) && swim.wooT <= 0) { sfx('turtleGo'); swim.wooT = 8; }
        swim.camP.copy(swim.tPos);
        swim.camYaw = swim.tYaw;
      } else if (swim.mode === 'dismount') {
        // saut sur le côté, retour à la nage ; la tortue repart seule
        const u = clamp(swim.t / TURTLE.dismountDur, 0, 1);
        const e = smoothstep(0, 1, u);
        const surf = waterH(swim.to.x, swim.to.z);
        sV1.lerpVectors(swim.from, swim.to, e);
        sV1.y = TT.lerp(swim.from.y, surf - 0.04, e) + 0.7 * 4 * u * (1 - u);
        setRiderRoot(rd, sV1, swim.fromYaw - 0.6 * e, TT.lerp(SWIM_P0, 0, e), null);
        pose.phase = 0;
        pose.stroke = 0;
        pose.dive = 1 - smoothstep(0.7, 1, u);
        ud.setSwimPose(pose);
        swim.camP.copy(sV1);
        swim.camP.y = Math.min(sV1.y, surf + 0.6);
        swim.camYaw = swim.fromYaw;
        if (u >= 1) {
          swim.mode = 'swim';
          swim.t = 0;
          swim.pos.set(swim.to.x, 0, swim.to.z);
          swim.y = surf - 0.04;
          swim.yaw = swim.fromYaw - 0.6;
          swim.speed = 1.5;
          swim.stroke = 0.6;
          swim.swimT = 0;
          swim.called = false;
          swimSplash(swim.to.x, swim.to.z, 0.35);
          sfx('dive', 0.6);
        }
      } else if (swim.mode === 'board') {
        const u = clamp(swim.t / SWIM.boardDur, 0, 1);
        const sk = player.model;
        const toYaw = Math.atan2(-(sk.position.x - swim.from.x), -(sk.position.z - swim.from.z));
        if (u < 0.3) {
          // se redresse et tend les bras vers le jet ski
          const e = smoothstep(0, 0.3, u);
          const yaw = swim.fromYaw + TT.wrapAngle(toYaw - swim.fromYaw) * e;
          sV1.copy(swim.from);
          sV1.y = waterH(sV1.x, sV1.z) - 0.04 - 0.25 * e;
          setRiderRoot(rd, sV1, yaw, SWIM_P0 * e, swim.tilt);
          pose.phase = swim.phase;
          pose.stroke = 0.3 * (1 - e);
          pose.dive = e;
          ud.setSwimPose(pose);
          swim.camP.copy(sV1);
          swim.camYaw = yaw;
        } else {
          // petit saut sur la selle
          const e = smoothstep(0.3, 1, u);
          seatWorld(sV2);
          const yw = swim.fromYaw + TT.wrapAngle(toYaw - swim.fromYaw);
          sQ1.setFromAxisAngle(UP, yw);
          sV1.copy(swim.from).lerp(sV2, e);
          const yFrom = swim.beach ? swim.from.y : waterH(swim.from.x, swim.from.z) - 0.3;
          const hop = swim.beach ? 1.05 : 0.75;
          sV1.y = TT.lerp(yFrom, sV2.y, e) + hop * 4 * e * (1 - e);
          rd.position.copy(sV1);
          rd.quaternion.copy(sQ1).slerp(sk.quaternion, e);
          const seat = swim.seat;
          seat.crouch = 1 - 0.6 * e;
          seat.cheer = bumpF(e, 0.9, 0.25);
          seat.lean = 0;
          seat.steer = 0;
          ud.setPose(seat);
          swim.camP.lerpVectors(sV1, sk.position, e);
          swim.camYaw = yw + TT.wrapAngle(skiYaw(player) - yw) * e;
          if (u >= 1) {
            finishBoard(false);
            return;
          }
        }
      } else if (swim.mode === 'foot') {
        const live = state === 'race';
        const inp = (live && TT.UI && TT.UI.input) || {};
        if (TT.OnFoot) {
          const st = TT.OnFoot.step(dt, live ? { up: !!inp.up, down: !!inp.down, steer: +inp.steer || 0, run: !!inp.run } : {});
          if (st && st.wantSwim) enterSwimFromFoot();
        }
        if (swim.mode === 'foot' && TT.OnFoot && TT.OnFoot.debug) {
          const d = TT.OnFoot.debug();
          swim.pos.set(d.x, d.y, d.z);
          swim.y = d.y;
          swim.yaw = d.yaw;
          swim.speed = TT.OnFoot.speed();
          swim.camP.set(d.x, d.y + 1.05, d.z);
          swim.camYaw = d.yaw;
        }
      }
      // cheveux physiques : ils continuent de vivre pendant la nage
      if (ud.updateHair && dt > 0) {
        rd.updateMatrixWorld(true);
        ud.updateHair(dt);
      }
      if (swim.mode === 'swim') {
        const sk = player.ski.position;
        const dx = sk.x - swim.pos.x, dz = sk.z - swim.pos.z;
        swim.dist = Math.sqrt(dx * dx + dz * dz);
        swim.near = swim.dist < SWIM.boardDist;
        // tortue géante à portée ? (bord de carapace à moins de TURTLE.mountR)
        swim.nearTur = -1;
        swim.turEdge = 99;
        const SL = TT.SeaLife;
        if (SL && SL.giantTurtleNear && SL.giantTurtleInfo) {
          const ti = SL.giantTurtleNear(swim.pos, TURTLE.mountR);
          if (ti >= 0) {
            const inf = SL.giantTurtleInfo(ti, swim.tInfo, swim.pos);
            if (inf) { swim.nearTur = ti; swim.turEdge = inf.edge; }
          }
        }
        // au bout de TURTLE.callAt s de nage, une tortue géante vient d'elle-même (aussi sur le toboggan)
        swim.swimT += dt;
        if (!swim.called && swim.swimT >= TURTLE.callAt && state === 'race' && SL && SL.callTurtle) {
          swim.called = true;
          swim.callIdx = SL.callTurtle();
        }
        // le plus proche des deux (jet ski : distance à sa coque ≈ centre − 1 m)
        if (swim.near && (swim.nearTur < 0 || swim.dist - 1 <= swim.turEdge)) swim.target = 'ski';
        else swim.target = swim.nearTur >= 0 ? 'turtle' : null;
      } else {
        swim.near = false;
        swim.nearTur = -1;
        swim.target = null;
      }
    }

    // ------------------------------------------------------------------ caméra sous l'eau (grosse réception)
    function triggerDip(impact, air) {
      if (dip.t >= 0 || tubeNow()) return; // dans un tube : pas de caméra sous l'eau
      dip.t = 0;
      dip.last = time;
      dip.count++;
      dip.depth = clamp(0.5 + Math.max(0, impact - 8) * 0.1 + (air - 1.2) * 0.5, 0.5, 1.5);
      dip.dur = clamp(0.55 + dip.depth * 0.18, 0.6, 0.85);
    }
    function dipEnvelope() {
      if (dip.t < 0) return 0;
      const u = dip.t / dip.dur;
      if (u >= 1) return 0;
      return u < 0.24 ? smoothstep(0, 0.24, u) : u < 0.42 ? 1 : 1 - smoothstep(0.42, 1, u);
    }
    function updateUnderwater() {
      const W = TT.Water;
      let uw = false;
      if (W && typeof W.isCameraUnderwater === 'function') {
        try { uw = !!W.isCameraUnderwater(); } catch (e) { uw = false; }
      } else uw = camera.position.y < waterH(camera.position.x, camera.position.z) - 0.05;
      if (tubeOn()) uw = updateTubeSound(uw);
      if (uw !== camUnder) {
        camUnder = uw;
        if (uw) sfx('underwater', 0.8);
        safe('Audio.setUnderwater', () => TT.Audio && TT.Audio.setUnderwater && TT.Audio.setUnderwater(uw ? 1 : 0));
      }
      // repli visuel si water.js ne sait pas (encore) rendre la vue sous-marine
      if (!(W && typeof W.isCameraUnderwater === 'function')) {
        if (uw && !uwOverlay) {
          uwOverlay = document.createElement('div');
          uwOverlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:15;background:radial-gradient(ellipse at 50% 0%,rgba(120,230,235,.35),rgba(10,90,130,.62));display:none';
          document.body.appendChild(uwOverlay);
        }
        if (uwOverlay) uwOverlay.style.display = uw ? 'block' : 'none';
      } else if (uwOverlay) uwOverlay.style.display = 'none';
    }

    // tube : ambiance sonore propre (TT.Audio.setTube) au lieu du son étouffé ; sons d'entrée et de sortie
    const tubeS = { k: 0, inside: false, n: 0, hidden: false };
    function updateTubeSound(uw) {
      const T = TT.Course.tubeInfo(), live = !!player && (state === 'countdown' || state === 'race');
      const k = live && T ? T.insideK(camera.position) : 0;
      const pk = live && T && tubeNow() ? 1 : 0; // le joueur lui-même
      if (Math.abs(k - tubeS.k) > 0.004 || (k === 0) !== (tubeS.k === 0)) {
        tubeS.k = k;
        safe('Audio.setTube', () => TT.Audio && TT.Audio.setTube && TT.Audio.setTube(k));
      }
      if (!tubeS.inside && pk && k > 0.02) {
        tubeS.inside = true;
        tubeS.n++;
        sfx('tubeIn');
        if (tubeS.n === 1 && state === 'race' && !deepTalk) toast('On plonge dans le tube !', 'info');
      } else if (tubeS.inside && !pk) {
        tubeS.inside = false;
        if (live) sfx('tubeOut');
      }
      // très profond : le ciel, les nuages et les oiseaux ne se voient plus (et rien ne flotte dans le noir)
      const hide = live && k > 0.5 && camera.position.y < -9;
      if (hide !== tubeS.hidden) {
        tubeS.hidden = hide;
        if (TT.Birds && TT.Birds.setVisible) TT.Birds.setVisible(!hide);
      }
      return uw && k < 0.02;
    }
    function resetTube() {
      if (!tubeS.n && !tubeS.k && !tubeS.hidden) return;
      if (tubeS.k) safe('Audio.setTube', () => TT.Audio && TT.Audio.setTube && TT.Audio.setTube(0));
      if (tubeS.hidden && TT.Birds && TT.Birds.setVisible) TT.Birds.setVisible(!slideOn());
      tubeS.k = 0; tubeS.n = 0; tubeS.inside = false; tubeS.hidden = false;
    }
    // créatures bavardes (deep_talk.js) : seulement pendant la course du niveau 10
    let deepTalk = false;
    const deepArg = { playerPos: null, insideK: 0, racing: false, camera };
    function updateDeepTalk(dt) {
      const D = TT.DeepTalk, L = tubeOn() ? TT.Course.deepLife : null;
      const on = !!(D && L && player && (state === 'countdown' || state === 'race'));
      if (on !== deepTalk) {
        deepTalk = on;
        safe('DeepTalk', () => (on ? D.start && D.start(L) : D && D.stop && D.stop()));
      }
      if (!on || !D.update) return;
      deepArg.playerPos = bodyPos() || player.ski.position;
      deepArg.insideK = tubeS.k;
      deepArg.racing = state === 'race';
      try { D.update(dt, deepArg); } catch (e) { logErr('DeepTalk.update', e); }
    }

    // ------------------------------------------------------------------ invites contextuelles + actions (UI)
    function updateContext() {
      const UI = TT.UI;
      if (!UI || !player) return;
      const a = aux[player.id];
      const racing = state === 'race' && !player.inVortex && player.finishTime == null && !paused;
      const after = state === 'race' && !player.inVortex && player.finishTime != null && !paused;
      const gm = racing && a.gateMiss >= 0;
      const off = racing && (isOffCourse(player) || a.stuck > 3);
      uiCtx.swimming = !!swim.mode && swim.mode !== 'foot';
      uiCtx.foot = swim.mode === 'foot';
      uiCtx.canDive = swim.mode === 'swim';
      const nearMount = swim.mode === 'foot' && TT.OnFoot && TT.OnFoot.nearSki(player.ski, FOOT_MOUNT_R);
      const skiTur = !swim.mode && swim.skiTur >= 0 && (racing || after); // jet ski lent près d'une tortue
      uiCtx.board = (swim.mode === 'swim' && !!swim.target) || swim.mode === 'turtle' || !!nearMount || skiTur;
      uiCtx.boardKind = swim.mode === 'turtle' ? 'off' : swim.target === 'turtle' || skiTur ? 'turtle' : 'ski';
      uiCtx.swim = (racing || after) && !swim.mode && canSwim();
      uiCtx.back = racing && (!swim.mode || (swim.mode === 'foot' && reFootOn())) && !freeOn() && (gm || off);
      let footPrompt = null;
      if (swim.mode === 'foot' && TT.OnFoot) {
        footPrompt = TT.OnFoot.prompt() || 'foot';
        if (footPrompt === 'foot' && nearMount) footPrompt = 'mount';
      }
      uiCtx.prompt = swim.mode === 'foot' ? footPrompt
        : swim.mode === 'swim'
        ? (swim.depth > 0.2 ? 'diveHint' : swim.target === 'ski' ? 'board' : swim.target === 'turtle' ? 'turtle' : after ? 'vortex' : 'swimHint')
        : swim.mode === 'turtle' ? (after ? 'turtleVortex' : 'turtleRide')
        : swim.mode ? null
        : skiTur ? 'turtle'
        : gm ? (player.item ? 'gateItem' : 'gate')
        : off && !freeOn() ? 'course'
        : after && !freeOn() ? 'vortex' : (freeOn() ? 'roam' : null);
      if (UI.setContext) UI.setContext(uiCtx);
    }
    function handleActions() {
      const UI = TT.UI;
      if (!UI || !UI.consumeAction) return;
      const back = UI.consumeAction('back'), sw = UI.consumeAction('swim'), bd = UI.consumeAction('board');
      if (state !== 'race' || !player || paused) return;
      if (swim.mode === 'foot') {
        if (bd && TT.OnFoot && !TT.OnFoot.tryEat() && TT.OnFoot.nearSki(player.ski, FOOT_MOUNT_R)) mountFromBeach();
      } else if (swim.mode === 'swim' && (bd || sw)) {
        if (swim.target === 'turtle') startMount();
        else startBoard();
      } else if (swim.mode === 'turtle' && (bd || sw)) startDismount();
      else if (bd && !swim.mode && swim.skiTur >= 0) startSkiMount();
      else if (sw && !swim.mode) { if (!dismountHere()) startSwim(); }
      if (back) doBack(false);
    }

    function syncModels(dt, alpha) {
      for (let i = 0; i < N; i++) {
        const r = racers[i], a = aux[i], m = r.model, st = r.ski.state;
        a.steerVis = damp(a.steerVis, r.ski.input.steer || 0, 8, dt);
        a.crouchT = damp(a.crouchT, 0, 5.5, dt); // décroissance ~0.4 s
        a.crouch = damp(a.crouch, a.crouchT, 22, dt);
        a.cheer = Math.max(0, a.cheer - dt);
        if (isMenu()) {
          if (a.cheer <= 0 && Math.random() < dt * 0.12) a.cheer = 1.2; // petits « youpi » sur l'écran titre
        }
        a.cheerVis = damp(a.cheerVis, a.cheer > 0 || r.inVortex ? 1 : 0, 10, dt);

        // pilote entré à la nage / en tortue : c'est lui qui tourbillonne, le jet ski reste où il est
        const vo = r.isPlayer && swim.mode === 'vortex' && swim.rider ? swim.rider : m;
        if (r.inVortex) {
          if (!vo.visible) continue;
          a.vortexT += dt;
          const dur = r.isPlayer ? 1.8 : 1.2;
          const k = clamp(a.vortexT / dur, 0, 1);
          const e = k * k * (3 - 2 * k);
          vortexCenter(tmpV);
          const dx = a.vEnterPos.x - tmpV.x, dz = a.vEnterPos.z - tmpV.z;
          const ang = 6 * e;
          const c = Math.cos(ang), s = Math.sin(ang), rad = 1 - e;
          vo.position.set(tmpV.x + (dx * c + dz * s) * rad, TT.lerp(a.vEnterPos.y, tmpV.y, e) - 0.8 * e, tmpV.z + (-dx * s + dz * c) * rad);
          tmpQ.setFromAxisAngle(UP, a.vortexT * a.vortexT * 9);
          vo.quaternion.copy(tmpQ).multiply(a.vEnterQuat);
          const sc = 1 - smoothstep(0.35, 1, k);
          vo.scale.setScalar(Math.max(sc, 0.001));
          if (k >= 1) vo.visible = false;
          if (vo !== m) continue;
        } else {
          m.position.lerpVectors(a.prevPos, r.ski.position, alpha);
          m.quaternion.copy(a.prevQuat).slerp(r.ski.quaternion, alpha);
        }
        if (r.isPlayer && offSki()) continue; // pilote détaché : posé et animé par updateSwim()
        const pose = a.pose;
        pose.lean = 0.5 * (st.lean || 0); // la coque gîte déjà (quaternion) : le pilote accentue
        pose.steer = a.steerVis;
        pose.crouch = a.crouch;
        pose.cheer = a.cheerVis;
        const sp = m.userData.setPose;
        if (sp) {
          try {
            m.userData.setPose(pose);
          } catch (e) {
            logErr('model.setPose', e);
          }
        }
        // cheveux physiques (models.js) : lit la matrixWorld de la tête, donc après la pose
        if (m.userData.updateHair && m.visible && dt > 0) {
          try {
            m.updateMatrixWorld(true);
            m.userData.updateHair(dt);
          } catch (e) {
            logErr('model.updateHair', e);
          }
        }
      }
    }

    // ------------------------------------------------------------------ caméra
    function waterH(x, z, yHint) {
      const W = TT.Water;
      if (!W || !W.heightAt) return 0;
      if (yHint === undefined && player && tubeOn()) yHint = bodyY(); // tube ou mer : selon l'endroit où est le joueur
      const h = W.heightAt(x, z, time, yHint);
      return isFinite(h) ? h : 0;
    }

    // ressort amorti critique exact (stable quel que soit dt) ; renvoie la position, vitesse dans springV
    let springV = 0;
    function spring(x, v, target, w, dt) {
      const y = x - target;
      const e = Math.exp(-w * dt);
      const t = (v + w * y) * dt;
      springV = (v - w * t) * e;
      return target + (y + t) * e;
    }

    function chaseCam(dt) {
      const m = player.model, ski = player.ski, st = ski.state;
      let p = m.position;
      tmpV.set(0, 0, -1).applyQuaternion(m.quaternion);
      let targetYaw = chase.yaw;
      if (tmpV.x * tmpV.x + tmpV.z * tmpV.z > 0.04) targetYaw = Math.atan2(-tmpV.x, -tmpV.z);
      // nage : la caméra suit le nageur (plus près, plus bas)
      swim.camBlend = chase.snap ? (offSki() ? 1 : 0) : damp(swim.camBlend, offSki() ? 1 : 0, 2.5, dt);
      const onTur = swim.mode === 'turtle' || swim.mode === 'mount';
      const tv = onTur ? Math.abs(swim.tSpeed) : 0; // tortue lancée : caméra plus reculée, plus haute, regard plus loin
      const onFoot = swim.mode === 'foot';
      const footRush = (onFoot && TT.OnFoot && TT.OnFoot.speed)
        ? clamp((TT.OnFoot.speed() - 4.5) / 9.4, 0, 1) : 0;
      // À pied : ancrage aux pieds, plus haut et plus loin (encore un peu en sprint). Ski / tortue inchangés.
      swim.camDist = damp(swim.camDist, onTur ? 6.4 + 0.11 * tv : (onFoot ? 6.4 + 1.6 * footRush : 4.4), 2, dt);
      swim.camH = damp(swim.camH, onTur ? 2.4 + 0.024 * tv : (onFoot ? 3.35 + 0.3 * footRush : 1.7), 2, dt);
      const sb = swim.camBlend;
      if (sb > 0.001) {
        camTgt.lerpVectors(m.position, swim.camP, sb);
        p = camTgt;
        targetYaw += TT.wrapAngle(swim.camYaw - targetYaw) * sb;
      }
      // vol (jet ski, ou tortue chevauchée) : la caméra part de l'eau et monte avec la hauteur de vol
      const air = (!!st.airborne && sb < 0.5) || (turtleOn() && !!tb.state.airborne);
      const speed = (st.speed || 0) * (1 - sb);
      const surf = waterH(p.x, p.z, slideOn() ? p.y : undefined);
      // tortue chevauchée : hauteur au-dessus de l'eau prise en continu (montée du tremplin, vol, retombée) → pas d'à-coup
      // au décollage ni à l'atterrissage ; la caméra monte presque autant qu'elle et recule un peu (monture au centre)
      const tRide = turtleOn();
      const flight = tRide ? clamp(p.y - surf, 0, 40) : air ? Math.max(0, p.y - surf) : 0;
      let baseY = air ? surf : TT.lerp(p.y, surf, sb);
      if (onFoot) baseY = p.y - 1.05;
      // plongée : la cible descend avec le corps. Un plancher (minY) ne peut pas tirer la caméra sous l'eau.
      const diveK = (swim.mode === 'swim' && (swim.depth || 0) > 0.2) ? Math.min(1, swim.depth * 1.4) : 0;
      if (diveK > 0) baseY = TT.lerp(surf, p.y + 0.15, diveK);
      if (chase.snap) {
        chase.yaw = targetYaw;
        chase.speed = speed;
      } else {
        const yawK = swim.mode === 'foot' ? 10 : 4;
        chase.yaw += TT.wrapAngle(targetYaw - chase.yaw) * (1 - Math.exp(-yawK * dt));
        chase.speed = damp(chase.speed, speed, 2, dt);
      }
      const dist = TT.lerp(7.5 + 0.12 * chase.speed, swim.camDist + (tRide ? 0.3 * flight : 0), sb);
      const tx = Math.sin(chase.yaw) * dist;
      const tz = Math.cos(chase.yaw) * dist;
      let ty = baseY + TT.lerp(2.6, swim.camH, sb) * (1 - 0.72 * diveK) + (tRide ? 0.85 : 0.3) * flight;
      let lookTarget = onFoot ? (p.y - 1.05 + 1.15) : (p.y + TT.lerp(1, 0.35, sb));
      // toboggan : la caméra suit la pente (au-dessus de l'eau sous elle, en amont) et regarde vers l'aval ;
      // roulis = relevé du virage ; jamais dans les parois
      const SL = slideOn() ? TT.Course.slideInfo() : null;
      let slideBank = 0, slideG = 0;
      // 1 = caméra jet ski (pente + relevé) ; sur la tortue du toboggan on garde le même cadrage dans le canal
      let slideCamK = 1 - sb;
      if (SL && SL.onSlide(player.progress.s || 0)) {
        const s0 = player.progress.s || 0;
        slideG = SL.gradeAt(s0 + 4);
        slideBank = Math.atan(-SL.tbAt(s0));
        if (tRide) slideCamK = 1;
        const hb = SL.yAt(s0 - dist * 0.9) - SL.yAt(s0); // dénivelé de l'eau derrière (en amont)
        ty = Math.max(ty + TT.lerp(1.1, 0, 1 - slideCamK), baseY + hb + TT.lerp(3.2, swim.camH, sb) + 0.3 * flight); // un peu plus haut : on voit par-dessus les parois
        lookTarget -= slideG * 6 * slideCamK;
      }
      // tube sous-marin : hauteurs de caméra et de regard suivies PAR RAPPORT à l'eau du parcours (W = 0 en mer) → la caméra
      // descend et remonte avec la pente, sans retard ni saut aux embouchures
      const TB = tubeOn() ? TT.Course.tubeInfo() : null;
      let tubeK = 0;
      if (TB) {
        const s0 = player.progress.s || 0, inside = tubeNow();
        tubeK = chase.snap ? (inside ? 1 : 0) : damp(chase.tubeK, inside ? 1 : 0, 3.5, dt);
        chase.tubeK = tubeK;
        // sens de la course ou à contresens : où la caméra et le regard se trouvent le long du tube
        const tan = player.progress.tangent, dir = -Math.sin(chase.yaw) * tan.x - Math.cos(chase.yaw) * tan.z;
        // juste après la sortie, la caméra est encore dans la pente : on continue jusqu'à ce qu'elle soit dehors
        const under = inside || (chase.under && !chase.snap && TB.yAt(s0 - dist * dir) > -3);
        const wBody = under ? TB.yAt(s0) : 0;
        const wCam = under ? TB.yAt(s0 - dist * dir) : 0, wLook = under ? TB.yAt(s0 + 8 * dir) : 0;
        chase.under = under && (inside || wCam < 0);
        chase.y += wCam - chase.wCam; // le ressort ne voit que l'écart à la pente
        chase.lookY += wBody - chase.wBody;
        chase.wCam = wCam; chase.wBody = wBody;
        ty += wCam - wBody + tubeK * 0.5 * (1 - sb);
        lookTarget += 0.55 * (wLook - wBody) + tubeK * 0.9 * (1 - sb); // un peu plus haut : on voit l'arrondi du verre et les poissons
      } else chase.tubeK = chase.wCam = chase.wBody = 0;
      if (chase.snap) {
        chase.relX = tx; chase.relZ = tz; chase.vX = chase.vZ = 0;
        chase.y = ty; chase.vY = 0;
        chase.lookY = lookTarget;
        chase.roll = 0.25 * (st.lean || 0);
        chase.snap = false;
      } else {
        // horizontal : ressort sur l'offset relatif (pas de retard dû à la vitesse) ; vertical : en monde (retard en saut)
        const hk = swim.mode === 'foot' ? 12 : 7;
        const yk = diveK > 0.35 ? 9 : (swim.mode === 'foot' ? 8 : (tRide ? 5 : 3.2));
        chase.relX = spring(chase.relX, chase.vX, tx, hk, dt); chase.vX = springV;
        chase.relZ = spring(chase.relZ, chase.vZ, tz, hk, dt); chase.vZ = springV;
        chase.y = spring(chase.y, chase.vY, ty, yk, dt); chase.vY = springV;
        chase.lookY = damp(chase.lookY, lookTarget, 12, dt);
        const lean = (tRide && tb) ? (tb.state.lean || 0) : (st.lean || 0);
        chase.roll = damp(chase.roll, (0.25 * (lean - slideBank) + 0.7 * slideBank) * slideCamK, 6, dt);
      }
      // grosse réception : la caméra plonge brièvement sous la surface puis remonte vite et en douceur
      if (dip.t >= 0) {
        dip.t += dt;
        if (dip.t >= dip.dur || state !== 'race' || swim.mode) dip.t = -1;
      }
      const env = dipEnvelope();
      const near = 1 - 0.32 * env;
      camPos.set(p.x + chase.relX * near, chase.y, p.z + chase.relZ * near);
      if (SL) keepCamInSlide(SL, camPos, p);
      let minY = waterH(camPos.x, camPos.z, SL ? p.y : undefined) + (sb > 0.5 ? 0.9 : 1.2);
      if (swim.mode === 'swim' && swim.depth > 0.2) minY = waterH(camPos.x, camPos.z, swim.y) - 0.15 - swim.depth * 2.2;
      else if (swim.mode === 'foot' || (swim.mode === 'swim' && reFootOn())) {
        const Wg = footWorld();
        if (Wg && Wg.heightAt) minY = Math.max(minY, Wg.heightAt(camPos.x, camPos.z) + 0.85);
      }
      if (camPos.y < minY) {
        camPos.y = minY;
        chase.y = minY;
        if (chase.vY < 0) chase.vY = 0;
      }
      if (TB) keepCamInTube(TB, camPos, p); // en dernier : le verre a priorité
      let lookY = chase.lookY;
      if (env > 0) {
        camPos.y = TT.lerp(camPos.y, waterH(camPos.x, camPos.z) - dip.depth, env);
        lookY = TT.lerp(lookY, p.y + 0.15, 0.6 * env);
      }
      if (TB) chase.y = TT.lerp(chase.y, camPos.y, 0.5);
      const ahead = onFoot ? (5.4 + 1.0 * footRush) : TT.lerp(4, 2.2 + 0.12 * tv, sb);
      camLook.set(p.x - Math.sin(chase.yaw) * ahead, lookY, p.z - Math.cos(chase.yaw) * ahead);
      camRoll = chase.roll;
      fovTarget = baseFov + 3 * clamp(speed / 22, 0, 1.4) + 7 * sb * clamp(tv / TURTLE.max, 0, 1) + (activeSki().boost > 0 ? 8 : 0) + (SL ? 3 * clamp((speed - 22) / 14, 0, 1) : 0) + 11 * tubeK * (1 - 0.5 * sb) + (swim.mode === 'foot' ? 6 * footRush : 0);
    }
    // tube : la caméra reste à plus de CAM_GLASS m du verre (jamais dehors, jamais à travers), et au-dessus de l'eau du tube.
    // Juste avant l'entrée / après la sortie, elle passe sous l'arche sans toucher.
    const CAM_GLASS = 1.5;
    const camTL = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
    function keepCamInTube(T, cp, p) {
      if (!tubeNow()) { // pilote en surface : seulement si la caméra est encore dans l'embouchure
        if (!T.locate(cp.x, Math.max(cp.y, -2), cp.z, camTL)) return;
      } else {
        T.locate(cp.x, p.y + 3, cp.z, camTL); // remplit s, lat, axisY même hors du verre
        if (T.inTube(camTL.s) < 0) return;
      }
      const m = T.R - CAM_GLASS;
      let lat = camTL.lat, dy = cp.y - camTL.axisY;
      const r = Math.sqrt(lat * lat + dy * dy);
      if (r > m) {
        const k = m / r, l2 = lat * k, y2 = dy * k;
        cp.x += -camTL.tz * (l2 - lat);
        cp.z += camTL.tx * (l2 - lat);
        cp.y = camTL.axisY + y2;
      }
    }
    // toboggan : la caméra reste entre les parois (latéral) du canal où se trouve le pilote
    const camLoc = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };
    function keepCamInSlide(SL, cp, p) {
      if (!SL.locate(cp.x, cp.z, p.y, camLoc) || camLoc.s >= SL.sExit - 2) return;
      const lim = camLoc.hw + 0.5;
      const al = Math.abs(camLoc.lat);
      if (al <= lim) return;
      const sg = camLoc.lat > 0 ? 1 : -1, d = al - lim;
      cp.x -= -camLoc.tz * sg * d;
      cp.z -= camLoc.tx * sg * d;
    }

    function orbitCam(center, radius, height, speed) {
      const a = time * speed;
      camPos.set(center.x + Math.sin(a) * radius, center.y + height, center.z + Math.cos(a) * radius);
      const minY = waterH(camPos.x, camPos.z) + 1.2;
      if (camPos.y < minY) camPos.y = minY;
      camLook.set(center.x, center.y + 1, center.z);
      camRoll = 0;
      fovTarget = baseFov;
    }

    function updateCamera(dt) {
      shake = damp(shake, 0, 5, dt);
      let useShake = false;
      if (isMenu()) {
        tmpT.copy(gridCenter).addScaledVector(gridFwd, 6);
        orbitCam(tmpT, 32 + 10 * Math.sin(time * 0.05), 7 + 3 * Math.sin(time * 0.13), 0.09);
      } else if (state === 'countdown' || state === 'race') {
        chaseCam(dt);
        useShake = true;
        if (introT < 3) {
          const e = smoothstep(0.3, 2.9, introT);
          camPos.lerpVectors(widePos, camPos, e);
          camLook.lerpVectors(wideLook, camLook, e);
          camRoll *= e;
        }
      } else if (state === 'vortex') {
        const e = smoothstep(0, VORTEX_DUR, vT);
        const r = vR0 * (1 - 0.85 * e);
        const ang = vA0 + 3.2 * e * e;
        camPos.set(vCenter.x + Math.sin(ang) * r, vCenter.y + TT.lerp(vH0, 2, e), vCenter.z + Math.cos(ang) * r);
        camLook.lerpVectors(swim.mode === 'vortex' && swim.rider ? swim.rider.position : player.model.position, vCenter, e);
        camRoll = 0.5 * e * e;
        fovTarget = vFov0 + 38 * e;
      } else if (state === 'results') {
        vortexCenter(tmpT);
        orbitCam(tmpT, 26, 9, 0.07);
      }

      if (camOverride && camOverride.pos) { // tests : caméra imposée (TT._dbg.camOverride = { pos, look })
        camPos.copy(camOverride.pos);
        camLook.copy(camOverride.look || camOverride.pos);
        camRoll = 0;
        useShake = false;
      }
      camera.position.copy(camPos);
      if (useShake && shake > 0.002) {
        camera.position.x += shake * (Math.sin(time * 37.1) * 0.6 + Math.sin(time * 61.7 + 1.3) * 0.4);
        camera.position.y += shake * (Math.sin(time * 43.3 + 0.7) * 0.6 + Math.sin(time * 71.9 + 2.1) * 0.4);
        camera.position.z += shake * 0.5 * Math.sin(time * 53.9 + 0.4);
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(camLook);
      if (camRoll) camera.rotateZ(camRoll);

      curFov = state === 'vortex' ? fovTarget : damp(curFov, fovTarget, swim.mode === 'foot' ? 8 : 3, dt);
      if (Math.abs(camera.fov - curFov) > 0.01) {
        camera.fov = curFov;
        camera.updateProjectionMatrix();
      }
    }

    // ------------------------------------------------------------------ audio / HUD par frame
    function updateAudio() {
      const A = TT.Audio;
      if (!audioReady || !A) return;
      const racing = player && (state === 'countdown' || state === 'race');
      if (racing) {
        const ski = player.ski, st = ski.state;
        engineP.rpm = st.rpm || 0;
        engineP.throttle = ski.input.throttle || 0;
        engineP.airborne = !!st.airborne;
        engineP.submerged = st.submerged || 0;
        engineP.speed = st.speed || 0;
        engineP.boost = ski.boost > 0 ? 1 : 0;
        if (A.setEngine) A.setEngine(engineP);
        waterP.speed = offSki() ? bodySpeed() : engineP.speed;
        waterP.airborne = turtleOn() ? !!tb.state.airborne : engineP.airborne;
        if (A.setWater) A.setWater(waterP);
        if (A.setOpponents) {
          const pp = player.model.position;
          for (let i = 0; i < N; i++) {
            const r = racers[i], a = aux[i];
            a.picked = r.isPlayer || r.inVortex || !r.model.visible;
            a.dist = a.picked ? Infinity : pp.distanceTo(r.model.position);
          }
          oppArr.length = 0;
          for (let k = 0; k < 3; k++) {
            let best = -1, bd = Infinity;
            for (let i = 0; i < N; i++) if (!aux[i].picked && aux[i].dist < bd) { bd = aux[i].dist; best = i; }
            if (best < 0) break;
            aux[best].picked = true;
            oppPool[k].distance = bd;
            oppPool[k].rpm = racers[best].ski.state.rpm || 0;
            oppArr.push(oppPool[k]);
          }
          A.setOpponents(oppArr);
        }
      } else {
        if (A.setEngine) A.setEngine(IDLE_ENGINE);
        if (A.setWater) A.setWater(CALM_WATER);
        if (A.setOpponents) A.setOpponents(EMPTY);
      }
      // grondement des chutes : monte à l'approche (amont comme aval), max au pied de la chute
      if (A.setFalls) {
        let k = 0;
        const SLf = slideOn() ? TT.Course.slideInfo() : null;
        const F = SLf ? SLf.cascades : TT.Water && TT.Water.falls;
        if (F && F.length && inPlay()) {
          const c = camera.position;
          for (let i = 0; i < F.length; i++) {
            const f = F[i];
            if (SLf && Math.abs(c.y - f.yBottom) > 160) continue; // autre étage de l'hélice
            const cx = f.x - f.dirX * (f.bow || 0) * 0.5, cz = f.z - f.dirZ * (f.bow || 0) * 0.5;
            const along = (c.x - cx) * f.dirX + (c.z - cz) * f.dirZ; // > 0 : en aval
            const dx = c.x - cx, dz = c.z - cz;
            const d = Math.sqrt(dx * dx + dz * dz) * (along > 0 ? 0.8 : 1);
            const kk = clamp(1 - d / 420, 0, 1);
            k = Math.max(k, kk * kk * (0.6 + 0.4 * kk));
          }
        }
        fallsK = damp(fallsK, k, 3, 1 / 60);
        A.setFalls(fallsK < 0.005 ? 0 : fallsK);
      }
    }
    let fallsK = 0;

    function updateHUD(dt) {
      const UI = TT.UI;
      if (!UI || !player) return;
      const ski = player.ski;
      const C = TT.Course;
      const finishS = C && C.finishS > 0 ? C.finishS : C && C.length > 0 ? C.length : 1;
      hud.time = player.finishTime != null ? player.finishTime : raceTime;
      hud.record = record;
      hud.speedKmh = (offSki() ? bodySpeed() : slideOn() ? ski.velocity.length() : ski.state.speed || 0) * 3.6;
      hud.boost = clamp((activeSki().boost || 0) / BOOST_DUR, 0, 1);
      hud.progress01 = clamp((player.progress.s || 0) / finishS, 0, 1);
      hud.item = player.item || null;
      const gates = C && C.gates;
      hudGates.total = gates ? gates.length : 0;
      hudGates.passed = clamp(player.nextGate | 0, 0, hudGates.total);
      hud.gateArrow = gateArrow();
      hud.arrowLabel = player.finishTime != null ? 'Le vortex' : 'Porte ratée';
      hud.skiArrow = skiArrow();
      hud.skiDist = skiDist;
      hud.air = swim.mode === 'swim' ? swim.air : null;
      if (skiColorOf !== player.character) {
        skiColorOf = player.character;
        const c = player.character && isFinite(player.character.color) ? player.character.color : 0xff7e68;
        hud.skiColor = '#' + c.toString(16).padStart(6, '0');
      }
      if (UI.updateHUD) UI.updateHUD(hud);
      mmAcc += dt;
      if (mmAcc >= 1 / 15 && UI.updateMinimap) {
        mmAcc = 0;
        withTurtle(() => UI.updateMinimap(racers));
      }
    }

    // le corps de la tortue tient lieu de ski du joueur pendant fn (objets : champignon, missiles qui la visent)
    function withTurtle(fn) {
      const parked = turtleOn() ? player.ski : null;
      if (parked) player.ski = tb;
      try {
        fn();
      } finally {
        if (parked) player.ski = parked;
      }
    }

    // ------------------------------------------------------------------ frame
    function update(dt) {
      time += dt;
      if (state === 'race' || state === 'vortex') raceTime += dt;
      if (state === 'countdown') {
        cdT += dt;
        if (cdT > 8 && pendingGo) pendingGo(); // filet si l'UI n'appelle jamais onGo
      }
      if (state === 'countdown' || state === 'race') introT += dt;
      const C = TT.Course;

      // spectacle (ondes d'impact) puis eau, avant la physique
      if (TT.Spectacle && TT.Spectacle.update) {
        try {
          TT.Spectacle.update(dt, time, state, raceTime);
        } catch (e) {
          logErr('Spectacle.update', e);
        }
      }
      // eau avant la physique : la houle simulée = la houle affichée sur cette frame
      if (TT.Water && TT.Water.update) {
        try {
          TT.Water.update(time, camera);
        } catch (e) {
          logErr('Water.update', e);
        }
      }

      // bord du monde (courant de retour) : direction calculée une fois par frame, appliquée à chaque pas physique
      if (player) updateEdge(bodyPos() || player.ski.position, dt);
      handleActions();

      acc += dt;
      let steps = 0;
      while (acc >= FIXED && steps < 8) {
        physicsStep();
        acc -= FIXED;
        steps++;
      }
      if (acc >= FIXED) acc = 0;
      const alpha = clamp(acc / FIXED, 0, 1);
      lastAlpha = alpha;

      if (state === 'race' && player && TT.AI && TT.AI.rubberBand) {
        try {
          TT.AI.rubberBand(racers, player);
        } catch (e) {
          logErr('AI.rubberBand', e);
        }
      }
      try {
        updateProgress();
      } catch (e) {
        logErr('Course.progress', e);
      }
      if (C && C.update) {
        // sur la tortue : course.js voit son corps physique comme le ski du joueur (portes, arrivée, vortex, boost pads,
        // bouées, requins, bateaux, piliers, objets, bonus) ; à la nage : la position du nageur, objet factice pendant
        // l'appel → pas de ramassage d'objets en nage
        const tOn = turtleOn();
        const parked = tOn ? player.ski : null;
        const bp = player && !player.inVortex && !tOn ? bodyPos() : null;
        let itemSaved = null;
        if (tOn) player.ski = tb;
        else if (bp) {
          swapSki.copy(player.ski.position);
          player.ski.position.set(bp.x, Math.max(bp.y, waterH(bp.x, bp.z, bp.y) - 0.3), bp.z);
          itemSaved = player.item;
          if (player.item == null) player.item = 'swim';
        }
        try {
          C.update(dt, time, isMenu() ? EMPTY : racers, camera);
        } catch (e) {
          logErr('Course.update', e);
        }
        if (parked) player.ski = parked;
        else if (bp) {
          player.ski.position.copy(swapSki);
          player.item = itemSaved;
        }
      }
      // objets : appui ESPACE / bouton OBJET (front montant), toujours consommé pour ne pas garder un appui périmé
      let useItem = false;
      if (TT.UI) {
        try {
          if (TT.UI.consumeUseItem) useItem = !!TT.UI.consumeUseItem();
          else if (TT.UI.input && TT.UI.input.useItem) {
            useItem = true;
            TT.UI.input.useItem = false;
          }
        } catch (e) {
          logErr('UI.consumeUseItem', e);
        }
      }
      if (useItem && state === 'race' && player && swim.mode === 'foot' && TT.OnFoot) TT.OnFoot.requestJump();
      else if (useItem && state === 'race' && player && !player.inVortex && (!swim.mode || turtleOn())) {
        if (player.item && !(AUTOPILOT && player.ai) && TT.Items && TT.Items.use) {
          withTurtle(() => {
            try {
              TT.Items.use(player, racers);
            } catch (e) {
              logErr('Items.use', e);
            }
          });
        } else if (!player.item && !swim.mode) {
          doBack(true); // porte ratée et pas d'objet : ESPACE ramène juste avant la porte
        }
      }
      if (inPlay() && TT.Items && TT.Items.update) {
        withTurtle(() => {
          try {
            TT.Items.update(dt, racers);
          } catch (e) {
            logErr('Items.update', e);
          }
        });
      }
      if (inPlay()) {
        for (let i = 0; i < N; i++) updatePenalty(racers[i]);
        checkRespawnAndFallbacks(dt);
      }
      if (player && (state === 'countdown' || state === 'race' || state === 'vortex')) updateRanking(dt);

      syncModels(dt, alpha);
      try {
        updateSwim(dt);
        if (player) updateSkiTurtle(dt);
      } catch (e) {
        logErr('swim', e);
        forceBoard();
      }
      if (player) {
        if (player.ski.state.airborne) airAcc += dt;
        else if (airAcc > 0 && !player.ski.state.airborne) airAcc = 0;
      }

      if (state === 'vortex') {
        vT += dt;
        setFade(smoothstep(0.9, VORTEX_DUR, vT));
      }
      updateCamera(dt);
      if (player && (state === 'countdown' || state === 'race')) {
        if (freeOn() && TT.OnFoot && TT.OnFoot.ambient) {
          const bp = bodyPos() || player.ski.position;
          const mode = swim.mode === 'foot' ? 'foot' : swim.mode === 'swim' ? (swim.depth > 0.25 ? 'dive' : 'swim') : (swim.mode || 'ski');
          const sp = swim.mode ? bodySpeed() : (player.ski.state && player.ski.state.speed) || 0;
          try { TT.OnFoot.ambient(dt, time, bp.x, bp.y, bp.z, mode, sp); } catch (e) { logErr('OnFoot.ambient', e); }
        }
        if (TT.Talk && TT.Talk.update) {
          try { TT.Talk.update(camera); } catch (e) { logErr('Talk.update', e); }
        }
      }
      // décor du toboggan (espace) : après la caméra, avant le rendu
      if (C) C.focusPos = player ? bodyPos() || player.ski.position : null;
      if (C && C.postCamera) {
        try {
          C.postCamera(dt, time, camera, racers);
        } catch (e) {
          logErr('Course.postCamera', e);
        }
      }
      updateUnderwater();
      updateDeepTalk(dt);
      if (state === 'vortex' && vT >= VORTEX_DUR) enterResults();
      if (state === 'results') {
        fadeT += dt;
        setFade(1 - smoothstep(0.15, 0.9, fadeT));
      }

      if (sky && sky.update && !slideOn()) {
        try {
          sky.update(time, camera);
        } catch (e) {
          logErr('sky.update', e);
        }
      }
      // toboggan : pas de faune marine dans l'espace. La tortue appelée, elle, reste visible et simulée sur tout le canal.
      const SLsea = slideOn() ? TT.Course.slideInfo() : null;
      const onCanal = !!(SLsea && player && (player.progress.s || 0) < SLsea.sExit - 6);
      const seaOn = !slideOn() || onCanal || camera.position.y < 150;
      if (TT.SeaLife && TT.SeaLife.root && TT.SeaLife.root.visible !== seaOn) TT.SeaLife.root.visible = seaOn;
      if (TT.SeaLife && TT.SeaLife.update && seaOn) {
        try {
          syncSeaLifePlayer();
          TT.SeaLife.update(dt, time, camera, racers);
        } catch (e) {
          logErr('SeaLife.update', e);
        }
      }
      if (TT.Birds && TT.Birds.update) {
        try {
          TT.Birds.update(dt, time, camera, racers);
        } catch (e) {
          logErr('Birds.update', e);
        }
      }
      if (TT.FX && TT.FX.update) {
        try {
          TT.FX.update(dt, camera);
        } catch (e) {
          logErr('FX.update', e);
        }
      }
      setSpeedLines(!!(state === 'race' && player && activeSki().boost > 0));
      try {
        updateAudio();
      } catch (e) {
        logErr('audio', e);
      }
      if (state === 'countdown' || state === 'race' || state === 'vortex') {
        try {
          updateHUD(dt);
        } catch (e) {
          logErr('HUD', e);
        }
      }
      try {
        updateContext();
      } catch (e) {
        logErr('UI.context', e);
      }
      safe('skiMark', updateSkiMark);
    }

    let lastNow = -1;
    let firstFrame = true;
    let frameCount = 0;
    function frame(now) {
      requestAnimationFrame(frame);
      if (document.hidden) {
        lastNow = -1;
        return;
      }
      if (lastNow < 0) lastNow = now;
      let dt = (now - lastNow) / 1000;
      lastNow = now;
      if (!(dt > 0)) dt = 0;
      else if (dt > 0.05) dt = 0.05;
      if (!paused) {
        try {
          update(dt);
        } catch (e) {
          logErr('frame', e);
        }
      }
      try {
        const tr0 = TRACE && frameCount < 5 ? performance.now() : 0;
        renderer.render(scene, camera);
        if (tr0) console.log('[TR] render#' + frameCount + ' ' + Math.round(performance.now() - tr0) + 'ms programs=' + renderer.info.programs.length + ' calls=' + renderer.info.render.calls);
        frameCount++;
      } catch (e) {
        logErr('render', e);
      }
      if (firstFrame) {
        firstFrame = false;
        hideLoading();
      }
    }

    // pause automatique : chrono + physique gelés (la frame sort tôt), son coupé
    document.addEventListener('visibilitychange', () => {
      lastNow = -1;
      // onglet masqué en pleine course : pause auto (l'overlay reste au retour)
      if (document.hidden && !paused && (state === 'countdown' || state === 'race') && TT.UI && TT.UI.setPaused) {
        safe('UI.setPaused', () => TT.UI.setPaused(true));
        setPausedState(true);
      }
      if (audioReady && TT.Audio && TT.Audio.setMuted) safe('Audio.setMuted', () => TT.Audio.setMuted(document.hidden || userMuted || (paused && !TT.Audio.setVolume)));
    });

    TT._dbg = {
      racers, renderer, scene, camera, aux, getState: () => state, get player() { return player; }, get raceTime() { return raceTime; },
      get level() { return levelIndex; }, levels, get unlocked() { return unlocked; }, startRace, applyLevel, pause: setPausedState, get paused() { return paused; },
      swim, startSwim, startBoard, forceBoard, startMount, startSkiMount, startDismount, enterFoot, TURTLE, TURTLE_PHYS, get turtleBody() { return tb; },
      foot: () => (TT.OnFoot && TT.OnFoot.debug ? TT.OnFoot.debug() : null),
      get berth() { return beachPark; },
      world: () => (TT.Course && TT.Course.world ? TT.Course.world() : null),
      footWorld, footOn,
      get turtleControl() { return tCtl; }, set turtleControl(v) { tCtl = v || null; }, SWIM, doBack, triggerDip, dip, edge, uiCtx, get worldLimit() { return worldLimit; }, get camUnder() { return camUnder; },
      get camOverride() { return camOverride; }, set camOverride(v) { camOverride = v || null; },
    };
    if (TRACE) {
      scene.children.forEach((c, i) => { let n = 0; c.traverse(() => n++); console.log('[TR] child ' + i + ' ' + c.type + ' ' + (c.name || '') + ' nodes=' + n + ' mat=' + (c.material ? c.material.type : '')); });
      const hm = /hide=([\d,]+)/.exec(location.search);
      if (hm) hm[1].split(',').forEach((i) => { const c = scene.children[+i]; if (c) c.visible = false; });
      const cg = scene.getObjectByName('TT.Course');
      if (cg) cg.children.forEach((c, i) => { let n = 0; c.traverse(() => n++); console.log('[TR] course ' + i + ' ' + c.type + ' ' + (c.name || '') + ' nodes=' + n); });
      const hc = /hidec=([\d,]+)/.exec(location.search);
      if (hc && cg) hc[1].split(',').forEach((i) => { const c = cg.children[+i]; if (c) c.visible = false; });
    }
    applyLevel(0);
    goTitle();
    updateCamera(0);
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ boot (hot-reload Artifact)
  const hot = window.claude && window.claude.hot;
  if (hot && typeof hot.ready === 'function') hot.ready(start);
  else start((hot && hot.data) || {});
})();
