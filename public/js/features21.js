/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 优化批前端：发现页功能广场 / 主题云同步 / 密保找回 */
(function () {
  /* ---------- 发现页功能广场（34 重做：IC20 线性图标 / 分区 / 去重） ----------
     分区：内容推荐（直播+推荐视频两张大卡）→ 高频工具 → 社交娱乐 → 增值装扮 → 辅助。
     去重口径：直播只在推荐区出现一次；快刷只以「推荐视频」大卡出现一次（不再在高频工具重复）。
     原彩蛋大字提示删除，改为标题右上角极小圆点，点开才显示彩蛋说明（彩蛋功能本身保留）。 */
  const HUB34 = [
    ['高频工具', [['monitor', '设备检测', 'openDevice1276()'], ['users', '添加好友', "switchNav('addfriend')"], ['banknote', '赚钱中心', 'openEarnF11()'], ['folder', '文件中心', 'openFileCenter25()'], ['scan', '扫一扫', 'openScanF13()']]],
    ['社交娱乐', [['chart', '炒股', "switchNav('stock')"], ['heart', '情侣空间', 'openCoupleSpace()'], ['palette', '主题中心', 'openThemeCenter()'], ['radio', '局域网聊天', 'openLan()'], ['smile', '交友广场', 'openDatingF11()'], ['utensils', '外卖团购', 'openFoodF11()'], ['music', '音乐', 'openMusicF11()'], ['map', '地图', 'openMapF11()']]],
    ['增值装扮', [['news', '资讯', 'openNewsF11()'], ['landmark', '金融中心', 'openFinF11()'], ['crown', '会员中心', "document.getElementById('btnMembership').click()"], ['gift', '特效礼物', 'openGiftFx()'], ['sparkles', '装扮中心', 'openDress30()']]],
    ['辅助', [['wrench', '工具箱', 'openTools()'], ['shield', '隐私政策', "openPolicy('/privacy.html','小聊隐私政策')"], ['ticket', '彩票', 'openLottery29()'], ['bolt', '电池监控', 'openBattery1276()'], ['camera', '哈苏相机', 'openHasselblad1276()'], ['globe', '内置浏览器', 'openBrowser1276()']]], /* v1.23.45 电池监控+哈苏相机入口 */
  ];
  function buildHub() {
    const page = $('pageWxdiscover');
    if (!page || $('featureHub')) return;
    /* fix1298 功能广场去重:发现页上方已有同 onclick 入口的格子不再重复渲染
       （旧版整块 27 格与静态行重复 25 个,彩票/扫一扫/音乐同屏三份） */
    const existing = new Set([...page.querySelectorAll('[onclick]')].map(el => (el.getAttribute('onclick') || '').replace(/\s+/g, '')));
    const dup = fn => existing.has(String(fn).replace(/\s+/g, ''));
    const hubSecs = HUB34.map(([title, items]) => [title, items.filter(it => !dup(it[2]))]).filter(([, items]) => items.length);
    const showLotto = !dup('openLottery29()'), showLive = !dup('openLiveList27()'), showVideo = !dup('openKuaishuai()');
    const hub = document.createElement('div');
    hub.id = 'featureHub';
    hub.className = 'hub34';
    const cell = ([ic, n, fn]) => `<button class="hub34-cell" onclick="${fn}"><span class="hub34-ic">${window.ic20 ? ic20(ic, 22) : ''}</span><span>${n}</span></button>`;
    hub.innerHTML = `
    <div class="hub34-head"><h3>功能广场</h3><button class="hub34-dot" id="hubEggDot34" title="小提示" aria-label="小提示"></button></div>
    ${showLotto ? `<button class="hub34-lotto" id="hubLotto38" onclick="openLottery29()"><span class="hub34-ic">${window.ic20 ? ic20('ticket', 26) : ''}</span><span class="hub34-lotto-t"><b>彩票</b><i>60 秒开奖 · 赔率全站公示</i></span><span class="hub34-lotto-go">›</span></button>` : ''}
    ${(showLive || showVideo) ? `<div class="hub34-cards">
      ${showLive ? `<button class="hub34-big" onclick="openLiveList27()"><span class="hub34-ic">${window.ic20 ? ic20('tv', 26) : ''}</span><span class="hub34-big-t">直播</span><span class="hub34-big-s">看看大家在播什么</span></button>` : ''}
      ${showVideo ? `<button class="hub34-big" onclick="openKuaishuai()"><span class="hub34-ic">${window.ic20 ? ic20('playrect', 26) : ''}</span><span class="hub34-big-t">推荐视频</span><span class="hub34-big-s">快刷 · 为你推荐</span></button>` : ''}
    </div>` : ''}
    ${hubSecs.map(([title, items]) => `<div class="hub34-sec"><div class="hub34-sec-t">${title}</div><div class="hub34-grid">${items.map(cell).join('')}</div></div>`).join('')}
    <div style="height:18px;"></div>`;
    page.appendChild(hub);
    const dot = $('hubEggDot34');
    if (dot) dot.onclick = () => { if (window.uiAlert) uiAlert('小提示：小聊里藏着一个作者彩蛋——去「设置 → 关于小聊」里多点几下，再回「我的」页长按自己的头像试试。', '彩蛋提示'); };
  }
  /* (38·AF) 功能广场只渲染一次：脚本求值时同步构建（bundle 在 body 末同步加载，首绘前即完成），
     不再每 1.5s 轮询追加——旧轮询让整块广场在页面出现后才弹出，是闪烁主因之一。 */
  buildHub();
  /* ---------- 主题云同步 ---------- */
  if (window.applyTheme2) {
    const _at = window.applyTheme2;
    window.applyTheme2 = (id) => {
      _at(id);
      if (me) api('/api/f21/theme', { method: 'PUT', body: { theme: id || '' } }).catch(() => {});
    };
  }
  let themeSynced = false;
  setInterval(async () => {
    if (themeSynced || !me) return;
    themeSynced = true;
    try {
      const d = await api('/api/f21/theme');
      if (d && d.theme && d.theme !== localStorage.getItem('xc_theme2')) {
        localStorage.setItem('xc_theme2', d.theme);
        if (window.applyTheme2) { const _at2 = window.applyTheme2; _at2(d.theme); }
      }
    } catch {}
  }, 2000);
  /* ---------- 密保与找回 ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    const foot = document.querySelector('.auth-foot');
    if (foot && !$('lnkForgot')) {
      const a = document.createElement('div');
      a.innerHTML = '<a href="javascript:void(0)" id="lnkForgot" style="color:#0f8fe0; text-decoration:none;">忘记密码？用密保问题找回</a>';
      foot.after(a);
      a.querySelector('a').onclick = forgotFlow;
    }
  });
  window.forgotFlow = async () => {
    const account = await uiPrompt('输入你的账号：');
    if (!account) return;
    const q = await api('/api/f21/question-of', { method: 'POST', body: { account } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!q) return;
    const answer = await uiPrompt('密保问题：' + q.question + '\n输入答案：');
    if (!answer) return;
    const newPassword = await uiPrompt('设置新密码（至少 8 位，含字母和数字）：', { password: true });
    if (!newPassword) return;
    const r = await api('/api/f21/reset-by-question', { method: 'POST', body: { account, answer, newPassword } }).catch(e => { toast(uiErrText38(e)); return null; });
    if (r) toast('✅ 密码已重置，用新密码登录吧');
  };
  const _ot = openTools;
  openTools = function () {
    _ot();
    const box = document.querySelector('#modalBox .row'); if (!box) return;
    const b = document.createElement('button'); b.className = 'ghost'; b.textContent = '密保问题';
    b.onclick = async () => {
      const cur = await api('/api/f21/security-question').catch(() => ({}));
      const question = await uiPrompt('设置密保问题（忘记密码时用）：', { def: cur.question || '我的第一所学校是？' });
      if (!question) return;
      const answer = await uiPrompt('设置答案（请牢记，区分大小写不敏感）：');
      if (!answer) return;
      const r = await api('/api/f21/security-question', { method: 'POST', body: { question, answer } }).catch(e => { toast(uiErrText38(e)); return null; });
      if (r) toast('🔑 密保已设置');
    };
    box.appendChild(b);
  };
})();
