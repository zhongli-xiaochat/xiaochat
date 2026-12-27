/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R1) 第一轮前端总成：
   A 本地二维码画布统一绘制（.xc-local-qr：个人码/群码，内容不出设备，替代 qrserver 外发）
   B 设计规范主题开关（主色 #4A7DFF / 背景 #F7F8FA / 圆角 8-12-16，见 css/design-theme.css）
   C 青少年模式开关（后端强制执行，开关走 /api/auth/teen-mode）
   开关都注入到「设置」页末尾的独立分组，找不到设置容器时静默跳过，不影响原有功能。 */
(function () {
  'use strict';
  const esc61 = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- A 本地二维码 ---------- */
  function paintQr(canvas) {
    if (!canvas || canvas.dataset.qrDone || typeof window.qrcode !== 'function') return;
    const text = canvas.dataset.qrText || '';
    if (!text) return;
    try {
      const size = Number(canvas.getAttribute('width')) || 190;
      const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
      const n = qr.getModuleCount(); const cell = Math.max(1, Math.floor(size / n)); const real = cell * n;
      canvas.width = real; canvas.height = real;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, real, real);
      ctx.fillStyle = '#111';
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
      canvas.dataset.qrDone = '1';
    } catch {}
  }
  function paintAllQr() { document.querySelectorAll('canvas.xc-local-qr').forEach(paintQr); }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  try {
    /* (v1.10) 只在新增节点含二维码画布时才扫，避免每次 DOM 变化全页 querySelectorAll */
    new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType === 1 && ((n.matches && n.matches('canvas.xc-local-qr'))
          || (n.querySelector && n.querySelector('canvas.xc-local-qr')))) { paintAllQr(); return; }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch {}
  document.addEventListener('DOMContentLoaded', paintAllQr);
  setInterval(paintAllQr, 1500);

  /* ---------- A2 jsQR 按需加载（251KB 解码库不再首屏全量加载，扫码时才拉） ---------- */
  let jsqrPromise = null;
  window.ensureJsQR = function () {
    if (window.jsQR) return Promise.resolve(true);
    if (!jsqrPromise) {
      jsqrPromise = new Promise(resolve => {
        const sc = document.createElement('script');
        sc.src = '/js/jsqr.js?v=1350';
        sc.onload = () => resolve(!!window.jsQR);
        sc.onerror = () => resolve(false);
        document.head.appendChild(sc);
      });
    }
    return jsqrPromise;
  };

  /* ---------- B 设计规范主题 ---------- */
  function applyDesignTheme() {
    const on = localStorage.getItem('xc_design_theme') === '1';
    if (on) document.documentElement.setAttribute('data-design', '1');
    else document.documentElement.removeAttribute('data-design');
  }
  applyDesignTheme();

  /* ---------- C 设置页注入 ---------- */
  async function injectSettings() {
    const host = document.getElementById('pageSettingsDetail');
    if (!host || document.getElementById('r1Settings')) return;
    const designOn = localStorage.getItem('xc_design_theme') === '1';
    let teenOn = false;
    try { const d = await api('/api/auth/teen-mode'); teenOn = !!d.teen_mode; } catch {}
    if (document.getElementById('r1Settings')) return;
    const sec = document.createElement('div');
    sec.id = 'r1Settings';
    sec.setAttribute('data-set-group', '');
    sec.innerHTML = `
      <div class="set-line" style="display:flex;align-items:center;gap:10px;padding:12px 0;">
        <div style="flex:1;"><div>设计规范主题</div><div style="color:var(--muted);font-size:12px;">主色 #4A7DFF · 背景 #F7F8FA · 圆角 8/12/16（设计文档 02 令牌）</div></div>
        <button class="ghost small" id="r1DesignBtn">${designOn ? '已开启 · 关闭' : '开启'}</button>
      </div>
      <div class="set-line" style="display:flex;align-items:center;gap:10px;padding:12px 0;">
        <div style="flex:1;"><div>青少年模式</div><div style="color:var(--muted);font-size:12px;">开启后 22:30–06:00 后端强制暂停发消息与钱包支付</div></div>
        <button class="ghost small" id="r1TeenBtn">${teenOn ? '已开启 · 关闭' : '开启'}</button>
      </div>`;
    host.appendChild(sec);
    const db = document.getElementById('r1DesignBtn');
    if (db) db.onclick = () => {
      const now = localStorage.getItem('xc_design_theme') === '1';
      localStorage.setItem('xc_design_theme', now ? '0' : '1');
      applyDesignTheme();
      db.textContent = now ? '开启' : '已开启 · 关闭';
      toast(now ? '已关闭设计规范主题' : '已开启设计规范主题');
    };
    const tb = document.getElementById('r1TeenBtn');
    if (tb) tb.onclick = async () => {
      try {
        const cur = tb.textContent.includes('已开启');
        const d = await api('/api/auth/teen-mode', { method: 'PUT', body: { on: cur ? 0 : 1 } });
        tb.textContent = d.teen_mode ? '已开启 · 关闭' : '开启';
        toast(d.teen_mode ? '青少年模式已开启' : '青少年模式已关闭');
      } catch (e) { toast(e.message || '设置失败'); }
    };
  }
  // 设置页是动态渲染的：轮询等待容器出现（轻量，命中后自停一段再复查）
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    const host = document.getElementById('pageSettingsDetail');
    if (host && host.children.length) { injectSettings(); if (tries > 40) clearInterval(timer); }
    if (tries > 120) clearInterval(timer);
  }, 1000);
  document.addEventListener('click', e => {
    if (e.target && (e.target.id === 'btnSettings' || (e.target.closest && e.target.closest('[data-nav="settings"]')))) setTimeout(injectSettings, 600);
  });
})();
