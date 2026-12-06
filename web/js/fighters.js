/* Articulated 2D fighter figures for the replay viewer.
   Everything is drawn procedurally (no game assets): a small skeleton is posed from the
   action state + its frame counter, then dressed with per-character proportions and features. */
const Fighters = (() => {
  const TAU = Math.PI * 2;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp01 = (t) => Math.max(0, Math.min(1, t));
  const ease = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
  const off = (p, ...terms) => { let x = p[0], y = p[1]; for (let k = 0; k < terms.length; k += 2) { x += terms[k][0] * terms[k + 1]; y += terms[k][1] * terms[k + 1]; } return [x, y]; };
  const rotv = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c]; };
  const perp = (v) => [v[1], -v[0]]; // "up" vector -> "forward" vector
  const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
  const norm = (v) => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };

  function rgbOf(col) {
    if (!col) return null;
    if (col[0] === '#') { const n = parseInt(col.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
    const m = col.match(/rgb\((\d+),(\d+),(\d+)\)/); return m ? [+m[1], +m[2], +m[3]] : null;
  }
  function shade(col, amt) {
    const c = rgbOf(col); if (!c) return col;
    const k = (v) => Math.max(0, Math.min(255, v + amt));
    return `rgb(${k(c[0])},${k(c[1])},${k(c[2])})`;
  }
  function whiten(col, t) {
    const c = rgbOf(col); if (!c) return col;
    return `rgb(${c.map((v) => Math.round(v + (255 - v) * t)).join(',')})`;
  }

  // ---------------------------------------------------------------- body plans (fractions of height)
  const BUILDS = {
    human: { leg: .46, torso: .29, neck: .02, headR: .1, ua: .17, fa: .16, lw: .08, aw: .066, tw: .19, hw: .15 },
    slim: { leg: .49, torso: .28, neck: .03, headR: .093, ua: .17, fa: .16, lw: .066, aw: .056, tw: .16, hw: .13 },
    heavy: { leg: .35, torso: .37, neck: 0, headR: .11, ua: .2, fa: .19, lw: .13, aw: .11, tw: .34, hw: .3 },
    chunky: { leg: .34, torso: .29, neck: 0, headR: .15, ua: .14, fa: .13, lw: .1, aw: .085, tw: .28, hw: .26 },
    kid: { leg: .35, torso: .26, neck: 0, headR: .16, ua: .14, fa: .13, lw: .085, aw: .07, tw: .22, hw: .2 },
    critter: { leg: .2, torso: .26, neck: 0, headR: .24, ua: .13, fa: .1, lw: .1, aw: .085, tw: .34, hw: .34 },
    ball: { leg: .1, torso: 0, neck: 0, headR: .45, ua: .19, fa: .05, lw: .17, aw: .11, tw: 0, hw: 0, ball: true },
    gnw: { leg: .44, torso: .3, neck: .03, headR: .12, ua: .17, fa: .16, lw: .05, aw: .045, tw: .14, hw: .12 },
  };

  // ---------------------------------------------------------------- looks (default costume colors + features)
  const SKIN = '#f0c49a';
  const LOOKS = {
    0: { b: 'human', body: '#2f47b0', legs: '#2f47b0', arms: '#2f47b0', hands: '#e8c547', feet: '#e8c547', head: '#c8352f', skin: '#e2a878', visor: '#1b1d27', belt: '#e8c547', f: ['helmet', 'belt'] },
    1: { b: 'heavy', ua: .24, fa: .23, headR: .14, lean: .22, body: '#7a4a22', legs: '#7a4a22', arms: '#7a4a22', hands: '#d9a066', feet: '#d9a066', head: '#7a4a22', skin: '#d9a066', tie: '#d6332a', f: ['muzzle', 'tie'], tint: 'tie' },
    2: { b: 'slim', body: '#4f6d3d', legs: '#e3e3ea', arms: '#e3e3ea', hands: '#e3e3ea', feet: '#c8352f', head: '#d8873a', skin: '#f3e3c8', tail: '#d8873a', f: ['snout', 'ears', 'tail'] },
    3: { b: 'gnw', body: '#141414', legs: '#141414', arms: '#141414', hands: '#141414', feet: '#141414', head: '#141414', ol: '#cfd4dc', f: ['gnw'] },
    4: { b: 'ball', head: '#f4a6c6', hands: '#f4a6c6', feet: '#d4243c', legs: '#d4243c', f: ['kirby'], tint: 'head' },
    5: { b: 'heavy', body: '#4f8a2f', legs: '#4f8a2f', arms: '#4f8a2f', hands: '#4f8a2f', feet: '#e8c56a', head: '#4f8a2f', skin: '#e8c56a', belly: '#e8c56a', hair: '#e85a20', shell: '#2f6b2f', f: ['shell', 'bowser', 'belly'] },
    6: { b: 'human', body: '#3e9a3e', legs: '#e9e3cf', arms: '#3e9a3e', hands: '#8a5a2b', feet: '#6b4423', head: SKIN, hair: '#e8c35a', hat: '#3e9a3e', blade: '#d9e2ef', hilt: '#6a3fb0', shield: '#3a5aa8', f: ['linkHat', 'sword', 'shieldBack'] },
    7: { b: 'chunky', leg: .41, body: '#2fa84f', legs: '#2b3a8c', arms: '#2fa84f', hands: '#f2f2f2', feet: '#7a4a22', head: SKIN, cap: '#2fa84f', bib: '#2b3a8c', hair: '#4a2f1a', f: ['cap', 'mustache', 'bib'] },
    8: { b: 'chunky', body: '#d8322f', legs: '#2b4fb8', arms: '#d8322f', hands: '#f2f2f2', feet: '#7a4a22', head: SKIN, cap: '#d8322f', bib: '#2b4fb8', hair: '#4a2f1a', f: ['cap', 'mustache', 'bib'] },
    9: { b: 'slim', body: '#2c3f8f', legs: '#2c3f8f', arms: '#2c3f8f', hands: '#7a5a3a', feet: '#3a3a5a', head: SKIN, hair: '#3a5fd0', cape: '#1e2a66', gold: '#e8c547', blade: '#e8eef7', hilt: '#c8a040', f: ['cape', 'hairM', 'tiara', 'sword'] },
    10: { b: 'slim', leg: .5, body: '#d4cbe0', legs: '#d4cbe0', arms: '#d4cbe0', hands: '#d4cbe0', feet: '#d4cbe0', head: '#d4cbe0', belly: '#9a6fc0', tail: '#9a6fc0', f: ['mewtwo', 'belly'] },
    11: { b: 'kid', body: '#f0d050', legs: '#3a55a8', arms: SKIN, hands: SKIN, feet: '#d83030', head: SKIN, cap: '#d83030', stripes: '#3a64c0', hair: '#2a1a12', f: ['cap', 'stripes', 'hairBack'], tint: 'cap' },
    12: { b: 'slim', body: '#f07fb5', legs: '#f07fb5', arms: '#ffffff', hands: '#ffffff', feet: '#f07fb5', head: '#f6d6c0', dress: '#f07fb5', hair: '#f2d060', gold: '#f5c518', f: ['dress', 'longHair', 'crown'], tint: 'dress' },
    13: { b: 'critter', body: '#f2cc1f', legs: '#f2cc1f', arms: '#f2cc1f', hands: '#f2cc1f', feet: '#f2cc1f', head: '#f2cc1f', f: ['pika', 'boltTail'], tint: 'none' },
    14: { b: 'kid', body: '#6a5fd6', legs: '#e8e8f0', arms: '#6a5fd6', hands: '#e04060', feet: '#7a4a22', head: '#6a5fd6', skin: '#f3c8a0', f: ['hood', 'hammer'] },
    15: { b: 'ball', head: '#f6a8cf', hands: '#f6a8cf', feet: '#f6a8cf', legs: '#f6a8cf', f: ['puff'], tint: 'none' },
    16: { b: 'human', tw: .23, body: '#e2701e', legs: '#e2701e', arms: '#e2701e', hands: '#c83a2a', feet: '#c83a2a', head: '#c83a2a', visor: '#4ae04a', f: ['helmetS', 'cannon', 'pauldrons'] },
    17: { b: 'human', lean: .22, body: '#55c04a', legs: '#55c04a', arms: '#55c04a', hands: '#55c04a', feet: '#e07a20', head: '#55c04a', belly: '#f5f5f5', saddle: '#d6332a', tail: '#55c04a', f: ['yoshi', 'belly', 'saddle', 'tail'], tint: 'head' },
    18: { b: 'slim', body: '#ece3ef', legs: '#ece3ef', arms: '#ece3ef', hands: '#f2f2f2', feet: '#8a5aa8', head: '#f6d6c0', dress: '#ece3ef', sash: '#8a5aa8', hair: '#7a4a2a', gold: '#e8c547', f: ['dress', 'longHair', 'tiara'], tint: 'sash' },
    19: { b: 'slim', body: '#3c4f98', legs: '#3c4f98', arms: '#3c4f98', hands: '#e5e0d2', feet: '#e5e0d2', head: '#e5e0d2', hair: '#e8c35a', f: ['sheik', 'belt'], belt: '#e5e0d2' },
    20: { b: 'slim', body: '#a53a2e', legs: '#e3e3ea', arms: '#3f6fd8', hands: '#e3e3ea', feet: '#c8352f', head: '#3f6fd8', beak: '#f2b632', tail: '#3f6fd8', f: ['beak', 'tail'], tint: 'body' },
    21: { b: 'kid', body: '#5ab84a', legs: '#e9e3cf', arms: '#5ab84a', hands: '#8a5a2b', feet: '#6b4423', head: SKIN, hair: '#e8c35a', hat: '#5ab84a', blade: '#d9e2ef', hilt: '#6a3fb0', shield: '#8a5a2b', f: ['linkHat', 'sword', 'shieldBack'] },
    22: { b: 'chunky', body: '#f2f2f2', legs: '#2b3550', arms: '#f2f2f2', hands: '#f2f2f2', feet: '#3a2a1a', head: SKIN, hair: '#5a3418', f: ['hairDome', 'mustache', 'mirror'], tint: 'legs' },
    23: { b: 'human', body: '#2c4a9a', legs: '#3a3a50', arms: '#2c4a9a', hands: '#7a5a3a', feet: '#5a3a2a', head: SKIN, hair: '#c83030', cape: '#e3dccb', blade: '#e8eef7', hilt: '#c8a040', f: ['cape', 'hairR', 'sword'] },
    24: { b: 'critter', headR: .27, body: '#f5d94a', legs: '#f5d94a', arms: '#f5d94a', hands: '#f5d94a', feet: '#f5d94a', head: '#f5d94a', f: ['pichu', 'boltTail'], tint: 'none' },
    25: { b: 'heavy', ua: .21, leg: .4, body: '#3a3040', legs: '#2a2430', arms: '#3a3040', hands: '#5a4a3a', feet: '#2a2430', head: '#8a7350', hair: '#c84a2a', cape: '#2a1e38', belt: '#c8a040', f: ['cape', 'hairG', 'belt', 'pauldrons'] },
  };
  const DEFAULT_LOOK = { b: 'human', body: '#9aa3b2', legs: '#7d8594', arms: '#9aa3b2', hands: '#c9ced8', feet: '#5c6370', head: '#c9ced8', f: [] };

  // ---------------------------------------------------------------- costume colors from the stock icon
  const tintCache = new Map();
  function dominant(img) {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 24, 24);
      const d = g.getImageData(0, 0, 24, 24).data; const buckets = new Map();
      for (let k = 0; k < d.length; k += 4) {
        const r = d[k], gg = d[k + 1], b = d[k + 2], a = d[k + 3];
        if (a < 200) continue;
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        if (mx < 45 || mx - mn < 40) continue; // skip dark / grey pixels
        const key = (r >> 5) * 64 + (gg >> 5) * 8 + (b >> 5);
        const e = buckets.get(key) || [0, 0, 0, 0]; e[0] += r; e[1] += gg; e[2] += b; e[3]++; buckets.set(key, e);
      }
      let best = null; for (const e of buckets.values()) if (!best || e[3] > best[3]) best = e;
      if (!best || best[3] < 6) return null;
      return [best[0] / best[3], best[1] / best[3], best[2] / best[3]];
    } catch (e) { return null; }
  }
  function costumeLook(charId, costume, follower) {
    const base = Object.assign({}, LOOKS[charId] || DEFAULT_LOOK);
    if (charId === 14 && follower) Object.assign(base, { body: '#f06aa8', arms: '#f06aa8', head: '#f06aa8', hands: '#6a5fd6' });
    if (!costume || base.tint === 'none' || follower || typeof App === 'undefined') return base;
    const key = charId + ':' + costume;
    if (!tintCache.has(key)) {
      const i0 = App.stockImg(charId, 0), i1 = App.stockImg(charId, costume);
      if (!i0 || !i1) return base; // icons still loading
      const c0 = dominant(i0), c1 = dominant(i1);
      let col = null;
      if (c0 && c1 && Math.hypot(c0[0] - c1[0], c0[1] - c1[1], c0[2] - c1[2]) > 55) {
        col = '#' + c1.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
      }
      tintCache.set(key, col);
    }
    const col = tintCache.get(key);
    if (col) {
      const role = base.tint || 'body', old = base[role];
      for (const k of Object.keys(base)) if (base[k] === old && typeof old === 'string' && old[0] === '#') base[k] = col;
    }
    return base;
  }

  // ---------------------------------------------------------------- poses
  // Limb angles are radians from straight down, positive = toward the facing direction.
  // Knees bend with negative values, elbows with positive. rot = whole-body rotation (CCW).
  const BASE = { lean: .04, head: 0, tF: .12, kF: -.12, tB: -.1, kB: -.1, aF: .2, eF: .3, aB: -.15, eB: .3, rot: 0 };
  const CROUCH = { tF: 1.15, kF: -1.75, tB: .95, kB: -1.75, lean: .35, aF: .5, eF: .6, aB: .3, eB: .6 };
  const TUCK = { tF: 1.6, kF: -2.4, tB: 1.4, kB: -2.4, aF: 1.4, eF: 1.6, aB: 1.2, eB: 1.6, lean: .6 };
  const P = (...o) => Object.assign({}, BASE, ...o);
  const pos = (k) => Math.max(0, k);

  // 0 at rest -> slight wind-up (negative) -> 1 fully extended -> eases back
  function strike(fr, w, a, end) {
    if (fr < w) return -0.35 * ease(fr / w);
    if (fr < w + a) return lerp(-0.35, 1, ease((fr - w) / a));
    if (fr < w + a + 3) return 1;
    return lerp(1, 0.12, ease((fr - w - a - 3) / Math.max(1, end - w - a - 3)));
  }

  function pose(a, fr, c) {
    const fc = c.fc;
    if (a <= 14) { const b = Math.sin(fc * .07) * .05; return P({ aF: .2 + b, aB: -.15 - b, head: b * .5 }); }
    if (a >= 15 && a <= 17) {
      const sp = a - 14, ph = fc * (.1 + sp * .05), s = Math.sin(ph), co = Math.cos(ph);
      return P({ lean: .06 * sp, tF: s * (.25 + .12 * sp), kF: -.15 - .45 * pos(co), tB: -s * (.25 + .12 * sp), kB: -.15 - .45 * pos(-co), aF: -s * .35, aB: s * .35 });
    }
    if (a >= 20 && a <= 22) {
      const ph = a === 20 ? fr * .3 : fc * .33, s = Math.sin(ph), co = Math.cos(ph);
      return P({ lean: .42, head: -.2, tF: .25 + s * .95, kF: -.35 - 1.1 * pos(co), tB: .25 - s * .95, kB: -.35 - 1.1 * pos(-co), aF: -s + .2, eF: 1.4, aB: s + .2, eB: 1.4 });
    }
    if (a === 18) return P({ lean: -.05, aF: .8, aB: .6 });
    if (a === 19 || a === 23) return P({ lean: -.35, head: .2, tF: .75, kF: -.1, tB: -.25, kB: -.7, aF: -.5, eF: .4, aB: -.7, eB: .4 });
    if (a === 24 || a === 42 || a === 43 || (a >= 70 && a <= 74)) return P(CROUCH);
    if (a >= 39 && a <= 41) return P({ tF: 1.5, kF: -2.3, tB: 1.3, kB: -2.3, lean: .55, head: -.35, aF: .8, eF: .7, aB: .6, eB: .7 });
    if (a === 25 || a === 26) {
      const t = ease(fr / 10);
      return P({ tF: lerp(.3, .8, t), kF: lerp(-.3, -1.3, t), tB: lerp(-.1, .3, t), kB: lerp(-.2, -1.1, t), aF: lerp(.5, 2.4, t), eF: .3, aB: lerp(.3, 2, t), eB: .3, lean: -.05 });
    }
    if (a === 27 || a === 28) return P(TUCK, { lean: .3, rot: (a === 27 ? -1 : 1) * TAU * ease(fr / 22) });
    if (a >= 29 && a <= 34) return P({ tF: .3, kF: -.55, tB: -.12, kB: -.35, aF: 1.25, eF: .4, aB: 1, eB: .5, lean: .02 });
    if (a >= 35 && a <= 37) return P({ tF: .15, kF: -.25, tB: -.1, kB: -.2, aF: 2.8, eF: .1, aB: 2.6, eB: .1, head: -.4, lean: -.1, dim: true });
    if (a === 38 || (a >= 239 && a <= 243)) {
      const s = Math.sin(fc * .35), co = Math.cos(fc * .35);
      return P({ aF: 2.2 + s * .7, eF: .5, aB: 1.5 + co * .7, eB: .6, tF: .6 + co * .4, kF: -.6, tB: -.5 + s * .4, kB: -.4, head: -.3, rot: Math.sin(fc * .12) * .35, lean: -.2 });
    }
    if (a >= 44 && a <= 46) {
      const k = strike(fr, 2, 3, 18), back = a === 45;
      const arm = { a: lerp(.3, 1.55, k), e: lerp(1.5, 0, pos(k)) };
      return P({ lean: .18 + .1 * k, tF: .45, kF: -.45, tB: -.35, kB: -.2 }, back ? { aB: arm.a, eB: arm.e, aF: .25, eF: .5, hit: 'hB' } : { aF: arm.a, eF: arm.e, aB: -.2, eB: .4, hit: 'hF' });
    }
    if (a >= 47 && a <= 49) {
      const s = Math.sin(fc * 1.3);
      return P({ lean: .2, aF: 1.45 + s * .25, eF: .2 + pos(s) * .8, aB: 1.45 - s * .25, eB: .2 + pos(-s) * .8, tF: .45, kF: -.45, tB: -.35, kB: -.2, hit: 'hF' });
    }
    if (a === 50) { const k = strike(fr, 5, 6, 35); return P({ lean: .45, tF: lerp(.3, 1.35, k), kF: lerp(-1, -.05, k), tB: -.55, kB: -.4, aF: -.4, eF: .5, aB: -.6, eB: .5, hit: 'fF' }); }
    if (a >= 51 && a <= 55) {
      const k = strike(fr, 4, 4, 26), ang = [.45, .25, 0, -.2, -.4][a - 51];
      return P({ lean: -.18 * k, tF: lerp(.2, 1.5 + ang, k), kF: lerp(-1.3, 0, pos(k)), tB: -.15, kB: -.15, aF: .6, eF: .6, aB: -.4, eB: .5, hit: 'fF' });
    }
    if (a === 56) { const k = strike(fr, 4, 6, 28); return P({ lean: -.1 * k, aF: lerp(.6, 3.3, k), eF: lerp(.8, 0, pos(k)), aB: -.2, tF: .3, kF: -.3, tB: -.25, kB: -.15, hit: 'hF' }); }
    if (a === 57) { const k = strike(fr, 4, 4, 24); return P(CROUCH, { lean: .45, tF: lerp(1.2, 1.55, k), kF: lerp(-1.8, -.05, pos(k)), tB: 1.4, kB: -2.4, hit: 'fF' }); }
    if (a >= 58 && a <= 62) {
      const k = strike(fr, 9, 5, 40), ang = [.35, .18, 0, -.18, -.35][a - 58];
      return P({ lean: lerp(-.25, .45, pos(k)), aF: lerp(-.9, 1.6 + ang, k), eF: lerp(1.2, 0, pos(k)), aB: lerp(-1.1, 1.4 + ang, k), eB: lerp(1.2, .1, pos(k)), tF: .75, kF: -.65, tB: -.5, kB: -.2, hit: 'hF' });
    }
    if (a === 63) {
      const k = pos(strike(fr, 8, 7, 42));
      return P({ lean: lerp(.3, -.15, k), aF: lerp(.6, 3.1, k), eF: lerp(1, 0, k), aB: lerp(.4, 2.9, k), eB: lerp(1, 0, k), tF: lerp(.9, .15, k), kF: lerp(-1.5, -.1, k), tB: lerp(.7, -.1, k), kB: lerp(-1.5, -.1, k), hit: 'hF' });
    }
    if (a === 64) { const k = strike(fr, 6, 6, 45); return P({ lean: .3, tF: lerp(1, 1.45, k), kF: lerp(-1.6, -.1, pos(k)), tB: lerp(.8, -1.25, k), kB: lerp(-1.6, -.1, pos(k)), aF: 1.6, eF: .4, aB: 1.3, eB: .4, hit: 'fF' }); }
    if (a === 65) {
      const k = strike(fr, 3, 4, 30);
      return P({ lean: .05, aF: lerp(1, 1.85, k), eF: lerp(.8, 0, pos(k)), aB: lerp(.8, 1.6, k), eB: lerp(.8, 0, pos(k)), tF: lerp(.8, 1, k), kF: lerp(-1.4, 0, pos(k)), tB: lerp(.2, -.8, k), kB: lerp(-1, 0, pos(k)), hit: 'fF' });
    }
    if (a === 66) { const k = strike(fr, 5, 7, 35); return P({ lean: lerp(-.25, .35, pos(k)), aF: lerp(2.7, .7, k), eF: .1, aB: lerp(2.3, .9, k), eB: .3, tF: .8, kF: -1.4, tB: .5, kB: -1.3, hit: 'hF' }); }
    if (a === 67) { const k = strike(fr, 4, 6, 30); return P({ lean: .4, head: .15, tB: lerp(.2, -1.65, k), kB: lerp(-1.3, 0, pos(k)), tF: .9, kF: -1.5, aF: 1.2, eF: .5, aB: .4, eB: .6, hit: 'fB' }); }
    if (a === 68) { const k = strike(fr, 4, 6, 30); return P({ lean: -.35, head: -.3, tF: lerp(.4, 2.9, k), kF: lerp(-1.2, 0, pos(k)), tB: .2, kB: -.8, aF: .8, eF: .4, aB: .6, eB: .4, hit: 'fF' }); }
    if (a === 69) {
      const k = pos(strike(fr, 6, 6, 35));
      return P({ lean: lerp(.1, -.05, k), tF: lerp(.9, .12, k), kF: lerp(-1.5, 0, k), tB: lerp(.7, -.12, k), kB: lerp(-1.5, 0, k), aF: 2.3, eF: .2, aB: 2.1, eB: .2, hit: 'fF' });
    }
    if (a >= 75 && a <= 86) { const t = ease(fr / 8); return P({ lean: -.5 * t, head: -.45 * t, aF: lerp(.3, 1.4, t), eF: .4, aB: lerp(.2, 1.1, t), eB: .3, tF: .45, kF: -.4, tB: -.25, kB: -.2 }); }
    if (a === 91) return P({ aF: 2.1, eF: .3, aB: 1.0, eB: .3, tF: .9, kF: -.5, tB: -.6, kB: -.4, head: -.2, rot: -fc * .45 });
    if (a >= 87 && a <= 90) return P({ aF: 2.7, eF: .2, aB: 2.4, eB: .3, tF: -.35, kF: -.3, tB: -.6, kB: -.2, head: .1, launched: true });
    if (a >= 178 && a <= 182) return P({ lean: .25, tF: .55, kF: -.85, tB: .35, kB: -.85, aF: .95, eF: 1.7, aB: .75, eB: 1.7, head: -.1 });
    if (a >= 183 && a <= 198) {
      const base = a <= 190 ? Math.PI / 2 : -Math.PI / 2;
      if (a === 186 || a === 194) { const t = ease(fr / 25); return P(CROUCH, { rot: base * (1 - t), lying: 1 - t }); }
      if (a === 187 || a === 195) { const s = fc * .5; return P({ rot: base * .9, lying: 1, tF: 1.6 + Math.sin(s) * .8, kF: 0, tB: -1.2 + Math.cos(s) * .8, kB: 0, aF: 2, aB: 1.6, hit: 'fF' }); }
      if (a === 188 || a === 189 || a === 196 || a === 197) return P(TUCK, { rot: (a === 188 || a === 196 ? -1 : 1) * TAU * ease(fr / 30) });
      return P({ rot: base, lying: 1, tF: .25, kF: -.15, tB: -.05, kB: -.1, aF: .4, eF: .1, aB: .2, eB: .1 });
    }
    if (a === 199 || a === 202 || a === 203 || a === 204) return P(CROUCH);
    if (a === 200 || a === 201) return P(TUCK, { rot: (a === 200 ? -1 : 1) * TAU * ease(fr / 28) });
    if (a >= 205 && a <= 211) { const s = Math.sin(fc * .15); return P({ lean: -.1 + s * .15, head: -.3 + s * .2, aF: .3, aB: .2, dizzy: true }); }
    if (a === 212 || a === 214) {
      const k = strike(fr, 5, 3, 30);
      return P({ lean: .3, aF: lerp(.4, 1.55, k), eF: lerp(1.2, 0, pos(k)), aB: lerp(.3, 1.45, k), eB: lerp(1.2, .1, pos(k)), tF: .55, kF: -.55, tB: -.35, kB: -.2, hit: 'hF', grab: true });
    }
    if (a === 213 || a === 215 || a === 216 || a === 218) return P({ lean: .2, aF: 1.3, eF: .45, aB: 1.15, eB: .45, tF: .45, kF: -.45, tB: -.3, kB: -.2 });
    if (a === 217) { const k = Math.sin(clamp01(fr / 10) * Math.PI); return P({ lean: .2, aF: 1.3 + k * .4, eF: .45 - k * .4, aB: 1.15, eB: .45, tF: .45, kF: -.45, tB: -.3, kB: -.2, hit: 'hF' }); }
    if (a === 219) { const k = strike(fr, 8, 5, 35); return P({ lean: lerp(-.1, .45, pos(k)), aF: lerp(.8, 1.6, k), eF: 0, aB: lerp(.6, 1.5, k), eB: 0, tF: .7, kF: -.5, tB: -.5, kB: -.2 }); }
    if (a === 220) { const k = pos(strike(fr, 8, 8, 40)); return P({ lean: lerp(.2, -.5, k), aF: lerp(1.2, -1.4, k), eF: .2, aB: lerp(1, -1.2, k), eB: .2, tF: .3, kF: -.3, tB: -.6, kB: -.3, rot: -.3 * k }); }
    if (a === 221) { const k = strike(fr, 8, 6, 40); return P({ lean: -.15, aF: lerp(1, 3, k), eF: 0, aB: lerp(.8, 2.9, k), eB: 0, tF: .2, kF: -.3, tB: -.2, kB: -.2 }); }
    if (a === 222) { const k = strike(fr, 8, 6, 40); return P(CROUCH, { lean: lerp(.2, .6, pos(k)), aF: lerp(1.6, .5, k), eF: .2, aB: lerp(1.4, .4, k), eB: .2 }); }
    if (a >= 223 && a <= 232) return P({ lean: -.25, head: -.35, aF: 1.9, eF: .4, aB: 1.5, eB: .4, tF: .2, kF: -.3, tB: -.2, kB: -.2 });
    if (a === 233 || a === 234) return P(TUCK, { rot: (a === 233 ? -1 : 1) * TAU * ease(fr / 30) });
    if (a === 235) { const t = Math.sin(clamp01(fr / 22) * Math.PI); return P(CROUCH, { lean: lerp(.1, -.3, t), head: -.2 * t }); }
    if (a === 236) return P(TUCK, { lean: .2 });
    if (a === 244) return P({ tF: .4, kF: -.8, tB: .1, kB: -.6, aF: 1.4, eF: .3, aB: 1.1, eB: .3 });
    if (a === 245 || a === 246) {
      const s = fc * .35;
      return P({ lean: .35 + Math.sin(fc * .1) * .1, aF: 2 + Math.sin(s) * 1.3, eF: .2, aB: 2 + Math.cos(s) * 1.3, eB: .2, tF: .25, kF: -.2, tB: -.35, kB: -.2 });
    }
    if (a >= 247 && a <= 251) return P({ aF: 2.4, aB: 2.2, lean: -.3, tF: .4, kF: -.6, tB: .2, kB: -.5 });
    if (a === 252 || a === 253) return P({ lean: -.05, head: .2, aF: 3.05, eF: 0, aB: 2.95, eB: 0, tF: .1, kF: -.15, tB: -.05, kB: -.1, hang: true });
    if (a === 254 || a === 255) { const t = ease(fr / (a === 254 ? 50 : 30)); return P(CROUCH, { lean: lerp(.6, .1, t), aF: lerp(2.6, .3, t), aB: lerp(2.4, .2, t) }); }
    if (a === 256 || a === 257) { const k = pos(strike(fr, 18, 6, 50)); return P({ lean: .2, tF: lerp(.4, 1.5, k), kF: lerp(-1.2, 0, k), tB: -.3, kB: -.3, aF: .5, aB: -.4, hit: 'fF' }); }
    if (a === 258 || a === 259) return P(TUCK, { rot: -TAU * ease(fr / 35) });
    if (a >= 260 && a <= 263) return P({ tF: .8, kF: -1.3, tB: .4, kB: -1, aF: 2.6, aB: 2.3, lean: -.05 });
    if (a === 264 || a === 265) { const s = Math.sin(fc * .3); return P({ aF: 2.9 + s * .3, eF: .3, aB: 2.4 - s * .3, eB: .4, lean: -.1 }); }
    // character-specific specials and item actions: rising = recovery pose, otherwise a "cast" pose
    if (c.vy > 1.2) return P({ lean: -.1, aF: 2.9, eF: 0, aB: 2.7, eB: .1, tF: -.1, kF: -.4, tB: -.3, kB: -.3, special: true, hit: 'hF' });
    const pulse = Math.sin(fr * .5) * .08;
    return P({ lean: .15, aF: 1.5 + pulse, eF: .15, aB: 1.25, eB: .4, tF: c.air ? .7 : .45, kF: c.air ? -1.1 : -.5, tB: c.air ? .3 : -.35, kB: c.air ? -.9 : -.2, special: true, hit: 'hF' });
  }
  const isAttack = (a) => (a >= 44 && a <= 69) || a >= 341 || (a >= 212 && a <= 222) || a === 187 || a === 195 || a === 256 || a === 257;

  // ---------------------------------------------------------------- skeleton
  const KEYS = ['lean', 'head', 'tF', 'kF', 'tB', 'kB', 'aF', 'eF', 'aB', 'eB', 'rot', 'lying'];
  function blend(prev, next, t) {
    const out = Object.assign({}, next);
    for (const k of KEYS) {
      let a = prev[k] || 0, b = next[k] || 0;
      if (k === 'rot') { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; out[k] = a + d * t; } else out[k] = lerp(a, b, t);
    }
    return out;
  }

  function skeleton(B, h, p, air) {
    const s = (v) => v * h;
    const leg = s(B.leg), th = leg * .52, sh = leg * .48;
    const v = (ang, len) => [Math.sin(ang) * len, -Math.cos(ang) * len];
    const ext = (t, k) => th * Math.cos(t) + sh * Math.cos(t + k);
    let hipY = p.hang ? leg * .98 : Math.max(ext(p.tF, p.kF), ext(p.tB, p.kB), leg * .25);
    const J = {};
    J.hip = [0, hipY];
    const d = [Math.sin(p.lean), Math.cos(p.lean)];
    J.chest = off(J.hip, d, s(B.torso));
    const hl = p.lean + p.head, hd = [Math.sin(hl), Math.cos(hl)], hr = s(B.headR);
    const capR = s((B.tw + B.hw) / 4); // torso capsule radius: keep the head clear of wide torsos
    J.head = B.ball ? off(J.hip, d, hr * .92) : off(J.chest, d, s(B.neck), hd, hr * .85 + capR * .45);
    const shoulder = B.ball ? off(J.head, d, -hr * .15) : off(J.chest, d, -s(.035));
    J.shF = off(shoulder, [1, 0], s(.015)); J.shB = off(shoulder, [1, 0], -s(.015));
    if (B.ball) { J.shF = off(J.head, d, -hr * .3, [1, 0], hr * .62); J.shB = off(J.head, d, -hr * .25, [1, 0], -hr * .62); }
    const ua = s(B.ua), fa = s(B.fa);
    J.elF = off(J.shF, v(p.aF + p.lean, ua), 1); J.hF = off(J.elF, v(p.aF + p.lean + p.eF, fa), 1);
    J.elB = off(J.shB, v(p.aB + p.lean, ua), 1); J.hB = off(J.elB, v(p.aB + p.lean + p.eB, fa), 1);
    const hipF = B.ball ? off(J.hip, [1, 0], hr * .3) : J.hip, hipB = B.ball ? off(J.hip, [1, 0], -hr * .3) : J.hip;
    J.knF = off(hipF, v(p.tF, th), 1); J.fF = off(J.knF, v(p.tF + p.kF, sh), 1);
    J.knB = off(hipB, v(p.tB, th), 1); J.fB = off(J.knB, v(p.tB + p.kB, sh), 1);
    J.hipF = hipF; J.hipB = hipB;
    // whole-body rotation about the body's middle
    const piv = mix(J.hip, J.head, .5);
    const names = ['hip', 'chest', 'head', 'shF', 'shB', 'elF', 'hF', 'elB', 'hB', 'knF', 'fF', 'knB', 'fB', 'hipF', 'hipB'];
    if (p.rot) for (const n of names) J[n] = off(piv, rotv([J[n][0] - piv[0], J[n][1] - piv[1]], p.rot), 1);
    J.d = rotv(d, p.rot || 0); J.hd = rotv(hd, p.rot || 0); J.fwd = rotv([1, 0], p.rot || 0); J.hr = hr;
    // keep grounded bodies on the ground (rolls, lying down, getups)
    let minY = Infinity; for (const n of names) minY = Math.min(minY, J[n][1]);
    minY = Math.min(minY, J.head[1] - hr);
    let lift = 0;
    if (!air && minY < 0) lift = -minY;
    if (p.lying && !air) lift = lerp(lift, -minY + s(B.lw) * .5, p.lying);
    if (lift) for (const n of names) J[n] = [J[n][0], J[n][1] + lift];
    return J;
  }

  // ---------------------------------------------------------------- dressing: build draw ops
  // op = { t: 'seg'|'circ'|'ell'|'poly'|'path', ... , col, no (no outline) }
  function dress(L, B, h, J, p, c) {
    const back = [], mid = [], front = [];
    const s = (v) => v * h, r = J.hr, H = J.head, U = J.hd, F = perp(U), D = J.d, T = perp(D);
    const lw = s(L.lw || B.lw), aw = s(L.aw || B.aw);
    const dk = (col) => shade(col, -38);
    const seg = (arr, a, b, w, col, no) => arr.push({ t: 'seg', a, b, w, col, no });
    const circ = (arr, p0, rr, col, no) => arr.push({ t: 'circ', c: p0, r: rr, col, no });
    const ell = (arr, p0, rx, ry, ax, col, no) => arr.push({ t: 'ell', c: p0, rx, ry, ax, col, no });
    const poly = (arr, pts, col, no) => arr.push({ t: 'poly', pts, col, no });
    const path = (arr, pts, w, col, no) => arr.push({ t: 'path', pts, w, col, no });
    const has = (k) => L.f.includes(k);
    const drawn = isAttack(c.a) || p.special;
    const sway = Math.sin(c.fc * .12) * s(.03);
    const tw = s(L.tw || B.tw), hw = s(B.hw);

    // ---- back layer
    if (B.ball) seg(back, J.shB, J.hB, aw * 1.2, dk(L.hands));
    else { seg(back, J.shB, J.elB, aw, dk(L.arms)); seg(back, J.elB, J.hB, aw * .92, dk(L.arms)); circ(back, J.hB, aw * .72, dk(L.hands)); }
    seg(back, J.hipB, J.knB, lw, dk(L.legs)); seg(back, J.knB, J.fB, lw * .92, dk(L.legs)); seg(back, J.fB, off(J.fB, J.fwd, s(.06)), lw * 1.05, dk(L.feet));
    const drag = Math.max(-1.5, Math.min(1.5, c.mvx * .5)), liftC = Math.max(-1, Math.min(1.5, -c.mvy * .5));
    if (has('cape')) {
      const a0 = off(J.chest, T, -tw * .2, D, -s(.02)), a1 = off(J.chest, T, -tw * .65, D, -s(.05));
      const tip = off(J.hip, T, -s(.16) - drag * s(.12), D, -s(.3) + liftC * s(.15) + sway);
      const tip2 = off(J.hip, T, -s(.05) - drag * s(.08), D, -s(.34) + liftC * s(.1));
      poly(back, [a0, a1, tip, tip2], L.cape);
    }
    if (has('longHair')) poly(back, [off(H, F, .4 * r, U, .85 * r), off(H, F, -.6 * r, U, .95 * r), off(H, F, -1.05 * r, U, -.3 * r), off(J.chest, T, -tw * .75, D, -s(.13)), off(J.chest, T, -tw * .1, D, -s(.03))], L.hair);
    if (has('sheik')) path(back, [off(H, F, -.6 * r, U, .1 * r), off(H, F, -1.15 * r, U, -.8 * r), off(H, F, -1.05 * r, U, -1.7 * r)], r * .28, L.hair);
    if (has('tail') || has('mewtwo')) {
      const b0 = off(J.hip, T, -hw * .45, D, s(.02));
      if (has('mewtwo')) path(back, [b0, off(b0, T, -s(.22), D, -s(.08)), off(b0, T, -s(.42), D, s(.05) + sway), off(b0, T, -s(.46), D, s(.28) + sway)], s(.06), L.tail);
      else if (c.charId === 17) path(back, [b0, off(b0, T, -s(.14), D, -s(.04)), off(b0, T, -s(.24), D, -s(.02) + sway * .5)], s(.1), L.tail);
      else if (c.charId === 20) poly(back, [off(b0, D, s(.04)), off(b0, T, -s(.2), D, s(.05) + sway), off(b0, T, -s(.16), D, -s(.06) + sway), off(b0, D, -s(.04))], L.tail);
      else {
        const t1 = off(b0, T, -s(.2) - drag * s(.05), D, -s(.02) + sway), t2 = off(b0, T, -s(.36) - drag * s(.08), D, s(.12) + sway * 1.5);
        path(back, [b0, t1, t2], s(.11), L.tail); circ(back, t2, s(.06), L.skin || '#fff');
      }
    }
    if (has('boltTail')) {
      const b0 = off(J.hip, T, -hw * .4, D, s(.05));
      poly(back, [b0, off(b0, T, -s(.12), D, s(.12)), off(b0, T, -s(.06), D, s(.2)), off(b0, T, -s(.28), D, s(.34) + sway), off(b0, T, -s(.18), D, s(.44) + sway), off(b0, T, -s(.5), D, s(.62) + sway), off(b0, T, -s(.3), D, s(.34) + sway), off(b0, T, -s(.38), D, s(.26)), off(b0, T, -s(.12), D, s(.06))], L.body);
    }
    if (has('shieldBack')) ell(back, off(J.chest, T, -tw * .75, D, -s(.1)), s(.1), s(.14), Math.atan2(T[1], T[0]), L.shield);
    if (has('sword') && !drawn) seg(back, off(J.hip, T, -tw * .4, D, s(.04)), off(J.hip, T, -tw * 1.6, D, -s(.16)), s(.035), '#4a3a2a');

    // ---- body layer
    seg(mid, J.hipF, J.knF, lw, L.legs); seg(mid, J.knF, J.fF, lw * .92, L.legs); seg(mid, J.fF, off(J.fF, J.fwd, s(.06)), lw * 1.05, L.feet);
    if (B.ball) {
      circ(mid, H, r, L.head);
    } else {
      seg(mid, J.hip, J.chest, (tw + hw) / 2, L.body);
      circ(mid, J.hip, hw * .52, L.legs);
      if (has('shell')) {
        const m = mix(J.hip, J.chest, .55), sc0 = off(m, T, -tw * .55);
        ell(mid, sc0, s(.2), s(.25), Math.atan2(D[1], D[0]), L.shell);
        for (const k of [-.5, 0, .5]) { const bp = off(sc0, D, s(.2) * k, T, -s(.17)); poly(mid, [off(bp, D, s(.04)), off(bp, T, -s(.07)), off(bp, D, -s(.04))], '#f2f2f2'); }
      }
      if (has('belly')) ell(mid, off(mix(J.hip, J.chest, .45), T, tw * .3), tw * .38, s(B.torso) * .42, Math.atan2(D[1], D[0]), L.belly, true);
      if (has('bib')) { seg(mid, off(J.hip, D, s(.02)), off(J.hip, D, s(B.torso) * .55), tw * .8, L.bib, true); }
      if (has('stripes')) for (const k of [.35, .65]) seg(mid, off(mix(J.hip, J.chest, k), T, -tw * .45), off(mix(J.hip, J.chest, k), T, tw * .45), s(.03), L.stripes, true);
      if (has('belt')) seg(mid, off(J.hip, D, s(.05), T, -tw * .5), off(J.hip, D, s(.05), T, tw * .5), s(.03), L.belt, true);
      if (has('tie')) poly(mid, [off(J.chest, T, tw * .12, D, s(.02)), off(J.chest, T, tw * .42, D, -s(.16)), off(J.chest, T, tw * .1, D, -s(.2))], L.tie);
      if (has('saddle')) ell(mid, off(mix(J.hip, J.chest, .6), T, -tw * .5), s(.08), s(.06), Math.atan2(T[1], T[0]), L.saddle);
      if (has('dress')) {
        const legLen = s(B.leg), spread = s(.19) + Math.min(1, Math.abs(p.tF - p.tB) / 1.6) * s(.07);
        const hc = off(J.hip, D, -legLen * .72);
        poly(mid, [off(J.hip, D, s(.07), T, -hw * .6), off(J.hip, D, s(.07), T, hw * .6), off(hc, T, spread), off(hc, T, -spread * 1.1)], L.dress);
        if (L.sash) seg(mid, off(hc, D, s(.05), T, spread * .9), off(hc, D, s(.05), T, -spread * 1.0), s(.04), L.sash, true);
      }
    }
    // head
    if (!B.ball) circ(mid, H, r, L.head);
    const angF = Math.atan2(F[1], F[0]);
    const eye = (fx, fy, rx, ry) => { ell(mid, off(H, F, fx * r, U, fy * r), rx * r, ry * r, angF, '#fff', true); circ(mid, off(H, F, (fx + .08) * r, U, fy * r), Math.min(rx, ry) * r * .55, '#15161b', true); };
    let stdEye = true;
    if (has('helmet')) {
      poly(mid, [off(H, F, .25 * r, U, .35 * r), off(H, F, 1.02 * r, U, .2 * r), off(H, F, 1 * r, U, -.25 * r), off(H, F, .3 * r, U, -.15 * r)], L.visor);
      ell(mid, off(H, F, .55 * r, U, -.62 * r), .42 * r, .26 * r, angF, L.skin, true);
      circ(mid, off(H, F, -.2 * r, U, .2 * r), .22 * r, '#e8c547', true); stdEye = false;
    }
    if (has('helmetS')) {
      ell(mid, off(H, F, -.1 * r, U, .78 * r), .5 * r, .26 * r, angF, L.body);
      poly(mid, [off(H, F, .2 * r, U, .3 * r), off(H, F, 1.02 * r, U, .15 * r), off(H, F, .95 * r, U, -.35 * r), off(H, F, .25 * r, U, -.25 * r)], L.visor); stdEye = false;
    }
    if (has('snout')) {
      poly(mid, [off(H, F, .55 * r, U, .1 * r), off(H, F, 1.55 * r, U, -.25 * r), off(H, F, 1.45 * r, U, -.45 * r), off(H, F, .45 * r, U, -.6 * r)], L.skin);
      circ(mid, off(H, F, 1.52 * r, U, -.3 * r), .13 * r, '#15161b', true);
    }
    if (has('ears')) poly(mid, [off(H, F, -.05 * r, U, .8 * r), off(H, F, -.45 * r, U, 1.6 * r), off(H, F, -.65 * r, U, .6 * r)], L.head);
    if (has('beak')) {
      poly(mid, [off(H, F, .5 * r, U, .2 * r), off(H, F, 1.8 * r, U, -.15 * r), off(H, F, .55 * r, U, -.45 * r)], L.beak);
      poly(mid, [off(H, F, -.4 * r, U, .7 * r), off(H, F, -1.5 * r, U, 1 * r), off(H, F, -.9 * r, U, .3 * r), off(H, F, -1.4 * r, U, .2 * r), off(H, F, -.7 * r, U, -.1 * r)], L.head);
    }
    if (has('cap')) {
      const C = off(H, U, .12 * r), pts = [];
      for (let k = 0; k <= 8; k++) pts.push(off(C, rotv(F, Math.PI * k / 8), r * 1.04));
      poly(mid, pts, L.cap);
      seg(mid, off(H, F, .3 * r, U, .2 * r), off(H, F, 1.45 * r, U, .12 * r), .2 * r, L.cap);
      if (c.charId !== 11) circ(mid, off(H, F, .4 * r, U, .62 * r), .2 * r, '#fff', true);
    }
    if (has('hairBack')) ell(mid, off(H, F, -.45 * r, U, .25 * r), .55 * r, .5 * r, angF, L.hair, true);
    if (has('hairDome')) {
      const C = off(H, U, .05 * r), pts = [off(H, F, .55 * r, U, .55 * r)];
      for (let k = 2; k <= 9; k++) pts.push(off(C, rotv(F, Math.PI * k / 9), r * 1.06));
      pts.push(off(H, F, -.7 * r, U, -.35 * r));
      poly(mid, pts, L.hair);
    }
    if (has('mustache')) { circ(mid, off(H, F, .98 * r, U, -.08 * r), .26 * r, L.head); ell(mid, off(H, F, .72 * r, U, -.4 * r), .4 * r, .15 * r, angF, '#2a1a10', true); }
    if (has('mirror')) circ(mid, off(H, F, .5 * r, U, .62 * r), .22 * r, '#e8eef5');
    if (has('muzzle')) { ell(mid, off(H, F, .45 * r, U, -.28 * r), .72 * r, .52 * r, angF, L.skin); }
    if (has('bowser')) {
      poly(mid, [off(H, F, -.1 * r, U, .7 * r), off(H, F, -.3 * r, U, 1.55 * r), off(H, F, -.5 * r, U, .6 * r)], '#f2f2f2');
      ell(mid, off(H, F, -.6 * r, U, .45 * r), .55 * r, .38 * r, angF, L.hair);
      ell(mid, off(H, F, .72 * r, U, -.25 * r), .62 * r, .45 * r, angF, L.skin);
    }
    if (has('linkHat')) {
      ell(mid, off(H, F, .3 * r, U, .45 * r), .5 * r, .22 * r, angF, L.hair, true);
      poly(mid, [off(H, F, .75 * r, U, .55 * r), off(H, F, .1 * r, U, 1.05 * r), off(H, F, -.7 * r, U, .75 * r), off(H, F, -2 * r, U, -.35 * r + sway * 3), off(H, F, -.6 * r, U, .15 * r)], L.hat);
    }
    if (has('hairM')) {
      ell(mid, off(H, F, -.45 * r, U, .15 * r), .6 * r, .72 * r, angF, L.hair);
      ell(mid, off(H, F, .3 * r, U, .55 * r), .6 * r, .3 * r, angF, L.hair);
    }
    if (has('tiara')) seg(mid, off(H, F, .55 * r, U, .65 * r), off(H, F, -.1 * r, U, .92 * r), .12 * r, L.gold || '#e8c547', true);
    if (has('hairR')) poly(mid, [off(H, F, .75 * r, U, .35 * r), off(H, F, .45 * r, U, 1.25 * r), off(H, F, .1 * r, U, .95 * r), off(H, F, -.4 * r, U, 1.35 * r), off(H, F, -.55 * r, U, .75 * r), off(H, F, -1.1 * r, U, .65 * r), off(H, F, -.65 * r, U, 0)], L.hair);
    if (has('hairG')) poly(mid, [off(H, F, .35 * r, U, .85 * r), off(H, F, -.7 * r, U, .95 * r), off(H, F, -1.25 * r, U, -.2 * r), off(H, F, -.55 * r, U, -.35 * r)], L.hair);
    if (has('longHair')) ell(mid, off(H, F, .2 * r, U, .55 * r), .72 * r, .38 * r, angF, L.hair);
    if (has('crown')) poly(mid, [off(H, F, .1 * r, U, .85 * r), off(H, F, .15 * r, U, 1.35 * r), off(H, F, -.05 * r, U, 1.1 * r), off(H, F, -.2 * r, U, 1.4 * r), off(H, F, -.35 * r, U, 1.1 * r), off(H, F, -.5 * r, U, 1.3 * r), off(H, F, -.5 * r, U, .8 * r)], L.gold);
    if (has('sheik')) { ell(mid, off(H, F, .25 * r, U, .6 * r), .62 * r, .28 * r, angF, L.hair); ell(mid, off(H, F, .45 * r, U, -.45 * r), .6 * r, .32 * r, angF, L.body); }
    if (has('hood')) { ell(mid, off(H, F, .38 * r, U, -.05 * r), .58 * r, .6 * r, angF, L.skin, true); stdEye = false; eye(.6, .05, .14, .2); }
    if (has('mewtwo')) { poly(mid, [off(H, F, -.05 * r, U, .8 * r), off(H, F, -.4 * r, U, 1.35 * r), off(H, F, -.45 * r, U, .7 * r)], L.head); }
    if (has('yoshi')) {
      ell(mid, off(H, F, .9 * r, U, -.1 * r), .75 * r, .52 * r, angF, L.head);
      stdEye = false; eye(.25, .5, .28, .36);
    }
    if (has('pika') || has('pichu')) {
      const big = has('pichu') ? 1.25 : 1;
      for (const [dx, col] of [[-.3, dk(L.head)], [0, L.head]]) {
        const b1 = off(H, F, (.25 + dx) * r, U, .65 * r), b2 = off(H, F, (-.35 + dx) * r, U, .55 * r);
        const tip = off(H, F, (-.75 * big + dx) * r, U, (2 * big) * r);
        poly(mid, [b1, tip, b2], col); poly(mid, [mix(b1, tip, .62), tip, mix(b2, tip, .62)], '#1a1a1a', true);
      }
      circ(mid, off(H, F, .5 * r, U, -.32 * r), .22 * r, '#e8403a', true);
      stdEye = false; eye(.42, .15, .16, .2);
    }
    if (has('gnw')) { circ(mid, off(H, F, .85 * r, U, -.1 * r), .3 * r, L.head); stdEye = false; circ(mid, off(H, F, .4 * r, U, .25 * r), .12 * r, '#fff', true); }
    if (has('kirby')) {
      stdEye = false;
      for (const ex of [.68, .36]) { ell(mid, off(H, F, ex * r, U, .22 * r), .075 * r, .2 * r, angF, '#15161b', true); circ(mid, off(H, F, ex * r, U, .32 * r), .04 * r, '#fff', true); }
      ell(mid, off(H, F, .78 * r, U, -.12 * r), .1 * r, .05 * r, angF, '#e8608a', true);
    }
    if (has('puff')) {
      stdEye = false;
      poly(mid, [off(H, F, .12 * r, U, .9 * r), off(H, F, .42 * r, U, 1.12 * r), off(H, F, .5 * r, U, .78 * r)], L.head);
      poly(mid, [off(H, F, -.5 * r, U, .8 * r), off(H, F, -.7 * r, U, 1.08 * r), off(H, F, -.25 * r, U, .93 * r)], L.head);
      path(mid, [off(H, F, .05 * r, U, .95 * r), off(H, F, .22 * r, U, 1.12 * r), off(H, F, .3 * r, U, .98 * r)], .09 * r, L.head);
      circ(mid, off(H, F, .4 * r, U, .15 * r), .27 * r, '#fff', true); circ(mid, off(H, F, .47 * r, U, .15 * r), .18 * r, '#2a8ad6', true); circ(mid, off(H, F, .5 * r, U, .15 * r), .09 * r, '#15161b', true);
    }
    if (stdEye) eye(.42, .12, .17, .26);

    // ---- front layer: front arm + held things
    const elbow = J.elF, hand = J.hF, fdir = norm([hand[0] - elbow[0], hand[1] - elbow[1]]);
    const armLayer = B.ball ? back : front; // round bodies: stubby arms poke out from behind the body
    if (has('pauldrons')) circ(front, J.shF, s(.075), L.body);
    if (!B.ball) seg(armLayer, J.shF, elbow, aw, L.arms);
    if (has('cannon')) { seg(front, elbow, off(hand, fdir, s(.04)), aw * 2.1, L.body); circ(front, off(hand, fdir, s(.05)), aw * .7, '#2a1a12', true); }
    else if (B.ball) { seg(armLayer, J.shF, hand, aw * 1.2, L.hands); }
    else { seg(armLayer, elbow, hand, aw * .92, L.arms); circ(armLayer, hand, aw * .72, L.hands); }
    let tip = null;
    if (has('sword') && drawn) {
      const len = s(c.charId === 21 ? .5 : .62);
      tip = off(hand, fdir, len);
      seg(front, off(hand, fdir, s(.02)), tip, s(.035), L.blade);
      seg(front, off(hand, perp(fdir), s(.05)), off(hand, perp(fdir), -s(.05)), s(.03), L.hilt);
    }
    if (has('hammer')) {
      const hd2 = off(hand, fdir, s(.32));
      seg(front, hand, hd2, s(.035), '#8a5a2b');
      seg(front, off(hd2, perp(fdir), s(.08)), off(hd2, perp(fdir), -s(.08)), s(.1), '#d8d8de');
      if (drawn) tip = hd2;
    }
    return { back, mid, front, tip };
  }

  // ---------------------------------------------------------------- rendering ops
  function renderOps(ctx, ops, S, sc, olPx, olCol, glow) {
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 0 && glow) { ctx.shadowColor = glow.color; ctx.shadowBlur = glow.blur; } else ctx.shadowBlur = 0;
      for (const o of ops) {
        if (pass === 0 && o.no) continue;
        const col = pass ? o.col : olCol, ex = pass ? 0 : olPx;
        ctx.fillStyle = col; ctx.strokeStyle = col;
        if (o.t === 'seg') {
          const a = S(o.a), b = S(o.b);
          ctx.lineWidth = o.w * sc + ex * 2; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        } else if (o.t === 'path') {
          ctx.lineWidth = o.w * sc + ex * 2; ctx.beginPath(); o.pts.forEach((p0, k) => { const q = S(p0); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.stroke();
        } else if (o.t === 'circ') {
          const q = S(o.c); ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(.5, o.r * sc + ex), 0, TAU); ctx.fill();
        } else if (o.t === 'ell') {
          const q = S(o.c), ax = S.ang(o.ax); ctx.beginPath(); ctx.ellipse(q[0], q[1], Math.max(.5, o.rx * sc + ex), Math.max(.5, o.ry * sc + ex), ax, 0, TAU); ctx.fill();
        } else if (o.t === 'poly') {
          ctx.beginPath(); o.pts.forEach((p0, k) => { const q = S(p0); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath();
          if (ex) { ctx.lineWidth = ex * 2; ctx.stroke(); }
          ctx.fill();
        }
      }
    }
    ctx.shadowBlur = 0;
  }

  // ---------------------------------------------------------------- public: draw one fighter
  const poseCache = new WeakMap();
  function frameCtx(pf, j, f, charId) {
    const jp = Math.max(0, j - 1);
    const vx = (pf.x[j] - pf.x[jp]) * f, vy = pf.y[j] - pf.y[jp];
    return { fc: j, a: pf.action[j], air: pf.airborne[j] === 1, vx, vy: pf.selfY ? pf.selfY[j] : vy, mvx: vx, mvy: vy, charId };
  }
  function computePose(pf, j, f, charId, L) {
    const c = frameCtx(pf, j, f, charId);
    const p = pose(c.a, pf.aframe[j] || 0, c);
    if (L.lean) p.lean += L.lean;
    if (p.launched && Math.hypot(c.mvx, c.mvy) > .4) p.rot = Math.atan2(-c.mvy, -c.mvx);
    return { p, c };
  }

  function draw(ctx, o) {
    const { pf, i, X, Y, sc } = o;
    const f = pf.facing[i] || 1;
    const L0 = costumeLook(o.charId, o.costume, o.follower);
    const B = Object.assign({}, BUILDS[L0.b] || BUILDS.human);
    for (const k of ['leg', 'torso', 'headR', 'ua', 'fa', 'tw']) if (L0[k]) B[k] = L0[k];
    const L = L0;
    let h = o.h * (o.follower ? .92 : 1);
    // pose (blended with the previous frame when playing forward, so transitions read smoothly)
    let { p, c } = computePose(pf, i, f, o.charId, L);
    const cache = poseCache.get(pf);
    if (cache && cache.j === i && cache.key === c.a) p = cache.p;
    else if (cache && cache.j === i - 1 && !o.noBlend) p = blend(cache.p, p, .55);
    poseCache.set(pf, { j: i, p, key: c.a });
    const J = skeleton(B, h, p, c.air);
    const parts = dress(L, B, h, J, p, c);
    const x0 = pf.x[i] + (o.shake ? o.shake[0] : 0), y0 = pf.y[i] + (o.shake ? o.shake[1] : 0);
    const S = (q) => [X(x0 + f * q[0]), Y(y0 + q[1])];
    S.ang = (a) => Math.atan2(-Math.sin(a), f * Math.cos(a));

    // strike trail: where the attacking hand/foot/blade was over the last few frames
    if (o.trails !== false && p.hit && isAttack(c.a)) {
      const pts = [];
      for (let j = i; j >= Math.max(0, i - 5); j--) {
        if (pf.action[j] !== c.a) break;
        const fj = pf.facing[j] || 1;
        const r = j === i ? { p } : computePose(pf, j, fj, o.charId, L);
        const Jj = skeleton(B, h, r.p, pf.airborne[j] === 1);
        let tp = Jj[r.p.hit] || Jj.hF;
        if (parts.tip && j === i) tp = parts.tip;
        else if (parts.tip) { const dj = dress(L, B, h, Jj, r.p, frameCtx(pf, j, fj, o.charId)); if (dj.tip) tp = dj.tip; }
        pts.push([X(pf.x[j] + fj * tp[0]), Y(pf.y[j] + tp[1])]);
      }
      if (pts.length >= 3) {
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (let k = 1; k < pts.length; k++) {
          ctx.strokeStyle = `rgba(255,255,255,${.5 * (1 - k / pts.length)})`; ctx.lineWidth = Math.max(1.5, (parts.tip ? .07 : .09) * h * sc * (1 - k / pts.length * .7));
          ctx.beginPath(); ctx.moveTo(pts[k - 1][0], pts[k - 1][1]); ctx.lineTo(pts[k][0], pts[k][1]); ctx.stroke();
        }
        ctx.restore();
      }
    }

    ctx.save();
    ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    if (p.dim) ctx.globalAlpha *= .8;
    const olPx = Math.max(1.2, 1.6 * o.u);
    const olCol = o.outline || L.ol || '#0a0c11';
    // hit flash: tint every color toward white (an overlay would stack up where shapes overlap)
    const tint = o.flash ? (ops) => ops.map((q) => Object.assign({}, q, { col: whiten(q.col, o.flash) })) : (ops) => ops;
    renderOps(ctx, tint(parts.back), S, sc, olPx, olCol, o.glow);
    renderOps(ctx, tint(parts.mid), S, sc, olPx, olCol, o.glow);
    renderOps(ctx, tint(parts.front), S, sc, olPx, olCol, o.glow);
    ctx.restore();
    if (p.dizzy) { // shield break stars
      const hq = S(off(J.head, J.hd, J.hr * 1.6));
      ctx.save(); ctx.fillStyle = '#ffe680';
      for (let k = 0; k < 3; k++) { const a = i * .15 + k * TAU / 3; ctx.beginPath(); ctx.arc(hq[0] + Math.cos(a) * J.hr * sc * 1.4, hq[1] + Math.sin(a) * J.hr * sc * .5, Math.max(2, .25 * J.hr * sc), 0, TAU); ctx.fill(); }
      ctx.restore();
    }
    let top = Infinity; for (const k of ['head', 'hF', 'hB']) top = Math.min(top, S(k === 'head' ? off(J.head, [0, 1], J.hr) : J[k])[1]);
    return { top: S(off(J.head, [0, 1], J.hr)), chest: S(mix(J.hip, J.chest, .6)), headTop: top, hip: S(J.hip), h, pose: p };
  }

  return { draw, isAttack, LOOKS };
})();
