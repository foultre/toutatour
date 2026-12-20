// TOUTATOUR — tube.js : tunnels transparents sous la mer du niveau 10 « Le Tunnel des Abysses ».
// Chaque tube est un cylindre (section verticale, rayon R) qui suit le tracé entre s0 et s1 : l'eau y descend en pente
// douce de la mer (W = 0) aux abysses (W = −depth), file au fond en ondulant, puis remonte. La physique, la caméra et les
// FX lisent la surface par T.provider (choix mer / tube géométrique, d'après yHint) ; les parois sont dans T.bank.
// API : voir CONTRACT_V5_abysses.md. Dépend de THREE (r149), core.js et water.js (TT.Water.abyssGLSL, setTube).
(function () {
  'use strict';
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // ---------------------------------------------------------------------------
  // Géométrie
  // ---------------------------------------------------------------------------
  const R = 10;                 // rayon intérieur du verre
  const AXIS = 3.5;             // axe au-dessus de l'eau du tube
  const HW = Math.sqrt(R * R - AXIS * AXIS); // demi-largeur de l'eau (≈ 9,37 m)
  const GMAX = 0.28;            // pente maximale
  const E1 = 60, E2 = 35;       // longueur des raccords de pente : à l'embouchure (bosse), au fond (creux)
  const WAVE_A = 1.4, WAVE_L = 72; // ondulations du fond : crête à creux, longueur visée
  const BLEND = 26;             // m depuis l'embouchure où l'eau du tube rejoint la houle de la mer
  const FUNNEL = 70;            // entonnoir flottant avant l'entrée
  const PRE = 78, POST = 24;    // m de tracé échantillonnés avant l'entrée / après la sortie
  const DS = 2;
  const LATMAX = 42;            // demi-bande de la table de hachage
  const WALL = 1.6;             // le centre du ski reste à ≥ 1,6 m du verre
  const CELL = 14;

  function profileFor(len, depth) {
    let D = Math.max(6, depth), e1 = E1, e2 = E2, g = GMAX;
    const half = len / 2 - 3;
    let k = (half - D / g) / ((e1 + e2) / 2);
    if (k < 1) { k = Math.max(0.65, k); e1 *= k; e2 *= k; }
    const need = D / g + (e1 + e2) / 2;
    if (need > half) D = g * (half - (e1 + e2) / 2); // tube trop court : moins profond plutôt que plus raide
    let lc = D / g - (e1 + e2) / 2;
    if (lc < 0) { lc = 0; g = (2 * D) / (e1 + e2); }
    const L = e1 + lc + e2, flat = len - 2 * L;
    const long = flat > 400; // tunnel géant : longues bosses, façon montagnes russes
    const waves = flat > 55 ? Math.max(1, Math.round(flat / (long ? 140 : WAVE_L))) : 0;
    return { len, D, e1, e2, lc, g, L, flat, waves, A: waves ? (long ? 6 : WAVE_A) : 0 };
  }
  // surface W à la distance u de l'entrée (0..len) ; même formule que le shader de la mer (water.js, ttTubeW) près des bouches
  function profY(p, u) {
    if (u <= 0 || u >= p.len) return 0;
    const m = u < p.len - u ? u : p.len - u;
    if (m < p.e1) return (-p.g * m * m) / (2 * p.e1);
    if (m < p.e1 + p.lc) return -p.g * (m - p.e1 / 2);
    if (m < p.L) { const v = p.L - m; return -p.D + (p.g * v * v) / (2 * p.e2); }
    return p.waves ? -p.D - 0.5 * p.A * (1 - Math.cos((2 * PI * p.waves * (u - p.L)) / p.flat)) : -p.D;
  }
  // dW/ds (signée : < 0 en descente)
  function profDY(p, u) {
    if (u <= 0 || u >= p.len) return 0;
    const first = u < p.len - u, m = first ? u : p.len - u, sg = first ? -1 : 1;
    if (m < p.e1) return (sg * p.g * m) / p.e1;
    if (m < p.e1 + p.lc) return sg * p.g;
    if (m < p.L) return (sg * p.g * (p.L - m)) / p.e2;
    if (!p.waves) return 0;
    const k = (2 * PI * p.waves) / p.flat;
    return -0.5 * p.A * k * Math.sin(k * (u - p.L));
  }

  function create(path, defs) {
    const T = Object.create(proto);
    T.R = R; T.AXIS = AXIS; T.HW = HW; T.FUNNEL = FUNNEL; T.WALL = WALL;
    T.trackHalf = (path.width > 0 ? path.width : 40) / 2;
    T._path = path;
    T.tubes = [];
    T.cuts = []; // découpe de la nappe de mer (water.js) : { x, z, dx, dz (vers l'intérieur du tube), E, g, k (courbure) }
    const p = new V3(), q = new V3(), t = new V3();
    let n = 0;
    const list = defs.slice().sort((a, b) => a.s0 - b.s0);
    for (const d of list) {
      const len = d.s1 - d.s0, pr = profileFor(len, d.depth);
      const tb = { s0: d.s0, s1: d.s1, len, depth: pr.D + pr.A, mouths: [], prof: pr, i0: n, n: Math.ceil((len + PRE + POST) / DS) + 1, index: T.tubes.length };
      for (let e = 0; e < 2; e++) {
        const s = e ? d.s1 : d.s0;
        path.pointAt(s, p); path.tangentAt(s, t);
        tb.mouths.push({ x: p.x, z: p.z, dirX: t.x, dirZ: t.z, s, exit: !!e }); // dir = sens de la course
        const sg = e ? -1 : 1, dx = t.x * sg, dz = t.z * sg;
        path.pointAt(s + sg * 80, q);
        const lat = (q.x - p.x) * -dz + (q.z - p.z) * dx;
        T.cuts.push({ x: p.x, z: p.z, dx, dz, E: pr.e1, g: pr.g, k: (2 * lat) / 6400, tube: tb.index, exit: !!e });
      }
      n += tb.n;
      T.tubes.push(tb);
    }
    const X = (T.X = new Float64Array(n)), Z = (T.Z = new Float64Array(n)), TX = (T.TX = new Float64Array(n)), TZ = (T.TZ = new Float64Array(n));
    const TI = (T.TI = new Int16Array(n)), SS = (T.SS = new Float64Array(n));
    for (const tb of T.tubes) for (let i = 0; i < tb.n; i++) {
      const k = tb.i0 + i, s = tb.s0 - PRE + i * DS;
      path.pointAt(s, p); path.tangentAt(s, t);
      X[k] = p.x; Z[k] = p.z; TX[k] = t.x; TZ[k] = t.z; TI[k] = tb.index; SS[k] = s;
    }
    T.n = n;
    buildHash(T);
    T._hint = -1;
    const mk = () => ({ i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: 0, axisY: 0, r: 0 });
    T._a = mk(); T._b = mk(); T._c = mk();
    T._sea = { height: 0, normal: new V3(0, 1, 0), velocity: new V3() };
    T.provider = (x, z, out, tm, yHint) => T._provide(x, z, out, tm, yHint);
    T.bank = (ski, out) => T._bank(ski, out);
    T.root = null;
    return T;
  }

  function buildHash(T) {
    const n = T.n;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, T.X[i]); x1 = Math.max(x1, T.X[i]); z0 = Math.min(z0, T.Z[i]); z1 = Math.max(z1, T.Z[i]); }
    const pad = LATMAX + 2;
    T.hx0 = x0 - pad; T.hz0 = z0 - pad;
    T.hnx = n ? Math.ceil((x1 - x0 + 2 * pad) / CELL) + 1 : 0;
    T.hnz = n ? Math.ceil((z1 - z0 + 2 * pad) / CELL) + 1 : 0;
    const lists = new Array(T.hnx * T.hnz);
    for (let i = 0; i < n - 1; i++) {
      if (T.TI[i] !== T.TI[i + 1]) continue;
      // découpe de la bande latérale en tronçons : boîtes englobantes serrées même sur les diagonales
      for (let l = -LATMAX; l < LATMAX; l += 6) {
        let ax = 1e9, bx = -1e9, az = 1e9, bz = -1e9;
        for (let j = i; j <= i + 1; j++) for (let q = 0; q < 2; q++) {
          const la = l + q * 6, px = T.X[j] - T.TZ[j] * la, pz = T.Z[j] + T.TX[j] * la;
          ax = Math.min(ax, px); bx = Math.max(bx, px); az = Math.min(az, pz); bz = Math.max(bz, pz);
        }
        for (let cz = Math.floor((az - T.hz0) / CELL); cz <= Math.floor((bz - T.hz0) / CELL); cz++)
          for (let cx = Math.floor((ax - T.hx0) / CELL); cx <= Math.floor((bx - T.hx0) / CELL); cx++) {
            if (cx < 0 || cz < 0 || cx >= T.hnx || cz >= T.hnz) continue;
            const k = cz * T.hnx + cx, L = lists[k] || (lists[k] = []);
            if (L[L.length - 1] !== i) L.push(i);
          }
      }
    }
    const start = new Int32Array(lists.length + 1);
    let tot = 0;
    for (let k = 0; k < lists.length; k++) { start[k] = tot; tot += lists[k] ? lists[k].length : 0; }
    start[lists.length] = tot;
    const items = new Int32Array(tot);
    for (let k = 0; k < lists.length; k++) if (lists[k]) items.set(lists[k], start[k]);
    T.hStart = start; T.hItems = items;
  }

  const proto = {
    // ---- le long du tracé ----
    inTube(s) {
      const A = this.tubes;
      for (let i = 0; i < A.length; i++) if (s >= A[i].s0 && s <= A[i].s1) return i;
      return -1;
    },
    yAt(s) { const i = this.inTube(s); return i < 0 ? 0 : profY(this.tubes[i].prof, s - this.tubes[i].s0); },
    // pente : > 0 en DESCENTE, < 0 en montée (même convention que TT.Slide) ; dhdsAt = dW/ds signée
    gradeAt(s) { return -this.dhdsAt(s); },
    dhdsAt(s) { const i = this.inTube(s); return i < 0 ? 0 : profDY(this.tubes[i].prof, s - this.tubes[i].s0); },
    // demi-largeur où le CENTRE d'un ski peut aller (tube) ; null dehors
    hwAt(s) { return this.inTube(s) < 0 ? null : HW - WALL; },
    // demi-largeur de l'entonnoir flottant (position des boudins) ; null hors entonnoir
    funnelHwAt(s) {
      const A = this.tubes;
      for (let i = 0; i < A.length; i++) { const u = A[i].s0 - s; if (u > 0 && u <= FUNNEL) return this._funnel(u); }
      return null;
    },
    _funnel(u) { // u = distance à l'embouchure
      const k = sstep(0, 1, u / FUNNEL), l = u / FUNNEL;
      return HW + 0.4 + (this.trackHalf + 3 - HW) * (0.55 * k + 0.45 * l);
    },
    ceilAt(s) { return this.yAt(s) + AXIS + R; },
    // vitesse du courant le long du tube (m/s) : il aide en descente et surtout en montée
    flowAt(s) { const d = this.dhdsAt(s); return 6 + (d > 0 ? 26 * d : -8 * d); },
    axisAt(s, out) { // centre du tube (3D) ; hors des tubes : AXIS au-dessus de la mer
      this._path.pointAt(s, out);
      out.y = this.yAt(s) + AXIS;
      return out;
    },

    // ---- localisation ----
    _try(i, x, z, o) {
      const X = this.X, Z = this.Z, TX = this.TX, TZ = this.TZ;
      if (this.TI[i] !== this.TI[i + 1]) return false;
      const px = X[i], pz = Z[i], dx = X[i + 1] - px, dz = Z[i + 1] - pz, ax = x - px, az = z - pz;
      const r0x = -TZ[i], r0z = TX[i], drx = -TZ[i + 1] - r0x, drz = TX[i + 1] - r0z;
      const c0 = ax * r0z - az * r0x;
      const c1 = ax * drz - az * drx - (dx * r0z - dz * r0x);
      const c2 = -(dx * drz - dz * drx);
      let t;
      if (c2 > -1e-9 && c2 < 1e-9) t = c1 !== 0 ? -c0 / c1 : -1;
      else {
        const disc = c1 * c1 - 4 * c2 * c0;
        if (disc < 0) return false;
        const qn = -0.5 * (c1 + (c1 < 0 ? -1 : 1) * Math.sqrt(disc)); // racine stable quand c2 → 0
        const t1 = qn / c2, t2 = qn !== 0 ? c0 / qn : -1;
        t = Math.abs(t1 - 0.5) < Math.abs(t2 - 0.5) ? t1 : t2;
      }
      if (!(t >= -1e-6 && t <= 1 + 1e-6)) return false;
      const rx = r0x + drx * t, rz = r0z + drz * t;
      const lat = ((ax - dx * t) * rx + (az - dz * t) * rz) / (rx * rx + rz * rz);
      if (lat > LATMAX || lat < -LATMAX) return false;
      let tx = TX[i] + (TX[i + 1] - TX[i]) * t, tz = TZ[i] + (TZ[i + 1] - TZ[i]) * t;
      const tl = Math.sqrt(tx * tx + tz * tz) || 1;
      o.i = i; o.t = t; o.lat = lat; o.tx = tx / tl; o.tz = tz / tl; o.tube = this.TI[i];
      o.s = this.SS[i] + t * DS;
      return true;
    },
    // segment (tube, entonnoir ou abords) contenant (x, z) ; vertical ignoré
    _find(x, z, o) {
      const h = this._hint;
      if (h >= 0) for (let k = 0; k < 5; k++) {
        const i = h + (k & 1 ? -((k + 1) >> 1) : k >> 1);
        if (i < 0 || i >= this.n - 1) continue;
        if (this._try(i, x, z, o) && o.lat < R + 4 && o.lat > -R - 4) { this._hint = i; return this._fill(o); }
      }
      const cx = Math.floor((x - this.hx0) / CELL), cz = Math.floor((z - this.hz0) / CELL);
      if (!(cx >= 0 && cz >= 0 && cx < this.hnx && cz < this.hnz)) return false;
      const k = cz * this.hnx + cx, b = this.hStart[k + 1], c = this._c;
      let best = Infinity;
      for (let j = this.hStart[k]; j < b; j++) {
        if (!this._try(this.hItems[j], x, z, c)) continue;
        const al = c.lat < 0 ? -c.lat : c.lat;
        if (al < best) { best = al; o.i = c.i; o.t = c.t; o.lat = c.lat; o.tx = c.tx; o.tz = c.tz; o.tube = c.tube; o.s = c.s; }
      }
      if (best === Infinity) return false;
      this._hint = o.i;
      return this._fill(o);
    },
    _fill(o) {
      const tb = this.tubes[o.tube];
      o.u = o.s - tb.s0;
      o.h = profY(tb.prof, o.u);
      o.dhds = profDY(tb.prof, o.u);
      o.grade = -o.dhds;
      o.axisY = o.h + AXIS;
      return true;
    },
    locate(x, y, z, out) {
      out = out || this._b;
      if (!(y === y) || !this._find(x, z, out)) return false;
      const dy = y - out.axisY;
      out.r = Math.sqrt(out.lat * out.lat + dy * dy);
      return out.u >= 0 && out.u <= this.tubes[out.tube].len && out.r < R + 0.5;
    },
    // Le point est-il servi par l'eau du tube ? Cylindre R + 0,5, sauf près de la paroi quand la mer et l'eau du tube sont
    // à des hauteurs différentes : un point voisin de W y reste (coque qui frotte le verre), un point voisin de la mer reste en mer.
    _wet(o, y) {
      if (!(o.u >= 0 && o.u <= this.tubes[o.tube].len)) return false;
      const dy = y - o.axisY, r = (o.r = Math.sqrt(o.lat * o.lat + dy * dy));
      let m = 0.5;
      if (o.h < -2) {
        const dw = y > o.h ? y - o.h : o.h - y, ds = y > 0 ? y : -y;
        m = dw <= ds || y < -8 ? 3.5 : dy > 6 ? -1.4 : -0.3; // dy > 6 : sur le dos du tube, côté mer
      }
      return r < R + m;
    },
    insideK(pos) {
      const o = this._b;
      if (!pos || !this._find(pos.x, pos.z, o)) return 0;
      const len = this.tubes[o.tube].len, u = o.u < len - o.u ? o.u : len - o.u;
      if (u <= -3) return 0;
      const dy = pos.y - o.axisY, r = Math.sqrt(o.lat * o.lat + dy * dy);
      return sstep(-3, 16, u) * (1 - sstep(R, R + 2, r));
    },

    // ---- fournisseur de surface ----
    _provide(x, z, out, tm, yHint) {
      const o = this._a;
      if (yHint == null || !(yHint === yHint) || !this._find(x, z, o) || !this._wet(o, yHint)) {
        if (out.tube) out.tube = 0;
        return false;
      }
      const len = this.tubes[o.tube].len, m = o.u < len - o.u ? o.u : len - o.u;
      const f = this.flowAt(o.s);
      let h = o.h, gx = o.tx * o.dhds, gz = o.tz * o.dhds;
      let vx = o.tx * f, vy = o.dhds * f, vz = o.tz * f;
      if (m < BLEND) { // raccord avec la houle : k = 0 à l'embouchure → 1 à BLEND (même mélange dans le shader du ruban)
        const q = m / BLEND, k = q * q * (3 - 2 * q), a = this._sea;
        TT.Water.sample(x, z, a, tm); // sans yHint : la mer
        const n = a.normal, dk = ((6 * q * (1 - q)) / BLEND) * (o.u < len - o.u ? 1 : -1) * (h - a.height);
        gx = -(n.x / n.y) * (1 - k) + gx * k + o.tx * dk;
        gz = -(n.z / n.y) * (1 - k) + gz * k + o.tz * dk;
        h = a.height + (h - a.height) * k;
        vx = a.velocity.x + (vx - a.velocity.x) * k; vy = a.velocity.y + (vy - a.velocity.y) * k; vz = a.velocity.z + (vz - a.velocity.z) * k;
      }
      out.height = h;
      const inv = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
      if (out.normal) out.normal.set(-gx * inv, inv, -gz * inv);
      if (out.velocity) out.velocity.set(vx, vy, vz);
      out.slide = 1; out.tube = 1;
      return true;
    },

    // ---- parois : out = { nx, nz (normale horizontale qui repousse), pen (m) } ----
    _bank(ski, out) {
      if (!ski || !ski.position) return false;
      const p = ski.position, o = this._b, pad = ski.bankPad > 0 ? ski.bankPad : 0;
      if (!this._find(p.x, p.z, o)) return false;
      const len = this.tubes[o.tube].len, al = o.lat < 0 ? -o.lat : o.lat, sg = o.lat < 0 ? -1 : 1;
      if (o.u < 0) {
        // entonnoir : paroi vers l'intérieur ; un ski passé derrière les boudins est ramené en douceur
        if (o.u < -FUNNEL || p.y > 8) return false;
        const g = al - (this._funnel(-o.u) - WALL - pad);
        if (g < -0.35) return false;
        out.nx = o.tz * sg; out.nz = -o.tx * sg; out.pen = g > 0.14 ? 0.14 : g;
        return true;
      }
      if (o.u > len) return false;
      const dy = p.y - o.axisY;
      if (this._wet(o, p.y)) {
        const c2 = R * R - dy * dy, c = c2 > 0 ? Math.sqrt(c2) : 0;
        const g = al - Math.max(1, Math.min(HW, dy < 0 && p.y < o.h ? HW : c) - WALL - pad);
        if (g < -0.35) return false;
        out.nx = o.tz * sg; out.nz = -o.tx * sg; out.pen = g > 1.5 ? 1.5 : g;
        return true;
      }
      // parois extérieures émergées : gradient horizontal de lat² + (y − axe(s))² (le dos du tube arrête aussi)
      const rm = R + 1.4 + pad, f = rm * rm - o.lat * o.lat - dy * dy;
      if (f < -9 || dy > rm || dy < -rm) return false;
      const gl = 2 * o.lat, gt = -2 * dy * o.dhds, gn = Math.sqrt(gl * gl + gt * gt);
      if (gn < 0.5) return false;
      const pen = f / gn;
      if (pen < -0.35) return false;
      out.nx = (-o.tz * gl + o.tx * gt) / gn; out.nz = (o.tx * gl + o.tz * gt) / gn; out.pen = pen > 1 ? 1 : pen;
      return true;
    },
    // Plafond du tube : garde pos à ≥ margin du verre dans la moitié haute ; corrige vel ; renvoie true au contact.
    clampCeil(pos, vel, margin) {
      const o = this._b;
      if (!this._find(pos.x, pos.z, o) || !(o.u >= 0 && o.u <= this.tubes[o.tube].len)) return false;
      const dy = pos.y - o.axisY, m = R - (margin == null ? 1.8 : margin);
      if (dy <= 0 || !this._wet(o, pos.y)) return false;
      const c2 = m * m - o.lat * o.lat, c = c2 > 0 ? Math.sqrt(c2) : 0;
      if (dy <= c) return false;
      pos.y = o.axisY + c;
      if (vel && vel.y > 0) vel.y *= -0.15;
      return true;
    },
  };

  // ---------------------------------------------------------------------------
  // Rendu : verre (bords bleutés irisés, reflets qui filent, caustiques), anneaux de métal à liseré lumineux, eau qui
  // coule, arches de fête foraine aux embouchures, entonnoir de boudins, bulles, câbles qui se perdent dans le noir.
  // Tout est teinté par TT.Water.abyssGLSL (couleur de l'eau selon la direction du regard et le trajet immergé).
  // ---------------------------------------------------------------------------
  const RING_D = 12;            // espacement des anneaux
  const VIEW = 300;             // m : au-delà, plus rien n'est visible sous l'eau (instances non envoyées)
  const ACCENTS = [[0x35e6ff, 0x4d8bff], [0xff6fc8, 0xa25bff], [0xffd23f, 0xff7a4d], [0x8f7bff, 0x35e6ff], [0x5dffb0, 0xffe14d]];
  const NOISE = `
float h1(float n) { return fract(sin(n) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float n = i.x + i.y * 57.0;
  return mix(mix(h1(n), h1(n + 1.0), u.x), mix(h1(n + 57.0), h1(n + 58.0), u.x), u.y);
}
float caustic(vec2 p, float t) { // fines mailles de lumière
  p += 0.55 * sin(p.yx * 1.31 + vec2(t * 0.9, -t * 0.7));
  p += 0.35 * sin(p.yx * 2.17 + vec2(-t * 0.6, t * 1.1));
  return 1.0 - smoothstep(0.0, 0.2, abs(sin(p.x) * sin(p.y)));
}`;

  // ---- verre ----
  const glassVS = (mouth) => `
attribute vec2 aSA;
varying vec3 vP;
varying vec3 vN;
varying vec2 vSA;
varying float vSea;
${mouth ? 'SEA_PARS' : ''}
void main() {
  vP = (modelMatrix * vec4(position, 1.0)).xyz;
  vN = normal;
  vSA = aSA;
  vSea = ${mouth ? 'ttwSurface(vP.xz)' : '1e3'};
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
}`;
  const GLASS_FS = `
uniform float uTime;
uniform float uSide; // +1 : partie hors de l'eau, −1 : partie immergée
uniform vec3 uAcc;
varying vec3 vP;
varying vec3 vN;
varying vec2 vSA; // abscisse, angle (0 = droite, π/2 = haut)
varying float vSea;
ABYSS
${NOISE}
void main() {
  float wl = vP.y - vSea;
  if (wl * uSide < 0.0) discard;
  vec3 V = cameraPosition - vP;
  float dist = length(V);
  V /= dist;
  vec3 N = normalize(vN);
  float nv = dot(N, V);
  float c = abs(nv);
  float f = 1.0 - c;
  float fr = f * f * f;
  float s = vSA.x, a = vSA.y;
  float far = smoothstep(30.0, 150.0, dist);
  // bords bleutés, légèrement irisés
  vec3 iri = 0.5 + 0.5 * cos(6.2832 * (f * 0.9 + a * 0.22 + s * 0.006) + vec3(0.0, 2.1, 4.2));
  vec3 col = mix(vec3(0.50, 0.88, 1.0), iri, 0.30 * smoothstep(0.35, 0.9, f));
  float al = 0.035 + 0.40 * fr * (1.0 - 0.6 * far);
  float up = sin(a);
  // longs reflets de BD : un trait épais et son double fin, interrompus, de chaque côté de la voûte
  float g1 = step(0.34, vn(vec2(s * 0.055 - uTime * 0.25, 3.0)));
  float g2 = step(0.45, vn(vec2(s * 0.09 + uTime * 0.2, 9.0)));
  float b1 = 1.0 - smoothstep(0.045, 0.062, abs(a - 0.86));
  float b2 = 1.0 - smoothstep(0.012, 0.022, abs(a - 0.72));
  float b3 = 1.0 - smoothstep(0.030, 0.045, abs(a - 2.42));
  float st = max(max(b1 * g1, b2 * g1), b3 * g2) * (1.0 - smoothstep(60.0, 170.0, dist));
  col = mix(col, vec3(0.93, 1.0, 1.0), st);
  al += st * 0.30;
  // éclat spéculaire du soleil filtré
  float sp = pow(max(dot(reflect(-V, nv < 0.0 ? -N : N), vec3(0.424, 0.848, 0.318)), 0.0), 40.0);
  al += smoothstep(0.35, 0.5, sp) * 0.35;
  #ifdef HI
  // caustiques dansantes, surtout sur la voûte
  float ca = caustic(vec2(s * 0.42, a * 4.2), uTime * 0.8) * smoothstep(-0.2, 0.9, up) * (1.0 - smoothstep(35.0, 110.0, dist));
  col = mix(col, vec3(0.80, 1.0, 0.98), ca * 0.8);
  al += ca * 0.13;
  #endif
  // cuve sous l'eau du tube : pleine, vue de l'extérieur
  float low = 1.0 - smoothstep(-0.352, -0.335, up);
  col = mix(col, vec3(0.10, 0.46, 0.80), low * 0.75);
  al = mix(al, 0.45 + 0.3 * fr, low);
  // collerette d'écume là où le verre crève la mer
  float fo = 0.0;
  if (vSea < 500.0) {
    float n = vn(vec2(s * 0.7 + uTime * 0.6, a * 6.0 - uTime * 0.3));
    fo = 1.0 - smoothstep(0.10 + 0.55 * n, 0.16 + 0.60 * n, abs(wl));
    col = mix(col, vec3(0.95, 1.0, 1.0), fo);
    al = max(al, fo * 0.92);
  }
  float k = ttSeaFogK(vP);
  col = mix(col, ttAbyss(-V), k * 0.9);
  gl_FragColor = vec4(col, al * (1.0 - 0.75 * k));
}`;

  // ---- eau du tube ----
  const RIB_VS = `
attribute vec3 aSLM; // abscisse, latéral (m), distance à l'embouchure la plus proche
varying vec3 vP;
varying vec3 vSLM;
SEA_PARS
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  if (aSLM.z < ${BLEND.toFixed(1)}) wp.y = mix(ttwSurface(wp.xz), wp.y, smoothstep(0.0, ${BLEND.toFixed(1)}, aSLM.z)) - 0.05 * (1.0 - smoothstep(-0.2, 1.2, aSLM.z));
  vP = wp.xyz;
  vSLM = aSLM;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
  const RIB_FS = `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uShallow;
