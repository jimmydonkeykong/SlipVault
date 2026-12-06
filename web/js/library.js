/* Library table, detail panel, sets view, highlights view. */
const Library = (() => {
  const { $, $$, esc, charBadge, stocksHtml, fmtDur, fmtDateTime, fmtDate, fmtTime, pct, num, state } = App;
  const ROW_H = 42;
  const MODE_LABEL = { ranked: 'Ranked', unranked: 'Unranked', direct: 'Direct', teams: 'Teams', local: 'Local', console: 'Console', netplay: 'Netplay', online: 'Online' };
  const COLS = [
    ['fav', '★'], ['date', 'Date'], ['res', 'W/L'], ['me', 'You'], ['oppc', 'Them'], ['opp', 'Opponent'],
    ['stage', 'Stage'], ['len', 'Length'], ['mode', 'Mode'], ['event', 'Event / tags'],
  ];
  let sort = { key: 'date', asc: false };
  let rows = [];
  const selected = new Set();
  let lastClicked = -1;
  let focusKey = null;

  function sortRows() {
    const k = sort.key, dir = sort.asc ? 1 : -1;
    const val = {
      date: (r) => r.start, res: (r) => r.result, me: (r) => Melee.charName(r.me.char), oppc: (r) => r.opp ? Melee.charName(r.opp.char) : '',
      opp: (r) => r.oppLabel.toLowerCase(), stage: (r) => Melee.stageName(r.e.stage), len: (r) => r.secs, mode: (r) => r.e.mode,
      event: (r) => (r.event + ' ' + r.round).toLowerCase(), fav: (r) => r.fav ? 1 : 0,
    }[k] || ((r) => r.start);
    rows = state.filtered.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : b.start - a.start) * dir; });
  }

  function renderHead() {
    $('#libHead').innerHTML = COLS.map(([k, t]) => `<span data-k="${k}" class="${sort.key === k ? 'sorted' + (sort.asc ? ' asc' : '') : ''}">${t}</span>`).join('');
    $$('#libHead span').forEach((s) => s.onclick = () => {
      const k = s.dataset.k; if (sort.key === k) sort.asc = !sort.asc; else { sort.key = k; sort.asc = k !== 'date' && k !== 'len'; }
      renderHead(); refresh();
    });
  }

  // stock icons double as the character: one icon per stock, lost stocks faded
  function playerCell(p) {
    if (!p.s) return charBadge(p.char, false, p.costume);
    if (state.stockIcons) return `<span title="${esc(Melee.charName(p.char))}">${stocksHtml(p.s.endStocks, p.startStocks, p.char, p.costume)}</span>`;
    return charBadge(p.char) + stocksHtml(p.s.endStocks, p.startStocks, p.char);
  }

  function rowHtml(r, i) {
    const e = r.e;
    const sel = selected.has(r.key) ? ' sel' : '';
    const meS = r.me.s; const opS = r.opp && r.opp.s;
    const evt = r.event ? `<span class="tag ev">${esc(r.event)}${r.round ? ' · ' + esc(r.round) : ''}</span>` : '';
    const tags = r.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('');
    return `<div class="trow${sel}" data-i="${i}" style="top:${i * ROW_H}px;position:absolute;left:0;right:0">
      <span><button class="favbtn${r.fav ? ' on' : ''}" data-fav="${i}" title="Favorite">${r.fav ? '★' : '☆'}</button></span>
      <span class="cell">${fmtDateTime(r.start)}</span>
      <span><span class="res ${r.result}">${r.result === 'D' ? '–' : r.result}</span></span>
      <span class="pl">${playerCell(r.me)}</span>
      <span class="pl">${r.opp ? playerCell(r.opp) : '<span class="muted">' + e.players.length + 'P</span>'}</span>
      <span class="cell opp"><b>${esc(r.oppLabel)}${App.ctlChip(r.oppCtl)}</b>${r.opp && r.opp.code && r.oppLabel !== r.opp.code ? `<small>${esc(r.opp.code)}</small>` : ''}</span>
      <span class="cell">${esc(Melee.stageName(e.stage))}</span>
      <span class="cell">${fmtDur(e.frames)}</span>
      <span class="cell muted">${MODE_LABEL[e.mode] || esc(e.mode)}</span>
      <span class="cell">${evt}${tags}</span>
    </div>`;
  }

  function renderRows() {
    const body = $('#libBody');
    $('#libSpacer').style.height = rows.length * ROW_H + 'px';
    const top = body.scrollTop, h = body.clientHeight;
    const a = Math.max(0, Math.floor(top / ROW_H) - 8), b = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 8);
    let html = '';
    for (let i = a; i < b; i++) html += rowHtml(rows[i], i);
    $('#libRows').innerHTML = html || (state.rows.length ? '' : '<div class="muted center" style="padding:60px">No replays indexed yet. Check your replay folder in Settings.</div>');
  }

  function refresh() {
    sortRows(); renderRows(); renderSelBar();
    if (focusKey) { const r = rows.find((x) => x.key === focusKey); if (r) renderDetail(r); }
  }

  function onRowClick(ev) {
    const favB = ev.target.closest('[data-fav]');
    if (favB) { const r = rows[+favB.dataset.fav]; App.setUd(r.e.path, { fav: !r.fav }); r.fav = !r.fav; r.u.fav = r.fav; renderRows(); return; }
    const el = ev.target.closest('.trow'); if (!el) return;
    const i = +el.dataset.i; const r = rows[i];
    if (ev.shiftKey && lastClicked >= 0) {
      const [x, y] = [Math.min(lastClicked, i), Math.max(lastClicked, i)];
      for (let k = x; k <= y; k++) selected.add(rows[k].key);
    } else if (ev.ctrlKey || ev.metaKey) {
      if (selected.has(r.key)) selected.delete(r.key); else selected.add(r.key);
      lastClicked = i;
    } else { selected.clear(); selected.add(r.key); lastClicked = i; }
    focusKey = r.key;
    renderRows(); renderSelBar(); renderDetail(r);
  }

  function selectedRows() { return state.rows.filter((r) => selected.has(r.key)).sort((a, b) => a.start - b.start); }

  function renderSelBar() {
    const bar = $('#selBar');
    const n = selected.size;
    if (n < 2) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    bar.innerHTML = `<b>${n} selected</b>
      <button class="btn sm" id="sbPlay">▶ Play in Dolphin</button>
      <button class="btn sm" id="sbExport">⤓ Export MP4</button>
      <button class="btn sm" id="sbEvent">⛋ Assign tournament</button>
      <button class="btn sm" id="sbTag"># Tag</button>
      <button class="btn sm" id="sbFav">★ Favorite</button>
      <button class="ghost sm" id="sbClear">✕</button>`;
    $('#sbPlay').onclick = () => playInDolphin(selectedRows().map((r) => r.e.path));
    $('#sbExport').onclick = () => Export.dialog({ games: selectedRows() });
    $('#sbEvent').onclick = () => assignEventDialog(selectedRows());
    $('#sbTag').onclick = () => tagDialog(selectedRows());
    $('#sbFav').onclick = () => { for (const r of selectedRows()) App.setUd(r.e.path, { fav: true }); App.rebuildRows(); };
    $('#sbClear').onclick = () => { selected.clear(); renderRows(); renderSelBar(); };
  }

  async function playInDolphin(paths, startFrame) {
    try { await App.api('/api/play', { body: { paths, startFrame } }); App.toast('Opening in Slippi Dolphin…'); }
    catch (e) { App.toast(esc(e.message), true); }
  }

  function cmpRows(me, op) {
    const a = me.s, b = op.s;
    const opk = (s) => s.kills ? s.conversions / s.kills : NaN;
    const dpo = (s) => s.conversions ? s.damage / s.conversions : NaN;
    const avg = (arr) => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : NaN;
    const lc = (s) => (s.lcSuccess + s.lcFail) ? s.lcSuccess / (s.lcSuccess + s.lcFail) : NaN;
    const tech = (s) => (s.techs + s.missedTechs) ? s.techs / (s.techs + s.missedTechs) : NaN;
    const nw = (s, o) => (s.neutralWins + o.neutralWins) ? s.neutralWins / (s.neutralWins + o.neutralWins) : NaN;
    const grab = (s) => s.grabs ? s.grabHits / s.grabs : NaN;
    const lines = [
      ['Kills', a.kills, b.kills, 'hi', (x) => x],
      ['Damage dealt', a.damage, b.damage, 'hi', (x) => Math.round(x) + '%'],
      ['Openings', a.conversions, b.conversions, 'hi', (x) => x],
      ['Neutral wins', nw(a, b), nw(b, a), 'hi', (x) => pct(x)],
      ['Counter hits', a.counterHits, b.counterHits, 'hi', (x) => x],
      ['Openings / kill', opk(a), opk(b), 'lo', (x) => num(x)],
      ['Damage / opening', dpo(a), dpo(b), 'hi', (x) => num(x)],
      ['Avg kill %', avg(a.killPercents), avg(b.killPercents), 'lo', (x) => num(x, 0)],
      ['Best punish', a.bestPunish, b.bestPunish, 'hi', (x) => x + '%'],
      ['L-cancel', lc(a), lc(b), 'hi', (x) => pct(x)],
      ['Tech %', tech(a), tech(b), 'hi', (x) => pct(x)],
      ['Grab success', grab(a), grab(b), 'hi', (x) => pct(x)],
      ['Stage control', a.stageControl, b.stageControl, 'hi', (x) => pct(x)],
      ['Inputs / min', a.ipm, b.ipm, '', (x) => x],
      ['Wavedashes', a.wavedashes, b.wavedashes, '', (x) => x],
      ['Dash dances', a.dashdances, b.dashdances, '', (x) => x],
      ['Ledge grabs', a.ledgegrabs, b.ledgegrabs, '', (x) => x],
      ['Self-destructs', a.sds, b.sds, 'lo', (x) => x],
    ];
    return lines.map(([name, x, y, better, f]) => {
      const okx = !isNaN(x) && x != null, oky = !isNaN(y) && y != null;
      let cx = '', cy = '';
      if (better && okx && oky && x !== y) { const xb = better === 'hi' ? x > y : x < y; cx = xb ? 'better' : ''; cy = xb ? '' : 'better'; }
      return `<tr><td class="${cx}">${okx ? f(x) : '–'}</td><td>${name}</td><td class="${cy}">${oky ? f(y) : '–'}</td></tr>`;
    }).join('');
  }

  function renderDetail(r) {
    const d = $('#detail'); d.classList.remove('empty');
    const e = r.e; const me = r.me, op = r.opp;
    const who = (p, label, ctl) => p ? `<div class="who">${charBadge(p.char, true, p.costume)}<b>${esc(label || p.name || p.tag || p.code || 'Player ' + p.port)}</b><small>${esc(p.code || ('Port ' + p.port))}</small><div style="margin-top:5px">${stocksHtml(p.s.endStocks, p.startStocks, p.char, p.costume)}</div>${ctl ? `<div style="margin-top:5px">${App.ctlChip(ctl, true)}</div>` : ''}</div>` : '<div></div>';
    const ctlSel = (p, id) => {
      const set = r.u.ctl && r.u.ctl[p.idx], auto = SLP.controller(p.s);
      const opts = Object.entries(SLP.CONTROLLERS).filter(([k]) => k !== 'analog').map(([k, c]) => `<option value="${k}"${set === k ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
      return `<select class="inp" id="${id}" title="Detected from stick values unless you pick one"><option value="">Auto: ${esc(auto ? auto.name : 'unknown')}</option>${opts}</select>`;
    };
    const score = r.result === 'W' ? '<span class="ok">WIN</span>' : r.result === 'L' ? '<span class="bad">LOSS</span>' : 'vs';
    const hl = (e.highlights || []).map((h, i) => {
      const atk = e.players.find((p) => p.idx === h.a);
      return `<div class="hl-item">${charBadge(atk ? atk.char : 0, false, atk && atk.costume)}<span class="grow"><b>${h.dmg}%</b> · ${h.hits} hits · ${h.p0}%→${h.p0 + h.dmg}%${h.kill ? ' · <span class="bad">KO</span>' : ''}</span>
        <button class="btn sm" data-hw="${i}" title="Watch">▶</button><button class="btn sm" data-hx="${i}" title="Export clip">⤓</button></div>`;
    }).join('');
    const evOpts = Object.keys(state.userdata.events || {}).concat([...new Set(state.rows.map((x) => x.event).filter(Boolean))]);
    d.innerHTML = `<button class="close" id="dClose" title="Close">✕</button>
      <div class="vs">${who(me, r.isMe ? 'You' : null, r.meCtl)}<div class="mid">${score}</div>${who(op, r.oppLabel, r.oppCtl)}</div>
      <div class="actions">
        <button class="primary" id="dWatch">▶ Watch</button>
        <button class="btn" id="dDolphin" title="Open in Slippi Dolphin">🎮 Dolphin</button>
        <button class="btn" id="dExport">⤓ MP4</button>
        <button class="btn" id="dReveal" title="Show in folder">📂</button>
        <button class="btn" id="dFav">${r.fav ? '★' : '☆'}</button>
      </div>
      <div class="meta">
        <span>Date</span><span>${fmtDateTime(r.start)}</span>
        <span>Stage</span><span>${esc(Melee.stageName(e.stage))}</span>
        <span>Length</span><span>${fmtDur(e.frames)} ${e.end === 1 ? '(TIME)' : e.end === 7 ? '(quit / LRAS)' : ''}</span>
        <span>Mode</span><span>${MODE_LABEL[e.mode] || esc(e.mode)}${e.gameNo ? ' · game ' + e.gameNo : ''}</span>
        <span>File</span><span style="word-break:break-all">${esc(App.baseName(e.path))}</span>
      </div>
      ${op ? `<table class="cmp"><tr><td class="muted">${r.isMe ? 'You' : esc(me.name || 'P' + me.port)}</td><td></td><td class="muted">${esc(r.oppLabel)}</td></tr>${cmpRows(me, op)}</table>` : ''}
      ${hl ? `<h3>Highlights</h3>${hl}` : ''}
      <h3 style="margin-top:14px">Tournament</h3>
      <div class="row" style="margin-bottom:8px"><input class="inp" id="dEvent" list="evList" placeholder="Tournament / event" value="${esc(r.event)}" style="flex:1">
      <input class="inp" id="dRound" placeholder="Round (e.g. Winners R2)" value="${esc(r.round)}" style="flex:1"></div>
      <datalist id="evList">${[...new Set(evOpts)].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <input class="inp" id="dOppTag" placeholder="Opponent's tag (optional override)" value="${esc(r.u.oppTag || '')}" style="width:100%;margin-bottom:8px">
      ${op ? `<h3 style="margin-top:14px">Controllers</h3>
      <div class="form ctl-form"><label>${r.isMe ? 'You' : esc(me.name || 'P' + me.port)}</label>${ctlSel(me, 'dCtlMe')}<label>${esc(r.oppLabel)}</label>${ctlSel(op, 'dCtlOpp')}</div>` : ''}
      <h3 style="margin-top:14px">Tags & notes</h3>
      <input class="inp" id="dTags" placeholder="Tags, comma separated (e.g. review, money match)" value="${esc(r.tags.join(', '))}" style="width:100%;margin-bottom:8px">
      <textarea class="notes" id="dNote" placeholder="Notes for this game…">${esc(r.u.note || '')}</textarea>`;
    $('#dClose').onclick = () => { focusKey = null; d.classList.add('empty'); d.innerHTML = ''; selected.clear(); renderRows(); renderSelBar(); };
    $('#dWatch').onclick = () => Viewer.open(e.path);
    $('#dDolphin').onclick = () => playInDolphin([e.path]);
    $('#dExport').onclick = () => Export.dialog({ games: [r] });
    $('#dReveal').onclick = () => App.api('/api/reveal', { body: { path: e.path } });
    $('#dFav').onclick = () => { App.setUd(e.path, { fav: !r.fav }); App.rebuildRows(); };
    const save = () => {
      App.setUd(e.path, {
        event: $('#dEvent').value.trim(), round: $('#dRound').value.trim(), oppTag: $('#dOppTag').value.trim(),
        tags: $('#dTags').value.split(',').map((t) => t.trim()).filter(Boolean), note: $('#dNote').value,
      });
      clearTimeout(save.t); save.t = setTimeout(() => { App.rebuildRows(); App.refreshFilterOptions(); }, 600);
    };
    ['dEvent', 'dRound', 'dOppTag', 'dTags'].forEach((id) => $('#' + id).addEventListener('change', save));
    if (op) [['dCtlMe', me], ['dCtlOpp', op]].forEach(([id, p]) => $('#' + id).addEventListener('change', (ev) => {
      const ctl = Object.assign({}, r.u.ctl); if (ev.target.value) ctl[p.idx] = ev.target.value; else delete ctl[p.idx];
      App.setUd(e.path, { ctl: Object.keys(ctl).length ? ctl : null }); App.rebuildRows();
    }));
    $('#dNote').addEventListener('input', () => { clearTimeout(save.n); save.n = setTimeout(() => App.setUd(e.path, { note: $('#dNote').value }), 500); });
    $$('[data-hw]', d).forEach((b) => b.onclick = () => { const h = e.highlights[+b.dataset.hw]; Viewer.open(e.path, h.f0 - 60); });
    $$('[data-hx]', d).forEach((b) => b.onclick = () => { const h = e.highlights[+b.dataset.hx]; Export.dialog({ clip: { row: r, start: h.f0 - 90, end: h.f1 + 60, label: `${h.dmg}% punish` } }); });
  }

  function assignEventDialog(list) {
    const evs = [...new Set(state.rows.map((x) => x.event).filter(Boolean))];
    App.modal(`<h3>Assign ${list.length} game${list.length > 1 ? 's' : ''} to a tournament</h3>
      <div class="form" style="grid-template-columns:120px 1fr">
        <label>Tournament</label><div><input class="inp" id="aeName" list="aeList" placeholder="e.g. Sunday Smash #42" value="${esc(list[0].event || '')}"><datalist id="aeList">${evs.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <label>Round</label><input class="inp" id="aeRound" placeholder="e.g. Winners Quarters" value="${esc(list[0].round || '')}">
        <label>Opponent tag</label><input class="inp" id="aeOpp" placeholder="optional" value="${esc(list[0].u.oppTag || '')}">
      </div>
      <div class="foot"><button class="ghost" data-close>Cancel</button><button class="primary" id="aeOk">Save</button></div>`, (box, close) => {
      $('#aeOk', box).onclick = () => {
        for (const r of list) App.setUd(r.e.path, { event: $('#aeName').value.trim(), round: $('#aeRound').value.trim(), oppTag: $('#aeOpp').value.trim() });
        close(); App.rebuildRows(); App.refreshFilterOptions(); App.toast('Saved tournament info');
      };
    });
  }
  function tagDialog(list) {
    App.modal(`<h3>Tag ${list.length} games</h3><input class="inp" id="tgVal" placeholder="Tags, comma separated" style="width:100%">
      <div class="foot"><button class="ghost" data-close>Cancel</button><button class="primary" id="tgOk">Add tags</button></div>`, (box, close) => {
      $('#tgOk', box).onclick = () => {
        const add = $('#tgVal').value.split(',').map((t) => t.trim()).filter(Boolean);
        for (const r of list) App.setUd(r.e.path, { tags: [...new Set([...(r.tags || []), ...add])] });
        close(); App.rebuildRows();
      };
    });
  }

  // ---------- sets
  function buildSets(list) {
    const asc = list.filter((r) => r.singles).slice().sort((a, b) => a.start - b.start);
    const sets = []; let cur = null;
    for (const r of asc) {
      const prevEnd = cur ? cur.last.start + cur.last.secs * 1000 : 0;
      const same = cur && cur.oppKey === r.oppKey && cur.mode === r.e.mode && (r.start - prevEnd) < 10 * 60000 &&
        (cur.event || '') === (r.event || '') && (r.e.mode !== 'ranked' || r.e.session === cur.last.e.session);
      if (!same) { cur = { games: [], oppKey: r.oppKey, mode: r.e.mode, event: r.event, round: r.round }; sets.push(cur); }
      cur.games.push(r); cur.last = r;
      if (r.round && !cur.round) cur.round = r.round;
    }
    const minSecs = state.config.shortGameSeconds || 30;
    for (const s of sets) {
      const real = s.games.filter((g) => g.secs >= minSecs);
      s.w = real.filter((g) => g.result === 'W').length; s.l = real.filter((g) => g.result === 'L').length;
      s.start = s.games[0].start; s.id = s.games[0].key;
      s.oppLabel = s.games.map((g) => g.oppLabel).find((x) => x && x !== 'Local player') || s.games[0].oppLabel;
      s.oppCode = s.games[0].opp && s.games[0].opp.code;
      s.isMe = s.games[0].isMe;
      s.result = s.w > s.l ? 'W' : s.l > s.w ? 'L' : 'D';
    }
    return sets.reverse();
  }

  function renderSets() {
    // include short games inside sets but filter sets by the global filters
    const list = state.rows.filter((r) => App.passes(r, true));
    const sets = buildSets(list).filter((s) => s.games.some((g) => App.passes(g)));
    let html = `<div class="toolbar"><h2 style="margin:0">Sets</h2><span class="muted">${sets.length.toLocaleString()} sets · games vs the same opponent within 10 minutes are grouped</span></div>`;
    let lastDay = '';
    for (const s of sets.slice(0, 400)) {
      const day = fmtDate(s.start);
      if (day !== lastDay) { html += `<div class="date-head">${day}</div>`; lastDay = day; }
      const uniq = (ps) => { const seen = new Map(); for (const p of ps) if (p && !seen.has(p.char)) seen.set(p.char, p); return [...seen.values()]; };
      const chars = uniq(s.games.map((g) => g.opp)).map((p) => charBadge(p.char, false, p.costume)).join(' ');
      const mine = uniq(s.games.map((g) => g.me)).map((p) => charBadge(p.char, false, p.costume)).join(' ');
      html += `<div class="set-card" data-set="${esc(s.id)}">
        <div><div class="score"><span class="${s.w >= s.l ? 'W' : 'L'}">${s.w}</span> – <span class="${s.l > s.w ? 'L' : 'W'}">${s.l}</span></div>
          <div class="muted" style="font-size:12px">${fmtTime(s.start)} · ${MODE_LABEL[s.mode] || esc(s.mode)}</div>
          ${s.event ? `<div style="margin-top:4px"><span class="tag ev">${esc(s.event)}${s.round ? ' · ' + esc(s.round) : ''}</span></div>` : ''}</div>
        <div><div class="row">${mine} <span class="muted">vs</span> ${chars} <b style="margin-left:6px">${esc(s.oppLabel)}</b>${s.oppCode && s.oppCode !== s.oppLabel ? `<span class="faint">${esc(s.oppCode)}</span>` : ''}</div>
          <div class="games">${s.games.map((g, i) => `<span class="gchip" data-g="${esc(g.key)}" title="${esc(Melee.stageName(g.e.stage))} · ${fmtDur(g.e.frames)}"><span class="res ${g.result}" style="width:18px;height:16px;font-size:10px">${g.result === 'D' ? '–' : g.result}</span>${esc((Melee.STAGES[g.e.stage] || {}).short || Melee.stageName(g.e.stage))} ${g.secs < (state.config.shortGameSeconds || 30) ? '<span class="faint">(short)</span>' : ''}</span>`).join('')}</div></div>
        <div class="row"><button class="btn sm" data-a="play">▶ Dolphin</button><button class="btn sm" data-a="export">⤓ MP4</button><button class="btn sm" data-a="event">⛋ Tournament</button></div>
      </div>`;
    }
    if (!sets.length) html += '<div class="muted" style="padding:40px">No sets match the current filters.</div>';
    $('#setsList').innerHTML = html;
    const byId = new Map(sets.map((s) => [s.id, s]));
    $$('.set-card').forEach((card) => {
      const s = byId.get(card.dataset.set);
      card.querySelector('[data-a=play]').onclick = () => playInDolphin(s.games.map((g) => g.e.path));
      card.querySelector('[data-a=export]').onclick = () => Export.dialog({ games: s.games, set: s });
      card.querySelector('[data-a=event]').onclick = () => assignEventDialog(s.games);
      card.querySelectorAll('.gchip').forEach((c) => c.onclick = () => { const g = s.games.find((x) => x.key === c.dataset.g); Viewer.open(g.e.path); });
    });
  }

  // ---------- highlights
  const hl = { who: 'me', kind: 'all' };
  function renderHighlights() {
    const items = [];
    for (const r of state.filtered) {
      if (!r.singles) continue;
      for (const h of r.e.highlights || []) {
        const mine = h.a === r.me.idx;
        if ((hl.who === 'me') !== mine) continue;
        if (hl.kind === 'kill' && !h.kill) continue;
        if (hl.kind === 'ztd' && !(h.kill && h.p0 === 0)) continue;
        items.push({ r, h });
      }
    }
    items.sort((a, b) => (b.h.dmg + (b.h.kill ? 25 : 0)) - (a.h.dmg + (a.h.kill ? 25 : 0)));
    $('#hlCount').textContent = items.length.toLocaleString() + ' punishes';
    const shown = items.slice(0, 240);
    $('#hlList').innerHTML = shown.map(({ r, h }, i) => {
      const atk = r.e.players.find((p) => p.idx === h.a), def = r.e.players.find((p) => p.idx === h.d);
      return `<div class="hl-card">
        <div class="row">${charBadge(atk.char, false, atk.costume)} <span class="muted">→</span> ${charBadge(def.char, false, def.costume)} <span class="muted" style="margin-left:auto;font-size:12px">${fmtDate(r.start)}</span></div>
        <div><span class="big">${h.dmg}%</span> <span class="muted">${h.hits} hits · ${h.p0}% → ${h.p0 + h.dmg}%</span> ${h.kill ? '<span class="kill">KO</span>' : ''}${h.kill && h.p0 === 0 ? ' <span class="tag">0-to-death</span>' : ''}</div>
        <div class="muted" style="font-size:12px">vs ${esc(r.oppLabel)} · ${esc(Melee.stageName(r.e.stage))}</div>
        <div class="row"><button class="btn sm" data-w="${i}">▶ Watch</button><button class="btn sm" data-x="${i}">⤓ Export clip</button></div>
      </div>`;
    }).join('') || '<div class="muted" style="padding:40px">No highlights match.</div>';
    $$('#hlList [data-w]').forEach((b) => b.onclick = () => { const { r, h } = shown[+b.dataset.w]; Viewer.open(r.e.path, h.f0 - 60); });
    $$('#hlList [data-x]').forEach((b) => b.onclick = () => { const { r, h } = shown[+b.dataset.x]; Export.dialog({ clip: { row: r, start: h.f0 - 90, end: h.f1 + 60, label: `${h.dmg}% punish` } }); });
  }
  function bindSeg(id, key) {
    $$('#' + id + ' button').forEach((b) => b.onclick = () => { hl[key] = b.dataset.v; $$('#' + id + ' button').forEach((x) => x.classList.toggle('on', x === b)); renderHighlights(); });
  }

  App.on((ev, v) => {
    if (ev === 'ready') {
      renderHead();
      $('#libBody').addEventListener('scroll', () => requestAnimationFrame(renderRows));
      window.addEventListener('resize', () => renderRows());
      $('#libRows').addEventListener('click', onRowClick);
      $('#libRows').addEventListener('dblclick', (e) => { const el = e.target.closest('.trow'); if (el) Viewer.open(rows[+el.dataset.i].e.path); });
      bindSeg('hlWho', 'who'); bindSeg('hlKind', 'kind');
    }
    if (ev === 'filter') {
      if (state.view === 'library') refresh(); else sortRows();
      if (state.view === 'sets') renderSets();
      if (state.view === 'highlights') renderHighlights();
    }
    if (ev === 'view') {
      if (v === 'library') refresh();
      if (v === 'sets') renderSets();
      if (v === 'highlights') renderHighlights();
    }
  });

  return { buildSets, playInDolphin, assignEventDialog, MODE_LABEL };
})();
