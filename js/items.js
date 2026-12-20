// TOUTATOUR — objets (items.js) : pickups « missile » / « champignon », missiles à tête chercheuse en vol,
// effets 3D (fumée, flamme, nuage POUF, anneau d'étincelles du champignon, cible rouge sur le visé).
// API : TT.Items.{ init(scene), createPickup(type), use(racer, racers), update(dt, racers), clear(),
//                  findTarget(racer, racers), incoming(racer, outPos?), missiles, stats(), MISSILE }
// Événements : 'itemUse' {racer, type}, 'missileIncoming' {racer: cible, by: tireur},
//              'missileHit' {racer: cible, by: tireur, position}, 'missileEnd' {racer: cible|null, by, hit, position}.
// Rendu : 8 InstancedMesh à pool fixe (corps, contours, flamme, bouffées, étincelles, halo, POUF, cible)
// → ≤ 8 draw calls quel que soit le nombre de missiles/effets ; aucune allocation par frame.
(function () {
  'use strict';
  const TT = window.TT;
  const P = TT.PALETTE;
  const PI = Math.PI, TAU = Math.PI * 2;
  const V3 = THREE.Vector3;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const FONT = '"Luckiest Guy", "Bangers", "Lilita One", "Arial Black", "Arial Rounded MT Bold", Impact, Arial, sans-serif';
  const hasDOM = typeof document !== 'undefined' && !!document.createElement;

  // ------------------------------------------------------------------ réglages
  const MISSILE = {
    speed: 42,          // m/s croisière
    launchSpeed: 18,    // vitesse mini au départ (accélère ensuite)
    accel: 55,          // m/s²
    height: 1.5,        // au-dessus de TT.Water.heightAt
    life: 7,            // s (dont le plongeon final)
    dive: 0.55,         // s de plongeon « plouf » en fin de vie
    hitRadius: 2.5,     // m (horizontal) ; |dy| < 2.5 aussi
    launchT: 0.22,      // s sans guidage (on voit la fusée partir)
    turn: 2.5,          // rad/s de virage max
    turnClose: 4.2,     // rad/s quand la cible est à < 18 m
    lead: 0.65,         // part d'anticipation de la position de la cible
    maxAhead: 300,      // m : portée de la recherche « devant »
    scale: 1.15,        // échelle visuelle (fusée ~1.65 m)
    stun: 1.6, slow: 0.35, spin: 9,
  };
  const MUSHROOM_BOOST = 3.5;
  const MAX_M = 8, MAX_PUFF = 320, MAX_SPARK = 260, MAX_POUF = 4, MAX_BOOST = 8;
  const SUB_DT = 1 / 60;
  const TRAIL_DT = 0.018;

  // ------------------------------------------------------------------ utilitaires de géométrie (construction)
  const _col = new THREE.Color();
  function flat(g) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    return g;
  }
  // couleur par triangle (centroïde + normale du 1er sommet) → frontières nettes entre zones
  function paintFaces(g, fn) {
    g = flat(g);
    const p = g.attributes.position.array, nr = g.attributes.normal.array, n = p.length / 9;
    const a = new Float32Array(p.length);
    for (let f = 0; f < n; f++) {
      const k = f * 9;
      const cx = (p[k] + p[k + 3] + p[k + 6]) / 3, cy = (p[k + 1] + p[k + 4] + p[k + 7]) / 3, cz = (p[k + 2] + p[k + 5] + p[k + 8]) / 3;
      fn(cx, cy, cz, nr[k], nr[k + 1], nr[k + 2], _col);
      for (let j = 0; j < 3; j++) { a[k + j * 3] = _col.r; a[k + j * 3 + 1] = _col.g; a[k + j * 3 + 2] = _col.b; }
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  const paint = (g, hex) => paintFaces(g, (x, y, z, nx, ny, nz, c) => c.setHex(hex));
  function merge(list) {
    let n = 0;
    const fl = list.map((g) => { g = flat(g); n += g.attributes.position.count; return g; });
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
    let o = 0;
    for (const g of fl) {
      const c = g.attributes.position.count * 3;
      pos.set(g.attributes.position.array, o);
      nor.set(g.attributes.normal.array, o);
      if (g.attributes.color) col.set(g.attributes.color.array, o); else col.fill(1, o, o + c);
      o += c;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }
  const key = (a, i) => Math.round(a[i] * 512) + ',' + Math.round(a[i + 1] * 512) + ',' + Math.round(a[i + 2] * 512);
  // coque de contour « inverted hull » : extrusion le long des normales moyennées par position
  function hullGeom(g0, t) {
    const src = flat(g0);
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
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nr), 3));
    g.computeBoundingSphere();
    return g;
  }
  function inkMesh(geom) {
    const o = new THREE.Mesh(geom, TT.outlineMaterial);
    o.renderOrder = -1;
    o.userData.isOutline = true;
    return o;
  }
  function triangles(obj) {
    let n = 0;
    obj.traverse((m) => {
      if (m.isMesh && m.geometry) n += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
      else if (m.isSprite) n += 2;
    });
    return Math.round(n);
  }
  function canvasTex(w, h, draw) {
    if (!hasDOM) return null;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    if (!g) return null;
    draw(g, w, h);
    const t = new THREE.CanvasTexture(cv);
    t.userData.redraw = () => { g.clearRect(0, 0, w, h); draw(g, w, h); t.needsUpdate = true; };
    return t;
  }
  function radialTex(stops) {
    return canvasTex(128, 128, (g) => {
      const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (const s of stops) grd.addColorStop(s[0], s[1]);
      g.fillStyle = grd;
      g.fillRect(0, 0, 128, 128);
    });
  }

  // ------------------------------------------------------------------ modèles partagés
  // Fusée cartoon (avant −Z) : corps blanc, nez + bande + ailerons rouges, hublots cyan, tuyère grise.
  function rocketGeometry() {
    const RED = P.buoyRed, WHITE = 0xfffaf2;
    const prof = [[0.16, -0.62], [0.22, -0.54], [0.255, -0.38], [0.265, -0.24], [0.27, -0.05], [0.262, 0.16],
      [0.245, 0.3], [0.2, 0.44], [0.13, 0.56], [0.06, 0.64], [0.0, 0.67]].map((q) => new THREE.Vector2(q[0], q[1]));
    const parts = [];
    parts.push(paintFaces(new THREE.LatheGeometry(prof, 12), (x, y, z, nx, ny, nz, c) =>
      c.setHex(y > 0.3 || (y > -0.38 && y < -0.24) ? RED : WHITE)));
    parts.push(paintFaces(new THREE.CylinderGeometry(0.17, 0.2, 0.16, 12).translate(0, -0.68, 0), (x, y, z, nx, ny, nz, c) =>
      c.setHex(ny < -0.9 ? 0x3a3550 : 0x9aa0b8)));
    const fin = new THREE.Shape();
    fin.moveTo(0.18, -0.56); fin.lineTo(0.5, -0.8); fin.lineTo(0.52, -0.6); fin.lineTo(0.22, -0.16); fin.lineTo(0.18, -0.56);
    for (let k = 0; k < 3; k++) {
      const g = new THREE.ExtrudeGeometry(fin, { depth: 0.06, bevelEnabled: false, curveSegments: 1 });
      g.translate(0, 0, -0.03).rotateY(-PI / 2 + (k * TAU) / 3);
      parts.push(paint(g, RED));
    }
    for (const s of [-1, 1]) {
      parts.push(paint(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 10).rotateZ(PI / 2).translate(s * 0.255, 0.1, 0), 0xdfe4f0));
      parts.push(paint(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 10).rotateZ(PI / 2).translate(s * 0.28, 0.1, 0), 0x6fe3ff));
    }
    const g = merge(parts);
    g.rotateX(-PI / 2); // axe +Y → avant −Z
    g.computeBoundingSphere();
    return g;
  }
  function flameGeometry() {
    const outer = paint(new THREE.ConeGeometry(0.17, 0.75, 8, 1, true).rotateX(PI / 2).translate(0, 0, 0.375), 0xff6a1a);
    const inner = paint(new THREE.ConeGeometry(0.1, 0.48, 8, 1, true).rotateX(PI / 2).translate(0, 0, 0.24), 0xffe46a);
    return merge([outer, inner]);
  }

  const BB_VS = [
    'uniform vec2 uAspect; uniform float uLift;',
    'varying vec2 vUv; varying float vAlpha;',
    'void main(){',
    '  vUv = uv;',
    '  vAlpha = instanceColor.r;',
    '  float rot = instanceColor.g;',
    '  float s = length(instanceMatrix[0].xyz);',
    '  vec4 mv = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);',
    '  vec2 p = position.xy * uAspect * s;',
    '  float c = cos(rot), si = sin(rot);',
    '  mv.xy += vec2(c * p.x - si * p.y, si * p.x + c * p.y);',
    '  mv.z += uLift;',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');
  const BB_FS = [
    'uniform sampler2D map; varying vec2 vUv; varying float vAlpha;',
    'void main(){ vec4 t = texture2D(map, vUv); gl_FragColor = vec4(t.rgb, t.a * vAlpha); }',
  ].join('\n');

  const VS_NV = [
    'varying vec3 vN; varying vec3 vV;',
    'void main(){',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  vN = normalize(normalMatrix * normal); vV = -mv.xyz;',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');
  // bulle irisée tirant vers le rouge-orangé (≠ bulle SUPERVITESSE dorée)
  const BUBBLE_FS = [
    'uniform float uTime; uniform vec3 uTint; varying vec3 vN; varying vec3 vV;',
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(vV);',
    '  float f = 1.0 - max(dot(n, v), 0.0);',
    '  vec3 irid = 0.5 + 0.5 * cos(6.2831 * (f * 1.2 + uTime * 0.12 + vec3(0.0, 0.33, 0.67)));',
    '  vec3 c = mix(uTint, irid, 0.35);',
    '  float a = 0.08 + pow(f, 2.0) * 0.8;',
    '  float sp = smoothstep(0.93, 0.96, dot(n, normalize(vec3(-0.45, 0.55, 0.7))));',
    '  sp = max(sp, 0.8 * smoothstep(0.985, 0.99, dot(n, normalize(vec3(0.5, -0.35, 0.8)))));',
    '  c = mix(c, vec3(1.0), sp);',
    '  a = max(a, sp * 0.95);',
    '  c = mix(c, vec3(1.0, 0.95, 0.9), smoothstep(0.85, 0.95, f) * 0.5);',
    '  gl_FragColor = vec4(c, a);',
    '}',
  ].join('\n');

  let _assets = null;
  function assets() {
    if (_assets) return _assets;
    const rocket = rocketGeometry();
    _assets = {
      rocket,
      rocketHull: hullGeom(rocket, 0.03),
      flame: flameGeometry(),
      bodyMat: TT.toon(0xffffff, { vertexColors: true }),
      sparkMat: new THREE.MeshBasicMaterial({ vertexColors: true }),
    };
    return _assets;
  }

  let _pick = null;
  function pickupAssets() {
    if (_pick) return _pick;
    const A = assets();
    // --- missile : bulle + fusée + anneau d'écume + halo rouge
    const bubbleMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uTint: { value: new THREE.Color(0xffb0a0) } },
      vertexShader: VS_NV, fragmentShader: BUBBLE_FS, transparent: true, depthWrite: false,
    });
    // --- champignon : chapeau rouge à pois blancs, pied crème, lamelles, nénuphar + fleur
    const CAP_Y = 0.98, CAP_R = 0.88, CAP_H = 0.6;
    const RED = 0xe8322e;
    const capParts = [];
    capParts.push(paint(new THREE.SphereGeometry(1, 16, 7, 0, TAU, 0, PI / 2).scale(CAP_R, CAP_H, CAP_R).translate(0, CAP_Y, 0), RED));
    capParts.push(paint(new THREE.TorusGeometry(CAP_R - 0.04, 0.075, 5, 16).rotateX(PI / 2).translate(0, CAP_Y, 0), 0xd22a2a));
    const stem = paint(new THREE.LatheGeometry([[0.001, 0.02], [0.28, 0.03], [0.33, 0.22], [0.31, 0.5], [0.26, 0.78], [0.23, 1.0]]
      .map((q) => new THREE.Vector2(q[0], q[1])), 10), 0xfff3df);
    const under = paintFaces(new THREE.CircleGeometry(CAP_R - 0.03, 18).rotateX(PI / 2).translate(0, CAP_Y - 0.03, 0),
      (x, y, z, nx, ny, nz, c) => c.setHex(((Math.floor(((Math.atan2(z, x) + PI) / TAU) * 18) % 2) ? 0xf6dcae : 0xffefd0)));
    const spots = [];
    const spotList = [[0, 0, 0.2]];
    for (let k = 0; k < 5; k++) spotList.push([0.78, (k * TAU) / 5 + 0.3, 0.17 + 0.02 * (k % 2)]);
    for (let k = 0; k < 6; k++) spotList.push([1.3, (k * TAU) / 6 + 0.85, 0.12]);
    const _n = new V3(), _z = new V3(0, 0, 1), _q = new THREE.Quaternion();
    for (const [ph, th, r] of spotList) {
      const sx = Math.sin(ph) * Math.cos(th), sy = Math.cos(ph), sz = Math.sin(ph) * Math.sin(th);
      _n.set(sx / CAP_R, sy / CAP_H, sz / CAP_R).normalize();
      const g = new THREE.CircleGeometry(1, 9);
      g.attributes.position.setZ(0, 0.12); // centre légèrement bombé
      g.scale(r, r, r);
      _q.setFromUnitVectors(_z, _n);
      g.applyQuaternion(_q);
      g.translate(sx * CAP_R + _n.x * 0.014, CAP_Y + sy * CAP_H + _n.y * 0.014, sz * CAP_R + _n.z * 0.014);
      spots.push(paint(g, 0xffffff));
    }
    const mushHull = hullGeom(merge([...capParts.map((g) => g.clone()), stem.clone()]), 0.035);
    const mush = merge([...capParts, stem, under, ...spots]);
    const pad = paintFaces(new THREE.CylinderGeometry(1.15, 1.2, 0.08, 20, 1, false, 0.35, TAU - 0.7).translate(0, 0.04, 0),
      (x, y, z, nx, ny, nz, c) => {
        if (ny > 0.9) c.setHex(((Math.floor(((Math.atan2(x, z) + PI) / TAU) * 20) % 2) ? 0x4fcf72 : 0x3db764));
        else c.setHex(0x2a9550);
      });
    // faces de la découpe (encoche) du nénuphar, dans les deux sens
    const cut = [];
    for (const a of [0.35, TAU - 0.35]) {
      const R = 1.15, x = Math.sin(a) * R, z = Math.cos(a) * R, y0 = 0.0, y1 = 0.08;
      cut.push(0, y0, 0, x, y0, z, x, y1, z, 0, y0, 0, x, y1, z, 0, y1, 0);
      cut.push(0, y0, 0, x, y1, z, x, y0, z, 0, y0, 0, 0, y1, 0, x, y1, z);
    }
    const cutG = new THREE.BufferGeometry();
    cutG.setAttribute('position', new THREE.Float32BufferAttribute(cut, 3));
    cutG.computeVertexNormals();
    const flower = [paint(cutG, 0x2a9550)];
    const fx = -0.7, fz = 0.45;
    for (let k = 0; k < 5; k++) {
      const a = (k * TAU) / 5;
      const g = new THREE.IcosahedronGeometry(0.15, 0).scale(0.55, 1, 0.3);
      g.rotateX(-0.5).rotateY(a).translate(fx + Math.sin(a) * 0.07, 0.2, fz + Math.cos(a) * 0.07);
      flower.push(paint(g, k % 2 ? 0xff8fc0 : 0xffb3d6));
    }
    flower.push(paint(new THREE.IcosahedronGeometry(0.07, 0).translate(fx, 0.22, fz), P.gold));
    const padAll = merge([pad, ...flower]);
    const padHull = hullGeom(pad.clone(), 0.03);
    // étincelles flottantes autour du champignon
    const sp = [];
    const SPC = [P.gold, 0xffffff, 0xff8fc0, P.gold, 0x9ff6ff, 0xffffff, 0xff8fc0, P.gold];
    for (let k = 0; k < 8; k++) {
      const a = (k * TAU) / 8 + 0.2;
      const r = 1.2 + 0.18 * Math.sin(k * 2.3);
      sp.push(paint(new THREE.OctahedronGeometry(k % 3 ? 0.08 : 0.12).scale(1, 1.6, 1).translate(Math.cos(a) * r, 0.55 + ((k * 0.37) % 1) * 1.3, Math.sin(a) * r), SPC[k]));
    }
    _pick = {
      bubbleGeo: new THREE.SphereGeometry(1, 20, 12),
      bubbleMat,
      ringGeo: new THREE.RingGeometry(1.0, 1.3, 24).rotateX(-PI / 2),
      ringMat: new THREE.MeshBasicMaterial({ color: P.foam, transparent: true, opacity: 0.55, depthWrite: false }),
      haloRed: new THREE.SpriteMaterial({
        map: radialTex([[0, 'rgba(255,150,110,0.5)'], [0.4, 'rgba(255,100,70,0.38)'], [0.7, 'rgba(255,70,50,0.12)'], [1, 'rgba(255,60,40,0)']]),
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }),
      haloPink: new THREE.SpriteMaterial({
        map: radialTex([[0, 'rgba(255,250,235,1)'], [0.25, 'rgba(255,170,215,0.7)'], [0.6, 'rgba(255,120,190,0.2)'], [1, 'rgba(255,110,180,0)']]),
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }),
      mush, mushHull, pad: padAll, padHull,
      sparkles: merge(sp),
      vcMat: A.bodyMat,
    };
    return _pick;
  }

  let _pickN = 0;
  // Pickup : origine = surface de l'eau (placer group.position.y = hauteur de l'eau), ~1.6–1.9 m de haut.
  function createPickup(type) {
    const A = assets(), B = pickupAssets();
    const off = (_pickN++ * 1.618) % TAU;
    const group = new THREE.Group();
    group.name = 'pickup-' + type;
    if (type === 'mushroom') {
      const pad = new THREE.Mesh(B.pad, B.vcMat);
      pad.add(inkMesh(B.padHull));
      group.add(pad);
      const mush = new THREE.Mesh(B.mush, B.vcMat);
      mush.position.y = 0.07;
      mush.add(inkMesh(B.mushHull));
      group.add(mush);
      const sp = new THREE.Mesh(B.sparkles, A.sparkMat);
      group.add(sp);
      const halo = new THREE.Sprite(B.haloPink);
      halo.position.y = 1.05;
      halo.scale.setScalar(3.8);
      halo.renderOrder = 4;
      group.add(halo);
      const update = (t) => {
        const tt = t + off;
        mush.rotation.z = Math.sin(tt * 1.7) * 0.09;
        mush.rotation.x = Math.sin(tt * 1.3 + 1) * 0.06;
        const sq = Math.sin(tt * 3.4) * 0.045;
        mush.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
        pad.rotation.y = tt * 0.15;
        pad.rotation.z = Math.sin(tt * 1.1) * 0.03;
        sp.rotation.y = -tt * 0.9;
        sp.position.y = Math.sin(tt * 2.2) * 0.12;
        sp.scale.setScalar(0.9 + 0.12 * Math.sin(tt * 5.3));
        halo.scale.setScalar(3.6 + 0.35 * Math.sin(tt * 3));
      };
      update(0);
      group.userData.triangles = triangles(group);
      return { group, update, radius: 1.2, type };
    }
    // 'missile' (défaut)
    const ring = new THREE.Mesh(B.ringGeo, B.ringMat);
    ring.position.y = 0.06;
    ring.renderOrder = 2;
    group.add(ring);
    const fl = new THREE.Group();
    fl.position.y = 1.3;
    group.add(fl);
    const rocket = new THREE.Mesh(A.rocket, A.bodyMat);
    rocket.add(inkMesh(A.rocketHull));
    rocket.scale.setScalar(0.92);
    fl.add(rocket);
    const bubble = new THREE.Mesh(B.bubbleGeo, B.bubbleMat);
    bubble.scale.setScalar(0.95);
    bubble.renderOrder = 3;
    fl.add(bubble);
    const halo = new THREE.Sprite(B.haloRed);
    halo.scale.setScalar(4.4);
    halo.renderOrder = 4;
    fl.add(halo);
    const update = (t) => {
      const tt = t + off;
      B.bubbleMat.uniforms.uTime.value = t;
      fl.position.y = 1.3 + Math.sin(tt * 2.4) * 0.2;
      rocket.rotation.set(0.45 + Math.sin(tt * 1.6) * 0.15, tt * 1.7, Math.sin(tt * 2.1) * 0.25, 'YXZ');
      const sq = Math.sin(tt * 4.8) * 0.035;
      bubble.scale.set(0.95 + sq, 0.95 - sq, 0.95 + sq);
      halo.scale.setScalar(4.2 + Math.sin(tt * 3) * 0.35);
      ring.scale.setScalar(1 + 0.12 * Math.sin(tt * 2.4));
    };
    update(0);
    group.userData.triangles = triangles(group);
    return { group, update, radius: 1.2, type: 'missile' };
  }

  // ------------------------------------------------------------------ état runtime (pools fixes)
  let built = false, time = 0;
  let mBody, mHull, mFlame, mPuff, mSpark, mGlow, mPouf, mRet, puffFade;
  const meshes = [];

  const missiles = [];
  for (let i = 0; i < MAX_M; i++) {
    missiles.push({
      active: false, id: i, position: new V3(), heading: 0, pitch: 0, vy: 0, speed: 0, age: 0, roll: 0,
      shooter: null, target: null, trailAcc: 0, diving: false, born: 0,
    });
  }
  // bouffées (fumée, nuage POUF, spores) — SoA
  const pu = {
    alive: new Uint8Array(MAX_PUFF), x: new Float32Array(MAX_PUFF), y: new Float32Array(MAX_PUFF), z: new Float32Array(MAX_PUFF),
    vx: new Float32Array(MAX_PUFF), vy: new Float32Array(MAX_PUFF), vz: new Float32Array(MAX_PUFF),
    age: new Float32Array(MAX_PUFF), life: new Float32Array(MAX_PUFF), s0: new Float32Array(MAX_PUFF), s1: new Float32Array(MAX_PUFF),
    r: new Float32Array(MAX_PUFF), g: new Float32Array(MAX_PUFF), b: new Float32Array(MAX_PUFF),
    a0: new Float32Array(MAX_PUFF), fade: new Float32Array(MAX_PUFF), drag: new Float32Array(MAX_PUFF), rise: new Float32Array(MAX_PUFF),
    cur: 0,
  };
  // étincelles — SoA ; mode 1 = en orbite autour d'un ski (anchor)
  const sk = {
    alive: new Uint8Array(MAX_SPARK), mode: new Uint8Array(MAX_SPARK), anchor: new Array(MAX_SPARK).fill(null),
    x: new Float32Array(MAX_SPARK), y: new Float32Array(MAX_SPARK), z: new Float32Array(MAX_SPARK),
    vx: new Float32Array(MAX_SPARK), vy: new Float32Array(MAX_SPARK), vz: new Float32Array(MAX_SPARK),
    age: new Float32Array(MAX_SPARK), life: new Float32Array(MAX_SPARK), size: new Float32Array(MAX_SPARK),
    r: new Float32Array(MAX_SPARK), g: new Float32Array(MAX_SPARK), b: new Float32Array(MAX_SPARK), grav: new Float32Array(MAX_SPARK),
    cur: 0,
  };
  const poufs = [];
  for (let i = 0; i < MAX_POUF; i++) poufs.push({ alive: false, x: 0, y: 0, z: 0, age: 0, rot: 0 });
  const boosts = [];
  for (let i = 0; i < MAX_BOOST; i++) boosts.push({ active: false, ski: null, t: 0, dur: 0, acc: 0 });

  const _v = new V3(), _v2 = new V3(), _pos = new V3(), _scl = new V3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const _m4 = new THREE.Matrix4(), _wp = new V3();

  // y : hauteur de l'objet, transmise seulement au niveau des tubes sous-marins (mer ou eau du tube ?)
  function tubeOf() { const C = TT.Course; return C && C.isTube && C.isTube() ? C.tubeInfo() : null; }
  function waterH(x, z, y) {
    const W = TT.Water;
    if (W && W.heightAt) { const h = y != null && tubeOf() ? W.heightAt(x, z, undefined, y) : W.heightAt(x, z); if (Number.isFinite(h)) return h; }
    return 0;
  }
  const _tbl = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
  // missile dans un tube : glisse le long du verre (jamais à travers) et suit la pente de l'eau
  function keepInTube(T, m, x0, y0, z0, h) {
    const p = m.position;
    if (!T.locate(x0, y0, z0, _tbl)) return;
    if (T.inTube(_tbl.s + 1) < 0 || T.inTube(_tbl.s - 1) < 0) return; // à l'embouchure : libre
    const dy = _tbl.dhds * ((p.x - x0) * _tbl.tx + (p.z - z0) * _tbl.tz);
    p.y += dy; // la pente ne compte pas dans le lissage de hauteur
    if (!T.locate(p.x, p.y, p.z, _tbl) && !T.locate(p.x, y0, p.z, _tbl) && T.inTube(_tbl.s) < 0) return;
    const lim = 8.2, al = Math.abs(_tbl.lat);
    if (al > lim - 1.2) {
      const fwd = -Math.sin(m.heading) * _tbl.tx - Math.cos(m.heading) * _tbl.tz >= 0 ? 1 : -1;
      const want = Math.atan2(-_tbl.tx * fwd, -_tbl.tz * fwd);
      m.heading += wrap(want - m.heading) * Math.min(1, 9 * h);
      if (al > lim) {
        const d = (al - lim) * (_tbl.lat > 0 ? 1 : -1);
        p.x += _tbl.tz * d; p.z -= _tbl.tx * d;
      }
    }
  }

  // ------------------------------------------------------------------ init : 8 InstancedMesh
  function instanced(geo, mat, n, withColor, order) {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (withColor) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    m.count = 0;
    m.visible = false;
    m.frustumCulled = false;
    if (order) m.renderOrder = order;
    meshes.push(m);
    return m;
  }

  function poufTexture() {
    return canvasTex(512, 256, (g, w, h) => {
      const cx = w / 2, cy = h / 2;
      const star = (rx, ry, ri, n, rot) => {
        g.beginPath();
        for (let i = 0; i <= n * 2; i++) {
          const a = rot + (i * PI) / n, k = i % 2 ? ri : 1;
          const j = i % 4 === 1 ? 0.9 : 1;
          const x = cx + Math.cos(a) * rx * k * j, y = cy + Math.sin(a) * ry * k * j;
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.closePath();
      };
      g.lineJoin = 'round';
      star(242, 120, 0.74, 13, 0.1);
      g.fillStyle = '#ffd23f'; g.fill();
      g.lineWidth = 10; g.strokeStyle = '#1d1a2e'; g.stroke();
      star(190, 88, 0.8, 11, 0.35);
      g.fillStyle = '#fff6c8'; g.fill();
      g.font = '118px ' + FONT;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 16; g.strokeStyle = '#1d1a2e';
      g.strokeText('POUF !', cx, cy + 6);
      g.fillStyle = '#ffffff';
      g.fillText('POUF !', cx - 2, cy + 3); // liseré clair décalé (relief BD)
      g.fillStyle = '#f0433a';
      g.fillText('POUF !', cx + 1, cy + 7);
    });
  }

  function reticleGeometry() {
    const parts = [];
    for (let k = 0; k < 4; k++) {
      parts.push(paint(new THREE.RingGeometry(2.15, 2.5, 6, 1, (k * PI) / 2 + 0.28, PI / 2 - 0.56), 0xff2d3a));
      const a = (k * PI) / 2 + PI / 4;
      const g = new THREE.BufferGeometry();
      const c = Math.cos(a), s = Math.sin(a), px = -s, py = c;
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        c * 2.95 + px * 0.32, s * 2.95 + py * 0.32, 0, c * 1.95, s * 1.95, 0, c * 2.95 - px * 0.32, s * 2.95 - py * 0.32, 0], 3));
      g.computeVertexNormals();
      parts.push(paint(g, 0xffffff));
    }
    return merge(parts).rotateX(-PI / 2);
  }

  function init(scene) {
    if (built) { if (scene && mBody.parent !== scene) meshes.forEach((m) => scene.add(m)); return; }
    const A = assets();
    mBody = instanced(A.rocket, A.bodyMat, MAX_M, false, 0);
    mHull = instanced(A.rocketHull, TT.outlineMaterial, MAX_M, false, -1);
    mFlame = instanced(A.flame, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }), MAX_M, false, 5);

    // bouffées : boules toon opaques (pas de tri ni d'effet « oignon »), liseré encré fresnel ; elles
    // s'estompent en rétrécissant + blanchissant (aFade module le liseré)
    const puffGeo = new THREE.SphereGeometry(1, 12, 8);
    puffFade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFF), 1);
    puffFade.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aFade', puffFade);
    const puffMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: TT.toonGradient() });
    const inkCol = new THREE.Color(P.ink);
    puffMat.onBeforeCompile = (sh) => {
      sh.uniforms.uInk = { value: inkCol };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vFade;\nuniform vec3 uInk;')
        .replace('#include <dithering_fragment>', [
          '#include <dithering_fragment>',
          'float rimF = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));',
          'gl_FragColor.rgb = mix(gl_FragColor.rgb, uInk, smoothstep(0.80, 0.86, rimF) * 0.85 * vFade);',
        ].join('\n'));
    };
    puffMat.customProgramCacheKey = () => 'tt-items-puff';
    mPuff = instanced(puffGeo, puffMat, MAX_PUFF, true, 6);

    mSpark = instanced(new THREE.OctahedronGeometry(1, 0).scale(1, 1.5, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_SPARK, true, 7);

    const bbGeo = new THREE.PlaneGeometry(1, 1);
    const glowTex = radialTex([[0, 'rgba(255,255,225,1)'], [0.18, 'rgba(255,210,110,0.95)'], [0.45, 'rgba(255,90,40,0.4)'], [1, 'rgba(255,60,30,0)']]);
    mGlow = instanced(bbGeo, new THREE.ShaderMaterial({
      uniforms: { map: { value: glowTex }, uAspect: { value: new THREE.Vector2(1, 1) }, uLift: { value: 0.3 } },
      vertexShader: BB_VS, fragmentShader: BB_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }), MAX_M, true, 8);
    const poufTex = poufTexture();
    if (poufTex && hasDOM && document.fonts && document.fonts.ready) document.fonts.ready.then(() => poufTex.userData.redraw()).catch(() => {});
    mPouf = instanced(bbGeo, new THREE.ShaderMaterial({
      uniforms: { map: { value: poufTex }, uAspect: { value: new THREE.Vector2(2, 1) }, uLift: { value: 2.2 } },
      vertexShader: BB_VS, fragmentShader: BB_FS, transparent: true, depthWrite: false,
    }), MAX_POUF, true, 9);

    mRet = instanced(reticleGeometry(), new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide,
    }), MAX_M, false, 3);

    built = true;
    if (scene) meshes.forEach((m) => scene.add(m));
  }

  // ------------------------------------------------------------------ particules
  function spawnPuff(x, y, z, vx, vy, vz, s0, s1, life, r, g, b, a0, fade, drag, rise) {
    let i = pu.cur;
    for (let k = 0; k < MAX_PUFF; k++) { const j = (pu.cur + k) % MAX_PUFF; if (!pu.alive[j]) { i = j; break; } }
    pu.cur = (i + 1) % MAX_PUFF;
    pu.alive[i] = 1;
    pu.x[i] = x; pu.y[i] = y; pu.z[i] = z; pu.vx[i] = vx; pu.vy[i] = vy; pu.vz[i] = vz;
    pu.age[i] = 0; pu.life[i] = life; pu.s0[i] = s0; pu.s1[i] = s1;
    pu.r[i] = r; pu.g[i] = g; pu.b[i] = b; pu.a0[i] = a0; pu.fade[i] = fade; pu.drag[i] = drag; pu.rise[i] = rise;
  }
  function spawnSpark(mode, anchor, x, y, z, vx, vy, vz, life, size, hex, grav) {
    let i = sk.cur;
    for (let k = 0; k < MAX_SPARK; k++) { const j = (sk.cur + k) % MAX_SPARK; if (!sk.alive[j]) { i = j; break; } }
    sk.cur = (i + 1) % MAX_SPARK;
    sk.alive[i] = 1; sk.mode[i] = mode; sk.anchor[i] = anchor;
    sk.x[i] = x; sk.y[i] = y; sk.z[i] = z; sk.vx[i] = vx; sk.vy[i] = vy; sk.vz[i] = vz;
    sk.age[i] = 0; sk.life[i] = life; sk.size[i] = size; sk.grav[i] = grav;
    _col.setHex(hex);
    sk.r[i] = _col.r; sk.g[i] = _col.g; sk.b[i] = _col.b;
  }
  const SPARK_COLS = [P.gold, 0xffffff, 0xff8fc0, 0x9ff6ff, 0xffb347];
  const rnd = () => Math.random() * 2 - 1;

  function explosion(x, y, z, big) {
    const k = big ? 1 : 0.55;
    spawnPuff(x, y, z, 0, 0.5, 0, 0.5 * k, 1.9 * k, 0.24, 1, 0.96, 0.55, 1, 0.1, 2, 0);
    const n = big ? 16 : 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd() * 0.3, el = 0.15 + Math.random() * 0.9;
      const dx = Math.cos(a) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(a) * Math.cos(el);
      const sp = (5 + Math.random() * 4) * k;
      const warm = i % 4 === 0;
      spawnPuff(x + dx * 0.5 * k, y + dy * 0.4 * k, z + dz * 0.5 * k, dx * sp, dy * sp * 0.7 + 1, dz * sp,
        0.4 * k, (1.25 + Math.random() * 0.7) * k, 1.0 + Math.random() * 0.35,
        1, warm ? 0.85 : 0.98, warm ? 0.45 : 0.95, 1, 0.45, 4.5, 1.4);
    }
    if (big) {
      for (let i = 0; i < 16; i++) {
        const a = Math.random() * TAU, up = 0.3 + Math.random();
        const sp = 7 + Math.random() * 6;
        spawnSpark(0, null, x, y, z, Math.cos(a) * sp, up * sp * 0.8, Math.sin(a) * sp, 0.7 + Math.random() * 0.4,
          0.13 + Math.random() * 0.08, SPARK_COLS[i % SPARK_COLS.length], 12);
      }
      for (let i = 0; i < MAX_POUF; i++) {
        const p = poufs[i];
        if (!p.alive || i === MAX_POUF - 1) {
          p.alive = true; p.x = x; p.y = y + 2.4; p.z = z; p.age = 0; p.rot = (Math.random() < 0.5 ? -1 : 1) * 0.12;
          break;
        }
      }
    }
  }

  function mushroomFx(ski) {
    const p = ski.position, v = ski.velocity || _v2.set(0, 0, 0);
    // anneau d'étincelles en orbite autour du ski (suit le ski)
    for (let i = 0; i < 18; i++) {
      // en mode orbite : x = angle de départ, y = hauteur, z = rayon max
      spawnSpark(1, ski, (i / 18) * TAU, 0.35 + (i % 3) * 0.3, 2.0 + (i % 2) * 0.5, 0, 0, 0, 1.1, 0.14 + (i % 2) * 0.05, SPARK_COLS[i % 3 ? (i % 2 ? 0 : 2) : 1], 0);
    }
    // nuage de spores roses/blanches au moment de croquer le champignon
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU;
      spawnPuff(p.x + Math.cos(a) * 0.6, p.y + 0.8 + Math.random() * 0.5, p.z + Math.sin(a) * 0.6,
        Math.cos(a) * 2.5 + v.x * 0.6, 1.2 + Math.random(), Math.sin(a) * 2.5 + v.z * 0.6,
        0.18, 0.5 + Math.random() * 0.2, 0.7, 1, i % 2 ? 0.6 : 0.9, i % 2 ? 0.8 : 0.95, 0.95, 0.35, 3, 0.5);
    }
    let slot = boosts[0];
    for (let i = 0; i < MAX_BOOST; i++) {
      if (boosts[i].active && boosts[i].ski === ski) { slot = boosts[i]; break; }
      if (!boosts[i].active) { slot = boosts[i]; }
    }
    slot.active = true; slot.ski = ski; slot.t = 0; slot.dur = MUSHROOM_BOOST; slot.acc = 0;
  }

  // ------------------------------------------------------------------ ciblage
  const sOf = (r) => (r && r.progress && Number.isFinite(r.progress.s) ? r.progress.s : 0);
  const valid = (r, shooter) => !!(r && r !== shooter && r.ski && r.ski.position && !r.inVortex && !r.finished);
  function findTarget(racer, racers) {
    if (!racers || !racer) return null;
    const s0 = sOf(racer);
    let best = null, bestDs = Infinity;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (!valid(r, racer)) continue;
      const ds = sOf(r) - s0;
      if (ds > 0 && ds < MISSILE.maxAhead && ds < bestDs) { bestDs = ds; best = r; }
    }
    if (best) return best;
    const p = racer.ski.position;
    let bestD = Infinity;
    for (let i = 0; i < racers.length; i++) {
      const r = racers[i];
      if (!valid(r, racer)) continue;
      const d = r.ski.position.distanceToSquared(p);
      if (d < bestD) { bestD = d; best = r; }
    }
    return best;
  }

  function fireMissile(racer, racers) {
    const ski = racer.ski;
    let m = null;
    for (let i = 0; i < MAX_M; i++) if (!missiles[i].active) { m = missiles[i]; break; }
    if (!m) { // pool plein : on recycle le plus ancien
      m = missiles[0];
      for (let i = 1; i < MAX_M; i++) if (missiles[i].born < m.born) m = missiles[i];
      endMissile(m, false, true);
    }
    _v.set(0, 0, -1);
    if (ski.quaternion) _v.applyQuaternion(ski.quaternion);
    _v.y = 0;
    if (_v.lengthSq() < 1e-4 && ski.velocity) _v.set(ski.velocity.x, 0, ski.velocity.z);
    if (_v.lengthSq() < 1e-4) _v.set(0, 0, -1);
    _v.normalize();
    m.active = true;
    m.heading = Math.atan2(-_v.x, -_v.z);
    m.position.copy(ski.position).addScaledVector(_v, -1.1);
    m.position.y += 1.7;
    const hs = ski.velocity ? Math.hypot(ski.velocity.x, ski.velocity.z) : 0;
    m.speed = Math.max(MISSILE.launchSpeed, hs + 8);
    m.vy = 3; m.pitch = 0.3; m.age = 0; m.roll = 0; m.trailAcc = 0; m.diving = false; m.born = time;
    m.shooter = racer;
    m.target = findTarget(racer, racers);
    const p = m.position;
    for (let i = 0; i < 6; i++) {
      spawnPuff(p.x + rnd() * 0.4, p.y - 0.3 + rnd() * 0.2, p.z + rnd() * 0.4, rnd() * 2 - _v.x * 3, 0.5 + Math.random(), rnd() * 2 - _v.z * 3,
        0.3, 0.75, 0.6 + Math.random() * 0.2, 1, 1, 1, 0.95, 0.3, 3, 0.6);
    }
    return m;
  }

  function endMissile(m, hit, silent) {
    const target = m.target, shooter = m.shooter;
    m.active = false;
    m.target = null; m.shooter = null;
    if (silent) return;
    _wp.copy(m.position);
    TT.emit('missileEnd', { racer: target, by: shooter, hit: !!hit, position: _wp.clone() });
  }

  function plouf(m) {
    const p = m.position, h = waterH(p.x, p.z, p.y);
    _wp.set(p.x, h, p.z);
    if (TT.FX && TT.FX.splash) TT.FX.splash(_wp, 0.45);
    for (let i = 0; i < 4; i++) spawnPuff(p.x + rnd() * 0.5, h + 0.3, p.z + rnd() * 0.5, rnd(), 1.5, rnd(), 0.25, 0.7, 0.7, 0.92, 0.97, 1, 0.9, 0.3, 3, 0.4);
    endMissile(m, false, false);
  }

  function hitTarget(m) {
    const t = m.target, ski = t.ski, sp = ski.position;
    ski.stun = Math.max(ski.stun || 0, MISSILE.stun);
    if (ski.velocity) { ski.velocity.x *= MISSILE.slow; ski.velocity.z *= MISSILE.slow; }
    const fx = -Math.sin(m.heading), fz = -Math.cos(m.heading);
    const side = fx * (sp.z - m.position.z) - fz * (sp.x - m.position.x);
    if (ski.angularVelocity) ski.angularVelocity.y = side >= 0 ? MISSILE.spin : -MISSILE.spin;
    explosion(sp.x, sp.y + 1.0, sp.z, true);
    _wp.set(sp.x, waterH(sp.x, sp.z, sp.y), sp.z);
    if (TT.FX && TT.FX.splash) TT.FX.splash(_wp, 0.8);
    const pos = new V3(sp.x, sp.y + 1.0, sp.z);
    const shooter = m.shooter;
    TT.emit('missileHit', { racer: t, by: shooter, position: pos });
    m.position.copy(pos);
    endMissile(m, true, false);
  }

  function stepMissile(m, h) {
    m.age += h;
    const p = m.position;
    if (m.target && !valid(m.target, m.shooter)) m.target = null;
    const tgt = m.target;
    if (!m.diving && m.age >= MISSILE.life - MISSILE.dive) m.diving = true;
    let dH = 1e9;
    if (tgt) {
      const tp = tgt.ski.position;
      dH = Math.hypot(tp.x - p.x, tp.z - p.z);
      if (!m.diving && m.age > MISSILE.launchT) {
        const tv = tgt.ski.velocity;
        const tgo = Math.min(dH / Math.max(m.speed, 1), 1.5) * MISSILE.lead;
        const ax = tp.x + (tv ? tv.x : 0) * tgo, az = tp.z + (tv ? tv.z : 0) * tgo;
        const desired = Math.atan2(-(ax - p.x), -(az - p.z));
        const rate = (dH < 18 ? MISSILE.turnClose : MISSILE.turn) * h;
        m.heading += clamp(wrap(desired - m.heading), -rate, rate);
      }
    }
    m.speed = Math.min(MISSILE.speed, m.speed + MISSILE.accel * h);
    const fx = -Math.sin(m.heading), fz = -Math.cos(m.heading);
    const T = tubeOf(), x0 = p.x, y0 = p.y, z0 = p.z;
    p.x += fx * m.speed * h;
    p.z += fz * m.speed * h;
    if (T) keepInTube(T, m, x0, y0, z0, h);
    const wh = waterH(p.x, p.z, p.y);
    if (m.diving) {
      m.vy -= 22 * h;
      p.y += m.vy * h;
    } else {
      let yT = wh + MISSILE.height;
      if (m.age < 0.4) yT += 0.6 * (1 - m.age / 0.4);
      if (tgt && dH < 16) yT = Math.max(yT, TT.lerp(yT, tgt.ski.position.y + 0.6, 1 - dH / 16));
      const ny = yT + (p.y - yT) * Math.exp(-7 * h);
      m.vy = (ny - p.y) / h;
      p.y = ny;
    }
    m.pitch = Math.atan2(m.vy, m.speed);
    m.roll += h * 5;
    // impact
    if (tgt) {
      const tp = tgt.ski.position;
      const dx = tp.x - p.x, dz = tp.z - p.z;
      if (dx * dx + dz * dz < MISSILE.hitRadius * MISSILE.hitRadius && Math.abs(tp.y + 0.5 - p.y) < 2.5) { hitTarget(m); return; }
    }
    // îles
    const C = TT.Course, obs = C && C.obstacles;
    if (obs) {
      for (let i = 0; i < obs.length; i++) {
        const o = obs[i];
        const dx = p.x - o.x, dz = p.z - o.z;
        if (dx * dx + dz * dz < o.r * o.r) {
          explosion(p.x, p.y, p.z, false);
          endMissile(m, false, false);
          return;
        }
      }
    }
    if ((m.diving && p.y <= wh + 0.05) || m.age > MISSILE.life + 0.8) plouf(m);
  }

  // ------------------------------------------------------------------ API
  let lastRacers = null;
  function use(racer, racers) {
    if (!racer || !racer.item || !racer.ski) return false;
    const type = racer.item;
    if (racers) lastRacers = racers;
    let m = null;
    if (type === 'mushroom') {
      racer.ski.boost = Math.max(racer.ski.boost || 0, MUSHROOM_BOOST);
      mushroomFx(racer.ski);
    } else if (type === 'missile') {
      m = fireMissile(racer, racers || lastRacers);
    } else {
      racer.item = null;
      return false;
    }
    racer.item = null;
    TT.emit('itemUse', { racer, type });
    if (m && m.target) TT.emit('missileIncoming', { racer: m.target, by: racer });
    return true;
  }

  // distance du missile le plus proche qui vise ce pilote (−1 si aucun) ; outPos ← sa position
  function incoming(racer, outPos) {
    let best = -1;
    for (let i = 0; i < MAX_M; i++) {
      const m = missiles[i];
      if (!m.active || m.target !== racer) continue;
      const d = m.position.distanceTo(racer.ski.position);
      if (best < 0 || d < best) { best = d; if (outPos) outPos.copy(m.position); }
    }
    return best;
  }

  function clear() {
    for (let i = 0; i < MAX_M; i++) { missiles[i].active = false; missiles[i].target = null; missiles[i].shooter = null; }
    pu.alive.fill(0);
    sk.alive.fill(0);
    sk.anchor.fill(null);
    for (let i = 0; i < MAX_POUF; i++) poufs[i].alive = false;
    for (let i = 0; i < MAX_BOOST; i++) { boosts[i].active = false; boosts[i].ski = null; }
    for (let i = 0; i < meshes.length; i++) { meshes[i].count = 0; meshes[i].visible = false; }
  }

  function writeST(arr, o, s, x, y, z) {
    arr[o] = s; arr[o + 1] = 0; arr[o + 2] = 0; arr[o + 3] = 0;
    arr[o + 4] = 0; arr[o + 5] = s; arr[o + 6] = 0; arr[o + 7] = 0;
    arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = s; arr[o + 11] = 0;
    arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
  }
  function finish(mesh, n) {
    mesh.count = n;
    mesh.visible = n > 0;
    if (n > 0) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  function update(dt, racers) {
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    time += dt;
    if (racers) lastRacers = racers;

    // --- missiles
    for (let i = 0; i < MAX_M; i++) {
      const m = missiles[i];
      if (!m.active || dt <= 0) continue;
      const n = Math.max(1, Math.ceil(dt / SUB_DT - 1e-6)), h = dt / n;
      for (let k = 0; k < n && m.active; k++) stepMissile(m, h);
      if (!m.active) continue;
      m.trailAcc += dt;
      const fx = -Math.sin(m.heading), fz = -Math.cos(m.heading), p = m.position;
      while (m.trailAcc > TRAIL_DT) {
        m.trailAcc -= TRAIL_DT;
        const back = 0.95 * MISSILE.scale + m.trailAcc * m.speed; // répartit les bouffées le long du trajet
        spawnPuff(p.x - fx * back + rnd() * 0.08, p.y - Math.sin(m.pitch) * back + rnd() * 0.08, p.z - fz * back + rnd() * 0.08,
          rnd() * 0.6, 0.3 + Math.random() * 0.4, rnd() * 0.6, 0.14, 0.4 + Math.random() * 0.16, 0.7 + Math.random() * 0.25,
          0.9, 0.93, 0.98, 1, 0.2, 1.5, 0.3);
      }
    }

    // --- traînées de paillettes des champignons
    for (let i = 0; i < MAX_BOOST; i++) {
      const b = boosts[i];
      if (!b.active) continue;
      b.t += dt;
      if (b.t >= b.dur || !b.ski || !b.ski.position) { b.active = false; b.ski = null; continue; }
      b.acc += dt * 26;
      const p = b.ski.position, v = b.ski.velocity;
      while (b.acc >= 1) {
        b.acc -= 1;
        spawnSpark(0, null, p.x + rnd() * 0.8, p.y + 0.4 + Math.random() * 0.9, p.z + rnd() * 0.8,
          (v ? v.x * 0.15 : 0) + rnd() * 1.2, 1 + Math.random() * 1.5, (v ? v.z * 0.15 : 0) + rnd() * 1.2,
          0.6 + Math.random() * 0.3, 0.07 + Math.random() * 0.06, SPARK_COLS[(Math.random() * SPARK_COLS.length) | 0], 2.5);
      }
    }

    // --- bouffées
    for (let i = 0; i < MAX_PUFF; i++) {
      if (!pu.alive[i]) continue;
      pu.age[i] += dt;
      if (pu.age[i] >= pu.life[i]) { pu.alive[i] = 0; continue; }
      const d = Math.exp(-pu.drag[i] * dt);
      pu.vx[i] *= d; pu.vy[i] = pu.vy[i] * d + pu.rise[i] * dt; pu.vz[i] *= d;
      pu.x[i] += pu.vx[i] * dt; pu.y[i] += pu.vy[i] * dt; pu.z[i] += pu.vz[i] * dt;
    }
    // --- étincelles
    for (let i = 0; i < MAX_SPARK; i++) {
      if (!sk.alive[i]) continue;
      sk.age[i] += dt;
      if (sk.age[i] >= sk.life[i] || (sk.mode[i] === 1 && !sk.anchor[i])) { sk.alive[i] = 0; sk.anchor[i] = null; continue; }
      if (sk.mode[i] === 0) {
        sk.vy[i] -= sk.grav[i] * dt;
        const d = Math.exp(-1.5 * dt);
        sk.vx[i] *= d; sk.vz[i] *= d;
        sk.x[i] += sk.vx[i] * dt; sk.y[i] += sk.vy[i] * dt; sk.z[i] += sk.vz[i] * dt;
      }
    }
    // --- POUF
    for (let i = 0; i < MAX_POUF; i++) {
      const p = poufs[i];
      if (!p.alive) continue;
      p.age += dt;
      p.y += dt * 1.1;
      if (p.age > 1.15) p.alive = false;
    }

    if (built) writeInstances();
  }

  function writeInstances() {
    const MS = MISSILE.scale;
    // missiles : corps, contour, flamme, halo, cible
    let n = 0, nr = 0;
    const bA = mBody.instanceMatrix.array, hA = mHull.instanceMatrix.array, fA = mFlame.instanceMatrix.array;
    const gA = mGlow.instanceMatrix.array, gC = mGlow.instanceColor.array, rA = mRet.instanceMatrix.array;
    for (let i = 0; i < MAX_M; i++) {
      const m = missiles[i];
      if (!m.active) continue;
      _e.set(m.pitch, m.heading, m.roll, 'YXZ');
      _q.setFromEuler(_e);
      const grow = Math.min(1, 0.35 + m.age * 4);
      _scl.setScalar(MS * grow);
      _m4.compose(m.position, _q, _scl);
      _m4.toArray(bA, n * 16);
      _m4.toArray(hA, n * 16);
      _v.set(0, 0, 1).applyQuaternion(_q); // arrière
      _pos.copy(m.position).addScaledVector(_v, 0.74 * MS * grow);
      const fl = 0.85 + 0.3 * Math.sin(time * 47 + i * 1.7) + 0.15 * Math.sin(time * 83 + i);
      _scl.set(MS * grow, MS * grow, MS * grow * fl);
      _m4.compose(_pos, _q, _scl);
      _m4.toArray(fA, n * 16);
      _pos.copy(m.position).addScaledVector(_v, 0.9 * MS);
      writeST(gA, n * 16, (2.3 + 0.35 * Math.sin(time * 21 + i)) * grow, _pos.x, _pos.y, _pos.z);
      gC[n * 3] = 0.9; gC[n * 3 + 1] = 0; gC[n * 3 + 2] = 0;
      n++;
      if (m.target) {
        const tp = m.target.ski.position;
        const d = m.position.distanceTo(tp);
        const s = 1 + Math.min(d / 80, 1) * 0.7 + 0.07 * Math.sin(time * 14);
        _e.set(0, time * 2.2 + i, 0);
        _q.setFromEuler(_e);
        _pos.set(tp.x, tp.y + 0.3, tp.z);
        _scl.setScalar(s);
        _m4.compose(_pos, _q, _scl);
        _m4.toArray(rA, nr * 16);
        nr++;
      }
    }
    finish(mBody, n); finish(mHull, n); finish(mFlame, n); finish(mGlow, n); finish(mRet, nr);

    // bouffées
    n = 0;
    const pA = mPuff.instanceMatrix.array, pC = mPuff.instanceColor.array, pF = puffFade.array;
    for (let i = 0; i < MAX_PUFF; i++) {
      if (!pu.alive[i]) continue;
      const u = pu.age[i] / pu.life[i], w = 1 - u;
      const s = pu.s0[i] + (pu.s1[i] - pu.s0[i]) * (1 - w * w * w);
      const f = pu.a0[i] * (1 - smooth(pu.fade[i], 1, u));
      writeST(pA, n * 16, Math.max(s * (0.08 + 0.92 * f), 1e-4), pu.x[i], pu.y[i], pu.z[i]);
      // en s'estompant : blanchit (et le liseré s'efface)
      const wh = 1 - f;
      pC[n * 3] = pu.r[i] + (1 - pu.r[i]) * wh; pC[n * 3 + 1] = pu.g[i] + (1 - pu.g[i]) * wh; pC[n * 3 + 2] = pu.b[i] + (1 - pu.b[i]) * wh;
      pF[n] = f;
      n++;
    }
    finish(mPuff, n);
    if (n > 0) puffFade.needsUpdate = true;

    // étincelles
    n = 0;
    const sA = mSpark.instanceMatrix.array, sC = mSpark.instanceColor.array;
    for (let i = 0; i < MAX_SPARK; i++) {
      if (!sk.alive[i]) continue;
      const u = sk.age[i] / sk.life[i];
      let x = sk.x[i], y = sk.y[i], z = sk.z[i];
      if (sk.mode[i] === 1) {
        const a = sk.x[i] + sk.age[i] * 6.5, r = 0.7 + (sk.z[i] - 0.7) * (1 - (1 - u) * (1 - u));
        const ap = sk.anchor[i].position;
        x = ap.x + Math.cos(a) * r; y = ap.y + sk.y[i] + u * 0.9 + 0.15 * Math.sin(a * 2); z = ap.z + Math.sin(a) * r;
      }
      const tw = 0.75 + 0.25 * Math.sin(sk.age[i] * 31 + i);
      const s = sk.size[i] * tw * (u < 0.7 ? 1 : 1 - (u - 0.7) / 0.3);
      _e.set(0, sk.age[i] * 7 + i, 0.4);
      _q.setFromEuler(_e);
      _pos.set(x, y, z);
      _scl.setScalar(Math.max(s, 1e-4));
      _m4.compose(_pos, _q, _scl);
      _m4.toArray(sA, n * 16);
      sC[n * 3] = sk.r[i]; sC[n * 3 + 1] = sk.g[i]; sC[n * 3 + 2] = sk.b[i];
      n++;
    }
    finish(mSpark, n);

    // POUF
    n = 0;
    const oA = mPouf.instanceMatrix.array, oC = mPouf.instanceColor.array;
    for (let i = 0; i < MAX_POUF; i++) {
      const p = poufs[i];
      if (!p.alive) continue;
      const k = Math.min(p.age / 0.2, 1), c1 = 1.70158, c3 = c1 + 1;
      const pop = 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
      const s = 2.1 * (k < 1 ? pop : 1 + 0.04 * Math.sin(p.age * 12));
      writeST(oA, n * 16, Math.max(s, 1e-3), p.x, p.y, p.z);
      oC[n * 3] = 1 - smooth(0.7, 1.15, p.age);
      oC[n * 3 + 1] = p.rot + 0.12 * Math.sin(p.age * 9) * (1 - Math.min(p.age, 1));
      oC[n * 3 + 2] = 0;
      n++;
    }
    finish(mPouf, n);
  }

  function stats() {
    let act = 0, puffs = 0, sparks = 0;
    for (let i = 0; i < MAX_M; i++) if (missiles[i].active) act++;
    for (let i = 0; i < MAX_PUFF; i++) puffs += pu.alive[i];
    for (let i = 0; i < MAX_SPARK; i++) sparks += sk.alive[i];
    let dc = 0;
    for (let i = 0; i < meshes.length; i++) if (meshes[i].visible) dc++;
    return { missiles: act, puffs, sparks, drawCalls: dc, meshes: meshes.length };
  }

  TT.Items = { init, createPickup, use, update, clear, findTarget, incoming, missiles, stats, MISSILE, triangles };
})();
