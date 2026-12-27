/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/**
 * 小聊 · 照妖镜核心  mirror-core.js  v1.1
 * 纯 Canvas 像素分析。零依赖、零上传、零联网。
 *
 * —— 定标依据（2026-12-18 实测，256px 分析宽度）——
 *   样本                      lapAbs   kurt
 *   A 原图                     7.499   3.95
 *   B 只磨皮肤 1px              4.512   4.08
 *   D 全图模糊 1.5px            3.465   4.09
 *   C 只磨皮肤 3px + 提亮 8%     2.526   5.21
 *   E 全图模糊 3px + 饱和 1.25    2.003   4.62
 *   → lapAbs 对磨皮/模糊单调敏感，是主指标；
 *   → kurt 高说明"平坦皮肤 + 锐利五官"的重尾分布，是美颜的典型特征，做修正项。
 *
 * —— 它测什么 ——
 *   磨皮、滤镜、美白、锐化。这四类有稳定像素特征。
 *   瘦脸、大眼、隆鼻需要人脸关键点，本版不测（增强方案见 README）。
 *
 * —— 输出 ——
 *   { ok, score, verdict, confidence, parts, metrics, flags, ms }
 *   confidence: high | medium | low   （照片本身太软时降级，避免冤枉人）
 */
(function (root) {
  'use strict';

  var W = 256;

  /* 定标常数：改这里就能整体调松/调紧 */
  var CAL = {
    lapFloor: 1.2,      // lapAbs 视为"完全抹平"的下限
    lapRef: 6.6,        // lapAbs 视为"完全自然"的参考值（单次缩放路径实测原图 ≈6.0）
    kurtBase: 3.80,     // 低于此不惩罚
    kurtSpan: 2.20,     // 到 base+span 时惩罚拉满
    kurtWeight: 0.25,   // 惩罚强度
    satNorm: 0.30,      // 饱和度正常区下限
    satSpan: 0.28,
    stdNorm: 50,        // 亮度标准差正常区
    stdSpan: 34,
    softLap: 5.0,       // 低于此 + kurt 低 → 判"照片本身偏软"
    softKurt: 4.30
  };

  function toPixels(img) {
    var c = document.createElement('canvas');
    var ratio = Math.min(1, W / Math.max(img.width || 1, img.height || 1));
    c.width = Math.max(8, Math.round((img.width || W) * ratio));
    c.height = Math.max(8, Math.round((img.height || W) * ratio));
    var ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return ctx.getImageData(0, 0, c.width, c.height);
  }
  function lum(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  function isSkin(r, g, b) {
    var y = lum(r, g, b);
    var cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    var cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    return y > 45 && y < 245 && cb >= 77 && cb <= 130 && cr >= 132 && cr <= 178;
  }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function analyze(img) {
    var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    var im = toPixels(img), d = im.data, w = im.width, h = im.height, N = w * h;

    var L = new Float32Array(N), mask = new Uint8Array(N);
    var s = 0, s2 = 0, nSkin = 0, satSum = 0, satHi = 0;

    for (var p = 0; p < N; p++) {
      var i = p * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      var l = lum(r, g, b);
      L[p] = l; s += l; s2 += l * l;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      var sat = mx === 0 ? 0 : (mx - mn) / mx;
      satSum += sat; if (sat > 0.62) satHi++;
      if (isSkin(r, g, b)) { mask[p] = 1; nSkin++; }
    }
    var lMean = s / N, lStd = Math.sqrt(Math.max(0, s2 / N - lMean * lMean));
    var skinRatio = nSkin / N;
    var satAvg = satSum / N;

    if (skinRatio < 0.06) {
      return {
        ok: false, score: 0, confidence: 'low',
        verdict: '这张图里没找到足够的人脸皮肤区域，换张正脸照再试',
        parts: null, metrics: null, flags: [], ms: 0
      };
    }

    /* ---- 1) 皮肤绝对拉普拉斯能量（主指标）---- */
    var lapSum = 0, lapN = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var q = y * w + x; if (!mask[q]) continue;
        lapSum += Math.abs(L[q - 1] + L[q + 1] + L[q - w] + L[q + w] - 4 * L[q]);
        lapN++;
      }
    }
    var lapAbs = lapN ? lapSum / lapN : 0;

    /* ---- 2) MSCN 峰度（重尾修正项）---- */
    var R = 3, C = 1.0, m1 = 0, m2 = 0, m4 = 0, n = 0;
    for (var yy = R; yy < h - R; yy++) {
      for (var xx = R; xx < w - R; xx++) {
        var idx = yy * w + xx;
        if (!mask[idx]) continue;
        var sum = 0, sum2 = 0, cnt = 0;
        for (var dy = -R; dy <= R; dy++) {
          var row = (yy + dy) * w;
          for (var dx = -R; dx <= R; dx++) {
            var lv = L[row + xx + dx]; sum += lv; sum2 += lv * lv; cnt++;
          }
        }
        var mu = sum / cnt, varr = Math.max(0, sum2 / cnt - mu * mu);
        var v2 = (L[idx] - mu) / (Math.sqrt(varr) + C);
        m1 += v2; m2 += v2 * v2; m4 += v2 * v2 * v2 * v2; n++;
      }
    }
    var kurt = 3, skew = 0;
    if (n > 100) {
      var mean1 = m1 / n, var1 = Math.max(1e-9, m2 / n - mean1 * mean1);
      kurt = (m4 / n) / (var1 * var1);
      skew = mean1 / Math.pow(var1, 1.5);
    }

    /* ---- 3) 纹理分 ---- */
    var texLog = Math.log(Math.max(0.05, lapAbs) / CAL.lapFloor) / Math.log(CAL.lapRef / CAL.lapFloor);
    var texBase = clamp01(texLog);
    var kurtPen = clamp01((kurt - CAL.kurtBase) / CAL.kurtSpan);
    var tex = clamp01(texBase * (1 - CAL.kurtWeight * kurtPen));

    /* ---- 4) 滤镜分 ---- */
    var satPen = clamp01((satAvg - CAL.satNorm) / CAL.satSpan);
    var satHiPen = clamp01((satHi / N - 0.05) / 0.30);
    var filterPen = clamp01(satPen * 0.62 + satHiPen * 0.38);

    /* ---- 5) 影调分 ---- */
    var stdDevPen = clamp01(Math.abs(lStd - CAL.stdNorm) / CAL.stdSpan) * 0.5;

    /* ---- 综合 ---- */
    var raw =
      0.62 * tex +
      0.20 * (1 - filterPen) +
      0.18 * (1 - stdDevPen);

    var score = Math.round(clamp01(raw) * 100);
    score = Math.max(3, Math.min(99, score));

    /* ---- 置信度：照片本身太软时，不下狠结论 ---- */
    var confidence = 'high';
    if (lapAbs < CAL.softLap && kurt < CAL.softKurt) confidence = 'medium';
    if (lapAbs < 3.0 && kurt < CAL.softKurt) confidence = 'low';

    /* ---- 文案 ---- */
    var verdict, flags = [];
    if (confidence === 'low') {
      verdict = '这张照片本身清晰度偏低，可能是相机或压缩导致的软，分不清有没有磨皮';
    } else if (score >= 90) verdict = '基本没动过，接近本人真实状态';
    else if (score >= 75) verdict = '轻微修饰，五官和皮肤还对得上';
    else if (score >= 60) verdict = '明显处理过，至少一层磨皮或滤镜';
    else if (score >= 45) verdict = '重度处理，参考价值有限';
    else verdict = '修得比较狠，建议再看看别的照片';

    if (tex < 0.45) flags.push('皮肤纹理被抹平，磨皮痕迹明显');
    if (filterPen > 0.55) flags.push('饱和度与高光异常，叠了滤镜');
    if (kurtPen > 0.55) flags.push('皮肤平坦而五官锐利，是美颜算法的典型特征');
    if (Math.abs(lStd - CAL.stdNorm) > 18) flags.push(lStd > CAL.stdNorm ? '对比度被拉高，可能做过 HDR 或锐化' : '画面偏灰偏平，提亮过重');
    if (!flags.length) flags.push('纹理、色彩和影调都在自然范围内');

    return {
      ok: true,
      score: score,
      verdict: verdict,
      confidence: confidence,
      parts: {
        texture: Math.round(tex * 100),
        color: Math.round((1 - filterPen) * 100),
        tone: Math.round((1 - stdDevPen) * 100)
      },
      metrics: {
        lapAbs: +lapAbs.toFixed(2),
        kurt: +kurt.toFixed(2),
        skew: +skew.toFixed(2),
        lStd: +lStd.toFixed(1),
        sat: +satAvg.toFixed(3),
        skinRatio: +(skinRatio * 100).toFixed(1)
      },
      flags: flags,
      ms: Math.round(((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0)
    };
  }

  function analyzeUrl(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { try { resolve(analyze(img)); } catch (e) { reject(e); } };
      img.onerror = function () { reject(new Error('图片加载失败')); };
      img.src = url;
    });
  }
  function analyzeFile(file) {
    return new Promise(function (resolve, reject) {
      var u = URL.createObjectURL(file);
      analyzeUrl(u).then(function (r) { URL.revokeObjectURL(u); resolve(r); })
        .catch(function (e) { URL.revokeObjectURL(u); reject(e); });
    });
  }

  var api = { analyze: analyze, analyzeUrl: analyzeUrl, analyzeFile: analyzeFile, CAL: CAL, version: '1.1.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Mirror = api;
})(typeof window !== 'undefined' ? window : globalThis);
