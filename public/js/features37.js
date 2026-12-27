/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 第 15 轮 G 项：官方认证整套前端
   - window.certBadgeHtml / certChipHtml：全站单一可复用 SVG 认证徽章组件
   - 覆盖 window.openOfficials34：官方认证介绍弹窗（液态玻璃重做）
   - window.openCertApply37：申请官方认证整页层（类型二选一/材料表单/协议勾选/我的认证）
   - window.openCertProtocol37：《官方认证协议》整页
   徽章映射口径：personal（color=gold）→ 金色圆勾；official 且 label 含「官方」→ 金色圆勾（官方账号主标）；
   official 企业/店铺（color=blue 且 label 非官方账号）→ 蓝色圆勾。pending 半透虚线边，revoked 灰色。 */
(function () {
  const style = document.createElement('style');
  style.textContent = `
  .cert37-badge{display:inline-flex;vertical-align:-.14em;line-height:0;flex:none}
  .cert37-badge svg{display:block}
  .cert37-badge.pending{opacity:.55}
  .cert37-chip{display:inline-flex;align-items:center;font-size:10.5px;font-weight:600;color:#b8912c;border:1px solid #d4af37;border-radius:999px;padding:1px 7px;line-height:1.5;background:rgba(212,175,55,.08);vertical-align:.1em}
  html[data-theme="dark"] .cert37-chip{color:#cfa93f;border-color:#b8942f}
  /* ---- 官方认证弹窗（液态玻璃） ---- */
  .cert37-mask{position:fixed;inset:0;z-index:320;background:rgba(10,12,18,.42);display:flex;align-items:center;justify-content:center;padding:18px;animation:cert37Fade .22s ease}
  .cert37-card{width:min(430px,94vw);max-height:86vh;overflow-y:auto;border-radius:16px;padding:18px 18px 16px;color:var(--text,#191c22);
    background:color-mix(in srgb, var(--panel,#fff) 72%, transparent);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);
    border:1px solid color-mix(in srgb, #fff 45%, var(--border,#e6e8ee));box-shadow:0 24px 64px rgba(16,24,40,.28);
    animation:cert37Pop .38s cubic-bezier(.34,1.56,.64,1)}
  @keyframes cert37Fade{from{opacity:0}to{opacity:1}}
  @keyframes cert37Pop{from{opacity:0;transform:scale(.92) translateY(14px)}to{opacity:1;transform:none}}
  .cert37-head{display:flex;align-items:center;gap:9px}
  .cert37-title{font-size:17px;font-weight:600;flex:1}
  .cert37-x{width:30px;height:30px;flex:none;border-radius:50%;border:1px solid var(--border,#e6e8ee);background:color-mix(in srgb, var(--panel,#fff) 60%, transparent);color:var(--text2,#4b5162);cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
  .cert37-desc{font-size:14px;color:var(--text2,#4b5162);line-height:1.65;margin:10px 0 4px}
  .cert37-sec{font-size:16px;font-weight:600;margin:16px 0 8px}
  .cert37-scroll{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 8px;scrollbar-width:none}
  .cert37-scroll::-webkit-scrollbar{display:none}
  .cert37-ocard{flex:none;width:86px;text-align:center;cursor:pointer;padding:10px 4px 8px;border-radius:14px;background:color-mix(in srgb, var(--panel2,#eef0f4) 55%, transparent);border:1px solid var(--border,#e6e8ee)}
  .cert37-ocard img{width:46px;height:46px;border-radius:50%;object-fit:cover}
  .cert37-ocard .nm{font-size:12.5px;font-weight:600;margin-top:5px;display:flex;align-items:center;justify-content:center;gap:3px;white-space:nowrap;overflow:hidden}
  .cert37-ocard .meta{font-size:10.5px;color:var(--muted,#8b91a1);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cert37-empty{text-align:center;color:var(--muted,#8b91a1);font-size:13px;padding:14px 0 6px}
  .cert37-topic{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;border:1px solid var(--border,#e6e8ee);background:color-mix(in srgb, var(--panel,#fff) 55%, transparent);cursor:pointer;margin-bottom:8px;font-size:14px}
  .cert37-topic .tm{margin-left:auto;font-size:12px;color:var(--muted,#8b91a1);white-space:nowrap}
  .cert37-help{font-size:13px;color:var(--muted,#8b91a1);line-height:1.6;margin-top:12px}
  .cert37-main-btn{display:block;width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;background:linear-gradient(135deg,#d4af37,#b8912c);color:#fff;font-size:15px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(212,175,55,.35)}
  .cert37-main-btn:active{transform:scale(.985)}
  .cert37-pub{margin-top:14px;border-top:.5px solid var(--border,#e6e8ee);padding-top:10px}
  .cert37-pub .field{margin-bottom:8px}
  .cert37-pub label{display:block;font-size:12.5px;color:var(--text2,#4b5162);margin-bottom:4px}
  .cert37-pub input,.cert37-pub select,.cert37-pub textarea{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid var(--border2,#d9dce4);border-radius:10px;background:var(--panel,#fff);color:var(--text,#191c22);font-size:14px}
  /* ---- 申请整页层 ---- */
  .cert37-top-btn{background:none;border:none;color:#b8912c;font-size:14px;font-weight:600;cursor:pointer;padding:4px 2px;white-space:nowrap}
  .cert37-hero{margin:12px 12px 0;border-radius:16px;padding:16px;display:flex;gap:12px;align-items:center;
    background:linear-gradient(135deg, rgba(212,175,55,.16), rgba(212,175,55,.05));border:1px solid rgba(212,175,55,.45);
    -webkit-backdrop-filter:blur(14px) saturate(160%);backdrop-filter:blur(14px) saturate(160%)}
  html[data-theme="dark"] .cert37-hero{border-color:rgba(184,148,47,.5)}
  .cert37-hero h3{margin:0 0 4px;font-size:16.5px}
  .cert37-hero p{margin:0;font-size:13px;color:var(--text2,#4b5162);line-height:1.6}
  .cert37-types{display:flex;gap:10px;padding:12px 12px 0}
  .cert37-type{flex:1;border:1.5px solid var(--border,#e6e8ee);border-radius:14px;padding:14px 12px;cursor:pointer;background:var(--panel,#fff);position:relative;transition:border-color .15s, box-shadow .15s}
  .cert37-type .tt{font-size:15px;font-weight:600;display:flex;align-items:center;gap:7px;margin:8px 0 4px}
  .cert37-type .td{font-size:12px;color:var(--muted,#8b91a1);line-height:1.55}
  .cert37-type .tick{position:absolute;top:10px;right:10px;opacity:0;transform:scale(.6);transition:.18s}
  .cert37-type.on{border-color:#d4af37;box-shadow:0 4px 16px rgba(212,175,55,.22);background:color-mix(in srgb, #d4af37 6%, var(--panel,#fff))}
  .cert37-type.on .tick{opacity:1;transform:none}
  .cert37-form{margin:12px;padding:14px;border-radius:14px;background:var(--panel,#fff);border:1px solid var(--border,#e6e8ee)}
  .cert37-form .field{margin-bottom:12px}
  .cert37-form label{display:block;font-size:13px;font-weight:600;margin-bottom:5px}
  .cert37-form label i{color:#fa5151;font-style:normal}
  .cert37-form input[type=text],.cert37-form input[type=tel],.cert37-form textarea{width:100%;box-sizing:border-box;padding:10px 11px;border:1px solid var(--border2,#d9dce4);border-radius:10px;background:var(--panel,#fff);color:var(--text,#191c22);font-size:14px}
  .cert37-up{display:flex;gap:10px}
  .cert37-upcard{flex:1;border:1.5px dashed var(--border2,#d9dce4);border-radius:12px;min-height:86px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;cursor:pointer;color:var(--muted,#8b91a1);font-size:12px;padding:8px;text-align:center;background:var(--panel2,#eef0f4)}
  .cert37-upcard img{width:100%;height:86px;object-fit:cover;border-radius:8px}
  .cert37-perks{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:0 12px}
  .cert37-perk{border:1px solid var(--border,#e6e8ee);border-radius:14px;padding:12px;background:var(--panel,#fff)}
  .cert37-perk .pt{font-size:14px;font-weight:600;margin:7px 0 3px}
  .cert37-perk .pd{font-size:12px;color:var(--muted,#8b91a1);line-height:1.55}
  .cert37-agree{display:flex;gap:8px;align-items:flex-start;padding:14px 14px 0;font-size:13px;color:var(--text2,#4b5162);line-height:1.6;cursor:pointer}
  .cert37-agree input{margin-top:3px;accent-color:#b8912c;width:16px;height:16px;flex:none}
  .cert37-agree b{color:#b8912c;font-weight:600}
  .cert37-submit{margin:14px 12px 26px;display:block;width:calc(100% - 24px);padding:13px;border:none;border-radius:12px;background:linear-gradient(135deg,#d4af37,#b8912c);color:#fff;font-size:15.5px;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(212,175,55,.32)}
  .cert37-submit:disabled{opacity:.45;box-shadow:none;cursor:not-allowed}
  .cert37-ok{margin:26px 12px;text-align:center;padding:30px 18px;border-radius:16px;background:var(--panel,#fff);border:1px solid rgba(212,175,55,.45)}
  .cert37-ok h3{font-size:17px;margin:12px 0 6px}
  .cert37-ok p{font-size:13.5px;color:var(--text2,#4b5162);line-height:1.7;margin:0}
  .cert37-app{margin:0 12px 10px;padding:12px 14px;border-radius:12px;background:var(--panel,#fff);border:1px solid var(--border,#e6e8ee)}
  .cert37-app .r1{display:flex;align-items:center;gap:6px;font-size:14.5px;font-weight:600}
  .cert37-app .st{margin-left:auto;font-size:12px;font-weight:600;white-space:nowrap}
  .cert37-app .st.pending{color:#d48806}.cert37-app .st.approved{color:#0a7d43}.cert37-app .st.rejected{color:#fa5151}
  .cert37-app .r2{font-size:12.5px;color:var(--muted,#8b91a1);margin-top:4px;line-height:1.6}
  .cert37-app .rj{font-size:12.5px;color:#fa5151;margin-top:4px;line-height:1.6}
  .cert37-proto-body{padding:14px 16px 30px;font-size:14px;line-height:1.8;color:var(--text,#191c22)}
  .cert37-proto-body h4{font-size:15px;margin:18px 0 6px}
  .cert37-proto-body p{margin:0 0 8px;color:var(--text2,#4b5162)}
  `;
  document.head.appendChild(style);

  const GOLD = '#d4af37', GOLD_D = '#b8942f', BLUE = '#2f7df6', GRAY = '#9aa0a6';
  const dark = () => document.documentElement.getAttribute('data-theme') === 'dark';
  const checkSvg = (color, ring, size, dash) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-label="认证"><circle cx="12" cy="12" r="9.2" fill="${color}" stroke="${ring}" stroke-width="1.1" ${dash ? 'stroke-dasharray="3.2 2.4"' : ''}/><path d="M8.1 12.4l2.5 2.5 5.2-5.6" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const starSvg = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24"><path d="M12 2.6l2.5 5.6 6.1.6-4.6 4.1 1.3 6-5.3-3.1-5.3 3.1 1.3-6L3.4 8.8l6.1-.6z" fill="${dark() ? GOLD_D : GOLD}"/></svg>`;

  /* ============ 徽章组件（全站单一口径） ============ */
  // 入参：{official:1} / 徽章对象 {kind, color, label, status} / {badges:[...]} 取首个
  window.certBadgeHtml = function (input, size) {
    let b = input || {};
    if (Array.isArray(b.badges)) b = b.badges[0] || {};
    if (!b.kind && b.official) b = { kind: 'official', color: 'blue', label: '官方账号' };
    if (!b.kind && !b.official) return '';
    const px = size === 'md' ? 20 : size === 'xs' ? 11 : 14; // sm≈昵称字体高 60%
    const st = b.status || '';
    if (st === 'revoked' || st === 'expired') return `<span class="cert37-badge revoked">${checkSvg(GRAY, GRAY, px)}</span>`;
    const isOfficialLabel = /官方/.test(String(b.label || ''));
    const gold = b.color === 'gold' || b.kind === 'personal' || isOfficialLabel;
    const color = gold ? (dark() ? GOLD_D : GOLD) : BLUE;
    const ring = gold ? (dark() ? '#96792a' : '#b8912c') : '#1f66d1';
    return `<span class="cert37-badge ${st === 'pending' ? 'pending' : ''}">${checkSvg(color, ring, px, st === 'pending')}</span>`;
  };
  window.certChipHtml = function () { return '<span class="cert37-chip">官方</span>'; };

  /* ============ 官方认证介绍弹窗（覆盖 features34 旧版） ============ */
  window.closeCert37Modal = function () { const m = document.getElementById('cert37Modal'); if (m) m.remove(); };
  window.openOfficials34 = async function () {
    const [officials, topics] = await Promise.all([
      api('/api/certify/officials').catch(() => []),
      api('/api/certify/topics').catch(() => []),
    ]);
    const iAmOfficial = (officials || []).some(o => typeof me !== 'undefined' && me && o.id === me.id);
    closeCert37Modal();
    const mask = document.createElement('div');
    mask.className = 'cert37-mask'; mask.id = 'cert37Modal';
    mask.innerHTML = `<div class="cert37-card">
      <div class="cert37-head">
        <span style="position:relative;display:inline-flex;line-height:0">${checkSvg(dark() ? GOLD_D : GOLD, '#b8912c', 26)}<span style="position:absolute;top:-7px;right:-9px;line-height:0">${starSvg(12)}</span></span>
        <span class="cert37-title">官方认证</span>
        <button class="cert37-x" onclick="closeCert37Modal()" aria-label="关闭"><svg width="13" height="13" viewBox="0 0 14 14"><path d="M1.5 1.5l11 11M12.5 1.5l-11 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg></button>
      </div>
      <p class="cert37-desc">官方账号由站长授予认证标，享有公告推送、官方话题、旗舰店等特权。</p>
      ${(officials || []).length ? `<div class="cert37-scroll">${officials.map(o => `
        <div class="cert37-ocard" onclick="closeCert37Modal(); showProfile(${o.id})">
          <img src="${avatarUrl(o.avatar, o.username)}" alt="">
          <div class="nm">${esc(o.username)} ${certBadgeHtml({ kind: 'official', color: 'blue', label: '官方账号' }, 'xs')}</div>
          <div class="meta">粉丝 ${o.followers} · 作品 ${o.works}</div>
        </div>`).join('')}</div>` : '<div class="cert37-empty">暂无官方账号</div>'}
      <div class="cert37-sec"># 官方话题</div>
      ${(topics || []).map(t => `<div class="cert37-topic" data-xcarg1="${esc(t.name)}" onclick="cert37OpenTopic(this.dataset.xcarg1)"><b>#${esc(t.name)}</b><span class="tm">${t.moments} 条作品 · by ${esc(t.username || '')}</span></div>`).join('') || '<div class="cert37-empty">暂无官方话题</div>'}
      ${iAmOfficial ? `<div class="cert37-pub"><div class="cert37-sec" style="margin-top:2px">官方发布（全站推送）</div>
        <div class="field"><label>类型</label><select id="ofKind"><option value="官方公告">官方公告</option><option value="官方活动">官方活动</option></select></div>
        <div class="field"><label>标题</label><input id="ofTitle"></div>
        <div class="field"><label>正文</label><textarea id="ofBody" rows="2"></textarea></div>
        <div class="row"><button class="primary small" onclick="officialAnnounce34()">发布并推送</button></div>
        <div class="field" style="margin-top:10px;"><label>新建官方话题</label><div class="row" style="display:flex;gap:8px;"><input id="ofTopic" placeholder="话题名" style="flex:1;"><button class="ghost small" onclick="officialTopic34()">创建</button></div></div></div>` : ''}
      <div class="cert37-help">需要帮助？点任意官方账号「主页/私信」就是官方客服入口。</div>
      <button class="cert37-main-btn" onclick="closeCert37Modal(); openCertApply37()">申请官方认证</button>
    </div>`;
    mask.addEventListener('click', e => { if (e.target === mask) closeCert37Modal(); });
    document.body.appendChild(mask);
  };
  window.cert37OpenTopic = function (name) {
    closeCert37Modal();
    if (typeof openTag28 === 'function') openTag28(name);
    else toast('话题 #' + name + '（话题页暂不可用）');
  };

  /* ============ 申请官方认证整页层 ============ */
  const APPLY = { kind: 'personal', doc_url: '', license_url: '', agreed: false };
  const iconUser = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="${GOLD}" stroke-width="1.4"><circle cx="12" cy="8" r="3.6"/><path d="M5 19.4c1.2-3.2 3.9-4.8 7-4.8s5.8 1.6 7 4.8"/></svg>`;
  const iconShop = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="${BLUE}" stroke-width="1.4"><path d="M4.5 9.5L6 4h12l1.5 5.5a2.9 2.9 0 0 1-5.7.8 3 3 0 0 1-3.6 0 2.9 2.9 0 0 1-5.7-.8z"/><path d="M5.5 12.5V20h13v-7.5M9.5 20v-4.5h5V20"/></svg>`;
  const tickSvg = `<svg width="17" height="17" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="${GOLD}"/><path d="M8 12.5l2.6 2.6L16 9.4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const perkIcon = (d) => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${GOLD}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

  function ensureCertLayer() {
    let l = document.getElementById('cert37Layer');
    if (l) return l;
    l = document.createElement('div');
    l.id = 'cert37Layer'; l.className = 'lz-layer hidden';
    document.body.appendChild(l);
    return l;
  }
  function certHead(title, rightHtml) {
    return `<div class="lz-head"><div class="lz-title"><button class="lz-back" onclick="closeCertApply37()">‹</button>${title}${rightHtml || ''}</div></div>`;
  }
  window.closeCertApply37 = function () { const l = document.getElementById('cert37Layer'); if (l) l.classList.add('hidden'); };

  window.openCertApply37 = function () {
    APPLY.kind = 'personal'; APPLY.doc_url = ''; APPLY.license_url = ''; APPLY.agreed = false;
    const l = ensureCertLayer();
    l.classList.remove('hidden');
    l.innerHTML = certHead('申请官方认证', '<button class="cert37-top-btn" style="margin-left:auto" onclick="openCertMine37()">我的认证</button>')
      + `<div class="lz-body" style="padding:0 0 8px">
      <div class="cert37-hero"><span style="line-height:0">${checkSvg(dark() ? GOLD_D : GOLD, '#b8912c', 40)}</span>
        <div><h3>成为官方认证账号</h3><p>提交真实身份或资质材料，审核通过后点亮专属认证标识，解锁公告推送、官方话题、旗舰店展示等权益。</p></div></div>
      <div class="cert37-types">
        <div class="cert37-type on" id="cert37TypeP" onclick="cert37SetKind('personal')"><span class="tick">${tickSvg}</span>${iconUser}<div class="tt">个人认证</div><div class="td">适合创作者、达人、领域身份</div></div>
        <div class="cert37-type" id="cert37TypeO" onclick="cert37SetKind('official')"><span class="tick">${tickSvg}</span>${iconShop}<div class="tt">企业/店铺认证</div><div class="td">适合品牌、商家、机构</div></div>
      </div>
      <div class="cert37-form">
        <div class="field"><label>认证名称 <i>*</i></label><input type="text" id="cert37Name" maxlength="40" placeholder="如：小聊美食官方 / 美食博主阿琳"></div>
        <div class="field"><label>真实姓名 / 负责人 <i>*</i></label><input type="text" id="cert37Real" maxlength="40" placeholder="个人填真实姓名，企业填负责人姓名"></div>
        <div class="field"><label>材料上传 <i>*</i>（至少一张）</label>
          <div class="cert37-up">
            <div class="cert37-upcard" id="cert37DocCard" onclick="cert37Pick('doc')"><span style="font-size:22px;line-height:1">＋</span><span>证件图<br>身份证 / 资质证明</span></div>
            <div class="cert37-upcard" id="cert37LicCard" onclick="cert37Pick('license')"><span style="font-size:22px;line-height:1">＋</span><span>营业执照（可选）<br>企业/店铺认证建议上传</span></div>
          </div></div>
        <div class="field"><label>手机号 <i>*</i></label><input type="tel" id="cert37Phone" maxlength="20" placeholder="用于审核联系，请填写真实号码"></div>
        <div class="field"><label>认证说明 <i>*</i></label><textarea id="cert37Intro" rows="3" maxlength="500" placeholder="介绍你的身份、领域与申请理由"></textarea></div>
        <div class="field" style="margin-bottom:0"><label>官方账号链接</label><input type="text" id="cert37Link" maxlength="300" placeholder="其它平台主页链接（可选）"></div>
      </div>
      <div class="cert37-perks">
        <div class="cert37-perk">${perkIcon('<circle cx="12" cy="12" r="9"/><path d="M8.4 12.4l2.4 2.4 4.8-5.2"/>')}<div class="pt">专属认证标识</div><div class="pd">昵称旁点亮认证徽章，全站展示</div></div>
        <div class="cert37-perk">${perkIcon('<path d="M4 10v4h3l6 5V5L7 10H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>')}<div class="pt">公告推送</div><div class="pd">官方公告与活动可推送全站用户</div></div>
        <div class="cert37-perk">${perkIcon('<path d="M9 4L7 20M17 4l-2 16M4.5 9h16M3.5 15h16"/>')}<div class="pt">官方话题</div><div class="pd">创建并运营专属官方话题</div></div>
        <div class="cert37-perk">${perkIcon('<path d="M4.5 9.5L6 4h12l1.5 5.5a2.9 2.9 0 0 1-5.7.8 3 3 0 0 1-3.6 0 2.9 2.9 0 0 1-5.7-.8z"/><path d="M5.5 12.5V20h13v-7.5"/>')}<div class="pt">旗舰店展示</div><div class="pd">企业/店铺认证专属旗舰店标识</div></div>
      </div>
      <label class="cert37-agree"><input type="checkbox" id="cert37Agree" onchange="cert37AgreeChange(this.checked)"><span>我已阅读并同意<b onclick="event.preventDefault(); event.stopPropagation(); openCertProtocol37();">《官方认证协议》</b></span></label>
      <button class="cert37-submit" id="cert37Submit" disabled onclick="cert37Submit()">提交申请</button>
    </div>`;
    l.scrollTop = 0;
  };
  window.cert37SetKind = function (k) {
    APPLY.kind = k;
    const p = document.getElementById('cert37TypeP'), o = document.getElementById('cert37TypeO');
    if (p) p.classList.toggle('on', k === 'personal');
    if (o) o.classList.toggle('on', k === 'official');
  };
  window.cert37AgreeChange = function (on) {
    APPLY.agreed = !!on;
    const b = document.getElementById('cert37Submit'); if (b) b.disabled = !on;
  };
  window.cert37Pick = function (which) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        toast('上传中…');
        const up = await upload('image', f);
        const url = up && up.url; if (!url) throw new Error('上传失败');
        if (which === 'doc') APPLY.doc_url = url; else APPLY.license_url = url;
        const card = document.getElementById(which === 'doc' ? 'cert37DocCard' : 'cert37LicCard');
        if (card) card.innerHTML = `<img src="${esc(url)}" alt=""><span>已上传，点击可更换</span>`;
      } catch (e) { toast(e.message || '上传失败'); }
    };
    inp.click();
  };
  window.cert37Submit = async function () {
    if (!APPLY.agreed) return toast('请先阅读并同意《官方认证协议》');
    const v = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const body = {
      kind: APPLY.kind,
      cert_name: v('cert37Name'), real_name: v('cert37Real'), phone: v('cert37Phone'),
      doc_url: APPLY.doc_url, license_url: APPLY.license_url,
      intro: v('cert37Intro'), account_link: v('cert37Link'),
    };
    body.label = body.cert_name;
    if (!body.cert_name || !body.real_name || !body.phone || !body.intro) return toast('认证名称、真实姓名、手机号、认证说明均为必填');
    if (!body.doc_url && !body.license_url) return toast('请至少上传一张材料图');
    const btn = document.getElementById('cert37Submit');
    if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
    const r = await api('/api/verify/apply', { method: 'POST', body }).catch(e => { toast(uiErrText38(e)); return null; });
    if (!r) { if (btn) { btn.disabled = false; btn.textContent = '提交申请'; } return; }
    const l = document.getElementById('cert37Layer');
    if (l) l.innerHTML = certHead('申请官方认证', '<button class="cert37-top-btn" style="margin-left:auto" onclick="openCertMine37()">我的认证</button>')
      + `<div class="lz-body"><div class="cert37-ok"><span style="line-height:0;display:inline-flex">${checkSvg(dark() ? GOLD_D : GOLD, '#b8912c', 52)}</span>
        <h3>申请已提交</h3><p>预计 1–3 个工作日完成审核<br>结果将通过站内通知告知你，也可在「我的认证」里查看进度。</p>
        <button class="cert37-main-btn" style="max-width:220px;margin:16px auto 0" onclick="openCertMine37()">查看我的认证</button></div></div>`;
  };

  /* ---- 我的认证（徽章 + 申请状态） ---- */
  window.openCertMine37 = async function () {
    const l = ensureCertLayer();
    l.classList.remove('hidden');
    l.innerHTML = certHead('我的认证', '') + '<div class="lz-body"><div class="cert37-empty">加载中…</div></div>';
    const data = await api('/api/verify/me').catch(e => { toast(uiErrText38(e)); return null; });
    if (!data) { closeCertApply37(); return; }
    const stMap = { pending: ['审核中', 'pending'], approved: ['已通过', 'approved'], rejected: ['已驳回', 'rejected'] };
    const fmtT = ts => { try { return new Date(ts).toLocaleString(); } catch { return ''; } };
    l.innerHTML = certHead('我的认证', '<button class="cert37-top-btn" style="margin-left:auto" onclick="openCertApply37()">去申请</button>')
      + `<div class="lz-body" style="padding-top:12px">
      <div class="cert37-sec" style="margin:2px 12px 8px">我的徽章</div>
      ${(data.badges || []).map(b => `<div class="cert37-app"><div class="r1">${certBadgeHtml(b, 'md')} ${esc(b.label || '')}<span class="st approved">${b.kind === 'official' ? '企业/机构认证' : '个人认证'}</span></div></div>`).join('') || '<div class="cert37-empty">暂无认证徽章</div>'}
      <div class="cert37-sec" style="margin:14px 12px 8px">我的申请</div>
      ${(data.apps || []).map(a => { const st = stMap[a.status] || [a.status, '']; return `<div class="cert37-app">
        <div class="r1">${certBadgeHtml({ kind: a.kind, color: a.color, label: a.label, status: a.status === 'pending' ? 'pending' : '' }, 'sm')} ${esc(a.cert_name || a.label || '')}<span class="st ${st[1]}">${st[0]}</span></div>
        <div class="r2">${a.kind === 'official' ? '企业/店铺认证' : '个人认证'} · 提交于 ${fmtT(a.created_at)}</div>
        ${a.status === 'rejected' && a.reject_reason ? `<div class="rj">驳回原因：${esc(a.reject_reason)}</div>` : ''}
      </div>`; }).join('') || '<div class="cert37-empty">暂无申请记录</div>'}
    </div>`;
  };

  /* ============ 协议整页 ============ */
  window.openCertProtocol37 = async function () {
    let l = document.getElementById('cert37ProtoLayer');
    if (!l) { l = document.createElement('div'); l.id = 'cert37ProtoLayer'; l.className = 'lz-layer hidden'; l.style.zIndex = 340; document.body.appendChild(l); }
    l.classList.remove('hidden');
    l.innerHTML = `<div class="lz-head"><div class="lz-title"><button class="lz-back" onclick="closeCertProtocol37()">‹</button>官方认证协议</div></div><div class="lz-body"><div class="cert37-empty">加载中…</div></div>`;
    const p = await api('/api/verify/protocol').catch(e => { toast(uiErrText38(e)); return null; });
    if (!p) { closeCertProtocol37(); return; }
    l.innerHTML = `<div class="lz-head"><div class="lz-title"><button class="lz-back" onclick="closeCertProtocol37()">‹</button>${esc(p.title || '官方认证协议')} <span class="lz-sub">${esc(p.version || '')}</span></div></div>
      <div class="lz-body"><div class="cert37-proto-body">${p.body || ''}</div>
      <button class="cert37-submit" onclick="closeCertProtocol37()">我已阅读</button></div>`;
    l.scrollTop = 0;
  };
  window.closeCertProtocol37 = function () { const l = document.getElementById('cert37ProtoLayer'); if (l) l.classList.add('hidden'); };
})();
