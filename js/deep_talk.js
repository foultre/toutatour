// TOUTATOUR — niveau 10 « Le Tunnel des Abysses » : les créatures parlent au joueur quand il file dans le tube
// (vraie voix + bulle, via TT.Talk). Chaque espèce a sa voix (hauteur, débit, voix française préférée) et sa petite
// signature sonore (TT.Audio.sfx 'sig…') jouée juste avant de parler.
// Choix de la créature : devant le joueur, à l'écran, celle qui restera visible pendant la phrase ; les espèces tournent.
// Une réplique ne revient qu'une fois la liste de l'espèce épuisée. 5 à 9 s entre deux prises de parole, une seule à la
// fois, coupé net à la sortie du tube ; bulle seule si le son est coupé ou sans synthèse vocale (géré par talk.js).
// API : TT.DeepTalk.start(L) · update(dt, { playerPos, insideK, racing, camera }) · stop()      (L : TT.DeepLife.build)
(function () {
  'use strict';
  const TT = window.TT;
  if (!TT || !window.THREE) return;

  // ---------------------------------------------------------------------------
  // Voix. re : voix de l'appareil préférée (iOS / macOS en ont une dizaine en français) ; sinon la voix habituelle,
  // que pitch et rate suffisent à différencier. dy : hauteur de la bulle au-dessus du centre de la créature (m).
  // ---------------------------------------------------------------------------
  const VOX = {
    pieuvre: { pitch: 1.15, rate: 0.98, re: /grand-?m|marie|audrey/i, sfx: 'sigPieuvre', delay: 380, dy: 2.4 },
    requin: { pitch: 0.2, rate: 1.05, re: /rocko|thomas/i, sfx: 'sigRequin', delay: 400, dy: 2 },
    baudroie: { pitch: 1.5, rate: 0.95, re: /shelley|aur[ée]lie|flo/i, sfx: 'sigBaudroie', delay: 340, dy: 2 },
    piranha: { pitch: 2, rate: 1.35, re: /eddy|sandy/i, sfx: 'sigPiranha', delay: 330, dy: 1 },
    crabe: { pitch: 0.85, rate: 1.2, re: /jacques|reed/i, sfx: 'sigCrabe', delay: 300, dy: 1 },
    tortue: { pitch: 0.75, rate: 0.65, re: /grand-?p/i, sfx: 'sigTortue', delay: 520, dy: 1.4 },
    poisson: { pitch: 1.85, rate: 1.15, re: /sandy|flo/i, sfx: 'sigPoisson', delay: 270, dy: 1 },
    baleine: { pitch: 0.1, rate: 0.62, re: /thomas|rocko|jacques/i, sfx: 'sigBaleine', delay: 620, dy: 4 },
  };
  // le joueur : même voix qu'à l'île de Ré
  const PILOT = { eliot: [1.55, 1.1], alma: [1.9, 1.12], malo: [1.2, 1.12], lena: [1.75, 1.05], sacha: [0.9, 1.0], noe: [1.35, 1.15] };

  // ---------------------------------------------------------------------------
  // Répliques : courtes (≤ 2,5 s à l'oral), le joueur passe à 20–35 m/s
  // ---------------------------------------------------------------------------
  const LINES = {
    pieuvre: [
      'Coucouuu ! Huit bras pour te faire coucou !',
      'Un câlin ? J\'en ai huit en stock !',
      'Tape-m\'en huit !',
      'Zut, j\'ai fait un nœud avec mes bras !',
      'J\'ai trois cœurs, et ils t\'aiment tous !',
      'Je joue du piano à huit mains !',
      'Reste goûter, j\'ai huit gâteaux !',
      'J\'ai perdu une chaussette. Sur huit !',
      'Oups, j\'ai encore lâché de l\'encre !',
      'Bisou ventouse ! Smouack !',
      'À cache-cache, je fais le rocher !',
      'Vas-y, je t\'applaudis huit fois !',
      'Bloub ! Ça veut dire bonjour !',
    ],
    requin: [
      'Tremble ! Euh… s\'il te plaît ?',
      'Je vais te cro… Atchoum !',
      'Graou ! Ça fait peur, non ?',
      'Je suis le roi des mers ! Aïe !',
      'Attention, je mords… dans mon goûter !',
      'Méchant, moi ? J\'ai un doudou !',
      'Gare à toi ! Oh, joli jet ski !',
      'Graou ! Pardon, j\'ai le hoquet !',
      'Mon cri fait peur : pouet ! Oh non…',
      'J\'ai trois cents dents à brosser, moi !',
      'Fuyez tous ! Euh… revenez !',
      'Je rôde… Zut, je suis perdu.',
      'Pas peur ? Bon, un bisou alors.',
    ],
    baudroie: [
      'C\'est moi, la star des abysses !',
      'Tu aimes ma lampe ? Sur mesure !',
      'Suis la lumière… elle est à moi !',
      'Un autographe ? Fais la queue !',
      'Ici, le soleil, c\'est moi.',
      'Chut… je tourne un film.',
      'Zéro pile, cent pour cent classe !',
      'Une photo ? J\'ai déjà le flash !',
      'J\'ai un secret… je brille !',
      'Veilleuse de luxe, à ton service.',
      'Dans le noir, on ne voit que moi !',
      'Ma lampe fait aussi disco !',
    ],
    piranha: [
      'Salut salut salut ! T\'as des chips ?',
      'J\'ai faim, j\'ai faim, j\'ai super faim !',
      'C\'est quoi ? Ça se mange ? Et ça ?',
      'Vite vite vite, je suis en retard !',
      'Moi, je mange ma soupe en une seconde !',
      'Prêt ? Partez ! Arrivé ! Gagné !',
      'J\'ai goûté le tube : c\'est pas bon !',
      'Moi, parler vite ? Non non non non !',
      'Un sandwich ! Deux ! Trois ! Dix !',
      'Miam miam miam ! Bonjour ! Miam !',
      'Regarde, je croque… une salade !',
      'Brosse à dents ! Vite ! J\'en ai plein !',
    ],
    crabe: [
      'Clac clac ! Et le clignotant, alors ?',
      'Moins vite ! Clac ! Je fais la sieste !',
      'Qui a mis un tuyau ici ? Clac clac !',
      'Clac ! Marcher droit ? Jamais !',
      'Priorité à droite ! Et à gauche ! Clac !',
      'Encore des vacanciers ! Clac clac !',
      'Bon, d\'accord… serre-moi la pince !',
    ],
    tortue: [
      'Doucement… j\'arrive.',
      'Tu roules trop vite.',
      'Moi aussi, je fonce.',
      'Attends-moi !',
      'J\'ai doublé une algue !',
      'Bonjour, et au revoir.',
    ],
    poisson: [
      'Blub ! Un humain en aquarium !',
      'J\'ai oublié ce que je voulais dire !',
      'T\'as vu ma crête ? C\'est du gel !',
      'Blub blub ! Ça veut dire : plus vite !',
      'C\'est humide, aujourd\'hui, non ?',
      'On fait la course ? Blub !',
      'Coucou ! Coucou ! On s\'est déjà vus ?',
    ],
    baleine: [
      'Bonjour, là-dedans !',
      'Je chante sous la douche.',
      'Chut… bébé dort.',
      'Ouh, ça chatouille !',
      'Un bonbon au plancton ?',
      'Bon voyage !',
    ],
  };

  // le joueur : s'exclame en voyant la créature (elle répond ensuite) ou lui répond
  const WOW = {
    pieuvre: ['Ouah, une pieuvre !', 'Huit bras ! Trop pratique !'],
    requin: ['Un requin ! Trop cool !', 'Quelles belles dents !'],
    baudroie: ['Ouah, un poisson-lampe !', 'Oh, une lumière !'],
    piranha: ['Un piranha ! Coucou !', 'Oh, un petit glouton !'],
    crabe: ['Oh, un crabe !', 'Regarde, un crabe !'],
    tortue: ['Oh, une tortue !'],
    poisson: ['Salut, les poissons !', 'Ouah, quelle crête !'],
    baleine: ['Ouah ! Une baleine !', 'Elle est immense !'],
  };
  const REPLY = {
    pieuvre: ['Coucou, coucou, coucou !', 'Je t\'aime aussi, pieuvre !', 'Trop chouette !'],
    requin: ['Même pas peur !', 'Il est trop chou !', 'Bien essayé, requin !'],
    baudroie: ['Trop la classe !', 'J\'en veux une pareille !'],
    piranha: ['J\'ai rien compris !', 'Pas de chips, pardon !', 'Doucement !'],
    crabe: ['Pardon, monsieur le crabe !', 'Clac clac aussi !'],
    tortue: ['Courage, tortue !', 'Tu vas y arriver !'],
    poisson: ['Salut, toi !', 'Blub aussi !'],
    baleine: ['Merci, baleine !', 'Quelle belle voix !'],
  };
  const FIRST = ['Ouaaah ! On roule sous la mer !', 'Un tube sous l\'eau ! Trop génial !', 'Ouaaah ! C\'est tout bleu !'];
  const AGAIN = ['C\'est reparti ! Plouf !', 'Encore un tube ! Youpi !', 'Re-bonjour, les poissons !', 'On replonge !'];

  const GIANT = ['Ouah ! Le tunnel géant !', 'Il est super long, celui-là !', 'Le dernier ! À fond !'];

  // mini-dialogues entre deux créatures : [qui commence, qui répond, répliques…]
  const DUOS = [
    ['requin', 'poisson', 'Je fais peur, hein ?', 'Non, tu fais des bulles !'],
    ['pieuvre', 'crabe', 'On se serre la pince ?', 'Clac ! Avec quel bras ?'],
    ['piranha', 'tortue', 'Allez, vite vite vite vite !', 'Oui… demain.'],
    ['baudroie', 'poisson', 'Admire, je brille !', 'Tu peux éteindre ? Je dors !'],
    ['requin', 'pieuvre', 'Je vais tous vous croquer !', 'Viens plutôt faire un câlin !'],
    ['piranha', 'requin', 'T\'as faim ? Moi j\'ai faim !', 'Moi, je veux une glace !'],
    ['crabe', 'tortue', 'Clac ! Avance, voyons !', 'Je suis à fond.'],
    ['baudroie', 'pieuvre', 'Un selfie avec moi ?', 'Oui ! Je tiens les huit téléphones !'],
    ['crabe', 'requin', 'Clac ! On se pousse, là !', 'Oh, pardon, monsieur le crabe.'],
    ['baudroie', 'requin', 'Bouh !', 'Aaah ! Maman !'],
    ['poisson', 'baleine', 'Tu nous chantes un truc ?', 'La la la !'],
    ['pieuvre', 'piranha', 'Tu veux un biscuit ?', 'Oui oui oui ! Oh, déjà fini !'],
    ['poisson', 'poisson', 'C\'est toi, Bubulle ?', 'Non, c\'est toi, Bubulle !'],
    ['pieuvre', 'pieuvre', 'Un câlin, ma chérie ?', 'D\'accord, mais qui démêle ?'],
  ];

  // ---------------------------------------------------------------------------
  // tirage sans remise : toute la liste passe avant qu'une réplique ne revienne (les sacs survivent d'une course à l'autre)
  // ---------------------------------------------------------------------------
  const bags = {};
  function draw(key, list) {
    const b = bags[key] || (bags[key] = { rest: [], last: -1 });
    if (!b.rest.length) {
      for (let i = 0; i < list.length; i++) b.rest.push(i);
      for (let i = b.rest.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; const t = b.rest[i]; b.rest[i] = b.rest[j]; b.rest[j] = t; }
      const e = b.rest.length - 1;
      if (e > 0 && b.rest[e] === b.last) { b.rest[e] = b.rest[0]; b.rest[0] = b.last; }
    }
    b.last = b.rest.pop();
    return list[b.last];
  }

  // ---------------------------------------------------------------------------
  // état
  // ---------------------------------------------------------------------------
  const STAR = { pieuvre: 1, requin: 1, baudroie: 1, piranha: 1 };
  const R_MAX = 80, AHEAD_MIN = 7, DUO_DIST = 45;
  const GAP_MIN = 5, GAP_MAX = 9; // s entre deux débuts de prise de parole
  const QUIET = 2.2; // s de silence au moins après la fin
  let L = null;
  let t = 0, tick = 0, tNext = 0, began = 0;
  let inTube = false, tubes = 0, sung = false, intro = false, playerNext = 0;
  let active = 0, mouth = -1, ducked = false;
  let nDuo = 0;
  const spoken = {}; // espèce → nombre de prises de parole dans la course (elles tournent)
  let lastKind = '', lastI = -1;
  // ancres des bulles (positions monde {x, y, z} suivies à chaque image) : joueur, créature A, créature B
  const ME = { x: 0, y: 0, z: 0, i: -1 };
  const A = { x: 0, y: 0, z: 0, i: -1 };
  const B = { x: 0, y: 0, z: 0, i: -1 };
  const _p = new THREE.Vector3(), _pr = new THREE.Vector3();
  let px = 0, pz = 0, fx = 0, fz = -1, speed = 0, hasPrev = false;
  let cam = null;

  function posOf(i, out) {
    const k = L.talkers[i];
    if (!k) return false;
    if (k.pos && isFinite(k.pos.x)) out.copy(k.pos);
    else if (k.group && k.group.getWorldPosition) k.group.getWorldPosition(out);
    else return false;
    return true;
  }
  function follow(a) {
    if (a.i < 0 || !L.talkers || !posOf(a.i, _p)) return;
    a.x = _p.x; a.y = _p.y; a.z = _p.z;
  }
  function setMouth(i) {
    if (i === mouth) return;
    if (L && L.setTalking) {
      try {
        if (mouth >= 0) L.setTalking(mouth, false);
        if (i >= 0) L.setTalking(i, true);
      } catch (e) {}
    }
    mouth = i;
  }
  function duck(on) {
    if (on === ducked) return;
    ducked = on;
    if (TT.Audio && TT.Audio.setTalk) TT.Audio.setTalk(on ? 1 : 0);
  }
  function panOf(a) {
    if (!cam) return 0;
    _pr.set(a.x, a.y, a.z).project(cam);
    return _pr.z > 1 ? 0 : Math.max(-0.8, Math.min(0.8, _pr.x * 0.8));
  }

  // --- construction des répliques
  function creature(kind, anchor, text) {
    const v = VOX[kind];
    return {
      who: anchor, text, pitch: v.pitch, rate: v.rate, voice: v.re, delay: v.delay, dy: v.dy, hold: 2100, hud: true,
      onStart: () => { if (TT.Audio && TT.Audio.sfx) TT.Audio.sfx(v.sfx, 0.9, panOf(anchor)); },
    };
  }
  function player(text) {
    let id = '';
    const D = TT._dbg;
    if (D && D.racers) for (let i = 0; i < D.racers.length; i++) if (D.racers[i].isPlayer) { id = (D.racers[i].character && D.racers[i].character.id) || ''; break; }
    const v = PILOT[id] || PILOT.eliot;
    return { who: ME, text, pitch: v[0], rate: v[1], dy: 2.3, hold: 1500, hud: true };
  }

  function begin(lines) {
    const id = TT.Talk.dialog(lines);
    if (!id) return false;
    active = id;
    began = t;
    duck(true);
    return true;
  }
  const LOC = { i: 0, t: 0, tube: 0, s: 0, u: 0, lat: 0, h: 0, grade: 0, dhds: 0, tx: 0, tz: -1, axisY: 0, r: 0 };
  function finish() {
    active = 0;
    A.i = B.i = -1;
    setMouth(-1);
    duck(false);
    // un tube ne dure qu'une dizaine de secondes : plutôt 5 s que 9, et sans traîner après l'exclamation d'entrée
    const r = Math.random();
    tNext = Math.max(began + GAP_MIN + (intro ? 0.1 : r * r) * (GAP_MAX - GAP_MIN), t + QUIET);
    intro = false;
  }
  // coupe net (sortie du tube, fin de course)
  function cut() {
    if (!active) return;
    const id = active;
    finish();
    if (TT.Talk && TT.Talk.stopDialog) TT.Talk.stopDialog(id);
  }

  // secondes avant la sortie du tube (99 si inconnu) : on ne commence pas une phrase qui serait coupée
  const _loc = {};
  function timeLeft() {
    try {
      const T = L.tube || (TT.Course && TT.Course.tubeInfo && TT.Course.tubeInfo());
      if (!T || !T.locate || !T.locate(ME.x, ME.y, ME.z, _loc)) return 99;
      return (T.tubes[_loc.tube].s1 - _loc.s) / Math.max(8, speed);
    } catch (e) { return 99; }
  }

  // --- choix de la créature : note la plus basse = la meilleure ; −1 si aucune
  // near (deep_life) : créature affichée et proche ; faux = position périmée ou trop loin
  // ahead : distance devant le joueur ; idéale : ce qu'il parcourt en ~1,6 s (la créature reste visible pendant la phrase)
  function rate(i, strict) {
    const k = L.talkers[i];
    if (!k || k.near === false || !LINES[k.kind] || (k.group && k.group.visible === false) || !posOf(i, _p)) return -1;
    const dx = _p.x - ME.x, dy = _p.y - ME.y, dz = _p.z - ME.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > R_MAX * R_MAX) return -1;
    const ahead = dx * fx + dz * fz;
    if (ahead < AHEAD_MIN) return -1;
    if (cam && strict) {
      _pr.copy(_p).project(cam);
      if (_pr.z < -1 || _pr.z > 1 || Math.abs(_pr.x) > 0.95 || Math.abs(_pr.y) > 0.95) return -1;
    }
    const ideal = Math.max(18, Math.min(42, speed * 1.6));
    // les vedettes du dessin d'abord, puis chacun son tour ; un peu de hasard
    let s = Math.abs(ahead - ideal) + 0.25 * Math.sqrt(d2) + 16 * (spoken[k.kind] || 0) + (STAR[k.kind] ? 0 : 14) + Math.random() * 16;
    if (k.kind === lastKind) s += 25;
    if (i === lastI) s += 25;
    return Math.max(0, s + 10);
  }
  function choose() {
    let best = -1, bs = 1e9;
    for (let i = 0; i < L.talkers.length; i++) {
      const s = rate(i, true);
      if (s >= 0 && s < bs) { bs = s; best = i; }
    }
    return best;
  }
  function noteKind(i) {
    const k = L.talkers[i].kind;
    spoken[k] = (spoken[k] || 0) + 1;
    lastKind = k;
    lastI = i;
  }

  // deux créatures proches l'une de l'autre, toutes deux devant : un mini-dialogue pas encore entendu
  function tryDuo(i) {
    if (!posOf(i, _p)) return false;
    const x = _p.x, y = _p.y, z = _p.z, ka = L.talkers[i].kind;
    for (let j = 0; j < L.talkers.length; j++) {
      if (j === i || rate(j, true) < 0) continue;
      posOf(j, _p);
      if ((_p.x - x) ** 2 + (_p.y - y) ** 2 + (_p.z - z) ** 2 > DUO_DIST * DUO_DIST) continue;
      const kb = L.talkers[j].kind;
      for (let n = 0; n < DUOS.length; n++) {
        const d = DUOS[(n + nDuo) % DUOS.length];
        const fwd = d[0] === ka && d[1] === kb;
        if (d.used || (!fwd && !(d[0] === kb && d[1] === ka))) continue;
        A.i = fwd ? i : j;
        B.i = fwd ? j : i;
        follow(A); follow(B);
        const lines = [];
        for (let m = 2; m < d.length; m++) lines.push(m % 2 ? creature(d[1], B, d[m]) : creature(d[0], A, d[m]));
        if (!begin(lines)) { A.i = B.i = -1; return false; }
        d.used = true;
        nDuo++;
        if (DUOS.every((q) => q.used)) for (let q = 0; q < DUOS.length; q++) if (DUOS[q] !== d) DUOS[q].used = false;
        noteKind(j);
        noteKind(i);
        return true;
      }
    }
    return false;
  }

  // une baleine apparaît : son chant, au loin, une fois par tube
  function songOfWhale() {
    for (let i = 0; i < L.talkers.length; i++) {
      const k = L.talkers[i];
      if (!k || k.kind !== 'baleine' || !k.near || !posOf(i, _p)) continue;
      sung = true;
      _pr.copy(_p);
      if (cam) _pr.project(cam);
      if (TT.Audio && TT.Audio.sfx) TT.Audio.sfx('whaleSong', 0.5, cam && _pr.z < 1 ? Math.max(-0.7, Math.min(0.7, _pr.x * 0.7)) : 0);
      return;
    }
  }

  function trySpeak() {
    const left = timeLeft();
    if (left < 3.2) return false;
    const i = choose();
    if (i < 0) return false;
    if (left > 6 && Math.random() < 0.3 && tryDuo(i)) return true;
    const kind = L.talkers[i].kind;
    A.i = i;
    follow(A);
    const r = Math.random(), lines = [];
    const chat = left > 5 && t >= playerNext; // le joueur ne s'en mêle pas à chaque fois
    if (chat && r < 0.3) lines.push(player(draw('wow:' + kind, WOW[kind])));
    lines.push(creature(kind, A, draw(kind, LINES[kind])));
    if (chat && r >= 0.3 && r < 0.6) lines.push(player(draw('rep:' + kind, REPLY[kind])));
    if (!begin(lines)) { A.i = -1; return false; }
    if (lines.length > 1) playerNext = t + 12;
    noteKind(i);
    return true;
  }

  // ---------------------------------------------------------------------------
  function start(life) {
    stop();
    L = life || null;
    t = tick = tNext = began = 0;
    inTube = false;
    tubes = 0;
    playerNext = 0;
    hasPrev = false;
    lastKind = '';
    lastI = -1;
    for (const k in VOX) spoken[k] = 0;
    // bruits et résonance du tube calculés maintenant (pas au premier plongeon)
    try { if (TT.Audio && TT.Audio.prepTube) TT.Audio.prepTube(); } catch (e) {}
  }
  function stop() {
    cut();
    setMouth(-1);
    duck(false);
    if (TT.Audio && TT.Audio.setTube) TT.Audio.setTube(0);
    L = null;
    inTube = false;
    cam = null;
  }

  function update(dt, c) {
    if (!L || !L.talkers || !c || !c.playerPos || !TT.Talk || !TT.Talk.dialog) return;
    const live = TT.Course && TT.Course.deepLife;
    if (live && live !== L) start(live); // décor reconstruit (nouvelle course) : on suit les nouvelles créatures
    t += dt;
    cam = c.camera || null;
    const p = c.playerPos;
    ME.x = p.x; ME.y = p.y; ME.z = p.z;
    // direction de marche lissée (la caméra en secours, à l'arrêt)
    if (hasPrev && dt > 1e-4) {
      const vx = (p.x - px) / dt, vz = (p.z - pz) / dt, v = Math.sqrt(vx * vx + vz * vz);
      if (v < 120) {
        speed += (v - speed) * Math.min(1, dt * 4);
        if (v > 3) {
          const q = Math.min(1, dt * 6);
          fx += (vx / v - fx) * q; fz += (vz / v - fz) * q;
          const n = Math.sqrt(fx * fx + fz * fz) || 1;
          fx /= n; fz /= n;
        }
      }
    } else if (cam) {
      cam.getWorldDirection(_p);
      const n = Math.sqrt(_p.x * _p.x + _p.z * _p.z);
      if (n > 1e-3) { fx = _p.x / n; fz = _p.z / n; }
    }
    px = p.x; pz = p.z; hasPrev = true;

    const k = +c.insideK || 0, was = inTube;
    inTube = !!c.racing && (inTube ? k > 0.35 : k > 0.6);
    if (!inTube) {
      if (active) cut();
      return;
    }
    if (!was) {
      // entrée : une exclamation au premier tube, parfois aux suivants ; puis on laisse un peu regarder
      tubes++;
      sung = false;
      tNext = Math.max(t + 1.2, Math.min(tNext, t + 3));
      tick = 0;
      const TI = TT.Course && TT.Course.tubeInfo && TT.Course.tubeInfo(), ti = TI && TI.locate(p.x, p.y, p.z, LOC) ? TI.tubes[LOC.tube] : null;
      const giant = !!ti && ti.len > 700;
      if (tubes === 1 || giant || Math.random() < 0.25) {
        if (begin([player(giant ? draw('giant', GIANT) : tubes === 1 ? draw('first', FIRST) : draw('again', AGAIN))])) { intro = true; return; }
      }
    }
    if (active) {
      if (TT.Talk.dialogOn() !== active) { finish(); return; } // fini (ou vidé par la pause)
      follow(A);
      follow(B);
      const who = TT.Talk.speaker();
      setMouth(who === A ? A.i : who === B ? B.i : -1);
      return;
    }
    tick -= dt;
    if (tick > 0) return;
    tick = 0.2;
    if (!sung) songOfWhale();
    if (t < tNext || TT.Talk.busy() || !L.talkers.length) return;
    trySpeak();
  }

  TT.DeepTalk = {
    start, update, stop,
    debug: () => ({ t, tNext, active, inTube, tubes, mouth, speed, fx, fz, spoken }),
    lines: { LINES, WOW, REPLY, FIRST, AGAIN, DUOS },
    VOX,
  };
})();
