// TOUTATOUR — modèles : 6 pilotes chibi façon BD, jet skis, portraits.
// Chaque pièce rigide est une seule géométrie fusionnée à couleurs par sommet (1 draw call) + son contour encré
// (coque inversée extrudée le long des normales lissées, matériau TT.outlineMaterial).
(function () {
  const TT = window.TT;
  const V3 = THREE.Vector3;

  // ---------------------------------------------------------------------------
  // Personnages
  // ---------------------------------------------------------------------------
  TT.Characters = [
    { id: 'eliot', name: 'Eliot', color: 0xff4a1c, accent: 0xffd23f, skin: 0xffcfa6, hair: 0x8a4a1e, hairStyle: 'curly', tagline: 'Roi des vagues', swim: 'crawl' },
    { id: 'alma', name: 'Alma', color: 0x8b3dff, accent: 0x2ee6b8, skin: 0xffe3cf, hair: 0xe8622a, hairStyle: 'pigtails', tagline: 'Couettes de feu', swim: 'breast' },
    // les 4 suivants sont les créatures dessinées par Eliot (creature : constructeur dédié, voir « Créatures »)
    { id: 'malo', name: 'Malo', color: 0x1f6bff, accent: 0xff9a1f, skin: 0x9d90c8, hair: 0xff7fae, hairStyle: 'antennas', creature: 'malo', tagline: 'Oreilles radar, groin turbo', swim: 'crawl' },
    { id: 'lena', name: 'Léna', color: 0xff3fa4, accent: 0x7fe3ff, skin: 0xe4d8bf, hair: 0x8a5a34, hairStyle: 'twigs', creature: 'lena', tagline: 'Fine comme un bâton', swim: 'breast' },
    { id: 'sacha', name: 'Sacha', color: 0xffc200, accent: 0x1ec8ff, skin: 0xff9466, hair: 0x5b3a2e, hairStyle: 'tufts', creature: 'sacha', tagline: 'Gros bidon, bras de géant', swim: 'crawl' },
    { id: 'noe', name: 'Noé', color: 0x2fcc3f, accent: 0xff4fc8, skin: 0x9bdc4a, hair: 0x2f8a3a, hairStyle: 'messy', creature: 'noe', tagline: 'Froissé, ébouriffé, déchaîné', swim: 'breast' },
  ];
  const EYES = { eliot: 0x7a4418, alma: 0x2f9a4a, malo: 0x4a2a14, lena: 0x2f86e0, sacha: 0x8a4ee0, noe: 0x2f8a6a };
  const INK = TT.PALETTE.ink;
  // tenues particulières (par défaut : combinaison couleur du jet ski)
  const OUTFIT = { alma: { dress: 0xff7fc4, dots: 0xffffff, freckles: 0xb04a1a } };

  function resolveChar(c) {
    if (typeof c === 'number') return TT.Characters[c] || TT.Characters[0];
    if (typeof c === 'string') return TT.Characters.find((x) => x.id === c || x.name === c) || TT.Characters[0];
    return c || TT.Characters[0];
  }
  const charIndex = (ch) => TT.Characters.indexOf(ch);

  function shade(hex, k) {
    const c = new THREE.Color(hex);
    if (k >= 0) c.lerp(new THREE.Color(0xffffff), k);
    else c.multiplyScalar(1 + k);
    return c.getHex();
  }

  // ---------------------------------------------------------------------------
  // Petits outils de construction
  // ---------------------------------------------------------------------------
  const cache = new Map();
  const C = (key, fn) => {
    let v = cache.get(key);
    if (v === undefined) cache.set(key, (v = fn()));
    return v;
  };

  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _sv = new V3();
  const _pv = new V3();
  const AX_Y = new V3(0, 1, 0);
  const AX_NZ = new V3(0, 0, -1);

  // Matrice depuis position [x,y,z] | Vector3, rotation [x,y,z,order] | Quaternion, échelle nombre | [x,y,z].
  function M(pos, rot, scale) {
    if (rot && rot.isQuaternion) _q.copy(rot);
    else if (rot) _q.setFromEuler(_e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, rot[3] || 'XYZ'));
    else _q.identity();
    if (scale == null) _sv.set(1, 1, 1);
    else if (typeof scale === 'number') _sv.setScalar(scale);
    else _sv.set(scale[0], scale[1], scale[2]);
    if (!pos) _pv.set(0, 0, 0);
    else if (pos.isVector3) _pv.copy(pos);
    else _pv.set(pos[0], pos[1], pos[2]);
    return new THREE.Matrix4().compose(_pv, _q, _sv);
  }
  // quaternion qui amène l'axe local `from` sur `dir`, puis rotation `roll` autour de cet axe
  function qTo(from, dir, roll) {
    const q = new THREE.Quaternion().setFromUnitVectors(from, _pv.copy(dir).normalize());
    if (roll) q.multiply(new THREE.Quaternion().setFromAxisAngle(from, roll));
    return q;
  }
  const dirN = (x, y, z) => new V3(x, y, z).normalize();

  // Géométries de base partagées (construites une fois)
  const SPH = () => C('sph', () => new THREE.SphereGeometry(1, 14, 10));
  const SPH_T = () => C('spht', () => new THREE.SphereGeometry(1, 8, 5));
  const SPH_LO = () => C('sphlo', () => new THREE.SphereGeometry(1, 10, 7));
  const SPH_EYE = () => C('spheye', () => new THREE.SphereGeometry(1, 10, 6));
  const SPH_XS = () => C('sphxs', () => new THREE.SphereGeometry(1, 8, 6));
  const ICO0 = () => C('ico0', () => new THREE.IcosahedronGeometry(1, 0));
  const BLOB = () => C('blob', () => new THREE.IcosahedronGeometry(1, 1));
  const CONE = () => C('cone', () => new THREE.ConeGeometry(1, 1, 7, 1).translate(0, 0.5, 0));
  const HALF_LOW = () => C('halflow', () => new THREE.SphereGeometry(1, 12, 5, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2));
  const DOME = (theta) => C('dome' + theta, () => new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, theta));
  const CYL = (rt, rb, seg) => C(`cyl${rt}_${rb}_${seg}`, () => new THREE.CylinderGeometry(rt, rb, 1, seg, 1));
  // capsule : articulation de base à l'origine, s'étend vers +Y sur `len`
  const CAPS = (r, len, rs, cs) => C(`caps${r}_${len}_${rs}_${cs}`, () => new THREE.CapsuleGeometry(r, len, cs || 1, rs).translate(0, len / 2, 0));
  const TORUS = (tube, arc, rs, ts) => C(`tor${tube}_${arc}_${rs}_${ts}`, () => new THREE.TorusGeometry(1, tube, rs, ts, arc));

  // ---------------------------------------------------------------------------
  // Fusion : pièces {g, color, m, t (épaisseur contour, 0 = aucun), only (contour seul)} → géométries
  // ---------------------------------------------------------------------------
  // poids de skinning : {bone} rigide, ou {base, joints} lissé le long d'une chaîne, sinon os 0
  const _sa = new V3(), _sb = new V3(), _sc = new V3();
  function skinWeights(sk, v, SI, SW, o) {
    if (!sk) { SI[o] = 0; SW[o] = 1; return; }
    if (sk.bone != null) { SI[o] = sk.bone; SW[o] = 1; return; }
    const J = sk.joints, nseg = J.length - 1;
    let best = 0, bu = 0, bd = Infinity;
    for (let j = 0; j < nseg; j++) {
      _sa.subVectors(J[j + 1], J[j]);
      const u = TT.clamp(_sb.subVectors(v, J[j]).dot(_sa) / Math.max(1e-9, _sa.lengthSq()), 0, 1);
      const d = _sc.copy(J[j]).addScaledVector(_sa, u).distanceToSquared(v);
      if (d < bd) { bd = d; best = j; bu = u; }
    }
    SI[o] = sk.base + best;
    if (bu < 0.5 && best > 0) { SW[o] = 0.5 + bu; SI[o + 1] = sk.base + best - 1; SW[o + 1] = 0.5 - bu; }
    else if (bu >= 0.5 && best < nseg - 1) { SW[o] = 1.5 - bu; SI[o + 1] = sk.base + best + 1; SW[o + 1] = bu - 0.5; }
    else SW[o] = 1;
  }

  function mergePieces(list) {
    let nv = 0, ni = 0, ov = 0, oi = 0;
    for (const p of list) {
      const n = p.g.attributes.position.count;
      const c = p.g.index ? p.g.index.count : n;
      if (!p.only) { nv += n; ni += c; }
      if (p.t > 0) { ov += n; oi += c; }
    }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
    const opos = new Float32Array(ov * 3), onor = new Float32Array(ov * 3), othk = new Float32Array(ov);
    const oidx = new (ov > 65535 ? Uint32Array : Uint16Array)(oi);
    const nm = new THREE.Matrix3(), v = new V3(), color = new THREE.Color();
    let vb = 0, ib = 0, ovb = 0, oib = 0;
    const skinned = list.some((p) => p.skin);
    const si = skinned ? new Uint16Array(nv * 4) : null, sw = skinned ? new Float32Array(nv * 4) : null;
    const osi = skinned ? new Uint16Array(ov * 4) : null, osw = skinned ? new Float32Array(ov * 4) : null;

    for (const p of list) {
      const g = p.g, P = g.attributes.position, N = g.attributes.normal, I = g.index;
      const n = P.count, cnt = I ? I.count : n;
      nm.getNormalMatrix(p.m);
      const flip = p.m.determinant() < 0;
      const writeV = (dp, dn, base, SI, SW) => {
        for (let i = 0; i < n; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(p.m);
          dp[(base + i) * 3] = v.x; dp[(base + i) * 3 + 1] = v.y; dp[(base + i) * 3 + 2] = v.z;
          if (SI) skinWeights(p.skin, v, SI, SW, (base + i) * 4);
          v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
          dn[(base + i) * 3] = v.x; dn[(base + i) * 3 + 1] = v.y; dn[(base + i) * 3 + 2] = v.z;
        }
      };
      const writeI = (dst, at, base) => {
        for (let k = 0; k < cnt; k += 3) {
          const a = I ? I.getX(k) : k, b = I ? I.getX(k + 1) : k + 1, d = I ? I.getX(k + 2) : k + 2;
          dst[at + k] = base + a;
          dst[at + k + 1] = base + (flip ? d : b);
          dst[at + k + 2] = base + (flip ? b : d);
        }
      };
      if (!p.only) {
        writeV(pos, nor, vb, si, sw);
        color.set(p.color);
        for (let i = 0; i < n; i++) { col[(vb + i) * 3] = color.r; col[(vb + i) * 3 + 1] = color.g; col[(vb + i) * 3 + 2] = color.b; }
        writeI(idx, ib, vb);
        vb += n; ib += cnt;
      }
      if (p.t > 0) {
        writeV(opos, onor, ovb, osi, osw);
        othk.fill(p.t, ovb, ovb + n);
        writeI(oidx, oib, ovb);
        ovb += n; oib += cnt;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geometry.setIndex(new THREE.BufferAttribute(idx, 1));
    if (skinned) {
      geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    }
    geometry.computeBoundingSphere();

    let outline = null;
    if (ov) {
      // normales lissées sur les positions confondues (pas de fissures aux arêtes vives / jonctions de pièces)
      const groups = new Map(), gid = new Int32Array(ov), sums = [];
      for (let i = 0; i < ov; i++) {
        const key = Math.round(opos[i * 3] * 4000) + '_' + Math.round(opos[i * 3 + 1] * 4000) + '_' + Math.round(opos[i * 3 + 2] * 4000);
        let g = groups.get(key);
        if (g === undefined) { g = sums.length / 3; groups.set(key, g); sums.push(0, 0, 0); }
        sums[g * 3] += onor[i * 3]; sums[g * 3 + 1] += onor[i * 3 + 1]; sums[g * 3 + 2] += onor[i * 3 + 2];
        gid[i] = g;
      }
      for (let i = 0; i < ov; i++) {
        const g = gid[i];
        v.set(sums[g * 3], sums[g * 3 + 1], sums[g * 3 + 2]);
        if (v.lengthSq() < 1e-8) v.set(onor[i * 3], onor[i * 3 + 1], onor[i * 3 + 2]);
        v.normalize().multiplyScalar(othk[i]);
        opos[i * 3] += v.x; opos[i * 3 + 1] += v.y; opos[i * 3 + 2] += v.z;
      }
      outline = new THREE.BufferGeometry();
      outline.setAttribute('position', new THREE.BufferAttribute(opos, 3));
      outline.setIndex(new THREE.BufferAttribute(oidx, 1));
      if (skinned) {
        outline.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(osi, 4));
        outline.setAttribute('skinWeight', new THREE.Float32BufferAttribute(osw, 4));
      }
      outline.computeBoundingSphere();
    }
    return { geometry, outline };
  }

  let litMat = null, unlitMat = null;
  const LIT = () => litMat || (litMat = TT.toon(0xffffff, { vertexColors: true }));
  const UNLIT = () => unlitMat || (unlitMat = new THREE.MeshBasicMaterial({ vertexColors: true }));

  // encre linéarisée (même raison que les couleurs de sommets) — clone de TT.outlineMaterial
  let inkMat = null;
  const INKMAT = () => {
    if (!inkMat) {
      inkMat = TT.outlineMaterial.clone();
    }
    return inkMat;
  };

  function partMesh(built, unlit) {
    const m = new THREE.Mesh(built.geometry, unlit ? UNLIT() : LIT());
    if (built.outline) {
      const o = new THREE.Mesh(built.outline, INKMAT());
      o.renderOrder = -1;
      o.userData.isOutline = true;
      o.raycast = () => {};
      m.add(o);
    }
    return m;
  }

  function Pieces(outlineScale) {
    const list = [];
    const os = outlineScale == null ? 1 : outlineScale;
    return {
      list,
      add(g, color, m, t, only, skin) { list.push({ g, color, m, t: (t || 0) * os, only: !!only, skin }); return this; },
      build() { return mergePieces(list); },
    };
  }

  // ---------------------------------------------------------------------------
  // Pilote
  // ---------------------------------------------------------------------------
  const HEAD_R = 0.27;
  const HEAD_S = [1.04, 0.97, 1.0];
  const NECK_Y = 0.4;           // pivot du cou dans le repère du buste
  const HEAD_OFF = [0, 0.26, -0.02];
  const SHOULDER = [0.195, 0.305, 0.0];
  const ARM_L1 = 0.29, ARM_L2 = 0.27;
  const LEG_L1 = 0.25, LEG_L2 = 0.23;
  const HIP_J = [0.11, -0.01, -0.01];
  const ANKLE = [0.31, -0.1, -0.36];

  // point de la surface de la tête dans la direction d (unitaire), facteur k
  const surf = (d, k) => new V3(d.x * HEAD_R * HEAD_S[0] * k, d.y * HEAD_R * HEAD_S[1] * k, d.z * HEAD_R * HEAD_S[2] * k);

  // Mèches dynamiques : chaque chaîne = articulations (repère tête) simulées en verlet, rendues par SkinnedMesh.
  // Paramètres : k = rappel vers la forme de repos (1/s²), drag = frottement de l'air (1/s), damp = amortissement par
  // sous-pas, maxAng = écart angulaire max à la forme de repos (rad), turb = turbulence du vent relatif, torso = collision dos.
  const CHAIN_DEF = { k: 30, drag: 2, damp: 0.012, maxAng: 1.6, turb: 0.12, torso: false };

  function buildHair(ch, lit, dyn, R) {
    const H = ch.hair, Hl = shade(H, 0.22), Hd = shade(H, -0.18);
    const capM = (k, tilt) => M([0, 0, 0], [tilt, 0, 0], [R * HEAD_S[0] * k, R * HEAD_S[1] * k, R * k]);
    const spikeM = (base, dir, len, r, flat) => M(base, qTo(AX_Y, dir), [r, len, r * (flat || 1)]);
    const spike = (base, dir, len, r, flat, col) => lit.add(CONE(), col, spikeM(base, dir, len, r, flat), 0.015);
    const chain = (joints, params) => {
      const c = Object.assign({}, CHAIN_DEF, params, { joints: joints.map((j) => j.clone()), base: dyn.nb });
      dyn.nb += joints.length - 1;
      dyn.chains.push(c);
      return c;
    };
    const P = dyn.pieces;
    // mèche conique souple découpée en `segs` segments (pondération lissée le long de l'axe)
    const strand = (base, dir, len, r, flat, col, segs, params) => {
      const d = dir.clone().normalize();
      const js = [];
      for (let i = 0; i <= segs; i++) js.push(base.clone().addScaledVector(d, (len * i) / segs));
      const c = chain(js, params);
      P.add(CONE(), col, spikeM(base, d, len, r, flat), 0.015, false, { base: c.base, joints: c.joints });
      return c;
    };
    // queue en boules (couettes / queue de cheval) : boule k rigide sur l'os k+1
    const tail = (tie, offs, tipBase, tipDir, tipLen, params) => {
      const js = [tie.clone()];
      for (const o of offs) js.push(new V3(tie.x + o[0], tie.y + o[1], tie.z + o[2]));
      js.push(tipBase.clone().addScaledVector(tipDir.clone().normalize(), tipLen));
      const c = chain(js, params);
      offs.forEach((o, k) => P.add(BLOB(), k % 2 ? Hl : H, M(js[k + 1], [k, 1 + k, 0], o[3]), 0.015, false, { bone: c.base + k + 1 }));
      P.add(CONE(), H, spikeM(tipBase, tipDir, tipLen, 0.055, 1), 0.012, false, { bone: c.base + offs.length });
      return c;
    };
    const style = ch.hairStyle;

    if (style === 'curly') {
      // énorme nuage de boucles (le dessin d'Eliot) : grappes montées sur ressorts « jiggle »
      lit.add(DOME(1.62), H, capM(1.05, 0.6), 0);
      const rnd = TT.rng(11);
      const N = 29;
      const blobs = [];
      for (let i = 0; i < N; i++) {
        const y = 1 - (2 * (i + 0.5)) / N;
        const rr = Math.sqrt(1 - y * y), phi = i * 2.39996;
        const d = new V3(Math.cos(phi) * rr, y, Math.sin(phi) * rr);
        if (d.z < -0.15 && d.y < 0.62) continue; // visage dégagé
        if (d.y < -0.5) continue;
        if (d.y < -0.05 && d.z < 0.2 && Math.abs(d.x) < 0.7) continue;
        const p = surf(d, 1.16 + rnd() * 0.14);
        p.y += 0.04;
        const r = 0.115 + rnd() * 0.05;
        const col = rnd() < 0.3 ? Hl : H;
        const rot = [rnd() * 3, rnd() * 3, 0];
        const g = d.y > 0.72 ? 0 : 1 + (Math.floor(((Math.atan2(d.x, d.z) + Math.PI) / (2 * Math.PI)) * 5 + 0.5) % 5);
        blobs.push({ p, r, col, rot, g });
      }
      for (let g = 0; g < 6; g++) {
        const mine = blobs.filter((b) => b.g === g);
        if (!mine.length) continue;
        const cen = new V3();
        mine.forEach((b) => cen.add(b.p));
        cen.divideScalar(mine.length);
        const c = chain([cen.clone().multiplyScalar(0.45), cen], { k: 260, drag: 0.5, damp: 0.035, maxAng: 0.3, turb: 0.05 });
        for (const b of mine) P.add(BLOB(), b.col, M(b.p, b.rot, b.r), 0.016, false, { bone: c.base });
      }
      // frange de bouclettes au-dessus des sourcils
      for (const x of [-0.5, -0.17, 0.17, 0.5]) {
        const p = surf(dirN(x, 0.7, -0.62), 1.05);
        p.y += 0.02;
        lit.add(BLOB(), x > 0 ? Hl : H, M(p, [x * 4, 1, 0], 0.085), 0.014);
      }
    } else if (style === 'spiky') {
      lit.add(DOME(1.62), H, capM(1.05, 0.6), 0.014);
      const defs = [
        [0, 1, 0.05, 0.42, 0.1], [-0.45, 0.85, 0.2, 0.4, 0.09], [0.45, 0.85, 0.2, 0.4, 0.09],
        [-0.8, 0.45, 0.35, 0.36, 0.085], [0.8, 0.45, 0.35, 0.36, 0.085], [0, 0.6, 0.8, 0.45, 0.1],
        [-0.5, 0.3, 0.8, 0.4, 0.09], [0.5, 0.3, 0.8, 0.4, 0.09], [0, 0.05, 1, 0.35, 0.09],
      ];
      for (const [x, y, z, len, r] of defs) {
        const d = dirN(x, y, z);
        const dir = new V3().copy(d).multiplyScalar(0.55).add(new V3(x * 0.25, 0.35, 0.7)).normalize();
        strand(surf(d, 0.92), dir, len, r, 0.6, (x + z) > 0.4 ? Hd : H, 2, { k: 120, drag: 0.8, maxAng: 0.5 });
      }
      for (const x of [-0.55, -0.27, 0, 0.27, 0.55]) {
        const d = dirN(x, 0.72, -0.62);
        spike(surf(d, 0.98), dirN(x * 0.9, -0.55, -0.7), 0.17, 0.065, 0.6, x === 0 ? Hl : H);
      }
    } else if (style === 'mohawk') {
      // côtés rasés + grande crête (légèrement souple)
      lit.add(DOME(1.62), shade(INK, 0.12), capM(1.012, 0.6), 0.012);
      const n = 7;
      for (let k = 0; k < n; k++) {
        const a = -0.35 + (2.6 * k) / (n - 1);
        const d = new V3(0, Math.cos(a), Math.sin(a));
        const dir = new V3().copy(d).add(new V3(0, 0.55, 0.35)).normalize();
        const len = 0.2 + 0.14 * Math.sin((Math.PI * (k + 0.5)) / n);
        strand(surf(d, 0.92), dir, len, 0.085, 0.32, k % 2 ? Hl : H, 1, { k: 320, drag: 0.6, damp: 0.03, maxAng: 0.35, turb: 0.08 });
      }
    } else if (style === 'pigtails') {
      // deux couettes hautes et bouffantes, chouchous colorés
      lit.add(DOME(1.62), H, capM(1.05, 0.6), 0.014);
      for (const x of [-0.42, 0, 0.42]) {
        const d = dirN(x, 0.66, -0.72);
        lit.add(BLOB(), x === 0 ? Hl : H, M(surf(d, 1.02), qTo(AX_NZ, d), [0.13, 0.075, 0.07]), 0.014);
      }
      for (const s of [-1, 1]) {
        const tie = surf(dirN(s * 0.62, 0.74, 0.25), 1.04);
        lit.add(BLOB(), ch.accent, M(tie, [0, 0, s * 0.9], [0.075, 0.05, 0.075]), 0.012);
        const offs = [[0.1, 0.06, 0.02, 0.15], [0.21, 0.02, 0.05, 0.145], [0.28, -0.08, 0.07, 0.13], [0.31, -0.19, 0.08, 0.105], [0.3, -0.28, 0.08, 0.075]].map(
          (o) => [s * o[0], o[1], o[2], o[3]]
        );
        tail(tie, offs, new V3(tie.x + s * 0.29, tie.y - 0.31, tie.z + 0.08), dirN(s * 0.25, -1, 0.1), 0.1, { k: 26, drag: 2.2, damp: 0.012, maxAng: 1.7, turb: 0.3 });
      }
    } else if (style === 'ponytail') {
      // une grande queue de cheval haute qui rebondit dans le dos
      lit.add(DOME(1.62), H, capM(1.05, 0.6), 0.014);
      for (const x of [-0.5, -0.17, 0.17, 0.5]) {
        const d = dirN(x, 0.66, -0.72);
        spike(surf(d, 0.98), dirN(x * 0.6, -0.7, -0.6), 0.15, 0.07, 0.6, x > 0 ? Hl : H);
      }
      const tie = surf(dirN(0, 0.8, 0.6), 1.03);
      lit.add(BLOB(), ch.accent, M(tie, [0.6, 0, 0], [0.07, 0.07, 0.05]), 0.012);
      const offs = [[0, 0.08, 0.06, 0.12], [0.01, 0.05, 0.17, 0.13], [0.03, -0.05, 0.25, 0.12], [0.05, -0.17, 0.3, 0.105], [0.06, -0.29, 0.31, 0.085]];
      tail(tie, offs, new V3(tie.x + 0.06, tie.y - 0.36, tie.z + 0.3), dirN(0.15, -1, 0.05), 0.14, { k: 24, drag: 2.2, damp: 0.012, maxAng: 1.7, turb: 0.3, torso: true });
    } else if (style === 'long') {
      // longs cheveux d'argent au vent
      lit.add(DOME(1.62), H, capM(1.05, 0.6), 0.014);
      for (let k = 0; k < 7; k++) {
        const x = -1 + (2 * k) / 6;
        const d = dirN(x * 0.75, 0.55 - Math.abs(x) * 0.3, 0.55);
        const dir = dirN(x * 0.38, -0.12 + 0.08 * Math.cos(k * 1.7), 1);
        strand(surf(d, 0.9), dir, 0.55 + 0.15 * Math.cos(x * 1.4), 0.1, 0.5, k % 2 ? Hl : H, 3, { k: 22 + 4 * k, drag: 2.4, maxAng: 1.5, turb: 0.32, torso: true });
      }
      for (const s of [-1, 1]) strand(surf(dirN(s * 0.8, 0.35, -0.4), 0.98), dirN(s * 0.15, -1, -0.15), 0.3, 0.065, 0.6, Hl, 2, { k: 60, drag: 1.5, maxAng: 0.9 });
      for (const x of [-0.45, -0.15, 0.15]) spike(surf(dirN(x, 0.78, -0.6), 0.98), dirN(1, -0.42, -0.35), 0.21, 0.07, 0.55, x < 0 ? H : Hl);
    } else if (style === 'beanie') {
      lit.add(DOME(1.62), H, capM(1.03, 0.6), 0);
      for (let k = 0; k < 7; k++) {
        const a = -1.9 + (3.8 * k) / 6;
        const d = dirN(Math.sin(a), 0.05, Math.cos(a));
        spike(surf(d, 0.98), dirN(Math.sin(a), -0.7, Math.cos(a)), 0.13, 0.07, 0.6, k % 2 ? Hl : H);
      }
      for (const x of [-0.35, 0, 0.35]) spike(surf(dirN(x, 0.62, -0.78), 1.0), dirN(x * 0.4, -1, -0.45), 0.12, 0.06, 0.6, H);
      const tilt = 0.35, theta = 1.32, Rb = R * 1.13;
      const B = ch.accent;
      lit.add(DOME(theta), B, M([0, 0.01, 0], [tilt, 0, 0], [Rb * HEAD_S[0], Rb, Rb]), 0.016);
      const pole = new V3(0, Math.cos(tilt), Math.sin(tilt));
      const ringR = Math.sin(theta) * Rb, ringY = Math.cos(theta) * Rb;
      lit.add(TORUS(0.16, Math.PI * 2, 6, 22), shade(B, -0.2), M(pole.clone().multiplyScalar(ringY).add(new V3(0, 0.01, 0)), [tilt - Math.PI / 2, 0, 0], [ringR * HEAD_S[0] * 1.02, ringR * 1.02, ringR * 1.02]), 0.016);
      const sa = 0.72, sr = Math.sin(sa) * Rb * 1.01;
      lit.add(TORUS(0.07, Math.PI * 2, 4, 20), 0xffffff, M(pole.clone().multiplyScalar(Math.cos(sa) * Rb * 1.0).add(new V3(0, 0.01, 0)), [tilt - Math.PI / 2, 0, 0], [sr * HEAD_S[0], sr, sr]), 0);
      // pompon sur ressort
      const c = chain([pole.clone().multiplyScalar(Rb * 0.97), pole.clone().multiplyScalar(Rb + 0.05)], { k: 110, drag: 0.9, damp: 0.025, maxAng: 0.9, turb: 0.1 });
      P.add(BLOB(), 0xffffff, M(c.joints[1], null, 0.085), 0.015, false, { bone: c.base });
    }
  }

  function buildHead(ch, os) {
    const R = HEAD_R;
    const lit = Pieces(os), unlit = Pieces(os);
    const skin = ch.skin;
    lit.add(SPH(), skin, M(null, null, [R * HEAD_S[0], R * HEAD_S[1], R * HEAD_S[2]]), 0.017);
    if (ch.hairStyle === 'mohawk') for (const s of [-1, 1]) lit.add(SPH_XS(), skin, M([s * R * 1.02, -0.025, 0.01], [0, 0, s * 0.25], [0.045, 0.065, 0.04]), 0.01);
    lit.add(SPH_XS(), shade(skin, -0.06), M(surf(dirN(0, -0.17, -1), 1.0), null, [0.032, 0.026, 0.03]), 0);

    // yeux
    const eyeCol = EYES[ch.id] || 0x4a2a14;
    for (const s of [-1, 1]) {
      const d = dirN(s * 0.37, -0.02, -0.93);
      const c = surf(d, 0.965);
      const q = qTo(AX_NZ, d);
      unlit.add(SPH_EYE(), 0xffffff, M(c, q, [0.074, 0.1, 0.038]), 0.009);
      const off = (dx, dy, dd) => new V3(dx, dy, 0).add(c).addScaledVector(d, dd);
      unlit.add(SPH_T(), eyeCol, M(off(-s * 0.006, -0.006, 0.026), q, [0.052, 0.07, 0.02]), 0);
      unlit.add(SPH_T(), 0x15121f, M(off(-s * 0.006, -0.008, 0.04), q, [0.028, 0.04, 0.012]), 0);
      unlit.add(ICO0(), 0xffffff, M(off(-0.02, 0.026, 0.05), q, [0.019, 0.022, 0.01]), 0);
      unlit.add(ICO0(), 0xffffff, M(off(0.016, -0.03, 0.048), q, [0.009, 0.009, 0.006]), 0);
      // trait de cils épais au-dessus de l'œil
      unlit.add(TORUS(0.15, Math.PI * 1.05, 3, 10), INK, M(off(0, 0, 0.012), qTo(AX_NZ, d, -0.025 * Math.PI), [0.078, 0.104, 0.07]), 0);
      // sourcil
      const db = dirN(s * 0.36, 0.5, -0.8);
      lit.add(SPH_T(), shade(ch.hair, -0.25), M(surf(db, 1.0), qTo(AX_NZ, db, s * 0.22), [0.05, 0.016, 0.016]), 0);
      // joues roses
      const dk = dirN(s * 0.62, -0.24, -0.75);
      unlit.add(SPH_T(), 0xff8fa8, M(surf(dk, 0.99), qTo(AX_NZ, dk), [0.048, 0.026, 0.012]), 0);
    }
    // taches de rousseur
    const outfit = OUTFIT[ch.id];
    if (outfit && outfit.freckles) {
      const spots = [[0.4, -0.13], [0.49, -0.09], [0.55, -0.16], [0.46, -0.2], [0.61, -0.11], [0.37, -0.21], [0.12, -0.11], [0.07, -0.05]];
      for (const s of [-1, 1])
        for (const [x, y] of spots) {
          const d = dirN(s * x, y, -Math.sqrt(Math.max(0.05, 1 - x * x - y * y)));
          unlit.add(ICO0(), outfit.freckles, M(surf(d, 1.004), qTo(AX_NZ, d), [0.016, 0.016, 0.006]), 0);
        }
    }
    // grand sourire ouvert
    const dm = dirN(0, -0.44, -0.9);
    const qm = qTo(AX_NZ, dm);
    const cm = surf(dm, 0.93);
    unlit.add(HALF_LOW(), 0x8a1830, M(cm, qm, [0.105, 0.085, 0.06]), 0.007);
    const up = new V3(0, 1, 0).applyQuaternion(qm);
    unlit.add(SPH_T(), 0xffffff, M(cm.clone().addScaledVector(dm, 0.035).addScaledVector(up, -0.006), qm, [0.088, 0.02, 0.03]), 0);
    unlit.add(SPH_T(), 0xff6b81, M(cm.clone().addScaledVector(dm, 0.03).addScaledVector(up, -0.05), qm, [0.055, 0.025, 0.03]), 0);

    const dyn = { pieces: Pieces(os), chains: [], nb: 1 };
    buildHair(ch, lit, dyn, R);
    return { lit: lit.build(), unlit: unlit.build(), dyn: dyn.chains.length ? { built: dyn.pieces.build(), chains: dyn.chains } : null };
  }

  function buildRiderGeoms(ch, os) {
    if (ch.creature && CREATURES[ch.creature]) return CREATURES[ch.creature](ch, os);
    const head = buildHead(ch, os);
    const acc = ch.accent, skin = ch.skin;
    const outfit = OUTFIT[ch.id];
    const dress = outfit && outfit.dress;
    const main = dress || ch.color; // couleur du vêtement
    const strap = shade(INK, 0.15);

    const torso = Pieces(os);
    const lathe = C('vest', () =>
      new THREE.LatheGeometry(
        [[0.0, -0.03], [0.15, -0.02], [0.19, 0.06], [0.205, 0.16], [0.2, 0.25], [0.175, 0.32], [0.12, 0.375], [0.06, 0.405], [0.0, 0.41]].map(
          (p) => new THREE.Vector2(p[0], p[1])
        ),
        12
      )
    );
    // maillot (toujours là) + gilet de sauvetage détachable (posé sur la selle pendant la baignade)
    torso.add(lathe, main, M(null, null, [0.9, 0.99, 0.74]), 0.012);
    const vest = Pieces(os);
    vest.add(lathe, acc, M(null, null, [1, 1, 0.82]), 0.014);
    for (const y of [0.1, 0.22]) {
      const r = y < 0.15 ? 0.198 : 0.207;
      vest.add(TORUS(0.09, Math.PI * 2, 3, 12), strap, M([0, y, 0], [Math.PI / 2, 0, 0], [r, r * 0.82, r]), 0);
      vest.add(SPH_T(), 0xf4f4f4, M([0, y, -r * 0.82 - 0.012], null, [0.036, 0.026, 0.014]), 0);
    }
    torso.add(TORUS(0.25, Math.PI * 2, 4, 12), main, M([0, 0.375, 0], [Math.PI / 2, 0, 0], [0.12, 0.1, 0.12]), 0.01);
    for (const s of [-1, 1]) torso.add(SPH_XS(), main, M([s * 0.19, 0.3, 0], null, dress ? 0.092 : 0.08), 0.012);

    const pelvis = Pieces(os);
    pelvis.add(SPH_LO(), main, M([0, 0.05, 0.01], null, [0.19, 0.13, 0.17]), 0.012);
    if (dress) {
      // jupe évasée à pois
      const prof = [[0.275, -0.075], [0.255, 0.0], [0.205, 0.08], [0.17, 0.15], [0.0, 0.165]];
      const skirt = C('skirt', () => new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), 14));
      pelvis.add(skirt, dress, M([0, 0, 0.01], null, [1, 1, 0.88]), 0.012);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + (k % 2) * 0.25;
        const y = k % 2 ? 0.07 : -0.02;
        const r = (k % 2 ? 0.215 : 0.262) + 0.004;
        const n = new V3(Math.cos(a), 0.35, Math.sin(a) * 0.88).normalize();
        pelvis.add(ICO0(), outfit.dots, M([Math.cos(a) * r, y, Math.sin(a) * r * 0.88 + 0.01], qTo(AX_NZ, n), [0.022, 0.022, 0.006]), 0);
      }
    }

    const upperArm = Pieces(os);
    upperArm.add(CAPS(dress ? 0.054 : 0.062, ARM_L1, 7), dress ? skin : main, M(), 0.012);
    const foreArm = Pieces(os);
    foreArm.add(CAPS(0.052, ARM_L2, 7), skin, M(), 0.011);
    foreArm.add(CYL(0.062, 0.062, 8), acc, M([0, ARM_L2 - 0.045, 0], null, [1, 0.05, 1]), 0);
    foreArm.add(SPH_XS(), skin, M([0, ARM_L2 + 0.025, 0], null, 0.07), 0.012);

    const thigh = Pieces(os);
    thigh.add(CAPS(dress ? 0.07 : 0.08, LEG_L1, 7), dress ? skin : main, M(), 0.012);
    const shin = Pieces(os);
    shin.add(CAPS(0.062, LEG_L2, 7), skin, M(), 0.011);

    // un pied, origine = cheville (symétrique : la même géométrie sert aux deux côtés)
    const foot = Pieces(os);
    if (dress) {
      // sandales : pied nu + semelle + bride
      foot.add(SPH_XS(), skin, M([0, -0.035, -0.06], null, [0.066, 0.048, 0.122]), 0.011);
      foot.add(SPH_T(), dress, M([0, -0.078, -0.06], null, [0.08, 0.022, 0.138]), 0.01);
      foot.add(SPH_T(), dress, M([0, -0.035, -0.11], [0.3, 0, 0], [0.072, 0.032, 0.03]), 0);
    } else {
      foot.add(SPH_XS(), 0xffffff, M([0, -0.035, -0.06], null, [0.078, 0.062, 0.13]), 0.012);
      foot.add(SPH_T(), acc, M([0, -0.075, -0.06], null, [0.082, 0.03, 0.136]), 0);
    }

    return {
      head: head.lit, face: head.unlit, hair: head.dyn, torso: torso.build(), vest: vest.build(), pelvis: pelvis.build(), upperArm: upperArm.build(),
      foreArm: foreArm.build(), thigh: thigh.build(), shin: shin.build(), foot: foot.build(),
    };
  }

  // ---------------------------------------------------------------------------
  // Créatures dessinées par Eliot (Malo, Léna, Sacha, Noé) : mêmes pièces que les pilotes (tête / visage / mèches
  // dynamiques / buste / gilet / bassin / bras / jambes / pied), donc mêmes poses et même nombre de draw calls,
  // mais des proportions propres décrites par un « rig » (épaules, longueurs, cou…) lu par createRider.
  // ---------------------------------------------------------------------------
  // rig des pilotes humains (valeurs historiques : Eliot et Alma n'en dépendent que via ces constantes)
  const RIG0 = {
    headR: HEAD_R, neckY: NECK_Y, headOff: HEAD_OFF, shoulder: SHOULDER, arm1: ARM_L1, arm2: ARM_L2, leg1: LEG_L1, leg2: LEG_L2,
    hip: HIP_J, ankle: ANKLE, armPole: [0.85, -0.5, 0.35], rideHand: [0.29, -0.1, -0.52], ridePole: [0.85, 0.15, 0.45], pitchK: 1, reach: 1, legReach: 1, footYaw: 0, roll: false,
    portrait: null, seatVest: null,
  };
  const rigOf = (o) => Object.assign({}, RIG0, o);

  const VEST_LATHE = () => C('vest', () =>
    new THREE.LatheGeometry(
      [[0.0, -0.03], [0.15, -0.02], [0.19, 0.06], [0.205, 0.16], [0.2, 0.25], [0.175, 0.32], [0.12, 0.375], [0.06, 0.405], [0.0, 0.41]].map(
        (p) => new THREE.Vector2(p[0], p[1])
      ),
      12
    )
  );
  const LATHE = (key, prof, seg) => C('lathe:' + key, () => new THREE.LatheGeometry(prof.map((p) => new THREE.Vector2(p[0], p[1])), seg || 12));
  const BOX = () => C('box', () => new THREE.BoxGeometry(1, 1, 1));
  // tube arqué (bras de Sacha) : de l'origine à (0, len, 0), bombé de bow·len vers +X
  const BENT = (r, len, bow) => C(`bent${r}_${len}_${bow}`, () =>
    new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new V3(0, 0, 0), new V3(2 * bow * len, len / 2, 0), new V3(0, len, 0)), 12, r, 8, false));
  // sphère « froissée » (feuille chiffonnée) : sommets confondus déplacés pareil, facettes plates
  const CRUMPLED = (seed, amp, detail) => C(`crump${seed}_${amp}_${detail}`, () => {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const P = g.attributes.position, rnd = TT.rng(seed), seen = new Map();
    for (let i = 0; i < P.count; i++) {
      const key = Math.round(P.getX(i) * 1e4) + '_' + Math.round(P.getY(i) * 1e4) + '_' + Math.round(P.getZ(i) * 1e4);
      let k = seen.get(key);
      if (k === undefined) seen.set(key, (k = 1 + amp * (rnd() * 2 - 1)));
      P.setXYZ(i, P.getX(i) * k, P.getY(i) * k, P.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  });
  // lame dentelée (feuille / flamme) dans le plan XY : épine sur l'axe Y (0..len), n dents côté +X, largeur w0 → w1
  const SAW = (len, w0, w1, n, tooth, depth, seed) => C(`saw${len}_${w0}_${w1}_${n}_${tooth}_${depth}_${seed}`, () => {
    const rnd = TT.rng(seed);
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 0.6) / n;
      s.lineTo(w0 + (w1 - w0) * t0, t0 * len); // creux
      s.lineTo(w0 + (w1 - w0) * t1 + tooth * (0.7 + 0.6 * rnd()), (t1 + 0.25 / n) * len); // pointe, inclinée vers le bout
    }
    s.lineTo(w1 * 0.6, len + tooth * 0.55);
    s.lineTo(w1 * 0.25, len * 0.98);
    s.lineTo(0, len + tooth * 0.35);
    s.lineTo(0, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, steps: 1, curveSegments: 1 });
    g.translate(0, 0, -depth / 2);
    return g;
  });
  const STAR = () => C('star', () => {
    const s = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const r = k % 2 ? 0.42 : 1, a = Math.PI / 2 + (k * Math.PI) / 5;
      if (k) s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, steps: 1, curveSegments: 1 });
    g.translate(0, 0, -0.5);
    return g;
  });

  const ellip = (R, S) => (d, k) => new V3(d.x * R * S[0] * k, d.y * R * S[1] * k, d.z * R * S[2] * k);
  // œil toon (non éclairé) : blanc + pupille + reflet ; c = centre, d = direction du regard (vers −Z), look = décalage de pupille
  function toonEye(unlit, c, d, w, h, pupil, look) {
    const q = qTo(AX_NZ, d);
    const lx = look ? look[0] : 0, ly = look ? look[1] : 0;
    const off = (dx, dy, dd) => new V3(dx, dy, 0).add(c).addScaledVector(d, dd);
    unlit.add(SPH_EYE(), 0xffffff, M(c, q, [w, h, w * 0.55]), 0.008);
    unlit.add(SPH_T(), 0x15121f, M(off(lx * w * 0.5, ly * h * 0.5, w * 0.42), q, [pupil, pupil * 1.25, pupil * 0.5]), 0);
    unlit.add(ICO0(), 0xffffff, M(off(lx * w * 0.5 - pupil * 0.35, ly * h * 0.5 + pupil * 0.5, w * 0.55), q, [pupil * 0.42, pupil * 0.48, pupil * 0.2]), 0);
  }
  // gilet de sauvetage ajusté à un buste « lathe vest » mis à l'échelle (sx, sy, sz) et remonté de y0
  function lifeVest(os, acc, sx, sy, sz, y0) {
    const strap = shade(INK, 0.15);
    const v = Pieces(os);
    v.add(VEST_LATHE(), acc, M([0, y0, 0], null, [sx, sy, sz]), 0.014);
    for (const y of [0.1, 0.22]) {
      const r = y < 0.15 ? 0.198 : 0.207;
      v.add(TORUS(0.09, Math.PI * 2, 3, 12), strap, M([0, y0 + y * sy, 0], [Math.PI / 2, 0, 0], [r * sx, r * sz, r]), 0);
      v.add(SPH_T(), 0xf4f4f4, M([0, y0 + y * sy, -r * sz - 0.012], null, [0.036, 0.026, 0.014]), 0);
    }
    return v;
  }
  // mèches / antennes / oreilles sur ressorts (même simulation que les cheveux)
  function dynKit(os) {
    const P = Pieces(os), chains = [];
    let nb = 1;
    const chain = (joints, params) => {
      const c = Object.assign({}, CHAIN_DEF, params, { joints: joints.map((j) => j.clone()), base: nb });
      nb += joints.length - 1;
      chains.push(c);
      return c;
    };
    const line = (base, d, len, segs, params) => {
      const js = [];
      for (let i = 0; i <= segs; i++) js.push(base.clone().addScaledVector(d, (len * i) / segs));
      return chain(js, params);
    };
    return {
      P, chain,
      // mèche conique (pointe)
      cone(base, dir, len, r, flat, col, segs, params, t) {
        const d = dir.clone().normalize(), c = line(base, d, len, segs, params);
        P.add(CONE(), col, M(base, qTo(AX_Y, d), [r, len, r * (flat || 1)]), t == null ? 0.014 : t, false, { base: c.base, joints: c.joints });
        return c;
      },
      // tige de section constante (antenne, brindille)
      stick(base, dir, len, r, col, segs, params, t) {
        const d = dir.clone().normalize(), c = line(base, d, len, segs, params);
        P.add(CAPS(r, len, 6), col, M(base, qTo(AX_Y, d)), t == null ? 0.01 : t, false, { base: c.base, joints: c.joints });
        return c;
      },
      done: () => (chains.length ? { built: P.build(), chains } : null),
    };
  }

  const CREATURES = {};

  // 1. Malo : souris-cochon à antennes — oreilles rondes géantes, groin, emblème sur le torse, bras et jambes
  //    longs et fins, mains à gros doigts, pieds-planches rayés.
  CREATURES.malo = (ch, os) => {
    const skin = ch.skin, pink = ch.hair, suit = ch.color, acc = ch.accent;
    const R = 0.235, S = [1.24, 0.92, 1.0], hs = ellip(R, S);
    const lit = Pieces(os), unlit = Pieces(os), dyn = dynKit(os);
    lit.add(SPH(), skin, M(null, null, [R * S[0], R * S[1], R * S[2]]), 0.017);
    // groin de cochon (cylindre plat) + narines
    const dn = dirN(0, -0.12, -1), cn = hs(dn, 0.92);
    lit.add(CYL(1, 1, 14), pink, M(cn.clone().addScaledVector(dn, 0.03), qTo(AX_Y, dn), [0.08, 0.075, 0.062]), 0.012);
    const front = cn.clone().addScaledVector(dn, 0.069);
    for (const s of [-1, 1]) unlit.add(SPH_T(), 0x7a2346, M(front.clone().add(new V3(s * 0.027, 0.004, 0)), qTo(AX_NZ, dn), [0.014, 0.021, 0.006]), 0);
    for (const s of [-1, 1]) {
      const d = dirN(s * 0.36, 0.3, -0.88);
      toonEye(unlit, hs(d, 0.97), d, 0.048, 0.06, 0.026, [-s * 0.1, 0]);
      const dk = dirN(s * 0.66, -0.22, -0.72);
      unlit.add(SPH_T(), 0xff8fa8, M(hs(dk, 0.99), qTo(AX_NZ, dk), [0.04, 0.022, 0.01]), 0);
    }
    // petite bouche, langue tirée
    const dm = dirN(0, -0.6, -0.8), cmo = hs(dm, 0.95);
    unlit.add(HALF_LOW(), 0x8a1830, M(cmo, qTo(AX_NZ, dm), [0.058, 0.042, 0.035]), 0.006);
    unlit.add(SPH_T(), 0xff6b81, M(cmo.clone().add(new V3(0.008, -0.03, -0.025)), qTo(AX_NZ, dm), [0.028, 0.034, 0.016]), 0.005);
    // oreilles rondes géantes, montées sur ressort (ballottent dans le vent)
    for (const s of [-1, 1]) {
      const root = new V3(s * 0.2, 0.05, 0.03), cen = new V3(s * 0.48, 0.12, 0.06);
      const c = dyn.chain([root, cen], { k: 140, drag: 0.7, damp: 0.03, maxAng: 0.4, turb: 0.08 });
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, -s * 0.32, -s * 0.12));
      dyn.P.add(SPH(), skin, M(cen, q, [0.3, 0.25, 0.05]), 0.016, false, { bone: c.base });
      dyn.P.add(SPH_LO(), pink, M(cen.clone().add(new V3(s * 0.015, -0.012, -0.032).applyQuaternion(q)), q, [0.2, 0.17, 0.026]), 0, false, { bone: c.base });
    }
    // deux antennes fines à bout triangulaire
    for (const s of [-1, 1]) {
      const base = hs(dirN(s * 0.22, 1, 0.05), 0.96), dir = dirN(s * 0.3, 1, 0.1), len = 0.3;
      const c = dyn.stick(base, dir, len, 0.012, shade(INK, 0.25), 2, { k: 70, drag: 0.8, damp: 0.02, maxAng: 0.8, turb: 0.18 });
      const tip = base.clone().addScaledVector(dir, len + 0.035);
      dyn.P.add(CYL(1, 1, 3), acc, M(tip, [-Math.PI / 2, 0, -s * 0.29, 'ZYX'], [0.065, 0.022, 0.065]), 0.012, false, { bone: c.base + 1 });
    }

    const badge = (p, y, z, disc) => {
      p.add(CYL(1, 1, 14), disc, M([0, y, z], [Math.PI / 2, 0, 0], [0.052, 0.012, 0.052]), 0.006);
      p.add(STAR(), 0xffffff, M([0, y + 0.003, z - 0.009], null, [0.036, 0.036, 0.008]), 0);
    };
    const torso = Pieces(os);
    torso.add(VEST_LATHE(), suit, M(null, null, [0.6, 0.99, 0.56]), 0.012);
    badge(torso, 0.25, -0.116, acc);
    for (const s of [-1, 1]) torso.add(SPH_XS(), suit, M([s * 0.11, 0.3, 0], null, 0.048), 0.011);
    const vest = lifeVest(os, acc, 0.66, 1, 0.62, 0);
    badge(vest, 0.3, -0.122, suit);
    const pelvis = Pieces(os);
    pelvis.add(SPH_LO(), suit, M([0, 0.05, 0.01], null, [0.12, 0.1, 0.11]), 0.012);

    const upperArm = Pieces(os);
    upperArm.add(CAPS(0.033, 0.31, 6), skin, M(), 0.011);
    const foreArm = Pieces(os);
    foreArm.add(CAPS(0.03, 0.31, 6), skin, M(), 0.011);
    foreArm.add(SPH_XS(), skin, M([0, 0.33, 0], null, [0.05, 0.045, 0.042]), 0.011);
    for (let k = 0; k < 4; k++) {
      const a = -0.8 + k * 0.53, d = dirN(Math.sin(a), Math.cos(a), k % 2 ? 0.3 : -0.3);
      const b = new V3(0, 0.335, 0).addScaledVector(d, 0.02);
      foreArm.add(CAPS(0.017, 0.05, 5), skin, M(b, qTo(AX_Y, d)), 0.009);
      foreArm.add(SPH_XS(), skin, M(b.clone().addScaledVector(d, 0.068), null, 0.029), 0.01); // gros bout de doigt
    }
    const thigh = Pieces(os);
    thigh.add(CAPS(0.035, 0.29, 6), skin, M(), 0.011);
    thigh.add(CAPS(0.046, 0.07, 7), suit, M(), 0.011);
    const shin = Pieces(os);
    shin.add(CAPS(0.032, 0.28, 6), skin, M(), 0.011);
    // grand pied-planche rectangulaire rayé
    const foot = Pieces(os);
    foot.add(SPH_XS(), skin, M([0, -0.02, 0], null, 0.042), 0.01);
    foot.add(BOX(), acc, M([0, -0.07, -0.17], null, [0.15, 0.05, 0.5]), 0.012);
    for (let k = 0; k < 9; k++) foot.add(BOX(), shade(INK, 0.2), M([0, -0.07, -0.39 + k * 0.053], null, [0.154, 0.054, 0.011]), 0);

    return {
      head: lit.build(), face: unlit.build(), hair: dyn.done(), torso: torso.build(), vest: vest.build(), pelvis: pelvis.build(),
      upperArm: upperArm.build(), foreArm: foreArm.build(), thigh: thigh.build(), shin: shin.build(), foot: foot.build(),
      rig: rigOf({
        headR: R, neckY: 0.39, headOff: [0, 0.2, -0.02], shoulder: [0.11, 0.3, 0], arm1: 0.31, arm2: 0.31, leg1: 0.29, leg2: 0.28,
        hip: [0.07, -0.01, -0.01], reach: 1.1, legReach: 1.18, footYaw: 0.28, roll: true, portrait: { D: 2.85, dy: 0.03 },
      }),
    };
  };

  // 2. Léna : bâton / tronc de bouleau très grand et très fin, petite tête allongée à deux brindilles,
  //    mains en rameaux, cravate rose, petits pieds à orteils.
  CREATURES.lena = (ch, os) => {
    const bark = ch.skin, wood = ch.hair, tie = ch.color, acc = ch.accent, mark = 0x3a3446;
    const R = 0.1, S = [1.0, 1.42, 0.95], hs = ellip(R, S);
    const lit = Pieces(os), unlit = Pieces(os), dyn = dynKit(os);
    lit.add(SPH(), bark, M(null, null, [R * S[0], R * S[1], R * S[2]]), 0.013);
    for (const s of [-1, 1]) {
      const d = dirN(s * 0.4, 0.12, -0.91);
      toonEye(unlit, hs(d, 0.96), d, 0.027, 0.034, 0.016);
      const dk = dirN(s * 0.62, -0.2, -0.76);
      unlit.add(SPH_T(), 0xff8fa8, M(hs(dk, 0.99), qTo(AX_NZ, dk), [0.022, 0.013, 0.006]), 0);
    }
    const dm = dirN(0, -0.3, -0.95);
    unlit.add(SPH_T(), INK, M(hs(dm, 1.0), qTo(AX_NZ, dm), [0.03, 0.006, 0.006]), 0); // bouche en trait
    // deux brindilles sur la tête, en Y
    for (const s of [-1, 1]) {
      const base = hs(dirN(s * 0.3, 1, 0), 0.92), dir = dirN(s * 0.45, 1, 0.05);
      const c = dyn.stick(base, dir, 0.15, 0.009, wood, 2, { k: 100, drag: 0.8, damp: 0.02, maxAng: 0.6, turb: 0.15 }, 0.008);
      dyn.P.add(CONE(), wood, M(base.clone().addScaledVector(dir, 0.105), qTo(AX_Y, dirN(s * 1.3, 0.8, 0)), [0.008, 0.055, 0.008]), 0.007, false, { bone: c.base + 1 });
      dyn.P.add(CONE(), wood, M(base.clone().addScaledVector(dir, 0.145), qTo(AX_Y, dirN(-s * 0.3, 1, 0)), [0.007, 0.04, 0.007]), 0.006, false, { bone: c.base + 1 });
    }

    const torso = Pieces(os);
    const trunk = LATHE('trunk', [[0, -0.03], [0.105, -0.03], [0.122, 0.0], [0.104, 0.06], [0.092, 0.2], [0.088, 0.45], [0.083, 0.7], [0.076, 0.77], [0.05, 0.8], [0.032, 0.83], [0, 0.84]]);
    torso.add(trunk, bark, M(null, null, [1, 1, 0.9]), 0.012);
    // lenticelles du bouleau (tirets sombres)
    const rnd = TT.rng(5);
    for (let k = 0; k < 16; k++) {
      const y = 0.05 + rnd() * 0.74, a = rnd() * Math.PI * 2;
      if (Math.sin(a) < -0.55 && y > 0.48) continue; // devant la cravate
      const r = y < 0.1 ? 0.1 : 0.09 - y * 0.012;
      const n = new V3(Math.cos(a), 0, Math.sin(a));
      torso.add(SPH_T(), mark, M([Math.cos(a) * r, y, Math.sin(a) * r * 0.9], qTo(AX_NZ, n), [0.024 + rnd() * 0.02, 0.0075, 0.006]), 0);
    }
    torso.add(SPH_XS(), tie, M([0, 0.69, -0.078], null, [0.026, 0.02, 0.014]), 0.008);
    torso.add(SPH_T(), tie, M([0, 0.585, -0.08], [-0.05, 0, 0], [0.032, 0.095, 0.012]), 0.008);
    for (const s of [-1, 1]) torso.add(SPH_XS(), bark, M([s * 0.07, 0.66, 0], null, 0.034), 0.009);
    const vest = lifeVest(os, acc, 0.53, 0.85, 0.5, 0.1);

    const upperArm = Pieces(os);
    upperArm.add(CAPS(0.022, 0.31, 5), bark, M(), 0.009);
    const foreArm = Pieces(os);
    foreArm.add(CAPS(0.02, 0.36, 5), bark, M(), 0.009);
    // doigts-rameaux
    for (let k = 0; k < 4; k++) {
      const a = -0.75 + k * 0.5, d = dirN(Math.sin(a), Math.cos(a), k % 2 ? 0.25 : -0.25);
      foreArm.add(CONE(), wood, M([0, 0.36, 0], qTo(AX_Y, d), [0.011, 0.085 - Math.abs(a) * 0.02, 0.011]), 0.007);
    }
    foreArm.add(CONE(), wood, M([0, 0.3, 0], qTo(AX_Y, dirN(1, 0.6, 0)), [0.009, 0.06, 0.009]), 0.006);
    const thigh = Pieces(os);
    thigh.add(CAPS(0.025, 0.25, 5), bark, M(), 0.009);
    const shin = Pieces(os);
    shin.add(CAPS(0.023, 0.24, 5), bark, M(), 0.009);
    const foot = Pieces(os);
    foot.add(SPH_XS(), bark, M([0, -0.03, -0.03], null, [0.042, 0.028, 0.058]), 0.009);
    for (const x of [-0.026, 0, 0.026]) foot.add(SPH_XS(), bark, M([x, -0.035, -0.085], null, 0.019), 0.008);

    return {
      head: lit.build(), face: unlit.build(), hair: dyn.done(), torso: torso.build(), vest: vest.build(), pelvis: null,
      upperArm: upperArm.build(), foreArm: foreArm.build(), thigh: thigh.build(), shin: shin.build(), foot: foot.build(),
      rig: rigOf({
        headR: 0.12, neckY: 0.8, headOff: [0, 0.16, 0], shoulder: [0.072, 0.66, 0], arm1: 0.31, arm2: 0.36, leg1: 0.25, leg2: 0.24,
        hip: [0.05, -0.02, 0], pitchK: 0.8, reach: 1.15, legReach: 1.0, roll: true, portrait: { D: 2.3, dy: -0.17 },
      }),
    };
  };

  // 3. Sacha : énorme ventre-boule, long cou très fin, petite tête à corne et touffes, deux immenses bras en arc,
  //    deux petites jambes.
  CREATURES.sacha = (ch, os) => {
    const skin = ch.skin, shorts = ch.color, tuft = ch.hair, acc = ch.accent;
    const R = 0.12, S = [1.2, 0.95, 1.0], hs = ellip(R, S);
    const lit = Pieces(os), unlit = Pieces(os), dyn = dynKit(os);
    lit.add(SPH(), skin, M(null, null, [R * S[0], R * S[1], R * S[2]]), 0.013);
    lit.add(CONE(), 0xfff0c8, M(hs(dirN(0, 1, 0.05), 0.9), qTo(AX_Y, dirN(0, 1, 0.12)), [0.032, 0.12, 0.032]), 0.01); // petite corne
    lit.add(SPH_XS(), shade(skin, -0.1), M(hs(dirN(0, -0.1, -1), 1.0), null, [0.018, 0.014, 0.014]), 0);
    for (const s of [-1, 1]) {
      const d = dirN(s * 0.36, 0.2, -0.91);
      toonEye(unlit, hs(d, 0.96), d, 0.03, 0.037, 0.018);
      // touffes de poils / moustaches de chaque côté
      for (let k = 0; k < 4; k++) {
        const base = hs(dirN(s, 0.27 * k - 0.3, 0.12 + 0.05 * k), 0.88);
        dyn.cone(base, dirN(s, -0.55 + 0.4 * k, 0.2), 0.2 - 0.02 * k, 0.03, 0.4, k % 2 ? shade(tuft, 0.25) : tuft, 2,
          { k: 70, drag: 1.4, damp: 0.015, maxAng: 0.9, turb: 0.25 }, 0.01);
      }
    }
    const dm = dirN(0, -0.45, -0.89);
    unlit.add(HALF_LOW(), 0x8a1830, M(hs(dm, 0.95), qTo(AX_NZ, dm), [0.04, 0.026, 0.02]), 0.005);

    const BC = new V3(0, 0.3, 0), BS = [0.37, 0.35, 0.355];
    const torso = Pieces(os);
    torso.add(SPH(), skin, M(BC, null, BS), 0.02);
    torso.add(DOME(1.35), shorts, M(BC, [Math.PI, 0, 0], [BS[0] * 1.02, BS[1] * 1.02, BS[2] * 1.02]), 0.012); // maillot (bas du ventre)
    for (const d of [dirN(-0.2, 0.95, -1), dirN(0.04, 0.12, -1)])
      torso.add(SPH_XS(), INK, M(BC.clone().add(new V3(d.x * BS[0], d.y * BS[1], d.z * BS[2])), null, 0.014), 0);
    torso.add(CAPS(0.034, 0.36, 7), skin, M([0, 0.62, 0]), 0.011); // long cou
    torso.add(SPH_XS(), skin, M([0, 0.93, 0], null, [0.07, 0.055, 0.055]), 0.011);
    // gilet en bouée autour du ventre
    const vest = Pieces(os);
    const buoy = LATHE('buoy', [[0.36, -0.03], [0.392, -0.022], [0.408, 0.04], [0.402, 0.11], [0.375, 0.17], [0.33, 0.205], [0.28, 0.215]], 16);
    vest.add(buoy, acc, M(BC, null, [1, 1, 0.96]), 0.014);
    for (const [y, r] of [[0.03, 0.412], [0.115, 0.404]]) {
      vest.add(TORUS(0.07, Math.PI * 2, 3, 16), shade(INK, 0.15), M([0, BC.y + y, 0], [Math.PI / 2, 0, 0], [r, r * 0.96, r]), 0);
      vest.add(SPH_T(), 0xf4f4f4, M([0, BC.y + y, -r * 0.96 - 0.014], null, [0.045, 0.03, 0.016]), 0);
    }

    const upperArm = Pieces(os);
    upperArm.add(BENT(0.066, 0.6, 0.11), skin, M(), 0.014);
    upperArm.add(SPH_XS(), skin, M(null, null, 0.066), 0.012);
    upperArm.add(SPH_XS(), skin, M([0, 0.6, 0], null, 0.07), 0.012);
    const foreArm = Pieces(os);
    foreArm.add(BENT(0.064, 0.6, 0.11), skin, M(), 0.014);
    foreArm.add(SPH_XS(), skin, M([0, 0.62, 0], null, [0.08, 0.088, 0.08]), 0.013);
    const thigh = Pieces(os);
    thigh.add(CAPS(0.046, 0.2, 7), skin, M(), 0.011);
    const shin = Pieces(os);
    shin.add(CAPS(0.042, 0.19, 7), skin, M(), 0.011);
    const foot = Pieces(os);
    foot.add(SPH_XS(), skin, M([0, -0.03, -0.045], null, [0.062, 0.048, 0.095]), 0.012);

    return {
      head: lit.build(), face: unlit.build(), hair: dyn.done(), torso: torso.build(), vest: vest.build(), pelvis: null,
      upperArm: upperArm.build(), foreArm: foreArm.build(), thigh: thigh.build(), shin: shin.build(), foot: foot.build(),
      rig: rigOf({
        headR: 0.13, neckY: 0.97, headOff: [0, 0.1, 0], shoulder: [0.04, 0.93, 0], arm1: 0.6, arm2: 0.6, leg1: 0.2, leg2: 0.19,
        hip: [0.13, 0.0, -0.06], armPole: [1.0, 0.35, 0.2], rideHand: [0.5, 0.0, -0.46], ridePole: [1, 0.5, 0.1], pitchK: 0.7, reach: 2.0, legReach: 0.82, roll: true, portrait: { D: 3.1, dy: -0.33 },
        seatVest: { pos: [0, 0.36, 0.66], rot: [0, 0, 0], scale: [0.6, 0.55, 0.6] }, // bouée posée à plat
      }),
    };
  };

  // 4. Noé : créature-feuille froissée / flamme — contour déchiqueté, cheveux en bataille, gros yeux,
  //    bras larges dentelés comme des feuilles.
  CREATURES.noe = (ch, os) => {
    const leaf = ch.skin, frill = 0x45b03a, hair = ch.hair, Hl = shade(hair, 0.25), acc = ch.accent;
    const R = 0.225, S = [1.02, 1.0, 0.95], hs = ellip(R, S);
    const lit = Pieces(os), unlit = Pieces(os), dyn = dynKit(os);
    lit.add(CRUMPLED(7, 0.11, 2), leaf, M(null, [0.3, 0.6, 0.1], [R * S[0], R * S[1], R * S[2]]), 0.017);
    const dl = dirN(-0.37, 0.08, -0.93), dr = dirN(0.36, 0.11, -0.93);
    toonEye(unlit, hs(dl, 1.0), dl, 0.08, 0.095, 0.03, [0.25, -0.45]);
    toonEye(unlit, hs(dr, 1.0), dr, 0.072, 0.086, 0.028, [-0.3, 0.2]);
    const dm = dirN(0.05, -0.47, -0.88);
    unlit.add(HALF_LOW(), 0x8a1830, M(hs(dm, 0.98), qTo(AX_NZ, dm, 0.18), [0.06, 0.035, 0.03]), 0.006);
    unlit.add(SPH_T(), 0xffffff, M(hs(dm, 1.04).add(new V3(0.012, 0.004, 0)), qTo(AX_NZ, dm, 0.18), [0.016, 0.012, 0.01]), 0);
    // cheveux en bataille
    const rnd = TT.rng(21);
    for (let g = 0; g < 4; g++) {
      const a = g * 1.7 + 0.4, d = dirN(Math.cos(a) * 0.6, 0.85, Math.sin(a) * 0.6 + 0.25);
      const p = hs(d, 1.08);
      const c = dyn.chain([p.clone().multiplyScalar(0.4), p], { k: 200, drag: 0.6, damp: 0.03, maxAng: 0.35, turb: 0.08 });
      dyn.P.add(CRUMPLED(31 + g, 0.22, 1), g % 2 ? hair : Hl, M(p, [g, g * 2, 0], [0.13, 0.1, 0.12]), 0.015, false, { bone: c.base });
    }
    for (let k = 0; k < 6; k++) {
      const a = k * 2.39996, y = 0.25 + 0.75 * rnd();
      const rr = Math.sqrt(1 - y * y);
      const d = new V3(Math.cos(a) * rr, y, Math.sin(a) * rr);
      if (d.z < -0.3 && d.y < 0.55) d.z = -0.3;
      d.normalize();
      const dir = d.clone().add(new V3(rnd() - 0.5, 0.35, 0.2 + rnd() * 0.3)).normalize();
      dyn.cone(hs(d, 0.86), dir, 0.16 + rnd() * 0.12, 0.06 + rnd() * 0.025, 0.35, k % 3 === 0 ? Hl : k % 3 === 1 ? hair : frill, 2,
        { k: 55 + rnd() * 40, drag: 1.2, damp: 0.015, maxAng: 0.8, turb: 0.25 });
    }

    for (const s of [-1, 1])
      for (let k = 0; k < 3; k++) {
        const d = dirN(s, -0.55 + 0.32 * k, 0.15);
        lit.add(CONE(), k % 2 ? frill : leaf, M(hs(d, 0.9), qTo(AX_Y, dirN(s, -0.6 + 0.45 * k, 0.1)), [0.045, 0.1, 0.02]), 0.01);
      }
    const torso = Pieces(os);
    torso.add(VEST_LATHE(), leaf, M(null, null, [0.72, 0.99, 0.66]), 0.012);
    for (const s of [-1, 1]) {
      torso.add(SAW(0.34, 0.03, 0.06, 5, 0.05, 0.03, 4), frill, M([s * 0.12, 0.0, 0.0], [0, 0, -s * 0.28], [s, 1, 1]), 0.01);
      torso.add(SPH_XS(), leaf, M([s * 0.15, 0.3, 0], null, 0.068), 0.012);
    }
    torso.add(SAW(0.12, 0.02, 0.02, 2, 0.04, 0.025, 9), frill, M([0, 0.36, 0.1], [0.5, Math.PI / 2, 0, 'YXZ']), 0.008); // crête dans le dos
    const pelvis = Pieces(os);
    pelvis.add(SPH_LO(), leaf, M([0, 0.05, 0.01], null, [0.16, 0.12, 0.15]), 0.012);
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      pelvis.add(CONE(), k % 2 ? frill : leaf, M([Math.cos(a) * 0.14, 0.02, Math.sin(a) * 0.13], qTo(AX_Y, dirN(Math.cos(a), -0.9, Math.sin(a))), [0.055, 0.12, 0.022]), 0.009);
    }
    const vest = lifeVest(os, acc, 0.8, 1, 0.74, 0);

    const upperArm = Pieces(os);
    upperArm.add(CAPS(0.044, 0.29, 7), leaf, M(), 0.011);
    upperArm.add(SAW(0.27, 0.025, 0.07, 4, 0.035, 0.028, 5), frill, M([0.02, 0.01, 0]), 0.009);
    const foreArm = Pieces(os);
    foreArm.add(CAPS(0.04, 0.29, 7), leaf, M(), 0.011);
    foreArm.add(SAW(0.33, 0.05, 0.17, 5, 0.05, 0.03, 6), frill, M([0.02, 0.0, 0]), 0.009);
    foreArm.add(SAW(0.33, 0.03, 0.1, 4, 0.045, 0.03, 16), frill, M([-0.02, 0.0, 0], null, [-1, 1, 1]), 0.009);
    foreArm.add(CRUMPLED(9, 0.15, 1), leaf, M([0, 0.31, 0], null, [0.065, 0.06, 0.05]), 0.011);
    const thigh = Pieces(os);
    thigh.add(CAPS(0.05, 0.25, 7), leaf, M(), 0.011);
    thigh.add(SAW(0.22, 0.02, 0.04, 3, 0.03, 0.025, 7), frill, M([0.03, 0.02, 0]), 0.008);
    const shin = Pieces(os);
    shin.add(CAPS(0.045, 0.23, 7), leaf, M(), 0.011);
    shin.add(SAW(0.2, 0.02, 0.035, 3, 0.03, 0.025, 8), frill, M([0.03, 0.02, 0]), 0.008);
    const foot = Pieces(os);
    foot.add(SPH_XS(), leaf, M([0, -0.035, -0.05], null, [0.065, 0.045, 0.1]), 0.011);
    for (const x of [-0.03, 0, 0.03]) foot.add(CONE(), hair, M([x, -0.05, -0.13], qTo(AX_Y, dirN(x * 3, -0.15, -1)), [0.02, 0.06, 0.015]), 0.008);

    return {
      head: lit.build(), face: unlit.build(), hair: dyn.done(), torso: torso.build(), vest: vest.build(), pelvis: pelvis.build(),
      upperArm: upperArm.build(), foreArm: foreArm.build(), thigh: thigh.build(), shin: shin.build(), foot: foot.build(),
      rig: rigOf({
        headR: R, neckY: 0.4, headOff: [0, 0.245, -0.02], shoulder: [0.15, 0.3, 0], arm1: 0.29, arm2: 0.29, leg1: 0.25, leg2: 0.23,
        roll: true, portrait: { D: 2.4, dy: -0.05 },
      }),
    };
  };

  // --- guidon (partagé jet ski / pilote pour placer les mains) ---
  const HB_POS = new V3(0, 0.55, -0.43);
  const HB_TILT = 0.35;
  const HB_MAX = 0.42;
  const GRIP = [0.35, 0.15, 0.02];
  const RIDER_POS = new V3(0, 0.5, 0.2);
  const _hbPivot = new THREE.Object3D();
  const _hbYaw = new THREE.Object3D();
  _hbPivot.add(_hbYaw);
  _hbPivot.position.copy(HB_POS);
  _hbPivot.rotation.x = HB_TILT;
  function gripInRider(steer, side, out) {
    _hbYaw.rotation.y = -steer * HB_MAX;
    _hbPivot.updateMatrixWorld(true);
    return out.set(side * GRIP[0], GRIP[1], GRIP[2]).applyMatrix4(_hbYaw.matrixWorld).sub(RIDER_POS);
  }

  // --- IK deux segments ---
  const _ikD = new V3(), _ikP = new V3(), _dir = new V3();
  function solveIK(a, target, l1, l2, pole, outMid, outEnd) {
    _ikD.subVectors(target, a);
    let dist = _ikD.length();
    if (dist < 1e-6) { _ikD.set(0, -1, 0); dist = 1e-6; } else _ikD.divideScalar(dist);
    dist = TT.clamp(dist, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
    const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    _ikP.copy(pole).addScaledVector(_ikD, -pole.dot(_ikD));
    if (_ikP.lengthSq() < 1e-8) _ikP.set(0, 0, -1);
    _ikP.normalize();
    outMid.copy(a).addScaledVector(_ikD, x).addScaledVector(_ikP, h);
    outEnd.copy(a).addScaledVector(_ikD, dist);
  }
  function placeSeg(mesh, a, b) {
    mesh.position.copy(a);
    _dir.subVectors(b, a).normalize();
    mesh.quaternion.setFromUnitVectors(AX_Y, _dir);
  }

  // comme placeSeg, mais le +X local du segment pointe à l'opposé de `away` (le membre « bombe » vers l'extérieur du
  // coude), à défaut vers le pôle de l'IK : orientation stable des pièces non axisymétriques (lames, bras arqués)
  const _rx = new V3(), _rz = new V3(), _rm = new THREE.Matrix4();
  function placeSegRoll(mesh, a, b, away, pole) {
    mesh.position.copy(a);
    _dir.subVectors(b, a).normalize();
    _rx.subVectors(a, away).addScaledVector(_dir, -_rx.dot(_dir));
    if (_rx.lengthSq() < 1e-6) _rx.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
    if (_rx.lengthSq() < 1e-10) { mesh.quaternion.setFromUnitVectors(AX_Y, _dir); return; }
    _rx.normalize();
    _rz.crossVectors(_rx, _dir);
    mesh.quaternion.setFromRotationMatrix(_rm.makeBasis(_rx, _dir, _rz));
  }

  const riderGeomCache = new Map();
  function riderGeoms(ch, os) {
    const key = ch.id + '|' + os;
    let g = riderGeomCache.get(key);
    if (!g) riderGeomCache.set(key, (g = buildRiderGeoms(ch, os)));
    return g;
  }

  const _sh = new V3(), _hj = new V3(), _tg = new V3(), _ch = new V3(), _mid = new V3(), _end = new V3(), _pole = new V3();
  const _ank = new V3();

  // ---------------------------------------------------------------------------
  // Physique des cheveux : verlet en espace monde, sous-pas 120 Hz, zéro allocation par frame.
  // Gravité « déjà dans la forme de repos » : seule la différence (tête inclinée) est appliquée ; en vol libre la tête
  // tombe et les mèches flottent, à l'atterrissage elles s'écrasent puis rebondissent. Vent relatif = traînée de l'air
  // immobile (+ turbulence ∝ vitesse) → à 20 m/s les mèches filent vers l'arrière.
  const HAIR_HZ = 120;
  const TORSO_C = new V3(0, 0.2, 0.04), TORSO_R = 0.27;
  const _hp = new V3(), _hq = new THREE.Quaternion(), _hs = new V3(), _hv = new V3(), _hg = new V3(), _hd = new V3();
  const _ht = new V3(), _hr = new V3(), _hx = new V3(), _htc = new V3(), _hinv = new THREE.Matrix4(), _hl = new V3(), _hl2 = new V3();
  const _UPY = new V3(0, 1, 0);

  function createHairSim(D, head, body, bones, headR) {
    const chains = D.chains;
    let np = 0;
    for (const c of chains) np += c.joints.length;
    const X = new Float32Array(np * 3), PV = new Float32Array(np * 3), REST = new Float32Array(np * 3);
    const RD = new Float32Array(np * 3), LEN = new Float32Array(np), RAD = new Float32Array(np);
    const info = [];
    let o = 0;
    for (const c of chains) {
      const n = c.joints.length;
      info.push({ start: o, n, c, cosMax: Math.cos(c.maxAng), sinMax: Math.sin(c.maxAng) });
      for (let j = 0; j < n; j++) {
        const J = c.joints[j], i = o + j;
        REST[i * 3] = J.x; REST[i * 3 + 1] = J.y; REST[i * 3 + 2] = J.z;
        RAD[i] = Math.min(headR * 1.08, J.length() * 0.97);
        if (j > 0) {
          _hd.subVectors(J, c.joints[j - 1]);
          LEN[i] = _hd.length();
          _hd.normalize();
          RD[i * 3] = _hd.x; RD[i * 3 + 1] = _hd.y; RD[i * 3 + 2] = _hd.z;
        }
      }
      o += n;
    }
    const restDirs = [];
    for (let i = 0; i < np; i++) restDirs.push(new V3(RD[i * 3], RD[i * 3 + 1], RD[i * 3 + 2]));
    const headPrev = new V3();
    let inited = false, hPrev = 1 / HAIR_HZ, time = 0;

    const frame = () => {
      head.updateWorldMatrix(true, false);
      head.matrixWorld.decompose(_hp, _hq, _hs);
    };
    function writeBones() {
      _hinv.copy(head.matrixWorld).invert();
      for (const it of info) {
        for (let j = 0; j < it.n - 1; j++) {
          const a = it.start + j, b = a + 1;
          const bone = bones[it.c.base + j];
          _hl.set(X[a * 3], X[a * 3 + 1], X[a * 3 + 2]).applyMatrix4(_hinv);
          _hl2.set(X[b * 3], X[b * 3 + 1], X[b * 3 + 2]).applyMatrix4(_hinv).sub(_hl);
          if (_hl2.lengthSq() < 1e-12) continue;
          _hl2.normalize();
          bone.position.copy(_hl);
          bone.quaternion.setFromUnitVectors(restDirs[b], _hl2);
        }
      }
    }
    function reset() {
      frame();
      for (let i = 0; i < np; i++) {
        _hx.set(REST[i * 3], REST[i * 3 + 1], REST[i * 3 + 2]).applyQuaternion(_hq).add(_hp);
        X[i * 3] = PV[i * 3] = _hx.x; X[i * 3 + 1] = PV[i * 3 + 1] = _hx.y; X[i * 3 + 2] = PV[i * 3 + 2] = _hx.z;
      }
      headPrev.copy(_hp);
      hPrev = 1 / HAIR_HZ;
      inited = true;
      writeBones();
    }
    function update(dt) {
      if (!(dt > 0)) return;
      if (dt > 1 / 30) dt = 1 / 30;
      frame();
      if (!inited || _hp.distanceToSquared(headPrev) > 36) { reset(); return; }
      // vitesse de la tête, gravité résiduelle (inclinaison), centre du torse
      _hv.subVectors(_hp, headPrev).divideScalar(dt);
      const speed = _hv.length();
      _hg.copy(_UPY).applyQuaternion(_hq).sub(_UPY).multiplyScalar(TT.CONFIG.gravity || 9.81);
      _htc.copy(TORSO_C).applyMatrix4(body.matrixWorld);
      const steps = Math.max(1, Math.ceil(dt * HAIR_HZ - 1e-6));
      const h = dt / steps;
      for (let s = 1; s <= steps; s++) {
        const f = s / steps;
        _ht.lerpVectors(headPrev, _hp, f); // centre de tête interpolé
        time += h;
        const vr = h / hPrev, h2 = h * h;
        for (let ci = 0; ci < info.length; ci++) {
          const it = info[ci], c = it.c, st = it.start;
          // ancre
          _hx.set(REST[st * 3], REST[st * 3 + 1], REST[st * 3 + 2]).applyQuaternion(_hq).add(_ht);
          X[st * 3] = PV[st * 3] = _hx.x; X[st * 3 + 1] = PV[st * 3 + 1] = _hx.y; X[st * 3 + 2] = PV[st * 3 + 2] = _hx.z;
          const tb = speed * c.turb;
          for (let j = 1; j < it.n; j++) {
            const i = st + j, i3 = i * 3;
            _hx.set(REST[i3], REST[i3 + 1], REST[i3 + 2]).applyQuaternion(_hq).add(_ht); // cible de repos
            const ph = time + i * 0.37 + ci * 1.1;
            const ax = tb * (Math.sin(ph * 11.3) + 0.5 * Math.sin(ph * 23.7));
            const ay = tb * 0.6 * Math.sin(ph * 7.9 + 1.3);
            const az = tb * (Math.sin(ph * 9.1 + 2.1) + 0.5 * Math.sin(ph * 17.3));
            for (let k = 0; k < 3; k++) {
              const x = X[i3 + k], p = PV[i3 + k];
              const vel = (x - p) / hPrev;
              const air = k === 0 ? ax : k === 1 ? ay : az;
              const tgt = k === 0 ? _hx.x : k === 1 ? _hx.y : _hx.z;
              const g = k === 0 ? _hg.x : k === 1 ? _hg.y : _hg.z;
              const acc = c.k * (tgt - x) + g + c.drag * (air - vel);
              PV[i3 + k] = x;
              X[i3 + k] = x + (x - p) * vr * (1 - c.damp) + acc * h2;
            }
          }
          // contraintes : longueur, cône angulaire autour de la forme de repos, collisions tête / dos
          for (let j = 1; j < it.n; j++) {
            const i = st + j, i3 = i * 3, q3 = (i - 1) * 3;
            _hr.set(X[i3] - X[q3], X[i3 + 1] - X[q3 + 1], X[i3 + 2] - X[q3 + 2]);
            const l = _hr.length();
            if (l < 1e-9) _hr.copy(restDirs[i]).applyQuaternion(_hq);
            else _hr.divideScalar(l);
            _hl.copy(restDirs[i]).applyQuaternion(_hq);
            const dot = _hr.dot(_hl);
            if (dot < it.cosMax) {
              _hr.addScaledVector(_hl, -dot);
              if (_hr.lengthSq() < 1e-12) _hr.set(1, 0, 0);
              _hr.normalize().multiplyScalar(it.sinMax).addScaledVector(_hl, it.cosMax);
            }
            let nx = X[q3] + _hr.x * LEN[i], ny = X[q3 + 1] + _hr.y * LEN[i], nz = X[q3 + 2] + _hr.z * LEN[i];
            // tête
            let dx = nx - _ht.x, dy = ny - _ht.y, dz = nz - _ht.z, d2 = dx * dx + dy * dy + dz * dz;
            if (d2 < RAD[i] * RAD[i] && d2 > 1e-12) {
              const kf = RAD[i] / Math.sqrt(d2);
              nx = _ht.x + dx * kf; ny = _ht.y + dy * kf; nz = _ht.z + dz * kf;
            }
            if (c.torso) {
              dx = nx - _htc.x; dy = ny - _htc.y; dz = nz - _htc.z;
              d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < TORSO_R * TORSO_R && d2 > 1e-12) {
                const kf = TORSO_R / Math.sqrt(d2);
                nx = _htc.x + dx * kf; ny = _htc.y + dy * kf; nz = _htc.z + dz * kf;
              }
            }
            // la correction ne doit pas injecter d'énergie : on décale aussi la position précédente
            PV[i3] += (nx - X[i3]) * 0.85; PV[i3 + 1] += (ny - X[i3 + 1]) * 0.85; PV[i3 + 2] += (nz - X[i3 + 2]) * 0.85;
            X[i3] = nx; X[i3 + 1] = ny; X[i3 + 2] = nz;
          }
        }
        hPrev = h;
      }
      headPrev.copy(_hp);
      writeBones();
    }
    return { update, reset };
  }

  function attachHair(D, head, body, headR) {
    if (!D) return null;
    const container = new THREE.Group();
    container.name = 'hairBones';
    head.add(container);
    const bones = [new THREE.Bone()], inv = [new THREE.Matrix4()];
    container.add(bones[0]);
    for (const c of D.chains)
      for (let j = 0; j < c.joints.length - 1; j++) {
        const b = new THREE.Bone(), J = c.joints[j];
        b.position.copy(J);
        container.add(b);
        bones.push(b);
        inv.push(new THREE.Matrix4().makeTranslation(-J.x, -J.y, -J.z));
      }
    const skel = new THREE.Skeleton(bones, inv);
    const ident = new THREE.Matrix4();
    const mesh = new THREE.SkinnedMesh(D.built.geometry, LIT());
    mesh.bind(skel, ident);
    mesh.frustumCulled = false;
    container.add(mesh);
    if (D.built.outline) {
      const o = new THREE.SkinnedMesh(D.built.outline, INKMAT());
      o.bind(skel, ident);
      o.frustumCulled = false;
      o.renderOrder = -1;
      o.userData.isOutline = true;
      o.raycast = () => {};
      mesh.add(o);
    }
    return createHairSim(D, head, body, bones, headR);
  }

  // --- nage : temporaires (zéro allocation par frame) ---
  const _bq = new THREE.Quaternion(), _bm = new THREE.Matrix4(), _rel = new V3(), _ldir = new V3();
  const _fq = new THREE.Quaternion(), _FLIP = new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), Math.PI);
  const AX_Z = new V3(0, 0, 1);
  const PRONE = Math.PI / 2 - 0.2; // corps presque à plat ventre, épaules un peu relevées
  const smooth01 = (x) => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };
  // segment [a,b] → progression 0..1 (lissée) de u
  const seg01 = (u, a, b) => smooth01((u - a) / (b - a));
  const bump = (u, c, w) => { const d = (u - c) / w; return d * d < 1 ? (1 - d * d) * (1 - d * d) : 0; };
  function lerp3(out, a, b, t) { return out.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t); }
  // brasse : cibles des mains (repère buste, relatif à l'épaule, côté droit) et des chevilles (repère bassin)
  const BR_F = [0.05, 0.52, -0.1], BR_W = [0.4, 0.24, -0.16], BR_C = [0.07, 0.06, -0.24];
  const BR_E = [0.08, -0.46, 0.0], BR_R = [0.2, -0.24, 0.2], BR_K = [0.34, -0.4, 0.04];
  const _ta = new V3(), _tb = new V3();

  function createRider(character, opts) {
    const ch = resolveChar(character);
    const os = (opts && opts.outlineScale) || 1;
    const G = riderGeoms(ch, os);
    const R = G.rig || RIG0;
    const SH = R.shoulder, HJ = R.hip, AK = R.ankle, AP = R.armPole;
    // segment de membre : roulis libre (pilotes humains, historique) ou contrôlé (créatures : +X local = côté bombé)
    const seg = R.roll ? placeSegRoll : placeSeg;
    const root = new THREE.Group();
    root.name = 'rider:' + ch.id;

    const feet = [];
    for (const side of [-1, 1]) {
      const f = partMesh(G.foot);
      f.position.set(side * AK[0], AK[1], AK[2]);
      root.add(f);
      feet.push(f);
    }
    const hips = new THREE.Group();
    root.add(hips);
    if (G.pelvis) hips.add(partMesh(G.pelvis));
    const body = new THREE.Group();
    body.rotation.order = 'ZXY';
    hips.add(body);
    body.add(partMesh(G.torso));
    const vest = partMesh(G.vest);
    vest.name = 'vest';
    body.add(vest);
    const neck = new THREE.Group();
    neck.rotation.order = 'YXZ';
    neck.position.set(0, R.neckY, 0);
    body.add(neck);
    const head = partMesh(G.head);
    head.position.set(R.headOff[0], R.headOff[1], R.headOff[2]);
    head.add(partMesh(G.face, true));
    neck.add(head);
    const hair = attachHair(G.hair, head, body, R.headR);

    const arms = [], legs = [];
    for (const side of [-1, 1]) {
      const up = partMesh(G.upperArm), lo = partMesh(G.foreArm);
      root.add(up, lo);
      arms.push({ side, up, lo });
      const th = partMesh(G.thigh), sh = partMesh(G.shin);
      root.add(th, sh);
      legs.push({ side, th, sh });
    }

    function setPose(pose) {
      pose = pose || {};
      const lean = TT.clamp(pose.lean || 0, -0.9, 0.9);
      const steer = TT.clamp(pose.steer || 0, -1, 1);
      const crouch = TT.clamp(pose.crouch || 0, 0, 1);
      const cheer = TT.clamp(pose.cheer || 0, 0, 1);

      hips.position.set(lean * 0.06 + steer * 0.02, -0.055 * crouch + 0.04 * cheer, 0.035 * crouch);
      hips.rotation.set(0, 0, 0);
      const pitch = TT.lerp(-(0.3 + 0.3 * crouch), 0.06, cheer) * R.pitchK;
      const roll = -(lean * 0.65 + steer * 0.12);
      body.rotation.set(pitch, -steer * 0.14, roll);
      neck.rotation.set(-pitch * 0.85 + 0.14 * cheer, -steer * 0.5, -roll * 0.45);
      hips.updateMatrix();
      body.updateMatrix();

      for (const a of arms) {
        const s = a.side;
        _sh.set(s * SH[0], SH[1], SH[2]).applyMatrix4(body.matrix).applyMatrix4(hips.matrix);
        gripInRider(steer, s, _tg);
        _ch.set(s * 0.3, 0.46, -0.08).add(_sh);
        _tg.lerp(_ch, cheer);
        _pole.set(s * AP[0], AP[1], AP[2]).lerp(_ch.set(s, -0.1, 0.25), cheer);
        solveIK(_sh, _tg, R.arm1, R.arm2, _pole, _mid, _end);
        seg(a.up, _sh, _mid, _end, _pole);
        seg(a.lo, _mid, _end, _sh, _pole);
      }
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i], s = l.side;
        _hj.set(s * HJ[0], HJ[1], HJ[2]).applyMatrix4(hips.matrix);
        _ank.set(s * AK[0], AK[1], AK[2]);
        _pole.set(s * 0.55, 0.6, -0.6);
        solveIK(_hj, _ank, R.leg1, R.leg2, _pole, _mid, _end);
        seg(l.th, _hj, _mid, _end, _pole);
        seg(l.sh, _mid, _end, _hj, _pole);
        feet[i].position.set(s * AK[0], AK[1], AK[2]);
        if (R.footYaw) feet[i].quaternion.setFromAxisAngle(AX_Y, -s * R.footYaw);
        else feet[i].quaternion.identity();
      }
    }

    // Pose de nage (repère du pilote : avant −Z, origine ≈ poitrine à la surface ; le corps est allongé à plat ventre).
    // sp = { style: 'crawl'|'breast', phase (rad, avance avec les mouvements), stroke 0..1 (amplitude ; 0 = surplace),
    //        dive 0..1 (position de plongeon : bras tendus devant, jambes serrées) }
    function setSwimPose(sp) {
      sp = sp || {};
      const breast = sp.style === 'breast';
      const ph = isFinite(sp.phase) ? sp.phase : 0;
      const amp = TT.clamp(sp.stroke == null ? 1 : sp.stroke, 0, 1);
      const dive = TT.clamp(sp.dive || 0, 0, 1);
      const u = (((ph / (Math.PI * 2)) % 1) + 1) % 1; // cycle 0..1
      let lift = 0, roll = 0, breathe = 0;
      if (breast) lift = bump(u, 0.5, 0.25) * amp; // la tête sort au moment où les bras reviennent
      else {
        roll = Math.sin(ph) * 0.42 * amp;
        breathe = Math.max(0, Math.sin(ph - 0.5)) * 0.75 * amp; // tourne la tête pour respirer d'un côté
      }
      hips.position.set(0, -0.02 + 0.04 * lift, 0.26);
      hips.rotation.set(-PRONE + 0.12 * lift - 0.15 * dive, 0, 0);
      body.rotation.set(0.05 * lift, roll * (1 - dive), 0);
      const headUp = breast ? 1.12 + 0.12 * lift : 0.92;
      neck.rotation.set(TT.lerp(headUp, 0.25, dive), -roll * 0.6 * (1 - dive), breathe * (1 - dive));
      hips.updateMatrix();
      body.updateMatrix();
      _bm.multiplyMatrices(hips.matrix, body.matrix);
      _bq.multiplyQuaternions(hips.quaternion, body.quaternion);

      for (const a of arms) {
        const s = a.side;
        _sh.set(s * SH[0], SH[1], SH[2]);
        if (breast) {
          if (u < 0.35) lerp3(_rel, BR_F, BR_W, seg01(u, 0, 0.35));
          else if (u < 0.55) lerp3(_rel, BR_W, BR_C, seg01(u, 0.35, 0.55));
          else if (u < 0.8) lerp3(_rel, BR_C, BR_F, seg01(u, 0.55, 0.8));
          else lerp3(_rel, BR_F, BR_F, 0);
          _ta.set(0.3, 0.3, -0.2); // surplace : petits mouvements de godille
          _ta.x += 0.06 * Math.sin(ph * 2);
          _rel.lerp(_ta, 1 - amp);
          _pole.set(s, -0.1, 0.5);
        } else {
          const th = ph + (s > 0 ? Math.PI : 0);
          const sn = Math.sin(th), cs = Math.cos(th);
          _rel.set(0.13 - 0.08 * sn, 0.13 + 0.4 * cs, sn > 0 ? -0.27 * sn : -0.42 * sn); // retour aérien bien haut
          _ta.set(0.27, 0.26 + 0.05 * cs, -0.2 + 0.05 * sn);
          _rel.lerp(_ta, 1 - amp);
          // coude haut pendant le retour aérien, coude sorti pendant la traction
          if (sn < 0) _pole.set(s * 0.6, -0.2, 1);
          else _pole.set(s * 0.9, 0.1, 0.3);
        }
        _rel.x *= s;
        _rel.lerp(_tb.set(s * 0.035, 0.6, -0.02), dive); // bras tendus devant, mains jointes
        if (R.reach !== 1) _rel.multiplyScalar(R.reach);
        _tg.copy(_sh).add(_rel).applyMatrix4(_bm);
        _sh.applyMatrix4(_bm);
        _pole.applyQuaternion(_bq);
        solveIK(_sh, _tg, R.arm1, R.arm2, _pole, _mid, _end);
        seg(a.up, _sh, _mid, _end, _pole);
        seg(a.lo, _mid, _end, _sh, _pole);
      }
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i], s = l.side;
        _hj.set(s * HJ[0], HJ[1], HJ[2]);
        if (breast) {
          if (u < 0.35) lerp3(_rel, BR_E, BR_E, 0);
          else if (u < 0.6) lerp3(_rel, BR_E, BR_R, seg01(u, 0.35, 0.6));
          else if (u < 0.75) lerp3(_rel, BR_R, BR_K, seg01(u, 0.6, 0.75));
          else if (u < 0.88) lerp3(_rel, BR_K, BR_E, seg01(u, 0.75, 0.88));
          else lerp3(_rel, BR_E, BR_E, 0);
          _ta.set(0.16, -0.38, 0.06 + 0.05 * Math.sin(ph * 2 + s)); // surplace : pédalage doux
          _rel.lerp(_ta, 1 - amp);
          _pole.set(s, -0.2, -0.7);
        } else {
          const k = Math.sin(ph * 2 + (s > 0 ? Math.PI : 0)) * (0.05 + 0.07 * amp);
          _rel.set(0.09, -0.44, k + 0.03);
          _pole.set(s * 0.15, 0, -1);
        }
        _rel.x *= s;
        _rel.lerp(_tb.set(s * 0.05, -0.48, 0.02), dive);
        if (R.legReach !== 1) _rel.multiplyScalar(R.legReach);
        _tg.copy(_hj).add(_rel).applyMatrix4(hips.matrix);
        _hj.applyMatrix4(hips.matrix);
        _pole.applyQuaternion(hips.quaternion);
        solveIK(_hj, _tg, R.leg1, R.leg2, _pole, _mid, _end);
        seg(l.th, _hj, _mid, _end, _pole);
        seg(l.sh, _mid, _end, _hj, _pole);
        // pied dans le prolongement de la jambe, pointe tendue, semelle vers le ciel
        const f = feet[i];
        f.position.copy(_end);
        _ldir.subVectors(_end, _mid).normalize();
        _fq.setFromUnitVectors(AX_Z, _ldir);
        f.quaternion.multiplyQuaternions(_fq, _FLIP);
      }
    }

    function setVest(on) {
      vest.visible = on !== false;
    }

    // Pose « à califourchon sur la carapace d'une tortue géante » (repère du pilote : avant −Z, origine = point d'assise
    // sur le dôme). rp = { lean (rad, gîte), steer −1..1, speed 0..1 (penché en avant avec la vitesse), phase (rad, petit
    // rebond au rythme des nageoires) }. Mains posées sur le bord avant de la carapace, genoux écartés le long du dôme.
    function setRidePose(rp) {
      rp = rp || {};
      const lean = TT.clamp(rp.lean || 0, -0.8, 0.8);
      const steer = TT.clamp(rp.steer || 0, -1, 1);
      const sp = TT.clamp(rp.speed || 0, 0, 1);
      const bob = Math.sin(rp.phase || 0);
      hips.position.set(steer * 0.03, 0.02 + 0.012 * bob * sp, 0);
      hips.rotation.set(0.12, 0, 0); // bassin suit la pente du dôme
      const pitch = (-(0.5 + 0.28 * sp) - 0.03 * bob * sp) * R.pitchK;
      const roll = -(lean * 0.6 + steer * 0.16);
      body.rotation.set(pitch, -steer * 0.12, roll);
      neck.rotation.set(-pitch * 0.8 + 0.05, -steer * 0.45, -roll * 0.4);
      hips.updateMatrix();
      body.updateMatrix();
      _bm.multiplyMatrices(hips.matrix, body.matrix);
      for (const a of arms) {
        const s = a.side;
        _sh.set(s * SH[0], SH[1], SH[2]).applyMatrix4(_bm);
        _tg.set(s * (R.rideHand[0] - steer * s * 0.04), R.rideHand[1] + 0.02 * bob * sp, R.rideHand[2] - 0.04 * sp);
        _pole.set(s * R.ridePole[0], R.ridePole[1], R.ridePole[2]);
        solveIK(_sh, _tg, R.arm1, R.arm2, _pole, _mid, _end);
        seg(a.up, _sh, _mid, _end, _pole);
        seg(a.lo, _mid, _end, _sh, _pole);
      }
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i], s = l.side;
        _hj.set(s * HJ[0], HJ[1], HJ[2]).applyMatrix4(hips.matrix);
        _ank.set(s * 0.43, -0.3, -0.14);
        _pole.set(s, 0.35, -0.55);
        solveIK(_hj, _ank, R.leg1, R.leg2, _pole, _mid, _end);
        seg(l.th, _hj, _mid, _end, _pole);
        seg(l.sh, _mid, _end, _hj, _pole);
        const f = feet[i];
        f.position.copy(_end);
        f.quaternion.setFromAxisAngle(AX_Y, -s * 0.35);
      }
    }

    root.userData.character = ch;
    root.userData.rig = R;
    root.userData.parts = { hips, body, neck, head, feet, vest, arms, legs };
    root.userData.setPose = setPose;
    root.userData.setSwimPose = setSwimPose;
    root.userData.setRidePose = setRidePose;
    root.userData.setVest = setVest;
    root.userData.swimStyle = ch.swim === 'breast' ? 'breast' : 'crawl';
    // à appeler une fois par frame APRÈS avoir placé le modèle (et appliqué setPose)
    root.userData.updateHair = hair ? hair.update : () => {};
    root.userData.resetHair = hair ? hair.reset : () => {};
    setPose({});
    return root;
  }

  // ---------------------------------------------------------------------------
  // Jet ski
  // ---------------------------------------------------------------------------
  const HULL_STERN = 1.5, HULL_LEN = 3.1, HULL_HALF_W = 0.6;
  function hullW(t) {
    if (t < 0.38) return 0.5 + 0.1 * Math.sin((Math.PI / 2) * (t / 0.38));
    const s = (t - 0.38) / 0.62;
    return HULL_HALF_W * (1 - s * s);
  }
  const keelY = (t) => (t < 0.55 ? -0.345 : -0.345 + 0.3 * Math.pow((t - 0.55) / 0.45, 1.6));
  const gunY = (t) => 0.24 + 0.17 * t * t;

  function ringPts(t) {
    const z0 = HULL_STERN - HULL_LEN * t;
    const w = hullW(t), k = keelY(t), g = gunY(t), wf = w / HULL_HALF_W;
    const s = t > 0.38 ? (t - 0.38) / 0.62 : 0;
    const rake = 0.3 * s * s * s;
    const P = (x, y) => [x, y, z0 + rake * TT.clamp((g + 0.07 - y) / (g + 0.07 - k), 0, 1)];
    return {
      keel: P(0, k),
      p1: P(0.45 * w, k + 0.065 * wf),
      chine: P(0.86 * w, k + 0.15 * wf),
      mid: P(0.98 * w, Math.max(k + 0.16 * wf, -0.08)),
      p3: P(1.0 * w, Math.max(k + 0.17 * wf, 0.02)),
      p4: P(1.0 * w, 0.1),
      p5: P(0.985 * w, g - 0.055),
      gun: P(0.93 * w, g),
      p7: P(0.6 * w, g + 0.06),
      top: P(0, g + 0.09),
    };
  }
  const L = (p) => [-p[0], p[1], p[2]];

  let hullData = null;
  function getHullData() {
    if (hullData) return hullData;
    const N = 17;
    const rings = [];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      rings.push(ringPts(1 - Math.pow(1 - u, 1.35)));
    }
    const strip = (pick) => {
      const m = pick(rings[0]).length;
      const pos = [], index = [];
      for (const r of rings) for (const p of pick(r)) pos.push(p[0], p[1], p[2]);
      for (let i = 0; i < N - 1; i++)
        for (let j = 0; j < m - 1; j++) {
          const a = i * m + j, b = (i + 1) * m + j, c = (i + 1) * m + j + 1, d = i * m + j + 1;
          index.push(a, b, d, b, c, d);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(index);
      g.computeVertexNormals();
      return g;
    };
    const d = {
      bottom: strip((r) => [L(r.chine), L(r.p1), r.keel, r.p1, r.chine]),
      sideR: strip((r) => [r.chine, r.mid, r.p3]),
      sideL: strip((r) => [L(r.p3), L(r.mid), L(r.chine)]),
      stripeR: strip((r) => [r.p3, r.p4]),
      stripeL: strip((r) => [L(r.p4), L(r.p3)]),
      upperR: strip((r) => [r.p4, r.p5, r.gun]),
      upperL: strip((r) => [L(r.gun), L(r.p5), L(r.p4)]),
      deck: strip((r) => [r.gun, r.p7, r.top, L(r.p7), L(r.gun)]),
    };
    // tableau arrière (transom), plan z = HULL_STERN
    const r0 = rings[0];
    const order = ['keel', 'p1', 'chine', 'mid', 'p3', 'p4', 'p5', 'gun', 'p7', 'top'];
    const contour = [];
    for (const k of order) contour.push(r0[k]);
    for (let i = order.length - 2; i >= 1; i--) contour.push(L(r0[order[i]]));
    const faces = THREE.ShapeUtils.triangulateShape(contour.map((p) => new THREE.Vector2(p[0], p[1])), []);
    const tpos = [], tnor = [], tidx = [];
    for (const p of contour) { tpos.push(p[0], p[1], HULL_STERN); tnor.push(0, 0, 1); }
    for (const f of faces) {
      const A = contour[f[0]], B = contour[f[1]], Cc = contour[f[2]];
      const cz = (B[0] - A[0]) * (Cc[1] - A[1]) - (B[1] - A[1]) * (Cc[0] - A[0]);
      if (cz >= 0) tidx.push(f[0], f[1], f[2]);
      else tidx.push(f[0], f[2], f[1]);
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(tpos, 3));
    tg.setAttribute('normal', new THREE.Float32BufferAttribute(tnor, 3));
    tg.setIndex(tidx);
    d.transom = tg;
    // pare-chocs : tube le long du plat-bord, fermé autour de la poupe
    const pts = [];
    for (let i = 0; i < N; i++) { const p = rings[i].gun; pts.push(new V3(p[0] + 0.02, p[1] - 0.012, p[2])); }
    for (let i = N - 2; i >= 0; i--) { const p = rings[i].gun; pts.push(new V3(-p[0] - 0.02, p[1] - 0.012, p[2])); }
    d.bumper = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 34, 0.04, 4, true);
    d.ring = (t) => ringPts(t);
    hullData = d;
    return d;
  }

  function buildHull(ch) {
    const H = getHullData();
    const main = ch.color, acc = ch.accent;
    const white = 0xf7f4ee, dark = 0x2b3047, rub = shade(INK, 0.12);
    const I = M();
    const p = Pieces(1);
    const T = 0.03;
    p.add(H.bottom, dark, I, T).add(H.sideR, white, I, T).add(H.sideL, white, I, T);
    p.add(H.stripeR, acc, I, T).add(H.stripeL, acc, I, T);
    p.add(H.upperR, main, I, T).add(H.upperL, main, I, T);
    p.add(H.deck, main, I, T).add(H.transom, white, I, T);
    p.add(H.bumper, rub, I, 0.012);
    // capot avant (couleur accent) + bulle de pare-brise
    p.add(DOME(Math.PI * 0.6), acc, M([0, 0.385, -0.87], null, [0.28, 0.16, 0.5]), 0.02);
    p.add(SPH_LO(), 0x24365a, M([0, 0.47, -0.52], [-0.35, 0, 0], [0.19, 0.09, 0.14]), 0.012);
    // selle
    p.add(CAPS(0.2, 0.92, 10, 2), shade(INK, 0.1), M([0, 0.385, -0.28], [Math.PI / 2, 0, 0], [1.12, 1, 0.6]), 0.018);
    // plate-forme arrière + buse du jet
    p.add(CYL(0.075, 0.095, 10), 0x3a3d52, M([0, -0.14, HULL_STERN + 0.06], [Math.PI / 2, 0, 0], [1, 0.2, 1]), 0.012);
    p.add(CYL(0.055, 0.055, 10), 0x111018, M([0, -0.14, HULL_STERN + 0.161], [Math.PI / 2, 0, 0], [1, 0.005, 1]), 0);
    // cale-pieds (repose-pieds) en accent sombre
    for (const s of [-1, 1]) p.add(SPH_T(), shade(main, -0.35), M([s * 0.33, 0.335, -0.12], null, [0.13, 0.025, 0.32]), 0);
    return p.build();
  }

  function buildHandlebar(ch) {
    const p = Pieces(1);
    p.add(CYL(0.05, 0.065, 8), shade(INK, 0.15), M([0, 0.02, 0], null, [1, 0.2, 1]), 0.01);
    p.add(SPH_XS(), ch.color, M([0, GRIP[1], 0.0], null, [0.13, 0.05, 0.075]), 0.012);
    p.add(CYL(0.02, 0.02, 8), 0xd0d6e2, M([0, GRIP[1], GRIP[2]], [0, 0, Math.PI / 2], [1, 0.62, 1]), 0);
    for (const s of [-1, 1])
      p.add(CAPS(0.034, 0.1, 7), shade(INK, 0.05), M([s * (GRIP[0] - 0.05), GRIP[1], GRIP[2]], [0, 0, -s * Math.PI / 2], 1), 0.01);
    return p.build();
  }

  function decalTexture(ch) {
    return C('decal:' + ch.id, () => {
      const cv = document.createElement('canvas');
      cv.width = 256; cv.height = 128;
      const g = cv.getContext('2d');
      const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
      const ink = css(INK);
      // traits de vitesse
      g.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        g.strokeStyle = ink; g.lineWidth = 18;
        g.beginPath(); g.moveTo(118, 34 + k * 30); g.lineTo(246 - k * 26, 34 + k * 30); g.stroke();
        g.strokeStyle = css(ch.accent); g.lineWidth = 10;
        g.beginPath(); g.moveTo(118, 34 + k * 30); g.lineTo(246 - k * 26, 34 + k * 30); g.stroke();
      }
      // badge avec numéro
      g.fillStyle = '#ffffff'; g.strokeStyle = ink; g.lineWidth = 9;
      g.beginPath(); g.arc(64, 64, 54, 0, Math.PI * 2); g.fill(); g.stroke();
      const idx = charIndex(ch);
      const label = idx >= 0 ? String(idx + 1) : ch.name.charAt(0).toUpperCase();
      g.font = 'italic 900 84px "Arial Black", Impact, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 10; g.lineJoin = 'round'; g.strokeStyle = ink;
      g.strokeText(label, 66, 70);
      g.fillStyle = css(ch.color);
      g.fillText(label, 66, 70);
      // nom
      g.font = 'italic 900 30px "Arial Black", Impact, sans-serif';
      g.textAlign = 'left';
      g.lineWidth = 7;
      g.strokeText(ch.name.toUpperCase(), 124, 66);
      g.fillStyle = '#ffffff';
      g.fillText(ch.name.toUpperCase(), 124, 66);
      const tex = new THREE.CanvasTexture(cv);
      tex.anisotropy = 4;
      return tex;
    });
  }

  function buildDecalGeom() {
    return C('decalGeom', () => {
      const t = (HULL_STERN - 0.62) / HULL_LEN;
      const x = hullW(t) + 0.012;
      const w = 0.6, h = 0.25, y = 0.115, z = 0.62;
      // deux plans (tribord / bâbord), texte lisible des deux côtés
      const pos = [], uv = [], nor = [];
      const quad = (side) => {
        const ux = side > 0 ? -1 : 1; // direction locale "droite du texte" en z
        const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
        for (const [a, b] of corners) {
          pos.push(side * x, y + b * h, z + ux * a * w);
          uv.push(a + 0.5, b + 0.5);
          nor.push(side, 0, 0);
        }
      };
      quad(1); quad(-1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
      g.computeBoundingSphere();
      return g;
    });
  }

  const skiGeomCache = new Map();
  function skiGeoms(ch) {
    let g = skiGeomCache.get(ch.id);
    if (!g) {
      const tex = decalTexture(ch);
      g = {
        hull: buildHull(ch),
        bar: buildHandlebar(ch),
        decalMat: new THREE.MeshToonMaterial({
          map: tex, gradientMap: TT.toonGradient(), transparent: true, alphaTest: 0.35,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        }),
      };
      skiGeomCache.set(ch.id, g);
    }
    return g;
  }

  function createJetSki(character) {
    const ch = resolveChar(character);
    const G = skiGeoms(ch);
    const group = new THREE.Group();
    group.name = 'jetski:' + ch.id;
    group.add(partMesh(G.hull));
    const decal = new THREE.Mesh(buildDecalGeom(), G.decalMat);
    group.add(decal);

    const pivot = new THREE.Group();
    pivot.position.copy(HB_POS);
    pivot.rotation.x = HB_TILT;
    const yaw = new THREE.Group();
    pivot.add(yaw);
    yaw.add(partMesh(G.bar));
    group.add(pivot);

    const rider = createRider(ch);
    rider.position.copy(RIDER_POS);
    group.add(rider);
    // gilet posé à plat sur l'arrière de la selle (visible seulement quand le pilote est parti nager)
    const seatVest = partMesh(riderGeoms(ch, 1).vest);
    seatVest.name = 'seatVest';
    seatVest.position.set(0, 0.585, 0.64);
    seatVest.rotation.set(-Math.PI / 2 + 0.08, 0, 0.04);
    seatVest.scale.set(1.02, 0.98, 0.5);
    const sv = rider.userData.rig.seatVest;
    if (sv) {
      seatVest.position.fromArray(sv.pos);
      seatVest.rotation.fromArray(sv.rot);
      seatVest.scale.fromArray(sv.scale);
    }
    seatVest.visible = false;
    group.add(seatVest);

    const nozzle = new THREE.Object3D();
    nozzle.name = 'nozzle';
    nozzle.position.set(0, -0.1, HULL_STERN + 0.17);
    group.add(nozzle);

    group.userData.character = ch;
    group.userData.rider = rider;
    group.userData.handlebar = yaw;
    group.userData.nozzle = nozzle;
    group.userData.setPose = (pose) => {
      yaw.rotation.y = -TT.clamp((pose && pose.steer) || 0, -1, 1) * HB_MAX;
      rider.userData.setPose(pose);
    };
    group.userData.setPose({});
    group.userData.seatVest = seatVest;
    group.userData.riderPosition = RIDER_POS;
    // onRider = true : gilet sur le pilote ; false : gilet laissé sur la selle
    group.userData.setVest = (onRider) => {
      const on = onRider !== false;
      rider.userData.setVest(on);
      seatVest.visible = !on;
    };
    group.userData.updateHair = rider.userData.updateHair;
    group.userData.resetHair = rider.userData.resetHair;
    return group;
  }

  // ---------------------------------------------------------------------------
  // Portrait (buste ¾ face, fond transparent) → dataURL PNG 256×256
  // ---------------------------------------------------------------------------
  let lin2srgb = null;
  function renderPortrait(character, renderer) {
    const ch = resolveChar(character);
    let own = false;
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      own = true;
    }
    const S = 512, OUT = 256;
    const scene = new THREE.Scene();
    const rider = createRider(ch, { outlineScale: 0.6 });
    rider.userData.setPose({ cheer: 1 });
    const parts = rider.userData.parts;
    parts.neck.rotation.set(0.06, -0.22, 0.05);
    scene.add(rider);
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.15);
    sun.position.set(-0.9, 1.6, -1.6);
    scene.add(sun);
    scene.add(new THREE.HemisphereLight(TT.PALETTE.skyMid, TT.PALETTE.horizon, 0.6));

    rider.updateMatrixWorld(true);
    const target = new V3();
    parts.head.getWorldPosition(target);
    const pp = rider.userData.rig.portrait; // cadrage propre aux créatures (oreilles, grand cou…)
    if (pp) target.y += pp.dy;
    else target.y -= 0.07;
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
    const a = 0.5, D = pp ? pp.D : 2.2;
    cam.position.set(target.x + Math.sin(a) * D, target.y + 0.18, target.z - Math.cos(a) * D);
    cam.lookAt(target);

    const rt = new THREE.WebGLRenderTarget(S, S, { depthBuffer: true });
    const prevRT = renderer.getRenderTarget();
    const prevColor = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    const prevAutoClear = renderer.autoClear;
    let url = '';
    try {
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(scene, cam);
      const buf = new Uint8Array(S * S * 4);
      renderer.readRenderTargetPixels(rt, 0, 0, S, S, buf);
      // conversion linéaire → sRGB si le rendu écran est en sRGB (le render target est linéaire)
      if (renderer.outputEncoding === THREE.sRGBEncoding) {
        if (!lin2srgb) {
          lin2srgb = new Uint8Array(256);
          for (let i = 0; i < 256; i++) {
            const c = i / 255;
            lin2srgb[i] = Math.round(255 * (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
          }
        }
        for (let i = 0; i < buf.length; i += 4) {
          buf[i] = lin2srgb[buf[i]]; buf[i + 1] = lin2srgb[buf[i + 1]]; buf[i + 2] = lin2srgb[buf[i + 2]];
        }
      }
      const big = document.createElement('canvas');
      big.width = S; big.height = S;
      const bctx = big.getContext('2d');
      const img = bctx.createImageData(S, S);
      const row = S * 4;
      for (let y = 0; y < S; y++) img.data.set(buf.subarray((S - 1 - y) * row, (S - y) * row), y * row); // Y inversé
      bctx.putImageData(img, 0, 0);
      const out = document.createElement('canvas');
      out.width = OUT; out.height = OUT;
      const octx = out.getContext('2d');
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(big, 0, 0, OUT, OUT);
      url = out.toDataURL('image/png');
    } finally {
      renderer.setRenderTarget(prevRT);
      renderer.setClearColor(prevColor, prevAlpha);
      renderer.autoClear = prevAutoClear;
      rt.dispose();
      if (own) renderer.dispose();
    }
    return url;
  }

  function countTriangles(obj, withOutlines) {
    let n = 0;
    obj.traverse((o) => {
      if (!o.isMesh || (!withOutlines && o.userData.isOutline)) return;
      const g = o.geometry;
      n += (g.index ? g.index.count : g.attributes.position.count) / 3;
    });
    return n;
  }

  TT.Models = {
    createJetSki,
    createRider,
    renderPortrait,
    countTriangles,
    dims: { length: HULL_LEN, width: HULL_HALF_W * 2, seatHeight: RIDER_POS.y, riderPosition: RIDER_POS.clone() },
  };
})();
