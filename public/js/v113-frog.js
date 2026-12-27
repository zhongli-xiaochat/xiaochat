/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 v1.13.0 追加前端：奶蛙主题 + 隐藏彩蛋 + 抽奖转盘扩充 UI
 * + 性能包商店 UI + 一键优化延迟
 * （独立文件，父级在 index.html 挂载 v113-frog.css + 本文件，
 *   须在 mascot.js / mascot-ui.js / accel-engine.js / v113.js 之后）
 *
 * 1) 奶蛙第三吉祥物：原创黄色大肚蛙矢量 SVG（黄身、奶白大肚皮、
 *    绿眼睛、腮红、头顶小芽、蹼脚，全部手写 path，不描摹任何
 *    现成角色）。6+ 姿态：stand 站立 / wave 挥手 / laugh 捧腹大笑 /
 *    sleep 睡觉 / think 思考 / celebrate 庆祝（另 cute/empty/loading
 *    对齐既有吉祥物姿态名）。接入说明：mascot.js 白名单只有
 *    naimiao/landou/custom 且本轮不改它，故奶蛙走叠加层——
 *    设置→吉祥物页注入「奶蛙」卡，按账号存 xc_v113_mascot_<uid>，
 *    开启时 html[data-mascot=naiwa] + 强调色联动奶蛙黄 #E8B93C 系，
 *    全部 [data-mascot-slot]（闪屏骨架/登录/空状态/角落/签到/贴纸/
 *    Toast）替换为奶蛙；选回奶喵/蓝豆/自定义自动退出奶蛙。
 * 2) 捧腹笑声：WebAudio 程序化合成（振荡器+包络+带通模拟 ha-ha
 *    节奏，无外部音频、不提取任何原声）。开关+音量按账号持久化，
 *    点吉祥物/签到/抽奖中奖概率触发，带冷却不吵人。
 * 3) 隐藏彩蛋多处：连点吉祥物 7 次 / 聊天发「奶蛙」/ 连点版本号
 *    7 次 / 转盘稀有奖 / 首次启用奶蛙主题；触发 POST
 *    /api/v113/egg/claim {egg_id} 领真实奖励并展示（后端防刷）。
 * 4) 抽奖转盘扩充：已有幸运转盘（bundle-features，/api/f16/wheel/*）
 *    注入新奖品展示（股权/股票、彩票券、SVIP 天数、金币、加速包）
 *    + 入口；另做奶蛙大转盘页 v113Wheel()，结果以 POST
 *    /api/v113/wheel/draw 返回为准，前端只转动画不定奖。
 * 5) 性能包商店 v113SpeedShop()：GET /api/v113/speedpack/plans 拉
 *    上传/下载/组合包卡片（MB/s 口径与到期写清），购买 POST
 *    /api/v113/speedpack/buy，验支付密码走现有 payPasswordModal
 *    PIN 键盘；我的加速包状态展示。
 * 6) 一键优化延迟：注入加速引擎面板，真实动作（测速 3 次取中位
 *    →清过期缓存→预取高频→长连接重连），优化前后延迟真实对比。
 * 风格：线条 SVG 图标、无 emoji、小白文案、跟随主题变量。
 * 安全：SVG/文案均为自有静态常量；服务端返回文本一律 esc 转义。
 * ============================================================ */
