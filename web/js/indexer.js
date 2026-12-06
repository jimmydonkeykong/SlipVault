/* Web Worker: fetches + parses replays and returns compact index entries. */
importScripts('melee.js', 'slp.js');
let TOKEN = '';
self.onmessage = async (ev) => {
  const msg = ev.data;
  if (msg.token) TOKEN = msg.token;
  if (!msg.file) return;
  const f = msg.file;
  try {
    const r = await fetch('/api/file?path=' + encodeURIComponent(f.path), { headers: { 'X-Token': TOKEN } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = await r.arrayBuffer();
    const game = SLP.parse(buf);
    const entry = SLP.summarize(game, f);
    self.postMessage({ entry });
  } catch (e) {
    self.postMessage({ entry: { v: SLP.INDEX_VERSION, path: f.path, size: f.size, mtime: f.mtime, start: f.mtime, error: String(e && e.message || e), players: [] } });
  }
};
