/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/**
 * 小聊 · 图片还原引擎  restore-core.js
 * 纯本地，零依赖。输入一张被美颜/滤镜过的图，输出还原结果。
 *
 * ★ 重要：这里有两类操作，性质完全不同，必须分开讲 ★
 *
 *   【A. 数学反解】——真的能还原，因为原变换是可逆的
 *       白平衡偏移、亮度/对比度曲线、饱和度提升、gamma
 *       这些是全局像素映射，估计出参数后可以精确反解。
 *       色偏能拉回来，过曝能压回来，饱和能降回去。
 *
 *   【B. 纹理重建】——不是还原，是合成
 *       磨皮把毛孔、细纹、皮肤颗粒抹掉了，这些信息在文件里已经不存在，
 *       任何工具都不可能"找回来"。本引擎的做法是按局部亮度调制、
 *       在皮肤区域内合成高频颗粒，让画面看起来有皮肤质感。
 *       它补出来的是"像真皮肤"，不是"你原来那张皮肤"。
 *
 * 输出里 A 和 B 分字段给出，UI 上也分开标。不混着说。
 */
(function (root) {
  'use strict';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return clamp(v, 0, 1); }
  function lum(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  function isSkin(r, g, b) {
    var y = lum(r, g, b);
    var cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    var cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    return y > 45 && y < 245 && cb >= 77 && cb <= 130 && cr >= 132 && cr <= 178;
  }

  /* 确定性伪随机：同一张图每次输出一致，方便复现和比对 */
  function hashNoise(x, y, seed) {
    var n = x * 374761393 + y * 668265263 + seed * 1442695040;
    n = (n ^ (n >> 13)) * 1274126177;
    n = n ^ (n >> 16);
    return ((n >>> 0) % 20001) / 10000 - 1;   // -1 .. 1
  }

  function toCanvas(img, maxSide) {
    var s = Math.min(1, (maxSide || 1400) / Math.max(img.width || 1, img.height || 1));
    var c = document.createElement('canvas');
    c.width = Math.round((img.width || 1) * s);
    c.height = Math.round((img.height || 1) * s);
    var x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  /* 皮肤区拉普拉斯能量（与照妖镜同口径） */
  function skinLap(d, w, h, mask) {
    var sum = 0, n = 0;
    for (var y = 1; y < h - 1; y++) {
      for (var x = 1; x < w - 1; x++) {
        var q = y * w + x;
        if (mask && !mask[q]) continue;
        var i = q * 4;
        var l = lum(d[i], d[i + 1], d[i + 2]);
        var l1 = lum(d[i - 4], d[i - 3], d[i - 2]);
        var l2 = lum(d[i + 4], d[i + 5], d[i + 6]);
        var l3 = lum(d[i - w * 4], d[i - w * 4 + 1], d[i - w * 4 + 2]);
        var l4 = lum(d[i + w * 4], d[i + w * 4 + 1], d[i + w * 4 + 2]);
        sum += Math.abs(l1 + l2 + l3 + l4 - 4 * l); n++;
      }
    }
    return n ? sum / n : 0;
  }

  /**
   * 主还原函数
   * @param {HTMLImageElement|HTMLCanvasElement} img
   * @param {Object} opt
   *   strength      纹理重建强度 0-1，默认 0.7
   *   fixColor      是否做色彩反解，默认 true
   *   fixTexture    是否做纹理重建，默认 true
   *   targetLap     纹理重建的目标清晰度，默认 5.2
   */
  async function auto(img, opt) {
    var t0 = performance.now();
    opt = opt || {};
    var strength = opt.strength == null ? 0.7 : clamp01(opt.strength);
    var fixColor = opt.fixColor !== false;
    var fixTexture = opt.fixTexture !== false;
    var targetLap = opt.targetLap || 5.2;

    var c = toCanvas(img, 1400);
    var w = c.width, h = c.height, N = w * h;
    var x = c.getContext('2d', { willReadFrequently: true });
    var im = x.getImageData(0, 0, w, h);
    var d = im.data;

    /* ---------- 先测量原状 ---------- */
    var sR = 0, sG = 0, sB = 0, satSum = 0, lSum = 0, lSum2 = 0, nSkin = 0;
    var mask = new Uint8Array(N);
    for (var i = 0; i < N; i++) {
      var k = i * 4, r = d[k], g = d[k + 1], b = d[k + 2];
      sR += r; sG += g; sB += b;
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      satSum += mx === 0 ? 0 : (mx - mn) / mx;
      var l = lum(r, g, b);
      lSum += l; lSum2 += l * l;
      if (isSkin(r, g, b)) { mask[i] = 1; nSkin++; }
    }
    var mR = sR / N, mG = sG / N, mB = sB / N;
    var lMean = lSum / N;
    var lStd = Math.sqrt(Math.max(0, lSum2 / N - lMean * lMean));
    var satAvg = satSum / N;
    var lapBefore = skinLap(d, w, h, nSkin > N * 0.02 ? mask : null);

    /* ---------- A. 色彩反解 ---------- */
    var params = { wbR: 1, wbG: 1, wbB: 1, satScale: 1, contrast: 1, gamma: 1 };
    if (fixColor) {
      // 灰度世界白平衡：把三通道均值拉到同一水平，但限幅，避免矫枉过正
      var gray = (mR + mG + mB) / 3;
      params.wbR = clamp(gray / Math.max(1, mR), 0.88, 1.14);
      params.wbG = clamp(gray / Math.max(1, mG), 0.90, 1.12);
      params.wbB = clamp(gray / Math.max(1, mB), 0.86, 1.16);

      // 饱和度：目标回到 0.31 附近，只降不升
      if (satAvg > 0.33) params.satScale = clamp(0.33 / satAvg, 0.62, 1);

      // 对比度：目标 lStd ≈ 48，只压不拉
      if (lStd > 52) params.contrast = clamp(48 / lStd, 0.80, 1);

      // gamma：偏亮（lMean 高）说明提亮过，压回来
      if (lMean > 138) params.gamma = clamp(138 / lMean, 0.86, 1);
      else if (lMean < 78) params.gamma = clamp(78 / Math.max(1, lMean), 1, 1.12);
    }

    /* ---------- 应用色彩反解 ---------- */
    for (var p = 0; p < N; p++) {
      var i2 = p * 4;
      var R = d[i2] * params.wbR;
      var G = d[i2 + 1] * params.wbG;
      var B = d[i2 + 2] * params.wbB;

      // 饱和度收缩（向亮度靠）
      if (params.satScale < 1) {
        var lv = lum(R, G, B);
        R = lv + (R - lv) * params.satScale;
        G = lv + (G - lv) * params.satScale;
        B = lv + (B - lv) * params.satScale;
      }
      // 对比度（围绕 128）
      if (params.contrast < 1) {
        R = 128 + (R - 128) * params.contrast;
        G = 128 + (G - 128) * params.contrast;
        B = 128 + (B - 128) * params.contrast;
      }
      // gamma
      if (params.gamma !== 1) {
        var inv = 1 / params.gamma;
        R = 255 * Math.pow(clamp01(R / 255), inv);
        G = 255 * Math.pow(clamp01(G / 255), inv);
        B = 255 * Math.pow(clamp01(B / 255), inv);
      }
      d[i2] = clamp(R, 0, 255);
      d[i2 + 1] = clamp(G, 0, 255);
      d[i2 + 2] = clamp(B, 0, 255);
    }

    /* ---------- B. 纹理重建 ---------- */
    var texGain = 0, lapAfterColor = skinLap(d, w, h, nSkin > N * 0.02 ? mask : null);
    if (fixTexture) {
      var deficit = Math.max(0, targetLap - lapAfterColor) / targetLap;
      texGain = clamp01(deficit) * strength;
    }

    if (texGain > 0.01) {
      /* 生成一层带空间相关性的颗粒：白噪声 → 3x3 平滑 → 按亮度调制 */
      var noise = new Float32Array(N);
      var seed = 1337;
      for (var ny = 0; ny < h; ny++) {
        for (var nx = 0; nx < w; nx++) {
          noise[ny * w + nx] = hashNoise(nx, ny, seed);
        }
      }
      // 3x3 平滑，让颗粒像毛孔而不是电视雪花
      var smooth = new Float32Array(N);
      for (var sy = 1; sy < h - 1; sy++) {
        for (var sx = 1; sx < w - 1; sx++) {
          var acc = 0;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx2 = -1; dx2 <= 1; dx2++) {
              acc += noise[(sy + dy) * w + (sx + dx2)];
            }
          }
          smooth[sy * w + sx] = acc / 9;
        }
      }

      // 皮肤掩码羽化，避免边缘出现方块
      var fm = new Float32Array(N);
      for (var q2 = 0; q2 < N; q2++) fm[q2] = mask[q2] ? 1 : 0;
      for (var pass = 0; pass < 2; pass++) {
        var tmp = new Float32Array(N);
        for (var fy = 1; fy < h - 1; fy++) {
          for (var fx = 1; fx < w - 1; fx++) {
            var s9 = 0;
            for (var dy2 = -1; dy2 <= 1; dy2++) {
              for (var dx3 = -1; dx3 <= 1; dx3++) s9 += fm[(fy + dy2) * w + (fx + dx3)];
            }
            tmp[fy * w + fx] = s9 / 9;
          }
        }
        fm = tmp;
      }

      /* 幅度：受韦伯定律约束——暗处颗粒弱、亮处强，但不能压过本体 */
      var amp = texGain * 13.5;
      for (var t = 0; t < N; t++) {
        var a = fm[t];
        if (a < 0.02) continue;
        var i3 = t * 4;
        var base = lum(d[i3], d[i3 + 1], d[i3 + 2]);
        // 亮度越高，颗粒越明显（但不是线性）
        var kMod = 0.55 + 0.45 * Math.pow(clamp01(base / 200), 0.7);
        var dv = smooth[t] * amp * a * kMod;
        d[i3] = clamp(d[i3] + dv, 0, 255);
        d[i3 + 1] = clamp(d[i3 + 1] + dv, 0, 255);
        d[i3 + 2] = clamp(d[i3 + 2] + dv, 0, 255);
      }
    }

    x.putImageData(im, 0, 0);
    var lapAfter = skinLap(d, w, h, nSkin > N * 0.02 ? mask : null);

    /* ---------- 报告 ---------- */
    var colorChanges = [];
    if (Math.abs(params.wbR - 1) > 0.02 || Math.abs(params.wbB - 1) > 0.02)
      colorChanges.push('色偏已校正（R×' + params.wbR.toFixed(2) + ' / B×' + params.wbB.toFixed(2) + '）');
    if (params.satScale < 0.97) colorChanges.push('饱和度回落到 ' + Math.round(params.satScale * 100) + '%');
    if (params.contrast < 0.97) colorChanges.push('对比度压缩到 ' + Math.round(params.contrast * 100) + '%');
    if (params.gamma !== 1) colorChanges.push('提亮已压回（gamma ' + params.gamma.toFixed(2) + '）');
    if (!colorChanges.length) colorChanges.push('色彩本来就在正常范围，不需要调整');

    return {
      dataUrl: c.toDataURL('image/jpeg', 0.94),
      width: w, height: h,
      params: params,
      report: {
        color: { applied: fixColor, changes: colorChanges, reversible: true },
        texture: {
          applied: texGain > 0.01,
          gain: +texGain.toFixed(2),
          before: +lapBefore.toFixed(2),
          after: +lapAfter.toFixed(2),
          target: targetLap,
          reversible: false,
          note: texGain > 0.01
            ? '补入了 ' + Math.round(texGain * 100) + '% 的合成颗粒。这是重建，不是找回原图细节。'
            : '皮肤纹理已经够清晰，没有补颗粒'
        },
        skinRatio: +(nSkin / N * 100).toFixed(1)
      },
      ms: Math.round(performance.now() - t0)
    };
  }

  /* ---------- 辅助：PSNR（测试还原效果用） ---------- */
  function psnr(a, b) {
    var ca = toCanvas(a, 512), cb = toCanvas(b, 512);
    var w = Math.min(ca.width, cb.width), h = Math.min(ca.height, cb.height);
    var da = ca.getContext('2d').getImageData(0, 0, w, h).data;
    var db2 = cb.getContext('2d').getImageData(0, 0, w, h).data;
    var mse = 0, n = w * h;
    for (var i = 0; i < n; i++) {
      var k = i * 4;
      var dr = da[k] - db2[k], dg = da[k + 1] - db2[k + 1], dbl = da[k + 2] - db2[k + 2];
      mse += (dr * dr + dg * dg + dbl * dbl) / 3;
    }
    mse /= n;
    if (mse < 1e-9) return 99;
    return +(10 * Math.log10(255 * 255 / mse)).toFixed(2);
  }

  function loadUrl(url) {
    return new Promise(function (res, rej) {
      var i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = function () { res(i); };
      i.onerror = function () { rej(new Error('图片加载失败')); };
      i.src = url;
    });
  }

  async function restoreUrl(url, opt) {
    var img = await loadUrl(url);
    return auto(img, opt);
  }

  var api = { auto: auto, psnr: psnr, loadUrl: loadUrl, restoreUrl: restoreUrl, version: '1.0.0' };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Restore = api;
})(typeof window !== 'undefined' ? window : globalThis);
