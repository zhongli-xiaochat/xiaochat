/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
var __xcOriginMark_features58_7f3a = 'xiaochat-origin-2026-zhongli-7f3a9c';

/* (156) 豆包式客服形态：大圆角输入/横滑chips/思考中/简洁气泡 */
(function(){ if(document.getElementById('ai156css'))return; const st=document.createElement('style'); st.id='ai156css'; st.textContent=`
.ai36-composer{display:flex;align-items:center;gap:8px;margin:8px 12px calc(12px + env(safe-area-inset-bottom));padding:8px 8px 8px 14px;border:1px solid rgba(0,0,0,.08);border-radius:26px;background:rgba(255,255,255,.72);backdrop-filter:blur(18px) saturate(160%);box-shadow:0 4px 18px rgba(0,0,0,.07)}
.ai36-composer input{flex:1;border:none;outline:none;background:transparent;font-size:15px;min-width:0}
.ai36-send{border-radius:999px!important;padding:9px 18px!important}
.ai36-msg{max-width:84%;padding:10px 14px;border-radius:18px;font-size:14.5px;line-height:1.65}
.ai36-msg.me{margin-left:auto;border-bottom-right-radius:6px}
.ai36-msg.ai{border-bottom-left-radius:6px}
.ai156-chips{display:flex;gap:8px;overflow-x:auto;padding:8px 12px 2px;scrollbar-width:none}
.ai156-chips::-webkit-scrollbar{display:none}
.ai156-chips button{flex:none;min-height:36px;padding:6px 14px;border-radius:999px;border:1px solid rgba(0,0,0,.08);background:rgba(255,255,255,.6);font-size:13.5px;cursor:pointer}
`; document.head.appendChild(st); })();
/* (36) AI 好友化：消息列表上方「AI 助手」分组 + 四个 AI 联系人会话页 + 语音操控 AI。
   联系人复用第 34 轮 AI 能力（客服 /support、管家 /friend+agent、支付 /pay、通知 /notify），不新建第二套逻辑。
   语音只用浏览器 SpeechRecognition：不可用时按钮不渲染并在会话页明示，绝不假装支持、不接外部 ASR。 */
