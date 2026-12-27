/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 商家平台前端（美团式闭环，对齐 /api/merchant 真实契约）：店铺/菜品/购物车/结算/派送/确认/评价/退款/商家中心/认证 */
(function () {
  /* (44) 店铺页美团风 + 紧凑沉浸购物车条样式（本文件自带，避免改全局 CSS） */
  const _st33 = document.createElement('style');
  _st33.textContent = `
  .shop-hero33{position:relative;border-radius:16px;overflow:hidden;margin:0 0 0;border:1px solid var(--hair,rgba(20,30,60,.08));background:#111;}
  .shop-hero33-media{width:100%;height:200px;object-fit:cover;display:block;}
  .shop-hero33-grad{height:200px;background:linear-gradient(135deg,#7db4ea,#0071e3);}
  .shop-hero33-nav{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;gap:8px;padding:10px;z-index:3;}
  .shop-hero33-nav .ghost{background:rgba(255,255,255,.88);}
  .shop-hero33-nav.glass{background:rgba(255,255,255,.55);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);}
  .shop-card33{position:relative;z-index:2;margin:-34px 10px 10px;padding:13px 14px;border-radius:16px;background:var(--glass-bg,rgba(255,255,255,.86));backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);border:1px solid var(--glass-border,rgba(20,30,60,.08));box-shadow:0 10px 28px rgba(15,35,80,.14);}
  .shop-card33-t{display:flex;align-items:center;gap:7px;flex-wrap:wrap;}
  .shop-card33-t b{font-size:19px;}
  .shop-card33-meta{font-size:12.5px;color:var(--muted);margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .shop-card33-notice{font-size:12.5px;margin-top:4px;color:#8a6d1f;}
  .shop-promos33{display:flex;gap:6px;overflow-x:auto;padding:8px 2px 2px;scrollbar-width:none;}
  .shop-promos33::-webkit-scrollbar{display:none;}
  .shop-promos33 span{flex:none;font-size:11.5px;color:#e60012;border:1px solid rgba(230,0,18,.4);border-radius:6px;padding:2px 7px;background:rgba(230,0,18,.05);}
  .shop-promos33 button{flex:none;}
  .shop-tabs33{position:sticky;top:0;z-index:6;display:flex;gap:8px;overflow-x:auto;padding:8px 2px;scrollbar-width:none;background:var(--glass-bg,rgba(255,255,255,.82));backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border-radius:12px;}
  .shop-tabs33::-webkit-scrollbar{display:none;}
  .shop-tabs33 button{flex:none;border:0;background:transparent;font-size:14.5px;padding:6px 12px;border-radius:99px;color:var(--muted);cursor:pointer;}
  .shop-tabs33 button.on{background:var(--text);color:var(--panel,#fff);font-weight:700;}
  .dish-meta33{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12px;color:var(--muted);margin-top:2px;}
  /* (32·I) 固定底部结算栏：不随滚动、不隐藏、不遮挡店铺卡；层级 z=70 位于页面内容之上、应用 tab 栏上方（bottom 预留 tab 栏高+安全区），弹窗层（≥80）与 PinPad 之下 */
  #foodCartFloat.fcb33{position:fixed !important;left:12px;right:12px;bottom:calc(70px + env(safe-area-inset-bottom));z-index:70;padding:8px 10px 8px 14px !important;border-radius:18px !important;min-height:56px;}
  #foodCartFloat.fcb33 .fcb-ic{position:relative;display:flex;align-items:center;color:var(--text);cursor:pointer;}
  #foodCartFloat.fcb33 .fcb-ic em{position:absolute;top:-7px;right:-9px;min-width:17px;height:17px;border-radius:9px;background:#e33e12;color:#fff;font-size:10.5px;font-style:normal;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 4px;}
  #foodCartFloat.fcb33 .fcb-sum b{font-size:15px;}
  `;
  document.head.appendChild(_st33);
  const Y = c => '¥' + (Number(c || 0) / 100).toFixed(2);
  const FOOD = { view: 'shops', shopKey: '', shop: null, cat: '', sort: '', q: '', cart: null, centerTab: 'overview', centerShopId: 0, rankType: 'sales' };
  window.FOOD = FOOD;
  const STATUS = { paid: '待接单', delivering: '派送中', arrived: '已送达·待确认', done: '已完成', refund_pending: '退款审核中', refunded: '已退款', cancelled: '已取消' };

  const _sn33 = switchNav;
  switchNav = function (nav) {
    if (nav === 'food') {
      document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
      $('pageFood').classList.remove('hidden');
      document.querySelectorAll('#wxTabs button').forEach(b => b.classList.remove('active'));
      foodRender();
      return;
    }
    /* (21) 同类修复：pageFood 与拍照打卡页一样不在任何隐藏名单里，旧实现离开外卖页时
       从不给它加 hidden → 与目标页叠罗汉、关不掉。离开即显式隐藏（与 features8 对 pageStock 的口径一致）。 */
    const fp = $('pageFood'); if (fp) fp.classList.add('hidden');
    _sn33(nav);
  };
  window.openFoodF11 = () => switchNav('food');
  window.openMerchantEntry = () => { FOOD.view = 'center'; switchNav('food'); };
  window.foodGo = (view) => { FOOD.view = view; foodRender(); };
  function foodRender() {
    restoreCart22();
    ({ shops: renderShops, shop: renderShop, orders: renderOrders, rank: renderRank, center: renderCenter, certify: renderCertify })[FOOD.view](); /* fix1301 cart 整页已删 */
    syncFoodCartBar();
  }
  window.foodRender = foodRender;
  function hubHead() {
    return `<div class="food-top"><button class="ghost small" onclick="foodGo('shops')">店铺</button>
      <button class="ghost small" onclick="foodGo('orders')">我的订单</button>
      <button class="ghost small" onclick="foodGo('rank')">榜单</button>
      <button class="ghost small" onclick="foodGo('center')">商家中心</button>
      <button class="ghost small" onclick="foodGo('certify')">商家认证</button></div>`;
  }
  const badges = s => `${s.official ? '<span class="cert-badge official">官方旗舰店</span>' : ''}${s.verified ? '<span class="cert-badge verified">✓ 认证商家</span>' : ''}${s.deposit_cents >= 50000 ? '<span class="cert-badge deposit">保证金 ¥500</span>' : ''}`;

  /* ---------- 店铺列表（官方旗舰 > 认证商家优先，后端已排序） ---------- */
  async function renderShops() {
    const hub = $('foodHub');
    hub.innerHTML = hubHead() + '<div class="empty-tip">加载店铺…</div>';
    const [shops, meta] = await Promise.all([api('/api/merchant/shops').catch(() => []), api('/api/merchant/catalog/meta').catch(() => null)]);
    hub.innerHTML = hubHead() +
      (meta ? `<div class="b-meta" style="margin:2px 0 8px;">🍽 全站菜品库共 ${meta.total} 道真实菜品 · ${meta.cuisines.length} 大菜系 · 支持价格排序与搜索</div>` : '') +
      (shops || []).map(s => `
      <div class="board-item shop-card" data-xcarg1="${esc(s.key)}" onclick="openShopPage(this.dataset.xcarg1)">
        <div class="shop-card-t"><b>${esc(s.name)}</b>${badges(s)}
          <span class="shop-kind ${s.platform ? 'plat' : 'merc'}">${s.platform ? '平台自营' : '商家'}</span>
          ${s.open ? '' : '<span class="shop-closed">休息中</span>'}</div>
        <div class="b-meta">${esc(s.kind || '')} · 已售 ${s.sales || 0} 单 · 粉丝 ${s.followers || 0} · 起送 ${Y(s.min_order_cents)} · 配送费 ${Y(s.delivery_fee_cents)}</div>
        ${s.notice ? `<div class="b-meta">📢 ${esc(s.notice)}</div>` : ''}
      </div>`).join('') || '<div class="empty-tip">暂无店铺</div>';
  }

  /* ---------- 店铺页 ---------- */
  window.openShopPage = async (shopKey) => {
    FOOD.shopKey = shopKey; FOOD.view = 'shop'; FOOD.cat = ''; FOOD.q = ''; FOOD.sort = '';
    if (!FOOD.cart || FOOD.cart.shopKey !== shopKey) FOOD.cart = { shopKey, items: [] };
    renderShop();
  };
  async function renderShop() {
    const hub = $('foodHub');
    const d = await api('/api/merchant/shop/' + FOOD.shopKey).catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) { FOOD.view = 'shops'; return foodRender(); }
    FOOD.shop = d.shop;
    const s = d.shop;
    /* (22) 沉浸式店铺页：一次拉全量菜品（上限 200），左分类栏 + 右列表滚动联动（scroll-spy），不再按分类整页重拉 */
    const dishes = await api(`/api/merchant/dishes?shop_key=${encodeURIComponent(FOOD.shopKey)}&sort=${FOOD.sort}&q=${encodeURIComponent(FOOD.q)}&size=200`).catch(() => null);
    const groupbuys = await api('/api/merchant/groupbuy').catch(() => []);
    const shopGbs = (groupbuys || []).filter(g => g.shop_key === FOOD.shopKey && g.status === 'open');
    const items = (dishes && dishes.items) || [];
    const cats = [...new Set(items.map(x => x.category).filter(Boolean))];
    const cover = s.cover || (items.find(x => (x.images || []).length) || {}).images?.[0] || '';
    const ratingAvg = items.length ? (items.reduce((a, x) => a + (x.rating || 0) * (x.rating_count || 0), 0) / Math.max(1, items.reduce((a, x) => a + (x.rating_count || 0), 0))) : 0;
    const sections = cats.map(c => ({ cat: c, list: items.filter(x => x.category === c) }));
    const uncat = items.filter(x => !x.category);
    if (uncat.length) sections.push({ cat: '其他', list: uncat });
    const heroVideo = s.video || (items.find(x => x.video) || {}).video || '';
    hub.innerHTML = hubHead() + `
      <div class="shop-hero33" id="shopHero22">
        ${heroVideo ? `<video class="shop-hero33-media" src="${esc(heroVideo)}" ${cover ? `poster="${esc(cover)}"` : ''} autoplay muted loop playsinline preload="metadata"></video>`
          : cover ? `<img class="shop-hero33-media" src="${esc(cover)}" alt="" loading="lazy">` : '<div class="shop-hero33-media shop-hero33-grad"></div>'}
        <div class="shop-hero33-nav" id="shopHeroNav22"><button class="ghost small" onclick="foodGo('shops')">‹ 店铺</button><span class="grow"></span><button class="ghost small" onclick="toggleFollowShop()">${s.followed ? '已关注' : '关注'} ${s.followers || 0}</button></div>
      </div>
      <div class="shop-card33">
        <div class="shop-card33-t"><b>${esc(s.name)}</b>${badges(s)}<span class="shop-kind ${s.platform ? 'plat' : 'merc'}">${s.platform ? '平台自营' : '商家'}</span>${s.open ? '' : '<span class="shop-closed">休息中</span>'}</div>
        <div class="shop-card33-meta">${ratingAvg ? '★ ' + ratingAvg.toFixed(1) + ' · ' : ''}月售 ${s.sales || 0} · 约 30 分钟送达 · 起送 ${Y(s.min_order_cents)} · 配送费 ${Y(s.delivery_fee_cents)}${s.open_hours ? ' · ' + esc(s.open_hours) : ''}</div>
        ${s.notice ? `<div class="shop-card33-notice">${esc(s.notice)}</div>` : ''}
        <div class="shop-promos33">${(s.full_reduce || []).map(t => `<span>满${Y(t.min_cents)}减${Y(t.off_cents)}</span>`).join('')}${s.newbie_off_cents ? `<span>新客立减${Y(s.newbie_off_cents)}</span>` : ''}${(d.coupons || []).map(c => `<button class="ghost small" onclick="claimCoupon(${c.id})">${esc(c.title || '优惠券')} 满${Y(c.min_cents)}减${Y(c.off_cents)}${c.scope === 'platform' ? '（平台通用）' : ''}</button>`).join('')}</div>
      </div>
      <div class="shop-tabs33" id="shopTabs33">
        <button class="on" data-stab="dish" onclick="shopTab33('dish')">点菜</button>
        <button data-stab="more" onclick="shopTab33('more')">套餐 · 拼团${(d.combos || []).length + shopGbs.length ? '（' + ((d.combos || []).length + shopGbs.length) + '）' : ''}</button>
        <button data-stab="info" onclick="shopTab33('info')">商家信息</button>
      </div>
      <div id="shopTabDish33">
      <div class="dish-tools">
        <input id="dishQ" placeholder="搜本店菜品" value="${esc(FOOD.q)}" onkeydown="if(event.key==='Enter')dishSearch()">
        <select id="dishSort" onchange="FOOD.sort=this.value; foodRender()">
          <option value="">默认排序</option>
          <option value="price_desc" ${FOOD.sort === 'price_desc' ? 'selected' : ''}>价格从高到低</option>
          <option value="price_asc" ${FOOD.sort === 'price_asc' ? 'selected' : ''}>价格从低到高</option>
          <option value="sales" ${FOOD.sort === 'sales' ? 'selected' : ''}>销量优先</option>
          <option value="rating" ${FOOD.sort === 'rating' ? 'selected' : ''}>评分优先</option>
        </select>
      </div>
      <div class="shop-body22">
        <div class="shop-rail22" id="shopRail22">${sections.map((sec, i) => `<button data-cat="${esc(sec.cat)}" class="${i === 0 ? 'active' : ''}" data-xcarg1="${esc((sec.cat).replace(/'/g, "\\'"))}" onclick="shopRailGo22(this.dataset.xcarg1)">${esc(sec.cat)}</button>`).join('')}</div>
        <div class="shop-list22" id="shopList22">${sections.map(sec => `<div class="shop-sec22" data-sec="${esc(sec.cat)}"><div class="shop-sec22-t">${esc(sec.cat)}</div>${sec.list.map(dishRow).join('')}</div>`).join('') || '<div class="empty-tip">没有符合的菜品</div>'}</div>
      </div>
      </div>
      <div id="shopTabMore33" class="hidden">
      ${(d.combos || []).length ? `<div class="board-item"><b>超值套餐</b>${d.combos.map(cb => `<div class="dish-row"><span class="grow"><b>${esc(cb.name)}</b><div class="b-meta">含 ${cb.items.length} 道菜</div></span><span class="dish-price">${Y(cb.price_cents)}</span><button class="primary small" data-xcarg1="${esc(cb.dish_key)}" data-xcarg2="${esc(cb.name)}" onclick="addComboToCart(this.dataset.xcarg1, this.dataset.xcarg2, ${cb.price_cents})">＋</button></div>`).join('')}</div>` : ''}
      ${shopGbs.length ? `<div class="board-item"><b>拼团进行中（付原价，成团自动退差价）</b>${shopGbs.map(g => `<div class="dish-row"><span class="grow"><b>${esc(g.dish_name)}</b><div class="b-meta">拼团价 ${Y(g.group_cents)}（原价 ${Y(g.normal_cents)}）· 已拼 ${g.joined}/${g.need} 人 · ${Math.max(0, Math.round((g.expires_at - Date.now()) / 60000))} 分钟后结束</div></span><button class="primary small" onclick="joinGroupbuy(${g.id})">${g.mine ? '已参团' : '参团'}</button></div>`).join('')}</div>` : ''}
      ${!(d.combos || []).length && !shopGbs.length ? '<div class="empty-tip">本店暂无套餐与拼团，去「点菜」看看</div>' : ''}
      </div>
      <div id="shopTabInfo33" class="hidden"><div class="board-item">
        <div class="b-meta">店名：${esc(s.name)}${s.kind ? ' · ' + esc(s.kind) : ''}</div>
        <div class="b-meta">营业时间：${esc(s.open_hours || '以页面状态为准')} · 当前${s.open ? '营业中' : '休息中'}</div>
        <div class="b-meta">起送 ${Y(s.min_order_cents)} · 配送费 ${Y(s.delivery_fee_cents)} · 约 30 分钟送达 · 已售 ${s.sales || 0} 单 · 粉丝 ${s.followers || 0}</div>
        ${s.location ? `<div class="b-meta">地址：${esc(s.location)}</div>` : ''}
        ${s.notice ? `<div class="b-meta">公告：${esc(s.notice)}</div>` : ''}
      </div></div>
      <div id="cartBar"></div>`;
    if (FOOD.cart && FOOD.cart.shopKey === FOOD.shopKey) { FOOD.cart.shop = { name: s.name, min_order_cents: s.min_order_cents || 0 }; saveCart(); }
    renderCartBar();
    bindShopScroll22();
  }
  /* (22) 头图随滚动缩小 + 玻璃导航浮出 + 左栏高亮跟随右列表（scroll-spy；滚动容器是 #pageFood） */
  function bindShopScroll22() {
    const page = $('pageFood'); if (!page) return;
    if (page._spy22) page.removeEventListener('scroll', page._spy22);
    page._spy22 = () => {
      if (FOOD.view !== 'shop') return;
      const hero = $('shopHero22'), nav = $('shopHeroNav22');
      const st = page.scrollTop;
      if (hero) hero.classList.toggle('shrunk', st > 60);
      if (nav) nav.classList.toggle('glass', st > 60);
      /* (32·I) 结算栏改固定底栏：滚动不再隐藏/浮动（旧 (44) 沉浸隐藏逻辑已删除） */
      const top = page.getBoundingClientRect().top;
      let cur = '';
      page.querySelectorAll('.shop-sec22').forEach(sec => { if (sec.getBoundingClientRect().top - top <= 150) cur = sec.dataset.sec; });
      if (cur) page.querySelectorAll('#shopRail22 button').forEach(b => b.classList.toggle('active', b.dataset.cat === cur));
    };
    page.addEventListener('scroll', page._spy22, { passive: true });
  }
  window.shopTab33 = (k) => {
    document.querySelectorAll('#shopTabs33 button').forEach(b => b.classList.toggle('on', b.dataset.stab === k));
    const d = $('shopTabDish33'), m = $('shopTabMore33'), i = $('shopTabInfo33');
    if (d) d.classList.toggle('hidden', k !== 'dish');
    if (m) m.classList.toggle('hidden', k !== 'more');
    if (i) i.classList.toggle('hidden', k !== 'info');
  };
  window.shopRailGo22 = (cat) => {
    const page = $('pageFood'); if (!page) return;
    const sec = [...page.querySelectorAll('.shop-sec22')].find(x => x.dataset.sec === cat);
    if (sec) page.scrollTo({ top: page.scrollTop + sec.getBoundingClientRect().top - page.getBoundingClientRect().top - 8, behavior: 'smooth' });
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  function dishRow(d) {
    const price = d.flash ? d.flash.price_cents : d.price_cents;
    const soldOut = d.stock === 0;
    const img = (d.images || [])[0] || '';
    const tags = [...(d.signature ? ['招牌'] : []), ...((d.tags || []).slice(0, 3))];
    return `<div class="dish-row dish-card22" data-dish="${d.dish_key}">
      ${img ? `<img class="dish-card22-img" src="${esc(img)}" alt="" loading="lazy" data-xcarg1="${esc(img)}" onclick="openLightbox(this.dataset.xcarg1)">` : '<div class="dish-card22-img dish-card22-noimg"></div>'}
      <div class="grow" data-xcarg1="${esc(d.dish_key)}" onclick="openDishDetail(this.dataset.xcarg1)">
        <b>${esc(d.name)}</b>${d.flash ? ' <span class="dish-flash">秒杀</span>' : ''}
        ${tags.length ? `<div class="dish-tags22">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
        ${d.desc ? `<div class="b-meta dish-desc22">${esc(d.desc)}</div>` : ''}
        <div class="dish-meta33">${d.rating ? '★ ' + d.rating + '（' + (d.rating_count || 0) + '）' : '暂无评分'} · 月售 ${d.sales || 0}${soldOut ? ' · 已售罄' : ''}</div>
        <div class="dish-card22-price">${d.flash ? `<s>${Y(d.price_cents)}</s> ` : (d.orig_price_cents > d.price_cents ? `<s>${Y(d.orig_price_cents)}</s> ` : '')}<span class="dish-price">${Y(price)}</span></div>
      </div>
      <button class="primary small dish-add22" ${soldOut ? 'disabled' : ''} data-xcjson="${esc(JSON.stringify(d))}" onclick="addDishToCart(JSON.parse(this.dataset.xcjson))">＋</button>
    </div>`;
  }
  window.dishSearch = () => { FOOD.q = $('dishQ').value.trim(); if (FOOD.q && window.trackHot) trackHot('dish', 'q:' + FOOD.q, 'search', FOOD.q); renderShop(); };
  window.toggleFollowShop = async () => {
    const r = await api('/api/merchant/shops/' + FOOD.shopKey + '/follow', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) renderShop();
  };
  window.claimCoupon = async (id) => {
    const r = await api('/api/merchant/coupons/' + id + '/claim', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('🎟 已领取，结算时可用');
  };
  window.openDishDetail = async (dishKey) => {
    if (window.trackHot) trackHot('dish', dishKey, 'view');
    const [d, reviews] = await Promise.all([
      api('/api/merchant/dishes/key/' + encodeURIComponent(dishKey)).catch(e => { toast(uiErrText38(e)); return null; }),
      api('/api/merchant/dishes/' + encodeURIComponent(dishKey) + '/reviews').catch(() => []),
    ]);
    if (!d) return;
    /* (22) 半屏详情抽屉：大图/视频横滑、标签、份数步进、加料规格、评价（点评价人昵称进主页） */
    const media = [...(d.images || []).map(u => ({ t: 'img', u })), ...(d.video ? [{ t: 'video', u: d.video }] : [])];
    const tags = [...(d.signature ? ['招牌'] : []), ...((d.tags || []).slice(0, 4))];
    openModal(`<div class="dish-drawer22">
      ${media.length ? `<div class="dish-media22">${media.map(m => m.t === 'video'
        ? `<video class="dish-media22-item" src="${esc(m.u)}" ${media[0].t === 'img' ? `poster="${esc(media[0].u)}"` : ''} controls playsinline preload="metadata"></video>`
        : `<img class="dish-media22-item" src="${esc(m.u)}" alt="" loading="lazy" data-xcarg1="${esc(m.u)}" onclick="openLightbox(this.dataset.xcarg1)">`).join('')}</div>` : ''}
      <h3>${esc(d.name)}${d.signature ? ' <span class="dish-sig">招牌菜</span>' : ''}</h3>
      ${tags.length ? `<div class="dish-tags22">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="b-meta">${esc(d.shop_name || '')} · ${esc(d.cuisine || '')} ${esc(d.category || '')} · ★ ${d.rating || '暂无'}（${d.rating_count || 0} 条评价）· 月售 ${d.sales || 0}</div>
      ${d.desc ? `<div style="margin:6px 0; font-size:14px;">${esc(d.desc)}</div>` : ''}
      <div style="font-size:18px; font-weight:700; margin:6px 0;">${d.flash ? `<s style="color:var(--muted); font-size:14px;">${Y(d.price_cents)}</s> ` : (d.orig_price_cents > d.price_cents ? `<s style="color:var(--muted); font-size:14px;">${Y(d.orig_price_cents)}</s> ` : '')}<span style="color:var(--accent);">${Y(d.flash ? d.flash.price_cents : d.price_cents)}</span>${d.flash ? ' <span class="dish-flash">秒杀中</span>' : ''}</div>
      ${(d.options || []).length ? `<div class="field"><label>加料 / 规格</label>${d.options.map(o => `<label class="opt-row"><input type="checkbox" class="dish-opt22" value="${esc(o.name)}" style="width:auto;"> ${esc(o.name)}${o.delta_cents ? ' +' + Y(o.delta_cents) : '（免费）'}</label>`).join('')}</div>` : ''}
      <div class="row" style="align-items:center;">
        <span class="qty-ctl"><button onclick="dishQty22(-1)" aria-label="减少">−</button><b id="dishQty22">1</b><button onclick="dishQty22(1)" aria-label="增加">＋</button></span>
        <button class="primary" style="flex:1;" onclick='closeModal(); addDishToCartQty22()'>加入购物车</button>
        <button class="ghost" data-xcarg1="${esc(d.dish_key)}" onclick="startGroupbuy(this.dataset.xcarg1)">发起拼团（85 折）</button>
      </div>
      <h4 style="margin:12px 0 6px;">食客评价</h4>
      ${(reviews || []).map(r => `<div class="board-item"><b ${r.user_id ? `onclick="closeModal(); showProfile(${r.user_id})" style="cursor:pointer;"` : ''}>${esc(r.username || '')}</b> <span style="color:#f5a623;">${'★'.repeat(r.stars)}${'☆'.repeat(5 - r.stars)}</span><div>${esc(r.content)}</div>${r.reply ? `<div class="b-meta">商家回复：${esc(r.reply)}</div>` : ''}<div class="b-meta">${new Date(r.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">还没有评价，下单后来说说味道</div>'}
    </div>`);
    window._dishDrawer22 = { dish_key: d.dish_key, name: d.name, price_cents: d.price_cents, flash: d.flash, options: d.options || [], shop_key: d.shop_key };
  };
  window.dishQty22 = (delta) => { const el = $('dishQty22'); if (el) el.textContent = Math.max(1, Math.min(99, Number(el.textContent || 1) + delta)); };
  window.addDishToCartQty22 = () => {
    const dish = window._dishDrawer22; if (!dish) return;
    const qty = Math.max(1, Number(($('dishQty22') || {}).textContent || 1));
    const names = [...document.querySelectorAll('.dish-opt22:checked')].map(x => x.value);
    if (dish.shop_key && FOOD.cart && FOOD.cart.shopKey !== dish.shop_key) { FOOD.cart = { shopKey: dish.shop_key, items: [] }; FOOD.shopKey = dish.shop_key; }
    if (!FOOD.cart) FOOD.cart = { shopKey: dish.shop_key, items: [] };
    pushCartItem(dish, names, qty);
    toast('已加入购物车');
  };
  window.startGroupbuy = async (dishKey) => {
    const pw = await pinPadAsk({ title: '发起拼团', sub: '发起人先按原价付款入团，成团后自动退差价' }); if (pw === null) return;
    const r = await api('/api/merchant/groupbuy/start', { method: 'POST', body: { dish_key: dishKey, need: 2, pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('👥 拼团已发起（拼团价 ' + Y(r.group_cents) + '，已入团 ' + (r.joined || 1) + '/' + (r.need || 2) + '），邀好友参团'); closeModal(); if (FOOD.view === 'shop') renderShop(); }
  };
  window.joinGroupbuy = async (id) => {
    const pw = await pinPadAsk({ title: '参与拼团', sub: '按原价付款，成团后自动退差价' }); if (pw === null) return;
    const r = await api('/api/merchant/groupbuy/' + id + '/join', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.settled ? '🎉 拼团成功！差价已退回钱包' : `已参团（${r.joined}/${r.need}）`); renderShop(); }
  };

  /* ---------- 购物车与结算 ---------- */
  window.addComboToCart = (dishKey, name, price) => {
    FOOD.cart.items.push({ dish_key: dishKey, name, qty: 1, price_cents: price, options: [], opt_text: '套餐' });
    renderCartBar(); toast('已加入购物车');
  };
  window.addDishToCart = (dish) => {
    if (dish.shop_key && FOOD.cart && FOOD.cart.shopKey !== dish.shop_key) { FOOD.cart = { shopKey: dish.shop_key, items: [] }; FOOD.shopKey = dish.shop_key; }
    if (!FOOD.cart) FOOD.cart = { shopKey: dish.shop_key, items: [] };
    if (dish.options && dish.options.length) return openOptionsPicker(dish);
    pushCartItem(dish, []);
  };
  /* (22) 购物车本地持久化：saveCart 此前被 3 处调用却从未定义（清空/改量会抛 ReferenceError 中断渲染），在此补齐 */
  function saveCart() {
    try {
      if (FOOD.cart && FOOD.cart.items && FOOD.cart.items.length) localStorage.setItem('xc_food_cart22', JSON.stringify(FOOD.cart));
      else localStorage.removeItem('xc_food_cart22');
    } catch {}
  }
  window.saveCart = saveCart;
  function restoreCart22() {
    if (FOOD.cart) return;
    try { const c = JSON.parse(localStorage.getItem('xc_food_cart22') || 'null'); if (c && c.shopKey && Array.isArray(c.items) && c.items.length) { FOOD.cart = c; FOOD.shopKey = c.shopKey; } } catch {}
  }
  function pushCartItem(dish, optNames, qty) {
    const opts = (dish.options || []).filter(o => optNames.includes(o.name));
    const delta = opts.reduce((s, o) => s + (o.delta_cents || 0), 0);
    const base = dish.flash ? dish.flash.price_cents : dish.price_cents;
    const optText = optNames.join('、');
    const n = Math.max(1, Math.floor(Number(qty) || 1));
    const found = FOOD.cart.items.find(i => i.dish_key === dish.dish_key && i.opt_text === optText);
    if (found) found.qty += n;
    else FOOD.cart.items.push({ dish_key: dish.dish_key, name: dish.name, qty: n, price_cents: base + delta, options: optNames, opt_text: optText });
    saveCart();
    renderCartBar();
  }
  window.openOptionsPicker = (dish) => {
    openModal(`<h3>${esc(dish.name)} · 加料/规格</h3>
      ${dish.options.map(o => `<label class="opt-row"><input type="checkbox" class="dish-opt" value="${esc(o.name)}" style="width:auto;"> ${esc(o.name)}${o.delta_cents ? ' +' + Y(o.delta_cents) : '（免费）'}</label>`).join('')}
      <div class="row"><button class="primary" id="optGo">加入购物车</button></div>`);
    $('optGo').onclick = () => {
      const names = [...document.querySelectorAll('.dish-opt:checked')].map(x => x.value);
      closeModal(); pushCartItem(dish, names);
    };
  };
  function cartTotal() { return (FOOD.cart ? FOOD.cart.items : []).reduce((s, i) => s + i.price_cents * i.qty, 0); }
  function renderCartBar() {
    /* (32·I) 流内购物车条已删除（曾跟随列表滚动并遮挡店铺卡）：#cartBar 保持为空，结算统一走底部固定栏 */
    const bar = $('cartBar');
    if (bar) bar.innerHTML = '';
    syncFoodCartBar();
  }
  /* 常驻购物车条：fixed 在外卖页内（页面隐藏自动隐藏），永远在视口底部、四标签之上 */
  function syncFoodCartBar() {
    const page = $('pageFood'); if (!page) return;
    let bar = $('foodCartFloat');
    if (!bar) { bar = document.createElement('div'); bar.id = 'foodCartFloat'; page.appendChild(bar); }
    const n = FOOD.cart ? FOOD.cart.items.reduce((s, i) => s + i.qty, 0) : 0;
    const total = cartTotal();
    const inFoodViews = ['shops', 'shop'].includes(FOOD.view); /* fix1301 */
    if (!n || !inFoodViews) { bar.style.display = 'none'; page.style.paddingBottom = ''; return; }
    const shop = (FOOD.view === 'shop' && FOOD.shop) ? FOOD.shop : (FOOD.cart.shop || {});
    const lack = Math.max(0, (shop.min_order_cents || 0) - total);
    bar.style.display = 'flex';
    bar.classList.add('fcb33');
    /* (32·I) 固定结算栏三段式：左图标+红色数量徽标（点开抽屉）/ 中已选件数与合计 / 右去结算（既有确认订单流） */
    bar.innerHTML = `<span class="fcb-ic" onclick="openCartDrawer22()">${typeof ic20 === 'function' ? ic20('bag', 25) : ''}<em>${n}</em></span>
      <span class="fcb-sum" onclick="openCartDrawer22()" style="cursor:pointer;"><b>已选 ${n} 件 · 合计 ${Y(total)}</b><small>${lack ? '还差 ' + Y(lack) + ' 起送' : esc(shop.name || '购物车')}</small></span>
      <span class="grow"></span>
      <button class="primary" ${lack ? 'disabled' : ''} onclick="openCheckout()">去结算</button>`;
    /* 商品列表底部留白 ≥ 栏高，最后一项不被固定栏遮挡 */
    page.style.paddingBottom = '92px';
  }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  /* (22) 半屏购物车抽屉：增减数量、写备注、去结算（走既有下单链路） */
  window.openCartDrawer22 = () => {
    const c = FOOD.cart;
    if (!c || !c.items.length) return;
    const total = cartTotal();
    const shop = FOOD.shop || c.shop || {};
    const lack = Math.max(0, (shop.min_order_cents || 0) - total);
    openModal(`<h3>购物车 · ${esc(shop.name || c.shopKey || '')}</h3>
      ${c.items.map((i, ix) => `<div class="board-item cart-line">
        <span class="grow"><b>${esc(i.name)}</b>${i.opt_text ? `<div class="b-meta">${esc(i.opt_text)}</div>` : ''}<div class="b-meta">${Y(i.price_cents)} / 份</div></span>
        <span class="qty-ctl"><button onclick="cartQtyDrawer22(${ix},-1)" aria-label="减少">−</button><b>${i.qty}</b><button onclick="cartQtyDrawer22(${ix},1)" aria-label="增加">＋</button></span>
        <b class="cart-line-sum">${Y(i.price_cents * i.qty)}</b>
        <button class="ghost small" onclick="cartRemoveDrawer22(${ix})">删除</button>
      </div>`).join('')}
      <div class="field"><label>备注（口味、餐具等，商家可见）</label><input id="cartRemark22" placeholder="如：少辣，不要香菜" value="${esc(c.remark || '')}"></div>
      <div class="b-meta">${lack ? '还差 ' + Y(lack) + ' 起送' : '已满足起送'} · 合计 <b style="color:var(--accent);">${Y(total)}</b>（打包/配送/优惠在结算页计算）</div>
      <div class="row"><button class="ghost" onclick="cartRemarkSave22(); clearFoodCart()">清空</button><button class="primary" style="flex:1;" ${lack ? 'disabled' : ''} onclick="cartRemarkSave22(); closeModal(); openCheckout()">去结算</button></div>`);
  };
  window.cartRemoveDrawer22 = (ix) => {
    if (!FOOD.cart) return;
    FOOD.cart.items.splice(ix, 1);
    if (!FOOD.cart.items.length) { FOOD.cart = null; saveCart(); closeModal(); foodRender(); return; }
    saveCart(); renderCartBar(); openCartDrawer22();
  };
  window.cartRemarkSave22 = () => { const el = $('cartRemark22'); if (el && FOOD.cart) { FOOD.cart.remark = el.value.slice(0, 200); saveCart(); } };
  window.cartQtyDrawer22 = (ix, d) => {
    const it = FOOD.cart && FOOD.cart.items[ix]; if (!it) return;
    it.qty += d;
    if (it.qty <= 0) FOOD.cart.items.splice(ix, 1);
    if (FOOD.cart && !FOOD.cart.items.length) { FOOD.cart = null; saveCart(); closeModal(); foodRender(); return; }
    saveCart(); renderCartBar(); openCartDrawer22();
  };
  window.clearFoodCart = async () => { if (await uiConfirm('清空购物车？')) { FOOD.cart = null; saveCart(); foodRender(); } };
  /* fix1301 删不可达购物车整页 renderCartPage/cartQtyAt/cartRemoveAt（无 foodGo('cart') 入口，购物车统一走半屏抽屉 openCartDrawer22 + 结算 openCheckout，功能不丢） */
  window.openCheckout = async () => {
    const mine = await api('/api/merchant/coupons/mine').catch(() => []);
    const usable = (mine || []).filter(c => !c.used_order_id && (c.shop_key === FOOD.shopKey || (c.scope === 'platform' && FOOD.shop && FOOD.shop.platform)));
    openModal(`<h3>🧾 确认订单 · ${esc(FOOD.shop ? FOOD.shop.name : '')}</h3>
      ${FOOD.cart.items.map(i => `<div class="dish-row"><span class="grow"><b>${esc(i.name)}</b>${i.opt_text ? `<div class="b-meta">${esc(i.opt_text)}</div>` : ''}</span><span>×${i.qty}</span><span class="dish-price">${Y(i.price_cents * i.qty)}</span></div>`).join('')}
      <div class="field"><label>优惠券</label><select id="coCoupon"><option value="">不用券</option>${usable.map(c => `<option value="${c.id}">${esc(c.title || '优惠券')} 满${Y(c.min_cents)}减${Y(c.off_cents)}${c.scope === 'platform' ? '（平台通用）' : ''}</option>`).join('')}</select></div>
      <div class="field"><label>优惠码（商家活动码，可选）</label><input id="coPromo" placeholder="如 WELCOME10"></div>
      <div class="field"><label>备注（商家可见）</label><input id="coRemark" placeholder="如：少辣，不要香菜" value="${esc((FOOD.cart && FOOD.cart.remark) || '')}"></div>
      <div class="field"><label style="display:flex; align-items:center; gap:8px;"><input type="checkbox" id="coPre" style="width:auto;"> 预订（延时派送）</label></div>
      <div class="field hidden" id="coPreBox"><label>多少分钟后开始派送（1–60 分钟）</label><input id="coPreMin" type="number" value="30" min="1" max="60"></div>
      <div id="coPreview" class="b-meta">正在计算价格…</div>
      <div class="row"><button class="primary" id="coPay">确认付款</button></div>`);
    const body = () => ({
      shop_key: FOOD.shopKey,
      items: FOOD.cart.items.map(i => ({ dish_key: i.dish_key, qty: i.qty, options: i.options || [] })),
      coupon_id: Number($('coCoupon').value) || undefined,
      promo_code: $('coPromo').value.trim() || undefined,
      remark: ($('coRemark') ? $('coRemark').value.trim() : '') || undefined,
      preorder_secs: $('coPre').checked ? Number($('coPreMin').value) * 60 : 0,
    });
    async function refreshPreview() {
      const p = await api('/api/merchant/order/preview', { method: 'POST', body: body() }).catch(e => { $('coPreview').textContent = uiErrText38(e); return null; });
      if (!p) return;
      window._coPreview44 = p;
      $('coPreview').innerHTML = `菜品小计：<b>${Y(p.goods_cents)}</b>` +
        (p.discounts || []).map(d => `<br>${esc(d.label)}：<b>−${Y(d.off_cents)}</b>`).join('') +
        `<br>打包费：<b>${Y(p.packing_cents)}</b> · 配送费：<b>${Y(p.delivery_cents)}</b><br>应付合计：<b style="font-size:16px; color:var(--text);">${Y(p.total_cents)}</b>`;
    }
    $('coPre').onchange = () => { $('coPreBox').classList.toggle('hidden', !$('coPre').checked); refreshPreview(); };
    $('coCoupon').onchange = refreshPreview;
    $('coPromo').onchange = refreshPreview;
    refreshPreview();
    $('coPay').onclick = async () => {
      /* (44) 最终确认一步：先弹确认订单（品名/合计来自服务端 preview 真实试算），确认后才输支付密码扣款下单 */
      const pv = window._coPreview44;
      if (!pv) { toast('价格还在计算，请稍候'); return; }
      const ok = await uiConfirm('确认订单：' + FOOD.cart.items.map(i => i.name + '×' + i.qty).join('、') + '，应付合计 ' + Y(pv.total_cents) + '（含打包 ' + Y(pv.packing_cents) + ' / 配送 ' + Y(pv.delivery_cents) + '）。确认后将输入支付密码付款。', { okText: '确认下单' });
      if (!ok) return;
      const pw = await pinPadAsk({ title: '外卖付款', sub: '从钱包付款', anchor: $('coPay') }); if (pw === null) return; // (v1.11·I) anchor 防迟到弹窗
      const r = await api('/api/merchant/order', { method: 'POST', body: { ...body(), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) {
        FOOD.cart.items = []; FOOD.cart.remark = ''; saveCart();
        closeModal();
        toast(r.status === 'delivering' ? '🛵 已下单，派送中' : '🧾 已下单，等商家接单');
        FOOD.view = 'orders'; foodRender();
      }
    };
  };

  /* ---------- 我的订单 ---------- */
  let ordersTimer = null;
  async function renderOrders() {
    const hub = $('foodHub');
    const orders = await api('/api/merchant/orders/mine').catch(() => []);
    hub.innerHTML = hubHead() + (orders || []).map(o => {
      const left = o.deliver_at ? Math.max(0, Math.round((o.deliver_at - Date.now()) / 1000)) : 0;
      return `<div class="board-item">
        <div class="shop-card-t"><b>${esc(o.shop_name)}</b><span class="order-status">${STATUS[o.status] || o.status}</span></div>
        <div class="b-meta">${o.items.map(i => esc(i.name) + (i.options && i.options.length ? '（' + i.options.map(esc).join('、') + '）' : '') + '×' + i.qty).join('、')}</div>
        <div class="b-meta">实付 ${Y(o.total_cents)}（含打包 ${Y(o.packing_cents)} / 配送 ${Y(o.delivery_cents)}${o.discount_cents ? '，已优惠 ' + Y(o.discount_cents) : ''}）· ${new Date(o.created_at).toLocaleString('zh-CN')}</div>
        ${o.remark ? `<div class="b-meta">备注：${esc(o.remark)}</div>` : ''}
        ${o.status === 'delivering' ? `<div class="deliver-bar"><div style="width:${left <= 0 ? 100 : Math.max(8, 100 - left / Math.max(1, o.deliver_secs) * 100)}%"></div></div><div class="b-meta">🛵 派送中，预计 ${left} 秒后送达</div>` : ''}
        ${o.status === 'refund_pending' ? `<div class="b-meta">退款申请中：${esc(o.refund_reason || '')}，等商家处理（48 小时未处理平台自动通过）</div>` : ''}
        ${o.refund_reply && o.status !== 'refund_pending' ? `<div class="b-meta">商家回复：${esc(o.refund_reply)}</div>` : ''}
        <div class="row" style="margin-top:6px;">
          ${o.status === 'arrived' ? `<button class="primary small" onclick="confirmOrder(${o.id})">确认收货</button>` : ''}
          ${o.status === 'paid' ? `<button class="ghost small" onclick="cancelOrder(${o.id})">取消订单（未接单可退）</button>` : ''}
          ${['paid', 'delivering', 'arrived'].includes(o.status) ? `<button class="ghost small" onclick="refundOrder(${o.id}, ${(o.shop_key || '').startsWith('p')})">申请退款</button>` : ''}
          ${o.refund_reply && ['paid', 'delivering', 'arrived'].includes(o.status) ? `<button class="ghost small" onclick="escalateRefund(${o.id})">申请平台介入</button>` : ''}
          ${o.status === 'done' ? o.items.map(i => `<button class="ghost small" data-xcarg1="${esc(i.dish_key)}" data-xcarg2="${esc(i.name)}" onclick="reviewDish(this.dataset.xcarg1, ${o.id}, this.dataset.xcarg2)">评价「${esc(i.name)}」</button>`).join('') : ''}
        </div></div>`;
    }).join('') || '<div class="empty-tip">还没有订单，去逛逛店铺吧</div>';
    clearInterval(ordersTimer);
    if ((orders || []).some(o => o.status === 'delivering')) ordersTimer = setInterval(() => { if (FOOD.view === 'orders') renderOrders(); else clearInterval(ordersTimer); }, 4000);
  }
  window.confirmOrder = async (id) => {
    const r = await api('/api/merchant/orders/' + id + '/confirm', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('✅ 已确认收货，来给菜品打个分吧'); renderOrders(); }
  };
  window.cancelOrder = async (id) => {
    if (!await uiConfirm('取消订单并退款？')) return;
    const r = await api('/api/merchant/orders/' + id + '/cancel', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('💰 已取消，款项退回钱包'); renderOrders(); }
  };
  window.refundOrder = async (id, isPlatform) => {
    // (38·AD) 平台自营单提交前明示：提交后自动退款，无需商家确认；商家店走 48h 超时自动通过
    if (isPlatform) {
      if (!await uiConfirm('这是平台自营订单：提交后将自动退款到账，无需商家确认。确定申请退款？', { okText: '确认申请退款' })) return;
    } else {
      if (!await uiConfirm('申请退款后商家有 48 小时处理：同意即退款到账，拒绝需填理由；48 小时未处理平台自动通过。确定申请？', { okText: '确认申请退款' })) return;
    }
    const reason = await uiPrompt('申请退款原因（商家会看到）'); if (reason === null) return;
    const r = await api('/api/merchant/orders/' + id + '/refund', { method: 'POST', body: { reason } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.auto ? '💰 平台自营已自动退款到账' : '已提交，等待商家处理（48 小时未处理自动通过）'); renderOrders(); }
  };
  window.escalateRefund = async (id) => {
    if (!await uiConfirm('商家已拒绝这笔退款，申请平台介入后由平台客服处理。确定申请？', { okText: '申请平台介入' })) return;
    const r = await api('/api/merchant/orders/' + id + '/refund-escalate', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已提交平台介入，工单 #' + r.feedback_id + '，请留意反馈中心回复'); renderOrders(); }
  };
  window.reviewDish = (dishKey, orderId, name) => {
    openModal(`<h3>⭐ 评价「${esc(name)}」</h3>
      <div class="field"><label>星级</label><select id="rvStars"><option value="5">★★★★★ 5 星</option><option value="4">★★★★ 4 星</option><option value="3">★★★ 3 星</option><option value="2">★★ 2 星</option><option value="1">★ 1 星</option></select></div>
      <div class="field"><label>评价内容（写满 10 字有 ¥0.50 评价奖励）</label><textarea id="rvText" rows="3" placeholder="味道、分量、包装都说说"></textarea></div>
      <div class="row"><button class="primary" data-xcarg1="${esc(dishKey)}" onclick="submitReview(this.dataset.xcarg1, ${orderId})">提交评价</button></div>`);
  };
  window.submitReview = async (dishKey, orderId) => {
    const r = await api('/api/merchant/reviews', { method: 'POST', body: { dish_key: dishKey, order_id: orderId, stars: Number($('rvStars').value), content: $('rvText').value } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.reward_cents ? '⭐ 评价成功，奖励 ¥0.50 已到账' : '⭐ 评价成功'); closeModal(); renderOrders(); }
  };

  /* ---------- 榜单（销量/评分/认证商家） ---------- */
  async function renderRank() {
    const hub = $('foodHub');
    if (FOOD.rankType === 'verified') {
      const shops = await api('/api/merchant/shops').catch(() => []);
      hub.innerHTML = hubHead() + rankTabs() + (shops || []).filter(s => s.verified || s.official).map((s, i) => `
        <div class="dish-row"><span class="hot-rank r${Math.min(i + 1, 4)}">${i + 1}</span>
        <span class="grow" data-xcarg1="${esc(s.key)}" onclick="openShopPage(this.dataset.xcarg1)"><b>${esc(s.name)}</b>${badges(s)}<div class="b-meta">已售 ${s.sales || 0} 单 · 粉丝 ${s.followers || 0}</div></span></div>`).join('') || '<div class="empty-tip">还没有认证商家</div>';
      return;
    }
    hub.innerHTML = hubHead() + rankTabs() + '<div class="empty-tip">加载中…</div>';
    const rows = await api('/api/merchant/rankings?type=' + FOOD.rankType).catch(() => []);
    const hub2 = $('foodHub');
    hub2.innerHTML = hubHead() + rankTabs() + (rows || []).map((d, i) => `<div class="dish-row"><span class="hot-rank r${Math.min(i + 1, 4)}">${i + 1}</span>
      <span class="grow" data-xcarg1="${esc(d.dish_key)}" onclick="openDishDetail(this.dataset.xcarg1)"><b>${esc(d.name)}</b><div class="b-meta">${esc(d.cuisine || '')} ${esc(d.category || '')}</div></span>
      <span class="b-meta">${FOOD.rankType === 'sales' ? '月售 ' + (d.sales || 0) : '★ ' + (d.rating || '暂无') + '（' + (d.rating_count || 0) + '评）'}</span>
      <span class="dish-price">${Y(d.flash ? d.flash.price_cents : d.price_cents)}</span></div>`).join('') || '<div class="empty-tip">暂无数据</div>';
  }
  function rankTabs() {
    return `<div class="row" style="margin-bottom:8px;"><button class="ghost small ${FOOD.rankType === 'sales' ? 'active-chip' : ''}" onclick="FOOD.rankType='sales'; foodRender()">🔥 销量榜</button>
    <button class="ghost small ${FOOD.rankType === 'rating' ? 'active-chip' : ''}" onclick="FOOD.rankType='rating'; foodRender()">⭐ 评分榜</button>
    <button class="ghost small ${FOOD.rankType === 'verified' ? 'active-chip' : ''}" onclick="FOOD.rankType='verified'; foodRender()">✅ 认证商家榜</button></div>`;
  }

  /* ---------- 商家中心 ---------- */
  async function renderCenter() {
    const hub = $('foodHub');
    const [ov, mine] = await Promise.all([api('/api/merchant/center/overview').catch(() => null), api('/api/f12/shops/mine').catch(() => [])]);
    const myShops = (ov && ov.shops) || [];
    const approved = myShops.filter(s => s.status === 'approved');
    if (!approved.length) {
      /* (22) 未通过审核时：新版入驻表单入口 + 我的申请记录 + 平台消息（驳回原因在这里看得到） */
      hub.innerHTML = hubHead() + `<div class="board-item"><b>商家入驻</b>
        <div class="b-meta">开自己的店：上架菜品、接单赚钱，货款直接进你的钱包。提交入驻后平台审核，结果会同步到下方「消息与申请」。</div>
        <div class="row" style="margin-top:8px;"><button class="primary" onclick="openShopApplyF13()">填写入驻申请</button></div></div>
        <div id="centerBody"></div>`;
      centerMessagesApps($('centerBody'), mine || []);
      return;
    }
    const s = approved.find(x => x.id === FOOD.centerShopId) || approved[0];
    FOOD.centerShopId = s.id;
    FOOD._cs = s;
    /* (22) 店铺内 Tab 定版：门店信息 / 菜品管理 / 消息与申请 为主 Tab，其余既有页（概览/订单/评价/营销/收入）原样保留不丢 */
    const tabs = [['overview', '概览'], ['settings', '门店信息'], ['dishes', '菜品管理'], ['msgs', '消息与申请'], ['orders', '订单'], ['reviews', '评价'], ['marketing', '营销'], ['income', '收入']];
    hub.innerHTML = hubHead() + `<div class="board-item"><b>${esc(s.name)}</b> <span class="shop-kind merc">商家店</span>${badges(s)}
      <div class="b-meta">今日 ${s.today_orders || 0} 单 · 今日收入 ${Y(s.today_income_cents)} · 待接单 ${s.pending_orders || 0} · 待处理退款 ${s.pending_refunds || 0} · 钱包余额 ${Y(ov.wallet_balance_cents)}</div>
      ${approved.length > 1 ? `<div class="row" style="margin-top:6px;">${approved.map(x => `<button class="ghost small ${x.id === s.id ? 'active-chip' : ''}" onclick="FOOD.centerShopId=${x.id}; foodRender()">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>
      <div class="cat-chips">${tabs.map(([k, lb]) => `<button class="${FOOD.centerTab === k ? 'active' : ''}" data-xcarg1="${esc(k)}" onclick="FOOD.centerTab=this.dataset.xcarg1; foodRender()">${lb}</button>`).join('')}</div>
      <div id="centerBody"><div class="empty-tip">加载中…</div></div>`;
    ({ overview: centerOverview, dishes: centerDishes, orders: centerOrders, reviews: centerReviews, marketing: centerMarketing, income: centerIncome, settings: centerSettings, msgs: () => centerMessagesApps($('centerBody')) })[FOOD.centerTab](s);
  }
  /* (22) 消息与申请：平台消息（审核通知/驳回原因）+ 我的申请记录（与后台审核中心同一条记录） */
  async function centerMessagesApps(el, mineCache) {
    if (!el) return;
    const [msg, apps] = await Promise.all([
      api('/api/merchant/center/messages').catch(() => ({ messages: [], unread: 0 })),
      api('/api/merchant/center/applications').catch(() => []),
    ]);
    const stTag = st => st === 'pending' ? '<span class="tag22 pend">待审核</span>' : st === 'approved' ? '<span class="tag22 ok">已通过</span>' : st === 'resolved' ? '<span class="tag22 ok">已处理</span>' : '<span class="tag22 bad">已驳回</span>';
    el.innerHTML = `
      <div class="board-item"><b>平台消息</b>${msg.unread ? ` <span class="tag22 pend">${msg.unread} 条未读</span>` : ''}
        ${(msg.messages || []).map(m => `<div class="board-item" style="margin-top:8px;"><b>${esc(m.title)}</b><div style="font-size:13.5px; margin-top:2px;">${esc(m.body || '')}</div><div class="b-meta">${new Date(m.created_at).toLocaleString('zh-CN')}</div></div>`).join('') || '<div class="empty-tip">暂无平台消息，审核结果会第一时间发到这里</div>'}</div>
      <div class="board-item"><b>我的申请记录</b>
        ${(apps || []).map(a => `<div class="board-item" style="margin-top:8px;"><div class="shop-card-t"><b>${esc(a.title)}</b>${stTag(a.status)}</div>
          <div class="b-meta">${esc(a.kind_label)} · ${new Date(a.created_at).toLocaleString('zh-CN')}</div>
          ${a.status === 'rejected' && a.reason ? `<div style="color:#c0271a; font-size:13px;">驳回原因：${esc(a.reason)}</div>` : ''}
          ${a.kind === 'shop' && a.status === 'rejected' ? `<div class="row" style="margin-top:6px;"><button class="primary small" onclick="openShopApplyF13(${a.id})">重新编辑并提交</button></div>` : ''}
        </div>`).join('') || '<div class="empty-tip">还没有申请记录</div>'}</div>`;
    if (msg.unread) api('/api/merchant/center/messages/read', { method: 'POST', body: {} }).catch(() => {});
  }
  function centerOverview(s) {
    $('centerBody').innerHTML = `<div class="board-item">
      <div>今日订单 <b>${s.today_orders || 0}</b> · 今日收入 <b>${Y(s.today_income_cents)}</b></div>
      <div>累计销量 <b>${s.sales || 0}</b> 单 · 累计营业额 <b>${Y(s.turnover_cents)}</b> · 粉丝 <b>${s.followers || 0}</b></div>
      <div class="b-meta">待接单 ${s.pending_orders || 0} · 待处理退款 ${s.pending_refunds || 0}（货款实时进钱包，账本在「收入」页可查）</div></div>`;
  }
  async function centerDishes(s) {
    const [rows, cats] = await Promise.all([
      api('/api/merchant/center/shops/' + s.id + '/dishes').catch(() => []),
      api('/api/merchant/center/shops/' + s.id + '/categories').catch(() => []),
    ]);
    FOOD._dishCats22 = cats || [];
    FOOD._dishRows22 = rows || [];
    const catNames = (cats || []).map(c => c.name);
    $('centerBody').innerHTML = `
      <div class="board-item"><b>菜品分类</b>
        <div class="dish-catbar22">${(cats || []).map(c => `<span class="dish-catchip22">${esc(c.name)}（${c.dish_count}）<button class="ghost small" data-xcarg1="${esc((c.name).replace(/'/g, "\\'"))}" onclick="renameDishCat22(${c.id}, this.dataset.xcarg1)">改名</button><button class="ghost small" onclick="deleteDishCat22(${c.id})">删</button></span>`).join('') || '<span class="b-meta">还没有分类，先新建一个</span>'}
        <button class="primary small" onclick="addDishCat22(${s.id})">＋ 新建分类</button></div>
        <div class="b-meta">删除分类不会删菜品（菜品会变成未分类）；改名会同步刷到该分类的菜品上。</div></div>
      <div class="board-item"><b>上架新菜（数量不限）</b>
      <div class="field"><label>从菜品库挑（1500+ 道真实菜名，点选自动填）</label>
        <div class="row"><input id="cdFind" placeholder="搜菜名，如：宫保鸡丁" style="flex:1;"><button class="ghost small" onclick="findCatalogDish()">搜索菜品库</button></div>
        <div id="cdFindResult"></div></div>
      <div class="field"><label>菜名</label><input id="cdName"></div>
      <div class="field"><label>价格（元）/ 原价（元，可空）</label><div class="row"><input id="cdPrice" type="number" step="0.5" placeholder="价格" style="flex:1;"><input id="cdOrig" type="number" step="0.5" placeholder="原价（划线价）" style="flex:1;"></div></div>
      <div class="field"><label>分类</label><select id="cdCat"><option value="">未分类</option>${catNames.map(n => `<option>${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label>描述</label><input id="cdDesc" placeholder="一句话介绍，如：现炒锅气足，微辣下饭"></div>
      <div class="field"><label>标签（可多选）</label><div class="row">${['招牌', '辣', '新品', '热销', '素食'].map(t => `<label style="display:flex; gap:4px; align-items:center;"><input type="checkbox" class="cdTag" value="${t}" style="width:auto;"> ${t}</label>`).join('')}</div></div>
      <div class="field"><label>库存（-1 = 不限）</label><input id="cdStock" type="number" value="-1"></div>
      <div class="field"><label>图片（可多张）/ 视频（一段）</label>
        <div class="row"><button class="ghost small" onclick="pickDishMedia22('cdImgs', 'image')">＋ 图片</button><button class="ghost small" onclick="pickDishMedia22('cdVideo', 'video')">＋ 视频</button></div>
        <div id="cdImgs" class="dish-thumbs22"></div><div id="cdVideo"></div></div>
      <div class="field"><label>加料选项（每行：名称 +加价元，可空）</label><textarea id="cdOpts" rows="2" placeholder="大份 5&#10;加辣 0"></textarea></div>
      <div class="field"><label style="display:flex; gap:8px; align-items:center;"><input type="checkbox" id="cdSig" style="width:auto;"> 设为招牌菜</label></div>
      <div class="row"><button class="primary" onclick="createCenterDish(${s.id})">上架</button></div></div>
      <div class="b-meta" style="margin:4px 2px;">拖动左侧手柄可调整同分类内的展示顺序（桌面端）；也可以用 ↑ ↓ 按钮。点「编辑」改全部字段。</div>
      ${(rows || []).map((d, ix) => { const did = Number(String(d.dish_key).slice(1)); const img = (d.images || [])[0] || ''; return `<div class="dish-row dish-mgrow22" draggable="true" data-dix="${ix}" ondragstart="dishDragStart22(event, ${ix})" ondragover="event.preventDefault()" ondrop="dishDrop22(event, ${ix})">
        <span class="dish-drag22" title="拖动调序">⠿</span>
        ${img ? `<img class="dish-card22-img" src="${esc(img)}" alt="" loading="lazy" data-xcarg1="${esc(img)}" onclick="openLightbox(this.dataset.xcarg1)">` : ''}
        <span class="grow"><b>${esc(d.name)}</b>${d.signature ? ' <span class="dish-sig">招牌</span>' : ''}${(d.tags || []).length ? ` <span class="b-meta">${d.tags.map(esc).join(' / ')}</span>` : ''}<div class="b-meta">${esc(d.category || '未分类')} · 销量 ${d.sales || 0} · 库存 ${d.stock === -1 ? '不限' : d.stock} · ★ ${d.rating || '暂无'}（${d.rating_count || 0}）${d.status === 'off' ? ' · 已下架' : ''}</div></span>
        <span class="dish-price">${Y(d.price_cents)}</span>
        <button class="ghost small" onclick="moveDish22(${ix}, -1)">↑</button>
        <button class="ghost small" onclick="moveDish22(${ix}, 1)">↓</button>
        <button class="ghost small" onclick="openDishEditor22(${did})">编辑</button>
        <button class="ghost small" onclick="toggleCenterDish(${did})">删除</button></div>`; }).join('')}`;
    window._cdMedia22 = { images: [], video: '' };
  }
  /* (22) 分类管理 */
  window.addDishCat22 = async (shopId) => {
    const name = await uiPrompt('新分类名（如：热菜 / 主食 / 饮品）'); if (!name) return;
    const r = await api('/api/merchant/center/shops/' + shopId + '/categories', { method: 'POST', body: { name } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) centerDishes(FOOD._cs);
  };
  window.renameDishCat22 = async (id, old) => {
    const name = await uiPrompt('分类改名为', old); if (!name || name === old) return;
    const r = await api('/api/merchant/center/categories/' + id, { method: 'PUT', body: { name } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) centerDishes(FOOD._cs);
  };
  window.deleteDishCat22 = async (id) => {
    if (!await uiConfirm('删除这个分类？该分类下的菜品不会被删，只会变成未分类。')) return;
    const r = await api('/api/merchant/center/categories/' + id, { method: 'DELETE' }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) centerDishes(FOOD._cs);
  };
  /* (22) 菜品媒体上传（走既有 upload + 配额台账） */
  window.pickDishMedia22 = (target, kind) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = kind === 'video' ? 'video/*' : 'image/*'; if (kind === 'image') inp.multiple = true;
    inp.onchange = async () => {
      for (const f of [...inp.files]) {
        try {
          const up = await upload(kind, f);
          if (kind === 'image') { window._cdMedia22.images.push(up.url); renderCdThumbs22(); }
          else { window._cdMedia22.video = up.url; $('cdVideo').innerHTML = `<video src="${esc(up.url)}" controls playsinline style="width:160px; border-radius:10px;"></video> <button class="ghost small" onclick="window._cdMedia22.video=''; this.parentElement.innerHTML=''">移除视频</button>`; }
        } catch (e) { toast(uiErrText38(e)); }
      }
    };
    inp.click();
  };
  function renderCdThumbs22() {
    const box = $('cdImgs'); if (!box) return;
    box.innerHTML = (window._cdMedia22.images || []).map((u, i) => `<span class="dish-thumb22"><img src="${esc(u)}" alt="" data-xcarg1="${esc(u)}" onclick="openLightbox(this.dataset.xcarg1)"><button onclick="window._cdMedia22.images.splice(${i},1); renderCdThumbs22()">×</button></span>`).join('');
  }
  window.renderCdThumbs22 = renderCdThumbs22;
  /* (22) 拖动调序 + 上下移：写回 sort 字段 */
  window.dishDragStart22 = (ev, ix) => { ev.dataTransfer.setData('text/plain', String(ix)); };
  window.dishDrop22 = async (ev, toIx) => {
    ev.preventDefault();
    const fromIx = Number(ev.dataTransfer.getData('text/plain'));
    if (Number.isNaN(fromIx) || fromIx === toIx) return;
    await reorderDishes22(fromIx, toIx);
  };
  window.moveDish22 = async (ix, d) => { const t = ix + d; if (t < 0 || t >= (FOOD._dishRows22 || []).length) return; await reorderDishes22(ix, t); };
  async function reorderDishes22(fromIx, toIx) {
    const rows = [...(FOOD._dishRows22 || [])];
    const [mv] = rows.splice(fromIx, 1); rows.splice(toIx, 0, mv);
    await Promise.all(rows.map((d, i) => api('/api/merchant/center/dishes/' + Number(String(d.dish_key).slice(1)), { method: 'PUT', body: { sort: i } }).catch(() => null)));
    centerDishes(FOOD._cs);
  }
  /* (22) 菜品全字段编辑器 */
  window.openDishEditor22 = async (did) => {
    const rows = FOOD._dishRows22 || [];
    const d = rows.find(x => Number(String(x.dish_key).slice(1)) === did);
    if (!d) return toast('菜品数据已刷新，请重试');
    const cats = (FOOD._dishCats22 || []).map(c => c.name);
    window._edMedia22 = { images: [...(d.images || [])], video: d.video || '' };
    openModal(`<h3>编辑菜品</h3>
      <div class="field"><label>菜名</label><input id="edName" value="${esc(d.name)}"></div>
      <div class="field"><label>价格（元）/ 原价（元）</label><div class="row"><input id="edPrice" type="number" step="0.5" value="${d.price_cents / 100}" style="flex:1;"><input id="edOrig" type="number" step="0.5" value="${d.orig_price_cents ? d.orig_price_cents / 100 : ''}" placeholder="原价" style="flex:1;"></div></div>
      <div class="field"><label>分类</label><select id="edCat"><option value="">未分类</option>${cats.map(n => `<option ${n === d.category ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <div class="field"><label>描述</label><input id="edDesc" value="${esc(d.desc || '')}"></div>
      <div class="field"><label>标签</label><div class="row">${['招牌', '辣', '新品', '热销', '素食'].map(t => `<label style="display:flex; gap:4px; align-items:center;"><input type="checkbox" class="edTag" value="${t}" ${(d.tags || []).includes(t) ? 'checked' : ''} style="width:auto;"> ${t}</label>`).join('')}</div></div>
      <div class="field"><label>库存（-1 = 不限）/ 状态</label><div class="row"><input id="edStock" type="number" value="${d.stock}" style="flex:1;"><select id="edStatus" style="flex:1;"><option value="on" ${d.status !== 'off' ? 'selected' : ''}>在售</option><option value="off" ${d.status === 'off' ? 'selected' : ''}>下架</option></select></div></div>
      <div class="field"><label>图片 / 视频</label>
        <div class="row"><button class="ghost small" onclick="pickEdMedia22('image')">＋ 图片</button><button class="ghost small" onclick="pickEdMedia22('video')">＋ 视频</button></div>
        <div id="edImgs" class="dish-thumbs22"></div><div id="edVideo">${d.video ? `<video src="${esc(d.video)}" controls playsinline style="width:160px; border-radius:10px;"></video>` : ''}</div></div>
      <div class="field"><label style="display:flex; gap:8px; align-items:center;"><input type="checkbox" id="edSig" ${d.signature ? 'checked' : ''} style="width:auto;"> 招牌菜</label></div>
      <div class="row"><button class="primary" onclick="saveDishEditor22(${did})">保存</button></div>`);
    renderEdThumbs22();
  };
  function renderEdThumbs22() {
    const box = $('edImgs'); if (!box) return;
    box.innerHTML = (window._edMedia22.images || []).map((u, i) => `<span class="dish-thumb22"><img src="${esc(u)}" alt="" data-xcarg1="${esc(u)}" onclick="openLightbox(this.dataset.xcarg1)"><button onclick="window._edMedia22.images.splice(${i},1); renderEdThumbs22()">×</button></span>`).join('');
  }
  window.renderEdThumbs22 = renderEdThumbs22;
  window.pickEdMedia22 = (kind) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = kind === 'video' ? 'video/*' : 'image/*'; if (kind === 'image') inp.multiple = true;
    inp.onchange = async () => {
      for (const f of [...inp.files]) {
        try {
          const up = await upload(kind, f);
          if (kind === 'image') { window._edMedia22.images.push(up.url); renderEdThumbs22(); }
          else { window._edMedia22.video = up.url; $('edVideo').innerHTML = `<video src="${esc(up.url)}" controls playsinline style="width:160px; border-radius:10px;"></video>`; }
        } catch (e) { toast(uiErrText38(e)); }
      }
    };
    inp.click();
  };
  window.saveDishEditor22 = async (did) => {
    const body = { name: $('edName').value.trim(), price_cents: Math.round(Number($('edPrice').value) * 100), orig_price_cents: Math.round(Number($('edOrig').value || 0) * 100),
      category: $('edCat').value, desc: $('edDesc').value.trim(), tags: [...document.querySelectorAll('.edTag:checked')].map(x => x.value),
      stock: Number($('edStock').value), status: $('edStatus').value, signature: $('edSig').checked,
      images: window._edMedia22.images, video: window._edMedia22.video };
    if (!body.name || !(body.price_cents > 0)) return toast('菜名和价格必填');
    const r = await api('/api/merchant/center/dishes/' + did, { method: 'PUT', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已保存'); closeModal(); centerDishes(FOOD._cs); }
  };
  window.findCatalogDish = async () => {
    const kw = $('cdFind').value.trim(); if (!kw) return;
    const d = await api('/api/merchant/dishes?q=' + encodeURIComponent(kw) + '&size=8').catch(() => null);
    $('cdFindResult').innerHTML = (d && d.items || []).filter(x => String(x.dish_key).startsWith('c')).map(x => `<div class="board-item" data-xcarg1="${esc(x.name)}" data-xcarg2="${esc(x.category || '')}" onclick="pickCatalogDish(this.dataset.xcarg1, ${x.price_cents}, this.dataset.xcarg2)"><b>${esc(x.name)}</b> <span class="b-meta">${esc(x.cuisine || '')} ${esc(x.category || '')} · 参考价 ${Y(x.price_cents)}</span></div>`).join('') || '<div class="b-meta">菜品库里没找到，手动填也行</div>';
  };
  window.pickCatalogDish = (name, price, cat) => { $('cdName').value = name; $('cdPrice').value = price / 100; $('cdCat').value = cat; $('cdFindResult').innerHTML = ''; };
  window.createCenterDish = async (shopId) => {
    const options = $('cdOpts').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [n, d] = l.split(/\s+/); return { name: n, delta_cents: Math.round(Number(d || 0) * 100) }; });
    const media = window._cdMedia22 || { images: [], video: '' };
    const body = { name: $('cdName').value.trim(), price_cents: Math.round(Number($('cdPrice').value) * 100), orig_price_cents: Math.round(Number($('cdOrig').value || 0) * 100), category: $('cdCat').value, desc: $('cdDesc').value.trim(), tags: [...document.querySelectorAll('.cdTag:checked')].map(x => x.value), stock: Number($('cdStock').value), signature: $('cdSig').checked, options, images: media.images, video: media.video };
    if (!body.name || !(body.price_cents > 0)) return toast('菜名和价格必填');
    const r = await api('/api/merchant/center/shops/' + shopId + '/dishes', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('已上架'); centerDishes(FOOD._cs); }
  };
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
  window.toggleCenterDish = async (id) => {
    if (!await uiConfirm('下架并删除这道菜？（已产生的订单不受影响）')) return;
    const r = await api('/api/merchant/center/dishes/' + id, { method: 'DELETE' }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) centerDishes(FOOD._cs);
  };
  async function centerOrders() {
    const rows = await api('/api/merchant/center/orders').catch(() => []);
    $('centerBody').innerHTML = (rows || []).map(o => `<div class="board-item">
      <div class="shop-card-t"><b>#${o.id} · ${esc(o.shop_name)}</b><span class="order-status">${STATUS[o.status] || o.status}</span></div>
      <div class="b-meta">${o.items.map(i => esc(i.name) + '×' + i.qty).join('、')} · 实付 ${Y(o.total_cents)}</div>
      ${o.remark ? `<div class="b-meta">备注：${esc(o.remark)}</div>` : ''}
      <div class="b-meta">买家 ${esc(o.buyer_name || '')} · ${new Date(o.created_at).toLocaleString('zh-CN')}</div>
      ${o.status === 'refund_pending' ? `<div class="b-meta" style="color:#e60012;">退款申请：${esc(o.refund_reason || '')}</div>` : ''}
      ${o.refund_reply ? `<div class="b-meta">退款回复：${esc(o.refund_reply)}</div>` : ''}
      <div class="row" style="margin-top:6px;">
        ${o.status === 'paid' ? `<button class="primary small" onclick="acceptOrder(${o.id})">接单</button>` : ''}
        ${o.status === 'refund_pending' ? `<button class="primary small" onclick="decideRefund(${o.id}, true)">同意退款</button><button class="ghost small" onclick="decideRefund(${o.id}, false)">拒绝退款</button>` : ''}
      </div></div>`).join('') || '<div class="empty-tip">暂无订单</div>';
  }
  window.acceptOrder = async (id) => {
    const r = await api('/api/merchant/center/orders/' + id + '/accept', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🛵 已接单，开始派送'); centerOrders(); }
  };
  window.decideRefund = async (id, ok) => {
    let reply = '';
    if (!ok) { reply = await uiPrompt('拒绝退款的理由（买家会看到，必填）'); if (reply === null) return; }
    const r = await api('/api/merchant/center/orders/' + id + '/refund-decide', { method: 'POST', body: { approve: ok, reply } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(ok ? '💰 已同意，退款已到买家钱包' : '已拒绝退款'); centerOrders(); }
  };
  async function centerReviews() {
    const rows = await api('/api/merchant/center/reviews').catch(() => []);
    $('centerBody').innerHTML = (rows || []).map(r => `<div class="board-item"><b>${esc(r.dish_name || '')}</b> <span style="color:#f5a623;">${'★'.repeat(r.stars)}</span>
      <div>${esc(r.content)}</div><div class="b-meta">${esc(r.username || '')} · ${new Date(r.created_at).toLocaleString('zh-CN')}</div>
      ${r.reply ? `<div class="b-meta">已回复：${esc(r.reply)}</div>` : `<div class="row"><input id="rp-${r.id}" placeholder="回复这位食客" style="flex:1;"><button class="ghost small" onclick="replyReview(${r.id})">回复</button></div>`}</div>`).join('') || '<div class="empty-tip">暂无评价</div>';
  }
  window.replyReview = async (id) => {
    const v = $('rp-' + id).value.trim(); if (!v) return;
    const r = await api('/api/merchant/center/reviews/' + id + '/reply', { method: 'POST', body: { reply: v } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) centerReviews();
  };
  async function centerMarketing(s) {
    const key = 'm' + s.id;
    const m = await api('/api/merchant/center/marketing/' + key).catch(() => null);
    if (!m) { $('centerBody').innerHTML = '<div class="empty-tip">加载失败</div>'; return; }
    $('centerBody').innerHTML = `
      <div class="board-item"><b>🎟 优惠券</b><div class="b-meta">${(m.coupons || []).map(c => `${esc(c.title)}（满${Y(c.min_cents)}减${Y(c.off_cents)}，已领 ${c.claimed}/${c.total || '不限'}）`).join('、') || '暂无'}</div>
        <div class="row"><input id="mkCTitle" placeholder="券名"><input id="mkCMin" type="number" placeholder="满（元）"><input id="mkCOff" type="number" placeholder="减（元）"><input id="mkCTotal" type="number" placeholder="数量"><button class="primary small" data-xcarg1="${esc(key)}" onclick="mkCoupon(this.dataset.xcarg1)">新建</button></div></div>
      <div class="board-item"><b>⚡ 秒杀</b><div class="b-meta">${(m.flash || []).map(f => `${esc(f.dish_name)} ${Y(f.price_cents)}（已售 ${f.sold}/${f.stock}）`).join('、') || '暂无'}</div>
        <div class="row"><input id="mkFKey" placeholder="菜品键 如 s12"><input id="mkFPrice" type="number" placeholder="秒杀价（元）"><input id="mkFStock" type="number" placeholder="库存"><input id="mkFMins" type="number" placeholder="分钟"><button class="primary small" data-xcarg1="${esc(key)}" onclick="mkFlash(this.dataset.xcarg1)">开启秒杀</button></div></div>
      <div class="board-item"><b>🏷 优惠码</b><div class="b-meta">${(m.promos || []).map(p => esc(p.code) + '（' + (p.pct_off ? p.pct_off + '% off' : '减' + Y(p.off_cents)) + '）').join('、') || '暂无'}</div>
        <div class="row"><input id="mkPCode" placeholder="码 如 WELCOME10"><input id="mkPOff" type="number" placeholder="减（元）"><button class="primary small" data-xcarg1="${esc(key)}" onclick="mkPromo(this.dataset.xcarg1)">新建</button></div></div>
      <div class="board-item"><b>🍱 套餐</b><div class="b-meta">${(m.combos || []).map(c => esc(c.name)).join('、') || '暂无'}（套餐内容填菜品键，逗号分隔）</div>
        <div class="row"><input id="mkBName" placeholder="套餐名"><input id="mkBKeys" placeholder="如 s1,s2"><input id="mkBPrice" type="number" placeholder="套餐价（元）"><button class="primary small" data-xcarg1="${esc(key)}" onclick="mkCombo(this.dataset.xcarg1)">新建</button></div></div>
      <div class="board-item"><b>🚀 视频推流 / 广告</b><div class="b-meta">给挂了你店铺商品的视频买推流，或投放快刷广告（带广告标识，后台启用后展示），费用记入平台流量账户。</div>
        <div class="row"><button class="ghost small" onclick="openBoostCenter()">🚀 我的投放单</button><button class="ghost small" onclick="openAdApply()">📢 投放广告</button></div></div>`;
  }
  window.mkCoupon = async (key) => { const r = await api('/api/merchant/center/coupons', { method: 'POST', body: { shop_key: key, title: $('mkCTitle').value.trim() || '店铺券', min_cents: Number($('mkCMin').value) * 100, off_cents: Number($('mkCOff').value) * 100, total: Number($('mkCTotal').value) || 0 } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('🎟 优惠券已上架'); centerMarketing(FOOD._cs); } };
  window.mkFlash = async (key) => { const r = await api('/api/merchant/center/flash', { method: 'POST', body: { shop_key: key, dish_key: $('mkFKey').value.trim(), price_cents: Number($('mkFPrice').value) * 100, stock: Number($('mkFStock').value) || 10, mins: Number($('mkFMins').value) || 60 } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('⚡ 秒杀已开启'); centerMarketing(FOOD._cs); } };
  window.mkPromo = async (key) => { const r = await api('/api/merchant/center/promos', { method: 'POST', body: { shop_key: key, code: $('mkPCode').value.trim(), off_cents: Number($('mkPOff').value) * 100 } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('🏷 优惠码已生效'); centerMarketing(FOOD._cs); } };
  window.mkCombo = async (key) => { const keys = $('mkBKeys').value.split(',').map(x => x.trim()).filter(Boolean); const r = await api('/api/merchant/center/combos', { method: 'POST', body: { shop_key: key, name: $('mkBName').value.trim(), dish_keys: keys, price_cents: Number($('mkBPrice').value) * 100 } }).catch(e => { toast(uiErrText38(e)); return null; }); if (r) { toast('🍱 套餐已上架'); centerMarketing(FOOD._cs); } };
  async function centerIncome() {
    const rows = await api('/api/merchant/center/income').catch(() => []);
    $('centerBody').innerHTML = `<div class="b-meta" style="margin-bottom:8px;">每一笔货款进账/退款出账都在这里，与钱包账本一一对应</div>` +
      (rows || []).map(t => `<div class="board-item" style="display:flex; justify-content:space-between;"><span>${t.type === 'food_income' ? '🍜 订单货款' : '↩ 退款出账'}<div class="b-meta">${new Date(t.created_at).toLocaleString('zh-CN')} · ${esc(t.note || '')}</div></span><b style="color:${t.amount_cents >= 0 ? '#e60012' : '#00a651'};">${t.amount_cents >= 0 ? '+' : ''}${Y(t.amount_cents)}</b></div>`).join('') || '<div class="empty-tip">暂无流水</div>';
  }
  async function centerSettings(s) {
    FOOD._cs = s;
    $('centerBody').innerHTML = `<div class="board-item">
      <div class="field"><label>店内公告</label><input id="csNotice" value="${esc(s.notice || '')}"></div>
      <div class="field"><label>营业时间（如 09:00-22:00，非营业时间不可下单）</label><input id="csHours" value="${esc(s.open_hours || '')}" placeholder="09:00-22:00"></div>
      <div class="field"><label>起送价（元）</label><input id="csMin" type="number" value="${(s.min_order_cents || 0) / 100}"></div>
      <div class="field"><label>打包费（元）</label><input id="csPack" type="number" value="${(s.packing_fee_cents || 0) / 100}"></div>
      <div class="field"><label>配送费（元）</label><input id="csFee" type="number" value="${(s.delivery_fee_cents || 0) / 100}"></div>
      <div class="field"><label>新客立减（元，0 = 关）</label><input id="csNewbie" type="number" value="${(s.newbie_off_cents || 0) / 100}"></div>
      <div class="field"><label>满减（每行一条：满X 减Y，单位元）</label><textarea id="csFull" rows="3" placeholder="30 5&#10;60 12">${(s.full_reduce ? JSON.parse(s.full_reduce || '[]') : []).map(t => (t.min_cents / 100) + ' ' + (t.off_cents / 100)).join('\n')}</textarea></div>
      <div class="row"><button class="primary" onclick="saveCenterSettings(${s.id})">保存设置</button></div></div>`;
  }
  window.saveCenterSettings = async (shopId) => {
    const full = $('csFull').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [a, b] = l.split(/\s+/); return { min_cents: Math.round(Number(a) * 100), off_cents: Math.round(Number(b) * 100) }; }).filter(t => t.min_cents > 0 && t.off_cents > 0);
    const r = await api('/api/merchant/center/shops/' + shopId + '/settings', { method: 'POST', body: { notice: $('csNotice').value, open_hours: $('csHours').value.trim(), min_order_cents: Number($('csMin').value) * 100, packing_fee_cents: Number($('csPack').value) * 100, delivery_fee_cents: Number($('csFee').value) * 100, newbie_off_cents: Number($('csNewbie').value) * 100, full_reduce: full } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('⚙ 已保存');
  };

  /* ---------- 商家认证（J）：申请/保证金/年检/申诉/特权页/数据升级 ---------- */
  async function renderCertify() {
    const hub = $('foodHub');
    const d = await api('/api/certify/mine').catch(() => null);
    if (!d || !d.shop) { hub.innerHTML = hubHead() + '<div class="empty-tip">先在商家中心完成入驻并通过审核，再来申请认证</div>'; return; }
    const s = d.shop, a = d.application;
    const expireDays = s.verify_expires ? Math.ceil((s.verify_expires - Date.now()) / 86400000) : 0;
    const priv = [
      ['认证徽章全站展示', !!s.verified], ['认证商家专属榜', !!s.verified], ['信用分体系', !!s.verified],
      ['保证金标识（¥500）', !!s.deposit_paid], ['店铺列表优先排序', !!s.verified], ['平台通用券发放权', !!s.verified],
      ['认证年检（1 年期）', !!s.verified], ['撤销与申诉通道', true], ['数据看板升级（7 日趋势）', !!s.verified], ['认证特权页（本页）', true],
    ];
    hub.innerHTML = hubHead() + `<div class="board-item"><b>${esc(s.name)}</b>${badges(s)}
      <div class="b-meta">店铺状态：${s.status}${s.verified ? ` · ✅ 已认证（信用分 ${s.credit_score}）· 有效期至 ${new Date(s.verify_expires).toLocaleDateString('zh-CN')}${expireDays <= 30 ? ' · ⚠️ ' + expireDays + ' 天后到期，请续期' : ''}` : ' · 未认证'}</div>
      ${a ? `<div class="b-meta">最近申请：${a.status}${a.reason ? ' · 原因：' + esc(a.reason) : ''}${a.appeal ? ' · 申诉：' + esc(a.appeal) : ''}</div>` : ''}
    </div>
    ${!s.verified && s.status === 'approved' ? `<div class="board-item"><b>📋 提交认证资料</b>
      <div class="field"><label>经营类目</label><input id="cfCat" placeholder="如 川菜 / 饮品 / 甜品"></div>
      <div class="field"><label>联系方式</label><input id="cfContact" placeholder="手机/微信"></div>
      <div class="field"><label>门头照片</label><input type="file" id="cfStore" accept="image/*"></div>
      <div class="field"><label>资质照片（营业执照等）</label><input type="file" id="cfLicense" accept="image/*"></div>
      <div class="row"><button class="primary" onclick="submitCertify()">提交认证申请</button></div></div>` : ''}
    ${s.verified ? `<div class="board-item"><b>🛡 保证金</b><div class="b-meta">${s.deposit_paid ? '已缴 ¥500，店铺与商品旁展示「保证金」标识；无未处理退款时可退。' : '未缴纳：缴纳后展示保证金标识，顾客更信任。'}</div>
      <div class="row">${s.deposit_paid ? '<button class="ghost small" onclick="refundDeposit()">退保证金</button>' : '<button class="primary small" onclick="payDeposit()">缴 ¥500 保证金</button>'}
      ${expireDays <= 30 ? '<button class="ghost small" onclick="submitCertify(true)">申请年检续期</button>' : ''}</div></div>
    <div class="board-item"><b>📈 近 7 日经营趋势（认证专属看板）</b>
      ${(d.trend || []).map(t => `<div class="b-meta">${esc(t.d)} · ${t.orders} 单 · ${Y(t.income)}</div>`).join('') || '<div class="b-meta">暂无数据</div>'}
      <div class="row" style="margin-top:6px;"><button class="ghost small" onclick="issuePlatformCoupon()">🎟 发平台通用券（认证专属）</button></div></div>` : ''}
    ${a && (a.status === 'rejected' || a.status === 'revoked') ? `<div class="board-item"><b>📣 认证申诉</b>
      <div class="field"><label>申诉说明</label><textarea id="cfAppeal" rows="2" placeholder="说明情况，平台会重新审核"></textarea></div>
      <div class="row"><button class="primary small" onclick="appealCertify()">提交申诉</button></div></div>` : ''}
    <div class="board-item"><b>✅ 认证特权（10 项）</b>
      ${priv.map(([name, on]) => `<div class="b-meta">${on ? '✅' : '⬜'} ${name}</div>`).join('')}</div>`;
  }
  window.submitCertify = async (renew) => {
    let storeUrl = '', licUrl = '';
    try {
      const f1 = $('cfStore') && $('cfStore').files[0]; if (f1) storeUrl = (await upload('image', f1)).url;
      const f2 = $('cfLicense') && $('cfLicense').files[0]; if (f2) licUrl = (await upload('image', f2)).url;
    } catch (e) { toast(uiErrText38(e)); return; }
    const r = await api('/api/certify/apply', { method: 'POST', body: { category: $('cfCat') ? $('cfCat').value.trim() : '', contact: $('cfContact') ? $('cfContact').value.trim() : '', storefront_url: storeUrl, license_url: licUrl } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(renew ? '📨 年检续期申请已提交' : '📨 认证申请已提交，等待平台审核'); renderCertify(); }
  };
  window.payDeposit = async () => {
    const pw = await pinPadAsk({ title: '缴纳保证金', sub: '¥500，平台代管，可退' }); if (pw === null) return;
    const r = await api('/api/certify/deposit/pay', { method: 'POST', body: { pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('🛡 保证金已缴，标识已点亮'); renderCertify(); }
  };
  window.refundDeposit = async () => {
    const r = await api('/api/certify/deposit/refund', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('💰 保证金已退回钱包'); renderCertify(); }
  };
  window.appealCertify = async () => {
    const r = await api('/api/certify/appeal', { method: 'POST', body: { text: $('cfAppeal').value.trim() } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('📣 申诉已提交'); renderCertify(); }
  };
  window.issuePlatformCoupon = async () => {
    const min = await uiPrompt('平台通用券：满多少元可用'); if (min === null) return;
    const off = await uiPrompt('减多少元'); if (off === null) return;
    const r = await api('/api/certify/platform-coupon', { method: 'POST', body: { threshold_cents: Number(min) * 100, off_cents: Number(off) * 100, total: 100 } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('🎟 平台通用券已发放（平台自营店可用）');
  };

  /* ---------- 投放：加热/推流/广告（I，与 features34 共用入口） ---------- */
  window.openBoostCenter = async () => {
    const rows = await api('/api/f33/boosts/mine').catch(() => []);
    openModal(`<h3>🚀 我的投放单</h3>
      <div class="b-meta">加热/推流只提升推荐权重，不改变点赞、播放、评论等任何计数（计数全部来自真实行为）。</div>
      ${(rows || []).map(b => `<div class="board-item"><b>${b.kind === 'merchant' ? '商家推流' : '视频加热'} · 作品 #${b.moment_id}</b>
        <div class="b-meta">费用 ${Y(b.fee_cents)} · 权重 +${b.weight} · ${b.status === 'active' ? '进行中，至 ' + new Date(b.ends_at).toLocaleString('zh-CN') : b.status}</div>
        <div class="b-meta">${esc((b.content || '').slice(0, 40))}</div></div>`).join('') || '<div class="empty-tip">还没有投放单，在作品上点「加热」试试</div>'}`);
  };
  window.openAdApply = () => {
    openModal(`<h3>📢 投放快刷广告</h3>
      <div class="field"><label>广告标题</label><input id="adTitle" placeholder="如：新店开业，全场 8 折"></div>
      <div class="field"><label>视频地址（可选，先上传视频拿到 /uploads 地址）</label><input id="adMedia" placeholder="/uploads/video/xx.mp4"></div>
      <div class="field"><label>封面图地址（可选）</label><input id="adCover" placeholder="/uploads/image/xx.jpg"></div>
      <div class="field"><label>跳转</label><select id="adType"><option value="shop">我的店铺</option><option value="dish">某个菜品</option><option value="moment">某条动态</option><option value="url">外链</option></select></div>
      <div class="field"><label>跳转目标（菜品键/动态ID/链接；店铺可留空）</label><input id="adTarget"></div>
      <div class="field"><label>投放天数（¥20/天）</label><input id="adDays" type="number" value="1" min="1" max="30"></div>
      <div class="row"><button class="primary" onclick="submitAdApply()">付款并提交</button></div>
      <div class="b-meta">提交后由平台在「快刷管理」启用，展示时带「广告」标识。</div>`);
  };
  window.submitAdApply = async () => {
    const pw = await pinPadAsk({ title: '广告投放付款' }); if (pw === null) return;
    const r = await api('/api/f33/ad-apply', { method: 'POST', body: { title: $('adTitle').value.trim(), media_url: $('adMedia').value.trim(), cover_url: $('adCover').value.trim(), link_type: $('adType').value, link_target: $('adTarget').value.trim(), days: Number($('adDays').value), pay_password: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast('📢 已提交，平台启用后展示'); closeModal(); }
  };
})();
