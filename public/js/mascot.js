/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* ============================================================
 * 小聊 XiaoChat 双吉祥物（原创角色，程序化 SVG 矢量绘制）
 *   奶喵 naimiao：粉白甜系蝴蝶结白猫（原创：大眼高光、ω 小猫嘴、腮红、
 *                 蝴蝶结偏左圆润双环、耳内粉、下巴微尖）
 *   蓝豆 landou ：蓝耳圆脸小猫（原创：蓝灰波浪边刘海花纹、薄荷叶、
 *                 蓝绿夏日配色、条纹尾巴、抱西瓜）
 * 版权边界：不描摹/复制任何他人 IP 形象，全部线条为本文件手写 path。
 * 安全：SVG 全部由静态常量拼装，不拼接任何用户输入；
 *       innerHTML 只注入自有 SVG 常量。id/pose/size 均走白名单与数值钳制。
 * 用法：
 *   <link rel="stylesheet" href="/css/mascot.css">
 *   <script src="/js/mascot.js"></script>   （自动 init + 填充占位）
 *   占位：<span data-mascot-slot="wave" data-mascot-size="96"></span>
 *         固定角色预览：data-mascot-id="landou"
 *   API：window.XCMascot.{get,set,svg,svgFor,mount,init,refresh,
 *                         setDecor,getDecor,config,poses,characters}
 * ============================================================ */
