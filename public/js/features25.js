/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 本轮 f25 前端：文件查档中心（聚合我可达的全部附件 / 在线预览 / 原文件下载）。
   预览：图片大图、音视频原生播放器、PDF 内嵌、文本与 Office 走后端提取接口渲染。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
  #fileCenter25, #filePreview25 { position:fixed; inset:0; z-index:270; background:var(--bg, #f4f7fb); display:none; flex-direction:column; }
  #fileCenter25.open, #filePreview25.open { display:flex; }
  .fc25-head { display:flex; align-items:center; gap:10px; padding:14px 14px 8px; }
  .fc25-head h3 { margin:0; font-size:18px; flex:1; }
  .fc25-search { margin:0 14px 8px; display:flex; gap:8px; }
  .fc25-search input { flex:1; }
  .fc25-chips { display:flex; gap:7px; padding:0 14px 10px; overflow-x:auto; }
  .fc25-chips button { white-space:nowrap; border-radius:99px; padding:5px 13px; }
  .fc25-chips button.on { background:var(--accent, #0f8fe0); color:#fff; border-color:transparent; }
  .fc25-list { flex:1; overflow-y:auto; padding:0 12px 16px; }
  .fc25-item { display:flex; gap:11px; align-items:center; background:var(--panel, #fff); border-radius:14px; padding:11px 12px; margin-bottom:9px; box-shadow:0 1px 5px rgba(30,50,80,.05); }
  .fc25-ico { font-size:27px; width:40px; text-align:center; flex:none; }
  .fc25-main { flex:1; min-width:0; }
  .fc25-name { font-size:14.5px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .fc25-meta { font-size:11.5px; color:var(--muted, #8a97a5); margin-top:2px; }
  .fc25-btns { display:flex; flex-direction:column; gap:6px; flex:none; }
  .fc25-btns button { padding:5px 12px; border-radius:9px; font-size:12.5px; }
  .fc25-body { flex:1; overflow:auto; padding:12px 14px 20px; text-align:center; }
  .fc25-body img, .fc25-body video { max-width:100%; border-radius:12px; }
  .fc25-body iframe { width:100%; height:72vh; border:none; border-radius:12px; background:#fff; }
  .fc25-text { text-align:left; white-space:pre-wrap; word-break:break-word; background:var(--panel, #fff); border-radius:12px; padding:14px; font-size:13.5px; line-height:1.65; }
  .fc25-mono { font-family:ui-monospace, Menlo, Consolas, monospace; font-size:12.5px; }
  .fc25-info { text-align:left; font-size:12px; color:var(--muted, #8a97a5); padding:0 14px 8px; }`;
  document.head.appendChild(style);

  const CAT_ICON = { doc: '📄', pdf: '📕', sheet: '📊', slide: '📽', image: '🖼', video: '🎬', audio: '🎵', other: '📦' };
  const CATS = [['', '全部'], ['doc', '文档'], ['pdf', 'PDF'], ['sheet', '表格'], ['slide', '演示'], ['image', '图片'], ['video', '视频'], ['audio', '音频'], ['other', '其他']];
  let fcState = { q: '', cat: '', page: 1, total: 0, loading: false };

  const fmtSize = n => !n ? '未知大小' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
  const fmtTime = ts => { try { return typeof fmtDateTime === 'function' ? fmtDateTime(ts) : new Date(ts).toLocaleString(); } catch { return ''; } };

  function ensureLayers() {
    if (!$('fileCenter25')) {
      const d = document.createElement('div');
      d.id = 'fileCenter25';
      d.innerHTML = `
        <div class="fc25-head"><h3>文件查档中心</h3><button class="ghost" onclick="document.getElementById('fileCenter25').classList.remove('open')">关闭</button></div>
        <div class="fc25-search"><input id="fc25Q" placeholder="搜文件名 / 发送者…"><button class="primary" id="fc25Go">搜索</button></div>
        <div class="fc25-chips" id="fc25Chips">${CATS.map(([v, n]) => `<button class="ghost ${v === '' ? 'on' : ''}" data-cat="${v}">${n}</button>`).join('')}</div>
        <div class="fc25-list" id="fc25List"></div>`;
      document.body.appendChild(d);
      d.querySelector('#fc25Go').onclick = () => { fcState.q = d.querySelector('#fc25Q').value.trim(); fcState.page = 1; loadFiles25(false); };
      d.querySelector('#fc25Q').addEventListener('keydown', e => { if (e.key === 'Enter') d.querySelector('#fc25Go').click(); });
      d.querySelectorAll('#fc25Chips button').forEach(b => b.onclick = () => {
        d.querySelectorAll('#fc25Chips button').forEach(x => x.classList.remove('on'));
        b.classList.add('on'); fcState.cat = b.dataset.cat; fcState.page = 1; loadFiles25(false);
      });
    }
    if (!$('filePreview25')) {
      const p = document.createElement('div');
      p.id = 'filePreview25';
      p.innerHTML = `
        <div class="fc25-head"><h3 id="fp25Title">预览</h3><button class="ghost" id="fp25Dl">下载</button><button class="ghost" onclick="document.getElementById('filePreview25').classList.remove('open')">关闭</button></div>
        <div class="fc25-info" id="fp25Info"></div>
        <div class="fc25-body" id="fp25Body"></div>`;
      document.body.appendChild(p);
    }
  }

  window.openFileCenter25 = () => {
    ensureLayers();
    $('fileCenter25').classList.add('open');
    fcState.page = 1;
    loadFiles25(false);
  };

  async function loadFiles25(more) {
    if (fcState.loading) return;
    fcState.loading = true;
    const list = $('fc25List');
    if (!more) list.innerHTML = '<p class="b-meta" style="text-align:center; padding:20px;">加载中…</p>';
    try {
      const qs = `?page=${fcState.page}&size=30&q=${encodeURIComponent(fcState.q)}&cat=${encodeURIComponent(fcState.cat)}`;
      const d = await api('/api/f25/files' + qs);
      if (!list.isConnected) { fcState.loading = false; return; }
      fcState.total = d.total;
      if (!more) window._fc25Items = [];
      const base = window._fc25Items.length;
      d.list.forEach(f => window._fc25Items.push(f));
      const html = d.list.map((f, i) => `
        <div class="fc25-item">
          <div class="fc25-ico">${CAT_ICON[f.cat] || '📦'}${f.msg_type === 'live' ? '<div style="font-size:9px; color:#ff5c8a; font-weight:700;">LIVE</div>' : ''}</div>
          <div class="fc25-main">
            <div class="fc25-name">${esc(f.name)}</div>
            <div class="fc25-meta">${fmtSize(f.size)} · ${esc(f.source)} · ${esc(f.from_name)} · ${fmtTime(f.created_at)}</div>
          </div>
          <div class="fc25-btns">
            <button class="primary" onclick="previewFile25(window._fc25Items[${base + i}])">预览</button>
            <button class="ghost" data-xcarg1="${esc(encodeURIComponent(f.url))}" data-xcarg2="${esc((f.name).replace(/'/g, ''))}" onclick="downloadFile25(this.dataset.xcarg1, this.dataset.xcarg2)">下载</button>
          </div>
        </div>`).join('');
      if (more) list.insertAdjacentHTML('beforeend', html);
      else list.innerHTML = html || '<p class="b-meta" style="text-align:center; padding:26px;">没有找到文件，去聊天里发个文件试试 📎</p>';
      const loaded = list.querySelectorAll('.fc25-item').length;
      if (loaded < fcState.total) {
        list.insertAdjacentHTML('beforeend', `<button class="ghost" style="width:100%; padding:11px;" onclick="fc25More()">加载更多（已 ${loaded} / ${fcState.total}）</button>`);
      }
    } catch (e) { toast(uiErrText38(e)); }
    fcState.loading = false;
  }
  window.fc25More = () => { fcState.page++; const btn = $('fc25List').querySelector('button.ghost:last-child'); if (btn) btn.remove(); loadFiles25(true); };

  window.downloadFile25 = async (encUrl, name) => {
    try {
      const r = await fetch('/api/f25/download?url=' + encUrl, { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.msg || '下载失败'); }
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { toast(uiErrText38(e)); }
  };

  window.previewFile25 = async (f) => {
    ensureLayers();
    $('filePreview25').classList.add('open');
    $('fp25Title').textContent = f.name;
    $('fp25Info').textContent = `${fmtSize(f.size)} · ${f.source} · ${f.from_name} · ${fmtTime(f.created_at)}`;
    $('fp25Dl').onclick = () => downloadFile25(encodeURIComponent(f.url), f.name);
    const body = $('fp25Body');
    const ext = (f.ext || '').toLowerCase();
    if (f.cat === 'image') {
      body.innerHTML = `<img src="${esc(f.url)}">` + (f.video_url ? `<p class="b-meta">实况照片动态部分：</p><video src="${esc(f.video_url)}" controls playsinline style="max-width:100%; border-radius:12px;"></video>` : '');
    } else if (f.cat === 'video') {
      body.innerHTML = `<video src="${esc(f.url)}" controls playsinline></video>`;
    } else if (f.cat === 'audio') {
      body.innerHTML = `<audio src="${esc(f.url)}" controls style="width:100%; margin-top:30px;"></audio>`;
    } else if (f.cat === 'pdf') {
      /* PDF 预览只嵌站内上传文件并 sandbox，防伪协议/外站页面在站内上下文执行 */
      body.innerHTML = /^\/uploads\//.test(String(f.url || ''))
        ? `<iframe sandbox src="${esc(f.url)}"></iframe>`
        : '<p class="b-meta">该文件不在站内，无法预览，请下载查看</p>';
    } else if (['docx', 'xlsx', 'pptx'].includes(ext)) {
      body.innerHTML = '<p class="b-meta">正在提取文档文本…</p>';
      try {
        const d = await api('/api/f25/office?url=' + encodeURIComponent(f.url));
        body.innerHTML = d.error
          ? `<div class="fc25-text">⚠ ${esc(d.error)}</div>`
          : `<div class="fc25-text">${esc(d.text || '（未提取到文本）')}</div><p class="b-meta" style="margin-top:8px;">文本预览，完整格式请下载${d.truncated ? '（内容较长，已截断）' : ''}</p>`;
      } catch (e) { body.innerHTML = `<div class="fc25-text">⚠ ${esc(e.message)}</div>`; }
    } else if (['txt', 'md', 'json', 'js', 'ts', 'css', 'csv', 'log', 'ini', 'yaml', 'yml'].includes(ext)) {
      body.innerHTML = '<p class="b-meta">加载中…</p>';
      try {
        const d = await api('/api/f25/text?url=' + encodeURIComponent(f.url));
        body.innerHTML = `<div class="fc25-text ${['json', 'js', 'ts', 'css'].includes(ext) ? 'fc25-mono' : ''}">${esc(d.text)}</div>${d.truncated ? '<p class="b-meta" style="margin-top:8px;">文件较大，仅预览前 512KB，完整内容请下载</p>' : ''}`;
      } catch (e) { body.innerHTML = `<div class="fc25-text">⚠ ${esc(e.message)}</div>`; }
    } else {
      body.innerHTML = `<div class="fc25-text" style="text-align:center;">📦 该格式暂不支持在线预览<br><br><button class="primary" data-xcarg1="${esc(encodeURIComponent(f.url))}" data-xcarg2="${esc((f.name).replace(/'/g, ''))}" onclick="downloadFile25(this.dataset.xcarg1, this.dataset.xcarg2)">⬇ 下载到本地打开</button></div>`;
    }
  };

  /* ---------- 聊天内媒体下载（长按菜单）+ APK 安装包气泡 ---------- */
  const DL_LABEL = { image: '保存图片', video: '下载视频', audio: '下载语音', file: '下载文件' };
  const _rm25 = renderMsg;
  renderMsg = async function (m) {
    const row = await _rm25(m);
    try {
      if (!row || !m || !['image', 'video', 'audio', 'file'].includes(m.type)) return row;
      if (typeof m.content !== 'string' || !m.content.startsWith('/uploads/')) return row;
      const acts = row.querySelector('.msg-actions');
      if (acts) {
        const b = document.createElement('button');
        b.textContent = DL_LABEL[m.type] || '下载';
        b.onclick = () => downloadFile25(encodeURIComponent(m.content), m.file_name || m.content.split('/').pop());
        acts.appendChild(b);
      }
      // .apk 文件气泡：安装包样式（📦 + 名称/大小 + 安装包标签），点击也走 f25 下载（带权限校验）
      if (m.type === 'file' && /\.apk$/i.test(m.file_name || m.content)) {
        const link = row.querySelector('.file-link');
        if (link) {
          const kb = m.file_size ? Math.ceil(m.file_size / 1024) + 'KB' : '';
          link.innerHTML = `📦 ${esc(m.file_name || '安装包')}${kb ? '（' + kb + '）' : ''} · <span style="color:var(--accent, #0f8fe0); font-weight:700;">安装包</span>`;
          link.style.cssText = 'display:inline-block; background:linear-gradient(135deg,#e8f6ff,#e2f0ff); border:1px solid #bfe0ff; padding:9px 13px; border-radius:12px; text-decoration:none;';
          link.removeAttribute('href');
          link.style.cursor = 'pointer';
          link.onclick = () => downloadFile25(encodeURIComponent(m.content), m.file_name || 'app.apk');
        }
      }
    } catch {}
    return row;
  };

  /* ---------- 大图查看器加下载按钮 ---------- */
  const _lb25 = openLightbox;
  openLightbox = function (url) {
    _lb25(url);
    try {
      const rowEl = document.querySelector('#modalBox .m-row');
      if (rowEl && !rowEl.querySelector('.lb-dl25')) {
        const b = document.createElement('button');
        b.className = 'primary lb-dl25';
        b.textContent = '⬇ 保存图片';
        b.onclick = () => downloadFile25(encodeURIComponent(url), url.split('/').pop());
        rowEl.insertBefore(b, rowEl.firstChild);
      }
    } catch {}
  };

  /* ---------- 动态媒体下载入口（图片/视频/实况） ---------- */
  window._mm25 = {};
  window.dlMomentMedia25 = (id, which) => {
    const m = window._mm25[id]; if (!m) return;
    const name = u => u.split('/').pop();
    if (which === 'img') (m.images || []).forEach(u => downloadFile25(encodeURIComponent(u), name(u)));
    else if (which === 'vid') (m.videos || []).forEach(u => downloadFile25(encodeURIComponent(u), name(u)));
    else if (which === 'liveImg' && m.images && m.images[0]) downloadFile25(encodeURIComponent(m.images[0]), name(m.images[0]));
    else if (which === 'liveVid' && m.live_video) downloadFile25(encodeURIComponent(m.live_video), name(m.live_video));
  };
  const _mh25 = momentHtml;
  momentHtml = function (m) {
    let h = _mh25(m);
    try {
      if (!m) return h;
      window._mm25[m.id] = m;
      let btns = '';
      if (m.live_video) btns += `<button onclick="dlMomentMedia25(${m.id},'liveImg')">⬇ 实况图</button><button onclick="dlMomentMedia25(${m.id},'liveVid')">⬇ 实况视频</button>`;
      else if (m.images && m.images.length) btns += `<button onclick="dlMomentMedia25(${m.id},'img')">⬇ 存图</button>`;
      if (m.videos && m.videos.length) btns += `<button onclick="dlMomentMedia25(${m.id},'vid')">⬇ 视频</button>`;
      if (btns) {
        const marker = '<div class="moment-actions">';
        const idx = h.indexOf(marker);
        if (idx > 0) h = h.slice(0, idx + marker.length) + btns + h.slice(idx + marker.length);
      }
    } catch {}
    return h;
  };

  /* ---------- 入口：工具箱 ---------- */
  /* (38·AF) 删「文件中心」emoji 重复格注入：hub34 高频工具区已有 IC20 正式入口；
     该注入每 1.5s 往广场插一格，清扫器又删——与 f24 同源的加删拉锯。 */
  const _ot25 = openTools;
  openTools = function () {
    _ot25();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '📁 文件中心';
    b.onclick = () => { closeModal(); openFileCenter25(); };
    box.appendChild(b);
  };
})();
