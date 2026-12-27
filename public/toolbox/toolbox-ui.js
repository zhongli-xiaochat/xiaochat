/* v1.23.29 照妖镜离线工具箱 UI：APK assets/toolbox 本地运行，不请求外网、不上传图片。
混合路线：聊天内 WebView JS 工具箱快速上线；原生 MediaPipe/LiteRT/OpenCV/GPUImage 仅能力探测+配置位，未打包大模型不虚报。 */
(function () {
'use strict';
var MAX_SIDE = 1600; // 大图先缩放再送算法，防 OOM
var img = null, fileType = '', origUrl = '';
var $ = function (id) { return document.getElementById(id);};
var out = function (t) { $('tbOut').textContent = t;};

/* 原生桥能力探测：有桥才报有，没有如实标注配置位 */
function nativeProbe() {
var caps = [];
var bridge = window.XCBridge || window.AndroidBridge || null;
caps.push('JS 工具箱（本页）：可用，离线');
caps.push('原生桥 XCBridge：' + (bridge? '已连接': '未连接（网页版正常）'));
['MediaPipe 人脸网格', 'LiteRT 本地模型', 'OpenCV Android', 'GPUImage 滤镜'].forEach(function (n) {
var key = n.split(' ')[0];
var has =!!(bridge && typeof bridge['toolbox' + key] === 'function');
caps.push(n + '：' + (has? '可用': '配置位，未打包大模型/本体，当前由本地 JS 等价实现'));
});
$('tbNative').textContent = '原生能力探测 — ' + caps.join('；') + '。开源组件声明见应用内「开源声明」（Apache-2.0 / MIT）。';
return caps;
}

function fitCanvas(source) {
var s = Math.min(1, MAX_SIDE / Math.max(source.width || 1, source.height || 1));
var c = $('tbAfter');
c.width = Math.max(1, Math.round(source.width * s));
c.height = Math.max(1, Math.round(source.height * s));
c.style.width = $('tbOrig').clientWidth + 'px';
c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
return c;
}
function loadFile(file) {
fileType = file.type || '';
var name=(file.name||'').toLowerCase();
if(/\.(heic|heif)$/.test(name)||/heic|heif/.test(fileType)){
 showText('这张是苹果 HEIC 格式，浏览器打不开。办法：在相册里把照片分享/导出为 JPG 再选，或者截图后选截图。其它 JPG、PNG、WebP、GIF 都可以直接用。');return;}
if(file.size>30*1024*1024){showText('图片太大了（超过 30MB），换一张小一点的试试。');return;}
if (origUrl) URL.revokeObjectURL(origUrl);
origUrl = URL.createObjectURL(file);
var done=function(source,w,h){img=source;try{img.width=w;img.height=h;}catch(e){}$('tbOrig').src=origUrl;$('tbCompare').hidden=false;
 requestAnimationFrame(function(){fitCanvas(source);});
 showText('已载入，本地分析不上传。点下面任意检测，结果用大白话告诉你。');};
var i = new Image();
i.onload = function () { done(i,i.naturalWidth,i.naturalHeight); };
i.onerror = function () {
 if(window.createImageBitmap){createImageBitmap(file).then(function(b){done(b,b.width,b.height);})
  .catch(function(){showText('这个格式打不开。支持 JPG、PNG、WebP、GIF；HEIC 请先在相册导出为 JPG 再选。');});}
 else showText('这个格式打不开。支持 JPG、PNG、WebP、GIF；HEIC 请先在相册导出为 JPG 再选。');};
i.src = origUrl;
}
/* 聊天长按/编辑页带入的图片：同源或 blob/data 才处理，跨域如实提示选图 */
function loadSrc(src) {
if (!src) return;
var i = new Image();
i.crossOrigin = 'anonymous';
i.onload = function () { img = i; $('tbOrig').src = src; $('tbCompare').hidden = false; requestAnimationFrame(function () { fitCanvas(i);}); out('已载入聊天图片（本地分析，不上传）。');};
i.onerror = function () { out('这张图跨域读不到像素，点「选择图片」从相册选同一张即可离线分析。');};
i.src = src;
}

function needImg() { if (!img) { showText('先选一张图片。'); return true;} return false;}
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
/* fix1269 结果只给人看的中文结论+分项条，原始字段(score/metrics/heatUrl)永不展示 */
function showHuman(title,score,verdict,parts,note){
 var h='<div class="tb-result"><div class="tb-result-head"><b>'+esc(title)+'</b>';
 if(score!=null&&isFinite(score))h+='<span class="tb-score">'+Math.round(score)+'<small> 分</small></span>';
 h+='</div>';
 if(verdict)h+='<p class="tb-verdict">'+esc(verdict)+'</p>';
 (parts||[]).forEach(function(x){var v=Math.max(0,Math.min(100,Math.round(x[1]||0)));
  h+='<div class="tb-part"><span>'+esc(x[0])+'</span><i><em style="width:'+v+'%"></em></i><b>'+v+'</b></div>';});
 if(note)h+='<p class="tb-note2">'+esc(note)+'</p>';
 h+='</div>'; $('tbOut').innerHTML=h;
}
function showText(t){$('tbOut').innerHTML='<div class="tb-result"><p class="tb-verdict">'+esc(t)+'</p></div>';}
function drawDataUrl(url) {
var i = new Image();
i.onload = function () { fitCanvas(i);};
i.src = url;
}
/* 噪声图：高频残差可视化，只看图不给结论 */
function noiseMap() {
var s = Math.min(1, 512 / Math.max(img.width, img.height));
var w = Math.round(img.width * s), h = Math.round(img.height * s);
var t = document.createElement('canvas'); t.width = w; t.height = h;
var x = t.getContext('2d', { willReadFrequently: true}); x.drawImage(img, 0, 0, w, h);
var d = x.getImageData(0, 0, w, h), px = d.data, lum = new Float32Array(w * h);
for (var i = 0; i < w * h; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
for (var y = 1; y < h - 1; y++) for (var xx = 1; xx < w - 1; xx++) {
var k = y * w + xx;
var v = Math.min(255, Math.abs(4 * lum[k] - lum[k - 1] - lum[k + 1] - lum[k - w] - lum[k + w]) * 4);
px[k * 4] = px[k * 4 + 1] = px[k * 4 + 2] = v; px[k * 4 + 3] = 255;
}
x.putImageData(d, 0, 0);
drawDataUrl(t.toDataURL('image/png'));
showText('噪声图已生成（上方）：均匀细噪多为实拍，成块或异常平坦的区域值得留意。只看图，不给自动结论。');
}
function applyFilter(css, label) {
var c = fitCanvas(img), x = c.getContext('2d');
var t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
t.getContext('2d').drawImage(c, 0, 0);
x.filter = css; x.drawImage(t, 0, 0); x.filter = 'none';
out(label + '已应用，拖动滑杆左右对比，满意点保存。');
}
function sharpen() { applyFilter('contrast(118%) saturate(108%)', '锐化');}
function denoise() { applyFilter('blur(0.6px) contrast(104%)', '降噪');}

var DETECT = [
['美颜磨皮分数', function () { var r = Mirror.analyze(img);
 if(!r||r.confidence==='low'||!r.ok){showHuman('美颜磨皮',null,(r&&r.verdict)||'把握很低，分不清有没有磨皮。照片本身偏软，不冤枉人。',[],'换一张光线好、正脸的照片，结果会更准。');return;}
 showHuman('美颜磨皮',r.score,r.verdict,[['纹理自然度',r.parts&&r.parts.texture],['色彩自然度',r.parts&&r.parts.color],['影调自然度',r.parts&&r.parts.tone]],'分数越高越接近没修过的原图。仅供参考，不能当证据。');}],
['AI 生成痕迹概率', function () { var r=Forensic.aiScore(img);
 showHuman('AI 生成痕迹',r.score,r.verdict,[],(r.flags||[]).join('；')+'。统计法仅供娱乐参考，不能当证据。');}],
['翻拍屏幕检测', function () { var r=Forensic.screenShot(img);
 showHuman('翻拍屏幕可能',r.score,r.verdict,[],'分数越高，越像对着屏幕拍的。');}],
['压缩链推断', function () { var r=Forensic.compressHistory(img);
 showHuman('压缩痕迹',r.score,r.verdict,[],'分数越高，被压缩/转发过的痕迹越明显。');}],
['ELA 篡改热力图', function () { Forensic.ela(img).then(function (r) { if (r && r.heatUrl) drawDataUrl(r.heatUrl);
 showHuman('ELA 热力图',r&&r.score,'热力图已显示在上方，拖动滑杆和原图对比。出现清晰矩形边、或一块纹理明显不同的区域，可能就是贴上去的。',[],((r&&r.tips)||[]).slice(1).join(' ')+' 只看图，不给自动结论。');});}],
['噪声图', noiseMap],
['LSB 隐写检测', function () { if (!/png/i.test(fileType)) { showText('隐写检测只对 PNG 图片有意义，这张不是 PNG，测了也不算数。'); return;}
 var r=Forensic.lsb(img); if(r&&r.planeDataUrl)drawDataUrl(r.planeDataUrl);
 showHuman('隐写痕迹',r&&r.score,r&&r.verdict,[],'分数越高，最低位里藏东西的痕迹越明显。');}]
];
var EDIT = [
['反美颜还原', function () {
Restore.auto(img, {}).then(function (r) {
drawDataUrl(r.dataUrl);
showHuman('反美颜还原',null,(r.report.color.changes||[]).join('；'),[],r.report.texture.note+' 拖动滑杆左右对比，满意点保存。');
});
}],
['锐化', sharpen], ['降噪', denoise],
['胶片滤镜', function () { applyFilter('sepia(38%) contrast(106%) saturate(88%)', '胶片滤镜');}],
['清透滤镜', function () { applyFilter('brightness(106%) contrast(104%) saturate(112%)', '清透滤镜');}],
['冷调滤镜', function () { applyFilter('hue-rotate(-12deg) saturate(92%) brightness(103%)', '冷调滤镜');}],
['复古滤镜', function () { applyFilter('sepia(55%) contrast(96%) brightness(102%)', '复古滤镜');}]
];
function mount(id, list) {
var host = $(id);
list.forEach(function (it) {
var b = document.createElement('button'); b.type = 'button'; b.textContent = it[0];
b.onclick = function () { if (needImg()) return; try { it[1]();} catch (e) { showText('这张图分析不了，换一张试试。');}};
host.appendChild(b);
});
}
mount('tbDetect', DETECT); mount('tbEdit', EDIT);
$('tbFile').addEventListener('change', function (e) { if (e.target.files[0]) loadFile(e.target.files[0]);});
$('tbSlider').addEventListener('input', function (e) { $('tbAfterWrap').style.width = e.target.value + '%';});
$('tbBack').onclick = function () { if (window.parent!== window) window.parent.postMessage({ type: 'xc-toolbox-close'}, '*'); else history.back();};
/* 保存：用户主动点才写。优先原生桥存相册，否则浏览器下载 */
$('tbSave').onclick = function () {
if (needImg()) return;
var c = $('tbAfter');
var bridge = window.XCBridge || window.AndroidBridge;
if (bridge && typeof bridge.saveImageBase64 === 'function') {
bridge.saveImageBase64(c.toDataURL('image/png').split(',')[1], 'xiaochat-toolbox.png');
out('已保存到相册。'); return;
}
c.toBlob(function (blob) {
var a = document.createElement('a');
a.href = URL.createObjectURL(blob); a.download = 'xiaochat-toolbox.png'; a.click();
setTimeout(function () { URL.revokeObjectURL(a.href);}, 4000);
out('已保存（下载）。');
}, 'image/png');
};
window.addEventListener('message', function (e) {
if (e.data && e.data.type === 'xc-toolbox-open' && e.data.src) loadSrc(e.data.src);
});
var q = new URLSearchParams(location.search).get('src');
if (q) loadSrc(q);
nativeProbe();
window.XCToolbox = { loadSrc: loadSrc, loadFile: loadFile, nativeProbe: nativeProbe, offline: true};
})();
