// TOUTATOUR — parcours (V2) : 5 niveaux, tracé, placement du monde, progression, portes, pickups,
// boost pads, bateaux obstacles, requins / tourbillons / bouées, arrivée et vortex.
// Dépend de : THREE (r149), TT (core.js). Utilise TT.Water, TT.Scenery, TT.Items à l'appel (défensif).
(function () {
  const TT = window.TT;
  const V3 = THREE.Vector3;
  const PI = Math.PI;

  // ---------------------------------------------------------------------------
  // Constantes communes
  // ---------------------------------------------------------------------------
  const STEP = 4;               // échantillonnage de la centerline (m)
  const FINISH_TAIL = 80;       // centerline prolongée après l'arrivée (vortex)
  const VORTEX_AFTER = 120;     // vortex à finishS + 120 m (eau libre après l'arrivée : on peut s'amuser / nager avant le podium)
  const VORTEX_RADIUS = 9;
  const BUOY_SPACING = 14;
  const BUOY_S0 = 32;           // première bouée juste après le portique DÉPART (z = −26)
  const START_Z = -26;          // portique DÉPART (devant la grille)
  const GATE_FRAC = 0.31;       // demi-largeur de porte = 31 % de la largeur de piste (porte = 62 %)
  const TUBE_GATE_HW = 8.1;     // porte dans un tube (niveau 10) : piliers contre le verre, on ne peut pas passer à côté
  const BONUS_RESPAWN = 8;
  const ITEM_RESPAWN = 6;
  const MAX_JUMPS = 12, MAX_WHIRL = 4, MAX_FOAM = 16; // limites de water.js
  // Tremplins solides (rampe gonflable) : géométrie de référence, la hauteur de lèvre varie par tremplin
  // (échelle Y = lip / RAMP.lip). Profil du pont h(u) = toe + (lip − toe)·(c1·t + c2·t²), t = u / L.
  const RAMP = { L: 14, hw: 5, lip: 2.2, toe: -0.35, c1: 0.55, c2: 0.45, padU0: 3.6, padU1: 10, padHW: 2.5 };
  const RAMP_LIP_FRAC = 0.1;   // lèvre à s + 0.1·length de la définition (pied 14 m avant)
  const PAD_DV = 6.5, RAMP_PAD_DV = 8.5, BOOST_CAP = 32, RAMP_BOOST_CAP = 33;

  let WIDTH = 36;
  let HALF = 18;

  const UP = new V3(0, 1, 0);
  const ONE = new V3(1, 1, 1);
  const EMPTY_R = [];

  // ---------------------------------------------------------------------------
  // Niveaux (public : TT.Levels ; interne : LEVEL_DEFS)
  // ---------------------------------------------------------------------------
  TT.Levels = [
    { id: 1, name: 'Lagon Turquoise', subtitle: 'Pour s\'échauffer', difficulty: 1, swell: 0.6, sky: 'day',
      aiSkill: [0.30, 0.36, 0.42, 0.48, 0.55], aiAggression: 0.2, itemUseRate: 0.35 },
    { id: 2, name: 'Archipel des Châteaux', subtitle: 'Slalom entre les îles', difficulty: 2, swell: 0.75, sky: 'afternoon',
      aiSkill: [0.40, 0.46, 0.52, 0.58, 0.64], aiAggression: 0.35, itemUseRate: 0.5 },
    { id: 3, name: 'Baie des Requins', subtitle: 'Attention aux ailerons !', difficulty: 3, swell: 0.85, sky: 'day',
      aiSkill: [0.48, 0.55, 0.61, 0.67, 0.73], aiAggression: 0.45, itemUseRate: 0.6 },
    { id: 4, name: 'Mer Agitée', subtitle: 'Grosses vagues et orage', difficulty: 4, swell: 1.25, sky: 'storm',
      aiSkill: [0.55, 0.62, 0.68, 0.74, 0.80], aiAggression: 0.55, itemUseRate: 0.7 },
    { id: 5, name: 'Vortex du Couchant', subtitle: 'Le défi ultime', difficulty: 5, swell: 1.0, sky: 'sunset',
      aiSkill: [0.65, 0.72, 0.78, 0.84, 0.90], aiAggression: 0.7, itemUseRate: 0.85 },
    // 6 : rivière très large, sans portes, deux grandes chutes ; débloquée d'office (alwaysOpen)
    { id: 6, name: 'Rivière des Dinosaures', subtitle: 'Chutes géantes et dinosaures !', difficulty: 3, swell: 0.12, chop: 0.32, sky: 'jungle',
      river: true, alwaysOpen: true,
      aiSkill: [0.45, 0.52, 0.58, 0.64, 0.70], aiAggression: 0.4, itemUseRate: 0.6 },
    // 7 : toboggan d'eau géant de la Lune à la Terre (slide.js + space.js) ; débloqué d'office
    { id: 7, name: 'De la Lune à la Terre', subtitle: 'Toboggan géant dans l’espace !', difficulty: 3, swell: 0.18, chop: 0.3, sky: 'space',
      slide: true, alwaysOpen: true, isNew: true,
      aiSkill: [0.45, 0.52, 0.58, 0.64, 0.70], aiAggression: 0.4, itemUseRate: 0.6 },
    // 8 : balade libre (karaoun.js). Pas de course, pas de portes, pas de chrono.
    { id: 8, name: 'Le monde de Karaoun', subtitle: 'Balade libre, pas de course !', difficulty: 1, swell: 0.55, chop: 0.4, sky: 'day',
      freeRoam: true, alwaysOpen: true, isNew: true,
      aiSkill: [0.3, 0.3, 0.3, 0.3, 0.3], aiAggression: 0.1, itemUseRate: 0 },
    // 9 : tour de l'île de Ré (re.js + re_life.js) : silhouette réelle, tempête au sud, soleil au nord
    { id: 9, name: 'Île de Ré', subtitle: 'Le tour de l’île… et sa tempête !', difficulty: 4, swell: 0.75, sky: 'day',
      re: true, alwaysOpen: true, isNew: true,
      aiSkill: [0.55, 0.62, 0.68, 0.74, 0.80], aiAggression: 0.55, itemUseRate: 0.7 },
    // 10 : haute mer et tunnels transparents sous la mer (tube.js + deep_life.js) ; deep = aucun fond visible, jamais de sable
    { id: 10, name: 'Le Tunnel des Abysses', subtitle: 'Un tube géant sous la mer !', difficulty: 3, swell: 0.85, chop: 0.8, sky: 'day',
      tube: true, deep: true, alwaysOpen: true, isNew: true,
      recKey: '10b', // parcours rallongé (tunnel géant) : les records de l'ancien tracé, plus court, seraient imbattables
      aiSkill: [0.48, 0.55, 0.61, 0.67, 0.73], aiAggression: 0.45, itemUseRate: 0.6 },
  ];

  // Rangées de pickups en travers de la piste
  const ROW_A = ['bonus', 'mushroom', 'missile', 'mushroom', 'bonus'];
  const ROW_B = ['missile', 'bonus', 'mushroom', 'bonus', 'missile'];
  const ROW_C = ['mushroom', 'missile', 'bonus', 'missile', 'mushroom'];

  // Niveau 10 : tracé (m, deg) et abscisses des tubes (entrée, sortie, profondeur de l'eau au fond)
  // (grand demi-tour vers la droite : le parcours tient dans un carré, la minicarte reste lisible)
  const ABYSS_PATH = [
    { S: 265 }, { R: 150, a: 42 }, { S: 160 },                     // tube 1 : 170 → 470
    { R: 110, a: -50 }, { S: 187 }, { R: 150, a: 55 }, { S: 160 },  // tube 2
    { R: 110, a: 60 }, { S: 187 }, { R: 130, a: 60 }, { S: 160 },   // tube 3
    { R: 110, a: -55 }, { S: 187 }, { R: 160, a: 62 }, { S: 160 },  // tube 4
    { R: 110, a: -52 }, { S: 187 },                                // tube 5 : le tunnel géant, quatre virages au fond
    { R: 140, a: 45 }, { S: 120 }, { R: 200, a: -70 }, { S: 120 }, { R: 180, a: 80 }, { S: 120 }, { R: 200, a: -50 },
    { S: 210 },                                                    // sortie, 35 m, ARRIVÉE (+ 80 m de FINISH_TAIL)
  ];
  const ABYSS_TUBES = (function () {
    const spans = [[1, 1, 28], [5, 5, 34], [9, 9, 31], [13, 13, 42], [17, 23, 55]]; // premier / dernier virage, profondeur
    const MARGIN = 95, at = [0]; // droite avant / après les virages du tube
    ABYSS_PATH.forEach((g, i) => { at.push(at[i] + (g.S != null ? g.S : (g.R * Math.abs(g.a) * PI) / 180)); });
    const out = spans.map((p) => ({ s0: at[p[0]] - MARGIN, s1: at[p[1] + 1] + MARGIN, depth: p[2] }));
    return out;
  })();

  // Conventions des définitions de placement (résolues par defS / resolve) :
  //   { seg, u }        : segment k du tracé « tortue », fraction u (niveaux 2–5)
  //   { f }             : fraction de la longueur jusqu'à l'arrivée
  //   { fromFinish }    : finishS + valeur
  //   { at: [x, z] }    : point monde (niveau 1 : mis à l'échelle comme le tracé)
  //   { anchor: [x,z] } : s = projection de ce point monde ; + lat
  //   { tubeIn | tubeMid | tubeOut: k, ds | du } : niveau 10, entrée / milieu / sortie du tube k + décalage (m)
  //   lat               : décalage latéral (+ = droite) ; edge : île collée au bord (lat = ±(HALF + edge + r))
  const LEVEL_DEFS = [
    // ---------------- 1 : Lagon Turquoise — le croquis de l'enfant ----------------
    {
      target: 1300, width: 40, seed: 20261010,
      control: [
        [0, 0], [0, -90], [0, -180], [0, -270], [0, -340],
        [12, -398], [50, -436], [105, -452],
        [175, -454], [245, -434], [315, -414], [385, -432], [455, -454],
        [535, -458], [625, -458], [715, -458], [800, -456],
        [870, -462], [930, -488], [975, -530],
        [1015, -585], [1060, -645], [1105, -705], [1150, -765],
      ],
      jumps: [
        { at: [0, -105], amp: 1.6, width: 15, length: 18, pad: true },
        { at: [0, -240], amp: 2.0, width: 15, length: 20, pad: true },
        { at: [386, -433], amp: 1.5, width: 15, length: 16 },
        { at: [520, -458], amp: 1.6, width: 16, length: 16 },
        { at: [565, -458], amp: 1.9, width: 16, length: 17 },
        { at: [612, -458], amp: 2.2, width: 16, length: 18, pad: true },
        { at: [835, -458], amp: 1.7, width: 15, length: 18, pad: true },
        { fromFinish: -110, amp: 2.1, width: 16, length: 20, pad: true },
      ],
      gates: [{ f: 0.15, off: 0 }, { f: 0.40, off: 0.3 }, { f: 0.68, off: -0.3 }, { f: 0.88, off: 0 }],
      pads: [{ f: 0.36, lat: -8 }, { f: 0.80, lat: 7 }],
      rows: [{ f: 0.12, types: ROW_A }, { f: 0.52, types: ROW_B }, { f: 0.78, types: ROW_C }],
      offPickups: [
        { at: [-38, -452], type: 'bonus' },          // haut à gauche (croquis)
        { at: [-50, -215], type: 'bonus' },          // au bord du grand tourbillon
        { anchor: [245, -434], lat: 46, type: 'mushroom' },
        { fromFinish: -60, lat: -42, type: 'bonus' },
      ],
      autoOffPickups: 0,
      whirlpools: [
        { at: [-64, -215], radius: 22, depth: 2.5 },  // le grand tourbillon du croquis
        { at: [385, -495], radius: 13, depth: 1.8 },
      ],
      islands: [
        { at: [62, -62], radius: 18, palms: 0, lighthouse: true },  // phare au départ
        { at: [62, -330], radius: 24, castle: true, palms: 2 },
        { at: [-52, -488], radius: 22, castle: true, palms: 2 },
        { anchor: [775, -457], pair: true, edge: 4, radius: 16, castle: true, palms: 2 }, // goulet
        { at: [245, -372], radius: 17, palms: 3 },
        { at: [560, -525], radius: 12, palms: 1 },
        { fromFinish: -35, lat: 62, radius: 22, castle: true, palms: 2 },
        { fromFinish: 270, lat: 0, radius: 30, castle: true, palms: 3 },
      ],
      autoIslands: 0, farIslands: 5,
      arches: [{ anchor: [470, -456] }],
      sharks: [
        { type: 'ellipse', at: [34, -418], a: 28, b: 10, rot: -0.75, abs: true, speed: 4.5 }, // le requin du croquis
        { type: 'eight', at: [-22, -440], a: 18, b: 14, rot: 0.2, abs: true, speed: 5.0 },  // garde la bulle
      ],
      boats: 8, boatInside: 0.35, boatCross: 0.12, boatCircle: 0.25,
    },
    // ---------------- 2 : Archipel des Châteaux ----------------
    {
      target: 1450, width: 37.5, seed: 7212,
      path: [{ S: 200 }, { R: 70, a: 90 }, { S: 120 }, { R: 80, a: -60 }, { R: 80, a: 60 }, { S: 180 }, { R: 60, a: -90 },
        { S: 120 }, { R: 90, a: 45 }, { R: 90, a: -45 }, { S: 150 }, { R: 70, a: 60 }, { S: 200 }],
      jumps: [
        { seg: 0, u: 0.4, amp: 1.7, pad: true },
        { seg: 2, u: 0.5, amp: 1.8, pad: true },
        { seg: 5, u: 0.3, amp: 1.6 }, { seg: 5, u: 0.5, amp: 1.9 }, { seg: 5, u: 0.7, amp: 2.2, pad: true },
        { seg: 7, u: 0.62, amp: 1.8, pad: true },
        { seg: 10, u: 0.5, amp: 2.0, pad: true },
        { seg: 12, u: 0.22, amp: 1.9, pad: true },
      ],
      gates: [{ seg: 1, u: 0.6, off: 0 }, { seg: 4, u: 0.5, off: 0.5 }, { seg: 6, u: 0.5, off: -0.5 }, { seg: 9, u: 0.5, off: 0.5 }, { seg: 11, u: 0.5, off: 0 }],
      pads: [{ seg: 3, u: 0.3, lat: -6 }, { seg: 8, u: 0.5, lat: 6 }],
      rows: [{ seg: 0, u: 0.75, types: ROW_A }, { seg: 5, u: 0.92, types: ROW_B }, { seg: 10, u: 0.82, types: ROW_C }],
      offPickups: [], autoOffPickups: 4,
      whirlpools: [{ seg: 2, u: 0.5, lat: -52, radius: 18, depth: 2.2 }],
      islands: [
        { seg: 5, u: 0.93, pair: true, edge: 4, radius: 15, castle: true, palms: 1 },
        { seg: 10, u: 0.12, pair: true, edge: 4, radius: 14, castle: false, palms: 2 },
        { seg: 1, u: 0.5, lat: 78, radius: 28, castle: true, palms: 2 },
        { seg: 6, u: 0.5, lat: -72, radius: 24, castle: true, palms: 2 },
        { seg: 12, u: 0.5, lat: 58, radius: 22, castle: true, palms: 2 },
      ],
      autoIslands: 8, autoCastle: 0.6, farIslands: 5,
      arches: [{ seg: 7, u: 0.25 }],
      sharks: [
        { seg: 1, u: 0.5, lat: 0, type: 'ellipse', a: 30, b: 10, rot: 0, speed: 5 },
        { seg: 7, u: 0.5, lat: 46, type: 'ellipse', a: 18, b: 10, rot: 1.2, speed: 4.5 },
        { seg: 10, u: 0.75, lat: -40, type: 'eight', a: 22, b: 16, rot: 0, speed: 5.5 },
      ],
      boats: 10, boatInside: 0.45, boatCross: 0.18, boatCircle: 0.25,
    },
    // ---------------- 3 : Baie des Requins (épingles larges) ----------------
    {
      target: 1600, width: 35, seed: 3303,
      path: [{ S: 220 }, { R: 55, a: 180 }, { S: 160 }, { R: 55, a: -180 }, { S: 260 }, { R: 60, a: 90 }, { S: 150 }, { R: 60, a: -90 }, { S: 220 }],
      jumps: [
        { seg: 0, u: 0.3, amp: 1.7, pad: true }, { seg: 0, u: 0.7, amp: 1.9 },
        { seg: 2, u: 0.5, amp: 1.8, pad: true },
        { seg: 4, u: 0.25, amp: 1.6 }, { seg: 4, u: 0.41, amp: 1.9 }, { seg: 4, u: 0.57, amp: 2.2, pad: true },
        { seg: 4, u: 0.88, amp: 1.8, pad: true },
        { seg: 6, u: 0.5, amp: 2.0, pad: true },
        { seg: 8, u: 0.25, amp: 2.0, pad: true },
      ],
      gates: [{ seg: 1, u: 0.5, off: 0.5 }, { seg: 2, u: 0.18, off: -0.5 }, { seg: 3, u: 0.5, off: 0.5 }, { seg: 4, u: 0.07, off: 0 },
        { seg: 5, u: 0.5, off: -0.4 }, { seg: 6, u: 0.85, off: 0.5 }, { seg: 7, u: 0.6, off: 0 }],
      pads: [{ seg: 2, u: 0.85, lat: 5 }, { seg: 8, u: 0.5, lat: -6 }],
      rows: [{ seg: 0, u: 0.5, types: ROW_A }, { seg: 4, u: 0.73, types: ROW_B }, { seg: 6, u: 0.2, types: ROW_C }],
      offPickups: [], autoOffPickups: 5,
      whirlpools: [{ seg: 0, u: 0.55, lat: -50, radius: 16, depth: 2.2 }, { seg: 6, u: 0.5, lat: 46, radius: 14, depth: 2.0 }],
      islands: [
        { seg: 1, u: 0.5, lat: 60, radius: 26, castle: true, palms: 2 },   // centre de l'épingle droite
        { seg: 3, u: 0.5, lat: -60, radius: 26, castle: true, palms: 2 },  // centre de l'épingle gauche
        { seg: 6, u: 0.68, pair: true, edge: 4, radius: 14, palms: 2 },
      ],
      autoIslands: 6, autoCastle: 0.4, farIslands: 5,
      arches: [{ seg: 8, u: 0.45 }],
      sharks: [
        { seg: 2, u: 0.5, lat: 60, type: 'ellipse', a: 72, b: 12, rot: 0, speed: 6 },   // traverse toute la baie
        { seg: 4, u: 0.33, lat: -60, type: 'ellipse', a: 72, b: 12, rot: 0, speed: 6.5 },
        { seg: 0, u: 0.86, lat: -38, type: 'eight', a: 20, b: 14, rot: 0.5, speed: 5 },
        { seg: 6, u: 0.35, lat: 0, type: 'eight', a: 26, b: 18, rot: 0, speed: 5.5 },
        { seg: 8, u: 0.55, lat: 38, type: 'ellipse', a: 20, b: 12, rot: 1.0, speed: 4.8 },
        { seg: 5, u: 0.5, lat: -35, type: 'ellipse', a: 24, b: 12, rot: 0.6, speed: 5 },
      ],
      boats: 12, boatInside: 0.5, boatCross: 0.25, boatCircle: 0.25,
    },
    // ---------------- 4 : Mer Agitée (longues courbes, chicanes de portes) ----------------
    {
      target: 1750, width: 32.5, seed: 4404,
      path: [{ S: 230 }, { R: 120, a: -70 }, { S: 120 }, { R: 100, a: 140 }, { S: 180 }, { R: 90, a: -70 }, { S: 140 },
        { R: 110, a: -60 }, { S: 150 }, { R: 100, a: 60 }, { S: 220 }],
      jumps: [
        { seg: 0, u: 0.3, amp: 1.6, pad: true }, { seg: 0, u: 0.55, amp: 1.8 }, { seg: 0, u: 0.8, amp: 2.1, pad: true },
        { seg: 2, u: 0.5, amp: 1.8, pad: true },
        { seg: 4, u: 0.25, amp: 1.6 }, { seg: 4, u: 0.45, amp: 1.9 }, { seg: 4, u: 0.65, amp: 2.2, pad: true },
        { seg: 6, u: 0.5, amp: 2.0, pad: true },
        { seg: 8, u: 0.5, amp: 1.9, pad: true },
        { seg: 10, u: 0.25, amp: 2.1, pad: true },
      ],
      gates: [{ seg: 1, u: 0.5, off: 0.6 }, { seg: 3, u: 0.25, off: -0.7 }, { seg: 3, u: 0.5, off: 0.7 }, { seg: 3, u: 0.75, off: -0.7 },
        { seg: 5, u: 0.5, off: 0.4 }, { seg: 7, u: 0.4, off: -0.5 }, { seg: 8, u: 0.85, off: 0.4 }, { seg: 9, u: 0.5, off: -0.3 }],
      pads: [{ seg: 2, u: 0.15, lat: -5 }, { seg: 6, u: 0.15, lat: 6 }],
      rows: [{ seg: 0, u: 0.68, types: ROW_A }, { seg: 4, u: 0.88, types: ROW_B }, { seg: 6, u: 0.82, types: ROW_C }, { seg: 10, u: 0.45, types: ROW_A }],
      offPickups: [], autoOffPickups: 4,
      whirlpools: [
        { seg: 2, u: 0.5, lat: 52, radius: 16, depth: 2.4 },
        { seg: 6, u: 0.5, lat: -46, radius: 15, depth: 2.2 },
        { seg: 8, u: 0.4, lat: 46, radius: 18, depth: 2.6 },
      ],
      islands: [
        { seg: 3, u: 0.5, lat: -80, radius: 20, palms: 0, lighthouse: true },   // phare dans la tempête
        { seg: 3, u: 0.5, lat: 95, radius: 30, castle: true, palms: 2 },        // intérieur de la grande courbe
        { seg: 8, u: 0.15, pair: true, edge: 3, radius: 13, palms: 1 },
      ],
      autoIslands: 7, autoCastle: 0.4, farIslands: 5,
      arches: [],
      sharks: [
        { seg: 0, u: 0.42, lat: 0, type: 'eight', a: 22, b: 16, rot: 0, speed: 5.5 },
        { seg: 3, u: 0.5, lat: 50, type: 'ellipse', a: 24, b: 12, rot: 1.2, speed: 5 },
        { seg: 4, u: 0.55, lat: -38, type: 'ellipse', a: 22, b: 13, rot: 0.4, speed: 6 },
        { seg: 7, u: 0.5, lat: 0, type: 'ellipse', a: 30, b: 10, rot: 0, speed: 6 },
        { seg: 10, u: 0.4, lat: 34, type: 'eight', a: 18, b: 14, rot: 0.3, speed: 5.5 },
      ],
      boats: 14, boatInside: 0.55, boatCross: 0.28, boatCircle: 0.25,
    },
    // ---------------- 5 : Vortex du Couchant (étroit et sinueux) ----------------
    {
      target: 1900, width: 30, seed: 5505,
      path: [{ S: 140 }, { R: 45, a: 90 }, { R: 45, a: -90 }, { S: 100 }, { R: 50, a: -120 }, { R: 50, a: 120 }, { S: 160 },
        { R: 40, a: 180 }, { S: 90 }, { R: 45, a: -180 }, { S: 150 }, { R: 60, a: 90 }, { S: 120 }, { R: 60, a: -60 },
        { R: 60, a: 60 }, { S: 120 }, { R: 50, a: -90 }, { S: 200 }],
      jumps: [
        { seg: 0, u: 0.5, amp: 1.7, pad: true },
        { seg: 3, u: 0.55, amp: 1.8, pad: true },
        { seg: 6, u: 0.25, amp: 1.6 }, { seg: 6, u: 0.45, amp: 1.9 }, { seg: 6, u: 0.65, amp: 2.2, pad: true },
        { seg: 8, u: 0.5, amp: 1.8 },
        { seg: 10, u: 0.3, amp: 1.9, pad: true }, { seg: 10, u: 0.7, amp: 2.0 },
        { seg: 12, u: 0.5, amp: 2.0, pad: true },
        { seg: 15, u: 0.5, amp: 2.0, pad: true },
        { seg: 17, u: 0.25, amp: 2.2, pad: true },
      ],
      gates: [{ seg: 1, u: 0.6, off: 0.5 }, { seg: 2, u: 0.6, off: -0.5 }, { seg: 4, u: 0.5, off: 0.6 }, { seg: 5, u: 0.5, off: -0.6 },
        { seg: 7, u: 0.5, off: 0 }, { seg: 9, u: 0.5, off: 0 }, { seg: 11, u: 0.5, off: 0.5 }, { seg: 13, u: 0.5, off: -0.6 },
        { seg: 14, u: 0.5, off: 0.6 }, { seg: 16, u: 0.5, off: 0 }],
      pads: [{ seg: 6, u: 0.9, lat: -5 }, { seg: 12, u: 0.15, lat: 6 }],
      rows: [{ seg: 0, u: 0.8, types: ROW_A }, { seg: 10, u: 0.5, types: ROW_B }, { seg: 15, u: 0.2, types: ROW_C }, { seg: 17, u: 0.45, types: ROW_B }],
      offPickups: [], autoOffPickups: 5,
      whirlpools: [
        { seg: 3, u: 0.5, lat: -45, radius: 15, depth: 2.4 },
        { seg: 8, u: 0.5, lat: -45, radius: 15, depth: 2.4 },
        { seg: 12, u: 0.5, lat: 42, radius: 16, depth: 2.6 },
      ],
      islands: [
        { seg: 9, u: 0.5, lat: -45, radius: 22, castle: true, palms: 2 },
        { seg: 6, u: 0.08, pair: true, edge: 3, radius: 12, palms: 1 },
        { seg: 15, u: 0.85, pair: true, edge: 3, radius: 12, castle: true, palms: 1 },
      ],
      autoIslands: 8, autoCastle: 0.5, farIslands: 6,
      arches: [{ seg: 3, u: 0.18 }, { seg: 12, u: 0.82 }],
      sharks: [
        { seg: 0, u: 0.3, lat: 26, type: 'ellipse', a: 16, b: 10, rot: 0.8, speed: 5 },
        { seg: 3, u: 0.3, lat: 0, type: 'eight', a: 20, b: 14, rot: 0, speed: 6 },
        { seg: 6, u: 0.55, lat: -34, type: 'ellipse', a: 20, b: 11, rot: 0.5, speed: 5.5 },
        { seg: 8, u: 0.5, lat: 40, type: 'ellipse', a: 48, b: 11, rot: 0, speed: 6.5 },
        { seg: 12, u: 0.3, lat: 0, type: 'ellipse', a: 26, b: 10, rot: 0, speed: 6.5 },
        { seg: 15, u: 0.65, lat: -30, type: 'eight', a: 18, b: 13, rot: 0.4, speed: 5.5 },
      ],
      boats: 16, boatInside: 0.6, boatCross: 0.3, boatCircle: 0.2,
    },
    // ---------------- 6 : Rivière des Dinosaures (très large, sans portes, 2 chutes) ----------------
    // Tracé : cap toujours à moins de 90° de −Z (rivière monotone en z : le niveau d'eau en paliers de water.js
    // ne dépend que de la position par rapport aux crêtes). Les chutes sont sur des lignes droites plein nord.
    {
      river: true, target: 2500, width: 60, seed: 6606,
      path: [{ S: 230 }, { R: 260, a: 35 }, { S: 110 }, { R: 260, a: -70 }, { S: 90 }, { R: 260, a: 35 }, { S: 270 },
        { R: 230, a: -45 }, { S: 130 }, { R: 230, a: 90 }, { S: 130 }, { R: 230, a: -45 }, { S: 260 },
        { R: 260, a: 40 }, { S: 100 }, { R: 260, a: -40 }, { S: 300 }],
      // demi-largeur de l'eau (m) aux fractions de l'arrivée (interpolation cosinus) ; imposée autour des chutes
      hw: [[0, 50], [0.07, 52], [0.15, 61], [0.24, 55], [0.44, 49], [0.53, 62], [0.62, 56], [0.8, 51], [0.9, 57], [1, 47]],
      falls: [{ seg: 6, u: 0.55, drop: 8, bow: 24, hw: 60 }, { seg: 12, u: 0.5, drop: 7, bow: 8, hw: 63 }],
      lake: { center: -70, radius: 105 },  // lac en amont du départ (cercle centré sur l'axe)
      cove: { after: 150, radius: 95 },    // crique ronde après l'arrivée (finishS + after)
      jumps: [
        { seg: 0, u: 0.66, amp: 1.8, pad: true },
        { seg: 2, u: 0.5, amp: 2.0, pad: true },
        { seg: 8, u: 0.5, amp: 1.9, pad: true },
        { seg: 10, u: 0.5, amp: 2.1 },
        { seg: 16, u: 0.3, amp: 1.9, pad: true },
        { seg: 16, u: 0.64, amp: 2.2, pad: true },
      ],
      gates: [],
      pads: [{ seg: 4, u: 0.5, lat: -10 }, { seg: 14, u: 0.5, lat: 12 }, { seg: 12, u: 0.08, lat: -9 }, { seg: 6, u: 0.12, lat: 10 }],
      rows: [{ seg: 1, u: 0.5, types: ROW_A }, { seg: 5, u: 0.5, types: ROW_B }, { seg: 9, u: 0.45, types: ROW_C }, { seg: 13, u: 0.5, types: ROW_A }, { seg: 15, u: 0.6, types: ROW_B }],
      offPickups: [], autoOffPickups: 6,
      whirlpools: [], islands: [], autoIslands: 0, farIslands: 0, arches: [], sharks: [],
      boats: 14, boatInside: 0.6, boatCross: 0.3, boatCircle: 0.2, crocs: 3,
      boatTypes: { cross: ['canoe', 'pirateRaft', 'canoe', 'rowboat'], circle: ['canoe', 'duckPedalo', 'pirateRaft'], anchor: ['log', 'log', 'canoe', 'rowboat', 'pirateRaft', 'log'] },
    },
    // ---------------- 7 : De la Lune à la Terre (toboggan géant) ----------------
    // Tracé « tortue » horizontal (S droite, R/a arc, + = droite) avec pente g (dénivelé / m horizontal, [g0, g1] =
    // variation linéaire), cascades (marche de `cascade` m : approche plate, rebord, bassin), tags placés sur
    // l'élément (u = fraction) : ramp (tremplin + pad), pad (boost pad à plat, lat), row (rangée de pickups),
    // obst (obstacle doux : météorite en mousse / ballon-planète). L'arrivée est dans le lac, 60 m après la sortie.
    {
      slide: [
        { S: 255, g: [0.0, 0.03] },                                              // Lune : départ presque plat
        { R: 230, a: 32, g: [0.04, 0.24] },
        { S: 125, g: 0.47, tags: [{ u: 0.5, kind: 'row' }] },                  // grand plongeon
        { cascade: 9 },
        { R: 170, a: -78, g: 0.32 },
        { S: 140, g: 0.34, tags: [{ u: 0.3, kind: 'ramp', pad: true }, { u: 0.85, kind: 'obst' }] },
        { R: 185, a: 58, g: 0.32, tags: [{ u: 0.5, kind: 'pad', lat: -6 }] },
        { S: 90, g: 0.3, tags: [{ u: 0.5, kind: 'row' }] },
        { cascade: 7 },
        { R: 112, a: 380, g: 0.28, tags: [{ u: 0.3, kind: 'obst' }, { u: 0.55, kind: 'row' }, { u: 0.8, kind: 'obst' }] }, // hélice
        { S: 150, g: 0.38, tags: [{ u: 0.3, kind: 'ramp', pad: true }, { u: 0.8, kind: 'pad', lat: 6 }] },
        { R: 200, a: -46, g: 0.34 },
        { cascade: 12 },
        { S: 105, g: 0.45, tags: [{ u: 0.5, kind: 'row' }] },
        { R: 210, a: 40, g: 0.47, tags: [{ u: 0.5, kind: 'obst' }] },
        { S: 135, g: 0.47, tags: [{ u: 0.35, kind: 'ramp', pad: true }] },
        { cascade: 10 },
        { R: 220, a: -42, g: 0.48, tags: [{ u: 0.5, kind: 'row' }] },
        { S: 210, g: [0.46, 0.03], tags: [{ u: 0.3, kind: 'pad', lat: -5 }, { u: 0.55, kind: 'obst' }] },
      ],
      lakeRun: 60, width: 26, seed: 7707,
      jumps: [], gates: [], pads: [], rows: [], offPickups: [], autoOffPickups: 0,
      whirlpools: [], islands: [], autoIslands: 0, farIslands: 0, arches: [], sharks: [], boats: 0,
    },
    // ---------------- 8 : Le monde de Karaoun (balade, pas de tracé de course) ----------------
    // Polyligne courte seulement pour la minimap / la progression interne. L'arrivée est repoussée.
    {
      freeRoam: true, target: 220, width: 160, seed: 808,
      control: [[0, 0], [0, -40], [30, -70], [0, -100]],
      jumps: [], gates: [], pads: [], rows: [], offPickups: [], autoOffPickups: 0,
      whirlpools: [], islands: [], autoIslands: 0, farIslands: 0, arches: [], sharks: [], boats: 0,
    },
    // ---------------- 9 : Île de Ré (tracé, portes, tremplins, rangées : TT.Re.prepare) ----------------
    // Départ au large de La Flotte cap à l'est, sens horaire, arrivée devant Saint-Martin. farIslands : −1 = aucune.
    {
      re: true, target: 1900, width: 42, seed: 9909, vortexAfter: 60, rampCurv: 0.01,
      control: [[0, 0], [60, 0]],
      jumps: [], gates: [], pads: [], rows: [], offPickups: [], autoOffPickups: 0,
      whirlpools: [], islands: [], autoIslands: 0, farIslands: -1, arches: [], sharks: [],
      boats: 12, boatInside: 0.25, boatCross: 0.15, boatCircle: 0.35,
      boatTypes: { cross: ['sailboat', 'catamaran', 'rowboat'], circle: ['sailboat', 'duckPedalo', 'catamaran'], anchor: ['sailboat', 'rowboat', 'catamaran', 'duckPedalo'] },
    },
    // ---------------- 10 : Le Tunnel des Abysses (haute mer : ni île, ni château, ni arche rocheuse) ----------------
    // exact : les longueurs de path sont en mètres réels (pas de mise à l'échelle), les tubes { s0, s1, depth } sont calés dessus.
    // Chaque tube : ≥ 95 m droits à l'entrée (après 70 m d'entonnoir, droits aussi) et à la sortie, puis 65 m droits (tremplin).
    // Le dernier est le tunnel géant (~1,3 km) : l'arrivée est 35 m après sa sortie.
    {
      exact: true, target: 0, width: 36, seed: 101010, gateFrac: 0.4, // portes larges : on sort des tubes à pleine vitesse
      path: ABYSS_PATH, tubes: ABYSS_TUBES,
      jumps: [
        // sans pad (sauf le dernier) : on sort du tube à 30 m/s, une impulsion de plus ferait voler jusque dans le virage
        { tubeOut: 0, ds: 40, amp: 1.7 }, { tubeOut: 1, ds: 40, amp: 1.8 },
        { tubeOut: 2, ds: 40, amp: 1.8 }, { tubeOut: 3, ds: 40, amp: 1.7 },
      ],
      gates: [
        { tubeIn: 1, ds: -84, off: 0 }, { tubeMid: 1, tube: true }, { tubeIn: 2, ds: -84, off: 0 }, { tubeIn: 3, ds: -84, off: 0 },
        { tubeMid: 3, tube: true }, { tubeIn: 4, ds: -84, off: 0 }, { tubeMid: 4, du: -230, tube: true }, { tubeMid: 4, du: 260, tube: true },
      ],
      pads: [
        { s: 80, lat: 0 }, { tubeOut: 1, ds: 150, lat: 5 },
        { tubeIn: 0, ds: 24, lat: 0 }, { tubeMid: 0, du: 10, lat: 3 }, { tubeIn: 1, ds: 30, lat: 0 }, { tubeMid: 1, du: 60, lat: -3 },
        { tubeMid: 2, du: -30, lat: 3 }, { tubeIn: 3, ds: 24, lat: 0 }, { tubeMid: 3, du: 70, lat: 0 },
        { tubeIn: 4, ds: 24, lat: 0 }, { tubeMid: 4, du: -330, lat: -3 }, { tubeMid: 4, du: -60, lat: 3 }, { tubeMid: 4, du: 180, lat: -3 }, { tubeMid: 4, du: 400, lat: 0 },
      ],
      rows: [
        { tubeMid: 0, du: 45, types: ['bonus', 'missile', 'mushroom'] }, { tubeOut: 0, ds: 76, types: ROW_A },
        { tubeMid: 1, du: -50, types: ['mushroom', 'bonus', 'missile'] }, { tubeOut: 1, ds: 78, types: ROW_B },
        { tubeMid: 2, du: 30, types: ['missile', 'bonus', 'mushroom'] }, { tubeOut: 2, ds: 78, types: ROW_C },
        { tubeMid: 3, du: -50, types: ['bonus', 'mushroom', 'bonus'] }, { tubeOut: 3, ds: 78, types: ROW_A },
        { tubeMid: 4, du: -400, types: ['mushroom', 'bonus', 'missile'] }, { tubeMid: 4, du: -150, types: ['bonus', 'mushroom', 'bonus'] },
        { tubeMid: 4, du: 90, types: ['missile', 'bonus', 'mushroom'] }, { tubeMid: 4, du: 330, types: ['mushroom', 'missile', 'bonus'] },
      ],
      offPickups: [{ tubeOut: 0, ds: 95, lat: 34, type: 'bonus' }, { tubeOut: 2, ds: 105, lat: 36, type: 'bonus' }], autoOffPickups: 0,
      whirlpools: [{ tubeOut: 1, ds: 112, lat: -50, radius: 17, depth: 2.2 }, { tubeOut: 3, ds: 105, lat: -46, radius: 15, depth: 2.0 }],
      islands: [], autoIslands: 0, farIslands: -1, arches: [],
      sharks: [
        { tubeOut: 0, ds: 108, lat: -20, type: 'ellipse', a: 18, b: 8, rot: 0.4, speed: 4.8 },
        { tubeOut: 1, ds: 126, lat: 18, type: 'eight', a: 18, b: 12, rot: 0, speed: 5 },
        { tubeOut: 2, ds: 120, lat: -19, type: 'ellipse', a: 18, b: 8, rot: -0.3, speed: 5.2 },
      ],
      boats: 9, boatInside: 0.2, boatCross: 0.1, boatCircle: 0.35,
      boatTypes: { cross: ['sailboat', 'catamaran'], circle: ['sailboat', 'catamaran', 'duckPedalo'], anchor: ['sailboat', 'catamaran', 'pirateRaft', 'flamingo'] },
    },
  ];

  // ---------------------------------------------------------------------------
  // Etat public
  // ---------------------------------------------------------------------------
  const C = (TT.Course = {
    width: WIDTH,
    centerline: [],
    distances: [],          // abscisses cumulées de chaque point de la centerline
    length: 0,              // jusqu'à l'arrivée
    totalLength: 0,         // centerline complète (prolongée jusqu'après le vortex)
    finishS: 0,
    vortexPosition: new V3(),
    vortexRadius: VORTEX_RADIUS,
    level: TT.Levels[0],
    levelIndex: 0,
    obstacles: [],
    sharks: [],
    pickups: [],
    bonuses: [],            // sous-ensemble type 'bonus' de pickups (compat V1)
    boostPads: [],
    boats: [],
    gates: [],
    whirlpools: [],
    jumps: [],
    ramps: [],              // tremplins solides [{ x, z (pied), dirX, dirZ, s, lipS, length, halfWidth, lipHeight, hasPad, position, lipPosition, phys }]
    islands: [],
    buoys: [],
    whaleSpots: [],         // [{ position, x, z, s, lateral, tangent }] (1 par niveau)
    dolphinSpots: [],       // [s, ...] abscisses sur lignes droites
    root: null,
    built: false,
  });

  // Données de la polyligne (typed arrays, aucune allocation en lecture)
  let N = 0, NS = 0;
  let PX, PZ, SA;     // positions, abscisses
  let TX, TZ, SL;     // tangente unitaire et longueur de chaque segment
  let QX, QZ;         // tangente lissée aux points
  let KAP;            // courbure signée aux points (+ = virage à droite), rad/m
  let segStartS = [], segLenS = [];   // segments du tracé « tortue » (niveaux 2–5)
  let worldScale = 1;                 // niveau 1 : échelle appliquée aux coordonnées monde des définitions

  // ---------------------------------------------------------------------------
  // Tracé
  // ---------------------------------------------------------------------------
  // Points denses (≈ 1 m) d'un tracé spline ou « tortue » (droites + arcs)
  function densePoints(def) {
    const xs = [], zs = [];
    segStartS = []; segLenS = [];
    if (def.slide && slide) {
      worldScale = 1;
      return slide.dense((def.lakeRun || 60) + FINISH_TAIL);
    }
    if (def.control) {
      const tmp = new V3();
      let len0 = 0, prev = null;
      const c0 = new THREE.CatmullRomCurve3(def.control.map((p) => new V3(p[0], 0, p[1])), false, 'centripetal');
      for (let i = 0; i <= 2000; i++) {
        c0.getPoint(i / 2000, tmp);
        if (prev) len0 += Math.hypot(tmp.x - prev[0], tmp.z - prev[1]);
        prev = [tmp.x, tmp.z];
      }
      worldScale = (def.target + FINISH_TAIL) / len0;
      const curve = new THREE.CatmullRomCurve3(def.control.map((p) => new V3(p[0] * worldScale, 0, p[1] * worldScale)), false, 'centripetal');
      const M = 8000;
      for (let i = 0; i <= M; i++) {
        curve.getPoint(i / M, tmp);
        xs.push(tmp.x); zs.push(tmp.z);
      }
      return { xs, zs };
    }
    // tortue : yaw 0 = −Z, a > 0 = virage à droite
    let raw = 0;
    for (const sg of def.path) raw += sg.S != null ? sg.S : (sg.R * Math.abs(sg.a) * PI) / 180;
    const k = def.exact ? 1 : (def.target + FINISH_TAIL) / raw;
    worldScale = 1;
    let x = 0, z = 0, yaw = 0, s = 0;
    xs.push(0); zs.push(0);
    for (const sg of def.path) {
      segStartS.push(s);
      if (sg.S != null) {
        const L = sg.S * k, n = Math.max(1, Math.ceil(L));
        const st = L / n;
        for (let i = 0; i < n; i++) {
          x += -Math.sin(yaw) * st; z += -Math.cos(yaw) * st;
          xs.push(x); zs.push(z);
        }
        s += L; segLenS.push(L);
      } else {
        const R = sg.R * k, ang = (sg.a * PI) / 180, arc = R * Math.abs(ang);
        const n = Math.max(2, Math.ceil(arc));
        const st = arc / n, dy = -ang / n;
        for (let i = 0; i < n; i++) {
          yaw += dy * 0.5;
          x += -Math.sin(yaw) * st; z += -Math.cos(yaw) * st;
          yaw += dy * 0.5;
          xs.push(x); zs.push(z);
        }
        s += arc; segLenS.push(arc);
      }
    }
    return { xs, zs };
  }

  function buildTrack(def) {
    const d = densePoints(def);
    const M = d.xs.length - 1;
    const dx = d.xs, dz = d.zs, cum = new Float64Array(M + 1);
    for (let i = 1; i <= M; i++) cum[i] = cum[i - 1] + Math.hypot(dx[i] - dx[i - 1], dz[i] - dz[i - 1]);
    const total = cum[M];
    const segs = Math.max(2, Math.round(total / STEP));
    const step = total / segs;
    N = segs + 1; NS = segs;
    PX = new Float64Array(N); PZ = new Float64Array(N); SA = new Float64Array(N);
    let j = 0;
    for (let k = 0; k < N; k++) {
      const target = Math.min(k * step, total);
      while (j < M - 1 && cum[j + 1] < target) j++;
      const L = cum[j + 1] - cum[j];
      const u = L > 1e-9 ? (target - cum[j]) / L : 0;
      PX[k] = dx[j] + (dx[j + 1] - dx[j]) * u;
      PZ[k] = dz[j] + (dz[j + 1] - dz[j]) * u;
    }
    PX[0] = 0; PZ[0] = 0;
    TX = new Float64Array(NS); TZ = new Float64Array(NS); SL = new Float64Array(NS);
    for (let i = 0; i < NS; i++) {
      const ex = PX[i + 1] - PX[i], ez = PZ[i + 1] - PZ[i];
      const l = Math.hypot(ex, ez) || 1e-6;
      TX[i] = ex / l; TZ[i] = ez / l; SL[i] = l;
      SA[i + 1] = SA[i] + l;
    }
    // les abscisses des segments tortue sont recalées sur la polyligne rééchantillonnée
    const kk = SA[N - 1] / total;
    for (let i = 0; i < segStartS.length; i++) { segStartS[i] *= kk; segLenS[i] *= kk; }
    QX = new Float64Array(N); QZ = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      const a = Math.max(0, k - 1), b = Math.min(NS - 1, k);
      const qx = TX[a] + TX[b], qz = TZ[a] + TZ[b];
      const l = Math.hypot(qx, qz) || 1;
      QX[k] = qx / l; QZ[k] = qz / l;
    }
    const raw = new Float64Array(N);
    for (let k = 1; k < N - 1; k++) {
      const y0 = Math.atan2(-TX[k - 1], -TZ[k - 1]);
      const y1 = Math.atan2(-TX[k], -TZ[k]);
      raw[k] = -TT.wrapAngle(y1 - y0) / (0.5 * (SL[k - 1] + SL[k]));
    }
    KAP = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      let acc = 0, n = 0;
      for (let o = -3; o <= 3; o++) {
        const q = k + o;
        if (q >= 0 && q < N) { acc += raw[q]; n++; }
      }
      KAP[k] = acc / n;
    }
    C.totalLength = SA[N - 1];
    C.finishS = C.totalLength - FINISH_TAIL;
    C.length = C.finishS;
    C.centerline = new Array(N);
    C.distances = new Array(N);
    for (let k = 0; k < N; k++) {
      C.centerline[k] = new V3(PX[k], slide && SA[k] < slide.sExit ? slide.yAt(SA[k]) : 0, PZ[k]);
      C.distances[k] = SA[k];
    }
  }

  function segAt(s) {
    if (s <= 0) return 0;
    if (s >= SA[NS]) return NS - 1;
    let lo = 0, hi = NS;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (SA[mid] <= s) lo = mid; else hi = mid;
    }
    return lo;
  }

  // y = 0 (mer, rivière) ; toboggan : hauteur de la surface au centre du canal (0 dans le lac) ; tube : eau du tube
  C.pointAt = function (s, out) {
    out = out || new V3();
    if (!NS) return out.set(0, 0, 0);
    const i = segAt(s);
    const d = s - SA[i];
    return out.set(PX[i] + TX[i] * d, slide && s < slide.sExit ? slide.yAt(s) : tube ? tube.yAt(s) : 0, PZ[i] + TZ[i] * d);
  };
  // même point, au niveau de la mer (tracé 2D donné à TT.Tube.create)
  function flatPointAt(s, out) {
    C.pointAt(s, out);
    out.y = 0;
    return out;
  }

  C.tangentAt = function (s, out) {
    out = out || new V3();
    if (!NS) return out.set(0, 0, -1);
    const i = segAt(s);
    const u = TT.clamp((s - SA[i]) / SL[i], 0, 1);
    const x = QX[i] + (QX[i + 1] - QX[i]) * u, z = QZ[i] + (QZ[i + 1] - QZ[i]) * u;
    const l = Math.hypot(x, z) || 1;
    return out.set(x / l, 0, z / l);
  };

  C.curvatureAt = function (s) {
    if (!NS) return 0;
    const i = segAt(s);
    const u = TT.clamp((s - SA[i]) / SL[i], 0, 1);
    return KAP[i] + (KAP[i + 1] - KAP[i]) * u;
  };

  const _fp = new V3(), _ft = new V3();
  function trackToWorld(s, lat, out) {
    C.pointAt(s, _fp);
    C.tangentAt(s, _ft);
    return out.set(_fp.x - _ft.z * lat, 0, _fp.z + _ft.x * lat);
  }
  C.trackToWorld = function (s, lateral, out) { return trackToWorld(s, lateral, out || new V3()); };

  // ---------------------------------------------------------------------------
  // progress(pos, hint, out)
  //   hint : index de segment (nombre) OU objet progress précédent (alors mis à jour en place).
  //   out  : objet résultat à remplir (optionnel). Sans objet fourni, un nouvel objet est créé.
  // ---------------------------------------------------------------------------
  const LOCAL_WIN = 15;
  const GLOBAL_D2 = 40 * 40;
  const PJ = new Float64Array(4); // [segment, t, dist², t brut]

  function searchRange(x, z, i0, i1) {
    let bestD = Infinity;
    for (let i = i0; i <= i1; i++) {
      const rx = x - PX[i], rz = z - PZ[i];
      const raw = (rx * TX[i] + rz * TZ[i]) / SL[i];
      const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      const ex = rx - TX[i] * SL[i] * t, ez = rz - TZ[i] * SL[i] * t;
      const d2 = ex * ex + ez * ez;
      if (d2 < bestD) { bestD = d2; PJ[0] = i; PJ[1] = t; PJ[3] = raw; }
    }
    PJ[2] = bestD;
  }

  function project(x, z, hint) {
    let found = false;
    if (typeof hint === 'number' && hint >= 0 && hint < NS) {
      const h = hint | 0;
      const i0 = Math.max(0, h - LOCAL_WIN), i1 = Math.min(NS - 1, h + LOCAL_WIN);
      searchRange(x, z, i0, i1);
      const bi = PJ[0];
      const atEdge = (bi === i0 && i0 > 0) || (bi === i1 && i1 < NS - 1);
      found = !atEdge && PJ[2] <= GLOBAL_D2;
    }
    if (!found) searchRange(x, z, 0, NS - 1);
  }

  function fillProgress(res, x, z) {
    const i = PJ[0] | 0, bt = PJ[1], braw = PJ[3];
    let s;
    if (i === 0 && braw < 0) s = braw * SL[0];
    else if (i === NS - 1 && braw > 1) s = SA[i] + braw * SL[i];
    else s = SA[i] + bt * SL[i];
    const qx = PX[i] + TX[i] * SL[i] * bt, qz = PZ[i] + TZ[i] * SL[i] * bt;
    const lat = (x - qx) * -TZ[i] + (z - qz) * TX[i];
    const tx = QX[i] + (QX[i + 1] - QX[i]) * bt, tz = QZ[i] + (QZ[i + 1] - QZ[i]) * bt;
    const tl = Math.hypot(tx, tz) || 1;
    res.s = s;
    res.lateral = lat;
    res.index = i;
    res.tangent.set(tx / tl, 0, tz / tl);
    if (tube) { res.onCourse = Math.abs(lat) < (laneHW(s) || HALF) + 4; return res; }
    res.onCourse = river ? Math.abs(lat) < riverHW(s) + 2 : slide ? Math.abs(lat) < C.halfWidthAt(s) + 2 : Math.abs(lat) < HALF + 4;
    return res;
  }

  C.progress = function (pos, hint, out) {
    let res = out || null;
    let h = hint;
    if (hint && typeof hint === 'object') {
      h = hint.index;
      if (!res) res = hint;
    }
    if (!res) res = { s: 0, lateral: 0, index: 0, tangent: new V3(), onCourse: true };
    if (!res.tangent || !res.tangent.isVector3) res.tangent = new V3();
    if (!NS) { res.s = 0; res.lateral = 0; res.index = 0; res.onCourse = true; return res; }
    project(pos.x, pos.z, h);
    return fillProgress(res, pos.x, pos.z);
  };

  C.distanceToCenterline = function (x, z) {
    searchRange(x, z, 0, NS - 1);
    return Math.sqrt(PJ[2]);
  };

  // progression pour le classement : bloquée à la prochaine porte non passée
  C.effectiveS = function (racer) {
    if (!racer) return 0;
    let s = racer.progress && typeof racer.progress.s === 'number' ? racer.progress.s : NaN;
    if (!(s === s)) {
      const st = racerState.get(racer);
      s = st ? st.prog.s : 0;
    }
    const g = C.gates[racer.nextGate | 0];
    return g ? Math.min(s, g.s + 5) : s;
  };

  // ---------------------------------------------------------------------------
  // Accès défensif à TT.Water
  // ---------------------------------------------------------------------------
  const ws = { height: 0, normal: new V3(0, 1, 0), velocity: new V3() };
  let waterBroken = false;
  function sampleWater(x, z, yHint) {
    const W = TT.Water;
    if (!waterBroken && W && typeof W.sample === 'function') {
      try {
        const r = W.sample(x, z, ws, undefined, yHint);
        if (r && r !== ws) {
          ws.height = r.height;
          if (r.normal) ws.normal.copy(r.normal);
        }
        if (!(ws.height > (tube ? -200 : -50) && ws.height < (slide ? 5000 : 50))) ws.height = 0;
        if (!(ws.normal.y > 0.05)) ws.normal.set(0, 1, 0);
        return ws;
      } catch (e) {
        waterBroken = true;
        console.warn('[Course] TT.Water.sample a échoué, eau plate utilisée', e);
      }
    }
    ws.height = 0;
    ws.normal.set(0, 1, 0);
    return ws;
  }

  let waterPushed = false;
  let foamSpots = [];
  function pushWater() {
    const W = TT.Water;
    if (!W) return false;
    try {
      if (typeof W.setJumpWaves === 'function') {
        W.setJumpWaves([]); // les tremplins sont désormais des rampes solides (C.ramps)
      }
      if (typeof W.setWhirlpools === 'function') W.setWhirlpools(C.whirlpools.map((w) => ({ x: w.x, z: w.z, radius: w.radius, depth: w.depth, spin: w.spin })));
      if (typeof W.setFoamSpots === 'function') W.setFoamSpots(foamSpots);
      if (typeof W.setFalls === 'function') W.setFalls(river ? river.waterFalls : []);
      if (typeof W.setColors === 'function') W.setColors(river ? RIVER_COLORS : slide ? LAKE_COLORS : isDeep() ? W.ABYSS_COLORS || ABYSS_FALLBACK : null);
      if (typeof W.setTube === 'function') W.setTube(tube);
      if (typeof W.setChopScale === 'function') W.setChopScale(C.level && typeof C.level.chop === 'number' ? C.level.chop : null);
      if (typeof W.setSwellScale === 'function' && C.level) W.setSwellScale(C.level.swell);
    } catch (e) {
      console.warn('[Course] TT.Water setters', e);
    }
    return true;
  }

  // ---------------------------------------------------------------------------
  // Accès défensif à TT.Scenery / TT.Items (+ replis géométriques simples)
  // ---------------------------------------------------------------------------
  function callOn(ns, name, args) {
    if (ns && typeof ns[name] === 'function') {
      try {
        return ns[name].apply(ns, args);
      } catch (e) {
        console.warn('[Course] ' + name + ' a échoué', e);
      }
    }
    return null;
  }
  function sc(name) { return callOn(TT.Scenery, name, Array.prototype.slice.call(arguments, 1)); }
  function mesh(geom, color, outline) {
    if (TT.toonMesh) return TT.toonMesh(geom, color, outline == null ? 0.04 : outline);
    return new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color }));
  }
  const P = TT.PALETTE || {};
  function noop() {}
  // objet animé normalisé : { group, update(t, speed), raw }
  function animated(obj, fallback) {
    if (obj && obj.isObject3D) return { group: obj, update: noop, raw: obj };
    if (obj && obj.group && obj.group.isObject3D) {
      return { group: obj.group, update: typeof obj.update === 'function' ? obj.update.bind(obj) : noop, raw: obj };
    }
    const f = fallback();
    f.raw = f;
    return f;
  }
  function object3D(obj, fallback) {
    if (obj && obj.isObject3D) return obj;
    if (obj && obj.group && obj.group.isObject3D) return obj.group;
    return fallback();
  }

  const BOAT_RADIUS = { sailboat: 2.6, rowboat: 1.8, catamaran: 3.2, duckPedalo: 1.8, flamingo: 1.6, unicorn: 1.6, pirateRaft: 2.8, canoe: 2.3, log: 2.1, croc: 2.6 };
  const BOAT_COLOR = { sailboat: 0xffffff, rowboat: 0xb5651d, catamaran: 0x2fc6d6, duckPedalo: 0xffd23f, flamingo: 0xff7fb0, unicorn: 0xf3d6ff, pirateRaft: 0x7a4a24, canoe: 0xe8442e, log: 0x8a5a32, croc: 0x5f8a3a };
  const BOAT_TYPES = ['sailboat', 'rowboat', 'catamaran', 'duckPedalo', 'flamingo', 'unicorn', 'pirateRaft'];

  const fallbacks = {
    island(radius) {
      const g = new THREE.Group();
      const m = mesh(new THREE.CylinderGeometry(radius * 0.55, radius, Math.max(4, radius * 0.4), 14), P.rockLight || 0xf4c3a8);
      m.position.y = Math.max(2, radius * 0.2) - 1;
      g.add(m);
      return g;
    },
    buoy(color) {
      const g = new THREE.Group();
      const m = mesh(new THREE.SphereGeometry(0.45, 12, 8), color);
      m.position.y = 0.2;
      g.add(m);
      return g;
    },
    arch(width) {
      const g = new THREE.Group();
      g.add(mesh(new THREE.TorusGeometry(width / 2, 0.8, 8, 24, PI), P.castleRoof || 0xe25b4a));
      return g;
    },
    vortex(radius) {
      const g = new THREE.Group();
      const m = mesh(new THREE.TorusGeometry(radius, 0.7, 8, 32), 0x9b5cff);
      m.position.y = radius;
      g.add(m);
      return { group: g, update(t) { m.rotation.z = t * 2; } };
    },
    shark() {
      const g = new THREE.Group();
      const m = mesh(new THREE.ConeGeometry(0.5, 1.2, 4), 0x6b7c93);
      m.position.y = 0.5;
      g.add(m);
      return { group: g, update: noop };
    },
    bonus() {
      const g = new THREE.Group();
      g.add(mesh(new THREE.SphereGeometry(0.9, 14, 10), P.gold || 0xf6c744));
      return { group: g, update: noop };
    },
    pickup(type) {
      const g = new THREE.Group();
      if (type === 'missile') {
        const b = mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.3, 10), 0xf0433a);
        b.rotation.z = PI / 2;
        const n = mesh(new THREE.ConeGeometry(0.28, 0.5, 10), 0xffffff);
        n.rotation.z = -PI / 2; n.position.x = 0.9;
        g.add(b, n);
      } else {
        const cap = mesh(new THREE.SphereGeometry(0.75, 14, 8, 0, PI * 2, 0, PI / 2), 0xf0433a);
        cap.position.y = 0.35;
        const stem = mesh(new THREE.CylinderGeometry(0.3, 0.35, 0.6, 10), 0xfff6ef);
        g.add(cap, stem);
      }
      return { group: g, update(t) { g.rotation.y = t * 1.6; } };
    },
    pontoon(width) {
      const g = new THREE.Group();
      const m = mesh(new THREE.BoxGeometry(width, 0.6, 3), P.sand || 0xffe2a8);
      m.position.y = 0.2;
      g.add(m);
      return g;
    },
    gate(index, hw) {
      const g = new THREE.Group();
      const mat = TT.toon ? TT.toon(0xffffff, { unique: true }) : new THREE.MeshLambertMaterial({ color: 0xffffff });
      for (const sx of [-1, 1]) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 7, 12), mat);
        p.position.set(sx * hw, 3.5, 0);
        g.add(p);
      }
      const ban = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 1.4, 0.3), mat);
      ban.position.y = 7;
      g.add(ban);
      return {
        group: g,
        setState(s) { mat.color.setHex(s === 'next' ? 0x3fe07a : s === 'passed' ? 0xb0b4bc : 0xffffff); },
      };
    },
    boat(type) {
      const g = new THREE.Group();
      const r = BOAT_RADIUS[type] || 2;
      const hull = mesh(new THREE.BoxGeometry(r * 0.9, 0.8, r * 1.8), BOAT_COLOR[type] || 0xffffff);
      hull.position.y = 0.2;
      g.add(hull);
      if (type === 'sailboat' || type === 'catamaran' || type === 'pirateRaft') {
        const mast = mesh(new THREE.CylinderGeometry(0.08, 0.08, 4, 6), 0x5a3a20);
        mast.position.y = 2.4;
        g.add(mast);
      }
      return { group: g, radius: r, update: noop };
    },
    boostPad() {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0xff9a2a });
      const m = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.25, 6.3), mat);
      g.add(m);
      return { group: g, update(t) { mat.color.setHSL(0.08, 1, 0.5 + 0.15 * Math.sin(t * 8)); }, halfSize: { x: 2.15, z: 3.15 } };
    },
  };

  // ---------------------------------------------------------------------------
  // Décors construits ici : arche rocheuse naturelle, phare
  // ---------------------------------------------------------------------------
  function rockify(geo, amp, seed) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = Math.sin(x * 0.53 + seed) * Math.cos(z * 0.61 - seed * 0.7) + Math.sin(y * 0.47 + x * 0.21 + seed * 1.3);
      const k = 1 + amp * n * 0.5;
      p.setXYZ(i, x * (1 + (k - 1) * 0.3), y * k, z * k);
    }
    geo.computeVertexNormals();
    return geo;
  }
  function buildRockArch(halfSpan, seed) {
    const g = new THREE.Group();
    g.name = 'rockArch';
    const tube = 3.4;
    const arc = rockify(new THREE.TorusGeometry(halfSpan, tube, 10, 30, PI), 0.18, seed);
    g.add(mesh(arc, P.rockLight || 0xf4c3a8, 0.12));
    for (const sx of [-1, 1]) {
      const base = rockify(new THREE.CylinderGeometry(tube * 1.15, tube * 1.9, 7, 10, 2), 0.2, seed + sx);
      const m = mesh(base, P.rockShade || 0xc98378, 0.1);
      m.position.set(sx * halfSpan, 1.5, 0);
      g.add(m);
      const tuft = mesh(new THREE.ConeGeometry(2.2, 2.6, 6), P.leaf || 0x3fbf6a, 0.06);
      tuft.position.set(sx * halfSpan * 0.35, halfSpan + tube * 0.75, 0);
      g.add(tuft);
    }
    return { group: g, pillarR: tube * 1.9 };
  }
  function buildLighthouse() {
    const g = new THREE.Group();
    g.name = 'lighthouse';
    const H = 2.4;
    for (let k = 0; k < 5; k++) {
      const r0 = 2.3 - k * 0.18, r1 = 2.3 - (k + 1) * 0.18;
      const m = mesh(new THREE.CylinderGeometry(r1, r0, H, 16), k % 2 ? (P.buoyRed || 0xf0433a) : 0xfff6ef, 0.06);
      m.position.y = H * (k + 0.5);
      g.add(m);
    }
    const top = H * 5;
    const gal = mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.35, 16), 0x3b2f6b, 0.04);
    gal.position.y = top + 0.2;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 1.5, 12), new THREE.MeshBasicMaterial({ color: 0xfff3a0 }));
    lamp.position.y = top + 1.1;
    const roof = mesh(new THREE.ConeGeometry(1.5, 1.8, 12), P.castleRoof || 0xe25b4a, 0.05);
    roof.position.y = top + 2.75;
    g.add(gal, lamp, roof);
    const _beamP = new THREE.Vector3();
    const beams = new THREE.Group();
    beams.position.y = top + 1.1;
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const bg = new THREE.ConeGeometry(4, 46, 16, 1, true);
    bg.translate(0, -23, 0);
    bg.rotateZ(PI / 2); // apex à l'origine, cône le long de +X
    for (const sgn of [0, 1]) {
      const b = new THREE.Mesh(bg, beamMat);
      b.rotation.y = sgn * PI;
      b.rotation.z = -0.05;
      // près de la caméra le cône additif couvre l'écran (grand quad blanc) : on l'efface en dessous de ~45 m
      b.onBeforeRender = (rr, sc2, cam) => {
        b.getWorldPosition(_beamP);
        const d = _beamP.distanceTo(cam.position);
        const k = Math.min(1, Math.max(0, (d - 45) / 50));
        beamMat.opacity = 0.22 * k * k * (3 - 2 * k);
      };
      beams.add(b);
    }
    g.add(beams);
    return { group: g, update(t) { beams.rotation.y = t * 0.9; } };
  }

  // ---------------------------------------------------------------------------
  // Champs de bouées instanciés
  // ---------------------------------------------------------------------------
  function makeBuoyField(color, count, root) {
    const f = sc('createBuoyField', count, color); // scenery : createBuoyField(count, colors)
    if (f) {
      const obj = f.isObject3D ? f : f.group || f.mesh;
      const target = typeof f.setMatrixAt === 'function' ? f : obj && typeof obj.setMatrixAt === 'function' ? obj : null;
      if (obj && obj.isObject3D && target) {
        obj.frustumCulled = false;
        root.add(obj);
        return {
          set(i, m) { target.setMatrixAt(i, m); },
          commit() {
            if (target.instanceMatrix) target.instanceMatrix.needsUpdate = true;
            if (typeof f.commit === 'function') f.commit();
          },
        };
      }
    }
    const tpl = object3D(sc('createBuoy', color), () => fallbacks.buoy(color));
    tpl.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(tpl.matrixWorld).invert();
    const parts = [];
    let ok = true;
    tpl.traverse((o) => {
      if (!o.visible) return;
      if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry && o.material) {
        const im = new THREE.InstancedMesh(o.geometry, o.material, count);
        im.frustumCulled = false;
        im.renderOrder = o.renderOrder;
        parts.push({ im, local: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld) });
      } else if (o.isSprite || o.isLine || o.isPoints || o.isInstancedMesh || o.isSkinnedMesh) {
        ok = false;
      }
    });
    if (ok && parts.length) {
      for (let k = 0; k < parts.length; k++) root.add(parts[k].im);
      const tm = new THREE.Matrix4();
      return {
        set(i, m) {
          for (let k = 0; k < parts.length; k++) {
            tm.multiplyMatrices(m, parts[k].local);
            parts[k].im.setMatrixAt(i, tm);
          }
        },
        commit() { for (let k = 0; k < parts.length; k++) parts[k].im.instanceMatrix.needsUpdate = true; },
      };
    }
    for (let k = 0; k < parts.length; k++) parts[k].im.dispose();
    const objs = [];
    for (let i = 0; i < count; i++) {
      const o = i === 0 ? tpl : tpl.clone();
      root.add(o);
      objs.push(o);
    }
    return { set(i, m) { m.decompose(objs[i].position, objs[i].quaternion, objs[i].scale); }, commit: noop };
  }

  // ---------------------------------------------------------------------------
  // Etat runtime du niveau
  // ---------------------------------------------------------------------------
  let fieldRed = null, fieldYellow = null;
  let vortex = null;
  let extras = null;
  let vortexS = 0;
  const sharkRT = [];    // requins
  const pickRT = [];     // pickups
  const padRT = [];      // boost pads
  const rampRT = [];     // tremplins solides { pub, phys, sy, y, vy, pitch, roll, padIdx }
  let rampField = null;  // TT.Scenery.createRampField (InstancedMesh)
  let padOnRamp = 0;
  const boatRT = [];     // bateaux
  const gateRT = [];     // portes (modèle + état d'affichage)
  const decorRT = [];    // { update(t) } (phare…)
  const pillarList = []; // piliers de portes (collision douce) { x, z }
  const racerState = new Map();
  let playerGateShown = -2;

  // ---------------------------------------------------------------------------
  // Placement : résolution des définitions et zones interdites
  // ---------------------------------------------------------------------------
  const _w = new V3(), _t = new V3(), _pr = { s: 0, lateral: 0, index: 0, tangent: new V3(), onCourse: true };
  function defS(d) {
    if (d.s != null) return d.s;
    if (d.tubeIn != null) return ABYSS_TUBES[d.tubeIn].s0 + (d.ds || 0);
    if (d.tubeOut != null) return ABYSS_TUBES[d.tubeOut].s1 + (d.ds || 0);
    if (d.tubeMid != null) return 0.5 * (ABYSS_TUBES[d.tubeMid].s0 + ABYSS_TUBES[d.tubeMid].s1) + (d.du || 0);
    if (d.seg != null) return segStartS[d.seg] + (d.u == null ? 0.5 : d.u) * segLenS[d.seg];
    if (d.f != null) return d.f * C.finishS;
    if (d.fromFinish != null) return C.finishS + d.fromFinish;
    const a = d.anchor || d.at;
    _w.set(a[0] * worldScale, 0, a[1] * worldScale);
    return C.progress(_w, undefined, _pr).s;
  }
  function isWorld(d) { return d.at && d.seg == null && d.f == null && d.fromFinish == null && !d.anchor; }
  function resolve(d, out) {
    if (isWorld(d)) return out.set(d.at[0] * worldScale, 0, d.at[1] * worldScale);
    return trackToWorld(defS(d), d.lat || 0, out);
  }
  function maxCurv(s, half) {
    let m = 0;
    for (let o = -half; o <= half; o += 2) m = Math.max(m, Math.abs(C.curvatureAt(s + o)));
    return m;
  }
  function latOf(x, z) { _w.set(x, 0, z); return C.progress(_w, undefined, _pr); }

  // intervalles d'abscisses occupés sur la piste : { a, b, kind }
  let sZones = [];
  // disques occupés (îles, tourbillons, bateaux, piliers…) : { x, z, r, kind }
  let discs = [];
  function sFree(s, margin, kinds) {
    if (s < 60 || s > C.finishS - 25) return false;
    for (let i = 0; i < sZones.length; i++) {
      const zn = sZones[i];
      if (kinds && zn.kind !== 'fall' && kinds.indexOf(zn.kind) < 0) continue;
      if (s > zn.a - margin && s < zn.b + margin) return false;
    }
    return true;
  }
  function discFree(x, z, r, kinds) {
    for (let i = 0; i < discs.length; i++) {
      const d = discs[i];
      if (kinds && kinds.indexOf(d.kind) < 0) continue;
      const dx = x - d.x, dz = z - d.z;
      if (dx * dx + dz * dz < (r + d.r) * (r + d.r)) return false;
    }
    return true;
  }
  // décale s (±maxShift) jusqu'à trouver une place libre
  function slideS(s, margin, kinds, maxShift) {
    if (sFree(s, margin, kinds)) return s;
    for (let o = 4; o <= (maxShift || 40); o += 4) {
      if (sFree(s + o, margin, kinds)) return s + o;
      if (sFree(s - o, margin, kinds)) return s - o;
    }
    return null;
  }
  function straights(minLen) {
    const out = [];
    let a = null;
    for (let s = 0; s <= C.finishS; s += 4) {
      const ok = Math.abs(C.curvatureAt(s)) < 0.003;
      if (ok && a === null) a = s;
      if ((!ok || s + 4 > C.finishS) && a !== null) {
        if (s - a >= minLen) out.push([a, s]);
        a = null;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Tremplins solides : objets physiques (TT.Physics.setRamps) + rendu instancié, tangage sur la houle
  // ---------------------------------------------------------------------------
  function newPhysRamp(rp) {
    const sy = rp.lipHeight / RAMP.lip;
    return {
      ox: rp.x, oy: 0, oz: rp.z, rx: -rp.dirZ, ry: 0, rz: rp.dirX, ux: 0, uy: 1, uz: 0, ax: rp.dirX, ay: 0, az: rp.dirZ,
      L: RAMP.L, hw: RAMP.hw, lip: RAMP.lip * sy, toe: RAMP.toe * sy, c1: RAMP.c1, c2: RAMP.c2, vy: 0,
      cx: rp.x + rp.dirX * RAMP.L * 0.5, cz: rp.z + rp.dirZ * RAMP.L * 0.5, br: Math.hypot(RAMP.L * 0.5, RAMP.hw) + 4,
    };
  }
  function buildRamps(root) {
    padOnRamp = 0;
    const list = [];
    let nPad = 0;
    for (const rp of C.ramps) {
      rp.phys = newPhysRamp(rp);
      const rt = { pub: rp, phys: rp.phys, sy: rp.lipHeight / RAMP.lip, y: 0, vy: 0, pitch: 0, roll: 0, padIdx: -1 };
      rp.rt = rt;
      rampRT.push(rt);
      list.push(rp.phys);
      if (rp.hasPad) nPad++;
    }
    if (TT.Physics && TT.Physics.setRamps) TT.Physics.setRamps(list);
    if (!rampRT.length) return;
    const f = sc('createRampField', rampRT.length, nPad, RAMP);
    if (f && f.group) { rampField = f; root.add(f.group); }
  }
  const _ra = new V3(), _rr = new V3(), _ru = new V3(), _rb = new V3(), _rm = new THREE.Matrix4();
  // pose flottante : hauteur moyenne de l'eau (amortie, rampe lourde), léger tangage/roulis
  function updateRamps(dt, time, snap) {
    for (let i = 0; i < rampRT.length; i++) {
      const rt = rampRT[i], rp = rt.pub, ph = rt.phys;
      const dx = rp.dirX, dz = rp.dirZ, L = RAMP.L, hw = RAMP.hw;
      let yT, pT, rT;
      if (slide) {
        // toboggan : tremplin fixe, posé sur la pente (et le relevé) du canal
        const hT = slide.yAt(rp.s), hL = slide.yAt(rp.s + L);
        yT = hT; pT = (hL - hT) / L; rT = -slide.tbAt(rp.s + L * 0.5) * 0;
        snap = true;
      } else {
        const hT = sampleWater(rp.x, rp.z).height;
        const hL = sampleWater(rp.x + dx * L, rp.z + dz * L).height;
        const mx = rp.x + dx * L * 0.5, mz = rp.z + dz * L * 0.5;
        const hR = sampleWater(mx - dz * hw, mz + dx * hw).height;
        const hG = sampleWater(mx + dz * hw, mz - dx * hw).height;
        const yB = river ? baseLevel(mx, mz) : 0;
        yT = yB + 0.55 * ((hT + hL + hR + hG) * 0.25 - yB);
        pT = TT.clamp((0.35 * (hL - hT)) / L, -0.04, 0.04);
        rT = TT.clamp((0.35 * (hG - hR)) / (2 * hw), -0.04, 0.04);
      }
      const y0 = rt.y;
      if (snap) { rt.y = yT; rt.pitch = pT; rt.roll = rT; rt.vy = 0; }
      else if (dt > 0) {
        rt.y = TT.damp(rt.y, yT, 2.5, dt);
        rt.pitch = TT.damp(rt.pitch, pT, 2.5, dt);
        rt.roll = TT.damp(rt.roll, rT, 2.5, dt);
        rt.vy = (rt.y - y0) / dt;
      }
      // axes : montée a (tangente + tangage), droite r (+ roulis), haut u
      _ra.set(dx, rt.pitch, dz).normalize();
      _rr.set(-dz, -rt.roll, dx);
      _ru.crossVectors(_rr, _ra).normalize();          // u = r × a  (repère direct r, u, −a)
      _rr.crossVectors(_ra, _ru).normalize();          // r = a × u
      ph.ox = rp.x; ph.oy = rt.y; ph.oz = rp.z;
      ph.rx = _rr.x; ph.ry = _rr.y; ph.rz = _rr.z;
      ph.ux = _ru.x; ph.uy = _ru.y; ph.uz = _ru.z;
      ph.ax = _ra.x; ph.ay = _ra.y; ph.az = _ra.z;
      ph.vy = rt.vy;
      rp.position.set(rp.x, rt.y, rp.z);
      if (rampField) {
        const sy = rt.sy;
        _rb.copy(_ra).negate(); // local +Z = arrière
        _rm.set(
          _rr.x, _ru.x * sy, _rb.x, rp.x,
          _rr.y, _ru.y * sy, _rb.y, rt.y,
          _rr.z, _ru.z * sy, _rb.z, rp.z,
          0, 0, 0, 1);
        rampField.setRamp(i, _rm);
        if (rt.padIdx >= 0) rampField.setPad(rt.padIdx, _rm);
      }
    }
    if (rampField) rampField.update(time);
  }
  // coordonnées d'un point dans le repère d'un tremplin → out { l, u, y } ; renvoie la hauteur du pont en u
  function rampLocal(ph, x, y, z, out) {
    const ex = x - ph.ox, ey = y - ph.oy, ez = z - ph.oz;
    out.l = ex * ph.rx + ey * ph.ry + ez * ph.rz;
    out.u = ex * ph.ax + ey * ph.ay + ez * ph.az;
    out.y = ex * ph.ux + ey * ph.uy + ez * ph.uz;
    return TT.Physics && TT.Physics.rampHeight ? TT.Physics.rampHeight(ph, out.u) : 0;
  }
  const _rl = { l: 0, u: 0, y: 0 };


  // ---------------------------------------------------------------------------
  // Rivière (niveau 6) : largeur variable, lac en amont / crique en aval (cercles qui ferment le décor),
  // chutes (TT.Water.setFalls), berges solides (TT.Physics.setBanks), lit, courant, décor TT.Riverside / TT.Falls.
  // ---------------------------------------------------------------------------
  const RIVER_BANK_OUT = 1.8; // la ligne de rive passée à riverside.js est 1,8 m au-delà du bord d'eau visible
  const BANK_MARGIN = 1.3;    // le centre du ski reste à ≥ 1,3 m du bord d'eau visible
  const RIVER_COLORS = { deep: 0x0a6670, mid: 0x15978e, shallow: 0x56d0b8, underwater: 0x0d7872, underFog: 0x1a8a80, underBg: 0x0b6862 };
  let river = null;
  function riverHW(s) {
    const R = river;
    if (!R) return HALF;
    const f = (s - R.sA) / R.step;
    if (!(f > 0) || f >= R.n - 1) return 0;
    const i = f | 0, u = f - i;
    return R.HW[i] + (R.HW[i + 1] - R.HW[i]) * u;
  }
  function riverDHW(s) { return (riverHW(s + 1) - riverHW(s - 1)) * 0.5; }
  C.halfWidthAt = function (s) { return river ? riverHW(s) : tube ? laneHW(s) || HALF : slide ? (s < slide.sExit ? slide.hwAt(s) : 60) : HALF; };
  C.isRiver = function () { return !!river; };
  C.riverInfo = function () { return river; }; // tests / outillage (lecture)

  function setupRiver(def) {
    const falls = [];
    for (const d of def.falls || []) {
      const sF = defS(d);
      const Pf = C.pointAt(sF, new V3()), Tf = C.tangentAt(sF, new V3());
      falls.push({ s: sF, x: Pf.x, z: Pf.z, dirX: Tf.x, dirZ: Tf.z, drop: d.drop, bow: d.bow || 0, hw: d.hw });
    }
    const lake = def.lake, cove = def.cove;
    const sA = lake.center - lake.radius, sC = C.finishS + cove.after, sB = sC + cove.radius;
    const step = 1, n = Math.ceil((sB - sA) / step) + 1;
    const HW = new Float32Array(n);
    const kf = def.hw;
    const base = (sv) => {
      const f = sv / C.finishS;
      if (f <= kf[0][0]) return kf[0][1];
      for (let i = 1; i < kf.length; i++) {
        if (f <= kf[i][0]) {
          const a = kf[i - 1], b = kf[i], u = (f - a[0]) / (b[0] - a[0]);
          return a[1] + (b[1] - a[1]) * (0.5 - 0.5 * Math.cos(PI * u));
        }
      }
      return kf[kf.length - 1][1];
    };
    const smax = (a, b) => { const k = 16 * Math.min(1, Math.max(a, b) / 40); return 0.5 * (a + b + Math.sqrt((a - b) * (a - b) + k * k)); };
    for (let i = 0; i < n; i++) {
      const sv = sA + i * step;
      let h = base(TT.clamp(sv, 0, C.finishS));
      for (const F of falls) h += (F.hw - h) * (1 - TT.smoothstep(70, 130, Math.abs(sv - F.s)));
      h *= TT.smoothstep(-90, -40, sv) * (1 - TT.smoothstep(C.finishS + 100, C.finishS + 160, sv));
      const dl = sv - lake.center, dc = sv - sC;
      const hl = dl * dl < lake.radius * lake.radius ? Math.sqrt(lake.radius * lake.radius - dl * dl) : 0;
      const hc = dc * dc < cove.radius * cove.radius ? Math.sqrt(cove.radius * cove.radius - dc * dc) : 0;
      HW[i] = smax(h, Math.max(hl, hc));
    }
    HW[0] = 0; HW[n - 1] = 0;
    river = { def, falls, lake, cove, sA, sB, sC, step, n, HW, rs: null, fallsFx: null, bed: null, crocs: [], dinoObs: 0 };
    // chutes pour water.js : la crête déborde de 6 m dans les berges rocheuses
    river.waterFalls = falls.map((F) => ({ x: F.x, z: F.z, dirX: F.dirX, dirZ: F.dirZ, halfWidth: F.hw + 6, bow: F.bow, drop: F.drop }));
    if (TT.Water && TT.Water.setFalls) TT.Water.setFalls(river.waterFalls);
    for (let k = 0; k < falls.length; k++) {
      const wf = TT.Water && TT.Water.falls && TT.Water.falls[k];
      falls[k].yTop = wf ? wf.yTop : 0;
      falls[k].yBottom = wf ? wf.yBottom : -falls[k].drop;
      falls[k].sCrest = falls[k].s - falls[k].bow; // abscisse du milieu de la crête
    }
    return river;
  }
  function baseLevel(x, z) { return TT.Water && TT.Water.baseLevel ? TT.Water.baseLevel(x, z) : 0; }

  // ligne de rive (côté +1 = droite, −1 = gauche), dans le sens de la course, calottes en arc de cercle
  function bankLine(side) {
    const R = river, out = RIVER_BANK_OUT, pts = [];
    const P0 = new V3(), T0 = new V3();
    const pushArc = (sc, rad, fwd, a0, a1, n) => {
      C.pointAt(sc, P0);
      C.tangentAt(fwd > 0 ? C.totalLength : 0, T0);
      const rx = -T0.z, rz = T0.x;
      for (let k = 0; k <= n; k++) {
        const a = a0 + ((a1 - a0) * k) / n;
        const c = Math.cos(a) * fwd, sn = Math.sin(a) * side;
        pts.push({ x: P0.x + (T0.x * c + rx * sn) * rad, z: P0.z + (T0.z * c + rz * sn) * rad });
      }
    };
    const s1 = -95, s2 = C.finishS + 165;
    const aL = Math.acos(TT.clamp((R.lake.center - s1) / R.lake.radius, -1, 1)); // angle du raccord (0 = pointe)
    pushArc(R.lake.center, R.lake.radius + out, -1, -0.21, aL, 36);
    for (let sv = s1 + 3; sv < s2 - 1; sv += 3) {
      C.pointAt(sv, P0);
      C.tangentAt(sv, T0);
      const h = riverHW(sv) + out;
      pts.push({ x: P0.x - T0.z * h * side, z: P0.z + T0.x * h * side });
    }
    const aC = Math.acos(TT.clamp((s2 - R.sC) / R.cove.radius, -1, 1));
    pushArc(R.sC, R.cove.radius + out, 1, aC, -0.21, 36);
    return pts;
  }

  // profondeur du lit sous le niveau local : plus creux au milieu et dans les bassins au pied des chutes
  function bedDepth(sv, lat) {
    const hw = Math.max(4, riverHW(sv));
    const q = Math.min(1, Math.abs(lat) / hw);
    let d = 3.0 + 2.2 * (1 - q * q);
    const F = river.falls;
    for (let k = 0; k < F.length; k++) {
      const u = sv - F[k].s;
      if (u > -F[k].bow - 4 && u < 70) d += 3.4 * TT.smoothstep(-F[k].bow - 4, 3, u) * (1 - TT.smoothstep(28, 70, u));
    }
    return d;
  }
  const _bedPr = { s: 0, lateral: 0, index: 0, tangent: new V3(), onCourse: true };
  const _bw = new V3();
  C.riverBedY = function (x, z) {
    if (!river) return null;
    _bw.set(x, 0, z);
    const pr = C.progress(_bw, _bedPr);
    return baseLevel(x, z) - bedDepth(pr.s, pr.lateral);
  };

  // lit de la rivière : ruban berge à berge (sous le lit de riverside.js près des rives)
  function buildRiverBed(root) {
    const R = river, NJ = 26, ds = 4;
    const s0 = R.sA + 1, s1 = R.sB - 1, NI = Math.ceil((s1 - s0) / ds) + 1;
    const pos = new Float32Array(NI * (NJ + 1) * 3), col = new Float32Array(NI * (NJ + 1) * 3), idx = [];
    const P0 = new V3(), T0 = new V3(), c = new THREE.Color(), cSand = new THREE.Color(0xd2bb84), cGreen = new THREE.Color(0x7fa860),
      cPeb = new THREE.Color(0xa88e6a), cDeep = new THREE.Color(0x5f8a72);
    const nz = (x, z) => Math.sin(x * 0.21 + Math.sin(z * 0.13) * 2) * Math.cos(z * 0.17 - x * 0.05);
    for (let i = 0; i < NI; i++) {
      const sv = Math.min(s1, s0 + i * ds);
      C.pointAt(sv, P0);
      C.tangentAt(sv, T0);
      const hw = riverHW(sv) + 1.5;
      for (let j = 0; j <= NJ; j++) {
        const lat = -hw + (2 * hw * j) / NJ;
        const x = P0.x - T0.z * lat, z = P0.z + T0.x * lat;
        const k = (i * (NJ + 1) + j) * 3;
        pos[k] = x; pos[k + 2] = z;
        pos[k + 1] = baseLevel(x, z) - bedDepth(sv, lat) + 0.25 * nz(x * 1.7, z * 1.7);
        const n1 = nz(x, z), n2 = nz(z * 0.7 + 13, x * 0.7 - 7);
        c.copy(cSand).lerp(cGreen, TT.smoothstep(0.2, 0.7, n1) * 0.8).lerp(cPeb, TT.smoothstep(0.3, 0.8, n2) * 0.6);
        c.lerp(cDeep, 0.35 * (1 - Math.min(1, Math.abs(lat) / hw)));
        col[k] = c.r * 0.6; col[k + 1] = c.g * 0.6; col[k + 2] = c.b * 0.6;
        if (i > 0 && j > 0) {
          const a = (i - 1) * (NJ + 1) + j - 1, b = a + 1, d = i * (NJ + 1) + j - 1, e = d + 1;
          idx.push(a, d, b, b, d, e);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, TT.toon ? TT.toon(0xffffff, { vertexColors: true, unique: true }) : new THREE.MeshLambertMaterial({ vertexColors: true }));
    m.name = 'riverBed';
    m.renderOrder = -60;
    root.add(m);
    return m;
  }

  // contact berge : out = { nx, nz (normale vers l'eau), pen (m) } ; prog = objet progress propre à l'appelant
  C.bankContact = function (pos, prog, out, margin) {
    if (tube && pos) return tubeContact(pos, out, margin);
    if (slide && pos) return slide.contact(pos, out, margin == null ? undefined : margin, pos.y);
    if (!river || !pos) return false;
    const pr = C.progress(pos, prog);
    const sv = pr.s, lat = pr.lateral;
    const hw = riverHW(sv) - (margin == null ? BANK_MARGIN : margin);
    const g = (lat < 0 ? -lat : lat) - hw;
    if (g < -0.35) return false;
    const sg = lat >= 0 ? 1 : -1;
    const tx = pr.tangent.x, tz = pr.tangent.z;
    const dh = TT.clamp(riverDHW(sv), -40, 40);
    const gx = -tz * sg - dh * tx, gz = tx * sg - dh * tz;
    const gl = Math.sqrt(gx * gx + gz * gz) || 1;
    out.nx = -gx / gl;
    out.nz = -gz / gl;
    out.pen = g / gl;
    return true;
  };
  function skiBank(ski, out) {
    const pr = ski._bankPr || (ski._bankPr = { s: 0, lateral: 0, index: 0, tangent: new V3(), onCourse: true });
    return C.bankContact(ski.position, pr, out, ski.bankPad > 0 ? BANK_MARGIN + ski.bankPad : undefined); // bankPad : corps plus large (tortue)
  }

  // courant vers l'aval (m/s²) : léger partout, plus fort avant les chutes
  function currentAcc(sv) {
    let a = 0.22;
    const F = river.falls;
    for (let k = 0; k < F.length; k++) {
      const sc = F[k].sCrest;
      if (sv > sc - 150 && sv < sc + 2) a += 1.1 * TT.smoothstep(sc - 150, sc - 5, sv);
      else if (sv >= sc + 2 && sv < F[k].s + 60) a += 0.35;
    }
    return a;
  }
  C.currentAt = function (pos, prog, out) {
    out.set(0, 0, 0);
    if (tube && pos) { // tube : courant de l'eau (m/s) ; en mer : rien
      if (tube.locate(pos.x, pos.y, pos.z, _tl)) {
        sampleWater(pos.x, pos.z, pos.y);
        out.set(ws.velocity.x, 0, ws.velocity.z);
      }
      return out;
    }
    if (slide && pos) { slide.flowVel(pos, out); out.y = 0; return out; } // toboggan : vitesse de l'eau (m/s)
    if (!river) return out;
    const pr = C.progress(pos, prog);
    const a = currentAcc(pr.s) * 1.6; // vitesse de dérive approx. (m/s) pour un nageur / objet passif
    return out.set(pr.tangent.x * a, 0, pr.tangent.z * a);
  };

  // décor des berges (dinosaures, forêt, foule) + chutes 3D
  function buildRiverDecor(root) {
    const R = river;
    const touch = TT.isTouch && TT.isTouch();
    if (TT.Riverside && TT.Riverside.build) {
      try {
        R.rs = TT.Riverside.build(root, {
          left: bankLine(-1), right: bankLine(1),
          waterY: (x, z) => baseLevel(x, z),
          falls: R.falls.map((F) => ({ x: F.x, z: F.z, dirX: F.dirX, dirZ: F.dirZ, width: 2 * F.hw, drop: F.drop })),
          seed: R.def.seed % 97, quality: touch ? 'low' : 'high', density: touch ? 0.85 : 0.8, dinoScale: 1.7,
        });
      } catch (e) {
        console.warn('[Course] Riverside.build a échoué', e);
        R.rs = null;
      }
    }
    if (TT.Falls && TT.Falls.build) {
      try {
        R.fallsFx = TT.Falls.build(root, { falls: TT.Water && TT.Water.falls ? TT.Water.falls : [], quality: touch ? 'low' : 'high', seed: 3 });
      } catch (e) {
        console.warn('[Course] Falls.build a échoué', e);
        R.fallsFx = null;
      }
    }
    // dinosaures les pieds dans l'eau (diplodocus, spinosaure, crocodiles) : obstacles doux pour les skis
    if (R.rs && R.rs.dinos) {
      for (const d of R.rs.dinos) {
        const p = d.root.position;
        latOf(p.x, p.z);
        const hw = riverHW(_pr.s);
        if (Math.abs(_pr.lateral) > hw + 0.5) continue;
        const len = (d.def && d.def.len) || 4, sc = d.sc || 1;
        const r = TT.clamp(len * sc * 0.16, 1.2, 4.5);
        C.obstacles.push({ x: p.x, z: p.z, r, kind: 'dino' });
        R.dinoObs++;
      }
    }
  }
  function disposeRiver() {
    if (!river) return;
    try { if (river.rs) river.rs.dispose(); } catch (e) { console.warn('[Course] Riverside.dispose', e); }
    try { if (river.fallsFx) river.fallsFx.dispose(); } catch (e) { console.warn('[Course] Falls.dispose', e); }
    for (const c of river.crocs) { try { c.dispose(); } catch (e) {} }
    river = null;
  }

  // ---------------------------------------------------------------------------
  // Toboggan (niveau 7) : TT.Slide (tracé 3D, surface d'eau, parois, rendu) + TT.Space (décor)
  // ---------------------------------------------------------------------------
  const LAKE_COLORS = { deep: 0x1060b8, mid: 0x1f9fd6, shallow: 0x56dcd2, underwater: 0x146e9a, underFog: 0x1d7fa4, underBg: 0x0f5f86 };
  let slide = null;   // objet TT.Slide
  let space = null;   // handle TT.Space
  let slideScene = null;
  C.isSlide = function () { return !!slide; };
  C.slideInfo = function () { return slide; };
  C.space = null;
  C.lights = null; // { sun, hemi, ambient } (posé par main.js) : pilotées par TT.Space sur le toboggan
  function findLights(scene) {
    if (C.lights && C.lights.sun) return C.lights;
    const L = { sun: null, hemi: null, ambient: null };
    if (scene) for (const o of scene.children) {
      if (o.isDirectionalLight && !L.sun) L.sun = o;
      else if (o.isHemisphereLight && !L.hemi) L.hemi = o;
      else if (o.isAmbientLight && !L.ambient) L.ambient = o;
    }
    return L;
  }
  function setupSlide(def) {
    slide = TT.Slide.create(def.slide, { yEnd: 0 });
    // tags → définitions de placement (abscisses directes)
    def.jumps = []; def.pads = []; def.rows = []; def.obst = [];
    const rowTypes = [ROW_A, ROW_B, ROW_C];
    let nr = 0;
    for (const t of slide.tags) {
      if (t.kind === 'ramp') def.jumps.push({ s: t.s, amp: 2.0, length: 18, width: 10, pad: !!t.pad });
      else if (t.kind === 'pad') def.pads.push({ s: t.s, lat: t.lat || 0 });
      else if (t.kind === 'row') def.rows.push({ s: t.s, types: rowTypes[nr++ % 3] });
      else if (t.kind === 'obst') def.obst.push({ s: t.s });
    }
    return slide;
  }
  function buildSlideDecor(scene, root, def) {
    const touch = TT.isTouch && TT.isTouch();
    if (TT.Space && TT.Space.build && scene) {
      try {
        space = TT.Space.build(scene, { path: slide.path3D(4), seed: 3, quality: touch ? 'low' : 'high', lights: findLights(scene), lake: false, lakeRadius: 430 });
      } catch (e) {
        console.warn('[Course] Space.build a échoué', e);
        space = null;
      }
    }
    C.space = space;
    try {
      slide.build(root, {
        quality: touch ? 'low' : 'high',
        groundAt: space && space.groundAt ? (x, z) => space.groundAt(x, z) : null,
        spaceY: space && space.clouds ? space.clouds.base : 300,
      });
    } catch (e) {
      console.warn('[Course] Slide.build a échoué', e);
    }
  }
  function disposeSlide() {
    if (!slide) return;
    if (TT.Water && TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(null);
    try { if (space) space.dispose(); } catch (e) { console.warn('[Course] Space.dispose', e); }
    try { slide.dispose(); } catch (e) { console.warn('[Course] Slide.dispose', e); }
    const W = TT.Water;
    if (W && W.mesh) W.mesh.visible = true;
    if (W && W.backdrop) W.backdrop.visible = true;
    space = null; C.space = null;
    slide = null;
  }
  // après la caméra (main.js) : décor spatial (fog, lumières, phases), eau de mer masquée dans l'espace
  const _sv = new V3();
  C.postCamera = function (dt, time, camera, racers) {
    if (reWorld && camera) {
      try { reWorld.postCamera(dt, time, camera, racers || EMPTY_R); } catch (e) { console.warn('[Course] Re.postCamera', e); }
    }
    if (tube && camera) {
      try { if (tube.update) tube.update(dt, time, camera, racers || EMPTY_R); } catch (e) { console.warn('[Course] Tube.update', e); }
      if (deepLife && deepLife.update) {
        try { deepLife.update(dt, time, camera, C.focusPos); } catch (e) { console.warn('[Course] DeepLife.update', e); }
      }
      cullAbyss(camera.position);
      return;
    }
    if (!slide || !camera) return;
    slide.update(dt, time, camera);
    const W = TT.Water;
    const low = camera.position.y < 260;
    if (W && W.mesh && W.mesh.visible !== low) W.mesh.visible = low;
    if (W && W.backdrop && W.backdrop.visible !== low) W.backdrop.visible = low;
    // objets lointains masqués (le toboggan se voit de très loin : on économise les draw calls)
    const cp = camera.position, FAR2 = 420 * 420;
    for (let i = 0; i < pickRT.length; i++) {
      const b = pickRT[i], g = b.obj.group;
      if (g.visible) { const dx = b.x - cp.x, dy = b.pub.position.y - cp.y, dz = b.z - cp.z; if (dx * dx + dy * dy + dz * dz > FAR2) g.visible = false; }
    }
    for (let i = 0; i < boatRT.length; i++) {
      const b = boatRT[i], g = b.obj.group, q = b.pub.position;
      const dx = q.x - cp.x, dy = q.y - cp.y, dz = q.z - cp.z;
      g.visible = dx * dx + dy * dy + dz * dz < FAR2;
    }
    for (let i = 0; i < padRT.length; i++) {
      const p = padRT[i];
      if (!p.obj) continue;
      const q = p.pub.position, dx = q.x - cp.x, dy = q.y - cp.y, dz = q.z - cp.z;
      p.obj.group.visible = dx * dx + dy * dy + dz * dz < FAR2;
    }
    if (space) {
      try { space.update(dt, time, camera, racers || EMPTY_R); } catch (e) { console.warn('[Course] Space.update', e); space = null; C.space = null; }
    }
  };
  // obstacles doux du toboggan (météorites en mousse, ballons-planètes) : gérés comme des bateaux (cercle lent)
  function buildSlideObstacles(root, def, rng) {
    let k = 0;
    for (const d of def.obst || []) {
      const type = k++ % 2 ? 'planetBalloon' : 'foamMeteor';
      const lat = (rng() < 0.5 ? -1 : 1) * (1.5 + rng() * 4);
      const hw = slide.hwAt(d.s);
      const P2 = trackToWorld(d.s, TT.clamp(lat, -(hw - 9), hw - 9), new V3()); // loin des parois : jamais coincé entre les deux
      const obj = TT.Slide.createObstacle(type);
      root.add(obj.group);
      obj.group.rotation.order = 'YXZ';
      C.tangentAt(d.s, _t);
      const pub = { position: new V3(P2.x, slide.yAt(d.s), P2.z), radius: obj.radius, type, velocity: new V3(), mode: 'circle' };
      boatRT.push({
        pub, obj, mode: 'circle', bx: P2.x, bz: P2.z, rx: 0, rz: 0, R: 2.5, span: 0, speed: 0.8 + rng() * 0.6,
        phase: rng() * PI * 2, dirSign: rng() < 0.5 ? -1 : 1, heading0: Math.atan2(-_t.x, -_t.z), yaw: 0, flatK: 1,
        ox: 0, oz: 0, vx: 0, vz: 0, spin: 0, spinV: 0, rock: 0, rockV: 0, yh: pub.position.y,
      });
      C.boats.push(pub);
    }
  }

  // ---------------------------------------------------------------------------
  // Tubes sous-marins (niveau 10) : TT.Tube (géométrie, eau, parois, rendu) + TT.DeepLife (faune des abysses).
  // Module absent : le niveau reste une course de haute mer en surface.
  // ---------------------------------------------------------------------------
  const ABYSS_FALLBACK = { deep: 0x06307a, mid: 0x0d58ae, shallow: 0x2f9bd8, underwater: 0x0b3f86, underFog: 0x0a3878, underBg: 0x061f52 };
  const FUNNEL = 70;            // entonnoir flottant avant l'entrée d'un tube (m)
  const TUBE_WATER_HW = 9.37;   // demi-largeur de l'eau dans un tube (jusqu'au verre)
  let tube = null;              // objet TT.Tube
  let deepLife = null;          // handle TT.DeepLife
  const newTubeLoc = () => ({ i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 });
  const _tl = newTubeLoc(); // grade > 0 en descente (comme TT.Slide), dhds = dW/ds signée
  const _tbSki = { position: null, velocity: new V3(), bankPad: 0 };
  C.isTube = function () { return !!tube; };
  C.tubeInfo = function () { return tube; };
  C.deepLife = null;
  C.focusPos = null;            // position du joueur (jet ski, nageur ou tortue), posée par main.js pour la faune
  function isDeep() { return !!(C.level && C.level.deep); }
  // demi-largeur navigable (centre du jet ski) imposée dans un tube et son entonnoir, 0 ailleurs
  function laneHW(s) {
    if (!tube) return 0;
    const T = tube.tubes;
    for (let i = 0; i < T.length; i++) {
      const t = T[i];
      if (s < t.s0 - FUNNEL || s > t.s1) continue;
      if (s >= t.s0) return tube.hwAt(s) || 7.8;
      const e = tube.hwAt(t.s0 + 0.01) || 7.8;
      return HALF + (e - HALF) * ((s - t.s0 + FUNNEL) / FUNNEL);
    }
    return 0;
  }
  C.laneHalfAt = laneHW;
  // s dans un tube ou à moins de `before` m avant l'entrée / `after` m après la sortie ?
  function nearTube(s, before, after) {
    if (!tube) return false;
    const T = tube.tubes;
    for (let i = 0; i < T.length; i++) if (s > T[i].s0 - before && s < T[i].s1 + after) return true;
    return false;
  }
  // à l'abscisse s, le parcours est sous la mer et pos n'est pas dans le tube (passé par-dessus, sorti du verre)
  C.offTube = function (pos, s) {
    if (!tube || tube.inTube(s) < 0 || tube.yAt(s) > -6) return false;
    return !tube.locate(pos.x, pos.y, pos.z, _tl);
  };
  // corps dans un tube ?
  C.inTubeAt = function (pos, out) { return !!tube && tube.locate(pos.x, pos.y, pos.z, out || _tl); };
  function tubeContact(pos, out, margin) {
    if (tube.locate(pos.x, pos.y, pos.z, _tl)) {
      const hw = TUBE_WATER_HW - (margin == null ? 1.6 : margin);
      const g = (_tl.lat < 0 ? -_tl.lat : _tl.lat) - hw;
      if (g < -0.35) return false;
      const sg = _tl.lat >= 0 ? 1 : -1;
      out.nx = _tl.tz * sg; out.nz = -_tl.tx * sg; out.pen = g;
      return true;
    }
    _tbSki.position = pos;
    return typeof tube.bank === 'function' && !!tube.bank(_tbSki, out);
  }
  // Le tube où se trouve l'abscisse s, présenté comme un canal de TT.Slide (tortue géante : sealife.js, main.js) ; sinon null
  let channels = [];
  function makeChannel(t) {
    const o = newTubeLoc();
    return {
      s0: t.s0, sExit: t.s1, UW: TUBE_WATER_HW,
      pointAt: (s, out) => C.pointAt(s, out),
      tangentAt: (s, out) => C.tangentAt(s, out),
      hwAt: () => TUBE_WATER_HW,
      yAt: (s) => tube.yAt(s),
      locate(x, z, y, out) {
        if (!tube || !tube.locate(x, y, z, o)) return false;
        out.s = o.s; out.lat = o.lat; out.h = o.h; out.hw = TUBE_WATER_HW;
        out.gx = o.dhds * o.tx; out.gz = o.dhds * o.tz; out.tx = o.tx; out.tz = o.tz; out.tb = 0; out.dhds = o.dhds;
        return true;
      },
    };
  }
  C.tubeChannel = function (s) {
    if (!tube) return null;
    const k = tube.inTube(s);
    return k >= 0 ? channels[k] || null : null;
  };
  function setupTube(def) {
    if (!TT.Tube || !TT.Tube.create) { console.warn('[Course] TT.Tube absent : niveau 10 sans tubes'); return null; }
    try {
      tube = TT.Tube.create({ pointAt: flatPointAt, tangentAt: C.tangentAt, width: WIDTH }, def.tubes.map((t) => ({ s0: t.s0, s1: t.s1, depth: t.depth })));
    } catch (e) {
      console.warn('[Course] Tube.create a échoué', e);
      tube = null;
      return null;
    }
    channels = tube.tubes.map(makeChannel);
    for (let k = 0; k < N; k++) C.centerline[k].y = tube.yAt(SA[k]);
    return tube;
  }
  function buildTubeDecor(scene, root) {
    const quality = TT.isTouch && TT.isTouch() ? 'low' : 'high';
    try { if (tube.build) tube.build(root, { quality }); } catch (e) { console.warn('[Course] Tube.build', e); }
    if (TT.DeepLife && TT.DeepLife.build && scene) {
      try { deepLife = TT.DeepLife.build(scene, { tube, quality, seed: 10 }) || null; } catch (e) { console.warn('[Course] DeepLife.build', e); deepLife = null; }
    }
    C.deepLife = deepLife;
  }
  // Niveau 10 : draw calls économisés. Objets lointains masqués ; au fond d'un tube, tout ce qui flotte en surface
  // (et, depuis la surface, ce qui est au fond) est invisible à travers 15 m d'eau.
  let abyssRT = null; // [{ o, x, y, z, far2 }] objets fixes (portes, pads, portique, arche, vortex)
  function near10(cp, x, y, z, far) {
    if (cp.y < -14 ? y > -4 : cp.y > 0 && y < -16) return false;
    const dx = x - cp.x, dz = z - cp.z;
    return dx * dx + dz * dz < far * far;
  }
  function cullAbyss(cp) {
    for (let i = 0; i < pickRT.length; i++) {
      const b = pickRT[i], g = b.obj.group;
      if (g.visible && !near10(cp, b.x, b.pub.position.y, b.z, 190)) g.visible = false;
    }
    for (let i = 0; i < padRT.length; i++) {
      const p = padRT[i];
      if (p.obj) p.obj.group.visible = near10(cp, p.x, p.pub.position.y, p.z, 190);
    }
    for (let i = 0; i < gateRT.length; i++) {
      const g = gateRT[i].gate.position;
      gateRT[i].group.visible = near10(cp, g.x, g.y, g.z, 330);
    }
    for (let i = 0; i < boatRT.length; i++) {
      const q = boatRT[i].pub.position;
      boatRT[i].obj.group.visible = near10(cp, q.x, q.y, q.z, 330);
    }
    for (let i = 0; i < sharkRT.length; i++) {
      const q = sharkRT[i].pub.position;
      sharkRT[i].obj.group.visible = near10(cp, q.x, q.y, q.z, 220);
    }
    if (abyssRT) for (let i = 0; i < abyssRT.length; i++) {
      const q = abyssRT[i].position;
      abyssRT[i].visible = near10(cp, q.x, 0, q.z, 600);
    }
  }
  function disposeTube() {
    abyssRT = null;
    if (TT.Water && TT.Water.setTube) { try { TT.Water.setTube(null); } catch (e) { console.warn('[Course] Water.setTube', e); } }
    if (TT.Physics && TT.Physics.setTube) TT.Physics.setTube(null);
    if (!tube) return;
    if (TT.Water && TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(null);
    try { if (deepLife) deepLife.dispose(); } catch (e) { console.warn('[Course] DeepLife.dispose', e); }
    try { if (tube.dispose) tube.dispose(); } catch (e) { console.warn('[Course] Tube.dispose', e); }
    deepLife = null; C.deepLife = null;
    channels = [];
    tube = null;
  }

  // ---------------------------------------------------------------------------
  // Construction du monde pour un niveau
  // ---------------------------------------------------------------------------
  function buildWorld(root, def, rng) {
    const P2 = new V3();
    sZones = [{ a: -100, b: 60, kind: 'start' }, { a: C.finishS - 20, b: C.totalLength + 100, kind: 'finish' }];
    discs = [];
    const isRiver = !!river;
    if (isRiver) for (const F of river.falls) sZones.push({ a: F.s - F.bow - 55, b: F.s + 58, kind: 'fall' });
    const isSlide = !!slide;
    if (tube) for (const t of tube.tubes) sZones.push({ a: t.s0 - FUNNEL - 2, b: t.s1 + 10, kind: 'tube' });
    if (isSlide) for (const c of slide.cascades) sZones.push({ a: c.crestS - 50, b: c.crestS + 45, kind: 'fall' });

    // --- tremplins (lignes droites uniquement) + boost pads sur la montée ---
    C.jumps = [];
    C.ramps = [];
    rampRT.length = 0;
    rampField = null;
    const padDefs = [];
    for (const d of def.jumps) {
      if (C.jumps.length >= MAX_JUMPS) break;
      let s = defS(d);
      const kMax = def.rampCurv || 0.004; // courbure max sous un tremplin (île de Ré : tracé qui suit la côte)
      if (maxCurv(s, 15) > kMax) {
        let bestS = s, best = Infinity;
        for (let o = -40; o <= 40; o += 2) {
          const k = maxCurv(s + o, 15) + Math.abs(o) * 1e-6;
          if (k < best) { best = k; bestS = s + o; }
        }
        if (best > kMax) continue;
        s = bestS;
      }
      const len = d.length || 17, wid = d.width || Math.min(16, HALF - 2);
      if (!sFree(s, 4, tube ? ['jump', 'start', 'finish', 'tube'] : ['jump', 'start', 'finish'])) continue;
      C.pointAt(s, P2);
      C.tangentAt(s, _t);
      const j = { x: P2.x, z: P2.z, dirX: _t.x, dirZ: _t.z, amp: d.amp, width: wid, length: len, s, pad: !!d.pad };
      C.jumps.push(j);
      sZones.push({ a: s - 0.62 * len - 4, b: s + 0.38 * len + 6, kind: 'jump' });
      // tremplin solide : lèvre un peu après le centre de la bosse, pied RAMP.L avant
      const lipS = s + RAMP_LIP_FRAC * len, toeS = lipS - RAMP.L;
      const lipH = TT.clamp((d.amp || 1.8) + 0.3, 1.8, 2.5);
      C.pointAt(toeS, P2);
      const rp = {
        x: P2.x, z: P2.z, dirX: _t.x, dirZ: _t.z, s: toeS, lipS, length: RAMP.L, halfWidth: RAMP.hw, lipHeight: lipH,
        hasPad: !!d.pad, position: new V3(P2.x, 0, P2.z), lipPosition: new V3(P2.x + _t.x * RAMP.L, lipH, P2.z + _t.z * RAMP.L),
        phys: null,
      };
      C.ramps.push(rp);
      if (d.pad) padDefs.push({ s: toeS + 0.5 * (RAMP.padU0 + RAMP.padU1), lat: 0, onJump: true, ramp: rp });
    }

    // --- portes ---
    C.gates = [];
    gateRT.length = 0;
    pillarList.length = 0;
    for (let gi = 0; gi < def.gates.length; gi++) {
      let hw = WIDTH * (def.gateFrac || GATE_FRAC);
      const d = def.gates[gi];
      const s = slideS(defS(d), 8, ['jump', 'gate', 'start', 'finish'], 48);
      if (s == null) continue;
      const lat = (d.off || 0) * (HALF - hw - 1);
      trackToWorld(s, lat, P2);
      C.tangentAt(s, _t);
      if (d.tube) { // porte posée sur l'eau du tube (au fond, presque plat) ; sans module tube : pas de porte
        if (!tube) continue;
        hw = TUBE_GATE_HW;
        P2.y = tube.yAt(s);
      }
      const g = { index: C.gates.length, s, position: P2.clone(), tangent: _t.clone(), halfWidth: hw, lateral: lat, passed: new Set() };
      C.gates.push(g);
      sZones.push({ a: s - 6, b: s + 6, kind: 'gate' });
      const obj = sc('createGate', g.index + 1, hw);
      const fb = obj && (obj.group || obj.isObject3D) ? null : fallbacks.gate(g.index + 1, hw);
      const grp = fb ? fb.group : object3D(obj, () => null);
      const setState = fb ? fb.setState : obj && typeof obj.setState === 'function' ? obj.setState.bind(obj) : noop;
      const upd = !fb && obj && typeof obj.update === 'function' ? obj.update.bind(obj) : noop;
      grp.position.set(P2.x, P2.y, P2.z);
      grp.rotation.y = Math.atan2(-_t.x, -_t.z);
      if (d.tube) grp.traverse((o) => { o.userData.noUnderwater = true; }); // au sec sous le verre : couleurs franches à −40 m
      root.add(grp);
      gateRT.push({ gate: g, group: grp, setState, update: upd, state: '' });
      for (const sx of [-1, 1]) {
        const px = P2.x + -_t.z * hw * sx, pz = P2.z + _t.x * hw * sx;
        pillarList.push({ x: px, z: pz, y: P2.y, side: d.tube ? sx : 0 });
        discs.push({ x: px, z: pz, r: 2, kind: 'gate' });
      }
    }

    // --- rangées de pickups en travers ---
    const pickDefs = [];
    for (const d of def.rows) {
      const s = slideS(defS(d), 6, ['jump', 'gate', 'start', 'finish', 'row'], 40);
      if (s == null) continue;
      sZones.push({ a: s - 4, b: s + 4, kind: 'row' });
      let types = d.types;
      if (WIDTH < 34 && types.length === 5) types = [types[0], types[1], types[3], types[4]];
      const n = types.length;
      const span = tube && tube.inTube(s) >= 0 ? 5.4 : HALF - 4;
      for (let k = 0; k < n; k++) {
        const lat = n === 1 ? 0 : -span + (2 * span * k) / (n - 1);
        pickDefs.push({ s, lat, type: types[k], onCourse: true });
      }
    }

    // --- boost pads à plat ---
    for (const d of def.pads || []) {
      const s = slideS(defS(d), 5, ['jump', 'gate', 'row', 'pad', 'start', 'finish'], 40);
      if (s == null) continue;
      padDefs.push({ s, lat: d.lat || 0, onJump: false });
      sZones.push({ a: s - 4, b: s + 4, kind: 'pad' });
    }

    // --- tourbillons ---
    C.whirlpools = [];
    for (const d of def.whirlpools.slice(0, MAX_WHIRL)) {
      resolve(d, P2);
      C.whirlpools.push({ x: P2.x, z: P2.z, radius: d.radius, depth: d.depth, spin: 1 }); // sens trigo (= water.js)
      discs.push({ x: P2.x, z: P2.z, r: d.radius + 2, kind: 'whirl' });
    }

    // --- arches rocheuses naturelles (on passe dessous) ---
    C.obstacles = [];
    foamSpots = [];
    const foamNear = [];
    decorRT.length = 0;
    for (const d of def.arches || []) {
      const s = slideS(defS(d), 10, ['jump', 'gate', 'row', 'pad', 'start', 'finish'], 40);
      if (s == null) continue;
      const span = HALF + 5;
      const ar = buildRockArch(span, rng() * 10);
      C.pointAt(s, P2);
      C.tangentAt(s, _t);
      ar.group.position.set(P2.x, 0, P2.z);
      ar.group.rotation.y = Math.atan2(-_t.x, -_t.z);
      root.add(ar.group);
      for (const sx of [-1, 1]) {
        const px = P2.x + -_t.z * span * sx, pz = P2.z + _t.x * span * sx;
        C.obstacles.push({ x: px, z: pz, r: ar.pillarR * 0.9, kind: 'rockArch' });
        discs.push({ x: px, z: pz, r: ar.pillarR + 2, kind: 'island' });
        foamNear.push({ x: px, z: pz, radius: ar.pillarR * 1.6, d: 0 });
      }
      sZones.push({ a: s - 6, b: s + 6, kind: 'arch' });
    }

    // --- requins ---
    sharkRT.length = 0;
    C.sharks = [];
    for (const d of def.sharks) {
      resolve(d, P2);
      let rot = d.rot || 0;
      if (!d.abs) {
        C.tangentAt(defS(d), _t);
        rot += Math.atan2(_t.x, -_t.z); // axe a (local x) aligné sur la droite du parcours
      }
      const sd = { type: d.type, cx: P2.x, cz: P2.z, a: d.a, b: d.b, rot, speed: d.speed };
      const obj = animated(sc('createShark'), fallbacks.shark);
      obj.group.rotation.order = 'YXZ';
      root.add(obj.group);
      const pub = { position: new V3(), radius: 3, velocity: new V3(), yaw: 0 };
      for (let q = 0; q < 16; q++) {
        const th = (q / 16) * PI * 2;
        const lx = d.type === 'eight' ? d.a * Math.sin(th) : d.a * Math.cos(th);
        const lz = d.type === 'eight' ? d.b * 0.5 * Math.sin(2 * th) : d.b * Math.sin(th);
        discs.push({ x: sd.cx + lx * Math.cos(rot) - lz * Math.sin(rot), z: sd.cz + lx * Math.sin(rot) + lz * Math.cos(rot), r: 3, kind: 'shark' });
      }
      sharkRT.push({ def: sd, theta0: rng() * PI * 2, theta: 0, yaw: 0, roll: 0, obj, pub, phase: rng() * 10, ox: 0, oz: 0, vx: 0, vz: 0, dive: 0 });
      C.sharks.push(pub);
    }

    // --- îles ---
    C.islands = [];
    const tooCloseToEnds = (x, z, r) =>
      Math.hypot(x - C.vortexPosition.x, z - C.vortexPosition.z) < r + 22 || (Math.abs(x) < r + HALF + 12 && z > START_Z - 50 - r && z < 30 + r);
    function addIsland(x, z, d, far) {
      const seed = Math.floor(rng() * 1e6);
      const castle = !!d.castle && !d.lighthouse;
      const g = object3D(sc('createIsland', { radius: d.radius, seed, castle, palms: d.palms | 0 }), () => fallbacks.island(d.radius));
      g.position.set(x, 0, z);
      g.rotation.y = rng() * PI * 2;
      root.add(g);
      if (d.lighthouse) {
        g.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(g);
        const lh = buildLighthouse();
        lh.group.position.set(x, Math.max(0.5, Math.min(box.max.y - 0.6, d.radius * 0.35)), z);
        root.add(lh.group);
        decorRT.push(lh);
      }
      const r = d.radius * 0.92;
      C.islands.push({ x, z, r, radius: d.radius, castle, lighthouse: !!d.lighthouse, far: !!far, gate: !!d.pair, group: g });
      C.obstacles.push({ x, z, r });
      discs.push({ x, z, r: d.radius + 3, kind: 'island' });
      (far ? foamSpots : foamNear).push({ x, z, radius: d.radius * 1.25, d: far ? 1e9 : C.distanceToCenterline(x, z) });
    }
    function placeNear(P0, d) {
      // jamais sur la piste (toutes parties du tracé) : on repousse vers l'extérieur
      const need = HALF + 3 + d.radius;
      for (let it = 0; it < 10; it++) {
        const dist = C.distanceToCenterline(P0.x, P0.z);
        if (dist >= need) break;
        latOf(P0.x, P0.z);
        const side = _pr.lateral >= 0 ? 1 : -1;
        P0.x += -_pr.tangent.z * side * (need - dist + 0.5);
        P0.z += _pr.tangent.x * side * (need - dist + 0.5);
      }
      return C.distanceToCenterline(P0.x, P0.z) >= need - 0.01;
    }
    for (const d of def.islands) {
      if (d.pair) {
        const s = defS(d);
        for (const sx of [-1, 1]) {
          trackToWorld(s, sx * (HALF + (d.edge || 4) + d.radius), P2);
          if (placeNear(P2, d) && discFree(P2.x, P2.z, d.radius, ['island', 'whirl', 'shark'])) addIsland(P2.x, P2.z, d, false);
        }
        continue;
      }
      resolve(d, P2);
      if (placeNear(P2, d) && discFree(P2.x, P2.z, d.radius, ['island', 'whirl', 'shark']) && !tooCloseToEnds(P2.x, P2.z, d.radius)) addIsland(P2.x, P2.z, d, false);
    }
    // îles automatiques le long du parcours
    for (let k = 0; k < (def.autoIslands || 0); k++) {
      for (let tries = 0; tries < 12; tries++) {
        const s = ((k + 0.25 + rng() * 0.5) / def.autoIslands) * C.finishS;
        const radius = 10 + rng() * 16;
        const side = rng() < 0.5 ? -1 : 1;
        const lat = side * (HALF + 6 + radius + rng() * 40);
        trackToWorld(s, lat, P2);
        if (C.distanceToCenterline(P2.x, P2.z) < HALF + 5 + radius) continue;
        if (!discFree(P2.x, P2.z, radius + 4, ['island', 'whirl', 'gate', 'shark'])) continue;
        if (tooCloseToEnds(P2.x, P2.z, radius)) continue;
        addIsland(P2.x, P2.z, { radius, castle: rng() < (def.autoCastle || 0.4), palms: 1 + Math.floor(rng() * 3) }, false);
        break;
      }
    }
    // décor lointain (≥ 300 m du tracé) — horizon façon Légendaires (pas sur le toboggan)
    if (!isSlide) {
      let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
      for (let i = 0; i < N; i++) { minX = Math.min(minX, PX[i]); maxX = Math.max(maxX, PX[i]); minZ = Math.min(minZ, PZ[i]); maxZ = Math.max(maxZ, PZ[i]); }
      const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
      const nF = def.farIslands || 5;
      const farList = [];
      for (let k = 0; k < nF; k++) {
        const ang = ((k + 0.2 + rng() * 0.6) / nF) * PI * 2;
        const radius = 60 + rng() * 40;
        let dist = Math.max(maxX - minX, maxZ - minZ) * 0.5 + 150;
        let x = 0, z = 0;
        for (let it = 0; it < 60; it++) {
          x = cx + Math.cos(ang) * dist; z = cz + Math.sin(ang) * dist;
          if (C.distanceToCenterline(x, z) >= 300 + radius * 0.5 && farList.every((f) => Math.hypot(f[0] - x, f[1] - z) > f[2] + radius + 40)) break;
          dist += 25;
        }
        farList.push([x, z, radius]);
        addIsland(x, z, { radius, castle: rng() < 0.55, palms: 3 + Math.floor(rng() * 4) }, true);
      }
    }
    foamNear.sort((a, b) => a.d - b.d);
    foamSpots = foamNear.slice(0, MAX_FOAM).map((f) => ({ x: f.x, z: f.z, radius: f.radius }));

    // --- pickups (rangées + hors piste) ---
    for (const d of def.offPickups || []) {
      resolve(d, P2);
      pickDefs.push({ x: P2.x, z: P2.z, type: d.type || 'bonus', onCourse: false });
    }
    for (let k = 0; k < (def.autoOffPickups || 0); k++) {
      for (let tries = 0; tries < 15; tries++) {
        const s = ((k + 0.3 + rng() * 0.4) / def.autoOffPickups) * C.finishS;
        if (s < 80) continue;
        const side = rng() < 0.5 ? -1 : 1;
        const lat = isRiver ? side * (HALF + 2 + rng() * Math.max(1, riverHW(s) - HALF - 10)) : side * (HALF + 10 + rng() * 20);
        if (isRiver && (Math.abs(lat) > riverHW(s) - 7 || !sFree(s, 6, ['start', 'finish']))) continue;
        trackToWorld(s, lat, P2);
        if (C.distanceToCenterline(P2.x, P2.z) < (isRiver ? HALF : HALF + 8)) continue;
        if (!discFree(P2.x, P2.z, 4, ['island', 'whirl', 'gate'])) continue;
        const rr = rng();
        pickDefs.push({ x: P2.x, z: P2.z, type: rr < 0.6 ? 'bonus' : rr < 0.85 ? 'mushroom' : 'missile', onCourse: false });
        break;
      }
    }
    pickRT.length = 0;
    C.pickups = [];
    C.bonuses = [];
    for (const d of pickDefs) {
      if (d.s != null) trackToWorld(d.s, d.lat, P2); else P2.set(d.x, 0, d.z);
      const obj = d.type === 'bonus'
        ? animated(sc('createBonus'), fallbacks.bonus)
        : animated(callOn(TT.Items, 'createPickup', [d.type]), () => fallbacks.pickup(d.type));
      root.add(obj.group);
      const pub = { position: new V3(P2.x, 1, P2.z), type: d.type, active: true, onCourse: !!d.onCourse };
      const yh = isSlide && d.s != null ? slide.yAt(d.s) : tube && d.s != null && tube.inTube(d.s) >= 0 ? tube.yAt(d.s) : undefined;
      pickRT.push({ pub, obj, timer: 0, sc: 1, sv: 0, phase: rng() * 6.28, x: P2.x, z: P2.z, yh, respawn: d.type === 'bonus' ? BONUS_RESPAWN : ITEM_RESPAWN });
      C.pickups.push(pub);
      if (d.type === 'bonus') C.bonuses.push(pub);
      discs.push({ x: P2.x, z: P2.z, r: 3, kind: 'pickup' });
    }

    // --- boost pads ---
    padRT.length = 0;
    C.boostPads = [];
    buildRamps(root);
    for (const d of padDefs) {
      trackToWorld(d.s, d.lat, P2);
      C.tangentAt(d.s, _t);
      const pub = { position: new V3(P2.x, 0, P2.z), s: d.s, onJump: d.onJump, strength: d.onJump ? 1 : 0.75 };
      if (d.onJump) {
        // pad intégré au plan incliné du tremplin (dessiné par le champ de rampes)
        const rt = d.ramp.rt;
        rt.padIdx = rt.padIdx < 0 ? padOnRamp++ : rt.padIdx;
        padRT.push({ pub, obj: null, ramp: rt, x: P2.x, z: P2.z, tx: _t.x, tz: _t.z, yaw: 0, hx: RAMP.padHW + 0.6, hz: 0.5 * (RAMP.padU1 - RAMP.padU0) + 0.6 });
      } else {
        const obj = animated(sc('createBoostPad'), fallbacks.boostPad);
        root.add(obj.group);
        const hs = obj.raw && obj.raw.halfSize ? obj.raw.halfSize : { x: 2.15, z: 3.15 };
        padRT.push({ pub, obj, ramp: null, x: P2.x, z: P2.z, tx: _t.x, tz: _t.z, yaw: Math.atan2(-_t.x, -_t.z), hx: hs.x + 0.6, hz: hs.z + 0.6, yh: isSlide ? slide.yAt(d.s) : tube && tube.inTube(d.s) >= 0 ? tube.yAt(d.s) : undefined });
      }
      C.boostPads.push(pub);
      discs.push({ x: P2.x, z: P2.z, r: 4, kind: 'pad' });
    }
    if (rampField) { updateRamps(0, 0, true); rampField.commit(); }

    // --- bateaux obstacles (indolores) ---
    boatRT.length = 0;
    C.boats = [];
    const nB = def.boats || 0;
    for (let k = 0; k < nB; k++) {
      for (let tries = 0; tries < 20; tries++) {
        const s = ((k + 0.2 + rng() * 0.6) / nB) * C.finishS;
        const rm = rng();
        const mode = rm < def.boatCross ? 'cross' : rm < def.boatCross + def.boatCircle ? 'circle' : 'anchor';
        let type;
        const bt = def.boatTypes;
        if (bt) { const l = bt[mode]; type = l[Math.floor(rng() * l.length)]; }
        else if (mode === 'cross') type = ['sailboat', 'catamaran', 'pirateRaft', 'rowboat'][Math.floor(rng() * 4)];
        else if (mode === 'circle') type = ['sailboat', 'duckPedalo', 'catamaran'][Math.floor(rng() * 3)];
        else type = ['rowboat', 'duckPedalo', 'flamingo', 'unicorn', 'pirateRaft', 'sailboat'][Math.floor(rng() * 6)];
        const r = BOAT_RADIUS[type];
        const side = rng() < 0.5 ? -1 : 1;
        let lat = 0, R = 0, span = 0;
        if (mode === 'cross') { lat = 0; span = HALF + 8; }
        else if (mode === 'circle') { R = 7 + rng() * 5; lat = side * (HALF * 0.5 + rng() * (HALF + 4)); }
        else lat = rng() < def.boatInside ? side * HALF * (0.3 + rng() * 0.4) : side * (HALF + 6 + rng() * 12);
        trackToWorld(s, lat, P2);
        C.tangentAt(s, _t);
        const rx = -_t.z, rz = _t.x;
        // échantillons de la trajectoire : rien sur une porte, un tremplin, un pad, une rangée ; pas dans une île
        let ok = true;
        for (let q = 0; q < 12 && ok; q++) {
          const th = (q / 12) * PI * 2;
          let x = P2.x, z = P2.z;
          if (mode === 'circle') { x += Math.cos(th) * R; z += Math.sin(th) * R; }
          else if (mode === 'cross') { x += rx * span * Math.sin(th); z += rz * span * Math.sin(th); }
          if (!discFree(x, z, r + 3, ['island', 'whirl', 'gate', 'pad', 'pickup', 'boat', 'shark'])) ok = false;
          else {
            latOf(x, z);
            if (Math.abs(_pr.lateral) < HALF + 6 && !sFree(_pr.s, r + 8, null)) ok = false;
            else if (tube && Math.abs(_pr.lateral) < 45 && nearTube(_pr.s, FUNNEL + 20, 30)) ok = false; // jamais devant ni au-dessus d'un tube
            else if (isRiver && (Math.abs(_pr.lateral) > riverHW(_pr.s) - r - 5 || !sFree(_pr.s, r + 6, ['start', 'finish']))) ok = false;
          }
        }
        if (!ok) continue;
        const obj = animated(sc('createBoat', type), () => fallbacks.boat(type));
        const radius = obj.raw && obj.raw.radius > 0 ? obj.raw.radius : r;
        obj.group.rotation.order = 'YXZ';
        root.add(obj.group);
        const pub = { position: new V3(P2.x, 0, P2.z), radius, type, velocity: new V3(), mode };
        const heading = mode === 'cross' ? Math.atan2(-rx, -rz) : Math.atan2(-_t.x, -_t.z) + (rng() - 0.5) * 1.2;
        boatRT.push({
          pub, obj, mode, bx: P2.x, bz: P2.z, rx, rz, R, span, speed: mode === 'anchor' ? 0 : 1.2 + rng() * 1.2,
          phase: rng() * PI * 2, dirSign: rng() < 0.5 ? -1 : 1, heading0: heading, yaw: heading,
          ox: 0, oz: 0, vx: 0, vz: 0, spin: 0, spinV: 0, rock: 0, rockV: 0,
        });
        C.boats.push(pub);
        const ext = mode === 'circle' ? R : mode === 'cross' ? span : 0;
        discs.push({ x: P2.x, z: P2.z, r: radius + ext + 4, kind: 'boat' });
        break;
      }
    }

    if (isSlide) buildSlideObstacles(root, def, rng);

    // --- crocodiles qui nagent en rond (rivière) : obstacles doux comme les bateaux ---
    if (isRiver && def.crocs && TT.Riverside && TT.Riverside.createDino) {
      const touch = TT.isTouch && TT.isTouch();
      for (let k = 0; k < def.crocs; k++) {
        for (let tries = 0; tries < 20; tries++) {
          const s = ((k + 0.3 + rng() * 0.4) / def.crocs) * C.finishS;
          const R = 6 + rng() * 5, side = rng() < 0.5 ? -1 : 1;
          const lat = side * (HALF * 0.3 + rng() * Math.max(2, riverHW(s) - R - 12 - HALF * 0.3));
          if (!sFree(s, 14, ['start', 'finish', 'jump', 'row', 'pad'])) continue;
          trackToWorld(s, lat, P2);
          if (!discFree(P2.x, P2.z, R + 4, ['boat', 'pad', 'pickup'])) continue;
          let cw = null;
          try { cw = TT.Riverside.createDino('croc', { quality: touch ? 'low' : 'high', scale: 1.5, seed: 77 + k }); } catch (e) { cw = null; }
          if (!cw) break;
          cw.dino.swim = 1;
          river.crocs.push(cw);
          const sc = (cw.dino && cw.dino.sc) || 1.5;
          let lastT = -1;
          const tgt = new V3();
          const obj = {
            group: cw.root, raw: { radius: BOAT_RADIUS.croc },
            update(t) {
              const dt = lastT < 0 ? 0 : TT.clamp(t - lastT, 0, 0.1);
              lastT = t;
              tgt.set(cw.root.position.x - Math.sin(cw.root.rotation.y) * 10, cw.root.position.y, cw.root.position.z - Math.cos(cw.root.rotation.y) * 10);
              cw.update(dt, t, tgt);
            },
          };
          root.add(cw.root);
          const pub = { position: new V3(P2.x, 0, P2.z), radius: BOAT_RADIUS.croc, type: 'croc', velocity: new V3(), mode: 'circle' };
          boatRT.push({
            pub, obj, mode: 'circle', bx: P2.x, bz: P2.z, rx: 0, rz: 0, R, span: 0, speed: 0.9 + rng() * 0.6,
            phase: rng() * PI * 2, dirSign: rng() < 0.5 ? -1 : 1, heading0: 0, yaw: 0, yOff: -0.44 * sc, flatK: 1,
            ox: 0, oz: 0, vx: 0, vz: 0, spin: 0, spinV: 0, rock: 0, rockV: 0,
          });
          C.boats.push(pub);
          discs.push({ x: P2.x, z: P2.z, r: R + BOAT_RADIUS.croc + 4, kind: 'boat' });
          break;
        }
      }
    }

    // --- bouées : rouge à gauche, jaune à droite (pas sur la rivière : les berges délimitent) ---
    const s0 = BUOY_S0, s1 = C.finishS - 6;
    let n = isRiver || isSlide ? 0 : Math.max(2, Math.round((s1 - s0) / BUOY_SPACING) + 1);
    const sp = (s1 - s0) / (n - 1);
    let buoyS = null; // niveau 10 : seulement en surface (les tubes et leurs entonnoirs guident tout seuls)
    if (tube) {
      buoyS = [];
      for (let i = 0; i < n; i++) if (!nearTube(s0 + i * sp, FUNNEL + 3, 12)) buoyS.push(s0 + i * sp);
      n = buoyS.length;
    }
    fieldRed = n > 0 ? makeBuoyField(P.buoyRed || 0xf0433a, n, root) : null;
    fieldYellow = n > 0 ? makeBuoyField(P.buoyYellow || 0xffd23f, n, root) : null;
    C.buoys = [];
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < n; i++) {
        const s = buoyS ? buoyS[i] : s0 + i * sp;
        trackToWorld(s, side * HALF, P2);
        C.buoys.push({
          side, s, idx: i, field: side < 0 ? fieldRed : fieldYellow,
          bx: P2.x, bz: P2.z, ox: 0, oz: 0, vx: 0, vz: 0, cd: 0, x: P2.x, y: 0, z: P2.z,
          qYaw: new THREE.Quaternion().setFromAxisAngle(UP, rng() * PI * 2),
        });
      }
    }

    // --- arche ARRIVÉE ---
    C.pointAt(C.finishS, P2);
    C.tangentAt(C.finishS, _t);
    const arch = object3D(sc('createFinishArch', WIDTH + 4), () => fallbacks.arch(WIDTH + 4));
    arch.position.set(P2.x, isRiver ? baseLevel(P2.x, P2.z) : 0, P2.z);
    arch.rotation.y = Math.atan2(-_t.x, -_t.z);
    root.add(arch);

    // --- vortex ---
    vortex = animated(sc('createVortex', VORTEX_RADIUS), () => fallbacks.vortex(VORTEX_RADIUS));
    C.tangentAt(vortexS, _t);
    vortex.group.position.copy(C.vortexPosition);
    vortex.group.rotation.y = Math.atan2(-_t.x, -_t.z);
    root.add(vortex.group);

    // --- portique DÉPART devant la grille ---
    const pontoon = object3D(sc('createStartPontoon', isSlide ? 2 * slide.UW : WIDTH), () => fallbacks.pontoon(WIDTH));
    pontoon.position.set(0, isSlide ? slide.yAt(-START_Z) : 0, START_Z);
    if (C.startYaw) {
      pontoon.position.set(Math.sin(C.startYaw) * START_Z, 0, Math.cos(C.startYaw) * START_Z);
      pontoon.rotation.y = C.startYaw;
    }
    root.add(pontoon);
    abyssRT = tube ? [arch, pontoon, vortex.group] : null;

    // --- spots pour sealife : baleine (1) et dauphins (3–5) sur lignes droites ---
    C.whaleSpots = [];
    C.dolphinSpots = [];
    const sts = isRiver || isSlide ? [] : straights(50);
    let bestW = null;
    for (const st of sts) {
      for (let s = st[0] + 20; s <= st[1] - 20 && !bestW; s += 8) {
        if (s < 80 || s > C.finishS - 40 || nearTube(s, 110, 45)) continue;
        for (const sx of [1, -1]) {
          const lat = sx * Math.max(32, HALF + 16);
          trackToWorld(s, lat, P2);
          if (C.distanceToCenterline(P2.x, P2.z) < Math.abs(lat) - 1) continue;
          if (!discFree(P2.x, P2.z, 14, ['island', 'whirl', 'boat', 'pickup'])) continue;
          let sharkNear = false;
          for (const r of sharkRT) if (Math.hypot(r.def.cx - P2.x, r.def.cz - P2.z) < r.def.a + 16) sharkNear = true;
          if (sharkNear) continue;
          C.tangentAt(s, _t);
          bestW = { position: P2.clone(), x: P2.x, z: P2.z, s, lateral: lat, tangent: _t.clone() };
          break;
        }
      }
      if (bestW) break;
    }
    if (bestW) C.whaleSpots.push(bestW);
    const cand = [];
    for (const st of sts) for (let s = st[0] + 15; s <= st[1] - 15; s += 10) if (s > 80 && s < C.finishS - 40 && sFree(s, 10, ['gate', 'jump']) && !nearTube(s, 90, 20)) cand.push(s);
    const want = Math.min(5, Math.max(3, Math.round(C.finishS / 400)));
    for (let k = 0; k < want && cand.length; k++) {
      const target = ((k + 0.5) / want) * C.finishS;
      let best = 0;
      for (let i = 1; i < cand.length; i++) if (Math.abs(cand[i] - target) < Math.abs(cand[best] - target)) best = i;
      const s = cand[best];
      if (C.dolphinSpots.every((o) => Math.abs(o - s) > 60)) C.dolphinSpots.push(s);
      cand.splice(best, 1);
    }
    C.dolphinSpots.sort((a, b) => a - b);

    // --- minimap ---
    const left = [], right = [];
    for (const b of C.buoys) (b.side < 0 ? left : right).push([b.bx, b.bz]);
    const fp = C.pointAt(C.finishS, new V3());
    extras = {
      width: isRiver ? 2 * (riverHW(C.finishS * 0.5) || 50) : isSlide ? 2 * slide.UW : WIDTH,
      river: isRiver,
      slide: isSlide,
      tubes: tube ? tube.tubes.map((t) => { // minicarte : portions sous la mer
        const pts = [], q = new V3();
        for (let s = t.s0; s < t.s1; s += 8) { C.pointAt(s, q); pts.push({ x: q.x, z: q.z }); }
        C.pointAt(t.s1, q); pts.push({ x: q.x, z: q.z });
        return { pts };
      }) : null,
      falls: isRiver ? river.falls.map((F) => ({ x: F.x, z: F.z, dirX: F.dirX, dirZ: F.dirZ, halfWidth: F.hw })) : isSlide ? slide.cascades.map((F) => ({ x: F.x, z: F.z, dirX: F.dirX, dirZ: F.dirZ, halfWidth: F.halfWidth })) : [],
      islands: C.islands.map((i) => ({ x: i.x, z: i.z, r: i.radius })),
      whirlpools: C.whirlpools,
      finish: { x: fp.x, z: fp.z },
      vortex: { x: C.vortexPosition.x, z: C.vortexPosition.z },
      buoysLeft: left,
      buoysRight: right,
      buoys: left.concat(right),
      jumps: C.jumps.map((j) => ({ x: j.x, z: j.z })),
      start: { x: 0, z: 0 },
      // angle = cap de la tangente (même convention que yaw : 0 = −Z, + = vers la gauche) ;
      // x1,z1 / x2,z2 = piliers gauche / droit
      gates: C.gates.map((g) => ({
        x: g.position.x, z: g.position.z, angle: Math.atan2(-g.tangent.x, -g.tangent.z), halfWidth: g.halfWidth,
        dirX: g.tangent.x, dirZ: g.tangent.z,
        x1: g.position.x + g.tangent.z * g.halfWidth, z1: g.position.z - g.tangent.x * g.halfWidth,
        x2: g.position.x - g.tangent.z * g.halfWidth, z2: g.position.z + g.tangent.x * g.halfWidth,
      })),
      boats: C.boats.map((b) => ({ x: b.position.x, z: b.position.z, r: b.radius, type: b.type })),
      boostPads: C.boostPads.map((p) => ({ x: p.position.x, z: p.position.z })),
      pickups: C.pickups.map((p) => ({ x: p.position.x, z: p.position.z, type: p.type })),
    };
  }

  // ---------------------------------------------------------------------------
  // Libération propre du niveau précédent
  // ---------------------------------------------------------------------------
  function disposeRoot(root) {
    if (!root) return;
    let top = root;
    while (top.parent) top = top.parent;
    const inRoot = new Set();
    root.traverse((o) => inRoot.add(o));
    const usedG = new Set(), usedM = new Set();
    if (top !== root) {
      top.traverse((o) => {
        if (inRoot.has(o)) return;
        if (o.geometry) usedG.add(o.geometry);
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => usedM.add(m));
      });
    }
    const gradient = TT.toonGradient ? TT.toonGradient() : null;
    const geos = new Set(), mats = new Set(), texs = new Set();
    root.traverse((o) => {
      if (o.geometry) geos.add(o.geometry);
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m));
      if (o.isInstancedMesh && typeof o.dispose === 'function') o.dispose();
    });
    geos.forEach((g) => { if (!usedG.has(g) && g.dispose) g.dispose(); });
    mats.forEach((m) => {
      if (usedM.has(m)) return;
      for (const k of ['map', 'alphaMap', 'emissiveMap', 'normalMap', 'bumpMap']) {
        const t = m[k];
        if (t && t.isTexture && t !== gradient) texs.add(t);
      }
      if (m.uniforms) for (const k in m.uniforms) { const v = m.uniforms[k] && m.uniforms[k].value; if (v && v.isTexture && v !== gradient) texs.add(v); }
      if (m !== TT.outlineMaterial && m.dispose) m.dispose();
    });
    texs.forEach((t) => t.dispose());
    if (root.parent) root.parent.remove(root);
  }

  // ---------------------------------------------------------------------------
  // Niveau 9 : île de Ré (TT.Re) — terre solide (berges), obstacles (piles du pont, phares en mer), minimap ;
  // bateaux jamais sur la terre ni dans la tempête
  // ---------------------------------------------------------------------------
  let reWorld = null;
  const _stA = { mask: 0, height: 0, eta: 0 };
  C.reWorld = function () { return reWorld; };
  C.startYaw = 0;
  function buildRe(scene, root) {
    if (!TT.Re || !TT.Re.build) return;
    try { reWorld = TT.Re.build(scene, root, { quality: TT.isTouch && TT.isTouch() ? 'low' : 'high', course: C }); }
    catch (e) { console.warn('[Course] Re.build', e); reWorld = null; return; }
    const W = reWorld;
    if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(W.contact);
    // à pied sur l'île (sol, murs) : TT.OnFoot sans créatures
    if (W.foot && TT.OnFoot && TT.OnFoot.bindWorld) {
      try { TT.OnFoot.bindWorld(W.foot); } catch (e) { console.warn('[Course] OnFoot.bindWorld', e); }
    }
    for (const o of W.obstacles) if (!o.land) C.obstacles.push({ x: o.x, z: o.z, r: o.r });
    const bad = (x, z, r) => W.landD(x, z) > -(r + 4) || (TT.Water && TT.Water.stormAt ? TT.Water.stormAt(x, z, _stA).mask > 0.12 : false);
    for (let i = boatRT.length - 1; i >= 0; i--) {
      const b = boatRT[i];
      const ext = b.mode === 'circle' ? b.R : b.mode === 'cross' ? b.span : 0;
      if (!bad(b.bx, b.bz, b.pub.radius + ext)) continue;
      if (b.obj.group.parent) b.obj.group.parent.remove(b.obj.group);
      boatRT.splice(i, 1);
      C.boats.splice(C.boats.indexOf(b.pub), 1);
    }
    if (extras) {
      extras.lands = W.lands;
      extras.boats = C.boats.map((b) => ({ x: b.position.x, z: b.position.z, r: b.radius, type: b.type }));
    }
  }
  function disposeRe() {
    if (!reWorld) return;
    if (TT.OnFoot && TT.OnFoot.unbind) {
      try { TT.OnFoot.unbind(); } catch (e) { console.warn('[Course] OnFoot.unbind', e); }
    }
    try { reWorld.dispose(); } catch (e) { console.warn('[Course] Re.dispose', e); }
    reWorld = null;
  }

  // ---------------------------------------------------------------------------
  // Niveau 8 : monde Karaoun (ou îlot de secours), sans course
  // ---------------------------------------------------------------------------
  let freeWorld = null;
  function clearActors() {
    sharkRT.length = 0;
    pickRT.length = 0;
    padRT.length = 0;
    boatRT.length = 0;
    gateRT.length = 0;
    decorRT.length = 0;
    pillarList.length = 0;
    rampRT.length = 0;
    rampField = null;
    foamSpots = [];
    C.obstacles = [];
    C.sharks = [];
    C.pickups = [];
    C.bonuses = [];
    C.boostPads = [];
    C.boats = [];
    C.gates = [];
    C.whirlpools = [];
    C.jumps = [];
    C.ramps = [];
    C.islands = [];
    C.buoys = [];
    C.whaleSpots = [];
    C.dolphinSpots = [];
  }
  function disposeFree() {
    const had = !!freeWorld;
    if (TT.OnFoot && TT.OnFoot.unbind) {
      try { TT.OnFoot.unbind(); } catch (e) { console.warn('[Course] OnFoot.unbind', e); }
    }
    if (freeWorld) {
      try { if (freeWorld.dispose) freeWorld.dispose(); } catch (e) { console.warn('[Course] monde.dispose', e); }
      freeWorld = null;
    }
    if (!had) return;
    if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(null);
    if (TT.Physics && TT.Physics.setRamps) TT.Physics.setRamps([]);
    if (TT.Water && TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(null);
    if (TT.Water && TT.Water.setFalls) TT.Water.setFalls([]);
    if (TT.Water && TT.Water.setFoamSpots) TT.Water.setFoamSpots([]);
  }
  function buildFree(scene, def) {
    clearActors();
    buildTrack(def);
    C.finishS = 1e9;
    C.length = 1e9;
    const root = new THREE.Group();
    root.name = 'TT.Course';
    C.root = root;
    if (scene) scene.add(root);
    let W = null;
    if (TT.Karaoun && TT.Karaoun.build) {
      try { W = TT.Karaoun.build(scene, { seed: def.seed == null ? 8 : def.seed, sky: false, placeholders: false }); }
      catch (e) { console.warn('[Course] Karaoun.build, îlot de secours', e); W = null; }
    }
    if (!W && TT.OnFoot && TT.OnFoot.stubWorld) {
      try { W = TT.OnFoot.stubWorld(scene); } catch (e) { console.warn('[Course] stubWorld', e); }
    }
    freeWorld = W;
    if (W && TT.OnFoot && TT.OnFoot.populate) {
      try { TT.OnFoot.populate(W, scene); } catch (e) { console.warn('[Course] OnFoot.populate', e); }
    }
    if (W && W.installWater) {
      try { W.installWater(); } catch (e) { console.warn('[Course] installWater', e); }
    }
    waterPushed = true;
    const islands = W && W.islands ? W.islands.map((i) => ({
      x: i.cx != null ? i.cx : i.x, z: i.cz != null ? i.cz : i.z, r: i.R || i.r || i.radius || 40,
    })) : [];
    const sp = W && W.spawns && W.spawns.player;
    extras = {
      width: 80, river: false, slide: false, falls: [], islands: islands, whirlpools: [],
      finish: { x: 0, z: 0 }, vortex: { x: 0, z: 0 },
      buoysLeft: [], buoysRight: [], buoys: [], jumps: [],
      start: sp ? { x: sp.x, z: sp.z } : { x: 0, z: 0 },
      gates: [], boats: [], boostPads: [], pickups: [],
    };
    C.built = true;
    C.reset();
  }
  C.world = function () { return freeWorld; };
  C.isFreeRoam = function () { return !!freeWorld; };
  C.disposeFree = disposeFree;

  // ---------------------------------------------------------------------------
  // build / reset
  // ---------------------------------------------------------------------------
  C.build = function (scene, levelIndex) {
    const li = TT.clamp(levelIndex == null ? (C.built ? C.levelIndex : 0) : levelIndex | 0, 0, LEVEL_DEFS.length - 1);
    if (C.built && C.root && li === C.levelIndex && levelIndex == null) {
      // même niveau sans index explicite : simple remise à zéro
      if (scene && C.root.parent !== scene) {
        if (C.root.parent) C.root.parent.remove(C.root);
        scene.add(C.root);
      }
      if (!freeWorld) waterPushed = pushWater();
      C.reset();
      return C;
    }
    disposeRiver();
    disposeSlide();
    disposeTube();
    disposeFree();
    disposeRe();
    if (C.root) disposeRoot(C.root);
    C.root = null;
    C.built = false;
    const def = LEVEL_DEFS[li];
    C.level = TT.Levels[li];
    C.levelIndex = li;
    WIDTH = def.width;
    HALF = WIDTH / 2;
    C.width = WIDTH;
    if (def.freeRoam) {
      buildFree(scene, def);
      return C;
    }
    if (def.slide && TT.Slide) setupSlide(def);
    if (def.re && TT.Re && TT.Re.prepare) TT.Re.prepare(def);
    buildTrack(def);
    if (def.tubes) setupTube(def);
    C.startYaw = def.re ? Math.atan2(-TX[0], -TZ[0]) : 0; // île de Ré : départ cap à l'est (grille tournée)
    vortexS = C.finishS + (def.vortexAfter || VORTEX_AFTER);
    C.pointAt(vortexS, C.vortexPosition);
    if (def.river) setupRiver(def);
    else if (TT.Water && TT.Water.setFalls) TT.Water.setFalls([]);
    C.vortexPosition.y = river ? baseLevel(C.vortexPosition.x, C.vortexPosition.z) : 0;
    if (TT.Physics && TT.Physics.setBanks) TT.Physics.setBanks(river ? skiBank : slide ? slide.bank : tube && typeof tube.bank === 'function' ? tube.bank : null);
    if (TT.Physics && TT.Physics.setTube) TT.Physics.setTube(tube);
    if (TT.Water && TT.Water.setSurfaceProvider) TT.Water.setSurfaceProvider(slide ? slide.provider : tube ? tube.provider : null);
    const root = new THREE.Group();
    root.name = 'TT.Course';
    C.root = root;
    buildWorld(root, def, TT.rng(def.seed));
    if (river) {
      river.bed = buildRiverBed(root);
      buildRiverDecor(root);
    }
    if (slide) { slideScene = scene; buildSlideDecor(scene, root, def); }
    if (tube) buildTubeDecor(scene, root);
    if (def.re) buildRe(scene, root);
    if (scene) scene.add(root);
    C.built = true;
    waterPushed = pushWater();
    C.reset();
    return C;
  };

  // reset(racers?) : requins, pickups, bouées, bateaux, portes ; si racers est fourni, racer.nextGate = 0.
  // (sinon main.js met nextGate à 0 ; course.js le remet aussi à 0 la 1re fois qu'il voit un racer après reset)
  C.reset = function (racers) {
    for (let i = 0; i < sharkRT.length; i++) {
      const r = sharkRT[i];
      r.theta = r.theta0;
      sharkPose(r);
      r.yaw = r.pub.yaw;
      r.roll = 0; r.ox = r.oz = r.vx = r.vz = r.dive = 0;
    }
    for (let i = 0; i < pickRT.length; i++) {
      const b = pickRT[i];
      b.pub.active = true;
      b.timer = 0; b.sc = 1; b.sv = 0;
      b.obj.group.visible = true;
      b.obj.group.scale.setScalar(1);
    }
    for (let i = 0; i < C.buoys.length; i++) {
      const b = C.buoys[i];
      b.ox = b.oz = b.vx = b.vz = b.cd = 0;
    }
    for (let i = 0; i < boatRT.length; i++) {
      const b = boatRT[i];
      b.ox = b.oz = b.vx = b.vz = b.spin = b.spinV = b.rock = b.rockV = 0;
      b.yaw = b.heading0;
    }
    for (let i = 0; i < C.gates.length; i++) C.gates[i].passed.clear();
    playerGateShown = -2;
    showPlayerGate(0);
    racerState.clear();
    if (racers) for (let i = 0; i < racers.length; i++) if (racers[i]) racers[i].nextGate = 0;
    if (C.built) updateWorld(0, TT.Water && TT.Water.time != null ? TT.Water.time : 0, null);
  };

  // Grille de départ : 2 rangées de 3, cap vers −Z (le portique DÉPART est à z = −26, devant)
  const GRID_X = [0, -5, 5];
  C.startGrid = function (i) {
    i = ((i | 0) % 6 + 6) % 6;
    if (freeWorld && freeWorld.spawns && freeWorld.spawns.ski) {
      const s = freeWorld.spawns.ski;
      const p = freeWorld.spawns.player || s;
      const yaw = Math.atan2(-(s.x - p.x), -(s.z - p.z));
      const ang = (i / 6) * Math.PI * 2;
      return { position: new V3(s.x + Math.cos(ang) * 2.2, 0, s.z + Math.sin(ang) * 2.2), yaw: yaw };
    }
    const row = i < 3 ? 0 : 1;
    const z = row === 0 ? -16 : -9;
    if (C.startYaw) { // grille tournée autour de l'origine (île de Ré)
      const c = Math.cos(C.startYaw), sn = Math.sin(C.startYaw), x = GRID_X[i % 3];
      return { position: new V3(x * c + z * sn, 0, -x * sn + z * c), yaw: C.startYaw };
    }
    return { position: new V3(GRID_X[i % 3], slide ? slide.yAt(-z) : 0, z), yaw: 0 };
  };

  C.minimapExtras = function () {
    return extras || { islands: [], whirlpools: [], finish: { x: 0, z: 0 }, vortex: { x: 0, z: 0 }, buoysLeft: [], buoysRight: [], buoys: [], gates: [], boats: [] };
  };

  // affichage des portes pour le joueur : 'passed' < next = 'next' < 'idle'
  function showPlayerGate(next) {
    if (next === playerGateShown) return;
    playerGateShown = next;
    for (let i = 0; i < gateRT.length; i++) {
      const g = gateRT[i];
      const st = i < next ? 'passed' : i === next ? 'next' : 'idle';
      if (g.state !== st) { g.state = st; g.setState(st); }
    }
  }

  // ---------------------------------------------------------------------------
  // Requins : trajectoires paramétriques à vitesse linéaire constante
  // ---------------------------------------------------------------------------
  function sharkPose(r) {
    const d = r.def, th = r.theta;
    let lx, lz, dlx, dlz;
    if (d.type === 'eight') {
      lx = d.a * Math.sin(th); lz = d.b * 0.5 * Math.sin(2 * th);
      dlx = d.a * Math.cos(th); dlz = d.b * Math.cos(2 * th);
    } else {
      lx = d.a * Math.cos(th); lz = d.b * Math.sin(th);
      dlx = -d.a * Math.sin(th); dlz = d.b * Math.cos(th);
    }
    const c = Math.cos(d.rot), s = Math.sin(d.rot);
    r.pub.position.x = d.cx + lx * c - lz * s + r.ox;
    r.pub.position.z = d.cz + lx * s + lz * c + r.oz;
    const ddx = dlx * c - dlz * s, ddz = dlx * s + dlz * c;
    r.pub.yaw = Math.atan2(-ddx, -ddz);
    return Math.hypot(ddx, ddz) || 1;
  }

  // ---------------------------------------------------------------------------
  // Mise à jour du monde (requins, pickups, pads, bateaux, bouées) — sans allocation
  // ---------------------------------------------------------------------------
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _qt = new THREE.Quaternion();
  const _qy = new THREE.Quaternion();
  const _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const _n = new V3();
  const _pos = new V3();
  const BUOY_K = 7, BUOY_D = 2.6, BUOY_R = 1.8, BUOY_MAX = 5;
  const SHARK_R = 2.6;
  const BOAT_K = 2.5, BOAT_D = 1.8;

  function tiltTo(normal, soft, q) {
    _n.copy(normal).lerp(UP, soft).normalize();
    return q.setFromUnitVectors(UP, _n);
  }

  function updateWorld(dt, time, racers) {
    const nr = racers ? racers.length : 0;

    // --- requins ---
    for (let i = 0; i < sharkRT.length; i++) {
      const r = sharkRT[i];
      const d = r.def;
      const speed = d.speed * (1 + 0.15 * Math.sin(time * 0.37 + r.phase));
      if (dt > 0) {
        // écart après une collision : ressort amorti
        r.vx += (-3 * r.ox - 2.2 * r.vx) * dt; r.vz += (-3 * r.oz - 2.2 * r.vz) * dt;
        r.ox += r.vx * dt; r.oz += r.vz * dt;
        if (r.dive > 0) r.dive -= dt;
      }
      const px = r.pub.position.x, pz = r.pub.position.z;
      const dl = sharkPose(r);
      if (dt > 0) {
        r.theta += (speed * dt) / dl;
        sharkPose(r);
        r.pub.velocity.set((r.pub.position.x - px) / dt, 0, (r.pub.position.z - pz) / dt);
      }
      const prevYaw = r.yaw;
      r.yaw += TT.wrapAngle(r.pub.yaw - r.yaw) * (1 - Math.exp(-5 * dt));
      const turn = dt > 0 ? TT.wrapAngle(r.yaw - prevYaw) / dt : 0;
      r.roll = TT.damp(r.roll, TT.clamp(turn * 0.35, -0.35, 0.35), 4, dt);
      const w = sampleWater(r.pub.position.x, r.pub.position.z);
      const dive = r.dive > 0 ? Math.sin((r.dive / 1.2) * PI) * 1.3 : 0; // plongeon bref
      r.pub.position.y = w.height;
      const g = r.obj.group;
      g.position.set(r.pub.position.x, w.height - dive, r.pub.position.z);
      g.rotation.set(0, r.yaw, r.roll);
      r.obj.update(time, speed);
    }

    // --- pickups ---
    for (let i = 0; i < pickRT.length; i++) {
      const b = pickRT[i];
      if (!b.pub.active) {
        b.timer -= dt;
        if (b.timer <= 0) { b.pub.active = true; b.sc = 0; b.sv = 0; }
      }
      const target = b.pub.active ? 1 : 0;
      b.sv += ((target - b.sc) * 120 - b.sv * 11) * dt;
      b.sc += b.sv * dt;
      if (b.sc < 0) { b.sc = 0; b.sv = 0; }
      const w = sampleWater(b.x, b.z, b.yh);
      b.pub.position.set(b.x, w.height + 1.1 + 0.25 * Math.sin(time * 2.1 + b.phase), b.z);
      const g = b.obj.group;
      g.position.copy(b.pub.position);
      g.visible = b.sc > 0.01;
      g.scale.setScalar(Math.max(0.001, b.sc));
      b.obj.update(time);
    }

    // --- tremplins (tangage) ---
    updateRamps(dt, time, false);
    if (rampField) rampField.commit();

    // --- boost pads : flottent sur l'eau (ceux des tremplins suivent le plan incliné) ---
    for (let i = 0; i < padRT.length; i++) {
      const p = padRT[i];
      if (p.ramp) {
        const ph = p.ramp.phys, um = 0.5 * (RAMP.padU0 + RAMP.padU1);
        const h = TT.Physics && TT.Physics.rampHeight ? TT.Physics.rampHeight(ph, um) : 0;
        p.pub.position.set(ph.ox + ph.ax * um + ph.ux * h, ph.oy + ph.ay * um + ph.uy * h, ph.oz + ph.az * um + ph.uz * h);
        continue;
      }
      const w = sampleWater(p.x, p.z, p.yh);
      p.pub.position.y = w.height;
      const g = p.obj.group;
      g.position.set(p.x, w.height + 0.05, p.z);
      tiltTo(w.normal, 0.1, _qt);
      _qy.setFromAxisAngle(UP, p.yaw);
      g.quaternion.multiplyQuaternions(_qt, _qy);
      p.obj.update(time);
    }

    // --- bateaux ---
    for (let i = 0; i < boatRT.length; i++) {
      const b = boatRT[i];
      let x = b.bx, z = b.bz, hd = b.heading0;
      if (b.mode === 'circle') {
        const th = b.phase + b.dirSign * (time * b.speed) / b.R;
        x += Math.cos(th) * b.R; z += Math.sin(th) * b.R;
        const dx = -Math.sin(th) * b.dirSign, dz = Math.cos(th) * b.dirSign;
        hd = Math.atan2(-dx, -dz);
      } else if (b.mode === 'cross') {
        const om = b.speed / b.span;
        const ph = b.phase + time * om;
        const l = b.span * Math.sin(ph), vl = Math.cos(ph);
        x += b.rx * l; z += b.rz * l;
        hd = vl >= 0 ? Math.atan2(-b.rx, -b.rz) : Math.atan2(b.rx, b.rz);
      } else {
        hd = b.heading0 + 0.35 * Math.sin(time * 0.15 + b.phase);
      }
      if (dt > 0) {
        b.vx += (-BOAT_K * b.ox - BOAT_D * b.vx) * dt; b.vz += (-BOAT_K * b.oz - BOAT_D * b.vz) * dt;
        b.ox += b.vx * dt; b.oz += b.vz * dt;
        b.spinV += (-3 * b.spin - 1.6 * b.spinV) * dt; b.spin += b.spinV * dt;
        b.rockV += (-14 * b.rock - 2.4 * b.rockV) * dt; b.rock += b.rockV * dt;
        b.yaw += TT.wrapAngle(hd - b.yaw) * (1 - Math.exp(-1.2 * dt));
      }
      x += b.ox; z += b.oz;
      const pub = b.pub;
      if (dt > 0) pub.velocity.set((x - pub.position.x) / dt, 0, (z - pub.position.z) / dt);
      const w = sampleWater(x, z, b.yh);
      pub.position.set(x, w.height, z);
      const g = b.obj.group;
      g.position.copy(pub.position);
      if (b.yOff) g.position.y += b.yOff;
      tiltTo(w.normal, b.flatK ? 0.8 : 0.35, _qt);
      _e.set(0, b.yaw + b.spin, b.rock);
      _qy.setFromEuler(_e);
      g.quaternion.multiplyQuaternions(_qt, _qy);
      b.obj.update(time);
    }

    // --- bouées : ressort de rappel + flottaison + collisions ---
    const buoys = C.buoys;
    for (let i = 0; i < buoys.length; i++) {
      const b = buoys[i];
      if (dt > 0) {
        b.vx += (-BUOY_K * b.ox - BUOY_D * b.vx) * dt;
        b.vz += (-BUOY_K * b.oz - BUOY_D * b.vz) * dt;
        b.ox += b.vx * dt;
        b.oz += b.vz * dt;
        if (b.cd > 0) b.cd -= dt;
      }
      const om = b.ox * b.ox + b.oz * b.oz;
      if (om > BUOY_MAX * BUOY_MAX) {
        const k = BUOY_MAX / Math.sqrt(om);
        b.ox *= k; b.oz *= k;
      }
      let x = b.bx + b.ox, z = b.bz + b.oz;
      const w = sampleWater(x, z);
      b.y = w.height;
      for (let j = 0; j < nr; j++) {
        const ski = racers[j] && racers[j].ski;
        if (!ski || !ski.position) continue;
        const sp = ski.position;
        const dx = x - sp.x, dz = z - sp.z;
        if (dx > BUOY_R || dx < -BUOY_R || dz > BUOY_R || dz < -BUOY_R) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 >= BUOY_R * BUOY_R || Math.abs(sp.y - b.y) > 2.2) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const nx = dx / d, nz = dz / d;
        const v = ski.velocity;
        const vrel = v ? (v.x - b.vx) * nx + (v.z - b.vz) * nz : 0;
        const push = Math.max(vrel, 0) * 0.7 + 1.0;
        b.vx += nx * push; b.vz += nz * push;
        const pen = BUOY_R - d;
        b.ox += nx * pen; b.oz += nz * pen;
        x = b.bx + b.ox; z = b.bz + b.oz;
        if (v && vrel > 0) { v.x -= nx * vrel * 0.12; v.z -= nz * vrel * 0.12; }
        if (b.cd <= 0 && vrel > 0.5) {
          b.cd = 1.0;
          TT.emit('buoyHit', { ski, racer: racers[j], position: new V3(x, b.y, z), speed: v ? Math.sqrt(v.x * v.x + v.z * v.z) : 0 });
        }
      }
      b.x = x; b.z = z;
      tiltTo(w.normal, 0.3, _qt);
      _n.x += b.vx * 0.05; _n.z += b.vz * 0.05; // roulis dû au mouvement
      _n.normalize();
      _qt.setFromUnitVectors(UP, _n);
      _q.multiplyQuaternions(_qt, b.qYaw);
      _pos.set(x, b.y - 0.05, z);
      _m.compose(_pos, _q, ONE);
      b.field.set(b.idx, _m);
    }
    if (fieldRed) fieldRed.commit();
    if (fieldYellow) fieldYellow.commit();

    for (let i = 0; i < gateRT.length; i++) gateRT[i].update(time);
    for (let i = 0; i < decorRT.length; i++) decorRT[i].update(time);
    if (vortex) vortex.update(time);
  }

  function stateOf(racer) {
    let st = racerState.get(racer);
    if (!st) {
      st = {
        prog: { s: 0, lateral: 0, index: -1, tangent: new V3(), onCourse: true }, prevS: NaN, sharkCD: 0,
        px: 0, pz: 0, hasPrev: false, missIdx: -1, pillarCD: 0,
        boatCD: new Float64Array(Math.max(1, boatRT.length)), padCD: new Float64Array(Math.max(1, padRT.length)),
      };
      racerState.set(racer, st);
      racer.nextGate = 0; // nouvelle course (après build/reset)
    }
    return st;
  }

  // collision douce ski ↔ disque mobile : rebond latéral + ralentissement ; renvoie la vitesse d'approche
  function softBounce(ski, nx, nz, pen, slow, kick) {
    const v = ski.velocity;
    const sp = ski.position;
    sp.x += nx * pen; sp.z += nz * pen;
    if (!v) return 0;
    const vn = v.x * nx + v.z * nz; // < 0 : on rentre dedans
    if (slow < 1) { v.x *= slow; v.z *= slow; }
    if (vn < 0) { v.x -= nx * vn * 1.2; v.z -= nz * vn * 1.2; }
    v.x += nx * kick; v.z += nz * kick;
    return -vn;
  }

  // toboggan : l'obstacle dévie sans arrêter (la vitesse horizontale est conservée à `keep` près et redirigée
  // le long de l'obstacle, plutôt vers l'aval) — jamais bloquant même de face
  function glanceBounce(ski, nx, nz, pen, fresh, prog) {
    const v = ski.velocity, p = ski.position;
    p.x += nx * pen; p.z += nz * pen;
    if (!v) return 0;
    const sp0 = Math.sqrt(v.x * v.x + v.z * v.z);
    const vn = v.x * nx + v.z * nz;
    if (vn < 0) { v.x -= nx * vn; v.z -= nz * vn; } // composante entrante supprimée
    if (!fresh) return vn < 0 ? -vn : 0;
    // premier contact : la vitesse (× 0,82) repart le long de l'obstacle, côté aval, un peu vers l'extérieur
    let tx = -nz, tz = nx;
    const T = prog && prog.tangent;
    if (T && tx * T.x + tz * T.z < 0) { tx = -tx; tz = -tz; }
    const tgt = sp0 * 0.82;
    let dx = tx * 0.94 + nx * 0.34, dz = tz * 0.94 + nz * 0.34;
    const dl = Math.sqrt(dx * dx + dz * dz) || 1;
    dx /= dl; dz /= dl;
    const along = v.x * dx + v.z * dz;
    if (along < tgt) { v.x += dx * (tgt - along); v.z += dz * (tgt - along); }
    const sp1 = Math.sqrt(v.x * v.x + v.z * v.z);
    if (sp1 > sp0 && sp1 > 1e-3) { v.x *= sp0 / sp1; v.z *= sp0 / sp1; }
    // le cap suit la nouvelle direction (pas de dérapage en crabe)
    if (ski.forward && ski.angularVelocity) {
      ski.forward(_n);
      const yaw = Math.atan2(-_n.x, -_n.z), yawT = Math.atan2(-v.x, -v.z);
      ski.angularVelocity.y += TT.clamp(TT.wrapAngle(yawT - yaw) * 6, -2.5, 2.5);
    }
    return vn < 0 ? -vn : 0;
  }

  // ---------------------------------------------------------------------------
  // update(dt, time, racers)
  // ---------------------------------------------------------------------------
  C.update = function (dt, time, racers, camera) {
    if (!C.built) return;
    if (freeWorld) {
      dt = dt > 0.1 ? 0.1 : dt > 0 ? dt : 0;
      try { freeWorld.update(dt, time, camera); } catch (e) { console.warn('[Course] monde.update', e); }
      return;
    }
    if (!waterPushed && TT.Water) waterPushed = pushWater();
    dt = dt > 0.1 ? 0.1 : dt > 0 ? dt : 0;
    updateWorld(dt, time, racers);
    if (reWorld && camera) {
      try { reWorld.update(dt, time, camera, racers || EMPTY_R); } catch (e) { console.warn('[Course] Re.update', e); }
    }
    if (river && camera) {
      if (river.rs) {
        try { river.rs.update(dt, time, camera, racers || EMPTY_R); } catch (e) { console.warn('[Course] Riverside.update', e); river.rs = null; }
      }
      if (river.fallsFx) {
        try { river.fallsFx.update(dt, time, camera); } catch (e) { console.warn('[Course] Falls.update', e); river.fallsFx = null; }
      }
    }
    if (!racers) return;

    const cfg = TT.CONFIG;
    const finishS = C.finishS;
    const vp = C.vortexPosition;
    const vr2 = (VORTEX_RADIUS + 1) * (VORTEX_RADIUS + 1);
    const gates = C.gates, ng = gates.length;

    for (let j = 0; j < racers.length; j++) {
      const racer = racers[j];
      const ski = racer && racer.ski;
      if (!ski || !ski.position) continue;
      const sp = ski.position;
      const st = stateOf(racer);
      if (st.sharkCD > 0) st.sharkCD -= dt;
      if (st.pillarCD > 0) st.pillarCD -= dt;

      const pr = C.progress(sp, st.prog);
      if (!racer.progress) racer.progress = pr;
      const s = pr.s;
      const done = racer.finished || racer.inVortex;

      // --- portes : le segment de trajectoire traverse le plan de la porte entre les piliers ---
      let gi = racer.nextGate | 0;
      if (gi < ng && st.hasPrev) {
        const g = gates[gi];
        const gx = g.position.x, gz = g.position.z, tx = g.tangent.x, tz = g.tangent.z;
        const d0 = (st.px - gx) * tx + (st.pz - gz) * tz;
        const d1 = (sp.x - gx) * tx + (sp.z - gz) * tz;
        const mx = sp.x - st.px, mz = sp.z - st.pz;
        if (d0 < 0 && d1 >= 0 && mx * mx + mz * mz < 900 && !(tube && Math.abs(sp.y - g.position.y) > 14)) { // niveau 10 : pas par-dessus, en surface
          const u = d0 / (d0 - d1);
          const ix = st.px + mx * u, iz = st.pz + mz * u;
          const side = (ix - gx) * -tz + (iz - gz) * tx;
          if (side <= g.halfWidth + 0.3 && side >= -g.halfWidth - 0.3) {
            racer.nextGate = gi + 1;
            g.passed.add(racer.id != null ? racer.id : racer);
            st.missIdx = -1;
            TT.emit('gate', { racer, index: gi });
            gi++;
          }
        }
      }
      if (gi < ng) {
        const g = gates[gi];
        if (s > g.s + 12) {
          if (st.missIdx !== gi) { st.missIdx = gi; TT.emit('gateMissed', { racer, index: gi }); }
        } else if (s < g.s && st.missIdx === gi) st.missIdx = -1; // nouvelle tentative
      }
      if (racer.isPlayer) showPlayerGate(racer.nextGate | 0);

      // --- requins : collision avec rebond et ralentissement, cooldown 3 s ---
      if (!done && st.sharkCD <= 0) {
        for (let i = 0; i < sharkRT.length; i++) {
          const r = sharkRT[i];
          const sh = r.pub.position;
          const dx = sp.x - sh.x, dz = sp.z - sh.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= SHARK_R * SHARK_R || sp.y > sh.y + 1.6 || (tube && sp.y < sh.y - 4)) continue; // on peut sauter par-dessus !
          const d = Math.sqrt(d2) || 1e-3;
          const nx = dx / d, nz = dz / d;
          // vrai ralentissement (sans arrêt net) + petite vrille douce ; aucune pénalité de temps
          softBounce(ski, nx, nz, (SHARK_R - d) * 0.5, 0.55, 1.6);
          ski.stun = Math.max(ski.stun || 0, 0.9);
          if (ski.angularVelocity) ski.angularVelocity.y += (dx * (ski.velocity ? ski.velocity.z : 0) - dz * (ski.velocity ? ski.velocity.x : 0) >= 0 ? 1 : -1) * 1.6;
          r.vx -= nx * 4; r.vz -= nz * 4; // le requin fait un écart…
          r.dive = 1.2;                     // … et plonge brièvement
          st.sharkCD = 3;
          TT.emit('sharkHit', { ski, racer, position: sh.clone() });
          break;
        }
      }

      // --- pickups : réservés au joueur (les IA passent à travers, sans effet) ---
      if (!done && racer.isPlayer) {
        for (let i = 0; i < pickRT.length; i++) {
          const b = pickRT[i];
          if (!b.pub.active) continue;
          const bp = b.pub.position;
          const dx = sp.x - bp.x, dz = sp.z - bp.z;
          if (dx * dx + dz * dz >= 9 || Math.abs(sp.y - bp.y) > 3.5) continue;
          const type = b.pub.type;
          if (type === 'bonus') {
            ski.boost = Math.max(ski.boost || 0, cfg.boostDuration); // supervitesse seulement, pas de bonus de temps
            TT.emit('bonus', { ski, racer, position: bp.clone() });
          } else {
            if (racer.item != null) continue; // un seul objet à la fois
            racer.item = type;
            TT.emit('itemPickup', { racer, type, position: bp.clone() });
          }
          b.pub.active = false;
          b.timer = b.respawn;
          b.sv = 4; // petit « pop » avant de disparaître
        }
      }

      // --- boost pads (tout le monde) ---
      for (let i = 0; i < padRT.length; i++) {
        if (st.padCD[i] > 0) { st.padCD[i] -= dt; continue; }
        const p = padRT[i];
        const dx = sp.x - p.x, dz = sp.z - p.z;
        if (dx * dx + dz * dz > 64) continue;
        let strength;
        if (p.ramp) {
          // pad du tremplin : sur le pont, dans la zone du pad
          const h = rampLocal(p.ramp.phys, sp.x, sp.y, sp.z, _rl);
          if (_rl.u < RAMP.padU0 - 0.6 || _rl.u > RAMP.padU1 + 0.6 || _rl.l > p.hx || _rl.l < -p.hx || _rl.y > h + 1.4 || _rl.y < h - 0.8) continue;
          ski.boost = Math.max(ski.boost || 0, 2.2);
          strength = 1;
          if (typeof ski.boostKick === 'function') ski.boostKick(RAMP_PAD_DV, RAMP_BOOST_CAP, strength);
        } else {
          const along = dx * p.tx + dz * p.tz, side = dx * -p.tz + dz * p.tx;
          if (along > p.hz || along < -p.hz || side > p.hx || side < -p.hx || sp.y > p.pub.position.y + 1.4 || (tube && sp.y < p.pub.position.y - 4)) continue;
          ski.boost = Math.max(ski.boost || 0, 1.8);
          strength = 0.75;
          if (typeof ski.boostKick === 'function') ski.boostKick(PAD_DV, BOOST_CAP, strength);
        }
        st.padCD[i] = 1;
        TT.emit('boostPad', { racer, ski, position: p.pub.position, strength, onRamp: !!p.ramp });
      }

      // --- bateaux : collision douce, ralentit (×0.8), rebondit, le bateau tangue/tourne ---
      for (let i = 0; i < boatRT.length; i++) {
        if (st.boatCD[i] > 0) st.boatCD[i] -= dt;
        const b = boatRT[i];
        const bp = b.pub.position;
        const rr = b.pub.radius + 1.2;
        const dx = sp.x - bp.x, dz = sp.z - bp.z;
        if (dx > rr || dx < -rr || dz > rr || dz < -rr) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr || sp.y > bp.y + 2.5 || (tube && sp.y < bp.y - 4)) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const nx = dx / d, nz = dz / d;
        const fresh = st.boatCD[i] <= 0;
        let vin;
        if (slide) vin = glanceBounce(ski, nx, nz, (rr - d) * 0.8, fresh, racer.progress);
        else vin = softBounce(ski, nx, nz, (rr - d) * 0.7, fresh ? 0.8 : 1, fresh ? 1.8 : 0.3);
        b.ox -= nx * (rr - d) * 0.3; b.oz -= nz * (rr - d) * 0.3;
        if (fresh) {
          st.boatCD[i] = 1;
          const speed = Math.max(vin, 2);
          b.vx -= nx * speed * 0.35; b.vz -= nz * speed * 0.35;
          b.spinV += (dx * b.rz - dz * b.rx >= 0 ? 1 : -1) * (0.8 + speed * 0.12);
          b.rockV += (i & 1 ? 1 : -1) * (1.5 + speed * 0.2);
          TT.emit('boatBump', { racer, type: b.pub.type, position: bp.clone(), speed });
        }
      }

      // --- piliers de portes (gonflables) : petit rebond ---
      for (let i = 0; i < pillarList.length; i++) {
        const p = pillarList[i];
        const dx = sp.x - p.x, dz = sp.z - p.z;
        const rr = 2.3;
        if (dx > rr || dx < -rr || dz > rr || dz < -rr) continue;
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr || sp.y > p.y + 7 || (tube && sp.y < p.y - 4)) continue;
        if (p.side) { // tube : le pilier est contre le verre → il renvoie doucement vers le milieu, sans arrêter
          const T = pr.tangent, nx = T.z * p.side, nz = -T.x * p.side, vn = ski.velocity ? ski.velocity.x * nx + ski.velocity.z * nz : 0;
          const pen = Math.min(0.12, rr - Math.sqrt(d2));
          sp.x += nx * pen; sp.z += nz * pen;
          if (vn < 1.5 && ski.velocity) { ski.velocity.x += nx * (1.5 - vn); ski.velocity.z += nz * (1.5 - vn); }
          continue;
        }
        const d = Math.sqrt(d2) || 1e-3;
        const fresh = st.pillarCD <= 0;
        const vin = softBounce(ski, dx / d, dz / d, rr - d, fresh ? 0.9 : 1, fresh ? 1.2 : 0.2);
        if (fresh) {
          st.pillarCD = 0.8;
          TT.emit('buoyHit', { ski, racer, position: new V3(p.x, sp.y, p.z), speed: Math.max(vin, 1) });
        }
      }

      // --- arrivée : franchissement de finishS, toutes les portes passées ---
      if (!racer.finished && (racer.nextGate | 0) >= ng) {
        const ps = st.prevS;
        if (ps === ps && ps < finishS && s >= finishS && ps > finishS - 60 && Math.abs(pr.lateral) < HALF + 14) {
          racer.finished = true;
          TT.emit('finish', { racer });
        }
      }

      // --- vortex ---
      if (racer.finished && !racer.inVortex) {
        const dx = sp.x - vp.x, dz = sp.z - vp.z;
        const ps = st.prevS;
        const through = ps === ps && ps < vortexS && s >= vortexS && Math.abs(pr.lateral) < VORTEX_RADIUS + 2;
        if (dx * dx + dz * dz < vr2 || through) {
          racer.inVortex = true;
          TT.emit('vortex', { racer });
        }
      }
      st.prevS = s;
      st.px = sp.x; st.pz = sp.z; st.hasPrev = true;
    }
  };

  // ---------------------------------------------------------------------------
  // Tourbillons : rotation + aspiration + couple de lacet (appelé à chaque pas physique)
  // ---------------------------------------------------------------------------
  const SWIRL_ACC = 9;     // m/s² tangentiel au centre
  const SWIRL_VMAX = 13;   // vitesse de rotation max (m/s)
  const PULL_ACC = 3.2;    // m/s² d'aspiration au centre (< poussée plein gaz → on peut sortir)
  const YAW_ACC = 1.8;     // rad/s² de couple de lacet au centre

  C.applyForces = function (racers, dt) {
    if (!racers || !(dt > 0)) return;
    if (river) {
      for (let j = 0; j < racers.length; j++) {
        const r = racers[j], ski = r && r.ski;
        if (!ski || !ski.velocity || r.inVortex || !r.progress || !r.progress.tangent) continue;
        if (ski.state && ski.state.airborne) continue;
        const a = currentAcc(r.progress.s) * dt, t = r.progress.tangent;
        ski.velocity.x += t.x * a;
        ski.velocity.z += t.z * a;
      }
    }
    const wp = C.whirlpools;
    for (let j = 0; j < racers.length; j++) {
      const ski = racers[j] && racers[j].ski;
      if (!ski || !ski.position || !ski.velocity) continue;
      const p = ski.position, v = ski.velocity;
      for (let k = 0; k < wp.length; k++) {
        const w = wp[k];
        const dx = p.x - w.x, dz = p.z - w.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= w.radius * w.radius || (tube && p.y < -6)) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const f = 1 - d / w.radius;
        const g = Math.pow(f, 0.7);
        const rx = dx / d, rz = dz / d;
        const spin = w.spin || 1;
        const tx = rz * spin, tz = -rx * spin; // spin +1 = sens trigo vu du dessus
        const vt = v.x * tx + v.z * tz;
        const vmax = SWIRL_VMAX * (0.35 + 0.65 * g);
        if (vt < vmax) {
          const a = Math.min(SWIRL_ACC * g * dt, vmax - vt);
          v.x += tx * a; v.z += tz * a;
        }
        const pull = PULL_ACC * g * dt;
        v.x -= rx * pull; v.z -= rz * pull;
        if (ski.angularVelocity) ski.angularVelocity.y += spin * YAW_ACC * g * dt;
      }
    }
  };
})();
