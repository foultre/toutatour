// TOUTATOUR — marche, saut, créatures et repas du niveau 8.
// Cap du jeu : yaw 0 regarde (0,0,-1). Avant = (-sin yaw, -cos yaw).
// steer > 0 (droite) diminue le yaw, comme la nage. Le pilote a l'avant local −Z
// (quaternion = rotation Y = yaw). Les modèles KaraounArt ont l'avant +Z :
// rotation.y = atan2(dx, dz).
//
// models.js n'expose pas de pose debout (setPose = assis, pieds vers y≈-0.1).
// standPose relève les hanches à la longueur des jambes et résout l'IK sur
// userData.parts / userData.rig. Une setWalkPose({phase, speed, air, slide})
// dans models.js rendrait ce bloc inutile.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const V3 = THREE.Vector3;
  const TAU = Math.PI * 2;
  const G = 18;
  const JUMP_V = 9.5; // √(2 g · 2,5) ≈ 2,5 m
  const WALK = 4.5;
  const SPRINT = 13.9; // 50 km/h
  const SPRINT_ACC = SPRINT / 1.2;
  const BACK = 2.2;
  const SLOPE = Math.cos(35 * Math.PI / 180);
  const AX_Y = new V3(0, 1, 0);

  const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3(), _p = new V3();
  const _n = new V3(), _hand = new V3(), _dir = new V3();
  const _ikD = new V3(), _ikP = new V3();
  const _rx = new V3(), _rz = new V3(), _rm = new THREE.Matrix4(), _bm = new THREE.Matrix4();
  const _smp = { height: 0, normal: new V3(0, 1, 0), velocity: new V3(), slide: 0 };
  const _lc = { nx: 0, nz: 0, pen: 0 };
  const _hit = { x: 0, z: 0 };
  // Grille 16 m (karaoun.js au build, ou ici une fois si le monde n'en a pas). Requêtes sans allocation.
  const DISC_CELL = 16, DISC_B = 1048576, DISC_MARGIN = 1.6;
  let _qstamp = 1;
  let _qx = 0, _qz = 0, _qFeet = 0, _qPrev = 0, _qVy = 0, _qG = 0, _qRad = 0, _qBest = 0;
  let _qSki = null;

  function discKey(ix, iz) { return (ix + DISC_B) * (DISC_B * 2) + (iz + DISC_B); }
  function indexDiscs(items, margin) {
    const cell = DISC_CELL, map = new Map(), list = items || [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!it) continue;
      const rad = (it.r || 0) + margin;
      const x0 = Math.floor((it.x - rad) / cell), x1 = Math.floor((it.x + rad) / cell);
      const z0 = Math.floor((it.z - rad) / cell), z1 = Math.floor((it.z + rad) / cell);
      for (let ix = x0; ix <= x1; ix++) {
        const row = (ix + DISC_B) * (DISC_B * 2);
        for (let iz = z0; iz <= z1; iz++) {
          const k = row + (iz + DISC_B);
          let bucket = map.get(k);
          if (!bucket) map.set(k, bucket = []);
          bucket.push(it);
        }
      }
    }
    return { cell: cell, map: map };
  }
  function ensureGrids(W) {
    if (!W) return;
    if (!W.solidGrid) W.solidGrid = indexDiscs(W.solids, DISC_MARGIN);
    if (!W.platGrid) W.platGrid = indexDiscs(W.platforms, DISC_MARGIN);
  }
  function eachNear(grid, x, z, fn) {
    if (!grid || !grid.map) return false;
    const cell = grid.cell || DISC_CELL;
    const ix = Math.floor(x / cell), iz = Math.floor(z / cell);
    const stamp = ++_qstamp;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const b = grid.map.get(discKey(ix + dx, iz + dz));
        if (!b) continue;
        for (let i = 0; i < b.length; i++) {
          const it = b[i];
          if (!it || it._q === stamp) continue;
          it._q = stamp;
          fn(it);
        }
      }
    }
    return true;
  }
  function soleDrop(ft) {
    const ud = ft.userData;
    if (ud.sole != null) return ud.sole;
    const g = ft.geometry;
    if (!g) { ud.sole = -0.09; return ud.sole; }
    if (!g.boundingBox) g.computeBoundingBox();
    ud.sole = g.boundingBox.min.y * (ft.scale.y || 1);
    return ud.sole;
  }

  let world = null;
  let root = null;
  let actors = [];
  let foods = [];
  let rider = null;
  let active = false;
  let x = 0, y = 0, z = 0, yaw = 0, vx = 0, vz = 0, vy = 0;
  let grounded = true, sliding = false, wantSwim = false, onPlat = false;
  let jumpReq = false, phase = 0, squash = 0, slideHold = 0, dustT = 0, sprintK = 0;
  let eatT = 0, eatKind = null, foodMesh = null, bites = 0;
  let promptId = null;
  let nearTree = null;
  let welcome = null;
  const _spawnLook = [];

  const LINES = {
    rajotour: [
      'Bonjour, comment ça va ?',
      'Coucou ! Tu veux jouer avec moi ?',
      'Il fait beau aujourd’hui !',
      'T’as vu le bateau pirate ?',
      'Va goûter les sucettes là-bas !',
      'On fait la course jusqu’à l’arbre ?',
    ],
    larwai: [
      'Coucou ! Tu veux jouer avec moi ?',
      'Bonjour, comment ça va ?',
      'L’eau est toute chaude, viens !',
      'T’as vu le bateau pirate ?',
      'Il fait beau aujourd’hui !',
      'J’aime bien quand tu sautes.',
    ],
    rojar: [
      'Va goûter les sucettes là-bas !',
      'Bonjour, comment ça va ?',
      'Il fait beau aujourd’hui !',
      'Le toboggan est trop bien !',
      'Coucou ! Tu veux jouer avec moi ?',
      'T’as vu le bateau pirate ?',
    ],
    bouboule: [
      'Coucou ! Tu veux jouer avec moi ?',
      'Bonjour, comment ça va ?',
      'Il fait beau aujourd’hui !',
      'Hop hop hop !',
      'Va goûter les sucettes là-bas !',
      'T’as vu le bateau pirate ?',
    ],
    parasol: [
      'SALUT MONSTRE !',
      'Hé, le monstre ! Par ici !',
      'Tu veux mon ombre ? Elle est grande !',
      'SALUT MONSTRE ! Encore toi !',
      'Pose-toi, le sable est chaud.',
    ],
  };
  const BELLY = 'Ho, pourquoi t’as des petits bras et un gros ventre ?';
  const FOOD_NAME = { sucette: 'sucette', viande: 'viande', burger: 'burger' };
  const MIAM = ['Miam !', 'Mmmh !', 'Miam miam !'];

  function hypot(a, b) { return Math.sqrt(a * a + b * b); }
  function wrap(a) {
    a = (a + Math.PI) % TAU;
    if (a < 0) a += TAU;
    return a - Math.PI;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function solveIK(a, target, l1, l2, pole, outMid, outEnd) {
    _ikD.subVectors(target, a);
    let dist = _ikD.length();
    if (dist < 1e-6) { _ikD.set(0, -1, 0); dist = 1e-6; } else _ikD.divideScalar(dist);
    dist = clamp(dist, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
    const xk = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - xk * xk));
    _ikP.copy(pole).addScaledVector(_ikD, -pole.dot(_ikD));
    if (_ikP.lengthSq() < 1e-8) _ikP.set(0, 0, -1);
    _ikP.normalize();
    outMid.copy(a).addScaledVector(_ikD, xk).addScaledVector(_ikP, h);
    outEnd.copy(a).addScaledVector(_ikD, dist);
  }
  function placeSeg(mesh, a, b) {
    mesh.position.copy(a);
    _dir.subVectors(b, a);
    if (_dir.lengthSq() < 1e-10) _dir.set(0, 1, 0); else _dir.normalize();
    mesh.quaternion.setFromUnitVectors(AX_Y, _dir);
  }
  function placeSegRoll(mesh, a, b, away, pole) {
    mesh.position.copy(a);
    _dir.subVectors(b, a);
    if (_dir.lengthSq() < 1e-10) _dir.set(0, 1, 0); else _dir.normalize();
    _rx.subVectors(a, away).addScaledVector(_dir, -_rx.dot(_dir));
    if (_rx.lengthSq() < 1e-6) _rx.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
    if (_rx.lengthSq() < 1e-10) { mesh.quaternion.setFromUnitVectors(AX_Y, _dir); return; }
    _rx.normalize();
    _rz.crossVectors(_rx, _dir);
    mesh.quaternion.setFromRotationMatrix(_rm.makeBasis(_rx, _dir, _rz));
  }

  // Pose debout / marche / saut / glissade. Repère du pilote, origine aux pieds.
  function standPose(rd, ph, spd, air, sit, hold, rush) {
    const ud = rd.userData || {};
    const parts = ud.parts, R = ud.rig;
    if (!parts || !parts.hips || !parts.legs) {
      rd.position.y += Math.sin(ph) * 0.03;
      return;
    }
    const bones = (R.leg1 || 0.25) + (R.leg2 || 0.23);
    const leg = bones * (R.legReach || 1);
    const arm1 = R.arm1 || 0.29, arm2 = R.arm2 || 0.27;
    const hip = R.hip || [0.11, -0.01, -0.01];
    const sh = R.shoulder || [0.195, 0.305, 0];
    const rushK = rush || 0;
    const swing = Math.sin(ph) * (0.22 + 0.32 * Math.min(spd, 1.2) + 0.62 * rushK);
    const lift = Math.max(0, Math.sin(ph)) * (0.06 + 0.08 * rushK) * Math.min(spd, 1.4);
    const hips = parts.hips, body = parts.body, neck = parts.neck;
    // Semelle sur y = 0 (origine du pilote = sol). La bbox locale du pied diffère selon le rig.
    let plant = 0.02;
    if (!sit && parts.feet && parts.feet.length) {
      const drop = soleDrop(parts.feet[0]);
      if (drop < 0) plant = clamp(-drop, 0.02, 0.4);
    }
    // solveIK s'arrête à leg1+leg2. legReach > 1 (Malo) plaçait les hanches hors de portée : semelle en l'air.
    let hipY = sit ? leg * 0.62 : leg * 0.98 + (plant - 0.02) + lift + (air > 0.2 ? -0.04 : 0);
    if (!sit) {
      const horiz = Math.hypot(Math.abs(0.1 - Math.abs(hip[0])), Math.abs(hip[2] || 0) + 0.16);
      const maxDrop = Math.sqrt(Math.max(0, bones * bones * 0.96 - horiz * horiz));
      const maxHip = maxDrop - (hip[1] || 0) + plant;
      if (hipY > maxHip) hipY = maxHip;
    }
    hips.position.set(0, hipY, sit ? -0.06 : 0);
    hips.rotation.set(sit ? 0.7 : 0, 0, 0);
    hips.updateMatrix();
    body.rotation.set(sit ? 0.35 : (air > 0.3 ? -0.28 : 0.04 + 0.28 * rushK), 0, rushK * Math.sin(ph) * 0.06);
    body.updateMatrix();
    if (neck) neck.rotation.set(sit ? -0.25 : 0.08, 0, 0);
    const roll = !!R.roll;
    for (let i = 0; i < parts.legs.length; i++) {
      const l = parts.legs[i], s = l.side;
      _a.set(s * hip[0], hip[1], hip[2]).applyMatrix4(hips.matrix);
      const stepZ = sit ? 0.18 : -swing * s;
      const stepY = sit ? 0.12 : plant + (s * swing < 0 ? lift : 0);
      _b.set(s * 0.1, stepY, stepZ);
      if (!sit) {
        // Le pas vise plus loin que les os : sans ça, l'IK s'arrête en l'air et la semelle flotte.
        const l1 = R.leg1 || 0.25, l2 = R.leg2 || 0.23, maxLen = (l1 + l2) * 0.975;
        const dx = _b.x - _a.x, dy = _b.y - _a.y, dz = _b.z - _a.z;
        const horiz = Math.hypot(dx, dz);
        const room = Math.sqrt(Math.max(0, maxLen * maxLen - dy * dy));
        if (horiz > room && horiz > 1e-6) {
          const sc = room / horiz;
          _b.x = _a.x + dx * sc;
          _b.z = _a.z + dz * sc;
        }
      }
      _p.set(s * 0.35, 0.15, sit ? 0.2 : -0.85);
      solveIK(_a, _b, R.leg1 || 0.25, R.leg2 || 0.23, _p, _c, _d);
      if (roll) { placeSegRoll(l.th, _a, _c, _d, _p); placeSegRoll(l.sh, _c, _d, _a, _p); }
      else { placeSeg(l.th, _a, _c); placeSeg(l.sh, _c, _d); }
      if (parts.feet && parts.feet[i]) {
        const ft = parts.feet[i];
        ft.position.copy(_d);
        if (R.footYaw) ft.quaternion.setFromAxisAngle(AX_Y, -s * R.footYaw);
        else ft.quaternion.identity();
      }
    }
    _bm.multiplyMatrices(hips.matrix, body.matrix);
    for (let i = 0; i < parts.arms.length; i++) {
      const a = parts.arms[i], s = a.side;
      _a.set(s * sh[0], sh[1], sh[2]).applyMatrix4(_bm);
      const reach = hold && s > 0;
      _b.set(s * (reach ? 0.22 : 0.16), hipY * 0.45 + (air > 0.4 ? 0.25 : 0) + (reach ? 0.05 : 0), (reach ? -0.28 : 0.12) + (reach ? 0 : swing * s));
      _p.set(s * 0.8, 0.2, -0.4);
      solveIK(_a, _b, arm1, arm2, _p, _c, _d);
      if (roll) { placeSegRoll(a.up, _a, _c, _d, _p); placeSegRoll(a.lo, _c, _d, _a, _p); }
      else { placeSeg(a.up, _a, _c); placeSeg(a.lo, _c, _d); }
      if (s > 0) _hand.copy(_d);
    }
  }

  function sfx(name) {
    try { if (TT.Audio && TT.Audio.sfx) TT.Audio.sfx(name); } catch (e) {}
  }

  function mesh(geo, color) {
    if (TT.toonMesh) return TT.toonMesh(geo, color, 0.035);
    return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: color }));
  }

  function platVisit(p) {
    if (!p) return;
    const dx = _qx - p.x, dz = _qz - p.z, rr = (p.r || 1);
    if (dx * dx + dz * dz > rr * rr) return;
    const top = p.y;
    const falling = _qVy <= 0.35 && _qPrev >= top - 0.2 && _qFeet <= top + 0.45;
    const standing = Math.abs(_qFeet - top) < 0.28 && _qVy <= 0.6;
    if ((falling || standing) && top >= _qG - 0.05) { _qG = top; onPlat = true; }
  }
  function support(px, pz, feetY, prevY, vyNow) {
    let g = world && world.heightAt ? world.heightAt(px, pz) : 0;
    if (!(g > -20 && g < 400)) g = 0;
    onPlat = false;
    _qx = px; _qz = pz; _qFeet = feetY; _qPrev = prevY; _qVy = vyNow; _qG = g;
    const grid = world && world.platGrid;
    if (grid) eachNear(grid, px, pz, platVisit);
    else {
      const plats = world && world.platforms;
      if (plats) for (let i = 0; i < plats.length; i++) platVisit(plats[i]);
    }
    return _qG;
  }

  function repelVisit(s) {
    if (!s || _qFeet + 1.05 > (s.top == null ? 99 : s.top)) return;
    const dx = _qx - s.x, dz = _qz - s.z;
    const rr = (s.r || 0.4) + _qRad;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr) return;
    const d = Math.sqrt(d2) || 1e-3;
    _qx = s.x + (dx / d) * rr;
    _qz = s.z + (dz / d) * rr;
  }
  function pushSolids(px, pz, feetY, rad) {
    const grid = world && world.solidGrid;
    const solids = world && world.solids;
    if (!grid && !solids) { _hit.x = px; _hit.z = pz; return _hit; }
    _qx = px; _qz = pz; _qFeet = feetY; _qRad = rad;
    for (let pass = 0; pass < 2; pass++) {
      if (grid) eachNear(grid, _qx, _qz, repelVisit);
      else for (let i = 0; i < solids.length; i++) repelVisit(solids[i]);
    }
    _hit.x = _qx; _hit.z = _qz;
    return _hit;
  }

  function claim(px, pz, py) {
    const prov = TT.Water && TT.Water.surfaceProvider;
    if (typeof prov !== 'function') return false;
    _smp.slide = 0;
    try { return !!prov(px, pz, _smp, TT.Water.time || 0, py); } catch (e) { return false; }
  }

  function pickLine(kind) {
    if (Math.random() < 0.14) return BELLY;
    if (kind === 'parasol' && Math.random() < 0.45) return 'SALUT MONSTRE !';
    const bank = LINES[kind] || LINES.rajotour;
    return bank[(Math.random() * bank.length) | 0];
  }

  function artOrStub(kind, x0, z0, wander) {
    let art = null;
    if (TT.KaraounArt && TT.KaraounArt.create) {
      try { art = TT.KaraounArt.create(kind, { seed: (x0 * 13 + z0 * 7) | 0 }); } catch (e) { art = null; }
    }
    if (!art) art = stubActor(kind);
    const g = art.group;
    g.position.set(x0, world && world.heightAt ? world.heightAt(x0, z0) : 0, z0);
    g.userData.mouth = art.mouth || g;
    g.userData.kind = kind;
    if (root) root.add(g);
    const look = new V3();
    return { art: art, group: g, kind: kind, hx: x0, hz: z0, wander: wander || 0, tx: x0, tz: z0, spd: 0, look: look, pause: 0 };
  }

  function stubActor(kind) {
    const g = new THREE.Group();
    g.name = 'stub_' + kind;
    const tree = kind === 'sucettier' || kind === 'arbre_viande' || kind === 'arbre_burger';
    const col = kind === 'parasol' ? 0xf25c8a : kind === 'sucettier' ? 0xff5fa2 : kind === 'arbre_viande' ? 0xc4493a : kind === 'arbre_burger' ? 0xe0a030 : 0x7ad0ff;
    if (tree) {
      g.add(mesh(new THREE.CylinderGeometry(0.22, 0.32, 3.2, 6), 0x8a5a32));
      const top = mesh(new THREE.SphereGeometry(1.1, 8, 6), col);
      top.position.y = 3.3;
      g.add(top);
    } else if (kind === 'parasol') {
      const pole = mesh(new THREE.CylinderGeometry(0.06, 0.08, 2.2, 5), 0xf4efe4);
      pole.position.y = 1.1;
      g.add(pole);
      const cap = mesh(new THREE.ConeGeometry(1.3, 0.45, 8), col);
      cap.position.y = 2.3;
      g.add(cap);
    } else {
      const box = mesh(new THREE.BoxGeometry(0.7, 0.9, 0.55), col);
      box.position.y = 0.55;
      g.add(box);
    }
    const mouth = new THREE.Object3D();
    mouth.position.set(0, tree ? 3.4 : kind === 'parasol' ? 2.2 : 0.85, 0.4);
    g.add(mouth);
    const st = { left: tree ? 3 : 0, wait: 0 };
    const o = {
      kind: kind, group: g, height: tree ? 4.2 : 1.3, radius: 0.5, mouth: mouth,
      headTop: new V3(0, tree ? 4 : 1.2, 0),
      update: function (dt) {
        if (!tree) return;
        if (st.left < 3) { st.wait -= dt; if (st.wait <= 0) st.left = 3; }
      },
      dispose: function () { if (g.parent) g.parent.remove(g); },
    };
    if (tree) {
      o.fruitKind = kind === 'sucettier' ? 'sucette' : kind === 'arbre_viande' ? 'viande' : 'burger';
      Object.defineProperty(o, 'fruitsLeft', { get: function () { return st.left; } });
      o.takeFruit = function () {
        if (st.left <= 0) return null;
        st.left--;
        st.wait = 20;
        return { kind: o.fruitKind };
      };
    }
    return o;
  }

  function stubFood(kind) {
    const g = new THREE.Group();
    g.name = 'food_' + kind;
    const col = kind === 'viande' ? 0xd45a4a : kind === 'burger' ? 0xf0b429 : 0xff6fae;
    const m = mesh(kind === 'sucette' ? new THREE.SphereGeometry(0.07, 8, 6) : new THREE.BoxGeometry(0.12, 0.08, 0.1), col);
    if (kind === 'sucette') {
      const stick = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 4), 0xf4efe4);
      stick.position.y = -0.08;
      g.add(stick);
    }
    g.add(m);
    return g;
  }

  function dropFood() {
    if (foodMesh && foodMesh.parent) foodMesh.parent.remove(foodMesh);
    foodMesh = null;
    eatT = 0;
    eatKind = null;
    bites = 0;
  }

  function holdFood(kind) {
    dropFood();
    let m = null;
    if (TT.KaraounArt && TT.KaraounArt.createFood) {
      try { m = TT.KaraounArt.createFood(kind); } catch (e) { m = null; }
    }
    if (!m) m = stubFood(kind);
    foodMesh = m;
    eatKind = kind;
    eatT = 0;
    bites = 0;
    if (rider) rider.add(m);
  }

  function tickEat(dt) {
    if (!foodMesh) return;
    eatT += dt;
    const k = clamp(eatT / 2.6, 0, 1);
    const sc = 1 - k * 0.85;
    foodMesh.scale.setScalar(Math.max(0.08, sc));
    foodMesh.position.copy(_hand);
    foodMesh.rotation.z = Math.sin(eatT * 9) * 0.3;
    const biteAt = [0.55, 1.35, 2.15];
    if (bites < 3 && eatT >= biteAt[bites]) {
      bites++;
      sfx('miam');
      if (TT.FX && TT.FX.sparkle && rider) {
        rider.localToWorld(_a.copy(_hand));
        TT.FX.sparkle(_a, 0xffe08a);
      }
      if (TT.Talk && rider) TT.Talk.say(rider, MIAM[(bites - 1) % MIAM.length], { force: bites === 1 });
    }
    if (eatT >= 2.7) dropFood();
  }

  function aboveVisit(p) {
    if (!p) return;
    const dx = _qx - p.x, dz = _qz - p.z, rr = (p.r || 1) + 0.35;
    if (dx * dx + dz * dz > rr * rr) return;
    const dy = p.y - _qFeet;
    if (dy > 0.4 && dy < 8.3 && dy > _qBest) _qBest = dy;
  }
  function platformAbove(px, pz, feetY) {
    _qBest = 0; _qx = px; _qz = pz; _qFeet = feetY;
    const grid = world && world.platGrid;
    if (grid) eachNear(grid, px, pz, aboveVisit);
    else {
      const plats = world && world.platforms;
      if (plats) for (let i = 0; i < plats.length; i++) aboveVisit(plats[i]);
    }
    return _qBest;
  }

  function lineOf(kind) { return pickLine(kind); }

  // --- monde de remplacement (seulement si TT.Karaoun est absent) ---
  function stubWorld(scene) {
    const group = new THREE.Group();
    group.name = 'TT.KaraounStub';
    const geos = [];
    function add(m) { geos.push(m.geometry); group.add(m); return m; }
    const cone = new THREE.ConeGeometry(68, 11, 28);
    cone.translate(0, 5.5, 0);
    add(mesh(cone, 0x7dcc6a));
    const nubG = new THREE.ConeGeometry(8, 6, 10);
    nubG.translate(0, 3, 0);
    const nub = add(mesh(nubG, 0x68b85a));
    nub.position.set(0, 11 * (1 - 18 / 68), -18);
    const sand = new THREE.RingGeometry(64, 74, 28);
    sand.rotateX(-Math.PI / 2);
    add(mesh(sand, 0xf0d7a2));

    function heightAt(px, pz) {
      const r = Math.hypot(px, pz);
      let h = r < 68 ? 11 * (1 - r / 68) : -4;
      const nr = Math.hypot(px, pz + 18);
      if (nr < 8) h += 6 * (1 - nr / 8);
      return h;
    }
    function normalAt(px, pz, out) {
      const e = 1.2;
      const gx = (heightAt(px + e, pz) - heightAt(px - e, pz)) / (2 * e);
      const gz = (heightAt(px, pz + e) - heightAt(px, pz - e)) / (2 * e);
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      const o = out || _n;
      o.set(-gx * inv, inv, -gz * inv);
      return o;
    }
    const shore = 67.2;
    function landContact(px, pz, rad) {
      rad = rad > 0 ? rad : 1.2;
      const r = Math.hypot(px, pz) || 1e-3;
      if (r >= shore) return null;
      _lc.pen = shore - r;
      _lc.nx = px / r;
      _lc.nz = pz / r;
      return _lc;
    }
    // toboggan court : plage → bosse → mer. yHint ignore le canal quand on est loin en dessous.
    const slidePts = [[22, 0.15, 72], [22, 4.2, 50], [32, 2.2, 38], [42, 0.15, 28]];
    function slideAt(px, pz, out, yHint) {
      let best = 1e9, bx = 0, bz = 0, by = 0, tx = 0, tz = 0, ty = 0;
      for (let i = 0; i < slidePts.length - 1; i++) {
        const a = slidePts[i], b = slidePts[i + 1];
        const abx = b[0] - a[0], abz = b[2] - a[2];
        const L2 = abx * abx + abz * abz || 1;
        let u = ((px - a[0]) * abx + (pz - a[2]) * abz) / L2;
        u = clamp(u, 0, 1);
        const qx = a[0] + abx * u, qz = a[2] + abz * u, qy = a[1] + (b[1] - a[1]) * u;
        const dx = px - qx, dz = pz - qz, d2 = dx * dx + dz * dz;
        if (d2 < best) { best = d2; bx = qx; bz = qz; by = qy; tx = abx; tz = abz; ty = b[1] - a[1]; }
      }
      if (best > 4.2 * 4.2) return false;
      if (yHint != null && yHint < by - 1.35) return false;
      out.height = by;
      const lh = Math.hypot(tx, tz) || 1;
      const nx = -tz / lh, nz = tx / lh;
      const gy = ty / lh;
      const inv = 1 / Math.sqrt(nx * nx * 0 + 1 + gy * gy);
      if (out.normal) out.normal.set((-tx / lh) * gy * inv, inv, (-tz / lh) * gy * inv);
      const sp = 4 + clamp(-gy, 0, 1) * 8;
      if (out.velocity) out.velocity.set((tx / lh) * sp, 0, (tz / lh) * sp);
      out.slide = 1;
      return true;
    }
    // ruban visible
    const ribbon = new THREE.Group();
    for (let i = 0; i < slidePts.length - 1; i++) {
      const a = slidePts[i], b = slidePts[i + 1];
      const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const box = mesh(new THREE.BoxGeometry(6.4, 0.18, len), 0x3ec4e0);
      box.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      box.rotation.y = Math.atan2(b[0] - a[0], b[2] - a[2]);
      ribbon.add(box);
      geos.push(box.geometry);
    }
    group.add(ribbon);

    const trees = [[6, 55, 2.35], [-4, 52, 2.5], [8, 48, 2.2]];
    const solids = [], platforms = [];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const th = heightAt(t[0], t[1]);
      const trunk = mesh(new THREE.CylinderGeometry(0.45, 0.6, 2.1, 6), 0x8a5a32);
      trunk.position.set(t[0], th + 1.05, t[1]);
      add(trunk);
      const crown = mesh(new THREE.SphereGeometry(1.35, 8, 6), 0x3aaa58);
      const py = th + t[2];
      crown.position.set(t[0], py + 0.4, t[1]);
      add(crown);
      solids.push({ x: t[0], z: t[1], r: 0.55, top: py - 0.15 });
      platforms.push({ x: t[0], z: t[1], r: 1.25, y: py });
    }
    const spawns = {
      player: { x: 0, z: 62, yaw: 0 },
      ski: { x: 0, z: 71.5, yaw: 0 },
      creatures: [
        { kind: 'rajotour', x: -8, z: 56, wanderR: 6 },
        { kind: 'larwai', x: 9, z: 58, wanderR: 5 },
        { kind: 'bouboule', x: -3, z: 50, wanderR: 5 },
        { kind: 'rojar', x: 4, z: 46, wanderR: 5 },
      ],
      foodTrees: [
        { kind: 'sucettier', x: 12, z: 61 },
        { kind: 'arbre_viande', x: -14, z: 50 },
        { kind: 'arbre_burger', x: 16, z: 50 },
      ],
      parasols: [{ x: 6, z: 64 }],
    };
    // face au jet ski (avant du jeu = -Z quand yaw 0 ; le ski est en +Z)
    spawns.player.yaw = Math.atan2(-(spawns.ski.x - spawns.player.x), -(spawns.ski.z - spawns.player.z));
    spawns.ski.yaw = spawns.player.yaw;

    let prev = null;
    function provider(px, pz, out, t, yHint) { return slideAt(px, pz, out, yHint); }
    function bankFn(ski, out) {
      if (!ski || !ski.position) return false;
      const c = landContact(ski.position.x, ski.position.z, (ski.params && ski.params.islR) || 1.3);
      if (!c) return false;
      out.nx = c.nx; out.nz = c.nz; out.pen = c.pen;
      return true;
    }
    function installWater() {
      if (TT.Water && TT.Water.setSurfaceProvider) {
        if (!prev) prev = TT.Water.surfaceProvider || null;
        TT.Water.setSurfaceProvider(provider);
      }
      if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(bankFn);
    }
    function uninstallWater() {
      if (TT.Water && TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(prev || null);
      if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(null);
      prev = null;
    }
    if (scene) scene.add(group);
    return {
      heightAt: heightAt,
      normalAt: normalAt,
      waterAt: function () { return 0; },
      isLand: function (px, pz) { return heightAt(px, pz) > 0.05; },
      solids: solids,
      platforms: platforms,
      spawns: spawns,
      slides: [{ entry: { x: 22, z: 50, y: 4.2 }, exit: { x: 42, z: 28 }, name: 'stub' }],
      installWater: installWater,
      uninstallWater: uninstallWater,
      landContact: landContact,
      update: function () {},
      dispose: function () {
        uninstallWater();
        if (group.parent) group.parent.remove(group);
        for (let i = 0; i < geos.length; i++) geos[i].dispose();
      },
      islands: [{ id: 'stub', name: 'Île', cx: 0, cz: 0, R: 70, peak: 11 }],
      group: group,
    };
  }

  function unbind() {
    dropFood();
    active = false;
    rider = null;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      try { if (a.art && a.art.dispose) a.art.dispose(); } catch (e) {}
    }
    for (let i = 0; i < foods.length; i++) {
      try { if (foods[i].art && foods[i].art.dispose) foods[i].art.dispose(); } catch (e) {}
    }
    actors = [];
    foods = [];
    world = null;
    welcome = null;
    if (root && root.parent) root.parent.remove(root);
    root = null;
    promptId = null;
  }

  // Rapproche parasol, créatures et sucettier de la plage de départ. Une fois, pas le rendu du monde.
  // yaw : le perso regarde le large. Intérieur = (sin yaw, cos yaw). Rivage, à droite = (cos yaw, −sin yaw).
  function placeWelcome(px, pz, yaw, skiX, skiZ) {
    if (!world || !world.heightAt || !actors.length) return null;
    const ix = Math.sin(yaw), iz = Math.cos(yaw);
    const ax = Math.cos(yaw), az = -Math.sin(yaw);
    const taken = [];
    function apart(x, z, min) {
      if (Math.hypot(x - px, z - pz) < 5.5) return false;
      if (skiX != null && Math.hypot(x - skiX, z - skiZ) < 4.5) return false;
      for (let i = 0; i < taken.length; i++) {
        if (Math.hypot(x - taken[i][0], z - taken[i][1]) < min) return false;
      }
      return true;
    }
    function sample(x, z) {
      const h = world.heightAt(x, z);
      const w = world.waterAt ? world.waterAt(x, z) : null;
      const land = world.isLand ? !!world.isLand(x, z) : h > 0.05;
      return { h: h, w: w, land: land };
    }
    function blocked(x, z, h) {
      const grid = world.solidGrid;
      if (!grid) return false;
      let hit = false;
      eachNear(grid, x, z, (s) => {
        if (hit || !s) return;
        const dx = x - s.x, dz = z - s.z, rr = (s.r || 0.4) + 0.55;
        if (dx * dx + dz * dz >= rr * rr) return;
        const top = s.top == null ? h + 2 : s.top;
        if (top > h + 0.35) hit = true;
      });
      return hit;
    }
    function dry(x, z, hMax) {
      const q = sample(x, z);
      // isLand suffit : sur la plage waterAt vaut 0 et le sable est bas (h ≈ 0,05–0,3).
      if (!(q.land && isFinite(q.h) && q.h > 0.02 && q.h < hMax)) return false;
      if (blocked(x, z, q.h)) return false;
      return true;
    }
    function pathOk(x1, z1) {
      const n = Math.max(3, Math.ceil(Math.hypot(x1 - px, z1 - pz) / 5));
      let prev = world.heightAt(px, pz);
      for (let i = 1; i <= n; i++) {
        const t = i / n, x = px + (x1 - px) * t, z = pz + (z1 - pz) * t;
        const q = sample(x, z);
        if (!q.land || !isFinite(q.h) || q.h < -0.2 || q.h > 8) return false;
        if (Math.abs(q.h - prev) > 2.8) return false;
        prev = q.h;
      }
      return true;
    }
    function park(a, x, z, wander) {
      const h = world.heightAt(x, z);
      a.hx = x; a.hz = z; a.tx = x; a.tz = z;
      a.wander = wander;
      a.pause = 0;
      a.group.position.set(x, h > -2 ? h : 0, z);
      taken.push([x, z]);
    }
    function seek(dists, lats, hMax, minApart, needPath) {
      for (let di = 0; di < dists.length; di++) {
        for (let li = 0; li < lats.length; li++) {
          const x = px + ix * dists[di] + ax * lats[li];
          const z = pz + iz * dists[di] + az * lats[li];
          if (!dry(x, z, hMax) || !apart(x, z, minApart)) continue;
          if (needPath && !pathOk(x, z)) continue;
          if (Math.hypot(x - px, z - pz) > 58 && hMax > 1.2) continue;
          return { x: x, z: z };
        }
      }
      return null;
    }
    for (let i = 0; i < actors.length; i++) {
      const g = actors[i].group.position;
      if (actors[i].kind !== 'parasol' && Math.hypot(g.x - px, g.z - pz) < 60) taken.push([g.x, g.z]);
    }
    let para = null, paraD = 1e9;
    for (let i = 0; i < actors.length; i++) {
      if (actors[i].kind !== 'parasol') continue;
      const g = actors[i].group.position, d = Math.hypot(g.x - px, g.z - pz);
      if (d < paraD) { paraD = d; para = actors[i]; }
    }
    const paraLats = [12, -12, 16, -16, 8, -8, 20, -20, 24, -24];
    const paraSpot = para && (seek([4, 6, 8, 3, 10], paraLats, 1.2, 6, false) || seek([5, 9, 14], paraLats, 2.4, 6, false));
    if (para && paraSpot) park(para, paraSpot.x, paraSpot.z, 0);
    const outside = [];
    let inside = 0;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.kind === 'parasol') continue;
      const g = a.group.position, d = Math.hypot(g.x - px, g.z - pz);
      if (d < 60) inside++;
      else outside.push({ a: a, d: d });
    }
    outside.sort((a, b) => a.d - b.d);
    const creSpots = [];
    const creDists = [26, 38, 50, 32, 44];
    const creLats = [0, 12, -12, 18, -18, 8, -8];
    for (let n = 0; n < outside.length && inside < 3; n++) {
      const spot = seek(creDists, creLats, 3.5, 8, true) || seek(creDists, creLats, 4.5, 7, false);
      if (!spot) break;
      park(outside[n].a, spot.x, spot.z, Math.min(outside[n].a.wander || 6, 6));
      creSpots.push({ k: outside[n].a.kind, x: +spot.x.toFixed(1), z: +spot.z.toFixed(1), d: +Math.hypot(spot.x - px, spot.z - pz).toFixed(1) });
      inside++;
    }
    let food = null, foodD = 1e9;
    for (let i = 0; i < foods.length; i++) {
      const f = foods[i];
      const kind = (f.art && f.art.fruitKind) || f.kind || '';
      if (kind !== 'sucette' && f.kind !== 'sucettier') continue;
      const g = f.group.position, d = Math.hypot(g.x - px, g.z - pz);
      if (d < foodD) { foodD = d; food = f; }
    }
    let foodSpot = null;
    if (food && foodD > 150) {
      foodSpot = seek([52, 58, 64, 46, 70], [0, 10, -10, 18, -18, 6, -6], 2.8, 8, true);
      if (foodSpot) park(food, foodSpot.x, foodSpot.z, 0);
    }
    const near = [];
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      if (a.kind === 'parasol') continue;
      const g = a.group.position, d = Math.hypot(g.x - px, g.z - pz);
      if (d < 60) near.push({ k: a.kind, d: +d.toFixed(1) });
    }
    near.sort((a, b) => a.d - b.d);
    welcome = {
      parasol: para && paraSpot ? { x: +paraSpot.x.toFixed(1), z: +paraSpot.z.toFixed(1), d: +Math.hypot(paraSpot.x - px, paraSpot.z - pz).toFixed(1) } : null,
      creatures: near,
      moved: creSpots,
      food: foodSpot ? { x: +foodSpot.x.toFixed(1), z: +foodSpot.z.toFixed(1), d: +Math.hypot(foodSpot.x - px, foodSpot.z - pz).toFixed(1) } : (food ? { d: +foodD.toFixed(1), kept: true } : null),
    };
    console.log('[TOUTATOUR] accueil ' + JSON.stringify(welcome));
    return welcome;
  }

  function populate(W, scene) {
    unbind();
    world = W;
    ensureGrids(W);
    root = new THREE.Group();
    root.name = 'TT.OnFoot';
    if (scene) scene.add(root);
    const sp = (W && W.spawns) || {};
    const cre = sp.creatures || [];
    for (let i = 0; i < cre.length; i++) {
      const c = cre[i];
      actors.push(artOrStub(c.kind || 'rajotour', c.x, c.z, c.wanderR || 6));
    }
    const para = sp.parasols || [];
    for (let i = 0; i < para.length; i++) actors.push(artOrStub('parasol', para[i].x, para[i].z, 0));
    const trees = sp.foodTrees || [];
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      foods.push(artOrStub(t.kind, t.x, t.z, 0));
    }
    if (TT.KaraounArt && TT.KaraounArt.prewarm) {
      try { TT.KaraounArt.prewarm('high'); } catch (e) {}
    }
  }

  // Monde marchable sans créatures ni repas (île de Ré) : seulement le sol, l'eau et les murs.
  function bindWorld(W) {
    unbind();
    world = W || null;
    ensureGrids(world);
  }

  function begin(rd, px, pz, pyaw) {
    rider = rd;
    active = !!rd;
    x = px; z = pz;
    y = world && world.heightAt ? world.heightAt(px, pz) : 0;
    yaw = pyaw || 0;
    vx = vz = vy = 0;
    grounded = true;
    sliding = false;
    wantSwim = false;
    jumpReq = false;
    phase = 0;
    squash = 0;
    dustT = 0;
    sprintK = 0;
    dropFood();
    if (rd) {
      rd.scale.set(1, 1, 1);
      rd.position.set(x, y, z);
      rd.quaternion.setFromAxisAngle(AX_Y, yaw);
    }
  }

  function end() {
    const out = { x: x, y: y, z: z, yaw: yaw, speed: hypot(vx, vz) };
    dropFood();
    if (rider) rider.scale.set(1, 1, 1);
    active = false;
    return out;
  }

  function place(px, pz, py) {
    x = px; z = pz;
    y = py != null ? py : (world && world.heightAt ? Math.max(world.heightAt(px, pz), 0) : y);
    vx = vz = 0;
    if (rider) rider.position.set(x, y, z);
  }

  function requestJump() { if (active && grounded) jumpReq = true; }

  function nearestFood(px, pz) {
    let best = null, bd = 2.8 * 2.8;
    for (let i = 0; i < foods.length; i++) {
      const f = foods[i], g = f.group.position;
      const dx = g.x - px, dz = g.z - pz, d2 = dx * dx + dz * dz;
      const left = f.art && f.art.fruitsLeft;
      if (left > 0 && d2 < bd) { bd = d2; best = f; }
    }
    return best;
  }

  function tryEat() {
    if (!active) return false;
    if (foodMesh) return true;
    const f = nearestFood(x, z);
    if (!f || !f.art || !f.art.takeFruit) return false;
    const got = f.art.takeFruit(rider ? rider.position : null);
    if (!got) return false;
    holdFood(got.kind || f.art.fruitKind || 'sucette');
    promptId = 'miam';
    return true;
  }

  // Assis sur l'eau du toboggan : une fois la vitesse du courant, pas deux.
  // Une cascade (surface qui tombe de plusieurs mètres) reste accrochée.
  // yaw 0 regarde −Z : face à (svx, svz) → atan2(−svx, −svz).
  function rideSlide(dt) {
    if (!claim(x, z, y) || _smp.slide !== 1) return false;
    const h0 = _smp.height;
    const dy = y - h0;
    // Le rebord du bassin est ~1 m au-dessus des planches : on se fait happer.
    if (!sliding && (dy < -2.4 || dy > 8)) return false;
    const svx = _smp.velocity ? _smp.velocity.x : 0;
    const svz = _smp.velocity ? _smp.velocity.z : 0;
    let nx = x + svx * dt, nz = z + svz * dt;
    const lat = _smp.lat || 0;
    if ((lat > 2 || lat < -2) && _smp.lx != null) {
      const k = Math.max(-5, Math.min(5, -lat * 1.5));
      nx += _smp.lx * k * dt;
      nz += _smp.lz * k * dt;
    }
    const pushed = pushSolids(nx, nz, h0 + 0.12, 0.28);
    const fits = (px, pz) => {
      if (!claim(px, pz, h0) || _smp.slide !== 1) return false;
      const drop = h0 - _smp.height;
      return drop <= 9 && drop >= -1.5;
    };
    let ux = nx, uz = nz;
    if (fits(pushed.x, pushed.z)) { ux = pushed.x; uz = pushed.z; }
    else if (!fits(nx, nz)) return false;
    x = ux;
    z = uz;
    y = _smp.height + 0.12;
    vy = 0;
    vx = svx;
    vz = svz;
    grounded = true;
    sliding = true;
    slideHold = 0.45;
    const sp = hypot(svx, svz);
    if (sp > 0.4) yaw = Math.atan2(-svx, -svz);
    return true;
  }

  function step(dt, input) {
    wantSwim = false;
    if (!active || !rider || !world) return { wantSwim: false, sliding: false };
    dt = clamp(dt || 0, 0, 0.05);
    input = input || {};
    const prevX = x, prevZ = z, prevY = y;
    const fwd = !!(input.up), back = !!(input.down);
    const steer = clamp(+input.steer || 0, -1, 1);
    yaw -= steer * 2.2 * dt;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const sprinting = !!(fwd && input.run && !foodMesh);
    let wish = fwd ? (sprinting ? SPRINT : WALK) : back ? -BACK : 0;
    if (foodMesh && wish > 0) wish *= 0.4;
    // montée ~1,2 s jusqu'à 13,9 m/s ; relâchement plus doux. En l'air l'élan reste.
    const along0 = vx * fx + vz * fz;
    const acc = (sprinting && along0 < wish) ? SPRINT_ACC : (along0 > wish + 0.25 ? 5 : 16);
    let rode = rideSlide(dt);
    if (!rode && sliding) {
      slideHold -= dt;
      if (slideHold <= 0) sliding = false;
    }
    const steps = Math.max(1, Math.ceil(Math.max(hypot(vx, vz), 0.5) * dt / 0.28));
    const h = dt / steps;
    let py = prevY;
    let pushed;
    if (!rode && !sliding) for (let s = 0; s < steps; s++) {
      if (grounded && !sliding) {
        const along = vx * fx + vz * fz;
        const ds = clamp(wish - along, -acc * h, acc * h);
        vx = fx * (along + ds);
        vz = fz * (along + ds);
      }
      if (!onPlat && grounded && world.normalAt) {
        world.normalAt(x, z, _n);
        if (_n.y < SLOPE) {
          const dh = hypot(_n.x, _n.z) || 1;
          vx += (_n.x / dh) * 14 * h;
          vz += (_n.z / dh) * 14 * h;
          vx *= 1 - Math.min(1, 3 * h);
          vz *= 1 - Math.min(1, 3 * h);
        }
      }
      let nx = x + vx * h, nz = z + vz * h;
      const gNext = support(nx, nz, y, py, vy);
      const gHere = support(x, z, y, py, vy);
      if (grounded && vy <= 0 && gNext > gHere + 0.55 && !jumpReq) { nx = x; nz = z; vx = vz = 0; }
      pushed = pushSolids(nx, nz, y, 0.34);
      x = pushed.x; z = pushed.z;
      if (s === 0 && jumpReq && grounded) {
        jumpReq = false;
        const up = platformAbove(x, z, y);
        vy = up > 2.6 ? Math.min(18, Math.sqrt(2 * G * (up + 0.25))) : JUMP_V;
        grounded = false;
        squash = 0.22;
        sfx('boing');
      } else if (s === 0) jumpReq = false;
      vy -= G * h;
      y += vy * h;
      const g = support(x, z, y, py, vy);
      if (vy <= 0 && y <= g + 0.04) {
        if (!grounded && py > g + 0.15) squash = Math.max(squash, 0.16);
        y = g;
        vy = 0;
        grounded = true;
      } else if (y > g + 0.08) grounded = false;
      py = y;
    }
    squash = Math.max(0, squash - dt * 1.4);
    if (!rode && !sliding) rideSlide(dt);

    const wh = world.waterAt ? world.waterAt(x, z) : null;
    const gh = world.heightAt ? world.heightAt(x, z) : 0;
    const depth = wh == null ? -1 : wh - gh;
    const land = world.isLand ? world.isLand(x, z) : gh > 0.05;
    if (!sliding && grounded && !land && depth > 0.65) wantSwim = true;

    const moving = hypot(vx, vz);
    sprintK = clamp((Math.max(0, vx * fx + vz * fz) - WALK) / (SPRINT - WALK), 0, 1);
    phase += dt * (moving > 0.4 ? 2.4 + sprintK * 7.5 : 1.4);
    const sy = 1 - squash, sx = 1 + squash * 0.45;
    rider.scale.set(sx, sy, sx);
    rider.position.set(x, y, z);
    rider.quaternion.setFromAxisAngle(AX_Y, yaw);
    standPose(rider, phase, clamp(moving / WALK, 0, 1.6), grounded ? 0 : clamp(-vy / 8, 0, 1) + (vy > 0 ? 0.4 : 0), sliding, !!foodMesh, sprintK);
    if (grounded && sprintK > 0.35 && moving > 8) {
      dustT -= dt;
      if (dustT <= 0) {
        dustT = 0.07;
        try { if (TT.FX && TT.FX.sand) TT.FX.sand(x - fx * 0.25, y, z - fz * 0.25); } catch (e) {}
      }
    } else dustT = 0;
    tickEat(dt);

    nearTree = nearestFood(x, z);
    promptId = foodMesh ? 'miam' : sliding ? 'slide' : nearTree ? ('eat:' + ((nearTree.art && nearTree.art.fruitKind) || FOOD_NAME[nearTree.kind] || 'sucette')) : 'foot';
    return { wantSwim: wantSwim, sliding: sliding };
  }

  function flowBody(body, dt) {
    // nage : courant de rivière, ou descente d'un toboggan (assis sur l'eau)
    if (!body || !world) return false;
    const py = body.y != null ? body.y : 0;
    if (!claim(body.pos.x, body.pos.z, py)) return false;
    const slide = _smp.slide === 1;
    const vx0 = _smp.velocity ? _smp.velocity.x : 0, vz0 = _smp.velocity ? _smp.velocity.z : 0;
    if (slide && Math.abs(py - _smp.height) < 1.6) {
      body.pos.x += vx0 * dt;
      body.pos.z += vz0 * dt;
      body.y = _smp.height - 0.04;
      const sp = hypot(vx0, vz0);
      if (sp > 0.5) body.yaw = Math.atan2(-vx0, -vz0);
      body.speed = Math.max(body.speed || 0, sp);
      return true;
    }
    if (!slide && (Math.abs(vx0) + Math.abs(vz0) > 0.2)) {
      body.pos.x += vx0 * 0.65 * dt;
      body.pos.z += vz0 * 0.65 * dt;
    }
    return false;
  }

  function nudgeVisit(s) {
    const p = _qSki.position;
    if (!s || p.y > (s.top == null ? 99 : s.top) + 0.3) return;
    const dx = p.x - s.x, dz = p.z - s.z;
    const rr = (s.r || 0.4) + _qRad;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr || d2 < 1e-8) return;
    const d = Math.sqrt(d2);
    p.x = s.x + (dx / d) * rr;
    p.z = s.z + (dz / d) * rr;
    if (_qSki.velocity) {
      const vn = _qSki.velocity.x * dx / d + _qSki.velocity.z * dz / d;
      if (vn < 0) { _qSki.velocity.x -= vn * dx / d; _qSki.velocity.z -= vn * dz / d; }
    }
  }
  function nudgeSki(ski) {
    if (!ski || !ski.position || !world) return;
    const grid = world.solidGrid;
    const solids = world.solids;
    if (!grid && !solids) return;
    _qSki = ski;
    _qRad = (ski.params && ski.params.islR) || 1.1;
    const p = ski.position;
    if (grid) eachNear(grid, p.x, p.z, nudgeVisit);
    else for (let i = 0; i < solids.length; i++) nudgeVisit(solids[i]);
  }

  function block(px, pz, feetY, rad) {
    return pushSolids(px, pz, feetY, rad == null ? 0.45 : rad);
  }

  function updateActors(dt, t, px, py, pz, movingPlayer) {
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const g = a.group;
      if (a.wander > 0.5) {
        const dx = a.tx - g.position.x, dz = a.tz - g.position.z;
        if (dx * dx + dz * dz < 0.6 || a.pause > 2) {
          const ang = Math.random() * TAU, rad = Math.random() * a.wander;
          a.tx = a.hx + Math.cos(ang) * rad;
          a.tz = a.hz + Math.sin(ang) * rad;
          a.pause = 0;
        }
        const dist = hypot(dx, dz) || 1;
        let nx = g.position.x + (dx / dist) * 1.15 * dt;
        let nz = g.position.z + (dz / dist) * 1.15 * dt;
        const land = !world.isLand || world.isLand(nx, nz);
        const home = hypot(nx - a.hx, nz - a.hz) <= a.wander + 0.4;
        if (!land || !home) { a.pause = 3; a.spd = 0; }
        else {
          const pushed = pushSolids(nx, nz, g.position.y, (a.art.radius || 0.4));
          if (hypot(pushed.x - nx, pushed.z - nz) > 0.05) a.pause = 2;
          g.position.x = pushed.x;
          g.position.z = pushed.z;
          a.spd = 1.15;
          g.rotation.y = Math.atan2(dx, dz);
        }
        a.pause += dt;
      }
      if (world.heightAt) {
        const h = world.heightAt(g.position.x, g.position.z);
        if (h > -2) g.position.y = h;
      }
      const pdx = px - g.position.x, pdz = pz - g.position.z, pd = hypot(pdx, pdz);
      const ctx = { moving: a.spd > 0.3 && pd > 5.2, speed: a.spd, talking: !!(TT.Talk && TT.Talk.talking(g)), lookAt: null, happy: 0 };
      if (pd < 5.6) {
        a.spd = 0;
        g.rotation.y = Math.atan2(pdx, pdz);
        a.look.set(px, py + 1.1, pz);
        ctx.lookAt = a.look;
        ctx.moving = false;
        ctx.happy = pd < 3 ? 0.6 : 0.25;
      }
      try { a.art.update(dt, t, ctx); } catch (e) {}
    }
    for (let i = 0; i < foods.length; i++) {
      const f = foods[i];
      if (world.heightAt) f.group.position.y = world.heightAt(f.group.position.x, f.group.position.z);
      try { f.art.update(dt, t, { moving: false, speed: 0, talking: false, lookAt: null, happy: 0 }); } catch (e) {}
    }
  }

  function ambient(dt, t, px, py, pz, mode, skiSpeed) {
    if (!world) return;
    updateActors(dt, t, px, py || 0, pz, true);
    const slow = mode === 'foot' || mode === 'swim' || mode === 'dive' || (skiSpeed || 0) < 8;
    if (!slow || !TT.Talk) return;
    let best = null, bd = 6 * 6;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i], g = a.group.position;
      const d2 = (g.x - px) * (g.x - px) + (g.z - pz) * (g.z - pz);
      if (d2 < bd && TT.Talk.ready(a.group)) { bd = d2; best = a; }
    }
    if (best) {
      const first = !best.said;
      best.said = true;
      TT.Talk.say(best.group, (first && best.kind === 'parasol') ? 'SALUT MONSTRE !' : lineOf(best.kind));
    }
  }

  function nearSki(ski, dist) {
    if (!ski || !ski.position) return false;
    const dx = ski.position.x - x, dz = ski.position.z - z;
    const r = dist || 8;
    return dx * dx + dz * dz < r * r;
  }

  function dismountLand(ski) {
    if (!world || !ski || !ski.position) return null;
    const sx = ski.position.x, sz = ski.position.z;
    let best = null, bh = -1e9;
    // world.dismountR : rayons essayés dans l'ordre (le plus proche d'abord) ; défaut 2,3 m
    const radii = world.dismountR || [2.3];
    for (let r = 0; r < radii.length && !best; r++) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const px = sx + Math.cos(a) * radii[r], pz = sz + Math.sin(a) * radii[r];
        if (world.isLand && !world.isLand(px, pz)) continue;
        const h = world.heightAt ? world.heightAt(px, pz) : 0;
        const w = world.waterAt ? world.waterAt(px, pz) : 0;
        if (w != null && h < w + 0.15) continue;
        if (world.dismountR) { const q = pushSolids(px, pz, h, 0.34); if (q.x !== px || q.z !== pz) continue; } // pas dans un mur
        if (h > bh) { bh = h; best = { x: px, z: pz, h: h }; }
      }
    }
    const h0 = world.heightAt ? world.heightAt(sx, sz) : -9;
    const w0 = world.waterAt ? world.waterAt(sx, sz) : 0;
    const shallow = w0 != null && (w0 - h0) < 0.55 && h0 > -0.4;
    if (!best && !shallow && !(world.isLand && world.isLand(sx, sz))) return null;
    return best || { x: sx + 1.6, z: sz, h: h0 };
  }

  function prompt() { return active ? promptId : null; }
  function speed() { return hypot(vx, vz); }
  function yawOf() { return yaw; }

  function debug() {
    return {
      active: active, x: x, y: y, z: z, yaw: yaw, vx: vx, vz: vz, vy: vy,
      grounded: grounded, sliding: sliding, wantSwim: wantSwim, sprint: sprintK, speed: hypot(vx, vz),
      creatures: actors.length, foods: foods.length, eating: !!foodMesh, eatKind: eatKind,
      prompt: promptId, world: !!world, welcome: welcome,
    };
  }

  TT.OnFoot = {
    stubWorld: stubWorld,
    populate: populate,
    bindWorld: bindWorld,
    placeWelcome: placeWelcome,
    unbind: unbind,
    begin: begin,
    end: end,
    place: place,
    step: step,
    requestJump: requestJump,
    tryEat: tryEat,
    flowBody: flowBody,
    nudgeSki: nudgeSki,
    block: block,
    ambient: ambient,
    nearSki: nearSki,
    dismountLand: dismountLand,
    prompt: prompt,
    speed: speed,
    yaw: yawOf,
    debug: debug,
  };
})();
