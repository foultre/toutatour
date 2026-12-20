// TOUTATOUR — pilotes IA.
// TT.AI.Driver : suit une ligne de course personnelle, évite requins / îles / tourbillons / autres skis,
// va parfois chercher un bonus, se dégage quand il est coincé, file vers le vortex après l'arrivée.
// TT.AI.rubberBand : ajuste la vitesse max des IA (ski.speedScale) selon la difficulté (TT.Difficulty) et l'écart au joueur.
//
// Conventions : avant = −Z local, droite = +X local ; yaw > 0 = tourne à gauche ;
// forward monde = (−sin yaw, 0, −cos yaw) ; steer +1 = droite.
(function () {
  'use strict';
  const TT = window.TT;
  const AI = (TT.AI = TT.AI || {});

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // --- réglages ---
  const KP = 1.6;            // gain proportionnel (steer par radian d'erreur de cap)
  const KD = 0.22;           // amortissement (sur la vitesse de lacet)
  const NOISE_STEP = 40;     // m entre deux nœuds du bruit de ligne de course
  const NOISE_N = 128;
  const MAX_AVOID_BIAS = 1.4; // rad de biais de cap max pour un évitement

  // --- temporaires partagés (zéro allocation par frame) ---
  const _fwd = new THREE.Vector3();
  const _aim = new THREE.Vector3();
  const _t0 = new THREE.Vector3();
  const _tA = new THREE.Vector3();
  const _t1 = new THREE.Vector3();
  const _p1 = new THREE.Vector3();

  // longueur totale de la polyligne (mise en cache par tableau centerline)
  let _lenRef = null;
  let _lenN = 0;
  let _lenVal = 0;
  function centerlineLength(course) {
    const cl = course.centerline;
    if (!cl || cl.length < 2) return typeof course.length === 'number' ? course.length : Infinity;
    if (cl === _lenRef && cl.length === _lenN) return _lenVal;
    let L = 0;
    for (let i = 1; i < cl.length; i++) {
      const dx = cl[i].x - cl[i - 1].x;
      const dz = cl[i].z - cl[i - 1].z;
      L += Math.sqrt(dx * dx + dz * dz);
    }
    _lenRef = cl;
    _lenN = cl.length;
    _lenVal = L;
    return L;
  }

  function normXZ(v) {
    v.y = 0;
    const l = Math.sqrt(v.x * v.x + v.z * v.z);
    if (l < 1e-6) {
      v.x = 0;
      v.z = -1;
    } else {
      v.x /= l;
      v.z /= l;
    }
  }

  // point + tangente (unitaire, horizontale) à l'abscisse s, avec prolongement rectiligne au-delà de la fin
  function sample(course, s, outP, outT) {
    const total = centerlineLength(course);
    const sc = s > total ? total : s < 0 ? 0 : s;
    course.pointAt(sc, outP);
    if (course.tangentAt) {
      course.tangentAt(sc, outT);
      normXZ(outT);
    } else {
      outT.set(0, 0, -1);
    }
    if (s > total) {
      outP.x += outT.x * (s - total);
      outP.z += outT.z * (s - total);
    } else if (s < 0) {
      outP.x += outT.x * s;
      outP.z += outT.z * s;
    }
  }

  function hashId(id) {
    if (typeof id === 'number') return id | 0;
    let h = 7;
    const str = String(id);
    for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
    return h;
  }

  // ---------------------------------------------------------------------------------------------
  // Difficulté (Normal / Dur / Très dur). speedScale = multiplicateur poussée / vitesse max du jet ski
  // (physics.js) ; 1 = le joueur plein gaz. Élastique : devant le joueur → −ahead·smooth(a0, a1, d) ;
  // derrière → +behind·smooth(b0, b1, −d) ; borné à [lo, hi].
  const DIFFS = [
    { id: 'normal', label: 'Normal', color: '#3fbf6a', icon: '🙂' },
    { id: 'dur', label: 'Dur', color: '#ff8f3a', icon: '💪' },
    { id: 'tresdur', label: 'Très dur', color: '#e8413c', icon: '🔥' },
  ];
  const PARAMS = {
    normal: {
      skill: (s) => Math.min(1, s + 0.2), base: (s) => 0.88 + 0.06 * s,
      ahead: 0.08, a0: 20, a1: 120, behind: 0.1, b0: 10, b1: 70, lo: 0.84, hi: 1.06,
      brake: 1, wobble: 1, pad: 0, lane: 1, chord: 0, aggr: 0, block: 0,
    },
    dur: {
      skill: (s) => clamp(s + 0.3, 0.8, 1), base: (s) => 0.89 + 0.05 * s,
      ahead: 0.03, a0: 60, a1: 200, behind: 0.14, b0: 10, b1: 70, lo: 0.92, hi: 1.1,
      brake: 0.7, wobble: 0, pad: 1, lane: 0.8, chord: 0.15, aggr: 0.15, block: 0,
    },
    tresdur: {
      skill: () => 1, base: (s, k) => 0.98 + 0.015 * k, // peloton échelonné : 0.98 … 1.04
      ahead: 0, a0: 0, a1: 1, behind: 0.16, b0: 10, b1: 70, lo: 0.98, hi: 1.16,
      brake: 0.5, wobble: 0, pad: 1, lane: 0.6, chord: 0.3, aggr: 0.3, block: 1,
    },
  };
  const diffId = (v) => {
    v = String(v || '').toLowerCase().replace(/[\s_-]/g, '').replace('è', 'e');
    return PARAMS[v] ? v : null;
  };
  let curDiff = null;
  TT.Difficulty = {
    list: DIFFS,
    // ?diff=normal|dur|tresdur prioritaire (tests), puis le choix mémorisé, sinon Normal
    get() {
      if (curDiff) return curDiff;
      const m = /[?&]diff=([\w%-]+)/.exec(location.search);
      curDiff = (m && diffId(decodeURIComponent(m[1]))) || diffId(TT.store && TT.store.get('difficulty', null)) || 'normal';
      return curDiff;
    },
    set(id) {
      id = diffId(id);
      if (!id) return this.get();
      curDiff = id;
      if (TT.store) TT.store.set('difficulty', id);
      return id;
    },
    info(id) {
      id = diffId(id) || this.get();
      for (let i = 0; i < DIFFS.length; i++) if (DIFFS[i].id === id) return DIFFS[i];
      return DIFFS[0];
    },
    params(id) {
      return PARAMS[diffId(id) || this.get()];
    },
  };

  class Driver {
    constructor(racer, opts) {
      opts = opts || {};
      this.racer = racer;
      // pilote auto des tests (joueur) : référence fixe = bon pilote humain sans bonus (skill 0.95, plein gaz, pas d'élastique)
      this.ref = !!(racer && racer.isPlayer);
      const D = (this.diff = this.ref ? null : TT.Difficulty.params());
      const rank = opts.rank != null ? opts.rank : 2;
      const sk = clamp(opts.skill != null ? opts.skill : 0.7, 0, 1);
      this.skill = this.ref ? 0.95 : clamp(D.skill(sk), 0, 1);
      this.aggression = clamp((opts.aggression != null ? opts.aggression : 0.4) + (D ? D.aggr : 0), 0, 1);
      this.baseScale = this.ref ? 1 : D.base(this.skill, rank);
      this.seed = opts.seed != null ? opts.seed : hashId(racer && racer.id) * 7919 + 13;
      this._rand = TT.rng(this.seed);
      const r = this._rand;

      // ligne de course personnelle : bruit lissé le long de s
      this._noise = new Float32Array(NOISE_N);
      for (let i = 0; i < NOISE_N; i++) this._noise[i] = r() * 2 - 1;
      this.laneBias = (r() * 2 - 1) * 0.2;
      this.laneAmp = lerp(0.62, 0.42, this.skill) * (D ? D.lane : 1);
      this.dodgeSide = r() < 0.5 ? -1 : 1;
      this._ph1 = r() * 6.283;
      this._ph2 = r() * 6.283;

      this.speedScale = this.baseScale; // modifié par TT.AI.rubberBand, appliqué à ski.speedScale
      this.rubber = 0;

      this.reset();
    }

    reset() {
      this.steer = 0;
      this.throttle = 1;
      this.time = 0;
      this.activeT = 0;
      this.hasMoved = false;
      this.prevHdg = null;
      this.yawRate = 0;
      this.wrongWay = false;
      this.wwSide = 1;
      this.stuckT = 0;
      this.maneuverT = 0;
      this.maneuverCount = 0;
      this.maneuverSide = 1;
      this.hesT = 1 + this._rand() * 3;
      this.hesLeft = 0;
      this.hesF = 1;
      this.lastErr = 0;
      this.avoidBias = 0;
      this.avoidUrg = 0;
      this._hint = 0;
      this.dodgeLat = 0;
      this._bonusPick = this._bonusPick || [];
      this._bonusPick.length = 0;
      this._padPick = this._padPick || [];
      this._padPick.length = 0;
      this._itemPrev = null;
      this._itemDelay = 0;
      this._itemHeldT = 0;
      this._itemCheckT = 0;
      this._itemCooldown = 0;
      this.itemUses = 0;
      this.mode = 'race'; // debug : race | wrongway | maneuver | whirlpool | finished | vortex
    }

    // lissage 1D (valeur de bruit cosinus) de la ligne de course
    _lane(s, halfW) {
      const x = s / NOISE_STEP;
      const i0 = Math.floor(x);
      const f = x - i0;
      const u = f * f * (3 - 2 * f);
      const a = this._noise[((i0 % NOISE_N) + NOISE_N) % NOISE_N];
      const b = this._noise[(((i0 + 1) % NOISE_N) + NOISE_N) % NOISE_N];
      const n = a + (b - a) * u;
      return (this.laneBias + n * this.laneAmp) * halfW;
    }

    // erreur de cap signée (rad, + = la cible est à droite) vers (tx,tz), cap (fx,fz) unitaire
    _angleTo(px, pz, fx, fz, tx, tz) {
      const dx = tx - px;
      const dz = tz - pz;
      return Math.atan2(-dx * fz + dz * fx, dx * fx + dz * fz);
    }

    // évitement d'un disque (requin, île, tourbillon, ski) : accumule un biais d'angle
    _avoidDisc(px, pz, fx, fz, cx, cz, r, margin, ahead, weight, lateralSign) {
      const dx = cx - px;
      const dz = cz - pz;
      const along = dx * fx + dz * fz;
      if (along < -r * 0.3 || along > ahead + r) return;
      const lat = dx * -fz + dz * fx; // + = à droite
      const clear = r + margin;
      const al = lat < 0 ? -lat : lat;
      if (al >= clear) return;
      const depth = Math.pow(1 - al / clear, 0.7);
      const prox = 1 - clamp((along > 0 ? along : 0) / (ahead + r), 0, 1);
      const urg = depth * (0.35 + 0.65 * prox) * weight;
      let side;
      if (lat > 0.3) side = -1;
      else if (lat < -0.3) side = 1;
      else side = lateralSign;
      this.avoidBias += side * urg * MAX_AVOID_BIAS;
      if (urg > this.avoidUrg) this.avoidUrg = urg;
    }

    _write(input, rawSteer, rawThrottle, kS, kT, dt) {
      this.steer = damp(this.steer, clamp(rawSteer, -1, 1), kS, dt);
      this.throttle = damp(this.throttle, clamp(rawThrottle, 0, 1), kT, dt);
      input.steer = this.steer;
      input.throttle = this.throttle;
    }

    update(dt, racers) {
      const racer = this.racer;
      const ski = racer && racer.ski;
      if (!ski) return;
      if (!(dt > 0)) return;
      if (dt > 0.1) dt = 0.1;
      const input = ski.input || (ski.input = { throttle: 0, steer: 0 });
      ski.speedScale = this.speedScale > 0 ? this.speedScale : 1;

      // Après l'entrée dans le vortex : on coupe les gaz.
      if (racer.inVortex) {
        this.mode = 'vortex';
        this._write(input, 0, 0, 8, 8, dt);
        return;
      }

      const skill = this.skill;
      const course = TT.Course;
      const pos = ski.position;
      const px = pos.x;
      const pz = pos.z;

      // cap, vitesse de lacet, vitesse
      if (ski.forward) ski.forward(_fwd);
      else _fwd.set(0, 0, -1).applyQuaternion(ski.quaternion);
      normXZ(_fwd);
      const fx = _fwd.x;
      const fz = _fwd.z;
      const hdg = Math.atan2(-fx, -fz); // yaw (gauche positif)
      if (this.prevHdg !== null) {
        const yr = clamp(wrap(hdg - this.prevHdg) / dt, -4, 4);
        this.yawRate = damp(this.yawRate, yr, 15, dt);
      }
      this.prevHdg = hdg;

      let speed;
      if (ski.state && typeof ski.state.speed === 'number') speed = ski.state.speed;
      else if (ski.velocity) speed = Math.sqrt(ski.velocity.x * ski.velocity.x + ski.velocity.z * ski.velocity.z);
      else speed = 0;

      this.time += dt;
      this.activeT += dt;
      if (speed > 3) this.hasMoved = true;

      if (!course || !course.pointAt) {
        // pas de parcours : tout droit
        this.mode = 'race';
        this._write(input, 0, 1, 10, 10, dt);
        return;
      }

      // --- tourbillon : plein gaz vers l'extérieur ---
      const wps = course.whirlpools;
      if (wps) {
        for (let i = 0; i < wps.length; i++) {
          const w = wps[i];
          const dx = px - w.x;
          const dz = pz - w.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < w.radius * w.radius) {
            const d = Math.sqrt(d2);
            const ox = d > 0.5 ? dx / d : -fz;
            const oz = d > 0.5 ? dz / d : fx;
            const e = this._angleTo(0, 0, fx, fz, ox, oz);
            this.mode = 'whirlpool';
            this.stuckT = 0;
            this._write(input, KP * 1.5 * e + KD * this.yawRate, 1, 14, 14, dt);
            return;
          }
        }
      }

      // --- manœuvre de dégagement en cours ---
      if (this.maneuverT > 0) {
        this.maneuverT -= dt;
        this.mode = 'maneuver';
        this._write(input, this.maneuverSide, 1, 16, 16, dt);
        return;
      }
      // détection de blocage (vitesse < 1.5 m/s pendant > 3 s)
      if (speed < 1.5 && (this.hasMoved || this.activeT > 8)) {
        this.stuckT += dt;
        if (this.stuckT > 3) {
          this.stuckT = 0;
          this.maneuverT = 1.8;
          this.maneuverCount++;
          let side = this.lastErr >= 0 ? 1 : -1;
          if (this.maneuverCount % 2 === 0) side = -side;
          this.maneuverSide = side;
        }
      } else {
        this.stuckT = Math.max(0, this.stuckT - dt * 2);
      }

      // --- après l'arrivée : cap sur le vortex ---
      if (racer.finished) {
        let vx;
        let vz;
        if (course.vortexPosition) {
          vx = course.vortexPosition.x;
          vz = course.vortexPosition.z;
        } else {
          const fs = typeof course.finishS === 'number' ? course.finishS : centerlineLength(course);
          sample(course, fs + 45, _aim, _tA);
          vx = _aim.x;
          vz = _aim.z;
        }
        this.avoidBias = 0;
        this.avoidUrg = 0;
        this._avoidAll(px, pz, fx, fz, speed, racers, false);
        const e = this._angleTo(px, pz, fx, fz, vx, vz) + this.avoidBias;
        this.lastErr = e;
        this.mode = 'finished';
        this._write(input, KP * e + KD * this.yawRate, 1, 12, 10, dt);
        return;
      }

      // --- progression ---
      let s = 0;
      let lateral = 0;
      const pr = racer.progress;
      if (pr && isFinite(pr.s)) {
        s = pr.s;
        lateral = pr.lateral || 0;
      } else if (course.progress) {
        const q = course.progress(pos, this._hint);
        if (q) {
          s = q.s;
          lateral = q.lateral;
          this._hint = q.index || 0;
        }
      }
      const halfW = (course.width || 36) * 0.5;

      // --- porte suivante (TT.Course.gates[racer.nextGate]) ---
      const gates = course.gates;
      let gate = null;
      let gateDist = 1e9;
      if (gates && gates.length) {
        const g = gates[racer.nextGate | 0];
        if (g && g.position && typeof g.s === 'number') {
          gate = g;
          gateDist = g.s - s;
        }
      }
      // porte ratée (derrière nous, < 80 m) : on y retourne, pas de demi-tour "mauvais sens"
      const gateReturn = gate !== null && gateDist < -3 && gateDist > -80;

      // --- mauvais sens ? ---
      sample(course, s, _aim, _t0);
      const errT = Math.atan2(-_t0.x * fz + _t0.z * fx, _t0.x * fx + _t0.z * fz);
      const absT = errT < 0 ? -errT : errT;
      if (gateReturn) {
        this.wrongWay = false;
      } else if (!this.wrongWay && absT > 1.745) {
        this.wrongWay = true;
        this.wwSide = errT > 0.15 ? 1 : errT < -0.15 ? -1 : lateral > 0 ? -1 : 1;
      } else if (this.wrongWay && absT < 1.22) {
        this.wrongWay = false;
      }
      if (this.wrongWay) {
        this.mode = 'wrongway';
        this.lastErr = errT;
        this._write(input, this.wwSide, 0.75, 14, 8, dt);
        return;
      }

      // --- point visé : ligne personnelle à s + lookahead ---
      const lookahead = 12 + 1.1 * speed;
      const sAim = s + lookahead;
      sample(course, sAim, _aim, _tA);
      // décalage latéral (réduit dans les virages serrés) ; rivière : couloir = largeur locale moins une marge aux berges
      const curv = 1 - (_t0.x * _tA.x + _t0.z * _tA.z);
      const riverHW = course.isRiver && course.isRiver() && course.halfWidthAt ? course.halfWidthAt(sAim) : 0;
      // toboggan : couloir = largeur de l'eau moins une marge aux parois (plus serré dans les virages relevés)
      const slideHW = !riverHW && course.isSlide && course.isSlide() && course.halfWidthAt ? course.halfWidthAt(sAim) : 0;
      // tube sous-marin (et son entonnoir) : couloir étroit, 0 ailleurs
      const tubeOn = !!(course.isTube && course.isTube());
      const tubeHW = tubeOn && course.laneHalfAt ? course.laneHalfAt(sAim) : 0;
      const laneW = riverHW > 0 ? Math.max(6, Math.min(riverHW - 12, 32)) : slideHW > 0 ? Math.max(3, slideHW - 5) : tubeHW > 0 ? tubeHW - 0.5 : halfW;
      let off = this._lane(sAim, laneW) * clamp(1 - curv * 1.5, 0.3, 1);
      const D = this.diff;
      // Dur / Très dur : on coupe les virages (corde côté intérieur, + = virage à droite)
      if (D && D.chord > 0) {
        const turn = _t0.x * _tA.z - _t0.z * _tA.x;
        off += clamp(turn * 4, -1, 1) * D.chord * laneW;
      }
      const maxOff = Math.max(0, laneW - 3);
      off = clamp(off, -maxOff, maxOff);
      let ax = _aim.x - _tA.z * off;
      let az = _aim.z + _tA.x * off;

      // --- pickups (bonus / missile / champignon) et boost pads ---
      this._choosePickups(course, racer, px, pz, fx, fz);
      if (this._bx !== undefined) {
        ax = this._bx;
        az = this._bz;
      }

      // --- porte : on passe toujours entre les piliers (centre ± 50 % de halfWidth) ---
      let gateGuard = 1;
      if (gate && (gateDist < 60 || gateReturn)) {
        const gh = gate.halfWidth || halfW;
        const gt = gate.tangent;
        let gtx = _tA.x;
        let gtz = _tA.z;
        if (gt) {
          gtx = gt.x;
          gtz = gt.z;
          const gl = Math.sqrt(gtx * gtx + gtz * gtz) || 1;
          gtx /= gl;
          gtz /= gl;
        }
        const goff = clamp(this._lane(gate.s, halfW) * 0.9, -0.5 * gh, 0.5 * gh);
        const gx = gate.position.x - gtz * goff;
        const gz = gate.position.z + gtx * goff;
        const w = gateReturn ? 1 : 1 - smooth(35, 60, gateDist);
        ax = lerp(ax, gx, w);
        az = lerp(az, gz, w);
        if (gateDist < 25) gateGuard = 0.5;
      }

      // --- tremplins solides (prioritaires sur la porte) : on monte franchement au milieu ou on passe bien à côté, jamais sur l'arête ---
      const ramps = course.ramps;
      if (ramps) {
        for (let i = 0; i < ramps.length; i++) {
          const r = ramps[i];
          if (!r) continue;
          const dX = r.dirX, dZ = r.dirZ, hw = r.halfWidth || 5, L = r.length || 14;
          const along = (px - r.x) * dX + (pz - r.z) * dZ; // < 0 : avant le pied
          if (along < -45 || along > L) continue;
          const latSki = (px - r.x) * -dZ + (pz - r.z) * dX;
          if (along > -2) {
            // sur le tremplin (ou au pied) : tout droit dans l'axe, léger recentrage
            const tl = clamp(latSki, -(hw - 1.5), hw - 1.5) * 0.6;
            if (latSki > -hw - 1 && latSki < hw + 1) {
              ax = r.x + dX * (L + 25) - dZ * tl;
              az = r.z + dZ * (L + 25) + dX * tl;
            }
            continue;
          }
          const latAim = (ax - r.x) * -dZ + (az - r.z) * dX;
          const la = 0.5 * (latAim + latSki);
          const ala = la < 0 ? -la : la;
          if (ala > hw + 4) continue;
          // milieu si on est déjà en face (ou si la cible choisie y était), sinon bien à côté
          const tgt = ala < hw + 0.5 ? clamp(la * 0.5, -(hw - 2.6), hw - 2.6) : (la > 0 ? 1 : -1) * (hw + 4);
          const sh = tgt - latAim;
          ax += -dZ * sh;
          az += dX * sh;
        }
      }

      // --- rivière / toboggan : trop près d'une berge (paroi) → la cible revient vers le milieu ---
      if (riverHW > 0 || slideHW > 0) {
        const hwHere = course.halfWidthAt(s);
        const edge = (lateral < 0 ? -lateral : lateral) - (hwHere - (slideHW > 0 ? 4.5 : 10));
        if (edge > 0) {
          const k = clamp(edge / 8, 0, 1);
          const sg = lateral > 0 ? 1 : -1;
          ax += _tA.z * sg * edge * 1.5 * k; // vers −latéral
          az -= _tA.x * sg * edge * 1.5 * k;
        }
      }

      if (tubeOn) {
        // entonnoir / tube : jamais collé aux parois, la cible reste dans l'axe de l'embouchure
        const hwT = course.laneHalfAt ? course.laneHalfAt(s) : 0;
        if (hwT > 0) {
          const edge = (lateral < 0 ? -lateral : lateral) - (hwT - 2.4);
          if (edge > 0) {
            const sg = lateral > 0 ? 1 : -1, q = edge * (1 + edge);
            ax += _tA.z * sg * q;
            az -= _tA.x * sg * q;
          }
        }
      }

      // --- évitements ---
      this.avoidBias = 0;
      this.avoidUrg = 0;
      this.dodgeLat = lateral;
      this._avoidAll(px, pz, fx, fz, speed, racers, true);
      this.avoidBias *= gateGuard;

      // Très dur : bloque la ligne du joueur juste derrière (léger décalage de la cible, l'évitement reste prioritaire)
      const blk = D && D.block > 0 && gateGuard === 1 && !riverHW && !slideHW && !tubeHW ? D.block * this._block(racers, s, lateral) : 0;

      // petite imprécision humaine (faible skill) : dérive lente du cap visé
      const wob =
        (Math.sin(this.time * 0.9 + this._ph1) * 0.6 + Math.sin(this.time * 1.7 + this._ph2) * 0.4) *
        (1 - skill) * (D ? D.wobble : 1) *
        0.14 *
        (gateGuard < 1 ? 0.3 : 1);

      const errAim = this._angleTo(px, pz, fx, fz, ax, az);
      let err = errAim + this.avoidBias + wob + blk;
      if (!(err === err)) err = 0;
      err = wrap(err);
      this.lastErr = err;

      // --- direction (PD) ---
      const rawSteer = KP * err + KD * this.yawRate;
      const kS = lerp(7, 14, skill);

      // --- gaz ---
      const aerr = errAim < 0 ? -errAim : errAim;
      const a0 = lerp(0.35, 0.75, skill);
      const reduction = lerp(0.55, 0.25, skill) * (D ? D.brake : 1);
      let t = 1; // la vitesse passe par ski.speedScale (élastique) ; ici : freinage en virage, hésitations
      t *= 1 - reduction * smooth(a0, 1.6, aerr);
      // hésitations des pilotes peu expérimentés
      if (this.hesLeft > 0) {
        this.hesLeft -= dt;
        t *= this.hesF;
      } else {
        this.hesT -= dt;
        if (this.hesT <= 0) {
          const r = this._rand;
          this.hesT = 1.5 + r() * 3.5;
          if (r() < (1 - skill) * 0.8) {
            this.hesLeft = 0.3 + r() * 0.6;
            this.hesF = 0.45 + r() * 0.35;
          }
        }
      }
      if (speed < 8) t = Math.max(t, 0.85); // on accélère franchement au départ / après un choc
      this.mode = 'race';
      this._write(input, rawSteer, t, kS, 6, dt);

      this._updateItem(dt, course, racer, racers, ski, s, errAim, speed);
    }

    // --- utilisation des objets (TT.Items.use) ---
    _updateItem(dt, course, racer, racers, ski, s, errAim, speed) {
      if (!AI.USE_ITEMS) return; // objets réservés au joueur
      const item = racer.item;
      if (item == null) {
        this._itemPrev = null;
        this._itemHeldT = 0;
        return;
      }
      if (this._itemPrev !== item) {
        // nouvel objet : délai de réaction humain 1–4 s
        this._itemPrev = item;
        this._itemDelay = 1 + this._rand() * 3;
        this._itemHeldT = 0;
        this._itemCheckT = 0;
      }
      this._itemHeldT += dt;
      if (this._itemDelay > 0) {
        this._itemDelay -= dt;
        return;
      }
      if (this._itemCooldown > 0) {
        this._itemCooldown -= dt;
        return;
      }
      this._itemCheckT -= dt;
      if (this._itemCheckT > 0) return;
      this._itemCheckT = 0.5;

      const items = TT.Items;
      if (!items || typeof items.use !== 'function') return;

      let ok = false;
      if (item === 'mushroom') {
        const st = ski.state;
        const grounded = !(st && st.airborne) && !(ski.stun > 0);
        if (grounded && !(ski.boost > 1) && speed > 5 && errAim < 0.15 && errAim > -0.15) {
          // ligne droite devant : tangente à s+25 et s+70 proches du cap actuel
          const L = centerlineLength(course);
          sample(course, Math.min(s + 25, L), _p1, _t1);
          const x1 = _t1.x;
          const z1 = _t1.z;
          sample(course, Math.min(s + 70, L), _p1, _t1);
          const straight = x1 * _t1.x + z1 * _t1.z > 0.985 && _fwd.x * x1 + _fwd.z * z1 > 0.97;
          // pas juste avant un virage serré / une porte très excentrée : ligne droite suffisante
          ok = straight;
        }
      } else if (item === 'missile') {
        if (racers) {
          for (let i = 0; i < racers.length; i++) {
            const o = racers[i];
            if (!o || o === racer || o.finished || o.inVortex || !o.progress) continue;
            const d = o.progress.s - s;
            if (d > 5 && d < 120) {
              ok = true;
              break;
            }
          }
        }
      } else {
        ok = true;
      }
      // objet gardé trop longtemps : on finit par l'utiliser si la situation le permet
      const rate = course.level && typeof course.level.itemUseRate === 'number' ? course.level.itemUseRate : 0.5;
      let p = clamp(rate * (0.3 + 0.9 * this.skill), 0.04, 1);
      if (this._itemHeldT > 20) p = Math.max(p, 0.5);
      if (ok && this._rand() < p) {
        items.use(racer, racers);
        this.itemUses++;
        if (racer.item != null) this._itemCooldown = 1.5; // l'usage a échoué : on réessaie plus tard
      }
    }

    // Sélection (une fois par cible, selon skill) puis poursuite de la cible choisie la plus proche.
    // Sources : TT.Course.pickups (bonus | missile | mushroom) ou, à défaut, TT.Course.bonuses ; puis boostPads.
    _choosePickups(course, racer, px, pz, fx, fz) {
      this._bx = undefined;
      this._bestAlong = 1e9;
      const hasItem = racer.item != null;
      const list = AI.USE_ITEMS ? course.pickups || course.bonuses : null; // pickups réservés au joueur
      if (list) {
        const pBonus = 0.1 + 0.3 * this.skill; // les IA laissent souvent les bonus au joueur
        const pItem = 0.3 + 0.35 * this.skill; // objets : modéré
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          if (!b || !b.position) continue;
          const type = b.type || 'bonus';
          const usable = b.active !== false && (type === 'bonus' || (!hasItem && (type === 'missile' || type === 'mushroom')));
          this._considerTarget(this._bonusPick, i, b.position, usable, type === 'bonus' ? pBonus : pItem, 25, px, pz, fx, fz);
        }
      }
      const pads = course.boostPads;
      if (pads) {
        const D = this.diff;
        const pPad = D && D.pad ? 1 : 0.25 + 0.5 * this.skill; // Dur / Très dur : tous les pads sur la ligne
        const padLat = D && D.pad ? 13 : 10;
        for (let i = 0; i < pads.length; i++) {
          const b = pads[i];
          if (!b || !b.position) continue;
          this._considerTarget(this._padPick, i, b.position, true, pPad, padLat, px, pz, fx, fz);
        }
      }
    }

    _considerTarget(pick, i, pos, usable, prob, maxLat, px, pz, fx, fz) {
      if (!usable) {
        pick[i] = 0;
        return;
      }
      const dx = pos.x - px;
      const dz = pos.z - pz;
      const along = dx * fx + dz * fz;
      const lat = dx * -fz + dz * fx;
      if (along > 70 || along < -5) {
        pick[i] = 0; // hors de portée : nouvelle décision possible plus tard
        return;
      }
      const inRange = along > 2 && along < 40 && lat < maxLat && lat > -maxLat;
      if (!inRange) {
        if (along <= 2 && pick[i] === 1) pick[i] = -1; // raté / dépassé : on reprend la ligne
        return;
      }
      if (!pick[i]) pick[i] = this._rand() < prob ? 1 : -1;
      if (pick[i] === 1 && along < this._bestAlong) {
        this._bestAlong = along;
        this._bx = pos.x;
        this._bz = pos.z;
      }
    }

    // biais de cap (rad) vers la ligne du joueur quand il est 3–22 m derrière, à moins de 7 m de côté (≤ ~0.1 rad)
    _block(racers, s, lateral) {
      if (!racers) return 0;
      for (let i = 0; i < racers.length; i++) {
        const o = racers[i];
        if (!o || !o.isPlayer || o.finished || o.inVortex || !o.progress || !isFinite(o.progress.s)) continue;
        const d = s - o.progress.s;
        const dl = (o.progress.lateral || 0) - lateral; // + = le joueur est à notre droite
        if (d < 3 || d > 22 || dl > 7 || dl < -7) return 0;
        return Math.atan2(clamp(dl, -2.5, 2.5) * smooth(22, 10, d), 25);
      }
      return 0;
    }

    _avoidAll(px, pz, fx, fz, speed, racers, withOthers) {
      const course = TT.Course;
      const skill = this.skill;
      const side = this.dodgeLat > 0.5 ? -1 : this.dodgeLat < -0.5 ? 1 : this.dodgeSide;

      const sharks = course.sharks;
      if (sharks) {
        const ahead = 8 + 6 * skill + 0.4 * speed;
        const w = 0.75 + 0.25 * skill;
        for (let i = 0; i < sharks.length; i++) {
          const sh = sharks[i];
          if (!sh || !sh.position) continue;
          this._avoidDisc(px, pz, fx, fz, sh.position.x, sh.position.z, sh.radius || 2, 3.5, ahead, w, side);
        }
      }
      const boats = course.boats;
      if (boats) {
        const ahead = 8 + 6 * skill + (course.isSlide && course.isSlide() ? 1.1 : 0.4) * speed;
        for (let i = 0; i < boats.length; i++) {
          const bt = boats[i];
          if (!bt || !bt.position) continue;
          this._avoidDisc(px, pz, fx, fz, bt.position.x, bt.position.z, bt.radius || 2.5, 3, ahead, 0.9, side);
        }
      }
      const obs = course.obstacles;
      if (obs) {
        const ahead = 14 + 0.9 * speed;
        for (let i = 0; i < obs.length; i++) {
          const o = obs[i];
          this._avoidDisc(px, pz, fx, fz, o.x, o.z, o.r, 6.5, ahead, 1.3, side);
        }
      }
      const wps = course.whirlpools;
      if (wps) {
        const ahead = 14 + 0.7 * speed;
        for (let i = 0; i < wps.length; i++) {
          const w = wps[i];
          this._avoidDisc(px, pz, fx, fz, w.x, w.z, w.radius * 0.8, 4, ahead, 0.8, side);
        }
      }
      if (withOthers && racers) {
        const ag = this.aggression;
        const margin = lerp(2.2, 0.6, ag);
        const weight = lerp(1, 0.35, ag);
        const ahead = 10 + 0.3 * speed;
        for (let i = 0; i < racers.length; i++) {
          const o = racers[i];
          if (!o || o === this.racer || !o.ski || o.inVortex) continue;
          const op = o.ski.position;
          this._avoidDisc(px, pz, fx, fz, op.x, op.z, 1.4, margin, ahead, weight, (i & 1) ? 1 : -1);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Élastique selon la difficulté (TT.Difficulty.params()) : IA devant le joueur → un peu plus lentes (Très dur : jamais) ;
  // IA derrière → plus rapides. speedScale converge doucement vers base + élastique.
  // Peloton (niveau 10, tubes) : dans un tube on ne voit que devant soi ; chaque IA vise donc un écart au joueur selon
  // sa place (m, + = devant) : il y a toujours du monde à voir et à doubler. Sur les derniers 18 %, les écarts visés
  // reculent de `end` et l'aide s'efface : la victoire reste jouable.
  const PACK = {
    normal: { slots: [44, 26, 12, -5, -18], lo: 0.78, hi: 1.16, end: 62 },
    dur: { slots: [54, 36, 20, 6, -10], lo: 0.84, hi: 1.2, end: 34 },
    tresdur: { slots: [64, 44, 28, 14, 0], lo: 0.9, hi: 1.24, end: 26 },
  };
  function packScale(racers, player, r, base, D, pS) {
    const K = PACK[TT.Difficulty.get()] || PACK.normal;
    const s = r.progress.s;
    let n = 0; // IA devant celle-ci
    for (let i = 0; i < racers.length; i++) {
      const q = racers[i];
      if (q && q !== r && q !== player && q.ai && q.progress && q.progress.s > s) n++;
    }
    const fin = TT.Course.finishS || 1e9;
    const e = smooth(0.82 * fin, 0.97 * fin, pS);
    const want = K.slots[Math.min(n, K.slots.length - 1)] - K.end * e;
    const hi = K.hi + (D.hi - K.hi) * e;
    return clamp(base + (want - (s - pS)) * 0.011, K.lo, hi);
  }
  AI.rubberBand = function (racers, player) {
    if (!racers) return;
    const pack = !!(TT.Course && TT.Course.isTube && TT.Course.isTube());
    const pS = player && player.progress && isFinite(player.progress.s) ? player.progress.s : null;
    const playerDone = !!(player && (player.finished || player.inVortex));
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      const ai = r && r.ai;
      if (!ai || r === player || r.isPlayer || ai.ref) continue;
      const D = ai.diff || TT.Difficulty.params();
      let rub = 0;
      if (pS !== null && !playerDone && r.progress && isFinite(r.progress.s)) {
        const d = r.progress.s - pS; // + = l'IA est devant le joueur
        if (d > 0) rub = D.ahead > 0 ? -D.ahead * smooth(D.a0, D.a1, d) : 0;
        else rub = D.behind * smooth(D.b0, D.b1, -d);
      }
      const base = typeof ai.baseScale === 'number' ? ai.baseScale : 1;
      const target = pack && pS !== null && !playerDone && r.progress && isFinite(r.progress.s)
        ? packScale(racers, player, r, base, D, pS)
        : clamp(base + rub, D.lo, D.hi);
      ai.rubber = rub;
      ai.speedScale = lerp(typeof ai.speedScale === 'number' ? ai.speedScale : base, target, 0.04);
    }
  };

  // 5 IA échelonnées (du plus faible au plus fort).
  AI.defaults = [
    { skill: 0.55, aggression: 0.2, seed: 101 },
    { skill: 0.65, aggression: 0.5, seed: 202 },
    { skill: 0.75, aggression: 0.3, seed: 303 },
    { skill: 0.85, aggression: 0.7, seed: 404 },
    { skill: 0.95, aggression: 0.5, seed: 505 },
  ];

  // Les pickups (bonus, missile, champignon) sont réservés au joueur : les IA ne les visent ni ne les utilisent.
  // Mettre à true pour réactiver la poursuite des pickups et l'usage d'objets par les IA.
  AI.USE_ITEMS = false;

  AI.Driver = Driver;
})();
