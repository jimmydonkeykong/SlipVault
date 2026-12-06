/* SlipVault core: state, API, indexing, filters, helpers. */
const App = (() => {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = {
    config: null, ffmpeg: '', index: new Map(), userdata: { games: {}, events: {} },
    rows: [], filtered: [], view: 'library', me: { codes: [], names: [], auto: null },
    listeners: [],
  };

  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({ 'X-Token': window.TOKEN }, opts.headers || {});
    let body = opts.body;
    if (body && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string') { body = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const r = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
    if (opts.raw) return r;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }

  // ---------- helpers
  function textOn(hex) {
    const n = parseInt(hex.slice(1), 16); const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#111' : '#fff';
  }
  // Character badge: the stock icon from the user's Slippi Launcher install, falling back to a coloured name badge.
  function nameBadge(id, lg) {
    const c = Melee.CHARACTERS[id] || { color: '#555', short: '?', name: 'Unknown' };
    return `<span class="cb${lg ? ' lg' : ''}" style="--c:${c.color};--ct:${textOn(c.color)}" title="${esc(c.name)}">${esc(c.short)}</span>`;
  }
  const iconUrl = (id, costume) => `/stock/${id}/${costume || 0}.png`;
  function charBadge(id, lg, costume) {
    if (!state.stockIcons) return nameBadge(id, lg);
    const name = Melee.charName(id);
    return `<img class="si${lg ? ' lg' : ''}" src="${iconUrl(id, costume)}" alt="${esc(name)}" title="${esc(name)}" data-c="${id}" onerror="App.iconFail(this)">`;
  }
  // Controller: the user's per-game choice (userdata ctl[playerIdx]) wins over detection from stick values.
  function ctlOf(e, p) {
    if (!p) return null;
    const u = ud(e.path), set = u.ctl && u.ctl[p.idx];
    if (set && SLP.CONTROLLERS[set]) return Object.assign({ t: set, manual: true }, SLP.CONTROLLERS[set]);
    return SLP.controller(p.s);
  }
  function ctlChip(c, big) {
    if (!c) return '';
    const m = c.L ? `\nLeft stick: ${c.L[0]} positions, ${(c.L[1] / 10).toFixed(1)}% small steps\nC-stick: ${c.C[0]} positions, ${(c.C[1] / 10).toFixed(1)}% small steps` : '';
    const tip = c.manual ? `${c.name} (set by you)` : `${c.name}, detected from stick values: ${c.why}${m}`;
    return `<span class="ctl ctl-${c.t}${big ? ' lg' : ''}" title="${esc(tip)}">${esc(c.short)}${c.manual ? '' : big ? ' <i>auto</i>' : ''}</span>`;
  }
  function charLabel(id, costume) { return `<span class="clabel">${charBadge(id, false, costume)}<span>${esc(Melee.charName(id))}</span></span>`; }
  function iconFail(img) { const t = document.createElement('span'); t.innerHTML = nameBadge(+img.dataset.c, img.classList.contains('lg')); img.replaceWith(t.firstChild); }
  function stocksHtml(left, total, char, costume) {
    if (state.stockIcons) {
      let s = `<span class="stk" title="${left} of ${total} stocks left">`;
      for (let i = 0; i < total; i++) s += `<img src="${iconUrl(char, costume)}" class="${i < left ? '' : 'lost'}" alt="" onerror="this.remove()">`;
      return s + '</span>';
    }
    const c = (Melee.CHARACTERS[char] || { color: '#888' }).color;
    let s = `<span class="stocks" style="--c:${c}">`;
    for (let i = 0; i < total; i++) s += `<i class="${i < left ? '' : 'lost'}"></i>`;
    return s + '</span>';
  }
  // Image cache for canvas drawing (viewer + quick renders)
  const imgCache = new Map();
  function stockImg(id, costume) {
    if (!state.stockIcons) return null;
    const k = id + '/' + (costume || 0);
    if (!imgCache.has(k)) { const im = new Image(); im.src = iconUrl(id, costume); imgCache.set(k, im); }
    const im = imgCache.get(k);
    return im.complete && im.naturalWidth ? im : null;
  }
  const fmtDur = (frames) => { const s = Math.max(0, Math.round(frames / 60)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtDateTime = (t) => {
    const d = new Date(t), sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  };
  const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const pct = (x, d) => (x == null || isNaN(x)) ? '–' : (x * 100).toFixed(d == null ? 0 : d) + '%';
  const num = (x, d) => (x == null || isNaN(x) || !isFinite(x)) ? '–' : (+x).toFixed(d == null ? 1 : d);
  const baseName = (p) => p.split(/[\\/]/).pop();
  const gameKey = (p) => baseName(p).toLowerCase();

  function toast(msg, err) {
    const el = document.createElement('div');
    el.className = 'toast' + (err ? ' err' : '');
    el.innerHTML = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), err ? 7000 : 4000);
  }
  function modal(html, onMount) {
    $('#modalBox').innerHTML = html;
    $('#modal').classList.remove('hidden');
    const close = () => $('#modal').classList.add('hidden');
    $$('[data-close]', $('#modalBox')).forEach((b) => b.onclick = close);
    if (onMount) onMount($('#modalBox'), close);
    return close;
  }
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); });

  // ---------- me detection
  function computeMe() {
    const cfg = state.config;
    const codes = (cfg.myCodes || []).map((c) => c.toUpperCase().trim()).filter(Boolean);
    const names = (cfg.myNames || []).map((c) => c.toLowerCase().trim()).filter(Boolean);
    const counts = {}; let total = 0;
    for (const e of state.index.values()) {
      if (!e.players || e.players.length !== 2) continue;
      total++;
      for (const p of e.players) if (p.code) counts[p.code] = (counts[p.code] || 0) + 1;
    }
    let auto = null;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (top && total && top[1] / total > 0.3) auto = { code: top[0], share: top[1] / total };
    state.me = { codes, names, auto };
  }
  function myIndexIn(e) {
    const { codes, names, auto } = state.me;
    const ps = e.players || [];
    let me = -1;
    const fixed = ud(e.path).meIdx; // set when the game was imported for one of your start.gg sets
    if (fixed != null) { me = ps.findIndex((p) => p.idx === fixed); if (me >= 0) return me; }
    if (codes.length) me = ps.findIndex((p) => p.code && codes.includes(p.code.toUpperCase()));
    if (me < 0 && names.length) me = ps.findIndex((p) => (p.name && names.includes(p.name.toLowerCase())) || (p.tag && names.includes(p.tag.toLowerCase())));
    if (me < 0 && !codes.length && auto) me = ps.findIndex((p) => p.code === auto.code);
    return me;
  }

  // ---------- derived rows
  function ud(path) { return state.userdata.games[gameKey(path)] || {}; }
  function setUd(path, patch) {
    const k = gameKey(path);
    const cur = Object.assign({}, state.userdata.games[k] || {}, patch);
    for (const key of Object.keys(cur)) if (cur[key] === '' || cur[key] == null || (Array.isArray(cur[key]) && !cur[key].length) || cur[key] === false) delete cur[key];
    if (Object.keys(cur).length) state.userdata.games[k] = cur; else delete state.userdata.games[k];
    saveUserdata();
  }
  let udTimer = null;
  function saveUserdata() {
    clearTimeout(udTimer);
    udTimer = setTimeout(() => api('/api/userdata', { body: state.userdata }).catch((e) => toast('Could not save: ' + esc(e.message), true)), 400);
  }

  function deriveRow(e) {
    if (e.error) return null;
    const ps = e.players || [];
    const mi = myIndexIn(e);
    const me = mi >= 0 ? ps[mi] : null;
    let opp = null;
    if (ps.length === 2) opp = me ? ps[1 - mi] : ps[1];
    const meP = me || (ps.length === 2 ? ps[0] : ps[0]);
    let result = 'D';
    if (me && e.winner >= 0) result = e.winner === me.idx ? 'W' : 'L';
    const u = ud(e.path);
    const secs = e.frames / 60;
    return {
      e, key: gameKey(e.path), me: meP, opp, isMe: !!me, result, start: e.start, secs, u,
      oppKey: opp ? (opp.code || opp.name || opp.tag || ('local:' + opp.char)).toUpperCase() : '',
      oppLabel: opp ? (u.oppTag || opp.name || opp.tag || opp.code || 'Local player') : (ps.length > 2 ? ps.length + ' players' : '—'),
      event: u.event || '', round: u.round || '', fav: !!u.fav, tags: u.tags || [],
      singles: ps.length === 2,
      meCtl: ctlOf(e, meP), oppCtl: ctlOf(e, opp),
    };
  }
  function rebuildRows() {
    computeMe();
    state.rows = [];
    for (const e of state.index.values()) { const r = deriveRow(e); if (r) state.rows.push(r); }
    state.rows.sort((a, b) => b.start - a.start);
    applyFilters();
  }

  // ---------- filters
  const F = {};
  function fillSelect(sel, opts, label) {
    const cur = sel.value;
    sel.innerHTML = `<option value="">${label}</option>` + opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
    if (opts.some(([v]) => String(v) === cur)) sel.value = cur;
  }
  function refreshFilterOptions() {
    const myC = new Set(), opC = new Set(), st = new Set(), md = new Set(), ev = new Set();
    for (const r of state.rows) {
      if (r.isMe) myC.add(r.me.char);
      if (r.opp) opC.add(r.opp.char);
      st.add(r.e.stage); md.add(r.e.mode); if (r.event) ev.add(r.event);
    }
    const chars = (s) => [...s].sort((a, b) => Melee.charName(a).localeCompare(Melee.charName(b))).map((c) => [c, Melee.charName(c)]);
    fillSelect($('#fMyChar'), chars(myC), 'My character');
    fillSelect($('#fOppChar'), chars(opC), 'Opponent character');
    fillSelect($('#fStage'), [...st].sort((a, b) => Melee.stageName(a).localeCompare(Melee.stageName(b))).map((s) => [s, Melee.stageName(s)]), 'Any stage');
    const modeNames = { ranked: 'Ranked', unranked: 'Unranked', direct: 'Direct', teams: 'Teams', local: 'Local / offline', console: 'Console', netplay: 'Netplay', online: 'Online' };
    fillSelect($('#fMode'), [...md].map((m) => [m, modeNames[m] || m]), 'Any mode');
    fillSelect($('#fEvent'), [['__any', 'Any tournament'], ['__none', 'Not in a tournament'], ...[...ev].sort().map((e) => [e, e])], 'Tournament / bracket');
  }
  function readFilters() {
    F.q = $('#fSearch').value.trim().toLowerCase();
    F.myChar = $('#fMyChar').value; F.oppChar = $('#fOppChar').value; F.oppCtl = $('#fOppCtl').value; F.stage = $('#fStage').value;
    F.result = $('#fResult').value; F.mode = $('#fMode').value; F.event = $('#fEvent').value;
    F.date = $('#fDate').value; F.fav = $('#fFav').checked;
    F.from = $('#fFrom').value ? new Date($('#fFrom').value + 'T00:00').getTime() : null;
    F.to = $('#fTo').value ? new Date($('#fTo').value + 'T23:59:59').getTime() : null;
    $$('.filter-bar select').forEach((s) => s.classList.toggle('set', !!s.value));
    $('#customDates').classList.toggle('hidden', F.date !== 'custom');
  }
  function passes(r, ignoreShort) {
    const cfg = state.config;
    if (!ignoreShort && cfg.hideShortGames && r.secs < (cfg.shortGameSeconds || 30)) return false;
    if (F.myChar !== '' && F.myChar != null && (!r.isMe || String(r.me.char) !== F.myChar)) return false;
    if (F.oppChar && (!r.opp || String(r.opp.char) !== F.oppChar)) return false;
    if (F.oppCtl) {
      const t = r.oppCtl ? r.oppCtl.t : '';
      if (F.oppCtl === '__none' ? (!r.opp || t) : t !== F.oppCtl) return false;
    }
    if (F.stage && String(r.e.stage) !== F.stage) return false;
    if (F.result && r.result !== F.result) return false;
    if (F.mode && r.e.mode !== F.mode) return false;
    if (F.event) {
      if (F.event === '__any') { if (!r.event) return false; }
      else if (F.event === '__none') { if (r.event) return false; }
      else if (r.event !== F.event) return false;
    }
    if (F.fav && !r.fav) return false;
    if (F.date && F.date !== 'custom') {
      const days = +F.date; const since = days === 1 ? new Date().setHours(0, 0, 0, 0) : Date.now() - days * 86400000;
      if (r.start < since) return false;
    } else if (F.date === 'custom') {
      if (F.from && r.start < F.from) return false;
      if (F.to && r.start > F.to) return false;
    }
    if (F.q) {
      const ps = r.e.players.map((p) => [p.name, p.code, p.tag, Melee.charName(p.char)].join(' ')).join(' ');
      const ctl = r.oppCtl ? ' ' + r.oppCtl.short + ' ' + r.oppCtl.name : '';
      const hay = (ps + ctl + ' ' + r.oppLabel + ' ' + r.event + ' ' + r.round + ' ' + r.tags.join(' ') + ' ' + Melee.stageName(r.e.stage) + ' ' + baseName(r.e.path) + ' ' + (r.u.note || '')).toLowerCase();
      if (!F.q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }
  function applyFilters() {
    readFilters();
    state.filtered = state.rows.filter((r) => passes(r));
    $('#fCount').textContent = `${state.filtered.length.toLocaleString()} of ${state.rows.length.toLocaleString()} games`;
    emit('filter');
  }
  function on(fn) { state.listeners.push(fn); }
  function emit(ev, data) { for (const fn of state.listeners) try { fn(ev, data); } catch (e) { console.error(e); } }

  // ---------- views
  function show(view) {
    state.view = view;
    $$('#nav button[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $('#filterBar').classList.toggle('hidden', !['library', 'sets', 'highlights', 'stats'].includes(view));
    emit('view', view);
  }

  // ---------- indexing
  let indexing = false;
  async function syncIndex() {
    if (indexing) return;
    indexing = true;
    const status = $('#indexStatus');
    try {
      status.textContent = 'Scanning replay folders…';
      const files = await api('/api/scan');
      const present = new Set(files.map((f) => f.path));
      let removed = 0;
      for (const p of [...state.index.keys()]) if (!present.has(p)) { state.index.delete(p); removed++; }
      const todo = files.filter((f) => { const e = state.index.get(f.path); return !e || e.v !== SLP.INDEX_VERSION || e.size !== f.size || e.mtime !== f.mtime; });
      // newest first so recent games appear quickly
      todo.sort((a, b) => b.mtime - a.mtime);
      if (!todo.length) {
        status.innerHTML = `${state.index.size.toLocaleString()} replays indexed`;
        if (removed) { await saveIndex(); rebuildRows(); refreshFilterOptions(); }
        return;
      }
      const nWorkers = Math.min(navigator.hardwareConcurrency || 4, 6);
      const workers = []; let next = 0, done = 0, lastRefresh = Date.now(), lastSave = Date.now();
      const t0 = Date.now();
      await new Promise((resolve) => {
        const feed = (w) => { if (next < todo.length) w.postMessage({ file: todo[next++] }); else { w.terminate(); w.dead = true; if (workers.every((x) => x.dead)) resolve(); } };
        for (let i = 0; i < nWorkers; i++) {
          const w = new Worker('js/indexer.js');
          w.postMessage({ token: window.TOKEN });
          w.onmessage = (ev) => {
            const e = ev.data.entry; state.index.set(e.path, e); done++;
            if (Date.now() - lastRefresh > 1500) { lastRefresh = Date.now(); rebuildRows(); refreshFilterOptions(); }
            if (Date.now() - lastSave > 15000) { lastSave = Date.now(); saveIndex(); }
            const rate = done / ((Date.now() - t0) / 1000);
            const eta = Math.max(0, Math.round((todo.length - done) / Math.max(rate, 0.1)));
            status.innerHTML = `Indexing ${done.toLocaleString()} / ${todo.length.toLocaleString()} new replays · ~${eta}s<div class="bar"><i style="width:${(done / todo.length * 100).toFixed(1)}%"></i></div>`;
            feed(w);
          };
          w.onerror = (err) => { console.error(err); done++; feed(w); };
          workers.push(w); feed(w);
        }
      });
      await saveIndex();
      rebuildRows(); refreshFilterOptions();
      status.innerHTML = `${state.index.size.toLocaleString()} replays indexed`;
      if (todo.length > 3) toast(`Indexed ${todo.length.toLocaleString()} replays`);
    } catch (e) {
      status.textContent = 'Indexing failed: ' + e.message;
    } finally { indexing = false; }
  }
  async function saveIndex() {
    await api('/api/index', { method: 'POST', body: JSON.stringify([...state.index.values()]), headers: { 'Content-Type': 'application/json' } });
  }

  async function refreshState() {
    const s = await api('/api/state');
    state.config = s.config; state.ffmpeg = s.ffmpeg; state.server = s; state.stockIcons = s.stockIcons > 0;
    return s;
  }

  async function boot() {
    $$('#nav button[data-view]').forEach((b) => b.onclick = () => show(b.dataset.view));
    $$('.filter-bar select, .filter-bar input').forEach((el) => el.addEventListener(el.type === 'search' ? 'input' : 'change', applyFilters));
    $('#fClear').onclick = () => { $$('.filter-bar select').forEach((s) => s.value = ''); $('#fSearch').value = ''; $('#fFav').checked = false; $('#fFrom').value = ''; $('#fTo').value = ''; applyFilters(); };
    await refreshState();
    const [idx, udata] = await Promise.all([api('/api/index'), api('/api/userdata')]);
    for (const e of idx) state.index.set(e.path, e);
    state.userdata = Object.assign({ games: {}, events: {} }, udata);
    rebuildRows(); refreshFilterOptions();
    emit('ready');
    show('library');
    syncIndex();
    // heartbeat keeps the backend alive while the window is open
    setInterval(() => api('/api/ping').catch(() => {}), 20000);
    api('/api/ping').catch(() => {});
    // rescan for new replays every 2 minutes
    setInterval(() => { if (!document.hidden) syncIndex(); }, 120000);
  }

  return {
    state, api, $, $$, esc, charBadge, charLabel, ctlOf, ctlChip, nameBadge, iconFail, stockImg, stocksHtml, fmtDur, fmtDate, fmtDateTime, fmtTime, pct, num, baseName, gameKey,
    toast, modal, on, emit, show, boot, syncIndex, rebuildRows, applyFilters, refreshFilterOptions, refreshState,
    ud, setUd, saveUserdata, passes, myIndexIn, textOn, F,
  };
})();
