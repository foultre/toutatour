// TOUTATOUR — physique du jet ski : corps rigide 6 DDL.
// Flottabilité multi-points (coque en V), amortissement relatif à la surface, hydrodynamique dans le repère
// coque (traînée anisotrope, déjaugeage, bosse de traînée de vague), propulsion par jet vectoriel avec
// entrée d'eau, vol balistique avec auto-redressement doux, atterrissage avec enfoncement réel.
// Repère local : avant = −Z, droite = +X, haut = +Y. Intégration semi-implicite (Euler symplectique).
(function () {
  const TT = (window.TT = window.TT || {});
  const V3 = THREE.Vector3;

  const RHO = 1025; // eau de mer (kg/m³)
  const RHO_AIR = 1.2;
  const gravity = () => (TT.CONFIG && TT.CONFIG.gravity) || 9.81;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);

  // ---------------------------------------------------------------------------------------------
  // Paramètres (tous surchargeables via new JetSki({ params: {...} })).
  const DEFAULTS = {
    mass: 320,
    length: 3.1, beam: 1.2, height: 1.1, // boîte d'inertie (coque + pilote)
    cg: [0, -0.05, 0.25], // centre de gravité (local, par rapport au point de référence) : bas et en arrière
    deckOffset: -0.08, // décalage du haut des colonnes de flottaison (pont) → réserve de flottabilité

    // flottabilité / amortissement par point (par m² de surface de flottaison mouillée)
    buoyNormalBlend: 0.2, // la poussée suit un peu la normale de l'eau (glisse dans le creux des vagues)
    wetDepth: 0.12, // profondeur pour qu'un point soit « totalement mouillé » (amortissement)
    dampLin: 1800, dampQuad: 60, dampHoriz: 15,
    dampDown: 0.6, // facteur quand la coque se décolle de la surface (vr > 0) : l'eau « aspire » peu
    dampUp: 1, // facteur quand l'eau « pousse » la coque vers le haut (vr < 0) : < 1 = la coque fend les vagues
    maxSlope: 1.5,
    slopeFollow: 1, // part de la pente prise en compte dans la vitesse de surface vue par la coque

    // hydrodynamique (repère coque), multipliée par la surface mouillée relative (1 au repos)
    fwdLin: 32, fwdQuad: 3.9,
    humpDrag: 850, humpSpeed: 6.5, humpWidth: 2.3, humpPitch: 380,
    latLin: 1600, latQuad: 3500, drift: 0.32, // grip latéral (carve) ; drift = perte de grip à haute vitesse
    lift: 10, liftMax: 0.9, liftHeaveDamp: 130, liftZ: -0.3, liftY: -0.25, // portance de déjaugeage ∝ u², saturée (×m·g)
    clrArm: 0.25, // centre de résistance latérale : en arrière du CG (stabilité de route) — bras fixe, réponse prévisible
    yawDamp: 620, yawDampU: 0, bankYaw: 50, rollDamp: 6,
    hullDragY: -0.15,
    airCdA: 0.75,

    // propulsion
    thrust: 3600, vJet: 44, // poussée statique, vitesse de jet (poussée ∝ 1 − u/vJet)
    thrustBoost: 6000, vJetBoost: 58,
    stunFactor: 0.3,
    intakeDrain: 2.5, // vidange de la pompe hors de l'eau (1/s)
    nozzleAngle: 0.36,
    nozzle: [0, -0.12, 1.5],
    intake: [0, -0.27, 0.52],
    steerAssist: 300, // aide de lacet (N·m) surtout à faible gaz
    // pivot à basse vitesse (poussée vectorielle : le jet orienté fait tourner l'arrière) : consigne de lacet
    // −steer·(pivotThr·gaz + pivotIdle) appliquée sous pivotV0..pivotV1 m/s, la poussée avant est réduite
    // pendant le pivot (le jet part sur le côté) → demi-tour en ~2–3 longueurs au démarrage
    pivotThr: 2.2, pivotIdle: 0.75, pivotGain: 7, pivotV0: 5, pivotV1: 14, pivotIdleV: 6, pivotFwdCut: 0.45,
    vTop: 22,

    // assiette sur l'eau : le pilote déplace son poids pour suivre la pente de la vague (anti-wheelie)
    trimTarget: 0.05, trimKp: 6, trimKd: 3,

    // gîte dans les virages
    leanMax: 0.4, leanGain: 5200,

    // vol
    airAngDrag: 0.5, airKp: 10, airKd: 6, airPitchTraj: 0.5, airPitchBias: 0.12,
    airYawRate: 0.35, airYawGain: 2.5,

    // atterrissage (après un vol > 0.3 s)
    landSoft: 0.4, landSoftDamp: 0.15, // fenêtre (s) où la coque perce l'eau (amortissements réduits) → enfoncement
    landRebound: 1.2, landReboundDamp: 1.6, // puis (s) remontée fortement amortie (pas de re-décollage)
    landLoss: 0.018, // perte de vitesse horizontale par m/s d'impact (×(0.35 + 0.65·à-plat))

    // boost : impulsion avant à chaque déclenchement (front montant de ski.boost ou boostKick) puis poussée
    // renforcée qui décroît (kickThrust × exp(−t/kickTau))
    boostKickDv: 7, boostCap: 32, kickThrust: 0.8, kickVJet: 0.12, kickTau: 0.9,

    // tremplins solides (TT.Physics.setRamps) : contact coque ↔ plan incliné
    rampAlign: 14, rampLatGrip: 3, rampMu: 0.06, rampKeep: 0.995, rampYaw: 0.6,

    // toboggan (surface fournie par TT.Water.setSurfaceProvider, out.slide = 1) : poussée selon la normale (la gravité
    // accélère dans les pentes), gîte / redressement relatifs à la surface relevée, plafond de vitesse doux (× speedScale)
    slideCap: 36, slideCapBoost: 40, slideGlide: 0.4, slideCapK1: 2.5, slideCapK2: 0.6, slideLandLoss: 0.5,
    // tube sous-marin (niveau 10, TT.Physics.setTube) : en montée, part du poids compensée le long de la pente (1 = le jet
    // ski y va comme à plat) ; hauteur gardée sous le verre (pilote compris)
    tubeLift: 1, tubeHead: 2.1,

    // sécurité
    rightAngle: 0.87, rightGain: 3200, rightDamp: 6,
    maxAngVel: 5, maxYawRate: 2.6, maxSpeed: 60,

    // gabarit (autres corps flottants pilotés, ex. tortue géante) : échelle de la coque [x, y, z], rayons de collision
    // (0 = valeurs du jet ski), multiplicateurs des impulsions de boost passées par course.js (dv, plafond)
    hullScale: null, collR: 0, islR: 0, rampSideR: 0, boostDvK: 1, boostCapK: 1,
    // propulsion imposée (opts.drive) : gain du suivi de la consigne de lacet dans l'eau (1/s)
    driveYawGain: 10,
    airSteps: 2, // pas sans aucun contact avant de compter un décollage (événement 'launch')
  };

  // Coque en V : 5 couples × (quille + 2 bouchains) = 15 colonnes de flottaison.
  // [z, demi-largeur, yQuille, yBouchain, yPont]
  const STATIONS = [
    [-1.3, 0.3, -0.06, 0.06, 0.48],
    [-0.65, 0.5, -0.22, -0.02, 0.43],
    [0.0, 0.6, -0.29, -0.06, 0.4],
    [0.65, 0.6, -0.3, -0.07, 0.4],
    [1.3, 0.56, -0.28, -0.07, 0.38],
  ];

  // ---------------------------------------------------------------------------------------------
  // Temporaires partagés (zéro allocation par pas).
  const _ws = { height: 0, normal: new V3(0, 1, 0), velocity: new V3() };
  const _cg = new V3(), _r = new V3(), _p = new V3(), _f = new V3(), _t = new V3();
  const _F = new V3(), _T = new V3();
  const _fwd = new V3(), _up = new V3(), _right = new V3();
  const _wv = new V3(), _vl = new V3(), _wl = new V3(), _a = new V3(), _tmp = new V3(), _tmp2 = new V3();
  const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();
  const _Y = new V3(0, 1, 0);

  function sampleWater(x, z, y) {
    const W = TT.Water;
    if (W && W.sample) {
      const s = W.sample(x, z, _ws, undefined, y);
      if (s && s !== _ws) {
        _ws.height = s.height;
        if (s.normal) _ws.normal.copy(s.normal);
        if (s.velocity) _ws.velocity.copy(s.velocity);
      }
      if (!(_ws.height === _ws.height)) _ws.height = 0; // NaN garde-fou
      if (!(_ws.normal.y > 0.05)) _ws.normal.set(0, 1, 0);
    } else {
      _ws.height = 0;
      _ws.normal.set(0, 1, 0);
      _ws.velocity.set(0, 0, 0);
    }
    return _ws;
  }

  // r × f ajouté à T
  function addTorque(T, r, f) {
    T.x += r.y * f.z - r.z * f.y;
    T.y += r.z * f.x - r.x * f.z;
    T.z += r.x * f.y - r.y * f.x;
  }

  // ---------------------------------------------------------------------------------------------
  class JetSki {
    constructor(opts = {}) {
      const P = (this.params = Object.assign({}, DEFAULTS, opts.params || {}));
      if (opts.mass) P.mass = opts.mass;
      const m = P.mass;
      this.mass = m;
      // tenseur d'inertie d'une boîte (diagonal dans le repère coque) : X = tangage, Y = lacet, Z = roulis
      const L = P.length, Wd = P.beam, H = P.height;
      this.inertia = new V3((m / 12) * (H * H + L * L), (m / 12) * (Wd * Wd + L * L), (m / 12) * (Wd * Wd + H * H));
      this.cgLocal = new V3(P.cg[0], P.cg[1], P.cg[2]);
      this.nozzleRel = new V3(P.nozzle[0], P.nozzle[1], P.nozzle[2]).sub(this.cgLocal);
      this.intakeLocal = new V3(P.intake[0], P.intake[1], P.intake[2]);

      this.position = new V3();
      this.quaternion = new THREE.Quaternion();
      this.velocity = new V3(); // vitesse du centre de gravité (monde)
      this.angularVelocity = new V3(); // monde
      this.prevPosition = new V3(); // pose au début du dernier pas (interpolation de rendu)
      this.prevQuaternion = new THREE.Quaternion();
      this.input = { throttle: 0, steer: 0 };
      this.boost = 0;
      this.stun = 0;
      this.speedScale = 1; // multiplicateur de poussée/vitesse (rubber band IA)
      this.state = {
        airborne: false, submerged: 0, speed: 0, forwardSpeed: 0, rpm: 0.15, intakeWet: false,
        sprayRate: 0, carve: 0, lean: 0, pitch: 0, airTime: 0, lastImpact: 0,
        // extras
        roll: 0, yawRate: 0, lastAirTime: 0, sink: 0, throttle: 0, thrust: 0,
        skid: 0, // 0..1 : glissement le long d'un rivage (posé par collide, décroît ici)
      };
      this._ext = new V3(); // force externe accumulée (applyForce)
      this._extT = new V3();
      this._steer = 0;
      this._thr = 0;
      this._intake = 1;
      this._pump = 1;
      this._noContact = 0;
      this._airTime = 0;
      this._wasAir = false;
      this._safeT = 0;
      this._soft = 0;
      this._post = 0;
      this._safe = new V3();
      this._safeYaw = 0;
      this._boostPrev = 0;
      this._kick = 0; // enveloppe 0..1 de la poussée renforcée après une impulsion de boost
      this._rampW = 0; // 1 si la coque touchait un tremplin au pas précédent
      this._rampIdx = -1;
      this._rampImpact = 0;
      this._rampN = new V3(0, 1, 0);
      this._slideN = new V3(0, 1, 0);
      this._rampBumpT = 0;
      this._rampLeftT = 1;
      this.state.onRamp = 0;
      this._slideK = 0; // 1 au contact d'un toboggan, décroît ensuite (vol)
      this._surfRoll = 0;
      this.state.onSlide = 0;

      // propulsion imposée : drive(ski, u, dt, out) pose out.acc (m/s² selon l'avant) et out.yawRate (rad/s, consigne)
      // à la place du jet (corps non-jet ski : nageoires de la tortue géante). Le reste de la physique est identique.
      this.drive = typeof opts.drive === 'function' ? opts.drive : null;
      this._drv = { acc: 0, yawRate: 0 };

      this._buildHull();
    }

    _buildHull() {
      const P = this.params;
      const n = STATIONS.length * 3;
      const px = (this.px = new Float64Array(n)), py = (this.py = new Float64Array(n)), pz = (this.pz = new Float64Array(n));
      const area = (this.area = new Float64Array(n)), hgt = (this.hgt = new Float64Array(n));
      let k = 0;
      const hs = P.hullScale, sx = hs ? hs[0] : 1, sy = hs ? hs[1] : 1, sz = hs ? hs[2] : 1;
      for (let s = 0; s < STATIONS.length; s++) {
        const st = STATIONS[s];
        const z = st[0] * sz, hw = st[1] * sx, yk = st[2] * sy, yc = st[3] * sy, yd = st[4] * sy;
        const seg = s === 0 || s === STATIONS.length - 1 ? 0.6 : 0.65;
        // quille
        px[k] = 0; py[k] = yk; pz[k] = z; area[k] = seg * hw * 0.9; hgt[k] = yd + P.deckOffset - yk; k++;
        // bouchains
        for (const side of [-1, 1]) {
          px[k] = side * hw * 0.78; py[k] = yc; pz[k] = z; area[k] = seg * hw * 0.55; hgt[k] = yd + P.deckOffset - yc; k++;
        }
      }
      this.nPts = n;
      // coordonnées des points relatives au CG (repère coque)
      this.rlx = new Float64Array(n); this.rly = new Float64Array(n); this.rlz = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        this.rlx[i] = px[i] - this.cgLocal.x; this.rly[i] = py[i] - this.cgLocal.y; this.rlz[i] = pz[i] - this.cgLocal.z;
      }
      // Calibration : au repos (eau plate, flottaison au point de référence y=0) la poussée équilibre
      // le poids ET le centre de carène est à l'aplomb du CG (pas de tangage parasite).
      const zc = this.cgLocal.z;
      let sD = 0, sDz = 0, sDz2 = 0;
      for (let i = 0; i < n; i++) {
        const D = area[i] * Math.max(0, -py[i]);
        sD += D; sDz += D * pz[i]; sDz2 += D * pz[i] * pz[i];
      }
      const a = (zc * sD - sDz) / (sDz2 - zc * sDz);
      let vol = 0;
      for (let i = 0; i < n; i++) {
        area[i] *= Math.max(0.25, 1 + a * pz[i]);
        vol += area[i] * Math.max(0, -py[i]);
      }
      const scale = this.mass / (RHO * vol);
      let totalVol = 0, restWet = 0, totalArea = 0, restSub = 0;
      for (let i = 0; i < n; i++) {
        area[i] *= scale;
        totalVol += area[i] * hgt[i];
        totalArea += area[i];
        const d = Math.max(0, -py[i]);
        restSub += area[i] * Math.min(d, hgt[i]);
        restWet += area[i] * clamp(d / P.wetDepth, 0, 1);
      }
      this.totalVolume = totalVol;
      this.totalArea = totalArea;
      this.restWetArea = restWet;
      this.restSubmerged = restSub / totalVol;
      this.reserveBuoyancy = totalVol / (this.mass / RHO);
    }

    setPose(position, yaw = 0) {
      this.position.copy(position);
      // jamais sous l'eau au départ (sinon la flottabilité saturée le ferait jaillir)
      const h = sampleWater(position.x, position.z, position.y).height;
      if (this.position.y < h) this.position.y = h;
      this.quaternion.setFromAxisAngle(_Y, yaw);
      this.velocity.set(0, 0, 0);
      this.angularVelocity.set(0, 0, 0);
      this.prevPosition.copy(this.position);
      this.prevQuaternion.copy(this.quaternion);
      this._ext.set(0, 0, 0);
      this._extT.set(0, 0, 0);
      this._noContact = 0;
      this._airTime = 0;
      this._wasAir = false;
      this._soft = 0;
      this._post = 0;
      this._intake = 1;
      this._pump = 1;
      this._rampW = 0;
      this._rampIdx = -1;
      this._kick = 0;
      this._slideK = 0;
      this._surfRoll = 0;
      this._boostPrev = this.boost;
      const s = this.state;
      s.onRamp = 0;
      s.airborne = false; s.airTime = 0; s.carve = 0; s.lean = 0; s.pitch = 0; s.roll = 0;
      s.speed = 0; s.forwardSpeed = 0; s.sprayRate = 0;
      this._safe.copy(position);
      this._safeYaw = yaw;
    }

    forward(out) { return out.set(0, 0, -1).applyQuaternion(this.quaternion); }
    up(out) { return out.set(0, 1, 0).applyQuaternion(this.quaternion); }
    right(out) { return out.set(1, 0, 0).applyQuaternion(this.quaternion); }
    get yaw() {
      const f = this.forward(_tmp2);
      return Math.atan2(-f.x, -f.z);
    }
    // Force externe (N, monde) appliquée au CG pendant le prochain pas (tourbillons, etc.).
    applyForce(f) { this._ext.add(f); }
    applyTorque(t) { this._extT.add(t); }

    // Impulsion de boost : +dv m/s vers l'avant (cap horizontal, ou le long du tremplin si on est dessus),
    // plafonnée à cap m/s (× speedScale) ; relance la poussée renforcée. Renvoie le gain réel (m/s).
    boostKick(dv, cap, strength) {
      const P = this.params, v = this.velocity;
      const ss = this.speedScale > 0 ? this.speedScale : 1;
      dv = dv > 0 ? dv * P.boostDvK : P.boostKickDv;
      cap = (cap > 0 ? cap * P.boostCapK : P.boostCap) * ss;
      this._kick = 1;
      this._boostPrev = this.boost;
      const d = this.forward(_kd);
      if (this._rampW > 0) {
        const n = this._rampN;
        d.addScaledVector(n, -d.dot(n));
      } else d.y = 0;
      const l = d.length();
      if (!(l > 1e-3)) return 0;
      d.multiplyScalar(1 / l);
      const u = v.dot(d);
      const u0 = u > 0 ? u : 0;
      const target = u0 + dv < cap ? u0 + dv : cap;
      let add = target > u ? target - u : 0;
      if (add > dv) add = dv; // en marche arrière : on annule d'abord le recul
      if (add > 0) v.addScaledVector(d, add);
      if (TT.emit) TT.emit('boostKick', { ski: this, dv: add, strength: strength == null ? dv / P.boostKickDv : strength });
      return add;
    }

    step(dt) {
      if (!(dt > 0)) return;
      if (dt > 1 / 30) dt = 1 / 30;
      const P = this.params, s = this.state, inp = this.input;
      const m = this.mass, I = this.inertia, G = gravity();
      const pos = this.position, q = this.quaternion, v = this.velocity, w = this.angularVelocity;
      this.prevPosition.copy(pos);
      this.prevQuaternion.copy(q);

      // front montant du boost (bonus, champignon… : ski.boost a augmenté) → impulsion instantanée
      if (this.boost > this._boostPrev + 0.2) this.boostKick(0);
      const throttle = clamp(+inp.throttle || 0, 0, 1);
      const steer = clamp(+inp.steer || 0, -1, 1);
      this._steer = damp(this._steer, steer, 12, dt);
      this._thr = damp(this._thr, throttle, 7, dt);
      const st = this._steer;

      // repère
      _fwd.set(0, 0, -1).applyQuaternion(q);
      _up.set(0, 1, 0).applyQuaternion(q);
      _right.set(1, 0, 0).applyQuaternion(q);
      _qi.copy(q).invert();
      _cg.copy(this.cgLocal).applyQuaternion(q).add(pos);

      _F.set(0, -m * G, 0).add(this._ext);
      _T.copy(this._extT);
      this._ext.set(0, 0, 0);
      this._extT.set(0, 0, 0);

      // ---- flottabilité multi-points ----
      const n = this.nPts, pz = this.pz, area = this.area, hgt = this.hgt;
      const blend = P.buoyNormalBlend;
      // juste après un vrai vol, la coque « perce » l'eau : amortissements réduits → enfoncement visible
      const softK = this._soft > 0 ? 1 - (1 - P.landSoftDamp) * clamp((2 * this._soft) / P.landSoft, 0, 1) : 1;
      const dUp = P.dampUp * softK;
      const dDown = this._post > 0 ? P.landReboundDamp : P.dampDown;
      let contacts = 0, subVol = 0, wetArea = 0, wetZ = 0, surfVy = 0, gxs = 0, gzs = 0, hMid = 0, hAft = 0, slideA = 0;
      let wvx = 0, wvy = 0, wvz = 0, Fx = 0, Fy = 0, Fz = 0, Tx = 0, Ty = 0, Tz = 0;
      // boucle chaude en scalaires (matrice de rotation développée, pas d'appels de méthodes Vector3)
      const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
      const m00 = 1 - 2 * (qy * qy + qz * qz), m01 = 2 * (qx * qy - qz * qw), m02 = 2 * (qx * qz + qy * qw);
      const m10 = 2 * (qx * qy + qz * qw), m11 = 1 - 2 * (qx * qx + qz * qz), m12 = 2 * (qy * qz - qx * qw);
      const m20 = 2 * (qx * qz - qy * qw), m21 = 2 * (qy * qz + qx * qw), m22 = 1 - 2 * (qx * qx + qy * qy);
      const cgx = _cg.x, cgy = _cg.y, cgz = _cg.z, vx = v.x, vy = v.y, vz = v.z, wx = w.x, wy = w.y, wz = w.z;
      const rlx = this.rlx, rly = this.rly, rlz = this.rlz;
      const RG = RHO * G, wetD = P.wetDepth, maxS = P.maxSlope, sF = P.slopeFollow;
      const cLin = P.dampLin, cQuad = P.dampQuad, cH = P.dampHoriz;
      const W = TT.Water, hasW = !!(W && W.sample);
      const nn = _ws.normal, wvel = _ws.velocity;
      for (let i = 0; i < n; i++) {
        const lx = rlx[i], ly = rly[i], lz = rlz[i];
        const rx = m00 * lx + m01 * ly + m02 * lz; // bras de levier monde (depuis le CG)
        const ry = m10 * lx + m11 * ly + m12 * lz;
        const rz = m20 * lx + m21 * ly + m22 * lz;
        const pxw = cgx + rx, pyw = cgy + ry, pzw = cgz + rz;
        if (hasW) {
          _ws.slide = 0;
          const rs = W.sample(pxw, pzw, _ws, undefined, pyw);
          if (rs && rs !== _ws) sampleWater(pxw, pzw, pyw);
          if (!(_ws.height === _ws.height)) _ws.height = 0;
          if (!(nn.y > 0.05)) nn.set(0, 1, 0);
        } else {
          _ws.height = 0; nn.set(0, 1, 0); wvel.set(0, 0, 0);
        }
        const hW = _ws.height;
        if (i === 6) hMid = hW; // quille au maître-couple (z = 0) : sert à l'enfoncement
        else if (i === 9) hAft = hW; // quille z = +0.65 : sert à l'entrée d'eau
        const d = hW - pyw;
        if (d <= 0) continue;
        contacts++;
        const A = area[i];
        const dc = d < hgt[i] ? d : hgt[i]; // saturé quand la colonne est totalement immergée
        subVol += A * dc;
        const wet = d < wetD ? d / wetD : 1;
        // poussée d'Archimède (verticale, légèrement inclinée selon la normale de la vague)
        const Fb = RG * A * dc;
        // toboggan : poussée selon la normale (sauf sur une face de cascade quasi verticale)
        const bl = _ws.slide === 1 ? (nn.y > 0.55 ? 1 : 0) : blend;
        let fx = nn.x * bl * Fb, fy = (1 - bl + nn.y * bl) * Fb, fz = nn.z * bl * Fb;
        // vitesse du point : v + ω × r
        const vpx = vx + wy * rz - wz * ry, vpy = vy + wz * rx - wx * rz, vpz = vz + wx * ry - wy * rx;
        // vitesse verticale de la surface vue par le point (condition cinématique : ∂h/∂t + u·∇h)
        let gx = -nn.x / nn.y, gz = -nn.z / nn.y;
        gx = gx < -maxS ? -maxS : gx > maxS ? maxS : gx;
        gz = gz < -maxS ? -maxS : gz > maxS ? maxS : gz;
        const ux = vpx - wvel.x, uz = vpz - wvel.z;
        const sy = wvel.y + sF * (ux * gx + uz * gz);
        const vr = vpy - sy;
        const Aw = A * wet;
        fy -= Aw * (vr < 0 ? dUp : dDown) * (cLin * vr + cQuad * vr * (vr < 0 ? -vr : vr));
        fx -= Aw * cH * ux;
        fz -= Aw * cH * uz;
        Fx += fx; Fy += fy; Fz += fz;
        Tx += ry * fz - rz * fy;
        Ty += rz * fx - rx * fz;
        Tz += rx * fy - ry * fx;
        wetArea += Aw;
        if (_ws.slide === 1) slideA += Aw;
        wetZ += Aw * pz[i];
        wvx += Aw * wvel.x; wvy += Aw * wvel.y; wvz += Aw * wvel.z;
        gxs += Aw * gx;
        gzs += Aw * gz;
        surfVy += Aw * sy;
      }
      _F.x += Fx; _F.y += Fy; _F.z += Fz;
      _T.x += Tx; _T.y += Ty; _T.z += Tz;
      _wv.set(wvx, wvy, wvz);
      const wf = wetArea / this.restWetArea; // surface mouillée relative (1 au repos)
      // autorité « eau » vs « air » des contrôleurs d'assiette (continue : pas de saut au ras de l'eau)
      const waterW = smooth(0, 0.35, wf);
      const airW = (1 - waterW) * (1 - (this._rampW > 0 ? 1 : 0)); // sur un tremplin : pas d'auto-redressement aérien
      if (wetArea > 1e-6) {
        _wv.multiplyScalar(1 / wetArea);
        surfVy /= wetArea;
        gxs /= wetArea;
        gzs /= wetArea;
      }
      // toboggan : poids du contact « toboggan », roulis de la surface (relevé des virages) sous la coque
      const slideW = wetArea > 1e-6 ? slideA / wetArea : 0;
      if (slideW > 0) {
        this._slideK = 1;
        const rh = Math.sqrt(_right.x * _right.x + _right.z * _right.z) || 1;
        this._surfRoll = -Math.atan((gxs * _right.x + gzs * _right.z) / rh);
        this._slideN.set(-gxs, 1, -gzs).normalize();
      } else if (this._slideK > 0) this._slideK = Math.max(0, this._slideK - dt / 1.5);
      const surfRoll = this._slideK > 0 ? this._surfRoll : 0;
      s.onSlide = slideW;

      // ---- détection vol / atterrissage (le tremplin compte comme un contact) ----
      const onRamp = this._rampW;
      if (onRamp > 0) contacts++;
      if (contacts === 0) this._noContact++;
      else this._noContact = 0;
      const airborne = this._noContact > P.airSteps;
      if (contacts === 0) this._airTime += dt;
      if (airborne && !this._wasAir) {
        s.airborne = true;
        if (TT.emit) TT.emit('launch', { ski: this, vy: v.y, fromRamp: this._rampLeftT < 0.15 });
      }
      if (contacts > 0 && this._wasAir) {
        // premier contact après un vol
        const impact = Math.max(0, surfVy - v.y, onRamp > 0 ? this._rampImpact : 0);
        s.lastImpact = impact;
        s.lastAirTime = this._airTime;
        if (this._airTime > 0.3) {
          this._soft = P.landSoft;
          this._post = P.landRebound;
        }
        if (this._airTime > 0.15) {
          // freinage proportionnel à l'impact, plus fort si la coque frappe à plat
          const sp = v.length();
          const flat = sp > 0.1 ? clamp(-(v.x * _up.x + v.y * _up.y + v.z * _up.z) / sp, 0, 1) : 1;
          const loss = clamp(impact * P.landLoss * (0.35 + 0.65 * flat), 0, 0.5) * (this._slideK > 0 ? P.slideLandLoss : 1);
          v.x *= 1 - loss;
          v.z *= 1 - loss;
          if (TT.emit) TT.emit('land', { ski: this, impact });
        }
        this._airTime = 0;
        s.airborne = false;
      }
      if (contacts > 0) this._airTime = 0;
      this._wasAir = airborne;
      s.airTime = this._airTime;

      // ---- grandeurs dans le repère coque ----
      _vl.copy(v).sub(_wv).applyQuaternion(_qi); // vitesse relative à l'eau (locale)
      const u = -_vl.z; // vitesse avant
      const lat = _vl.x; // dérapage (+ = vers la droite)
      _wl.copy(w).applyQuaternion(_qi); // vitesse angulaire locale
      const yawRate = _wl.y, pitchRate = _wl.x, rollRate = -_wl.z; // roll + = côté droit qui descend
      const pitch = Math.asin(clamp(_fwd.y, -1, 1));
      const roll = Math.asin(clamp(-_right.y, -1, 1));
      const uAbs = u < 0 ? -u : u;

      // ---- hydrodynamique ----
      let carve = 0;
      if (wetArea > 1e-6) {
        const wfc = wf < 2.5 ? wf : 2.5;
        // traînée avant (frottement + forme) + bosse de traînée de vague vers 5–8 m/s
        const hump = Math.exp(-Math.pow((uAbs - P.humpSpeed) / P.humpWidth, 2));
        let Ff = -(P.fwdLin * u + P.fwdQuad * u * uAbs) * wfc * (1 - P.slideGlide * slideW) - Math.sign(u) * P.humpDrag * hump * Math.min(wfc, 1.2);
        const FfMax = (0.8 * m * uAbs) / dt + P.humpDrag;
        if (Ff > FfMax) Ff = FfMax; else if (Ff < -FfMax) Ff = -FfMax;
        // traînée latérale forte (carve), un peu de dérapage à haute vitesse
        const grip = (1 - P.drift * smooth(14, 30, uAbs)) * (1 - 0.85 * s.skid); // skid : dérapage le long d'un rivage
        let Fl = -(P.latLin * lat + P.latQuad * lat * (lat < 0 ? -lat : lat)) * wfc * grip;
        // stabilité (Euler explicite) : la traînée ne peut pas inverser la vitesse en un pas (dérapage violent
        // après un choc à très grande vitesse, ex. toboggan) — inactif dans les conditions normales
        const FlMax = (0.8 * m * (lat < 0 ? -lat : lat)) / dt;
        if (Fl > FlMax) Fl = FlMax; else if (Fl < -FlMax) Fl = -FlMax;
        // portance de déjaugeage
        const Lmax = P.liftMax * m * G;
        let Lf = u > 0 ? Lmax * Math.tanh((P.lift * u * u * Math.min(wfc, 1.3) * smooth(3, 13, u)) / Lmax) : 0;
        // la surface portante amortit le pilonnement ∝ u (variation d'incidence ≈ v_vertical / u) → anti-marsouinage
        if (u > 2) Lf -= clamp(P.liftHeaveDamp * softK * softK * u * (v.y - surfVy) * smooth(0, 0.25, wf), -1.5 * m * G, 1.5 * m * G);
        if (Lf < 0) Lf = 0; // pas d'aspiration
        const zc = wetZ / wetArea;
        // traînée avant (sous le CG → légère tendance piqueuse qui compense le cabrage du jet)
        _r.set(0, P.hullDragY - this.cgLocal.y, zc - this.cgLocal.z).applyQuaternion(q);
        _f.copy(_fwd).multiplyScalar(Ff); // Ff est compté selon +avant
        _F.add(_f); addTorque(_T, _r, _f);
        // latéral au centre de résistance latérale
        _r.set(0, 0, P.clrArm).applyQuaternion(q);
        _f.copy(_right).multiplyScalar(Fl);
        _F.add(_f); addTorque(_T, _r, _f);
        // portance
        _r.set(0, P.liftY - this.cgLocal.y, Math.min(zc, 0.6) + P.liftZ - this.cgLocal.z).applyQuaternion(q);
        _f.copy(_up).multiplyScalar(Lf);
        _F.add(_f); addTorque(_T, _r, _f);
        // cabrage à la bosse (l'arrière s'assoit dans sa propre vague)
        _T.addScaledVector(_right, P.humpPitch * hump * this._thr * Math.min(wfc, 1));
        // amortissement de lacet / roulis
        const wfy = Math.min(wfc, 1.2);
        _T.addScaledVector(_up, -(P.yawDamp + P.yawDampU * uAbs) * yawRate * wfy);
        // coque en V gîtée : le bouchain intérieur « mord » et fait tourner (∝ vitesse)
        _T.addScaledVector(_up, -P.bankYaw * (roll - surfRoll * slideW) * u * Math.min(wfc, 1));
        _T.addScaledVector(_fwd, -P.rollDamp * I.z * rollRate * Math.min(wfc, 1));

        // gîte vers l'intérieur du virage (le pilote se penche, la coque carve sur son bouchain)
        const latAcc = -yawRate * u; // + = virage à droite
        carve = clamp(0.65 * clamp(latAcc / 14, -1, 1) + 0.35 * st * smooth(2, 10, uAbs), -1, 1);
        const leanT = carve * P.leanMax + surfRoll * slideW;
        _T.addScaledVector(_fwd, P.leanGain * (leanT - roll) * waterW);

        // assiette : suit la pente locale de l'eau (+ léger cabré de déjaugeage)
        const fh = Math.sqrt(_fwd.x * _fwd.x + _fwd.z * _fwd.z) || 1;
        const wavePitch = Math.atan((gxs * _fwd.x + gzs * _fwd.z) / fh);
        const trimErr = wavePitch + P.trimTarget * smooth(2, 12, uAbs) - pitch;
        _T.addScaledVector(_right, I.x * (P.trimKp * trimErr - P.trimKd * pitchRate) * waterW);
      }

      // ---- propulsion ----
      _p.copy(this.intakeLocal).applyQuaternion(q).add(pos);
      // hauteur d'eau à l'entrée (z = 0.52) interpolée entre les quilles z = 0 et z = 0.65 (pas d'échantillon en plus)
      const dI = hMid + (hAft - hMid) * (this.intakeLocal.z / 0.65) - _p.y;
      // sur un tremplin, la pompe reste amorcée (le pont ruisselle) : on peut monter même lentement
      const iT = this._rampW > 0 ? 1 : smooth(-0.12, 0.03, dI);
      // entrée d'eau (rapide : régime/son) ; la pompe garde un peu d'eau dans son carter et continue
      // de pousser brièvement (sauts de vague courts), puis se désamorce sur un vrai saut
      this._intake = damp(this._intake, iT, iT > this._intake ? 30 : 12, dt);
      this._pump = damp(this._pump, iT, iT > this._pump ? 20 : P.intakeDrain, dt);
      s.intakeWet = this._intake > 0.4;
      const boosting = this.boost > 0;
      const ss = this.speedScale > 0 ? this.speedScale : 1;
      const kick = this._kick;
      let thrust = 0;
      if (this.drive) {
        // nageoires : accélération imposée selon l'avant (appui = eau sous la coque, ou tremplin), consigne de lacet suivie
        // dans l'eau ; en vol rien (gravité, traînée, redressement comme le jet ski)
        const D = this._drv;
        D.acc = 0; D.yawRate = 0;
        this.drive(this, u, dt, D);
        let acc = D.acc === D.acc ? D.acc : 0;
        if (acc > 0 && this.stun > 0) acc *= P.stunFactor;
        thrust = m * acc * (this._rampW > 0 ? 1 : this._pump);
        _F.addScaledVector(_fwd, thrust);
        if (wetArea > 1e-6) _T.addScaledVector(_up, I.y * P.driveYawGain * ((D.yawRate === D.yawRate ? D.yawRate : 0) - yawRate) * Math.min(wf, 1));
      } else {
        const vJet = (boosting ? P.vJetBoost : P.vJet) * ss * (1 + P.kickVJet * kick);
        const Tmax = (boosting ? P.thrustBoost : P.thrust) * ss * (1 + P.kickThrust * kick);
        const uPos = u > 0 ? u : 0;
        thrust = Tmax * this._thr * this._pump * Math.max(0, 1 - uPos / vJet);
        if (this.stun > 0) thrust *= P.stunFactor;
        // pivot basse vitesse : le jet braqué pousse surtout de côté (moins d'avance, l'arrière pivote)
        const lowF = 1 - smooth(P.pivotV0, P.pivotV1, uAbs);
        const stA = st < 0 ? -st : st;
        thrust *= 1 - P.pivotFwdCut * stA * lowF * waterW;
        const delta = st * P.nozzleAngle;
        // réaction du jet : vers l'avant, déviée du côté opposé à la buse (steer + → poupe à gauche → cap à droite)
        _f.copy(_fwd).multiplyScalar(thrust * Math.cos(delta)).addScaledVector(_right, -thrust * Math.sin(delta));
        _r.copy(this.nozzleRel).applyQuaternion(q);
        _F.add(_f); addTorque(_T, _r, _f);
        // aide de lacet (enfant) : surtout à faible gaz, dans l'eau
        if (wetArea > 1e-6) {
          const wf1 = Math.min(wf, 1);
          _T.addScaledVector(_up, -st * P.steerAssist * (1 - 0.6 * this._thr) * wf1);
          // consigne de lacet de pivot (PD) : forte au démarrage avec du gaz, résiduelle sans gaz à très basse vitesse
          const idleF = 1 - smooth(1, P.pivotIdleV, uAbs);
          const wT = -st * (P.pivotThr * this._thr * lowF + P.pivotIdle * idleF);
          const pk = lowF > idleF ? lowF : idleF;
          let wE = wT - yawRate;
          if (wE * wT < 0 && stA > 0.05) wE = 0; // n'aide que dans le sens du braquage (jamais de frein au-dessus du lacet naturel)
          if (pk > 1e-3) _T.addScaledVector(_up, I.y * P.pivotGain * wE * pk * wf1);
        }
      }

      // ---- traînée aérodynamique ----
      const sp = v.length();
      _F.addScaledVector(v, -0.5 * RHO_AIR * P.airCdA * sp);

      // ---- vol : auto-redressement doux ----
      if (airW > 1e-3) {
        _tmp.copy(_right).multiplyScalar(-P.airAngDrag * I.x * pitchRate);
        _tmp.addScaledVector(_up, -P.airAngDrag * I.y * yawRate).addScaledVector(_fwd, -P.airAngDrag * I.z * rollRate);
        _T.addScaledVector(_tmp, airW);
        const vh = Math.sqrt(v.x * v.x + v.z * v.z);
        const traj = Math.atan2(v.y, Math.max(vh, 1));
        const pitchT = clamp(P.airPitchTraj * traj + P.airPitchBias, -0.3, 0.5);
        _T.addScaledVector(_right, airW * I.x * (P.airKp * (pitchT - pitch) - P.airKd * pitchRate));
        _T.addScaledVector(_fwd, airW * I.z * (P.airKp * (surfRoll * 0.8 - roll) - P.airKd * rollRate));
        _T.addScaledVector(_up, airW * I.y * P.airYawGain * (-st * P.airYawRate - yawRate));
      }
      // sur un tremplin : on garde un peu de direction (le guidon oriente la coque qui glisse)
      if (this._rampW > 0) _T.addScaledVector(_up, I.y * 4 * (-st * P.rampYaw - yawRate));

      // ---- anti-chavirage (toboggan : par rapport à la normale de la surface relevée) ----
      const sn = this._slideN;
      const slK = this._slideK > 0;
      const tilt = Math.acos(clamp(slK ? _up.x * sn.x + _up.y * sn.y + _up.z * sn.z : _up.y, -1, 1));
      if (tilt > P.rightAngle) {
        // axe qui ramène « haut » vers la verticale (ou la normale du toboggan)
        if (slK) _a.crossVectors(_up, sn);
        else _a.set(-_up.z, 0, _up.x);
        const len = _a.length();
        if (len < 1e-3) _a.copy(_fwd);
        else _a.multiplyScalar(1 / len);
        const ex = tilt - P.rightAngle + 0.25;
        _T.addScaledVector(_a, P.rightGain * ex * (_up.y < 0 ? 2 : 1));
        _T.addScaledVector(w, -P.rightDamp * I.z);
      }

      // ---- toboggan : plafond de vitesse doux (grisant mais contrôlable) ----
      if (this._slideK > 0) {
        const cap = (boosting ? P.slideCapBoost : P.slideCap) * ss;
        const sv = v.length();
        if (sv > cap) {
          const e = sv - cap;
          _F.addScaledVector(v, (-m * this._slideK * (P.slideCapK1 * e + P.slideCapK2 * e * e)) / sv);
        }
      }

      // ---- tube sous-marin : la gravité accélère en descente ; en montée (ou à l'arrêt) son effet le long de la pente est
      // compensé → vitesse gardée, jamais coincé au fond. Aucune poussée en plus : pas d'effet fusée. ----
      s.inTube = 0;
      if (TUBE !== null && TUBE.locate(pos.x, pos.y, pos.z, _tl)) {
        s.inTube = 1;
        if (slideW > 0) {
          const g1 = _tl.dhds, up = (v.x * _tl.tx + v.z * _tl.tz) * (g1 > 0 ? 1 : -1); // vitesse vers le haut de la pente
          const k = P.tubeLift * smooth(-5, -1, up) * slideW * Math.min(wf, 1);
          _F.x += m * G * g1 * k * _tl.tx;
          _F.z += m * G * g1 * k * _tl.tz;
        }
      }

      // ---- intégration (semi-implicite) ----
      v.addScaledVector(_F, dt / m);
      // dynamique d'Euler dans le repère coque : I·α = τ − ω × (I·ω)
      _t.copy(_T).applyQuaternion(_qi);
      _tmp.set(I.x * _wl.x, I.y * _wl.y, I.z * _wl.z);
      _tmp2.crossVectors(_wl, _tmp);
      _t.sub(_tmp2);
      _a.set(_t.x / I.x, _t.y / I.y, _t.z / I.z).applyQuaternion(q);
      w.addScaledVector(_a, dt);

      // bornes
      const vs = v.length();
      if (vs > P.maxSpeed) v.multiplyScalar(P.maxSpeed / vs);
      const yr = w.dot(_up);
      if (yr > P.maxYawRate) w.addScaledVector(_up, P.maxYawRate - yr);
      else if (yr < -P.maxYawRate) w.addScaledVector(_up, -P.maxYawRate - yr);
      const ws2 = w.length();
      if (ws2 > P.maxAngVel) w.multiplyScalar(P.maxAngVel / ws2);

      _cg.addScaledVector(v, dt);
      _q.set(w.x, w.y, w.z, 0).multiply(q);
      q.set(q.x + 0.5 * dt * _q.x, q.y + 0.5 * dt * _q.y, q.z + 0.5 * dt * _q.z, q.w + 0.5 * dt * _q.w).normalize();
      pos.copy(this.cgLocal).applyQuaternion(q).negate().add(_cg);

      if (TUBE !== null && s.inTube && TUBE.clampCeil) {
        TUBE.clampCeil(pos, v, P.tubeHead); // saut sous le verre
      }

      // ---- tremplins solides (après intégration : correction de position + vitesse) ----
      const wasRamp = this._rampW > 0;
      if (RAMPS.length) this._rampSolve(dt);
      else this._rampW = 0;
      if (this._rampW > 0) this._rampLeftT = 0;
      else if (wasRamp) this._rampLeftT = 0;
      else this._rampLeftT += dt;
      s.onRamp = this._rampW;

      // ---- boost / stun ----
      if (this.boost > 0) this.boost = Math.max(0, this.boost - dt);
      this._boostPrev = this.boost;
      if (this._kick > 0) this._kick = this._kick > 0.01 ? this._kick * Math.exp(-dt / P.kickTau) : 0;
      if (this._rampBumpT > 0) this._rampBumpT -= dt;
      if (this.stun > 0) this.stun = Math.max(0, this.stun - dt);
      if (this._soft > 0) this._soft -= dt;
      if (this._post > 0) this._post -= dt;
      if (s.skid > 0) s.skid = s.skid > 0.002 ? s.skid * Math.exp(-2.5 * dt) : 0;

      // ---- état exposé ----
      const thrNorm = this._thr;
      const loaded = 0.15 + 0.85 * thrNorm * (0.6 + 0.4 * clamp(uAbs / (P.vTop * ss), 0, 1.3)) + (boosting ? 0.08 * thrNorm : 0);
      const dry = 0.15 + 0.95 * thrNorm;
      const rpmT = clamp(dry + (loaded - dry) * this._intake, 0.1, 1);
      const rk = rpmT > s.rpm ? (this._intake < 0.5 ? 9 : 3.5) : 2.2;
      s.rpm = damp(s.rpm, rpmT, rk, dt);
      s.throttle = thrNorm;
      s.thrust = thrust;
      s.speed = Math.sqrt(v.x * v.x + v.z * v.z);
      const fh = Math.sqrt(_fwd.x * _fwd.x + _fwd.z * _fwd.z) || 1;
      s.forwardSpeed = (v.x * _fwd.x + v.z * _fwd.z) / fh;
      s.submerged = clamp(subVol / this.totalVolume, 0, 1);
      s.carve = carve;
      s.pitch = pitch;
      s.roll = roll;
      s.lean = roll;
      s.yawRate = yawRate;
      const wet01 = clamp(wf, 0, 1);
      s.sprayRate = contacts > 0
        ? clamp(this._intake * thrNorm * (0.25 + 0.75 * smooth(1, 14, uAbs)) + 0.35 * Math.abs(carve) * smooth(4, 12, uAbs) * wet01, 0, 1)
        : 0;
      s.sink = Math.max(0, hMid - pos.y);

      // ---- garde-fous NaN ----
      if (!(pos.x === pos.x && pos.y === pos.y && pos.z === pos.z && v.x + v.y + v.z === v.x + v.y + v.z &&
            w.x + w.y + w.z === w.x + w.y + w.z && q.x + q.y + q.z + q.w === q.x + q.y + q.z + q.w) ||
          !isFinite(pos.x + pos.y + pos.z + v.x + v.y + v.z)) {
        this._recover();
        return;
      }
      this._safeT += dt;
      if (this._safeT > 0.5 && !airborne) {
        this._safeT = 0;
        this._safe.copy(pos);
        this._safeYaw = this.yaw;
      }
    }

    // Contact coque ↔ tremplins. Dessus : les points de coque sous le plan sont remontés (correction totale →
    // jamais de traversée), la composante de vitesse entrante est supprimée et la norme est conservée (glisse),
    // frottement faible, grip latéral, assiette alignée sur la normale. Côtés / arrière : poussée douce.
    _rampSolve(dt) {
      const P = this.params;
      const pos = this.position, v = this.velocity, w = this.angularVelocity, q = this.quaternion;
      const landing = this._airTime > 0.12;
      this._rampW = 0;
      this._rampImpact = 0;
      this._rampIdx = -1;
      _cg.copy(this.cgLocal).applyQuaternion(q).add(pos);
      const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
      const m00 = 1 - 2 * (qy * qy + qz * qz), m01 = 2 * (qx * qy - qz * qw), m02 = 2 * (qx * qz + qy * qw);
      const m10 = 2 * (qx * qy + qz * qw), m11 = 1 - 2 * (qx * qx + qz * qz), m12 = 2 * (qy * qz - qx * qw);
      const m20 = 2 * (qx * qz - qy * qw), m21 = 2 * (qy * qz + qx * qw), m22 = 1 - 2 * (qx * qx + qy * qy);
      const rlx = this.rlx, rly = this.rly, rlz = this.rlz, n = this.nPts;
      for (let k = 0; k < RAMPS.length; k++) {
        const r = RAMPS[k];
        if (!r || !(r.L > 0)) continue;
        const bx = _cg.x - r.cx, bz = _cg.z - r.cz;
        if (bx * bx + bz * bz > r.br * r.br) continue;
        const ex = _cg.x - r.ox, ey = _cg.y - r.oy, ez = _cg.z - r.oz;
        const cl = ex * r.rx + ey * r.ry + ez * r.rz;
        const cu = ex * r.ax + ey * r.ay + ez * r.az;
        const cy = ex * r.ux + ey * r.uy + ez * r.uz;
        const L = r.L, hw = r.hw, rise = r.lip - r.toe;
        // r.pull > 0 (toboggans Karaoun) : tablier immergé 8 m avant le pied. Les tremplins de course n'ont pas ce champ.
        if (cu < (r.pull > 0 ? -8 : -3) || cu > L + 3 || cl > hw + 3 || cl < -hw - 3 || cy > r.lip + 4) continue;
        // --- dessus : points de coque ---
        let best = 0, bu = -1, touch = 0;
        const penMax = r.pull > 0 ? 2.2 : RAMP_PEN_MAX;
        for (let i = 0; i < n; i++) {
          const lx = rlx[i], ly = rly[i], lz = rlz[i];
          const px = ex + m00 * lx + m01 * ly + m02 * lz;
          const py = ey + m10 * lx + m11 * ly + m12 * lz;
          const pz = ez + m20 * lx + m21 * ly + m22 * lz;
          const pu = px * r.ax + py * r.ay + pz * r.az;
          if (pu < (r.pull > 0 ? -3 : 0) || pu > L) continue;
          const pl = px * r.rx + py * r.ry + pz * r.rz;
          if (pl > hw || pl < -hw) continue;
          const tLin = pu / L;
          const t = r.pull > 0 && tLin < 0 ? 0 : tLin;
          const pen = r.toe + rise * (r.c1 * t + r.c2 * t * t) - (px * r.ux + py * r.uy + pz * r.uz);
          if (pen < -0.06 || pen > penMax) continue;
          touch++;
          if (pen > 0) {
            const sl = (rise * (r.c1 + 2 * r.c2 * t)) / L;
            const pn = pen / Math.sqrt(1 + sl * sl);
            if (pn > best) { best = pn; bu = pu; }
          } else if (bu < 0) bu = pu;
        }
        if (touch > 0) {
          const t = clamp(bu / L, 0, 1);
          const sl = (rise * (r.c1 + 2 * r.c2 * t)) / L;
          const inv = 1 / Math.sqrt(1 + sl * sl);
          const N = this._rampN.set((r.ux - sl * r.ax) * inv, (r.uy - sl * r.ay) * inv, (r.uz - sl * r.az) * inv);
          if (best > 0) { pos.addScaledVector(N, best); _cg.addScaledVector(N, best); }
          const rvy = r.vy || 0;
          const vn = v.x * N.x + (v.y - rvy) * N.y + v.z * N.z;
          if (vn < 0) {
            const sp0 = Math.sqrt(v.x * v.x + (v.y - rvy) * (v.y - rvy) + v.z * v.z);
            v.addScaledVector(N, -vn);
            if (!landing) {
              // glisse : la vitesse est redirigée le long de la pente, sans perte de norme
              const vy2 = v.y - rvy;
              const sp1 = Math.sqrt(v.x * v.x + vy2 * vy2 + v.z * v.z);
              if (sp1 > 1e-3) {
                const kk = (sp0 * P.rampKeep) / sp1;
                if (kk > 1) { v.x *= kk; v.z *= kk; v.y = rvy + vy2 * kk; }
              }
            }
            this._rampImpact = -vn;
          }
          // grip latéral (la coque ne dérape pas sur le pont) + frottement faible
          _right.set(m00, m10, m20);
          const lat = v.dot(_right) - _right.y * rvy;
          v.addScaledVector(_right, -lat * (1 - Math.exp(-P.rampLatGrip * dt)));
          const vnn = v.x * N.x + (v.y - rvy) * N.y + v.z * N.z;
          const fr = 1 - Math.exp(-P.rampMu * dt);
          v.x -= (v.x - vnn * N.x) * fr; v.y -= (v.y - rvy - vnn * N.y) * fr; v.z -= (v.z - vnn * N.z) * fr;
          // tapis d'eau (Karaoun, r.pull) : accélère le long de la pente jusqu'à r.pull, sans freiner un jet ski plus rapide
          if (r.pull > 0) {
            const tx = r.ax + sl * r.ux, ty = r.ay + sl * r.uy, tz = r.az + sl * r.uz;
            const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
            const along = (v.x * tx + v.y * ty + v.z * tz) / tl;
            if (along < r.pull) {
              const add = Math.min(r.pull - along, 14 * dt);
              v.x += (tx / tl) * add; v.y += (ty / tl) * add; v.z += (tz / tl) * add;
            }
          }
          // boudins latéraux : garde-corps mou, on reste sur le pont (pas de chute par le côté)
          const edge = hw - RAMP_RAIL;
          if (cl > edge || cl < -edge) {
            const sg = cl > 0 ? 1 : -1, over = (cl > 0 ? cl : -cl) - edge;
            const k = over < 0.6 ? 0.5 : 1;
            pos.x -= r.rx * sg * over * k; pos.y -= r.ry * sg * over * k; pos.z -= r.rz * sg * over * k;
            const vo = (v.x * r.rx + v.y * r.ry + v.z * r.rz) * sg;
            if (vo > 0) { v.x -= r.rx * sg * vo * 1.2; v.y -= r.ry * sg * vo * 1.2; v.z -= r.rz * sg * vo * 1.2; }
          }
          // assiette : la coque se plaque sur le plan incliné (roulis/tangage seulement, le lacet reste libre)
          _up.set(m01, m11, m21);
          const ax = _up.y * N.z - _up.z * N.y, ay = _up.z * N.x - _up.x * N.z, az = _up.x * N.y - _up.y * N.x;
          const wn = w.dot(N);
          const wpx = w.x - wn * N.x, wpy = w.y - wn * N.y, wpz = w.z - wn * N.z;
          const K = P.rampAlign, b = 0.35;
          w.x = wn * N.x + wpx + (ax * K - wpx) * b;
          w.y = wn * N.y + wpy + (ay * K - wpy) * b;
          w.z = wn * N.z + wpz + (az * K - wpz) * b;
          this._rampW = 1;
          this._rampIdx = k;
          return;
        }
        // --- côtés / arrière : la coque est plus bas que le pont à cet endroit → poussée douce vers l'extérieur ---
        const tc = clamp(cu / L, 0, 1);
        const hC = r.toe + rise * (r.c1 * tc + r.c2 * tc * tc);
        if (cy > hC - 0.2) continue;
        // bouche immergée : dans la voie, près du pied, pas de poussée le long du flanc (sinon le ski est recalé contre le rivage)
        if (r.pull > 0 && cu < 8 && (cl < 0 ? -cl : cl) < hw - 0.2) continue;
        const lim = hw + (P.rampSideR || RAMP_SIDE_R);
        const acl = cl < 0 ? -cl : cl;
        let nx, nz, pen, tx, tz, back = false;
        if (cu > L + 0.15 && cu < L + 1.2 && acl < hw && cy < r.lip - 0.2) {
          // derrière la lèvre (marche arrière) : mur → on glisse vers le côté le plus proche
          back = true;
          nx = r.ax; nz = r.az; pen = L + 1.2 - cu;
          const sg = cl >= 0 ? 1 : -1;
          tx = r.rx * sg; tz = r.rz * sg;
        } else if (cu > -0.5 && cu <= L + 0.15 && acl < lim && hC > 0.25) {
          const sg = cl >= 0 ? 1 : -1;
          nx = r.rx * sg; nz = r.rz * sg; pen = lim - acl;
          tx = r.ax; tz = r.az;
        } else continue;
        // horizontal uniquement
        let hl = Math.sqrt(nx * nx + nz * nz) || 1;
        nx /= hl; nz /= hl;
        hl = Math.sqrt(tx * tx + tz * tz) || 1;
        tx /= hl; tz /= hl;
        pos.x += nx * pen; pos.z += nz * pen;
        const vin = v.x * nx + v.z * nz;
        if (vin < 0) {
          // composante entrante supprimée (+ léger rebond), frottement ∝ choc plafonné : on glisse le long du flanc
          v.x -= (back ? 1.5 : 1.2) * vin * nx; v.z -= (back ? 1.5 : 1.2) * vin * nz;
          const vt = v.x * tx + v.z * tz, avt = vt < 0 ? -vt : vt;
          if (avt > 1e-3) {
            const red = Math.min(0.06 * avt, 0.12 * -vin) / avt;
            v.x -= tx * vt * red; v.z -= tz * vt * red;
          }
          if (-vin > 1.5 && this._rampBumpT <= 0 && TT.emit) {
            this._rampBumpT = 0.5;
            TT.emit('rampBump', { ski: this, speed: -vin });
          }
        }
        // cap réaligné le long du flanc (ou vers le côté derrière la lèvre) : jamais coincé contre la paroi
        const f = this.forward(_kd);
        const sgn = f.x * tx + f.z * tz >= 0 ? 1 : -1;
        const yawT = Math.atan2(-tx * sgn, -tz * sgn);
        const yaw = Math.atan2(-f.x, -f.z);
        const err = Math.atan2(Math.sin(yawT - yaw), Math.cos(yawT - yaw));
        w.y += (clamp(10 * err, -3, 3) - w.y) * 0.3;
        if (this.state) this.state.skid = Math.max(this.state.skid || 0, clamp(0.5 + Math.sqrt(v.x * v.x + v.z * v.z) / 12, 0, 1));
      }
    }

    _recover() {
      const p = this._safe;
      const yaw = this._safeYaw === this._safeYaw ? this._safeYaw : 0;
      _p.set(p.x === p.x ? p.x : 0, 0, p.z === p.z ? p.z : 0);
      _p.y = sampleWater(_p.x, _p.z, p.y === p.y ? p.y : undefined).height;
      this.setPose(_p, yaw);
      this.boost = 0;
      this.stun = 0;
      this.state.rpm = 0.15;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Tremplins solides : liste d'objets posée par course.js (mutés chaque frame pour le tangage).
  // { ox, oy, oz : pied (milieu du bord d'attaque), rx..rz / ux..uz / ax..az : axes monde droite / haut / montée,
  //   L : longueur, hw : demi-largeur, toe / lip : hauteur du pont au pied / à la lèvre (repère tremplin),
  //   c1, c2 : profil h(u) = toe + (lip − toe)·(c1·t + c2·t²), t = u/L, vy : vitesse verticale,
  //   pull (optionnel, m/s) : tapis d'eau qui hisse le long de la pente ; absent sur les tremplins de course,
  //   cx, cz, br : cercle englobant }
  const RAMPS = [];
  const RAMP_PEN_MAX = 0.75; // un point plus profond que ça est « sous le flanc » (traité comme collision latérale)
  const RAMP_SIDE_R = 0.75; // demi-largeur de coque + marge pour les flancs
  const RAMP_RAIL = 1.25; // sur le pont, le CG reste à ≥ 1.25 m du bord (boudins gonflables)
  const _kd = new V3();
  // Tubes sous-marins (objet TT.Tube) ou null : assistance en montée, plafond de verre
  let TUBE = null;
  const _tl = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
  function setTube(t) { TUBE = t && typeof t.locate === 'function' ? t : null; }
  function setRamps(list) {
    RAMPS.length = 0;
    if (list) for (let i = 0; i < list.length; i++) if (list[i]) RAMPS.push(list[i]);
  }
  // hauteur du pont (repère tremplin) à l'abscisse u (0 = pied, L = lèvre)
  function rampHeight(r, u) {
    const t = clamp(u / r.L, 0, 1);
    return r.toe + (r.lip - r.toe) * (r.c1 * t + r.c2 * t * t);
  }

  // Ski ↔ îles (cylindres) : jamais bloquant. On supprime la composante normale entrante (rebond 0.15),
  // on garde la tangentielle (frottement ∝ impulsion normale, ≥ 92 %), on aligne le cap sur le rivage
  // (dérapage le long de la plage) et on repousse doucement vers le large ; à basse vitesse, on éjecte à 1.5 m/s.
  const ISL_R = 1.1;
  const _t2 = new V3();
  function steerYawTo(s, yawT) {
    s.forward(_t2);
    const yaw = Math.atan2(-_t2.x, -_t2.z);
    const err = Math.atan2(Math.sin(yawT - yaw), Math.cos(yawT - yaw));
    const w = s.angularVelocity;
    w.y += (clamp(8 * err, -3, 3) - w.y) * 0.35;
  }
  function collideIslands(s, obstacles) {
    const dt = (TT.CONFIG && TT.CONFIG.fixedDt) || 1 / 120;
    const p = s.position, v = s.velocity;
    let touched = 0, near = 0, nx = 0, nz = 0, gN = 0, gx = 0, gz = 0;
    const sp0 = Math.hypot(v.x, v.z);
    const sR = (s.params && s.params.islR) || ISL_R;
    for (let pass = 0; pass < 3; pass++) {
      let any = false;
      for (let k = 0; k < obstacles.length; k++) {
        const o = obstacles[k];
        const dx = p.x - o.x, dz = p.z - o.z;
        const R = o.r + sR;
        const d2 = dx * dx + dz * dz;
        // voisinage large (2.5 m) : sert à reconnaître un goulet/encoche entre deux îles
        if (pass === 0 && d2 < (R + 2.5) * (R + 2.5)) {
          const dd = Math.sqrt(d2) || 1;
          gx += dx / dd; gz += dz / dd; gN++;
        }
        // zone de 0.3 m au-delà du rivage où un ski lent est encore poussé vers le large
        if (d2 >= R * R) {
          if (pass === 0 && sp0 < 3 && d2 < (R + 0.3) * (R + 0.3)) {
            const d = Math.sqrt(d2);
            nx += dx / d; nz += dz / d; near++;
          }
          continue;
        }
        any = true;
        const d = Math.sqrt(d2);
        let ox, oz;
        if (d < 1e-4) {
          // pile au centre : on ressort vers l'arrière du ski
          s.forward(_t2);
          ox = -_t2.x; oz = -_t2.z;
          const l = Math.hypot(ox, oz) || 1;
          ox /= l; oz /= l;
        } else { ox = dx / d; oz = dz / d; }
        p.x = o.x + ox * R;
        p.z = o.z + oz * R;
        const vn = v.x * ox + v.z * oz;
        if (vn < 0) {
          // supprime la composante entrante + léger rebond
          v.x -= 1.15 * vn * ox;
          v.z -= 1.15 * vn * oz;
          // frottement tangentiel proportionnel au choc, plafonné à 8 %
          const tx = v.x - (v.x * ox + v.z * oz) * ox, tz = v.z - (v.x * ox + v.z * oz) * oz;
          const vt = Math.hypot(tx, tz);
          if (vt > 1e-3) {
            const red = Math.min(0.08 * vt, 0.15 * -vn) / vt;
            v.x -= tx * red;
            v.z -= tz * red;
          }
        }
        if (pass === 0) { nx += ox; nz += oz; touched++; near++; }
      }
      if (!any) break;
    }
    if (!near) {
      // juste après un contact : on continue d'aligner le cap quelques dixièmes de seconde
      if (s._islT > 0) { s._islT -= dt; steerYawTo(s, s._islYaw); }
      return;
    }
    const nsum = Math.hypot(nx, nz);
    // goulet / encoche entre deux îles : normales opposées → on fait demi-tour vers la sortie
    const gl = Math.hypot(gx, gz);
    const notch = gN >= 2 && gl < 0.8 * gN; // normales qui divergent de plus de ~75°
    if (nsum < 1e-4) { s.forward(_t2); nx = -_t2.x; nz = -_t2.z; } else { nx /= nsum; nz /= nsum; }
    // petite poussée vers le large
    v.x += nx * 4 * dt;
    v.z += nz * 4 * dt;
    // à basse vitesse (même à l'arrêt ou en recul) : éjection douce, jamais coincé
    const sp = Math.hypot(v.x, v.z);
    if (sp < 3) {
      const vnn = v.x * nx + v.z * nz;
      if (vnn < 1.5) { v.x += (1.5 - vnn) * nx; v.z += (1.5 - vnn) * nz; }
    }
    // dérapage : aligne le cap sur la tangente du rivage (côté choisi selon le cap)
    s.forward(_t2);
    const fx = _t2.x, fz = _t2.z;
    let tx = -nz, tz = nx;
    let side = fx * tx + fz * tz;
    if (notch) {
      // demi-tour vers la sortie du goulet (normale moyenne des îles voisines)
      if (gl > 1e-4) { tx = gx / gl; tz = gz / gl; } else { tx = nx; tz = nz; }
      side = 1;
    }
    else if (Math.abs(side) < 0.1) {
      // arrivée pile perpendiculaire : on suit le volant, sinon la vitesse tangentielle, sinon la droite du ski
      const st = s.input ? +s.input.steer || 0 : 0;
      if (Math.abs(st) > 0.1) side = st * (fz * tx - fx * tz) >= 0 ? -1 : 1; // droite du ski = (−fz, fx)
      else {
        const vt = v.x * tx + v.z * tz;
        side = Math.abs(vt) > 0.2 ? vt : 1;
      }
    }
    if (side < 0) { tx = -tx; tz = -tz; }
    // un demi-tour de goulet en cours n'est pas interrompu par un contact isolé
    if (notch || !(s._islNotch && s._islT > 0)) {
      s._islYaw = Math.atan2(-tx, -tz);
      s._islT = notch ? 1.2 : 0.5;
      s._islNotch = notch;
    }
    steerYawTo(s, s._islYaw);
    if (s.state) s.state.skid = Math.max(s.state.skid || 0, clamp(0.35 + sp / 15, 0, 1));
  }

  // Ski ↔ berges d'une rivière (TT.Physics.setBanks(fn), fn(ski, out) → bool, out = { nx, nz (normale vers l'eau),
  // pen (m, > 0 = dans la terre) }). Même comportement que les plages d'îles : jamais bloquant, composante entrante
  // supprimée, glisse le long de la rive (cap aligné), petite poussée vers l'eau, éjection douce à basse vitesse.
  let BANKS = null;
  const _bk = { nx: 0, nz: 0, pen: 0 };
  function setBanks(fn) { BANKS = typeof fn === 'function' ? fn : null; }
  function collideBank(s) {
    const dt = (TT.CONFIG && TT.CONFIG.fixedDt) || 1 / 120;
    if (!BANKS(s, _bk)) {
      if (s._bankT > 0) { s._bankT -= dt; steerYawTo(s, s._bankYaw); }
      return;
    }
    const p = s.position, v = s.velocity;
    const nx = _bk.nx, nz = _bk.nz, pen = _bk.pen;
    const sp0 = Math.hypot(v.x, v.z);
    if (pen <= 0 && sp0 >= 3) return; // simple voisinage : seuls les skis lents sont poussés
    if (pen > 0) {
      p.x += nx * pen;
      p.z += nz * pen;
      const vn = v.x * nx + v.z * nz;
      if (vn < 0) {
        v.x -= 1.15 * vn * nx;
        v.z -= 1.15 * vn * nz;
        const tx = v.x - (v.x * nx + v.z * nz) * nx, tz = v.z - (v.x * nx + v.z * nz) * nz;
        const vt = Math.hypot(tx, tz);
        if (vt > 1e-3) {
          const red = Math.min(0.08 * vt, 0.15 * -vn) / vt;
          v.x -= tx * red;
          v.z -= tz * red;
        }
        if (-vn > 2 && TT.emit && !(s._bankBumpT > 0)) {
          s._bankBumpT = 0.6;
          TT.emit('bankBump', { ski: s, speed: -vn });
        }
      }
    }
    if (s._bankBumpT > 0) s._bankBumpT -= dt;
    v.x += nx * 4 * dt;
    v.z += nz * 4 * dt;
    const sp = Math.hypot(v.x, v.z);
    if (sp < 3) {
      const vnn = v.x * nx + v.z * nz;
      if (vnn < 1.5) { v.x += (1.5 - vnn) * nx; v.z += (1.5 - vnn) * nz; }
    }
    // dérapage le long de la rive : cap aligné sur la tangente (côté choisi selon le cap, sinon le volant)
    s.forward(_t2);
    const fx = _t2.x, fz = _t2.z;
    let tx = -nz, tz = nx;
    let side = fx * tx + fz * tz;
    if (Math.abs(side) < 0.1) {
      const st = s.input ? +s.input.steer || 0 : 0;
      if (Math.abs(st) > 0.1) side = st * (fz * tx - fx * tz) >= 0 ? -1 : 1;
      else {
        const vt = v.x * tx + v.z * tz;
        side = Math.abs(vt) > 0.2 ? vt : 1;
      }
    }
    if (side < 0) { tx = -tx; tz = -tz; }
    // on vise un peu vers l'eau (pas strictement parallèle) pour se décoller de la rive
    const ax = tx + nx * 0.35, az = tz + nz * 0.35;
    s._bankYaw = Math.atan2(-ax, -az);
    s._bankT = 0.5;
    steerYawTo(s, s._bankYaw);
    if (s.state) s.state.skid = Math.max(s.state.skid || 0, clamp(0.35 + sp / 15, 0, 1));
  }

  // ---------------------------------------------------------------------------------------------
  // Collisions : ski↔ski (sphères) et ski↔îles (cylindres). Retourne la plus forte vitesse de choc.
  const SKI_R = 1.4;
  const _n = new V3();
  function collide(skis, obstacles) {
    let maxHit = 0;
    if (skis) {
      for (let i = 0; i < skis.length; i++) {
        const a = skis[i];
        if (!a) continue;
        for (let j = i + 1; j < skis.length; j++) {
          const b = skis[j];
          if (!b) continue;
          const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
          const dy = b.position.y - a.position.y;
          if (dy > 1.6 || dy < -1.6) continue; // l'un saute par-dessus l'autre
          const d2 = dx * dx + dz * dz;
          const R = ((a.params && a.params.collR) || SKI_R) + ((b.params && b.params.collR) || SKI_R);
          if (d2 >= R * R) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) { _n.set(1, 0, 0); d = 0; } else _n.set(dx / d, 0, dz / d);
          const ma = a.mass || 320, mb = b.mass || 320;
          const ia = 1 / ma, ib = 1 / mb, isum = ia + ib;
          // séparation des positions
          const pen = R - d;
          a.position.addScaledVector(_n, -pen * (ia / isum));
          b.position.addScaledVector(_n, pen * (ib / isum));
          // impulsion élastique amortie
          const vn = (b.velocity.x - a.velocity.x) * _n.x + (b.velocity.z - a.velocity.z) * _n.z;
          if (vn < 0) {
            const e = 0.45;
            const jimp = (-(1 + e) * vn) / isum;
            a.velocity.addScaledVector(_n, -jimp * ia);
            b.velocity.addScaledVector(_n, jimp * ib);
            // petite rotation pour le fun (choc décentré)
            const side = (a.velocity.x * _n.z - a.velocity.z * _n.x) > 0 ? 1 : -1;
            a.angularVelocity.y += side * clamp(-vn * 0.05, 0, 0.6);
            b.angularVelocity.y -= side * clamp(-vn * 0.05, 0, 0.6);
            if (-vn > maxHit) maxHit = -vn;
            if (-vn > 1.5 && TT.emit) TT.emit('bump', { a, b, speed: -vn });
          }
        }
      }
      if (obstacles && obstacles.length) {
        for (let i = 0; i < skis.length; i++) {
          const s = skis[i];
          if (s) collideIslands(s, obstacles);
        }
      }
      if (BANKS) {
        for (let i = 0; i < skis.length; i++) {
          const s = skis[i];
          if (s && s.forward) collideBank(s);
        }
      }
    }
    return maxHit;
  }

  TT.Physics = { JetSki, collide, DEFAULTS, SKI_RADIUS: SKI_R, setRamps, rampHeight, ramps: RAMPS, setBanks, setTube };
})();
