'use strict';

/*
 * RoyaltyLord - gestionnaire audio.
 *
 * Les fichiers viennent d'internet (pack « 80 CC0 RPG SFX » de
 * rubberduck, OpenGameArt.org, licence CC0) et sont embarqués en
 * data URI dans js/sounds.js. Ce module les décode via WebAudio et
 * les joue : play(name) pour un son, playSeq([...]) pour une courte
 * séquence (victoire). Le contexte est réactivé au premier geste
 * utilisateur (politique autoplay des navigateurs) et l'état muet
 * est conservé dans localStorage.
 */
(function () {

  const MUTE_KEY = 'royaltylord.mute';
  const URIS = (typeof window !== 'undefined' && window.RLASOUNDS) || {};

  let ctx = null;
  const buffers = {};          // nom -> AudioBuffer décodé
  const pending = {};          // nom -> Promise de décodage
  const lastPlay = {};         // nom -> timestamp (anti-spam)
  let muted = false;

  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (e) { /* ignore */ }

  function ensureCtx() {
    if (ctx) return ctx;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    } catch (e) { ctx = null; }
    return ctx;
  }

  // premier geste utilisateur : réveille le contexte audio
  function unlock() {
    const c = ensureCtx();
    if (c && c.state === 'suspended' && c.resume) c.resume().catch(() => {});
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', unlock, { capture: true });
    document.addEventListener('keydown', unlock, { capture: true });
  }

  function decode(name) {
    if (buffers[name]) return Promise.resolve(buffers[name]);
    if (pending[name]) return pending[name];
    const uri = URIS[name];
    if (!uri || typeof fetch !== 'function') return Promise.resolve(null);
    pending[name] = fetch(uri)
      .then((r) => r.arrayBuffer())
      .then((ab) => new Promise((res, rej) => {
        const c = ensureCtx();
        if (!c) { res(null); return; }
        c.decodeAudioData(ab, (buf) => { buffers[name] = buf; res(buf); }, () => res(null));
      }))
      .catch(() => null);
    return pending[name];
  }

  function start(buf, when, vol, rate) {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate || 1;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain).connect(ctx.destination);
    src.start(when);
  }

  /* Joue un son par son nom (see js/sounds.js). opts : vol (0..1),
   * rate (vitesse/hauteur), minGap (ms entre deux déclenchements). */
  function play(name, opts) {
    const o = opts || {};
    if (muted) return;
    const gap = o.minGap || 0;
    if (gap) {
      const now = Date.now();
      if (lastPlay[name] && now - lastPlay[name] < gap) return;
      lastPlay[name] = now;
    }
    const c = ensureCtx();
    if (!c || c.state === 'suspended') return;   // pas encore débloqué : silence
    decode(name).then((buf) => {
      if (!buf || !ctx || ctx.state === 'suspended') return;
      start(buf, 0, o.vol !== undefined ? o.vol : 0.5, o.rate);
    });
  }

  /* Courte séquence (ex. victoire : gemme puis pluie de pièces). */
  function playSeq(names, opts) {
    const o = opts || {};
    if (muted) return;
    const c = ensureCtx();
    if (!c || c.state === 'suspended') return;
    const gap = o.gapMs !== undefined ? o.gapMs : 140;
    names.forEach((name, i) => {
      decode(name).then((buf) => {
        if (!buf || !ctx || ctx.state === 'suspended') return;
        start(buf, ctx.currentTime + (i * gap) / 1000,
          o.vol !== undefined ? o.vol : 0.5, o.rate);
      });
    });
  }

  function isMuted() { return muted; }

  function setMuted(v) {
    muted = !!v;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  window.RLSND = { play, playSeq, isMuted, setMuted, unlock };
})();
