/* SLP replay parser + analysis. Implements the Project Slippi replay spec (SPEC.md).
   Works in the page and in Web Workers (needs melee.js loaded first). */
(function (root) {
  const Melee = root.Melee;
  const INDEX_VERSION = 6;
  const FRAME_OFFSET = 123; // frame -123 is index 0
  const PUNISH_RESET_FRAMES = 45;

  let sjis = null;
  try { sjis = new TextDecoder('shift-jis'); } catch (e) { sjis = null; }
  const utf8 = new TextDecoder('utf-8');

  function toHalfWidth(s) {
    let out = '';
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c >= 0xff01 && c <= 0xff5e) out += String.fromCodePoint(c - 0xfee0);
      else if (c === 0x3000) out += ' ';
      else out += ch;
    }
    return out;
  }
  function readStr(u8, start, maxLen, end) {
    let len = 0;
    while (len < maxLen && start + len < end && u8[start + len] !== 0) len++;
    if (!len) return '';
    const bytes = u8.subarray(start, start + len);
    const s = sjis ? sjis.decode(bytes) : String.fromCharCode.apply(null, bytes);
    return toHalfWidth(s).trim();
  }

  // ---------- UBJSON (metadata) ----------
  function ubRead(u8, dv, p, depth) {
    if (depth > 20) throw new Error('ubjson too deep');
    const t = String.fromCharCode(u8[p]);
    switch (t) {
      case 'Z': return [null, p + 1];
      case 'N': return [undefined, p + 1];
      case 'T': return [true, p + 1];
      case 'F': return [false, p + 1];
      case 'i': return [dv.getInt8(p + 1), p + 2];
      case 'U': return [u8[p + 1], p + 2];
      case 'I': return [dv.getInt16(p + 1), p + 3];
      case 'l': return [dv.getInt32(p + 1), p + 5];
      case 'L': return [dv.getInt32(p + 1) * 4294967296 + dv.getUint32(p + 5), p + 9];
      case 'd': return [dv.getFloat32(p + 1), p + 5];
      case 'D': return [dv.getFloat64(p + 1), p + 9];
      case 'C': return [String.fromCharCode(u8[p + 1]), p + 2];
      case 'S': case 'H': {
        const [len, q] = ubRead(u8, dv, p + 1, depth + 1);
        return [utf8.decode(u8.subarray(q, q + len)), q + len];
      }
      case '{': {
        const obj = {}; let q = p + 1;
        let count = -1, type = null;
        if (u8[q] === 0x24) { type = u8[q + 1]; q += 2; }
        if (u8[q] === 0x23) { const r = ubRead(u8, dv, q + 1, depth + 1); count = r[0]; q = r[1]; }
        let n = 0;
        while (q < u8.length) {
          if (count < 0 && u8[q] === 0x7d) { q++; break; }
          if (count >= 0 && n >= count) break;
          const [klen, k1] = ubRead(u8, dv, q, depth + 1);
          const key = utf8.decode(u8.subarray(k1, k1 + klen));
          q = k1 + klen;
          let val;
          if (type !== null) { const tmp = new Uint8Array(1); tmp[0] = type; [val, q] = ubTyped(u8, dv, q, type, depth); }
          else[val, q] = ubRead(u8, dv, q, depth + 1);
          obj[key] = val; n++;
        }
        return [obj, q];
      }
      case '[': {
        const arr = []; let q = p + 1;
        let count = -1, type = null;
        if (u8[q] === 0x24) { type = u8[q + 1]; q += 2; }
        if (u8[q] === 0x23) { const r = ubRead(u8, dv, q + 1, depth + 1); count = r[0]; q = r[1]; }
        if (type === 0x55 && count >= 0) return [u8.subarray(q, q + count), q + count];
        while (q < u8.length) {
          if (count < 0 && u8[q] === 0x5d) { q++; break; }
          if (count >= 0 && arr.length >= count) break;
          let v; if (type !== null) [v, q] = ubTyped(u8, dv, q, type, depth); else[v, q] = ubRead(u8, dv, q, depth + 1);
          arr.push(v);
        }
        return [arr, q];
      }
      default: throw new Error('bad ubjson type ' + t + ' at ' + p);
    }
  }
  function ubTyped(u8, dv, q, type, depth) {
    // read a value whose type marker was given by the container
    const buf = new Uint8Array(1); buf[0] = type;
    // emulate by temporarily reading with marker: easiest is to handle common types inline
    switch (String.fromCharCode(type)) {
      case 'U': return [u8[q], q + 1];
      case 'i': return [dv.getInt8(q), q + 1];
      case 'I': return [dv.getInt16(q), q + 2];
      case 'l': return [dv.getInt32(q), q + 4];
      case 'd': return [dv.getFloat32(q), q + 4];
      case 'D': return [dv.getFloat64(q), q + 8];
      default: {
        // container/string types: re-dispatch using the marker
        const fake = new Uint8Array(u8.length - q + 1); fake[0] = type; fake.set(u8.subarray(q), 1);
        const fdv = new DataView(fake.buffer);
        const [v, e] = ubRead(fake, fdv, 0, depth + 1);
        return [v, q + e - 1];
      }
    }
  }

  function makePlayerFrames(n, full) {
    const pf = {
      present: new Uint8Array(n),
      x: new Float32Array(n), y: new Float32Array(n), facing: new Int8Array(n),
      percent: new Float32Array(n), shield: new Float32Array(n), action: new Uint16Array(n),
      stocks: new Uint8Array(n), aframe: new Float32Array(n), airborne: new Uint8Array(n),
      lcancel: new Uint8Array(n), hurtbox: new Uint8Array(n), flags: new Uint32Array(n),
      hitstun: new Float32Array(n), hitlag: new Float32Array(n), lastAttack: new Uint8Array(n),
      lastHitBy: new Uint8Array(n), ichar: new Uint8Array(n), jumps: new Uint8Array(n), combo: new Uint8Array(n),
      joyX: new Float32Array(n), joyY: new Float32Array(n), cX: new Float32Array(n), cY: new Float32Array(n),
      trig: new Float32Array(n), buttons: new Uint16Array(n),
    };
    if (full) { // viewer only: speeds (replay v3.5.0+)
      pf.selfAirX = new Float32Array(n); pf.selfY = new Float32Array(n); pf.selfGroundX = new Float32Array(n);
      pf.kbX = new Float32Array(n); pf.kbY = new Float32Array(n);
    }
    return pf;
  }

  /**
   * Parse a .slp file.
   * opts.items: keep item/projectile data (viewer); opts.headerOnly: only game start + metadata
   */
  function parse(buffer, opts) {
    opts = opts || {};
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    if (u8.length < 16 || u8[0] !== 0x7b || u8[1] !== 0x55 || u8[2] !== 3 || u8[3] !== 0x72) throw new Error('Not a Slippi replay');
    const rawStart = 15;
    let rawLen = dv.getUint32(11);
    let complete = true;
    if (rawLen === 0 || rawStart + rawLen > u8.length) { complete = false; rawLen = u8.length - rawStart; }
    const rawEnd = rawStart + rawLen;

    // metadata
    let metadata = {};
    if (complete) {
      try {
        let p = rawEnd;
        // expect U 8 "metadata"
        if (u8[p] === 0x55) {
          const klen = u8[p + 1];
          const key = utf8.decode(u8.subarray(p + 2, p + 2 + klen));
          if (key === 'metadata') metadata = ubRead(u8, dv, p + 2 + klen, 0)[0] || {};
        }
      } catch (e) { metadata = {}; }
    }

    if (u8[rawStart] !== 0x35) throw new Error('Missing event payloads');
    const payloadSize = u8[rawStart + 1];
    const sizes = new Int32Array(256).fill(-1);
    for (let i = rawStart + 2; i < rawStart + 1 + payloadSize; i += 3) sizes[u8[i]] = dv.getUint16(i + 1);
    const eventsStart = rawStart + 1 + payloadSize;

    // ---- pass 1: find frame range & game start
    let maxFrame = -123, gameStartPos = -1;
    for (let p = eventsStart; p < rawEnd;) {
      const cmd = u8[p]; const sz = sizes[cmd];
      if (sz < 0 || p + sz + 1 > rawEnd) break;
      if (cmd === 0x36) gameStartPos = p;
      else if (cmd === 0x38 || cmd === 0x37) { const f = dv.getInt32(p + 1); if (f > maxFrame) maxFrame = f; }
      p += sz + 1;
    }
    if (gameStartPos < 0) throw new Error('No game start event');

    // ---- game start
    const gs = gameStartPos, gsSize = sizes[0x36] + 1;
    const has = (off, len) => off + (len || 1) <= gsSize;
    const version = [u8[gs + 1], u8[gs + 2], u8[gs + 3]].join('.');
    const settings = {
      version,
      isTeams: u8[gs + 0xd] !== 0,
      stageId: dv.getUint16(gs + 0x13),
      timerSeconds: dv.getUint32(gs + 0x15),
      itemSpawn: dv.getInt8(gs + 0x10),
      isPAL: has(0x1a1) ? u8[gs + 0x1a1] === 1 : false,
      frozenPS: has(0x1a2) ? u8[gs + 0x1a2] === 1 : false,
      majorScene: has(0x1a4) ? u8[gs + 0x1a4] : 0,
      sessionId: has(0x2be, 51) ? readStr(u8, gs + 0x2be, 51, gs + gsSize) : '',
      gameNumber: has(0x2f1, 4) ? dv.getUint32(gs + 0x2f1) : 0,
      tiebreaker: has(0x2f5, 4) ? dv.getUint32(gs + 0x2f5) : 0,
      players: [],
    };
    for (let i = 0; i < 4; i++) {
      const b = gs + 0x65 + 0x24 * i;
      const type = u8[b + 1];
      if (type === 3) continue;
      const pl = {
        index: i, port: i + 1, charId: u8[b], type, startStocks: u8[b + 2], costume: u8[b + 3],
        teamShade: u8[b + 7], teamId: u8[b + 9], cpuLevel: u8[b + 0xa],
        nametag: has(0x161 + 0x10 * i, 16) ? readStr(u8, gs + 0x161 + 0x10 * i, 16, gs + gsSize) : '',
        displayName: has(0x1a5 + 0x1f * i, 31) ? readStr(u8, gs + 0x1a5 + 0x1f * i, 31, gs + gsSize) : '',
        connectCode: has(0x221 + 0xa * i, 10) ? readStr(u8, gs + 0x221 + 0xa * i, 10, gs + gsSize) : '',
        uid: has(0x249 + 0x1d * i, 29) ? readStr(u8, gs + 0x249 + 0x1d * i, 29, gs + gsSize) : '',
      };
      // fall back to metadata names
      const mp = metadata.players && metadata.players[i];
      if (mp && mp.names) {
        if (!pl.displayName && mp.names.netplay) pl.displayName = String(mp.names.netplay);
        if (!pl.connectCode && mp.names.code) pl.connectCode = String(mp.names.code);
      }
      settings.players.push(pl);
    }

    const game = { settings, metadata, complete, gameEnd: null, lastFrame: maxFrame, frameCount: 0, players: {}, items: null, fod: [], stadium: [], rollbacks: 0 };
    if (opts.headerOnly) return game;

    const n = Math.max(1, maxFrame + FRAME_OFFSET + 1);
    game.frameCount = n;
    for (const pl of settings.players) {
      game.players[pl.index] = { leader: makePlayerFrames(n, !!opts.items), follower: pl.charId === 14 ? makePlayerFrames(n, !!opts.items) : null };
    }
    const items = opts.items ? new Array(n) : null;
    game.items = items;
    const fullItems = !!opts.items;
    let lastItemFrame = -999;

    // ---- pass 2: events
    let prevFrame = -1000;
    for (let p = eventsStart; p < rawEnd;) {
      const cmd = u8[p]; const sz = sizes[cmd];
      if (sz < 0 || p + sz + 1 > rawEnd) break;
      const end = p + sz + 1;
      switch (cmd) {
        case 0x37: { // pre-frame
          const fi = dv.getInt32(p + 1) + FRAME_OFFSET; if (fi < 0 || fi >= n) break;
          const pp = game.players[u8[p + 5]]; if (!pp) break;
          const pf = u8[p + 6] ? pp.follower : pp.leader; if (!pf) break;
          pf.joyX[fi] = dv.getFloat32(p + 0x19); pf.joyY[fi] = dv.getFloat32(p + 0x1d);
          pf.cX[fi] = dv.getFloat32(p + 0x21); pf.cY[fi] = dv.getFloat32(p + 0x25);
          pf.trig[fi] = dv.getFloat32(p + 0x29); pf.buttons[fi] = dv.getUint16(p + 0x31);
          break;
        }
        case 0x38: { // post-frame
          const f = dv.getInt32(p + 1); const fi = f + FRAME_OFFSET; if (fi < 0 || fi >= n) break;
          if (f < prevFrame && u8[p + 5] === settings.players[0].index && !u8[p + 6]) game.rollbacks++;
          prevFrame = f;
          const pp = game.players[u8[p + 5]]; if (!pp) break;
          const pf = u8[p + 6] ? pp.follower : pp.leader; if (!pf) break;
          pf.present[fi] = 1;
          pf.ichar[fi] = u8[p + 7];
          pf.action[fi] = dv.getUint16(p + 8);
          pf.x[fi] = dv.getFloat32(p + 0xa); pf.y[fi] = dv.getFloat32(p + 0xe);
          pf.facing[fi] = dv.getFloat32(p + 0x12) < 0 ? -1 : 1;
          pf.percent[fi] = dv.getFloat32(p + 0x16);
          pf.shield[fi] = dv.getFloat32(p + 0x1a);
          pf.lastAttack[fi] = u8[p + 0x1e];
          pf.combo[fi] = u8[p + 0x1f];
          pf.lastHitBy[fi] = u8[p + 0x20];
          pf.stocks[fi] = u8[p + 0x21];
          if (sz >= 0x25) pf.aframe[fi] = dv.getFloat32(p + 0x22);
          if (sz >= 0x2f) {
            pf.flags[fi] = (u8[p + 0x27] | (u8[p + 0x28] << 8) | (u8[p + 0x29] << 16) | (u8[p + 0x2a] << 24)) >>> 0;
            pf.hitstun[fi] = dv.getFloat32(p + 0x2b);
            pf.airborne[fi] = u8[p + 0x2f];
          }
          if (sz >= 0x34) { pf.jumps[fi] = u8[p + 0x32]; pf.lcancel[fi] = u8[p + 0x33]; }
          if (sz >= 0x34 + 1) pf.hurtbox[fi] = u8[p + 0x34];
          if (pf.kbX && sz >= 0x48) {
            pf.selfAirX[fi] = dv.getFloat32(p + 0x35); pf.selfY[fi] = dv.getFloat32(p + 0x39);
            pf.kbX[fi] = dv.getFloat32(p + 0x3d); pf.kbY[fi] = dv.getFloat32(p + 0x41);
            pf.selfGroundX[fi] = dv.getFloat32(p + 0x45);
          }
          if (sz >= 0x4c) pf.hitlag[fi] = dv.getFloat32(p + 0x49);
          break;
        }
        case 0x3b: { // item
          if (!items) break;
          const fi = dv.getInt32(p + 1) + FRAME_OFFSET; if (fi < 0 || fi >= n) break;
          if (fi !== lastItemFrame) { items[fi] = []; lastItemFrame = fi; }
          items[fi].push({
            type: dv.getUint16(p + 5), state: u8[p + 7], facing: dv.getFloat32(p + 8),
            x: dv.getFloat32(p + 0x14), y: dv.getFloat32(p + 0x18), spawnId: dv.getUint32(p + 0x22),
            owner: sz >= 0x2a ? dv.getInt8(p + 0x2a) : -1,
          });
          break;
        }
        case 0x39: { // game end
          game.gameEnd = {
            method: u8[p + 1],
            lrasInitiator: sz >= 2 ? dv.getInt8(p + 2) : -1,
            placements: sz >= 6 ? [dv.getInt8(p + 3), dv.getInt8(p + 4), dv.getInt8(p + 5), dv.getInt8(p + 6)] : null,
          };
          break;
        }
        case 0x3f: if (fullItems) game.fod.push({ frame: dv.getInt32(p + 1), platform: u8[p + 5], height: dv.getFloat32(p + 6) }); break;
        case 0x41: if (fullItems) game.stadium.push({ frame: dv.getInt32(p + 1), event: dv.getUint16(p + 5), type: dv.getUint16(p + 7) }); break;
      }
      p = end;
    }
    // fill gaps (frames missing due to rollback oddities) by carrying forward
    for (const idx in game.players) {
      for (const pf of [game.players[idx].leader, game.players[idx].follower]) {
        if (!pf) continue;
        for (let i = 1; i < n; i++) {
          if (!pf.present[i] && pf.present[i - 1] && i < n - 1) {
            for (const k in pf) if (k !== 'present') pf[k][i] = pf[k][i - 1];
          }
        }
      }
    }
    // resolve characters (Zelda/Sheik transformations, etc.)
    for (const pl of settings.players) {
      const pf = game.players[pl.index].leader;
      const counts = {};
      for (let i = 0; i < n; i++) if (pf.present[i]) counts[pf.ichar[i]] = (counts[pf.ichar[i]] || 0) + 1;
      let best = -1, bestN = -1;
      for (const k in counts) if (counts[k] > bestN) { bestN = counts[k]; best = +k; }
      pl.startCharId = pl.charId;
      if (best >= 0 && Melee.INTERNAL_TO_EXTERNAL[best] !== undefined) pl.charId = Melee.INTERNAL_TO_EXTERNAL[best];
    }
    return game;
  }

  // ---------- analysis ----------
  function emptyStats() {
    return {
      kills: 0, deaths: 0, sds: 0, damage: 0, conversions: 0, neutralWins: 0, counterHits: 0, trades: 0,
      killPercents: [], deathPercents: [], lcSuccess: 0, lcFail: 0, techs: 0, missedTechs: 0, ledgegrabs: 0,
      rolls: 0, spotdodges: 0, airdodges: 0, wavedashes: 0, wavelands: 0, dashdances: 0, grabs: 0, grabHits: 0,
      inputs: 0, ipm: 0, killMoves: {}, openers: {}, bestPunish: 0, zeroToDeaths: 0, firstBlood: false,
      stageControl: 0, endStocks: 0, endPercent: 0, shieldFrames: 0, airFrames: 0,
    };
  }

  function stickRegion(x, y) {
    const t = 0.2875;
    const cx = x > t ? 2 : x < -t ? 0 : 1, cy = y > t ? 2 : y < -t ? 0 : 1;
    return cy * 3 + cx;
  }

  // ---- controller detection
  // A GameCube controller's analog sticks wander over hundreds of positions and step through
  // neighbouring values (+/-1 unit) as they move. A box (B0XX, Frame1, ...) only produces a
  // handful of fixed coordinates that jump straight to their target. An Orca-style hybrid has an
  // analog left stick but a button C-stick.
  function stickTracker() { return { px: 0, py: 0, nz: 0, jit: 0, all: new Set() }; }
  function stickTrack(t, fx, fy) {
    const x = Math.round(fx * 80), y = Math.round(fy * 80);
    if (x !== t.px || y !== t.py) {
      if ((x || y) && (t.px || t.py) && Math.abs(x - t.px) + Math.abs(y - t.py) === 1) t.jit++;
    }
    if (x || y) { t.nz++; t.all.add(x * 1000 + y); }
    t.px = x; t.py = y;
  }
  /** 'analog' | 'digital' | null (not enough use to tell) */
  function stickKind(t, minFrames, digMax, anaMin) {
    if (t.nz < minFrames) return null;
    const n = t.all.size, jit = t.jit / t.nz;
    if (n >= anaMin && (jit >= 0.005 || n >= anaMin * 2)) return 'analog';
    if (n <= digMax && jit < 0.01) return n >= 4 || minFrames < 100 ? 'digital' : null; // 1-3 positions: barely playing
    return null;
  }
  function controllerOf(L, C) {
    const l = stickKind(L, 200, 40, 60), c = stickKind(C, 40, 12, 25);
    let t = null;
    if (l === 'digital') t = 'box';
    else if (l === 'analog') t = c === 'digital' ? 'orca' : c === 'analog' ? 'gcc' : 'analog';
    const m = (s) => [s.all.size, Math.round(s.jit / Math.max(1, s.nz) * 1000), s.nz];
    return { t, L: m(L), C: m(C) };
  }

  function analyze(game) {
    const pls = game.settings.players;
    const n = game.frameCount;
    const stats = {};
    const stockEvents = [];
    for (const pl of pls) {
      const s = stats[pl.index] = emptyStats();
      const pf = game.players[pl.index].leader;
      let prevA = -1; const hist = [];
      let prevStocks = pl.startStocks, lastAlive = 0, lastPercent = 0;
      let prevBtn = 0, prevJoy = 4, prevC = 4, prevTrig = false, gameFrames = 0;
      const tL = stickTracker(), tC = stickTracker();
      for (let fi = 0; fi < n; fi++) {
        if (!pf.present[fi]) continue;
        const a = pf.action[fi];
        if (a !== prevA) {
          if (a === 252) s.ledgegrabs++;
          else if (a === 233 || a === 234) s.rolls++;
          else if (a === 235) s.spotdodges++;
          else if (a === 236) s.airdodges++;
          else if (a >= 199 && a <= 204) s.techs++;
          else if (a === 183 || a === 191) s.missedTechs++;
          else if (a === 212 || a === 214) s.grabs++;
          else if (a === 213 || a === 215) s.grabHits++;
          else if (a === 43) {
            const h1 = hist[hist.length - 1], h2 = hist[hist.length - 2], h3 = hist[hist.length - 3];
            if (h1 === 236) { if (h2 === 24 || ((h2 === 25 || h2 === 26) && h3 === 24)) s.wavedashes++; else s.wavelands++; }
          } else if (a === 20 && hist[hist.length - 1] === 18 && hist[hist.length - 2] === 20) s.dashdances++;
          if (a >= 70 && a <= 74) {
            const lc = pf.lcancel[fi] || (fi + 1 < n ? pf.lcancel[fi + 1] : 0);
            if (lc === 1) s.lcSuccess++; else if (lc === 2) s.lcFail++;
          }
          hist.push(a); if (hist.length > 4) hist.shift();
          prevA = a;
        }
        if (a > 10) { lastAlive = pf.percent[fi]; }
        lastPercent = pf.percent[fi];
        const st = pf.stocks[fi];
        if (st < prevStocks) {
          stockEvents.push({ idx: pl.index, frame: fi - FRAME_OFFSET, percent: lastAlive, stocksLeft: st, killer: -1 });
          s.deaths++; s.deathPercents.push(Math.round(lastAlive));
        }
        prevStocks = st;
        if (fi >= FRAME_OFFSET) {
          gameFrames++;
          const btn = pf.buttons[fi] & 0x0f70;
          const rising = btn & ~prevBtn;
          if (rising) { let r = rising; while (r) { s.inputs += r & 1; r >>>= 1; } }
          prevBtn = btn;
          const jr = stickRegion(pf.joyX[fi], pf.joyY[fi]); if (jr !== prevJoy && jr !== 4) s.inputs++; prevJoy = jr;
          const cr = stickRegion(pf.cX[fi], pf.cY[fi]); if (cr !== prevC && cr !== 4) s.inputs++; prevC = cr;
          const tr = pf.trig[fi] > 0.3; if (tr && !prevTrig) s.inputs++; prevTrig = tr;
          stickTrack(tL, pf.joyX[fi], pf.joyY[fi]); stickTrack(tC, pf.cX[fi], pf.cY[fi]);
          if (a >= 178 && a <= 182) s.shieldFrames++;
          if (pf.airborne[fi]) s.airFrames++;
        }
      }
      s.ipm = gameFrames ? Math.round(s.inputs / (gameFrames / 3600)) : 0;
      s.endStocks = prevStocks;
      s.endPercent = Math.round(lastPercent);
      s.gameFrames = gameFrames;
      s.ctl = controllerOf(tL, tC);
    }

    // ---- conversions
    const conversions = [];
    const twoP = pls.length === 2;
    for (const def of pls) {
      const pf = game.players[def.index].leader;
      let cur = null, prevPercent = 0, prevStocks = def.startStocks;
      for (let fi = 0; fi < n; fi++) {
        if (!pf.present[fi]) continue;
        const a = pf.action[fi];
        const percent = pf.percent[fi];
        const st = pf.stocks[fi];
        const punished = Melee.A.isDamaged(a) || Melee.A.isGrabbed(a) || Melee.A.isCommandGrabbed(a);
        if (punished && !cur) {
          let atk = -1;
          if (twoP) atk = pls.find((p) => p.index !== def.index).index;
          else { const lh = pf.lastHitBy[fi]; if (lh < 4 && lh !== def.index && game.players[lh]) atk = lh; }
          if (atk >= 0) {
            cur = { attacker: atk, defender: def.index, startFrame: fi - FRAME_OFFSET, endFrame: null, startPercent: prevPercent, endPercent: percent, moves: [], didKill: false, resetCounter: 0, openingType: 'unknown' };
            conversions.push(cur);
          }
        }
        if (cur) {
          const dmg = percent - prevPercent;
          if (dmg > 0) {
            const apf = game.players[cur.attacker].leader;
            cur.moves.push({ frame: fi - FRAME_OFFSET, moveId: apf.lastAttack[fi], damage: dmg });
          }
          if (percent > 0) cur.endPercent = percent;
          if (punished) cur.resetCounter = 0;
          else if ((cur.resetCounter === 0 && Melee.A.isInControl(a)) || cur.resetCounter > 0) cur.resetCounter++;
          let done = false;
          if (st < prevStocks) { cur.didKill = true; cur.endPercent = Math.max(cur.endPercent, prevPercent); done = true; }
          else if (cur.resetCounter > PUNISH_RESET_FRAMES) done = true;
          if (done) { cur.endFrame = fi - FRAME_OFFSET; delete cur.resetCounter; cur = null; }
        }
        prevPercent = percent; prevStocks = st;
      }
      if (cur) { cur.endFrame = game.lastFrame; delete cur.resetCounter; }
    }
    conversions.sort((a, b) => a.startFrame - b.startFrame);
    // opening types
    for (const c of conversions) {
      const others = conversions.filter((o) => o !== c && o.attacker === c.defender && o.startFrame <= c.startFrame && (o.endFrame === null || o.endFrame >= c.startFrame));
      if (others.some((o) => o.startFrame === c.startFrame)) c.openingType = 'trade';
      else if (others.length) c.openingType = 'counter-attack';
      else c.openingType = 'neutral-win';
      c.damage = c.moves.reduce((t, m) => t + m.damage, 0);
    }
    // credit kills
    for (const ev of stockEvents) {
      const c = conversions.find((c) => c.defender === ev.idx && c.didKill && c.endFrame === ev.frame);
      if (c) ev.killer = c.attacker;
      else stats[ev.idx].sds++;
    }
    let firstKill = stockEvents.find((e) => e.killer >= 0);
    if (firstKill) stats[firstKill.killer].firstBlood = true;
    for (const c of conversions) {
      const s = stats[c.attacker]; if (!s) continue;
      s.conversions++;
      s.damage += c.damage;
      if (c.openingType === 'neutral-win') s.neutralWins++;
      else if (c.openingType === 'counter-attack') s.counterHits++;
      else if (c.openingType === 'trade') s.trades++;
      if (c.damage > s.bestPunish) s.bestPunish = Math.round(c.damage);
      if (c.moves.length) { const o = c.moves[0].moveId; s.openers[o] = (s.openers[o] || 0) + 1; }
      if (c.didKill) {
        s.kills++;
        s.killPercents.push(Math.round(c.endPercent));
        if (c.moves.length) { const k = c.moves[c.moves.length - 1].moveId; s.killMoves[k] = (s.killMoves[k] || 0) + 1; }
        if (c.startPercent < 1) s.zeroToDeaths++;
      }
    }
    // stage control (1v1)
    if (twoP) {
      const [p0, p1] = pls; const a = game.players[p0.index].leader, b = game.players[p1.index].leader;
      let c0 = 0, tot = 0;
      for (let fi = FRAME_OFFSET; fi < n; fi++) {
        if (!a.present[fi] || !b.present[fi] || a.action[fi] <= 12 || b.action[fi] <= 12) continue;
        tot++; if (Math.abs(a.x[fi]) < Math.abs(b.x[fi])) c0++;
      }
      if (tot) { stats[p0.index].stageControl = c0 / tot; stats[p1.index].stageControl = 1 - c0 / tot; }
    }

    // ---- winner
    let winner = -1;
    const ge = game.gameEnd;
    if (ge && ge.placements && ge.placements.some((p) => p >= 0) && ge.method !== 7) {
      const w = pls.find((p) => ge.placements[p.index] === 0);
      if (w && pls.filter((p) => ge.placements[p.index] === 0).length === 1) winner = w.index;
    }
    if (winner < 0 && ge && ge.method === 7 && ge.lrasInitiator >= 0 && twoP) {
      winner = pls.find((p) => p.index !== ge.lrasInitiator).index;
    }
    if (winner < 0 && twoP && (!ge || ge.method === 1 || ge.method === 2 || ge.method === 3)) {
      const [p0, p1] = pls; const s0 = stats[p0.index], s1 = stats[p1.index];
      if (s0.endStocks !== s1.endStocks) winner = s0.endStocks > s1.endStocks ? p0.index : p1.index;
      else if (ge && s0.endPercent !== s1.endPercent) winner = s0.endPercent < s1.endPercent ? p0.index : p1.index;
    }

    // ---- fun flags
    const flags = {};
    if (twoP && winner >= 0) {
      const loser = pls.find((p) => p.index !== winner).index;
      let ws = pls.find((p) => p.index === winner).startStocks, ls = pls.find((p) => p.index === loser).startStocks, minDiff = 0;
      for (const ev of stockEvents) {
        if (ev.idx === winner) ws--; else ls--;
        minDiff = Math.min(minDiff, ws - ls);
      }
      flags.comeback = minDiff <= -2;
      flags.lastStock = stats[winner].endStocks === 1 && stats[loser].deaths === pls.find((p) => p.index === loser).startStocks;
      flags.fourStock = stats[winner].deaths === 0 && stats[loser].endStocks === 0;
    }

    return { stats, conversions, stockEvents, winner, flags };
  }

  function modeOf(game) {
    const sid = game.settings.sessionId || '';
    const m = /^mode\.([a-z]+)/.exec(sid);
    if (m) return m[1];
    if (game.settings.majorScene === 8) return 'online';
    const po = game.metadata && game.metadata.playedOn;
    if (po === 'network') return 'netplay';
    if (po === 'nintendont') return 'console';
    return 'local';
  }

  function startTime(game, fileName, mtime) {
    if (game.metadata && game.metadata.startAt) { const d = Date.parse(game.metadata.startAt); if (!isNaN(d)) return d; }
    const m = /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(fileName || '');
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    return mtime || 0;
  }

  /** Build a compact library index entry from a parsed game. */
  function summarize(game, file) {
    const an = analyze(game);
    const lastFrame = game.lastFrame;
    const players = game.settings.players.map((pl) => {
      const s = an.stats[pl.index];
      return {
        idx: pl.index, port: pl.port, char: pl.charId, costume: pl.costume, type: pl.type, team: pl.teamId,
        name: pl.displayName || '', code: pl.connectCode || '', tag: pl.nametag || '', startStocks: pl.startStocks,
        s,
      };
    });
    const highlights = an.conversions
      .filter((c) => c.damage >= 40 || (c.didKill && c.moves.length >= 3))
      .map((c) => ({ a: c.attacker, d: c.defender, f0: c.startFrame, f1: c.endFrame, dmg: Math.round(c.damage), hits: c.moves.length, kill: c.didKill, p0: Math.round(c.startPercent) }))
      .sort((x, y) => (y.dmg + (y.kill ? 30 : 0)) - (x.dmg + (x.kill ? 30 : 0)))
      .slice(0, 4);
    return {
      v: INDEX_VERSION,
      path: file.path, size: file.size, mtime: file.mtime,
      start: startTime(game, file.path.split(/[\\/]/).pop(), file.mtime),
      frames: lastFrame + FRAME_OFFSET, lastFrame,
      stage: game.settings.stageId, teams: game.settings.isTeams, pal: game.settings.isPAL,
      mode: modeOf(game), session: game.settings.sessionId, gameNo: game.settings.gameNumber, tiebreak: game.settings.tiebreaker,
      playedOn: (game.metadata && game.metadata.playedOn) || '', console: (game.metadata && game.metadata.consoleNick) || '',
      end: game.gameEnd ? game.gameEnd.method : -1, lras: game.gameEnd ? game.gameEnd.lrasInitiator : -1,
      complete: game.complete, version: game.settings.version,
      winner: an.winner, flags: an.flags, players, highlights,
    };
  }

  const CONTROLLERS = {
    gcc: { short: 'GCC', label: 'GameCube', name: 'GameCube controller', why: 'analog left stick and C-stick' },
    box: { short: 'Box', label: 'Box / digital', name: 'Box / digital (B0XX, Frame1…)', why: 'only a few fixed left-stick values (could also be a keyboard)' },
    orca: { short: 'Orca', label: 'Orca / hybrid', name: 'Orca-style hybrid', why: 'analog left stick, button C-stick' },
    analog: { short: 'GCC/Orca', label: 'unsure', name: 'GameCube controller or Orca', why: 'analog left stick; too little C-stick use to tell' },
  };
  /** Controller info for a player's stats ({ t, short, name, why, L, C }) or null if unknown. */
  function controller(s) {
    const c = s && s.ctl; if (!c || !c.t || !CONTROLLERS[c.t]) return null;
    return Object.assign({ t: c.t, L: c.L, C: c.C }, CONTROLLERS[c.t]);
  }

  root.SLP = { parse, analyze, summarize, modeOf, controller, CONTROLLERS, INDEX_VERSION, FRAME_OFFSET };
})(typeof self !== 'undefined' ? self : this);