(function () {
  'use strict';
  const $id = id => document.getElementById(id);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, s) => (window.ic20 ? ic20(n, s || 20) : '');
  const Aq = async (p, o) => { try { return await api(p, o); } catch (e) { if (!(e && e.localUnauth)) toast(uiErrText38(e)); return null; } }; /* (v1.17.4) 未登录本地拒绝不弹提示 */

  /* ---------- 样式 ---------- */
  if (!$id('ai36Style')) {
    const st = document.createElement('style');
    st.id = 'ai36Style';
    st.textContent = `
.ai36-badge{display:inline-block; font-size:10px; font-weight:700; color:#0071e3; background:rgba(0,113,227,.10); border:1px solid rgba(0,113,227,.25); border-radius:6px; padding:0 5px; line-height:16px; vertical-align:2px; margin-left:6px;}
.ai36-avatar{width:40px; height:40px; border-radius:12px; background:rgba(0,113,227,.10); color:#0071e3; display:flex; align-items:center; justify-content:center; flex:none;}
.ai36-layer{position:fixed; inset:0; z-index:1250; background:#f5f5f7; display:flex; flex-direction:column;}
.ai36-head{display:flex; align-items:center; gap:10px; padding:10px 12px; background:rgba(255,255,255,.86); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px); border-bottom:1px solid rgba(0,0,0,.06);}
.ai36-head .t{font-weight:700; font-size:16px;}
.ai36-head .sub{font-size:11.5px; color:#8a8a8e;}
.ai36-back{border:none; background:none; font-size:15px; color:#0071e3; padding:6px 4px; cursor:pointer;}
.ai36-msgs{flex:1; overflow-y:auto; padding:14px 12px; display:flex; flex-direction:column; gap:10px;}
.ai36-msg{max-width:82%; padding:9px 12px; border-radius:16px; font-size:14.5px; line-height:1.55; white-space:pre-wrap; word-break:break-word;}
.ai36-msg.me{align-self:flex-end; background:#0071e3; color:#fff; border-bottom-right-radius:6px;}
.ai36-msg.ai{align-self:flex-start; background:#fff; border:1px solid rgba(0,0,0,.06); border-bottom-left-radius:6px;}
.ai36-msg.sys{align-self:center; max-width:92%; background:rgba(255,255,255,.9); border:1px solid rgba(0,0,0,.08); font-size:13.5px;}
.ai36-note{font-size:11px; color:#8a8a8e; margin-top:5px;}
.ai36-card{background:#fff; border:1px solid rgba(0,0,0,.07); border-radius:16px; padding:14px; box-shadow:0 1px 4px rgba(0,0,0,.05);}
.ai36-chip{display:inline-block; border:1px solid rgba(0,113,227,.35); color:#0071e3; background:rgba(0,113,227,.06); border-radius:999px; padding:5px 12px; font-size:13px; margin:4px 6px 0 0; cursor:pointer;}
.ai36-composer{display:flex; align-items:center; gap:8px; padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px)); background:rgba(255,255,255,.9); backdrop-filter:blur(18px); -webkit-backdrop-filter:blur(18px); border-top:1px solid rgba(0,0,0,.06);}
.ai36-composer input{flex:1; border:1px solid rgba(0,0,0,.12); border-radius:999px; padding:10px 14px; font-size:15px; outline:none; background:#fff;}
.ai36-mic{width:40px; height:40px; border-radius:50%; border:1px solid rgba(0,0,0,.10); background:#fff; color:#0071e3; display:flex; align-items:center; justify-content:center; cursor:pointer; flex:none;}
.ai36-mic.on{background:#e64340; border-color:#e64340; color:#fff;}
.ai36-send{border:none; background:#0071e3; color:#fff; border-radius:999px; padding:10px 18px; font-size:15px; font-weight:600; cursor:pointer; flex:none;}
.ai36-send:disabled{opacity:.45;}
.ai36-voice-note{font-size:11.5px; color:#8a8a8e; padding:0 14px 8px; background:rgba(255,255,255,.9);}
.ai36-plan{border:1.5px solid rgba(0,113,227,.35); border-radius:14px; padding:12px; background:#fff; align-self:stretch;}
/* (37·B) AI 助手折叠面板：默认折叠，玻璃面板 + 弹簧曲线展开 */
.ai37-panel{margin:8px 10px 2px; border-radius:16px; background:rgba(255,255,255,.72); backdrop-filter:blur(18px) saturate(1.5); -webkit-backdrop-filter:blur(18px) saturate(1.5); border:1px solid rgba(0,0,0,.06); overflow:hidden;}
.ai37-panel-head{display:flex; align-items:center; gap:8px; padding:11px 14px; cursor:pointer; font-weight:700; font-size:14.5px; user-select:none;}
.ai37-panel-head .chev{margin-left:auto; color:#8a8a8e; transition:transform .38s cubic-bezier(.32,.9,.35,1); display:flex;}
.ai37-panel.open .ai37-panel-head .chev{transform:rotate(180deg);}
.ai37-panel-body{max-height:0; opacity:0; transform:translateY(-4px); transition:max-height .38s cubic-bezier(.32,.9,.35,1), opacity .3s ease, transform .38s cubic-bezier(.32,.9,.35,1); overflow:hidden;}
.ai37-panel.open .ai37-panel-body{max-height:360px; opacity:1; transform:none;}
.ai37-dot{min-width:18px; height:18px; border-radius:9px; background:#e64340; color:#fff; font-size:11px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; padding:0 5px;}
.ai37-row-off{opacity:.5;}
.ai37-need{font-size:10.5px; color:#b25000; background:rgba(255,149,0,.16); border-radius:5px; padding:1px 5px; margin-left:6px; vertical-align:2px;}
`;
    document.head.appendChild(st);
  }

  /* ---------- 联系人数据 ---------- */
  let contacts36 = [];
  async function loadContacts36() {
    const r = await Aq('/api/ai36/contacts');
    if (r && Array.isArray(r.contacts)) contacts36 = r.contacts;
    return contacts36;
  }
  const contact36 = key => contacts36.find(c => c.key === key);

  /* ---------- 消息列表「AI 助手」折叠面板（37·B + G） ---------- */
  const CHEV37 = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 9 6 6 6-6"/></svg>';
  function aiFoldKey37() {
    let h = 0; const t = localStorage.getItem('xc_token') || '';
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    return 'xc_ai_panel_fold37:' + (h >>> 0).toString(36); // 按账号隔离（token 哈希后缀）
  }
  function aiFolded37() { try { return localStorage.getItem(aiFoldKey37()) !== 'open'; } catch { return true; } } // 首次默认折叠
  function aiGroupHtml36() {
    if (!contacts36.length) return '';
    const totalUnread = contacts36.reduce((s, c) => s + (c.unread || 0), 0);
    const open = !aiFolded37();
    /* (37·G3) 管家被用户主动隐藏（hidden）时整行不渲染——那是用户自己的选择；
       无资格（!available）则置灰 + 「需资格」，点击仍可打开看说明，绝不整行消失。 */
    const rows = contacts36.filter(c => !c.hidden).map(c => `
      <div class="list-item ${c.available ? '' : 'ai37-row-off'}" data-ai-contact="${c.key}">
        <span class="ai36-avatar">${ic(c.icon, 22)}</span>
        <div class="grow">
          <div class="name">${escH(c.name)}<span class="ai36-badge">AI 助手</span>${c.available ? '' : '<span class="ai37-need">需资格</span>'}</div>
          <div class="preview">${escH(c.last_text || c.desc || '')}</div>
        </div>
        ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}
      </div>`).join('');
    return `<div class="ai37-panel${open ? ' open' : ''}" data-ai-panel37>
      <div class="ai37-panel-head" data-ai-panel-head><span style="color:#0071e3; display:flex;">${ic('sparkles', 19)}</span><span>AI 助手</span>${totalUnread ? `<span class="ai37-dot">${totalUnread > 99 ? '99+' : totalUnread}</span>` : ''}<span class="chev">${CHEV37}</span></div>
      <div class="ai37-panel-body">${rows}</div>
    </div>`;
  }
  function injectAiGroup36() {
    const el = $id('sideList');
    if (!el || (typeof currentNav !== 'undefined' && currentNav !== 'chats')) return;
    el.querySelectorAll('[data-ai-group36]').forEach(n => n.remove());
    const html = aiGroupHtml36();
    if (!html) return;
    const wrap = document.createElement('div');
    wrap.setAttribute('data-ai-group36', '1');
    wrap.innerHTML = html;
    el.insertBefore(wrap, el.firstChild);
    const head = wrap.querySelector('[data-ai-panel-head]');
    if (head) head.onclick = () => {
      const panel = wrap.querySelector('[data-ai-panel37]');
      const willOpen = !panel.classList.contains('open');
      panel.classList.toggle('open', willOpen);
      try { localStorage.setItem(aiFoldKey37(), willOpen ? 'open' : 'fold'); } catch {}
    };
    wrap.querySelectorAll('[data-ai-contact]').forEach(item => {
      item.onclick = () => {
        const key = item.getAttribute('data-ai-contact');
        openAiContact36(key);
        if (key === 'notify') { // 打开即已读：推进已读位，角标随之清除
          Aq('/api/ai36/notify/seen', { method: 'POST', body: {} }).then(() => setTimeout(() => loadContacts36().then(() => injectAiGroup36()), 500));
        }
      };
    });
  }
  if (typeof window.renderSideList === 'function' && !window.__rsl36) {
    const _rsl = window.renderSideList;
    window.renderSideList = function () { const r = _rsl.apply(this, arguments); injectAiGroup36(); return r; };
    window.__rsl36 = true;
  }
  if (typeof window.loadConversations === 'function' && !window.__lc36) {
    const _lc = window.loadConversations;
    window.loadConversations = async function () { const r = await _lc.apply(this, arguments); loadContacts36().then(() => injectAiGroup36()); return r; };
    window.__lc36 = true;
  }
  loadContacts36().then(() => injectAiGroup36());

  /* ---------- SSE 流式读取（与 /api/ai/* 的 data:{t}/data:{done,text} 协议一致） ---------- */
  async function aiStream36(url, body, onDelta) {
    const token = localStorage.getItem('xc_token') || '';
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
    const ct = r.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.msg || '请求失败');
      return j;
    }
    if (!r.ok || !r.body) throw new Error('请求失败');
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '', full = '', final = null;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop() || '';
      for (const ln of lines) {
        const s = ln.trim(); if (!s.startsWith('data:')) continue;
        try { const j = JSON.parse(s.slice(5)); if (j.t) { full += j.t; onDelta && onDelta(j.t, full); } if (j.done) final = j; } catch {}
      }
    }
    return final || { text: full };
  }

  /* ---------- 语音输入（C）：SpeechRecognition 可用才渲染按钮 ---------- */
  function setupMic36(btn, input, noteEl) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { /* 5.0.158 APK无WebSpeech：录音上传转客服任务，不隐藏按钮 */
      btn.onclick = () => { if (window.xcVoice158) xcVoice158({ input, note: noteEl, btn, context: 'AI客服' }); };
      return;
    }
    let rec = null, base = '';
    btn.onclick = () => {
      if (rec) { try { rec.stop(); } catch {} return; }
      rec = new SR();
      rec.lang = 'zh-CN'; rec.interimResults = true; rec.continuous = false;
      base = input.value;
      rec.onresult = e => {
        let txt = '';
        for (let i = 0; i < e.results.length; i++) txt += e.results[i][0].transcript;
        input.value = base + txt; // 实时转文字进输入框，发送前可编辑
        input.dispatchEvent(new Event('input'));
      };
      rec.onend = () => { rec = null; btn.classList.remove('on'); };
      rec.onerror = () => { rec = null; btn.classList.remove('on'); if (noteEl) noteEl.textContent = '语音识别未完成，可改用文字输入。'; };
      try { rec.start(); btn.classList.add('on'); if (noteEl) noteEl.textContent = '正在聆听…说完点麦克风结束，文字会填入输入框，可修改后再发送。'; } catch { rec = null; }
    };
  }
  window.setupMic36 = setupMic36;

  /* ---------- 联系人资料卡 ---------- */
  function openAiProfile36(c) {
    openModal(`<h3><span class="ai36-avatar" style="display:inline-flex; vertical-align:-12px; margin-right:8px;">${ic(c.icon, 22)}</span>${escH(c.name)}<span class="ai36-badge">AI 助手</span></h3>
      <p style="line-height:1.7;">${escH(c.desc)}</p>
      <p class="b-meta" style="line-height:1.7;">数据使用：${escH(c.data_note)}</p>
      <p class="b-meta" style="line-height:1.7;">这是系统 AI 联系人，不是真人用户：不能添加为好友、不能拉进群聊、不能向它转账（服务端会拒绝）。它不显示在线状态、距离与共同好友。</p>
      ${c.key === 'butler' ? '<div class="m-row"><button class="ghost" id="aiHideButler36">隐藏 AI 管家（可在设置页重新开启显示）</button></div>' : ''}
      <div class="m-row"><button class="primary" onclick="closeModal()">知道了</button></div>`, { keepCenter: true });
    const hb = $id('aiHideButler36');
    if (hb) hb.onclick = async () => {
      /* (37·G1/G2) 旧版一键无确认即写隐藏标志——点开资料卡误触下方按钮是管家「被消失」的
         可信路径。改为两步确认：第一次点只把按钮变成确认态，3 秒内再点才真正隐藏。 */
      if (!hb.dataset.arm37) {
        hb.dataset.arm37 = '1';
        hb.textContent = '确认隐藏？隐藏后可在设置页重新开启（再点一次确认）';
        hb.style.color = '#e64340';
        setTimeout(() => { if (hb.isConnected) { delete hb.dataset.arm37; hb.textContent = '隐藏 AI 管家（可在设置页重新开启显示）'; hb.style.color = ''; } }, 3000);
        return;
      }
      const r = await Aq('/api/ai/prefs', { method: 'PUT', body: { ai_butler_hidden: true } });
      if (r) { toast('已隐藏 AI 管家'); closeModal(); closeAiChat36(); loadContacts36().then(() => { if (typeof renderSideList === 'function') renderSideList(); }); }
    };
  }

  /* ---------- 会话页 ---------- */
  let aiLayer36 = null;
  function closeAiChat36() { if (aiLayer36) { aiLayer36.remove(); aiLayer36 = null; } loadContacts36().then(() => injectAiGroup36()); }
  window.closeAiChat36 = closeAiChat36;

  function welcomeHtml36(c) {
    return `<div class="ai36-card"><div style="font-weight:700; margin-bottom:4px;">你好，我是${escH(c.name)}<span class="ai36-badge">AI 助手</span></div>
      <div style="font-size:13.5px; line-height:1.65; color:#3a3a3c;">${escH(c.desc)}。${escH(c.data_note)}</div>
      ${c.examples && c.examples.length ? `<div style="margin-top:6px;">${c.examples.map(x => `<span class="ai36-chip" data-ai-ex="${escH(x)}">${escH(x)}</span>`).join('')}</div>` : ''}
    </div>`;
  }


  /* 5.0.155 客服跳转动作：白名单映射真实入口，模型只能选id不能注入函数 */
  const XC_GO155 = {
    wallet: () => { const b = $id('btnWallet'); if (b) b.click(); },
    discover: () => window.switchNav && switchNav('wxdiscover'),
    chats: () => window.switchNav && switchNav('chats'),
    contacts: () => window.switchNav && switchNav('friends'),
    mine: () => window.switchNav && switchNav('settings'),
    settings: () => window.switchNav && switchNav('settings'),
    tree: () => window.openTree1238 && openTree1238(),
    shop: () => { const b = $id('btnShop'); if (b) b.click(); },
    chess: () => window.openChess45 && openChess45(),
    music: () => window.openMusic113 && openMusic113('recommend'),
    stock: () => window.switchNav && switchNav('stock'),
    lottery: () => window.openLottery29 && openLottery29(),
    video: () => window.openKuaishuai && openKuaishuai(),
    moments: () => window.switchNav && switchNav('moments'),
    scan: () => { const b = $id('btnScanTop37'); if (b) b.click(); else if (window.openScan37) openScan37(); },
    face: () => window.openFaceSettings52 && openFaceSettings52(),
    paysettings: () => window.openPaySettings && openPaySettings(),
    feedback: () => window.openFeedback && openFeedback(),
    download: () => { if (window.openAppUpdate) openAppUpdate(); },
    toolbox: () => window.openToolbox1258 && openToolbox1258(),
    lan: () => { const b = $id('btnLanEntry'); if (b) b.click(); else if (window.openLan) openLan(); },
    checkin: () => { const b = $id('btnCheckin'); if (b) b.click(); },
    membership: () => { const b = $id('btnMembership'); if (b) b.click(); else if (window.openMembership) openMembership(); },
  };
  function renderGo155(box, scroll, actions) {
    if (!Array.isArray(actions) || !actions.length) return;
    const row = document.createElement('div'); row.className = 'ai36-go155';
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin:2px 0 10px;';
    actions.slice(0, 2).forEach(a => {
      if (!a || !XC_GO155[a.id]) return;
      const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = String(a.label || a.id).slice(0, 20) + ' ›';
      btn.style.cssText = 'min-height:40px;padding:8px 16px;border-radius:999px;border:1px solid rgba(255,255,255,.6);background:rgba(255,255,255,.55);backdrop-filter:blur(16px) saturate(160%);font-size:14px;cursor:pointer;';
      btn.onclick = () => { closeAiChat36(); setTimeout(() => { try { XC_GO155[a.id](); } catch (e) {} }, 80); };
      row.appendChild(btn);
    });
    if (row.children.length) { box.appendChild(row); scroll(); }
  }

  async function openAiContact36(key) {
    if (!contacts36.length) await loadContacts36();
    const c = contact36(key) || { key, name: 'AI 助手', icon: 'sparkles', desc: '', data_note: '', examples: [], available: true };
    closeAiChat36();
    const layer = document.createElement('div');
    layer.className = 'ai36-layer';
    layer.id = 'pageAiChat36';
    const isNotify = key === 'notify';
    layer.innerHTML = `
      <div class="ai36-head">
        <button class="ai36-back" id="ai36Back">‹ 返回</button>
        <span class="ai36-avatar">${ic(c.icon, 22)}</span>
        <div style="flex:1; min-width:0;"><div class="t">${escH(c.name)}<span class="ai36-badge">AI 助手</span></div><div class="sub">${escH(c.desc)}</div></div>
        ${key === 'support' ? '<button class="ghost small" id="ai36Escalate">转人工</button>' : ''}
        <button class="ghost small" id="ai36Profile">资料</button>
      </div>
      <div class="ai36-msgs" id="ai36Msgs"><p class="b-meta" style="text-align:center;">加载中…</p></div>
      ${isNotify ? '' : `${key === 'support' ? `<div class="ai156-chips">${['查我的余额','查我的账单','查贷款还款','查我的订单','提交任务','申请解冻','查更新版本'].map(t => `<button data-ai156-chip="${t}">${t}</button>`).join('')}</div>` : ''}<div class="ai36-voice-note" id="ai36VoiceNote"></div>
      <div class="ai36-composer">
        <button class="ai36-mic" id="ai36Mic" title="语音输入">${ic('mic', 20)}</button>
        <input id="ai36Input" placeholder="输入消息，或点麦克风说话…" autocomplete="off">
        <button class="ai36-send" id="ai36Send">发送</button>
      </div>`}`;
    document.body.appendChild(layer);
    aiLayer36 = layer;
    $id('ai36Back').onclick = closeAiChat36;
    $id('ai36Profile').onclick = () => openAiProfile36(c);
    const box = $id('ai36Msgs');
    const scroll = () => { box.scrollTop = box.scrollHeight; };
    const addMsg = (cls, text, note) => {
      const d = document.createElement('div');
      d.className = 'ai36-msg ' + cls;
      d.textContent = text;
      if (note) { const n = document.createElement('div'); n.className = 'ai36-note'; n.textContent = note; d.appendChild(n); }
      box.appendChild(d); scroll();
      return d;
    };
    const addCard = html => { const d = document.createElement('div'); d.innerHTML = html; const el = d.firstElementChild; box.appendChild(el); scroll(); return el; };

    if (isNotify) {
      const r = await Aq('/api/ai/notify/list');
      const rows = (r && r.rows) || [];
      box.innerHTML = '';
      if (!rows.length) { addCard(welcomeHtml36(c)); }
      for (const row of rows.slice().reverse()) {
        const card = row.card || {};
        const el = addCard(`<div class="ai36-card"><div style="font-weight:700;">${escH(card.title || '系统通知')}</div>
          <div style="font-size:13.5px; line-height:1.65; margin-top:4px;">${escH(card.body || '')}</div>
          <div class="ai36-note">${new Date(row.created_at).toLocaleString('zh-CN')}</div>
          ${card.can_appeal ? `<div style="margin-top:8px;"><textarea class="ai36-appeal-text" rows="2" placeholder="申诉说明（会进入后台队列）" style="width:100%; border:1px solid rgba(0,0,0,.12); border-radius:10px; padding:8px;"></textarea><button class="primary small ai36-appeal-btn" data-review="${card.review_id || ''}" style="margin-top:6px;">提交申诉</button></div>` : ''}</div>`);
        const btn = el.querySelector('.ai36-appeal-btn');
        if (btn) btn.onclick = async () => {
          const text = el.querySelector('.ai36-appeal-text').value.trim();
          if (!text) return toast('请先填写申诉说明');
          btn.disabled = true;
          const rr = await Aq('/api/ai36/appeal', { method: 'POST', body: { review_id: Number(btn.dataset.review) || 0, text } });
          if (rr && rr.ok) { toast('申诉已提交，处理结果会回告到此会话'); btn.textContent = '已提交'; }
          else btn.disabled = false;
        };
      }
      return;
    }

    /* 历史 */
    const histUrl = { support: '/api/ai/support/history', pay: '/api/ai/pay/history', butler: '/api/ai/friend/history' }[key];
    const hist = await Aq(histUrl);
    box.innerHTML = '';
    const rows = (hist && hist.rows) || [];
    if (!rows.length) {
      const w = addCard(welcomeHtml36(c));
      w.querySelectorAll('[data-ai-ex]').forEach(ch => ch.onclick = () => { const inp = $id('ai36Input'); if (inp) { inp.value = ch.dataset.aiEx; inp.focus(); } });
    }
    for (const m of rows) {
      if (m.role === 'system') {
        try { const j = JSON.parse(m.content); if (j.ticket_card) { addCard(`<div class="ai36-card"><div style="font-weight:700;">工单 #${j.ticket_card.id}</div><div style="font-size:13.5px; margin-top:4px;">${escH(j.ticket_card.text || '已提交，站长会处理')}。可在「我的反馈」查看处理状态。</div></div>`); continue; } } catch {}
        continue;
      }
      addMsg(m.role === 'user' ? 'me' : 'ai', m.content, m.role !== 'user' ? 'AI 生成，仅供参考' : '');
    }
    if (key === 'butler' && !c.available) {
      addCard(`<div class="ai36-card"><div style="font-weight:700;">暂未开通</div><div style="font-size:13.5px; line-height:1.65; margin-top:4px;">${escH(c.lock_msg || 'AI 管家为 SVIP 专属，或联系管理员单独开通。')}</div></div>`);
      const inp = $id('ai36Input'), snd = $id('ai36Send');
      if (inp) inp.disabled = true; if (snd) snd.disabled = true;
      return;
    }

    const escBtn = $id('ai36Escalate');
    if (escBtn) escBtn.onclick = async () => {
      const r = await Aq('/api/ai/support/escalate', { method: 'POST', body: {} });
      if (r && r.ok) { addCard(`<div class="ai36-card"><div style="font-weight:700;">工单 #${r.ticket_id}</div><div style="font-size:13.5px; margin-top:4px;">已提交，站长会处理。可在「我的反馈」查看处理状态。</div></div>`); toast('已转人工，工单 #' + r.ticket_id); }
    };

    setupMic36($id('ai36Mic'), $id('ai36Input'), $id('ai36VoiceNote'));
    layer.querySelectorAll('[data-ai156-chip]').forEach(b => b.onclick = () => { const inp = $id('ai36Input'); if (inp) { inp.value = b.dataset.ai156Chip; $id('ai36Send').click(); } });

    let sending = false;
    const send = async () => {
      if (sending) return;
      const inp = $id('ai36Input'); const text = inp.value.trim(); if (!text) return;
      sending = true; inp.value = '';
      addMsg('me', text);
      try {
        if (key === 'butler') {
          const cmd = await Aq('/api/ai/agent/command', { method: 'POST', body: { text } });
          if (cmd && cmd.ok && cmd.steps) { renderPlan36(cmd, box, scroll); sending = false; return; }
        }
        const url = { support: '/api/ai/support/send', pay: '/api/ai/pay/send', butler: '/api/ai/friend/send' }[key];
        const aiDiv = addMsg('ai', '思考中…');
        const j = await aiStream36(url, { content: text }, (d, full) => { aiDiv.textContent = String(full).replace(/\[\[go:[a-z]+\]\]/g, ''); scroll(); });
        let finalText = (j && (j.text || j.answer)) || aiDiv.textContent;
        if (!finalText || !String(finalText).trim() || finalText === '…') finalText = '（模型没有返回正文，请稍后再试）'; // (38·F) 空正文不留「…」
        aiDiv.textContent = finalText;
        const note = document.createElement('div'); note.className = 'ai36-note';
        note.textContent = j && j.source === 'faq' ? '来自常见问题库' : 'AI 生成，仅供参考';
        aiDiv.appendChild(note); scroll();
        if (key === 'support' && j && j.card) { const cd=document.createElement('div'); cd.style.cssText='margin:2px 0 10px;padding:10px 14px;border-radius:16px;background:rgba(255,255,255,.55);backdrop-filter:blur(16px) saturate(160%);border:1px solid '+(j.card.ok?'rgba(36,138,61,.4)':'rgba(224,49,49,.4)')+';font-size:14px;'; cd.textContent=(j.card.ok?'✅ ':'⛔ ')+String(j.card.title||'已处理'); box.appendChild(cd); scroll(); }
        if (key === 'support' && j && j.actions) renderGo155(box, scroll, j.actions);
      } catch (e) { toast(e.message || '发送失败'); }
      sending = false;
    };
    $id('ai36Send').onclick = send;
    $id('ai36Input').addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
  }
  window.openAiContact36 = openAiContact36;

  /* 管家确认卡（与第 34 轮同一套 /agent 协议） */
  function renderPlan36(cmd, box, scroll) {
    const wrap = document.createElement('div');
    wrap.className = 'ai36-plan';
    wrap.innerHTML = `<div style="font-weight:700; margin-bottom:6px;">管家任务卡</div>` +
      cmd.steps.map((s, i) => `<div style="display:flex; align-items:center; gap:8px; padding:5px 0;">
        <span style="flex:1; font-size:13.5px;">${i + 1}. ${escH(s.label)} <span class="b-meta">${s.status === 'done' ? '· 已完成' : s.status === 'failed' ? '· 失败' : s.needs_confirm ? '· 待确认' : ''}</span></span>
        ${s.needs_confirm && s.status === 'pending' ? `<button class="primary small" data-agent-confirm="${i}">确认执行</button>` : ''}
      </div>`).join('') +
      `<div style="margin-top:6px;"><button class="ghost small" data-agent-cancel="1">取消任务</button></div>`;
    box.appendChild(wrap); scroll();
    wrap.querySelectorAll('[data-agent-confirm]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      const r = await Aq('/api/ai/agent/confirm', { method: 'POST', body: { plan_id: cmd.plan_id, step: Number(b.dataset.agentConfirm) } });
      if (r && r.step) b.outerHTML = `<span class="b-meta">${r.step.status === 'done' ? '已完成' : '失败：' + escH((r.step.result || {}).msg || '')}</span>`;
      else { b.disabled = false; toast('执行失败'); }
    });
    /* (37·D) 已录入人脸的用户在确认按钮旁多一个「人脸确认」：走既有 face 票据链
       （faceVerify52('guard') → 一次性票据），票据随确认请求提交，服务端校验后才执行。
       人脸数据只在人脸服务内流转，绝不进入任何 AI 调用载荷。未录入者不显示此按钮。 */
    (async () => {
      try {
        if (typeof window.faceVerify52 !== 'function') return;
        const s = await Aq('/api/face/status');
        if (!s || !s.has_template) return;
        wrap.querySelectorAll('[data-agent-confirm]').forEach(b => {
          if (b.dataset.faceBtn37) return; b.dataset.faceBtn37 = '1';
          const fb = document.createElement('button');
          fb.className = 'ghost small'; fb.textContent = '人脸确认'; fb.style.marginLeft = '6px';
          fb.onclick = async () => {
            fb.disabled = true;
            const vr = await window.faceVerify52('guard').catch(() => null);
            if (!vr || !vr.ticket) { fb.disabled = false; toast('人脸核验未通过，已取消'); return; }
            const r = await Aq('/api/ai/agent/confirm', { method: 'POST', body: { plan_id: cmd.plan_id, step: Number(b.dataset.agentConfirm), face_ticket: vr.ticket } });
            if (r && r.step) { fb.remove(); b.outerHTML = `<span class="b-meta">${r.step.status === 'done' ? '已完成（人脸确认）' : '失败：' + escH((r.step.result || {}).msg || '')}</span>`; }
            else { fb.disabled = false; toast('执行失败'); }
          };
          b.after(fb);
        });
      } catch {}
    })();
    const cancel = wrap.querySelector('[data-agent-cancel]');
    if (cancel) cancel.onclick = async () => { await Aq('/api/ai/agent/cancel', { method: 'POST', body: { plan_id: cmd.plan_id } }); wrap.style.opacity = '.55'; cancel.remove(); toast('任务已取消'); };
  }

  /* ---------- 设置页：重新显示 AI 管家 ---------- */
  if (typeof window.switchNav === 'function' && !window.__sn36) {
    const _sn = window.switchNav;
    window.switchNav = function (nav) {
      const r = _sn.apply(this, arguments);
      if (nav === 'settings') setTimeout(injectSettingsRow36, 60);
      return r;
    };
    window.__sn36 = true;
  }
  async function injectSettingsRow36() {
    const page = $id('pageSettings');
    if (!page || $id('aiButlerRow36')) return;
    const st = await Aq('/api/ai/status');
    if (!st) return;
    const row = document.createElement('div');
    row.id = 'aiButlerRow36';
    row.className = 'settings-row';
    row.style.cssText = 'display:flex; align-items:center; gap:10px; padding:14px 16px; background:#fff; border-radius:14px; margin:10px 12px;';
    row.innerHTML = `<span style="color:#0071e3;">${ic('sparkles', 20)}</span><span style="flex:1;">在消息列表显示 AI 管家</span>
      <input type="checkbox" class="ios-sw" id="aiButlerShow36" ${st.butler_hidden ? '' : 'checked'}>`;
    page.appendChild(row);
    $id('aiButlerShow36').onchange = async e => {
      await Aq('/api/ai/prefs', { method: 'PUT', body: { ai_butler_hidden: !e.target.checked } });
      loadContacts36().then(() => injectAiGroup36());
      toast(e.target.checked ? 'AI 管家已显示在消息列表' : 'AI 管家已隐藏');
    };
  }
})();
