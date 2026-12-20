// TOUTATOUR — audio.js : son 100 % procédural (WebAudio, aucun fichier, aucune requête).
// Musique calypso (steel drum, marimba, basse ronde, pad, percus douces), moteur du jet ski,
// moteurs adverses, mer + chuintement de coque + clapots, grondement des chutes, effets sonores.
// API : TT.Audio.init / music(name, level?) / setEngine / setOpponents / setWater / setFalls(k) / sfx(name, k, pan?)
//       / setMuted / muted / setUnderwater(k) / setVolume(bus, v)
//       / setTube(k) : intérieur du tube sous-marin, 0 (neutre) … 1 (résonance + fond grave + bulles) ; prepTube() : tampons à l'avance
//       / setTalk(k) : musique un peu plus basse pendant qu'une créature parle, 0 (neutre) … 1.
// Musique : 'title' | 'race' (+ niveau 1..7 et 10 : race1..race7, 6 = jungle préhistorique, 7 = cosmique,
//           10 = abysses, vibraphone / harpe / voix de sirène ; niveaux sans variation : 'race') | 'results' | null.
// Sfx : splash launch bonus shark buoy bump countdown go finish vortex select click overtake newRecord
//       gate gateMissed itemPickup missileLaunch missileHit mushroom boostPad boatBump levelUnlock penalty timeBonus
//       whaleSpout dolphin orca splashBig gull swimJump dive swimStroke climb underwater
//       niveau 6 : dinoTrex dinoSpino dinoPara dinoRaptor dinoPtero dinoCroc dinoHonk crowdCheer
//       spectacle (niveau 1) : fwLaunch fwBoom fwBoomFar fwCrackle shellWhistle whaleFall
//       niveau 10 : tubeIn tubeOut whaleSong tubeBubble, et la petite signature de chaque voix (deep_talk.js) :
//       sigPieuvre sigRequin sigBaudroie sigPiranha sigCrabe sigTortue sigPoisson sigBaleine
//       (intensity = volume déjà atténué par la distance, 0 = rien ; pan optionnel −1..1 ; polyphonie limitée,
//       la voix la plus ancienne est volée).
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const AC = window.AudioContext || window.webkitAudioContext;

  // ---------------------------------------------------------------- mixage
  // Gains des bus (linéaires). La musique est ~ −14 dB sous les effets (0.2 vs 0.85).
  const MIX = { master: 0.9, music: 0.2, sfx: 0.85, engine: 0.55, water: 0.8, falls: 0.9 };
  const LOOKAHEAD = 0.1; // s d'avance du séquenceur
  const TICK_MS = 25;

  // ---------------------------------------------------------------- utilitaires
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const smoothstep = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const NOTE_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function noteToMidi(s) {
    const m = /^([A-G])(b|#)?(-?\d)$/.exec(s);
    if (!m) return 60;
    const acc = m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0;
    return 12 * (parseInt(m[3], 10) + 1) + NOTE_PC[m[1]] + acc;
  }
  const pcOf = (m) => ((m % 12) + 12) % 12;

  // ================================================================ PARTITIONS
  // Tonalité : Fa majeur. Accords en classes de hauteur, la fondamentale en premier.
  const CHORDS = {
    F: [5, 9, 0], Fmaj7: [5, 9, 0, 4], C: [0, 4, 7], C7: [0, 4, 7, 10], Dm: [2, 5, 9], Dm7: [2, 5, 9, 0],
    Bb: [10, 2, 5], Gm: [7, 10, 2], Gm7: [7, 10, 2, 5], Am: [9, 0, 4],
    // V2 (niveaux) : Sol majeur, La mineur dorien, Do majeur, Ré mineur
    G: [7, 11, 2], G7: [7, 11, 2, 5], D: [2, 6, 9], D7: [2, 6, 9, 0], Em: [4, 7, 11], Am7: [9, 0, 4, 7],
    E7: [4, 8, 11, 2], A7: [9, 1, 4, 7], Cmaj7: [0, 4, 7, 11], Bbmaj7: [10, 2, 5, 9],
    // niveau 6 : Ré majeur
    A: [9, 1, 4], Bm: [11, 2, 6], Em7: [4, 7, 11, 2],
    // niveau 10 : Mi bémol majeur
    Eb: [3, 7, 10], Ab: [8, 0, 3], Abmaj7: [8, 0, 3, 7], Cm: [0, 3, 7], Cm7: [0, 3, 7, 10], Bb7: [10, 2, 5, 8], Fm7: [5, 8, 0, 3],
  };

  // Une mesure = 16 doubles-croches. Mélodie : « note:durée » (durée en doubles-croches), « - » = silence.
  // Deux accords dans une mesure = « Bb C » (une demi-mesure chacun).
  const SECTION_DEFS = {
    // A : le thème (I–V–vi–IV), rythme calypso 3+3+2.
    A: {
      chords: ['F', 'C', 'Dm', 'Bb', 'F', 'C', 'Bb C', 'F'],
      mel: [
        'C5:3 A4:3 C5:2 F5:4 E5:2 D5:2',
        'C5:3 G4:3 C5:2 E5:6 -:2',
        'D5:3 A4:3 D5:2 F5:4 E5:2 D5:2',
        'D5:3 Bb4:3 D5:2 F5:6 -:2',
        'A5:3 G5:3 F5:2 C5:4 A4:2 C5:2',
        'E5:3 D5:3 C5:2 G4:6 -:2',
        'D5:2 F5:2 D5:2 Bb4:2 C5:2 E5:2 G5:2 E5:2',
        'F5:8 -:4 A4:2 Bb4:2',
      ],
    },
    // A' : même début, réponse plus haute, cadence parfaite finale.
    A2: {
      chords: ['F', 'C', 'Dm', 'Bb', 'F', 'C', 'Bb C', 'F'],
      mel: [
        'C5:3 A4:3 C5:2 F5:4 G5:2 A5:2',
        'G5:3 E5:3 C5:2 G5:6 -:2',
        'F5:3 D5:3 A4:2 D5:4 E5:2 F5:2',
        'F5:3 D5:3 Bb4:2 D5:6 -:2',
        'C5:2 C5:2 A4:2 C5:2 F5:2 F5:2 A5:4',
        'G5:3 E5:3 C5:2 E5:4 D5:2 C5:2',
        'D5:4 Bb4:2 D5:2 E5:4 G5:2 E5:2',
        'F5:4 C5:2 A4:2 F4:4 -:4',
      ],
    },
    // B : couplet chantant (IV–V–iii–vi–ii–V…), motif 6-2-4-4, retour par ii–V7.
    B: {
      chords: ['Bb', 'C', 'Am', 'Dm', 'Gm', 'C', 'F Dm', 'Gm7 C7'],
      mel: [
        'D5:6 C5:2 D5:4 F5:4',
        'E5:6 D5:2 C5:4 G4:4',
        'C5:6 D5:2 E5:4 A5:4',
        'F5:6 E5:2 D5:4 A4:4',
        'Bb4:6 C5:2 D5:4 G5:4',
        'G5:6 F5:2 E5:4 C5:4',
        'A4:4 C5:4 D5:4 F5:4',
        'G5:4 F5:2 D5:2 E5:4 G4:2 Bb4:2',
      ],
    },
    // C : pont en questions/réponses (marimba / steel drum), accords enrichis, montée finale sur V7.
    C: {
      alt: true,
      chords: ['Gm7', 'C7', 'Fmaj7', 'Dm7', 'Gm7', 'C7', 'Bb', 'C7'],
      mel: [
        'G4:2 Bb4:2 D5:2 -:2 D5:2 C5:2 Bb4:2 -:2',
        '-:4 E5:2 -:2 G5:2 E5:2 C5:4',
        'A4:2 C5:2 E5:2 -:2 E5:2 D5:2 C5:2 -:2',
        '-:4 F5:2 -:2 A5:2 F5:2 D5:4',
        'Bb4:2 D5:2 F5:2 -:2 F5:2 E5:2 D5:2 -:2',
        '-:4 G5:2 -:2 Bb5:2 G5:2 E5:4',
        'F5:3 D5:3 Bb4:2 F5:3 D5:3 Bb4:2',
        'C5:2 E5:2 G5:2 Bb5:2 G5:2 E5:2 Bb4:2 -:2',
      ],
    },
    // ---------- Niveau 2 « Archipel des Châteaux » : Sol majeur, aventure (rythmes pointés, grands sauts)
    G1: {
      key: 'G',
      chords: ['G', 'D', 'Em', 'C', 'G', 'D', 'C D7', 'G'],
      mel: [
        'D5:3 G5:1 G5:4 B5:4 A5:2 G5:2',
        'F#5:3 E5:1 D5:4 A4:6 -:2',
        'E5:3 G5:1 B5:4 B5:2 A5:2 G5:2 F#5:2',
        'E5:4 G5:4 C5:6 -:2',
        'D5:3 G5:1 G5:4 D6:4 C6:2 B5:2',
        'A5:3 F#5:1 D5:4 F#5:4 A5:4',
        'G5:2 E5:2 C5:2 E5:2 F#5:2 A5:2 D6:2 C6:2',
        'B5:6 A5:2 G5:8',
      ],
    },
    G2: {
      key: 'G',
      chords: ['C', 'G', 'Am', 'Em', 'C', 'G', 'Am7', 'D7'],
      mel: [
        'E5:6 D5:2 C5:4 G5:4',
        'B4:6 C5:2 D5:8',
        'C5:6 B4:2 A4:4 E5:4',
        'G5:6 F#5:2 E5:8',
        'E5:6 F#5:2 G5:4 C6:4',
        'B5:6 A5:2 G5:4 D5:4',
        'C5:4 E5:4 A5:4 G5:4',
        'F#5:4 A5:2 F#5:2 D5:4 C5:2 A4:2',
      ],
    },
    G3: {
      key: 'G', alt: true,
      chords: ['Em', 'C', 'G', 'D', 'Em', 'C', 'Am', 'D7'],
      mel: [
        'E5:2 -:2 G5:2 -:2 B5:4 -:4',
        '-:4 G5:2 E5:2 C5:4 -:4',
        'D5:2 -:2 G5:2 -:2 B5:4 -:4',
        '-:4 A5:2 F#5:2 D5:4 -:4',
        'B4:2 E5:2 G5:2 B5:2 G5:2 E5:2 B4:4',
        'C5:2 E5:2 G5:2 C6:2 G5:2 E5:2 C5:4',
        'A4:2 C5:2 E5:2 A5:2 C6:2 A5:2 E5:4',
        'F#5:2 A5:2 C6:2 A5:2 F#5:2 D5:2 C5:2 A4:2',
      ],
    },
    // ---------- Niveau 3 « Baie des Requins » : La dorien (pas de loup) ↔ Do majeur (éclaircie)
    M1: {
      key: 'Am',
      chords: ['Am', 'D', 'Am7', 'D', 'F', 'G', 'Am', 'E7'],
      mel: [
        'A4:2 -:2 C5:2 -:2 E5:2 D5:2 C5:2 -:2',
        'F#5:2 -:2 E5:2 -:2 D5:4 A4:4',
        'A4:2 -:2 C5:2 -:2 E5:2 G5:2 A5:2 -:2',
        'F#5:4 A5:2 F#5:2 D5:6 -:2',
        'C5:2 F5:2 A5:2 -:2 A5:2 G5:2 F5:4',
        'D5:2 G5:2 B5:2 -:2 B5:2 A5:2 G5:4',
        'E5:3 C5:3 A4:2 C5:3 E5:3 A5:2',
        'G#5:4 E5:2 B4:2 D5:4 B4:4',
      ],
    },
    M2: {
      key: 'C',
      chords: ['Cmaj7', 'G', 'Am7', 'Fmaj7', 'Cmaj7', 'G', 'F G', 'C'],
      mel: [
        'E5:3 G5:3 C6:2 C6:2 B5:2 G5:4',
        'D5:3 G5:3 B5:2 B5:4 A5:2 G5:2',
        'C5:3 E5:3 A5:2 A5:4 G5:2 E5:2',
        'F5:6 E5:2 C5:4 A4:4',
        'E5:3 G5:3 C6:2 C6:2 B5:2 G5:4',
        'D6:3 B5:3 G5:2 B5:4 D6:4',
        'C6:2 A5:2 F5:2 A5:2 B5:2 G5:2 D5:2 G5:2',
        'C6:4 G5:2 E5:2 C5:4 -:4',
      ],
    },
    M3: {
      key: 'Am',
      chords: ['Dm', 'E7', 'Am', 'Am', 'Dm', 'E7', 'F', 'E7'],
      mel: [
        'D5:4 F5:4 A5:4 -:4',
        'G#5:4 B5:4 D6:4 -:4',
        'C6:6 B5:2 A5:8',
        'E5:4 -:4 A4:4 -:4',
        'F5:4 A5:4 D6:4 -:4',
        'E5:4 G#5:4 B5:4 D6:4',
        'C6:6 A5:2 F5:8',
        'E5:2 G#5:2 B5:2 D6:2 B5:2 G#5:2 E5:4',
      ],
    },
    // ---------- Niveau 4 « Mer Agitée » : Do majeur / La mineur, notes répétées qui poussent, refrain large
    S1: {
      key: 'C',
      chords: ['Am7', 'F', 'Cmaj7', 'G', 'Am', 'F', 'G', 'G7'],
      mel: [
        'E5:2 E5:2 E5:2 A5:2 -:2 G5:2 E5:4',
        'F5:2 F5:2 F5:2 A5:2 -:2 G5:2 F5:4',
        'E5:2 E5:2 G5:2 C6:2 -:2 B5:2 G5:4',
        'D5:2 D5:2 G5:2 B5:2 -:2 A5:2 G5:4',
        'E5:2 E5:2 E5:2 A5:2 -:2 C6:2 B5:2 A5:2',
        'A5:2 A5:2 A5:2 C6:2 -:2 A5:2 F5:4',
        'G5:3 B5:3 D6:2 D6:4 C6:2 B5:2',
        'G5:4 F5:4 D5:4 B4:4',
      ],
    },
    S2: {
      key: 'C',
      chords: ['C', 'G', 'Am', 'F', 'C', 'G', 'F G', 'C'],
      mel: [
        'G5:6 E5:2 C6:8',
        'B5:6 A5:2 G5:8',
        'A5:6 C6:2 E6:4 C6:4',
        'C6:6 A5:2 F5:8',
        'G5:6 E5:2 C6:4 E6:4',
        'D6:6 B5:2 G5:4 B5:4',
        'A5:4 C6:4 B5:4 D6:4',
        'C6:8 -:4 E5:2 G5:2',
      ],
    },
    S3: {
      key: 'C',
      chords: ['Am', 'Am', 'F', 'F', 'C', 'C', 'G', 'G7'],
      mel: [
        'A4:2 A4:2 -:4 A4:2 C5:2 E5:4',
        '-:8 E5:2 D5:2 C5:2 B4:2',
        'A4:2 A4:2 -:4 A4:2 C5:2 F5:4',
        '-:8 F5:2 E5:2 D5:2 C5:2',
        'C5:2 C5:2 -:4 C5:2 E5:2 G5:4',
        '-:8 G5:2 F5:2 E5:2 D5:2',
        'D5:2 D5:2 -:4 D5:2 G5:2 B5:4',
        'G5:2 B5:2 D6:2 F6:2 D6:2 B5:2 G5:2 F5:2',
      ],
    },
    // ---------- Niveau 5 « Vortex du Couchant » : Ré mineur épique (i–VI–III–VII) qui débouche sur le thème en Fa
    E1: {
      key: 'Dm',
      chords: ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bbmaj7', 'Gm7', 'A7'],
      mel: [
        'D5:6 A4:2 D5:4 F5:4',
        'F5:6 D5:2 Bb4:4 D5:4',
        'C5:6 F5:2 A5:8',
        'G5:6 E5:2 C5:8',
        'D5:6 A4:2 D5:4 A5:4',
        'Bb5:6 A5:2 F5:8',
        'G5:6 F5:2 D5:4 Bb4:4',
        'A4:4 C#5:4 E5:4 G5:4',
      ],
    },
    E2: {
      key: 'Dm',
      chords: ['Bb', 'C', 'Dm7', 'A7', 'Bb', 'C', 'Gm7', 'C7'],
      mel: [
        'D5:2 F5:2 Bb5:4 F5:4 D5:4',
        'E5:2 G5:2 C6:4 G5:4 E5:4',
        'F5:2 A5:2 D6:6 C6:2 A5:4',
        'E5:2 A5:2 C#6:4 A5:4 E5:4',
        'F5:2 Bb5:2 D6:4 Bb5:4 F5:4',
        'G5:2 C6:2 E6:4 C6:4 G5:4',
        'Bb5:4 A5:2 G5:2 F5:4 D5:4',
        'C6:2 E6:2 C6:2 Bb5:2 G5:2 E5:2 C5:2 -:2',
      ],
    },
    // ---------- Niveau 6 « Rivière des Dinosaures » : Ré majeur, pentatonique sautillante (kalimba, flûte de pan)
    J1: {
      key: 'D',
      chords: ['D', 'D', 'G', 'A', 'D', 'Bm', 'G A', 'D'],
      mel: [
        'A4:2 D5:2 F#5:2 A5:2 -:2 F#5:2 A5:4',
        'B5:3 A5:3 F#5:2 E5:4 D5:4',
        'B4:2 D5:2 G5:2 B5:2 -:2 A5:2 G5:4',
        'E5:3 F#5:3 E5:2 C#5:4 A4:4',
        'A4:2 D5:2 F#5:2 A5:2 -:2 B5:2 D6:4',
        'B5:3 A5:3 F#5:2 D5:6 -:2',
        'G5:2 B5:2 A5:2 G5:2 E5:2 C#5:2 E5:2 A5:2',
        'D6:4 A5:2 F#5:2 D5:4 -:4',
      ],
    },
    J2: {
      key: 'D',
      chords: ['G', 'A', 'D', 'Bm', 'G', 'A', 'Em7 A7', 'D'],
      mel: [
        'D5:6 E5:2 G5:4 B5:4',
        'C#6:6 B5:2 A5:8',
        'F#5:6 A5:2 D6:4 A5:4',
        'B5:6 A5:2 F#5:8',
        'G5:3 B5:3 D6:2 D6:4 B5:2 G5:2',
        'A5:3 C#6:3 E6:2 E6:4 C#6:4',
        'B5:2 G5:2 E5:2 G5:2 A5:2 C#6:2 E6:2 C#6:2',
        'D6:8 -:4 A4:2 C#5:2',
      ],
    },
    // pont : appels / réponses (kalimba ↔ flûte de pan), tam-tams plus légers
    J3: {
      key: 'D', alt: true,
      chords: ['Bm', 'G', 'D', 'A', 'Bm', 'G', 'Em7', 'A7'],
      mel: [
        'F#5:2 -:2 D5:2 -:2 F#5:2 A5:2 B5:4',
        '-:4 D6:2 B5:2 G5:4 -:4',
        'F#5:2 -:2 A5:2 -:2 D6:2 A5:2 F#5:4',
        '-:4 E6:2 C#6:2 A5:4 -:4',
        'B4:2 D5:2 F#5:2 B5:2 F#5:2 D5:2 B4:4',
        'B4:2 D5:2 G5:2 B5:2 G5:2 D5:2 B4:4',
        'E5:2 G5:2 B5:2 D6:2 B5:2 G5:2 E5:4',
        'C#6:2 E6:2 C#6:2 A5:2 G5:2 E5:2 C#5:2 A4:2',
      ],
    },
    // ---------- Niveau 7 « De la Lune à la Terre » : Do majeur, sauts d'octave « cosmiques », thérémine + célesta
    K1: {
      key: 'C',
      chords: ['C', 'Am', 'F', 'G', 'C', 'Em', 'F G', 'C'],
      mel: [
        'E5:2 G5:2 C6:4 B5:2 G5:2 E5:4',
        'A5:3 E5:3 C5:2 E5:4 A5:4',
        'F5:2 A5:2 C6:2 F6:2 -:2 E6:2 C6:4',
        'D6:3 B5:3 G5:2 D5:4 G5:4',
        'E5:2 G5:2 C6:4 E6:2 D6:2 C6:4',
        'B5:3 G5:3 E5:2 B4:6 -:2',
        'A5:2 C6:2 F6:2 C6:2 B5:2 D6:2 G6:2 D6:2',
        'C6:8 -:4 G5:2 B5:2',
      ],
    },
    K2: {
      key: 'C',
      chords: ['F', 'G', 'Em', 'Am', 'Dm7', 'G7', 'Cmaj7', 'G7'],
      mel: [
        'A5:6 G5:2 F5:4 C6:4',
        'B5:6 A5:2 G5:8',
        'G5:3 B5:3 E6:2 E6:4 D6:4',
        'C6:6 B5:2 A5:8',
        'F5:3 A5:3 D6:2 D6:4 C6:2 A5:2',
        'G5:3 B5:3 D6:2 F6:4 D6:4',
        'E6:2 C6:2 G5:2 E5:2 B5:2 G5:2 E5:2 C5:2',
        'D5:4 G5:4 B5:4 D6:4',
      ],
    },
    // pont : appels / réponses (thérémine ↔ célesta), comme des signaux venus des étoiles
    K3: {
      key: 'C', alt: true,
      chords: ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm7', 'G7'],
      mel: [
        'A5:2 -:2 E5:2 -:2 A5:2 C6:2 E6:4',
        '-:4 F6:2 C6:2 A5:4 -:4',
        'G5:2 -:2 E5:2 -:2 G5:2 C6:2 E6:4',
        '-:4 D6:2 B5:2 G5:4 -:4',
        'A4:2 C5:2 E5:2 A5:2 E5:2 C5:2 A4:4',
        'A4:2 C5:2 F5:2 A5:2 F5:2 C5:2 A4:4',
        'D5:2 F5:2 A5:2 C6:2 A5:2 F5:2 D5:4',
        'B5:2 D6:2 B5:2 G5:2 F5:2 D5:2 B4:2 G4:2',
      ],
    },
    // ---------- Niveau 10 « Le Tunnel des Abysses » : Mi bémol majeur. Le thème monte et redescend comme une vague,
    // refrain large ; pont en appels / réponses (vibraphone ↔ sirène) avec l'accord de Fa majeur, couleur lydienne.
    O1: {
      key: 'Eb',
      chords: ['Eb', 'Bb7', 'Cm7', 'Abmaj7', 'Eb', 'Gm', 'Ab Bb7', 'Eb'],
      mel: [
        'Bb4:2 Eb5:2 G5:3 F5:1 Eb5:2 G5:2 Bb5:4',
        'Ab5:3 G5:3 F5:2 D5:6 -:2',
        'C5:2 Eb5:2 G5:3 F5:1 Eb5:2 G5:2 C6:4',
        'Bb5:3 Ab5:3 G5:2 Eb5:6 -:2',
        'Bb4:2 Eb5:2 G5:3 F5:1 Eb5:2 G5:2 Bb5:4',
        'D6:3 C6:3 Bb5:2 G5:6 -:2',
        'Ab5:2 C6:2 Eb6:2 C6:2 D6:2 Bb5:2 Ab5:2 F5:2',
        'G5:3 F5:3 Eb5:6 -:4',
      ],
    },
    O2: {
      key: 'Eb',
      chords: ['Ab', 'Bb', 'Gm', 'Cm7', 'Ab', 'Bb', 'Fm7 Bb7', 'Eb'],
      mel: [
        'C6:6 Bb5:2 Ab5:4 Eb5:4',
        'D6:6 C6:2 Bb5:4 F5:4',
        'Bb5:3 D6:3 Eb6:2 D6:4 Bb5:4',
        'G5:6 Bb5:2 C6:8',
        'C6:6 Bb5:2 Ab5:4 C6:4',
        'D6:6 Eb6:2 F6:4 D6:4',
        'Eb6:4 C6:2 Ab5:2 F5:4 Ab5:4',
        'G5:4 Bb5:2 Eb6:6 -:4',
      ],
    },
    O3: {
      key: 'Eb', alt: true,
      chords: ['Cm', 'Ab', 'Eb', 'Bb', 'Cm', 'F', 'Fm7', 'Bb7'],
      mel: [
        'G5:2 -:2 C5:2 -:2 Eb5:2 G5:2 C6:4',
        '-:4 Eb6:2 C6:2 Ab5:4 -:4',
        'G5:2 -:2 Bb4:2 -:2 Eb5:2 G5:2 Bb5:4',
        '-:4 D6:2 Bb5:2 F5:4 -:4',
        'C5:2 Eb5:2 G5:2 C6:2 G5:2 Eb5:2 C5:4',
        'C5:2 F5:2 A5:2 C6:2 A5:2 F5:2 C5:4',
        'Ab4:2 C5:2 Eb5:2 Ab5:2 C6:2 Ab5:2 Eb5:4',
        'D5:2 F5:2 Ab5:2 Bb5:2 D6:2 Bb5:2 F5:2 Ab5:2',
      ],
    },
    // F : fanfare des résultats.
    F: {
      chords: ['F', 'Bb', 'F', 'C', 'F', 'Bb', 'C7', 'F'],
      mel: [
        'C5:2 F5:2 A5:2 C6:6 A5:2 C6:2',
        'Bb5:6 A5:2 Bb5:2 D6:6',
        'C6:4 A5:2 F5:2 A5:4 C6:4',
        'G5:8 E5:4 C5:4',
        'C5:2 F5:2 A5:2 C6:6 A5:2 C6:2',
        'D6:4 C6:2 Bb5:2 F5:4 Bb5:4',
        'G5:4 E5:2 G5:2 C6:4 Bb5:4',
        'A5:4 C6:2 A5:2 F5:8',
      ],
    },
  };

  function compileSection(def) {
    const bars = def.chords.length, steps = bars * 16;
    const chordAt = new Array(steps), mel = new Array(steps).fill(null), errors = [];
    def.chords.forEach((bar, b) => {
      const names = bar.split(' '), len = 16 / names.length;
      names.forEach((n, k) => {
        const tones = CHORDS[n] || CHORDS.F;
        if (!CHORDS[n]) errors.push('accord inconnu ' + n);
        const c = { name: n, tones, root: tones[0], start: b * 16 + k * len, len };
        for (let s = 0; s < len; s++) chordAt[c.start + s] = c;
      });
    });
    def.mel.forEach((bar, b) => {
      let pos = 0;
      bar.trim().split(/\s+/).forEach((tok) => {
        const [n, d] = tok.split(':');
        const dur = parseInt(d, 10);
        if (n !== '-' && pos < 16) mel[b * 16 + pos] = { midi: noteToMidi(n), name: n, dur, bar: b, pos };
        pos += dur;
      });
      if (pos !== 16) errors.push('mesure ' + (b + 1) + ' = ' + pos + ' doubles-croches');
    });
    return { bars, steps, chordAt, mel, alt: !!def.alt, errors };
  }
  const SECTIONS = {};
  Object.keys(SECTION_DEFS).forEach((k) => (SECTIONS[k] = compileSection(SECTION_DEFS[k])));

  // Arrangements. lead/dbl/harm : instrument mélodique ; comp : accompagnement ; drums ; bass ; pad (niveau).
  // dbl/harm = [instrument, transposition, vélocité]. harm = voix d'accord sous la mélodie.
  const SONGS = {
    race: {
      bpm: 120, swing: 0.06, level: 1.0, fadeIn: 1.0,
      arr: [
        { s: 'A', lead: 'steel', comp: 'skank', compInst: 'marimba', drums: 'full', bass: 'calypso', pad: 0.8 },
        { s: 'A2', lead: 'steel', dbl: ['marimba', -12, 0.55], comp: 'skank', compInst: 'marimba', drums: 'full', bass: 'calypso', pad: 0.8 },
        { s: 'B', lead: 'steel', comp: 'arp', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 1.1 },
        { s: 'A2', lead: 'marimba', dbl: ['bell', 12, 0.3], comp: 'skank', compInst: 'steel', drums: 'full', bass: 'calypso', pad: 0.8 },
        { s: 'C', lead: 'alt', comp: 'none', drums: 'light', bass: 'calypso', pad: 1.2 },
        { s: 'A', lead: 'steel', dbl: ['bell', 12, 0.28], comp: 'skank', compInst: 'marimba', drums: 'full', bass: 'calypso', pad: 0.8 },
        { s: 'B', lead: 'marimba', dbl: ['steel', 0, 0.45], comp: 'arp', compInst: 'steel', compV: 0.8, drums: 'groove', bass: 'calypso', pad: 1.1 },
        { s: 'A2', lead: 'steel', dbl: ['marimba', -12, 0.55], comp: 'skank', compInst: 'marimba', drums: 'full', bass: 'calypso', pad: 0.8 },
      ],
    },
    title: {
      bpm: 98, swing: 0.1, level: 1.5, fadeIn: 1.2,
      arr: [
        { s: 'A', lead: 'marimba', comp: 'arp', compInst: 'steel', compV: 0.55, drums: 'calm', bass: 'calm', pad: 1.4 },
        { s: 'B', lead: 'steel', leadV: 0.85, comp: 'arp', compInst: 'marimba', compV: 0.8, drums: 'calm', bass: 'calm', pad: 1.4 },
        { s: 'A2', lead: 'marimba', dbl: ['bell', 12, 0.25], comp: 'arp', compInst: 'steel', compV: 0.55, drums: 'calm', bass: 'calm', pad: 1.4 },
        { s: 'C', lead: 'alt', comp: 'none', drums: 'calm', bass: 'calm', pad: 1.5 },
      ],
    },
    // ---------- variations par niveau : TT.Audio.music('race', id 1..5)
    // 1 : léger (Fa, 116) — le thème, plus aéré : flûte, marimba, percus légères.
    race1: {
      bpm: 116, swing: 0.08, level: 1.05, fadeIn: 1.0,
      arr: [
        { s: 'A', lead: 'marimba', comp: 'arp', compInst: 'steel', compV: 0.6, drums: 'groove', bass: 'calypso', pad: 1.1 },
        { s: 'A2', lead: 'flute', dbl: ['marimba', -12, 0.45], comp: 'skank', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 1 },
        { s: 'B', lead: 'steel', dbl: ['flute', 0, 0.55], comp: 'arp', compInst: 'marimba', drums: 'light', bass: 'calm', pad: 1.3 },
        { s: 'A', lead: 'steel', dbl: ['bell', 12, 0.25], comp: 'skank', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 0.9 },
        { s: 'C', lead: 'alt', comp: 'none', drums: 'light', bass: 'calypso', pad: 1.2 },
        { s: 'A2', lead: 'flute', dbl: ['steel', 0, 0.4], comp: 'skank', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 1 },
      ],
    },
    // 2 : aventure (Sol, 124) — cor + steel drum, tambourin, roulements de toms.
    race2: {
      bpm: 124, swing: 0.04, level: 1.0, fadeIn: 1.0,
      arr: [
        { s: 'G1', lead: 'brass', leadOct: -12, dbl: ['steel', 0, 0.5], comp: 'skank', compInst: 'marimba', drums: 'adv', bass: 'calypso', pad: 0.8 },
        { s: 'G2', lead: 'flute', dbl: ['marimba', -12, 0.45], comp: 'arp', compInst: 'steel', compV: 0.6, drums: 'groove', bass: 'calypso', pad: 1.1 },
        { s: 'G1', lead: 'steel', dbl: ['marimba', -12, 0.5], comp: 'skank', compInst: 'marimba', drums: 'adv', bass: 'calypso', pad: 0.8 },
        { s: 'G3', lead: 'alt', comp: 'none', drums: 'light', bass: 'calypso', pad: 1.2 },
        { s: 'G2', lead: 'steel', dbl: ['bell', 12, 0.25], comp: 'arp', compInst: 'marimba', drums: 'adv', bass: 'calypso', pad: 1 },
        { s: 'G1', lead: 'brass', leadOct: -12, harm: ['brass', -12, 0.5], dbl: ['steel', 0, 0.45], comp: 'stab', compInst: 'steel', drums: 'adv', bass: 'calypso', pad: 0.8 },
      ],
    },
    // 3 : mystérieux mais joyeux (La dorien ↔ Do, 108, swing) — pizzicati, pas de loup, clochettes.
    race3: {
      bpm: 108, swing: 0.12, level: 1.1, fadeIn: 1.0,
      arr: [
        { s: 'M1', lead: 'marimba', dbl: ['bell', 12, 0.2], comp: 'arp', compInst: 'pluck', compV: 0.9, drums: 'mystery', bass: 'mystery', pad: 0.9 },
        { s: 'M2', lead: 'flute', dbl: ['marimba', 0, 0.45], comp: 'skank', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 1 },
        { s: 'M1', lead: 'steel', comp: 'arp', compInst: 'pluck', compV: 0.9, drums: 'mystery', bass: 'mystery', pad: 0.9 },
        { s: 'M3', lead: 'bell', leadV: 1.5, dbl: ['marimba', -12, 0.5], comp: 'arp', compInst: 'pluck', compV: 0.7, drums: 'calm', bass: 'calm', pad: 1.4 },
        { s: 'M2', lead: 'steel', dbl: ['flute', 0, 0.5], comp: 'skank', compInst: 'marimba', drums: 'groove', bass: 'calypso', pad: 1 },
        { s: 'M1', lead: 'marimba', dbl: ['flute', 0, 0.4], comp: 'arp', compInst: 'pluck', drums: 'mystery', bass: 'mystery', pad: 0.9 },
      ],
    },
    // 4 : énergique (Do / La mineur, 132) — tambours, basse en octaves, refrain aux cuivres.
    race4: {
      bpm: 132, swing: 0, level: 0.95, fadeIn: 1.0,
      arr: [
        { s: 'S1', lead: 'steel', dbl: ['marimba', -12, 0.5], comp: 'stab', compInst: 'brass', drums: 'drive', bass: 'drive', pad: 0.8 },
        { s: 'S2', lead: 'brass', leadOct: -12, dbl: ['steel', 0, 0.5], comp: 'skank', compInst: 'marimba', drums: 'drive', bass: 'calypso', pad: 1 },
        { s: 'S1', lead: 'marimba', dbl: ['bell', 12, 0.2], comp: 'stab', compInst: 'steel', drums: 'drive', bass: 'drive', pad: 0.8 },
        { s: 'S3', lead: 'marimba', dbl: ['steel', 0, 0.4], comp: 'none', drums: 'toms', bass: 'drive', pad: 1.2 },
        { s: 'S2', lead: 'steel', harm: ['steel', 0, 0.4], dbl: ['brass', -12, 0.5], comp: 'skank', compInst: 'marimba', drums: 'drive', bass: 'calypso', pad: 1 },
        { s: 'S2', lead: 'brass', leadOct: -12, harm: ['brass', -12, 0.5], dbl: ['steel', 0, 0.5], comp: 'stab', compInst: 'steel', drums: 'drive', bass: 'drive', pad: 1 },
      ],
    },
    // 5 : épique / final (Ré mineur → Fa, 126) — timbales, cuivres, puis le thème du jeu en apothéose.
    race5: {
      bpm: 126, swing: 0, level: 1.0, fadeIn: 1.0,
      arr: [
        { s: 'E1', lead: 'brass', leadOct: -12, dbl: ['steel', 0, 0.45], comp: 'arp', compInst: 'pluck', compV: 0.8, drums: 'epic', bass: 'pulse', pad: 1.4 },
        { s: 'E2', lead: 'steel', dbl: ['brass', -12, 0.6], comp: 'arp', compInst: 'marimba', compV: 0.6, drums: 'epic', bass: 'pulse', pad: 1.3 },
        { s: 'A', lead: 'brass', dbl: ['steel', 0, 0.5], harm: ['brass', 0, 0.45], comp: 'skank', compInst: 'marimba', drums: 'epicFull', bass: 'calypso', pad: 1 },
        { s: 'A2', lead: 'steel', dbl: ['brass', 0, 0.5], harm: ['marimba', 0, 0.4], comp: 'stab', compInst: 'brass', drums: 'epicFull', bass: 'calypso', pad: 1 },
        { s: 'E1', lead: 'marimba', dbl: ['bell', 12, 0.25], comp: 'arp', compInst: 'pluck', compV: 0.6, drums: 'calm', bass: 'calm', pad: 1.6 },
        { s: 'E2', lead: 'brass', leadOct: -12, dbl: ['steel', 0, 0.5], harm: ['brass', -12, 0.45], comp: 'arp', compInst: 'marimba', drums: 'epic', bass: 'pulse', pad: 1.4 },
        { s: 'A', lead: 'brass', dbl: ['steel', 0, 0.5], harm: ['brass', 0, 0.45], comp: 'skank', compInst: 'marimba', drums: 'epicFull', bass: 'calypso', pad: 1 },
        { s: 'A2', lead: 'steel', dbl: ['bell', 12, 0.3], harm: ['brass', 0, 0.5], comp: 'stab', compInst: 'brass', drums: 'epicFull', bass: 'calypso', pad: 1 },
      ],
    },
    // 6 : jungle préhistorique (Ré, 128) — tam-tams, bongos, shaker, kalimba, flûte de pan, basse rebondissante,
    // oiseaux exotiques. Pont en appels / réponses (altA / altB).
    race6: {
      bpm: 128, swing: 0.05, level: 1.0, fadeIn: 1.0,
      arr: [
        { s: 'J1', lead: 'kalimba', dbl: ['panflute', 0, 0.5], comp: 'arp', compInst: 'marimba', compV: 0.6, drums: 'jungle', bass: 'bounce', pad: 0.7 },
        { s: 'J2', lead: 'panflute', dbl: ['marimba', -12, 0.5], comp: 'skank', compInst: 'kalimba', drums: 'jungle', bass: 'bounce', pad: 0.9 },
        { s: 'J1', lead: 'marimba', dbl: ['kalimba', 12, 0.35], comp: 'skank', compInst: 'marimba', drums: 'jungle', bass: 'bounce', pad: 0.7 },
        { s: 'J3', lead: 'alt', altA: 'kalimba', altB: 'panflute', comp: 'none', drums: 'jungleLite', bass: 'bounce', pad: 1.1 },
        { s: 'J2', lead: 'panflute', harm: ['kalimba', 0, 0.45], dbl: ['marimba', -12, 0.5], comp: 'arp', compInst: 'kalimba', compV: 0.7, drums: 'jungle', bass: 'bounce', pad: 0.9 },
        { s: 'J1', lead: 'kalimba', dbl: ['panflute', 0, 0.55], comp: 'skank', compInst: 'marimba', drums: 'jungle', bass: 'bounce', pad: 0.7 },
      ],
    },
    // 7 : cosmique et joyeux (Do, 124) — thérémine, célesta, arpèges qui scintillent, « zaps » de pistolet laser.
    race7: {
      bpm: 124, swing: 0.03, level: 1.0, fadeIn: 1.0,
      arr: [
        { s: 'K1', lead: 'cosmo', dbl: ['bell', 12, 0.3], comp: 'arp', compInst: 'pluck', compV: 0.75, drums: 'cosmic', bass: 'pulse', pad: 1.3 },
        { s: 'K2', lead: 'steel', dbl: ['cosmo', -12, 0.45], comp: 'arp', compInst: 'bell', compV: 0.5, drums: 'cosmic', bass: 'pulse', pad: 1.2 },
        { s: 'K1', lead: 'marimba', dbl: ['bell', 12, 0.35], comp: 'skank', compInst: 'pluck', drums: 'cosmic', bass: 'bounce', pad: 1.0 },
        { s: 'K3', lead: 'alt', altA: 'cosmo', altB: 'bell', comp: 'none', drums: 'cosmicLite', bass: 'calm', pad: 1.5 },
        { s: 'K2', lead: 'cosmo', harm: ['steel', 0, 0.4], dbl: ['bell', 12, 0.3], comp: 'arp', compInst: 'pluck', compV: 0.7, drums: 'cosmic', bass: 'pulse', pad: 1.2 },
        { s: 'K1', lead: 'steel', dbl: ['cosmo', 0, 0.5], comp: 'skank', compInst: 'marimba', drums: 'cosmic', bass: 'bounce', pad: 1.0 },
      ],
    },
    // 10 : abysses, féerique et entraînant (Mi bémol, 126) — vibraphone, harpe qui ruisselle, voix de sirène,
    // basse ronde, nappe marine, percussions « bloup » ; ping de sonar dans le pont.
    race10: {
      bpm: 126, swing: 0.04, level: 1.08, fadeIn: 1.0,
      arr: [
        { s: 'O1', lead: 'vibes', dbl: ['harp', 12, 0.35], comp: 'flow', compInst: 'harp', compV: 0.8, drums: 'ocean', bass: 'houle', bassInst: 'ronde', pad: 1.1, padInst: 'mer' },
        { s: 'O2', lead: 'siren', dbl: ['vibes', 0, 0.55], comp: 'flow', compInst: 'harp', compV: 0.7, drums: 'ocean', bass: 'houle', bassInst: 'ronde', pad: 1.2, padInst: 'mer' },
        { s: 'O1', lead: 'harp', leadV: 1.25, dbl: ['vibes', 0, 0.6], comp: 'skank', compInst: 'vibes', compV: 0.8, drums: 'ocean', bass: 'houle', bassInst: 'ronde', pad: 1.0, padInst: 'mer' },
        { s: 'O3', lead: 'alt', altA: 'vibes', altB: 'siren', comp: 'none', drums: 'oceanLite', bass: 'calm', bassInst: 'ronde', pad: 1.5, padInst: 'mer' },
        { s: 'O2', lead: 'siren', harm: ['vibes', 0, 0.45], dbl: ['harp', 12, 0.35], comp: 'flow', compInst: 'harp', compV: 0.7, drums: 'ocean', bass: 'houle', bassInst: 'ronde', pad: 1.2, padInst: 'mer' },
        { s: 'O1', lead: 'vibes', dbl: ['siren', 0, 0.55], comp: 'flow', compInst: 'harp', compV: 0.8, drums: 'ocean', bass: 'houle', bassInst: 'ronde', pad: 1.0, padInst: 'mer' },
      ],
    },
    results: {
      bpm: 112, swing: 0, level: 1.4, fadeIn: 0.15,
      arr: [
        { s: 'F', lead: 'brass', leadOct: -12, harm: ['brass', -12, 0.65], dbl: ['bell', 0, 0.3], comp: 'stab', compInst: 'steel', drums: 'march', bass: 'march', pad: 0.6 },
        { s: 'F', lead: 'marimba', leadOct: -12, dbl: ['steel', 0, 0.4], comp: 'arp', compInst: 'marimba', compV: 0.6, drums: 'calm', bass: 'calm', pad: 1.3 },
      ],
    },
  };

  // ================================================================ ÉTAT
  let ctx = null, ready = false, muted = false, offline = false;
  let pendingMusic; // undefined = rien demandé avant init
  let currentName = null;
  const N = {}; // nœuds globaux
  let tracks = [];
  let timer = null;
  let whiteBuf = null;
  let SB = null; // bus d'instruments des effets
  let E = null, OPP = null, W = null; // moteur, adversaires, eau
  const last = {}; // dernières cibles envoyées (évite d'inonder les AudioParams)
  let lastEngineCall = 0, lastOppCall = 0, lastWaterCall = 0, slapIn = 0.5, gullIn = 2;
  let engineOn = false, oppOn = false, waterOn = false;
  const oppTmp = [];
  const byDist = (a, b) => a.distance - b.distance;
  // niveau 6 : voix des dinosaures / de la foule (polyphonie limitée), chutes
  const POOLS = { dino: { max: 5, live: [] }, crowd: { max: 2, live: [] } };
  const dying = [];
  let sfxPan = 0, curVoice = null; // curVoice : voix en construction (ses sources sont suivies pour le vol)
  const track = (s) => {
    if (curVoice) curVoice.srcs.push(s);
    return s;
  };
  let TUBE = null, tubeBufs = null, tubeK = 0, tubeZeroAt = -1, tubeBubAt = 0; // niveau 10 : intérieur du tube
  let FALLS = null, fallsBufs = null, fallsZeroAt = -1, lastFallsCall = 0;

  // ---------------------------------------------------------------- briques WebAudio
  const gainNode = (v) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  function biquad(type, f, q) {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }
  function makePanner(v) {
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = v || 0;
      return p;
    }
    return ctx.createGain(); // pas de pan (vieux Safari) : passe-plat
  }
  function holdParam(p, now) {
    if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now);
    else {
      const v = p.value;
      p.cancelScheduledValues(now);
      p.setValueAtTime(v, now);
    }
  }
  // Modulation douce (setTargetAtTime) ; ignore les micro-variations.
  function setP(param, key, v, tau) {
    const prev = last[key];
    if (prev !== undefined && Math.abs(v - prev) <= 1e-4 + Math.abs(prev) * 0.004) return;
    last[key] = v;
    param.setTargetAtTime(v, ctx.currentTime, tau);
  }
  function disconnectAll() {
    for (let i = 0; i < arguments.length; i++) {
      try { arguments[i].disconnect(); } catch (e) {}
    }
  }
  function loopSource(buf, offset) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(ctx.currentTime, offset || 0);
    return s;
  }

  // ---------------------------------------------------------------- tampons de bruit
  function makeWhite(sec) {
    const sr = ctx.sampleRate, len = Math.floor(sr * sec);
    const buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  // Bruit rose/brun bouclable sans raccord audible (fondu à puissance constante sur la jonction).
  function makeLoopNoise(sec, brownMix) {
    const sr = ctx.sampleRate, len = Math.floor(sr * sec), xf = Math.floor(sr * 0.3);
    const tmp = new Float32Array(len + xf);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0, mean = 0;
    for (let i = 0; i < len + xf; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      br = (br + 0.02 * w) / 1.02;
      tmp[i] = pink * (1 - brownMix) + br * 3.5 * brownMix;
      mean += tmp[i];
    }
    mean /= len + xf;
    const buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = tmp[i] - mean;
    for (let i = 0; i < xf; i++) {
      const a = i / xf;
      d[i] = (tmp[i] - mean) * Math.sqrt(a) + (tmp[len + i] - mean) * Math.sqrt(1 - a);
    }
    return buf;
  }
  // Réponse impulsionnelle procédurale (~1.6 s), s'assombrit avec le temps.
  function makeIR(sec) {
    const sr = ctx.sampleRate, len = Math.floor(sr * sec), pre = Math.floor(sr * 0.012);
    const buf = ctx.createBuffer(2, len, sr);
    const early = [[0.019, 0.5], [0.027, 0.35], [0.041, 0.28], [0.053, 0.2], [0.067, 0.15]];
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / sr, x = t / sec;
        const a = 0.8 - 0.72 * x; // lissage croissant = queue plus sombre
        lp += a * (Math.random() * 2 - 1 - lp);
        d[i] = lp * Math.exp((-6.9 * t) / sec) * (1 + 0.6 * (1 - a));
      }
      early.forEach(([t, g], k) => {
        const i = Math.floor((t + ch * 0.0037 * (k % 2 ? 1 : -1) + 0.004) * sr);
        if (i > 0 && i < len) d[i] += (k % 2 === ch ? g : -g * 0.8);
      });
    }
    return buf;
  }

  // ================================================================ INSTRUMENTS
  // Un « bus d'instruments » = filtres partagés par instrument, connectés à une destination
  // (la piste de musique en cours, ou le bus des effets).
  function makeInstBus(dest) {
    const b = { nodes: [], stops: [], vibes: null }; // stops : oscillateurs créés à la demande (à arrêter avec le bus)
    const add = (n) => {
      n.connect(dest);
      b.nodes.push(n);
      return n;
    };
    b.steel = add(biquad('lowpass', 4800, 0.5));
    b.marimba = add(gainNode(1));
    b.bass = add(biquad('lowpass', 680, 0.6));
    b.pad = add(biquad('lowpass', 950, 0.5));
    b.shaker = add(biquad('highpass', 6200, 0.6));
    b.snare = add(biquad('bandpass', 1900, 0.8));
    b.shimmer = add(biquad('highpass', 7500, 0.5));
    b.drum = add(gainNode(1));
    b.brass = add(gainNode(1));
    b.bell = add(gainNode(1));
    b.flute = add(biquad('lowpass', 5200, 0.5));
    b.pluck = add(gainNode(1));
    b.lfo = ctx.createOscillator();
    b.lfo.frequency.value = 0.07;
    b.lfoG = gainNode(220);
    b.lfo.connect(b.lfoG);
    b.lfoG.connect(b.pad.frequency);
    b.lfo.start();
    b.dispose = () => {
      try { b.lfo.stop(); } catch (e) {}
      disconnectAll(b.lfo, b.lfoG);
      b.stops.forEach((o) => {
        try { o.stop(); } catch (e) {}
        disconnectAll(o);
      });
      b.nodes.forEach((n) => disconnectAll(n));
    };
    return b;
  }

  // Partiel sinusoïdal (ou autre forme) avec enveloppe percussive. cut = instant d'étouffement optionnel.
  function partial(dest, type, f, t, peak, attack, tau, cut, fStart) {
    if (f > ctx.sampleRate * 0.45) return null;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    if (fStart) {
      o.frequency.setValueAtTime(fStart, t);
      o.frequency.setTargetAtTime(f, t, 0.012);
    } else o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, tau);
    let stopT = t + attack + tau * 7;
    if (cut && cut < stopT) {
      g.gain.setTargetAtTime(0, Math.max(cut, t + attack), 0.035);
      stopT = Math.max(cut, t + attack) + 0.2;
    }
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(stopT);
    o.onended = () => disconnectAll(o, g);
    return o;
  }

  // Steel drum : partiels 1, 2, 3 (+5, « tink » 8.1) ; le 2e « fleurit » un peu après l'attaque,
  // léger glissando d'attaque, déclin plus court dans l'aigu.
  function steel(B, t, m, v, dur) {
    const f = mtof(m), ds = clamp(560 / f, 0.45, 1.5), a = 0.2 * v;
    const cut = dur ? t + dur + 0.28 : 0;
    partial(B.steel, 'sine', f, t, a, 0.003, 0.3 * ds, cut, f * 1.012);
    partial(B.steel, 'sine', f * 2.005, t, a * 0.5, 0.014, 0.17 * ds, cut, f * 2.03);
    partial(B.steel, 'sine', f * 3, t, a * 0.2, 0.004, 0.09 * ds, cut);
    partial(B.steel, 'sine', f * 4.98, t, a * 0.06, 0.002, 0.035 * ds, cut);
    partial(B.steel, 'sine', f * 8.1, t, a * 0.035, 0.001, 0.008, 0);
  }
  // Marimba : fondamentale + harmonique 4 (et 10) très courts, maillet doux.
  function marimba(B, t, m, v, dur) {
    const f = mtof(m), tau = clamp(0.32 - (m - 60) * 0.008, 0.08, 0.4), a = 0.3 * v;
    const cut = dur ? t + dur + 0.35 : 0;
    partial(B.marimba, 'sine', f, t, a, 0.002, tau, cut);
    partial(B.marimba, 'sine', f * 4, t, a * 0.26, 0.001, tau * 0.12, 0);
    partial(B.marimba, 'sine', f * 10, t, a * 0.07, 0.001, 0.006, 0);
  }
  // Glockenspiel / clochette : partiels inharmoniques.
  function bell(B, t, m, v, pan) {
    const f = mtof(m);
    let dest = B.bell, p = null;
    if (pan) {
      p = makePanner(pan);
      p.connect(B.bell);
      dest = p;
    }
    const o = partial(dest, 'sine', f, t, 0.11 * v, 0.001, 0.32, 0);
    partial(dest, 'sine', f * 2.76, t, 0.045 * v, 0.001, 0.1, 0);
    partial(dest, 'sine', f * 5.4, t, 0.022 * v, 0.001, 0.04, 0);
    if (p && o) o.addEventListener('ended', () => disconnectAll(p));
  }
  // Basse ronde : triangle + sinus, filtrée ; petit 2e harmonique pour les petits haut-parleurs.
  function bass(B, t, m, v, dur) {
    const f = mtof(m), g = ctx.createGain(), a = 0.19 * v;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + 0.008);
    g.gain.setTargetAtTime(a * 0.6, t + 0.008, 0.14);
    g.gain.setTargetAtTime(0, t + dur, 0.045);
    g.connect(B.bass);
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = f;
    o2.frequency.value = f;
    o1.connect(g);
    o2.connect(g);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.35);
    o2.stop(t + dur + 0.35);
    o2.onended = () => disconnectAll(o1, o2, g);
    partial(B.bass, 'sine', f * 2, t, a * 0.35, 0.004, 0.05, 0);
  }
  // Pad : 2 dents de scie désaccordées par note, très filtrées (bus pad à ~950 Hz + LFO lent).
  function pad(B, t, notes, dur, v) {
    const g = ctx.createGain(), a = 0.022 * v;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + Math.min(0.35, dur * 0.5));
    g.gain.setValueAtTime(a, t + dur); // point d'ancrage explicite (évite des interprétations divergentes)
    g.gain.setTargetAtTime(0, t + dur, 0.25);
    g.connect(B.pad);
    let lastO = null;
    notes.forEach((m) => {
      [-7, 7].forEach((c) => {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = mtof(m);
        o.detune.value = c;
        o.connect(g);
        o.start(t);
        o.stop(t + dur + 1.6);
        o.onended = () => disconnectAll(o);
        lastO = o;
      });
    });
    if (lastO) lastO.addEventListener('ended', () => disconnectAll(g));
  }
  // Cuivre doux : 2 dents de scie filtrées avec enveloppe de filtre (« bwah »).
  function brass(B, t, m, v, dur) {
    const f = mtof(m), flt = biquad('lowpass', 300, 1.2), g = ctx.createGain(), a = 0.1 * v;
    flt.frequency.setValueAtTime(300, t);
    flt.frequency.linearRampToValueAtTime(400 + 2400 * v, t + 0.045);
    flt.frequency.setTargetAtTime(900 + 500 * v, t + 0.045, 0.12);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + 0.03);
    g.gain.setTargetAtTime(a * 0.75, t + 0.03, 0.1);
    g.gain.setTargetAtTime(0, t + Math.max(0.05, dur * 0.92), 0.05);
    flt.connect(g);
    g.connect(B.brass);
    const os = [-6, 6].map((c) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = c;
      o.connect(flt);
      o.start(t);
      o.stop(t + dur + 0.4);
      return o;
    });
    os[1].onended = () => disconnectAll(os[0], os[1], flt, g);
  }
  // Flûte douce : sinus + harmoniques 2/3, souffle à l'attaque, vibrato qui arrive après l'attaque.
  function flute(B, t, m, v, dur) {
    const f = mtof(m), a = 0.085 * v, att = Math.min(0.045, dur * 0.3), end = t + Math.max(dur, 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + att);
    g.gain.setTargetAtTime(a * 0.8, t + att, 0.4);
    g.gain.setTargetAtTime(0, end, 0.05);
    g.connect(B.flute);
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = 5.2;
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(11, t + 0.28);
    l.connect(lg);
    const os = [[1, 1], [2, 0.18], [3, 0.05]].map(([r, amp]) => {
      const o = ctx.createOscillator(), og = gainNode(amp);
      o.frequency.value = f * r;
      lg.connect(o.detune);
      o.connect(og);
      og.connect(g);
      o.start(t);
      o.stop(end + 0.4);
      o.onended = () => disconnectAll(o, og);
      return o;
    });
    l.start(t);
    l.stop(end + 0.4);
    os[0].addEventListener('ended', () => disconnectAll(l, lg, g));
    noise({ t, dur: 0.09, type: 'bandpass', f0: Math.min(f * 2, 8000), q: 2, peak: a * 0.45, attack: 0.012, dest: B.flute });
  }
  // Pizzicato : triangle dont le filtre se referme vite.
  function pluck(B, t, m, v) {
    const f = mtof(m), o = ctx.createOscillator(), flt = biquad('lowpass', 3000, 0.8), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = f;
    flt.frequency.setValueAtTime(3000, t);
    flt.frequency.setTargetAtTime(500, t, 0.05);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.16 * v, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.002, 0.09);
    o.connect(flt);
    flt.connect(g);
    g.connect(B.pluck);
    o.start(t);
    o.stop(t + 0.8);
    o.onended = () => disconnectAll(o, flt, g);
  }
  // Kalimba : lame pincée — fondamentale ronde, partiel inharmonique (×6.27) très bref, petit « tic » métallique.
  function kalimba(B, t, m, v, dur) {
    const f = mtof(m), tau = clamp(0.5 - (m - 60) * 0.012, 0.14, 0.55), a = 0.24 * v;
    const cut = dur ? t + dur + 0.45 : 0;
    partial(B.marimba, 'sine', f, t, a, 0.002, tau, cut, f * 1.006);
    partial(B.marimba, 'triangle', f * 2, t, a * 0.08, 0.002, tau * 0.3, cut);
    partial(B.marimba, 'sine', f * 6.27, t, a * 0.07, 0.001, 0.025, 0);
    partial(B.marimba, 'sine', f * 11.2, t, a * 0.025, 0.001, 0.006, 0);
  }
  // Flûte de pan : sinus presque pur, attaque soufflée (« chiff »), souffle continu dans le tuyau, léger vibrato tardif.
  function panflute(B, t, m, v, dur) {
    const f = mtof(m), a = 0.08 * v, att = Math.min(0.035, dur * 0.3), end = t + Math.max(dur, 0.08);
    const g = ctx.createGain(), o = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = gainNode(0.06);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + att);
    g.gain.setTargetAtTime(a * 0.75, t + att, 0.3);
    g.gain.setTargetAtTime(0, end, 0.04);
    g.connect(B.flute);
    o.frequency.setValueAtTime(f * 0.985, t);
    o.frequency.setTargetAtTime(f, t, 0.018);
    o2.frequency.value = f * 2;
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = 4.8;
    lg.gain.setValueAtTime(0, t);
    lg.gain.setValueAtTime(0, t + 0.18);
    lg.gain.linearRampToValueAtTime(7, t + 0.4);
    l.connect(lg);
    lg.connect(o.detune);
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    [o, o2, l].forEach((x) => {
      x.start(t);
      x.stop(end + 0.35);
    });
    o.onended = () => disconnectAll(o, o2, g2, l, lg, g);
    noise({ t, dur: 0.07, type: 'bandpass', f0: Math.min(f * 3, 9000), q: 1.5, peak: a * 0.7, attack: 0.008, dest: B.flute });
    noise({ t, dur: Math.max(0.1, dur), type: 'bandpass', f0: Math.min(f, 8000), q: 7, peak: a * 0.5, attack: 0.03, dest: B.flute });
  }
  // Thérémine (niveau 7) : sinus pur qui « glisse » sur la note, vibrato large qui arrive, octave grave douce.
  function cosmo(B, t, m, v, dur) {
    const f = mtof(m), a = 0.075 * v, att = Math.min(0.05, dur * 0.3), end = t + Math.max(dur, 0.1);
    const g = ctx.createGain(), o = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = gainNode(0.22);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + att);
    g.gain.setTargetAtTime(a * 0.8, t + att, 0.35);
    g.gain.setTargetAtTime(0, end, 0.06);
    g.connect(B.flute);
    o.frequency.setValueAtTime(f * 0.94, t);
    o.frequency.setTargetAtTime(f, t, 0.035);
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(f * 0.47, t);
    o2.frequency.setTargetAtTime(f * 0.5, t, 0.035);
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = 6.2;
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(24, t + 0.3);
    l.connect(lg);
    lg.connect(o.detune);
    lg.connect(o2.detune);
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    [o, o2, l].forEach((x) => {
      x.start(t);
      x.stop(end + 0.4);
    });
    o.onended = () => disconnectAll(o, o2, g2, l, lg, g);
  }
  // --- niveau 10 ---
  // Vibraphone : lame (fondamentale longue, 4e harmonique brève), trémolo du moteur sur un bus créé à la première note.
  function vibesBus(B) {
    if (B.vibes) return B.vibes;
    const g = gainNode(0.82), l = ctx.createOscillator(), lg = gainNode(0.18);
    l.frequency.value = 5.4;
    l.connect(lg);
    lg.connect(g.gain);
    l.start();
    g.connect(B.bell); // sortie neutre du bus
    B.nodes.push(g, lg);
    B.stops.push(l);
    return (B.vibes = g);
  }
  function vibes(B, t, m, v, dur) {
    const f = mtof(m), d = vibesBus(B), a = 0.21 * v, tau = clamp(0.62 - (m - 60) * 0.012, 0.2, 0.7);
    const cut = dur ? t + dur + 0.5 : 0;
    partial(d, 'sine', f, t, a, 0.003, tau, cut);
    partial(d, 'sine', f * 4, t, a * 0.2, 0.002, tau * 0.16, 0);
    partial(d, 'sine', f * 9.9, t, a * 0.04, 0.001, 0.01, 0);
  }
  // Harpe : corde pincée, harmoniques qui s'éteignent de plus en plus vite.
  function harp(B, t, m, v, dur) {
    const f = mtof(m), a = 0.17 * v, tau = clamp(0.42 - (m - 60) * 0.009, 0.1, 0.5);
    const cut = dur ? t + dur + 0.4 : 0;
    partial(B.pluck, 'triangle', f, t, a, 0.003, tau, cut);
    partial(B.pluck, 'sine', f * 2, t, a * 0.34, 0.002, tau * 0.45, 0);
    partial(B.pluck, 'sine', f * 3.01, t, a * 0.12, 0.001, tau * 0.2, 0);
  }
  // Voix de sirène : « ou » doux (triangle + sinus, formant arrondi), glisse sur la note, vibrato qui arrive.
  function siren(B, t, m, v, dur) {
    const f = mtof(m), a = 0.1 * v, att = Math.min(0.06, dur * 0.35), end = t + Math.max(dur, 0.1);
    const pk = ctx.createBiquadFilter(), g = ctx.createGain();
    pk.type = 'peaking';
    pk.frequency.value = 780;
    pk.Q.value = 1.1;
    pk.gain.value = 5;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + att);
    g.gain.setTargetAtTime(a * 0.8, t + att, 0.4);
    g.gain.setTargetAtTime(0, end, 0.09);
    pk.connect(g);
    g.connect(B.flute);
    const l = ctx.createOscillator(), lg = ctx.createGain();
    l.frequency.value = 5;
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(16, t + 0.35);
    l.connect(lg);
    const os = [['triangle', 1, 0.6, -5], ['triangle', 1, 0.6, 6], ['sine', 2, 0.16, 0]].map(([type, r, amp, det]) => {
      const o = ctx.createOscillator(), og = gainNode(amp);
      o.type = type;
      o.detune.value = det;
      o.frequency.setValueAtTime(f * r * 0.965, t);
      o.frequency.setTargetAtTime(f * r, t, 0.028);
      lg.connect(o.detune);
      o.connect(og);
      og.connect(pk);
      o.start(t);
      o.stop(end + 0.65);
      o.onended = () => disconnectAll(o, og);
      return o;
    });
    l.start(t);
    l.stop(end + 0.65);
    os[0].addEventListener('ended', () => disconnectAll(l, lg, pk, g));
  }
  // Basse ronde : sinus qui « tombe » sur la note + un peu de 2e et 3e harmoniques pour les petits haut-parleurs.
  function bassRonde(B, t, m, v, dur) {
    const f = mtof(m), cut = t + dur;
    partial(B.bass, 'sine', f, t, 0.3 * v, 0.008, 0.4, cut, f * 1.35);
    partial(B.bass, 'triangle', f * 2, t, 0.095 * v, 0.006, 0.16, cut);
    partial(B.bass, 'sine', f * 3, t, 0.035 * v, 0.004, 0.07, 0);
  }
  // Nappe marine : triangles désaccordés qui se gonflent comme la houle, octave aiguë très douce.
  function padMer(B, t, notes, dur, v) {
    const g = ctx.createGain(), a = 0.05 * v, up = Math.min(0.5, dur * 0.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + up);
    g.gain.linearRampToValueAtTime(a * 0.7, t + dur);
    g.gain.setTargetAtTime(0, t + dur, 0.3);
    g.connect(B.pad);
    let lastO = null;
    const osc = (type, f, det, dest) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(dest);
      o.start(t);
      o.stop(t + dur + 1.9);
      o.onended = () => disconnectAll(o);
      lastO = o;
    };
    const hi = gainNode(0.22);
    hi.connect(g);
    notes.forEach((m, i) => {
      osc('triangle', mtof(m), -8, g);
      osc('triangle', mtof(m), 8, g);
      if (i < 2) osc('sine', mtof(m + 12), 3, hi);
    });
    if (lastO) lastO.addEventListener('ended', () => disconnectAll(hi, g));
  }

  function play(B, inst, t, m, v, dur) {
    if (inst === 'steel') steel(B, t, m, v, dur);
    else if (inst === 'vibes') vibes(B, t, m, v, dur);
    else if (inst === 'harp') harp(B, t, m, v, dur);
    else if (inst === 'siren') siren(B, t, m, v, dur);
    else if (inst === 'cosmo') cosmo(B, t, m, v, dur);
    else if (inst === 'kalimba') kalimba(B, t, m, v, dur);
    else if (inst === 'panflute') panflute(B, t, m, v, dur);
    else if (inst === 'flute') flute(B, t, m, v, dur);
    else if (inst === 'pluck') pluck(B, t, m, v);
    else if (inst === 'marimba') marimba(B, t, m, v, dur);
    else if (inst === 'bell') bell(B, t, m, v);
    else if (inst === 'brass') brass(B, t, m, v, dur);
  }

  // --- percussions (douces) ---
  function noiseSrc(t, dur) {
    const s = ctx.createBufferSource();
    s.buffer = whiteBuf;
    s.loop = true;
    s.start(t, Math.random() * (whiteBuf.duration - 0.1));
    s.stop(t + dur);
    return s;
  }
  function percNoise(dest, t, peak, attack, tau) {
    const s = noiseSrc(t, attack + tau * 7), g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, tau);
    s.connect(g);
    g.connect(dest);
    s.onended = () => disconnectAll(s, g);
  }
  function kick(B, t, v) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.11);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.38 * v, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.01, 0.085);
    o.connect(g);
    g.connect(B.drum);
    o.start(t);
    o.stop(t + 0.65);
    o.onended = () => disconnectAll(o, g);
  }
  function snare(B, t, v) {
    percNoise(B.snare, t, 0.2 * v, 0.002, 0.045);
    partial(B.drum, 'sine', 175, t, 0.08 * v, 0.002, 0.035, 0, 205);
  }
  const shaker = (B, t, v) => percNoise(B.shaker, t, 0.09 * v, 0.006, 0.018);
  const shimmer = (B, t, v) => percNoise(B.shimmer, t, 0.045 * v, 0.012, 0.38);
  const conga = (B, t, f, v) => partial(B.drum, 'sine', f, t, 0.17 * v, 0.002, f > 280 ? 0.05 : 0.075, 0, f * 1.35);
  const tamb = (B, t, v) => percNoise(B.shimmer, t, 0.06 * v, 0.002, 0.045);
  function tom(B, t, f, v) {
    partial(B.drum, 'sine', f, t, 0.28 * v, 0.002, f < 80 ? 0.3 : 0.16, 0, f * 1.7);
    percNoise(B.snare, t, 0.03 * v, 0.001, 0.02);
  }
  function clap(B, t, v) {
    [0, 0.009, 0.018].forEach((d) => percNoise(B.snare, t + d, 0.13 * v, 0.001, 0.008));
    percNoise(B.snare, t + 0.027, 0.12 * v, 0.001, 0.06);
  }

  // --- percussions tribales (niveau 6) ---
  function tamtam(B, t, f, v) {
    partial(B.drum, 'sine', f, t, 0.3 * v, 0.003, f < 90 ? 0.2 : 0.13, 0, f * 1.5);
    partial(B.drum, 'sine', f * 1.52, t, 0.06 * v, 0.002, 0.05, 0);
    percNoise(B.snare, t, 0.035 * v, 0.001, 0.014); // claque de la main sur la peau
  }
  function bongo(B, t, f, v) {
    partial(B.drum, 'sine', f, t, 0.15 * v, 0.001, 0.045, 0, f * 1.25);
    percNoise(B.snare, t, 0.022 * v, 0.001, 0.006);
  }
  // Oiseau exotique : « tu-wiiit » (2 glissandos montants) ou trille de toucan.
  function jungleBird(B, t, v, kind) {
    const f = rand(1900, 2600), n = kind ? 6 : 2;
    for (let i = 0; i < n; i++) {
      const tt = t + i * (kind ? 0.055 : 0.16), d = kind ? 0.045 : 0.12;
      const o = ctx.createOscillator(), g = ctx.createGain();
      const f0 = kind ? f * (i & 1 ? 1.26 : 1) : f * (i ? 1.05 : 0.9);
      o.frequency.setValueAtTime(f0, tt);
      o.frequency.exponentialRampToValueAtTime(f0 * (kind ? 1.08 : 1.55), tt + d);
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.045 * v, tt + 0.012);
      g.gain.setValueAtTime(0.045 * v, tt + d * 0.6);
      g.gain.linearRampToValueAtTime(0, tt + d);
      o.connect(g);
      g.connect(B.bell);
      o.start(tt);
      o.stop(tt + d + 0.02);
      o.onended = () => disconnectAll(o, g);
    }
  }
  const BONGO = { 2: [520, 0.6], 4: [390, 0.7], 5: [520, 0.45], 9: [520, 0.5], 13: [390, 0.6], 14: [520, 0.55], 15: [520, 0.4] };

  // « zap » de pistolet laser jouet (niveau 7)
  function zap(B, t, v, up) {
    const f0 = up ? 420 : 1500, f1 = up ? 1700 : 260;
    partial(B.bell, 'sine', f1, t, 0.05 * v, 0.002, 0.07, 0, f0);
    partial(B.bell, 'square', f1 * 0.5, t, 0.008 * v, 0.002, 0.05, 0, f0 * 0.5);
  }
  // « bloup » percussif (niveau 10) : goutte accordée qui monte
  function bloup(B, t, f, v) {
    partial(B.drum, 'sine', f * 1.8, t, 0.15 * v, 0.003, 0.045, 0, f);
    partial(B.drum, 'sine', f * 2.6, t + 0.018, 0.05 * v, 0.002, 0.02, 0, f * 1.6);
  }
  const BLOUP = { 3: [392, 0.8], 6: [311, 0.65], 7: [466, 0.4], 10: [392, 0.55], 11: [523, 0.8], 14: [466, 0.7] };
  const GLISS = [63, 67, 70, 75, 79, 82, 87, 91]; // harpe : remontée en fin de section
  const SHAKE = [0.45, 0.18, 0.75, 0.22];
  function drums(B, style, sb, bar, lastBar, t) {
    const first = bar === 0 && sb === 0;
    if (style === 'ocean') {
      if (first) shimmer(B, t, 1);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 1 : 0.85);
      if (sb === 10 && bar % 2 === 1) kick(B, t, 0.5);
      shaker(B, t, SHAKE[sb & 3] * 0.8);
      if (sb % 4 === 2) tamb(B, t, 0.45);
      if (sb === 4 || sb === 12) {
        clap(B, t, 0.5);
        snare(B, t, 0.4);
      }
      if (lastBar && sb >= 8) harp(B, t, GLISS[sb - 8], 0.5 + 0.05 * (sb - 8), 0.5);
      else if (BLOUP[sb] && (sb !== 7 || bar & 1)) bloup(B, t, BLOUP[sb][0], BLOUP[sb][1]);
      if (bar % 4 === 0 && sb === 0 && !first) shimmer(B, t, 0.5);
    } else if (style === 'oceanLite') {
      if (first) shimmer(B, t, 0.7);
      if (sb === 0) kick(B, t, 0.75);
      if (sb === 8) kick(B, t, 0.5);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.65);
      if (sb === 12) clap(B, t, 0.35);
      if (BLOUP[sb] && !(lastBar && sb >= 8)) bloup(B, t, BLOUP[sb][0] * 0.75, BLOUP[sb][1]);
      if (bar % 4 === 1 && sb === 0) partial(B.bell, 'sine', 1244.5, t, 0.07, 0.004, 0.45, 0); // ping de sonar
      if (lastBar && sb >= 8) {
        harp(B, t, GLISS[sb - 8] + (sb > 11 ? 0 : -12), 0.5 + 0.06 * (sb - 8), 0.5);
        snare(B, t, 0.15 + 0.06 * (sb - 8));
      }
    } else if (style === 'cosmic') {
      if (first) shimmer(B, t, 1);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 0.95 : 0.8);
      if (sb === 10 && bar % 2 === 1) kick(B, t, 0.45);
      shaker(B, t, SHAKE[sb & 3] * 0.75);
      if (lastBar && sb >= 8) zap(B, t, 0.5 + 0.06 * (sb - 8), true); // montée « laser »
      else {
        if (sb === 4 || sb === 12) { clap(B, t, 0.6); snare(B, t, 0.35); }
        if (sb === 14 && bar % 2 === 0) zap(B, t, 0.7, false);
        if (sb === 6 && bar % 4 === 3) zap(B, t, 0.55, false);
      }
      if (bar % 4 === 0 && sb === 0 && !first) shimmer(B, t, 0.5);
    } else if (style === 'cosmicLite') {
      if (first) shimmer(B, t, 0.7);
      if (sb === 0) kick(B, t, 0.6);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.55);
      if (sb === 12) clap(B, t, 0.35);
      if (sb === 6 || sb === 14) zap(B, t, 0.35, sb === 6);
      if (lastBar && sb >= 8) zap(B, t, 0.35 + 0.06 * (sb - 8), true);
    } else if (style === 'jungle') {
      if (first) shimmer(B, t, 0.6);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 0.75 : 0.55);
      shaker(B, t, SHAKE[sb & 3] * 0.85);
      if (lastBar && sb >= 12) tamtam(B, t, [150, 125, 100, 80][sb - 12], 0.85); // roulement de tam-tams
      else {
        if (sb === 0 || sb === 6) tamtam(B, t, 72, sb === 0 ? 1 : 0.8);
        if (sb === 3) tamtam(B, t, 98, 0.55);
        if (sb === 10) tamtam(B, t, 122, 0.7);
        if (sb === 12) clap(B, t, bar & 1 ? 0.5 : 0.35);
        const b = BONGO[sb];
        if (b) bongo(B, t, b[0], b[1]);
      }
      if (bar % 4 === 1 && sb === 6) jungleBird(B, t + rand(0, 0.04), 0.6, 0);
      if (bar % 8 === 6 && sb === 2 && Math.random() < 0.7) jungleBird(B, t, 0.45, 1);
    } else if (style === 'jungleLite') {
      if (first) shimmer(B, t, 0.4);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.7);
      if (sb === 0) tamtam(B, t, 72, 0.75);
      if (sb === 6) tamtam(B, t, 98, 0.5);
      if (sb === 10) tamtam(B, t, 122, 0.45);
      if (sb === 4 || sb === 13) bongo(B, t, sb === 4 ? 390 : 520, 0.5);
      if (lastBar && sb >= 8) bongo(B, t, sb & 1 ? 520 : 390, 0.35 + 0.06 * (sb - 8)); // montée vers le thème
      if (bar % 2 === 1 && sb === 8) jungleBird(B, t + rand(0, 0.05), 0.55, bar % 4 === 3 ? 1 : 0);
    } else if (style === 'full') {
      if (first) shimmer(B, t, 0.8);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 1 : 0.85);
      if (bar % 2 === 1 && sb === 14 && !lastBar) kick(B, t, 0.45);
      shaker(B, t, SHAKE[sb & 3]);
      if (lastBar && sb >= 12) {
        conga(B, t, sb < 14 ? 330 : 220, 0.9); // petit roulement de congas
        if (sb === 12) snare(B, t, 0.55);
      } else {
        if (sb === 4 || sb === 12) snare(B, t, 0.85);
        if (sb === 7 && bar % 4 === 3) snare(B, t, 0.25);
        if (sb === 3 || sb === 11) conga(B, t, 330, 0.6);
        if (sb === 6 || sb === 14) conga(B, t, 220, 0.75);
      }
    } else if (style === 'groove') {
      if (first) shimmer(B, t, 0.5);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 0.9 : 0.7);
      if (sb === 12) snare(B, t, 0.55);
      shaker(B, t, SHAKE[sb & 3] * 0.85);
      if (sb === 3) conga(B, t, 330, 0.5);
      if (sb === 6 || sb === 14) conga(B, t, 220, 0.7);
      if (lastBar && sb === 10) conga(B, t, 330, 0.6);
    } else if (style === 'light') {
      if (sb === 0) kick(B, t, 0.7);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3]);
      if (sb === 3 || sb === 11) conga(B, t, 330, 0.45);
      if (sb === 6 || sb === 14) conga(B, t, 220, 0.6);
      if (lastBar && sb >= 8) snare(B, t, 0.18 + 0.07 * (sb - 8)); // montée vers le thème
    } else if (style === 'calm') {
      if (first) shimmer(B, t, 0.4);
      if (sb === 0) kick(B, t, 0.5);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.7);
      if (sb === 6 || sb === 14) conga(B, t, 220, 0.45);
      if (sb === 11 && bar % 2 === 1) conga(B, t, 330, 0.35);
    } else if (style === 'adv') {
      if (first) shimmer(B, t, 0.8);
      if (sb === 0 || sb === 8) kick(B, t, sb === 0 ? 1 : 0.85);
      if (sb === 10 && bar % 2 === 1) kick(B, t, 0.5);
      shaker(B, t, SHAKE[sb & 3] * 0.7);
      if (sb % 4 === 2) tamb(B, t, 0.8);
      if (lastBar && sb >= 12) tom(B, t, [170, 150, 125, 100][sb - 12], 0.8);
      else {
        if (sb === 4 || sb === 12) snare(B, t, 0.85);
        if (sb === 3 || sb === 11) conga(B, t, 330, 0.5);
      }
    } else if (style === 'mystery') {
      if (first) shimmer(B, t, 0.35);
      if (sb === 0) kick(B, t, 0.6);
      if (sb === 8 && bar % 2) kick(B, t, 0.4);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.6);
      if (lastBar && sb >= 12) conga(B, t, 330 - (sb - 12) * 35, 0.6);
      else if (sb === 3 || sb === 6 || sb === 11 || sb === 14) conga(B, t, sb === 6 || sb === 14 ? 220 : 400, 0.45); // tic-tac
      if (sb === 12) clap(B, t, 0.3); // claquement de doigts
    } else if (style === 'drive') {
      if (first) shimmer(B, t, 1);
      if (sb % 4 === 0) kick(B, t, sb === 0 ? 1 : 0.85);
      shaker(B, t, SHAKE[sb & 3]);
      if (sb % 4 === 2) tamb(B, t, 0.9);
      if (lastBar && sb >= 8) tom(B, t, [180, 180, 160, 160, 135, 135, 110, 110][sb - 8], 0.55 + 0.05 * (sb - 8));
      else if (sb === 4 || sb === 12) {
        clap(B, t, 0.75);
        snare(B, t, 0.45);
      }
    } else if (style === 'toms') {
      if (first) shimmer(B, t, 0.6);
      if (sb === 0 || sb === 8) kick(B, t, 0.9);
      if (sb === 3) tom(B, t, 130, 0.7);
      if (sb === 6) tom(B, t, 170, 0.7);
      if (sb === 10) tom(B, t, 100, 0.8);
      if (sb === 14) tom(B, t, 130, 0.6);
      if (sb === 12) clap(B, t, 0.7);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.8);
      if (lastBar && sb >= 8) snare(B, t, 0.25 + 0.08 * (sb - 8));
    } else if (style === 'epic') {
      if (first) shimmer(B, t, 1.2);
      shaker(B, t, SHAKE[sb & 3] * 0.6);
      if (lastBar && sb >= 8) tom(B, t, [150, 150, 130, 130, 110, 110, 90, 90][sb - 8], 0.5 + 0.07 * (sb - 8));
      else {
        if (sb === 0 || sb === 10) tom(B, t, 62, 1); // timbale
        if (sb === 6 || sb === 8) tom(B, t, 110, 0.7);
        if (sb === 12) snare(B, t, 0.6);
      }
    } else if (style === 'epicFull') {
      if (first) shimmer(B, t, 1.2);
      if (sb === 0 || sb === 8) kick(B, t, 0.95);
      if (sb === 0) tom(B, t, 62, 0.7);
      if (sb % 4 === 2) tamb(B, t, 0.8);
      shaker(B, t, SHAKE[sb & 3] * 0.8);
      if (lastBar && sb >= 12) tom(B, t, [150, 130, 110, 90][sb - 12], 0.8);
      else if (sb === 4 || sb === 12) snare(B, t, 0.9);
    } else if (style === 'march') {
      if (first) shimmer(B, t, 1);
      if (sb === 0 || sb === 8) kick(B, t, 0.9);
      if (lastBar && sb >= 8) snare(B, t, 0.3 + 0.08 * (sb - 8));
      else if (sb === 4 || sb === 12) snare(B, t, 0.8);
      if (!(sb & 1)) shaker(B, t, SHAKE[sb & 3] * 0.6);
    }
  }

  // --- harmonie ---
  function voice(tones, lo, hi) {
    const out = [];
    for (let m = lo; m <= hi; m++) if (tones.indexOf(pcOf(m)) >= 0) out.push(m);
    return out;
  }
  function bassRoot(pc) {
    let m = 36 + pc;
    if (m < 38) m += 12;
    return m; // D2..C3
  }
  function below(m, tones) {
    for (let k = m - 3; k > m - 10; k--) if (tones.indexOf(pcOf(k)) >= 0) return k;
    return m - 12;
  }
  // Motifs de basse par longueur d'accord : position → [degré, durée (doubles-croches), vélocité]
  const BASS = {
    calypso: {
      16: { 0: ['r', 5, 1], 6: ['5', 2, 0.8], 8: ['r', 4, 0.9], 12: ['5', 2, 0.75], 14: ['3', 2, 0.8] },
      8: { 0: ['r', 4, 1], 6: ['5', 2, 0.8] },
    },
    calm: { 16: { 0: ['r', 7, 0.9], 8: ['5', 6, 0.75] }, 8: { 0: ['r', 7, 0.85] } },
    drive: {
      16: { 0: ['r', 2, 1], 2: ['o', 2, 0.75], 4: ['r', 2, 0.9], 6: ['o', 2, 0.75], 8: ['r', 2, 1], 10: ['o', 2, 0.75], 12: ['r', 2, 0.9], 14: ['o', 2, 0.75] },
      8: { 0: ['r', 2, 1], 2: ['o', 2, 0.75], 4: ['r', 2, 0.9], 6: ['o', 2, 0.75] },
    },
    mystery: {
      16: { 0: ['r', 3, 1], 3: ['5', 3, 0.8], 6: ['r', 2, 0.85], 10: ['5', 2, 0.75], 12: ['r', 4, 0.9] },
      8: { 0: ['r', 3, 1], 3: ['5', 3, 0.8], 6: ['r', 2, 0.8] },
    },
    pulse: {
      16: { 0: ['r', 2, 1], 2: ['r', 2, 0.65], 4: ['r', 2, 0.8], 6: ['r', 2, 0.65], 8: ['r', 2, 0.95], 10: ['r', 2, 0.65], 12: ['5', 2, 0.85], 14: ['5', 2, 0.7] },
      8: { 0: ['r', 2, 1], 2: ['r', 2, 0.65], 4: ['r', 2, 0.8], 6: ['5', 2, 0.7] },
    },
    march: {
      16: { 0: ['r', 3, 1], 4: ['5', 3, 0.8], 8: ['r', 3, 0.9], 12: ['5', 3, 0.8] },
      8: { 0: ['r', 3, 1], 4: ['5', 3, 0.8] },
    },
    // rebondissante (niveau 6) : fondamentale, petit saut d'octave en levée, quinte, tierce de passage
    bounce: {
      16: { 0: ['r', 2, 1], 3: ['o', 1, 0.7], 4: ['5', 2, 0.8], 6: ['r', 2, 0.85], 8: ['r', 2, 0.95], 10: ['o', 2, 0.7], 12: ['5', 2, 0.8], 14: ['3', 2, 0.75] },
      8: { 0: ['r', 2, 1], 3: ['o', 1, 0.7], 4: ['5', 2, 0.8], 6: ['r', 2, 0.8] },
    },
    // houle (niveau 10) : longue, croche pointée qui relance, octave en levée
    houle: {
      16: { 0: ['r', 3, 1], 3: ['r', 2, 0.7], 6: ['5', 2, 0.85], 8: ['r', 3, 0.95], 11: ['o', 2, 0.7], 14: ['5', 2, 0.8] },
      8: { 0: ['r', 3, 1], 3: ['o', 2, 0.7], 6: ['5', 2, 0.8] },
    },
  };
  const ARP = [0, 1, 2, 3, 4, 3, 2, 1];
  // ruissellement de harpe (niveau 10) : degré par double-croche, −1 = silence
  const FLOW = [0, 1, 2, 3, 4, 5, -1, 5, 4, 3, 2, 1, 2, 3, -1, 2];

  function scheduleStep(tr, t) {
    const en = tr.song.arr[tr.arr], sec = SECTIONS[en.s], B = tr.bus, spb = tr.stepDur;
    const st = tr.step, sb = st & 15, bar = st >> 4, lastBar = bar === sec.bars - 1;
    const c = sec.chordAt[st], rel = st - c.start;
    // mélodie
    const n = sec.mel[st];
    if (n) {
      const dur = n.dur * spb, m = n.midi + (en.leadOct || 0);
      const acc = (sb % 4 === 0 ? 1 : sb % 2 === 0 ? 0.88 : 0.8) * rand(0.93, 1);
      let lead = en.lead;
      if (lead === 'alt') {
        // pont : questions au marimba, réponses au steel drum, les deux ensemble à la fin
        if (bar >= 6) play(B, en.altB || 'steel', t, m, acc * 0.85, dur);
        lead = bar >= 6 || bar % 2 === 0 ? en.altA || 'marimba' : en.altB || 'steel';
      }
      play(B, lead, t, m, acc * (en.leadV || (lead === 'marimba' ? 1.25 : 1)), dur);
      if (en.dbl) play(B, en.dbl[0], t, n.midi + en.dbl[1], acc * en.dbl[2], dur);
      if (en.harm) play(B, en.harm[0], t, below(n.midi, c.tones) + en.harm[1], acc * en.harm[2], dur);
    }
    // pad
    if (rel === 0 && en.pad) (en.padInst === 'mer' ? padMer : pad)(B, t, voice(c.tones, 55, 67).slice(0, 4), c.len * spb, en.pad);
    // basse
    const pat = BASS[en.bass] && BASS[en.bass][c.len === 16 ? 16 : 8];
    const bn = pat && pat[rel];
    if (bn) {
      const r = bassRoot(c.root);
      let m = r;
      if (bn[0] === '5') m = r + 7 <= 50 ? r + 7 : r - 5;
      else if (bn[0] === 'o') m = r + 12;
      else if (bn[0] === '3') m = voice(c.tones.slice(1, 2), r + 1, r + 12)[0] || r;
      (en.bassInst === 'ronde' ? bassRonde : bass)(B, t, m, bn[2], bn[1] * spb * 0.9);
    }
    // accompagnement
    const cv = en.compV || 1, ci = en.compInst;
    if (en.comp === 'skank' && rel % 4 === 2) {
      const v = voice(c.tones, 57, 70), k = (rel >> 2) & 1;
      const lvl = (ci === 'steel' ? 0.32 : 0.4) * cv;
      for (let i = k; i < Math.min(v.length, k + 2); i++) play(B, ci, t, v[i], lvl * (sb === 2 || sb === 10 ? 1 : 0.85), spb * 1.5);
    } else if (en.comp === 'arp' && !(rel & 1)) {
      const v = voice(c.tones, 53, 74);
      play(B, ci, t, v[ARP[(rel >> 1) & 7] % v.length], (ci === 'steel' ? 0.3 : 0.38) * cv * (rel % 4 === 0 ? 1 : 0.8), spb * 2);
    } else if (en.comp === 'flow' && FLOW[sb] >= 0) {
      const v = voice(c.tones, 58, 82);
      play(B, ci, t, v[FLOW[sb] % v.length], 0.42 * cv * (sb % 4 === 0 ? 1 : 0.75), spb * 2);
    } else if (en.comp === 'stab' && (sb === 4 || sb === 12)) {
      voice(c.tones, 60, 72).forEach((m) => play(B, ci, t, m, (ci === 'brass' ? 0.55 : 0.28) * cv, spb * (ci === 'brass' ? 1.5 : 2)));
    }
    drums(B, en.drums, sb, bar, lastBar, t);
  }

  // ---------------------------------------------------------------- séquenceur
  function newTrack(name, now) {
    const song = SONGS[name], g = ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(song.level, now + song.fadeIn);
    g.connect(N.musicIn);
    return { name, song, gain: g, bus: makeInstBus(g), step: 0, arr: 0, nextTime: now + 0.06, stepDur: 60 / song.bpm / 4, stopAt: Infinity };
  }
  function fadeOutTrack(tr, now) {
    holdParam(tr.gain.gain, now);
    tr.gain.gain.linearRampToValueAtTime(0, now + 1.0);
    tr.stopAt = now + 1.05;
  }
  function pump(until) {
    const now = ctx.currentTime;
    for (let i = tracks.length - 1; i >= 0; i--) {
      const tr = tracks[i];
      if (tr.nextTime < now - 0.15) tr.nextTime = now + 0.03; // retour d'arrière-plan : on se recale
      while (tr.nextTime < until && tr.nextTime < tr.stopAt) {
        const t = tr.nextTime + (tr.step & 1 ? tr.song.swing * tr.stepDur : 0);
        try { scheduleStep(tr, t); } catch (e) {}
        tr.nextTime += tr.stepDur;
        if (++tr.step >= SECTIONS[tr.song.arr[tr.arr].s].steps) {
          tr.step = 0;
          tr.arr = (tr.arr + 1) % tr.song.arr.length;
        }
      }
      if (tr.stopAt !== Infinity && now > tr.stopAt + 2.5) {
        tr.bus.dispose();
        disconnectAll(tr.gain);
        tracks.splice(i, 1);
      }
    }
  }
  function watchdog() {
    // si le jeu cesse d'appeler setEngine / setOpponents / setWater, on éteint en fondu
    const t = performance.now();
    if (engineOn && t - lastEngineCall > 300) {
      engineOn = false;
      setP(E.out.gain, 'eg', 0, 0.15);
      setP(E.tg.gain, 'tg', 0, 0.1);
      setP(E.tng.gain, 'tng', 0, 0.1);
    }
    if (oppOn && t - lastOppCall > 300) {
      oppOn = false;
      for (let i = 0; i < OPP.length; i++) setP(OPP[i].g.gain, 'og' + i, 0, 0.2);
    }
    if (waterOn && t - lastWaterCall > 400) {
      waterOn = false;
      setP(N.waterBus.gain, 'wb', 0, 0.5);
      setP(W.hiss.gain, 'wh', 0, 0.1);
      setP(W.rum.gain, 'wr', 0, 0.1);
    }
    // chutes : plus d'appels (sortie du niveau) → fondu puis libération des nœuds
    if (FALLS && t - lastFallsCall > 400) fallsLevel(0);
    if (TUBE) tubeTick(ctx.currentTime);
  }
  function tick() {
    if (!ready) return;
    pump(ctx.currentTime + LOOKAHEAD);
    watchdog();
    pruneVoices(ctx.currentTime);
  }

  // ================================================================ CONSTRUCTION DU GRAPHE
  function buildGraph() {
    whiteBuf = makeWhite(3);
    // maître : mute → compresseur doux → écrêteur doux (filet de sécurité) → sortie
    N.master = gainNode(muted ? 0 : MIX.master);
    // filtre « tête sous l'eau » (caméra qui plonge) : grand ouvert par défaut
    N.uwLP = biquad('lowpass', Math.min(20000, ctx.sampleRate * 0.45), 0.7);
    N.comp = ctx.createDynamicsCompressor();
    N.comp.threshold.value = -12;
    N.comp.knee.value = 10;
    N.comp.ratio.value = 2.5;
    N.comp.attack.value = 0.005;
    N.comp.release.value = 0.25;
    N.clip = ctx.createWaveShaper();
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = ((i / (n - 1)) * 2 - 1) * 2, ax = Math.abs(x);
      const y = ax < 0.75 ? ax : 0.75 + 0.25 * Math.tanh((ax - 0.75) / 0.25);
      curve[i] = x < 0 ? -y : y;
    }
    N.clip.curve = curve;
    N.preClip = gainNode(0.5);
    N.master.connect(N.uwLP);
    N.uwLP.connect(N.comp);
    N.comp.connect(N.preClip);
    N.preClip.connect(N.clip);
    N.clip.connect(ctx.destination);

    N.reverb = ctx.createConvolver();
    N.reverb.buffer = makeIR(1.6);
    N.revOut = gainNode(0.9);
    N.reverb.connect(N.revOut);
    N.revOut.connect(N.master);

    N.musicIn = gainNode(1);
    N.duck = gainNode(1);
    N.musicBus = gainNode(MIX.music);
    N.musicIn.connect(N.duck);
    N.talkDuck = gainNode(1); // niveau 10 : la musique s'efface un peu derrière les voix (setTalk) ; 1 = neutre
    N.duck.connect(N.talkDuck);
    N.talkDuck.connect(N.musicBus);
    N.musicBus.connect(N.master);
    N.musicRev = gainNode(0.24);
    N.musicBus.connect(N.musicRev);
    N.musicRev.connect(N.reverb);

    N.sfxBus = gainNode(MIX.sfx);
    N.sfxBus.connect(N.master);
    N.sfxRev = gainNode(0.13);
    N.sfxBus.connect(N.sfxRev);
    N.sfxRev.connect(N.reverb);
    SB = makeInstBus(N.sfxBus);
    // dinosaures + foule : sous-bus des effets, un peu plus de réverbération (« grand espace »)
    N.dinoBus = gainNode(1);
    N.dinoBus.connect(N.sfxBus);
    N.dinoRev = gainNode(0.22);
    N.dinoBus.connect(N.dinoRev);
    N.dinoRev.connect(N.reverb);
    // chutes d'eau (niveau 6) : nœuds créés à la demande par setFalls
    N.fallsBus = gainNode(MIX.falls);
    N.fallsBus.connect(N.master);

    N.engineBus = gainNode(MIX.engine);
    N.engineBus.connect(N.master);
    N.waterBus = gainNode(0);
    N.waterBus.connect(N.master);

    buildEngine();
    buildOpponents();
    buildWater();

    // niveau 10 : départs vers la résonance du tube (dans le vide tant que buildTube ne les branche pas)
    N.tubeIn = gainNode(1);
    [[N.engineBus, 0.5], [N.sfxBus, 0.55], [W.hiss, 0.35]].forEach(([src, v]) => {
      const g = gainNode(v);
      src.connect(g);
      g.connect(N.tubeIn);
    });
  }

  // Timbre moteur : harmoniques décroissantes, impaires renforcées (« ring-ding » 2 temps).
  function engineWave() {
    const k = 32, re = new Float32Array(k + 1), im = new Float32Array(k + 1);
    for (let i = 1; i <= k; i++) {
      let a = 1 / Math.pow(i, 1.15);
      if (i % 2) a *= 1.25;
      if (i === 2 || i === 3) a *= 1.4;
      if (i > 12) a *= 0.6;
      im[i] = a;
    }
    return ctx.createPeriodicWave(re, im);
  }

  function buildEngine() {
    E = {};
    const wave = engineWave(), f = 40;
    E.wave = wave;
    E.am = gainNode(0.7); // modulation d'amplitude = « coups » de combustion
    E.o1 = ctx.createOscillator();
    E.o1.setPeriodicWave(wave);
    E.o1.frequency.value = f;
    E.o2 = ctx.createOscillator();
    E.o2.setPeriodicWave(wave);
    E.o2.frequency.value = f * 1.011;
    E.sub = ctx.createOscillator();
    E.sub.frequency.value = f * 0.5;
    E.lfo = ctx.createOscillator();
    E.lfo.frequency.value = f * 0.5;
    E.lfoDepth = gainNode(0.3);
    const g1 = gainNode(0.5), g2 = gainNode(0.28), gs = gainNode(0.5);
    E.o1.connect(g1);
    E.o2.connect(g2);
    E.sub.connect(gs);
    g1.connect(E.am);
    g2.connect(E.am);
    gs.connect(E.am);
    E.lfo.connect(E.lfoDepth);
    E.lfoDepth.connect(E.am.gain);
    // texture : bruit filtré (admission / échappement)
    E.noise = loopSource(whiteBuf, 0.3);
    E.nbp = biquad('bandpass', 600, 0.9);
    E.ng = gainNode(0);
    E.noise.connect(E.nbp);
    E.nbp.connect(E.ng);
    // chaîne : saturation douce → passe-bas (gaz) → passe-bas « eau » → volume
    E.drive = ctx.createWaveShaper();
    const n = 1024, c = new Float32Array(n), k = 1.6;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    E.drive.curve = c;
    E.drive.oversample = '2x';
    E.lp = biquad('lowpass', 500, 0.9);
    E.wlp = biquad('lowpass', 2600, 0.5);
    E.out = gainNode(0);
    E.am.connect(E.drive);
    E.ng.connect(E.drive);
    E.drive.connect(E.lp);
    E.lp.connect(E.wlp);
    E.wlp.connect(E.out);
    E.out.connect(N.engineBus);
    // turbo (supervitesse) : sifflement doux + souffle
    E.tw = ctx.createOscillator();
    E.tw.frequency.value = 2200;
    E.twLfo = ctx.createOscillator();
    E.twLfo.frequency.value = 5.2;
    const twDepth = gainNode(9);
    E.twLfo.connect(twDepth);
    twDepth.connect(E.tw.detune);
    E.tg = gainNode(0);
    E.tw.connect(E.tg);
    E.tg.connect(N.engineBus);
    E.tnbp = biquad('bandpass', 3800, 1.8);
    E.tng = gainNode(0);
    E.noise.connect(E.tnbp);
    E.tnbp.connect(E.tng);
    E.tng.connect(N.engineBus);
    [E.o1, E.o2, E.sub, E.lfo, E.tw, E.twLfo].forEach((o) => o.start());
  }

  function buildOpponents() {
    OPP = [];
    for (let i = 0; i < 3; i++) {
      const v = {};
      v.o = ctx.createOscillator();
      v.o.setPeriodicWave(E.wave);
      v.o.frequency.value = 50;
      v.s = ctx.createOscillator();
      v.s.frequency.value = 25;
      const sg = gainNode(0.45), mg = gainNode(0.6);
      v.lp = biquad('lowpass', 1000, 0.7);
      v.g = gainNode(0);
      v.p = makePanner((i - 1) * 0.35);
      v.o.connect(mg);
      v.s.connect(sg);
      sg.connect(mg);
      mg.connect(v.lp);
      v.lp.connect(v.g);
      v.g.connect(v.p);
      v.p.connect(N.engineBus);
      v.o.start();
      v.s.start();
      OPP.push(v);
    }
  }

  function buildWater() {
    W = {};
    W.sea = gainNode(0.17);
    W.sea.connect(N.waterBus);
    // houle : deux bruits rose/brun décorrélés (G/D), filtrés, avec LFO lents de volume et de couleur
    [[-0.7, 0.083, 0.117], [0.7, 0.101, 0.071]].forEach(([pan, fA, fF]) => {
      const src = loopSource(makeLoopNoise(6, 0.55), Math.random() * 5);
      const lp = biquad('lowpass', 520, 0.4);
      const lfoF = ctx.createOscillator(), dF = gainNode(300);
      lfoF.frequency.value = fF;
      lfoF.connect(dF);
      dF.connect(lp.frequency);
      const sw = gainNode(0.55), lfoA = ctx.createOscillator(), dA = gainNode(0.4);
      lfoA.frequency.value = fA;
      lfoA.connect(dA);
      dA.connect(sw.gain);
      const p = makePanner(pan);
      src.connect(lp);
      lp.connect(sw);
      sw.connect(p);
      p.connect(W.sea);
      lfoF.start();
      lfoA.start();
    });
    // écume qui se retire
    const wash = loopSource(whiteBuf, 1.1), wbp = biquad('bandpass', 1800, 0.6), wg = gainNode(0.03);
    const wl = ctx.createOscillator(), wd = gainNode(0.026);
    wl.frequency.value = 0.055;
    wl.connect(wd);
    wd.connect(wg.gain);
    wash.connect(wbp);
    wbp.connect(wg);
    wg.connect(W.sea);
    wl.start();
    // coque : chuintement (passe-bande) + grondement sourd, proportionnels à la vitesse
    const hs = loopSource(makeLoopNoise(4, 0), 1.0); // rose : chuintement moins criard que du blanc
    W.hbp = biquad('bandpass', 900, 0.7);
    W.hiss = gainNode(0);
    hs.connect(W.hbp);
    W.hbp.connect(W.hiss);
    W.hiss.connect(N.waterBus);
    const rs = loopSource(makeLoopNoise(4, 0.3), 0);
    const rlp = biquad('lowpass', 240, 0.6);
    W.rum = gainNode(0);
    rs.connect(rlp);
    rlp.connect(W.rum);
    W.rum.connect(N.waterBus);
  }

  // ================================================================ EFFETS (helpers)
  function routeTo(dest, pan) {
    if (!pan) return { dest, p: null };
    const p = makePanner(pan);
    p.connect(dest);
    return { dest: p, p };
  }
  // Bruit filtré avec balayage de fréquence.
  function noise(o) {
    const t = o.t, dur = o.dur, attack = o.attack || 0.005, r = routeTo(o.dest || N.sfxBus, o.pan);
    const s = track(noiseSrc(t, dur + 0.12)), f = biquad(o.type || 'bandpass', o.f0, o.q || 1), g = ctx.createGain();
    f.frequency.setValueAtTime(o.f0, t);
    if (o.f1 && o.f1 !== o.f0) f.frequency.exponentialRampToValueAtTime(o.f1, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, Math.max(0.005, (dur - attack) / 5));
    s.connect(f);
    f.connect(g);
    g.connect(r.dest);
    s.onended = () => disconnectAll(s, f, g, r.p || s);
    return { s, f, g };
  }
  // Oscillateur avec glissando et enveloppe (hold optionnel).
  function tone(o) {
    const t = o.t, attack = o.attack || 0.005, tau = o.tau || 0.08, hold = o.hold || 0;
    const r = routeTo(o.dest || N.sfxBus, o.pan);
    const osc = track(ctx.createOscillator()), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || 0.1));
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(o.peak, t + attack);
    if (hold) g.gain.setValueAtTime(o.peak, t + attack + hold);
    g.gain.setTargetAtTime(0, t + attack + hold, tau);
    osc.connect(g);
    g.connect(r.dest);
    osc.start(t);
    osc.stop(t + attack + hold + tau * 7);
    osc.onended = () => disconnectAll(osc, g, r.p || osc);
    return osc;
  }
  // Bulle : sinus qui monte vite (le « bloup »).
  function bubble(t, f, d, peak, pan) {
    tone({ t, f0: f, f1: f * rand(1.5, 2.1), glide: d, peak, attack: 0.004, tau: d * 0.45, pan });
  }
  // Ressort « boing » : sinus vibré qui se calme.
  function boing(t, f, dur, peak) {
    const o = ctx.createOscillator(), g = ctx.createGain(), l = ctx.createOscillator(), lg = ctx.createGain();
    o.frequency.setValueAtTime(f, t);
    l.frequency.setValueAtTime(15, t);
    l.frequency.linearRampToValueAtTime(9, t + dur);
    lg.gain.setValueAtTime(f * 0.12, t);
    lg.gain.setTargetAtTime(0, t, dur / 3);
    l.connect(lg);
    lg.connect(o.frequency);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.01);
    g.gain.setTargetAtTime(0, t + 0.01, dur / 4);
    o.connect(g);
    g.connect(N.sfxBus);
    o.start(t);
    l.start(t);
    o.stop(t + dur * 2);
    l.stop(t + dur * 2);
    o.onended = () => disconnectAll(o, g, l, lg);
  }
  // « Wah » rigolo (trombone de dessin animé) : carré + triangle dans un passe-bas résonant balayé.
  function wah(t, m, dur, vib) {
    const f = mtof(m), flt = biquad('lowpass', 350, 2.5), g = ctx.createGain();
    flt.frequency.setValueAtTime(350, t);
    flt.frequency.linearRampToValueAtTime(1500, t + 0.06);
    flt.frequency.setTargetAtTime(520, t + 0.08, dur * 0.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.075, t + 0.02);
    g.gain.setValueAtTime(0.075, t + dur);
    g.gain.setTargetAtTime(0, t + dur, 0.06);
    flt.connect(g);
    g.connect(N.sfxBus);
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    o1.type = 'square';
    o2.type = 'triangle';
    o1.frequency.value = f;
    o2.frequency.value = f * 1.003;
    o1.connect(flt);
    o2.connect(flt);
    let l = null, lg = null;
    if (vib) {
      l = ctx.createOscillator();
      lg = ctx.createGain();
      l.frequency.value = 6;
      lg.gain.setValueAtTime(0, t);
      lg.gain.linearRampToValueAtTime(28, t + 0.15);
      l.connect(lg);
      lg.connect(o1.detune);
      lg.connect(o2.detune);
      l.start(t);
      l.stop(t + dur + 0.5);
    }
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.5);
    o2.stop(t + dur + 0.5);
    o1.onended = () => disconnectAll(o1, o2, flt, g, l || o1, lg || o1);
  }
  // Vibrato sur un oscillateur existant.
  function vib(osc, t, rate, cents, dur) {
    const l = ctx.createOscillator(), lg = gainNode(cents);
    l.frequency.value = rate;
    l.connect(lg);
    lg.connect(osc.detune);
    l.start(t);
    l.stop(t + dur);
    l.onended = () => disconnectAll(l, lg);
  }
  // Bloc de bois (tic-tac d'horloge).
  function woodblock(t, f, v) {
    noise({ t, dur: 0.05, type: 'bandpass', f0: f, q: 5, peak: 0.3 * v, attack: 0.001 });
    tone({ t, f0: f, peak: 0.07 * v, attack: 0.001, tau: 0.018 });
  }
  // Petite voix « oh » de dessin animé : triangle + sinus, formant arrondi, attaque glissée.
  function ohVoice(t, m, dur, peak) {
    const f = mtof(m), lp = biquad('lowpass', 950, 1.2), pk = ctx.createBiquadFilter(), g = ctx.createGain();
    pk.type = 'peaking';
    pk.frequency.value = 520;
    pk.Q.value = 1.4;
    pk.gain.value = 6;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.03);
    g.gain.setValueAtTime(peak, t + dur);
    g.gain.setTargetAtTime(0, t + dur, 0.05);
    lp.connect(pk);
    pk.connect(g);
    g.connect(N.sfxBus);
    const os = ['triangle', 'sine'].map((type) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f * 0.93, t);
      o.frequency.setTargetAtTime(f, t, 0.03);
      o.frequency.setTargetAtTime(f * 0.96, t + dur * 0.6, dur * 0.4);
      o.connect(lp);
      o.start(t);
      o.stop(t + dur + 0.4);
      return o;
    });
    vib(os[0], t, 6, 12, dur + 0.4);
    os[1].onended = () => disconnectAll(os[0], os[1], lp, pk, g);
  }
  // Mouette « kiaa » : FM (rapport 1, indice modéré = timbre nasal) + formant passe-bande, contour de hauteur
  // qui monte d'un coup puis retombe. far = 0..1 (lointaine : plus faible, plus sombre).
  function gullCry(t, f, d, peak, pan, far) {
    const n = 32, c = new Float32Array(n), cm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      c[i] = x < 0.18 ? f * (0.78 + 0.42 * (x / 0.18)) : f * (1.2 - 0.42 * Math.pow((x - 0.18) / 0.82, 0.8));
      cm[i] = c[i] * 1.0;
    }
    const car = ctx.createOscillator(), mod = ctx.createOscillator(), mg = ctx.createGain();
    car.frequency.setValueCurveAtTime(c, t, d);
    mod.frequency.setValueCurveAtTime(cm, t, d);
    mg.gain.setValueAtTime(f * 0.4, t);
    mg.gain.linearRampToValueAtTime(f * 1.3, t + d * 0.2); // le « k » s'ouvre en « iaa »
    mg.gain.linearRampToValueAtTime(f * 0.6, t + d);
    mod.connect(mg);
    mg.connect(car.frequency);
    const bp = biquad('bandpass', 2400, 1.1), lp = biquad('lowpass', far ? 2600 : 5000, 0.6), g = ctx.createGain();
    const r = routeTo(N.sfxBus, pan);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.025);
    g.gain.setValueAtTime(peak, t + d * 0.55);
    g.gain.linearRampToValueAtTime(0, t + d);
    car.connect(bp);
    bp.connect(lp);
    lp.connect(g);
    g.connect(r.dest);
    car.start(t);
    mod.start(t);
    car.stop(t + d + 0.05);
    mod.stop(t + d + 0.05);
    car.onended = () => disconnectAll(car, mod, mg, bp, lp, g, r.p || car);
  }
  // 2 à 3 cris variés.
  function gullCall(t, vol, far) {
    const n = 2 + (Math.random() < 0.5 ? 1 : 0), f = rand(1150, 1450), pan = rand(-0.7, 0.7);
    let tt = t;
    for (let i = 0; i < n; i++) {
      const last = i === n - 1, d = last ? rand(0.32, 0.42) : rand(0.18, 0.26);
      gullCry(tt, f * rand(0.92, 1.08) * (last ? 0.95 : 1), d, vol * rand(0.8, 1), pan + rand(-0.1, 0.1), far);
      tt += d + rand(0.06, 0.13);
    }
  }
  // ---------------------------------------------------------------- niveau 6 : voix des dinosaures et de la foule
  // Une « voix » = gain (vol de voix) → passe-bas (plus sourd quand c'est loin) → [pan] → bus dinos.
  // Pool plein : la voix la plus ancienne s'éteint en 30 ms (ses sources finissent dans le vide).
  function voiceOut(pool, t, dur, k) {
    const P = POOLS[pool], now = ctx.currentTime;
    pruneVoices(now);
    while (P.live.length >= P.max) {
      const v = P.live.shift();
      holdParam(v.g.gain, now);
      v.g.gain.setTargetAtTime(0, now, 0.015);
      v.srcs.forEach((s) => {
        try { s.stop(now + 0.1); } catch (e) {}
      });
      v.srcs.length = 0;
      v.end = now + 0.3;
      dying.push(v);
    }
    const g = gainNode(1), lp = biquad('lowpass', Math.min(ctx.sampleRate * 0.45, 1600 + 14000 * k * k), 0.5);
    g.connect(lp);
    let p = null;
    if (sfxPan) {
      p = makePanner(sfxPan);
      lp.connect(p);
      p.connect(N.dinoBus);
    } else lp.connect(N.dinoBus);
    curVoice = { g, lp, p, srcs: [], end: t + dur + 0.6 };
    P.live.push(curVoice);
    return g;
  }
  function pruneList(L, now) {
    for (let i = L.length - 1; i >= 0; i--) {
      const v = L[i];
      if (v.end < now) {
        disconnectAll(v.g, v.lp, v.p || v.g);
        v.srcs.length = 0;
        L.splice(i, 1);
      }
    }
  }
  function pruneVoices(now) {
    pruneList(POOLS.dino.live, now);
    pruneList(POOLS.crowd.live, now);
    pruneList(dying, now);
  }
  const DRIVE = {};
  function driveCurve(k) {
    if (DRIVE[k]) return DRIVE[k];
    const n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return (DRIVE[k] = c);
  }
  // Enveloppe : montée en quart de sinus (att), lente décroissance (decay), relâche (rel) ; ×peak.
  function envCurve(n, d, att, rel, decay, peak) {
    const c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = (i / (n - 1)) * d;
      let e = s < att ? Math.sin((0.5 * Math.PI * s) / att) : 1 - (decay * (s - att)) / Math.max(1e-3, d - att);
      if (s > d - rel) e *= Math.pow(Math.max(0, (d - s) / rel), 1.4);
      c[i] = e * peak;
    }
    c[0] = 0;
    c[n - 1] = 0;
    return c;
  }
  // Voix animale synthétique : dents de scie (désaccordées) + sous-octave + souffle → modulation d'amplitude
  // (rugosité / grognement) → saturation douce → formants passe-bande + passe-bas → enveloppe → dest.
  // o : { t, dur, peak, att, rel, decay, pitch(x 0..1) → Hz, type, det (cents), sub, am: [Hz, prof., ×Hz fin],
  //       vib: [Hz, cents], breath, breathF, drive, formants: [[Hz, Q, gain]], lp, dry }
  function growl(dest, o) {
    const t = o.t, d = o.dur, n = 64, fc = new Float32Array(n), srcs = [], nodes = [];
    for (let i = 0; i < n; i++) fc[i] = Math.max(20, o.pitch(i / (n - 1)));
    const env = ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueCurveAtTime(envCurve(48, d, o.att, o.rel, o.decay || 0, o.peak), t, d);
    env.connect(dest);
    const am = gainNode(1 - (o.am ? o.am[1] : 0));
    nodes.push(env, am);
    const dets = o.det ? [-o.det, o.det] : [0];
    dets.forEach((c) => {
      const s = ctx.createOscillator();
      s.type = o.type || 'sawtooth';
      s.frequency.setValueCurveAtTime(fc, t, d);
      s.detune.value = c;
      s.connect(am);
      srcs.push(s);
    });
    if (o.sub) {
      const s = ctx.createOscillator(), sg = gainNode(o.sub), h = new Float32Array(n);
      for (let i = 0; i < n; i++) h[i] = fc[i] * 0.5;
      s.frequency.setValueCurveAtTime(h, t, d);
      s.connect(sg);
      sg.connect(am);
      srcs.push(s);
      nodes.push(sg);
    }
    if (o.am) {
      const l = ctx.createOscillator(), lg = gainNode(o.am[1]);
      l.type = 'triangle';
      l.frequency.setValueAtTime(o.am[0], t);
      l.frequency.linearRampToValueAtTime(o.am[0] * (o.am[2] || 1), t + d);
      l.connect(lg);
      lg.connect(am.gain);
      srcs.push(l);
      nodes.push(lg);
    }
    if (o.vib) {
      const l = ctx.createOscillator(), lg = gainNode(o.vib[1]);
      l.frequency.value = o.vib[0];
      l.connect(lg);
      for (let i = 0; i < dets.length; i++) lg.connect(srcs[i].detune);
      srcs.push(l);
      nodes.push(lg);
    }
    if (o.breath) {
      const s = track(noiseSrc(t, d + 0.05)), bp = biquad('bandpass', o.breathF || 800, 0.9), bg = gainNode(o.breath);
      s.connect(bp);
      bp.connect(bg);
      bg.connect(am);
      nodes.push(s, bp, bg);
    }
    let pre = am;
    if (o.drive) {
      const ws = ctx.createWaveShaper();
      ws.curve = driveCurve(o.drive);
      am.connect(ws);
      pre = ws;
      nodes.push(ws);
    }
    const lp = biquad('lowpass', o.lp || 2000, 0.7), dg = gainNode(o.dry === undefined ? 0.4 : o.dry);
    pre.connect(lp);
    lp.connect(dg);
    dg.connect(env);
    nodes.push(lp, dg);
    (o.formants || []).forEach(([f, q, gn]) => {
      const bp = biquad('bandpass', f, q), g = gainNode(gn * Math.sqrt(q));
      pre.connect(bp);
      bp.connect(g);
      g.connect(env);
      nodes.push(bp, g);
    });
    srcs.forEach((s) => {
      track(s);
      s.start(t);
      s.stop(t + d + 0.05);
    });
    srcs[0].onended = () => {
      disconnectAll.apply(null, srcs);
      disconnectAll.apply(null, nodes);
    };
  }
  // Applaudissements : tampon stéréo de claps (bruit + résonateur passe-bande, couleur/pan/force aléatoires).
  function clapBuffer(d, rate) {
    const sr = ctx.sampleRate, len = Math.floor(sr * (d + 0.1)), buf = ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0), R = buf.getChannelData(1), n = Math.round(rate * d);
    let mx = 0;
    for (let c = 0; c < n; c++) {
      let x;
      do x = Math.random(); while (Math.random() > (x * d < 0.12 ? (x * d) / 0.12 : 1 - 0.6 * x)); // montée puis s'éclaircit
      const start = Math.floor(x * d * sr), amp = rand(0.35, 1) * (1 - 0.45 * x), pan = Math.random() * Math.PI * 0.5;
      const gl = Math.cos(pan), gr = Math.sin(pan);
      const w = (2 * Math.PI * rand(900, 2600)) / sr, al = Math.sin(w) / (2 * rand(1.2, 2.5)), a0 = 1 + al;
      const b0 = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
      const m = Math.floor(sr * rand(0.007, 0.016)), tot = m + Math.floor(sr * 0.03);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < tot && start + i < len; i++) {
        const xn = i < m ? (Math.random() * 2 - 1) * Math.exp(-i / (m * 0.3)) : 0;
        const y = b0 * xn - b0 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = xn;
        y2 = y1;
        y1 = y;
        L[start + i] += y * amp * gl;
        R[start + i] += y * amp * gr;
      }
    }
    for (let i = 0; i < len; i++) mx = Math.max(mx, Math.abs(L[i]), Math.abs(R[i]));
    if (mx > 0) {
      const s = 0.9 / mx;
      for (let i = 0; i < len; i++) {
        L[i] *= s;
        R[i] *= s;
      }
    }
    return buf;
  }
  // Une voix de la foule : « ouais » (ou → è), « ou » ou « ra » (a, r roulé à l'attaque). Dent de scie + 2 formants.
  function cheerVoice(dest, t, f, d, peak, kind) {
    const F = kind === 'ou' ? [[320, 750], [340, 800]] : kind === 'ra' ? [[600, 1150], [760, 1300]] : [[340, 820], [580, 1800]];
    const o = track(ctx.createOscillator()), g = ctx.createGain(), am = gainNode(1);
    const b1 = biquad('bandpass', F[0][0], 5), b2 = biquad('bandpass', F[0][1], 7), g2 = gainNode(0.7);
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f * 0.85, t);
    o.frequency.linearRampToValueAtTime(f * 1.15, t + d * 0.4);
    o.frequency.linearRampToValueAtTime(f * 0.92, t + d);
    o.detune.value = rand(-25, 25);
    b1.frequency.setValueAtTime(F[0][0], t);
    b1.frequency.linearRampToValueAtTime(F[1][0], t + d * 0.35);
    b2.frequency.setValueAtTime(F[0][1], t);
    b2.frequency.linearRampToValueAtTime(F[1][1], t + d * 0.35);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.05);
    g.gain.setValueAtTime(peak, t + d * 0.6);
    g.gain.linearRampToValueAtTime(0, t + d);
    o.connect(am);
    am.connect(b1);
    am.connect(b2);
    b1.connect(g);
    b2.connect(g2);
    g2.connect(g);
    g.connect(dest);
    let l = null, lg = null;
    if (kind === 'ra') {
      l = track(ctx.createOscillator());
      lg = ctx.createGain();
      l.frequency.value = 28;
      lg.gain.setValueAtTime(0.45, t);
      lg.gain.linearRampToValueAtTime(0, t + 0.14);
      l.connect(lg);
      lg.connect(am.gain);
      l.start(t);
      l.stop(t + d + 0.02);
    }
    o.start(t);
    o.stop(t + d + 0.02);
    o.onended = () => disconnectAll(o, am, b1, b2, g2, g, l || o, lg || o);
  }

  // ---------------------------------------------------------------- niveau 6 : grondement des chutes
  // Construit à la première demande k > 0, libéré 2.5 s après le retour à 0 (ou l'arrêt des appels).
  function buildFalls() {
    if (!fallsBufs) fallsBufs = [makeLoopNoise(5, 0.85), makeLoopNoise(5.7, 0.85), makeLoopNoise(4.3, 0.15)];
    const F = { nodes: [], srcs: [], lps: [] };
    const keep = (x) => (F.nodes.push(x), x);
    F.mod = keep(gainNode(1));
    F.mod.connect(N.fallsBus);
    // grondement : 2 bruits bruns décorrélés (G/D), passe-bas ≈ 170 Hz
    F.rum = keep(gainNode(0));
    F.rum.connect(F.mod);
    [[0, -0.55, 165, 0], [1, 0.55, 190, 2.3]].forEach(([b, pan, f, off]) => {
      const s = keep(loopSource(fallsBufs[b], off)), lp = keep(biquad('lowpass', f, 0.6)), p = keep(makePanner(pan));
      s.connect(lp);
      lp.connect(p);
      p.connect(F.rum);
      F.srcs.push(s);
      F.lps.push(lp);
    });
    // corps du fracas : bruit rose en bande médium
    const sm = keep(loopSource(fallsBufs[2], 0.7)), bp = keep(biquad('bandpass', 420, 0.55));
    F.mid = keep(gainNode(0));
    sm.connect(bp);
    bp.connect(F.mid);
    F.mid.connect(F.mod);
    F.srcs.push(sm);
    // chuintement / embruns : même bruit rose (autre phase) en passe-haut, monte avec k
    const sh = keep(loopSource(fallsBufs[2], 2.9)), hl = keep(biquad('lowpass', 9000, 0.5));
    F.hp = keep(biquad('highpass', 3000, 0.5));
    F.hiss = keep(gainNode(0));
    sh.connect(F.hp);
    F.hp.connect(hl);
    hl.connect(F.hiss);
    F.hiss.connect(N.fallsBus);
    F.srcs.push(sh);
    // très légère modulation : volume ±8 % (0.13 Hz), couleur du grondement ±30 Hz (0.07 Hz)
    const l1 = keep(ctx.createOscillator()), d1 = keep(gainNode(0.08));
    l1.frequency.value = 0.13;
    l1.connect(d1);
    d1.connect(F.mod.gain);
    const l2 = keep(ctx.createOscillator()), d2 = keep(gainNode(30));
    l2.frequency.value = 0.07;
    l2.connect(d2);
    F.lps.forEach((lp) => d2.connect(lp.frequency));
    l1.start();
    l2.start();
    F.srcs.push(l1, l2);
    FALLS = F;
  }
  function teardownFalls() {
    if (!FALLS) return;
    FALLS.srcs.forEach((s) => {
      try { s.stop(); } catch (e) {}
    });
    disconnectAll.apply(null, FALLS.nodes);
    FALLS = null;
    ['fr', 'fm', 'fh', 'fhp'].forEach((k) => delete last[k]);
  }
  function fallsLevel(k) {
    if (k > 0.002) {
      if (!FALLS) buildFalls();
      fallsZeroAt = -1;
    }
    if (!FALLS) return;
    setP(FALLS.rum.gain, 'fr', 0.5 * Math.pow(k, 1.2), 0.25);
    setP(FALLS.mid.gain, 'fm', 0.2 * Math.pow(k, 1.6), 0.25);
    setP(FALLS.hiss.gain, 'fh', 0.1 * Math.pow(k, 2.2), 0.3);
    setP(FALLS.hp.frequency, 'fhp', 3200 - 1500 * k, 0.3);
    if (k <= 0.002) {
      const now = ctx.currentTime;
      if (fallsZeroAt < 0) fallsZeroAt = now;
      else if (now - fallsZeroAt > 2.5) teardownFalls();
    }
  }

  // ---------------------------------------------------------------- niveau 10 : à l'intérieur du tube
  // Réponse du tube : échos serrés des parois (20 m aller-retour ≈ 58 ms) qui s'espacent et s'assombrissent, queue courte.
  function makeTubeIR() {
    const sr = ctx.sampleRate, sec = 0.75, len = Math.floor(sr * sec), buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch), n0 = Math.floor(sr * 0.016);
      let lp = 0;
      for (let i = n0; i < len; i++) {
        const t = (i - n0) / sr, x = t / sec;
        lp += (0.5 - 0.38 * x) * (Math.random() * 2 - 1 - lp);
        d[i] = lp * 0.5 * Math.min(1, t / 0.02) * Math.exp((-6.9 * t) / sec);
      }
      const w = Math.floor(sr * 0.0006); // échos arrondis (pas de clic métallique)
      for (let k = 1; k <= 9; k++) {
        const c = Math.floor(sr * (0.029 * k + (ch ? 0.0021 : 0) + 0.0004 * k * k)), a = 0.85 * Math.pow(0.66, k - 1);
        for (let j = -w; j <= w; j++) if (c + j > 0 && c + j < len) d[c + j] += a * 0.5 * (1 + Math.cos((Math.PI * j) / w));
      }
    }
    return buf;
  }
  // Calculs lourds (bruits, réponse impulsionnelle) : à faire au chargement du niveau, pas en pleine course.
  function prepTube() {
    if (!ready || tubeBufs) return;
    tubeBufs = [makeLoopNoise(5.3, 0.9), makeLoopNoise(4.7, 0.2)];
    const conv = ctx.createConvolver();
    conv.buffer = makeTubeIR();
    tubeBufs.push(conv);
  }
  function buildTube() {
    prepTube();
    const T = { nodes: [], srcs: [] };
    const keep = (x) => (T.nodes.push(x), x);
    // résonance : passe-haut (pas de boue sous le moteur) → réponse du tube + écho léger ; le son direct n'est pas touché
    const hp = keep(biquad('highpass', 150, 0.6)), conv = tubeBufs[2];
    T.wet = keep(gainNode(0));
    T.wet.connect(N.master);
    N.tubeIn.connect(hp);
    hp.connect(conv);
    conv.connect(T.wet);
    const dl = keep(ctx.createDelay(0.5)), dlp = keep(biquad('lowpass', 2400, 0.5)), fb = keep(gainNode(0.3)), eg = keep(gainNode(0.22));
    dl.delayTime.value = 0.21;
    hp.connect(dl);
    dl.connect(dlp);
    dlp.connect(fb);
    fb.connect(dl);
    dlp.connect(eg);
    eg.connect(T.wet);
    // fond sous-marin : grondement très doux (G/D) + courant d'eau lointain, sur le bus « eau » (s'éteint en pause)
    T.bed = keep(gainNode(0));
    T.bed.connect(N.waterBus);
    [[0, -0.6, 150, 0.4], [0, 0.6, 175, 2.9]].forEach(([b, pan, f, off]) => {
      const s = keep(loopSource(tubeBufs[b], off)), lp = keep(biquad('lowpass', f, 0.6)), p = keep(makePanner(pan));
      s.connect(lp);
      lp.connect(p);
      p.connect(T.bed);
      T.srcs.push(s);
    });
    const c = keep(loopSource(tubeBufs[1], 1.2)), cb = keep(biquad('bandpass', 330, 0.8)), cg = keep(gainNode(0.22));
    c.connect(cb);
    cb.connect(cg);
    cg.connect(T.bed);
    const l = keep(ctx.createOscillator()), ld = keep(gainNode(0.12)); // la houle, loin au-dessus
    l.frequency.value = 0.11;
    l.connect(ld);
    ld.connect(cg.gain);
    l.start();
    T.srcs.push(c, l);
    TUBE = T;
  }
  function teardownTube() {
    if (!TUBE) return;
    TUBE.srcs.forEach((s) => {
      try { s.stop(); } catch (e) {}
    });
    disconnectAll(N.tubeIn, tubeBufs[2]);
    disconnectAll.apply(null, TUBE.nodes);
    TUBE = null;
    delete last.tuW;
    delete last.tuB;
    // retour strict à la valeur d'origine
    W.sea.gain.cancelScheduledValues(ctx.currentTime);
    W.sea.gain.setValueAtTime(0.17, ctx.currentTime);
    delete last.tuS;
  }
  function tubeLevel(k) {
    tubeK = k;
    if (k > 0.002) {
      if (!TUBE) buildTube();
      tubeZeroAt = -1;
    }
    if (!TUBE) return;
    setP(TUBE.wet.gain, 'tuW', 0.9 * k, 0.18);
    setP(TUBE.bed.gain, 'tuB', 0.17 * k * k, 0.35);
    setP(W.sea.gain, 'tuS', 0.17 * (1 - 0.7 * k), 0.3); // les vagues restent dehors
  }
  // bulles éparses ; libération des nœuds 2.5 s après le retour à 0
  function tubeTick(now) {
    if (tubeK <= 0.002) {
      if (tubeZeroAt < 0) tubeZeroAt = now;
      else if (now - tubeZeroAt > 2.5) teardownTube();
      return;
    }
    if (now < tubeBubAt || tubeK < 0.3) return;
    const first = tubeBubAt === 0;
    tubeBubAt = now + rand(1.4, 3.8);
    if (first || muted || !waterOn) return;
    tubeBubbles(now + 0.02, 2 + ((Math.random() * 4) | 0), 0.034 * tubeK, N.waterBus, rand(-0.7, 0.7));
  }
  // chapelet de bulles qui montent (de plus en plus petites, donc aiguës)
  function tubeBubbles(t, n, peak, dest, pan) {
    let f = rand(260, 420), tt = t;
    for (let i = 0; i < n; i++) {
      const d = rand(0.035, 0.07);
      tone({ t: tt, f0: f, f1: f * rand(1.5, 1.95), glide: d, peak: peak * rand(0.6, 1), attack: 0.004, tau: d * 0.5, dest, pan: clamp(pan + rand(-0.15, 0.15), -1, 1) });
      f *= rand(1.08, 1.28);
      tt += rand(0.06, 0.15);
    }
  }
  // Appel de baleine : glissando grave (points [x, Hz]), harmoniques dans un filtre doux, longue réverbération.
  function whaleCall(t, d, pts, peak, pan) {
    const n = 40, c = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++) {
      const x = i / (n - 1);
      while (j < pts.length - 2 && x > pts[j + 1][0]) j++;
      const a = pts[j], b = pts[j + 1], u = clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
      c[i] = a[1] * Math.pow(b[1] / a[1], u * u * (3 - 2 * u));
    }
    const lp = biquad('lowpass', 1500, 0.7), g = ctx.createGain(), rv = gainNode(0.55), r = routeTo(N.sfxBus, pan);
    g.gain.value = 0;
    g.gain.setValueCurveAtTime(envCurve(48, d, d * 0.28, d * 0.4, 0.15, peak), t, d);
    lp.connect(g);
    g.connect(r.dest);
    g.connect(rv);
    rv.connect(N.reverb);
    const os = [[1, 1], [2, 0.5], [3, 0.24], [5, 0.07]].map(([h, amp]) => {
      const o = ctx.createOscillator(), og = gainNode(amp), ch = new Float32Array(n);
      for (let i = 0; i < n; i++) ch[i] = c[i] * h;
      o.frequency.setValueCurveAtTime(ch, t, d);
      o.connect(og);
      og.connect(lp);
      o.start(t);
      o.stop(t + d + 0.05);
      o.onended = () => disconnectAll(o, og);
      return o;
    });
    for (let i = 0; i < 2; i++) vib(os[i], t, 4.2, 22, d);
    os[0].addEventListener('ended', () => disconnectAll(lp, g, rv, r.p || g));
  }
  // dent contre dent (requin, piranha)
  function tooth(t, f, v) {
    noise({ t, dur: 0.035, type: 'bandpass', f0: f, q: 4, peak: 0.34 * v, attack: 0.001, pan: sfxPan });
    tone({ t, f0: f * 0.42, peak: 0.07 * v, attack: 0.001, tau: 0.012, pan: sfxPan });
  }

  function duck(amount, hold) {
    const p = N.duck.gain, now = ctx.currentTime;
    holdParam(p, now);
    p.setTargetAtTime(1 - amount, now, 0.04);
    p.setTargetAtTime(1, now + hold, 0.35);
  }
  // Clapot de vague contre la coque.
  function slap(k) {
    const t = ctx.currentTime + 0.01;
    noise({ t, dur: rand(0.07, 0.15), type: 'bandpass', f0: rand(380, 900), f1: rand(180, 320), q: rand(0.7, 1.4), peak: 0.05 + 0.11 * k, attack: 0.002, dest: N.waterBus, pan: rand(-0.5, 0.5) });
    if (k > 0.45) tone({ t, f0: rand(90, 130), f1: 50, glide: 0.08, peak: 0.08 * k, attack: 0.002, tau: 0.03, dest: N.waterBus });
  }

  // ================================================================ EFFETS
  const SFX = {
    // --- niveau 10 : le tube des abysses ---
    // plongée : grand souffle qui descend, « glouglou » de plus en plus grave, pluie de clochettes
    tubeIn(k, t) {
      const a = clamp(k, 0.3, 1.2);
      noise({ t, dur: 1.25, type: 'lowpass', f0: 5200, f1: 260, q: 0.6, peak: 0.3 * a, attack: 0.09 });
      noise({ t: t + 0.04, dur: 1.2, type: 'bandpass', f0: 2100, f1: 280, q: 1.4, peak: 0.2 * a, attack: 0.12, pan: -0.3 });
      tone({ t, f0: 300, f1: 62, glide: 0.9, peak: 0.2 * a, attack: 0.05, hold: 0.35, tau: 0.16 });
      for (let i = 0; i < 13; i++) bubble(t + 0.2 + i * 0.08 + rand(0, 0.02), 980 * Math.pow(0.88, i) * rand(0.95, 1.05), 0.045 + 0.003 * i, (0.05 + 0.004 * i) * a, (i & 1 ? 1 : -1) * 0.3);
      [99, 94, 91, 87, 82].forEach((m, i) => bell(SB, t + 0.1 + i * 0.09, m, 0.3 * a, (i - 2) * 0.25));
      duck(0.2, 0.7);
    },
    // remontée : souffle et bulles qui grimpent, harpe lumineuse, gerbe d'eau à l'arrivée
    tubeOut(k, t) {
      const a = clamp(k, 0.3, 1.2), T = t + 0.5;
      noise({ t, dur: 0.75, type: 'bandpass', f0: 350, f1: 4200, q: 1, peak: 0.26 * a, attack: 0.45 });
      for (let i = 0; i < 8; i++) bubble(t + i * 0.06, 320 * Math.pow(1.17, i), 0.045, 0.045 * a, (i & 1 ? 1 : -1) * 0.3);
      [75, 79, 82, 87, 91, 94, 99].forEach((m, i) => {
        harp(SB, t + 0.2 + i * 0.05, m, 0.6 * a, 0.6);
        bell(SB, t + 0.2 + i * 0.05, m, 0.3 * a, (i - 3) * 0.2);
      });
      tone({ t: T, f0: 150, f1: 50, glide: 0.16, peak: 0.24 * a, attack: 0.004, tau: 0.07 });
      noise({ t: T, dur: 0.8, type: 'lowpass', f0: 6500, f1: 600, q: 0.5, peak: 0.3 * a, attack: 0.012 });
      noise({ t: T + 0.04, dur: 0.8, type: 'highpass', f0: 3500, f1: 5500, q: 0.4, peak: 0.06 * a, attack: 0.08, pan: 0.3 });
      shimmer(SB, T, 0.9);
      duck(0.2, 0.7);
    },
    // chant de baleine : trois longs appels graves qui se répondent (≈ 4.5 s)
    whaleSong(k, t) {
      const a = clamp(k, 0.05, 1.2), p = sfxPan, f = rand(0.94, 1.06);
      whaleCall(t, 1.5, [[0, 150 * f], [0.45, 270 * f], [1, 190 * f]], 0.12 * a, p);
      whaleCall(t + 1.45, 1.1, [[0, 250 * f], [0.3, 285 * f], [1, 165 * f]], 0.09 * a, clamp(p + 0.2, -1, 1));
      whaleCall(t + 2.6, 1.9, [[0, 125 * f], [0.55, 340 * f], [1, 225 * f]], 0.12 * a, clamp(p - 0.2, -1, 1));
    },
    // chapelet de bulles le long de la paroi
    tubeBubble(k, t) {
      const a = clamp(k, 0.1, 1.2);
      tubeBubbles(t, 5 + ((Math.random() * 4) | 0), 0.07 * a, N.sfxBus, sfxPan);
    },
    // --- signatures des voix (jouées juste avant la phrase, ≤ 0.6 s sauf la baleine)
    // pieuvre : trois « bloub » mous + ventouse
    sigPieuvre(k, t) {
      const a = clamp(k, 0.1, 1.2);
      [165, 200, 150].forEach((f, i) => tone({ t: t + i * 0.12, type: 'triangle', f0: f, f1: f * 2.3, glide: 0.1, peak: 0.2 * a, attack: 0.012, hold: 0.03, tau: 0.03, pan: sfxPan }));
      noise({ t: t + 0.37, dur: 0.05, type: 'bandpass', f0: 900, f1: 2200, q: 3, peak: 0.16 * a, attack: 0.002, pan: sfxPan });
    },
    // requin : deux claquements de grandes dents, puis un petit « pouêt » raté
    sigRequin(k, t) {
      const a = clamp(k, 0.1, 1.2);
      tooth(t, 1700, a);
      tooth(t + 0.13, 1500, a);
      tone({ t: t + 0.27, type: 'sawtooth', f0: 98, f1: 78, glide: 0.2, peak: 0.07 * a, attack: 0.015, hold: 0.12, tau: 0.03, pan: sfxPan });
      tone({ t: t + 0.27, f0: 196, f1: 156, glide: 0.2, peak: 0.12 * a, attack: 0.015, hold: 0.12, tau: 0.03, pan: sfxPan });
    },
    // baudroie : le lampion tinte et scintille
    sigBaudroie(k, t) {
      const a = clamp(k, 0.1, 1.2), p = sfxPan;
      [91, 98, 103, 98, 103].forEach((m, i) => bell(SB, t + i * 0.075, m, (0.75 - 0.08 * i) * a, clamp(p + (i & 1 ? 0.15 : -0.15), -1, 1)));
      shimmer(SB, t + 0.05, 0.6 * a);
    },
    // piranha : mitraillette de petites dents + « iiip »
    sigPiranha(k, t) {
      const a = clamp(k, 0.1, 1.2);
      for (let i = 0; i < 9; i++) tooth(t + i * 0.032, i & 1 ? 3300 : 2600, 1.1 * a);
      tone({ t: t + 0.29, f0: 900, f1: 1900, glide: 0.07, peak: 0.08 * a, attack: 0.004, hold: 0.02, tau: 0.02, pan: sfxPan });
    },
    // crabe : clac clac !
    sigCrabe(k, t) {
      const a = clamp(k, 0.1, 1.2);
      [[0, 1150], [0.045, 820], [0.2, 1150], [0.245, 820]].forEach(([d, f]) => {
        noise({ t: t + d, dur: 0.05, type: 'bandpass', f0: f, q: 5, peak: 0.6 * a, attack: 0.001, pan: sfxPan });
        tone({ t: t + d, f0: f, peak: 0.1 * a, attack: 0.001, tau: 0.018, pan: sfxPan });
      });
    },
    // tortue : deux toc… toc… de carapace et un long bâillement
    sigTortue(k, t) {
      const a = clamp(k, 0.1, 1.2);
      [0, 0.24].forEach((d) => {
        noise({ t: t + d, dur: 0.06, type: 'bandpass', f0: 380, q: 4, peak: 0.4 * a, attack: 0.001, pan: sfxPan });
        tone({ t: t + d, f0: 300, f1: 250, glide: 0.05, peak: 0.16 * a, attack: 0.002, tau: 0.03, pan: sfxPan });
      });
      tone({ t: t + 0.4, type: 'triangle', f0: 250, f1: 165, glide: 0.4, peak: 0.1 * a, attack: 0.08, hold: 0.15, tau: 0.07, pan: sfxPan });
    },
    // poisson : trois petits « plop »
    sigPoisson(k, t) {
      const a = clamp(k, 0.1, 1.2);
      [620, 780, 980].forEach((f, i) => tone({ t: t + i * 0.085, f0: f, f1: f * 1.9, glide: 0.05, peak: 0.15 * a, attack: 0.004, tau: 0.022, pan: sfxPan }));
    },
    // baleine : un court appel grave
    sigBaleine(k, t) {
      whaleCall(t, 1.0, [[0, 135], [0.5, 235], [1, 150]], 0.11 * clamp(k, 0.1, 1.2), sfxPan);
    },
    // --- niveau 7 : espace (évènements de space.js), discrets ---
    // étoile filante : « fiiiouu » qui descend + scintillement
    shootingStar(k, t) {
      const a = clamp(k, 0.1, 1);
      tone({ t, f0: 2600, f1: 900, glide: 0.55, peak: 0.035 * a, attack: 0.02, tau: 0.18, pan: rand(-0.6, 0.6) });
      [96, 100, 103].forEach((m, i) => bell(SB, t + 0.05 + i * 0.07, m, 0.12 * a, rand(-0.5, 0.5)));
    },
    // satellite : bip-bip façon Spoutnik
    satellite(k, t) {
      const a = clamp(k, 0.1, 1);
      for (let i = 0; i < 3; i++) tone({ t: t + i * 0.22, f0: 1320, peak: 0.03 * a, attack: 0.004, hold: 0.06, tau: 0.02, pan: 0.4 });
    },
    // météore enflammé : souffle grave qui passe
    meteor(k, t) {
      const a = clamp(k, 0.1, 1);
      noise({ t, dur: 1.4, type: 'lowpass', f0: 300, f1: 1800, q: 0.7, peak: 0.07 * a, attack: 0.5 });
      tone({ t, f0: 70, f1: 45, glide: 1.2, peak: 0.06 * a, attack: 0.3, tau: 0.4 });
    },
    // entrée / sortie des nuages : « fouuuh » doux
    cloudWhoosh(k, t) {
      const a = clamp(k, 0.1, 1);
      noise({ t, dur: 1.6, type: 'bandpass', f0: 500, f1: 1500, q: 0.6, peak: 0.08 * a, attack: 0.6 });
    },
    // --- nage (V3) ---
    turtleGo(k, t) {
      // « wouhouuu ! » : voix « ou » qui monte puis redescend + gerbe d'eau + petit carillon
      const a = clamp(k, 0.4, 1.2);
      ohVoice(t, 72, 0.16, 0.12 * a);
      ohVoice(t + 0.17, 79, 0.42, 0.14 * a);
      noise({ t, dur: 0.6, type: 'bandpass', f0: 900, f1: 2600, q: 0.9, peak: 0.08 * a, attack: 0.15 });
      [84, 88, 91].forEach((m, i) => bell(SB, t + 0.25 + i * 0.06, m, 0.3, (i - 1) * 0.4));
    },
    swimJump(k, t) {
      // petit « hop ! » joyeux + froissement d'air
      marimba(SB, t, 76, 0.55, 0.18);
      marimba(SB, t + 0.09, 83, 0.55, 0.22);
      noise({ t, dur: 0.35, type: 'bandpass', f0: 600, f1: 2400, q: 1.1, peak: 0.12, attack: 0.12 });
    },
    dive(k, t) {
      // « plouf » rond : coup sourd + gerbe + bulles
      const a = clamp(k, 0.4, 1.3);
      tone({ t, f0: 210, f1: 60, glide: 0.18, peak: 0.32 * a, attack: 0.004, tau: 0.08 });
      noise({ t, dur: 0.5, type: 'lowpass', f0: 3800, f1: 420, q: 0.6, peak: 0.26 * a, attack: 0.008 });
      noise({ t: t + 0.02, dur: 0.35, type: 'bandpass', f0: 1200, f1: 380, q: 1.3, peak: 0.14 * a, attack: 0.02, pan: 0.2 });
      for (let i = 0; i < 7; i++) bubble(t + 0.12 + Math.random() * 0.55, rand(380, 1100), rand(0.03, 0.07), rand(0.025, 0.045), rand(-0.5, 0.5));
    },
    swimStroke(k, t) {
      // brassée : clapotis doux de la main qui entre dans l'eau
      const a = clamp(k, 0.2, 1.2);
      noise({ t, dur: rand(0.12, 0.2), type: 'bandpass', f0: rand(700, 1100), f1: rand(260, 380), q: rand(0.8, 1.4), peak: 0.07 * a, attack: 0.006, pan: rand(-0.35, 0.35) });
      noise({ t: t + 0.02, dur: 0.16, type: 'highpass', f0: 2600, f1: 4200, q: 0.5, peak: 0.025 * a, attack: 0.02 });
      if (Math.random() < 0.6) bubble(t + rand(0.04, 0.12), rand(500, 900), 0.035, 0.018 * a, rand(-0.4, 0.4));
    },
    climb(k, t) {
      // remontée sur la selle : égouttement + petit arpège « c'est reparti »
      noise({ t, dur: 0.4, type: 'bandpass', f0: 1500, f1: 600, q: 1, peak: 0.08, attack: 0.03 });
      for (let i = 0; i < 4; i++) bubble(t + 0.05 + i * 0.07, rand(700, 1200), 0.03, 0.02, rand(-0.5, 0.5));
      [72, 76, 79, 84].forEach((m, i) => marimba(SB, t + 0.12 + i * 0.07, m, 0.6, 0.25));
    },
    underwater(k, t) {
      // tête sous l'eau : grondement étouffé + bouillonnement
      const a = clamp(k, 0.3, 1.2);
      noise({ t, dur: 0.6, type: 'lowpass', f0: 500, f1: 160, q: 0.7, peak: 0.16 * a, attack: 0.03 });
      for (let i = 0; i < 9; i++) bubble(t + Math.random() * 0.5, rand(250, 700), rand(0.04, 0.09), rand(0.02, 0.04) * a, rand(-0.6, 0.6));
    },
    // saut à pied : ressort qui monte
    boing(k, t) {
      const a = clamp(k, 0.4, 1.2);
      tone({ t, f0: 220, f1: 680, glide: 0.11, peak: 0.26 * a, attack: 0.004, tau: 0.07 });
      tone({ t: t + 0.08, f0: 460, f1: 820, glide: 0.09, peak: 0.14 * a, attack: 0.003, tau: 0.08 });
    },
    // bouchée contente : « miam » + petit rire
    miam(k, t) {
      const a = clamp(k, 0.4, 1.2);
      tone({ t, type: 'triangle', f0: 480, f1: 740, glide: 0.07, peak: 0.18 * a, attack: 0.008, tau: 0.05 });
      tone({ t: t + 0.09, type: 'triangle', f0: 620, f1: 390, glide: 0.06, peak: 0.12 * a, attack: 0.006, tau: 0.05 });
      tone({ t: t + 0.18, f0: 980, f1: 1400, glide: 0.05, peak: 0.06 * a, attack: 0.004, tau: 0.04 });
    },
    splash(k, t) {
      const a = clamp(k, 0.15, 1.4), m = Math.min(a, 1.15), dur = 0.45 + 0.65 * Math.min(a, 1.2);
      tone({ t, f0: 120, f1: 42, glide: 0.16, peak: 0.3 * a, attack: 0.004, tau: 0.07 }); // impact
      noise({ t, dur, type: 'lowpass', f0: 4500 + 3000 * Math.min(a, 1), f1: 500, q: 0.5, peak: 0.34 * m, attack: 0.01 }); // « splaaash »
      noise({ t: t + 0.01, dur: dur * 0.8, type: 'bandpass', f0: 1100, f1: 350, q: 1.2, peak: 0.22 * m, attack: 0.02, pan: -0.25 });
      noise({ t: t + 0.04, dur: dur * 0.9, type: 'highpass', f0: 3500, f1: 5200, q: 0.4, peak: 0.07 * a, attack: 0.08, pan: 0.3 }); // embruns
      const nb = 3 + Math.round(7 * Math.min(a, 1.2));
      for (let i = 0; i < nb; i++) bubble(t + 0.1 + Math.random() * dur * 0.9, rand(450, 1300), rand(0.025, 0.07), rand(0.022, 0.045), rand(-0.6, 0.6));
    },
    launch(k, t) {
      const a = clamp(k, 0.3, 1.3);
      noise({ t, dur: 0.6, type: 'bandpass', f0: 380, f1: 2800, q: 1.3, peak: 0.45 * a, attack: 0.28 }); // whoosh montant
      noise({ t, dur: 0.25, type: 'lowpass', f0: 1800, f1: 600, q: 0.6, peak: 0.18 * a, attack: 0.01 }); // l'eau qui décroche
      bubble(t + 0.02, 500, 0.05, 0.03, -0.3);
      bubble(t + 0.08, 720, 0.04, 0.025, 0.3);
    },
    bonus(k, t) {
      [65, 69, 72, 77, 81, 84].forEach((m, i) => {
        const tt = t + i * 0.055;
        marimba(SB, tt, m, 0.7, 0.4);
        bell(SB, tt, m + 12, 0.6);
      });
      [89, 93, 96, 101, 98, 105].forEach((m, i) => bell(SB, t + 0.36 + i * 0.045, m, 0.32, rand(-0.7, 0.7)));
      noise({ t, dur: 0.7, type: 'bandpass', f0: 900, f1: 6000, q: 0.9, peak: 0.06, attack: 0.3 });
      shimmer(SB, t + 0.33, 0.9);
      duck(0.3, 0.6);
    },
    shark(k, t) {
      const chomp = (tt, p) => {
        noise({ t: tt, dur: 0.14, type: 'lowpass', f0: 1200, f1: 250, q: 0.8, peak: 0.28, attack: 0.008 });
        tone({ t: tt, f0: 240 * p, f1: 70, glide: 0.1, peak: 0.32, attack: 0.005, tau: 0.045 });
        noise({ t: tt + 0.075, dur: 0.035, type: 'bandpass', f0: 2600, q: 3, peak: 0.2, attack: 0.001 }); // clac !
      };
      chomp(t, 1);
      chomp(t + 0.19, 0.9);
      [58, 57, 56, 55].forEach((m, i) => wah(t + 0.48 + i * 0.18, m, i === 3 ? 0.55 : 0.14, i === 3)); // wah-wah-wah-waaah
      duck(0.35, 1.2);
    },
    buoy(k, t) {
      const a = clamp(k, 0.3, 1.3), f = rand(380, 460);
      tone({ t, f0: f * 1.6, f1: f * 0.62, glide: 0.11, peak: 0.34 * a, attack: 0.003, tau: 0.07 });
      tone({ t, f0: f * 3.1, f1: f * 1.4, glide: 0.06, peak: 0.07 * a, attack: 0.002, tau: 0.025 });
      boing(t + 0.02, f * 0.75, 0.4, 0.08 * a);
      noise({ t, dur: 0.08, type: 'bandpass', f0: 320, q: 2, peak: 0.12 * a, attack: 0.002 });
    },
    bump(k, t) {
      const a = clamp(k, 0.2, 1.4);
      tone({ t, f0: 105, f1: 46, glide: 0.14, peak: 0.4 * a, attack: 0.003, tau: 0.06 });
      noise({ t, dur: 0.16, type: 'lowpass', f0: 1600, f1: 300, q: 0.7, peak: 0.25 * a, attack: 0.002 });
      noise({ t, dur: 0.11, type: 'bandpass', f0: 620, q: 5, peak: 0.3 * a, attack: 0.001 }); // « clonk » de coque
      noise({ t: t + 0.02, dur: 0.3, type: 'highpass', f0: 2500, q: 0.5, peak: 0.05 * a, attack: 0.02 });
    },
    countdown(k, t) {
      tone({ t, f0: 523.25, peak: 0.2, attack: 0.008, hold: 0.12, tau: 0.06 });
      tone({ t, f0: 1046.5, peak: 0.035, attack: 0.008, hold: 0.08, tau: 0.04 });
      marimba(SB, t, 72, 0.7, 0.3);
    },
    go(k, t) {
      tone({ t, f0: 1046.5, peak: 0.19, attack: 0.008, hold: 0.22, tau: 0.12 });
      tone({ t, f0: 2093, peak: 0.03, attack: 0.008, hold: 0.15, tau: 0.08 });
      [65, 69, 72, 77, 81].forEach((m, i) => steel(SB, t + 0.03 + i * 0.022, m, 0.85, 1.2));
      [89, 93, 96].forEach((m, i) => bell(SB, t + 0.12 + i * 0.05, m, 0.4, (i - 1) * 0.5));
      shimmer(SB, t + 0.03, 0.8);
      duck(0.25, 0.8);
    },
    finish(k, t) {
      const q = 0.13, F = CHORDS.F;
      [[0, 72], [q, 72], [2 * q, 72], [3 * q, 77]].forEach(([dt, m], i) => {
        const d = i === 3 ? 0.95 : 0.1;
        brass(SB, t + dt, m, 0.85, d);
        brass(SB, t + dt, below(m, F), 0.65, d);
        steel(SB, t + dt, m, 0.6, d);
      });
      const T = t + 3 * q;
      kick(SB, T, 1);
      [65, 69, 72, 77, 81].forEach((m, i) => steel(SB, T + i * 0.02, m, 0.5, 1.2));
      shimmer(SB, T, 1.2);
      [77, 81, 84, 89].forEach((m, i) => bell(SB, T + 0.55 + i * 0.07, m, 0.5, (i - 1.5) * 0.3));
      duck(0.5, 1.8);
    },
    vortex(k, t) {
      const dur = 2.4, n = 96, fc = new Float32Array(n), pc = new Float32Array(n);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        ph += 0.12 + x * 0.55; // tourbillon qui accélère
        fc[i] = Math.max(150, 600 + 2400 * x + 500 * Math.sin(ph));
        pc[i] = 0.8 * Math.sin(ph * 0.5);
      }
      const s = noiseSrc(t, dur + 0.5), f = biquad('bandpass', 600, 4), g = ctx.createGain(), p = makePanner(0);
      f.frequency.setValueCurveAtTime(fc, t, dur);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.5);
      g.gain.setValueAtTime(0.3, t + dur - 0.6);
      g.gain.setTargetAtTime(0, t + dur - 0.6, 0.18);
      if (p.pan) p.pan.setValueCurveAtTime(pc, t, dur);
      s.connect(f);
      f.connect(g);
      g.connect(p);
      p.connect(N.sfxBus);
      s.onended = () => disconnectAll(s, f, g, p);
      // sifflement magique qui monte, avec vibrato
      const w = tone({ t, f0: 300, f1: 1500, glide: 2.0, peak: 0.05, attack: 0.6, hold: 1.2, tau: 0.2 });
      const l = ctx.createOscillator(), lg = gainNode(25);
      l.frequency.value = 7;
      l.connect(lg);
      lg.connect(w.detune);
      l.start(t);
      l.stop(t + dur + 0.5);
      l.onended = () => disconnectAll(l, lg);
      tone({ t, f0: 80, f1: 38, glide: 0.9, peak: 0.22, attack: 0.05, tau: 0.35 }); // « whoom »
      const penta = [86, 89, 91, 93, 96, 98, 101, 103];
      for (let i = 0; i < 10; i++) bell(SB, t + 0.3 + i * 0.17 + rand(0, 0.05), penta[(Math.random() * penta.length) | 0], 0.3, rand(-0.8, 0.8));
      shimmer(SB, t + 0.2, 1);
      duck(0.4, 2.0);
    },
    select(k, t) {
      marimba(SB, t, 79, 0.6, 0.3);
      marimba(SB, t + 0.07, 84, 0.65, 0.4);
    },
    click(k, t) {
      marimba(SB, t, 84, 0.4, 0.1);
    },
    overtake(k, t) {
      bell(SB, t, 86, 0.7);
      bell(SB, t + 0.07, 93, 0.75);
    },
    // ---------------- V2
    gate(k, t) {
      [84, 88, 91, 96].forEach((m, i) => bell(SB, t + i * 0.045, m, 0.55, (i - 1.5) * 0.25));
      marimba(SB, t, 72, 0.6, 0.3);
      marimba(SB, t + 0.09, 79, 0.6, 0.3);
      shimmer(SB, t + 0.1, 0.5);
    },
    gateMissed(k, t) {
      ohVoice(t, 67, 0.14, 0.11); // « oh- »
      ohVoice(t + 0.24, 64, 0.32, 0.11); // « -oh »
      duck(0.25, 0.6);
    },
    itemPickup(k, t) {
      tone({ t, f0: 500, f1: 1300, glide: 0.12, peak: 0.07, attack: 0.005, tau: 0.04 });
      marimba(SB, t, 79, 0.6, 0.2);
      marimba(SB, t + 0.06, 84, 0.65, 0.2);
      [91, 96, 100, 103, 108].forEach((m, i) => bell(SB, t + 0.1 + i * 0.035, m, 0.3, rand(-0.5, 0.5)));
    },
    missileLaunch(k, t) {
      noise({ t, dur: 0.22, type: 'lowpass', f0: 1800, f1: 400, q: 0.7, peak: 0.24, attack: 0.005 }); // « pfout » d'allumage
      tone({ t, f0: 90, f1: 55, glide: 0.1, peak: 0.18, attack: 0.003, tau: 0.05 });
      const w = tone({ t: t + 0.04, f0: 650, f1: 2200, glide: 0.75, peak: 0.045, attack: 0.08, hold: 0.45, tau: 0.12 }); // sifflement
      vib(w, t + 0.04, 9, 35, 1.3);
      noise({ t: t + 0.03, dur: 0.95, type: 'bandpass', f0: 1500, f1: 3800, q: 1.2, peak: 0.13, attack: 0.06, pan: 0.2 }); // souffle de fusée
    },
    missileHit(k, t) {
      noise({ t, dur: 0.4, type: 'lowpass', f0: 2600, f1: 280, q: 0.6, peak: 0.34, attack: 0.006 }); // POUF
      noise({ t, dur: 0.3, type: 'bandpass', f0: 700, f1: 300, q: 1, peak: 0.16, attack: 0.01 });
      tone({ t, f0: 150, f1: 48, glide: 0.18, peak: 0.32, attack: 0.004, tau: 0.08 });
      boing(t + 0.12, 260, 0.55, 0.1);
      [100, 103, 98, 101].forEach((m, i) => bell(SB, t + 0.35 + i * 0.09, m, 0.22, i % 2 ? 0.5 : -0.5)); // étoiles qui tournent
      duck(0.25, 0.7);
    },
    mushroom(k, t) {
      const run = [65, 67, 69, 70, 72, 74, 76, 77, 79, 81, 82, 84, 86, 88, 89]; // gamme de Fa montante, 2 octaves
      run.forEach((m, i) => {
        const tt = t + i * 0.028;
        marimba(SB, tt, m, 0.38 + i * 0.015, 0.15);
        if (i % 3 === 2) bell(SB, tt, m + 12, 0.25);
      });
      const w = tone({ t, f0: 260, f1: 1050, glide: 0.42, peak: 0.045, attack: 0.03, hold: 0.25, tau: 0.1 });
      vib(w, t, 11, 40, 1);
      noise({ t: t + 0.3, dur: 0.7, type: 'bandpass', f0: 500, f1: 3200, q: 1.1, peak: 0.24, attack: 0.15 }); // turbo
      tone({ t: t + 0.3, type: 'triangle', f0: 70, f1: 140, glide: 0.5, peak: 0.12, attack: 0.05, tau: 0.15 });
      shimmer(SB, t + 0.4, 0.8);
      duck(0.3, 0.9);
    },
    boostPad(k, t) {
      // zip électrique : carré filtré par un passe-bande qui balaie très vite
      const o = ctx.createOscillator(), f = biquad('bandpass', 500, 6), g = ctx.createGain();
      o.type = 'square';
      o.frequency.setValueAtTime(220, t);
      o.frequency.exponentialRampToValueAtTime(520, t + 0.16);
      f.frequency.setValueAtTime(500, t);
      f.frequency.exponentialRampToValueAtTime(5000, t + 0.18);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.16, t + 0.005);
      g.gain.setTargetAtTime(0, t + 0.005, 0.06);
      o.connect(f);
      f.connect(g);
      g.connect(N.sfxBus);
      o.start(t);
      o.stop(t + 0.5);
      o.onended = () => disconnectAll(o, f, g);
      tone({ t, f0: 400, f1: 1700, glide: 0.15, peak: 0.1, attack: 0.004, tau: 0.06 });
      noise({ t, dur: 0.35, type: 'highpass', f0: 1500, f1: 5000, q: 0.6, peak: 0.16, attack: 0.04 });
      [96, 103].forEach((m, i) => bell(SB, t + 0.06 + i * 0.05, m, 0.25));
    },
    boatBump(k, t) {
      const a = 0.35 + 0.65 * clamp(k, 0, 1.2), f = rand(200, 250);
      tone({ t, f0: f * 1.8, f1: f * 0.7, glide: 0.12, peak: 0.3 * a, attack: 0.003, tau: 0.08 }); // bonk
      boing(t + 0.03, f, 0.6, 0.11 * a); // boiiing
      noise({ t, dur: 0.1, type: 'bandpass', f0: 260, q: 1.8, peak: 0.14 * a, attack: 0.002 });
      noise({ t: t + 0.02, dur: 0.3, type: 'highpass', f0: 2500, q: 0.5, peak: 0.05 * a, attack: 0.02 });
      if (k > 0.35) {
        // couinement de caoutchouc (canard, licorne gonflable…)
        tone({ t: t + 0.1, f0: 900, f1: 1400, glide: 0.07, peak: 0.04 * a, attack: 0.005, tau: 0.03 });
        tone({ t: t + 0.17, f0: 1300, f1: 850, glide: 0.08, peak: 0.035 * a, attack: 0.005, tau: 0.035 });
      }
    },
    levelUnlock(k, t) {
      noise({ t, dur: 0.03, type: 'bandpass', f0: 3200, q: 4, peak: 0.2, attack: 0.001 }); // clic…
      noise({ t: t + 0.08, dur: 0.04, type: 'bandpass', f0: 2400, q: 4, peak: 0.22, attack: 0.001 }); // …clac du cadenas
      marimba(SB, t + 0.08, 60, 0.6, 0.2);
      const T = t + 0.22;
      [72, 76, 79, 84, 88, 91, 96].forEach((m, i) => {
        bell(SB, T + i * 0.06, m, 0.5, (i - 3) * 0.2);
        if (i < 4) steel(SB, T + i * 0.06, m - 12, 0.5, 0.3);
      });
      [60, 64, 67, 72].forEach((m) => brass(SB, T + 0.45, m, 0.55, 0.9));
      shimmer(SB, T + 0.4, 1.2);
      duck(0.5, 1.6);
    },
    // perte de temps : tic-tac + sifflet à coulisse qui descend (rigolo, pas triste)
    penalty(k, t) {
      woodblock(t, 1900, 0.5);
      woodblock(t + 0.13, 1500, 0.5);
      const w = tone({ t: t + 0.26, f0: 880, f1: 440, glide: 0.3, peak: 0.07, attack: 0.02, hold: 0.18, tau: 0.06 });
      vib(w, t + 0.26, 7, 30, 0.7);
      marimba(SB, t + 0.26, 72, 0.5, 0.2);
      marimba(SB, t + 0.42, 67, 0.5, 0.25);
      duck(0.25, 0.7);
    },
    // gain de temps : tac-tic + sifflet qui monte + carillon
    timeBonus(k, t) {
      woodblock(t, 1500, 0.45);
      woodblock(t + 0.1, 1900, 0.45);
      const w = tone({ t: t + 0.2, f0: 440, f1: 1100, glide: 0.25, peak: 0.06, attack: 0.02, hold: 0.15, tau: 0.06 });
      vib(w, t + 0.2, 7, 25, 0.6);
      marimba(SB, t + 0.2, 72, 0.5, 0.2);
      marimba(SB, t + 0.3, 79, 0.55, 0.2);
      [84, 88, 91, 96].forEach((m, i) => bell(SB, t + 0.25 + i * 0.05, m, 0.45, (i - 1.5) * 0.3));
      duck(0.25, 0.7);
    },
    // baleine : « PFFFOUUUSH » d'évent puis pluie de gouttes (intensity = strength)
    whaleSpout(k, t) {
      const a = clamp(k, 0.3, 1.4), m = Math.min(a, 1.15), dur = 0.9 + 0.6 * Math.min(a, 1);
      noise({ t, dur: 0.35, type: 'bandpass', f0: 350, f1: 1400, q: 0.9, peak: 0.2 * m, attack: 0.06 }); // « PFFF »
      noise({ t: t + 0.12, dur, type: 'lowpass', f0: 3200, f1: 450, q: 0.5, peak: 0.3 * m, attack: 0.12 }); // « OUUUSH »
      noise({ t: t + 0.15, dur: dur * 0.8, type: 'bandpass', f0: 900, f1: 500, q: 0.7, peak: 0.12 * m, attack: 0.1, pan: 0.3 });
      tone({ t: t + 0.05, f0: 75, f1: 45, glide: 0.6, peak: 0.2 * m, attack: 0.08, tau: 0.25 }); // souffle grave
      const T = t + 0.55, n = 10 + Math.round(14 * Math.min(a, 1.2));
      for (let i = 0; i < n; i++) {
        const tt = T + Math.random() * (0.6 + 0.6 * Math.min(a, 1));
        tone({ t: tt, f0: rand(1400, 3400), f1: rand(1800, 4200), glide: 0.02, peak: rand(0.012, 0.028), attack: 0.002, tau: 0.012, pan: rand(-0.8, 0.8) }); // gouttes
      }
      noise({ t: T, dur: 1.1, type: 'highpass', f0: 3500, f1: 6000, q: 0.4, peak: 0.05 * m, attack: 0.15 }); // bruine
      duck(0.2, 1.2);
    },
    // dauphin : petits clics + sifflements joyeux qui montent et descendent
    dolphin(k, t) {
      const a = clamp(k, 0.3, 1.3);
      for (let i = 0; i < 8; i++) noise({ t: t + i * 0.024, dur: 0.012, type: 'bandpass', f0: rand(3000, 4500), q: 3, peak: 0.15 * a, attack: 0.001, pan: 0.2 });
      [[0.22, 0.32], [0.6, 0.26], [0.92, 0.36]].forEach(([dt, d], j) => {
        const tt = t + dt, n = 24, c = new Float32Array(n), base = rand(1700, 2100);
        for (let i = 0; i < n; i++) {
          const x = i / (n - 1);
          c[i] = base * (1 + 0.45 * Math.sin(Math.PI * x * (j === 2 ? 1.5 : 1)) + 0.12 * x);
        }
        const o = ctx.createOscillator(), g = ctx.createGain(), p = makePanner(rand(-0.4, 0.4));
        o.frequency.setValueCurveAtTime(c, tt, d);
        g.gain.setValueAtTime(0, tt);
        g.gain.linearRampToValueAtTime(0.12 * a, tt + 0.03);
        g.gain.setValueAtTime(0.12 * a, tt + d - 0.05);
        g.gain.linearRampToValueAtTime(0, tt + d);
        o.connect(g);
        g.connect(p);
        p.connect(N.sfxBus);
        o.start(tt);
        o.stop(tt + d + 0.05);
        o.onended = () => disconnectAll(o, g, p);
        vib(o, tt, 14, 40, d + 0.05);
      });
    },
    // orque : appel doux et chantant (pas effrayant), avec un peu d'harmonique et de réverbération
    orca(k, t) {
      const a = clamp(k, 0.3, 1.2), d = 1.3, n = 40, c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        c[i] = 520 + 380 * Math.sin(Math.PI * Math.min(1, x * 1.6)) * (x < 0.62 ? 1 : 1 - (x - 0.62) * 1.2) + 60 * x;
      }
      const lp = biquad('lowpass', 2200, 0.6), g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12 * a, t + 0.18);
      g.gain.setValueAtTime(0.12 * a, t + d - 0.35);
      g.gain.linearRampToValueAtTime(0, t + d);
      lp.connect(g);
      g.connect(N.sfxBus);
      const os = [[1, 1], [2, 0.22], [3, 0.06]].map(([r, amp]) => {
        const o = ctx.createOscillator(), og = gainNode(amp), cr = new Float32Array(n);
        for (let i = 0; i < n; i++) cr[i] = c[i] * r;
        o.frequency.setValueCurveAtTime(cr, t, d);
        o.connect(og);
        og.connect(lp);
        o.start(t);
        o.stop(t + d + 0.05);
        o.onended = () => disconnectAll(o, og);
        vib(o, t + 0.2, 5.5, 18, d);
        return o;
      });
      os[0].addEventListener('ended', () => disconnectAll(lp, g));
      noise({ t, dur: 0.25, type: 'bandpass', f0: 600, q: 1.5, peak: 0.03 * a, attack: 0.05 }); // un peu de souffle
    },
    // plouf d'un gros animal qui replonge
    splashBig(k, t) {
      const a = clamp(k, 0.3, 1.4), m = Math.min(a, 1.15), dur = 0.6 + 0.5 * Math.min(a, 1);
      tone({ t, f0: 170, f1: 55, glide: 0.2, peak: 0.3 * m, attack: 0.005, tau: 0.09 }); // « PLOUF »
      noise({ t, dur, type: 'lowpass', f0: 3800, f1: 380, q: 0.6, peak: 0.3 * m, attack: 0.012 });
      noise({ t: t + 0.02, dur: dur * 0.8, type: 'bandpass', f0: 650, f1: 220, q: 1.3, peak: 0.2 * m, attack: 0.02 });
      noise({ t: t + 0.06, dur: dur * 0.8, type: 'highpass', f0: 3000, f1: 4500, q: 0.4, peak: 0.05 * a, attack: 0.08, pan: -0.3 });
      for (let i = 0; i < 6 + Math.round(6 * m); i++) bubble(t + 0.12 + Math.random() * dur, rand(300, 800), rand(0.04, 0.09), rand(0.02, 0.04), rand(-0.6, 0.6));
    },
    // ---------------- spectacle du niveau 1 (spectacle.js) : k = volume déjà atténué par la distance, pan optionnel
    // fusée qui monte : sifflement qui grimpe + souffle de poudre
    fwLaunch(k, t) {
      const a = clamp(k, 0.05, 1);
      const w = tone({ t, type: 'triangle', f0: rand(650, 900), f1: rand(2300, 3100), glide: rand(0.8, 1.1), peak: 0.05 * a, attack: 0.05, hold: 0.75, tau: 0.1, pan: sfxPan });
      vib(w, t, rand(14, 22), 25, 1.1);
      noise({ t, dur: 0.85, type: 'bandpass', f0: 1100, f1: 3400, q: 1.1, peak: 0.07 * a, attack: 0.05, pan: sfxPan });
    },
    // bouquet proche : coup sec + souffle + roulement
    fwBoom(k, t) {
      const a = clamp(k, 0.05, 1.3);
      tone({ t, f0: 115, f1: 38, glide: 0.25, peak: 0.42 * a, attack: 0.003, tau: 0.16 });
      noise({ t, dur: 0.5, type: 'lowpass', f0: 5200, f1: 300, q: 0.5, peak: 0.34 * a, attack: 0.002, pan: sfxPan });
      noise({ t: t + 0.03, dur: 1.6, type: 'lowpass', f0: 600, f1: 90, q: 0.8, peak: 0.2 * a, attack: 0.06 });
      duck(0.22 * Math.min(a, 1), 0.35);
    },
    // bouquet lointain : grondement sourd (les aigus se sont perdus en route) + écho sur l'eau
    fwBoomFar(k, t) {
      const a = clamp(k, 0.05, 1.3);
      tone({ t, f0: 72, f1: 32, glide: 0.4, peak: 0.3 * a, attack: 0.01, tau: 0.3 });
      noise({ t, dur: 1.4, type: 'lowpass', f0: 900, f1: 120, q: 0.7, peak: 0.3 * a, attack: 0.012, pan: sfxPan });
      noise({ t: t + 0.25, dur: 1.8, type: 'lowpass', f0: 260, f1: 70, q: 0.6, peak: 0.12 * a, attack: 0.2 });
    },
    // crépitement (paillettes) : une seule source de bruit, enveloppe en rafale de clics aléatoires
    fwCrackle(k, t) {
      const a = clamp(k, 0.05, 1.2), dur = rand(0.9, 1.5);
      const src = noiseSrc(t, dur + 0.1), f = biquad('highpass', 2600, 0.7), g = ctx.createGain(), r = routeTo(N.sfxBus, sfxPan);
      g.gain.setValueAtTime(0, t);
      let tt = t + 0.01;
      while (tt < t + dur) {
        g.gain.setValueAtTime(rand(0.05, 0.22) * a, tt);
        g.gain.setTargetAtTime(0, tt + 0.002, 0.006);
        tt += rand(0.012, 0.05) * (1 + (tt - t) * 0.8);
      }
      src.connect(f);
      f.connect(g);
      g.connect(r.dest);
      src.onended = () => disconnectAll(src, f, g, r.p || src);
    },
    // obus qui tombe : sifflement descendant (≈ 1,2 s)
    shellWhistle(k, t) {
      const a = clamp(k, 0.05, 1);
      const w = tone({ t, f0: rand(2200, 2700), f1: rand(650, 850), glide: 1.15, peak: 0.06 * a, attack: 0.08, hold: 1.0, tau: 0.05, pan: sfxPan });
      vib(w, t, 9, 18, 1.2);
    },
    // baleine qui tombe du ciel : « fiiiiiouuuu » de dessin animé + vent qui grossit (≈ 2 s)
    whaleFall(k, t) {
      const a = clamp(k, 0.1, 1.2);
      const w = tone({ t, type: 'triangle', f0: 1900, f1: 330, glide: 1.9, peak: 0.08 * a, attack: 0.1, hold: 1.8, tau: 0.08, pan: sfxPan });
      vib(w, t, 6, 30, 2);
      tone({ t, f0: 2850, f1: 495, glide: 1.9, peak: 0.022 * a, attack: 0.15, hold: 1.7, tau: 0.08, pan: sfxPan });
      noise({ t, dur: 2.0, type: 'bandpass', f0: 400, f1: 1600, q: 0.8, peak: 0.12 * a, attack: 1.6, pan: sfxPan });
    },
    // mouette : « kiaa-kiaa » doux (intensity règle le volume)
    gull(k, t) {
      gullCall(t, 0.12 * clamp(k, 0.2, 1.5), 0);
    },
    // ---------------- niveau 6 : dinosaures et foule. k = volume déjà atténué par la distance (0 = rien).
    // Hauteur / durée aléatoires (±10–15 %) à chaque déclenchement ; plus c'est loin, plus c'est sourd.
    dinoTrex(k, t) {
      // grand rugissement « de film » : grondement de poitrine + grognement guttural qui monte puis retombe
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.87, 1.13), d = rand(1.5, 2.2), base = 62 * s, fm = rand(0.94, 1.06);
      const out = voiceOut('dino', t, d + 0.4, a);
      noise({ t, dur: d * 0.75, type: 'lowpass', f0: 240, f1: 110, q: 0.7, peak: 0.14 * a, attack: 0.3, dest: out });
      growl(out, {
        t: t + 0.05, dur: d, peak: 0.24 * a, att: 0.16, rel: 0.45, decay: 0.3,
        pitch: (x) => base * (x < 0.3 ? 0.78 + 0.57 * smoothstep(0, 0.3, x) : 1.35 - 0.62 * Math.pow((x - 0.3) / 0.7, 1.2)) * (1 + 0.025 * Math.sin(x * 41)),
        det: 9, sub: 0.55, am: [rand(19, 25), 0.36, 0.8], drive: 2.2, breath: 0.3, breathF: 520,
        formants: [[280 * fm, 2.5, 1], [620 * fm, 3, 0.75], [1150 * fm, 4, 0.3]], lp: 1900, dry: 0.4,
      });
      noise({ t: t + d - 0.05, dur: 0.35, type: 'bandpass', f0: 900, f1: 380, q: 0.8, peak: 0.06 * a, attack: 0.04, dest: out }); // « hhh » final
      if (a > 0.5) duck(0.2 * Math.min(a, 1), d * 0.6);
    },
    dinoSpino(k, t) {
      // rugissement moyen, plus rauque (modulation plus rapide, plus de souffle), parfois suivi d'un « rah ! »
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.87, 1.13), d = rand(0.95, 1.35), base = 108 * s, fm = rand(0.94, 1.06);
      const two = Math.random() < 0.5, d2 = rand(0.3, 0.42);
      const out = voiceOut('dino', t, d + (two ? d2 + 0.1 : 0) + 0.3, a);
      const o = {
        t, dur: d, peak: 0.24 * a, att: 0.08, rel: 0.3, decay: 0.35,
        pitch: (x) => base * (x < 0.2 ? 0.8 + 0.6 * smoothstep(0, 0.2, x) : 1.4 - 0.6 * Math.pow((x - 0.2) / 0.8, 1.1)) * (1 + 0.04 * Math.sin(x * 57)),
        det: 14, sub: 0.25, am: [rand(30, 38), 0.42, 1.2], drive: 3, breath: 0.5, breathF: 1300,
        formants: [[430 * fm, 3, 1], [920 * fm, 3.5, 0.8], [1750 * fm, 5, 0.35]], lp: 2600, dry: 0.35,
      };
      growl(out, o);
      if (two) growl(out, Object.assign({}, o, { t: t + d + 0.08, dur: d2, peak: 0.18 * a, att: 0.04, rel: 0.15, pitch: (x) => base * 1.15 * (1 - 0.3 * x) }));
    },
    dinoPara(k, t) {
      // trompe du parasaurolophus : corne / trombone nasal, résonant, vibrato lent ; parfois un petit appel avant
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.88, 1.12), d = rand(1.3, 1.8), base = 146 * s, pre = Math.random() < 0.4, dp = 0.32;
      const out = voiceOut('dino', t, d + (pre ? dp + 0.12 : 0) + 0.3, a);
      const o = {
        det: 5, sub: 0.18, am: [5.5, 0.06, 1], vib: [5, 14], breath: 0.1, breathF: 1500,
        formants: [[520, 6, 1], [1250, 9, 0.7], [2450, 10, 0.18]], lp: 2400, dry: 0.25,
      };
      let T = t;
      if (pre) {
        growl(out, Object.assign({ t: T, dur: dp, peak: 0.16 * a, att: 0.06, rel: 0.12, decay: 0.1, pitch: (x) => base * (0.94 + 0.06 * x) }, o));
        T += dp + 0.12;
      }
      growl(out, Object.assign({
        t: T, dur: d, peak: 0.2 * a, att: 0.14, rel: 0.4, decay: 0.15,
        pitch: (x) => base * (x < 0.15 ? 0.86 + 0.14 * smoothstep(0, 0.15, x) : x < 0.7 ? 1 + 0.05 * smoothstep(0.15, 0.7, x) : 1.05 - 0.17 * smoothstep(0.7, 1, x)),
      }, o));
    },
    dinoRaptor(k, t) {
      // 2 à 4 petits cris aigus et râpeux, entrecoupés de caquètements « k-k-k »
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.87, 1.13), n = 2 + ((Math.random() * 3) | 0), cr = [];
      let T = t;
      for (let i = 0; i < n; i++) {
        const d = rand(0.11, 0.22);
        cr.push([T, d]);
        T += d + rand(0.06, 0.15) + (Math.random() < 0.35 ? 0.18 : 0);
      }
      const out = voiceOut('dino', t, T - t + 0.3, a);
      cr.forEach(([tt, d], i) => {
        const b = 880 * s * rand(0.92, 1.1);
        growl(out, {
          t: tt, dur: d, peak: 0.13 * a, att: 0.012, rel: d * 0.4, decay: 0.2,
          pitch: (x) => b * (x < 0.25 ? 0.85 + (0.5 * x) / 0.25 : 1.35 - (0.6 * (x - 0.25)) / 0.75),
          det: 18, am: [rand(55, 75), 0.35, 1], drive: 2, breath: 0.35, breathF: 3000,
          formants: [[1500, 4, 1], [2700, 5, 0.6]], lp: 5500, dry: 0.3,
        });
        if (i < n - 1 && Math.random() < 0.6) {
          for (let j = 0; j < 3; j++) noise({ t: tt + d + 0.02 + j * 0.05, dur: 0.025, type: 'bandpass', f0: rand(1600, 2200), q: 3, peak: 0.07 * a, attack: 0.002, dest: out });
        }
      });
    },
    dinoPtero(k, t) {
      // ptéranodon : cri d'oiseau rauque et perçant, bref (parfois doublé)
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.87, 1.13), d = rand(0.35, 0.55), two = Math.random() < 0.4, d2 = d * 0.6, b = 640 * s;
      const out = voiceOut('dino', t, d + (two ? d2 + 0.1 : 0) + 0.3, a);
      const o = {
        t, dur: d, peak: 0.15 * a, att: 0.02, rel: 0.12, decay: 0.3,
        pitch: (x) => b * (x < 0.15 ? 0.8 + 0.45 * smoothstep(0, 0.15, x) : 1.25 - 0.55 * Math.pow((x - 0.15) / 0.85, 0.8)),
        det: 12, am: [rand(40, 50), 0.4, 0.8], drive: 2.5, breath: 0.25, breathF: 2600,
        formants: [[1100, 4, 0.8], [2300, 5, 1], [3600, 6, 0.4]], lp: 6500, dry: 0.3,
      };
      growl(out, o);
      if (two) growl(out, Object.assign({}, o, { t: t + d + 0.1, dur: d2, peak: 0.12 * a }));
    },
    dinoCroc(k, t) {
      // crocodile préhistorique : CLAC de mâchoire + petit sifflement + grognement sourd
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.88, 1.12), dg = rand(0.6, 0.85);
      const out = voiceOut('dino', t, 0.22 + dg + 0.2, a);
      noise({ t, dur: 0.05, type: 'bandpass', f0: 2300 * s, q: 2.5, peak: 0.34 * a, attack: 0.001, dest: out });
      noise({ t, dur: 0.14, type: 'lowpass', f0: 1000, f1: 220, q: 0.8, peak: 0.2 * a, attack: 0.002, dest: out });
      tone({ t, f0: 170 * s, f1: 55, glide: 0.08, peak: 0.3 * a, attack: 0.002, tau: 0.05, dest: out });
      noise({ t: t + 0.18, dur: 0.6, type: 'highpass', f0: 3000, f1: 4600, q: 0.5, peak: 0.07 * a, attack: 0.08, dest: out });
      growl(out, {
        t: t + 0.22, dur: dg, peak: 0.17 * a, att: 0.1, rel: 0.25, decay: 0.3, pitch: (x) => 52 * s * (1.1 - 0.25 * x),
        det: 10, sub: 0.4, am: [rand(14, 18), 0.45, 0.8], drive: 2, breath: 0.25, breathF: 450,
        formants: [[300, 2, 1], [700, 3, 0.5]], lp: 900, dry: 0.5,
      });
    },
    dinoHonk(k, t) {
      // grand herbivore (diplodocus / brachiosaure) : « mmmouuh » grave et doux
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const s = rand(0.87, 1.13), d = rand(1.0, 1.4), base = 84 * s;
      const out = voiceOut('dino', t, d + 0.3, a);
      growl(out, {
        t, dur: d, peak: 0.24 * a, att: 0.22, rel: 0.4, decay: 0.15,
        pitch: (x) => base * (x < 0.35 ? 0.9 + 0.18 * smoothstep(0, 0.35, x) : 1.08 - 0.26 * smoothstep(0.35, 1, x)),
        det: 6, sub: 0.6, am: [4, 0.05, 1], vib: [4.5, 10], breath: 0.12, breathF: 420,
        formants: [[330, 2.5, 1], [720, 3, 0.4]], lp: 650, dry: 0.6,
      });
    },
    crowdCheer(k, t) {
      // foule : applaudissements (claps aléatoires, densité ∝ k) + « ouais ! » / « hourra ! » + sifflet
      const a = clamp(k, 0, 1.2);
      if (a < 0.02) return;
      const d = rand(1.6, 2.4), ak = Math.min(a, 1), out = voiceOut('crowd', t, d + 0.5, a);
      const src = track(ctx.createBufferSource()), cg = gainNode(0.45 * a);
      src.buffer = clapBuffer(d, 18 + 72 * ak);
      src.playbackRate.value = rand(0.96, 1.04);
      src.connect(cg);
      cg.connect(out);
      src.start(t);
      src.onended = () => disconnectAll(src, cg);
      const nv = 3 + Math.round(7 * ak), vp = (0.22 * a) / Math.sqrt(nv / 3);
      for (let i = 0; i < nv; i++) {
        const kid = Math.random() < 0.5, f = kid ? rand(260, 420) : rand(140, 230), hourra = Math.random() < 0.3;
        let ts = t + rand(0, 0.45);
        const reps = Math.random() < 0.45 ? 2 : 1;
        for (let r = 0; r < reps && ts < t + d - 0.35; r++) {
          const dd = Math.min(rand(0.45, 0.9), t + d - ts);
          if (hourra) {
            cheerVoice(out, ts, f * 0.9, 0.16, vp * 0.7, 'ou');
            cheerVoice(out, ts + 0.17, f * 1.12, Math.max(0.2, dd - 0.17), vp, 'ra');
          } else cheerVoice(out, ts, f, dd, vp, 'ouais');
          ts += dd + rand(0.12, 0.4);
        }
      }
      noise({ t, dur: d, type: 'bandpass', f0: 900, q: 0.6, peak: 0.035 * a, attack: 0.25, dest: out }); // brouhaha
      if (ak > 0.4 && Math.random() < 0.6) {
        const tw = t + rand(0.3, 0.8);
        tone({ t: tw, f0: 1500, f1: 2700, glide: 0.14, peak: 0.035 * a, attack: 0.01, hold: 0.06, tau: 0.03, dest: out }); // fiu…
        tone({ t: tw + 0.24, f0: 1700, f1: 1250, glide: 0.3, peak: 0.035 * a, attack: 0.01, hold: 0.2, tau: 0.05, dest: out }); // …fiuuu
      }
    },
    newRecord(k, t) {
      [[0, 72], [0.1, 77], [0.2, 81], [0.3, 84], [0.48, 81], [0.58, 84]].forEach(([dt, m]) => {
        steel(SB, t + dt, m, 0.8, 0.2);
        bell(SB, t + dt, m + 12, 0.35);
      });
      const T = t + 0.72;
      [77, 81, 84, 89].forEach((m, i) => steel(SB, T + i * 0.025, m, 0.75, 1.2));
      [65, 69, 72].forEach((m) => brass(SB, T, m, 0.7, 0.85));
      shimmer(SB, T, 1);
      [96, 101, 105, 108].forEach((m, i) => bell(SB, T + 0.25 + i * 0.06, m, 0.3, rand(-0.6, 0.6)));
      duck(0.5, 1.8);
    },
  };

  // ================================================================ API PUBLIQUE
  function unlock() {
    // iOS : jouer un tampon silencieux dans le geste utilisateur débloque la sortie
    try {
      const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    } catch (e) {}
    resumeCtx();
  }
  function resumeCtx() {
    if (ctx && !offline && ctx.state !== 'running' && !(typeof document !== 'undefined' && document.hidden)) {
      try {
        const p = ctx.resume();
        if (p && p.catch) p.catch(() => {});
      } catch (e) {}
    }
  }
  function attachListeners() {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      try {
        if (document.hidden) {
          const p = ctx.suspend();
          if (p && p.catch) p.catch(() => {});
        } else resumeCtx();
      } catch (e) {}
    });
    // iOS peut « interrompre » le contexte (appel, Siri…) : tout geste ultérieur le relance
    const kick2 = () => resumeCtx();
    ['pointerdown', 'touchend', 'keydown'].forEach((ev) => document.addEventListener(ev, kick2, { passive: true, capture: true }));
  }

  function init() {
    if (!AC) return false;
    if (ctx) {
      resumeCtx();
      return ready;
    }
    try {
      ctx = new AC({ latencyHint: 'interactive' });
    } catch (e) {
      try { ctx = new AC(); } catch (e2) { ctx = null; return false; }
    }
    unlock();
    try {
      buildGraph();
      ready = true;
    } catch (e) {
      ready = false;
      if (window.console) console.warn('TT.Audio: graphe audio indisponible', e);
      return false;
    }
    timer = setInterval(tick, TICK_MS);
    attachListeners();
    if (pendingMusic !== undefined) {
      const p = pendingMusic;
      pendingMusic = undefined;
      music(p);
    }
    return true;
  }

  // 'race' + niveau (1..5, ou objet { id }) → variation 'race1'..'race5'. Sans niveau : thème de course V1.
  function resolveSong(name, level) {
    if (name === 'race' && level !== undefined && level !== null) {
      let id = typeof level === 'object' ? +level.id : +level;
      if (id === 0) id = 1;
      if (SONGS['race' + id]) return 'race' + id;
    }
    return name;
  }
  function music(name, level) {
    name = resolveSong(name, level);
    if (name && !SONGS[name]) return;
    name = name || null;
    if (!ready) {
      pendingMusic = name;
      return;
    }
    if (name === currentName) return;
    const now = ctx.currentTime;
    tracks.forEach((tr) => {
      if (tr.stopAt === Infinity) fadeOutTrack(tr, now);
    });
    currentName = name;
    if (name) tracks.push(newTrack(name, now));
  }

  function setEngine(o) {
    if (!ready || !o) return;
    lastEngineCall = performance.now();
    engineOn = true;
    const r = clamp(+o.rpm || 0, 0, 1.15), rr = Math.min(r, 1), th = clamp(+o.throttle || 0, 0, 1);
    const air = !!o.airborne, sm = smoothstep(0.55, 1, +o.submerged || 0), boosting = (+o.boost || 0) > 0;
    const rev = air ? 0.18 + 0.14 * th : 0; // en l'air l'hélice tourne dans le vide : ça s'emballe
    const f0 = (35 + 105 * r) * (1 + rev), tf = air ? 0.12 : 0.05;
    setP(E.o1.frequency, 'f1', f0, tf);
    setP(E.o2.frequency, 'f2', f0 * 1.011, tf);
    setP(E.sub.frequency, 'fs', f0 * 0.5, tf);
    setP(E.lfo.frequency, 'fl', f0 * 0.5, tf);
    setP(E.lfoDepth.gain, 'ld', 0.08 + 0.28 * (1 - rr), 0.1);
    let cut = 480 + 1400 * th + 900 * rr; // ≥ 480 Hz : le ralenti reste audible sur un téléphone
    if (air) cut *= 1.7;
    cut *= 1 - 0.7 * sm;
    setP(E.lp.frequency, 'lp', cut, 0.06);
    setP(E.wlp.frequency, 'wlp', air ? 9000 : 2600 - 1700 * sm, air ? 0.03 : 0.08);
    setP(E.out.gain, 'eg', (0.08 + 0.16 * th + 0.08 * rr) * (1 - 0.4 * sm), 0.06);
    setP(E.ng.gain, 'ng', 0.025 + 0.07 * th + (air ? 0.03 : 0), 0.08);
    setP(E.nbp.frequency, 'nbp', (450 + 1600 * rr) * (1 + rev), 0.08);
    setP(E.tg.gain, 'tg', boosting ? 0.03 : 0, boosting ? 0.25 : 0.4);
    setP(E.tw.frequency, 'tw', 1900 + 1300 * rr, 0.15);
    setP(E.tng.gain, 'tng', boosting ? 0.035 : 0, 0.3);
  }

  function setOpponents(list) {
    if (!ready) return;
    lastOppCall = performance.now();
    oppOn = true;
    oppTmp.length = 0;
    if (list) for (let i = 0; i < list.length; i++) if (list[i] && isFinite(list[i].distance)) oppTmp.push(list[i]);
    oppTmp.sort(byDist);
    for (let i = 0; i < OPP.length; i++) {
      const v = OPP[i], o = oppTmp[i];
      if (!o || o.distance >= 60) {
        setP(v.g.gain, 'og' + i, 0, 0.15);
        continue;
      }
      const d = Math.max(0, o.distance);
      const dop = 1 + clamp(((+o.closing || 0) / 343) * 1.5, -0.08, 0.08);
      const f = (38 + 100 * clamp(+o.rpm || 0, 0, 1.1)) * (0.97 + 0.025 * i) * dop;
      setP(v.o.frequency, 'of' + i, f, 0.08);
      setP(v.s.frequency, 'os' + i, f * 0.5, 0.08);
      setP(v.g.gain, 'og' + i, (0.14 / (1 + d / 7)) * smoothstep(60, 42, d), 0.1);
      setP(v.lp.frequency, 'ol' + i, 500 + 1800 / (1 + d / 12), 0.1);
      if (v.p.pan) setP(v.p.pan, 'op' + i, clamp(o.pan !== undefined ? +o.pan || 0 : (i - 1) * 0.35, -1, 1), 0.1);
    }
  }

  function setWater(o) {
    if (!ready || !o) return;
    const nowMs = performance.now();
    const dt = lastWaterCall ? Math.min(0.1, (nowMs - lastWaterCall) / 1000) : 0;
    lastWaterCall = nowMs;
    if (!waterOn) {
      waterOn = true;
      setP(N.waterBus.gain, 'wb', MIX.water, 0.4);
    }
    const air = !!o.airborne, s = Math.min(Math.max(0, +o.speed || 0) / 22, 1.25);
    setP(W.hiss.gain, 'wh', air ? 0 : 0.3 * Math.pow(s, 1.3), air ? 0.012 : 0.08); // coupe nette en l'air
    setP(W.hbp.frequency, 'whf', 600 + 1500 * s, 0.1);
    setP(W.rum.gain, 'wr', air ? 0 : 0.2 * s, air ? 0.03 : 0.1);
    // mouettes lointaines (optionnel) : setWater({ ..., nearIsland: 0..1 | bool })
    const near = o.nearIsland === true ? 1 : clamp(+o.nearIsland || 0, 0, 1);
    if (near > 0 && !muted) {
      gullIn -= dt;
      if (gullIn <= 0) {
        gullIn = rand(4, 10) / (0.5 + near);
        gullCall(ctx.currentTime + 0.02, 0.035 * near, 1);
      }
    }
    if (!air && !muted) {
      slapIn -= dt;
      if (slapIn <= 0) {
        const rate = 0.5 + 5.5 * Math.min(s, 1.1); // clapots par seconde
        slapIn = -Math.log(1 - Math.random()) / rate + 0.03;
        slap(0.25 + 0.75 * Math.min(s, 1) * rand(0.5, 1));
      }
    }
  }

  // pan (optionnel, −1..1) : utilisé par les sons du niveau 6 (dinosaures, foule).
  function sfx(name, intensity, pan) {
    if (!ready || muted) return;
    const f = SFX[name];
    if (!f) return;
    const k = intensity === undefined || intensity === null || !isFinite(intensity) ? 1 : clamp(+intensity, 0, 2);
    sfxPan = pan === undefined || pan === null || !isFinite(pan) ? 0 : clamp(+pan, -1, 1);
    try { f(k, ctx.currentTime + 0.005); } catch (e) {}
    sfxPan = 0;
    curVoice = null;
  }

  // Grondement des chutes (niveau 6), à appeler chaque frame : k = 0 (silence) … 1 (au pied de la chute).
  // Lissage interne ; aucun nœud tant que k = 0 ; libéré 2.5 s après le retour à 0 ou l'arrêt des appels.
  function setFalls(k) {
    if (!ready) return;
    lastFallsCall = performance.now();
    fallsLevel(clamp(+k || 0, 0, 1));
  }

  function setMuted(b) {
    muted = !!b;
    if (!ready) return;
    const p = N.master.gain, now = ctx.currentTime;
    holdParam(p, now);
    p.setTargetAtTime(muted ? 0 : MIX.master, now, 0.08);
  }

  // Son étouffé quand la caméra passe sous l'eau : k = 0 (normal) … 1 (sous l'eau). Hors contrat V1 (V3).
  function setUnderwater(k) {
    k = clamp(+k || 0, 0, 1);
    if (!ready || !N.uwLP) return;
    const top = Math.min(20000, ctx.sampleRate * 0.45);
    const now = ctx.currentTime, f = k > 0 ? top * Math.pow(650 / top, k) : top;
    holdParam(N.uwLP.frequency, now);
    N.uwLP.frequency.setTargetAtTime(f, now, k > 0 ? 0.04 : 0.12);
  }

  // Intérieur du tube sous-marin (niveau 10) : k = 0 (dehors, strictement neutre) … 1 (au fond). Lissage interne ;
  // peut être appelé à chaque image. Aucun nœud tant que k = 0 ; libéré 2.5 s après le retour à 0.
  function setTube(k) {
    if (!ready) return;
    k = clamp(+k || 0, 0, 1);
    if (k < 0.01) k = 0;
    if (k === 0 && tubeK === 0) return;
    tubeLevel(k);
  }
  // Une créature parle : la musique baisse (−3.5 dB à k = 1), puis remonte doucement.
  function setTalk(k) {
    if (!ready) return;
    k = clamp(+k || 0, 0, 1);
    setP(N.talkDuck.gain, 'talk', 1 - 0.33 * k, k > 0 ? 0.08 : 0.35);
  }

  // Réglage fin du mixage (hors contrat, pratique pour l'intégration) : 'music'|'sfx'|'engine'|'water'|'master'.
  function setVolume(bus, v) {
    if (!(bus in MIX)) return;
    MIX[bus] = clamp(+v || 0, 0, 2);
    if (!ready) return;
    const now = ctx.currentTime;
    if (bus === 'master') {
      if (!muted) N.master.gain.setTargetAtTime(MIX.master, now, 0.08);
    } else if (bus === 'water') {
      if (waterOn) setP(N.waterBus.gain, 'wb', MIX.water, 0.1);
    } else N[bus + 'Bus'].gain.setTargetAtTime(MIX[bus], now, 0.08);
  }

  TT.Audio = {
    init,
    music,
    setEngine,
    setOpponents,
    setWater,
    setFalls,
    sfx,
    setMuted,
    get muted() {
      return muted;
    },
    setVolume,
    setUnderwater,
    setTube,
    prepTube,
    setTalk,
    get ready() {
      return ready;
    },
    get context() {
      return ctx;
    },
    // outils de test (rendu hors-ligne, vérification des partitions)
    _debug: {
      SECTIONS, SONGS, CHORDS, SFX_NAMES: Object.keys(SFX), MIX, N,
      attach(offlineCtx) {
        ctx = offlineCtx;
        offline = true;
        Object.keys(last).forEach((k) => delete last[k]);
        tracks = [];
        currentName = null;
        engineOn = oppOn = waterOn = false;
        lastWaterCall = 0;
        FALLS = null;
        fallsBufs = null;
        TUBE = null;
        tubeBufs = null;
        tubeK = tubeBubAt = 0;
        tubeZeroAt = -1;
        fallsZeroAt = -1;
        POOLS.dino.live.length = POOLS.crowd.live.length = dying.length = 0;
        buildGraph();
        ready = true;
      },
      pump(until) {
        if (ready) pump(until);
      },
      sfxAt(name, k, t) {
        if (ready && SFX[name]) SFX[name](k === undefined ? 1 : k, t);
        curVoice = null;
      },
      // niveau 6 : voix vivantes par pool, chutes construites ou non
      voices() {
        if (ready) pruneVoices(ctx.currentTime);
        return { dino: POOLS.dino.live.length, crowd: POOLS.crowd.live.length, dying: dying.length, falls: !!FALLS };
      },
      fallsLevel(k) {
        if (ready) fallsLevel(k);
      },
      // niveau 10 : état du tube, pas de séquence (bulles, libération) sans horloge temps réel
      tube: () => ({ built: !!TUBE, k: tubeK }),
      tubeTick(now) {
        if (TUBE) tubeTick(now);
      },
      waterOn(b) {
        waterOn = !!b;
      },
    },
  };
})();
