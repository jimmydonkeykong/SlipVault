/* MP4 export: Dolphin frame-dump renders (server jobs) and quick 2D renders (in-browser). */
const Export = (() => {
  const { $, $$, esc, state } = App;
  const FO = SLP.FRAME_OFFSET;
  const local = []; // quick-render jobs
  let lastMethod = localStorage.getItem('sv.exportMethod') || 'dolphin';

  const d8 = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  function gameName(r) {
    const me = Melee.charName(r.me.char), op = r.opp ? Melee.charName(r.opp.char) : 'FFA';
    return `${d8(r.start)} ${me} vs ${op}${r.opp ? ' (' + r.oppLabel + ')' : ''} - ${Melee.stageName(r.e.stage)}`;
  }
  function setName(s) {
    return `${d8(s.start)} vs ${s.oppLabel} ${s.w}-${s.l}${s.event ? ' - ' + s.event : ''}${s.round ? ' ' + s.round : ''}`;
  }

  function readiness() {
    const cfg = state.config;
    const issues = [];
    if (!cfg.dolphinPath) issues.push('Slippi playback Dolphin path is not set');
    if (!cfg.isoPath) issues.push('Melee ISO path is not set');
    if (!state.ffmpeg) issues.push('ffmpeg is not installed');
    return issues;
  }

  function dialog(src) {
    const games = src.games || (src.clip ? [src.clip.row] : []);
    if (!games.length) return;
    const multi = !src.clip && games.length > 1;
    const defName = src.clip ? `${d8(src.clip.row.start || Date.now())} ${src.clip.label}${src.clip.row.me ? ' - ' + Melee.charName(src.clip.row.me.char) + (src.clip.row.opp ? ' vs ' + Melee.charName(src.clip.row.opp.char) : '') : ''}`
      : src.set ? setName(src.set) : games.length === 1 ? gameName(games[0]) : `${d8(games[0].start)} ${games.length} games`;
    const issues = readiness();
    const what = src.clip ? `Clip · ${((src.clip.end - src.clip.start) / 60).toFixed(1)}s` : `${games.length} game${games.length > 1 ? 's' : ''}`;
    App.modal(`<h3>Export MP4 <span class="faint" style="font-weight:400;font-size:13px">· ${esc(what)}</span></h3>
      <label class="opt"><input type="radio" name="xm" value="dolphin" ${lastMethod === 'dolphin' ? 'checked' : ''}><div><b>Real gameplay</b> — Slippi Dolphin + ffmpeg
        <small>Renders the actual game with sound, exactly like watching in Dolphin. A Dolphin window opens while it records. Runs in the background queue.</small>
        ${issues.length ? `<small class="bad">Needs setup: ${issues.map(esc).join(', ')}. <a href="#" id="xFix">Open Settings</a></small>` : '<small class="ok">Ready ✓</small>'}</div></label>
      <label class="opt"><input type="radio" name="xm" value="quick" ${lastMethod === 'quick' ? 'checked' : ''}><div><b>Quick render</b> — SlipVault viewer
        <small>Records the built-in viewer (with HUD and controller inputs) in real time, using 3D models if they're turned on in the viewer. No audio. Keep the window visible while it records.</small></div></label>
      <div class="form" style="grid-template-columns:110px 1fr;margin-top:12px">
        <label>File name</label><div><input class="inp" id="xName" value="${esc(defName)}" ${multi ? 'disabled' : ''}>${multi ? '<div class="hint">Each game is named automatically (date, characters, opponent, stage).</div>' : ''}</div>
        ${multi ? `<label>Output</label><label class="chk" style="padding-top:6px"><input type="checkbox" id="xCombine" ${src.set ? 'checked' : ''}> Combine into one video${src.set ? ' (whole set)' : ''} <span class="faint">(Real gameplay only)</span></label>` : ''}
        <label>Quick render</label><div class="row"><select class="inp" id="xRes"><option value="720">1280×720</option><option value="1080">1920×1080</option></select>
          <label class="chk"><input type="checkbox" id="xInputs" checked> show inputs</label></div>
      </div>
      <div class="hint faint" style="margin-top:8px">Videos are saved to <b>${esc(state.config.outputDir || 'Videos\\SlipVault')}</b></div>
      <div class="foot"><button class="ghost" data-close>Cancel</button><button class="primary" id="xGo">Export</button></div>`, (box, close) => {
      const fix = $('#xFix', box); if (fix) fix.onclick = (e) => { e.preventDefault(); close(); App.show('settings'); };
      $('#xGo', box).onclick = async () => {
        const method = box.querySelector('input[name=xm]:checked').value;
        lastMethod = method; localStorage.setItem('sv.exportMethod', method);
        const name = $('#xName', box).value.trim() || defName;
        const combine = multi && $('#xCombine', box) && $('#xCombine', box).checked;
        const res = +$('#xRes', box).value, inputs = $('#xInputs', box).checked;
        close();
        if (method === 'dolphin') {
          if (readiness().length) { App.toast('Finish setup in Settings first: ' + esc(readiness().join(', ')), true); App.show('settings'); return; }
          let jobs;
          if (src.clip) jobs = [{ name, title: name, segments: [{ path: src.clip.row.e.path, startFrame: Math.max(-123, Math.round(src.clip.start)), endFrame: Math.round(src.clip.end) }] }];
          else if (combine) jobs = [{ name, title: name, segments: games.map((g) => ({ path: g.e.path })) }];
          else jobs = games.map((g) => ({ name: games.length === 1 ? name : gameName(g), title: gameName(g), segments: [{ path: g.e.path }] }));
          try { await App.api('/api/export', { body: { jobs } }); App.toast(`Queued ${jobs.length} export${jobs.length > 1 ? 's' : ''}. <a href="#" onclick="App.show('exports');return false">View queue</a>`); pollSoon(); }
          catch (e) { App.toast(esc(e.message), true); }
        } else {
          const items = src.clip ? [{ path: src.clip.row.e.path, start: src.clip.start, end: src.clip.end, name }]
            : games.map((g) => ({ path: g.e.path, start: -123, end: null, name: games.length === 1 ? name : gameName(g) }));
          for (const it of items) local.push(Object.assign(it, { id: 'q' + Math.random().toString(36).slice(2, 8), status: 'queued', progress: 0, res, inputs, message: '' }));
          App.show('exports'); runLocal();
        }
      };
    });
  }

  // ---------- quick render
  let localRunning = false, cancelLocal = null;
  async function runLocal() {
    if (localRunning) return; localRunning = true;
    try {
      let job;
      while ((job = local.find((j) => j.status === 'queued'))) {
        job.status = 'running'; render();
        try { await quickRender(job); if (job.status === 'running') job.status = 'done'; }
        catch (e) { job.status = 'error'; job.message = e.message; }
        render();
      }
    } finally { localRunning = false; }
  }
  function pickMime() {
    const c = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    return c.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
  }
  async function quickRender(job) {
    const r = await App.api('/api/file?path=' + encodeURIComponent(job.path), { raw: true });
    if (!r.ok) throw new Error('Could not read replay');
    const game = SLP.parse(await r.arrayBuffer(), { items: true });
    const an = SLP.analyze(game);
    const H = job.res, W = Math.round(H * 16 / 9);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    // quick renders follow the viewer's "3D models" setting
    const mode3d = !!JSON.parse(localStorage.getItem('sv.viewerOpts') || '{}').mode3d && (await Viewer3D.available()).ok;
    const rd = new Viewer.Renderer(canvas, game, an, { inputs: job.inputs, follow: true, labels: false, watermark: true, mode3d });
    try {
      if (mode3d && rd.enable3d(() => {})) { job.message = 'Loading 3D models…'; renderProgress(job); await rd.ready3d(30000); job.message = ''; }
      await new Promise((res) => setTimeout(res, 400)); // let stock icons load before recording
      await record(job, game, canvas, rd, H);
    } finally { rd.disable3d(); }
  }
  async function record(job, game, canvas, rd, H) {
    // Chromium's MP4 recorder occasionally yields no data, so record MP4 and WebM side by side and keep whichever works.
    const mimes = [pickMime(), ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))].filter((m, i, a) => m && a.indexOf(m) === i);
    if (!mimes.length) throw new Error('This browser cannot record video');
    const stream = canvas.captureStream(60); const track = stream.getVideoTracks()[0];
    const recs = mimes.map((mime) => {
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: H >= 1080 ? 12e6 : 8e6 });
      rec.chunks = []; rec.bytes = 0; rec.mime = mime;
      rec.ondataavailable = (e) => { if (e.data.size) { rec.chunks.push(e.data); rec.bytes += e.data.size; } };
      return rec;
    });
    const startF = Math.max(0, Math.round(job.start) + FO), endF = Math.min(game.frameCount - 1, job.end == null ? game.frameCount - 1 : Math.round(job.end) + FO);
    let fi = startF; rd.updateCamera(fi, true); rd.draw(fi);
    recs.forEach((r) => r.start(1000));
    const t0 = performance.now();
    let cancelled = false; cancelLocal = () => { cancelled = true; };
    await new Promise((resolve) => {
      const tick = () => {
        if (cancelled) return resolve();
        const due = startF + Math.floor((performance.now() - t0) / (1000 / 60));
        if (due > fi) {
          const adv = due - fi; // stay in real time even if the browser drops frames
          for (let k = 0; k < adv && fi < endF; k++) { fi++; rd.updateCamera(fi, false, 1); }
          rd.draw(fi);
          job.progress = (fi - startF) / Math.max(1, endF - startF);
          if (fi % 30 === 0) renderProgress(job);
        }
        if (fi >= endF) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await Promise.all(recs.map((rec) => new Promise((res) => { rec.onstop = res; rec.stop(); })));
    track.stop();
    cancelLocal = null;
    if (cancelled) { job.status = 'cancelled'; return; }
    job.message = 'Saving…'; render();
    const secs = (endF - startF) / 60;
    const good = recs.find((r) => r.bytes > Math.max(20000, secs * 20000)) || recs.slice().sort((a, b) => b.bytes - a.bytes)[0];
    if (!good || good.bytes < 2000) throw new Error('Recording failed (no video data). Try again with the window visible.');
    const blob = new Blob(good.chunks, { type: good.mime });
    const ext = good.mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const out = await App.api(`/api/save-video?name=${encodeURIComponent(job.name)}&ext=${ext}`, { body: blob, headers: { 'Content-Type': 'application/octet-stream' } });
    job.output = out.path; job.progress = 1; job.message = 'Saved ' + App.baseName(out.path);
  }

  // ---------- exports view
  let serverJobs = [];
  let pollTimer = null;
  async function poll() {
    try { serverJobs = await App.api('/api/jobs'); } catch (e) { /* ignore */ }
    const active = serverJobs.filter((j) => j.status === 'queued' || j.status === 'running').length + local.filter((j) => j.status === 'queued' || j.status === 'running').length;
    const b = $('#jobBadge'); b.textContent = active; b.classList.toggle('hidden', !active);
    if (state.view === 'exports') render();
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, active || state.view === 'exports' ? 1500 : 10000);
  }
  function pollSoon() { clearTimeout(pollTimer); pollTimer = setTimeout(poll, 300); }

  function renderProgress(job) {
    const el = document.querySelector(`[data-job="${job.id}"] .prog i`); if (el) el.style.width = (job.progress * 100).toFixed(1) + '%';
  }
  function render() {
    const root = $('#exportsRoot');
    const ff = state.ffmpeg;
    const all = [...local.map((j) => Object.assign({ kind: 'quick' }, j)), ...serverJobs.map((j) => Object.assign({ kind: 'dolphin' }, j))].reverse();
    root.innerHTML = `<div class="toolbar"><h2 style="margin:0">Exports</h2><span style="flex:1"></span>
      <button class="btn" id="xOpen">📂 Open output folder</button><button class="ghost" id="xClear">Clear finished</button></div>
      <div class="card" style="margin-bottom:14px;font-size:13px">
        <div class="row"><span>ffmpeg: ${ff ? '<span class="ok">found ✓</span>' : '<span class="bad">not installed</span> — needed for real-gameplay MP4s. Install it from Settings.'}</span>
        <span class="muted" style="margin-left:auto">Tip: select several games in the Library (Ctrl/Shift-click) to batch-export, or export a whole set from the Sets tab.</span></div></div>
      ${all.length ? all.map((j) => `<div class="job" data-job="${j.id}">
        <div><b>${esc(j.title || j.name)}</b><div class="muted" style="font-size:12px;margin-top:3px">${j.kind === 'quick' ? 'Quick render' : 'Real gameplay (Dolphin)'}${j.segments && j.segments.length > 1 ? ' · ' + j.segments.length + ' games combined' : ''} · ${esc(j.message || '')}</div></div>
        <div><div class="prog"><i style="width:${(j.progress * 100).toFixed(1)}%"></i></div><div class="faint" style="font-size:11.5px;margin-top:4px">${Math.round(j.progress * 100)}%</div></div>
        <div class="row"><span class="status-pill ${j.status}">${j.status}</span>
          ${j.output ? `<button class="btn sm" data-reveal="${esc(j.output)}">Show</button>` : ''}
          ${(j.status === 'running' || j.status === 'queued') ? `<button class="ghost sm" data-cancel="${j.id}" data-kind="${j.kind}">Cancel</button>` : ''}</div>
      </div>`).join('') : '<div class="muted" style="padding:30px 4px">No exports yet. Use ⤓ MP4 on any game, set, highlight, or a clip from the Viewer.</div>'}`;
    $('#xOpen').onclick = () => App.api('/api/open-output', { body: {} }).catch((e) => App.toast(esc(e.message), true));
    $('#xClear').onclick = async () => { await App.api('/api/jobs/clear', { body: {} }); for (let i = local.length - 1; i >= 0; i--) if (!['queued', 'running'].includes(local[i].status)) local.splice(i, 1); poll(); };
    $$('[data-reveal]', root).forEach((b) => b.onclick = () => App.api('/api/reveal', { body: { path: b.dataset.reveal } }));
    $$('[data-cancel]', root).forEach((b) => b.onclick = async () => {
      if (b.dataset.kind === 'quick') { const j = local.find((x) => x.id === b.dataset.cancel); if (j.status === 'running' && cancelLocal) cancelLocal(); else j.status = 'cancelled'; render(); }
      else { await App.api('/api/jobs/cancel', { body: { id: b.dataset.cancel } }); poll(); }
    });
  }

  App.on((ev, v) => { if (ev === 'ready') poll(); if (ev === 'view' && v === 'exports') { render(); poll(); } });
  return { dialog, gameName };
})();
