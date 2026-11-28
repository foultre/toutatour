// TOUTATOUR — karaoun.js : niveau 8 « Le monde de Karaoun » (balade, pas de course).
// Monde ~2,5 km : îles, plages, montagne, rivières à chutes, villes, forêt, 3 toboggans, bateau pirate.
// Rendu (passe design) : terrain toon éclairé (couleurs perçues × GAIN, comme riverside.js), relief sculpté du Mont,
// flore instanciée par tronçon avec LOD + contours encrés, village organique, port, phares, galion pirate.
// API : TT.Karaoun.build(scene, opts) → voir CONTRACT_V4_karaoun.md.
// heightAt : grille précalculée + interpolation bilinéaire. Aucune allocation dans update / heightAt / landContact.
//
// Eau : W.installWater() pose un fournisseur TT.Water (mer = false → houle ; rivières et lacs = hauteur locale ;
// toboggans = TT.Slide). TT.Water.setFalls ne sait pas faire une rivière locale AU-DESSUS de la mer
// (offset ≤ 0, largeur infinie, 3 chutes max) : les chutes sont donc dans le fournisseur + TT.Falls.
// Le patch water.js est décrit en tête de installWater.
(function () {
  'use strict';
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI;
  const TAU = PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a || 1), 0, 1); return t * t * (3 - 2 * t); };
  const hypot = Math.hypot;

  const HALF = 1280;
  const CELL = 4;
  const N = ((HALF * 2) / CELL | 0) + 1;
  const ORIGIN = -HALF;
  const SEA = -12;
  // Profil de chute (identique à water.js / falls.js) pour que le rideau colle à la surface.
  const F_PRE = 40, F_BRINK = 2.5, F_DD = 0.35;

  const _c = new THREE.Color();
  const _m4 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _e = new THREE.Euler();
  const _v = new V3();
  const _v2 = new V3();
  const _sc = new V3();
  const _n = new V3();
  const _lc = { pen: 0, nx: 0, nz: 0 };
  const _rq = { d: 0, t: 0, s: 0, hw: 0, y: 0, px: 0, pz: 0, tx: 0, tz: 0, dy: 0 };

  // ---------------------------------------------------------------------------
  // Îles
  // ---------------------------------------------------------------------------
  // ang : 0 = +X (est), sens trigo. b0 = début de plage (fraction du rayon de rive).
  const ISLANDS = [
    { id: 'accueil', name: 'Plage d’Accueil', cx: -360, cz: 40, R: 178, peak: 12, kind: 'beach', b0: 0.60,
      a1: 0.07, f1: 2, p1: 0.4, a2: 0.045, f2: 4, p2: 1.1,
      coves: [{ a: 0.15, w: 0.42, d: 26 }] },
    { id: 'karaoun', name: 'Mont Karaoun', cx: 460, cz: -180, R: 430, peak: 162, kind: 'mountain', b0: 0.86,
      a1: 0.05, f1: 3, p1: 0.2, a2: 0.03, f2: 5, p2: 2.0, trailAng: 0.9 },
    { id: 'ville', name: 'Ville de Karaoun', cx: -780, cz: -500, R: 230, peak: 8, kind: 'town', b0: 0.70,
      a1: 0.04, f1: 2, p1: 1.0, a2: 0.03, f2: 5, p2: 0.3 },
    { id: 'foret', name: 'Forêt des Cimes', cx: -430, cz: 710, R: 300, peak: 40, kind: 'forest', b0: 0.78,
      a1: 0.06, f1: 2, p1: 2.2, a2: 0.04, f2: 5, p2: 0.6 },
    { id: 'criques', name: 'Île aux Criques', cx: 560, cz: 640, R: 172, peak: 10, kind: 'coves', b0: 0.56,
      a1: 0.05, f1: 3, p1: 0.8, a2: 0.03, f2: 6, p2: 1.4,
      coves: [{ a: 0.5, w: 0.34, d: 32 }, { a: 2.2, w: 0.40, d: 38 }, { a: 3.7, w: 0.30, d: 26 }, { a: -1.3, w: 0.36, d: 30 }] },
    { id: 'phare', name: 'Rocher du Phare', cx: 1040, cz: 60, R: 76, peak: 28, kind: 'lighthouse', b0: 0.82,
      a1: 0.08, f1: 3, p1: 0.5, a2: 0.04, f2: 5, p2: 1.7 },
    { id: 'lac', name: 'Île du Lac', cx: -990, cz: 230, R: 205, peak: 18, kind: 'lake', b0: 0.74,
      a1: 0.05, f1: 2, p1: 0.9, a2: 0.03, f2: 4, p2: 2.4,
      knobAng: 2.5, knobR: 32, knobH: 18 },
    { id: 'fleurs', name: 'Îlot aux Fleurs', cx: 150, cz: -840, R: 108, peak: 8, kind: 'flowers', b0: 0.58,
      a1: 0.09, f1: 3, p1: 1.3, a2: 0.05, f2: 6, p2: 0.2 },
  ];

  function shoreR(isl, ang) {
    let s = isl.R * (1 + isl.a1 * Math.sin(ang * isl.f1 + isl.p1) + isl.a2 * Math.sin(ang * isl.f2 + isl.p2));
    const c = isl.coves;
    if (c) for (let i = 0; i < c.length; i++) {
      let d = ang - c[i].a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const w = c[i].w;
      s -= c[i].d * Math.exp(-(d * d) / (w * w));
    }
    return s;
  }
  function islandHeight(isl, x, z) {
    const dx = x - isl.cx, dz = z - isl.cz;
    const r = hypot(dx, dz);
    if (r > isl.R * 1.28 + 8) return -1e8;
    const ang = Math.atan2(dz, dx);
    const shore = shoreR(isl, ang);
    const rn = r / shore;
    if (rn >= 1.22) return -1e8;
    if (rn >= 1) {
      const t = (rn - 1) / 0.22;
      return lerp(0.08, -8.5, t * t * (3 - 2 * t));
    }
    const b0 = isl.b0;
    if (rn >= b0) {
      const t = (rn - b0) / (1 - b0);
      const s = t * t * (3 - 2 * t);
      const inland = isl.kind === 'lighthouse' ? 1.3 : 2.05;
      return lerp(inland, 0.08, s);
    }
    const u = rn / b0;
    return interior(isl, u, ang, x, z);
  }
  function interior(isl, u, ang, x, z) {
    const k = isl.kind;
    if (k === 'mountain') {
      const t = 1 - clamp((u - 0.07) / 0.55, 0, 1);
      const s = t * t * (3 - 2 * t);
      let y = 2.3 + (isl.peak - 2.3) * s;
      y += 10 * Math.sin(ang * 3 + 0.7) * u * (1 - u) * 4;
      y += 6 * Math.sin(ang * 5 - 1.1) * Math.sin(u * PI);
      if (u < 0.10) y = lerp(isl.peak - 1.2, y, u / 0.10);
      return Math.max(2.2, y);
    }
    if (k === 'town') {
      const pad = 3.35;
      if (u < 0.62) return pad + 0.35 * Math.sin(ang * 2);
      const t = (u - 0.62) / 0.38;
      return lerp(pad, 2.05, t * t * (3 - 2 * t));
    }
    if (k === 'forest') {
      let y = 3.2 + 30 * Math.pow(1 - u, 1.25);
      y += 7 * Math.sin(ang * 2 + 0.6) * Math.sin(PI * (1 - u));
      y += 3.5 * Math.sin(ang * 5 + x * 0.01);
      return Math.max(2.4, y);
    }
    if (k === 'lighthouse') {
      const t = 1 - clamp((u - 0.05) / 0.7, 0, 1);
      const s = t * t * (3 - 2 * t);
      let y = 1.4 + (isl.peak - 1.4) * s;
      if (u < 0.16) y = isl.peak * 0.72;
      return y;
    }
    if (k === 'lake') {
      let y = 2.3 + 5.5 * (1 - u);
      const kx = isl.cx + Math.cos(isl.knobAng) * isl.R * 0.38;
      const kz = isl.cz + Math.sin(isl.knobAng) * isl.R * 0.38;
      const kd = hypot(x - kx, z - kz);
      y += isl.knobH * Math.exp(-(kd * kd) / (2 * isl.knobR * isl.knobR));
      return y;
    }
    // plage, criques, fleurs : dunes basses
    let y = 2.1 + (isl.peak - 2) * (1 - u) * (0.55 + 0.45 * Math.sin(ang * 2 + isl.p1));
    y += 1.4 * Math.sin(ang * 4 + 0.5) * (1 - u);
    return Math.max(1.7, y);
  }
  function seabed(x, z) {
    return SEA + 1.6 * Math.sin(x * 0.0041) * Math.cos(z * 0.0036) + 0.8 * Math.sin(x * 0.011 + z * 0.009);
  }

  // ---------------------------------------------------------------------------
  // Rivières / lacs (polyligne + profil de chute)
  // ---------------------------------------------------------------------------
  function yFall(s, falls, y0) {
    let y = y0;
    for (let i = 0; i < falls.length; i++) {
      const f = falls[i];
      const u = s - f.s;
      if (u <= -F_PRE) continue;
      if (u <= 0) { const k = smooth(-F_PRE, 0, u); y -= F_DD * k * k; }
      else if (u < F_BRINK) { const k = u / F_BRINK; y -= F_DD + (f.drop - F_DD) * k * k; }
      else y -= f.drop;
    }
    return y;
  }
  function resamplePath(wps, step) {
    const pts = [wps[0]];
    for (let i = 1; i < wps.length; i++) {
      const a = pts[pts.length - 1], b = wps[i];
      const L = hypot(b.x - a.x, b.z - a.z);
      const n = Math.max(1, Math.round(L / step));
      for (let k = 1; k <= n; k++) pts.push({ x: lerp(a.x, b.x, k / n), z: lerp(a.z, b.z, k / n) });
    }
    let s = 0;
    pts[0].s = 0;
    for (let i = 1; i < pts.length; i++) {
      s += hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      pts[i].s = s;
    }
    return pts;
  }
  function makeRiver(name, wps, y0, fallAt, hw0, mouth) {
    const pts = resamplePath(wps, 4);
    const total = pts[pts.length - 1].s;
    const falls = [];
    for (let i = 0; i < fallAt.length; i++) {
      const s = clamp(fallAt[i].at * total, F_PRE + 8, total - (mouth || 70) - 10);
      falls.push({ s, drop: fallAt[i].drop });
    }
    falls.sort((a, b) => a.s - b.s);
    const mouthS = total - (mouth || 70);
    for (let i = 0; i < pts.length; i++) {
      let y = yFall(pts[i].s, falls, y0);
      if (pts[i].s > mouthS) y = lerp(y, 0, smooth(mouthS, total, pts[i].s));
      pts[i].y = y;
      const widen = pts[i].s > mouthS ? 1 + 1.35 * smooth(mouthS, total, pts[i].s) : 1;
      pts[i].hw = hw0 * widen;
    }
    // descripteurs visuels (crête)
    const specs = [];
    for (let i = 0; i < falls.length; i++) {
      const f = falls[i];
      let k = 0;
      while (k < pts.length - 2 && pts[k + 1].s < f.s) k++;
      const a = pts[k], b = pts[k + 1];
      const dx = b.x - a.x, dz = b.z - a.z, L = hypot(dx, dz) || 1;
      const yTop = y0 - falls.slice(0, i).reduce((s, g) => s + g.drop, 0);
      specs.push({
        x: a.x, z: a.z, dirX: dx / L, dirZ: dz / L, halfWidth: hw0 * 0.92, bow: 0,
        drop: f.drop, yTop, yBottom: yTop - f.drop, s: f.s,
      });
    }
    return { name, pts, total, falls: specs, hw0, y0 };
  }
  function arcWps(isl, a0, r0, a1, r1, n, bulge) {
    const w = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = lerp(a0, a1, t) + Math.sin(t * PI) * (bulge || 0);
      const r = lerp(r0, r1, t);
      w.push({ x: isl.cx + Math.cos(a) * r, z: isl.cz + Math.sin(a) * r });
    }
    return w;
  }

  function buildRivers() {
    const K = ISLANDS[1], F = ISLANDS[3], L = ISLANDS[6];
    const rivers = [];
    // Mont Karaoun : lac ~28 m, deux chutes, embouchure à l'ouest (chenal vers la plage d'accueil).
    rivers.push(makeRiver('karaoun', arcWps(K, 2.15, K.R * 0.34, Math.PI, K.R * 1.06, 18, 0.22),
      28, [{ at: 0.30, drop: 12 }, { at: 0.58, drop: 10 }], 13, 80));
    // Forêt : ruisseau, une chute, embouchure au sud.
    rivers.push(makeRiver('foret', arcWps(F, 1.7, F.R * 0.28, -1.35, F.R * 1.05, 14, -0.18),
      16, [{ at: 0.42, drop: 9 }], 10, 60));
    // Île du Lac : lac perché + chute vers le sud-est.
    rivers.push(makeRiver('lac', arcWps(L, 0.4, L.R * 0.16, 0.55, L.R * 1.08, 10, 0.05),
      6.5, [{ at: 0.55, drop: 6.2 }], 12, 40));
    const lakes = [
      { name: 'lac-karaoun', x: K.cx + Math.cos(2.15) * K.R * 0.30, z: K.cz + Math.sin(2.15) * K.R * 0.30, r: 26, y: 28 },
      { name: 'lac-foret', x: F.cx + Math.cos(1.7) * F.R * 0.22, z: F.cz + Math.sin(1.7) * F.R * 0.22, r: 18, y: 16 },
      { name: 'lac-ile', x: L.cx + Math.cos(0.35) * L.R * 0.08, z: L.cz + Math.sin(0.35) * L.R * 0.08, r: 34, y: 6.5 },
    ];
    return { rivers, lakes };
  }

  function hashRivers(rivers) {
    const cell = 16;
    const segs = [];
    for (let r = 0; r < rivers.length; r++) {
      const pts = rivers[r].pts;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        segs.push({ x0: a.x, z0: a.z, x1: b.x, z1: b.z, s0: a.s, s1: b.s, y0: a.y, y1: b.y, hw0: a.hw, hw1: b.hw, ri: r });
      }
    }
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (s.x0 < minX) minX = s.x0; if (s.x1 < minX) minX = s.x1;
      if (s.x0 > maxX) maxX = s.x0; if (s.x1 > maxX) maxX = s.x1;
      if (s.z0 < minZ) minZ = s.z0; if (s.z1 < minZ) minZ = s.z1;
      if (s.z0 > maxZ) maxZ = s.z0; if (s.z1 > maxZ) maxZ = s.z1;
    }
    minX -= 48; minZ -= 48; maxX += 48; maxZ += 48;
    const nx = Math.max(1, Math.ceil((maxX - minX) / cell));
    const nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    const buckets = new Array(nx * nz);
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const pad = Math.max(s.hw0, s.hw1) + 36;
      const x0 = Math.floor((Math.min(s.x0, s.x1) - pad - minX) / cell);
      const x1 = Math.floor((Math.max(s.x0, s.x1) + pad - minX) / cell);
      const z0 = Math.floor((Math.min(s.z0, s.z1) - pad - minZ) / cell);
      const z1 = Math.floor((Math.max(s.z0, s.z1) + pad - minZ) / cell);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
        const k = z * nx + x;
        (buckets[k] || (buckets[k] = [])).push(i);
      }
    }
    return { minX, minZ, cell, nx, nz, buckets, segs };
  }
  function queryRiver(Hsh, x, z, reach) {
    const ix = (x - Hsh.minX) / Hsh.cell | 0;
    const iz = (z - Hsh.minZ) / Hsh.cell | 0;
    if (ix < 0 || iz < 0 || ix >= Hsh.nx || iz >= Hsh.nz) return false;
    const b = Hsh.buckets[iz * Hsh.nx + ix];
    if (!b) return false;
    let best = 1e12;
    const o = _rq;
    let hit = false;
    for (let k = 0; k < b.length; k++) {
      const s = Hsh.segs[b[k]];
      const vx = s.x1 - s.x0, vz = s.z1 - s.z0;
      const L2 = vx * vx + vz * vz || 1;
      let t = ((x - s.x0) * vx + (z - s.z0) * vz) / L2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const px = s.x0 + vx * t, pz = s.z0 + vz * t;
      const dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
      const hw = s.hw0 + (s.hw1 - s.hw0) * t;
      const lim = hw + (reach || 0);
      if (d2 > lim * lim || d2 >= best) continue;
      best = d2;
      hit = true;
      const L = Math.sqrt(L2);
      o.d = Math.sqrt(d2); o.t = t; o.s = s.s0 + (s.s1 - s.s0) * t; o.hw = hw;
      o.y = s.y0 + (s.y1 - s.y0) * t; o.px = px; o.pz = pz;
      o.tx = vx / L; o.tz = vz / L; o.dy = (s.y1 - s.y0) / L;
    }
    return hit;
  }
  function lakeAt(lakes, x, z) {
    for (let i = 0; i < lakes.length; i++) {
      const L = lakes[i];
      const dx = x - L.x, dz = z - L.z;
      if (dx * dx + dz * dz <= L.r * L.r) return L;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Sentier de la montagne (spirale, pente de conception ≤ ~26°)
  // ---------------------------------------------------------------------------
  function pushTrailOffWater(pts, Rh, lakes) {
    for (let iter = 0; iter < 6; iter++) {
      for (let i = 1; i < pts.length - 1; i++) {
        const p = pts[i];
        const L = lakeAt(lakes, p.x, p.z);
        if (L) {
          const dx = p.x - L.x, dz = p.z - L.z, d = hypot(dx, dz) || 1;
          const need = L.r + 20 - d;
          if (need > 0) { p.x += dx / d * (need + 3); p.z += dz / d * (need + 3); }
        }
        if (queryRiver(Rh, p.x, p.z, 24) && _rq.d < _rq.hw + 16) {
          const sx = -_rq.tz, sz = _rq.tx;
          const side = ((p.x - _rq.px) * sx + (p.z - _rq.pz) * sz) >= 0 ? 1 : -1;
          const need = _rq.hw + 18 - _rq.d;
          p.x += sx * side * (need + 2);
          p.z += sz * side * (need + 2);
        }
      }
      for (let i = 1; i < pts.length - 1; i++) {
        pts[i].x = pts[i].x * 0.62 + (pts[i - 1].x + pts[i + 1].x) * 0.19;
        pts[i].z = pts[i].z * 0.62 + (pts[i - 1].z + pts[i + 1].z) * 0.19;
      }
    }
  }
  function reheightTrail(pts, y0, y1, maxG) {
    pts[0].y = y0;
    const n = pts.length - 1;
    for (let i = 1; i < pts.length; i++) {
      const ds = hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z) || 1;
      const goal = y0 + (y1 - y0) * (i / n);
      const cap = pts[i - 1].y + ds * maxG;
      pts[i].y = goal < cap ? goal : cap;
    }
  }
  function buildTrail(isl) {
    const turns = 1.15;
    const steps = 100;
    const rA = isl.R * 0.80, rB = isl.R * 0.09;
    const pts = [];
    let y = 2.5, px = 0, pz = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ang = isl.trailAng + t * turns * TAU;
      const r = rA + (rB - rA) * t;
      const x = isl.cx + Math.cos(ang) * r;
      const z = isl.cz + Math.sin(ang) * r;
      if (i) {
        const ds = hypot(x - px, z - pz);
        const goal = 2.5 + t * (isl.peak - 5);
        y = Math.min(goal, y + ds * 0.48);
      }
      pts.push({ x, z, y });
      px = x; pz = z;
    }
    return pts;
  }
  function hashPts(pts, cell) {
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].x < minX) minX = pts[i].x; if (pts[i].x > maxX) maxX = pts[i].x;
      if (pts[i].z < minZ) minZ = pts[i].z; if (pts[i].z > maxZ) maxZ = pts[i].z;
    }
    minX -= 20; minZ -= 20; maxX += 20; maxZ += 20;
    const nx = Math.max(1, Math.ceil((maxX - minX) / cell));
    const nz = Math.max(1, Math.ceil((maxZ - minZ) / cell));
    const buckets = new Array(nx * nz);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const x0 = Math.floor((Math.min(a.x, b.x) - 12 - minX) / cell);
      const x1 = Math.floor((Math.max(a.x, b.x) + 12 - minX) / cell);
      const z0 = Math.floor((Math.min(a.z, b.z) - 12 - minZ) / cell);
      const z1 = Math.floor((Math.max(a.z, b.z) + 12 - minZ) / cell);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        if (x < 0 || z < 0 || x >= nx || z >= nz) continue;
        const k = z * nx + x;
        (buckets[k] || (buckets[k] = [])).push(i);
      }
    }
    return { minX, minZ, cell, nx, nz, buckets, pts };
  }
  function nearSeg(Hsh, x, z, reach) {
    const ix = (x - Hsh.minX) / Hsh.cell | 0;
    const iz = (z - Hsh.minZ) / Hsh.cell | 0;
    if (ix < 0 || iz < 0 || ix >= Hsh.nx || iz >= Hsh.nz) return null;
    const b = Hsh.buckets[iz * Hsh.nx + ix];
    if (!b) return null;
    let best = reach * reach, hit = null;
    for (let k = 0; k < b.length; k++) {
      const i = b[k], a = Hsh.pts[i], c = Hsh.pts[i + 1];
      const vx = c.x - a.x, vz = c.z - a.z, L2 = vx * vx + vz * vz || 1;
      let t = ((x - a.x) * vx + (z - a.z) * vz) / L2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const px = a.x + vx * t, pz = a.z + vz * t;
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (d2 < best) { best = d2; hit = { d: Math.sqrt(d2), y: a.y + (c.y - a.y) * t, t, i }; }
    }
    return hit;
  }

  // ---------------------------------------------------------------------------
  // Grille
  // ---------------------------------------------------------------------------
  function bake(rivers, lakes, trail) {
    pushTrailOffWater(trail.pts, hashRivers(rivers), lakes);
    reheightTrail(trail.pts, 3.2, ISLANDS[1].peak - 6, 0.50);
    const H = new Float32Array(N * N);
    const own = new Uint8Array(N * N);
    const flag = new Uint8Array(N * N); // 1 sentier, 2 rampe
    for (let j = 0; j < N; j++) {
      const z = ORIGIN + j * CELL;
      for (let i = 0; i < N; i++) {
        const x = ORIGIN + i * CELL;
        let best = seabed(x, z), ow = 0;
        for (let k = 0; k < ISLANDS.length; k++) {
          const h = islandHeight(ISLANDS[k], x, z);
          if (h > best) { best = h; ow = k + 1; }
        }
        const id = j * N + i;
        H[id] = best;
        own[id] = ow;
      }
    }
    const Rh = hashRivers(rivers);
    // lacs
    function carveDisk(cx, cz, r, yWater, depth) {
      const i0 = clamp(Math.floor((cx - r - 10 - ORIGIN) / CELL), 0, N - 1);
      const i1 = clamp(Math.ceil((cx + r + 10 - ORIGIN) / CELL), 0, N - 1);
      const j0 = clamp(Math.floor((cz - r - 10 - ORIGIN) / CELL), 0, N - 1);
      const j1 = clamp(Math.ceil((cz + r + 10 - ORIGIN) / CELL), 0, N - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = ORIGIN + i * CELL, z = ORIGIN + j * CELL;
        const d = hypot(x - cx, z - cz);
        const id = j * N + i;
        if (d < r * 0.92) H[id] = yWater - depth;
        else if (d < r + 8) {
          const k = smooth(r * 0.92, r + 8, d);
          const bank = Math.max(H[id], yWater + 1.1);
          H[id] = lerp(yWater - depth * 0.3, bank, k);
        }
      }
    }
    for (let i = 0; i < lakes.length; i++) carveDisk(lakes[i].x, lakes[i].z, lakes[i].r, lakes[i].y, 3.4);
    // rivières
    for (let j = 0; j < N; j++) {
      const z = ORIGIN + j * CELL;
      for (let i = 0; i < N; i++) {
        const x = ORIGIN + i * CELL;
        if (!queryRiver(Rh, x, z, 32)) continue;
        const o = _rq;
        if (o.y < 0.05) continue;
        const id = j * N + i;
        const bed = o.y - (3.1 + 1.3 * (1 - Math.min(1, o.d / (o.hw || 1))));
        if (o.d < o.hw * 0.95) H[id] = bed;
        else if (o.d < o.hw + 28) {
          const k = smooth(o.hw * 0.95, o.hw + 28, o.d);
          const bank = Math.max(H[id], o.y + 0.6);
          H[id] = lerp(bed, bank, k);
        }
      }
    }
    // sentier en dernier : shelf plat (la rivière ne le recoupe pas, le tracé l'évite)
    const th = hashPts(trail.pts, 16);
    const reach = 22;
    for (let j = 0; j < N; j++) {
      const z = ORIGIN + j * CELL;
      if (z < th.minZ || z > th.minZ + th.nz * th.cell) continue;
      for (let i = 0; i < N; i++) {
        const x = ORIGIN + i * CELL;
        const hit = nearSeg(th, x, z, reach);
        if (!hit) continue;
        const id = j * N + i;
        if (hit.d < 7) { H[id] = hit.y; flag[id] = 1; }
        else {
          const k = smooth(7, reach, hit.d);
          H[id] = lerp(hit.y, H[id], k);
          if (hit.d < 9) flag[id] = 1;
        }
      }
    }
    return { H, own, flag, Rh, th, carveDisk };
  }

  function sampleH(H, x, z) {
    const gx = (x - ORIGIN) / CELL, gz = (z - ORIGIN) / CELL;
    if (gx < 0 || gz < 0 || gx > N - 1 || gz > N - 1) return SEA;
    const i = gx | 0, j = gz | 0;
    const tx = gx - i, tz = gz - j;
    const i1 = i < N - 1 ? i + 1 : i;
    const j1 = j < N - 1 ? j + 1 : j;
    const h00 = H[j * N + i], h10 = H[j * N + i1], h01 = H[j1 * N + i], h11 = H[j1 * N + i1];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  }
  function stampDisk(H, cx, cz, r, fn) {
    const i0 = clamp(Math.floor((cx - r - ORIGIN) / CELL), 0, N - 1);
    const i1 = clamp(Math.ceil((cx + r - ORIGIN) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((cz - r - ORIGIN) / CELL), 0, N - 1);
    const j1 = clamp(Math.ceil((cz + r - ORIGIN) / CELL), 0, N - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = ORIGIN + i * CELL, z = ORIGIN + j * CELL;
      const d = hypot(x - cx, z - cz);
      if (d <= r) fn(j * N + i, d, x, z);
    }
  }

  // ---------------------------------------------------------------------------
  // Toboggans
  // ---------------------------------------------------------------------------
  const SLIDE_LAYOUTS = [
    { name: 'mont', yEnd: 0, layout: [{ S: 20, g: [0.05, 0.14] }, { cascade: 7 }, { S: 24, g: 0.2 }, { R: 26, a: 30, g: 0.12 }] },
    { name: 'foret', yEnd: 0, layout: [{ S: 14, g: 0.08 }, { cascade: 6 }, { R: 22, a: -36, g: 0.16 }, { S: 18, g: 0.14 }] },
    { name: 'lac', yEnd: 6.5, layout: [{ S: 12, g: 0.06 }, { cascade: 5 }, { S: 16, g: 0.18 }, { S: 32, g: 0.05 }] },
  ];

  function slideSeconds(S) {
    let t = 0;
    for (let i = 0; i < S.n - 1; i++) {
      const s = S.s0 + i * S.ds;
      if (s < -8 || s > S.sExit) continue;
      t += S.ds / Math.max(2.2, S.flowAt(Math.max(0, s)));
    }
    return t;
  }
  function placeSlides(grid, islById) {
    if (!TT.Slide || !TT.Slide.create) return [];
    const H = grid.H;
    const heightAt = (x, z) => sampleH(H, x, z);
    const out = [];
    const guesses = [
      { isl: 'karaoun', ang: -1.15, r: 0.50 },
      { isl: 'foret', ang: 2.75, r: 0.40 },
      { isl: 'lac', ang: -2.15, r: 0.68 },
    ];
    for (let si = 0; si < SLIDE_LAYOUTS.length; si++) {
      const def = SLIDE_LAYOUTS[si];
      const S = TT.Slide.create(def.layout, { yEnd: def.yEnd });
      const pE = new V3(), pX = new V3(), tX = new V3();
      S.pointAt(6, pE);
      S.pointAt(Math.max(0, S.sExit - 4), pX);
      S.tangentAt(Math.max(0, S.sExit - 4), tX);
      const isl = islById[guesses[si].isl];
      const g = guesses[si];
      const lakeGoal = def.name === 'lac' ? {
        x: isl.cx + Math.cos(0.35) * isl.R * 0.08,
        z: isl.cz + Math.sin(0.35) * isl.R * 0.08,
        r: 26,
      } : null;
      const entry = {
        x: isl.cx + Math.cos(g.ang) * isl.R * g.r,
        z: isl.cz + Math.sin(g.ang) * isl.R * g.r,
      };
      let best = null;
      for (let deg = 0; deg < 360; deg += 6) {
        const yaw = deg * PI / 180;
        const c = Math.cos(yaw), sn = Math.sin(yaw);
        const ox = entry.x - (c * pE.x - sn * pE.z);
        const oz = entry.z - (sn * pE.x + c * pE.z);
        const ex = ox + (c * pX.x - sn * pX.z);
        const ez = oz + (sn * pX.x + c * pX.z);
        const eh = heightAt(ex, ez);
        if (lakeGoal) {
          const dx = ex - lakeGoal.x, dz = ez - lakeGoal.z;
          if (dx * dx + dz * dz > lakeGoal.r * lakeGoal.r) continue;
        } else if (eh > -0.4) continue;
        let clip = 0;
        for (let s = 10; s < S.sExit - 8; s += 12) {
          S.pointAt(s, _v);
          const wx = ox + (c * _v.x - sn * _v.z);
          const wz = oz + (sn * _v.x + c * _v.z);
          if (heightAt(wx, wz) > _v.y - 1.2) clip++;
        }
        const score = 80 - clip * 3 - eh;
        if (!best || score > best.score) best = { yaw, c, sn, ox, oz, ex, ez, score, clip };
      }
      if (!best) {
        const yaw = g.ang + PI;
        const c = Math.cos(yaw), sn = Math.sin(yaw);
        best = {
          yaw, c, sn,
          ox: entry.x - (c * pE.x - sn * pE.z),
          oz: entry.z - (sn * pE.x + c * pE.z),
          ex: 0, ez: 0, score: -1, clip: 99,
        };
        best.ex = best.ox + (c * pX.x - sn * pX.z);
        best.ez = best.oz + (sn * pX.x + c * pX.z);
      }
      // entaille là où le relief traverse le canal
      for (let s = S.s0; s <= S.sExit; s += 4) {
        S.pointAt(s, _v);
        const wx = best.ox + (best.c * _v.x - best.sn * _v.z);
        const wz = best.oz + (best.sn * _v.x + best.c * _v.z);
        const y = _v.y;
        stampDisk(H, wx, wz, 16, (id, d) => {
          const cur = H[id];
          if (y < 1.05) {
            if (cur > -0.5) H[id] = Math.min(cur, -1.8);
          } else if (cur > y - 1.2) {
            H[id] = y - 3.2;
          }
        });
      }
      // bassin de départ (autour de s = -6)
      S.pointAt(-6, _v);
      const bx = best.ox + (best.c * _v.x - best.sn * _v.z);
      const bz = best.oz + (best.sn * _v.x + best.c * _v.z);
      const by = _v.y;
      stampDisk(H, bx, bz, 20, (id, d) => {
        if (d < 12) H[id] = by - 3.2;
        else H[id] = lerp(by - 1.2, Math.max(H[id], by + 0.4), smooth(12, 20, d));
      });
      // bosse pour que la colline monte au bassin
      stampDisk(H, bx, bz, 34, (id, d) => {
        if (d < 16) return;
        const rim = by + 0.6;
        const k = smooth(16, 34, d);
        if (H[id] < rim) H[id] = lerp(rim, H[id], k);
      });
      const sec = slideSeconds(S);
      out.push({
        name: def.name, S, ox: best.ox, oz: best.oz, yaw: best.yaw, c: best.c, sn: best.sn,
        entry: { x: bx, z: bz, y: by }, exit: { x: best.ex, z: best.ez },
        seconds: sec, basin: { x: bx, z: bz, y: by, r: 14 },
      });
    }
    return out;
  }

  function slideToWorld(sl, lx, lz, out) {
    out.x = sl.ox + (sl.c * lx - sl.sn * lz);
    out.z = sl.oz + (sl.sn * lx + sl.c * lz);
    return out;
  }
  function worldToSlide(sl, x, z, out) {
    const dx = x - sl.ox, dz = z - sl.oz;
    out.x = sl.c * dx + sl.sn * dz;
    out.z = -sl.sn * dx + sl.c * dz;
    return out;
  }

  // Rampe droite, de la mer (pont sous la flottaison) jusqu'au bord du bassin.
  // Pente ≤ ~9° : le jet ski monte au gaz, et phys.pull le hisse s'il arrive lentement.
  // Le bassin (disque central) n'est pas remblayé.
  function buildRamps(grid, slides) {
    const H = grid.H;
    const heightAt = (x, z) => sampleH(H, x, z);
    const ramps = [];
    const maxG = 0.16;
    for (let i = 0; i < slides.length; i++) {
      const sl = slides[i];
      const S = sl.S;
      S.tangentAt(0, _v);
      const fx = sl.c * _v.x - sl.sn * _v.z;
      const fz = sl.sn * _v.x + sl.c * _v.z;
      const cx = sl.entry.x, cz = sl.entry.z;
      let foot = null;
      for (const sgn of [-1, 1]) {
        const sx = -fz * sgn, sz = fx * sgn;
        for (let d = 20; d <= 260; d += 4) {
          const x = cx + sx * d, z = cz + sz * d;
          const h = heightAt(x, z);
          if (h < 0.15 && h > -8) { foot = { x, z, h, sx, sz }; break; }
        }
        if (foot) break;
      }
      if (!foot) foot = { x: cx + 60, z: cz, h: 0, sx: 1, sz: 0 };
      const inset = Math.max(6, (sl.basin && sl.basin.r || 14) - 3);
      const dx = cx - foot.x, dz = cz - foot.z;
      const dist = hypot(dx, dz) || 1;
      const ux0 = dx / dist, uz0 = dz / dist;
      const head = { x: cx - ux0 * inset, z: cz - uz0 * inset, y: sl.entry.y };
      const y0 = -0.2;
      const y1 = head.y;
      let fx0 = foot.x, fz0 = foot.z;
      let Ly = hypot(head.x - fx0, head.z - fz0) || 1;
      if ((y1 - y0) / Ly > maxG) {
        Ly = (y1 - y0) / maxG;
        fx0 = head.x - ux0 * Ly;
        fz0 = head.z - uz0 * Ly;
      }
      const ux = (head.x - fx0) / Ly, uz = (head.z - fz0) / Ly;
      const rx = -uz, rz = ux;
      const hw = 5.2;
      const steps = Math.ceil(Ly / 3);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = fx0 + ux * Ly * t, z = fz0 + uz * Ly * t;
        const y = lerp(y0, y1, t);
        stampDisk(H, x, z, hw + 3.5, (id, d, wx, wz) => {
          if (hypot(wx - cx, wz - cz) < 9) return;
          if (d <= hw) {
            H[id] = y - 0.15;
            grid.flag[id] = 2;
          } else {
            const k = smooth(hw, hw + 3.5, d);
            H[id] = lerp(y - 0.15, H[id], k);
          }
        });
      }
      stampDisk(H, cx, cz, 11, (id, d) => {
        if (d < 8.5) H[id] = sl.entry.y - 3.2;
      });
      const rise = y1 - y0;
      const phys = {
        ox: fx0, oy: y0, oz: fz0,
        rx, ry: 0, rz,
        ux: 0, uy: 1, uz: 0,
        ax: ux, ay: 0, az: uz,
        L: Ly, hw, toe: 0, lip: rise, c1: 1, c2: 0, vy: 0,
        pull: 10,
        cx: fx0 + ux * Ly * 0.5, cz: fz0 + uz * Ly * 0.5,
        br: hypot(Ly * 0.5, hw) + 14,
      };
      const ramp = { foot: { x: fx0, z: fz0, y: y0 }, head, ux, uz, rx, rz, L: Ly, hw, y0, y1, phys, slide: i };
      ramps.push(ramp);
      sl.ramp = { x: fx0, z: fz0, y: y0 };
    }
    return ramps;
  }
  function onRamp(ramps, x, z) {
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      const dx = x - r.foot.x, dz = z - r.foot.z;
      const u = dx * r.ux + dz * r.uz;
      if (u < -36 || u > r.L + 4) continue;
      const lat = dx * r.rx + dz * r.rz;
      if (lat > -r.hw - 2.5 && lat < r.hw + 2.5) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // Rendu
  // ---------------------------------------------------------------------------
  function toonVC(side) {
    return TT.toon(0xffffff, side ? { vertexColors: true, side } : { vertexColors: true });
  }
  function flagAt(flag, x, z) {
    const i = (x - ORIGIN) / CELL | 0, j = (z - ORIGIN) / CELL | 0;
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return flag[j * N + i];
  }

  function buildSlides(group, slides, heightAt, hi) {
    for (let i = 0; i < slides.length; i++) {
      const sl = slides[i];
      const pivot = new THREE.Group();
      pivot.name = 'slide-' + sl.name;
      pivot.position.set(sl.ox, 0, sl.oz);
      // slideToWorld est R(yaw) dans le plan (x,z) : x' = c x − s z, z' = s x + c z.
      // rotation.y de Three envoie (x,z) vers (c x + s z, −s x + c z), donc le pivot prend −yaw.
      pivot.rotation.y = -sl.yaw;
      group.add(pivot);
      try {
        sl.S.build(pivot, {
          quality: hi ? 'high' : 'low',
          groundAt: (x, z) => {
            const w = slideToWorld(sl, x, z, _v2);
            return heightAt(w.x, w.z);
          },
        });
      } catch (e) {
        console.warn('[Karaoun] slide', sl.name, e);
      }
    }
  }

  function addInst(list, x, y, z, rx, ry, rz, sx, sy, sz, hex) {
    list.push(x, y, z, rx || 0, ry || 0, rz || 0, sx == null ? 1 : sx, sy == null ? sx : sy, sz == null ? sx : sz, hex || 0xffffff);
  }
  let _instMat = null;
  function flushInst(group, geo, mat, list, geos) {
    const n = list.length / 10;
    if (!n) return null;
    // pas de vertexColors : sans attribut color, le toon sort noir. La teinte est instanceColor.
    if (!_instMat) _instMat = TT.toon(0xffffff);
    const im = new THREE.InstancedMesh(geo, _instMat, n);
    im.frustumCulled = false;
    const col = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    for (let i = 0; i < n; i++) {
      const o = i * 10;
      _e.set(list[o + 3], list[o + 4], list[o + 5]);
      _q.setFromEuler(_e);
      _v.set(list[o], list[o + 1], list[o + 2]);
      _sc.set(list[o + 6], list[o + 7], list[o + 8]);
      _m4.compose(_v, _q, _sc);
      im.setMatrixAt(i, _m4);
      _c.setHex(list[o + 9]);
      col.setXYZ(i, _c.r, _c.g, _c.b);
    }
    im.instanceColor = col;
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
    if (geos && geos.indexOf(geo) < 0) geos.push(geo);
    return im;
  }

  function scatter(rand, isl, n, pred, minD, occ) {
    const out = [];
    let guard = 0;
    const min2 = minD * minD;
    while (out.length < n && guard < n * 50) {
      guard++;
      const a = rand() * TAU;
      const r = Math.sqrt(rand()) * isl.R * 0.9;
      const x = isl.cx + Math.cos(a) * r;
      const z = isl.cz + Math.sin(a) * r;
      if (!pred(x, z, isl)) continue;
      const key = (x / 5 | 0) + ',' + (z / 5 | 0);
      if (occ.has(key)) continue;
      let ok = true;
      for (let i = 0; i < out.length; i++) {
        const dx = out[i].x - x, dz = out[i].z - z;
        if (dx * dx + dz * dz < min2) { ok = false; break; }
      }
      if (!ok) continue;
      occ.add(key);
      out.push({ x, z, h: 0, isl: isl.id });
    }
    return out;
  }

  function buildLoop(heightAt) {
    const raw = [
      [-80, 280], [250, 480], [780, 300], [980, -80], [620, -520],
      [40, -620], [-420, -760], [-860, -240], [-1040, 40], [-620, 420], [-80, 280],
    ];
    const wps = [];
    for (let i = 0; i < raw.length; i++) wps.push(pushSea(raw[i][0], raw[i][1], heightAt));
    const pts = resamplePath(wps, 8);
    for (let i = 0; i < pts.length; i++) {
      const p = pushSea(pts[i].x, pts[i].z, heightAt);
      pts[i].x = p.x; pts[i].z = p.z;
    }
    pts[pts.length - 1].x = pts[0].x; pts[pts.length - 1].z = pts[0].z;
    let s = 0;
    pts[0].s = 0;
    for (let i = 1; i < pts.length; i++) {
      s += hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
      pts[i].s = s;
    }
    return pts;
  }
  function pushSea(x, z, heightAt) {
    for (let k = 0; k < 10; k++) {
      if (heightAt(x, z) < -1.2) break;
      let nx = 0, nz = 0, nd = 1e9;
      for (let a = 0; a < ISLANDS.length; a++) {
        const dx = x - ISLANDS[a].cx, dz = z - ISLANDS[a].cz, d = hypot(dx, dz) || 1;
        if (d < nd) { nd = d; nx = dx / d; nz = dz / d; }
      }
      x += nx * 14; z += nz * 14;
    }
    return { x, z };
  }

  function buildPlaceholders(group, spawns, geos) {
    if (TT.KaraounArt) return;
    const mat = toonVC();
    const kinds = { rajotour: 0xff8a3a, larwai: 0x46c864, rojar: 0xc9956a, bouboule: 0xfff6ef };
    const list = [];
    const cre = spawns.creatures;
    for (let i = 0; i < cre.length; i++) {
      const c = cre[i];
      const y = c._h || 1;
      addInst(list, c.x, y + 0.7, c.z, 0, 0, 0, 0.7, 0.9, 0.7, kinds[c.kind] || 0xffffff);
    }
    const sphere = new THREE.SphereGeometry(0.6, 8, 6);
    flushInst(group, sphere, mat, list, geos);
    const foodC = { sucettier: 0xff5a8a, arbre_viande: 0xf0433a, arbre_burger: 0xc9956a };
    const trunks = [], tops = [];
    for (let i = 0; i < spawns.foodTrees.length; i++) {
      const t = spawns.foodTrees[i];
      const y = t._h || 1;
      addInst(trunks, t.x, y, t.z, 0, 0, 0, 1, 3.2, 1, 0x8a5a32);
      addInst(tops, t.x, y + 3.5, t.z, 0, 0, 0, 1.4, 1.4, 1.4, foodC[t.kind] || 0xffffff);
    }
    const tg = new THREE.CylinderGeometry(0.2, 0.28, 1, 5);
    tg.translate(0, 0.5, 0);
    flushInst(group, tg, mat, trunks, geos);
    flushInst(group, new THREE.SphereGeometry(0.8, 8, 6), mat, tops, geos);
    const poles = [], cloth = [];
    for (let i = 0; i < spawns.parasols.length; i++) {
      const p = spawns.parasols[i];
      const y = p._h || 1;
      addInst(poles, p.x, y, p.z, 0, 0, 0, 1, 2.2, 1, 0xfff6ef);
      addInst(cloth, p.x, y + 2.2, p.z, 0, i, 0, 1.3, 0.5, 1.3, i & 1 ? 0xff5a8a : 0xffd23f);
    }
    flushInst(group, tg, mat, poles, geos);
    flushInst(group, new THREE.ConeGeometry(1, 0.6, 8), mat, cloth, geos);
  }

  // ---------------------------------------------------------------------------
  // Implantation v1 (sans maillage) : reproduit EXACTEMENT les tirages aléatoires et les solides de la
  // première version (végétation + ville en grille). Les spawns sont choisis contre ces solides : les garder
  // identiques garantit des points d'apparition inchangés pour le gameplay, quel que soit le nouveau décor.
  // ---------------------------------------------------------------------------
  function legacySolids(grid, hi, rand) {
    const heightAt = (x, z) => sampleH(grid.H, x, z);
    const occ = new Set();
    const solids = [];
    const slope = (x, z) => {
      const e = 3;
      const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      return hypot(gx, gz);
    };
    const dry = (x, z, lo, hiH, maxS) => {
      const h = heightAt(x, z);
      if (h < lo || h > hiH) return false;
      if (slope(x, z) > maxS) return false;
      if (flagAt(grid.flag, x, z) === 2) return false;
      if (flagAt(grid.flag, x, z) === 1 && h > 3) return false;
      if (queryRiver(grid.Rh, x, z, 2) && _rq.d < _rq.hw + 1.5 && _rq.y > 0.3) return false;
      const L = lakeAt(grid.lakes, x, z);
      if (L && h < L.y + 0.4) return false;
      return true;
    };
    const quota = hi ? 1 : 0.42;
    const byId = {};
    for (let i = 0; i < ISLANDS.length; i++) byId[ISLANDS[i].id] = ISLANDS[i];
    const trees = [], palms = [], flowers = [], rocks = [];
    const plan = [['foret', 260, 4, 14], ['karaoun', 90, 6, 36], ['lac', 40, 8, 14], ['accueil', 18, 10, 8], ['ville', 10, 12, 6], ['criques', 16, 10, 7], ['fleurs', 8, 10, 6]];
    for (let p = 0; p < plan.length; p++) {
      const pts = scatter(rand, byId[plan[p][0]], Math.round(plan[p][1] * quota), (x, z) => dry(x, z, 2.2, plan[p][3] === 36 ? 48 : 30, 0.85), plan[p][2], occ);
      for (let i = 0; i < pts.length; i++) { pts[i].h = heightAt(pts[i].x, pts[i].z); pts[i].sc = 0.75 + rand() * 0.7; rand(); trees.push(pts[i]); }
    }
    const palmPlan = [['accueil', 22], ['criques', 16], ['fleurs', 8], ['lac', 10], ['ville', 8], ['karaoun', 8]];
    for (let p = 0; p < palmPlan.length; p++) {
      const pts = scatter(rand, byId[palmPlan[p][0]], Math.round(palmPlan[p][1] * (hi ? 1 : 0.5)), (x, z) => dry(x, z, 0.55, 2.4, 0.35), 9, occ);
      for (let i = 0; i < pts.length; i++) { pts[i].h = heightAt(pts[i].x, pts[i].z); pts[i].sc = 0.85 + rand() * 0.45; rand(); palms.push(pts[i]); }
    }
    const bushN = [['foret', 80], ['karaoun', 30], ['fleurs', 24], ['accueil', 16], ['lac', 16], ['criques', 12]];
    for (let p = 0; p < bushN.length; p++) {
      const pts = scatter(rand, byId[bushN[p][0]], Math.round(bushN[p][1] * quota), (x, z) => dry(x, z, 0.8, 24, 0.9), 5, occ);
      for (let i = 0; i < pts.length; i++) rand();
    }
    const floN = [['fleurs', 90], ['accueil', 30], ['criques', 24], ['foret', 30], ['ville', 12]];
    for (let p = 0; p < floN.length; p++) {
      const pts = scatter(rand, byId[floN[p][0]], Math.round(floN[p][1] * quota), (x, z) => dry(x, z, 0.6, 16, 0.7), 3.2, occ);
      for (let i = 0; i < pts.length; i++) { rand(); rand(); flowers.push(pts[i]); }
    }
    const rockN = [['karaoun', 28], ['phare', 14], ['foret', 12], ['criques', 8]];
    for (let p = 0; p < rockN.length; p++) {
      const isl = byId[rockN[p][0]];
      const hiH = isl.kind === 'mountain' ? 120 : 20;
      const pts = scatter(rand, isl, Math.round(rockN[p][1] * (hi ? 1 : 0.6)), (x, z) => dry(x, z, 0.4, hiH, 1.3), 8, occ);
      for (let i = 0; i < pts.length; i++) { pts[i].h = heightAt(pts[i].x, pts[i].z); pts[i].sc = 0.7 + rand() * 1.6; rand(); rocks.push(pts[i]); }
    }
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      solids.push({ x: t.x, z: t.z, r: 0.42, top: t.h + (4.2 + (t.sc - 0.75) * 3.2) * 0.92 });
    }
    for (let i = 0; i < palms.length; i++) solids.push({ x: palms[i].x, z: palms[i].z, r: 0.36, top: palms[i].h + 5.2 * palms[i].sc * 0.9 });
    for (let i = 0; i < flowers.length; i++) rand();
    for (let i = 0; i < rocks.length; i++) {
      const t = rocks[i];
      const ry = 0.6 + rand() * 0.5;
      rand(); rand(); rand();
      solids.push({ x: t.x, z: t.z, r: t.sc * 0.85, top: t.h + t.sc * ry });
    }
    const ville = ISLANDS[2];
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
      if (i === 0 && j === 0) continue;
      const x = ville.cx + i * 16, z = ville.cz + j * 16;
      const h = heightAt(x, z);
      if (h < 2.4 || h > 5.5) continue;
      const wall = 4.2 + rand() * 2.4;
      rand();
      solids.push({ x, z, r: 4.3, top: h + wall - 0.15 });
    }
    const acc = ISLANDS[0];
    for (let k = 0; k < 6; k++) {
      const a = -0.6 + k * 0.22;
      const x = acc.cx + Math.cos(a) * acc.R * 0.42, z = acc.cz + Math.sin(a) * acc.R * 0.42;
      const h = heightAt(x, z);
      if (h < 1.8 || h > 6) continue;
      const wall = 3.6 + rand() * 1.4;
      solids.push({ x, z, r: 4.3, top: h + wall - 0.15 });
    }
    const fy = heightAt(ville.cx, ville.cz);
    solids.push({ x: ville.cx, z: ville.cz, r: 4.4, top: fy + 1.2 });
    const spots = [{ x: ville.cx + ville.R * 0.78, z: ville.cz + 20, s: 1 }, { x: ISLANDS[5].cx, z: ISLANDS[5].cz, s: 1.25 }];
    for (let i = 0; i < spots.length; i++) {
      const y = heightAt(spots[i].x, spots[i].z);
      solids.push({ x: spots[i].x, z: spots[i].z, r: 2.6 * spots[i].s, top: y + 13 * spots[i].s });
    }
    return solids;
  }


  // ===========================================================================
  // RENDU — passe design : toon éclairé, contours encrés, végétation instanciée, village, galion.
  // ===========================================================================
  // L'éclairage du jeu (soleil 1,15 + hémisphère 0,65 + ambiante 0,12) multiplie l'albédo par ~1,7 : toutes
  // les couleurs ci-dessous sont « perçues » et les matériaux les ramènent par GAIN (même règle que riverside.js).
  const GAIN = 0x999999;
  const INK = (TT.PALETTE && TT.PALETTE.ink) || 0x1d1a2e;
  const AXY = new V3(0, 1, 0);

  // --- bruit (valeur, déterministe) ---
  function hash3(x, y, z) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const fade = (t) => t * t * (3 - 2 * t);
  function vnoise3(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = fade(x - xi), yf = fade(y - yi), zf = fade(z - zi);
    const a = lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), xf);
    const b = lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), xf);
    const c = lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), xf);
    const d = lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), xf);
    return lerp(lerp(a, b, yf), lerp(c, d, yf), zf) * 2 - 1;
  }
  const vn2 = (x, z, s) => vnoise3(x, s, z);
  function fbm(x, z, s, oct) {
    let a = 0, amp = 1, f = 1, n = 0;
    for (let i = 0; i < oct; i++) { a += vnoise3(x * f, s + i * 17.3, z * f) * amp; n += amp; amp *= 0.5; f *= 2.03; }
    return a / n;
  }

  // --- géométrie fusionnée (position, normale, couleur) + coque de contour encrée ---
  const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _be = new THREE.Euler(), _bp = new V3(), _bs = new V3();
  const _kc = new THREE.Color();
  function place(g, x, y, z, rx, ry, rz, sx, sy, sz) {
    _be.set(rx || 0, ry || 0, rz || 0);
    _bq.setFromEuler(_be);
    _bp.set(x || 0, y || 0, z || 0);
    if (sx == null) sx = 1;
    _bs.set(sx, sy == null ? sx : sy, sz == null ? sx : sz);
    _bm.compose(_bp, _bq, _bs);
    g.applyMatrix4(_bm);
    return g;
  }
  // couleur par sommet : hex | fn(x, y, z, nx, ny, nz, out) — appliquée dans le repère courant de la géométrie
  // faces(fn) : une couleur par triangle (barres, rayures, tuiles nettes) au lieu d'un dégradé par sommet
  const faces = (fn) => { fn.faces = true; return fn; };
  function paintGeo(g, col) {
    if (g.index) g = g.toNonIndexed();
    if (!g.attributes.normal) g.computeVertexNormals();
    const P = g.attributes.position.array, Nn = g.attributes.normal.array, n = P.length / 3;
    const a = new Float32Array(n * 3);
    if (typeof col === 'function' && col.faces) {
      for (let t = 0; t < n; t += 3) {
        const k = t * 3;
        col((P[k] + P[k + 3] + P[k + 6]) / 3, (P[k + 1] + P[k + 4] + P[k + 7]) / 3, (P[k + 2] + P[k + 5] + P[k + 8]) / 3,
          (Nn[k] + Nn[k + 3] + Nn[k + 6]) / 3, (Nn[k + 1] + Nn[k + 4] + Nn[k + 7]) / 3, (Nn[k + 2] + Nn[k + 5] + Nn[k + 8]) / 3, _kc);
        for (let v = 0; v < 9; v += 3) { a[k + v] = _kc.r; a[k + v + 1] = _kc.g; a[k + v + 2] = _kc.b; }
      }
    } else if (typeof col === 'function') {
      for (let i = 0; i < n; i++) {
        const k = i * 3;
        col(P[k], P[k + 1], P[k + 2], Nn[k], Nn[k + 1], Nn[k + 2], _kc);
        a[k] = _kc.r; a[k + 1] = _kc.g; a[k + 2] = _kc.b;
      }
    } else {
      _kc.setHex(col);
      for (let i = 0; i < n; i++) { a[i * 3] = _kc.r; a[i * 3 + 1] = _kc.g; a[i * 3 + 2] = _kc.b; }
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  }
  function GB() { return { p: [], n: [], c: [], hp: [], hn: [] }; }
  const pkey = (a, i) => ((a[i] * 300) | 0) + ',' + ((a[i + 1] * 300) | 0) + ',' + ((a[i + 2] * 300) | 0);
  // ajoute une pièce. col : hex | fn | null (= attribut color déjà posé). ink > 0 : coque de contour.
  // smooth : normales moyennées par position (blobs, rochers).
  function gbAdd(gb, geo, col, ink, smooth) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (smooth) g.deleteAttribute('normal');
    if (!g.attributes.normal) g.computeVertexNormals();
    if (col != null) g = paintGeo(g, col);
    const P = g.attributes.position.array, n = P.length / 3;
    let Nn = g.attributes.normal.array;
    const C = g.attributes.color ? g.attributes.color.array : null;
    let avg = null;
    if (smooth || ink > 0) {
      const acc = new Map(), keys = new Array(n);
      for (let v = 0; v < n; v++) {
        const k = pkey(P, v * 3);
        keys[v] = k;
        let s = acc.get(k);
        if (!s) { s = [0, 0, 0]; acc.set(k, s); }
        s[0] += Nn[v * 3]; s[1] += Nn[v * 3 + 1]; s[2] += Nn[v * 3 + 2];
      }
      avg = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) {
        const s = acc.get(keys[v]);
        const l = Math.hypot(s[0], s[1], s[2]) || 1;
        avg[v * 3] = s[0] / l; avg[v * 3 + 1] = s[1] / l; avg[v * 3 + 2] = s[2] / l;
      }
      if (smooth) Nn = avg;
    }
    for (let v = 0; v < n * 3; v++) { gb.p.push(P[v]); gb.n.push(Nn[v]); gb.c.push(C ? C[v] : 1); }
    if (ink > 0) {
      for (let v = 0; v < n; v++) {
        const k = v * 3;
        gb.hp.push(P[k] + avg[k] * ink, P[k + 1] + avg[k + 1] * ink, P[k + 2] + avg[k + 2] * ink);
        gb.hn.push(avg[k], avg[k + 1], avg[k + 2]);
      }
    }
  }
  function gbGeo(gb) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(gb.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(gb.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(gb.c, 3));
    g.computeBoundingSphere();
    return g;
  }
  function gbHull(gb) {
    if (!gb.hp.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(gb.hp, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(gb.hn, 3));
    g.computeBoundingSphere();
    return g;
  }
  // triangle simple (normale = (b − a) × (c − a))
  function triGeo(ax, ay, az, bx, by, bz, cx, cy, cz) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([ax, ay, az, bx, by, bz, cx, cy, cz], 3));
    g.computeVertexNormals();
    return g;
  }
  // blob bosselé (feuillage, rochers) : icosaèdre déplacé radialement, couleur haut clair / bas sombre
  function blob(gb, c, r, cTop, cBot, rough, ink, det, seed, colFn) {
    const g = new THREE.IcosahedronGeometry(1, det);
    const P = g.attributes.position.array;
    for (let i = 0; i < P.length; i += 3) {
      let x = P[i], y = P[i + 1], z = P[i + 2];
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      const k = 1 + rough * vnoise3(x * 1.7 + seed * 3.1, y * 1.7, z * 1.7);
      P[i] = c[0] + x * r[0] * k; P[i + 1] = c[1] + y * r[1] * k; P[i + 2] = c[2] + z * r[2] * k;
    }
    const T = new THREE.Color(cTop), B = new THREE.Color(cBot);
    gbAdd(gb, g, colFn || ((x, y, z, nx, ny, nz, o) => o.copy(B).lerp(T, smooth(-0.75, 0.8, (y - c[1]) / r[1]))), ink, true);
  }

  // --- matériaux ---
  function makeMats(R, U) {
    const grad = TT.toonGradient();
    const toon = (o) => R.mat(new THREE.MeshToonMaterial(Object.assign({ color: GAIN, vertexColors: true, gradientMap: grad }, o || {})));
    const M = {
      lit: toon(),
      litDS: toon({ side: THREE.DoubleSide }),
      road: toon({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      ink: R.mat(new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide })),
      shadow: R.mat(new THREE.MeshBasicMaterial({ color: 0x24304a, transparent: true, opacity: 0.17, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })),
    };
    M.shadow.userData.noUnderwater = true;
    M.sway = (amp, y0, ds, ink) => {
      const m = ink ? new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide })
        : new THREE.MeshToonMaterial({ color: GAIN, vertexColors: true, gradientMap: grad, side: ds ? THREE.DoubleSide : THREE.FrontSide });
      const uA = { value: amp }, uY = { value: y0 };
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uSwT = U.uTime; sh.uniforms.uSwA = uA; sh.uniforms.uSwY = uY;
        sh.vertexShader = 'uniform float uSwT;\nuniform float uSwA;\nuniform float uSwY;\n' + sh.vertexShader.replace('#include <begin_vertex>', SWAY_GLSL);
      };
      m.customProgramCacheKey = () => 'ttKaraounSway1';
      return R.mat(m);
    };
    return M;
  }
  // balancement au vent (identique pour la coque de contour) ; phase par instance
  const SWAY_GLSL = `#include <begin_vertex>
    {
      float hh = max(position.y - uSwY, 0.0);
      #ifdef USE_INSTANCING
      float ph = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
      #else
      float ph = 0.0;
      #endif
      float k = uSwA * hh * hh;
      transformed.x += (sin(uSwT * 1.35 + ph) + 0.35 * sin(uSwT * 3.1 + ph * 2.3)) * k;
      transformed.z += cos(uSwT * 1.05 + ph * 1.7) * k * 0.7;
    }`;

  // ---------------------------------------------------------------------------
  // Flore : géométries unitaires (origine au sol), deux niveaux de détail
  // ---------------------------------------------------------------------------
  function trunkGeo(gb, r0, r1, h, seg, c0, c1, ink, bend, rows) {
    const g = new THREE.CylinderGeometry(r1, r0, h, seg, rows || 2, true);
    g.translate(0, h / 2 - 0.3, 0);
    if (bend) {
      const P = g.attributes.position.array;
      for (let i = 0; i < P.length; i += 3) { const t = (P[i + 1] + 0.3) / h; P[i] += bend * t * t; }
    }
    const A = new THREE.Color(c0), B = new THREE.Color(c1);
    gbAdd(gb, g, (x, y, z, nx, ny, nz, o) => o.copy(A).lerp(B, (Math.sin(y * 5.5 + Math.atan2(z, x) * 2) > 0.45 ? 0.75 : 0.1) + 0.15 * smooth(0, h, y)), ink, false);
  }
  function frondGeo(gb, top, az, L, W, lift, cA, cB, cC, ink, segs) {
    const ca = Math.cos(az), sa = Math.sin(az), sx = -sa, sz = ca;
    const pos = [], col = [], idx = [];
    const A = new THREE.Color(cA), B = new THREE.Color(cB), Cc = new THREE.Color(cC);
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const px = top[0] + ca * L * t, pz = top[2] + sa * L * t;
      const py = top[1] + L * (lift * t - (lift + 0.6) * t * t);
      const w = W * Math.pow(Math.max(0, Math.sin(PI * Math.pow(t, 0.8))), 0.8);
      const th = 0.04 + w * 0.16, dr = w * 0.38;
      pos.push(px - sx * w, py - dr, pz - sz * w, px, py + th, pz, px + sx * w, py - dr, pz + sz * w, px, py - th * 0.6, pz);
      for (const c of [A, B, A, Cc]) col.push(c.r, c.g, c.b);
    }
    for (let k = 0; k < segs; k++) for (let q = 0; q < 4; q++) {
      const a = k * 4 + q, b = k * 4 + ((q + 1) % 4), c = (k + 1) * 4 + q, d = (k + 1) * 4 + ((q + 1) % 4);
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    gbAdd(gb, g, null, ink, true);
  }
  // touffe de lames (herbe, roseaux) : normales vers le haut (éclairage doux des brins fins)
  function bladesGeo(gb, n, hMin, hMax, wid, cBase, cTip, spread, seed, extra) {
    const pos = [], col = [], nor = [];
    const A = new THREE.Color(cBase), B = new THREE.Color(cTip);
    for (let k = 0; k < n; k++) {
      const a = k * 2.399 + seed, r = spread * (0.2 + ((k * 7) % 5) / 5);
      const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
      const h = hMin + (hMax - hMin) * (((k * 13 + seed * 5) % 7) / 6);
      const la = a + 0.6, lean = h * 0.35;
      const px = -Math.sin(a) * wid, pz = Math.cos(a) * wid;
      pos.push(bx - px, 0, bz - pz, bx + px, 0, bz + pz, bx + Math.cos(la) * lean, h, bz + Math.sin(la) * lean);
      col.push(A.r, A.g, A.b, A.r, A.g, A.b, B.r, B.g, B.b);
      nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
    if (extra) extra(pos, col, nor);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    gbAdd(gb, g, null, 0, false);
  }
  // petite fleur : tige + corolle (disque à 6 pétales) + cœur
  function flowerGeo(gb, x, z, h, hex, det) {
    const st = new THREE.CylinderGeometry(0.018, 0.022, h, 3, 1, true);
    st.translate(x, h / 2, z);
    gbAdd(gb, st, 0x4a9a32, 0, false);
    const cor = new THREE.CircleGeometry(0.15, det ? 6 : 5);
    cor.rotateX(-PI / 2);
    const P = cor.attributes.position.array;
    for (let i = 3; i < P.length; i += 3) { const a = Math.atan2(P[i + 2], P[i]); const k = 0.75 + 0.25 * Math.cos(a * 6); P[i] *= k; P[i + 2] *= k; P[i + 1] = 0.03 * k; }
    cor.translate(x, h, z);
    cor.deleteAttribute('normal');
    const nn = new Float32Array(P.length);
    for (let i = 1; i < nn.length; i += 3) nn[i] = 1;
    cor.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
    gbAdd(gb, cor, hex, 0, false);
    const ce = new THREE.IcosahedronGeometry(0.045, 0);
    ce.translate(x, h + 0.04, z);
    gbAdd(gb, ce, 0xffc23a, 0, false);
  }

  const FLORA_KEYS = ['oak', 'lolli', 'blossom', 'pine', 'palm', 'bush', 'rock', 'grass', 'flowers', 'reeds'];
  const BIG_KEYS = { oak: 1, lolli: 1, blossom: 1, pine: 1, palm: 1, bush: 1, rock: 1 };
  function floraKit(R, M, hi) {
    const kit = {};
    function make(key, build, info) {
      const one = (H) => { const gb = GB(); build(gb, H); return { geo: R.geo(gbGeo(gb)), hull: gbHull(gb) }; };
      const a = one(hi);
      if (a.hull) R.geo(a.hull);
      const b = hi ? one(false) : a;
      if (hi && b.hull) R.geo(b.hull);
      const e = Object.assign({ key, geo: a.geo, hull: a.hull, geoLo: b.geo, hullLo: b.hull }, info);
      e.mat = M.sway(info.sway[0], info.sway[1], !!info.ds, false);
      e.hmat = a.hull ? M.sway(info.sway[0], info.sway[1], false, true) : null;
      kit[key] = e;
    }
    make('oak', (gb, H) => {
      trunkGeo(gb, 0.44, 0.24, 4.3, H ? 7 : 4, 0x8a5a36, 0x5e3a22, H ? 0.05 : 0, 0.25, H ? 2 : 1);
      if (H) {
        const br = new THREE.CylinderGeometry(0.08, 0.15, 1.8, 4, 1, true);
        place(br, 0.65, 3.2, 0.1, 0, 0, -0.85);
        gbAdd(gb, br, 0x7a4e30, 0.035, false);
      }
      const B = H ? [[0.1, 5.0, 0, 2.6, 2.15, 2.5, 1], [1.65, 4.3, 0.55, 1.8, 1.5, 1.7, 2], [-1.45, 4.55, -0.6, 1.9, 1.55, 1.8, 3]]
        : [[0.1, 5.0, 0, 2.7, 2.25, 2.6, 1], [-1.0, 4.5, -0.3, 2.0, 1.6, 1.9, 3]];
      for (const b of B) blob(gb, [b[0], b[1], b[2]], [b[3], b[4], b[5]], 0xa2d85a, 0x3a8a3c, 0.17, 0.1, H ? 1 : 0, b[6]);
    }, { sway: [0.0009, 3.6], trunkR: 0.44, top: 7.5, cx: 0.1, crownR: 2.7, shadowR: 3.2 });
    make('lolli', (gb, H) => {
      trunkGeo(gb, 0.27, 0.15, 3.9, H ? 6 : 4, 0x9a6a40, 0x6e4628, H ? 0.045 : 0, -0.2, H ? 2 : 1);
      blob(gb, [-0.15, 4.75, 0], [2.15, 1.95, 2.1], 0xb8e45e, 0x4c9c3a, 0.1, 0.1, H ? 1 : 0, 6);
      if (H) blob(gb, [1.2, 3.95, 0.7], [1.0, 0.9, 0.95], 0xb0de5a, 0x4c9a38, 0.12, 0.07, 1, 7);
    }, { sway: [0.0013, 3.0], trunkR: 0.27, top: 6.7, cx: -0.15, crownR: 2.15, shadowR: 2.5 });
    make('blossom', (gb, H) => {
      trunkGeo(gb, 0.27, 0.15, 3.7, H ? 6 : 4, 0x8a5a3e, 0x5e3a2a, H ? 0.045 : 0, 0.3, H ? 2 : 1);
      blob(gb, [0.2, 4.55, 0], [2.1, 1.8, 2.05], 0xffd0e8, 0xe25e9e, 0.14, 0.1, H ? 1 : 0, 8);
      if (H) blob(gb, [-1.0, 4.0, -0.7], [1.15, 1.0, 1.05], 0xffc4e2, 0xe0609e, 0.14, 0.07, 1, 9);
      if (H) for (let k = 0; k < 6; k++) { const a = k * 2.2, s = new THREE.OctahedronGeometry(0.17, 0); s.translate(Math.cos(a) * 1.9, 4.2 + (k % 3) * 0.6, Math.sin(a) * 1.8); gbAdd(gb, s, 0xffffff, 0, false); }
    }, { sway: [0.0013, 3.0], trunkR: 0.27, top: 6.4, cx: 0.2, crownR: 2.1, shadowR: 2.4 });
    make('pine', (gb, H) => {
      trunkGeo(gb, 0.32, 0.12, 2.8, H ? 6 : 4, 0x6a4a32, 0x4a3222, H ? 0.04 : 0, 0, 1);
      const T = new THREE.Color(0x58ad5e), Bc = new THREE.Color(0x225a3a);
      const n = H ? 4 : 3;
      for (let k = 0; k < n; k++) {
        const y0 = 1.45 + k * (H ? 1.55 : 2.05), r = 2.45 - k * (H ? 0.52 : 0.7), h = 2.9 - k * 0.3;
        const g = new THREE.ConeGeometry(r, h, H ? 9 : 6, 1, true);
        g.rotateY(k * 0.6);
        g.translate(0, y0 + h / 2, 0);
        gbAdd(gb, g, (x, y, z, nx, ny, nz, o) => o.copy(Bc).lerp(T, smooth(y0, y0 + h, y) * 0.7 + 0.25 * smooth(-0.2, 0.9, nx * 0.6 + nz * 0.4)), 0.075, false);
        const cap = new THREE.CircleGeometry(r, H ? 9 : 6);
        cap.rotateX(PI / 2); cap.rotateY(k * 0.6); cap.translate(0, y0, 0);
        gbAdd(gb, cap, 0x1f4f32, 0, false);
      }
    }, { sway: [0.0006, 2.0], trunkR: 0.32, top: 8.3, cx: 0, crownR: 1.1, platY: 6.0, shadowR: 2.5 });
    make('palm', (gb, H) => {
      const pts = [new V3(0, -0.3, 0), new V3(0.25, 2.2, 0), new V3(0.8, 4.4, 0), new V3(1.45, 6.05, 0)];
      const curve = new THREE.CatmullRomCurve3(pts);
      const T = H ? 6 : 3, RS = H ? 5 : 4;
      const tube = new THREE.TubeGeometry(curve, T, 0.27, RS, false);
      const pa = tube.attributes.position, tp = new V3();
      for (let i = 0; i <= T; i++) {
        curve.getPointAt(i / T, tp);
        const f = 1 - 0.42 * (i / T);
        for (let j = 0; j <= RS; j++) {
          const k = i * (RS + 1) + j;
          pa.setXYZ(k, tp.x + (pa.getX(k) - tp.x) * f, tp.y + (pa.getY(k) - tp.y) * f, tp.z + (pa.getZ(k) - tp.z) * f);
        }
      }
      tube.computeVertexNormals();
      const cA = new THREE.Color(0xc89462), cB = new THREE.Color(0x8a6040);
      gbAdd(gb, tube, faces((x, y, z, nx, ny, nz, o) => o.copy(Math.floor(y * 2.2) % 2 ? cA : cB)), 0.04, false);
      const top = [1.45, 6.05, 0];
      const nF = H ? 7 : 5;
      for (let f = 0; f < nF; f++) {
        const az = (f / nF) * TAU + (f % 2) * 0.25;
        const L = 3.0 + (f % 3) * 0.3;
        frondGeo(gb, top, az, L, L * 0.2, 0.32 + (f % 2) * 0.25, 0x58b848, 0x9be060, 0x2e7e3a, H ? 0.035 : 0, H ? 3 : 2);
      }
      if (H) for (let c = 0; c < 3; c++) { const a = c * 2.1, s = new THREE.OctahedronGeometry(0.24, 0); s.translate(top[0] + Math.cos(a) * 0.3, top[1] - 0.3, Math.sin(a) * 0.3); gbAdd(gb, s, 0x7a4a2a, 0.025, false); }
    }, { sway: [0.0035, 3.0], ds: true, trunkR: 0.3, top: 6.3, cx: 1.45, crownR: 1.9, shadowR: 2.2 });
    make('bush', (gb, H) => {
      const B = [[0, 0.55, 0, 1.15, 0.85, 1.05, 4], [0.82, 0.42, 0.38, 0.78, 0.62, 0.72, 5], [-0.66, 0.4, -0.42, 0.72, 0.58, 0.66, 6]];
      for (let k = 0; k < (H ? 3 : 2); k++) { const b = B[k]; blob(gb, [b[0], b[1], b[2]], [b[3], b[4], b[5]], 0x8ccc50, 0x2f6e2c, 0.2, H ? 0.05 : 0, H && k === 0 ? 1 : 0, b[6]); }
      if (H) for (let k = 0; k < 4; k++) { const a = k * 1.7, s = new THREE.OctahedronGeometry(0.11, 0); s.translate(Math.cos(a) * 0.85, 0.75 + (k % 2) * 0.25, Math.sin(a) * 0.8); gbAdd(gb, s, k % 3 ? 0xf0405a : 0xffe04a, 0, false); }
    }, { sway: [0.004, 0.4], shadowR: 1.5 });
    make('rock', (gb, H) => {
      const g1 = new THREE.Color(0x8e877e), g2 = new THREE.Color(0xc9c0b0), moss = new THREE.Color(0x86b04e);
      blob(gb, [0, 0.38, 0], [1.25, 0.8, 1.05], 0, 0, 0.3, 0.06, H ? 1 : 0, 11, (x, y, z, nx, ny, nz, o) => {
        o.copy(g1).lerp(g2, smooth(-0.5, 0.6, nx * 0.5 + ny * 0.6 + 0.3 * vnoise3(x * 2, y * 2, z * 2)));
        if (ny > 0.72) o.lerp(moss, 0.55);
      });
    }, { sway: [0, 100], solidR: 1.05, top: 1.15, shadowR: 1.5 });
    make('grass', (gb, H) => {
      bladesGeo(gb, H ? 11 : 7, 0.45, 0.95, 0.07, 0x3f8a2a, 0xb8e266, 0.32, 1);
    }, { sway: [0.07, 0], ds: true });
    make('flowers', (gb, H) => {
      const cols = [0xff5f9e, 0xffd23f, 0xffffff, 0xb07aff, 0xff7a3a, 0xff4a5a];
      bladesGeo(gb, H ? 6 : 4, 0.25, 0.45, 0.06, 0x3f8a2a, 0x9ad65a, 0.35, 3);
      for (let k = 0; k < (H ? 6 : 4); k++) { const a = k * 2.1, r = 0.12 + (k % 3) * 0.17; flowerGeo(gb, Math.cos(a) * r, Math.sin(a) * r, 0.3 + (k % 3) * 0.12, cols[k % cols.length], H); }
    }, { sway: [0.09, 0], ds: true });
    make('reeds', (gb, H) => {
      bladesGeo(gb, H ? 10 : 6, 1.0, 1.75, 0.045, 0x3a7a2e, 0xa8d060, 0.35, 5);
      for (let k = 0; k < 3; k++) {
        const a = k * 2.3 + 0.4, x = Math.cos(a) * 0.22, z = Math.sin(a) * 0.22, h = 1.35 + k * 0.18;
        const st = new THREE.CylinderGeometry(0.015, 0.02, h, 3, 1, true); st.translate(x, h / 2, z); gbAdd(gb, st, 0x5a8a3a, 0, false);
        const ct = new THREE.CylinderGeometry(0.06, 0.06, 0.32, H ? 6 : 4); ct.translate(x, h - 0.05, z); gbAdd(gb, ct, 0x7a4a2a, 0, false);
      }
    }, { sway: [0.035, 0], ds: true });
    return kit;
  }


  // ---------------------------------------------------------------------------
  // Champs de distance sur la grille (m) et masque d'occupation de la flore
  // ---------------------------------------------------------------------------
  function newField(v) { const f = new Float32Array(N * N); f.fill(v); return f; }
  // f = min(f, distance au point − off) dans un rayon (off + reach)
  function stampMin(f, x, z, off, reach) {
    const r = off + reach;
    const i0 = clamp(Math.floor((x - r - ORIGIN) / CELL), 0, N - 1), i1 = clamp(Math.ceil((x + r - ORIGIN) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((z - r - ORIGIN) / CELL), 0, N - 1), j1 = clamp(Math.ceil((z + r - ORIGIN) / CELL), 0, N - 1);
    for (let j = j0; j <= j1; j++) {
      const cz = ORIGIN + j * CELL - z;
      for (let i = i0; i <= i1; i++) {
        const cx = ORIGIN + i * CELL - x;
        const d = Math.sqrt(cx * cx + cz * cz) - off;
        const id = j * N + i;
        if (d < f[id]) f[id] = d;
      }
    }
  }
  // polyligne [{x, z, (hw)}] rééchantillonnée tous les `step` m ; off = demi-largeur (nombre ou champ hw)
  function stampLine(f, pts, off, reach, step) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const L = hypot(b.x - a.x, b.z - a.z);
      const n = Math.max(1, Math.ceil(L / step));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const o = typeof off === 'number' ? off : lerp(a.hw, b.hw, t);
        stampMin(f, lerp(a.x, b.x, t), lerp(a.z, b.z, t), o, reach);
      }
    }
    const e = pts[pts.length - 1];
    stampMin(f, e.x, e.z, typeof off === 'number' ? off : e.hw, reach);
  }
  function stampMask(mask, x, z, r, bits) {
    const i0 = clamp(Math.floor((x - r - ORIGIN) / CELL), 0, N - 1), i1 = clamp(Math.ceil((x + r - ORIGIN) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((z - r - ORIGIN) / CELL), 0, N - 1), j1 = clamp(Math.ceil((z + r - ORIGIN) / CELL), 0, N - 1);
    const r2 = r * r;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = ORIGIN + i * CELL - x, dz = ORIGIN + j * CELL - z;
      if (dx * dx + dz * dz <= r2) mask[j * N + i] |= bits;
    }
  }
  const cellOf = (x, z) => clamp(Math.round((z - ORIGIN) / CELL), 0, N - 1) * N + clamp(Math.round((x - ORIGIN) / CELL), 0, N - 1);
  // points d'une polyligne lissée (Catmull-Rom), espacés de `step` m
  function smoothPath(wps, step) {
    const c = new THREE.CatmullRomCurve3(wps.map((p) => new V3(p.x, 0, p.z)), false, 'centripetal');
    const n = Math.max(2, Math.ceil(c.getLength() / step));
    return c.getSpacedPoints(n).map((p) => ({ x: p.x, z: p.z }));
  }

  // ---------------------------------------------------------------------------
  // Mont Karaoun : crêtes rayonnantes, ravines, pic et épaule secondaire.
  // Appliqué APRÈS les spawns, uniquement au-dessus de ~24 m et loin du sentier / des rivières / lacs /
  // toboggans / spawns (champ keep) : rien de ce qui porte le gameplay ne bouge.
  // ---------------------------------------------------------------------------
  function sculptMountain(grid, F) {
    const I = ISLANDS[1], H = grid.H;
    const ext = I.R * 1.05;
    const i0 = clamp(Math.floor((I.cx - ext - ORIGIN) / CELL), 0, N - 1), i1 = clamp(Math.ceil((I.cx + ext - ORIGIN) / CELL), 0, N - 1);
    const j0 = clamp(Math.floor((I.cz - ext - ORIGIN) / CELL), 0, N - 1), j1 = clamp(Math.ceil((I.cz + ext - ORIGIN) / CELL), 0, N - 1);
    const s2x = I.cx + Math.cos(-2.2) * 112, s2z = I.cz + Math.sin(-2.2) * 112;
    const s3x = I.cx + Math.cos(0.15) * 150, s3z = I.cz + Math.sin(0.15) * 150;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const id = j * N + i;
      if (grid.own[id] !== 2) continue;
      const base = H[id];
      if (base < 24) continue;
      const keep = Math.min(F.trail[id] - 6, F.water[id], F.slide[id] - 4, F.spawn[id] - 6);
      const wk = smooth(5, 34, keep) * smooth(24, 42, base);
      if (wk <= 0) continue;
      const x = ORIGIN + i * CELL, z = ORIGIN + j * CELL;
      const dx = x - I.cx, dz = z - I.cz, r = hypot(dx, dz);
      const ang = Math.atan2(dz, dx);
      const u = r / (I.R * I.b0);
      const a = ang + 0.42 * fbm(x / 210, z / 210, 3, 2) + r * 0.0016;
      const rid = 1 - Math.abs(Math.sin(a * 2.5 + 0.4));
      const crest = rid * rid * (1.6 - 0.6 * rid);
      const amp = 30 * Math.pow(Math.sin(PI * clamp((u - 0.03) / 0.64, 0, 1)), 1.1);
      let d = amp * 1.25 * (crest - 0.36);
      d += 4.5 * fbm(x / 23, z / 23, 9, 3) * smooth(30, 70, base);
      d += 44 * Math.pow(Math.max(0, 1 - r / 96), 1.5);
      const e2 = hypot(x - s2x, z - s2z), e3 = hypot(x - s3x, z - s3z);
      d += 30 * Math.exp(-(e2 * e2) / (2 * 36 * 36)) + 16 * Math.exp(-(e3 * e3) / (2 * 30 * 30));
      H[id] = base + d * wk;
    }
  }

  // Talus du sentier : là où le sentier passe en remblai au-dessus du relief, le terrain descend en pente
  // douce (~32°) au lieu d'un mur de 20 m (le replat du sentier lui-même, d < 7 m, ne bouge pas).
  function fillTrailBanks(grid, trail, F) {
    const H = grid.H, D = newField(1e9), Y = new Float32Array(N * N);
    const tp = trail.pts, reach = 75;
    for (let i = 0; i < tp.length - 1; i++) {
      const a = tp[i], b = tp[i + 1], L = hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / 2));
      for (let k = 0; k <= n; k++) {
        const t = k / n, x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t), y = lerp(a.y, b.y, t);
        const i0 = clamp(Math.floor((x - reach - ORIGIN) / CELL), 0, N - 1), i1 = clamp(Math.ceil((x + reach - ORIGIN) / CELL), 0, N - 1);
        const j0 = clamp(Math.floor((z - reach - ORIGIN) / CELL), 0, N - 1), j1 = clamp(Math.ceil((z + reach - ORIGIN) / CELL), 0, N - 1);
        for (let j = j0; j <= j1; j++) {
          const dz = ORIGIN + j * CELL - z;
          for (let ii = i0; ii <= i1; ii++) {
            const dx = ORIGIN + ii * CELL - x, d2 = dx * dx + dz * dz, id = j * N + ii;
            if (d2 < D[id]) { D[id] = d2; Y[id] = y; }
          }
        }
      }
    }
    for (let id = 0; id < N * N; id++) {
      if (grid.own[id] !== 2 || D[id] > reach * reach) continue;
      const d = Math.sqrt(D[id]);
      if (d < 7.5) continue;
      const target = Y[id] - (d - 7) * 0.62;
      if (H[id] >= target) continue;
      const w = smooth(3, 18, F.water[id]) * smooth(25, 70, F.slide[id]) * smooth(8, 45, F.spawn[id]) * smooth(reach, reach - 20, d);
      if (w > 0) H[id] = lerp(H[id], target, w);
    }
  }

  // Berges : le creusement d'origine laisse le sol, juste hors du lit, SOUS le niveau de l'eau quand la rivière
  // est perchée (le ruban d'eau flotte alors au-dessus de la rive). On remonte une petite levée au bord de l'eau
  // (hors du lit : la surface d'eau, le lit et la physique dans la rivière ne changent pas).
  function fixRiverBanks(grid, lakes, F) {
    const H = grid.H;
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const id = j * N + i;
      const wd = F.water[id];
      if (wd < 0 || wd > 26 || !grid.own[id]) continue;
      const x = ORIGIN + i * CELL, z = ORIGIN + j * CELL;
      let y = -1e9;
      const L = (() => { for (let k = 0; k < lakes.length; k++) { const q = lakes[k]; if (hypot(x - q.x, z - q.z) < q.r + 27) return q; } return null; })();
      if (L) y = L.y;
      if (queryRiver(grid.Rh, x, z, 26) && _rq.d > _rq.hw * 0.98 && _rq.y > 0.3) y = Math.max(y, _rq.y);
      if (y < 0.3) continue;
      const lev = y + 0.45 + 0.08 * Math.min(wd, 6);
      const target = wd < 6 ? lev : lerp(lev, H[id], smooth(6, 26, wd));
      if (H[id] >= target) continue;
      const w = smooth(2, 10, Math.min(F.spawn[id] - 4, F.slide[id] - 2));
      if (w > 0) H[id] = lerp(H[id], target, w);
    }
  }

  // Rampes des toboggans : correction d'un bug du replat d'origine. Les disques de buildRamps se recouvrent et
  // leur fondu (hw → hw + 3,5 m) remontait le sol jusqu'à ~1,3 m AU-DESSUS de la rampe physique du jet ski
  // (TT.Physics.setRamps) : le jet ski s'y enfonçait et la passerelle était enterrée. Le sol suit maintenant
  // exactement la ligne de la rampe (y − 0,15) sur sa largeur, puis rejoint le relief en 6 m.
  // Appliqué après les spawns (aucun n'est à moins de ~20 m d'une rampe, vérifié par l'audit).
  function fixRampShelves(grid, ramps) {
    const H = grid.H;
    for (const r of ramps) {
      const pad = r.hw + 6;
      const xs = [r.foot.x, r.head.x], zs = [r.foot.z, r.head.z];
      const i0 = clamp(Math.floor((Math.min(...xs) - pad - ORIGIN) / CELL), 0, N - 1), i1 = clamp(Math.ceil((Math.max(...xs) + pad - ORIGIN) / CELL), 0, N - 1);
      const j0 = clamp(Math.floor((Math.min(...zs) - pad - ORIGIN) / CELL), 0, N - 1), j1 = clamp(Math.ceil((Math.max(...zs) + pad - ORIGIN) / CELL), 0, N - 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = ORIGIN + i * CELL - r.foot.x, z = ORIGIN + j * CELL - r.foot.z;
        const u = x * r.ux + z * r.uz, lat = Math.abs(x * r.rx + z * r.rz);
        if (u < -4 || u > r.L) continue;
        const uc = clamp(u, 0, r.L);
        const d = hypot(u - uc, Math.max(0, lat - r.hw));
        if (d > 6) continue;
        const y = lerp(r.y0, r.y1, uc / r.L) - 0.15, id = j * N + i;
        H[id] = lat <= r.hw + 0.3 && u >= 0 ? y : lerp(y, H[id], smooth(0, 6, d));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Terrain : un maillage par île, couleurs par sommet (sable doré, herbes, terre, falaises, neige)
  // ---------------------------------------------------------------------------
  const TCH = {
    seabed: 0xd2b072, wet: 0xd8a55c, sand: 0xf3c873, sandDry: 0xf9dc96,
    g1: 0x78c846, g2: 0xa6da54, g3: 0x4fa23a, gForest: 0x3f8f36, gForest2: 0x5aa83a, gMeadow: 0x9ed850, gAlp: 0xaec85a,
    dirt: 0xc89458, path: 0xd8aa68, pathEdge: 0xa87a48, mud: 0x9a7a4e,
    r1: 0xa49c90, r2: 0x7a7268, r3: 0xcbbfa8, ochre: 0xd0925e, rust: 0xa8644a, cliff: 0xb88a68,
    snow: 0xf6faff, snowB: 0xd6e4f6, bed: 0x2f8f8c, bank: 0xc2aa80, pave: 0xe2cfaa,
  };
  const TC = {};
  for (const k in TCH) TC[k] = new THREE.Color(TCH[k]);
  const _t1 = new THREE.Color(), _t2 = new THREE.Color();
  function terrainColor(I, x, y, z, ny, F, id, out) {
    const n1 = vn2(x / 13, z / 13, 3) * 0.5 + 0.5, n2 = vn2(x / 47, z / 47, 7) * 0.5 + 0.5, n3 = vn2(x / 5.5, z / 5.5, 11) * 0.5 + 0.5;
    const k = I.kind;
    // herbe
    if (k === 'forest') _t1.copy(TC.gForest).lerp(TC.gForest2, smooth(0.3, 0.8, n1)).lerp(TC.g3, smooth(0.5, 0.9, n2) * 0.5);
    else if (k === 'flowers') _t1.copy(TC.gMeadow).lerp(TC.g1, smooth(0.4, 0.8, n1) * 0.6);
    else _t1.copy(TC.g1).lerp(TC.g2, smooth(0.35, 0.75, n1)).lerp(TC.g3, smooth(0.55, 0.9, n2) * 0.6);
    if (k === 'mountain') {
      _t1.lerp(TC.gForest, smooth(30, 60, y) * (1 - smooth(95, 125, y)) * 0.7);
      _t1.lerp(TC.gAlp, smooth(100, 128, y + 10 * (n2 - 0.5)));
    }
    if (n3 > 0.74) _t1.lerp(TC.dirt, 0.35 * smooth(0.74, 0.9, n3));
    // sable → herbe
    const sandL = (k === 'lighthouse' ? 1.2 : 2.1) + 0.32 * (n2 - 0.5);
    out.copy(TC.sand).lerp(TC.sandDry, smooth(0.6, 1.8, y) * (0.5 + 0.5 * n1));
    if (y < 0.45) out.lerp(TC.wet, smooth(0.45, 0.05, y));
    if (y < -0.1) out.copy(TC.wet).lerp(TC.seabed, smooth(-0.1, -2.5, y));
    out.lerp(_t1, smooth(sandL - 0.2, sandL + 0.35, y));
    // pentes raides → rocher (strates ocre) ; îlot du phare : falaises
    let rock = k === 'mountain' ? lerp(smooth(0.6, 0.44, ny), smooth(0.86, 0.7, ny), smooth(100, 128, y)) : smooth(0.8, 0.62, ny);
    if (k === 'lighthouse') rock = Math.max(rock, smooth(0.9, 0.75, ny));
    if (k === 'mountain') rock = Math.max(rock, smooth(122, 140, y + 14 * (n2 - 0.5)) * smooth(0.97, 0.8, ny) * 0.75);
    if (rock > 0.001 && y > 0.3) {
      const b = Math.sin(y * 0.85 + 1.6 * vn2(x / 9, z / 9, 25));
      _t2.copy(TC.r1).lerp(TC.r2, smooth(0.3, 0.75, n1)).lerp(TC.r3, smooth(0.6, 0.9, n2) * 0.5);
      _t2.lerp(b > 0.5 ? TC.ochre : b < -0.6 ? TC.r2 : TC.cliff, 0.45);
      out.lerp(_t2, rock);
    }
    // neige au sommet
    if (k === 'mountain') {
      const sn = smooth(130, 142, y + 14 * (n1 - 0.5)) * smooth(0.4, 0.6, ny);
      if (sn > 0) out.lerp(_t2.copy(TC.snowB).lerp(TC.snow, smooth(0.7, 0.95, ny)), sn);
    }
    // rives des rivières / lacs : galets puis lit
    const wd = F.water[id];
    if (wd < 6 && y > -0.2) {
      out.lerp(TC.bank, smooth(6, 1.5, wd) * 0.85);
      if (wd < 0.5) out.lerp(TC.bed, smooth(0.5, -2.5, wd));
    }
    // sentiers (terre battue) et pavés du village
    const pd = F.path[id];
    if (pd < 4.5) out.lerp(pd < 1.8 ? TC.path : TC.pathEdge, smooth(4.5, 2.2, pd) * 0.92);
    const pv = F.pave[id];
    if (pv < 3) out.lerp(TC.pave, smooth(3, 0.5, pv) * 0.9);
    return out;
  }
  function buildTerrain(group, grid, R, M, F) {
    const H = grid.H, own = grid.own;
    for (let isl = 0; isl < ISLANDS.length; isl++) {
      const id = isl + 1;
      const I = ISLANDS[isl];
      const i0 = clamp(Math.floor((I.cx - I.R * 1.3 - ORIGIN) / CELL), 0, N - 2);
      const i1 = clamp(Math.ceil((I.cx + I.R * 1.3 - ORIGIN) / CELL), 1, N - 1);
      const j0 = clamp(Math.floor((I.cz - I.R * 1.3 - ORIGIN) / CELL), 0, N - 2);
      const j1 = clamp(Math.ceil((I.cz + I.R * 1.3 - ORIGIN) / CELL), 1, N - 1);
      const map = new Map();
      const pos = [], col = [], nor = [], idx = [];
      const vid = (i, j) => {
        const k = j * N + i;
        let v = map.get(k);
        if (v != null) return v;
        v = pos.length / 3;
        map.set(k, v);
        const x = ORIGIN + i * CELL, z = ORIGIN + j * CELL, y = H[k];
        const gx = (H[j * N + Math.min(N - 1, i + 1)] - H[j * N + Math.max(0, i - 1)]) / (2 * CELL);
        const gz = (H[Math.min(N - 1, j + 1) * N + i] - H[Math.max(0, j - 1) * N + i]) / (2 * CELL);
        const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
        pos.push(x, y, z);
        nor.push(-gx * inv, inv, -gz * inv);
        terrainColor(I, x, y, z, inv, F, k, _kc);
        col.push(_kc.r, _kc.g, _kc.b);
        return v;
      };
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
        const a = own[j * N + i], b = own[j * N + i + 1], c = own[(j + 1) * N + i], d = own[(j + 1) * N + i + 1];
        if ((a === id) + (b === id) + (c === id) + (d === id) < 2) continue;
        const va = vid(i, j), vb = vid(i + 1, j), vc = vid(i, j + 1), vd = vid(i + 1, j + 1);
        // diagonale alternée selon la courbure : arêtes plus nettes sur les crêtes
        const ha = H[j * N + i], hb = H[j * N + i + 1], hc = H[(j + 1) * N + i], hd = H[(j + 1) * N + i + 1];
        if (Math.abs(ha - hd) < Math.abs(hb - hc)) idx.push(va, vc, vd, va, vd, vb);
        else idx.push(va, vc, vb, vb, vc, vd);
      }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      R.geo(g);
      const m = new THREE.Mesh(g, M.lit);
      m.name = 'ile-' + I.id;
      group.add(m);
    }
  }

  // ---------------------------------------------------------------------------
  // Rivières et lacs : un seul maillage, eau BD qui coule (stries d'écume le long du courant)
  // ---------------------------------------------------------------------------
  const RIVER_VS = `
    attribute float aF;
    attribute float aS;
    attribute float aR;
    varying float vF;
    varying float vS;
    varying float vR;
    varying vec3 vW;
    #include <fog_pars_vertex>
    void main() {
      vF = aF; vS = aS; vR = aR;
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      vec4 mvPosition = viewMatrix * w;
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`;
  const RIVER_FS = `
    uniform float uTime;
    varying float vF;
    varying float vS;
    varying float vR;
    varying vec3 vW;
    #include <common>
    #include <fog_pars_fragment>
    float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n21(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    void main() {
      float a = abs(vF);
      float edge = smoothstep(0.74, 0.98, a);
      float spd = 0.9 + 3.5 * vR;
      float u = vS * 0.11 - uTime * spd * 0.55;
      float lane = vF * 3.2;
      float n = n21(vec2(lane * 1.6, u)) * 0.65 + n21(vec2(lane * 3.3 + 7.0, u * 2.3)) * 0.35;
      float streak = smoothstep(0.66 - 0.25 * vR, 0.80 - 0.25 * vR, n) * (0.55 + 0.45 * smoothstep(0.1, 0.6, a));
      vec3 deep = vec3(0.07, 0.50, 0.64);
      vec3 mid = vec3(0.20, 0.72, 0.80);
      vec3 lit = vec3(0.56, 0.90, 0.92);
      vec3 col = mix(deep, mid, smoothstep(0.0, 0.9, a));
      col = mix(col, lit, 0.22 * (0.5 + 0.5 * sin(vW.x * 0.31 + vW.z * 0.27 + uTime * 1.2)) * (1.0 - edge));
      col = mix(col, vec3(0.96, 1.0, 1.0), max(edge * 0.92, streak * 0.8));
      gl_FragColor = vec4(col, mix(0.84, 0.97, max(edge, streak)));
      #include <fog_fragment>
    }`;
  function buildWaterMeshes(group, rivers, lakes, R, U) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
    uniforms.uTime = U.uTime;
    const mat = R.mat(new THREE.ShaderMaterial({ uniforms, vertexShader: RIVER_VS, fragmentShader: RIVER_FS, transparent: true, depthWrite: true, side: THREE.DoubleSide, fog: true }));
    mat.userData.noUnderwater = true;
    const pos = [], aF = [], aS = [], aR = [], idx = [];
    const NJ = 9;
    for (let r = 0; r < rivers.length; r++) {
      const list = rivers[r].pts.filter((p) => p.y > 0.22);
      if (list.length < 2) continue;
      const v0 = pos.length / 3;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const q = list[Math.min(list.length - 1, i + 1)], o = list[Math.max(0, i - 1)];
        let tx = q.x - o.x, tz = q.z - o.z;
        const L = hypot(tx, tz) || 1; tx /= L; tz /= L;
        const dy = (q.y - o.y) / L;
        for (let j = 0; j < NJ; j++) {
          const lat = -1 + (2 * j) / (NJ - 1);
          pos.push(p.x - tz * lat * p.hw * 0.99, p.y + 0.05, p.z + tx * lat * p.hw * 0.99);
          aF.push(lat); aS.push(p.s); aR.push(clamp(-dy * 2.5, 0, 1));
        }
        if (i) for (let j = 0; j < NJ - 1; j++) {
          const a = v0 + (i - 1) * NJ + j, b = a + 1, d = v0 + i * NJ + j, e = d + 1;
          idx.push(a, d, b, b, d, e);
        }
      }
    }
    // lacs : disques en anneaux (bord écumeux), sans courant
    for (let i = 0; i < lakes.length; i++) {
      const L = lakes[i], NA = 36, rings = [0, 0.45, 0.75, 0.9, 1.0];
      const v0 = pos.length / 3;
      for (let k = 0; k < rings.length; k++) for (let s = 0; s < NA; s++) {
        const a = (s / NA) * TAU, rr = rings[k] * L.r * 0.99;
        pos.push(L.x + Math.cos(a) * rr, L.y + 0.06, L.z + Math.sin(a) * rr);
        aF.push(rings[k]); aS.push(i * 37); aR.push(0);
      }
      for (let k = 0; k < rings.length - 1; k++) for (let s = 0; s < NA; s++) {
        const a = v0 + k * NA + s, b = v0 + k * NA + ((s + 1) % NA), c = a + NA, d = b + NA;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 1));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(aS, 1));
    g.setAttribute('aR', new THREE.Float32BufferAttribute(aR, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    R.geo(g);
    const m = new THREE.Mesh(g, mat);
    m.name = 'rivieres-lacs';
    m.renderOrder = -40;
    m.userData.noUnderwater = true;
    group.add(m);
  }


  // ---------------------------------------------------------------------------
  // Panneaux : atlas de textes peints (bois ou bannière), un seul matériau non éclairé
  // ---------------------------------------------------------------------------
  const SIGN_TEXT = ['TOBOGGAN !', 'PLAGE D’ACCUEIL', 'VILLE DE KARAOUN', 'MONT KARAOUN', 'SOMMET', 'FORÊT DES CIMES', 'ÎLE DU LAC', 'ÎLE AUX CRIQUES',
    'ÎLOT AUX FLEURS', 'PORT', 'MARCHÉ', 'ROCHER DU PHARE', 'BIENVENUE !'];
  const SIGN = {}; SIGN_TEXT.forEach((t, i) => (SIGN[t] = i));
  function signAtlas(R) {
    const W = 1024, Hh = 1024, CW = 512, CH = 128;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = Hh;
    const g = cv.getContext('2d');
    const font = (px) => '900 ' + px + 'px "Luckiest Guy", "Lilita One", "Arial Black", "Arial Rounded MT Bold", Impact, sans-serif';
    for (let i = 0; i < SIGN_TEXT.length; i++) {
      const x0 = (i % 2) * CW, y0 = ((i / 2) | 0) * CH;
      const banner = i === 0 || i === 12;
      if (banner) {
        g.fillStyle = i === 0 ? '#f0433a' : '#2f9be0';
        g.fillRect(x0, y0, CW, CH);
        g.fillStyle = '#ffd23f';
        for (let k = 0; k < 16; k++) { g.beginPath(); g.arc(x0 + 16 + k * 32, y0 + 8, 6, 0, TAU); g.arc(x0 + 16 + k * 32, y0 + CH - 8, 6, 0, TAU); g.fill(); }
      } else {
        g.fillStyle = '#c98f55';
        g.fillRect(x0, y0, CW, CH);
        g.strokeStyle = 'rgba(110,62,30,0.35)'; g.lineWidth = 3;
        for (let k = 0; k < 7; k++) { g.beginPath(); g.moveTo(x0, y0 + 12 + k * 17 + (k % 2) * 3); g.bezierCurveTo(x0 + 170, y0 + 6 + k * 17, x0 + 340, y0 + 20 + k * 17, x0 + CW, y0 + 10 + k * 17); g.stroke(); }
        g.strokeStyle = '#6b3f22'; g.lineWidth = 10; g.strokeRect(x0 + 5, y0 + 5, CW - 10, CH - 10);
      }
      const txt = SIGN_TEXT[i];
      let px = 74;
      g.font = font(px);
      while (g.measureText(txt).width > CW - 60 && px > 30) { px -= 3; g.font = font(px); }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = banner ? 12 : 9;
      g.strokeStyle = banner ? '#7a1010' : '#3a2010';
      g.strokeText(txt, x0 + CW / 2, y0 + CH / 2 + 4);
      g.fillStyle = banner ? '#fff27a' : '#fff6e0';
      g.fillText(txt, x0 + CW / 2, y0 + CH / 2 + 4);
    }
    const tex = R.tex(new THREE.CanvasTexture(cv));
    tex.anisotropy = 4;
    const uv = (i) => { const u0 = (i % 2) * 0.5, v1 = 1 - ((i / 2) | 0) / 8; return [u0 + 0.004, v1 - 0.125 + 0.004, u0 + 0.5 - 0.004, v1 - 0.004]; };
    return { tex, uv };
  }
  function TGB() { return { p: [], uv: [] }; }
  // quadrilatère texturé (centre, demi-axes ex/ey) dans le repère monde
  function tquad(t, cx, cy, cz, ex, ey, ez, hw, hh, uv, flip) {
    const ax = -ez, az = ex; // horizontale = perpendiculaire à la normale (ex, ez)
    const s = flip ? 1 : -1;
    const P = (u, v) => [cx + ax * u * hw * s, cy + v * hh, cz + az * u * hw * s];
    const a = P(-1, -1), b = P(1, -1), c = P(1, 1), d = P(-1, 1);
    t.p.push(...a, ...b, ...c, ...a, ...c, ...d);
    const [u0, v0, u1, v1] = uv;
    t.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  // panneau de bois sur deux poteaux, face (fx, fz)
  function signPost(gb, t, atlas, x, z, y, fx, fz, cell, w) {
    w = w || 2.6;
    const L = hypot(fx, fz) || 1; fx /= L; fz /= L;
    const ax = -fz, az = fx;
    for (const sd of [-1, 1]) {
      const p = new THREE.CylinderGeometry(0.09, 0.11, 2.4, 6);
      p.translate(x + ax * sd * (w * 0.42), y + 1.0, z + az * sd * (w * 0.42));
      gbAdd(gb, p, 0x7a4e2e, 0.03);
    }
    const b = new THREE.BoxGeometry(w + 0.2, w * 0.29, 0.12);
    b.rotateY(Math.atan2(fx, fz));
    b.translate(x, y + 1.85, z);
    gbAdd(gb, b, 0x6b3f22, 0.04);
    tquad(t, x + fx * 0.07, y + 1.85, z + fz * 0.07, fx, 0, fz, w / 2, w * 0.125, atlas.uv(cell));
    tquad(t, x - fx * 0.07, y + 1.85, z - fz * 0.07, -fx, 0, -fz, w / 2, w * 0.125, atlas.uv(cell));
  }
  function signMesh(group, t, atlas, R) {
    if (!t.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(t.uv, 2));
    g.computeBoundingSphere();
    R.geo(g);
    const m = new THREE.Mesh(g, R.mat(new THREE.MeshBasicMaterial({ map: atlas.tex, fog: true })));
    m.name = 'panneaux';
    group.add(m);
    return m;
  }

  // ---------------------------------------------------------------------------
  // Rampes d'accès aux toboggans : passerelle en planches, rambardes rayées, chevrons, fanions, arche
  // ---------------------------------------------------------------------------
  const BUNT = [0xf0433a, 0xffd23f, 0x2fb8e6, 0x4fc84a, 0xff7fb0, 0xff9a3c];
  function buildRampDecor(gb, gbDS, t, atlas, ramps, solids) {
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      const ex = new V3(r.uz, 0, -r.ux), ey = new V3(0, 1, 0), ez = new V3(r.ux, 0, r.uz);
      const Mb = new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(r.foot.x, 0, r.foot.z);
      const th = Math.atan2(r.y1 - r.y0, r.L);
      const yAt = (s) => r.y0 + (r.y1 - r.y0) * clamp(s / r.L, 0, 1);
      const put = (g, x, y, z, rx, ry, rz) => { place(g, x, y, z, rx, ry, rz); g.applyMatrix4(Mb); return g; };
      const hw = r.hw;
      // planches
      let k = 0;
      for (let s = 0.45; s < r.L; s += 0.9, k++) {
        const g = new THREE.BoxGeometry(2 * hw, 0.14, 0.84);
        gbAdd(gb, put(g, 0, yAt(s) - 0.12, s, -th), k % 2 ? 0xdcaa6c : 0xc48c52, 0);
      }
      // longerons latéraux (bordure rouge)
      for (const sd of [-1, 1]) {
        const g = new THREE.BoxGeometry(0.3, 0.32, r.L + 0.6);
        gbAdd(gb, put(g, sd * (hw + 0.05), yAt(r.L / 2) - 0.08, r.L / 2, -th), 0xe2483a, 0.04);
      }
      // chevrons jaunes « ça monte »
      for (let s = 4; s < r.L - 2; s += 7) {
        for (const sd of [-1, 1]) {
          const g = new THREE.BoxGeometry(0.55, 0.04, 2.6);
          gbAdd(gb, put(g, sd * 0.85, yAt(s) - 0.02, s, -th, sd * 0.62, 0), 0xffd23f, 0);
        }
      }
      // rambardes : poteaux rayés + main courante jaune
      for (const sd of [-1, 1]) {
        for (let s = 0; s <= r.L + 0.01; s += 3) {
          const g = new THREE.CylinderGeometry(0.1, 0.1, 1.15, 6, 4);
          gbAdd(gb, put(g, sd * (hw + 0.1), yAt(s) + 0.5, s), faces((x, y, z, nx, ny, nz, o) => o.setHex(Math.floor(y * 3.3) % 2 ? 0xffffff : 0xf0433a)), 0.025);
        }
        const g = new THREE.BoxGeometry(0.14, 0.14, r.L + 0.3);
        gbAdd(gb, put(g, sd * (hw + 0.1), yAt(r.L / 2) + 1.1, r.L / 2, -th), 0xffc83a, 0.025);
        // mâts à fanions
        let prev = null;
        for (let s = 0; s <= r.L + 0.01; s += 9) {
          const top = yAt(s) + 3.2;
          const p = new THREE.CylinderGeometry(0.07, 0.09, 3.2, 5);
          gbAdd(gb, put(p, sd * (hw + 0.45), yAt(s) + 1.6, s), 0xfdf6ea, 0.025);
          if (prev) {
            const n = 7;
            for (let f = 0; f < n; f++) {
              const u0 = (f + 0.15) / n, u1 = (f + 0.85) / n;
              const sa = lerp(prev.s, s, u0), sb = lerp(prev.s, s, u1), sm = (sa + sb) / 2;
              const sag = (u) => 0.55 * Math.sin(PI * u);
              const ya = lerp(prev.top, top, u0) - sag(u0), yb = lerp(prev.top, top, u1) - sag(u1);
              const ym = (ya + yb) / 2 - 0.55;
              const tg = triGeo(sd * (hw + 0.45), ya, sa, sd * (hw + 0.45), yb, sb, sd * (hw + 0.45), ym, sm);
              tg.applyMatrix4(Mb);
              gbAdd(gbDS, tg, BUNT[(f + i) % BUNT.length], 0);
            }
          }
          prev = { s, top };
        }
      }
      // arche « TOBOGGAN ! » au pied de la rampe
      const aw = hw + 1.0, ay = r.y0;
      for (const sd of [-1, 1]) {
        const p = new THREE.CylinderGeometry(0.3, 0.36, 6.4, 10, 14);
        gbAdd(gb, put(p, sd * aw, ay + 3.0, -1.2), faces((x, y, z, nx, ny, nz, o) => o.setHex(Math.floor(y * 1.6 + Math.atan2(nz, nx) * 0.32) % 2 ? 0xffffff : 0xf0433a)), 0.05);
        const b = new THREE.IcosahedronGeometry(0.5, 1);
        gbAdd(gb, put(b, sd * aw, ay + 6.5, -1.2), 0xffd23f, 0.04, true);
        _v.set(sd * aw, 0, -1.2).applyMatrix4(Mb);
        solids.push({ x: _v.x, z: _v.z, r: 0.45, top: ay + 6.4 });
      }
      const bb = new THREE.BoxGeometry(2 * aw, 1.9, 0.22);
      gbAdd(gb, put(bb, 0, ay + 5.0, -1.2), 0xb8241f, 0.05);
      _v.set(0, ay + 5.0, -1.2).applyMatrix4(Mb);
      tquad(t, _v.x - ez.x * 0.12, _v.y, _v.z - ez.z * 0.12, -ez.x, 0, -ez.z, aw - 0.15, 0.82, atlas.uv(SIGN['TOBOGGAN !']));
      tquad(t, _v.x + ez.x * 0.12, _v.y, _v.z + ez.z * 0.12, ez.x, 0, ez.z, aw - 0.15, 0.82, atlas.uv(SIGN['TOBOGGAN !']));
      // mât hors de la voie. Le panneau est à côté du poteau : le texte n'est plus coupé.
      const mx = aw + 2.4;
      const mastH = 28;
      const bx = mx + 4.6;
      const mz = -2.8;
      const pm = new THREE.CylinderGeometry(0.42, 0.62, mastH, 10, 14);
      gbAdd(gb, put(pm, mx, ay + mastH * 0.5, -2.6), faces((x, y, z, nx, ny, nz, o) => o.setHex(Math.floor(y * 0.7 + Math.atan2(nz, nx) * 0.3) % 2 ? 0xffffff : 0xf0433a)), 0.05);
      const ball = new THREE.SphereGeometry(1.55, 14, 10);
      gbAdd(gb, put(ball, mx, ay + mastH + 1.15, -2.6), 0xffd23f, 0.05, true);
      const board = new THREE.BoxGeometry(7.2, 2.3, 0.28);
      gbAdd(gb, put(board, bx, ay + 15, mz), 0xb8241f, 0.05);
      _v.set(bx, ay + 15, mz).applyMatrix4(Mb);
      tquad(t, _v.x - ez.x * 0.18, _v.y, _v.z - ez.z * 0.18, -ez.x, 0, -ez.z, 3.35, 1.02, atlas.uv(SIGN['TOBOGGAN !']));
      tquad(t, _v.x + ez.x * 0.18, _v.y, _v.z + ez.z * 0.18, ez.x, 0, ez.z, 3.35, 1.02, atlas.uv(SIGN['TOBOGGAN !']));
      _v.set(mx, 0, -2.6).applyMatrix4(Mb);
      solids.push({ x: _v.x, z: _v.z, r: 0.7, top: ay + mastH });
    }
  }

  // ---------------------------------------------------------------------------
  // Maisons toon (repère local : façade vers +z, sol à y = 0)
  // ---------------------------------------------------------------------------
  const WALLS = [0xfff1d6, 0xffd76a, 0xffa8b8, 0x9fd8ff, 0xa8e6b0, 0xffbe8a, 0xd2b8ff, 0xfafafa, 0xff8a7a, 0x88e0d8, 0xfff07a];
  const ROOFS = [0xe2543e, 0xf07a3a, 0x3e6fd0, 0x2fa8a0, 0x9a4fb0, 0x8a5a3a, 0xd83c5a, 0xe2543e, 0xf07a3a];
  const SHUT = [0x3ea84a, 0x3a7fd8, 0xe24a3a, 0xf0b030, 0x7a4ad0, 0x2fb8b0];
  function house(gb, o) {
    const Hm = new THREE.Matrix4().makeRotationY(o.yaw).setPosition(o.x, o.y, o.z);
    const put = (g, x, y, z, rx, ry, rz, sx, sy, sz) => { place(g, x, y, z, rx, ry, rz, sx, sy, sz); g.applyMatrix4(Hm); return g; };
    const putF = (g, ox, oy, oz, ry, fx, fy, fz) => { place(g, ox, oy, oz); g.rotateY(ry); g.translate(fx, fy, fz); g.applyMatrix4(Hm); return g; };
    const w = o.w, d = o.d, fh = 2.7, Hw = o.floors * fh;
    const wallC = new THREE.Color(o.wall), roofC = new THREE.Color(o.roof);
    const wallFn = (x, y, z, nx, ny, nz, c) => c.copy(wallC).multiplyScalar(0.84 + 0.16 * smooth(o.y, o.y + Hw, y));
    const tileFn = faces((x, y, z, nx, ny, nz, c) => c.copy(roofC).multiplyScalar(Math.floor(y * 2.6) % 2 ? 1 : 0.84));
    const info = { solids: [], plats: [] };
    gbAdd(gb, put(new THREE.BoxGeometry(w + 0.35, 1.2, d + 0.35), 0, -0.45, 0), 0xb9ab98, 0.05);
    // fenêtre (repère façade : +z sortant)
    const win = (ry, fx, fy, fz, flower) => {
      gbAdd(gb, putF(new THREE.BoxGeometry(1.0, 1.28, 0.12), 0, 0, 0.04, ry, fx, fy, fz), 0xfdf8ee, 0);
      if (o.lo) {
        gbAdd(gb, putF(new THREE.PlaneGeometry(0.78, 1.04), 0, 0, 0.105, ry, fx, fy, fz), 0x35589a, 0);
        if (o.shutter) for (const sd of [-1, 1]) gbAdd(gb, putF(new THREE.PlaneGeometry(0.44, 1.2), sd * 0.74, 0, 0.105, ry, fx, fy, fz), o.shutter, 0);
        return;
      }
      gbAdd(gb, putF(new THREE.BoxGeometry(0.78, 1.04, 0.1), 0, 0, 0.08, ry, fx, fy, fz), (x, y, z, nx, ny, nz, c) => c.setHex(y > o.y + fy + 0.1 ? 0x7aa6e0 : 0x35589a), 0);
      gbAdd(gb, putF(new THREE.BoxGeometry(0.07, 1.04, 0.13), 0, 0, 0.09, ry, fx, fy, fz), 0xfdf8ee, 0);
      gbAdd(gb, putF(new THREE.BoxGeometry(0.78, 0.07, 0.13), 0, 0.12, 0.09, ry, fx, fy, fz), 0xfdf8ee, 0);
      if (o.shutter) for (const sd of [-1, 1]) gbAdd(gb, putF(new THREE.BoxGeometry(0.44, 1.2, 0.07), sd * 0.74, 0, 0.06, ry, fx, fy, fz), o.shutter, 0);
      if (flower) {
        gbAdd(gb, putF(new THREE.BoxGeometry(0.96, 0.24, 0.34), 0, -0.74, 0.17, ry, fx, fy, fz), 0x8a5a36, 0);
        for (let k = 0; k < 3; k++) gbAdd(gb, putF(new THREE.IcosahedronGeometry(0.15, 0), -0.3 + k * 0.3, -0.52, 0.2, ry, fx, fy, fz), [0xff4a6a, 0xffd23f, 0xff8ad0][(k + o.seed) % 3], 0);
      }
    };
    let roofTop = Hw;
    if (o.style === 'tower') {
      const rr = Math.min(w, d) / 2, Hb = Hw + 1.0;
      gbAdd(gb, put(new THREE.CylinderGeometry(rr, rr * 1.04, Hb, 16, 1), 0, Hb / 2, 0), wallFn, 0.06);
      gbAdd(gb, put(new THREE.CylinderGeometry(rr + 0.12, rr + 0.12, 0.2, 16, 1), 0, Hb, 0), 0xfdf6ea, 0);
      const ch = rr * 2.1;
      gbAdd(gb, put(new THREE.ConeGeometry(rr + 0.6, ch, 16, 7), 0, Hb + ch / 2, 0), tileFn, 0.06);
      gbAdd(gb, put(new THREE.IcosahedronGeometry(0.28, 1), 0, Hb + ch + 0.1, 0), 0xffd23f, 0.03, true);
      for (let f = 0; f < o.floors; f++) for (let k = 0; k < 4; k++) {
        const a = PI / 4 + k * (PI / 2) + f * 0.4;
        if (f === 0 && Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) < 0.6) continue;
        win(a, Math.sin(a) * rr, f * fh + 1.5, Math.cos(a) * rr, f > 0 && (k + o.seed) % 2 === 0);
      }
      info.solids.push([0, 0, rr * 1.05, Hb]);
      roofTop = Hb + ch;
    } else {
      gbAdd(gb, put(new THREE.BoxGeometry(w, Hw, d), 0, Hw / 2, 0), wallFn, 0.06);
      for (const cx of [-1, 1]) for (const cz of [-1, 1]) gbAdd(gb, put(new THREE.BoxGeometry(0.26, Hw, 0.26), cx * w / 2, Hw / 2, cz * d / 2), 0xfdf6ea, 0);
      for (let f = 1; f < o.floors; f++) gbAdd(gb, put(new THREE.BoxGeometry(w + 0.16, 0.18, d + 0.16), 0, f * fh, 0), 0xfdf6ea, 0);
      // fenêtres sur les 4 façades
      const fac = [[0, w, (u) => [u, d / 2]], [PI, w, (u) => [-u, -d / 2]], [PI / 2, d, (u) => [w / 2, -u]], [-PI / 2, d, (u) => [-w / 2, u]]];
      for (let q = 0; q < 4; q++) {
        const [ry, len, at] = fac[q];
        const n = Math.max(1, Math.floor((len - 0.6) / 2.2));
        for (let f = 0; f < o.floors; f++) for (let k = 0; k < n; k++) {
          const u = ((k + 0.5) / n) * len - len / 2;
          if (q === 0 && f === 0 && Math.abs(u - o.doorU) < 1.25) continue;
          const [fx, fz] = at(u);
          win(ry, fx, f * fh + 1.5, fz, f > 0 && q === 0 && (k + f + o.seed) % 3 === 0);
        }
      }
      if (o.style === 'gable') {
        const rh = d * 0.38, ov = 0.5, thR = Math.atan2(rh, d / 2);
        const sl = (d / 2 + ov) / Math.cos(thR);
        for (const sd of [-1, 1]) {
          const zc = sd * (d / 2 + ov) / 2, yc = Hw + rh - ((d / 2 + ov) / 2) * Math.tan(thR) + 0.08;
          gbAdd(gb, put(new THREE.BoxGeometry(w + 0.7, 0.22, sl, 1, 1, Math.max(3, Math.round(sl * 2.2))), 0, yc, zc, sd * thR), tileFn, 0.06);
        }
        gbAdd(gb, put(new THREE.BoxGeometry(w + 0.8, 0.26, 0.4), 0, Hw + rh + 0.12, 0), (x, y, z, nx, ny, nz, c) => c.copy(roofC).multiplyScalar(0.75), 0.03);
        for (const sx of [-1, 1]) {
          const X = sx * w / 2;
          const tg = sx > 0 ? triGeo(X, 0, d / 2, X, 0, -d / 2, X, rh, 0) : triGeo(X, 0, -d / 2, X, 0, d / 2, X, rh, 0);
          tg.translate(0, Hw, 0);
          tg.applyMatrix4(Hm);
          gbAdd(gb, tg, (x, y, z, nx, ny, nz, c) => c.copy(wallC), 0);
          const ow = new THREE.CylinderGeometry(0.34, 0.34, 0.1, 10);
          gbAdd(gb, put(ow, X + sx * 0.04, Hw + rh * 0.42, 0, 0, 0, PI / 2), 0x35589a, 0);
          const owr = new THREE.TorusGeometry(0.36, 0.07, 4, 12);
          gbAdd(gb, put(owr, X + sx * 0.06, Hw + rh * 0.42, 0, 0, PI / 2, 0), 0xfdf8ee, 0);
        }
        if (o.chimney) {
          gbAdd(gb, put(new THREE.BoxGeometry(0.62, 1.7, 0.62), w * 0.28, Hw + rh * 0.6 + 0.5, -d * 0.16), 0xb0503a, 0.04);
          gbAdd(gb, put(new THREE.BoxGeometry(0.82, 0.18, 0.82), w * 0.28, Hw + rh * 0.6 + 1.4, -d * 0.16), 0x4a3a3a, 0.03);
        }
        roofTop = Hw + rh;
        info.plats.push([0, 0, Math.min(1.5, d * 0.26), Hw + rh - 0.1]);
        if (w > 6) { info.plats.push([-w / 3, 0, 1.1, Hw + rh - 0.1]); info.plats.push([w / 3, 0, 1.1, Hw + rh - 0.1]); }
      } else if (o.style === 'hip') {
        const rh = Math.min(w, d) * 0.45;
        const g = new THREE.ConeGeometry(1, 1, 4, 6);
        g.rotateY(PI / 4);
        gbAdd(gb, put(g, 0, Hw + rh / 2, 0, 0, 0, 0, (w + 0.9) / Math.SQRT2, rh, (d + 0.9) / Math.SQRT2), tileFn, 0.06);
        if (o.chimney) gbAdd(gb, put(new THREE.BoxGeometry(0.6, 1.5, 0.6), w * 0.2, Hw + rh * 0.55, d * 0.1), 0xb0503a, 0.04);
        roofTop = Hw + rh;
        info.plats.push([0, 0, Math.min(w, d) * 0.2, Hw + rh * 0.62]);
      } else if (o.style === 'flat') {
        gbAdd(gb, put(new THREE.BoxGeometry(w + 0.2, 0.26, d + 0.2), 0, Hw + 0.13, 0), 0xe8dcc8, 0.04);
        for (const sd of [-1, 1]) {
          gbAdd(gb, put(new THREE.BoxGeometry(w + 0.2, 0.7, 0.24), 0, Hw + 0.6, sd * (d / 2)), wallFn, 0.04);
          gbAdd(gb, put(new THREE.BoxGeometry(0.24, 0.7, d + 0.2), sd * (w / 2), Hw + 0.6, 0), wallFn, 0.04);
        }
        // parasol et plantes sur le toit-terrasse
        gbAdd(gb, put(new THREE.CylinderGeometry(0.04, 0.04, 2.0, 4), w * 0.15, Hw + 1.2, 0), 0xfdf6ea, 0);
        const um = new THREE.ConeGeometry(1.3, 0.5, 10, 1, true);
        gbAdd(gb, put(um, w * 0.15, Hw + 2.25, 0), faces((x, y, z, nx, ny, nz, c) => c.setHex(Math.floor((Math.atan2(nz, nx) + PI) / (TAU / 10)) % 2 ? 0xffffff : o.roof)), 0.03);
        for (const px of [-w * 0.3, w * 0.35]) {
          gbAdd(gb, put(new THREE.CylinderGeometry(0.3, 0.24, 0.45, 8), px, Hw + 0.5, -d * 0.25), 0xd0603a, 0.02);
          gbAdd(gb, put(new THREE.IcosahedronGeometry(0.42, 1), px, Hw + 0.95, -d * 0.25), 0x5aae44, 0.03, true);
        }
        roofTop = Hw + 0.3;
        info.plats.push([0, 0, Math.min(w, d) / 2 - 0.35, Hw + 0.27]);
      } else {
        const rh = Math.min(w, d) * 0.48;
        const g = new THREE.SphereGeometry(1, 16, 7, 0, TAU, 0, PI / 2);
        gbAdd(gb, put(g, 0, Hw, 0, 0, 0, 0, w / 2 + 0.3, rh, d / 2 + 0.3), tileFn, 0.06);
        gbAdd(gb, put(new THREE.CylinderGeometry(0.06, 0.1, 1.2, 5), 0, Hw + rh + 0.5, 0), 0xffd23f, 0.02);
        gbAdd(gb, put(new THREE.IcosahedronGeometry(0.22, 1), 0, Hw + rh + 1.15, 0), 0xffd23f, 0.02, true);
        roofTop = Hw + rh;
        info.plats.push([0, 0, Math.min(w, d) * 0.2, Hw + rh - 0.15]);
      }
      const L = Math.max(w, d), S = Math.min(w, d);
      const rs = S / 2 * 1.06, off = (L - S) / 2;
      if (off < 0.6) info.solids.push([0, 0, L / 2 * 1.02, Hw]);
      else for (const sd of [-1, 1]) info.solids.push(w >= d ? [sd * off, 0, rs, Hw] : [0, sd * off, rs, Hw]);
    }
    // porte, marche, auvent
    const dz = o.style === 'tower' ? Math.min(w, d) / 2 : d / 2;
    const du = o.style === 'tower' ? 0 : o.doorU;
    gbAdd(gb, put(new THREE.BoxGeometry(1.45, 2.45, 0.12), du, 1.22, dz + 0.02), 0xfdf6ea, 0);
    gbAdd(gb, put(new THREE.BoxGeometry(1.15, 2.2, 0.14), du, 1.1, dz + 0.06), (x, y, z, nx, ny, nz, c) => c.setHex(0x8a5230).multiplyScalar(0.85 + 0.15 * Math.sin((x + z) * 9)), 0);
    gbAdd(gb, put(new THREE.IcosahedronGeometry(0.07, 0), du + 0.38, 1.05, dz + 0.16), 0xffd23f, 0);
    gbAdd(gb, put(new THREE.BoxGeometry(1.8, 0.28, 0.75), du, 0.14, dz + 0.38), 0xc8bca8, 0.03);
    gbAdd(gb, put(new THREE.BoxGeometry(1.9, 0.12, 0.85), du, 2.62, dz + 0.42, 0.22), o.roof, 0.03);
    if (o.shop && o.style !== 'tower') {
      const aw = paintGeo(new THREE.BoxGeometry(w * 0.86, 0.09, 1.55, Math.round(w * 1.2), 1, 1), faces((x, y, z, nx, ny, nz, c) => c.setHex(Math.floor((x + w) * 1.3) % 2 ? 0xffffff : o.shop)));
      place(aw, 0, 2.78, d / 2 + 0.7, 0.36);
      aw.applyMatrix4(Hm);
      gbAdd(gb, aw, null, 0.03);
    }
    info.top = roofTop;
    return info;
  }
  function lampPost(gb, x, y, z) {
    gbAdd(gb, place(new THREE.CylinderGeometry(0.2, 0.26, 0.4, 8), x, y + 0.2, z), 0x3a3550, 0.03);
    gbAdd(gb, place(new THREE.CylinderGeometry(0.06, 0.09, 3.4, 6), x, y + 1.9, z), 0x3a3550, 0.03);
    gbAdd(gb, place(new THREE.CylinderGeometry(0.25, 0.17, 0.52, 6), x, y + 3.82, z), 0xfff2a0, 0.025);
    gbAdd(gb, place(new THREE.ConeGeometry(0.36, 0.36, 6), x, y + 4.26, z), 0x3a3550, 0.03);
  }
  function lighthouse(gb, x, y, z, s) {
    const P = (g, ly) => { g.translate(0, ly, 0); g.scale(s, s, s); g.translate(x, y, z); return g; };
    gbAdd(gb, P(new THREE.CylinderGeometry(2.9, 3.25, 1.2, 16), 0.6), 0xc8bca8, 0.06);
    for (let b = 0; b < 6; b++) {
      const r0 = 2.4 - b * 0.12, r1 = r0 - 0.12;
      gbAdd(gb, P(new THREE.CylinderGeometry(r1, r0, 2.0, 18, 1, true), 2.2 + b * 2.0), b % 2 ? 0xfdf8f0 : 0xf2453a, 0.06);
    }
    gbAdd(gb, P(new THREE.BoxGeometry(1.0, 1.9, 0.5), 2.15).translate(0, 0, 2.3 * s), 0x7a4a2e, 0);
    for (let k = 0; k < 3; k++) { const a = 1.2 + k * 2.1, ly = 5 + k * 3.2, rr = 2.2 - k * 0.3; const g = new THREE.BoxGeometry(0.5, 0.8, 0.3); g.rotateY(a); g.translate(Math.sin(a) * rr, 0, Math.cos(a) * rr); gbAdd(gb, P(g, ly), 0x35589a, 0); }
    gbAdd(gb, P(new THREE.CylinderGeometry(2.65, 2.25, 0.42, 18), 13.4), 0x3a3550, 0.05);
    for (let k = 0; k < 16; k++) { const a = (k / 16) * TAU; const g = new THREE.CylinderGeometry(0.05, 0.05, 0.85, 4); g.translate(Math.cos(a) * 2.45, 0, Math.sin(a) * 2.45); gbAdd(gb, P(g, 14.0), 0x3a3550, 0); }
    const tor = new THREE.TorusGeometry(2.45, 0.07, 4, 28); tor.rotateX(PI / 2);
    gbAdd(gb, P(tor, 14.42), 0x3a3550, 0);
    gbAdd(gb, P(new THREE.CylinderGeometry(1.35, 1.35, 1.9, 12), 14.65), 0xfff2a0, 0.04);
    for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU; const g = new THREE.BoxGeometry(0.12, 1.9, 0.12); g.translate(Math.cos(a) * 1.38, 0, Math.sin(a) * 1.38); gbAdd(gb, P(g, 14.65), 0x3a3550, 0); }
    gbAdd(gb, P(new THREE.SphereGeometry(1.6, 14, 6, 0, TAU, 0, PI / 2), 15.6), 0xe2392e, 0.05);
    gbAdd(gb, P(new THREE.CylinderGeometry(0.05, 0.12, 1.1, 5), 17.6), 0x3a3550, 0.02);
    gbAdd(gb, P(new THREE.IcosahedronGeometry(0.22, 1), 18.2), 0xffd23f, 0.02, true);
  }
  function lighthouseBeam(R, x, y, z, s) {
    const g = new THREE.CylinderGeometry(0.4, 3.6, 60, 12, 1, true);
    g.translate(0, 30.6, 0);
    g.rotateZ(-PI / 2);
    const g2 = g.clone(); g2.rotateY(PI);
    const geo = new THREE.BufferGeometry();
    const a = g.toNonIndexed().attributes.position.array, b = g2.toNonIndexed().attributes.position.array;
    const p = new Float32Array(a.length + b.length); p.set(a); p.set(b, a.length);
    geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
    geo.computeBoundingSphere();
    R.geo(g); R.geo(g2); R.geo(geo);
    const m = new THREE.Mesh(geo, R.mat(new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true })));
    m.position.set(x, y + 14.65 * s, z);
    m.scale.setScalar(s);
    m.userData.noUnderwater = true;
    m.name = 'faisceau';
    return m;
  }
  // petite barque / voilier à quai (statique)
  function boatModel(gb, gbDS, x, y, z, yaw, L, W, col, sail) {
    const Hm = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const g = new THREE.SphereGeometry(1, 14, 5, 0, TAU, PI / 2, PI / 2);
    const P = g.attributes.position.array;
    for (let i = 0; i < P.length; i += 3) {
      const px = P[i], py = P[i + 1], pz = P[i + 2];
      const bow = pz < 0 ? 1 - 0.6 * Math.pow(-pz, 1.7) : 1 - 0.18 * pz * pz;
      P[i] = px * bow * W / 2; P[i + 2] = pz * L / 2; P[i + 1] = 0.45 + py * 0.95 + (pz < 0 ? 0.2 * pz * pz : 0);
    }
    g.applyMatrix4(Hm);
    gbAdd(gb, g, (px, py, pz, nx, ny, nz, c) => c.setHex(py > y + 0.25 ? col : 0xfdf6ea), 0.05, true);
    const d = new THREE.BoxGeometry(W * 0.75, 0.08, L * 0.7);
    place(d, 0, 0.38, 0); d.applyMatrix4(Hm);
    gbAdd(gb, d, 0xc89a62, 0);
    for (const bz of [-L * 0.18, L * 0.15]) { const s = new THREE.BoxGeometry(W * 0.8, 0.08, 0.3); place(s, 0, 0.5, bz); s.applyMatrix4(Hm); gbAdd(gb, s, 0x9a6a40, 0); }
    if (sail) {
      const m = new THREE.CylinderGeometry(0.05, 0.06, 4.2, 5); place(m, 0, 2.5, -L * 0.12); m.applyMatrix4(Hm); gbAdd(gb, m, 0xe8e2d8, 0.02);
      const s = triGeo(0, 1.0, -L * 0.1, 0, 4.4, -L * 0.1, 0, 1.0, L * 0.38); s.applyMatrix4(Hm); gbAdd(gbDS, s, sail, 0);
    }
  }
  function barrel(gb, x, y, z) {
    gbAdd(gb, place(new THREE.CylinderGeometry(0.34, 0.34, 0.85, 10, 7), x, y + 0.42, z), faces((px, py, pz, nx, ny, nz, c) => c.setHex(Math.abs(py - y - 0.42) > 0.24 && Math.abs(py - y - 0.42) < 0.36 && Math.abs(ny) < 0.5 ? 0x4a4560 : 0xa8703e)), 0.03);
  }
  function crate(gb, x, y, z, s, ry) {
    gbAdd(gb, place(new THREE.BoxGeometry(s, s, s, 3, 3, 3), x, y + s / 2, z, 0, ry || 0), faces((px, py, pz, nx, ny, nz, c) => c.setHex((Math.abs(nx) > 0.5 ? Math.floor((pz + py) * 6) : Math.floor((px + py) * 6)) % 2 ? 0xc89a5a : 0xb0804a)), 0.03);
  }
  function stall(gb, x, y, z, yaw, col) {
    const Hm = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const put = (g, a, b, c, rx) => { place(g, a, b, c, rx || 0); g.applyMatrix4(Hm); return g; };
    gbAdd(gb, put(new THREE.BoxGeometry(2.6, 0.9, 1.2), 0, 0.45, 0), 0xb07a48, 0.04);
    for (const sx of [-1.2, 1.2]) for (const sz of [-0.5, 0.5]) gbAdd(gb, put(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 4), sx, 1.2, sz), 0x8a5a36, 0);
    const aw = paintGeo(new THREE.BoxGeometry(3.0, 0.08, 1.9, 10, 1, 1), faces((px, py, pz, nx, ny, nz, c) => c.setHex(Math.floor((px + 3) * 1.6) % 2 ? 0xffffff : col)));
    gbAdd(gb, put(aw, 0, 2.45, 0.15, 0.22), null, 0.03);
    const goods = [0xff8a1a, 0xf0303a, 0x7ad040, 0xffd23f, 0xb050d0];
    for (let k = 0; k < 7; k++) gbAdd(gb, put(new THREE.IcosahedronGeometry(0.16, 1), -1.0 + k * 0.33, 1.02, 0.2 - (k % 2) * 0.3), goods[(k + col) % 5], 0, true);
    crate(gb, x + Math.cos(yaw) * 1.6, y, z - Math.sin(yaw) * 1.6, 0.6, yaw);
  }
  function umbrella(gb, x, y, z, col, seed) {
    gbAdd(gb, place(new THREE.CylinderGeometry(0.045, 0.045, 2.5, 4), x, y + 1.25, z), 0xfdf6ea, 0.02);
    gbAdd(gb, place(new THREE.ConeGeometry(1.9, 0.62, 12, 1, true), x, y + 2.55, z, 0, seed), faces((px, py, pz, nx, ny, nz, c) => c.setHex(Math.floor((Math.atan2(pz - z, px - x) + PI) / (TAU / 12)) % 2 ? 0xffffff : col)), 0.04);
    gbAdd(gb, place(new THREE.CylinderGeometry(0.6, 0.6, 0.07, 10), x, y + 0.75, z), 0xfdf6ea, 0.02);
    gbAdd(gb, place(new THREE.CylinderGeometry(0.06, 0.08, 0.75, 4), x, y + 0.37, z), 0xfdf6ea, 0);
  }
  function bench(gb, x, y, z, yaw) {
    const Hm = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    const put = (g, a, b, c) => { place(g, a, b, c); g.applyMatrix4(Hm); return g; };
    gbAdd(gb, put(new THREE.BoxGeometry(1.9, 0.1, 0.5), 0, 0.48, 0), 0xc0844a, 0.025);
    gbAdd(gb, put(new THREE.BoxGeometry(1.9, 0.45, 0.08), 0, 0.85, -0.24), 0xc0844a, 0.025);
    for (const sx of [-0.8, 0.8]) gbAdd(gb, put(new THREE.BoxGeometry(0.1, 0.48, 0.45), sx, 0.24, 0), 0x3a3550, 0);
  }
  function fountain(gb, x, y, z) {
    const P = (g, ly) => place(g, x, y + ly, z);
    gbAdd(gb, P(new THREE.CylinderGeometry(4.3, 4.6, 0.9, 28), 0.45), 0xd8cfc0, 0.06);
    gbAdd(gb, P(new THREE.CylinderGeometry(4.5, 4.5, 0.2, 28), 0.95), 0xeee6d8, 0.03);
    gbAdd(gb, P(new THREE.CylinderGeometry(3.95, 3.95, 0.1, 28), 0.82), (px, py, pz, nx, ny, nz, c) => c.setHex(Math.sin(Math.hypot(px - x, pz - z) * 3.2) > 0.6 ? 0x9fe6f0 : 0x40bcd8), 0);
    gbAdd(gb, P(new THREE.CylinderGeometry(0.5, 0.68, 1.9, 12), 1.7), 0xd8cfc0, 0.04);
    gbAdd(gb, P(new THREE.CylinderGeometry(1.75, 0.62, 0.55, 18), 2.8), 0xeee6d8, 0.04);
    gbAdd(gb, P(new THREE.CylinderGeometry(1.55, 1.55, 0.06, 18), 3.05), 0x40bcd8, 0);
    gbAdd(gb, P(new THREE.CylinderGeometry(0.16, 0.24, 0.8, 8), 3.4), 0xd8cfc0, 0.02);
    gbAdd(gb, P(new THREE.IcosahedronGeometry(0.3, 1), 3.9), 0xffd23f, 0.02, true);
  }


  // ---------------------------------------------------------------------------
  // Rues pavées : rubans à pavés (couleur par quad), légèrement décollés du sol (polygonOffset)
  // ---------------------------------------------------------------------------
  function pushQuad(gb, a, b, c, d, hex) {
    _kc.setHex(hex);
    const P = [a, c, b, a, d, c];
    for (let k = 0; k < 6; k++) { gb.p.push(P[k][0], P[k][1], P[k][2]); gb.n.push(0, 1, 0); gb.c.push(_kc.r, _kc.g, _kc.b); }
  }
  function roadRibbon(gb, pts, w, heightAt, lift, cols, dirt) {
    const L = [-1, -0.82, -0.3, 0.3, 0.82, 1];
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
      let tx = q.x - o.x, tz = q.z - o.z;
      const l = hypot(tx, tz) || 1; tx /= l; tz /= l;
      const row = L.map((lat) => { const x = p.x - tz * lat * w / 2, z = p.z + tx * lat * w / 2; return [x, heightAt(x, z) + lift, z]; });
      if (prev) for (let j = 0; j < L.length - 1; j++) {
        const edge = j === 0 || j === L.length - 2;
        const hex = edge ? cols[2] : dirt ? (hash3(i, j, 7) < 0.3 ? cols[1] : cols[0]) : ((i + j) % 2 ? cols[0] : cols[1]);
        pushQuad(gb, prev[j], row[j], row[j + 1], prev[j + 1], hex);
      }
      prev = row;
    }
  }

  // ---------------------------------------------------------------------------
  // Village de Karaoun : ruelles qui serpentent depuis la place, maisons variées, marché, port, phare
  // ---------------------------------------------------------------------------
  function buildTown(ctx) {
    const { heightAt, rnd, gb, gbDS, road, tq, atlas, solids, platforms, mask, F, avoid, loop, R, group, extra } = ctx;
    const V = ISLANDS[2], cx = V.cx, cz = V.cz;
    // port : du côté où la boucle du bateau pirate passe le plus loin
    let harA = 0, best = -1;
    for (let a = -PI; a < PI; a += 0.04) {
      const sr = shoreR(V, a);
      const tx = cx + Math.cos(a) * (sr + 28), tz = cz + Math.sin(a) * (sr + 28);
      let md = 1e9;
      for (let i = 0; i < loop.length; i += 2) { const d = hypot(loop[i].x - tx, loop[i].z - tz); if (d < md) md = d; }
      if (md > best) { best = md; harA = a; }
    }
    const padR = (a) => shoreR(V, a) * V.b0 * 0.6;
    const streets = [];
    const radial = (a0, r0, r1, wig, w, seed) => {
      const wps = [];
      const n = Math.max(3, Math.round((r1 - r0) / 16));
      const ca = Math.cos(a0), sa = Math.sin(a0);
      for (let k = 0; k <= n; k++) {
        const tt = k / n, r = lerp(r0, r1, tt);
        const lat = wig * Math.sin(tt * 4.2 + seed) * Math.min(1, tt * 2.5);
        wps.push({ x: cx + ca * r - sa * lat, z: cz + sa * r + ca * lat });
      }
      return { w, pts: smoothPath(wps, 2.0), a0 };
    };
    const harR = shoreR(V, harA) * V.b0 - 3;
    streets.push(radial(harA, 12.5, harR, 8, 6.4, 0.5));
    const offs = [1.25, 2.5, 3.75, 5.0];
    for (let k = 0; k < offs.length; k++) {
      const a = harA + offs[k] + (rnd() - 0.5) * 0.25;
      streets.push(radial(a, 12.5, padR(a) * (0.92 + rnd() * 0.12), 5 + rnd() * 6, 4.8, k * 1.7 + 1));
    }
    {
      const wps = [];
      for (let k = 0; k <= 24; k++) { const a = (k / 24) * TAU; const r = 52 + 6 * Math.sin(a * 3 + 1.1); wps.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r }); }
      streets.push({ w: 4.2, pts: smoothPath(wps, 2.0), ring: true });
    }
    // index des rues (distance au bord de chaussée)
    const RH = new Map(), RC = 8;
    const rkey = (x, z) => ((x / RC) | 0) + ':' + ((z / RC) | 0);
    for (const s of streets) for (const p of s.pts) {
      const k = rkey(p.x - cx + 4000, p.z - cz + 4000);
      let b = RH.get(k); if (!b) RH.set(k, (b = []));
      b.push(p.x, p.z, s.w / 2);
    }
    const roadGap = (x, z) => {
      let best2 = 99;
      const ix = ((x - cx + 4000) / RC) | 0, iz = ((z - cz + 4000) / RC) | 0;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const b = RH.get((ix + dx) + ':' + (iz + dz));
        if (!b) continue;
        for (let i = 0; i < b.length; i += 3) { const d = hypot(b[i] - x, b[i + 1] - z) - b[i + 2]; if (d < best2) best2 = d; }
      }
      return best2;
    };
    // rubans + pavés + masque
    streets.forEach((s, k) => {
      roadRibbon(road, s.pts, s.w, heightAt, 0.07 + k * 0.004, [0xe6d4ae, 0xd6c098, 0xb89a74]);
      stampLine(F.pave, s.pts, s.w / 2, 4, 2);
      for (const p of s.pts) stampMask(mask, p.x, p.z, s.w / 2 + 0.8, 3);
    });
    // place pavée en rosace
    {
      const NA = 40, rings = [0, 3.2, 5.6, 8.5, 11.5, 14.5, 16.0];
      const cols = [0xd89a6a, 0xeedcb8, 0xd6c098, 0xe6d4ae, 0xd6c098, 0xe6d4ae, 0xb89a74];
      const y = (x, z) => heightAt(x, z) + 0.1;
      for (let k = 0; k < rings.length - 1; k++) for (let s = 0; s < NA; s++) {
        const a0 = (s / NA) * TAU, a1 = ((s + 1) / NA) * TAU, r0 = rings[k], r1 = rings[k + 1];
        const P = (r, a) => { const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; return [x, y(x, z), z]; };
        const hex = k === 0 ? cols[0] : (s + k) % 2 ? cols[k] : 0xcbb48c;
        pushQuad(road, P(r0, a0), P(r1, a0), P(r1, a1), P(r0, a1), hex);
      }
      stampMin(F.pave, cx, cz, 16, 4);
      stampMask(mask, cx, cz, 17.5, 3);
    }
    // ---- maisons ----
    const houses = [];
    const free = (x, z, r) => { for (let i = 0; i < houses.length; i++) { const h = houses[i]; if (hypot(h.x - x, h.z - z) < h.r + r) return false; } return true; };
    const footOK = (x, z, yaw, w, d) => {
      const c = Math.cos(yaw), s = Math.sin(yaw);
      let lo = 1e9, hi2 = -1e9;
      for (const [u, v] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2], [0, 0], [0, d / 2], [0, -d / 2]]) {
        const px = x + c * u + s * v, pz = z - s * u + c * v;
        if (roadGap(px, pz) < 0.5) return null;
        const h = heightAt(px, pz);
        if (h < lo) lo = h; if (h > hi2) hi2 = h;
      }
      if (lo < 2.2 || hi2 - lo > 1.2 || hi2 > 7) return null;
      return lo;
    };
    const addHouse = (x, z, yaw, w, d, near) => {
      const r = hypot(w, d) / 2;
      if (!free(x, z, r * 0.86 + 0.5) || avoid(x, z, r + 1.2)) return false;
      const y0 = footOK(x, z, yaw, w, d);
      if (y0 == null) return false;
      const st = rnd();
      const style = st < 0.5 ? 'gable' : st < 0.66 ? 'hip' : st < 0.77 ? 'tower' : st < 0.88 ? 'flat' : 'dome';
      const o = {
        x, y: y0 - 0.05, z, yaw, w: style === 'tower' ? Math.min(w, d) : w, d: style === 'tower' ? Math.min(w, d) : d,
        floors: 1 + (rnd() < 0.62 ? 1 : 0) + (near && rnd() < 0.35 ? 1 : 0), style,
        wall: WALLS[(rnd() * WALLS.length) | 0], roof: ROOFS[(rnd() * ROOFS.length) | 0],
        shutter: rnd() < 0.6 ? SHUT[(rnd() * SHUT.length) | 0] : 0, chimney: rnd() < 0.55,
        shop: near && rnd() < 0.55 ? [0xf0433a, 0x2f9be0, 0x4fc84a, 0xff9a3c, 0xb050d0][(rnd() * 5) | 0] : 0,
        doorU: rnd() < 0.5 ? 0 : (rnd() < 0.5 ? -1 : 1) * w * 0.22, seed: (rnd() * 7) | 0, lo: !ctx.hi,
      };
      const info = house(gb, o);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      for (const q of info.solids) solids.push({ x: x + c * q[0] + s * q[1], z: z - s * q[0] + c * q[1], r: q[2], top: o.y + q[3] - 0.1 });
      for (const q of info.plats) platforms.push({ x: x + c * q[0] + s * q[1], z: z - s * q[0] + c * q[1], r: q[2], y: o.y + q[3] });
      houses.push({ x, z, r });
      stampMask(mask, x, z, r + 0.6, 3);
      return true;
    };
    // le long des rues
    for (const s of streets) {
      const P = s.pts;
      let next = 4 + rnd() * 4, acc = 0;
      for (let i = 1; i < P.length - 1; i++) {
        acc += hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
        if (acc < next) continue;
        const tx = P[i + 1].x - P[i - 1].x, tz = P[i + 1].z - P[i - 1].z, tl = hypot(tx, tz) || 1;
        const nx = -tz / tl, nz = tx / tl;
        let wUsed = 0;
        for (const sd of [-1, 1]) {
          if (rnd() < 0.1) continue;
          const w = (s.ring ? 4.4 : 5.0) + rnd() * 3.2, d = 4.6 + rnd() * 2.4;
          const off = s.w / 2 + 0.8 + d / 2;
          const x = P[i].x + nx * sd * off, z = P[i].z + nz * sd * off;
          const dc = hypot(x - cx, z - cz);
          if (dc < 19) continue;
          if (addHouse(x, z, Math.atan2(-nx * sd, -nz * sd), w, d, dc < 48)) wUsed = Math.max(wUsed, w);
        }
        next = acc + (wUsed || 3) + 0.6 + rnd() * 2.2;
      }
    }
    // autour de la place
    for (let a = 0; a < TAU; a += 0.21) {
      const w = 5 + rnd() * 2.5, d = 5 + rnd() * 2;
      const r = 16.8 + d / 2;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      addHouse(x, z, Math.atan2(-Math.cos(a), -Math.sin(a)), w, d, true);
    }
    // ---- place : fontaine, marché, parasols, bancs, jardinières ----
    const fy = heightAt(cx, cz) + 0.08;
    fountain(gb, cx, fy, cz);
    solids.push({ x: cx, z: cz, r: 4.6, top: fy + 1.2 });
    const startA = streets.filter((s) => !s.ring).map((s) => Math.atan2(s.pts[0].z - cz, s.pts[0].x - cx));
    const clearA = (a, m) => startA.every((b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) > m);
    const awn = [0xf0433a, 0x2f9be0, 0x4fc84a, 0xff9a3c, 0xb050d0, 0xffd23f];
    let ns = 0;
    for (let a = 0.3; a < TAU && ns < 6; a += 0.52) {
      if (!clearA(a, 0.38)) continue;
      const x = cx + Math.cos(a) * 11.4, z = cz + Math.sin(a) * 11.4;
      if (avoid(x, z, 2)) continue;
      stall(gb, x, heightAt(x, z) + 0.08, z, Math.atan2(-Math.cos(a), -Math.sin(a)), awn[ns % awn.length]);
      solids.push({ x, z, r: 1.5, top: heightAt(x, z) + 2.4 });
      if (ns === 0) signPost(gb, tq, atlas, cx + Math.cos(a + 0.22) * 13.6, cz + Math.sin(a + 0.22) * 13.6, heightAt(cx, cz) + 0.08, -Math.cos(a), -Math.sin(a), SIGN['MARCHÉ'], 2.0);
      ns++;
    }
    let nu = 0;
    for (let a = 0.05; a < TAU && nu < 3; a += 1.9) {
      const x = cx + Math.cos(a) * 7.6, z = cz + Math.sin(a) * 7.6;
      if (avoid(x, z, 1.5)) continue;
      umbrella(gb, x, heightAt(x, z) + 0.08, z, awn[(nu + 2) % awn.length], a);
      solids.push({ x, z, r: 0.5, top: heightAt(x, z) + 2.6 });
      nu++;
    }
    for (let k = 0; k < 4; k++) {
      const a = 1.0 + k * (PI / 2);
      const x = cx + Math.cos(a) * 6.6, z = cz + Math.sin(a) * 6.6;
      if (!avoid(x, z, 1)) bench(gb, x, heightAt(x, z) + 0.08, z, Math.atan2(Math.cos(a), Math.sin(a)));
    }
    for (let k = 0; k < 4; k++) {
      const a = 0.2 + k * (PI / 2) + 0.4;
      const x = cx + Math.cos(a) * 14.2, z = cz + Math.sin(a) * 14.2;
      if (!clearA(a, 0.25) || avoid(x, z, 2)) continue;
      const y = heightAt(x, z) + 0.08;
      gbAdd(gb, place(new THREE.CylinderGeometry(1.25, 1.35, 0.6, 14), x, y + 0.3, z), 0xcfc4b2, 0.04);
      extra.push({ k: k % 2 ? 'lolli' : 'blossom', x, z, y: y + 0.6, s: 0.72, yaw: a });
      extra.push({ k: 'flowers', x: x + 0.6, z, y: y + 0.6, s: 1.1, yaw: a });
      extra.push({ k: 'flowers', x: x - 0.5, z: z + 0.4, y: y + 0.6, s: 1.0, yaw: a + 1 });
      solids.push({ x, z, r: 1.35, top: y + 0.6 });
    }
    // lampadaires
    for (const s of streets) {
      const P = s.pts;
      let sd = 1, acc = 0, next = 6;
      for (let i = 1; i < P.length - 1; i++) {
        acc += hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
        if (acc < next) continue;
        next = acc + 15;
        const tx = P[i + 1].x - P[i - 1].x, tz = P[i + 1].z - P[i - 1].z, tl = hypot(tx, tz) || 1;
        const x = P[i].x - (tz / tl) * sd * (s.w / 2 + 0.5), z = P[i].z + (tx / tl) * sd * (s.w / 2 + 0.5);
        sd = -sd;
        if (!free(x, z, 0.4) || avoid(x, z, 1) || hypot(x - cx, z - cz) < 18) continue;
        const y = heightAt(x, z);
        lampPost(gb, x, y, z);
        solids.push({ x, z, r: 0.22, top: y + 4.3 });
        stampMask(mask, x, z, 1.2, 1);
      }
    }
    for (let k = 0; k < 6; k++) {
      const a = 0.55 + k * (TAU / 6);
      if (!clearA(a, 0.2)) continue;
      const x = cx + Math.cos(a) * 15.6, z = cz + Math.sin(a) * 15.6;
      if (avoid(x, z, 1)) continue;
      lampPost(gb, x, heightAt(x, z), z);
      solids.push({ x, z, r: 0.22, top: heightAt(x, z) + 4.3 });
    }
    // ---- port : jetée sur pilotis, barques, phare sur son rocher ----
    const E = streets[0].pts[streets[0].pts.length - 1];
    const hx = Math.cos(harA), hz = Math.sin(harA), px2 = -hz, pz2 = hx;
    const sEnd = shoreR(V, harA) + 24 - hypot(E.x - cx, E.z - cz);
    const yD = Math.max(1.9, heightAt(E.x, E.z) + 0.02);
    const Hm = new THREE.Matrix4().makeBasis(new V3(hz, 0, -hx), new V3(0, 1, 0), new V3(hx, 0, hz)).setPosition(E.x, 0, E.z);
    const put = (g, a, b, c, rx, ry) => { place(g, a, b, c, rx || 0, ry || 0); g.applyMatrix4(Hm); return g; };
    let kk = 0;
    for (let s = 0.4; s < sEnd; s += 0.88, kk++) gbAdd(gb, put(new THREE.BoxGeometry(3.6, 0.14, 0.8), 0, yD - 0.07, s), kk % 2 ? 0xd0a066 : 0xb8864e, 0);
    for (const sd of [-1, 1]) gbAdd(gb, put(new THREE.BoxGeometry(0.22, 0.3, sEnd + 0.4), sd * 1.75, yD - 0.22, sEnd / 2), 0x8a5a36, 0.03);
    for (let s = 1.5; s <= sEnd + 4.5; s += 3.4) for (const sd of [-1, 1]) {
      const wide = s > sEnd - 0.5;
      const xx = sd * (wide ? 4.4 : 1.75);
      const g = new THREE.CylinderGeometry(0.17, 0.2, yD + 4, 6);
      gbAdd(gb, put(g, xx, (yD - 4) / 2 + 0.05, s), (x, y, z, nx, ny, nz, c) => c.setHex(y < 0.3 ? 0x4a3a2a : 0x7a4e2e), 0.03);
    }
    // tête de jetée en T
    for (let k = 0; k < 7; k++) gbAdd(gb, put(new THREE.BoxGeometry(9.2, 0.14, 0.82), 0, yD - 0.07, sEnd + 0.45 + k * 0.86), k % 2 ? 0xd0a066 : 0xb8864e, 0);
    for (const sd of [-1, 1]) {
      gbAdd(gb, put(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 8), sd * 4.2, yD + 0.25, sEnd + 0.6), 0x3a3550, 0.03);
      const lx = sd * 4.2, lz = sEnd + 5.4;
      _v.set(lx, 0, lz).applyMatrix4(Hm);
      lampPost(gb, _v.x, yD, _v.z);
    }
    {
      _v.set(-1.6, 0, sEnd * 0.55).applyMatrix4(Hm);
      gbAdd(gb, place(new THREE.CylinderGeometry(0.07, 0.07, 1.6, 5), _v.x, yD + 0.8, _v.z), 0xfdf6ea, 0.02);
      const tor = new THREE.TorusGeometry(0.42, 0.13, 6, 14);
      tor.rotateY(harA + PI / 2);
      tor.translate(_v.x, yD + 1.2, _v.z);
      const bx = _v.x, bz = _v.z;
      gbAdd(gb, tor, faces((x, y, z, nx, ny, nz, c) => c.setHex(Math.floor((Math.atan2(y - yD - 1.2, (x - bx) * Math.cos(harA) + (z - bz) * Math.sin(harA)) + PI) / (PI / 4)) % 2 ? 0xffffff : 0xf0433a)), 0.03);
    }
    for (let s = 0; s <= sEnd + 5; s += 2.2) {
      _v.set(0, 0, Math.min(s, sEnd + 1)).applyMatrix4(Hm);
      platforms.push({ x: _v.x, z: _v.z, r: 1.95, y: yD + 0.07 });
      if (heightAt(_v.x, _v.z) < 0.4) solids.push({ x: _v.x, z: _v.z, r: 2.0, top: yD });
    }
    for (const u of [-2.4, 2.4]) for (const v of [1.6, 4.4]) {
      _v.set(u, 0, sEnd + v).applyMatrix4(Hm);
      platforms.push({ x: _v.x, z: _v.z, r: 2.35, y: yD + 0.07 });
      solids.push({ x: _v.x, z: _v.z, r: 2.4, top: yD });
    }
    // barques à quai
    const bo = [[-7.0, sEnd + 2.5, 0xf0433a, 0], [7.2, sEnd + 1.2, 0x2f9be0, 0xfff6e0], [-3.4, sEnd - 9, 0x4fc84a, 0]];
    for (const b of bo) {
      _v.set(b[0], 0, b[1]).applyMatrix4(Hm);
      boatModel(gb, gbDS, _v.x, 0.05, _v.z, harA + PI / 2 + 0.08, b[3] ? 5.2 : 3.8, b[3] ? 1.9 : 1.5, b[2], b[3]);
      solids.push({ x: _v.x, z: _v.z, r: 2.2, top: 0.9 });
    }
    // barils, caisses, panneau d'entrée
    for (let k = 0; k < 5; k++) {
      const u = (k % 2 ? 1 : -1) * (2.8 + (k % 3) * 0.5), v = -2.5 - k * 1.1;
      _v.set(u, 0, v).applyMatrix4(Hm);
      if (avoid(_v.x, _v.z, 0.8)) continue;
      const y = heightAt(_v.x, _v.z);
      if (k % 2) barrel(gb, _v.x, y, _v.z); else crate(gb, _v.x, y, _v.z, 0.75, harA + k);
      solids.push({ x: _v.x, z: _v.z, r: 0.45, top: y + 0.85 });
    }
    _v.set(3.6, 0, -1.0).applyMatrix4(Hm);
    signPost(gb, tq, atlas, _v.x, _v.z, heightAt(_v.x, _v.z), hx, hz, SIGN['VILLE DE KARAOUN'], 3.4);
    _v.set(-2.6, 0, sEnd + 5.8).applyMatrix4(Hm);
    signPost(gb, tq, atlas, _v.x, _v.z, yD, hx, hz, SIGN.PORT, 1.8);
    // phare de la ville sur son rocher (à côté de la jetée, hors du chemin du galion)
    let lhx = 0, lhz = 0, lbest = -1;
    for (const sd of [-1, 1]) {
      _v.set(sd * 17, 0, sEnd - 6).applyMatrix4(Hm);
      let md = 1e9;
      for (let i = 0; i < loop.length; i += 2) md = Math.min(md, hypot(loop[i].x - _v.x, loop[i].z - _v.z));
      if (md > lbest) { lbest = md; lhx = _v.x; lhz = _v.z; }
    }
    const rockC1 = new THREE.Color(0x8e877e), rockC2 = new THREE.Color(0xc9c0b0);
    const rockFn = (x, y, z, nx, ny, nz, o) => o.copy(rockC1).lerp(rockC2, smooth(-0.4, 0.7, ny * 0.7 + nx * 0.3));
    blob(gb, [lhx, -1.6, lhz], [6.2, 3.5, 5.6], 0, 0, 0.2, 0.08, 1, 21, rockFn);
    blob(gb, [lhx + 3.5, -1.2, lhz - 2.5], [3.4, 2.4, 3.0], 0, 0, 0.25, 0.06, 1, 22, rockFn);
    gbAdd(gb, place(new THREE.CylinderGeometry(3.3, 3.6, 0.6, 16), lhx, 1.55, lhz), 0xc8bca8, 0.05);
    lighthouse(gb, lhx, 1.8, lhz, 1.0);
    solids.push({ x: lhx, z: lhz, r: 6.0, top: 2.0 });
    solids.push({ x: lhx, z: lhz, r: 3.0, top: 1.8 + 13.2 });
    platforms.push({ x: lhx, z: lhz, r: 3.3, y: 1.85 });
    platforms.push({ x: lhx, z: lhz, r: 2.4, y: 1.8 + 13.62 });
    const beams = [lighthouseBeam(R, lhx, 1.8, lhz, 1.0)];
    group.add(beams[0]);
    return { beams, harA, streets, houses: houses.length, port: { x: E.x, z: E.z, y: yD, hx, hz, sEnd } };
  }

  // ---------------------------------------------------------------------------
  // Hameau de pêcheurs + plage d'accueil (cabines, château de sable, barques)
  // ---------------------------------------------------------------------------
  function buildHamlet(ctx) {
    const { heightAt, rnd, gb, gbDS, tq, atlas, solids, platforms, mask, avoid, F, spawns } = ctx;
    const A = ISLANDS[0];
    let n = 0;
    const placed = [];
    for (let k = 0; k < 8; k++) {
      const a = -0.72 + k * 0.19 + (rnd() - 0.5) * 0.05, r = A.R * (0.4 + (k % 2) * 0.05);
      const x = A.cx + Math.cos(a) * r, z = A.cz + Math.sin(a) * r;
      const w = 4.6 + rnd() * 1.8, d = 4.4 + rnd() * 1.2, rad = hypot(w, d) / 2;
      if (avoid(x, z, rad + 1.5) || F.water[cellOf(x, z)] < rad + 2) continue;
      if (placed.some((p) => hypot(p.x - x, p.z - z) < p.r + rad + 1.2)) continue;
      const yaw = Math.atan2(Math.cos(a), Math.sin(a));
      const c = Math.cos(yaw), s = Math.sin(yaw);
      let lo = 1e9, hi2 = -1e9;
      for (const [u, v] of [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) { const h = heightAt(x + c * u + s * v, z - s * u + c * v); lo = Math.min(lo, h); hi2 = Math.max(hi2, h); }
      if (lo < 1.9 || hi2 - lo > 1.4) continue;
      const o = { x, y: lo - 0.05, z, yaw, w, d, floors: rnd() < 0.3 ? 2 : 1, style: rnd() < 0.75 ? 'gable' : 'hip',
        wall: [0xfafafa, 0xfff1d6, 0x9fd8ff, 0xffd76a, 0xffa8b8][(rnd() * 5) | 0], roof: [0x3e6fd0, 0xe2543e, 0x2fa8a0, 0xf07a3a][(rnd() * 4) | 0],
        shutter: [0x3a7fd8, 0x3ea84a, 0xe24a3a][(rnd() * 3) | 0], chimney: rnd() < 0.6, shop: 0, doorU: 0, seed: k, lo: !ctx.hi };
      const info = house(gb, o);
      for (const q of info.solids) solids.push({ x: x + c * q[0] + s * q[1], z: z - s * q[0] + c * q[1], r: q[2], top: o.y + q[3] - 0.1 });
      for (const q of info.plats) platforms.push({ x: x + c * q[0] + s * q[1], z: z - s * q[0] + c * q[1], r: q[2], y: o.y + q[3] });
      placed.push({ x, z, r: rad });
      stampMask(mask, x, z, rad + 0.6, 3);
      n++;
    }
    // puits au centre du hameau
    {
      const a = -0.05, r = A.R * 0.33;
      const x = A.cx + Math.cos(a) * r, z = A.cz + Math.sin(a) * r;
      if (!avoid(x, z, 2.5)) {
        const y = heightAt(x, z);
        gbAdd(gb, place(new THREE.CylinderGeometry(1.0, 1.1, 0.9, 12, 3), x, y + 0.45, z), faces((px, py, pz, nx, ny, nz, cc) => cc.setHex(Math.abs(Math.floor(py * 3.3) + Math.floor(Math.atan2(pz - z, px - x) * 1.9)) % 2 ? 0xc8bca8 : 0xb0a490)), 0.04);
        for (const sd of [-1, 1]) gbAdd(gb, place(new THREE.BoxGeometry(0.14, 1.9, 0.14), x + sd * 0.9, y + 1.4, z), 0x7a4e2e, 0.02);
        gbAdd(gb, place(new THREE.ConeGeometry(1.5, 0.9, 4), x, y + 2.75, z, 0, PI / 4), 0xe2543e, 0.04);
        gbAdd(gb, place(new THREE.CylinderGeometry(0.22, 0.18, 0.3, 8), x, y + 1.5, z), 0x9a6a40, 0.02);
        solids.push({ x, z, r: 1.15, top: y + 0.9 });
        stampMask(mask, x, z, 2.5, 3);
      }
    }
    // plage du joueur : cabines rayées, château de sable, barques tirées sur le sable
    const P = spawns.player;
    const ox = P.x - A.cx, oz = P.z - A.cz, ol = hypot(ox, oz) || 1;
    const ux = ox / ol, uz = oz / ol, vx = -uz, vz = ux;
    const cab = [0xf0433a, 0x2f9be0, 0x4fc84a, 0xffd23f];
    for (let k = 0; k < 4; k++) {
      const lat = -24 + k * 4.2 + (k > 1 ? 30 : 0);
      for (let back = 10; back < 40; back += 2) {
        const x = P.x - ux * back + vx * lat, z = P.z - uz * back + vz * lat;
        const h = heightAt(x, z);
        if (h < 1.6) continue;
        if (avoid(x, z, 1.8) || F.water[cellOf(x, z)] < 3) break;
        const yaw = Math.atan2(ux, uz);
        const Hm = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, h - 0.1, z);
        const box = paintGeo(new THREE.BoxGeometry(1.7, 2.3, 1.7, 6, 1, 6), faces((px, py, pz, nx, ny, nz, c) => c.setHex(Math.floor((Math.abs(nx) > 0.5 ? pz : px) * 3.5 + 10) % 2 ? 0xffffff : cab[k])));
        place(box, 0, 1.15, 0); box.applyMatrix4(Hm); gbAdd(gb, box, null, 0.04);
        const rf = new THREE.ConeGeometry(1.45, 0.8, 4); rf.rotateY(PI / 4); rf.translate(0, 2.7, 0); rf.applyMatrix4(Hm); gbAdd(gb, rf, cab[k], 0.04);
        const dr = new THREE.BoxGeometry(0.8, 1.6, 0.06); dr.translate(0, 0.85, 0.86); dr.applyMatrix4(Hm); gbAdd(gb, dr, 0x3a3550, 0);
        solids.push({ x, z, r: 1.2, top: h + 2.2 });
        platforms.push({ x, z, r: 0.9, y: h + 2.75 });
        stampMask(mask, x, z, 1.8, 3);
        break;
      }
    }
    // château de sable
    {
      const x = P.x - ux * 6 + vx * 7, z = P.z - uz * 6 + vz * 7;
      if (!avoid(x, z, 1.6)) {
        const y = heightAt(x, z) - 0.05;
        const sandC = 0xe8bc6a;
        gbAdd(gb, place(new THREE.CylinderGeometry(1.1, 1.35, 0.55, 12), x, y + 0.27, z), sandC, 0.03);
        for (let k = 0; k < 4; k++) {
          const a = k * (PI / 2) + 0.4, tx = x + Math.cos(a) * 0.95, tz = z + Math.sin(a) * 0.95;
          gbAdd(gb, place(new THREE.CylinderGeometry(0.3, 0.34, 0.75, 8), tx, y + 0.65, tz), sandC, 0.025);
          gbAdd(gb, place(new THREE.ConeGeometry(0.36, 0.4, 8), tx, y + 1.22, tz), 0xf0c878, 0.025);
        }
        gbAdd(gb, place(new THREE.CylinderGeometry(0.5, 0.55, 1.0, 10), x, y + 1.0, z), sandC, 0.03);
        gbAdd(gb, place(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 3), x, y + 1.9, z), 0xfdf6ea, 0);
        const f = triGeo(x, y + 2.3, z, x, y + 2.0, z, x + 0.42, y + 2.15, z + 0.1);
        gbAdd(gbDS, f, 0xf0433a, 0);
        gbAdd(gb, place(new THREE.CylinderGeometry(0.2, 0.15, 0.32, 8), x + 1.8, y + 0.16, z + 0.5), 0x2f9be0, 0.02);
        solids.push({ x, z, r: 1.3, top: y + 0.5 });
      }
    }
    for (let k = 0; k < 2; k++) {
      const x = P.x - ux * (3 + k * 2) + vx * (-14 - k * 5), z = P.z - uz * (3 + k * 2) + vz * (-14 - k * 5);
      if (avoid(x, z, 2.2)) continue;
      boatModel(gb, gbDS, x, heightAt(x, z) - 0.3, z, Math.atan2(ux, uz) + 0.3 + k * 0.5, 3.6, 1.45, k ? 0x2f9be0 : 0xffd23f, 0);
      solids.push({ x, z, r: 1.5, top: heightAt(x, z) + 0.6 });
    }
    // panneau de bienvenue
    {
      const x = P.x - ux * 9 + vx * 3.5, z = P.z - uz * 9 + vz * 3.5;
      if (!avoid(x, z, 1.2)) signPost(gb, tq, atlas, x, z, heightAt(x, z), ux, uz, SIGN['PLAGE D’ACCUEIL'], 3.0);
    }
    return n;
  }


  // ---------------------------------------------------------------------------
  // Galion pirate toon (proue vers −z local, ligne de flottaison y = 0)
  // ---------------------------------------------------------------------------
  function shipAtlas(R) {
    const S = 512, cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const g = cv.getContext('2d');
    const cell = (cx, cy, fn) => { g.save(); g.translate(cx * 256, cy * 256); fn(); g.restore(); };
    const canvasSail = () => {
      g.fillStyle = '#f6ecd2'; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = 'rgba(160,130,90,0.55)'; g.lineWidth = 3;
      for (let k = 1; k < 5; k++) { g.beginPath(); g.moveTo(k * 51, 0); g.lineTo(k * 51, 256); g.stroke(); }
      g.fillStyle = '#e8d6b0'; g.fillRect(150, 160, 44, 38);
      g.strokeStyle = 'rgba(120,90,60,0.7)'; g.setLineDash([5, 5]); g.strokeRect(150, 160, 44, 38); g.setLineDash([]);
      g.strokeStyle = '#b89a6a'; g.lineWidth = 8; g.strokeRect(4, 4, 248, 248);
    };
    const skull = (cx, cy, s, bone, eye) => {
      g.strokeStyle = bone; g.lineCap = 'round'; g.lineWidth = 16 * s;
      g.beginPath(); g.moveTo(cx - 60 * s, cy + 25 * s); g.lineTo(cx + 60 * s, cy + 85 * s); g.moveTo(cx + 60 * s, cy + 25 * s); g.lineTo(cx - 60 * s, cy + 85 * s); g.stroke();
      g.fillStyle = bone;
      for (const [x, y] of [[-60, 25], [60, 85], [60, 25], [-60, 85]]) { g.beginPath(); g.arc(cx + x * s, cy + y * s, 12 * s, 0, TAU); g.fill(); }
      g.beginPath(); g.arc(cx, cy, 48 * s, 0, TAU); g.fill();
      g.fillRect(cx - 28 * s, cy + 22 * s, 56 * s, 30 * s);
      g.fillStyle = eye;
      g.beginPath(); g.arc(cx - 18 * s, cy - 6 * s, 13 * s, 0, TAU); g.arc(cx + 18 * s, cy - 6 * s, 13 * s, 0, TAU); g.fill();
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(cx - 14 * s, cy - 10 * s, 4 * s, 0, TAU); g.arc(cx + 22 * s, cy - 10 * s, 4 * s, 0, TAU); g.fill();
      g.fillStyle = eye;
      g.beginPath(); g.moveTo(cx, cy + 4 * s); g.lineTo(cx - 7 * s, cy + 16 * s); g.lineTo(cx + 7 * s, cy + 16 * s); g.fill();
      g.strokeStyle = eye; g.lineWidth = 5 * s;
      g.beginPath(); g.arc(cx, cy + 18 * s, 20 * s, 0.15 * PI, 0.85 * PI); g.stroke();
      for (const x of [-10, 0, 10]) { g.beginPath(); g.moveTo(cx + x * s, cy + 34 * s); g.lineTo(cx + x * s, cy + 50 * s); g.stroke(); }
    };
    cell(0, 0, canvasSail);
    cell(1, 0, () => { canvasSail(); skull(128, 100, 1.0, '#2a2236', '#f6ecd2'); });
    cell(0, 1, () => {
      for (let k = 0; k < 8; k++) { g.fillStyle = k % 2 ? '#fdf6ea' : '#e2392e'; g.fillRect(k * 32, 0, 32, 256); }
      g.strokeStyle = '#b89a6a'; g.lineWidth = 8; g.strokeRect(4, 4, 248, 248);
    });
    cell(1, 1, () => { g.fillStyle = '#1d1a2e'; g.fillRect(0, 0, 256, 256); skull(128, 92, 0.95, '#ffffff', '#1d1a2e'); });
    const tex = R.tex(new THREE.CanvasTexture(cv));
    tex.anisotropy = 4;
    return tex;
  }
  const SAIL_GLSL = `#include <begin_vertex>
    {
      float fl = aWave.w;
      float s = fl > 0.001 ? sin(uSwT * 7.0 - fl * 2.6) * fl : (0.75 + 0.25 * sin(uSwT * 1.7 + position.y * 0.3));
      transformed += aWave.xyz * s;
    }`;
  function buildGalleon(R, M, U) {
    const g = new THREE.Group();
    g.name = 'pirate';
    const gb = GB();
    const L = 13.0, z0 = -6.5;
    const wAt = (t) => 2.35 * (t < 0.58 ? Math.pow(Math.sin((PI / 2) * (t / 0.58)), 0.72) : 1 - 0.3 * Math.pow((t - 0.58) / 0.42, 2));
    const yDeck = (t) => 1.75 + 1.0 * Math.pow(Math.max(0, 1 - t / 0.24), 2) + 1.35 * Math.pow(Math.max(0, (t - 0.7) / 0.3), 1.6);
    const yKeel = (t) => -1.25 * Math.pow(Math.sin(PI * (0.04 + 0.92 * t)), 0.45);
    // coque : grille (longueur × section en U)
    const NZ = 26, NP = 14;
    const pos = [], col = [];
    const C = new THREE.Color();
    const hullCol = (y, t, out) => {
      const yd = yDeck(t);
      if (y < 0.12) out.setHex(0x8a2a2e);
      else if (y > yd - 0.12) out.setHex(0x4a2a1a);
      else if (y > yd - 0.85) out.setHex(0xe8b040);
      else if (y > yd - 1.05) out.setHex(0x4a2a1a);
      else out.setHex(Math.floor(y * 3.1) % 2 ? 0x744428 : 0x5e341e);
      return out;
    };
    const ring = [];
    for (let i = 0; i <= NZ; i++) {
      const t = i / NZ, w = wAt(t), yd = yDeck(t), yk = yKeel(t);
      const row = [];
      for (let j = 0; j <= NP; j++) {
        const ph = (j / NP) * PI;
        const sn = Math.sin(ph);
        row.push([-w * Math.cos(ph) * (1 - 0.1 * Math.pow(1 - sn, 3)), yd - (yd - yk) * Math.pow(sn, 0.62), z0 + L * t]);
      }
      ring.push(row);
    }
    for (let i = 0; i < NZ; i++) for (let j = 0; j < NP; j++) {
      const a = ring[i][j], b = ring[i][j + 1], c = ring[i + 1][j], d = ring[i + 1][j + 1];
      pos.push(...a, ...b, ...c, ...b, ...d, ...c);
      for (const tr of [[a, b, c], [b, d, c]]) {
        const yc = (tr[0][1] + tr[1][1] + tr[2][1]) / 3, tc = ((tr[0][2] + tr[1][2] + tr[2][2]) / 3 - z0) / L;
        hullCol(yc, tc, C);
        for (let k = 0; k < 3; k++) col.push(C.r, C.g, C.b);
      }
    }
    {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      hg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      gbAdd(gb, hg, null, 0.07, true);
    }
    // tableau arrière (fermeture plate) + bastingage intérieur rouge + pont
    {
      const last = ring[NZ], cxz = last.reduce((s, p) => s + p[1], 0) / last.length;
      const tp = [];
      for (let j = 0; j < NP; j++) tp.push(0, cxz, z0 + L, ...last[j], ...last[j + 1]);
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
      gbAdd(gb, tg, (x, y, z, nx, ny, nz, o) => hullCol(y, 1, o), 0.05);
    }
    const deckP = [], deckC = [];
    for (let i = 0; i < NZ; i++) {
      const t0 = i / NZ, t1 = (i + 1) / NZ;
      const y0 = yDeck(t0) - 0.55, y1 = yDeck(t1) - 0.55, w0 = wAt(t0) * 0.96, w1 = wAt(t1) * 0.96;
      const za = z0 + L * t0, zb = z0 + L * t1;
      deckP.push(-w0, y0, za, -w1, y1, zb, w1, y1, zb, -w0, y0, za, w1, y1, zb, w0, y0, za);
      for (let k = 0; k < 6; k++) { C.setHex(i % 2 ? 0xd2a46a : 0xc0905a); deckC.push(C.r, C.g, C.b); }
      for (const sd of [-1, 1]) {
        const xa = sd * w0, xb = sd * w1;
        const q = sd < 0 ? [xa, y0, za, xa, yDeck(t0), za, xb, yDeck(t1), zb, xa, y0, za, xb, yDeck(t1), zb, xb, y1, zb]
          : [xa, y0, za, xb, y1, zb, xb, yDeck(t1), zb, xa, y0, za, xb, yDeck(t1), zb, xa, yDeck(t0), za];
        deckP.push(...q);
        for (let k = 0; k < 6; k++) { C.setHex(0xb8302a); deckC.push(C.r, C.g, C.b); }
      }
    }
    {
      const dg = new THREE.BufferGeometry();
      dg.setAttribute('position', new THREE.Float32BufferAttribute(deckP, 3));
      dg.setAttribute('color', new THREE.Float32BufferAttribute(deckC, 3));
      gbAdd(gb, dg, null, 0, false);
    }
    const tOf = (z) => clamp((z - z0) / L, 0, 1);
    // château arrière (cabine du capitaine) avec fenêtres dorées
    {
      const zA = 2.9, zB = 6.35, w = wAt(tOf(4.6)) * 0.86, y0 = yDeck(tOf(zA)) - 0.55;
      gbAdd(gb, place(new THREE.BoxGeometry(w * 2, 1.5, zB - zA), 0, y0 + 0.75, (zA + zB) / 2), (x, y, z, nx, ny, nz, o) => o.setHex(y > y0 + 1.25 ? 0xe8b040 : 0x8a5230), 0.05);
      gbAdd(gb, place(new THREE.BoxGeometry(w * 2 + 0.3, 0.16, zB - zA + 0.3), 0, y0 + 1.58, (zA + zB) / 2), 0x4a2a1a, 0.03);
      for (let k = -1; k <= 1; k++) {
        gbAdd(gb, place(new THREE.BoxGeometry(0.7, 0.7, 0.1), k * 1.1, y0 + 0.75, zB + 0.02), 0xe8b040, 0);
        gbAdd(gb, place(new THREE.BoxGeometry(0.52, 0.52, 0.12), k * 1.1, y0 + 0.75, zB + 0.04), 0xffe27a, 0);
      }
      for (const sd of [-1, 1]) for (let k = 0; k < 2; k++) gbAdd(gb, place(new THREE.BoxGeometry(0.1, 0.5, 0.6), sd * (w + 0.02), y0 + 0.78, zA + 0.9 + k * 1.4), 0xffe27a, 0);
      for (let k = 0; k < 9; k++) { const x = -w + (k / 8) * w * 2; gbAdd(gb, place(new THREE.CylinderGeometry(0.06, 0.06, 0.55, 5), x, y0 + 1.9, zB - 0.1), 0xe8b040, 0); }
      gbAdd(gb, place(new THREE.BoxGeometry(w * 2, 0.12, 0.14), 0, y0 + 2.18, zB - 0.1), 0xe8b040, 0.02);
      // lanterne de poupe
      gbAdd(gb, place(new THREE.CylinderGeometry(0.05, 0.05, 1.2, 4), 0, y0 + 2.2, zB + 0.2), 0x3a3550, 0);
      gbAdd(gb, place(new THREE.CylinderGeometry(0.28, 0.2, 0.55, 6), 0, y0 + 2.95, zB + 0.2), 0xffe27a, 0.03);
      gbAdd(gb, place(new THREE.ConeGeometry(0.34, 0.35, 6), 0, y0 + 3.4, zB + 0.2), 0x3a3550, 0.02);
      // barre à roue
      const wh = new THREE.TorusGeometry(0.48, 0.06, 5, 16);
      gbAdd(gb, place(wh, 0, y0 + 2.45, zA + 0.45), 0x8a5230, 0.02);
      for (let k = 0; k < 4; k++) gbAdd(gb, place(new THREE.BoxGeometry(1.2, 0.06, 0.06), 0, y0 + 2.45, zA + 0.45, 0, 0, k * PI / 4), 0x8a5230, 0);
      gbAdd(gb, place(new THREE.BoxGeometry(0.16, 0.9, 0.16), 0, y0 + 1.95, zA + 0.5), 0x5e341e, 0);
    }
    // gaillard d'avant (garde-corps)
    for (let k = 0; k < 7; k++) {
      const z = -6.0 + k * 0.42, t = tOf(z), w = wAt(t) * 0.92;
      for (const sd of [-1, 1]) gbAdd(gb, place(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 4), sd * w, yDeck(t) + 0.2, z), 0xe8b040, 0);
    }
    // sabords + canons, hublots
    for (const sd of [-1, 1]) {
      for (const z of [-2.8, -1.0, 0.8, 2.4]) {
        const t = tOf(z), w = wAt(t), y = yDeck(t) - 0.48;
        gbAdd(gb, place(new THREE.BoxGeometry(0.1, 0.48, 0.58), sd * (w + 0.0), y, z), 0x2a2230, 0);
        const cn = new THREE.CylinderGeometry(0.11, 0.15, 0.75, 8);
        cn.rotateZ(PI / 2);
        gbAdd(gb, place(cn, sd * (w + 0.22), y, z), 0x2e2e3a, 0.025);
        gbAdd(gb, place(new THREE.TorusGeometry(0.12, 0.035, 4, 8), sd * (w + 0.6), y, z, 0, PI / 2, 0), 0x2e2e3a, 0);
      }
      for (const z of [-1.9, -0.1, 1.6, 3.6]) {
        const t = tOf(z), w = wAt(t), y = yDeck(t) - 1.25;
        gbAdd(gb, place(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10), sd * (w - 0.04), y, z, 0, 0, PI / 2), 0xe8b040, 0);
        gbAdd(gb, place(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 10), sd * (w - 0.02), y, z, 0, 0, PI / 2), 0x35589a, 0);
      }
    }
    // mâts, vergues, hune, beaupré
    const masts = [{ z: -3.0, h: 10.8, yards: [[4.6, 5.6], [8.2, 4.3]] }, { z: 0.3, h: 12.8, yards: [[4.9, 6.6], [9.0, 5.0]] }, { z: 3.6, h: 9.0, yards: [[5.6, 3.8]] }];
    for (const m of masts) {
      const yb = yDeck(tOf(m.z)) - 0.55;
      gbAdd(gb, place(new THREE.CylinderGeometry(0.13, 0.2, m.h, 7), 0, yb + m.h / 2, m.z), 0xa8703e, 0.03);
      for (const [y, w] of m.yards) {
        const yd = new THREE.CylinderGeometry(0.08, 0.08, w, 6); yd.rotateZ(PI / 2);
        gbAdd(gb, place(yd, 0, yb + y, m.z - 0.18), 0x8a5a36, 0.025);
      }
      m.yb = yb;
    }
    gbAdd(gb, place(new THREE.CylinderGeometry(0.035, 0.035, 1.8, 4), 0, masts[1].yb + masts[1].h + 0.3, masts[1].z), 0x3a3550, 0);
    {
      const m = masts[1], y = m.yb + 10.4;
      gbAdd(gb, place(new THREE.CylinderGeometry(0.75, 0.55, 0.6, 12, 1, true), 0, y, m.z), 0x8a5230, 0.03);
      gbAdd(gb, place(new THREE.CylinderGeometry(0.56, 0.56, 0.08, 12), 0, y - 0.25, m.z), 0x6b3d24, 0);
      // perroquet sur la hune
      gbAdd(gb, place(new THREE.IcosahedronGeometry(0.2, 1), 0.62, y + 0.5, m.z, 0, 0, 0, 1, 1.3, 1), 0xf0303a, 0.02, true);
      gbAdd(gb, place(new THREE.IcosahedronGeometry(0.15, 1), 0.62, y + 0.85, m.z - 0.04), 0xf0303a, 0.02, true);
      gbAdd(gb, place(new THREE.ConeGeometry(0.06, 0.16, 5), 0.62, y + 0.82, m.z - 0.2, -PI / 2), 0xffd23f, 0);
      gbAdd(gb, place(new THREE.IcosahedronGeometry(0.12, 1), 0.66, y + 0.42, m.z + 0.08, 0, 0, 0, 0.6, 1.4, 1.2), 0x3ac850, 0.015, true);
      gbAdd(gb, place(new THREE.IcosahedronGeometry(0.035, 0), 0.66, y + 0.9, m.z - 0.13), 0x1d1a2e, 0);
    }
    {
      const yb = yDeck(0) - 0.2;
      const bs = new THREE.CylinderGeometry(0.07, 0.13, 4.6, 6);
      bs.rotateX(-PI / 2 + 0.42);
      gbAdd(gb, place(bs, 0, yb + 0.85, z0 - 1.9), 0xa8703e, 0.025);
      // figure de proue dorée
      gbAdd(gb, place(new THREE.IcosahedronGeometry(0.32, 1), 0, yDeck(0) - 0.55, z0 - 0.15), 0xe8b040, 0.03, true);
    }
    // cordages (sans contour)
    const rope = (ax, ay, az, bx, by, bz) => {
      const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.hypot(dx, dy, dz);
      const c = new THREE.CylinderGeometry(0.022, 0.022, l, 3, 1, true);
      c.applyQuaternion(_bq.setFromUnitVectors(AXY, _v.set(dx / l, dy / l, dz / l)));
      c.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      gbAdd(gb, c, 0x4a3a2a, 0);
    };
    for (const m of masts) for (const sd of [-1, 1]) for (const dz of [-0.6, 0.6]) {
      const t = tOf(m.z + dz);
      rope(0, m.yb + m.h * 0.86, m.z, sd * wAt(t) * 0.98, yDeck(t), m.z + dz);
    }
    rope(0, masts[0].yb + masts[0].h * 0.95, masts[0].z, 0, yDeck(0) + 2.5, z0 - 3.9);
    rope(0, masts[1].yb + masts[1].h * 0.95, masts[1].z, 0, masts[0].yb + masts[0].h * 0.9, masts[0].z);
    rope(0, masts[2].yb + masts[2].h * 0.95, masts[2].z, 0, masts[1].yb + masts[1].h * 0.9, masts[1].z);
    // pont : tonneaux, coffre au trésor
    for (const [x, z] of [[-1.3, -1.8], [-1.0, -2.3], [1.4, 1.9]]) {
      const yb = yDeck(tOf(z)) - 0.55;
      gbAdd(gb, place(new THREE.CylinderGeometry(0.3, 0.3, 0.75, 10, 7), x, yb + 0.37, z), faces((px, py, pz, nx, ny, nz, o) => o.setHex(Math.abs(py - yb - 0.37) > 0.2 && Math.abs(py - yb - 0.37) < 0.32 && Math.abs(ny) < 0.5 ? 0x3a3550 : 0xa8703e)), 0.03);
    }
    {
      const z = -1.4, yb = yDeck(tOf(z)) - 0.55;
      gbAdd(gb, place(new THREE.BoxGeometry(1.1, 0.6, 0.7), 1.0, yb + 0.3, z), 0x8f4a2a, 0.03);
      gbAdd(gb, place(new THREE.CylinderGeometry(0.35, 0.35, 1.1, 10, 1, false, 0, PI), 1.0, yb + 0.6, z, 0, 0, PI / 2, 1, 1, 1), 0x8f4a2a, 0.03);
      for (const sx of [-0.4, 0.4]) gbAdd(gb, place(new THREE.BoxGeometry(0.1, 0.98, 0.74), 1.0 + sx, yb + 0.5, z), 0xe8b040, 0);
      for (let k = 0; k < 9; k++) gbAdd(gb, place(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 8), 0.4 + (k % 3) * 0.2, yb + 0.02 + ((k / 3) | 0) * 0.035, z + 0.55), 0xffd23f, 0);
    }
    const body = new THREE.Mesh(R.geo(gbGeo(gb)), M.lit);
    body.name = 'galion';
    g.add(body);
    const hull = gbHull(gb);
    if (hull) { const ink = new THREE.Mesh(R.geo(hull), M.ink); ink.name = 'galion-encre'; g.add(ink); }
    // voiles gonflées + drapeau (atlas, vent animé dans le shader)
    const sp = [], su = [], sw = [], sidx = [];
    const sail = (yTop, yBot, wTop, wBot, z, bulge, cellU, cellV) => {
      const cols = 6, rows = 5, v0 = sp.length / 3;
      for (let r = 0; r <= rows; r++) {
        const v = r / rows, y = lerp(yTop, yBot, v), w = lerp(wTop, wBot, v);
        for (let c = 0; c <= cols; c++) {
          const u = c / cols;
          const b = Math.sin(PI * u) * Math.sin(PI * (0.15 + 0.85 * v));
          sp.push((u - 0.5) * w, y, z - bulge * b);
          su.push(cellU * 0.5 + u * 0.5, 1 - (cellV * 0.5 + v * 0.5));
          sw.push(0, 0, -0.22 * b, 0);
        }
      }
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const a = v0 + r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        sidx.push(a, d, b, b, d, e);
      }
    };
    const [fm, mm, zm] = masts;
    sail(fm.yb + 8.0, fm.yb + 5.0, 4.0, 5.2, fm.z - 0.25, 0.8, 0, 1);
    sail(fm.yb + 4.6, fm.yb + 1.6, 5.2, 5.8, fm.z - 0.25, 0.9, 0, 0);
    sail(mm.yb + 8.8, mm.yb + 5.3, 4.7, 6.2, mm.z - 0.25, 0.9, 0, 1);
    sail(mm.yb + 4.9, mm.yb + 1.7, 6.2, 6.8, mm.z - 0.25, 1.0, 1, 0);
    sail(zm.yb + 5.4, zm.yb + 2.2, 3.4, 4.0, zm.z - 0.25, 0.7, 0, 0);
    {
      // foc triangulaire (beaupré → mât de misaine)
      const v0 = sp.length / 3;
      const tip = [0, yDeck(0) + 2.4, z0 - 3.8], top = [0, fm.yb + 9.6, fm.z - 0.3], bot = [0, yDeck(0) + 0.5, z0 + 0.6];
      sp.push(...tip, ...top, ...bot);
      su.push(0.02, 0.52, 0.25, 0.98, 0.48, 0.52);
      sw.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      sidx.push(v0, v0 + 1, v0 + 2);
    }
    {
      // pavillon noir à tête de mort en haut du grand mât
      const v0 = sp.length / 3, y1 = mm.yb + mm.h + 1.0, y0 = y1 - 1.75, cols = 7;
      for (let r = 0; r <= 1; r++) for (let c = 0; c <= cols; c++) {
        const u = c / cols, len = 2.7 * u;
        sp.push(0, r ? y0 : y1, mm.z + len);
        su.push(0.5 + u * 0.5, r ? 0.0 : 0.5);
        sw.push(0.35 * u, 0, 0, Math.max(0.0011, len));
      }
      for (let c = 0; c < cols; c++) { const a = v0 + c, b = a + 1, d = a + cols + 1, e = d + 1; sidx.push(a, d, b, b, d, e); }
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(su, 2));
    sg.setAttribute('aWave', new THREE.Float32BufferAttribute(sw, 4));
    sg.setIndex(sidx);
    sg.computeVertexNormals();
    sg.computeBoundingSphere();
    R.geo(sg);
    const smat = R.mat(new THREE.MeshToonMaterial({ color: GAIN, map: shipAtlas(R), gradientMap: TT.toonGradient(), side: THREE.DoubleSide }));
    smat.onBeforeCompile = (sh) => {
      sh.uniforms.uSwT = U.uTime;
      sh.vertexShader = 'uniform float uSwT;\nattribute vec4 aWave;\n' + sh.vertexShader.replace('#include <begin_vertex>', SAIL_GLSL);
    };
    smat.customProgramCacheKey = () => 'ttKaraounSail1';
    const sails = new THREE.Mesh(sg, smat);
    sails.name = 'voiles';
    g.add(sails);
    return { group: g, radius: 8 };
  }


  // ---------------------------------------------------------------------------
  // Sentiers de terre (couleur du terrain + exclusion de la flore) entre plage et lieux remarquables
  // ---------------------------------------------------------------------------
  function footpaths(ctx) {
    const { heightAt, F, spawns, grid } = ctx;
    const out = [];
    const I = {};
    ISLANDS.forEach((s) => (I[s.id] = s));
    const P = spawns.player;
    const route = (isl, a0, rn0, tx, tz, seed, wig) => {
      const sx = isl.cx + Math.cos(a0) * shoreR(isl, a0) * rn0, sz = isl.cz + Math.sin(a0) * shoreR(isl, a0) * rn0;
      const dx = tx - sx, dz = tz - sz, L = hypot(dx, dz) || 1;
      const wps = [];
      const n = Math.max(3, Math.round(L / 18));
      for (let k = 0; k <= n; k++) {
        const t = k / n, lat = (wig == null ? 9 : wig) * Math.sin(t * 5.1 + seed) * Math.sin(PI * t);
        wps.push({ x: sx + dx * t - (dz / L) * lat, z: sz + dz * t + (dx / L) * lat });
      }
      return smoothPath(wps, 2.5);
    };
    const ok = (pts) => pts.every((p) => F.slide[cellOf(p.x, p.z)] > 3 && F.water[cellOf(p.x, p.z)] > 1.5);
    const lakeF = grid.lakes[1], A = I.accueil, Fo = I.foret, La = I.lac, Cr = I.criques, Fl = I.fleurs;
    const ham = { x: A.cx + Math.cos(-0.05) * A.R * 0.33, z: A.cz + Math.sin(-0.05) * A.R * 0.33 };
    const pa = Math.atan2(P.z - A.cz, P.x - A.cx);
    const cand = [
      { pts: route(A, pa, 0.86, ham.x, ham.z, 1.1, 6), sign: null },
      { pts: route(A, pa + 2.6, 0.88, ham.x, ham.z, 2.2, 10), sign: null },
      { pts: route(Fo, -2.3, 0.9, Fo.cx + 20, Fo.cz + 10, 0.4), sign: 'FORÊT DES CIMES' },
      { pts: route(Fo, 2.15, 0.9, lakeF.x + 26, lakeF.z + 8, 1.7), sign: 'FORÊT DES CIMES' },
      { pts: route(La, 1.75, 0.9, La.cx + Math.cos(0.35) * La.R * 0.08 + 6, La.cz + Math.sin(0.35) * La.R * 0.08 + 40, 0.9), sign: 'ÎLE DU LAC' },
      { pts: route(Cr, 0.15, 0.85, Cr.cx + Math.cos(3.2) * Cr.R * 0.8, Cr.cz + Math.sin(3.2) * Cr.R * 0.8, 2.6, 14), sign: 'ÎLE AUX CRIQUES' },
      { pts: route(Fl, 1.0, 0.85, Fl.cx + Math.cos(4.1) * Fl.R * 0.8, Fl.cz + Math.sin(4.1) * Fl.R * 0.8, 0.3, 7), sign: 'ÎLOT AUX FLEURS' },
    ];
    for (const c of cand) {
      const pts = c.pts.filter((p) => heightAt(p.x, p.z) > 0.6);
      if (pts.length < 4 || !ok(pts)) continue;
      stampLine(F.path, pts, 1.1, 5, 1.5);
      out.push({ pts, sign: c.sign });
    }
    // sentier du Mont Karaoun
    const tr = ctx.trail.pts;
    stampLine(F.path, tr, 1.2, 5, 1.5);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Flore : semis par cellule de grille selon le biome, instances par tronçon (îles / quadrants)
  // ---------------------------------------------------------------------------
  const FL = 10; // floats par instance : x y z yaw s sy tilt r g b
  function placeFlora(ctx) {
    const { grid, rnd, hi, mask, F, kit, solids, platforms, extra } = ctx;
    const H = grid.H;
    const kB = hi ? 1 : 0.55, kS = hi ? 1 : 0.3;
    const big = new Map(), small = new Map(), shadows = new Map();
    const bin = (map, id, x, z) => {
      let b = map.get(id);
      if (!b) map.set(id, (b = { id, lists: {}, x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y0: 1e9, y1: -1e9 }));
      return b;
    };
    const grow = (b, x, y, z) => {
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
      if (z < b.z0) b.z0 = z; if (z > b.z1) b.z1 = z;
      if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
    };
    const push = (b, key, x, y, z, yaw, s, sy, tilt, tr, tg, tb) => {
      (b.lists[key] || (b.lists[key] = [])).push(x, y, z, yaw, s, sy, tilt, tr, tg, tb);
      grow(b, x, y, z);
    };
    const chunkOf = (k, x, z) => {
      const I = ISLANDS[k];
      if (I.R < 250) return k * 4;
      return k * 4 + (x > I.cx ? 1 : 0) + (z > I.cz ? 2 : 0);
    };
    const T = [1, 1, 1];
    const leafTint = () => { const a = rnd() - 0.5, b = 0.9 + 0.2 * rnd(); T[0] = (1 + 0.28 * a) * b; T[1] = (1 + 0.06 * a) * b; T[2] = (1 - 0.3 * a) * b; return T; };
    const rockTint = (warm) => { const a = rnd(); T[0] = 0.95 + 0.15 * a + warm * 0.1; T[1] = 0.93 + 0.1 * a; T[2] = 0.9 + 0.12 * (1 - a) - warm * 0.08; return T; };
    const addBig = (k, key, x, z, y, s, yaw) => {
      const e = kit[key];
      const ch = chunkOf(k, x, z);
      const b = bin(big, ch, x, z);
      const t = key === 'rock' ? rockTint(ISLANDS[k].kind === 'lighthouse' ? 1 : 0) : leafTint();
      const tilt = key === 'rock' ? (rnd() - 0.5) * 0.4 : (rnd() - 0.5) * 0.08;
      const sy = key === 'rock' ? 0.7 + rnd() * 0.6 : 0.9 + rnd() * 0.2;
      push(b, key, x, y - (key === 'rock' ? 0.15 * s : 0.1), z, yaw, s, sy, tilt, t[0], t[1], t[2]);
      grow(b, x, y + (e.top || 2) * s * sy, z);
      // collisions / cimes
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      if (e.trunkR) {
        solids.push({ x, z, r: e.trunkR * s, top: y + e.top * s * sy * 0.9 });
        const pcx = x + (e.cx || 0) * s * c, pcz = z - (e.cx || 0) * s * sn;
        platforms.push({ x: pcx, z: pcz, r: e.crownR * 0.8 * s, y: y + (e.platY || e.top - 0.35) * s * sy });
      } else if (key === 'rock' && s > 0.75) {
        solids.push({ x, z, r: e.solidR * s * 0.95, top: y + e.top * s * sy * 0.85 });
        if (s > 1.35) platforms.push({ x, z, r: 0.7 * s, y: y + e.top * s * sy * 0.92 - 0.15 * s });
      }
      if (key !== 'rock' || s > 1) {
        const sb = bin(shadows, ch, x, z);
        const ox = key === 'palm' ? x + 1.45 * s * c : x, oz = key === 'palm' ? z - 1.45 * s * sn : z;
        push(sb, 'shadow', ox, sampleH(H, ox, oz) + 0.07, oz, 0, e.shadowR * s, 1, 0, 1, 1, 1);
      }
    };
    const addSmall = (key, x, y, z, s, tr, tg, tb) => {
      const id = Math.floor((z - ORIGIN) / 128) * 32 + Math.floor((x - ORIGIN) / 128);
      push(bin(small, id, x, z), key, x, y - 0.05, z, rnd() * TAU, s, 0.8 + rnd() * 0.4, (rnd() - 0.5) * 0.2, tr, tg, tb);
    };
    for (let k = 0; k < ISLANDS.length; k++) {
      const I = ISLANDS[k], kind = I.kind;
      const i0 = clamp(Math.floor((I.cx - I.R * 1.3 - ORIGIN) / CELL), 1, N - 2), i1 = clamp(Math.ceil((I.cx + I.R * 1.3 - ORIGIN) / CELL), 1, N - 2);
      const j0 = clamp(Math.floor((I.cz - I.R * 1.3 - ORIGIN) / CELL), 1, N - 2), j1 = clamp(Math.ceil((I.cz + I.R * 1.3 - ORIGIN) / CELL), 1, N - 2);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const id = j * N + i;
        if (grid.own[id] !== k + 1 || H[id] < 0.2) continue;
        const m = mask[id];
        if (m === 3) continue;
        const x = ORIGIN + i * CELL + (rnd() - 0.5) * 3.8, z = ORIGIN + j * CELL + (rnd() - 0.5) * 3.8;
        const h = sampleH(H, x, z);
        if (h < 0.25) continue;
        const gx = (H[id + 1] - H[id - 1]) / (2 * CELL), gz = (H[id + N] - H[id - N]) / (2 * CELL);
        const sl = Math.sqrt(gx * gx + gz * gz);
        const wd = F.water[id], pd = F.path[id];
        const sandL = (kind === 'lighthouse' ? 1.2 : 2.1) + 0.16 * vn2(x / 47, z / 47, 7);
        const beach = h < sandL + 0.15;
        const n1 = vn2(x / 64, z / 64, 5);
        const r = rnd() / kB;
        // --- grands éléments ---
        if (!(m & 1) && wd > 2.6 && pd > 3.4) {
          let key = null, s = 1;
          const q = rnd();
          if (sl > (kind === 'mountain' ? (h < 112 ? 1.3 : 0.95) : 0.8)) {
            if (r < (kind === 'mountain' ? 0.008 : 0.02) && h > 1) { key = 'rock'; s = 1.6 + rnd() * 2.2; }
          } else if (beach) {
            if (kind !== 'lighthouse' && h > 0.75 && r < (kind === 'beach' || kind === 'coves' ? 0.05 : 0.035)) { key = 'palm'; s = 0.85 + rnd() * 0.35; }
            else if (h < 1.3 && r < (kind === 'lighthouse' || kind === 'coves' ? 0.06 : 0.012)) { key = 'rock'; s = 0.5 + rnd() * 1.3; }
          } else if (kind === 'forest') {
            const dens = 0.36 * smooth(-0.6, -0.08, n1);
            if (sl < 0.72 && r < dens) {
              if (h > 22) key = q < 0.62 ? 'pine' : 'oak';
              else key = q < 0.42 ? 'oak' : q < 0.72 ? 'lolli' : q < 0.86 ? 'pine' : h < 6 ? 'palm' : 'oak';
            } else if (r < dens + 0.13) key = 'bush';
            else if (r < dens + 0.15 + sl * 0.04) key = 'rock';
          } else if (kind === 'mountain') {
            if (h < 28) {
              if (sl < 0.72 && r < 0.17) key = q < 0.4 ? 'oak' : q < 0.62 ? 'lolli' : 'pine';
              else if (r < 0.26) key = 'bush';
              else if (r < 0.28) key = 'rock';
            } else if (h < 112) {
              const dens = 0.36 * smooth(-0.8, -0.1, n1);
              if (r < dens) key = h < 55 && q < 0.12 ? 'oak' : 'pine';
              else if (r < dens + 0.05) key = 'bush';
              else if (r < dens + 0.058) key = 'rock';
            } else if (h < 136) {
              if (r < 0.08) key = 'pine';
              else if (r < 0.095) { key = 'rock'; s = 0.9 + rnd() * 1.3; }
              else if (r < 0.125) key = 'bush';
            } else if (r < 0.015) key = 'rock';
            if (key === 'pine') s = (0.75 + rnd() * 0.55) * (1 - smooth(60, 140, h) * 0.3);
          } else {
            const P = {
              beach: [0.03, 0.045, 0.035, 0.01, 0, 0.07, 0.01], town: [0.012, 0.03, 0.006, 0.008, 0, 0.05, 0.004], lake: [0.012, 0.06, 0.09, 0.02, 0.02, 0.08, 0.012],
              coves: [0.06, 0.04, 0.03, 0.006, 0, 0.08, 0.03], flowers: [0.02, 0.03, 0.01, 0.07, 0, 0.06, 0.006], lighthouse: [0, 0.01, 0, 0, 0.025, 0.07, 0.07],
            }[kind];
            const keys = ['palm', 'lolli', 'oak', 'blossom', 'pine', 'bush', 'rock'];
            let acc = 0;
            for (let t = 0; t < 7; t++) {
              acc += P[t];
              if (r < acc) { key = keys[t]; break; }
            }
            if (key === 'palm' && h > 4) key = 'lolli';
            if (key && key !== 'rock' && key !== 'bush' && sl > 0.7) key = null;
          }
          if (key) {
            if (s === 1) s = key === 'bush' ? 0.6 + rnd() * 0.8 : key === 'rock' ? 0.4 + rnd() * 1.3 : 0.78 + rnd() * 0.45;
            addBig(k, key, x, z, h, s, rnd() * TAU);
          }
        }
        // --- herbes, fleurs, roseaux ---
        if (!(m & 2) && pd > 1.5) {
          if (wd > 0.6 && wd < 4.8 && sl < 0.6 && rnd() < 0.42 * kS) addSmall('reeds', x, h, z, 0.75 + rnd() * 0.5, 1, 1, 1);
          if (wd > 1.4) {
            let pg = 0, pf = 0, tr = 1, tg = 1, tb = 1;
            if (beach) { if (h > sandL - 0.9 && kind !== 'lighthouse') { pg = 0.32; tr = 1.2; tg = 1.08; tb = 0.55; } }
            else if (kind === 'mountain' && h > 142) { pg = 0.15; }
            else {
              pg = kind === 'forest' ? 0.85 : kind === 'flowers' ? 0.55 : 0.72;
              pf = kind === 'flowers' ? 0.6 : kind === 'forest' ? (n1 < -0.45 ? 0.25 : 0.03) : kind === 'mountain' ? (h > 100 ? 0.2 : 0.03) : kind === 'lighthouse' ? 0.05 : 0.13;
              const a = rnd() - 0.5; tr = 1 + 0.25 * a; tg = 1 + 0.05 * a; tb = 1 - 0.3 * a;
            }
            if (sl < 1.1) {
              const ng = rnd() < pg * kS ? (rnd() < 0.55 ? 2 : 1) : 0;
              for (let q = 0; q < ng; q++) addSmall('grass', x + (rnd() - 0.5) * 3.6, h, z + (rnd() - 0.5) * 3.6, 0.7 + rnd() * 0.7, tr, tg, tb);
              if (rnd() < pf * kS) addSmall('flowers', x + (rnd() - 0.5) * 2, h, z + (rnd() - 0.5) * 2, 0.8 + rnd() * 0.6, 1, 1, 1);
            }
          }
        }
      }
    }
    // éléments posés à la main (jardinières de la place…)
    for (const e of extra) {
      if (BIG_KEYS[e.k]) {
        const k = 2;
        const b = bin(big, chunkOf(k, e.x, e.z), e.x, e.z);
        push(b, e.k, e.x, e.y, e.z, e.yaw, e.s, 1, 0, 1, 1, 1);
        grow(b, e.x, e.y + 7 * e.s, e.z);
        const ki = kit[e.k];
        if (ki.trunkR) {
          solids.push({ x: e.x, z: e.z, r: ki.trunkR * e.s, top: e.y + ki.top * e.s * 0.9 });
          platforms.push({ x: e.x, z: e.z, r: ki.crownR * 0.8 * e.s, y: e.y + (ki.top - 0.35) * e.s });
        }
      } else addSmall(e.k, e.x, e.y + 0.05, e.z, e.s, 1, 1, 1);
    }
    return { big, small, shadows };
  }
  const _fe = new THREE.Euler(), _fq = new THREE.Quaternion(), _fp = new V3(), _fs = new V3(), _fm = new THREE.Matrix4(), _fn = new V3();
  function instanceFlora(group, R, M, kit, bins, hi, normalAt) {
    const chunks = [], tiles = [];
    const wrap = (src, sph) => {
      const g = new THREE.BufferGeometry();
      for (const nm in src.attributes) g.setAttribute(nm, src.attributes[nm]);
      if (src.index) g.setIndex(src.index);
      g.boundingSphere = sph;
      return R.geo(g);
    };
    const sphereOf = (b, pad) => {
      const c = new V3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
      return new THREE.Sphere(c, Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0) / 2 + pad);
    };
    const fill = (im, list, color) => {
      const n = list.length / FL;
      for (let i = 0; i < n; i++) {
        const o = i * FL;
        _fe.set(list[o + 6], list[o + 3], list[o + 6] * 0.6);
        _fq.setFromEuler(_fe);
        _fm.compose(_fp.set(list[o], list[o + 1], list[o + 2]), _fq, _fs.set(list[o + 4], list[o + 4] * list[o + 5], list[o + 4]));
        im.setMatrixAt(i, _fm);
        if (color) color.setXYZ(i, list[o + 7], list[o + 8], list[o + 9]);
      }
      im.instanceMatrix.needsUpdate = true;
    };
    const mk = (geo, mat, n, sph, name) => {
      const im = new THREE.InstancedMesh(wrap(geo, sph), mat, n);
      im.name = name;
      group.add(im);
      R.ims.push(im);
      return im;
    };
    for (const b of bins.big.values()) {
      const sph = sphereOf(b, 4);
      const rec = { sph, near: [], far: [], shadow: null, d: 0 };
      for (const key in b.lists) {
        const e = kit[key], list = b.lists[key], n = list.length / FL;
        const col = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        const a = mk(e.geo, e.mat, n, sph, 'flore-' + key);
        a.instanceColor = col;
        fill(a, list, col);
        rec.near.push(a);
        if (e.hull) { const h = mk(e.hull, e.hmat, n, sph, 'flore-encre-' + key); h.instanceMatrix = a.instanceMatrix; rec.near.push(h); }
        if (hi && e.geoLo !== e.geo) {
          const f = mk(e.geoLo, e.mat, n, sph, 'flore-loin-' + key);
          f.instanceMatrix = a.instanceMatrix; f.instanceColor = col; f.visible = false;
          rec.far.push(f);
          if (e.hullLo) { const h = mk(e.hullLo, e.hmat, n, sph, 'flore-loin-encre-' + key); h.instanceMatrix = a.instanceMatrix; h.visible = false; rec.far.push(h); }
        }
      }
      const sb = bins.shadows.get(b.id);
      if (sb) {
        const list = sb.lists.shadow, n = list.length / FL;
        const im = mk(kit.shadowGeo, M.shadow, n, sph, 'ombres');
        for (let i = 0; i < n; i++) {
          const o = i * FL;
          normalAt(list[o], list[o + 2], _fn);
          _fq.setFromUnitVectors(AXY, _fn);
          _fm.compose(_fp.set(list[o], list[o + 1], list[o + 2]), _fq, _fs.set(list[o + 4], 1, list[o + 4]));
          im.setMatrixAt(i, _fm);
        }
        im.instanceMatrix.needsUpdate = true;
        im.renderOrder = 2;
        rec.shadow = im;
      }
      chunks.push(rec);
    }
    for (const b of bins.small.values()) {
      const sph = sphereOf(b, 2);
      const rec = { sph, meshes: [] };
      for (const key in b.lists) {
        const e = kit[key], list = b.lists[key], n = list.length / FL;
        const col = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        const im = mk(hi ? e.geo : e.geoLo, e.mat, n, sph, 'flore-' + key);
        im.instanceColor = col;
        fill(im, list, col);
        rec.meshes.push(im);
      }
      tiles.push(rec);
    }
    return { chunks, tiles };
  }


  function build(scene, opts) {
    opts = opts || {};
    const t0 = performance.now();
    const hi = opts.quality ? opts.quality !== 'low' : !(TT.isTouch && TT.isTouch());
    const rand = TT.rng((opts.seed == null ? 8 : opts.seed) * 9973 + 11);
    const group = new THREE.Group();
    group.name = 'TT.Karaoun';
    scene.add(group);
    const geos = [], mats = [];
    // registre des ressources (libérées par dispose)
    const RR = {
      geos, mats, texs: [], ims: [],
      geo(g) { geos.push(g); return g; },
      mat(m) { mats.push(m); return m; },
      tex(t) { this.texs.push(t); return t; },
    };
    const rand2 = TT.rng(((opts.seed == null ? 8 : opts.seed) * 7919 + 101) >>> 0);
    const U = { uTime: { value: 0 } };
    const M = makeMats(RR, U);

    const trail = { name: 'sentier', pts: buildTrail(ISLANDS[1]) };
    const water = buildRivers();
    const grid = bake(water.rivers, water.lakes, trail);
    grid.lakes = water.lakes;
    const islById = {};
    for (let i = 0; i < ISLANDS.length; i++) islById[ISLANDS[i].id] = ISLANDS[i];
    const slides = placeSlides(grid, islById);
    // lacs-bassins des toboggans (eau où le ski embarque)
    for (let i = 0; i < slides.length; i++) {
      const b = slides[i].basin;
      water.lakes.push({ name: 'bassin-' + slides[i].name, x: b.x, z: b.z, r: b.r, y: b.y });
    }
    grid.lakes = water.lakes;
    const ramps = buildRamps(grid, slides);

    const heightAt = (x, z) => sampleH(grid.H, x, z);

    // fond marin (disque, vu à travers la mer au-delà du backdrop de water.js)
    const seaG = new THREE.CircleGeometry(2200, 64);
    seaG.rotateX(-PI / 2);
    geos.push(seaG);
    const seaM = new THREE.Mesh(seaG, new THREE.MeshBasicMaterial({ color: 0x0a4e78 }));
    seaM.position.y = -9;
    seaM.name = 'fond';
    group.add(seaM);

    let sky = null;
    if (opts.sky !== false && TT.Scenery && TT.Scenery.createSky) sky = TT.Scenery.createSky(scene);

    buildSlides(group, slides, heightAt, hi);

    let fallsFx = null;
    const fallSpecs = [];
    for (let i = 0; i < water.rivers.length; i++) for (let k = 0; k < water.rivers[i].falls.length; k++) fallSpecs.push(water.rivers[i].falls[k]);
    if (TT.Falls && TT.Falls.build && fallSpecs.length) {
      try { fallsFx = TT.Falls.build(group, { falls: fallSpecs, quality: hi ? 'high' : 'low', seed: 11 }); }
      catch (e) { console.warn('[Karaoun] chutes', e); }
    }

    const solids = [], platforms = [];
    // implantation v1 sans maillage : mêmes tirages et mêmes solides qu'avant → spawns inchangés
    const legacy = legacySolids(grid, hi, rand);

    // bouées dans les chenaux
    let buoys = null;
    if (TT.Scenery && TT.Scenery.createBuoyField) {
      const spots = [[-120, 240], [200, 80], [800, 200], [700, -200], [-200, -640], [-700, -80], [200, -500], [900, 200]];
      buoys = TT.Scenery.createBuoyField(spots.length, [0xf0433a, 0xffd23f]);
      group.add(buoys.group);
      for (let i = 0; i < spots.length; i++) buoys.setTransform(i, spots[i][0], 0, spots[i][1], i, 0, 0, 1.4);
    }

    const pirate = buildGalleon(RR, M, U);
    group.add(pirate.group);
    const loop = buildLoop(heightAt);
    const loopLen = loop[loop.length - 1].s || 1;

    // ----- spawns -----
    const slopeAt = (x, z) => {
      const e = 2.5;
      return hypot((heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e));
    };
    function waterAtXY(x, z) {
      const L = lakeAt(water.lakes, x, z);
      if (L) return L.y;
      if (queryRiver(grid.Rh, x, z, 0) && _rq.d <= _rq.hw && _rq.y > 0.15) return _rq.y;
      if (heightAt(x, z) < 1.15) return 0;
      return null;
    }
    function walkable(x, z, lo, hiH, maxS) {
      const h = heightAt(x, z);
      if (!(h > (lo == null ? 0.45 : lo))) return false;
      if (hiH != null && h > hiH) return false;
      if (slopeAt(x, z) > (maxS == null ? 0.70 : maxS)) return false;
      const w = waterAtXY(x, z);
      if (w != null && h < w + 0.45) return false;
      for (let i = 0; i < legacy.length; i++) {
        const s = legacy[i];
        const dx = x - s.x, dz = z - s.z;
        if (dx * dx + dz * dz < (s.r + 0.6) * (s.r + 0.6)) return false;
      }
      return true;
    }
    function pickOn(isl, n, pred, minD) {
      const got = [];
      let guard = 0;
      while (got.length < n && guard < n * 80) {
        guard++;
        const a = rand() * TAU, r = Math.sqrt(rand()) * isl.R * 0.82;
        const x = isl.cx + Math.cos(a) * r, z = isl.cz + Math.sin(a) * r;
        if (!pred(x, z)) continue;
        let ok = true;
        for (let i = 0; i < got.length; i++) {
          const dx = got[i].x - x, dz = got[i].z - z;
          if (dx * dx + dz * dz < minD * minD) { ok = false; break; }
        }
        if (ok) got.push({ x, z, h: heightAt(x, z) });
      }
      return got;
    }
    const KINDS = ['rajotour', 'larwai', 'rojar', 'bouboule'];
    const creatures = [];
    const quotas = [['accueil', 4], ['foret', 6], ['karaoun', 4], ['ville', 3], ['criques', 2], ['lac', 2], ['fleurs', 1]];
    for (let q = 0; q < quotas.length; q++) {
      const isl = islById[quotas[q][0]];
      const pts = pickOn(isl, quotas[q][1], (x, z) => walkable(x, z, 0.6, 22, 0.55), 14);
      for (let i = 0; i < pts.length; i++) {
        let wr = 8 + rand() * 4;
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * TAU;
          if (!walkable(pts[i].x + Math.cos(a) * wr, pts[i].z + Math.sin(a) * wr, 0.4, 28, 0.75)) wr *= 0.72;
        }
        creatures.push({ kind: KINDS[creatures.length % 4], x: pts[i].x, z: pts[i].z, wanderR: Math.max(3.5, wr), _h: pts[i].h });
      }
    }
    const foodTrees = [];
    const foodPlan = [['accueil', 'sucettier'], ['foret', 'sucettier'], ['ville', 'sucettier'], ['karaoun', 'arbre_viande'], ['lac', 'arbre_viande'], ['criques', 'arbre_burger'], ['fleurs', 'arbre_burger']];
    for (let i = 0; i < foodPlan.length; i++) {
      const isl = islById[foodPlan[i][0]];
      const pts = pickOn(isl, 1, (x, z) => walkable(x, z, 1.1, 14, 0.4), 8);
      if (pts[0]) foodTrees.push({ kind: foodPlan[i][1], x: pts[0].x, z: pts[0].z, _h: pts[0].h });
    }
    const parasols = [];
    const paraIsl = ['accueil', 'criques', 'karaoun', 'lac'];
    for (let i = 0; i < paraIsl.length; i++) {
      const isl = islById[paraIsl[i]];
      let spot = pickOn(isl, 1, (x, z) => walkable(x, z, 0.5, 1.9, 0.26), 10)[0];
      if (!spot) {
        for (let k = 0; k < 40 && !spot; k++) {
          const a = (k / 40) * TAU;
          for (let rn = 0.94; rn >= 0.72 && !spot; rn -= 0.04) {
            const x = isl.cx + Math.cos(a) * isl.R * rn;
            const z = isl.cz + Math.sin(a) * isl.R * rn;
            if (walkable(x, z, 0.45, 2.1, 0.30)) spot = { x, z, h: heightAt(x, z) };
          }
        }
      }
      if (spot) parasols.push({ x: spot.x, z: spot.z, _h: spot.h });
    }
    // joueur : plage est de l'accueil, face au chenal
    let player = null, ski = null;
    {
      const isl = islById.accueil;
      const pts = pickOn(isl, 1, (x, z) => {
        if (!walkable(x, z, 0.7, 1.55, 0.18)) return false;
        return x > isl.cx + 20;
      }, 4);
      const p = pts[0] || { x: isl.cx + isl.R * 0.7, z: isl.cz, h: heightAt(isl.cx + isl.R * 0.7, isl.cz) };
      const dx = p.x - isl.cx, dz = p.z - isl.cz, dl = hypot(dx, dz) || 1;
      const ox = dx / dl, oz = dz / dl;
      player = { x: p.x, z: p.z, yaw: Math.atan2(ox, -oz) };
      // jet ski dans l'eau, devant lui
      let sx = p.x + ox * 40, sz = p.z + oz * 40;
      for (let d = 16; d <= 110; d += 3) {
        const x = p.x + ox * d, z = p.z + oz * d, h = heightAt(x, z);
        if (h < -1.1 && h > -4.2) { sx = x; sz = z; break; }
      }
      ski = { x: sx, z: sz, yaw: player.yaw };
    }
    const spawns = { player, ski, creatures, foodTrees, parasols };

    // ===== décor (passe design) : après les spawns, avec son propre aléa (rand2) =====
    function normalAtH(x, z, out) {
      const e = CELL;
      const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      const o = out || _n;
      o.set(-gx * inv, inv, -gz * inv);
      return o;
    }
    let flora = null;
    const NEAR_D = 170, SHADOW_D = hi ? 330 : 200, SMALL_D = hi ? 150 : 90;
    function floraLOD(p) {
      if (!flora) return;
      const C = flora.chunks;
      for (let i = 0; i < C.length; i++) {
        const c = C[i];
        const d = c.sph.center.distanceTo(p) - c.sph.radius;
        const near = !hi || d < NEAR_D;
        if (c.isNear !== near && c.far.length) {
          c.isNear = near;
          for (let k = 0; k < c.near.length; k++) c.near[k].visible = near;
          for (let k = 0; k < c.far.length; k++) c.far[k].visible = !near;
        }
        if (c.shadow) c.shadow.visible = d < SHADOW_D;
      }
      const T = flora.tiles;
      for (let i = 0; i < T.length; i++) {
        const c = T[i];
        const v = c.sph.center.distanceTo(p) - c.sph.radius < SMALL_D;
        if (c.vis !== v) { c.vis = v; for (let k = 0; k < c.meshes.length; k++) c.meshes[k].visible = v; }
      }
    }
    function buildDecor() {
      const F = { water: newField(99), trail: newField(99), slide: newField(99), spawn: newField(99), path: newField(99), pave: newField(99) };
      for (const rv of water.rivers) stampLine(F.water, rv.pts, null, 40, 3);
      for (const L of water.lakes) stampMin(F.water, L.x, L.z, L.r, 40);
      stampLine(F.trail, trail.pts, 0, 44, 2);
      for (const sl of slides) {
        const pts = [];
        for (let s = sl.S.s0; s <= sl.S.sExit; s += 3) { sl.S.pointAt(s, _v); slideToWorld(sl, _v.x, _v.z, _v2); pts.push({ x: _v2.x, z: _v2.z }); }
        if (pts.length > 1) stampLine(F.slide, pts, 7, 40, 3);
        stampMin(F.slide, sl.basin.x, sl.basin.z, 22, 30);
      }
      for (const r of ramps) stampLine(F.slide, [{ x: r.foot.x - r.ux * 4, z: r.foot.z - r.uz * 4 }, { x: r.head.x, z: r.head.z }], r.hw + 2, 30, 2);
      const spPts = [];
      spPts.push({ x: player.x, z: player.z, r: 4 });
      for (const c of creatures) spPts.push({ x: c.x, z: c.z, r: 2.5 });
      for (const f of foodTrees) spPts.push({ x: f.x, z: f.z, r: 5 });
      for (const p of parasols) spPts.push({ x: p.x, z: p.z, r: 3.5 });
      for (const p of spPts) stampMin(F.spawn, p.x, p.z, 0, 40);
      // relief du Mont Karaoun (loin de tout ce qui porte le gameplay)
      sculptMountain(grid, F);
      fillTrailBanks(grid, trail, F);
      fixRampShelves(grid, ramps);
      fixRiverBanks(grid, water.lakes.filter((l) => l.name.indexOf('bassin') !== 0), F);
      // masque de flore : bit 1 = pas de grands éléments, bit 2 = pas d'herbes
      const mask = new Uint8Array(N * N);
      for (let id = 0; id < N * N; id++) {
        if (F.slide[id] < 3 || F.trail[id] < 4.2 || F.water[id] < 0.4) mask[id] = 3;
        else if (F.trail[id] < 8.5 || F.slide[id] < 8) mask[id] = 1;
      }
      for (const p of spPts) stampMask(mask, p.x, p.z, p.r + 1, 1);
      const avoid = (x, z, r) => {
        for (let i = 0; i < spPts.length; i++) { const p = spPts[i]; if (hypot(p.x - x, p.z - z) < r + p.r) return true; }
        return false;
      };
      const gbS = GB(), gbDS = GB(), road = GB(), tq = TGB();
      const atlas = signAtlas(RR);
      const extra = [];
      const ctx = { hi, heightAt, rnd: rand2, gb: gbS, gbDS, road, tq, atlas, solids, platforms, mask, F, avoid, loop, R: RR, group, extra, spawns, trail, grid };
      const town = buildTown(ctx);
      buildHamlet(ctx);
      const paths = footpaths(ctx);
      const sign = (x, z, fx, fz, text, w) => {
        if (avoid(x, z, 1.2) || heightAt(x, z) < 0.7) return;
        signPost(gbS, tq, atlas, x, z, heightAt(x, z), fx, fz, SIGN[text], w || 3.0);
        solids.push({ x, z, r: 0.35, top: heightAt(x, z) + 2.2 });
      };
      for (const p of paths) {
        if (!p.sign) continue;
        const a = p.pts[0], b = p.pts[Math.min(3, p.pts.length - 1)];
        const dx = a.x - b.x, dz = a.z - b.z, l = hypot(dx, dz) || 1;
        sign(a.x - (dz / l) * 3.2 - (dx / l) * 2, a.z + (dx / l) * 3.2 - (dz / l) * 2, dx / l, dz / l, p.sign);
      }
      {
        const K = ISLANDS[1], a = trail.pts[1], b = trail.pts[3];
        const dx = a.x - b.x, dz = a.z - b.z, l = hypot(dx, dz) || 1;
        const ox = a.x - K.cx, oz = a.z - K.cz, ol = hypot(ox, oz) || 1;
        sign(a.x + (ox / ol) * 6.5, a.z + (oz / ol) * 6.5, dx / l, dz / l, 'MONT KARAOUN', 3.4);
        const e = trail.pts[trail.pts.length - 1], f = trail.pts[trail.pts.length - 3];
        const ex = e.x - f.x, ez = e.z - f.z, el = hypot(ex, ez) || 1;
        sign(e.x - (ez / el) * 5.5, e.z + (ex / el) * 5.5, -ex / el, -ez / el, 'SOMMET', 2.4);
        const fx = e.x + (ez / el) * 4.5 + (ex / el) * 2, fz = e.z - (ex / el) * 4.5 + (ez / el) * 2, fy = heightAt(fx, fz);
        for (let k = 0; k < 5; k++) blob(gbS, [fx + Math.cos(k * 1.3) * 0.7 * (k > 2 ? 0 : 1), fy + 0.25 + (k > 2 ? (k - 2) * 0.45 : 0), fz + Math.sin(k * 1.3) * 0.7 * (k > 2 ? 0 : 1)],
          [0.55 - k * 0.06, 0.38, 0.5 - k * 0.05], 0xcfc6b6, 0x8e877e, 0.25, 0.04, 0, 30 + k);
        gbAdd(gbS, place(new THREE.CylinderGeometry(0.06, 0.07, 4.2, 6), fx, fy + 2.2, fz), 0xfdf6ea, 0.025);
        const fl = new THREE.BufferGeometry();
        const fp = [], fc = [];
        for (let k = 0; k < 6; k++) {
          const u0 = k / 6, u1 = (k + 1) / 6, w0 = Math.sin(u0 * 7) * 0.12, w1 = Math.sin(u1 * 7) * 0.12;
          const A = [fx + u0 * 1.9, fy + 4.2, fz + w0], B = [fx + u1 * 1.9, fy + 4.2 - u1 * 0.25, fz + w1], C2 = [fx + u1 * 1.9, fy + 3.1 + u1 * 0.25, fz + w1], D = [fx + u0 * 1.9, fy + 3.1 + u0 * 0.25, fz + w0];
          fp.push(...A, ...D, ...C2, ...A, ...C2, ...B);
          _kc.setHex(k % 2 ? 0xffd23f : 0xf0433a);
          for (let q = 0; q < 6; q++) fc.push(_kc.r, _kc.g, _kc.b);
        }
        fl.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
        fl.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
        gbAdd(gbDS, fl, null, 0);
        solids.push({ x: fx, z: fz, r: 0.9, top: fy + 1.0 });
      }
      buildRampDecor(gbS, gbDS, tq, atlas, ramps, solids);
      // phare du Rocher du Phare
      const beams = town.beams.slice();
      {
        const I = ISLANDS[5], s = 1.25, y = heightAt(I.cx, I.cz);
        lighthouse(gbS, I.cx, y, I.cz, s);
        solids.push({ x: I.cx, z: I.cz, r: 3.0 * s, top: y + 13.2 * s });
        platforms.push({ x: I.cx, z: I.cz, r: 2.4 * s, y: y + 13.62 * s });
        const bm = lighthouseBeam(RR, I.cx, y, I.cz, s);
        group.add(bm);
        beams.push(bm);
        const ox = -0.8, oz = 0.6;
        sign(I.cx + ox * 9, I.cz + oz * 9, ox, oz, 'ROCHER DU PHARE', 3.2);
      }
      // sentier du Mont : ruban de terre battue bordé de galets
      {
        const pts = [];
        const tp = trail.pts;
        for (let i = 0; i < tp.length - 1; i++) {
          const a = tp[i], b = tp[i + 1], L = hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / 2.5));
          for (let k = 0; k < n; k++) pts.push({ x: lerp(a.x, b.x, k / n), z: lerp(a.z, b.z, k / n) });
        }
        pts.push({ x: tp[tp.length - 1].x, z: tp[tp.length - 1].z });
        roadRibbon(road, pts, 6.4, heightAt, 0.06, [0xd6a866, 0xc89858, 0xae8a5c], true);
      }
      // terrain (après la sculpture), eau
      buildTerrain(group, grid, RR, M, F);
      buildWaterMeshes(group, water.rivers, water.lakes, RR, U);
      // flore
      const kit = floraKit(RR, M, hi);
      kit.shadowGeo = RR.geo(new THREE.CircleGeometry(1, 14).rotateX(-PI / 2));
      const bins = placeFlora({ grid, rnd: rand2, hi, mask, F, kit, solids, platforms, extra });
      flora = instanceFlora(group, RR, M, kit, bins, hi, normalAtH);
      // maillages statiques fusionnés (village, hameau, rampes, phares, panneaux)
      const addStatic = (gb, mat, name, ink) => {
        if (!gb.p.length) return;
        const m = new THREE.Mesh(RR.geo(gbGeo(gb)), mat);
        m.name = name;
        group.add(m);
        const h = ink ? gbHull(gb) : null;
        if (h) { const k = new THREE.Mesh(RR.geo(h), M.ink); k.name = name + '-encre'; group.add(k); }
      };
      addStatic(gbS, M.lit, 'decor', true);
      addStatic(gbDS, M.litDS, 'decor-fanions', false);
      addStatic(road, M.road, 'rues', false);
      signMesh(group, tq, atlas, RR);
      // jet d'eau de la fontaine (animé)
      const V = ISLANDS[2], fy = heightAt(V.cx, V.cz) + 0.08;
      const jg = new THREE.CylinderGeometry(0.09, 0.3, 1.5, 8, 1, true).translate(0, 0.75, 0);
      const jet = new THREE.Mesh(RR.geo(jg), RR.mat(new THREE.MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.78, fog: true, side: THREE.DoubleSide })));
      jet.position.set(V.cx, fy + 3.85, V.cz);
      jet.name = 'jet';
      group.add(jet);
      const curtain = new THREE.Mesh(RR.geo(new THREE.CylinderGeometry(1.72, 2.4, 2.2, 20, 1, true)), jet.material);
      curtain.position.set(V.cx, fy + 1.95, V.cz);
      curtain.name = 'fontaine-rideau';
      group.add(curtain);
      return { beams, jet, town };
    }
    const deco = buildDecor();
    if (opts.placeholders !== false) buildPlaceholders(group, spawns, geos);

    // vues pour les tests
    const views = [];
    views.push({ file: 'archipel', x: 0, y: 1680, z: 180, lx: 0, ly: 0, lz: 0 });
    for (let i = 0; i < ISLANDS.length; i++) {
      const I = ISLANDS[i];
      views.push({
        file: 'ile_' + I.id,
        x: I.cx + I.R * 0.15, y: Math.max(80, I.R * 0.85 + I.peak * 0.35), z: I.cz + I.R * 1.05,
        lx: I.cx, ly: Math.min(I.peak * 0.35, 40), lz: I.cz,
      });
    }
    views.push({ file: 'ville', x: villeX(0), y: 70, z: villeZ(90), lx: ISLANDS[2].cx, ly: 4, lz: ISLANDS[2].cz });
    views.push({ file: 'montagne', x: ISLANDS[1].cx + 80, y: 220, z: ISLANDS[1].cz + 380, lx: ISLANDS[1].cx, ly: 70, lz: ISLANDS[1].cz });
    function villeX(dx) { return ISLANDS[2].cx + dx; }
    function villeZ(dz) { return ISLANDS[2].cz + dz; }
    // rivière : un point au milieu, l'embouchure, une crête
    const KR = water.rivers[0];
    const mid = KR.pts[(KR.pts.length * 0.45) | 0];
    const mouth = KR.pts[KR.pts.length - 1];
    const crest = KR.falls[0];
    views.push({ file: 'riviere', x: mid.x + 40, y: mid.y + 35, z: mid.z + 50, lx: mid.x, ly: mid.y, lz: mid.z });
    views.push({ file: 'embouchure', x: mouth.x - 30, y: 22, z: mouth.z + 40, lx: mouth.x, ly: 1, lz: mouth.z });
    views.push({ file: 'chute', x: crest.x + crest.dirZ * 28, y: crest.yTop + 12, z: crest.z - crest.dirX * 28, lx: crest.x, ly: (crest.yTop + crest.yBottom) * 0.5, lz: crest.z });
    if (KR.falls[1]) {
      const c2 = KR.falls[1];
      views.push({ file: 'chute2', x: c2.x + c2.dirZ * 24, y: c2.yTop + 10, z: c2.z - c2.dirX * 24, lx: c2.x, ly: (c2.yTop + c2.yBottom) * 0.5, lz: c2.z });
    }
    for (let i = 0; i < slides.length; i++) {
      const sl = slides[i];
      const e = sl.entry, x = sl.exit, r = sl.ramp || e;
      views.push({ file: 'tob' + (i + 1) + '_entree', x: r.x + 18, y: (r.y || e.y) + 12, z: r.z + 18, lx: e.x, ly: e.y, lz: e.z });
      sl.S.pointAt(sl.S.sExit * 0.45, _v);
      const w = slideToWorld(sl, _v.x, _v.z, _v2);
      views.push({ file: 'tob' + (i + 1) + '_canal', x: w.x + 22, y: _v.y + 16, z: w.z + 22, lx: w.x, ly: _v.y, lz: w.z });
      views.push({ file: 'tob' + (i + 1) + '_sortie', x: x.x + 20, y: 14, z: x.z + 24, lx: x.x, ly: 1, lz: x.z });
    }
    {
      const P = deco.town.port;
      views.push({ file: 'port', x: P.x + P.hx * (P.sEnd + 30) - P.hz * 26, y: 7, z: P.z + P.hz * (P.sEnd + 30) + P.hx * 26, lx: P.x, ly: 3, lz: P.z });
      views.push({ file: 'port_jetee', x: P.x + P.hx * 4, y: P.y + 1.8, z: P.z + P.hz * 4, lx: P.x + P.hx * 40, ly: P.y, lz: P.z + P.hz * 40 });
    }
    const p0 = loop[0];
    views.push({ file: 'pirate', x: p0.x + 22, y: 8, z: p0.z + 16, lx: p0.x, ly: 2, lz: p0.z });
    views.push({
      file: 'plage', eye: true, x: player.x, z: player.z,
      lx: islById.accueil.cx, lz: islById.accueil.cz,
    });
    const Fisl = ISLANDS[3];
    let eyeF = { x: Fisl.cx, z: Fisl.cz };
    for (let k = 0; k < 28; k++) {
      const a = (k / 28) * TAU;
      const x = Fisl.cx + Math.cos(a) * Fisl.R * 0.32;
      const z = Fisl.cz + Math.sin(a) * Fisl.R * 0.32;
      if (heightAt(x, z) > 5 && slopeAt(x, z) < 0.55) { eyeF = { x, z }; break; }
    }
    views.push({ file: 'foret', eye: true, x: eyeF.x, z: eyeF.z, lx: eyeF.x + 16, lz: eyeF.z + 5 });

    // état runtime (pas d'allocation dans update)
    let pu = 0;
    const pPos = new V3();
    const pVel = new V3();
    const pirateApi = { group: pirate.group, position: pPos, velocity: pVel };
    let prevWater = null;

    function riverProvide(x, z, out) {
      const L = lakeAt(water.lakes, x, z);
      if (L) {
        const dx = x - L.x, dz = z - L.z;
        if (dx * dx + dz * dz <= L.r * L.r) {
          out.height = L.y;
          if (out.normal) out.normal.set(0, 1, 0);
          if (out.velocity) out.velocity.set(0, 0, 0);
          out.slide = 0;
          return true;
        }
      }
      if (!queryRiver(grid.Rh, x, z, 0)) return false;
      const o = _rq;
      if (o.d > o.hw || o.y < 0.18) return false;
      out.height = o.y;
      const gx = o.tx * o.dy, gz = o.tz * o.dy;
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      if (out.normal) out.normal.set(-gx * inv, inv, -gz * inv);
      const sp = 1.15 + clamp(-o.dy, 0, 1) * 4.2;
      if (out.velocity) out.velocity.set(o.tx * sp, 0, o.tz * sp);
      out.slide = 0;
      return true;
    }
    function slideProvide(x, z, out, t, yHint) {
      for (let i = 0; i < slides.length; i++) {
        const sl = slides[i];
        // boîte grossière
        const dx = x - sl.entry.x, dz = z - sl.entry.z;
        if (dx * dx + dz * dz > 520 * 520 && hypot(x - sl.exit.x, z - sl.exit.z) > 80) {
          // toujours tester : le toboggan peut serpenter. On s'appuie sur locate (hash) après conversion.
        }
        worldToSlide(sl, x, z, _v);
        if (sl.S.provider(_v.x, _v.z, out, t, yHint)) {
          const nx = out.normal.x, nz = out.normal.z;
          out.normal.x = sl.c * nx - sl.sn * nz;
          out.normal.z = sl.sn * nx + sl.c * nz;
          if (out.velocity) {
            const vx = out.velocity.x, vz = out.velocity.z;
            out.velocity.x = sl.c * vx - sl.sn * vz;
            out.velocity.z = sl.sn * vx + sl.c * vz;
          }
          // +lat (repère du canal) en monde : R = (−tz, tx), puis le même yaw que la vitesse.
          const o = sl.S._lo;
          const rx = -o.tz, rz = o.tx;
          out.lat = o.lat;
          out.lx = sl.c * rx - sl.sn * rz;
          out.lz = sl.sn * rx + sl.c * rz;
          return true;
        }
      }
      return false;
    }
    function provider(x, z, out, t, yHint) {
      if (slideProvide(x, z, out, t, yHint)) return true;
      if (riverProvide(x, z, out)) return true;
      return false;
    }
    const _pos = { x: 0, y: 0, z: 0 };
    function slideClaims(x, z, y) {
      for (let i = 0; i < slides.length; i++) {
        const sl = slides[i];
        worldToSlide(sl, x, z, _v);
        _pos.x = _v.x; _pos.y = y || 0; _pos.z = _v.z;
        if (sl.S.locate && sl.S.locate(_v.x, _v.z, y, sl.S._lo) && sl.S._lo.s < sl.S.sExit - 1 && sl.S._lo.s > sl.S.s0) {
          if (Math.abs(sl.S._lo.lat) < sl.S._lo.hw + 1) return true;
        }
      }
      return false;
    }
    function landContact(x, z, rad) {
      rad = rad > 0 ? rad : 1.2;
      if (onRamp(ramps, x, z)) return null;
      if (slideClaims(x, z, null)) return null;
      const d0 = depthAt(x, z);
      const e = 4;
      let dx = (depthAt(x + e, z) - depthAt(x - e, z)) / (2 * e);
      let dz = (depthAt(x, z + e) - depthAt(x, z - e)) / (2 * e);
      let gl = hypot(dx, dz);
      if (gl < 0.02) {
        // plateau : la normale vers l'eau est la direction où la profondeur augmente
        let best = d0, bx = 0, bz = 0;
        const R = 10;
        for (let k = 0; k < 8; k++) {
          const a = k * (PI / 4);
          const cx = Math.cos(a), cz = Math.sin(a);
          const d = depthAt(x + cx * R, z + cz * R);
          if (d > best + 0.08) { best = d; bx = cx; bz = cz; }
        }
        if (!bx && !bz) {
          if (d0 > 0.35) return null;
          let nd = 1e9, nx = 1, nz = 0;
          for (let a = 0; a < ISLANDS.length; a++) {
            const ix = x - ISLANDS[a].cx, iz = z - ISLANDS[a].cz, d = hypot(ix, iz) || 1;
            if (d < nd) { nd = d; nx = ix / d; nz = iz / d; }
          }
          bx = nx; bz = nz;
        }
        dx = bx; dz = bz; gl = 1;
      }
      // distance signée au rivage (positive dans l'eau). Le ski (rayon rad) ne doit pas mordre la terre.
      const dist = d0 / gl;
      if (dist >= rad) return null;
      _lc.pen = rad - dist;
      _lc.nx = dx / gl;
      _lc.nz = dz / gl;
      return _lc;
    }
    function depthAt(x, z) {
      let w = 0;
      const L = lakeAt(water.lakes, x, z);
      if (L) w = L.y;
      else if (queryRiver(grid.Rh, x, z, 1) && _rq.d < _rq.hw + 1 && _rq.y > 0.2) w = _rq.y;
      return w - heightAt(x, z);
    }
    function bankFn(ski, out) {
      if (!ski || !ski.position) return false;
      const x = ski.position.x, z = ski.position.z, y = ski.position.y;
      for (let i = 0; i < slides.length; i++) {
        const sl = slides[i];
        worldToSlide(sl, x, z, _v);
        _pos.x = _v.x; _pos.y = y; _pos.z = _v.z;
        if (sl.S.contact(_pos, out, undefined, y)) {
          const nx = out.nx, nz = out.nz;
          out.nx = sl.c * nx - sl.sn * nz;
          out.nz = sl.sn * nx + sl.c * nz;
          return true;
        }
      }
      if (slideClaims(x, z, y)) return false;
      const c = landContact(x, z, (ski.params && ski.params.islR) || 1.3);
      if (!c) return false;
      out.nx = c.nx; out.nz = c.nz; out.pen = c.pen;
      return true;
    }

    // Patch water.js nécessaire pour que setFalls porte des rivières locales :
    // 1. evalFalls + ttFall : si |l| > halfWidth + 8, contribution nulle (aujourd'hui la chute
    //    abaisse TOUT l'océan en aval de la ligne de crête).
    // 2. Un niveau de base par chute (uFallC.x = yTop) ajouté à fh, pour qu'une rivière puisse
    //    être au-dessus de la mer. yTop est aujourd'hui déduit de baseLevel amont, donc 0
    //    s'il n'y a pas déjà une chute — l'eau ne peut que descendre sous y = 0.
    // 3. MAXFALL = 3 → au moins 8 (ici 4 chutes de rivière, plus les cascades des toboggans
    //    qui, elles, vivent dans leur propre maillage).
    // En attendant, le fournisseur encode les marches, TT.Falls dessine les rideaux,
    // et setFalls([]) évite de creuser la mer.
    function installWater() {
      if (!prevWater) {
        prevWater = {
          provider: TT.Water.surfaceProvider || null,
        };
      }
      TT.Water.setSurfaceProvider(provider);
      if (TT.Water.setFalls) TT.Water.setFalls([]);
      const foam = [];
      for (let i = 0; i < water.rivers.length; i++) {
        const p = water.rivers[i].pts[water.rivers[i].pts.length - 1];
        foam.push({ x: p.x, z: p.z, radius: 16 });
      }
      if (TT.Water.setFoamSpots) TT.Water.setFoamSpots(foam);
      if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(bankFn);
      if (TT.Physics && TT.Physics.setRamps) TT.Physics.setRamps(ramps.map((r) => r.phys));
    }
    function uninstallWater() {
      if (TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(prevWater ? prevWater.provider : null);
      if (TT.Water.setFalls) TT.Water.setFalls([]);
      if (TT.Water.setFoamSpots) TT.Water.setFoamSpots([]);
      if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(null);
      if (TT.Physics && TT.Physics.setRamps) TT.Physics.setRamps([]);
      prevWater = null;
    }

    const pubSlides = slides.map((sl) => ({
      entry: { x: sl.entry.x, z: sl.entry.z, y: sl.entry.y },
      exit: { x: sl.exit.x, z: sl.exit.z },
      name: sl.name,
      seconds: Math.round(sl.seconds * 10) / 10,
      ramp: sl.ramp || null,
    }));

    function update(dt, t) {
      U.uTime.value = t;
      const cam = arguments[2];
      if (sky && cam) sky.update(t, cam);
      for (let i = 0; i < slides.length; i++) {
        try { slides[i].S.update(dt, t, cam); } catch (e) { /* ignore */ }
      }
      if (fallsFx) {
        try { fallsFx.update(dt, t, cam); } catch (e) { fallsFx = null; }
      }
      // bateau
      const speed = 6;
      pu = (pu + dt * speed) % loopLen;
      let lo = 0, hi2 = loop.length - 1;
      while (lo < hi2 - 1) {
        const m = (lo + hi2) >> 1;
        if (loop[m].s <= pu) lo = m; else hi2 = m;
      }
      const a = loop[lo], b = loop[Math.min(loop.length - 1, lo + 1)];
      const sp = (b.s - a.s) || 1;
      const u = clamp((pu - a.s) / sp, 0, 1);
      const x = a.x + (b.x - a.x) * u, z = a.z + (b.z - a.z) * u;
      const tx = (b.x - a.x) / sp, tz = (b.z - a.z) / sp;
      pPos.set(x, 0, z);
      pVel.set(tx * speed, 0, tz * speed);
      pirate.group.position.set(x, Math.sin(t * 1.3) * 0.14, z);
      // proue en −z local : face à (tx, tz) ⇒ yaw = atan2(−tx, −tz)
      pirate.group.rotation.y = Math.atan2(-tx, -tz);
      pirate.group.rotation.x = Math.sin(t * 1.1) * 0.045;
      pirate.group.rotation.z = Math.sin(t * 0.85) * 0.05;
      deco.jet.scale.y = 1 + Math.sin(t * 6.0) * 0.1;
      deco.jet.scale.x = deco.jet.scale.z = 1 - Math.sin(t * 6.0) * 0.04;
      for (let i = 0; i < deco.beams.length; i++) deco.beams[i].rotation.y = t * 0.55 + i * 1.7;
      if (cam) floraLOD(cam.position);
    }
    // positions de bouées mémorisées pour le tangage sans allocation
    const buoyPos = [[-120, 240], [200, 80], [800, 200], [700, -200], [-200, -640], [-700, -80], [200, -500], [900, 200]];
    function updateBuoys(t) {
      if (!buoys) return;
      for (let i = 0; i < buoyPos.length; i++) {
        buoys.setTransform(i, buoyPos[i][0], Math.sin(t * 1.4 + i) * 0.18, buoyPos[i][1], i * 0.4, Math.sin(t * 0.9 + i) * 0.08, Math.cos(t * 0.7 + i) * 0.06, 1.4);
      }
    }
    const updateAll = (dt, t, camera) => { update(dt, t, camera); updateBuoys(t); };

    function dispose() {
      uninstallWater();
      for (let i = 0; i < slides.length; i++) { try { slides[i].S.dispose(); } catch (e) {} }
      if (fallsFx) { try { fallsFx.dispose(); } catch (e) {} }
      if (sky) {
        if (sky.dome && sky.dome.parent) sky.dome.parent.remove(sky.dome);
        if (sky.clouds && sky.clouds.parent) sky.clouds.parent.remove(sky.clouds);
        if (sky.birds && sky.birds.parent) sky.birds.parent.remove(sky.birds);
      }
      if (group.parent) group.parent.remove(group);
      for (let i = 0; i < RR.ims.length; i++) RR.ims[i].dispose();
      for (let i = 0; i < geos.length; i++) geos[i].dispose();
      for (let i = 0; i < mats.length; i++) mats[i].dispose();
      for (let i = 0; i < RR.texs.length; i++) RR.texs[i].dispose();
    }

    // nettoyer les champs _h internes des spawns publics (copie sans _h pour le contrat, on les garde :
    // le gameplay ignore les champs en trop). On retire _h pour coller au contrat.
    for (let i = 0; i < creatures.length; i++) delete creatures[i]._h;
    for (let i = 0; i < foodTrees.length; i++) delete foodTrees[i]._h;
    for (let i = 0; i < parasols.length; i++) delete parasols[i]._h;

    // Index spatial (cellules de 16 m), une fois. Chaque disque va dans toutes les cellules
    // couvertes par son rayon + 1,6 m. solids / platforms et le rendu ne changent pas.
    function indexDiscs(items, margin) {
      const cell = 16, B = 1048576, map = new Map();
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it) continue;
        const rad = (it.r || 0) + margin;
        const x0 = Math.floor((it.x - rad) / cell), x1 = Math.floor((it.x + rad) / cell);
        const z0 = Math.floor((it.z - rad) / cell), z1 = Math.floor((it.z + rad) / cell);
        for (let ix = x0; ix <= x1; ix++) {
          const row = (ix + B) * (B * 2);
          for (let iz = z0; iz <= z1; iz++) {
            const k = row + (iz + B);
            let bucket = map.get(k);
            if (!bucket) map.set(k, bucket = []);
            bucket.push(it);
          }
        }
      }
      return { cell: cell, map: map };
    }
    const solidGrid = indexDiscs(solids, 1.6);
    const platGrid = indexDiscs(platforms, 1.6);

    const W = {
      heightAt,
      normalAt: normalAtH,
      waterAt: waterAtXY,
      isLand(x, z) {
        const h = heightAt(x, z);
        const w = waterAtXY(x, z);
        if (w == null) return h > 0.05;
        return h > w + 0.05;
      },
      solids, platforms, solidGrid, platGrid, spawns, slides: pubSlides, pirate: pirateApi,
      landContact, installWater, uninstallWater,
      update: updateAll, dispose,
      // extras (tests, pas dans le contrat strict)
      islands: ISLANDS.map((I) => ({ id: I.id, name: I.name, cx: I.cx, cz: I.cz, R: I.R, peak: I.peak, kind: I.kind })),
      trails: [trail],
      rivers: water.rivers.map((r) => ({
        name: r.name,
        mouth: r.pts[r.pts.length - 1],
        falls: r.falls,
        y0: r.y0,
      })),
      views,
      fallSpecs,
      buildMs: 0,
      group,
    };
    // pose initiale du bateau
    updateAll(0, 0, null);
    W.buildMs = performance.now() - t0;
    return W;
  }

  TT.Karaoun = { build };
})();
