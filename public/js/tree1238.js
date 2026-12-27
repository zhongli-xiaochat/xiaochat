/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.10 圣诞树生成图界面：生成图裁切资产作雪景树主体+14款挂件图标，图内元素全部可点真功能；v1.23.9 定时锁/回挂/音乐音效震动/荣耀墙/热门文案/跨年墙/海报。
   参考流行玩法布局，挂件全部原创 SVG；网页版与 APK 同源；/tree/<code> 未登录可挂祝福。 */
(function () {
'use strict';
if (window.__xcTree1240) return; window.__xcTree1240 = true;
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function tok() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
/* 游客标识：服务端 is_guest（未登录留言）恒显「游客」徽标，防冒充站长/管理员；
   旧数据无字段时按 from_user_id/user_id=0 兜底判定。 */
function isGuestMsg(m) { return !!(m && (m.is_guest || m.guest || m.sender_badge === '游客' || m.from_user_id === 0 || m.user_id === 0)); }
function guestBadge(m) { return isGuestMsg(m) ? '<span class="xt-guest-badge">游客</span>' : ''; }
function deviceId() {
  try {
    var d = localStorage.getItem('xc_device_id') || localStorage.getItem('xc_tree_device');
    if (!d) { d = 'dev-' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('xc_tree_device', d); }
    return d;
  } catch (e) { return ''; }
}
var prefs = { sfx: true, music: true, vibrate: true, snow: true, track: 'jingle', customUrl: '', customName: '' }; var serverMusic=null, customAudio=null;
try { Object.assign(prefs, JSON.parse(localStorage.getItem('xc_tree_prefs') || '{}')); } catch (e) {}
function savePrefs() { try { localStorage.setItem('xc_tree_prefs', JSON.stringify(prefs)); } catch (e) {} }
function toast(t) {
  var el = document.createElement('div'); el.className = 'xt-toast'; el.textContent = t;
  document.body.appendChild(el);
  requestAnimationFrame(function () { el.classList.add('show'); });
  setTimeout(function () { el.classList.remove('show'); setTimeout(function () { el.remove(); }, 300); }, 2300);
}
function req(path, opt) {
  opt = opt || {};
  return fetch('/api/tree1238' + path, {
    method: opt.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok() ? { Authorization: 'Bearer ' + tok() } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok || (j.code && j.code !== 0)) { var e = new Error(j.msg || '请求失败'); e.data = j; throw e; }
      return j.data;
    });
  });
}
/* ===== 音效(WebAudio合成)/音乐/震动 ===== */
var AC = null, musicTimer = null, musicStep = 0, musicPlaying = false;
function ac() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
  if (AC && AC.state === 'suspended') AC.resume();
  return AC;
}
function tone(f, dur, type, vol, delay) {
  var c = ac(); if (!c) return;
  var o = c.createOscillator(), g = c.createGain(), t = c.currentTime + (delay || 0);
  o.type = type || 'sine'; o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol || 0.08, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.05);
}
function sfx(name) {
  if (!prefs.sfx) return;
  if (name === 'click') tone(1320, 0.12, 'sine', 0.045);
  else if (name === 'hang') { tone(1568, 0.35, 'sine', 0.07); tone(2093, 0.4, 'sine', 0.05, 0.09); tone(2637, 0.45, 'sine', 0.035, 0.18); }
  else if (name === 'open') tone(880, 0.25, 'triangle', 0.05);
  else if (name === 'unlock') [1047, 1319, 1568, 2093].forEach(function (f, i) { tone(f, 0.5, 'sine', 0.06, i * 0.12); });
  else if (name === 'shake') [1568, 1976, 2349, 1976, 2637].forEach(function (f, i) { tone(f, 0.3, 'sine', 0.05, i * 0.07); });
  else if (name === 'success') { tone(1319, 0.3, 'sine', 0.06); tone(1760, 0.4, 'sine', 0.05, 0.1); }
  else if (name === 'error') tone(330, 0.25, 'triangle', 0.05);
  else if (name === 'page') tone(990, 0.15, 'sine', 0.03);
}
function buzz(ms) {
  if (!prefs.vibrate) return;
  try { if (navigator.vibrate) navigator.vibrate(ms || 18); } catch (e) {}
  try { if (window.XCAndroid && XCAndroid.vibrate) XCAndroid.vibrate(ms || 18); } catch (e) {}
}
var TRACKS = {
  lastchristmas: { name: 'Last Christmas（合成）', notes: [659,784,880,784,659,587,523,587,659,659,784,880,988,880,784,659,587,523,587,659,0,659,784,880,784,659,587,523,587,659,0,0] },
  jingle: { name: '铃儿响叮当（合成）', notes: [659, 659, 659, 0, 659, 659, 659, 0, 659, 784, 523, 587, 659, 0, 0, 0, 698, 698, 698, 698, 698, 659, 659, 659, 659, 587, 587, 659, 587, 0, 784, 0] },
  silent: { name: '平安夜（合成）', notes: [784, 880, 784, 659, 0, 0, 784, 880, 784, 659, 0, 0, 1175, 1175, 988, 0, 1047, 1047, 784, 0, 0, 0, 880, 880, 1047, 988, 880, 784, 880, 784, 659, 0] },
  wish: { name: '圣诞愿望（合成）', notes: [523, 659, 784, 659, 880, 784, 659, 587, 523, 587, 659, 784, 988, 880, 784, 659, 523, 659, 784, 1047, 988, 880, 784, 659, 587, 659, 523, 0, 0, 0, 0, 0] },
};
function musicName(){ if(prefs.track==='off')return '音乐已关'; if(prefs.track==='custom')return prefs.customName||'我的音乐'; return (TRACKS[prefs.track]||TRACKS.jingle).name; }
function musicStart() {
  if (!prefs.music || prefs.track === 'off') { toast('音乐已关闭，去设置里打开'); return; }
  musicStop(true); musicPlaying = true; musicStep = 0;
  if (prefs.track === 'custom' && prefs.customUrl) {
    customAudio = new Audio(prefs.customUrl); customAudio.loop = true;
    customAudio.ontimeupdate = function(){ var bar=$('xtMusicBar'); if(bar&&customAudio.duration)bar.style.width=(customAudio.currentTime/customAudio.duration*100)+'%'; };
    customAudio.play().catch(function(){ toast('这首音乐暂时播不了，换一首试试'); musicStop(); });
    updateMusicBtn(); return;
  }
  var notes = (TRACKS[prefs.track] || TRACKS.jingle).notes;
  function step() {
    if (!musicPlaying) return;
    var f = notes[musicStep % notes.length]; musicStep++;
    if (f) tone(f, 0.42, 'triangle', 0.028);
    var bar = $('xtMusicBar'); if (bar) bar.style.width = ((musicStep % notes.length) / notes.length * 100) + '%';
    musicTimer = setTimeout(step, 360);
  }
  step(); updateMusicBtn();
}
function musicStop(silent) {
  musicPlaying = false;
  if (customAudio) { try{customAudio.pause();}catch(e){} customAudio=null; }
  if (musicTimer) clearTimeout(musicTimer); musicTimer = null;
  if (!silent) updateMusicBtn();
}
function musicNext() {
  var keys = Object.keys(TRACKS), i = keys.indexOf(prefs.track);
  prefs.track = keys[(i + 1) % keys.length]; savePrefs();
  toast('切换到：' + musicName()); sfx('page');
  if (musicPlaying) musicStart(); updateMusicBtn();
}
function updateMusicBtn() {
  var b = $('xtMusicPlay'); if (b) b.innerHTML = (window.XCIcon?XCIcon(musicPlaying?'pause':'play',22):'') + '<small>' + (musicPlaying ? '暂停' : '播放') + '</small>';
  var n = $('xtMusicName'); if (n) n.textContent = musicName();
}
/* ===== 原创挂件 SVG（14款） ===== */
var ORNAMENTS = [
  ['cat', '圣诞小猫'], ['penguin', '小企鹅'], ['santa', '圣诞老人'], ['heart', '爱心'], ['apple', '平安果'],
  ['peanut', '花生'], ['bear', '小熊'], ['flower', '小花'], ['ingot', '金元宝'], ['snowman', '雪人'],
  ['bell', '铃铛'], ['gift', '礼物盒'], ['star', '星星'], ['sock', '圣诞袜'],
];
function ornName(k) { var o = ORNAMENTS.find(function (x) { return x[0] === k; }); return o ? o[1] : '圣诞小猫'; }
var XT_ASSET = '/img/tree1240/';
function ornImg(key, cls) {
  var k = ORNAMENTS.some(function (x) { return x[0] === key; }) ? key : 'cat';
  return '<img class="' + (cls || 'xt-orn-photo') + '" src="' + XT_ASSET + 'orn/' + k + '.webp?v=1350" alt="' + ornName(k) + '" draggable="false">';
}
function heroImg(cls) { return '<img class="' + (cls || 'xt-hero-img') + '" src="' + XT_ASSET + 'hero.webp?v=1350" alt="圣诞树雪景" draggable="false">'; }
function face(x, y, s) {
  s = s || 1;
  return '<circle cx="' + (x - 6 * s) + '" cy="' + y + '" r="' + (1.9 * s) + '" fill="#333"/><circle cx="' + (x + 6 * s) + '" cy="' + y + '" r="' + (1.9 * s) + '" fill="#333"/>' +
    '<path d="M' + (x - 4 * s) + ' ' + (y + 5 * s) + ' Q' + x + ' ' + (y + 9 * s) + ' ' + (x + 4 * s) + ' ' + (y + 5 * s) + '" fill="none" stroke="#333" stroke-width="' + (1.7 * s) + '" stroke-linecap="round"/>' +
    '<circle cx="' + (x - 11 * s) + '" cy="' + (y + 4 * s) + '" r="' + (3.2 * s) + '" fill="#ffb3c1" opacity=".8"/><circle cx="' + (x + 11 * s) + '" cy="' + (y + 4 * s) + '" r="' + (3.2 * s) + '" fill="#ffb3c1" opacity=".8"/>';
}
function ornSvg(key) {
  var inner = '';
  if (key === 'cat') inner = '<path d="M14 22 L20 8 L30 18 M50 22 L44 8 L34 18" fill="#f4a261" stroke="#d97b36" stroke-width="2"/><circle cx="32" cy="36" r="21" fill="#f6b17a"/><path d="M14 24 Q32 4 50 24 L44 14 Q32 8 20 14Z" fill="#d62828"/><circle cx="50" cy="22" r="5" fill="#fff"/>' + face(32, 36);
  else if (key === 'penguin') inner = '<ellipse cx="32" cy="36" rx="20" ry="24" fill="#355070"/><ellipse cx="32" cy="42" rx="13" ry="16" fill="#fff"/><path d="M14 30 Q32 12 50 30 L44 18 Q32 12 20 18Z" fill="#d62828"/><circle cx="50" cy="28" r="4.5" fill="#fff"/><path d="M28 34 L36 34 L32 39Z" fill="#f4a261"/>' + face(32, 30, 0.85);
  else if (key === 'santa') inner = '<circle cx="32" cy="38" r="20" fill="#ffd6ba"/><path d="M12 34 Q14 58 32 60 Q50 58 52 34 Q42 46 32 44 Q22 46 12 34Z" fill="#fff"/><path d="M12 28 Q32 4 54 24 L48 14 Q30 6 16 18Z" fill="#d62828"/><rect x="12" y="24" width="40" height="8" rx="4" fill="#fff"/><circle cx="54" cy="24" r="5" fill="#fff"/>' + face(32, 34, 0.9);
  else if (key === 'heart') inner = '<path d="M32 56 C10 40 8 22 20 15 C28 11 32 17 32 21 C32 17 36 11 44 15 C56 22 54 40 32 56Z" fill="#ef476f"/>' + face(32, 30);
  else if (key === 'apple') inner = '<path d="M32 20 C24 10 8 16 10 32 C12 48 24 58 32 54 C40 58 52 48 54 32 C56 16 40 10 32 20Z" fill="#e63946"/><path d="M32 18 Q34 8 42 6" fill="none" stroke="#6b4423" stroke-width="3" stroke-linecap="round"/><path d="M36 12 Q48 4 52 14 Q42 20 36 12Z" fill="#57cc99"/>' + face(32, 34);
  else if (key === 'peanut') inner = '<path d="M32 8 C44 8 48 20 42 30 C48 40 44 56 32 56 C20 56 16 40 22 30 C16 20 20 8 32 8Z" fill="#e9c39a" stroke="#c99a63" stroke-width="2"/><circle cx="26" cy="20" r="1.6" fill="#c99a63"/><circle cx="38" cy="46" r="1.6" fill="#c99a63"/>' + face(32, 34, 0.9);
  else if (key === 'bear') inner = '<circle cx="16" cy="18" r="9" fill="#a9744f"/><circle cx="48" cy="18" r="9" fill="#a9744f"/><circle cx="16" cy="18" r="4.5" fill="#e8c39e"/><circle cx="48" cy="18" r="4.5" fill="#e8c39e"/><circle cx="32" cy="36" r="21" fill="#bb8a5f"/><ellipse cx="32" cy="44" rx="9" ry="7" fill="#f2ddc4"/>' + face(32, 32, 0.95);
  else if (key === 'flower') inner = [0, 72, 144, 216, 288].map(function (a) { var r = a * Math.PI / 180; return '<circle cx="' + (32 + Math.cos(r) * 15) + '" cy="' + (32 + Math.sin(r) * 15) + '" r="11" fill="#ffafcc"/>'; }).join('') + '<circle cx="32" cy="32" r="13" fill="#ffd166"/>' + face(32, 30, 0.85);
  else if (key === 'ingot') inner = '<path d="M8 40 Q10 24 24 26 Q32 14 40 26 Q54 24 56 40 Q54 54 32 54 Q10 54 8 40Z" fill="#f4c542" stroke="#d99a16" stroke-width="2"/><ellipse cx="32" cy="27" rx="10" ry="6" fill="#ffe08a"/>' + face(32, 38, 0.9);
  else if (key === 'snowman') inner = '<circle cx="32" cy="24" r="14" fill="#fff"/><circle cx="32" cy="48" r="16" fill="#fff"/><rect x="20" y="6" width="24" height="6" rx="3" fill="#355070"/><rect x="24" y="-2" width="16" height="10" rx="2" fill="#355070"/><path d="M32 26 L44 29 L32 31Z" fill="#f4a261"/><rect x="20" y="36" width="24" height="6" rx="3" fill="#d62828"/>' + face(32, 22, 0.8);
  else if (key === 'bell') inner = '<path d="M32 10 C44 10 48 22 48 34 L54 46 L10 46 L16 34 C16 22 20 10 32 10Z" fill="#f4c542" stroke="#d99a16" stroke-width="2"/><circle cx="32" cy="52" r="6" fill="#d62828"/><circle cx="32" cy="8" r="4" fill="#57cc99"/>' + face(32, 30, 0.9);
  else if (key === 'gift') inner = '<rect x="12" y="26" width="40" height="30" rx="4" fill="#d62828"/><rect x="9" y="18" width="46" height="11" rx="4" fill="#ef476f"/><rect x="29" y="18" width="7" height="38" fill="#ffd166"/><path d="M32 18 C20 6 12 16 22 18 C28 19 32 18 32 18 C32 18 36 19 42 18 C52 16 44 6 32 18Z" fill="#ffd166"/>' + face(32, 40, 0.85);
  else if (key === 'star') inner = '<path d="M32 6 L40 24 L59 26 L45 38 L49 57 L32 47 L15 57 L19 38 L5 26 L24 24Z" fill="#ffd166" stroke="#e8a81c" stroke-width="2" stroke-linejoin="round"/>' + face(32, 32, 0.9);
  else inner = '<path d="M24 6 L42 6 L42 30 Q58 36 54 48 Q50 58 36 56 L24 52Z" fill="#d62828"/><rect x="22" y="4" width="22" height="10" rx="4" fill="#fff"/><path d="M42 30 Q58 36 54 48 L38 44 L38 32Z" fill="#fff" opacity=".9"/>' + face(33, 26, 0.8);
  return '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + inner + '</svg>';
}
/* ===== 雪景场景 + 圣诞树 ===== */
function treeSvg(skin, mini) {
  var palettes = {
    classic: ['#2a9d6e', '#1d7a52', '#145c3e'], snowy: ['#3aa17c', '#2a8266', '#1d6350'],
    gold: ['#a9822e', '#8a6a1f', '#6b5113'], pink: ['#b85c82', '#9c4668', '#7a3350'],
    ice: ['#2a9db8', '#1f7a8c', '#155e6e'], purple: ['#7a52b8', '#5f3d94', '#472c72'],
  };
  var p = palettes[skin] || palettes.classic;
  var bulbs = '', cols = ['#ffd166', '#ff8fa3', '#a8e6ff', '#ffffff', '#ffb703', '#b8f1cc'], seed = 11;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  for (var i = 0; i < (mini ? 12 : 46); i++) {
    var y = 70 + rnd() * 200, half = 10 + (y - 60) / 230 * 80, x = 110 + (rnd() * 2 - 1) * half;
    bulbs += '<circle class="xt-bulb" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (mini ? 3.2 : 4.2) +
      '" fill="' + cols[i % cols.length] + '" style="animation-delay:' + (rnd() * 2.4).toFixed(2) + 's"/>';
  }
  var snowCap = skin === 'snowy' || !mini
    ? '<path d="M78 112 Q110 96 142 112 Q126 122 110 116 Q94 122 78 112Z" fill="#fff" opacity=".92"/>' +
      '<path d="M62 166 Q110 146 158 166 Q136 178 110 170 Q84 178 62 166Z" fill="#fff" opacity=".9"/>' +
      '<path d="M44 226 Q110 202 176 226 Q148 240 110 231 Q72 240 44 226Z" fill="#fff" opacity=".88"/>' : '';
  return '<svg class="xt-tree-svg" viewBox="0 0 220 330" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="圣诞树">' +
    '<defs><radialGradient id="xtGlow' + (mini ? 'm' : '') + '" cx="50%" cy="42%"><stop offset="0%" stop-color="#ffe9a8" stop-opacity=".45"/><stop offset="100%" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient></defs>' +
    '<ellipse cx="110" cy="155" rx="106" ry="142" fill="url(#xtGlow' + (mini ? 'm' : '') + ')"/>' +
    '<path d="M110 8l7 16.5L135 27l-13.5 12 4 17.5L110 47l-15.5 9.5 4-17.5L85 27l18-2.5z" fill="#f4c542" stroke="#d99a16" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<path d="M110 50 L150 120 Q110 104 70 120 Z" fill="' + p[0] + '"/>' +
    '<path d="M110 90 L166 174 Q110 154 54 174 Z" fill="' + p[1] + '"/>' +
    '<path d="M110 136 L184 234 Q110 210 36 234 Z" fill="' + p[2] + '"/>' +
    '<path d="M110 186 L198 290 Q110 262 22 290 Z" fill="' + p[1] + '"/>' + snowCap +
    '<path d="M62 128 Q110 152 158 124 M48 186 Q110 214 172 182 M36 248 Q110 280 184 244" fill="none" stroke="#e8b44a" stroke-width="2.4" stroke-linecap="round" opacity=".8"/>' +
    bulbs + '<rect x="99" y="288" width="22" height="28" rx="3" fill="#6b4423"/></svg>';
}
function sceneBgSvg() {
  return '<svg class="xt-scene-bg" viewBox="0 0 400 560" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><linearGradient id="xtSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0a2450"/><stop offset="55%" stop-color="#0e4d5c"/><stop offset="100%" stop-color="#123a2a"/></linearGradient></defs>' +
    '<rect width="400" height="560" fill="url(#xtSky)"/>' +
    '<path d="M-20 120 Q110 40 220 100 T430 70 L430 0 L-20 0Z" fill="#57cc99" opacity=".20"/>' +
    '<path d="M-20 160 Q130 80 250 140 T430 110 L430 30 Q260 90 120 50 T-20 80Z" fill="#8ecae6" opacity=".16"/>' +
    '<circle cx="338" cy="86" r="21" fill="#ffeec2"/><circle cx="330" cy="80" r="18" fill="#0e3a55" opacity=".55"/>' +
    '<path d="M-10 400 L70 300 L130 400Z" fill="#dbeafe" opacity=".85"/><path d="M250 410 L340 290 L420 410Z" fill="#dbeafe" opacity=".8"/>' +
    '<path d="M0 430 Q110 398 210 424 T400 418 L400 560 L0 560Z" fill="#f4f9ff"/>' +
    '<g><rect x="18" y="392" width="66" height="46" rx="4" fill="#7a4a2b"/><path d="M10 394 L51 364 L92 394Z" fill="#fff"/><rect x="44" y="410" width="16" height="28" rx="2" fill="#4a2c17"/><rect x="24" y="402" width="13" height="13" fill="#ffd166"/><circle cx="52" cy="404" r="6" fill="none" stroke="#2a9d6e" stroke-width="3"/></g>' +
    '<g><circle cx="66" cy="486" r="15" fill="#fff"/><circle cx="66" cy="462" r="11" fill="#fff"/><rect x="54" y="446" width="24" height="5" rx="2" fill="#355070"/><rect x="58" y="434" width="16" height="13" rx="2" fill="#355070"/><path d="M66 464 L78 467 L66 469Z" fill="#f4a261"/><rect x="55" y="472" width="22" height="5" rx="2" fill="#d62828"/></g>' +
    '<g><rect x="118" y="492" width="34" height="28" rx="3" fill="#d62828"/><rect x="131" y="492" width="7" height="28" fill="#ffd166"/><rect x="114" y="484" width="42" height="10" rx="3" fill="#ef476f"/></g>' +
    '<g><rect x="156" y="500" width="26" height="21" rx="3" fill="#4361ee"/><rect x="166" y="500" width="6" height="21" fill="#fff"/></g>' +
    '<g><rect x="330" y="462" width="5" height="42" fill="#6b4423"/><rect x="314" y="442" width="38" height="24" rx="5" fill="#d62828"/><path d="M314 448 Q333 436 352 448 L352 442 L314 442Z" fill="#fff"/></g>' +
    '<g><rect x="292" y="470" width="4" height="38" fill="#444"/><circle cx="294" cy="462" r="9" fill="#ffe9a8"/><circle cx="294" cy="462" r="15" fill="#ffe9a8" opacity=".25"/></g>' +
    '<path d="M356 520 L372 478 L388 520Z" fill="#1d7a52"/><path d="M8 532 L22 496 L36 532Z" fill="#1d7a52"/></svg>';
}
var layer = null, snowTimer = null, snowShift = 0, cur = null, countdownTimer = null;
function ensureLayer() {
  if (layer && document.body.contains(layer)) return layer;
  layer = document.createElement('div');
  layer.className = 'xt-layer'; layer.id = 'xtLayer';
  document.body.appendChild(layer);
  return layer;
}
function startSnow() {
  stopSnow();
  if (!prefs.snow) return;
  var cv = document.createElement('canvas'); cv.className = 'xt-snow'; cv.id = 'xtSnow';
  layer.appendChild(cv);
  var ctx = cv.getContext('2d'), W, H, flakes = [];
  function size() { W = cv.width = innerWidth; H = cv.height = innerHeight; }
  size();
  for (var i = 0; i < 80; i++) flakes.push({ x: Math.random() * innerWidth, y: Math.random() * innerHeight, r: .8 + Math.random() * 2.4, s: .35 + Math.random() * .9, d: Math.random() * 6.28 });
  var last = 0;
  function frame(t) {
    if (!document.body.contains(cv)) return;
    if (t - last > 33) {
      last = t; ctx.clearRect(0, 0, W, H); ctx.fillStyle = 'rgba(255,255,255,.9)';
      flakes.forEach(function (f) {
        ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.29); ctx.fill();
        f.y += f.s; f.x += Math.sin(f.d += .008) * .35 + snowShift;
        if (f.y > H + 4) { f.y = -4; f.x = Math.random() * W; }
        if (f.x > W + 4) f.x = -4; if (f.x < -4) f.x = W + 4;
      });
      snowShift *= 0.94;
    }
    snowTimer = requestAnimationFrame(frame);
  }
  snowTimer = requestAnimationFrame(frame);
}
function stopSnow() { if (snowTimer) cancelAnimationFrame(snowTimer); snowTimer = null; var c = $('xtSnow'); if (c) c.remove(); }
function closeLayer() {
  stopSnow(); musicStop(true);
  if (countdownTimer) clearInterval(countdownTimer);
  if (layer) { layer.remove(); layer = null; }
  refreshEntry();
}
function navHtml(active) {
  var icons = { home: 'home', hot: 'flame', copy: 'doc', wall: 'mail', mine: 'me' }; /* fix1267 SVG线性底导 */
  var items = [['home', '首页'], ['copy', '热门文案'], ['wall', '跨年留言'], ['tree', '圣诞树'], ['mine', '我的']];
  return '<nav class="xt-nav">' + items.map(function (x) {
    return '<button data-nav="' + x[0] + '"' + (active === x[0] ? ' class="on"' : '') + '>' +
      (x[0] === 'tree' ? '<span class="xt-nav-tree"><img src="' + XT_ASSET + 'hero-sm.webp?v=1350" alt=""></span>'
        : '<span class="xt-nav-ico">' + (window.XCIcon?XCIcon(icons[x[0]],22):'') + '</span>') + x[1] + '</button>';
  }).join('') + '</nav>';
}
function shell(title, inner, opts) {
  opts = opts || {};
  ensureLayer();
  layer.className = 'xt-layer' + (opts.theme && opts.theme !== 'classic' ? ' xt-theme-' + opts.theme : '') +
    (opts.bg ? ' xt-bg-' + opts.bg : '');
  layer.innerHTML = '<div class="xt-wrap"><div class="xt-top">' +
    '<button class="xt-back" id="xtBack" aria-label="返回">‹</button><h2>' + esc(title) + '</h2>' +
    '<button class="xt-chip" id="xtShakeBtn">摇一摇</button></div>' + inner +
    '<div class="xt-foot">小聊圣诞树 · 把祝福挂上树，朋友点链接就能留言<br>奖励为站内虚拟权益，不可变现</div></div>' +
    navHtml(opts.nav || 'tree');
  layer.scrollTop = 0;
  $('xtBack').onclick = function () { sfx('click'); if (document.body.classList.contains('xt-standalone')) location.href = '/'; else closeLayer(); };
  $('xtShakeBtn').onclick = doShake;
  layer.querySelectorAll('[data-nav]').forEach(function (b) {
    b.onclick = function () {
      sfx('page'); buzz(12);
      var n = b.dataset.nav;
      if (n === 'home') openHall();
      else if (n === 'hot') openGlory();
      else if (n === 'copy') openCopywriting();
      else if (n === 'wall') openWall();
      else if (n === 'mine') openMinePage();
      else if (cur && cur.tree) openTree(cur.tree.code);
      else openMinePage();
    };
  });
  layer.querySelectorAll('button').forEach(function (b) {
    b.addEventListener('click', function () { if (!b.dataset.noSfx) sfx('click'); });
  });
  startSnow();
}
function doShake() {
  sfx('shake'); buzz(35); snowShift = 2.4;
  var sc = layer && layer.querySelector('.xt-scene');
  if (sc) { sc.classList.remove('xt-shaking'); void sc.offsetWidth; sc.classList.add('xt-shaking'); }
  toast('铃铛响啦，祝福都在树上');
}
var lastShake = 0;
window.addEventListener('devicemotion', function (e) {
  if (!layer) return;
  var a = e.accelerationIncludingGravity; if (!a) return;
  var v = Math.abs(a.x || 0) + Math.abs(a.y || 0) + Math.abs(a.z || 0);
  if (v > 42 && Date.now() - lastShake > 1500) { lastShake = Date.now(); doShake(); }
});
function sparkle(x, y) {
  for (var i = 0; i < 18; i++) {
    var s = document.createElement('div'); s.className = 'xt-spark';
    s.style.left = x + 'px'; s.style.top = y + 'px';
    s.style.setProperty('--dx', (Math.random() * 180 - 90) + 'px');
    s.style.setProperty('--dy', (Math.random() * -160 - 20) + 'px');
    document.body.appendChild(s); setTimeout(function (el) { el.remove(); }, 950, s);
  }
}
function shareLink(code) { return location.origin + '/tree/' + code; }
function copyText(t, msg) {
  function done() { toast(msg || '已复制'); }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done).catch(fallback);
  else fallback();
  function fallback() {
    var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请长按手动复制'); } ta.remove();
  }
}
function fmtTime(ms) {
  if (!ms) return '';
  var d = new Date(ms);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function countdownText(t) {
  if (t.unlock_mode === 'open') return '永不上锁 · 随时拆开看祝福';
  if (t.unlock_mode === 'immediate' || !t.locked) return '已经拆开啦 · 祝福都能看';
  var diff = t.unlock_at - Date.now();
  var days = Math.floor(diff / 86400000), hrs = Math.floor(diff % 86400000 / 3600000), min = Math.floor(diff % 3600000 / 60000);
  var when = fmtTime(t.unlock_at);
  var label = (new Date(t.unlock_at).getMonth() === 11 && new Date(t.unlock_at).getDate() === 24) ? '平安夜 ' : '';
  return label + when + ' 拆开 · 还有 ' + (days > 0 ? days + ' 天' : hrs > 0 ? hrs + ' 小时' : Math.max(1, min) + ' 分钟');
}
function toLocalInput(ms) {
  var d = new Date(ms), p = function (n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}
/* ===== 悬念海报（雪景精修 + 高对比可扫） =====
   旧版问题：hero 图先画又被整幅渐变盖掉、链接小字浅色压在雪地上看不清、无二维码。
   新版 750×1280：上半雪景图裁切（避开素材底部 UI 条）+ 定种子雪花/金框，
   下半白卡高对比信息区：深蓝标题、邀请码深底金字、二维码黑白静区（264px，
   4 模块静区、纠错 M，本地 qrcode-gen 按需加载不发第三方）、链接深底白字
   自适应字号整行显示。hero 加载失败走程序化雪景兜底，版式不变。 */
var _qrLibPromise = null;
function ensureQrLib() {
  if (typeof window.qrcode === 'function') return Promise.resolve(true);
  if (_qrLibPromise) return _qrLibPromise;
  _qrLibPromise = new Promise(function (resolve) {
    var s = document.createElement('script');
    s.src = '/js/qrcode-gen.js?v=1350';
    s.onload = function () { resolve(typeof window.qrcode === 'function'); };
    s.onerror = function () { _qrLibPromise = null; resolve(false); };
    document.head.appendChild(s);
    setTimeout(function () { resolve(typeof window.qrcode === 'function'); }, 4000);
  });
  return _qrLibPromise;
}
function makePoster(tree, cb) {
  req('/poster/' + tree.code).then(function (d) { drawPoster(d, cb); }).catch(function () { drawPoster(tree, cb); });
}
function drawPoster(d, cb) {
  var W = 750, H = 1280;
  var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  var c = cv.getContext('2d');
  var link = shareLink(d.code);
  var hero = new Image(), heroOk = false, finished = false;
  var heroP = new Promise(function (resolve) {
    var done = false;
    function fin(ok) { if (!done) { done = true; heroOk = ok; resolve(ok); } }
    hero.onload = function () { fin(true); };
    hero.onerror = function () { fin(false); };
    hero.src = XT_ASSET + 'hero.webp?v=1350';
    setTimeout(function () { fin(false); }, 3000);
  });
  Promise.all([heroP, ensureQrLib()]).then(function () { finishPoster(); });
  function rr(x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function seededRand(seed) {
    var a = seed >>> 0;
    return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function fitFont(text, maxW, startPx, weight, family) {
    var px = startPx;
    while (px > 17) {
      c.font = weight + ' ' + px + 'px ' + family;
      if (c.measureText(text).width <= maxW) break;
      px -= 2;
    }
    return px;
  }
  function drawFallbackScene(rnd) {
    var g = c.createLinearGradient(0, 0, 0, 800);
    g.addColorStop(0, '#0a2450'); g.addColorStop(.55, '#0e4d5c'); g.addColorStop(1, '#16402e');
    c.fillStyle = g; c.fillRect(0, 0, W, 800);
    c.fillStyle = 'rgba(87,204,153,.20)';
    c.beginPath(); c.moveTo(0, 150); c.quadraticCurveTo(260, 40, 520, 110); c.quadraticCurveTo(660, 140, 750, 90); c.lineTo(750, 0); c.lineTo(0, 0); c.closePath(); c.fill();
    c.fillStyle = '#ffeec2'; c.beginPath(); c.arc(648, 108, 34, 0, 6.29); c.fill();
    c.fillStyle = 'rgba(14,58,85,.55)'; c.beginPath(); c.arc(634, 98, 29, 0, 6.29); c.fill();
    for (var i = 0; i < 130; i++) {
      c.fillStyle = 'rgba(255,255,255,' + (0.3 + rnd() * 0.65) + ')';
      c.beginPath(); c.arc(rnd() * W, rnd() * 620, 1 + rnd() * 2.4, 0, 6.29); c.fill();
    }
    c.fillStyle = 'rgba(219,234,254,.85)';
    c.beginPath(); c.moveTo(-10, 640); c.lineTo(140, 470); c.lineTo(270, 640); c.closePath(); c.fill();
    c.beginPath(); c.moveTo(480, 650); c.lineTo(640, 460); c.lineTo(770, 650); c.closePath(); c.fill();
    c.fillStyle = '#f4f9ff';
    c.beginPath(); c.moveTo(0, 680); c.quadraticCurveTo(220, 640, 430, 668); c.quadraticCurveTo(620, 692, 750, 662); c.lineTo(750, 800); c.lineTo(0, 800); c.closePath(); c.fill();
    function tri(cx, top, w, h, col) { c.fillStyle = col; c.beginPath(); c.moveTo(cx, top); c.lineTo(cx + w / 2, top + h); c.lineTo(cx - w / 2, top + h); c.closePath(); c.fill(); }
    tri(375, 150, 250, 215, '#2a9d6e'); tri(375, 268, 360, 245, '#1d7a52'); tri(375, 398, 470, 275, '#145c3e');
    c.fillStyle = 'rgba(255,255,255,.92)';
    [[330, 150], [472, 205], [620, 262]].forEach(function (s) { c.beginPath(); c.ellipse(375, s[0], s[1] / 2, 15, 0, 0, 6.29); c.fill(); });
    c.fillStyle = '#6b4423'; c.fillRect(355, 668, 40, 52);
    c.fillStyle = '#f4c542'; c.beginPath();
    for (var k = 0; k < 10; k++) {
      var ang = -Math.PI / 2 + k * Math.PI / 5, rad = k % 2 ? 20 : 46;
      var px = 375 + Math.cos(ang) * rad, py = 118 + Math.sin(ang) * rad;
      if (k) c.lineTo(px, py); else c.moveTo(px, py);
    }
    c.closePath(); c.fill();
    var cols = ['#ffd166', '#ff8fa3', '#a8e6ff', '#ffffff', '#b8f1cc'];
    for (var j = 0; j < 64; j++) {
      var y = 215 + rnd() * 430, half = 26 + (y - 190) / 480 * 195;
      c.fillStyle = cols[j % 5];
      c.beginPath(); c.arc(375 + (rnd() * 2 - 1) * half, y, 6.5, 0, 6.29); c.fill();
    }
  }
  function drawQr(x, y, size, text) {
    rr(x - 8, y - 8, size + 16, size + 16, 18);
    c.fillStyle = '#ffffff'; c.fill();
    c.strokeStyle = '#cbd5e1'; c.lineWidth = 2; c.stroke();
    var ok = false;
    try {
      if (typeof window.qrcode === 'function') {
        var qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
        var n = qr.getModuleCount(), cell = size / (n + 8); // 4 模块静区，扫码必需
        c.fillStyle = '#0a0f1a';
        for (var r = 0; r < n; r++) for (var col = 0; col < n; col++) {
          if (qr.isDark(r, col)) c.fillRect(x + (col + 4) * cell, y + (r + 4) * cell, Math.ceil(cell), Math.ceil(cell));
        }
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) { // 二维码库没加载上：大字邀请码兜底，链接条仍在下方
      c.textAlign = 'center'; c.fillStyle = '#12263f';
      c.font = '700 30px sans-serif'; c.fillText('邀请码', x + size / 2, y + size / 2 - 34);
      c.font = '800 54px monospace'; c.fillText(d.code, x + size / 2, y + size / 2 + 30);
    }
    return ok;
  }
  function finishPoster() {
    if (finished) return; finished = true;
    var rnd = seededRand(20261224);
    c.fillStyle = '#0b2a4a'; c.fillRect(0, 0, W, H);
    if (heroOk) {
      /* 素材 840×1042，裁顶部 874px 避开底部 UI 条，铺满上半雪景区 */
      try { c.drawImage(hero, 0, 0, hero.naturalWidth || 840, Math.round((hero.naturalHeight || 1042) * 0.839), 0, 0, W, 780); }
      catch (e) { drawFallbackScene(rnd); }
    } else drawFallbackScene(rnd);
    /* 雪景精修：底部渐隐入金框底色 + 定种子飘雪（只在雪景区，不压二维码/白卡） */
    var fade = c.createLinearGradient(0, 600, 0, 780);
    fade.addColorStop(0, 'rgba(11,42,74,0)'); fade.addColorStop(1, 'rgba(11,42,74,.88)');
    c.fillStyle = fade; c.fillRect(0, 600, W, 180);
    for (var i = 0; i < 90; i++) {
      c.fillStyle = 'rgba(255,255,255,' + (0.35 + rnd() * 0.6) + ')';
      c.beginPath(); c.arc(rnd() * W, rnd() * 700, 1.2 + rnd() * 2.6, 0, 6.29); c.fill();
    }
    /* 顶部品牌签：深底白字高对比 */
    rr(36, 34, 216, 50, 25); c.fillStyle = 'rgba(8,25,48,.82)'; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1.5; c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = '#ffffff'; c.font = '700 26px sans-serif';
    c.fillText('小聊 · 圣诞树', 144, 60);
    /* 白卡信息区 */
    c.save();
    c.shadowColor = 'rgba(0,0,0,.35)'; c.shadowBlur = 28; c.shadowOffsetY = 10;
    rr(36, 716, 678, 500, 36); c.fillStyle = '#ffffff'; c.fill();
    c.restore();
    rr(36, 716, 678, 500, 36); c.strokeStyle = '#e8b44a'; c.lineWidth = 3; c.stroke();
    c.textAlign = 'left';
    var title = d.title || '我的圣诞树';
    fitFont(title, 318, 46, '800', 'sans-serif');
    c.fillStyle = '#12263f'; c.fillText(title, 76, 770);
    c.font = '800 31px sans-serif'; c.fillStyle = '#b45309';
    c.fillText('已收到 ' + (d.msg_count || 0) + ' 个祝福', 76, 830);
    var unlockLine = d.locked ? (fmtTime(d.unlock_at) + ' 一起拆开') : '祝福已经拆开，快来看看';
    fitFont(unlockLine, 318, 27, '600', 'sans-serif');
    c.fillStyle = '#334155'; c.fillText(unlockLine, 76, 880);
    if (d.owner_name) {
      fitFont('树主 ' + d.owner_name, 318, 25, '500', 'sans-serif');
      c.fillStyle = '#64748b'; c.fillText('树主 ' + d.owner_name, 76, 926);
    }
    rr(76, 956, 316, 64, 32); c.fillStyle = '#12263f'; c.fill();
    c.textAlign = 'center'; c.fillStyle = '#ffd98a';
    fitFont('邀请码 ' + d.code, 288, 32, '800', 'monospace');
    c.fillText('邀请码 ' + d.code, 234, 989);
    drawQr(418, 756, 264, link);
    c.fillStyle = '#12263f'; c.font = '700 25px sans-serif';
    c.fillText('扫码挂祝福', 550, 1054);
    /* 链接条：深底白字整行，自适应字号不截断 */
    rr(64, 1088, 622, 64, 32); c.fillStyle = '#12263f'; c.fill();
    c.fillStyle = '#ffffff';
    fitFont(link, 580, 27, '700', 'monospace');
    c.fillText(link, 375, 1121);
    c.font = '500 23px sans-serif'; c.fillStyle = '#64748b';
    c.fillText('不用登录也能挂祝福 · 输邀请码也能进', 375, 1190);
    /* 金框收边 */
    rr(14, 14, W - 28, H - 28, 28);
    c.strokeStyle = 'rgba(232,180,74,.85)'; c.lineWidth = 3; c.stroke();
    var url = cv.toDataURL('image/png');
    if (cb) cb(url);
    showPoster(url, d);
  }
}
function showPoster(url, d) {
  closeSheet();
  var ov = document.createElement('div'); ov.className = 'xt-sheet-ov'; ov.id = 'xtSheetOv';
  ov.innerHTML = '<div class="xt-sheet xt-poster-sheet"><button class="xt-sheet-x" data-close>✕</button>' +
    '<h3>悬念海报</h3><img class="xt-poster-img" src="' + url + '" alt="圣诞树悬念海报">' +
    '<p class="xt-dim">长按图片保存，或点下面下载；朋友扫海报二维码、点链接、输邀请码都能来挂祝福</p>' +
    '<a class="xt-btn xt-btn-red" download="xiaochat-tree-' + esc(d.code) + '.png" href="' + url + '">下载海报</a> ' +
    '<button class="xt-btn ghost" id="xtPosterCopy" style="color:#6b4423;border-color:#d9c39a;background:#fff7e6">复制链接</button></div>';
  layer.appendChild(ov);
  requestAnimationFrame(function () { ov.classList.add('show'); });
  ov.onclick = function (e) { if (e.target === ov || e.target.closest('[data-close]')) closeSheet(); };
  $('xtPosterCopy').onclick = function () { copyText(shareLink(d.code), '邀请链接已复制，发给朋友就能挂祝福'); };
  sfx('success'); buzz(20);
}
function closeSheet() { var o = $('xtSheetOv'); if (o) o.remove(); }

/* ===== 大厅 / 荣耀墙 / 热门文案 / 跨年墙 / 我的 ===== */
function treeCards(list) {
  if (!list || !list.length) return '<div class="xt-empty">还没有树，来种第一棵吧</div>';
  return '<div class="xt-hall-grid">' + list.map(function (t) {
    return '<div class="xt-hall-card" data-code="' + esc(t.code) + '"><img class="xt-hall-img" src="' + XT_ASSET + 'hero-sm.webp?v=1350" alt="圣诞树">' +
      '<b>' + esc(t.title) + '</b><span>' + esc(t.owner_name) + ' · 收到 ' + t.msg_count + ' 个</span></div>';
  }).join('') + '</div>';
}
function bindCards() {
  layer.querySelectorAll('.xt-hall-card').forEach(function (el) { el.onclick = function () { openTree(el.dataset.code); }; });
}
function openHall() {
  shell('圣诞树大厅', '<div class="xt-empty">正在点亮圣诞树…</div>', { nav: 'home' });
  req('/hall').then(function (d) {
    var fest = d.festival === 'newyear' ? '新年' : '圣诞';
    var html = '<div class="xt-scene xt-scene-mini xt-scene-photo">' + heroImg() + '<div class="xt-scene-shade"></div>' +
      '<div class="xt-scene-title">' + fest + '快乐</div>' +
      '<div class="xt-countbar">种一棵树 · 朋友来挂祝福 · 一起拆开</div></div>';
    html += musicHtml();
    html += '<div class="xt-card"><h3>我的圣诞树</h3>';
    if (!tok()) html += '<p class="xt-dim">登录后就能创建自己的树、生成邀请码和分享链接。</p><button class="xt-btn" id="xtGoLogin">去登录 / 注册</button>';
    else if (d.mine) html += '<div class="xt-row"><button class="xt-btn xt-btn-red" id="xtMyTree">打开我的树' + (d.unread ? '（' + d.unread + ' 条新祝福）' : '') + '</button>' +
      '<button class="xt-btn ghost" id="xtCopyMine">复制邀请链接</button></div>' +
      '<div class="xt-codebox"><span>邀请码</span><b>' + esc(d.mine.code) + '</b></div>' +
      '<p class="xt-dim" id="xtMineCount">' + esc(countdownText(d.mine)) + '</p>';
    else html += '<button class="xt-btn xt-btn-red" id="xtCreate">种一棵我的圣诞树</button>';
    html += '</div>';
    if (tok()) html += '<div class="xt-card"><div class="xt-row"><h3 style="flex:1;margin:0">每日挂件打卡</h3><button class="xt-chip" id="xtCheckinBtn">' + (d.checkin && d.checkin.today ? '今日已打卡' : '打卡') + '</button></div>' +
      '<p class="xt-dim">连续 ' + ((d.checkin && d.checkin.streak) || 0) + ' 天 · 累计 ' + ((d.checkin && d.checkin.total) || 0) + ' 天，连续 7 天解锁限定星星挂件。每天挂一个挂件也算打卡。</p></div>';
    html += '<div class="xt-card"><h3>输入邀请码，去朋友的树挂祝福</h3><div class="xt-row">' +
      '<input class="xt-input" id="xtCodeIn" placeholder="输入 6 位邀请码" maxlength="12" style="flex:1;margin:0;text-transform:uppercase">' +
      '<button class="xt-btn green" id="xtCodeGo">进入</button></div></div>';
    html += '<div class="xt-card"><div class="xt-row"><h3 style="flex:1;margin:0">荣耀墙</h3><button class="xt-chip" id="xtGloryBtn">看排行</button></div>' +
      '<div id="xtGloryMini">' + treeCards((d.hot || []).slice(0, 4)) + '</div></div>';
    if (d.messaged && d.messaged.length) html += '<div class="xt-card"><h3>我挂过祝福的树</h3>' + treeCards(d.messaged) + '</div>';
    html += '<div class="xt-card"><h3>最新圣诞树</h3>' + treeCards(d.latest) + '</div>';
    shell('圣诞树大厅', html, { nav: 'home' });
    bindCards(); bindMusic();
    if ($('xtGoLogin')) $('xtGoLogin').onclick = function () { closeLayer(); };
    if ($('xtCreate')) $('xtCreate').onclick = function () {
      this.disabled = true;
      req('/mine', { method: 'POST', body: {} }).then(function (r) { toast('你的圣诞树建好啦'); sfx('success'); buzz(25); openTree(r.tree.code); })
        .catch(function (e) { toast(e.message); sfx('error'); });
    };
    if ($('xtMyTree')) $('xtMyTree').onclick = function () { openTree(d.mine.code); };
    if ($('xtCopyMine')) $('xtCopyMine').onclick = function () { copyText(shareLink(d.mine.code), '邀请链接已复制，发给朋友就能挂祝福'); };
    $('xtGloryBtn').onclick = openGlory;
    if ($('xtCheckinBtn')) $('xtCheckinBtn').onclick = function () {
      req('/checkin', { method: 'POST', body: {} }).then(function (r) { toast('打卡成功，连续 ' + r.checkin.streak + ' 天'); openHall(); }).catch(function (e) { toast(e.message); });
    };
    $('xtCodeGo').onclick = function () {
      var code = $('xtCodeIn').value.trim().toUpperCase();
      if (!code) return toast('先输入邀请码');
      openTree(code);
    };
  }).catch(function (e) { shell('圣诞树大厅', '<div class="xt-empty">' + esc(e.message) + '</div>', { nav: 'home' }); });
}
function openGlory() {
  shell('荣耀墙', '<div class="xt-empty">正在数祝福…</div>', { nav: 'home' });
  req('/glory').then(function (d) {
    var html = '<div class="xt-card"><h3>荣耀墙 · 祝福和挂件最多的树</h3>' +
      (d.list.length ? d.list.map(function (t) {
        return '<div class="xt-glory-row" data-code="' + esc(t.code) + '"><span class="xt-rank' + (t.rank <= 3 ? ' top' : '') + '">' + t.rank + '</span>' +
          '<span class="xt-glory-tree">' + treeSvg(t.skin || t.theme, true) + '</span>' +
          '<span style="flex:1"><b>' + esc(t.title) + '</b><br><span class="xt-dim">' + esc(t.owner_name) + ' · ' + t.like_count + ' 个赞 · ' + t.views + ' 次围观</span></span>' +
          '<b class="xt-gold">收到 ' + t.msg_count + ' 个 · 挂件 ' + (t.ornament_count || 0) + ' 个</b></div>';
      }).join('') : '<div class="xt-empty">还没有树上榜</div>') + '</div>';
    shell('荣耀墙', html, { nav: 'home' });
    layer.querySelectorAll('.xt-glory-row').forEach(function (el) { el.onclick = function () { openTree(el.dataset.code); }; });
  }).catch(function (e) { toast(e.message); });
}
var copyCache = null;
function openCopywriting(pickCb) {
  shell('热门文案', '<div class="xt-empty">正在翻文案库…</div>', { nav: 'copy' });
  req('/copywriting').then(function (d) {
    copyCache = d.list;
    var html = '<div class="xt-card"><h3>热门祝福文案</h3><p class="xt-dim">点一条就能复制' + (pickCb ? '，或直接填进祝福框' : '') + '</p>' +
      d.list.map(function (s, i) {
        return '<div class="xt-copy-row"><span style="flex:1">' + esc(s) + '</span><button class="xt-chip" data-copy="' + i + '">用这句</button></div>';
      }).join('') + '</div>';
    shell('热门文案', html, { nav: 'copy' });
    layer.querySelectorAll('[data-copy]').forEach(function (b) {
      b.onclick = function () {
        var text = copyCache[Number(b.dataset.copy)];
        if (pickCb) pickCb(text);
        else copyText(text, '文案已复制，去挂祝福吧');
        sfx('success');
      };
    });
  }).catch(function (e) { toast(e.message); });
}
function openWall() {
  shell('跨年留言', '<div class="xt-empty">正在打开留言墙…</div>', { nav: 'wall' });
  Promise.all([req('/wall'), tok() ? Promise.resolve(null) : req('/captcha').catch(function () { return null; })]).then(function (rs) {
    var d = rs[0], cap = rs[1];
    var html = '<div class="xt-scene xt-scene-mini xt-scene-photo">' + heroImg() + '<div class="xt-scene-shade"></div>' +
      '<div class="xt-scene-title">跨年留言墙</div><div class="xt-countbar">把今年的话留在这里，明年一起看</div></div>';
    html += '<div class="xt-card"><h3>写一句跨年留言</h3>' +
      '<input class="xt-input" id="xtWallNick" maxlength="20" placeholder="你的名字（可填真实昵称）">' +
      (tok() ? '' : '<p class="xt-nick-hint">游客留言会显示「游客」标识；站长、管理员、官方、10086 等保留昵称不能使用。</p>') +
      '<textarea class="xt-textarea" id="xtWallContent" maxlength="200" placeholder="写给明年的自己，或写给所有人…"></textarea>' +
      '<div class="xt-row"><span class="xt-dim" id="xtWallCount">0/200</span><span style="flex:1"></span><span>匿名</span>' +
      '<label class="xt-switch"><input type="checkbox" id="xtWallAnon"><i></i></label></div>' +
      (tok() ? '' : '<div class="xt-row" style="margin-top:10px"><span id="xtWallCapQ" class="xt-dim">算一算：' + esc(cap ? cap.question : '') + '</span>' +
        '<input class="xt-input" id="xtWallCapA" inputmode="numeric" placeholder="答案" style="flex:1;margin:0"></div>') +
      (tok() ? '<div class="xt-row" style="margin-top:10px"><select class="xt-input" id="xtWallMedia" style="flex:1;margin:0"><option value="0">不带挂件</option></select><span class="xt-dim">可带图/视频/音乐，审核通过后显示</span></div>' : '') +
      '<div style="height:12px"></div><button class="xt-btn xt-btn-red" id="xtWallSend">贴上留言墙</button></div>';
    html += '<div id="xtWallList">' + (d.list.length ? d.list.map(wallHtml).join('') : '<div class="xt-empty">墙上还空着，来贴第一句</div>') + '</div>';
    shell('跨年留言', html, { nav: 'wall' });
    var capId = cap ? cap.id : '';
    function loadCap() { if (!tok()) req('/captcha').then(function (c) { capId = c.id; if ($('xtWallCapQ')) $('xtWallCapQ').textContent = '算一算：' + c.question; }).catch(function () {}); }
    $('xtWallContent').oninput = function () { $('xtWallCount').textContent = this.value.length + '/200'; };
    $('xtWallSend').onclick = function (ev) {
      var content = $('xtWallContent').value.trim();
      if (!content) { toast('先写一句留言'); sfx('error'); return; }
      var btn = this; btn.disabled = true;
      req('/wall', { method: 'POST', body: { nickname: $('xtWallNick').value.trim(), content: content, anon: $('xtWallAnon').checked, mediaId: $('xtWallMedia') ? Number($('xtWallMedia').value) : 0, captcha_id: capId, captcha_answer: $('xtWallCapA') ? $('xtWallCapA').value.trim() : '' } })
        .then(function (m) {
          sparkle(ev.clientX || innerWidth / 2, ev.clientY || innerHeight / 2); sfx('success'); buzz(22); toast('留言贴上墙啦');
          $('xtWallContent').value = ''; $('xtWallCount').textContent = '0/200';
          var box = $('xtWallList'); if (box.querySelector('.xt-empty')) box.innerHTML = '';
          box.insertAdjacentHTML('afterbegin', wallHtml(m)); bindWallLikes(); loadCap();
        }).catch(function (e) { toast(e.message); sfx('error'); loadCap(); }).finally(function () { btn.disabled = false; });
    };
    bindWallLikes();
    if (tok() && $('xtWallMedia')) req('/media/list').then(function (r) {
      var sel = $('xtWallMedia'); if (!sel) return;
      (r.list || []).forEach(function (m) {
        var o = document.createElement('option'); o.value = m.id;
        o.textContent = ({ img: '图片', video: '视频', audio: '音乐' }[m.kind] || m.kind) + '挂件 #' + m.id + (m.status === 'ok' ? '（已通过）' : '（待审核）');
        sel.appendChild(o);
      });
    }).catch(function () {});
  }).catch(function (e) { shell('跨年留言', '<div class="xt-empty">' + esc(e.message) + '</div>', { nav: 'wall' }); });
}
function wallHtml(m) {
  var time = new Date(m.created_at);
  var ts = (time.getMonth() + 1) + '/' + time.getDate() + ' ' + String(time.getHours()).padStart(2, '0') + ':' + String(time.getMinutes()).padStart(2, '0');
  return '<div class="xt-msg" data-wid="' + m.id + '"><div><span class="xt-mname">' + esc(m.nickname) + '</span>' + guestBadge(m) +
    '<span class="xt-mtime">' + ts + '</span></div><div class="xt-mbody">' + esc(m.content) + '</div>' +
    (m.media ? mediaPlayerHtml({ media: m.media }) : '') +
    '<div class="xt-macts"><button data-wlike>赞 ' + (m.likes || 0) + '</button>' +
    (m.can_delete ? '<button data-wdel>删除</button>' : '') + '</div></div>';
}
function bindWallLikes() {
  layer.querySelectorAll('[data-wlike]').forEach(function (b) {
    if (b.dataset.bound) return; b.dataset.bound = '1';
    b.onclick = function () {
      if (b.disabled) return; b.disabled = true; // 防连点；服务端同人只计一次兜底
      var id = b.closest('[data-wid]').dataset.wid;
      req('/wall/' + id + '/like', { method: 'POST', body: {} }).then(function (r) {
        b.textContent = '赞 ' + r.likes; sfx('click');
        if (r.already) toast('已经赞过啦');
      }).catch(function (e) { b.disabled = false; toast(e.message); });
    };
  });
  layer.querySelectorAll('[data-wdel]').forEach(function (b) {
    if (b.dataset.bound) return; b.dataset.bound = '1';
    b.onclick = async function () {
      if (!(await window.confirm('删除这条留言？'))) return;
      var box = b.closest('[data-wid]');
      req('/wall/' + box.dataset.wid, { method: 'DELETE' }).then(function () {
        toast('已删除'); box.remove();
      }).catch(function (e) { toast(e.message); });
    };
  });
}
function settingsHtml() {
  function sw(id, label, on) {
    return '<div class="xt-row xt-set-row"><span style="flex:1">' + label + '</span>' +
      '<label class="xt-switch"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><i></i></label></div>';
  }
  return '<div class="xt-card"><h3>声音与震动设置</h3>' +
    sw('xtSetSfx', '音效（点击/挂树铃铛/解锁）', prefs.sfx) +
    sw('xtSetMusic', '背景音乐', prefs.music) +
    sw('xtSetVibrate', '震动反馈（轻震）', prefs.vibrate) +
    sw('xtSetSnow', '飘雪动画', prefs.snow) + '</div>';
}
function bindSettings() {
  var map = [['xtSetSfx', 'sfx'], ['xtSetMusic', 'music'], ['xtSetVibrate', 'vibrate'], ['xtSetSnow', 'snow']];
  map.forEach(function (pair) {
    var el = $(pair[0]); if (!el) return;
    el.onchange = function () {
      prefs[pair[1]] = el.checked; savePrefs();
      if (pair[1] === 'snow') { if (el.checked) startSnow(); else stopSnow(); }
      if (pair[1] === 'music' && !el.checked) musicStop();
      toast('设置保存好啦'); sfx('click'); buzz(12);
    };
  });
}
function openMinePage() {
  if (!tok()) {
    shell('我的', '<div class="xt-card"><h3>我的圣诞树</h3><p class="xt-dim">登录后就能种自己的树、装扮、改拆开时间。</p>' +
      '<button class="xt-btn xt-btn-red" id="xtGoLogin2">去登录 / 注册</button></div>' + settingsHtml(), { nav: 'mine' });
    $('xtGoLogin2').onclick = function () { closeLayer(); };
    bindSettings(); return;
  }
  shell('我的', '<div class="xt-empty">正在找你的树…</div>', { nav: 'mine' });
  req('/mine').then(function (d) {
    var html = '';
    if (d.tree) {
      html += '<div class="xt-card" style="text-align:center"><div class="xt-mine-tree">' + treeSvg(d.tree.skin || d.tree.theme, true) + '</div>' +
        '<h3>' + esc(d.tree.title) + '</h3><p class="xt-dim">收到 ' + d.tree.msg_count + ' 个祝福 · ' + esc(countdownText(d.tree)) + '</p>' +
        '<div class="xt-codebox"><span>邀请码</span><b>' + esc(d.tree.code) + '</b></div>' +
        '<div class="xt-row" style="justify-content:center"><button class="xt-btn xt-btn-red" id="xtOpenMine">打开我的树</button>' +
        '<button class="xt-btn ghost" id="xtPosterMine">悬念海报</button></div></div>';
    } else {
      html += '<div class="xt-card"><h3>你还没有圣诞树</h3><p class="xt-dim">种一棵，发链接给朋友挂祝福。</p>' +
        '<button class="xt-btn xt-btn-red" id="xtCreate2">种一棵我的圣诞树</button></div>';
    }
    html += musicHtml() + settingsHtml();
    shell('我的', html, { nav: 'mine' });
    bindMusic(); bindSettings();
    if ($('xtOpenMine')) $('xtOpenMine').onclick = function () { openTree(d.tree.code); };
    if ($('xtPosterMine')) $('xtPosterMine').onclick = function () { makePoster(d.tree); };
    if ($('xtCreate2')) $('xtCreate2').onclick = function () {
      req('/mine', { method: 'POST', body: {} }).then(function (r) { toast('你的圣诞树建好啦'); sfx('success'); openTree(r.tree.code); })
        .catch(function (e) { toast(e.message); });
    };
  }).catch(function (e) { toast(e.message); });
}
function musicHtml() {
  return '<div class="xt-music"><img class="xt-music-cover" src="' + XT_ASSET + 'music-cover.webp?v=1350" alt="圣诞音乐封面">' +
    '<span style="flex:1;min-width:0"><b id="xtMusicName">' + esc(musicName()) + '</b>' +
    '<span class="xt-music-sub">点播放才播 · 可在设置换歌/上传自己的音乐</span>' +
    '<span class="xt-music-track"><i id="xtMusicBar"></i></span></span>' +
    '<button class="xt-music-btn main" id="xtMusicPlay" aria-label="播放或暂停">' + (window.XCIcon?XCIcon(musicPlaying?'pause':'play',22):'') + '<small>' + (musicPlaying ? '暂停' : '播放') + '</small></button>' +
    '<button class="xt-music-btn" id="xtMusicNext" aria-label="下一首">' + (window.XCIcon?XCIcon('next',22):'') + '<small>下一首</small></button>' +
    '<button class="xt-music-btn" id="xtMusicSet" aria-label="音乐设置">' + (window.XCIcon?XCIcon('settings',22):'') + '<small>设置</small></button></div>';
}
function loadServerMusic(){ req('/config').then(function(d){ serverMusic=d.music||null; if(!serverMusic)return;
  /* v1.23.40 后台换歌同步前台：后台曲目签名变了就覆盖本地偏好（旧版被本地 prefs 挡住，后台上传前台没反应） */
  var sig=[serverMusic.enabled?1:0,serverMusic.track,serverMusic.custom?serverMusic.custom.id:'',serverMusic.custom?serverMusic.custom.name:''].join('|');
  var changed=localStorage.getItem('xc_tree_server_music_sig')!==sig;
  if(!serverMusic.enabled){prefs.music=false; if(musicPlaying)musicStop();}
  else if(changed||!localStorage.getItem('xc_tree_prefs')){
    if(serverMusic.track==='custom'&&serverMusic.custom){prefs.customUrl=serverMusic.custom.url;prefs.customName=serverMusic.custom.name;prefs.track='custom';prefs.music=true;}
    else if(TRACKS[serverMusic.track]){prefs.track=serverMusic.track;prefs.music=true;}
    else if(serverMusic.track==='off'){prefs.music=false;}
    savePrefs(); if(musicPlaying)musicStart();
  }
  localStorage.setItem('xc_tree_server_music_sig',sig);
  updateMusicBtn(); }).catch(function(){}); }
function bindMusic() { loadServerMusic();
  if ($('xtMusicPlay')) $('xtMusicPlay').onclick = function () { musicPlaying ? musicStop() : musicStart(); };
  if ($('xtMusicNext')) $('xtMusicNext').onclick = musicNext;
  if ($('xtMusicSet')) $('xtMusicSet').onclick = function () {
    closeSheet();
    var ov = document.createElement('div'); ov.className = 'xt-sheet-ov'; ov.id = 'xtSheetOv';
    ov.innerHTML = '<div class="xt-sheet"><button class="xt-sheet-x" data-close>✕</button><h3>音乐与音效设置</h3>' +
      '<div class="xt-seg" id="xtTrackSeg">' + Object.keys(TRACKS).map(function (k) {
        return '<button data-track="' + k + '"' + (prefs.track === k ? ' class="on"' : '') + '>' + esc(TRACKS[k].name) + '</button>';
      }).join('') + '</div><div class="xt-label">我上传的音乐（无大小/时长限制，上传就能直接播放，不用审核）</div>' +
      
      '<input class="xt-input" id="xtMusicNameIn" maxlength="80" placeholder="给这首音乐起个名字（可空，默认用文件名）">' +
      '<label class="xt-btn xt-btn-red" style="display:block;text-align:center;margin:8px 0">上传我的音乐<input type="file" id="xtMusicUpload" accept="audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg,.opus,.ape,.aiff,.aif,.wma" hidden></label>' +
      '<div id="xtMyMusic" class="xt-dim">正在读取我上传的音乐…</div>' + settingsHtml() + '</div>';
    layer.appendChild(ov);
    requestAnimationFrame(function () { ov.classList.add('show'); });
    ov.onclick = function (e) { if (e.target === ov || e.target.closest('[data-close]')) closeSheet(); };
    ov.querySelectorAll('[data-track]').forEach(function (b) {
      b.onclick = function () {
        prefs.track = b.dataset.track; prefs.music = true; savePrefs();
        ov.querySelectorAll('[data-track]').forEach(function (x) { x.classList.toggle('on', x === b); });
        updateMusicBtn(); if (musicPlaying) musicStart();
        toast('已选：' + TRACKS[prefs.track].name);
      };
    });
    bindSettings();
    function loadMine(){ if(!tok()){ $('xtMyMusic').textContent='登录后可上传自己的音乐'; return; }
      req('/media/list?kind=audio').then(function(d){ var list=d.list||[];
        $('xtMyMusic').innerHTML=list.length?list.map(function(m){return '<button class="xt-chip" data-my-music="'+m.id+'" data-url="'+esc(m.url)+'" data-name="'+esc(m.orig_name||'我的音乐')+'">'+esc(m.orig_name||'我的音乐')+'（点一下播放）'+'</button>';}).join(' '):'还没有上传过，选个文件上传吧';
        ov.querySelectorAll('[data-my-music]').forEach(function(b){b.onclick=function(){prefs.track='custom';prefs.customUrl=b.dataset.url;prefs.customName=b.dataset.name;prefs.music=true;savePrefs();updateMusicBtn();if(musicPlaying)musicStart();toast('正在播放：'+prefs.customName); musicStart();};});
      }).catch(function(e){ $('xtMyMusic').textContent=e.message; }); }
    loadMine();
    if($('xtMusicUpload'))$('xtMusicUpload').onchange=function(){
      var f=this.files&&this.files[0]; if(!f)return;
      if(!tok()){toast('先登录再上传音乐');return;}
      
      /* v1.23.40 音乐无大小限制 */
      var fd=new FormData(); fd.append('file',f); fd.append('kind','audio'); var mName=(($('xtMusicNameIn')||{}).value||'').trim(); if(mName)fd.append('name',mName);
      var au=document.createElement('audio'); au.preload='metadata'; au.src=URL.createObjectURL(f);
      au.onloadedmetadata=au.onerror=function(){ fd.append('duration',String(au.duration||0));
        fetch('/api/tree1238/media/upload',{method:'POST',headers:{Authorization:'Bearer '+tok()},body:fd}).then(function(r){return r.json();}).then(function(j){
          if(j.code)throw new Error(j.msg||'上传失败');
          prefs.track='custom';prefs.customUrl=j.data.url;prefs.customName=(j.data&&j.data.orig_name)||mName||f.name;prefs.music=true;savePrefs();updateMusicBtn();
          toast('上传好啦，正在播放'); loadMine(); musicStart();
        }).catch(function(e){toast(e.message);}); };
    };
  };
}
/* ===== 单棵树（雪景+挂件分页+定时锁） ===== */
var PAGE_SIZE = 12;
function openTree(code) {
  code = String(code || '').trim().toUpperCase();
  shell('圣诞树', '<div class="xt-empty">正在打开这棵树…</div>', { nav: 'tree' });
  req('/by-code/' + encodeURIComponent(code)).then(function (d) {
    cur = { tree: d.tree, messages: d.messages, logged_in: d.logged_in, is_friend: d.is_friend, page: 0, selOrn: 'cat' };
    renderTree();
    if (d.tree.is_mine) req('/mine/seen', { method: 'POST', body: {} }).catch(function () {});
  }).catch(function (e) {
    shell('圣诞树', '<div class="xt-empty">' + esc(e.message) + '<br><br><button class="xt-btn ghost" id="xtBackHall">回大厅</button></div>', { nav: 'tree' });
    $('xtBackHall').onclick = openHall; sfx('error');
  });
}
function ornamentsHtml() {
  var list = cur.messages.slice(cur.page * PAGE_SIZE, cur.page * PAGE_SIZE + PAGE_SIZE);
  return list.map(function (m, i) {
    var face = (m.media || m.pending_reveal)
      ? '<span class="xt-orn-img xt-tree-media-orn">' + mediaFrameHtml(m) + '</span>'
      : '<span class="xt-orn-img">' + ornImg(m.ornament) + '</span>';
    return '<button class="xt-orn" data-orn-idx="' + (cur.page * PAGE_SIZE + i) + '" style="left:' + m.pos_x + '%;top:' + m.pos_y + '%" aria-label="' + esc(m.nickname) + (isGuestMsg(m) ? '（游客）' : '') + '挂的' + esc(m.ornament_name) + '">' +
      face + '<span class="xt-orn-tag">' + esc(m.pending_reveal ? '待揭晓' : m.nickname) + (m.pending_reveal ? '' : guestBadge(m)) + '</span></button>';
  }).join('');
}
function pageCount() { return Math.max(1, Math.ceil(cur.messages.length / PAGE_SIZE)); }
function renderTree() {
  var t = cur.tree, fest = t.festival === 'newyear' ? '新年' : '圣诞';
  var html = '<div class="xt-scene xt-scene-photo xt-bg-' + esc(t.bg || 'aurora') + '" id="xtScene">' + heroImg() +
    '<div class="xt-scene-shade"></div>' +
    '<div class="xt-scene-top">' +
    '<button class="xt-pill" id="xtTopMine">◐ 我的</button>' +
    '<button class="xt-pill" id="xtTopDress">✂ 装扮</button>' +
    '<button class="xt-pill" id="xtTopPhoto" aria-label="拍照海报">◎</button>' +
    '<button class="xt-pill" id="xtTopFriend" aria-label="好友">♟</button>' +
    '<button class="xt-pill" id="xtTopNotice" aria-label="通知">♩</button></div>' +
    '<button class="xt-glory-chip" id="xtGloryChip">✦ 荣耀墙</button>' +
    '<div class="xt-scene-title">' + esc(t.title) + '</div>' +
    '<button class="xt-countbar" id="xtCountdown" title="点这里改拆开时间">🎁 <span id="xtCountdownText">' + esc(countdownText(t)) + '</span></button>' +
    '<button class="xt-wall-chip" id="xtWallChip">✉ 跨年留言</button>' +
    '<button class="xt-self-chip" id="xtSelfChip">+ 写给自己</button>' +
    '<div class="xt-orn-layer" id="xtOrnLayer">' + ornamentsHtml() + '</div>' +
    '<button class="xt-sign" id="xtSignBtn">' + esc((t.custom_style && t.custom_style.sign) || (t.owner_name + '的树')) + '<br><b>收到 ' + t.msg_count + ' 个</b></button>' +
    '<div class="xt-pager"><button id="xtPagePrev" aria-label="上一页">‹</button><span id="xtPageLabel">' + (cur.page + 1) + ' / ' + pageCount() + '</span><button id="xtPageNext" aria-label="下一页">›</button></div>' +
    '</div>' +
    musicHtml() +
    '<div class="xt-flowcard">' +
    '<button data-flow="dress"><i class="fc-blue">🎁</i><b>装扮圣诞树</b><span>挂上祝福 ✓</span></button>' +
    '<button data-flow="msgs"><i class="fc-pink">♥</i><b>收到祝福</b><span>' + t.msg_count + '份心意</span></button>' +
    '<button data-flow="unlock"><i class="fc-purple">✉</i><b>' + (t.locked ? fmtTime(t.unlock_at) + '拆开' : '已经拆开') + '</b><span>' + (t.locked ? '到时揭晓' : '祝福都能看') + '</span></button>' +
    '<button data-flow="wall"><i class="fc-orange">✦</i><b>跨年再留念</b><span>生成回忆</span></button></div>' +
    '<div class="xt-bigbtns"><button class="xt-btn xt-btn-white" id="xtGiveBtn">♥ 给朋友送祝福<span>写张小卡片</span></button>' +
    '<button class="xt-btn xt-btn-red" id="xtInviteBtn">邀请朋友来挂祝福<span>一起点亮这棵树 ›</span></button></div>';
  html += '<p class="xt-greet" style="text-align:center;margin-top:12px">' + esc(t.greeting || (fest + '快乐')) +
    '<br><span class="xt-dim">树主 ' + esc(t.owner_name) + ' · ' + t.like_count + ' 个赞 · ' + t.views + ' 次围观 · 点树上挂件看祝福</span></p>';
  html += '<div class="xt-card"><div class="xt-row">' +
    '<button class="xt-btn" id="xtShare">复制邀请链接</button>' +
    '<button class="xt-btn ghost" id="xtPosterBtn">悬念海报</button>' +
    (t.is_mine ? '' : '<button class="xt-btn green" id="xtContact">' + (cur.is_friend ? '给树主发私信' : '加树主好友') + '</button>') +
    '</div><div class="xt-codebox"><span>邀请码</span><b>' + esc(t.code) + '</b><span class="xt-dim" style="font-size:12.5px">朋友输码也能进来</span></div></div>';
  if (t.is_mine) html += dressHtml(t);
  html += writeHtml(t);
  html += '<div class="xt-card"><h3>树上的祝福（' + cur.messages.length + '）</h3><div id="xtMsgs">' +
    (cur.messages.length ? cur.messages.map(function (m, i) { return msgHtml(m, i); }).join('')
      : '<div class="xt-empty">树上还空着，来挂第一个祝福吧</div>') + '</div></div>';
  html += '<div style="text-align:center;margin-top:16px"><button class="xt-btn ghost" id="xtHallBtn">去圣诞树大厅逛逛</button></div>';
  shell(t.title, html, { nav: 'tree', theme: t.theme, bg: t.bg });
  bindMusic(); bindTreeActs(); bindWrite(); bindMsgActs();
  if (countdownTimer) clearInterval(countdownTimer);
  countdownTimer = setInterval(function () {
    var el = $('xtCountdownText'); if (!el || !cur) { clearInterval(countdownTimer); return; }
    var wasLocked = cur.tree.locked;
    cur.tree.locked = cur.tree.unlock_mode === 'timed' && cur.tree.unlock_at > Date.now();
    el.textContent = countdownText(cur.tree);
    if (wasLocked && !cur.tree.locked) { sfx('unlock'); buzz(40); toast('拆开时间到啦，祝福都能看啦'); openTree(cur.tree.code); }
  }, 1000);
}
function dressHtml(t) {
  function seg(id, items, curVal) {
    return '<div class="xt-seg" id="' + id + '">' + items.map(function (x) {
      return '<button data-v="' + x[0] + '"' + (curVal === x[0] ? ' class="on"' : '') + '>' + x[1] + '</button>';
    }).join('') + '</div>';
  }
  return '<div class="xt-card" id="xtDressCard"><h3>装扮我的树（全部自己定）</h3>' +
    '<input class="xt-input" id="xtTitle" maxlength="30" value="' + esc(t.title) + '" placeholder="树的名字">' +
    '<input class="xt-input" id="xtGreet" maxlength="80" value="' + esc(t.greeting) + '" placeholder="给朋友的一句话">' +
    '<div class="xt-label">拆开方式</div>' +
    seg('xtUnlockMode', [['timed', '定时拆开'], ['immediate', '立即拆开'], ['open', '永不上锁']], t.unlock_mode) +
    '<div id="xtUnlockTimeWrap"><div class="xt-label">拆开时间（年月日时分自己选）</div>' +
    '<input class="xt-input" type="datetime-local" id="xtUnlockAt" value="' + toLocalInput(t.unlock_at || Date.now()) + '">' +
    '<div class="xt-seg"><button data-quick="christmas-eve">平安夜 20:00</button><button data-quick="newyear">跨年 0:00</button>' +
    '<button data-quick="tomorrow">明天这个时候</button></div>' +
    '<p class="xt-dim">改完保存，倒计时和锁定立刻按新时间走。没到时间，朋友只能看到挂件和字数，看不到正文。</p></div>' +
    '<div class="xt-label">树皮肤</div>' +
    seg('xtSkin', [['classic', '经典绿'], ['snowy', '积雪'], ['gold', '暖金'], ['pink', '粉夜'], ['ice', '冰蓝'], ['purple', '紫夜']], t.skin) +
    '<div class="xt-label">背景</div>' +
    seg('xtBg', [['aurora', '极光夜空'], ['night', '深蓝夜'], ['rose', '粉霞'], ['ocean', '深海'], ['gold', '暖金夜']], t.bg) +
    '<div class="xt-label">主题色</div>' +
    seg('xtThemes', [['classic', '经典绿'], ['gold', '暖金'], ['purple', '紫夜'], ['pink', '粉夜'], ['ice', '冰蓝']], t.theme) +
    '<div class="xt-label">节日文案</div>' +
    seg('xtFest', [['christmas', '圣诞快乐'], ['newyear', '新年快乐']], t.festival) +
    '<div class="xt-label">背景音乐</div>' +
    seg('xtMusicSel', [['jingle', '铃儿响叮当'], ['silent', '平安夜'], ['wish', '圣诞愿望'], ['off', '关闭音乐']], t.music) +
    '<div class="xt-label">自定义树样式（不改字体）</div>' +
    '<div class="xt-row"><span>金环颜色</span><input type="color" id="xtCustomRing" value="' + esc((t.custom_style && t.custom_style.ring) || '#d97706') + '">' +
    '<span>强调色</span><input type="color" id="xtCustomAccent" value="' + esc((t.custom_style && t.custom_style.accent) || '#e8b44a') + '">' +
    '<span>飘雪</span><label class="xt-switch"><input type="checkbox" id="xtCustomSnow"' + (!t.custom_style || t.custom_style.snow !== false ? ' checked' : '') + '><i></i></label></div>' +
    '<input class="xt-input" id="xtCustomSign" maxlength="12" placeholder="木牌小字（可空）" value="' + esc((t.custom_style && t.custom_style.sign) || '') + '">' +
    '<div class="xt-row"><span style="flex:1">在大厅公开这棵树</span><label class="xt-switch"><input type="checkbox" id="xtPublic"' + (t.is_public ? ' checked' : '') + '><i></i></label></div>' +
    '<div style="height:12px"></div><button class="xt-btn xt-btn-red" id="xtSaveDress">保存装扮</button></div>';
}
/* ===== v1.23.30 多媒体挂件（视频当挂件/选完即传/定时挂上） ===== */
var mediaState = { tab: 'builtin', list: [], quota: null, selId: 0, loaded: false };
function svgIco(name) { return (window.TreeMedia && TreeMedia.ICON && TreeMedia.ICON[name]) || ''; }
function mediaFrameHtml(m, cls) {
  var pending = m && m.pending_reveal;
  var inner = '';
  if (m && m.media) {
    if (m.media.kind === 'audio') inner = svgIco('music');
    else inner = '<img src="' + esc(m.media.thumb || m.media.url) + '" alt="" loading="lazy">' + (m.media.kind === 'video' ? '<span style="position:absolute;inset:0;display:grid;place-items:center;color:#fff">' + svgIco('play') + '</span>' : '');
  } else if (m && m.kind) {
    if (m.kind === 'audio') inner = svgIco('music');
    else inner = '<img src="' + esc(m.thumb || m.url) + '" alt="" loading="lazy">' + (m.kind === 'video' ? '<span style="position:absolute;inset:0;display:grid;place-items:center;color:#fff">' + svgIco('play') + '</span>' : '');
  }
  return '<span class="xt-orn-frame' + (pending ? ' pending-reveal' : '') + ' ' + (cls || '') + '"><span class="core">' + inner + '</span></span>';
}
function mediaTabsHtml() {
  return '<div class="xt-media-tabs" id="xtMediaTabs">' +
    '<button data-mtab="builtin" class="' + (mediaState.tab === 'builtin' ? 'on' : '') + '">' + svgIco('image') + '内置</button>' +
    '<button data-mtab="mine" class="' + (mediaState.tab === 'mine' ? 'on' : '') + '">' + svgIco('video') + '我上传的</button>' +
    '<button data-mtab="music" class="' + (mediaState.tab === 'music' ? 'on' : '') + '">' + svgIco('music') + '音乐</button></div>' +
    '<div id="xtMediaPane"></div>';
}
function quotaText() {
  if (!mediaState.quota) return '';
  var q = mediaState.quota;
  return '配额：图片剩 ' + q.img.left + '/' + q.img.max + ' · 视频剩 ' + q.video.left + '/' + q.video.max + ' · 音乐不限量';
}
function renderMediaPane() {
  var pane = $('xtMediaPane'); if (!pane) return;
  layer.querySelectorAll('#xtMediaTabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.mtab === mediaState.tab); });
  var pick = $('xtOrnPick');
  if (mediaState.tab === 'builtin') {
    if (pick) pick.style.display = '';
    pane.innerHTML = '<p class="xt-dim">内置挂件和你上传的照片、视频、音乐用同一个金色圆框。</p>';
    return;
  }
  if (pick) pick.style.display = 'none';
  if (!tok()) {
    pane.innerHTML = '<div class="xt-glass"><p class="xt-dim">登录后才能上传照片、视频、音乐挂件。上传后先审核，通过后朋友才能看到。</p></div>';
    return;
  }
  var isMusic = mediaState.tab === 'music';
  var list = mediaState.list.filter(function (m) { return isMusic ? m.kind === 'audio' : m.kind !== 'audio'; });
  var html = '<div class="xt-row"><button class="xt-btn" id="xtMediaUploadBtn">' + (isMusic ? '传音乐' : '传照片/视频') + '</button>' +
    '<span class="xt-dim" id="xtQuotaText">' + esc(quotaText()) + '</span></div>' +
    '<input type="file" id="xtMediaFile" accept="' + (isMusic ? 'audio/*' : 'image/*,video/*') + '" style="display:none">' +
    (isMusic ? '<label class="xt-row" style="margin-top:8px"><input type="checkbox" id="xtMusicRights"> <span class="xt-dim">我确认有权使用这首音乐</span></label>' : '') +
    '<p class="xt-dim">选完立刻上传，不用等：图片压到 800px，视频最多 15 秒当挂件不当背景，音乐无大小/时长限制上传直接播。照片视频审核通过后朋友才能看到。</p>' +
    '<div class="xt-media-grid" id="xtMediaGrid">' +
    (list.length ? list.map(function (m) {
      var st = m.status === 'ok' ? '已通过' : (m.status === 'reject' ? '未通过' : '待审核');
      return '<button class="xt-media-cell' + (mediaState.selId === m.id ? ' on' : '') + '" data-media-id="' + m.id + '">' +
        mediaFrameHtml(m) + '<span class="xt-media-status ' + m.status + '">' + st + '</span></button>';
    }).join('') : '<p class="xt-dim">还没有上传过，点上面传一个吧</p>') +
    '</div>';
  pane.innerHTML = html;
  $('xtMediaUploadBtn').onclick = function () {
    if (isMusic && !$('xtMusicRights').checked) { toast('先勾选确认有权使用这首音乐'); return; }
    $('xtMediaFile').click();
  };
  $('xtMediaFile').onchange = function () {
    var file = this.files && this.files[0]; this.value = '';
    if (!file) return;
    if (!window.TreeMedia) { toast('挂件组件加载中，稍后再试'); return; }
    var grid = $('xtMediaGrid');
    var cell = document.createElement('div');
    cell.className = 'xt-media-cell';
    cell.innerHTML = '<span class="xt-orn-frame"><span class="core">' + svgIco(isMusic ? 'music' : 'image') + '</span></span><span class="xt-media-status">上传中</span><span class="xt-media-prog"><i></i></span>';
    if (grid) grid.insertBefore(cell, grid.firstChild);
    var bar = cell.querySelector('.xt-media-prog i');
    TreeMedia.readFile(file).then(function (item) {
      if (item.preview && item.kind !== 'audio') cell.querySelector('.core').innerHTML = '<img src="' + item.preview + '" alt="">';
      return TreeMedia.upload(item, {
        endpoint: '/api/tree1238/media/upload', token: tok(),
        onProgress: function (p) { if (bar) bar.style.width = p + '%'; },
      });
    }).then(function (r) {
      toast(r.status === 'ok' ? '上传好啦' : '上传好啦，审核通过后朋友才能看到');
      mediaState.selId = r.id || r.mediaId;
      mediaState.tab = r.kind === 'audio' ? 'music' : 'mine';
      return loadMediaList(true);
    }).catch(function (e) {
      toast(e.message); sfx('error');
      if (cell.parentNode) cell.remove();
    });
  };
  pane.querySelectorAll('[data-media-id]').forEach(function (b) {
    b.onclick = function () {
      var id = Number(b.dataset.mediaId);
      mediaState.selId = mediaState.selId === id ? 0 : id;
      renderMediaPane();
      toast(mediaState.selId ? '已选这个挂件，写好祝福挂上树' : '已取消选择挂件');
    };
  });
}
function loadMediaList(rerender) {
  if (!tok()) { if (rerender) renderMediaPane(); return Promise.resolve(); }
  return req('/media/list').then(function (d) {
    mediaState.list = d.list || []; mediaState.quota = d.quota; mediaState.loaded = true;
    if (rerender) renderMediaPane();
  }).catch(function () {});
}
function bindMediaTabs() {
  mediaState = { tab: 'builtin', list: mediaState.list || [], quota: mediaState.quota, selId: 0, loaded: mediaState.loaded };
  layer.querySelectorAll('#xtMediaTabs button').forEach(function (b) {
    b.onclick = function () {
      mediaState.tab = b.dataset.mtab;
      renderMediaPane();
      if (mediaState.tab !== 'builtin') loadMediaList(true);
    };
  });
  renderMediaPane();
}
function mediaPlayerHtml(m) {
  if (!m || !m.media) return '';
  if (m.pending_reveal) return '<div class="xt-glass"><b>待揭晓</b><p class="xt-dim">还没到时间，' + fmtTime(m.reveal_at) + ' 才能看这个挂件。</p></div>';
  var md = m.media;
  var note = m.media_pending ? '<p class="xt-dim">挂件审核中，通过后朋友才能看到。</p>' : '';
  if (md.kind === 'video') return '<video class="xt-sheet-media" src="' + esc(md.url) + '" poster="' + esc(md.thumb || '') + '" controls preload="none" playsinline></video>' + note;
  if (md.kind === 'audio') return '<div class="xt-glass">' + mediaFrameHtml(m) + '<audio src="' + esc(md.url) + '" controls preload="none" style="width:100%;margin-top:10px"></audio></div>' + note;
  return '<img class="xt-sheet-media" src="' + esc(md.url) + '" alt="挂件图片">' + note;
}

function writeHtml(t) {
  var fest = t.festival === 'newyear' ? '新年' : '圣诞';
  return '<div class="xt-card" id="xtWriteCard"><h3>选个挂件，把祝福挂上树</h3>' + mediaTabsHtml() +
    '<div class="xt-orn-pick" id="xtOrnPick">' + ORNAMENTS.map(function (o) {
      return '<button data-orn="' + o[0] + '"' + (cur.selOrn === o[0] ? ' class="on"' : '') + '><span>' + ornImg(o[0]) + '</span>' + o[1] + '</button>';
    }).join('') + '</div>' +
    '<input class="xt-input" id="xtNick" maxlength="20" placeholder="你的名字（可填真实昵称，朋友一眼认出你）">' +
    (cur.logged_in ? '' : '<p class="xt-nick-hint">游客留言会显示「游客」标识；站长、管理员、官方、10086 等保留昵称不能使用。</p>') +
    '<textarea class="xt-textarea" id="xtContent" maxlength="200" placeholder="写一句' + fest + '祝福…"></textarea>' +
    '<div class="xt-row"><button class="xt-chip" id="xtCopyBtn">热门文案</button>' +
    '<span class="xt-dim" id="xtCharCount">0/200</span><span style="flex:1"></span><span>匿名留言</span>' +
    '<label class="xt-switch"><input type="checkbox" id="xtAnon"><i></i></label></div>' +
    (cur.logged_in ? '' : '<div class="xt-row" style="margin-top:10px"><span id="xtCapQ" class="xt-dim">验证码加载中…</span>' +
      '<input class="xt-input" id="xtCapA" inputmode="numeric" placeholder="答案" style="flex:1;margin:0"></div>') +
    '<div class="xt-row" style="margin-top:10px"><span style="flex:1">定时挂上（到时间才揭晓）</span><label class="xt-switch"><input type="checkbox" id="xtRevealOn"><i></i></label></div>' +
    '<input class="xt-input" type="datetime-local" id="xtRevealAt" style="display:none">' +
    '<div style="height:12px"></div><button class="xt-btn xt-btn-red" id="xtSend" style="width:100%">挂上祝福</button>' +
    (cur.logged_in ? '' : '<p class="xt-dim" style="margin:12px 0 0">不用登录也能挂祝福。注册小聊后可以加树主好友、种自己的树，还有新人奖励。</p>' +
      '<button class="xt-btn green" id="xtReg" style="margin-top:8px">注册小聊，联系树主</button>') +
    '</div>';
}
function msgHtml(m, i) {
  var time = new Date(m.created_at);
  var ts = (time.getMonth() + 1) + '/' + time.getDate() + ' ' + String(time.getHours()).padStart(2, '0') + ':' + String(time.getMinutes()).padStart(2, '0');
  var body = m.pending_reveal && m.locked
    ? '<div class="xt-locked-body">待揭晓 · 还没到时间，' + fmtTime(m.reveal_at) + ' 才能看</div>'
    : m.locked
    ? '<div class="xt-locked-body">TA 写了 ' + m.char_count + ' 个字 · ' + fmtTime(cur.tree.unlock_at) + ' 才能拆开看留言</div>'
    : '<div class="xt-mbody">' + esc(m.content) + '</div>' + mediaPlayerHtml(m) +
      (m.reply ? '<div class="xt-reply">树主回复：' + esc(m.reply) + '</div>' : '');
  return '<div class="xt-msg" data-mid="' + m.id + '" data-idx="' + i + '">' +
     '<div class="xt-msg-head"><span class="xt-msg-orn">' + ((m.media || m.pending_reveal) ? mediaFrameHtml(m) : ornImg(m.ornament)) + '</span>' +
    '<span class="xt-mname">' + esc(m.nickname) + ' 挂的' + esc(m.ornament_name) + '</span>' + guestBadge(m) + '<span class="xt-mtime">' + ts + '</span></div>' +
    body +
    '<div class="xt-macts"><button data-act="open">打开</button><button data-act="like">赞 ' + (m.likes || 0) + '</button>' +
    '<button data-act="back">回挂一个</button>' +
    (cur.tree.is_mine && !m.locked ? '<button data-act="reply">回复</button>' : '') +
    (m.can_delete ? '<button data-act="del">删除</button>' : '') +
    (m.can_block ? '<button data-act="block">拉黑留言者</button>' : '') +
    '</div></div>';
}
function scrollToId(id) {
  var el = $(id); if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function bindTreeActs() {
  var t = cur.tree;
  $('xtTopMine').onclick = openMinePage;
  $('xtTopDress').onclick = function () {
    if (t.is_mine) scrollToId('xtDressCard');
    else if (tok()) req('/mine').then(function (d) { if (d.tree) openTree(d.tree.code); else toast('先种一棵自己的树再装扮'); }).catch(function (e) { toast(e.message); });
    else toast('登录后种自己的树就能装扮');
  };
  $('xtTopPhoto').onclick = function () { makePoster(t); };
  $('xtPosterBtn').onclick = function () { makePoster(t); };
  $('xtTopFriend').onclick = function () { if ($('xtContact')) $('xtContact').click(); else openHall(); };
  $('xtTopNotice').onclick = function () {
    if (!tok()) { toast('登录后能收到新祝福通知'); return; }
    req('/mine').then(function (d) {
      toast(d.unread ? '你有 ' + d.unread + ' 条新祝福' : '暂时没有新祝福');
      if (d.tree && d.tree.code !== t.code) openTree(d.tree.code);
    }).catch(function (e) { toast(e.message); });
  };
  $('xtGloryChip').onclick = openGlory;
  $('xtWallChip').onclick = openWall;
  $('xtSelfChip').onclick = function () {
    if (t.is_mine) { scrollToId('xtWriteCard'); setTimeout(function () { var c = $('xtContent'); if (c) c.focus(); }, 450); }
    else if (tok()) req('/mine', { method: 'POST', body: {} }).then(function (r) { openTree(r.tree.code); }).catch(function (e) { toast(e.message); });
    else toast('登录后就能写给自己啦');
  };
  $('xtGiveBtn').onclick = function () { scrollToId('xtWriteCard'); };
  $('xtInviteBtn').onclick = function () { $('xtShare').click(); };
  $('xtShare').onclick = function () {
    var text = '来我的圣诞树挂祝福吧，点链接就能留言：' + shareLink(t.code) + '（邀请码 ' + t.code + '）';
    if (navigator.share) navigator.share({ title: t.title, text: text, url: shareLink(t.code) }).catch(function () { copyText(text, '邀请文案已复制'); });
    else copyText(text, '邀请文案已复制，发给朋友吧');
    sfx('success');
  };
  $('xtHallBtn').onclick = openHall;
  $('xtCountdown').onclick = function () {
    if (t.is_mine) { scrollToId('xtDressCard'); setTimeout(function () { var u = $('xtUnlockAt'); if (u) u.focus(); }, 500); toast('在这里改拆开的年月日时分'); }
    else toast(t.locked ? ('拆开时间是树主定的：' + fmtTime(t.unlock_at)) : '这棵树的祝福已经拆开啦');
  };
  $('xtSignBtn').onclick = function () { scrollToId('xtMsgs'); };
  layer.querySelectorAll('[data-flow]').forEach(function (b) {
    b.onclick = function () {
      var f = b.dataset.flow;
      if (f === 'dress') $('xtTopDress').click();
      else if (f === 'msgs') scrollToId('xtMsgs');
      else if (f === 'unlock') $('xtCountdown').click();
      else if (f === 'wall') openWall();
    };
  });
  if ($('xtContact')) $('xtContact').onclick = function () {
    if (!tok()) { goRegister(t.code); return; }
    if (cur.is_friend) {
      closeLayer();
      if (typeof window.openChat === 'function') window.openChat('user', t.owner_id);
      else toast('已是好友，去消息列表找树主聊天吧');
      return;
    }
    this.disabled = true;
    req('/by-code/' + t.code + '/contact', { method: 'POST', body: {} }).then(function (r) {
      toast(r.status === 'friend' ? '已经和树主成为好友啦' : '好友申请已发出，等树主通过'); sfx('success');
    }).catch(function (e) { toast(e.message); sfx('error'); });
  };
  if ($('xtReg')) $('xtReg').onclick = function () { goRegister(t.code); };
  /* 分页 + 左右滑动 */
  function setPage(p) {
    var pc = pageCount();
    p = Math.max(0, Math.min(pc - 1, p));
    if (p === cur.page) { buzz(10); return; }
    cur.page = p; sfx('page');
    var layerEl = $('xtOrnLayer');
    layerEl.classList.add('xt-page-anim');
    layerEl.innerHTML = ornamentsHtml();
    $('xtPageLabel').textContent = (p + 1) + ' / ' + pc;
    bindOrnaments();
    setTimeout(function () { layerEl.classList.remove('xt-page-anim'); }, 380);
  }
  $('xtPagePrev').onclick = function () { setPage(cur.page - 1); };
  $('xtPageNext').onclick = function () { setPage(cur.page + 1); };
  var area = $('xtScene'), sx = 0, dx = 0;
  area.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; dx = 0; }, { passive: true });
  area.addEventListener('touchmove', function (e) {
    dx = e.touches[0].clientX - sx;
    var el = $('xtOrnLayer');
    if (el) el.style.transform = 'translateX(' + Math.max(-70, Math.min(70, dx * 0.55)) + 'px)';
  }, { passive: true });
  area.addEventListener('touchend', function () {
    var el = $('xtOrnLayer'); if (el) el.style.transform = '';
    if (dx < -55) setPage(cur.page + 1);
    else if (dx > 55) setPage(cur.page - 1);
  });
  bindOrnaments();
  if (t.is_mine) bindDress();
}
function bindOrnaments() {
  layer.querySelectorAll('[data-orn-idx]').forEach(function (el) {
    el.onclick = function () {
      el.classList.add('xt-orn-pop'); buzz(14); sfx('open');
      setTimeout(function () { el.classList.remove('xt-orn-pop'); }, 320);
      openMsgSheet(Number(el.dataset.ornIdx));
    };
  });
}
function bindDress() {
  var t = cur.tree;
  var sel = { unlock_mode: t.unlock_mode, skin: t.skin, bg: t.bg, theme: t.theme, festival: t.festival, music: t.music };
  [['xtUnlockMode', 'unlock_mode'], ['xtSkin', 'skin'], ['xtBg', 'bg'], ['xtThemes', 'theme'], ['xtFest', 'festival'], ['xtMusicSel', 'music']].forEach(function (pair) {
    var box = $(pair[0]); if (!box) return;
    box.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        sel[pair[1]] = b.dataset.v;
        box.querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
        if (pair[1] === 'unlock_mode') $('xtUnlockTimeWrap').style.display = sel.unlock_mode === 'timed' ? '' : 'none';
      };
    });
  });
  if (sel.unlock_mode !== 'timed') $('xtUnlockTimeWrap').style.display = 'none';
  layer.querySelectorAll('[data-quick]').forEach(function (b) {
    b.onclick = function () {
      var now = new Date(), d;
      if (b.dataset.quick === 'christmas-eve') { d = new Date(now.getFullYear(), 11, 24, 20, 0); if (d < now) d.setFullYear(d.getFullYear() + 1); }
      else if (b.dataset.quick === 'newyear') d = new Date(now.getFullYear() + 1, 0, 1, 0, 0);
      else d = new Date(Date.now() + 86400000);
      $('xtUnlockAt').value = toLocalInput(d.getTime());
      toast('拆开时间已设为 ' + fmtTime(d.getTime()));
    };
  });
  $('xtSaveDress').onclick = function () {
    var body = {
      title: $('xtTitle').value.trim(), greeting: $('xtGreet').value.trim(),
      theme: sel.theme, festival: sel.festival, is_public: $('xtPublic').checked,
      unlock_mode: sel.unlock_mode, skin: sel.skin, bg: sel.bg, music: sel.music,
      custom_style: { ring: $('xtCustomRing') ? $('xtCustomRing').value : '#d97706', accent: $('xtCustomAccent') ? $('xtCustomAccent').value : '#e8b44a', snow: $('xtCustomSnow') ? $('xtCustomSnow').checked : true, sign: $('xtCustomSign') ? $('xtCustomSign').value.trim() : '' },
    };
    if (sel.unlock_mode === 'timed') {
      var v = $('xtUnlockAt').value;
      if (!v) { toast('先选拆开的年月日时分'); sfx('error'); return; }
      body.unlock_at = new Date(v).getTime();
    }
    if (sel.music !== 'off') { prefs.track = sel.music; prefs.music = true; savePrefs(); }
    req('/mine', { method: 'PUT', body: body }).then(function (r) {
      toast('装扮保存好啦，倒计时已按新时间走'); sfx('success'); buzz(22);
      openTree(r.tree.code);
    }).catch(function (e) { toast(e.message); sfx('error'); });
  };
}
function bindWrite() {
  var t = cur.tree;
  bindMediaTabs();
  if ($('xtRevealOn')) $('xtRevealOn').onchange = function () { $('xtRevealAt').style.display = this.checked ? '' : 'none'; };
  layer.querySelectorAll('#xtOrnPick button').forEach(function (b) {
    b.onclick = function () {
      cur.selOrn = b.dataset.orn; buzz(12);
      layer.querySelectorAll('#xtOrnPick button').forEach(function (x) { x.classList.toggle('on', x === b); });
    };
  });
  $('xtContent').oninput = function () {
    var n = this.value.length;
    $('xtCharCount').textContent = n + '/200';
    $('xtCharCount').style.color = n >= 190 ? '#ffb3c1' : '';
  };
  $('xtCopyBtn').onclick = function () {
    openCopywriting(function (text) {
      openTree(t.code);
      setTimeout(function () {
        var c = $('xtContent'); if (c) { c.value = text; c.dispatchEvent(new Event('input')); }
        scrollToId('xtWriteCard');
      }, 700);
    });
  };
  var capId = '';
  function loadCap() {
    if (cur.logged_in) return;
    req('/captcha').then(function (c) { capId = c.id; if ($('xtCapQ')) $('xtCapQ').textContent = '算一算：' + c.question; }).catch(function () {});
  }
  loadCap();
  $('xtSend').onclick = function (ev) {
    var content = $('xtContent').value.trim();
    if (!content) { toast('先写一句祝福'); sfx('error'); buzz(20); return; }
    var btn = this; btn.disabled = true;
    req('/by-code/' + t.code + '/messages', {
      method: 'POST',
      body: {
        nickname: $('xtNick').value.trim(), content: content, anon: $('xtAnon').checked,
        ornament: cur.selOrn, device: deviceId(), mediaId: mediaState.selId || 0,
        revealAt: ($('xtRevealOn') && $('xtRevealOn').checked && $('xtRevealAt').value) ? new Date($('xtRevealAt').value).getTime() : 0,
        captcha_id: capId, captcha_answer: $('xtCapA') ? $('xtCapA').value.trim() : '',
      },
    }).then(function (r) {
      flyOrnament(cur.selOrn, ev);
      sfx('hang'); buzz(30);
      sparkle(ev.clientX || innerWidth / 2, ev.clientY || innerHeight / 2);
      toast(r.message && r.message.pending_reveal ? '祝福已定时挂上，' + fmtTime(r.message.reveal_at) + ' 揭晓' : (t.locked ? '祝福挂上树啦，' + fmtTime(t.unlock_at) + ' 拆开' : '祝福挂上树啦'));
      setTimeout(function () { openTree(t.code); }, 780);
    }).catch(function (e) { toast(e.message); sfx('error'); loadCap(); btn.disabled = false; });
  };
}
function flyOrnament(key, ev) {
  var el = document.createElement('div'); el.className = 'xt-fly';
  el.innerHTML = ornImg(key);
  el.style.left = ((ev && ev.clientX) || innerWidth / 2) + 'px';
  el.style.top = ((ev && ev.clientY) || innerHeight / 2) + 'px';
  document.body.appendChild(el);
  requestAnimationFrame(function () {
    el.style.left = (innerWidth / 2 + (Math.random() * 90 - 45)) + 'px';
    el.style.top = (innerHeight * 0.34) + 'px';
    el.classList.add('land');
  });
  setTimeout(function () { el.remove(); }, 850);
}
/* ===== 挂件弹窗（定时锁） ===== */
function openMsgSheet(idx) {
  if (!cur || !cur.messages[idx]) return;
  var m = cur.messages[idx], t = cur.tree;
  closeSheet();
  var ov = document.createElement('div'); ov.className = 'xt-sheet-ov'; ov.id = 'xtSheetOv';
  var mid = m.pending_reveal && m.locked
    ? '<div class="xt-lock-box"><b>待揭晓</b><p>还没到时间，' + fmtTime(m.reveal_at) + ' 才能看这个挂件和祝福。</p></div>'
    : m.locked
    ? '<div class="xt-lock-box"><div class="xt-lock-ico"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" fill="#fff"/><rect x="20" y="29" width="24" height="18" rx="4" fill="#c99a3c"/><path d="M25 29v-5a7 7 0 0 1 14 0v5" fill="none" stroke="#c99a3c" stroke-width="4"/><circle cx="32" cy="38" r="3.4" fill="#fff"/></svg></div>' +
      '<div class="xt-lock-lines"><i></i><i class="short"></i></div>' +
      '<b>TA 写了 ' + m.char_count + ' 个字</b><p>' + fmtTime(t.unlock_at) + ' 才能拆开看留言</p>' +
      '<button class="xt-shake-hint" id="xtSheetShake">轻点摇一摇听声儿</button></div>'
    : '<div class="xt-unlock-box">' + mediaPlayerHtml(m) + '<div class="xt-mbody xt-unblur">' + esc(m.content) + '</div>' +
      (m.reply ? '<div class="xt-reply">树主回复：' + esc(m.reply) + '</div>' : '') + '</div>';
  ov.innerHTML = '<div class="xt-sheet xt-msg-sheet"><button class="xt-sheet-x" data-close>✕</button>' +
    '<div class="xt-sheet-head"><span class="xt-sheet-orn">' + ornImg(m.ornament) + '</span>' +
    '<h3>' + esc(m.nickname) + ' 挂的' + esc(m.ornament_name) + guestBadge(m) + '</h3></div>' + mid +
    '<button class="xt-btn xt-btn-red" id="xtBackHang" style="width:100%">回挂一个</button>' +
    '<button class="xt-poster-link" id="xtSheetPoster">存张悬念海报 ›</button>' +
    (m.media && m.media.status === 'ok' ? '<button class="xt-poster-link" id="xtShareKuaishuai">分享到快刷 ›</button>' : '') +
    '<div class="xt-sheet-nav"><button id="xtPrevMsg">‹ 上一封</button>' +
    '<button id="xtSheetLike">赞 ' + (m.likes || 0) + '</button>' +
    '<button id="xtNextMsg">下一封 ›</button></div></div>';
  layer.appendChild(ov);
  requestAnimationFrame(function () { ov.classList.add('show'); });
  if (!m.locked) { sfx('unlock'); }
  ov.onclick = function (e) { if (e.target === ov || e.target.closest('[data-close]')) closeSheet(); };
  if ($('xtSheetShake')) $('xtSheetShake').onclick = doShake;
  $('xtSheetPoster').onclick = function () { makePoster(t); };
  if ($('xtShareKuaishuai')) $('xtShareKuaishuai').onclick = function () {
    req('/media/' + m.media.id + '/share-kuaishuai', { method: 'POST', body: { content: m.content || '把圣诞树上的挂件分享给大家' } })
      .then(function () { toast('已分享到快刷'); }).catch(function (e) { toast(e.message); });
  };
  $('xtPrevMsg').onclick = function () { sfx('page'); openMsgSheet((idx - 1 + cur.messages.length) % cur.messages.length); };
  $('xtNextMsg').onclick = function () { sfx('page'); openMsgSheet((idx + 1) % cur.messages.length); };
  $('xtSheetLike').onclick = function () {
    var btn = $('xtSheetLike'); if (btn.disabled) return; btn.disabled = true;
    req('/messages/' + m.id + '/like', { method: 'POST', body: {} }).then(function (r) {
      btn.textContent = '赞 ' + r.likes; m.likes = r.likes;
      if (r.already) toast('已经赞过啦');
    }).catch(function (e) { btn.disabled = false; toast(e.message); });
  };
  $('xtBackHang').onclick = function () {
    closeSheet();
    if (m.sender_tree_code) {
      toast('去 ' + m.nickname + ' 的树回挂祝福');
      openTree(m.sender_tree_code);
      setTimeout(function () { scrollToId('xtWriteCard'); }, 800);
    } else if (!tok()) {
      toast('注册小聊种自己的树，就能回挂祝福啦');
      goRegister(t.code);
    } else {
      toast(m.nickname + ' 还没有自己的树，先种一棵你的吧');
      req('/mine', { method: 'POST', body: {} }).then(function (r) { openTree(r.tree.code); }).catch(function (e) { toast(e.message); });
    }
  };
}
function bindMsgActs() {
  layer.querySelectorAll('.xt-msg[data-mid]').forEach(function (el) {
    if (el.dataset.bound) return; el.dataset.bound = '1';
    var mid = el.dataset.mid, idx = Number(el.dataset.idx);
    el.querySelectorAll('[data-act]').forEach(function (b) {
      b.onclick = async function () {
        var act = b.dataset.act;
        if (act === 'open') openMsgSheet(idx);
        else if (act === 'back') openMsgSheet(idx);
        else if (act === 'like') {
          if (b.disabled) return; b.disabled = true;
          req('/messages/' + mid + '/like', { method: 'POST', body: {} }).then(function (r) {
            b.textContent = '赞 ' + r.likes; if (r.already) toast('已经赞过啦');
          }).catch(function (e) { b.disabled = false; toast(e.message); });
        } else if (act === 'reply') {
          var text = await window.prompt('回复这条祝福：');
          if (!text) return;
          req('/messages/' + mid + '/reply', { method: 'POST', body: { reply: text } })
            .then(function () { toast('回复好啦'); openTree(cur.tree.code); }).catch(function (e) { toast(e.message); });
        } else if (act === 'del') {
          if (!(await window.confirm('删除这条留言？'))) return;
          req('/messages/' + mid, { method: 'DELETE' }).then(function () { toast('已删除'); openTree(cur.tree.code); })
            .catch(function (e) { toast(e.message); });
        } else if (act === 'block') {
          if (!(await window.confirm('拉黑这位留言者？之后他不能再在你的树上留言。'))) return;
          req('/block', { method: 'POST', body: { message_id: Number(mid) } }).then(function () { toast('已拉黑'); })
            .catch(function (e) { toast(e.message); });
        }
      };
    });
  });
}
function goRegister(code) {
  try { localStorage.setItem('xc_tree_pending_code', code); } catch (e) {}
  location.href = '/?tree_invite=' + encodeURIComponent(code);
}
/* ===== 入口卡 ===== */
var entryState = { enabled: true, unread: 0, festival: 'christmas', epoch: 2 }; /* v1.23.31 默认可见，不等接口 */
function entryHtml() {
  var fest = entryState.festival === 'newyear' ? '新年' : '圣诞';
  return '<img class="xt-entry-bg" src="' + XT_ASSET + 'hero-sm.webp?v=1350" alt=""><div class="xt-entry-in">' +
    '<div><h3>' + fest + '树挂祝福</h3><p>种一棵自己的树，朋友来挂祝福，平安夜一起拆开</p></div>' +
    '<button class="xt-go">去看看</button></div>' +
    (entryState.unread ? '<span class="xt-dot">' + (entryState.unread > 99 ? '99+' : entryState.unread) + '</span>' : '') +
    '<button class="xt-close" aria-label="关闭">✕</button>';
}
function mountEntry() {
  if (!entryState.enabled) return; /* v1.23.31 一登录就看到：不等 /hall、不等令牌恢复 */
  try { if (localStorage.getItem('xc_tree_entry_closed_v3_1261') === String(entryState.epoch || 1)) return; } catch (e) {} /* v1.23.23 关闭后记住不再显示，后台改 epoch 可重新开启 */
  [['chatListView', '.side-tools'], ['pageWxdiscover', '.disc22-search']].forEach(function (pair) {
    var host = $(pair[0]); if (!host) return; var olds = host.querySelectorAll('.xt-entry'); if (olds.length) { olds.forEach(function(x,i){ if(i>0) x.remove(); }); return; }
    var card = document.createElement('div'); card.className = 'xt-entry'; card.innerHTML = entryHtml();
    var anchor = host.querySelector(pair[1]);
    /* fix182 发现页搜索框必须在最顶：圣诞树卡插到搜索框之后（此前插在搜索框前，
       叠加照妖镜/AI 区后搜索框被挤到中段）；消息页保持原位（搜索工具上方）。 */
    if (anchor && pair[0] === 'pageWxdiscover') anchor.after(card);
    else if (anchor) host.insertBefore(card, anchor); else host.insertBefore(card, host.firstChild);
    card.onclick = function (e) {
      if (e.target.closest('.xt-close')) {
        try { localStorage.setItem('xc_tree_entry_closed_v3_1261', String(entryState.epoch || 1)); } catch (err) {}
        document.querySelectorAll('.xt-entry').forEach(function (x) { x.remove(); });
        return;
      }
      openHall();
    };
  });
  document.querySelectorAll('.xt-entry').forEach(function (c) { c.innerHTML = entryHtml(); });
}
function refreshEntry() {
  mountEntry();
  if (!tok()) return;
  req('/hall').then(function (d) {
    entryState = { enabled: true, unread: d.unread || 0, festival: d.festival || 'christmas', epoch: 2 };
    mountEntry();
  }).catch(function () { entryState.enabled = true; mountEntry(); }); /* 接口失败入口照样在 */
}
function handlePendingInvite() {
  var code = '';
  try {
    var q = new URLSearchParams(location.search);
    code = (q.get('tree_invite') || q.get('tree_code') || '').toUpperCase();
    if (code) localStorage.setItem('xc_tree_pending_code', code);
    else code = localStorage.getItem('xc_tree_pending_code') || '';
  } catch (e) {}
  if (!code || !tok()) return;
  req('/claim-invite', { method: 'POST', body: { code: code, device: deviceId() } }).then(function (r) {
    try { localStorage.removeItem('xc_tree_pending_code'); } catch (e) {}
    if (r && r.ok) toast('圣诞树新人奖励 ¥' + (r.invitee_cents / 100).toFixed(2) + ' 已到账钱包');
    setTimeout(function () { openTree(code); }, 600);
  }).catch(function () {});
}
function boot() {
  if (document.body.classList.contains('xt-standalone')) return;
  refreshEntry(); handlePendingInvite();
  setInterval(function () { if (!document.hidden && tok() && !layer) refreshEntry(); }, 60000);
  var tries = 0;
  var iv = setInterval(function () { mountEntry(); if (++tries > 40) clearInterval(iv); }, 1500);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
window.XCTree1238 = {
  openHall: openHall, openTree: openTree, openGlory: openGlory, openWall: openWall,
  openCopywriting: openCopywriting, close: closeLayer,
  openStandalone: function (code) {
    if (code) { try { localStorage.setItem('xc_tree_pending_code', code); } catch (e) {} }
    openTree(code);
  },
};
window.openTree1238 = function (code) { if (code) return openTree(code); return openHall(); };
})();
