/* =========================================================
   ZZZ CAM · 新艾利都冲洗台 — app logic (vanilla JS, no deps)
   Pipeline: source -> aspect cover crop (+zoom) -> filter(matrix+LUT) -> adjust -> 9-slice frame -> date stamp -> JPEG
   ========================================================= */
(function () {
  'use strict';

  var APP_VER = 'zzzcam-v2.0.5';   // 与 sw.js 的 VER 对齐；服务器版本不同就自动刷新

  /* ---------------- tiny helpers ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var pad = function (n, l) { return String(n).padStart(l || 2, '0'); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); };

  /* ---------------- data ---------------- */
  var FILTERS = (window.ZZZ_FILTERS || []).slice();
  var FRAMES = (window.ZZZ_FRAMES || []).slice();
  var FRAME_SHORT = { raw01: 'RAW 01', raw02: 'RAW 02', raw03: 'RAW 03', raw04: 'RAW 04', raw05: 'RAW 05', ig_comic: 'COMIC', ig_polaroid: 'POLAROID', ig_randomplay: 'RANDOM PLAY', ig_filmstrip: 'FILMSTRIP', ig_classic: 'CLASSIC', ig_hollow: 'HOLLOW', ig_movie: 'MOVIE', ig_style: 'STYLE', ig_gilt: 'GILT', kodak_strip: 'KODAK STRIP', kodak_1987: 'KODAK 87', kodak_desktop: 'DESKTOP', kodak_stickers: 'STICKERS', kodak_date: 'DATE', instant: 'INSTANT' };
  /* 画幅：全部 <= 16:9（更窄/竖幅）；相框用九宫格拉伸「上段 / 中段 / 下段」来适配，不裁掉上下文字 */
  var RATIOS = [
    { id: '16:9', w: 16, h: 9 }, { id: '3:2', w: 3, h: 2 }, { id: '4:3', w: 4, h: 3 }, { id: '1:1', w: 1, h: 1 },
    { id: '3:4', w: 3, h: 4 }, { id: '2:3', w: 2, h: 3 }, { id: '9:16', w: 9, h: 16 }
  ];
  /* 相框在中段可伸缩区的起止行（以 720 高为基准）；raw04 为黄底 HOLLOW 新版 */
  var FRAME_SEAMS = {
    ig_classic: [43, 554], ig_comic: [413, 446], ig_filmstrip: [104, 531], ig_gilt: [103, 550], ig_hollow: [330, 590],
    ig_movie: [440, 719], ig_polaroid: [52, 505], ig_randomplay: [454, 547], ig_style: [6, 350],
    kodak_1987: [103, 391], kodak_date: [0, 604], kodak_desktop: [48, 677], kodak_stickers: [151, 509], kodak_strip: [94, 625],
    raw01: [83, 566], raw02: [173, 609], raw03: [0, 340], raw04: [152, 560], raw05: [289, 383],
    instant: [56, 544]   /* 相纸：取景窗圆角 56..544 这段可拉伸，底部 176 留白随宽度等比 */
  };
  var STAMP_TAGS = { off: 'OFF', ccd: "CCD '87", amber: 'AMBER', zero: 'ZERO', clean: 'CLEAN' };
  var MAX_OUT_LIVE = 4032;    // LIVE 成片上限：4K 档 4032×2268（配 hi 相框）；视频流只有 3840 时自然出 3840×2160
  var MAX_OUT_STILL = 4096;   // 样片 / PRO 普通档（12MP 原片 → 4032×2268，配 hi 相框）
  var MAX_OUT_ULTRA = 8064;   // PRO 超清档：48MP 原片（8064×6048）切 16:9 → 8064×4536 = 36.6MP，自动换 ultra 8K 相框
  var ULTRA_MIN_W = 4300;     // 成片宽超过它就走 8K 超清相框（hi 相框只有 4032 宽，再拉大就糊了）
  var SR_FACTOR = 2;          // v1.9 ×2 超采样：只在按下快门的冲洗阶段放大，取景/预览仍用低分辨率省电
  var SR_MAX_PIXELS = 7680 * 4320;   // ×2 档像素预算：33.2MP（最大边 <= 7680，留在 iOS 8192 画布上限内）

  /* 挡位拨盘 P / A / S / M：浏览器拿不到真实光圈快门，这里把它们映射成 亮度 / 暗角 / 颗粒 / 对比 的可感变化 */
  var F_STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16];
  var TV_STOPS = [2000, 1000, 500, 250, 125, 60, 30, 15, 8, 4, 2];
  var ISO_STOPS = [100, 200, 400, 800, 1600, 3200, 6400];
  var EV_STOPS = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2];
  var SHOT_TIPS = {
    P: 'P 程序自动 · 自动测光 + EV 曝光补偿',
    A: 'A 光圈优先 · 大光圈更亮、暗角更重（模拟）',
    S: 'S 快门优先 Tv · 慢门更亮、颗粒更粗（模拟）',
    M: 'M 手动 ISO · 感光度越高越亮、颗粒越猛（模拟）'
  };

  /* ---------------- dom ---------------- */
  var video = $('video');
  var view = $('view');
  var vctx = view.getContext('2d', { willReadFrequently: true, alpha: false });   /* v2.0.5：alpha:false → 画布不透明，合成/回写更快 */

  /* ---------------- state ---------------- */
  var S = {
    mode: 'live', booted: false, resumeNeeded: false,
    filter: null, frame: null,
    zoom: 1, swZoom: 1, hwZoom: null, hwActive: false,
    adj: { exposure: 0, contrast: 0, saturation: 0, temp: 0, grain: 0, vignette: 0, sharpen: 0 },
    facing: 'environment',
    stream: null, track: null, videoReady: false, vw: 0, vh: 0,
    sampleOn: false, sampleImg: null, dirty: true,
    pw: 960, ph: 540, pipe: null, srcFps: 0,   /* v2.0.5：srcFps = 镜头流实际帧率（调度器按它对齐预览节拍） */
    busy: false, shots: [], seq: 0, revShot: null,
    shot: { mode: 'P', ev: 4, f: 2, tv: 5, iso: 0 },
    ratio: '16:9', quality: 'max', stamp: 'off', sr2: false, sfx: 'u1',
    vmode: false, vres: '1080', vfps: 30,          /* v2.0.0 录像：录像模式 / 清晰度档 / 帧率（默认 1080P · 30） */
    rec: null, recHi: null, recHiId: null,         /* 录制会话 / 录像用的 hi 相框缓存 */
    flash: false, hasTorch: false, torchOn: false, torchFail: false  /* v2.0.4 闪光灯开关 / getCapabilities 确认有 LED / 手电筒常亮中 / 这台设备拒绝过 torch */
  };

  /* =========================================================
     PIXEL PIPELINE
     ========================================================= */
  /* =========================================================
     DETAIL SHARPEN · 轻量边缘感知 USM（v1.9）
     3×3 高斯高通（水平/垂直可分离，只保留 6 条 Float32 行缓冲）；
     暗部/平坦区静音阈值去噪，过冲钳制防白边，亮度增量等量加到 RGB 保色。
     不引入 AI 模型：33MP 档也只多花几行缓冲，不复制整张图。
     ========================================================= */
  function detailSharpen(d, w, h, amount) {
    amount = clamp(amount || 0, 0, 1.25);
    if (!amount || w < 3 || h < 3) return;
    var gain = amount * 0.95, thr = 1.2, maxD = 8 + 18 * Math.min(1, amount);
    var rowLen = w * 4, off = 0, x, y, p;
    var curRGBA = new Uint8ClampedArray(rowLen);
    var A_Y = new Float32Array(w), A_H = new Float32Array(w);
    var B_Y = new Float32Array(w), B_H = new Float32Array(w);
    var C_Y = new Float32Array(w), C_H = new Float32Array(w);
    var T_Y = new Float32Array(w);
    function calcRow(rr, Y, H) {
      var q = rr * rowLen, xx;
      for (xx = 0; xx < w; xx++, q += 4) Y[xx] = 0.299 * d[q] + 0.587 * d[q + 1] + 0.114 * d[q + 2];
      H[0] = Y[0]; H[w - 1] = Y[w - 1];
      for (xx = 1; xx < w - 1; xx++) H[xx] = (Y[xx - 1] + Y[xx] * 2 + Y[xx + 1]) * 0.25;
    }
    /* A=上一行 B=当前行 C=下一行；边缘复制首尾行 */
    calcRow(0, A_Y, A_H); calcRow(0, B_Y, B_H); calcRow(h > 1 ? 1 : 0, C_Y, C_H);
    for (y = 0; y < h; y++) {
      curRGBA.set(d.subarray(off, off + rowLen));
      for (x = 0, p = off; x < w; x++, p += 4) {
        var hp = B_Y[x] - (A_H[x] + B_H[x] * 2 + C_H[x]) * 0.25;
        if (hp > thr) hp -= thr; else if (hp < -thr) hp += thr; else continue;
        var delta = hp * gain;
        if (delta > maxD) delta = maxD; else if (delta < -maxD) delta = -maxD;
        d[p] = curRGBA[p - off + 0] + delta;
        d[p + 1] = curRGBA[p - off + 1] + delta;
        d[p + 2] = curRGBA[p - off + 2] + delta;
      }
      off += rowLen;
      var tY = A_Y, tH = A_H; A_Y = B_Y; A_H = B_H; B_Y = C_Y; B_H = C_H; C_Y = tY; C_H = tH;
      calcRow(y + 2 < h ? y + 2 : h - 1, C_Y, C_H);
    }
  }

  function buildPipeline(filter, adj) {
    var lut = filter && filter.lut ? filter.lut : null;
    var lr = lut ? Uint8Array.from(lut[0]) : null;
    var lg = lut ? Uint8Array.from(lut[1]) : null;
    var lb = lut ? Uint8Array.from(lut[2]) : null;
    var m = filter && filter.matrix ? filter.matrix : null;
    var ident = !m || (m[0] === 256 && m[1] === 0 && m[2] === 0 && m[3] === 0 && m[4] === 256 && m[5] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 256);
    var m0 = 1, m1 = 0, m2 = 0, m3 = 0, m4 = 1, m5 = 0, m6 = 0, m7 = 0, m8 = 1;
    if (!ident) { m0 = m[0] / 256; m1 = m[1] / 256; m2 = m[2] / 256; m3 = m[3] / 256; m4 = m[4] / 256; m5 = m[5] / 256; m6 = m[6] / 256; m7 = m[7] / 256; m8 = m[8] / 256; }
    adj = adj || {};
    var expMul = Math.pow(2, (adj.exposure || 0) / 50);
    var conK = 1 + (adj.contrast || 0) / 100 * 0.72;
    var satK = 1 + (adj.saturation || 0) / 100;
    var tp = (adj.temp || 0) / 100;
    var rMul = expMul * (1 + 0.24 * tp), gMul = expMul * (1 + 0.02 * tp), bMul = expMul * (1 - 0.24 * tp);
    var grainAmp = (adj.grain || 0) / 100 * 30;
    var vigK = (adj.vignette || 0) / 100 * 0.9;
    var noLut = !lr;
    var sharpK = clamp((adj.sharpen || 0) / 100, 0, 1);
    var flashK = clamp((adj.flash || 0) / 100, 0, 1);     /* v2.0.4 闪光风格：中心径向补光 + 高光肩部 */
    /* v1.8.1：恒等矩阵 + 无对比/饱和/暗角/颗粒时（默认暖调滤镜 + P 挡自动测光就是这种），
       把「LUT → 乘以曝光/色温系数」预先合成成三张 256 项查表，逐像素只剩 3 次查表（原来是逐像素浮点乘 + 夹取），画面结果逐位一致。 */
    var fastLut = ident && conK === 1 && satK === 1 && vigK === 0 && grainAmp === 0 && sharpK === 0 && flashK === 0;
    var fR = null, fG = null, fB = null;
    if (fastLut) {
      fR = new Uint8ClampedArray(256); fG = new Uint8ClampedArray(256); fB = new Uint8ClampedArray(256);
      for (var v0 = 0; v0 < 256; v0++) {
        fR[v0] = (lr ? lr[v0] : v0) * rMul; fG[v0] = (lr ? lg[v0] : v0) * gMul; fB[v0] = (lr ? lb[v0] : v0) * bMul;
      }
    }
    var vigMap = null, vw = 0, vh = 0;

    function ensureVig(w, h) {
      if (vigMap && vw === w && vh === h) return;
      vw = w; vh = h; vigMap = new Float32Array(w * h);
      var cx = (w - 1) / 2, cy = (h - 1) / 2, inv = 1 / Math.sqrt(cx * cx + cy * cy), i = 0;
      for (var y = 0; y < h; y++) {
        var dy = (y - cy) * inv;
        for (var x = 0; x < w; x++) {
          var dx = (x - cx) * inv, r2 = dx * dx + dy * dy;
          vigMap[i++] = 1 - vigK * r2;
        }
      }
    }

    /* v2.0.4 闪光风格（只有 flashK>0 的成片管线才进来）：不是简单乘系数（那会把亮部直接打爆），
       而是一条「暗部抬得多、亮部只轻推」的 gamma 提升曲线，权重按 (1-r²)² 从镜中心向四周衰减；
       预计算 257 项 LUT + 一列/一行 dx²、dy²（w+h 个 float），不占大内存、也没有逐像素 pow。 */
    var flX = null, flY = null, flW = 0, flH = 0, flTone = null;
    if (flashK > 0) {
      flTone = new Float32Array(257);
      var flG = 0.68;                                   /* 中心曲线 gamma：0.68 → 暗部提 ~50%，亮部只 +8% */
      for (var v1 = 0; v1 <= 256; v1++) flTone[v1] = 255 * Math.pow(v1 / 255, flG);
      flTone[0] = 0; flTone[256] = 255;
    }
    function flLift(x, ft) {
      if (x <= 0 || ft <= 0) return x;
      if (x >= 255) return x;
      var i0 = x | 0, f0 = x - i0;
      var tv = flTone[i0] + (flTone[i0 + 1] - flTone[i0]) * f0;
      return x + (tv - x) * ft;
    }
    function ensureFlash(w, h) {
      if (flX && flW === w && flH === h) return;
      flW = w; flH = h; flX = new Float32Array(w); flY = new Float32Array(h);
      var cx = (w - 1) / 2, cy = (h - 1) / 2, ix = 1 / Math.max(1, w / 2), iy = 1 / Math.max(1, h / 2), x, y;
      for (x = 0; x < w; x++) { var dx = (x - cx) * ix; flX[x] = dx * dx; }
      for (y = 0; y < h; y++) { var dy = (y - cy) * iy; flY[y] = dy * dy; }
    }

    var pipe = function (d, w, h) {
      var n = w * h, i, p, r, g, b;
      if (fastLut) {
        for (p = 0; p < n * 4; p += 4) { d[p] = fR[d[p]]; d[p + 1] = fG[d[p + 1]]; d[p + 2] = fB[d[p + 2]]; }
        return;
      }
      if (vigK > 0) ensureVig(w, h);
      if (flashK > 0) ensureFlash(w, h);
      var useGrain = grainAmp > 0, seed = 2463534242, gstep = grainAmp / 127;
      var fxi = 0, frow = 0;
      for (i = 0, p = 0; i < n; i++, p += 4) {
        r = d[p]; g = d[p + 1]; b = d[p + 2];
        if (ident) {
          if (!noLut) { r = lr[r]; g = lg[g]; b = lb[b]; }
        } else {
          var x0 = r * m0 + g * m1 + b * m2;
          var x1 = r * m3 + g * m4 + b * m5;
          var x2 = r * m6 + g * m7 + b * m8;
          if (x0 < 0) x0 = 0; else if (x0 > 255) x0 = 255;
          if (x1 < 0) x1 = 0; else if (x1 > 255) x1 = 255;
          if (x2 < 0) x2 = 0; else if (x2 > 255) x2 = 255;
          if (!noLut) { r = lr[(x0 + 0.5) | 0]; g = lg[(x1 + 0.5) | 0]; b = lb[(x2 + 0.5) | 0]; }
          else { r = x0; g = x1; b = x2; }
        }
        r *= rMul; g *= gMul; b *= bMul;
        if (flashK > 0) {
          var fs = 1 - (flX[fxi] + flY[frow]);
          if (fs > 0) { var ft = flashK * fs * fs; r = flLift(r, ft); g = flLift(g, ft); b = flLift(b, ft); }
          if (++fxi === w) { fxi = 0; frow++; }
        }
        if (conK !== 1) { r = (r - 128) * conK + 128; g = (g - 128) * conK + 128; b = (b - 128) * conK + 128; }
        if (satK !== 1) { var lum = 0.299 * r + 0.587 * g + 0.114 * b; r = lum + (r - lum) * satK; g = lum + (g - lum) * satK; b = lum + (b - lum) * satK; }
        if (vigK > 0) { var f = vigMap[i]; r *= f; g *= f; b *= f; }
        if (useGrain) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; var nz = ((seed & 255) - 127) * gstep; r += nz; g += nz; b += nz; }
        d[p] = r; d[p + 1] = g; d[p + 2] = b;
      }
      if (sharpK > 0) detailSharpen(d, w, h, sharpK);
    };
    /* v1.8：整条管线是恒等变换时（原片直出 + 无调色 + 测光归零），预览直接跳过 getImageData/putImageData */
    pipe.noop = ident && noLut && expMul === 1 && conK === 1 && satK === 1 && tp === 0 && grainAmp === 0 && vigK === 0 && sharpK === 0 && flashK === 0;
    return pipe;
  }

  /* =========================================================
     SHOT DIAL (P / A / S / M) — 挡位 → 画面效果映射
     P 程序自动：AE 自动测光 + EV 补偿；A 光圈优先：f 值 → 亮度/暗角/对比；
     S 快门优先：快门 → 亮度/颗粒；M 手动：ISO → 颗粒/对比/亮度。结果叠加在调色台 S.adj 之上。
     ========================================================= */
  var AE = { on: false, ev: 0, built: 0, tick: 0 };
  function effectiveAdj() {
    var a = S.adj, sh = S.shot;
    var o = { exposure: a.exposure, contrast: a.contrast, saturation: a.saturation, temp: a.temp, grain: a.grain, vignette: a.vignette, sharpen: a.sharpen || 0 };
    if (sh.mode === 'P') {
      o.exposure += ((AE.on && S.mode === 'live' ? AE.ev : 0) + EV_STOPS[sh.ev]) * 50;         // 1 EV = 50（与调色台曝光同刻度）
    } else if (sh.mode === 'A') {
      var f = F_STOPS[sh.f];
      o.exposure += clamp(Math.log2(2.8 / f) * 26, -52, 36);                                  // f/1.4 更亮，f/16 更暗
      o.vignette += clamp(Math.log2(16 / f) / Math.log2(16 / 1.4) * 60, 0, 60);               // 光圈越大暗角越重，f/16 无暗角
      o.contrast += clamp(Math.log2(16 / f) * 1.6, 0, 9);
    } else if (sh.mode === 'S') {
      var sv = Math.log2(60 / TV_STOPS[sh.tv]);                                               // 以 1/60 s 为基准
      o.exposure += clamp(sv, -2.4, 2.4) * 22;                                                // 高速快门更暗，慢门更亮
      o.grain += clamp(sv, 0, 5) / 5 * 38;                                                    // 慢门 → 颗粒更粗
    } else if (sh.mode === 'M') {
      var k = Math.log2(ISO_STOPS[sh.iso] / 100) / 6;                                         // 0（ISO 100）… 1（ISO 6400）
      o.exposure += k * 26; o.grain += k * 46; o.contrast += k * 7;
    }
    o.exposure = clamp(o.exposure, -140, 140);
    o.contrast = clamp(o.contrast, -100, 100);
    o.saturation = clamp(o.saturation, -100, 100);
    o.temp = clamp(o.temp, -100, 100);
    o.grain = clamp(o.grain, 0, 100);
    o.vignette = clamp(o.vignette, 0, 100);
    return o;
  }
  function shotSpec() {
    var sh = S.shot;
    if (sh.mode === 'A') return { max: F_STOPS.length - 1, val: sh.f, fmt: function (i) { return 'f/' + F_STOPS[i]; } };
    if (sh.mode === 'S') return { max: TV_STOPS.length - 1, val: sh.tv, fmt: function (i) { return '1/' + TV_STOPS[i]; } };
    if (sh.mode === 'M') return { max: ISO_STOPS.length - 1, val: sh.iso, fmt: function (i) { return 'ISO ' + ISO_STOPS[i]; } };
    return { max: EV_STOPS.length - 1, val: sh.ev, fmt: function (i) { var v = EV_STOPS[i]; return 'EV ' + (v > 0 ? '+' : '') + v.toFixed(1); } };
  }
  function shotTag() { var sp = shotSpec(); return S.shot.mode + ' · ' + sp.fmt(sp.val); }
  function rebuildPipe() { S.pipe = buildPipeline(S.filter, effectiveAdj()); S.dirty = true; }

  /* P 挡自动测光：把原始帧（未套滤镜）缩到 32×18 量平均亮度，目标 ~0.46，平滑逼近。
     只测原始帧、不测已经加过曝光的画面，避免自己追自己振荡。 */
  var aeCv = null, aeCtx = null;
  function meterLuma(src, sw, sh, pre) {
    try {
      if (!aeCtx) { aeCv = document.createElement('canvas'); aeCv.width = 32; aeCv.height = 18; aeCtx = aeCv.getContext('2d', { willReadFrequently: true, alpha: false }); }
      if (pre) aeCtx.drawImage(src, 0, 0, sw, sh, 0, 0, 32, 18);   /* v2.0.5：src 是已经按画幅/变焦画好的取景画布（≤432px），不必再裁 */
      else {
        var cc = coverCrop(sw, sh), cw = cc[0], ch = cc[1], z = S.swZoom, w = cw / z, h = ch / z;
        aeCtx.drawImage(src, (sw - w) / 2, (sh - h) / 2, w, h, 0, 0, 32, 18);
      }
      var d = aeCtx.getImageData(0, 0, 32, 18).data, sum = 0, i;
      for (i = 0; i < 576; i++) { var p = i * 4; sum += d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114; }
      return sum / 576 / 255;
    } catch (e) { return -1; }
  }
  function meterTick(src, sw, sh, pre) {
    if (S.shot.mode !== 'P' || S.mode !== 'live') return;
    if ((AE.tick++ % (perf.soft ? 8 : 4)) !== 0) return;   /* v2.0.5：软模式量光抽稀一半 */
    var L = meterLuma(src, sw, sh, pre);
    if (L < 0) return;
    var raw = clamp(Math.log2(0.46 / Math.max(L, 0.045)), -0.85, 0.85);
    if (!AE.on) { AE.on = true; AE.ev = raw; } else AE.ev += (raw - AE.ev) * 0.22;
    if (Math.abs(AE.ev - AE.built) > 0.02) { AE.built = AE.ev; S.pipe = buildPipeline(S.filter, effectiveAdj()); }
  }

  /* =========================================================
     FRAME ASSETS
     ========================================================= */
  var previewFrames = {}, hiFrames = {}, hiOrder = [];
  /* 相框资产名：只有 raw04（黄底 HOLLOW 大字）为各画幅做了原生排版变体 raw04_3x2 / raw04_9x16 …（16:9 仍用原名）；
     其余 18 框还是单张 16:9，由 drawFrameAdapted 九宫格纵向拉伸适配，不额外占体积。 */
  function frameVariant(id, ratio) {
    return (id === 'raw04' && ratio && ratio !== '16:9') ? id + '_' + String(ratio).replace(':', 'x') : id;
  }
  function getPreviewFrame(id) {
    if (!id) return null;
    var v = frameVariant(id, S.ratio);
    var img = previewFrames[v];
    if (!img) { img = new Image(); img.onload = function () { S.dirty = true; }; img.src = 'assets/frames/' + v + '.png'; previewFrames[v] = img; }   /* 样片模式不逐帧重绘：相框图加载完要手动标脏重画一次 */
    return (img.complete && img.naturalWidth) ? img : null;
  }
  /* hi = 4K 档（4032×2268，解码后约 36MB）；ultra = 8K 档（8064×4536，解码后约 146MB）。
     两级都做 LRU 淘汰：ultra 同时只留 1 张、hi 留 3 张，避免在 iPhone 上连换相框把内存吃满。 */
  function getHiFrame(id, ultra) {
    return new Promise(function (resolve) {
      if (!id) return resolve(null);
      var variant = frameVariant(id, S.ratio);
      /* raw04 的多画幅变体只出到 4K 档（hi，4032 长边）：8K 成片直接拿它放大 —— 纯色黄底 + 矢量字，几乎看不出；
         省掉 6 张 8K 大图（约 3–5MB），也不会在 48MP 出片时多等几秒解码。 */
      if (ultra && variant !== id) ultra = false;
      var set = ultra ? 'ultra' : 'hi';
      var key = set + '/' + variant;
      var e = hiFrames[key];
      if (!e) {
        e = { img: new Image(), ok: false, err: false, wait: [] };
        e.img.onload = function () { e.ok = true; e.wait.splice(0).forEach(function (f) { f(e.img); }); };
        e.img.onerror = function () { e.err = true; e.wait.splice(0).forEach(function (f) { f(null); }); };
        e.img.src = 'assets/frames/' + set + '/' + variant + '.webp';
        hiFrames[key] = e;
      }
      hiOrder = hiOrder.filter(function (k) { return k !== key; }); hiOrder.push(key);
      var keep = ultra ? 1 : 3;
      var same = hiOrder.filter(function (k) { return hiFrames[k] && (k.indexOf('ultra/') === 0) === !!ultra; });
      while (same.length > keep) {
        var old = same.shift(), oe = hiFrames[old];
        if (!oe || oe.wait.length) continue;            // 还在加载的先不丢
        hiOrder = hiOrder.filter(function (k) { return k !== old; });
        oe.img.onload = null; oe.img.onerror = null; oe.img.src = '';
        delete hiFrames[old];
      }
      if (e.ok) resolve(e.img); else if (e.err) resolve(null); else e.wait.push(resolve);
    });
  }

  /* =========================================================
     SOUND
     ========================================================= */
  /* v1.9.3：快门声可选 —— 静音 / LONG（默认：u1 缩短版 0.393s，两声「咔/嚓」带机械回弹）/ SNAP（u3 脆响）/ SOFT（u4 轻嗒嗒）/ BLADE（合成叶片声）
     v1.9.3 按试听反馈：u2 与 u3 太像 → 下线 u2；LONG 剪短后接替默认。旧存档里的 'u2' 不在表里，自动回退到默认 */
  var SFX_TAGS = { off: 'MUTE', u1: 'LONG', u3: 'SNAP', u4: 'SOFT', synth: 'BLADE' };
  var SFX = {};
  ['boot', 'shutter', 'done', 'tickA', 'tickB', 'shutter_u1', 'shutter_u3', 'shutter_u4'].forEach(function (n) {
    try { var a = new Audio('assets/audio/' + n + '.wav'); a.preload = 'auto'; SFX[n] = a; } catch (e) { }
  });
  function shutterKey() { var s = S.sfx; if (!s || s === 'off') return null; return s === 'synth' ? 'shutter' : ('shutter_' + s); }
  function playSfx(n) {
    /* 静音：快门声 + 冲洗完成提示一声都不出；震动、闪白、光圈动画照旧。tick / boot 等界面音不受影响 */
    if ((n === 'shutter' || n === 'done') && S.sfx === 'off') return;
    if (n === 'shutter') { n = shutterKey(); if (!n) return; }
    var a = SFX[n]; if (!a) return;
    try { a.currentTime = 0; a.volume = (n === 'boot') ? 1.0 : (/^shutter/.test(n) ? 0.95 : 0.8); var p = a.play(); if (p && p.catch) p.catch(function () { }); } catch (e) { }
  }

  /* =========================================================
     TOAST / FLASH
     ========================================================= */
  var toastT = 0;
  function toast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, ms || 2200);
  }
  function flash() { var f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { } }

  /* =========================================================
     FLASH · 闪光灯 / 手电筒（v2.0.4）
     点亮的就是相机轨道那条 torch（= 系统手电筒同一颗 LED）：
     ① 短按闪电键 = 闪光灯开关：按下快门先点亮 LED → 等 300ms 让画面吃到光 → 抓帧 → 熄灯；
     ② 长按闪电键 = 手电筒常亮 / 再长按关闭；
     ③ iPhone Safari 的 getCapabilities() 不暴露 torch，但 iOS 17+ 的 applyConstraints({advanced:[{torch}]})
        实测能点 LED —— 所以后置不看能力、直接尝试；安卓 Chrome getCapabilities().torch===true = 确认有灯；
     ④ 前置没有 LED → 取景窗变暖白灯板 0.3s 做「屏幕补光」；
     ⑤ 成片「闪光灯风格」（中心径向 gamma 提亮 + 高光护住）按场景给强度：
        确认 LED 0.15 / 后置尝试点灯 0.5（灯亮是锦上添花，灯没亮也像闪光）/ 屏幕补光 0.75 / 纯模拟 1；
     ⑥ 录像模式不支持（按钮变灰锁定）；PRO 导入原片不套。
     ========================================================= */
  var FLASH_LEAD = 300;                 /* 先亮灯/补光多久再抓帧（ms） */
  var torchBlinkT = 0;                  /* 打开闪光灯时试闪一下的熄灯定时 */
  function detectTorch() {
    S.hasTorch = false; S.torchFail = false;
    try {
      var c = S.track && S.track.getCapabilities ? S.track.getCapabilities() : null;
      if (c && c.torch === true) S.hasTorch = true;
    } catch (e) { S.hasTorch = false; }
  }
  function canTryTorch() { return !!(S.track && S.facing === 'environment' && !S.torchFail); }
  /* 直接点 LED：resolve(true)=轨道收下了约束；reject / 没有轨道=false */
  function applyTorch(on) {
    if (!S.track) return Promise.resolve(false);
    try {
      return Promise.resolve(S.track.applyConstraints({ advanced: [{ torch: !!on }] })).then(function () { return true; }, function () { if (on) S.torchFail = true; return false; });
    } catch (e) { return Promise.resolve(false); }
  }
  function setFillLight(on) { var f = $('vpFill'); if (f) f.classList.toggle('on', !!on); }
  function flashHow() {
    if (S.torchOn) return '手电筒常亮中 · 拍照保持常亮';
    if (S.facing === 'user') return '自拍屏幕暖光补光 + 成片闪光风格';
    if (S.hasTorch) return '拍照瞬间点亮 LED 闪光灯';
    if (canTryTorch()) return '拍照瞬间点亮 LED 手电筒';
    if (S.torchFail) return '成片闪光风格（这台设备的网页点不了 LED）';
    return '成片闪光风格';
  }
  function syncFlashUI() {
    var b = $('btnFlash'); if (!b) return;
    var on = !!S.flash;
    b.classList.toggle('on', on);
    b.classList.toggle('torch', !!S.torchOn);
    b.classList.toggle('mute', !!S.vmode && !S.rec);
    b.setAttribute('aria-pressed', (on || S.torchOn) ? 'true' : 'false');
    b.title = S.torchOn ? '手电筒常亮中 · 长按关闭' : (on ? ('闪光灯 ON · ' + flashHow() + ' · 点一下关闭 · 长按开手电筒') : '闪光灯 OFF · 点一下开启 · 长按开手电筒');
  }
  function setFlash(on) {
    on = !!on;
    if (S.rec) { toast('录制中不能开关闪光灯'); return; }
    if (S.vmode) { toast('录像模式没有闪光灯\n切回拍照模式再用'); return; }
    if (S.flash === on) return;
    S.flash = on;
    try { localStorage.setItem('zzzcam_flash', on ? '1' : '0'); } catch (e) { }
    syncFlashUI();
    if (S.booted) { playSfx(on ? 'tickB' : 'tickA'); vibrate(10); }
    if (!S.booted) return;
    if (!on) { clearTimeout(torchBlinkT); if (!S.torchOn && canTryTorch() && !S.busy) applyTorch(false); toast('闪光灯 OFF', 1100); return; }
    if (S.facing === 'user') { toast('闪光灯 ON · 自拍用屏幕暖光补光 + 成片闪光风格', 2100); return; }
    if (canTryTorch()) {
      /* 后摄：当场试闪一下 —— 成不成，看镜头旁那颗灯亮没亮就知道 */
      clearTimeout(torchBlinkT);
      if (!S.torchOn && !S.busy) {
        applyTorch(true).then(function (ok) {
          if (!ok) { syncFlashUI(); toast('这台设备的网页点不了 LED · 改用成片闪光风格', 2300); return; }
          torchBlinkT = setTimeout(function () { if (!S.torchOn && !S.busy) applyTorch(false); }, 140);
        });
      }
      toast(S.hasTorch ? '闪光灯 ON · 拍照瞬间点亮 LED 闪光灯' : '闪光灯 ON · 拍照瞬间点亮 LED 手电筒', 1900); return;
    }
    toast('闪光灯 ON · 成片按闪光风格提亮', 1900);
  }
  /* 长按闪电键：手电筒常亮 / 关（同一颗 LED 的 torch，取景时一直亮着当补光/照明） */
  function toggleFlashlight() {
    if (!S.booted) return;
    if (S.rec) { toast('录制中不能开关手电筒'); return; }
    if (S.vmode) { toast('录像模式没有手电筒\n切回拍照模式再用'); return; }
    if (S.facing === 'user') { toast('前置镜头没有 LED 手电筒\n切到后置再用', 1900); return; }
    if (!S.track) { toast('先在 LIVE 里开启相机', 1400); return; }
    var want = !S.torchOn;
    clearTimeout(torchBlinkT);
    if (want) S.torchOn = true;
    applyTorch(want).then(function (ok) {
      if (!ok) {
        if (want) { S.torchOn = false; syncFlashUI(); toast('这台设备的网页点不了 LED 手电筒', 1900); }
        return;
      }
      if (!want) S.torchOn = false;
      syncFlashUI(); playSfx(want ? 'tickB' : 'tickA'); vibrate(12);
      toast(want ? '手电筒常亮 ON · 再长按闪电键关闭' : '手电筒 OFF', 1600);
    });
  }
  /* 成片闪光风格：在有效调色参数上再叠一层（只改这份副本，不动预览管线）；k = 强度 0~1 */
  function applyFlashAdj(o, k) {
    k = clamp(k == null ? 1 : k, 0, 1);
    o.exposure = clamp(o.exposure + 4 * k, -140, 140);         /* 全局轻推一把（主提升在 flash 曲线里） */
    o.contrast = clamp(o.contrast + 4 * k, -100, 100);         /* 闪光灯干净利落，反差略提 */
    o.temp = clamp(o.temp - 4 * k, -100, 100);                 /* 稍冷白，像 5500K 氙气闪光 */
    o.vignette = clamp(o.vignette - 10 * k, 0, 100);           /* 闪光把暗角填掉一点 */
    o.grain = clamp(o.grain * (1 - 0.25 * k), 0, 100);         /* 打光够亮，噪点颗粒少一点 */
    o.flash = 100 * k;                                         /* 管线里的径向 gamma 补光（中心权重 1 → 边缘 0） */
    return o;
  }

  /* =========================================================
     HUD
     ========================================================= */
  var clockT = 0, t0 = 0;
  function startClock() {
    t0 = Date.now();
    clearInterval(clockT);
    clockT = setInterval(function () {
      if (document.hidden || !S.booted) return;                            /* v2.0.5：切后台 / 没开机不空转 */
      var t = (S.rec ? Date.now() - S.rec.t0 : Date.now() - t0) / 1000;   /* 录制中改显本次录制时长 */
      var m = Math.floor(t / 60), s = Math.floor(t % 60), ff = Math.floor((t % 1) * 24);
      $('hudTc').textContent = pad(m) + ':' + pad(s) + ':' + pad(ff);
    }, 100);
  }
  function initBattery() {
    if (!navigator.getBattery) return;
    navigator.getBattery().then(function (b) {
      var upd = function () { $('hudBat').textContent = (b.charging ? 'CHG' : 'BAT') + ' ' + Math.round(b.level * 100) + '%'; };
      upd(); b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd);
    }).catch(function () { });
  }
  function ratioSpec(id) { for (var i = 0; i < RATIOS.length; i++) if (RATIOS[i].id === id) return RATIOS[i]; return RATIOS[0]; }
  function aspect() { var r = ratioSpec(S.ratio); return r.w / r.h; }
  function tierName(w, h) { var m = Math.min(w, h || w), mx = Math.max(w, h || w); return mx >= 7000 ? '8K' : m >= 2100 ? '4K' : m >= 1000 ? 'FHD' : m >= 650 ? 'HD' : 'SD'; }
  /* 画质档：按短边 1080 / 720 限制；MAX = 不额外限制，吃满镜头流/原片 */
  function qualityCapW(baseW) {
    if (S.quality === '1080') { var a = aspect(); return Math.round(1080 * (a >= 1 ? a : 1)); }
    if (S.quality === '720') { var a2 = aspect(); return Math.round(720 * (a2 >= 1 ? a2 : 1)); }
    return baseW;
  }
  function calcOut(sw, sh, zoom, baseW, useQuality, sr2) {
    var cc = coverCrop(sw, sh), z = Math.max(1, zoom || 1), cw = cc[0] / z, ch = cc[1] / z;
    var cap0 = useQuality === false ? baseW : qualityCapW(baseW);
    var normalW = Math.floor(Math.min(cap0, cw)); normalW -= normalW % 2;
    var normalH = Math.round((normalW / aspect()) / 2) * 2;
    var cap = sr2 ? cap0 * SR_FACTOR : cap0;
    var w = Math.floor(Math.min(cap, cw * (sr2 ? SR_FACTOR : 1))); w -= w % 2;
    var hh = Math.round((w / aspect()) / 2) * 2;
    /* 只在「×2 后确实变大」且超过 33.2MP 预算时按比例收一点，避免 4:3 / 1:1 撑爆 iOS 画布 */
    if (sr2) {
      var budget = Math.max(normalW * normalH, SR_MAX_PIXELS);
      if (w * hh > budget) {
        var k = Math.sqrt(budget / (w * hh));
        w = Math.floor(w * k); w -= w % 2;
        hh = Math.round((w / aspect()) / 2) * 2;
      }
    }
    return [Math.max(2, w), Math.max(2, hh)];
  }
  function updateHudRes() {
    var h = $('hudRes');
    if (S.mode === 'pro') { h.textContent = S.sr2 ? 'PRO · SR×2' : 'PRO · 12–48MP'; h.className = 'hudres'; return; }
    if (S.sampleOn) {
      var si = S.sampleImg, d = si ? calcOut(si.naturalWidth, si.naturalHeight, S.swZoom, MAX_OUT_STILL, true, S.sr2) : [0, 0];
      h.textContent = 'SAMPLE ' + d[0] + '×' + d[1]; h.className = 'hudres live'; return;
    }
    if (S.vmode) {
      /* v2.0.0 录像：HUD 直接显示会写进视频的清晰度档 + 帧率 */
      if (!S.videoReady) { h.textContent = 'VIDEO STBY'; h.className = 'hudres'; return; }
      var rd = recDims();
      h.textContent = (S.rec ? 'REC ' : 'VIDEO ') + rd.tag + '·' + S.vfps;
      h.className = 'hudres live' + (S.rec ? ' rec' : '');
      return;
    }
    if (!S.videoReady) { h.textContent = 'STANDBY'; h.className = 'hudres'; return; }
    var d2 = calcOut(S.vw, S.vh, S.swZoom, MAX_OUT_LIVE, true, S.sr2);
    h.textContent = tierName(d2[0], d2[1]) + ' ' + d2[0] + '×' + d2[1]; h.className = 'hudres live';
  }
  function setVpTag() {
    var t = $('vpTag');
    if (S.mode === 'pro') { t.textContent = '● PRO'; t.className = 'vptag pro'; return; }
    if (S.sampleOn) { t.textContent = '● SAMPLE'; t.className = 'vptag pro'; return; }
    if (S.vmode) {
      if (S.rec) { t.textContent = '● REC'; t.className = 'vptag rec'; return; }
      if (S.videoReady) { t.textContent = '● VIDEO'; t.className = 'vptag vid'; return; }
      t.textContent = '● OFF'; t.className = 'vptag off'; return;
    }
    if (S.videoReady) {
      if (S.facing === 'user') { t.textContent = '● SELF'; t.className = 'vptag self'; return; }
      t.textContent = '● REC'; t.className = 'vptag'; return;
    }
    t.textContent = '● OFF'; t.className = 'vptag off';
  }

  /* =========================================================
     STATUS OVERLAY
     ========================================================= */
  function showStatus(text, opts) {
    opts = opts || {};
    $('status').classList.remove('hidden');
    $('statusTxt').textContent = text;
    var ico = $('stIco'); ico.classList.toggle('err', !!opts.err); ico.textContent = opts.err ? '⚠' : '◉';
    var btn = $('statusBtn'); btn.textContent = opts.btn || '开启相机'; btn.style.display = opts.noBtn ? 'none' : '';
    $('statusPro').style.display = opts.alt === false ? 'none' : '';
    $('statusSample').style.display = opts.sample === false ? 'none' : '';
  }
  function hideStatus() { $('status').classList.add('hidden'); }

  /* =========================================================
     CAMERA
     ========================================================= */
  function stopCamera() {
    if (S.stream) { try { S.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { } }
    S.stream = null; S.track = null; S.videoReady = false; S.hwZoom = null; S.hwActive = false; S.swZoom = S.zoom;
    S.hasTorch = false; S.torchOn = false; clearTimeout(torchBlinkT); setFillLight(false); S.srcFps = 0;
    try { video.pause(); } catch (e) { }
    try { video.srcObject = null; } catch (e) { }
  }

  function onCameraError(e) {
    S.videoReady = false; stopCamera(); setVpTag(); updateHudRes();
    if (S.facing === 'user' && !(e && e._flipReverted)) {
      /* 前置打不开（单摄设备 / 被别的 App 占用 / 不认 facingMode）→ 自动切回后置再试一次，不让用户卡在黑屏 */
      S.facing = 'environment'; updateFlipUI();
      toast('前置镜头不可用 · 已切回后置', 1900);
      startCamera(); return;
    }
    var n = (e && e.name) || 'Error';
    var msg = '无法开启实时取景（' + n + '）\n可重试，或点「用原相机 PRO」/「看样片」';
    if (n === 'NotAllowedError') msg = '相机权限被拒绝或不可用\n设置 → Safari 浏览器 → 相机 改为「允许」\n也可以先用 PRO 原相机或看样片';
    else if (n === 'NotFoundError') msg = '没有找到可用的摄像头\n可以改用「用原相机 PRO」或「看样片」';
    else if (n === 'NotReadableError') msg = '摄像头被其他 App 占用，或系统没有返回画面\n重试一下，或改用 PRO 原相机';
    showStatus(msg, { err: true, btn: '重试' });
  }

  function startCamera() {
    if (S.mode !== 'live') return Promise.resolve();
    stopCamera();
    S.sampleOn = false; S.videoReady = false; S.dirty = true;
    setVpTag(); updateHudRes();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showStatus('这个浏览器不支持实时取景（getUserMedia）\n请用 Safari / Chrome 打开，或改用 PRO 原相机', { err: true, btn: '重试' });
      return Promise.resolve();
    }
    showStatus('CAMERA BOOT…\n正在请求相机权限', { noBtn: true });
    var allTiers = [
      { width: { ideal: 3840 }, height: { ideal: 2160 } },
      { width: { ideal: 1920 }, height: { ideal: 1080 } },
      { width: { ideal: 1280 }, height: { ideal: 720 } }
    ];
    var T2K = { width: { ideal: 2560 }, height: { ideal: 1440 } };
    var tiers;
    if (S.vmode) {
      /* v2.0.0 录像：按录像清晰度档向镜头要流 —— 默认 1080P30 最省；只有选 MAX 才要 4K 流 */
      tiers = S.vres === 'max' ? [allTiers[0], T2K, allTiers[1], allTiers[2]]
        : S.vres === '2k' ? [T2K, allTiers[1], allTiers[2]]
        : S.vres === '720' ? [allTiers[2]] : [allTiers[1], allTiers[2]];
    } else {
      tiers = S.quality === '720' ? [allTiers[2]] : (S.quality === '1080' ? [allTiers[1], allTiers[2]] : allTiers);
    }
    var lastErr = null, i = 0, noFR = false;
    function attempt() {
      if (S.mode !== 'live') return Promise.resolve(null);
      if (i >= tiers.length) return Promise.resolve(null);
      var tier = tiers[i++];
      var vc = { facingMode: { ideal: S.facing }, width: tier.width, height: tier.height };
      /* 照片：v1.8 省电只讨 24fps（上限 30）；录像待机：按所选帧率要流（默认 30，选 60 才要 60） */
      /* v2.0.5 省电：拍照取景只讨 ideal 15fps（上限仍 30，机型不支持 15 会自动落回 24/30，不会失败）。
         iPhone 的 4K 流每帧传感器读出 + 解码 + 合成都是实打实的功耗，帧率砍半成片分辨率/画质一点不变（成片只取一帧）。 */
      if (!noFR) vc.frameRate = S.vmode ? (S.vfps >= 60 ? { ideal: 60, max: 60 } : { ideal: 30, max: 30 }) : { ideal: 15, max: 30 };
      var c = { audio: false, video: vc };
      return navigator.mediaDevices.getUserMedia(c).catch(function (e) {
        var fatal = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'NotFoundError' || e.name === 'NotReadableError');
        if (fatal) { lastErr = e; return null; }
        if (!noFR) { noFR = true; i--; return attempt(); }   /* 机型不认帧率约束：去掉它重试同一档 */
        lastErr = e;
        return attempt();
      });
    }
    return attempt().then(function (st) {
      if (!st) { if (S.mode === 'live') onCameraError(lastErr); return; }
      if (S.mode !== 'live') { try { st.getTracks().forEach(function (t) { t.stop(); }); } catch (e) { } return; }
      S.stream = st; S.track = st.getVideoTracks()[0];
      video.srcObject = st;
      var p; try { p = video.play(); } catch (e) { }
      return Promise.resolve(p).catch(function () { }).then(function () {
        if (video.videoWidth) return;
        return new Promise(function (res) {
          var done = false; var f = function () { if (done) return; done = true; res(); };
          video.addEventListener('loadedmetadata', f, { once: true });
          setTimeout(f, 2500);
        });
      }).then(function () {
        if (S.mode !== 'live' || S.stream !== st) return;
        if (!video.videoWidth) { onCameraError({ name: 'NotReadableError' }); return; }
        S.vw = video.videoWidth; S.vh = video.videoHeight; S.videoReady = true;
        S.zoom = 1; S.swZoom = 1; S.hwActive = false; S.hwZoom = null;
        detectHwZoom(); detectTorch(); syncFlashUI();
        S.srcFps = 0; try { var gfs = S.track.getSettings ? S.track.getSettings() : null; if (gfs && gfs.frameRate > 1) S.srcFps = gfs.frameRate; } catch (e) { }
        setPreviewSize(tierSize());            /* v2.0.5：档位整个会话记住，不因为切一次镜头又从头跑高档 */
        perf.acc = 0; perf.n = 0;
        hideStatus(); setVpTag(); updateHudRes(); updateZoomUI();
        var qn = S.quality === 'max' ? '最高档（实际 ' + (Math.min(S.vw, S.vh) >= 2100 ? '4K' : 'FHD') + '）' : (S.quality === '1080' ? '1080P 档' : '720P 档');
        if (S.vmode) toast((S.facing === 'user' ? '前置' : '后置') + '镜头就绪 · 录像待机 ' + S.vw + '×' + S.vh + ' · ' + S.vfps + 'FPS', 1900);
        else toast((S.facing === 'user' ? '前置自拍' : '实时取景') + '就绪 · ' + S.vw + '×' + S.vh + ' · ' + qn, 1900);
        st.getVideoTracks()[0].addEventListener('ended', function () {
          if (S.stream === st) { S.videoReady = false; stopCamera(); setVpTag(); updateHudRes(); showStatus('相机画面被系统暂停了\n点下面按钮重新开启', { btn: '开启相机' }); }
        });
      });
    });
  }

  function detectHwZoom() {
    S.hwZoom = null;
    try {
      var c = S.track && S.track.getCapabilities ? S.track.getCapabilities() : null;
      if (c && c.zoom && typeof c.zoom.max === 'number' && c.zoom.max > c.zoom.min + 0.01) {
        S.hwZoom = { min: c.zoom.min, max: c.zoom.max, step: c.zoom.step || 0.1 };
      }
    } catch (e) { S.hwZoom = null; }
  }

  function applyZoom() {
    var z = S.zoom;
    if (S.hwZoom && S.track) {
      var hz = clamp(z, S.hwZoom.min, Math.min(S.hwZoom.max, 4));
      S.swZoom = z / hz; S.hwActive = hz > 1.0001;
      try {
        S.track.applyConstraints({ advanced: [{ zoom: hz }] }).catch(function () {
          S.hwZoom = null; S.hwActive = false; S.swZoom = S.zoom; updateHudRes();
        });
      } catch (e) { S.hwZoom = null; S.hwActive = false; S.swZoom = z; }
    } else { S.swZoom = z; S.hwActive = false; }
  }

  function setZoom(z) {
    if (S.rec) return;                     /* 录制中锁定变焦，保证录像风格与回看参数一致 */
    z = Math.round(clamp(z, 1, 4) * 100) / 100;
    if (z === S.zoom) return;
    S.zoom = z;
    if (S.mode === 'live') applyZoom();
    updateZoomUI(); updateHudRes(); S.dirty = true;
  }

  /* =========================================================
     PREVIEW LOOP
     ========================================================= */
  /* v2.0.5 省电 2.0：预览画布短边 432 → 慢机自动降 360 → 还慢再降 300；预览节拍 操作 25fps / 静止 15fps（慢机 20 / 10fps）。
     这些只影响取景预览的清晰度与流畅度，成片仍按视频流原始分辨率冲洗（一字不差）。 */
  var PV_HI = 432, PV_LO = 360, PV_MIN = 300;
  var perf = { acc: 0, n: 0, tier: 0, soft: false };     /* tier 0/1/2 = 432 / 360 / 300 */
  function tierSize() { return perf.tier >= 2 ? PV_MIN : perf.tier === 1 ? PV_LO : PV_HI; }
  function previewDims(shortEdge) {
    var a = aspect();
    if (a >= 1) { var w = Math.round(shortEdge * a / 2) * 2; return [w, shortEdge]; }
    return [shortEdge, Math.round(shortEdge / a / 2) * 2];
  }
  function setPreviewSize(shortEdge) {
    var d = previewDims(shortEdge);
    S.pw = d[0]; S.ph = d[1]; view.width = d[0]; view.height = d[1]; S.dirty = true;
  }

  /* 相框九宫格适配：上段 / 中段（可纵向伸缩）/ 下段。目标都是 <=16:9 的横幅或竖幅，所以只纵向变高，不裁切左右。
     raw04 变体与目标同比例，走最上面的「同比直绘」分支，不再拉伸。 */
  function drawFrameAdapted(ctx, img, w, h, id) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var targetA = w / h, baseA = iw / ih;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    if (Math.abs(targetA - baseA) < 0.012) { ctx.drawImage(img, 0, 0, w, h); return; }
    var seam = FRAME_SEAMS[id];
    if (!seam) { ctx.drawImage(img, 0, 0, w, h); return; }
    var sy1 = clamp(seam[0], 0, 720) / 720 * ih, sy2 = clamp(seam[1], 0, 720) / 720 * ih;
    var sc = w / iw;                                   // 横向保持原比例，只改纵向
    var topH = sy1 * sc, botH = (ih - sy2) * sc;
    if (sy2 <= sy1 || topH + botH >= h - 0.5) { ctx.drawImage(img, 0, 0, w, h); return; }
    var midH = h - topH - botH;
    ctx.drawImage(img, 0, 0, iw, sy1, 0, 0, w, topH);
    ctx.drawImage(img, 0, sy1, iw, sy2 - sy1, 0, topH, w, midH);
    ctx.drawImage(img, 0, sy2, iw, ih - sy2, 0, topH + midH, w, botH);
  }

  /* 时间戳：画在相框之上（预览 / 成片共用同一套几何，像素按短边等比缩放） */
  function drawStamp(ctx, w, h, when) {
    if (!S.stamp || S.stamp === 'off') return;
    var d = when || new Date();
    var yy = pad(d.getFullYear() % 100), mm = pad(d.getMonth() + 1), dd = pad(d.getDate()), hh = pad(d.getHours()), mi = pad(d.getMinutes());
    var u = Math.min(w, h);
    ctx.save();
    if (S.stamp === 'ccd') {
      var sz = Math.round(u * 0.066), txt = "'" + yy + ' ' + mm + ' ' + dd;
      var x = Math.round(w - u * 0.065), y = Math.round(h - u * 0.070);
      ctx.font = '700 ' + sz + 'px "Courier New", Courier, monospace';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, sz * 0.16); ctx.strokeStyle = 'rgba(48,16,0,.86)'; ctx.strokeText(txt, x, y);
      ctx.shadowColor = 'rgba(255,104,0,.55)'; ctx.shadowBlur = sz * 0.36;
      ctx.fillStyle = '#FF8E26'; ctx.fillText(txt, x, y);
    } else if (S.stamp === 'amber') {
      var sz2 = Math.round(u * 0.054), txt2 = d.getFullYear() + '.' + mm + '.' + dd + '  ' + hh + ':' + mi;
      var x2 = Math.round(w - u * 0.060), y2 = Math.round(h - u * 0.066);
      ctx.font = '700 ' + sz2 + 'px "Arial Narrow", Impact, "PingFang SC", sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = sz2 * 0.22; ctx.shadowOffsetY = sz2 * 0.08;
      ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(1.5, sz2 * 0.11); ctx.strokeStyle = 'rgba(18,8,0,.72)'; ctx.strokeText(txt2, x2, y2);
      ctx.shadowColor = 'transparent'; ctx.fillStyle = '#FFB703'; ctx.fillText(txt2, x2, y2);
    } else if (S.stamp === 'zero') {
      var sz3 = Math.round(u * 0.044), label = 'NEW ERIDU  ' + d.getFullYear() + '.' + mm + '.' + dd + '  ' + hh + ':' + mi;
      ctx.font = '700 ' + sz3 + 'px Impact, "Arial Narrow", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      var tw = ctx.measureText(label).width, px = sz3 * 0.62, bh = sz3 * 1.72;
      ctx.translate(Math.round(w * 0.048) + sz3 * 1.05, Math.round(h - u * 0.070) - bh + sz3 * 0.25);
      ctx.transform(1, 0, -0.16, 1, 0, 0);
      ctx.fillStyle = '#F4FF3A'; ctx.strokeStyle = '#0A0A0A'; ctx.lineWidth = Math.max(2, sz3 * 0.14);
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = sz3 * 0.3; ctx.shadowOffsetY = sz3 * 0.12;
      ctx.fillRect(0, 0, tw + px * 2, bh); ctx.shadowColor = 'transparent'; ctx.strokeRect(0, 0, tw + px * 2, bh);
      ctx.fillStyle = '#0A0A0A'; ctx.fillText(label, px, bh / 2 + sz3 * 0.04);
    }
    ctx.restore();
    if (S.stamp === 'clean') {
      /* clean 样式重画一遍（不在上面的分支里受 transform 影响） */
      var sz5 = Math.round(u * 0.039), txt5 = d.getFullYear() + '.' + mm + '.' + dd + '  ' + hh + ':' + mi;
      ctx.save(); ctx.font = '700 ' + sz5 + 'px "Courier New", Courier, monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.shadowColor = 'rgba(0,0,0,.75)'; ctx.shadowBlur = sz5 * 0.25; ctx.shadowOffsetY = sz5 * 0.07;
      ctx.fillStyle = 'rgba(255,247,232,.94)'; ctx.fillText(txt5, Math.round(w * 0.048), Math.round(h - u * 0.070)); ctx.restore();
    }
  }

  /* --------------------------------------------------------------------------
     「INSTANT · 拍立得相纸」：把一组模拟拍摄参数写到相纸底部留白（预览/成片共用几何）。
     几何与 assets/frames/instant.png 对齐：u = 画布宽/1280，左/右留白 64u，下巴高 176u。
     参数按当前 P/A/S/M 挡位推算「曝光三角」，保证三数自洽（P 显示 EV，A 定光圈推快门，S 定快门推光圈，M 定 ISO 推光圈）。
     -------------------------------------------------------------------------- */
  var SIM_TV = [4000, 2000, 1000, 500, 250, 125, 60, 30, 15, 8, 4, 2];
  function simExposure() {
    var sh = S.shot, f = 2.8, tv = 125, iso = 400, ev = 0;
    function snap(list, v) { var b = list[0]; for (var i = 1; i < list.length; i++) { if (Math.abs(Math.log(list[i] / v)) < Math.abs(Math.log(b / v))) b = list[i]; } return b; }
    if (sh.mode === 'A') { f = F_STOPS[sh.f]; tv = snap(SIM_TV, 125 * Math.pow(f / 2.8, 2)); }
    else if (sh.mode === 'S') { tv = TV_STOPS[sh.tv]; f = snap(F_STOPS, 2.8 * Math.sqrt(125 / tv)); }
    else if (sh.mode === 'M') { iso = ISO_STOPS[sh.iso]; f = snap(F_STOPS, 2.8 * Math.sqrt(iso / 400)); }
    else { ev = EV_STOPS[sh.ev]; }
    return { mode: sh.mode, shutter: '1/' + tv + 's', aper: 'f/' + f, iso: 'ISO ' + iso, ev: 'EV ' + (ev >= 0 ? '+' : '') + ev.toFixed(1) };
  }
  function frameEngName() {
    if (!S.filter) return 'NO FILTER';
    var n = String(S.filter.name || '').split('·')[0].trim().toUpperCase();
    return n ? n.slice(0, 24) : 'FILTER';
  }
  function drawPolaroidSpecs(ctx, w, h, when, zoomVal) {
    if (S.frame !== 'instant') return;
    var u = w / 1280, x = w - 64 * u, y1 = h - 176 * u;
    var e = simExposure(), z = (typeof zoomVal === 'number' && zoomVal > 0) ? zoomVal : S.zoom;
    var l1 = e.shutter + '  ' + e.aper + '  ' + e.iso + '  ' + e.ev;
    var l2 = e.mode + ' MODE · 23MM · ×' + z.toFixed(1) + ' · ' + frameEngName();
    var maxW = w - 64 * u - 400 * u;              // 左边留给相纸上烘好的 ZZZ CAM 字标
    var fam1 = 'Impact, "Arial Narrow", "Arial Black", sans-serif';
    var fam2 = '"Courier New", Courier, monospace';
    var s1 = 52 * u, s2 = 21 * u;
    ctx.save();
    ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    ctx.font = '900 ' + s1.toFixed(1) + 'px ' + fam1;
    while (s1 > 10 * u && ctx.measureText(l1).width > maxW) { s1 -= 1 * u; ctx.font = '900 ' + s1.toFixed(1) + 'px ' + fam1; }
    ctx.fillStyle = '#1D1626';
    ctx.fillText(l1, x, y1 + 94 * u);
    ctx.font = '700 ' + s2.toFixed(1) + 'px ' + fam2;
    while (s2 > 6 * u && ctx.measureText(l2).width > maxW) { s2 -= 0.5 * u; ctx.font = '700 ' + s2.toFixed(1) + 'px ' + fam2; }
    ctx.fillStyle = '#7A6454';
    ctx.fillText(l2, x, y1 + 134 * u);
    ctx.restore();
  }

  function postProcess(ctx, w, h, frameImg) {
    if (!(S.pipe && S.pipe.noop)) {          /* 原片直出且无任何调整：画布读回/上传整段省掉 */
      var id = ctx.getImageData(0, 0, w, h);
      S.pipe(id.data, w, h);
      ctx.putImageData(id, 0, 0);
    }
    var fi = frameImg || getPreviewFrame(S.frame);   /* v2.0.0：录像时传 4K 高清相框，取景 / 拍照不传 → 仍用预览相框 */
    if (fi) drawFrameAdapted(ctx, fi, w, h, S.frame);
    drawStamp(ctx, w, h, new Date());
    drawPolaroidSpecs(ctx, w, h, new Date(), S.zoom);
  }

  function coverCrop(sw, sh) {
    var a = aspect(), cw, ch;
    if (sw / sh >= a) { ch = sh; cw = sh * a; } else { cw = sw; ch = sw / a; }
    return [cw, ch];
  }

  function drawVideoFrame() {
    if (video.readyState < 2 || !video.videoWidth) return;
    var t = performance.now();
    var vw = video.videoWidth, vh = video.videoHeight;
    var cc = coverCrop(vw, vh); var cw = cc[0], ch = cc[1];
    var z = S.swZoom; var sw = cw / z, sh = ch / z;
    var sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    vctx.imageSmoothingEnabled = true; vctx.imageSmoothingQuality = 'low';   /* 预览缩放用低插值，成片仍 high */
    try {
      if (S.facing === 'user') {
        /* v2.0.0 前置自拍：只镜像取景画面本身（相框 / 时间戳照常正写），所见即所得 */
        vctx.save();
        try { vctx.translate(S.pw, 0); vctx.scale(-1, 1); vctx.drawImage(video, sx, sy, sw, sh, 0, 0, S.pw, S.ph); } finally { vctx.restore(); }
      } else vctx.drawImage(video, sx, sy, sw, sh, 0, 0, S.pw, S.ph);
    } catch (e) { return; }
    if (S.shot.mode === 'P') meterTick(view, S.pw, S.ph, true);   /* v2.0.5：量光改读预览画布（此刻还是原始帧，未调色） */
    postProcess(vctx, S.pw, S.ph);
    /* v2.0.5 自适应（dt = 整帧：缩放 + 像素管线 + 相框 + 时间戳，不再只量其中一段）：
       tier0(432) 均帧 >12.5ms → tier1(360)；仍 >20ms → tier2(300)；tier2 还 >28ms → perf.soft 把节拍再降到 20/10fps。
       慢机一步到位；一旦降档本会话记住，不会来回抖。只动预览，成片路径不经过这里。 */
    var dt = performance.now() - t;
    if (!perf.soft) {
      perf.acc += dt; perf.n++;
      if (perf.n >= (perf.tier === 0 ? 20 : 16)) {
        var av = perf.acc / perf.n; perf.acc = 0; perf.n = 0;
        if (perf.tier === 0) {
          if (av > 24) { perf.tier = 2; setPreviewSize(PV_MIN); return; }
          if (av > 12.5) { perf.tier = 1; setPreviewSize(PV_LO); return; }
        } else if (perf.tier === 1) {
          if (av > 20) { perf.tier = 2; setPreviewSize(PV_MIN); return; }
        } else if (av > 28) perf.soft = true;
      }
    }
  }

  function drawSampleFrame() {
    var img = S.sampleImg; if (!img) return;
    var iw = img.naturalWidth, ih = img.naturalHeight;
    var cc = coverCrop(iw, ih); var cw = cc[0], ch = cc[1];
    var z = S.swZoom; var sw = cw / z, sh = ch / z;
    var sx = (iw - sw) / 2, sy = (ih - sh) / 2;
    vctx.imageSmoothingEnabled = true; vctx.imageSmoothingQuality = 'high';
    vctx.drawImage(img, sx, sy, sw, sh, 0, 0, S.pw, S.ph);
    if (S.shot.mode === 'P') meterTick(view, S.pw, S.ph, true);   /* v2.0.5：同 drawVideoFrame，从预览画布量光 */
    postProcess(vctx, S.pw, S.ph);
  }

  /* 省电（v2.0.5 重写调度）：
     ① 「按需唤醒」：不再用 requestAnimationFrame 死循环空转（60Hz 屏每秒白醒 60 次、ProMotion 屏 120 次，其中 ~85% 什么都不画）。
        改成 setTimeout 精确睡到下一帧该画的时间点 → 借一次 rAF 对齐刷新去画 → 画完再睡。
        rAF 唤醒次数从 ~130–145 次/秒 降到 15–25 次/秒，取景画面内容与节奏完全一样。
     ② 节拍：刚碰过屏幕 1.8s 内 25fps（40ms），静止后 15fps（67ms）；慢机软模式 20/10fps；
        镜头流本身只有 ≤18fps（省电档 15fps 机型）时按流的节奏画，不在重复帧上空转，静止直接睡到 10fps(100ms)。
     ③ 录像中才连发 rAF（要喂 30/60fps 的录制管线）；成片回看 / 本次胶卷盖住时停画并暂停 <video> 解码，关掉自动恢复；
     ④ 切后台 / 锁屏直接停调度并 stopCamera() 释放摄像头；切回前台再 kick 醒来。
     ⑤ 量光表在软模式下抽稀（每 4 帧 → 每 8 帧）。 */
  function previewCovered() {
    if (document.hidden || !S.booted || S.mode !== 'live') return true;
    var ids = ['review', 'roll'], i;
    for (i = 0; i < ids.length; i++) { var el = $(ids[i]); if (el && !el.classList.contains('hidden')) return true; }
    return false;
  }
  function frameGap(hot) {
    var g = perf.soft ? (hot ? 50 : 100) : (hot ? 40 : 67);
    var f = S.srcFps;
    if (f > 0 && f < 22) g = Math.max(g, hot ? Math.round(1000 / f * 0.92) : 100);   /* 流只有 ~15fps：贴着流节奏画；静止 10fps */
    return g;
  }
  var pace = { last: 0, boost: -1e9, paused: false };             /* last = 上一帧绘制时刻(ts)，boost = 最近一次手指/输入唤醒(performance.now 基准) */
  var loopT = 0, rafId = 0;
  function kick(delay) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (loopT) clearTimeout(loopT);
    loopT = setTimeout(function () { loopT = 0; rafId = requestAnimationFrame(loop); }, Math.max(0, delay || 0));
  }
  function wakePreview() { pace.boost = performance.now(); kick(0); }   /* 手指按/滑：立刻提到 25fps 并马上画一帧 */
  function nextDelay(nowT, dt) {
    if (previewCovered()) return 240;
    if (S.busy) return 70;                                             /* 冲洗成片：醒了看一眼，还在洗就继续睡 */
    if (S.videoReady && S.stream) {
      var hot = nowT - pace.boost < 1800;
      /* v2.0.5：kick 的 setTimeout 到点后还要等下一次 vsync（平均 ~8ms）才真正进 loop，进 loop 后又花了 dt 绘制；
         这两段都算进节拍里，否则实际帧距 = gap + 8 + dt，慢机（dt 20ms）会从 25fps 掉到 ~15fps。 */
      return Math.max(0, frameGap(hot) - (nowT - pace.last) - (dt || 0) - 8);
    }
    if (S.sampleOn && S.dirty) return 0;
    return 150;                                                        /* 待机 / 样片 / PRO：低频看一眼状态即可 */
  }
  function loop(ts) {
    rafId = 0;
    if (document.hidden) { rafId = 0; return; }                        /* 切后台：彻底停调度（回前台 visibilitychange 里 kick） */
    if (previewCovered()) {
      if (!pace.paused && S.videoReady) { pace.paused = true; try { video.pause(); } catch (e) { } }
      kick(240); return;
    }
    if (pace.paused) { pace.paused = false; try { var pp = video.play(); if (pp && pp.catch) pp.catch(function () { }); } catch (e) { } pace.last = 0; }
    if (S.busy) { kick(70); return; }                                  /* 冲洗成片时让出 CPU/GPU：预览暂停绘制（成片从 video 当前帧取，不受影响） */
    var nowT = ts || performance.now();
    /* v2.0.0 录像：录制中按所选帧率，把「同一套滤镜 + 调色 + 相框 + 时间戳」画进离屏录制画布（captureStream → MediaRecorder） */
    if (S.rec && S.videoReady && S.stream) {
      var rg = 1000 / (S.rec.fps || 30);
      if (nowT - S.rec.last >= rg - 2) { S.rec.last = nowT; try { drawRecFrame(); } catch (e) { } }
    }
    var spent = 0;
    if (S.videoReady && S.stream) {
      /* 录像中预览降到 ~9fps，把 CPU 让给录制管线 */
      var gap = S.rec ? 110 : frameGap(nowT - pace.boost < 1800);
      if (nowT - pace.last >= gap - 1) { pace.last = nowT; var d0 = performance.now(); drawVideoFrame(); spent = performance.now() - d0; }
    }
    else if (S.sampleOn && S.dirty && S.sampleImg && S.sampleImg.complete && S.sampleImg.naturalWidth) { drawSampleFrame(); S.dirty = false; }
    if (S.rec) { rafId = requestAnimationFrame(loop); return; }         /* 录制中：vsync 连发，喂满 MediaRecorder */
    kick(nextDelay(nowT, spent));
  }

  /* =========================================================
     CAPTURE / DEVELOP
     ========================================================= */
  function toBlob(cv, type, q) {
    return new Promise(function (res, rej) {
      try { cv.toBlob(function (b) { b ? res(b) : rej(new Error('导出编码失败（可能内存不足）')); }, type, q); } catch (e) { rej(e); }
    });
  }
  function decodeBlob(blob) {
    var p;
    if (typeof createImageBitmap === 'function') {
      p = createImageBitmap(blob).then(function (bmp) { return { el: bmp, w: bmp.width, h: bmp.height }; }).catch(function () { return null; });
    } else p = Promise.resolve(null);
    return p.then(function (o) {
      if (o) return o;
      return new Promise(function (res) {
        var url = URL.createObjectURL(blob), img = new Image();
        img.onload = function () { res({ el: img, w: img.naturalWidth, h: img.naturalHeight }); };
        img.onerror = function () { URL.revokeObjectURL(url); res(null); };
        img.src = url;
      });
    });
  }
  function stamp(d) { return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()); }

  /* 超清档（>MAX_OUT_STILL）在部分机型上可能画布越界 / 编码失败 → 自动回退 4K 档重出一张，不让用户空手 */
  function develop(src, sw, sh, opts) {
    opts = opts || {};
    var p;
    try { p = developOnce(src, sw, sh, opts); } catch (e) { p = Promise.reject(e); }
    return p.catch(function (e) {
      if ((opts.maxW > MAX_OUT_STILL || opts.sr2) && !opts._retry) {
        console.warn('高像素档（上限 ' + opts.maxW + 'px' + (opts.sr2 ? ' / SR×2' : '') + '）失败，回退普通档：', e);
        toast(opts.sr2 ? '×2 超采样没成功，已回退普通档' : '超清档没成功，已回退 4K 档', 1900);
        return developOnce(src, sw, sh, Object.assign({}, opts, { maxW: MAX_OUT_STILL, _retry: true, sr2: false }));
      }
      throw e;
    });
  }
  function developOnce(src, sw, sh, opts) {
    var zoom = Math.max(1, opts.cropZoom || 1);
    var maxW = opts.maxW || MAX_OUT_LIVE;
    var when = new Date();
    var cc = coverCrop(sw, sh);
    var cw = cc[0] / zoom, ch = cc[1] / zoom;
    var sx = (sw - cw) / 2, sy = (sh - ch) / 2;
    var useQ = opts.applyQuality !== false;
    var odNormal = calcOut(sw, sh, zoom, maxW, useQ, false);
    var od = calcOut(sw, sh, zoom, maxW, useQ, !!opts.sr2);
    var outW = od[0], outH = od[1];
    var srApplied = !!opts.sr2 && (outW > odNormal[0] || outH > odNormal[1]);
    var cv = document.createElement('canvas'); cv.width = outW; cv.height = outH;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
    if (opts.mirror) {
      /* v2.0.0 前置自拍成片：只镜像画面本身，相框 / 时间戳 / 拍立得参数照常正写在上面 */
      cx.save(); cx.translate(outW, 0); cx.scale(-1, 1); cx.drawImage(src, sx, sy, cw, ch, 0, 0, outW, outH); cx.restore();
    } else cx.drawImage(src, sx, sy, cw, ch, 0, 0, outW, outH);
    /* 帧已经抓进画布：立刻熄掉 LED / 屏幕补光（不陪着后面的逐像素冲洗一直亮着） */
    if (opts.onFrame) { var ofn = opts.onFrame; opts.onFrame = null; try { ofn(); } catch (e) { } }
    var img = cx.getImageData(0, 0, outW, outH);
    var fadj = effectiveAdj();
    if (opts.flash) applyFlashAdj(fadj, opts.flashK);
    buildPipeline(S.filter, fadj)(img.data, outW, outH);
    if (srApplied) {
      /* ×2 只在冲洗这一瞬运行：先由画布高质量插值放大，再用轻量边缘感知 USM 恢复利落感；调色台锐度越高，自动增益越收，避免叠加白边 */
      var userSharp = clamp((S.adj.sharpen || 0) / 100, 0, 1);
      detailSharpen(img.data, outW, outH, 0.58 * (1 - 0.65 * userSharp));
    }
    cx.putImageData(img, 0, 0);
    img = null;   /* v1.9：33MP ImageData 约 133MB，回写画布后立刻松开引用，给 8K 相框解码/JPEG 编码让内存 */
    var ultraOut = outW > ULTRA_MIN_W;
    var frameId = null, frameUltra = false;
    var frameP = !S.frame ? Promise.resolve() : getHiFrame(S.frame, ultraOut).then(function (fi) {
      if (fi) { drawFrameAdapted(cx, fi, outW, outH, S.frame); frameId = S.frame; frameUltra = ultraOut; return; }
      if (!ultraOut) return;
      return getHiFrame(S.frame, false).then(function (h2) { if (h2) { drawFrameAdapted(cx, h2, outW, outH, S.frame); frameId = S.frame; } });   // ultra 缺图 → 退回 4K 框
    });
    return frameP.then(function () {
      drawStamp(cx, outW, outH, when);
      drawPolaroidSpecs(cx, outW, outH, when, zoom);
      return toBlob(cv, 'image/jpeg', 0.95);
    }).then(function (blob) {
      var now = when; S.seq++;
      var shot = {
        id: S.seq, blob: blob, url: URL.createObjectURL(blob), w: outW, h: outH,
        filename: 'ZZZCAM_' + stamp(now) + '_' + pad(S.seq) + '.jpg',
        filterName: S.filter ? S.filter.name : '原片', frameTitle: frameId ? ((FRAMES.filter(function (f) { return f.id === frameId; })[0] || {}).title || frameId) : '无相框',
        zoom: zoom, source: opts.source || 'LIVE', bytes: blob.size, time: now, frameUltra: frameUltra, shotMode: shotTag(),
        sr: srApplied, srWanted: !!opts.sr2, srFromW: odNormal[0], srFromH: odNormal[1],
        ratio: S.ratio, stampName: S.stamp === 'off' ? '无时间戳' : (STAMP_TAGS[S.stamp] || S.stamp),
        flash: !!opts.flash
      };
      S.shots.unshift(shot); updateRollBadge();
      var reveal = function () {
        if (shot.shown) return;
        shot.shown = true;
        playSfx('done'); vibrate([16, 36, 24]);
        openReview(shot);
      };
      /* v1.9.1：机内快门（holdReview）→ 先让光圈动画播完再进回看；PRO 导入等普通冲洗立即进 */
      if (opts.holdReview && opts.reviewDelayP) return Promise.resolve(opts.reviewDelayP).then(reveal).then(function () { return shot; });
      reveal();
      return shot;
    });
  }

  /* =========================================================
     APERTURE SHUTTER · 光圈叶片快门（v1.9.2 重绘）
     6 片螺旋叶片绕镜筒排成一圈：每片 = 两条螺旋叶缝之间的一块扇叶（不是旧版「整圆挖圆」，
     所以再没有底部那块深色月牙遮挡）。按下后叶片整体旋转、铺满整个镜筒，中心孔径从 0.42R 收到
     一点暖光；回弹时反向旋开。质感：叶片沿切向做冷银→石墨的多段金属渐变，每条叶缝压在下层叶片上
     投一道软阴影，刃口从暖到冷一条细高光；外圈是带滚花刻纹的镜筒压圈 + 压圈主高光。
     节奏与 v1.9.1 相同：0–170ms 收拢 → 170–300ms 全闭停顿（235ms 闪白）→ 300–760ms 舒张回来，全程 0.76s。
     snap() 返回 Promise，动画播完才 resolve —— 成片等它结束再进回看。
     平时不跑任何循环，只在按快门时用 rAF 绘制。
     ========================================================= */
  var IRIS = (function () {
    var cv = $('irisCv'), ctx = (cv && cv.getContext) ? cv.getContext('2d') : null;
    var st = { t0: 0, raf: 0, firing: false, ringT: 0, cur: -1, done: null, gen: 0 };
    var N = 6, TAU = Math.PI * 2, NS = 22;          /* 6 片叶片；每条叶缝 22 个采样点 */
    var T_CLOSE = 170, T_HOLD = 300, T_END = 760;
    function easeIn(t) { return t * t * (0.55 + 0.45 * t); }   /* 先慢后快：叶片"咬合"上去 */
    function easeOut(t) { var u = 1 - t; return 1 - u * u * u; }
    function draw(c) {
      if (!ctx) return;
      c = clamp(c, 0, 1);
      st.cur = c;
      var w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, R = w / 2 - 1, i, k, u, r, th;
      var Rb = R * 0.845;                                  /* 叶片外缘半径（镜筒压圈内沿） */
      var A = R * (0.036 + 0.385 * Math.pow(1 - c, 1.25)); /* 中心孔径外接圆半径：0.42R → 0.036R */
      var rot = c * 0.78;                                  /* 叶片整体旋转（收拢时顺转 45°） */
      var beta = 0.46 + 0.30 * c;                          /* 叶缝螺旋扫角：越闭越卷 */

      /* ---------- 几何：6 条阿基米德螺旋叶缝（孔径顶点 → 外缘） ---------- */
      var seams = [], phis = [];
      for (i = 0; i < N; i++) {
        var phi = i * TAU / N + rot;
        phis.push(phi);
        var pts = [];
        for (k = 0; k <= NS; k++) {
          u = k / NS;
          r = A + (Rb - A) * u;
          th = phi + beta * Math.pow(u, 0.96);
          pts.push([cx + r * Math.cos(th), cy + r * Math.sin(th)]);
        }
        seams.push(pts);
      }
      /* 用中点二次曲线把采样点连成顺滑的叶缝（比折线顺，比贝塞尔省） */
      function seamCurve(p) {
        ctx.moveTo(p[0][0], p[0][1]);
        for (var k = 1; k < p.length - 1; k++) {
          var mx = (p[k][0] + p[k + 1][0]) / 2, my = (p[k][1] + p[k + 1][1]) / 2;
          ctx.quadraticCurveTo(p[k][0], p[k][1], mx, my);
        }
        ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
      }
      /* 从外缘沿叶缝反向走回孔径顶点（接在 arc 后面：不能 moveTo，否则 fill 会断开子路径） */
      function seamBack(p) {
        var n = p.length;
        ctx.lineTo(p[n - 1][0], p[n - 1][1]);
        for (var k = n - 2; k > 0; k--) {
          var mx = (p[k][0] + p[k - 1][0]) / 2, my = (p[k][1] + p[k - 1][1]) / 2;
          ctx.quadraticCurveTo(p[k][0], p[k][1], mx, my);
        }
        ctx.lineTo(p[0][0], p[0][1]);
      }
      /* 第 idx 片叶：叶缝 idx 从孔径顶点向外 → 外缘圆弧 → 叶缝 idx+1 反向回孔径 → 六边形孔径的一条边 */
      function bladePath(idx) {
        var a = seams[idx], b = seams[(idx + 1) % N];
        ctx.beginPath();
        seamCurve(a);
        ctx.arc(cx, cy, Rb, phis[idx] + beta, phis[(idx + 1) % N] + beta, false);
        seamBack(b);
        ctx.closePath();
      }

      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.clip();

      /* ---------- 1. 镜筒底：石墨金属 ---------- */
      var bg = ctx.createLinearGradient(cx - R * 0.75, cy - R * 0.75, cx + R * 0.75, cy + R * 0.75);
      bg.addColorStop(0, '#454A60'); bg.addColorStop(0.32, '#2A2D3C'); bg.addColorStop(0.66, '#14151D'); bg.addColorStop(1, '#07070B');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);

      /* ---------- 2. 孔径深处：暖橙测距光（收得越小越像一颗光点） ---------- */
      var gr = Math.max(A * 1.72, R * 0.09);
      var ag = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr);
      ag.addColorStop(0, '#FFFEF2'); ag.addColorStop(0.2, '#FFF08A'); ag.addColorStop(0.46, '#FFB62E');
      ag.addColorStop(0.76, '#E4630B'); ag.addColorStop(1, '#5E1F02');
      ctx.beginPath(); ctx.arc(cx, cy, Rb, 0, TAU); ctx.fillStyle = ag; ctx.fill();

      /* ---------- 3. 6 片螺旋叶片：平铺 + 切向金属渐变（迎刃冷银 → 叶根石墨） ---------- */
      for (i = 0; i < N; i++) {
        var sa = seams[i], sb = seams[(i + 1) % N];
        var ma = sa[Math.round(NS * 0.52)], mb = sb[Math.round(NS * 0.52)];
        var lg = ctx.createLinearGradient(ma[0], ma[1], mb[0], mb[1]);
        lg.addColorStop(0, '#F4F7FF'); lg.addColorStop(0.045, '#CDD4EE'); lg.addColorStop(0.13, '#959EC4');
        lg.addColorStop(0.30, '#606789'); lg.addColorStop(0.50, '#40455E'); lg.addColorStop(0.68, '#2A2D40');
        lg.addColorStop(0.85, '#1B1D2A'); lg.addColorStop(1, '#12131C');
        bladePath(i);
        ctx.fillStyle = lg; ctx.fill();
      }

      /* ---------- 4. 叠压阴影：每条叶缝的刃口压在下层叶片（idx-1）上投一道软阴影 ---------- */
      ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
      var sw = [0.10, 0.062, 0.034], sAlpha = ['rgba(4,5,10,.20)', 'rgba(4,5,10,.24)', 'rgba(4,5,10,.30)'];
      for (i = 0; i < N; i++) {
        ctx.save();
        bladePath((i + N - 1) % N); ctx.clip();
        for (k = 0; k < 3; k++) {
          ctx.beginPath(); seamCurve(seams[i]);
          ctx.lineWidth = R * sw[k]; ctx.strokeStyle = sAlpha[k]; ctx.stroke();
        }
        ctx.restore();
      }

      /* ---------- 5. 刃口：靠孔径一段是被暖光照亮的金边，靠外缘渐冷成钢蓝 ---------- */
      for (i = 0; i < N; i++) {
        var p = seams[i], v = p[0], e = p[p.length - 1];
        var eg = ctx.createLinearGradient(v[0], v[1], e[0], e[1]);
        eg.addColorStop(0, 'rgba(255,214,150,.92)'); eg.addColorStop(0.3, 'rgba(255,240,214,.62)');
        eg.addColorStop(0.68, 'rgba(214,224,246,.46)'); eg.addColorStop(1, 'rgba(190,204,236,.30)');
        ctx.beginPath(); seamCurve(p);
        ctx.lineWidth = Math.max(1.4, R * 0.0155); ctx.strokeStyle = eg; ctx.stroke();
        ctx.beginPath(); seamCurve(p);
        ctx.lineWidth = Math.max(0.8, R * 0.0062); ctx.strokeStyle = 'rgba(255,253,244,.55)'; ctx.stroke();
      }

      /* ---------- 6. 叶片受光层：孔径暖反光 + 左上主光/右下压暗 + 镜筒投下的内阴影 ---------- */
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, Rb, 0, TAU); ctx.clip();
      var wg = ctx.createRadialGradient(cx, cy, A * 0.75, cx, cy, A + R * 0.30);
      wg.addColorStop(0, 'rgba(255,158,58,.40)'); wg.addColorStop(0.55, 'rgba(255,120,28,.13)'); wg.addColorStop(1, 'rgba(255,120,28,0)');
      ctx.fillStyle = wg; ctx.fillRect(0, 0, w, h);
      var dl = ctx.createLinearGradient(cx - Rb * 0.72, cy - Rb * 0.76, cx + Rb * 0.72, cy + Rb * 0.78);
      dl.addColorStop(0, 'rgba(255,252,240,.22)'); dl.addColorStop(0.3, 'rgba(255,250,236,.06)'); dl.addColorStop(0.52, 'rgba(255,255,255,0)');
      dl.addColorStop(0.78, 'rgba(0,0,0,.20)'); dl.addColorStop(1, 'rgba(0,0,0,.44)');
      ctx.fillStyle = dl; ctx.fillRect(0, 0, w, h);
      var rs = ctx.createRadialGradient(cx, cy, Rb - R * 0.105, cx, cy, Rb);
      rs.addColorStop(0, 'rgba(0,0,0,0)'); rs.addColorStop(1, 'rgba(0,0,0,.62)');
      ctx.beginPath(); ctx.arc(cx, cy, Rb, 0, TAU); ctx.fillStyle = rs; ctx.fill();
      ctx.restore();

      /* ---------- 7. 镜筒压圈：石墨环 + 滚花刻纹 + 左上高光 + 下缘一丝暖反光 ---------- */
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.arc(cx, cy, Rb, 0, TAU, true);
      var rg = ctx.createRadialGradient(cx, cy, Rb, cx, cy, R);
      rg.addColorStop(0, '#04050A'); rg.addColorStop(0.09, '#0C0D14'); rg.addColorStop(0.17, '#3C4159');
      rg.addColorStop(0.34, '#262A3B'); rg.addColorStop(0.6, '#1A1D29'); rg.addColorStop(0.85, '#13141C'); rg.addColorStop(1, '#07070B');
      ctx.fillStyle = rg; ctx.fill('evenodd');
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.arc(cx, cy, Rb, 0, TAU, true); ctx.clip('evenodd');
      var rl = ctx.createLinearGradient(cx - R * 0.7, cy - R * 0.74, cx + R * 0.7, cy + R * 0.76);
      rl.addColorStop(0, 'rgba(255,246,228,.26)'); rl.addColorStop(0.42, 'rgba(255,246,228,0)'); rl.addColorStop(0.6, 'rgba(0,0,0,.10)'); rl.addColorStop(1, 'rgba(0,0,0,.44)');
      ctx.fillStyle = rl; ctx.fillRect(0, 0, w, h);
      /* 滚花：一明一暗两两成对，跟着叶片轻微转动 */
      var mid0 = Rb + R * 0.026, mid1 = R - R * 0.016, ticks = 48;
      ctx.lineWidth = Math.max(1, R * 0.011);
      for (k = 0; k < ticks; k++) {
        var ang = k * TAU / ticks + rot * 0.16;
        ctx.beginPath();
        ctx.moveTo(cx + mid0 * Math.cos(ang), cy + mid0 * Math.sin(ang));
        ctx.lineTo(cx + mid1 * Math.cos(ang), cy + mid1 * Math.sin(ang));
        ctx.strokeStyle = (k % 2 === 0) ? 'rgba(255,246,230,.06)' : 'rgba(0,0,0,.30)';
        ctx.stroke();
      }
      /* 压圈左上高光：三层叠出柔边，像打磨过的钢圈 */
      ctx.lineCap = 'round';
      var hr = Rb + R * 0.105;
      ctx.beginPath(); ctx.arc(cx, cy, hr, Math.PI * 1.03, Math.PI * 1.67);
      ctx.lineWidth = R * 0.075; ctx.strokeStyle = 'rgba(255,248,236,.11)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, hr, Math.PI * 1.08, Math.PI * 1.62);
      ctx.lineWidth = R * 0.040; ctx.strokeStyle = 'rgba(255,250,240,.17)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, hr, Math.PI * 1.20, Math.PI * 1.47);
      ctx.lineWidth = R * 0.015; ctx.strokeStyle = 'rgba(255,255,250,.46)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, hr, Math.PI * 0.16, Math.PI * 0.40);
      ctx.lineWidth = R * 0.05; ctx.strokeStyle = 'rgba(255,170,90,.10)'; ctx.stroke();
      ctx.restore();
      /* 压圈与叶片之间的暗缝 + 压圈内沿一道细亮线 */
      ctx.beginPath(); ctx.arc(cx, cy, Rb, 0, TAU);
      ctx.lineWidth = Math.max(1.4, R * 0.014); ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, Rb + R * 0.014, 0, TAU);
      ctx.lineWidth = Math.max(0.8, R * 0.006); ctx.strokeStyle = 'rgba(255,244,225,.18)'; ctx.stroke();

      ctx.restore();
    }
    function finish(g) {
      if (g !== undefined && g !== st.gen) return;   /* 旧动画的兜底计时器不能把新一次快门提前收掉 */
      st.firing = false; st.raf = 0; draw(0);
      var d = st.done; st.done = null; if (d) d();
    }
    function frame() {
      if (!st.firing) return;
      var e = performance.now() - st.t0, c;   /* 用 performance.now 计时：不依赖 rAF 时间戳（各端节拍不一致） */
      if (e < T_CLOSE) c = easeIn(e / T_CLOSE);
      else if (e < T_HOLD) c = 1;                                  /* 全闭停顿：界面闪白就在这段 */
      else if (e < T_END) c = 1 - easeOut((e - T_HOLD) / (T_END - T_HOLD));
      else { finish(st.gen); return; }
      draw(c);
      st.raf = requestAnimationFrame(frame);
    }
    function snap() {
      draw(0);
      if (st.done) { var prev = st.done; st.done = null; prev(); }   /* 上一次还没播完就被再次触发：先放行旧 Promise */
      st.gen++; var g = st.gen;
      st.firing = true; st.t0 = performance.now();
      if (st.raf) cancelAnimationFrame(st.raf);
      var p = new Promise(function (res) { st.done = res; });
      /* 兜底：切后台时 rAF 会被浏览器暂停，用计时器保证成片/回看不会卡死 */
      setTimeout(function () { if (st.gen === g && st.done) { if (st.raf) cancelAnimationFrame(st.raf); finish(g); } }, T_END + 260);
      st.raf = requestAnimationFrame(frame);
      var b = $('btnShutter');
      if (b) {
        b.classList.remove('firing'); void b.offsetWidth; b.classList.add('firing');
        clearTimeout(st.ringT); st.ringT = setTimeout(function () { b.classList.remove('firing'); }, T_END + 40);
      }
      return p;
    }
    return { draw: draw, snap: snap };
  })();

  /* LIVE 成片：只用同一支 <video> 的当前帧裁切。预览怎么裁、成片就怎么裁 —— 横屏 / 旋转 / 竖幅
     都同源同朝向，彻底避免 ImageCapture.takePhoto() 在手机横持时方向与取景不一致、成片转 90° 的问题。 */
  function captureLive() {
    if (S.busy) return;
    S.busy = true; $('btnShutter').classList.add('busy');
    var animP = IRIS.snap(); playSfx('shutter'); vibrate(20); setTimeout(flash, 235);
    syncVideoDims();
    if (!S.videoReady || !video.videoWidth) { S.busy = false; $('btnShutter').classList.remove('busy'); toast('取景已停止，请重新开启相机'); return; }
    if (S.sr2) toast('×2 超采样冲洗中…', 2400);
    /* v2.0.4 闪光灯：光圈动画 / 快门声 / 闪白在点下快门那一刻先走；真补光先亮灯 FLASH_LEAD ms 再抓帧，总时长不变。
       ledTry = 后置直接调 LED torch（不看 getCapabilities，iPhone Safari 17+ 也走这条；安卓只是确认有灯）；
       useFill = 前摄没有 LED → 屏幕暖光补光；steady = 手电筒常亮中（LED 已亮着，不重复开关）。
       flashK = 成片闪光风格强度：确认 LED 0.15 / 后置尝试点灯 0.5 / 屏幕补光 0.75 / 纯模拟 1。 */
    var useFlash = !!S.flash;
    var ledTry = S.facing === 'environment' && !!S.track && !S.torchFail;
    var steady = !!(S.torchOn && ledTry);
    var useFill = S.facing === 'user';
    var needLead = useFlash && !steady && (ledTry || useFill);
    clearTimeout(torchBlinkT);
    if (useFlash && ledTry && !steady) applyTorch(true);
    if (useFlash && useFill) setFillLight(true);
    var lightOn = true;
    var offLight = function () {
      if (!lightOn) return; lightOn = false;          /* 幂等：onFrame 熄一次、develop 返回再调一次也不重复下指令 */
      if (useFlash && ledTry && !steady) applyTorch(false);
      if (useFlash && useFill) setFillLight(false);
    };
    var flashK = !useFlash ? 0 : ((steady || S.hasTorch) ? 0.15 : (ledTry ? 0.5 : (useFill ? 0.75 : 1)));
    var grab = needLead ? new Promise(function (r) { setTimeout(r, FLASH_LEAD); }) : Promise.resolve();
    grab.then(function () {
      var p = develop(video, S.vw, S.vh, { cropZoom: S.swZoom, maxW: MAX_OUT_LIVE, source: 'LIVE 取景帧', applyQuality: true, sr2: S.sr2, holdReview: true, reviewDelayP: animP, mirror: S.facing === 'user', flash: useFlash, flashK: flashK, onFrame: offLight });
      offLight();                          /* develop 返回时帧已抓完（onFrame 可能已熄过，幂等） */
      return p;
    }).catch(function (e) { offLight(); console.error(e); toast('拍摄失败：' + ((e && e.message) || e)); })
      .then(function () { S.busy = false; $('btnShutter').classList.remove('busy'); });
  }

  function captureSample() {
    if (S.busy) return;
    S.busy = true; var animP = IRIS.snap(); playSfx('shutter'); vibrate(20); setTimeout(flash, 235);
    if (S.sr2) toast('×2 超采样冲洗中…', 2400);
    develop(S.sampleImg, S.sampleImg.naturalWidth, S.sampleImg.naturalHeight, { cropZoom: S.swZoom, maxW: MAX_OUT_STILL, source: 'SAMPLE 样片', sr2: S.sr2, holdReview: true, reviewDelayP: animP, flash: !!S.flash, flashK: 1 })
      .catch(function (e) { toast('失败：' + e.message); })
      .then(function () { S.busy = false; });
  }

  function handleProFile(file) {
    if (!file) return;
    toast('正在读取原片…', 1200);
    decodeBlob(file).then(function (o) {
      if (!o) throw new Error('无法解码（ProRAW DNG 请先转 JPEG/HEIC）');
      var label = 'PRO 原片 ' + o.w + '×' + o.h;
      var hiPath = o.w > ULTRA_MIN_W;
      toast('原片 ' + o.w + '×' + o.h + (hiPath ? ' · 8K 超清冲洗中…' : (S.sr2 ? ' · ×2 超采样冲洗中…' : ' · 冲洗中…')), 1500);
      return new Promise(function (r) { setTimeout(r, 60); }).then(function () {
        return develop(o.el, o.w, o.h, { cropZoom: 1, maxW: MAX_OUT_ULTRA, source: label, applyQuality: false, sr2: S.sr2 });
      });
    }).catch(function (e) { console.error(e); toast('读取失败：' + ((e && e.message) || e)); });
  }

  /* =========================================================
     REVIEW / SAVE / ROLL
     ========================================================= */
  function updateRollBadge() {
    var n = S.shots.length, b = $('rollCount');
    b.textContent = n; b.classList.toggle('hidden', n === 0);
    $('btnRoll').classList.toggle('has', n > 0);
  }
  function hideToast() { $('toast').classList.remove('show'); clearTimeout(toastT); }
  function openReview(shot) {
    hideToast();
    S.revShot = shot;
    var isV = shot.kind === 'video';          /* v2.0.0：录像成片走 <video> 回看，照片照旧 <img> */
    var im = $('reviewImg'), vd = $('reviewVid'), rv = $('review');
    rv.classList.toggle('isvid', isV);
    $('revTitle').innerHTML = isV ? 'MOTION FILM <span>// 已录制</span>' : 'FILM DEVELOPED <span>// 已冲洗</span>';
    $('revDim').textContent = shot.w + '×' + shot.h;
    if (isV) {
      im.classList.add('hidden'); im.removeAttribute('src');
      vd.classList.remove('hidden');
      try { vd.muted = false; vd.src = shot.url; vd.load(); } catch (e) { }
      $('revMp').textContent = shot.fps + ' FPS · ' + fmtDur(shot.dur);
      $('revMeta').textContent = (shot.ratio || '16:9') + ' ／ ' + shot.tag + ' · ' + shot.fps + 'fps' + (shot.raw ? '（原片直录）' : '') + ' ／ ' + (shot.facing === 'user' ? '前置自拍' : '后置') + ' ／ 滤镜 ' + shot.filterName + ' ／ 相框 ' + shot.frameTitle + ' ／ 时间戳 ' + shot.stampName + ' ／ ×' + (shot.zoom || 1).toFixed(1) + ' ／ ' + shot.source + ' ／ ' + (shot.ext || 'mp4').toUpperCase() + ' ' + (shot.bytes / 1048576).toFixed(2) + ' MB';
    } else {
      try { vd.pause(); } catch (e) { }
      vd.classList.add('hidden'); vd.removeAttribute('src'); try { vd.load(); } catch (e) { }
      im.classList.remove('hidden');
      im.src = shot.url;
      $('revMp').textContent = (shot.w * shot.h / 1e6).toFixed(1) + ' MP';
      $('revMeta').textContent = (shot.ratio || '16:9') + ' ／ 挡位 ' + (shot.shotMode || '—') + ' ／ 滤镜 ' + shot.filterName + (shot.flash ? ' ／ ⚡闪光' : '') + ' ／ 相框 ' + shot.frameTitle + (shot.frameUltra ? '（8K 超清）' : '') + (shot.sr ? ' ／ 超采样 ×2（' + shot.srFromW + '→' + shot.w + '）' : '') + ' ／ 时间戳 ' + (shot.stampName || '无') + ' ／ ×' + shot.zoom.toFixed(1) + ' ／ ' + shot.source + ' ／ ' + (shot.bytes / 1048576).toFixed(2) + ' MB';
    }
    rv.classList.remove('hidden');
    if (!isV) { im.style.animation = 'none'; void im.offsetWidth; im.style.animation = ''; }
  }
  function closeReview() {
    $('review').classList.add('hidden');
    try { $('reviewVid').pause(); } catch (e) { }
  }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob); var a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 30000);
  }
  function shareOrSave(shot, preferShare) {
    if (!shot) return;
    var file = null;
    var isV = shot.kind === 'video';
    try { file = new File([shot.blob], shot.filename, { type: shot.mime || 'image/jpeg' }); } catch (e) { }
    if (preferShare && file && navigator.canShare && navigator.share) {
      var ok = false; try { ok = navigator.canShare({ files: [file] }); } catch (e) { ok = false; }
      if (ok) {
        navigator.share({ files: [file], title: shot.filename }).then(function () {
          toast(isV ? '已打开系统分享\n选「存储视频」就会进相册' : '已打开系统分享\n选「存储图像」就会进相册', 2600);
        }).catch(function (e) {
          if (e && e.name === 'AbortError') return;
          downloadBlob(shot.blob, shot.filename); toast('分享不可用，已改为下载文件', 2400);
        });
        return;
      }
    }
    downloadBlob(shot.blob, shot.filename);
    toast(preferShare ? '此浏览器不支持直接分享 · 已下载 ' + shot.filename : '已开始下载 ' + shot.filename, 2600);
  }
  function openRoll() {
    if (S.rec) { toast('录制中…先按快门停止录制'); return; }
    var grid = $('rollGrid'); grid.innerHTML = '';
    if (!S.shots.length) grid.innerHTML = '<div class="roll-empty">还没有照片<br>按下橙色快门冲洗第一张吧</div>';
    else S.shots.forEach(function (sh) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'roll-item';
      if (sh.kind === 'video') b.innerHTML = '<video src="' + sh.url + '" muted playsinline preload="metadata"></video><b>▶ ' + sh.w + '×' + sh.h + ' · ' + fmtDur(sh.dur) + '</b>';
      else b.innerHTML = '<img src="' + sh.url + '" alt=""><b>' + sh.w + '×' + sh.h + '</b>';
      b.addEventListener('click', function () { $('roll').classList.add('hidden'); openReview(sh); });
      grid.appendChild(b);
    });
    $('roll').classList.remove('hidden');
  }

  /* =========================================================
     UI BUILDERS
     ========================================================= */
  function buildFrameStrip() {
    var strip = $('frameStrip'); strip.innerHTML = '';
    var none = document.createElement('button'); none.type = 'button'; none.className = 'rchip none on'; none.dataset.id = '';
    none.innerHTML = '<span class="rimg"></span><span class="rname">NO FRAME · 原片</span>';
    strip.appendChild(none);
    FRAMES.forEach(function (f) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'rchip'; b.dataset.id = f.id;
      b.innerHTML = '<span class="rimg" style="background-image:url(assets/frames/thumbs/' + f.id + '.png)"></span><span class="rname">' + esc(FRAME_SHORT[f.id] || f.id) + '</span>';
      b.title = f.title; strip.appendChild(b);
    });
    strip.addEventListener('click', function (e) { var b = e.target.closest('.rchip'); if (b) setFrame(b.dataset.id || null); });
  }
  function setFrame(id) {
    S.frame = id || null; S.dirty = true;
    $$('#frameStrip .rchip').forEach(function (b) { b.classList.toggle('on', (b.dataset.id || '') === (id || '')); });
    $('viewport').classList.toggle('framed', !!id);
    $('viewport').classList.toggle('instant', id === 'instant');
    var on = $('#frameStrip .rchip.on'); if (on && on.scrollIntoView) { try { on.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) { } }
    if (id) getHiFrame(id);
    if (S.booted) playSfx(id ? 'tickB' : 'tickA');
  }
  function splitName(name) { var p = String(name).split('·'); return [(p[0] || '').trim(), (p[1] || '').trim()]; }
  function buildFilterStrip() {
    var strip = $('filterStrip'); strip.innerHTML = '';
    var none = document.createElement('button'); none.type = 'button'; none.className = 'fchip'; none.dataset.id = ''; none.dataset.group = 'zzz';
    none.innerHTML = '<span class="fimg" style="background-image:url(assets/filters/none.jpg)"></span><span class="fen">NONE</span><span class="fzh">原片直出</span>';
    strip.appendChild(none);
    FILTERS.forEach(function (f) {
      var p = splitName(f.name); var en = p[0].replace(/^KODAK\s+/i, '').replace(/^CHARMERA\s+/i, '');
      var b = document.createElement('button'); b.type = 'button'; b.className = 'fchip'; b.dataset.id = f.id; b.dataset.group = f.group;
      b.innerHTML = '<span class="fimg" style="background-image:url(assets/filters/' + f.id + '.jpg)"></span><span class="fen">' + esc(en) + '</span><span class="fzh">' + esc(p[1]) + '</span>';
      strip.appendChild(b);
    });
    strip.addEventListener('click', function (e) { var b = e.target.closest('.fchip'); if (b) setFilter(b.dataset.id || null); });
    applyGroupFilter('zzz');
  }
  function applyGroupFilter(g) {
    $$('.ftab').forEach(function (t) { t.classList.toggle('on', t.dataset.group === g); });
    $$('#filterStrip .fchip').forEach(function (c) { c.style.display = (c.dataset.group === g) ? '' : 'none'; });
    var n = FILTERS.filter(function (f) { return f.group === g; }).length + (g === 'zzz' ? 1 : 0);
    $('fcount').textContent = pad(n) + ' 款';
    $('filterStrip').scrollLeft = 0;
  }
  function setFilter(id) {
    if (S.rec) { toast('录制中不能换滤镜'); return; }
    S.filter = id ? (FILTERS.filter(function (f) { return f.id === id; })[0] || null) : null;
    rebuildPipe();
    $$('#filterStrip .fchip').forEach(function (c) { c.classList.toggle('on', (c.dataset.id || '') === (id || '')); });
    if (S.booted) playSfx('tickA');
    var on = $('#filterStrip .fchip.on'); if (on && on.scrollIntoView) { try { on.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) { } }
  }

  function setFill(input) {
    var mn = parseFloat(input.min), mx = parseFloat(input.max);
    input.style.setProperty('--fill', ((input.value - mn) / (mx - mn) * 100) + '%');
  }
  function updateZoomUI() {
    $('zoomVal').textContent = '×' + S.zoom.toFixed(1);
    $('vpZoom').textContent = '×' + S.zoom.toFixed(1);
    var r = $('zoomRange'); r.value = S.zoom; setFill(r);
    $$('.zp').forEach(function (b) { b.classList.toggle('on', Math.abs(parseFloat(b.dataset.z) - S.zoom) < 0.03); });
  }

  /* shot dial (P/A/S/M) */
  function syncShotUI() {
    var sp = shotSpec(), m = S.shot.mode;
    $$('#modeDial button').forEach(function (b) { b.classList.toggle('on', b.dataset.sm === m); });
    var r = $('shotRange');
    r.min = 0; r.max = sp.max; r.step = 1; r.value = sp.val; setFill(r);
    var txt = sp.fmt(sp.val);
    $('shotOut').textContent = txt;
    var vp = $('vpShot'); if (vp) vp.textContent = m + ' · ' + txt;
    $('shotrow').dataset.mode = m;
    /* 取景器左下「EV 模拟测光尺」：指针随挡位 / 参数实时摆动（大光圈、慢门、高 ISO、+EV → 偏右） */
    var evPct = 50;
    if (m === 'A') evPct = 100 - (sp.val / Math.max(1, sp.max)) * 100;
    else if (m === 'S' || m === 'M') evPct = (sp.val / Math.max(1, sp.max)) * 100;
    else evPct = ((EV_STOPS[sp.val] + 2) / 4) * 100;
    var evw = $('vpEv'); if (evw) evw.style.setProperty('--ev', evPct.toFixed(1) + '%');
  }
  function setShotMode(m) {
    if (S.rec) { toast('录制中不能改挡位'); return; }
    if (!m || S.shot.mode === m) return;
    S.shot.mode = m; AE.on = false; AE.tick = 0;
    rebuildPipe(); syncShotUI();
    if (S.booted) { playSfx('tickB'); toast(SHOT_TIPS[m], 2300); }
  }
  function onShotInput(i) {
    var m = S.shot.mode;
    if (m === 'A') S.shot.f = i; else if (m === 'S') S.shot.tv = i; else if (m === 'M') S.shot.iso = i; else S.shot.ev = i;
    rebuildPipe(); syncShotUI();
  }

  /* adjust sliders */
  var ADJ = [
    ['adjExposure', 'outExposure', 'exposure', function (v) { return (v > 0 ? '+' : '') + (v / 50).toFixed(1) + ' EV'; }],
    ['adjContrast', 'outContrast', 'contrast', function (v) { return (v > 0 ? '+' : '') + v; }],
    ['adjSaturation', 'outSaturation', 'saturation', function (v) { return (v > 0 ? '+' : '') + v; }],
    ['adjTemp', 'outTemp', 'temp', function (v) { return v === 0 ? '0' : (v > 0 ? '+W' + v : 'C' + Math.abs(v)); }],
    ['adjGrain', 'outGrain', 'grain', function (v) { return String(v); }],
    ['adjVignette', 'outVignette', 'vignette', function (v) { return String(v); }],
    ['adjSharpen', 'outSharpen', 'sharpen', function (v) { return v ? '+' + v : '0'; }]
  ];
  function syncAdjustUI() {
    var any = false;
    ADJ.forEach(function (a) {
      var inp = $(a[0]), out = $(a[1]), v = S.adj[a[2]];
      inp.value = v; setFill(inp); out.textContent = a[3](v); if (v) any = true;
    });
    $('btnAdjust').classList.toggle('has', any);
  }
  function onAdjustInput(key, val) {
    S.adj[key] = val;
    rebuildPipe();
    syncAdjustUI();
  }

  /* =========================================================
     MODE / SAMPLE
     ========================================================= */
  function setMode(m) {
    if (S.rec) { toast('录制中…先按快门停止录制'); return; }
    if (S.mode === m) { if (m === 'live' && !S.videoReady && !S.sampleOn) startCamera(); return; }
    S.mode = m;
    $$('#modeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === m); });
    if (m === 'pro') {
      if (S.vmode) S.vmode = false;          /* 切 PRO 自动退出录像模式（PRO 走系统相机，不走我们的录像管线） */
      stopCamera(); S.sampleOn = false; S.dirty = true;
      $('proPanel').classList.remove('hidden');
      hideStatus();
      $('zoomrow').classList.add('disabled');
      syncVideoUI();                         /* 里面会刷新 recTxt = STBY / vpTag = ● PRO / hudRes = PRO… */
      $('rec').classList.add('off');
      try { vctx.fillStyle = '#0b0b0c'; vctx.fillRect(0, 0, S.pw, S.ph); } catch (e) { }
    } else {
      $('proPanel').classList.add('hidden');
      $('rec').classList.remove('off');
      $('zoomrow').classList.remove('disabled');
      syncVideoUI(); startCamera();
    }
  }
  function enableSample() {
    if (S.rec) { toast('录制中…先按快门停止录制'); return; }
    S.mode = 'live'; S.vmode = false;          /* 样片演示只演拍照；录像模式自动退出 */
    $$('#modeSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === 'live'); });
    $('proPanel').classList.add('hidden');
    stopCamera(); S.sampleOn = true; S.zoom = 1; S.swZoom = 1; S.dirty = true;
    $('rec').classList.remove('off');
    $('zoomrow').classList.remove('disabled');
    syncVideoUI(); hideStatus(); updateZoomUI();
    toast('样片演示 · 滤镜 / 相框 / 调色实时生效', 2200);
  }

  /* =========================================================
     v2.0.0 · 镜头切换（前置 / 后置）+ 录像（画布合成 → MediaRecorder）
     - 录像与拍照共用同一条管线：取景帧 → 滤镜 / 调色 → 相框 → 时间戳 → 拍立得参数
     - 默认 1080P · 30fps：镜头流只讨 1080p30（最省），录制画布 1920×1080，码率 ~7.5Mbps
     - 清晰度档：720P / 1080P(默认) / 2K / MAX（给到多少吃多少，封顶 4K）；帧率 30(默认) / 60
     - 换清晰度 / 帧率 / 镜头 / 进出录像模式都会按新约束重开镜头流；录制中锁定这些开关
     ========================================================= */
  var VRES_TAG = { '720': '720P', '1080': '1080P', '2k': '2K', 'max': 'MAX' };
  function videoTag(w, h) { var m = Math.min(w, h); return m >= 2100 ? '4K' : m >= 1400 ? '2K' : m >= 1000 ? '1080P' : m >= 650 ? '720P' : 'SD'; }
  function fmtDur(sec) { sec = Math.max(0, Math.round(sec || 0)); return pad(Math.floor(sec / 60)) + ':' + pad(sec % 60); }
  /* 录像输出尺寸：按当前画幅比例 + 清晰度档，受镜头流实际像素限制，并封顶在 iOS 画布安全区（长边 ≤ 3840、总像素 ≤ 3840×2160） */
  function recDims() {
    var a = aspect();
    var vw = S.videoReady ? S.vw : 1920, vh = S.videoReady ? S.vh : 1080;
    var cc = coverCrop(vw || 1920, vh || 1080);
    var shortMax = Math.max(2, Math.min(cc[0], cc[1]));
    var want = S.vres === '720' ? 720 : S.vres === '2k' ? 1440 : S.vres === 'max' ? 0 : 1080;
    var s = want ? Math.min(want, shortMax) : shortMax;
    var w, h;
    if (a >= 1) { h = s; w = s * a; } else { w = s; h = s / a; }
    w = Math.max(2, Math.round(w / 2) * 2); h = Math.max(2, Math.round(h / 2) * 2);
    var k = 1, lg = Math.max(w, h);
    if (lg > 3840) k = Math.min(k, 3840 / lg);
    if (w * h > 3840 * 2160) k = Math.min(k, Math.sqrt(3840 * 2160 / (w * h)));
    if (k < 1) { w = Math.max(2, Math.floor(w * k / 2) * 2); h = Math.max(2, Math.floor(h * k / 2) * 2); }
    return { w: w, h: h, tag: videoTag(w, h) };
  }
  function pickVideoMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    /* Safari / iOS：mp4(avc1) 优先；Chrome / Edge：mp4 可用就 mp4，否则 webm */
    var list = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) { } }
    return '';
  }
  /* 录像相框优先用 4K 高清版（assets/frames/hi，4032 宽）：1080P / 2K 下相框文字与线条不糊；没加载好先拿预览版顶上 */
  function preloadRecFrame() {
    if (!S.rec) return;
    if (S.recHiId === S.frame) return;
    S.recHiId = S.frame; S.recHi = null;
    if (!S.frame) return;
    var want = S.frame;
    getHiFrame(want, false).then(function (img) { if (img && S.rec && S.recHiId === want) S.recHi = img; }).catch(function () { });
  }
  function recFrameImg() {
    if (!S.frame) return null;
    if (S.recHi && S.recHiId === S.frame && S.recHi.complete && S.recHi.naturalWidth) return S.recHi;
    return null;
  }
  function drawRecFrame() {
    var R = S.rec; if (!R || R.raw) return;
    if (video.readyState < 2 || !video.videoWidth) return;
    preloadRecFrame();
    var vw = video.videoWidth, vh = video.videoHeight;
    var cc = coverCrop(vw, vh); var cw = cc[0], ch = cc[1];
    var z = Math.max(1, S.swZoom || 1); var sw = cw / z, sh = ch / z;
    var sx = (vw - sw) / 2, sy = (vh - sh) / 2;
    var ctx = R.ctx, W = R.w, H = R.h;
    ctx.save();
    if (R.facing === 'user') { ctx.translate(W, 0); ctx.scale(-1, 1); }   /* 前置：只镜像取景画面，相框 / 时间戳照常正写 */
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    try { ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H); } catch (e) { ctx.restore(); return; }
    ctx.restore();
    postProcess(ctx, W, H, recFrameImg());
    R.n++;
  }
  function startRec() {
    if (S.rec || S.busy) return;
    if (!S.vmode) return;
    if (!S.videoReady || !S.stream || !video.videoWidth) { toast('取景还没就绪 · 稍等一下再按'); return; }
    if (typeof MediaRecorder === 'undefined') { toast('这个浏览器不支持录像（没有 MediaRecorder）\n可改用系统相机 / PRO 原相机', 2600); return; }
    var mime = pickVideoMime();
    if (!mime) { toast('这个浏览器不支持视频编码，录不了', 2400); return; }
    var d = recDims(); if (d.w < 32 || d.h < 32) { toast('分辨率异常，换一档试试'); return; }
    var cv = document.createElement('canvas'); cv.width = d.w; cv.height = d.h;
    var ctx = null;
    try { ctx = cv.getContext('2d', { willReadFrequently: true, alpha: false }); } catch (e) { ctx = null; }
    if (!ctx) { try { ctx = cv.getContext('2d'); } catch (e2) { ctx = null; } }
    var raw = true, stream = null;
    if (ctx && typeof cv.captureStream === 'function') {
      try { stream = cv.captureStream(S.vfps >= 60 ? 60 : 30); raw = !stream; } catch (e3) { stream = null; raw = true; }
    }
    if (!stream) { stream = S.stream; raw = true; }   /* 兜底：浏览器不支持画布录制 → 直录镜头原片（不带滤镜 / 相框） */
    if (!stream) { toast('录像初始化失败'); return; }
    var fpsR = S.vfps >= 60 ? 60 : 30;
    var bps = Math.round(clamp(d.w * d.h * fpsR * 0.12, 2500000, 40000000));
    var mr = null, mrErr = null;
    try { mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bps }); } catch (e4) { mr = null; mrErr = e4; }
    if (!mr) { try { mr = new MediaRecorder(stream); mrErr = null; } catch (e5) { mr = null; mrErr = e5; } }
    if (!mr) { toast('录像初始化失败：' + ((mrErr && mrErr.message) || '未知')); try { if (!raw) stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e6) { } return; }
    var R = {
      cv: cv, ctx: ctx, stream: stream, mr: mr, chunks: [], raw: raw,
      w: d.w, h: d.h, tag: d.tag, vfps: fpsR, fps: fpsR,
      ratio: S.ratio, facing: S.facing, zoom: S.zoom, t0: Date.now(), last: 0, n: 0, done: false
    };
    var realMime = String(mr.mimeType || mime);
    R.mime = realMime.split(';')[0] || (raw ? mime.split(';')[0] : 'video/mp4');
    R.ext = /mp4/i.test(R.mime) ? 'mp4' : 'webm';
    mr.ondataavailable = function (e) { if (e.data && e.data.size) R.chunks.push(e.data); };
    mr.onerror = function (ev) { console.error('MediaRecorder error', ev); toast('录制出错，已停止并保存已录部分', 2200); abortRec(R); };
    mr.onstop = function () { finishRec(R, false); };
    S.rec = R;
    syncVideoUI();
    preloadRecFrame();
    drawRecFrame();                    /* 先画一帧：保证首帧就是带滤镜 / 相框的画面 */
    kick(0);                           /* v2.0.5：把按需唤醒的预览调度切到 rAF 连发，喂录制管线 */
    var started = false;
    try { mr.start(1000); started = true; } catch (e7) { try { mr.start(); started = true; } catch (e8) { mrErr = e8; } }
    if (!started) {
      S.rec = null; R.done = true; syncVideoUI();
      try { if (!raw) stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e9) { }
      toast('开始录制失败：' + ((mrErr && mrErr.message) || '未知'), 2400); return;
    }
    playSfx('tickB'); vibrate(26);
    toast((R.facing === 'user' ? '前置自拍 · ' : '') + '开始录制 ' + d.tag + ' ' + d.w + '×' + d.h + ' · ' + R.fps + 'FPS' + (raw ? '\n此浏览器不支持画布录制 · 直录原片（无滤镜相框）' : ''), raw ? 3200 : 1700);
  }
  function stopRec() {
    var R = S.rec; if (!R) return;
    S.rec = null; syncVideoUI();
    try { if (R.mr.state !== 'inactive') R.mr.stop(); else finishRec(R, false); } catch (e) { finishRec(R, true); }
  }
  function abortRec(R) {   /* 录制器自己报错：收尾并尽量保存已录部分 */
    if (S.rec === R) { S.rec = null; syncVideoUI(); }
    try { if (R.mr.state !== 'inactive') R.mr.stop(); else finishRec(R, true); } catch (e) { finishRec(R, true); }
  }
  function finishRec(R, isErr) {
    if (R.done) return; R.done = true;
    try { if (!R.raw && R.stream) R.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } }); } catch (e) { }
    if (S.rec === R) { S.rec = null; syncVideoUI(); }
    if (R.raw && document.hidden && S.stream === R.stream) { stopCamera(); setVpTag(); updateHudRes(); }   /* 直录兜底：等 MediaRecorder 收尾后再释放镜头 */
    var dur = Math.max(0.05, (Date.now() - R.t0) / 1000);
    var blob = null;
    try { blob = new Blob(R.chunks, { type: R.mime }); } catch (e) { blob = null; }
    if (!blob || !blob.size) { toast(isErr ? '录制失败，没有拿到视频数据' : '没录到内容 · 再试一次', 2400); return; }
    var now = new Date();
    var fileTitle = S.frame ? ((FRAMES.filter(function (f) { return f.id === S.frame; })[0] || {}).title || S.frame) : '无相框';
    var shot = {
      kind: 'video', blob: blob, url: URL.createObjectURL(blob), w: R.w, h: R.h,
      dur: dur, fps: R.fps, tag: R.tag, ext: R.ext, mime: R.mime, raw: R.raw, facing: R.facing,
      filename: 'ZZZCAM_VID_' + stamp(now) + '.' + R.ext,
      filterName: S.filter ? S.filter.name : '原片', frameTitle: fileTitle, zoom: R.zoom,
      ratio: R.ratio, stampName: S.stamp === 'off' ? '无时间戳' : (STAMP_TAGS[S.stamp] || S.stamp),
      source: R.raw ? 'LIVE 原片直录' : 'LIVE 录像', bytes: blob.size, time: now
    };
    S.shots.unshift(shot); updateRollBadge();
    playSfx('done'); vibrate([16, 36, 24]);
    openReview(shot);
  }
  function updateFlipUI() {
    var b = $('btnFlip'); if (!b) return;
    var front = S.facing === 'user';
    b.classList.toggle('on', front);
    b.setAttribute('aria-pressed', front ? 'true' : 'false');
    b.title = front ? '当前：前置自拍（点一下切回后置）' : '当前：后置（点一下切到前置自拍）';
    syncFlashUI();
  }
  function flipCamera() {
    if (!S.booted) return;
    if (S.rec) { toast('录制中不能切换镜头'); return; }
    if (S.busy) { toast('冲洗中…稍等一下再切镜头'); return; }
    S.facing = S.facing === 'user' ? 'environment' : 'user';
    updateFlipUI(); setVpTag(); S.dirty = true;
    playSfx('tickB'); vibrate(12);
    if (S.mode === 'live') startCamera();     /* startCamera 会停旧流、按新镜头重新要流（并退出样片模式） */
    else toast(S.facing === 'user' ? '已选前置镜头 · 切回 LIVE 生效' : '已选后置镜头', 1400);
  }
  function syncVideoUI() {
    var fb = $('fmtbar'); if (fb) fb.classList.toggle('vmode', !!S.vmode);
    var bv = $('btnVideo'); if (bv) { bv.classList.toggle('on', !!S.vmode); bv.classList.toggle('recording', !!(S.vmode && S.rec)); }
    var vt = $('vidTag'); if (vt) vt.textContent = S.vmode ? (S.rec ? 'REC' : 'ON') : 'OFF';
    var sh = $('btnShutter'); if (sh) { sh.classList.toggle('vid', !!(S.vmode && !S.rec)); sh.classList.toggle('vidrec', !!(S.vmode && S.rec)); }
    var app = $('app'); if (app) { app.classList.toggle('rec-on', !!S.rec); app.classList.toggle('rec-lock', !!S.rec); }
    var rt = $('recTxt'); if (rt) rt.textContent = S.mode === 'pro' ? 'STBY' : (S.rec ? 'REC' : (S.vmode ? 'VIDEO' : 'REC'));
    $$('#vqualSeg button[data-vr]').forEach(function (b) { b.classList.toggle('on', b.dataset.vr === S.vres); });
    $$('#vqualSeg button[data-vf]').forEach(function (b) { b.classList.toggle('on', parseInt(b.dataset.vf, 10) === S.vfps); });
    updateFlipUI();
    setVpTag(); updateHudRes();
  }
  function saveVidPrefs() { try { localStorage.setItem('zzzcam_vid', JSON.stringify({ res: S.vres, fps: S.vfps })); } catch (e) { } }
  function setVmode(on) {
    on = !!on;
    if (S.rec) { toast('录制中…先按快门停止录制'); return; }
    if (S.busy) { toast('冲洗中…稍等一下'); return; }
    if (S.vmode === on) return;
    if (on && S.mode === 'pro') { toast('PRO 原相机模式不能录像 · 先切回 LIVE'); return; }
    S.vmode = on;
    if (on && S.torchOn) { S.torchOn = false; applyTorch(false); }   /* 录像没有闪光灯/手电筒：进录像就熄 */
    syncVideoUI(); syncFlashUI();
    if (S.booted && S.mode === 'live') startCamera();   /* 按录像 / 拍照各自的清晰度重新要流 */
    if (S.booted) playSfx(on ? 'tickB' : 'tickA');
    if (S.booted) toast(on ? '录像模式 · ' + VRES_TAG[S.vres] + ' · ' + S.vfps + 'FPS（点橙色快门开始录制）' : '拍照模式 · 快门回到冲洗拍照', 2000);
  }
  function setVres(v) {
    if (!(v in VRES_TAG)) return;
    if (S.rec) { toast('录制中不能改清晰度'); return; }
    if (S.vres === v) return;
    S.vres = v; saveVidPrefs(); syncVideoUI();
    if (S.booted) playSfx('tickA');
    if (S.mode === 'live' && S.booted) startCamera();
    if (S.booted) toast('录像清晰度 · ' + VRES_TAG[v], 1400);
  }
  function setVfps(f) {
    if (f !== 30 && f !== 60) return;
    if (S.rec) { toast('录制中不能改帧率'); return; }
    if (S.vfps === f) return;
    S.vfps = f; saveVidPrefs(); syncVideoUI();
    if (S.booted) playSfx('tickA');
    if (S.mode === 'live' && S.booted) startCamera();
    if (S.booted) toast('录像帧率 · ' + f + ' FPS' + (f === 60 ? '（高帧率更吃性能，掉帧就选低一档清晰度）' : ''), f === 60 ? 2400 : 1400);
  }

  /* =========================================================
     FORMAT / QUALITY / DATE STAMP
     ========================================================= */
  function syncVideoDims() {
    try { if (video.videoWidth && video.videoHeight) { S.vw = video.videoWidth; S.vh = video.videoHeight; } } catch (e) { }
  }
  /* 取景框按可用舞台空间等比放大/缩小（横竖屏、竖幅、方格都不被裁切） */
  function layoutViewport() {
    var st = $('stage'), vp = $('viewport'); if (!st || !vp) return;
    if (!st.clientWidth || !st.clientHeight) return;
    var cs = getComputedStyle(st);
    var aw = st.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0);
    var ah = st.clientHeight - parseFloat(cs.paddingTop || 0) - parseFloat(cs.paddingBottom || 0);
    if (aw <= 0 || ah <= 0) return;
    var a = aspect();
    var w = Math.min(aw, 1080, ah * a), h = w / a;
    vp.style.width = Math.round(w) + 'px'; vp.style.height = Math.round(h) + 'px'; vp.style.aspectRatio = String(a);
  }
  function onViewportChange() {
    layoutViewport(); syncVideoDims(); updateHudRes(); syncDockScroll(); S.dirty = true;
  }
  /* 竖屏操控台可上滑：还有内容在下面时底部留一层渐隐提示；滑到底 / 不需要滚动时撤掉渐隐 */
  function syncDockScroll() {
    var d = $('dock'); if (!d) return;
    var more = d.clientHeight > 0 && (d.scrollHeight - d.scrollTop - d.clientHeight) > 8;
    d.classList.toggle('atend', !more);
    d.classList.toggle('scrolled', d.scrollTop > 4);
  }
  function setRatio(r) {
    if (S.rec) { toast('录制中不能改画幅'); return; }
    if (!ratioSpec(r) || S.ratio === r) return;
    S.ratio = r;
    $$('#ratioSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.r === r); });
    layoutViewport(); setPreviewSize(tierSize()); perf.acc = 0; perf.n = 0;
    updateZoomUI(); updateHudRes(); S.dirty = true;
    if (S.booted) playSfx('tickA');
  }
  function setQuality(q) {
    if (S.rec) { toast('录制中不能改画质'); return; }
    if (q !== 'max' && q !== '1080' && q !== '720') return;
    if (S.quality === q) return;
    S.quality = q;
    $$('#qualSeg button[data-q]').forEach(function (b) { b.classList.toggle('on', b.dataset.q === q); });
    updateHudRes(); S.dirty = true;
    if (S.booted) playSfx('tickA');
    if (S.mode === 'live' && S.booted && !S.sampleOn) {
      if (S.stream || S.videoReady) startCamera();
    }
    if (S.booted) toast('画质档位 · ' + (q === 'max' ? '最高（手机给到多少就吃多少）' : (q === '1080' ? '1080P 短边' : '720P 短边')), 1600);
  }
  function setSR(v) {
    if (S.rec) { toast('录制中不能改超采样'); return; }
    S.sr2 = !!v;
    var b = $('btnSR');
    if (b) { b.classList.toggle('on', S.sr2); b.setAttribute('aria-pressed', S.sr2 ? 'true' : 'false'); }
    updateHudRes(); S.dirty = true;
    if (S.booted) playSfx(S.sr2 ? 'tickB' : 'tickA');
    if (S.booted) toast(S.sr2 ? '×2 超采样 ON · 只在按下快门时计算，取景仍省电' : '×2 超采样 OFF · 恢复普通成片', 1900);
  }
  function setStamp(st) {
    if (S.rec) { toast('录制中不能改时间戳'); return; }
    if (!(st in STAMP_TAGS)) return;
    S.stamp = st; S.dirty = true;
    $$('#stampOpts .stamp-opt').forEach(function (b) { b.classList.toggle('on', b.dataset.st === st); });
    $('stampTag').textContent = STAMP_TAGS[st]; $('btnStamp').classList.toggle('on', st !== 'off');
    if (S.booted) playSfx('tickA');
  }

  function setSfx(s) {
    if (!(s in SFX_TAGS)) return;
    S.sfx = s;
    try { localStorage.setItem('zzzcam_sfx', s); } catch (e) { }
    $$('#sfxOpts .stamp-opt').forEach(function (b) { b.classList.toggle('on', b.dataset.sfx === s); });
    $('sfxTag').textContent = SFX_TAGS[s]; $('btnSfx').classList.toggle('on', s !== 'off');
  }

  /* =========================================================
     BOOT / POWER
     ========================================================= */
  var bootTimers = [];
  function onPower() {
    if (S.booted) return;
    S.booted = true;
    playSfx('boot');
    $('power').classList.add('out');
    setTimeout(function () { $('power').style.display = 'none'; }, 360);
    runBoot();
    startClock(); initBattery();
    if (S.mode === 'live') startCamera();   /* 在同一个用户手势里申请相机 */
  }
  /* v1.9.1 开机动画：CRT 横线 → 竖向光带展开 → 标志砸落＋闪白 → 红线/RGB 故障闪影 → 白热定格 Z·Z·Z → 收屏
     全程 2.83s，配合新的 ZZZ 开机音（2.91s）：砸落/故障/定格三个节拍都踩在鼓点上 */
  function runBoot() {
    var b = $('boot'), st = $('bStatus');
    b.className = '';
    void b.offsetWidth;
    var at = function (ms, fn) { bootTimers.push(setTimeout(fn, ms)); };
    at(30, function () { b.classList.add('line'); });
    at(400, function () { b.classList.add('open'); });
    at(820, function () { b.classList.add('slam'); });
    at(1160, function () { b.classList.add('glitch'); if (st) st.textContent = 'SIG.LOSS ▒▒ RESYNC'; });
    at(1500, function () { b.classList.remove('glitch'); });
    at(1560, function () { b.classList.add('glitch2'); });
    at(1720, function () { b.classList.remove('glitch2'); });
    at(1760, function () { b.classList.add('final'); if (st) st.textContent = 'SYS.READY ▸ ALL GREEN'; });
    at(2470, function () { b.classList.add('off'); });
    at(2830, finishBoot);
    b.addEventListener('click', finishBoot);
  }
  function finishBoot() {
    var b = $('boot');
    if (b.dataset.done === '1') return;
    b.dataset.done = '1';
    bootTimers.forEach(clearTimeout); bootTimers = [];
    b.classList.add('hidden');
    $('app').classList.remove('hidden');
    layoutViewport();
    syncDockScroll(); setTimeout(syncDockScroll, 120); setTimeout(syncDockScroll, 500);
    S.dirty = true;
  }

  /* =========================================================
     BINDINGS + INIT
     ========================================================= */
  function bind() {
    $('btnPower').addEventListener('click', onPower);
    $('statusBtn').addEventListener('click', function () { startCamera(); });
    $('statusPro').addEventListener('click', function () { hideStatus(); setMode('pro'); });
    $('statusSample').addEventListener('click', function () { enableSample(); });
    $('btnProShoot').addEventListener('click', function () { $('filePro').click(); });
    $('btnProPick').addEventListener('click', function () { $('filePick').click(); });
    $('filePro').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; handleProFile(f); });
    $('filePick').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; handleProFile(f); });

    $$('#modeSeg button').forEach(function (b) { b.addEventListener('click', function () { if (S.booted) setMode(b.dataset.mode); }); });
    $('btnShutter').addEventListener('click', function () {
      if (!S.booted) return;
      if (S.mode === 'pro') { $('filePro').click(); return; }
      if (S.vmode) { if (S.rec) stopRec(); else startRec(); return; }
      if (S.videoReady) return captureLive();
      if (S.sampleOn) return captureSample();
      toast('相机还没就绪 · 点画面中间的「开启相机」');
    });

    /* v2.0.0：录像开关 / 录像清晰度·帧率 / 前置后摄切换 */
    $('btnVideo').addEventListener('click', function () { if (S.booted) setVmode(!S.vmode); });
    $('btnFlip').addEventListener('click', function () { flipCamera(); });
    /* 闪电键：短按开关闪光灯；按住 520ms = 手电筒常亮/关闭 */
    (function () {
      var fb = $('btnFlash'), holdT = 0, longFired = false;
      fb.addEventListener('pointerdown', function () {
        longFired = false; clearTimeout(holdT);
        holdT = setTimeout(function () { longFired = true; toggleFlashlight(); }, 520);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) { fb.addEventListener(ev, function () { clearTimeout(holdT); }); });
      fb.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      fb.addEventListener('click', function () { if (longFired) { longFired = false; return; } if (S.booted) setFlash(!S.flash); });
    })();
    $$('#vqualSeg button[data-vr]').forEach(function (b) { b.addEventListener('click', function () { if (S.booted) setVres(b.dataset.vr); }); });
    $$('#vqualSeg button[data-vf]').forEach(function (b) { b.addEventListener('click', function () { if (S.booted) setVfps(parseInt(b.dataset.vf, 10)); }); });

    var zr = $('zoomRange');
    zr.addEventListener('input', function () { setZoom(parseFloat(zr.value)); });
    $$('.zp').forEach(function (b) { b.addEventListener('click', function () { setZoom(parseFloat(b.dataset.z)); if (S.booted) playSfx('tickA'); }); });
    $$('#modeDial button').forEach(function (b) { b.addEventListener('click', function () { setShotMode(b.dataset.sm); }); });
    $('shotRange').addEventListener('input', function () { onShotInput(Math.round(parseFloat(this.value))); });

    $('btnRoll').addEventListener('click', openRoll);
    $('btnRollClose').addEventListener('click', function () { $('roll').classList.add('hidden'); });
    $('btnRevClose').addEventListener('click', closeReview);
    $('btnRevBack').addEventListener('click', closeReview);
    $('btnSave').addEventListener('click', function () { shareOrSave(S.revShot, true); });
    $('btnDownload').addEventListener('click', function () { shareOrSave(S.revShot, false); });

    $('btnAdjust').addEventListener('click', function () {
      if (S.rec) { toast('录制中…先按快门停止录制'); return; }
      syncAdjustUI(); $('adjust').classList.remove('hidden'); if (S.booted) playSfx('tickB');
    });
    $('btnAdjClose').addEventListener('click', function () { $('adjust').classList.add('hidden'); });
    $('adjust').addEventListener('click', function (e) { if (e.target === $('adjust')) $('adjust').classList.add('hidden'); });
    $('btnAdjReset').addEventListener('click', function () {
      S.adj = { exposure: 0, contrast: 0, saturation: 0, temp: 0, grain: 0, vignette: 0, sharpen: 0 };
      rebuildPipe(); syncAdjustUI(); if (S.booted) playSfx('tickA');
    });
    ADJ.forEach(function (a) {
      var inp = $(a[0]);
      inp.addEventListener('input', function () { onAdjustInput(a[2], parseFloat(inp.value)); });
    });

    $$('.ftab').forEach(function (t) { t.addEventListener('click', function () { applyGroupFilter(t.dataset.group); if (S.booted) playSfx('tickA'); }); });

    /* 画幅 / 画质 / 时间戳 */
    $$('#ratioSeg button').forEach(function (b) { b.addEventListener('click', function () { setRatio(b.dataset.r); }); });
    $$('#qualSeg button[data-q]').forEach(function (b) { b.addEventListener('click', function () { setQuality(b.dataset.q); }); });
    $('btnSR').addEventListener('click', function () { setSR(!S.sr2); });
    $('btnStamp').addEventListener('click', function () { $('stamp').classList.remove('hidden'); if (S.booted) playSfx('tickB'); });
    $('btnStampClose').addEventListener('click', function () { $('stamp').classList.add('hidden'); });
    $('stamp').addEventListener('click', function (e) { if (e.target === $('stamp')) $('stamp').classList.add('hidden'); });
    $$('#stampOpts .stamp-opt').forEach(function (b) { b.addEventListener('click', function () { setStamp(b.dataset.st); setTimeout(function () { $('stamp').classList.add('hidden'); }, 160); }); });
    $('btnSfx').addEventListener('click', function () { $('sfx').classList.remove('hidden'); if (S.booted) playSfx('tickB'); });
    $('btnSfxClose').addEventListener('click', function () { $('sfx').classList.add('hidden'); });
    $('sfx').addEventListener('click', function (e) { if (e.target === $('sfx')) $('sfx').classList.add('hidden'); });
    /* 点一下立刻试听所选快门声；选「MUTE 静音」时一点声音都不出，面板不自动关以便来回对比 */
    $$('#sfxOpts .stamp-opt').forEach(function (b) { b.addEventListener('click', function () { setSfx(b.dataset.sfx); if (b.dataset.sfx !== 'off') playSfx('shutter'); }); });

    $('dock').addEventListener('scroll', syncDockScroll, { passive: true });
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', function () { setTimeout(onViewportChange, 220); setTimeout(onViewportChange, 720); });
    if (window.visualViewport) { try { window.visualViewport.addEventListener('resize', onViewportChange); } catch (e) { } }

    /* pinch + wheel zoom on viewport */
    var vp = $('viewport'), pts = new Map(), startDist = 0, startZoom = 1;
    var dist = function () { var a = Array.from(pts.values()); return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
    vp.addEventListener('pointerdown', function (e) { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) { startDist = dist(); startZoom = S.zoom; } });
    vp.addEventListener('pointermove', function (e) {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && startDist > 0 && S.mode === 'live' && (S.videoReady || S.sampleOn)) setZoom(startZoom * dist() / startDist);
    });
    var pUp = function (e) { pts.delete(e.pointerId); if (pts.size < 2) startDist = 0; };
    vp.addEventListener('pointerup', pUp); vp.addEventListener('pointercancel', pUp); vp.addEventListener('pointerleave', pUp);
    vp.addEventListener('wheel', function (e) { if (S.mode !== 'live' || !S.booted) return; e.preventDefault(); setZoom(S.zoom + (e.deltaY < 0 ? 0.1 : -0.1)); }, { passive: false });

    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('contextmenu', function (e) { if (e.target && e.target.closest && e.target.closest('#viewport')) e.preventDefault(); });

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (S.rec) {
          var wasRaw = S.rec.raw;
          stopRec();                        /* 切后台 / 锁屏：先安全收尾当前录像并保留成片 */
          S.resumeNeeded = true;
          if (wasRaw) { setVpTag(); updateHudRes(); return; }   /* 直录兜底：等 MediaRecorder 写完后在 finishRec 里再释放镜头 */
        }
        if (S.mode === 'live' && S.videoReady) { stopCamera(); S.resumeNeeded = true; setVpTag(); updateHudRes(); }
      } else if (S.booted && S.mode === 'live' && S.resumeNeeded) {
        S.resumeNeeded = false;
        showStatus('取景已暂停\n点下面按钮恢复相机', { btn: '恢复取景' });
      }
    });

    window.addEventListener('pagehide', function () {
      if (S.rec) stopRec();
      if (S.mode === 'live' && !S.rec) stopCamera();
    });
  }

  function init() {
    buildFrameStrip();
    buildFilterStrip();
    bind();
    try { var sv = localStorage.getItem('zzzcam_sfx'); if (sv && (sv in SFX_TAGS)) S.sfx = sv; } catch (e) { }
    try { S.flash = localStorage.getItem('zzzcam_flash') === '1'; } catch (e) { }
    S.sampleImg = new Image(); S.sampleImg.onload = function () { S.dirty = true; }; S.sampleImg.src = 'assets/sample_lake.jpg';
    setFilter(FILTERS.length ? FILTERS[0].id : null);
    syncAdjustUI();
    syncShotUI();
    updateZoomUI();
    setVpTag();
    setStamp(S.stamp);
    setSfx(S.sfx);
    try {
      var vp2 = JSON.parse(localStorage.getItem('zzzcam_vid') || 'null');
      if (vp2) {
        if (vp2.res in VRES_TAG) S.vres = vp2.res;
        if (vp2.fps === 30 || vp2.fps === 60) S.vfps = vp2.fps;
      }
    } catch (e) { }
    syncVideoUI();
    IRIS.draw(0);
    syncDockScroll();
    setInterval(function () { if (S.booted && S.stamp !== 'off') S.dirty = true; }, 1000);
    ['pointerdown', 'input', 'touchmove'].forEach(function (evt) { document.addEventListener(evt, function () { wakePreview(); }, { passive: true, capture: true }); });
    kick(0);
    /* 更新守望：每次回到前台 / 每 30s 看一眼 sw.js 的 VER，服务器版本更新就自动刷新，不再被旧缓存困住 */
    var upT = 0;
    function checkUpdate(force) {
      var now = Date.now();
      if (!force && now - upT < 15000) return;
      upT = now;
      fetch('sw.js?_=' + now, { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
        var m = /VER\s*=\s*'([^']+)'/.exec(t || '');
        if (!m || m[1] === APP_VER) return;
        var last = 0; try { last = +(sessionStorage.getItem('zzzcam_reload_at') || 0); } catch (e) { }
        if (Date.now() - last < 8000) return;
        try { sessionStorage.setItem('zzzcam_reload_at', String(Date.now())); } catch (e) { }
        toast('发现新版本 ' + m[1].replace('zzzcam-', '') + ' · 正在刷新…', 1600);
        setTimeout(function () { location.reload(); }, 400);
      }).catch(function () { });
    }
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
          checkUpdate(true);
          setInterval(function () { if (document.visibilityState === 'visible') { try { reg.update(); } catch (e) { } } }, 30000);
        }).catch(function (e) { console.warn('SW register failed', e); });
        var hadCtrl = !!navigator.serviceWorker.controller, reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          if (!hadCtrl || reloaded) return; reloaded = true; location.reload();
        });
      });
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { checkUpdate(false); kick(0); } });
  }
  init();
})();
