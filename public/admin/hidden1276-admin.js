/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.45 后台「隐藏专区」设置卡（注入站点设置页）：开关/邀请码/标题/说明/链接/解锁天数。
   邀请码服务端只存加盐哈希，这里不回显明文；留空保存表示不改邀请码。 */
(function () {
  'use strict';
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function inject() {
    var tc = document.getElementById('tabContent');
    if (!tc || document.getElementById('hidden1276Card')) return;
    var h2 = tc.querySelector('h2');
    if (!h2 || h2.textContent.trim() !== '站点设置') return;
    var card = document.createElement('div');
    card.id = 'hidden1276Card';
    card.style.cssText = 'border:1px solid rgba(127,127,127,.3);border-radius:16px;padding:16px;margin:16px 0';
    card.innerHTML = '<h3 style="margin:0 0 8px">隐藏专区（邀请码）</h3>'
      + '<div class="muted" style="line-height:1.7">用户端隐藏位置：「我」页连点自己的昵称 5 次，弹出邀请码输入；输对才看得到下面配置的标题、说明和链接。邀请码只存加密哈希，后台也看不到明文，忘了就重新设置一个。</div>'
      + '<div id="hidden1276Body" style="margin-top:10px">加载中…</div>';
    tc.appendChild(card);
    if (typeof window.afetch !== 'function' && typeof afetch !== 'function') return;
    afetch('/admin/api/hidden1276/settings').then(function (r) {
      var d = r.data || r;
      var linksText = (d.links || []).map(function (x) { return x.name + '|' + x.url; }).join('\n');
      document.getElementById('hidden1276Body').innerHTML =
        '<label style="display:block;margin:8px 0"><input type="checkbox" id="h1276Enabled" ' + (d.enabled ? 'checked' : '') + '> 开启隐藏专区</label>'
        + '<div class="muted">当前邀请码：' + (d.has_code ? '已设置（输对才能进）' : '还没设置（用户进不去）')
        + ' · 成功解锁 ' + (d.unlock_ok || 0) + ' 次 · 输错 ' + (d.unlock_fail || 0) + ' 次</div>'
        + '<label style="display:block;margin:10px 0">邀请码/密码（4–64 位，留空=不改）<br>'
        + '<input id="h1276Code" type="text" autocomplete="off" placeholder="例如 xiaochat2026" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;margin-top:4px"></label>'
        + '<label style="display:block;margin:10px 0">专区标题<br>'
        + '<input id="h1276Title" type="text" value="' + esc(d.title) + '" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;margin-top:4px"></label>'
        + '<label style="display:block;margin:10px 0">专区说明<br>'
        + '<textarea id="h1276BodyText" rows="4" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;margin-top:4px">' + esc(d.body) + '</textarea></label>'
        + '<label style="display:block;margin:10px 0">链接（一行一个，格式：名称|网址，只放你有权分享的链接）<br>'
        + '<textarea id="h1276Links" rows="4" placeholder="内测说明|https://example.com" style="width:100%;box-sizing:border-box;padding:10px;border-radius:10px;margin-top:4px">' + esc(linksText) + '</textarea></label>'
        + '<label style="display:block;margin:10px 0">解锁后记住天数（1–90）<br>'
        + '<input id="h1276Days" type="number" min="1" max="90" value="' + esc(d.unlock_days) + '" style="width:120px;padding:10px;border-radius:10px;margin-top:4px"></label>'
        + '<button type="button" class="primary" id="h1276Save">保存隐藏专区设置</button> '
        + '<button type="button" class="ghost" id="h1276Clear">清除邀请码（谁都进不去）</button>';
      document.getElementById('h1276Save').onclick = function () {
        var links = document.getElementById('h1276Links').value.split('\n').map(function (line) {
          var i = line.indexOf('|');
          if (i < 0) return null;
          return { name: line.slice(0, i).trim(), url: line.slice(i + 1).trim() };
        }).filter(Boolean);
        afetch('/admin/api/hidden1276/settings', { method: 'POST', body: {
          enabled: document.getElementById('h1276Enabled').checked,
          code: document.getElementById('h1276Code').value.trim(),
          title: document.getElementById('h1276Title').value.trim(),
          body: document.getElementById('h1276BodyText').value,
          links: links,
          unlock_days: Number(document.getElementById('h1276Days').value) || 7,
        } }).then(function () {
          if (typeof toast === 'function') toast('隐藏专区已保存，用户连点昵称 5 次输邀请码进入');
          document.getElementById('h1276Code').value = '';
        }).catch(function (e) { if (typeof toast === 'function') toast(e.message); });
      };
      document.getElementById('h1276Clear').onclick = function () {
        afetch('/admin/api/hidden1276/settings', { method: 'POST', body: { clear_code: true } })
          .then(function () { if (typeof toast === 'function') toast('邀请码已清除'); })
          .catch(function (e) { if (typeof toast === 'function') toast(e.message); });
      };
    }).catch(function (e) {
      document.getElementById('hidden1276Body').textContent = '加载失败：' + e.message;
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    var tc = document.getElementById('tabContent');
    if (tc) new MutationObserver(function () { setTimeout(inject, 80); }).observe(tc, { childList: true });
    inject();
  });
})();