(function (root) {
  'use strict';

  var POSES = ['wave', 'happy', 'cute', 'sleep', 'melon', 'think', 'empty', 'loading'];
  var IDS = ['naimiao', 'landou', 'custom'];
  var CHARACTERS = {
    naimiao: { id: 'naimiao', name: '奶喵', accent: '#E87A9A', desc: '粉白蝴蝶结白猫' },
    landou: { id: 'landou', name: '蓝豆', accent: '#4E9BB5', desc: '蓝耳圆脸西瓜小猫' }
  };

  /* ---------------- 调色板（静态常量） ---------------- */
  var PAL = {
    naimiao: {
      line: '#4A3A42', fur: '#FFFFFF', earIn: '#F9C6D4',
      main: '#F28BA8', mainSoft: '#FBD3DE', dress: '#F7A8BE', dressDark: '#EE7E9E',
      blush: '#F6A5BC', nose: '#E87A9A', eye: '#3A2A32', accent: '#E87A9A',
      spark: '#F6C453', tailTip: '#F28BA8'
    },
    landou: {
      line: '#37474F', fur: '#FFFFFF', earIn: '#CFE9F2',
      main: '#6FA8C9', mainSoft: '#BFE0EE', dress: '#63B8A6', dressDark: '#4E9BB5',
      blush: '#F4A9B8', nose: '#E87A9A', eye: '#26343C', accent: '#4E9BB5',
      spark: '#F6C453', tailTip: '#6FA8C9'
    }
  };

  function validId(id) { if (id === 'custom') return customImage() ? 'custom' : 'naimiao'; return IDS.indexOf(id) >= 0 ? id : 'naimiao'; }
  /* 自定义形象：用户本地上传图（dataURL，严格白名单校验后才渲染） */
  function customImage() {
    try {
      var v = storageGet(keyFor('xc_mascot_custom_')) || '';
      return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 900000 ? v : '';
    } catch (e) { return ''; }
  }
  function setCustom(dataUrl) {
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl || '') || dataUrl.length >= 900000) return false;
    if (state.config.allowSwitch === false) return false;
    storageSet(keyFor('xc_mascot_custom_'), dataUrl);
    storageSet(keyFor('xc_mascot_'), 'custom');
    document.querySelectorAll('[data-mascot-slot]').forEach(function (el) { delete el.dataset.xcMascotRendered; });
    apply('custom', 'user');
    return true;
  }
  function clearCustom() {
    try { localStorage.removeItem(keyFor('xc_mascot_custom_')); } catch (e) {}
    if (state.current === 'custom') { storageSet(keyFor('xc_mascot_'), 'naimiao'); apply('naimiao', 'user'); }
    return true;
  }
  function validPose(p) { return POSES.indexOf(p) >= 0 ? p : 'wave'; }
  function validSize(s) {
    var n = Math.round(Number(s));
    if (!isFinite(n) || n <= 0) return 120;
    return Math.max(16, Math.min(512, n));
  }

  /* ---------------- SVG 零件（身体 + 表情 + 道具组合） ---------------- */
  function spark(x, y, r, fill) {
    var q = r * 0.28;
    return '<path class="xc-m-spark" d="M' + x + ' ' + (y - r) + ' Q' + (x + q) + ' ' + (y - q) + ' ' + (x + r) + ' ' + y +
      ' Q' + (x + q) + ' ' + (y + q) + ' ' + x + ' ' + (y + r) + ' Q' + (x - q) + ' ' + (y + q) + ' ' + (x - r) + ' ' + y +
      ' Q' + (x - q) + ' ' + (y - q) + ' ' + x + ' ' + (y - r) + ' Z" fill="' + fill + '"/>';
  }
  function heart(x, y, s, fill) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')">' +
      '<path class="xc-m-heart" d="M0 6 C-10 -4 -22 2 -12 12 L0 22 L12 12 C22 2 10 -4 0 6 Z" fill="' + fill + '"/></g>';
  }
  /* 粗描边手臂：外层描边色 + 内层毛色，端点圆头 */
  function arm(p, x1, y1, x2, y2, cls) {
    return '<g class="xc-m-arm ' + (cls || '') + '">' +
      '<path d="M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 + '" stroke="' + p.line + '" stroke-width="21" stroke-linecap="round" fill="none"/>' +
      '<path d="M' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 + '" stroke="' + p.fur + '" stroke-width="13" stroke-linecap="round" fill="none"/></g>';
  }
  function paw(p, x, y, rx, ry, rot, cls) {
    return '<g class="xc-m-paw ' + (cls || '') + '" transform="rotate(' + (rot || 0) + ' ' + x + ' ' + y + ')">' +
      '<ellipse cx="' + x + '" cy="' + y + '" rx="' + rx + '" ry="' + ry + '" fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="4.5"/>' +
      '<ellipse cx="' + x + '" cy="' + (y + 2) + '" rx="' + (rx * 0.42).toFixed(1) + '" ry="' + (ry * 0.38).toFixed(1) + '" fill="' + p.blush + '"/>' +
      '<circle cx="' + (x - rx * 0.55).toFixed(1) + '" cy="' + (y - ry * 0.45).toFixed(1) + '" r="2.6" fill="' + p.blush + '"/>' +
      '<circle cx="' + x + '" cy="' + (y - ry * 0.62).toFixed(1) + '" r="2.6" fill="' + p.blush + '"/>' +
      '<circle cx="' + (x + rx * 0.55).toFixed(1) + '" cy="' + (y - ry * 0.45).toFixed(1) + '" r="2.6" fill="' + p.blush + '"/></g>';
  }

  function ears(id, p) {
    if (id === 'naimiao') {
      /* 圆润小耳，耳内粉 */
      return '<g class="xc-m-ear xc-m-ear-l"><path d="M62 66 L50 24 Q51 13 61 17 L96 40 Q78 58 62 66 Z" fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
        '<path d="M64 54 L58 30 L82 42 Q73 51 64 54 Z" fill="' + p.earIn + '"/></g>' +
        '<g class="xc-m-ear xc-m-ear-r"><path d="M178 66 L190 24 Q189 13 179 17 L144 40 Q162 58 178 66 Z" fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
        '<path d="M176 54 L182 30 L158 42 Q167 51 176 54 Z" fill="' + p.earIn + '"/></g>';
    }
    /* 蓝豆：蓝耳朵、比例更高更窄（与奶喵及他人形象区分） */
    return '<g class="xc-m-ear xc-m-ear-l"><path d="M60 70 L42 16 Q42 6 52 10 L94 36 Q76 58 60 70 Z" fill="' + p.main + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M62 56 L53 26 L80 40 Q71 50 62 56 Z" fill="' + p.earIn + '"/></g>' +
      '<g class="xc-m-ear xc-m-ear-r"><path d="M180 70 L198 16 Q198 6 188 10 L146 36 Q164 58 180 70 Z" fill="' + p.main + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M178 56 L187 26 L160 40 Q169 50 178 56 Z" fill="' + p.earIn + '"/></g>';
  }

  function head(id, p) {
    if (id === 'naimiao') {
      /* 圆脸但下巴微尖 */
      return '<path d="M120 36 C161 36 194 65 194 104 C194 137 166 160 134 169 C125 171.5 115 171.5 106 169 C74 160 46 137 46 104 C46 65 79 36 120 36 Z" ' +
        'fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
        /* 头顶小呆毛 */
        '<path d="M112 38 Q116 26 126 30 Q120 34 121 40" fill="none" stroke="' + p.line + '" stroke-width="4" stroke-linecap="round"/>';
    }
    /* 蓝豆：更宽的圆脸 + 蓝灰波浪边刘海花纹（原创波浪边缘） */
    return '<path d="M120 34 C164 34 196 64 196 104 C196 143 162 172 120 172 C78 172 44 143 44 104 C44 64 76 34 120 34 Z" ' +
      'fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M47 94 C45 54 78 35 120 35 C162 35 195 54 193 94 C181 80 170 98 156 84 C144 72 134 92 120 80 C106 69 96 90 82 78 C68 67 58 86 47 94 Z" ' +
      'fill="' + p.main + '" stroke="' + p.line + '" stroke-width="4.5" stroke-linejoin="round"/>' +
      /* 刘海上两道浅色纹 */
      '<path d="M84 52 Q96 46 108 50" fill="none" stroke="' + p.mainSoft + '" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M132 50 Q144 46 156 52" fill="none" stroke="' + p.mainSoft + '" stroke-width="5" stroke-linecap="round"/>' +
      /* 薄荷叶小芽（原创标志） */
      '<g class="xc-m-leaf"><path d="M158 40 Q160 22 178 16 Q180 34 164 42 Q160 43 158 40 Z" fill="#7FC8A9" stroke="' + p.line + '" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M162 38 Q168 28 175 21" fill="none" stroke="#4E9B7A" stroke-width="3" stroke-linecap="round"/></g>';
  }

  function bow(p) {
    /* 奶喵蝴蝶结：偏左、圆润双环 + 圆心 + 小飘带（形状自创） */
    return '<g transform="rotate(-10 76 34)"><g class="xc-m-bow">' +
      '<path d="M70 44 L60 64 L72 60 L78 70 L82 46 Z" fill="' + p.main + '" stroke="' + p.line + '" stroke-width="4" stroke-linejoin="round"/>' +
      '<ellipse cx="54" cy="32" rx="21" ry="15" transform="rotate(-24 54 32)" fill="' + p.main + '" stroke="' + p.line + '" stroke-width="4.5"/>' +
      '<ellipse cx="98" cy="32" rx="21" ry="15" transform="rotate(24 98 32)" fill="' + p.main + '" stroke="' + p.line + '" stroke-width="4.5"/>' +
      '<ellipse cx="54" cy="32" rx="10" ry="6.5" transform="rotate(-24 54 32)" fill="' + p.mainSoft + '"/>' +
      '<ellipse cx="98" cy="32" rx="10" ry="6.5" transform="rotate(24 98 32)" fill="' + p.mainSoft + '"/>' +
      '<circle cx="76" cy="34" r="10" fill="' + p.dressDark + '" stroke="' + p.line + '" stroke-width="4.5"/>' +
      '<circle cx="72.5" cy="30.5" r="3" fill="#FFFFFF" opacity="0.85"/></g></g>';
  }

  function eyes(p, type) {
    var L = 92, R = 148, Y = 108;
    function open(cx, cy, rx, ry, sparkle) {
      return '<g class="xc-m-eye"><ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + p.eye + '"/>' +
        '<circle cx="' + (cx - rx * 0.35).toFixed(1) + '" cy="' + (cy - ry * 0.38).toFixed(1) + '" r="' + (rx * 0.42).toFixed(1) + '" fill="#FFFFFF"/>' +
        '<circle cx="' + (cx + rx * 0.38).toFixed(1) + '" cy="' + (cy + ry * 0.42).toFixed(1) + '" r="' + (rx * 0.24).toFixed(1) + '" fill="#FFFFFF" opacity="0.9"/>' +
        (sparkle ? spark(cx + rx * 0.2, cy - ry * 0.1, 4.5, '#FFE9A8') : '') + '</g>';
    }
    function arc(cx, up) {
      var d = up
        ? 'M' + (cx - 12) + ' ' + (Y + 4) + ' Q' + cx + ' ' + (Y - 14) + ' ' + (cx + 12) + ' ' + (Y + 4)
        : 'M' + (cx - 12) + ' ' + (Y - 4) + ' Q' + cx + ' ' + (Y + 10) + ' ' + (cx + 12) + ' ' + (Y - 4);
      return '<path class="xc-m-eye" d="' + d + '" fill="none" stroke="' + p.eye + '" stroke-width="6" stroke-linecap="round"/>';
    }
    switch (type) {
      case 'happy': return arc(L, true) + arc(R, true);
      case 'cute': return open(L, Y, 9.5, 13.5, true) + open(R, Y, 9.5, 13.5, true);
      case 'sleep': return arc(L, false) + arc(R, false);
      case 'blink': return arc(L, false) + arc(R, false);
      case 'side': return open(L + 5, Y, 7.5, 11.5) + open(R + 5, Y, 7.5, 11.5);
      case 'down': return open(L, Y + 5, 7.5, 11) + open(R, Y + 5, 7.5, 11);
      case 'worried':
        return '<path d="M79 93 Q92 85 105 92" fill="none" stroke="' + p.line + '" stroke-width="4.5" stroke-linecap="round"/>' +
          '<path d="M135 92 Q148 85 161 93" fill="none" stroke="' + p.line + '" stroke-width="4.5" stroke-linecap="round"/>' +
          open(L, Y + 2, 6.5, 10) + open(R, Y + 2, 6.5, 10);
      default: return open(L, Y, 7.5, 11.5) + open(R, Y, 7.5, 11.5);
    }
  }

  function mouth(p, type) {
    var nose = '<ellipse cx="120" cy="121" rx="5.5" ry="4" fill="' + p.nose + '"/>';
    switch (type) {
      case 'open': /* 张口笑，露小舌头 */
        return nose + '<path d="M106 128 Q120 146 134 128 Q120 134 106 128 Z" fill="#8A4A56" stroke="' + p.line + '" stroke-width="4" stroke-linejoin="round"/>' +
          '<path d="M112 137 Q120 132 128 137 Q120 143 112 137 Z" fill="#F49AB4"/>';
      case 'bite': /* 吃西瓜张口 */
        return nose + '<ellipse cx="120" cy="136" rx="11" ry="9" fill="#8A4A56" stroke="' + p.line + '" stroke-width="4"/>' +
          '<ellipse cx="120" cy="140" rx="6.5" ry="4" fill="#F49AB4"/>';
      case 'tiny':
        return nose + '<ellipse cx="120" cy="133" rx="4.5" ry="5.5" fill="none" stroke="' + p.line + '" stroke-width="3.5"/>';
      case 'flat':
        return nose + '<path d="M110 134 Q115 130 120 134 Q125 138 130 134" fill="none" stroke="' + p.line + '" stroke-width="4" stroke-linecap="round"/>';
      default: /* ω 小猫嘴 */
        return nose + '<path d="M104 129 Q112 138 120 130 Q128 138 136 129" fill="none" stroke="' + p.line + '" stroke-width="4.5" stroke-linecap="round"/>';
    }
  }

  function face(id, p, expr) {
    var blushRx = expr.blush ? 16 : 13;
    return '<ellipse cx="68" cy="129" rx="' + blushRx + '" ry="7.5" fill="' + p.blush + '" opacity="0.65"/>' +
      '<ellipse cx="172" cy="129" rx="' + blushRx + '" ry="7.5" fill="' + p.blush + '" opacity="0.65"/>' +
      /* 短胡须 */
      '<g stroke="' + p.line + '" stroke-width="3.2" stroke-linecap="round" opacity="0.55">' +
      '<path d="M52 118 L34 114"/><path d="M53 130 L36 132"/>' +
      '<path d="M188 118 L206 114"/><path d="M187 130 L204 132"/></g>' +
      eyes(p, expr.eyes) + mouth(p, expr.mouth);
  }

  function body(id, p) {
    var feet = '<ellipse cx="93" cy="217" rx="17" ry="8.5" fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="4.5"/>' +
      '<ellipse cx="147" cy="217" rx="17" ry="8.5" fill="' + p.fur + '" stroke="' + p.line + '" stroke-width="4.5"/>';
    if (id === 'naimiao') {
      /* 粉色小裙 + 白围兜 + 领结 */
      return feet +
        '<path d="M90 162 Q120 152 150 162 L166 206 Q120 220 74 206 Z" fill="' + p.dress + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
        '<path d="M98 168 Q120 160 142 168 L148 202 Q120 211 92 202 Z" fill="#FFFFFF" opacity="0.92"/>' +
        '<path d="M74 206 Q86 198 98 206 Q110 198 120 206 Q132 198 144 206 Q156 198 166 206" fill="none" stroke="' + p.dressDark + '" stroke-width="4" stroke-linecap="round"/>' +
        heart(120, 178, 0.55, p.main);
    }
    /* 蓝豆：蓝绿夏日背带裤 + 白肚皮 + 西瓜徽章 */
    return feet +
      '<path d="M88 160 Q120 150 152 160 L160 208 Q120 220 80 208 Z" fill="' + p.dress + '" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M96 158 L104 176 M144 158 L136 176" stroke="' + p.dressDark + '" stroke-width="9" stroke-linecap="round"/>' +
      '<ellipse cx="120" cy="192" rx="25" ry="19" fill="#FFFFFF" opacity="0.95"/>' +
      '<path d="M108 188 A12 12 0 0 0 132 188 Z" fill="#F2707E" stroke="#3E9B6B" stroke-width="3.5"/>' +
      '<circle cx="116" cy="193" r="1.8" fill="#37474F"/><circle cx="124" cy="195" r="1.8" fill="#37474F"/>';
  }

  function tail(id, p) {
    if (id === 'naimiao') {
      return '<path d="M162 200 Q204 196 202 162" fill="none" stroke="' + p.line + '" stroke-width="19" stroke-linecap="round"/>' +
        '<path d="M162 200 Q204 196 202 162" fill="none" stroke="' + p.fur + '" stroke-width="11" stroke-linecap="round"/>' +
        '<circle cx="202" cy="160" r="9" fill="' + p.tailTip + '" stroke="' + p.line + '" stroke-width="4"/>';
    }
    /* 蓝豆条纹尾巴 */
    return '<path d="M160 202 Q206 200 206 158" fill="none" stroke="' + p.line + '" stroke-width="19" stroke-linecap="round"/>' +
      '<path d="M160 202 Q206 200 206 158" fill="none" stroke="' + p.fur + '" stroke-width="11" stroke-linecap="round"/>' +
      '<path d="M196 178 Q204 176 206 168 M186 194 Q196 192 201 186" fill="none" stroke="' + p.main + '" stroke-width="7" stroke-linecap="round"/>' +
      '<circle cx="206" cy="156" r="9" fill="' + p.tailTip + '" stroke="' + p.line + '" stroke-width="4"/>';
  }

  function melonSlice(p) {
    return '<g class="xc-m-melon">' +
      '<path d="M58 162 A62 62 0 0 0 182 162 Z" fill="#3E9B6B" stroke="' + p.line + '" stroke-width="5" stroke-linejoin="round"/>' +
      '<path d="M66 162 A54 54 0 0 0 174 162 Z" fill="#EAF6EC"/>' +
      '<path d="M73 162 A47 47 0 0 0 167 162 Z" fill="#F2707E"/>' +
      '<g fill="#37474F"><ellipse cx="96" cy="182" rx="3" ry="4.5"/><ellipse cx="120" cy="192" rx="3" ry="4.5"/>' +
      '<ellipse cx="144" cy="182" rx="3" ry="4.5"/><ellipse cx="108" cy="172" rx="2.6" ry="4"/><ellipse cx="133" cy="172" rx="2.6" ry="4"/></g>' +
      /* 咬一口的缺口（与背景无关的白色圆，靠描边区分） */
      '<circle cx="90" cy="161" r="10" fill="#FFFFFF" stroke="' + p.line + '" stroke-width="4"/></g>';
  }

  function bubbleProp(p) {
    return '<g class="xc-m-bubble">' +
      '<path d="M96 214 L88 230 L112 216 Z" fill="#FFFFFF" stroke="' + p.line + '" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<rect x="74" y="164" width="92" height="54" rx="19" fill="#FFFFFF" stroke="' + p.line + '" stroke-width="5"/>' +
      '<circle cx="100" cy="191" r="6" fill="' + p.accent + '"/>' +
      '<circle cx="120" cy="191" r="6" fill="' + p.accent + '" opacity="0.65"/>' +
      '<circle cx="140" cy="191" r="6" fill="' + p.accent + '" opacity="0.35"/></g>';
  }

  /* 姿态表：表情 + 头倾斜 + 手臂/道具拼装方式 */
  var POSE_DEF = {
    wave:    { eyes: 'open',    mouth: 'omega', tilt: 0 },
    happy:   { eyes: 'happy',   mouth: 'open',  tilt: 0 },
    cute:    { eyes: 'cute',    mouth: 'omega', tilt: -5, blush: 1 },
    sleep:   { eyes: 'sleep',   mouth: 'tiny',  tilt: 4 },
    melon:   { eyes: 'down',    mouth: 'bite',  tilt: 0 },
    think:   { eyes: 'side',    mouth: 'flat',  tilt: 5 },
    empty:   { eyes: 'worried', mouth: 'flat',  tilt: -3 },
    loading: { eyes: 'blink',   mouth: 'omega', tilt: 0 }
  };

  function armsAndProps(id, p, pose) {
    switch (pose) {
      case 'wave':
        return arm(p, 152, 178, 192, 132, 'xc-m-arm-wave') + paw(p, 197, 124, 14, 16, 18, 'xc-m-arm-wave') +
          arm(p, 88, 178, 66, 200) + paw(p, 62, 204, 12, 10, -20) +
          '<g fill="none" stroke="' + p.accent + '" stroke-width="4.5" stroke-linecap="round" class="xc-m-wave-lines">' +
          '<path d="M206 96 Q216 110 212 126"/><path d="M218 88 Q234 108 228 132"/></g>';
      case 'happy':
        return arm(p, 90, 176, 56, 138, 'xc-m-arm-up') + paw(p, 52, 130, 13, 15, -18) +
          arm(p, 150, 176, 184, 138, 'xc-m-arm-up') + paw(p, 188, 130, 13, 15, 18) +
          spark(34, 84, 11, p.spark) + spark(208, 78, 13, p.spark) + spark(196, 116, 8, p.accent);
      case 'cute':
        return paw(p, 66, 142, 15, 13, -16) + paw(p, 174, 142, 15, 13, 16) +
          heart(36, 66, 0.8, p.main) + heart(192, 58, 0.65, p.main) + spark(206, 104, 9, p.spark);
      case 'sleep':
        return arm(p, 90, 182, 108, 202) + arm(p, 150, 182, 132, 202) +
          paw(p, 112, 205, 12, 9, 10) + paw(p, 128, 205, 12, 9, -10) +
          '<g class="xc-m-zzz" fill="' + p.accent + '" font-family="ui-rounded, system-ui, sans-serif" font-weight="800">' +
          '<text x="188" y="66" font-size="30">Z</text><text x="208" y="44" font-size="21" opacity="0.7">Z</text>' +
          '<text x="222" y="28" font-size="15" opacity="0.45">Z</text></g>';
      case 'melon':
        return melonSlice(p) + paw(p, 62, 176, 13, 11, -24) + paw(p, 178, 176, 13, 11, 24) +
          spark(36, 120, 9, '#7FC8A9') + spark(206, 112, 10, p.spark);
      case 'think':
        return arm(p, 88, 178, 68, 200) + paw(p, 64, 204, 12, 10, -20) +
          arm(p, 150, 180, 146, 152) + paw(p, 146, 146, 12, 11, 12) +
          '<g class="xc-m-think-bubble"><circle cx="204" cy="52" r="21" fill="#FFFFFF" stroke="' + p.line + '" stroke-width="4.5"/>' +
          '<circle cx="186" cy="76" r="6" fill="#FFFFFF" stroke="' + p.line + '" stroke-width="3.5"/>' +
          '<text x="204" y="63" text-anchor="middle" font-size="30" font-weight="800" fill="' + p.accent + '" font-family="ui-rounded, system-ui, sans-serif">?</text></g>';
      case 'empty':
        return bubbleProp(p) + paw(p, 70, 196, 12, 10, -18) + paw(p, 170, 196, 12, 10, 18);
      case 'loading':
        return arm(p, 88, 178, 68, 200) + paw(p, 64, 204, 12, 10, -20) +
          arm(p, 152, 178, 172, 200) + paw(p, 176, 204, 12, 10, 20) +
          '<g class="xc-m-load-dots"><circle class="xc-m-dot xc-m-dot-1" cx="96" cy="20" r="6" fill="' + p.accent + '"/>' +
          '<circle class="xc-m-dot xc-m-dot-2" cx="120" cy="14" r="6" fill="' + p.accent + '"/>' +
          '<circle class="xc-m-dot xc-m-dot-3" cx="144" cy="20" r="6" fill="' + p.accent + '"/></g>';
      default: return '';
    }
  }

  /**
   * svgFor(id, pose, size, opts?)
   * opts.headOnly 仅头部（图标源图）；opts.icon 方形圆角底（App 图标）
   */
  function svgFor(id, pose, size, opts) {
    id = validId(id); pose = validPose(pose); size = validSize(size);
    if (id === 'custom') {
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="' + size + '" height="' + size + '" role="img" aria-label="自定义吉祥物">'
        + '<defs><clipPath id="xcCustomClip"><rect x="8" y="8" width="224" height="224" rx="56"/></clipPath></defs>'
        + '<image href="' + customImage() + '" x="8" y="8" width="224" height="224" preserveAspectRatio="xMidYMid slice" clip-path="url(#xcCustomClip)"/></svg>';
    }
    opts = opts || {};
    var p = PAL[id], def = POSE_DEF[pose];
    var headG = '<g transform="rotate(' + def.tilt + ' 120 112)">' +
      ears(id, p) + head(id, p) + (id === 'naimiao' ? bow(p) : '') + face(id, p, def) + '</g>';
    var inner;
    if (opts.icon) {
      var bg = id === 'naimiao' ? '#FFF0F5' : '#E4F3F6';
      inner = '<rect x="4" y="4" width="232" height="232" rx="52" fill="' + bg + '"/>' +
        '<circle cx="196" cy="44" r="26" fill="' + p.mainSoft + '" opacity="0.8"/>' +
        '<circle cx="38" cy="202" r="20" fill="' + p.mainSoft + '" opacity="0.7"/>' +
        spark(202, 188, 11, p.spark) + spark(36, 52, 9, p.accent) +
        /* 头部放大居中，四周留安全边距 */
        '<g transform="translate(-16 14) scale(1.13)">' + headG + '</g>';
    } else if (opts.headOnly) {
      inner = '<g transform="translate(-16 14) scale(1.13)">' + headG + '</g>';
    } else {
      inner = '<g class="xc-m-float">' + tail(id, p) + body(id, p) + headG +
        armsAndProps(id, p, pose) + '</g>';
    }
    return '<svg class="xc-mascot-svg xc-mascot-' + id + ' xc-mascot-pose-' + pose + '" ' +
      'width="' + size + '" height="' + size + '" viewBox="0 0 240 240" role="img" ' +
      'aria-label="' + CHARACTERS[id].name + '" xmlns="http://www.w3.org/2000/svg">' + inner + '</svg>';
  }

  /* ---------------- 状态 / 存储 / 配置 ---------------- */
  var state = {
    current: 'naimiao',
    config: { defaultMascot: 'naimiao', allowSwitch: true, decorEnabled: true },
    decorUser: null, /* null=跟随后台，true/false=用户自选 */
    uid: 'guest',
    inited: false,
    initPromise: null
  };

  function storageGet(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } }
  function storageSet(k, v) { try { root.localStorage.setItem(k, v); } catch (e) {} }

  /* 当前用户 id：优先全局 me（app.js 的 let me / window.me），
     其次 JWT 载荷，最后 xc_accounts 中与当前令牌匹配的账号；都没有则 guest */
  function currentUid() {
    try {
      var gMe = root.me || null;
      /* app.js 用 let me 声明（词法全局，不在 window 上）；未声明/TDZ 时抛错走兜底，
         登录后由 watchAuth 轮询重新读取 */
      if (!gMe) { try { gMe = me; } catch (e) { gMe = null; } }
      if (gMe && gMe.id != null) return String(gMe.id);
    } catch (e) {}
    try {
      var tk = storageGet('xc_token') || '';
      if (tk) {
        var parts = tk.split('.');
        if (parts.length >= 2) {
          var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
          while (b64.length % 4) b64 += '=';
          var payload = JSON.parse(decodeURIComponent(escape(root.atob(b64))));
          var pid = payload.id != null ? payload.id : (payload.userId != null ? payload.userId :
            (payload.uid != null ? payload.uid : payload.sub));
          if (pid != null) return String(pid);
        }
        var list = JSON.parse(storageGet('xc_accounts') || '[]');
        if (Array.isArray(list)) {
          for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].token === tk && list[i].id != null) return String(list[i].id);
          }
        }
      }
    } catch (e) {}
    return 'guest';
  }
  function keyFor(prefix) {
    var uid = String(state.uid || 'guest').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'guest';
    return prefix + uid;
  }
  function savedChoice() {
    var v = storageGet(keyFor('xc_mascot_'));
    return IDS.indexOf(v) >= 0 ? v : null;
  }
  function savedDecor() {
    var v = storageGet(keyFor('xc_mascot_decor_'));
    return v === '1' ? true : (v === '0' ? false : null);
  }

  function applyDecor() {
    if (typeof document === 'undefined') return;
    var on = state.config.decorEnabled !== false && state.decorUser !== false;
    document.documentElement.dataset.mascotDecor = on ? 'on' : 'off';
  }

  function refreshSlots() {
    if (typeof document === 'undefined') return;
    var slots = document.querySelectorAll('[data-mascot-slot]');
    for (var i = 0; i < slots.length; i++) fillSlot(slots[i]);
  }
  function fillSlot(el) {
    var pose = validPose(el.getAttribute('data-mascot-slot') || 'wave');
    var fixed = el.getAttribute('data-mascot-id');
    var id = IDS.indexOf(fixed) >= 0 ? fixed : state.current;
    var size = validSize(el.getAttribute('data-mascot-size') || el.getAttribute('data-size') || 96);
    var stamp = id + ':' + pose + ':' + size;
    if (el.dataset.xcMascotRendered === stamp) return;
    el.dataset.xcMascotRendered = stamp;
    el.classList.add('xc-mascot-slot');
    el.innerHTML = svgFor(id, pose, size); /* 仅自有 SVG 常量 */
  }

  function apply(id, source) {
    var prev = state.current;
    state.current = validId(id);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.mascot = state.current;
      refreshSlots();
      if (prev !== state.current && typeof root.CustomEvent === 'function') {
        document.dispatchEvent(new root.CustomEvent('xc-mascot-change', {
          detail: { id: state.current, previous: prev, source: source || 'set' }
        }));
      }
    }
    return state.current;
  }

  /* ---------------- 对外 API ---------------- */
  function get() { return state.current; }

  function set(id, opts) {
    var force = opts === true || (opts && opts.force === true);
    if (IDS.indexOf(id) < 0) return false;
    if (state.config.allowSwitch === false && !force) return false;
    storageSet(keyFor('xc_mascot_'), id);
    apply(id, force ? 'force' : 'user');
    return true;
  }

  function svg(pose, size, opts) { return svgFor(state.current, pose, size, opts); }

  function mount(el, pose, size) {
    if (typeof document === 'undefined') return null;
    var node = typeof el === 'string' ? document.querySelector(el) : el;
    if (!node) return null;
    var fixed = node.getAttribute && node.getAttribute('data-mascot-id');
    var id = IDS.indexOf(fixed) >= 0 ? fixed : state.current;
    node.classList.add('xc-mascot-slot');
    node.innerHTML = svgFor(id, pose || 'wave', size || 96); /* 仅自有 SVG 常量 */
    if (node.dataset) node.dataset.xcMascotRendered = id + ':' + validPose(pose || 'wave') + ':' + validSize(size || 96);
    return node;
  }

  function setDecor(on) {
    state.decorUser = !!on;
    storageSet(keyFor('xc_mascot_decor_'), on ? '1' : '0');
    applyDecor();
    return getDecor();
  }
  function getDecor() {
    return state.config.decorEnabled !== false && state.decorUser !== false;
  }
  function config() {
    return {
      defaultMascot: state.config.defaultMascot,
      allowSwitch: state.config.allowSwitch,
      decorEnabled: state.config.decorEnabled,
      current: state.current
    };
  }

  function normalizeConfig(d) {
    if (!d || typeof d !== 'object') return;
    var c = d.config && typeof d.config === 'object' ? d.config : (d.data && typeof d.data === 'object' ? d.data : d);
    if (IDS.indexOf(c.defaultMascot) >= 0) state.config.defaultMascot = c.defaultMascot;
    if (typeof c.allowSwitch === 'boolean') state.config.allowSwitch = c.allowSwitch;
    if (typeof c.decorEnabled === 'boolean') state.config.decorEnabled = c.decorEnabled;
  }

  function resolveAndApply(source) {
    state.uid = currentUid();
    state.decorUser = savedDecor();
    var choice = state.config.allowSwitch === false
      ? state.config.defaultMascot
      : (savedChoice() || state.config.defaultMascot);
    applyDecor();
    apply(choice, source || 'init');
  }

  function fetchConfig() {
    if (typeof root.fetch !== 'function') return Promise.resolve(null);
    var headers = {};
    var tk = storageGet('xc_token') || storageGet('xc_admin_token') || '';
    if (tk) headers.Authorization = 'Bearer ' + tk;
    var ctrl = typeof root.AbortController === 'function' ? new root.AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 4000) : null;
    return root.fetch('/api/mascot/config', {
      headers: headers, credentials: 'same-origin',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) return null; /* 接口未上线/失败：默认 naimiao 且允许切换 */
      return r.json().catch(function () { return null; });
    }).catch(function () {
      if (timer) clearTimeout(timer);
      return null;
    });
  }

  /* 监听新增占位元素（rAF 节流，避免性能问题与自触发循环） */
  var observer = null, rafPending = false;
  function watchSlots() {
    if (observer || typeof document === 'undefined' || typeof root.MutationObserver !== 'function') return;
    observer = new root.MutationObserver(function (mutations) {
      var need = false;
      for (var i = 0; i < mutations.length && !need; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if (n.hasAttribute && n.hasAttribute('data-mascot-slot')) { need = true; break; }
          if (n.querySelector && n.querySelector('[data-mascot-slot]')) { need = true; break; }
        }
      }
      if (!need || rafPending) return;
      rafPending = true;
      var raf = root.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () { rafPending = false; refreshSlots(); });
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  /* 登录/切换账号后按新账号隔离键重新读取选择 */
  var uidTimer = null;
  function watchAuth() {
    if (typeof document === 'undefined' || uidTimer) return;
    function check() {
      var uid = currentUid();
      if (uid !== state.uid) resolveAndApply('auth-change');
    }
    root.addEventListener('storage', function (e) {
      if (!e || ['xc_token', 'xc_accounts'].indexOf(e.key) >= 0) check();
    });
    ['xc-auth-change', 'xc-login', 'xc-logout'].forEach(function (name) {
      document.addEventListener(name, function () { setTimeout(check, 0); });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
    uidTimer = setInterval(function () { if (!document.hidden) check(); }, 2000); /* me 是 let 全局、无事件，轻量轮询兜底；回前台另有 visibilitychange 即检 */
  }

  function init() {
    if (state.initPromise) return state.initPromise;
    state.inited = true;
    /* 先用本地选择即时渲染，避免等接口时占位空白/闪烁 */
    resolveAndApply('init-local');
    watchSlots();
    watchAuth();
    state.initPromise = fetchConfig().then(function (d) {
      normalizeConfig(d);
      resolveAndApply('init-config');
      return config();
    });
    return state.initPromise;
  }

  root.XCMascot = {
    get: get, set: set, svg: svg, svgFor: svgFor, mount: mount,
    init: init, refresh: refreshSlots,
    setDecor: setDecor, getDecor: getDecor, config: config,
    poses: POSES.slice(), characters: CHARACTERS,
    setCustom: setCustom, clearCustom: clearCustom, hasCustom: function () { return !!customImage(); }
  };

  /* 自动启动（协调者也可显式调用 init()，重复调用幂等） */
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { init(); });
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