uniform vec3 uAcc;
varying vec3 vP;
varying vec3 vSLM;
ABYSS
${NOISE}
void main() {
  float lat = vSLM.y / ${HW.toFixed(3)};
  float l = abs(lat);
  float s = vSLM.x - uTime * 8.0;
  vec3 V = cameraPosition - vP;
  float dist = length(V);
  V /= dist;
  float near = 1.0 - smoothstep(60.0, 190.0, dist);
  float n = vn(vec2(s * 0.11, lat * 3.2)) * 0.6 + vn(vec2(s * 0.25 + 3.1, lat * 7.4 + 7.7)) * 0.4;
  float inK = smoothstep(0.0, 16.0, vSLM.z);
  vec3 deep = mix(uDeep, vec3(0.03, 0.30, 0.66), inK), mid = mix(uMid, vec3(0.07, 0.52, 0.88), inK), light = vec3(0.60, 0.93, 1.0);
  vec3 col = mix(deep, mid, smoothstep(0.40, 0.44, n + 0.22 * (1.0 - l)));
  col = mix(col, mix(uShallow, vec3(0.22, 0.74, 0.98), inK), smoothstep(0.66, 0.69, n + 0.10 * (1.0 - l)) * 0.8);
  // anneaux lumineux reflétés : bandes colorées ondulantes
  float rs = abs(fract((vSLM.x + (n - 0.5) * 2.4 + 0.35 * sin(lat * 17.0 + uTime * 2.2)) / ${RING_D.toFixed(1)}) - 0.5) * ${RING_D.toFixed(1)};
  rs = ${(RING_D / 2).toFixed(1)} - rs;
  col += (uAcc * 1.1 - col * 0.35) * (1.0 - smoothstep(0.25, 0.95, rs)) * 0.34 * inK * near;
  #ifdef HI
  col = mix(col, light, caustic(vec2(vSLM.x * 0.42 - uTime * 1.4, vSLM.y * 0.5), uTime) * 0.22 * near);
  #endif
  // traits d'écoulement qui filent
  float dash = vn(vec2(s * 0.24, lat * 27.0 + sin(s * 0.035 + lat * 2.0) * 2.2));
  float gate = vn(vec2(s * 0.06 + 11.0, lat * 6.5));
  float st = smoothstep(0.78, 0.80, dash) * step(0.45, gate);
  col = mix(col, light, st * 0.8 * near);
  // écume : contre le verre, à l'embouchure
  float foam = smoothstep(0.0, 0.02, l - 0.945 + (n - 0.5) * 0.07);
foam = max(foam, 1.0 - smoothstep(0.0, 0.25, vSLM.z - 0.6 - 3.2 * n));
  col = mix(col, vec3(0.94, 1.0, 1.0), foam);
  float fr = pow(1.0 - abs(V.y), 4.0);
  col = mix(col, mix(uAbyTop, vec3(0.75, 0.95, 1.0), 0.4), fr * 0.25 * (1.0 - foam));
  float al = mix(0.80, 0.96, max(max(foam, st), fr));
  gl_FragColor = vec4(ttSeaFog(col, vP), al);
}`;

  // ---- métal toon : anneaux et arches (aPart : 0 métal, 1 liseré lumineux, 2 bandes de fête foraine) ----
  const METAL_VS = `
