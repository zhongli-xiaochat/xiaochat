/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.15 浮盈条/机器人成交滚动/新闻流/排行榜战报/熔断倒计时/一键买/套息计算器/协议模板预览 */
(function(){'use strict';
var lastPnl=null; /* v1.23.23 全局浮盈条已去掉：不再全站悬浮遮挡，收益榜只在交易页内按需打开 */
async function openBoard(){try{if(!localStorage.getItem('xc_token')&&!window.me)return;
 var r=await api('/api/market1245/feed');var d=r.data||r;
 var me=(d.leaderboard||[]).find(function(x){return x.me;});var pnl=me?me.pnl_cents:0;
 var t=(d.trades||[])[0];var n=(d.news||[])[0];
 openBoardModal(d,pnl);
function openBoardModal(d,pnl){openModal('<h3>今日收益榜</h3>'+(d.leaderboard||[]).map(function(x,i){return '<div class="m-row"><span>'+(i+1)+'. '+esc(x.name)+(x.bot?'（机器人）':'')+'</span><b style="color:'+(x.pnl_cents>=0?'#e8453c':'#1a9e55')+'">¥'+(x.pnl_cents/100).toFixed(2)+'</b></div>';}).join('')
  +'<h3>我的今日战报</h3><div class="b-meta">浮盈 ¥'+(pnl/100).toFixed(2)+' · 机器人为站内虚拟做市，明示标注</div><button class="primary" onclick="closeModal()">再来一局</button>');}
 }catch(e){}}
window.carryCalc1245=function(){openModal('<h3>套息计算器</h3><div class="b-meta">借低息币、存高息币的年化差（站内模拟）</div>'
 +'<div class="m-row"><span>本金¥</span><input id="ccAmt" type="number" value="10000"></div>'
 +'<div class="m-row"><span>利差%</span><input id="ccRate" type="number" value="3"></div>'
 +'<button class="primary" id="ccGo">计算</button><div id="ccOut" style="margin-top:10px"></div>');
 document.getElementById('ccGo').onclick=function(){var a=+document.getElementById('ccAmt').value||0,r=+document.getElementById('ccRate').value||0;
  document.getElementById('ccOut').textContent='预计年套息 ¥'+(a*r/100).toFixed(2)+'（未计点差与汇率波动）';};};
window.agreementPreview1245=function(){openModal('<h3>股份协议模板预览</h3><div class="b-meta">成交收20%交易税（卖家承担，税前/税额/税后明示）；站内虚拟资产不可提现，不构成投资建议；竞拍/转让/要约即同意本协议，完税凭证在协议与税费页可查。</div><button class="primary" onclick="closeModal()">知道了</button>');};
/* v1.23.29 根治重复刷屏：旧守卫查 entry1245-carry 与实际 id entry1245-carryCalc1245 对不上，
   观察器自触发无限追加。改唯一 key 幂等注入 + 先去重再注入 + 观察器定向节流。 */
function dedupe1245(){
 ['carryCalc1245','agreementPreview1245','openPnlBoard1245'].forEach(function(key){
  var all=document.querySelectorAll('[data-entry-key="1245-'+key+'"],#entry1245-'+key);
  all.forEach(function(el,i){if(i>0)el.remove();});
 });
}
function inject(){dedupe1245();
 var host=null;document.querySelectorAll('.wx-group').forEach(function(g){if(/金融中心|炒股/.test(g.textContent))host=g;});
 if(!host)return;
 [['套息计算器','carryCalc1245'],['股份协议模板','agreementPreview1245'],['今日收益榜','openPnlBoard1245']] /* fix1300 收益榜入口接回（原只有导出无入口） */.forEach(function(it){
  if(document.querySelector('[data-entry-key="1245-'+it[1]+'"]'))return;
  var d=document.createElement('div');d.className='wx-entry';d.id='entry1245-'+it[1];d.dataset.entryKey='1245-'+it[1];
  d.innerHTML='<span class="wx-ico"></span>'+it[0]+'<i>›</i>';d.onclick=function(){window[it[1]]();};host.appendChild(d);});}
window.openPnlBoard1245=openBoard;
function start(){inject();var old=document.getElementById('pnlBar1245');if(old)old.remove();
 var queued=false;
 new MutationObserver(function(muts){
  if(queued)return;var hit=false;
  for(var i=0;i<muts.length&&!hit;i++){var nodes=muts[i].addedNodes;
   for(var j=0;j<nodes.length;j++){var n=nodes[j];
    if(n.nodeType===1&&((n.classList&&n.classList.contains('wx-group'))||(n.querySelector&&n.querySelector('.wx-group')))){hit=true;break;}}}
  if(!hit)return;queued=true;requestAnimationFrame(function(){queued=false;inject();});
 }).observe(document.body,{childList:true,subtree:true});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
