/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 大功能批前端：应用锁 / 闪照 / 闪聊水印 / QQ 式相册多选 / 图片编辑器 / 草稿云同步 / 隐私与设备 */
(function () {
  const $id = id => document.getElementById(id);
  /* ================= 应用锁 ================= */
  let lockState = { enabled: false, hasPin: false };
  let hiddenAt = 0, unlockedOnce = false;
  let lockCacheAt = 0, lockInflight = null;
  async function refreshLock(force) {
    /* v1.23.14 全局单例+60秒缓存+并发去重，单页请求≤2次 */
    if (!force && lockCacheAt && Date.now() - lockCacheAt < 60000) return lockState;
    if (lockInflight) return lockInflight;
    lockInflight = api('/api/f22/app-lock').then(r => { lockState = r || lockState; lockCacheAt = Date.now(); return lockState; })
      .catch(() => lockState).finally(() => { lockInflight = null; });
    await lockInflight;
    if (lockState.enabled && !unlockedOnce) showLock('打开小聊需要解锁');
    return lockState;
  }
  window.AppLock1244 = { get: refreshLock, invalidate: () => { lockCacheAt = 0; } };
  function showLock(reason) {
    if ($id('appLockLayer')) return;
    const layer = document.createElement('div');
    layer.id = 'appLockLayer';
    layer.style.cssText = 'position:fixed; inset:0; z-index:9999; background:linear-gradient(160deg,#0f8fe0,#7cc4f5); display:flex; align-items:center; justify-content:center;';
    layer.innerHTML = `<div style="background:#fff; color:#191c22; border-radius:24px; padding:28px 24px; width:min(86vw,320px); text-align:center; box-shadow:0 18px 50px rgba(0,0,0,.25);">
      <img src="${(window.__xcMascotBoot&&window.__xcMascotBoot.icon)||'/img/mascot/icon-naimiao.svg'}" style="width:64px; height:64px; border-radius:50%;">
      <h3 style="margin:10px 0 4px;">🔒 小聊已锁定</h3>
      <p class="b-meta">${reason || ''}</p>
      <input id="appLockPin" type="password" inputmode="numeric" maxlength="4" placeholder="输入 4 位 PIN"
        style="text-align:center; font-size:22px; letter-spacing:8px; width:100%; padding:10px; border:1.5px solid #dbe7f3; border-radius:14px; margin:12px 0;">
      <button class="primary" id="appLockGo" style="width:100%; padding:12px; border-radius:14px;">解锁</button>
      <p class="b-meta" style="margin-top:8px;">忘记 PIN？请联系管理员在后台强制关闭</p></div>`;
    document.body.appendChild(layer);
    const input = $id('appLockPin');
    input.focus();
    const tryUnlock = async () => {
      const pin = input.value.trim();
      if (!/^\d{4}$/.test(pin)) return toast('请输入 4 位数字 PIN');
      const local = localStorage.getItem('xc_lock_pin');
      if (local && local === pin) { unlockedOnce = true; layer.remove(); return; }
      const r = await api('/api/f22/app-lock/verify', { method: 'POST', body: { pin } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) { unlockedOnce = true; layer.remove(); }
    };
    $id('appLockGo').onclick = tryUnlock;
    input.addEventListener('keydown', e => { if (e.key === 'Enter') tryUnlock(); });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 30000 && lockState.enabled) showLock('离开超过 30 秒，已自动锁定');
  });
  setInterval(() => { if (me && !unlockedOnce && !document.hidden) refreshLock(); }, 60000); refreshLock();
  window.setupAppLock = async () => {
    const cur = await api('/api/f22/app-lock').catch(() => ({}));
    if (cur.enabled) {
      if (!await uiConfirm('应用锁已开启。确定要关闭吗？')) return;
      await api('/api/f22/app-lock', { method: 'PUT', body: { enabled: false } });
      localStorage.removeItem('xc_lock_pin');
      lockState.enabled = false; toast('应用锁已关闭');
      return;
    }
    const pin = await uiPrompt('设置 4 位数字 PIN（打开小聊和切后台回来超过 30 秒时要输）：', { password: true, numeric: true });
    if (!pin) return;
    if (!/^\d{4}$/.test(pin)) return toast('PIN 必须是 4 位数字');
    const r = await api('/api/f22/app-lock', { method: 'PUT', body: { pin, enabled: true } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { localStorage.setItem('xc_lock_pin', pin); lockState = { enabled: true, hasPin: true }; toast('🔒 应用锁已开启'); }
  };

  /* ================= 闪照：发送与渲染 ================= */
  window.sendFlashPhoto = () => {
    if (!currentChat) return toast('先打开一个会话');
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const c = await compressByTier(f);
        const d = await upload('image', c);
        sendPayload({ type: 'flash', content: d.url });
        toast('⚡ 闪照已发出，对方只能看一次（5 秒）');
      } catch (e) { toast(uiErrText38(e)); }
    };
    inp.click();
  };
  const _renderMsg22 = renderMsg;
  renderMsg = async function (m) {
    const row = await _renderMsg22(m);
    if (m.type !== 'flash') return row;
    const bubble = row.querySelector('.bubble');
    if (!bubble) return row;
    const mine = m.from_id === (me && me.id);
    const viewed = !!m.flash_viewed || !m.content;
    if (mine) {
      bubble.innerHTML = m.content
        ? `<div style="position:relative; display:inline-block;"><img src="${esc(m.content)}" style="max-width:180px; border-radius:10px; filter:blur(6px); opacity:.75;"><span style="position:absolute; left:8px; bottom:8px; background:rgba(0,0,0,.55); color:#fff; padding:2px 8px; border-radius:9px; font-size:12px;">⚡ 闪照 · 已发送</span></div>`
        : '<span>⚡ 闪照已被对方看过并销毁</span>';
    } else if (viewed) {
      bubble.innerHTML = '<span>⚡ 闪照已销毁</span>';
    } else {
      bubble.innerHTML = `<button class="ghost" style="border-radius:14px; padding:18px 14px; font-size:14px;" >⚡ 闪照<br><span style="font-size:12px; color:var(--muted);">点开查看 · 仅一次 · 5 秒后销毁</span></button>`;
      bubble.querySelector('button').onclick = () => viewFlash(m, row);
    }
    return row;
  };
  window.viewFlash = async (m, row) => {
    const r = await api('/api/f22/flash/view', { method: 'POST', body: { kind: currentChat ? currentChat.kind : 'private', id: m.id } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) { if (row) { const b = row.querySelector('.bubble'); if (b) b.innerHTML = '<span>⚡ 闪照已销毁</span>'; } return; }
    api('/api/f22/security/report-event', { method: 'POST', body: { type: 'flash_view', detail: '查看闪照 #' + m.id } }).catch(() => {});
    const layer = document.createElement('div');
    layer.style.cssText = 'position:fixed; inset:0; z-index:9998; background:#000; display:flex; align-items:center; justify-content:center;';
    layer.innerHTML = `<img src="${esc(r.url)}" style="max-width:100vw; max-height:100vh; object-fit:contain;" draggable="false">
      <div style="position:absolute; right:14px; bottom:16px; background:rgba(0,0,0,.55); color:#fff; padding:5px 12px; border-radius:11px; font-size:14px;">查看者 ID：${me.id} · ${esc(me.username)}</div>
      <div id="flashCount" style="position:absolute; top:16px; right:16px; background:rgba(255,70,70,.9); color:#fff; width:44px; height:44px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:19px; font-weight:700;">5</div>`;
    layer.oncontextmenu = e => e.preventDefault();
    document.body.appendChild(layer);
    let left = 5;
    const timer = setInterval(() => {
      left--;
      const c = $id('flashCount'); if (c) c.textContent = Math.max(0, left);
      if (left <= 0) {
        clearInterval(timer);
        layer.remove();
        if (row) { const b = row.querySelector('.bubble'); if (b) b.innerHTML = '<span>⚡ 闪照已销毁</span>'; }
        toast('⚡ 闪照已销毁');
      }
    }, 1000);
  };

  /* ================= 闪聊（私密模式 + 全屏水印） ================= */
  let flashChatOn = false;
  async function refreshFlashChat() {
    if (!currentChat || currentChat.kind !== 'private') { setWatermark(false); return; }
    const d = await api('/api/f22/flashchat/' + currentChat.id).catch(() => null);
    flashChatOn = !!(d && d.enabled);
    setWatermark(flashChatOn && d.watermark !== false);
    const btn = $id('btnFlashChat');
    if (btn) { btn.innerHTML = ic20('bolt', 13) + (flashChatOn ? ' 闪聊中' : ' 闪聊'); btn.classList.toggle('primary', flashChatOn); btn.classList.toggle('ghost', !flashChatOn); }
    if (flashChatOn) api('/api/f22/flashchat/burn-read', { method: 'POST', body: { peerId: currentChat.id } }).catch(() => {});
  }
  function setWatermark(on) {
    let wm = $id('chatWatermark');
    if (!on) { if (wm) wm.remove(); return; }
    if (wm || !me) return;
    wm = document.createElement('div');
    wm.id = 'chatWatermark';
    wm.style.cssText = 'position:fixed; inset:0; z-index:60; pointer-events:none; overflow:hidden; opacity:.10;';
    const text = `${me.id} · ${me.username} · 小聊闪聊 `;
    wm.innerHTML = Array.from({ length: 60 }, (_, i) => `<span style="position:absolute; left:${(i % 6) * 19}%; top:${Math.floor(i / 6) * 11}%; transform:rotate(-24deg); font-size:15px; white-space:nowrap; color:var(--text);">${esc(text)}</span>`).join('');
    document.body.appendChild(wm);
  }
  window.toggleFlashChat = async () => {
    if (!currentChat || currentChat.kind !== 'private') return toast('闪聊只支持私聊');
    const d = await api('/api/f22/flashchat/' + currentChat.id).catch(() => ({ enabled: false }));
    const r = await api('/api/f22/flashchat', { method: 'PUT', body: { peerId: currentChat.id, enabled: !d.enabled } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) { toast(r.enabled ? '💧 闪聊已开启：对方已读的消息 10 秒后双向销毁，界面带防截屏水印' : '闪聊已关闭'); refreshFlashChat(); }
  };
  function injectFlashBtn() {
    const head = document.querySelector('.chat-head-btns');
    if (!head || $id('btnFlashChat')) return;
    const b = document.createElement('button');
    b.id = 'btnFlashChat'; b.className = 'ghost small'; b.innerHTML = ic20('bolt', 13) + ' 闪聊';
    b.onclick = () => window.toggleFlashChat();
    head.prepend(b);
  }
  setInterval(() => { injectFlashBtn(); }, 1500);
  const _openChat22 = openChat;
  openChat = async function (kind, id) {
    await _openChat22(kind, id);
    refreshFlashChat();
    // 云端草稿恢复
    try {
      const drafts = await api('/api/f22/drafts');
      const key = kind + ':' + id;
      const d = (drafts || []).find(x => x.conv_key === key);
      if (d && d.content && !$('msgInput').value) {
        // (38·R) 墓碑守卫：云端清空 PUT 没来得及落地（慢网/杀页）时云端会残留已发送文本，
        // 命中墓碑绝不回填，并顺手补发一次清空。
        if (window.draftTombHit38 && window.draftTombHit38(key, d.content)) {
          api('/api/f22/drafts', { method: 'PUT', body: { convKey: key, content: '' } }).catch(() => {});
        } else $('msgInput').value = d.content;
      }
    } catch {}
  };
  // 闪聊/普通消息被服务器销毁时，两端同步播放消失动画
  setInterval(() => {
    if (window.socket && !window._burnListener22) {
      window._burnListener22 = true;
      socket.on('message:burned', (d) => {
        document.querySelectorAll('.msg-row').forEach(r => { if (r.dataset && r.dataset.mid == d.id) { r.style.transition = 'opacity .6s, transform .6s'; r.style.opacity = '0'; r.style.transform = 'scale(.92)'; setTimeout(() => { r.innerHTML = '<div class="system-line">💧 这条消息已按闪聊规则销毁</div>'; r.style.opacity = '1'; r.style.transform = ''; }, 620); } });
      });
      socket.on('flashchat:changed', () => refreshFlashChat());
    }
  }, 2000);
  // 草稿云同步（输入时防抖上报）
  /* (37·P) 根因修复（第 33 轮只清了发送成功时刻的云端草稿，没管这支防抖计时器）：
     旧实现在事件时捕获 e.target.value、900ms 后用「触发时刻的 currentChat」拼 key 上报——
     用户在 900ms 内点发送时，settleSend 刚把云端清成 ''，待发计时器随后把旧文字又写回云端，
     下次 openChat 的云恢复便把已发送的文字填回输入框（用户实测复现）；若 900ms 内切换了会话，
     旧文字还会被写到新会话的 key 下（串草稿）。新实现：触发时冻结 key；触发时以本地草稿
     （单一真源，app.js 输入监听同步维护）+ 当前输入实值为准复核，过期快照直接作废。 */
  let draftTimer = null, draftPending22 = null;
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'msgInput' && currentChat) {
      draftPending22 = { key: convKey(currentChat), value: e.target.value };
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => {
        const p = draftPending22; draftPending22 = null;
        if (!p) return;
        if (!currentChat || convKey(currentChat) !== p.key) return; // 已切会话：不串写，本地草稿留待回该会话时同步
        const local = localStorage.getItem('xc_draft_' + p.key);
        const v = local === null ? ($('msgInput') ? $('msgInput').value : '') : local;
        // (38·R) 墓碑守卫：在途文本已确认发送时，防抖上报只能写空，绝不把墓碑文本写回云端
        if (window.draftTombHit38 && window.draftTombHit38(p.key, v)) {
          api('/api/f22/drafts', { method: 'PUT', body: { convKey: p.key, content: '' } }).catch(() => {});
          return;
        }
        // v 与快照一致（未发送）→ 正常上报；v 为空（已发送清除）→ 上报空保持云端已清状态，绝不写回旧文字
        if (v === p.value || v === '') {
          api('/api/f22/drafts', { method: 'PUT', body: { convKey: p.key, content: v } }).catch(() => {});
        }
        // v 是更新的文字：其自身的 input 事件已另行排队，本次快照作废
      }, 900);
    }
  });

  /* ================= QQ 式相册多选 + 全屏预览 ================= */
  window.openAlbumPicker = () => {
    if (!currentChat) return toast('先打开一个会话');
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
    inp.onchange = () => {
      const files = [...inp.files].slice(0, 9);
      if (!files.length) return;
      const urls = files.map(f => URL.createObjectURL(f));
      const picked = new Set();
      openModal(`<h3>选择图片（可多选）</h3>
        <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:8px;" id="albumGrid">
          ${urls.map((u, i) => `<div data-i="${i}" style="position:relative; border-radius:12px; overflow:hidden; cursor:pointer; border:3px solid transparent;"><img src="${esc(u)}" style="width:100%; height:92px; object-fit:cover;"><span class="albumTick" style="position:absolute; top:5px; right:5px; background:var(--accent); color:#fff; border-radius:50%; width:21px; height:21px; display:none; align-items:center; justify-content:center; font-size:12px;">✓</span></div>`).join('')}
        </div>
        <p class="b-meta">点图片选中，再点一次是全屏预览；选好后点发送。旧的单张发送入口也还在。</p>
        <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>
        <button class="primary" id="albumSend">发送</button></div>`);
      const grid = $id('albumGrid');
      let lastTap = { i: -1, t: 0 };
      grid.querySelectorAll('div[data-i]').forEach(cell => {
        cell.onclick = () => {
          const i = Number(cell.dataset.i);
          const now = Date.now();
          if (lastTap.i === i && now - lastTap.t < 350) { // 双击/连点两下 = 全屏预览
            const pv = document.createElement('div');
            pv.style.cssText = 'position:fixed; inset:0; z-index:9998; background:#000; display:flex; align-items:center; justify-content:center;';
            pv.innerHTML = `<img src="${esc(urls[i])}" style="max-width:100vw; max-height:100vh; object-fit:contain;">`;
            pv.onclick = () => pv.remove();
            document.body.appendChild(pv);
            return;
          }
          lastTap = { i, t: now };
          if (picked.has(i)) { picked.delete(i); cell.style.borderColor = 'transparent'; cell.querySelector('.albumTick').style.display = 'none'; }
          else { picked.add(i); cell.style.borderColor = 'var(--accent)'; cell.querySelector('.albumTick').style.display = 'flex'; }
          $id('albumSend').textContent = picked.size ? `发送（${picked.size}）` : '发送';
        };
      });
      $id('albumSend').onclick = async () => {
        if (!picked.size) return toast('先点选至少一张图片');
        closeModal();
        for (const i of [...picked].sort((a, b) => a - b)) {
          try { await sendImageFile(files[i]); } catch (e) { toast(uiErrText38(e)); }
        }
      };
    };
    inp.click();
  };

  /* ================= 图片编辑器（裁剪/旋转/涂鸦/文字/滤镜） ================= */
  window.editImageBeforeSend = () => {
    if (!currentChat) return toast('先打开一个会话');
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const url = URL.createObjectURL(f);
      const img = new Image();
      img.onload = () => {
        openModal(`<h3>编辑图片</h3>
          <canvas id="editCanvas" style="max-width:100%; border-radius:12px; touch-action:none;"></canvas>
          <div class="row" style="flex-wrap:wrap; gap:6px; margin-top:8px;">
            <button class="ghost" id="edRotate">↻ 旋转</button>
            <button class="ghost" id="edCrop">居中裁剪</button>
            <button class="ghost" id="edDraw">涂鸦</button>
            <button class="ghost" id="edText">加文字</button>
            <button class="ghost" id="edFilter">🎨 滤镜：无</button>
          </div>
          <div class="m-row"><button class="ghost" onclick="closeModal()">取消</button>
          <button class="ghost" id="edRaw">原图发送</button>
          <button class="primary" id="edSend">发送编辑图</button></div>`);
        const cv = $id('editCanvas'), ctx = cv.getContext('2d');
        let angle = 0, cropped = false, filter = 'none', drawing = false, drawOn = false;
        const filters = [['none', '无'], ['grayscale(1)', '灰度'], ['sepia(.55) saturate(1.3)', '暖色'], ['saturate(1.7) contrast(1.08)', '鲜艳']];
        let fi = 0;
        const strokes = [], texts = [];
        function redraw() {
          const swap = angle % 180 !== 0;
          let w = swap ? img.height : img.width, h = swap ? img.width : img.height;
          if (cropped) { const s = Math.min(w, h); w = s; h = s; }
          const scale = Math.min(1, 900 / Math.max(w, h));
          cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
          ctx.save(); ctx.filter = filter;
          ctx.translate(cv.width / 2, cv.height / 2); ctx.rotate(angle * Math.PI / 180);
          const dw = (swap ? cv.height : cv.width), dh = (swap ? cv.width : cv.height);
          ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
          ctx.filter = 'none';
          ctx.strokeStyle = '#ff4757'; ctx.lineWidth = Math.max(2, cv.width / 160); ctx.lineCap = 'round';
          strokes.forEach(s => { ctx.beginPath(); s.forEach((p, j) => j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); });
          ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.max(16, cv.width / 18)}px sans-serif`; ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 5;
          texts.forEach(t => ctx.fillText(t.text, t.x, t.y));
        }
        redraw();
        $id('edRotate').onclick = () => { angle = (angle + 90) % 360; redraw(); };
        $id('edCrop').onclick = () => { cropped = !cropped; toast(cropped ? '已居中裁剪为正方形' : '已取消裁剪'); redraw(); };
        $id('edFilter').onclick = e => { fi = (fi + 1) % filters.length; filter = filters[fi][0]; e.target.textContent = '🎨 滤镜：' + filters[fi][1]; redraw(); };
        $id('edDraw').onclick = e => { drawOn = !drawOn; e.target.classList.toggle('primary', drawOn); e.target.classList.toggle('ghost', !drawOn); toast(drawOn ? '涂鸦开：在图上拖动涂鸦' : '涂鸦关'); };
        $id('edText').onclick = async () => { const t = await uiPrompt('要加的文字：'); if (t) { texts.push({ text: t.slice(0, 30), x: cv.width * 0.08, y: cv.height * 0.9 }); redraw(); } };
        const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
        cv.onpointerdown = e => { if (!drawOn) return; drawing = true; strokes.push([pos(e)]); };
        cv.onpointermove = e => { if (!drawing) return; strokes[strokes.length - 1].push(pos(e)); redraw(); };
        cv.onpointerup = () => { drawing = false; };
        $id('edRaw').onclick = async () => { closeModal(); try { await sendImageFile(f); } catch (e) { toast(uiErrText38(e)); } };
        $id('edSend').onclick = () => {
          cv.toBlob(async b => {
            closeModal();
            try { await sendImageFile(new File([b], 'edited.jpg', { type: 'image/jpeg' })); } catch (e) { toast(uiErrText38(e)); }
          }, 'image/jpeg', 0.9);
        };
      };
      img.src = url;
    };
    inp.click();
  };

  /* ================= 工具箱入口 ================= */
  const _openTools22 = openTools;
  openTools = function () {
    _openTools22();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const add = (label, fn) => { const b = document.createElement('button'); b.className = 'ghost'; b.textContent = label; b.onclick = fn; box.appendChild(b); };
    add('⚡ 发闪照', () => { closeModal(); window.sendFlashPhoto(); });
    add('🖼 相册多选', () => { closeModal(); window.openAlbumPicker(); });
    add('🎨 图片编辑', () => { closeModal(); window.editImageBeforeSend(); });
    add('🎥 拍视频', () => { closeModal(); const v = $id('fileCamVideo'); if (v) v.click(); });
    add('🔒 应用锁', () => { closeModal(); window.setupAppLock(); });
    add('💧 闪聊开关', () => { closeModal(); window.toggleFlashChat(); });
    add('📱 设备管理', async () => {
      const devs = await api('/api/f22/devices').catch(() => []);
      openModal(`<h3>登录设备</h3>${(devs || []).map(d => `<div class="board-item">${d.is_current ? '📱 本设备 · ' : ''}${esc(d.ip || '')}<div class="b-meta">${esc((d.ua || '').slice(0, 60))} · 登录 ${d.times} 次 · 最近 ${new Date(d.last_at).toLocaleString('zh-CN')}${d.is_trusted ? ' · ✅ 可信' : ''}</div></div>`).join('') || '<div class="empty-tip">暂无记录</div>'}
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button>
      <button class="ghost" id="devTrust">信任本设备</button>
      <button class="danger" id="devKick">踢掉全部设备</button></div>`);
      $id('devTrust').onclick = async () => { await api('/api/f22/devices/trust', { method: 'POST', body: { label: '我的设备' } }); toast('已把本设备加为可信设备'); closeModal(); };
      $id('devKick').onclick = async () => {
        let proof = null;
        /* (v1.11·I) 探针请求并行、已知已设置支付密码时点击即弹键盘（服务端有密码必回 need_proof）；
           未知时等探针结果再弹且带 anchor，页面已关闭绝不迟到弹窗。 */
        const probeP111 = api('/api/f22/devices/kick-all', { method: 'POST', body: {} }).catch(e => e);
        const knownPw111 = typeof walletState !== 'undefined' && walletState && walletState.has_pay_password;
        let pw111 = null;
        if (knownPw111) { pw111 = await pinPadAsk({ title: '二次验证', sub: '敏感操作：输入支付密码完成验证', anchor: $id('devKick') }); if (!pw111) return; }
        let r = await probeP111;
        if (r && r.need_proof) {
          const pw = pw111 || await pinPadAsk({ title: '二次验证', sub: '敏感操作：输入支付密码完成验证', anchor: $id('devKick') });
          if (!pw) return;
          const v = await api('/api/f22/security/verify-paypass', { method: 'POST', body: { payPassword: pw } }).catch(e => { toast(uiErrText38(e)); return null; });
          if (!v) return;
          proof = v.proof;
          r = await api('/api/f22/devices/kick-all', { method: 'POST', body: { proof } }).catch(e => e);
        }
        if (r && r.ok) { toast('全部设备已下线，请重新登录'); localStorage.removeItem('xc_token'); location.reload(); }
        else toast((r && r.msg) || '操作失败');
      };
    });
    add('🕶 隐私与安全', async () => {
      const s = await api('/api/f22/privacy/settings').catch(() => ({}));
      openModal(`<h3>隐私与安全</h3>
      <div class="search-result">
        <label class="check-row"><input type="checkbox" id="pvBurn" class="ios-sw" ${s.burn_all ? 'checked' : ''}> 🔥 全局阅后即焚（我发的私聊都自动焚毁）</label>
        <label class="check-row"><input type="checkbox" id="pvType" class="ios-sw" ${s.hide_typing ? 'checked' : ''}> ⌨️ 隐藏「正在输入」状态</label>
        <label class="check-row"><input type="checkbox" id="pvWm" class="ios-sw" ${s.chat_watermark !== 0 ? 'checked' : ''}> 💧 闪聊防截屏水印</label>
        <label class="check-row"><input type="checkbox" id="pvProtect" class="ios-sw" ${s.login_protect ? 'checked' : ''}> 🛡 登录保护（新网络需可信设备）</label>
        <div style="margin-top:8px;">在线状态可见：<select id="pvPresence"><option value="all">所有人</option><option value="friends">仅好友</option><option value="none">对所有人隐藏</option></select></div>
        <div style="margin-top:8px;">资料可见：<select id="pvProfile"><option value="all">所有人</option><option value="friends">仅好友</option></select></div>
        <div style="margin-top:8px;">动态评论：<select id="pvComment"><option value="all">所有人可评论</option><option value="friends">仅好友</option><option value="none">关闭评论</option></select></div>
      </div>
      <div class="m-row"><button class="primary" id="pvSave">保存</button></div>`);
      $id('pvPresence').value = s.presence_scope || 'all';
      $id('pvProfile').value = s.profile_scope || 'all';
      $id('pvComment').value = s.moment_comment_scope || 'all';
      $id('pvSave').onclick = async () => {
        await api('/api/f22/privacy/burn-all', { method: 'PUT', body: { enabled: $id('pvBurn').checked } }).catch(() => {});
        await api('/api/f22/privacy/hide-typing', { method: 'PUT', body: { enabled: $id('pvType').checked } }).catch(() => {});
        await api('/api/f22/privacy/chat-watermark', { method: 'PUT', body: { enabled: $id('pvWm').checked } }).catch(() => {});
        await api('/api/f22/security/login-protect', { method: 'PUT', body: { enabled: $id('pvProtect').checked } }).catch(() => {});
        await api('/api/f22/privacy/presence-scope', { method: 'PUT', body: { scope: $id('pvPresence').value } }).catch(() => {});
        await api('/api/f22/privacy/profile-scope', { method: 'PUT', body: { scope: $id('pvProfile').value } }).catch(() => {});
        await api('/api/f22/privacy/moment-comment-scope', { method: 'PUT', body: { scope: $id('pvComment').value } }).catch(() => {});
        toast('隐私设置已保存'); closeModal();
      };
    });
  };
})();
