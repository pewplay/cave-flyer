/*
 * Cave Flyer — PewPlay original one-button arcade, revised shell.
 * Core kept from the original game: hold to climb, release to drop,
 * an endless winding cave that narrows and speeds up, boulders in
 * the tunnel, diamond crystals worth +5 metres, score in metres.
 * Everything (art, sound) is generated in code.
 * Rifacimento: HUD zero-barre in DOM (modalità alto-sinistra, distanza
 * grande alto-centro, fullscreen rosso alto-destra anche in menu),
 * colori propri roccia calda/corallo/teal/oro, niente pillole.
 * Revision: common pp-start/pp-panel shell, light/dark theme, three
 * modes (Gentle with a one-crash lamp shield / Classic original /
 * Turbo x1.5), striped boulders with a triangle marker so hazards
 * differ by shape too, near-miss bonus, 100 m milestones, fixed-step
 * physics, multi-touch hold tracking.
 */
(function () {
  'use strict';

  var GAME_ID = 'cave-flyer';
  var TAU = Math.PI * 2;
  var SEG = 24; // cave segment width at scale 1 (original)

  /* Storage: keys prefixed with the game id. Old keys kept: the old
     best (best) is the Classic best; played/muted keep their formats
     (JSON-encoded, as the old kit wrote them). */
  var store = {
    get: function (k, d) {
      try {
        var v = localStorage.getItem(GAME_ID + ':' + k);
        if (v === null) return d;
        try { return JSON.parse(v); } catch (e) { return v; }
      } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* ignore */ }
    }
  };

  // Gentle: wider/slower cave, fewer boulders, one shield save.
  // Classic: the original numbers. Turbo x1.5: faster, tighter,
  // denser boulders, score and a half again.
  var MODES = {
    gentle:  { label: 'Gentle',  gap0: 0.70, gapMin: 0.42, narrow: 0.022,
               speed0: 220, speedGain: 200, speedDiv: 40,
               rockEvery: 36, rockMin: 18, shield: true, mult: 1 },
    classic: { label: 'Classic', gap0: 0.62, gapMin: 0.30, narrow: 0.03,
               speed0: 260, speedGain: 260, speedDiv: 30,
               rockEvery: 30, rockMin: 14, shield: false, mult: 1 },
    turbo:   { label: 'Turbo',   gap0: 0.58, gapMin: 0.27, narrow: 0.038,
               speed0: 320, speedGain: 300, speedDiv: 24,
               rockEvery: 24, rockMin: 11, shield: false, mult: 1.5 }
  };
  var BEST_KEY = { gentle: 'best:gentle', classic: 'best', turbo: 'best:turbo' };
  var mode = 'classic';
  if (MODES[store.get('mode', '')]) mode = store.get('mode', 'classic');
  function conf() { return MODES[mode]; }
  var bests = {
    gentle: +store.get(BEST_KEY.gentle, 0) || 0,
    classic: +store.get(BEST_KEY.classic, 0) || 0,
    turbo: +store.get(BEST_KEY.turbo, 0) || 0
  };

  /* DOM */
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    corner: $('corner'), btnPause: $('btn-pause'), btnSound: $('btn-sound'),
    btnFs: $('btn-fullscreen'), hudMode: $('hud-mode'),
    hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'), sbMetres: $('sb-metres'),
    sbScore: $('sb-score'), sbBest: $('sb-best'), sbGems: $('sb-gems'),
    holdHint: $('hold-hint'),
    sr: $('sr-status'), start: $('start'), record: $('record'),
    overlay: $('overlay'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
  function announce(msg) { if (ui.sr) ui.sr.textContent = msg; }
  var hudCache = '';
  function syncHud() {
    var inGame = state === 'playing' || state === 'paused' || state === 'over';
    ui.hudMode.classList.toggle('hidden', !inGame);
    ui.scoreboard.classList.toggle('hidden', !inGame);
    ui.btnPause.classList.toggle('hidden', !inGame);
    ui.btnSound.classList.toggle('hidden', !inGame);
    ui.holdHint.classList.toggle('hidden', !(state === 'playing' && metres() < 12 && !auto));
    if (!inGame) { hudCache = ''; return; }
    var sub = conf().mult > 1 ? 'Score ×1.5 · hold to climb'
      : shield ? 'Lamp shield ready · hold to climb' : 'Hold to climb · release to drop';
    var key = [mode, metres(), score(), Math.max(bests[mode], score()), gemCount, sub].join('|');
    if (key === hudCache) return;
    hudCache = key;
    ui.hudModeName.textContent = conf().label + (conf().mult > 1 ? ' ×1.5' : '');
    ui.hudModeSub.textContent = sub;
    ui.sbMetres.textContent = metres();
    ui.sbScore.textContent = score();
    ui.sbBest.textContent = Math.max(bests[mode], score());
    ui.sbGems.textContent = gemCount;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* Sound: tiny Web Audio synth */
  var Snd = {
    ac: null, muted: store.get('muted', false) === true,
    init: function () {
      if (!this.ac) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (AC) { try { this.ac = new AC(); } catch (e) { this.ac = null; } }
      }
      if (this.ac && this.ac.state === 'suspended') this.ac.resume();
    },
    setMuted: function (m) { this.muted = m; store.set('muted', m); },
    ok: function () { return this.ac && this.ac.state === 'running' && !this.muted; },
    tone: function (f0, f1, dur, type, vol, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.08, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.ac.destination);
      o.start(t); o.stop(t + dur + 0.02);
    },
    noise: function (dur, vol, freq, delay) {
      if (!this.ok()) return;
      var t = this.ac.currentTime + (delay || 0);
      var n = Math.floor(this.ac.sampleRate * dur);
      var buf = this.ac.createBuffer(1, n, this.ac.sampleRate);
      var ch = buf.getChannelData(0);
      for (var i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      var src = this.ac.createBufferSource(); src.buffer = buf;
      var f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 800;
      var g = this.ac.createGain(); g.gain.value = vol || 0.06;
      src.connect(f); f.connect(g); g.connect(this.ac.destination);
      src.start(t);
    },
    crystal: function () { this.tone(1100, 1650, 0.1, 'sine', 0.08); },
    near: function () { this.noise(0.12, 0.045, 1800); },
    milestone: function () { this.tone(660, 660, 0.09, 'triangle', 0.08); this.tone(880, 880, 0.12, 'triangle', 0.08, 0.09); },
    shield: function () { this.tone(520, 1040, 0.18, 'triangle', 0.1); this.noise(0.2, 0.06, 1200); },
    crash: function () { this.noise(0.6, 0.22, 600); this.tone(120, 60, 0.4, 'sawtooth', 0.07); }
  };
  function syncSoundBtn() {
    ui.btnSound.setAttribute('aria-pressed', Snd.muted ? 'false' : 'true');
    ui.btnSound.setAttribute('aria-label', Snd.muted ? 'Sound off' : 'Sound on');
  }

  /* State */
  var state = 'menu'; // menu | playing | paused | over
  var cave = [], rocks = [], gems = [], smoke = [], parts = [], floats = [];
  var ship = { y: 0, vy: 0, tilt: 0 };
  var dist = 0, speed = 0, gemCount = 0, nearCount = 0;
  var shield = false, invuln = 0, shake = 0, banner = null, lastMile = 0;
  var auto = false, overAt = 0, time = 0;
  var geo = { W: 0, H: 0, u: 1, seg: SEG, shipX: 0 };
  var rnd = Math.random;

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function layout() {
    var W = canvas.clientWidth || window.innerWidth;
    var H = canvas.clientHeight || window.innerHeight;
    var u = clamp(Math.min(W / 960, H / 600), 0.55, 1.6);
    geo = { W: W, H: H, u: u, seg: SEG * Math.max(0.7, u), shipX: W * 0.25 };
  }
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round((canvas.clientWidth || window.innerWidth) * dpr);
    canvas.height = Math.round((canvas.clientHeight || window.innerHeight) * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
  }
  window.addEventListener('resize', resize);

  function segX(i) { return i * geo.seg - dist * geo.u; }
  function wallsAt(x) {
    var f = (x + dist * geo.u) / geo.seg, i = Math.floor(f), t = f - i;
    var a = cave[i] || cave[0] || { mid: 0.5, gap: 0.62 };
    var b = cave[i + 1] || a;
    var mid = lerp(a.mid, b.mid, t), gap = lerp(a.gap, b.gap, t);
    return { top: (mid - gap / 2) * geo.H, bot: (mid + gap / 2) * geo.H };
  }
  function grow() {
    var c = conf(), last = cave[cave.length - 1], d = dist / 1000;
    var gap = clamp(c.gap0 - d * c.narrow, c.gapMin, c.gap0);
    var mid = clamp(last.mid + (rnd() - 0.5) * 0.04 + Math.sin(cave.length * 0.05) * 0.008,
                    gap / 2 + 0.04, 1 - gap / 2 - 0.04);
    cave.push({ mid: mid, gap: gap });
    var i = cave.length - 1;
    var every = Math.max(c.rockMin, c.rockEvery - Math.floor(d * 2));
    if (i % every === 0 && d > 0.3) {
      rocks.push({ i: i, off: (rnd() - 0.5) * gap * 0.55, h: 0.08 + rnd() * 0.06, passed: false });
    }
    if (rnd() < 0.05) gems.push({ i: i, off: (rnd() - 0.5) * gap * 0.6, got: false });
  }
  function prep(seed) {
    rnd = mulberry(seed == null ? Math.floor(Math.random() * 1e9) : seed);
    cave = []; rocks = []; gems = []; smoke = []; parts = []; floats = [];
    layout();
    for (var i = 0; i < 14; i++) cave.push({ mid: 0.5, gap: conf().gap0 });
    while (cave.length < 90) grow(); // winding from the start, flat only at take-off
    ship = { y: geo.H * 0.5, vy: 0, tilt: 0 };
    dist = 0; speed = conf().speed0; gemCount = 0; nearCount = 0;
    shield = !!conf().shield; invuln = 0; shake = 0; banner = null; lastMile = 0;
    clearHolds();
  }
  function metres() { return Math.floor(dist / 10); }
  function score() { return Math.floor(metres() * conf().mult); }

  function start(m, opts) {
    if (MODES[m]) { mode = m; store.set('mode', m); }
    Snd.init();
    auto = false;
    prep(opts && opts.seed);
    if (!opts || !opts.quiet) store.set('played', (+store.get('played', 0) || 0) + 1);
    state = 'playing';
    ui.start.classList.add('hidden');
    ui.overlay.classList.add('hidden');
    syncHud();
    announce(conf().label + ' flight started. Hold to climb, release to drop.' +
             (shield ? ' Lamp shield ready.' : ''));
  }
  function toMenu() {
    state = 'menu'; auto = false; clearHolds();
    prep(1234567);
    ui.overlay.classList.add('hidden');
    ui.start.classList.remove('hidden');
    syncHud();
    refreshRecord();
  }
  function refreshRecord() {
    ui.record.textContent =
      'Best — Gentle ' + bests.gentle + ' · Classic ' + bests.classic +
      ' · Turbo ' + bests.turbo + ' · Flights ' + (+store.get('played', 0) || 0);
  }
  function showPanel(eyebrow, title, text, primary, onPrimary) {
    ui.ovTitle.textContent = eyebrow;
    ui.ovName.textContent = title;
    ui.ovText.textContent = text;
    ui.ovPrimary.textContent = primary;
    ui.ovPrimary.onclick = function () { Snd.init(); onPrimary(); };
    ui.ovSecondary.onclick = function () { toMenu(); };
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }
  function pause() {
    if (state !== 'playing') return;
    state = 'paused'; clearHolds();
    showPanel('Paused', 'Cave Flyer',
      metres() + ' m flown · ' + gemCount + ' crystals' +
      (shield ? ' · shield ready' : '') + '.',
      'Resume', resume);
    announce('Paused at ' + metres() + ' metres.');
  }
  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    ui.overlay.classList.add('hidden');
    announce('Flying again.');
  }
  function burst(x, y, colors, n, spd) {
    if (reduced) n = Math.min(n, 12);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, v = (0.25 + Math.random() * 0.75) * spd;
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60,
                   t: 0, life: 0.7 + Math.random() * 0.6,
                   r: 2 + Math.random() * 3, col: colors[i % colors.length] });
    }
  }
  function crash() {
    if (shield) {
      shield = false; invuln = 1.4;
      var w = wallsAt(geo.shipX);
      ship.y = (w.top + w.bot) / 2; ship.vy = 0;
      burst(geo.shipX, ship.y, ['#7ff0ff', '#ffd27a', '#ffffff'], 34, 260);
      floats.push({ x: geo.shipX, y: ship.y - 34 * geo.u, text: 'Shield saved you!', t: 0, col: '#7ff0ff' });
      Snd.shield();
      announce('The lamp shield saved you. Keep flying!');
      return;
    }
    state = 'over'; overAt = time; clearHolds();
    if (!reduced) shake = 12;
    Snd.crash();
    burst(geo.shipX, ship.y, ['#ffb13b', '#ff6a3d', '#ffffff', '#8a7a80'], 60, 380);
    var sc = score(), rec = sc > bests[mode];
    if (rec) { bests[mode] = sc; store.set(BEST_KEY[mode], sc); }
    announce('Crashed at ' + metres() + ' metres. Score ' + sc + (rec ? ', a new best!' : '.'));
    setTimeout(function () {
      if (state !== 'over') return;
      showPanel(conf().label + (rec && sc > 0 ? ' · New best!' : ''),
        'Crashed!',
        metres() + ' m flown · score ' + sc + ' · best ' + bests[mode] +
        ' · ' + gemCount + ' crystals · ' + nearCount + ' near misses.',
        'Fly again', function () { start(mode); });
    }, reduced ? 250 : 900);
  }

  /* Input: every held pointer/key tracked separately, so lifting one
     finger never drops the helicopter while another still holds. */
  var pointers = {}, keys = {};
  function holding() {
    if (auto) return autoHold;
    for (var k in pointers) if (pointers[k]) return true;
    return !!(keys.Space || keys.ArrowUp || keys.KeyW);
  }
  function clearHolds() { pointers = {}; keys = {}; }
  var autoHold = false;
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    Snd.init();
    pointers[e.pointerId] = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  function releasePointer(e) { delete pointers[e.pointerId]; }
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      if (state === 'playing') { keys[e.code] = true; Snd.init(); e.preventDefault(); }
      else if (state === 'menu' || state === 'paused' || state === 'over') {
        // let focused buttons take Space/Enter as usual
        if (e.code !== 'Space') e.preventDefault();
      }
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
      if (state === 'playing') pause();
      else if (state === 'paused') resume();
    } else if (e.code === 'KeyM') {
      Snd.setMuted(!Snd.muted); syncSoundBtn();
    }
  });
  window.addEventListener('keyup', function (e) { delete keys[e.code]; });
  window.addEventListener('blur', function () { if (state === 'playing') pause(); clearHolds(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'playing') pause();
  });

  /* Simulation: fixed step 120/s, original physics numbers. */
  function step(dt) {
    var c = conf();
    for (var i = smoke.length - 1; i >= 0; i--) {
      var s = smoke[i];
      s.x -= speed * geo.u * dt * 0.6; s.y -= 12 * dt; s.t += dt;
      if (s.t >= 1) smoke.splice(i, 1);
    }
    for (var j = parts.length - 1; j >= 0; j--) {
      var p = parts[j];
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt;
      if (p.t >= p.life) parts.splice(j, 1);
    }
    for (var f = floats.length - 1; f >= 0; f--) {
      floats[f].t += dt; floats[f].y -= 34 * dt;
      if (floats[f].t > 1.1) floats.splice(f, 1);
    }
    if (banner) { banner.t += dt; if (banner.t > 1.6) banner = null; }
    if (state !== 'playing') return;

    speed = c.speed0 + Math.min(c.speedGain, dist / c.speedDiv);
    dist += speed * dt;
    while (segX(cave.length - 1) < geo.W + geo.seg * 2) grow();

    if (auto) {
      // autopilot (screenshots/tests): PD control toward the tunnel
      // centre ahead, steering above/below boulders in good time
      var wa = wallsAt(geo.shipX + 190 * geo.u);
      var targetY = (wa.top + wa.bot) / 2;
      for (var q = 0; q < rocks.length; q++) {
        var rx = segX(rocks[q].i);
        if (rx > geo.shipX - 20 && rx < geo.shipX + 300 * geo.u) {
          var wr = wallsAt(rx), cy = (wr.top + wr.bot) / 2 + rocks[q].off * geo.H;
          var hh = rocks[q].h * geo.H, margin = hh / 2 + 34 * geo.u;
          var above = cy - margin, below = cy + margin;
          targetY = Math.abs(above - ship.y) < Math.abs(below - ship.y) ? above : below;
          targetY = clamp(targetY, wr.top + 26 * geo.u, wr.bot - 26 * geo.u);
        }
      }
      var wantVy = clamp((targetY - ship.y) * 3.2, -330 * geo.u, 330 * geo.u);
      autoHold = ship.vy > wantVy;
    }
    var acc = holding() ? -1150 : 900;
    ship.vy = clamp(ship.vy + acc * geo.u * dt, -420 * geo.u, 460 * geo.u);
    ship.y += ship.vy * dt;
    ship.tilt = lerp(ship.tilt, clamp(ship.vy / (500 * geo.u), -0.5, 0.5), Math.min(1, dt * 8));
    if (!reduced && Math.random() < 0.35) {
      smoke.push({ x: geo.shipX - 18 * geo.u, y: ship.y + 4, t: 0, r: (3 + Math.random() * 3) * geo.u });
    }
    if (invuln > 0) invuln -= dt;

    var mile = Math.floor(metres() / 100);
    if (mile > lastMile) {
      lastMile = mile;
      banner = { text: (mile * 100) + ' m', t: 0 };
      Snd.milestone();
      announce((mile * 100) + ' metres.');
    }

    var r = 11 * geo.u, dxs = [-14, 0, 14], hit = false;
    for (var d = 0; d < dxs.length && !hit; d++) {
      var w = wallsAt(geo.shipX + dxs[d] * geo.u);
      if (ship.y - r < w.top || ship.y + r > w.bot) hit = true;
    }
    for (var k = 0; k < rocks.length; k++) {
      var rk = rocks[k], x = segX(rk.i), wk = wallsAt(x);
      var cy2 = (wk.top + wk.bot) / 2 + rk.off * geo.H, hh = rk.h * geo.H;
      var overlapX = Math.abs(x + geo.seg * 0.5 - geo.shipX) < geo.seg * 0.5 + r;
      var dy = Math.abs(cy2 - ship.y);
      if (overlapX && dy < hh / 2 + r * 0.7) hit = true;
      if (!rk.passed && x + geo.seg < geo.shipX - r) {
        rk.passed = true;
        if (dy < hh / 2 + r * 2.6) { // skimmed past it
          nearCount++; dist += 20; // +2 m
          floats.push({ x: geo.shipX, y: ship.y - 30 * geo.u, text: 'Close! +2 m', t: 0, col: '#ffd27a' });
          Snd.near();
        }
      }
    }
    if (hit && invuln <= 0) { crash(); return; }
    if (hit) { // still inside the rock while invulnerable: nudge to centre
      var wc = wallsAt(geo.shipX);
      ship.y = lerp(ship.y, (wc.top + wc.bot) / 2, 0.2);
    }
    for (var g = 0; g < gems.length; g++) {
      var gm = gems[g];
      if (gm.got) continue;
      var gx = segX(gm.i), wg = wallsAt(gx);
      var gy = (wg.top + wg.bot) / 2 + gm.off * geo.H;
      if (Math.hypot(gx - geo.shipX, gy - ship.y) < r * 2) {
        gm.got = true; gemCount++; dist += 50; // +5 m, as the original
        floats.push({ x: gx, y: gy - 12, text: '+5 m', t: 0, col: '#7ff0ff' });
        Snd.crystal();
      }
    }
    var minI = Math.floor(dist * geo.u / geo.seg) - 4;
    rocks = rocks.filter(function (rk2) { return rk2.i > minI; });
    gems = gems.filter(function (g2) { return g2.i > minI; });
  }

  /* Drawing */
  function palette() {
    return isDark() ? {
      bg0: '#1d1622', bg1: '#0b080d', far: '#241b2c', stal: '#1a141e',
      rock: '#6a5a62', rockDark: '#57454e', boulder: '#7a6a70',
      edge: 'rgba(255,190,120,.4)', hud: '#ffffff', hudDim: 'rgba(255,255,255,.78)',
      vig: 0.7
    } : {
      bg0: '#e9dcc8', bg1: '#d3bda6', far: '#dfcfba', stal: '#cbb49c',
      rock: '#a08a90', rockDark: '#8a7278', boulder: '#96808a',
      edge: 'rgba(255,170,80,.65)', hud: '#2c1e24', hudDim: 'rgba(44,30,36,.75)',
      vig: 0.28
    };
  }
  function hash2(x, y) {
    var n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function speckle(x0, y0, w, h, offX, colA, colB) {
    var cell = 46;
    var startX = Math.floor((offX) / cell) - 1;
    for (var gx = startX; gx * cell - offX < x0 + w + cell; gx++) {
      for (var gy = Math.floor(y0 / cell) - 1; gy * cell < y0 + h + cell; gy++) {
        var hx = hash2(gx, gy), hy = hash2(gy, gx * 3 + 1);
        var px = gx * cell - offX + hx * cell, py = gy * cell + hy * cell;
        if (px < x0 - 8 || px > x0 + w + 8 || py < y0 - 8 || py > y0 + h + 8) continue;
        ctx.fillStyle = hx > 0.5 ? colA : colB;
        ctx.beginPath();
        ctx.ellipse(px, py, 3 + hx * 9, 2 + hy * 6, hx * 3, 0, TAU);
        ctx.fill();
      }
    }
  }
  function wallPath(top) {
    var W = geo.W, H = geo.H;
    ctx.beginPath();
    ctx.moveTo(-10, top ? -10 : H + 10);
    for (var x = -geo.seg; x <= W + geo.seg; x += geo.seg / 2) {
      var w = wallsAt(x);
      ctx.lineTo(x, top ? w.top : w.bot);
    }
    ctx.lineTo(W + 10, top ? -10 : H + 10);
    ctx.closePath();
  }
  function copter(x, y, u, tilt) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(tilt); ctx.scale(u, u);
    ctx.fillStyle = '#c94a2c';
    ctx.beginPath(); ctx.moveTo(-8, -3); ctx.lineTo(-34, -2); ctx.lineTo(-34, 2); ctx.lineTo(-8, 4); ctx.fill();
    ctx.fillStyle = '#e9e4d8';
    ctx.save(); ctx.translate(-34, 0); ctx.rotate(reduced ? 0.6 : time * 40);
    ctx.fillRect(-1, -7, 2, 14); ctx.restore();
    var g = ctx.createLinearGradient(0, -12, 0, 12);
    g.addColorStop(0, '#ff8a5a'); g.addColorStop(1, '#a83a1e');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, 16, 11, 0, 0, TAU); ctx.fill();
    // teal scarf, PewPlay style
    ctx.fillStyle = '#2ec4b6';
    ctx.beginPath(); ctx.ellipse(-9, -6, 6, 3.4, -0.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-13, -4); ctx.lineTo(-22, 1 + Math.sin(time * 9) * 1.5);
    ctx.lineTo(-12, 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.ellipse(-2, 6.5, 13, 3.2, 0.06, 0, TAU); ctx.fill();
    ctx.fillStyle = '#bfe8ff';
    ctx.beginPath(); ctx.ellipse(6, -2, 8, 6.5, 0.2, 0, TAU); ctx.fill();
    ctx.fillStyle = '#5a4230';
    ctx.beginPath(); ctx.arc(5, -3.5, 3.1, 0, TAU); ctx.fill();
    ctx.fillStyle = '#c94a2c';
    ctx.beginPath(); ctx.arc(5, -5, 3.1, Math.PI, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.65)';
    ctx.beginPath(); ctx.ellipse(8, -5, 3, 1.6, 0.4, 0, TAU); ctx.fill();
    ctx.strokeStyle = isDark() ? '#3a3a40' : '#5a4a52'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-10, 14); ctx.lineTo(12, 14);
    ctx.moveTo(-5, 10); ctx.lineTo(-6, 14);
    ctx.moveTo(6, 10); ctx.lineTo(7, 14);
    ctx.stroke();
    ctx.fillStyle = isDark() ? '#3a3a40' : '#5a4a52';
    ctx.fillRect(-1.5, -16, 3, 6);
    var blade = reduced ? 22 : Math.abs(Math.cos(time * 50)) * 30;
    ctx.fillStyle = isDark() ? 'rgba(40,40,46,.85)' : 'rgba(70,55,62,.85)';
    ctx.fillRect(-blade, -17, blade * 2, 2.5);
    ctx.fillStyle = 'rgba(120,100,110,.18)';
    ctx.beginPath(); ctx.ellipse(0, -16, 30, 2.5, 0, 0, TAU); ctx.fill();
    ctx.restore();
    // nose lamp
    var lg = ctx.createRadialGradient(x + 16 * u, y + 4 * u, 0, x + 16 * u, y + 4 * u, 20 * u);
    lg.addColorStop(0, 'rgba(255,210,122,.75)');
    lg.addColorStop(1, 'rgba(255,210,122,0)');
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.arc(x + 16 * u, y + 4 * u, 20 * u, 0, TAU); ctx.fill();
  }
  function draw() {
    layout();
    var W = geo.W, H = geo.H, pal = palette();
    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      shake *= 0.88; if (shake < 0.3) shake = 0;
    }
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, pal.bg0); bg.addColorStop(1, pal.bg1);
    ctx.fillStyle = bg; ctx.fillRect(-16, -16, W + 32, H + 32);
    ctx.globalAlpha = 0.45;
    speckle(0, 0, W, H, dist * geo.u * 0.25, pal.far, pal.stal);
    ctx.globalAlpha = 1;
    // distant stalactites / stalagmites
    ctx.fillStyle = pal.stal;
    for (var k = 0; k < 14; k++) {
      var span = W + 200;
      var x = ((k * 173 - dist * geo.u * 0.4) % span + span) % span - 100;
      var h = (40 + (k * 37 % 90)) * geo.u;
      ctx.beginPath(); ctx.moveTo(x - 30, 0); ctx.lineTo(x, h); ctx.lineTo(x + 30, 0); ctx.fill();
      var x2 = ((k * 211 + 90 - dist * geo.u * 0.4) % span + span) % span - 100;
      var h2 = (34 + (k * 53 % 80)) * geo.u;
      ctx.beginPath(); ctx.moveTo(x2 - 26, H); ctx.lineTo(x2, H - h2); ctx.lineTo(x2 + 26, H); ctx.fill();
    }
    // cave walls
    [true, false].forEach(function (top) {
      ctx.save(); wallPath(top); ctx.clip();
      ctx.fillStyle = pal.rock; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.75;
      speckle(0, 0, W, H, dist * geo.u, pal.rockDark, pal.boulder);
      ctx.globalAlpha = 1;
      ctx.restore();
      ctx.save(); wallPath(top);
      ctx.strokeStyle = pal.edge; ctx.lineWidth = 3; ctx.stroke();
      ctx.restore();
    });
    // cristalli incastonati nella roccia (decoro, dentro le pareti) + polvere nella luce
    for (var ci = Math.max(0, Math.floor(dist * geo.u / geo.seg) - 2); ci < cave.length; ci++) {
      var cxp = segX(ci);
      if (cxp > W + geo.seg) break;
      if (hash2(ci, 7) < 0.86) continue;
      var wc2 = wallsAt(cxp), topWall = hash2(ci, 13) > 0.5;
      var cy3 = topWall ? wc2.top - 9 * geo.u : wc2.bot + 9 * geo.u;
      var cs = (4 + hash2(ci, 21) * 4) * geo.u;
      ctx.fillStyle = 'rgba(111,240,255,.15)';
      ctx.beginPath(); ctx.arc(cxp, cy3, cs * 1.9, 0, TAU); ctx.fill();
      ctx.fillStyle = '#9ff6ff';
      ctx.beginPath();
      ctx.moveTo(cxp, cy3 - cs * 1.25); ctx.lineTo(cxp + cs * 0.62, cy3);
      ctx.lineTo(cxp, cy3 + cs * 1.25); ctx.lineTo(cxp - cs * 0.62, cy3);
      ctx.closePath(); ctx.fill();
    }
    if (!reduced) {
      ctx.fillStyle = isDark() ? 'rgba(255,220,160,.35)' : 'rgba(120,90,60,.28)';
      for (var dm = 0; dm < 26; dm++) {
        var span2 = W + 80;
        var dx2 = ((dm * 149 - dist * geo.u * 0.55) % span2 + span2) % span2 - 40;
        var dy2 = ((dm * 97) % 100) / 100 * H + Math.sin(time * 0.7 + dm) * 5;
        ctx.beginPath(); ctx.arc(dx2, dy2, 1.4 + (dm % 3) * 0.7, 0, TAU); ctx.fill();
      }
    }
    // boulders: striped, with a triangle marker (shape, not just colour)
    rocks.forEach(function (rk) {
      var x = segX(rk.i), w = wallsAt(x);
      var cy = (w.top + w.bot) / 2 + rk.off * H, hh = rk.h * H;
      if (x < -geo.seg * 2 || x > W + geo.seg) return;
      ctx.save();
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, cy - hh / 2, geo.seg, hh, geo.seg * 0.35);
      else ctx.rect(x, cy - hh / 2, geo.seg, hh);
      ctx.clip();
      ctx.fillStyle = pal.boulder; ctx.fillRect(x, cy - hh / 2, geo.seg, hh);
      ctx.strokeStyle = 'rgba(40,26,32,.45)'; ctx.lineWidth = 4;
      for (var sx = x - hh; sx < x + geo.seg + hh; sx += 13) {
        ctx.beginPath(); ctx.moveTo(sx, cy + hh / 2); ctx.lineTo(sx + hh * 0.6, cy - hh / 2); ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = 'rgba(40,26,32,.55)'; ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, cy - hh / 2, geo.seg, hh, geo.seg * 0.35);
      else ctx.rect(x, cy - hh / 2, geo.seg, hh);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(40,26,32,.5)'; ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x + geo.seg * 0.3, cy - hh * 0.42);
      ctx.lineTo(x + geo.seg * 0.45, cy - hh * 0.12);
      ctx.lineTo(x + geo.seg * 0.34, cy + hh * 0.2);
      ctx.moveTo(x + geo.seg * 0.45, cy - hh * 0.12);
      ctx.lineTo(x + geo.seg * 0.68, cy - hh * 0.3);
      ctx.stroke();
      var ms = Math.min(9 * geo.u, hh * 0.3);
      ctx.fillStyle = '#ffd27a';
      ctx.beginPath();
      ctx.moveTo(x + geo.seg / 2, cy - ms);
      ctx.lineTo(x + geo.seg / 2 + ms * 0.9, cy + ms * 0.75);
      ctx.lineTo(x + geo.seg / 2 - ms * 0.9, cy + ms * 0.75);
      ctx.closePath(); ctx.fill();
    });
    // crystals: diamonds
    gems.forEach(function (gm) {
      if (gm.got) return;
      var x = segX(gm.i), w = wallsAt(x);
      var y = (w.top + w.bot) / 2 + gm.off * H, s = 9 * geo.u;
      if (x < -40 || x > W + 40) return;
      var pulse = reduced ? 1 : 1 + Math.sin(time * 4 + gm.i) * 0.12;
      s *= pulse;
      var gg = ctx.createRadialGradient(x, y, 0, x, y, s * 3);
      gg.addColorStop(0, 'rgba(111,240,255,.5)');
      gg.addColorStop(1, 'rgba(111,240,255,0)');
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.arc(x, y, s * 3, 0, TAU); ctx.fill();
      ctx.fillStyle = '#9ff6ff';
      ctx.beginPath();
      ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s * 0.7, y);
      ctx.lineTo(x, y + s * 1.3); ctx.lineTo(x - s * 0.7, y);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.65)';
      ctx.beginPath();
      ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s * 0.7, y); ctx.lineTo(x, y);
      ctx.closePath(); ctx.fill();
    });
    smoke.forEach(function (s) {
      ctx.fillStyle = 'rgba(200,190,200,' + (0.22 * (1 - s.t)).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r * (1 + s.t * 2), 0, TAU); ctx.fill();
    });
    if (state !== 'over') {
      if (shield || invuln > 0) {
        ctx.save();
        ctx.strokeStyle = invuln > 0 && Math.floor(time * 10) % 2 ? 'rgba(127,240,255,.35)' : 'rgba(127,240,255,.85)';
        ctx.lineWidth = 2.5; ctx.setLineDash([7, 5]);
        ctx.beginPath(); ctx.arc(geo.shipX, ship.y, 30 * geo.u, 0, TAU); ctx.stroke();
        ctx.restore();
      }
      copter(geo.shipX, ship.y, geo.u * 1.35, ship.tilt);
    }
    // lamp light ahead
    ctx.save();
    ctx.globalCompositeOperation = isDark() ? 'lighter' : 'source-over';
    var lg2 = ctx.createRadialGradient(geo.shipX + 90 * geo.u, ship.y, 0,
                                       geo.shipX + 90 * geo.u, ship.y, 260 * geo.u);
    lg2.addColorStop(0, isDark() ? 'rgba(255,200,120,.18)' : 'rgba(255,190,100,.14)');
    lg2.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = lg2; ctx.fillRect(0, 0, W, H);
    ctx.restore();
    parts.forEach(function (p) {
      ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
      ctx.fillStyle = p.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill();
    });
    ctx.globalAlpha = 1;
    floats.forEach(function (fl) {
      ctx.globalAlpha = Math.max(0, 1 - fl.t / 1.1);
      ctx.font = '800 ' + Math.round(15 * geo.u + 4) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = fl.col;
      ctx.fillText(fl.text, fl.x, fl.y);
    });
    ctx.globalAlpha = 1;
    // vignette
    var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,' + pal.vig + ')');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    ctx.restore();

    // HUD in DOM (syncHud); sul canvas resta solo il banner dei 100 m
    syncHud();
    if (state === 'playing' || state === 'paused' || state === 'over') {
      if (banner) {
        var a = banner.t < 0.2 ? banner.t / 0.2 : Math.max(0, 1 - (banner.t - 1.1) / 0.5);
        ctx.globalAlpha = clamp(a, 0, 1);
        ctx.textAlign = 'center';
        ctx.font = '900 ' + Math.round(34 * geo.u + 10) + 'px system-ui, sans-serif';
        ctx.fillStyle = '#e8a33d';
        ctx.shadowColor = isDark() ? 'rgba(0,0,0,.65)' : 'rgba(255,248,234,.8)';
        ctx.shadowBlur = 8;
        ctx.fillText(banner.text, W / 2, H * 0.34);
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    }
  }

  /* Main loop: fixed-step simulation, render each frame. */
  var last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!last) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    time += dt;
    if (state === 'playing' || state === 'over') {
      acc += dt;
      var h = 1 / 120, n = 0;
      while (acc >= h && n < 24) { step(h); acc -= h; n++; }
      if (n === 24) acc = 0;
    } else if (state === 'menu') {
      // gentle idle drift behind the menu (paused: truly frozen)
      dist += 60 * dt;
      while (cave.length && segX(cave.length - 1) < geo.W + geo.seg * 2) grow();
      var w = wallsAt(geo.shipX);
      ship.y = lerp(ship.y || geo.H / 2, (w.top + w.bot) / 2, Math.min(1, dt * 2));
      ship.tilt = lerp(ship.tilt, 0, Math.min(1, dt * 2));
    }
    draw();
  }

  /* Buttons */
  function bindMode(id, m) {
    $(id).addEventListener('click', function (e) { start(m); e.currentTarget.blur(); });
  }
  bindMode('btn-gentle', 'gentle');
  bindMode('btn-classic', 'classic');
  bindMode('btn-turbo', 'turbo');
  ui.btnPause.addEventListener('click', function (e) {
    e.currentTarget.blur();
    if (state === 'playing') pause(); else if (state === 'paused') resume();
  });
  ui.btnSound.addEventListener('click', function (e) {
    Snd.init(); Snd.setMuted(!Snd.muted); syncSoundBtn();
    e.currentTarget.blur();
  });

  /* fullscreen: pulsante rosso dentro il gioco, anche in menu.
     Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
     Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { ui.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) ui.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  ui.btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { ui.btnFs.classList.add('hidden'); });
    } catch (err) { ui.btnFs.classList.add('hidden'); }
  });

  /* Screenshot/test hook: arrange(n) puts a flight on screen with the
     autopilot flying (as the original demo did), state() reads it. */
  function arrange(n) {
    var modes = ['gentle', 'classic', 'turbo'];
    var target = [0, 2600, 2400][n] || 0;
    for (var seed = 1; seed <= 40; seed++) {
      start(modes[n] || 'classic', { quiet: true, seed: seed * 7919 + n });
      auto = true;
      var guard = 0;
      while (dist < target && state === 'playing' && guard++ < 20000) step(1 / 60);
      if (state === 'playing') break;
    }
    // keep the frame clean around the helicopter
    rocks = rocks.filter(function (rk) { return Math.abs(segX(rk.i) - geo.shipX) > 90 * geo.u; });
    banner = null;
  }
  window.__caveFlyer = {
    arrange: arrange,
    start: start,
    state: function () {
      return {
        state: state, mode: mode, metres: metres(), score: score(),
        best: bests[mode], gems: gemCount, near: nearCount,
        shield: shield, holding: holding(), shipY: ship.y, vy: ship.vy,
        speed: Math.round(speed), played: +store.get('played', 0) || 0,
        muted: Snd.muted
      };
    },
    // test-only: drop a boulder right ahead / force the end of a flight
    dropRockAhead: function () {
      var i = Math.floor((geo.shipX + 30 * geo.u + dist * geo.u) / geo.seg);
      rocks.push({ i: i, off: 0, h: 0.3, passed: false });
      var w = wallsAt(geo.shipX);
      ship.y = (w.top + w.bot) / 2; ship.vy = 0;
    }
  };

  resize();
  prep(1234567);
  refreshRecord();
  syncSoundBtn();
  syncHud();
  requestAnimationFrame(frame);
})();
