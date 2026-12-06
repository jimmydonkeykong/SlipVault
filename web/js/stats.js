/* Stats dashboard: win rates, matchups, stages, trends, performance, rivals, clutch & luck. */
const Stats = (() => {
  const { $, $$, esc, charBadge, pct, num, fmtDate, state } = App;
  let tipEl = null;
  function tip(html, ev) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'tip'; document.body.appendChild(tipEl); }
    if (!html) { tipEl.style.display = 'none'; return; }
    tipEl.innerHTML = html; tipEl.style.display = 'block';
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    let x = ev.clientX + 14, y = ev.clientY - h - 10;
    if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
    if (y < 8) y = ev.clientY + 16;
    tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px';
  }

  // diverging colour around 50%
  function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
  const NEG = hexToRgb('#eb6263'), MID = hexToRgb('#383838'), POS = hexToRgb('#338ced');
  function divColor(rate) {
    const t = Math.max(-1, Math.min(1, (rate - 0.5) * 2));
    const [a, b] = t < 0 ? [MID, NEG] : [MID, POS]; const k = Math.abs(t);
    const c = a.map((v, i) => Math.round(v + (b[i] - v) * k));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
  function wbar(rate) {
    if (rate == null || isNaN(rate)) return '';
    const left = Math.min(rate, 0.5) * 100, width = Math.abs(rate - 0.5) * 100;
    return `<div class="wbar"><i style="left:${left}%;width:${Math.max(width, 0.6)}%;background:${rate >= 0.5 ? 'var(--div-pos)' : 'var(--div-neg)'}"></i><span class="mid"></span></div>`;
  }

  function games() { return state.filtered.filter((r) => r.isMe && r.singles && (r.result === 'W' || r.result === 'L')); }
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

  function agg(list, side) {
    // aggregate player stats across games for side = 'me' | 'opp'
    const S = (r) => r[side].s;
    const conv = sum(list, (r) => S(r).conversions), kills = sum(list, (r) => S(r).kills), dmg = sum(list, (r) => S(r).damage);
    const nwMe = sum(list, (r) => S(r).neutralWins), nwOther = sum(list, (r) => r[side === 'me' ? 'opp' : 'me'].s.neutralWins);
    const lcs = sum(list, (r) => S(r).lcSuccess), lcf = sum(list, (r) => S(r).lcFail);
    const t = sum(list, (r) => S(r).techs), mt = sum(list, (r) => S(r).missedTechs);
    const g = sum(list, (r) => S(r).grabs), gh = sum(list, (r) => S(r).grabHits);
    const mins = sum(list, (r) => r.secs) / 60;
    return {
      opk: kills ? conv / kills : NaN, dpo: conv ? dmg / conv : NaN, nw: (nwMe + nwOther) ? nwMe / (nwMe + nwOther) : NaN,
      lc: (lcs + lcf) ? lcs / (lcs + lcf) : NaN, tech: (t + mt) ? t / (t + mt) : NaN, grab: g ? gh / g : NaN,
      ipm: avg(list.map((r) => S(r).ipm)), killPct: avg(list.flatMap((r) => S(r).killPercents)),
      deathPct: avg(list.flatMap((r) => S(r).deathPercents)), control: avg(list.map((r) => S(r).stageControl)),
      wdpm: mins ? sum(list, (r) => S(r).wavedashes) / mins : NaN, ddpm: mins ? sum(list, (r) => S(r).dashdances) / mins : NaN,
      ledge: avg(list.map((r) => S(r).ledgegrabs)), counter: avg(list.map((r) => S(r).counterHits)),
      dmgPerGame: avg(list.map((r) => S(r).damage)), sds: sum(list, (r) => S(r).sds),
    };
  }

  function groupBy(list, keyFn) {
    const m = new Map();
    for (const r of list) { const k = keyFn(r); if (k == null) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  }
  const wl = (list) => { const w = list.filter((r) => r.result === 'W').length; return { w, l: list.length - w, rate: list.length ? w / list.length : NaN, n: list.length }; };

  // ---------- charts (SVG)
  function lineChart(el, pts, opts) {
    const W = el.clientWidth || 600, H = opts.h || 220, m = { l: 40, r: 14, t: 12, b: 28 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const x = (i) => m.l + (pts.length <= 1 ? iw / 2 : (i / (pts.length - 1)) * iw);
    const y = (v) => m.t + ih - v * ih;
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g class="grid">`;
    for (const g of [0, 0.25, 0.5, 0.75, 1]) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(g)}" y2="${y(g)}" ${g === 0.5 ? 'stroke-dasharray="4 4" style="stroke:#555"' : ''}/><text x="${m.l - 6}" y="${y(g) + 4}" text-anchor="end">${g * 100}%</text>`;
    s += '</g>';
    const step = Math.max(1, Math.ceil(pts.length / 8));
    pts.forEach((p, i) => { if (i % step === 0 || i === pts.length - 1) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(p.label)}</text>`; });
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    s += `<path d="${d}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>`;
    pts.forEach((p, i) => { s += `<circle cx="${x(i)}" cy="${y(p.v)}" r="${pts.length > 40 ? 2 : 4}" fill="var(--series-1)" stroke="var(--surface-1)" stroke-width="2"/>`; });
    s += `<line class="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="#888" stroke-width="1" style="display:none"/>`;
    s += `<rect x="${m.l}" y="${m.t}" width="${iw}" height="${ih}" fill="transparent" class="hit"/></svg>`;
    el.innerHTML = s;
    const svg = el.querySelector('svg'), xh = svg.querySelector('.xh');
    svg.querySelector('.hit').addEventListener('mousemove', (ev) => {
      const r = svg.getBoundingClientRect(); const px = (ev.clientX - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / iw) * (pts.length - 1))));
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.style.display = '';
      tip(opts.tip(pts[i]), ev);
    });
    svg.querySelector('.hit').addEventListener('mouseleave', () => { xh.style.display = 'none'; tip(null); });
  }

  function barChart(el, bars, opts) {
    const W = el.clientWidth || 600, H = opts.h || 160, m = { l: 34, r: 8, t: 10, b: 24 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const max = opts.max || Math.max(1, ...bars.map((b) => b.v));
    const bw = iw / bars.length;
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><g class="grid">`;
    for (const g of [0, 0.5, 1]) { const yy = m.t + ih - g * ih; s += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${opts.fmt ? opts.fmt(g * max) : Math.round(g * max)}</text>`; }
    s += '</g>';
    bars.forEach((b, i) => {
      const h = (b.v / max) * ih, x0 = m.l + i * bw + 1, w = Math.max(1, bw - 2);
      const y0 = m.t + ih - h;
      const r = Math.min(4, w / 2, h);
      if (h > 0) s += `<path d="M${x0},${m.t + ih} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + w - r} Q${x0 + w},${y0} ${x0 + w},${y0 + r} V${m.t + ih} Z" fill="${b.color || 'var(--series-1)'}" opacity="${b.dim ? 0.35 : 1}"/>`;
      if (b.label && (bars.length <= 24 || i % Math.ceil(bars.length / 12) === 0)) s += `<text x="${x0 + w / 2}" y="${H - 8}" text-anchor="middle">${esc(b.label)}</text>`;
      s += `<rect x="${m.l + i * bw}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent" data-i="${i}"/>`;
    });
    s += `<line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/></svg>`;
    el.innerHTML = s;
    el.querySelectorAll('rect[data-i]').forEach((rc) => {
      rc.addEventListener('mousemove', (ev) => tip(opts.tip(bars[+rc.dataset.i]), ev));
      rc.addEventListener('mouseleave', () => tip(null));
    });
  }

  function hbarList(items, fmt) {
    const max = Math.max(1, ...items.map((i) => i.v));
    return items.map((i) => `<div style="display:grid;grid-template-columns:120px 1fr 44px;gap:8px;align-items:center;margin:5px 0;font-size:12.5px">
      <span>${esc(i.label)}</span><div style="height:10px;background:var(--surface-3);border-radius:3px"><div style="height:100%;width:${(i.v / max * 100).toFixed(1)}%;background:var(--series-1);border-radius:0 4px 4px 0"></div></div><span class="muted" style="text-align:right">${fmt ? fmt(i.v) : i.v}</span></div>`).join('') || '<div class="faint">Not enough data</div>';
  }

  // ---------- render
  function render() {
    const root = $('#statsRoot');
    const list = games();
    if (!state.me.codes.length && !state.me.auto && !state.me.names.length) {
      root.innerHTML = `<h2>Stats</h2><div class="card">SlipVault couldn't tell which player is you. Add your connect code in <a href="#" id="goSet">Settings</a>.</div>`;
      $('#goSet').onclick = (e) => { e.preventDefault(); App.show('settings'); };
      return;
    }
    if (!list.length) { root.innerHTML = '<h2>Stats</h2><div class="card muted">No finished 1v1 games match the current filters.</div>'; return; }
    const all = wl(list);
    const sets = Library.buildSets(state.rows.filter((r) => App.passes(r, true))).filter((s) => s.isMe && s.games.some((g) => App.passes(g)) && (s.w + s.l) >= 2);
    const setW = sets.filter((s) => s.w > s.l).length, setL = sets.filter((s) => s.l > s.w).length;
    const totalSecs = sum(list, (r) => r.secs);
    // streaks
    const chron = list.slice().sort((a, b) => a.start - b.start);
    let best = 0, run = 0; for (const r of chron) { run = r.result === 'W' ? run + 1 : 0; best = Math.max(best, run); }
    let curStreak = 0, curType = chron.length ? chron[chron.length - 1].result : '';
    for (let i = chron.length - 1; i >= 0 && chron[i].result === curType; i--) curStreak++;
    const me = agg(list, 'me'), op = agg(list, 'opp');
    const who = state.me.codes.join(', ') || (state.me.auto && state.me.auto.code) || state.me.names.join(', ');

    let h = `<div class="toolbar"><h2 style="margin:0">Your stats</h2><span class="muted">as ${esc(who)} · filters apply · handwarmers & quits excluded</span></div>
    <div class="grid g6">
      ${tile('Games', all.n.toLocaleString(), `${all.w}W – ${all.l}L`)}
      ${tile('Win rate', pct(all.rate, 1), 'all filtered games')}
      ${tile('Sets', `${setW}–${setL}`, sets.length ? pct(setW / Math.max(1, setW + setL)) + ' set win rate' : 'no sets')}
      ${tile('Time played', (totalSecs / 3600).toFixed(1) + 'h', 'avg game ' + App.fmtDur(totalSecs / list.length * 60))}
      ${tile('Current streak', curStreak + (curType === 'W' ? ' W' : ' L'), 'best win streak: ' + best)}
      ${tile('Neutral win %', pct(me.nw), `${num(me.opk)} openings / kill`)}
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>Win rate over time</h3><div id="chTrend"></div></div>
      <div class="card"><h3>Games played</h3><div id="chVolume"></div></div>
    </div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>Matchups <span class="faint" style="font-weight:400">· click a row to filter</span></h3>${matchupTable(list)}</div>
      <div class="card"><h3>Stages</h3>${stageTable(list)}<h3 style="margin-top:18px">Your characters</h3>${myCharTable(list)}<h3 style="margin-top:18px">Opponent's controller <span class="faint" style="font-weight:400">· detected from stick values</span></h3>${ctlTable(list)}</div>
    </div>
    <div class="card" style="margin-top:14px"><h3>Matchup × stage win rate</h3>${heatmap(list)}</div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>You vs your opponents (averages)</h3>${perfTable(me, op)}</div>
      <div class="card"><div class="grid g2">
        <div><h3>Your kill moves</h3>${hbarList(topMoves(list, 'me', 'killMoves'))}</div>
        <div><h3>Your openers</h3>${hbarList(topMoves(list, 'me', 'openers'))}</div>
        <div><h3>What kills you</h3>${hbarList(topMoves(list, 'opp', 'killMoves'))}</div>
        <div><h3>How they open you up</h3>${hbarList(topMoves(list, 'opp', 'openers'))}</div>
      </div></div>
    </div>
    <h2 style="margin-top:24px">Clutch & luck</h2>
    ${clutch(list, chron)}
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>Win rate by hour of day</h3><div id="chHour"></div></div>
      <div class="card"><h3>Rivals</h3>${rivals(list)}</div>
    </div>`;
    root.innerHTML = h;

    // trend chart
    const span = chron[chron.length - 1].start - chron[0].start;
    const bucket = span > 120 * 86400000 ? 'month' : span > 21 * 86400000 ? 'week' : 'day';
    const keyOf = (t) => { const d = new Date(t); if (bucket === 'month') return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); if (bucket === 'week') { const s = new Date(d); s.setHours(0, 0, 0, 0); s.setDate(s.getDate() - s.getDay()); return s.toISOString().slice(0, 10); } return d.toISOString().slice(0, 10); };
    const buckets = groupBy(chron, (r) => keyOf(r.start));
    const pts = [...buckets.entries()].map(([k, rs]) => { const x = wl(rs); const d = new Date(rs[0].start); return { label: bucket === 'month' ? d.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), v: x.rate, w: x.w, l: x.l, k }; });
    lineChart($('#chTrend'), pts, { tip: (p) => `<b>${bucket === 'week' ? 'Week of ' : ''}${esc(p.label)}</b><br>${pct(p.v, 1)} win rate · ${p.w}W–${p.l}L` });
    barChart($('#chVolume'), pts.map((p) => ({ label: p.label, v: p.w + p.l, w: p.w, l: p.l })), { h: 220, tip: (b) => `<b>${esc(b.label)}</b><br>${b.v} games (${b.w}W–${b.l}L)` });
    const hours = groupBy(list, (r) => new Date(r.start).getHours());
    const hb = []; for (let i = 0; i < 24; i++) { const rs = hours.get(i) || []; const x = wl(rs); hb.push({ label: (i % 12 || 12) + (i < 12 ? 'a' : 'p'), v: rs.length ? x.rate : 0, n: rs.length, w: x.w, l: x.l, dim: rs.length < 5 }); }
    barChart($('#chHour'), hb, { h: 200, max: 1, fmt: (v) => Math.round(v * 100) + '%', tip: (b) => b.n ? `<b>${esc(b.label)}m</b><br>${pct(b.v)} win rate · ${b.w}W–${b.l}L${b.dim ? '<br><span class="faint">small sample</span>' : ''}` : `<b>${esc(b.label)}m</b><br>no games` });

    $$('[data-filter-opp]', root).forEach((tr) => tr.onclick = () => { $('#fOppChar').value = tr.dataset.filterOpp; App.applyFilters(); });
    $$('[data-filter-stage]', root).forEach((tr) => tr.onclick = () => { $('#fStage').value = tr.dataset.filterStage; App.applyFilters(); });
    $$('[data-filter-ctl]', root).forEach((tr) => tr.onclick = () => { $('#fOppCtl').value = tr.dataset.filterCtl; App.applyFilters(); });
    $$('[data-filter-my]', root).forEach((tr) => tr.onclick = () => { $('#fMyChar').value = tr.dataset.filterMy; App.applyFilters(); });
    $$('[data-filter-q]', root).forEach((tr) => tr.onclick = () => { $('#fSearch').value = tr.dataset.filterQ; App.applyFilters(); });
    $$('.heat td[data-t]', root).forEach((td) => { td.onmousemove = (ev) => tip(td.dataset.t, ev); td.onmouseleave = () => tip(null); });
  }

  function tile(l, v, s) { return `<div class="card tile"><div class="lbl">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`; }

  function matchupTable(list) {
    const g = [...groupBy(list, (r) => r.opp.char).entries()].sort((a, b) => b[1].length - a[1].length);
    return `<table class="mtable"><tr><th>Opponent</th><th>Games</th><th>W–L</th><th>Win %</th><th style="width:30%"></th><th>Op/kill</th><th>Dmg/op</th></tr>` +
      g.map(([c, rs]) => { const x = wl(rs), a = agg(rs, 'me'); return `<tr data-filter-opp="${c}" style="cursor:pointer"><td>${App.charLabel(c)}</td><td>${x.n}</td><td>${x.w}–${x.l}</td><td>${pct(x.rate)}</td><td>${wbar(x.rate)}</td><td>${num(a.opk)}</td><td>${num(a.dpo)}</td></tr>`; }).join('') + '</table>';
  }
  function stageTable(list) {
    const g = [...groupBy(list, (r) => r.e.stage).entries()].sort((a, b) => b[1].length - a[1].length);
    return `<table class="mtable"><tr><th>Stage</th><th>Games</th><th>W–L</th><th>Win %</th><th style="width:35%"></th></tr>` +
      g.map(([s, rs]) => { const x = wl(rs); return `<tr data-filter-stage="${s}" style="cursor:pointer"><td>${esc(Melee.stageName(s))}</td><td>${x.n}</td><td>${x.w}–${x.l}</td><td>${pct(x.rate)}</td><td>${wbar(x.rate)}</td></tr>`; }).join('') + '</table>';
  }
  function ctlTable(list) {
    const g = [...groupBy(list, (r) => r.oppCtl ? r.oppCtl.t : '__none').entries()].sort((a, b) => b[1].length - a[1].length);
    return `<table class="mtable"><tr><th>Controller</th><th>Games</th><th>W–L</th><th>Win %</th><th style="width:35%"></th></tr>` +
      g.map(([t, rs]) => { const x = wl(rs), c = SLP.CONTROLLERS[t]; return `<tr data-filter-ctl="${t}" style="cursor:pointer"><td>${c ? `<span class="ctl lg ctl-${t}" title="${esc(c.name + ': ' + c.why)}">${esc(c.short)}</span> <span class="muted" style="font-size:12px">${esc(c.label)}</span>` : '<span class="muted">Unknown</span>'}</td><td>${x.n}</td><td>${x.w}–${x.l}</td><td>${pct(x.rate)}</td><td>${wbar(x.rate)}</td></tr>`; }).join('') + '</table>';
  }
  function myCharTable(list) {
    const g = [...groupBy(list, (r) => r.me.char).entries()].sort((a, b) => b[1].length - a[1].length);
    return `<table class="mtable"><tr><th>Character</th><th>Games</th><th>W–L</th><th>Win %</th><th style="width:35%"></th></tr>` +
      g.map(([c, rs]) => { const x = wl(rs); return `<tr data-filter-my="${c}" style="cursor:pointer"><td>${App.charLabel(c)}</td><td>${x.n}</td><td>${x.w}–${x.l}</td><td>${pct(x.rate)}</td><td>${wbar(x.rate)}</td></tr>`; }).join('') + '</table>';
  }
  function heatmap(list) {
    const chars = [...groupBy(list, (r) => r.opp.char).entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12).map((x) => x[0]);
    const stages = [...groupBy(list, (r) => r.e.stage).entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map((x) => x[0]);
    let h = `<div class="legend"><span><i style="background:var(--div-neg)"></i>lower win rate</span><span><i style="background:var(--div-mid)"></i>50%</span><span><i style="background:var(--div-pos)"></i>higher win rate</span><span class="faint">faded = fewer than 3 games</span></div>
      <div style="overflow-x:auto"><table class="heat"><tr><th></th>${stages.map((s) => `<th>${esc((Melee.STAGES[s] || {}).short || Melee.stageName(s))}</th>`).join('')}<th>All</th></tr>`;
    for (const c of chars) {
      h += `<tr><th style="text-align:right;padding-right:6px">${charBadge(c)}</th>`;
      for (const s of [...stages, 'all']) {
        const rs = list.filter((r) => r.opp.char === c && (s === 'all' || r.e.stage === s));
        const x = wl(rs);
        if (!rs.length) { h += '<td style="background:var(--surface-2);color:var(--text-faint)">·</td>'; continue; }
        const t = `<b>${esc(Melee.charName(c))}${s === 'all' ? '' : ' on ' + esc(Melee.stageName(s))}</b><br>${pct(x.rate)} · ${x.w}W–${x.l}L`;
        h += `<td data-t="${esc(t)}" style="background:${divColor(x.rate)};opacity:${rs.length < 3 ? 0.45 : 1};color:#fff">${pct(x.rate)}<br><span style="font-size:10px;opacity:.8">${x.n}g</span></td>`;
      }
      h += '</tr>';
    }
    return h + '</table></div>';
  }
  function perfTable(me, op) {
    const rows = [
      ['Neutral win %', me.nw, op.nw, 'hi', pct], ['Openings per kill', me.opk, op.opk, 'lo', num], ['Damage per opening', me.dpo, op.dpo, 'hi', num],
      ['Avg kill %', me.killPct, op.killPct, 'lo', (x) => num(x, 0)], ['Avg death %', me.deathPct, op.deathPct, 'hi', (x) => num(x, 0)],
      ['Counter hits / game', me.counter, op.counter, 'hi', num], ['Damage / game', me.dmgPerGame, op.dmgPerGame, 'hi', (x) => num(x, 0)],
      ['Stage control', me.control, op.control, 'hi', pct], ['L-cancel %', me.lc, op.lc, 'hi', pct], ['Tech %', me.tech, op.tech, 'hi', pct],
      ['Grab success', me.grab, op.grab, 'hi', pct], ['Inputs / min', me.ipm, op.ipm, '', (x) => num(x, 0)], ['Wavedashes / min', me.wdpm, op.wdpm, '', num],
      ['Dash dances / min', me.ddpm, op.ddpm, '', num], ['Ledge grabs / game', me.ledge, op.ledge, '', num], ['Self-destructs', me.sds, op.sds, 'lo', (x) => num(x, 0)],
    ];
    return `<table class="mtable"><tr><th>Metric</th><th>You</th><th>Opponents</th><th>Edge</th></tr>` + rows.map(([n, a, b, better, f]) => {
      let edge = '';
      if (better && !isNaN(a) && !isNaN(b) && a !== b) { const up = better === 'hi' ? a > b : a < b; edge = up ? '<span class="edge-up">▲ you</span>' : '<span class="edge-down">▼ them</span>'; }
      return `<tr><td>${n}</td><td><b>${f(a)}</b></td><td>${f(b)}</td><td>${edge}</td></tr>`;
    }).join('') + '</table>';
  }
  function topMoves(list, side, field) {
    const m = {};
    for (const r of list) for (const [k, v] of Object.entries(r[side].s[field] || {})) m[k] = (m[k] || 0) + v;
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => ({ label: Melee.moveName(+k), v }));
  }
  function clutch(list, chron) {
    const ls = list.filter((r) => r.me.s.endStocks <= 1 && r.opp.s.endStocks <= 1 && r.e.end !== 7);
    const lsw = ls.filter((r) => r.result === 'W').length;
    const comebacks = list.filter((r) => r.result === 'W' && r.e.flags && r.e.flags.comeback).length;
    const chokes = list.filter((r) => r.result === 'L' && r.e.flags && r.e.flags.comeback).length;
    const fourDealt = list.filter((r) => r.result === 'W' && r.e.flags && r.e.flags.fourStock).length;
    const fourTaken = list.filter((r) => r.result === 'L' && r.e.flags && r.e.flags.fourStock).length;
    const fb = list.filter((r) => r.me.s.firstBlood), nfb = list.filter((r) => r.opp.s.firstBlood);
    const ztdD = sum(list, (r) => r.me.s.zeroToDeaths), ztdT = sum(list, (r) => r.opp.s.zeroToDeaths);
    const sds = sum(list, (r) => r.me.s.sds);
    const bestP = list.reduce((b, r) => r.me.s.bestPunish > (b ? b.me.s.bestPunish : -1) ? r : b, null);
    const g1 = list.filter((r) => r.e.gameNo === 1 || !r.e.gameNo), gl = list.filter((r) => r.e.gameNo > 1);
    const timeouts = list.filter((r) => r.e.end === 1);
    const lras = list.filter((r) => r.e.end === 7);
    const card = (t, v, s) => `<div class="card"><div class="muted" style="font-size:12px">${t}</div><div class="val">${v}</div><div class="faint" style="font-size:12px">${s}</div></div>`;
    return `<div class="fun">
      ${card('Last-stock games', `${lsw}–${ls.length - lsw}`, ls.length ? pct(lsw / ls.length) + ' clutch rate' : 'none yet')}
      ${card('Comebacks', comebacks, 'won after being down 2+ stocks')}
      ${card('Blown leads', chokes, 'lost after being up 2+ stocks')}
      ${card('4-stocks', `${fourDealt} / ${fourTaken}`, 'dealt / received')}
      ${card('First blood', pct(wl(fb).rate), `win rate when you take the first stock (${pct(wl(nfb).rate)} when they do)`)}
      ${card('0-to-deaths', `${ztdD} / ${ztdT}`, 'dealt / received')}
      ${card('Biggest punish', bestP ? bestP.me.s.bestPunish + '%' : '–', bestP ? 'vs ' + esc(bestP.oppLabel) + ', ' + fmtDate(bestP.start) : '')}
      ${card('Self-destructs', sds, (sds / list.length).toFixed(2) + ' per game')}
      ${card('Game 1 vs later', `${pct(wl(g1).rate)} / ${pct(wl(gl).rate)}`, 'win rate in game 1 vs games 2+')}
      ${card('Timeouts', `${wl(timeouts).w}–${wl(timeouts).l}`, 'games that went to time')}
      ${card('Quit-outs', lras.filter((r) => r.result === 'W').length + ' / ' + lras.filter((r) => r.result === 'L').length, 'opponent quit / you quit')}
      ${card('Luck index', luck(list), 'wins minus expected wins from damage & openings')}
    </div>`;
  }
  function luck(list) {
    // expected win probability from share of damage dealt; positive = winning more than your damage suggests
    let exp = 0, act = 0;
    for (const r of list) {
      const a = r.me.s.damage, b = r.opp.s.damage; if (a + b <= 0) continue;
      const share = a / (a + b);
      exp += 1 / (1 + Math.exp(-12 * (share - 0.5))); act += r.result === 'W' ? 1 : 0;
    }
    const d = act - exp;
    return `<span class="${d >= 0 ? 'edge-up' : 'edge-down'}">${d >= 0 ? '+' : ''}${d.toFixed(1)}</span>`;
  }
  function rivals(list) {
    const g = [...groupBy(list, (r) => r.oppKey).entries()].filter(([, rs]) => rs.length >= 2).sort((a, b) => b[1].length - a[1].length);
    const nemesis = g.filter(([, rs]) => rs.length >= 5).sort((a, b) => wl(a[1]).rate - wl(b[1]).rate)[0];
    const victim = g.filter(([, rs]) => rs.length >= 5).sort((a, b) => wl(b[1]).rate - wl(a[1]).rate)[0];
    const label = (rs) => rs.map((r) => r.oppLabel).find((x) => x) || '?';
    let h = '';
    if (nemesis || victim) h += `<div class="row" style="margin-bottom:10px">${nemesis ? `<span class="tag" style="background:rgba(220,60,61,.15);color:var(--loss-text)">Nemesis: ${esc(label(nemesis[1]))} (${pct(wl(nemesis[1]).rate)})</span>` : ''}${victim ? `<span class="tag" style="background:rgba(10,172,35,.15);color:var(--win-text)">Favorite victim: ${esc(label(victim[1]))} (${pct(wl(victim[1]).rate)})</span>` : ''}</div>`;
    h += `<table class="mtable"><tr><th>Opponent</th><th>Chars</th><th>Games</th><th>W–L</th><th style="width:28%">Win %</th><th>Last</th></tr>`;
    for (const [k, rs] of g.slice(0, 12)) {
      const x = wl(rs); const chars = [...new Set(rs.map((r) => r.opp.char))].slice(0, 3);
      const code = rs[0].opp.code;
      h += `<tr data-filter-q="${esc(code || label(rs))}" style="cursor:pointer"><td><b>${esc(label(rs))}</b> <span class="faint">${esc(code && code !== label(rs) ? code : '')}</span></td><td>${chars.map((c) => charBadge(c)).join(' ')}</td><td>${x.n}</td><td>${x.w}–${x.l}</td><td>${wbar(x.rate)}</td><td class="muted">${fmtDate(Math.max(...rs.map((r) => r.start)))}</td></tr>`;
    }
    return h + '</table>';
  }

  let pending = false;
  App.on((ev, v) => {
    if ((ev === 'filter' && state.view === 'stats') || (ev === 'view' && v === 'stats')) {
      if (pending) return; pending = true;
      requestAnimationFrame(() => { pending = false; render(); });
    }
  });
  window.addEventListener('resize', () => { if (state.view === 'stats') render(); });
  return { render };
})();
