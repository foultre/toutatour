// TOUTATOUR — océan : houle de Gerstner (même formule GPU / CPU), clapot, tremplins, tourbillons, écume, rendu BD.
// API : voir CONTRACT.md § TT.Water. La hauteur CPU (sample/heightAt) est la surface exacte rendue par le GPU
// dans le champ proche (les petites longueurs d'onde ne s'atténuent qu'au-delà de ~35–500 m selon la composante).
// Ondes d'impact (spectacle du niveau 1) : addImpactWave({ x, z, t0, amp, L, decay, life }) · clearImpactWaves() ·
// setImpactIslands([{ x, z, radius }]) · impactAt(x, z, t, out) · impactWaves() · impactCount ; rendu seul :
// setMark(i, x, z, rayon, k) (ombre + cible), setFlash(x, z, rayon, r, g, b, k) (lueur des feux d'artifice).
(function () {
  const TT = window.TT;
  const PI = Math.PI;
  const TWO_PI = 2 * Math.PI;
  const G = 9.81;

  // ---------------------------------------------------------------------------
  // Houle : 6 composantes de Gerstner déterministes.
  // Direction dominante : 0.705 rad dans le plan (x, z) → propagation vers (+0.76, +0.65) :
  // oblique (~40°) à la première ligne droite (vers −Z, mer de face) et à la seconde (vers +X).
  // Q = fraction trochoïdale (déplacement horizontal H = Q·A). Σ k·H ≈ 0.18 < 1 → jamais de boucle,
  // le jacobien reste ≥ ~0.8 et l'inversion par point fixe converge (facteur de contraction ≤ 0.18).
  // ---------------------------------------------------------------------------
  const SWELL_DIR = 0.705;
  const WAVE_DEFS = [
    { L: 58.0, A: 0.3, da: 0.0, Q: 0.62, phi: 0.0 },
    { L: 37.0, A: 0.2, da: 0.38, Q: 0.7, phi: 1.7 },
    { L: 23.0, A: 0.13, da: -0.45, Q: 0.75, phi: 4.1 },
    { L: 15.5, A: 0.11, da: 0.8, Q: 0.85, phi: 2.6 },
    { L: 11.0, A: 0.075, da: -0.95, Q: 0.85, phi: 5.3 },
    { L: 8.2, A: 0.05, da: 0.22, Q: 0.85, phi: 0.9 },
  ];
  const NW = WAVE_DEFS.length;

  const KX = new Float64Array(NW); // k·Dx
  const KZ = new Float64Array(NW); // k·Dz
  const AMP = new Float64Array(NW); // A
  const HX = new Float64Array(NW); // H·Dx
  const HZ = new Float64Array(NW); // H·Dz
  const OMEGA = new Float64Array(NW); // pulsation (dispersion eau profonde ω² = g k)
  const PHI = new Float64Array(NW); // phase
  const KAX = new Float64Array(NW); // k·A·Dx
  const KAZ = new Float64Array(NW); // k·A·Dz
  const KHXX = new Float64Array(NW); // k·H·Dx²
  const KHXZ = new Float64Array(NW); // k·H·Dx·Dz
  const KHZZ = new Float64Array(NW); // k·H·Dz²
  const AW = new Float64Array(NW); // A·ω
  const HXW = new Float64Array(NW); // H·Dx·ω
  const HZW = new Float64Array(NW); // H·Dz·ω
  const PH = new Float64Array(NW); // scratch : phase à l'instant t (φ − ω t)
  const WAVES = []; // description publique (lecture seule), valeurs effectives après setSwellScale
  let SUM_A = 0;
  let SUM_H = 0;
  let SUM_KH = 0;
  let SUM_KA = 0;
  let SWELL_SCALE = 1;
  let Q_SCALE = 1;
  const MAX_SUM_KH = 0.32; // garde-fou anti-boucles : Σ k·H plafonné (jacobien ≥ ~0.55)
  let BASE_SUM_KH = 0;
  WAVE_DEFS.forEach((w) => (BASE_SUM_KH += (TWO_PI / w.L) * w.Q * w.A));
  const BASE_SUM_A = WAVE_DEFS.reduce((a, w) => a + w.A, 0);

  // Clapot et vagues moyennes, PARTOUT (pas localisées). Hauteur pure : Q = 0, aucun déplacement
  // horizontal. Elles n'entrent pas dans l'inversion ni dans Σ k·H — la houle à 6 composantes reste
  // aussi contractante qu'avant. Évaluées au point monde (x, z), comme les tremplins.
  // Crête-à-creux des moyennes : 0,31–0,60 m ; longueurs 4,5–17,5 m ; directions écartées de la houle.
  // Leur échelle suit setSwellScale mais avec un plancher : au niveau 1 (swell 0.6) le clapot reste vivant.
  const CHOP_DEFS = [
    { L: 17.5, A: 0.3, da: 1.15, phi: 0.4 },
    { L: 12.0, A: 0.2, da: -1.35, phi: 2.1 },
    { L: 8.6, A: 0.155, da: 2.25, phi: 3.8 },
    { L: 14.2, A: 0.24, da: -2.55, phi: 5.2 },
    { L: 6.2, A: 0.05, da: 0.55, phi: 1.3 },
    { L: 4.5, A: 0.03, da: -1.85, phi: 4.6 },
    { L: 5.4, A: 0.038, da: 2.75, phi: 0.8 },
    { L: 7.4, A: 0.046, da: -0.35, phi: 2.7 },
  ];
  const NC = CHOP_DEFS.length;
  const CKX = new Float64Array(NC);
  const CKZ = new Float64Array(NC);
  const CAMP = new Float64Array(NC);
  const CPHI = new Float64Array(NC);
  const COM = new Float64Array(NC);
  const CGAX = new Float64Array(NC); // A·kx
  const CGAZ = new Float64Array(NC); // A·kz
  const CAW = new Float64Array(NC); // A·ω
  const CDX = new Float64Array(NC);
  const CDZ = new Float64Array(NC);
  const CPH = new Float64Array(NC); // phase à l'instant t
  const CHOPS = [];
  let CHOP_SCALE = 1;
  let CHOP_SUM_A = 0;
  let CHOP_FORCE = null; // échelle de clapot imposée (Water.setChopScale), null = automatique

  function chopScaleFor(swell) {
    let s = 0.78 + 0.28 * swell;
    if (s < 0.85) s = 0.85;
    if (s > 1.25) s = 1.25;
    return s;
  }

  function applyChop(swellScale) {
    CHOP_SCALE = CHOP_FORCE != null ? CHOP_FORCE : chopScaleFor(swellScale);
    CHOP_SUM_A = 0;
    for (let i = 0; i < NC; i++) {
      const w = CHOP_DEFS[i];
      const ang = SWELL_DIR + w.da;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const k = TWO_PI / w.L;
      const om = Math.sqrt(G * k);
      const A = w.A * CHOP_SCALE;
      CKX[i] = k * dx;
      CKZ[i] = k * dz;
      CAMP[i] = A;
      CPHI[i] = w.phi;
      COM[i] = om;
      CGAX[i] = A * CKX[i];
      CGAZ[i] = A * CKZ[i];
      CAW[i] = A * om;
      CDX[i] = dx;
      CDZ[i] = dz;
      CHOP_SUM_A += A;
      CHOPS[i] = { length: w.L, amplitude: A, dirX: dx, dirZ: dz, k, omega: om, phase: w.phi };
    }
  }

  // Scratch clapot (zéro allocation dans sample / heightAt)
  let chH = 0;
  let chGX = 0;
  let chGZ = 0;
  let chVX = 0;
  let chVY = 0;
  let chVZ = 0;
  function evalChop(x, z, wantGrad) {
    let h = 0;
    let gx = 0;
    let gz = 0;
    let vx = 0;
    let vy = 0;
    let vz = 0;
    for (let i = 0; i < NC; i++) {
      const th = CKX[i] * x + CKZ[i] * z + CPH[i];
      const s = Math.sin(th);
      h += CAMP[i] * s;
      if (wantGrad) {
        const c = Math.cos(th);
        const aw = CAW[i];
        gx += CGAX[i] * c;
        gz += CGAZ[i] * c;
        vx += aw * CDX[i] * s;
        vy -= aw * c;
        vz += aw * CDZ[i] * s;
      }
    }
    chH = h;
    chGX = gx;
    chGZ = gz;
    chVX = vx;
    chVY = vy;
    chVZ = vz;
  }

  // (Re)calcule toutes les tables CPU pour un multiplicateur d'amplitude k. Le steepness Q est réduit
  // si nécessaire pour que Σ k·H ≤ MAX_SUM_KH (pas de boucles, inversion par point fixe toujours contractante).
  function applySwell(scale) {
    SWELL_SCALE = scale;
    Q_SCALE = Math.min(1, MAX_SUM_KH / Math.max(1e-9, BASE_SUM_KH * scale));
    SUM_A = SUM_H = SUM_KH = SUM_KA = 0;
    WAVE_DEFS.forEach((w, i) => {
      const ang = SWELL_DIR + w.da;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const k = TWO_PI / w.L;
      const om = Math.sqrt(G * k);
      const A = w.A * scale;
      const Q = w.Q * Q_SCALE;
      const H = Q * A;
      KX[i] = k * dx;
      KZ[i] = k * dz;
      AMP[i] = A;
      HX[i] = H * dx;
      HZ[i] = H * dz;
      OMEGA[i] = om;
      PHI[i] = w.phi;
      KAX[i] = k * A * dx;
      KAZ[i] = k * A * dz;
      KHXX[i] = k * H * dx * dx;
      KHXZ[i] = k * H * dx * dz;
      KHZZ[i] = k * H * dz * dz;
      AW[i] = A * om;
      HXW[i] = H * dx * om;
      HZW[i] = H * dz * om;
      SUM_A += A;
      SUM_H += H;
      SUM_KH += k * H;
      SUM_KA += k * A;
      WAVES[i] = {
        length: w.L, amplitude: A, steepness: Q, dirX: dx, dirZ: dz, k, omega: om,
        period: TWO_PI / om, speed: om / k, phase: w.phi,
      };
    });
    applyChop(scale);
  }
  applySwell(1);
  const ITER = 3; // itérations de point fixe (erreur horizontale ≤ 0.18³ · ΣH ≈ 3 mm, en pratique < 0.1 mm)

  // ---------------------------------------------------------------------------
  // Grille : disque polaire centré sous la caméra. Pas radial = max(H0, C·r) avec C = 2π/SEG (mailles
  // isotropes : pas tangentiel = pas radial), donc densité ∝ 1/r² ≈ uniforme à l'écran.
  // ---------------------------------------------------------------------------
  const GRID_SEG = 168;
  const GRID_C = TWO_PI / GRID_SEG; // ≈ 0.0374
  const GRID_H0 = 0.55; // pas du champ proche (m) — aussi pas de snap du recentrage
  const GRID_RADIUS = 2000;

  // ---------------------------------------------------------------------------
  // Éléments locaux (hauteur pure) : tremplins, tourbillons ; écume des îles (rendu seulement).
  // ---------------------------------------------------------------------------
  const MAXJ = 12;
  const MAXW = 4;
  const MAXF = 16;
  const JS = 12; // stride
  const JUMP = new Float64Array(MAXJ * JS);
  // [0 cx, 1 cz, 2 dirX, 3 dirZ, 4 amp, 5 width, 6 length, 7 phase respiration, 8 a (montée), 9 b (descente), 10 R latéral]
  let nJump = 0;
  const WHIRL = new Float64Array(MAXW * 4); // cx, cz, radius, depth
  let nWhirl = 0;
  const FOAM = new Float64Array(MAXF * 3); // cx, cz, radius
  let nFoam = 0;
  // Chutes (rivière) : le niveau de base descend en marche à la crête de chaque chute.
  // [0 x, 1 z (milieu de la corde), 2 dirX, 3 dirZ (aval), 4 hw (demi-corde), 5 bow (fer à cheval), 6 drop, 7 amplitude des turbulences]
  const MAXFALL = 3;
  const FS = 8;
  const FD = new Float64Array(MAXFALL * FS);
  let nFall = 0;
  const FALL_LIST = [];
  const FALL_DD = 0.35; // descente avant la crête (m)
  const FALL_PRE = 40; // longueur de la descente avant la crête (m)
  const FALL_BRINK = 2.5; // largeur du rebord (m) : profil parabolique jusqu'au palier inférieur
  const FALL_POOL = 45; // longueur du bassin turbulent (m)
  // turbulences du bassin : 4 composantes (repère chute : u aval, l latéral), pulsations multiples de 2π/8 s
  // → le GPU peut recevoir un temps réduit modulo 8 s sans perte de précision.
  const TURB_PERIOD = 8;
  const TURB_DEFS = [
    { L: 3.6, a: 0.3, w: 0.42, n: 5, phi: 0.7 },
    { L: 4.8, a: -0.9, w: 0.3, n: 7, phi: 2.9 },
    { L: 6.3, a: 1.6, w: 0.22, n: 9, phi: 4.4 },
    { L: 8.5, a: -0.2, w: 0.26, n: 11, phi: 1.6 },
  ];
  const NT = TURB_DEFS.length;
  const TKU = new Float64Array(NT), TKL = new Float64Array(NT), TOM = new Float64Array(NT), TW = new Float64Array(NT), TPH = new Float64Array(NT);
  TURB_DEFS.forEach((d, i) => {
    const k = TWO_PI / d.L;
    TKU[i] = k * Math.cos(d.a);
    TKL[i] = k * Math.sin(d.a);
    TOM[i] = (d.n * TWO_PI) / TURB_PERIOD;
    TW[i] = d.w;
    TPH[i] = d.phi;
  });
  // Ondes d'impact (chute de baleine, obus) : paquet d'ondes circulaire en eau profonde, hauteur pure.
  //   h = −S(r)·E(τ)·G(r_s − r_e)·cos(k·r_s − ω·τ)        τ = t − t0, r_s = √(r² + ε²) (centre lisse)
  //   ω = √(g k) (phase c = ω/k), enveloppe gaussienne G (σ = SIGMA_K·L) centrée en r_e = r0 + c_g·τ, c_g = c/2 ;
  //   S = (R²/(r² + R²))^¼ ≈ √(R/r) au loin (étalement cylindrique) ; E = A0·e^(−τ/τd)·montée(τ).
  //   Signe − : creux (cratère) au centre au départ, crêtes qui sortent du paquet vers l'avant.
  // [0 cx, 1 cz, 2 t0, 3 A0, 4 k, 5 ω, 6 cg, 7 1/τd, 8 σ, 9 r0, 10 durée de vie (fondu sur le dernier quart)]
  const MAXI = 8;
  const IS = 11;
  const IMP = new Float64Array(MAXI * IS);
  let nImp = 0; // nombre de créneaux actifs (compactés en tête)
  const IMP_EPS2 = 5 * 5; // ε² : lissage du centre (pas de pointe de cône)
  const IMP_R = 25; // m : rayon de référence de l'étalement en 1/√r
  const IMP_R2 = IMP_R * IMP_R;
  const IMP_RAMP = 0.9; // s : montée de l'onde après l'impact
  const IMP_SIGMA_K = 0.62; // σ / L : 2–3 crêtes principales
  const IMP_R0 = 6; // m : rayon initial du paquet (demi-longueur de baleine)
  const IMP_LIFE = 95; // s : durée de vie par défaut (fondu sur le dernier quart)
  const IMP_CUT = 3; // le paquet est nul au-delà de ±3σ
  // Îles : l'onde s'éteint sur la plage (masque produit de smoothsteps, rayon ×1,05 → +25 m)
  const MAXII = 12;
  const IMP_ISL = new Float64Array(MAXII * 3); // x, z, rayon
  let nImpIsl = 0;
  const IMP_SHORE = 25;
  // Repères au sol (ombre + cible des baleines) et lueur des feux : rendu seulement
  const MAXMK = 4;
  const MARK = new Float64Array(MAXMK * 4); // x, z, rayon, intensité (0 = éteint)

  const BREATH_W = TWO_PI / 6.5; // respiration lente des tremplins (période 6.5 s)
  const BREATH_A = 0.1; // ±10 %
  const RISE = 0.62; // fraction de length côté montée (crête au point (x,z))
  const FALL = 0.38; // fraction côté retombée (plus raide)
  const WHIRL_SPIN = 1.1; // rad/s, sens trigo vu de dessus (comme un yaw positif)
  const UNDERWATER_HEX = 0x0c88ac; // bleu-turquoise profond saturé (teinte sous-marine + fond)
  const BACKDROP_DEPTH = 24; // m : disque « eau profonde » sous tout le reste
  const BACKDROP_RADIUS = 700;
  let sceneRef = null;

  // Scratch des extras (évite toute allocation dans sample)
  let exH = 0;
  let exGX = 0;
  let exGZ = 0;
  let exVY = 0;
  let exVX = 0; // vitesse orbitale horizontale des extras (houle de tempête seulement)
  let exVZ = 0;

  // ---------------------------------------------------------------------------
  // Houle de tempête (niveau 9, île de Ré) : hauteur pure (comme le clapot, hors inversion de Gerstner) sous un
  // masque spatial lisse M(x, z) ∈ [0, 1]. Composante 0 : Stokes 2e ordre η = A cos θ + (kA²/2) cos 2θ (crêtes
  // pointues, creux plats) ; autres : A cos θ. θ = k·(x, z) − ω t + φ, ω² = g k. Repère du masque : u = (p − o)·a
  // (long de l'île), v = (p − o)·n (vers le large) ; M = A(u) · S(v − vc(u)) · F(v), vc = table linéaire de la côte.
  // CPU (sample / heightAt) et GPU (ttStorm) suivent exactement la même formule. Aucun coût si inactive.
  // ---------------------------------------------------------------------------
  const STORM_MAXW = 3;
  const STORM_NC = 24; // valeurs de la table de côte vc(u)
  const STK = new Float64Array(STORM_MAXW * 8); // kx, kz, A, ω, φ, dirX, dirZ, k
  const STC = new Float64Array(STORM_NC);
  const STF = new Float64Array(16); // ox, oz, ax, az, nx, nz, u0, du, a0, a1, b0, b1, v0, v1, f0, f1
  let nStorm = 0;
  let stormB = 0; // amplitude de l'harmonique de Stokes (composante 0)
  let stormVelK = 0.8;
  let stormLook = 0; // assombrissement de la mer (météo, rendu seulement)
  let stM = 0, stGX = 0, stGZ = 0, stH = 0, stHG = 0, stHZ = 0, stVX = 0, stVY = 0, stVZ = 0, stEta = 0;
  function ssK(a, b, x) {
    const t = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a);
    return t * t * (3 - 2 * t);
  }
  function ssD(a, b, x) {
    if (x <= a || x >= b) return 0;
    const t = (x - a) / (b - a);
    return (6 * t * (1 - t)) / (b - a);
  }
  // masque + gradient → stM, stGX, stGZ
  function stormMask(x, z) {
    const rx = x - STF[0], rz = z - STF[1];
    const u = rx * STF[2] + rz * STF[3];
    const v = rx * STF[4] + rz * STF[5];
    let fi = (u - STF[6]) / STF[7];
    let slope = 0;
    if (fi < 0) fi = 0;
    else if (fi > STORM_NC - 1.001) fi = STORM_NC - 1.001;
    else slope = 1;
    const i0 = Math.floor(fi), fr = fi - i0;
    const c0 = STC[i0], c1 = STC[i0 + 1];
    const vc = c0 + (c1 - c0) * fr;
    const dvc = slope * (c1 - c0) / STF[7];
    const sIn = ssK(STF[8], STF[9], u), sOut = 1 - ssK(STF[10], STF[11], u);
    const A = sIn * sOut;
    const dA = ssD(STF[8], STF[9], u) * sOut - sIn * ssD(STF[10], STF[11], u);
    const w = v - vc;
    const S = ssK(STF[12], STF[13], w), dS = ssD(STF[12], STF[13], w);
    const F = 1 - ssK(STF[14], STF[15], v), dF = -ssD(STF[14], STF[15], v);
    stM = A * S * F;
    const dMu = dA * S * F - A * dS * dvc * F;
    const dMv = A * (dS * F + S * dF);
    stGX = dMu * STF[2] + dMv * STF[4];
    stGZ = dMu * STF[3] + dMv * STF[5];
  }
  // houle complète au point monde (x, z) → stH, stHG (∂h/∂x), stHZ (∂h/∂z), vitesses stVX/stVY/stVZ
  function evalStorm(x, z, t, wantGrad) {
    stH = stHG = stHZ = stVX = stVY = stVZ = stEta = 0;
    stormMask(x, z);
    if (stM <= 0 && stGX === 0 && stGZ === 0) return;
    let eta = 0, ex = 0, ez = 0, et = 0, ux = 0, uz = 0;
    for (let i = 0; i < nStorm; i++) {
      const o = i * 8;
      const th = STK[o] * x + STK[o + 1] * z - STK[o + 3] * t + STK[o + 4];
      const c = Math.cos(th), s = Math.sin(th);
      const A = STK[o + 2], om = STK[o + 3];
      eta += A * c;
      ex -= A * STK[o] * s;
      ez -= A * STK[o + 1] * s;
      et += A * om * s;
      const hv = A * om * c * stormVelK;
      ux += hv * STK[o + 5];
      uz += hv * STK[o + 6];
      if (i === 0 && stormB !== 0) {
        const c2 = Math.cos(2 * th), s2 = Math.sin(2 * th);
        eta += stormB * c2;
        ex -= 2 * stormB * STK[o] * s2;
        ez -= 2 * stormB * STK[o + 1] * s2;
        et += 2 * stormB * om * s2;
      }
    }
    stEta = eta;
    stH = stM * eta;
    stVY = stM * et;
    if (wantGrad) {
      stHG = stM * ex + eta * stGX;
      stHZ = stM * ez + eta * stGZ;
      stVX = stM * ux;
      stVZ = stM * uz;
    }
  }

  // Chutes : hauteur (offset de niveau, ≤ 0) + gradient + vitesse verticale (turbulences). Sans allocation.
  let flH = 0;
  let flGX = 0;
  let flGZ = 0;
  let flVY = 0;
  function evalFalls(x, z, t, wantGrad, turb) {
    let h = 0;
    let gx = 0;
    let gz = 0;
    let vy = 0;
    for (let j = 0; j < nFall; j++) {
      const o = j * FS;
      const rx = x - FD[o];
      const rz = z - FD[o + 1];
      const dx = FD[o + 2];
      const dz = FD[o + 3];
      const along = rx * dx + rz * dz;
      const l = -rx * dz + rz * dx; // perp = (−dz, dx)
      const hw = FD[o + 4];
      const bow = FD[o + 5];
      const drop = FD[o + 6];
      const q = l / hw;
      let u = along;
      let dul = 0; // ∂u/∂l
      if (q > -1 && q < 1) {
        u += bow * (1 - q * q);
        dul = (-2 * bow * q) / hw;
      }
      if (u <= -FALL_PRE) continue;
      let f;
      let df;
      if (u <= 0) {
        const s0 = (u + FALL_PRE) / FALL_PRE;
        const s = s0 * s0 * (3 - 2 * s0);
        f = -FALL_DD * s * s;
        df = (-FALL_DD * 2 * s * 6 * s0 * (1 - s0)) / FALL_PRE;
      } else if (u < FALL_BRINK) {
        const r = u / FALL_BRINK;
        f = -FALL_DD - (drop - FALL_DD) * r * r;
        df = (-2 * (drop - FALL_DD) * r) / FALL_BRINK;
      } else {
        f = -drop;
        df = 0;
        const A = FD[o + 7];
        const ub = u - FALL_BRINK;
        if (turb && A > 0 && ub < FALL_POOL) {
          const al = l < 0 ? -l : l;
          const w0 = ub < 4 ? (ub / 4) * (ub / 4) * (3 - (2 * ub) / 4) : 1;
          const e = (ub - FALL_POOL * 0.45) / (FALL_POOL * 0.55);
          const w1 = e <= 0 ? 1 : 1 - e * e * (3 - 2 * e);
          const el = (al - (hw - 8)) / 8;
          const w2 = el <= 0 ? 1 : el >= 1 ? 0 : 1 - el * el * (3 - 2 * el);
          const k = A * w0 * w1 * w2;
          if (k > 0) {
            let th = 0;
            for (let i = 0; i < NT; i++) {
              const ph = TKU[i] * along + TKL[i] * l - TOM[i] * t + TPH[i];
              const sn = Math.sin(ph);
              th += TW[i] * sn;
              if (wantGrad) {
                const c = Math.cos(ph) * TW[i] * k;
                const gu = TKU[i] * c;
                const gl = TKL[i] * c;
                gx += gu * dx - gl * dz;
                gz += gu * dz + gl * dx;
                vy -= TOM[i] * c;
              }
            }
            f += k * th;
          }
        }
      }
      h += f;
      if (wantGrad && df !== 0) {
        // ∇u = dir + ∂u/∂l · perp
        gx += df * (dx - dul * dz);
        gz += df * (dz + dul * dx);
      }
    }
    flH = h;
    flGX = gx;
    flGZ = gz;
    flVY = vy;
  }

  // Ondes d'impact : hauteur, gradient, ∂h/∂t et enveloppe locale (Σ S·E·G, ≈ amplitude locale). Sans allocation.
  let imH = 0;
  let imGX = 0;
  let imGZ = 0;
  let imVY = 0;
  let imEnv = 0;
  function evalImpacts(x, z, t, wantGrad) {
    let h = 0;
    let gx = 0;
    let gz = 0;
    let vy = 0;
    let env = 0;
    let any = false;
    for (let j = 0; j < nImp; j++) {
      const o = j * IS;
      const tau = t - IMP[o + 2];
      const life = IMP[o + 10];
      if (!(tau > 0) || tau >= life) continue;
      const dx = x - IMP[o];
      const dz = z - IMP[o + 1];
      const r2 = dx * dx + dz * dz;
      const sig = IMP[o + 8];
      const cg = IMP[o + 6];
      const re = IMP[o + 9] + cg * tau;
      const rs = Math.sqrt(r2 + IMP_EPS2);
      const u = rs - re;
      if (u > IMP_CUT * sig || u < -IMP_CUT * sig) continue;
      any = true;
      const A0 = IMP[o + 3];
      const itd = IMP[o + 7];
      const dec = Math.exp(-tau * itd);
      let ramp = 1;
      let dramp = 0;
      if (tau < IMP_RAMP) {
        const q = tau / IMP_RAMP;
        ramp = q * q * (3 - 2 * q);
        dramp = (6 * q * (1 - q)) / IMP_RAMP;
      }
      let fade = 1;
      if (tau > 0.75 * life) {
        const q = (tau - 0.75 * life) / (0.25 * life);
        fade = 1 - q * q * (3 - 2 * q);
      }
      const E = A0 * dec * ramp * fade;
      const is2 = 1 / (sig * sig);
      const G = Math.exp(-0.5 * u * u * is2);
      const S = Math.sqrt(Math.sqrt(IMP_R2 / (r2 + IMP_R2)));
      const k = IMP[o + 4];
      const om = IMP[o + 5];
      const ph = k * rs - om * tau;
      const c = Math.cos(ph);
      const SEG = S * E * G;
      h -= SEG * c;
      env += SEG;
      if (wantGrad) {
        const s = Math.sin(ph);
        const Q = SEG * ((0.5 * c) / (r2 + IMP_R2) + (u * c * is2 + k * s) / rs);
        gx += Q * dx;
        gz += Q * dz;
        const Ep = A0 * dec * fade * (dramp - ramp * itd);
        vy -= S * G * (Ep * c + E * (u * cg * is2 * c + om * Math.sin(ph)));
      }
    }
    if (any && nImpIsl > 0) {
      // masque des îles M (produit) et son gradient : h' = M·h, ∇h' = M·∇h + h·∇M
      let M = 1;
      let mx = 0;
      let mz = 0;
      for (let i = 0; i < nImpIsl; i++) {
        const ix = x - IMP_ISL[i * 3];
        const iz = z - IMP_ISL[i * 3 + 1];
        const a = IMP_ISL[i * 3 + 2];
        const d2 = ix * ix + iz * iz;
        const b = a + IMP_SHORE;
        if (d2 >= b * b) continue;
        const d = Math.sqrt(d2);
        if (d <= a) {
          M = 0;
          mx = mz = 0;
          break;
        }
        const q = (d - a) / IMP_SHORE;
        const m = q * q * (3 - 2 * q);
        if (wantGrad) {
          const dm = (6 * q * (1 - q)) / IMP_SHORE / d;
          mx = mx * m + M * dm * ix;
          mz = mz * m + M * dm * iz;
        }
        M *= m;
      }
      if (wantGrad) {
        gx = M * gx + h * mx;
        gz = M * gz + h * mz;
        vy *= M;
      }
      h *= M;
      env *= M;
    }
    imH = h;
    imGX = gx;
    imGZ = gz;
    imVY = vy;
    imEnv = env;
  }

  function computeExtras(x, z, t, wantGrad) {
    let h = 0;
    let gx = 0;
    let gz = 0;
    let vy = 0;
    if (nImp > 0) {
      evalImpacts(x, z, t, wantGrad);
      h = imH;
      gx = imGX;
      gz = imGZ;
      vy = imVY;
    }
    if (nFall > 0) {
      evalFalls(x, z, t, wantGrad, true);
      h += flH;
      gx += flGX;
      gz += flGZ;
      vy += flVY;
    }
    for (let j = 0; j < nJump; j++) {
      const o = j * JS;
      const rx = x - JUMP[o];
      const rz = z - JUMP[o + 1];
      const dx = JUMP[o + 2];
      const dz = JUMP[o + 3];
      const u = rx * dx + rz * dz;
      const a = JUMP[o + 8];
      const b = JUMP[o + 9];
      if (u <= -a || u >= b) continue;
      const v = -rx * dz + rz * dx; // perp = (−dz, dx) = droite du pilote
      const R = JUMP[o + 10];
      if (v <= -R || v >= R) continue;
      let f;
      let df;
      if (u < 0) {
        const s = (u + a) / a;
        const rs = Math.sqrt(s);
        const sg = s * rs; // s^1.5 : pente max vers 70 % de la montée → rampe qui lance
        f = 0.5 - 0.5 * Math.cos(PI * sg);
        df = (0.75 * PI * Math.sin(PI * sg) * rs) / a;
      } else {
        const s = u / b;
        f = 0.5 + 0.5 * Math.cos(PI * s);
        df = (-0.5 * PI * Math.sin(PI * s)) / b;
      }
      const q = v / R;
      const m = 1 - q * q;
      const lat = m * m * m; // cloche latérale à support compact (≈ gaussienne), C2 au bord
      const bph = BREATH_W * t + JUMP[o + 7];
      const amp0 = JUMP[o + 4];
      const amp = amp0 * (1 + BREATH_A * Math.sin(bph));
      const fl = f * lat;
      h += amp * fl;
      vy += amp0 * BREATH_A * BREATH_W * Math.cos(bph) * fl;
      if (wantGrad) {
        const du = amp * df * lat;
        const dv = (amp * f * (-6 * q * m * m)) / R;
        gx += du * dx - dv * dz;
        gz += du * dz + dv * dx;
      }
    }
    for (let j = 0; j < nWhirl; j++) {
      const o = j * 4;
      const rx = x - WHIRL[o];
      const rz = z - WHIRL[o + 1];
      const R = WHIRL[o + 2];
      const d2 = rx * rx + rz * rz;
      if (d2 >= R * R) continue;
      const depth = WHIRL[o + 3];
      const s = Math.sqrt(d2) / R;
      const om = 1 - s;
      // entonnoir F(s) = (1−s)³(1+3s) : F(0)=1, F'(0)=0 (fond arrondi), F(1)=F'(1)=F''(1)=0
      h -= depth * om * om * om * (1 + 3 * s);
      if (wantGrad) {
        const g = (12 * depth * om * om) / (R * R);
        gx += g * rx;
        gz += g * rz;
      }
    }
    exVX = exVZ = 0;
    if (nStorm > 0) {
      evalStorm(x, z, t, wantGrad);
      h += stH;
      gx += stHG;
      gz += stHZ;
      vy += stVY;
      exVX = stVX;
      exVZ = stVZ;
    }
    exH = h;
    exGX = gx;
    exGZ = gz;
    exVY = vy;
  }

  // Inversion du déplacement horizontal : trouve le point de grille (x0, z0) tel que x0 + D(x0) = (x, z).
  let inv0X = 0;
  let inv0Z = 0;
  function invert(x, z) {
    let x0 = x;
    let z0 = z;
    for (let it = 0; it < ITER; it++) {
      let dx = 0;
      let dz = 0;
      for (let i = 0; i < NW; i++) {
        const c = Math.cos(KX[i] * x0 + KZ[i] * z0 + PH[i]);
        dx += HX[i] * c;
        dz += HZ[i] * c;
      }
      x0 = x - dx;
      z0 = z - dz;
    }
    inv0X = x0;
    inv0Z = z0;
  }

  function preparePhases(t) {
    for (let i = 0; i < NW; i++) PH[i] = PHI[i] - OMEGA[i] * t;
    for (let i = 0; i < NC; i++) CPH[i] = CPHI[i] - COM[i] * t;
  }

  function fin(v) {
    return v > -1e9 && v < 1e9 ? v : 0; // rejette NaN / ±Infinity
  }

  const Water = (TT.Water = {
    time: 0,
    mesh: null,
    material: null,
    uniforms: null,
    waves: WAVES,
    swellDirection: { x: Math.cos(SWELL_DIR), z: Math.sin(SWELL_DIR) },
    params: {
      sumAmplitude: SUM_A, sumHorizontal: SUM_H, sumKH: SUM_KH, sumKA: SUM_KA, iterations: ITER,
      gridH0: GRID_H0, gridC: GRID_C, gridSegments: GRID_SEG, gridRadius: GRID_RADIUS,
      maxJumps: MAXJ, maxWhirlpools: MAXW, maxFoamSpots: MAXF,
      jumpRise: RISE, jumpFall: FALL, breathPeriod: TWO_PI / BREATH_W, breathAmount: BREATH_A,
      whirlSpin: WHIRL_SPIN, swellScale: 1, steepnessScale: 1,
      chopCount: NC, chopScale: CHOP_SCALE, chopSumAmplitude: CHOP_SUM_A,
      maxImpacts: MAXI, impactRefRadius: IMP_R, impactSigmaK: IMP_SIGMA_K, impactLife: IMP_LIFE, impactMaxKA: 0.4,
    },
    chops: CHOPS,
  });

  // Multiplicateur d'amplitude de la houle (niveaux : 0.6 → 1.35), identique CPU (sample/heightAt) et GPU.
  Water.setSwellScale = function (k) {
    k = num(k, 1);
    k = k < 0 ? 0 : k > 1.6 ? 1.6 : k;
    applySwell(k);
    const P = Water.params;
    P.sumAmplitude = SUM_A;
    P.sumHorizontal = SUM_H;
    P.sumKH = SUM_KH;
    P.sumKA = SUM_KA;
    P.swellScale = SWELL_SCALE;
    P.steepnessScale = Q_SCALE;
    P.chopScale = CHOP_SCALE;
    P.chopSumAmplitude = CHOP_SUM_A;
    pushWaveUniforms();
    pushChopUniforms();
  };
  Water.getSwellScale = () => SWELL_SCALE;
  Water.getChopScale = () => CHOP_SCALE;

  let defaultOut = null;

  // sample(x, z, out, t) → out = { height, normal (unitaire), velocity (vitesse orbitale m/s) }. Sans allocation
  // si out est fourni (et réutilisé) ; sinon un objet interne partagé est rempli (à copier si on le garde).
  // Fournisseur de surface (toboggan du niveau 7) : fn(x, z, out, t, yHint) → true si (x, z) est dans son domaine
  // (il remplit alors out = { height, normal, velocity, slide: 1 }), false sinon (→ mer). yHint (facultatif) départage
  // des couches superposées (hélice). null = aucun (niveaux 1–6 : aucun surcoût).
  let PROVIDER = null;
  Water.setSurfaceProvider = function (fn) {
    PROVIDER = typeof fn === 'function' ? fn : null;
  };
  Object.defineProperty(Water, 'surfaceProvider', { enumerable: true, get: () => PROVIDER });
  const provOut = { height: 0, normal: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3(), slide: 0 };

  Water.sample = function (x, z, out, t, yHint) {
    if (t === undefined) t = Water.time;
    x = fin(x);
    z = fin(z);
    t = t > -1e7 && t < 1e7 ? t : 0;
    if (!out) {
      if (!defaultOut) defaultOut = { height: 0, normal: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3() };
      out = defaultOut;
    }
    if (!out.normal) out.normal = new THREE.Vector3(0, 1, 0);
    if (!out.velocity) out.velocity = new THREE.Vector3();
    if (PROVIDER) {
      if (PROVIDER(x, z, out, t, yHint)) return out;
      out.slide = 0;
    }
    preparePhases(t);
    invert(x, z);
    const x0 = inv0X;
    const z0 = inv0Z;
    let y = 0;
    let txx = 0; // ∂x/∂x0 − 1
    let txz = 0; // ∂z/∂x0 = ∂x/∂z0
    let tzz = 0; // ∂z/∂z0 − 1
    let txy = 0; // ∂y/∂x0
    let tzy = 0; // ∂y/∂z0
    let vx = 0;
    let vy = 0;
    let vz = 0;
    for (let i = 0; i < NW; i++) {
      const th = KX[i] * x0 + KZ[i] * z0 + PH[i];
      const s = Math.sin(th);
      const c = Math.cos(th);
      y += AMP[i] * s;
      txx -= KHXX[i] * s;
      txz -= KHXZ[i] * s;
      tzz -= KHZZ[i] * s;
      txy += KAX[i] * c;
      tzy += KAZ[i] * c;
      vx += HXW[i] * s;
      vy -= AW[i] * c;
      vz += HZW[i] * s;
    }
    // Normale de Gerstner N = Tz × Tx, avec Tx = (1+txx, txy, txz), Tz = (txz, tzy, 1+tzz).
    const ax = 1 + txx;
    const az = 1 + tzz;
    const nx = tzy * txz - az * txy;
    const ny = az * ax - txz * txz; // = jacobien > 0
    const nz = txz * txy - tzy * ax;
    computeExtras(x, z, t, true);
    evalChop(x, z, true);
    const gx = -nx / ny + exGX + chGX; // ∂h/∂x monde
    const gz = -nz / ny + exGZ + chGZ; // ∂h/∂z monde
    const invLen = 1 / Math.sqrt(gx * gx + 1 + gz * gz);
    out.height = y + exH + chH;
    out.normal.set(-gx * invLen, invLen, -gz * invLen);
    out.velocity.set(vx + chVX + exVX, vy + exVY + chVY, vz + chVZ + exVZ);
    return out;
  };

  Water.heightAt = function (x, z, t, yHint) {
    if (t === undefined) t = Water.time;
    x = fin(x);
    z = fin(z);
    t = t > -1e7 && t < 1e7 ? t : 0;
    if (PROVIDER && PROVIDER(x, z, provOut, t, yHint)) return provOut.height;
    preparePhases(t);
    invert(x, z);
    let y = 0;
    for (let i = 0; i < NW; i++) y += AMP[i] * Math.sin(KX[i] * inv0X + KZ[i] * inv0Z + PH[i]);
    computeExtras(x, z, t, false);
    evalChop(x, z, false);
    return y + exH + chH;
  };

  // Point de grille (non déplacé) dont le déplacement de Gerstner tombe en (x, z). Utile aux tests / FX.
  Water.undisplace = function (x, z, t, out) {
    if (t === undefined) t = Water.time;
    preparePhases(fin(t));
    invert(fin(x), fin(z));
    out = out || {};
    out.x = inv0X;
    out.z = inv0Z;
    return out;
  };

  // Position déplacée (sans extras) d'un point de grille : la formule exacte du vertex shader (champ proche).
  Water.displace = function (x0, z0, t, out) {
    if (t === undefined) t = Water.time;
    preparePhases(fin(t));
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (let i = 0; i < NW; i++) {
      const th = KX[i] * x0 + KZ[i] * z0 + PH[i];
      const c = Math.cos(th);
      dx += HX[i] * c;
      dz += HZ[i] * c;
      dy += AMP[i] * Math.sin(th);
    }
    const x = x0 + dx;
    const z = z0 + dz;
    evalChop(x, z, false); // champ proche : atténuation GPU = 1
    out = out || {};
    out.x = x;
    out.y = dy + chH;
    out.z = z;
    return out;
  };

  // ---------------------------------------------------------------------------
  // Setters
  // ---------------------------------------------------------------------------
  function num(v, def) {
    return typeof v === 'number' && v > -1e9 && v < 1e9 ? v : def;
  }

  Water.setJumpWaves = function (list) {
    list = list || [];
    if (list.length > MAXJ) console.warn('TT.Water.setJumpWaves : max ' + MAXJ + ' tremplins, le reste est ignoré');
    nJump = Math.min(list.length, MAXJ);
    for (let j = 0; j < nJump; j++) {
      const w = list[j] || {};
      const o = j * JS;
      let dx = num(w.dirX, 0);
      let dz = num(w.dirZ, -1);
      const l = Math.hypot(dx, dz);
      if (l < 1e-6) {
        dx = 0;
        dz = -1;
      } else {
        dx /= l;
        dz /= l;
      }
      const len = Math.max(2, num(w.length, 18));
      const width = Math.max(1, num(w.width, 14));
      JUMP[o] = num(w.x, 0);
      JUMP[o + 1] = num(w.z, 0);
      JUMP[o + 2] = dx;
      JUMP[o + 3] = dz;
      JUMP[o + 4] = num(w.amp, 1.8);
      JUMP[o + 5] = width;
      JUMP[o + 6] = len;
      JUMP[o + 7] = j * 2.39996; // déphasage (angle d'or) : les tremplins ne respirent pas à l'unisson
      JUMP[o + 8] = RISE * len;
      JUMP[o + 9] = FALL * len;
      JUMP[o + 10] = 2 * width;
    }
    pushJumpUniforms();
  };

  Water.setWhirlpools = function (list) {
    list = list || [];
    if (list.length > MAXW) console.warn('TT.Water.setWhirlpools : max ' + MAXW + ' tourbillons');
    nWhirl = Math.min(list.length, MAXW);
    for (let j = 0; j < nWhirl; j++) {
      const w = list[j] || {};
      WHIRL[j * 4] = num(w.x, 0);
      WHIRL[j * 4 + 1] = num(w.z, 0);
      WHIRL[j * 4 + 2] = Math.max(1, num(w.radius, 20));
      WHIRL[j * 4 + 3] = num(w.depth, 2.5);
    }
    pushStaticUniforms();
  };

  Water.setFoamSpots = function (list) {
    list = list || [];
    if (list.length > MAXF) console.warn('TT.Water.setFoamSpots : max ' + MAXF + ' zones d\'écume');
    nFoam = Math.min(list.length, MAXF);
    for (let j = 0; j < nFoam; j++) {
      const w = list[j] || {};
      FOAM[j * 3] = num(w.x, 0);
      FOAM[j * 3 + 1] = num(w.z, 0);
      FOAM[j * 3 + 2] = Math.max(0.5, num(w.radius, 10));
    }
    pushStaticUniforms();
  };

  // Chutes d'une rivière : [{ x, z (milieu de la corde de crête), dirX, dirZ (aval), halfWidth, bow, drop, turb? }]
  // Crête : P(l) = (x, z) + perp·l − dir·bow·(1 − (l/halfWidth)²), perp = (−dirZ, dirX). Le niveau descend de drop
  // (profil : descente de 0,35 m sur 40 m, rebord parabolique de 2,5 m, palier + turbulences sur 45 m). [] = mer.
  Water.setFalls = function (list) {
    list = list || [];
    if (list.length > MAXFALL) console.warn('TT.Water.setFalls : max ' + MAXFALL + ' chutes');
    nFall = Math.min(list.length, MAXFALL);
    FALL_LIST.length = 0;
    for (let j = 0; j < nFall; j++) {
      const w = list[j] || {};
      const o = j * FS;
      let dx = num(w.dirX, 0);
      let dz = num(w.dirZ, -1);
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const drop = Math.max(0.5, num(w.drop, 8));
      FD[o] = num(w.x, 0);
      FD[o + 1] = num(w.z, 0);
      FD[o + 2] = dx;
      FD[o + 3] = dz;
      FD[o + 4] = Math.max(2, num(w.halfWidth, 60));
      FD[o + 5] = Math.max(0, num(w.bow, 0));
      FD[o + 6] = drop;
      FD[o + 7] = Math.max(0, num(w.turb, TT.clamp(0.3 * (drop / 8), 0.15, 0.4)));
      FALL_LIST.push({ x: FD[o], z: FD[o + 1], dirX: dx, dirZ: dz, halfWidth: FD[o + 4], bow: FD[o + 5], drop, turb: FD[o + 7] });
    }
    // niveaux haut / bas de chaque chute (au milieu de la crête)
    for (let j = 0; j < nFall; j++) {
      const F = FALL_LIST[j];
      const cx = F.x - F.dirX * F.bow, cz = F.z - F.dirZ * F.bow;
      F.yTop = Water.baseLevel(cx - F.dirX * (FALL_PRE + 5), cz - F.dirZ * (FALL_PRE + 5));
      F.yBottom = F.yTop - F.drop;
    }
    pushFallUniforms();
  };
  Water.falls = FALL_LIST;
  Water.fallProfile = { dd: FALL_DD, pre: FALL_PRE, brink: FALL_BRINK, pool: FALL_POOL };
  // Niveau de base (sans houle ni turbulences) : 0 en mer, paliers sur la rivière.
  Water.baseLevel = function (x, z, yHint) {
    if (PROVIDER && PROVIDER(fin(x), fin(z), provOut, Water.time, yHint)) return provOut.height;
    if (nFall === 0) return 0;
    evalFalls(fin(x), fin(z), 0, false, false);
    return flH;
  };

  // Couleurs de l'eau (par niveau) : { deep, mid, shallow, underwater, underFog, underBg } (hex) ; null = palette mer.
  Water.setColors = function (c) {
    c = c || {};
    const P = TT.PALETTE;
    const U = ensureUniforms();
    U.uDeep.value.copy(colorFromHex(c.deep != null ? c.deep : P.seaDeep));
    U.uMid.value.copy(colorFromHex(c.mid != null ? c.mid : P.seaMid));
    U.uShallow.value.copy(colorFromHex(c.shallow != null ? c.shallow : P.seaShallow));
    Water.underwaterColor.copy(colorFromHex(c.underwater != null ? c.underwater : UNDERWATER_HEX));
    uwFogCol.copy(colorFromHex(c.underFog != null ? c.underFog : UW_FOG_HEX));
    uwBgCol.copy(colorFromHex(c.underBg != null ? c.underBg : UW_BG_HEX));
    uwFogBase.copy(uwFogCol);
    uwBgBase.copy(uwBgCol);
  };
  // Palette du niveau 10 (haute mer, tubes sous-marins) : bleu marine intense, brume bleu profond, jamais de sable.
  Water.ABYSS_COLORS = { deep: 0x07357f, mid: 0x0d62b4, shallow: 0x35a8e0, underwater: 0x07305f, underFog: 0x0d5a94, underBg: 0x0b4d84 };
  // ---------------------------------------------------------------------------
  // Tubes sous-marins du niveau 10 (TT.Tube) : setTube(T | null).
  //  - la nappe de mer est découpée à l'intérieur du verre (2 embouchures les plus proches de la caméra, T.cuts) ;
  //  - l'abysse : dôme en dégradé (lueur turquoise en haut, bleu nuit en bas) à la place du disque de fond ;
  //  - brume, voile et absorption adaptés : skis et pilotes restent lisibles à −40 m.
  // null : rendu et paramètres d'origine, à l'identique.
  // ---------------------------------------------------------------------------
  let TUBE = null;
  let tubeIn = 0; // 0..1 : caméra dans un tube
  let savedUwParams = null;
  let abyssDome = null;
  const ABY = { // couleurs de l'abysse : près de la surface → au fond
    top0: colorFromHex(0x63dcee), top1: colorFromHex(0x2fa4ea),
    mid0: colorFromHex(0x1f8fd0), mid1: colorFromHex(0x0c4f9e),
    low0: colorFromHex(0x06265c), low1: colorFromHex(0x070a30),
  };
  const ABU = {
    uAbyTop: { value: ABY.top0.clone() }, uAbyMid: { value: ABY.mid0.clone() }, uAbyLow: { value: ABY.low0.clone() },
    uAbyP: { value: new THREE.Vector4(0.0085, 0, 0, 0) }, // x = extinction / m, y = profondeur de la caméra, z = 1 : au fond, le dôme est plein
  };
  // ttAbyss(dir) : couleur de l'eau au loin ; ttSeaFog(col, P) : objet vu à travers l'eau (trajet immergé seulement)
  const ABYSS_GLSL = `
uniform vec3 uAbyTop;
uniform vec3 uAbyMid;
uniform vec3 uAbyLow;
uniform vec4 uAbyP;
vec3 ttAbyss(vec3 d) {
  vec3 c = mix(uAbyMid, uAbyTop, smoothstep(0.02, 0.85, d.y));
  return mix(c, uAbyLow, 1.0 - smoothstep(-0.55, 0.10, d.y));
}
float ttSeaFogK(vec3 P) {
  float cy = cameraPosition.y;
  float fr = cy < 0.0 ? (P.y < 0.0 ? 1.0 : cy / (cy - P.y)) : (P.y < 0.0 ? P.y / (P.y - cy) : 0.0);
  float od = uAbyP.x * (length(P - cameraPosition) * fr + (cy < 0.0 ? 0.0 : 2.0 * max(-P.y, 0.0)));
  return 1.0 - exp(-od * sqrt(od));
}
vec3 ttSeaFog(vec3 col, vec3 P) { return mix(col, ttAbyss(normalize(P - cameraPosition)), ttSeaFogK(P)); }
`;
  Water.abyssGLSL = { uniforms: ABU, pars: ABYSS_GLSL };

  function buildAbyssDome() {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(1, 32, 20),
      new THREE.ShaderMaterial({
        uniforms: Object.assign({ uK: { value: 0 }, uLate: { value: 0 }, uTime: ensureUniforms().uTime }, ABU),
        vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 420.0, 1.0); }',
        fragmentShader: `
uniform float uK;
uniform float uLate; // 1 : caméra sous la mer
uniform float uTime;
varying vec3 vD;
${ABYSS_GLSL}
void main() {
  vec3 d = normalize(vD);
  // moitié basse toujours pleine (vue à travers la mer) ; moitié haute : se remplit avec la profondeur, de l'horizon au zénith
  float a = max(1.0 - smoothstep(-0.01, 0.02, d.y - uLate * 0.035), smoothstep(0.0, 0.35, uK * 1.35 - max(d.y, 0.0)));
  if (a <= 0.004) discard;
  vec3 c = ttAbyss(d);
  // rais de lumière qui tombent de la surface
  if (uK > 0.01) {
    float az = atan(d.z, d.x);
    float w = az * 9.0 + 0.6 * sin(az * 5.0 + uTime * 0.21);
    float ray = smoothstep(0.55, 1.0, sin(w + uTime * 0.13)) * 0.6 + smoothstep(0.7, 1.0, sin(w * 2.31 - uTime * 0.19)) * 0.4;
    c += (uAbyTop - c) * ray * 0.28 * uK * smoothstep(-0.28, 0.35, d.y) * (1.0 - smoothstep(0.75, 1.0, d.y));
  }
  gl_FragColor = vec4(c, a);
}`,
        // dans la file opaque (avant la nappe de mer) mais mélangé : CustomBlending sans « transparent »
        blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
      })
    );
    m.name = 'TT.Water.abyss';
    m.frustumCulled = false;
    m.renderOrder = -500;
    m.userData.noUnderwater = true;
    return m;
  }

  Water.setTube = function (T) {
    const U = ensureUniforms();
    const P = underwaterUniforms().ttUwParams.value;
    TUBE = T && T.cuts && T.cuts.length ? T : null;
    tubeIn = 0;
    if (TUBE) {
      if (!savedUwParams) savedUwParams = P.clone();
      if (!abyssDome) abyssDome = buildAbyssDome();
      if (sceneRef && abyssDome.parent !== sceneRef) sceneRef.add(abyssDome);
    } else {
      if (savedUwParams) P.copy(savedUwParams);
      savedUwParams = null;
      uwFogCol.copy(uwFogBase);
      uwBgCol.copy(uwBgBase);
      U.uTubeOn.value = 0;
      if (Water.backdrop) Water.backdrop.visible = true;
      if (abyssDome) {
        if (abyssDome.parent) abyssDome.parent.remove(abyssDome);
        abyssDome.geometry.dispose();
        abyssDome.material.dispose();
        abyssDome = null;
      }
    }
    syncUnderwater(null);
  };

  // par image, caméra réellement rendue : embouchures proches, couleurs et paramètres selon la profondeur
  function syncTube(c, depth) {
    const U = Water.uniforms;
    let a = -1, b = -1, da = Infinity, db = Infinity;
    const L = TUBE.cuts;
    for (let i = 0; i < L.length; i++) {
      const dx = L[i].x - c.position.x, dz = L[i].z - c.position.z, d = dx * dx + dz * dz;
      if (d < da) { b = a; db = da; a = i; da = d; } else if (d < db) { b = i; db = d; }
    }
    for (let j = 0; j < 2; j++) {
      const i = j ? b : a;
      if (i < 0) { U.uTubeA.value[j].set(0, 0, 0, -1); U.uTubeB.value[j].set(60, 0, 0, 0); continue; }
      const m = L[i];
      U.uTubeA.value[j].set(m.x, m.z, m.dx, m.dz);
      U.uTubeB.value[j].set(m.E, m.g, m.k, TUBE.R);
    }
    U.uTubeOn.value = 1;
    tubeIn = TUBE.insideK(c.position);
    const k = TT.smoothstep(0, 9, depth); // mêmes teintes que le fond de deep_life.js, plein à 8 m
    ABU.uAbyTop.value.copy(ABY.top0).lerp(ABY.top1, k);
    ABU.uAbyMid.value.copy(ABY.mid0).lerp(ABY.mid1, k);
    ABU.uAbyLow.value.copy(ABY.low0).lerp(ABY.low1, k);
    ABU.uAbyP.value.y = depth;
    uwFogCol.copy(ABU.uAbyMid.value);
    uwBgCol.copy(ABU.uAbyMid.value);
    // absorption des matériaux ordinaires : x / m de profondeur, y / m de distance, z teinte minimale, w saturation
    const q = savedUwParams;
    uwUniforms.ttUwParams.value.set(0.05 + (0.005 - 0.05) * tubeIn, 0.004, 0.05 + (0.02 - 0.05) * tubeIn, q.w + (0.35 - q.w) * tubeIn);
    if (Water.backdrop) Water.backdrop.visible = false;
    if (abyssDome) {
      const K = depth > 0 ? TT.smoothstep(0, 0.6, depth) * (1 - tubeIn) + TT.smoothstep(3, 26, depth) * tubeIn : 0; // dans le tube : le ciel reste visible par la sortie
      abyssDome.material.uniforms.uK.value = K;
      ABU.uAbyP.value.z = TT.smoothstep(0.12, 0.3, K);
      // sous l'eau : dessiné après les objets opaques, il couvre tout ce qui est au-delà de 420 m (nuages, îles)
      const late = depth > 0.3;
      abyssDome.material.uniforms.uLate.value = TT.smoothstep(0.2, 1.2, depth);
      abyssDome.renderOrder = late ? 900 : -500;
      abyssDome.material.depthTest = late;
      abyssDome.visible = true;
    }
  }

  // Échelle du clapot imposée (rivière : petit clapot) ; null = automatique (suit la houle, plancher 0,85).
  Water.setChopScale = function (k) {
    CHOP_FORCE = typeof k === 'number' && k >= 0 && k < 3 ? k : null;
    applyChop(SWELL_SCALE);
    Water.params.chopScale = CHOP_SCALE;
    Water.params.chopSumAmplitude = CHOP_SUM_A;
    pushChopUniforms();
  };

  // Houle de tempête (voir evalStorm). cfg = {
  //   waves: [{ L, A, dir (rad, plan x/z : propagation (cos, sin)), phi }] (≤ 3 ; la 1re reçoit l'harmonique de Stokes),
  //   frame: { ox, oz, ax, az, nx, nz } (a, n unitaires), coast: { u0, du, v: [≤ 24 valeurs] },
  //   uIn: [a0, a1], uOut: [b0, b1], vOn: [v0, v1] (au-dessus de vc), vFar: [f0, f1], velK }  ; null = aucune.
  const STORM_INFO = { active: false, waves: [], sumAmplitude: 0, stokes: 0 };
  Water.storm = STORM_INFO;
  Water.setStorm = function (cfg) {
    nStorm = 0;
    stormB = 0;
    STORM_INFO.active = false;
    STORM_INFO.waves.length = 0;
    STORM_INFO.sumAmplitude = 0;
    if (cfg && Array.isArray(cfg.waves) && cfg.frame) {
      const F = cfg.frame;
      STF[0] = num(F.ox, 0); STF[1] = num(F.oz, 0);
      STF[2] = num(F.ax, 1); STF[3] = num(F.az, 0); STF[4] = num(F.nx, 0); STF[5] = num(F.nz, 1);
      const co = cfg.coast || {};
      STF[6] = num(co.u0, 0); STF[7] = Math.max(1, num(co.du, 50));
      const cv = Array.isArray(co.v) ? co.v : [];
      for (let i = 0; i < STORM_NC; i++) STC[i] = num(cv[Math.min(i, cv.length - 1)], 0);
      const p2 = (a, i, d) => num(a && a[i], d);
      STF[8] = p2(cfg.uIn, 0, -1e5); STF[9] = Math.max(STF[8] + 1, p2(cfg.uIn, 1, -1e5 + 1));
      STF[10] = p2(cfg.uOut, 0, 1e5); STF[11] = Math.max(STF[10] + 1, p2(cfg.uOut, 1, 1e5 + 1));
      STF[12] = p2(cfg.vOn, 0, 0); STF[13] = Math.max(STF[12] + 1, p2(cfg.vOn, 1, 50));
      STF[14] = p2(cfg.vFar, 0, 1e5); STF[15] = Math.max(STF[14] + 1, p2(cfg.vFar, 1, 1e5 + 1));
      stormVelK = num(cfg.velK, 0.8);
      const n = Math.min(STORM_MAXW, cfg.waves.length);
      for (let i = 0; i < n; i++) {
        const w = cfg.waves[i] || {};
        const L = Math.max(5, num(w.L, 150));
        const k = TWO_PI / L;
        const dir = num(w.dir, 0);
        const o = i * 8;
        STK[o] = k * Math.cos(dir); STK[o + 1] = k * Math.sin(dir);
        STK[o + 2] = Math.max(0, num(w.A, 0)); STK[o + 3] = Math.sqrt(G * k); STK[o + 4] = num(w.phi, 0);
        STK[o + 5] = Math.cos(dir); STK[o + 6] = Math.sin(dir); STK[o + 7] = k;
        STORM_INFO.waves.push({ length: L, amplitude: STK[o + 2], dirX: STK[o + 5], dirZ: STK[o + 6], k, omega: STK[o + 3], speed: STK[o + 3] / k, period: TWO_PI / STK[o + 3] });
        STORM_INFO.sumAmplitude += STK[o + 2];
      }
      nStorm = n;
      if (n > 0 && cfg.stokes !== false) stormB = 0.5 * STK[7] * STK[2] * STK[2];
      STORM_INFO.stokes = stormB;
      STORM_INFO.active = n > 0;
    }
    pushStormUniforms();
  };
  // masque (0..1) et houle au point : out = { mask, height, eta } (eta = houle sans masque)
  Water.stormAt = function (x, z, out, t) {
    out = out || {};
    if (t === undefined) t = Water.time;
    if (nStorm > 0) evalStorm(fin(x), fin(z), t, false);
    else stM = stH = stEta = 0;
    out.mask = nStorm > 0 ? stM : 0;
    out.height = nStorm > 0 ? stH : 0;
    out.eta = nStorm > 0 ? stEta : 0;
    return out;
  };
  // assombrissement de la mer par la météo (0 soleil … 1 tempête) : rendu seulement
  Water.setStormLook = function (k) {
    stormLook = TT.clamp(num(k, 0), 0, 1);
    const U = Water.uniforms;
    if (U && U.uStormD) U.uStormD.value.x = stormLook;
  };

  // ---------------------------------------------------------------------------
  // Ondes d'impact (spectacle du niveau 1) — mêmes formules CPU (sample / heightAt) et GPU.
  // ---------------------------------------------------------------------------
  const IMP_MAX_KA = 0.4; // cambrure maximale k·A (sous la limite de Stokes ≈ 0,44 : pas de renversement)
  // addImpactWave({ x, z, t0 (défaut : maintenant), amp (m, A0), L (m, longueur d'onde), decay (s, τd), life (s) })
  // → indice du créneau. Max MAXI ondes : au-delà, la plus faible (A0·e^(−τ/τd)) est recyclée. Superposition linéaire.
  Water.addImpactWave = function (o) {
    o = o || {};
    const L = TT.clamp(num(o.L, 52), 20, 120);
    const k = TWO_PI / L;
    const om = Math.sqrt(G * k);
    let A = Math.max(0, num(o.amp, 3));
    if (k * A > IMP_MAX_KA) A = IMP_MAX_KA / k;
    let j = nImp;
    if (nImp >= MAXI) {
      j = 0;
      let wMin = Infinity;
      const now = Water.time;
      for (let i = 0; i < nImp; i++) {
        const q = i * IS;
        const w = IMP[q + 3] * Math.exp(-Math.max(0, now - IMP[q + 2]) * IMP[q + 7]);
        if (w < wMin) {
          wMin = w;
          j = i;
        }
      }
    } else nImp++;
    const p = j * IS;
    IMP[p] = num(o.x, 0);
    IMP[p + 1] = num(o.z, 0);
    IMP[p + 2] = num(o.t0, Water.time);
    IMP[p + 3] = A;
    IMP[p + 4] = k;
    IMP[p + 5] = om;
    IMP[p + 6] = om / k / 2; // vitesse de groupe en eau profonde = c / 2
    IMP[p + 7] = 1 / Math.max(1, num(o.decay, 32));
    IMP[p + 8] = IMP_SIGMA_K * L;
    IMP[p + 9] = IMP_R0;
    IMP[p + 10] = TT.clamp(num(o.life, IMP_LIFE), 4, 300);
    pushImpactUniforms();
    return j;
  };
  Water.clearImpactWaves = function () {
    nImp = 0;
    pushImpactUniforms();
  };
  // Îles où l'onde s'éteint : [{ x, z, radius }] (max MAXII, les premières gardées).
  Water.setImpactIslands = function (list) {
    list = list || [];
    nImpIsl = Math.min(list.length, MAXII);
    for (let i = 0; i < nImpIsl; i++) {
      const w = list[i] || {};
      IMP_ISL[i * 3] = num(w.x, 0);
      IMP_ISL[i * 3 + 1] = num(w.z, 0);
      IMP_ISL[i * 3 + 2] = Math.max(1, num(w.radius, 10)) * 1.05;
    }
    pushImpactUniforms();
  };
  // Liste publique (lecture) : { x, z, t0, amp, L, k, omega, phaseSpeed, groupSpeed, decay, sigma }
  Water.impactWaves = function () {
    const out = [];
    for (let j = 0; j < nImp; j++) {
      const o = j * IS;
      out.push({ x: IMP[o], z: IMP[o + 1], t0: IMP[o + 2], amp: IMP[o + 3], L: TWO_PI / IMP[o + 4], k: IMP[o + 4], omega: IMP[o + 5],
        phaseSpeed: IMP[o + 5] / IMP[o + 4], groupSpeed: IMP[o + 6], decay: 1 / IMP[o + 7], sigma: IMP[o + 8], life: IMP[o + 10] });
    }
    return out;
  };
  // Contribution des ondes d'impact seules en (x, z) : out = { height, envelope (≈ amplitude locale), vy }
  Water.impactAt = function (x, z, t, out) {
    if (t === undefined) t = Water.time;
    out = out || {};
    if (nImp > 0) evalImpacts(fin(x), fin(z), fin(t), true);
    else imH = imEnv = imVY = 0;
    out.height = imH;
    out.envelope = imEnv;
    out.vy = imVY;
    return out;
  };
  Object.defineProperty(Water, 'impactCount', { enumerable: true, get: () => nImp });
  // Repère au sol i (0..3) : ombre + cible qui pulse (rendu seulement). k ≤ 0 éteint.
  Water.setMark = function (i, x, z, radius, k) {
    i |= 0;
    if (i < 0 || i >= MAXMK) return;
    MARK[i * 4] = num(x, 0);
    MARK[i * 4 + 1] = num(z, 0);
    MARK[i * 4 + 2] = Math.max(0.5, num(radius, 6));
    MARK[i * 4 + 3] = Math.max(0, num(k, 0));
    const U = Water.uniforms;
    if (U && U.uMark) U.uMark.value[i].set(MARK[i * 4], MARK[i * 4 + 1], MARK[i * 4 + 2], MARK[i * 4 + 3]);
  };
  // Lueur d'un feu d'artifice sur l'eau : centre (x, z), rayon (m), couleur (0..1), intensité k (0 = éteint).
  Water.setFlash = function (x, z, radius, r, g, b, k) {
    const U = Water.uniforms;
    if (!U || !U.uFlash) return;
    U.uFlash.value.set(num(x, 0), num(z, 0), Math.max(1, num(radius, 80)), Math.max(0, num(k, 0)));
    U.uFlashCol.value.setRGB(num(r, 1), num(g, 1), num(b, 1));
  };

  function pushImpactUniforms() {
    const U = Water.uniforms;
    if (!U || !U.uImpA) return;
    const t = Water.time;
    for (let j = 0; j < MAXI; j++) {
      const o = j * IS;
      if (j < nImp) {
        const tau = t - IMP[o + 2];
        let E = 0;
        let re = IMP[o + 9];
        let ph = 0;
        const life = IMP[o + 10];
        if (tau > 0 && tau < life) {
          const q = tau < IMP_RAMP ? tau / IMP_RAMP : 1;
          let fade = 1;
          if (tau > 0.75 * life) {
            const f2 = (tau - 0.75 * life) / (0.25 * life);
            fade = 1 - f2 * f2 * (3 - 2 * f2);
          }
          E = IMP[o + 3] * Math.exp(-tau * IMP[o + 7]) * q * q * (3 - 2 * q) * fade;
          re += IMP[o + 6] * tau;
          ph = IMP[o + 5] * tau;
          ph -= TWO_PI * Math.floor(ph / TWO_PI);
        }
        U.uImpA.value[j].set(IMP[o], IMP[o + 1], E, IMP[o + 8]);
        U.uImpB.value[j].set(IMP[o + 4], ph, re, 0);
      } else {
        U.uImpA.value[j].set(0, 0, 0, 1);
        U.uImpB.value[j].set(0.1, 0, 0, 0);
      }
    }
    U.uImpCount.value = nImp;
    for (let i = 0; i < MAXII; i++) {
      if (i < nImpIsl) U.uImpIsl.value[i].set(IMP_ISL[i * 3], IMP_ISL[i * 3 + 1], IMP_ISL[i * 3 + 2]);
      else U.uImpIsl.value[i].set(0, 0, 0);
    }
    U.uImpIslCount.value = nImpIsl;
  }
  // retire les ondes éteintes (compactage, ordre conservé)
  function retireImpacts() {
    const t = Water.time;
    let w = 0;
    for (let j = 0; j < nImp; j++) {
      const o = j * IS;
      if (t - IMP[o + 2] >= IMP[o + 10]) continue;
      if (w !== j) for (let q = 0; q < IS; q++) IMP[w * IS + q] = IMP[o + q];
      w++;
    }
    nImp = w;
  }

  // ---------------------------------------------------------------------------
  // GLSL (WebGL1 / GLSL ES 1.0 compatible ; three convertit pour WebGL2)
  // ---------------------------------------------------------------------------
  const f = (v) => {
    const s = (+v).toFixed(6);
    return s.indexOf('.') < 0 ? s + '.0' : s;
  };
  const TURB_GLSL = TURB_DEFS.map((d, i) => `        {
          float ph = ${f(TKU[i])} * along + ${f(TKL[i])} * l - ${f(TOM[i])} * uFallT + ${f(TPH[i])};
          th += ${f(TW[i])} * sin(ph);
          float co = cos(ph) * ${f(TW[i])} * k;
          gg += co * (${f(TKU[i])} * dir + ${f(TKL[i])} * vec2(-dir.y, dir.x));
        }`).join('\n');
  const vec3hex = (hex) => 'vec3(' + f(((hex >> 16) & 255) / 255) + ', ' + f(((hex >> 8) & 255) / 255) + ', ' + f((hex & 255) / 255) + ')';

  const GLSL_COMMON = `
#define TT_NW ${NW}
#define TT_NC ${NC}
#define TT_MAXJ ${MAXJ}
#define TT_MAXW ${MAXW}
#define TT_MAXF ${MAXF}
#define TT_MAXFALL ${MAXFALL}
#define TT_PI 3.14159265
uniform vec4 uWave[TT_NW];   // Dx, Dz, k, A
uniform vec3 uWave2[TT_NW];  // H, phase (relative à uOrigin, modulo 2π), L
uniform vec4 uChop[TT_NC];   // kx, kz, A, phase (relative à uOrigin, modulo 2π) — hauteur pure
uniform vec3 uOrigin;        // centre (snappé) de la grille, monde
uniform vec4 uJumpA[TT_MAXJ]; // cx, cz, dirX, dirZ
uniform vec4 uJumpB[TT_MAXJ]; // amp courante (respiration), width, length, 0
uniform int uJumpCount;
uniform vec4 uWhirl[TT_MAXW]; // cx, cz, radius, depth
uniform int uWhirlCount;
uniform vec4 uFallA[TT_MAXFALL]; // x, z, dirX, dirZ
uniform vec4 uFallB[TT_MAXFALL]; // demi-corde, bow, drop, amplitude turbulences
uniform int uFallCount;
uniform float uFallT;            // temps modulo ${TURB_PERIOD} s (turbulences)
uniform float uTime;
#define TT_MAXI ${MAXI}
#define TT_MAXII ${MAXII}
uniform vec4 uImpA[TT_MAXI];     // cx, cz, E (amplitude courante, 0 = inactive), σ
uniform vec4 uImpB[TT_MAXI];     // k, ω·τ (mod 2π), r_e (centre du paquet), 0
uniform int uImpCount;
uniform vec3 uImpIsl[TT_MAXII];  // îles où l'onde s'éteint : x, z, rayon
uniform int uImpIslCount;

// Ondes d'impact : (h, ∂h/∂x, ∂h/∂z) monde ; env = Σ S·E·G (≈ amplitude locale).
// spacing > 0 : chaque onde s'atténue quand la maille devient trop grossière (< 5 sommets / longueur d'onde).
vec3 ttImpacts(vec2 p, float spacing, out float env) {
  vec3 acc = vec3(0.0);
  env = 0.0;
  for (int i = 0; i < TT_MAXI; i++) {
    if (i >= uImpCount) break;
    vec4 a = uImpA[i];
    vec4 b = uImpB[i];
    if (a.z <= 0.0) continue;
    vec2 d = p - a.xy;
    float r2 = dot(d, d);
    float rs = sqrt(r2 + ${f(IMP_EPS2)});
    float u = rs - b.z;
    if (abs(u) > ${f(IMP_CUT)} * a.w) continue;
    float is2 = 1.0 / (a.w * a.w);
    float G = exp(-0.5 * u * u * is2);
    float S = sqrt(sqrt(${f(IMP_R2)} / (r2 + ${f(IMP_R2)})));
    float ph = b.x * rs - b.y;
    float c = cos(ph);
    float s = sin(ph);
    float att = spacing > 0.0 ? smoothstep(2.5, 5.0, 6.2831853 / (b.x * spacing)) : 1.0;
    float SEG = S * a.z * G * att;
    acc.x -= SEG * c;
    float Q = SEG * (0.5 * c / (r2 + ${f(IMP_R2)}) + (u * c * is2 + b.x * s) / rs);
    acc.y += Q * d.x;
    acc.z += Q * d.y;
    env += SEG;
  }
  if (uImpIslCount > 0 && env > 0.0) {
    float M = 1.0;
    vec2 gM = vec2(0.0);
    for (int i = 0; i < TT_MAXII; i++) {
      if (i >= uImpIslCount) break;
      vec3 q = uImpIsl[i];
      vec2 d = p - q.xy;
      float d2 = dot(d, d);
      float bb = q.z + ${f(IMP_SHORE)};
      if (d2 >= bb * bb) continue;
      float dd = sqrt(d2);
      if (dd <= q.z) { M = 0.0; gM = vec2(0.0); break; }
      float t = (dd - q.z) / ${f(IMP_SHORE)};
      float m = t * t * (3.0 - 2.0 * t);
      gM = gM * m + M * (6.0 * t * (1.0 - t) / ${f(IMP_SHORE)} / dd) * d;
      M *= m;
    }
    acc.yz = M * acc.yz + acc.x * gM;
    acc.x *= M;
    env *= M;
  }
  return acc;
}

// Tremplin : retourne (h, dh/dx, dh/dz) monde ; info = (profil·latéral 0..1, u long, v latéral)
vec3 ttJump(vec4 ja, vec4 jb, vec2 p, out vec3 info) {
  vec2 rel = p - ja.xy;
  vec2 dir = ja.zw;
  float a = ${f(RISE)} * jb.z;
  float b = ${f(FALL)} * jb.z;
  float R = 2.0 * jb.y;
  float u = dot(rel, dir);
  float v = -rel.x * dir.y + rel.y * dir.x;
  info = vec3(0.0, u, v);
  if (u <= -a || u >= b || abs(v) >= R) return vec3(0.0);
  float fp;
  float df;
  if (u < 0.0) {
    float s = (u + a) / a;
    float rs = sqrt(s);
    float sg = s * rs;
    fp = 0.5 - 0.5 * cos(TT_PI * sg);
    df = 0.75 * TT_PI * sin(TT_PI * sg) * rs / a;
  } else {
    float s = u / b;
    fp = 0.5 + 0.5 * cos(TT_PI * s);
    df = -0.5 * TT_PI * sin(TT_PI * s) / b;
  }
  float q = v / R;
  float m = 1.0 - q * q;
  float lat = m * m * m;
  float du = jb.x * df * lat;
  float dv = jb.x * fp * (-6.0 * q * m * m) / R;
  info.x = fp * lat;
  return vec3(jb.x * fp * lat, du * dir.x - dv * dir.y, du * dir.y + dv * dir.x);
}

// Tourbillon : entonnoir F(s) = (1-s)^3 (1+3s) ; retourne (h, dh/dx, dh/dz)
vec3 ttWhirl(vec4 w, vec2 p) {
  vec2 rel = p - w.xy;
  float d2 = dot(rel, rel);
  if (d2 >= w.z * w.z) return vec3(0.0);
  float s = sqrt(d2) / w.z;
  float om = 1.0 - s;
  float g = 12.0 * w.w * om * om / (w.z * w.z);
  return vec3(-w.w * om * om * om * (1.0 + 3.0 * s), g * rel.x, g * rel.y);
}

// Chute : retourne (h, dh/dx, dh/dz) ; info = (u aval depuis la crête, l latéral, poids bassin 0..1)
vec3 ttFall(vec4 fa, vec4 fb, vec2 p, out vec3 info) {
  vec2 rel = p - fa.xy;
  vec2 dir = fa.zw;
  float along = dot(rel, dir);
  float l = -rel.x * dir.y + rel.y * dir.x;
  float q = l / fb.x;
  float u = along;
  float dul = 0.0;
  if (abs(q) < 1.0) {
    u += fb.y * (1.0 - q * q);
    dul = -2.0 * fb.y * q / fb.x;
  }
  info = vec3(u, l, 0.0);
  if (u <= -${f(FALL_PRE)}) return vec3(0.0);
  float fh;
  float df;
  vec2 g = vec2(0.0);
  if (u <= 0.0) {
    float s0 = (u + ${f(FALL_PRE)}) / ${f(FALL_PRE)};
    float s = s0 * s0 * (3.0 - 2.0 * s0);
    fh = -${f(FALL_DD)} * s * s;
    df = -${f(FALL_DD)} * 2.0 * s * 6.0 * s0 * (1.0 - s0) / ${f(FALL_PRE)};
  } else if (u < ${f(FALL_BRINK)}) {
    float r = u / ${f(FALL_BRINK)};
    fh = -${f(FALL_DD)} - (fb.z - ${f(FALL_DD)}) * r * r;
    df = -2.0 * (fb.z - ${f(FALL_DD)}) * r / ${f(FALL_BRINK)};
  } else {
    fh = -fb.z;
    df = 0.0;
    float ub = u - ${f(FALL_BRINK)};
    if (fb.w > 0.0 && ub < ${f(FALL_POOL)}) {
      float w0 = smoothstep(0.0, 4.0, ub);
      float w1 = 1.0 - smoothstep(${f(FALL_POOL * 0.45)}, ${f(FALL_POOL)}, ub);
      float w2 = 1.0 - smoothstep(fb.x - 8.0, fb.x, abs(l));
      float k = fb.w * w0 * w1 * w2;
      info.z = w0 * w1 * w2;
      if (k > 0.0) {
        float th = 0.0;
        vec2 gg = vec2(0.0);
${TURB_GLSL}
        fh += k * th;
        g += gg;
      }
    }
  }
  vec2 gradU = dir + dul * vec2(-dir.y, dir.x);
  g += df * gradU;
  return vec3(fh, g);
}

// Houle de tempête (niveau 9) : même formule que evalStorm (CPU)
#define TT_STW ${STORM_MAXW}
#define TT_NSC ${STORM_NC}
uniform vec4 uStormK[TT_STW]; // kx, kz, A, phase (relative à uOrigin, modulo 2π)
uniform vec4 uStormS;         // b (Stokes, composante 0), nombre de composantes, actif (0/1), 0
uniform vec4 uStormF;         // ox, oz, ax, az
uniform vec4 uStormN;         // nx, nz, u0, du
uniform vec4 uStormU;         // a0, a1, b0, b1 (montée / descente le long de u)
uniform vec4 uStormV;         // v0, v1 (au-dessus de la côte), f0, f1 (extinction au large)
uniform float uStormC[TT_NSC]; // côte vc(u)
uniform vec4 uStormD;         // x = assombrissement météo (rendu)
float ttSsK(float a, float b, float x) {
  float t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float ttSsD(float a, float b, float x) {
  if (x <= a || x >= b) return 0.0;
  float t = (x - a) / (b - a);
  return 6.0 * t * (1.0 - t) / (b - a);
}
// masque : (M, ∂M/∂x, ∂M/∂z)
vec3 ttStormMask(vec2 p) {
  vec2 r = p - uStormF.xy;
  float u = dot(r, uStormF.zw);
  float v = dot(r, uStormN.xy);
  float fi = (u - uStormN.z) / uStormN.w;
  float slope = 1.0;
  if (fi < 0.0) {
    fi = 0.0;
    slope = 0.0;
  } else if (fi > float(TT_NSC) - 1.001) {
    fi = float(TT_NSC) - 1.001;
    slope = 0.0;
  }
  float i0 = floor(fi);
  float fr = fi - i0;
  float c0 = 0.0;
  float c1 = 0.0;
  for (int i = 0; i < TT_NSC; i++) {
    float fk = float(i);
    if (fk == i0) c0 = uStormC[i];
    if (fk == i0 + 1.0) c1 = uStormC[i];
  }
  float vc = mix(c0, c1, fr);
  float dvc = slope * (c1 - c0) / uStormN.w;
  float sIn = ttSsK(uStormU.x, uStormU.y, u);
  float sOut = 1.0 - ttSsK(uStormU.z, uStormU.w, u);
  float A = sIn * sOut;
  float dA = ttSsD(uStormU.x, uStormU.y, u) * sOut - sIn * ttSsD(uStormU.z, uStormU.w, u);
  float w = v - vc;
  float S = ttSsK(uStormV.x, uStormV.y, w);
  float dS = ttSsD(uStormV.x, uStormV.y, w);
  float F = 1.0 - ttSsK(uStormV.z, uStormV.w, v);
  float dF = -ttSsD(uStormV.z, uStormV.w, v);
  float dMu = dA * S * F - A * dS * dvc * F;
  float dMv = A * (dS * F + S * dF);
  return vec3(A * S * F, dMu * uStormF.zw + dMv * uStormN.xy);
}
// houle : (h, ∂h/∂x, ∂h/∂z) au point monde p ; me = (masque, houle non masquée)
vec3 ttStormEval(vec2 p, out vec2 me) {
  me = vec2(0.0);
  if (uStormS.z < 0.5) return vec3(0.0);
  vec3 m = ttStormMask(p);
  if (m.x <= 0.0) return vec3(0.0);
  vec2 lp = p - uOrigin.xz;
  float eta = 0.0;
  vec2 ge = vec2(0.0);
  for (int i = 0; i < TT_STW; i++) {
    if (float(i) >= uStormS.y) break;
    vec4 w = uStormK[i];
    float th = dot(w.xy, lp) + w.w;
    eta += w.z * cos(th);
    ge -= w.z * w.xy * sin(th);
    if (i == 0) {
      eta += uStormS.x * cos(2.0 * th);
      ge -= 2.0 * uStormS.x * w.xy * sin(2.0 * th);
    }
  }
  me = vec2(m.x, eta);
  return vec3(m.x * eta, m.x * ge + eta * m.yz);
}
vec3 ttStorm(vec2 p) {
  vec2 me;
  return ttStormEval(p, me);
}

vec3 ttExtrasBase(vec2 p) {
  vec3 acc = vec3(0.0);
  vec3 info;
  for (int i = 0; i < TT_MAXFALL; i++) {
    if (i >= uFallCount) break;
    acc += ttFall(uFallA[i], uFallB[i], p, info);
  }
  for (int i = 0; i < TT_MAXJ; i++) {
    if (i >= uJumpCount) break;
    acc += ttJump(uJumpA[i], uJumpB[i], p, info);
  }
  for (int i = 0; i < TT_MAXW; i++) {
    if (i >= uWhirlCount) break;
    acc += ttWhirl(uWhirl[i], p);
  }
  acc += ttStorm(p);
  return acc;
}
vec3 ttExtras(vec2 p) {
  float envI;
  return ttExtrasBase(p) + ttImpacts(p, 0.0, envI);
}

// Clapot : localXZ = monde − uOrigin. Phase déjà ramenée à l'origine.
float ttChopH(vec2 localXZ) {
  float h = 0.0;
  for (int i = 0; i < TT_NC; i++) {
    vec4 c = uChop[i];
    h += c.z * sin(dot(c.xy, localXZ) + c.w);
  }
  return h;
}
float ttChopHAtt(vec2 localXZ, float spacing) {
  float h = 0.0;
  for (int i = 0; i < TT_NC; i++) {
    vec4 c = uChop[i];
    float L = 6.2831853 / max(length(c.xy), 1e-4);
    float att = smoothstep(2.5, 5.0, L / spacing);
    h += att * c.z * sin(dot(c.xy, localXZ) + c.w);
  }
  return h;
}
// (hauteur, ∂h/∂x, ∂h/∂z), atténué avec la distance caméra (normales lointaines)
vec3 ttChopGrad(vec2 localXZ, float dist) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < TT_NC; i++) {
    vec4 c = uChop[i];
    float L = 6.2831853 / max(length(c.xy), 1e-4);
    float att = 1.0 - smoothstep(L * 10.0, L * 25.0, dist);
    float th = dot(c.xy, localXZ) + c.w;
    float co = cos(th);
    acc.x += att * c.z * sin(th);
    acc.y += att * c.z * c.x * co;
    acc.z += att * c.z * c.y * co;
  }
  return acc;
}
`;

  const GLSL_DISPLACE = `
uniform float uGridH0;
uniform float uGridC;
// Position locale déplacée (relative à uOrigin) d'un sommet de grille g (local, non déplacé).
// Chaque composante s'atténue quand la maille devient trop grossière pour elle (< 5 → 2.5 sommets / longueur d'onde).
vec3 ttWaterDisplaced(vec2 g) {
  float spacing = max(uGridH0, uGridC * length(g));
  vec3 d = vec3(0.0);
  for (int i = 0; i < TT_NW; i++) {
    vec4 w = uWave[i];
    vec3 w2 = uWave2[i];
    float att = smoothstep(2.5, 5.0, w2.z / spacing);
    float th = w.z * dot(w.xy, g) + w2.y;
    float c = cos(th);
    d.x += att * w2.x * w.x * c;
    d.z += att * w2.x * w.y * c;
    d.y += att * w.w * sin(th);
  }
  vec3 local = vec3(g.x + d.x, d.y, g.y + d.z);
  local.y += ttChopHAtt(local.xz, spacing);
  vec2 wp = local.xz + uOrigin.xz;
  float envI;
  local.y += ttExtrasBase(wp).x + ttImpacts(wp, spacing, envI).x;
  return local;
}
`;

  const VERTEX = `
${GLSL_COMMON}
${GLSL_DISPLACE}
varying vec2 vGrid;
varying vec3 vWorld;
void main() {
  vec2 g = position.xz;
  vec3 local = ttWaterDisplaced(g);
  vGrid = g;
  vWorld = local + uOrigin;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.0);
}
`;

  function buildFragment() {
    const P = TT.PALETTE;
    const sun = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
    return `
${GLSL_COMMON}
uniform vec4 uFoam[TT_MAXF]; // cx, cz, radius, 0
uniform int uFoamCount;
uniform vec3 uFogColor;   // couleur d'horizon (suit scene.fog.color si présent)
uniform float uAlphaNear; // opacité de l'eau vue de haut, près de la caméra
uniform float uUnder;     // 0 au-dessus, 1 caméra pleinement sous la surface
uniform vec4 uMark[${MAXMK}];  // repères au sol : x, z, rayon, intensité (0 = éteint)
uniform vec4 uFlash;      // lueur d'un feu d'artifice : x, z, rayon, intensité
uniform vec3 uFlashCol;
uniform int uTubeOn;      // niveau 10 : 1 = découpe des tubes + abysse
uniform vec4 uTubeA[2];   // embouchure : x, z, direction vers l'intérieur du tube
uniform vec4 uTubeB[2];   // raccord de pente E, pente g, courbure, rayon
varying vec2 vGrid;
varying vec3 vWorld;
${ABYSS_GLSL}
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uShallow;
#define C_DEEP uDeep
#define C_MID uMid
#define C_SHALLOW uShallow
const vec3 C_FOAM = ${vec3hex(P.foam)};
const vec3 C_SKY = ${vec3hex(P.skyMid)};
const vec3 C_SUN = ${vec3hex(P.sunGlow)};
const vec3 C_INK = ${vec3hex(P.ink)};
const vec3 SUN_DIR = vec3(${f(sun.x)}, ${f(sun.y)}, ${f(sun.z)});
const vec2 SWELL = vec2(${f(Math.cos(SWELL_DIR))}, ${f(Math.sin(SWELL_DIR))});
const float SUM_A = ${f(BASE_SUM_A)};

float ttHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ttNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 fr = fract(p);
  vec2 u = fr * fr * (3.0 - 2.0 * fr);
  return mix(mix(ttHash(i), ttHash(i + vec2(1.0, 0.0)), u.x),
             mix(ttHash(i + vec2(0.0, 1.0)), ttHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Petites vaguelettes de BD : un trait arqué par cellule, qui naît, s'allonge et s'efface.
float ttRipple(vec2 p, float cell, float t, float seed, float px) {
  vec2 c = floor(p / cell);
  float h1 = ttHash(c + seed);
  if (h1 < 0.42) return 0.0;
  float h2 = ttHash(c + seed + 17.31);
  float h3 = ttHash(c + seed + 41.77);
  float ph = fract(t / (2.6 + 2.2 * h2) + h3);
  float life = sin(TT_PI * ph);
  float rot = (h1 - 0.71) * 1.2;
  float cr = cos(rot);
  float sr = sin(rot);
  vec2 nrm = vec2(SWELL.x * cr - SWELL.y * sr, SWELL.x * sr + SWELL.y * cr);
  vec2 tng = vec2(-nrm.y, nrm.x);
  vec2 d = p - (c + 0.5) * cell - (vec2(h2, h3) - 0.5) * 0.16 * cell - nrm * (ph - 0.5) * 0.1 * cell;
  float halfLen = cell * (0.16 + 0.12 * life);
  float x = dot(d, tng) / halfLen;
  if (abs(x) >= 1.0) return 0.0;
  float v = dot(d, nrm) + 0.1 * cell * x * x;
  float thick = cell * 0.03 * life * (1.0 - x * x);
  return (1.0 - smoothstep(thick - px, thick + px, abs(v))) * smoothstep(0.0, px * 1.5, thick);
}

// Houle de tempête (niveau 9) : mer assombrie par la météo, chapeaux d'écume sur les crêtes, traînées d'écume
// poussées par le vent sur le dos des vagues, creux plus sombres. me = (masque, houle non masquée).
vec3 ttStormColor(vec3 col, vec2 me, vec2 p, float t, float dist, inout float alpha) {
  float dark = uStormD.x;
  vec3 stormSea = col * vec3(0.46, 0.56, 0.62) + vec3(0.03, 0.07, 0.09);
  col = mix(col, stormSea, dark * 0.7);
  if (me.x > 0.001) {
    float amp = max(uStormK[0].z + uStormS.x, 1.0);
    float c = me.y / amp;
    vec2 d = normalize(uStormK[0].xy);
    vec2 q = vec2(dot(p, d), dot(p, vec2(-d.y, d.x)));
    float n1 = ttNoise(q * vec2(0.09, 0.05) + vec2(-t * 0.4, 0.0));
    float n2 = ttNoise(q * vec2(0.35, 0.12) + vec2(-t * 1.1, t * 0.2));
    float cap = (c - 0.8) * 6.0 + (n1 - 0.5) * 1.3 + (n2 - 0.5) * 0.6 - smoothstep(150.0, 600.0, dist) * 0.8;
    float aC = fwidth(cap) * 0.75 + 0.002;
    float capM = smoothstep(-aC, aC, cap) * smoothstep(0.05, 0.35, me.x);
    float streak = ttNoise(vec2(q.x * 0.04 - t * 0.25, q.y * 0.9)) * ttNoise(vec2(q.x * 0.11, q.y * 0.35 + 3.1));
    float aS = fwidth(streak) * 0.75 + 0.002;
    float stF = smoothstep(0.34 - aS, 0.34 + aS, streak) * smoothstep(-0.5, 0.3, c) * me.x * (1.0 - smoothstep(50.0, 180.0, dist));
    col *= 1.0 + 0.18 * c * me.x;
    col = mix(col, vec3(0.86, 0.93, 0.96), stF * 0.65);
    col = mix(col, C_FOAM, capM);
    alpha = max(alpha, max(capM, stF * 0.65));
  }
  alpha = mix(alpha, 1.0, dark * 0.6);
  return col;
}

void main() {
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec2 p = vWorld.xz;
  float t = uTime;
  float px = max(length(fwidth(p)), 0.002); // taille d'un pixel au sol (m)

  // --- tubes du niveau 10 : intérieur du verre découpé, collerette d'écume autour (même profil que tube.js) ---
  bool tubeCut = false;
  float tubeFoam = 0.0;
  if (uTubeOn > 0) {
    for (int i = 0; i < 2; i++) {
      vec4 A = uTubeA[i];
      vec4 B = uTubeB[i];
      vec2 q = p - A.xy;
      float u = dot(q, A.zw);
      if (B.w <= 0.0 || u < -3.0 || u > 105.0) continue;
      float lat = dot(q, vec2(-A.w, A.z)) - 0.5 * B.z * u * u;
      float us = max(u, 0.0);
      float W = us < B.x ? -B.y * us * us / (2.0 * B.x) : -B.y * (us - 0.5 * B.x);
      float r = length(vec2(lat, vWorld.y - W - 3.5));
      if (r < B.w - 0.04) { // dans le verre : découpé après un seuil d'écume qui cache le raccord avec l'eau du tube
        if (u > 0.35) { tubeCut = true; break; }
        float ns = ttNoise(p * 0.8 + vec2(t * 0.6, t * 0.4));
        tubeFoam = max(tubeFoam, smoothstep(-px, px, u + 0.6 + 1.6 * ns));
        continue;
      }
      float e = (r - B.w) / clamp(abs(lat) / max(r, 0.1), 0.35, 1.0);
      if (e < 7.0) {
        float nt = ttNoise(p * 0.55 + vec2(t * 0.5, -t * 0.35));
        float bw = 0.7 + 1.5 * nt + 0.35 * sin(u * 0.5 - t * 1.7);
        float bf = 1.0 - smoothstep(bw - px, bw + px, e);
        float rp = fract(t * 0.22);
        bf = max(bf, (1.0 - smoothstep(0.32 * (1.0 - rp) - px, 0.32 * (1.0 - rp) + px, abs(e - 1.5 - rp * 5.0 + (nt - 0.5) * 1.2))) * step(0.35, nt));
        tubeFoam = max(tubeFoam, bf * smoothstep(-3.0, -0.5, u));
      }
    }
  }

  // --- Gerstner analytique au point de grille (normale par pixel) ---
  float y = 0.0;
  float txx = 0.0;
  float txz = 0.0;
  float tzz = 0.0;
  float txy = 0.0;
  float tzy = 0.0;
  for (int i = 0; i < TT_NW; i++) {
    vec4 w = uWave[i];
    vec3 w2 = uWave2[i];
    float att = 1.0 - smoothstep(w2.z * 10.0, w2.z * 25.0, dist);
    float th = w.z * dot(w.xy, vGrid) + w2.y;
    float s = sin(th);
    float c = cos(th);
    float kA = w.z * w.w * att;
    float kH = w.z * w2.x * att;
    y += w.w * att * s;
    txx -= kH * w.x * w.x * s;
    txz -= kH * w.x * w.y * s;
    tzz -= kH * w.y * w.y * s;
    txy += kA * w.x * c;
    tzy += kA * w.y * c;
  }
  vec3 Ng = cross(vec3(txz, tzy, 1.0 + tzz), vec3(1.0 + txx, txy, txz));
  float J = Ng.y;
  vec2 grad = -Ng.xz / Ng.y;
  vec3 ch = ttChopGrad(p - uOrigin.xz, dist);
  grad += ch.yz;
  y += ch.x * 0.35;

  // --- tremplins ---
  float hJ = 0.0;
  float jumpF = -1.0;
  for (int i = 0; i < TT_MAXJ; i++) {
    if (i >= uJumpCount) break;
    vec3 info;
    vec3 r = ttJump(uJumpA[i], uJumpB[i], p, info);
    grad += r.yz;
    hJ += r.x;
    if (info.x > 0.02) {
      float bJ = ${f(FALL)} * uJumpB[i].z;
      float nj = ttNoise(vec2(info.z * 0.45, info.y * 0.3 - t * 1.4) + float(i) * 13.1);
      float lee = info.y > 0.0 ? 0.08 + 0.25 * smoothstep(0.0, bJ, info.y) : -0.12;
      jumpF = max(jumpF, info.x * 1.15 + (nj - 0.5) * 0.55 + lee - 0.86);
    }
  }

  // --- ondes d'impact (baleines, obus) : normale, écume de crête, tapis d'écume au point d'impact ---
  float envI = 0.0;
  float impFoam = -1.0;
  float hI = 0.0;
  if (uImpCount > 0) {
    vec3 ri = ttImpacts(p, 0.0, envI);
    grad += ri.yz;
    hI = ri.x;
    if (envI > 0.05) {
      // crête : écume quand la surface est près du sommet local et que l'onde est grande
      float nI = ttNoise(p * 0.18 + vec2(t * 0.35, -t * 0.25));
      float nI2 = ttNoise(p * 0.55 - vec2(t * 0.6, t * 0.4));
      float cr = hI / max(envI, 0.05);
      // embruns de crête : bande étroite au sommet (cos φ > ~0,93), en taches
      impFoam = smoothstep(0.9, 0.99, cr + (nI - 0.5) * 0.12) * step(0.42, nI2) * smoothstep(1.2, 2.4, envI) * 1.5 - 0.75;
    }
    for (int i = 0; i < TT_MAXI; i++) {
      if (i >= uImpCount) break;
      vec4 a = uImpA[i];
      if (a.z <= 0.0) continue;
      float re = uImpB[i].z;
      float rr = length(p - a.xy);
      float nd = ttNoise(p * 0.32 + float(i) * 5.7);
      float disc = (1.0 - smoothstep(0.5, 0.8, rr / max(re, 1.0) + (nd - 0.5) * 0.5)) * (1.0 - smoothstep(14.0, 45.0, re));
      impFoam = max(impFoam, disc * 1.4 - 0.4 - 0.6 * step(0.6, ttNoise(p * 0.7 - t * 0.3)) * smoothstep(8.0, 30.0, re));
    }
  }

  // --- tourbillons ---
  float whirlDark = 0.0;
  float whirlFoam = 0.0;
  float whirlCore = 0.0;
  for (int i = 0; i < TT_MAXW; i++) {
    if (i >= uWhirlCount) break;
    vec4 w = uWhirl[i];
    vec3 r = ttWhirl(w, p);
    grad += r.yz;
    vec2 rel = p - w.xy;
    float d = length(rel);
    float s = d / w.z;
    if (s < 1.12) {
      float ang = atan(rel.y, rel.x);
      float ls = log(max(s, 0.03));
      float aaA = px / max(d, 0.3) * 0.5;
      // bras principaux (3) le long des lignes de courant, rotation rigide sens trigo vu de dessus
      float sp1 = fract((3.0 * (ang + ${f(WHIRL_SPIN)} * t) - 6.0 * ls) / 6.2831853);
      float hw1 = 0.07 + 0.16 * (1.0 - s);
      float arm1 = 1.0 - smoothstep(hw1 - aaA * 1.5, hw1 + aaA * 1.5, abs(sp1 - 0.5));
      // bras secondaires plus fins, plus rapides, au centre
      float sp2 = fract((5.0 * (ang + ${f(WHIRL_SPIN * 1.6)} * t) - 3.0 * ls) / 6.2831853);
      float hw2 = 0.05 * (1.0 - s);
      float arm2 = (1.0 - smoothstep(hw2 - aaA * 2.0, hw2 + aaA * 2.0, abs(sp2 - 0.5))) * (1.0 - smoothstep(0.35, 0.65, s));
      float nw = ttNoise(p * 0.6 + vec2(t * 0.3, -t * 0.2));
      float armMask = smoothstep(0.08, 0.16, s) * (1.0 - smoothstep(0.82, 0.97, s));
      float arms = max(arm1, arm2 * 0.9) * armMask * step(0.28, nw + 0.25 * (1.0 - s));
      float aaS = px / w.z;
      float rimW = 0.035 + 0.03 * nw;
      float rim = (1.0 - smoothstep(rimW - aaS, rimW + aaS, abs(s - 0.97))) * step(0.36, nw);
      whirlFoam = max(whirlFoam, max(arms, rim));
      float om = max(1.0 - s, 0.0);
      whirlDark = max(whirlDark, 0.62 * om * om);
      whirlCore = max(whirlCore, 1.0 - smoothstep(0.1 - aaS, 0.13 + aaS, s));
    }
  }

  // --- chutes (rivière) : courant qui accélère, rebord vitreux, bassin bouillonnant ---
  float fallFoam = 0.0;
  float fallGlass = 0.0;
  for (int i = 0; i < TT_MAXFALL; i++) {
    if (i >= uFallCount) break;
    vec3 info;
    vec3 r = ttFall(uFallA[i], uFallB[i], p, info);
    grad += r.yz;
    float u = info.x;
    float l = info.y;
    float hwF = uFallB[i].x;
    float side = 1.0 - smoothstep(hwF - 3.0, hwF + 3.0, abs(l));
    if (u > -60.0 && u < 52.0 && side > 0.0) {
      if (u < 0.0) {
        float acc = 1.0 + 2.5 * smoothstep(-40.0, 0.0, u);
        float ns = ttNoise(vec2(l * 0.42, u * 0.05 + t * 1.3 * acc) + float(i) * 7.3);
        float streak = smoothstep(0.74, 0.8, ns) * smoothstep(-58.0, -12.0, u);
        fallFoam = max(fallFoam, streak * side * 0.9);
        fallGlass = max(fallGlass, smoothstep(-7.0, -0.5, u) * side);
        float lip = smoothstep(-2.8, -0.4, u) * step(0.22, ttNoise(vec2(l * 0.9, u * 0.6 - t * 3.0) + float(i) * 5.1));
        fallFoam = max(fallFoam, lip * side);
      } else {
        float ub = u - ${f(FALL_BRINK)};
        float dens = 1.0 - smoothstep(2.0, 44.0, ub);
        float nf = ttNoise(vec2(l * 0.3 + sin(ub * 0.13 + t * 0.9) * 0.9, ub * 0.2 - t * 1.6) + float(i) * 3.1);
        float nf2 = ttNoise(vec2(l * 0.85, ub * 0.6 - t * 2.9) + float(i) * 11.7) * (1.0 - smoothstep(60.0, 170.0, dist));
        float v = nf * 0.72 + nf2 * 0.38;
        float th0 = 0.72 - 0.47 * dens;
        float f0 = smoothstep(th0 - 0.03, th0 + 0.03, v) * step(-2.0, ub);
        fallFoam = max(fallFoam, f0 * side);
      }
    }
  }

  // --- écume des îles + lagon clair ---
  float spotFoam = 0.0;
  float lagoon = 0.0;
  for (int i = 0; i < TT_MAXF; i++) {
    if (i >= uFoamCount) break;
    vec4 fs = uFoam[i];
    vec2 rel = p - fs.xy;
    float d = length(rel);
    float e = d - fs.z;
    if (e > -4.0 && e < 14.0) {
      float ang = atan(rel.y, rel.x);
      float nf = ttNoise(p * 0.45 + vec2(t * 0.15, t * 0.1));
      float shore = 0.9 + 0.35 * (sin(ang * 9.0 + t * 1.1) * 0.5 + 0.5) + 0.7 * nf;
      float band = 1.0 - smoothstep(shore - px, shore + px, e);
      for (int k = 0; k < 2; k++) {
        float rp = fract(t * 0.11 + float(k) * 0.5);
        float rr = 1.4 + rp * 9.0;
        float rw = 0.38 * (1.0 - rp);
        float ring = 1.0 - smoothstep(rw - px, rw + px, abs(e - rr + (nf - 0.5) * 0.8));
        band = max(band, ring * step(0.3, nf + 0.25 * (1.0 - rp)));
      }
      spotFoam = max(spotFoam, band);
      lagoon = max(lagoon, 1.0 - smoothstep(0.0, 10.0, e));
    }
  }

  // --- houle de tempête (niveau 9) ---
  vec2 stMe;
  grad += ttStormEval(p, stMe).yz;

  // --- normale finale ---
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  float ndl = dot(N, SUN_DIR);

  // --- couleur en bandes (cel shading 3 tons) ---
  float hN = (y + 0.35 * hJ + 0.25 * hI) / SUM_A;
  float tone = 0.5 + (ndl - SUN_DIR.y) * 3.0 + 0.32 * hN + 0.38 * lagoon - whirlDark + 0.3 * fallGlass;
  float aT = fwidth(tone) * 0.75 + 0.0005;
  vec3 col = mix(C_DEEP, C_MID, smoothstep(0.36 - aT, 0.36 + aT, tone));
  col = mix(col, C_SHALLOW, smoothstep(0.72 - aT, 0.72 + aT, tone));
  col = mix(col, C_DEEP * 0.55 + C_INK * 0.2, whirlCore);

  // --- fresnel quantifié vers le ciel ---
  float cv = clamp(dot(N, V), 0.0, 1.0);
  float fr = 0.02 + 0.98 * pow(1.0 - cv, 5.0);
  float aF = fwidth(fr) * 0.75 + 0.0005;
  float frq = 0.18 * smoothstep(0.3 - aF, 0.3 + aF, fr) + 0.2 * smoothstep(0.6 - aF, 0.6 + aF, fr);
  col = mix(col, C_SKY, frq);

  // --- écume : crêtes de houle (jacobien + hauteur) et tremplins ---
  float nC = ttNoise(p * 0.5 + SWELL * t * 0.6);
  float crestF = (0.95 - J) * 5.0 + (y / SUM_A - 0.4) * 1.4 + (nC - 0.5) * 0.6 - 0.5;
  crestF -= smoothstep(120.0, 380.0, dist) * 2.0;
  float foamF = max(max(crestF, jumpF), impFoam);
  float aFo = fwidth(foamF) * 0.75 + 0.002;
  float foam = smoothstep(-aFo, aFo, foamF);
  float fringe = smoothstep(-0.14 - aFo, -0.14 + aFo, foamF) * (1.0 - foam);
  col = mix(col, mix(C_SHALLOW, C_FOAM, 0.45), fringe * 0.85);
  float chopFoam = smoothstep(0.16, 0.40, ch.x) * (1.0 - smoothstep(45.0, 130.0, dist));
  foam = max(foam, max(max(chopFoam, fallFoam), max(whirlFoam, max(spotFoam, tubeFoam))));
  col = mix(col, C_FOAM, foam);

  // --- vaguelettes stylisées (sensation de vitesse) ---
  float rip = ttRipple(p, 6.5, t, 0.0, px) * (1.0 - smoothstep(70.0, 170.0, dist));
  rip = max(rip, ttRipple(p + vec2(1.7, 3.1), 3.1, t * 1.3, 7.7, px) * (1.0 - smoothstep(25.0, 70.0, dist)));
  col = mix(col, C_FOAM, rip * 0.72 * (1.0 - foam));

  // --- soleil : taches spéculaires nettes + paillettes ---
  vec3 Hh = normalize(SUN_DIR + V);
  float nh = max(dot(N, Hh), 0.0);
  float sp = pow(nh, 110.0) + (ttNoise(p * 1.3 - t * 0.35) - 0.5) * 0.45;
  float aS = fwidth(sp) * 0.75 + 0.002;
  float specM = smoothstep(0.42 - aS, 0.42 + aS, sp);
  // haute mer (niveau 10) : reflet bleu glacé, un reflet crème passerait pour un banc de sable
  vec3 sunCol = uTubeOn > 0 ? vec3(0.62, 0.89, 1.0) : C_SUN;
  col = mix(col, sunCol, specM * 0.95);
  vec2 sc = floor(p / 0.9);
  float sh = ttHash(sc + 3.7);
  float tw = fract(t * 0.7 + sh * 7.0);
  vec2 so = (vec2(ttHash(sc + 9.1), ttHash(sc + 5.3)) - 0.5) * 0.5;
  float sd = length(p / 0.9 - sc - 0.5 - so) * 0.9;
  float sr = 0.12 * sin(TT_PI * tw) * step(0.86, sh) * smoothstep(0.88, 0.95, pow(nh, 14.0) + 0.6) * (1.0 - smoothstep(20.0, 90.0, dist));
  float sparkM = (1.0 - smoothstep(sr - px, sr + px, sd)) * step(0.001, sr);
  col = mix(col, sunCol, sparkM);

  // --- translucidité : on voit sous l'eau de haut et de près ; opaque aux angles rasants, au loin,
  //     et partout où il y a écume, vaguelettes, reflets ---
  float alpha = mix(uAlphaNear, 1.0, max(smoothstep(0.28, 0.7, fr), smoothstep(30.0, 65.0, dist)));
  alpha = max(alpha, max(max(foam, fringe * 0.9), max(rip * 0.85, whirlCore)));
  alpha = max(alpha, max(specM, sparkM));

  // --- repères au sol (baleine qui arrive) : ombre + cible jaune cerclée d'encre qui pulse ---
  for (int i = 0; i < ${MAXMK}; i++) {
    vec4 mk = uMark[i];
    if (mk.w <= 0.0) continue;
    float dm = length(p - mk.xy) / mk.z;
    float aM = px / mk.z * 1.5 + 0.004;
    float sh = (1.0 - smoothstep(0.62 - aM, 0.62 + aM, dm)) * min(mk.w, 1.0);
    col = mix(col, C_DEEP * 0.45 + C_INK * 0.25, sh * 0.6);
    float rR = 1.0 + 0.08 * sin(t * 11.0);
    float ring = abs(dm - rR);
    float rk = clamp(mk.w, 0.0, 1.0);
    col = mix(col, C_INK, (1.0 - smoothstep(0.07 - aM, 0.07 + aM, ring)) * rk);
    col = mix(col, vec3(1.0, 0.86, 0.2), (1.0 - smoothstep(0.04 - aM, 0.04 + aM, ring)) * rk);
    float r2m = abs(dm - 0.36 * rR);
    col = mix(col, vec3(0.94, 0.26, 0.23), (1.0 - smoothstep(0.035 - aM, 0.035 + aM, r2m)) * rk);
    alpha = max(alpha, max(sh * 0.8, (1.0 - smoothstep(0.0, 0.1, ring)) * rk));
  }

  // --- lueur des feux d'artifice ---
  if (uFlash.w > 0.0) {
    float dF = length(p - uFlash.xy) / uFlash.z;
    col += uFlashCol * (uFlash.w / (1.0 + dF * dF)) * (0.35 + 0.65 * max(N.y, 0.0)) * (1.0 - foam * 0.5);
  }


  // --- dessous de la surface (caméra sous l'eau) : miroir argenté / bleu ---
  // uUnder est un uniform : le branchement reste uniforme, fwidth est valide.
  // Lumière rasante : une lumière zénithale laisse toutes les normales d'eau
  // dans la même bande cel (plafond plat). La fenêtre de Snell est peinte
  // en argent, pas un trou vers le ciel (le couchant y ferait une tache sombre).
  if (uUnder > 0.001) {
    float facing = dot(N, V);
    vec3 L = normalize(vec3(0.90, 0.32, 0.28));
    float lit = dot(N, L);
    float aL = fwidth(lit) * 1.4 + 0.003;
    float crest = y * 0.85 + ch.x * 1.35;
    float aC = fwidth(crest) * 1.1 + 0.008;
    vec3 underCol = vec3(0.04, 0.18, 0.36);
    underCol = mix(underCol, vec3(0.16, 0.42, 0.62), smoothstep(-0.45 - aC, -0.45 + aC, crest));
    underCol = mix(underCol, vec3(0.48, 0.74, 0.84), smoothstep(-0.05 - aC, -0.05 + aC, crest));
    underCol = mix(underCol, vec3(0.88, 0.95, 0.98), smoothstep(0.42 - aC, 0.42 + aC, crest));
    underCol = mix(vec3(0.02, 0.10, 0.24), underCol, smoothstep(0.08 - aL, 0.20 + aL, lit));
    underCol = mix(underCol, vec3(0.96, 0.99, 1.0), smoothstep(0.42 - aL, 0.52 + aL, lit) * 0.85);
    float inkH = 1.0 - smoothstep(0.015, 0.07, abs(crest - 0.42));
    underCol = mix(underCol, C_INK, inkH * 0.8);
    underCol = mix(underCol, vec3(0.80, 0.90, 0.94), rip * 0.45);
    float sky = clamp(-V.y, 0.0, 1.0);
    float wob = (ttNoise(p * 0.28 + vec2(t * 0.22, -t * 0.1)) - 0.5) * 0.045;
    float sK = sky + wob + dot(N.xz, vec2(0.85, 0.4)) * 0.22;
    float aK = fwidth(sK) * 0.75 + 0.002;
    float window = smoothstep(0.70 - aK, 0.88 + aK, sK);
    float rim = 1.0 - smoothstep(0.01, 0.035, abs(sK - 0.74));
    underCol = mix(underCol, vec3(0.94, 0.98, 1.0), window);
    underCol = mix(underCol, C_INK, rim * 0.9);
    float bk = (1.0 - smoothstep(-0.10, 0.05, facing)) * uUnder;
    col = mix(col, underCol, bk);
    alpha = mix(alpha, 0.97, bk);
  }

  col = ttStormColor(col, stMe, p, t, dist, alpha);

  if (uTubeOn > 0) {
    // derrière la découpe ; fin de fonction : les dérivées restent valides partout
    if (tubeCut) discard;
    if (uUnder > 0.001) { // plafond vu des profondeurs : lumineux au-dessus de nous, fondu dans le bleu au loin
      vec3 far = ttAbyss(-V);
      float k = ttSeaFogK(vWorld) * uUnder;
      col = mix(col, uAbyTop * (0.72 + 0.5 * dot(col, vec3(0.333))), 0.55 * uUnder);
      col = mix(col, far, k);
      alpha = mix(alpha, 1.0 - uAbyP.z, k); // au fond : fondu sur le décor de l'abysse, sans ligne d'horizon
      if (cameraPosition.y < 0.0) { gl_FragColor = vec4(col, alpha); return; }
    }
  }

  // --- brouillard vers l'horizon ---
  float fogF = 1.0 - exp(-pow(dist / 950.0, 2.0));
  col = mix(col, uFogColor, fogF);
  gl_FragColor = vec4(col, mix(alpha, 1.0, fogF));
}
`;
  }

  // ---------------------------------------------------------------------------
  // Uniforms / mesh
  // ---------------------------------------------------------------------------
  function makeUniforms() {
    const wave = [];
    const wave2 = [];
    for (let i = 0; i < NW; i++) {
      const w = WAVES[i];
      wave.push(new THREE.Vector4(w.dirX, w.dirZ, w.k, w.amplitude));
      wave2.push(new THREE.Vector3(w.steepness * w.amplitude, w.phase, w.length));
    }
    const arr4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
    const chop = [];
    for (let i = 0; i < NC; i++) chop.push(new THREE.Vector4(CKX[i], CKZ[i], CAMP[i], CPHI[i]));
    return {
      uWave: { value: wave },
      uWave2: { value: wave2 },
      uChop: { value: chop },
      uOrigin: { value: new THREE.Vector3() },
      uJumpA: { value: arr4(MAXJ) },
      uJumpB: { value: arr4(MAXJ) },
      uJumpCount: { value: 0 },
      uWhirl: { value: arr4(MAXW) },
      uWhirlCount: { value: 0 },
      uFoam: { value: arr4(MAXF) },
      uFoamCount: { value: 0 },
      uFallA: { value: arr4(MAXFALL) },
      uFallB: { value: arr4(MAXFALL) },
      uFallCount: { value: 0 },
      uFallT: { value: 0 },
      uImpA: { value: arr4(MAXI) },
      uImpB: { value: arr4(MAXI) },
      uImpCount: { value: 0 },
      uImpIsl: { value: Array.from({ length: MAXII }, () => new THREE.Vector3()) },
      uImpIslCount: { value: 0 },
      uMark: { value: arr4(MAXMK) },
      uFlash: { value: new THREE.Vector4() },
      uFlashCol: { value: new THREE.Color(1, 1, 1) },
      uDeep: { value: colorFromHex(TT.PALETTE.seaDeep) },
      uMid: { value: colorFromHex(TT.PALETTE.seaMid) },
      uShallow: { value: colorFromHex(TT.PALETTE.seaShallow) },
      uTime: { value: 0 },
      uGridH0: { value: GRID_H0 },
      uGridC: { value: GRID_C },
      uFogColor: { value: colorFromHex(TT.PALETTE.horizon) },
      uAlphaNear: { value: 0.5 },
      uUnder: { value: 0 },
      uTubeOn: { value: 0 },
      uTubeA: { value: arr4(2) },
      uTubeB: { value: arr4(2) },
      uAbyTop: ABU.uAbyTop,
      uAbyMid: ABU.uAbyMid,
      uAbyLow: ABU.uAbyLow,
      uAbyP: ABU.uAbyP,
    };
  }

  function pushChopUniforms() {
    const U = Water.uniforms;
    if (!U || !U.uChop) return;
    const ox = Water.mesh ? Water.mesh.position.x : 0;
    const oz = Water.mesh ? Water.mesh.position.z : 0;
    const t = Water.time;
    const arr = U.uChop.value;
    for (let i = 0; i < NC; i++) {
      let ph = CKX[i] * ox + CKZ[i] * oz + CPHI[i] - COM[i] * t;
      ph -= TWO_PI * Math.floor(ph / TWO_PI);
      arr[i].set(CKX[i], CKZ[i], CAMP[i], ph);
    }
  }

  function colorFromHex(hex) {
    // setRGB brut : pas de conversion d'espace colorimétrique (palette affichée telle quelle)
    return new THREE.Color().setRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
  }

  function ensureUniforms() {
    if (!Water.uniforms) {
      Water.uniforms = makeUniforms();
      Object.assign(Water.uniforms, makeStormUniforms());
      pushJumpUniforms();
      pushStaticUniforms();
      pushFallUniforms();
      pushImpactUniforms();
      pushStormUniforms();
    }
    return Water.uniforms;
  }

  // Houle de tempête : uniforms (objets partagés avec la teinte sous-marine) et phases relatives à l'origine de la grille
  function makeStormUniforms() {
    const k = [];
    for (let i = 0; i < STORM_MAXW; i++) k.push(new THREE.Vector4());
    return {
      uStormK: { value: k },
      uStormS: { value: new THREE.Vector4() },
      uStormF: { value: new THREE.Vector4(0, 0, 1, 0) },
      uStormN: { value: new THREE.Vector4(0, 1, 0, 50) },
      uStormU: { value: new THREE.Vector4(0, 1, 2, 3) },
      uStormV: { value: new THREE.Vector4(0, 1, 2, 3) },
      uStormC: { value: new Array(STORM_NC).fill(0) },
      uStormD: { value: new THREE.Vector4(stormLook, 0, 0, 0) },
    };
  }
  function pushStormUniforms() {
    const U = Water.uniforms;
    if (!U || !U.uStormK) return;
    U.uStormS.value.set(stormB, nStorm, nStorm > 0 ? 1 : 0, 0);
    U.uStormD.value.x = stormLook;
    if (nStorm === 0) return;
    const ox = Water.mesh ? Water.mesh.position.x : 0;
    const oz = Water.mesh ? Water.mesh.position.z : 0;
    const t = Water.time;
    for (let i = 0; i < STORM_MAXW; i++) {
      const o = i * 8;
      let ph = STK[o] * ox + STK[o + 1] * oz + STK[o + 4] - STK[o + 3] * t;
      ph -= TWO_PI * Math.floor(ph / TWO_PI);
      U.uStormK.value[i].set(STK[o], STK[o + 1], i < nStorm ? STK[o + 2] : 0, ph);
    }
    U.uStormF.value.set(STF[0], STF[1], STF[2], STF[3]);
    U.uStormN.value.set(STF[4], STF[5], STF[6], STF[7]);
    U.uStormU.value.set(STF[8], STF[9], STF[10], STF[11]);
    U.uStormV.value.set(STF[12], STF[13], STF[14], STF[15]);
    const C = U.uStormC.value;
    for (let i = 0; i < STORM_NC; i++) C[i] = STC[i];
  }

  function pushWaveUniforms() {
    const U = Water.uniforms;
    if (!U) return;
    for (let i = 0; i < NW; i++) {
      U.uWave.value[i].w = WAVES[i].amplitude;
      U.uWave2.value[i].x = WAVES[i].steepness * WAVES[i].amplitude;
    }
  }

  function pushJumpUniforms() {
    const U = Water.uniforms;
    if (!U) return;
    const t = Water.time;
    for (let j = 0; j < MAXJ; j++) {
      const o = j * JS;
      if (j < nJump) {
        U.uJumpA.value[j].set(JUMP[o], JUMP[o + 1], JUMP[o + 2], JUMP[o + 3]);
        U.uJumpB.value[j].set(JUMP[o + 4] * (1 + BREATH_A * Math.sin(BREATH_W * t + JUMP[o + 7])), JUMP[o + 5], JUMP[o + 6], 0);
      } else {
        U.uJumpA.value[j].set(0, 0, 0, -1);
        U.uJumpB.value[j].set(0, 1, 2, 0);
      }
    }
    U.uJumpCount.value = nJump;
  }

  function pushFallUniforms() {
    const U = Water.uniforms;
    if (!U) return;
    for (let j = 0; j < MAXFALL; j++) {
      const o = j * FS;
      if (j < nFall) {
        U.uFallA.value[j].set(FD[o], FD[o + 1], FD[o + 2], FD[o + 3]);
        U.uFallB.value[j].set(FD[o + 4], FD[o + 5], FD[o + 6], FD[o + 7]);
      } else {
        U.uFallA.value[j].set(0, 0, 0, -1);
        U.uFallB.value[j].set(1, 0, 1, 0);
      }
    }
    U.uFallCount.value = nFall;
  }

  function pushStaticUniforms() {
    const U = Water.uniforms;
    if (!U) return;
    for (let j = 0; j < MAXW; j++) {
      if (j < nWhirl) U.uWhirl.value[j].set(WHIRL[j * 4], WHIRL[j * 4 + 1], WHIRL[j * 4 + 2], WHIRL[j * 4 + 3]);
      else U.uWhirl.value[j].set(0, 0, 1, 0);
    }
    U.uWhirlCount.value = nWhirl;
    for (let j = 0; j < MAXF; j++) {
      if (j < nFoam) U.uFoam.value[j].set(FOAM[j * 3], FOAM[j * 3 + 1], FOAM[j * 3 + 2], 0);
      else U.uFoam.value[j].set(0, 0, 1, 0);
    }
    U.uFoamCount.value = nFoam;
  }

  function buildGeometry() {
    const radii = [0];
    let r = 0;
    while (r < GRID_RADIUS) {
      r += Math.max(GRID_H0, GRID_C * r);
      radii.push(r);
    }
    const nr = radii.length;
    const M = GRID_SEG;
    const pos = new Float32Array(nr * M * 3);
    for (let j = 0; j < nr; j++) {
      // décalage d'une demi-maille un anneau sur deux : triangles plus réguliers
      const off = (j & 1) * 0.5;
      for (let m = 0; m < M; m++) {
        const a = ((m + off) / M) * TWO_PI;
        const k = (j * M + m) * 3;
        pos[k] = radii[j] * Math.cos(a);
        pos[k + 1] = 0;
        pos[k + 2] = radii[j] * Math.sin(a);
      }
    }
    const idx = [];
    for (let j = 0; j < nr - 1; j++) {
      for (let m = 0; m < M; m++) {
        const m1 = (m + 1) % M;
        const a = j * M + m;
        const b = (j + 1) * M + m;
        const c = j * M + m1;
        const d = (j + 1) * M + m1;
        if (j > 0) idx.push(a, c, b); // anneau 0 = centre dégénéré : seul l'éventail (c, d, b) existe
        idx.push(c, d, b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), GRID_RADIUS + 50);
    return geo;
  }

  // ---------------------------------------------------------------------------
  // Vue caméra sous la surface. Le mélange suit la profondeur (pas de cran) ;
  // scene.fog et le fond sont restaurés à l'identique en sortant.
  // Water.update tourne AVANT le placement de caméra du frame : onBeforeRender
  // resynchronise avec la caméra réellement rendue.
  // ---------------------------------------------------------------------------
  const UW_NEAR = 3.5;
  const UW_FAR = 46;
  const UW_FOG_HEX = 0x178eaa;
  const UW_BG_HEX = 0x0c6e96;
  const uwFogCol = colorFromHex(UW_FOG_HEX);
  const uwBgCol = colorFromHex(UW_BG_HEX);
  const uwFogBase = uwFogCol.clone(); // couleurs du niveau (setColors), rétablies par setTube(null)
  const uwBgBase = uwBgCol.clone();
  const TUBE_NEAR = 14; // brume dans l'abysse (niveau 10) : on voit loin
  const TUBE_FAR = 240;
  let overlay = null;
  let camRef = null;
  let fogOwned = false;
  let savedFogOK = false;
  let savedFR = 0, savedFG = 0, savedFB = 0, savedNear = 300, savedFar = 2600;
  let savedBR = 0, savedBG = 0, savedBB = 0;
  let hookPrev = null;

  function snapshotFog() {
    const scene = sceneRef;
    if (!scene || !scene.fog || !scene.fog.color) return;
    const col = scene.fog.color;
    savedFR = col.r;
    savedFG = col.g;
    savedFB = col.b;
    if (typeof scene.fog.near === 'number') savedNear = scene.fog.near;
    if (typeof scene.fog.far === 'number') savedFar = scene.fog.far;
    const b = scene.background;
    if (b && b.isColor) {
      savedBR = b.r;
      savedBG = b.g;
      savedBB = b.b;
    }
    savedFogOK = true;
  }

  function restoreFog() {
    const scene = sceneRef;
    if (!savedFogOK || !scene || !scene.fog || !scene.fog.color) return;
    scene.fog.color.setRGB(savedFR, savedFG, savedFB);
    if (typeof scene.fog.near === 'number') scene.fog.near = savedNear;
    if (typeof scene.fog.far === 'number') scene.fog.far = savedFar;
    const b = scene.background;
    if (b && b.isColor) b.setRGB(savedBR, savedBG, savedBB);
  }

  function applyUnderFog(blend) {
    const scene = sceneRef;
    if (!scene || !scene.fog || !scene.fog.color) return;
    if (!(blend > 0.0008)) {
      if (fogOwned) {
        restoreFog();
        fogOwned = false;
      }
      snapshotFog();
      return;
    }
    if (!fogOwned) {
      snapshotFog();
      fogOwned = true;
    }
    const t = blend > 1 ? 1 : blend;
    scene.fog.color.setRGB(
      savedFR + (uwFogCol.r - savedFR) * t,
      savedFG + (uwFogCol.g - savedFG) * t,
      savedFB + (uwFogCol.b - savedFB) * t
    );
    const un = TUBE ? TUBE_NEAR : UW_NEAR, uf = TUBE ? TUBE_FAR : UW_FAR;
    if (typeof scene.fog.near === 'number') scene.fog.near = savedNear + (un - savedNear) * t;
    if (typeof scene.fog.far === 'number') scene.fog.far = savedFar + (uf - savedFar) * t;
    const b = scene.background;
    if (b && b.isColor) {
      b.setRGB(
        savedBR + (uwBgCol.r - savedBR) * t,
        savedBG + (uwBgCol.g - savedBG) * t,
        savedBB + (uwBgCol.b - savedBB) * t
      );
    }
  }

  function syncUnderwater(camera) {
    if (camera && camera.position) camRef = camera;
    let depth = 0;
    const c = camRef;
    if (c && c.position) {
      const h = Water.heightAt(c.position.x, c.position.z);
      depth = h - c.position.y;
      if (!(depth > -1e6 && depth < 1e6)) depth = 0;
    }
    // Début juste au-dessus de la surface, plein à 0,5 m sous l'eau.
    let blend = depth > -0.05 ? TT.smoothstep(-0.05, 0.5, depth) : 0;
    const U = Water.uniforms;
    let veil = blend;
    if (TUBE && U && c && c.position) {
      syncTube(c, depth);
      // dans un tube, pas de surface à franchir : le bleu monte doucement sur les premiers mètres de descente
      if (blend > 0) {
        if (U.uUnder) U.uUnder.value = blend + (TT.smoothstep(0, 2.5, depth) - blend) * tubeIn;
        blend += (TT.smoothstep(0, 9, depth) - blend) * tubeIn;
        veil = blend * (1 - 0.7 * tubeIn);
      } else if (U.uUnder) U.uUnder.value = 0;
    } else if (U && U.uUnder) U.uUnder.value = blend;
    if (overlay) {
      overlay.material.uniforms.uAmt.value = veil;
      overlay.visible = veil > 0.004;
    }
    applyUnderFog(blend);
    if (U && sceneRef && sceneRef.fog && sceneRef.fog.color) U.uFogColor.value.copy(sceneRef.fog.color);
  }

  function onSceneBeforeRender(renderer, scene, camera) {
    if (hookPrev && hookPrev !== onSceneBeforeRender) hookPrev.call(this, renderer, scene, camera);
    syncUnderwater(camera);
  }

  function ensureHook(scene) {
    if (!scene || scene.onBeforeRender === onSceneBeforeRender) return;
    hookPrev = scene.onBeforeRender;
    scene.onBeforeRender = onSceneBeforeRender;
  }

  // > 0 quand la caméra est sous la surface locale (m). Négatif au-dessus.
  Water.cameraDepth = function () {
    const c = camRef;
    if (!c || !c.position) return 0;
    // dans un tube du niveau 10 : profondeur sous l'eau du TUBE (la caméra y est à l'air libre)
    const h = TUBE ? Water.heightAt(c.position.x, c.position.z, undefined, c.position.y) : Water.heightAt(c.position.x, c.position.z);
    const d = h - c.position.y;
    return d > -1e6 && d < 1e6 ? d : 0;
  };
  Water.isCameraUnderwater = function () {
    return Water.cameraDepth() > 0;
  };

  function buildUnderOverlay() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const om = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      uniforms: {
        uAmt: { value: 0 },
        uColor: { value: uwFogCol },
      },
      vertexShader: 'varying vec2 vN; void main() { vN = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: [
        'uniform float uAmt;',
        'uniform vec3 uColor;',
        'varying vec2 vN;',
        'void main() {',
        '  float vig = smoothstep(0.2, 1.2, length(vN));',
        '  float a = uAmt * (0.07 + 0.20 * vig);',
        '  vec3 col = mix(vec3(0.45, 0.78, 0.82), uColor, 0.55 + 0.45 * vig);',
        '  gl_FragColor = vec4(col, a);',
        '}',
      ].join('\n'),
    });
    const mesh = new THREE.Mesh(geo, om);
    mesh.name = 'TT.Water.underOverlay';
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    mesh.visible = false;
    mesh.userData.noUnderwater = true;
    return mesh;
  }

  Water.init = function (scene, renderer) {
    if (Water.mesh) {
      if (scene && Water.mesh.parent !== scene) {
        scene.add(Water.backdrop);
        scene.add(Water.mesh);
        sceneRef = scene;
      }
      return Water.mesh;
    }
    ensureUniforms();
    pushWaveUniforms();
    const mat = new THREE.ShaderMaterial({
      uniforms: Water.uniforms,
      vertexShader: VERTEX,
      fragmentShader: buildFragment(),
      // forceSinglePass : r149 dessine sinon le DoubleSide transparent en deux passes.
      // Une passe, culling off ; le fragment distingue le dessous (dot(N, V) < 0).
      side: THREE.DoubleSide,
      forceSinglePass: true,
      transparent: true,
      depthWrite: true,
      fog: false,
      lights: false,
      toneMapped: false,
    });
    mat.extensions.derivatives = true;
    const mesh = new THREE.Mesh(buildGeometry(), mat);
    mesh.frustumCulled = false;
    mesh.name = 'TT.Water';
    // Premier des objets transparents : dessinée après tout l'opaque (poissons, fond, coques),
    // avant les particules / halos transparents (qui sont au-dessus de l'eau).
    mesh.renderOrder = -50;
    mesh.userData.noUnderwater = true;
    Water.mesh = mesh;
    Water.material = mat;
    Water.triangles = mesh.geometry.index.count / 3;
    // Fond « eau profonde » sous la surface : ce qu'on voit à travers l'eau quand il n'y a rien d'autre.
    const back = new THREE.Mesh(
      new THREE.CircleGeometry(BACKDROP_RADIUS, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: Water.underwaterColor, fog: false, toneMapped: false })
    );
    back.position.y = -BACKDROP_DEPTH;
    back.frustumCulled = false;
    back.renderOrder = -900;
    back.name = 'TT.Water.backdrop';
    back.userData.noUnderwater = true;
    Water.backdrop = back;
    overlay = buildUnderOverlay();
    sceneRef = scene || null;
    if (scene) {
      scene.add(back);
      scene.add(mesh);
      scene.add(overlay);
      ensureHook(scene);
    }
    Water.update(Water.time, null);
    return mesh;
  };

  Water.update = function (time, camera) {
    if (typeof time === 'number' && time > -1e7 && time < 1e7) Water.time = time;
    const U = Water.uniforms;
    if (!U) return;
    const t = Water.time;
    let ox = Water.mesh.position.x;
    let oz = Water.mesh.position.z;
    if (camera && camera.position) {
      ox = Math.round(fin(camera.position.x) / GRID_H0) * GRID_H0;
      oz = Math.round(fin(camera.position.z) / GRID_H0) * GRID_H0;
    }
    Water.mesh.position.set(ox, 0, oz);
    U.uOrigin.value.set(ox, 0, oz);
    U.uFallT.value = t - TURB_PERIOD * Math.floor(t / TURB_PERIOD);
    if (Water.backdrop) {
      Water.backdrop.position.set(ox, (nFall > 0 ? Water.baseLevel(ox, oz) : 0) - BACKDROP_DEPTH, oz);
      Water.backdrop.material.color.copy(Water.underwaterColor);
    }
    U.uAlphaNear.value = TT.clamp(num(Water.opacityNear, 0.5), 0.2, 1);
    if (Water.autoUnderwater && sceneRef) scanScene(sceneRef);
    // Phases relatives à l'origine, en double précision puis ramenées dans [0, 2π) : le GPU (float32)
    // ne manipule que des coordonnées locales → pas de perte de précision loin de l'origine ni avec le temps.
    for (let i = 0; i < NW; i++) {
      let ph = KX[i] * ox + KZ[i] * oz + PHI[i] - OMEGA[i] * t;
      ph -= TWO_PI * Math.floor(ph / TWO_PI);
      U.uWave2.value[i].y = ph;
    }
    for (let j = 0; j < nJump; j++) {
      const o = j * JS;
      U.uJumpB.value[j].x = JUMP[o + 4] * (1 + BREATH_A * Math.sin(BREATH_W * t + JUMP[o + 7]));
    }
    U.uTime.value = t % 3600;
    if (nImp > 0) retireImpacts();
    if (nImp > 0 || U.uImpCount.value !== 0) pushImpactUniforms();
    pushChopUniforms();
    pushStormUniforms();
    ensureHook(sceneRef);
    syncUnderwater(camera);
  };

  // ---------------------------------------------------------------------------
  // Sous l'eau : teinte des objets immergés (poissons, fond, coques, requins) selon la profondeur sous la
  // surface LOCALE (houle 2 itérations + tremplins + tourbillons) et la distance à la caméra.
  // ---------------------------------------------------------------------------
  const UW_COMMON = GLSL_COMMON.replace(/uniform float uTime;\n/, '')
    .replace(/\bu(Wave2|Wave|Chop|Origin|JumpA|JumpB|JumpCount|Whirl|WhirlCount|FallA|FallB|FallCount|FallT|ImpA|ImpB|ImpCount|ImpIsl|ImpIslCount)\b/g, 'ttW_$1')
    .replace(/\bttJump\b/g, 'ttwJump')
    .replace(/\bttFall\b/g, 'ttwFall')
    .replace(/\bttWhirl\b/g, 'ttwWhirl')
    .replace(/\bttExtras\b/g, 'ttwExtras')
    .replace(/\bttExtrasBase\b/g, 'ttwExtrasBase')
    .replace(/\bttImpacts\b/g, 'ttwImpacts')
    .replace(/#define (TT_\w+) ([^\n]+)/g, '#ifndef $1\n#define $1 $2\n#endif');

  const UW_VERTEX_PARS = `
${UW_COMMON}
varying vec4 vTTUw; // xyz = position monde, w = hauteur de la surface au-dessus
float ttwSurface(vec2 p) {
  vec2 g = p - ttW_Origin.xz;
  vec2 g0 = g;
  for (int it = 0; it < 2; it++) {
    vec2 d = vec2(0.0);
    for (int i = 0; i < TT_NW; i++) {
      vec4 w = ttW_Wave[i];
      vec3 w2 = ttW_Wave2[i];
      d += w2.x * w.xy * cos(w.z * dot(w.xy, g0) + w2.y);
    }
    g0 = g - d;
  }
  float h = 0.0;
  for (int i = 0; i < TT_NW; i++) {
    vec4 w = ttW_Wave[i];
    h += w.w * sin(w.z * dot(w.xy, g0) + ttW_Wave2[i].y);
  }
  return h + ttChopH(g) + ttwExtras(p).x;
}
void ttUnderwaterVertex(vec3 worldPos) {
  vTTUw = vec4(worldPos, ttwSurface(worldPos.xz));
}
`;
  const UW_FRAGMENT_PARS = `
uniform vec3 ttUwColor;
uniform vec4 ttUwParams; // x = absorption / m de profondeur, y = absorption / m de distance, z = teinte minimale immergée, w = gain de saturation
varying vec4 vTTUw;
vec3 ttUnderwater(vec3 col) {
  float depth = vTTUw.w - vTTUw.y;
  float sub = smoothstep(-0.03, 0.18, depth);
  if (sub <= 0.0) return col;
  float dist = length(vTTUw.xyz - cameraPosition);
  float od = ttUwParams.x * max(depth, 0.0) + ttUwParams.y * dist;
  // absorption sélective (le rouge disparaît d'abord) puis diffusion vers la couleur de l'eau profonde
  vec3 tr = exp(-od * vec3(1.2, 0.9, 0.75)) * (1.0 - ttUwParams.z);
  vec3 c = mix(ttUwColor, col, tr);
  // gain de saturation : les couleurs vues à travers l'eau restent vives (pas de gris)
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(mix(vec3(l), c, 1.0 + ttUwParams.w * (1.0 - tr.g)), 0.0, 1.0);
  return mix(col, c, sub);
}
`;
  const UW_VERTEX_MAIN_BUILTIN = `
  {
    vec4 ttwP = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
    ttwP = instanceMatrix * ttwP;
    #endif
    ttUnderwaterVertex((modelMatrix * ttwP).xyz);
  }
`;
  const UW_FRAGMENT_MAIN = 'gl_FragColor.rgb = ttUnderwater(gl_FragColor.rgb);';

  Water.underwaterColor = colorFromHex(UNDERWATER_HEX);
  let uwUniforms = null;
  function underwaterUniforms() {
    if (uwUniforms) return uwUniforms;
    const U = ensureUniforms();
    uwUniforms = {
      ttW_Wave: U.uWave,
      ttW_Wave2: U.uWave2,
      ttW_Chop: U.uChop,
      ttW_Origin: U.uOrigin,
      ttW_JumpA: U.uJumpA,
      ttW_JumpB: U.uJumpB,
      ttW_JumpCount: U.uJumpCount,
      ttW_Whirl: U.uWhirl,
      ttW_WhirlCount: U.uWhirlCount,
      ttW_FallA: U.uFallA,
      ttW_FallB: U.uFallB,
      ttW_FallCount: U.uFallCount,
      ttW_FallT: U.uFallT,
      ttW_ImpA: U.uImpA,
      ttW_ImpB: U.uImpB,
      ttW_ImpCount: U.uImpCount,
      ttW_ImpIsl: U.uImpIsl,
      ttW_ImpIslCount: U.uImpIslCount,
      ttUwColor: { value: Water.underwaterColor },
      ttUwParams: { value: new THREE.Vector4(0.3, 0.005, 0.06, 0.9) },
    };
    for (const k in U) if (k.indexOf('uStorm') === 0) uwUniforms[k] = U[k]; // houle de tempête (noms non renommés)
    return uwUniforms;
  }

  // Pour les ShaderMaterial custom (sealife.js) :
  //   uniforms: Object.assign({ ...les vôtres }, TT.Water.underwaterGLSL.uniforms)   (mêmes objets : NE PAS cloner)
  //   vertex :  vertexPars avant main ; dans main, après calcul de la position monde finale :
  //             ttUnderwaterVertex(worldPos.xyz);
  //   fragment : fragmentPars avant main ; à la fin de main : fragmentMain
  //             (= gl_FragColor.rgb = ttUnderwater(gl_FragColor.rgb);)
  Object.defineProperty(Water, 'underwaterGLSL', {
    enumerable: true,
    get() {
      return {
        uniforms: underwaterUniforms(),
        vertexPars: UW_VERTEX_PARS,
        fragmentPars: UW_FRAGMENT_PARS,
        fragmentMain: UW_FRAGMENT_MAIN,
        vertexMainBuiltin: UW_VERTEX_MAIN_BUILTIN, // pour un shader dérivé d'un chunk three (utilise transformed)
      };
    },
  });

  // Patch onBeforeCompile d'un matériau three intégré (MeshToon/Basic/Lambert/Phong/Standard), y compris sur
  // InstancedMesh et avec un vertex animé (on prend `transformed` juste après project_vertex). Chaîne un
  // éventuel onBeforeCompile existant (à poser AVANT d'appeler applyUnderwater). Retourne le matériau.
  Water.applyUnderwater = function (material) {
    if (!material) return material;
    if (Array.isArray(material)) {
      material.forEach((m) => Water.applyUnderwater(m));
      return material;
    }
    if (material.userData && material.userData.ttUnderwater) return material;
    if (material.isShaderMaterial || material.isRawShaderMaterial) {
      console.warn('TT.Water.applyUnderwater : ShaderMaterial → utiliser TT.Water.underwaterGLSL');
      return material;
    }
    const UW = underwaterUniforms();
    const prev = material.onBeforeCompile;
    const prevKey = material.customProgramCacheKey;
    const hasPrev = prev && prev !== THREE.Material.prototype.onBeforeCompile;
    material.onBeforeCompile = function (shader, renderer) {
      if (hasPrev) prev.call(this, shader, renderer);
      const vs = shader.vertexShader;
      const fs = shader.fragmentShader;
      if (vs.indexOf('#include <project_vertex>') < 0 || fs.indexOf('#include <tonemapping_fragment>') < 0) return;
      Object.assign(shader.uniforms, UW);
      shader.vertexShader = UW_VERTEX_PARS + vs.replace('#include <project_vertex>', '#include <project_vertex>\n' + UW_VERTEX_MAIN_BUILTIN);
      shader.fragmentShader = UW_FRAGMENT_PARS + fs.replace('#include <tonemapping_fragment>', UW_FRAGMENT_MAIN + '\n#include <tonemapping_fragment>');
    };
    material.customProgramCacheKey = function () {
      return (hasPrev && prevKey ? prevKey.call(this) : '') + '|ttUnderwater1';
    };
    material.userData.ttUnderwater = true;
    material.needsUpdate = true;
    return material;
  };

  // Application automatique à tous les meshes de la scène (coques, requins, îles, bouées, faune en matériaux
  // intégrés) : désactivable par TT.Water.autoUnderwater = false, ou userData.noUnderwater sur l'objet / matériau.
  Water.autoUnderwater = true;
  Water.opacityNear = 0.5; // opacité de l'eau vue de haut près de la caméra (→ 1 aux angles rasants / au loin)
  function autoPatch(m) {
    if (!m || (m.userData && (m.userData.ttUnderwater || m.userData.noUnderwater))) return;
    if (m.isMeshToonMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshStandardMaterial) {
      Water.applyUnderwater(m);
    }
  }
  function scanVisit(o) {
    if (!o.isMesh || o.userData.noUnderwater) return;
    const m = o.material;
    if (Array.isArray(m)) for (let i = 0; i < m.length; i++) autoPatch(m[i]);
    else autoPatch(m);
  }
  function scanScene(root) {
    root.traverse(scanVisit);
  }

  // Exposé pour les tests / l'outillage (lecture seule).
  Water._glsl = { common: GLSL_COMMON, displace: GLSL_DISPLACE, vertex: VERTEX, fragment: buildFragment, underwaterVertex: UW_VERTEX_PARS, underwaterFragment: UW_FRAGMENT_PARS };
})();
