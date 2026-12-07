/* 3D replay rendering with the real character models and animations from the user's own Melee ISO.
   Renders with WebGL2 into an offscreen canvas that the 2D Renderer composites under its overlays (HUD, meters,
   hit effects), so everything else (export, frame stepping) keeps working. Formats: see hsd.js. */
const Viewer3D = (() => {
  // ---------------------------------------------------------------- shared assets
  const fileCache = new Map();
  function file(name) {
    if (!fileCache.has(name)) {
      const p = App.api('/api/iso/file?name=' + encodeURIComponent(name), { raw: true })
        .then((r) => { if (!r.ok) throw new Error(name + ' is not on the disc'); return r.arrayBuffer(); });
      p.catch(() => fileCache.delete(name));
      fileCache.set(name, p);
    }
    return fileCache.get(name);
  }
  let isoInfo = null, lastIso = null;
  async function available(force) {
    if (!isoInfo || force) {
      isoInfo = await App.api('/api/iso/info').catch((e) => ({ ok: false, error: e.message }));
      if (isoInfo.ok && isoInfo.path !== lastIso) { lastIso = isoInfo.path; fileCache.clear(); charCache.clear(); dolP = null; } // a different disc
      // the main.dol table addresses in hsd.js are NTSC 1.02's
      if (isoInfo.ok && !(isoInfo.gameId === 'GALE01' && isoInfo.revision === 2)) isoInfo = { ok: false, error: `3D models need an NTSC 1.02 Melee ISO (this one is ${isoInfo.gameId} rev ${isoInfo.revision}).` };
    }
    return isoInfo;
  }
  let dolP = null;
  const dol = () => dolP || (dolP = file('main.dol').then((b) => new HSD.Dol(b)).catch((e) => { dolP = null; throw e; }));
  const charCache = new Map();
  function loadChar(kind, costume) {
    const key = kind + '/' + costume;
    if (!charCache.has(key)) {
      const p = (async () => {
        const D = await dol();
        const cs = D.costume(kind, costume) || D.costume(kind, 0);
        if (!cs) throw new Error('no model for fighter ' + kind);
        const code = cs.file.slice(2, 4);
        const [mb, db, ab] = await Promise.all([file(cs.file), file('Pl' + code + '.dat'), file('Pl' + code + 'AJ.dat')]);
        const ma = new HSD.Archive(mb);
        const root = ma.roots[cs.joint] != null ? ma.roots[cs.joint] : ma.root('Ply');
        const model = HSD.loadModel(ma, root);
        const fd = HSD.loadFighterData(new HSD.Archive(db));
        fd.dobjCount = model.dobjs.length;
        return { kind, costume, model, fd, aj: ab, anims: new Map(), hidden: HSD.hiddenDObjs(fd, kind, costume), D, rest: HSD.restPose(model) };
      })();
      p.catch((e) => console.warn('3D model', key, e));
      charCache.set(key, p);
    }
    return charCache.get(key);
  }
  // stage files on the disc, by the replay's stage id
  const STAGE_FILES = { 2: 'GrIz.dat', 3: 'GrPs.dat', 8: 'GrSt.dat', 28: 'GrOp.dat', 31: 'GrNBa.dat', 32: 'GrNLa.dat' };
  const stageCache = new Map();
  function loadStage(stageId) {
    const name = STAGE_FILES[stageId];
    if (!name) return Promise.reject(new Error('no stage model for stage ' + stageId));
    if (!stageCache.has(name)) {
      const p = file(name).then((b) => {
        const ar = new HSD.Archive(b);
        // grGroundParam's first value scales the whole stage model (Battlefield 0.8, Yoshi's Story 0.7, …)
        const gp = ar.roots.grGroundParam, scale = gp != null && ar.f32(gp) > 0.05 ? ar.f32(gp) : 1;
        const groups = HSD.loadStage(ar).map((g) => {
          if (!g || !g.model.dobjs.some((d) => d.pobjs.some((p) => p.geo && p.geo.count))) return g && { ...g, empty: true };
          // parts that ride along a path (Yoshi's Story's cloud) are left out
          if (g.model.joints.some((j) => j.flags & HSD.JOBJ.SPLINE)) return { ...g, empty: true };
          return { ...g, aj: g.anim(0), ma: g.matAnim(0), rest: HSD.restPose(g.model) };
        });
        return { name, stageId, groups, scale };
      });
      p.catch(() => stageCache.delete(name));
      stageCache.set(name, p);
    }
    return stageCache.get(name);
  }
  function figatree(ch, animId) {
    if (ch.anims.has(animId)) return ch.anims.get(animId);
    let ft = null;
    const sa = ch.fd.subaction(animId);
    if (sa && sa.animSize > 0 && sa.animOff + sa.animSize <= ch.aj.byteLength) {
      try { ft = HSD.loadFigatree(new HSD.Archive(ch.aj, sa.animOff, sa.animSize)); if (ft) ft.saFlags = sa.flags; } catch (e) { ft = null; }
    }
    ch.anims.set(animId, ft);
    return ft;
  }

  // ---------------------------------------------------------------- poses
  const copyPose = (src, dst) => { for (let k = 0; k < src.length; k++) { const s = src[k], d = dst[k]; d.rot[0] = s.rot[0]; d.rot[1] = s.rot[1]; d.rot[2] = s.rot[2]; d.scale[0] = s.scale[0]; d.scale[1] = s.scale[1]; d.scale[2] = s.scale[2]; d.pos[0] = s.pos[0]; d.pos[1] = s.pos[1]; d.pos[2] = s.pos[2]; } return dst; };
  const newPose = (ch) => ch.rest.map((p) => ({ rot: p.rot.slice(), scale: p.scale.slice(), pos: p.pos.slice() }));
  /** animation pose for action/frame, without the root transform */
  function animPose(ch, action, frame, out) {
    copyPose(ch.rest, out);
    const id = ch.D.animId(ch.kind, action);
    const ft = id >= 0 ? figatree(ch, id) : null;
    if (!ft) return { out, id, ft: null };
    let f = Math.max(0, frame);
    if (ft.frames > 0 && f > ft.frames) f = f % ft.frames; // looping animations
    HSD.applyFigatree(ft, ch.model, out, f);
    // root motion: the game moves the fighter by TransN's translation and zeroes it on the model (ftanim.c)
    if ((ft.saFlags & 0x80000000) && out[1]) out[1].pos[0] = out[1].pos[1] = out[1].pos[2] = 0;
    return { out, id, ft };
  }
  /** hidden DObjs for this animation frame (default parts, changed by the subaction script; e.g. Game & Watch's poses) */
  function hiddenAt(ch, animId, frame) {
    let sel;
    try { sel = HSD.partSelection(ch.fd, ch.kind, ch.costume, animId, Math.max(0, frame || 0)); } catch (e) { return ch.hidden; }
    const key = JSON.stringify(sel);
    if (!ch.hiddenSets) ch.hiddenSets = new Map();
    let h = ch.hiddenSets.get(key);
    if (!h) { h = HSD.hiddenDObjs(ch.fd, ch.kind, ch.costume, sel); ch.hiddenSets.set(key, h); }
    return h;
  }
  const lerpAng =(a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
  function blendPose(a, b, t) { // a ← a→b by t
    for (let k = 0; k < a.length; k++) for (let c = 0; c < 3; c++) {
      a[k].rot[c] = lerpAng(a[k].rot[c], b[k].rot[c], t);
      a[k].pos[c] += (b[k].pos[c] - a[k].pos[c]) * t;
      a[k].scale[c] += (b[k].scale[c] - a[k].scale[c]) * t;
    }
  }

  // ---------------------------------------------------------------- GL helpers
  const VS = `#version 300 es
    layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUV0; layout(location=3) in vec2 aUV1; layout(location=4) in vec4 aCol;
    uniform mat4 uVP; uniform mat4 uModel;
    out vec3 vN; out vec2 vUV0; out vec2 vUV1; out vec4 vCol;
    void main() { vN = mat3(uModel) * aNrm; vUV0 = aUV0; vUV1 = aUV1; vCol = aCol; gl_Position = uVP * uModel * vec4(aPos, 1.0); }`;
  const FS = `#version 300 es
    precision highp float;
    in vec3 vN; in vec2 vUV0; in vec2 vUV1; in vec4 vCol;
    uniform vec4 uDiffuse; uniform vec4 uAmbient; uniform vec4 uSpecular; uniform float uShine;
    uniform int uDiffSrc; uniform int uAlphaSrc; uniform int uLit; uniform int uSpec; uniform int uNTex;
    uniform sampler2D uT0; uniform sampler2D uT1; uniform sampler2D uT2; uniform sampler2D uT3;
    uniform ivec4 uTSrc; uniform ivec4 uTCop; uniform ivec4 uTAop; uniform ivec4 uTLight; uniform vec4 uTBlend;
    uniform vec4 uTXf0; uniform vec4 uTXf1; uniform vec4 uTXf2; uniform vec4 uTXf3;
    uniform float uFlash; uniform vec4 uRim; uniform vec4 uTint; uniform float uAlphaMul; uniform float uAlphaRef; uniform int uOpaque;
    out vec4 o;
    vec2 coord(int src, vec4 xf, vec3 N) {
      vec2 uv = src == 1 ? vUV1 : vUV0;
      if (src == 2) uv = N.xy * vec2(0.5, -0.5) + 0.5;
      return uv * xf.xy + xf.zw;
    }
    vec4 tex(int k, vec3 N) {
      if (k == 0) return texture(uT0, coord(uTSrc.x, uTXf0, N));
      if (k == 1) return texture(uT1, coord(uTSrc.y, uTXf1, N));
      if (k == 2) return texture(uT2, coord(uTSrc.z, uTXf2, N));
      return texture(uT3, coord(uTSrc.w, uTXf3, N));
    }
    vec3 cop(int op, vec3 c, vec4 t, float b) {
      if (op == 1) return mix(c, t.rgb, t.a);
      if (op == 2) return mix(c, t.rgb, t.rgb);
      if (op == 3) return mix(c, t.rgb, b);
      if (op == 4) return c * t.rgb;
      if (op == 5) return t.rgb;
      if (op == 7) return c + t.rgb * t.a;
      if (op == 8) return c - t.rgb * t.a;
      return c;
    }
    float aop(int op, float a, float t, float b) {
      if (op == 1) return mix(a, t, t);
      if (op == 2) return mix(a, t, b);
      if (op == 3) return a * t;
      if (op == 4) return t;
      if (op == 6) return a + t;
      if (op == 7) return a - t;
      return a;
    }
    int at(ivec4 v, int k) { return k == 0 ? v.x : k == 1 ? v.y : k == 2 ? v.z : v.w; }
    float atf(vec4 v, int k) { return k == 0 ? v.x : k == 1 ? v.y : k == 2 ? v.z : v.w; }
    void main() {
      vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
      vec3 diff = uDiffSrc == 2 ? vCol.rgb : uDiffSrc == 3 ? vCol.rgb * uDiffuse.rgb : uDiffuse.rgb;
      float a = uAlphaSrc == 2 ? vCol.a : uAlphaSrc == 3 ? vCol.a * uDiffuse.a : uDiffuse.a;
      vec3 amb = uAmbient.rgb, spec = uSpecular.rgb, ext = vec3(-1.0);
      vec4 extT = vec4(0.0); int extOp = 0; float extB = 0.0;
      for (int k = 0; k < 4; k++) {
        if (k >= uNTex) break;
        vec4 t = tex(k, N); int L = at(uTLight, k), co = at(uTCop, k), ao = at(uTAop, k); float b = atf(uTBlend, k);
        if (L == 0 || (L & 1) != 0) { diff = cop(co, diff, t, b); a = aop(ao, a, t.a, b); }
        if ((L & 4) != 0) amb = cop(co, amb, t, b);
        if ((L & 2) != 0) spec = cop(co, spec, t, b);
        if ((L & 8) != 0) { extT = t; extOp = co; extB = b; }
      }
      vec3 c = diff;
      if (uLit == 1) {
        vec3 L1 = normalize(vec3(-0.35, 0.55, 0.75)), L2 = normalize(vec3(0.6, 0.15, 0.5));
        float d1 = max(dot(N, L1), 0.0), d2 = max(dot(N, L2), 0.0);
        c = diff * (0.42 + 0.62 * d1 + 0.22 * d2);
        if (uSpec == 1) { vec3 H = normalize(L1 + vec3(0.0, 0.0, 1.0)); c += spec * pow(max(dot(N, H), 0.0), max(uShine, 1.0)) * 0.6; }
      }
      if (extOp != 0) c = cop(extOp, c, extT, extB);
      if (a < uAlphaRef) discard;
      if (uOpaque == 1) a = 1.0;
      a *= uAlphaMul;
      float rim = pow(1.0 - abs(N.z), 2.2);
      c = mix(c, uTint.rgb, uTint.a);
      c += uRim.rgb * rim * uRim.a;
      c = mix(c, vec3(1.0), uFlash);
      o = vec4(clamp(c, 0.0, 1.0) * a, a);
    }`;
  function compile(gl) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const U = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let k = 0; k < n; k++) { const info = gl.getActiveUniform(p, k); U[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, U };
  }
  let texUid = 0;
  const FRONT_CW = true;
  const GW_TINT = [[0.04, 0.04, 0.05, 1], [0.32, 0.05, 0.05, 1], [0.05, 0.08, 0.3, 1], [0.05, 0.26, 0.07, 1]];
  const WRAP = (gl, w) => (w === 1 ? gl.REPEAT : w === 2 ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE);

  // ---------------------------------------------------------------- one fighter instance on the GPU
  class FighterGPU {
    constructor(gl, ch, texCache) {
      this.gl = gl; this.ch = ch;
      const meshes = [];
      let n = 0;
      for (const d of ch.model.dobjs) {
        if (!d.mobj) continue; // every part goes on the GPU: visibility changes per animation frame
        for (const p of d.pobjs) if (p.geo && p.geo.count) { meshes.push({ d, p, first: n, count: p.geo.count }); n += p.geo.count; }
      }
      this.n = n; this.meshes = meshes;
      const stat = new Float32Array(n * 8);
      for (const m of meshes) {
        const g = m.p.geo;
        for (let v = 0; v < g.count; v++) {
          const o = (m.first + v) * 8;
          stat[o] = g.uv0[v * 2]; stat[o + 1] = g.uv0[v * 2 + 1]; stat[o + 2] = g.uv1[v * 2]; stat[o + 3] = g.uv1[v * 2 + 1];
          stat[o + 4] = g.col[v * 4]; stat[o + 5] = g.col[v * 4 + 1]; stat[o + 6] = g.col[v * 4 + 2]; stat[o + 7] = g.col[v * 4 + 3];
        }
        m.mat = this.material(m.d.mobj, texCache);
        m.cull = m.p.flags & HSD.POBJ.CULLBACK ? 'back' : m.p.flags & HSD.POBJ.CULLFRONT ? 'front' : null;
      }
      this.dyn = new Float32Array(n * 6);
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      this.dbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.dbuf); gl.bufferData(gl.ARRAY_BUFFER, this.dyn.byteLength, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
      this.sbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.sbuf); gl.bufferData(gl.ARRAY_BUFFER, stat, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 0);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 32, 8);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 16);
      gl.bindVertexArray(null);
      this.pose = newPose(ch); this.pose2 = newPose(ch);
      this.W = ch.model.joints.map(() => new Float32Array(16));
      this.bbox = [0, 0, 0, 0];
    }
    material(mo, texCache) {
      const gl = this.gl, rm = mo.rendermode, mt = mo.mat || { diffuse: [1, 1, 1, 1], ambient: [0.5, 0.5, 0.5, 1], specular: [0, 0, 0, 1], alpha: 1, shininess: 1 };
      const tex = mo.tobjs.filter((t) => t.image && t.image.w && t.image.h).slice(0, 4).map((t) => {
        if (!t.image.uid) t.image.uid = ++texUid; // image keys are per-archive offsets: make them unique across characters
        const key = t.image.uid + ':' + t.wrapS + ':' + t.wrapT;
        if (!texCache.has(key)) {
          const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t.image.w, t.image.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, t.image.rgba);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, WRAP(gl, t.wrapS));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, WRAP(gl, t.wrapT));
          texCache.set(key, tx);
        }
        const coordMode = t.flags & 15;
        const sx = Math.abs(t.scale[0]) < 1e-9 ? 0 : (t.repS || 1) / t.scale[0], sy = Math.abs(t.scale[1]) < 1e-9 ? 0 : (t.repT || 1) / t.scale[1];
        return {
          id: t.id, tobj: t, key,
          tx: texCache.get(key), src: coordMode === 1 ? 2 : (t.src === 5 ? 1 : 0),
          cop: (t.flags >> 16) & 15, aop: (t.flags >> 20) & 15, light: (t.flags >> 4) & 31, blend: t.blending,
          xf: [sx, sy, -t.trans[0] * sx, -t.trans[1] * sy],
        };
      });
      const pe = mo.pe;
      const xlu = !!(rm & (1 << 30)) || !!(pe && pe.type === 1 && pe.dst !== 0);
      // alpha test: GX_GREATER/GEQUAL against ref0
      const atest = pe && (pe.acomp0 === 4 || pe.acomp0 === 6);
      const aref = atest ? Math.max(pe.ref0 / 255, 0.004) : (xlu ? 0.004 : -1);
      return {
        diffuse: [...mt.diffuse.slice(0, 3), mt.alpha], ambient: mt.ambient, specular: mt.specular, shine: mt.shininess,
        diffSrc: rm & 3, alphaSrc: ((rm >> 13) & 3) || (rm & 3), lit: rm & 4 ? 1 : 0, spec: rm & 8 ? 1 : 0, tex, xlu, aref, opaque: xlu ? 0 : 1,
      };
    }
    /** skin into the dynamic buffer; returns the world-space bounding box */
    skin(W) {
      const dyn = this.dyn, bb = this.bbox; bb[0] = bb[1] = Infinity; bb[2] = bb[3] = -Infinity;
      const tmp = new Float32Array(16), hidden = this.hidden;
      for (const m of this.meshes) {
        if (hidden && hidden.has(m.d.index)) continue;
        const g = m.p.geo, mats = HSD.pobjMatrices(m.p, W, tmp);
        for (let v = 0; v < g.count; v++) {
          const M = mats[g.mtx[v]] || mats[0];
          const px = g.pos[v * 3], py = g.pos[v * 3 + 1], pz = g.pos[v * 3 + 2];
          const nx = g.nrm[v * 3], ny = g.nrm[v * 3 + 1], nz = g.nrm[v * 3 + 2];
          const o = (m.first + v) * 6;
          const x = M[0] * px + M[4] * py + M[8] * pz + M[12], y = M[1] * px + M[5] * py + M[9] * pz + M[13];
          dyn[o] = x; dyn[o + 1] = y; dyn[o + 2] = M[2] * px + M[6] * py + M[10] * pz + M[14];
          dyn[o + 3] = M[0] * nx + M[4] * ny + M[8] * nz; dyn[o + 4] = M[1] * nx + M[5] * ny + M[9] * nz; dyn[o + 5] = M[2] * nx + M[6] * ny + M[10] * nz;
          if (x < bb[0]) bb[0] = x; if (x > bb[2]) bb[2] = x; if (y < bb[1]) bb[1] = y; if (y > bb[3]) bb[3] = y;
        }
      }
      const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.dbuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, dyn);
      return bb;
    }
    draw(sc, pass, fx) {
      const gl = this.gl, U = sc.prog.U;
      gl.bindVertexArray(this.vao);
      gl.uniformMatrix4fv(U.uModel, false, HSD.M.ident());
      gl.uniform1f(U.uFlash, fx.flash || 0); gl.uniform4fv(U.uRim, fx.rim || [0, 0, 0, 0]); gl.uniform4fv(U.uTint, fx.tint || [0, 0, 0, 0]); gl.uniform1f(U.uAlphaMul, fx.alpha == null ? 1 : fx.alpha);
      for (const m of this.meshes) {
        if (this.hidden && this.hidden.has(m.d.index)) continue;
        const mt = this.matFx ? this.matFx(m) || m.mat : m.mat;
        if (mt.alphaMul === 0) continue;
        if ((pass === 'xlu') !== (mt.xlu || (fx.alpha != null && fx.alpha < 1))) continue;
        sc.setMaterial(mt);
        if (m.cull) { gl.enable(gl.CULL_FACE); gl.cullFace(m.cull === 'back' ? gl.BACK : gl.FRONT); } else gl.disable(gl.CULL_FACE);
        gl.drawArrays(gl.TRIANGLES, m.first, m.count);
      }
      gl.disable(gl.CULL_FACE);
    }
    dispose() { const gl = this.gl; gl.deleteBuffer(this.dbuf); gl.deleteBuffer(this.sbuf); gl.deleteVertexArray(this.vao); }
  }

  // ---------------------------------------------------------------- animated models that aren't fighters (stage parts, items)
  function glTexture(gl, texCache, image, wrapS, wrapT) {
    if (!image.uid) image.uid = ++texUid;
    const key = image.uid + ':' + wrapS + ':' + wrapT;
    if (!texCache.has(key)) {
      const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, image.w, image.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, image.rgba);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, WRAP(gl, wrapS)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, WRAP(gl, wrapT));
      texCache.set(key, tx);
    }
    return texCache.get(key);
  }
  /** one model with an AnimJoint and MatAnimJoint, posed at a frame (stage model groups, items) */
  class AnimatedModel {
    constructor(sc, model, rest, aj, ma) {
      this.sc = sc; this.model = model; this.rest = rest; this.aj = aj; this.ma = ma;
      this.gpu = new FighterGPU(sc.gl, { model, rest }, sc.texCache);
      this.gpu.hidden = new Set(model.dobjs.filter((d) => d.owner.flags & HSD.JOBJ.HIDDEN).map((d) => d.index));
      this.pose = newPose({ rest }); this.W = model.joints.map(() => new Float32Array(16));
      this.states = new Map();
      if (ma && ma.size) this.gpu.matFx = (m) => this.material(m);
    }
    /** pose at `frame`; root: optional matrix for the whole model (items); edit(pose): last changes before matrices */
    update(frame, root, edit) {
      copyPose(this.rest, this.pose);
      if (this.aj) HSD.applyAnimJoint(this.aj, this.pose, frame, true);
      if (edit) edit(this.pose, this.model);
      HSD.worldMatrices(this.model, this.pose, root || null, this.W);
      this.frame = frame; this.states.clear();
      return this.gpu.skin(this.W);
    }
    material(m) {
      const ma = this.ma.get(m.d.index); if (!ma) return null;
      let s = this.states.get(m.d.index);
      if (!s) { s = HSD.matAnimState(ma, this.frame); this.states.set(m.d.index, s); }
      const base = m.mat, mt = Object.assign({}, base);
      if (s.alpha != null || s.diffuse) {
        const d = base.diffuse.slice();
        if (s.diffuse) for (let k = 0; k < 3; k++) if (s.diffuse[k] != null) d[k] = s.diffuse[k];
        if (s.alpha != null) { d[3] = Math.max(0, Math.min(1, s.alpha)); if (d[3] < 0.999) { mt.xlu = true; mt.opaque = 0; mt.aref = Math.max(mt.aref, 0.004); } if (d[3] <= 0.002) mt.alphaMul = 0; }
        mt.diffuse = d;
      }
      mt.tex = base.tex.map((e) => {
        const ts = s.tex[e.id]; if (!ts) return e;
        const t = e.tobj;
        const tr = [ts.trans[0] != null ? ts.trans[0] : t.trans[0], ts.trans[1] != null ? ts.trans[1] : t.trans[1]];
        const scl = [ts.scale[0] != null ? ts.scale[0] : t.scale[0], ts.scale[1] != null ? ts.scale[1] : t.scale[1]];
        const sx = Math.abs(scl[0]) < 1e-9 ? 0 : (t.repS || 1) / scl[0], sy = Math.abs(scl[1]) < 1e-9 ? 0 : (t.repT || 1) / scl[1];
        return Object.assign({}, e, { xf: [sx, sy, -tr[0] * sx, -tr[1] * sy], tx: ts.img ? glTexture(this.sc.gl, this.sc.texCache, ts.img, t.wrapS, t.wrapT) : e.tx });
      });
      return mt;
    }
    draw(pass) { this.gpu.draw(this.sc, pass, {}); }
    dispose() { this.gpu.dispose(); }
  }

  // ---------------------------------------------------------------- static geometry (stage, shadows)
  function earClip(pts) {
    const idx = pts.map((_, k) => k), tris = [];
    const area = pts.reduce((s, p, k) => { const q = pts[(k + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    const ccw = area > 0;
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inside = (p, a, b, c) => { const d1 = cross(p, a, b), d2 = cross(p, b, c), d3 = cross(p, c, a); return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)); };
    let guard = 0;
    while (idx.length > 3 && guard++ < 500) {
      let cut = false;
      for (let k = 0; k < idx.length; k++) {
        const a = pts[idx[(k + idx.length - 1) % idx.length]], b = pts[idx[k]], c = pts[idx[(k + 1) % idx.length]];
        const cr = cross(a, b, c);
        if (ccw ? cr <= 0 : cr >= 0) continue;
        if (idx.some((j) => { const p = pts[j]; return p !== a && p !== b && p !== c && inside(p, a, b, c); })) continue;
        tris.push([idx[(k + idx.length - 1) % idx.length], idx[k], idx[(k + 1) % idx.length]]); idx.splice(k, 1); cut = true; break;
      }
      if (!cut) break;
    }
    if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
    return tris;
  }
  /** interleaved static mesh: pos(3) nrm(3) uv0(2) uv1(2) col(4) */
  class StaticMesh {
    constructor(gl, data) {
      this.gl = gl; this.n = data.length / 14;
      this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
      this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      const S = 56;
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, S, 24);
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, S, 32);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, S, 40);
      gl.bindVertexArray(null);
    }
    draw() { this.gl.bindVertexArray(this.vao); this.gl.drawArrays(this.gl.TRIANGLES, 0, this.n); }
    dispose() { this.gl.deleteBuffer(this.buf); this.gl.deleteVertexArray(this.vao); }
  }
  const hexRgb = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  function pushTri(out, a, b, c, n, ca, cb, cc) {
    for (const [p, col] of [[a, ca], [b, cb || ca], [c, cc || ca]]) out.push(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, 0, 0, col[0], col[1], col[2], col[3] == null ? 1 : col[3]);
  }
  function pushQuad(out, a, b, c, d, n, ca, cb) { pushTri(out, a, b, c, n, ca, ca, cb || ca); pushTri(out, a, c, d, n, ca, cb || ca, cb || ca); }
  function stageMesh(outline0, depth, colTop, colBot, colLip) {
    const out = [], z0 = -depth, z1 = depth;
    const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
    const outline = outline0.filter((p, k) => !same(p, outline0[(k + 1) % outline0.length]));
    const ys = outline.map((p) => p[1]), minY = Math.min(...ys), maxY = Math.max(...ys);
    const colAt = (y) => { const t = (maxY - y) / Math.max(1, maxY - minY); return colTop.map((c, k) => c + (colBot[k] - c) * t); };
    for (const [a, b, c] of earClip(outline)) {
      const A = outline[a], B = outline[b], C = outline[c];
      pushTri(out, [A[0], A[1], z1], [B[0], B[1], z1], [C[0], C[1], z1], [0, 0, 1], colAt(A[1]), colAt(B[1]), colAt(C[1]));
    }
    for (let k = 0; k < outline.length; k++) {
      const p = outline[k], q = outline[(k + 1) % outline.length];
      const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy) || 1;
      let n = [dy / len, -dx / len, 0];
      // outward normal: the polygon winding decides the sign
      const cx = outline.reduce((s, v) => s + v[0], 0) / outline.length, cy = outline.reduce((s, v) => s + v[1], 0) / outline.length;
      if (n[0] * ((p[0] + q[0]) / 2 - cx) + n[1] * ((p[1] + q[1]) / 2 - cy) < 0) n = [-n[0], -n[1], 0];
      const top = n[1] > 0.7;
      const ca = top ? colLip : colAt(p[1]), cb = top ? colLip : colAt(q[1]);
      pushQuad(out, [p[0], p[1], z1], [q[0], q[1], z1], [q[0], q[1], z0], [p[0], p[1], z0], n, ca, cb);
    }
    return out;
  }
  function boxMesh(x0, x1, y0, y1, z0, z1, col, lip) {
    const out = [];
    pushQuad(out, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], lip);
    pushQuad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], col);
    pushQuad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], col);
    pushQuad(out, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], col);
    pushQuad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], col.map((c, k) => (k < 3 ? c * 0.6 : c)));
    return out;
  }
  function discMesh() {
    const out = [], N = 28;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2, b = ((k + 1) / N) * Math.PI * 2;
      pushTri(out, [0, 0, 0], [Math.cos(a), 0, Math.sin(a)], [Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [1, 1, 1, 1], [1, 1, 1, 0], [1, 1, 1, 0]);
    }
    return out;
  }

  // ---------------------------------------------------------------- scene (one per 2D renderer)
  class Scene {
    constructor(r2d) {
      this.r = r2d; this.g = r2d.g;
      this.canvas = document.createElement('canvas');
      const gl = this.canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
      if (!gl) throw new Error('WebGL2 is not available');
      this.gl = gl; this.prog = compile(gl);
      this.texCache = new Map(); this.fighters = new Map(); this.loading = new Map(); this.failed = new Set();
      this.disc = new StaticMesh(gl, discMesh());
      this.buildStage();
      this.loadRealStage();
      this.white = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.white); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      this.status = 'loading';
      // load every character this game uses (leader + follower, plus transformations seen in the replay)
      const want = new Set();
      for (const pl of this.g.settings.players) {
        const pp = this.g.players[pl.index];
        for (const pf of [pp.leader, pp.follower]) {
          if (!pf) continue;
          const kinds = new Set();
          for (let i = 0; i < this.g.frameCount; i += 30) if (pf.present[i]) kinds.add(pf.ichar[i]);
          for (const k of kinds) want.add(k + '/' + pl.costume);
        }
      }
      this.pending = want.size;
      for (const key of want) this.ensure(key);
    }
    ensure(key) {
      if (this.fighters.has(key) || this.loading.has(key) || this.failed.has(key)) return;
      const [kind, costume] = key.split('/').map(Number);
      const p = loadChar(kind, costume).then((ch) => {
        if (this.disposed) return;
        this.fighters.set(key, { ch, gpu: [] });
        this.loading.delete(key);
        if (this.onReady) this.onReady();
      }).catch((e) => { this.failed.add(key); this.loading.delete(key); this.error = e.message; if (this.onReady) this.onReady(); });
      this.loading.set(key, p);
    }
    ready() { return this.fighters.size > 0; }
    buildStage() {
      const gl = this.gl, st = this.r.stage;
      this.stageMeshes = [];
      if (!st.edge) return;
      const outline = Viewer.Renderer.stageOutline(st);
      const top = hexRgb('#4a5a78'), bot = hexRgb('#141a26'), lip = hexRgb('#9cbcea');
      const out = stageMesh(outline.map(([x, y]) => [x, y]), 16, [...top, 1], [...bot, 1], [...lip, 1]);
      this.stageMeshes.push(new StaticMesh(gl, out));
      this.platCache = new Map();
    }
    /** the real stage from the disc; until it's in (or if it can't load) the simple shapes stand in */
    loadRealStage() {
      const id = this.g.settings.stageId;
      const p = loadStage(id).then((st) => {
        if (this.disposed) return;
        this.stage3d = { st, parts: st.groups.filter((g) => g && !g.empty).map((g) => ({ g, m: new AnimatedModel(this, g.model, g.rest, g.aj, g.ma) })) };
        this.loading.delete('stage');
        if (this.onReady) this.onReady();
      }).catch((e) => { this.loading.delete('stage'); if (STAGE_FILES[id]) console.warn('3D stage', e); });
      this.loading.set('stage', p);
    }
    /** stage parts at frame i: animations run from the first frame of the replay */
    drawRealStage(i, pass, plats) {
      const st = this.stage3d.st, s = st.scale;
      if (!this.stage3d.root) { const R = HSD.M.ident(); R[0] = R[5] = R[10] = s; this.stage3d.root = R; }
      // Fountain of Dreams: the side platforms (group 2, joints 2 and 3; surface 1.5 above the joint) move to the heights the replay records
      let edit = null;
      if (st.stageId === 2 && plats) {
        const left = plats.find((p) => p[1] <= 0), right = plats.find((p) => p[0] >= 0);
        edit = (g) => (g.index !== 2 ? null : (pose) => {
          if (left && pose[2]) pose[2].pos[1] = left[2] / s - 1.5;
          if (right && pose[3]) pose[3].pos[1] = right[2] / s - 1.5;
        });
      }
      for (const { g, m } of this.stage3d.parts) {
        if (pass === 'opa') m.update(i, this.stage3d.root, edit && edit(g));
        m.draw(pass);
      }
    }
    platMesh(x0, x1) {
      const k = x0 + ':' + x1;
      if (!this.platCache.has(k)) this.platCache.set(k, new StaticMesh(this.gl, boxMesh(x0, x1, -1.6, 0, -11, 11, [...hexRgb('#3a4866'), 1], [...hexRgb('#b4cdf0'), 1])));
      return this.platCache.get(k);
    }
    setMaterial(mt) {
      const gl = this.gl, U = this.prog.U;
      gl.uniform4fv(U.uDiffuse, mt.diffuse); gl.uniform4fv(U.uAmbient, mt.ambient); gl.uniform4fv(U.uSpecular, mt.specular);
      gl.uniform1f(U.uShine, mt.shine || 1); gl.uniform1i(U.uDiffSrc, mt.diffSrc); gl.uniform1i(U.uAlphaSrc, mt.alphaSrc);
      gl.uniform1i(U.uLit, mt.lit); gl.uniform1i(U.uSpec, mt.spec); gl.uniform1i(U.uNTex, mt.tex.length);
      const t = mt.tex, g = (k, f, d) => (t[k] ? t[k][f] : d);
      gl.uniform4i(U.uTSrc, g(0, 'src', 0), g(1, 'src', 0), g(2, 'src', 0), g(3, 'src', 0));
      gl.uniform4i(U.uTCop, g(0, 'cop', 0), g(1, 'cop', 0), g(2, 'cop', 0), g(3, 'cop', 0));
      gl.uniform4i(U.uTAop, g(0, 'aop', 0), g(1, 'aop', 0), g(2, 'aop', 0), g(3, 'aop', 0));
      gl.uniform4i(U.uTLight, g(0, 'light', 0), g(1, 'light', 0), g(2, 'light', 0), g(3, 'light', 0));
      gl.uniform4f(U.uTBlend, g(0, 'blend', 0), g(1, 'blend', 0), g(2, 'blend', 0), g(3, 'blend', 0));
      for (let k = 0; k < 4; k++) {
        gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t[k] ? t[k].tx : this.white);
        gl.uniform1i(U['uT' + k], k); gl.uniform4fv(U['uTXf' + k], t[k] ? t[k].xf : [1, 1, 0, 0]);
      }
      gl.uniform1f(U.uAlphaRef, mt.aref); gl.uniform1i(U.uOpaque, mt.opaque ? 1 : 0);
    }
    flatMaterial(alpha, color) {
      const a = alpha == null ? 1 : alpha;
      return { diffuse: [...(color || [1, 1, 1]), a], ambient: [0.5, 0.5, 0.5, 1], specular: [0, 0, 0, 1], shine: 1, diffSrc: color ? 3 : 2, alphaSrc: color ? 3 : 2, lit: 1, spec: 0, tex: [], xlu: a < 1, aref: -1, opaque: a >= 1 && !color ? 1 : 0 };
    }
    fighterFor(pf, pl, i) {
      const key = pf.ichar[i] + '/' + pl.costume;
      const f = this.fighters.get(key);
      if (!f) { this.ensure(key); return null; }
      const slot = pf; // one GPU instance per replay fighter (mirror matches get their own buffers)
      let inst = f.gpu.find((x) => x.slot === slot);
      if (!inst) { inst = { slot, gpu: new FighterGPU(this.gl, f.ch, this.texCache) }; f.gpu.push(inst); }
      return inst.gpu;
    }
    /** pose a fighter for frame i (with the game's blend into new animations) */
    posed(gpu, pf, i, shake) {
      const ch = gpu.ch, a = pf.action[i];
      const { id } = animPose(ch, a, pf.aframe[i], gpu.pose);
      gpu.hidden = hiddenAt(ch, id, pf.aframe[i]);
      // blend from the previous action's last pose for the first few frames of a new animation
      let k = 0; while (k < 12 && i - k - 1 >= 0 && pf.present[i - k - 1] && pf.action[i - k - 1] === a) k++;
      const start = i - k;
      if (start > 0 && k < 12 && pf.present[start - 1] && pf.action[start - 1] !== a) {
        const nb = id >= 0 ? ch.fd.blendFrames(id) : 0;
        if (nb > 0 && k < nb) {
          animPose(ch, pf.action[start - 1], pf.aframe[start - 1], gpu.pose2);
          blendPose(gpu.pose2, gpu.pose, (k + 1) / (nb + 1));
          copyPose(gpu.pose2, gpu.pose);
        }
      }
      const root = gpu.pose[0], s = ch.fd.modelScale || 1;
      root.pos[0] = pf.x[i] + (shake ? shake[0] : 0); root.pos[1] = pf.y[i] + (shake ? shake[1] : 0); root.pos[2] = 0;
      root.rot[0] = 0; root.rot[1] = (pf.facing[i] < 0 ? -1 : 1) * Math.PI / 2; root.rot[2] = 0;
      root.scale[0] = root.scale[1] = root.scale[2] = s;
      HSD.worldMatrices(ch.model, gpu.pose, null, gpu.W);
      return gpu.W;
    }
    viewProj(view) {
      const { W, H, worldH, cam, sc } = view;
      const fov = 26 * Math.PI / 180, f = 1 / Math.tan(fov / 2), d = f * H / (2 * sc), aspect = W / H;
      const near = Math.max(1, d * 0.1), far = this.stage3d ? Math.max(d * 6, 80000) : d * 6; // stage backgrounds sit far back
      const P = new Float32Array(16);
      P[0] = f / aspect; P[5] = f; P[10] = (far + near) / (near - far); P[11] = -1; P[14] = (2 * far * near) / (near - far);
      P[9] = -(1 - worldH / H); // shift the principal point up so world y = cam.y lands at worldH/2, like the 2D camera
      const V = HSD.M.ident(); V[12] = -cam.x; V[13] = -cam.y; V[14] = -d;
      return HSD.M.mul(P, V);
    }
    /** draw frame i; fxFor(pf) gives per-fighter effects; returns Map(pf → screen anchors) */
    render(i, view, fxFor) {
      const gl = this.gl, c = this.canvas, U = this.prog.U;
      if (c.width !== view.W || c.height !== view.H) { c.width = view.W; c.height = view.H; }
      gl.viewport(0, 0, c.width, c.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.frontFace(FRONT_CW ? gl.CW : gl.CCW); // GX treats clockwise triangles as front-facing
      gl.useProgram(this.prog.p);
      gl.uniformMatrix4fv(U.uVP, false, this.viewProj(view));
      gl.uniform1f(U.uFlash, 0); gl.uniform4fv(U.uRim, [0, 0, 0, 0]); gl.uniform4fv(U.uTint, [0, 0, 0, 0]); gl.uniform1f(U.uAlphaMul, 1);
      // stage
      const I = HSD.M.ident();
      gl.uniformMatrix4fv(U.uModel, false, I);
      if (this.stage3d) {
        this.drawRealStage(i, 'opa', view.plats);
        gl.depthMask(false); this.drawRealStage(i, 'xlu', view.plats); gl.depthMask(true);
        gl.uniform1f(U.uFlash, 0); gl.uniform4fv(U.uRim, [0, 0, 0, 0]); gl.uniform4fv(U.uTint, [0, 0, 0, 0]); gl.uniform1f(U.uAlphaMul, 1);
      } else {
        this.setMaterial(this.flatMaterial(1));
        for (const m of this.stageMeshes) m.draw();
        for (const [x0, x1, y] of (view.plats || [])) {
          const M = HSD.M.ident(); M[13] = y; gl.uniformMatrix4fv(U.uModel, false, M);
          this.platMesh(x0, x1).draw();
        }
      }
      // fighters always read in front of the stage (like the 2D view): drop the stage's depth
      gl.clear(gl.DEPTH_BUFFER_BIT);
      // fighters
      const anchors = new Map(), drawn = [];
      for (const pl of this.g.settings.players) {
        const pp = this.g.players[pl.index];
        for (const pf of [pp.follower, pp.leader]) {
          if (!pf || !pf.present[i] || pf.action[i] <= 10) continue;
          const gpu = this.fighterFor(pf, pl, i); if (!gpu) continue;
          let fx = fxFor ? fxFor(pf, pl) : {};
          // Game & Watch's materials are white: the game draws him as a flat dark silhouette
          if (gpu.ch.kind === 24) fx = Object.assign({}, fx, { tint: GW_TINT[pl.costume] || GW_TINT[0] });
          const W = this.posed(gpu, pf, i, fx.shake);
          const bb = gpu.skin(W);
          if (!isFinite(bb[0])) continue;
          drawn.push({ gpu, fx, pf, pl });
          const X = view.X, Y = view.Y, cx = (bb[0] + bb[2]) / 2, h = bb[3] - bb[1];
          anchors.set(pf, { headTop: Y(bb[3]), top: [X(cx), Y(bb[3])], hip: [X(pf.x[i]), Y(bb[1] + h * 0.42)], chest: [X(cx), Y(bb[1] + h * 0.6)], h, bbox: bb.slice() });
        }
      }
      // ground shadows (under grounded fighters), drawn before fighters without depth writes
      gl.depthMask(false);
      for (const { pf, pl, gpu } of drawn) {
        if (pf.airborne[i]) continue;
        const bb = gpu.bbox, r = Math.max(3, (bb[2] - bb[0]) * 0.45);
        const M = HSD.M.ident(); M[0] = r; M[10] = r * 0.45; M[12] = pf.x[i]; M[13] = pf.y[i] + 0.05;
        gl.uniformMatrix4fv(U.uModel, false, M);
        const col = hexRgb(Melee.PORT_COLORS[pl.index] || '#000000');
        this.setMaterial(Object.assign(this.flatMaterial(0.45, col.map((v) => v * 0.25)), { lit: 0, aref: 0 }));
        this.disc.draw();
      }
      gl.depthMask(true);
      for (const pass of ['opa', 'xlu']) {
        if (pass === 'xlu') gl.depthMask(false);
        for (const { gpu, fx } of drawn) gpu.draw(this, pass, fx);
        gl.depthMask(true);
      }
      return anchors;
    }
    dispose() {
      this.disposed = true;
      for (const f of this.fighters.values()) for (const x of f.gpu) x.gpu.dispose();
      const ext = this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
    }
  }

  return { Scene, available, loadChar, file };
})();
