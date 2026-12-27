/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* v1.23.42 安全中心：面向普通用户，通俗易懂硬核不浮夸，多层纵深防护不夸大绝对安全 */
(function(){'use strict';if(window.__xcSec1273)return;window.__xcSec1273=true;
var MODS=[
['传输加密','你和服务器之间走 HTTPS 加密通道，路上的人看不懂内容；敏感接口再加签名和时间戳，防篡改防重放。'],
['身份与权限','密码不明文保存，用哈希存储；登录令牌会轮换，异常重放会作废整族令牌。管理员分角色分权限，站长和高危操作另有二次核验。'],
['数据存储','钱包、保证金等关键数据在云端事务结算并留流水；人脸模板加密保存，删除时主备一起删，不秘密留存。'],
['接口防护','接口有限流、参数校验和权限校验，越权访问会被拦；大额和敏感操作要支付密码或人脸确认。'],
['内容风控','上传文件会做类型和病毒特征检查，违规内容可审核拦截；陌生人私信、注册刷号有门槛和限频。'],
['日志审计','管理员关键操作、资金变动、权限变更都记日志，出了问题能追溯是谁、何时、改了什么。'],
['告警监控','异常登录、接口报错、告警积压会汇总到后台异常中心，站长能及时处理，不靠用户报障才知道。'],
['权限最小化','手机权限用到才申请，拒绝不拦基础聊天；后台子管理员只能做被勾选的事，关不了安全模块。'],
['数据库防护','数据库不直接暴露公网，查询用参数化防注入；备份自动轮转，恢复和清理等破坏性操作要二次确认。'],
['前端防护','页面有内容安全策略，聊天内容转义防脚本注入；支付密码用平台数字键盘，不走系统输入法。']];
function openSec(){
 var old=document.getElementById('xcSec1273');if(old)old.remove();
 var d=document.createElement('div');d.id='xcSec1273';
 d.style.cssText='position:fixed;inset:0;z-index:199500;background:var(--bg,#f7f7f5);overflow:auto;padding:18px 16px 40px;color:var(--text,#1c2733)';
 d.innerHTML='<button id="xcSecClose" style="float:right;border:1px solid #d8dee6;background:#fff;border-radius:50%;width:38px;height:38px;font-size:18px">×</button>'
 +'<h2 style="margin:6px 0">安全中心</h2><p style="line-height:1.8;color:#526173">小聊用多层纵深防护保护账号、聊天和钱包：传输、身份、数据、接口、内容、日志、告警、权限、数据库、前端十个模块互相兜底。我们不夸大“绝对安全”——任何系统都不能保证零风险，我们能做的是把每一层做扎实、出了问题能发现能追溯能恢复。</p>'
 +MODS.map(function(m,i){return '<div style="background:#fff;border:1px solid #e3e8ef;border-radius:14px;padding:14px;margin:10px 0"><b>'+(i+1)+'. '+m[0]+'</b><div style="line-height:1.75;color:#526173;margin-top:5px">'+m[1]+'</div></div>';}).join('')
 +'<p style="line-height:1.8"><b>我们的承诺：</b>不偷存你删掉的人脸，不明文存密码和验证码，不把模拟玩法说成真实资金；发现问题先修复再说明，安全能力以实际部署为准。</p>';
 document.body.appendChild(d);
 document.getElementById('xcSecClose').onclick=function(){d.remove();};
}
 /* fix1300 删无引用死导出（判定见 docs/window-orphans-1300.md） */
/* 入口显眼：我的页/发现页出现时注入安全中心卡片（去重） */
function inject(){
 if(document.getElementById('xcSecEntry'))return;
 var host=document.querySelector('[data-page="me"],#page-me,.me-page,#discoverPage')||document.body;
 var b=document.createElement('button');b.id='xcSecEntry';b.textContent='安全中心 · 平台如何保护你';
 b.style.cssText='display:block;width:calc(100% - 32px);margin:12px 16px;padding:14px;border-radius:14px;border:1px solid #cfe0d4;background:#eef7f0;font-size:15px;font-weight:600';
 b.onclick=openSec;
 if(host!==document.body)host.appendChild(b);
}
setInterval(inject,2500);
})();
/* v1.23.42 圣诞树大厅可滑可点：整屏树挂件昵称分页1/2，点挂件弹窗，顶部装扮荣耀跨年写给自己，音乐胶囊双大按钮底导五项 */
(function(){'use strict';
var css=document.createElement('style');css.textContent='.xt-layer{overflow-y:auto!important;-webkit-overflow-scrolling:touch;touch-action:pan-y!important}.xt-scene{touch-action:pan-y!important}.xt-hot{touch-action:pan-y}.xt1273-top{display:flex;gap:8px;overflow-x:auto;padding:8px 2px}.xt1273-top button{flex:0 0 auto;border:1px solid rgba(255,255,255,.35);background:rgba(10,30,60,.55);color:#fff;border-radius:99px;padding:8px 14px}.xt1273-dual{display:flex;gap:10px;margin:12px 0}.xt1273-dual button{flex:1;padding:15px;border:0;border-radius:16px;font-size:16px;font-weight:700;background:linear-gradient(135deg,#e8b44a,#d97706);color:#fff}.xt1273-page{text-align:center;color:#fff;margin:6px}.xt1273-page button{border:0;border-radius:99px;padding:6px 14px;margin:0 4px}';
document.head.appendChild(css);
function clickSel(s){var e=document.querySelector(s);if(e){e.click();return true}return false}
function enhance(){
 var layer=document.querySelector('.xt-layer');if(!layer||layer.dataset.xt1273)return;
 var scene=layer.querySelector('.xt-scene');if(!scene)return;layer.dataset.xt1273='1';
 var top=document.createElement('div');top.className='xt1273-top';
 [['我的装扮',function(){clickSel('#xtDressBtn')||clickSel('[data-flow="dress"]')||clickSel('.xt-nav [data-nav="mine"]')}],
  ['荣耀墙',function(){clickSel('#xtGloryBtn')||clickSel('#xtGloryChip')}],
  ['跨年留言',function(){clickSel('.xt-nav [data-nav="wall"]')}],
  ['写给自己',function(){clickSel('#xtGiveBtn')||clickSel('#xtCreate')||clickSel('#xtMyTree')}]
 ].forEach(function(it){var b=document.createElement('button');b.textContent=it[0];b.onclick=it[1];top.appendChild(b);});
 scene.parentNode.insertBefore(top,scene);
 var orns=scene.querySelectorAll('.xt-orn,.xt-ornament,[class*="orn"]');
 var page=document.createElement('div');page.className='xt1273-page';
 page.innerHTML='挂件分页 <button data-p="1">1 / 2</button><button data-p="2">2 / 2</button>';
 page.querySelectorAll('button').forEach(function(b){b.onclick=function(){var p=+b.dataset.p;orns.forEach(function(o,i){o.style.display=((i%2)+1===p||orns.length<4)?'':'none';});};});
 scene.after(page);
 var dual=document.createElement('div');dual.className='xt1273-dual';
 dual.innerHTML='<button>挂祝福</button><button>邀请朋友来挂</button>';
 dual.children[0].onclick=function(){clickSel('#xtGiveBtn')||clickSel('#xtCreate')||clickSel('#xtMyTree')};
 dual.children[1].onclick=function(){clickSel('#xtInviteBtn')||clickSel('#xtCopyMine')||clickSel('#xtShare')};
 page.after(dual);
}
new MutationObserver(enhance).observe(document.documentElement,{childList:true,subtree:true});
setInterval(enhance,1500);
})();
