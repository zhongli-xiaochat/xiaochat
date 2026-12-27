/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (24) 模块8：邮件发送（极简 SMTP 客户端 + 待发队列兜底）
// 口径如实：未配置 SMTP 时邮件只进 mail_queue 待发队列（后台可见，含验证码供站长测试/转达），
// 绝不假装已发送；配置后由本文件用 node:net/tls 实现的极简 SMTP 客户端真实投递
//（支持 465 SSL 与 587/25 STARTTLS、AUTH LOGIN）。发送失败留在队列并记错误，可后台重发。
const net = require('net');
const crypto = require('crypto');
const tls = require('tls');
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS mail_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT, to_email TEXT, subject TEXT, body TEXT,
  kind TEXT DEFAULT '', status TEXT DEFAULT 'pending', error TEXT DEFAULT '',
  created_at INTEGER DEFAULT 0, sent_at INTEGER DEFAULT 0
)`);

// 授权码加密存储：AES-256-GCM，密钥由 JWT_SECRET 派生；库里只存密文，后台接口永不回显明文
function secretKey() { return crypto.createHash('sha256').update(String(process.env.JWT_SECRET || 'xc-dev')).digest(); }
function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'enc:' + iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + enc.toString('base64');
}
function decryptSecret(stored) {
  const v = String(stored || '');
  if (!v.startsWith('enc:')) return v;
  try {
    const parts = v.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(parts[1], 'base64'));
    d.setAuthTag(Buffer.from(parts[2], 'base64'));
    return Buffer.concat([d.update(Buffer.from(parts[3], 'base64')), d.final()]).toString('utf8');
  } catch { return ''; }
}
function smtpConfig() {
  const g = k => { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get('mail_' + k); return r ? r.value : ''; } catch { return ''; } };
  return {
    host: g('smtp_host'), port: parseInt(g('smtp_port') || '465', 10) || 465,
    user: g('smtp_user'), pass: decryptSecret(g('smtp_pass_enc') || g('smtp_pass')), from: g('smtp_from') || g('smtp_user'),
    fromName: setting('mail_sender_name','')||g('smtp_from_name') || '小聊 XiaoChat', secure: g('smtp_secure') !== '0',
  };
}
function setting(k,d=''){try{const r=db.prepare('SELECT value FROM site_settings WHERE key=?').get(k);return r?r.value:d;}catch{return d;}}
function provider(){return process.env.XC_MAIL_MOCK?'mock':(setting('mail_provider','smtp')||'smtp');}
function resendConfig(){return{key:decryptSecret(setting('mail_resend_key_enc','')),from:setting('mail_resend_from','')||setting('mail_smtp_from',''),fromName:setting('mail_sender_name','')||setting('mail_smtp_from_name','小聊 XiaoChat')||'小聊 XiaoChat',avatar:setting('mail_sender_avatar','')||(process.env.SITE_URL||'https://example.com').replace(/\/$/,'')+'/img/icons/icon-192.png'};}
function monthlyCap(){const n=parseInt(setting('mail_monthly_cap','3000'),10);return Number.isFinite(n)&&n>=0?n:3000;}
function monthlyUsed(){const d=new Date();const start=new Date(d.getFullYear(),d.getMonth(),1).getTime();try{return db.prepare("SELECT COUNT(*) c FROM mail_queue WHERE status='sent' AND sent_at>=?").get(start).c;}catch{return 0;}}
function configured(){if(provider()==='mock')return true;if(provider()==='resend'){const c=resendConfig();return !!(c.key&&c.from);}const c=smtpConfig();return !!(c.host&&c.user&&c.pass);}
async function sendDirect({to,subject,body,html}){
  if(monthlyCap()>0&&monthlyUsed()>=monthlyCap()){const e=new Error('本月邮件额度已用完');e.code='MAIL_CAP';throw e;}
  if(provider()==='mock'){const fs=require('fs');const f=process.env.XC_MAIL_MOCK_FILE||'/tmp/xc-mail-mock.jsonl';fs.appendFileSync(f,JSON.stringify({to,subject,body,html:html||'',at:Date.now()})+'\n');return{sent:true,mock:true};}
  if(provider()==='resend'){const c=resendConfig();if(!c.key||!c.from)throw new Error('Resend 未完整配置（API Key/发件人）');
    const ctl=new AbortController();const t=setTimeout(()=>ctl.abort(),20000);
    try{const r=await fetch('https://api.resend.com/emails',{method:'POST',signal:ctl.signal,headers:{Authorization:'Bearer '+c.key,'Content-Type':'application/json'},body:JSON.stringify({from:(c.fromName?c.fromName+' <'+c.from+'>':c.from),to:[to],subject,text:body,...(html?{html}:{})})});
    const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error('邮件发送失败，请检查邮箱地址后重试');return{sent:true,id:j.id||''};}
    finally{clearTimeout(t);}}
  await smtpSend({to,subject,body,html},smtpConfig());return{sent:true};
}

/* ---------- 极简 SMTP 会话 ---------- */
function smtpSend({ to, subject, body, html }, cfg) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { try { sock.destroy(); } catch {} reject(new Error('SMTP 连接超时')); }, 20000);
    let sock, buf = '', stage = 0, useTls = cfg.secure || cfg.port === 465;
    const send = s => sock.write(s + '\r\n');
    const done = (err) => { clearTimeout(timeout); try { sock.end(); } catch {} err ? reject(err) : resolve(true); };
    function onData(chunk) {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        if (/^\d{3}-/.test(line)) continue; // 多行响应中间行
        const code = parseInt(line.slice(0, 3), 10);
        handle(code, line);
        if (sock.destroyed) return;
      }
    }
    function handle(code, line) {
      try {
        if (stage === 0) { // 220 greeting
          if (code !== 220) return done(new Error('SMTP 握手失败：' + line));
          send('EHLO xiaochat.local'); stage = 1;
        } else if (stage === 1) { // EHLO ok → STARTTLS 或 AUTH
          if (!useTls && /STARTTLS/i.test(line)) { /* 本行只是能力行之一，真正的 250 在最后一行 */ }
          if (code !== 250) return done(new Error('EHLO 失败：' + line));
          if (!useTls && cfg.port !== 465 && _wantStarttls) { send('STARTTLS'); stage = 90; }
          else { send('AUTH LOGIN'); stage = 2; }
        } else if (stage === 90) { // STARTTLS 220 → 升级 TLS
          if (code !== 220) { send('AUTH LOGIN'); stage = 2; return; }
          const up = tls.connect({ socket: sock, servername: cfg.host });
          sock.removeAllListeners('data'); sock = up;
          sock.on('data', onData); sock.on('error', e => done(e));
          send('EHLO xiaochat.local'); stage = 1; _wantStarttls = false; useTls = true;
        } else if (stage === 2) { if (code !== 334) return done(new Error('AUTH 不被支持：' + line)); send(Buffer.from(cfg.user).toString('base64')); stage = 3; }
        else if (stage === 3) { if (code !== 334) return done(new Error('SMTP 用户名被拒：' + line)); send(Buffer.from(cfg.pass).toString('base64')); stage = 4; }
        else if (stage === 4) { if (code !== 235) return done(new Error('SMTP 登录失败（检查账号/授权码）：' + line)); send('MAIL FROM:<' + cfg.from + '>'); stage = 5; }
        else if (stage === 5) { if (code !== 250) return done(new Error('发件人被拒：' + line)); send('RCPT TO:<' + to + '>'); stage = 6; }
        else if (stage === 6) { if (code !== 250 && code !== 251) return done(new Error('收件人被拒：' + line)); send('DATA'); stage = 7; }
        else if (stage === 7) {
          if (code !== 354) return done(new Error('DATA 被拒：' + line));
          const b64=s=>Buffer.from(String(s||''),'utf8').toString('base64').replace(/(.{76})/g,'$1\r\n');
          const head=['From: =?UTF-8?B?'+Buffer.from(cfg.fromName).toString('base64')+'?= <'+cfg.from+'>','To: <'+to+'>','Subject: =?UTF-8?B?'+Buffer.from(subject).toString('base64')+'?=','MIME-Version: 1.0'];
          let payload;
          if(html){const bd='xc164_'+Date.now().toString(36);payload=[...head,'Content-Type: multipart/alternative; boundary="'+bd+'"','','--'+bd,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(body),'--'+bd,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(html),'--'+bd+'--'].join('\r\n');}
          else payload=[...head,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(body)].join('\r\n');
          sock.write(payload+'\r\n.\r\n');
          stage = 8;
        } else if (stage === 8) { if (code !== 250) return done(new Error('投递失败：' + line)); send('QUIT'); done(null); }
      } catch (e) { done(e); }
    }
    let _wantStarttls = !useTls;
    const opts = { host: cfg.host, port: cfg.port };
    sock = useTls ? tls.connect({ ...opts, servername: cfg.host }) : net.connect(opts);
    sock.on('data', onData);
    sock.on('error', e => { clearTimeout(timeout); reject(new Error('SMTP 连接失败：' + e.message)); });
  });
}

/* ---------- 队列：入队即尝试发送（已配置时），失败留队 ---------- */
function channelOff() { try { const r = db.prepare("SELECT value FROM site_settings WHERE key='ops4_channel_email_enabled'").get(); return !!(r && r.value === '0'); } catch { return false; } }
async function queueMail(to, subject, body, kind = '', html = '') {
  try{db.prepare('ALTER TABLE mail_queue ADD COLUMN html TEXT DEFAULT \'\'').run();}catch{}
  /* fix1298 通知渠道邮件开关真生效:关闭后只入队不发送(验证码也会停,后台页已标注) */
  const info = db.prepare('INSERT INTO mail_queue(to_email, subject, body, kind, created_at, html) VALUES (?,?,?,?,?,?)')
    .run(String(to), String(subject).slice(0, 200), encryptSecret(String(body).slice(0, 4000)), kind, Date.now(), html?encryptSecret(String(html).slice(0,30000)):''); /* v1.23.57 正文加密落库，验证码不明文 */
  const id = Number(info.lastInsertRowid);
  if (channelOff()) return { id, sent: false, queued: true, channelOff: true };
  if (configured()) {
    try {
      await sendDirect({ to, subject, body, html });
      db.prepare("UPDATE mail_queue SET status='sent', sent_at=?, body='', html='' WHERE id=?").run(Date.now(), id); /* 发送成功清正文 */
      return { id, sent: true, queued: false };
    } catch (e) {
      db.prepare("UPDATE mail_queue SET status='failed', error=? WHERE id=?").run(String(e.message).slice(0, 300), id);
      return { id, sent: false, queued: true, error: e.message };
    }
  }
  return { id, sent: false, queued: true, noSmtp: true };
}
async function retryPending(limit = 20) {
  if (channelOff()) return { sent: 0, skipped: 'channel_off' }; /* fix1298 */
  if (!configured()) return { sent: 0, skipped: 'no_smtp' };
  const rows = db.prepare("SELECT * FROM mail_queue WHERE status IN ('pending','failed') ORDER BY id ASC LIMIT ?").all(limit);
  let sent = 0;
  for (const r of rows) {
    /* v1.23.57 验证码类邮件过期不重试并清正文，防旧码迟到可用 */
    if (String(r.kind||'').startsWith('code_') && Date.now() - (r.created_at||0) > 15*60000) {
      db.prepare("UPDATE mail_queue SET status='expired', body='', html='', error='验证码已过期不重发' WHERE id=?").run(r.id); continue;
    }
    try {
      await sendDirect({ to: r.to_email, subject: r.subject, body: decryptSecret(r.body), html: r.html?decryptSecret(r.html):'' });
      db.prepare("UPDATE mail_queue SET status='sent', sent_at=?, error='', body='', html='' WHERE id=?").run(Date.now(), r.id);
      sent++;
    } catch (e) { db.prepare("UPDATE mail_queue SET status='failed', error=? WHERE id=?").run(String(e.message).slice(0, 300), r.id); }
  }
  return { sent, total: rows.length };
}

try { const _rows=db.prepare("SELECT id,body FROM mail_queue WHERE body<>'' AND body NOT LIKE 'enc:%'").all(); const _u=db.prepare('UPDATE mail_queue SET body=? WHERE id=?'); for(const _r of _rows) _u.run(encryptSecret(_r.body),_r.id); } catch {}
module.exports = { queueMail, retryPending, configured, smtpConfig, smtpSend, encryptSecret, decryptSecret, provider, resendConfig, monthlyCap, monthlyUsed, sendDirect, setting };
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
