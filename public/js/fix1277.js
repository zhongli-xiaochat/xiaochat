/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.46 安全整改前端：429/NEED_CAPTCHA 人机验证界面+错误码分支。
   后端说请先人机验证时弹图形验证码，通过后自动重试原请求；限流显示人话倒计时，
   绝不再把429显示成「网络连接失败」。登录/注册在bundle懒加载前也可用。 */
(function () {
  if (window.__fix1277) return; window.__fix1277 = 1;
  function toast1277(t) { try { if (window.toast) return toast(t); } catch {} }
  function openCaptcha1277() {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:200000;display:flex;align-items:center;justify-content:center;padding:20px';
      mask.innerHTML = '<div style="background:#fff;color:#111;border-radius:18px;padding:22px;max-width:400px;width:100%">'
        + '<div style="font-size:18px;font-weight:700">人机验证</div>'
        + '<div style="color:#666;font-size:13px;margin:8px 0 14px">输错或操作太频繁，请输入图形验证码继续（点图片刷新）。这不是断网，验证后即可正常登录。</div>'
        + '<div style="display:flex;gap:10px;align-items:center"><div id="capSvg1277" style="cursor:pointer;flex:none"></div>'
        + '<input id="capIn1277" placeholder="输入验证码" maxlength="6" style="flex:1;padding:12px;border:1px solid #ddd;border-radius:12px;font-size:16px;text-transform:uppercase"></div>'
        + '<button id="capOk1277" style="width:100%;margin-top:16px;padding:13px;border:0;border-radius:12px;background:#111;color:#fff;font-size:16px;font-weight:600">验证并继续</button>'
        + '<button id="capCancel1277" style="width:100%;margin-top:8px;padding:11px;border:0;border-radius:12px;background:#f2f2f2;font-size:15px">取消</button></div>';
      document.body.appendChild(mask);
      let capId = 0;
      const load = async () => { try { const r = await fetch('/api/sec24/captcha').then(x => x.json()); capId = r.id; mask.querySelector('#capSvg1277').innerHTML = r.svg; } catch { mask.querySelector('#capSvg1277').textContent = '加载失败，点这里重试'; } };
      load();
      mask.querySelector('#capSvg1277').onclick = load;
      const close = v => { mask.remove(); resolve(v); };
      mask.querySelector('#capCancel1277').onclick = () => close(false);
      mask.querySelector('#capOk1277').onclick = async () => {
        const code = mask.querySelector('#capIn1277').value.trim(); if (!code) return;
        try {
          const r = await fetch('/api/sec24/captcha/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: capId, code }) }).then(x => x.json());
          if (r.ok) { window.__captchaProof1277 = r.proof || ''; toast1277('验证通过'); close(true); }
          else { toast1277(r.msg || '验证码不正确'); load(); }
        } catch { toast1277('验证失败，请重试'); load(); }
      };
    });
  }
  window.__openCaptcha1277 = openCaptcha1277;
  function wrap() {
    if (typeof window.api !== 'function' || window.api.__1277) return;
    const orig = window.api;
    const wrapped = async function (path, opts) {
      opts = opts || {};
      try { return await orig(path, opts); } catch (e) {
        const d = (e && e.data) || {};
        const needCap = d.code === 'NEED_CAPTCHA' || d.need_captcha || (e && e.code === 'NEED_CAPTCHA');
        if (needCap && !opts.__cap1277) {
          /* v1.23.47 优先滑块拼图（服务端校验+一次性票据），字符验证码作降级 */
          const purpose = d.captcha_purpose || (/register/.test(path) ? 'register' : /redeem|invite/.test(path) ? 'redeem' : 'login');
          let body = opts.body;
          if (window.__openSlide1278) {
            const v = await window.__openSlide1278(purpose);
            if (v && (v.ticket || v.proof)) body = Object.assign({}, opts.body || {}, v.ticket ? { captcha_ticket: v.ticket } : { captcha_proof: v.proof });
            else { const err = new Error('请先完成人机验证后再试（不是网络问题）'); err.code = 'NEED_CAPTCHA'; err.status = 429; throw err; }
          } else {
            const ok = await openCaptcha1277();
            if (ok) body = Object.assign({}, opts.body || {}, { captcha_proof: window.__captchaProof1277 || '' });
            else { const err = new Error('请先完成人机验证后再试（不是网络问题）'); err.code = 'NEED_CAPTCHA'; err.status = 429; throw err; }
          }
          return orig(path, Object.assign({}, opts, { __cap1277: 1, body }));
        }
        if (e && e.status === 429) { // 429人话分支：限流不是断网
          const sec = d.retry_after || d.retry_after_sec;
          e.message = (d.msg || '操作太频繁') + (sec ? '，约' + Math.ceil(sec / 60) + '分钟后自动解除' : '，稍后再试即可自动恢复');
        }
        throw e;
      }
    };
    wrapped.__1277 = 1; window.api = wrapped;
  }
  wrap(); document.addEventListener('DOMContentLoaded', wrap);
  // APK完整性/反调试静默上报（原生桥提供flags时），不崩溃不阻断
  setTimeout(() => { try {
    const b = window.AndroidBridge || window.XCBridge;
    if (b && b.getIntegrityFlags && window.api) {
      const flags = JSON.parse(b.getIntegrityFlags() || '[]');
      if (flags.length) window.api('/api/sec1277/integrity-report', { method: 'POST', body: { flags } }).catch(() => {});
    }
  } catch {} }, 4000);
})();
