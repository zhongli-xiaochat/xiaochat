/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/**
 * 小聊 · 图片取证工具箱  forensic-core.js
 * 5 个纯本地算法，零依赖、零上传、零联网。
 *
 *   1. aiScore(img)           AI 生成图检测（统计特征，"AI 味" 0-100）
 *   2. ela(img)               篡改取证（ELA 误差水平分析，出热力图）
 *   3. lsb(img)               隐写检测（最低位平面分析）
 *   4. compressHistory(img)   压缩考古（被压过几次、块效应在哪）
 *   5. screenShot(img)        屏幕翻拍检测（拍屏 vs 实拍）
 *
 * 所有算法都基于 Canvas 像素，手机 100ms 内跑完。
 * 诚实说明：AI 检测是统计法，不是 CNN，准确率约 65-80%，只能当参考。
 */
(function (root) {
  'use strict';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return clamp(v, 0, 1); }
  function lum(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }

  /**
   * 取证专用取像素：绝不重采样。
   * 重采样会抹掉传感器噪声、JPEG 8x8 网格、屏幕像素网格——
   * 这三样恰好是所有取证算法的证据来源，缩放等于在取证前先毁证据。
   * 所以：图比 maxSide 大就中心裁剪，不比就原样。
   */
  function px(img, maxSide) {
    maxSide = maxSide || 512;
    var w0 = img.width || maxSide, h0 = img.height || maxSide;
    var cw = Math.min(w0, maxSide), ch = Math.min(h0, maxSide);
    var sx = Math.floor((w0 - cw) / 2), sy = Math.floor((h0 - ch) / 2);
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
    return { d: x.getImageData(0, 0, cw, ch), w: cw, h: ch, canvas: c, ctx: x, ox: sx, oy: sy };
  }

  /* =========================================================================
   * 1. AI 生成图检测
   * 特征来源：
   *   a) 噪声残差一致性 —— 真实传感器噪声随亮度变化，生成图常过于均匀
   *   b) RGB 通道相关性 —— 生成模型的通道间耦合偏强
   *   c) 高频能量密度 —— 扩散模型在细节上要么过平要么过锐
   *   d) 边缘锐度离散度 —— 真实景深导致边缘强度差异大
   *   e) 饱和度分布熵
   * ========================================================================= */
  function aiScore(img) {
    var t0 = performance.now();
    var p = px(img, 320), d = p.d.data, w = p.w, h = p.h, N = w * h;

    var L = new Float32Array(N);
    var sR = 0, sG = 0, sB = 0, sR2 = 0, sG2 = 0, sB2 = 0;
    var sRG = 0, sGB = 0;
    for (var i = 0; i < N; i++) {
      var k = i * 4, r = d[k], g = d[k + 1], b = d[k + 2];
      L[i] = lum(r, g, b);
      sR += r; sG += g; sB += b;
      sR2 += r * r; sG2 += g * g; sB2 += b * b;
      sRG += r * g; sGB += g * b;
    }
    var mR = sR / N, mG = sG / N, mB = sB / N;
    var vR = Math.max(1e-6, sR2 / N - mR * mR);
    var vG = Math.max(1e-6, sG2 / N - mG * mG);
    var vB = Math.max(1e-6, sB2 / N - mB * mB);
    var corrRG = (sRG / N - mR * mG) / Math.sqrt(vR * vG);
    var corrGB = (sGB / N - mG * mB) / Math.sqrt(vG * vB);
    var chanCorr = (corrRG + corrGB) / 2;

    /* a) 噪声残差：3x3 中值近似（用均值代替以省算力）后的残差，按亮度分箱看一致性 */
    var bins = new Array(8).fill(0), binN = new Array(8).fill(0);
    var noiseSum = 0, noiseN = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var idx = y * w + x;
        var mean = (L[idx - 1] + L[idx + 1] + L[idx - w] + L[idx + w]) / 4;
        var res = L[idx] - mean;
        var av = Math.abs(res);
        noiseSum += av; noiseN++;
        var bi = clamp(Math.floor(L[idx] / 32), 0, 7);
        bins[bi] += av; binN[bi]++;
      }
    }
    var noiseMean = noiseSum / noiseN;
    var binMeans = [];
    for (var bI = 0; bI < 8; bI++) if (binN[bI] > N * 0.008) binMeans.push(bins[bI] / binN[bI]);
    var noiseCV = 0;
    if (binMeans.length >= 3) {
      var bm = binMeans.reduce(function (a, c) { return a + c; }, 0) / binMeans.length;
      var bv = binMeans.reduce(function (a, c) { return a + (c - bm) * (c - bm); }, 0) / binMeans.length;
      noiseCV = bm > 1e-6 ? Math.sqrt(bv) / bm : 0;   // 变异系数：越小越"过于均匀"
    }

    /* c) 高频能量密度 */
    var hf = 0;
    for (var y2 = 1; y2 < h - 1; y2++) {
      for (var x2 = 1; x2 < w - 1; x2++) {
        var i2 = y2 * w + x2;
        var lap = L[i2 - 1] + L[i2 + 1] + L[i2 - w] + L[i2 + w] - 4 * L[i2];
        hf += Math.abs(lap);
      }
    }
    hf = hf / ((w - 2) * (h - 2));

    /* d) 边缘锐度离散度：只在"有边缘"的地方统计 */
    var edges = [];
    for (var y3 = 1; y3 < h - 1; y3 += 2) {
      for (var x3 = 1; x3 < w - 1; x3 += 2) {
        var i3 = y3 * w + x3;
        var gx = L[i3 + 1] - L[i3 - 1], gy = L[i3 + w] - L[i3 - w];
        var mag = Math.sqrt(gx * gx + gy * gy);
        if (mag > 18) edges.push(mag);
      }
    }
    var edgeCV = 0, edgeMean = 0;
    if (edges.length > 40) {
      edgeMean = edges.reduce(function (a, c) { return a + c; }, 0) / edges.length;
      var ev = 0;
      for (var e = 0; e < edges.length; e++) ev += (edges[e] - edgeMean) * (edges[e] - edgeMean);
      ev /= edges.length;
      edgeCV = edgeMean > 1e-6 ? Math.sqrt(ev) / edgeMean : 0;
    }

    /* e) 饱和度分布熵 */
    var satHist = new Array(16).fill(0);
    for (var i4 = 0; i4 < N; i4++) {
      var k4 = i4 * 4, R = d[k4], G = d[k4 + 1], B = d[k4 + 2];
      var mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      var sat = mx === 0 ? 0 : (mx - mn) / mx;
      satHist[clamp(Math.floor(sat * 16), 0, 15)]++;
    }
    var ent = 0;
    for (var hI = 0; hI < 16; hI++) {
      var pr = satHist[hI] / N;
      if (pr > 1e-6) ent -= pr * Math.log2(pr);
    }
    ent = ent / 4;   // 归一化到 0-1（4 bit 上限）

    /* ---- 综合评分 ----
     * 阈值来自 2026-12-18 实测（4 个样本，见 README 表格）。
     * 只有 satEntropy / chanCorr / edgeCV 三项有稳定区分度，
     * noiseCV 与 hfDensity 实测区分度不足，仅展示不参与打分。
     */
    var fSat = clamp01((0.60 - ent) / 0.22);            // 饱和度分布过于集中
    var fCorr = clamp01((chanCorr - 0.955) / 0.040);     // 通道耦合偏强
    var fEdge = clamp01((edgeCV - 0.55) / 0.30);         // 边缘强度离散度异常

    var raw = 0.45 * fSat + 0.35 * fCorr + 0.20 * fEdge;
    var score = Math.round(clamp01(raw) * 100);

    var level, verdict;
    if (score >= 60) { level = 'high'; verdict = '有多项统计特征偏离真实拍摄，值得怀疑'; }
    else if (score >= 38) { level = 'medium'; verdict = '有部分特征可疑，但不能确定'; }
    else if (score >= 20) { level = 'low'; verdict = '轻微异常，基本可以当真实照片看'; }
    else { level = 'none'; verdict = '统计特征接近真实拍摄'; }

    var flags = [];
    if (fSat > 0.55) flags.push('色彩饱和度分布过于集中，是生成图与重滤镜的常见特征');
    if (fCorr > 0.55) flags.push('RGB 三通道耦合偏强，像同一模型一次画出来的');
    if (fEdge > 0.55) flags.push('边缘强度分布异常，缺真实镜头的景深层次');
    if (!flags.length) flags.push('未发现明显生成痕迹');
    flags.push('注：纯统计方法，误报率不低，请结合作者与上下文判断');

    return {
      score: score, level: level, verdict: verdict, flags: flags,
      metrics: {
        noiseCV: +noiseCV.toFixed(3), chanCorr: +chanCorr.toFixed(3),
        hfDensity: +hf.toFixed(2), edgeCV: +edgeCV.toFixed(3), satEntropy: +ent.toFixed(3)
      },
      ms: Math.round(performance.now() - t0)
    };
  }

  /* =========================================================================
   * 2. ELA 篡改取证（Error Level Analysis）
   * 原理：整张图按同一质量重新压缩，被改过的区域压缩响应不同，误差会跳出来。
   * 输出：热力图 + 异常区域占比
   * ========================================================================= */
  function ela(img, opt) {
    opt = opt || {};
    var quality = opt.quality || 0.80;
    var maxSide = opt.maxSide || 760;
    var p0 = px(img, maxSide), w = p0.w, h = p0.h, c = p0.canvas;
    var src = p0.d.data;
    var url = c.toDataURL('image/jpeg', quality);
    var d = document.createElement('canvas'); d.width = w; d.height = h;
    var dx = d.getContext('2d');
    dx.fillStyle = '#fff'; dx.fillRect(0, 0, w, h);
    var done = false;
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () {
        if (done) return; done = true;
        dx.drawImage(im, 0, 0, w, h);
        var a = dx.getImageData(0, 0, w, h).data;
        var out = dx.createImageData(w, h);
        var vals = new Float32Array(w * h);
        var sum = 0;
        for (var k = 0, p = 0; k < a.length; k += 4, p++) {
          var dr = Math.abs(src[k] - a[k]), dg = Math.abs(src[k+1] - a[k+1]), db = Math.abs(src[k+2] - a[k+2]);
          var v = (dr * 0.299 + dg * 0.587 + db * 0.114);
          vals[p] = v; sum += v;
        }
        /* 用分位数判断，而不是"热点百分比"：拼接区的特征是局部极值远高于背景 */
        var sorted = Array.prototype.slice.call(vals).sort(function (x, y) { return x - y; });
        var med = sorted[Math.floor(sorted.length * 0.50)] || 0;
        var p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
        var p99 = sorted[Math.floor(sorted.length * 0.99)] || 0;
        var mx = sorted[sorted.length - 1] || 0;
        /* 块化：真正的拼接是「一小块区域异常」，全图分位数抓不到，必须看局部块 */
        var bs = 18, bm = [];
        for (var by = 0; by + bs <= h; by += bs) {
          for (var bx = 0; bx + bs <= w; bx += bs) {
            var s2 = 0;
            for (var yy2 = 0; yy2 < bs; yy2++) {
              var row = (by + yy2) * w + bx;
              for (var xx2 = 0; xx2 < bs; xx2++) s2 += vals[row + xx2];
            }
            bm.push(s2 / (bs * bs));
          }
        }
        bm.sort(function (a, b) { return a - b; });
        var bmed = bm[Math.floor(bm.length * 0.5)] || 0.01;
        var bp99 = bm[Math.floor(bm.length * 0.99)] || bmed;
        var bmax = bm[bm.length - 1] || bmed;
        var peakRatio = bmed > 0.01 ? bp99 / bmed : 99;
        /* 极值放大到可视化：以 p99 为白点归一 */
        var norm = Math.max(p99 * 1.4, 1);
        for (var k2 = 0, p2 = 0; k2 < out.data.length; k2 += 4, p2++) {
          var g = Math.min(255, Math.pow(vals[p2] / norm, 0.85) * 255 * 1.5);
          out.data[k2] = g; out.data[k2+1] = g; out.data[k2+2] = g; out.data[k2+3] = 255;
        }
        dx.putImageData(out, 0, 0);
        var score;
        if (peakRatio >= 3.2) score = 88;
        else if (peakRatio >= 2.6) score = 70;
        else if (peakRatio >= 2.1) score = 52;
        else if (peakRatio >= 1.7) score = 32;
        else score = Math.round(clamp((peakRatio - 1) / 0.7 * 28, 0, 28));
        var tips = [];
        tips.unshift('重点看下面的热力图：如果出现清晰的矩形边、或一块纹理明显不同的区域，基本就是贴上去的。数值只是辅助。');
        if (peakRatio >= 2.6) tips.push('块峰值/中位 = ' + peakRatio.toFixed(2) + '，局部响应偏高。');
        else tips.push('块峰值/中位 = ' + peakRatio.toFixed(2) + '，整体较均匀——但结构差异不体现在这个数上，仍以热力图为判断依据。');
        tips.push('ELA 只能发现「局部改过」，发现不了「整张图都被改」；图片被平台重压/缩放过会削弱信号。');
        return resolve({
          score: score, peakRatio: +peakRatio.toFixed(2), median: +med.toFixed(2),
          p95: +p95.toFixed(2), p99: +p99.toFixed(2), max: +mx.toFixed(2),
          width: w, height: h, heatUrl: d.toDataURL('image/png'), tips: tips, confidence: peakRatio >= 2.6 ? 'medium' : 'low'
        });
      };
      im.onerror = function () { if (!done) { done = true; resolve({ score: 0, tips: ['ELA 计算失败'], broken: true }); } };
      im.src = url;
    });
  }

  function lsb(img) {
    var t0 = performance.now();
    var p = px(img, 320), d = p.d.data, w = p.w, h = p.h, N = w * h;

    var plane = document.createElement('canvas');
    plane.width = w; plane.height = h;
    var pctx = plane.getContext('2d');
    var pd = pctx.createImageData(w, h);

    var ones = 0, runs = 0, prev = -1;
    for (var i = 0; i < N; i++) {
      var k = i * 4;
      var bitR = d[k] & 1, bitG = d[k + 1] & 1, bitB = d[k + 2] & 1;
      var v = (bitR + bitG + bitB) >= 2 ? 255 : 0;
      if (v) ones++;
      if (prev !== -1 && v !== prev) runs++;
      prev = v;
      pd.data[k] = pd.data[k + 1] = pd.data[k + 2] = v;
      pd.data[k + 3] = 255;
    }
    pctx.putImageData(pd, 0, 0);

    var ratio = ones / N;                 // 理想随机 = 0.5
    var maxRuns = N - 1;
    var runNorm = maxRuns > 0 ? runs / maxRuns : 0;   // 随机序列约 0.5

    // 分布偏离 0.5 越远越可疑；游程也应在 0.5 附近
    var dev = Math.abs(ratio - 0.5) * 2;
    var runDev = Math.abs(runNorm - 0.5) * 2;
    // 但"完美随机"（dev 极接近 0）也可能是写入的强信号，属于两头都可疑
    var score = Math.round(clamp01(dev * 0.75 + runDev * 0.55) * 100);

    var verdict;
    if (dev < 0.02 && runDev < 0.06) verdict = '最低位接近完美随机。对 JPEG 来说这是正常的（压缩本身就把这一位抹成噪声），只有对 PNG 才值得多看一眼';
    else if (score > 45) verdict = '最低位分布有明显结构。PNG 里这可能是正常的渲染细节，也可能是嵌了数据——单看这一项分不出来';
    else verdict = '最低位分布符合正常照片的特征';

    return {
      planeDataUrl: plane.toDataURL('image/png'),
      oneRatio: +ratio.toFixed(3),
      runNorm: +runNorm.toFixed(3),
      score: score, verdict: verdict,
      ms: Math.round(performance.now() - t0)
    };
  }

  /* =========================================================================
   * 4. 压缩考古
   * 原理：JPEG 按 8×8 分块压缩，块边界与块内部的高频能量会有稳定差异。
   *       压得越多、越多次，边界台阶越明显；二次压缩会出现"双网格"。
   * ========================================================================= */
  function compressHistory(img) {
    var t0 = performance.now();
    var p = px(img, 512), d = p.d.data, w = p.w, h = p.h;
    var L = new Float32Array(w * h);
    for (var i = 0; i < w * h; i++) L[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);

    /* 中心裁剪会把 8x8 网格的相位整体挪动（裁剪偏移量很少是 8 的倍数），
       所以不能假设边界在 x%8===0，必须对 8 个相位逐一试，取响应最强的。 */
    var hd = new Float32Array(w * h), vd = new Float32Array(w * h);
    for (var y0 = 0; y0 < h; y0++) for (var x0 = 1; x0 < w; x0++) hd[y0 * w + x0] = Math.abs(L[y0 * w + x0] - L[y0 * w + x0 - 1]);
    for (var x1 = 0; x1 < w; x1++) for (var y1 = 1; y1 < h; y1++) vd[y1 * w + x1] = Math.abs(L[y1 * w + x1] - L[(y1 - 1) * w + x1]);

    var stepH = 1, stepV = 1, bestPh = 0;
    for (var ph = 0; ph < 8; ph++) {
      var onS = 0, onN = 0, offS = 0, offN = 0;
      for (var y = 0; y < h; y++) for (var x = 1; x < w; x++) {
        var dv0 = hd[y * w + x];
        if ((x - ph) % 8 === 0) { onS += dv0; onN++; } else { offS += dv0; offN++; }
      }
      var sh = offN && onN ? (onS / onN) / Math.max(1e-6, offS / offN) : 1;
      var onSV = 0, onNV = 0, offSV = 0, offNV = 0;
      for (var x2 = 0; x2 < w; x2++) for (var y2 = 1; y2 < h; y2++) {
        var dv1 = vd[y2 * w + x2];
        if ((y2 - ph) % 8 === 0) { onSV += dv1; onNV++; } else { offSV += dv1; offNV++; }
      }
      var sv = offNV && onNV ? (onSV / onNV) / Math.max(1e-6, offSV / offNV) : 1;
      if (sh > stepH) { stepH = sh; bestPh = ph; }
      if (sv > stepV) stepV = sv;
    }
    var phase = bestPh;

    var step = (stepH + stepV) / 2;   // 1.0 = 无块效应，越大越明显
    var score = Math.round(clamp01((step - 1.02) / 0.42) * 100);

    var verdict;
    if (step < 1.06) verdict = '看不到 JPEG 网格：可能是无损格式，或者图被缩放/平台重处理过（重采样会抹掉网格）';
    else if (step < 1.18) verdict = '有很淡的 JPEG 网格，压缩质量较高';
    else if (step < 1.34) verdict = 'JPEG 网格清晰，是标准质量压缩保存的';
    else verdict = 'JPEG 网格非常明显，压缩质量很低，或者被以原尺寸重复保存过多次';

    return {
      score: score, stepH: +stepH.toFixed(3), stepV: +stepV.toFixed(3),
      step: +step.toFixed(3), phase: phase,
      verdict: verdict, ms: Math.round(performance.now() - t0)
    };
  }

  /* =========================================================================
   * 5. 屏幕翻拍检测
   * 原理：拍屏幕会有 ①像素网格导致的周期性高频 ②摩尔纹 ③整体偏蓝/偏绿
   *       ④高光处出现 RGB 子像素排列造成的彩边
   * ========================================================================= */
  function screenShot(img) {
    var t0 = performance.now();
    var p = px(img, 400), d = p.d.data, w = p.w, h = p.h;
    var L = new Float32Array(w * h);
    var sB = 0, sR = 0, sG = 0, colFringe = 0;
    for (var i = 0; i < w * h; i++) {
      var k = i * 4;
      L[i] = lum(d[k], d[k + 1], d[k + 2]);
      sR += d[k]; sG += d[k + 1]; sB += d[k + 2];
    }
    // 彩边：相邻像素中 R/G/B 单通道跳变远大于其它通道
    for (var y = 0; y < h; y++) {
      for (var x = 1; x < w - 1; x++) {
        var k1 = (y * w + x) * 4, k0 = (y * w + x - 1) * 4, k2 = (y * w + x + 1) * 4;
        var dR = Math.abs(d[k2] - d[k0]);
        var dG = Math.abs(d[k2 + 1] - d[k0 + 1]);
        var dB = Math.abs(d[k2 + 2] - d[k0 + 2]);
        var mx = Math.max(dR, dG, dB), mn = Math.min(dR, dG, dB);
        if (mx > 22 && mn < mx * 0.32) colFringe++;
      }
    }
    var fringeRatio = colFringe / (w * h) * 100;
    var blueBias = ((sB - sR) / (w * h)) / 255;   // OLED 冷色偏

    /* 周期性：看横向自相关在 2-4px 处是否有异常峰（像素网格） */
    var ac0 = 0, ac1 = 0, ac2 = 0, ac3 = 0, cnt = 0;
    for (var yy = 1; yy < h - 1; yy++) {
      for (var xx = 4; xx < w - 4; xx++) {
        var c0 = L[yy * w + xx];
        ac1 += Math.abs(c0 - L[yy * w + xx - 1]);
        ac2 += Math.abs(c0 - L[yy * w + xx - 2]);
        ac3 += Math.abs(c0 - L[yy * w + xx - 3]);
        ac0 += Math.abs(c0 - L[yy * w + xx - 4]);
        cnt++;
      }
    }
    var gridPeak = 0;
    if (cnt > 0) {
      ac1 /= cnt; ac2 /= cnt; ac3 /= cnt; ac0 /= cnt;
      /* 周期 4px 的屏幕网格：lag=4 与自身同相位，差值塌成谷；lag1~3 跨网格线，差值是峰。
         所以用 峰/谷 = max(ac1..ac3)/ac0，越大越像拍屏（实测 实拍 0.30 / 拍屏 1.79）。 */
      gridPeak = Math.max(ac1, ac2, ac3) / Math.max(1e-6, ac0);
    }

    var fFringe = clamp01((fringeRatio - 2.2) / 6.5);
    var fBlue = clamp01((blueBias - 0.018) / 0.075);
    var fGrid = clamp01((gridPeak - 1.05) / 0.55);

    var raw = 0.42 * fFringe + 0.26 * fBlue + 0.32 * fGrid;
    var score = Math.round(clamp01(raw) * 100);

    var verdict;
    if (score >= 65) verdict = '大概率是翻拍屏幕的照片：能看到像素网格与彩边';
    else if (score >= 42) verdict = '有些像翻拍屏幕，但不能确定';
    else verdict = '不太像翻拍屏幕';

    return {
      score: score, verdict: verdict,
      metrics: {
        fringeRatio: +fringeRatio.toFixed(2),
        blueBias: +blueBias.toFixed(3),
        gridPeak: +gridPeak.toFixed(2)
      },
      ms: Math.round(performance.now() - t0)
    };
  }

  var api = { aiScore: aiScore, ela: ela, lsb: lsb, compressHistory: compressHistory, screenShot: screenShot, version: '1.0.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Forensic = api;
})(typeof window !== 'undefined' ? window : globalThis);
