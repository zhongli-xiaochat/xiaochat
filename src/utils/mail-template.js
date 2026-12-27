/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.164 正规验证码邮件模板：HTML+纯文本，变量 {code}{minutes}{label}{site}{username}{avatar}{sender} */
const db=require('../db');
function setting(k,d=''){try{const r=db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);return r?r.value:d;}catch{return d;}}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DEFAULT_SUBJECT='【{site}】{label}验证码：{code}';
const DEFAULT_TEXT=`{username}，你好：

你正在进行{label}。你的验证码是：

{code}
{code}
（长按上一行数字可复制）
打开小聊自动填好：{link}

验证码 {minutes} 分钟内有效，只能使用一次。请勿将验证码告诉任何人，{site}工作人员不会向你索取验证码。

如果不是本人操作，请忽略这封邮件，你的账号不会因此受到影响。

— {sender}
{site} · example.com
本邮件由系统自动发送，请勿直接回复。验证码邮件为账号安全通知，无法退订；如不想收到此类邮件，请勿使用邮箱登录/找回功能。`;
const DEFAULT_HTML=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{label}验证码 {code}</title></head>
<body style="margin:0;padding:0;background:#0b0f1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Arial,sans-serif;color:#e8ecf6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:radial-gradient(600px 300px at 50% -60px,#26356b,#0b0f1a);padding:34px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:linear-gradient(165deg,#171e33,#10162a);border:1px solid rgba(150,170,255,.22);border-radius:26px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.45);">
<tr><td style="padding:26px 30px 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="56"><div style="width:52px;height:52px;border-radius:50%;background:linear-gradient(135deg,#5b8cff,#8a5cff);color:#fff;font-size:22px;font-weight:800;text-align:center;line-height:52px;overflow:hidden;"><img src="{avatar}" width="52" height="52" alt="小" style="display:block;width:52px;height:52px;border-radius:50%;object-fit:cover;"></div></td>
<td style="padding-left:14px;"><div style="font-size:20px;font-weight:800;letter-spacing:.4px;">小聊 <span style="color:#9db4ff;">XiaoChat</span></div><div style="font-size:12.5px;color:#93a0bd;margin-top:3px;">账号安全验证</div></td>
<td align="right"><span style="display:inline-block;padding:6px 12px;border-radius:999px;background:rgba(91,140,255,.16);border:1px solid rgba(120,160,255,.4);color:#bcd0ff;font-size:12px;">{label}</span></td>
</tr></table></td></tr>
<tr><td style="padding:22px 30px 4px;">
<p style="margin:0 0 8px;font-size:16px;line-height:1.7;">{username}，你好 👋</p>
<p style="margin:0;font-size:14.5px;line-height:1.85;color:#b9c3da;">你正在进行<strong style="color:#fff;">{label}</strong>，输入下面的验证码即可完成。也可以点按钮打开小聊自动填好。</p>
<div style="margin:24px 0 6px;text-align:center;background:rgba(255,255,255,.05);border:1px solid rgba(150,170,255,.28);border-radius:20px;padding:24px 10px 18px;">
<div style="font-size:42px;font-weight:800;letter-spacing:12px;color:#fff;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;text-indent:12px;">{code}</div>
<div style="margin-top:12px;font-size:15px;letter-spacing:3px;color:#9db4ff;font-family:ui-monospace,Menlo,Consolas,monospace;">{code}</div>
<div style="margin-top:6px;font-size:12px;color:#8492b3;">长按上面一行数字可复制 · {minutes} 分钟内有效 · 只能使用一次</div></div>
<div style="text-align:center;margin:18px 0 4px;"><a href="{link}" style="display:inline-block;padding:13px 34px;border-radius:999px;background:linear-gradient(135deg,#4f83ff,#8a5cff);color:#fff;font-size:15px;font-weight:700;text-decoration:none;">打开小聊，自动填好验证码</a></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 4px;background:rgba(255,190,80,.08);border:1px solid rgba(255,200,100,.3);border-radius:16px;"><tr><td style="padding:14px 16px;font-size:13px;line-height:1.75;color:#e8cf9a;">🛡 <strong>安全提示：</strong>请勿将验证码告诉任何人，小聊工作人员不会向你索取验证码。不是本人操作请忽略，账号不会受影响。</td></tr></table>
</td></tr>
<tr><td style="padding:20px 30px 26px;"><div style="border-top:1px solid rgba(150,170,255,.16);padding-top:16px;font-size:12.5px;line-height:1.8;color:#8492b3;">— {sender} · <a href="https://example.com" style="color:#9db4ff;text-decoration:none;">example.com</a><br>本邮件由系统自动发送，请勿直接回复。安全通知无法退订。</div></td></tr>
</table>
<div style="max-width:520px;margin-top:16px;font-size:12px;color:#5f6d8f;text-align:center;">© 小聊项目 · example.com<br>运营主体：小聊项目（个人运营项目）</div>
</td></tr></table></body></html>`;
function senderName(){return setting('mail_sender_name','')||setting('mail_smtp_from_name','小聊 XiaoChat')||'小聊 XiaoChat';}
function avatarUrl(){return setting('mail_sender_avatar','')||(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')+'/img/icons/icon-192.png';}
function templates(){return{
 subject:setting('mail_template_subject','')||DEFAULT_SUBJECT,
 text:setting('mail_template_body','')&&setting('mail_template_v164','')==='1'?setting('mail_template_body'):DEFAULT_TEXT,
 html:setting('mail_template_html','')||DEFAULT_HTML,
 sender_name:senderName(),avatar:avatarUrl(),
 defaults:{subject:DEFAULT_SUBJECT,text:DEFAULT_TEXT,html:DEFAULT_HTML}};}
function render(tpl,vars,html=false){let out=String(tpl||'');for(const[k,v]of Object.entries(vars))out=out.replaceAll('{'+k+'}',html?esc(v):String(v??''));return out;}
function buildCodeMail({code,minutes,label,username,link}){
 const t=templates();const vars={code,minutes,label,site:'小聊 XiaoChat',username:username||'用户',sender:t.sender_name,avatar:t.avatar,link:link||(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')};
 return{subject:render(t.subject,vars).slice(0,160),text:render(t.text,vars).slice(0,4000),html:render(t.html,vars,true).slice(0,30000),sender_name:t.sender_name,avatar:t.avatar,link:link||(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')};}
module.exports={DEFAULT_SUBJECT,DEFAULT_TEXT,DEFAULT_HTML,templates,buildCodeMail,render,senderName,avatarUrl,esc};
