// TOUTATOUR — noyau partagé : namespace, palette, utilitaires, toon, bus d'événements.
// Chargé juste après three.min.js (r149, global THREE), avant tous les autres modules.
(function () {
  const TT = (window.TT = window.TT || {});

  // Palette inspirée des Légendaires : ciel turquoise, horizon pêche/rose, mer saturée, encre violette.
  TT.PALETTE = {
    ink: 0x1d1a2e,          // contours / ombres portées
    skyTop: 0x2fb8d6,
    skyMid: 0x8fe0ea,
    horizon: 0xffd9b8,
    sunGlow: 0xfff3c4,
    cloudLight: 0xfff6ef,
    cloudShade: 0xf2b9b4,
    seaDeep: 0x0b6f9c,
    seaMid: 0x17a3c7,
    seaShallow: 0x52d4cf,
    foam: 0xf3fffe,
    rockLight: 0xf4c3a8,
    rockShade: 0xc98378,
    castleWall: 0xf3d6e0,
    castleRoof: 0xe25b4a,
    sand: 0xffe2a8,
    leaf: 0x3fbf6a,
    gold: 0xf6c744,
    buoyRed: 0xf0433a,
    buoyYellow: 0xffd23f,
  };

  TT.CONFIG = {
    fixedDt: 1 / 120,        // pas physique
    gravity: 9.81,
    racers: 6,
    sharkPenalty: 15,        // secondes ajoutées
    bonusReward: 10,         // secondes retirées
    boostDuration: 3.0,      // secondes de supervitesse
  };

  // --- maths ---
  TT.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  TT.lerp = (a, b, t) => a + (b - a) * t;
  TT.smoothstep = (a, b, v) => {
    const t = TT.clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // lissage exponentiel indépendant du framerate : damp(courant, cible, raideur, dt)
  TT.damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);
  TT.wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  // PRNG déterministe (mulberry32)
  TT.rng = (seed) => {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // --- bus d'événements ---
  const handlers = {};
  TT.on = (name, fn) => (handlers[name] = handlers[name] || []).push(fn);
  TT.emit = (name, data) => (handlers[name] || []).forEach((fn) => fn(data));

  // --- toon ---
  // Rampe 4 tons : ombre franche, demi-teinte, lumière, reflet. Style BD.
  let gradientMap = null;
  TT.toonGradient = () => {
    if (gradientMap) return gradientMap;
    const data = new Uint8Array([70, 70, 70, 255, 150, 150, 150, 255, 225, 225, 225, 255, 255, 255, 255, 255]);
    gradientMap = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    gradientMap.minFilter = THREE.NearestFilter;
    gradientMap.magFilter = THREE.NearestFilter;
    gradientMap.generateMipmaps = false;
    gradientMap.needsUpdate = true;
    return gradientMap;
  };

  const matCache = new Map();
  // Matériau toon partagé par couleur (ne pas modifier l'instance retournée : clone() si besoin).
  TT.toon = (color, opts = {}) => {
    const key = color + JSON.stringify(opts);
    if (!opts.unique && matCache.has(key)) return matCache.get(key);
    // `unique` ne sert qu'à court-circuiter le cache : MeshToonMaterial le refuse.
    const spec = { color, gradientMap: TT.toonGradient() };
    for (const k in opts) if (k !== 'unique') spec[k] = opts[k];
    const m = new THREE.MeshToonMaterial(spec);
    if (!opts.unique) matCache.set(key, m);
    return m;
  };

  const outlineMat = new THREE.MeshBasicMaterial({ color: TT.PALETTE.ink, side: THREE.BackSide });
  // Contour encré « inverted hull » : ajoute un enfant agrandi rendu en face arrière.
  // thickness en mètres (0.02–0.06 typique). Retourne le mesh de contour.
  TT.addOutline = (mesh, thickness = 0.03) => {
    const g = mesh.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const r = g.boundingSphere.radius || 1;
    const o = new THREE.Mesh(g, outlineMat);
    o.scale.setScalar(1 + thickness / r);
    o.position.copy(g.boundingSphere.center).multiplyScalar(-(thickness / r));
    o.renderOrder = -1;
    o.userData.isOutline = true;
    mesh.add(o);
    return o;
  };
  TT.outlineMaterial = outlineMat;

  // Mesh toon + contour en une ligne.
  TT.toonMesh = (geometry, color, outline = 0.03, opts) => {
    const m = new THREE.Mesh(geometry, TT.toon(color, opts));
    if (outline > 0) TT.addOutline(m, outline);
    return m;
  };

  // Stockage local protégé (record, réglages).
  TT.store = {
    get(k, def) {
      try {
        const v = localStorage.getItem('toutatour:' + k);
        return v == null ? def : JSON.parse(v);
      } catch (e) {
        return def;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('toutatour:' + k, JSON.stringify(v));
      } catch (e) {}
    },
  };

  TT.isTouch = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;
})();
