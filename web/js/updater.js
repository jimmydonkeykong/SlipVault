/* Self-updater: checks GitHub releases, downloads the new SlipVault.exe and restarts into it. */
const Updater = (() => {
  const { $, esc, state } = App;
  const LS = { auto: 'sv.autoUpdate', last: 'sv.lastUpdateCheck', skip: 'sv.skipVersion' };
  let info = null, poll = null;

  const autoEnabled = () => localStorage.getItem(LS.auto) !== '0';
  function setAuto(on) { localStorage.setItem(LS.auto, on ? '1' : '0'); }

  async function check(force) {
    info = await App.api('/api/update/check' + (force ? '?force=1' : ''));
    localStorage.setItem(LS.last, String(Date.now()));
    badge();
    return info;
  }
  function badge() {
    const b = $('#updBadge');
    if (b) b.classList.toggle('hidden', !(info && info.newer));
  }

  // Minimal Markdown for release notes: headings, bullets, **bold**, *italic*, `code`.
  function notesHtml(md) {
    const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/`(.+?)`/g, '<code>$1</code>');
    let html = '', inList = false;
    for (const raw of String(md || '').replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      const li = line.match(/^[-*]\s+(.*)/);
      if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(li[1])}</li>`; continue; }
      if (inList) { html += '</ul>'; inList = false; }
      const h = line.match(/^#{1,6}\s+(.*)/);
      if (h) html += `<div class="upd-h">${inline(h[1])}</div>`;
      else if (line) html += `<p>${inline(line)}</p>`;
    }
    return html + (inList ? '</ul>' : '');
  }

  function prompt() {
    if (!info) return;
    const can = info.canInstall;
    App.modal(`<h3>Update available: SlipVault ${esc(info.latest)}</h3>
      <div class="muted">You have ${esc(info.current)}.${info.published ? ' Released ' + esc(App.fmtDate(info.published)) + '.' : ''}</div>
      <div class="upd-notes">${notesHtml(info.notes) || '<p class="muted">No release notes.</p>'}</div>
      <div id="updProg" class="upd-prog hidden"><div class="bar"><i style="width:0"></i></div><span class="muted" id="updMsg"></span></div>
      <div class="row" style="justify-content:flex-end;margin-top:14px">
        <button class="ghost" id="updSkip">Skip this version</button>
        <button class="btn" data-close>Later</button>
        ${can ? '<button class="primary" id="updGo">Install and restart</button>' : `<button class="primary" id="updWeb">Open download page</button>`}
      </div>
      ${can ? '' : `<div class="hint" style="margin-top:8px">${!info.assetUrl ? 'This release has no exe attached.' : 'You are running SlipVault from source: pull the latest code with <code>git pull</code>, or download the exe.'}</div>`}`,
    (box, close) => {
      $('#updSkip', box).onclick = () => { localStorage.setItem(LS.skip, info.latest); close(); App.toast(`Skipped ${esc(info.latest)}. You can still update from Settings.`); };
      const web = $('#updWeb', box); if (web) web.onclick = () => { window.open(info.url, '_blank'); close(); };
      const go = $('#updGo', box); if (go) go.onclick = () => install(box);
    });
  }

  async function install(box) {
    const go = $('#updGo', box), prog = $('#updProg', box), msg = $('#updMsg', box), bar = $('.bar i', box);
    go.disabled = true; $('#updSkip', box).disabled = true;
    prog.classList.remove('hidden');
    try { await App.api('/api/update/download', { body: {} }); } catch (e) { msg.textContent = e.message; go.disabled = false; return; }
    clearInterval(poll);
    poll = setInterval(async () => {
      let st; try { st = await App.api('/api/update/status'); } catch { return; }
      bar.style.width = Math.round((st.progress || 0) * 100) + '%';
      msg.textContent = st.message + (st.status === 'downloading' ? ` ${Math.round((st.progress || 0) * 100)}%` : '');
      if (st.status === 'error') { clearInterval(poll); go.disabled = false; $('#updSkip', box).disabled = false; App.toast('Update failed: ' + esc(st.message), true); }
      if (st.status === 'ready') {
        clearInterval(poll);
        msg.textContent = 'Restarting SlipVault…';
        try { await App.api('/api/update/apply', { body: {} }); }
        catch (e) { msg.textContent = e.message; go.disabled = false; return; }
        document.body.innerHTML = `<div class="upd-restart"><img src="icon.svg" alt=""><h2>Updating SlipVault…</h2><p class="muted">The new version opens in a new window in a few seconds. You can close this one.</p></div>`;
        setTimeout(() => window.close(), 2500);
      }
    }, 400);
  }

  async function auto() {
    if (!autoEnabled()) return;
    const last = +localStorage.getItem(LS.last) || 0;
    if (Date.now() - last < 6 * 3600e3) { check(false).catch(() => {}); return; } // still refresh the badge (server caches)
    try {
      await check(true);
      if (info.newer && localStorage.getItem(LS.skip) !== info.latest) prompt();
    } catch { /* offline: try again next launch */ }
  }

  // Settings → Updates section
  function settingsHtml() {
    const v = (state.server && state.server.version) || '';
    const s = info ? (info.newer ? `<span class="ok">Version ${esc(info.latest)} is available.</span> <a href="#" id="updShow">See what's new</a>` : `<span class="muted">You're up to date.</span>`) : '';
    return `<div class="section-title">Updates</div>
      <label>Version</label><div><div class="row"><b>SlipVault ${esc(v)}</b><button class="btn sm" id="updCheck">Check for updates</button><span id="updStat">${s}</span></div>
        <label class="chk" style="margin-top:6px"><input type="checkbox" id="updAuto" ${autoEnabled() ? 'checked' : ''}> Check for updates automatically when SlipVault starts</label></div>`;
  }
  function bindSettings(root) {
    const btn = $('#updCheck', root); if (!btn) return;
    btn.onclick = async () => {
      btn.disabled = true; $('#updStat', root).innerHTML = '<span class="muted">Checking…</span>';
      try { await check(true); localStorage.removeItem(LS.skip); Settings.render(); if (info.newer) prompt(); }
      catch (e) { $('#updStat', root).innerHTML = `<span class="bad">${esc(e.message)}</span>`; btn.disabled = false; }
    };
    $('#updAuto', root).onchange = (e) => setAuto(e.target.checked);
    const sh = $('#updShow', root); if (sh) sh.onclick = (e) => { e.preventDefault(); prompt(); };
  }

  App.on((ev) => { if (ev === 'ready') setTimeout(auto, 4000); });
  return { check, prompt, settingsHtml, bindSettings, notesHtml };
})();