attribute float aPart;
attribute vec4 aInfo;  // abscisse, phase, genre, 0
attribute vec3 aCol;
uniform float uInk;
varying vec3 vP;
varying vec3 vN;
varying vec3 vC;
varying vec4 vI;       // angle, part, abscisse, genre
void main() {
  vec3 p = position + normal * uInk;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vP = wp.xyz;
  vN = mat3(instanceMatrix) * normal;
  vC = aCol;
  vI = vec4(atan(position.y, position.x), aPart, aInfo.x, aInfo.z);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
  const METAL_FS = `
uniform float uTime;
varying vec3 vP;
varying vec3 vN;
varying vec3 vC;
varying vec4 vI;
ABYSS
void main() {
  vec3 N = normalize(vN);
  float nl = dot(N, vec3(0.424, 0.848, 0.318));
  float tone = nl > 0.45 ? 1.0 : nl > -0.05 ? 0.84 : 0.66;
  vec3 col;
  float part = vI.y;
  float lit = 0.0;
  if (part > 1.5) {
    // arche : bandes de couleur et blanches
    float b = fract(vI.x * 14.0 / 6.2831853 + 0.25);
    col = b < 0.5 ? vC : vec3(1.0, 0.98, 0.94);
    col *= mix(tone, 1.0, 0.75);
  } else if (part > 0.5) {
    // liseré : impulsion de lumière qui court d'anneau en anneau dans le sens de la course
    float ph = fract(vI.z / 96.0 - uTime * 0.55);
    float pu = smoothstep(0.80, 0.98, ph) * (1.0 - step(0.999, ph));
    float dots = smoothstep(0.30, 0.22, abs(fract(vI.x * 36.0 / 6.2831853) - 0.5));
    col = mix(vC, vec3(1.0), 0.18 + 0.55 * pu + 0.30 * dots);
    lit = 1.0;
  } else {
    col = mix(vec3(0.95, 0.98, 1.0), vC, 0.46) * tone;
    float rv = abs(fract(vI.x * 24.0 / 6.2831853) - 0.5); // rivets
    col *= 1.0 - 0.30 * step(0.44, rv);
  }
  // sous l'eau, la lumière bleuit ; le liseré, lui, garde son éclat et perce la brume
  float dp = smoothstep(0.0, 30.0, -vP.y);
  col = mix(col, col * vec3(0.84, 0.95, 1.05), dp * (1.0 - lit));
  float k = ttSeaFogK(vP);
  col = mix(col, ttAbyss(normalize(vP - cameraPosition)), k * (1.0 - 0.35 * lit));
  gl_FragColor = vec4(col, 1.0);
}`;
  const INK_FS = `
varying vec3 vP;
ABYSS
void main() { gl_FragColor = vec4(ttSeaFog(vec3(0.114, 0.102, 0.18), vP), 1.0); }`;

  // ---- ampoules : pastilles face caméra + halo ----
  const BULB_VS = `
attribute vec4 aPos;   // centre, taille
attribute vec4 aCol;   // couleur, phase
uniform float uTime;
varying vec2 vQ;
varying vec3 vC;
varying float vB;
varying vec3 vP;
void main() {
  vB = 0.45 + 0.55 * smoothstep(0.30, 0.62, fract(aCol.w - uTime * 0.9)); // chenillard
  vC = aCol.rgb;
  vQ = position.xy;
  vP = aPos.xyz;
  vec4 mv = viewMatrix * vec4(aPos.xyz, 1.0);
  mv.xy += position.xy * aPos.w * 2.6;
  mv.z += 0.35;
  gl_Position = projectionMatrix * mv;
}`;
  const BULB_FS = `
varying vec2 vQ;
varying vec3 vC;
varying float vB;
varying vec3 vP;
ABYSS
void main() {
  float r = length(vQ);
  if (r > 1.0) discard;
  float core = 1.0 - smoothstep(0.34, 0.385, r);
  float ink = (1.0 - smoothstep(0.40, 0.44, r)) - core;
  float halo = pow(1.0 - r, 2.2) * 0.75 * vB;
  vec3 col = mix(vC, vec3(1.0, 1.0, 0.95), 0.65 * vB * (1.0 - smoothstep(0.0, 0.36, length(vQ - vec2(-0.08, 0.08)))));
  col = mix(vC, col * (0.82 + 0.18 * vB), core);
  col = mix(col, vec3(0.114, 0.102, 0.18), max(ink, 0.0) * 0.8);
  float al = max(max(core, ink * 0.8), halo);
  gl_FragColor = vec4(col, al * (1.0 - 0.8 * ttSeaFogK(vP)));
}`;

  // ---- boudins de l'entonnoir (flottent sur la houle) ----
  const BOOM_VS = `
attribute vec3 aCol;
uniform float uInk;
varying vec3 vN;
varying vec3 vC;
varying float vX;
varying vec3 vP;
SEA_PARS
void main() {
  vec4 wp = instanceMatrix * vec4(position + normal * uInk, 1.0);
  wp.y += ttwSurface(instanceMatrix[3].xz) + 0.15;
  vP = wp.xyz;
  vN = mat3(instanceMatrix) * normal;
  vC = aCol; vX = position.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
  const BOOM_FS = `
varying vec3 vN;
varying vec3 vC;
varying float vX;
varying vec3 vP;
ABYSS
void main() {
  vec3 N = normalize(vN);
  float nl = dot(N, vec3(0.424, 0.848, 0.318));
  float tone = nl > 0.55 ? 1.0 : nl > 0.05 ? 0.86 : 0.64;
  vec3 col = fract(vX / 1.5 + 0.25) < 0.5 ? vC : vec3(1.0, 0.98, 0.95);
  col = mix(col * tone, vec3(1.0), smoothstep(0.965, 0.975, nl) * 0.8);
  gl_FragColor = vec4(ttSeaFog(col, vP), 1.0);
}`;

  // ---- bulles qui montent le long du verre ----
  const BUB_VS = `
attribute vec4 aB; // hauteur de départ, course, phase, taille
uniform float uTime;
uniform float uPx;
varying float vA;
ABYSS
void main() {
  float k = fract(aB.z + uTime * (0.9 + aB.w) / aB.y);
  vec3 p = position;
  p.y = aB.x + k * aB.y;
  p.x += sin(uTime * 1.7 + aB.z * 40.0 + k * 9.0) * 0.5;
  p.z += cos(uTime * 1.3 + aB.z * 31.0 + k * 7.0) * 0.5;
  float d = distance(p, cameraPosition);
  vA = smoothstep(0.0, 0.08, k) * (1.0 - smoothstep(0.9, 1.0, k)) * (1.0 - ttSeaFogK(p)) * step(p.y, -0.6) * smoothstep(1.5, 4.0, d);
  gl_Position = vA > 0.01 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = clamp(uPx * aB.w * (0.6 + 0.6 * k) / d, 2.0, 64.0);
}`;
  const BUB_FS = `
varying float vA;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = length(q);
  if (r > 1.0) discard;
  float rim = smoothstep(0.62, 0.80, r) * (1.0 - smoothstep(0.92, 1.0, r));
  float hl = 1.0 - smoothstep(0.16, 0.24, length(q - vec2(-0.36, -0.36)));
  float a = max(max(rim * 0.85, hl), 0.14);
  gl_FragColor = vec4(mix(vec3(0.62, 0.92, 1.0), vec3(1.0), max(hl, rim * 0.5)), a * vA);
}`;

  // ---- câbles d'amarrage : filent vers le noir ----
  const CABLE_VS = `
