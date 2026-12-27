/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 彩蛋（连点吉祥物 5 次 → zhongli）+ 幸运转盘 + 隐私政策与协议勾选
   (13) 彩蛋页与转盘按苹果克制风重做：浅色玻璃、紫蓝主题、线性图标、纯 CSS/SVG 绘制（无任何官方游戏美术素材）；
   转盘动画只走 transform 合成层；结果由服务端先定、前端只负责转到对应格；概率全站统一并公示。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
  .agree-row { display:flex; align-items:flex-start; gap:8px; margin-top:14px; font-size:12.5px; color:#7a8a99; text-align:left; line-height:1.6; }
  .agree-row input { margin-top:2px; width:16px; height:16px; accent-color:#0f8fe0; flex:none; }
  .agree-row a { color:#0f8fe0; text-decoration:none; }
  .agree-shake { animation: shake .4s; }
  @keyframes shake { 0%,100%{transform:none} 25%{transform:translateX(-6px)} 75%{transform:translateX(6px)} }
  #policyLayer { position:fixed; inset:0; z-index:200; display:none; background:rgba(20,30,45,.45); backdrop-filter: blur(3px); }
  #policyLayer.open { display:flex; align-items:flex-end; justify-content:center; }
  .policy-sheet { width:min(100vw, 760px); height:88vh; background:#fff; border-radius:22px 22px 0 0; overflow:hidden; animation: sheetUp .38s cubic-bezier(.2,.9,.3,1); display:flex; flex-direction:column; }
  @keyframes sheetUp { from { transform: translateY(60px); opacity:.4; } to { transform:none; opacity:1; } }
  .policy-head { display:flex; align-items:center; padding:14px 18px; border-bottom:1px solid #eef2f6; }
  .policy-head b { flex:1; letter-spacing:2px; font-size:16px; }
  .policy-sheet iframe { flex:1; border:none; width:100%; }
  /* ---------- 彩蛋页（浅色玻璃 · 紫蓝） ---------- */
  #eggLayer { position:fixed; inset:0; z-index:210; display:none; align-items:center; justify-content:center; flex-direction:column;
    background: linear-gradient(168deg, #f4f5ff 0%, #e8ebff 46%, #dfe6fb 100%); overflow:hidden; }
  #eggLayer.open { display:flex; }
  .egg-word {
    font-weight:800; font-size: clamp(52px, 14vw, 108px); letter-spacing:.06em;
    background: linear-gradient(120deg, #6d5cff 0%, #8b5cf6 48%, #38b6ff 100%);
    -webkit-background-clip: text; background-clip: text; color: transparent;
    animation: eggIn .9s cubic-bezier(.16,.8,.26,1) both;
  }
  @keyframes eggIn { 0% { opacity:0; transform: scale(.92) translateY(18px); } 100% { opacity:1; transform:none; } }
  .egg-sub { color:#5b6478; letter-spacing:.5em; text-indent:.5em; font-size:14px; margin-top:16px; animation: eggIn .9s .15s both; }
  .egg-dot { position:absolute; border-radius:50%; background: radial-gradient(circle at 35% 30%, rgba(139,92,246,.5), rgba(109,92,255,.14)); opacity:0; animation: eggFloat linear infinite; will-change: transform, opacity; }
  @keyframes eggFloat { 0% { transform: translateY(16px); opacity:0; } 18% { opacity:.85; } 82% { opacity:.6; } 100% { transform: translateY(-42vh); opacity:0; } }
  .egg-actions { margin-top:42px; display:flex; gap:12px; animation: eggIn .9s .3s both; }
  .egg-btn { border:1px solid rgba(109,92,255,.35); color:#5a48e0; background:rgba(255,255,255,.66); backdrop-filter: blur(14px) saturate(160%); -webkit-backdrop-filter: blur(14px) saturate(160%);
    padding:11px 22px; border-radius:999px; font-size:14px; letter-spacing:1px; cursor:pointer; box-shadow: 0 6px 18px rgba(90,72,224,.12); }
  .egg-btn:active { transform: scale(.97); }
  .egg-btn.primary { background: linear-gradient(120deg, #6d5cff, #8b5cf6); color:#fff; border-color: transparent; }
  /* ---------- 幸运转盘（浅色玻璃卡） ---------- */
  #wheelLayer { position:fixed; inset:0; z-index:220; display:none; align-items:flex-start; justify-content:center; overflow-y:auto; padding:26px 12px 34px;
    background: rgba(238,240,252,.72); backdrop-filter: blur(18px) saturate(160%); -webkit-backdrop-filter: blur(18px) saturate(160%); }
  #wheelLayer.open { display:flex; }
  .wheel-card { width:min(94vw, 430px); background:rgba(255,255,255,.86); border:1px solid rgba(255,255,255,.9); border-radius:26px;
    box-shadow: 0 24px 60px rgba(60,50,140,.18); padding:22px 18px 18px; text-align:center; animation: sheetUp .35s; }
  .wheel-title { color:#2c2f3a; letter-spacing:4px; font-size:19px; font-weight:700; margin-bottom:4px; }
  .wheel-sub { color:#8a90a3; font-size:12.5px; margin-bottom:16px; }
  .wheel-box { position:relative; width:288px; height:288px; margin:0 auto; }
  .wheel-disc { width:100%; height:100%; border-radius:50%; border:8px solid #fff; box-shadow:0 14px 34px rgba(90,72,224,.22), inset 0 0 0 2px rgba(109,92,255,.14);
    transition: transform 4.6s cubic-bezier(.12,.8,.08,1); will-change: transform; transform: translateZ(0); }
  .wheel-pointer { position:absolute; left:50%; top:-9px; transform:translateX(-50%); z-index:2; width:0; height:0;
    border-left:11px solid transparent; border-right:11px solid transparent; border-top:18px solid #6d5cff; filter: drop-shadow(0 3px 4px rgba(90,72,224,.35)); }
  .wheel-center { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); width:72px; height:72px; border-radius:50%; border:3px solid #fff; cursor:pointer;
    background: linear-gradient(135deg, #6d5cff, #8b5cf6); color:#fff; font-weight:700; font-size:15px; letter-spacing:1px; box-shadow:0 8px 20px rgba(90,72,224,.4); }
  .wheel-center:disabled { opacity:.55; }
  .wheel-center:active { transform: translate(-50%,-50%) scale(.96); }
  .wheel-info { color:#4c5265; font-size:13px; margin-top:16px; line-height:1.75; }
  .wheel-info b { color:#5a48e0; }
  .wheel-acts { display:flex; flex-wrap:wrap; gap:8px; justify-content:center; margin-top:12px; }
  .wheel-acts button { border:1px solid rgba(109,92,255,.3); background:#fff; color:#5a48e0; border-radius:999px; padding:8px 14px; font-size:13px; cursor:pointer; }
  .wheel-acts button:active { transform: scale(.96); }
  .wheel-acts button:disabled { opacity:.5; }
  .wheel-odds { text-align:left; margin-top:14px; background:rgba(109,92,255,.05); border-radius:14px; padding:10px 14px; font-size:12.5px; color:#5b6070; line-height:1.9; }
  .wheel-odds .wo-row { display:flex; justify-content:space-between; }
  .wheel-results { margin-top:12px; display:flex; flex-wrap:wrap; gap:6px; justify-content:center; }
  .wheel-results span { background:rgba(109,92,255,.1); color:#4a3fd6; border-radius:999px; padding:4px 10px; font-size:12.5px; }
  .wheel-results span.big { background:linear-gradient(120deg,#6d5cff,#8b5cf6); color:#fff; font-weight:700; }`;
  document.head.appendChild(style);

  /* ---------- 协议勾选 ---------- */
  function setupAgree() {
    const btn = $('authSubmit');
    if (!btn) return;
    if ($('agreeRow')) {
      /* 勾选行已静态在 index.html 首屏：只补协议弹层链接绑定（勾选拦截在 app.js 提交处理内） */
      const row = $('agreeRow');
      if (!row.dataset.agreeBound) {
        row.dataset.agreeBound = '1';
        const lp = $('lnkPrivacy'), lt = $('lnkTerms');
        if (lp) lp.onclick = () => openPolicy('/privacy.html', '小聊隐私政策');
        if (lt) lt.onclick = () => openPolicy('/terms.html', '用户服务协议');
      }
      return;
    }
    const row = document.createElement('label');
    row.className = 'agree-row';
    row.id = 'agreeRow';
    row.innerHTML = `<input type="checkbox" id="agreeBox" >
      <span>已阅读并同意<a href="javascript:void(0)" id="lnkTerms">《用户服务协议》</a>、<a href="javascript:void(0)" id="lnkPrivacy">《小聊隐私政策》</a>及人脸/设备采集告知（一次同意全部生效）</span>`;
    btn.after(row);
    $('agreeBox').addEventListener('change', e => { if (e.target.checked) localStorage.setItem('xc_agreed', '1'); else localStorage.removeItem('xc_agreed'); });
    $('lnkPrivacy').onclick = () => openPolicy('/privacy.html', '小聊隐私政策');
    $('lnkTerms').onclick = () => openPolicy('/terms.html', '用户服务协议');
    document.addEventListener('click', e => {
      if (e.target === btn && $('agreeBox').checked) { try { localStorage.setItem('xc_agreed','1'); if (!localStorage.getItem('xc_v114_consent')) localStorage.setItem('xc_v114_consent', JSON.stringify({merged:{agreed_at:Date.now(),via:'auth'},face_notice:{merged:true,agreed_at:Date.now()},device_notice:{merged:true,agreed_at:Date.now()}})); localStorage.setItem('xc_face_privacy_agreed','1'); } catch(_){} }
      if (e.target === btn && !$('agreeBox').checked) {
        e.stopImmediatePropagation(); e.preventDefault();
        row.classList.remove('agree-shake'); void row.offsetWidth; row.classList.add('agree-shake');
        toast('请先勾选同意协议（一次同意全部协议）');
      }
    }, true);
  }
  /* ---------- 政策弹层 ---------- */
  /* (R-update) 优先展示后台可编辑的政策内容（/api/app/policy，存配置中心、带更新日期，
     纯文本转义后按段落渲染防 XSS）；后台未填写时回退内置静态页 iframe，绝不白页。 */
  window.openPolicy = (url = '/privacy.html', title = '小聊隐私政策') => { if (!url || url === 'undefined') url = '/privacy.html'; if (!title) title = '小聊隐私政策';
    let el = $('policyLayer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'policyLayer';
      el.innerHTML = `<div class="policy-sheet"><div class="policy-head"><b id="policyTitle"></b><button class="ghost small" id="policyClose">✕ 关闭</button></div><iframe id="policyFrame"></iframe><div id="policyBody" style="display:none; flex:1; overflow:auto; padding:18px 20px 26px; line-height:1.9; font-size:14.5px; color:#2b3440;"></div></div>`;
      document.body.appendChild(el);
      $('policyClose').onclick = () => el.classList.remove('open');
      el.addEventListener('click', e => { if (e.target === el) el.classList.remove('open'); });
    }
    el.style.zIndex = '192300'; /* 高于 modal(192050) 低于支付盘(195000)：工具箱弹窗内点隐私政策当场弹出，不被盖住 */
    $('policyTitle').textContent = title;
    const frame = $('policyFrame'), body = $('policyBody');
    const showFrame = () => { if (body) body.style.display = 'none'; if (frame) { frame.style.display = ''; frame.src = url; } };
    const type = /privacy/.test(url) ? 'privacy' : (/terms/.test(url) ? 'terms' : '');
    if (type && typeof fetch === 'function') {
      if (body) { body.style.display = 'none'; }
      if (frame) { frame.style.display = 'none'; frame.removeAttribute('src'); }
      el.classList.add('open');
      fetch('/api/app/policy?type=' + type).then(r => r.json()).then(d => {
        const c = d && d.data && d.data.content;
        if (c && body) {
          body.innerHTML = '';
          if (d.data.updated_at) {
            const m = document.createElement('div');
            m.style.cssText = 'color:#8a97a5; font-size:12.5px; margin-bottom:10px;';
            m.textContent = '更新日期：' + new Date(d.data.updated_at).toLocaleDateString();
            body.appendChild(m);
          }
          String(c).split(/\n{2,}/).forEach(p => {
            const div = document.createElement('div');
            div.style.cssText = 'margin-bottom:10px; white-space:pre-wrap; word-break:break-word;';
            div.textContent = p;
            body.appendChild(div);
          });
          body.style.display = '';
        } else showFrame();
      }).catch(showFrame);
      return;
    }
    showFrame();
    el.classList.add('open');
  };
  /* ---------- 彩蛋 ---------- */
  let taps = [], tapTimer = null;
  function bindEgg(target) {
    if (!target) return;
    target.style.cursor = 'pointer';
    target.addEventListener('click', () => {
      const now = Date.now();
      taps = taps.filter(t => now - t < 2500); taps.push(now);
      if (taps.length >= 5) { taps = []; openEgg(); }
    });
  }
  window.openEgg = () => {
    let el = $('eggLayer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'eggLayer';
      el.innerHTML = `<div class="egg-word">zhongli</div><div class="egg-sub">岩 王 帝 君 · 尘 世 闲 游</div>
        <div class="egg-actions"><button class="egg-btn primary" id="eggWheel">幸运转盘</button><button class="egg-btn" id="eggClose">回 到 小 聊</button></div>`;
      document.body.appendChild(el);
      for (let i = 0; i < 22; i++) {
        const s = document.createElement('i');
        s.className = 'egg-dot';
        const sz = 3 + Math.random() * 6;
        s.style.cssText = `left:${Math.random() * 100}%; bottom:${Math.random() * 26}%; width:${sz}px; height:${sz}px; animation-duration:${6 + Math.random() * 7}s; animation-delay:${Math.random() * 6}s;`;
        el.appendChild(s);
      }
      $('eggClose').onclick = () => el.classList.remove('open');
      $('eggWheel').onclick = () => { el.classList.remove('open'); openWheel(); };
    }
    el.classList.add('open');
  };
  /* ---------- 幸运转盘 ---------- */
  let wheelPrizes = [], wheelBusy = false, wheelRot = 0, wheelStateCache = null;
  const BIG_SET = new Set();
  window.openWheel = async () => {
    if (!me) { toast('先登录小聊，再来抽转盘'); return; }
    const info = await api('/api/f16/wheel/info').catch(() => null);
    if (!info) { toast('转盘没打开，稍后再试'); return; }
    applyWheelState(info);
    let el = $('wheelLayer');
    if (!el) {
      el = document.createElement('div');
      el.id = 'wheelLayer';
      el.innerHTML = `<div class="wheel-card">
        <div class="wheel-title">幸 运 转 盘</div>
        <div class="wheel-sub" id="wheelSub"></div>
        <div class="wheel-box"><div class="wheel-pointer"></div><canvas class="wheel-disc" id="wheelDisc" width="600" height="600"></canvas>
        <button class="wheel-center" id="wheelGo">抽奖</button></div>
        <div class="wheel-results" id="wheelResults"></div>
        <div class="wheel-info" id="wheelInfo"></div>
        <div class="wheel-acts">
          <button id="wheelGo10" type="button">十连抽</button>
          <button id="wheelTask" type="button">签到任务 +1 次</button>
          <button id="wheelAccount" type="button">抽奖账户充值/提现</button>
          <button id="wheelHistory" type="button">中奖记录</button>
          <button id="wheelOddsBtn" type="button">概率公示</button>
          <button id="wheelDailySpin" type="button">每日一抽</button>
          <button id="wheelClose" type="button">关闭</button>
        </div>
        <div class="wheel-odds hidden" id="wheelOdds"></div>
      </div>`;
      document.body.appendChild(el);
      $('wheelClose').onclick = () => el.classList.remove('open');
      $('wheelGo').onclick = () => spinWheel(1);
      $('wheelGo10').onclick = () => spinWheel(10);
      $('wheelOddsBtn').onclick = () => $('wheelOdds').classList.toggle('hidden');
      $('wheelTask').onclick = claimWheelTask;
      $('wheelAccount').onclick = () => { if (window.openWheelAccount1144) openWheelAccount1144(() => renderWheelInfo()); };
      $('wheelHistory').onclick = showWheelHistory;
      /* 转盘同名合并：旧每日一抽（features5 /api/f5/spin）收为本页子入口，不再各占「幸运转盘」名 */
      $('wheelDailySpin').onclick = () => { el.classList.remove('open'); if (typeof window.openSpinF5 === 'function') openSpinF5(); else toast('每日一抽加载中，稍后再试'); };
    }
    drawWheel();
    renderWheelInfo();
    el.classList.add('open');
    /* 奖品/次数/价格/保底全读 /api/f16/wheel/info（prizes[].label/pct/big、daily_free_limit、paid_yuan、pity_n），后台改配置即生效 */
    const sub = $('wheelSub');
    if (sub) sub.textContent = '每日免费 ' + (info.daily_free_limit != null ? info.daily_free_limit : 10) + ' 次（两个转盘共享）· 免费用完抽奖账户 ¥' + (info.paid_yuan != null ? info.paid_yuan : 10) + '/次秒扣 · 概率全站统一公示 · 保底 ' + (info.pity_n || 30) + ' 次必出大奖';
  };
  function applyWheelState(info) {
    wheelStateCache = info;
    wheelPrizes = (info.prizes || []).map(p => (typeof p === 'string' ? { label: p, pct: 0 } : p));
    BIG_SET.clear();
    wheelPrizes.forEach(p => { if (p.big) BIG_SET.add(p.label); });
    const odds = $('wheelOdds');
    if (odds) odds.innerHTML = wheelPrizes.map(p => `<div class="wo-row"><span>${esc(p.label)}${p.big ? '（大奖）' : ''}</span><span>${p.pct}%</span></div>`).join('') +
      `<div style="margin-top:6px; color:#8a90a3;">概率全站统一，服务端出结果，不按人调整。连续 ${info.pity_n || 30} 次未出大奖，第 ${info.pity_n || 30} 次必出大奖。</div>`;
  }
  function renderWheelInfo() {
    const box = $('wheelInfo'); if (!box || !wheelStateCache) return;
    const s = wheelStateCache;
    box.innerHTML = `今日免费剩余 <b>${s.free_left}</b> / ${s.daily_free_limit != null ? s.daily_free_limit : 10} 次（两个转盘共享）· 存量次数 <b>${s.bonus_spins || 0}</b> 次 · 抽奖账户 <b>¥${((s.wheel_account_cents || 0) / 100).toFixed(2)}</b>（付费抽 ¥${s.paid_yuan != null ? s.paid_yuan : 10}/次秒扣）<br>` +
      `保底进度：已连续 <b>${s.miss_count || 0}</b> 次未出大奖，还差 <b>${s.pity_left}</b> 次必出大奖` +
      (s.task_available ? '<br>今日签到任务可领 1 次，点下方「签到任务 +1 次」' : '');
    const t = $('wheelTask'); if (t) t.disabled = !s.task_available;
  }
  function drawWheel() {
    const cv = $('wheelDisc'); if (!cv) return;
    const ctx = cv.getContext('2d');
    const colors = ['#e9e7ff', '#dbeafe', '#efe9ff', '#e0f2fe', '#e9e7ff', '#dbeafe', '#efe9ff', '#e0f2fe', '#ddd6fe', '#c7d2fe'];
    const n = wheelPrizes.length, R = 300;
    ctx.clearRect(0, 0, 600, 600);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(R, R); ctx.arc(R, R, R - 4, a0, a1); ctx.closePath();
      ctx.fillStyle = BIG_SET.has(wheelPrizes[i].label) ? '#c9bfff' : colors[i % colors.length]; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 3; ctx.stroke();
      ctx.save(); ctx.translate(R, R); ctx.rotate((a0 + a1) / 2);
      ctx.textAlign = 'right'; ctx.fillStyle = '#3d3a5c'; ctx.font = '600 27px sans-serif';
      ctx.fillText(wheelPrizes[i].label, R - 24, 9); ctx.restore();
    }
  }
  async function spinWheel(count) {
    if (wheelBusy) return;
    /* (v1.14.4) 付费抽从抽奖账户秒扣、不用再输密码；余额不足引导充值抽奖账户 */
    const infoP111 = api('/api/f16/wheel/info').then(info => { if (info) { applyWheelState(info); renderWheelInfo(); } return info; }).catch(() => null);
    const st = wheelStateCache || await infoP111;
    const paidNeeded = st ? Math.max(0, count - (st.free_left || 0) - (st.bonus_spins || 0)) : 0;
    const price = (st && st.paid_price_cents) || 1000;
    if (paidNeeded > 0 && st && (st.wheel_account_cents || 0) < paidNeeded * price) {
      toast('抽奖账户余额不足：本次需 ¥' + (paidNeeded * price / 100).toFixed(2) + '，先充值抽奖账户');
      if (window.openWheelAccount1144) setTimeout(() => openWheelAccount1144(() => renderWheelInfo()), 500);
      return;
    }
    wheelBusy = true;
    const go = $('wheelGo'), go10 = $('wheelGo10');
    if (go) go.disabled = true; if (go10) go10.disabled = true;
    const r = await api('/api/f16/wheel/spin', { method: 'POST',
      body: { count, ...(paidNeeded > 0 ? { pay_confirm: true } : {}) } })
      .catch(e => { toast(uiErrText38(e));
        if (e && e.data && e.data.need_recharge && window.openWheelAccount1144) setTimeout(() => openWheelAccount1144(() => renderWheelInfo()), 600);
        return null; });
    if (!r) { wheelBusy = false; if (go) go.disabled = false; if (go10) go10.disabled = false; return; }
    spinWheelResult(r);
  }
  function spinWheelResult(r) {
    const go = $('wheelGo'), go10 = $('wheelGo10');
    /* 结果服务端已定：转盘只转到结果格（连抽转到最后一个结果格，全部结果在下方原地列出） */
    const results = r.results && r.results.length ? r.results : [{ idx: r.idx, prize: r.prize }];
    const last = results[results.length - 1];
    const n = wheelPrizes.length;
    const sector = 360 / n;
    const target = 360 - (last.idx * sector + sector / 2);
    wheelRot += 360 * 6 + ((target - (wheelRot % 360)) + 360) % 360;
    $('wheelDisc').style.transform = `rotate(${wheelRot}deg)`;
    setTimeout(() => {
      wheelBusy = false; if (go) go.disabled = false; if (go10) go10.disabled = false;
      applyWheelState(r); renderWheelInfo();
      const box = $('wheelResults');
      if (box) box.innerHTML = results.map(x => `<span class="${BIG_SET.has(x.prize) ? 'big' : ''}">${esc(x.prize)}</span>`).join('');
      const bigWin = results.find(x => BIG_SET.has(x.prize));
      if (bigWin) toast('恭喜抽中大奖：' + bigWin.prize);
      else if (results.length === 1) toast(results[0].prize === '谢谢参与' ? '谢谢参与，再接再厉' : '恭喜抽中：' + results[0].prize);
      else toast('十连抽完成，结果见下方');
    }, 4750);
  }
  async function claimWheelTask() {
    const r = await api('/api/f16/wheel/task-claim', { method: 'POST', body: {} }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { applyWheelState(r); renderWheelInfo(); toast('任务完成，+1 次抽奖机会'); }
  }
  /* 中奖记录：标题含「中奖」曾被 features51 结果抽屉劫持（抽屉内关闭钮调 closeModal 关不掉、
     长列表在半屏抽屉里像闪退/打不开）。keepCenter 强制居中弹窗 + 全程容错，失败可重试。 */
  let wheelHistBusy = false;
  async function showWheelHistory() {
    if (wheelHistBusy) return;
    wheelHistBusy = true;
    const safeTime = ts => { try { const t = fmtTime(ts); return t || ''; } catch { return ''; } };
    const row = (title, sub) => `<div class="list-item"><div class="grow"><div class="name">${esc(title || '—')}</div><div class="preview">${esc(sub || '')}</div></div></div>`;
    try {
      const d = await api('/api/f16/wheel/history');
      const mineArr = d && Array.isArray(d.mine) ? d.mine : [];
      const bigArr = d && Array.isArray(d.big) ? d.big : [];
      const mine = mineArr.map(x => row(x && x.prize, `${x && x.free ? '免费抽' : '付费/存量次数'} · ${safeTime(x && x.created_at)}`)).join('');
      const big = bigArr.map(x => row(`${(x && x.username) || '用户'} 抽中 ${(x && x.prize) || '大奖'}`, safeTime(x && x.created_at))).join('');
      openModal(`<h3>我的中奖记录</h3><div style="max-height:46vh;overflow-y:auto;-webkit-overflow-scrolling:touch;">${mine || '<div class="empty-tip">还没有抽过</div>'}<h3 style="margin-top:14px;">全站大奖播报</h3>${big || '<div class="empty-tip">暂无大奖记录</div>'}</div><div class="m-row"><button class="ghost" type="button" id="wheelHistClose">关闭</button></div>`, { keepCenter: true });
      const c = $('wheelHistClose'); if (c) c.onclick = () => { try { closeModal(); } catch {} };
    } catch (e) {
      try {
        openModal(`<h3>我的中奖记录</h3><div class="empty-tip">记录加载失败，网络恢复后重试</div><div class="m-row"><button class="ghost" type="button" id="wheelHistClose2">关闭</button><button class="primary" type="button" id="wheelHistRetry">重试</button></div>`, { keepCenter: true });
        const c = $('wheelHistClose2'); if (c) c.onclick = () => { try { closeModal(); } catch {} };
        const r = $('wheelHistRetry'); if (r) r.onclick = () => { try { closeModal(); } catch {} showWheelHistory(); };
      } catch { toast('记录加载失败，请重试'); }
    } finally { wheelHistBusy = false; }
  }
  document.addEventListener('DOMContentLoaded', () => {
    setupAgree();
    bindEgg(document.querySelector('.auth-penguin'));
    setInterval(() => { bindEgg(document.querySelector('.auth-penguin')); }, 2000);
  });
  /* 工具箱加隐私政策入口 */
  const _ot2 = openTools;
  openTools = function () {
    _ot2();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const p = document.createElement('button'); p.className = 'ghost'; p.textContent = '📜 隐私政策';
    p.onclick = () => openPolicy('/privacy.html', '小聊隐私政策');
    box.appendChild(p);
  };
})();
