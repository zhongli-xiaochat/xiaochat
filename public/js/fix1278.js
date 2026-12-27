/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.47 滑动验证码（滑块拼图）前端：只负责展示与采集轨迹，成败由服务端判定。
   服务端生成背景/滑块图与一次性token，缺口位置不在前端；通过后拿一次性票据
   (captcha_ticket，绑定用途5分钟)随原请求提交。滑块不可用时可换字符验证降级。 */
(function () {
  if (window.__fix1278) return; window.__fix1278 = 1;
  function isDark() {
    try {
      const c = document.documentElement.className + ' ' + document.body.className;
      if (/dark|night/i.test(c)) return true;
      if (/light/i.test(c)) return false;
      return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
    } catch { return false; }
  }
  function openSlide(purpose) {
    return new Promise(resolve => {
      const dark = isDark();
      const C = dark
        ? { bg: '#1c1f2b', fg: '#f2f3f8', sub: '#9aa0b5', track: '#2b2f42', border: '#343950' }
        : { bg: '#ffffff', fg: '#14161f', sub: '#6b7086', track: '#eceef6', border: '#e2e4f0' };
      const mask = document.createElement('div');
      mask.style.cssText = 'position:fixed;inset:0;background:rgba(8,10,20,.55);backdrop-filter:blur(3px);z-index:210000;display:flex;align-items:center;justify-content:center;padding:18px';
      mask.innerHTML =
        '<div style="background:' + C.bg + ';color:' + C.fg + ';border:1px solid ' + C.border + ';border-radius:20px;padding:20px;max-width:380px;width:100%;box-shadow:0 18px 50px rgba(0,0,0,.35)">'
        + '<div style="font-size:17px;font-weight:700">人机验证</div>'
        + '<div style="color:' + C.sub + ';font-size:13px;margin:6px 0 14px">拖动滑块，把拼图块对准缺口。这不是断网，验证后即可继续。</div>'
        + '<div id="slStage" style="position:relative;width:100%;border-radius:12px;overflow:hidden;background:' + C.track + '">'
        + '<img id="slBg" alt="" draggable="false" style="display:block;width:100%;user-select:none;-webkit-user-drag:none">'
        + '<img id="slPiece" alt="" draggable="false" style="position:absolute;left:0;top:0;user-select:none;-webkit-user-drag:none;filter:drop-shadow(0 2px 6px rgba(0,0,0,.45))">'
        + '<div id="slOk" style="position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(20,160,90,.25);font-size:44px;color:#fff;font-weight:800">✓</div></div>'
        + '<div id="slTrack" style="position:relative;height:46px;margin-top:14px;border-radius:23px;background:' + C.track + ';border:1px solid ' + C.border + ';touch-action:none">'
        + '<div id="slFill" style="position:absolute;left:0;top:0;bottom:0;width:0;border-radius:23px;background:rgba(91,91,214,.28)"></div>'
        + '<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:' + C.sub + ';font-size:13px;pointer-events:none">按住滑块向右拖动</div>'
        + '<div id="slHandle" style="position:absolute;left:2px;top:2px;width:52px;height:40px;border-radius:20px;background:#5B5BD6;color:#fff;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:800;cursor:grab;user-select:none;touch-action:none;box-shadow:0 4px 14px rgba(91,91,214,.45)">››</div></div>'
        + '<div id="slMsg" style="min-height:20px;color:#e5484d;font-size:13px;margin-top:10px"></div>'
        + '<div style="display:flex;gap:10px">'
        + '<button id="slRefresh" style="flex:1;padding:11px;border:1px solid ' + C.border + ';border-radius:12px;background:transparent;color:' + C.fg + ';font-size:14px">换一张</button>'
        + '<button id="slAlt" style="flex:1;padding:11px;border:1px solid ' + C.border + ';border-radius:12px;background:transparent;color:' + C.fg + ';font-size:14px">换字符验证</button>'
        + '<button id="slCancel" style="flex:1;padding:11px;border:0;border-radius:12px;background:' + C.track + ';color:' + C.fg + ';font-size:14px">取消</button></div></div>';
      document.body.appendChild(mask);
      const $ = s => mask.querySelector(s);
      let token = '', imgW = 320, imgH = 160, piece = 48, posX = 0, dragging = false, track = [], retries = 0, done = false;
      const close = v => { if (done) return; done = true; mask.remove(); resolve(v); };
      function scale() { return $('#slStage').clientWidth / imgW; }
      function render() {
        const s = scale(), tw = $('#slTrack').clientWidth - 56;
        $('#slPiece').style.width = piece * s + 'px';
        $('#slPiece').style.left = posX * s + 'px';
        const hx = Math.min(tw, Math.max(0, posX / (imgW - piece) * tw));
        $('#slHandle').style.left = (2 + hx) + 'px';
        $('#slFill').style.width = (hx + 54) + 'px';
      }
      async function load() {
        posX = 0; track = []; $('#slMsg').textContent = '';
        try {
          const r = await fetch('/api/captcha/slide/new?purpose=' + encodeURIComponent(purpose || 'login')).then(x => x.json());
          if (!r.ok) throw new Error(r.msg || '加载失败');
          token = r.token; imgW = r.width; imgH = r.height; piece = r.piece;
          $('#slBg').src = r.background; $('#slPiece').src = r.slider;
          $('#slPiece').style.top = (r.y * scale()) + 'px';
          $('#slBg').onload = () => { $('#slPiece').style.top = (r.y * scale()) + 'px'; render(); };
          render();
        } catch (e) { $('#slMsg').textContent = (e.message || '验证加载失败') + '，可点「换字符验证」'; }
      }
      load();
      $('#slRefresh').onclick = load;
      $('#slCancel').onclick = () => close(null);
      $('#slAlt').onclick = async () => { // 降级/无障碍：字符验证码，服务端proof放行
        if (window.__openCaptcha1277) { mask.style.display = 'none'; const ok = await window.__openCaptcha1277(); close(ok ? { proof: window.__captchaProof1277 || '' } : null); } /* fix1297 先隐藏滑块遮罩,字符验证不再被盖死 */
        else $('#slMsg').textContent = '字符验证暂不可用，请重试滑块';
      };
      const handle = $('#slHandle'), trackEl = $('#slTrack');
      function pointerX(e) { const t = e.touches ? e.touches[0] : e; return t.clientX; }
      function pointerY(e) { const t = e.touches ? e.touches[0] : e; return t.clientY; }
      let startClientX = 0, startPos = 0, t0 = 0;
      function down(e) {
        if (!token || done) return;
        dragging = true; startClientX = pointerX(e); startPos = posX; t0 = performance.now();
        track = [{ x: Math.round(posX), y: Math.round(pointerY(e)), t: 0 }];
        handle.style.cursor = 'grabbing'; e.preventDefault();
      }
      function move(e) {
        if (!dragging) return;
        const s = scale(), tw = trackEl.clientWidth - 56;
        const dx = (pointerX(e) - startClientX) / tw * (imgW - piece);
        posX = Math.min(imgW - piece, Math.max(0, startPos + dx));
        track.push({ x: Math.round(posX), y: Math.round(pointerY(e)), t: Math.round(performance.now() - t0) });
        if (track.length > 400) track.splice(1, track.length - 400);
        render(); e.preventDefault();
      }
      async function up() {
        if (!dragging) return; dragging = false; handle.style.cursor = 'grab';
        if (posX < 4) { posX = 0; render(); return; }
        try {
          const r = await fetch('/api/captcha/slide/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token, x: Math.round(posX), track }) }).then(x => x.json());
          if (r.ok && r.captcha_ticket) {
            $('#slOk').style.display = 'flex';
            setTimeout(() => close({ ticket: r.captcha_ticket }), 420);
          } else {
            retries++;
            $('#slMsg').textContent = r.msg || '验证失败，再试一次';
            mask.firstChild.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(7px)' }, { transform: 'translateX(0)' }], { duration: 260 });
            if (retries >= 3 || r.refresh) { retries = 0; load(); } else { posX = 0; render(); }
          }
        } catch { $('#slMsg').textContent = '验证请求失败，可点「换字符验证」'; posX = 0; render(); }
      }
      handle.addEventListener('mousedown', down); handle.addEventListener('touchstart', down, { passive: false });
      window.addEventListener('mousemove', move); window.addEventListener('touchmove', move, { passive: false });
      window.addEventListener('mouseup', up); window.addEventListener('touchend', up);
    });
  }
  window.__openSlide1278 = openSlide;
})();
