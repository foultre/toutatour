// TOUTATOUR — paroles des créatures (niveau 8). Bulle BD + synthèse fr-FR.
// Une seule voix à la fois, une phrase toutes les ~8 s par créature.
// Sans speechSynthesis, ou son coupé : la bulle seule. iOS : unlock() au premier geste.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});
  const COOL = 8000;
  const MAXQ = 3;
  const PITCH = 1.65;

  const cool = new WeakMap();
  const q = [];
  let current = null;
  let bubble = null;
  let bubbleTxt = null;
  let hideAt = 0;
  let muted = false;
  let paused = false;
  let voice = null;
  let voiceReady = false;
  let unlocked = false;
  const _v = new THREE.Vector3();

  function el() {
    if (bubble) return bubble;
    bubble = document.createElement('div');
    bubble.id = 'tt-talk';
    bubble.setAttribute('aria-live', 'polite');
    bubble.style.cssText = 'position:fixed;z-index:16;pointer-events:none;display:none;transform:translate(-50%,-118%);max-width:min(320px,78vw);';
    const b = document.createElement('div');
    b.style.cssText = 'background:#fffaf0;color:#1d1a2e;border:4px solid #1d1a2e;border-radius:18px;padding:8px 14px 10px;font:800 22px/1.2 Nunito,system-ui,sans-serif;text-align:center;box-shadow:4px 5px 0 #1d1a2e;';
    const tail = document.createElement('div');
    tail.style.cssText = 'width:16px;height:16px;background:#fffaf0;border-right:4px solid #1d1a2e;border-bottom:4px solid #1d1a2e;transform:translate(-50%,-6px) rotate(45deg);margin:0 auto -8px;';
    bubble.appendChild(b);
    bubble.appendChild(tail);
    bubbleTxt = b;
    if (document.body) document.body.appendChild(bubble);
    return bubble;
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
    voiceReady = true;
    return best;
  }

  function voiceOn() {
    if (muted || paused) return false;
    try { if (TT.Audio && TT.Audio.muted) return false; } catch (e) {}
    return true;
  }

  function stopSpeech() {
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (e) {}
  }

  function hide() {
    if (bubble) bubble.style.display = 'none';
    hideAt = 0;
  }

  function show(text) {
    const b = el();
    bubbleTxt.textContent = text;
    b.style.display = 'block';
  }

  function finish() {
    current = null;
    hide();
    pump();
  }

  function speak(item) {
    current = item;
    item.shown = performance.now();
    show(item.text);
    const ss = window.speechSynthesis;
    if (!voiceOn() || !ss || typeof ss.speak !== 'function') {
      hideAt = item.shown + 2400;
      return;
    }
    if (!voiceReady) pickVoice();
    let u;
    try { u = new SpeechSynthesisUtterance(item.text); } catch (e) { hideAt = item.shown + 2400; return; }
    u.lang = 'fr-FR';
    u.pitch = PITCH;
    u.rate = 1;
    u.volume = 1;
    if (voice) u.voice = voice;
    // la bulle reste lisible même si la synthèse finit tout de suite (Chrome headless, pas de voix)
    u.onend = u.onerror = () => {
      if (current !== item) return;
      const left = 2400 - (performance.now() - item.shown);
      if (left > 50) hideAt = performance.now() + left;
      else finish();
    };
    hideAt = 0;
    try { ss.resume(); ss.speak(u); } catch (e) { hideAt = item.shown + 2400; }
  }

  function pump() {
    if (current || paused) return;
    const item = q.shift();
    if (item) speak(item);
  }

  function say(obj, text, opt) {
    opt = opt || {};
    if (!obj || !text) return false;
    const now = performance.now();
    if (!opt.force && now < (cool.get(obj) || 0)) return false;
    if (q.length >= MAXQ && !opt.force) return false;
    cool.set(obj, now + (opt.cooldown || COOL));
    q.push({ obj: obj, text: String(text) });
    pump();
    return true;
  }

  function talking(obj) {
    return !!(current && current.obj === obj);
  }

  function update(camera) {
    if (!current) return;
    if (paused || muted) { stopSpeech(); finish(); return; }
    if (hideAt && performance.now() > hideAt) { finish(); return; }
    const node = anchorOf(current.obj);
    if (!node || !camera || !camera.matrixWorldInverse || !node.getWorldPosition) { hide(); return; }
    node.getWorldPosition(_v);
    _v.y += 0.55;
    if (camera.updateMatrixWorld) camera.updateMatrixWorld();
    _v.project(camera);
    if (_v.z < -1 || _v.z > 1) { if (bubble) bubble.style.display = 'none'; return; }
    const x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    const b = el();
    b.style.display = 'block';
    b.style.left = x + 'px';
    b.style.top = y + 'px';
  }

  function setMuted(m) {
    muted = !!m;
    if (muted) { stopSpeech(); q.length = 0; finish(); }
  }
  function setPaused(p) {
    paused = !!p;
    if (paused) { stopSpeech(); q.length = 0; current = null; hide(); }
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
      const u = new SpeechSynthesisUtterance('\u00a0');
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
    hide();
  }

  if (window.speechSynthesis) {
    pickVoice();
    window.speechSynthesis.addEventListener('voiceschanged', pickVoice);
  }

  TT.Talk = {
    say: say,
    update: update,
    setMuted: setMuted,
    setPaused: setPaused,
    unlock: unlock,
    talking: talking,
    speaker: () => (current ? current.obj : null),
    ready: (obj) => !obj || performance.now() >= (cool.get(obj) || 0),
    reset: reset,
  };
})();
