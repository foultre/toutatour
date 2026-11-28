// TOUTATOUR — niveau 8 « Le monde de Karaoun » : créatures, parasol et arbres à nourriture dessinés par Eliot.
// API : TT.KaraounArt.{ kinds, create(kind, opts), createFood(kind), isTree(kind), fruitOf, triangles }
// Chaque modèle = un SkinnedMesh toon (couleurs par sommet) + un SkinnedMesh non éclairé (yeux, bouches, dents)
// + une coque de contour encrée unique, tous liés au même squelette : 2 à 4 draw calls par instance.
// Géométries et matériaux construits une fois par (kind, qualité) et partagés ; chaque instance n'a que son squelette.
// Repère : origine au sol (y = 0), face vers +Z. update() n'alloue rien.
(function () {
  'use strict';
  const TT = window.TT;
  if (!TT || !window.THREE) return;
  const V3 = THREE.Vector3;
  const PI = Math.PI, TAU = PI * 2;
  const INK = TT.PALETTE.ink;
  const clamp = TT.clamp, damp = TT.damp;

  const KINDS = ['rajotour', 'larwai', 'rojar', 'bouboule', 'parasol', 'sucettier', 'arbre_viande', 'arbre_burger'];
  const FRUIT = { sucettier: 'sucette', arbre_viande: 'viande', arbre_burger: 'burger' };
  const REGROW = 20; // s

  // ---------------------------------------------------------------------------
  // Outils de construction (jamais appelés dans update)
  // ---------------------------------------------------------------------------
  const AX_Y = new V3(0, 1, 0), AX_Z = new V3(0, 0, 1);
  const _bq = new THREE.Quaternion(), _be = new THREE.Euler(), _bs = new V3(), _bp = new V3(), _bd = new V3();
  // matrice : position [x,y,z] | V3, rotation [x,y,z] | Quaternion, échelle nombre | [x,y,z]
  function M(pos, rot, scale) {
    if (rot && rot.isQuaternion) _bq.copy(rot);
    else if (rot) _bq.setFromEuler(_be.set(rot[0] || 0, rot[1] || 0, rot[2] || 0, rot[3] || 'XYZ'));
    else _bq.identity();
    if (scale == null) _bs.set(1, 1, 1);
    else if (typeof scale === 'number') _bs.setScalar(scale);
    else _bs.set(scale[0], scale[1], scale[2]);
    if (!pos) _bp.set(0, 0, 0);
    else if (pos.isVector3) _bp.copy(pos);
    else _bp.set(pos[0], pos[1], pos[2]);
    return new THREE.Matrix4().compose(_bp, _bq, _bs);
  }
  function qTo(from, dir, roll) {
    const q = new THREE.Quaternion().setFromUnitVectors(from, _bd.copy(dir).normalize());
    if (roll) q.multiply(new THREE.Quaternion().setFromAxisAngle(from, roll));
    return q;
  }
  const v3 = (x, y, z) => new V3(x, y, z);
  const dirN = (x, y, z) => new V3(x, y, z).normalize();
  // pièce unitaire orientée +Y posée de a vers b, rayon r (rz : aplatissement)
  function segM(a, b, r, rz) {
    const d = _bd.subVectors(b, a), L = d.length();
    return M(a, new THREE.Quaternion().setFromUnitVectors(AX_Y, d.normalize()), [r, L, rz == null ? r : rz]);
  }
  // repère orthonormé (x, y, z) → quaternion
  function qBasis(x, y, z) {
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  }

  const GC = new Map();
  const G = (key, fn) => { let g = GC.get(key); if (!g) GC.set(key, (g = fn())); return g; };
  const sN = (n, q, min) => Math.max(min || 3, Math.round(n * q));

  const sph = (w, h) => G(`sph${w}_${h}`, () => new THREE.SphereGeometry(1, w, h));
  const hemiLow = (w, h) => G(`hl${w}_${h}`, () => new THREE.SphereGeometry(1, w, h, 0, TAU, PI / 2, PI / 2));
  const hemiUp = (w, h) => G(`hu${w}_${h}`, () => new THREE.SphereGeometry(1, w, h, 0, TAU, 0, PI / 2));
  const cyl = (s, hs) => G(`cyl${s}_${hs || 1}`, () => new THREE.CylinderGeometry(1, 1, 1, s, hs || 1).translate(0, 0.5, 0));
  const cylOpen = (s) => G(`cylo${s}`, () => new THREE.CylinderGeometry(1, 1, 1, s, 1, true).translate(0, 0.5, 0));
  const cone = (s) => G(`cone${s}`, () => new THREE.ConeGeometry(1, 1, s, 1).translate(0, 0.5, 0));
  const ico = (d) => G(`ico${d}`, () => new THREE.IcosahedronGeometry(1, d));
  const circle = (s) => G(`circ${s}`, () => new THREE.CircleGeometry(1, s));
  const box = () => G('box', () => new THREE.BoxGeometry(1, 1, 1));
  const torus = (tube, arc, rs, ts) => G(`tor${tube}_${arc}_${rs}_${ts}`, () => new THREE.TorusGeometry(1, tube, rs, ts, arc));
  // capsule : extrémité basse à l'origine, s'étend sur +Y (longueur totale len + 2r)
  const caps = (r, len, cs, rs) => G(`caps${r}_${len}_${cs}_${rs}`, () => new THREE.CapsuleGeometry(r, len, cs, rs).translate(0, len / 2 + r, 0));

  // normales lissées par position (coutures UV des sphères déformées)
  function smoothNormals(g) {
    g.computeVertexNormals();
    const p = g.attributes.position.array, n = g.attributes.normal.array, cnt = p.length / 3;
    const acc = new Map(), keys = new Array(cnt);
    for (let i = 0; i < cnt; i++) {
      const k = Math.round(p[i * 3] * 1e4) + ',' + Math.round(p[i * 3 + 1] * 1e4) + ',' + Math.round(p[i * 3 + 2] * 1e4);
      keys[i] = k;
      let s = acc.get(k);
      if (!s) acc.set(k, (s = [0, 0, 0]));
      s[0] += n[i * 3]; s[1] += n[i * 3 + 1]; s[2] += n[i * 3 + 2];
    }
    for (let i = 0; i < cnt; i++) {
      const s = acc.get(keys[i]), l = Math.hypot(s[0], s[1], s[2]) || 1;
      n[i * 3] = s[0] / l; n[i * 3 + 1] = s[1] / l; n[i * 3 + 2] = s[2] / l;
    }
    return g;
  }
  // copie déformée : fn(v: V3 modifiable, i)
  function deform(src, fn) {
    const g = src.clone(), p = g.attributes.position, v = new V3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); fn(v, i); p.setXYZ(i, v.x, v.y, v.z); }
    return smoothNormals(g);
  }
  // tube effilé le long d'une courbe Catmull-Rom (points V3, rayons par point), fermé aux deux bouts
  function tube(pts, radii, rs, per) {
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const N = Math.max(2, (pts.length - 1) * (per || 4) + 1);
    const fr = curve.computeFrenetFrames(N - 1, false);
    const pos = [], nor = [], idx = [];
    const P = new V3(), nv = new V3();
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      curve.getPointAt(u, P);
      const f = u * (radii.length - 1), k = Math.min(radii.length - 2, Math.floor(f));
      const r = radii[k] + (radii[k + 1] - radii[k]) * (f - k);
      for (let j = 0; j <= rs; j++) {
        const a = (j / rs) * TAU;
        nv.copy(fr.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(fr.binormals[i], Math.sin(a));
        pos.push(P.x + nv.x * r, P.y + nv.y * r, P.z + nv.z * r);
        nor.push(nv.x, nv.y, nv.z);
      }
    }
    for (let i = 0; i < N - 1; i++)
      for (let j = 0; j < rs; j++) {
        const a = i * (rs + 1) + j, b = a + rs + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    // bouchons
    for (const end of [0, 1]) {
      const i = end ? N - 1 : 0;
      curve.getPointAt(end, P);
      const t = fr.tangents[i], s = end ? 1 : -1, c = pos.length / 3;
      pos.push(P.x, P.y, P.z); nor.push(t.x * s, t.y * s, t.z * s);
      for (let j = 0; j < rs; j++) {
        const a = i * (rs + 1) + j;
        if (end) idx.push(a, a + 1, c); else idx.push(a + 1, a, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    return g;
  }
  // géométrie retournée (intérieur visible) : normales inversées, ordre des sommets inversé
  function flipped(src) {
    const g = src.clone(), n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
    const I = g.index.array;
    for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
    return g;
  }
  // forme 2D (points [x,y]) extrudée sur z ∈ [-d/2, d/2]
  function extrude(pts, d) {
    const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 1 });
    g.translate(0, 0, -d / 2);
    return g;
  }
  // décalque posé sur une surface paramétrée : contour [a,b] → map(a, b, outPos, outNormal)
  function decal(contour, map, off, sub) {
    const ctr = contour.map((p) => new THREE.Vector2(p[0], p[1]));
    if (THREE.ShapeUtils.isClockWise(ctr)) ctr.reverse();
    const tris = THREE.ShapeUtils.triangulateShape(ctr, []);
    const pos = [], nor = [], idx = [], P = new V3(), N = new V3();
    for (const v of ctr) { map(v.x, v.y, P, N); P.addScaledVector(N, off); pos.push(P.x, P.y, P.z); nor.push(N.x, N.y, N.z); }
    for (const t of tris) idx.push(t[0], t[1], t[2]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    // orientation : la face doit regarder la normale
    const a = new V3().fromArray(pos, idx[0] * 3), b = new V3().fromArray(pos, idx[1] * 3), c = new V3().fromArray(pos, idx[2] * 3);
    const fn = b.sub(a).cross(c.sub(a));
    if (fn.dot(new V3().fromArray(nor, idx[0] * 3)) < 0) {
      const I = g.index.array;
      for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
    }
    return g;
  }

  // ---------------------------------------------------------------------------
  // Rig : os + pièces {g, color (hex | fn(lx,ly,lz)), m, t (contour), skin, face (couleur par triangle), uv}
  // ---------------------------------------------------------------------------
  function Rig(q, outlineK) {
    const bones = [], names = {};
    const L = { lit: [], unlit: [], candy: [], ink: [] };
    const ok = outlineK == null ? 1 : outlineK;
    const R = {
      q, bones, names, L, extra: {},
      bone(name, parent, p, quat) {
        names[name] = bones.length;
        bones.push({ name, parent: parent == null ? -1 : names[parent], p: p.clone(), q: quat ? quat.clone() : new THREE.Quaternion() });
        return name;
      },
      chain(list, joints) { return { chain: list.map((n) => names[n]), joints: joints.map((j) => j.clone()) }; },
      add(layer, g, color, m, t, skin, opt) {
        const sk = typeof skin === 'string' ? names[skin] : skin == null ? 0 : skin;
        L[layer].push({ g, color, m, t: (t || 0) * ok, skin: sk, face: !!(opt && opt.face), uv: opt && opt.uv });
        return R;
      },
    };
    return R;
  }

  const _sa = new V3(), _sb = new V3(), _sc = new V3();
  function skinW(sk, v, SI, SW, o) {
    if (typeof sk === 'number') { SI[o] = sk; SW[o] = 1; return; }
    const J = sk.joints, B = sk.chain, nseg = J.length - 1;
    let best = 0, bu = 0, bd = Infinity;
    for (let j = 0; j < nseg; j++) {
      _sa.subVectors(J[j + 1], J[j]);
      const u = clamp(_sb.subVectors(v, J[j]).dot(_sa) / Math.max(1e-9, _sa.lengthSq()), 0, 1);
      const d = _sc.copy(J[j]).addScaledVector(_sa, u).distanceToSquared(v);
      if (d < bd) { bd = d; best = j; bu = u; }
    }
    const bi = (j) => B[Math.min(B.length - 1, j)];
    SI[o] = bi(best);
    if (bu < 0.5 && best > 0) { SW[o] = 0.5 + bu; SI[o + 1] = bi(best - 1); SW[o + 1] = 0.5 - bu; }
    else if (bu >= 0.5 && best < nseg - 1) { SW[o] = 1.5 - bu; SI[o + 1] = bi(best + 1); SW[o + 1] = bu - 0.5; }
    else SW[o] = 1;
  }

  const _col = new THREE.Color();
  function prep(p) {
    if (p.face && p.g.index) p.g = p.g.toNonIndexed();
    return p;
  }
  function bake(list, skinned, withUV) {
    let nv = 0, ni = 0;
    for (const p of list) { prep(p); const n = p.g.attributes.position.count; nv += n; ni += p.g.index ? p.g.index.count : n; }
    if (!nv) return null;
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const uv = withUV ? new Float32Array(nv * 2) : null;
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
    const SI = skinned ? new Uint16Array(nv * 4) : null, SW = skinned ? new Float32Array(nv * 4) : null;
    const nm = new THREE.Matrix3(), v = new V3(), lv = new V3();
    let vb = 0, ib = 0;
    for (const p of list) {
      const g = p.g, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index;
      const n = P.count, cnt = I ? I.count : n;
      nm.getNormalMatrix(p.m);
      const flip = p.m.determinant() < 0;
      const fnc = typeof p.color === 'function';
      if (!fnc) _col.setHex(p.color);
      for (let i = 0; i < n; i++) {
        lv.fromBufferAttribute(P, i);
        v.copy(lv).applyMatrix4(p.m);
        const o = (vb + i) * 3;
        pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z;
        if (SI) skinW(p.skin, v, SI, SW, (vb + i) * 4);
        v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
        nor[o] = v.x; nor[o + 1] = v.y; nor[o + 2] = v.z;
        if (fnc && !p.face) _col.setHex(p.color(lv.x, lv.y, lv.z));
        if (fnc && p.face && i % 3 === 0) {
          const cx = (P.getX(i) + P.getX(i + 1) + P.getX(i + 2)) / 3, cy = (P.getY(i) + P.getY(i + 1) + P.getY(i + 2)) / 3, cz = (P.getZ(i) + P.getZ(i + 1) + P.getZ(i + 2)) / 3;
          _col.setHex(p.color(cx, cy, cz));
        }
        col[o] = _col.r; col[o + 1] = _col.g; col[o + 2] = _col.b;
        if (uv) {
          const c = p.uv || [0, 0, 1, 1];
          uv[(vb + i) * 2] = c[0] + (U ? U.getX(i) : 0.5) * c[2];
          uv[(vb + i) * 2 + 1] = c[1] + (U ? U.getY(i) : 0.5) * c[3];
        }
      }
      for (let k = 0; k < cnt; k += 3) {
        const a = I ? I.getX(k) : k, b = I ? I.getX(k + 1) : k + 1, d = I ? I.getX(k + 2) : k + 2;
        idx[ib + k] = vb + a; idx[ib + k + 1] = vb + (flip ? d : b); idx[ib + k + 2] = vb + (flip ? b : d);
      }
      vb += n; ib += cnt;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (SI) { geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4)); geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4)); }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.2;
    return geo;
  }
  // coque de contour unique : toutes les pièces t > 0 (toutes couches), extrudées le long des normales moyennées
  function bakeInk(list, skinned) {
    let nv = 0, ni = 0;
    for (const p of list) { prep(p); const n = p.g.attributes.position.count; nv += n; ni += p.g.index ? p.g.index.count : n; }
    if (!nv) return null;
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), thk = new Float32Array(nv);
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
    const SI = skinned ? new Uint16Array(nv * 4) : null, SW = skinned ? new Float32Array(nv * 4) : null;
    const nm = new THREE.Matrix3(), v = new V3();
    let vb = 0, ib = 0;
    for (const p of list) {
      const g = p.g, P = g.attributes.position, N = g.attributes.normal, I = g.index;
      const n = P.count, cnt = I ? I.count : n;
      nm.getNormalMatrix(p.m);
      const flip = p.m.determinant() < 0;
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(P, i).applyMatrix4(p.m);
        const o = (vb + i) * 3;
        pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z;
        if (SI) skinW(p.skin, v, SI, SW, (vb + i) * 4);
        v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
        nor[o] = v.x; nor[o + 1] = v.y; nor[o + 2] = v.z;
        thk[vb + i] = p.t;
      }
      for (let k = 0; k < cnt; k += 3) {
        const a = I ? I.getX(k) : k, b = I ? I.getX(k + 1) : k + 1, d = I ? I.getX(k + 2) : k + 2;
        idx[ib + k] = vb + a; idx[ib + k + 1] = vb + (flip ? d : b); idx[ib + k + 2] = vb + (flip ? b : d);
      }
      vb += n; ib += cnt;
    }
    const groups = new Map(), gid = new Int32Array(nv), sums = [];
    for (let i = 0; i < nv; i++) {
      const k = Math.round(pos[i * 3] * 4000) + '_' + Math.round(pos[i * 3 + 1] * 4000) + '_' + Math.round(pos[i * 3 + 2] * 4000);
      let gI = groups.get(k);
      if (gI === undefined) { gI = sums.length / 3; groups.set(k, gI); sums.push(0, 0, 0); }
      sums[gI * 3] += nor[i * 3]; sums[gI * 3 + 1] += nor[i * 3 + 1]; sums[gI * 3 + 2] += nor[i * 3 + 2];
      gid[i] = gI;
    }
    for (let i = 0; i < nv; i++) {
      const gI = gid[i];
      v.set(sums[gI * 3], sums[gI * 3 + 1], sums[gI * 3 + 2]);
      if (v.lengthSq() < 1e-8) v.set(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]);
      v.normalize().multiplyScalar(thk[i]);
      pos[i * 3] += v.x; pos[i * 3 + 1] += v.y; pos[i * 3 + 2] += v.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (SI) { geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4)); geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(SW, 4)); }
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.boundingSphere.radius *= 1.2;
    return geo;
  }

  function compile(R, skinned) {
    const all = [].concat(R.L.lit, R.L.unlit, R.L.candy, R.L.ink).filter((p) => p.t > 0);
    const out = {
      lit: bake(R.L.lit, skinned, false),
      unlit: bake(R.L.unlit, skinned, false),
      candy: bake(R.L.candy, skinned, true),
      ink: bakeInk(all, skinned),
    };
    if (skinned) {
      const W = R.bones.map((b) => new THREE.Matrix4().compose(b.p, b.q, new V3(1, 1, 1)));
      out.bones = R.bones.map((b, i) => {
        const loc = b.parent < 0 ? W[i].clone() : W[b.parent].clone().invert().multiply(W[i]);
        const lp = new V3(), lq = new THREE.Quaternion(), ls = new V3();
        loc.decompose(lp, lq, ls);
        return { name: b.name, parent: b.parent, lp, lq };
      });
      out.inverses = W.map((w) => w.clone().invert());
      out.names = R.names;
    }
    out.extra = R.extra;
    return out;
  }

  // ---------------------------------------------------------------------------
  // Matériaux (jeux séparés skinned / statique : pas de bascule de programme)
  // ---------------------------------------------------------------------------
  let atlasTex = null;
  // 4 sucettes en spirale (2 × 2 cases) : [fond, spirale]
  const CANDY = [[0xe02a78, 0xe8e0ea], [0xe01818, 0xf0b010], [0x1a62e0, 0xe8e0ea], [0x1fa030, 0xf0d040]];
  const hexCss = (h) => '#' + h.toString(16).padStart(6, '0');
  function candyAtlas() {
    if (atlasTex) return atlasTex;
    const S = 256, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    for (let k = 0; k < 4; k++) {
      const cx = (k % 2) * 128 + 64, cy = Math.floor(k / 2) * 128 + 64;
      g.fillStyle = hexCss(CANDY[k][0]);
      g.fillRect(cx - 64, cy - 64, 128, 128);
      g.strokeStyle = hexCss(CANDY[k][1]);
      g.lineWidth = 10; g.lineCap = 'round';
      g.beginPath();
      const turns = 3.2;
      for (let i = 0; i <= 260; i++) {
        const a = (i / 260) * turns * TAU, r = 4 + (i / 260) * 56;
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
      g.fillStyle = hexCss(CANDY[k][1]);
      g.beginPath(); g.arc(cx, cy, 7, 0, TAU); g.fill();
    }
    atlasTex = new THREE.CanvasTexture(c);
    atlasTex.anisotropy = 4;
    return atlasTex;
  }
  const candyCell = (k) => { k %= 4; return [(k % 2) * 0.5, 1 - (Math.floor(k / 2) + 1) * 0.5, 0.5, 0.5]; };

  const MS = {};
  function mats(kind) {
    if (MS[kind]) return MS[kind];
    const grad = TT.toonGradient();
    MS[kind] = {
      lit: new THREE.MeshToonMaterial({ color: 0xffffff, vertexColors: true, gradientMap: grad }),
      unlit: new THREE.MeshBasicMaterial({ vertexColors: true }),
      candy: new THREE.MeshToonMaterial({ color: 0xffffff, map: candyAtlas(), gradientMap: grad }),
      ink: new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide }),
    };
    return MS[kind];
  }

  // ---------------------------------------------------------------------------
  // Pièces réutilisables
  // ---------------------------------------------------------------------------
  // œil toon : blanc + pupille + reflet ; c = centre, d = direction du regard ; couche unlit ; skin = os de l'œil / pupille
  function eye(R, c, d, w, h, pupil, skinEye, skinPupil, t, look) {
    const q = qTo(AX_Z, d), lx = look ? look[0] : 0, ly = look ? look[1] : 0;
    const right = new V3(1, 0, 0).applyQuaternion(q), up = new V3(0, 1, 0).applyQuaternion(q);
    const at = (dx, dy, dd) => c.clone().addScaledVector(right, dx).addScaledVector(up, dy).addScaledVector(d, dd);
    const hs = sN(12, R.q, 8), vs = sN(8, R.q, 5);
    R.add('unlit', sph(hs, vs), 0xffffff, M(c, q, [w, h, w * 0.6]), t == null ? 0.012 : t, skinEye);
    R.add('unlit', sph(sN(10, R.q, 6), sN(6, R.q, 4)), 0x17121f, M(at(lx * w * 0.45, ly * h * 0.45, w * 0.4), q, [pupil, pupil * 1.15, pupil * 0.5]), 0, skinPupil);
    if (R.q > 0.7) R.add('unlit', ico(0), 0xffffff, M(at(lx * w * 0.45 - pupil * 0.38, ly * h * 0.45 + pupil * 0.45, w * 0.55), q, [pupil * 0.36, pupil * 0.4, pupil * 0.2]), 0, skinPupil);
  }

  // sucette : bâton depuis `base` dans la direction `dir`, disque de rayon s tourné vers `nrm`
  function lollipop(R, base, dir, nrm, s, variant, skin, t, stickLen) {
    const d = dir.clone().normalize();
    const z = nrm.clone().addScaledVector(d, -nrm.dot(d)).normalize(), x = new V3().crossVectors(d, z);
    const q = qBasis(x, d, z);
    const sl = stickLen == null ? s * 0.6 : stickLen, th = s * 0.3;
    const ctr = base.clone().addScaledVector(d, sl + s * 0.92);
    R.add('lit', cyl(sN(6, R.q, 4)), 0xe0d8cc, segM(base, base.clone().addScaledVector(d, sl + s * 0.6), s * 0.075), t * 0.5, skin);
    const cs = sN(26, R.q, 14), cell = candyCell(variant);
    R.add('candy', circle(cs), 0xffffff, M(ctr.clone().addScaledVector(z, th / 2), q, s), 0, skin, { uv: cell });
    R.add('candy', circle(cs), 0xffffff, M(ctr.clone().addScaledVector(z, -th / 2), q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(AX_Y, PI)), s), 0, skin, { uv: cell });
    const qa = q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new V3(1, 0, 0), PI / 2));
    R.add('lit', cylOpen(cs), CANDY[variant % 4][0], M(ctr.clone().addScaledVector(z, -th / 2), qa, [s, th, s]), 0, skin);
    R.add('ink', cyl(cs), 0, M(ctr.clone().addScaledVector(z, -th / 2), qa, [s, th, s]), t, skin);
    return ctr;
  }

  // gigot qui pend depuis `top` (os en haut, viande en bas), longueur ~0.62·s
  const MEAT = 0x7a3414, MEAT_D = 0x5e260c, FAT = 0xd09060, BONE = 0xe0d8c8;
  function gigot(R, top, s, skin, t, rope) {
    let y = top.y;
    if (rope) {
      R.add('lit', cyl(5), 0xa88048, segM(v3(top.x, y - rope, top.z), top, 0.012 * s), t * 0.4, skin);
      y -= rope;
      R.add('lit', sph(8, 6), 0xa88048, M(v3(top.x, y, top.z), null, 0.03 * s), t * 0.5, skin);
    }
    // os : deux boules + tige
    for (const sx of [-1, 1]) R.add('lit', sph(sN(10, R.q, 6), sN(7, R.q, 5)), BONE, M(v3(top.x + sx * 0.035 * s, y - 0.03 * s, top.z), null, 0.045 * s), t * 0.6, skin);
    R.add('lit', cyl(sN(8, R.q, 5)), BONE, segM(v3(top.x, y - 0.2 * s, top.z), v3(top.x, y - 0.02 * s, top.z), 0.03 * s), t * 0.6, skin);
    // viande : profil de pilon (renflé en bas)
    const lathe = G('gigotLathe' + R.q, () => {
      const pr = [[0, 0], [0.11, 0.01], [0.18, 0.05], [0.21, 0.12], [0.205, 0.2], [0.17, 0.28], [0.11, 0.35], [0.065, 0.4], [0.05, 0.43], [0, 0.445]];
      const g = new THREE.LatheGeometry(pr.map((p) => new THREE.Vector2(p[0], p[1])), sN(14, R.q, 8));
      return smoothNormals(g);
    });
    const yb = y - 0.18 * s - 0.445 * s;
    R.add('lit', lathe, (lx, ly) => (ly > 0.385 ? FAT : ly > 0.36 ? 0xa85a30 : ly < 0.1 ? MEAT_D : MEAT), M(v3(top.x, yb, top.z), [0.08, 0, 0.05], s), t, skin);
  }

  // burger (centre c, rayon ~0.26·s), tige + feuille au-dessus si stem
  function burger(R, c, s, skin, t, stem) {
    const hs = sN(16, R.q, 10), vs = sN(6, R.q, 4);
    const P = (dy) => v3(c.x, c.y + dy * s, c.z);
    if (stem) {
      R.add('lit', cyl(5), 0x4a6a1a, segM(P(0.12), P(0.12 + stem), 0.018 * s), t * 0.5, skin);
      R.add('lit', sph(8, 5), 0x2f9a2a, M(v3(c.x + 0.07 * s, c.y + (0.14 + stem * 0.6) * s, c.z), [0, 0, -0.7], [0.09 * s, 0.025 * s, 0.05 * s]), t * 0.5, skin);
    }
    R.add('lit', hemiUp(hs, vs), 0xd07a1c, M(P(0.03), null, [0.26 * s, 0.15 * s, 0.26 * s]), t, skin);
    if (R.q > 0.7) {
      const rnd = TT.rng(77);
      for (let i = 0; i < 9; i++) {
        const a = rnd() * TAU, r = 0.04 + rnd() * 0.15, ny = Math.sqrt(Math.max(0, 1 - (r / 0.26) ** 2));
        const p = v3(c.x + Math.sin(a) * r * s, c.y + (0.03 + 0.15 * ny) * s, c.z + Math.cos(a) * r * s);
        R.add('lit', ico(0), 0xe0d8c0, M(p, [rnd(), a, 0], [0.018 * s, 0.009 * s, 0.012 * s]), 0, skin);
      }
    }
    // salade ondulée (dépasse), tomate, fromage fondu, steak, pain du bas
    const lettuce = G('lettuce' + R.q, () => deform(new THREE.CylinderGeometry(1, 1, 1, sN(24, R.q, 14), 1), (v) => {
      const a = Math.atan2(v.x, v.z), k = 1 + 0.07 * Math.sin(a * 9);
      v.x *= k; v.z *= k; v.y += (v.y < 0 ? 0.6 * Math.sin(a * 9) : 0);
    }));
    R.add('lit', lettuce, 0x2fa82a, M(P(0.015), null, [0.285 * s, 0.035 * s, 0.285 * s]), t * 0.6, skin);
    R.add('lit', cyl(hs), 0xd82a18, M(P(-0.015), null, [0.25 * s, 0.03 * s, 0.25 * s]), 0, skin);
    R.add('lit', box(), 0xf0a010, M(P(-0.02), [0, PI / 4, 0], [0.37 * s, 0.022 * s, 0.37 * s]), t * 0.5, skin);
    R.add('lit', cyl(hs), 0x52260f, M(P(-0.1), null, [0.255 * s, 0.075 * s, 0.255 * s]), t, skin);
    R.add('lit', cyl(hs), 0xc87018, M(P(-0.15), null, [0.25 * s, 0.05 * s, 0.25 * s]), t, skin);
    R.add('lit', hemiLow(hs, vs), 0xb06014, M(P(-0.15), null, [0.25 * s, 0.05 * s, 0.25 * s]), t, skin);
  }

  // ---------------------------------------------------------------------------
  // Créatures
  // ---------------------------------------------------------------------------
  const BUILD = {};

  // Rojar : lapin-chien rouge, oreilles géantes, buisson sur la tête/le dos, gros yeux ronds,
  // museau à grande bouche pleine de dents, long corps sur 4 pattes droites.
  // superellipsoïde (bouts carrés arrondis comme le dessin) à partir d'une sphère unité
  const superEl = (w, h, ex, ey, ez) => G(`sel${w}_${h}_${ex}_${ey}_${ez}`, () => deform(new THREE.SphereGeometry(1, w, h), (v) => {
    v.set(Math.sign(v.x) * Math.pow(Math.abs(v.x), ex), Math.sign(v.y) * Math.pow(Math.abs(v.y), ey), Math.sign(v.z) * Math.pow(Math.abs(v.z), ez));
  }));
  BUILD.rojar = (q) => {
    const R = Rig(q);
    const RED = 0xd8341c, RED_L = 0xe0482a, RED_D = 0xb82a16, BELLY = 0xe8805a, HOOF = 0x5a1a10;
    R.bone('root', null, v3(0, 0, 0));
    R.bone('body', 'root', v3(0, 0.6, -0.1));
    R.bone('head', 'body', v3(0, 0.8, 0.42));
    R.bone('jaw', 'head', v3(0, 0.6, 0.66));
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      R.bone('eye' + n, 'head', v3(s * 0.22, 0.9, 0.72));
      R.bone('ear' + n, 'head', v3(s * 0.12, 1.08, 0.46));
      R.bone('ear2' + n, 'ear' + n, v3(s * 0.19, 1.34, 0.43));
      R.bone('legF' + n, 'body', v3(s * 0.17, 0.42, 0.14));
      R.bone('legB' + n, 'body', v3(s * 0.17, 0.42, -0.56));
    }
    R.bone('bush', 'head', v3(0, 1.2, 0.25));
    R.bone('bush2', 'body', v3(0, 1.0, -0.05));
    const hs = sN(22, q, 12), vs = sN(16, q, 10);
    // corps long à l'arrière carré arrondi, ventre plus clair
    R.add('lit', superEl(hs, vs, 0.8, 0.7, 0.55), (x, y) => (y < -0.55 ? BELLY : RED), M([0, 0.6, -0.2], null, [0.3, 0.27, 0.66]), 0.024, 'body');
    // grosse tête, front bombé, face avant presque verticale
    R.add('lit', sph(hs, vs), (x, y, z) => (y < -0.6 && z > -0.2 ? BELLY : RED), M([0, 0.8, 0.46], [-0.1, 0, 0], [0.34, 0.37, 0.38]), 0.024, 'head');
    // museau + lèvre supérieure + narines
    R.add('lit', sph(sN(14, q, 8), sN(10, q, 6)), RED_L, M([0, 0.62, 0.7], null, [0.22, 0.15, 0.19]), 0.02, 'head');
    R.add('lit', caps(0.042, 0.24, 3, sN(8, q, 6)), RED_L, M([0.162, 0.605, 0.84], [0, 0.0, PI / 2], [1, 1, 1.1]), 0.014, 'head');
    for (const s of [-1, 1]) R.add('unlit', sph(6, 4), 0x5a1020, M([s * 0.07, 0.715, 0.875], [0.5, 0, 0], [0.024, 0.015, 0.012]), 0, 'head');
    // bouche : intérieur sombre, dents du haut
    R.add('unlit', sph(sN(12, q, 8), sN(8, q, 5)), 0x4a0a16, M([0, 0.565, 0.8], null, [0.19, 0.075, 0.1]), 0, 'head');
    const nT = q > 0.7 ? 7 : 5;
    for (let i = 0; i < nT; i++) {
      const x = -0.13 + (0.26 * i) / (nT - 1), z = 0.875 - 1.4 * x * x;
      R.add('unlit', cone(4), 0xffffff, M([x, 0.6, z], [PI, 0.785, 0], [0.032, 0.075, 0.022]), 0.006, 'head');
    }
    // mâchoire inférieure + dents + langue
    R.add('lit', sph(sN(14, q, 8), sN(8, q, 5)), RED_L, M([0, 0.52, 0.72], null, [0.22, 0.07, 0.17]), 0.018, 'jaw');
    for (let i = 0; i < nT - 1; i++) {
      const x = -0.11 + (0.22 * i) / (nT - 2), z = 0.85 - 1.5 * x * x;
      R.add('unlit', cone(4), 0xffffff, M([x, 0.545, z], [0, 0.785, 0], [0.03, 0.065, 0.02]), 0.006, 'jaw');
    }
    R.add('unlit', sph(8, 6), 0xe0405a, M([0, 0.56, 0.74], null, [0.1, 0.03, 0.08]), 0, 'jaw');
    // gros yeux ronds sur les côtés de la tête
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', d = dirN(s * 0.62, 0.14, 0.77);
      eye(R, v3(s * 0.22, 0.9, 0.72), d, 0.125, 0.13, 0.055, 'eye' + n, 'eye' + n, 0.015, [-s * 0.15, 0.05]);
      R.add('lit', caps(0.02, 0.1, 2, 6), RED_D, M(v3(s * 0.25, 1.03, 0.72), [0, s * 0.6, s * (PI / 2 + 0.2)]), 0.008, 'head');
    }
    // oreilles de lapin (intérieur rose), sur deux os chacune
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', base = v3(s * 0.12, 1.05, 0.46), d = dirN(s * 0.26, 1, -0.1);
      const qq = qTo(AX_Y, d, -s * 0.25), L = 0.62;
      const sk = R.chain(['ear' + n, 'ear2' + n], [base, base.clone().addScaledVector(d, 0.28), base.clone().addScaledVector(d, L)]);
      R.add('lit', caps(0.095, 0.42, 3, sN(10, q, 7)), RED, M(base, qq, [1, 1, 0.5]), 0.018, sk);
      R.add('lit', caps(0.058, 0.32, 3, sN(8, q, 6)), 0xe86a8a, M(base.clone().addScaledVector(d, 0.07).add(v3(0, 0, 0.034)), qq, [1, 1, 0.3]), 0, sk);
    }
    // buisson (touffe en nuage) sur le haut de la tête, entre et derrière les oreilles, + frange en zigzag
    const lobes = [[0, 1.17, 0.3, 0.15, 'bush'], [0.12, 1.15, 0.27, 0.12, 'bush'], [-0.12, 1.15, 0.27, 0.12, 'bush'], [0, 1.15, 0.13, 0.14, 'bush'],
      [0, 1.33, 0.24, 0.14, 'bush'], [0.11, 1.28, 0.3, 0.11, 'bush'], [-0.11, 1.28, 0.3, 0.11, 'bush'], [0.09, 1.29, 0.13, 0.12, 'bush'], [-0.09, 1.29, 0.13, 0.12, 'bush'],
      [0, 1.43, 0.18, 0.1, 'bush'], [0, 1.08, 0.0, 0.11, 'bush2']];
    const lb = ico(q > 0.7 ? 2 : 1);
    lobes.forEach((l, i) => R.add('lit', lb, i % 2 ? 0x3aae46 : 0x2f9a3a, M([l[0], l[1], l[2]], [i, i * 2, 0], [l[3], l[3] * 0.85, l[3]]), 0.016, l[4]));
    for (let i = 0; i < 5; i++) {
      const x = -0.1 + i * 0.05;
      R.add('lit', cone(4), 0x1f7a30, M([x, 1.2, 0.43 - Math.abs(x) * 0.3], qTo(AX_Y, dirN(x * 2, -0.3, 1)), [0.032, 0.1, 0.032]), 0.008, 'bush');
    }
    // 4 pattes droites et fines
    for (const s of [1, -1]) for (const f of ['F', 'B']) {
      const n = 'leg' + f + (s > 0 ? 'L' : 'R'), z = f === 'F' ? 0.14 : -0.56;
      R.add('lit', cyl(sN(9, q, 6)), RED_D, M([s * 0.17, 0.04, z], null, [0.06, 0.5, 0.06]), 0.018, n);
      R.add('lit', cyl(sN(9, q, 6)), HOOF, M([s * 0.17, 0.0, z], null, [0.066, 0.05, 0.066]), 0.016, n);
    }
    Object.assign(R.extra, { height: 1.62, radius: 0.55, mouth: ['jaw', v3(0, 0.56, 0.9)], headTop: v3(0, 1.68, 0.45), head: v3(0, 0.85, 0.5) });
    return R;
  };

  // Rajotour : blob violet aux contours ondulés, deux cornes molles, petits yeux, grand sourire à deux dents,
  // deux jambes en virgule.
  BUILD.rajotour = (q) => {
    const R = Rig(q);
    const VIO = 0x7434e0, VIO_L = 0x8c5ae6, VIO_D = 0x5424b0;
    R.bone('root', null, v3(0, 0, 0));
    R.bone('hips', 'root', v3(0, 0.45, 0));
    R.bone('torso', 'hips', v3(0, 0.62, 0));
    R.bone('mouth', 'torso', v3(0, 0.845, 0.235));
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      R.bone('ear' + n, 'torso', v3(s * 0.14, 1.04, 0));
      R.bone('ear2' + n, 'ear' + n, v3(s * 0.2, 1.18, 0));
      R.bone('eye' + n, 'torso', v3(s * 0.1, 0.95, 0.2));
      R.bone('pupil' + n, 'eye' + n, v3(s * 0.1, 0.95, 0.2));
      R.bone('leg' + n, 'hips', v3(s * 0.12, 0.46, 0.0));
      R.bone('foot' + n, 'leg' + n, v3(s * 0.24, 0.22, 0.03));
    }
    const C0 = 0.77, RX = 0.29, RY = 0.36, RZ = 0.26;
    const blob = G('rajBlob' + q, () => deform(new THREE.SphereGeometry(1, sN(30, q, 16), sN(22, q, 12)), (v) => {
      const a = Math.atan2(v.x, v.z), y = v.y;
      const w = 1 + 0.08 * Math.sin(3 * a + 7 * y + 0.5) + 0.045 * Math.sin(5 * a - 9 * y + 1.3);
      const top = 1 + 0.07 * y; // un peu plus large en haut
      v.x *= RX * w * top; v.z *= RZ * w; v.y = y * RY * (1 + 0.03 * Math.sin(4 * a));
    }));
    R.add('lit', blob, (x, y, z) => (z > 0.55 && y < -0.05 && y > -0.45 ? VIO_L : VIO), M([0, C0, 0]), 0.022, 'torso');
    // cornes/oreilles molles et ondulées (gauche plus grande, comme sur le dessin)
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', base = v3(s * 0.13, 1.0, 0.0), L = s > 0 ? 0.3 : 0.25;
      const d = dirN(s * (s > 0 ? 0.32 : 0.22), 1, 0);
      const g = G('rajEar' + q + s, () => deform(new THREE.CapsuleGeometry(1, 1, 3, sN(10, q, 7)).translate(0, 1.5, 0), (v) => {
        const u = v.y / 3, k = (1 - 0.35 * u) * (1 + 0.12 * Math.sin(u * 13 + s));
        v.x *= k; v.z *= k * 0.8; v.x += 0.25 * Math.sin(u * 6);
      }));
      const sk = R.chain(['ear' + n, 'ear2' + n], [base, base.clone().addScaledVector(d, L * 0.5), base.clone().addScaledVector(d, L + 0.1)]);
      R.add('lit', g, VIO, M(base, qTo(AX_Y, d), [0.07, (L + 0.07) / 3, 0.07]), 0.018, sk);
    }
    // petits yeux ovales
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      eye(R, v3(s * 0.1, 0.95, 0.2), dirN(s * 0.25, 0.3, 0.92), 0.045, 0.06, 0.026, 'eye' + n, 'pupil' + n, 0.012, [0, 0]);
    }
    // grand sourire (demi-sphère sombre) + 2 dents carrées + langue
    R.add('unlit', hemiLow(sN(14, q, 8), sN(6, q, 4)), 0x4a0d2a, M([0, 0.845, 0.215], [-0.2, 0, 0], [0.13, 0.1, 0.07]), 0.012, 'mouth');
    R.add('unlit', sph(8, 6), 0xff6b9a, M([0, 0.775, 0.245], [-0.2, 0, 0], [0.06, 0.025, 0.035]), 0, 'mouth');
    for (const s of [-1, 1]) R.add('unlit', box(), 0xffffff, M([s * 0.036, 0.82, 0.29], [-0.2, 0, 0], [0.036, 0.055, 0.02]), 0.006, 'torso');
    // jambes en virgule : fines en haut, renflées en bas, pieds tournés vers l'extérieur
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      const pts = [v3(s * 0.11, 0.52, 0), v3(s * 0.18, 0.3, 0.02), v3(s * 0.26, 0.13, 0.05), v3(s * 0.33, 0.085, 0.08)];
      const g = G('rajLeg' + q + s, () => tube(pts, [0.07, 0.08, 0.1, 0.11], sN(10, q, 7), 4));
      const sk = R.chain(['leg' + n, 'foot' + n], [pts[0], v3(s * 0.2, 0.25, 0.03), pts[3]]);
      R.add('lit', g, VIO, M(), 0.02, sk);
      R.add('lit', sph(sN(12, q, 8), sN(8, q, 6)), VIO_D, M([s * 0.34, 0.075, 0.09], [0, s * 0.5, 0], [0.13, 0.075, 0.12]), 0.02, 'foot' + n);
    }
    Object.assign(R.extra, { height: 1.3, radius: 0.38, mouth: ['mouth', v3(0, 0.8, 0.27)], headTop: v3(0, 1.32, 0), head: v3(0, 0.95, 0.1) });
    return R;
  };

  // Larwaï : gros corps jaune hérissé de pointes en zigzag, yeux-étoiles, bouche en zigzag,
  // longue queue en zigzag, pattes en zigzag.
  BUILD.larwai = (q) => {
    const R = Rig(q);
    const YEL = 0xf07a14, YEL_L = 0xf09a40, ORA = 0xd85a10;
    R.bone('root', null, v3(0, 0, 0));
    R.bone('body', 'root', v3(0, 0.82, -0.1));
    R.bone('head', 'body', v3(0, 0.86, 0.5));
    R.bone('jaw', 'head', v3(0, 0.74, 0.86));
    R.bone('spk0', 'body', v3(0, 0.82, 0.3));
    R.bone('spk1', 'body', v3(0, 0.82, -0.1));
    R.bone('spk2', 'body', v3(0, 0.82, -0.5));
    R.bone('tail1', 'body', v3(0, 0.86, -0.66));
    R.bone('tail2', 'tail1', v3(0, 0.86, -0.88));
    R.bone('tail3', 'tail2', v3(0, 0.86, -1.1));
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      R.bone('eye' + n, 'head', v3(s * 0.16, 1.02, 0.93));
      R.bone('pupil' + n, 'eye' + n, v3(s * 0.16, 1.02, 0.93));
      R.bone('legF' + n, 'body', v3(s * 0.27, 0.5, 0.28));
      R.bone('legB' + n, 'body', v3(s * 0.27, 0.5, -0.45));
    }
    const hs = sN(20, q, 12), vs = sN(14, q, 8);
    const BC = v3(0, 0.82, -0.12), BR = v3(0.44, 0.38, 0.66), HC = v3(0, 0.88, 0.6), HR = v3(0.4, 0.37, 0.38);
    R.add('lit', sph(hs, vs), (x, y) => (y < -0.45 ? YEL_L : YEL), M(BC, null, [BR.x, BR.y, BR.z]), 0.024, 'body');
    R.add('lit', sph(hs, vs), (x, y, z) => (y < -0.5 ? YEL_L : YEL), M(HC, null, [HR.x, HR.y, HR.z]), 0.024, 'head');
    // pointes : pyramides à 4 faces, couleur jaune → orange vers la pointe
    const pyr = cone(4);
    const spikeCol = (x, y) => (y > 0.5 ? 0xd0300a : 0xe87012);
    const fib = (n, fn) => { const ga = PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), a = i * ga; fn(v3(Math.cos(a) * r, y, Math.sin(a) * r), i); } };
    const rnd = TT.rng(4242);
    // crête du dos : grandes plaques triangulaires (le zigzag du haut du dessin)
    const topY = (z) => Math.max(BC.y + BR.y * Math.sqrt(Math.max(0, 1 - ((z - BC.z) / BR.z) ** 2)), HC.y + HR.y * Math.sqrt(Math.max(0, 1 - ((z - HC.z) / HR.z) ** 2)));
    const nCrest = q > 0.7 ? 11 : 8;
    for (let i = 0; i < nCrest; i++) {
      const z = 0.82 - (1.62 * i) / (nCrest - 1), y = topY(z), slope = (topY(z - 0.02) - topY(z + 0.02)) / 0.04;
      const nrm = v3(0, 1, slope * 0.8 - 0.25).normalize();
      const L = (i % 2 ? 0.2 : 0.28) * (z > 0.4 ? 0.8 : 1), bone = z > 0.35 ? 'head' : z > 0.12 ? 'spk0' : z > -0.32 ? 'spk1' : 'spk2';
      R.add('lit', pyr, spikeCol, M(v3(0, y - 0.05, z), qTo(AX_Y, nrm), [0.04, L + 0.05, 0.15]), 0.012, bone);
    }
    fib(q > 0.7 ? 70 : 42, (d) => {
      const nrm = v3(d.x / BR.x, d.y / BR.y, d.z / BR.z).normalize();
      const p = v3(BC.x + d.x * BR.x, BC.y + d.y * BR.y, BC.z + d.z * BR.z);
      if (p.z > 0.3 && d.y > -0.2) return;         // caché par la tête
      if (d.y < -0.55) return;                      // dessous (pattes)
      if (nrm.y > 0.8) return;                      // crête
      const L = 0.1 + 0.17 * Math.max(0, nrm.y) + rnd() * 0.04 + (nrm.z < -0.6 ? 0.05 : 0), r = 0.075 + rnd() * 0.02;
      const bone = p.z > 0.12 ? 'spk0' : p.z > -0.32 ? 'spk1' : 'spk2';
      R.add('lit', pyr, spikeCol, M(p.addScaledVector(nrm, -0.035), qTo(AX_Y, nrm, rnd() * 2), [r, L + 0.035, r]), 0.012, bone);
    });
    fib(q > 0.7 ? 46 : 28, (d) => {
      const nrm = v3(d.x / HR.x, d.y / HR.y, d.z / HR.z).normalize();
      if (nrm.z > 0.5 && nrm.y < 0.6) return;       // visage
      if (nrm.y < -0.45 || nrm.z < -0.4 || nrm.y > 0.85) return;
      const p = v3(HC.x + d.x * HR.x, HC.y + d.y * HR.y, HC.z + d.z * HR.z);
      const L = 0.09 + 0.15 * Math.max(0, nrm.y) + rnd() * 0.03, r = 0.065 + rnd() * 0.015;
      R.add('lit', pyr, spikeCol, M(p.addScaledVector(nrm, -0.03), qTo(AX_Y, nrm, rnd() * 2), [r, L + 0.03, r]), 0.012, 'head');
    });
    // yeux en étoile (zigzag)
    const star = G('star', () => {
      const pts = [];
      for (let i = 0; i < 14; i++) { const a = (i / 14) * TAU + 0.1, r = i % 2 ? 0.62 : 1; pts.push([Math.sin(a) * r, Math.cos(a) * r]); }
      return extrude(pts, 1);
    });
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', c = v3(s * 0.16, 1.02, 0.93), d = dirN(s * 0.32, 0.3, 0.9), qq = qTo(AX_Z, d);
      R.add('unlit', star, 0xffffff, M(c, qq, [0.08, 0.085, 0.03]), 0.01, 'eye' + n);
      R.add('unlit', sph(8, 6), 0x17121f, M(c.clone().addScaledVector(d, 0.02).add(v3(-s * 0.01, -0.005, 0)), qq, [0.028, 0.034, 0.014]), 0, 'pupil' + n);
      if (q > 0.7) R.add('unlit', ico(0), 0xffffff, M(c.clone().addScaledVector(d, 0.03).add(v3(-s * 0.02, 0.01, 0)), qq, [0.01, 0.011, 0.005]), 0, 'pupil' + n);
    }
    // bouche en zigzag : fente sombre, dents du haut et du bas imbriquées
    R.add('unlit', sph(sN(14, q, 8), sN(8, q, 5)), 0x4a0a16, M([0, 0.765, 0.9], null, [0.2, 0.075, 0.08]), 0, 'head');
    const nT = q > 0.7 ? 7 : 5;
    for (let i = 0; i < nT; i++) {
      const x = -0.15 + (0.3 * i) / (nT - 1), z = 0.965 - 1.0 * x * x;
      R.add('unlit', pyr, 0xffffff, M([x, 0.8, z], [PI, 0.785, 0], [0.026, 0.06, 0.02]), 0.006, 'head');
    }
    R.add('lit', sph(sN(14, q, 8), sN(8, q, 5)), YEL, M([0, 0.71, 0.8], null, [0.25, 0.075, 0.15]), 0.018, 'jaw');
    for (let i = 0; i < nT - 1; i++) {
      const x = -0.125 + (0.25 * i) / (nT - 2), z = 0.935 - 1.1 * x * x;
      R.add('unlit', pyr, 0xffffff, M([x, 0.735, z], [0, 0.785, 0], [0.024, 0.055, 0.018]), 0.006, 'jaw');
    }
    // pattes en zigzag (colonne dont le rayon alterne)
    const zleg = G('zleg' + q, () => deform(new THREE.CylinderGeometry(1, 1, 1, sN(8, q, 6), 8).translate(0, 0.5, 0), (v) => {
      const k = Math.round(v.y * 8), r = k % 2 ? 1 : 0.62;
      if (Math.abs(v.x) + Math.abs(v.z) > 1e-6) { v.x *= r; v.z *= r; }
    }));
    for (const s of [1, -1]) for (const f of ['F', 'B']) {
      const n = 'leg' + f + (s > 0 ? 'L' : 'R'), z = f === 'F' ? 0.28 : -0.45;
      R.add('lit', zleg, ORA, M([s * 0.27, 0, z], [0, 0.4, 0], [0.13, 0.66, 0.13]), 0.016, n);
    }
    // queue : ruban en zigzag effilé
    const tail = G('ztail', () => {
      const N = 8, Lt = 0.66, top = [], bot = [];
      for (let i = 0; i <= N; i++) {
        const u = (i / N) * Lt, yc = i % 2 ? 0.07 : -0.07, w = 0.12 * Math.pow(1 - u / (Lt + 0.12), 0.6) + 0.014;
        top.push([u, yc + w]); bot.push([u, yc - w]);
      }
      return extrude(top.concat([[Lt + 0.12, 0.0]], bot.reverse()), 0.075);
    });
    const tq = qBasis(v3(0, 0, -1), v3(0, 1, 0), v3(1, 0, 0));
    const tsk = R.chain(['tail1', 'tail2', 'tail3'], [v3(0, 0.86, -0.62), v3(0, 0.86, -0.88), v3(0, 0.86, -1.1), v3(0, 0.86, -1.34)]);
    R.add('lit', tail, (x) => (x > 0.48 ? 0xc8280a : 0xe0600f), M([0, 0.86, -0.62], tq), 0.016, tsk);
    Object.assign(R.extra, { height: 1.45, radius: 0.6, mouth: ['jaw', v3(0, 0.74, 0.98)], headTop: v3(0, 1.45, 0.5), head: v3(0, 0.9, 0.6) });
    return R;
  };

  // Bouboule : petit bonhomme-fantôme rose, tête ronde, épaules ondulées, sourire.
  BUILD.bouboule = (q) => {
    const R = Rig(q);
    const PINK = 0xe6507a;
    R.bone('root', null, v3(0, 0, 0));
    R.bone('body', 'root', v3(0, 0.02, 0));
    R.bone('head', 'body', v3(0, 0.56, 0));
    R.bone('mouth', 'head', v3(0, 0.66, 0.165));
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      R.bone('eye' + n, 'head', v3(s * 0.062, 0.745, 0.152));
      R.bone('pupil' + n, 'eye' + n, v3(s * 0.062, 0.745, 0.152));
      R.bone('arm' + n, 'body', v3(s * 0.28, 0.38, 0));
    }
    const prof = [[0.0, 0], [0.3, 0], [0.34, 0.03], [0.345, 0.09], [0.315, 0.17], [0.33, 0.26], [0.345, 0.33], [0.31, 0.4], [0.22, 0.455], [0.13, 0.5], [0.1, 0.55], [0.0, 0.6]];
    const body = G('boubBody' + q, () => {
      const g = new THREE.LatheGeometry(new THREE.SplineCurve(prof.map((p) => new THREE.Vector2(p[0], p[1]))).getPoints(sN(24, q, 14)), sN(22, q, 14));
      return deform(g, (v) => {
        const a = Math.atan2(v.x, v.z), k = 1 + 0.045 * Math.sin(a * 7) * Math.max(0, 1 - v.y / 0.15) + 0.03 * Math.sin(a * 3 + v.y * 12);
        v.x *= k; v.z *= k;
      });
    });
    R.add('lit', body, PINK, M(), 0.02, 'body');
    R.add('lit', sph(sN(18, q, 10), sN(14, q, 8)), PINK, M([0, 0.71, 0], null, [0.18, 0.171, 0.171]), 0.018, 'head');
    // bras-épaules ondulés
    for (const s of [1, -1]) R.add('lit', caps(0.06, 0.05, 3, sN(8, q, 6)), PINK, M([s * 0.26, 0.39, 0], qTo(AX_Y, dirN(s, -0.85, 0.05))), 0.016, 'arm' + (s > 0 ? 'L' : 'R'));
    // visage : petits yeux, sourire, joues
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R';
      eye(R, v3(s * 0.062, 0.745, 0.152), dirN(s * 0.35, 0.2, 0.92), 0.03, 0.038, 0.02, 'eye' + n, 'pupil' + n, 0.008, [0, 0]);
      R.add('unlit', sph(8, 6), 0xff5f9a, M([s * 0.108, 0.68, 0.128], qTo(AX_Z, dirN(s * 0.6, 0, 0.8)), [0.032, 0.02, 0.01]), 0, 'head');
    }
    R.add('unlit', torus(0.16, PI, 4, sN(12, q, 8)), 0x5a1430, M([0, 0.675, 0.172], [0.12, 0, PI], [0.055, 0.045, 0.055]), 0, 'head');
    R.add('unlit', hemiLow(sN(12, q, 8), 5), 0x6a1036, M([0, 0.66, 0.158], [-0.1, 0, 0], [0.05, 0.055, 0.03]), 0, 'mouth');
    R.add('unlit', sph(8, 5), 0xff6b81, M([0, 0.622, 0.172], null, [0.028, 0.013, 0.014]), 0, 'mouth');
    Object.assign(R.extra, { height: 0.9, radius: 0.35, mouth: ['mouth', v3(0, 0.65, 0.19)], headTop: v3(0, 0.91, 0), head: v3(0, 0.71, 0) });
    return R;
  };

  // Parasol qui parle : toile conique à rayures et à rayons, deux yeux ronds, nez, grand sourire, pied planté.
  BUILD.parasol = (q) => {
    const R = Rig(q);
    const RAD = 1.25, APEX = 2.6, H = 1.3, LS = Math.hypot(RAD, H);
    const C1 = 0xd81c38, C2 = 0xccb894;
    const S = (a, b, P, N) => {
      P.set(Math.sin(a) * RAD * b, APEX - H * b, Math.cos(a) * RAD * b);
      if (N) N.set(Math.sin(a) * H, RAD, Math.cos(a) * H).normalize();
      return P;
    };
    const frame = (a) => {
      const z = v3(Math.sin(a) * H, RAD, Math.cos(a) * H).normalize();
      const y = v3(-Math.sin(a) * RAD, H, -Math.cos(a) * RAD).normalize(); // remonte la pente
      return qBasis(new V3().crossVectors(y, z), y, z);
    };
    const MB = 0.66, AW = 0.42;
    R.bone('root', null, v3(0, 0, 0));
    R.bone('canopy', 'root', v3(0, 2.3, 0));
    R.bone('mouth', 'canopy', S(0, MB, new V3()), frame(0));
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', a = s * 0.52, b = 0.38;
      const c = S(a, b, new V3());
      R.bone('eye' + n, 'canopy', c, frame(a));
      R.bone('pupil' + n, 'eye' + n, c, frame(a));
    }
    const rs = q > 0.7 ? 24 : 12, panel = TAU / 12;
    const canopyG = G('paraCanopy' + q, () => deform(new THREE.ConeGeometry(RAD, H, rs, sN(4, q, 2), true).translate(0, APEX - H / 2, 0), (v) => {
      const b = (APEX - v.y) / H;
      if (b > 0.98) { const a = Math.atan2(v.x, v.z); v.y += 0.07 * Math.abs(Math.sin(a * 6)); }
    }));
    const pCol = (x, y, z) => (Math.floor((Math.atan2(x, z) + PI) / panel + 1e-4) % 2 ? C1 : C2);
    R.add('lit', canopyG, pCol, M(), 0.02, 'canopy', { face: true });
    const inner = G('paraInner' + q, () => flipped(canopyG));
    R.add('lit', inner, (x, y, z) => (pCol(x, y, z) === C1 ? 0x9a1428 : 0x9a8a6a), M([0, -0.025, 0], null, [0.985, 1, 0.985]), 0, 'canopy', { face: true });
    // rayons (traits du dessin) + embouts
    for (let k = 0; k < 12; k++) {
      const a = k * panel, a0 = S(a, 0.02, new V3()), N = new V3(), a1 = S(a, 1.0, new V3(), N);
      a0.addScaledVector(N, 0.008); a1.addScaledVector(N, 0.008);
      R.add('unlit', cyl(4), INK, segM(a1, a0, 0.011), 0, 'canopy');
      R.add('lit', sph(6, 4), 0xe0a010, M(a1, null, 0.035), 0.01, 'canopy');
      // baleines sous la toile
      if (k % 2 === 0) R.add('lit', cyl(4), 0x8a8a9a, segM(v3(0, 1.95, 0), S(a, 0.62, new V3()).add(v3(0, -0.03, 0)), 0.012), 0, 'canopy');
    }
    R.add('lit', sph(10, 8), 0xe0a010, M([0, APEX + 0.03, 0], null, 0.06), 0.012, 'canopy');
    R.add('lit', cone(8), 0xe0a010, M([0, APEX + 0.06, 0], null, [0.025, 0.12, 0.025]), 0.008, 'canopy');
    // pied planté : mât, bague, petit monticule de sable
    R.add('lit', cyl(sN(10, q, 6)), 0xccc4b4, M([0, 0, 0], null, [0.045, 2.5, 0.045]), 0.014, 'root');
    R.add('lit', cyl(sN(10, q, 6)), C1, M([0, 1.05, 0], null, [0.052, 0.12, 0.052]), 0.012, 'root');
    R.add('lit', cyl(sN(10, q, 6)), C1, M([0, 1.92, 0], null, [0.06, 0.05, 0.06]), 0.01, 'canopy');
    R.add('lit', cone(sN(12, q, 8)), 0xc89a50, M([0, -0.02, 0], null, [0.32, 0.14, 0.32]), 0.014, 'root');
    // yeux ronds
    for (const s of [1, -1]) {
      const n = s > 0 ? 'L' : 'R', a = s * 0.52, b = 0.38, N = new V3(), c = S(a, b, new V3(), N).addScaledVector(N, 0.01);
      const qq = frame(a), right = new V3(1, 0, 0).applyQuaternion(qq), up = new V3(0, 1, 0).applyQuaternion(qq);
      R.add('unlit', sph(sN(14, q, 8), sN(10, q, 6)), 0xffffff, M(c, qq, [0.1, 0.12, 0.04]), 0.014, 'eye' + n);
      const pc = c.clone().addScaledVector(N, 0.03).addScaledVector(right, -s * 0.012).addScaledVector(up, -0.01);
      R.add('unlit', sph(10, 6), 0x17121f, M(pc, qq, [0.046, 0.054, 0.02]), 0, 'pupil' + n);
      if (q > 0.7) R.add('unlit', ico(0), 0xffffff, M(pc.clone().addScaledVector(right, -0.014).addScaledVector(up, 0.018).addScaledVector(N, 0.012), qq, [0.013, 0.015, 0.006]), 0, 'pupil' + n);
    }
    // nez rond
    { const N = new V3(), c = S(0, 0.52, new V3(), N).addScaledVector(N, 0.02); R.add('lit', sph(10, 8), 0xe85a48, M(c, frame(0), [0.06, 0.055, 0.045]), 0.012, 'canopy'); }
    // bouche : décalques posés sur la toile (bordure encrée, intérieur, dents, langue), os 'mouth' (échelle le long de la pente)
    const crescent = (aw, d1, d2, n) => {
      const pts = [];
      for (let i = 0; i <= n; i++) { const a = -aw + (2 * aw * i) / n, k = 1 - (a / aw) ** 2; pts.push([a, MB + d1 * k]); }
      for (let i = n; i >= 0; i--) { const a = -aw + (2 * aw * i) / n, k = 1 - (a / aw) ** 2; pts.push([a, MB + d2 * Math.pow(k, 0.8)]); }
      return pts;
    };
    const mapS = (a, b, P, N) => S(a, b, P, N);
    const nm = sN(18, q, 10);
    R.add('unlit', decal(crescent(AW + 0.03, -0.012, 0.155, nm), mapS, 0.012), INK, M(), 0, 'mouth');
    R.add('unlit', decal(crescent(AW, 0.0, 0.14, nm), mapS, 0.018), 0x6a0f22, M(), 0, 'mouth');
    const teeth = [];
    for (let i = 0; i <= nm; i++) { const a = -AW * 0.82 + (1.64 * AW * i) / nm, k = 1 - (a / AW) ** 2; teeth.push([a, MB + 0.0 * k + 0.002]); }
    for (let i = nm; i >= 0; i--) { const a = -AW * 0.82 + (1.64 * AW * i) / nm, k = 1 - (a / AW) ** 2; teeth.push([a, MB + 0.035 * Math.sqrt(k) + 0.002]); }
    R.add('unlit', decal(teeth, mapS, 0.022), 0xffffff, M(), 0, 'mouth');
    const tongue = [];
    for (let i = 0; i <= 10; i++) { const a = -0.16 + (0.32 * i) / 10, k = 1 - (a / 0.16) ** 2; tongue.push([a, MB + 0.135 - 0.05 * Math.sqrt(Math.max(0, k))]); }
    for (let i = 10; i >= 0; i--) { const a = -0.16 + (0.32 * i) / 10; tongue.push([a, MB + 0.14 * Math.pow(1 - (a / AW) ** 2, 0.8) - 0.004]); }
    R.add('unlit', decal(tongue, mapS, 0.024), 0xff6b81, M(), 0, 'mouth');
    Object.assign(R.extra, { height: 2.6, radius: 0.12, canopyRadius: RAD, mouth: ['mouth', S(0, MB + 0.06, new V3()).add(v3(0, 0, 0.06))], headTop: v3(0, 2.7, 0), head: v3(0, 2.2, 0.4) });
    return R;
  };

  // ---------------------------------------------------------------------------
  // Arbres à nourriture
  // ---------------------------------------------------------------------------
  // tronc (chaîne trunk → trunk2 → crown) + branches rigides sur crown + fruits sur leurs os
  function treeBase(R, q, trunkPts, radii, color, fork) {
    R.bone('root', null, v3(0, 0, 0));
    R.bone('trunk', 'root', v3(0, 0, 0));
    R.bone('trunk2', 'trunk', v3(0, fork.y * 0.5, 0));
    R.bone('crown', 'trunk2', fork);
    const sk = R.chain(['trunk', 'trunk2', 'crown'], [v3(0, 0, 0), v3(0, fork.y * 0.5, 0), fork, fork.clone().add(v3(0, 1, 0))]);
    R.add('lit', tube(trunkPts, radii, sN(10, q, 7), 5), color, M(), 0.035, sk);
    // racines
    for (let k = 0; k < 4; k++) {
      const a = k * (TAU / 4) + 0.4, d = dirN(Math.sin(a), -0.55, Math.cos(a));
      R.add('lit', cone(sN(7, q, 5)), color, M([Math.sin(a) * 0.12, 0.3, Math.cos(a) * 0.12], qTo(AX_Y, d), [radii[0] * 0.55, 0.55, radii[0] * 0.55]), 0.03, 'trunk');
    }
  }
  function branch(R, q, pts, r0, r1, color) {
    R.add('lit', tube(pts, [r0, r1], sN(7, q, 5), 4), color, M(), 0.025, 'crown');
  }
  const azv = (a, out, up) => v3(Math.sin(a) * out, up, Math.cos(a) * out);

  BUILD.sucettier = (q) => {
    const R = Rig(q, 1);
    const BARK = 0x8a5028;
    const F = v3(0.04, 3.5, 0);
    treeBase(R, q, [v3(0, 0, 0), v3(0.09, 1.2, 0.03), v3(-0.05, 2.4, 0), F.clone().add(v3(0, 0.15, 0))], [0.24, 0.18, 0.15, 0.12], BARK, F);
    const tips = [];
    for (let k = 0; k < 3; k++) {
      const az = 0.5 + (k * TAU) / 3;
      const end = F.clone().add(azv(az, 1.0, 1.25)), mid = F.clone().lerp(end, 0.5).add(v3(0, 0.05, 0));
      branch(R, q, [F.clone().add(v3(0, -0.1, 0)), mid, end], 0.1, 0.06, BARK);
      tips.push([end, end.clone().add(azv(az, 0.45, 0.8))]);
      tips.push([mid, mid.clone().add(azv(az + 0.95, 0.95, 0.6))]);
      tips.push([end, end.clone().add(azv(az - 0.85, 0.75, 0.3))]);
      // brindilles
      const tw = F.clone().lerp(end, 0.75);
      R.add('lit', cyl(4), BARK, segM(tw, tw.clone().add(azv(az + 2.2, 0.22, 0.18)), 0.022), 0.012, 'crown');
    }
    tips.push([F.clone().add(v3(0, 0.6, 0)), v3(-0.1, 5.3, 0.15)]);
    tips.forEach(([a, b], i) => {
      const m = a.clone().lerp(b, 0.5).add(v3(0, 0.06, 0));
      branch(R, q, [a, m, b], 0.06, 0.032, BARK);
      R.bone('fruit' + i, 'crown', b);
      const dir = b.clone().sub(m).normalize(), out = v3(b.x, 0, b.z);
      if (out.lengthSq() < 0.05) out.set(0, 0, 1);
      const ctr = lollipop(R, b, dir, out.normalize(), 0.37, i, 'fruit' + i, 0.022, 0.18);
      R.extra.fruits = R.extra.fruits || [];
      R.extra.fruits.push(ctr);
    });
    Object.assign(R.extra, { height: 6.3, radius: 0.26, crownRadius: 2.0, crownY: 5.0, mouth: ['crown', F.clone()], headTop: v3(0, 6.4, 0) });
    return R;
  };

  BUILD.arbre_viande = (q) => {
    const R = Rig(q, 1);
    const BARK = 0x6e3a20, LEAF = 0x237a2c;
    const F = v3(-0.05, 3.0, 0.05);
    treeBase(R, q, [v3(0, 0, 0), v3(-0.12, 1.1, 0.05), v3(0.08, 2.3, -0.03), F.clone().add(v3(0, 0.15, 0))], [0.3, 0.23, 0.18, 0.15], BARK, F);
    const hang = [];
    for (let k = 0; k < 4; k++) {
      const az = 0.3 + (k * TAU) / 4;
      const end = F.clone().add(azv(az, 1.3, 1.25)), mid = F.clone().lerp(end, 0.5).add(v3(0, 0.25, 0));
      branch(R, q, [F.clone().add(v3(0, -0.1, 0)), mid, end], 0.12, 0.07, BARK);
      for (const s of [-1, 1]) {
        const tip = end.clone().add(azv(az + s * 0.55, 0.65, -0.12));
        branch(R, q, [end, end.clone().lerp(tip, 0.5).add(v3(0, 0.06, 0)), tip], 0.06, 0.035, BARK);
        hang.push(tip);
      }
      R.add('lit', ico(q > 0.7 ? 2 : 1), k % 2 ? LEAF : 0x2c8a34, M(end.clone().add(v3(0, 0.28, 0)), [k, k, 0], [0.42, 0.3, 0.42]), 0.03, 'crown');
    }
    // flèche centrale feuillue
    branch(R, q, [F.clone(), F.clone().add(v3(0.05, 0.9, 0)), v3(0.0, 4.7, 0.0)], 0.1, 0.05, BARK);
    R.add('lit', ico(q > 0.7 ? 2 : 1), LEAF, M([0, 4.9, 0], [0.3, 0.7, 0], [0.55, 0.4, 0.55]), 0.03, 'crown');
    R.extra.fruits = [];
    hang.forEach((tip, i) => {
      R.bone('fruit' + i, 'crown', tip);
      gigot(R, tip, 1, 'fruit' + i, 0.02, 0.16 + (i % 3) * 0.06);
      R.extra.fruits.push(tip.clone().add(v3(0, -0.6, 0)));
    });
    Object.assign(R.extra, { height: 5.3, radius: 0.32, crownRadius: 2.1, crownY: 4.2, mouth: ['crown', F.clone()], headTop: v3(0, 5.4, 0) });
    return R;
  };

  BUILD.arbre_burger = (q) => {
    const R = Rig(q, 1);
    const BARK = 0x96602e, LEAF = 0x2f9a30;
    const F = v3(0.03, 3.0, -0.03);
    treeBase(R, q, [v3(0, 0, 0), v3(0.1, 1.1, -0.04), v3(-0.06, 2.2, 0.02), F.clone().add(v3(0, 0.15, 0))], [0.27, 0.2, 0.16, 0.13], BARK, F);
    const hang = [];
    for (let k = 0; k < 4; k++) {
      const az = 0.8 + (k * TAU) / 4;
      const end = F.clone().add(azv(az, 1.15, 1.2)), mid = F.clone().lerp(end, 0.5).add(v3(0, 0.08, 0));
      branch(R, q, [F.clone().add(v3(0, -0.1, 0)), mid, end], 0.1, 0.06, BARK);
      for (const s of [-1, 1]) {
        const tip = end.clone().add(azv(az + s * 0.6, 0.62, 0.22));
        branch(R, q, [end, end.clone().lerp(tip, 0.5).add(v3(0, 0.08, 0)), tip], 0.055, 0.03, BARK);
        hang.push(tip);
      }
      R.add('lit', ico(q > 0.7 ? 2 : 1), k % 2 ? LEAF : 0x3aa83a, M(end.clone().add(v3(0, 0.35, 0)), [k, k * 2, 0], [0.5, 0.36, 0.5]), 0.03, 'crown');
    }
    branch(R, q, [F.clone(), F.clone().add(v3(-0.05, 1.0, 0.05)), v3(0, 4.9, 0)], 0.09, 0.05, BARK);
    R.add('lit', ico(q > 0.7 ? 2 : 1), LEAF, M([0, 5.15, 0], [0.5, 0.2, 0], [0.62, 0.45, 0.62]), 0.03, 'crown');
    R.extra.fruits = [];
    hang.forEach((tip, i) => {
      R.bone('fruit' + i, 'crown', tip);
      const c = tip.clone().add(v3(0, -0.5, 0));
      burger(R, c, 1.4, 'fruit' + i, 0.02, 0.2);
      R.extra.fruits.push(c);
    });
    Object.assign(R.extra, { height: 5.6, radius: 0.28, crownRadius: 2.0, crownY: 4.2, mouth: ['crown', F.clone()], headTop: v3(0, 5.7, 0) });
    return R;
  };

  // ---------------------------------------------------------------------------
  // Définitions compilées (cache par kind + qualité)
  // ---------------------------------------------------------------------------
  const DEFS = new Map();
  function getDef(kind, quality) {
    const key = kind + ':' + quality;
    let d = DEFS.get(key);
    if (!d) {
      const q = quality === 'low' ? 0.6 : 1;
      const R = BUILD[kind](q);
      d = compile(R, true);
      d.kind = kind;
      DEFS.set(key, d);
    }
    return d;
  }

  // ---------------------------------------------------------------------------
  // Animation
  // ---------------------------------------------------------------------------
  const NO_CTX = { moving: false, speed: 0, talking: false, lookAt: null, happy: 0 };
  const _lv = new V3();

  // état commun : marche, bouche, joie, regard, clignement
  function common(st, dt, t, ctx) {
    st.t = t;
    const walkT = ctx.moving ? 1 : 0;
    st.walk = damp(st.walk, walkT, 6, dt);
    const sp = ctx.moving ? Math.max(0.4, ctx.speed || 0) : 0;
    st.phase += dt * (sp / st.stride) * TAU;
    st.happy = damp(st.happy, clamp(ctx.happy || 0, 0, 1), 5, dt);
    let m = 0;
    if (ctx.talking) {
      const w = 0.5 + 0.5 * Math.sin(t * 15 + 1.8 * Math.sin(t * 4.1 + st.seedPh));
      m = 0.15 + 0.85 * w * w * (0.7 + 0.3 * Math.sin(t * 2.3));
    }
    st.mouth = damp(st.mouth, m, 22, dt);
    st.talk = damp(st.talk, ctx.talking ? 1 : 0, 5, dt);
    // regard
    let yaw = 0, pitch = 0;
    if (ctx.lookAt) {
      _lv.copy(ctx.lookAt);
      st.group.worldToLocal(_lv);
      const h = st.headP, dx = _lv.x - h.x, dy = _lv.y - h.y, dz = _lv.z - h.z;
      yaw = Math.atan2(dx, dz);
      pitch = Math.atan2(dy, Math.hypot(dx, dz));
      if (Math.abs(yaw) > 2.4) yaw = 0;
    }
    st.yawT = clamp(yaw, -st.maxYaw, st.maxYaw);
    st.pitchT = clamp(pitch, -0.35, 0.35);
    st.yaw = damp(st.yaw, st.yawT, 5, dt);
    st.pitch = damp(st.pitch, st.pitchT, 5, dt);
    // clignement
    st.blinkT -= dt;
    if (st.blinkT < -0.13) st.blinkT = 1.8 + st.rnd() * 3.5;
    st.blink = st.blinkT < 0 ? 0.12 : 1;
    // saut de joie
    st.hop = st.happy * Math.max(0, Math.sin(t * 9 + st.seedPh)) * 0.14;
  }
  const rest = (st, name) => st.B[name].position.copy(st.L[name]);
  const lookPupil = (st, nameL, nameR, k) => {
    const dx = clamp(st.yawT - st.yaw * 0.6, -0.8, 0.8) * k, dy = clamp(st.pitchT - st.pitch * 0.6, -0.6, 0.6) * k;
    rest(st, nameL).x += dx; st.B[nameL].position.y += dy;
    rest(st, nameR).x += dx; st.B[nameR].position.y += dy;
  };

  const ANIM = {};
  ANIM.rojar = (st, dt, t) => {
    const B = st.B, w = st.walk, ph = st.phase, p0 = st.seedPh;
    rest(st, 'root').y += st.hop + w * 0.035 * (0.5 - 0.5 * Math.cos(2 * ph));
    B.body.rotation.set(w * 0.035 * Math.sin(2 * ph), 0, w * 0.02 * Math.sin(ph));
    B.body.scale.set(1, 1 + 0.018 * Math.sin(t * 1.7 + p0), 1);
    const sw = Math.sin(ph) * 0.5 * w;
    B.legFL.rotation.x = sw; B.legBR.rotation.x = sw * 0.9;
    B.legFR.rotation.x = -sw; B.legBL.rotation.x = -sw * 0.9;
    B.head.rotation.set(-st.pitch + 0.04 * Math.sin(t * 0.9 + p0) + st.talk * 0.05 * Math.sin(t * 7) - st.happy * 0.1, st.yaw, 0.04 * Math.sin(t * 0.6 + p0));
    B.jaw.rotation.x = 0.12 + st.mouth * 0.5 + st.happy * 0.18;
    rojarEar(st, B.earL, B.ear2L, 1);
    rojarEar(st, B.earR, B.ear2R, -1);
    B.eyeL.scale.y = st.blink; B.eyeR.scale.y = st.blink;
    B.bush.rotation.set(0, 0, 0.06 * Math.sin(t * 2.1 + p0) + w * 0.05 * Math.sin(2 * ph));
    B.bush2.rotation.set(0.03 * Math.sin(t * 1.7), 0, -0.05 * Math.sin(t * 2.3 + p0) - w * 0.05 * Math.sin(2 * ph));
  };
  // (les helpers lisent st.* : pas de doubles passés en argument → pas de boxing V8)
  function rojarEar(st, e1, e2, s) {
    const t = st.t, w = st.walk, ph = st.phase, p0 = st.seedPh;
    const twitch = Math.pow(Math.max(0, Math.sin(t * 0.9 + p0 + s)), 30);
    e1.rotation.set(-0.12 - w * 0.2 * Math.sin(2 * ph + 0.6) + st.happy * 0.25 + 0.05 * Math.sin(t * 1.3 + s), 0, -s * (0.08 + 0.06 * Math.sin(t * 1.1 + s * 2) + twitch * 0.35));
    e2.rotation.set(-0.15 - w * 0.25 * Math.sin(2 * ph) + 0.08 * Math.sin(t * 1.9 + s), 0, -s * 0.06 * Math.sin(t * 1.5));
  }
  ANIM.rajotour = (st, dt, t) => {
    const B = st.B, w = st.walk, ph = st.phase, p0 = st.seedPh;
    rest(st, 'root').y += st.hop + w * 0.06 * Math.abs(Math.sin(ph));
    B.hips.rotation.set(0, w * 0.15 * Math.sin(ph), w * 0.12 * Math.sin(ph) + 0.035 * Math.sin(t * 1.1 + p0));
    const j = Math.sin(t * 3.2 + p0) * 0.03 + st.mouth * 0.04;
    B.torso.scale.set(1 + j, 1 - j, 1 + j * 0.5);
    B.torso.rotation.set(-st.pitch * 0.6 + w * 0.08 - st.happy * 0.08, st.yaw * 0.8, -w * 0.08 * Math.sin(ph));
    B.mouth.scale.set(1 + st.happy * 0.15, 0.8 + st.mouth * 0.9 + st.happy * 0.25, 1);
    rajSide(st, B.legL, B.footL, B.earL, B.ear2L, 1);
    rajSide(st, B.legR, B.footR, B.earR, B.ear2R, -1);
    B.eyeL.scale.y = st.blink; B.eyeR.scale.y = st.blink;
    lookPupil(st, 'pupilL', 'pupilR', 0.012);
  };
  function rajSide(st, leg, foot, e1, e2, s) {
    const t = st.t, w = st.walk, ph = st.phase;
    leg.rotation.set(s * w * 0.5 * Math.sin(ph), 0, -s * 0.05 * w);
    foot.rotation.set(s * w * 0.35 * Math.sin(ph - 0.8), 0, s * 0.1 * w * Math.max(0, Math.sin(ph * s)));
    e1.rotation.set(0.06 * Math.sin(t * 1.6 + s), 0, -s * (0.12 * Math.sin(t * 1.3 + s * 1.7) + w * 0.12 * Math.sin(ph + 1)));
    e2.rotation.set(0.08 * Math.sin(t * 2.1 + s), 0, -s * (0.18 * Math.sin(t * 1.3 + s * 1.7 - 0.8) + w * 0.18 * Math.sin(ph)));
  }
  ANIM.larwai = (st, dt, t) => {
    const B = st.B, w = st.walk, ph = st.phase, p0 = st.seedPh;
    rest(st, 'root').y += st.hop + w * 0.03 * (0.5 - 0.5 * Math.cos(2 * ph));
    B.body.rotation.set(w * 0.03 * Math.sin(2 * ph), 0, w * 0.03 * Math.sin(ph));
    B.body.scale.set(1 + 0.015 * Math.sin(t * 1.5 + p0), 1 + 0.02 * Math.sin(t * 1.5 + p0), 1);
    const sw = Math.sin(ph) * 0.45 * w;
    B.legFL.rotation.x = sw; B.legBR.rotation.x = sw;
    B.legFR.rotation.x = -sw; B.legBL.rotation.x = -sw;
    bristle(st, B.spk0, 0); bristle(st, B.spk1, 1); bristle(st, B.spk2, 2);
    B.head.rotation.set(-st.pitch + 0.04 * Math.sin(t * 1.1 + p0), st.yaw, 0.03 * Math.sin(t * 0.7));
    B.jaw.rotation.x = 0.06 + st.mouth * 0.45 + st.happy * 0.15;
    const wag = 2.4 + w * 2, a = 0.22 + w * 0.15 + st.happy * 0.25;
    B.tail1.rotation.set(0.1 * Math.sin(t * 1.3), a * Math.sin(t * wag + p0), 0);
    B.tail2.rotation.set(0.08 * Math.sin(t * 1.3 - 0.5), a * 1.2 * Math.sin(t * wag + p0 - 0.9), 0);
    B.tail3.rotation.set(0.1 * Math.sin(t * 1.3 - 1), a * 1.4 * Math.sin(t * wag + p0 - 1.8), 0);
    B.eyeL.scale.y = st.blink; B.eyeR.scale.y = st.blink;
    lookPupil(st, 'pupilL', 'pupilR', 0.012);
  };
  function bristle(st, b, k) {
    const t = st.t;
    const s = 1 + 0.045 * Math.sin(t * 3.4 - k * 1.3 + st.seedPh) + st.happy * 0.06 + st.talk * 0.03 * Math.sin(t * 9 + k);
    b.scale.set(s, s, s);
  }
  ANIM.bouboule = (st, dt, t) => {
    const B = st.B, w = st.walk, ph = st.phase, p0 = st.seedPh;
    const hopW = Math.abs(Math.sin(ph)) * w;
    rest(st, 'root').y += st.hop + hopW * 0.13 + 0.02 * (1 - w) * (0.5 + 0.5 * Math.sin(t * 2 + p0));
    const sq = 1 + w * 0.14 * (Math.abs(Math.sin(ph)) - 0.45) + 0.02 * Math.sin(t * 2 + p0) + st.mouth * 0.03;
    const sx = 1 / Math.sqrt(sq);
    B.body.scale.set(sx, sq, sx);
    B.body.rotation.set(w * 0.12, 0, 0.05 * Math.sin(t * 1.3 + p0) + w * 0.05 * Math.sin(ph));
    B.head.rotation.set(-st.pitch * 0.7 - w * 0.08, st.yaw, 0.08 * Math.sin(t * 0.9 + p0) + st.talk * 0.06 * Math.sin(t * 5));
    B.mouth.scale.set(1, 0.06 + st.mouth * 1.0 + st.happy * 0.55, 1);
    const wave = st.happy * (0.6 + 0.5 * Math.sin(t * 12));
    B.armL.rotation.set(w * 0.4 * Math.sin(ph), 0, wave + 0.1 * Math.sin(t * 1.7 + 1) + st.talk * 0.15 * Math.sin(t * 6 + 1));
    B.armR.rotation.set(-w * 0.4 * Math.sin(ph), 0, -(wave * 0.4 + 0.1 * Math.sin(t * 1.7 - 1) + st.talk * 0.15 * Math.sin(t * 6 - 1)));
    B.eyeL.scale.y = st.blink; B.eyeR.scale.y = st.blink;
    lookPupil(st, 'pupilL', 'pupilR', 0.008);
  };
  ANIM.parasol = (st, dt, t) => {
    const B = st.B, p0 = st.seedPh;
    const sway = 0.035 + st.talk * 0.03 + st.happy * 0.05;
    B.canopy.rotation.set(sway * Math.sin(t * 0.8 + p0), st.yaw, sway * Math.sin(t * 1.1 + p0 + 1) + st.talk * 0.03 * Math.sin(t * 6));
    rest(st, 'canopy').y += st.hop * 0.4;
    B.canopy.scale.set(1, 1 - st.mouth * 0.03 + st.happy * 0.02 * Math.sin(t * 9), 1);
    B.mouth.scale.set(1 + st.happy * 0.08, 0.45 + st.mouth * 0.95 + st.happy * 0.25, 1);
    B.eyeL.scale.y = st.blink; B.eyeR.scale.y = st.blink;
    // pupilles : axe x local = tangente horizontale de la toile
    const dx = clamp(st.yawT - st.yaw, -0.6, 0.6) * 0.02, dy = clamp(st.pitchT, -0.5, 0.5) * 0.03;
    rest(st, 'pupilL').x += dx; B.pupilL.position.y += dy;
    rest(st, 'pupilR').x += dx; B.pupilR.position.y += dy;
  };
  const easeBack = (x) => { const c1 = 1.9, c3 = c1 + 1, u = x - 1; return 1 + c3 * u * u * u + c1 * u * u; };
  function animTree(st, dt, t) {
    const B = st.B, p0 = st.seedPh, wind = 0.6 + 0.4 * Math.sin(t * 0.23 + p0);
    B.trunk2.rotation.set(0.012 * wind * Math.sin(t * 0.7 + p0), 0, 0.016 * wind * Math.sin(t * 0.9 + p0));
    B.crown.rotation.set(0.02 * wind * Math.sin(t * 0.8 + p0 + 1), 0.01 * Math.sin(t * 0.5), 0.025 * wind * Math.sin(t * 1.0 + p0 + 0.5));
    const amp = st.fruitAmp, n = st.fb.length;
    for (let i = 0; i < n; i++) {
      const b = st.fb[i];
      b.rotation.set(amp * Math.sin(t * 1.6 + i * 1.7 + p0) * wind, 0, amp * 0.8 * Math.sin(t * 1.25 + i * 2.3));
      let s;
      if (!st.has[i]) {
        st.wait[i] -= dt;
        if (st.wait[i] <= 0) { st.has[i] = true; st.grow[i] = 0; st.left++; }
        s = 1e-4;
      } else {
        if (st.grow[i] < 1) st.grow[i] = Math.min(1, st.grow[i] + dt * 1.4);
        s = Math.max(1e-4, easeBack(st.grow[i]));
      }
      b.scale.set(s, s, s);
    }
  }

  // ---------------------------------------------------------------------------
  // Instances
  // ---------------------------------------------------------------------------
  const IDENT = new THREE.Matrix4();
  function create(kind, opts) {
    opts = opts || {};
    if (!BUILD[kind]) throw new Error('KaraounArt: kind inconnu ' + kind);
    const quality = opts.quality === 'low' ? 'low' : 'high';
    const def = getDef(kind, quality);
    const scale = opts.scale || 1;
    const group = new THREE.Group();
    group.name = 'karaoun_' + kind;
    const bones = def.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; o.position.copy(b.lp); o.quaternion.copy(b.lq); return o; });
    def.bones.forEach((b, i) => (b.parent < 0 ? group : bones[b.parent]).add(bones[i]));
    const skeleton = new THREE.Skeleton(bones, def.inverses);
    const M_ = mats('sk');
    const meshes = [];
    for (const layer of ['lit', 'candy', 'unlit', 'ink']) {
      const g = def[layer];
      if (!g) continue;
      const m = new THREE.SkinnedMesh(g, M_[layer]);
      m.bind(skeleton, IDENT);
      if (layer === 'ink') { m.renderOrder = -1; m.userData.isOutline = true; m.raycast = () => {}; }
      m.name = kind + '_' + layer;
      group.add(m);
      meshes.push(m);
    }
    group.scale.setScalar(scale);
    const seed = opts.seed == null ? (Math.random() * 1e9) | 0 : opts.seed;
    const rnd = TT.rng(seed * 2654435761 + 17);
    const B = {}, L = {};
    def.bones.forEach((b, i) => { B[b.name] = bones[i]; L[b.name] = b.lp; });
    const ex = def.extra;
    const st = {
      group, B, L, rnd, t: 0.5, seedPh: rnd() * TAU, phase: rnd() * TAU, walk: 0, mouth: 0, talk: 0, happy: 0, hop: 0,
      yaw: 0, pitch: 0, yawT: 0, pitchT: 0, blinkT: 1 + rnd() * 3, blink: 1,
      stride: kind === 'bouboule' ? 0.55 : kind === 'rajotour' ? 0.7 : 0.9,
      maxYaw: kind === 'parasol' ? 1.2 : kind === 'rajotour' || kind === 'bouboule' ? 0.7 : 0.55,
      headP: ex.head ? ex.head.clone() : new V3(0, 1, 0),
    };
    const mouth = new THREE.Object3D();
    mouth.name = 'mouth';
    B[ex.mouth[0]].add(mouth);
    mouth.position.copy(ex.mouth[1]).applyMatrix4(def.inverses[def.names[ex.mouth[0]]]);
    const c = {
      kind, group, height: ex.height * scale, radius: ex.radius * scale, mouth, headTop: ex.headTop.clone(), skeleton,
      update(dt, t, ctx) {
        ctx = ctx || NO_CTX;
        if (!(dt > 0)) dt = 0;
        if (dt > 0.1) dt = 0.1;
        if (st.fb) { animTree(st, dt, t); return; }
        common(st, dt, t, ctx);
        ANIM[kind](st, dt, t, ctx);
      },
      dispose() {
        if (group.parent) group.parent.remove(group);
        skeleton.dispose();
      },
    };
    if (ex.canopyRadius) c.canopyRadius = ex.canopyRadius * scale;
    if (FRUIT[kind]) {
      const n = ex.fruits.length;
      st.fb = []; st.has = []; st.grow = []; st.wait = []; st.left = n;
      for (let i = 0; i < n; i++) { st.fb.push(B['fruit' + i]); st.has.push(true); st.grow.push(1); st.wait.push(0); }
      st.fruitAmp = kind === 'sucettier' ? 0.05 : kind === 'arbre_viande' ? 0.16 : 0.1;
      c.crownRadius = ex.crownRadius * scale;
      c.crownY = ex.crownY * scale;
      c.fruitKind = FRUIT[kind];
      Object.defineProperty(c, 'fruitsLeft', { get: () => st.left, enumerable: true });
      // retire un fruit visible (le plus proche de `near` (V3 monde) si fourni, sinon le plus bas) → { kind, position }
      c.takeFruit = (near) => {
        let best = -1, bd = Infinity;
        if (near) { _lv.copy(near); group.worldToLocal(_lv); }
        for (let i = 0; i < n; i++) {
          if (!st.has[i] || st.grow[i] < 1) continue;
          const f = ex.fruits[i], d = near ? f.distanceToSquared(_lv) : f.y;
          if (d < bd) { bd = d; best = i; }
        }
        if (best < 0) return null;
        st.has[best] = false; st.grow[best] = 0; st.wait[best] = REGROW * (0.9 + rnd() * 0.2); st.left--;
        const position = ex.fruits[best].clone();
        group.localToWorld(position);
        return { kind: FRUIT[kind], position };
      };
    }
    c.update(0, 0, NO_CTX);
    return c;
  }

  // ---------------------------------------------------------------------------
  // Nourriture tenue en main (~15 cm) : Mesh statique + contour (2–3 draw calls)
  // ---------------------------------------------------------------------------
  const FOODS = new Map();
  function foodDef(kind) {
    let d = FOODS.get(kind);
    if (d) return d;
    const R = Rig(1, 1);
    R.bone('root', null, v3(0, 0, 0));
    if (kind === 'sucette') lollipop(R, v3(0, 0, 0), v3(0, 1, 0), v3(0, 0, 1), 0.045, 0, 'root', 0.004, 0.08);
    else if (kind === 'viande') {
      gigot(R, v3(0, 0, 0), 0.26, 'root', 0.004, 0);
    } else burger(R, v3(0, 0, 0), 0.26, 'root', 0.004, 0);
    d = compile(R, false);
    FOODS.set(kind, d);
    return d;
  }
  function createFood(kind) {
    const k = kind === 'gigot' || kind === 'jambon' ? 'viande' : kind === 'lollipop' ? 'sucette' : kind;
    if (k !== 'sucette' && k !== 'viande' && k !== 'burger') throw new Error('KaraounArt: aliment inconnu ' + kind);
    const d = foodDef(k), Ms = mats('st');
    const root = new THREE.Group();
    root.name = 'food_' + k;
    for (const layer of ['lit', 'candy', 'ink']) {
      if (!d[layer]) continue;
      const m = new THREE.Mesh(d[layer], Ms[layer]);
      if (layer === 'ink') { m.renderOrder = -1; m.userData.isOutline = true; m.raycast = () => {}; }
      root.add(m);
    }
    if (k === 'viande') root.rotation.x = PI; // os vers le bas (poignée), viande en haut
    root.userData.kind = k;
    return root;
  }

  function triangles(obj, withOutlines) {
    let n = 0;
    obj.traverse((o) => {
      if (!o.isMesh || (withOutlines === false && o.userData.isOutline)) return;
      const g = o.geometry;
      n += (g.index ? g.index.count : g.attributes.position.count) / 3;
    });
    return Math.round(n);
  }

  TT.KaraounArt = {
    kinds: KINDS.slice(),
    creatures: ['rajotour', 'larwai', 'rojar', 'bouboule'],
    trees: Object.keys(FRUIT),
    fruitOf: Object.assign({}, FRUIT),
    isTree: (k) => !!FRUIT[k],
    create,
    createFood,
    triangles,
    // précompile les géométries d'un kind (évite un à-coup au premier create)
    prewarm(quality) { KINDS.forEach((k) => getDef(k, quality === 'low' ? 'low' : 'high')); ['sucette', 'viande', 'burger'].forEach(foodDef); },
  };
})();