varying vec3 vP;
varying float vK;
void main() {
  vec4 wp = instanceMatrix * vec4(position, 1.0);
  vP = wp.xyz; vK = -position.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
  const CABLE_FS = `
varying vec3 vP;
varying float vK;
ABYSS
void main() {
  vec3 col = fract(vP.y * 0.22) < 0.5 ? vec3(0.62, 0.80, 0.92) : vec3(0.34, 0.52, 0.72);
  float k = max(ttSeaFogK(vP), smoothstep(0.15, 0.95, vK));
  gl_FragColor = vec4(mix(col, ttAbyss(normalize(vP - cameraPosition)), k), 1.0);
}`;

  // profil (rho, z) → couronne : une facette par arête [rho0, z0, rho1, z1, part]
  function crown(edges, seg) {
    const nV = edges.length * (seg + 1) * 2, pos = new Float32Array(nV * 3), nor = new Float32Array(nV * 3), part = new Float32Array(nV), idx = [];
    let v = 0;
    for (const e of edges) {
      const dr = e[2] - e[0], dz = e[3] - e[1], l = Math.hypot(dr, dz) || 1, nr = dz / l, nz = -dr / l, b = v;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * 2 * PI - PI, c = Math.cos(a), s = Math.sin(a);
        for (let k = 0; k < 2; k++) {
          const r = k ? e[2] : e[0];
          pos[v * 3] = c * r; pos[v * 3 + 1] = s * r; pos[v * 3 + 2] = k ? e[3] : e[1];
          nor[v * 3] = c * nr; nor[v * 3 + 1] = s * nr; nor[v * 3 + 2] = nz;
          part[v++] = e[4];
        }
      }
      for (let i = 0; i < seg; i++) { const q = b + i * 2; idx.push(q, q + 1, q + 2, q + 2, q + 1, q + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    g.setIndex(idx);
    return g;
  }
  // coque d'encre fermée : les normales pointent « en diagonale » aux 4 coins
  function crownHull(r0, r1, z, seg) {
    const C = [[r0, -z, -1, -1], [r0, z, -1, 1], [r1, z, 1, 1], [r1, -z, 1, -1]], pos = [], nor = [], part = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * 2 * PI - PI, c = Math.cos(a), s = Math.sin(a);
      for (const p of C) { pos.push(c * p[0], s * p[0], p[1]); nor.push(c * p[2], s * p[2], p[3]); part.push(0); }
    }
    for (let i = 0; i < seg; i++) for (let j = 0; j < 4; j++) {
      const a = i * 4 + j, b = i * 4 + ((j + 1) % 4), c = a + 4, d = b + 4;
      idx.push(a, b, c, c, b, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
    g.setIndex(idx);
    return g;
  }

  // Lot d'instances « fenêtré » : seules celles à moins de `range` m de la caméra sont envoyées au GPU.
  function makeBatch(list, range, attrs) {
    const n = list.length, B = { n, range, count: 0, src: {}, dst: {}, cx: new Float32Array(n), cz: new Float32Array(n), px: 1e9, pz: 1e9, meshes: [] };
    list.forEach((o, i) => { B.cx[i] = o.x; B.cz[i] = o.z; });
    for (const k in attrs) {
      const sz = attrs[k], A = new Float32Array(n * sz);
      list.forEach((o, i) => { for (let j = 0; j < sz; j++) A[i * sz + j] = o[k][j]; });
      B.src[k] = A;
      const d = (B.dst[k] = new THREE.InstancedBufferAttribute(new Float32Array(n * sz), sz));
      d.setUsage(THREE.DynamicDrawUsage);
    }
    B.keys = Object.keys(attrs);
    return B;
  }
  function refreshBatch(B, x, z) {
    const mx = x - B.px, mz = z - B.pz;
    if (mx * mx + mz * mz < 64) return;
    B.px = x; B.pz = z;
    const r2 = B.range * B.range;
    let c = 0;
    for (let i = 0; i < B.n; i++) {
      const dx = B.cx[i] - x, dz = B.cz[i] - z;
      if (dx * dx + dz * dz > r2) continue;
      for (let q = 0; q < B.keys.length; q++) {
        const k = B.keys[q], S = B.src[k], at = B.dst[k], D = at.array, sz = at.itemSize;
        for (let j = 0; j < sz; j++) D[c * sz + j] = S[i * sz + j];
      }
      c++;
    }
    B.count = c;
    for (let q = 0; q < B.keys.length; q++) B.dst[B.keys[q]].needsUpdate = true;
    for (let q = 0; q < B.meshes.length; q++) {
      const m = B.meshes[q];
      if (m.isInstancedMesh) m.count = c; else m.geometry.instanceCount = c;
      m.visible = c > 0;
    }
  }
  function batchMesh(B, geo, mat) {
    const m = new THREE.InstancedMesh(geo, mat, B.n);
    m.instanceMatrix = B.dst.m;
    for (const k of B.keys) if (k !== 'm') geo.setAttribute(k, B.dst[k]);
    m.frustumCulled = false;
    B.meshes.push(m);
    return m;
  }

  // deux enseignes l'une sous l'autre : tunnel ordinaire (haut), tunnel géant (bas)
  function signTexture() {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 512;
    const g = c.getContext('2d');
    const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    for (let w = 0; w < 2; w++) {
    g.setTransform(1, 0, 0, 1, 0, 256 * w);
    const txt = w ? 'TUNNEL GÉANT !' : 'TUNNEL DES ABYSSES';
    rr(8, 8, 1008, 240, 70); g.fillStyle = '#1d1a2e'; g.fill();
    rr(22, 22, 980, 212, 58); g.fillStyle = '#ffd23f'; g.fill();
    rr(42, 42, 940, 172, 42);
    const gr = g.createLinearGradient(0, 42, 0, 214); gr.addColorStop(0, w ? '#f0433a' : '#1c7fd6'); gr.addColorStop(1, w ? '#8a1538' : '#0a2f78');
    g.fillStyle = gr; g.fill(); g.lineWidth = 8; g.strokeStyle = '#1d1a2e'; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.font = (w ? '900 112px' : '900 84px') + '  "Arial Rounded MT Bold", "Baloo 2", "Trebuchet MS", sans-serif';
    g.lineWidth = 20; g.strokeStyle = '#1d1a2e'; g.strokeText(txt, 512, 130, 820);
    g.fillStyle = '#ffffff'; g.fillText(txt, 512, 130, 820);
    g.fillStyle = '#9fe9ff';
    for (const b of [[74, 170, 13], [96, 128, 8], [78, 92, 6], [950, 168, 12], [928, 120, 8], [946, 84, 6]]) { g.beginPath(); g.arc(b[0], b[1], b[2], 0, 2 * PI); g.fill(); }
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
  }

  proto.build = function (root, opts) {
    const T = this, hi = !opts || opts.quality !== 'low';
    const group = new THREE.Group();
    group.name = 'TT.Tube';
    group.userData.noUnderwater = true;
    root.add(group);
    T.root = group;
    T._geoms = []; T._mats = []; T._tex = []; T._batches = []; T._glass = []; T._near = [];
    const W = TT.Water, aby = W.abyssGLSL, sea = W.underwaterGLSL, wu = W.uniforms;
    const U = (T._U = { uTime: { value: 0 }, uPx: { value: 600 } });
    const fill = (s) => s.replace('ABYSS', () => aby.pars).replace('SEA_PARS', () => sea.vertexPars);
    const mat = (o, uniforms) => {
      const m = new THREE.ShaderMaterial(Object.assign({ toneMapped: false, fog: false }, o, {
        vertexShader: fill(o.vertexShader), fragmentShader: fill(o.fragmentShader), defines: hi ? { HI: 1 } : {},
        uniforms: Object.assign({}, uniforms, U, aby.uniforms, o.vertexShader.indexOf('SEA_PARS') >= 0 ? sea.uniforms : null),
      }));
      m.userData.noUnderwater = true;
      T._mats.push(m);
      return m;
    };
    const geo = (g) => { T._geoms.push(g); return g; };
    const add = (m, name, order) => { m.name = name; m.userData.noUnderwater = true; if (order != null) m.renderOrder = order; group.add(m); return m; };
    const p = new V3(), t = new V3(), col = new THREE.Color(), col2 = new THREE.Color();
    const rgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
    const matrixOf = (p, t, sc) => [-t.z * sc, 0, t.x * sc, 0, 0, sc, 0, 0, -t.x * sc, 0, -t.z * sc, 0, p.x, p.y, p.z, 1]; // x = droite, y = haut, z = vers l'arrière

    // ---- verre et eau : un jeu par tube ----
    const SEG = hi ? 44 : 26, STEP = hi ? 2.5 : 5, MOUTH = 84;
    for (const tb of T.tubes) {
      const acc = { value: new THREE.Color().setRGB(...rgb(ACCENTS[tb.index % ACCENTS.length][0])) };
      const glass = (u0, u1) => {
        const n = Math.max(2, Math.round((u1 - u0) / STEP) + 1), w = SEG + 1;
        const pos = new Float32Array(n * w * 3), nor = new Float32Array(n * w * 3), sa = new Float32Array(n * w * 2), idx = [];
        for (let i = 0; i < n; i++) {
          const s = tb.s0 + u0 + ((u1 - u0) * i) / (n - 1), ss = clamp(s, tb.s0 + 1e-4, tb.s1 - 1e-4);
          T.axisAt(ss, p); T._path.tangentAt(s, t);
          const dw = T.dhdsAt(ss), rx = -t.z, rz = t.x;
          for (let j = 0; j < w; j++) {
            const a = (j / SEG) * 2 * PI - PI / 2, c = Math.cos(a), sn = Math.sin(a), k = (i * w + j) * 3;
            pos[k] = p.x + rx * c * R; pos[k + 1] = p.y + sn * R; pos[k + 2] = p.z + rz * c * R;
            const nx = rx * c - t.x * sn * dw, nz = rz * c - t.z * sn * dw, l = Math.hypot(nx, sn, nz);
            nor[k] = nx / l; nor[k + 1] = sn / l; nor[k + 2] = nz / l;
            sa[(i * w + j) * 2] = s; sa[(i * w + j) * 2 + 1] = a;
            if (i < n - 1 && j < SEG) { const q = i * w + j; idx.push(q, q + w, q + 1, q + 1, q + w, q + w + 1); }
          }
        }
        const g = geo(new THREE.BufferGeometry());
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('aSA', new THREE.BufferAttribute(sa, 2));
        g.setIndex(idx);
        g.computeBoundingSphere();
        return g;
      };
      const gm = (side, mouth) => mat({ vertexShader: glassVS(mouth), fragmentShader: GLASS_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }, { uSide: { value: side }, uAcc: acc });
      const mUnder = gm(-1, true), mAir = gm(1, true), mMid = gm(-1, false);
      const parts = [[0, MOUTH, 1], [MOUTH, tb.len - MOUTH, 0], [tb.len - MOUTH, tb.len, 1]];
      for (const q of parts) {
        const g = glass(q[0], q[1]);
        T._glass.push({ m: add(new THREE.Mesh(g, q[2] ? mUnder : mMid), 'tubeGlass', -40), side: -1 });
        if (q[2]) T._glass.push({ m: add(new THREE.Mesh(g, mAir), 'tubeGlassAir', -40), side: 1 });
      }
      // ruban d'eau
      const NJ = hi ? 13 : 7, n = Math.round(tb.len / 2) + 1, pos = new Float32Array(n * NJ * 3), at = new Float32Array(n * NJ * 3), idx = [];
      for (let i = 0; i < n; i++) {
        const u = -0.9 + ((tb.len + 1.8) * i) / (n - 1), s = tb.s0 + u; // déborde de 0,9 m sous l'écume de la mer (pas de fente)
        T._path.pointAt(s, p); T._path.tangentAt(s, t);
        const y = profY(tb.prof, u);
        for (let j = 0; j < NJ; j++) {
          const l = (HW + 0.12) * (-1 + (2 * j) / (NJ - 1)), k = (i * NJ + j) * 3;
          pos[k] = p.x - t.z * l; pos[k + 1] = y; pos[k + 2] = p.z + t.x * l;
          at[k] = s; at[k + 1] = l; at[k + 2] = Math.min(u, tb.len - u);
          if (i < n - 1 && j < NJ - 1) { const q = i * NJ + j; idx.push(q, q + NJ, q + 1, q + 1, q + NJ, q + NJ + 1); }
        }
      }
      const g = geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aSLM', new THREE.BufferAttribute(at, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      T._glass.push({ side: 0, m: add(new THREE.Mesh(g, mat({ vertexShader: RIB_VS, fragmentShader: RIB_FS, transparent: true, depthWrite: true, side: THREE.DoubleSide, forceSinglePass: true },
        { uDeep: wu.uDeep, uMid: wu.uMid, uShallow: wu.uShallow, uAcc: acc })), 'tubeWater', -55) });
    }

    // ---- anneaux de renfort, arches, ampoules, câbles ----
    const rings = [], arches = [], bulbs = [], cables = [], booms = [], signs = [];
    const BULBS = [0xfff2a8, 0xff6f91, 0x7fe8ff, 0xffc23f, 0xb9ff8a];
    for (const tb of T.tubes) {
      const A = ACCENTS[tb.index % ACCENTS.length], nr = Math.round(tb.len / RING_D);
      for (let i = 1; i < nr; i++) {
        const s = tb.s0 + i * RING_D;
        if (s > tb.s1 - 5) break;
        T.axisAt(s, p); T._path.tangentAt(s, t);
        const k = 0.5 - 0.5 * Math.cos((2 * PI * i) / nr);
        col.setRGB(...rgb(A[0])).lerp(col2.setRGB(...rgb(A[1])), k);
        rings.push({ x: p.x, z: p.z, m: matrixOf(p, t, 1), aInfo: [s, 0, 0, 0], aCol: [col.r, col.g, col.b] });
        if (i % 3 === 0 && p.y < -2) for (const sg of [-1, 1]) {
          const a = -PI / 2 + sg * 0.62, cx = Math.cos(a) * 10.5, cy = Math.sin(a) * 10.5;
          const L = 110, sl = sg * 0.22, m = [0.16, 0, 0, 0, sl * t.z * L, L, -sl * t.x * L, 0, 0, 0, 0.16, 0, p.x - t.z * cx, p.y + cy, p.z + t.x * cx, 1];
          cables.push({ x: p.x, z: p.z, m });
        }
      }
      for (const M of tb.mouths) {
        p.set(M.x, AXIS, M.z); t.set(M.dirX, 0, M.dirZ);
        arches.push({ x: p.x, z: p.z, m: matrixOf(p, t, 1), aInfo: [M.s, 0, 2, 0], aCol: rgb([0xff4d6d, 0xff6fc8, 0xff9a3c, 0x7a5cff, 0x23c98a][tb.index % 5]) });
        const nb = hi ? 34 : 22;
        for (let i = 0; i < nb; i++) for (const sd of [-1, 1]) {
          const a = (i / nb) * 2 * PI + 0.09, rr = 11.35, y = AXIS + Math.sin(a) * rr;
          if (y < 0.3) continue;
          const c = rgb(BULBS[i % BULBS.length]);
          bulbs.push({ x: p.x, z: p.z, aPos: [p.x - t.z * Math.cos(a) * rr + t.x * sd * 1.45, y, p.z + t.x * Math.cos(a) * rr + t.z * sd * 1.45, 0.62], aColB: [c[0], c[1], c[2], i / nb * 3] });
        }
        if (!M.exit) signs.push({ p: p.clone(), t: t.clone(), giant: tb.len > 700 });
      }
      // entonnoir : boudins de 3,8 m bout à bout sur les deux bords
      for (const sg of [-1, 1]) {
        let u = FUNNEL, i = 0;
        while (u > 0.5) {
          const u1 = u - 4.05, at2 = (v, o) => { const l = sg * T._funnel(Math.max(0, v)); T._path.pointAt(tb.s0 - v, o); T._path.tangentAt(tb.s0 - v, t); o.x -= t.z * l; o.z += t.x * l; return o; };
          const a = at2(u, new V3()), b = at2(Math.max(0, u1), new V3()), d = b.clone().sub(a).normalize(); d.y = 0;
          p.copy(a).add(b).multiplyScalar(0.5);
          const fl = 1 + (i % 4 === 0 ? 0.22 : 0);
          booms.push({ x: p.x, z: p.z, m: [-d.z * fl, 0, d.x * fl, 0, 0, fl, 0, 0, -d.x, 0, -d.z, 0, p.x, 0, p.z, 1], aCol: rgb(i % 4 === 0 ? 0xffc93c : 0xff4d5e) });
          if (i % 4 === 0) { const c = rgb(BULBS[(i / 4) % 5]); bulbs.push({ x: p.x, z: p.z, aPos: [p.x, 2.0, p.z, 0.5], aColB: [c[0], c[1], c[2], i * 0.11] }); }
          u = u1; i++;
        }
      }
    }
    if (!T.tubes.length) return group;
    const MAT = { vertexShader: METAL_VS, fragmentShader: METAL_FS };
    const metal = mat(MAT, { uInk: { value: 0 } });
    const ink = (w) => mat({ vertexShader: METAL_VS, fragmentShader: INK_FS, side: THREE.BackSide }, { uInk: { value: w } });
    const IA = { m: 16, aInfo: 4, aCol: 3 };
    {
      const seg = hi ? 56 : 32, b = makeBatch(rings, VIEW, IA);
      T._batches.push(b);
      add(batchMesh(b, geo(crown([
        [9.95, 0.52, 9.95, 0.20, 0], [9.95, 0.20, 9.84, 0.14, 0], [9.84, 0.14, 9.84, -0.14, 1], [9.84, -0.14, 9.95, -0.20, 0], [9.95, -0.20, 9.95, -0.52, 0],
        [9.95, -0.52, 10.0, -0.52, 0], [10.0, -0.53, 10.28, -0.53, 1], [10.28, -0.52, 10.55, -0.52, 0], [10.55, -0.52, 10.8, -0.28, 0], [10.8, -0.28, 10.8, 0.28, 0], [10.8, 0.28, 10.55, 0.52, 0], [10.55, 0.52, 10.28, 0.52, 0], [10.28, 0.53, 10.0, 0.53, 1], [10.0, 0.52, 9.95, 0.52, 0],
      ], seg)), metal), 'tubeRings');
      add(batchMesh(b, geo(crownHull(9.93, 10.8, 0.5, seg)), ink(0.07)), 'tubeRingsInk');
    }
    {
      const seg = hi ? 72 : 40, b = makeBatch(arches, 900, IA), E = [], nq = hi ? 12 : 8;
      T._batches.push(b);
      const pt = (k) => { const a = (k / nq) * 2 * PI, c = Math.cos(a), s = Math.sin(a), q = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.7); return [11.35 + q(c) * 1.45, -q(s) * 1.3]; };
      for (let k = 0; k < nq; k++) { const a = pt(k), c = pt(k + 1); E.push([a[0], a[1], c[0], c[1], 2]); }
      E.push([9.98, 1.42, 9.78, 1.36, 0], [9.78, 1.36, 9.78, 0.95, 1], [9.78, -0.95, 9.78, -1.36, 1]);
      add(batchMesh(b, geo(crown(E, seg)), metal), 'tubeArches');
      add(batchMesh(b, geo(crownHull(9.9, 12.8, 1.28, seg)), ink(0.12)), 'tubeArchesInk');
    }
    {
      const b = makeBatch(booms, 420, { m: 16, aCol: 3 });
      T._batches.push(b);
      const g = new THREE.CapsuleGeometry(0.78, 2.4, hi ? 5 : 3, hi ? 12 : 8); g.rotateX(PI / 2);
      add(batchMesh(b, geo(g), mat({ vertexShader: BOOM_VS, fragmentShader: BOOM_FS }, { uInk: { value: 0 } })), 'tubeBooms');
      if (hi) add(batchMesh(b, g, mat({ vertexShader: BOOM_VS, fragmentShader: INK_FS, side: THREE.BackSide }, { uInk: { value: 0.07 } })), 'tubeBoomsInk');
    }
    {
      const b = makeBatch(bulbs, 600, { aPos: 4, aColB: 4 });
      T._batches.push(b);
      const g = geo(new THREE.InstancedBufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.setAttribute('aPos', b.dst.aPos);
      g.setAttribute('aCol', b.dst.aColB);
      const m = new THREE.Mesh(g, mat({ vertexShader: BULB_VS, fragmentShader: BULB_FS, transparent: true, depthWrite: false }, {}));
      m.frustumCulled = false;
      b.meshes.push(m);
      add(m, 'tubeBulbs', 1);
    }
    if (cables.length) {
      const b = makeBatch(cables, 220, { m: 16 });
      T._batches.push(b);
      const g = new THREE.CylinderGeometry(1, 1, 1, 5, 4, true); g.translate(0, -0.5, 0);
      add(batchMesh(b, geo(g), mat({ vertexShader: CABLE_VS, fragmentShader: CABLE_FS }, {})), 'tubeCables');
    }
    {
      // bulles : points tirés le long des tubes, de chaque côté du verre
      const rnd = TT.rng(1010), pos = [], at = [];
      for (const tb of T.tubes) for (let i = 0, n = Math.round(tb.len * (hi ? 0.55 : 0.28)); i < n; i++) {
        const s = tb.s0 + 40 + rnd() * (tb.len - 80), sg = rnd() < 0.5 ? -1 : 1, l = sg * (11.2 + Math.pow(rnd(), 2) * 12);
        T.axisAt(s, p); T._path.tangentAt(s, t);
        pos.push(p.x - t.z * l, p.y, p.z + t.x * l);
        at.push(p.y - 14, 34, rnd(), 0.16 + Math.pow(rnd(), 3) * 0.5);
      }
      const g = geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('aB', new THREE.Float32BufferAttribute(at, 4));
      const m = new THREE.Points(g, mat({ vertexShader: BUB_VS, fragmentShader: BUB_FS, transparent: true, depthWrite: false }, {}));
      m.frustumCulled = false;
      T._bubbles = add(m, 'tubeBubbles', -38);
    }
    {
      // enseigne au-dessus de chaque entrée (légèrement cintrée)
      const tex = signTexture(), NX = 12, pos = [], uv = [], idx = [];
      T._tex.push(tex);
      signs.forEach((S, q) => {
        for (let i = 0; i <= NX; i++) for (let j = 0; j < 2; j++) {
          const x = (i / NX - 0.5) * 17, y = 15.6 + (j ? 4.25 : 0) - x * x * 0.018, z = 1.2 - x * x * 0.012;
          pos.push(S.p.x - S.t.z * x - S.t.x * z, y, S.p.z + S.t.x * x - S.t.z * z);
          uv.push(i / NX, (S.giant ? 0 : 0.5) + j * 0.5);
          if (i < NX && !j) { const a = q * (NX + 1) * 2 + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
        }
      });
      const g = geo(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, toneMapped: false });
      m.userData.noUnderwater = true;
      T._mats.push(m);
      add(new THREE.Mesh(g, m), 'tubeSigns', 0);
    }
    return group;
  };

  proto.update = function (dt, time, camera) {
    if (!this.root || !this._U) return;
    this._U.uTime.value = time % 3600;
    if (!camera || !camera.position) return;
    const c = camera.position;
    this._U.uPx.value = 1.25 * (window.innerHeight || 700) * Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 0; i < this._batches.length; i++) refreshBatch(this._batches[i], c.x, c.z);
    // ordre des transparences : ce qui est de l'autre côté de la nappe de mer (−50) est dessiné avant elle
    const above = c.y > TT.Water.heightAt(c.x, c.z);
    for (let i = 0; i < this._glass.length; i++) {
      const g = this._glass[i], b = g.m.geometry.boundingSphere, dx = b.center.x - c.x, dz = b.center.z - c.z;
      g.m.visible = Math.sqrt(dx * dx + dz * dz) - b.radius < (g.side > 0 ? (above ? 500 : 130) : above ? (g.side < 0 ? 110 : 190) : 250);
      if (g.side) g.m.renderOrder = (g.side > 0) === above ? -40 : -60;
    }
    if (this._bubbles) this._bubbles.visible = !above;
  };

  proto.dispose = function () {
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    for (const k of ['_geoms', '_mats', '_tex']) { for (const o of this[k] || []) o.dispose(); this[k] = []; }
    this._batches = []; this._glass = []; this._bubbles = null; this._U = null;
    this.root = null;
  };

  TT.Tube = { create, dims: { R, AXIS, HW, FUNNEL, WALL, BLEND, GMAX } };
})();
