/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.21 后台92页签优化：顶部全局搜索(中文+拼音首字母)+收藏/最近10+8类分组折叠。
   左侧固定侧边栏为既有形态，手机版底部导航由 mobile.js 保持不变。 */
(function () {
  'use strict';
  if (window.__xcAdminNav1251) return; window.__xcAdminNav1251 = true;
  var PINYIN = {管:'g',理:'l',员:'y',数:'s',据:'j',看:'k',板:'b',性:'x',能:'n',概:'g',览:'l',加:'j',速:'s',引:'y',擎:'q',留:'l',存:'c',与:'y',活:'h',跃:'y',流:'l',失:'s',预:'y',警:'j',用:'y',户:'h',分:'f',层:'c',群:'q',注:'z',册:'c',渠:'q',道:'d',析:'x',中:'z',心:'x',私:'s',聊:'l',检:'j',索:'s',组:'z',打:'d',卡:'k',记:'j',录:'l',收:'s',藏:'c',动:'d',态:'t',审:'s',核:'h',评:'p',论:'l',言:'y',认:'r',证:'z',反:'f',馈:'k',处:'c',举:'j',报:'b',工:'g',单:'d',客:'k',服:'f',自:'z',规:'g',则:'z',内:'n',容:'r',时:'s',发:'f',布:'b',热:'r',度:'d',人:'r',干:'g',骚:'s',扰:'r',拦:'l',截:'j',话:'h',题:'t',实:'s',账:'z',交:'j',易:'y',对:'d',资:'z',产:'c',总:'z',搜:'s',资:'z',讯:'x',邀:'y',请:'q',码:'m',礼:'l',物:'w',特:'t',效:'x',贷:'d',款:'k',公:'g',告:'g',推:'t',送:'s',敏:'m',感:'g',词:'c',炒:'c',股:'g',后:'h',台:'t',彩:'c',票:'p',生:'s',直:'z',播:'b',快:'k',刷:'s',运:'y',营:'y',装:'z',扮:'b',吉:'j',祥:'x',设:'s',置:'z',优:'y',惠:'h',券:'q',奖:'j',励:'l',包:'b',风:'f',控:'k',票:'p',管:'g',开:'k',安:'a',全:'q',权:'q',限:'x',策:'c',略:'l',登:'d',黑:'h',名:'m',灰:'h',池:'c',设:'s',备:'b',账:'z',防:'f',护:'h',流:'l',量:'l',文:'w',件:'j',目:'m',定:'d',位:'w',查:'c',二:'e',维:'w',扫:'s',支:'z',付:'f',高:'g',级:'j',粘:'n',贴:'t',库:'k',箱:'x',档:'d',操:'c',作:'z',回:'h',放:'f',密:'m',钥:'y',隐:'y',脱:'t',敏:'m',志:'z',归:'g',一:'y',键:'j',网:'w',站:'z',异:'y',常:'c',接:'j',口:'k',监:'j',错:'c',误:'w',日:'r',任:'r',务:'w',列:'l',点:'d',版:'b',本:'b',协:'x',议:'y',系:'x',统:'t',备:'b',份:'f',储:'c',大:'d',模:'m',型:'x',家:'j',邮:'y',角:'j',色:'s',我:'w',通:'t',知:'z',配:'p',比:'b',健:'j',康:'k',探:'t',针:'z',化:'h',编:'b',排:'p',银:'y',行:'h'};
  function initials(label) {
    return String(label || '').split('').map(function (ch) {
      if (/[a-zA-Z0-9]/.test(ch)) return ch.toLowerCase();
      return PINYIN[ch] || '';
    }).join('');
  }
  var GROUPS = [
    ['概览', ['dashboard','perfadm','retention','churn']],
    ['用户与内容', ['users','segments','channels','ucenter','msgprivate','msggroup','groups','checkins','favorites','moments','comments','verify','feedbacks','reports','review','tickets','reviewtickets','modrules','schedpub','heatctl','dmspam','topics','certify','invites','words','hot']],
    ['钱包交易', ['accounts','orphan1272tab','ledger','assets','giftloan','qrpay','loanRisk','couponCenter']],
    ['玩法运营', ['stockadm','lottery','lifeadm','liveadm','kuaishuai','activityCenter','dressupadm','mascotadm','stockControl','lotteryAdmin','announce']],
    ['消息通知', ['pushcenter','channelManage']],
    ['安全风控', ['security','perms','adminrisk','blacklist','devices','secadm','secguard','secxss','secddos','secleak','locadm','seccheck','soc','sec1281tab','guard1280tab','power','pastelogs','filesarch','riskOps','ipRisk','keyManage','privacyMask','logArchive','logs']],
    ['系统备份', ['compute1284tab','oneclick','exceptions','apimon','clienterrors','taskqueue','siteset','appversions','system','backupadm','emailadm','admins','rbac','myperms','account','configDiff','healthProbe','autoRules']],
    ['AI 实验', ['adminai','aimodel','aibutler']]
  ];
  function lsGet(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function init() {
    var nav = document.getElementById('sideNav'); if (!nav || nav.dataset.nav1251) return;
    nav.dataset.nav1251 = '1';
    var btns = Array.prototype.slice.call(nav.querySelectorAll('button[data-tab]'));
    if (!btns.length) return;
    var byTab = {}; btns.forEach(function (b) { byTab[b.dataset.tab] = b; b.dataset.label1251 = (b.textContent || '').trim(); });
    /* 搜索框 */
    /* v1.23.23 原分组标题(智能/概览/用户/内容/运营/安全/系统)在按钮移入新分组后
       变成空组标题,全部隐藏;功能一个不少,按下方分组+常用置顶重新排好。 */
    nav.querySelectorAll(':scope > .side-h').forEach(function (h) { h.style.display = 'none'; h.dataset.empty1253 = '1'; });
    var COMMON = ['dashboard','users','accounts','giftloan','stockadm','lottery','appversions','siteset','backupadm','security','exceptions','announce','pushcenter']; /* fix1297 贷款利率进常用显眼处 */
    var wrap = document.createElement('div'); wrap.className = 'adm-nav1251';
    wrap.innerHTML = '<input id="admNavSearch" placeholder="搜索功能（中文/拼音，如 yhk）" autocomplete="off">'
      + '<div class="adm-nav1251-sec" id="admNavCommonSec"><div class="side-h">常用</div><div id="admNavCommon"></div></div>'
      + '<div class="adm-nav1251-sec" id="admNavFavSec"><div class="side-h">收藏</div><div id="admNavFav"></div></div>'
      + '<div class="adm-nav1251-sec" id="admNavRecentSec"><div class="side-h">最近使用</div><div id="admNavRecent"></div></div>';
    var h2 = nav.querySelector('h2');
    if (h2 && h2.nextSibling) nav.insertBefore(wrap, h2.nextSibling); else nav.insertBefore(wrap, nav.firstChild);
    var style = document.createElement('style');
    style.textContent = '#admNavSearch{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--line,#e8e8ed);border-radius:9px;margin:6px 0;background:var(--card,#fff);color:inherit}'
      + '.adm-nav1251-clone{display:flex;align-items:center;gap:6px;width:100%;text-align:left}'
      + '.adm-nav1251-star{margin-left:auto;opacity:.45;cursor:pointer;padding:2px 4px}.adm-nav1251-star.on{opacity:1;color:#f5a623}'
      + '.adm-group1251-h{cursor:pointer;user-select:none}.adm-group1251-h:after{content:" ▾";opacity:.5}'
      + '.adm-group1251.closed .adm-group1251-h:after{content:" ▸"}.adm-group1251.closed>button{display:none}';
    document.head.appendChild(style);
    /* 收藏星标 + 最近使用 */
    function favs() { return lsGet('xc_admin_favs1251', []); }
    function recents() { return lsGet('xc_admin_recent1251', []); }
    function renderClones(elId, tabs) {
      var el = document.getElementById(elId); if (!el) return; el.innerHTML = '';
      tabs.filter(function (t) { return byTab[t]; }).slice(0, 10).forEach(function (t) {
        var c = document.createElement('button'); c.className = 'adm-nav1251-clone'; c.dataset.tabClone = t;
        c.textContent = byTab[t].dataset.label1251;
        c.onclick = function () { if (typeof window.switchTab === 'function') window.switchTab(t); };
        el.appendChild(c);
      });
      var sec = el.closest('.adm-nav1251-sec'); if (sec) sec.style.display = el.children.length ? '' : 'none';
    }
    function renderFavRecent() { renderClones('admNavCommon', COMMON); renderClones('admNavFav', favs()); renderClones('admNavRecent', recents()); }
    btns.forEach(function (b) {
      var star = document.createElement('span'); star.className = 'adm-nav1251-star' + (favs().includes(b.dataset.tab) ? ' on' : '');
      star.textContent = '★'; star.title = '收藏';
      star.onclick = function (e) {
        e.stopPropagation();
        var f = favs(), i = f.indexOf(b.dataset.tab);
        if (i >= 0) f.splice(i, 1); else f.unshift(b.dataset.tab);
        lsSet('xc_admin_favs1251', f.slice(0, 8)); star.classList.toggle('on', i < 0); renderFavRecent();
      };
      b.appendChild(star);
      b.addEventListener('click', function () {
        var r = recents().filter(function (t) { return t !== b.dataset.tab; });
        r.unshift(b.dataset.tab); lsSet('xc_admin_recent1251', r.slice(0, 5)); renderFavRecent();
      });
    });
    renderFavRecent();
    /* 8类分组折叠：把既有按钮移入分组容器（未归类留原位） */
    var grouped = {};
    GROUPS.forEach(function (g) {
      var box = document.createElement('div'); box.className = 'adm-group1251'; box.dataset.group = g[0];
      var head = document.createElement('div'); head.className = 'side-h adm-group1251-h'; head.textContent = g[0];
      head.onclick = function () { box.classList.toggle('closed'); };
      box.appendChild(head);
      g[1].forEach(function (t) { if (byTab[t]) { box.appendChild(byTab[t]); grouped[t] = 1; } });
      nav.appendChild(box);
    });
    /* v1.23.23 动态注入页签(象棋/税务/圣诞/开源等20+)收进分组,不再散落成"系统组十几个";
       无可见按钮的组整组隐藏,绝不出现空组。 */
    var DYN_GROUP = { faceadm:'安全风控', stock27:'玩法运营', lottery1183:'玩法运营' };
    function groupBox(name) {
      var box = nav.querySelector('.adm-group1251[data-group="' + name + '"]');
      if (!box) {
        box = document.createElement('div'); box.className = 'adm-group1251'; box.dataset.group = name;
        var head = document.createElement('div'); head.className = 'side-h adm-group1251-h'; head.textContent = name;
        head.onclick = function () { box.classList.toggle('closed'); };
        box.appendChild(head); nav.appendChild(box);
      }
      return box;
    }
    function adoptDynamic() {
      var moved = false;
      nav.querySelectorAll(':scope > button[data-tab]').forEach(function (b) {
        var label = (b.textContent || '').replace('★', '').trim();
        var g = DYN_GROUP[b.dataset.tab] || (/人脸|安全|病毒|权限|风控|黑名单/.test(label) ? '安全风控'
          : /股票|彩票|象棋|圣诞|活动|竞速|理财|加密|外汇|股权|拍卖|战争|通胀/.test(label) ? '玩法运营'
          : /用户|相册|消息|内容|审核/.test(label) ? '用户与内容'
          : /AI|智能|开源|工坊/.test(label) ? 'AI 实验' : '系统备份');
        if (!b.dataset.label1251) b.dataset.label1251 = label;
        groupBox(g).appendChild(b); byTab[b.dataset.tab] = b; moved = true;
      });
      nav.querySelectorAll('.adm-group1251').forEach(function (box) {
        var any = Array.prototype.some.call(box.querySelectorAll('button[data-tab]'), function (b) { return b.style.display !== 'none'; });
        box.style.display = any ? '' : 'none';
      });
      if (moved) renderFavRecent();
      return moved;
    }
    adoptDynamic();
    var adoptTimer = 0;
    new MutationObserver(function () {
      clearTimeout(adoptTimer); adoptTimer = setTimeout(adoptDynamic, 300);
    }).observe(nav, { childList: true });
    window.__xcAdminTabs1253 = function () {
      return Array.prototype.slice.call(nav.querySelectorAll('button[data-tab]')).map(function (b) {
        var box = b.closest('.adm-group1251');
        return { tab: b.dataset.tab, label: (b.dataset.label1251 || b.textContent || '').replace('★', '').trim(), group: box ? box.dataset.group : '' };
      });
    };
    /* 搜索过滤：中文子串 + 拼音首字母子串 + tab id */
    var input = document.getElementById('admNavSearch');
    input.addEventListener('input', function () {
      var q = input.value.trim().toLowerCase();
      adoptDynamic();
      Array.prototype.slice.call(nav.querySelectorAll('button[data-tab]')).forEach(function (b) {
        var label = b.dataset.label1251 || '';
        var hit = !q || label.toLowerCase().includes(q) || initials(label).includes(q) || b.dataset.tab.toLowerCase().includes(q);
        b.style.display = hit ? '' : 'none';
      });
      nav.querySelectorAll('.adm-group1251').forEach(function (box) {
        if (q) box.classList.remove('closed');
        var any = Array.prototype.some.call(box.querySelectorAll('button[data-tab]'), function (b) { return b.style.display !== 'none'; });
        box.style.display = any ? '' : 'none';
      });
    });
    window.__xcAdminNavSearch = function (q) { input.value = q; input.dispatchEvent(new Event('input')); };
    window.__xcAdminNavInitials = initials;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  /* 动态注入页签后补跑 */
  setTimeout(init, 1500);
})();
