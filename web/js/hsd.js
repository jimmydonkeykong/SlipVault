/* HSD ("sysdolphin", HAL's engine) file formats: Melee's character models, textures and animations,
   read from the user's own disc image. Structures and algorithms follow the Melee decompilation
   (github.com/doldecomp/melee): src/sysdolphin/baselib (jobj, dobj, mobj, tobj, pobj, fobj, mtx, spline),
   src/melee/lb/lbanim.h (FigaTree) and src/melee/ft (ftData, MotionState, parts visibility). */
const HSD = (() => {
  // ---------------------------------------------------------------- archive (.dat)
  class Archive {
    constructor(buf, off = 0, len) {
      this.dv = new DataView(buf, off, len == null ? buf.byteLength - off : len);
      this.bytes = new Uint8Array(buf, off, this.dv.byteLength);
      const dv = this.dv;
      const dataSize = dv.getUint32(4), nReloc = dv.getUint32(8), nRoot = dv.getUint32(12), nRef = dv.getUint32(16);
      const relocAt = 0x20 + dataSize;
      this.relocs = new Set();
      for (let i = 0; i < nReloc; i++) this.relocs.add(dv.getUint32(relocAt + i * 4));
      const rootAt = relocAt + nReloc * 4, strAt = rootAt + (nRoot + nRef) * 8;
      this.roots = {};
      for (let i = 0; i < nRoot; i++) this.roots[this.cstr(strAt + dv.getUint32(rootAt + i * 8 + 4))] = dv.getUint32(rootAt + i * 8);
    }
    cstr(abs) { let s = '', b; while ((b = this.bytes[abs++])) s += String.fromCharCode(b); return s; }
    u8(o) { return this.bytes[0x20 + o]; }
    s8(o) { return this.dv.getInt8(0x20 + o); }
    u16(o) { return this.dv.getUint16(0x20 + o); }
    s16(o) { return this.dv.getInt16(0x20 + o); }
    u32(o) { return this.dv.getUint32(0x20 + o); }
    s32(o) { return this.dv.getInt32(0x20 + o); }
    f32(o) { return this.dv.getFloat32(0x20 + o); }
    /** pointer field at data offset o: a data offset, or null (only relocated fields are pointers) */
    ptr(o) { return this.relocs.has(o) ? this.dv.getUint32(0x20 + o) : null; }
    str(o) { return o == null ? '' : this.cstr(0x20 + o); }
    vec3(o) { return [this.f32(o), this.f32(o + 4), this.f32(o + 8)]; }
    root(prefix) { const k = Object.keys(this.roots).find((n) => n.startsWith(prefix)); return k == null ? null : this.roots[k]; }
  }

  // ---------------------------------------------------------------- matrices (column-major 4x4)
  const M = {
    ident() { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; },
    mul(a, b, out) {
      const o = out || new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
        o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
        o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
        o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
        o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
      }
      return o;
    },
    /** inverse of an affine matrix */
    inv(m) {
      const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
      const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1e-9;
      const o = new Float32Array(16);
      o[0] = A / det; o[4] = -(b * i - c * h) / det; o[8] = (b * f - c * e) / det;
      o[1] = B / det; o[5] = (a * i - c * g) / det; o[9] = -(a * f - c * d) / det;
      o[2] = C / det; o[6] = -(a * h - b * g) / det; o[10] = (a * e - b * d) / det;
      o[12] = -(o[0] * m[12] + o[4] * m[13] + o[8] * m[14]);
      o[13] = -(o[1] * m[12] + o[5] * m[13] + o[9] * m[14]);
      o[14] = -(o[2] * m[12] + o[6] * m[13] + o[10] * m[14]);
      o[15] = 1;
      return o;
    },
    /** HSD_MtxSRT: T * Rz*Ry*Rx * S, with HSD's compensation for a non-uniformly scaled parent (ps) */
    srt(s, r, t, ps, out) {
      const o = out || new Float32Array(16);
      const sx = Math.sin(r[0]), cx = Math.cos(r[0]), sy = Math.sin(r[1]), cy = Math.cos(r[1]), sz = Math.sin(r[2]), cz = Math.cos(r[2]);
      const R = [
        cz * cy, cz * sx * sy - cx * sz, cz * cx * sy + sx * sz,
        sz * cy, sz * sx * sy + cx * cz, sz * cx * sy - sx * cz,
        -sy, cy * sx, cy * cx,
      ];
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
        let k = s[col];
        if (ps) k *= ps[col] / ps[row];
        o[col * 4 + row] = R[row * 3 + col] * k;
      }
      o[3] = o[7] = o[11] = 0; o[12] = t[0]; o[13] = t[1]; o[14] = t[2]; o[15] = 1;
      return o;
    },
    /** 3x4 row-major (HSD Mtx) at archive offset → 4x4 */
    from34(ar, off) {
      const o = new Float32Array(16);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = ar.f32(off + (r * 4 + c) * 4);
      o[15] = 1;
      return o;
    },
    addScaled(acc, m, w) { for (let k = 0; k < 16; k++) acc[k] += m[k] * w; return acc; },
  };

  // ---------------------------------------------------------------- textures (GX formats)
  const TEXFMT = { 0: [8, 8, 4], 1: [8, 4, 8], 2: [8, 4, 8], 3: [4, 4, 16], 4: [4, 4, 16], 5: [4, 4, 16], 6: [4, 4, 32], 8: [8, 8, 4], 9: [8, 4, 8], 10: [4, 4, 16], 14: [8, 8, 4] };
  const c565 = (v, out, o) => { out[o] = ((v >> 11) & 31) * 255 / 31 | 0; out[o + 1] = ((v >> 5) & 63) * 255 / 63 | 0; out[o + 2] = (v & 31) * 255 / 31 | 0; out[o + 3] = 255; };
  const c5a3 = (v, out, o) => {
    if (v & 0x8000) { out[o] = ((v >> 10) & 31) * 255 / 31 | 0; out[o + 1] = ((v >> 5) & 31) * 255 / 31 | 0; out[o + 2] = (v & 31) * 255 / 31 | 0; out[o + 3] = 255; }
    else { out[o] = ((v >> 8) & 15) * 17; out[o + 1] = ((v >> 4) & 15) * 17; out[o + 2] = (v & 15) * 17; out[o + 3] = ((v >> 12) & 7) * 255 / 7 | 0; }
  };
  function paletteColor(tlut, idx, out, o) {
    if (!tlut || idx >= tlut.n) { out[o] = out[o + 1] = out[o + 2] = 0; out[o + 3] = 255; return; }
    const v = tlut.data[idx];
    if (tlut.fmt === 1) c565(v, out, o);
    else if (tlut.fmt === 2) c5a3(v, out, o);
    else { const a = v >> 8, i = v & 255; out[o] = out[o + 1] = out[o + 2] = i; out[o + 3] = a; }
  }
  function decodeTexture(bytes, w, h, fmt, tlut) {
    const out = new Uint8Array(w * h * 4);
    const info = TEXFMT[fmt];
    if (!info) { out.fill(200); return out; }
    const [bw, bh, bpp] = info;
    const bx = Math.ceil(w / bw), by = Math.ceil(h / bh);
    let p = 0;
    const put = (x, y, fn) => { if (x < w && y < h) fn((y * w + x) * 4); };
    for (let byy = 0; byy < by; byy++) for (let bxx = 0; bxx < bx; bxx++) {
      const x0 = bxx * bw, y0 = byy * bh;
      if (fmt === 6) { // RGBA8: 16 AR pairs then 16 GB pairs
        for (let k = 0; k < 16; k++) put(x0 + (k & 3), y0 + (k >> 2), (o) => { out[o + 3] = bytes[p + k * 2]; out[o] = bytes[p + k * 2 + 1]; out[o + 1] = bytes[p + 32 + k * 2]; out[o + 2] = bytes[p + 32 + k * 2 + 1]; });
        p += 64; continue;
      }
      if (fmt === 14) { // CMPR: 2x2 DXT1 sub-blocks, big-endian
        for (let sb = 0; sb < 4; sb++) {
          const sx = x0 + (sb & 1) * 4, sy = y0 + (sb >> 1) * 4;
          const c0 = (bytes[p] << 8) | bytes[p + 1], c1 = (bytes[p + 2] << 8) | bytes[p + 3];
          const pal = new Uint8Array(16); c565(c0, pal, 0); c565(c1, pal, 4);
          if (c0 > c1) { for (let k = 0; k < 3; k++) { pal[8 + k] = (2 * pal[k] + pal[4 + k]) / 3 | 0; pal[12 + k] = (pal[k] + 2 * pal[4 + k]) / 3 | 0; } pal[11] = pal[15] = 255; }
          else { for (let k = 0; k < 3; k++) pal[8 + k] = (pal[k] + pal[4 + k]) >> 1; pal[11] = 255; pal[12] = pal[13] = pal[14] = 0; pal[15] = 0; }
          for (let row = 0; row < 4; row++) {
            const bits = bytes[p + 4 + row];
            for (let col = 0; col < 4; col++) { const idx = (bits >> (6 - col * 2)) & 3; put(sx + col, sy + row, (o) => { out[o] = pal[idx * 4]; out[o + 1] = pal[idx * 4 + 1]; out[o + 2] = pal[idx * 4 + 2]; out[o + 3] = pal[idx * 4 + 3]; }); }
          }
          p += 8;
        }
        continue;
      }
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) {
        const x = x0 + xx, y = y0 + yy;
        let v;
        switch (fmt) {
          case 0: v = bytes[p >> 1]; v = (p & 1) ? v & 15 : v >> 4; put(x, y, (o) => { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = v * 17; }); p++; break;
          case 1: v = bytes[p++]; put(x, y, (o) => { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = v; }); break;
          case 2: v = bytes[p++]; put(x, y, (o) => { out[o] = out[o + 1] = out[o + 2] = (v & 15) * 17; out[o + 3] = (v >> 4) * 17; }); break;
          case 3: { const a = bytes[p], i = bytes[p + 1]; p += 2; put(x, y, (o) => { out[o] = out[o + 1] = out[o + 2] = i; out[o + 3] = a; }); break; }
          case 4: v = (bytes[p] << 8) | bytes[p + 1]; p += 2; put(x, y, (o) => c565(v, out, o)); break;
          case 5: v = (bytes[p] << 8) | bytes[p + 1]; p += 2; put(x, y, (o) => c5a3(v, out, o)); break;
          case 8: v = bytes[p >> 1]; v = (p & 1) ? v & 15 : v >> 4; put(x, y, (o) => paletteColor(tlut, v, out, o)); p++; break;
          case 9: v = bytes[p++]; put(x, y, (o) => paletteColor(tlut, v, out, o)); break;
          case 10: v = ((bytes[p] << 8) | bytes[p + 1]) & 0x3fff; p += 2; put(x, y, (o) => paletteColor(tlut, v, out, o)); break;
        }
      }
    }
    return out;
  }
  // (4-bit formats I4/CI4 count `p` in nibbles; every other format counts bytes.)
  const decodeTex = decodeTexture;

  // ---------------------------------------------------------------- model (HSD_Joint tree)
  const JOBJ = { SKELETON: 1, SKELETON_ROOT: 2, ENVELOPE_MODEL: 4, CLASSICAL_SCALE: 8, HIDDEN: 16, PTCL: 32, INSTANCE: 1 << 12, SPLINE: 1 << 14 };
  const POBJ = { TYPE: 0x3000, SKIN: 0, SHAPEANIM: 0x1000, ENVELOPE: 0x2000, CULLFRONT: 1 << 14, CULLBACK: 1 << 15 };
  const GXVA = { PNMTXIDX: 0, POS: 9, NRM: 10, CLR0: 11, CLR1: 12, TEX0: 13, TEX1: 14, NULL: 0xff };

  function loadModel(ar, rootOff) {
    const joints = [], dobjs = [], byOff = new Map(), texCache = new Map();
    const pending = [];
    function joint(off, parent) {
      const j = {
        off, parent, index: joints.length, flags: ar.u32(off + 4), children: [], dobjs: [],
        rot: ar.vec3(off + 0x14), scale: ar.vec3(off + 0x20), pos: ar.vec3(off + 0x2c), inv: null, name: ar.str(ar.ptr(off)),
      };
      byOff.set(off, j); joints.push(j);
      const invP = ar.ptr(off + 0x38); if (invP != null) j.inv = M.from34(ar, invP);
      if (!(j.flags & (JOBJ.PTCL | JOBJ.SPLINE))) {
        for (let d = ar.ptr(off + 0x10); d != null; d = ar.ptr(d + 4)) { const dob = loadDObj(d, j, dobjs.length); j.dobjs.push(dob); dobjs.push(dob); }
      }
      if (!(j.flags & JOBJ.INSTANCE)) for (let c = ar.ptr(off + 8); c != null; c = ar.ptr(c + 0xc)) j.children.push(joint(c, j));
      return j;
    }
    function loadDObj(off, owner, index) {
      const mo = ar.ptr(off + 8);
      const d = { index, owner, mobj: mo != null ? loadMObj(mo) : null, pobjs: [] };
      for (let p = ar.ptr(off + 0xc); p != null; p = ar.ptr(p + 4)) d.pobjs.push(loadPObj(p, owner));
      return d;
    }
    function loadMObj(off) {
      const m = { rendermode: ar.u32(off + 4), tobjs: [], mat: null, pe: null };
      for (let t = ar.ptr(off + 8); t != null; t = ar.ptr(t + 4)) { const tob = loadTObj(t); if (tob) m.tobjs.push(tob); }
      const mt = ar.ptr(off + 0xc);
      if (mt != null) {
        const col = (o) => [ar.u8(o) / 255, ar.u8(o + 1) / 255, ar.u8(o + 2) / 255, ar.u8(o + 3) / 255];
        m.mat = { ambient: col(mt), diffuse: col(mt + 4), specular: col(mt + 8), alpha: ar.f32(mt + 0xc), shininess: ar.f32(mt + 0x10) };
      }
      const pe = ar.ptr(off + 0x14);
      if (pe != null) m.pe = { flags: ar.u8(pe), ref0: ar.u8(pe + 1), type: ar.u8(pe + 4), src: ar.u8(pe + 5), dst: ar.u8(pe + 6), zcomp: ar.u8(pe + 8), acomp0: ar.u8(pe + 9), aop: ar.u8(pe + 10), acomp1: ar.u8(pe + 11) };
      return m;
    }
    function loadTObj(off) {
      const img = ar.ptr(off + 0x4c);
      if (img == null) return null;
      const t = {
        id: ar.u32(off + 8), src: ar.u32(off + 0xc), rot: ar.vec3(off + 0x10), scale: ar.vec3(off + 0x1c), trans: ar.vec3(off + 0x28),
        wrapS: ar.u32(off + 0x34), wrapT: ar.u32(off + 0x38), repS: ar.u8(off + 0x3c), repT: ar.u8(off + 0x3d),
        flags: ar.u32(off + 0x40), blending: ar.f32(off + 0x44), magFilt: ar.u32(off + 0x48), image: null,
      };
      const tl = ar.ptr(off + 0x50);
      const key = img + ':' + tl;
      if (!texCache.has(key)) {
        const w = ar.u16(img + 4), h = ar.u16(img + 6), fmt = ar.u32(img + 8), data = ar.ptr(img);
        let tlut = null;
        if (tl != null) {
          const lp = ar.ptr(tl), n = ar.u16(tl + 0xc), arr = new Uint16Array(n);
          for (let k = 0; k < n; k++) arr[k] = ar.u16(lp + k * 2);
          tlut = { fmt: ar.u32(tl + 4), n, data: arr };
        }
        const bytes = data == null ? new Uint8Array(0) : ar.bytes.subarray(0x20 + data);
        texCache.set(key, { w, h, fmt, rgba: decodeTex(bytes, w, h, fmt, tlut), key, id: texCache.size });
      }
      t.image = texCache.get(key);
      return t;
    }
    function loadPObj(off, owner) {
      const flags = ar.u16(off + 0xc), nDisp = ar.u16(off + 0xe), disp = ar.ptr(off + 0x10), u = ar.ptr(off + 0x14);
      const type = flags & POBJ.TYPE;
      const p = { flags, type, owner, joint: null, envelopes: null, geo: null };
      if (type === POBJ.SKIN && u != null) pending.push(() => { p.joint = byOff.get(u) || null; });
      if (type === POBJ.ENVELOPE && u != null) {
        const envs = [];
        for (let k = 0; ; k++) {
          const e = ar.ptr(u + k * 4); if (e == null) break;
          const list = [];
          for (let q = 0; ; q++) { const jo = ar.ptr(e + q * 8); if (jo == null) break; list.push([jo, ar.f32(e + q * 8 + 4)]); }
          envs.push(list);
        }
        p.envelopes = envs;
        pending.push(() => { for (const l of envs) for (const e of l) e[0] = byOff.get(e[0]) || null; });
      }
      // vertex descriptors
      const descs = [];
      for (let v = ar.ptr(off + 8), k = 0; v != null; k++) {
        const o = v + k * 0x18, attr = ar.u32(o);
        if (attr === GXVA.NULL) break;
        descs.push({ attr, type: ar.u32(o + 4), cnt: ar.u32(o + 8), ctype: ar.u32(o + 0xc), frac: ar.u8(o + 0x10), stride: ar.u16(o + 0x12), data: ar.ptr(o + 0x14) });
      }
      p.geo = decodeDisplayList(ar, descs, disp, nDisp * 32);
      return p;
    }
    // read one attribute value (index or direct) into an array
    function readComp(o, ctype, frac) {
      switch (ctype) {
        case 0: return ar.u8(o) / (1 << frac);
        case 1: return ar.s8(o) / (1 << frac);
        case 2: return ar.u16(o) / (1 << frac);
        case 3: return ar.s16(o) / (1 << frac);
        default: return ar.f32(o);
      }
    }
    const CSIZE = [1, 1, 2, 2, 4];
    function decodeDisplayList(ar, descs, disp, len) {
      const pos = [], nrm = [], uv0 = [], uv1 = [], col = [], mtx = [];
      const has = { nrm: false, uv0: false, uv1: false, col: false, mtx: false };
      if (disp == null) return { pos: new Float32Array(0), count: 0 };
      let p = disp; const end = disp + len;
      const verts = [];
      while (p < end) {
        const op = ar.u8(p); if (op === 0) break;
        const prim = op & 0xf8, n = ar.u16(p + 1); p += 3;
        const vs = [];
        for (let k = 0; k < n; k++) {
          const v = { pos: [0, 0, 0], nrm: [0, 0, 1], uv0: [0, 0], uv1: [0, 0], col: [1, 1, 1, 1], mtx: 0 };
          for (const d of descs) {
            let idx = -1, src;
            if (d.type === 1) { // direct
              if (d.attr === GXVA.PNMTXIDX || (d.attr >= 1 && d.attr <= 8)) { const x = ar.u8(p); p += 1; if (d.attr === GXVA.PNMTXIDX) { v.mtx = x / 3 | 0; has.mtx = true; } continue; }
              src = p;
            } else if (d.type === 2) { idx = ar.u8(p); p += 1; }
            else if (d.type === 3) { idx = ar.u16(p); p += 2; }
            else continue;
            if (idx >= 0) src = d.data + idx * d.stride;
            let size = 0;
            if (d.attr === GXVA.POS) {
              const nc = d.cnt === 0 ? 2 : 3, cs = CSIZE[d.ctype] || 4;
              for (let c = 0; c < nc; c++) v.pos[c] = readComp(src + c * cs, d.ctype, d.frac);
              size = nc * cs;
            } else if (d.attr === GXVA.NRM) {
              const cs = CSIZE[d.ctype] || 4;
              // normals: s8 uses frac 6, s16 frac 14 when frac is 0 (GX fixed scale)
              const fr = d.frac || (d.ctype === 1 ? 6 : d.ctype === 3 ? 14 : 0);
              for (let c = 0; c < 3; c++) v.nrm[c] = readComp(src + c * cs, d.ctype, fr);
              size = (d.cnt === 0 ? 3 : 9) * cs; has.nrm = true;
            } else if (d.attr === GXVA.TEX0 || d.attr === GXVA.TEX1) {
              const nc = d.cnt === 0 ? 1 : 2, cs = CSIZE[d.ctype] || 4, t = d.attr === GXVA.TEX0 ? v.uv0 : v.uv1;
              for (let c = 0; c < nc; c++) t[c] = readComp(src + c * cs, d.ctype, d.frac);
              size = nc * cs; has[d.attr === GXVA.TEX0 ? 'uv0' : 'uv1'] = true;
            } else if (d.attr === GXVA.CLR0) {
              const ct = d.ctype; has.col = true;
              if (ct === 0) { const x = ar.u16(src); v.col = [((x >> 11) & 31) / 31, ((x >> 5) & 63) / 63, (x & 31) / 31, 1]; size = 2; }
              else if (ct === 1) { v.col = [ar.u8(src) / 255, ar.u8(src + 1) / 255, ar.u8(src + 2) / 255, 1]; size = 3; }
              else if (ct === 2) { v.col = [ar.u8(src) / 255, ar.u8(src + 1) / 255, ar.u8(src + 2) / 255, 1]; size = 4; }
              else if (ct === 3) { const x = ar.u16(src); v.col = [((x >> 12) & 15) / 15, ((x >> 8) & 15) / 15, ((x >> 4) & 15) / 15, (x & 15) / 15]; size = 2; }
              else if (ct === 4) { const x = (ar.u8(src) << 16) | (ar.u8(src + 1) << 8) | ar.u8(src + 2); v.col = [((x >> 18) & 63) / 63, ((x >> 12) & 63) / 63, ((x >> 6) & 63) / 63, (x & 63) / 63]; size = 3; }
              else { v.col = [ar.u8(src) / 255, ar.u8(src + 1) / 255, ar.u8(src + 2) / 255, ar.u8(src + 3) / 255]; size = 4; }
            } else {
              // attributes we don't use: still skip their inline bytes
              const cs = CSIZE[d.ctype] || 4; size = (d.attr === GXVA.CLR1 ? 4 : 2 * cs);
            }
            if (d.type === 1) p += size;
          }
          vs.push(v);
        }
        // to triangles
        if (prim === 0x90) for (let k = 0; k + 2 < vs.length; k += 3) verts.push(vs[k], vs[k + 1], vs[k + 2]);
        else if (prim === 0x98) for (let k = 0; k + 2 < vs.length; k++) { if (k & 1) verts.push(vs[k + 1], vs[k], vs[k + 2]); else verts.push(vs[k], vs[k + 1], vs[k + 2]); }
        else if (prim === 0xa0) for (let k = 1; k + 1 < vs.length; k++) verts.push(vs[0], vs[k], vs[k + 1]);
        else if (prim === 0x80) for (let k = 0; k + 3 < vs.length; k += 4) verts.push(vs[k], vs[k + 1], vs[k + 2], vs[k], vs[k + 2], vs[k + 3]);
      }
      const n = verts.length;
      const g = { count: n, pos: new Float32Array(n * 3), nrm: new Float32Array(n * 3), uv0: new Float32Array(n * 2), uv1: new Float32Array(n * 2), col: new Float32Array(n * 4), mtx: new Uint8Array(n), has };
      verts.forEach((v, k) => {
        g.pos.set(v.pos, k * 3); g.nrm.set(v.nrm, k * 3); g.uv0.set(v.uv0, k * 2); g.uv1.set(v.uv1, k * 2); g.col.set(v.col, k * 4); g.mtx[k] = v.mtx;
      });
      return g;
    }
    joint(rootOff, null);
    for (const f of pending) f();
    // skeleton lookup per joint (HSD_JObjFindSkeleton) and the "right" correction for envelope meshes
    for (const j of joints) {
      let x = j; while (x && !(x.flags & (JOBJ.SKELETON | JOBJ.SKELETON_ROOT))) x = x.parent;
      j.skeleton = x;
    }
    return { joints, dobjs, textures: [...texCache.values()] };
  }

  // ---------------------------------------------------------------- pose evaluation
  /** world matrices for a pose: pose[j] = {rot, scale, pos}; root transform (fighter position/facing/scale) applied to joint 0 */
  function worldMatrices(model, pose, rootMtx, out) {
    const W = out || model.joints.map(() => new Float32Array(16));
    const acc = model._acc || (model._acc = model.joints.map(() => [1, 1, 1]));
    const local = new Float32Array(16);
    for (const j of model.joints) {
      const p = pose[j.index];
      const par = j.parent;
      let ps = null;
      if (par) ps = acc[par.index];
      if (j.flags & JOBJ.CLASSICAL_SCALE) { const a = par ? acc[par.index] : [1, 1, 1]; acc[j.index][0] = a[0]; acc[j.index][1] = a[1]; acc[j.index][2] = a[2]; }
      else { const a = par ? acc[par.index] : [1, 1, 1]; acc[j.index][0] = p.scale[0] * a[0]; acc[j.index][1] = p.scale[1] * a[1]; acc[j.index][2] = p.scale[2] * a[2]; }
      // skip compensation when the parent scale is uniform (the common case)
      if (ps && Math.abs(ps[0] - ps[1]) < 1e-5 && Math.abs(ps[1] - ps[2]) < 1e-5) ps = null;
      M.srt(p.scale, p.rot, p.pos, ps, local);
      if (par) M.mul(W[par.index], local, W[j.index]);
      else if (rootMtx) M.mul(rootMtx, local, W[j.index]);
      else W[j.index].set(local);
    }
    return W;
  }
  function restPose(model) { return model.joints.map((j) => ({ rot: j.rot.slice(), scale: j.scale.slice(), pos: j.pos.slice() })); }

  /** per-PObj skinning matrices for the current world matrices (pobj.c: SetupRigid/SharedVtx/EnvelopeModelMtx) */
  function pobjMatrices(p, W, cache) {
    const own = p.owner;
    if (p.type !== POBJ.ENVELOPE) {
      const out = [W[own.index]];
      if (p.type === POBJ.SKIN && p.joint) out.push(W[p.joint.index]);
      return out;
    }
    // "right": maps model space back into the owner joint when the owner isn't the skeleton root
    let right = null;
    if (!(own.flags & JOBJ.SKELETON_ROOT)) {
      const x = own.skeleton;
      if (x === own) right = own.inv ? M.inv(own.inv) : null;
      else if (x && (x.flags & JOBJ.SKELETON_ROOT)) right = M.mul(M.inv(W[x.index]), W[own.index]);
      else if (x) right = M.mul(M.inv(M.mul(W[x.index], x.inv || M.ident())), W[own.index]);
    }
    const out = [];
    for (const env of p.envelopes) {
      let m;
      if (env.length === 1 && env[0][1] >= 1 - 1e-6) {
        const j = env[0][0];
        m = right ? M.mul(W[j.index], j.inv || M.ident()) : W[j.index];
      } else {
        m = new Float32Array(16);
        for (const [j, w] of env) { if (!j) continue; M.addScaled(m, M.mul(W[j.index], j.inv || M.ident(), cache), w); }
      }
      if (right) m = M.mul(m, right);
      out.push(m);
    }
    return out;
  }

  // ---------------------------------------------------------------- animation (FigaTree + FObj keyframes)
  function loadFigatree(ar) {
    const e = Object.entries(ar.roots).find(([n]) => n.endsWith('figatree'));
    if (!e) return null;
    const off = e[1];
    const ft = { type: ar.u32(off), flags: ar.u32(off + 4), frames: ar.f32(off + 8), joints: [] };
    const nodes = ar.ptr(off + 0xc), tracks = ar.ptr(off + 0x10);
    let ti = 0;
    for (let k = 0; nodes != null; k++) {
      const n = ar.s8(nodes + k); if (n === -1) break;
      const list = [];
      for (let q = 0; q < n; q++, ti++) {
        const t = tracks + ti * 0xc;
        const ad = ar.ptr(t + 8);
        list.push({ length: ar.u16(t), start: ar.s16(t + 2), type: ar.u8(t + 4), fv: ar.u8(t + 5), fs: ar.u8(t + 6), data: ad == null ? new Uint8Array(0) : ar.bytes.subarray(0x20 + ad, 0x20 + ad + ar.u16(t)) });
      }
      ft.joints.push(list);
    }
    return ft;
  }
  // FObj values are little-endian, unlike the rest of the archive (fobj.c parseFloat)
  function parseVal(f, frac) {
    const d = f.d;
    if ((frac & 0xe0) === 0) { const v = new DataView(d.buffer, d.byteOffset + f.ad, 4).getFloat32(0, true); f.ad += 4; return v; }
    const den = 1 << (frac & 0x1f);
    let num;
    switch (frac & 0xe0) {
      case 0x60: num = (d[f.ad] << 24) >> 24; f.ad += 1; break; // s8
      case 0x80: num = d[f.ad]; f.ad += 1; break; // u8
      case 0x20: num = (((d[f.ad + 1] << 24) >> 16) | d[f.ad]); f.ad += 2; break; // s16
      case 0x40: num = (d[f.ad + 1] << 8) | d[f.ad]; f.ad += 2; break; // u16
      default: return 0;
    }
    return num / den;
  }
  function hermite(fterm, time, p0, p1, d0, d1) {
    const t2 = time * time, T2 = fterm * fterm, t2T = t2 * fterm, t3T2 = T2 * (t2 * time), t3T3 = 2 * t3T2 * fterm, t2T2 = 3 * t2 * T2;
    return d1 * (t3T2 - t2T) + d0 * (time + (t3T2 - t2T) - t2T) + p0 * (1 + (t3T3 - t2T2)) + p1 * (-t3T3 + t2T2);
  }
  /** value of one track at `frame`: a faithful port of HSD_FObjReqAnim + HSD_FObjInterpretAnim(rate = frame) */
  function evalTrack(tr, frame) {
    const f = { d: tr.data, ad: 0, time: tr.start + frame, op: 0, opI: 0, flags: 0, nb: 0, fterm: 0, p0: 0, p1: 0, d0: 0, d1: 0 };
    if (f.time < 0) return null;
    let last = null, fterm = 0, state = 1;
    const len = tr.data.length;
    const launch = () => { if (f.flags & 0x40) { f.opI = f.op; f.flags = (f.flags & ~0x40) | 0x80; f.p0 = f.p1; } };
    const update = () => {
      switch (f.opI) {
        case 6: if (f.flags & 0x80) { f.flags &= ~0x80; last = f.p0; } return;
        case 1: last = f.time >= f.fterm ? f.p1 : f.p0; return;
        case 2:
          if (f.flags & 0x20) { f.flags &= ~0x20; if (f.fterm !== 0) f.d0 = (f.p1 - f.p0) / f.fterm; else { f.d0 = 0; f.p0 = f.p1; } }
          last = f.d0 * f.time + f.p0; return;
        case 3: case 4: case 5: last = f.fterm !== 0 ? hermite(1 / f.fterm, f.time, f.p0, f.p1, f.d0, f.d1) : f.p1; return;
      }
    };
    const loadData = (st) => {
      for (;;) {
        if (f.ad >= len) return 6;
        f.opI = f.op;
        if (f.nb === 0) {
          const b = f.d[f.ad++]; f.op = b & 15;
          let nb = ((b >> 4) & 7) + 1;
          if (b & 0x80) { let sh = 3, x; do { x = f.d[f.ad++]; nb += (x & 0x7f) << sh; sh += 7; } while (x & 0x80); }
          f.nb = nb;
        }
        f.nb--;
        switch (f.op) {
          case 1: case 2: f.p0 = f.p1; f.p1 = parseVal(f, tr.fv); if (f.opI !== 5) { f.d0 = f.d1; f.d1 = 0; } break;
          case 3: f.p0 = f.p1; f.d0 = f.d1; f.p1 = parseVal(f, tr.fv); f.d1 = 0; break;
          case 4: f.p0 = f.p1; f.p1 = parseVal(f, tr.fv); f.d0 = f.d1; f.d1 = parseVal(f, tr.fs); break;
          case 5: f.d0 = f.d1; f.d1 = parseVal(f, tr.fs); continue; // slope only: keep loading
          case 6: launch(); f.p1 = parseVal(f, tr.fv); f.flags |= 0x40; break;
          default: return 0;
        }
        return st === 1 ? 3 : 4;
      }
    };
    for (let guard = 0; guard < 100000; guard++) {
      switch (state) {
        case 6: f.time += fterm; launch(); update(); return last;
        case 1: case 2: state = loadData(state); if (state === 0) return last; break;
        case 3:
          if (f.flags & 0x80) update();
          if (f.ad >= len) { state = 6; break; }
          { let w = 0, sh = 0, x; do { x = f.d[f.ad++]; w |= (x & 0x7f) << sh; sh += 7; } while (x & 0x80); f.fterm = w; }
          f.flags |= 0x20; state = 2; break;
        case 4:
          if (f.fterm <= f.time) { state = 3; fterm = f.fterm; f.time -= f.fterm; break; }
          update(); return last;
        default: return last;
      }
    }
    return last;
  }
  // HSD_A_J_* track types → pose channel
  const CH = { 1: ['rot', 0], 2: ['rot', 1], 3: ['rot', 2], 5: ['pos', 0], 6: ['pos', 1], 7: ['pos', 2], 8: ['scale', 0], 9: ['scale', 1], 10: ['scale', 2] };
  function applyFigatree(ft, model, pose, frame) {
    const n = Math.min(ft.joints.length, model.joints.length);
    for (let j = 0; j < n; j++) {
      for (const tr of ft.joints[j]) {
        const ch = CH[tr.type]; if (!ch) continue;
        const v = evalTrack(tr, frame);
        if (v != null && isFinite(v)) pose[j][ch[0]][ch[1]] = v;
      }
    }
    return pose;
  }

  // ---------------------------------------------------------------- fighter data (PlXx.dat → ftData)
  // length in words of fighter script commands 10..58 (ftaction.c: ftAction_803C0870)
  const CMD_LEN = [5, 5, 1, 1, 1, 1, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 1, 1, 1, 7, 4, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 2, 1, 4];
  function loadFighterData(ar) {
    const fd = ar.root('ftData');
    if (fd == null) throw new Error('no ftData root');
    const attrs = ar.ptr(fd);
    const sa = ar.ptr(fd + 0xc), bl = ar.ptr(fd + 0x10);
    const out = {
      modelScale: attrs != null ? ar.f32(attrs + 0x8c) : 1, parts: null,
      /** Fighter_WaitAnimData entry k: name, animation byte range in PlXxAJ.dat, flags */
      subaction(k) {
        if (sa == null || k < 0) return null;
        const o = sa + k * 0x18;
        if (0x20 + o + 0x18 > ar.bytes.length) return null;
        return { name: ar.str(ar.ptr(o)), animOff: ar.u32(o + 4), animSize: ar.u32(o + 8), script: ar.ptr(o + 0xc), flags: ar.u32(o + 0x10) };
      },
      /** model-part visibility events in subaction k's script: [[frame, op, model, variant]] (ftaction.c / lbcommand.c) */
      partEvents(k) {
        if (!this._pe) this._pe = new Map();
        if (this._pe.has(k)) return this._pe.get(k);
        const ev = [];
        const s = this.subaction(k);
        let p = s ? s.script : null, t = 0;
        const stack = [], loops = [];
        for (let guard = 0; p != null && guard < 4000 && t < 2000; guard++) {
          if (0x20 + p + 4 > ar.bytes.length) break;
          const w = ar.u32(p), op = w >>> 26, v = w & 0x3ffffff;
          if (op === 0 || op === 8) break; // end / wait for the animation to finish
          if (op === 1) { t += v; p += 4; continue; } // synchronous timer
          if (op === 2) { t = Math.max(t, v); p += 4; continue; } // asynchronous timer
          if (op === 3) { loops.push({ at: p + 4, n: v }); p += 4; continue; }
          if (op === 4) { const l = loops[loops.length - 1]; if (l && --l.n > 0) p = l.at; else { loops.pop(); p += 4; } continue; }
          if (op === 5) { stack.push(p + 8); p = ar.ptr(p + 4); continue; }
          if (op === 6) { p = stack.length ? stack.pop() : null; continue; }
          if (op === 7) { p = ar.ptr(p + 4); continue; }
          if (op === 9) { p += 4; continue; }
          if (op < 10 || op - 10 >= CMD_LEN.length) break;
          if (op === 31) ev.push([t, 31, (w << 6) >> 25, (w << 13) >> 13]); // set part: s7 model, s19 variant
          else if (op === 32 || op === 33) ev.push([t, op, 0, 0]); // restore defaults / hide all variants
          p += CMD_LEN[op - 10] * 4;
        }
        this._pe.set(k, ev);
        return ev;
      },
      /** frames the game blends into subaction k (ftData->x10, u8[2] per subaction) */
      blendFrames(k) { return bl == null || k < 0 ? 0 : ar.u8(bl + k * 2); },
    };
    // parts visibility (FtPartsDesc at ftData->x8)
    const x8 = ar.ptr(fd + 8);
    if (x8 != null) {
      const modelNum = ar.u32(x8), vt = ar.ptr(x8 + 4);
      out.parts = { modelNum, table: (costume, k) => {
        if (vt == null) return null;
        const row = (c) => ar.ptr(vt + c * 16 + k * 4);
        const lp = row(costume) != null ? row(costume) : row(0);
        if (lp == null) return null;
        const models = [];
        for (let i = 0; i < modelNum; i++) {
          const cnt = ar.s32(lp + i * 8), arr = ar.ptr(lp + i * 8 + 4), variants = [];
          for (let j = 0; j < cnt && arr != null; j++) {
            const n = ar.s32(arr + j * 8), ip = ar.ptr(arr + j * 8 + 4), idx = [];
            for (let q = 0; q < n && ip != null; q++) idx.push(ar.u8(ip + q));
            variants.push(idx);
          }
          models.push(variants);
        }
        return models;
      } };
    }
    return out;
  }

  // ---------------------------------------------------------------- main.dol tables
  // Addresses are the US 1.02 (GALE01 rev 2) symbols from the decomp's config/GALE01/symbols.txt.
  const DOL_SYMS = { motionStateList: 0x803c2800, characterStateTables: 0x803c12e0, costumeStrings: 0x803c2360 };
  class Dol {
    constructor(buf) {
      this.dv = new DataView(buf); this.bytes = new Uint8Array(buf);
      this.secs = [];
      for (let k = 0; k < 18; k++) {
        const off = this.dv.getUint32(k * 4), addr = this.dv.getUint32(0x48 + k * 4), size = this.dv.getUint32(0x90 + k * 4);
        if (off && size) this.secs.push({ off, addr, size });
      }
    }
    at(va) { for (const s of this.secs) if (va >= s.addr && va < s.addr + s.size) return s.off + (va - s.addr); return -1; }
    u32(va) { const o = this.at(va); return o < 0 ? 0 : this.dv.getUint32(o); }
    s32(va) { const o = this.at(va); return o < 0 ? 0 : this.dv.getInt32(o); }
    cstr(va) { let o = this.at(va), s = '', b; if (o < 0) return ''; while ((b = this.bytes[o++])) s += String.fromCharCode(b); return s; }
    /** anim_id (subaction index) for an action state, or -1 */
    animId(kind, action) {
      if (action < 0x155) return this.s32(DOL_SYMS.motionStateList + action * 0x20);
      const tbl = this.u32(DOL_SYMS.characterStateTables + kind * 4);
      return tbl ? this.s32(tbl + (action - 0x155) * 0x20) : -1;
    }
    costume(kind, costume) {
      const arr = this.u32(DOL_SYMS.costumeStrings + kind * 4);
      if (!arr) return null;
      const e = arr + costume * 12;
      const file = this.cstr(this.u32(e)), joint = this.cstr(this.u32(e + 4));
      return /^Pl\w\w\w*\.dat$/.test(file) ? { file, joint } : null;
    }
  }

  // Default model-part variants each fighter shows (from each character's *_Init_OnDeath in the decomp):
  // model index → variant (-1 = hidden). Keyed by internal fighter kind.
  function defaultVariants(kind, costume) {
    const T = {
      0: { 0: 0 }, 1: { 0: 0 }, 2: { 0: 0 }, 3: { 0: 0 }, 4: { 0: 0, 1: 0 }, 5: { 0: 0 }, 6: { 0: 0, 1: 0, 2: 0 }, 7: { 0: 0, 1: -1 },
      8: { 0: 0 }, 10: { 0: 0, 1: 0 }, 11: { 0: 0, 1: 0 }, 12: { 0: 0, 1: 0 }, 13: { 0: 0 }, 14: { 0: 0 }, 15: { 0: 0 }, 16: { 0: 0 }, 17: { 0: 0 },
      18: { 0: 0, 1: 0 }, 19: { 0: 0, 1: 0 }, 20: { 0: 0, 1: 0, 2: 0 }, 21: { 0: 0 }, 22: { 0: 0 }, 24: { 0: 0, 1: -1, 2: 0, 3: 0 }, 25: { 0: 0, 1: -1 }, 26: { 0: 0, 1: 0, 2: -1 },
    };
    if (kind === 9) return costume === 1 ? { 0: 0, 2: 0, 3: -1, 4: 0, 1: -1, 5: 0, 6: -1 } : { 0: 0, 2: 0, 3: -1, 4: 0, 1: 0, 5: -1, 6: 0 };
    if (kind === 23) return { 0: 0, 1: costume === 1 ? 0 : -1, 2: costume === 2 ? 0 : -1, 3: costume === 3 ? 0 : -1 };
    return T[kind] || {};
  }
  /** part selection (model → variant) at frame `frame` of subaction animId: the defaults, changed by the script's part events */
  function partSelection(fd, kind, costume, animId, frame) {
    const def = defaultVariants(kind, costume);
    if (animId == null || animId < 0) return def;
    const ev = fd.partEvents(animId);
    if (!ev.length) return def;
    let sel = def;
    for (const [t, op, m, v] of ev) {
      if (t > frame) break;
      if (sel === def) sel = Object.assign({}, def);
      if (op === 31) sel[m] = v;
      else if (op === 32) sel = Object.assign({}, def);
      else if (op === 33) { for (let i = 0; i < (fd.parts ? fd.parts.modelNum : 0); i++) sel[i] = -1; }
    }
    return sel;
  }
  /** set of DObj indices hidden by the parts-visibility tables (ftparts.c: 8007487C / 80074B6C) */
  function hiddenDObjs(fd, kind, costume, selection) {
    const hidden = new Set();
    if (!fd.parts) return hidden;
    const sel = selection || defaultVariants(kind, costume);
    for (let k = 0; k < 4; k++) {
      const models = fd.parts.table(costume, k); if (!models) continue;
      models.forEach((variants, i) => variants.forEach((idx, j) => {
        const show = k === 0 && (sel[i] == null ? -1 : sel[i]) === j;
        for (const d of idx) if (!show) hidden.add(d);
      }));
    }
    // a DObj listed as shown in lookup 0 must win over the hide pass
    const models = fd.parts.table(costume, 0);
    const shown = new Set();
    if (models) models.forEach((variants, i) => { const v = sel[i] == null ? -1 : sel[i]; if (v >= 0 && variants[v]) for (const d of variants[v]) { hidden.delete(d); shown.add(d); } });
    // Game & Watch keeps his held items (hammer, torch, sleep Zs, …) in the model outside the parts tables; show only the selected poses
    if (kind === 24 && fd.dobjCount) for (let d = 0; d < fd.dobjCount; d++) if (!shown.has(d)) hidden.add(d);
    return hidden;
  }

  // ---------------------------------------------------------------- AnimJoint / MatAnimJoint (stages)
  // aobj.c / fobj.c: an AObjDesc holds flags, an end frame and a list of FObjDescs (one keyframe track each)
  const AOBJ_LOOP = 1 << 29;
  function loadAObj(ar, off) {
    if (off == null) return null;
    const tracks = [];
    for (let f = ar.ptr(off + 8); f != null; f = ar.ptr(f)) {
      const len = ar.u32(f + 4), ad = ar.ptr(f + 0x10);
      tracks.push({ length: len, start: ar.f32(f + 8), type: ar.u8(f + 0xc), fv: ar.u8(f + 0xd), fs: ar.u8(f + 0xe),
        data: ad == null ? new Uint8Array(0) : ar.bytes.subarray(0x20 + ad, 0x20 + ad + len) });
    }
    return tracks.length ? { flags: ar.u32(off), end: ar.f32(off + 4), tracks } : null;
  }
  const aobjFrame = (ao, frame, loop) => (ao.end > 0 ? ((ao.flags & AOBJ_LOOP) || loop ? frame % ao.end : Math.min(frame, ao.end)) : frame);
  /** walk an anim tree (child +0, next +4) in step with the joint tree */
  function walkJoints(ar, off, model, fn) {
    const visit = (a, j) => {
      fn(a, j);
      let c = ar.ptr(a);
      for (const ch of j.children) { if (c == null) break; visit(c, ch); c = ar.ptr(c + 4); }
    };
    if (off != null && model.joints.length) visit(off, model.joints[0]);
  }
  /** HSD_AnimJoint: per joint, an AObj with rotation/translation/scale tracks */
  function loadAnimJoint(ar, off, model) {
    const joints = new Array(model.joints.length).fill(null);
    let end = 0;
    walkJoints(ar, off, model, (a, j) => { const ao = loadAObj(ar, ar.ptr(a + 8)); if (ao) { joints[j.index] = ao; end = Math.max(end, ao.end); } });
    return { joints, end };
  }
  function applyAnimJoint(aj, pose, frame, loop) {
    for (let k = 0; k < aj.joints.length; k++) {
      const ao = aj.joints[k]; if (!ao || !pose[k]) continue;
      const f = aobjFrame(ao, frame, loop);
      for (const tr of ao.tracks) {
        const ch = CH[tr.type]; if (!ch) continue;
        const v = evalTrack(tr, f);
        if (v != null && isFinite(v)) pose[k][ch[0]][ch[1]] = v;
      }
    }
    return pose;
  }
  /** HSD_MatAnimJoint: per DObj, material colour/alpha tracks and texture animations (UV scroll, image swaps) */
  function loadMatAnimJoint(ar, off, model) {
    const byDObj = new Map(), images = new Map();
    const image = (imgOff, tlOff) => {
      const key = imgOff + ':' + tlOff;
      if (!images.has(key)) {
        const w = ar.u16(imgOff + 4), h = ar.u16(imgOff + 6), fmt = ar.u32(imgOff + 8), data = ar.ptr(imgOff);
        let tlut = null;
        if (tlOff != null) {
          const lp = ar.ptr(tlOff), n = ar.u16(tlOff + 0xc), arr = new Uint16Array(n);
          for (let k = 0; k < n; k++) arr[k] = ar.u16(lp + k * 2);
          tlut = { fmt: ar.u32(tlOff + 4), n, data: arr };
        }
        images.set(key, { w, h, fmt, key: 'ma' + key, rgba: data == null ? new Uint8Array(w * h * 4) : decodeTexture(ar.bytes.subarray(0x20 + data), w, h, fmt, tlut) });
      }
      return images.get(key);
    };
    walkJoints(ar, off, model, (a, j) => {
      let m = ar.ptr(a + 8);
      for (const d of j.dobjs) {
        if (m == null) break;
        const mat = loadAObj(ar, ar.ptr(m + 4)), tex = [];
        for (let t = ar.ptr(m + 8); t != null; t = ar.ptr(t)) {
          const ao = loadAObj(ar, ar.ptr(t + 8)); if (!ao) continue;
          const it = ar.ptr(t + 0xc), tt = ar.ptr(t + 0x10), ni = ar.u16(t + 0x14), nt = ar.u16(t + 0x16);
          const imgs = [];
          for (let k = 0; k < ni && it != null; k++) { const io = ar.ptr(it + k * 4); imgs.push(io == null ? null : { off: io, tl: tt != null && k < nt ? ar.ptr(tt + k * 4) : null }); }
          tex.push({ id: ar.u32(t + 4), ao, imgs, image: (k) => (imgs[k] ? image(imgs[k].off, imgs[k].tl) : null) });
        }
        if (mat || tex.length) byDObj.set(d.index, { mat, tex });
        m = ar.ptr(m);
      }
    });
    return byDObj;
  }
  /** material/texture state for a DObj at `frame`: {alpha, diffuse, tex: {id: {trans, scale, img}}} */
  function matAnimState(ma, frame) {
    const st = { alpha: null, diffuse: null, tex: {} };
    if (ma.mat) {
      const f = aobjFrame(ma.mat, frame, true);
      for (const tr of ma.mat.tracks) {
        const v = evalTrack(tr, f); if (v == null || !isFinite(v)) continue;
        if (tr.type === 10) st.alpha = v;
        else if (tr.type >= 4 && tr.type <= 6) { st.diffuse = st.diffuse || [null, null, null]; st.diffuse[tr.type - 4] = v; }
      }
    }
    for (const t of ma.tex) {
      const f = aobjFrame(t.ao, frame, true), s = { trans: [null, null], scale: [null, null], img: null };
      for (const tr of t.ao.tracks) {
        const v = evalTrack(tr, f); if (v == null || !isFinite(v)) continue;
        if (tr.type === 1) s.img = t.image(Math.max(0, Math.round(v)));
        else if (tr.type === 2 || tr.type === 3) s.trans[tr.type - 2] = v;
        else if (tr.type === 4 || tr.type === 5) s.scale[tr.type - 4] = v;
      }
      st.tex[t.id] = s;
    }
    return st;
  }

  // ---------------------------------------------------------------- stages (Gr*.dat → map_head)
  /** a stage file's model groups: each a joint tree with its animations (ground.c / grdisplay.c) */
  function loadStage(ar) {
    const head = ar.roots.map_head;
    if (head == null) throw new Error('no map_head in the stage file');
    const list = ar.ptr(head + 8), n = ar.u32(head + 12), groups = [];
    for (let k = 0; k < n; k++) {
      const o = list + k * 0x34, root = ar.ptr(o);
      if (root == null) { groups.push(null); continue; }
      const model = loadModel(ar, root);
      const ptrs = (p) => { const out = []; if (p != null) for (let q = 0; ar.ptr(p + q * 4) != null; q++) out.push(ar.ptr(p + q * 4)); return out; };
      const anims = ptrs(ar.ptr(o + 4)), mats = ptrs(ar.ptr(o + 8));
      groups.push({
        index: k, model,
        anim: (i) => (anims[i] != null ? loadAnimJoint(ar, anims[i], model) : null), nAnims: anims.length,
        matAnim: (i) => (mats[i] != null ? loadMatAnimJoint(ar, mats[i], model) : null), nMatAnims: mats.length,
      });
    }
    return groups;
  }

  return { Archive, Dol, M, JOBJ, POBJ, loadModel, loadFigatree, loadFighterData, restPose, worldMatrices, pobjMatrices, applyFigatree, evalTrack, hiddenDObjs, partSelection, decodeTexture,
    loadAnimJoint, applyAnimJoint, loadMatAnimJoint, matAnimState, loadStage };
})();
