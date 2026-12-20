// TOUTATOUR — overlay HTML/CSS : titre, sélection du pilote, HUD de course, contrôles tactiles, résultats.
// Style BD « Les Légendaires » : cases cernées d'encre, titre doré, enseigne de fête foraine, afficheur 7 segments.
(function () {
  'use strict';
  const TT = (window.TT = window.TT || {});

  // ---------------------------------------------------------------- utilitaires
  const hex = (n) => '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');
  const toCss = (c) => (typeof c === 'number' ? hex(c) : typeof c === 'string' && c ? c : '#888888');
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const P = TT.PALETTE || {};
  const COL = {
    ink: hex(P.ink || 0x1d1a2e),
    gold: hex(P.gold || 0xf6c744),
    red: hex(P.castleRoof || 0xe25b4a),
    turq: hex(P.skyTop || 0x2fb8d6),
    green: hex(P.leaf || 0x3fbf6a),
    peach: hex(P.horizon || 0xffd9b8),
  };

  function h(tag, cls, kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (kids != null) add(e, kids);
    return e;
  }
  function add(e, k) {
    if (Array.isArray(k)) k.forEach((x) => add(e, x));
    else if (k == null || k === false) return;
    else if (typeof k === 'string' || typeof k === 'number') e.appendChild(document.createTextNode(String(k)));
    else e.appendChild(k);
  }
  const sfx = (name, v) => {
    try {
      if (TT.Audio && typeof TT.Audio.sfx === 'function') TT.Audio.sfx(name, v);
    } catch (e) {}
  };
  const store = {
    get: (k, d) => (TT.store ? TT.store.get(k, d) : d),
    set: (k, v) => TT.store && TT.store.set(k, v),
  };
  const reduceMotion = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  };

  // Temps -> "MM:SS.d" (afficheur 7 segments)
  function fmtTime(t) {
    if (t == null || !isFinite(t)) return '--:--.-';
    t = clamp(t, 0, 99 * 60 + 59.9);
    const tenth = Math.floor(t * 10 + 1e-6);
    const m = Math.floor(tenth / 600);
    const s = Math.floor((tenth % 600) / 10);
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s + '.' + (tenth % 10);
  }

  // Ombre de texte « contour encré » façon BD
  function outline(r, col, drop) {
    const out = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      out.push(`${(Math.cos(a) * r).toFixed(1)}px ${(Math.sin(a) * r).toFixed(1)}px 0 ${col}`);
    }
    if (drop) {
      for (let k = 1; k <= drop; k += 1) out.push(`0 ${r + k}px 0 ${col}`);
      out.push(`${r}px ${r + drop}px 0 ${col}`, `${-r}px ${r + drop}px 0 ${col}`);
    }
    return out.join(',');
  }

  // ---------------------------------------------------------------- icônes (SVG inline)
  const ICON = {
    sound:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<g class="w" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M15.5 8.6a5 5 0 0 1 0 6.8"/><path d="M18.2 5.8a9 9 0 0 1 0 12.4"/></g>' +
      '<g class="x" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M16 9l6 6M22 9l-6 6"/></g></svg>',
    pause:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" fill="currentColor"/><rect x="14" y="4" width="5" height="16" rx="1.5" fill="currentColor"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 1.5 4 14h6.2l-1.7 8.5L20 9.5h-6.4z" fill="#ffe14d" stroke="#1d1a2e" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    fin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19c6-.5 8-4 9-8.5C12.8 7 14.5 4.5 17 2.5c-.8 5.5.4 11 4.2 16.5z" fill="#fff" stroke="#1d1a2e" stroke-width="1.8" stroke-linejoin="round"/><path d="M2 21.5c2-1.6 3.6-1.6 5.5 0s3.6 1.6 5.5 0 3.6-1.6 5.5 0 3.6 1.6 4.5 0" fill="none" stroke="#1d1a2e" stroke-width="1.8" stroke-linecap="round"/></svg>',
    star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l3 6.8 7.4.7-5.6 4.9 1.7 7.3L12 17.9 5.5 21.7l1.7-7.3L1.6 9.5 9 8.8z" fill="#ffe14d" stroke="#1d1a2e" stroke-width="1.8" stroke-linejoin="round"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#fff" stroke="#1d1a2e" stroke-width="2"/><path d="M12 7v6" stroke="#1d1a2e" stroke-width="3" stroke-linecap="round"/><circle cx="12" cy="17" r="1.8" fill="#1d1a2e"/></svg>',
    crown:
      '<svg viewBox="0 0 32 24" aria-hidden="true"><path d="M3 7l6 6 7-10 7 10 6-6-2.5 15h-21z" fill="#f6c744" stroke="#1d1a2e" stroke-width="2.4" stroke-linejoin="round"/><circle cx="3" cy="7" r="2" fill="#f6c744" stroke="#1d1a2e" stroke-width="1.6"/><circle cx="29" cy="7" r="2" fill="#f6c744" stroke="#1d1a2e" stroke-width="1.6"/><circle cx="16" cy="3" r="2" fill="#f6c744" stroke="#1d1a2e" stroke-width="1.6"/></svg>',
    left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3 6 12l11 9z" fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>',
    right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3l11 9-11 9z" fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>',
    flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 22V3" stroke="#1d1a2e" stroke-width="2.6" stroke-linecap="round"/><path d="M5 4h14l-3 4.5 3 4.5H5z" fill="#fff" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/><path d="M5 4h4v4.5H5zM13 8.5h4V13h-4z" fill="#1d1a2e"/></svg>',
    auto: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 17a8 8 0 1 1 14 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M12 14l4-5" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="15" r="2" fill="currentColor"/></svg>',
  };
  ICON.missile =
    '<svg viewBox="0 0 32 32" aria-hidden="true"><g transform="rotate(45 16 16)"><path d="M12 19 5 28l7-2zM20 19l7 9-7-2z" fill="#2fb8d6" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/><path d="M13 25q3 9 6 0z" fill="#ffd23f" stroke="#1d1a2e" stroke-width="1.8" stroke-linejoin="round"/><rect x="11.5" y="6" width="9" height="20" rx="4.5" fill="#fff" stroke="#1d1a2e" stroke-width="2"/><path d="M11.5 10Q16 -2 20.5 10z" fill="#e25b4a" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/><circle cx="16" cy="16" r="2.8" fill="#7ff0e6" stroke="#1d1a2e" stroke-width="1.6"/></g></svg>';
  ICON.mushroom =
    '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 16h12v7a6 6 0 0 1-12 0z" fill="#fff3e0" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/><path d="M2.5 17C2.5 8 8.5 3 16 3s13.5 5 13.5 14z" fill="#e25b4a" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/><circle cx="10" cy="11" r="2.8" fill="#fff"/><circle cx="21" cy="9" r="2.3" fill="#fff"/><circle cx="17" cy="14" r="1.8" fill="#fff"/><circle cx="14" cy="22" r="1" fill="#1d1a2e"/><circle cx="18.5" cy="22" r="1" fill="#1d1a2e"/></svg>';
  ICON.lock =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="#1d1a2e" stroke-width="2.6" stroke-linecap="round"/><rect x="4.5" y="10.5" width="15" height="11" rx="3" fill="#f6c744" stroke="#1d1a2e" stroke-width="2"/><circle cx="12" cy="15.5" r="1.8" fill="#1d1a2e"/><path d="M12 16v2.6" stroke="#1d1a2e" stroke-width="1.8" stroke-linecap="round"/></svg>';
  ICON.gate =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="4.5" height="17" rx="2" fill="#ff8f3a" stroke="#1d1a2e" stroke-width="2"/><rect x="17" y="4" width="4.5" height="17" rx="2" fill="#ff8f3a" stroke="#1d1a2e" stroke-width="2"/><path d="M5.5 5Q12 9 18.5 5v5Q12 14 5.5 10z" fill="#fff3e0" stroke="#1d1a2e" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  ICON.arrow =
    '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 4 56 32H40v26H24V32H8z" fill="#ff7e68" stroke="#1d1a2e" stroke-width="4.5" stroke-linejoin="round"/></svg>';
  ICON.compass =
    '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" fill="#fff8ec" stroke="#1d1a2e" stroke-width="4"/><path d="M32 8 49 38H38v16H26V38H15z" style="fill:var(--pc,#ff7e68)" stroke="#1d1a2e" stroke-width="4" stroke-linejoin="round"/></svg>';
  ICON.swim = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="17" cy="6.5" r="2.4" fill="currentColor"/><path d="M4 12.5l5-3.2 3.2 2.4 3.5-2.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M2 17.5q2.5-2 5 0t5 0 5 0 5 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
  ICON.board = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V7M7 11.5L12 6.5l5 5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 20.5q2.2-1.6 4.5 0t4.5 0 4.5 0 4.5 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  ICON.back = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5L4 10l5 5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 10H14a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
  ICON.skip = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4l9 8-9 8zM15 4h4v16h-4z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  ICON.fs =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><g class="in" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></g><g class="out" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></g></svg>';
  const icon = (name, cls) => {
    const s = h('span', 'tt-ic' + (cls ? ' ' + cls : ''));
    s.innerHTML = ICON[name] || '';
    return s;
  };

  // ---------------------------------------------------------------- CSS
  function buildCSS() {
    const olTitle = outline(4, 'var(--ink)', 7);
    const olMid = outline(3, 'var(--ink)', 3);
    const olSm = outline(2, 'var(--ink)', 2);
    return `
#tt-ui{position:fixed;left:0;top:0;right:0;bottom:0;z-index:20;pointer-events:none;overflow:hidden;
 --sat:env(safe-area-inset-top,0px);--sar:env(safe-area-inset-right,0px);--sab:env(safe-area-inset-bottom,0px);--sal:env(safe-area-inset-left,0px);
 --ink:${COL.ink};--gold:${COL.gold};--cream:#fff3e0;--peach:${COL.peach};--red:${COL.red};--turq:${COL.turq};--green:${COL.green};--paper:#fbf1dc;
 --ol-title:${olTitle};--ol-mid:${olMid};--ol-sm:${olSm};
 --mmw:230px;--mmh:170px;--rh:29px;--rf:15px;--dh:54px;--dh2:32px;--sp:132px;--tb:88px;--gb:112px;
 font-family:'Baloo 2','Trebuchet MS','Arial Rounded MT Bold',system-ui,-apple-system,'Segoe UI',sans-serif;font-weight:600;color:var(--ink);
 -webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;line-height:1.1;
 -webkit-text-size-adjust:100%;text-size-adjust:100%}
#tt-ui *,#tt-ui *::before,#tt-ui *::after{box-sizing:border-box}
#tt-ui button{font-family:inherit;color:inherit;margin:0}
#tt-ui svg{display:block}
.tt-ic{display:inline-flex;width:1em;height:1em}.tt-ic svg{width:100%;height:100%}

/* ---- écrans et transitions ---- */
.tt-screen{position:absolute;left:0;top:0;right:0;bottom:0;opacity:0;visibility:hidden;pointer-events:none;
 transform:translateY(16px) scale(.985);transition:opacity .28s ease,transform .28s ease,visibility 0s linear .28s}
.tt-screen.active{opacity:1;visibility:visible;transform:none;transition:opacity .28s ease,transform .28s ease,visibility 0s}
.tt-screen.tt-modal.active{pointer-events:auto}
.tt-screen.scroll{overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
#tt-race{transform:none}

/* ---- boutons ---- */
.tt-btn{-webkit-appearance:none;appearance:none;position:relative;display:inline-flex;align-items:center;justify-content:center;gap:.4em;
 min-height:60px;padding:4px 30px 8px;font-weight:800;font-size:clamp(20px,5.4vw,28px);letter-spacing:.03em;white-space:nowrap;
 background:linear-gradient(#ffe88f,var(--gold) 55%,#eaa92c);border:4px solid var(--ink);border-radius:20px;
 box-shadow:0 6px 0 var(--ink),0 12px 16px rgba(29,26,46,.3);text-shadow:0 2px 0 rgba(255,255,255,.5);cursor:pointer;pointer-events:auto;
 transition:transform .08s,box-shadow .08s,filter .15s;touch-action:manipulation}
.tt-btn:hover{filter:brightness(1.07)}
.tt-btn:active,.tt-btn.pressed{transform:translateY(5px);box-shadow:0 1px 0 var(--ink),0 3px 5px rgba(29,26,46,.3);filter:none}
.tt-btn.green{background:linear-gradient(#a6f6b6,#4fd079 55%,#2f9f58)}
.tt-btn.coral{background:linear-gradient(#ffb09f,#ff7e68 55%,#e5604a)}
.tt-btn.cream{background:linear-gradient(#fffaf0,#ffe5c2 70%,#f6cfa0)}
.tt-btn.big{min-height:76px;padding:6px 52px 10px;font-size:clamp(28px,8vw,42px);border-radius:26px;box-shadow:0 8px 0 var(--ink),0 16px 20px rgba(29,26,46,.3)}
.tt-btn.big:active,.tt-btn.big.pressed{transform:translateY(7px);box-shadow:0 1px 0 var(--ink)}
.tt-ring:focus-visible,.tt-btn:focus-visible,.tt-chip:focus-visible,.tt-mini:focus-visible,.tt-card:focus-visible{
 outline:none;box-shadow:0 6px 0 var(--ink),0 0 0 4px #fff,0 0 0 8px var(--ink)}
.tt-chip{-webkit-appearance:none;appearance:none;display:inline-flex;align-items:center;gap:8px;min-height:46px;padding:2px 16px 4px;font-weight:800;font-size:17px;
 background:var(--cream);border:3px solid var(--ink);border-radius:999px;box-shadow:0 4px 0 var(--ink);cursor:pointer;pointer-events:auto;transition:transform .08s,box-shadow .08s,background .15s}
.tt-chip:active{transform:translateY(3px);box-shadow:0 1px 0 var(--ink)}
.tt-chip .tt-ic{font-size:22px}
.tt-chip[aria-pressed="true"]{background:var(--gold)}
.tt-chip .state{display:inline-block;min-width:2.4em;text-align:center;padding:0 6px;border-radius:99px;background:var(--ink);color:var(--cream);font-size:13px;line-height:20px}
.tt-snd .x{display:none}.tt-snd.muted .w{display:none}.tt-snd.muted .x{display:block}
.tt-mini{-webkit-appearance:none;appearance:none;display:flex;align-items:center;justify-content:center;width:46px;height:46px;padding:0;font-size:24px;font-weight:800;
 background:var(--cream);border:3px solid var(--ink);border-radius:50%;box-shadow:0 4px 0 var(--ink);cursor:pointer;pointer-events:auto;opacity:.92;transition:transform .08s,box-shadow .08s,background .15s;touch-action:manipulation}
.tt-mini:active{transform:translateY(3px);box-shadow:0 1px 0 var(--ink)}
.tt-mini[aria-pressed="true"]{background:var(--gold)}
.tt-mini .tt-ic{font-size:24px}
.tt-mini.txt{font-size:11px;letter-spacing:.02em;line-height:1}

/* ---- enseigne à ampoules ---- */
.tt-mq{--b:13px;position:relative;display:inline-flex;flex-direction:column;gap:3px;padding:5px;background:linear-gradient(#ffeccd,#ffd7a8);
 border:4px solid var(--ink);border-radius:18px;box-shadow:5px 7px 0 var(--ink),0 14px 26px rgba(29,26,46,.28)}
.tt-mq-row{display:flex;justify-content:space-between;height:var(--b)}
.tt-mq-mid{display:flex;gap:3px;align-items:stretch}
.tt-mq-col{display:flex;flex-direction:column;justify-content:space-around;width:var(--b)}
.tt-mq-in{flex:1;display:flex;align-items:center;justify-content:center;border:3px solid var(--ink);border-radius:10px;
 background:radial-gradient(ellipse at 50% 20%,#7d3e9c,#4a2468 55%,#2f1747);box-shadow:inset 0 0 0 2px rgba(255,255,255,.12)}
.tt-bulb{display:block;width:var(--b);height:var(--b);border:2px solid var(--ink);border-radius:3px;background:#a58a52;
 animation:tt-chase 1.2s step-end infinite;animation-delay:calc(var(--i) * -.4s)}
@keyframes tt-chase{0%{background:#fff8c2;box-shadow:0 0 8px 2px #ffe14d,0 0 0 1px #fff}33.33%{background:#c4a15a;box-shadow:none}100%{background:#c4a15a;box-shadow:none}}
.tt-logo{display:block;margin:0;font-family:'Cinzel Decorative','Uncial Antiqua','Palatino Linotype','Book Antiqua',Georgia,serif;font-weight:900;color:var(--gold);
 text-shadow:var(--ol-title);letter-spacing:.02em;white-space:nowrap;line-height:1}
.tt-mq.big .tt-logo{font-size:clamp(28px,8.6vw,92px);padding:.26em .42em .34em}
.tt-mq.big{--b:15px}
.tt-mq.small{--b:7px;padding:3px;gap:2px;border-width:3px;border-radius:12px;box-shadow:3px 4px 0 var(--ink)}
.tt-mq.small .tt-bulb{border-width:1.5px;border-radius:2px}
.tt-mq.small .tt-mq-in{border-width:2px;border-radius:7px}
.tt-mq.small .tt-logo{font-size:clamp(15px,1.7vw,22px);padding:.2em .5em .24em;text-shadow:var(--ol-sm)}
.tt-mq.small .tt-mq-row,.tt-mq.small .tt-mq-col{--b:7px}

/* ---- titre ---- */
#tt-title{background:radial-gradient(ellipse at 50% 30%,rgba(255,243,196,.22),rgba(47,184,214,.12) 55%,rgba(29,26,46,.28)),linear-gradient(rgba(47,184,214,.08),rgba(255,160,140,.28))}
.tt-title-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(12px,3vh,26px);
 padding:calc(var(--sat) + 18px) calc(var(--sar) + 14px) calc(var(--sab) + 18px) calc(var(--sal) + 14px)}
.tt-title-wrap .tt-mq{max-width:100%;animation:tt-float 4.5s ease-in-out infinite}
@keyframes tt-float{0%,100%{transform:translateY(0) rotate(-1deg)}50%{transform:translateY(-7px) rotate(1deg)}}
.tt-sub{margin:0;font-weight:800;font-size:clamp(22px,5.4vw,40px);color:#fff8e7;text-shadow:var(--ol-mid);letter-spacing:.02em;text-align:center}
.tt-title-wrap .tt-play{animation:tt-pulse 1.6s ease-in-out infinite}
@keyframes tt-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}
.tt-title-wrap .tt-play:active{animation:none}
.tt-tools{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}
.tt-help{max-width:min(92vw,520px);padding:10px 16px 12px;background:rgba(255,243,224,.93);border:3px solid var(--ink);border-radius:14px;box-shadow:4px 5px 0 var(--ink);
 font-size:16px;text-align:center;font-weight:600}
.tt-help b{font-weight:800}
.tt-help .hl{display:block;margin:0 0 4px;font-weight:800;font-size:13px;letter-spacing:.12em;text-transform:uppercase;opacity:.75}
.tt-help .line{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 10px;margin:3px 0}
kbd.tt-key{display:inline-flex;align-items:center;justify-content:center;min-width:32px;height:32px;padding:0 6px;font:800 16px/1 inherit;font-family:inherit;color:var(--ink);
 background:#fff;border:2.5px solid var(--ink);border-radius:8px;box-shadow:0 3px 0 var(--ink)}

/* ---- sélection du pilote ---- */
#tt-select{background:linear-gradient(rgba(47,184,214,.18),rgba(255,190,160,.42))}
.tt-sel-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;gap:clamp(10px,2.4vh,20px);
 padding:calc(var(--sat) + 16px) calc(var(--sar) + 14px) 0 calc(var(--sal) + 14px)}
.tt-h2{margin:0;text-align:center;font-weight:800;font-size:clamp(28px,6.4vw,50px);color:var(--gold);text-shadow:var(--ol-mid);letter-spacing:.02em}
.tt-grid{width:100%;max-width:880px;display:grid;grid-template-columns:repeat(3,1fr);gap:clamp(12px,2vw,22px);padding:8px 8px 6px}
.tt-card{-webkit-appearance:none;appearance:none;position:relative;display:flex;flex-direction:column;align-items:center;gap:4px;
 padding:12px 8px 12px;text-align:center;cursor:pointer;pointer-events:auto;overflow:visible;--cc:#999;
 background:linear-gradient(#fffaf0,var(--cream));border:3px solid var(--ink);border-radius:18px;box-shadow:4px 5px 0 var(--ink);
 transition:transform .22s cubic-bezier(.3,1.7,.5,1),box-shadow .2s,background .2s;touch-action:manipulation}
.tt-card::before{content:"";position:absolute;left:10px;right:10px;top:7px;height:7px;border-radius:4px;background:var(--cc);border:2px solid var(--ink)}
.tt-card:hover{transform:translateY(-3px)}
.tt-card.sel{z-index:2;transform:scale(1.08);background:linear-gradient(#fffbe6,#ffe9a6);box-shadow:0 0 0 4px var(--gold),0 0 0 7px var(--ink),6px 10px 0 5px rgba(29,26,46,.35)}
.tt-card.sel::after{content:"";position:absolute;right:-14px;top:-16px;width:34px;height:34px;transform:rotate(14deg);
 background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M12 2l3 6.8 7.4.7-5.6 4.9 1.7 7.3L12 17.9 5.5 21.7l1.7-7.3L1.6 9.5 9 8.8z' fill='%23f6c744' stroke='%231d1a2e' stroke-width='1.8' stroke-linejoin='round'/></svg>") center/contain no-repeat}
.tt-screen.active .tt-card{animation:tt-cardin .5s cubic-bezier(.3,1.5,.5,1) backwards;animation-delay:calc(var(--i) * 65ms)}
@keyframes tt-cardin{from{opacity:0;transform:translateY(26px) scale(.8) rotate(-3deg)}}
.tt-pt{position:relative;flex:none;width:clamp(64px,13vw,104px);aspect-ratio:1;margin-top:8px;border-radius:50%;overflow:hidden;border:3px solid var(--ink);
 background:radial-gradient(circle at 50% 30%,#fff,var(--cc) 82%);display:flex;align-items:center;justify-content:center}
.tt-pt img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;-webkit-user-drag:none}
.tt-pt .ini{font-weight:800;font-size:clamp(30px,6vw,52px);color:#fff;text-shadow:var(--ol-sm);line-height:1;padding-bottom:.08em}
.tt-pt.has-img .ini{display:none}
.tt-card .nm{font-weight:800;font-size:clamp(22px,4.6vw,30px);margin-top:2px}
.tt-card .tg{font-size:clamp(12px,2.6vw,14.5px);font-weight:600;line-height:1.15;opacity:.82;max-width:15em}
.tt-sel-foot{position:sticky;z-index:5;bottom:0;width:100%;display:flex;justify-content:center;padding:14px 0 calc(var(--sab) + 14px);margin-top:auto;pointer-events:none;}
.tt-sel-foot .tt-btn{pointer-events:auto}

/* ---- HUD ---- */
.tt-hud-mq{position:absolute;left:0;right:0;top:calc(var(--sat) + 28px);display:flex;justify-content:center;pointer-events:none}
#tt-race{pointer-events:none}
.tt-prog{position:absolute;top:calc(var(--sat) + 6px);left:calc(var(--sal) + 10px);right:calc(var(--sar) + 42px);height:15px;border:3px solid var(--ink);border-radius:9px;
 background:rgba(255,243,224,.82);box-shadow:0 3px 0 rgba(29,26,46,.55)}
.tt-prog-in{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:6px;overflow:hidden}
.tt-prog-fill{height:100%;width:100%;transform-origin:left center;transform:scaleX(0);background:repeating-linear-gradient(-45deg,var(--gold) 0 9px,#f0a830 9px 18px)}
.tt-prog-flag{position:absolute;right:-34px;top:-7px;width:28px;height:28px}
.tt-prog-mark{position:absolute;top:50%;left:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:3px solid var(--ink);background:var(--pc,var(--gold));box-shadow:0 2px 0 var(--ink)}
.tt-timebox{position:absolute;top:calc(var(--sat) + 30px);left:calc(var(--sal) + 10px);display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.tt-tp{display:flex;align-items:center;gap:12px;padding:6px 14px 6px 6px;background:linear-gradient(#fffaf0,var(--cream));border:3px solid var(--ink);border-radius:12px;box-shadow:4px 5px 0 var(--ink)}
.tt-tp .lbl{font-weight:800;font-size:22px;letter-spacing:.08em}
.tt-tp.rec{margin-left:20px;padding-right:12px}
.tt-tp.rec .lbl{font-size:14px}
.tt-lcd{--on:#ffe066;--off:rgba(255,255,255,.1);display:inline-flex;align-items:flex-end;gap:calc(var(--dh) * .07);padding:calc(var(--dh) * .15) calc(var(--dh) * .22) calc(var(--dh) * .15) calc(var(--dh) * .18);
 background:linear-gradient(#34274d,#241a3a);border:3px solid var(--ink);border-radius:8px;box-shadow:inset 0 0 0 2px rgba(255,255,255,.08)}
.tt-lcd.rec{--on:#7ff0e6}
.tt-lcd.small{--dh:var(--dh2)}
.tt-dgw{display:block;width:calc(var(--dh) * .56);height:var(--dh);transform:skewX(-7deg)}
.tt-dgw svg{width:100%;height:100%;overflow:visible}
.tt-dgw polygon{fill:var(--off)}.tt-dgw polygon.on{fill:var(--on)}
.tt-colon{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:calc(var(--dh) * .22);width:calc(var(--dh) * .16);height:var(--dh);transform:skewX(-7deg)}
.tt-colon i,.tt-ldot i{display:block;width:calc(var(--dh) * .1);height:calc(var(--dh) * .1);background:var(--on)}
.tt-ldot{display:flex;align-items:flex-end;width:calc(var(--dh) * .13);height:var(--dh);padding-bottom:calc(var(--dh) * .04);transform:skewX(-7deg)}

.tt-right{position:absolute;top:calc(var(--sat) + 30px);right:calc(var(--sar) + 10px);display:flex;flex-direction:column;align-items:flex-end;gap:10px}
.tt-rank{width:clamp(146px,16vw,200px);background:rgba(255,243,224,.94);border:3px solid var(--ink);border-radius:12px;box-shadow:4px 5px 0 var(--ink);overflow:hidden}
.tt-rank-h{padding:2px 0 3px;text-align:center;font-weight:800;font-size:12px;letter-spacing:.16em;background:var(--ink);color:var(--gold)}
.tt-rank-h small{display:block;margin-top:1px;font-size:9.5px;letter-spacing:.04em;font-weight:600;color:#fff3e0;opacity:.85}
.tt-rank-list{position:relative;height:calc(var(--rh) * 6)}
.tt-row{position:absolute;left:0;right:0;top:0;height:var(--rh);display:flex;align-items:center;gap:6px;padding:0 7px;font-weight:800;font-size:var(--rf);white-space:nowrap;
 transition:transform .5s cubic-bezier(.3,1.35,.5,1),background .3s;border-bottom:2px dashed rgba(29,26,46,.18)}
.tt-row.noanim{transition:none}
.tt-row .n{flex:none;width:.9em;text-align:center;opacity:.65;font-size:.9em}
.tt-row .dot{flex:none;width:calc(var(--rf) - 1px);height:calc(var(--rf) - 1px);border-radius:50%;border:2.5px solid var(--ink);background:var(--c)}
.tt-row .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.tt-row .tag{display:none;flex:none;font-size:.68em;letter-spacing:.02em;padding:0 5px 1px;border-radius:99px;background:var(--green);border:2px solid var(--ink);line-height:1.25}
.tt-row.fin .tag{display:inline-block}
.tt-row.me{background:linear-gradient(90deg,#ffe88f,var(--gold));box-shadow:inset 0 0 0 2px var(--ink);z-index:1}
.tt-row.gain{animation:tt-gain .7s ease-out}
@keyframes tt-gain{0%{filter:brightness(1.6);}100%{filter:none}}
.tt-btns{display:flex;gap:10px}

.tt-mm{position:absolute;left:calc(var(--sal) + 12px);bottom:calc(var(--sab) + 12px);line-height:0;background:var(--paper);border:3px solid var(--ink);border-radius:10px;box-shadow:4px 5px 0 var(--ink);overflow:hidden}
.tt-mm canvas{display:block}
.tt-mm.empty{display:none}
.tt-timebox .tt-mm{position:relative;left:auto;bottom:auto;margin-top:2px}

.tt-speedo{position:absolute;left:50%;bottom:calc(var(--sab) + 12px);width:var(--sp);height:var(--sp);margin-left:calc(var(--sp) / -2)}
.tt-speedo>svg{position:absolute;left:0;top:0;width:100%;height:100%;filter:drop-shadow(3px 4px 0 var(--ink))}
.tt-speedo .val{transition:stroke .2s}
.tt-sp-c{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding-top:4%}
.tt-sp-n{font-weight:800;font-size:calc(var(--sp) * .33);line-height:.9;font-variant-numeric:tabular-nums}
.tt-sp-u{font-weight:800;font-size:calc(var(--sp) * .12);letter-spacing:.08em;opacity:.7}
.tt-boost{position:absolute;left:50%;bottom:calc(100% + 8px);transform:translateX(-50%) scale(.2);opacity:0;white-space:nowrap;pointer-events:none;
 display:flex;flex-direction:column;align-items:center;gap:3px;padding:3px 14px 5px;background:linear-gradient(#fff08a,#ffc83a);border:3.5px solid var(--ink);border-radius:999px;
 box-shadow:0 4px 0 var(--ink);font-weight:800;font-size:19px;letter-spacing:.06em;transition:opacity .18s,transform .25s cubic-bezier(.3,1.8,.5,1)}
.tt-boost.on{opacity:1;transform:translateX(-50%) scale(1);animation:tt-boostp .5s ease-in-out infinite alternate}
@keyframes tt-boostp{from{transform:translateX(-50%) scale(1) rotate(-1.5deg)}to{transform:translateX(-50%) scale(1.07) rotate(1.5deg)}}
.tt-boost .row{display:flex;align-items:center;gap:6px}.tt-boost .tt-ic{font-size:22px}
.tt-boost .bar{width:100%;height:6px;border-radius:3px;background:rgba(29,26,46,.25);overflow:hidden}
.tt-boost .bar i{display:block;height:100%;background:var(--ink);transform-origin:left;transform:scaleX(1)}

.tt-toasts{position:absolute;left:0;right:0;top:calc(var(--sat) + 25%);display:flex;flex-direction:column;align-items:center;gap:14px;pointer-events:none}
.tt-toast{position:relative;display:flex;align-items:center;gap:10px;max-width:92vw;padding:8px 22px 10px 14px;font-weight:800;font-size:clamp(20px,4.6vw,32px);letter-spacing:.03em;
 border:4px solid var(--ink);border-radius:26px;box-shadow:5px 6px 0 var(--ink);animation:tt-toast 1.8s ease-out both;transform-origin:50% 100%}
.tt-toast::after{content:"";position:absolute;left:28px;bottom:-15px;width:22px;height:22px;background:inherit;border-right:4px solid var(--ink);border-bottom:4px solid var(--ink);transform:skewX(-20deg) rotate(45deg) translate(0,-4px);border-radius:0 0 6px 0;z-index:-1}
.tt-toast .tt-ic{font-size:1.3em;flex:none}
.tt-toast .tm{font-size:1.25em;color:#fff;text-shadow:var(--ol-sm);margin-left:.1em}
.tt-toast.bonus{background:linear-gradient(#fff6a8,#ffd23f)}
.tt-toast.shark{background:linear-gradient(#ff9585,#e8453a);color:#fff;text-shadow:0 2px 0 rgba(29,26,46,.6)}
.tt-toast.shark .tm{color:#fff3a0}
.tt-toast.record{background:linear-gradient(#fff6a8,#f6c744 45%,#ff9fb0)}
.tt-toast.info{background:linear-gradient(#fffdf6,#ffe9cf)}
@keyframes tt-toast{0%{opacity:0;transform:scale(.25) rotate(-9deg)}12%{opacity:1;transform:scale(1.18) rotate(3deg)}22%{transform:scale(.97) rotate(-2deg)}30%{transform:scale(1) rotate(-1deg)}80%{opacity:1;transform:scale(1) rotate(-1deg)}100%{opacity:0;transform:translateY(-26px) scale(.92) rotate(-1deg)}}

.tt-count{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.tt-cw{position:relative;display:flex;align-items:center;justify-content:center;width:min(70vw,360px);height:min(70vw,360px);animation:tt-cd .95s cubic-bezier(.3,1.4,.5,1) both}
.tt-cw.go{width:min(96vw,640px);animation-duration:1.15s}
.tt-cw svg{position:absolute;left:-6%;top:-6%;width:112%;height:112%;filter:drop-shadow(5px 6px 0 rgba(29,26,46,.5))}
.tt-cn{position:relative;font-family:'Cinzel Decorative','Uncial Antiqua','Palatino Linotype',Georgia,serif;font-weight:900;font-size:min(36vw,210px);line-height:1;color:#fff8e7;text-shadow:${outline(5, 'var(--ink)', 8)}}
.tt-cw.go .tt-cn{font-size:min(15vw,112px);text-align:center;font-family:'Baloo 2','Trebuchet MS',system-ui,sans-serif;font-weight:800;text-shadow:${outline(4, 'var(--ink)', 6)}}
@keyframes tt-cd{0%{opacity:0;transform:scale(2.6) rotate(calc(var(--r) - 16deg))}16%{opacity:1;transform:scale(.9) rotate(var(--r))}26%{transform:scale(1.07) rotate(var(--r))}36%{transform:scale(1) rotate(var(--r))}78%{opacity:1;transform:scale(1) rotate(var(--r))}100%{opacity:0;transform:scale(.4) rotate(calc(var(--r) + 10deg))}}

.tt-pause{position:absolute;left:0;top:0;right:0;bottom:0;display:none;align-items:center;justify-content:center;flex-direction:column;gap:16px;background:rgba(29,26,46,.55);pointer-events:auto}
.tt-pause.on{display:flex}
.tt-pause h3{margin:0;font-weight:800;font-size:clamp(40px,10vw,76px);color:var(--gold);text-shadow:var(--ol-title)}

/* ---- contrôles tactiles ---- */
.tt-touch{display:none}
#tt-ui.is-touch #tt-race .tt-touch{display:block}
.tt-tbtn{position:absolute;display:flex;align-items:center;justify-content:center;width:var(--tb);height:var(--tb);bottom:calc(var(--sab) + 14px);padding:0;border:4px solid var(--ink);border-radius:26px;
 background:rgba(255,243,224,.8);color:var(--ink);box-shadow:0 7px 0 var(--ink),0 12px 14px rgba(29,26,46,.25);pointer-events:auto;touch-action:none;
 -webkit-touch-callout:none;-webkit-user-select:none;user-select:none;transition:transform .05s,box-shadow .05s,background .1s;cursor:pointer;-webkit-appearance:none;appearance:none}
.tt-tbtn .tt-ic{font-size:calc(var(--tb) * .46)}
.tt-tbtn.down{transform:translateY(6px);box-shadow:0 1px 0 var(--ink);background:var(--gold)}
.tt-tl{left:calc(var(--sal) + 14px)}
.tt-trb{left:calc(var(--sal) + 14px + var(--tb) + 12px)}
/* zone de pilotage invisible autour des flèches (bord gauche et bas de l'écran inclus) : c'est elle qui reçoit le doigt,
   les deux flèches ne sont plus que l'affichage → un appui approximatif tourne quand même, glisser change de côté */
.tt-steer{position:absolute;left:0;bottom:0;width:calc(var(--sal) + 14px + var(--tb) * 2 + 12px + 30px);height:calc(var(--sab) + 14px + var(--tb) + 10px);
 pointer-events:auto;touch-action:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.tt-touch .tt-tl,.tt-touch .tt-trb{pointer-events:none}
.tt-gas{right:calc(var(--sar) + 16px);width:var(--gb);height:var(--gb);border-radius:50%;background:rgba(111,230,140,.88);flex-direction:column;gap:2px;font-weight:800;font-size:calc(var(--gb) * .27);letter-spacing:.04em;line-height:1}
.tt-gas small{font-size:.42em;letter-spacing:.06em;opacity:.8}
.tt-gas.down{background:#2fcf63}
.tt-gas.auto{background:rgba(255,160,140,.9)}
.tt-gas.auto.down{background:#ff6f58}
.tt-run{display:none;width:72px;height:72px;border-radius:50%;flex-direction:column;font-weight:800;font-size:13px;letter-spacing:.04em;line-height:1;background:rgba(255,214,120,.92);
 right:calc(var(--sar) + 16px + var(--gb) / 2 + 51px);bottom:calc(var(--sab) + 14px + var(--gb) + 18px)}
.tt-run.show{display:flex}
.tt-run.down{background:#ffb020}

/* ---- résultats ---- */
#tt-results{background:radial-gradient(ellipse at 50% 20%,rgba(255,243,196,.28),rgba(29,26,46,.5)),linear-gradient(rgba(47,184,214,.2),rgba(255,160,140,.38))}
.tt-res-wrap{min-height:100%;display:flex;flex-direction:column;align-items:center;gap:clamp(8px,2vh,18px);padding:calc(var(--sat) + 14px) calc(var(--sar) + 14px) 0 calc(var(--sal) + 14px)}
.tt-res-title{margin:0;font-family:'Cinzel Decorative','Uncial Antiqua','Palatino Linotype',Georgia,serif;font-weight:900;font-size:clamp(36px,10vw,84px);color:var(--gold);text-shadow:var(--ol-title);line-height:1.05;animation:tt-resin .7s cubic-bezier(.3,1.6,.5,1) both}
@keyframes tt-resin{from{opacity:0;transform:scale(.3) rotate(-8deg)}}
.tt-res-cols{width:100%;max-width:980px;display:grid;grid-template-columns:1fr;gap:18px;align-items:start}
.tt-res-col{display:flex;flex-direction:column;align-items:center;gap:14px;min-width:0}
.tt-podium{display:flex;align-items:flex-end;justify-content:center;gap:clamp(6px,2vw,16px);width:100%;padding-top:34px}
.tt-pod{display:flex;flex-direction:column;align-items:center;flex:1;max-width:150px;min-width:0}
.tt-pod .crown{width:34px;height:26px;margin-bottom:-6px;z-index:2;animation:tt-crown 1.4s ease-in-out infinite}
@keyframes tt-crown{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-6px) rotate(6deg)}}
.tt-pod .tt-pt{width:clamp(52px,12vw,76px);margin-top:0}
.tt-pod.p1 .tt-pt{width:clamp(62px,14vw,92px)}
.tt-pod .pn{font-weight:800;font-size:clamp(15px,3.6vw,20px);margin:3px 0 1px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-shadow:0 2px 0 rgba(255,255,255,.55)}
.tt-pod .pt{font-weight:800;font-size:clamp(12px,2.8vw,15px);font-variant-numeric:tabular-nums;background:var(--ink);color:var(--gold);padding:0 8px 1px;border-radius:99px;margin-bottom:5px}
.tt-pod .blk{width:100%;display:flex;align-items:flex-start;justify-content:center;padding-top:4px;font-weight:800;font-size:clamp(26px,6vw,40px);color:var(--ink);
 border:3px solid var(--ink);border-radius:10px 10px 0 0;box-shadow:4px 0 0 rgba(29,26,46,.35);transform-origin:50% 100%;animation:tt-grow .6s cubic-bezier(.3,1.4,.5,1) both}
.tt-pod.p1 .blk{height:clamp(84px,14vh,128px);background:linear-gradient(#ffe88f,var(--gold));animation-delay:.35s}
.tt-pod.p2 .blk{height:clamp(62px,10vh,92px);background:linear-gradient(#f2f6fa,#c4d0dc);animation-delay:.2s}
.tt-pod.p3 .blk{height:clamp(46px,7.5vh,70px);background:linear-gradient(#ffcfa0,#d8915a);animation-delay:.05s}
@keyframes tt-grow{from{transform:scaleY(0)}}
.tt-pod.me .pn{color:#fff;text-shadow:var(--ol-sm)}
.tt-pod.me .tt-pt{box-shadow:0 0 0 4px var(--gold),0 0 0 7px var(--ink)}
.tt-msg{position:relative;padding:8px 20px 10px;font-weight:800;font-size:clamp(20px,4.6vw,30px);text-align:center;background:#fff;border:4px solid var(--ink);border-radius:24px;box-shadow:5px 6px 0 var(--ink);animation:tt-resin .6s .5s cubic-bezier(.3,1.6,.5,1) both}
.tt-card2{width:100%;background:linear-gradient(#fffaf0,var(--cream));border:3px solid var(--ink);border-radius:14px;box-shadow:4px 5px 0 var(--ink);overflow:hidden}
.tt-tbl{width:100%;border-collapse:collapse;font-weight:800;font-size:clamp(16px,3.8vw,20px)}
.tt-tbl td{padding:3px 8px;border-bottom:2px dashed rgba(29,26,46,.2);height:clamp(30px,5vh,38px)}
.tt-tbl tr:last-child td{border-bottom:0}
.tt-tbl .c1{width:2em;text-align:center;opacity:.7}
.tt-tbl .c2{width:1.9em}
.tt-tbl .c4{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.tt-tbl .dot{display:block;width:18px;height:18px;border-radius:50%;border:2.5px solid var(--ink);background:var(--c)}
.tt-tbl tr.me{background:linear-gradient(90deg,#ffe88f,var(--gold));box-shadow:inset 0 0 0 2px var(--ink)}
.tt-times{display:flex;flex-wrap:wrap;gap:10px 18px;justify-content:center;align-items:center;width:100%}
.tt-times .tt-tp{--dh:34px;box-shadow:3px 4px 0 var(--ink)}
.tt-times .tt-tp .lbl{font-size:15px}
.tt-newrec{position:relative;padding:6px 22px 9px;font-weight:800;font-size:clamp(22px,5.2vw,34px);letter-spacing:.04em;text-align:center;color:var(--ink);
 background:linear-gradient(#fff6a8,var(--gold) 50%,#ff9fb0);border:4px solid var(--ink);border-radius:999px;box-shadow:4px 6px 0 var(--ink);animation:tt-wob 1s ease-in-out infinite alternate}
.tt-newrec .tt-ic{font-size:1.1em;vertical-align:-.12em}
@keyframes tt-wob{from{transform:rotate(-3deg) scale(.97)}to{transform:rotate(3deg) scale(1.07)}}
.tt-res-btns{display:flex;flex-wrap:wrap;gap:12px 16px;justify-content:center}

/* ---- adaptations ---- */
@media (min-width:700px){.tt-res-cols{grid-template-columns:1fr 1fr;gap:28px}}
@media (max-width:640px){
 .tt-grid{grid-template-columns:repeat(2,1fr);gap:12px}
}
@media (max-width:760px){
 #tt-ui{--rh:25px;--rf:14px;--sp:104px;--tb:76px;--gb:100px;--dh:36px;--dh2:24px}
 .tt-tp .lbl{font-size:17px}
}
@media (max-width:600px){
 .tt-hud-mq{display:none}
 .tt-compass{top:calc(var(--sat) + 40px)}
 #tt-ui{--mmw:132px;--mmh:96px}
}
@media (max-width:480px){
 #tt-ui{--ol-title:${outline(3, 'var(--ink)', 5)};--rh:23px;--rf:13px;--dh:30px;--dh2:20px;--sp:92px;--tb:72px;--gb:94px}
 .tt-tp{flex-direction:column;align-items:flex-start;gap:3px;padding:4px 8px 5px 5px}
 .tt-tp .lbl{font-size:12px;letter-spacing:.14em;padding-left:3px}
 .tt-tp.rec{margin-left:12px}
 .tt-tp.rec .lbl{font-size:10px}
 .tt-rank{width:142px}
 .tt-tools{gap:8px}
 .tt-mini{width:42px;height:42px}
 #tt-ui.is-touch .tt-speedo{bottom:calc(var(--sab) + 14px + var(--tb) + 14px)}
}
@media (max-height:520px){
 #tt-ui{--rh:23px;--rf:13px;--sp:88px;--tb:70px;--gb:90px;--dh:28px;--dh2:19px;--mmw:130px;--mmh:84px}
 .tt-tp .lbl{font-size:15px}
 .tt-tp.rec .lbl{font-size:11px}
 .tt-title-wrap{gap:10px}
 .tt-grid{gap:10px}
 .tt-card{flex-direction:row;text-align:left;gap:10px;padding:14px 8px 8px 10px}
 .tt-card .nm{margin:0}
 .tt-card .tg{max-width:none}
 .tt-card .txt{min-width:0}
 .tt-pt{width:54px;margin-top:4px}
 .tt-card.sel{transform:scale(1.05)}
 .tt-sel-wrap{gap:6px}
 .tt-h2{font-size:30px}
 .tt-btn{min-height:56px}
 .tt-btn.big{min-height:62px}
 .tt-help{display:none}
 .tt-boost{font-size:16px}
 .tt-pod.p1 .blk{height:64px!important}.tt-pod.p2 .blk{height:48px!important}.tt-pod.p3 .blk{height:36px!important}
 .tt-pod .blk{font-size:24px}
 .tt-podium{padding-top:20px}
 .tt-res-wrap{gap:4px;padding-top:calc(var(--sat) + 6px)}
 .tt-res-title{font-size:40px}
 .tt-res-col{gap:8px}
 .tt-res-cols{gap:16px}
 .tt-tbl{font-size:16px}.tt-tbl td{height:26px;padding:1px 8px}
 .tt-pod .tt-pt{width:50px}.tt-pod.p1 .tt-pt{width:58px}
 .tt-pod .pn{font-size:15px}.tt-pod .pt{font-size:12px;margin-bottom:3px}
 .tt-msg{font-size:19px;padding:3px 14px 5px}
 .tt-times .tt-tp{--dh:24px}
 .tt-newrec{font-size:20px;padding:3px 16px 5px}
}
#tt-ui.is-touch .tt-timebox .tt-mm{display:block}
#tt-ui.is-touch .tt-mm.empty,.tt-mm.empty{display:none!important}
@media (pointer:coarse){.tt-mini{width:48px;height:48px}}


/* ---- V2 : soldes de temps, objets, portes, niveaux, résultats en 2 temps ---- */
.tt-row .adj{flex:none;font-size:.76em;line-height:1.2;padding:0 5px 1px;border:2px solid var(--ink);border-radius:99px;white-space:nowrap;animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1)}
.tt-row .adj.pos,.tt-chip2.pos{background:#ff8f7a}
.tt-row .adj.neg,.tt-chip2.neg{background:#8ff0a4}
@keyframes tt-pop{from{transform:scale(.3);opacity:0}}
.tt-row.flash-bad{animation:tt-fbad 1.1s ease-out}
.tt-row.flash-good{animation:tt-fgood 1.1s ease-out}
@keyframes tt-fbad{0%{background:#ff3b2a;box-shadow:inset 0 0 0 3px var(--ink);transform-origin:center}18%{background:#ff6a58}100%{}}
@keyframes tt-fgood{0%{background:#3fe07a;box-shadow:inset 0 0 0 3px var(--ink)}18%{background:#7cf0a0}100%{}}
.tt-minis{display:flex;flex-direction:column;align-items:flex-end;gap:5px;width:100%}
.tt-mt{display:flex;align-items:center;gap:5px;max-width:100%;padding:2px 9px 3px 6px;font-weight:800;font-size:13px;line-height:1.15;background:var(--cream);border:2.5px solid var(--ink);border-radius:12px;box-shadow:2px 3px 0 var(--ink);animation:tt-mt 3s ease-out both}
.tt-mt .tt-ic{font-size:17px;flex:none}
.tt-mt.bonus{background:#c9f7d3}.tt-mt.shark{background:#ffc9bf}.tt-mt.missile{background:#ffe0a8}
@keyframes tt-mt{0%{opacity:0;transform:translateX(40px) scale(.8)}9%{opacity:1;transform:none}85%{opacity:1;transform:none}100%{opacity:0;transform:translateX(30px)}}
.tt-tp .lw{display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.tt-adjbadge{display:none;padding:0 8px 1px;font-weight:800;font-size:15px;line-height:1.25;border:2.5px solid var(--ink);border-radius:99px}
.tt-adjbadge.on{display:inline-block}
.tt-adjbadge.pos{background:#ff8f7a}.tt-adjbadge.neg{background:#8ff0a4}
.tt-tp{position:relative}
.tt-tp.flash-bad{animation:tt-tpbad 1s ease-out}
.tt-tp.flash-good{animation:tt-tpgood 1s ease-out}
@keyframes tt-tpbad{0%,25%{background:#ff8f7a;transform:translateX(0)}8%{transform:translateX(-6px)}16%{transform:translateX(6px)}100%{}}
@keyframes tt-tpgood{0%,25%{background:#8ff0a4;transform:scale(1.04)}100%{}}
.tt-adjfly{position:absolute;left:50%;top:50%;z-index:5;font-weight:800;font-size:clamp(34px,6vw,56px);line-height:1;pointer-events:none;color:#fff;white-space:nowrap;
 text-shadow:var(--ol-mid);animation:tt-fly 1.6s cubic-bezier(.4,1.4,.6,1) both}
.tt-adjfly.pos{color:#ff6a58}.tt-adjfly.neg{color:#4fe383}
@keyframes tt-fly{0%{opacity:0;transform:translate(-50%,-260%) scale(1.6)}22%{opacity:1;transform:translate(-50%,-50%) scale(1.15)}34%{transform:translate(-50%,-50%) scale(1)}78%{opacity:1;transform:translate(-50%,-50%) scale(1)}100%{opacity:0;transform:translate(-50%,-90%) scale(.9)}}
.tt-gatepill{display:inline-flex;align-items:center;gap:6px;margin-left:20px;padding:2px 12px 3px 7px;font-weight:800;font-size:16px;background:var(--cream);border:3px solid var(--ink);border-radius:99px;box-shadow:3px 4px 0 var(--ink)}
.tt-gatepill .tt-ic{font-size:22px}
.tt-gatepill.hide{display:none}
.tt-gatepill.pulse{animation:tt-pop .45s cubic-bezier(.3,1.8,.5,1)}
.tt-gatepill.done{background:#c9f7d3}
.tt-lvl{display:none;margin-top:8px;padding:1px 12px 3px;font-weight:800;font-size:13px;letter-spacing:.06em;color:var(--cream);background:rgba(29,26,46,.78);border-radius:99px;white-space:nowrap}
.tt-lvl.on{display:block}
.tt-hud-mq{flex-direction:column;align-items:center}
.tt-item{position:absolute;right:calc(var(--sar) + 18px);bottom:calc(var(--sab) + 38px);width:86px;height:86px;border-radius:50%;display:flex;align-items:center;justify-content:center;
 background:rgba(255,243,224,.85);border:4px dashed var(--ink);box-shadow:3px 4px 0 var(--ink);color:var(--ink);transition:background .2s}
.tt-item .tt-ic{width:56px;height:56px;font-size:56px}
.tt-item .key kbd{height:24px;min-width:0;padding:0 8px;font-size:13px;box-shadow:0 2px 0 var(--ink)}
.tt-item .em{position:absolute;font-size:12px;font-weight:800;letter-spacing:.1em;opacity:.55}
.tt-item .ico{display:flex;width:100%;height:100%;align-items:center;justify-content:center}
.tt-item.has{border-style:solid;background:linear-gradient(#fffbe6,#ffe27a);animation:tt-glow .8s ease-in-out infinite alternate}
.tt-item.has .em{display:none}.tt-item:not(.has) .ico{display:none}
.tt-item.get{animation:tt-itemget .6s cubic-bezier(.3,1.8,.5,1),tt-glow .8s ease-in-out .6s infinite alternate}
@keyframes tt-glow{from{box-shadow:3px 4px 0 var(--ink),0 0 0 3px #fff,0 0 12px 4px rgba(255,226,80,.7)}to{box-shadow:3px 4px 0 var(--ink),0 0 0 6px #fff,0 0 26px 10px rgba(255,226,80,.95)}}
@keyframes tt-itemget{0%{transform:scale(.3) rotate(-30deg)}60%{transform:scale(1.25) rotate(8deg)}100%{transform:none}}
.tt-item .key{position:absolute;left:50%;bottom:-30px;transform:translateX(-50%);display:none;white-space:nowrap;font-weight:800;font-size:14px;letter-spacing:.06em;align-items:center;gap:6px}
.tt-item.has .key{display:inline-flex;animation:tt-bob .8s ease-in-out infinite alternate}
@keyframes tt-bob{to{transform:translate(-50%,-4px)}}
#tt-ui.is-touch .tt-item{display:none}
.tt-itembtn{right:calc(var(--sar) + 16px + (var(--gb) - var(--ib)) / 2);bottom:calc(var(--sab) + 14px + var(--gb) + 14px);width:var(--ib);height:var(--ib);border-radius:50%;
 flex-direction:column;font-weight:800;font-size:13px;letter-spacing:.06em;line-height:1;gap:1px;background:rgba(255,243,224,.6)}
.tt-itembtn .tt-ic{width:calc(var(--ib) * .55);height:calc(var(--ib) * .55);font-size:calc(var(--ib) * .55)}
.tt-itembtn .ico{display:flex}
.tt-itembtn:not(.has) .ico{display:none}.tt-itembtn.has .em{display:none}
.tt-itembtn.has{background:linear-gradient(#fffbe6,#ffe27a);animation:tt-glow .8s ease-in-out infinite alternate}
.tt-itembtn.has.down{background:var(--gold)}
.tt-touch .tt-itembtn{--ib:78px}
/* boussoles discrètes en haut (porte ratée / vortex / jet ski) : jamais au centre de l'écran */
.tt-compass{position:absolute;left:0;right:0;top:calc(var(--sat) + 128px);display:flex;justify-content:center;align-items:center;gap:10px;pointer-events:none}
.tt-cchip{display:none;align-items:center;gap:5px;padding:1px 11px 2px 3px;font-weight:800;font-size:15px;line-height:1.1;white-space:nowrap;color:var(--ink);background:rgba(255,243,224,.92);border:3px solid var(--ink);border-radius:99px;box-shadow:3px 4px 0 var(--ink)}
.tt-cchip.on{display:inline-flex;animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1)}
.tt-cchip .rot{flex:none;width:32px;height:32px;transform:rotate(var(--a,0rad))}
.tt-cchip .rot svg{width:100%;height:100%;display:block}
.tt-cchip .d{font-variant-numeric:tabular-nums;opacity:.75;font-size:.9em}
.tt-cchip.gate{background:rgba(255,226,214,.94)}
.tt-cchip.ski{border-color:var(--ink);box-shadow:3px 4px 0 var(--ink),inset 0 0 0 3px var(--pc,#ff7e68)}
@media (max-height:520px) and (min-width:601px){.tt-compass{top:calc(var(--sat) + 112px)}.tt-cchip{font-size:13px;padding:0 9px 1px 2px}.tt-cchip .rot{width:26px;height:26px}}
.tt-cdtitle{position:absolute;left:0;right:0;top:calc(var(--sat) + 16%);display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;animation:tt-cdt 3.9s ease-out both}
.tt-cdtitle .k{font-weight:800;font-size:clamp(16px,3.4vw,24px);letter-spacing:.18em;color:var(--ink);background:var(--gold);border:3px solid var(--ink);border-radius:99px;padding:0 16px 2px;box-shadow:3px 4px 0 var(--ink)}
.tt-cdtitle .t{font-family:'Cinzel Decorative','Uncial Antiqua','Palatino Linotype',Georgia,serif;font-weight:900;font-size:clamp(26px,6.4vw,56px);color:var(--gold);text-shadow:var(--ol-title);line-height:1.05;max-width:94vw}
.tt-cdtitle .s{font-weight:800;font-size:clamp(15px,3vw,22px);color:#fff8e7;text-shadow:var(--ol-sm)}
.tt-cdtitle.welcome{top:calc(var(--sat) + 11%);animation:tt-cdw .55s ease both}
.tt-cdtitle.welcome .t{font-family:'Baloo 2','Trebuchet MS',system-ui,sans-serif;font-weight:700;font-size:clamp(22px,4.4vw,40px);color:#fff8e7;letter-spacing:.01em;max-width:92vw}
@keyframes tt-cdt{0%{opacity:0;transform:translateY(-24px) scale(.8)}10%{opacity:1;transform:none}85%{opacity:1}100%{opacity:0;transform:translateY(-12px)}}
@keyframes tt-cdw{0%{opacity:0;transform:translateY(8px)}100%{opacity:1;transform:none}}

/* niveaux */
#tt-levels{background:linear-gradient(rgba(47,184,214,.18),rgba(255,190,160,.42))}
.tt-lvl-grid{width:100%;max-width:960px;display:grid;grid-template-columns:1fr;gap:12px;padding:8px 10px 6px}
.tt-lv{-webkit-appearance:none;appearance:none;position:relative;display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:4px 12px;padding:10px 14px 10px 12px;text-align:left;cursor:pointer;pointer-events:auto;
 background:linear-gradient(#fffaf0,var(--cream));border:3px solid var(--ink);border-radius:18px;box-shadow:4px 5px 0 var(--ink);--cc:#2fb8d6;
 transition:transform .22s cubic-bezier(.3,1.7,.5,1),box-shadow .2s,background .2s;touch-action:manipulation}
.tt-screen.active .tt-lv{animation:tt-cardin .5s cubic-bezier(.3,1.5,.5,1) backwards;animation-delay:calc(var(--i) * 65ms)}
.tt-lv .no{grid-row:1 / span 2;width:54px;height:54px;border-radius:50%;border:3px solid var(--ink);background:var(--cc);color:#fff;text-shadow:var(--ol-sm);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:28px;padding-bottom:3px}
.tt-lv .nm{font-weight:800;font-size:clamp(19px,4.2vw,25px);line-height:1.05}
.tt-lv .sb{font-weight:600;font-size:clamp(12px,2.8vw,15px);opacity:.8;line-height:1.1}
.tt-lv .stars{display:flex;gap:2px;margin-top:2px}
.tt-lv .stars .tt-ic{font-size:17px}.tt-lv .stars .off{opacity:.22;filter:grayscale(1)}
.tt-lv .meta{grid-column:3;grid-row:1 / span 2;display:flex;flex-direction:column;align-items:flex-end;gap:3px;font-weight:800;font-size:13px;min-width:70px}
.tt-lv .rec{background:var(--ink);color:var(--gold);padding:0 8px 1px;border-radius:99px;font-variant-numeric:tabular-nums;font-size:13px;white-space:nowrap}
.tt-lv .rec.none{color:#cdbfae;font-weight:600}
.tt-lv .meta .tt-ic{font-size:30px}
.tt-lv.sel{z-index:2;transform:scale(1.03);background:linear-gradient(#fffbe6,#ffe9a6);box-shadow:0 0 0 4px var(--gold),0 0 0 7px var(--ink),6px 10px 0 5px rgba(29,26,46,.35)}
.tt-lv.locked{filter:grayscale(.75) brightness(.97);background:linear-gradient(#e9e2d8,#d8d0c4)}
.tt-lv.locked .no{background:#8b8498}
.tt-lv.shake{animation:tt-shake .4s}
@keyframes tt-shake{20%{transform:translateX(-8px)}45%{transform:translateX(8px)}70%{transform:translateX(-5px)}}
.tt-lv:focus-visible{outline:none;box-shadow:0 0 0 4px #fff,0 0 0 8px var(--ink)}
.tt-lvl-back{margin-top:2px}
/* difficulté : 3 pastilles (vert / orange / rouge) */
.tt-diff{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px 10px;pointer-events:auto}
.tt-diff .lbl{font-weight:800;font-size:clamp(15px,3.4vw,19px);color:#fff8e7;text-shadow:var(--ol-sm);letter-spacing:.04em}
.tt-diff .tt-chip{--dc:#3fbf6a;min-height:48px;font-size:clamp(16px,3.6vw,20px);padding:2px 16px 5px;gap:6px}
.tt-diff .tt-chip .em{font-size:1.15em;line-height:1}
.tt-diff .tt-chip[aria-checked="true"]{background:var(--dc);color:#fff;text-shadow:0 2px 0 rgba(29,26,46,.45);transform:scale(1.07);box-shadow:0 4px 0 var(--ink),0 0 0 3px var(--gold)}
.tt-diff .tt-chip[aria-checked="false"] .em{filter:grayscale(.6);opacity:.75}
.tt-dbadge{display:inline-block;margin-left:6px;padding:0 7px 1px;border-radius:99px;background:var(--dc,#3fbf6a);color:#fff;text-shadow:0 1px 0 rgba(29,26,46,.5);letter-spacing:.04em}
.tt-res-lvl .tt-dbadge{font-size:.9em}
#tt-ui.free-roam .tt-lvl .tt-dbadge{display:none}
@media (max-height:430px) and (min-width:560px){.tt-diff{gap:4px 6px}.tt-diff .tt-chip{min-height:38px;font-size:14px;padding:1px 10px 3px}.tt-diff .lbl{font-size:13px}}
.tt-lv .tt-new{position:absolute;top:-16px;right:12px;z-index:3;padding:1px 11px 3px;font-weight:800;font-size:14px;letter-spacing:.05em;line-height:1.2;white-space:nowrap;color:#fff;text-shadow:var(--ol-sm);
 background:linear-gradient(#ff9d5c,#ff4f6a);border:3px solid var(--ink);border-radius:99px;box-shadow:2px 3px 0 var(--ink);transform:rotate(5deg);animation:tt-newbob .7s ease-in-out infinite alternate;pointer-events:none}
@keyframes tt-newbob{from{transform:rotate(5deg) scale(1)}to{transform:rotate(-3deg) scale(1.12)}}
.tt-lv.dino{background:linear-gradient(#f4ffe6,#d9f5c4)}
.tt-lv.dino.sel{background:linear-gradient(#fbffe9,#ffe9a6)}
.tt-lv.dino .no{position:relative;overflow:visible;background:linear-gradient(#3f9f45 0 26%,transparent 26%),repeating-linear-gradient(90deg,#3cc4ea 0 5px,#c9f6ff 5px 9px)}
.tt-lv.dino .bd{padding-left:24px}
.tt-lv .dn{position:absolute;right:-30px;bottom:-12px;width:44px;height:44px;pointer-events:none;filter:drop-shadow(1px 2px 0 rgba(29,26,46,.35))}
.tt-lv .dn svg{width:100%;height:100%;display:block}
.tt-lv.dino.sel .dn{animation:tt-dino .5s ease-in-out infinite alternate}
@keyframes tt-dino{from{transform:translateY(0)}to{transform:translateY(-4px) rotate(-6deg)}}
@media (min-width:760px){.tt-lvl-grid{grid-template-columns:1fr 1fr}.tt-lv:last-child:nth-child(odd){grid-column:1 / -1;justify-self:center;width:calc(50% - 8px)}}
/* niveau 7 : toboggan de l'espace (carte étoilée) */
.tt-lv.space{color:#fff;background:radial-gradient(circle at 18% 30%,rgba(255,255,255,.9) 0 1px,transparent 2px),radial-gradient(circle at 62% 72%,rgba(255,255,255,.8) 0 1px,transparent 2px),radial-gradient(circle at 84% 22%,rgba(255,240,180,.9) 0 1.5px,transparent 2.5px),radial-gradient(circle at 40% 15%,rgba(190,220,255,.8) 0 1px,transparent 2px),linear-gradient(135deg,#1b1e5e,#3b2a7a 55%,#6a3a8c)}
.tt-lv.space .nm,.tt-lv.space .sb{color:#fff;text-shadow:var(--ol-sm)}.tt-lv.space .sb{opacity:.95}
.tt-lv.space .stars .off{opacity:.35}
.tt-lv.space .meta{color:#fff}
.tt-lv.space .no{position:relative;overflow:visible;background:radial-gradient(circle at 35% 30%,#8fe8ff,#2a7fd8 60%,#1b4f9a)}
.tt-lv.space .no::after{content:"";position:absolute;left:-9px;right:-9px;top:44%;height:7px;border:2.5px solid #ffd84a;border-radius:50%;transform:rotate(-18deg);pointer-events:none}
.tt-lv.space.sel{background:radial-gradient(circle at 18% 30%,#fff 0 1px,transparent 2px),radial-gradient(circle at 70% 65%,#fff 0 1px,transparent 2px),linear-gradient(135deg,#2a2f86,#5a3fa6 55%,#9a4fb0)}
.tt-lv.roam{background:linear-gradient(135deg,#fff1c9,#c5f3ff 58%,#8fd4ff)}
.tt-lv.roam .no{background:linear-gradient(#ffe27a,#5ec8f0)}
.tt-lv.roam.sel{background:linear-gradient(135deg,#fff6d2,#e7f9ff)}
/* niveau 10 : tunnel des abysses (tube annelé, pieuvre et baudroie dans le bleu profond) */
.tt-lv.abyss{color:#fff;background:linear-gradient(180deg,#2f9fe0 0 7%,#1663b8 20%,#0c3a86 58%,#07184a)}
.tt-lv.abyss.sel{background:linear-gradient(180deg,#55c3f5 0 7%,#1f7fd6 22%,#1550aa 60%,#0d2a70)}
.tt-lv.abyss>*{position:relative}
.tt-lv.abyss .art{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none}
.tt-lv.abyss .art svg{position:absolute;right:0;bottom:0;width:100%;height:100%;display:block}
.tt-lv.abyss .nm,.tt-lv.abyss .sb{color:#fff;text-shadow:var(--ol-sm)}.tt-lv.abyss .sb{opacity:.95}
.tt-lv.abyss .stars .off{opacity:.35}
.tt-lv.abyss .meta{color:#fff;text-shadow:var(--ol-sm)}.tt-lv.abyss .rec{text-shadow:none}
.tt-lv.abyss .no{background:radial-gradient(circle at 50% 50%,#1b7fd2 0 38%,transparent 39%),repeating-radial-gradient(circle at 50% 50%,#bff0ff 0 2px,#4fb4ea 2px 6px);font-size:25px}
.tt-lv.abyss .tt-new{position:absolute}
.tt-lv.abyss .lure{animation:tt-lure 1.4s ease-in-out infinite alternate}
@keyframes tt-lure{from{opacity:.35}to{opacity:1}}
.tt-lv.space.locked{filter:grayscale(.6) brightness(.9)}
@media (min-width:760px) and (min-height:700px){.tt-lvl-grid{max-width:1040px;gap:18px 16px;padding-top:14px}.tt-lv{padding:14px 16px 14px 14px}.tt-lv .no{width:62px;height:62px;font-size:32px}.tt-lv .stars .tt-ic{font-size:19px}}
@media (max-width:559px){
 .tt-lvl-grid{gap:13px;padding:12px 8px 4px}
 .tt-lv{gap:2px 10px;padding:9px 10px 9px 9px;border-radius:16px}
 .tt-lv.dino .bd{padding-left:20px}
 .tt-lv .dn{width:38px;height:38px;right:-26px;bottom:-10px}
 .tt-lv .no{width:42px;height:42px;font-size:22px}
 .tt-lv .nm{font-size:18px}.tt-lv .sb{font-size:12.5px}
 .tt-lv .stars .tt-ic{font-size:14px}
 .tt-lv .meta{min-width:56px;font-size:11px}.tt-lv .rec{font-size:12px}.tt-lv .meta .tt-ic{font-size:24px}
 .tt-lv .tt-new{font-size:12px;top:-17px;right:8px}
 #tt-levels .tt-sel-foot{flex-wrap:nowrap!important;gap:10px!important;padding:8px 10px calc(var(--sab) + 8px);background:rgba(29,26,46,.78);border-radius:16px 16px 0 0}
 #tt-levels .tt-sel-foot .tt-btn.big{min-height:54px;font-size:22px;padding:1px 18px 5px;border-radius:18px;box-shadow:0 5px 0 var(--ink);white-space:nowrap}
 #tt-levels .tt-sel-foot .tt-chip{min-height:44px;font-size:14px;padding:2px 10px 4px;white-space:nowrap;pointer-events:auto}
}

/* résultats en 2 temps */
.tt-res-lvl{font-weight:800;font-size:clamp(14px,3vw,19px);letter-spacing:.08em;color:#fff8e7;text-shadow:var(--ol-sm);margin-top:-6px}
.tt-rhead{padding:3px 8px 4px;text-align:center;font-weight:800;font-size:clamp(13px,3vw,17px);letter-spacing:.06em;background:var(--ink);color:var(--gold);min-height:28px}
.tt-rhead span{display:inline-block;animation:tt-resin .5s cubic-bezier(.3,1.6,.5,1) both}
.tt-rtbl{position:relative;--rrh:44px;height:calc(var(--rrh) * var(--rn,6))}
.tt-rr{position:absolute;left:0;right:0;top:0;height:var(--rrh);display:flex;align-items:center;gap:8px;padding:0 10px;font-weight:800;font-size:clamp(16px,3.8vw,20px);
 transition:transform .95s cubic-bezier(.5,0,.2,1.15),background .3s;border-bottom:2px dashed rgba(29,26,46,.18)}
.tt-rr .pl{flex:none;width:1.4em;text-align:center;opacity:.7}
.tt-rr .dot{flex:none;width:18px;height:18px;border-radius:50%;border:2.5px solid var(--ink);background:var(--c)}
.tt-rr .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tt-rr .mv{display:inline-block;margin-left:6px;font-size:.72em;padding:0 5px 1px;border:2px solid var(--ink);border-radius:99px;animation:tt-pop .5s cubic-bezier(.3,1.8,.5,1) both}
.tt-rr .mv.up{background:#8ff0a4}.tt-rr .mv.dn{background:#ff8f7a}
.tt-rr .chips{flex:none;display:flex;gap:5px;align-items:center}
.tt-rr .tm{flex:none;min-width:4.6em;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.tt-rr .tm.chg{animation:tt-tmchg .8s ease-out}
@keyframes tt-tmchg{0%{transform:scale(1.35);color:#d6361f}100%{transform:none}}
.tt-rr.noanim{transition:none}
.tt-rr.me{background:linear-gradient(90deg,#ffe88f,var(--gold));box-shadow:inset 0 0 0 2px var(--ink);z-index:1}
.tt-chip2{display:inline-flex;align-items:center;gap:3px;padding:0 7px 1px 4px;border:2.5px solid var(--ink);border-radius:99px;font-size:.74em;line-height:1.25;white-space:nowrap;background:#ffe0a8;animation:tt-pop .45s cubic-bezier(.3,1.8,.5,1) both}
.tt-chip2 .tt-ic{font-size:1.25em}
.tt-skip{display:inline-flex;align-items:center;gap:6px;font-weight:800;font-size:14px;letter-spacing:.04em;color:#fff8e7;text-shadow:var(--ol-sm);animation:tt-blink2 1.2s ease-in-out infinite alternate}
.tt-skip .tt-ic{font-size:16px}
@keyframes tt-blink2{from{opacity:.55}to{opacity:1}}
.tt-pod.ghost .pn{opacity:.6}.tt-pod.ghost .tt-pt{filter:grayscale(1);opacity:.55}
.tt-pod.ghost .blk{animation:none;opacity:.6}
.tt-hold{opacity:0;transform:translateY(12px);pointer-events:none;transition:opacity .4s,transform .4s}
.tt-hold.show{opacity:1;transform:none;pointer-events:auto}
.tt-note{max-width:26em;text-align:center;font-weight:800;font-size:clamp(14px,3.2vw,18px);color:#fff8e7;text-shadow:var(--ol-sm)}
.tt-msg .sub{display:block;margin-top:2px;font-size:.62em;font-weight:600;opacity:.8}
@media (max-width:699px){
 .tt-rtbl{--rrh:56px}
 .tt-rr{flex-wrap:wrap;align-content:center;row-gap:3px}
 .tt-rr .chips{order:5;flex-basis:100%;padding-left:calc(1.4em + 34px)}
 .tt-rr .chips:empty{display:none}
 .tt-res-wrap{padding-top:calc(var(--sat) + 62px)}
}
@media (max-width:600px){
 .tt-row .tag{font-size:0;padding:0 4px;line-height:1}
 .tt-row .tag::before{content:"✓";font-size:12px}
}
@media (max-height:520px){
 .tt-item{width:70px;height:70px;bottom:calc(var(--sab) + 34px)}.tt-item .tt-ic{width:44px;height:44px;font-size:44px}
 .tt-touch .tt-itembtn{--ib:64px;right:calc(var(--sar) + 16px + var(--gb) + 16px);bottom:calc(var(--sab) + 22px)}
 .tt-run{width:58px;height:58px;font-size:11px;right:calc(var(--sar) + 16px + var(--gb) + 16px + 72px);bottom:calc(var(--sab) + 25px)}
 .tt-lvl-grid{gap:8px}
 .tt-lv{padding:6px 12px 6px 10px}.tt-lv .no{width:42px;height:42px;font-size:22px}
 .tt-lv .tt-new{font-size:12px;top:-15px;padding:0 9px 2px}
 .tt-lv .dn{width:36px;height:36px;right:-25px;bottom:-9px}.tt-lv.dino .bd{padding-left:18px}
}
@media (max-width:480px){
 .tt-toasts{top:calc(var(--sat) + 36%)}
 .tt-compass{top:calc(var(--sat) + 40px)}
 .tt-cchip{font-size:13px}
 .tt-cchip .rot{width:26px;height:26px}
 .tt-tp .lw{flex-direction:row;align-items:center;gap:6px}
 .tt-adjbadge{font-size:12px}
 .tt-gatepill{margin-left:12px;font-size:13px;padding:1px 9px 2px 5px}
 .tt-gatepill .tt-ic{font-size:18px}
 .tt-mt{font-size:12px}
}

/* ---- plein écran, pause, coin ---- */
.tt-fs .out{display:none}.tt-fs.isfs .out{display:block}.tt-fs.isfs .in{display:none}
#tt-ui.no-fs .tt-fs{display:none}
.tt-corner{position:absolute;top:calc(var(--sat) + 10px);right:calc(var(--sar) + 10px);display:none;gap:8px;z-index:3}
#tt-ui[data-screen="select"] .tt-corner,#tt-ui[data-screen="levels"] .tt-corner,#tt-ui[data-screen="results"] .tt-corner{display:flex}
@media (max-width:699px){.tt-sel-wrap{padding-top:calc(var(--sat) + 60px)}}
.tt-pause .pbox{display:flex;flex-direction:column;align-items:center;gap:14px;padding:22px 30px 26px;background:linear-gradient(#fffaf0,var(--cream));border:4px solid var(--ink);border-radius:26px;box-shadow:6px 8px 0 var(--ink);transform:rotate(-1deg)}
.tt-pause .pbox .tt-btn{min-width:min(78vw,300px)}
.tt-pause.on h3{animation:tt-resin .5s cubic-bezier(.3,1.6,.5,1) both}
@media (max-height:520px){.tt-pause{gap:6px;flex-direction:row;flex-wrap:wrap;align-content:center}.tt-pause h3{flex-basis:100%;text-align:center;font-size:40px}.tt-pause .pbox{flex-direction:row;padding:12px 16px;gap:10px}.tt-pause .pbox .tt-btn{min-width:0;padding:4px 16px 8px;font-size:18px}}

/* ---- V3 : nage, invites contextuelles, boutons tactiles contextuels ---- */
.tt-phelp{max-width:min(94vw,560px)}
@media (max-height:620px){.tt-phelp{display:none}}
.tt-prompt{position:absolute;left:50%;bottom:calc(var(--sab) + var(--sp) + 30px);transform:translateX(-50%);display:none;align-items:center;gap:7px;max-width:94vw;flex-wrap:wrap;justify-content:center;
 padding:5px 16px 7px;font-weight:800;font-size:clamp(16px,2.6vw,21px);line-height:1.15;text-align:center;color:var(--ink);background:rgba(255,243,224,.95);border:3px solid var(--ink);border-radius:18px;box-shadow:4px 5px 0 var(--ink);pointer-events:none}
.tt-prompt.on{display:flex;animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1)}
.tt-prompt.warn{background:linear-gradient(#fff6a8,#ffd23f)}
.tt-prompt.mini{gap:5px;padding:2px 10px 3px;font-size:14px;border-width:2.5px;border-radius:13px;box-shadow:2px 3px 0 var(--ink);background:rgba(255,243,224,.86)}
.tt-prompt.mini kbd.tt-key{height:21px;min-width:21px;font-size:12px}
.tt-prompt kbd.tt-key{height:28px;min-width:28px;font-size:15px}
.tt-prompt span{font-weight:600}
#tt-ui.is-touch .tt-prompt{bottom:calc(var(--sab) + var(--tb) + var(--sp) + 34px);font-size:15px}
.tt-ctx{position:absolute;left:calc(var(--sal) + 14px);bottom:calc(var(--sab) + 14px + var(--tb) + 18px);display:flex;flex-direction:column-reverse;align-items:flex-start;gap:9px;pointer-events:none}
.tt-cbtn{-webkit-appearance:none;appearance:none;display:none;align-items:center;gap:7px;height:50px;padding:0 16px 2px 10px;font:800 17px/1 inherit;font-family:inherit;letter-spacing:.04em;color:var(--ink);
 border:4px solid var(--ink);border-radius:18px;box-shadow:0 5px 0 var(--ink);pointer-events:auto;touch-action:none;-webkit-touch-callout:none;user-select:none;cursor:pointer;animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1)}
.tt-cbtn.on{display:inline-flex}
.tt-cbtn .tt-ic{font-size:26px}
.tt-cbtn.swim{background:#7ff0e6}.tt-cbtn.board.turtle{background:#c6f27a}.tt-cbtn.board{background:#8ff0a4}.tt-cbtn.back{background:#ffb39f}
.tt-cbtn.dive{background:#7ec8ff}.tt-cbtn.rise{background:#ffe27a}
.tt-air{display:none;align-items:center;gap:8px;padding:4px 10px 5px;background:linear-gradient(#fffaf0,var(--cream));border:3px solid var(--ink);border-radius:12px;box-shadow:3px 4px 0 var(--ink);font-weight:800;font-size:14px}
.tt-air.on{display:flex}
.tt-air .bar{width:92px;height:12px;border:2px solid var(--ink);border-radius:8px;overflow:hidden;background:#dff6ff}
.tt-air .bar i{display:block;height:100%;width:100%;transform-origin:left center;background:linear-gradient(#7ee0ff,#2f9fd6)}
.tt-air.low .bar i{background:linear-gradient(#ffd0a8,#ff6a6a)}
#tt-ui.free-roam .tt-tp,#tt-ui.free-roam .tt-prog,#tt-ui.free-roam .tt-rank,#tt-ui.free-roam .tt-gatepill{display:none!important}
.tt-cbtn.board.on{animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1),tt-glow .8s ease-in-out .35s infinite alternate}
.tt-cbtn.down{transform:translateY(4px);box-shadow:0 1px 0 var(--ink);filter:brightness(.92)}
.tt-gas.swim{background:rgba(127,240,230,.92)}
/* mobile : tourne ton téléphone + aide plein écran */
.tt-rotate{position:absolute;inset:0;z-index:60;display:none;align-items:center;justify-content:center;pointer-events:auto;
 padding:calc(var(--sat) + 16px) calc(var(--sar) + 16px) calc(var(--sab) + 16px) calc(var(--sal) + 16px);
 background:radial-gradient(ellipse at 50% 30%,rgba(255,243,196,.35),rgba(47,184,214,.55) 55%,rgba(29,26,46,.75)),linear-gradient(#2fb8d6,#ff9f8f)}
.tt-rotate.on{display:flex}
.tt-rot-box{display:flex;flex-direction:column;align-items:center;gap:14px;max-width:340px;text-align:center}
.tt-rot-ph{width:150px;height:150px;filter:drop-shadow(4px 6px 0 rgba(29,26,46,.45))}
.tt-rot-ph svg{width:100%;height:100%}
.tt-rot-ph .ph{transform-origin:60px 54px;animation:tt-rotph 2.4s cubic-bezier(.6,0,.3,1) infinite}
.tt-rot-ph .ar{animation:tt-rotar 2.4s ease-in-out infinite}
@keyframes tt-rotph{0%,15%{transform:rotate(0)}45%,85%{transform:rotate(-90deg)}100%{transform:rotate(0)}}
@keyframes tt-rotar{0%,10%{opacity:0}25%,45%{opacity:1}60%,100%{opacity:0}}
.tt-rot-t{font-weight:800;font-size:30px;line-height:1.05;color:var(--gold);text-shadow:var(--ol-mid)}
.tt-rot-s{font-weight:800;font-size:17px;color:#fff8e7;text-shadow:var(--ol-sm)}
.tt-rot-skip{-webkit-appearance:none;appearance:none;margin-top:4px;padding:6px 14px;font:800 14px/1 inherit;font-family:inherit;color:#fff8e7;background:rgba(29,26,46,.45);border:2px solid rgba(255,248,231,.7);border-radius:99px;cursor:pointer;pointer-events:auto}
.tt-fshelp{position:absolute;left:50%;top:calc(var(--sat) + 18%);z-index:70;transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:6px;width:min(88vw,460px);
 padding:12px 18px 10px;font-weight:800;font-size:17px;line-height:1.25;text-align:center;color:var(--ink);background:linear-gradient(#fffdf6,#ffe9cf);border:4px solid var(--ink);border-radius:20px;box-shadow:5px 6px 0 var(--ink);pointer-events:auto}
.tt-fshelp.on{display:flex;animation:tt-pop .35s cubic-bezier(.3,1.8,.5,1)}
.tt-fshelp .tt-ic{font-size:30px}
.tt-fshelp small{font-weight:600;font-size:12px;opacity:.6}
.tt-gas.swim.down{background:#2fd6c8}
@media (max-height:520px){.tt-cbtn{height:42px;font-size:15px;padding:0 12px 2px 8px}.tt-cbtn .tt-ic{font-size:22px}
 .tt-ctx{gap:7px;bottom:calc(var(--sab) + 14px + var(--tb) + 12px);left:calc(var(--sal) + 14px + var(--mmw) + 14px)}}
/* ---- barre d'actions des résultats : toujours visible ---- */
.tt-res-bar{position:sticky;bottom:0;z-index:4;margin-top:auto;width:min(100%,980px);display:flex;flex-direction:column;align-items:center;gap:6px;
 padding:10px 14px calc(var(--sab) + 10px);background:rgba(29,26,46,.78);border-radius:18px 18px 0 0;box-shadow:0 -4px 14px rgba(29,26,46,.3)}
.tt-res-bar .tt-hold{transition:opacity .4s}
.tt-res-bar .tt-res-btns{flex-wrap:nowrap;gap:10px;width:100%;justify-content:center}
.tt-res-bar .tt-btn,.tt-res-bar .tt-btn.big{min-height:54px;padding:2px 20px 6px;font-size:clamp(15px,3.6vw,22px);flex:0 1 auto;white-space:nowrap;border-radius:18px;box-shadow:0 5px 0 var(--ink)}
.tt-res-bar .tt-btn:active{transform:translateY(4px);box-shadow:0 1px 0 var(--ink)}
.tt-res-bar .tt-note{font-size:13px;margin:0}
@media (max-width:560px){
 .tt-res-bar .tt-res-btns{flex-wrap:wrap;gap:8px}
 .tt-res-bar .tt-btn{flex:1 1 40%;padding:2px 8px 6px;white-space:normal;line-height:1}
 .tt-res-bar .tt-res-btns.three .tt-btn:first-child{flex-basis:100%}
}
@media (max-height:520px){
 .tt-sel-foot{background:rgba(29,26,46,.78);border-radius:16px 16px 0 0;padding:6px 14px calc(var(--sab) + 6px);gap:12px!important;width:min(100%,900px)}
 .tt-sel-foot .tt-btn.big{min-height:48px;font-size:20px;padding:1px 26px 5px;border-radius:18px;box-shadow:0 5px 0 var(--ink)}
 .tt-sel-foot .tt-chip{min-height:42px;font-size:15px}
 .tt-sel-wrap{gap:6px}.tt-h2{font-size:26px}
}
@media (max-height:520px) and (min-width:560px){.tt-lvl-grid{grid-template-columns:1fr 1fr;gap:8px}.tt-lv .nm{font-size:17px}.tt-lv .sb{font-size:12px}.tt-lv .stars .tt-ic{font-size:14px}.tt-lv .meta{min-width:60px}.tt-lv:last-child:nth-child(odd){grid-column:1 / -1;justify-self:center;width:calc(50% - 4px)}}
/* 7 niveaux sur un téléphone en paysage : cartes compactes (sans sous-titre) pour tout voir d'un coup */
@media (max-height:430px) and (min-width:560px){.tt-lvl-grid{gap:6px;padding-top:4px}.tt-lv{padding:3px 10px 3px 8px;gap:0 9px}.tt-lv .sb{display:none}.tt-lv .no{width:34px;height:34px;font-size:18px;border-width:2.5px}.tt-lv .nm{font-size:16px}.tt-lv .stars .tt-ic{font-size:12px}.tt-lv .meta{font-size:10px;min-width:52px}.tt-lv .meta .tt-ic{font-size:20px}.tt-lv .dn{width:30px;height:30px;right:-21px;bottom:-7px}.tt-lv.dino .bd{padding-left:14px}.tt-lv .tt-new{top:-13px;font-size:11px}}
@media (max-height:520px) and (min-width:560px){.tt-res-cols{grid-template-columns:1fr 1fr;gap:14px}.tt-sel-wrap{padding-top:calc(var(--sat) + 8px)}.tt-res-wrap{padding-top:calc(var(--sat) + 6px)}}
@media (max-height:520px){
 .tt-rtbl{--rrh:30px}
 .tt-rr{font-size:14px;gap:5px;flex-wrap:nowrap;align-content:normal;padding:0 6px}
 .tt-rr .chips{order:0;flex-basis:auto;padding-left:0}
 .tt-rr .chips:empty{display:flex}
 .tt-rr .tm{min-width:4.2em}
 .tt-chip2{font-size:.68em;padding:0 5px 1px 3px}
 .tt-rhead{font-size:12px!important;letter-spacing:0}
 .tt-rr .dot{width:15px;height:15px}
 .tt-rhead{min-height:22px;padding:1px 6px 2px;font-size:13px}
 .tt-res-wrap{gap:4px}
 .tt-res-col{gap:6px}
 .tt-times{gap:6px 10px}
 .tt-times .tt-tp{--dh:20px;padding:3px 10px 3px 4px}
 .tt-times .tt-tp .lbl{font-size:11px}
 .tt-skip{font-size:12px}
 .tt-res-bar{padding:6px 14px calc(var(--sab) + 6px)}
 .tt-res-bar .tt-btn,.tt-res-bar .tt-btn.big{min-height:46px;font-size:17px;padding:1px 16px 4px}
 .tt-pod .tt-pt{width:44px}.tt-pod.p1 .tt-pt{width:50px}
 .tt-pod.p1 .blk{height:44px!important}.tt-pod.p2 .blk{height:34px!important}.tt-pod.p3 .blk{height:26px!important}
 .tt-pod .blk{font-size:18px;padding-top:0}
 .tt-msg{font-size:16px;padding:2px 12px 4px;border-width:3px}
 .tt-newrec{font-size:16px;padding:1px 12px 3px;border-width:3px}
 .tt-res-lvl{margin-top:4px;font-size:12px}
 .tt-res-title{padding-bottom:2px}
 .tt-res-title{font-size:32px}
}
/* ---- accessibilité ---- */
@media (prefers-reduced-motion:reduce){
 .tt-bulb{animation:none;background:#fff8c2;box-shadow:0 0 6px 1px #ffe14d}
 .tt-title-wrap .tt-mq,.tt-title-wrap .tt-play,.tt-newrec,.tt-pod .crown,.tt-boost.on{animation:none}
 .tt-screen{transform:none;transition:opacity .2s linear,visibility 0s linear .2s}
 .tt-screen.active{transition:opacity .2s linear,visibility 0s}
 .tt-screen.active .tt-card,.tt-res-title,.tt-msg,.tt-pod .blk{animation:none}
 .tt-card,.tt-btn,.tt-row{transition:none}
 .tt-toast{animation:tt-fade 1.8s linear both}
 .tt-cw{animation:tt-fade 1s linear both}
 @keyframes tt-fade{0%{opacity:0}12%{opacity:1}80%{opacity:1}100%{opacity:0}}
}
`;
  }

  // ---------------------------------------------------------------- afficheur 7 segments
  const SEG_ON = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
  const hseg = (x0, x1, y) => `${x0},${y} ${x0 + 4.6},${y - 4.6} ${x1 - 4.6},${y - 4.6} ${x1},${y} ${x1 - 4.6},${y + 4.6} ${x0 + 4.6},${y + 4.6}`;
  const vseg = (x, y0, y1) => `${x},${y0} ${x + 4.6},${y0 + 4.6} ${x + 4.6},${y1 - 4.6} ${x},${y1} ${x - 4.6},${y1 - 4.6} ${x - 4.6},${y0 + 4.6}`;
  const SEG_POLY = {
    a: hseg(10, 46, 6),
    g: hseg(10, 46, 48),
    d: hseg(10, 46, 90),
    f: vseg(6, 9, 45),
    b: vseg(50, 9, 45),
    e: vseg(6, 51, 87),
    c: vseg(50, 51, 87),
  };
  const DIGIT_SVG =
    '<svg viewBox="0 0 56 96" aria-hidden="true">' +
    Object.keys(SEG_POLY)
      .map((k) => `<polygon data-s="${k}" points="${SEG_POLY[k]}"/>`)
      .join('') +
    '</svg>';

  // pattern ex. "88:88.8" ; set("01:25.3") met à jour uniquement les chiffres qui changent
  function createLCD(pattern, cls) {
    const el = h('div', 'tt-lcd' + (cls ? ' ' + cls : ''));
    el.setAttribute('role', 'img');
    const cells = [];
    for (const ch of pattern) {
      if (ch === ':') {
        const c = h('span', 'tt-colon');
        c.innerHTML = '<i></i><i></i>';
        el.appendChild(c);
        cells.push(null);
      } else if (ch === '.') {
        const c = h('span', 'tt-ldot');
        c.innerHTML = '<i></i>';
        el.appendChild(c);
        cells.push(null);
      } else {
        const d = h('span', 'tt-dgw');
        d.innerHTML = DIGIT_SVG;
        el.appendChild(d);
        const polys = {};
        d.querySelectorAll('polygon').forEach((p) => (polys[p.getAttribute('data-s')] = p));
        cells.push({ polys, v: null });
      }
    }
    let last = null;
    function set(str) {
      if (str === last) return;
      last = str;
      el.setAttribute('aria-label', str);
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        if (!c) continue;
        const v = str[i];
        if (v === c.v) continue;
        c.v = v;
        const on = SEG_ON[v] || '';
        for (const k in c.polys) c.polys[k].classList.toggle('on', on.indexOf(k) >= 0);
      }
    }
    set('--:--.-');
    return { el, set };
  }

  // ---------------------------------------------------------------- enseigne à ampoules
  function createMarquee(text, cls, nTop, nSide) {
    const root = h('div', 'tt-mq ' + cls);
    const bulb = (i) => {
      const b = h('i', 'tt-bulb');
      b.style.setProperty('--i', String(i));
      return b;
    };
    const rowT = h('div', 'tt-mq-row');
    const rowB = h('div', 'tt-mq-row');
    const colL = h('div', 'tt-mq-col');
    const colR = h('div', 'tt-mq-col');
    const botStart = nTop + nSide;
    const leftStart = 2 * nTop + nSide;
    for (let j = 0; j < nTop; j++) {
      rowT.appendChild(bulb(j));
      rowB.appendChild(bulb(botStart + (nTop - 1 - j)));
    }
    for (let j = 0; j < nSide; j++) {
      colR.appendChild(bulb(nTop + j));
      colL.appendChild(bulb(leftStart + (nSide - 1 - j)));
    }
    const inner = h('div', 'tt-mq-in', h('span', 'tt-logo', text));
    root.appendChild(rowT);
    root.appendChild(h('div', 'tt-mq-mid', [colL, inner, colR]));
    root.appendChild(rowB);
    return root;
  }

  // ---------------------------------------------------------------- état
  // up / down : touches avancer / reculer brutes (utilisées pour la nage, indépendantes du gaz auto)
  const input = { throttle: 0, steer: 0, useItem: false, up: false, down: false, dive: false, rise: false, run: false };
  // actions ponctuelles (front montant) lues par main via consumeAction(name)
  const ACT = { back: false, swim: false, board: false };
  const S = {
    inited: false,
    root: null,
    cbs: {},
    characters: [],
    portraits: [],
    screens: {},
    screen: null,
    selected: 0,
    lockUntil: 0,
    muted: false,
    paused: false,
    autoGas: false,
    isTouch: false,
    cards: [],
    sndBtns: [],
    autoBtns: [],
    cdTimers: [],
    holds: [],
    hud: {},
    lastGesture: false,
  };
  const K = { up: false, down: false, left: false, right: false, dive: false, rise: false, run: false };
  const T = { left: false, right: false, gas: false, dive: false, rise: false, run: false };
  S.fsBtns = [];

  // ---------------------------------------------------------------- init
  function init(cbs) {
    if (S.inited) {
      Object.assign(S.cbs, cbs || {});
      return;
    }
    S.cbs = Object.assign({}, cbs || {});
    S.characters = (cbs && cbs.characters) || TT.Characters || [];
    if (!document.body) {
      document.addEventListener('DOMContentLoaded', () => init(cbs), { once: true });
      return;
    }
    S.inited = true;
    S.isTouch = !!(TT.isTouch && TT.isTouch());
    S.autoGas = !!store.get('autoGas', false);
    S.selected = clamp(parseInt(store.get('pilot', 0), 10) || 0, 0, Math.max(0, S.characters.length - 1));

    injectFonts();
    const style = document.createElement('style');
    style.id = 'tt-ui-style';
    style.textContent = buildCSS() + mobileCSS();
    document.head.appendChild(style);

    const root = h('div');
    root.id = 'tt-ui';
    if (S.isTouch) root.classList.add('is-touch');
    S.root = root;
    root.appendChild(buildTitle());
    root.appendChild(buildSelect());
    root.appendChild(buildLevels());
    root.appendChild(buildRace());
    root.appendChild(buildResults());
    root.appendChild(h('div', 'tt-corner', [makeFsMini(), makeSoundMini()]));
    root.appendChild(S.hud.toasts);
    // sur tactile le bouton plein écran reste visible : s'il ne peut pas marcher, il explique pourquoi
    if (!fsAvailable() && !S.isTouch) root.classList.add('no-fs');
    root.appendChild(buildRotate());
    root.appendChild((S.fsHelp = h('div', 'tt-fshelp')));
    S.fsHelp.addEventListener('click', () => S.fsHelp.classList.remove('on'));
    ensureViewportFit();
    initMobile();
    logFsSituation();
    ['fullscreenchange', 'webkitfullscreenchange'].forEach((ev) => document.addEventListener(ev, updateFs));
    document.body.appendChild(root);

    bindGlobal(root);
    applyPortraits();
    updateSelection(false);
    setAutoGas(S.autoGas, true);
    setMuted(S.muted);
    placeMinimap();
    if (MM.data) buildMinimap();
    show('title');
    checkOrientation();
    requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- mobile : paysage conseillé, plein écran
  // viewport-fit=cover pour que env(safe-area-inset-*) marche (encoches) — ajouté si la page ne l'a pas
  function ensureViewportFit() {
    try {
      let m = document.querySelector('meta[name="viewport"]');
      if (!m) {
        m = document.createElement('meta');
        m.name = 'viewport';
        m.content = 'width=device-width,initial-scale=1';
        document.head.appendChild(m);
      }
      if (!/viewport-fit/.test(m.content)) m.content += ',viewport-fit=cover';
    } catch (e) {}
  }
  const isIOS = () => /iPhone|iPod|iPad/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const inFrame = () => { try { return window.self !== window.top; } catch (e) { return true; } };
  // 'ok' | 'ios' (iPhone : pas d'API plein écran hors vidéo) | 'blocked' (iframe sans allowfullscreen) | 'none'
  function fsSituation() {
    if (fsAvailable()) return 'ok';
    const el = fsEl();
    if (!el.requestFullscreen && !el.webkitRequestFullscreen && isIOS()) return 'ios';
    if (document.fullscreenEnabled === false || document.webkitFullscreenEnabled === false) return 'blocked';
    if (isIOS()) return 'ios';
    return 'none';
  }
  function logFsSituation() {
    try {
      console.info('[TOUTATOUR] plein écran : ' + fsSituation() + ' (iframe=' + inFrame() + ', iOS=' + isIOS() + ', tactile=' + S.isTouch +
        ', fullscreenEnabled=' + document.fullscreenEnabled + ', orientation.lock=' + !!(screen.orientation && screen.orientation.lock) + ')');
    } catch (e) {}
  }
  function showFsHelp(text) {
    const el = S.fsHelp;
    if (!el) return toast(text, 'info');
    el.textContent = '';
    el.appendChild(icon('fs'));
    el.appendChild(h('span', null, text));
    el.appendChild(h('small', null, 'touche pour fermer'));
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(S.fsHelpT);
    S.fsHelpT = setTimeout(() => el.classList.remove('on'), 7000);
  }
  function lockLandscape() {
    try {
      const o = screen.orientation;
      if (o && typeof o.lock === 'function') {
        const r = o.lock('landscape');
        if (r && typeof r.catch === 'function') r.catch((e) => console.info('[TOUTATOUR] orientation.lock refusé : ' + (e && e.name)));
      }
    } catch (e) {
      console.info('[TOUTATOUR] orientation.lock indisponible');
    }
  }

  // ---- « plein jeu » : marche partout, y compris sur iPhone (pas d'API plein écran hors vidéo)
  const SITE_URL = 'https://foultre.github.io/toutatour/';
  const isStandalone = () => {
    try {
      return navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches;
    } catch (e) {
      return false;
    }
  };
  function initMobile() {
    const root = S.root;
    // tests : ?safe=gauche,droite,bas[,haut] simule les safe areas (px)
    const m = /[?&]safe=([\d.]+),([\d.]+),([\d.]+)(?:,([\d.]+))?/.exec(location.search);
    if (m) ['--sal', '--sar', '--sab', '--sat'].forEach((k, i) => root.style.setProperty(k, (+m[i + 1] || 0) + 'px'));
    // appli web sur l'écran d'accueil : déjà en plein écran, pas de bouton ni d'aide
    if (isStandalone()) root.classList.add('no-fs');
    const sync = () => syncViewport();
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', () => setTimeout(sync, 250));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', sync);
    // pas de zoom pincé (Safari iOS) ni de menu sur appui long, sur tous les écrans
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('gesturechange', (e) => e.preventDefault());
    root.addEventListener('selectstart', (e) => e.preventDefault());
    syncViewport();
  }
  // hauteur réellement visible (barres Safari incluses) + mode compact « téléphone en paysage »
  function syncViewport() {
    const vv = window.visualViewport;
    const hh = vv && vv.scale <= 1.01 ? vv.height : window.innerHeight;
    if (hh > 0) document.documentElement.style.setProperty('--tt-vh', Math.round(hh) + 'px');
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0); // iOS laisse parfois la page décalée après rotation
    const low = !!(S.isTouch && !isPortrait() && (window.innerHeight || 0) <= 450);
    if (low === !!S.lowland) return;
    S.lowland = low;
    S.root.classList.toggle('tt-lowland', low);
    if (S.hud.mmWrap) {
      placeMinimap();
      if (MM.data) buildMinimap();
    }
  }
  function setImmersive(on) {
    S.immersive = !!on;
    S.root.classList.toggle('tt-immersive', S.immersive);
    updateFs();
    syncViewport();
  }
  // bascule le mode « plein jeu » ; la petite aide n'apparaît qu'une seule fois
  function toggleImmersive(sit, helpFor) {
    setImmersive(!S.immersive);
    if (!S.immersive || S.fsTipDone || store.get('fsTip', false)) return;
    S.fsTipDone = true; // mémoire en plus du stockage (bloqué dans certaines iframes)
    store.set('fsTip', true);
    showFsTip(sit, helpFor);
  }
  function showFsTip(sit, helpFor) {
    const el = S.fsHelp;
    if (!el) return;
    const onSite = location.href.indexOf(SITE_URL) === 0;
    const link = () => {
      const a = h('a', null, SITE_URL.replace(/^https:\/\//, '').replace(/\/$/, ''));
      a.href = SITE_URL;
      a.target = '_blank';
      a.rel = 'noopener';
      return a;
    };
    el.textContent = '';
    el.appendChild(icon('fs'));
    el.appendChild(h('b', null, 'Mode plein jeu activé !'));
    if (sit === 'ios') {
      el.appendChild(h('span', 'tip', onSite
        ? ['Vrai plein écran : touche Partager puis « Sur l’écran d’accueil », et lance le jeu depuis l’icône.']
        : ['Vrai plein écran : ouvre ', link(), ' dans Safari, puis Partager → « Sur l’écran d’accueil ».']));
      el.appendChild(h('span', 'tip2', 'Sinon, dans Safari : bouton « aA » ou « ⋯ » près de l’adresse → « Masquer la barre d’outils ».'));
    } else if (!onSite) {
      el.appendChild(h('span', 'tip', ['Vrai plein écran : ouvre ', link(), ' dans le navigateur.']));
    } else el.appendChild(h('span', 'tip', helpFor ? helpFor(sit) : ''));
    el.appendChild(h('small', null, 'touche pour fermer'));
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
    clearTimeout(S.fsHelpT);
    S.fsHelpT = setTimeout(() => el.classList.remove('on'), 15000);
  }

  // CSS « téléphone en paysage » (#tt-ui.tt-lowland : tactile, hauteur ≤ 450 px) et « plein jeu »
  function mobileCSS() {
    const L = '#tt-ui.tt-lowland';
    return `
/* ---- mobile : plein jeu, pas de défilement ni de rebond ---- */
html{height:100%;overflow:hidden;overscroll-behavior:none;-webkit-text-size-adjust:100%}
body{position:fixed;left:0;top:0;width:100%;height:100%;overflow:hidden;overscroll-behavior:none;-webkit-touch-callout:none}
#tt-ui{bottom:auto;height:var(--tt-vh,100%)}
#tt-ui.no-fs .tt-rot-box .tt-btn{display:none}
#tt-ui.tt-immersive .tt-tp.rec,#tt-ui.tt-immersive .tt-hud-mq,#tt-ui.tt-immersive .tt-title-wrap>.tt-help{display:none}
.tt-fshelp .out,.tt-rot-box .tt-btn .out{display:none}
.tt-fshelp .tip{font-weight:600;font-size:15px}
.tt-fshelp .tip2{font-weight:600;font-size:13px;opacity:.8}
.tt-fshelp a{color:#1460c8;text-decoration:underline;font-weight:800;pointer-events:auto}

/* ---- téléphone en paysage : HUD compact, zones de pouce dégagées ---- */
${L}{--tb:62px;--gb:84px;--ib:56px;--sp:70px;--dh:18px;--dh2:13px;--rh:20px;--rf:12px;--mmw:118px;--mmh:70px;
 --ccw:max(200px,calc(100vw - 2 * (max(var(--sal),var(--sar)) + 214px)))}
${L} .tt-prog{top:calc(var(--sat) + 5px);height:12px;border-width:2.5px;right:calc(var(--sar) + 36px)}
${L} .tt-prog-mark{width:16px;height:16px;margin:-8px 0 0 -8px;border-width:2.5px}
${L} .tt-prog-flag{width:22px;height:22px;right:-30px;top:-6px}
${L} .tt-timebox{top:calc(var(--sat) + 24px);left:calc(var(--sal) + 8px);gap:4px}
${L} .tt-tp{gap:6px;padding:3px 8px 3px 3px;border-width:2.5px;border-radius:10px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-tp .lbl{font-size:11px;letter-spacing:.08em}
${L} .tt-tp .lw{flex-direction:row;align-items:center;gap:4px}
${L} .tt-tp.rec{margin-left:0}
${L} .tt-tp.rec .lbl{font-size:9px}
${L} .tt-lcd{border-width:2px;border-radius:6px}
${L} .tt-adjbadge{font-size:11px}
${L} .tt-adjfly{font-size:30px}
${L} .tt-gatepill{margin-left:0;gap:4px;padding:1px 9px 2px 5px;font-size:12px;border-width:2.5px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-gatepill .tt-ic{font-size:16px}
${L} .tt-air{padding:2px 8px 3px;font-size:11px;border-width:2.5px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-air .bar{width:70px;height:10px}
${L} #tt-race>.tt-mm{left:calc(var(--sal) + 38px + var(--tb) * 2);bottom:calc(var(--sab) + 12px);border-width:2.5px;border-radius:8px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-hud-mq{top:calc(var(--sat) + 23px)}
${L} .tt-hud-mq .tt-mq{display:none}
${L} .tt-lvl{margin-top:0;max-width:var(--ccw);overflow:hidden;text-overflow:ellipsis;font-size:11px;padding:1px 10px 2px}
${L} .tt-compass{top:calc(var(--sat) + 46px);gap:6px}
${L} .tt-cchip{font-size:12px;padding:0 8px 1px 2px;border-width:2.5px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-cchip .rot{width:22px;height:22px}
${L} .tt-prompt{top:calc(var(--sat) + 76px);bottom:auto;max-width:var(--ccw);font-size:13px;padding:2px 10px 3px;gap:4px;border-width:2.5px;border-radius:12px;box-shadow:2px 3px 0 var(--ink);flex-wrap:nowrap;white-space:nowrap;overflow:hidden}
${L} .tt-prompt kbd.tt-key{height:20px;min-width:20px;font-size:11px}
@media (max-width:719px){${L} .tt-prompt{font-size:11px;padding:2px 8px 3px}}
${L} .tt-toasts{top:calc(var(--sat) + 124px);gap:6px}
${L} .tt-toast{max-width:var(--ccw);font-size:16px;padding:3px 12px 5px 8px;border-width:3px;border-radius:16px;box-shadow:3px 4px 0 var(--ink)}
${L} .tt-toast::after{display:none}
${L} .tt-toast:not(:last-child){display:none}
${L} .tt-right{top:calc(var(--sat) + 23px);right:calc(var(--sar) + 8px);gap:5px}
${L} .tt-btns{order:-1;gap:6px}
${L} .tt-btns .tt-mini{width:44px;height:44px;border-width:2.5px;box-shadow:0 3px 0 var(--ink)}
${L} .tt-btns .tt-mini .tt-ic{font-size:21px}
${L} .tt-rank{width:148px;border-width:2.5px;border-radius:10px;box-shadow:2px 3px 0 var(--ink)}
${L} .tt-rank-h{font-size:9.5px;padding:1px 0 2px}
${L} .tt-row{gap:4px;padding:0 5px;border-bottom-width:1.5px}
${L} .tt-row.cx-hide{display:none}
${L} .tt-row.cx-me{transform:translateY(calc(var(--rh) * 3))!important}
${L} .tt-minis{gap:3px}
${L} .tt-mt{font-size:11px;padding:1px 7px 2px 4px;border-width:2px;box-shadow:1px 2px 0 var(--ink)}
${L} .tt-mt .tt-ic{font-size:14px}
${L} .tt-mt:nth-last-child(n+3){display:none}
${L} .tt-speedo{bottom:calc(var(--sab) + 10px)}
/* téléphone : écran dégagé — ni classement, ni minimap, ni bulles/alertes/invites */
${L} .tt-rank,${L} .tt-mm,${L} .tt-toasts,${L} .tt-minis,${L} .tt-prompt{display:none!important}
/* …ni temps, ni record, ni portes, ni nom du niveau (la jauge AIR de plongée reste), ni bulles de dialogue (la voix reste) */
${L} .tt-timebox>:not(.tt-air),${L} .tt-hud-mq,body:has(${L}) .tt-talk{display:none!important}
${L} .tt-boost{font-size:12px;padding:2px 10px 3px;border-width:2.5px}
${L} .tt-boost .tt-ic{font-size:16px}
${L} .tt-tbtn{bottom:calc(var(--sab) + 12px);border-width:3px;border-radius:20px;box-shadow:0 5px 0 var(--ink),0 8px 10px rgba(29,26,46,.2)}
${L} .tt-tl{left:calc(var(--sal) + 14px)}
${L} .tt-trb{left:calc(var(--sal) + 26px + var(--tb))}
${L} .tt-gas{right:calc(var(--sar) + 12px);border-radius:50%;font-size:19px;letter-spacing:0}
${L} .tt-touch .tt-itembtn{--ib:56px;right:calc(var(--sar) + 24px + var(--gb));bottom:calc(var(--sab) + 12px + (var(--gb) - var(--ib)) / 2);font-size:11px}
${L} .tt-run{width:56px;height:56px;font-size:11px;right:calc(var(--sar) + 34px + var(--gb) + var(--ib));bottom:calc(var(--sab) + 26px)}
${L} .tt-ctx{left:calc(var(--sal) + 14px);bottom:calc(var(--sab) + 22px + max(var(--tb), var(--mmh)));flex-wrap:wrap;align-content:flex-start;max-height:94px;gap:6px 8px}
${L} .tt-cbtn{height:44px;font-size:14px;padding:0 10px 2px 7px;gap:5px;border-width:3px;border-radius:14px;box-shadow:0 4px 0 var(--ink)}
${L} .tt-cbtn .tt-ic{font-size:20px}
${L} .tt-cw{width:150px;height:150px}
${L} .tt-cw.go{width:min(330px,var(--ccw))}
${L} .tt-cn{font-size:96px}
${L} .tt-cw.go .tt-cn{font-size:44px}
${L} .tt-cdtitle,${L} .tt-cdtitle.welcome{top:calc(var(--sat) + 100px)}
/* grands écrans (iPad, ordinateur) : badge NOUVEAU dans l'espacement, accueil sous l'enseigne, boutons contextuels sur 2 lignes max */
@media (min-width:760px) and (min-height:700px){#tt-ui .tt-lv .tt-new{top:-11px}}
/* 10 niveaux : 3 colonnes sur grand écran (tout tient sans défiler), dernière carte seule au milieu */
@media (min-width:1000px) and (min-height:521px){
 #tt-ui .tt-lvl-grid{grid-template-columns:repeat(3,1fr);max-width:1180px;gap:18px 14px}
 #tt-ui .tt-lv:last-child:nth-child(odd){grid-column:auto;justify-self:stretch;width:auto}
 #tt-ui .tt-lv:last-child:nth-child(3n+1){grid-column:2}
 #tt-ui .tt-lv{padding:12px 12px 12px 12px;gap:4px 10px}#tt-ui .tt-lv .nm{font-size:19px}#tt-ui .tt-lv .sb{font-size:13px}#tt-ui .tt-lv .no{width:54px;height:54px;font-size:27px}
}
#tt-ui:not(.tt-lowland) .tt-cdtitle.welcome{top:max(calc(var(--sat) + 150px),22%)}
#tt-ui:not(.tt-lowland) .tt-ctx{flex-wrap:wrap;align-content:flex-start;max-height:120px}
${L} .tt-cdtitle .t,${L} .tt-cdtitle.welcome .t{font-size:20px;max-width:var(--ccw)}
/* écrans : coin son / plein écran, pilotes, niveaux */
${L} .tt-corner{top:calc(var(--sat) + 6px);gap:6px}
${L} .tt-corner .tt-mini{width:44px;height:44px}
${L} .tt-sel-wrap{padding-top:calc(var(--sat) + 6px)}
${L} .tt-grid{padding-top:12px}
${L} .tt-lvl-grid{row-gap:10px}
${L} .tt-lv .tt-new{top:-7px;right:3px;font-size:9px;padding:0 6px 1px;border-width:2px;transform:rotate(3deg);animation:none}
${L} .tt-lv:has(.tt-new) .meta>span:first-child{visibility:hidden}
@media (min-width:800px){
 ${L} .tt-lvl-grid{grid-template-columns:repeat(3,1fr);column-gap:8px}
 ${L} .tt-lvl-grid .tt-lv:last-child:nth-child(odd){grid-column:auto;justify-self:stretch;width:auto}
 ${L} .tt-lvl-grid .tt-lv:last-child:nth-child(3n+1){grid-column:2}
 ${L} .tt-lv .nm{font-size:14.5px}
}
`;
  }

  // overlay « Tourne ton téléphone » (tactile en portrait)
  function buildRotate() {
    const ov = h('div', 'tt-rotate');
    const ph = h('div', 'tt-rot-ph');
    ph.innerHTML = '<svg viewBox="0 0 120 120" aria-hidden="true"><g class="ph"><rect x="38" y="14" width="44" height="80" rx="9" fill="#fff3e0" stroke="#1d1a2e" stroke-width="5"/>' +
      '<rect x="45" y="24" width="30" height="56" rx="3" fill="#2fb8d6" stroke="#1d1a2e" stroke-width="2.5"/><path d="M48 66q6-6 12 0t12 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="60" cy="87" r="3" fill="#1d1a2e"/></g><path class="ar" d="M98 44a40 40 0 0 1-8 46" fill="none" stroke="#ffd23f" stroke-width="7" stroke-linecap="round"/>' +
      '<path class="ar" d="M80 86l10 6 2-12" fill="none" stroke="#ffd23f" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const fs = h('button', 'tt-btn green', [icon('fs'), 'PLEIN ÉCRAN']);
    fs.type = 'button';
    fs.addEventListener('click', toggleFullscreen);
    const go = h('button', 'tt-rot-skip', 'Continuer en portrait');
    go.type = 'button';
    go.addEventListener('click', () => {
      S.rotSkip = true;
      checkOrientation();
    });
    ov.appendChild(h('div', 'tt-rot-box', [ph, h('div', 'tt-rot-t', 'Tourne ton téléphone ↻'), h('div', 'tt-rot-s', 'Le jeu se joue en paysage (à l’horizontale)'), fs, go]));
    S.rotEl = ov;
    return ov;
  }
  const isPortrait = () => (window.innerHeight || 0) > (window.innerWidth || 0) * 1.05;
  function checkOrientation() {
    if (!S.inited || !S.rotEl) return;
    const port = S.isTouch && isPortrait();
    const show = port && !S.rotSkip;
    if (show !== S.rotOn) {
      S.rotOn = show;
      S.rotEl.classList.toggle('on', show);
      console.info('[TOUTATOUR] orientation : ' + (port ? 'portrait' : 'paysage') + (show ? ' → overlay' : ''));
    }
    // course : pause auto en portrait, reprise au retour en paysage
    if (show && S.screen === 'race' && !S.paused && !S.cdActive) {
      togglePause(true);
      S.rotPaused = S.paused;
    } else if (!port && S.rotPaused) {
      S.rotPaused = false;
      if (S.screen === 'race' && S.paused) {
        clearTimeout(S.rotT);
        S.rotT = setTimeout(() => {
          if (S.screen === 'race' && S.paused && !(S.isTouch && isPortrait())) {
            togglePause(false);
            toast('C’est reparti !', 'info');
          }
        }, 450);
      }
    }
  }

  function injectFonts() {
    try {
      if (document.getElementById('tt-fonts')) return;
      const pre = document.createElement('link');
      pre.rel = 'preconnect';
      pre.href = 'https://fonts.googleapis.com';
      const pre2 = document.createElement('link');
      pre2.rel = 'preconnect';
      pre2.href = 'https://fonts.gstatic.com';
      pre2.crossOrigin = 'anonymous';
      const link = document.createElement('link');
      link.id = 'tt-fonts';
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;800&family=Cinzel+Decorative:wght@700;900&display=swap';
      document.head.appendChild(pre);
      document.head.appendChild(pre2);
      document.head.appendChild(link);
      link.addEventListener('load', () => {
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => MM.data && buildMinimap());
      });
    } catch (e) {}
  }

  // ---------------------------------------------------------------- écran titre
  function buildTitle() {
    const scr = h('div', 'tt-screen tt-modal scroll');
    scr.id = 'tt-title';
    const logo = createMarquee('TOUTATOUR', 'big', 14, 3);
    const sub = h('p', 'tt-sub', 'La course de jet ski !');
    const play = h('button', 'tt-btn green big tt-play', 'JOUER');
    play.type = 'button';
    play.setAttribute('data-autofocus', '');
    play.addEventListener('click', () => {
      sfx('click');
      if (!lockOk()) return;
      call('onStart');
    });
    const tools = h('div', 'tt-tools');
    tools.appendChild(makeSoundChip());
    tools.appendChild(makeAutoChip());
    tools.appendChild(makeFsChip());

    scr.appendChild(h('div', 'tt-title-wrap', [logo, sub, play, tools, makeHelp()]));
    S.screens.title = scr;
    return scr;
  }

  // aide des commandes (écran titre + pause)
  function makeHelp(cls) {
    const help = h('div', 'tt-help' + (cls ? ' ' + cls : ''));
    help.appendChild(h('span', 'hl', 'Commandes'));
    const k = (t) => h('kbd', 'tt-key', t);
    const b = (t) => h('b', null, t);
    if (!S.isTouch) {
      help.appendChild(h('div', 'line', [k('↑'), b('avancer'), k('←'), k('→'), b('tourner'), k('↓'), b('freiner')]));
      help.appendChild(h('div', 'line', [k('ESPACE'), b('objet'), h('span', null, '(ou retour à la porte ratée)')]));
      help.appendChild(h('div', 'line', [k('R'), b('revenir sur le parcours'), k('N'), b('nager')]));
      help.appendChild(h('div', 'line', [k('E'), b('remonter sur le jet ski'), h('span', null, 'ou'), b('monter sur une tortue'), h('span', null, '(E pour descendre)')]));
      help.appendChild(h('div', 'line', [k('O'), b('gaz auto'), k('P'), b('pause'), k('F'), b('plein écran')]));
    } else {
      help.appendChild(h('div', 'line', [h('span', null, 'Sur l’écran : '), b('◀ ▶'), h('span', null, 'pour tourner, '), b('GAZ'), h('span', null, 'pour avancer')]));
      help.appendChild(h('div', 'line', [b('NAGER'), h('span', null, '·'), b('REMONTER'), h('span', null, '·'), b('TORTUE'), h('span', null, '·'), b('REVENIR'), h('span', null, ': ces boutons apparaissent quand c’est utile')]));
    }
    return help;
  }

  function makeSoundChip() {
    const b = h('button', 'tt-chip tt-snd');
    b.type = 'button';
    b.setAttribute('aria-label', 'Activer ou couper le son');
    b.appendChild(icon('sound'));
    b.appendChild(h('span', 'lbl', 'Son'));
    b.appendChild(h('span', 'state', 'oui'));
    b.addEventListener('click', onSoundClick);
    S.sndBtns.push(b);
    return b;
  }
  function makeFsChip() {
    const b = h('button', 'tt-chip tt-fs');
    b.type = 'button';
    b.setAttribute('aria-label', 'Plein écran');
    b.appendChild(icon('fs'));
    b.appendChild(h('span', 'lbl', 'Plein écran'));
    b.addEventListener('click', toggleFullscreen);
    S.fsBtns.push(b);
    return b;
  }
  function makeFsMini() {
    const b = h('button', 'tt-mini tt-fs');
    b.type = 'button';
    b.setAttribute('aria-label', 'Plein écran (touche F)');
    b.appendChild(icon('fs'));
    b.addEventListener('click', toggleFullscreen);
    S.fsBtns.push(b);
    return b;
  }
  function makeSoundMini() {
    const sound = h('button', 'tt-mini tt-snd');
    sound.type = 'button';
    sound.setAttribute('aria-label', 'Son');
    sound.appendChild(icon('sound'));
    sound.addEventListener('click', onSoundClick);
    S.sndBtns.push(sound);
    return sound;
  }
  const fsEl = () => document.documentElement;
  const fsAvailable = () => !!(fsEl().requestFullscreen || fsEl().webkitRequestFullscreen) && document.fullscreenEnabled !== false;
  const fsActive = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function updateFs() {
    const on = fsActive() || !!S.immersive;
    S.fsBtns.forEach((b) => b.classList.toggle('isfs', on));
  }
  function toggleFullscreen() {
    sfx('click');
    const sit = fsSituation();
    const helpFor = (k) => (k === 'ios'
      ? 'Sur iPhone, le plein écran n’existe pas dans Safari : tourne le téléphone en paysage. Astuce : Partager → « Sur l’écran d’accueil ».'
      : k === 'blocked'
        ? 'Plein écran bloqué par la page : ouvre le jeu en plein écran depuis le menu de la page.'
        : 'Plein écran indisponible ici : tourne le téléphone en paysage.');
    if (S.immersive && !fsActive()) return setImmersive(false);
    if (sit !== 'ok') {
      console.info('[TOUTATOUR] plein écran demandé : ' + sit);
      return toggleImmersive(sit, helpFor);
    }
    const fail = (e) => {
      console.info('[TOUTATOUR] plein écran refusé : ' + (e && (e.name || e.message)));
      toggleImmersive(inFrame() ? 'blocked' : 'none', helpFor);
    };
    try {
      let r;
      if (fsActive()) r = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen && document.webkitExitFullscreen();
      else {
        r = fsEl().requestFullscreen ? fsEl().requestFullscreen({ navigationUI: 'hide' }) : fsEl().webkitRequestFullscreen();
        if (r && typeof r.then === 'function') r.then(lockLandscape, fail);
        else setTimeout(lockLandscape, 300);
        return;
      }
      if (r && typeof r.catch === 'function') r.catch(fail);
    } catch (e) {
      fail(e);
    }
  }
  function makeAutoChip() {
    const b = h('button', 'tt-chip');
    b.type = 'button';
    b.appendChild(icon('auto'));
    b.appendChild(h('span', 'lbl', 'Gaz auto'));
    b.appendChild(h('span', 'state', 'non'));
    b.addEventListener('click', () => {
      sfx('click');
      setAutoGas(!S.autoGas);
    });
    S.autoBtns.push(b);
    return b;
  }

  // ---------------------------------------------------------------- sélection
  function buildSelect() {
    const scr = h('div', 'tt-screen tt-modal scroll');
    scr.id = 'tt-select';
    const grid = h('div', 'tt-grid');
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', 'Choisis ton pilote');
    S.grid = grid;
    S.characters.forEach((c, i) => {
      const card = h('button', 'tt-card');
      card.type = 'button';
      card.setAttribute('role', 'radio');
      card.style.setProperty('--i', String(i));
      card.style.setProperty('--cc', toCss(c.color));
      const pt = h('div', 'tt-pt', h('span', 'ini', (c.name || '?').charAt(0).toUpperCase()));
      const txt = h('div', 'txt', [h('div', 'nm', c.name || ''), h('div', 'tg', c.tagline || '')]);
      card.appendChild(pt);
      card.appendChild(txt);
      card.addEventListener('click', () => selectIndex(i, false));
      card.addEventListener('dblclick', (e) => e.preventDefault());
      grid.appendChild(card);
      S.cards.push({ card, pt, img: null });
    });
    const go = h('button', 'tt-btn green big', "C'EST PARTI !");
    go.type = 'button';
    go.addEventListener('click', confirmSelect);
    S.goBtn = go;
    const foot = h('div', 'tt-sel-foot', go);
    scr.appendChild(h('div', 'tt-sel-wrap', [h('h2', 'tt-h2', 'Choisis ton pilote !'), grid, foot]));
    S.screens.select = scr;
    return scr;
  }

  function selectIndex(i, focus) {
    const n = S.cards.length;
    if (!n) return;
    i = clamp(i, 0, n - 1);
    const changed = i !== S.selected;
    S.selected = i;
    updateSelection(true);
    if (changed) sfx('select');
    if (focus) {
      const c = S.cards[i].card;
      try {
        c.focus({ preventScroll: true });
        c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (e) {}
    }
  }
  function updateSelection() {
    S.cards.forEach((c, i) => {
      const on = i === S.selected;
      c.card.classList.toggle('sel', on);
      c.card.setAttribute('aria-checked', on ? 'true' : 'false');
      c.card.tabIndex = on ? 0 : -1;
    });
  }
  function confirmSelect() {
    if (!lockOk()) return;
    store.set('pilot', S.selected);
    sfx('click');
    call('onSelect', S.selected);
  }
  function lockOk() {
    const now = performance.now();
    if (now < S.lockUntil) return false;
    S.lockUntil = now + 600;
    return true;
  }
  function call(name, arg) {
    try {
      const f = S.cbs[name];
      if (typeof f === 'function') return f(arg);
    } catch (e) {
      console.error('[TT.UI] ' + name, e);
    }
  }

  function setPortraits(list) {
    S.portraits = Array.isArray(list) ? list.slice() : [];
    if (S.inited) applyPortraits();
  }
  function applyPortraits() {
    S.cards.forEach((c, i) => {
      const src = S.portraits[i];
      if (!src) return;
      if (!c.img) {
        c.img = document.createElement('img');
        c.img.alt = '';
        c.img.draggable = false;
        c.pt.appendChild(c.img);
      }
      if (c.img.getAttribute('src') !== src) c.img.src = src;
      c.pt.classList.add('has-img');
    });
  }

  // ---------------------------------------------------------------- HUD de course
  const MM = { boats: null, data: null, bg: null, view: null, ctx: null, w: 0, h: 0, last: 0, tf: null };

  function buildRace() {
    const scr = h('div', 'tt-screen');
    scr.id = 'tt-race';
    const H = S.hud;

    // barre de progression
    const prog = h('div', 'tt-prog');
    const inn = h('div', 'tt-prog-in', (H.progFill = h('div', 'tt-prog-fill')));
    prog.appendChild(inn);
    const flag = h('span', 'tt-prog-flag');
    flag.innerHTML = ICON.flag;
    prog.appendChild(flag);
    prog.appendChild((H.progMark = h('div', 'tt-prog-mark')));
    scr.appendChild(prog);

    // temps + record + minimap (compact)
    H.timeLCD = createLCD('88:88.8', '');
    H.recLCD = createLCD('88:88.8', 'rec small');
    H.timePanel = h('div', 'tt-tp', [H.timeLCD.el, h('div', 'lw', [h('span', 'lbl', 'TEMPS')])]);
    H.gateTxt = h('span', null, 'Portes 0/0');
    H.gatePill = h('div', 'tt-gatepill hide', [icon('gate'), H.gateTxt]);
    H.airBar = h('i');
    H.air = h('div', 'tt-air', [h('span', null, 'AIR'), h('div', 'bar', [H.airBar])]);
    H.timebox = h('div', 'tt-timebox', [H.timePanel, h('div', 'tt-tp rec', [H.recLCD.el, h('span', 'lbl', 'RECORD')]), H.gatePill, H.air]);
    scr.appendChild(H.timebox);

    // enseigne centrale
    const mq = createMarquee('TOUTATOUR', 'small', 9, 1);
    H.lvl = h('div', 'tt-lvl');
    const mqw = h('div', 'tt-hud-mq', [mq, H.lvl]);
    scr.appendChild(mqw);

    // classement + boutons discrets
    H.rankList = h('div', 'tt-rank-list');
    const rank = h('div', 'tt-rank', [h('div', 'tt-rank-h', 'CLASSEMENT'), H.rankList]);
    H.rows = [];
    H.rowKey = '';
    const sound = h('button', 'tt-mini tt-snd');
    sound.type = 'button';
    sound.setAttribute('aria-label', 'Son');
    sound.appendChild(icon('sound'));
    sound.addEventListener('click', onSoundClick);
    S.sndBtns.push(sound);
    const btns = h('div', 'tt-btns');
    H.pauseBtn = h('button', 'tt-mini');
    H.pauseBtn.type = 'button';
    H.pauseBtn.setAttribute('aria-label', 'Pause');
    H.pauseBtn.appendChild(icon('pause'));
    H.pauseBtn.addEventListener('click', () => togglePause());
    const autoMini = h('button', 'tt-mini txt');
    autoMini.type = 'button';
    autoMini.setAttribute('aria-label', 'Gaz automatique');
    autoMini.textContent = 'AUTO';
    autoMini.addEventListener('click', () => {
      sfx('click');
      setAutoGas(!S.autoGas);
    });
    S.autoBtns.push(autoMini);
    if (!S.isTouch) autoMini.style.display = 'none';
    btns.appendChild(autoMini);
    btns.appendChild(H.pauseBtn);
    btns.appendChild(makeFsMini());
    btns.appendChild(sound);
    H.minis = h('div', 'tt-minis');
    scr.appendChild(h('div', 'tt-right', [rank, btns, H.minis]));

    // minimap
    H.mmWrap = h('div', 'tt-mm empty');
    H.mmCanvas = h('canvas');
    H.mmCanvas.setAttribute('aria-label', 'Carte du parcours');
    H.mmWrap.appendChild(H.mmCanvas);
    scr.appendChild(H.mmWrap);
    MM.view = H.mmCanvas;

    // compteur de vitesse
    const C = 2 * Math.PI * 36;
    const arc = C * 0.75;
    H.arcLen = arc;
    H.arcC = C;
    const sp = h('div', 'tt-speedo');
    sp.innerHTML =
      '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" fill="#fff3e0" stroke="#1d1a2e" stroke-width="4"/>' +
      `<circle cx="50" cy="50" r="36" fill="none" stroke="#e6d2b3" stroke-width="9" stroke-linecap="round" stroke-dasharray="${arc} ${C}" transform="rotate(135 50 50)"/>` +
      `<circle class="val" cx="50" cy="50" r="36" fill="none" stroke="#f6c744" stroke-width="9" stroke-linecap="round" stroke-dasharray="0 ${C}" transform="rotate(135 50 50)"/>` +
      '<circle cx="50" cy="50" r="36" fill="none" stroke="#1d1a2e" stroke-width="1" stroke-opacity=".25" stroke-dasharray="1.5 7.4" transform="rotate(135 50 50) scale(1)" style="display:none"/></svg>';
    H.arcVal = sp.querySelector('.val');
    H.spNum = h('div', 'tt-sp-n', '0');
    sp.appendChild(h('div', 'tt-sp-c', [H.spNum, h('div', 'tt-sp-u', 'KM/H')]));
    H.boost = h('div', 'tt-boost');
    H.boostBar = h('i');
    H.boost.appendChild(h('div', 'row', [icon('bolt'), h('span', null, 'SUPERVITESSE')]));
    H.boost.appendChild(h('div', 'bar', H.boostBar));
    sp.appendChild(H.boost);
    scr.appendChild(sp);

    // toasts + compte à rebours + contrôles tactiles + pause
    H.toasts = h('div', 'tt-toasts'); // rattaché à la racine par init (visible sur tous les écrans)
    H.count = h('div', 'tt-count');
    scr.appendChild(H.count);
    // case objet (desktop) + flèche « porte ratée »
    H.itemIco = h('span', 'ico');
    H.item = h('div', 'tt-item', [h('span', 'em', 'OBJET'), H.itemIco, h('span', 'key', [h('kbd', 'tt-key', 'ESPACE')])]);
    H.item.setAttribute('aria-label', "Objet à utiliser avec la barre d'espace");
    scr.appendChild(H.item);
    // boussoles discrètes en haut de l'écran : porte ratée / vortex, et jet ski quand on l'a quitté
    H.gateRot = h('div', 'rot');
    H.gateRot.innerHTML = ICON.compass;
    H.gateLbl = h('span', 'lb', 'Porte ratée');
    H.gateArrow = h('div', 'tt-cchip gate tt-gatearrow', [H.gateRot, H.gateLbl]);
    H.skiRot = h('div', 'rot');
    H.skiRot.innerHTML = ICON.compass;
    H.skiDist = h('span', 'd', '');
    H.skiArrow = h('div', 'tt-cchip ski tt-skiarrow', [H.skiRot, h('span', 'lb', 'Jet ski'), H.skiDist]);
    H.skiArrow.setAttribute('aria-label', 'Direction de ton jet ski');
    scr.appendChild(h('div', 'tt-compass', [H.skiArrow, H.gateArrow]));
    // invite contextuelle (« R : revenir sur le parcours », « E : remonter sur le jet ski »…)
    H.prompt = h('div', 'tt-prompt');
    H.prompt.setAttribute('aria-live', 'polite');
    scr.appendChild(H.prompt);
    scr.appendChild(buildTouch());
    H.pause = h('div', 'tt-pause');
    const rs = h('button', 'tt-btn green big', [icon('play'), 'REPRENDRE']);
    rs.type = 'button';
    rs.addEventListener('click', () => togglePause(false));
    const rst = h('button', 'tt-btn coral', 'RECOMMENCER');
    rst.type = 'button';
    rst.addEventListener('click', () => {
      togglePause(false);
      sfx('click');
      call('onRestart');
    });
    const mn = h('button', 'tt-btn cream', 'MENU');
    mn.type = 'button';
    mn.addEventListener('click', () => {
      togglePause(false);
      sfx('click');
      call('onMenu');
    });
    H.pauseFocus = rs;
    H.pause.appendChild(h('h3', null, 'PAUSE'));
    H.pause.appendChild(h('div', 'pbox', [rs, rst, mn]));
    H.pause.appendChild(makeHelp('tt-phelp'));
    scr.appendChild(H.pause);

    H.cache = { time: null, rec: null, speed: -1, boost: false, prog: -1, markCol: '', item: null, gp: -1, gt: -1, arrow: null, lvl: '', adjP: 0, skiOn: false, skiA: -1, skiCode: -1, skiColor: null, arrowLabel: null };
    S.screens.race = scr;
    return scr;
  }

  function buildTouch() {
    const box = h('div', 'tt-touch');
    const mkBtn = (cls, kids, label) => {
      const b = h('button', 'tt-tbtn ' + cls, kids);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      return b;
    };
    const bl = mkBtn('tt-tl', icon('left'), 'Tourner à gauche');
    const br = mkBtn('tt-trb', icon('right'), 'Tourner à droite');
    const gas = mkBtn('tt-gas', [h('span', 'gl', 'GAZ'), h('small', 'gs', '')], 'Gaz');
    S.hud.gas = gas;
    S.hud.gasLbl = gas.querySelector('.gl');
    S.hud.gasSub = gas.querySelector('.gs');
    const ib = mkBtn('tt-itembtn', [h('span', 'em', 'OBJET'), h('span', 'ico')], "Utiliser l'objet");
    S.hud.itemBtn = ib;
    S.hud.itemBtnIco = ib.querySelector('.ico');
    const steer = h('div', 'tt-steer');
    box.appendChild(steer);
    box.appendChild(bl);
    box.appendChild(br);
    box.appendChild(gas);
    box.appendChild(ib);
    const run = mkBtn('tt-run', [h('span', null, 'COURIR')], 'Courir');
    S.hud.runBtn = run;
    box.appendChild(run);
    // boutons contextuels (visibles seulement quand ils servent)
    const mkCtx = (cls, ic, label, act) => {
      const b = h('button', 'tt-cbtn ' + cls, [icon(ic), h('span', null, label)]);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      S.holds.push(bindHold(b, (v) => v && fireAction(act)));
      return b;
    };
    S.hud.ctxSwim = mkCtx('swim', 'swim', 'NAGER', 'swim');
    S.hud.ctxBoard = mkCtx('board', 'board', 'REMONTER', 'board');
    S.hud.ctxBack = mkCtx('back', 'back', 'REVENIR', 'back');
    const mkHold = (cls, ic, label) => {
      const b = h('button', 'tt-cbtn ' + cls, [icon(ic), h('span', null, label)]);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      return b;
    };
    S.hud.ctxDive = mkHold('dive', 'swim', 'PLONGER');
    S.hud.ctxRise = mkHold('rise', 'board', 'REMONTER');
    box.appendChild(h('div', 'tt-ctx', [S.hud.ctxBoard, S.hud.ctxSwim, S.hud.ctxBack, S.hud.ctxDive, S.hud.ctxRise]));
    S.holds.push(bindHold(S.hud.ctxDive, (v) => (T.dive = v)));
    S.holds.push(bindHold(S.hud.ctxRise, (v) => (T.rise = v)));
    S.holds.push(bindHold(ib, (v) => v && fireUseItem()));
    S.holds.push(bindSteer(steer, bl, br));
    S.holds.push(bindHold(gas, (v) => (T.gas = v)));
    S.holds.push(bindHold(run, (v) => (T.run = v)));
    return box;
  }

  function bindHold(el, onChange) {
    const ids = new Set();
    const refresh = () => {
      const on = ids.size > 0;
      el.classList.toggle('down', on);
      onChange(on);
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      ids.add(e.pointerId);
      refresh();
    });
    const up = (e) => {
      if (ids.delete(e.pointerId)) refresh();
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('dragstart', (e) => e.preventDefault());
    return {
      release() {
        if (ids.size) {
          ids.clear();
          refresh();
        }
      },
    };
  }
  // gauche / droite : chaque doigt posé dans la zone vaut le côté de la flèche la plus proche (milieu entre les deux),
  // recalculé quand il glisse (marge de 8 px pour ne pas clignoter sur la frontière)
  function bindSteer(zone, bl, br) {
    const side = new Map(); // pointerId → -1 (gauche) | 1 (droite)
    const refresh = () => {
      let l = false, r = false;
      side.forEach((v) => { if (v < 0) l = true; else r = true; });
      bl.classList.toggle('down', l);
      br.classList.toggle('down', r);
      T.left = l;
      T.right = r;
    };
    const pick = (e) => {
      const a = bl.getBoundingClientRect(), b = br.getBoundingClientRect();
      const mid = (a.right + b.left) / 2, cur = side.get(e.pointerId);
      const v = cur === -1 ? (e.clientX > mid + 8 ? 1 : -1) : cur === 1 ? (e.clientX < mid - 8 ? -1 : 1) : e.clientX < mid ? -1 : 1;
      if (v !== cur) { side.set(e.pointerId, v); refresh(); }
    };
    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        zone.setPointerCapture(e.pointerId);
      } catch (_) {}
      pick(e);
    });
    zone.addEventListener('pointermove', (e) => { if (side.has(e.pointerId)) pick(e); });
    const up = (e) => {
      if (side.delete(e.pointerId)) refresh();
    };
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
    zone.addEventListener('lostpointercapture', up);
    zone.addEventListener('contextmenu', (e) => e.preventDefault());
    return {
      release() {
        if (side.size) {
          side.clear();
          refresh();
        }
      },
    };
  }
  function releaseAll() {
    S.holds.forEach((x) => x.release());
    K.up = K.down = K.left = K.right = K.dive = K.rise = K.run = false;
    T.dive = T.rise = T.run = false;
    input.dive = input.rise = input.run = false;
  }

  function setAutoGas(on, silent) {
    S.autoGas = !!on;
    if (!silent) store.set('autoGas', S.autoGas);
    S.autoBtns.forEach((b) => {
      b.setAttribute('aria-pressed', S.autoGas ? 'true' : 'false');
      const st = b.querySelector('.state');
      if (st) st.textContent = S.autoGas ? 'oui' : 'non';
    });
    applyLocomotionLabels();
  }
  // À pied : le gros bouton devient MARCHE et l'objet devient SAUT. Le gaz auto ne court pas.
  function applyLocomotionLabels() {
    if (!S.hud.gas) return;
    const foot = !!(S.ctx && S.ctx.foot);
    const sw = !!(S.ctx && S.ctx.swimming);
    S.hud.gas.classList.toggle('auto', S.autoGas && !sw && !foot);
    S.hud.gas.classList.toggle('swim', sw);
    S.hud.gasLbl.textContent = foot && !sw ? 'MARCHE' : sw ? 'NAGE' : S.autoGas ? 'FREIN' : 'GAZ';
    S.hud.gasSub.textContent = sw || foot ? '' : S.autoGas ? 'gaz auto' : '';
    const em = S.hud.itemBtn && S.hud.itemBtn.querySelector('.em');
    if (em) em.textContent = foot ? 'SAUT' : 'OBJET';
    if (S.hud.itemBtn && foot) S.hud.itemBtn.setAttribute('aria-label', 'Sauter');
    else if (S.hud.itemBtn && !(S.hud.cache && S.hud.cache.item)) S.hud.itemBtn.setAttribute('aria-label', "Pas d'objet");
    if (S.hud.runBtn) S.hud.runBtn.classList.toggle('show', foot && !sw);
  }

  // ---- invites contextuelles + boutons tactiles (appelé par main à chaque frame, sans churn DOM)
  // ctx = { prompt: null|'gate'|'gateItem'|'course'|'board'|'swimHint', swim, board, back, swimming }
  const PROMPTS = {
    gate: [['k', 'ESPACE'], ['t', 'ou'], ['k', 'R'], ['b', 'revenir à la porte']],
    gateItem: [['k', 'R'], ['b', 'revenir à la porte']],
    course: [['k', 'R'], ['b', 'revenir sur le parcours']],
    board: [['k', 'E'], ['b', 'remonter sur le jet ski']],
    swimHint: [['k', '↑'], ['b', 'nager'], ['k', '←'], ['k', '→'], ['b', 'tourner'], ['k', 'K'], ['b', 'plonger'], ['k', 'I'], ['b', 'remonter'], ['t', '· rejoins ton jet ski !']],
    diveHint: [['k', 'K'], ['b', 'plus bas'], ['k', 'I'], ['b', 'remonter'], ['t', '· l’air revient tout seul']],
    foot: [['k', '↑'], ['b', 'marcher'], ['k', 'Maj'], ['b', 'courir'], ['k', 'ESPACE'], ['b', 'sauter']],
    mount: [['k', 'E'], ['b', 'monter'], ['k', 'Maj'], ['b', 'courir'], ['k', 'ESPACE'], ['b', 'sauter']],
    'eat:sucette': [['k', 'E'], ['b', 'prendre une sucette']],
    'eat:viande': [['k', 'E'], ['b', 'prendre de la viande']],
    'eat:burger': [['k', 'E'], ['b', 'prendre un burger']],
    miam: [['b', 'Miam !']],
    slide: [['b', 'On glisse !']],
    roam: [['k', '↑'], ['b', 'balade'], ['k', 'ESPACE'], ['b', 'saut'], ['k', 'N'], ['b', 'descendre du jet ski']],
    vortex: [['b', 'Entre dans le vortex'], ['t', 'pour voir le podium !'], ['k', 'N'], ['t', 'nager']],
    turtle: [['k', 'E'], ['b', 'monter sur la tortue']],
    turtleRide: [['k', '↑'], ['b', 'foncer'], ['k', '←'], ['k', '→'], ['b', 'tourner'], ['k', 'E'], ['b', 'descendre']],
    turtleVortex: [['b', 'Entre dans le vortex'], ['t', 'avec ta tortue !'], ['k', 'E'], ['t', 'descendre']],
  };
  const PROMPTS_TOUCH = {
    turtleRide: [['b', 'NAGE'], ['t', 'pour foncer · ◀ ▶ pour tourner']],
    turtleVortex: [['b', 'Entre dans le vortex'], ['t', 'avec ta tortue !']],
    swimHint: [['b', 'NAGE'], ['t', 'pour avancer · PLONGER / REMONTER']],
    diveHint: [['b', 'PLONGER'], ['t', 'ou REMONTER · l’air revient tout seul']],
    foot: [['b', 'MARCHE'], ['t', '· COURIR · SAUT']],
    mount: [['b', 'E'], ['t', 'monter · COURIR · SAUT']],
    'eat:sucette': [['b', 'E'], ['t', 'prendre une sucette']],
    'eat:viande': [['b', 'E'], ['t', 'prendre de la viande']],
    'eat:burger': [['b', 'E'], ['t', 'prendre un burger']],
    miam: [['b', 'Miam !']],
    slide: [['b', 'On glisse !']],
    roam: [['b', 'MARCHE'], ['t', '· SAUT · N pour descendre']],
    vortex: [['b', 'Entre dans le vortex'], ['t', 'pour voir le podium !']],
  };
  function setContext(c) {
    if (!S.inited || !c) return;
    const H = S.hud;
    if (!S.ctx) S.ctx = { prompt: undefined, swim: null, board: null, back: null, swimming: null };
    const P = S.ctx;
    const race = S.screen === 'race' && !S.paused;
    const prompt = race ? c.prompt || null : null;
    if (prompt !== P.prompt) {
      P.prompt = prompt;
      const def = prompt && (S.isTouch ? PROMPTS_TOUCH[prompt] : PROMPTS[prompt]);
      H.prompt.textContent = '';
      if (def) {
        def.forEach((p) => H.prompt.appendChild(p[0] === 'k' ? h('kbd', 'tt-key', p[1]) : h(p[0] === 'b' ? 'b' : 'span', null, p[1])));
        H.prompt.classList.remove('on');
        void H.prompt.offsetWidth;
        H.prompt.classList.add('on');
        H.prompt.classList.toggle('mini', prompt === 'gate' || prompt === 'gateItem' || prompt === 'course'); // indice discret, non bloquant
      } else H.prompt.classList.remove('on');
    }
    ctxToggle(P, 'swim', H.ctxSwim, !!c.swim && race);
    ctxToggle(P, 'board', H.ctxBoard, !!c.board && race);
    const bk = c.boardKind || 'ski';
    if (bk !== P.boardKind && H.ctxBoard) {
      P.boardKind = bk;
      const lb = bk === 'turtle' ? 'TORTUE' : bk === 'off' ? 'DESCENDRE' : 'REMONTER';
      const sp = H.ctxBoard.querySelector('span:last-child');
      if (sp) sp.textContent = lb;
      H.ctxBoard.setAttribute('aria-label', bk === 'turtle' ? 'Monter sur la tortue' : bk === 'off' ? 'Descendre de la tortue' : 'Remonter sur le jet ski');
      H.ctxBoard.classList.toggle('turtle', bk === 'turtle');
    }
    ctxToggle(P, 'back', H.ctxBack, !!c.back && race);
    ctxToggle(P, 'dive', H.ctxDive, !!c.canDive && race);
    ctxToggle(P, 'rise', H.ctxRise, !!c.canDive && race);
    const sw = !!c.swimming;
    const foot = !!c.foot;
    if (sw !== P.swimming || foot !== P.foot) {
      P.swimming = sw;
      P.foot = foot;
      setAutoGas(S.autoGas, true);
    }
  }
  function ctxToggle(P, key, el, on) {
    if (P[key] === on || !el) return;
    P[key] = on;
    el.classList.toggle('on', on);
  }
  function fireAction(name) {
    if (name in ACT) ACT[name] = true;
  }
  function consumeAction(name) {
    const v = !!ACT[name];
    ACT[name] = false;
    return v;
  }

  function onSoundClick() {
    sfx('click');
    const r = call('onToggleMute');
    if (typeof r === 'boolean') setMuted(r);
    else if (TT.Audio && typeof TT.Audio.muted === 'boolean') setMuted(TT.Audio.muted);
    else setMuted(!S.muted);
  }
  function setMuted(m) {
    S.muted = !!m;
    S.sndBtns.forEach((b) => {
      b.classList.toggle('muted', S.muted);
      b.setAttribute('aria-pressed', S.muted ? 'true' : 'false');
      const st = b.querySelector('.state');
      if (st) st.textContent = S.muted ? 'non' : 'oui';
    });
    try { if (TT.Talk && TT.Talk.setMuted) TT.Talk.setMuted(S.muted); } catch (e) {}
  }

  function togglePause(force) {
    if (S.screen !== 'race') return;
    const p = typeof force === 'boolean' ? force : !S.paused;
    if (p && S.cdActive) return;
    if (p === S.paused) return;
    setPaused(p);
    call('onPause', p);
  }
  function setPaused(p) {
    S.paused = !!p;
    if (S.hud.pause) S.hud.pause.classList.toggle('on', S.paused);
    if (S.paused) {
      releaseAll();
      setTimeout(() => {
        try {
          if (S.paused && S.hud.pauseFocus) S.hud.pauseFocus.focus({ preventScroll: true });
        } catch (e) {}
      }, 50);
    } else {
      try {
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      } catch (e) {}
    }
  }

  // ---- mise à jour du HUD (appelée à 60 Hz : pas de reconstruction du DOM)
  function updateHUD(d) {
    if (!S.inited || !d) return;
    const H = S.hud;
    const C = H.cache;
    if (d.time !== undefined) {
      const t = fmtTime(d.time);
      if (t !== C.time) {
        C.time = t;
        H.timeLCD.set(t);
      }
    }
    if (d.record !== undefined) {
      const r = fmtTime(d.record);
      if (r !== C.rec) {
        C.rec = r;
        H.recLCD.set(r);
      }
    }
    if (d.ranking) updateRanking(d.ranking);
    if (d.item !== undefined) setItem(d.item);
    if (d.gates !== undefined) setGates(d.gates);
    if (d.arrowLabel !== undefined && d.arrowLabel !== H.cache.arrowLabel) {
      H.cache.arrowLabel = d.arrowLabel;
      H.gateLbl.textContent = d.arrowLabel || 'Porte ratée';
    }
    if (d.gateArrow !== undefined) setGateArrow(d.gateArrow);
    if (d.skiColor !== undefined && d.skiColor !== C.skiColor) {
      C.skiColor = d.skiColor;
      H.skiArrow.style.setProperty('--pc', d.skiColor || '#ff7e68');
    }
    if (d.skiArrow !== undefined) setSkiArrow(d.skiArrow, d.skiDist);
    if (d.level !== undefined) setLevelLabel(d.level);
    if (d.speedKmh !== undefined) {
      const sp = Math.max(0, Math.round(d.speedKmh || 0));
      if (sp !== C.speed) {
        C.speed = sp;
        H.spNum.textContent = sp;
        const frac = clamp(sp / 110, 0, 1);
        H.arcVal.setAttribute('stroke-dasharray', (frac * H.arcLen).toFixed(1) + ' ' + H.arcC.toFixed(1));
        H.arcVal.style.opacity = sp > 0 ? '1' : '0';
      }
    }
    if (d.boost !== undefined) {
      const on = d.boost > 0;
      if (on !== C.boost) {
        C.boost = on;
        H.boost.classList.toggle('on', on);
        H.arcVal.setAttribute('stroke', on ? '#ff6a3d' : '#f6c744');
      }
      if (on) {
        const f = clamp(d.boost / ((TT.CONFIG && TT.CONFIG.boostDuration) || 3), 0, 1);
        H.boostBar.style.transform = 'scaleX(' + f.toFixed(3) + ')';
      }
    }
    if (d.progress01 !== undefined) {
      const p = clamp(d.progress01 || 0, 0, 1);
      if (Math.abs(p - C.prog) > 0.0005) {
        C.prog = p;
        H.progFill.style.transform = 'scaleX(' + p.toFixed(4) + ')';
        H.progMark.style.left = (p * 100).toFixed(2) + '%';
      }
    }
    if (H.air && d.air !== undefined) {
      const on = d.air != null;
      H.air.classList.toggle('on', on);
      if (on) {
        const a = Math.max(0, Math.min(1, d.air));
        H.airBar.style.transform = 'scaleX(' + a.toFixed(3) + ')';
        H.air.classList.toggle('low', a < 0.28);
      }
    }
  }

  const fmtAdj = (v) => (v > 0 ? '+' : '−') + Math.abs(Math.round(v)) + ' s';
  function flashEl(el, cls) {
    el.classList.remove('flash-bad', 'flash-good');
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function setItem(type) {
    const H = S.hud;
    const t = type || null;
    if (t === H.cache.item) return;
    const had = H.cache.item;
    H.cache.item = t;
    const html = t ? '<span class="tt-ic">' + (ICON[t] || '') + '</span>' : '';
    H.itemIco.innerHTML = html;
    H.itemBtnIco.innerHTML = html;
    [H.item, H.itemBtn].forEach((el) => {
      el.classList.toggle('has', !!t);
      el.classList.remove('get');
    });
    if (t && !had) {
      void H.item.offsetWidth;
      H.item.classList.add('get');
    }
    const lbl = t === 'missile' ? 'Missile' : t === 'mushroom' ? 'Champignon' : 'Objet';
    H.itemBtn.setAttribute('aria-label', t ? lbl + ' : utiliser' : "Pas d'objet");
  }
  function setGates(g) {
    const H = S.hud;
    const total = g && g.total > 0 ? g.total | 0 : 0;
    const passed = g ? clamp(g.passed | 0, 0, total || 99) : 0;
    if (passed === H.cache.gp && total === H.cache.gt) return;
    const up = passed > H.cache.gp && H.cache.gp >= 0;
    H.cache.gp = passed;
    H.cache.gt = total;
    H.gatePill.classList.toggle('hide', total <= 0);
    H.gatePill.classList.toggle('done', total > 0 && passed >= total);
    H.gateTxt.textContent = 'Portes ' + passed + '/' + total;
    if (up) {
      H.gatePill.classList.remove('pulse');
      void H.gatePill.offsetWidth;
      H.gatePill.classList.add('pulse');
    }
  }
  function setGateArrow(a) {
    const H = S.hud;
    if (a == null || !isFinite(a)) {
      if (H.cache.arrow !== null) {
        H.cache.arrow = null;
        H.gateArrow.classList.remove('on');
      }
      return;
    }
    if (H.cache.arrow === null) H.gateArrow.classList.add('on');
    const k = angBucket(a);
    if (k !== H.cache.arrow) {
      H.cache.arrow = k;
      H.gateRot.style.setProperty('--a', angStr(k));
    }
  }
  // angle des boussoles par pas de 2° : chaînes CSS créées une fois par pas puis réutilisées (pas d'allocation par frame)
  const ANG_STEP = Math.PI / 90, ANG_STR = [];
  function angBucket(a) {
    a = Math.atan2(Math.sin(a), Math.cos(a));
    return Math.round(a / ANG_STEP) + 90; // 0..180
  }
  function angStr(k) {
    return ANG_STR[k] || (ANG_STR[k] = ((k - 90) * ANG_STEP).toFixed(3) + 'rad');
  }
  // flèche vers le jet ski (null : cachée) ; distance arrondie par paliers (m, 10 m, 0,1 km) : DOM touché seulement au changement
  function setSkiArrow(a, dist) {
    const H = S.hud, C = H.cache;
    const on = a != null && isFinite(a);
    if (on !== C.skiOn) {
      C.skiOn = on;
      H.skiArrow.classList.toggle('on', on);
      if (!on) C.skiA = -1;
    }
    if (!on) return;
    const k = angBucket(a);
    if (k !== C.skiA) {
      C.skiA = k;
      H.skiRot.style.setProperty('--a', angStr(k));
    }
    const dm = dist > 0 ? Math.round(dist) : 0;
    const code = dm < 100 ? dm : dm < 1000 ? 1000 + Math.round(dm / 10) : 100000 + Math.round(dm / 100);
    if (code !== C.skiCode) {
      C.skiCode = code;
      H.skiDist.textContent = dm < 100 ? dm + '\u00a0m' : dm < 1000 ? Math.round(dm / 10) * 10 + '\u00a0m' : (Math.round(dm / 100) / 10).toFixed(1).replace('.', ',') + '\u00a0km';
    }
  }
  function setLevelLabel(l) {
    const H = S.hud;
    const txt = l && l.name ? 'NIVEAU ' + (l.id != null ? l.id + ' · ' : '') + l.name : '';
    const key = txt + (TT.Difficulty ? TT.Difficulty.get() : '');
    if (key === H.cache.lvl) return;
    H.cache.lvl = key;
    H.lvl.textContent = txt;
    if (txt) add(H.lvl, diffBadge());
    H.lvl.classList.toggle('on', !!txt);
  }
  function updateRanking(rk) {
    const H = S.hud;
    const n = rk.length;
    let key = n + '|';
    for (let i = 0; i < n; i++) key += rk[i].name + ',';
    if (key !== H.rowKey) rebuildRows(rk, key);
    for (let i = 0; i < n; i++) {
      const r = rk[i];
      const row = H.rowMap[r.name];
      if (!row) continue;
      if (row.idx !== i) {
        if (row.isPlayer && row.idx >= 0 && i < row.idx) {
          row.el.classList.remove('gain');
          void row.el.offsetWidth;
          row.el.classList.add('gain');
        }
        row.idx = i;
        row.el.style.transform = 'translateY(calc(var(--rh) * ' + i + '))';
        row.n.textContent = i + 1;
      }
      const fin = !!r.finished;
      if (fin !== row.fin) {
        row.fin = fin;
        row.el.classList.toggle('fin', fin);
      }
      const me = !!r.isPlayer;
      if (me !== row.isPlayer) {
        row.isPlayer = me;
        row.el.classList.toggle('me', me);
      }
      if (me && r.color != null) {
        const col = toCss(r.color);
        if (col !== H.cache.markCol) {
          H.cache.markCol = col;
          H.progMark.style.setProperty('--pc', col);
        }
      }
    }
    compactRank(rk);
  }
  // téléphone en paysage : classement réduit au top 3 + ta place (4 lignes)
  function compactRank(rk) {
    const H = S.hud;
    let me = -1;
    for (let i = 0; i < rk.length; i++) if (rk[i].isPlayer) me = i;
    const key = (S.lowland ? 1 : 0) + ':' + me + ':' + H.rowKey;
    if (key === H.cxKey) return;
    H.cxKey = key;
    rk.forEach((r, i) => {
      const row = H.rowMap && H.rowMap[r.name];
      if (!row) return;
      const show = !S.lowland || i < 3 || i === me || (me < 3 && i === 3);
      row.el.classList.toggle('cx-hide', !show);
      row.el.classList.toggle('cx-me', !!S.lowland && i === me && me > 3);
    });
    H.rankList.style.height = 'calc(var(--rh) * ' + (S.lowland ? Math.min(4, rk.length) : Math.max(rk.length, 1)) + ')';
  }
  function rebuildRows(rk, key) {
    const H = S.hud;
    H.rowKey = key;
    H.rankList.textContent = '';
    H.rowMap = {};
    H.rankList.style.height = 'calc(var(--rh) * ' + Math.max(rk.length, 1) + ')';
    rk.forEach((r, i) => {
      const el = h('div', 'tt-row noanim');
      const nEl = h('span', 'n', i + 1);
      const dot = h('span', 'dot');
      dot.style.setProperty('--c', toCss(r.color));
      el.appendChild(nEl);
      el.appendChild(dot);
      el.appendChild(h('span', 'nm', r.name));
      el.appendChild(h('span', 'tag', 'arrivé'));
      el.style.transform = 'translateY(calc(var(--rh) * ' + i + '))';
      if (r.isPlayer) el.classList.add('me');
      if (r.finished) el.classList.add('fin');
      H.rankList.appendChild(el);
      H.rowMap[r.name] = { el, n: nEl, idx: i, fin: !!r.finished, isPlayer: !!r.isPlayer };
    });
    void H.rankList.offsetHeight;
    H.rankList.querySelectorAll('.tt-row').forEach((e) => e.classList.remove('noanim'));
  }

  // ---------------------------------------------------------------- compte à rebours
  function starPoints(n, r1, r2) {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 ? r1 : r2;
      pts.push((50 + Math.cos(a) * r).toFixed(1) + ',' + (50 + Math.sin(a) * r).toFixed(1));
    }
    return pts.join(' ');
  }
  function clearCountdown() {
    S.cdTimers.forEach(clearTimeout);
    S.cdTimers = [];
    S.cdGen = (S.cdGen || 0) + 1;
    S.cdActive = false;
    if (S.hud.count) S.hud.count.textContent = '';
  }
  function showCount(text, kind, rot, fill, points) {
    const H = S.hud;
    const old = H.count.querySelector('.tt-cw');
    if (old) old.remove();
    const w = h('div', 'tt-cw' + (kind === 'go' ? ' go' : ''));
    w.style.setProperty('--r', rot + 'deg');
    w.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><polygon points="${points}" fill="${fill}" stroke="#1d1a2e" stroke-width="2.4" stroke-linejoin="round"/></svg>`;
    w.appendChild(h('span', 'tt-cn', text));
    H.count.appendChild(w);
  }
  function resetRaceHUD() {
    const H = S.hud;
    H.rowKey = '';
    H.cache.adjP = 0;
    H.timePanel.querySelectorAll('.tt-adjfly').forEach((e) => e.remove());
    H.minis.textContent = '';
    H.cache.gp = -1;
    setGateArrow(null);
    setItem(null);
    S.useItem = false;
    input.useItem = false;
  }
  function countdown(onGo, opts) {
    if (!S.inited) return;
    clearCountdown();
    S.cdActive = true;
    resetRaceHUD();
    if (S.screen !== 'race') show('race');
    if (opts && opts.welcome) {
      S.hud.count.appendChild(h('div', 'tt-cdtitle welcome', h('div', 't', opts.welcome)));
      const gen = S.cdGen;
      // Le premier rendu du monde peut durer plus que le titre. On n'arme les 2,6 s
      // qu'après deux frames, pour que le texte soit peint avant de commencer à compter.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (S.cdGen !== gen) return;
        S.cdTimers.push(setTimeout(() => {
          if (S.cdGen !== gen) return;
          S.cdActive = false;
          if (S.hud.count) S.hud.count.textContent = '';
          try {
            if (typeof onGo === 'function') onGo();
          } catch (e) {
            console.error('[TT.UI] onGo', e);
          }
        }, 2600));
      }));
      return;
    }
    if (opts && (opts.title || opts.name)) {
      const lv = opts.level != null ? opts.level : opts.id;
      const banner = h('div', 'tt-cdtitle', [lv != null ? h('span', 'k', 'NIVEAU\u00a0' + lv) : null, h('div', 't', opts.title || opts.name), opts.subtitle ? h('div', 's', opts.subtitle) : null]);
      S.hud.count.appendChild(banner);
    }
    const steps = [
      ['3', 'n', -6, '#ff8f7a', starPoints(12, 38, 49)],
      ['2', 'n', 5, '#ffd23f', starPoints(12, 38, 49)],
      ['1', 'n', -4, '#7ff0e6', starPoints(12, 38, 49)],
      ['PARTEZ !', 'go', 3, '#8ff0a4', starPoints(16, 34, 49)],
    ];
    steps.forEach((s, i) => {
      const run = () => {
        showCount(s[0], s[1], s[2], s[3], s[4]);
        sfx(i < 3 ? 'countdown' : 'go');
        if (i === 3) {
          S.cdActive = false;
          try {
            if (typeof onGo === 'function') onGo();
          } catch (e) {
            console.error('[TT.UI] onGo', e);
          }
        }
      };
      if (i === 0) run();
      else S.cdTimers.push(setTimeout(run, i * 1000));
    });
    S.cdTimers.push(setTimeout(() => S.hud.count && (S.hud.count.textContent = ''), 4400));
  }

  // ---------------------------------------------------------------- toasts
  function toast(text, kind) {
    if (!S.inited) return;
    if (typeof kind === 'string' && kind.indexOf('mini') === 0) return miniToast(text, kind.slice(5));
    const k = kind === 'bonus' || kind === 'shark' || kind === 'record' ? kind : 'info';
    const ic = k === 'bonus' ? 'bolt' : k === 'shark' ? 'fin' : k === 'record' ? 'star' : 'info';
    const label = h('span', 'tt-toast-txt');
    const str = String(text == null ? '' : text);
    const m = str.match(/^(.*?)([+\-−–]\s?\d+\s?s.*)$/);
    if (m) {
      label.appendChild(document.createTextNode(m[1]));
      label.appendChild(h('span', 'tm', m[2]));
    } else label.textContent = str;
    const t = h('div', 'tt-toast ' + k, [icon(ic), label]);
    const box = S.hud.toasts;
    box.appendChild(t);
    while (box.children.length > 4) box.removeChild(box.firstChild);
    setTimeout(() => t.parentNode && t.parentNode.removeChild(t), 1900);
  }

  // petit toast discret (adversaire qui gagne/perd du temps), empilé sous le classement
  function miniToast(text, type) {
    const k = type === 'shark' || type === 'missile' ? type : 'bonus';
    const t = h('div', 'tt-mt ' + k, [icon(k === 'bonus' ? 'bolt' : k === 'shark' ? 'fin' : 'missile'), h('span', null, String(text == null ? '' : text))]);
    const box = S.hud.minis;
    box.appendChild(t);
    while (box.children.length > 3) box.removeChild(box.firstChild);
    setTimeout(() => t.parentNode && t.parentNode.removeChild(t), 3100);
  }

  // ---------------------------------------------------------------- minimap (croquis au crayon)
  const toXZ = (o) => {
    if (!o) return null;
    const p = o.position || o;
    const x = p.x !== undefined ? p.x : p[0];
    const z = p.z !== undefined ? p.z : p.y !== undefined ? p.y : p[1];
    return typeof x === 'number' && typeof z === 'number' ? { x, z } : null;
  };
  function flatList(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'object') {
      let out = [];
      Object.keys(v).forEach((k) => {
        if (Array.isArray(v[k])) out = out.concat(v[k]);
      });
      return out;
    }
    return [];
  }

  function setMinimap(centerline, extras) {
    MM.data = { centerline: centerline || [], extras: extras || {} };
    if (S.inited) buildMinimap();
  }
  function placeMinimap() {
    const H = S.hud;
    if (!H.mmWrap) return;
    const compact = !S.lowland && (S.isTouch || window.matchMedia('(max-width:700px), (max-height:520px)').matches);
    if (compact && H.mmWrap.parentNode !== H.timebox) H.timebox.appendChild(H.mmWrap);
    else if (!compact && H.mmWrap.parentNode !== S.screens.race) S.screens.race.appendChild(H.mmWrap);
  }

  function buildMinimap() {
    const d = MM.data;
    const H = S.hud;
    if (!d || !H.mmCanvas) return;
    const pts = d.centerline.map(toXZ).filter(Boolean);
    if (pts.length < 2) return;
    const ex = d.extras;
    const islands = flatList(ex.islands).map((o) => ({ p: toXZ(o), r: o.r || o.radius || 10 })).filter((o) => o.p);
    const whirls = flatList(ex.whirlpools).map((o) => ({ p: toXZ(o), r: o.radius || o.r || 14 })).filter((o) => o.p);
    const buoys = flatList(ex.buoys).map(toXZ).filter(Boolean);
    const gates = flatList(ex.gates)
      .map((g) => {
        const p = toXZ(g);
        if (!p) return null;
        let tx = 0;
        let tz = -1;
        if (g.tangent && typeof g.tangent.x === 'number') {
          tx = g.tangent.x;
          tz = g.tangent.z;
        } else if (typeof g.angle === 'number') {
          tx = -Math.sin(g.angle);
          tz = -Math.cos(g.angle);
        }
        const l = Math.hypot(tx, tz) || 1;
        return { x: p.x, z: p.z, tx: tx / l, tz: tz / l, hw: g.halfWidth || 14 };
      })
      .filter(Boolean);
    MM.boats = Array.isArray(ex.boats) ? ex.boats : null;
    const cw = ex.width || (TT.Course && TT.Course.width) || 36;

    const last = pts[pts.length - 1];
    const prev = pts[Math.max(0, pts.length - 4)];
    let tx = last.x - prev.x;
    let tz = last.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const vp = toXZ(ex.vortex) || { x: last.x + tx * 45, z: last.z + tz * 45 };

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const grow = (x, z, r) => {
      minX = Math.min(minX, x - r);
      maxX = Math.max(maxX, x + r);
      minZ = Math.min(minZ, z - r);
      maxZ = Math.max(maxZ, z + r);
    };
    pts.forEach((p) => grow(p.x, p.z, cw * 0.7));
    islands.forEach((o) => grow(o.p.x, o.p.z, o.r));
    // terres en polygones (île de Ré) : seule l'île principale agrandit le cadre
    (Array.isArray(ex.lands) ? ex.lands : []).forEach((L) => {
      if (L && L.main && Array.isArray(L.pts)) L.pts.forEach((p) => grow(p[0], p[1], 6));
    });
    whirls.forEach((o) => grow(o.p.x, o.p.z, o.r));
    buoys.forEach((p) => grow(p.x, p.z, 2));
    gates.forEach((g) => grow(g.x, g.z, g.hw));
    grow(vp.x, vp.z, 18);
    // Niveau 8 : pieds de toboggan. Absent sur les courses 1–7 (pas de monde libre, pas de champ slides).
    let slidePts = null;
    const rawSlides = Array.isArray(ex.slides) ? ex.slides : (function () {
      const W = TT.Course && TT.Course.world && TT.Course.world();
      return W && Array.isArray(W.slides) ? W.slides : null;
    })();
    if (rawSlides && rawSlides.length) {
      slidePts = [];
      for (let i = 0; i < rawSlides.length; i++) {
        const s = rawSlides[i];
        const p = toXZ((s && s.ramp) || (s && s.entry) || s);
        if (p) slidePts.push(p);
      }
      if (!slidePts.length) slidePts = null;
      else slidePts.forEach((p) => grow(p.x, p.z, 24));
    }
    const bw = Math.max(maxX - minX, 40);
    const bh = Math.max(maxZ - minZ, 40);

    const cs = getComputedStyle(S.root);
    const maxW = parseFloat(cs.getPropertyValue('--mmw')) || 220;
    const maxH = parseFloat(cs.getPropertyValue('--mmh')) || 160;
    const scale = Math.min(maxW / bw, maxH / bh);
    const w = Math.max(70, Math.round(bw * scale));
    const hh = Math.max(60, Math.round(bh * scale));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const offX = (w - bw * scale) / 2;
    const offZ = (hh - bh * scale) / 2;
    MM.tf = { scale, minX, minZ, offX, offZ, w, hh, dpr };
    MM.w = w;
    MM.h = hh;

    const cv = H.mmCanvas;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(hh * dpr);
    cv.style.width = w + 'px';
    cv.style.height = hh + 'px';
    MM.ctx = cv.getContext('2d');
    const bg = document.createElement('canvas');
    bg.width = cv.width;
    bg.height = cv.height;
    MM.bg = bg;
    drawMinimapBg(bg.getContext('2d'), { pts, islands, whirls, buoys, gates, cw, vp, tx, tz, last, slides: slidePts, tubes: Array.isArray(ex.tubes) ? ex.tubes : null });
    H.mmWrap.classList.remove('empty');
    MM.last = 0;
    blitMinimap([]);
  }

  const mx = (x) => (x - MM.tf.minX) * MM.tf.scale + MM.tf.offX;
  const mz = (z) => (z - MM.tf.minZ) * MM.tf.scale + MM.tf.offZ;

  function drawMinimapBg(g, m) {
    const { w, hh, dpr, scale } = MM.tf;
    const rnd = TT.rng ? TT.rng(1337) : Math.random;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const INK = 'rgba(29,26,46,.88)';
    const compact = w < 160;

    // papier + grain + vignette
    g.fillStyle = '#fbf1dc';
    g.fillRect(0, 0, w, hh);
    g.strokeStyle = 'rgba(150,120,80,.10)';
    g.lineWidth = 1;
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w;
      const y = rnd() * hh;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + rnd() * 6 - 3, y + rnd() * 6 - 3);
      g.stroke();
    }
    const vg = g.createRadialGradient(w / 2, hh / 2, Math.min(w, hh) * 0.35, w / 2, hh / 2, Math.max(w, hh) * 0.75);
    vg.addColorStop(0, 'rgba(255,255,255,0)');
    vg.addColorStop(1, 'rgba(190,150,100,.28)');
    g.fillStyle = vg;
    g.fillRect(0, 0, w, hh);

    // petites vagues crayonnées
    g.strokeStyle = 'rgba(47,150,190,.4)';
    g.lineWidth = 1.2;
    g.lineCap = 'round';
    for (let i = 0; i < (compact ? 7 : 12); i++) {
      const x = 8 + rnd() * (w - 16);
      const y = 8 + rnd() * (hh - 16);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + 3, y - 3, x + 6, y);
      g.quadraticCurveTo(x + 9, y + 3, x + 12, y);
      g.stroke();
    }

    const wob = (pts2, jit) => {
      g.beginPath();
      pts2.forEach((p, i) => {
        const jx = (rnd() - 0.5) * jit;
        const jy = (rnd() - 0.5) * jit;
        if (i) g.lineTo(p[0] + jx, p[1] + jy);
        else g.moveTo(p[0] + jx, p[1] + jy);
      });
    };

    // terres en polygones (île de Ré : silhouette réelle) : remplissage pêche hachuré, contour encré
    const lands = MM.data && MM.data.extras && Array.isArray(MM.data.extras.lands) ? MM.data.extras.lands : [];
    lands.forEach((L) => {
      if (!L || !Array.isArray(L.pts) || L.pts.length < 3) return;
      const path = () => {
        g.beginPath();
        L.pts.forEach((p, i) => (i ? g.lineTo(mx(p[0]), mz(p[1])) : g.moveTo(mx(p[0]), mz(p[1]))));
        g.closePath();
      };
      g.save();
      path();
      g.fillStyle = L.main ? '#f6cdb0' : '#d9e6b8';
      g.fill();
      g.clip();
      g.strokeStyle = L.main ? 'rgba(201,131,120,.6)' : 'rgba(120,150,90,.45)';
      g.lineWidth = 1;
      for (let o2 = -hh; o2 < w + hh; o2 += 4) {
        g.beginPath();
        g.moveTo(o2, hh);
        g.lineTo(o2 + hh, 0);
        g.stroke();
      }
      g.restore();
      path();
      g.strokeStyle = INK;
      g.lineWidth = L.main ? 1.6 : 1.1;
      g.lineJoin = 'round';
      g.stroke();
    });

    // couloir du parcours (large trait bleu pâle) + bords au crayon
    const poly = m.pts.map((p) => [mx(p.x), mz(p.z)]);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(111,214,230,.42)';
    g.lineWidth = Math.max(9, m.cw * scale);
    wob(poly, 0);
    g.stroke();
    g.strokeStyle = 'rgba(29,26,46,.4)';
    g.lineWidth = 1;
    g.setLineDash([2, 4]);
    wob(poly, 0.8);
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = 'rgba(29,26,46,.55)';
    g.lineWidth = 1.4;
    g.setLineDash([6, 5]);
    wob(poly, 0.6);
    g.stroke();
    g.setLineDash([]);

    // tubes sous-marins (niveau 10) : ruban bleu nuit à anneaux blancs par-dessus le couloir
    if (m.tubes) m.tubes.forEach((t) => {
      const p = t.pts.map((q) => [mx(q.x), mz(q.z)]);
      const line = (col, lw) => {
        g.beginPath();
        p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
        g.strokeStyle = col;
        g.lineWidth = lw;
        g.stroke();
      };
      const lw = Math.max(compact ? 5.5 : 7, 19 * scale);
      g.lineCap = 'butt';
      line(INK, lw + 2.4);
      line('#1f6fd0', lw);
      g.setLineDash([1.4, compact ? 3.4 : 4.2]);
      line('rgba(225,248,255,.9)', lw);
      g.setLineDash([]);
      g.lineCap = 'round';
    });

    // îles : contour tremblé, remplissage pêche, hachures
    m.islands.forEach((o) => {
      const cx = mx(o.p.x);
      const cy = mz(o.p.z);
      const r = Math.max(4, o.r * scale);
      const ring = [];
      for (let i = 0; i <= 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        const k = 1 + (rnd() - 0.5) * 0.28;
        ring.push([cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k]);
      }
      g.save();
      g.beginPath();
      ring.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.fillStyle = '#f6cdb0';
      g.fill();
      g.clip();
      g.strokeStyle = 'rgba(201,131,120,.75)';
      g.lineWidth = 1;
      for (let o2 = -r * 2; o2 < r * 2; o2 += 3.5) {
        g.beginPath();
        g.moveTo(cx - r + o2, cy + r);
        g.lineTo(cx + r + o2, cy - r);
        g.stroke();
      }
      g.restore();
      g.strokeStyle = INK;
      g.lineWidth = 1.7;
      g.beginPath();
      ring.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
      g.stroke();
    });

    // bouées : petits ronds
    const br = compact ? 2.1 : 2.8;
    m.buoys.forEach((p, i) => {
      g.beginPath();
      g.arc(mx(p.x), mz(p.z), br, 0, Math.PI * 2);
      g.fillStyle = i % 2 ? '#ffd23f' : '#f0433a';
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.2;
      g.stroke();
    });

    // toboggans (niveau 8 seulement) : pastille rouge « T » au pied de la rampe
    if (m.slides && m.slides.length) {
      m.slides.forEach((p) => {
        const x = mx(p.x);
        const y = mz(p.z);
        g.beginPath();
        g.arc(x, y, compact ? 4.6 : 5.6, 0, Math.PI * 2);
        g.fillStyle = '#f0433a';
        g.fill();
        g.strokeStyle = INK;
        g.lineWidth = 1.4;
        g.stroke();
        g.fillStyle = '#fff';
        g.font = `800 ${compact ? 7 : 9}px "Baloo 2","Trebuchet MS",system-ui,sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('T', x, y + 0.5);
      });
    }

    // portes : deux poteaux + fil pointillé
    m.gates.forEach((gt, i) => {
      const gx = mx(gt.x);
      const gz = mz(gt.z);
      const hw = Math.max(5, gt.hw * scale);
      const lx = -gt.tz * hw;
      const lz = gt.tx * hw;
      g.strokeStyle = 'rgba(255,120,40,.95)';
      g.lineWidth = 2;
      g.setLineDash([3, 2.5]);
      g.beginPath();
      g.moveTo(gx - lx, gz - lz);
      g.lineTo(gx + lx, gz + lz);
      g.stroke();
      g.setLineDash([]);
      [-1, 1].forEach((sg) => {
        g.fillStyle = '#ff8f3a';
        g.strokeStyle = INK;
        g.lineWidth = 1.4;
        g.beginPath();
        g.rect(gx + lx * sg - 2.2, gz + lz * sg - 2.2, 4.4, 4.4);
        g.fill();
        g.stroke();
      });
      if (!compact) {
        g.fillStyle = INK;
        g.font = '800 8px "Baloo 2","Trebuchet MS",system-ui,sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(i + 1), gx - lx * 1.0 - 6 * Math.sign(lx || 1), gz - lz * 1.0 - 4);
      }
    });

    // spirale (tourbillon / vortex)
    const spiral = (cx, cy, r, turns, lw) => {
      g.strokeStyle = INK;
      g.lineWidth = lw;
      g.beginPath();
      const steps = 70;
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const a = f * turns * Math.PI * 2;
        const rr = r * f;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    };
    m.whirls.forEach((o) => {
      const cx = mx(o.p.x);
      const cy = mz(o.p.z);
      const r = Math.max(7, o.r * scale);
      g.fillStyle = 'rgba(47,150,190,.16)';
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(29,26,46,.45)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, r, 0, Math.PI * 2);
      g.stroke();
      spiral(cx, cy, r * 0.92, 2.6, 1.3);
    });

    // départ
    const p0 = poly[0];
    g.fillStyle = INK;
    g.font = `800 ${compact ? 8 : 10}px "Baloo 2","Trebuchet MS",system-ui,sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText('DÉPART', clamp(p0[0], 22, w - 22), Math.min(hh - 12, p0[1] + 6));

    // ligne d'ARRIVÉE (damier) + texte
    const lx = mx(m.last.x);
    const lz = mz(m.last.z);
    const nx = -m.tz;
    const nz = m.tx;
    const half = Math.max(7, (m.cw * scale) / 2);
    const ax = lx + nx * half;
    const az = lz + nz * half;
    const bx = lx - nx * half;
    const bz = lz - nz * half;
    g.lineCap = 'butt';
    g.strokeStyle = INK;
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(ax, az);
    g.lineTo(bx, bz);
    g.stroke();
    g.strokeStyle = '#fff';
    g.lineWidth = 3;
    g.setLineDash([3, 3]);
    g.beginPath();
    g.moveTo(ax, az);
    g.lineTo(bx, bz);
    g.stroke();
    g.setLineDash([]);
    g.save();
    g.translate(lx - m.tx * 4, lz - m.tz * 4);
    let ang = Math.atan2(nz, nx);
    if (Math.abs(ang) > Math.PI / 2) ang += Math.PI;
    g.rotate(ang);
    g.fillStyle = INK;
    g.font = `800 ${compact ? 8 : 10}px "Baloo 2","Trebuchet MS",system-ui,sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    g.fillText('ARRIVÉE', 0, -half - 3);
    g.restore();

    // vortex
    const vx = mx(m.vp.x);
    const vz = mz(m.vp.z);
    const vr = Math.max(8, 16 * scale);
    g.fillStyle = 'rgba(160,90,200,.22)';
    g.beginPath();
    g.arc(vx, vz, vr, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.2;
    [1, 0.66, 0.36].forEach((k) => {
      g.beginPath();
      g.arc(vx, vz, vr * k, 0, Math.PI * 2);
      g.stroke();
    });
    spiral(vx, vz, vr, 2.4, 1.4);
    g.fillStyle = INK;
    g.beginPath();
    g.arc(vx, vz, 1.6, 0, Math.PI * 2);
    g.fill();
  }

  function blitMinimap(racers) {
    const g = MM.ctx;
    if (!g || !MM.bg) return;
    const { w, hh, dpr } = MM.tf;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, MM.view.width, MM.view.height);
    g.drawImage(MM.bg, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const compact = w < 160;
    if (MM.boats) {
      const bl = MM.boats;
      for (let i = 0; i < bl.length; i++) {
        const q = toXZ(bl[i]);
        if (!q) continue;
        const x = mx(q.x);
        const y = mz(q.z);
        g.fillStyle = '#fff';
        g.strokeStyle = 'rgba(29,26,46,.9)';
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(x - 3, y);
        g.lineTo(x + 3, y);
        g.lineTo(x + 2, y + 2.4);
        g.lineTo(x - 2, y + 2.4);
        g.closePath();
        g.fill();
        g.stroke();
        g.beginPath();
        g.moveTo(x, y - 0.6);
        g.lineTo(x, y - 5);
        g.lineTo(x + 3, y - 0.6);
        g.closePath();
        g.fillStyle = '#ffd23f';
        g.fill();
        g.stroke();
      }
    }
    let me = null;
    for (const r of racers) {
      if (!r) continue;
      if (r.isPlayer) {
        me = r;
        continue;
      }
      dot(g, r, compact ? 3.3 : 4.2, false);
    }
    if (me) dot(g, me, compact ? 5 : 6.2, true);
  }
  function dot(g, r, rad, player) {
    const p = toXZ(r.ski && r.ski.position) || toXZ(r.model && r.model.position) || toXZ(r.position) || toXZ(r);
    if (!p) return;
    const x = clamp(mx(p.x), 2, MM.tf.w - 2);
    const y = clamp(mz(p.z), 2, MM.tf.hh - 2);
    const col = toCss(r.character ? r.character.color : r.color);
    if (player) {
      const pulse = 1 + 0.18 * Math.sin(performance.now() / 160);
      g.beginPath();
      g.arc(x, y, rad * 1.55 * pulse, 0, Math.PI * 2);
      g.fillStyle = 'rgba(246,199,68,.55)';
      g.fill();
      g.strokeStyle = '#1d1a2e';
      g.lineWidth = 1.4;
      g.stroke();
    }
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
    g.strokeStyle = '#1d1a2e';
    g.lineWidth = player ? 2.4 : 1.6;
    g.stroke();
  }
  function updateMinimap(racers) {
    if (!MM.ctx || S.screen !== 'race') return;
    const now = performance.now();
    if (now - MM.last < 48) return;
    MM.last = now;
    blitMinimap(racers || []);
  }

  // ---------------------------------------------------------------- résultats (2 temps)
  function buildResults() {
    const scr = h('div', 'tt-screen tt-modal scroll');
    scr.id = 'tt-results';
    S.resBox = h('div', 'tt-res-wrap');
    scr.appendChild(S.resBox);
    scr.addEventListener('click', (e) => {
      if (S.resAnim && !(e.target.closest && e.target.closest('button'))) skipResults();
    });
    S.screens.results = scr;
    return scr;
  }

  function portraitFor(name, color, extraCls) {
    const idx = S.characters.findIndex((c) => c.name === name);
    const pt = h('div', 'tt-pt' + (extraCls ? ' ' + extraCls : ''), h('span', 'ini', (name || '?').charAt(0).toUpperCase()));
    pt.style.setProperty('--cc', toCss(color != null ? color : idx >= 0 ? S.characters[idx].color : '#999'));
    const src = idx >= 0 ? S.portraits[idx] : null;
    if (src) {
      const im = document.createElement('img');
      im.alt = '';
      im.draggable = false;
      im.src = src;
      pt.appendChild(im);
      pt.classList.add('has-img');
    }
    return pt;
  }

  const ord = (n) => (n === 1 ? '1er' : n + 'e');
  function clearResTimers() {
    (S.resTimers || []).forEach(clearTimeout);
    S.resTimers = [];
  }

  function buildPodium(list, ghost) {
    const podium = h('div', 'tt-podium');
    [1, 0, 2].forEach((i) => {
      const r = list[i];
      if (!ghost && !r) return;
      const p = h('div', 'tt-pod p' + (i + 1) + (ghost ? ' ghost' : r.isPlayer ? ' me' : ''));
      if (i === 0 && !ghost) {
        const cr = h('span', 'crown');
        cr.innerHTML = ICON.crown;
        p.appendChild(cr);
      }
      if (ghost) {
        const pt = h('div', 'tt-pt', h('span', 'ini', '?'));
        pt.style.setProperty('--cc', '#999');
        p.appendChild(pt);
        p.appendChild(h('div', 'pn', '…'));
        p.appendChild(h('div', 'pt', '--:--.-'));
      } else {
        p.appendChild(portraitFor(r.name, r.color));
        p.appendChild(h('div', 'pn', r.name));
        p.appendChild(h('div', 'pt', r.time != null ? fmtTime(r.time) : '—'));
      }
      p.appendChild(h('div', 'blk', String(i + 1)));
      podium.appendChild(p);
    });
    return podium;
  }

  function chipsFor(r) {
    const det = r.det || {};
    const sp = (TT.CONFIG && TT.CONFIG.sharkPenalty) || 15;
    const bw = (TT.CONFIG && TT.CONFIG.bonusReward) || 10;
    const out = [];
    const mk = (cls, ic, n, val) => h('span', 'tt-chip2 ' + cls, [ic ? icon(ic) : null, (n > 1 ? n + '× ' : '') + fmtAdj(val)]);
    if (det.shark) out.push(mk('pos', 'fin', det.shark, det.shark * sp));
    if (det.bonus) out.push(mk('neg', 'bolt', det.bonus, -det.bonus * bw));
    if (det.missile) out.push(mk('pos', 'missile', det.missile, det.missile * 3));
    if (!out.length && r.adj) out.push(mk(r.adj > 0 ? 'pos' : 'neg', null, 1, r.adj));
    return out;
  }

  function playerMessage(rk, hasAdj) {
    const me = rk.find((r) => r.isPlayer);
    if (!me) return { t: '', s: '' };
    const fp = me.fi + 1;
    const cpl = me.crossPlace != null ? me.crossPlace : me.cp + 1;
    const base = fp === 1 ? 'Champion des vagues !' : fp <= 3 ? 'Bravo, sur le podium !' : "La prochaine fois c'est la bonne !";
    if (!hasAdj || fp === cpl) return { t: base, s: '' };
    const bw = (TT.CONFIG && TT.CONFIG.bonusReward) || 10;
    const sub = 'Place finale : ' + ord(fp);
    if (fp < cpl) {
      const g = cpl - fp;
      let t;
      if (me.det && me.det.bonus) t = g === 1 ? (me.det.bonus > 1 ? 'Grâce à tes bonus, tu gagnes une place !' : 'Grâce à ton bonus, tu gagnes une place !') : 'Grâce à tes bonus, tu gagnes ' + g + ' places !';
      else t = g === 1 ? 'Les autres ont perdu du temps, tu gagnes une place !' : 'Les autres ont perdu du temps, tu gagnes ' + g + ' places !';
      return { t, s: sub };
    }
    const ov = rk.filter((r) => r.cp > me.cp && r.fi < me.fi).sort((a, b) => a.adj - b.adj)[0];
    const ovGain = ov && ov.adj < 0 ? -ov.adj : 0;
    const myLoss = me.adj > 0 ? me.adj : 0;
    if (ovGain > 0 && ovGain >= myLoss) {
      const nb = (ov.det && ov.det.bonus) || Math.max(1, Math.round(ovGain / bw));
      return { t: 'Tu as passé la ligne ' + ord(cpl) + ', mais ' + ov.name + ' a gagné ' + ovGain + ' s avec ' + nb + ' bonus !', s: sub };
    }
    const det = me.det || {};
    const parts = [];
    if (det.shark) parts.push(det.shark === 1 ? '1 requin' : det.shark + ' requins');
    if (det.missile) parts.push(det.missile === 1 ? '1 missile' : det.missile + ' missiles');
    const cause = parts.length ? parts.join(' et ') : 'tes pénalités';
    const verb = parts.length > 1 || (det.shark || 0) + (det.missile || 0) > 1 ? "t'ont coûté " : "t'a coûté ";
    if (myLoss > 0) return { t: 'Tu as passé la ligne ' + ord(cpl) + ', mais ' + cause + ' ' + (parts.length ? verb : "t'ont coûté ") + myLoss + ' s !', s: sub };
    return { t: base, s: sub };
  }

  function skipResults() {
    if (!S.resAnim || !S.resSkipFn) return;
    const f = S.resSkipFn;
    clearResTimers();
    f();
  }

  function showResults(d) {
    if (!S.inited) return;
    d = d || {};
    clearResTimers();
    const rk = (d.ranking || []).map((r, i) => Object.assign({}, r, { fi: i }));
    const n = rk.length;
    const hasAdj = rk.some((r) => r.rawTime != null && r.adjust != null);
    rk.forEach((r) => {
      r.raw = r.rawTime != null ? r.rawTime : r.time;
      r.adj = Math.round(r.adjust || 0);
      r.det = r.details || {};
    });
    const crossOrder = rk
      .map((_, i) => i)
      .sort((a, b) => {
        const ca = rk[a].crossPlace;
        const cb = rk[b].crossPlace;
        if (ca != null && cb != null && ca !== cb) return ca - cb;
        const ra = rk[a].raw == null ? 1e9 : rk[a].raw;
        const rb = rk[b].raw == null ? 1e9 : rk[b].raw;
        return ra - rb || a - b;
      });
    crossOrder.forEach((ri, pos) => (rk[ri].cp = pos));

    const box = S.resBox;
    box.textContent = '';
    const lv = d.level;
    box.appendChild(h('h1', 'tt-res-title', 'ARRIVÉE !'));
    if (lv && lv.name) box.appendChild(h('div', 'tt-res-lvl', ['NIVEAU ' + (lv.id != null ? lv.id + ' · ' : '') + lv.name, diffBadge()]));
    const skipHint = h('div', 'tt-skip', [icon('skip'), 'Touche pour passer']);
    if (!hasAdj) skipHint.style.display = 'none';
    box.appendChild(skipHint);

    // colonne gauche : podium + message
    const podWrap = h('div', null, buildPodium(rk, true));
    podWrap.style.width = '100%';
    const msg = h('div', 'tt-msg');
    msg.textContent = hasAdj ? 'Qui a vraiment gagné ?' : '';
    if (!hasAdj) msg.style.display = 'none';
    const left = h('div', 'tt-res-col', [podWrap, msg]);

    // colonne droite : tableau animé
    const head = h('div', 'tt-rhead');
    const setHead = (t) => {
      head.textContent = '';
      head.appendChild(h('span', null, t));
    };
    setHead(hasAdj ? "Ordre d'arrivée" : 'Classement');
    const tbl = h('div', 'tt-rtbl');
    tbl.style.setProperty('--rn', String(Math.max(n, 1)));
    const at = (r, pos) => (r.el.style.transform = 'translateY(calc(var(--rrh) * ' + pos + '))');
    rk.forEach((r) => {
      r.el = h('div', 'tt-rr noanim' + (r.isPlayer ? ' me' : ''));
      r.pl = h('span', 'pl');
      const dot = h('span', 'dot');
      dot.style.setProperty('--c', toCss(r.color));
      r.nm = h('span', 'nm', r.name);
      r.chips = h('div', 'chips');
      r.tm = h('span', 'tm');
      [r.pl, dot, r.nm, r.chips, r.tm].forEach((e) => r.el.appendChild(e));
      tbl.appendChild(r.el);
      if (hasAdj) {
        at(r, r.cp);
        r.pl.textContent = r.crossPlace != null ? r.crossPlace : r.cp + 1;
        r.tm.textContent = r.raw != null ? fmtTime(r.raw) : '—';
      } else {
        at(r, r.fi);
        r.pl.textContent = r.fi + 1;
        r.tm.textContent = r.time != null ? fmtTime(r.time) : '—';
      }
    });
    const card = h('div', 'tt-card2', [head, tbl]);

    // temps du joueur + record + boutons (apparaissent à la fin)
    const tLcd = createLCD('88:88.8', '');
    tLcd.set(fmtTime(d.playerTime));
    const rLcd = createLCD('88:88.8', 'rec');
    rLcd.set(fmtTime(d.record));
    const times = h('div', 'tt-times tt-hold', [h('div', 'tt-tp', [tLcd.el, h('span', 'lbl', 'TON TEMPS')]), h('div', 'tt-tp', [rLcd.el, h('span', 'lbl', 'RECORD')])]);
    const holds = [times];
    if (d.newRecord) holds.push(h('div', 'tt-newrec tt-hold', [icon('star'), ' NOUVEAU RECORD ! ', icon('star')]));

    const btns = [];
    const next = d.hasNext && d.nextUnlocked;
    if (next) {
      const nb = h('button', 'tt-btn green big', 'NIVEAU SUIVANT');
      nb.type = 'button';
      nb.setAttribute('data-autofocus', '');
      nb.addEventListener('click', () => {
        sfx('click');
        if (lockOk()) call('onNextLevel');
      });
      btns.push(nb);
    }
    const again = h('button', 'tt-btn ' + (next ? 'cream' : 'green'), 'REJOUER');
    again.type = 'button';
    if (!next) again.setAttribute('data-autofocus', '');
    again.addEventListener('click', () => {
      sfx('click');
      if (lockOk()) call('onRestart');
    });
    const menu = h('button', 'tt-btn cream', 'CHANGER DE PILOTE');
    menu.type = 'button';
    menu.addEventListener('click', () => {
      sfx('click');
      if (lockOk()) call('onMenu');
    });
    btns.push(again, menu);
    S.resPrimary = next ? 'onNextLevel' : 'onRestart';
    const btnRow = h('div', 'tt-res-btns tt-hold' + (btns.length > 2 ? ' three' : ''), btns);
    holds.push(btnRow);
    const noteEl = d.hasNext && !d.nextUnlocked ? h('div', 'tt-note tt-hold', 'Finis dans les 3 premiers pour débloquer le niveau suivant') : null;
    if (noteEl) holds.push(noteEl);

    const right = h('div', 'tt-res-col', [card, holds.filter((e) => e !== btnRow && e !== noteEl)]);
    box.appendChild(h('div', 'tt-res-cols', [left, right]));
    box.appendChild(h('div', 'tt-res-bar', [noteEl, btnRow]));
    S.screens.results.scrollTop = 0;
    show('results');

    // ---- séquence d'animation
    let done = false;
    const reveal = (r) => {
      if (r.revealed) return;
      r.revealed = true;
      chipsFor(r).forEach((c) => r.chips.appendChild(c));
      r.tm.textContent = r.time != null ? fmtTime(r.time) : '—';
      if (r.adj !== 0) {
        r.tm.classList.add('chg');
        sfx(r.adj < 0 ? 'bonus' : 'shark', 0.5);
      }
    };
    const reorder = () => {
      setHead('Classement final (avec les bonus et pénalités)');
      rk.forEach((r) => {
        at(r, r.fi);
        r.pl.textContent = r.fi + 1;
        const dlt = r.cp - r.fi;
        if (dlt !== 0) {
          const mv = h('span', 'mv ' + (dlt > 0 ? 'up' : 'dn'), (dlt > 0 ? '▲' : '▼') + Math.abs(dlt));
          r.nm.appendChild(mv);
        }
      });
    };
    const finalize = () => {
      if (done) return;
      done = true;
      S.resAnim = false;
      S.resSkipFn = null;
      skipHint.style.display = 'none';
      podWrap.textContent = '';
      podWrap.appendChild(buildPodium(rk, false));
      const pm = playerMessage(rk, hasAdj);
      msg.style.display = pm.t ? '' : 'none';
      msg.textContent = pm.t;
      if (pm.s) msg.appendChild(h('span', 'sub', pm.s));
      msg.style.animation = 'none';
      void msg.offsetWidth;
      msg.style.animation = '';
      holds.forEach((e) => e.classList.add('show'));
      sfx('finish', 0.6);
    };
    // 1er rendu sans transition, puis transitions actives
    void tbl.offsetHeight;
    rk.forEach((r) => r.el.classList.remove('noanim'));
    if (!hasAdj) {
      S.resAnim = false;
      S.resSkipFn = null;
      S.resTimers.push(setTimeout(finalize, 60));
      return;
    }
    S.resAnim = true;
    S.resSkipFn = () => {
      crossOrder.forEach((ri) => reveal(rk[ri]));
      reorder();
      S.resTimers.push(setTimeout(finalize, 700));
      S.resAnim = false;
    };
    let t = 800;
    crossOrder.forEach((ri) => {
      const r = rk[ri];
      if (r.adj === 0 && !(r.det.shark || r.det.bonus || r.det.missile)) return;
      S.resTimers.push(setTimeout(() => reveal(r), t));
      t += 300;
    });
    S.resTimers.push(setTimeout(reorder, t + 350));
    S.resTimers.push(setTimeout(finalize, t + 1350));
    S.resTimers.push(setTimeout(() => (S.resAnim = false), t + 1350));
  }

  // ---------------------------------------------------------------- niveaux
  // carte du niveau 10 : tube transparent à anneaux, petit jet ski dedans, pieuvre et baudroie à lanterne autour
  const ABYSS_SVG = (function () {
    let rings = '';
    for (let i = 0; i <= 11; i++) { // anneaux le long de l'arc du tube (M -10 22 C 70 34, 120 74, 330 66)
      const t = 0.06 + i * 0.08, u = 1 - t;
      const x = u * u * u * -10 + 3 * u * u * t * 70 + 3 * u * t * t * 120 + t * t * t * 330;
      const y = u * u * u * 22 + 3 * u * u * t * 34 + 3 * u * t * t * 74 + t * t * t * 66;
      const dx = 3 * u * u * 80 + 6 * u * t * 50 + 3 * t * t * 210, dy = 3 * u * u * 12 + 6 * u * t * 40 + 3 * t * t * -8;
      rings += '<ellipse cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" rx="4.5" ry="15" transform="rotate(' + ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1) + ' ' + x.toFixed(1) + ' ' + y.toFixed(1) + ')" fill="none" stroke="#d8f7ff" stroke-opacity=".5" stroke-width="1.6"/>';
    }
    const d = 'M -10 22 C 70 34, 120 74, 330 66';
    return '<svg viewBox="0 0 320 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' +
      '<path d="' + d + '" fill="none" stroke="#8fe4ff" stroke-opacity=".28" stroke-width="30"/>' +
      '<path d="' + d + '" fill="none" stroke="#2f8fe0" stroke-opacity=".55" stroke-width="25"/>' +
      '<path d="M -10 30 C 70 42, 120 82, 330 74" fill="none" stroke="#63d8ff" stroke-opacity=".6" stroke-width="9"/>' + rings +
      // jet ski
      '<g transform="translate(176 62)"><path d="M-11 4 Q-4 -3 4 -2 L13 2 Q9 8 -8 8 Z" fill="#ffd23f" stroke="#1d1a2e" stroke-width="1.5"/><circle cx="-1" cy="-8" r="3.6" fill="#ffcf9e" stroke="#1d1a2e" stroke-width="1.3"/><path d="M-1 -4 L-2 1 M-1 -3 L5 -2" stroke="#f0433a" stroke-width="3" stroke-linecap="round"/><g fill="#eafcff"><circle cx="-16" cy="3" r="2"/><circle cx="-21" cy="0" r="1.5"/><circle cx="-25" cy="4" r="1.2"/></g></g>' +
      // pieuvre
      '<g transform="translate(232 33) scale(.92)" stroke="#1d1a2e" stroke-width="1.5"><path d="M-12 6 q-9 6 -14 2 M-8 9 q-6 10 -11 9 M-2 10 q-1 9 -4 12 M5 10 q4 8 2 12 M10 8 q8 6 12 3 M12 4 q8 0 11 -5" fill="none" stroke="#ff8fb8" stroke-width="5" stroke-linecap="round"/><path d="M-13 6 Q-15 -13 0 -14 Q15 -13 13 6 Q0 14 -13 6 Z" fill="#ff7aa8"/><circle cx="-5" cy="-3" r="4.2" fill="#fff"/><circle cx="5" cy="-3" r="4.2" fill="#fff"/><circle cx="-4" cy="-2" r="1.8" fill="#1d1a2e"/><circle cx="4" cy="-2" r="1.8" fill="#1d1a2e"/><path d="M-4 4 Q0 8 4 4" fill="none"/></g>' +
      // baudroie à lanterne
      '<g transform="translate(120 88)"><circle class="lure" cx="19" cy="-13" r="9" fill="#ffe98a" fill-opacity=".45"/><path d="M6 -7 Q12 -18 19 -13" fill="none" stroke="#1d1a2e" stroke-width="1.6"/><circle cx="19" cy="-13" r="3.6" fill="#fff3a0" stroke="#1d1a2e" stroke-width="1.2"/><path d="M-20 -4 L-12 0 L-20 6 Z" fill="#7a63d8" stroke="#1d1a2e" stroke-width="1.4"/><ellipse cx="0" cy="0" rx="13" ry="9" fill="#8f78ee" stroke="#1d1a2e" stroke-width="1.5"/><circle cx="6" cy="-3" r="2.2" fill="#fff" stroke="#1d1a2e" stroke-width="1"/><path d="M4 4 l2 -2 l2 2 l2 -2 l2 1" fill="none" stroke="#fff" stroke-width="1.5"/></g>' +
      '<g fill="#bff0ff" fill-opacity=".8"><circle cx="96" cy="70" r="2"/><circle cx="90" cy="62" r="1.4"/><circle cx="290" cy="90" r="1.8"/><circle cx="30" cy="80" r="1.6"/></g></svg>';
  })();
  const LV_COL = ['#2fb8d6', '#f08a6a', '#3fbf6a', '#8a63d2', '#ff8f3a', '#3f9f45'];
  // petit brachiosaure (carte du niveau rivière / dinosaures)
  const DINO_SVG =
    '<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M32 27q7 1 7.5 8.5-3-4.5-8-4.5z" fill="#7ad65e" stroke="#1d1a2e" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M17.5 36v-5M22 36.5v-5M28 36.5v-5M31.5 36v-5" stroke="#1d1a2e" stroke-width="5.6" stroke-linecap="round"/><path d="M17.5 36v-5M22 36.5v-5M28 36.5v-5M31.5 36v-5" stroke="#5cbf47" stroke-width="2.4" stroke-linecap="round"/>' +
    '<ellipse cx="25" cy="28" rx="10" ry="6.5" fill="#7ad65e" stroke="#1d1a2e" stroke-width="2"/>' +
    '<path d="M18 26.5Q11.5 20 11.5 8" fill="none" stroke="#1d1a2e" stroke-width="7.4" stroke-linecap="round"/><path d="M18 26.5Q11.5 20 11.5 8" fill="none" stroke="#7ad65e" stroke-width="3.6" stroke-linecap="round"/>' +
    '<ellipse cx="9.5" cy="6.6" rx="5.6" ry="3.9" fill="#7ad65e" stroke="#1d1a2e" stroke-width="2"/><circle cx="8" cy="5.6" r="1.2" fill="#1d1a2e"/><path d="M4.6 8.4q2 1.4 4.4.6" fill="none" stroke="#1d1a2e" stroke-width="1.2" stroke-linecap="round"/>' +
    '<circle cx="24" cy="25" r="1.7" fill="#4aa83a"/><circle cx="28.5" cy="27.5" r="1.4" fill="#4aa83a"/><circle cx="21" cy="29" r="1.2" fill="#4aa83a"/></svg>';
  // un niveau est jouable s'il est débloqué par la progression, ou toujours ouvert (L.alwaysOpen)
  function lvOpen(i) {
    const L = S.levels[i];
    return !!L && (i < S.unlocked || !!L.alwaysOpen);
  }
  // déplacement clavier : saute les niveaux verrouillés dans la direction ; sinon secoue le voisin
  function stepLevel(d) {
    const n = S.levels.length;
    let j = S.lvSel + d;
    while (j >= 0 && j < n && !lvOpen(j)) j += d;
    if (j >= 0 && j < n) selectLevel(j, true);
    else if (S.lvSel + d >= 0 && S.lvSel + d < n) selectLevel(S.lvSel + d, true);
  }
  function buildLevels() {
    const scr = h('div', 'tt-screen tt-modal scroll');
    scr.id = 'tt-levels';
    S.lvGrid = h('div', 'tt-lvl-grid');
    S.lvGrid.setAttribute('role', 'radiogroup');
    S.lvGrid.setAttribute('aria-label', 'Choisis ton niveau');
    S.lvNote = h('div', 'tt-note');
    S.lvNote.style.minHeight = '1.2em';
    const go = h('button', 'tt-btn green big', "C'EST PARTI !");
    go.type = 'button';
    go.addEventListener('click', confirmLevel);
    const back = h('button', 'tt-chip tt-lvl-back', '‹ Changer de pilote');
    back.type = 'button';
    back.addEventListener('click', () => {
      sfx('click');
      if (lockOk()) call('onMenu');
    });
    const foot = h('div', 'tt-sel-foot', [go]);
    foot.style.gap = '14px';
    foot.style.alignItems = 'center';
    foot.style.flexWrap = 'wrap';
    foot.insertBefore(back, go);
    scr.appendChild(h('div', 'tt-sel-wrap', [h('h2', 'tt-h2', 'Choisis ton niveau !'), buildDiffBar(), S.lvGrid, S.lvNote, foot]));
    S.lvCards = [];
    S.lvSel = 0;
    S.levels = [];
    S.unlocked = 1;
    S.screens.levels = scr;
    return scr;
  }
  // difficulté (TT.Difficulty, ai.js) : clic / tactile, ou touche D pour changer
  function buildDiffBar() {
    const bar = h('div', 'tt-diff');
    bar.setAttribute('role', 'radiogroup');
    bar.setAttribute('aria-label', 'Difficulté');
    bar.appendChild(h('span', 'lbl', 'Difficulté :'));
    S.diffBtns = [];
    const list = (TT.Difficulty && TT.Difficulty.list) || [];
    list.forEach((d) => {
      const b = h('button', 'tt-chip', [h('span', 'em', d.icon), d.label]);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.style.setProperty('--dc', d.color);
      b.addEventListener('click', () => setDiff(d.id));
      b._id = d.id;
      bar.appendChild(b);
      S.diffBtns.push(b);
    });
    if (!list.length) bar.style.display = 'none';
    return bar;
  }
  function setDiff(id) {
    if (!TT.Difficulty) return;
    const prev = TT.Difficulty.get();
    id = TT.Difficulty.set(id);
    if (id !== prev) sfx('select');
    updateDiffBar();
    // records de la difficulté choisie
    if (S.lvRecFn) {
      let recs = null;
      try {
        recs = S.lvRecFn();
      } catch (e) {}
      if (recs) S.lvRecs.forEach((el, i) => {
        if (!el) return;
        const r = recs[i];
        el.textContent = r == null ? '--:--.-' : fmtTime(r);
        el.classList.toggle('none', r == null);
      });
    }
  }
  function cycleDiff(d) {
    const list = (TT.Difficulty && TT.Difficulty.list) || [];
    if (!list.length) return;
    const i = list.findIndex((x) => x.id === TT.Difficulty.get());
    setDiff(list[(i + d + list.length) % list.length].id);
  }
  function updateDiffBar() {
    const cur = TT.Difficulty ? TT.Difficulty.get() : 'normal';
    (S.diffBtns || []).forEach((b) => b.setAttribute('aria-checked', b._id === cur ? 'true' : 'false'));
  }
  // pastille de difficulté (HUD, résultats)
  function diffBadge() {
    if (!TT.Difficulty) return null;
    const d = TT.Difficulty.info();
    const b = h('span', 'tt-dbadge', d.icon + ' ' + d.label.toUpperCase());
    b.style.setProperty('--dc', d.color);
    return b;
  }
  function showLevels(levels, unlockedCount, records, recFn) {
    if (!S.inited) return;
    S.lvRecFn = typeof recFn === 'function' ? recFn : null;
    S.lvRecs = [];
    updateDiffBar();
    S.levels = Array.isArray(levels) && levels.length ? levels : TT.Levels || [];
    S.unlocked = unlockedCount == null ? 1 : clamp(unlockedCount | 0, 1, S.levels.length || 1);
    const g = S.lvGrid;
    g.textContent = '';
    S.lvCards = [];
    S.lvNote.textContent = '';
    S.levels.forEach((L, i) => {
      const locked = !lvOpen(i);
      const dino = !!(L.river || L.sky === 'jungle');
      const space = !!(L.slide || L.sky === 'space');
      const abyss = !!(L.tube || L.deep);
      const rec = Array.isArray(records) ? records[i] : records ? (records[L.id] != null ? records[L.id] : records[i]) : null;
      const diff = clamp(Math.round(L.difficulty || i + 1), 1, 5);
      const stars = h('div', 'stars');
      for (let k = 0; k < 5; k++) stars.appendChild(icon('star', k < diff ? '' : 'off'));
      stars.setAttribute('aria-label', 'Difficulté ' + diff + ' sur 5');
      const meta = h('div', 'meta');
      if (locked) {
        meta.appendChild(icon('lock'));
        meta.appendChild(h('span', null, 'Verrouillé'));
      } else if (L.freeRoam) {
        meta.appendChild(h('span', null, 'BALADE'));
        meta.appendChild(h('span', 'rec none', 'libre'));
      } else {
        meta.appendChild(h('span', null, 'RECORD'));
        const re = h('span', 'rec' + (rec == null ? ' none' : ''), rec == null ? '--:--.-' : fmtTime(rec));
        meta.appendChild(re);
        S.lvRecs[i] = re;
      }
      const no = h('span', 'no', String(L.id != null ? L.id : i + 1));
      if (dino) {
        const dn = h('span', 'dn');
        dn.innerHTML = DINO_SVG;
        no.appendChild(dn);
      }
      const b = h('button', 'tt-lv' + (locked ? ' locked' : '') + (dino ? ' dino' : '') + (space ? ' space' : '') + (abyss ? ' abyss' : '') + (L.freeRoam ? ' roam' : ''), [
        no,
        h('div', 'bd', [h('div', 'nm', L.name || 'Niveau ' + (i + 1)), h('div', 'sb', L.subtitle || ''), stars]),
        meta,
      ]);
      if (abyss) {
        const art = h('span', 'art');
        art.innerHTML = ABYSS_SVG;
        b.insertBefore(art, b.firstChild);
      }
      if (L.isNew && !locked) b.appendChild(h('span', 'tt-new', 'NOUVEAU !'));
      b.type = 'button';
      b.setAttribute('role', 'radio');
      if (locked) b.setAttribute('aria-disabled', 'true');
      b.style.setProperty('--i', String(i));
      b.style.setProperty('--cc', LV_COL[i % LV_COL.length]);
      b.addEventListener('click', () => {
        if (locked) {
          b.classList.remove('shake');
          void b.offsetWidth;
          b.classList.add('shake');
          S.lvNote.textContent = 'Finis dans les 3 premiers du niveau précédent pour le débloquer';
          sfx('bump');
          return;
        }
        if (S.lvSel === i) confirmLevel();
        else selectLevel(i, false);
      });
      g.appendChild(b);
      S.lvCards.push(b);
    });
    // par défaut : dernier niveau joué (mémorisé), sinon le niveau 1
    const last = store.get('lastLevel', null);
    if (typeof last === 'number' && lvOpen(last)) S.lvSel = last;
    else if (!S.lvKeep || !lvOpen(S.lvSel)) S.lvSel = 0;
    updateLevelSel();
    show('levels');
  }
  function selectLevel(i, focus) {
    i = clamp(i, 0, S.levels.length - 1);
    if (!lvOpen(i)) {
      const b = S.lvCards[i];
      if (b) b.click();
      return;
    }
    if (i !== S.lvSel) sfx('select');
    S.lvSel = i;
    S.lvKeep = true;
    S.lvNote.textContent = '';
    updateLevelSel();
    if (focus) {
      const c = S.lvCards[i];
      try {
        c.focus({ preventScroll: true });
        c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (e) {}
    }
  }
  function updateLevelSel() {
    S.lvCards.forEach((c, i) => {
      const on = i === S.lvSel;
      c.classList.toggle('sel', on);
      c.setAttribute('aria-checked', on ? 'true' : 'false');
      c.tabIndex = on ? 0 : -1;
    });
  }
  function confirmLevel() {
    if (!lvOpen(S.lvSel) || !lockOk()) return;
    sfx('click');
    call('onLevel', S.lvSel);
  }

  // ---------------------------------------------------------------- transitions
  function show(name) {
    if (!S.inited || !S.screens[name]) return;
    const prev = S.screen;
    S.screen = name;
    S.root.setAttribute('data-screen', name);
    Object.keys(S.screens).forEach((k) => S.screens[k].classList.toggle('active', k === name));
    if (name !== 'race') {
      clearCountdown();
      releaseAll();
      if (S.paused) setPaused(false);
    }
    if (name === 'select') {
      S.lockUntil = 0;
      updateSelection();
    }
    if (name === 'title' || name === 'results' || name === 'levels') S.lockUntil = 0;
    if (name === 'levels') updateLevelSel();
    if (name !== 'results') {
      clearResTimers();
      S.resAnim = false;
    }
    if (name === 'race') {
      placeMinimap();
      try {
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      } catch (e) {}
    }
    if (prev !== name) {
      const scr = S.screens[name];
      setTimeout(() => {
        if (S.screen !== name) return;
        const f = name === 'select' ? S.cards[S.selected] && S.cards[S.selected].card : name === 'levels' ? S.lvCards[S.lvSel] : scr.querySelector('[data-autofocus]');
        if (f && f.focus) {
          try {
            f.focus({ preventScroll: true });
          } catch (e) {}
        }
      }, 320);
    }
  }

  // ---------------------------------------------------------------- entrées (clavier, tactile)
  function bindGlobal(root) {
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('dblclick', (e) => e.preventDefault());
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      releaseAll();
      if (S.screen === 'race' && !S.paused && !S.cdActive) togglePause(true);
    });
    // pas de zoom pincé / défilement pendant la course
    document.addEventListener('gesturestart', (e) => S.screen === 'race' && e.preventDefault());
    document.addEventListener(
      'touchmove',
      (e) => {
        if (S.screen === 'race' && (e.touches.length > 1 || e.target.closest('.tt-touch'))) e.preventDefault();
      },
      { passive: false }
    );
    // le contexte audio ne démarre que sur geste utilisateur
    const firstGesture = () => {
      if (S.lastGesture) return;
      S.lastGesture = true;
      try {
        if (TT.Audio && typeof TT.Audio.init === 'function') TT.Audio.init();
      } catch (e) {}
      try { if (TT.Talk && TT.Talk.unlock) TT.Talk.unlock(); } catch (e) {}
    };
    document.addEventListener('pointerdown', firstGesture, { capture: true });
    document.addEventListener('keydown', firstGesture, { capture: true });
    let rt = 0;
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', () => setTimeout(checkOrientation, 250));
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        placeMinimap();
        if (MM.data) buildMinimap();
      }, 150);
    });
  }

  const ARROWS = { ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1 };
  function keyName(e) {
    if (ARROWS[e.key]) return e.key;
    return e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
  }
  function fireUseItem() {
    S.useItem = true;
    input.useItem = true;
  }
  function consumeUseItem() {
    const v = S.useItem;
    S.useItem = false;
    input.useItem = false;
    return v;
  }
  function setKey(k, v) {
    switch (k) {
      case 'ArrowUp': case 'w': case 'z': K.up = v; return true;
      case 'ArrowDown': case 's': K.down = v; return true;
      case 'ArrowLeft': case 'a': case 'q': K.left = v; return true;
      case 'ArrowRight': case 'd': K.right = v; return true;
      case 'k': K.dive = v; return true;
      case 'i': K.rise = v; return true;
      case 'Shift': K.run = v; return true;
    }
    return false;
  }
  function onKeyDown(e) {
    if (!S.inited || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = keyName(e);
    const scr = S.screen;
    if (k === 'f' && !e.repeat) {
      e.preventDefault();
      toggleFullscreen();
      return;
    }
    if (k === 'o' && !e.repeat) {
      e.preventDefault();
      setAutoGas(!S.autoGas);
      sfx('click');
      toast(S.autoGas ? 'Gaz auto : OUI (↓ pour freiner)' : 'Gaz auto : NON', 'info');
      return;
    }
    if (scr === 'race') {
      if (S.paused && (k === 'Escape' || k === 'p' || k === 'Enter')) {
        e.preventDefault();
        togglePause(false);
        return;
      }
      if (k === 'p') { // Échap reste au navigateur (sortie du plein écran), pas de pause
        togglePause();
        return;
      }
      if (setKey(k, true) && ARROWS[k]) e.preventDefault();
      if (k === ' ') {
        e.preventDefault();
        if (!e.repeat) fireUseItem();
      }
      if (!e.repeat && !S.paused && !S.cdActive) {
        if (k === 'r') fireAction('back');
        else if (k === 'n') fireAction('swim');
        else if (k === 'e') fireAction('board');
      }
      return;
    }
    if (ARROWS[k] && scr !== 'results') e.preventDefault();
    const onBtn = e.target && e.target.tagName === 'BUTTON' && !e.target.classList.contains('tt-card') && !e.target.classList.contains('tt-lv');
    if (scr === 'select') {
      const n = S.cards.length;
      if (!n) return;
      const cols = Math.max(1, getComputedStyle(S.grid).gridTemplateColumns.split(' ').length);
      if (k === 'ArrowLeft') selectIndex(S.selected - 1, true);
      else if (k === 'ArrowRight') selectIndex(S.selected + 1, true);
      else if (k === 'ArrowUp') selectIndex(S.selected - cols >= 0 ? S.selected - cols : S.selected, true);
      else if (k === 'ArrowDown') selectIndex(S.selected + cols < n ? S.selected + cols : S.selected, true);
      else if (k === 'Enter' && !onBtn) {
        e.preventDefault();
        confirmSelect();
      }
    } else if (scr === 'levels') {
      const n = S.lvCards.length;
      if (!n) return;
      const cols = Math.max(1, getComputedStyle(S.lvGrid).gridTemplateColumns.split(' ').length);
      if (k === 'ArrowLeft' || k === 'ArrowUp') stepLevel(k === 'ArrowUp' ? -cols : -1);
      else if (k === 'ArrowRight' || k === 'ArrowDown') stepLevel(k === 'ArrowDown' ? cols : 1);
      else if (k === 'd' && !e.repeat) cycleDiff(1);
      else if (k === 'Enter' && !onBtn) {
        e.preventDefault();
        confirmLevel();
      }
    } else if (scr === 'title') {
      if ((k === 'Enter' || k === ' ') && !onBtn) {
        e.preventDefault();
        sfx('click');
        if (lockOk()) call('onStart');
      }
    } else if (scr === 'results') {
      if ((k === 'Enter' || k === ' ') && S.resAnim) {
        e.preventDefault();
        skipResults();
      } else if (k === 'Enter' && !onBtn) {
        e.preventDefault();
        sfx('click');
        if (lockOk()) call(S.resPrimary || 'onRestart');
      }
    }
  }
  function onKeyUp(e) {
    if (!S.inited) return;
    if (setKey(keyName(e), false) && S.screen === 'race' && ARROWS[e.key]) e.preventDefault();
  }

  // Mise à jour continue de input (steer lissé ~0.12 s côté clavier/boutons)
  let lastT = 0;
  function loop(now) {
    const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0.016;
    lastT = now;
    stepInput(dt);
    S.rotAcc = (S.rotAcc || 0) + dt;
    if (S.rotAcc > 0.5) {
      S.rotAcc = 0;
      if (S.isTouch) checkOrientation(); // filet : fin du compte à rebours, rotation sans événement resize
    }
    requestAnimationFrame(loop);
  }
  function stepInput(dt) {
    if (S.screen !== 'race' || S.paused) {
      input.throttle = 0;
      input.steer = 0;
      input.up = input.down = false;
      input.dive = input.rise = input.run = false;
      if (S.useItem) consumeUseItem();
      ACT.back = ACT.swim = ACT.board = false;
      return;
    }
    input.up = !!(K.up || T.gas);
    input.down = !!K.down;
    input.dive = !!(K.dive || T.dive);
    input.rise = !!(K.rise || T.rise);
    input.run = !!(K.run || T.run);
    const left = K.left || T.left;
    const right = K.right || T.right;
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    const step = dt / 0.12;
    const diff = target - input.steer;
    input.steer = Math.abs(diff) <= step ? target : input.steer + Math.sign(diff) * step;
    let thr = K.up || T.gas ? 1 : 0;
    if (S.autoGas) thr = K.down || T.gas ? 0 : 1;
    else if (K.down) thr = 0;
    input.throttle = thr;
  }

  // ---------------------------------------------------------------- API publique
  TT.UI = {
    init,
    setPortraits,
    show,
    countdown,
    updateHUD,
    setMinimap,
    updateMinimap,
    toast,
    showResults,
    showLevels,
    input,
    setMuted,
    // extensions (optionnelles)
    setPaused,
    setAutoGas,
    consumeUseItem,
    setContext,
    consumeAction,
    setFreeRoam(on) {
      if (S.root) S.root.classList.toggle('free-roam', !!on);
    },
    get autoGas() {
      return S.autoGas;
    },
    get screen() {
      return S.screen;
    },
    get paused() {
      return S.paused;
    },
    fmtTime,
  };
})();
