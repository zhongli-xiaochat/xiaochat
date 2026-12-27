/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.163 邮箱验证码登录 + 邮箱密码 + 忘记密码 + 绑定/换绑 + 设备管理（液态玻璃） */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function token() { try { return localStorage.getItem('xc_token') || ''; } catch (e) { return ''; } }
  async function api163(path, body, method) {
    var r = await fetch(path, { method: method || 'POST', credentials: 'same-origin',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token() ? { Authorization: 'Bearer ' + token() } : {}),
      body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(d.msg || ('请求失败(' + r.status + ')'));
    return d;
  }
  function agreed() {
    var a = $('agreeBox'), b = $('agreePrivacy1242');
    if (a && b && (!a.checked || !b.checked)) {
      var m = $('xc163Msg'); if (m) m.textContent = '请先勾选基础协议与隐私政策';
      if (window.toast) window.toast('请先勾选《用户服务协议》和《小聊隐私政策》'); /* fix182 邮箱登录同口径 */
      var row = $('agreeRow'); if (row) { row.classList.remove('agree-shake'); void row.offsetWidth; row.classList.add('agree-shake'); }
      return false;
    }
    return true;
  }
  function loginDone(d) {
    try {
      if (d.token) localStorage.setItem('xc_token', d.token);
      if (d.refreshToken) localStorage.setItem('xc_refresh', d.refreshToken);
      if (d.user && d.user.id) localStorage.setItem('xc_uid', String(d.user.id));
      localStorage.setItem('xc_agreed', '1');
    } catch (e) {}
    location.reload();
  }
  var mode = 'code'; var humanToken='';
  var cooldownTimer = null;
  function codeVal() {
    var v = '';
    document.querySelectorAll('.xc163-codes input').forEach(function (i) { v += i.value; });
    return v;
  }
  async function initSlider(){var r=$('xc165Range');if(!r)return;var ch;try{ch=await api163('/api/auth/email/human-challenge',null,'GET');}catch(e){return;}r.oninput=function(){$('xc165Fill').style.width=r.value+'%';};r.onchange=async function(){try{var d=await api163('/api/auth/email/human-verify',{target:ch.target,exp:ch.exp,sig:ch.sig,value:Number(r.value)});humanToken=d.human_token;$('xc165Lab').innerHTML='<span class="xc165-ok">✓ 安全验证通过</span>';}catch(e){$('xc165Lab').textContent='未对准标记，再拖一次';r.value=0;$('xc165Fill').style.width='0';try{ch=await api163('/api/auth/email/human-challenge',null,'GET');}catch(_){}}}}
  function render() {
    var host = $('xc163Host'); if (!host) return;
    host.innerHTML =
      '<div class="xc163-title">邮箱登录 / 注册</div>' +
      '<div class="xc163-sub">验证码登录不用记密码；新邮箱可直接注册，绑定邮箱有奖励。</div>' +
      '<div class="xc163-tabs"><button type="button" id="xc163TabCode" class="' + (mode === 'code' ? 'on' : '') + '">验证码</button>' +
      '<button type="button" id="xc163TabPw" class="' + (mode === 'password' ? 'on' : '') + '">邮箱密码</button>' +
      '<button type="button" id="xc163TabReg" class="' + (mode === 'register' ? 'on' : '') + '">邮箱注册</button></div>' +
      '<div class="xc163-row"><input id="xc163Email" type="email" autocomplete="email" placeholder="输入邮箱地址">' +
      (mode !== 'password' ? '<button type="button" class="xc163-send" id="xc163Send">获取验证码</button>' : '') + '</div>' +
      (mode !== 'password'
        ? '<div class="xc165-slider"><span id="xc165Fill"></span><label id="xc165Lab">拖动滑块完成安全验证 →</label><input id="xc165Range" type="range" min="0" max="100" value="0"></div><div class="xc163-codes" id="xc163Codes">' + [0,1,2,3,4,5].map(function (i) {
            return '<input inputmode="numeric" maxlength="1" autocomplete="' + (i === 0 ? 'one-time-code' : 'off') + '" aria-label="验证码第' + (i + 1) + '位">';
          }).join('') + '</div>'
        : '<div class="xc163-row"><input id="xc163Pw" type="password" autocomplete="current-password" placeholder="输入密码（至少 8 位）"></div>') +
      (mode === 'register' ? '<div class="xc163-row"><input id="xc163Nick" placeholder="昵称（注册后可改）"></div><div class="xc163-row"><input id="xc163RegPw" type="password" autocomplete="new-password" placeholder="设置密码（至少8位含字母数字）"></div>' : '') +
       '<button type="button" class="xc163-go" id="xc163Go">' + (mode === 'code' ? '验证并登录' : mode === 'register' ? '注册并进入小聊' : '邮箱密码登录') + '</button>' +
      '<div class="xc163-links"><a href="javascript:void 0" id="xc163Forgot">忘记密码？</a><a href="javascript:void 0" id="xc163Hint">收不到验证码？</a></div>' +
      '<div class="xc163-msg" id="xc163Msg"></div>';
    $('xc163TabCode').onclick = function () { mode = 'code'; render(); };
    $('xc163TabPw').onclick = function () { mode = 'password'; render(); }; var tr=$('xc163TabReg'); if(tr)tr.onclick=function(){mode='register';render();}; initSlider();
    var inputs = host.querySelectorAll('.xc163-codes input');
    inputs.forEach(function (inp, i) {
      inp.addEventListener('input', function () {
        inp.value = inp.value.replace(/\D/g, '').slice(-1); inp.classList.toggle('filled',!!inp.value);
        if (inp.value && i < 5) inputs[i + 1].focus();
      });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !inp.value && i > 0) inputs[i - 1].focus();
      });
      inp.addEventListener('paste', function (e) {
        var t = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '').slice(0, 6);
        if (!t) return; e.preventDefault();
        t.split('').forEach(function (ch, j) { if (inputs[j]) inputs[j].value = ch; });
        inputs.forEach(function(x){x.classList.toggle('filled',!!x.value);}); if(t.length===6){var g=$('xc163Go');if(g)g.click();} else if(inputs[Math.min(t.length,5)])inputs[Math.min(t.length,5)].focus();
      });
    });
    var send = $('xc163Send');
    if (send) send.onclick = async function () {
      var em = $('xc163Email').value.trim();
      var msg = $('xc163Msg');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { msg.textContent = '邮箱格式不正确'; return; }
      send.disabled = true; msg.textContent = '发送中…';
      try {
        var d = await api163('/api/auth/email/send-code', { email: em, purpose: mode==='register'?'register':'login', human_token: humanToken });
        msg.textContent = d.msg || '验证码已发送，请检查收件箱（也留意垃圾箱）';
        var left = d.cooldown || 60;
        clearInterval(cooldownTimer);
        send.textContent = left + ' 秒后重发';
        cooldownTimer = setInterval(function () {
          left--;
          if (left <= 0) { clearInterval(cooldownTimer); send.disabled = false; send.textContent = '获取验证码'; }
          else send.textContent = left + ' 秒后重发';
        }, 1000);
        if (inputs[0]) inputs[0].focus();
      } catch (e) { msg.textContent = e.message; send.disabled = false; }
    };
    $('xc163Go').onclick = async function () {
      if (!agreed()) return;
      var em = $('xc163Email').value.trim();
      var msg = $('xc163Msg'), btn = $('xc163Go');
      btn.disabled = true;
      try {
        var d;
        if (mode !== 'password') {
          var code = codeVal();
          if (code.length !== 6) throw new Error('请输入完整的 6 位验证码');
          if (mode === 'register') d = await api163('/api/auth/email/register', { email: em, code: code, password: $('xc163RegPw').value, username: $('xc163Nick').value });
          else d = await api163('/api/auth/email/login-code', { email: em, code: code });
        } else {
          d = await api163('/api/auth/email/login', { email: em, password: $('xc163Pw').value });
        }
        msg.innerHTML = '<span class="xc165-ok">✓ 成功，正在进入…</span>'; if(mode==='register')try{localStorage.setItem('xc165_guide','1');}catch(e){}
        loginDone(d);
      } catch (e) { msg.textContent = e.message; btn.disabled = false; var c=$('xc163Codes'); if(c){c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake');} }
    };
    $('xc163Forgot').onclick = function () { openForgot($('xc163Email').value.trim()); };
    $('xc163Hint').onclick = function () {
      $('xc163Msg').textContent = '请先看垃圾箱/广告邮件；验证码 10 分钟有效。仍收不到请等 1 分钟再点获取，或改用邮箱密码登录。';
    };
  }
  function sheet(html) {
    closeSheet();
    var el = document.createElement('div');
    el.className = 'xc163-sheet'; el.id = 'xc163Sheet';
    el.innerHTML = '<div class="xc163-card">' + html + '</div>';
    el.addEventListener('click', function (e) { if (e.target === el) closeSheet(); });
    document.body.appendChild(el);
    return el;
  }
  function closeSheet() { var el = $('xc163Sheet'); if (el) el.remove(); }
  window.xc163Close = closeSheet;
  function openForgot(prefill) {
    sheet('<div class="xc163-title">忘记密码</div><div class="xc163-sub">用绑定邮箱收验证码重置，重置后所有设备旧登录失效。</div>' +
      '<div class="xc163-row"><input id="xc163FgEmail" type="email" placeholder="绑定的邮箱" value="' + esc(prefill || '') + '">' +
      '<button type="button" class="xc163-send" id="xc163FgSend">获取验证码</button></div>' +
      '<div class="xc163-row"><input id="xc163FgCode" inputmode="numeric" maxlength="6" placeholder="6 位验证码"></div>' +
      '<div class="xc163-row"><input id="xc163FgPw" type="password" autocomplete="new-password" placeholder="新密码（至少 8 位，含字母和数字）"></div>' +
      '<button type="button" class="xc163-go" id="xc163FgGo">重置密码</button>' +
      '<div class="xc163-links"><a href="javascript:void 0" onclick="xc163Close()">关闭</a></div>' +
      '<div class="xc163-msg" id="xc163FgMsg"></div>');
    $('xc163FgSend').onclick = async function () {
      var btn = this, msg = $('xc163FgMsg');
      btn.disabled = true;
      try {
        var d = await api163('/api/auth/password/reset-request', { email: $('xc163FgEmail').value.trim() });
        msg.textContent = d.msg || '如果信息正确，验证码已发送';
        var left = d.cooldown || 60;
        var t = setInterval(function () { left--; btn.textContent = left > 0 ? left + ' 秒后重发' : '获取验证码'; if (left <= 0) { clearInterval(t); btn.disabled = false; } }, 1000);
        btn.textContent = left + ' 秒后重发';
      } catch (e) { msg.textContent = e.message; btn.disabled = false; var c=$('xc163Codes'); if(c){c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake');} }
    };
    $('xc163FgGo').onclick = async function () {
      var msg = $('xc163FgMsg');
      try {
        var d = await api163('/api/auth/password/reset', { email: $('xc163FgEmail').value.trim(), code: $('xc163FgCode').value.trim(), newPassword: $('xc163FgPw').value });
        msg.textContent = d.msg || '密码已重置，请用新密码登录';
        setTimeout(closeSheet, 1200);
      } catch (e) { msg.textContent = e.message; }
    };
  }
  /* 我的页：绑定/换绑 + 设备管理（设置页注入入口） */
  window.openEmail163 = async function () {
    sheet('<div class="xc163-title">邮箱与设备</div><div class="xc163-sub">加载中…</div>');
    var info = {}, dev = { devices: [], login_logs: [] };
    try { info = await api163('/api/account/email-info', null, 'GET'); } catch (e) {}
    try { dev = await api163('/api/auth/email/devices', null, 'GET'); } catch (e) {} var score={}; try{score=await api163('/api/auth/email/security-score',null,'GET');}catch(e){}
    var devHtml = (dev.devices || []).map(function (d) {
      return '<div class="xc163-dev">' + (d.revoked ? '' : '<button type="button" data-fam="' + esc(d.family_id) + '" class="xc163-revoke">下线</button>') +
        '<b>' + (d.current ? '当前设备' : '登录设备') + (d.revoked ? '（已下线）' : '') + '</b><br>' +
        esc(String(d.ua || '未知设备').slice(0, 70)) + '<br><span style="opacity:.7">' + esc(d.ip || '') + ' · ' +
        new Date(d.created_at).toLocaleString('zh-CN') + '</span></div>';
    }).join('') || '<div class="xc163-sub">暂无设备记录</div>';
    sheet('<div class="xc163-title">邮箱与设备</div>' +
      '<div class="xc163-sub">绑定邮箱：<b>' + esc(info.email || '未绑定') + '</b>' + (info.email ? (info.verified ? '（已验证，可验证码/密码登录）' : '（未验证）') : '') + '</div>' +
      '<div class="xc163-row"><input id="xc163NewEmail" type="email" placeholder="' + (info.email ? '新邮箱地址' : '邮箱地址') + '">' +
      '<button type="button" class="xc163-send" id="xc163ChSend">获取验证码</button></div>' +
      (info.email?'<div class="xc163-row"><input id="xc163OldCode" inputmode="numeric" maxlength="6" placeholder="旧邮箱验证码（换绑必填）"><button type="button" class="xc163-send" id="xc163OldSend">旧邮箱发码</button></div>':'')+
      '<div class="xc163-row"><input id="xc163ChCode" inputmode="numeric" maxlength="6" placeholder="新邮箱验证码"></div>' +
      '<div class="xc163-row"><input id="xc163ChPw" type="password" autocomplete="current-password" placeholder="登录密码（确认本人）"></div>' +
      '<button type="button" class="xc163-go" id="xc163ChGo">' + (info.email ? '确认换绑邮箱' : '确认绑定邮箱') + '</button>' +
      (info.email ? '<button type="button" class="xc163-go" id="xc168Unbind" style="background:rgba(220,80,80,.12);color:#c0392b;margin-top:8px">解绑邮箱（需填上方登录密码）</button>' : '') +
      '<div class="xc163-msg" id="xc163ChMsg"></div>' +
      '<div class="xc163-title" style="margin-top:16px">账号安全评分</div><div class="xc165-score">'+(score.score||'-')+'<small style="font-size:14px"> / 100</small></div>'+((score.items||[]).map(function(i){return '<div class="xc163-sub">'+(i.ok?'✓':'○')+' '+esc(i.label)+'（+'+i.pts+'）</div>';}).join(''))+'<div class="xc163-title" style="margin-top:16px">登录设备</div>' + devHtml +
      '<button type="button" class="xc163-go" id="xc163RevokeOthers" style="background:rgba(220,80,80,.12);color:#c0392b">其他设备全部下线</button>' +
      '<div class="xc163-links"><a href="javascript:void 0" onclick="xc163Close()">关闭</a></div>');
    $('xc163ChSend').onclick = async function () {
      var btn = this, msg = $('xc163ChMsg'); btn.disabled = true;
      try {
        var d = await api163('/api/auth/email/change-request', { email: $('xc163NewEmail').value.trim() });
        msg.textContent = d.msg || '验证码已发送';
        var left = d.cooldown || 60;
        var t = setInterval(function () { left--; btn.textContent = left > 0 ? left + ' 秒后重发' : '获取验证码'; if (left <= 0) { clearInterval(t); btn.disabled = false; } }, 1000);
        btn.textContent = left + ' 秒后重发';
      } catch (e) { msg.textContent = e.message; btn.disabled = false; var c=$('xc163Codes'); if(c){c.classList.remove('shake');void c.offsetWidth;c.classList.add('shake');} }
    };
    var os=$('xc163OldSend');if(os)os.onclick=async function(){try{var d=await api163('/api/auth/email/change-old-request',{});$('xc163ChMsg').textContent=d.msg||'旧邮箱验证码已发送';}catch(e){$('xc163ChMsg').textContent=e.message;}};
    $('xc163ChGo').onclick = async function () {
      var msg = $('xc163ChMsg');
      try {
        var d = await api163('/api/auth/email/change-confirm', { email: $('xc163NewEmail').value.trim(), code: $('xc163ChCode').value.trim(), oldCode: ($('xc163OldCode')||{}).value||'', password: $('xc163ChPw').value });
        msg.textContent = '已绑定 ' + (d.email || '');
        if (window.xc168RefreshBindCard) window.xc168RefreshBindCard(true);
        setTimeout(function () { window.openEmail163(); }, 900);
      } catch (e) { msg.textContent = e.message; }
    };
    var unb = $('xc168Unbind');
    if (unb) unb.onclick = async function () {
      var msg = $('xc163ChMsg');
      if (!confirm('解绑后将无法用邮箱登录或找回密码，账号名+密码仍可登录。确定解绑？')) return;
      try {
        var d = await api163('/api/account/email/unbind', { password: $('xc163ChPw').value });
        msg.textContent = d.note || '已解绑';
        if (window.xc168RefreshBindCard) window.xc168RefreshBindCard(true);
        setTimeout(function () { window.openEmail163(); }, 900);
      } catch (e) { msg.textContent = e.message; }
    };
    document.querySelectorAll('.xc163-revoke').forEach(function (b) {
      b.onclick = async function () {
        try { await api163('/api/auth/email/devices/revoke', { family_id: b.dataset.fam }); window.openEmail163(); }
        catch (e) { alert(e.message); }
      };
    });
    $('xc163RevokeOthers').onclick = async function () {
      try { await api163('/api/auth/email/devices/revoke', { others: true }); window.openEmail163(); }
      catch (e) { alert(e.message); }
    };
  };
  /* 5.0.168 绑定卡状态机：unknown(隐藏) / unbound(显眼显示) / bound(移除卡片) */
  var xc168 = { state: 'unknown', last: 0, fetching: false };
  window.xc168EnsureBindCard = function (meCard) {
    if (xc168.state === 'bound') { var old = $('xc166BindCard'); if (old) old.remove(); return; }
    if ($('xc166BindCard') || !meCard) return;
    var bc = document.createElement('button');
    bc.type = 'button'; bc.id = 'xc166BindCard'; bc.className = 'xc166-bind-card';
    bc.style.display = xc168.state === 'unbound' ? '' : 'none';
    bc.innerHTML = '<span class="xc166-bind-ic">✉</span><span class="xc166-bind-tx"><b>绑定 QQ 邮箱</b><small>验证码登录 · 找回密码 · 安全评分 +30 · 奖励 ¥5</small></span><span class="xc166-bind-go">去绑定 ›</span>';
    bc.onclick = function () { window.openEmail163(); };
    var hostCard = meCard.closest ? meCard.closest('section,div') : null;
    if (hostCard && hostCard.parentNode) hostCard.parentNode.insertBefore(bc, hostCard.nextSibling);
    else if (meCard.parentNode) meCard.parentNode.appendChild(bc);
  };
  window.xc168RefreshBindCard = function (force) {
    var now = Date.now();
    if (xc168.fetching || (!force && now - xc168.last < 10000)) return;
    if (!token()) return;
    xc168.fetching = true; xc168.last = now;
    api163('/api/account/email-info', null, 'GET').then(function (info) {
      var bound = !!(info && (info.email_full_bound || info.email));
      xc168.state = bound ? 'bound' : 'unbound';
      var bc = $('xc166BindCard');
      if (bound) { if (bc) bc.remove(); }
      else if (bc) bc.style.display = '';
      else { var mc = document.querySelector('.me-card') || document.getElementById('meCardName'); if (mc) window.xc168EnsureBindCard(mc); }
      document.querySelectorAll('.wx-cell-label').forEach(function (el) {
        if (el.textContent.indexOf('邮箱登录与设备管理') >= 0) {
          var cell = el.closest('.wx-cell'), ar = cell && cell.querySelector('.wx-arrow');
          if (ar) ar.textContent = bound ? ('已绑定 ' + (info.email || '') + ' ›') : '未绑定 ›';
        }
      });
    }).catch(function () { /* 查不到状态保持隐藏，避免已绑用户误显；下轮刷新重试 */ xc168.last = 0; })
      .finally(function () { xc168.fetching = false; });
  };
  if (!window.__xc168BindWatch) {
    window.__xc168BindWatch = 1;
    document.addEventListener('visibilitychange', function () { if (!document.hidden) window.xc168RefreshBindCard(true); });
    window.addEventListener('focus', function () { window.xc168RefreshBindCard(true); });
    setInterval(function () { if (!document.hidden && document.querySelector('.me-card')) window.xc168RefreshBindCard(false); }, 30000);
  }
  function inject() {
    var auth0=document.querySelector('.auth-shell2');
    if(auth0&&!$('xc165Entries')){var e=document.createElement('div');e.id='xc165Entries';e.className='xc165-entries';e.innerHTML='<button type="button" id="xc165Scan"><i>▣</i>扫码登录</button><button type="button" id="xc165Mail"><i>✉</i>邮箱登录</button><button type="button" id="xc165Face"><i>◉</i>人脸登录</button><button type="button" id="xc165Magic"><i>🔗</i>链接登录</button>';var more0=auth0.querySelector('.auth-more1241');if(more0)auth0.insertBefore(e,more0);else auth0.appendChild(e);
      $('xc165Scan').onclick=function(){var a=$('lnkScanLogin48');if(a)a.click();};
      $('xc165Mail').onclick=function(){var h=$('xc163Host');if(h)h.scrollIntoView({behavior:'smooth',block:'center'});};
      $('xc165Face').onclick=function(){var b=$('authMoreBtn');if(b)b.click();};
      $('xc165Magic').onclick=async function(){var em=prompt('输入绑定邮箱，一次性登录链接发到邮箱');if(!em)return;try{var d=await api163('/api/auth/email/magic-request',{email:em});alert(d.msg);}catch(err){alert(err.message);}};}
    var af=new URLSearchParams(location.search).get('autofill');
    if(af&&!window.__xc165Af){window.__xc165Af=1;api163('/api/auth/email/autofill',{token:af}).then(function(d){mode=d.purpose==='register'?'register':'code';render();var em=$('xc163Email');if(em)em.value=d.email;var ins=document.querySelectorAll('.xc163-codes input');String(d.code).split('').forEach(function(ch,j){if(ins[j]){ins[j].value=ch;ins[j].classList.add('filled');}});var m=$('xc163Msg');if(m)m.innerHTML='<span class="xc165-ok">✓ 验证码已自动填好，点验证登录</span>';history.replaceState(null,'',location.pathname);}).catch(function(e){alert(e.message);});}
    if(navigator.clipboard&&navigator.clipboard.readText&&!window.__xc165Clip){window.__xc165Clip=1;document.addEventListener('focusin',function(ev){if(ev.target&&ev.target.closest&&ev.target.closest('.xc163-codes')){navigator.clipboard.readText().then(function(t){var m=String(t||'').match(/\d{6}/);var msg=$('xc163Msg');if(m&&msg&&!codeVal())msg.innerHTML='检测到剪贴板验证码 <b>'+m[0]+'</b>，<a href="javascript:void 0" id="xc165Paste">点此填入</a>';var a=$('xc165Paste');if(a)a.onclick=function(){var ins=document.querySelectorAll('.xc163-codes input');m[0].split('').forEach(function(ch,j){ins[j].value=ch;ins[j].classList.add('filled');});};}).catch(function(){});}});}
    var mq=new URLSearchParams(location.search).get('magic');
    if(mq&&!window.__xc165Magic){window.__xc165Magic=1;api163('/api/auth/email/magic-login',{token:mq}).then(loginDone).catch(function(e){alert(e.message);});}

    var swA=$('xc166TabAccount'),swE=$('xc166TabEmail');
    if(swA&&swE&&!swA.dataset.xc166){swA.dataset.xc166='1';
      var setMode=function(email){swA.classList.toggle('on',!email);swE.classList.toggle('on',email);
        document.querySelectorAll('.auth-shell2 .tabs,.auth-shell2 .auth-field2,#pwStrength,#authSubmit').forEach(function(el){el.style.display=email?'none':'';});
        var h=$('xc163Host');if(h)h.style.display=email?'':'none';};
      swA.onclick=function(){setMode(false);};swE.onclick=function(){setMode(true);};setMode(false);}
    var auth = document.querySelector('.auth-shell2');
    if (auth && !$('xc163Host')) {
      var host = document.createElement('div');
      host.id = 'xc163Host'; host.className = 'xc163-wrap';
      var more = auth.querySelector('.auth-more1241');
      if (more) auth.insertBefore(host, more); else auth.appendChild(host);
      render();
    }

    /* 5.0.168 我的页绑定QQ邮箱卡：仅未绑定显眼显示；已绑定自动消失，管理只在设置二级菜单。
       先查状态再决定显隐（默认隐藏防已绑用户闪现），绑定成功/回前台/定时实时刷新。 */
    var meCard=document.querySelector('.me-card')||document.getElementById('meCardName');
    if(meCard){window.xc168EnsureBindCard(meCard);window.xc168RefreshBindCard(false);}
    /* 设置页入口：找含「邮箱绑定」的行旁加设备入口（features48 已有邮箱行时复用） */
    document.querySelectorAll('.wx-cell-label').forEach(function (el) {
      if (el.textContent.indexOf('邮箱绑定') >= 0 && !el.dataset.xc163) {
        el.dataset.xc163 = '1';
        el.textContent = '邮箱登录与设备管理';
        var cell = el.closest('.wx-cell');
        if (cell) cell.onclick = function () { window.openEmail163(); };
        if (window.xc168RefreshBindCard) window.xc168RefreshBindCard(false);
      }
    });
  }
  var obs = new MutationObserver(function () { inject(); });
  function start() { inject(); obs.observe(document.body, { childList: true, subtree: true }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
