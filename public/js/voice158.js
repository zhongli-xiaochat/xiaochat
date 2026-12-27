/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.158 统一语音输入：WebSpeech优先；不支持(APK WebView)录音上传转客服任务（ASR付费不接，诚实告知）
   用法 window.xcVoice158({input, note, context, uploadUrl, token}) 绑定到按钮点击 */
(function(){
'use strict';
var recording=null;
function toast158(t){ if(window.toast) toast(t); }
window.xcVoice158=function(opts){
  opts=opts||{};
  var input=opts.input, note=opts.note;
  var say=function(t){ if(note) note.textContent=t; else toast158(t); };
  var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(SR && !recording){
    try{
      var rec=new SR(); rec.lang='zh-CN'; rec.interimResults=false;
      say('正在听…说完自动填入');
      rec.onresult=function(e){ var t=e.results[0][0].transcript;
        if(input){ input.value=(input.value?input.value+t:t); input.focus(); } say(''); };
      rec.onerror=function(){ recordFallback(opts,say); };
      rec.start(); return;
    }catch(e){}
  }
  recordFallback(opts,say);
};
function recordFallback(opts,say){
  if(recording){ recording.stop(); return; }
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia||!window.MediaRecorder){
    say('这个设备不支持语音输入和录音，请打字。'); return;
  }
  navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
    var chunks=[], rec;
    try{ rec=new MediaRecorder(stream); }catch(e){ say('录音启动失败，请打字。'); stream.getTracks().forEach(function(t){t.stop();}); return; }
    recording=rec;
    say('🎙 录音中…再点一次麦克风结束并发送（转文字模型是付费的，录音会转客服任务处理）');
    if(opts.btn) opts.btn.classList.add('recording158');
    var timer=setTimeout(function(){ if(recording===rec) rec.stop(); },60000);
    rec.ondataavailable=function(e){ if(e.data&&e.data.size) chunks.push(e.data); };
    rec.onstop=function(){
      clearTimeout(timer); recording=null;
      if(opts.btn) opts.btn.classList.remove('recording158');
      stream.getTracks().forEach(function(t){t.stop();});
      var blob=new Blob(chunks,{type:rec.mimeType||'audio/webm'});
      if(blob.size<1000){ say('录音太短，再试一次。'); return; }
      say('录音上传中…');
      var rd=new FileReader();
      rd.onload=function(){
        var token=opts.token||(typeof window.token!=='undefined'?window.token:(localStorage.getItem('xc_token')||localStorage.getItem('xc_admin_token')||''));
        fetch(opts.uploadUrl||'/api/ai/play/voice-note',{method:'POST',
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
          body:JSON.stringify({audio_data:String(rd.result||''),context:opts.context||'AI输入'})})
          .then(function(r){return r.json();})
          .then(function(d){ say(d.msg||'录音已收到'); if(opts.onDone) opts.onDone(d); })
          .catch(function(){ say('录音上传失败，请打字或稍后再试。'); });
      };
      rd.readAsDataURL(blob);
    };
    rec.start();
  }).catch(function(){ say('麦克风权限没打开，请允许后重试，或打字。'); });
}
})();
