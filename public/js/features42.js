/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 (21) 轮前端 B：SVIP 粒子消散扩场景
   背景：(10) 的粒子消散只有「关弹窗 / 删动态」两个触发点，用户开了强度也几乎看不见。
   本轮把粒子铺到看得见的地方（状态仍走 /api/f14/svip/state，仅 SVIP 且开关开才生效）：
   ① 自己消息被撤回时，气泡粒子消散（复用 app.js 的 dissolveEl）；
   ② 进入聊天页：顶栏头像 + 首屏自己的第一条气泡各迸发一次（聚合感入场）；
   ③ 正反馈点击迸发：朋友圈点赞、留言墙点赞，点亮瞬间在按钮处迸发；
   ④ 打开个人主页：头像处鎏金迸发（入场特效）；
   ⑤ 留言墙 SVIP 鎏金粒随粒子强度联动（body.pt-lv1/2/3 控制密度与浮动，pt-off21 隐藏）。
   总门禁：装扮动态总开关关（body.dress-fx-off）→ 全部静止；系统「减少动态」→ 静止；
   强度三档真实影响粒子数/时长；lite 机型与低核设备按既有口径自动降级（数量打折）。 */
(function () {
  let _st = null;
  async function ptSt21() {
    if (_st) return _st;
    try {
      const s = await api('/api/f14/svip/state');
      _st = { on: !!(s && s.is_svip && s.particle && s.particle.on && s.particle.level > 0), level: s && s.particle ? s.particle.level : 0 };
    } catch { _st = { on: false, level: 0 }; }
    applyWallPtClass21();
    return _st;
  }
  window.ptState21 = ptSt21;
  const _rps = window.refreshParticleState;
  window.refreshParticleState = () => { _st = null; if (_rps) _rps(); ptSt21(); };
  function fxOff() {
    return document.body.classList.contains('dress-fx-off')
      || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function applyWallPtClass21() {
    if (!_st) return;
    document.body.classList.toggle('pt-off21', !_st.on);
    [1, 2, 3].forEach(l => document.body.classList.toggle('pt-lv' + l, _st.on && _st.level === l));
  }
  /* 点迸发：在 (x, y) 处向外迸发一簇蓝/金粒子；返回 false 表示被门禁拦下 */
  window.particleBurst21 = async function (x, y, opts) {
    opts = opts || {};
    if (fxOff()) return false;
    const st = await ptSt21(); if (!st.on) return false;
    let n = opts.n || [0, 12, 22, 36][st.level] || 22;
    if ((navigator.hardwareConcurrency || 8) <= 4) n = Math.ceil(n * 0.6);
    if (document.body.classList.contains('lite')) n = Math.ceil(n * 0.5);
    if (n < 4) return false;
    const colors = opts.colors || ['#0071e3', '#d4af37', '#8fc1f5'];
    const cv = document.createElement('canvas'); cv.className = 'dissolve-canvas';
    const R = 90, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = R * 2 * dpr; cv.height = R * 2 * dpr;
    cv.style.left = (x - R) + 'px'; cv.style.top = (y - R) + 'px'; cv.style.width = (R * 2) + 'px'; cv.style.height = (R * 2) + 'px';
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    const dur = [0, 650, 850, 1100][st.level] || 850;
    const ps = Array.from({ length: n }, () => {
      const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 2.2;
      return { x: R, y: R, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.4, s: 1.1 + Math.random() * 2.4, life: 1, decay: 0.014 + Math.random() * 0.016, c: colors[Math.floor(Math.random() * colors.length)] };
    });
    const t0 = performance.now();
    (function frame(t) {
      ctx.clearRect(0, 0, R * 2, R * 2);
      let alive = false;
      for (const p of ps) {
        if (p.life <= 0) continue; alive = true;
        p.x += p.vx * 2.1; p.y += p.vy * 2.1; p.vy += 0.03; p.life -= p.decay;
        ctx.globalAlpha = Math.max(0, p.life) * 0.9;
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (alive && t - t0 < dur + 300) requestAnimationFrame(frame); else cv.remove();
    })(t0);
    return true;
  };
  window.ptBurstAtEl21 = function (el, opts) {
    if (!el || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    window.particleBurst21(r.left + r.width / 2, r.top + r.height / 2, opts);
  };

  /* ① 自己消息撤回 → 气泡消散（socket 事件与 app.js 的处理并行，互不影响） */
  let sockBound21 = null;
  setInterval(() => {
    try {
      if (typeof socket === 'undefined' || !socket || sockBound21 === socket) return;
      sockBound21 = socket;
      socket.on('message:recalled', ({ kind, id }) => {
        if (fxOff()) return;
        const row = document.querySelector(`#msgList [data-mid="${id}"]`);
        if (row && row._msg && typeof me !== 'undefined' && me && row._msg.from_id === me.id && window.dissolveEl) dissolveEl(row, -1);
      });
    } catch {}
  }, 2500);

  /* ② 进入聊天页入场迸发：顶栏头像 + 首屏自己的第一条气泡 */
  const _oc21 = window.openChat;
  if (typeof _oc21 === 'function') {
    window.openChat = async function (...args) {
      const r = await _oc21.apply(this, args);
      setTimeout(() => {
        if (fxOff()) return;
        const head = document.querySelector('#chatPanel .chat-head .avatar, #chatPanel .chat-head img');
        if (head) window.ptBurstAtEl21(head);
        const mine = document.querySelector('#msgList .msg-row.me .bubble');
        if (mine) window.ptBurstAtEl21(mine);
      }, 420);
      return r;
    };
  }

  /* ③a 朋友圈点赞迸发（点亮才迸发，取消不迸发） */
  const _lm21 = window.likeMoment;
  if (typeof _lm21 === 'function') {
    window.likeMoment = async function (id, btn) {
      const r = await _lm21.apply(this, arguments);
      try {
        if (btn && (btn.innerHTML.includes('取消') || btn.innerHTML.includes('heartFill'))) window.ptBurstAtEl21(btn);
      } catch {}
      return r;
    };
  }
  /* ③b 留言墙点赞迸发（委托监听：features40 给按钮绑的是直绑 onclick，这里只做视觉叠加） */
  document.addEventListener('click', e => {
    const b = e.target && e.target.closest && e.target.closest('.wall-like17');
    if (!b) return;
    setTimeout(() => { if (b.classList.contains('on')) window.ptBurstAtEl21(b); }, 90);
  });

  /* ④ 打开个人主页：头像处鎏金迸发 */
  const _sp21 = window.showProfile;
  if (typeof _sp21 === 'function') {
    window.showProfile = async function (...args) {
      const r = await _sp21.apply(this, args);
      setTimeout(() => {
        if (fxOff()) return;
        const av = document.querySelector('#profileCard img.avatar, #profileCard .p-head img, #profileCard img');
        if (av) window.ptBurstAtEl21(av, { colors: ['#d4af37', '#f5d67b', '#0071e3'] });
      }, 300);
      return r;
    };
  }

  /* ⑤ 留言墙打开时刷新强度联动 class */
  const _ow21 = window.openWall17;
  if (typeof _ow21 === 'function') {
    window.openWall17 = async function (...args) {
      _st = null; await ptSt21();
      return _ow21.apply(this, args);
    };
  }
  ptSt21();
})();
