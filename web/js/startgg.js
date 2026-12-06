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
    nodes { id fullRoundText displayScore startedAt completedAt winnerId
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
          });
        }
        if (tooOld || page >= s.pageInfo.totalPages) break;
      }
      state.userdata.startgg = { lastSync: Date.now(), gamerTag: me.player.gamerTag, slug: me.slug, sets };
      App.saveUserdata();
      matches = autoMatch(sets);
      App.toast(`Downloaded ${sets.length} Melee sets from start.gg`);
    } catch (e) {
      App.toast('start.gg: ' + esc(e.message), true);
    } finally { busy = false; render(); }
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
    const used = new Set();
    const out = {};
    for (const s of sets.slice().sort((a, b) => (a.completedAt || 0) - (b.completedAt || 0))) {
      if (!s.completedAt && !s.startedAt) continue;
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
      const byT = new Map();
      for (const s of sg.sets) { const k = s.tournament + '||' + s.event; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(s); }
      for (const [k, ss] of byT) {
        const [t, ev] = k.split('||');
        const w = ss.filter((s) => s.won).length;
        h += `<div class="card" style="margin-bottom:12px"><div class="row" style="margin-bottom:8px"><h3 style="margin:0">${esc(t)}</h3><span class="tag ev">${esc(ev)}</span><span class="muted">${w}–${ss.length - w} in sets</span>
          ${ss[0].slug ? `<a href="https://start.gg/${esc(ss[0].slug)}" target="_blank" style="margin-left:auto;font-size:12.5px">open on start.gg ↗</a>` : ''}</div>
          <table class="mtable"><tr><th>Round</th><th>Opponent</th><th>Result</th><th>When</th><th style="width:38%">Replays on this PC</th></tr>`;
        for (const s of ss) {
          const t0 = (s.startedAt || s.completedAt || s.tStart) * 1000;
          const near = local.filter((ls) => Math.abs(ls.start - t0) < 6 * 3600 * 1000).slice(0, 25);
          const cur = matches[s.id];
          h += `<tr><td>${esc(s.round)}</td><td><b>${esc(s.opp)}</b></td><td><span class="res ${s.won ? 'W' : 'L'}">${s.won ? 'W' : 'L'}</span> <span class="faint" style="font-size:12px">${esc(s.score)}</span></td>
            <td class="muted">${t0 ? App.fmtDateTime(t0) : '–'}</td>
            <td><select class="inp" data-sg="${esc(s.id)}" style="width:100%"><option value="">— no replays —</option>${near.map((ls) => `<option value="${esc(ls.id)}" ${ls.id === cur ? 'selected' : ''}>${App.fmtTime(ls.start)} · vs ${esc(ls.oppLabel)} · ${ls.w}-${ls.l} · ${ls.games.length}g</option>`).join('')}${cur && !near.some((x) => x.id === cur) && localById.get(cur) ? `<option value="${esc(cur)}" selected>${esc(localById.get(cur).oppLabel)}</option>` : ''}</select></td></tr>`;
        }
        h += '</table></div>';
      }
    }
    h += `<div class="faint" style="font-size:12px;margin-top:14px">Your token is kept in SlipVault's settings on this PC and only sent to api.start.gg. <a href="#" id="sgForget">Remove token</a></div>`;
    root.innerHTML = h;
    $('#sgSync').onclick = sync;
    const ap = $('#sgApply'); if (ap) ap.onclick = apply;
    $$('[data-sg]', root).forEach((sel) => sel.onchange = () => { if (sel.value) matches[sel.dataset.sg] = sel.value; else delete matches[sel.dataset.sg]; });
    $('#sgForget').onclick = async (e) => { e.preventDefault(); await App.api('/api/config', { body: { startggToken: '' } }); await App.refreshState(); render(); };
  }

  App.on((ev, v) => { if (ev === 'view' && v === 'startgg') render(); });
  return { sync, render };
})();
