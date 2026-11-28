// TOUTATOUR — slide.js : toboggan d'eau géant du niveau 7 « De la Lune à la Terre ».
// Tracé 3D (turtle horizontal + profil en long + relevé des virages + cascades), surface d'eau CPU exacte
// (fournisseur de TT.Water : la physique, les FX, la caméra et la nage lisent la surface du canal), parois
// solides (TT.Physics.setBanks), rendu (coque toon à bandes + encre, eau qui coule en shader, balises,
// anneaux, pylônes étoilés, tour de l'hélice) et rideaux des cascades (TT.Falls).
// API : voir CONTRACT_V3_slide.md. Dépend de THREE (r149), TT (core.js) ; TT.Falls à l'appel (facultatif).
(function () {
  'use strict';
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------------------------------------------------------------------------
  // Géométrie du canal (repère de la section : u le long de la surface, v vers le « haut » du canal)
  // ---------------------------------------------------------------------------
  const DS = 1;            // pas d'échantillonnage du tracé (m, abscisse horizontale)
  const BACK = 45;         // m de toboggan derrière s = 0 (grille de départ, mur du fond)
  const B = 12;            // demi-largeur du fond plat
  const RW = 4;            // rayon des parois arrondies
  const D = 1.2;           // profondeur d'eau au milieu
  const WT = 4.2;          // haut des parois au-dessus de l'eau
  const TH = 0.5;          // épaisseur de la coque
  const UW = B + Math.sqrt(RW * RW - (RW - D) * (RW - D)); // demi-largeur de l'eau le long de la surface (≈ 14.9 m)
  const LMAX = B + RW + TH + 1.6; // au-delà (latéral horizontal) : hors du toboggan
  const WALL_MARGIN = 1.5; // le centre du ski reste à ≥ 1,5 m du bord de l'eau
  const VBANK = 30, BMAX = 0.5; // vitesse de calcul du relevé (m/s), relevé max (rad)
  // cascades (même profil que falls.js : approche DD sur APPROACH m, rebord parabolique BRINK m)
  const FP = (TT.Falls && TT.Falls.profile) || { BRINK: 2.5, DD: 0.35, APPROACH: 40 };
  const CASC_PRE = 62, CASC_POOL = 38; // zone plate (avant lissage) avant la crête / après le rebord

  // ---------------------------------------------------------------------------
  // Construction du tracé
  // ---------------------------------------------------------------------------
  function design(layout, opts) {
    opts = opts || {};
    const yEnd = opts.yEnd != null ? opts.yEnd : 0;
    // éléments : { S, g } droite ; { R, a (deg, + = droite), g } arc ; { cascade: drop } ; tags: [{ u, kind, ... }]
    const els = [];
    let sCur = -BACK;
    els.push({ kind: 'S', L: BACK, g0: 0, g1: 0, s0: sCur, k: 0 });
    sCur += BACK;
    const cascades = [], tags = [];
    for (const e of layout) {
      if (e.cascade) {
        const s0 = sCur, L = CASC_PRE + FP.BRINK + CASC_POOL;
        els.push({ kind: 'S', L, g0: 0, g1: 0, s0, k: 0, flat: true });
        cascades.push({ crestS: s0 + CASC_PRE, drop: e.cascade });
        sCur += L;
        continue;
      }
      const g0 = Array.isArray(e.g) ? e.g[0] : e.g || 0, g1 = Array.isArray(e.g) ? e.g[1] : g0;
      let L, k = 0;
      if (e.S != null) L = e.S;
      else { L = e.R * Math.abs(e.a) * PI / 180; k = (e.a > 0 ? 1 : -1) / e.R; }
      const el = { kind: e.S != null ? 'S' : 'R', L, g0, g1, s0: sCur, k, R: e.R, a: e.a };
      els.push(el);
      if (e.tags) for (const t of e.tags) tags.push(Object.assign({}, t, { s: sCur + (t.u == null ? 0.5 : t.u) * L, el }));
      sCur += L;
    }
    const sEnd = sCur;
    const n = Math.floor((sEnd + BACK) / DS) + 1;
    const s0 = -BACK;
    const X = new Float64Array(n), Z = new Float64Array(n), Y = new Float64Array(n), TB = new Float64Array(n);
    const TX = new Float64Array(n), TZ = new Float64Array(n), HW = new Float64Array(n), FLOW = new Float64Array(n);
    const FOAM = new Float32Array(n), KS = new Float64Array(n), G = new Float64Array(n), KR = new Float64Array(n);
    // cap (yaw, 0 = −Z, + = gauche) intégré analytiquement : yaw(s) = yaw(s0 élément) − k·(s − s0)
    let ei = 0;
    const yawAt = (s) => {
      while (ei < els.length - 1 && s >= els[ei].s0 + els[ei].L) ei++;
      while (ei > 0 && s < els[ei].s0) ei--;
      const e = els[ei];
      return e.yaw0 - e.k * clamp(s - e.s0, 0, e.L);
    };
    let yaw = 0;
    for (const e of els) { e.yaw0 = yaw; yaw -= e.k * e.L; }
    ei = 0;
    let x = 0, z = BACK;
    for (let i = 0; i < n; i++) {
      const s = s0 + i * DS;
      const yw = yawAt(s);
      X[i] = x; Z[i] = z;
      TX[i] = -Math.sin(yw); TZ[i] = -Math.cos(yw);
      const ym = yawAt(s + 0.5 * DS);
      x += -Math.sin(ym) * DS; z += -Math.cos(ym) * DS;
      const e = els[ei];
      const u = e.L > 0 ? clamp((s - e.s0) / e.L, 0, 1) : 0;
      G[i] = e.g0 + (e.g1 - e.g0) * u;
      KR[i] = e.k;
    }
    // le point s = 0 est l'origine (repère du parcours) : recalage
    const i0 = Math.round(BACK / DS);
    const ox = X[i0], oz = Z[i0];
    for (let i = 0; i < n; i++) { X[i] -= ox; Z[i] -= oz; }
    for (const c of cascades) {
      const a = c.crestS - CASC_PRE, b = c.crestS + FP.BRINK + CASC_POOL;
      for (let i = 0; i < n; i++) { const s = s0 + i * DS; if (s >= a && s <= b) G[i] = 0; }
    }
    const box = (A, half) => {
      const out = new Float64Array(A.length), h = Math.round(half / DS);
      let acc = 0, cnt = 0;
      for (let i = -h; i <= h; i++) { const j = clamp(i, 0, A.length - 1); acc += A[j]; cnt++; }
      for (let i = 0; i < A.length; i++) {
        out[i] = acc / cnt;
        const jo = clamp(i - h, 0, A.length - 1), ji = clamp(i + h + 1, 0, A.length - 1);
        acc += A[ji] - A[jo];
      }
      return out;
    };
    const Gs = box(box(G, 10), 10);
    const Ks = box(box(KR, 22), 22);
    // hauteur : intégrale de la pente lissée + profils des cascades
    let yy = 0;
    for (let i = 0; i < n; i++) {
      Y[i] = yy;
      if (i < n - 1) yy -= 0.5 * (Gs[i] + Gs[i + 1]) * DS;
    }
    const cascDelta = (s) => {
      let d = 0;
      for (const c of cascades) {
        const u = s - c.crestS;
        if (u <= -FP.APPROACH) continue;
        if (u <= 0) { const k = sstep(-FP.APPROACH, 0, u); d -= FP.DD * k * k; }
        else if (u < FP.BRINK) { const k = u / FP.BRINK; d -= FP.DD + (c.drop - FP.DD) * k * k; }
        else d -= c.drop;
      }
      return d;
    };
    for (let i = 0; i < n; i++) Y[i] += cascDelta(s0 + i * DS);
    const lift = yEnd - Y[n - 1];
    for (let i = 0; i < n; i++) Y[i] += lift;
    for (let i = 0; i < n; i++) {
      const s = s0 + i * DS;
      const beta = clamp(Math.atan((VBANK * VBANK * Ks[i]) / 9.81), -BMAX, BMAX);
      TB[i] = -Math.tan(beta);
      KS[i] = Ks[i];
      HW[i] = UW * Math.cos(beta);
      const g = Gs[i];
      FLOW[i] = clamp(4 + 16 * g, 3, 11);
      let fo = 0;
      for (const c of cascades) {
        const u = s - c.crestS - FP.BRINK;
        if (u > -1 && u < 40) fo = Math.max(fo, 1 - sstep(4, 40, u));
        if (u > -14 && u <= -1) fo = Math.max(fo, 0.25 * sstep(-14, -1, u));
      }
      FOAM[i] = fo;
    }
    for (const c of cascades) {
      const i = Math.round((c.crestS - s0) / DS);
      c.x = X[i]; c.z = Z[i]; c.dirX = TX[i]; c.dirZ = TZ[i];
      c.yTop = Y[Math.round((c.crestS - FP.APPROACH - 2 - s0) / DS)];
      c.yBottom = c.yTop - c.drop;
      c.halfWidth = HW[i] + 0.4;
      c.s = c.crestS;
    }
    return { n, s0, ds: DS, sEnd, X, Z, Y, TB, TX, TZ, HW, FLOW, FOAM, KS, G: Gs, els, cascades, tags };
  }

  // ---------------------------------------------------------------------------
  // Objet toboggan
  // ---------------------------------------------------------------------------
  function create(layout, opts) {
    const D0 = design(layout, opts);
    const S = Object.assign(Object.create(proto), D0);
    S.sExit = D0.sEnd;
    S.refY = null;
    S.root = null;
    S._hint = 0;
    S._lo = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };
    S._best = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };
    buildHash(S);
    S.provider = (x, z, out, t, yHint) => S._provide(x, z, out, yHint);
    S.bank = (ski, out) => S._bank(ski, out);
    S.UW = UW; S.LMAX = LMAX; S.BACK = BACK;
    return S;
  }

  // grille de hachage : cellule → segments (i, i+1) dont la bande |lat| ≤ LMAX touche la cellule
  const CELL = 12;
  function buildHash(S) {
    const n = S.n;
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < n; i++) { minX = Math.min(minX, S.X[i]); maxX = Math.max(maxX, S.X[i]); minZ = Math.min(minZ, S.Z[i]); maxZ = Math.max(maxZ, S.Z[i]); }
    const pad = LMAX + 4;
    S.hx0 = minX - pad; S.hz0 = minZ - pad;
    S.hnx = Math.ceil((maxX - minX + 2 * pad) / CELL) + 1;
    S.hnz = Math.ceil((maxZ - minZ + 2 * pad) / CELL) + 1;
    const lists = new Array(S.hnx * S.hnz);
    for (let i = 0; i < n - 1; i++) {
      let ax = 1e9, bx = -1e9, az = 1e9, bz = -1e9;
      for (const j of [i, i + 1]) for (const sg of [-1, 1]) {
        const px = S.X[j] - S.TZ[j] * sg * pad, pz = S.Z[j] + S.TX[j] * sg * pad;
        ax = Math.min(ax, px); bx = Math.max(bx, px); az = Math.min(az, pz); bz = Math.max(bz, pz);
      }
      const cx0 = Math.floor((ax - S.hx0) / CELL), cx1 = Math.floor((bx - S.hx0) / CELL);
      const cz0 = Math.floor((az - S.hz0) / CELL), cz1 = Math.floor((bz - S.hz0) / CELL);
      for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
        const k = cz * S.hnx + cx;
        (lists[k] || (lists[k] = [])).push(i);
      }
    }
    const start = new Int32Array(S.hnx * S.hnz + 1);
    let tot = 0;
    for (let k = 0; k < lists.length; k++) { start[k] = tot; tot += lists[k] ? lists[k].length : 0; }
    start[lists.length] = tot;
    const items = new Int32Array(tot);
    for (let k = 0; k < lists.length; k++) if (lists[k]) items.set(lists[k], start[k]);
    S.hStart = start; S.hItems = items;
  }

  const proto = {
    // ---- échantillonnage le long de s (centre du canal) ----
    idx(s) { return clamp((s - this.s0) / this.ds, 0, this.n - 1.000001); },
    yAt(s) { const f = this.idx(s), i = f | 0, u = f - i; return this.Y[i] + (this.Y[i + 1] - this.Y[i]) * u; },
    tbAt(s) { const f = this.idx(s), i = f | 0, u = f - i; return this.TB[i] + (this.TB[i + 1] - this.TB[i]) * u; },
    hwAt(s) { const f = this.idx(s), i = f | 0, u = f - i; return this.HW[i] + (this.HW[i + 1] - this.HW[i]) * u; },
    gradeAt(s) { const f = this.idx(s), i = f | 0, u = f - i; return this.G[i] + (this.G[i + 1] - this.G[i]) * u; },
    flowAt(s) { const f = this.idx(s), i = f | 0, u = f - i; return this.FLOW[i] + (this.FLOW[i + 1] - this.FLOW[i]) * u; },
    pointAt(s, out) {
      const f = this.idx(s), i = f | 0, u = f - i;
      return out.set(this.X[i] + (this.X[i + 1] - this.X[i]) * u, this.Y[i] + (this.Y[i + 1] - this.Y[i]) * u, this.Z[i] + (this.Z[i + 1] - this.Z[i]) * u);
    },
    tangentAt(s, out) {
      const f = this.idx(s), i = f | 0, u = f - i;
      const x = this.TX[i] + (this.TX[i + 1] - this.TX[i]) * u, z = this.TZ[i] + (this.TZ[i + 1] - this.TZ[i]) * u;
      const l = Math.hypot(x, z) || 1;
      return out.set(x / l, 0, z / l);
    },
    // vrai si s est sur le toboggan (avant la sortie dans le lac)
    onSlide(s) { return s > this.s0 && s < this.sExit; },
    // points pour course.js : s = 0 → sExit + extra, pas de 1 m (au-delà de la sortie : ligne droite dans le lac)
    dense(extra) {
      const xs = [], zs = [];
      const i0 = Math.round(-this.s0 / this.ds);
      for (let i = i0; i < this.n; i++) { xs.push(this.X[i]); zs.push(this.Z[i]); }
      const tx = this.TX[this.n - 1], tz = this.TZ[this.n - 1];
      const lx = this.X[this.n - 1], lz = this.Z[this.n - 1];
      for (let k = 1; k <= Math.ceil(extra); k++) { xs.push(lx + tx * k); zs.push(lz + tz * k); }
      return { xs, zs };
    },
    // chemin 3D (centre de la surface) pour TT.Space : du départ à la sortie (dernier point = surface du lac)
    path3D(step) {
      const pts = [];
      const st = Math.max(1, Math.round((step || 4) / this.ds));
      for (let i = 0; i < this.n; i += st) pts.push({ x: this.X[i], y: this.Y[i], z: this.Z[i] });
      const L = this.n - 1;
      if ((L % st) !== 0) pts.push({ x: this.X[L], y: this.Y[L], z: this.Z[L] });
      return pts;
    },

    // ---- localisation d'un point (x, z) : segment, abscisse, latéral, hauteur de la surface ----
    // Quadrilatère réglé entre les lignes de section i et i+1 (mêmes sommets que le maillage de l'eau) :
    // Q = P(t) + R(t)·lat avec P, R interpolés linéairement → t racine de cross(Q − P(t), R(t)) = 0.
    _try(i, x, z, o) {
      const X = this.X, Z = this.Z, TX = this.TX, TZ = this.TZ;
      const px = X[i], pz = Z[i], dx = X[i + 1] - px, dz = Z[i + 1] - pz;
      const ax = x - px, az = z - pz;
      const al = ax * TX[i] + az * TZ[i];
      if (al < -1.5 || al > 2.5) return false;
      const r0x = -TZ[i], r0z = TX[i], drx = -TZ[i + 1] - r0x, drz = TX[i + 1] - r0z;
      const c0 = ax * r0z - az * r0x;
      const c1 = ax * drz - az * drx - (dx * r0z - dz * r0x);
      const c2 = -(dx * drz - dz * drx);
      let t;
      if (c2 > -1e-9 && c2 < 1e-9) t = c1 !== 0 ? -c0 / c1 : 0;
      else {
        const disc = c1 * c1 - 4 * c2 * c0;
        if (disc < 0) return false;
        const sq = Math.sqrt(disc);
        const t1 = (-c1 + sq) / (2 * c2), t2 = (-c1 - sq) / (2 * c2);
        t = Math.abs(t1 - 0.5) < Math.abs(t2 - 0.5) ? t1 : t2;
      }
      if (!(t >= -1e-6 && t <= 1 + 1e-6)) return false;
      const rx = r0x + drx * t, rz = r0z + drz * t;
      const qx = ax - dx * t, qz = az - dz * t;
      const lat = (qx * rx + qz * rz) / (rx * rx + rz * rz);
      if (lat > LMAX || lat < -LMAX) return false;
      const Y = this.Y, TB = this.TB;
      const tb = TB[i] + (TB[i + 1] - TB[i]) * t;
      o.i = i; o.t = t; o.s = this.s0 + (i + t) * this.ds; o.lat = lat; o.tb = tb;
      o.h = Y[i] + (Y[i + 1] - Y[i]) * t + lat * tb;
      o.hw = this.HW[i] + (this.HW[i + 1] - this.HW[i]) * t;
      let tx = TX[i] + (TX[i + 1] - TX[i]) * t, tz = TZ[i] + (TZ[i + 1] - TZ[i]) * t;
      const tl = Math.sqrt(tx * tx + tz * tz) || 1;
      tx /= tl; tz /= tl;
      const sl = Math.sqrt(dx * dx + dz * dz) || 1;
      const dhds = (Y[i + 1] - Y[i] + lat * (TB[i + 1] - TB[i])) / sl;
      o.tx = tx; o.tz = tz; o.dhds = dhds;
      o.gx = tx * dhds - tz * tb; // ∇h = T·dh/ds + R·tb, R = (−tz, tx)
      o.gz = tz * dhds + tx * tb;
      return true;
    },
    // out = objet de type _lo ; yHint départage les couches superposées (sinon refY, sinon la plus basse)
    locate(x, z, yHint, out) {
      out = out || this._lo;
      const yRef = yHint != null && yHint === yHint ? yHint : this.refY;
      // essai rapide autour du dernier segment trouvé
      const h0 = this._hint;
      for (let k = -2; k <= 3; k++) {
        const i = h0 + k;
        if (i < 0 || i >= this.n - 1) continue;
        if (this._try(i, x, z, out)) {
          if (yRef == null || (out.h - yRef < 30 && yRef - out.h < 30)) { this._hint = i; return true; }
          break;
        }
      }
      const cx = Math.floor((x - this.hx0) / CELL), cz = Math.floor((z - this.hz0) / CELL);
      if (cx < 0 || cz < 0 || cx >= this.hnx || cz >= this.hnz) return false;
      const k = cz * this.hnx + cx, a = this.hStart[k], b = this.hStart[k + 1];
      const bo = this._best;
      let found = false, bestScore = Infinity;
      for (let j = a; j < b; j++) {
        const i = this.hItems[j];
        if (!this._try(i, x, z, bo)) continue;
        const sc = yRef != null ? Math.abs(bo.h - yRef) : bo.h;
        if (sc < bestScore - 1e-6) {
          bestScore = sc; found = true;
          copyLoc(out, bo);
        }
      }
      if (found) this._hint = out.i;
      return found;
    },
    // fournisseur pour TT.Water.sample / heightAt / baseLevel
    _provide(x, z, out, yHint) {
      const o = this._lo;
      if (!this.locate(x, z, yHint, o)) return false;
      // à la sortie (dans le lac) : la mer prend le relais
      if (o.s >= this.sExit - 0.5) return false;
      out.height = o.h;
      const gx = o.gx, gz = o.gz, inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      if (out.normal) out.normal.set(-gx * inv, inv, -gz * inv);
      const f = this.flowAt(o.s);
      if (out.velocity) out.velocity.set(o.tx * f, o.dhds * f, o.tz * f);
      out.slide = 1;
      return true;
    },
    // contact paroi : out = { nx, nz (normale horizontale vers l'intérieur), pen (m) }
    contact(pos, out, margin, yHint) {
      const o = this._lo;
      if (!this.locate(pos.x, pos.z, yHint != null ? yHint : pos.y, o)) return false;
      if (o.s >= this.sExit - 2) return false; // sortie dans le lac : libre
      const m = margin == null ? WALL_MARGIN : margin;
      const lim = o.hw - m;
      const al = o.lat < 0 ? -o.lat : o.lat;
      const g = al - lim;
      // mur du fond (derrière la grille)
      const back = this.s0 + 4 - o.s;
      if (back > -0.35 && back >= g) {
        out.nx = o.tx; out.nz = o.tz; out.pen = back;
        return true;
      }
      if (g < -0.35) return false;
      const sg = o.lat >= 0 ? 1 : -1;
      out.nx = o.tz * sg; // −R·sg (R = (−tz, tx))
      out.nz = -o.tx * sg;
      out.pen = g;
      return true;
    },
    _bank(ski, out) {
      if (!ski || !ski.position) return false;
      return this.contact(ski.position, out, WALL_MARGIN + (ski.bankPad > 0 ? ski.bankPad : 0), ski.position.y);
    },
    // vitesse de l'eau (m/s, monde) au point pos (0 hors du toboggan)
    flowVel(pos, out) {
      const o = this._lo;
      if (!this.locate(pos.x, pos.z, pos.y, o) || o.s >= this.sExit - 0.5) return out.set(0, 0, 0);
      const f = this.flowAt(o.s);
      return out.set(o.tx * f, o.dhds * f, o.tz * f);
    },
  };
  function copyLoc(d, s) {
    d.i = s.i; d.t = s.t; d.s = s.s; d.lat = s.lat; d.h = s.h; d.gx = s.gx; d.gz = s.gz; d.tb = s.tb; d.hw = s.hw;
    d.tx = s.tx; d.tz = s.tz; d.dhds = s.dhds;
  }

  // ---------------------------------------------------------------------------
  // Rendu
  // ---------------------------------------------------------------------------
  const WATER_VS = `
attribute float aS;
attribute float aL;
attribute float aFlow;
attribute float aFoam;
varying float vS;
varying float vL;
varying float vFlow;
varying float vFoam;
varying vec3 vW;
#include <fog_pars_vertex>
void main() {
  vS = aS; vL = aL; vFlow = aFlow; vFoam = aFoam;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
  const WATER_FS = `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uLight;
