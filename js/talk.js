// TOUTATOUR — paroles des personnages (créatures du niveau 8, figurants de l'île de Ré). Bulle BD + synthèse fr-FR.
// Une seule voix à la fois, une phrase toutes les ~8 s par créature ; dialogues enchaînés (A, B, A…), la réplique
// précédente reste affichée en 2e bulle atténuée. Sans speechSynthesis, sans voix française ou son coupé : la bulle seule.
// Options par réplique (niveau 10) : voice (RegExp : voix française préférée si l'appareil l'a), delay (ms avant la voix, le temps
// d'une signature sonore), hold (ms d'affichage minimal), onStart (appelé quand la réplique apparaît), hud (bulle tenue
// dans la zone libre du HUD : sous le nom du niveau, entre les panneaux de gauche et le classement).
// iOS : unlock() au premier geste. Ancrage : un Object3D (bouche / tête) ou une position monde {x, y, z}.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const COOL = 8000;
  const MAXQ = 3;
  const PITCH = 1.65;
  const GAP = 260; // ms de silence entre deux répliques d'un dialogue

  const cool = new WeakMap();
  const q = [];
  let current = null;
  let prev = null; // réplique précédente du même dialogue (2e bulle)
  const B = []; // bulles : [0] réplique en cours, [1] réplique précédente
  let hideAt = 0;
  let safeAt = 0; // secours si onend ne vient jamais (iOS)
  let muted = false;
  let paused = false;
  let voice = null;
  let voiceReady = false;
  let noFrench = false; // des voix, mais aucune en français : bulle seule
  let unlocked = false;
  let dlgSeq = 0;
  const _v = new THREE.Vector3();
  const avoid = []; // boutons / classement visibles : les bulles ne les recouvrent pas (relevé à chaque réplique)

  // durée d'affichage d'une bulle sans voix (selon la longueur)
  const holdMs = (t) => Math.max(2400, 800 + t.length * 62);

  function el(i) {
    if (B[i]) return B[i];
    const root = document.createElement('div');
    root.className = 'tt-talk';
    if (i === 0) { root.id = 'tt-talk'; root.setAttribute('aria-live', 'polite'); }
    root.style.cssText = 'position:fixed;left:0;top:0;z-index:16;pointer-events:none;display:none;transform:translate(-50%,-118%);max-width:min(320px,70vw);' +
      (i ? 'opacity:.8;z-index:15;' : '');
    const b = document.createElement('div');
    b.style.cssText = 'background:#fffaf0;color:#1d1a2e;border:4px solid #1d1a2e;border-radius:18px;padding:8px 14px 10px;font:800 clamp(15px,4.6vh,22px)/1.2 Nunito,system-ui,sans-serif;text-align:center;box-shadow:4px 5px 0 #1d1a2e;' +
      (i ? 'border-width:3px;padding:6px 12px 8px;font-size:clamp(13px,3.9vh,19px);' : '');
    const tail = document.createElement('div');
    tail.style.cssText = 'width:16px;height:16px;background:#fffaf0;border-right:4px solid #1d1a2e;border-bottom:4px solid #1d1a2e;transform:translate(-50%,-6px) rotate(45deg);margin:0 auto -8px;';
    root.appendChild(b);
    root.appendChild(tail);
    if (document.body) document.body.appendChild(root);
    B[i] = { root, txt: b, w: 0, h: 0, x: 0, y: 0, on: false };
    return B[i];
  }

  function anchorOf(obj) {
    if (!obj) return null;
    return (obj.userData && obj.userData.mouth) || obj.mouth || obj;
  }

  function frenchScore(v) {
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const name = ((v.name || '') + ' ' + (v.voiceURI || '')).toLowerCase();
    let s = 0;
    if (lang === 'fr-fr') s += 10;
    else if (lang.indexOf('fr') === 0) s += 6;
    else return -1;
    if (/amelie|audrey|marie|lea|léa|celine|céline|denise|thomasine|female|child|femme/.test(name)) s += 3;
    if (/thomas|daniel|jacques|male|homme/.test(name)) s -= 2;
    if (/google|premium|enhanced|siri|natural/.test(name)) s += 1;
    return s;
  }

  function pickVoice() {
    const ss = window.speechSynthesis;
    if (!ss || !ss.getVoices) return null;
    const list = ss.getVoices() || [];
    let best = null, bs = -1;
    for (let i = 0; i < list.length; i++) {
      const s = frenchScore(list[i]);
      if (s > bs) { bs = s; best = list[i]; }
    }
    voice = best;
    // liste vide (iOS avant chargement) : on tente quand même lang fr-FR
    noFrench = list.length > 0 && !best;
    voiceReady = list.length > 0;
    return best;
  }

  // voix française dont le nom correspond (fr-FR d'abord), sinon la voix habituelle ; résultat mémorisé
  const named = new Map();
  function voiceFor(re) {
    if (!re) return voice;
    if (named.has(re)) return named.get(re) || voice;
    const ss = window.speechSynthesis;
    const list = (ss && ss.getVoices && ss.getVoices()) || [];
    if (!list.length) return voice; // pas encore chargées : on réessaiera
    let best = null, bs = 0;
    for (let i = 0; i < list.length; i++) {
      const lang = (list[i].lang || '').toLowerCase().replace('_', '-');
      if (lang.indexOf('fr') !== 0 || !re.test(list[i].name || '')) continue;
      const s = lang === 'fr-fr' ? 2 : 1;
      if (s > bs) { bs = s; best = list[i]; }
    }
    named.set(re, best);
    return best || voice;
  }

  function voiceOn() {
    if (muted || paused || noFrench) return false;
    try { if (TT.Audio && TT.Audio.muted) return false; } catch (e) {}
    return true;
  }

  function stopSpeech() {
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
  }

  function hideB(i) {
    const b = B[i];
    if (b && b.on) { b.root.style.display = 'none'; b.on = false; }
  }
  function hide() {
    hideB(0);
    hideB(1);
    hideAt = 0;
    safeAt = 0;
  }

  function scanAvoid() {
    avoid.length = 0;
    const list = document.querySelectorAll('#tt-race button, #tt-race .tt-rank');
    for (let i = 0; i < list.length; i++) {
      const r = list[i].getBoundingClientRect();
      if (r.width > 0 && r.height > 0) avoid.push(r);
    }
  }

  // zone libre du HUD (px), relevée à chaque réplique qui la demande (opt.hud)
  const free = { l: 0, r: 0, t: 0 };
  function scanHud() {
    free.l = 0; free.r = window.innerWidth; free.t = 0;
    const box = (sel, f) => {
      const list = document.querySelectorAll(sel);
      for (let i = 0; i < list.length; i++) { const r = list[i].getBoundingClientRect(); if (r.width > 0 && r.height > 0) f(r); }
    };
    box('#tt-race .tt-hud-mq .tt-mq, #tt-race .tt-hud-mq .tt-lvl', (r) => { free.t = Math.max(free.t, r.bottom + 4); });
    box('#tt-race .tt-timebox > *', (r) => { if (r.bottom > free.t) free.l = Math.max(free.l, r.right + 6); });
    box('#tt-race .tt-rank', (r) => { if (r.bottom > free.t) free.r = Math.min(free.r, r.left - 6); });
  }
  function keepFree(b) {
    b.y = Math.max(b.y, free.t + b.h * 1.18);
    if (free.r - free.l >= b.w) b.x = Math.max(free.l + b.w * 0.5, Math.min(free.r - b.w * 0.5, b.x));
  }

  // la bulle (centre bas x, y) recouvre un bouton : on la décale vers le centre, sinon en dessous
  function dodge(b) {
    for (let pass = 0; pass < 2; pass++) {
      let hit = null;
      for (let k = 0; k < avoid.length; k++) {
        const r = avoid[k];
        if (b.x + b.w * 0.5 > r.left && b.x - b.w * 0.5 < r.right && b.y - b.h * 0.18 > r.top && b.y - b.h * 1.18 < r.bottom) { hit = r; break; }
      }
      if (!hit) return;
      const W = window.innerWidth;
      const x = (hit.left + hit.right) * 0.5 > W * 0.5 ? hit.left - b.w * 0.5 - 6 : hit.right + b.w * 0.5 + 6;
      if (pass === 0 && x - b.w * 0.5 >= 6 && x + b.w * 0.5 <= W - 6) b.x = x;
      else b.y = hit.bottom + 6 + b.h * 1.18;
    }
  }

  // espaces insécables devant ! ? : ; » (pas de « ! » tout seul en fin de bulle)
  const nbsp = (t) => t.replace(/ ([!?:;»])/g, '\u00a0$1').replace(/« /g, '«\u00a0');

  function show(i, text) {
    const b = el(i);
    b.txt.textContent = nbsp(text);
    b.root.style.display = 'block';
    b.on = true;
    b.w = b.root.offsetWidth; // mesuré une fois par réplique (évite les mesures à chaque image)
    b.h = b.root.offsetHeight;
  }

  function finish() {
    const it = current;
    current = null;
    // dialogue : la réplique qui vient de finir reste affichée (2e bulle) pendant la suivante
    prev = it && it.dlg && q.length && q[0].dlg === it.dlg ? it : null;
    hide();
    pump();
  }

  function speak(item) {
    current = item;
    const now = performance.now();
    item.shown = now;
    show(0, item.text);
    if (prev) show(1, prev.text);
    scanAvoid();
    if (item.hud) scanHud();
    hideAt = 0;
    safeAt = 0;
    item.goAt = 0;
    if (item.onStart) { try { item.onStart(item.obj); } catch (e) {} }
    if (item.delay) { item.goAt = now + item.delay; return; } // la voix part dans update()
    utter(item);
  }

  function utter(item) {
    const now = performance.now();
    item.goAt = 0;
    const ss = window.speechSynthesis;
    if (!voiceReady && ss) pickVoice();
    if (!voiceOn() || !ss || typeof ss.speak !== 'function') {
      hideAt = now + holdMs(item.text);
      return;
    }
    let u;
    try { u = new SpeechSynthesisUtterance(item.text); } catch (e) { hideAt = now + holdMs(item.text); return; }
    const rate = item.rate || 1;
    u.lang = 'fr-FR';
    u.pitch = Math.max(0, Math.min(2, item.pitch || PITCH));
    u.rate = rate;
    u.volume = 1;
    const vo = voiceFor(item.voice);
    if (vo) u.voice = vo;
    item.u = u; // garde l'énoncé vivant (sinon Chrome peut le ramasser avant onend)
    // la bulle reste lisible même si la synthèse finit tout de suite (Chrome headless, pas de voix)
    const minShow = item.hold || (item.dlg ? 1300 : 2400);
    u.onend = u.onerror = () => {
      if (current !== item || item.cut) return;
      const t = performance.now();
      const left = Math.max(minShow - (t - item.shown), item.dlg ? GAP : 0);
      if (left > 50) { hideAt = t + left; safeAt = 0; }
      else finish();
    };
    safeAt = now + 2500 + (item.text.length * 110) / rate;
    try { ss.resume(); ss.speak(u); } catch (e) { safeAt = 0; hideAt = now + holdMs(item.text); }
  }

  function pump() {
    if (current || paused) return;
    const item = q.shift();
    if (item) speak(item);
  }

  function mkItem(obj, text, opt, dlg) {
    return { obj: obj, text: String(text), pitch: opt && opt.pitch, rate: opt && opt.rate, dy: opt && opt.dy, dlg: dlg || 0, shown: 0, u: null, cut: false,
      voice: opt && opt.voice, delay: (opt && opt.delay) || 0, hold: (opt && opt.hold) || 0, onStart: opt && opt.onStart, hud: !!(opt && opt.hud), goAt: 0 };
  }

  // obj : Object3D (ou {x, y, z} en coordonnées monde) ; opt : { force, cooldown, pitch, rate, dy }
  function say(obj, text, opt) {
    opt = opt || {};
    if (!obj || !text) return false;
    const now = performance.now();
    if (!opt.force && now < (cool.get(obj) || 0)) return false;
    if (q.length >= MAXQ && !opt.force) return false;
    cool.set(obj, now + (opt.cooldown || COOL));
    q.push(mkItem(obj, text, opt, 0));
    pump();
    return true;
  }

  // lines : [{ who, text, pitch, rate, dy }] dites à la suite ; refusé si quelqu'un parle déjà (sauf opt.force)
  function dialog(lines, opt) {
    if (!lines || !lines.length || paused) return 0;
    if ((current || q.length) && !(opt && opt.force)) return 0;
    const id = ++dlgSeq;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l && l.who && l.text) q.push(mkItem(l.who, l.text, l, id));
    }
    pump();
    return id;
  }

  // arrête un dialogue (id) ou tous (sans id) ; les phrases isolées restent
  function stopDialog(id) {
    for (let i = q.length - 1; i >= 0; i--) if (q[i].dlg && (!id || q[i].dlg === id)) q.splice(i, 1);
    if (current && current.dlg && (!id || current.dlg === id)) {
      current.cut = true;
      stopSpeech();
      finish();
    }
  }

  function talking(obj) {
    return !!(current && current.obj === obj);
  }

  // position écran de la réplique (false si hors champ)
  function place(i, item, camera) {
    const w = item.obj;
    if (w.isObject3D) {
      const node = anchorOf(w);
      if (!node || !node.getWorldPosition) return false;
      node.getWorldPosition(_v);
      _v.y += item.dy != null ? item.dy : 0.55;
    } else if (typeof w.x === 'number') {
      _v.set(w.x, w.y + (item.dy || 0), w.z);
    } else return false;
    _v.project(camera);
    if (_v.z < -1 || _v.z > 1) return false;
    const b = B[i];
    const W = window.innerWidth;
    const hw = b.w * 0.5 + 6;
    b.x = Math.max(hw, Math.min(W - hw, (_v.x * 0.5 + 0.5) * W));
    b.y = Math.max(b.h * 1.18 + 4, (-_v.y * 0.5 + 0.5) * window.innerHeight);
    return true;
  }

  function update(camera) {
    if (!current) return;
    if (paused) { reset(); return; }
    const now = performance.now();
    if (current.goAt && now >= current.goAt) utter(current);
    if ((hideAt && now > hideAt) || (safeAt && now > safeAt)) {
      finish();
      if (!current) return; // sinon la réplique suivante est placée tout de suite (pas d'image à l'ancienne place)
    }
    if (!camera || !camera.matrixWorldInverse) { hide(); return; }
    if (camera.updateMatrixWorld) camera.updateMatrixWorld();
    const a = el(0);
    const okA = place(0, current, camera);
    const okB = !!(prev && B[1] && place(1, prev, camera));
    const b = B[1];
    if (okA && current.hud) keepFree(a);
    if (okB && prev.hud) keepFree(b);
    // la bulle précédente chevauche la nouvelle, ou cache celui qui parle (juste sous la pointe) :
    // on la pousse sur le côté (le sien), sinon au-dessus
    if (okA && okB) {
      const hx = (a.w + b.w) * 0.5;
      const top = b.y - b.h * 1.18, bot = b.y - b.h * 0.18;
      const overlap = Math.abs(a.x - b.x) < hx && Math.abs(a.y - a.h * 0.68 - (b.y - b.h * 0.68)) < (a.h + b.h) * 0.5;
      const hides = Math.abs(a.x - b.x) < b.w * 0.5 + 24 && a.y + 60 > top && a.y < bot;
      if (overlap || hides) {
        const W = window.innerWidth, s = b.x >= a.x ? 1 : -1;
        let x = a.x + s * (hx + 8);
        if (x - b.w * 0.5 < 6 || x + b.w * 0.5 > W - 6) x = a.x - s * (hx + 8);
        if (x - b.w * 0.5 >= 6 && x + b.w * 0.5 <= W - 6) b.x = x;
        else b.y = a.y - a.h * 1.18 + b.h * 0.18 - 4;
      }
    }
    if (okA) dodge(a);
    if (okB) dodge(b);
    a.root.style.display = okA ? 'block' : 'none';
    if (okA) { a.root.style.left = a.x + 'px'; a.root.style.top = a.y + 'px'; }
    if (b && prev) {
      b.root.style.display = okB ? 'block' : 'none';
      if (okB) { b.root.style.left = b.x + 'px'; b.root.style.top = b.y + 'px'; }
    }
  }

  function setMuted(m) {
    muted = !!m;
    if (muted && current) {
      // la réplique en cours finit en bulle seule (le reste du dialogue aussi)
      current.cut = true;
      stopSpeech();
      current.goAt = 0;
      safeAt = 0;
      hideAt = Math.max(performance.now() + 900, current.shown + holdMs(current.text));
    }
  }
  function setPaused(p) {
    paused = !!p;
    if (paused) { stopSpeech(); q.length = 0; current = null; prev = null; hide(); }
    else pump();
  }
  function unlock() {
    if (unlocked) return;
    unlocked = true;
    const ss = window.speechSynthesis;
    if (!ss) return;
    try {
      pickVoice();
      ss.resume();
      const u = new SpeechSynthesisUtterance(' ');
      u.lang = 'fr-FR';
      u.volume = 0.01;
      u.rate = 1;
      u.pitch = PITCH;
      if (voice) u.voice = voice;
      ss.speak(u);
    } catch (e) {}
  }
  function reset() {
    stopSpeech();
    q.length = 0;
    current = null;
    prev = null;
    hide();
  }

  if (window.speechSynthesis) {
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', () => { named.clear(); pickVoice(); });
  }

  TT.Talk = {
    say: say,
    dialog: dialog,
    stopDialog: stopDialog,
    update: update,
    setMuted: setMuted,
    setPaused: setPaused,
    unlock: unlock,
    talking: talking,
    speaker: () => (current ? current.obj : null),
    ready: (obj) => !obj || performance.now() >= (cool.get(obj) || 0),
    busy: () => !!current || q.length > 0,
    dialogOn: () => (current && current.dlg) || (q.length && q[0].dlg) || 0,
    voiceOn: () => voiceOn() && !!window.speechSynthesis,
    reset: reset,
  };
})();
