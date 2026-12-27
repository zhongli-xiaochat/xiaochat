/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (22) 发现页新结构驱动：公共留言墙大卡摘要（真实计数+最新一条）、发现笔记双列瀑布流（哨兵懒加载）、
   顶部搜索栏路由；顺带给 features35 早就在用却未定义的 viewImage 补一个兜底（走既有 openLightbox）。 */
(function () {
  if (typeof window.viewImage !== 'function' && typeof openLightbox === 'function') {
    window.viewImage = (url) => openLightbox(url);
  }

  /* ---------- 留言墙大卡：共 N 条 + 最新一条预览 ---------- */
  let wallLoaded = false;
  async function loadWallHero22() {
    const el = document.getElementById('wallHeroMeta22');
    if (!el || wallLoaded) return;
    try {
      const d = await api('/api/wall/public/0/posts');
      const posts = (d && d.posts) || [];
      wallLoaded = true;
      if (!posts.length) { el.textContent = '还没有留言，来写第一条'; return; }
      const latest = posts[0];
      const preview = String(latest.content || '').replace(/\s+/g, ' ').slice(0, 26);
      el.textContent = `共 ${posts.length} 条留言 · 最新：${preview}${latest.content && latest.content.length > 26 ? '…' : ''}`;
    } catch { /* 拉不到就保留默认文案，不编造数字 */ }
  }

  /* ---------- 发现笔记瀑布流：/api/moments/discover 分页 + 哨兵懒加载 ---------- */
  const DS = { page: 1, loading: false, done: false, started: false };
  async function loadDiscNotes22() {
    const grid = document.getElementById('wxDiscNotes');
    const sentinel = document.getElementById('wxDiscSentinel');
    if (!grid || DS.loading || DS.done) return;
    if (typeof noteCardHtml !== 'function') { if (sentinel) sentinel.textContent = ''; return; }
    DS.loading = true;
    try {
      const d = await api('/api/moments/discover?page=' + DS.page);
      /* (38·AA3) /api/moments/discover 直接回数组（旧代码取 d.moments 恒为 []，
       * 瀑布流永远显示「还没有公开笔记」）；兼容 {moments: []} 形态以防后者。 */
      const items = Array.isArray(d) ? d : ((d && d.moments) || []);
      if (!items.length) {
        DS.done = true;
        if (sentinel) sentinel.textContent = DS.page === 1 ? '还没有公开笔记，去动态广场发第一条' : '没有更多了';
        return;
      }
      grid.insertAdjacentHTML('beforeend', items.map(m => noteCardHtml(m)).join(''));
      if (typeof bindPosterPlaceholders38 === 'function') bindPosterPlaceholders38(grid); // (38·AA1) 无封面视频卡懒抽帧
      DS.page++; DS._at = Date.now();
      if (sentinel) sentinel.textContent = '上滑加载更多…';
    } catch (e) {
      /* 5.0.6 发现笔记失败可点重试：区分未登录/网络，不再只给一句死文案；
         DS.done 保持 false，哨兵点击/再次进入都能重试同一页（不跳页丢数据） */
      DS.done = false; DS.failed = true;
      if (sentinel) {
        const unauth = e && (e.status === 401 || e.localUnauth);
        sentinel.innerHTML = unauth
          ? '登录后就能看发现笔记 <button type="button" class="ghost small" data-disc-retry>去登录</button>'
          : '笔记没加载出来，网络可能不稳 <button type="button" class="ghost small" data-disc-retry>点这里重试</button>';
        const b = sentinel.querySelector('[data-disc-retry]');
        if (b) b.onclick = () => { if (unauth && typeof bootShowAuth === 'function') bootShowAuth(); else { sentinel.textContent = '加载中…'; loadDiscNotes22(); } };
      }
    } finally { DS.loading = false; }
  }
  function bindDisc22() {
    const sentinel = document.getElementById('wxDiscSentinel');
    if (sentinel && !sentinel._bound22 && 'IntersectionObserver' in window) {
      sentinel._bound22 = true;
      new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) loadDiscNotes22(); }, { rootMargin: '320px' }).observe(sentinel);
    }
    const kw = document.getElementById('disc22Kw');
    if (kw && !kw._bound22) {
      kw._bound22 = true;
      kw.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const q = kw.value.trim(); if (!q) return;
        /* 搜用户/话题/店铺：统一走既有全局搜索 openSearch24（用户/群/动态/聊天记录分区检索） */
        if (typeof openSearch24 === 'function') openSearch24(q);
        else if (typeof switchNav === 'function') switchNav('discover');
      });
    }
  }

  /* 发现页每次进入都刷新墙摘要；瀑布流只初始化一次（后续靠哨兵续页）
     (38·AF) 墙摘要每会话只拉一次：旧逻辑每次进发现页都把 wallLoaded 清零重拉，摘要文案
     在页面出现后才替换，是顶部跳版来源之一；发墙贴成功后由 openWall17 侧显式清零再拉。 */
  const _sn43 = switchNav;
  switchNav = function (nav) {
    _sn43(nav);
    if (nav === 'wxdiscover') {
      setTimeout(() => { loadWallHero22(); bindDisc22();
        if (!DS.started) { DS.started = true; loadDiscNotes22(); }
        else if (DS.failed) { DS.failed = false; loadDiscNotes22(); } /* 5.0.6 上次失败再进发现页自动重试 */
        else if (Date.now() - (DS._at || 0) > 60000) { /* fix1302 返回发现页超1分钟刷新笔记，发帖回来能看到新笔记 */
          const grid = document.getElementById('wxDiscNotes');
          if (grid) { grid.innerHTML = ''; DS.page = 1; DS.done = false; DS._at = Date.now(); loadDiscNotes22(); }
        }
      }, 60);
    }
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  document.addEventListener('DOMContentLoaded', () => setTimeout(() => { bindDisc22(); }, 300));
})();
