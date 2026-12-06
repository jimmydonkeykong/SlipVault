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
      this.g = game; this.an = an; this.opts = Object.assign({ inputs: false, labels: false, follow: true, names: true, watermark: false, hitfx: true, meters: true, traj: false }, opts || {});
      this.stage = Melee.STAGES[game.settings.stageId] || {};
      this.cam = null;
      this.players = game.settings.players;
      this.timer = game.settings.timerSeconds || 480;
      for (const pl of this.players) { App.stockImg(pl.charId, pl.costume); App.stockImg(pl.charId, 0); } // start loading icons (default costume is the color reference)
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
      // 3D models from the user's ISO (stage + fighters), composited under the 2D overlays
      let anchors = null;
      const s3 = this.opts.mode3d && this.s3d && !this.s3d.disposed && this.s3d.ready() ? this.s3d : null;
      if (s3) {
        if (!st.edge) this.drawStage(i, X, Y, sc, u);
        try {
          anchors = s3.render(i, { W, H, worldH, cam, sc, X, Y, plats: this.platsAt(i) }, (pf) => this.fighterFx(pf, i));
          ctx.drawImage(s3.canvas, 0, 0);
        } catch (e) { console.warn('3D render failed', e); anchors = null; this.drawStage(i, X, Y, sc, u); }
      } else this.drawStage(i, X, Y, sc, u);
      this.anchors = anchors;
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
      if (this.opts.traj) this.drawTrajectories(i, X, Y, sc, u);
      // fighters
      for (const pl of this.players) {
        const pp = this.g.players[pl.index];
        if (pp.follower) this.drawFighter(pp.follower, pl, i, X, Y, sc, u, true);
        this.drawFighter(pp.leader, pl, i, X, Y, sc, u, false);
      }
      if (this.opts.hitfx) this.drawHitFx(i, X, Y, sc, u);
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
      const pts = Renderer.stageUnder(st);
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
      for (const [x0, x1, y] of this.platsAt(i)) {
        ctx.strokeStyle = '#a9c6ee'; ctx.lineWidth = Math.max(2, 3 * u); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(X(x0), Y(y)); ctx.lineTo(X(x1), Y(y)); ctx.stroke();
        ctx.fillStyle = 'rgba(80,110,160,.25)'; ctx.fillRect(X(x0), Y(y), (x1 - x0) * sc, 3 * sc);
      }
    }
    /** platforms at frame i (Fountain of Dreams platforms move) */
    platsAt(i) {
      const st = this.stage;
      let plats = st.plats || [];
      if (st.under === 'fod' && this.g.fod && this.g.fod.length) {
        const f = i - FO; const h = { L: 20, R: 28 };
        for (const ev of this.g.fod) { if (ev.frame > f) break; h[ev.platform === 0 ? 'R' : 'L'] = ev.height; }
        plats = plats.map((p) => p[3] ? [p[0], p[1], h[p[3]]] : p);
      }
      return plats;
    }
    /** the stage's underside, from the right ledge to the left one */
    static stageUnder(st) {
      const e = st.edge;
      const shapes = {
        bf: [[e, 0], [e - 4, -5], [e * 0.62, -16], [e * 0.38, -30], [e * 0.12, -38], [-e * 0.12, -38], [-e * 0.38, -30], [-e * 0.62, -16], [-e + 4, -5], [-e, 0]],
        fd: [[e, 0], [e - 3, -6], [e * 0.72, -24], [e * 0.45, -52], [e * 0.2, -72], [-e * 0.2, -72], [-e * 0.45, -52], [-e * 0.72, -24], [-e + 3, -6], [-e, 0]],
        ys: [[e, -3.5], [e - 3, -10], [e * 0.7, -30], [e * 0.35, -60], [-e * 0.35, -60], [-e * 0.7, -30], [-e + 3, -10], [-e, -3.5], [-39, 0], [39, 0]],
        dl: [[e, 0], [e - 2, -8], [e * 0.85, -30], [e * 0.55, -70], [e * 0.25, -95], [-e * 0.25, -95], [-e * 0.55, -70], [-e * 0.85, -30], [-e + 2, -8], [-e, 0]],
        ps: [[e, 0], [e, -6], [e * 0.85, -14], [e * 0.6, -34], [e * 0.3, -44], [-e * 0.3, -44], [-e * 0.6, -34], [-e * 0.85, -14], [-e, -6], [-e, 0]],
        fod: [[e, 0], [e - 6, -4], [e * 0.75, -10], [e * 0.55, -14], [e * 0.45, -60], [-e * 0.45, -60], [-e * 0.55, -14], [-e * 0.75, -10], [-e + 6, -4], [-e, 0]],
      };
      return shapes[st.under] || shapes.fd;
    }
    /** closed stage outline polygon (top surface + underside), no repeated points */
    static stageOutline(st) {
      const e = st.edge, pts = Renderer.stageUnder(st);
      if (st.under === 'ys') return [[-e, -3.5], [-39, 0], [39, 0], ...pts.slice(0, 8)];
      return pts.slice(); // right ledge → underside → left ledge; closing edge is the top surface
    }
    // ---- hit/hitstun/hitlag helpers
    static st(pf, i) {
      const fl = pf.flags[i];
      return {
        hitlag: (fl & 0x20) !== 0 || pf.hitlag[i] > 0, defender: (fl & 0x10) !== 0,
        hitstun: ((fl >>> 16) & 0x02) !== 0, inv: pf.hurtbox[i] === 1, intang: pf.hurtbox[i] === 2,
        fastfall: (fl & 0x08) !== 0, powershield: ((fl >>> 16) & 0x20) !== 0,
      };
    }
    /** first frame of the current run of frames where test(j) holds (scans back at most `max`) */
    runStart(pf, i, test, max) { let j = i; while (j > 0 && i - j < (max || 240) && pf.present[j - 1] && test(j - 1)) j--; return j; }
    buildHits() {
      this.hits = [];
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        for (let i = 1; i < this.g.frameCount; i++) {
          if (!pf.present[i] || !pf.present[i - 1] || pf.action[i] <= 10) continue;
          const dmg = pf.percent[i] - pf.percent[i - 1];
          if (dmg > 0.2) this.hits.push({ fi: i, idx: pl.index, dmg, by: pf.lastHitBy[i], shield: false });
          else if (Melee.A.isShielding(pf.action[i]) && pf.shield[i - 1] - pf.shield[i] > 1.5) this.hits.push({ fi: i, idx: pl.index, dmg: pf.shield[i - 1] - pf.shield[i], by: -1, shield: true });
        }
      }
      this.hits.sort((a, b) => a.fi - b.fi);
    }
    /** hitlag shake (defender only, like the game), hit flash, hitstun glow, invulnerability; used by the 2D figures and the 3D models */
    fighterFx(pf, i) {
      const s = Renderer.st(pf, i), a = pf.action[i], u = this.c.height / 720, fx = this.opts.hitfx !== false;
      let shake = null, flash = 0, glow = null, outline = null, alpha = 1, rim = null;
      if (s.hitlag && s.defender && fx) { const k = i * 12.9898; shake = [(Math.sin(k) * 43758.5453 % 1) * 1.1, (Math.cos(k) * 24634.6345 % 1) * .7]; }
      if (s.hitlag && fx) {
        const start = this.runStart(pf, i, (j) => Renderer.st(pf, j).hitlag, 30);
        flash = Math.max(0, .75 - (i - start) * .15) * (s.defender ? 1 : .5);
      }
      if (s.hitstun) { glow = { color: '#ff3b3b', blur: 7 * u }; outline = '#ff4a4a'; rim = [1, 0.2, 0.2, 1.1]; }
      if (s.inv) { if ((i >> 2) % 2 === 0) { outline = '#ffffff'; glow = { color: '#ffffff', blur: 10 * u }; rim = [1, 1, 1, 1.2]; } }
      if (s.intang || a === 236 || a === 233 || a === 234 || a === 235) { alpha = s.intang ? .55 : alpha; if (s.intang) { outline = '#9ad0ff'; rim = [0.6, 0.82, 1, 1]; } }
      return { shake, flash, glow, outline, alpha, rim };
    }
    /** start loading the 3D models (no-op if already loading); redraw() is called as models arrive */
    enable3d(redraw) {
      if (this.s3d && !this.s3d.disposed) return this.s3d;
      try { this.s3d = new Viewer3D.Scene(this); } catch (e) { this.s3dError = e.message; return null; }
      this.s3d.onReady = redraw;
      return this.s3d;
    }
    disable3d() { if (this.s3d) { this.s3d.dispose(); this.s3d = null; } }
    /** resolves once every model this replay needs has loaded (or failed) */
    async ready3d(timeoutMs) {
      const s = this.s3d; if (!s) return false;
      const t0 = performance.now();
      while (s.loading.size && performance.now() - t0 < (timeoutMs || 30000)) await Promise.race([...s.loading.values(), new Promise((r) => setTimeout(r, 200))]).catch(() => {});
      return s.ready();
    }
    drawFighter(pf, pl, i, X, Y, sc, u, isFollower) {
      if (!pf || !pf.present[i]) return;
      const a = pf.action[i];
      if (a <= 10) return;
      const ctx = this.ctx, port = PORT[pl.index];
      const charId = Melee.INTERNAL_TO_EXTERNAL[pf.ichar[i]] != null ? Melee.INTERNAL_TO_EXTERNAL[pf.ichar[i]] : pl.charId;
      const cdef = Melee.CHARACTERS[charId] || { h: 15 };
      const s = Renderer.st(pf, i);
      const fx = this.opts.hitfx !== false;
      const an3 = this.anchors && this.anchors.get(pf);
      // revival platform + ground shadow
      if (a === 12 || a === 13) { ctx.fillStyle = 'rgba(230,240,255,.7)'; ctx.fillRect(X(pf.x[i]) - 10 * sc, Y(pf.y[i]), 20 * sc, 2 * sc); }
      if (!pf.airborne[i] && !an3) {
        ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(X(pf.x[i]), Y(pf.y[i]) + 1 * sc, cdef.h * .3 * sc, 1.3 * sc, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = port; ctx.globalAlpha = .55; ctx.lineWidth = Math.max(1.5, 2 * u); ctx.stroke(); ctx.globalAlpha = 1;
      }
      let fig;
      if (an3) fig = { chest: an3.chest, hip: an3.hip, headTop: an3.headTop };
      else {
        const { shake, flash, glow, outline, alpha } = this.fighterFx(pf, i);
        fig = Fighters.draw(ctx, { pf, i, X, Y, sc, u, h: cdef.h || 15, charId, costume: pl.costume, follower: isFollower, shake, flash, glow, outline, alpha, trails: fx });
      }
      // shield bubble
      if (Melee.A.isShielding(a)) {
        const sr = (4 + 9 * Math.max(0, pf.shield[i]) / 60) * sc;
        ctx.save(); ctx.globalAlpha = s.powershield ? 0.6 : 0.38; ctx.fillStyle = s.powershield ? '#ffffff' : port;
        ctx.beginPath(); ctx.arc(fig.chest[0], fig.chest[1], sr, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.8; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * u; ctx.stroke(); ctx.restore();
      }
      let ty = fig.headTop - 12 * u;
      // hitstun / hitlag meters
      if (this.opts.meters !== false && !isFollower) ty = this.drawMeters(pf, i, s, fig, ty, u);
      // label
      if (!isFollower && this.opts.names) {
        const px = fig.hip[0];
        ctx.fillStyle = port;
        ctx.beginPath(); ctx.moveTo(px - 6 * u, ty - 8 * u); ctx.lineTo(px + 6 * u, ty - 8 * u); ctx.lineTo(px, ty); ctx.closePath(); ctx.fill();
        ctx.font = `800 ${13 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
        ctx.fillText('P' + pl.port, px, ty - 11 * u);
      }
      if (this.opts.labels && !isFollower) {
        ctx.font = `${11 * u}px system-ui, sans-serif`; ctx.fillStyle = '#cfd6e2'; ctx.textAlign = 'center';
        ctx.fillText(Melee.actionName(a), fig.hip[0], Y(pf.y[i]) + 16 * u);
      }
    }
    drawMeters(pf, i, s, fig, ty, u) {
      const ctx = this.ctx, px = fig.hip[0], bw = 46 * u, bh = 5 * u;
      const bar = (y, frac, col, label) => {
        ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.beginPath(); ctx.roundRect(px - bw / 2 - 2 * u, y - 2 * u, bw + 4 * u, bh + 4 * u, 3 * u); ctx.fill();
        ctx.fillStyle = col; ctx.fillRect(px - bw / 2, y, bw * Math.max(0, Math.min(1, frac)), bh);
        ctx.font = `800 ${10 * u}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(0,0,0,.8)';
        ctx.strokeText(label, px + bw / 2 + 5 * u, y + bh + 1 * u); ctx.fillStyle = col; ctx.fillText(label, px + bw / 2 + 5 * u, y + bh + 1 * u);
      };
      if (s.hitstun && pf.hitstun[i] > 0) {
        const start = this.runStart(pf, i, (j) => Renderer.st(pf, j).hitstun);
        let mx = 0; for (let j = start; j <= i; j++) mx = Math.max(mx, pf.hitstun[j]);
        ty -= bh + 8 * u; bar(ty, pf.hitstun[i] / (mx || 1), '#ff5a5a', Math.ceil(pf.hitstun[i]) + 'f stun');
      }
      if (s.hitlag) {
        const start = this.runStart(pf, i, (j) => Renderer.st(pf, j).hitlag, 40);
        let left = pf.hitlag[i], total;
        if (left > 0) { total = 0; for (let j = start; j <= i; j++) total = Math.max(total, pf.hitlag[j]); }
        else { left = 1; total = 1; } // older replays: only the flag is known
        ty -= bh + 8 * u; bar(ty, left / (total || 1), '#ffd23f', pf.hitlag[i] > 0 ? Math.ceil(pf.hitlag[i]) + 'f lag' : 'hitlag');
      }
      // just became actionable after hitstun
      if (!s.hitstun && pf.action[i] > 10) {
        let k = 0; while (k < 14 && i - k - 1 > 0 && !Renderer.st(pf, i - k - 1).hitstun) k++;
        if (k < 14 && i - k - 1 > 0 && Renderer.st(pf, i - k - 1).hitstun) {
          ctx.save(); ctx.globalAlpha = 1 - k / 14; ctx.font = `800 ${10.5 * u}px system-ui, sans-serif`; ctx.textAlign = 'center';
          ty -= 14 * u; ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.strokeText('ACTIONABLE', px, ty + 9 * u);
          ctx.fillStyle = '#3ddc84'; ctx.fillText('ACTIONABLE', px, ty + 9 * u); ctx.restore();
        }
      }
      return ty;
    }
    drawTrajectories(i, X, Y, sc, u) {
      const ctx = this.ctx;
      for (const pl of this.players) {
        const pf = this.g.players[pl.index].leader;
        if (!this.alive(pf, i)) continue;
        const s = Renderer.st(pf, i);
        const inKB = s.hitstun || (pf.kbX && Math.hypot(pf.kbX[i], pf.kbY[i]) > 0.3 && Melee.A.isDamaged(pf.action[i]));
        if (!inKB && !s.hitlag) continue;
        const h = (Melee.CHARACTERS[pl.charId] || { h: 15 }).h * .5;
        const start = this.runStart(pf, i, (j) => { const q = Renderer.st(pf, j); return q.hitstun || q.hitlag; });
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        // SDI: movement while frozen in hitlag
        let sdi = false;
        for (let j = Math.max(start + 1, i - 40); j <= i; j++) {
          if (!Renderer.st(pf, j).hitlag || !Renderer.st(pf, j - 1).hitlag) continue;
          const dx = pf.x[j] - pf.x[j - 1], dy = pf.y[j] - pf.y[j - 1];
          if (Math.hypot(dx, dy) < 0.05) continue;
          sdi = true;
          const ax = X(pf.x[j - 1]), ay = Y(pf.y[j - 1] + h), bx = X(pf.x[j]), by = Y(pf.y[j] + h);
          ctx.strokeStyle = '#3fd6ff'; ctx.lineWidth = 2.5 * u; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
          const ang = Math.atan2(by - ay, bx - ax); ctx.fillStyle = '#3fd6ff'; ctx.beginPath();
          ctx.moveTo(bx + Math.cos(ang) * 5 * u, by + Math.sin(ang) * 5 * u); ctx.lineTo(bx + Math.cos(ang + 2.4) * 5 * u, by + Math.sin(ang + 2.4) * 5 * u); ctx.lineTo(bx + Math.cos(ang - 2.4) * 5 * u, by + Math.sin(ang - 2.4) * 5 * u); ctx.fill();
        }
        if (sdi && s.hitlag) { ctx.font = `800 ${10 * u}px system-ui, sans-serif`; ctx.fillStyle = '#3fd6ff'; ctx.textAlign = 'left'; ctx.fillText('SDI', X(pf.x[i]) + 10 * u, Y(pf.y[i] + h) - 6 * u); }
        if (inKB) {
          // where they've been since the hit (solid) and where they're going (dotted) until hitstun ends
          const left = Math.ceil(pf.hitstun[i] || 0) + 10;
          const end = Math.min(this.g.frameCount - 1, i + left);
          ctx.strokeStyle = PORT[pl.index]; ctx.lineWidth = 2 * u;
          ctx.globalAlpha = .55; ctx.beginPath();
          for (let j = start; j <= i; j++) { const px = X(pf.x[j]), py = Y(pf.y[j] + h); j === start ? ctx.moveTo(px, py) : ctx.lineTo(px, py); }
          ctx.stroke();
          ctx.setLineDash([3 * u, 5 * u]); ctx.globalAlpha = .8; ctx.beginPath();
          let lastJ = i;
          for (let j = i; j <= end; j++) { if (!pf.present[j] || pf.action[j] <= 10) break; const px = X(pf.x[j]), py = Y(pf.y[j] + h); j === i ? ctx.moveTo(px, py) : ctx.lineTo(px, py); lastJ = j; }
          ctx.stroke(); ctx.setLineDash([]);
          if (lastJ > i) { ctx.fillStyle = PORT[pl.index]; ctx.beginPath(); ctx.arc(X(pf.x[lastJ]), Y(pf.y[lastJ] + h), 3 * u, 0, Math.PI * 2); ctx.fill(); }
          // knockback vector + launch angle
          if (pf.kbX) {
            const kx = pf.kbX[i], ky = pf.kbY[i], mag = Math.hypot(kx, ky);
            if (mag > 0.3) {
              const ox = X(pf.x[i]), oy = Y(pf.y[i] + h), L = Math.min(mag * 6, 40) * sc;
              const ang = Math.atan2(-ky, kx), ex = ox + Math.cos(ang) * L, ey = oy + Math.sin(ang) * L;
              ctx.globalAlpha = .95; ctx.strokeStyle = '#ff9a3c'; ctx.lineWidth = 3 * u; ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ex, ey); ctx.stroke();
              ctx.fillStyle = '#ff9a3c'; ctx.beginPath(); ctx.moveTo(ex + Math.cos(ang) * 7 * u, ey + Math.sin(ang) * 7 * u); ctx.lineTo(ex + Math.cos(ang + 2.5) * 7 * u, ey + Math.sin(ang + 2.5) * 7 * u); ctx.lineTo(ex + Math.cos(ang - 2.5) * 7 * u, ey + Math.sin(ang - 2.5) * 7 * u); ctx.fill();
              let deg = Math.round(Math.atan2(ky, Math.abs(kx)) * 180 / Math.PI);
              ctx.font = `800 ${10 * u}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(0,0,0,.8)';
              const lbl = `${deg}° · ${mag.toFixed(1)}`; ctx.strokeText(lbl, ex, ey - 9 * u); ctx.fillText(lbl, ex, ey - 9 * u);
            }
          }
        }
        ctx.restore();
      }
    }
    drawHitFx(i, X, Y, sc, u) {
      if (!this.hits) this.buildHits();
      const ctx = this.ctx;
      // binary search for hits in (i-45, i]
      let lo = 0, hi = this.hits.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.hits[m].fi <= i - 45) lo = m + 1; else hi = m; }
      for (let k = lo; k < this.hits.length && this.hits[k].fi <= i; k++) {
        const ht = this.hits[k], d = i - ht.fi;
        const pf = this.g.players[ht.idx].leader;
        const h = (Melee.CHARACTERS[(this.players.find((p) => p.index === ht.idx) || {}).charId] || { h: 15 }).h;
        let x = pf.x[ht.fi], y = pf.y[ht.fi] + h * .55;
        const atk = this.g.players[ht.by] && this.g.players[ht.by].leader;
        if (atk && atk.present[ht.fi]) x += Math.sign(atk.x[ht.fi] - x) * h * .18;
        const cx = X(x), cy = Y(y);
        ctx.save();
        if (d <= 12) { // spark
          const big = Math.min(1, Math.sqrt(ht.dmg) / 4.5), t = d / 12, R = (8 + 22 * big) * u * (0.6 + t * .8);
          ctx.globalAlpha = 1 - t; ctx.translate(cx, cy); ctx.rotate(ht.fi * .7);
          ctx.fillStyle = ht.shield ? '#7fc8ff' : (ht.dmg >= 12 ? '#ff8a2a' : '#ffe680');
          ctx.beginPath();
          for (let r = 0; r < 16; r++) { const ang = r * Math.PI / 8, rr = r % 2 ? R * .38 : R; r ? ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr) : ctx.moveTo(rr, 0); }
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, R * .28, 0, Math.PI * 2); ctx.fill();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        if (!ht.shield && ht.dmg >= 0.9) { // damage number, beside the victim on the side away from the attacker
          const t = d / 45;
          ctx.globalAlpha = t < .6 ? 1 : 1 - (t - .6) / .4;
          const side = atk && atk.present[ht.fi] ? (atk.x[ht.fi] > pf.x[ht.fi] ? -1 : 1) : 1;
          ctx.font = `italic 900 ${(14 + Math.min(10, ht.dmg * .5)) * u}px system-ui, sans-serif`; ctx.textAlign = side > 0 ? 'left' : 'right';
          const nx = cx + side * (h * .35 * sc + 8 * u), ny = cy - 6 * u - d * 0.7 * u;
          ctx.lineWidth = 4 * u; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText('+' + Math.round(ht.dmg) + '%', nx, ny);
          ctx.fillStyle = PORT[ht.by] || '#fff'; ctx.fillText('+' + Math.round(ht.dmg) + '%', nx, ny);
        }
        ctx.restore();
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
  const opts = Object.assign({ inputs: true, labels: false, follow: true, hitfx: true, meters: true, traj: true, frameInfo: true },
    JSON.parse(localStorage.getItem('sv.viewerOpts') || '{}'));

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
  function saveOpts() {
    localStorage.setItem('sv.viewerOpts', JSON.stringify(opts));
    if (V.r) { Object.assign(V.r.opts, opts); sync3d(); V.r.updateCamera(V.fi, true); draw(); }
  }
  // ---- 3D models (from the user's Melee ISO)
  async function sync3d() {
    const box = $('#v3dStatus');
    const say = (html, cls) => { if (box) { box.innerHTML = html; box.className = 'v3d-status ' + (cls || ''); } };
    if (!opts.mode3d) { if (V.r) V.r.disable3d(); say(''); return; }
    const info = await Viewer3D.available(true);
    if (!opts.mode3d) return;
    if (!info.ok) {
      if (V.r) V.r.disable3d();
      say(`${esc(info.error || 'No Melee ISO set.')} <a href="#" id="v3dSet">Set the ISO in Settings</a>`, 'bad');
      const a = $('#v3dSet'); if (a) a.onclick = (ev) => { ev.preventDefault(); App.show('settings'); };
      return;
    }
    if (!V.r) return;
    const r = V.r;
    const s = r.enable3d(() => { if (V.r === r && !V.playing) draw(); upd(); });
    if (!s) { say(esc(r.s3dError || '3D is not available here'), 'bad'); return; }
    const upd = () => {
      if (V.r !== r || !r.s3d) return;
      if (r.s3d.loading.size) say('Loading models from your ISO…');
      else if (r.s3d.failed.size && !r.s3d.ready()) say('Couldn\'t load the models: ' + esc(r.s3d.error || 'unknown error'), 'bad');
      else if (r.s3d.failed.size) say('Some models are missing: ' + esc(r.s3d.error || ''), 'bad');
      else say('Models from ' + esc(info.gameId) + ' rev ' + info.revision, 'faint');
    };
    upd();
  }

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
      if (V.r) V.r.disable3d();
      V.r = new Renderer($('#vCanvas'), game, an, opts);
      V.fi = Math.max(0, Math.min(game.frameCount - 1, frame != null ? frame + FO : FO - 40));
      $('#vEmpty').classList.add('hidden');
      resize(); V.r.updateCamera(V.fi, true); draw(); renderSide(); drawTimeline();
      for (const t of [300, 1000]) setTimeout(() => { if (V.game === game && !V.playing) draw(); }, t); // icons / costume colors arrive async
      if (frame != null) play();
    } catch (e) {
      $('#vEmpty').innerHTML = `<div class="bad">Couldn't open replay: ${esc(e.message)}</div>`;
    }
  }

  function draw() { if (V.r) { V.r.draw(V.fi); updateTime(); renderFrameInfo(); } }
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
    const ctl = (pl) => App.ctlChip(row ? App.ctlOf(row.e, { idx: pl.index, s: an.stats[pl.index] }) : SLP.controller(an.stats[pl.index]));
    $('#vSide').innerHTML = `
      <div class="row" style="margin-bottom:8px;flex-wrap:wrap">${pls.map((pl) => `<span style="white-space:nowrap">${charBadge(pl.charId, false, pl.costume)} <b style="font-size:12.5px">${esc(name(pl))}</b>${ctl(pl)}</span>`).join(' <span class="muted">vs</span> ')}</div>
      <div class="muted" style="font-size:12px;margin-bottom:12px">${esc(Melee.stageName(g.settings.stageId))} · ${row ? App.fmtDateTime(row.start) : ''} · ${App.fmtDur(g.frameCount)}</div>
      <div class="vopts">
        <label class="chk" title="Real character models and animations, read from your own Melee ISO"><input type="checkbox" data-opt="mode3d" ${opts.mode3d ? 'checked' : ''}> 3D models (from your ISO)</label>
        <div id="v3dStatus" class="v3d-status"></div>
        ${[['inputs', 'Inputs'], ['labels', 'Action names'], ['follow', 'Follow camera'], ['hitfx', 'Hit effects'], ['meters', 'Hitstun/hitlag meters'], ['traj', 'Knockback & SDI'], ['frameInfo', 'Frame data']]
          .map(([k, l]) => `<label class="chk"><input type="checkbox" data-opt="${k}" ${opts[k] ? 'checked' : ''}> ${l}</label>`).join('')}
      </div>
      <div id="vFrame"></div>
      <h3>Punishes <span class="faint" style="font-weight:400">(${conv.length})</span></h3>
      <div id="vPuns">${conv.map((c, k) => {
        const atk = pls.find((p) => p.index === c.attacker);
        return `<div class="pun" data-k="${k}" data-f="${c.startFrame}">${charBadge(atk.charId, false, atk.costume)}<span>${Math.round(c.damage)}% · ${c.moves.length} hit${c.moves.length === 1 ? '' : 's'} <span class="faint">${Math.round(c.startPercent)}→${Math.round(c.endPercent)}%</span>${c.openingType === 'counter-attack' ? ' <span class="faint">counter</span>' : ''}</span>${c.didKill ? '<span class="k">KO</span>' : `<span class="faint">${fmtF(c.startFrame)}</span>`}</div>`;
      }).join('')}</div>
      <h3 style="margin-top:16px">Shortcuts</h3>
      <div class="muted" style="font-size:12px;line-height:1.9"><span class="kbd">Space</span> play/pause · <span class="kbd">←</span><span class="kbd">→</span> frame step · <span class="kbd">Shift</span>+arrows ±5s · <span class="kbd">J</span><span class="kbd">L</span> ±10s · <span class="kbd">[</span><span class="kbd">]</span> speed · <span class="kbd">I</span><span class="kbd">O</span> clip in/out · <span class="kbd">F</span> camera</div>`;
    $$('#vSide [data-opt]').forEach((el) => el.onchange = () => { opts[el.dataset.opt] = el.checked; saveOpts(); renderFrameInfo(true); });
    renderFrameInfo(true);
    sync3d();
    $$('#vPuns .pun').forEach((el) => el.onclick = () => { seek(+el.dataset.f + FO - 45, true); play(); });
    V.punList = conv;
  }
  // live per-player frame data under the options
  let fiTick = 0;
  function renderFrameInfo(force) {
    const box = $('#vFrame'); if (!box || !V.game) return;
    if (!opts.frameInfo) { box.innerHTML = ''; return; }
    if (!force && V.playing && (++fiTick % 3)) return;
    const i = V.fi, g = V.game;
    const num = (v, d) => (Math.abs(v) < 0.005 ? '0' : v.toFixed(d == null ? 2 : d));
    box.innerHTML = `<h3>Frame data</h3>` + g.settings.players.map((pl) => {
      const pf = g.players[pl.index].leader;
      if (!pf.present[i]) return '';
      const a = pf.action[i], s = Renderer.st(pf, i);
      const chips = [];
      if (a <= 10) chips.push('<span class="fchip dead">KO</span>');
      if (s.hitstun) chips.push(`<span class="fchip stun">Hitstun ${Math.ceil(pf.hitstun[i])}f</span>`);
      if (s.hitlag) chips.push(`<span class="fchip lag">Hitlag${pf.hitlag[i] > 0 ? ' ' + Math.ceil(pf.hitlag[i]) + 'f' : ''}${s.defender ? '' : ' (attacker)'}</span>`);
      if (s.inv) chips.push('<span class="fchip inv">Invincible</span>');
      if (s.intang) chips.push('<span class="fchip int">Intangible</span>');
      if (s.powershield) chips.push('<span class="fchip inv">Powershield</span>');
      if (s.fastfall) chips.push('<span class="fchip">Fastfall</span>');
      if (a >= 70 && a <= 74 && pf.lcancel[i]) chips.push(pf.lcancel[i] === 1 ? '<span class="fchip ok">L-cancel ✓</span>' : '<span class="fchip stun">Missed L-cancel</span>');
      chips.push(`<span class="fchip">${pf.airborne[i] ? 'Airborne' : 'Grounded'}</span>`);
      const kb = pf.kbX ? Math.hypot(pf.kbX[i], pf.kbY[i]) : 0;
      const selfX = pf.kbX ? (pf.airborne[i] ? pf.selfAirX[i] : pf.selfGroundX[i]) : 0;
      return `<div class="fcard" style="border-left-color:${PORT[pl.index]}">
        <div class="fcard-h">${charBadge(pl.charId, false, pl.costume)}<b>${esc(Melee.actionName(a))}</b><span class="faint">#${a} · f${Math.floor(pf.aframe[i] || 0)}</span></div>
        <div class="fchips">${chips.join('')}</div>
        <div class="fgrid">
          <span>Percent</span><b>${pf.percent[i].toFixed(1)}%</b>
          <span>Shield</span><b>${pf.shield[i].toFixed(1)}</b>
          <span>Jumps left</span><b>${pf.jumps[i]}</b>
          <span>Position</span><b>${num(pf.x[i], 1)}, ${num(pf.y[i], 1)}</b>
          ${pf.kbX ? `<span>Self speed</span><b>${num(selfX)}, ${num(pf.selfY[i])}</b>
          <span>Knockback</span><b>${kb > 0.005 ? `${num(pf.kbX[i])}, ${num(pf.kbY[i])} <span class="faint">(${kb.toFixed(2)})</span>` : '–'}</b>` : ''}
        </div></div>`;
    }).join('');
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
  return { open, Renderer, get current() { return V.r; } };
})();
