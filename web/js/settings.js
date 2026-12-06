/* Settings view. */
const Settings = (() => {
  const { $, $$, esc, state } = App;
  let ffPoll = null;

  async function save(patch, quiet) {
    try { await App.api('/api/config', { body: patch }); await App.refreshState(); if (!quiet) App.toast('Settings saved'); }
    catch (e) { App.toast(esc(e.message), true); }
  }

  function render() {
    const c = state.config, s = state.server || {};
    const auto = state.me.auto;
    const ffi = s.ffmpegInstall || {};
    const r = c.render || {};
    const root = $('#settingsRoot');
    root.innerHTML = `<h2>Settings</h2><div class="form">
      <div class="section-title">You</div>
      <label>Your connect codes</label><div>
        <div class="row" id="codes">${(c.myCodes || []).map((x, i) => `<span class="tag" style="font-size:13px;padding:4px 8px">${esc(x)} <a href="#" data-rmcode="${i}">✕</a></span>`).join('')}
        <input class="inp" id="newCode" placeholder="ABCD#123" style="width:140px"><button class="btn sm" id="addCode">Add</button></div>
        <div class="hint">${(c.myCodes || []).length ? 'Games with these codes count as you in stats.' : auto ? `Auto-detected <b>${esc(auto.code)}</b> (in ${Math.round(auto.share * 100)}% of your games). <a href="#" id="useAuto">Save it</a>` : 'Add your Slippi connect code so SlipVault knows which player is you.'}</div></div>
      <label>Other names / tags</label><div><input class="inp" id="myNames" value="${esc((c.myNames || []).join(', '))}" placeholder="Netplay names or in-game nametags you use offline (comma separated)">
        <div class="hint">Used for offline/console games where there's no connect code.</div></div>

      <div class="section-title">Replays</div>
      <label>Replay folders</label><div><div class="listbox">${(c.replayDirs || []).map((d, i) => `<div class="item"><span title="${esc(d)}">${esc(d)}</span><button class="ghost sm" data-rmdir="${i}">Remove</button></div>`).join('')}</div>
        <div class="row" style="margin-top:8px"><button class="btn sm" id="addDir">+ Add folder…</button><button class="btn sm" id="reindex">⟳ Rescan now</button><button class="ghost sm" id="fullReindex">Rebuild index</button></div>
        <div class="hint">Subfolders are included. New replays are picked up automatically every couple of minutes.</div></div>
      <label>Hide short games</label><div class="row"><label class="chk"><input type="checkbox" id="hideShort" ${c.hideShortGames ? 'checked' : ''}> Hide games shorter than</label>
        <input class="inp" id="shortSecs" type="number" min="0" max="600" value="${c.shortGameSeconds || 30}" style="width:80px"> <span class="muted">seconds (handwarmers, early quits)</span></div>

      <div class="section-title">Dolphin & video export</div>
      <label>Slippi playback Dolphin</label><div><div class="pathrow"><input class="inp" id="dolphin" value="${esc(c.dolphinPath)}"><button class="btn" id="pickDolphin">Browse…</button></div>
        <div class="hint">Usually <code>%APPDATA%\\Slippi Launcher\\playback\\Slippi Dolphin.exe</code>. ${c.dolphinPath ? '' : '<span class="bad">Not set.</span>'}</div></div>
      <label>Melee ISO</label><div><div class="pathrow"><input class="inp" id="iso" value="${esc(c.isoPath)}"><button class="btn" id="pickIso">Browse…</button></div>
        <div class="hint">NTSC 1.02. SlipVault reads this from your Slippi Launcher settings when it can.</div></div>
      <label>ffmpeg</label><div>${state.ffmpeg ? `<span class="ok">Found ✓</span> <span class="faint">${esc(state.ffmpeg)}</span>` :
        `<div class="row"><span class="bad">Not installed.</span> <button class="primary sm" id="getFF" ${['downloading', 'extracting'].includes(ffi.status) ? 'disabled' : ''}>Download ffmpeg (~100 MB)</button>
         <span class="muted" id="ffStatus">${ffi.status && ffi.status !== 'idle' ? esc(ffi.message || ffi.status) + (ffi.status === 'downloading' ? ' ' + Math.round((ffi.progress || 0) * 100) + '%' : '') : ''}</span></div>
         <div class="hint">Downloads the official Windows build from gyan.dev into SlipVault's data folder. Or point to your own ffmpeg.exe:</div>
         <div class="pathrow" style="margin-top:6px"><input class="inp" id="ffPath" value="${esc(c.ffmpegPath || '')}" placeholder="C:\\path\\to\\ffmpeg.exe"><button class="btn" id="pickFF">Browse…</button></div>`}</div>
      <label>Output folder</label><div class="pathrow"><input class="inp" id="outDir" value="${esc(c.outputDir)}"><button class="btn" id="pickOut">Browse…</button></div>
      <label>Render quality</label><div class="row">
        <select class="inp" id="rRes"><option value="1">1× native (640×528)</option><option value="2">2× (1280×1056)</option><option value="3">3× (1920×1584)</option></select>
        <select class="inp" id="rBit">${[6000, 12000, 20000, 35000].map((b) => `<option value="${b}">${b / 1000} Mbps dump</option>`).join('')}</select>
        <label class="chk"><input type="checkbox" id="rWide" ${r.widescreen ? 'checked' : ''}> Widescreen</label>
        <label class="chk" title="Renders faster than real time if your PC can keep up"><input type="checkbox" id="rTurbo" ${r.turbo ? 'checked' : ''}> Turbo (faster than real time)</label></div>

      <div class="section-title">start.gg</div>
      <label>API token</label><div><div class="pathrow"><input class="inp" id="sgToken" type="password" value="${esc(c.startggToken || '')}" placeholder="Paste a token from start.gg → Developer Settings"><button class="btn" id="sgGo">Open start.gg tab</button></div></div>

      ${Updater.settingsHtml()}

      <div class="section-title">About</div>
      <label>SlipVault</label><div class="muted">Version ${esc(s.version || '')} · data stored in <a href="#" id="openData">${esc(s.dataDir || '')}</a><br>
        ${state.index.size.toLocaleString()} replays indexed. Parses .slp files per the Project Slippi spec. Not affiliated with Project Slippi or Nintendo.</div>
    </div>`;

    $('#rRes').value = String(r.resolution || 2); $('#rBit').value = String(r.bitrate || 12000);
    $('#addCode').onclick = () => { const v = $('#newCode').value.trim().toUpperCase(); if (!/^[A-Z0-9]{1,7}#\d{1,4}$/.test(v)) return App.toast('Codes look like ABCD#123', true); save({ myCodes: [...new Set([...(c.myCodes || []), v])] }).then(afterMe); };
    $('#newCode').onkeydown = (e) => { if (e.key === 'Enter') $('#addCode').click(); };
    $$('[data-rmcode]').forEach((a) => a.onclick = (e) => { e.preventDefault(); const l = [...c.myCodes]; l.splice(+a.dataset.rmcode, 1); save({ myCodes: l }).then(afterMe); });
    const ua = $('#useAuto'); if (ua) ua.onclick = (e) => { e.preventDefault(); save({ myCodes: [auto.code] }).then(afterMe); };
    $('#myNames').onchange = () => save({ myNames: $('#myNames').value.split(',').map((x) => x.trim()).filter(Boolean) }).then(afterMe);
    $('#addDir').onclick = async () => { const p = (await App.api('/api/pick', { body: { kind: 'folder', title: 'Choose a replay folder' } })).path; if (p) { await save({ replayDirs: [...new Set([...(c.replayDirs || []), p])] }); render(); App.syncIndex(); } };
    $$('[data-rmdir]').forEach((b) => b.onclick = async () => { const l = [...c.replayDirs]; l.splice(+b.dataset.rmdir, 1); await save({ replayDirs: l }); render(); App.syncIndex(); });
    $('#reindex').onclick = () => App.syncIndex();
    $('#fullReindex').onclick = async () => { if (!confirm('Re-parse every replay? This can take a minute or two.')) return; state.index.clear(); App.rebuildRows(); App.syncIndex(); };
    $('#hideShort').onchange = () => save({ hideShortGames: $('#hideShort').checked }, true).then(() => App.applyFilters());
    $('#shortSecs').onchange = () => save({ shortGameSeconds: +$('#shortSecs').value || 0 }, true).then(() => App.applyFilters());
    const pick = async (id, kind, title, filetypes, key) => { const p = (await App.api('/api/pick', { body: { kind, title, filetypes } })).path; if (p) { $('#' + id).value = p; await save({ [key]: p }); render(); } };
    $('#pickDolphin').onclick = () => pick('dolphin', 'file', 'Slippi Dolphin.exe', [['Dolphin', '*.exe']], 'dolphinPath');
    $('#pickIso').onclick = () => pick('iso', 'file', 'Melee ISO', [['Disc images', '*.iso *.gcm *.ciso *.gcz *.rvz']], 'isoPath');
    $('#pickOut').onclick = () => pick('outDir', 'folder', 'Output folder', null, 'outputDir');
    $('#dolphin').onchange = () => save({ dolphinPath: $('#dolphin').value.trim() });
    $('#iso').onchange = () => save({ isoPath: $('#iso').value.trim() });
    $('#outDir').onchange = () => save({ outputDir: $('#outDir').value.trim() });
    const rset = () => save({ render: { resolution: +$('#rRes').value, bitrate: +$('#rBit').value, widescreen: $('#rWide').checked, turbo: $('#rTurbo').checked } });
    ['rRes', 'rBit', 'rWide', 'rTurbo'].forEach((id) => $('#' + id).onchange = rset);
    $('#sgToken').onchange = () => save({ startggToken: $('#sgToken').value.trim() });
    $('#sgGo').onclick = () => App.show('startgg');
    $('#openData').onclick = (e) => { e.preventDefault(); App.api('/api/reveal', { body: { path: s.dataDir } }); };
    Updater.bindSettings(root);
    const gf = $('#getFF');
    if (gf) {
      gf.onclick = async () => { await App.api('/api/ffmpeg/install', { body: {} }); watchFF(); };
      $('#pickFF').onclick = () => pick('ffPath', 'file', 'ffmpeg.exe', [['ffmpeg', 'ffmpeg.exe']], 'ffmpegPath');
      $('#ffPath').onchange = () => save({ ffmpegPath: $('#ffPath').value.trim() }).then(render);
      if (['downloading', 'extracting'].includes(ffi.status)) watchFF();
    }
  }
  function afterMe() { App.rebuildRows(); App.refreshFilterOptions(); render(); }
  function watchFF() {
    clearInterval(ffPoll);
    ffPoll = setInterval(async () => {
      const s = await App.refreshState();
      const st = s.ffmpegInstall;
      const el = $('#ffStatus'); if (el) el.textContent = (st.message || st.status) + (st.status === 'downloading' ? ' ' + Math.round(st.progress * 100) + '%' : '');
      if (st.status === 'done' || st.status === 'error') { clearInterval(ffPoll); if (st.status === 'error') App.toast('ffmpeg download failed: ' + esc(st.message), true); else App.toast('ffmpeg installed ✓'); if (state.view === 'settings') render(); }
    }, 800);
  }

  App.on((ev, v) => { if (ev === 'view' && v === 'settings') render(); });
  return { render };
})();
