/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.48 安全大屏：深蓝 HUD 双视图（用户端安全展示 / 后台风控大屏）
   电脑三栏、手机单列；数据全部走真实接口，无演示假数据。 */
(function () {
  'use strict';
  if (window.__sec1281) return; window.__sec1281 = 1;
  var isAdmin = location.pathname.indexOf('/admin') === 0;
  var view = isAdmin ? 'back' : 'front';
  var userData = null, adminData = null, auditRows = null;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmtT = function (t) { if (!t) return '—'; var d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  function toast1281(t) { try { if (window.toast) return toast(t); } catch (e) {} }
  async function confirm1281(msg) { if (isAdmin && window.aConfirm) return aConfirm(msg); return shieldConfirmText(msg); }
  function apiUser(path, opts) {
    if (typeof window.api === 'function') return window.api(path, opts || {});
    return Promise.reject(new Error('请先登录'));
  }
  function apiAdmin(path, opts) {
    if (typeof window.afetch === 'function') return window.afetch(path, opts || {});
    return Promise.reject(new Error('请先登录后台'));
  }
  var css = document.createElement('style');
  css.textContent = [
    '.xc1281{position:fixed;inset:0;z-index:199800;overflow:auto;color:#e6f3ff;background:radial-gradient(1100px 600px at 50% -10%,#0d2c4a 0,#071a2e 45%,#050e1a 100%);font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
    '.xc1281 *{box-sizing:border-box}.xc1281-top{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:14px 18px;background:rgba(5,14,26,.88);backdrop-filter:blur(10px);border-bottom:1px solid rgba(56,189,248,.35)}',
    '.xc1281-title{font-size:20px;font-weight:800;letter-spacing:.06em}.xc1281-title small{display:block;font-size:12px;color:#8fb8d8;font-weight:500;letter-spacing:0;margin-top:2px}',
    '.xc1281-switch{display:flex;gap:6px;background:rgba(13,35,56,.9);border:1px solid rgba(56,189,248,.4);border-radius:999px;padding:4px}',
    '.xc1281-switch button{border:0;border-radius:999px;padding:9px 18px;background:transparent;color:#9fc7e8;font-size:15px;font-weight:700;cursor:pointer}',
    '.xc1281-switch button.on{background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;box-shadow:0 0 18px rgba(56,189,248,.55)}',
    '.xc1281-btn{border:1px solid rgba(56,189,248,.5);background:rgba(14,60,100,.55);color:#dff2ff;border-radius:10px;padding:9px 14px;font-size:14px;font-weight:600;cursor:pointer}',
    '.xc1281-btn:hover{background:rgba(14,90,140,.7)}.xc1281-btn.danger{border-color:rgba(248,113,113,.6);color:#fecaca}.xc1281-btn:disabled{opacity:.45;cursor:default}',
    '.xc1281-grid{display:grid;grid-template-columns:288px minmax(0,1fr) 344px;gap:14px;padding:14px;max-width:1680px;margin:0 auto}',
    '@media(max-width:1180px){.xc1281-grid{grid-template-columns:260px minmax(0,1fr)}.xc1281-col-r{grid-column:1/-1}}',
    '@media(max-width:760px){.xc1281-grid{grid-template-columns:minmax(0,1fr);padding:10px}.xc1281-title{font-size:17px}.xc1281-switch button{padding:8px 12px;font-size:14px}}',
    '.xc1281-card{background:linear-gradient(160deg,rgba(16,48,80,.72),rgba(8,26,46,.78));border:1px solid rgba(56,189,248,.38);border-radius:14px;padding:15px;margin-bottom:14px;box-shadow:0 0 0 1px rgba(34,211,238,.06),0 10px 30px rgba(0,0,0,.35)}',
    '.xc1281-card h3{margin:0 0 12px;font-size:15px;color:#7dd3fc;letter-spacing:.08em}',
    '.xc1281-num{font-size:34px;font-weight:800;color:#fff;line-height:1.1}.xc1281-sub{color:#8fb8d8;font-size:13px;line-height:1.65}',
    '.xc1281-metrics{display:grid;grid-template-columns:1fr 1fr;gap:10px}.xc1281-metric{background:rgba(5,20,38,.55);border:1px solid rgba(56,189,248,.22);border-radius:12px;padding:12px}',
    '.xc1281-metric b{display:block;font-size:26px;color:#fff}.xc1281-metric span{font-size:12px;color:#8fb8d8}',
    '.xc1281-row{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:9px 0;border-bottom:1px dashed rgba(125,211,252,.18);font-size:14px}',
    '.xc1281-row:last-child{border-bottom:0}.xc1281-ok{color:#4ade80}.xc1281-warn{color:#fbbf24}.xc1281-high{color:#f87171}',
    '.xc1281-list{max-height:460px;overflow:auto}.xc1281-item{padding:10px 12px;margin:8px 0;border-radius:10px;background:rgba(5,20,38,.5);border-left:4px solid #38bdf8;font-size:13px;line-height:1.6}',
    '.xc1281-item.warn{border-left-color:#f59e0b}.xc1281-item.high{border-left-color:#ef4444}.xc1281-item.ok{border-left-color:#22c55e}',
    '.xc1281-item .acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}.xc1281-item .acts button{border:1px solid rgba(56,189,248,.45);background:rgba(14,60,100,.5);color:#dff2ff;border-radius:8px;padding:5px 10px;font-size:12px;cursor:pointer}',
    '.xc1281-toggle{position:relative;width:52px;height:30px;flex:none;border-radius:999px;border:1px solid rgba(56,189,248,.5);background:rgba(30,58,95,.8);cursor:pointer}',
    '.xc1281-toggle:after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:#94a3b8;transition:.2s}',
    '.xc1281-toggle.on{background:#0284c7}.xc1281-toggle.on:after{left:25px;background:#fff}',
    '.xc1281-input{width:100%;padding:11px 12px;border-radius:10px;border:1px solid rgba(56,189,248,.4);background:rgba(5,20,38,.7);color:#e6f3ff;font-size:14px}',
    '.xc1281-tabs{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;max-height:420px;overflow:auto}',
    '.xc1281-tabs button{text-align:left;border:1px solid rgba(56,189,248,.3);background:rgba(8,32,56,.65);color:#dff2ff;border-radius:10px;padding:10px;font-size:13px;cursor:pointer}',
    '.xc1281-tabs button:hover{border-color:#38bdf8;background:rgba(14,70,110,.7)}.xc1281-tabs small{display:block;color:#7ea9c9;margin-top:2px}',
    '@keyframes xc1281pulse{0%{opacity:.9;r:5}50%{opacity:.25;r:11}100%{opacity:.9;r:5}}',
    '.xc1281-shield{display:none!important;position:fixed;top:calc(env(safe-area-inset-top,0px) + 54px);right:10px;z-index:199700;width:40px;height:40px;border-radius:50%;border:1px solid rgba(56,189,248,.55);background:rgba(7,26,46,.82);color:#7dd3fc;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 16px rgba(0,0,0,.3)}',
    '.xc1281-confirm{position:fixed;inset:0;z-index:199900;background:rgba(2,8,18,.66);display:flex;align-items:center;justify-content:center;padding:20px}',
    '.xc1281-confirm>div{max-width:420px;width:100%;background:linear-gradient(160deg,#0d2c4a,#071a2e);border:1px solid rgba(56,189,248,.55);border-radius:18px;padding:24px;color:#e6f3ff;text-align:center}',
  ].join('\n');
  document.head.appendChild(css);
  var shieldSvg = '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 5-3.2 8.2-7 10-3.8-1.8-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>';

  function ring(score, label) {
    var c = 2 * Math.PI * 52, off = c * (1 - Math.max(0, Math.min(100, score)) / 100);
    var col = score >= 85 ? '#22c55e' : score >= 65 ? '#f59e0b' : '#ef4444';
    return '<div style="text-align:center"><svg width="140" height="140" viewBox="0 0 140 140">'
      + '<circle cx="70" cy="70" r="52" fill="none" stroke="rgba(56,189,248,.18)" stroke-width="11"/>'
      + '<circle cx="70" cy="70" r="52" fill="none" stroke="' + col + '" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + off.toFixed(1) + '" transform="rotate(-90 70 70)"/>'
      + '<text x="70" y="72" text-anchor="middle" fill="#fff" font-size="34" font-weight="800">' + score + '</text>'
      + '<text x="70" y="94" text-anchor="middle" fill="#8fb8d8" font-size="12">' + esc(label) + '</text></svg></div>';
  }
  function lineChart(trend) {
    var W = 640, H = 190, pad = 34;
    var max = 1;
    trend.forEach(function (d) { max = Math.max(max, d.risk, d.captcha_fail, d.honey, d.alerts); });
    function pts(key) {
      return trend.map(function (d, i) {
        var x = pad + i * (W - pad * 2) / Math.max(1, trend.length - 1);
        var y = H - 30 - (d[key] / max) * (H - 60);
        return x.toFixed(1) + ',' + y.toFixed(1);
      }).join(' ');
    }
    var labels = trend.map(function (d, i) {
      var x = pad + i * (W - pad * 2) / Math.max(1, trend.length - 1);
      return '<text x="' + x + '" y="' + (H - 8) + '" text-anchor="middle" fill="#7ea9c9" font-size="11">' + esc(d.day) + '</text>';
    }).join('');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto">'
      + [0.25, 0.5, 0.75, 1].map(function (f) { var y = H - 30 - f * (H - 60); return '<line x1="' + pad + '" y1="' + y + '" x2="' + (W - pad) + '" y2="' + y + '" stroke="rgba(56,189,248,.14)"/>'; }).join('')
      + '<polyline fill="none" stroke="#f87171" stroke-width="2.5" points="' + pts('risk') + '"/>'
      + '<polyline fill="none" stroke="#fbbf24" stroke-width="2.5" points="' + pts('captcha_fail') + '"/>'
      + '<polyline fill="none" stroke="#38bdf8" stroke-width="2.5" points="' + pts('honey') + '"/>'
      + '<polyline fill="none" stroke="#4ade80" stroke-width="2.5" points="' + pts('alerts') + '"/>'
      + labels + '</svg>'
      + '<div class="xc1281-sub"><span class="xc1281-high">— 风险登录</span>　<span class="xc1281-warn">— 滑块失败</span>　<span style="color:#38bdf8">— 蜜罐扫描</span>　<span class="xc1281-ok">— 安全告警</span>（近7日真实计数）</div>';
  }
  function mapSvg(points) {
    var col = { ok: '#22c55e', warn: '#f59e0b', high: '#ef4444' };
    var dots = (points || []).map(function (p, i) {
      var x = p.x * 6.4, y = p.y * 3.9;
      return '<g><circle cx="' + x + '" cy="' + y + '" r="11" fill="' + col[p.level] + '" opacity=".18"><animate attributeName="r" values="7;15;7" dur="2.2s" begin="' + (i % 7) * 0.3 + 's" repeatCount="indefinite"/></circle>'
        + '<circle cx="' + x + '" cy="' + y + '" r="4.5" fill="' + col[p.level] + '"><title>' + esc(p.label) + (p.ip ? ' ' + esc(p.ip) : '') + '</title></circle></g>';
    }).join('');
    return '<svg viewBox="0 0 640 390" style="width:100%;height:auto;background:radial-gradient(420px 240px at 55% 45%,rgba(14,90,140,.35),rgba(4,16,30,.2));border-radius:12px">'
      + '<path d="M120 120 L210 70 L330 55 L450 75 L540 120 L565 190 L520 250 L455 330 L390 355 L330 310 L250 330 L185 280 L120 235 L95 170 Z" fill="rgba(14,70,110,.28)" stroke="rgba(56,189,248,.65)" stroke-width="1.6"/>'
      + '<path d="M180 300 L250 330 L330 310 L390 355 L455 330" fill="none" stroke="rgba(56,189,248,.3)"/>'
      + [100, 180, 260].map(function (y) { return '<line x1="70" y1="' + y + '" x2="580" y2="' + y + '" stroke="rgba(56,189,248,.1)"/>'; }).join('')
      + dots + '</svg>'
      + '<div class="xc1281-sub"><span class="xc1281-ok">● 正常</span>　<span class="xc1281-warn">● 预警</span>　<span class="xc1281-high">● 高危</span>　点位可悬停看详情</div>';
  }

  function shell(bodyHtml) {
    return '<div class="xc1281-top"><div class="xc1281-title">小聊安全大屏<small>传输加密 · 风控监测 · 多层防护持续运行</small></div>'
      + '<div class="xc1281-switch"><button data-view="front" class="' + (view === 'front' ? 'on' : '') + '">用户端 · 安全展示</button>'
      + '<button data-view="back" class="' + (view === 'back' ? 'on' : '') + '">后台 · 风控大屏</button></div>'
      + '<div style="display:flex;gap:8px"><button class="xc1281-btn" id="xc1281Refresh">刷新真实数据</button>'
      + '<button class="xc1281-btn" id="xc1281Close">关闭</button></div></div>' + bodyHtml;
  }
  function frontHtml(d) {
    if (!d) return '<div class="xc1281-grid"><div class="xc1281-card">正在读取你的真实安全数据…</div></div>';
    var p = d.prefs || {};
    var left = '<div><div class="xc1281-card"><h3>账号安全评分</h3>' + ring(d.score, d.level)
      + '<div class="xc1281-sub" style="text-align:center">' + esc(d.user.username || '') + '（' + esc(d.user.account || '') + '）<br>' + esc(d.risk_state) + '</div>'
      + d.factors.map(function (f) { return '<div class="xc1281-row"><span>' + esc(f.label) + '</span><b class="' + (f.ok ? 'xc1281-ok' : 'xc1281-warn') + '">' + (f.ok ? '已开启' : f.points + ' 分') + '</b></div>'; }).join('')
      + '</div><div class="xc1281-card"><h3>今日概况</h3><div class="xc1281-metrics">'
      + '<div class="xc1281-metric"><b>' + d.today_logins + '</b><span>今日登录次数</span></div>'
      + '<div class="xc1281-metric"><b>' + (d.devices || []).length + '</b><span>近期登录设备</span></div>'
      + '<div class="xc1281-metric"><b>' + (d.records || []).length + '</b><span>安全记录</span></div>'
      + '<div class="xc1281-metric"><b>' + (d.appeals || []).filter(function (a) { return a.status === 'pending'; }).length + '</b><span>待处理申诉</span></div>'
      + '</div></div></div>';
    var mid = '<div><div class="xc1281-card"><h3>在线与登录设备</h3>'
      + ((d.devices || []).length ? d.devices.map(function (x) {
          return '<div class="xc1281-row"><span>' + esc(x.ip) + (x.current ? ' <b class="xc1281-ok">本机</b>' : '') + '<br><span class="xc1281-sub">' + esc(x.ua) + '</span></span><span class="xc1281-sub">' + fmtT(x.last_at) + '<br>登录 ' + x.times + ' 次</span></div>';
        }).join('') : '<div class="xc1281-sub">暂无登录记录</div>')
      + '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"><button class="xc1281-btn danger" id="xc1281Kick">踢掉其他设备下线</button>'
      + '<button class="xc1281-btn" id="xc1281Export">导出我的数据</button></div>'
      + '<div class="xc1281-sub" style="margin-top:8px">踢下线会让其他设备登录失效，本机保留登录。</div></div>'
      + '<div class="xc1281-card"><h3>隐私权限</h3>'
      + '<div class="xc1281-row"><span>人脸识别<br><span class="xc1281-sub">用于登录/支付核验，模板加密存储，删除时主备一起删。' + (p.face_enrolled ? '已录入。' : '尚未录入，开启后需先录入。') + '</span></span><button class="xc1281-toggle' + (p.face_enabled ? ' on' : '') + '" data-pref="face_enabled" aria-label="人脸开关"></button></div>'
      + '<div class="xc1281-row"><span>安全定位<br><span class="xc1281-sub">用于异常登录核对与定位记录，关闭后停止安全定位上报。</span></span><button class="xc1281-toggle' + (p.location_enabled ? ' on' : '') + '" data-pref="location_enabled" aria-label="定位开关"></button></div>'
      + '<div class="xc1281-row"><span>敏感操作盾牌提示<br><span class="xc1281-sub">转账、买股票、改密码、提交人脸前先提示链路加密与记录存证。</span></span><button class="xc1281-toggle' + (p.shield_prompt ? ' on' : '') + '" data-pref="shield_prompt" aria-label="盾牌提示开关"></button></div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">'
      + (d.delete_request
        ? '<button class="xc1281-btn" id="xc1281DelCancel">撤销注销申请（冷静期至 ' + fmtT(d.delete_request.execute_at) + '）</button>'
        : '<button class="xc1281-btn danger" id="xc1281DelReq">申请注销账号（7天冷静期）</button>')
      + '</div></div>'
      + '<div class="xc1281-card"><h3>平台安全能力</h3>'
      + d.capabilities.map(function (c) { return '<div class="xc1281-item ok">' + esc(c) + '</div>'; }).join('')
      + '</div></div>';
    var right = '<div class="xc1281-col-r"><div class="xc1281-card"><h3>安全记录（登录 / 资金 / 人脸 / 告警）</h3><div class="xc1281-list">'
      + ((d.records || []).length ? d.records.map(function (r, i) {
          return '<div class="xc1281-item' + (r.kind === 'alert' ? ' warn' : '') + '"><b>' + esc(r.title) + '</b> <span class="xc1281-sub">' + fmtT(r.created_at) + '</span><br>' + esc(r.detail)
            + '<div class="acts"><button data-appeal="' + i + '">不是本人操作，申诉</button></div></div>';
        }).join('') : '<div class="xc1281-sub">暂无记录</div>')
      + '</div></div>'
      + ((d.appeals || []).length ? '<div class="xc1281-card"><h3>我的申诉</h3>' + d.appeals.map(function (a) {
          return '<div class="xc1281-row"><span>' + esc(a.reason) + '<br><span class="xc1281-sub">' + fmtT(a.created_at) + '</span></span><b class="' + (a.status === 'pending' ? 'xc1281-warn' : 'xc1281-ok') + '">' + (a.status === 'pending' ? '待处理' : '已处理') + '</b></div>';
        }).join('') + '</div>' : '')
      + '</div>';
    return '<div class="xc1281-grid">' + left + mid + right + '</div>';
  }
  function backHtml(d) {
    if (!isAdmin) {
      return '<div class="xc1281-grid"><div class="xc1281-card"><h3>后台风控大屏</h3><div class="xc1281-sub">后台数据需要管理员登录后查看，用户端不下发后台风控数据。</div>'
        + '<div style="margin-top:14px"><button class="xc1281-btn" onclick="location.href=\'/admin/\'">打开后台登录</button></div></div></div>';
    }
    if (!d) return '<div class="xc1281-grid"><div class="xc1281-card">正在读取后台真实风控数据…</div></div>';
    var m = d.metrics, k = d.keys;
    var left = '<div><div class="xc1281-card"><h3>风控健康度</h3>' + ring(d.health, '健康度')
      + '<div class="xc1281-metrics">'
      + '<div class="xc1281-metric"><b>' + m.intercepted_today + '</b><span>今日拦截/告警</span></div>'
      + '<div class="xc1281-metric"><b>' + m.risk_logins_today + '</b><span>今日风险登录</span></div>'
      + '<div class="xc1281-metric"><b>' + m.captcha_ok_today + ' / ' + m.captcha_fail_today + '</b><span>滑块通过 / 失败</span></div>'
      + '<div class="xc1281-metric"><b>' + m.pending_alerts + '</b><span>待审告警/举报/申诉</span></div>'
      + '<div class="xc1281-metric"><b>' + m.banned_ips + '</b><span>封禁 IP（关联设备 ' + m.banned_devices + '）</span></div>'
      + '<div class="xc1281-metric"><b>' + m.abnormal_today + '</b><span>今日异常请求</span></div>'
      + '<div class="xc1281-metric"><b>' + m.logins_today + '</b><span>今日登录</span></div>'
      + '<div class="xc1281-metric"><b>' + m.users_total + '</b><span>注册用户</span></div>'
      + '</div></div>'
      + '<div class="xc1281-card"><h3>证书与密钥</h3>'
      + '<div class="xc1281-row"><span>TLS 证书</span><b>' + esc(k.tls.status) + (k.tls.days_left != null ? ' · 剩 ' + k.tls.days_left + ' 天' : '') + '</b></div>'
      + '<div class="xc1281-row"><span>后台双因子 TOTP</span><b class="' + (k.totp_enabled ? 'xc1281-ok' : 'xc1281-high') + '">' + (k.totp_enabled ? '已开启' : '未开启') + '</b></div>'
      + '<div class="xc1281-row"><span>后台强制滑块</span><b class="' + (k.slide_admin_force ? 'xc1281-ok' : 'xc1281-warn') + '">' + (k.slide_admin_force ? '已开启' : '已关闭') + '</b></div>'
      + '<div class="xc1281-row"><span>密码哈希 / 加密密钥</span><b>' + esc(k.password_algo) + ' / ' + esc(k.enc_kid) + '</b></div>'
      + '<div class="xc1281-row"><span>设备签名密钥</span><b>第 ' + k.key_epoch + ' 代</b></div>'
      + '<div class="xc1281-row"><span>JWT 密钥强度</span><b class="' + (k.jwt_configured ? 'xc1281-ok' : 'xc1281-high') + '">' + (k.jwt_configured ? '达标' : '不足') + '</b></div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"><button class="xc1281-btn" id="xc1281Selfcheck">一键安全自检</button>'
      + '<button class="xc1281-btn danger" id="xc1281Rotate">轮换设备签名密钥</button></div>'
      + (d.selfcheck ? '<div style="margin-top:12px"><b>最近自检 ' + d.selfcheck.score + ' 分</b> <span class="xc1281-sub">' + fmtT(d.selfcheck.created_at) + '</span>'
        + d.selfcheck.findings.map(function (f) { return '<div class="xc1281-item ' + f.level + '"><b>' + esc(f.title) + '</b><br>' + esc(f.detail) + (f.fix ? '<br><span class="xc1281-warn">处理：' + esc(f.fix) + '</span>' : '') + '</div>'; }).join('') + '</div>' : '<div class="xc1281-sub" style="margin-top:10px">尚未自检，点上方按钮立即检查弱配置、测试账号、审计链与数据库完整性。</div>')
      + '</div></div>';
    var mid = '<div><div class="xc1281-card"><h3>风险点位图（近7日）</h3>' + mapSvg(d.points)
      + '<div class="xc1281-sub" style="margin-top:8px">' + esc(d.geo_note) + '</div></div>'
      + '<div class="xc1281-card"><h3>风险流量趋势</h3>' + lineChart(d.trend) + '</div>'
      + '<div class="xc1281-card"><h3>后台全部功能（点击直达）</h3>'
      + '<input class="xc1281-input" id="xc1281TabSearch" placeholder="搜索后台功能，如 用户 / 钱包 / 贷款 / 圣诞树">'
      + '<div class="xc1281-sub" id="xc1281TabCount" style="margin:8px 0"></div><div class="xc1281-tabs" id="xc1281Tabs"></div></div></div>';
    var right = '<div class="xc1281-col-r"><div class="xc1281-card"><h3>实时告警队列（可直接处置）</h3><div class="xc1281-list">'
      + (d.queue.length ? d.queue.map(function (q, i) {
          return '<div class="xc1281-item ' + q.level + '"><b>' + esc(q.title) + '</b> <span class="xc1281-sub">' + fmtT(q.created_at) + '</span><br>' + esc(q.detail)
            + (q.ip ? '<br><span class="xc1281-sub">IP ' + esc(q.ip) + '</span>' : '')
            + '<div class="acts">'
            + (q.source === 'alert' ? '<button data-act="handle_alert" data-i="' + i + '">标记已处理</button>' : '')
            + (q.source === 'report' ? '<button data-act="handle_report" data-i="' + i + '">处理举报</button>' : '')
            + (q.source === 'appeal' ? '<button data-act="handle_appeal" data-i="' + i + '">处理申诉</button>' : '')
            + (q.ip ? '<button data-act="force_captcha" data-i="' + i + '">强制人机验证</button><button data-act="ban_ip" data-i="' + i + '">封禁 IP</button><button data-act="allow_ip" data-i="' + i + '">加白名单</button>' : '')
            + '</div></div>';
        }).join('') : '<div class="xc1281-sub">暂无待处理告警</div>')
      + '</div></div>'
      + '<div class="xc1281-card"><h3>不可篡改审计日志</h3>'
      + '<div style="display:flex;gap:8px"><input class="xc1281-input" id="xc1281AuditQ" placeholder="搜操作人 / 动作 / 对象">'
      + '<button class="xc1281-btn" id="xc1281AuditSearch" style="flex:none">搜索</button>'
      + '<button class="xc1281-btn" id="xc1281AuditCsv" style="flex:none">导出 CSV</button></div>'
      + '<div class="xc1281-sub" style="margin:8px 0">只追加触发器 + 哈希链，后台不可删除。累计 ' + m.audit_total + ' 条。</div>'
      + '<div class="xc1281-list" id="xc1281AuditList"><div class="xc1281-sub">点搜索加载最近审计记录</div></div></div></div>';
    return '<div class="xc1281-grid">' + left + mid + right + '</div>';
  }

  var root = null;
  function render() {
    if (!root) return;
    root.innerHTML = shell(view === 'front' ? frontHtml(isAdmin && adminData ? adminData.self_user : userData) : backHtml(adminData));
    bind();
  }
  async function load() {
    try {
      if (isAdmin) { adminData = await apiAdmin('/admin/api/sec1281/overview'); }
      else if (view === 'front') { var r = await apiUser('/api/sec1281/overview'); userData = r.data || r; }
    } catch (e) { toast1281(e.message || '读取安全数据失败'); }
    render();
  }
  function open(v) {
    if (!isAdmin) { var sh=document.getElementById('xc1281Shield'); if(sh)sh.remove(); if(root)root.style.display='none'; return; }
    if (v) view = v;
    if (!root) { root = document.createElement('div'); root.className = 'xc1281'; root.id = 'xc1281Root'; document.body.appendChild(root); }
    root.style.display = '';
    render(); load();
  }
  function close() { if (root) root.style.display = 'none'; }
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */

  function renderTabs(filter) {
    var box = document.getElementById('xc1281Tabs'); if (!box) return;
    var tabs = [];
    try { if (window.__xcAdminTabs1253) tabs = window.__xcAdminTabs1253(); } catch (e) {}
    if (!tabs.length) {
      tabs = Array.prototype.slice.call(document.querySelectorAll('button[data-tab]')).map(function (b) {
        return { tab: b.dataset.tab, label: (b.textContent || '').trim(), group: '' };
      });
    }
    var seen = {}, uniq = [];
    tabs.forEach(function (t) { if (t.tab && !seen[t.tab]) { seen[t.tab] = 1; uniq.push(t); } });
    var q = String(filter || '').trim().toLowerCase();
    var list = uniq.filter(function (t) { return !q || (t.label + ' ' + t.tab + ' ' + t.group).toLowerCase().indexOf(q) >= 0; });
    var cntEl = document.getElementById('xc1281TabCount');
    if (cntEl) cntEl.textContent = '共 ' + uniq.length + ' 个后台功能' + (q ? '，匹配 ' + list.length + ' 个' : '，全部可点击直达原页签');
    box.innerHTML = list.map(function (t) {
      return '<button data-tabgo="' + esc(t.tab) + '">' + esc(t.label || t.tab) + (t.group ? '<small>' + esc(t.group) + '</small>' : '') + '</button>';
    }).join('') || '<div class="xc1281-sub">没有匹配的功能</div>';
    box.querySelectorAll('[data-tabgo]').forEach(function (b) {
      b.onclick = function () {
        var target = document.querySelector('button[data-tab="' + b.dataset.tabgo + '"]');
        close();
        if (target) { target.click(); target.scrollIntoView({ block: 'center' }); }
        else toast1281('该功能页签尚未加载，请刷新后台后重试');
      };
    });
  }
  function bind() {
    root.querySelectorAll('[data-view]').forEach(function (b) {
      b.onclick = function () { view = b.dataset.view; render(); load(); };
    });
    var c = document.getElementById('xc1281Close'); if (c) c.onclick = close;
    var rf = document.getElementById('xc1281Refresh'); if (rf) rf.onclick = load;
    root.querySelectorAll('[data-pref]').forEach(function (b) {
      b.onclick = async function () {
        var key = b.dataset.pref, on = !b.classList.contains('on');
        try {
          if (isAdmin) { toast1281('用户端预览：请在用户端修改自己的隐私开关'); return; }
          var body = {}; body[key] = on;
          var r = await apiUser('/api/sec1281/prefs', { method: 'POST', body: body });
          if(key==='shield_prompt'){try{on?localStorage.removeItem('xc1281_shield_off'):localStorage.setItem('xc1281_shield_off','1');}catch(e){}} toast1281(r.msg || '已保存'); load();
        } catch (e) { toast1281(e.message); }
      };
    });
    var kick = document.getElementById('xc1281Kick');
    if (kick) kick.onclick = async function () {
      if (!await confirm1281('确定踢掉其他设备下线？本机保留登录。')) return;
      try {
        var r = await apiUser('/api/sec1281/kick-others', { method: 'POST', body: {} });
        if (r.token) localStorage.setItem('xc_token', r.token);
        if (r.refreshToken) localStorage.setItem('xc_refresh', r.refreshToken);
        toast1281(r.msg || '已下线其他设备');
        setTimeout(function () { location.reload(); }, 700);
      } catch (e) { toast1281(e.message); }
    };
    var exp = document.getElementById('xc1281Export');
    if (exp) exp.onclick = async function () {
      try {
        var tk = localStorage.getItem('xc_token') || '';
        var r = await fetch('/api/auth/export', { headers: tk ? { Authorization: 'Bearer ' + tk } : {}, credentials: 'include' });
        if (!r.ok) throw new Error('导出失败，请重新登录后重试');
        var blob = await r.blob();
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'xiaochat-my-data.json'; a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
        toast1281('数据导出已开始下载');
      } catch (e) { toast1281(e.message); }
    };
    var delReq = document.getElementById('xc1281DelReq');
    if (delReq) delReq.onclick = async function () {
      if (!await confirm1281('申请注销后进入 7 天冷静期，期间可撤销。确定申请？')) return;
      try { var r = await apiUser('/api/guard1280/delete-request', { method: 'POST', body: {} }); toast1281(r.msg); load(); }
      catch (e) { toast1281(e.message); }
    };
    var delCancel = document.getElementById('xc1281DelCancel');
    if (delCancel) delCancel.onclick = async function () {
      try { var r = await apiUser('/api/guard1280/delete-request/cancel', { method: 'POST', body: {} }); toast1281(r.msg); load(); }
      catch (e) { toast1281(e.message); }
    };
    root.querySelectorAll('[data-appeal]').forEach(function (b) {
      b.onclick = async function () {
        var d = isAdmin && adminData ? adminData.self_user : userData;
        var rec = d && d.records[Number(b.dataset.appeal)];
        if (!rec) return;
        if (isAdmin) { toast1281('用户端预览：申诉请在用户端提交'); return; }
        try {
          var r = await apiUser('/api/sec1281/appeal', { method: 'POST', body: { record_kind: rec.kind, record_id: rec.id, reason: '不是本人操作：' + rec.title } });
          toast1281(r.msg); load();
        } catch (e) { toast1281(e.message); }
      };
    });
    root.querySelectorAll('[data-act]').forEach(function (b) {
      b.onclick = async function () {
        var q = adminData && adminData.queue[Number(b.dataset.i)]; if (!q) return;
        var act = b.dataset.act;
        if ((act === 'ban_ip' || act === 'allow_ip') && !await confirm1281('确定对 IP ' + q.ip + ' 执行「' + b.textContent + '」？')) return;
        try {
          var r = await apiAdmin('/admin/api/sec1281/action', { method: 'POST', body: { action: act, id: q.id, ip: q.ip || '', account: q.account || '' } });
          toast1281(r.msg || '已处置'); load();
        } catch (e) { toast1281(e.message); }
      };
    });
    var sc = document.getElementById('xc1281Selfcheck');
    if (sc) sc.onclick = async function () {
      sc.disabled = true; sc.textContent = '自检中…';
      try { var r = await apiAdmin('/admin/api/sec1281/selfcheck', { method: 'POST', body: {} }); toast1281(r.msg); await load(); }
      catch (e) { toast1281(e.message); sc.disabled = false; sc.textContent = '一键安全自检'; }
    };
    var rot = document.getElementById('xc1281Rotate');
    if (rot) rot.onclick = async function () {
      if (!await confirm1281('轮换设备签名密钥后，旧钥签名立即失效。确定轮换？')) return;
      try { var r = await apiAdmin('/admin/api/sec1281/rotate-device-keys', { method: 'POST', body: {} }); toast1281(r.msg); load(); }
      catch (e) { toast1281(e.message); }
    };
    var tabSearch = document.getElementById('xc1281TabSearch');
    if (tabSearch) { renderTabs(''); tabSearch.oninput = function () { renderTabs(tabSearch.value); }; }
    var auditSearch = document.getElementById('xc1281AuditSearch');
    if (auditSearch) auditSearch.onclick = async function () {
      var q = (document.getElementById('xc1281AuditQ') || {}).value || '';
      try {
        auditRows = await apiAdmin('/admin/api/sec1281/audit?q=' + encodeURIComponent(q));
        var box = document.getElementById('xc1281AuditList');
        box.innerHTML = auditRows.length ? auditRows.map(function (r) {
          return '<div class="xc1281-item"><b>' + esc(r.action) + '</b> <span class="xc1281-sub">' + fmtT(r.created_at) + '</span><br>'
            + esc(r.actor) + ' → ' + esc(r.target || '') + '<br><span class="xc1281-sub">IP ' + esc(r.ip || '') + ' · 哈希 ' + esc(String(r.hash || '').slice(0, 12)) + '…</span></div>';
        }).join('') : '<div class="xc1281-sub">没有匹配的审计记录</div>';
      } catch (e) { toast1281(e.message); }
    };
    var auditCsv = document.getElementById('xc1281AuditCsv');
    if (auditCsv) auditCsv.onclick = async function () {
      try {
        var q = (document.getElementById('xc1281AuditQ') || {}).value || '';
        var tk = localStorage.getItem('xc_admin_token') || '';
        var r = await fetch('/admin/api/sec1281/audit?format=csv&q=' + encodeURIComponent(q), { headers: tk ? { Authorization: 'Bearer ' + tk } : {}, credentials: 'include' });
        if (!r.ok) throw new Error('导出失败');
        var blob = await r.blob();
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'xiaochat-audit.csv'; a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
      } catch (e) { toast1281(e.message); }
    };
  }

  /* v1.23.54：前后台零浮钮；蓝盾与安全风控大屏入口只在后台全部功能宫格 */
  function injectEntry() {
    ['xc1281Shield','xc1281AdminBtn'].forEach(function(id){var el=document.getElementById(id);if(el)el.remove();});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectEntry); else injectEntry();
  /* v1.23.59 不再周期扫描 DOM（闪烁节拍器），入口已下线只需清一次 */

  /* 敏感操作盾牌提示：转账/股票买卖/改密码/人脸提交前确认 */
  /* v1.23.59 安全确认根治：①精确匹配路径段，repay-quote 只读报价不再误弹；
     ②已带支付密码的请求不再弹盾牌（PIN 本身就是确认，避免一笔还款弹两次）；
     ③同路径 8 秒内只确认一次 + 并发只开一个框，杜绝连点/重包装叠框。 */
  var SENSITIVE = /^\/api\/(wallet\/(transfer|pay|recharge)|stock[^/]*\/(buy|sell)|trade[^/]*\/(buy|sell|order)|auth\/(change-password|reset)|face\/(enroll|verify|submit)|loan\/(borrow|repay))(\/|$|\?)/;
  var shieldBusy1292 = null, shieldLast1292 = {};
  function shieldConfirmText(msg) { return shieldConfirm(msg); }
  function shieldConfirm(customMsg) {
    return new Promise(function (resolve) {
      var m = document.createElement('div'); m.className = 'xc1281-confirm';
      m.innerHTML = '<div><div style="color:#7dd3fc;display:flex;justify-content:center">' + shieldSvg.replace('21', '44').replace('21', '44') + '</div>'
        +  '<h3 style="margin:12px 0 8px">安全确认</h3><div class="xc1281-sub">' + esc(customMsg || '本次操作链路加密，记录将签名存证。请确认是本人操作。') + '</div>'
        + '<div style="display:flex;gap:10px;margin-top:18px"><button class="xc1281-btn" id="xc1281No" style="flex:1">取消</button>'
        + '<button class="xc1281-btn" id="xc1281Yes" style="flex:1;background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff">确认继续</button></div></div>';
      document.body.appendChild(m);
      m.querySelector('#xc1281Yes').onclick = function () { m.remove(); resolve(true); };
      m.querySelector('#xc1281No').onclick = function () { m.remove(); resolve(false); };
    });
  }
  function wrapApi() {
    if (isAdmin || typeof window.api !== 'function' || window.api.__1281) return;
    var orig = window.api;
    var wrapped = async function (path, opts) {
      opts = opts || {};
      var method = String(opts.method || 'GET').toUpperCase();
      var body1292 = (opts && opts.body) || {};
      var hasPin1292 = !!(body1292.pay_password || body1292.payPassword || body1292.face_proof);
      if (method !== 'GET' && SENSITIVE.test(String(path)) && !opts.__shield1281 && !hasPin1292
        && localStorage.getItem('xc1281_shield_off') !== '1') {
        var key1292 = String(path).split('?')[0];
        if (!shieldLast1292[key1292] || Date.now() - shieldLast1292[key1292] > 8000) {
          if (!shieldBusy1292) shieldBusy1292 = shieldConfirm().finally(function(){ shieldBusy1292 = null; });
          var ok = await shieldBusy1292;
          if (!ok) { var e = new Error('已取消本次敏感操作'); e.code = 'SHIELD_CANCEL'; throw e; }
          shieldLast1292[key1292] = Date.now();
        }
        opts = Object.assign({}, opts, { __shield1281: 1 });
      }
      return orig(path, opts);
    };
    wrapped.__1281 = 1; wrapped.__1277 = orig.__1277;
    window.api = wrapped;
  }
  wrapApi(); document.addEventListener('DOMContentLoaded', wrapApi); setInterval(wrapApi, 3000);
})();