uniform vec3 uFoamC;
varying float vS;
varying float vL;
varying float vFlow;
varying float vFoam;
varying vec3 vW;
#include <fog_pars_fragment>
float h1(float n) { return fract(sin(n) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = h1(i.x + i.y * 57.0), b = h1(i.x + 1.0 + i.y * 57.0), c = h1(i.x + (i.y + 1.0) * 57.0), d = h1(i.x + 1.0 + (i.y + 1.0) * 57.0);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
void main() {
  float lat = vL;              // -1..1 (bord gauche → bord droit)
  float al = abs(lat);
  float along = vS - uTime * vFlow * 1.15;   // l'eau file vers l'aval
  vec2 p = vec2(along * 0.11, lat * 3.2);
  float n = vn(p) * 0.6 + vn(p * 2.3 + vec2(3.1, 7.7)) * 0.4;
  float t = smoothstep(0.35, 0.75, n);
  vec3 col = mix(uDeep, uMid, 0.35 + 0.65 * (1.0 - al * al));
  col = mix(col, uMid * 1.12, step(0.55, t) * 0.6);
  // traits d'écoulement courts (tirets) qui filent vers l'aval, plus serrés au milieu
  float dash = vn(vec2(along * 0.21, lat * 15.0 + sin(along * 0.035 + lat * 2.0) * 2.2));
  float gate = vn(vec2(along * 0.045 + 11.0, lat * 4.5));
  float st = step(0.74, dash) * step(0.42, gate);
  col = mix(col, uLight, st * 0.75);
  // écume : bords (paroi), pied des cascades, petites crêtes
  float edge = smoothstep(0.80, 0.97, al + (n - 0.5) * 0.08);
  float foam = max(edge, vFoam * smoothstep(0.25, 0.6, n + vFoam * 0.4));
  foam = max(foam, step(0.93, n) * 0.8);
  col = mix(col, uFoamC, step(0.5, foam));
  float a = mix(0.80, 1.0, max(step(0.5, foam), st * 0.6));
  gl_FragColor = vec4(col, a);
  #include <fog_fragment>
}`;

  const BEACON_VS = `
attribute float aPh;
uniform float uTime;
varying vec3 vC;
#include <fog_pars_vertex>
void main() {
  float b = 0.55 + 0.45 * step(0.5, fract(uTime * 0.9 + aPh));
  vec3 ic = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
  ic = instanceColor;
  #endif
  vC = ic * (0.7 + 0.6 * b);
  vec4 wp = modelMatrix * instanceMatrix * vec4(position * (0.8 + 0.35 * b), 1.0);
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
  const BEACON_FS = `
varying vec3 vC;
#include <fog_pars_fragment>
void main() { gl_FragColor = vec4(vC, 1.0);
  #include <fog_fragment>
}`;

  const SHELL_PAL = {
    inner: 0x3fb4ff, bed: 0x8fdcff, rim: 0xffffff, out: [0xff5a7a, 0xffc93c, 0x6ad6ff, 0xb586ff, 0x5be08a], joint: 0x1f6fd0,
  };

  // profil de section (u, v, kind) — kind 0 : intérieur, 1 : extérieur, 2 : rebord
  function sectionProfile(hi) {
    const P = [];
    const na = hi ? 9 : 5;
    const ox = B + RW;
    const top = WT;
    // rebord gauche (demi-tube) extérieur → intérieur
    const rr = 0.5, rc = ox + TH * 0.5;
    const nr = hi ? 6 : 3;
    // extérieur gauche (bas → haut)
    const outArcC = -D + RW;
    P.push([-(ox + TH), outArcC, 1]);
    P.push([-(ox + TH), top, 1]);
    for (let k = 1; k < nr; k++) { const a = PI - (k / nr) * PI; P.push([-rc + Math.cos(a) * rr, top + Math.sin(a) * rr, 2]); }
    P.push([-ox, top, 0]);
    P.push([-ox, outArcC, 0]);
    for (let k = 1; k <= na; k++) { const a = PI + (k / na) * (PI / 2); P.push([-B + Math.cos(a) * RW, outArcC + Math.sin(a) * RW, 0]); }
    const nb = hi ? 8 : 4;
    for (let k = 1; k < nb; k++) P.push([-B + (2 * B * k) / nb, -D, 0]);
    for (let k = 0; k < na; k++) { const a = 1.5 * PI + (k / na) * (PI / 2); P.push([B + Math.cos(a) * RW, outArcC + Math.sin(a) * RW, 0]); }
    P.push([ox, outArcC, 0]);
    P.push([ox, top, 0]);
    for (let k = 1; k < nr; k++) { const a = PI - (k / nr) * PI; P.push([rc + Math.cos(a) * rr, top + Math.sin(a) * rr, 2]); }
    P.push([ox + TH, top, 1]);
    P.push([ox + TH, outArcC, 1]);
    // dessous extérieur
    for (let k = 1; k <= na; k++) { const a = (k / na) * (PI / 2); P.push([B + Math.cos(-a) * (RW + TH), outArcC + Math.sin(-a) * (RW + TH), 1]); }
    for (let k = 1; k < nb; k++) P.push([B - (2 * B * k) / nb, -D - TH, 1]);
    for (let k = 0; k < na; k++) { const a = 1.5 * PI - (k / na) * (PI / 2); P.push([-B + Math.cos(a) * (RW + TH), outArcC + Math.sin(a) * (RW + TH), 1]); }
    return P;
  }

  proto.build = function (root, opts) {
    opts = opts || {};
    const S = this;
    const hi = opts.quality !== 'low';
    const group = new THREE.Group();
    group.name = 'TT.Slide';
    group.userData.noUnderwater = true;
    root.add(group);
    S.root = group;
    const geoms = [], mats = [];
    S._geoms = geoms; S._mats = mats;
    const reg = (m) => { m.userData.noUnderwater = true; mats.push(m); return m; };
    const fogU = THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
    const U = { uTime: { value: 0 } };
    S._U = U;

    // ---- sections : abscisses des lignes de la coque (plus serrées sur le rebord des cascades) ----
    const stepS = hi ? 2 : 4;
    const rowsS = [];
    for (let s = S.s0; s <= S.sExit + 1e-6; s += stepS) rowsS.push(Math.min(s, S.sExit));
    for (const c of S.cascades) for (let u = -3; u <= FP.BRINK + 3; u += 0.5) rowsS.push(c.crestS + u);
    if (rowsS[rowsS.length - 1] < S.sExit - 0.01) rowsS.push(S.sExit);
    rowsS.sort((a, b) => a - b);
    for (let k = rowsS.length - 1; k > 0; k--) if (rowsS[k] - rowsS[k - 1] < 0.2) rowsS.splice(k, 1);

    const prof = sectionProfile(hi);
    const NP = prof.length;
    const _c = new THREE.Color();
    // tronçons de ~300 m (culling)
    const CH = 300;
    const shellMat = reg(TT.toon(0xffffff, { vertexColors: true, unique: true }));
    shellMat.onBeforeCompile = (sh) => {
      sh.vertexShader = 'attribute vec2 aSK;\nvarying vec2 vSK;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSK = aSK;');
      sh.fragmentShader = 'varying vec2 vSK;\n' + sh.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\n' +
        '{ float j = fract(vSK.x / 6.0); float joint = step(0.965, j);\n' +
        '  if (vSK.y < 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.07, 0.30, 0.62), joint * 0.85);\n' +
        '  else if (vSK.y < 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55, joint);\n' +
        '  else { float st = step(0.5, fract(vSK.x / 3.0)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.12, 0.2), st * 0.9); } }');
    };
    shellMat.customProgramCacheKey = () => 'ttSlideShell1';
    const inkMat = reg(new THREE.MeshBasicMaterial({ color: (TT.PALETTE && TT.PALETTE.ink) || 0x1d1a2e, side: THREE.BackSide }));
    const _p = new V3(), _e1 = new V3(), _e2 = new V3(), _c3 = new V3();
    const rowFrame = (s) => {
      S.pointAt(s, _p);
      const tb = S.tbAt(s);
      const f = S.idx(s), i = f | 0, u = f - i;
      let tx = S.TX[i] + (S.TX[i + 1] - S.TX[i]) * u, tz = S.TZ[i] + (S.TZ[i + 1] - S.TZ[i]) * u;
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const rx = -tz, rz = tx, k = 1 / Math.sqrt(1 + tb * tb);
      _e1.set(rx * k, tb * k, rz * k);
      _e2.set(-tb * rx * k, k, -tb * rz * k);
    };
    let ci = 0;
    S.chunks = [];
    while (ci < rowsS.length - 1) {
      let cj = ci;
      while (cj < rowsS.length - 1 && rowsS[cj] - rowsS[ci] < CH) cj++;
      const nR = cj - ci + 1;
      const pos = new Float32Array(nR * NP * 3), col = new Float32Array(nR * NP * 3), sk = new Float32Array(nR * NP * 2);
      for (let r = 0; r < nR; r++) {
        const s = rowsS[ci + r];
        rowFrame(s);
        const band = Math.floor((s - S.s0) / 15) % SHELL_PAL.out.length;
        for (let q = 0; q < NP; q++) {
          const [u, v, kind] = prof[q];
          const o = (r * NP + q) * 3;
          pos[o] = _p.x + _e1.x * u + _e2.x * v;
          pos[o + 1] = _p.y + _e1.y * u + _e2.y * v;
          pos[o + 2] = _p.z + _e1.z * u + _e2.z * v;
          if (kind === 0) _c.setHex(Math.abs(u) < B - 0.5 && v < -D + 0.05 ? SHELL_PAL.bed : SHELL_PAL.inner);
          else if (kind === 1) _c.setHex(SHELL_PAL.out[band]);
          else _c.setHex(SHELL_PAL.rim);
          col[o] = _c.r * 0.6; col[o + 1] = _c.g * 0.6; col[o + 2] = _c.b * 0.6;
          sk[(r * NP + q) * 2] = s - S.s0;
          sk[(r * NP + q) * 2 + 1] = kind;
        }
      }
      const idx = [];
      for (let r = 0; r < nR - 1; r++) for (let q = 0; q < NP; q++) {
        const q2 = (q + 1) % NP;
        const a = r * NP + q, b = r * NP + q2, c = (r + 1) * NP + q, d = (r + 1) * NP + q2;
        idx.push(a, b, c, b, d, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('aSK', new THREE.BufferAttribute(sk, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      geoms.push(g);
      const m = new THREE.Mesh(g, shellMat);
      m.name = 'slideShell';
      group.add(m);
      if (hi) {
        // encre : coque gonflée le long des normales, faces arrière
        const nrm = g.attributes.normal.array, ip = new Float32Array(pos.length);
        for (let k = 0; k < pos.length; k++) ip[k] = pos[k] + nrm[k] * 0.11;
        const gi = new THREE.BufferGeometry();
        gi.setAttribute('position', new THREE.BufferAttribute(ip, 3));
        gi.setIndex(idx);
        gi.computeBoundingSphere();
        geoms.push(gi);
        const mi = new THREE.Mesh(gi, inkMat);
        mi.name = 'slideInk';
        group.add(mi);
      }
      S.chunks.push({ s0: rowsS[ci], s1: rowsS[cj], mesh: m });
      ci = cj;
    }
    // mur du fond (derrière la grille) : éventail sur la section de départ
    {
      rowFrame(S.s0);
      const pos = [], idx = [];
      pos.push(_p.x + _e2.x * 1.5, _p.y + _e2.y * 1.5, _p.z + _e2.z * 1.5);
      for (let q = 0; q < NP; q++) { const [u, v] = prof[q]; pos.push(_p.x + _e1.x * u + _e2.x * v, _p.y + _e1.y * u + _e2.y * v, _p.z + _e1.z * u + _e2.z * v); }
      for (let q = 0; q < NP; q++) idx.push(0, 1 + q, 1 + ((q + 1) % NP));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      geoms.push(g);
      const m = new THREE.Mesh(g, reg(TT.toon(0xff5a7a, { side: THREE.DoubleSide, unique: true })));
      m.name = 'slideBackWall';
      group.add(m);
    }

    // ---- eau qui coule : ruban (mêmes lignes que l'échantillonnage CPU) ----
    {
      const NJ = hi ? 13 : 9;
      const waterMat = reg(new THREE.ShaderMaterial({
        uniforms: Object.assign({
          uTime: U.uTime,
          uDeep: { value: new THREE.Color(0x0f8fe0) }, uMid: { value: new THREE.Color(0x3fd0ff) },
          uLight: { value: new THREE.Color(0xc8f6ff) }, uFoamC: { value: new THREE.Color(0xf6ffff) },
        }, fogU),
        vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: true, fog: true, side: THREE.DoubleSide,
      }));
      S.waterMat = waterMat;
      const step = 1;
      let a = 0;
      const n = S.n;
      while (a < n - 1) {
        const b = Math.min(n - 1, a + 300);
        const nR = b - a + 1;
        const pos = new Float32Array(nR * NJ * 3), aS = new Float32Array(nR * NJ), aL = new Float32Array(nR * NJ), aF = new Float32Array(nR * NJ), aFo = new Float32Array(nR * NJ);
        for (let r = 0; r < nR; r++) {
          const i = a + r * step;
          const hw = S.HW[i] + 0.35, rx = -S.TZ[i], rz = S.TX[i];
          for (let j = 0; j < NJ; j++) {
            const l = -hw + (2 * hw * j) / (NJ - 1);
            const k = r * NJ + j;
            pos[k * 3] = S.X[i] + rx * l;
            pos[k * 3 + 1] = S.Y[i] + S.TB[i] * l;
            pos[k * 3 + 2] = S.Z[i] + rz * l;
            aS[k] = S.s0 + i * S.ds; aL[k] = l / (hw - 0.35); aF[k] = S.FLOW[i]; aFo[k] = S.FOAM[i];
          }
        }
        const idx = [];
        for (let r = 0; r < nR - 1; r++) for (let j = 0; j < NJ - 1; j++) {
          const q = r * NJ + j;
          idx.push(q, q + NJ, q + 1, q + 1, q + NJ, q + NJ + 1);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('aS', new THREE.BufferAttribute(aS, 1));
        g.setAttribute('aL', new THREE.BufferAttribute(aL, 1));
        g.setAttribute('aFlow', new THREE.BufferAttribute(aF, 1));
        g.setAttribute('aFoam', new THREE.BufferAttribute(aFo, 1));
        g.setIndex(idx);
        g.computeBoundingSphere();
        geoms.push(g);
        const m = new THREE.Mesh(g, waterMat);
        m.name = 'slideWater';
        m.renderOrder = -40;
        group.add(m);
        a = b;
      }
    }

    // ---- balises du rebord (clignotent), anneaux lumineux, pylônes étoilés, tour de l'hélice ----
    const ground = typeof opts.groundAt === 'function' ? opts.groundAt : null;
    const spaceTop = opts.spaceY != null ? opts.spaceY : -1e9; // au-dessus : « dans l'espace » (pas de sol)
    {
      const spacing = hi ? 10 : 16;
      const list = [];
      for (let s = S.s0 + 5; s < S.sExit - 5; s += spacing) list.push(s);
      const cnt = list.length * 2;
      const geo = new THREE.SphereGeometry(0.32, 8, 6);
      geoms.push(geo);
      const ph = new Float32Array(cnt);
      const bm = reg(new THREE.ShaderMaterial({ uniforms: Object.assign({ uTime: U.uTime }, fogU), vertexShader: BEACON_VS, fragmentShader: BEACON_FS, fog: true }));
      const im = new THREE.InstancedMesh(geo, bm, cnt);
      const cols = [0xff4d6d, 0xffd23f, 0x4dffb8, 0x5ab8ff, 0xff7af0];
      const m4 = new THREE.Matrix4();
      let k = 0;
      for (let q = 0; q < list.length; q++) {
        const s = list[q];
        rowFrame(s);
        for (const sg of [-1, 1]) {
          const u = sg * (B + RW + TH * 0.5), v = WT + 0.75;
          m4.makeTranslation(_p.x + _e1.x * u + _e2.x * v, _p.y + _e1.y * u + _e2.y * v, _p.z + _e1.z * u + _e2.z * v);
          im.setMatrixAt(k, m4);
          im.setColorAt(k, _c.setHex(cols[q % cols.length]));
          ph[k] = (q * 0.37 + (sg > 0 ? 0.5 : 0)) % 1;
          k++;
        }
      }
      im.geometry = geo.clone();
      geoms.push(im.geometry);
      im.geometry.setAttribute('aPh', new THREE.InstancedBufferAttribute(ph, 1));
      im.instanceMatrix.needsUpdate = true;
      im.frustumCulled = false;
      im.name = 'slideBeacons';
      group.add(im);
    }
    {
      // anneaux lumineux (espace) + pylônes étoilés (espace) / pylônes au sol (Terre)
      const ringS = [], pyl = [];
      for (let s = S.s0 + 60; s < S.sExit - 20; s += 110) {
        if (S.cascades.some((c) => Math.abs(s - c.crestS) < 30)) continue;
        if (S.yAt(s) > spaceTop) ringS.push(s);
      }
      for (let s = S.s0 + 20; s < S.sExit - 5; s += hi ? 45 : 70) {
        if (S.cascades.some((c) => s > c.crestS - 4 && s < c.crestS + FP.BRINK + 4)) continue;
        pyl.push(s);
      }
      if (ringS.length) {
        const tg = new THREE.TorusGeometry(B + RW + 3.2, 0.55, 8, hi ? 48 : 28);
        geoms.push(tg);
        const rm = reg(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
        const im = new THREE.InstancedMesh(tg, rm, ringS.length);
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new V3(1, 0.62, 1), t3 = new V3();
        const rc = [0x40e0ff, 0xff60d0, 0xffe040, 0x80ff90];
        for (let k = 0; k < ringS.length; k++) {
          const s = ringS[k];
          rowFrame(s);
          S.tangentAt(s, t3);
          t3.y = -S.gradeAt(s); t3.normalize();
          q.setFromUnitVectors(_e2.set(0, 0, 1), t3);
          S.pointAt(s, _p);
          _p.y += 1.5;
          m4.compose(_p, q, sc.set(1, 1, 1));
          im.setMatrixAt(k, m4);
          im.setColorAt(k, _c.setHex(rc[k % rc.length]));
        }
        im.instanceMatrix.needsUpdate = true;
        im.renderOrder = 5;
        im.name = 'slideRings';
        group.add(im);
      }
      // pylônes : cylindre (échelle Y = longueur) ; étoile au bout dans l'espace
      const cyl = new THREE.CylinderGeometry(0.7, 1.0, 1, hi ? 10 : 6);
      cyl.translate(0, -0.5, 0);
      geoms.push(cyl);
      const starShape = new THREE.Shape();
      for (let k = 0; k < 10; k++) { const a = (k / 10) * PI * 2 + PI / 2, r = k % 2 ? 1.1 : 2.6; if (k === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      const starG = new THREE.ExtrudeGeometry(starShape, { depth: 0.8, bevelEnabled: false });
      starG.translate(0, 0, -0.4);
      geoms.push(starG);
      const pm = reg(TT.toon(0xb9c6ff, { unique: true }));
      const sm = reg(TT.toon(0xffd84a, { unique: true }));
      const pIM = new THREE.InstancedMesh(cyl, pm, pyl.length * 2);
      const sIM = new THREE.InstancedMesh(starG, sm, pyl.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new V3();
      let np = 0, ns = 0;
      const tl = { i: 0, t: 0, s: 0, lat: 0, h: 0, gx: 0, gz: 0, tb: 0, hw: 0, tx: 0, tz: 0, dhds: 0 };
      for (const s of pyl) {
        rowFrame(s);
        const y0 = S.yAt(s) - D - TH;
        S.pointAt(s, _p);
        let gy = ground && y0 < spaceTop ? ground(_p.x, _p.z) : null;
        const inSpace = gy == null || !(gy === gy);
        let len = inSpace ? 14 : Math.max(0, y0 - gy + 1);
        if (len > 900) len = 14;
        // pas de pylône qui traverse une autre partie du toboggan (hélice)
        let blocked = false;
        for (let d = 4; d < len && !blocked; d += 6) {
          if (S.locate(_p.x, _p.z, y0 - d, tl) && Math.abs(tl.s - s) > 50 && tl.h < y0 - 2 && tl.h > y0 - len - 6) blocked = true;
        }
        if (blocked) len = Math.min(len, 10);
        if (len < 1) continue;
        for (const sg of [-0.55, 0.55]) {
          // sous le fond relevé : sommet sur la face inférieure de la coque (repère de section)
          const u = sg * B, v = -(D + TH) + 0.15;
          const tx = _p.x + _e1.x * u + _e2.x * v, ty = _p.y + _e1.y * u + _e2.y * v, tz = _p.z + _e1.z * u + _e2.z * v;
          m4.compose(_c3.set(tx, ty, tz), q.identity(), sc.set(1, len + (ty - y0), 1));
          pIM.setMatrixAt(np++, m4);
        }
        if (inSpace || len <= 14) {
          q.setFromAxisAngle(_e1.set(0, 1, 0), Math.atan2(S.TX[Math.round(S.idx(s))], S.TZ[Math.round(S.idx(s))]));
          m4.compose(_e2.set(_p.x, y0 - len - 0.6, _p.z), q, sc.set(1.4, 1.4, 1.4));
          sIM.setMatrixAt(ns++, m4);
        }
      }
      pIM.count = np; sIM.count = ns;
      pIM.instanceMatrix.needsUpdate = true; sIM.instanceMatrix.needsUpdate = true;
      pIM.name = 'slidePylons'; sIM.name = 'slideStars';
      group.add(pIM, sIM);
      // tour au centre de l'hélice (grands virages de plus de 300°) + rayons vers le toboggan
      for (const e of S.els) {
        if (e.kind !== 'R' || Math.abs(e.a) < 300) continue;
        const sm0 = e.s0 + 0.5 * PI / 180 * e.R * 30;
        S.pointAt(e.s0, _p);
        const ti = Math.round(S.idx(e.s0));
        const sg = e.k > 0 ? 1 : -1;
        const cx = _p.x - S.TZ[ti] * sg * e.R, cz = _p.z + S.TX[ti] * sg * e.R; // centre (côté intérieur)
        const yTop = S.yAt(e.s0) + 70, yBot = S.yAt(e.s0 + e.L) - 60;
        const tw = new THREE.CylinderGeometry(9, 12, yTop - yBot, hi ? 24 : 12, 1);
        geoms.push(tw);
        const twm = new THREE.Mesh(tw, reg(TT.toon(0xf3f0ff, { unique: true })));
        twm.position.set(cx, (yTop + yBot) / 2, cz);
        twm.name = 'slideTower';
        group.add(twm);
        if (hi) { const o = TT.addOutline(twm, 0.35); o.userData.noUnderwater = true; }
        const cap = new THREE.ConeGeometry(14, 30, hi ? 24 : 12);
        geoms.push(cap);
        const capm = new THREE.Mesh(cap, reg(TT.toon(0xff5a7a, { unique: true })));
        capm.position.set(cx, yTop + 15, cz);
        group.add(capm);
        const st = new THREE.Mesh(starG, sm);
        st.scale.setScalar(4);
        st.position.set(cx, yTop + 38, cz);
        st.name = 'slideTowerStar';
        S._towerStar = st;
        group.add(st);
        // anneaux de couleur sur la tour
        for (let k = 0; k < 6; k++) {
          const rg = new THREE.TorusGeometry(10.6, 0.9, 8, hi ? 32 : 16);
          rg.rotateX(PI / 2);
          geoms.push(rg);
          const rmm = new THREE.Mesh(rg, reg(TT.toon(SHELL_PAL.out[k % 5], { unique: true })));
          rmm.position.set(cx, yBot + ((k + 0.5) / 6) * (yTop - yBot), cz);
          group.add(rmm);
        }
        // rayons : de la tour au mur intérieur du toboggan tous les 40°
        const nSp = Math.floor(Math.abs(e.a) / 40);
        const box = new THREE.BoxGeometry(1.2, 1.2, 1);
        box.translate(0, 0, 0.5);
        geoms.push(box);
        const spIM = new THREE.InstancedMesh(box, pm, nSp);
        for (let k = 0; k < nSp; k++) {
          const s = e.s0 + (k + 0.5) * (e.L / nSp);
          S.pointAt(s, _p);
          const i = Math.round(S.idx(s));
          const wx = _p.x - S.TZ[i] * sg * (B + RW + TH), wz = _p.z + S.TX[i] * sg * (B + RW + TH);
          const wy = _p.y + S.TB[i] * sg * (B + RW) * 0.98 - 1.5;
          const dx = wx - cx, dz = wz - cz, dl = Math.hypot(dx, dz) - 10;
          q.setFromAxisAngle(_e1.set(0, 1, 0), Math.atan2(dx, dz));
          m4.compose(_e2.set(cx + (dx / (dl + 10)) * 10, wy, cz + (dz / (dl + 10)) * 10), q, sc.set(1, 1, dl));
          spIM.setMatrixAt(k, m4);
        }
        spIM.instanceMatrix.needsUpdate = true;
        spIM.name = 'slideSpokes';
        group.add(spIM);
        void sm0;
      }
    }

    // ---- cascades : rideau d'eau, écume, brume, arc-en-ciel (falls.js, sans rochers) ----
    if (TT.Falls && TT.Falls.build && S.cascades.length) {
      try {
        S.fallsFx = TT.Falls.build(group, {
          falls: S.cascades.map((c) => ({ x: c.x, z: c.z, dirX: c.dirX, dirZ: c.dirZ, halfWidth: c.halfWidth, bow: 0, drop: c.drop, yTop: c.yTop })),
          quality: hi ? 'high' : 'low', seed: 7, rocks: false,
        });
      } catch (e) {
        console.warn('[Slide] Falls.build', e);
        S.fallsFx = null;
      }
    }
    group.traverse((o) => { o.userData.noUnderwater = true; });
    return group;
  };

  // ---------------------------------------------------------------------------
  // Obstacles doux et rigolos : météorites en mousse, ballons-planètes
  // ---------------------------------------------------------------------------
  function createObstacle(type) {
    const g = new THREE.Group();
    g.name = 'slideObstacle:' + type;
    let radius = 1.8;
    let spin = null;
    if (type === 'planetBalloon') {
      const cols = [0xffb84a, 0x6ad6ff, 0xff7aa8, 0x9dff7a];
      const c = cols[(Math.random() * cols.length) | 0];
      const body = TT.toonMesh(new THREE.SphereGeometry(1.5, 20, 14), c, 0.06);
      body.position.y = 2.1;
      const ring = TT.toonMesh(new THREE.TorusGeometry(2.3, 0.22, 8, 28), 0xfff1c4, 0.04);
      ring.rotation.x = PI / 2 - 0.35;
      ring.position.y = 2.1;
      const knot = TT.toonMesh(new THREE.ConeGeometry(0.25, 0.4, 8), c, 0.02);
      knot.position.y = 0.45; knot.rotation.x = PI;
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 4), TT.toon(0xffffff));
      str.position.y = 0.35;
      // petit flotteur
      const fl = TT.toonMesh(new THREE.TorusGeometry(0.55, 0.22, 8, 16), 0xffffff, 0.03);
      fl.rotation.x = PI / 2;
      g.add(body, ring, knot, str, fl);
      radius = 1.9;
      spin = body;
    } else {
      // météorite en mousse : boule cabossée violette/rose avec cratères
      const geo = new THREE.IcosahedronGeometry(1.6, 2);
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.13 * Math.sin(x * 3.1 + z * 1.7) * Math.cos(y * 2.6 - x) + 0.07 * Math.sin(z * 5.3 + y * 4.1);
        p.setXYZ(i, x * k, y * k * 0.9, z * k);
      }
      geo.computeVertexNormals();
      const body = TT.toonMesh(geo, 0xb07cff, 0.06);
      body.position.y = 0.9;
      for (let k = 0; k < 5; k++) {
        const cr = TT.toonMesh(new THREE.CylinderGeometry(0.42, 0.3, 0.12, 12), 0xff8fd8, 0);
        const a = k * 1.3, b = (k % 3) * 0.7 - 0.5;
        cr.position.set(Math.cos(a) * Math.cos(b) * 1.55, 0.9 + Math.sin(b) * 1.4, Math.sin(a) * Math.cos(b) * 1.55);
        cr.lookAt(0, 0.9, 0); cr.rotateX(PI / 2);
        body.add(cr); cr.position.sub(body.position);
      }
      // yeux rigolos
      for (const sx of [-0.45, 0.45]) {
        const eye = TT.toonMesh(new THREE.SphereGeometry(0.28, 10, 8), 0xffffff, 0.02);
        eye.position.set(sx, 0.45, -1.4);
        const pu = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), TT.toon(0x1d1a2e));
        pu.position.set(0, 0, -0.2);
        eye.add(pu);
        body.add(eye);
      }
      g.add(body);
      radius = 1.9;
      spin = body;
    }
    g.traverse((o) => { o.userData.noUnderwater = true; });
    return {
      group: g, radius,
      update(t) { if (spin) { spin.rotation.y = t * 0.6; spin.position.y = (type === 'planetBalloon' ? 2.1 : 0.9) + 0.18 * Math.sin(t * 1.7); } },
    };
  }

  // ---------------------------------------------------------------------------
  proto.update = function (dt, time, camera) {
    if (this._U) this._U.uTime.value = time % 1000;
    if (this.fallsFx) { try { this.fallsFx.update(dt, time, camera); } catch (e) { this.fallsFx = null; } }
    if (this._towerStar) this._towerStar.rotation.y = time * 0.8;
    if (camera && camera.position) this.refY = camera.position.y;
  };
  proto.dispose = function () {
    if (this.fallsFx) { try { this.fallsFx.dispose(); } catch (e) {} this.fallsFx = null; }
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    for (const g of this._geoms || []) g.dispose();
    for (const m of this._mats || []) m.dispose();
    this._geoms = []; this._mats = [];
    this.root = null;
  };

  TT.Slide = { create, design, createObstacle, dims: { B, RW, D, WT, TH, UW, LMAX, BACK, WALL_MARGIN } };
})();
