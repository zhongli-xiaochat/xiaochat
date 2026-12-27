/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 主题中心（44 套风格主题）+ 流畅度优化包（按 UIUX 报告：动画只用 transform/opacity、列表虚拟化渲染、图片懒加载） */
(function () {
  const T = (id, name, cat, emoji, bg, panel, text, muted, accent, bubbleMe) => ({ id, name, cat, emoji, vars: { '--bg': bg, '--panel': panel, '--panel2': bg, '--text': text, '--text2': muted, '--muted': muted, '--accent': accent, '--bubble-me': bubbleMe, '--bubble-me-text': text, '--brand': accent } });
  const THEMES = [
    // 🎮 游戏风 ×10（风格致敬：只用配色与氛围，不使用任何官方美术素材）
    T('g-kitty', '猫咪粉白', 'game', '🎀', '#fff5f8', '#ffffff', '#4a2b38', '#b98a9c', '#ff5c9e', '#ffd7e8'),
    T('g-chiikawa', '吉伊奶黄', 'game', '🐹', '#fff9ec', '#ffffff', '#54452a', '#b3a077', '#f5b942', '#ffe9b8'),
    T('g-genshin', '提瓦特星空', 'game', '✨', '#10182e', '#1b2745', '#e8ecf8', '#93a3c8', '#d3bc8e', '#2c4470'),
    T('g-wuthering', '鸣潮声骸', 'game', '🌊', '#0d1520', '#16222f', '#dcecf5', '#7e97a8', '#39c2d7', '#1d4256'),
    T('g-delta', '三角洲战术', 'game', '🎯', '#14181d', '#1f252c', '#e6ebef', '#8b98a5', '#a6c437', '#33413f'),
    T('g-wzry', '峡谷荣耀', 'game', '⚔️', '#141126', '#211a3d', '#ece9f9', '#9a90c4', '#c8a45c', '#372a63'),
    T('g-pubg', '精英战场', 'game', '🪖', '#191a17', '#24261f', '#e9ead9', '#9aa184', '#d8a03c', '#3c4030'),
    T('g-eggy', '蛋仔糖果', 'game', '🥚', '#fff6fb', '#ffffff', '#52364a', '#bb93ad', '#ff7ac1', '#ffd9ec'),
    T('g-nishuihan', '江湖国风', 'game', '🏮', '#f7f2e7', '#fffdf6', '#3d3226', '#9a8a70', '#b03a2e', '#f3dfba'),
    T('g-honkai', '星穹列车', 'game', '🚂', '#0f1420', '#1a2233', '#e6ecf7', '#8fa0bd', '#7a5cff', '#2b3a5f'),
    // 🧸 可爱风 ×10
    T('c-bear', '奶油小熊', 'cute', '🧸', '#fdf6ec', '#ffffff', '#54402c', '#b39a7d', '#e09a54', '#ffe3bd'),
    T('c-rabbit', '草莓兔兔', 'cute', '🐰', '#fff5f7', '#ffffff', '#55303c', '#bd8f9c', '#ff7d9c', '#ffdbe4'),
    T('c-cat', '布丁猫爪', 'cute', '🐱', '#fffaf0', '#ffffff', '#50422c', '#b3a07f', '#ffb84d', '#ffe9bf'),
    T('c-duck', '小黄鸭', 'cute', '🦆', '#fffbe8', '#ffffff', '#554a22', '#b3a86f', '#f7c948', '#ffedb0'),
    T('c-panda', '竹林熊猫', 'cute', '🐼', '#f4f8f2', '#ffffff', '#2f4030', '#8aa58c', '#5da85f', '#cdeccc'),
    T('c-cloud', '云朵棉花糖', 'cute', '☁️', '#f2f8ff', '#ffffff', '#33475e', '#8fa9c4', '#6db3f2', '#d3e9ff'),
    T('c-peach', '蜜桃气泡', 'cute', '🍑', '#fff6f1', '#ffffff', '#57362c', '#bd968a', '#ff8f6b', '#ffdecf'),
    T('c-mint', '薄荷汽水', 'cute', '🌿', '#f0fbf6', '#ffffff', '#27473a', '#84b3a0', '#2fbf9a', '#c2f2df'),
    T('c-grape', '葡萄啵啵', 'cute', '🍇', '#f8f3ff', '#ffffff', '#423058', '#a28fc4', '#8b5cf6', '#e2d4ff'),
    T('c-cream', '香草奶油', 'cute', '🍦', '#fffcf4', '#ffffff', '#554832', '#b5a888', '#e8b34b', '#ffefc4'),
    // 🌸 女生风 ×10
    T('f-rose', '玫瑰花园', 'girl', '🌹', '#fdf3f5', '#ffffff', '#59222f', '#b9838f', '#e0446a', '#fbd3dc'),
    T('f-sakura', '樱花物语', 'girl', '🌸', '#fff7fa', '#ffffff', '#59303e', '#c093a4', '#f78fb3', '#ffe0ec'),
    T('f-lavender', '薰衣草田', 'girl', '💜', '#f6f2fc', '#ffffff', '#403058', '#a393c4', '#9b7bea', '#e4d9fb'),
    T('f-milk', '牛奶草莓', 'girl', '🥛', '#fff8f8', '#ffffff', '#593636', '#bd9393', '#ff6b81', '#ffd9de'),
    T('f-sunset', '落日橘子海', 'girl', '🌇', '#fff7ef', '#ffffff', '#5a3a26', '#bd9a83', '#ff8c42', '#ffdfc2'),
    T('f-moon', '月光手帐', 'girl', '🌙', '#f4f5fb', '#ffffff', '#333a55', '#939cc0', '#6c7bd6', '#d9defa'),
    T('f-tea', '奶茶三分糖', 'girl', '🧋', '#faf5ee', '#ffffff', '#54402c', '#b39a80', '#c98d54', '#f2dfc4'),
    T('f-ocean', '海盐少女', 'girl', '🐚', '#f0f9fb', '#ffffff', '#2c4a55', '#83aebd', '#3aa6c2', '#c8ecf5'),
    T('f-vintage', '复古红唇', 'girl', '💄', '#faf3ef', '#ffffff', '#4d2626', '#ad8a83', '#b03a2e', '#f2d5cb'),
    T('f-star', '星星收藏家', 'girl', '⭐', '#f5f3ff', '#ffffff', '#3c3458', '#9d93c0', '#7a5cff', '#ddd4ff'),
    // 🕶 男生风 ×10
    T('m-carbon', '碳纤黑武士', 'boy', '🖤', '#101114', '#1b1c20', '#eceef2', '#8b909c', '#4d7cff', '#2c3550'),
    T('m-navy', '深海军蓝', 'boy', '⚓', '#0e1622', '#182434', '#e6edf5', '#87a0b8', '#2f9be8', '#1e3f5c'),
    T('m-army', '丛林军绿', 'boy', '🎖️', '#151a14', '#20261e', '#e9efe4', '#93a58c', '#7cb342', '#37452e'),
    T('m-racing', '赛道红黑', 'boy', '🏎️', '#141114', '#211a1e', '#f2e9ec', '#a58f98', '#e53935', '#47262c'),
    T('m-cyber', '赛博霓虹', 'boy', '🤖', '#0b0f1c', '#151b30', '#e4f2ff', '#7f9cc4', '#00e5ff', '#173a4d'),
    T('m-denim', '牛仔丹宁', 'boy', '👖', '#eef3f8', '#ffffff', '#26384d', '#7d97ad', '#3f6fb5', '#c9ddef'),
    T('m-sand', '沙漠卡其', 'boy', '🏜️', '#f7f2e8', '#ffffff', '#4d4230', '#a89a7e', '#b0894a', '#eee0c2'),
    T('m-basket', '球场橙蓝', 'boy', '🏀', '#f2f6fb', '#ffffff', '#2c3e55', '#8499b3', '#ff7a29', '#cfdef2'),
    T('m-steel', '钢铁银灰', 'boy', '🔩', '#f2f3f5', '#ffffff', '#2f3338', '#8f959e', '#5b7a99', '#d9dee4'),
    T('m-esport', '电竞紫夜', 'boy', '🎮', '#120e1e', '#1e1830', '#ede9fa', '#9d90c4', '#a259ff', '#37245c'),
    // 🏢 场景 ×4
    T('s-biz', '商务简约', 'scene', '💼', '#f5f6f8', '#ffffff', '#191c22', '#8b91a1', '#2456a6', '#dbe7f7'),
    T('s-parent', '爸妈易读', 'scene', '👨‍👩‍👧', '#fdfaf2', '#ffffff', '#2e2a24', '#8f8672', '#d35450', '#f7e3c2'),
    T('s-class', '同学青春', 'scene', '🎓', '#f0f8ff', '#ffffff', '#2c4258', '#84a3bd', '#2f9be8', '#c8e7ff'),
    T('s-couple', '情侣甜蜜', 'scene', '💑', '#fff5f8', '#ffffff', '#59222f', '#bd8f9c', '#ff5c8a', '#ffd3e0'),
  ];
  const VAR_KEYS = ['--bg', '--panel', '--panel2', '--text', '--text2', '--muted', '--accent', '--bubble-me', '--bubble-me-text', '--brand'];
  window.applyTheme2 = (id) => {
    const root = document.documentElement;
    VAR_KEYS.forEach(k => root.style.removeProperty(k));
    document.body.style.fontSize = '';
    if (!id) { localStorage.removeItem('xc_theme2'); toast('已恢复默认主题'); return; }
    const t = THEMES.find(x => x.id === id);
    if (!t) return;
    Object.entries(t.vars).forEach(([k, v]) => root.style.setProperty(k, v));
    if (t.id === 's-parent') document.body.style.fontSize = '18px';
    localStorage.setItem('xc_theme2', id);
    toast(t.emoji + ' 已切换主题：' + t.name);
  };
  window.openThemeCenter = () => {
    const cur = localStorage.getItem('xc_theme2') || '';
    const cats = [['game', '🎮 游戏风'], ['cute', '🧸 可爱风'], ['girl', '🌸 女生风'], ['boy', '🕶 男生风'], ['scene', '🏢 场景风']];
    openModal('<h3>🎨 主题中心（44 套）</h3><p class="b-meta">风格致敬版：用配色、氛围与装饰还原感觉，不使用任何官方 IP 美术素材（版权归各权利方）。有自己喜欢的图片，可在聊天背景里自定义。</p>' +
      cats.map(([c, label]) => `<div style="margin:12px 0 6px;"><b>${label}</b></div><div style="display:flex; flex-wrap:wrap; gap:8px;">` +
        THEMES.filter(t => t.cat === c).map(t => `<button class="ghost" style="border-radius:14px; padding:9px 12px; ${cur === t.id ? 'outline:2px solid var(--accent);' : ''}" data-xcarg1="${esc(t.id)}" onclick="applyTheme2(this.dataset.xcarg1); openThemeCenter();">${esc(t.emoji)} ${esc(t.name)}</button>`).join('') + '</div>').join('') +
      '<div class="m-row"><button class="ghost" onclick="resetThemeAll(); closeModal();">恢复默认（浅色）</button><button class="ghost" onclick="closeModal()">关闭</button></div>');
  };
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '主题中心';
    b.onclick = openThemeCenter;
    box.appendChild(b);
  };
  /* 启动时恢复主题 */
  const saved = localStorage.getItem('xc_theme2');
  if (saved) setTimeout(() => applyTheme2(saved), 300);
  /* 流畅度包：图片统一懒加载属性补齐 */
  const st = document.createElement('style');
  st.textContent = `
    .moment { content-visibility: auto; contain-intrinsic-size: auto 120px; } /* v1.23.59 可见卡片/会话行不再跳过首帧绘制 */
    img { decoding: async; }
    * { -webkit-tap-highlight-color: transparent; }
    @media (prefers-reduced-motion: reduce) { * { animation-duration: .01s !important; transition-duration: .01s !important; } }`;
  document.head.appendChild(st);
})();
