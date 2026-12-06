/* Built-in 2D replay viewer + renderer (also used for quick MP4 renders). */
const Viewer = (() => {
  const { $, $$, esc, charBadge, state } = App;
  const FO = SLP.FRAME_OFFSET;
  const PORT = Melee.PORT_COLORS;

  function percentColor(p) {
    const stops = [[0, [255, 255, 255]], [50, [255, 228, 110]], [100, [255, 140, 50]], [150, [235, 50, 40]], [250, [140, 10, 10]]];
    for (let i = 1; i < stops.length; i++) {
      if (p <= stops[i][0]) {
        const [a, ca] = stops[i - 1], [b, cb] = stops[i]; const t = (p - a) / (b - a);
        return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * t)).join(',')})`;
      }
    }
    return 'rgb(140,10,10)';
  }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    r = Math.max(0, Math.min(255, r + amt)); g = Math.max(0, Math.min(255, g + amt)); b = Math.max(0, Math.min(255, b + amt));
    return `rgb(${r},${g},${b})`;
  }

  // ---------------------------------------------------------------- renderer
  class Renderer {
    constructor(canvas, game, an, opts) {
      this.c = canvas; this.ctx = canvas.getContext('2d');
      this.g = game; this.an = an; this.opts = Object.assign({ inputs: false, labels: false, follow: true, names: true, watermark: false }, opts || {});
      this.stage = Melee.STAGES[game.settings.stageId] || {};
      this.cam = null;
      this.players = game.settings.players;
      this.timer = game.settings.timerSeconds || 480;
      for (const pl of this.players) App.stockImg(pl.charId, pl.costume); // start loading icons
      if (!this.stage.edge) this.buildGroundCloud();
    }
    buildGroundCloud() {
      const pts = new Map();
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        for (let i = 0; i < this.g.frameCount; i += 2) {
          if (!pf.present[i] || pf.airborne[i] || pf.action[i] <= 13) continue;
          const k = Math.round(pf.x[i] / 2) + ',' + Math.round(pf.y[i] / 2);
          pts.set(k, (pts.get(k) || 0) + 1);
        }
      }
      this.cloud = [...pts.keys()].slice(0, 6000).map((k) => k.split(',').map((v) => +v * 2));
      let xs = this.cloud.map((p) => p[0]); this.cloudEdge = xs.length ? Math.max(40, ...xs.map(Math.abs)) : 80;
    }
    alive(pf, i) { return pf && pf.present[i] && pf.action[i] > 10; }
    targetCam(i) {
      const W = this.c.width, H = this.c.height - (this.opts.inputs ? 160 : 100) * (this.c.height / 720), aspect = W / H;
      const edge = this.stage.edge || this.cloudEdge || 80;
      if (!this.opts.follow) { const w = edge * 2 * 1.75; return { x: 0, y: edge * 0.28, w: Math.max(w, 60 * 1.75 * aspect / 1.2) }; }
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0;
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        if (!this.alive(pf, i)) continue;
        const bz = this.stage.blast;
        let x = pf.x[i], y = pf.y[i];
        if (bz) { x = Math.max(bz[0] + 30, Math.min(bz[1] - 30, x)); y = Math.max(bz[3] + 20, Math.min(bz[2] - 30, y)); }
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y + 15); n++;
      }
      if (!n) { minX = -edge; maxX = edge; minY = 0; maxY = 40; }
      const padX = 45, padY = 30;
      // always keep the stage floor in view: include y = -10 in the vertical extent
      minY = Math.min(minY, -12);
      let w = Math.max(maxX - minX + padX * 2, (maxY - minY + padY * 2) * aspect, edge * 2.7, 165);
      w = Math.min(w, (this.stage.blast ? this.stage.blast[1] - this.stage.blast[0] : 500));
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, w };
    }
    updateCamera(i, snap, frames) {
      const t = this.targetCam(i);
      if (!this.cam || snap) { this.cam = t; return; }
      const k = 1 - Math.pow(1 - 0.06, Math.max(1, frames || 1));
      this.cam.x += (t.x - this.cam.x) * k; this.cam.y += (t.y - this.cam.y) * k; this.cam.w += (t.w - this.cam.w) * k;
    }
    draw(i) {
      const ctx = this.ctx, W = this.c.width, H = this.c.height;
      const u = H / 720; // UI scale
      if (!this.cam) this.updateCamera(i, true);
      const cam = this.cam, sc = W / cam.w;
      const worldH = H - (this.opts.inputs ? 160 : 100) * u; // keep the action above the HUD
      const X = (x) => W / 2 + (x - cam.x) * sc, Y = (y) => worldH * 0.5 - (y - cam.y) * sc;
      this.X = X; this.Y = Y; this.sc = sc;
      // background
      const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#0b1020'); bg.addColorStop(1, '#05060a');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      // blast zones
      const st = this.stage;
      if (st.blast) {
        ctx.save(); ctx.strokeStyle = 'rgba(255,80,80,.25)'; ctx.setLineDash([6 * u, 6 * u]); ctx.lineWidth = 1.5 * u;
        ctx.strokeRect(X(st.blast[0]), Y(st.blast[2]), (st.blast[1] - st.blast[0]) * sc, (st.blast[2] - st.blast[3]) * sc); ctx.restore();
      }
      this.drawStage(i, X, Y, sc, u);
      // items
      const items = this.g.items && this.g.items[i];
      if (items) for (const it of items) {
        const col = it.owner >= 0 ? PORT[it.owner] : '#ddd';
        ctx.fillStyle = col; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.arc(X(it.x), Y(it.y), Math.max(2.5 * u, 1.8 * sc), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
      // KO bursts
      for (const ev of this.an.stockEvents) {
        const d = (i - FO) - ev.frame; if (d < 0 || d > 50) continue;
        const pf = this.g.players[ev.idx].leader; const j = Math.max(0, ev.frame + FO - 2);
        let x = pf.x[j], y = pf.y[j]; const bz = st.blast;
        if (bz) { x = Math.max(bz[0], Math.min(bz[1], x)); y = Math.max(bz[3], Math.min(bz[2], y)); }
        const pl = this.players.find((p) => p.index === ev.idx);
        ctx.save(); ctx.globalAlpha = 1 - d / 50; ctx.strokeStyle = PORT[pl.index]; ctx.lineWidth = 4 * u;
        for (const r of [d * 3, d * 5]) { ctx.beginPath(); ctx.arc(X(x), Y(y), r * u, 0, Math.PI * 2); ctx.stroke(); }
        ctx.restore();
      }
      // fighters
      for (const pl of this.players) {
        const pp = this.g.players[pl.index];
        if (pp.follower) this.drawFighter(pp.follower, pl, i, X, Y, sc, u, true);
        this.drawFighter(pp.leader, pl, i, X, Y, sc, u, false);
      }
      this.drawOffscreen(i, X, Y, W, H, u);
      this.drawHud(i, W, H, u);
      if (this.opts.inputs) this.drawInputs(i, W, H, u);
    }
    drawStage(i, X, Y, sc, u) {
      const ctx = this.ctx, st = this.stage;
      if (!st.edge) {
        ctx.fillStyle = 'rgba(120,140,170,.35)';
        for (const [x, y] of this.cloud) ctx.fillRect(X(x) - 1.2 * sc, Y(y), 2.4 * sc, 1.2 * sc);
        return;
      }
      const e = st.edge;
      const shapes = {
        bf: [[e, 0], [e - 4, -5], [e * 0.62, -16], [e * 0.38, -30], [e * 0.12, -38], [-e * 0.12, -38], [-e * 0.38, -30], [-e * 0.62, -16], [-e + 4, -5], [-e, 0]],
        fd: [[e, 0], [e - 3, -6], [e * 0.72, -24], [e * 0.45, -52], [e * 0.2, -72], [-e * 0.2, -72], [-e * 0.45, -52], [-e * 0.72, -24], [-e + 3, -6], [-e, 0]],
        ys: [[e, -3.5], [e - 3, -10], [e * 0.7, -30], [e * 0.35, -60], [-e * 0.35, -60], [-e * 0.7, -30], [-e + 3, -10], [-e, -3.5], [-39, 0], [39, 0]],
        dl: [[e, 0], [e - 2, -8], [e * 0.85, -30], [e * 0.55, -70], [e * 0.25, -95], [-e * 0.25, -95], [-e * 0.55, -70], [-e * 0.85, -30], [-e + 2, -8], [-e, 0]],
        ps: [[e, 0], [e, -6], [e * 0.85, -14], [e * 0.6, -34], [e * 0.3, -44], [-e * 0.3, -44], [-e * 0.6, -34], [-e * 0.85, -14], [-e, -6], [-e, 0]],
        fod: [[e, 0], [e - 6, -4], [e * 0.75, -10], [e * 0.55, -14], [e * 0.45, -60], [-e * 0.45, -60], [-e * 0.55, -14], [-e * 0.75, -10], [-e + 6, -4], [-e, 0]],
      };
      const pts = shapes[st.under] || shapes.fd;
      const grad = ctx.createLinearGradient(0, Y(0), 0, Y(-90));
      grad.addColorStop(0, '#2b3446'); grad.addColorStop(1, '#10141d');
      ctx.fillStyle = grad; ctx.beginPath();
      if (st.under === 'ys') { ctx.moveTo(X(-e), Y(-3.5)); ctx.lineTo(X(-39), Y(0)); ctx.lineTo(X(39), Y(0)); for (const [x, y] of pts.slice(0, 8)) ctx.lineTo(X(x), Y(y)); }
      else { ctx.moveTo(X(-e), Y(0)); for (const [x, y] of pts) ctx.lineTo(X(x), Y(y)); }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#8fb4e8'; ctx.lineWidth = Math.max(2, 2.5 * u);
      ctx.beginPath();
      if (st.under === 'ys') { ctx.moveTo(X(-e), Y(-3.5)); ctx.lineTo(X(-39), Y(0)); ctx.lineTo(X(39), Y(0)); ctx.lineTo(X(e), Y(-3.5)); }
      else { ctx.moveTo(X(-e), Y(0)); ctx.lineTo(X(e), Y(0)); }
      ctx.stroke();
      // platforms
      let plats = st.plats || [];
      if (st.under === 'fod' && this.g.fod && this.g.fod.length) {
        const f = i - FO; const h = { L: 20, R: 28 };
        for (const ev of this.g.fod) { if (ev.frame > f) break; h[ev.platform === 0 ? 'R' : 'L'] = ev.height; }
        plats = plats.map((p) => p[3] ? [p[0], p[1], h[p[3]]] : p);
      }
      for (const [x0, x1, y] of plats) {
        ctx.strokeStyle = '#a9c6ee'; ctx.lineWidth = Math.max(2, 3 * u); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(X(x0), Y(y)); ctx.lineTo(X(x1), Y(y)); ctx.stroke();
        ctx.fillStyle = 'rgba(80,110,160,.25)'; ctx.fillRect(X(x0), Y(y), (x1 - x0) * sc, 3 * sc);
      }
    }
    drawFighter(pf, pl, i, X, Y, sc, u, isFollower) {
      if (!pf || !pf.present[i]) return;
      const a = pf.action[i];
      if (a <= 10) return;
      const ctx = this.ctx;
      const ch = Melee.CHARACTERS[pl.charId] || { color: '#999', h: 15 };
      let charId = Melee.INTERNAL_TO_EXTERNAL[pf.ichar[i]]; const cdef = Melee.CHARACTERS[charId] || ch;
      let h = cdef.h || 15, w = h * ((charId === 15 || charId === 4) ? 0.95 : 0.55);
      if (isFollower) { h *= 0.92; w *= 0.92; }
      let x = pf.x[i], y = pf.y[i];
      const flags = pf.flags[i];
      const inHitlag = (flags & 0x20) !== 0 || pf.hitlag[i] > 0;
      const inHitstun = ((flags >>> 16) & 0x02) !== 0;
      if (inHitlag) x += Math.sin(i * 2.7) * 0.8;
      let rot = 0;
      if (Melee.A.isCrouch(a)) { h *= 0.62; w *= 1.15; }
      else if (Melee.A.isDown(a)) { const hh = h; h = hh * 0.32; w = hh * 0.95; }
      else if (a >= 87 && a <= 91) rot = (pf.aframe[i] || 0) * 0.35 * pf.facing[i];
      else if (a === 236) { w *= 1.1; h *= 0.9; }
      const px = X(x), py = Y(y), pw = w * sc, ph = h * sc;
      const base = cdef.color, port = PORT[pl.index];
      ctx.save();
      ctx.translate(px, py);
      if (rot) { ctx.translate(0, -ph / 2); ctx.rotate(rot); ctx.translate(0, ph / 2); }
      // revival platform
      if (a === 12 || a === 13) { ctx.fillStyle = 'rgba(230,240,255,.7)'; ctx.fillRect(-pw * 1.1, 0, pw * 2.2, 2 * sc); }
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, 1 * sc, pw * 0.6, 1.4 * sc, 0, 0, Math.PI * 2); ctx.fill();
      // body
      const r = Math.min(pw, ph) / 2;
      const grad = ctx.createLinearGradient(-pw / 2, -ph, pw / 2, 0);
      grad.addColorStop(0, shade(base.startsWith('#') ? base : '#888888', 40)); grad.addColorStop(1, shade(base.startsWith('#') ? base : '#888888', -30));
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.roundRect(-pw / 2, -ph, pw, ph, r); ctx.fill();
      ctx.lineWidth = Math.max(2, 2.6 * u); ctx.strokeStyle = inHitstun ? '#ff5050' : port;
      if (inHitstun) { ctx.shadowColor = '#ff3030'; ctx.shadowBlur = 12 * u; }
      ctx.stroke(); ctx.shadowBlur = 0;
      // invincibility flash
      if (pf.hurtbox[i] && (i >> 2) % 2 === 0) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.roundRect(-pw / 2, -ph, pw, ph, r); ctx.fill(); }
      // face / visor
      const f = pf.facing[i] || 1;
      if (!Melee.A.isDown(a)) {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.ellipse(f * pw * 0.2, -ph * 0.78, Math.max(1.5, pw * 0.13), Math.max(1.5, ph * 0.07), 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(f * pw * 0.26, -ph * 0.78, Math.max(1, pw * 0.06), 0, Math.PI * 2); ctx.fill();
      }
      // attack swoosh (normal attacks + specials)
      if ((a >= 44 && a <= 69) || a >= 341 || (a >= 212 && a <= 222)) {
        const frac = Math.min(1, (pf.aframe[i] || 0) / 18);
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * (1 - frac * 0.6)) + ')'; ctx.lineWidth = Math.max(2, 3 * u);
        ctx.beginPath();
        const ang0 = a === 56 || a === 63 || a === 68 ? -Math.PI * 0.9 : a === 57 || a === 64 || a === 69 ? Math.PI * 0.2 : -Math.PI * 0.35;
        const cx = 0, cy = -ph * 0.55, rr = Math.max(pw, ph) * 0.75;
        if (f > 0) ctx.arc(cx, cy, rr, ang0, ang0 + Math.PI * 0.7 * (0.4 + frac));
        else ctx.arc(cx, cy, rr, Math.PI - ang0 - Math.PI * 0.7 * (0.4 + frac), Math.PI - ang0);
        ctx.stroke();
      }
      ctx.restore();
      // shield
      if (Melee.A.isShielding(a)) {
        const sr = (4 + 9 * Math.max(0, pf.shield[i]) / 60) * sc;
        ctx.save(); ctx.globalAlpha = 0.38; ctx.fillStyle = port;
        ctx.beginPath(); ctx.arc(px, py - ph * 0.5, sr, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.8; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * u; ctx.stroke(); ctx.restore();
      }
      // label
      if (!isFollower && this.opts.names) {
        ctx.fillStyle = port; const ty = py - ph - 10 * u;
        ctx.beginPath(); ctx.moveTo(px - 6 * u, ty - 8 * u); ctx.lineTo(px + 6 * u, ty - 8 * u); ctx.lineTo(px, ty); ctx.closePath(); ctx.fill();
        ctx.font = `800 ${13 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
        ctx.fillText('P' + pl.port, px, ty - 11 * u);
      }
      if (this.opts.labels && !isFollower) {
        ctx.font = `${11 * u}px system-ui, sans-serif`; ctx.fillStyle = '#cfd6e2'; ctx.textAlign = 'center';
        ctx.fillText(Melee.actionName(a), px, py + 16 * u);
      }
    }
    drawOffscreen(i, X, Y, W, H, u) {
      const ctx = this.ctx;
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        if (!this.alive(pf, i)) continue;
        const sx = X(pf.x[i]), sy = Y(pf.y[i] + 6);
        if (sx >= 0 && sx <= W && sy >= 0 && sy <= H) continue;
        const cx = Math.max(30 * u, Math.min(W - 30 * u, sx)), cy = Math.max(30 * u, Math.min(H - 150 * u, sy));
        ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.strokeStyle = PORT[pl.index]; ctx.lineWidth = 2.5 * u;
        ctx.beginPath(); ctx.arc(cx, cy, 20 * u, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        const oimg = App.stockImg(pl.charId, pl.costume);
        if (oimg) ctx.drawImage(oimg, cx - 15 * u, cy - 15 * u, 30 * u, 30 * u);
        else { ctx.fillStyle = (Melee.CHARACTERS[pl.charId] || {}).color || '#999'; ctx.beginPath(); ctx.roundRect(cx - 5 * u, cy - 9 * u, 10 * u, 18 * u, 5 * u); ctx.fill(); }
        const ang = Math.atan2(sy - cy, sx - cx);
        ctx.fillStyle = PORT[pl.index]; ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * 30 * u, cy + Math.sin(ang) * 30 * u);
        ctx.lineTo(cx + Math.cos(ang + 0.4) * 22 * u, cy + Math.sin(ang + 0.4) * 22 * u);
        ctx.lineTo(cx + Math.cos(ang - 0.4) * 22 * u, cy + Math.sin(ang - 0.4) * 22 * u); ctx.fill();
        ctx.restore();
      }
    }
    drawHud(i, W, H, u) {
      const ctx = this.ctx, n = this.players.length;
      const pw = 190 * u, gap = 30 * u, total = n * pw + (n - 1) * gap;
      let x0 = (W - total) / 2; const y0 = H - 92 * u;
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        let j = i; while (j > 0 && !pf.present[j]) j--;
        const ch = Melee.CHARACTERS[pl.charId] || { color: '#888', short: '?' };
        const pct = Math.floor(pf.percent[j] || 0);
        const dead = pf.action[j] <= 10 && pf.present[j];
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.roundRect(x0, y0, pw, 80 * u, 12 * u); ctx.fill();
        ctx.fillStyle = PORT[pl.index]; ctx.fillRect(x0, y0 + 10 * u, 4 * u, 60 * u);
        const icon = App.stockImg(pl.charId, pl.costume);
        if (icon) ctx.drawImage(icon, x0 + 12 * u, y0 + 10 * u, 44 * u, 44 * u);
        else {
          ctx.fillStyle = ch.color; ctx.beginPath(); ctx.roundRect(x0 + 14 * u, y0 + 14 * u, 40 * u, 40 * u, 9 * u); ctx.fill();
          ctx.fillStyle = App.textOn(ch.color.startsWith('#') ? ch.color : '#888888'); ctx.font = `800 ${11 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
          ctx.fillText(ch.short, x0 + 34 * u, y0 + 38 * u);
        }
        ctx.textAlign = 'right'; ctx.font = `italic 900 ${42 * u}px system-ui, sans-serif`;
        ctx.lineWidth = 5 * u; ctx.strokeStyle = 'rgba(0,0,0,.8)';
        const txt = dead ? '' : pct + '%';
        ctx.strokeText(txt, x0 + pw - 12 * u, y0 + 50 * u);
        ctx.fillStyle = percentColor(pct); ctx.fillText(txt, x0 + pw - 12 * u, y0 + 50 * u);
        // stocks
        const st = pf.stocks[j];
        for (let s = 0; s < pl.startStocks; s++) {
          if (icon) {
            ctx.globalAlpha = s < st ? 1 : 0.15;
            ctx.drawImage(icon, x0 + 12 * u + s * 17 * u, y0 + 58 * u, 16 * u, 16 * u);
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = s < st ? ch.color : 'rgba(255,255,255,.12)';
            ctx.beginPath(); ctx.arc(x0 + 20 * u + s * 14 * u, y0 + 66 * u, 5 * u, 0, Math.PI * 2); ctx.fill();
          }
        }
        const name = pl.displayName || pl.nametag || pl.connectCode || ('Player ' + pl.port);
        ctx.fillStyle = '#cfd6e2'; ctx.font = `600 ${11.5 * u}px system-ui, sans-serif`; ctx.textAlign = 'right';
        ctx.fillText(name.slice(0, 12), x0 + pw - 12 * u, y0 + 70 * u);
        ctx.restore();
        x0 += pw + gap;
      }
      // timer
      const f = i - FO;
      const remain = Math.max(0, this.timer - Math.max(0, f) / 60);
      const mm = Math.floor(remain / 60), ss = Math.floor(remain % 60), cs = Math.floor((remain * 100) % 100);
      ctx.font = `italic 800 ${26 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 4 * u; ctx.strokeStyle = 'rgba(0,0,0,.8)';
      const ts = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
      ctx.strokeText(ts, W / 2, 38 * u); ctx.fillStyle = '#fff'; ctx.fillText(ts, W / 2, 38 * u);
      ctx.font = `italic 800 ${15 * u}px system-ui, sans-serif`; ctx.textAlign = 'left';
      ctx.strokeText('.' + String(cs).padStart(2, '0'), W / 2 + 38 * u, 38 * u); ctx.fillText('.' + String(cs).padStart(2, '0'), W / 2 + 38 * u, 38 * u);
      if (f < 0) this.bigText(f > -40 ? 'READY' : '', W, H, u);
      else if (f < 50) { ctx.globalAlpha = 1 - f / 50; this.bigText('GO!', W, H, u); ctx.globalAlpha = 1; }
      if (this.g.gameEnd && f >= this.g.lastFrame - 1) this.bigText(this.g.gameEnd.method === 1 ? 'TIME!' : 'GAME!', W, H, u);
      if (this.opts.watermark) { ctx.font = `600 ${12 * u}px system-ui, sans-serif`; ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.textAlign = 'right'; ctx.fillText('SlipVault', W - 14 * u, 24 * u); }
    }
    bigText(t, W, H, u) {
      if (!t) return;
      const ctx = this.ctx; ctx.font = `italic 900 ${84 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
      ctx.lineWidth = 8 * u; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(t, W / 2, H * 0.42);
      const g = ctx.createLinearGradient(0, H * 0.42 - 70 * u, 0, H * 0.42); g.addColorStop(0, '#ffe680'); g.addColorStop(1, '#ff8a2a');
      ctx.fillStyle = g; ctx.fillText(t, W / 2, H * 0.42);
    }
    drawInputs(i, W, H, u) {
      const ctx = this.ctx, n = this.players.length;
      const pw = 190 * u, gap = 30 * u, total = n * pw + (n - 1) * gap;
      let x0 = (W - total) / 2; const y0 = H - 150 * u;
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        const b = pf.buttons[i];
        ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.roundRect(x0, y0, pw, 52 * u, 10 * u); ctx.fill();
        const gate = (cx, cy, r, sx, sy, col) => {
          ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.5 * u; ctx.beginPath();
          for (let k = 0; k < 8; k++) { const ang = k * Math.PI / 4; const px = cx + Math.cos(ang) * r, py = cy + Math.sin(ang) * r; k ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
          ctx.closePath(); ctx.stroke();
          ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx + sx * r, cy - sy * r, 4.5 * u, 0, Math.PI * 2); ctx.fill();
        };
        gate(x0 + 26 * u, y0 + 26 * u, 17 * u, pf.joyX[i], pf.joyY[i], '#e8ecf3');
        gate(x0 + 66 * u, y0 + 26 * u, 13 * u, pf.cX[i], pf.cY[i], '#f5d142');
        const btn = (label, mask, cx, cy, col, r) => {
          const on = (b & mask) !== 0; ctx.fillStyle = on ? col : 'rgba(255,255,255,.08)';
          ctx.beginPath(); ctx.arc(cx, cy, r * u, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = on ? '#000' : 'rgba(255,255,255,.4)'; ctx.font = `800 ${9 * u}px system-ui`; ctx.textAlign = 'center'; ctx.fillText(label, cx, cy + 3 * u);
        };
        btn('A', 0x100, x0 + 120 * u, y0 + 30 * u, '#2fd16b', 10); btn('B', 0x200, x0 + 102 * u, y0 + 38 * u, '#f04b4b', 7);
        btn('X', 0x400, x0 + 139 * u, y0 + 25 * u, '#d9dde4', 7); btn('Y', 0x800, x0 + 120 * u, y0 + 12 * u, '#d9dde4', 7);
        btn('Z', 0x10, x0 + 158 * u, y0 + 14 * u, '#9a6cff', 7);
        // triggers
        const tr = Math.min(1, pf.trig[i] || 0);
        ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fillRect(x0 + 152 * u, y0 + 26 * u, 28 * u, 6 * u); ctx.fillRect(x0 + 152 * u, y0 + 36 * u, 28 * u, 6 * u);
        ctx.fillStyle = (b & 0x40) ? '#fff' : '#9aa3b2'; ctx.fillRect(x0 + 152 * u, y0 + 26 * u, 28 * u * ((b & 0x40) ? 1 : tr), 6 * u);
        ctx.fillStyle = (b & 0x20) ? '#fff' : '#9aa3b2'; ctx.fillRect(x0 + 152 * u, y0 + 36 * u, 28 * u * ((b & 0x20) ? 1 : 0), 6 * u);
        ctx.restore();
        x0 += pw + gap;
      }
    }
  }

  // ---------------------------------------------------------------- UI
  const V = { game: null, an: null, path: null, fi: 0, playing: false, speed: 1, r: null, inF: null, outF: null, acc: 0, last: 0, loadingPath: null };
  const opts = JSON.parse(localStorage.getItem('sv.viewerOpts') || '{"inputs":true,"labels":false,"follow":true}');

  function mount() {
    const root = $('#viewerRoot');
    root.innerHTML = `
      <div class="vmain">
        <div class="vcanvas-wrap"><canvas id="vCanvas"></canvas>
          <div class="vempty" id="vEmpty"><div style="font-size:42px">▶</div><div>Open a replay from the Library (double-click a row), or</div><button class="btn" id="vOpenFile">Open .slp file…</button></div></div>
        <canvas class="vtimeline" id="vTimeline" height="54"></canvas>
        <div class="vcontrols">
          <button class="btn sm" id="vPrevP" title="Previous punish">⏮</button>
          <button class="btn sm" id="vBack" title="Back 5s (Shift+←)">⏪</button>
          <button class="primary sm" id="vPlay" style="min-width:64px">▶ Play</button>
          <button class="btn sm" id="vFwd" title="Forward 5s (Shift+→)">⏩</button>
          <button class="btn sm" id="vNextP" title="Next punish">⏭</button>
          <button class="btn sm" id="vStepB" title="Previous frame (←)">‹ 1f</button>
          <button class="btn sm" id="vStepF" title="Next frame (→)">1f ›</button>
          <select class="inp" id="vSpeed" style="padding:3px 6px">${[0.25, 0.5, 1, 1.5, 2, 4].map((s) => `<option value="${s}" ${s === 1 ? 'selected' : ''}>${s}×</option>`).join('')}</select>
          <span class="time" id="vTime">–</span>
          <span style="flex:1"></span>
          <button class="btn sm" id="vIn" title="Set clip start (I)">[ In</button>
          <button class="btn sm" id="vOut" title="Set clip end (O)">Out ]</button>
          <button class="btn sm" id="vClip">⤓ Export clip</button>
          <button class="btn sm" id="vDolphin" title="Open in Slippi Dolphin at this moment">🎮 Dolphin here</button>
        </div>
      </div>
      <aside class="vside" id="vSide"><div class="muted">No replay loaded.</div></aside>`;
    const canvas = $('#vCanvas');
    $('#vPlay').onclick = toggle;
    $('#vBack').onclick = () => seek(V.fi - 300);
    $('#vFwd').onclick = () => seek(V.fi + 300);
    $('#vStepB').onclick = () => { pause(); seek(V.fi - 1, true); };
    $('#vStepF').onclick = () => { pause(); seek(V.fi + 1, true); };
    $('#vPrevP').onclick = () => jumpPunish(-1);
    $('#vNextP').onclick = () => jumpPunish(1);
    $('#vSpeed').onchange = () => V.speed = +$('#vSpeed').value;
    $('#vIn').onclick = () => { V.inF = V.fi - FO; if (V.outF != null && V.outF <= V.inF) V.outF = null; drawTimeline(); };
    $('#vOut').onclick = () => { V.outF = V.fi - FO; if (V.inF != null && V.inF >= V.outF) V.inF = null; drawTimeline(); };
    $('#vClip').onclick = () => {
      if (!V.game) return;
      const row = state.rows.find((r) => r.e.path === V.path) || { e: { path: V.path, players: [] } };
      const s = V.inF != null ? V.inF : Math.max(-123, V.fi - FO - 300), e = V.outF != null ? V.outF : Math.min(V.game.lastFrame, V.fi - FO + 300);
      Export.dialog({ clip: { row, start: s, end: e, label: 'clip' } });
    };
    $('#vDolphin').onclick = () => V.path && Library.playInDolphin([V.path], Math.max(-123, V.fi - FO - 60));
    $('#vOpenFile').onclick = async () => {
      const r = await App.api('/api/pick', { body: { kind: 'file', title: 'Open Slippi replay', filetypes: [['Slippi replays', '*.slp']] } });
      if (r.path) {
        const cfg = state.config; const extra = new Set(cfg.extraFiles || []); extra.add(r.path);
        await App.api('/api/config', { body: { extraFiles: [...extra] } }); await App.refreshState();
        open(r.path);
      }
    };
    const tl = $('#vTimeline');
    let dragging = false;
    const tlSeek = (ev) => { const r = tl.getBoundingClientRect(); const t = (ev.clientX - r.left) / r.width; if (V.game) seek(Math.round(t * (V.game.frameCount - 1)), true); };
    tl.addEventListener('mousedown', (ev) => { dragging = true; tlSeek(ev); });
    window.addEventListener('mousemove', (ev) => { if (dragging) tlSeek(ev); });
    window.addEventListener('mouseup', () => dragging = false);
    canvas.addEventListener('click', toggle);
    new ResizeObserver(() => resize()).observe($('.vcanvas-wrap'));
    document.addEventListener('keydown', (ev) => {
      if (state.view !== 'viewer' || !V.game || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
      if (ev.key === ' ' || ev.key === 'k') { ev.preventDefault(); toggle(); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); if (ev.shiftKey) seek(V.fi - 300); else { pause(); seek(V.fi - 1, true); } }
      else if (ev.key === 'ArrowRight') { ev.preventDefault(); if (ev.shiftKey) seek(V.fi + 300); else { pause(); seek(V.fi + 1, true); } }
      else if (ev.key === 'j') seek(V.fi - 600);
      else if (ev.key === 'l') seek(V.fi + 600);
      else if (ev.key === 'i') $('#vIn').click();
      else if (ev.key === 'o') $('#vOut').click();
      else if (ev.key === '[') { const s = $('#vSpeed'); s.selectedIndex = Math.max(0, s.selectedIndex - 1); s.onchange(); }
      else if (ev.key === ']') { const s = $('#vSpeed'); s.selectedIndex = Math.min(s.options.length - 1, s.selectedIndex + 1); s.onchange(); }
      else if (ev.key === 'f') { opts.follow = !opts.follow; saveOpts(); renderSide(); }
    });
    requestAnimationFrame(loop);
  }
  function saveOpts() { localStorage.setItem('sv.viewerOpts', JSON.stringify(opts)); if (V.r) { Object.assign(V.r.opts, opts); V.r.updateCamera(V.fi, true); draw(); } }

  function resize() {
    const c = $('#vCanvas'); if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const tl = $('#vTimeline'); tl.width = Math.round(tl.clientWidth * dpr); tl.height = Math.round(54 * dpr);
    if (V.r) { V.r.updateCamera(V.fi, true); draw(); }
    drawTimeline();
  }

  async function open(path, frame) {
    App.show('viewer');
    pause();
    V.loadingPath = path;
    $('#vEmpty').classList.remove('hidden'); $('#vEmpty').innerHTML = '<div class="muted">Loading replay…</div>';
    try {
      const r = await App.api('/api/file?path=' + encodeURIComponent(path), { raw: true });
      if (!r.ok) throw new Error('Could not read file (HTTP ' + r.status + ')');
      const buf = await r.arrayBuffer();
      if (V.loadingPath !== path) return;
      const game = SLP.parse(buf, { items: true });
      const an = SLP.analyze(game);
      Object.assign(V, { game, an, path, inF: null, outF: null });
      V.r = new Renderer($('#vCanvas'), game, an, opts);
      V.fi = Math.max(0, Math.min(game.frameCount - 1, frame != null ? frame + FO : FO - 40));
      $('#vEmpty').classList.add('hidden');
      resize(); V.r.updateCamera(V.fi, true); draw(); renderSide(); drawTimeline();
      if (frame != null) play();
    } catch (e) {
      $('#vEmpty').innerHTML = `<div class="bad">Couldn't open replay: ${esc(e.message)}</div>`;
    }
  }

  function draw() { if (V.r) { V.r.draw(V.fi); updateTime(); } }
  function updateTime() {
    const f = V.fi - FO, tot = V.game.lastFrame;
    const t = (x) => { const s = Math.max(0, x) / 60; return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
    $('#vTime').textContent = `${t(f)} / ${t(tot)} · frame ${f}`;
  }
  function seek(fi, snap) {
    if (!V.game) return;
    const prev = V.fi;
    V.fi = Math.max(0, Math.min(V.game.frameCount - 1, fi));
    if (Math.abs(V.fi - prev) <= 2) V.r.updateCamera(V.fi, false, 1); else V.r.updateCamera(V.fi, true);
    draw(); drawTimeline(); highlightPunish();
  }
  function play() { if (!V.game) return; if (V.fi >= V.game.frameCount - 1) V.fi = 0; V.playing = true; V.last = performance.now(); V.acc = 0; $('#vPlay').textContent = '⏸ Pause'; }
  function pause() { V.playing = false; const b = $('#vPlay'); if (b) b.textContent = '▶ Play'; }
  function toggle() { V.playing ? pause() : play(); }
  let tlTick = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!V.playing || !V.game || state.view !== 'viewer') { V.last = now; return; }
    V.acc += (now - V.last) / 1000 * 60 * V.speed; V.last = now;
    let adv = 0;
    while (V.acc >= 1) { V.acc--; adv++; }
    if (!adv) return;
    V.fi = Math.min(V.game.frameCount - 1, V.fi + adv);
    V.r.updateCamera(V.fi, false, adv);
    draw();
    if (++tlTick % 4 === 0) { drawTimeline(); highlightPunish(); }
    if (V.fi >= V.game.frameCount - 1) pause();
  }

  function drawTimeline() {
    const c = $('#vTimeline'); if (!c || !V.game) return;
    const ctx = c.getContext('2d'), W = c.width, H = c.height, dpr = window.devicePixelRatio || 1;
    const n = V.game.frameCount, pls = V.game.settings.players;
    ctx.fillStyle = '#15181e'; ctx.fillRect(0, 0, W, H);
    const laneH = (H - 14 * dpr) / pls.length;
    const fx = (f) => ((f + FO) / (n - 1)) * W;
    pls.forEach((pl, k) => {
      const y = 4 * dpr + k * laneH;
      ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(0, y, W, laneH - 2 * dpr);
      for (const cv of V.an.conversions) {
        if (cv.attacker !== pl.index) continue;
        const x0 = fx(cv.startFrame), x1 = fx(cv.endFrame == null ? V.game.lastFrame : cv.endFrame);
        ctx.fillStyle = PORT[pl.index]; ctx.globalAlpha = Math.min(1, 0.3 + cv.damage / 80);
        ctx.fillRect(x0, y + 2 * dpr, Math.max(2 * dpr, x1 - x0), laneH - 6 * dpr); ctx.globalAlpha = 1;
      }
    });
    for (const ev of V.an.stockEvents) {
      const x = fx(ev.frame); ctx.fillStyle = PORT[ev.idx];
      ctx.beginPath(); ctx.moveTo(x, H - 1); ctx.lineTo(x - 5 * dpr, H - 10 * dpr); ctx.lineTo(x + 5 * dpr, H - 10 * dpr); ctx.fill();
    }
    if (V.inF != null || V.outF != null) {
      const a = fx(V.inF != null ? V.inF : -123), b = fx(V.outF != null ? V.outF : V.game.lastFrame);
      ctx.fillStyle = 'rgba(61,220,132,.18)'; ctx.fillRect(a, 0, b - a, H);
      ctx.fillStyle = '#3ddc84'; if (V.inF != null) ctx.fillRect(a - 1, 0, 2 * dpr, H); if (V.outF != null) ctx.fillRect(b - 1, 0, 2 * dpr, H);
    }
    const px = (V.fi / (n - 1)) * W;
    ctx.fillStyle = '#fff'; ctx.fillRect(px - dpr, 0, 2 * dpr, H);
  }

  function renderSide() {
    const g = V.game, an = V.an, pls = g.settings.players;
    const row = state.rows.find((r) => r.e.path === V.path);
    const name = (pl) => pl.displayName || pl.nametag || pl.connectCode || 'Player ' + pl.port;
    const conv = an.conversions.filter((c) => c.moves.length >= 2 || c.didKill);
    $('#vSide').innerHTML = `
      <div class="row" style="margin-bottom:8px">${pls.map((pl) => `${charBadge(pl.charId, false, pl.costume)} <b style="font-size:12.5px">${esc(name(pl))}</b>`).join(' <span class="muted">vs</span> ')}</div>
      <div class="muted" style="font-size:12px;margin-bottom:12px">${esc(Melee.stageName(g.settings.stageId))} · ${row ? App.fmtDateTime(row.start) : ''} · ${App.fmtDur(g.frameCount)}</div>
      <div class="row" style="margin-bottom:10px;font-size:12.5px">
        <label class="chk"><input type="checkbox" id="oInputs" ${opts.inputs ? 'checked' : ''}> Inputs</label>
        <label class="chk"><input type="checkbox" id="oLabels" ${opts.labels ? 'checked' : ''}> Action names</label>
        <label class="chk"><input type="checkbox" id="oFollow" ${opts.follow ? 'checked' : ''}> Follow camera</label>
      </div>
      <h3>Punishes <span class="faint" style="font-weight:400">(${conv.length})</span></h3>
      <div id="vPuns">${conv.map((c, k) => {
        const atk = pls.find((p) => p.index === c.attacker);
        return `<div class="pun" data-k="${k}" data-f="${c.startFrame}">${charBadge(atk.charId, false, atk.costume)}<span>${Math.round(c.damage)}% · ${c.moves.length} hit${c.moves.length === 1 ? '' : 's'} <span class="faint">${Math.round(c.startPercent)}→${Math.round(c.endPercent)}%</span>${c.openingType === 'counter-attack' ? ' <span class="faint">counter</span>' : ''}</span>${c.didKill ? '<span class="k">KO</span>' : `<span class="faint">${fmtF(c.startFrame)}</span>`}</div>`;
      }).join('')}</div>
      <h3 style="margin-top:16px">Shortcuts</h3>
      <div class="muted" style="font-size:12px;line-height:1.9"><span class="kbd">Space</span> play/pause · <span class="kbd">←</span><span class="kbd">→</span> frame step · <span class="kbd">Shift</span>+arrows ±5s · <span class="kbd">J</span><span class="kbd">L</span> ±10s · <span class="kbd">[</span><span class="kbd">]</span> speed · <span class="kbd">I</span><span class="kbd">O</span> clip in/out · <span class="kbd">F</span> camera</div>`;
    $('#oInputs').onchange = (e) => { opts.inputs = e.target.checked; saveOpts(); };
    $('#oLabels').onchange = (e) => { opts.labels = e.target.checked; saveOpts(); };
    $('#oFollow').onchange = (e) => { opts.follow = e.target.checked; saveOpts(); };
    $$('#vPuns .pun').forEach((el) => el.onclick = () => { seek(+el.dataset.f + FO - 45, true); play(); });
    V.punList = conv;
  }
  const fmtF = (f) => { const s = Math.max(0, f) / 60; return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
  function highlightPunish() {
    if (!V.punList) return;
    const f = V.fi - FO;
    $$('#vPuns .pun').forEach((el) => { const c = V.punList[+el.dataset.k]; el.classList.toggle('cur', f >= c.startFrame && f <= (c.endFrame || 1e9)); });
  }
  function jumpPunish(dir) {
    if (!V.punList || !V.punList.length) return;
    const f = V.fi - FO;
    const list = dir > 0 ? V.punList.filter((c) => c.startFrame - 45 > f + 2) : V.punList.filter((c) => c.startFrame - 45 < f - 30).reverse();
    if (list[0]) seek(list[0].startFrame + FO - 45, true);
  }

  App.on((ev) => { if (ev === 'ready') mount(); if (ev === 'view' && state.view === 'viewer') setTimeout(resize, 0); });
  return { open, Renderer };
})();
