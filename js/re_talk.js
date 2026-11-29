// TOUTATOUR — niveau 9 « Île de Ré » : les petits Eliot et les Alma se parlent (vraie voix + bulles, via TT.Talk).
// - le joueur croise son double (Alma ↔ Alma figurante, Eliot ↔ petit Eliot) : ils dialoguent, le pilote parle aussi ;
// - les autres pilotes : un « Salut ! » rigolo avec un figurant ;
// - deux figurants voisins (Eliot–Eliot, Alma–Eliot, Alma–Alma) bavardent quand le joueur passe (15–30 m, à l'écran).
// Un seul dialogue à la fois, pauses entre deux, jamais pendant le compte à rebours.
// API : TT.ReTalk.attach({ P, swimmers, buddies, almas, twin, hush }) · update(dt, camera, racers) · detach()  (appelés par re_life.js)
(function () {
  'use strict';
  const TT = window.TT;
  if (!TT || !window.THREE) return;
  const V3 = THREE.Vector3;

  // ---------------------------------------------------------------------------
  // Répliques (≤ 60 caractères). Les deux interlocuteurs parlent chacun leur tour.
  // ---------------------------------------------------------------------------
  // le joueur rencontre son double (qui commence : tiré au sort)
  const DOUBLE = {
    alma: [
      ["Hé ! T'as ma tête !", "Non, c'est toi qui as MA tête !", 'On échange ? Je te donne mes couettes !', "Pas besoin, j'ai les mêmes !"],
      ["C'est moi la vraie Alma !", "Non, c'est moi la vraie Alma !", 'Bon. On est deux vraies. Trop bien !'],
      ['Tu es mon reflet dans l\'eau ?', 'Non, je suis ta jumelle surprise !', "Alors c'est moi la grande sœur !", 'De deux secondes, hein !'],
      ['Coucou moi !', 'Coucou moi aussi !', "C'est bizarre de se dire coucou à soi-même.", 'Coucou quand même !'],
      ['Devine ce que je vais dire !', "« J'ai faim ! »", 'Trop forte ! Tu lis dans ma tête !', "Normal, c'est aussi la mienne !"],
      ['Mes couettes sont plus belles que les tiennes !', 'Ce sont les mêmes couettes !', 'Oui, mais les miennes sont mouillées !'],
      ["Alma, tu fais quoi dans l'eau ?", 'Je joue avec les poissons !', "Ils t'ont reconnue ?", "Ils m'ont prise pour un poisson-clown !"],
      ['Si maman nous voit, elle va bugger !', "Elle va dire : « J'ai deux filles ? »", 'Et on aura deux glaces chacune !'],
      ['Attention, une vague de 18 mètres !', "Pas de souci, j'ai mes brassards licorne !", 'Des brassards licorne ? Moi aussi !'],
      ["Un crabe m'a pincé l'orteil !", 'Et il a dit pardon ?', 'Oui : « Pince-moi, je rêve ! »', "C'est pas lui qui devait dire ça !"],
      ['Une mouette a fait caca sur mon chapeau !', "Mais t'as pas de chapeau…", 'Maintenant si : un chapeau caca !', 'Beurk ! Garde-le, ton chapeau !'],
      ["Qu'est-ce qui est jaune et qui attend ?", 'Jonathan !', 'Zut, tu connais toutes mes blagues !', 'Normal, je suis toi !'],
      ['Je vais à Trousse-Chemise, tu viens ?', 'On va trousser des chemises ?', 'Non ! On va manger des moules-frites !'],
      ['Course jusqu\'au phare des Baleines ?', "D'accord ! La perdante mange une huître !", 'Crue ? Beurk ! Je vais gagner, alors !'],
      ["T'as vu Eliot ? Il est partout !", "Oui, il y en a cent sur l'île !", 'Et tous en slip de bain !'],
      ['Ma glace a fondu dans ma main.', 'La mienne aussi ! Glace-soupe !', 'Soupe à la fraise ! Miam !'],
      ['Si je fais une grimace, tu la fais aussi ?', 'Évidemment, je suis ton double !', 'Bleeeuh !', 'Bleeeuh ! Hihi !'],
      ["Moi j'ai un jet ski. Et toi ?", "Moi, j'ai une algue sur la tête !", 'Trop la classe !'],
      ['Comment on sait qui est qui ?', "Facile : moi j'ai du sable dans le nez !", 'Ah… moi aussi, en fait.'],
      ['Je suis la plus rapide de l\'île !', 'Moi aussi ! On est deux plus rapides !', 'Alors on gagne toutes les deux !'],
      ["Psst, Alma ! C'est toi ou c'est moi ?", 'Je crois que c\'est nous !', 'Ouf, ça me rassure.'],
      ['Tu veux un câlin mouillé ?', 'Oh oui ! Splash !', 'On est trempées toutes les deux ! Hihi !'],
      ['On dit que les jumelles ont un code secret.', 'Le nôtre, c\'est : « prout de crabe » !', 'Chut ! Il ne faut pas le dire !'],
    ],
    eliot: [
      ["Hé ! T'as ma tête !", "Et toi, t'as mon slip de bain !", "C'est le même, banane !"],
      ["C'est moi le vrai Eliot !", "Non, c'est moi le vrai Eliot !", 'Et lui, là-bas ? Et lui ? Et lui ?', 'Oh là là… on est au moins cent !'],
      ["Pourquoi t'as un jet ski et pas moi ?", "Je suis l'Eliot de la course !", "Moi, je suis l'Eliot des châteaux de sable !"],
      ['Joli slip de bain !', "Merci, c'est le même que le tien !", "C'est pour ça qu'il est si joli !"],
      ["Quel est le comble pour un crabe ?", 'Je sais : marcher droit !', "Tu connais toutes mes blagues !", 'Normal, je suis toi !'],
      ["J'ai fait un château de sable géant !", 'Et la mer l\'a mangé ?', "Oui… elle avait faim de château !"],
      ['Si tu es moi, tu sais à quoi je pense ?', 'À une glace au chocolat !', 'Trop fort ! Avec plein de chantilly !'],
      ["Une mouette m'a fait caca sur la tête !", "À moi aussi ! C'était la même ?", 'Elle vise que les Eliot, celle-là !'],
      ['Eliot ! Une vague de 18 mètres !', "C'est plus haut que le phare ?", "Presque ! Mais j'ai pas peur !", 'Moi non plus… enfin, un tout petit peu.'],
      ['Tu as déjà mangé une huître ?', 'Oui, ça glisse comme une limace !', 'Beurk ! Moi j\'adore !'],
      ['Concours de grimaces ?', "D'accord ! Bleuuuh !", 'Hé ! Tu as fait la même que moi !'],
      ["Je m'appelle Eliot. Et toi ?", 'Eliot aussi !', 'Quelle coïncidence !', 'Pas tant que ça : regarde, Eliot partout !'],
      ['Tu crois qu\'Alma va nous reconnaître ?', "Elle va crier : « Trop d'Eliot ! »", 'Et elle va tous nous éclabousser !'],
      ['Tu connais la brasse du crabe ?', "Non, c'est quoi ?", 'On nage de côté en faisant clic-clac !', 'Clic-clac ! Trop facile !'],
      ["Pourquoi t'es tout bronzé ?", "Je suis pas bronzé, je suis plein de sable !"],
      ['Moi, je suis le roi des vagues !', 'Moi aussi ! On partage la couronne ?', "D'accord : un jour chacun !"],
      ["Un crabe m'a pincé le doigt de pied !", 'Je sais, tu as crié comme une mouette !', 'Kiaaa ! Comme ça ?', 'Exactement ! Kiaaa !'],
      ['Je vais à Trousse-Chemise !', 'Pour trousser ta chemise ?', "J'ai pas de chemise, j'ai qu'un slip !"],
      ["T'as la même voix que moi !", "Non, c'est toi qui as la mienne !", "Arrête, ça me donne le tournis !"],
      ['Mon jet ski fait vroum ! Et toi ?', 'Moi, ma bouée fait pouet !', 'Pouet pouet ! Trop bien !'],
      ["Il y a combien d'Eliot sur cette île ?", "J'ai arrêté de compter à mille !", 'Et ils veulent tous des moules-frites !'],
      ['Tu viens au phare des Baleines ?', 'Il y a des baleines, là-bas ?', 'Non, juste un phare et des mouettes !'],
      ['On échange nos places ? Toi la course !', "D'accord ! Et toi, tu gardes mon seau.", 'Marché conclu, Eliot !'],
    ],
  };
  // deux figurants : [premier, deuxième, premier…] ; AE : 'A' ou 'E' en tête dit qui commence
  const KID = [
    ["Quel est le comble pour un crabe ?", 'Je sais pas !', 'Marcher droit !'],
    ['Pourquoi les plongeurs plongent en arrière ?', 'Pourquoi ?', 'Sinon, ils tombent dans le bateau !'],
    ["Qu'est-ce qui est vert et qui fait vroum ?", 'Je sais pas…', 'Une algue en jet ski !'],
    ['Ma glace a fondu sur mes pieds !', 'Lèche tes doigts de pied !', 'Beurk ! Bon… elle était à la vanille.'],
    ['La mer a mangé mon château !', 'Elle avait faim, la mer.', 'Demain, je lui fais un gâteau de sable !'],
    ['Regarde, ce crabe me fait coucou !', 'Non, il veut te pincer le nez !', 'Aïe ! Il me fait un bisou-pince !'],
    ['T\'as vu la vague ? Grande comme un immeuble !', "C'est la tempête, au sud de l'île !", 'On reste ici, on fait un château !'],
    ['Pourquoi la mouette tourne au-dessus de nous ?', 'Pour nous dire bonjour ?', 'Non… elle cherche une cible ! Courez !'],
    ['Tu préfères les moules ou les huîtres ?', 'Les frites !', "C'est pas un coquillage, ça !"],
    ["J'ai trouvé une perle dans une huître !", 'Une vraie ?', "Non, c'est un caillou… mais il brille !"],
    ["J'ai du sable partout !", 'Partout partout ?', 'Même dans les oreilles. Ça fait la mer !'],
    ["Qu'est-ce qui est jaune et qui court vite ?", 'Je donne ma langue au chat !', 'Un citron pressé !'],
    ['Pourquoi les phares sont si grands ?', 'Pour voir les bateaux de loin ?', 'Non, pour chatouiller les nuages !'],
    ["J'apprends à parler aux mouettes.", 'Et elles disent quoi ?', 'Kiaa ! Ça veut dire : « T\'as une frite ? »'],
    ['Pourquoi le petit crabe est triste ?', 'Pourquoi ?', 'Sa maman est une pince-sans-rire !'],
    ["Qu'est-ce qu'une vache sur un jet ski ?", 'Je sais pas !', 'Du lait secoué ! Hihi !'],
    ["Fais pas pipi dans l'eau, hein !", "Mais non ! Je fais… de l'eau tiède.", 'Beurk ! Je vais nager plus loin !'],
    ['On joue à chat ?', "D'accord ! C'est toi le crabe !", 'Clic-clac, je vais te pincer !'],
    ['Pourquoi tu cours en zigzag ?', 'Pour éviter les cacas de mouette !', 'Bonne technique !'],
    ['Que dit une moule à sa copine ?', 'Je sais pas…', '« Reste collée, on est bien ! »'],
    ['Pourquoi les poissons n\'aiment pas le poivre ?', 'Pourquoi ?', 'Parce qu\'il les fait éternuer sous l\'eau !'],
    ['Tu sais faire la planche ?', 'Oui ! Regarde, je suis une frite !', 'Une frite de mer ! Trop bien !'],
    ['T\'as entendu le jet ski ? VROUM !', "C'est la course ! Ils vont super vite !", 'Plus vite qu\'un crabe en retard !'],
    ["Un jour, j'aurai un jet ski.", 'Moi, une baleine apprivoisée !', "D'accord. On fera la course !"],
  ];
  const EE = [
    ['Hé ! Tu t\'appelles comment ?', 'Eliot. Et toi ?', 'Eliot aussi ! Tope là !'],
    ['Ton slip de bain est trop beau !', 'Le tien aussi ! On est jumeaux de slip !'],
    ['Eliot, tu me prêtes ta pelle ?', "Oui, Eliot ! Si tu me prêtes ton seau.", 'Marché conclu, Eliot !'],
    ["On est combien d'Eliot sur cette plage ?", 'Un, deux, trois… plein !', 'Plein, c\'est beaucoup !'],
    ['Eliot ! Ta maman t\'appelle !', 'Laquelle ? On a tous la même !', 'Ah oui. Bon, on y va tous ?'],
  ];
  const AE = [
    ['A', 'Coucou Eliot ! Tu viens nager ?', 'Oui ! Attends, je mets mes brassards !'],
    ['A', "Eliot ! Lequel tu es ? Il y en a partout !", "Le vrai ! Celui qui a du sable dans le nez !"],
    ['E', 'Alma ! Une mouette a fait caca sur ma tête !', 'Il paraît que ça porte bonheur !', 'Alors je suis super chanceux !'],
    ['A', 'Eliot, tu fais quoi ?', 'Je creuse jusqu\'au centre de la Terre !', 'Rapporte-moi un caillou tout chaud !'],
    ['E', 'Alma, on fait un château de sable ?', 'Oui ! Avec une tour pour les crabes !', 'Et une piscine pour les poissons !'],
    ['A', 'Eliot, regarde : je fais l\'étoile de mer !', 'Et moi la moule. Je bouge plus.', 'Bravo, c\'est très ressemblant !'],
    ['E', 'Alma, tes couettes, elles flottent ?', 'Oui ! Ce sont des bouées à cheveux !'],
  ];
  const AA = [
    ['Alma ? Mais c\'est moi, Alma !', 'Moi aussi ! On est jumelles de couettes !'],
    ['On joue à qui éclabousse le plus ?', 'Prête ? Splash !', 'Splash splash ! Gagné !'],
    ['T\'as vu tous ces petits Eliot ?', 'On dirait une collection !', 'Il en manque un en slip à pois !'],
    ['On chante une chanson ?', 'Les crabes, les moules, la la la !', 'Trop beau ! On fait un disque !'],
    ['Qui de nous deux est la plus jolie ?', 'Toutes les deux, on est pareilles !', 'Ah oui. Égalité, alors !'],
  ];
  // pilote ↔ figurant (pas son double) : le pilote commence ; {N} pilote, {F} figurant
  const HELLO = [
    ['Salut ! Moi, c\'est {N} !', 'Salut {N} ! Tu as une drôle de tête !', 'Merci ! C\'est ma tête de course !'],
    ['Coucou !', 'Waouh ! Tu viens d\'où, toi ?', 'De très loin ! En jet ski, vroum !'],
    ['Salut ! Tu as vu un crabe ?', 'Oui, il est parti pincer un touriste !', 'Le coquin !'],
    ['Tu me prêtes ta pelle ?', 'Si tu me fais faire un tour de jet ski !', 'Promis, après la course !'],
    ['Salut ! Il y a des mouettes, ici ?', 'Oui ! Attention à ta tête, {N} !', 'Oh non, pas encore !'],
    ['C\'est où, le phare des Baleines ?', 'Tout au bout de l\'île ! Tu peux pas le rater.', 'Merci ! Vroum !'],
    ['Salut ! Tu fais un château ?', 'Oui, mais la mer le mange tout le temps !', 'Fais-le plus haut que la mer !'],
    ['Coucou ! Tu veux une huître ?', 'Non merci ! Je préfère les frites !'],
    ['Hé, c\'est toi {F} ?', 'Oui ! Et toi, tu es {N} !', 'Tout le monde me connaît ! Trop fort !'],
    ['Bonjour ! Il fait beau, hein ?', 'Oui, mais au sud, il y a une tempête !', 'Je sais, j\'en viens… tout mouillé !'],
    ['Salut ! Tu veux faire la course ?', 'D\'accord ! Moi à la nage, toi en jet ski ?', 'Euh… je crois que je vais gagner.'],
  ];

  // voix (pitch, rate) des pilotes ; Alma plus aiguë qu'Eliot
  const VOX = { eliot: [1.55, 1.05], alma: [1.9, 1.1], malo: [1.2, 1.1], lena: [1.75, 1.0], sacha: [0.9, 0.92], noe: [1.35, 1.15] };
  const NAME = { eliot: 'Eliot', alma: 'Alma' };

  // tirage sans répétition rapprochée
  function bag(list) {
    const idx = list.map((_, i) => i);
    let k = idx.length, last = -1;
    return () => {
      if (k >= idx.length) {
        for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
        if (idx[0] === last && idx.length > 1) { idx[0] = idx[1]; idx[1] = last; }
        k = 0;
      }
      last = idx[k++];
      return list[last];
    };
  }
  const pick = {
    alma: bag(DOUBLE.alma), eliot: bag(DOUBLE.eliot), KID: bag(KID), EE: bag(EE), AE: bag(AE), AA: bag(AA), HELLO: bag(HELLO),
  };

  // ---------------------------------------------------------------------------
  // état
  // ---------------------------------------------------------------------------
  const R_DOUBLE = 30, R_FIG = 30, R_MIN = 3;
  let S = null; // { eliots, pairs, almas, twin, hush }
  let t = 0, tick = 0, tNext = 0, helloNext = 0;
  let active = 0, actA = null, actB = null, actP = null, actGap = 8;
  const _a = new V3(), _b = new V3(), _pp = new V3(), _pr = new V3();
  const hash = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };

  const BUDDY = { duckT: 0 };
  function figOf(o, sw) {
    const h = hash(o.x, o.z);
    return { kind: 'eliot', o, sw, A: null, k: -1, at: { x: o.x, y: o.y + o.s * 1.12, z: o.z }, pitch: 1.42 + h * 0.3, rate: 1 + ((h * 7) % 1) * 0.15, cd: 0 };
  }
  function almaOf(A, k, twin) {
    const parts = A.m.userData && A.m.userData.parts;
    return { kind: 'alma', o: null, sw: null, A, k, twin: !!twin, at: (parts && parts.head) || A.m, pitch: twin ? 1.84 : k ? 1.78 : 1.98, rate: 1.08 + k * 0.04, cd: 0 };
  }

  function attach(d) {
    detach();
    if (!d || !d.P) return;
    const swimOf = new Map();
    for (const sw of d.swimmers || []) swimOf.set(sw.o, sw);
    const eliots = [];
    for (const o of d.P.list) if (o.eliot) eliots.push(figOf(o, swimOf.get(o) || null));
    for (const o of d.buddies || []) eliots.push(figOf(o, BUDDY)); // nageurs à côté d'Alma (ne plongent jamais)
    // paires de petits Eliot voisins (≤ 7 m)
    const pairs = [];
    for (let i = 0; i < eliots.length; i++) {
      for (let j = i + 1; j < eliots.length; j++) {
        const a = eliots[i].o, b = eliots[j].o;
        const d2 = (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
        if (d2 < 49 && d2 > 0.5) pairs.push([eliots[i], eliots[j]]);
      }
    }
    const almas = (d.almas || []).map((A, k) => almaOf(A, k, false));
    const twin = d.twin ? almaOf(d.twin, 2, true) : null;
    S = { eliots, pairs, almas, twin, hush: d.hush || null };
    t = 0; tick = 0; tNext = 3; helloNext = 0;
  }
  function detach() {
    if (active && TT.Talk && TT.Talk.stopDialog) TT.Talk.stopDialog(active);
    S = null;
    active = 0; actA = actB = actP = null;
  }

  // position monde (tête) d'un figurant ; false s'il n'est pas visible
  function posOf(f, out) {
    if (f.kind === 'alma') {
      if (!f.A.m.visible || !f.A.spot && !f.twin) return false;
      f.at.getWorldPosition(out);
      return true;
    }
    const o = f.o;
    if (f.sw) {
      if (f.sw.duckT === 1) return false; // a plongé (jet ski trop près)
      f.at.y = (TT.Water && TT.Water.heightAt ? TT.Water.heightAt(o.x, o.z) : 0) + o.s * 0.55;
    }
    out.set(f.at.x, f.at.y, f.at.z);
    return true;
  }
  function onScreen(p, camera) {
    _pr.copy(p).project(camera);
    return _pr.z > -1 && _pr.z < 1 && Math.abs(_pr.x) < 0.88 && _pr.y > -0.75 && _pr.y < 0.8;
  }
  const d2xz = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  const nameOf = (f) => (f.kind === 'alma' ? 'Alma' : 'Eliot');
  const lineOf = (f, text) => ({ who: f.at, text, pitch: f.pitch, rate: f.rate, dy: f.kind === 'alma' ? 0.62 : 0 });

  function riderOf(pl) {
    const rd = pl.model && pl.model.userData && pl.model.userData.rider;
    return rd || pl.model || null;
  }
  function playerSpk(pl, rider) {
    const id = pl.character && pl.character.id;
    const v = VOX[id] || [1.5, 1.05];
    const parts = rider.userData && rider.userData.parts;
    return { who: (parts && parts.head) || rider, pitch: v[0], rate: v[1], dy: 0.5, id, name: (pl.character && pl.character.name) || 'Moi' };
  }
  const fill = (s, N, F) => s.replace(/\{N\}/g, N).replace(/\{F\}/g, F);

  function start(lines, a, b, p, gap) {
    const id = TT.Talk.dialog(lines);
    if (!id) return false;
    active = id; actA = a; actB = b; actP = p;
    // ces figurants se taisent un moment (pas toujours les mêmes)
    if (a) a.cd = t + 45;
    if (b) b.cd = t + 45;
    for (const f of [a, b]) if (f && f.kind === 'alma' && S.hush) { try { S.hush(f.k); } catch (e) {} }
    actGap = gap;
    return true;
  }

  // le joueur et son double (ou un figurant quelconque pour un « Salut ! »)
  function dialogWithPlayer(P, f, kind) {
    const lines = [];
    if (kind === 'double') {
      const src = pick[P.id]();
      const dblFirst = Math.random() < 0.5;
      // le double change un peu de voix pour qu'on les distingue
      const dp = Math.max(0, Math.min(2, f.pitch + (f.pitch >= P.pitch ? 0.08 : -0.08)));
      for (let i = 0; i < src.length; i++) {
        const dbl = (i % 2 === 0) === dblFirst;
        lines.push(dbl ? { who: f.at, text: src[i], pitch: dp, rate: f.rate, dy: f.kind === 'alma' ? 0.62 : 0 } : { who: P.who, text: src[i], pitch: P.pitch, rate: P.rate, dy: P.dy });
      }
      return start(lines, f, null, P, 9 + Math.random() * 4);
    }
    const src = pick.HELLO();
    for (let i = 0; i < src.length; i++) {
      const s = fill(src[i], P.name, nameOf(f));
      lines.push(i % 2 === 0 ? { who: P.who, text: s, pitch: P.pitch, rate: P.rate, dy: P.dy } : lineOf(f, s));
    }
    helloNext = t + 22;
    return start(lines, f, null, P, 8 + Math.random() * 4);
  }

  function tryPlayer(P, camera) {
    let best = null, bd = 1e18, bestDouble = false;
    const wantAlma = P.id === 'alma', wantEliot = P.id === 'eliot';
    const helloOk = t >= helloNext;
    const consider = (f, dbl) => {
      if (t < f.cd || !posOf(f, _a)) return;
      const d = d2xz(_a, _pp);
      if (d > R_DOUBLE * R_DOUBLE || d < R_MIN * R_MIN || !onScreen(_a, camera)) return;
      if (dbl !== bestDouble ? dbl : d < bd) { best = f; bd = d; bestDouble = dbl; }
    };
    for (const f of S.almas) consider(f, wantAlma);
    if (S.twin) consider(S.twin, wantAlma);
    if (wantEliot || helloOk) for (const f of S.eliots) if (Math.abs(f.o.x - _pp.x) < R_DOUBLE && Math.abs(f.o.z - _pp.z) < R_DOUBLE) consider(f, wantEliot);
    if (!best) return false;
    if (bestDouble) return dialogWithPlayer(P, best, 'double');
    if (!helloOk || Math.random() < 0.5) { helloNext = t + 6; return false; } // pas à chaque figurant
    return dialogWithPlayer(P, best, 'hello');
  }

  function figDialog(a, b, src, aFirst) {
    const lines = [];
    for (let i = 0; i < src.length; i++) {
      const f = (i % 2 === 0) === aFirst ? a : b;
      lines.push(lineOf(f, src[i]));
    }
    return start(lines, a, b, null, 6 + Math.random() * 4);
  }

  function tryFigs(camera) {
    const R2 = R_FIG * R_FIG;
    let ba = null, bb = null, bd = 1e18;
    const pairOk = (a, b) => {
      if (t < a.cd || t < b.cd || !posOf(a, _a) || !posOf(b, _b)) return -1;
      const d = d2xz(_a, _pp);
      if (d > R2 || d < 4 * 4 || d2xz(_b, _pp) > R2) return -1;
      if (!onScreen(_a, camera) || !onScreen(_b, camera)) return -1;
      return d;
    };
    // Alma ↔ sa jumelle, Alma ↔ le petit Eliot le plus proche (≤ 18 m)
    if (S.twin) for (const f of S.almas) { const d = pairOk(f, S.twin); if (d >= 0 && d < bd) { bd = d; ba = f; bb = S.twin; } }
    for (const f of S.almas) {
      if (!f.A.m.visible || !f.A.spot) continue;
      f.at.getWorldPosition(_b);
      let e = null, ed = 18 * 18;
      for (const g of S.eliots) { const d = d2xz(g.o, _b); if (d < ed) { ed = d; e = g; } }
      if (e) { const d = pairOk(f, e); if (d >= 0 && d < bd) { bd = d; ba = f; bb = e; } }
    }
    for (const pr of S.pairs) {
      const o = pr[0].o;
      if (Math.abs(o.x - _pp.x) > R_FIG || Math.abs(o.z - _pp.z) > R_FIG) continue;
      const d = pairOk(pr[0], pr[1]);
      if (d >= 0 && d < bd) { bd = d; ba = pr[0]; bb = pr[1]; }
    }
    if (!ba) return false;
    const r = Math.random();
    if (ba.kind === 'alma' && bb.kind === 'alma') return figDialog(ba, bb, r < 0.55 ? pick.AA() : pick.KID(), Math.random() < 0.5);
    if (ba.kind === 'alma') {
      if (r < 0.5) { const src = pick.AE(); return figDialog(ba, bb, src.slice(1), src[0] === 'A'); }
      return figDialog(ba, bb, pick.KID(), Math.random() < 0.5);
    }
    return figDialog(ba, bb, r < 0.3 ? pick.EE() : pick.KID(), Math.random() < 0.5);
  }

  function update(dt, camera, racers) {
    if (!S || !TT.Talk || !TT.Talk.dialog || !camera) return;
    t += dt;
    let pl = null;
    for (let i = 0; i < racers.length; i++) if (racers[i].isPlayer) { pl = racers[i]; break; }
    const D = TT._dbg;
    const st = D && D.getState ? D.getState() : '';
    if (active) {
      // fin de course, menus : la bulle ne doit pas rester figée (Talk.update n'est plus appelé)
      if (st !== 'race' && st !== 'countdown') TT.Talk.stopDialog(active);
      if (TT.Talk.dialogOn() !== active) { active = 0; actA = actB = actP = null; tNext = t + actGap; return; }
      // nageurs : la bulle suit l'eau ; Alma partie (hors de vue) ou joueur très loin : on coupe
      const okA = !actA || posOf(actA, _a), okB = !actB || posOf(actB, _b);
      const rd = pl && riderOf(pl);
      if (rd && rd.getWorldPosition) rd.getWorldPosition(_pp);
      if (!okA || !okB || (rd && actA && d2xz(_a, _pp) > 90 * 90)) TT.Talk.stopDialog(active);
      return;
    }
    tick -= dt;
    if (tick > 0) return;
    tick = 0.3;
    if (st !== 'race' || D.paused) return;
    if (t < tNext || TT.Talk.busy() || !pl || pl.finished || pl.inVortex) return;
    const rider = riderOf(pl);
    if (!rider || !rider.getWorldPosition) return;
    rider.getWorldPosition(_pp);
    const P = playerSpk(pl, rider);
    if (tryPlayer(P, camera)) return;
    tryFigs(camera);
  }

  TT.ReTalk = {
    attach, detach, update,
    debug: () => ({ S, t, tNext, helloNext, active, pools: { alma: DOUBLE.alma.length, eliot: DOUBLE.eliot.length, KID: KID.length, EE: EE.length, AE: AE.length, AA: AA.length, HELLO: HELLO.length } }),
    lines: { DOUBLE, KID, EE, AE, AA, HELLO },
  };
})();
