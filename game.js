// ================================================================
//  CAVE FLYER — PewPlay
//  @bg #120e14
//  @accent #ffb13b
//  @files art.js
//  Un piccolo elicottero in una grotta senza fine: tieni premuto per
//  salire, lascia per scendere. La grotta si stringe e accelera.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, rand } = PP;
  const A = PP.art;

  const GAME_ID = 'cave-flyer';
  const SEG = 24;                       // larghezza di un segmento di grotta (px a scala 1)

  let cave, rocks, gems, ship, dist, speed, holding, over, smoke, best, gemCount, rnd;
  let geo = {};

  let auto = false;
  function start() { auto = false; prep(); store.set('played', store.get('played', 0) + 1); }
  function prep() {
    rnd = A.rng(Math.floor(Math.random() * 1e9));
    cave = []; rocks = []; gems = []; smoke = [];
    layout();
    let mid = 0.5, gap = 0.62;
    for (let i = 0; i < 80; i++) cave.push({ mid, gap });
    ship = { y: geo.H * 0.5, vy: 0, tilt: 0 };
    dist = 0; speed = 260; holding = false; over = false; gemCount = 0;
    best = store.get('best', 0);
  }
  function grow() {
    const last = cave[cave.length - 1], d = dist / 1000;
    const gap = clamp(0.62 - d * 0.03, 0.3, 0.62);
    let mid = clamp(last.mid + (rnd() - 0.5) * 0.06 + Math.sin(cave.length * 0.05) * 0.01, gap / 2 + 0.04, 1 - gap / 2 - 0.04);
    cave.push({ mid, gap });
    const i = cave.length - 1;
    if (i % Math.max(14, 30 - Math.floor(d * 2)) === 0 && d > 0.3) rocks.push({ i, off: (rnd() - 0.5) * gap * 0.55, h: 0.08 + rnd() * 0.06 });
    if (rnd() < 0.05) gems.push({ i, off: (rnd() - 0.5) * gap * 0.6, got: false });
  }

  function layout() {
    const W = PP.W, H = PP.H, k = H / 600;
    geo = { W, H, k, seg: SEG * Math.max(0.7, k), shipX: W * 0.25 };
  }
  const segX = i => i * geo.seg - (dist * geo.k);
  function wallsAt(x) {
    const f = (x + dist * geo.k) / geo.seg, i = Math.floor(f), t = f - i;
    const a = cave[i] || cave[0], b = cave[i + 1] || a;
    const mid = lerp(a.mid, b.mid, t), gap = lerp(a.gap, b.gap, t);
    return { top: (mid - gap / 2) * geo.H, bot: (mid + gap / 2) * geo.H };
  }

  function crash() {
    over = true;
    PP.shake = 12; sfx.noise(0.6, 0.25, 600); sfx.tone(120, 0.4, 'sawtooth', 0.07, 60);
    PP.burst(geo.shipX, ship.y, ['#ffb13b', '#ff6a3d', '#fff', '#555'], 60, 380, 4, 1.2, 300);
    const score = Math.floor(dist / 10), rec = score > best;
    if (rec) { best = score; store.set('best', score); }
    PP.game.overDelay = 900;
    PP.result({ title: 'Crashed!', score, label: 'metres', record: rec && score > 0, best, stats: [{ label: 'Crystals', value: gemCount }] });
  }

  function update(dt) {
    if (!cave) return;
    layout();
    for (const s of smoke) { s.x -= speed * geo.k * dt * 0.6; s.y -= 12 * dt; s.t += dt; }
    smoke = smoke.filter(s => s.t < 1);
    if (over) return;
    speed = 260 + Math.min(260, dist / 30);
    dist += speed * dt;
    while (segX(cave.length - 1) < geo.W + geo.seg * 2) grow();
    // fisica
    if (auto) { const w = wallsAt(geo.shipX + 70 * geo.k); holding = ship.y + ship.vy * 0.12 > (w.top + w.bot) / 2; rocks = rocks.filter(rk => Math.abs(segX(rk.i) - geo.shipX) > 120 * geo.k); }
    const acc = holding || PP.keys.Space || PP.keys.ArrowUp ? -1150 : 900;
    ship.vy = clamp(ship.vy + acc * geo.k * dt, -420 * geo.k, 460 * geo.k);
    ship.y += ship.vy * dt;
    ship.tilt = lerp(ship.tilt, clamp(ship.vy / (500 * geo.k), -0.5, 0.5), dt * 8);
    if (Math.random() < 0.6) smoke.push({ x: geo.shipX - 18 * geo.k, y: ship.y + 4, t: 0, r: rand(3, 6) * geo.k });
    // collisioni
    const r = 11 * geo.k;
    for (const dx of [-14, 0, 14]) { const w = wallsAt(geo.shipX + dx * geo.k); if (ship.y - r < w.top || ship.y + r > w.bot) return crash(); }
    for (const rk of rocks) {
      const x = segX(rk.i), w = wallsAt(x), cy = (w.top + w.bot) / 2 + rk.off * geo.H, hh = rk.h * geo.H;
      if (Math.abs(x + geo.seg * 0.5 - geo.shipX) < geo.seg * 0.5 + r && Math.abs(cy - ship.y) < hh / 2 + r * 0.7) return crash();
    }
    for (const g of gems) {
      if (g.got) continue;
      const x = segX(g.i), w = wallsAt(x), y = (w.top + w.bot) / 2 + g.off * geo.H;
      if (Math.hypot(x - geo.shipX, y - ship.y) < r * 2) { g.got = true; gemCount++; dist += 50; sfx.tone(1100, 0.08, 'sine', 0.08); PP.floatText('+5 m', x, y - 10, '#7ff0ff', 14); }
    }
    const minI = Math.floor(dist * geo.k / geo.seg) - 4;
    rocks = rocks.filter(rk => rk.i > minI); gems = gems.filter(g => g.i > minI);
  }

  // ── DISEGNO ─────────────────────────────────────
  function draw(ctx, W, H) {
    if (!cave) prep();
    layout();
    // fondo: strati di roccia in parallasse
    const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1d1622'); bg.addColorStop(1, '#0b080d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    A.fillTex(ctx, 'stone', { color: '#2a2230', seed: 61, scale: 1.2 }, 0, 0, W, H, -(dist * geo.k * 0.25) % 256, 0);
    ctx.fillStyle = 'rgba(10,6,12,.55)'; ctx.fillRect(0, 0, W, H);
    // stalattiti lontane
    ctx.fillStyle = '#1a141e';
    for (let k = 0; k < 14; k++) { const x = ((k * 173 - dist * geo.k * 0.4) % (W + 200) + W + 200) % (W + 200) - 100, h = 40 + (k * 37 % 90); ctx.beginPath(); ctx.moveTo(x - 30, 0); ctx.lineTo(x, h * geo.k); ctx.lineTo(x + 30, 0); ctx.fill(); }
    // pareti della grotta
    const wall = (top) => {
      ctx.beginPath();
      ctx.moveTo(-10, top ? -10 : H + 10);
      for (let x = -geo.seg; x <= W + geo.seg; x += geo.seg / 2) { const w = wallsAt(x); ctx.lineTo(x, top ? w.top : w.bot); }
      ctx.lineTo(W + 10, top ? -10 : H + 10); ctx.closePath();
    };
    for (const top of [true, false]) {
      ctx.save(); wall(top); ctx.clip();
      A.fillTex(ctx, 'stone', { color: '#6a5a62', seed: 62 }, 0, 0, W, H, -(dist * geo.k) % 256, 0);
      ctx.restore();
      // bordo illuminato dal faro
      ctx.save(); wall(top); ctx.strokeStyle = 'rgba(255,190,120,.35)'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
    }
    // massi sospesi
    for (const rk of rocks) {
      const x = segX(rk.i), w = wallsAt(x), cy = (w.top + w.bot) / 2 + rk.off * H, hh = rk.h * H;
      ctx.save(); ctx.beginPath(); ctx.roundRect(x, cy - hh / 2, geo.seg, hh, geo.seg * 0.35); ctx.clip();
      A.fillTex(ctx, 'stone', { color: '#7a6a70', seed: 63 }, x, cy - hh / 2, geo.seg, hh); ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(x, cy - hh / 2, geo.seg, hh, geo.seg * 0.35); ctx.stroke();
    }
    // cristalli
    for (const g of gems) {
      if (g.got) continue;
      const x = segX(g.i), w = wallsAt(x), y = (w.top + w.bot) / 2 + g.off * H, s = 9 * geo.k;
      A.glow(ctx, x, y, s * 3, '#6ff0ff', 0.5);
      ctx.fillStyle = '#9ff6ff'; ctx.beginPath(); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s * 0.7, y); ctx.lineTo(x, y + s * 1.3); ctx.lineTo(x - s * 0.7, y); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x + s * 0.7, y); ctx.lineTo(x, y); ctx.closePath(); ctx.fill();
    }
    for (const s of smoke) { ctx.fillStyle = `rgba(200,190,200,${0.25 * (1 - s.t)})`; ctx.beginPath(); ctx.arc(s.x, s.y, s.r * (1 + s.t * 2), 0, Math.PI * 2); ctx.fill(); }
    if (ship && !over) copter(ctx, geo.shipX, ship.y, geo.k, ship.tilt);
    // buio ai lati: il faro illumina davanti
    if (ship) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(geo.shipX + 90 * geo.k, ship.y, 0, geo.shipX + 90 * geo.k, ship.y, 260 * geo.k);
      g.addColorStop(0, 'rgba(255,200,120,.18)'); g.addColorStop(1, 'rgba(255,200,120,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
    }
    A.vignette(ctx, W, H, 0.7);
    PP.drawFx();
    PP.text(`${Math.floor(dist / 10)} m`, 14, 28, 26, '#fff', 'left', 900);
    PP.text(`best ${Math.max(best || 0, Math.floor(dist / 10))} m${gemCount ? ` · ${gemCount} crystals` : ''}`, 14, 50, 11.5, 'rgba(255,255,255,.75)', 'left', 650);
    A.grain(ctx, W, H, 0.05);
  }
  function copter(ctx, x, y, k, tilt) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(tilt); ctx.scale(k, k);
    // coda
    ctx.fillStyle = '#c94a2c'; ctx.beginPath(); ctx.moveTo(-8, -3); ctx.lineTo(-34, -2); ctx.lineTo(-34, 2); ctx.lineTo(-8, 4); ctx.fill();
    ctx.fillStyle = '#e9e4d8'; ctx.save(); ctx.translate(-34, 0); ctx.rotate(PP.time * 40); ctx.fillRect(-1, -7, 2, 14); ctx.restore();
    // corpo
    const g = ctx.createLinearGradient(0, -12, 0, 12); g.addColorStop(0, '#ff8a5a'); g.addColorStop(1, '#a83a1e');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, 16, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#bfe8ff'; ctx.beginPath(); ctx.ellipse(6, -2, 8, 6.5, 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.ellipse(8, -5, 3, 1.6, 0.4, 0, Math.PI * 2); ctx.fill();
    // pattini
    ctx.strokeStyle = '#3a3a40'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-10, 14); ctx.lineTo(12, 14); ctx.moveTo(-5, 10); ctx.lineTo(-6, 14); ctx.moveTo(6, 10); ctx.lineTo(7, 14); ctx.stroke();
    // rotore
    ctx.fillStyle = '#3a3a40'; ctx.fillRect(-1.5, -16, 3, 6);
    const blade = Math.cos(PP.time * 50) * 30;
    ctx.fillStyle = 'rgba(40,40,46,.85)'; ctx.fillRect(-Math.abs(blade), -17, Math.abs(blade) * 2, 2.5);
    ctx.fillStyle = 'rgba(40,40,46,.18)'; ctx.beginPath(); ctx.ellipse(0, -16, 30, 2.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    A.glow(ctx, x + 16 * k, y + 4 * k, 18 * k, '#ffd27a', 0.5);
  }

  function pointerDown() { holding = true; }
  function pointerUp() { holding = false; }

  function demo(n) {
    start();
    if (!n) return;
    for (let k = 0; k < [0, 600, 2000, 120][n]; k++) {
      dist += 2.5; while (segX(cave.length - 1) < geo.W + geo.seg * 2) grow();
      const w = wallsAt(geo.shipX); ship.y = lerp(ship.y, (w.top + w.bot) / 2, 0.1);
    }
    gemCount = [0, 2, 6, 0][n]; holding = false; ship.vy = 0; auto = true;
    rocks = rocks.filter(rk => { const x = segX(rk.i); return Math.abs(x - geo.shipX) > 60; });
  }

  function icon(c, S) {
    c.fillStyle = '#1d1622'; c.fillRect(0, 0, S, S);
    A.fillTex(c, 'stone', { color: '#6a5a62', seed: 62 }, 0, 0, S, S * 0.22);
    A.fillTex(c, 'stone', { color: '#6a5a62', seed: 62 }, 0, S * 0.78, S, S * 0.22);
    c.fillStyle = '#1d1622'; c.beginPath(); c.moveTo(0, S * 0.22); for (let x = 0; x <= S; x += S / 8) c.lineTo(x, S * 0.22 + Math.sin(x * 0.03) * S * 0.05); c.lineTo(S, S * 0.78); for (let x = S; x >= 0; x -= S / 8) c.lineTo(x, S * 0.78 + Math.cos(x * 0.025) * S * 0.05); c.fill();
    A.glow(c, S * 0.6, S * 0.5, S * 0.4, '#ffd27a', 0.25);
    copter(c, S * 0.45, S * 0.5, S / 110, -0.15);
  }

  PP.run({
    id: GAME_ID,
    title: 'Cave Flyer',
    intro: 'Fly a tiny helicopter through an endless cave.\nHold to climb, let go to drop. Grab crystals and don\'t touch the rock.',
    stats: () => [{ label: 'Best', value: `${store.get('best', 0)} m`, hi: true }, { label: 'Flights', value: store.get('played', 0) }],
    playLabel: 'Fly',
    pauseText: () => `${Math.floor(dist / 10)} m`,
    start, update, draw, pointerDown, pointerUp, demo, icon,
  });
})();
