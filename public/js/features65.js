/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R8) 小说阅读·基础版前端：书架（带阅读进度）/目录/章节阅读（字号可调、上下章、进度自动保存）。 */
(function () {
  'use strict';
  const esc65 = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));

  window.openNovels65 = async function () {
    const list = await api('/api/novels').catch(() => []);
    openModal(`<h3>📚 小说书架</h3>
      <div style="max-height:55vh; overflow-y:auto;">
      ${(list || []).map(n => `<div class="list-item" data-novel="${n.id}"><div class="grow"><div class="name">${esc65(n.title)}</div>
        <div class="preview">${esc65(n.author || '')} · ${n.chapters} 章 · ${n.status === 'finished' ? '完结' : '连载'}${n.last_chapter ? ' · 读过' : ''}</div>
        <div class="preview">${esc65(n.intro || '')}</div></div><button class="ghost small">阅读</button></div>`).join('') || '<div class="empty-tip">书架是空的</div>'}
      </div>
      <div class="m-row"><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-novel]').forEach(el => el.onclick = () => openNovel65(Number(el.dataset.novel)));
  };

  async function openNovel65(nid) {
    const d = await api('/api/novels/' + nid).catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    openModal(`<h3>📖 ${esc65(d.novel.title)}</h3>
      <div class="preview" style="margin-bottom:8px;">${esc65(d.novel.author || '')} · ${esc65(d.novel.intro || '')}</div>
      <div style="max-height:52vh; overflow-y:auto;">
      ${d.chapters.map(c => `<div class="list-item" data-ch="${c.id}"><div class="grow"><div class="name">${esc65(c.title || ('第' + c.idx + '章'))}</div></div>${d.last_chapter === c.id ? '<span class="preview">上次读到</span>' : ''}</div>`).join('') || '<div class="empty-tip">暂无章节</div>'}
      </div>
      <div class="m-row"><button class="ghost" onclick="openNovels65()">返回书架</button><button class="ghost" onclick="closeModal()">关闭</button></div>`);
    document.querySelectorAll('[data-ch]').forEach(el => el.onclick = () => readChapter65(nid, Number(el.dataset.ch)));
  }
  window.openNovel65 = openNovel65;

  async function readChapter65(nid, cid) {
    const d = await api(`/api/novels/${nid}/chapter/${cid}`).catch(e => { toast(uiErrText38(e)); return null; });
    if (!d) return;
    const fs = Number(localStorage.getItem('xc_novel_fs') || 17);
    openModal(`<h3>${esc65(d.chapter.title || '')}</h3>
      <div class="preview">第 ${d.pos}/${d.total} 章 · 字号 <a href="#" id="nvFsMinus">A-</a> <a href="#" id="nvFsPlus">A+</a></div>
      <div id="nvBody" style="max-height:56vh; overflow-y:auto; font-size:${fs}px; line-height:1.9; padding:6px 2px; white-space:pre-wrap;">${esc65(d.chapter.content)}</div>
      <div class="m-row">
        ${d.prev ? `<button class="ghost" id="nvPrev">上一章</button>` : ''}
        ${d.next ? `<button class="primary" id="nvNext">下一章</button>` : ''}
        <button class="ghost" onclick="openNovel65(${nid})">目录</button>
        <button class="ghost" onclick="closeModal()">关闭</button>
      </div>`);
    const setFs = delta => {
      const cur = Number(localStorage.getItem('xc_novel_fs') || 17);
      const nv = Math.min(24, Math.max(13, cur + delta));
      localStorage.setItem('xc_novel_fs', nv);
      const b = $('nvBody'); if (b) b.style.fontSize = nv + 'px';
    };
    const minus = $('nvFsMinus'), plus = $('nvFsPlus');
    if (minus) minus.onclick = e => { e.preventDefault(); setFs(-1); };
    if (plus) plus.onclick = e => { e.preventDefault(); setFs(1); };
    const pv = $('nvPrev'), nx = $('nvNext');
    if (pv) pv.onclick = () => readChapter65(nid, d.prev.id);
    if (nx) nx.onclick = () => readChapter65(nid, d.next.id);
  }
  window.readChapter65 = readChapter65;
})();
