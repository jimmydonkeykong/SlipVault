/* start.gg integration: pull your Melee sets and match them to local replays by time + opponent. */
const StartGG = (() => {
  const { $, $$, esc, charBadge, state } = App;
  let busy = false, matches = null;

  async function gql(query, variables) {
    const r = await App.api('/api/startgg', { body: { query, variables } });
    if (r.errors && r.errors.length) throw new Error(r.errors.map((e) => e.message).join('; '));
    return r.data;
  }

  const Q_ME = `query { currentUser { id slug player { id gamerTag prefix } } }`;
  const Q_SETS = `query Sets($pid: ID!, $page: Int!) { player(id: $pid) { sets(page: $page, perPage: 20) {
    pageInfo { totalPages total }
    nodes { id fullRoundText displayScore startedAt completedAt winnerId vodUrl
      event { id name slug videogame { id } tournament { name slug startAt city isOnline } }
      slots { entrant { id name participants { player { id gamerTag } } } } } } } }`;

  async function sync() {
    if (busy) return; busy = true; render('Connecting to start.gg…');
    try {
      const me = (await gql(Q_ME)).currentUser;
      if (!me || !me.player) throw new Error('Token works, but no player profile is linked to this start.gg account.');
      const pid = me.player.id;
      const oldest = Math.min(...state.rows.map((r) => r.start)) / 1000 - 86400 * 2;
      const sets = [];
      for (let page = 1; page <= 15; page++) {
        render(`Downloading your sets… page ${page}`);
        const d = await gql(Q_SETS, { pid, page });
        const s = d.player.sets;
        let tooOld = false;
        for (const n of s.nodes || []) {
          if (!n.event || !n.event.videogame || n.event.videogame.id != 1) continue; // Melee only
          const t = n.completedAt || n.startedAt || (n.event.tournament && n.event.tournament.startAt);
          if (t && t < oldest) { tooOld = true; continue; }
          const mine = n.slots.find((sl) => sl.entrant && sl.entrant.participants.some((p) => p.player && p.player.id == pid));
          const other = n.slots.find((sl) => sl !== mine && sl.entrant);
          if (!mine || !other) continue;
          sets.push({
            id: n.id, round: n.fullRoundText || '', score: n.displayScore || '', startedAt: n.startedAt, completedAt: n.completedAt,
            won: n.winnerId == mine.entrant.id, opp: other.entrant.participants.map((p) => p.player && p.player.gamerTag).filter(Boolean).join(' / ') || other.entrant.name,
            event: n.event.name, tournament: n.event.tournament ? n.event.tournament.name : '', slug: n.event.tournament ? n.event.tournament.slug : '',
            online: n.event.tournament ? n.event.tournament.isOnline : false,
            tStart: (n.event.tournament && n.event.tournament.startAt) || null,
            vod: n.vodUrl || '', ls: lsId(n.vodUrl), meEntrant: String(mine.entrant.id), oppEntrant: String(other.entrant.id),
          });
        }
        if (tooOld || page >= s.pageInfo.totalPages) break;
      }
      const prev = state.userdata.startgg || {};
      state.userdata.startgg = { lastSync: Date.now(), gamerTag: me.player.gamerTag, slug: me.slug, sets, replays: prev.replays || {}, lsExpected: prev.lsExpected || {} };
      App.saveUserdata();
      matches = autoMatch(sets);
      App.toast(`Downloaded ${sets.length} Melee sets from start.gg`);
    } catch (e) {
      App.toast('start.gg: ' + esc(e.message), true);
    } finally { busy = false; render(); }
  }

  // ---------- Lucky Stats: sets reported from a console USB drive link their replays from start.gg's VOD field
  function lsId(url) { const m = /luckystats\.gg\/set\/(\d+)/i.exec(url || ''); return m ? m[1] : ''; }
  // Several sets can wait at once: SlipVault reads each download's stage, ports and characters and gives it to
  // the set (and game) it fits. "Get all" goes through the sets one by one, opening each page when the last is in.
  const pending = new Map(); // start.gg set id -> { set, t0, downloading, found, expected }
  let timer = null, queue = null; // queue: { left: [sets], done, total, current }
  const toldUnmatched = new Set();
  const imported = (s) => {
    const r = ((state.userdata.startgg || {}).replays || {})[s.id];
    return r ? r.filter((p) => state.index.has(p)) : [];
  };
  const missing = () => ((state.userdata.startgg || {}).sets || []).filter((s) => s.ls && !imported(s).length);

  async function getReplays(s) {
    const folder = [s.tournament || s.event || 'start.gg', `${s.round || 'Set'} vs ${s.opp}`.slice(0, 90)].join('/');
    let r;
    try { r = await App.api('/api/ls/start', { body: { sgg: s.id, ls: s.ls, folder, after: s.startedAt || s.completedAt || s.tStart || null } }); }
    catch (e) { App.toast(esc(e.message), true); return false; }
    pending.set(String(s.id), { set: s, t0: Date.now(), downloading: false, found: r.found || 0, expected: r.expected, opened: r.opened });
    if (!timer) timer = setInterval(poll, 1500);
    render();
    if (!r.opened) poll(); // everything was already in Downloads
    return true;
  }
  function stopWaiting(id, cancel) {
    pending.delete(String(id));
    App.api('/api/ls/cancel', { body: { sgg: id } }).catch(() => {}); // also tells the server we have the result
    if (!pending.size && timer) { clearInterval(timer); timer = null; }
    if (cancel && queue && queue.current && String(queue.current.id) === String(id)) queue.current = null;
  }
  async function nextInQueue() {
    if (!queue || pending.size) return;
    while (queue.left.length) {
      const s = queue.left.shift();
      if (imported(s).length) { queue.done++; continue; }
      queue.current = s;
      if (await getReplays(s)) return;
      queue.done++;
    }
    App.toast(`Done: replays for ${queue.got} of ${queue.total} sets imported`);
    queue = null; render();
  }
  function getAll() {
    const left = missing();
    if (!left.length) return;
    queue = { left, done: 0, got: 0, total: left.length, current: null };
    nextInQueue();
  }
  let polling = false;
  async function poll() {
    if (!pending.size || polling) return;
    polling = true;
    let res;
    try { res = await App.api('/api/ls/poll'); } catch (e) { polling = false; return; }
    polling = false;
    for (const u of res.unmatched || []) {
      if (toldUnmatched.has(u.name)) continue;
      toldUnmatched.add(u.name);
      App.toast(`${esc(u.name)} ${esc(u.why)}, so it wasn't imported.`, true);
    }
    let changed = false;
    for (const [id, w] of [...pending]) {
      const r = (res.sets || {})[id];
      if (!r) { stopWaiting(id); changed = true; continue; } // the backend restarted
      if (r.status === 'waiting') {
        if (Date.now() - w.t0 > 20 * 60000) { stopWaiting(id, true); App.toast(`Stopped waiting for ${esc(w.set.round)} vs ${esc(w.set.opp)}.`, true); changed = true; continue; }
        if (r.downloading !== w.downloading || r.found !== w.found || r.expected !== w.expected) { Object.assign(w, { downloading: r.downloading, found: r.found, expected: r.expected }); changed = true; }
        continue;
      }
      stopWaiting(id);
      if (r.status === 'error') App.toast('Lucky Stats import: ' + esc(r.error), true);
      else { render('Indexing the downloaded replays…'); await finishImport(w.set, r); }
      if (queue) { queue.done++; if (r.status === 'done') queue.got++; queue.current = null; }
      changed = true;
    }
    if (changed) render();
    if (queue && !pending.size) nextInQueue();
  }
  async function finishImport(s, r) {
    // index the new files (retry if an index pass was already running)
    for (let i = 0; i < 20 && !r.paths.every((p) => state.index.has(p)); i++) {
      await App.syncIndex();
      if (!r.paths.every((p) => state.index.has(p))) await new Promise((res) => setTimeout(res, 1500));
    }
    // which port were you? Lucky Stats says who was on which port in each game
    const pl = r.meta && r.meta.players || [];
    const mine = pl.find((p) => String(p.entrantId) === s.meEntrant) ||
      pl.find((p) => norm(p.name) === norm((state.userdata.startgg || {}).gamerTag) || norm(p.entrantName) === norm((state.userdata.startgg || {}).gamerTag));
    const myEnt = mine ? String(mine.entrantId) : s.meEntrant;
    for (const g of r.games || []) {
      const e = state.index.get(g.path); if (!e) continue;
      let port = Object.keys(g.ports || {}).find((k) => g.ports[k] === myEnt);
      if (!port && mine && mine.replayPorts && mine.replayPorts.length === 1) port = mine.replayPorts[0];
      let idx = port ? +port - 1 : null;
      if (idx != null && e.players && !e.players.some((x) => x.idx === idx)) idx = null;
      App.setUd(g.path, { event: s.tournament || s.event, round: s.round, oppTag: s.opp, sgg: s.id, meIdx: idx, setGame: g.n || undefined });
    }
    // add to what this set already had (a second download can fill in missing games)
    const sg = state.userdata.startgg; sg.replays = sg.replays || {};
    const all = [...new Set([...(sg.replays[s.id] || []), ...r.paths])].filter((p) => state.index.has(p));
    const gameNo = (p) => App.ud(p).setGame || 99;
    sg.replays[s.id] = all.sort((a, b) => gameNo(a) - gameNo(b) || state.index.get(a).start - state.index.get(b).start);
    if (r.expected) { sg.lsExpected = sg.lsExpected || {}; sg.lsExpected[s.id] = r.expected; }
    if (matches) delete matches[s.id];
    App.saveUserdata(); App.rebuildRows(); App.refreshFilterOptions();
    const reused = (r.games || []).filter((g) => !g.new).length;
    const n = all.length, exp = r.expected;
    App.toast(`Added ${n} game${n === 1 ? '' : 's'} vs ${esc(s.opp)} (${esc(s.round)})` +
      (exp && n < exp ? ` · Lucky Stats has ${exp}: download the rest and click Get replays again` : '') +
      (reused ? ` · ${reused} already in your library` : ''), exp && n < exp);
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function sim(a, b) {
    a = norm(a); b = norm(b); if (!a || !b) return 0;
    if (a === b) return 1; if (a.includes(b) || b.includes(a)) return 0.8;
    let common = 0; for (const ch of new Set(a)) if (b.includes(ch)) common++;
    return common / Math.max(new Set(a).size, new Set(b).size) * 0.5;
  }

  function autoMatch(sets) {
    const local = Library.buildSets(state.rows).filter((s) => s.isMe);
    // replays imported from Lucky Stats are already paired with their set
    const imp = new Set(Object.values((state.userdata.startgg || {}).replays || {}).flat());
    const used = new Set(local.filter((ls) => ls.games.some((g) => imp.has(g.e.path))).map((ls) => ls.id));
    const out = {};
    for (const s of sets.slice().sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0))) {
      if (!s.completedAt && !s.startedAt) continue;
      if (imported(s).length) continue;
      const lo = (s.startedAt || (s.completedAt - 3600)) * 1000 - 15 * 60000;
      const hi = (s.completedAt || (s.startedAt + 3600)) * 1000 + 15 * 60000;
      let best = null, bestScore = 0;
      for (const ls of local) {
        if (used.has(ls.id)) continue;
        const t0 = ls.start, t1 = ls.last.start + ls.last.secs * 1000;
        if (t1 < lo || t0 > hi) continue;
        let score = 1;
        score += sim(s.opp, ls.oppLabel) * 2 + sim(s.opp, ls.oppCode) * 1.5;
        if (['ranked', 'unranked'].includes(ls.mode)) score -= 1.5;
        const won = ls.w > ls.l; if (won === s.won) score += 0.7;
        const mid = (lo + hi) / 2; score -= Math.abs((t0 + t1) / 2 - mid) / (3600 * 1000);
        if (score > bestScore) { bestScore = score; best = ls; }
      }
      if (best && bestScore > 0.6) { out[s.id] = best.id; used.add(best.id); }
    }
    return out;
  }

  function apply() {
    const sets = (state.userdata.startgg || {}).sets || [];
    const local = new Map(Library.buildSets(state.rows).map((s) => [s.id, s]));
    let n = 0;
    for (const s of sets) {
      const lid = matches[s.id]; if (!lid) continue;
      const ls = local.get(lid); if (!ls) continue;
      for (const g of ls.games) { App.setUd(g.e.path, { event: s.tournament || s.event, round: s.round, oppTag: s.opp, sgg: s.id }); n++; }
    }
    App.rebuildRows(); App.refreshFilterOptions();
    App.toast(`Tagged ${n} games with tournament, round and opponent`);
    render();
  }

  function render(msg) {
    const root = $('#sggRoot');
    const cfg = state.config, sg = state.userdata.startgg;
    let h = `<div class="toolbar"><h2 style="margin:0">start.gg</h2><span class="muted">Link your tournament sets to your replays — fills in tournament, round and opponent tags automatically.</span></div>`;
    if (!cfg.startggToken) {
      h += `<div class="card" style="max-width:760px;line-height:1.6">
        <h3>Connect your start.gg account</h3>
        <ol class="muted" style="margin:0 0 12px;padding-left:18px"><li>Open <a href="https://start.gg/admin/profile/developer" target="_blank">start.gg → Developer Settings</a> (sign in if needed).</li>
        <li>Click <b>Create new token</b>, give it any name, and copy it.</li><li>Paste it below. It's stored only on this computer.</li></ol>
        <div class="row"><input class="inp" id="sgTok" type="password" placeholder="Paste your start.gg API token" style="flex:1"><button class="primary" id="sgSave">Save token</button></div></div>`;
      root.innerHTML = h;
      $('#sgSave').onclick = async () => { const t = $('#sgTok').value.trim(); if (!t) return; await App.api('/api/config', { body: { startggToken: t } }); await App.refreshState(); render(); sync(); };
      return;
    }
    h += `<div class="row" style="margin-bottom:14px"><button class="primary" id="sgSync" ${busy ? 'disabled' : ''}>⟳ Sync my sets</button>
      ${sg ? `<span class="muted">${esc(sg.gamerTag || '')} · ${sg.sets.length} Melee sets · last synced ${App.fmtDateTime(sg.lastSync)}</span>` : '<span class="muted">Not synced yet.</span>'}
      ${msg ? `<span class="muted">${esc(msg)}</span>` : ''}</div>`;
    if (sg && sg.sets.length) {
      if (!matches) matches = autoMatch(sg.sets);
      const local = Library.buildSets(state.rows).filter((s) => s.isMe);
      const localById = new Map(local.map((s) => [s.id, s]));
      const nMatched = Object.keys(matches).length;
      h += `<div class="card" style="margin-bottom:14px"><div class="row"><b>${nMatched}</b> of ${sg.sets.length} sets matched to replays on this computer.
        <span class="muted">Matching uses the set's start/finish time and the opponent's name. Check the matches, then apply.</span>
        <span style="flex:1"></span><button class="primary" id="sgApply" ${nMatched ? '' : 'disabled'}>Apply tournament info to ${nMatched} sets</button></div></div>`;
      const nLs = sg.sets.filter((s) => s.ls).length, nLsGot = sg.sets.filter((s) => s.ls && imported(s).length).length;
      if (sg.sets.some((s) => s.vod === undefined)) {
        h += `<div class="card" style="margin-bottom:14px">Click <b>Sync my sets</b> again to find sets whose replays are on Lucky Stats (sets reported from a console USB drive).</div>`;
      } else if (nLs) {
        const nMiss = nLs - nLsGot;
        h += `<div class="card" style="margin-bottom:14px;line-height:1.6"><div class="row"><span><b>${nLs}</b> of your sets have replays on Lucky Stats${nLsGot ? ` (${nLsGot} downloaded)` : ''}.</span>
          <span style="flex:1"></span>${nMiss > 1 && !queue ? `<button class="primary sm" id="sgGetAll" title="Opens each set on Lucky Stats in turn: click Download on each page">⤓ Get all ${nMiss}</button>` : ''}</div>
          <span class="muted">Click <b>⤓ Get replays</b> on a set (or <b>Get all</b>): SlipVault opens it on Lucky Stats in your browser, you click <b>Download</b> there (sign in first if you aren't), and SlipVault imports the games from your Downloads folder.
          It checks each replay's stage, ports and characters against the set, so a download can't end up on the wrong set, and files you downloaded earlier are picked up without opening anything.</span></div>`;
      }
      if (queue) {
        h += `<div class="card ls-wait" style="margin-bottom:14px"><div class="row"><span><b>Getting replays set by set</b> · ${queue.done} of ${queue.total} done${queue.got ? ` (${queue.got} imported)` : ''}<br>
          <span class="muted">Each set's Lucky Stats page opens once the one before it is imported. Click <b>Download</b> on each.</span></span>
          <span style="flex:1"></span>${queue.current ? '<button class="btn sm" id="sgSkip">Skip this set</button>' : ''}<button class="ghost sm" id="sgStop">Stop</button></div></div>`;
      }
      for (const [id, w] of pending) {
        const prog = w.expected ? ` · ${w.found} of ${w.expected} games` : w.found ? ` · ${w.found} game${w.found === 1 ? '' : 's'}` : '';
        h += `<div class="card ls-wait" style="margin-bottom:14px"><div class="row"><span class="spin"></span><span><b>${w.downloading ? 'Downloading…' : 'Waiting for your download'}</b> · ${esc(w.set.round)} vs ${esc(w.set.opp)}${prog}<br>
          <span class="muted">${w.opened === false ? 'Found in your Downloads folder, importing…' : 'Lucky Stats is open in your browser. Click <b>Download</b> there; SlipVault picks the file up from your Downloads folder.'}</span></span>
          <span style="flex:1"></span><button class="btn sm" data-reopen="${esc(id)}">Open page again</button><button class="ghost sm" data-cancel="${esc(id)}">Cancel</button></div></div>`;
      }
      const byT = new Map();
      for (const s of sg.sets) { const k = s.tournament + '||' + s.event; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(s); }
      for (const [k, ss] of byT) {
        const [t, ev] = k.split('||');
        const w = ss.filter((s) => s.won).length;
        h += `<div class="card" style="margin-bottom:12px"><div class="row" style="margin-bottom:8px"><h3 style="margin:0">${esc(t)}</h3><span class="tag ev">${esc(ev)}</span><span class="muted">${w}–${ss.length - w} in sets</span>
          ${ss[0].slug ? `<a href="https://start.gg/${esc(ss[0].slug)}" target="_blank" style="margin-left:auto;font-size:12.5px">open on start.gg ↗</a>` : ''}</div>
          <table class="mtable"><tr><th>Round</th><th>Opponent</th><th>Result</th><th>When</th><th style="width:30%">Replays on this PC</th><th>Watch</th></tr>`;
        for (const s of ss) {
          const t0 = (s.startedAt || s.completedAt || s.tStart) * 1000;
          const near = local.filter((ls) => Math.abs(ls.start - t0) < 6 * 3600 * 1000 && !ls.games.some((g) => g.u.sgg && g.u.sgg !== s.id)).slice(0, 25);
          const cur = matches[s.id];
          const imp = imported(s);
          const games = imp.length ? imp : cur && localById.get(cur) ? localById.get(cur).games.map((g) => g.e.path) : [];
          const lsLink = s.ls ? `<a href="https://luckystats.gg/set/${esc(s.ls)}" target="_blank" class="faint" style="font-size:12px" title="Open on Lucky Stats">Lucky Stats ↗</a>` : '';
          let watch;
          const w = pending.get(String(s.id));
          const short = imp.length && s.ls && ((sg.lsExpected || {})[s.id] || 0) > imp.length;
          if (w) {
            watch = `<span class="muted"><span class="spin"></span> ${w.downloading ? 'Downloading…' : 'Waiting…'}</span>`;
          } else if (games.length) {
            const no = (p, k) => (imp.length && App.ud(p).setGame) || k + 1;
            watch = `<span class="sg-watch">${games.map((p, k) => `<button class="btn sm" data-watch="${esc(p)}" title="Watch game ${no(p, k)}">▶ ${no(p, k)}</button>`).join('')}<button class="btn sm" data-dolphin="${esc(s.id)}" title="Play the whole set in Slippi Dolphin">🎮</button>${short ? `<button class="btn sm" data-get="${esc(s.id)}" title="Lucky Stats has ${(sg.lsExpected || {})[s.id]} games: get the missing ones">⤓</button>` : ''}</span>`;
          } else if (s.ls) {
            watch = `<button class="btn sm" data-get="${esc(s.id)}" title="Open this set on Lucky Stats, then import what you download">⤓ Get replays</button> ${lsLink}`;
          } else watch = '<span class="faint">–</span>';
          const pick = imp.length
            ? `<span class="muted">${imp.length} game${imp.length === 1 ? '' : 's'} from</span> ${lsLink.replace('class="faint"', 'class=""')}`
            : `<select class="inp" data-sg="${esc(s.id)}" style="width:100%"><option value="">— no replays —</option>${near.map((ls) => `<option value="${esc(ls.id)}" ${ls.id === cur ? 'selected' : ''}>${App.fmtTime(ls.start)} · vs ${esc(ls.oppLabel)} · ${ls.w}-${ls.l} · ${ls.games.length}g</option>`).join('')}${cur && !near.some((x) => x.id === cur) && localById.get(cur) ? `<option value="${esc(cur)}" selected>${esc(localById.get(cur).oppLabel)}</option>` : ''}</select>`;
          h += `<tr><td>${esc(s.round)}</td><td><b>${esc(s.opp)}</b></td><td><span class="res ${s.won ? 'W' : 'L'}">${s.won ? 'W' : 'L'}</span> <span class="faint" style="font-size:12px">${esc(s.score)}</span></td>
            <td class="muted">${t0 ? App.fmtDateTime(t0) : '–'}</td>
            <td>${pick}</td><td style="white-space:nowrap">${watch}</td></tr>`;
        }
        h += '</table></div>';
      }
    }
    h += `<div class="faint" style="font-size:12px;margin-top:14px">Your token is kept in SlipVault's settings on this PC and only sent to api.start.gg. <a href="#" id="sgForget">Remove token</a></div>`;
    root.innerHTML = h;
    $('#sgSync').onclick = sync;
    const ap = $('#sgApply'); if (ap) ap.onclick = apply;
    $$('[data-sg]', root).forEach((sel) => sel.onchange = () => { if (sel.value) matches[sel.dataset.sg] = sel.value; else delete matches[sel.dataset.sg]; render(); });
    const setById = (id) => ((state.userdata.startgg || {}).sets || []).find((x) => String(x.id) === String(id));
    $$('[data-get]', root).forEach((b) => b.onclick = () => { const s = setById(b.dataset.get); if (s) getReplays(s); });
    $$('[data-watch]', root).forEach((b) => b.onclick = () => Viewer.open(b.dataset.watch));
    $$('[data-dolphin]', root).forEach((b) => b.onclick = async () => {
      const s = setById(b.dataset.dolphin); if (!s) return;
      const imp = imported(s), loc = matches[s.id] && Library.buildSets(state.rows).find((x) => x.id === matches[s.id]);
      const paths = imp.length ? imp : loc ? loc.games.map((g) => g.e.path) : [];
      try { await App.api('/api/play', { body: { paths } }); App.toast('Opening in Slippi Dolphin…'); } catch (e) { App.toast(esc(e.message), true); }
    });
    $$('[data-reopen]', root).forEach((b) => b.onclick = () => { const w = pending.get(b.dataset.reopen); if (w) getReplays(w.set); });
    $$('[data-cancel]', root).forEach((b) => b.onclick = () => {
      const cur = queue && queue.current && String(queue.current.id) === b.dataset.cancel;
      stopWaiting(b.dataset.cancel, true); if (cur) queue.done++;
      render(); if (queue) nextInQueue();
    });
    const ga = $('#sgGetAll'); if (ga) ga.onclick = getAll;
    const sk = $('#sgSkip'); if (sk) sk.onclick = () => { if (queue.current) stopWaiting(queue.current.id, true); queue.done++; render(); nextInQueue(); };
    const sp = $('#sgStop'); if (sp) sp.onclick = () => { for (const id of [...pending.keys()]) stopWaiting(id, true); queue = null; render(); };
    $('#sgForget').onclick = async (e) => { e.preventDefault(); await App.api('/api/config', { body: { startggToken: '' } }); await App.refreshState(); render(); };
  }

  App.on((ev, v) => { if (ev === 'view' && v === 'startgg') render(); });
  return { sync, render };
})();