(function () {
  'use strict';
  if (window.__v113Frog) return;

  /* ---------- 基础工具（与 v113.js 同口径） ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function toast2(msg) {
    if (typeof window.toast === 'function') { window.toast(msg); return; }
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:12%;transform:translateX(-50%);background:rgba(20,22,28,.92);color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;z-index:99999;max-width:86vw;text-align:center;';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 2600);
  }
  function token() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
  function uid() {
    try {
      var me = JSON.parse(localStorage.getItem('xc_cache_me_v1') || 'null');
      if (me && me.id) return String(me.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'anon';
    } catch (e) {}
    try {
      var p = token().split('.');
      if (p.length >= 2) {
        var j = JSON.parse(decodeURIComponent(escape(atob(p[1].replace(/-/g, '+').replace(/_/g, '/')))));
        var id = j.id != null ? j.id : (j.userId != null ? j.userId : (j.uid != null ? j.uid : j.sub));
        if (id != null) return String(id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'anon';
      }
    } catch (e) {}
    return 'anon';
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  /* 优先走 app.js 的 api()（带令牌刷新/超时）；没有时用 fetch 兜底 */
  function apiCall(path, opts) {
    opts = opts || {};
    if (typeof window.api === 'function') return window.api(path, opts);
    var headers = { 'Content-Type': 'application/json' };
    if (token()) headers.Authorization = 'Bearer ' + token();
    return fetch(path, {
      method: opts.method || 'GET', headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error(d.msg || d.message || '请求失败'); e.code = d.code; e.status = r.status; e.data = d; throw e; }
        return d;
      });
    });
  }
  function errText(e) {
    if (typeof window.uiErrText38 === 'function') { try { return window.uiErrText38(e); } catch (x) {} }
    return (e && (e.message || e.msg)) || '出了点问题，稍后再试';
  }
  function unwrap(d) { return (d && d.data && typeof d.data === 'object') ? d.data : (d || {}); }
  function fmtMoney(cents) {
    var n = Number(cents);
    if (!isFinite(n)) return '—';
    return '¥' + (n / 100).toFixed(2).replace(/\.00$/, '');
  }
  function fmtDate(v) {
    if (v == null || v === '') return '';
    var t = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v);
    if (!isFinite(t)) return String(v);
    var d = new Date(t);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  /* 线条 SVG 图标（stroke=currentColor，跟随主题） */
  var ICONS = {
    back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    wheel: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2.5v7M22 12h-7.4M12 21.5v-7M2 12h7.4"/>',
    bolt: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z"/>',
    gauge: '<path d="M4 14a8 8 0 1 1 16 0"/><path d="M12 14l4-4"/><path d="M3 18h18"/>',
    up: '<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>',
    down: '<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/>',
    swap: '<path d="M7 4v13M3.5 13.5 7 17l3.5-3.5M17 20V7M13.5 10.5 17 7l3.5 3.5"/>',
    coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.2c-.6-.8-1.7-1.2-3-1.2-1.8 0-3 .9-3 2.1 0 2.9 6 1.6 6 4 0 1.2-1.3 2.1-3 2.1-1.4 0-2.6-.5-3.2-1.4"/>',
    crown: '<path d="m3 5 3.6 11h10.8L21 5l-6.2 4.6L12 4.2 9.2 9.6 3 5Z"/><path d="M5.5 20h13"/>',
    ticket: '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.2a2.8 2.8 0 0 0 0 5.6V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.2a2.8 2.8 0 0 0 0-5.6V8Z"/><path d="M13.5 7.5v2M13.5 11v2M13.5 15v1.5"/>',
    chart: '<path d="M3 3v18h18"/><polyline points="5 15 10 9 13.5 12.5 19 6"/><polyline points="14.5 6 19 6 19 10.5"/>',
    gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="12"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    check: '<path d="M4.5 12.5 10 18 19.5 6.5"/>',
    volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.4 5.6a9 9 0 0 1 0 12.8"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 3v4h-4"/>',
    spark: '<path d="M12 3.5 13.8 8.7 19 10.5l-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8L12 3.5Z"/>'
  };
  function icon(name, size) {
    size = size || 22;
    return '<span class="v113f-ic"><svg viewBox="0 0 24 24" width="' + size + '" height="' + size
      + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
      + (ICONS[name] || ICONS.spark) + '</svg></span>';
  }

  /* ============================================================
   * 1) 奶蛙原创 SVG（静态常量拼装，不拼接任何用户输入）
   *    黄身 #F6C945 / 奶白大肚皮 #FFF6DE / 绿眼睛 #3E9B6B /
   *    腮红 / 头顶小芽 / 蹼脚，与奶喵、蓝豆及任何现成角色区分。
   * ============================================================ */
  var FROG_POSES = ['stand', 'wave', 'laugh', 'sleep', 'think', 'celebrate', 'cute', 'empty', 'loading'];
  /* 既有吉祥物姿态名 → 奶蛙姿态 */
  var POSE_MAP = {
    wave: 'wave', happy: 'celebrate', cute: 'cute', sleep: 'sleep',
    melon: 'laugh', think: 'think', empty: 'empty', loading: 'loading',
    stand: 'stand', laugh: 'laugh', celebrate: 'celebrate'
  };
  var FP = {
    line: '#6B4F2A', body: '#F6C945', bodySoft: '#FBE08A', belly: '#FFF6DE',
    bellyLine: '#E3C98F', eye: '#3E9B6B', pupil: '#2E2A20', blush: '#F49AB4',
    mouth: '#8A4A3A', tongue: '#F49AB4', leaf: '#5FB878', leafDark: '#3E9B6B',
    accent: '#E8B93C', spark: '#E8B93C'
  };
  function fSpark(x, y, r, fill) {
    var q = (r * 0.28).toFixed(1);
    return '<path class="v113f-spark" d="M' + x + ' ' + (y - r) + ' Q' + (x + Number(q)) + ' ' + (y - Number(q)) + ' ' + (x + r) + ' ' + y
      + ' Q' + (x + Number(q)) + ' ' + (y + Number(q)) + ' ' + x + ' ' + (y + r) + ' Q' + (x - Number(q)) + ' ' + (y + Number(q)) + ' ' + (x - r) + ' ' + y
      + ' Q' + (x - Number(q)) + ' ' + (y - Number(q)) + ' ' + x + ' ' + (y - r) + ' Z" fill="' + fill + '"/>';
  }
  function fHeart(x, y, s, fill) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')">'
      + '<path class="v113f-heart" d="M0 6 C-10 -4 -22 2 -12 12 L0 22 L12 12 C22 2 10 -4 0 6 Z" fill="' + fill + '"/></g>';
  }
  /* 粗描边手臂：外层描边色 + 内层黄身，端点圆头；手掌带三指蹼线 */
  function fArm(x1, y1, x2, y2, cls, hand) {
    var s = '<g class="v113f-arm ' + (cls || '') + '">'
      + '<path d="M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 + '" stroke="' + FP.line + '" stroke-width="21" stroke-linecap="round" fill="none"/>'
      + '<path d="M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 + '" stroke="' + FP.body + '" stroke-width="13" stroke-linecap="round" fill="none"/>';
    if (hand !== false) {
      s += '<circle cx="' + x2 + '" cy="' + y2 + '" r="11" fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="4.5"/>'
        + '<path d="M' + (x2 - 7) + ' ' + (y2 - 6) + ' l-3 -5 M' + x2 + ' ' + (y2 - 8) + ' l0 -6 M' + (x2 + 7) + ' ' + (y2 - 6) + ' l3 -5"'
        + ' stroke="' + FP.line + '" stroke-width="3.4" stroke-linecap="round" fill="none"/>';
    }
    return s + '</g>';
  }
  function fFeet() {
    function foot(cx) {
      return '<g><ellipse cx="' + cx + '" cy="216" rx="21" ry="10" fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="4.5"/>'
        + '<path d="M' + (cx - 12) + ' 210 l-4 -6 M' + cx + ' 208 l0 -7 M' + (cx + 12) + ' 210 l4 -6"'
        + ' stroke="' + FP.line + '" stroke-width="3.4" stroke-linecap="round" fill="none"/></g>';
    }
    return foot(84) + foot(156);
  }
  function fLeaf() {
    return '<g class="v113f-leaf">'
      + '<path d="M120 44 Q119 34 124 27" fill="none" stroke="' + FP.leafDark + '" stroke-width="4" stroke-linecap="round"/>'
      + '<path d="M124 28 Q112 14 98 18 Q102 33 118 33 Q124 33 124 28 Z" fill="' + FP.leaf + '" stroke="' + FP.line + '" stroke-width="4" stroke-linejoin="round"/>'
      + '<path d="M124 27 Q132 12 147 14 Q146 30 131 33 Q124 33 124 27 Z" fill="' + FP.leaf + '" stroke="' + FP.line + '" stroke-width="4" stroke-linejoin="round"/>'
      + '</g>';
  }
  /* 眼睛长在头顶两个眼包上（蛙的标志），绿虹膜 */
  function fEyes(type) {
    function bump(cx) {
      return '<circle cx="' + cx + '" cy="54" r="24" fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="5"/>';
    }
    function open(cx, dx, big) {
      var r = big ? 16 : 14.5;
      return '<g class="v113f-eye"><circle cx="' + cx + '" cy="54" r="' + r + '" fill="#FFFFFF"/>'
        + '<circle cx="' + (cx + dx) + '" cy="55" r="' + (big ? 9.5 : 8.5) + '" fill="' + FP.eye + '"/>'
        + '<circle cx="' + (cx + dx) + '" cy="55" r="4.4" fill="' + FP.pupil + '"/>'
        + '<circle cx="' + (cx + dx - 3) + '" cy="50" r="2.8" fill="#FFFFFF"/>'
        + '<circle cx="' + (cx + dx + 3.4) + '" cy="59" r="1.7" fill="#FFFFFF" opacity="0.9"/></g>';
    }
    function arc(cx, up) {
      var d = up
        ? 'M' + (cx - 12) + ' 59 Q' + cx + ' 42 ' + (cx + 12) + ' 59'
        : 'M' + (cx - 12) + ' 50 Q' + cx + ' 63 ' + (cx + 12) + ' 50';
      return '<path class="v113f-eye" d="' + d + '" fill="none" stroke="' + FP.pupil + '" stroke-width="6" stroke-linecap="round"/>';
    }
    var base = bump(80) + bump(160);
    switch (type) {
      case 'laugh': case 'celebrate': return base + arc(80, true) + arc(160, true);
      case 'sleep': case 'loading': return base + arc(80, false) + arc(160, false);
      case 'cute': return base + open(80, 0, true) + open(160, 0, true) + fSpark(104, 38, 6, '#FFE9A8') + fSpark(138, 38, 6, '#FFE9A8');
      case 'side': return base + open(80, 5) + open(160, 5);
      case 'worried':
        return base
          + '<path d="M66 34 Q80 27 94 33 M146 33 Q160 27 174 34" fill="none" stroke="' + FP.line + '" stroke-width="4.5" stroke-linecap="round"/>'
          + open(80, 0) + open(160, 0);
      default: return base + open(80, 0) + open(160, 0);
    }
  }
  function fMouth(type) {
    switch (type) {
      case 'laugh': /* 捧腹大张口，露舌头 */
        return '<path d="M90 104 Q120 148 150 104 Q120 118 90 104 Z" fill="' + FP.mouth + '" stroke="' + FP.line + '" stroke-width="4.5" stroke-linejoin="round"/>'
          + '<path d="M104 126 Q120 117 136 126 Q128 137 120 137 Q112 137 104 126 Z" fill="' + FP.tongue + '"/>';
      case 'open':
        return '<path d="M98 106 Q120 132 142 106 Q120 115 98 106 Z" fill="' + FP.mouth + '" stroke="' + FP.line + '" stroke-width="4.5" stroke-linejoin="round"/>'
          + '<path d="M110 120 Q120 114 130 120 Q120 128 110 120 Z" fill="' + FP.tongue + '"/>';
      case 'tiny':
        return '<ellipse cx="120" cy="112" rx="5" ry="6" fill="none" stroke="' + FP.line + '" stroke-width="3.5"/>';
      case 'flat':
        return '<path d="M106 113 Q113 108 120 113 Q127 118 134 113" fill="none" stroke="' + FP.line + '" stroke-width="4.5" stroke-linecap="round"/>';
      default: /* 宽宽的蛙式微笑 + 两端小酒窝 */
        return '<path d="M88 104 Q120 130 152 104" fill="none" stroke="' + FP.line + '" stroke-width="5" stroke-linecap="round"/>'
          + '<circle cx="86" cy="102" r="3" fill="' + FP.line + '" opacity="0.55"/>'
          + '<circle cx="154" cy="102" r="3" fill="' + FP.line + '" opacity="0.55"/>';
    }
  }
  function fFace(pose) {
    var eyes = { laugh: 'laugh', celebrate: 'celebrate', sleep: 'sleep', loading: 'loading', cute: 'cute', think: 'side', empty: 'worried' }[pose] || 'open';
    var mouth = { laugh: 'laugh', celebrate: 'open', sleep: 'tiny', think: 'flat', empty: 'flat' }[pose] || 'smile';
    var blushRx = (pose === 'laugh' || pose === 'cute') ? 17 : 14;
    return '<ellipse cx="66" cy="108" rx="' + blushRx + '" ry="8.5" fill="' + FP.blush + '" opacity="0.6"/>'
      + '<ellipse cx="174" cy="108" rx="' + blushRx + '" ry="8.5" fill="' + FP.blush + '" opacity="0.6"/>'
      + '<circle cx="112" cy="96" r="2.4" fill="' + FP.line + '" opacity="0.5"/>'
      + '<circle cx="128" cy="96" r="2.4" fill="' + FP.line + '" opacity="0.5"/>'
      + fEyes(eyes) + fMouth(mouth);
  }
  function fBody(pose) {
    /* 圆滚滚黄身 + 奶白大肚皮（肚脐小旋涡 + 三颗小点，奶蛙标志） */
    var bellyCls = pose === 'laugh' ? ' class="v113f-belly"' : '';
    return '<path d="M120 44 C166 44 196 80 193 128 C190 178 160 216 120 216 C80 216 50 178 47 128 C44 80 74 44 120 44 Z"'
      + ' fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="5" stroke-linejoin="round"/>'
      + '<ellipse cx="88" cy="86" rx="17" ry="11" fill="' + FP.bodySoft + '" opacity="0.75" transform="rotate(-24 88 86)"/>'
      + '<g' + bellyCls + '><ellipse cx="120" cy="176" rx="47" ry="40" fill="' + FP.belly + '" stroke="' + FP.bellyLine + '" stroke-width="3.5"/>'
      + '<path d="M114 176 a6 6 0 1 1 6 6 a3.4 3.4 0 1 0 -3.4 -3.4" fill="none" stroke="' + FP.bellyLine + '" stroke-width="3" stroke-linecap="round"/>'
      + '<circle cx="98" cy="158" r="3" fill="' + FP.bellyLine + '"/><circle cx="142" cy="158" r="3" fill="' + FP.bellyLine + '"/>'
      + '<circle cx="120" cy="198" r="3" fill="' + FP.bellyLine + '"/></g>';
  }
  function fProps(pose) {
    switch (pose) {
      case 'stand':
        return fArm(56, 140, 40, 178) + fArm(184, 140, 200, 178);
      case 'wave':
        return fArm(56, 140, 40, 178)
          + fArm(182, 132, 210, 88, 'v113f-arm-wave')
          + '<g fill="none" stroke="' + FP.accent + '" stroke-width="4.5" stroke-linecap="round" class="v113f-wave-lines">'
          + '<path d="M216 58 Q228 74 224 92"/><path d="M228 48 Q246 70 238 98"/></g>';
      case 'laugh': /* 双手捧着大肚皮 */
        return fArm(58, 142, 84, 180) + fArm(182, 142, 156, 180)
          + fSpark(30, 84, 11, FP.spark) + fSpark(212, 76, 13, FP.spark) + fSpark(204, 122, 8, FP.leaf);
      case 'celebrate':
        return fArm(58, 132, 34, 92) + fArm(182, 132, 206, 92)
          + fSpark(28, 60, 12, FP.spark) + fSpark(214, 52, 13, FP.spark) + fHeart(196, 116, 0.6, FP.blush)
          + '<g><rect x="44" y="34" width="9" height="5" rx="2" fill="' + FP.leaf + '" transform="rotate(24 48 36)"/>'
          + '<rect x="188" y="28" width="9" height="5" rx="2" fill="' + FP.blush + '" transform="rotate(-20 192 30)"/>'
          + '<circle cx="66" cy="22" r="4" fill="' + FP.accent + '"/><circle cx="172" cy="18" r="4" fill="' + FP.leaf + '"/></g>';
      case 'cute':
        return fArm(60, 142, 66, 122, '', false) + fArm(180, 142, 174, 122, '', false)
          + '<circle cx="66" cy="120" r="12" fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="4.5"/>'
          + '<circle cx="174" cy="120" r="12" fill="' + FP.body + '" stroke="' + FP.line + '" stroke-width="4.5"/>'
          + fHeart(30, 62, 0.8, FP.blush) + fHeart(196, 54, 0.62, FP.blush) + fSpark(208, 104, 9, FP.spark);
      case 'sleep':
        return fArm(62, 148, 92, 176) + fArm(178, 148, 148, 176)
          + '<path d="M206 30 a17 17 0 1 0 12 29 a13.5 13.5 0 1 1 -12 -29 Z" fill="#FFE9A8" stroke="' + FP.line + '" stroke-width="4" stroke-linejoin="round"/>'
          + '<g class="v113f-zzz" fill="' + FP.leafDark + '" font-family="ui-rounded, system-ui, sans-serif" font-weight="800">'
          + '<text x="192" y="96" font-size="28">Z</text><text x="212" y="74" font-size="20" opacity="0.7">Z</text>'
          + '<text x="226" y="58" font-size="14" opacity="0.45">Z</text></g>';
      case 'think':
        return fArm(56, 140, 40, 178) + fArm(182, 142, 164, 122)
          + '<g><circle cx="206" cy="46" r="21" fill="#FFFFFF" stroke="' + FP.line + '" stroke-width="4.5"/>'
          + '<circle cx="188" cy="70" r="6" fill="#FFFFFF" stroke="' + FP.line + '" stroke-width="3.5"/>'
          + '<text x="206" y="57" text-anchor="middle" font-size="30" font-weight="800" fill="' + FP.leafDark + '" font-family="ui-rounded, system-ui, sans-serif">?</text></g>';
      case 'empty':
        return '<g><path d="M96 196 L88 212 L112 198 Z" fill="#FFFFFF" stroke="' + FP.line + '" stroke-width="4.5" stroke-linejoin="round"/>'
          + '<rect x="74" y="148" width="92" height="52" rx="18" fill="#FFFFFF" stroke="' + FP.line + '" stroke-width="5"/>'
          + '<circle cx="100" cy="174" r="6" fill="' + FP.accent + '"/><circle cx="120" cy="174" r="6" fill="' + FP.accent + '" opacity="0.65"/>'
          + '<circle cx="140" cy="174" r="6" fill="' + FP.accent + '" opacity="0.35"/></g>'
          + fArm(58, 142, 72, 176) + fArm(182, 142, 168, 176);
      case 'loading':
        return fArm(56, 140, 40, 178) + fArm(184, 140, 200, 178)
          + '<g><circle class="v113f-dot v113f-dot-1" cx="96" cy="16" r="6" fill="' + FP.accent + '"/>'
          + '<circle class="v113f-dot v113f-dot-2" cx="120" cy="10" r="6" fill="' + FP.accent + '"/>'
          + '<circle class="v113f-dot v113f-dot-3" cx="144" cy="16" r="6" fill="' + FP.accent + '"/></g>';
      default: return '';
    }
  }
  function frogPose(p) { return POSE_MAP[p] || (FROG_POSES.indexOf(p) >= 0 ? p : 'wave'); }
  function frogSize(s) {
    var n = Math.round(Number(s));
    if (!isFinite(n) || n <= 0) return 120;
    return Math.max(16, Math.min(512, n));
  }
  /* (v1.13.1) 奶蛙素材=用户提供四视图图裁切（去白底透明、正/左/右/背），
     不再用自创矢量。捧腹大笑=正面图+抖动放大动画。 */
  /* (性能优化7) 奶蛙图只换编码：同图同尺寸 PNG→WebP（约 -91%），不重绘；
     加载失败 onerror 回退原 PNG，再失败回退奶喵图标。 */
  var FROG_IMG = { front: '/img/mascot/naiwa-front.webp', left: '/img/mascot/naiwa-left.webp',
    right: '/img/mascot/naiwa-right.webp', back: '/img/mascot/naiwa-back.webp' };
  function frogImgFor(pose) {
    if (pose === 'think') return FROG_IMG.left;
    if (pose === 'sleep') return FROG_IMG.back;
    if (pose === 'cute') return FROG_IMG.right;
    return FROG_IMG.front;
  }
  function frogSvg(pose, size, opts) {
    pose = frogPose(pose); size = frogSize(size); opts = opts || {};
    if (opts.icon) return '<img class="v113f-svg v113f-img" src="/img/mascot/icon-naiwa.webp" width="' + size + '" height="' + size + '" alt="奶蛙" draggable="false" onerror="this.onerror=function(){this.onerror=null;this.src=\'/img/mascot/icon-naimiao.svg\'};this.src=\'/img/mascot/icon-naiwa.png\'">';
    var cls = 'v113f-svg v113f-img v113f-pose-' + pose + ((pose === 'laugh' || pose === 'celebrate') ? ' v113f-laugh-anim' : '');
    return '<img class="' + cls + '" src="' + frogImgFor(pose) + '" width="' + size + '" height="' + size
      + '" style="object-fit:contain" alt="奶蛙" draggable="false" onerror="this.onerror=function(){this.onerror=null;this.src=\'/img/mascot/icon-naimiao.svg\'};this.src=this.src.replace(/\\.webp$/,\'.png\')">';
  }
  function frogIconUrl() { return '/img/mascot/icon-naiwa.webp'; }

  /* ============================================================
   * 2) 捧腹笑声：WebAudio 程序化合成 ha-ha（无外部音频）
   *    每声：三角波基频下滑 + 方波泛音 → 双带通（模拟口腔共振）
   *    + 噪声气声；节奏先密后疏、音高渐降，模拟捧腹大笑。
   * ============================================================ */
  var LAUGH_KEY = 'xc_v113_frog_laugh_';
  var laughSet = { on: true, vol: 0.7 };
  function loadLaughSet() {
    try {
      var v = JSON.parse(lsGet(LAUGH_KEY + uid()) || 'null');
      if (v && typeof v === 'object') {
        laughSet.on = v.on !== false;
        var vol = Number(v.vol);
        laughSet.vol = isFinite(vol) && vol > 0 ? Math.max(0.15, Math.min(1, vol)) : 0.7;
      }
    } catch (e) {}
    return laughSet;
  }
  function saveLaughSet() { lsSet(LAUGH_KEY + uid(), JSON.stringify(laughSet)); }
  loadLaughSet();

  var audioCtx = null, masterGain = null, noiseBuf = null;
  var lastLaughAt = 0, lastBigLaughAt = 0;
  function ensureAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      try {
        audioCtx = new AC();
        masterGain = audioCtx.createGain();
        masterGain.gain.value = laughSet.vol * 0.9;
        var comp = audioCtx.createDynamicsCompressor();
        masterGain.connect(comp); comp.connect(audioCtx.destination);
        var len = audioCtx.sampleRate * 0.5;
        noiseBuf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        var ch = noiseBuf.getChannelData(0);
        for (var i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      } catch (e) { audioCtx = null; return null; }
    }
    if (audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} }
    if (masterGain) masterGain.gain.value = laughSet.vol * 0.9;
    return audioCtx;
  }
  function haSyllable(ctx, t, f0, dur, vol) {
    /* 基频下滑的声带振动 */
    var osc = ctx.createOscillator(); osc.type = 'triangle';
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(90, f0 * 0.58), t + dur);
    var osc2 = ctx.createOscillator(); osc2.type = 'square';
    osc2.frequency.setValueAtTime(f0 * 2.02, t);
    osc2.frequency.exponentialRampToValueAtTime(Math.max(180, f0 * 1.16), t + dur);
    var g2 = ctx.createGain(); g2.gain.value = 0.16;
    /* 双带通模拟口腔共振峰（/a/ 元音感） */
    var bp1 = ctx.createBiquadFilter(); bp1.type = 'bandpass'; bp1.frequency.value = 730; bp1.Q.value = 1.1;
    var bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 1090; bp2.Q.value = 2.2;
    var env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + 0.018);
    env.gain.setValueAtTime(vol, t + dur * 0.45);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(bp1); osc2.connect(g2); g2.connect(bp2);
    bp1.connect(env); bp2.connect(env); env.connect(masterGain);
    osc.start(t); osc2.start(t); osc.stop(t + dur + 0.03); osc2.stop(t + dur + 0.03);
    /* 气声（h 的噪声） */
    if (noiseBuf) {
      var src = ctx.createBufferSource(); src.buffer = noiseBuf;
      src.playbackRate.value = 0.9 + Math.random() * 0.25;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1600; bp.Q.value = 0.8;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0, t);
      ng.gain.linearRampToValueAtTime(vol * 0.32, t + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.9);
      src.connect(bp); bp.connect(ng); ng.connect(masterGain);
      src.start(t, Math.random() * 0.3); src.stop(t + dur + 0.03);
    }
  }
  /* (v1.14.2) 奶蛙原声：用户视频提取音频轨 /audio/naiwa-laugh.mp3
     点抽奖/点奶蛙/切主题触发，播放约4秒自动暂停，再点继续播放（不从头）；
     右上角声音开关记住选择。原声加载失败才降级合成笑声。 */
  var frogAudio = null, frogAudioTimer = null;
  function frogAudioEl() {
    if (!frogAudio) {
      frogAudio = new Audio('/audio/naiwa-laugh.mp3');
      frogAudio.preload = 'auto';
      frogAudio.volume = Math.min(1, laughSet.vol);
    }
    return frogAudio;
  }
  function frogPlayOriginal(seconds) {
    if (!laughSet.on) return false;
    try {
      var a = frogAudioEl();
      a.volume = Math.min(1, laughSet.vol);
      if (a.ended || (a.duration && a.currentTime >= a.duration - 0.1)) a.currentTime = 0;
      var p = a.play();
      if (p && p.catch) p.catch(function () { frogLaughSynth(true, true); });
      clearTimeout(frogAudioTimer);
      frogAudioTimer = setTimeout(function () { try { a.pause(); } catch (e) {} }, (seconds || 4) * 1000);
      return true;
    } catch (e) { return false; }
  }
  function frogStopOriginal() {
    clearTimeout(frogAudioTimer);
    if (frogAudio) { try { frogAudio.pause(); } catch (e) {} }
  }
  function frogSoundToggleHtml() {
    return '<button type="button" class="v113f-sound-btn" data-frog-sound aria-label="奶蛙声音开关">'
      + (laughSet.on ? '声音开' : '声音关') + '</button>';
  }
  function bindFrogSoundToggle(root) {
    (root || document).querySelectorAll('[data-frog-sound]').forEach(function (b) {
      b.textContent = laughSet.on ? '声音开' : '声音关';
      b.onclick = function () {
        laughSet.on = !laughSet.on; saveLaughSet();
        if (!laughSet.on) frogStopOriginal();
        document.querySelectorAll('[data-frog-sound]').forEach(function (x) {
          x.textContent = laughSet.on ? '声音开' : '声音关';
        });
        toast2(laughSet.on ? '奶蛙声音已开启' : '奶蛙声音已关闭');
      };
    });
  }
  window.XCNaiwaSound = { play: frogPlayOriginal, stop: frogStopOriginal,
    toggleHtml: frogSoundToggleHtml, bindToggle: bindFrogSoundToggle,
    isOn: function () { return laughSet.on; } };
  function frogLaugh(big, force) {
    if (!laughSet.on && !force) return false;
    var now = Date.now();
    if (!force && now - lastLaughAt < 600) return false;
    lastLaughAt = now;
    return frogPlayOriginal(4);
  }
  /* 合成笑声（原声不可用时兜底） */
  function frogLaughSynth(big, force) {
    if (!laughSet.on && !force) return false;
    var now = Date.now();
    if (!force) {
      if (now - lastLaughAt < 1400) return false;          /* 任意笑声冷却 */
      if (big && now - lastBigLaughAt < 25000) big = false; /* 大笑降级小笑，不吵人 */
    }
    var ctx = ensureAudio();
    if (!ctx) return false;
    lastLaughAt = now;
    if (big) lastBigLaughAt = now;
    var count = big ? 7 : 3;
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
    var t = ctx.currentTime + 0.08;
    var f0 = big ? 340 : 315;
    for (var i = 0; i < count; i++) {
      var dur = (big ? 0.17 : 0.15) + i * 0.012;
      var vol = (big ? 0.85 : 0.55) * (1 - i / (count + 3));
      haSyllable(ctx, t, f0 * (1 + (Math.random() - 0.5) * 0.05), dur, vol);
      /* 节奏：先密后疏 */
      t += (big ? 0.155 : 0.17) + i * 0.02;
      f0 *= 0.94;
    }
    if (big) { /* 收尾一声拖长的哈哈 */
      haSyllable(ctx, t + 0.05, 215, 0.34, 0.5);
    }
    return true;
  }
  /* 概率触发：pSmall 小笑概率，pBig 大笑概率（先判大笑） */
  function laughMaybe(pSmall, pBig) {
    if (!laughSet.on) return;
    var r = Math.random();
    if (r < (pBig || 0)) frogLaugh(true);
    else if (r < (pBig || 0) + (pSmall || 0)) frogLaugh(false);
  }

  /* ============================================================
   * 1b) 奶蛙主题叠加层（mascot.js 白名单外，独立按账号记忆）
   * ============================================================ */
  var FROG_KEY = 'xc_v113_mascot_';
  var frogOn = false;
  var FROG_ACCENT_VARS = {
    '--accent': '#C99327', '--accent-press': '#A97A1E', '--accent-soft': '#F7ECD2',
    '--brand': '#C99327', '--brand-blue': '#C99327', '--pb1': '#E8B93C', '--pb2': '#C99327',
    '--link': '#B8860B', '--bubble-me': '#E8B93C', '--bubble-me-text': '#4A3808',
    '--xc-primary': '#C99327', '--xc-primary-press': '#A97A1E', '--xc-soft': '#F7ECD2'
  };
  function frogSaved() { return lsGet(FROG_KEY + uid()) === 'naiwa'; }

  function slotSize(el) {
    var s = el.getAttribute('data-mascot-size') || el.getAttribute('data-size');
    if (s) return frogSize(s);
    if (el.style && el.style.width) return frogSize(parseInt(el.style.width, 10));
    var w = el.clientWidth;
    return frogSize(w > 0 ? w : 96);
  }
  /* 把全部吉祥物占位换成奶蛙（跳过固定角色预览 data-mascot-id） */
  function replaceSlots() {
    if (!frogOn) return;
    document.querySelectorAll('[data-mascot-slot]').forEach(function (el) {
      var fixed = el.getAttribute('data-mascot-id');
      if (fixed && fixed !== 'naiwa') return;
      var pose = frogPose(el.getAttribute('data-mascot-slot') || 'wave');
      var size = slotSize(el);
      var stamp = 'naiwa:' + pose + ':' + size;
      if (el.dataset.v113fStamp === stamp && el.querySelector('.v113f-svg')) return;
      el.dataset.v113fStamp = stamp;
      el.classList.add('xc-mascot-slot');
      el.innerHTML = frogSvg(pose, size); /* 仅自有 SVG 常量 */
    });
    /* 闪屏骨架 / 登录 / 关于的 <img> 吉祥物 */
    var url = frogIconUrl();
    document.querySelectorAll('#xcSkeleton img, .auth-penguin, .about38-mascot').forEach(function (img) {
      if (img.getAttribute('src') !== url) img.src = url;
    });
    ['xcFavicon', 'xcTouchIcon'].forEach(function (id) {
      var el = $(id); if (el && el.getAttribute('href') !== url) el.href = url;
    });
    refreshFrogEntry();
    markFrogPick();
  }
  function restoreSlots() {
    document.querySelectorAll('[data-mascot-slot]').forEach(function (el) {
      if (el.dataset.v113fStamp) {
        delete el.dataset.v113fStamp;
        delete el.dataset.xcMascotRendered; /* 让 mascot.js 按当前吉祥物重填 */
      }
    });
    if (window.XCMascot && window.XCMascot.refresh) window.XCMascot.refresh();
    /* 图标恢复交给 mascot-ui 的 bootIcon（监听 xc-mascot-change）；
       若底层吉祥物没变不会触发事件，这里手动按底层选择恢复 */
    var cur = (window.XCMascot && window.XCMascot.get()) || 'naimiao';
    var url = '/img/mascot/icon-' + (cur === 'custom' ? 'naimiao' : cur) + '.svg';
    if (cur === 'custom') {
      var v = lsGet('xc_mascot_custom_' + uid()) || '';
      if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) url = v;
    }
    document.querySelectorAll('#xcSkeleton img, .auth-penguin, .about38-mascot').forEach(function (img) {
      var _s = img.getAttribute('src') || ''; if (_s.indexOf('data:image/svg') === 0 || _s.indexOf('naiwa') >= 0) img.src = url; // (v1.15.2) 退出奶蛙无条件还原
    });
    ['xcFavicon', 'xcTouchIcon'].forEach(function (id) {
      var el = $(id); if (el) el.href = url;
    });
    refreshFrogEntry();
    markFrogPick();
  }
  function refreshFrogEntry() {
    var n = $('xcMascotEntryName');
    if (n && frogOn) n.textContent = '奶蛙';
    else if (n && !frogOn && window.XCMascot) {
      var cur = window.XCMascot.get();
      n.textContent = cur === 'landou' ? '蓝豆' : (cur === 'custom' ? '自定义' : '奶喵');
    }
  }
  function markFrogPick() {
    var page = $('pageMascot');
    if (!page) return;
    page.querySelectorAll('[data-xc-mascot-pick]').forEach(function (c) {
      var id = c.getAttribute('data-xc-mascot-pick');
      if (id === 'naiwa') c.classList.toggle('on', frogOn);
      else if (frogOn) c.classList.remove('on');
    });
  }
  /* 全站奶蛙化点缀：加速/备份大卡角标（主题开启时） */
  /* (v1.14.2) 奶蛙多处露出：空状态/签到/任务卡点缀（原图 contain 不拉伸） */
  function frogDecor() {
    if (!frogOn) return; // (v1.15.2) 没开奶蛙不塞蛙图，防串台
    if (document.documentElement.dataset.mascotDecor === 'off') return;
    document.querySelectorAll('.empty-tip:not([data-frog-decor])').forEach(function (el) {
      el.setAttribute('data-frog-decor', '1');
      var d = document.createElement('div');
      d.className = 'v113f-decor';
      d.innerHTML = frogSvg('cute', 64);
      el.insertBefore(d, el.firstChild);
    });
  }
  function frogBadges() {
    ['accelEntryMe', 'backupEntryMe'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      var badge = el.querySelector('.v113f-badge');
      if (frogOn && !badge) {
        el.classList.add('v113f-has-badge');
        var b = document.createElement('span');
        b.className = 'v113f-badge';
        b.innerHTML = frogSvg('laugh', 30);
        el.appendChild(b);
      } else if (!frogOn && badge) {
        badge.remove();
        el.classList.remove('v113f-has-badge');
      }
    });
  }
  function applyFrog(on, opts) {
    opts = opts || {};
    frogOn = !!on;
    if (frogOn) lsSet(FROG_KEY + uid(), 'naiwa'); else lsDel(FROG_KEY + uid());
    var root = document.documentElement;
    if (frogOn) {
      root.dataset.mascot = 'naiwa';
      Object.keys(FROG_ACCENT_VARS).forEach(function (k) { root.style.setProperty(k, FROG_ACCENT_VARS[k]); });
      replaceSlots();
    } else {
      var cur = (window.XCMascot && window.XCMascot.get()) || 'naimiao';
      root.dataset.mascot = cur;
      /* 强调色恢复用户自己的主题色选择（theme-color 统一重贴） */
      if (window.XCTheme && window.XCTheme.apply) window.XCTheme.apply();
      else Object.keys(FROG_ACCENT_VARS).forEach(function (k) { root.style.removeProperty(k); });
      restoreSlots();
    }
    frogBadges();
    try { /* (v1.17.3) 已是目标图标绝不重复切 alias，避免冷启动组件横跳闪退 */
      var _wantIcon = frogOn ? 'naiwa' : ((window.XCMascot && window.XCMascot.get()) || 'naimiao');
      var _curIcon = (window.XCBridge && XCBridge.getMascotIcon) ? XCBridge.getMascotIcon() : '';
      if (window.XCBridge && XCBridge.setMascotIcon && _curIcon !== _wantIcon) XCBridge.setMascotIcon(_wantIcon);
    } catch (e) {}
    if (!opts.silent) {
      toast2(frogOn ? '吉祥物已换为奶蛙，黄黄的大肚皮陪你聊天' : '已退出奶蛙主题');
    }
    if (frogOn && opts.user) {
      frogLaugh(true, true); /* (v1.13.1) 切换奶蛙必笑：用户手势内强制触发，不受冷却/概率 */
      frogPop(null, 'celebrate');
      claimEgg('zhongli_logo', { quiet: true }); /* 彩蛋：首次启用奶蛙 */
    }
    return frogOn;
  }
  /* 奶蛙弹出小动画（签到/中奖/彩蛋时在屏幕下方冒头） */
  function frogPop(anchorEl, pose) {
    var d = document.createElement('div');
    d.className = 'v113f-pop';
    d.innerHTML = frogSvg(pose || 'laugh', 92);
    var x = window.innerWidth / 2 - 46, y = window.innerHeight * 0.62;
    if (anchorEl && anchorEl.getBoundingClientRect) {
      var r = anchorEl.getBoundingClientRect();
      x = Math.max(8, Math.min(window.innerWidth - 100, r.left + r.width / 2 - 46));
      y = Math.max(8, r.top - 100);
    }
    d.style.left = x + 'px'; d.style.top = y + 'px';
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 1650);
  }

  /* ---------- 吉祥物页注入：奶蛙卡 + 笑声设置 ---------- */
  function injectMascotPage() {
    var page = $('pageMascot');
    if (!page) return;
    var pick = page.querySelector('.xc-mascot-pick');
    if (pick && !$('v113fFrogCard')) {
      var card = document.createElement('button');
      card.type = 'button';
      card.id = 'v113fFrogCard';
      card.className = 'xc-mascot-card v113f-mascot-card';
      card.setAttribute('data-xc-mascot-pick', 'naiwa');
      var pic = document.createElement('span'); pic.className = 'xc-mascot-card-pic';
      pic.innerHTML = frogSvg('laugh', 96);
      var nm = document.createElement('span'); nm.className = 'xc-mascot-card-name'; nm.textContent = '奶蛙';
      var ds = document.createElement('span'); ds.className = 'xc-mascot-card-desc';
      ds.textContent = '黄黄大肚蛙，捧腹大笑陪你聊天';
      var ck = document.createElement('span'); ck.className = 'xc-mascot-card-check'; ck.textContent = '✓';
      card.append(pic, nm, ds, ck);
      card.onclick = function () {
        if (window.XCMascot && window.XCMascot.config && window.XCMascot.config().allowSwitch === false) {
          toast2('站长已关闭吉祥物切换'); return;
        }
        applyFrog(true, { user: true });
      };
      var customCard = pick.querySelector('[data-xc-mascot-pick="custom"]');
      if (customCard) pick.insertBefore(card, customCard); else pick.appendChild(card);
    }
    if (!$('v113fLaughSec')) {
      var sec = document.createElement('div');
      sec.id = 'v113fLaughSec';
      sec.innerHTML = '<div class="set-group-title">奶蛙笑声</div><div class="set-group" style="padding:2px 14px">'
        + '<div class="v113f-laugh-row"><div class="v113f-laugh-t"><b>捧腹笑声</b>'
        + '<span>点吉祥物、签到、抽奖中奖时，奶蛙会随机哈哈笑。关掉就安安静静。</span></div>'
        + '<label class="v113f-sw"><input type="checkbox" id="v113fLaughOn"><i></i></label></div>'
        + '<div class="v113f-laugh-row"><div class="v113f-laugh-t"><b>笑声音量</b>'
        + '<span>拖动调整，点右边按钮试听。</span></div>'
        + '<input type="range" class="v113f-range" id="v113fLaughVol" min="0" max="100" step="5">'
        + '<span class="v113f-vol-val" id="v113fLaughVolVal"></span>'
        + '<button type="button" class="v113f-mini-btn" id="v113fLaughTest">试听</button></div>'
        + '</div>'
        + '<p class="xc-theme-desc" style="margin-top:10px;">笑声是手机现场合成的，不占流量。设置保存在本机当前账号下。</p>';
      /* 放在「图标库」之前；找不到就追加到页尾 */
      var titles = page.querySelectorAll('.set-group-title');
      var anchor = null;
      titles.forEach(function (t) { if (!anchor && t.textContent.indexOf('图标库') >= 0) anchor = t; });
      if (anchor) page.insertBefore(sec, anchor); else page.appendChild(sec);
      var onInp = sec.querySelector('#v113fLaughOn');
      var volInp = sec.querySelector('#v113fLaughVol');
      var volVal = sec.querySelector('#v113fLaughVolVal');
      function syncLaughUi() {
        onInp.checked = !!laughSet.on;
        volInp.value = Math.round(laughSet.vol * 100);
        volVal.textContent = Math.round(laughSet.vol * 100) + '%';
      }
      syncLaughUi();
      onInp.onchange = function () {
        laughSet.on = onInp.checked; saveLaughSet();
        toast2(laughSet.on ? '奶蛙笑声已开启' : '奶蛙笑声已关闭');
        if (laughSet.on) frogLaugh(false, true);
      };
      volInp.oninput = function () {
        laughSet.vol = Number(volInp.value) / 100;
        volVal.textContent = volInp.value + '%';
        saveLaughSet();
        if (masterGain) masterGain.gain.value = laughSet.vol * 0.9;
      };
      volInp.onchange = function () { if (laughSet.on) frogLaugh(false, true); };
      sec.querySelector('#v113fLaughTest').onclick = function () {
        if (!laughSet.on) { toast2('先打开上面的捧腹笑声开关'); return; }
        frogLaugh(true, true);
        frogPop(this, 'laugh');
      };
    }
    markFrogPick();
  }
  /* 选回奶喵/蓝豆/自定义 → 自动退出奶蛙（捕获阶段先于 mascot-ui 处理） */
  document.addEventListener('click', function (e) {
    if (!frogOn || !e.target.closest) return;
    var card = e.target.closest('[data-xc-mascot-pick]');
    if (card && card.getAttribute('data-xc-mascot-pick') !== 'naiwa') {
      applyFrog(false, { silent: true });
    }
  }, true);
  document.addEventListener('xc-mascot-change', function (e) {
    /* 用户主动切换（含主题包/自定义上传）才退出奶蛙；初始化/账号切换不误退 */
    var d = (e && e.detail) || {};
    if (frogOn && (d.source === 'user' || d.source === 'force') && d.id !== 'naiwa') {
      applyFrog(false, { silent: true });
    }
  });
  /* 贴纸：奶蛙开启时发奶蛙贴纸（data URI 自包含，不依赖静态文件） */
  document.addEventListener('click', function (e) {
    if (!frogOn || !e.target.closest) return;
    var btn = e.target.closest('.xc-sticker-bar .xc-sticker-btn');
    if (!btn) return;
    var bar = btn.parentNode;
    var idx = Array.prototype.indexOf.call(bar.children, btn);
    var poses = ['wave', 'celebrate', 'cute', 'laugh', 'sleep', 'think'];
    var pose = poses[idx] || 'wave';
    if (typeof window.sendSticker === 'function') {
      e.stopPropagation(); e.preventDefault();
      window.sendSticker(location.origin + frogImgFor(frogPose(pose)));
      laughMaybe(0.3, 0.05);
    }
  }, true);

  /* ============================================================
   * 3) 隐藏彩蛋（奶蛙）→ POST /api/v113/egg/claim
   * ============================================================ */
  var EGGS = {
    zhongli_mascot: { title: '被你戳笑啦', text: '连点七下，奶蛙捧着大肚皮哈哈大笑，藏在肚皮里的小礼物掉出来啦。' },
    zhongli_signature: { title: '奶蛙听见啦', text: '你喊了一声奶蛙，奶蛙从聊天里探出头，塞给你一份小礼物。' },
    zhongli_about: { title: '版本号里有奶蛙', text: '连点版本号被你发现啦——站长站长把奶蛙藏在这里，奖励拿好。' },
    zhongli_night: { title: '稀有奖彩蛋', text: '转盘转出稀有奖，奶蛙在旁边拍肚皮庆祝，再加一份彩蛋奖励。' },
    zhongli_logo: { title: '欢迎奶蛙回家', text: '第一次启用奶蛙主题，奶蛙送上见面礼。' }
  };
  var eggBusy = {};
  function eggLocalKey(id) { return 'xc_v113_egg_' + uid() + '_' + id; }
  function rewardLabel(d) {
    var r = (d && (d.reward || d.prize || d.gift)) || d || {};
    if (typeof r === 'string') return r;
    if (r.label || r.name || r.title) return String(r.label || r.name || r.title);
    var parts = [];
    if (r.coins) parts.push('金币 +' + r.coins);
    if (r.gold) parts.push('金币 +' + r.gold);
    if (r.balance_cents) parts.push('余额 +' + fmtMoney(r.balance_cents));
    if (r.amount_cents) parts.push('余额 +' + fmtMoney(r.amount_cents));
    if (r.svip_days) parts.push('SVIP +' + r.svip_days + ' 天');
    if (r.vip_days) parts.push('会员 +' + r.vip_days + ' 天');
    if (r.growth) parts.push('成长值 +' + r.growth);
    if (r.ticket || r.lottery_ticket) parts.push('彩票券 +' + (r.ticket || r.lottery_ticket));
    if (parts.length) return parts.join(' · ');
    if (d && (d.msg || d.message)) return String(d.msg || d.message);
    return '奖励已到账';
  }
  function showEggReward(eggId, d, already) {
    var meta = EGGS[eggId] || { title: '发现彩蛋', text: '奶蛙送上小礼物。' };
    var old = $('v113fEggMask'); if (old) old.remove();
    var mask = document.createElement('div');
    mask.className = 'v113f-mask'; mask.id = 'v113fEggMask';
    mask.innerHTML = '<div class="v113f-sheet">'
      + '<div class="v113f-egg-pic">' + frogSvg('laugh', 128) + '</div>'
      + '<h3>' + esc(meta.title) + '</h3>'
      + '<p>' + esc(meta.text) + '</p>'
      + '<div class="v113f-reward">' + esc(already ? '这个彩蛋的奖励已经领过啦' : rewardLabel(d)) + '</div>'
      + '<button type="button" class="v113f-btn" data-v113f-egg-ok>收下啦</button></div>';
    document.body.appendChild(mask);
    mask.querySelector('[data-v113f-egg-ok]').onclick = function () { mask.remove(); };
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.remove(); });
    frogLaugh(true);
  }
  /* claimEgg(egg_id)：后端防刷（每彩蛋每账号一次/冷却）；
     本地 12 小时内不重复请求（转盘稀有奖除外，每次中奖都问后端） */
  function claimEgg(eggId, opts) {
    opts = opts || {};
    if (!EGGS[eggId] || eggBusy[eggId]) return Promise.resolve(null);
    if (!token()) { if (!opts.quiet) toast2('先登录小聊，彩蛋奖励才能到账'); return Promise.resolve(null); }
    if (eggId !== 'zhongli_night') {
      var last = Number(lsGet(eggLocalKey(eggId)) || 0);
      if (last && Date.now() - last < 12 * 3600 * 1000) {
        if (!opts.quiet) { frogPop(null, 'laugh'); frogLaugh(false); }
        return Promise.resolve(null);
      }
    }
    eggBusy[eggId] = true;
    return apiCall('/api/v113/egg/claim', { method: 'POST', body: { egg_id: eggId } })
      .then(function (d) {
        var data = unwrap(d);
        lsSet(eggLocalKey(eggId), String(Date.now()));
        var already = !!(data.already || data.claimed || data.code === 'ALREADY_CLAIMED');
        showEggReward(eggId, data, already);
        return data;
      })
      .catch(function (e) {
        var msg = errText(e);
        if (/已领|已经领|重复|already/i.test(msg) || (e && e.code === 'ALREADY_CLAIMED')) {
          lsSet(eggLocalKey(eggId), String(Date.now()));
          if (!opts.quiet) showEggReward(eggId, null, true);
        } else if (!opts.quiet) {
          frogPop(null, 'laugh'); frogLaugh(false);
          toast2('奶蛙彩蛋：' + msg);
        }
        return null;
      })
      .then(function (r) { eggBusy[eggId] = false; return r; });
  }

  /* 彩蛋触发点 1：连点吉祥物 7 次（4 秒窗口）；平时点吉祥物概率笑 */
  var mascotTaps = [];
  document.addEventListener('click', function (e) {
    if (!e.target.closest) return;
    var slot = e.target.closest('[data-mascot-slot], .xc-auth-mascot, .xc-about-mascot');
    if (!slot || slot.closest('#xcMascotEntry') || slot.closest('.xc-sticker-bar')) return;
    var now = Date.now();
    mascotTaps = mascotTaps.filter(function (t) { return now - t < 4000; });
    mascotTaps.push(now);
    if (mascotTaps.length >= 7) {
      mascotTaps = [];
      frogPop(slot, 'laugh');
      claimEgg('zhongli_mascot');
      return;
    }
    if (frogOn) frogLaugh(mascotTaps.length >= 3, true); /* (v1.13.1) 点奶蛙必笑 */
    if (mascotTaps.length === 5) toast2('奶蛙在偷笑，再点两下试试');
  });
  /* 彩蛋触发点 2：聊天发送含「奶蛙」（不拦截发送） */
  function checkChatKeyword() {
    var inp = $('msgInput');
    if (inp && inp.value && inp.value.indexOf('奶蛙') >= 0) {
      setTimeout(function () { claimEgg('zhongli_signature'); }, 600);
    }
  }
  document.addEventListener('click', function (e) {
    if (e.target && e.target.id === 'btnSend') checkChatKeyword();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.target && e.target.id === 'msgInput' && e.key === 'Enter' && !e.shiftKey) checkChatKeyword();
  }, true);
  /* 彩蛋触发点 3：连点版本号 7 次（关于页/设置页版本行，4 秒窗口） */
  var verTaps = [];
  document.addEventListener('click', function (e) {
    if (!e.target.closest) return;
    var v = e.target.closest('#aboutVer38, [data-xc-version-label]');
    if (!v) return;
    var now = Date.now();
    verTaps = verTaps.filter(function (t) { return now - t < 4000; });
    verTaps.push(now);
    if (verTaps.length >= 7) {
      verTaps = [];
      claimEgg('zhongli_about');
    }
  }, true);
  /* 签到成功概率笑（监听 #checkinMsg 文案变化） */
  var checkinWatched = null;
  function watchCheckin() {
    var el = $('checkinMsg');
    if (!el || el === checkinWatched) return;
    checkinWatched = el;
    new MutationObserver(function () {
      if ((el.textContent || '').indexOf('打卡成功') >= 0) {
        laughMaybe(0.55, 0.15);
        frogPop($('btnCheckin') || el, 'celebrate');
      }
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }
  /* 旧转盘中大奖：概率笑 + 稀有奖彩蛋（监听 #wheelResults） */
  var wheelResWatched = null;
  function watchOldWheelResult() {
    var el = $('wheelResults');
    if (!el || el === wheelResWatched) return;
    wheelResWatched = el;
    new MutationObserver(function () {
      if (!el.children.length) return;
      if (el.querySelector('.big')) {
        frogPop(el, 'celebrate'); /* (v1.13.1) 转盘不发声 */
        setTimeout(function () { claimEgg('zhongli_night'); }, 900);
      }
    }).observe(el, { childList: true });
  }

  /* ============================================================
   * 4) 抽奖转盘扩充 UI
   *    新奖品：股权/股票、彩票券、SVIP 天数、金币、加速包。
   *    奶蛙大转盘结果以 POST /api/v113/wheel/draw 为准。
   * ============================================================ */
  /* 奖品展示读后台配置接口真生效：GET /api/v113/wheel/info 下发 prizes[]
     {key,label,type,weight,pct,stock,sold_out,coins_cents,days,shares,...}（后台可改奖表/权重/库存）。
     前端不再写死奖品名单/默认盘面：未加载到接口数据时只显示加载中，绝不拿旧奖品冒充在架奖品。
     下方仅为 type→图标/到账说明的展示映射，不含任何具体奖品。 */
  var PRIZE_TYPE_SHOW = {
    stock: { icon: 'chart', desc: '抽中后到账，可在股票里用' },
    lottery: { icon: 'ticket', desc: '彩票券到账，可抵投注' },
    svip: { icon: 'crown', desc: '会员天数直接叠加' },
    coins: { icon: 'coin', desc: '自动进钱包' },
    egg_rare: { icon: 'gift', desc: '稀有彩蛋，自动到账' },
    speedpack: { icon: 'bolt', desc: '加速包立即生效' },
    none: { icon: 'gift', desc: '再接再厉' }
  };
  function prizeLabel(p) {
    if (p == null) return '';
    if (typeof p === 'string') return p;
    return String(p.label || p.name || p.title || p.prize || '奖品');
  }
  function prizeRare(p) {
    if (!p || typeof p === 'string') return /SVIP|股票|股权|大奖|神秘/.test(prizeLabel(p));
    return !!(p.rare || p.big || p.is_rare || ['stock', 'equity', 'svip'].indexOf(p.type) >= 0
      || /SVIP|股票|股权|大奖|神秘/.test(prizeLabel(p)));
  }
  function showcaseHtml(prizes) {
    var list = Array.isArray(prizes) ? prizes : wheelPrizes;
    if (!list.length) return '<div class="v113f-note">奖品加载中…以服务器公示的奖池为准。</div>';
    return '<div class="v113f-prize-grid">' + list.map(function (p) {
      var t = PRIZE_TYPE_SHOW[p && p.type] || { icon: 'gift', desc: '抽中自动到账' };
      var meta = [];
      if (p && p.pct != null) meta.push('概率 ' + esc(p.pct) + '%');
      if (p && p.sold_out) meta.push('已抽完');
      else if (p && p.stock != null && p.stock >= 0) meta.push('剩余 ' + esc(p.stock) + ' 份');
      return '<div class="v113f-prize' + (prizeRare(p) ? ' rare' : '') + '">' + icon(t.icon, 24)
        + '<span style="flex:1;min-width:0"><b>' + esc(prizeLabel(p)) + '</b><span>'
        + esc(t.desc) + (meta.length ? ' · ' + meta.join(' · ') : '') + '</span></span></div>';
    }).join('') + '</div>';
  }
  /* 旧幸运转盘注入：新奖品展示 + 奶蛙大转盘入口 */
  function injectOldWheel() {
    var layer = $('wheelLayer');
    if (!layer) return;
    watchOldWheelResult();
    var card = layer.querySelector('.wheel-card');
    if (!card || $('v113fOldWheelShow')) return;
    var box = document.createElement('div');
    box.id = 'v113fOldWheelShow';
    box.className = 'v113f-oldwheel-show';
    box.innerHTML = '<div class="v113f-note">奶蛙大转盘奖池（与幸运转盘共享免费次数，抽中稀有奖还有奶蛙彩蛋）：</div>'
      + '<div id="v113fOldShowcase">' + showcaseHtml() + '</div>'
      + '<button type="button" class="v113f-btn" id="v113fGoWheel" style="margin-top:12px">去奶蛙大转盘</button>';
    card.appendChild(box);
    apiCall('/api/v113/wheel/info').then(function (d) {
      var info = unwrap(d);
      if (Array.isArray(info.prizes) && info.prizes.length) {
        wheelPrizes = info.prizes;
        var el = $('v113fOldShowcase'); if (el) el.innerHTML = showcaseHtml(info.prizes);
      }
    }).catch(function () {});
    box.querySelector('#v113fGoWheel').onclick = function () {
      layer.classList.remove('open');
      v113Wheel();
    };
  }

  var wheelPage = null, wheelPrizes = [], wheelRot = 0, wheelBusy = false; /* 盘面奖品只来自接口，未加载为空 */
  function drawWheelDisc() {
    var cv = $('v113fWheelDisc');
    if (!cv) return;
    var ctx = cv.getContext('2d');
    var colors = ['#FBE08A', '#FFF6DE', '#F6C945', '#EAF6EC', '#FBE08A', '#FFF6DE', '#F3D27A', '#EAF6EC'];
    var n = wheelPrizes.length, R = 300;
    ctx.clearRect(0, 0, 600, 600);
    if (!n) {
      ctx.beginPath(); ctx.arc(R, R, R - 4, 0, Math.PI * 2);
      ctx.fillStyle = '#FFF6DE'; ctx.fill();
      ctx.fillStyle = '#5A4632'; ctx.font = '700 30px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('奖品加载中…', R, R - 80);
      return;
    }
    for (var i = 0; i < n; i++) {
      var a0 = (i / n) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(R, R); ctx.arc(R, R, R - 4, a0, a1); ctx.closePath();
      ctx.fillStyle = prizeRare(wheelPrizes[i]) ? '#F3C94E' : colors[i % colors.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 3; ctx.stroke();
      ctx.save(); ctx.translate(R, R); ctx.rotate((a0 + a1) / 2);
      ctx.textAlign = 'right'; ctx.fillStyle = '#5A4632';
      ctx.font = '700 27px sans-serif';
      ctx.fillText(prizeLabel(wheelPrizes[i]), R - 26, 9);
      ctx.restore();
    }
    /* 中心奶蛙肚皮色圆 */
    ctx.beginPath(); ctx.arc(R, R, 62, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF6DE'; ctx.fill();
    ctx.strokeStyle = 'rgba(232,185,60,.6)'; ctx.lineWidth = 4; ctx.stroke();
  }
  function wheelInfoHtml(info) {
    if (!info) return '免费次数与付费价格以服务器公示为准（两个转盘共享免费次数）。奖品自动到账，结果由服务器决定。';
    var parts = [];
    var free = info.free_left != null ? info.free_left : info.left_today;
    var limit = info.daily_free_limit != null ? info.daily_free_limit : info.daily_limit;
    if (free != null) parts.push('今日免费剩余 <b>' + esc(free) + '</b>' + (limit != null ? ' / ' + esc(limit) : '') + ' 次（两个转盘共享）');
    if (info.paid_enabled) parts.push('付费抽 <b>¥' + esc(info.paid_yuan != null ? info.paid_yuan : ((info.paid_price_cents || 0) / 100)) + '/次</b>（抽奖账户秒扣）');
    if (info.wheel_account_cents != null) parts.push('抽奖账户 <b>' + fmtMoney(info.wheel_account_cents) + '</b>');
    if (info.bonus_spins != null) parts.push('存量次数 <b>' + esc(info.bonus_spins) + '</b> 次');
    if (info.balance_cents != null) parts.push('余额 <b>' + fmtMoney(info.balance_cents) + '</b>');
    return parts.length ? parts.join(' · ') : '点中间按钮开始抽奖，奖品自动到账。';
  }
  function v113Wheel() {
    if (!token()) { toast2('先登录小聊，再来抽转盘'); return; }
    if (wheelPage) wheelPage.remove();
    var page = document.createElement('div');
    page.className = 'v113f-page'; page.id = 'v113fWheelPage';
    wheelPage = page;
    page.innerHTML = '<div class="v113f-wrap">'
      + '<div class="v113f-top"><button type="button" class="v113f-back" id="v113fWheelBack" aria-label="返回">' + icon('back', 20) + '</button>'
      + '<div class="v113f-title">奶蛙大转盘</div>' + frogSoundToggleHtml() + '</div>'
      + '<div class="v113f-sub">奖池以服务器公示为准。结果由服务器决定，前端只负责转给你看。</div>'
      + '<div class="v113f-card"><div class="v113f-hero"><span class="v113f-hero-pic">' + frogSvg('laugh', 84) + '</span>'
      + '<span style="flex:1;min-width:0"><b>奶蛙守着转盘</b>'
      + '<span>抽中稀有奖，奶蛙会捧腹大笑，还可能触发隐藏彩蛋再领一份奖励。</span></span></div>'
      + '<div class="v113f-wheel-box"><div class="v113f-wheel-pointer"></div>'
      + '<canvas class="v113f-wheel-disc" id="v113fWheelDisc" width="600" height="600"></canvas>'
      + '<button type="button" class="v113f-wheel-center" id="v113fWheelGo">抽奖</button></div>'
      + '<div class="v113f-wheel-result" id="v113fWheelResult"></div>'
      + '<div class="v113f-wheel-info" id="v113fWheelInfo">正在加载转盘信息…</div></div>'
      + '<div class="v113f-card"><h4>奖品一览</h4><div id="v113fShowcase">' + showcaseHtml() + '</div>'
      + '<div class="v113f-note" style="margin-top:10px">奖品自动到账：金币进钱包、SVIP 天数叠加、彩票券与股票体验金在对应功能里使用、加速包立即生效。概率以服务器公示为准。</div></div>'
      + '<button type="button" class="v113f-btn" id="v113fWheelAccount">抽奖账户 · 充值 / 提现</button>'
      + '<button type="button" class="v113f-btn" id="v113fWheelWarehouse">中奖仓库 · 领取中奖奖品</button>'
      + '<button type="button" class="v113f-btn ghost" id="v113fWheelOld">去幸运转盘（共享免费次数）</button>'
      + '</div>';
    document.body.appendChild(page);
    drawWheelDisc();
    page.querySelector('#v113fWheelBack').onclick = function () { page.remove(); wheelPage = null; };
    page.querySelector('#v113fWheelWarehouse').onclick = function () { page.remove(); wheelPage = null; openWarehouse(); };
    page.querySelector('#v113fWheelAccount').onclick = function () {
      if (window.openWheelAccount1144) openWheelAccount1144(function () {
        apiCall('/api/v113/wheel/info').then(function (d) {
          var el = $('v113fWheelInfo'); if (el) el.innerHTML = wheelInfoHtml(unwrap(d));
        }).catch(function () {});
      });
    };
    page.querySelector('#v113fWheelOld').onclick = function () {
      page.remove(); wheelPage = null;
      if (typeof window.openWheel === 'function') window.openWheel();
      else toast2('每日幸运转盘还没加载好，稍后再试');
    };
    bindFrogSoundToggle(page);
    page.querySelector('#v113fWheelGo').onclick = function () { frogPlayOriginal(4); doWheelDraw(); };
    /* 拉转盘信息（奖品/剩余次数）；接口未就绪时用展示奖品兜底，抽奖仍走后端 */
    apiCall('/api/v113/wheel/info').then(function (d) {
      var info = unwrap(d);
      if (Array.isArray(info.prizes) && info.prizes.length) {
        wheelPrizes = info.prizes;
        drawWheelDisc();
        var sc = $('v113fShowcase'); if (sc) sc.innerHTML = showcaseHtml(info.prizes);
      }
      var el = $('v113fWheelInfo');
      if (el) el.innerHTML = wheelInfoHtml(info);
    }).catch(function () {
      var el = $('v113fWheelInfo');
      if (el) el.innerHTML = wheelInfoHtml(null);
      var sc = $('v113fShowcase');
      if (sc && !wheelPrizes.length) sc.innerHTML = '<div class="v113f-note">奖池加载失败，网络恢复后重开本页查看。</div>';
    });
    return page;
  }
  function doWheelDraw(payPw, paidConfirm) {
    if (wheelBusy) return;
    wheelBusy = true;
    var go = $('v113fWheelGo');
    if (go) { go.disabled = true; go.textContent = '转动中'; }
    var body = {}; if (payPw) { body.payPassword = payPw; body.pay_password = payPw; } if (paidConfirm) body.pay_confirm = true;
    apiCall('/api/v113/wheel/draw', { method: 'POST', body: body })
      .then(function (d) {
        var r = unwrap(d);
        if (Array.isArray(r.prizes) && r.prizes.length) { wheelPrizes = r.prizes; drawWheelDisc(); }
        var prize = r.prize != null ? r.prize : (r.label || r.name || '');
        var label = prizeLabel(prize) || rewardLabel(r);
        var idx = r.idx != null ? r.idx : (r.index != null ? r.index : r.prize_index);
        if (idx == null || !wheelPrizes[idx]) {
          idx = -1;
          for (var i = 0; i < wheelPrizes.length; i++) {
            if (prizeLabel(wheelPrizes[i]) === label) { idx = i; break; }
          }
          if (idx < 0) idx = 0; /* 结果与盘面不一致时停 0 号并以文案为准，不随机停盘 */
        }
        var n = wheelPrizes.length, sector = n ? 360 / n : 360;
        var target = n ? 360 - (idx * sector + sector / 2) : 0;
        wheelRot += 360 * 6 + ((target - (wheelRot % 360)) + 360) % 360;
        var disc = $('v113fWheelDisc');
        if (disc) disc.style.transform = 'rotate(' + wheelRot + 'deg)';
        var rare = !!(r.rare || r.big) || prizeRare(prize) || prizeRare(wheelPrizes[idx]);
        var none = /谢谢参与|未中奖|再接再厉/.test(label);
        setTimeout(function () {
          wheelBusy = false;
          if (go) { go.disabled = false; go.textContent = '抽奖'; }
          var res = $('v113fWheelResult');
          if (res) res.innerHTML = '<span class="' + (rare ? 'big' : '') + '">'
            + esc(none ? label + '，奶蛙拍拍肚皮鼓励你' : '恭喜抽中：' + label) + '</span>';
          var infoEl = $('v113fWheelInfo');
          if (infoEl && (r.free_left != null || r.left_today != null || r.wheel_account_cents != null)) {
            infoEl.innerHTML = wheelInfoHtml(r);
          }
          if (rare && !none) {
            frogPop(go, 'celebrate'); /* (v1.13.1) 转盘不发声 */
            setTimeout(function () { claimEgg('zhongli_night'); }, 1000);
          } else if (!none) {
            frogPop(go, 'celebrate');
          }
        }, 4750);
      })
      .catch(function (e) {
        wheelBusy = false;
        if (go) { go.disabled = false; go.textContent = '抽奖'; }
        var msg = errText(e);
        var d = (e && e.data) || {};
        /* (v1.14.4) 免费用完：抽奖账户秒扣 ¥10/次，不用再输密码，直接付费抽 */
        if (!paidConfirm && (d.code2 === 'NEED_PAID_CONFIRM' || d.need_paid_confirm)) {
          var priceTxt = d.paid_price_cents ? ('¥' + (d.paid_price_cents/100).toFixed(2)) : '¥10.00';
          if (typeof window.uiConfirm === 'function') {
            window.uiConfirm('每日免费次数已用完，本次将从抽奖账户扣 ' + priceTxt + '，确认抽奖？').then(function(ok){ if(ok) doWheelDraw(null, true); });
          } else window.confirm('每日免费次数已用完，本次扣 ' + priceTxt + '，确认抽奖？').then(function(ok){ if(ok) doWheelDraw(null, true); });
          return;
        }
        if (d.code2 === 'WHEEL_ACCOUNT_NOT_ENOUGH' || d.need_recharge) {
          toast2(msg);
          if (window.openWheelAccount1144) setTimeout(function () { openWheelAccount1144(); }, 600);
          return;
        }
        toast2(msg);
      });
  }

  /* ============================================================
   * 5) 性能包商店 v113SpeedShop()
   *    GET /api/v113/speedpack/plans / POST /api/v113/speedpack/buy
   * ============================================================ */
  var shopPage = null;
  function planType(p) {
    var t = String(p.type || p.kind || p.direction || '').toLowerCase();
    if (/up|upload|上传/.test(t)) return 'up';
    if (/down|download|下载/.test(t)) return 'down';
    if (/both|combo|all|组合|双向/.test(t)) return 'both';
    if (p.up_mbps && p.down_mbps) return 'both';
    if (p.up_mbps) return 'up';
    if (p.down_mbps) return 'down';
    return 'both';
  }
  function planSpeedText(p) {
    var up = p.up_mbps != null ? p.up_mbps : p.upload_mbps;
    var down = p.down_mbps != null ? p.down_mbps : p.download_mbps;
    var mbps = p.mbps != null ? p.mbps : (p.speed_mbps != null ? p.speed_mbps : p.speed);
    if (up != null && down != null) return '上传 ' + up + ' · 下载 ' + down + ' <small>MB/s</small>';
    if (up != null) return up + ' <small>MB/s 上传</small>';
    if (down != null) return down + ' <small>MB/s 下载</small>';
    if (mbps != null) return mbps + ' <small>MB/s</small>';
    return '提速包';
  }
  function planOpt(p) {
    var o = Array.isArray(p.options) ? p.options : [];
    return o.filter(function (x) { return Number(x.days) === 30; })[0] || o[0] || null;
  }
  function planDays(p) {
    var d = p.days != null ? p.days : (p.duration_days != null ? p.duration_days : p.valid_days);
    if (d == null && planOpt(p)) d = planOpt(p).days;
    return d != null ? Number(d) : null;
  }
  function planPriceCents(p) {
    if (p.price_cents != null) return Number(p.price_cents);
    if (planOpt(p) && planOpt(p).price_cents != null) return Number(planOpt(p).price_cents);
    if (p.price != null) return Math.round(Number(p.price) * 100);
    if (p.amount_cents != null) return Number(p.amount_cents);
    return 0;
  }
  function planCardHtml(p, idx) {
    var type = planType(p);
    var typeName = { up: '上传包', down: '下载包', both: '组合包' }[type];
    var ic = { up: 'up', down: 'down', both: 'swap' }[type];
    var days = planDays(p);
    var price = planPriceCents(p);
    var name = p.name || p.title || (typeName + (days ? ' · ' + days + '天' : ''));
    var desc = p.desc || p.description || '';
    return '<div class="v113f-plan' + (p.hot || p.recommended ? ' hot' : '') + '">'
      + '<div class="v113f-plan-top">' + icon(ic, 22)
      + '<span class="v113f-plan-name">' + esc(name) + '</span>'
      + '<span class="v113f-plan-tag">' + typeName + '</span></div>'
      + '<div class="v113f-plan-speed">' + planSpeedText(p) + '</div>'
      + '<div class="v113f-plan-meta">'
      + (days ? '有效期 ' + days + ' 天，购买后立即生效，到期自动失效。<br>' : '购买后立即生效，到期时间以下单结果为准。<br>')
      + (desc ? esc(desc) + '<br>' : '')
      + 'MB/s 口径：每秒传输的兆字节数，数字越大传得越快；实际速度还受你的网络影响。</div>'
      + '<div class="v113f-plan-buy"><span class="v113f-plan-price">' + fmtMoney(price)
      + (days ? '<small> / ' + days + '天</small>' : '') + '</span>'
      + '<button type="button" class="v113f-btn" data-v113f-buy="' + idx + '">购买</button></div></div>';
  }
  function mineHtml(mine) {
    if (!mine || (Array.isArray(mine) && !mine.length)) {
      return '<div class="v113f-note">你还没有加速包。买一个之后，这里会显示速度和到期时间。</div>';
    }
    var list = Array.isArray(mine) ? mine : [mine];
    return list.map(function (m) {
      var exp = m.expires_at || m.expire_at || m.until || m.end_at;
      var active = m.active !== false && (!exp || Date.parse(exp) > Date.now() || (typeof exp === 'number' && exp * (exp < 1e12 ? 1000 : 1) > Date.now()));
      return '<div class="v113f-mine-row">' + icon('bolt', 22)
        + '<span class="v113f-mine-t"><b>' + esc(m.name || m.title || '加速包') + '</b>'
        + '<span>' + planSpeedText(m).replace(/<[^>]+>/g, '')
        + (exp ? ' · 到期 ' + esc(fmtDate(exp)) : '') + '</span></span>'
        + '<span class="v113f-pill ' + (active ? 'ok' : 'warn') + '">' + (active ? '生效中' : '已到期') + '</span></div>';
    }).join('');
  }
  function v113SpeedShop() {
    if (!token()) { toast2('先登录小聊，再逛性能包商店'); return; }
    if (shopPage) shopPage.remove();
    var page = document.createElement('div');
    page.className = 'v113f-page'; page.id = 'v113fShopPage';
    shopPage = page;
    page.innerHTML = '<div class="v113f-wrap">'
      + '<div class="v113f-top"><button type="button" class="v113f-back" id="v113fShopBack" aria-label="返回">' + icon('back', 20) + '</button>'
      + '<div class="v113f-title">性能包商店</div></div>'
      + '<div class="v113f-sub">给上传和下载提速。价格、速度、有效期都以这里显示为准，购买要验支付密码。</div>'
      + '<div class="v113f-card"><div class="v113f-hero"><span class="v113f-hero-pic">' + frogSvg('celebrate', 84) + '</span>'
      + '<span style="flex:1;min-width:0"><b>奶蛙帮你跑得更快</b>'
      + '<span>发大文件、看视频、备份聊天记录时更顺。加速包叠加生效，不用手动开启。</span></span></div></div>'
      + '<div class="v113f-card"><h4>我的加速包</h4><div id="v113fMine"><div class="v113f-note">正在加载…</div></div></div>'
      + '<div id="v113fPlans"><div class="v113f-card"><div class="v113f-note">正在加载性能包…</div></div></div>'
      + '<div class="v113f-note" style="margin-top:4px">说明：MB/s 是每秒传输的兆字节数（1 MB/s 约等于 8 Mbps 宽带口径）。'
      + '加速包提升的是小聊服务器侧的传输上限，你的实际速度还受手机网络、Wi-Fi 信号影响；'
      + '到期后自动恢复普通速度，不会自动续费。购买前请确认价格与有效期。</div>'
      + '</div>';
    document.body.appendChild(page);
    page.querySelector('#v113fShopBack').onclick = function () { page.remove(); shopPage = null; };
    loadShop(page);
    return page;
  }
  function loadShop(page) {
    apiCall('/api/v113/speedpack/plans').then(function (d) {
      var data = unwrap(d);
      var plans = data.plans || data.list || (Array.isArray(data) ? data : []);
      var mine = data.mine || data.active || data.my_pack || data.current || null;
      renderShop(page, plans, mine);
      if (!mine) {
        /* plans 未带我的状态时再单独拉一次（接口假设，失败静默） */
        apiCall('/api/v113/speedpack/mine').then(function (d2) {
          var m = unwrap(d2);
          var el = $('v113fMine');
          if (el) el.innerHTML = mineHtml(m.mine || m.active || m.list || m);
        }).catch(function () {
          var el = $('v113fMine');
          if (el) el.innerHTML = mineHtml(null);
        });
      }
    }).catch(function (e) {
      var box = $('v113fPlans');
      if (box) box.innerHTML = '<div class="v113f-card"><h4>性能包没加载出来</h4>'
        + '<div class="v113f-note">' + esc(errText(e)) + '。检查网络后重新打开本页。</div></div>';
      var mineEl = $('v113fMine');
      if (mineEl) mineEl.innerHTML = mineHtml(null);
    });
  }
  function renderShop(page, plans, mine) {
    var mineEl = $('v113fMine');
    if (mineEl) mineEl.innerHTML = mineHtml(mine);
    var box = $('v113fPlans');
    if (!box) return;
    if (!plans.length) {
      box.innerHTML = '<div class="v113f-card"><h4>暂时没有性能包上架</h4>'
        + '<div class="v113f-note">站长还没上架加速包，稍后再来看看。</div></div>';
      return;
    }
    var groups = [['up', '上传包'], ['down', '下载包'], ['both', '组合包']];
    var html = '';
    groups.forEach(function (g) {
      var list = plans.map(function (p, i) { return { p: p, i: i }; })
        .filter(function (x) { return planType(x.p) === g[0]; });
      if (!list.length) return;
      html += '<div class="v113f-card"><h4>' + g[1] + '</h4><div class="v113f-plan-grid">'
        + list.map(function (x) { return planCardHtml(x.p, x.i); }).join('') + '</div></div>';
    });
    box.innerHTML = html;
    box.querySelectorAll('[data-v113f-buy]').forEach(function (btn) {
      btn.onclick = function () { buyPlan(plans[Number(btn.dataset.v113fBuy)], btn, page); };
    });
  }
  function buyPlan(plan, btn, page) {
    if (!plan) return;
    var price = planPriceCents(plan);
    var days = planDays(plan);
    var name = plan.name || plan.title || '加速包';
    function doBuy(pw, errCb) {
      var body = { plan_id: plan.id != null ? plan.id : plan.plan_id, plan_key: plan.plan_key || plan.id || plan.plan_id, days: days || 30 };
      if (pw) { body.payPassword = pw; body.pay_password = pw; }
      return apiCall('/api/v113/speedpack/buy', { method: 'POST', body: body })
        .then(function (d) {
          var r = unwrap(d);
          var exp = r.expires_at || r.expire_at || r.until;
          toast2('购买成功：' + name + (exp ? '，到期 ' + fmtDate(exp) : '，已立即生效'));
          laughMaybe(0.6, 0.15);
          frogPop(btn, 'celebrate');
          loadShop(page); /* 刷新我的加速包状态 */
          return r;
        })
        .catch(function (e) {
          if (errCb) errCb(errText(e)); /* PIN 盘留着重输 */
          else toast2(errText(e));
          throw e;
        });
    }
    if (price > 0) {
      /* 消费必须验支付密码：走现有 PIN 键盘（payPasswordModal 统一契约） */
      if (typeof window.payPasswordModal !== 'function') { toast2('支付组件未就绪'); return; }
      window.payPasswordModal(function (pw, err) {
        return doBuy(pw, err).catch(function () {});
      }, {
        title: '购买' + name,
        sub: fmtMoney(price) + (days ? ' · ' + days + '天' : '') + ' · ' + planSpeedText(plan).replace(/<[^>]+>/g, ''),
        amount_cents: price,
        anchor: btn
      });
    } else {
      doBuy(null, null).catch(function () {});
    }
  }

  /* ============================================================
   * 6) 一键优化延迟（注入加速引擎面板，全部真实动作）
   *    测速 3 次取中位 → 清过期缓存 → 预取高频 → 长连接重连
   *    → 再测速，前后数字真实对比（变慢也如实说）。
   * ============================================================ */
  var optBusy = false, optResultHtml = '';
  function pingOnce() {
    var t0 = performance.now();
    return fetch('/api/perf/ping?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function () { return Math.round(performance.now() - t0); });
  }
  function measure3() {
    if (window.__xcAccel && window.__xcAccel.measureLatency) {
      return window.__xcAccel.measureLatency().then(function (r) { return r.ms; });
    }
    var samples = [], chain = Promise.resolve();
    [0, 1, 2].forEach(function () {
      chain = chain.then(function () { return pingOnce().then(function (ms) { samples.push(ms); }); });
    });
    return chain.then(function () {
      samples.sort(function (a, b) { return a - b; });
      return samples[Math.floor(samples.length / 2)];
    });
  }
  function cleanExpiredLocal() {
    var removed = 0, freed = 0;
    if (window.__xcAccel && window.__xcAccel.cleanExpired) {
      var r = window.__xcAccel.cleanExpired();
      removed += r.removed || 0; freed += r.freed || 0;
    }
    /* 额外清过期 SWR 缓存（>1 天）与损坏条目 */
    try {
      var cutoff = Date.now() - 864e5, keys = [];
      for (var i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
      keys.forEach(function (k) {
        if (!k || k.indexOf('xc_swr_') !== 0) return;
        try {
          var o = JSON.parse(localStorage.getItem(k) || '{}');
          if (!o.t || o.t < cutoff) { freed += (localStorage.getItem(k) || '').length * 2; localStorage.removeItem(k); removed++; }
        } catch (e) { localStorage.removeItem(k); removed++; }
      });
    } catch (e) {}
    return { removed: removed, freed: freed };
  }
  function prefetchHot() {
    var urls = ['/api/messages/conversations', '/api/friends/list', '/api/groups/mine'];
    var headers = token() ? { Authorization: 'Bearer ' + token() } : {};
    var done = 0;
    return Promise.all(urls.map(function (u) {
      return fetch(u, { headers: headers }).then(function (r) { if (r.ok) done++; }).catch(function () {});
    })).then(function () { return { done: done, total: urls.length }; });
  }
  function getSocket() {
    /* app.js 用 let socket 声明（词法全局，不在 window 上） */
    try { return socket || null; } catch (e) { return window.socket || null; }
  }
  function reconnectSocket() {
    var s = getSocket();
    if (!s) return Promise.resolve('没找到长连接（可能还没登录），跳过重连');
    return new Promise(function (resolve) {
      var settled = false;
      function done(msg) { if (!settled) { settled = true; resolve(msg); } }
      var timer = setTimeout(function () {
        done(s.connected ? '长连接已恢复' : '长连接重连中，消息会在连上后自动补齐');
      }, 4000);
      try {
        if (typeof s.once === 'function') {
          s.once('connect', function () { clearTimeout(timer); done('长连接已重新连上，消息通道刷新完成'); });
        }
        if (s.connected && typeof s.disconnect === 'function') s.disconnect();
        if (typeof s.connect === 'function') s.connect();
        else { clearTimeout(timer); done('长连接不支持手动重连，跳过'); }
      } catch (e) {
        clearTimeout(timer);
        done('长连接重连没成功，系统会自动重试');
      }
    });
  }
  function fmtBytes(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function setOptResult(html) {
    optResultHtml = html;
    var el = $('v113fOptResult');
    if (el) { el.innerHTML = html; el.style.display = html ? '' : 'none'; }
  }
  function runOptimize(btn) {
    if (optBusy) return;
    optBusy = true;
    if (btn) { btn.disabled = true; btn.innerHTML = icon('gauge', 20) + '优化中…'; }
    var lines = ['正在测优化前的延迟（测 3 次取中间值）…'];
    setOptResult(lines.join('\n'));
    var before = null;
    measure3().catch(function () { return null; })
      .then(function (ms) {
        before = ms;
        lines = ['优化前延迟：' + (before == null ? '测不到（当前连不上服务器）' : '<b>' + before + ' ms</b>')];
        var c = cleanExpiredLocal();
        lines.push('清掉过期缓存 ' + c.removed + ' 条，释放 ' + fmtBytes(c.freed));
        lines.push('正在预取常用数据、刷新长连接…');
        setOptResult(lines.join('\n'));
        return Promise.all([prefetchHot(), reconnectSocket()]);
      })
      .then(function (rs) {
        lines[2] = '已预备常用数据 ' + rs[0].done + '/' + rs[0].total + ' 项，打开页面直接显示';
        lines.push(rs[1]);
        lines.push('正在测优化后的延迟…');
        setOptResult(lines.join('\n'));
        return measure3().catch(function () { return null; });
      })
      .then(function (after) {
        lines.pop();
        if (before != null && after != null) {
          var diff = before - after;
          var pct = before > 0 ? Math.round(diff / before * 100) : 0;
          if (diff > 0) {
            lines.push('优化后延迟：<b>' + after + ' ms</b>，比优化前快了 <span class="good">' + diff + ' ms（约 ' + pct + '%）</span>');
          } else if (diff === 0) {
            lines.push('优化后延迟：<b>' + after + ' ms</b>，和优化前一样，网络本身已经很稳');
          } else {
            lines.push('优化后延迟：<b>' + after + ' ms</b>，这次比优化前慢了 <span class="flat">' + (-diff) + ' ms</span>，多半是网络波动；缓存和长连接已经刷新，稍后再测一次更准');
          }
        } else if (after != null) {
          lines.push('优化后延迟：<b>' + after + ' ms</b>（优化前测不到，没法对比）');
        } else {
          lines.push('优化后仍测不到延迟：当前连不上服务器，检查网络后再试。缓存清理已完成。');
        }
        lines.push('说明：延迟是手机到小聊服务器的真实往返时间，受你所在网络影响，每次测都会有点浮动。');
        setOptResult(lines.join('\n'));
        laughMaybe(0.4, 0.08);
      })
      .catch(function () {
        setOptResult('优化没跑完，检查网络后再试一次。');
      })
      .then(function () {
        optBusy = false;
        var b = $('v113fOptBtn');
        if (b) { b.disabled = false; b.innerHTML = icon('gauge', 20) + '一键优化延迟'; }
      });
  }
  /* 注入加速引擎面板（面板会整体重渲染，靠观察者补注入，结果保留） */
  function injectAccelPanel() {
    var panel = $('xcAccelPanel');
    if (!panel || $('v113fOptBtn')) return;
    var boost = panel.querySelector('#xcAccelBoost');
    if (!boost) return;
    var btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'v113fOptBtn'; btn.className = 'v113f-opt-btn';
    btn.disabled = optBusy;
    btn.innerHTML = icon('gauge', 20) + (optBusy ? '优化中…' : '一键优化延迟');
    btn.onclick = function () { runOptimize(btn); };
    boost.insertAdjacentElement('afterend', btn);
    var res = document.createElement('div');
    res.id = 'v113fOptResult'; res.className = 'v113f-opt-result';
    res.innerHTML = optResultHtml;
    res.style.display = optResultHtml ? '' : 'none';
    btn.insertAdjacentElement('afterend', res);
    var shop = document.createElement('button');
    shop.type = 'button'; shop.id = 'v113fAccelShop'; shop.className = 'v113f-accel-shop';
    shop.textContent = '还想更快？去性能包商店看看上传/下载加速包 ›';
    shop.onclick = function () { v113SpeedShop(); };
    res.insertAdjacentElement('afterend', shop);
  }

  /* ============================================================
   * 入口注入：发现页 /「我」页「奶蛙乐园」分组
   * ============================================================ */
  function entryRow(ic, label, sub, onclick) {
    var row = document.createElement('div');
    row.className = 'wx-entry v113f-entry';
    row.style.cursor = 'pointer';
    row.innerHTML = '<span class="wx-ico v113f-entry-ic">' + icon(ic, 19) + '</span>' + esc(label)
      + (sub ? '<span class="v113f-entry-sub">' + esc(sub) + '</span>' : '') + '<i>›</i>';
    row.onclick = onclick;
    return row;
  }
  function frogGroup(idPrefix) {
    var frag = document.createDocumentFragment();
    var label = document.createElement('div');
    label.className = 'wx-glabel'; label.id = idPrefix + 'Label';
    label.textContent = '奶蛙乐园';
    var group = document.createElement('div');
    group.className = 'wx-group'; group.id = idPrefix + 'Group';
    group.appendChild(entryRow('wheel', '奶蛙大转盘', '股权 · 彩票券 · SVIP · 金币', function () { v113Wheel(); }));
    group.appendChild(entryRow('spark', '中奖仓库', '中奖奖品领取 · 兑换码 · 点这里进', function () { openWarehouse(); }));
    group.appendChild(entryRow('bolt', '性能包商店', '上传 / 下载加速包', function () { v113SpeedShop(); }));
    group.appendChild(entryRow('spark', '奶蛙主题', '黄黄大肚蛙陪你聊天', function () {
      if (window.switchNav) window.switchNav('mascot');
    }));
    frag.appendChild(label); frag.appendChild(group);
    return frag;
  }

  /* ================= (v1.14.2) 中奖仓库 ================= */
  var warehousePage = null;
  function whStatusTag(st) {
    var map = { unclaimed: ['未领取', '#B8860B'], claimed: ['已领取', '#1e9e4a'], used: ['已使用', '#6e6e73'], expired: ['已过期', '#ff3b30'] };
    var m = map[st] || [st, '#6e6e73'];
    return '<span class="v113f-wh-tag" style="color:' + m[1] + ';border-color:' + m[1] + '">' + m[0] + '</span>';
  }
  function whAmountText(it) {
    if (it.reward_type === 'coins') return '¥' + (it.amount / 100).toFixed(2).replace(/\.00$/, '');
    if (it.reward_type === 'points') return it.amount + ' 点券';
    if (it.reward_type === 'growth') return '+' + it.amount + ' 成长值';
    if (it.reward_type === 'svip_days') return 'SVIP ' + it.amount + ' 天';
    if (it.reward_type === 'vip_days') return 'VIP ' + it.amount + ' 天';
    return '×' + (it.quantity || 1);
  }
  /* v1.23.32 领取到账灵动岛：金额必须明示（旧 toast 无金额被分类成无金额到账提醒） */
  function showClaimIsland1262(type, amount, label) {
    var amtText = whAmountText({ reward_type: type, amount: Number(amount || 0), quantity: 1 });
    var isCoins = type === 'coins';
    var sub = isCoins ? ('到账 ' + amtText + ' · 已存入钱包余额') : ((label || '奖励') + ' ' + amtText + ' · 已到账');
    if (window.xcIsland) {
      window.xcIsland({ kind: 'income', title: '到账提醒', sub: sub,
        amount_cents: isCoins ? Number(amount || 0) : null,
        amount: isCoins ? undefined : amtText,
        detail: '领取成功：' + sub + '。中奖仓库在发现页 / 我的页 / 抽奖页。', duration: 5200, priority: 1 });
    } else toast2('领取成功：' + sub);
  }
  function openWarehouse() {
    if (!token()) { toast2('先登录小聊，再看奖品仓库'); return; }
    if (warehousePage) warehousePage.remove();
    var page = document.createElement('div');
    page.className = 'v113f-page'; page.id = 'v113fWarehousePage';
    warehousePage = page;
    page.innerHTML = '<div class="v113f-wrap">'
      + '<div class="v113f-top"><button type="button" class="v113f-back v113f-back1262" id="v113fWhBack" aria-label="返回">‹ 返回</button>'
      + '<div class="v113f-title">中奖仓库</div>' + frogSoundToggleHtml()
      + '<button type="button" class="v113f-close1262" id="v113fWhClose" aria-label="关闭中奖仓库">✕ 关闭</button></div>'
      + '<div class="v113f-sub">转盘中奖的奖品都在这里。点「领取」直接到账，或点「立即使用」生成兑换码。以后找这里：发现页 / 我的页 / 抽奖页的「中奖仓库」。</div>'
      + '<div class="v113f-card v113f-wh-hero"><span class="v113f-hero-pic">' + frogSvg('laugh', 72) + '</span>'
      + '<span style="flex:1;min-width:0"><b>奶蛙帮你守着奖品</b><span>未领取的奖品 90 天内有效，别忘了领。</span></span></div>'
      + '<div class="v113f-card"><h4>兑换码兑换</h4>'
      + '<div class="v113f-wh-redeem"><input id="v113fRedeemInput" type="text" placeholder="输入兑换码，如 XC-XXXX-XXXX-XXXX" autocomplete="off">'
      + '<button type="button" class="v113f-btn" id="v113fRedeemBtn">兑换</button></div>'
      + '<div class="v113f-note">兑换码由后台发放或奖品「立即使用」生成，核销后奖励直接到账，不能重复使用。</div></div>'
      + '<div id="v113fWhList"><div class="v113f-card">正在加载仓库…</div></div>'
      + '</div>';
    document.body.appendChild(page);
    bindFrogSoundToggle(page);
    page.querySelector('#v113fWhBack').onclick = function () { page.remove(); warehousePage = null; };
    page.querySelector('#v113fWhClose').onclick = function () { page.remove(); warehousePage = null; };
    page.querySelector('#v113fRedeemBtn').onclick = function () {
      var code = page.querySelector('#v113fRedeemInput').value.trim();
      if (!code) { toast2('先输入兑换码'); return; }
      apiCall('/api/warehouse/redeem', { method: 'POST', body: { code: code } }).then(function (d) {
        var r = unwrap(d);
        showClaimIsland1262(r.reward_type, r.amount, r.label);
        frogPlayOriginal(4);
        loadWarehouse();
      }).catch(function (e) { toast2(errText(e)); });
    };
    loadWarehouse();
    return page;
  }
  function loadWarehouse() {
    var box = $('v113fWhList'); if (!box) return;
    apiCall('/api/warehouse/list').then(function (d) {
      var r = unwrap(d);
      var list = r.list || [];
      if (!list.length) {
        box.innerHTML = '<div class="v113f-card v113f-wh-empty">' + frogSvg('cute', 96)
          + '<p>仓库空空的，去奶蛙大转盘试试手气吧。</p>'
          + '<button type="button" class="v113f-btn" id="v113fWhGoWheel">去抽奖</button></div>';
        var b = $('v113fWhGoWheel');
        if (b) b.onclick = function () { if (warehousePage) warehousePage.remove(); warehousePage = null; v113Wheel(); };
        return;
      }
      box.innerHTML = list.map(function (it) {
        var when = it.created_at ? new Date(it.created_at).toLocaleString('zh-CN', { hour12: false }) : '';
        var acts = '';
        if (it.status === 'unclaimed') {
          acts = '<button type="button" class="v113f-btn small" data-wh-claim="' + it.id + '" data-wh-type="' + esc(it.reward_type) + '" data-wh-amount="' + Number(it.amount || 0) + '" data-wh-label="' + esc(it.label) + '">领取</button>'
            + '<button type="button" class="v113f-btn small ghost" data-wh-use="' + it.id + '">立即使用</button>';
        }
        return '<div class="v113f-card v113f-wh-item"><span class="v113f-wh-pic">' + frogSvg(it.status === 'unclaimed' ? 'laugh' : 'stand', 52) + '</span>'
          + '<span class="v113f-wh-main"><b>' + esc(it.label) + '</b> ' + whStatusTag(it.status)
          + '<span class="v113f-wh-meta">' + esc(whAmountText(it)) + ' · 中奖 ' + esc(when)
          + (it.expires_at && it.status === 'unclaimed' ? ' · 有效期至 ' + esc(new Date(it.expires_at).toLocaleDateString('zh-CN')) : '') + '</span></span>'
          + '<span class="v113f-wh-acts">' + acts + '</span></div>';
      }).join('');
      box.querySelectorAll('[data-wh-claim]').forEach(function (b) {
        b.onclick = function () {
          b.disabled = true;
          apiCall('/api/warehouse/' + b.getAttribute('data-wh-claim') + '/claim', { method: 'POST', body: {} })
            .then(function (d) { var r = unwrap(d) || {}; var gi = r.item || {}; showClaimIsland1262(gi.reward_type || b.getAttribute('data-wh-type'), gi.amount != null ? gi.amount : Number(b.getAttribute('data-wh-amount') || 0), gi.label || b.getAttribute('data-wh-label')); frogPlayOriginal(4); loadWarehouse(); })
            .catch(function (e) { b.disabled = false; toast2(errText(e)); });
        };
      });
      box.querySelectorAll('[data-wh-use]').forEach(function (b) {
        b.onclick = function () {
          b.disabled = true;
          apiCall('/api/warehouse/' + b.getAttribute('data-wh-use') + '/use', { method: 'POST', body: {} })
            .then(function (d) {
              var r = unwrap(d);
              showRedeemCode(r.code);
              loadWarehouse();
            }).catch(function (e) { b.disabled = false; toast2(errText(e)); });
        };
      });
    }).catch(function (e) {
      box.innerHTML = '<div class="v113f-card">仓库加载失败：' + esc(errText(e)) + '</div>';
    });
  }
  function showRedeemCode(code) {
    var mask = document.createElement('div');
    mask.className = 'v113f-code-mask';
    mask.innerHTML = '<div class="v113f-code-card">' + frogSvg('laugh', 84)
      + '<h3>你的兑换码</h3><div class="v113f-code-text">' + esc(code) + '</div>'
      + '<p>复制后在仓库顶部「兑换码兑换」输入即可到账，也可把码留着以后用（有效期内）。</p>'
      + '<div class="v113f-code-acts"><button type="button" class="v113f-btn" data-code-copy>复制兑换码</button>'
      + '<button type="button" class="v113f-btn ghost" data-code-close>关闭</button></div></div>';
    document.body.appendChild(mask);
    mask.querySelector('[data-code-close]').onclick = function () { mask.remove(); };
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.remove(); });
    mask.querySelector('[data-code-copy]').onclick = function () {
      var done = function () { toast2('兑换码已复制'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done).catch(done);
      else {
        var ta = document.createElement('textarea'); ta.value = code; document.body.appendChild(ta);
        ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove(); done();
      }
    };
    frogPlayOriginal(4);
  }
  window.openWarehouse1142 = openWarehouse;

  function injectEntries() {
    var disc = $('pageWxdiscover');
    if (disc && !$('v113fDiscGroup')) {
      var firstLabel = disc.querySelector('.wx-glabel');
      if (firstLabel) disc.insertBefore(frogGroup('v113fDisc'), firstLabel);
    }
    var me = $('pageSettings');
    if (me && !$('v113fMeGroup')) {
      var titles = me.querySelectorAll('.me-group-title37');
      var anchor = null;
      titles.forEach(function (t) { if (!anchor && t.textContent.indexOf('常用功能') >= 0) anchor = t; });
      if (anchor) {
        var label = document.createElement('div');
        label.className = 'me-group-title37'; label.id = 'v113fMeLabel';
        label.textContent = '奶蛙乐园';
        var sec = document.createElement('div');
        sec.className = 'set-section';
        var group = document.createElement('div');
        group.className = 'set-group'; group.id = 'v113fMeGroup';
        [['wheel', '奶蛙大转盘', '股权 · 彩票券 · SVIP · 金币', function () { v113Wheel(); }],
         ['spark', '中奖仓库', '中奖奖品领取 · 兑换码 · 点这里进', function () { openWarehouse(); }],
         ['bolt', '性能包商店', '上传 / 下载加速包', function () { v113SpeedShop(); }],
         ['spark', '奶蛙主题', '黄黄大肚蛙陪你聊天', function () { if (window.switchNav) window.switchNav('mascot'); }]
        ].forEach(function (it) {
          var row = document.createElement('div');
          row.className = 'wx-entry2 v113f-entry';
          row.style.cursor = 'pointer';
          row.innerHTML = '<span class="wx-ico v113f-entry-ic">' + icon(it[0], 19) + '</span>' + esc(it[1])
            + '<span class="me-set-hint">' + esc(it[2]) + '</span><span class="wx-arr">›</span>';
          row.onclick = it[3];
          group.appendChild(row);
        });
        sec.appendChild(group);
        me.insertBefore(label, anchor);
        me.insertBefore(sec, anchor);
      }
    }
  }

  /* ============================================================
   * 初始化：按账号恢复奶蛙 + 观察者补注入（防重复、节流）
   * ============================================================ */
  var curUid = uid();
  function syncAccount() {
    var u = uid();
    if (u === curUid) return;
    curUid = u;
    loadLaughSet();
    var want = frogSaved();
    if (want !== frogOn) applyFrog(want, { silent: true });
    else if (frogOn) replaceSlots();
  }
  function injectAll() {
    try { injectMascotPage(); } catch (e) {}
    try { injectEntries(); } catch (e) {}
    try { injectOldWheel(); } catch (e) {}
    try { injectAccelPanel(); } catch (e) {}
    try { watchCheckin(); } catch (e) {}
    try { watchOldWheelResult(); } catch (e) {}
    try { frogBadges(); } catch (e) {}
    try { frogDecor(); } catch (e) {}
    if (frogOn) {
      /* mascot.js 初始化/切账号可能把 dataset 写回奶喵，这里守住奶蛙 */
      if (document.documentElement.dataset.mascot !== 'naiwa') {
        document.documentElement.dataset.mascot = 'naiwa';
      }
      replaceSlots();
    }
  }
  var injectTimer = null;
  function scheduleInject() {
    if (injectTimer) return;
    injectTimer = setTimeout(function () {
      injectTimer = null;
      syncAccount();
      injectAll();
    }, 180);
  }
  function init() {
    try { loadLaughSet(); } catch (e) {}
    try { if (frogSaved()) applyFrog(true, { silent: true }); }
    catch (e) { /* (v1.17.3) 奶蛙恢复失败自愈回默认，绝不拖垮启动 */
      try { lsDel(FROG_KEY + uid()); frogOn = false; document.documentElement.dataset.mascot = 'naimiao'; } catch (x) {}
    }
    injectAll();
    if (document.body) {
      new MutationObserver(scheduleInject).observe(document.body, { childList: true, subtree: true });
    }
    setInterval(function () { if (!document.hidden) syncAccount(); }, 3000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* ---------- 全局导出 ---------- */
  window.v113Wheel = v113Wheel;
  window.v113Warehouse = openWarehouse;
  window.v113SpeedShop = v113SpeedShop;
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.v113FrogSet = function (on) { return applyFrog(!!on, { user: !!on }); };
  window.v113EggClaim = claimEgg;
  window.v113OptimizeLatency = function () { runOptimize($('v113fOptBtn')); };
  window.__v113Frog = {
    version: '1.13.0-frog',
    svg: frogSvg, poses: FROG_POSES.slice(),
    isOn: function () { return frogOn; },
    set: window.v113FrogSet,
    laugh: frogLaugh, laughSettings: function () { return { on: laughSet.on, vol: laughSet.vol }; },
    claimEgg: claimEgg, eggs: Object.keys(EGGS),
    wheel: v113Wheel, speedShop: v113SpeedShop,
    optimizeLatency: window.v113OptimizeLatency
  };
})();
