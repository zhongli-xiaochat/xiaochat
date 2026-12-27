/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 5.0.158 语音录音兜底 + 头像生图。
   语音：智谱 GLM-ASR-2512 为付费模型（约0.0002元/秒，2026-12价格页核实），按「只用免费」口径不接付费ASR；
   WebSpeech 不支持时录音上传落盘 + 建客服任务（后台可听/处理），诚实告知不假装转文字。
   头像：CogView-3-Flash 价格页标注免费，接真生图；无Key/失败生成精美SVG头像卡并标注非AI生图。 */
const fs = require('fs');
const path = require('path');
const db = require('../db');
const now = () => Date.now();
const VOICE_DIR = path.join(__dirname, '../../uploads/voice-notes158');
function saveVoiceNote(uid, dataUrl, context) {
  const m = String(dataUrl || '').match(/^data:audio\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return { ok: false, msg: '录音格式不对' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length < 1000) return { ok: false, msg: '录音太短，再说一次' };
  if (buf.length > 4 * 1024 * 1024) return { ok: false, msg: '录音太长（上限约1分钟）' };
  fs.mkdirSync(VOICE_DIR, { recursive: true });
  const ext = /mp4|m4a/.test(m[1]) ? 'm4a' : /ogg/.test(m[1]) ? 'ogg' : 'webm';
  const name = `v${uid}-${now()}.${ext}`;
  fs.writeFileSync(path.join(VOICE_DIR, name), buf);
  let taskId = 0;
  try {
    const T = require('./ai-tasks156');
    // 直接建任务行（不走自动判定：语音需人工听）
    const info = db.prepare('INSERT INTO ai_tasks(user_id,type,content,status,judge,result,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(uid, 'voice_note', `语音留言（${context || 'AI输入'}）：uploads/voice-notes158/${name}（${buf.length}字节）`, 'manual',
        JSON.stringify({ verdict: 'manual', reason: '语音转文字无免费模型，录音转后台人工处理' }), '录音已收到，后台处理后通知你。', now(), now());
    taskId = Number(info.lastInsertRowid);
    T.slog(uid, 'voice_note', `#${taskId} ${name}`);
  } catch {}
  return { ok: true, file: name, bytes: buf.length, task_id: taskId,
    msg: '录音已收到并转成客服任务' + (taskId ? ' #' + taskId : '') + '。说明：语音转文字的智谱模型是付费的，按免费口径没接，所以不能自动变文字；后台会处理这条录音。想立刻发文字请打字。' };
}
function svgAvatarCard(prompt, username) {
  const palettes = [['#ff9a9e', '#fecfef'], ['#a18cd1', '#fbc2eb'], ['#84fab0', '#8fd3f4'], ['#fccb90', '#d57eeb'], ['#e0c3fc', '#8ec5fc'], ['#f093fb', '#f5576c']];
  let h = 0; const s = String(prompt || username || 'xiao');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const [c1, c2] = palettes[h % palettes.length];
  const emojis = ['🐱', '🌸', '⭐', '🌙', '🍀', '🎨', '🦊', '🐰', '🌊', '🔥'];
  const em = emojis[h % emojis.length];
  const label = String(prompt || '小聊头像').slice(0, 14).replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>
<rect width="512" height="512" rx="96" fill="url(#g)"/>
<circle cx="256" cy="218" r="118" fill="rgba(255,255,255,.45)"/>
<text x="256" y="268" font-size="128" text-anchor="middle">${em}</text>
<text x="256" y="420" font-size="34" font-weight="700" fill="#fff" text-anchor="middle" font-family="sans-serif">${label}</text>
<text x="256" y="462" font-size="20" fill="rgba(255,255,255,.85)" text-anchor="middle" font-family="sans-serif">小聊 · SVG头像卡</text></svg>`;
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}
async function genAvatarImage(user, prompt) {
  const core = require('./ai-core');
  const p = String(prompt || '可爱治愈的头像').slice(0, 300);
  if (core.configured()) {
    try {
      const chain = core.chainFor('text');
      const c = chain[0];
      if (c && c.k) {
        const base = String(c.base_url || core.cfg().ai_base_url).replace(/\/$/, '');
        const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 60000);
        const r = await fetch(base + '/images/generations', {
          method: 'POST', signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.k },
          body: JSON.stringify({ model: 'cogview-3-flash', prompt: '头像插画，居中构图，干净背景：' + p, size: '1024x1024' }),
        });
        clearTimeout(to);
        const j = await r.json().catch(() => ({}));
        const url = j && j.data && j.data[0] && j.data[0].url;
        if (r.ok && url) {
          try { core.logCall(user.id, 'avatar_image', 'cogview-3-flash', 0, 0, true, ''); } catch {}
          return { ok: true, image_url: url, source: 'cogview-3-flash', fallback: false, note: '智谱 CogView-3-Flash 免费生图' };
        }
        throw new Error('生图接口返回 ' + r.status + ' ' + String((j && j.error && j.error.message) || '').slice(0, 80));
      }
    } catch (e) {
      try { core.logCall(user.id, 'avatar_image', 'cogview-3-flash', 0, 0, false, e.message); } catch {}
      return { ok: true, image_url: svgAvatarCard(p, user.username), source: 'svg_card', fallback: true, note: 'AI生图暂时失败（' + String(e.message).slice(0, 60) + '），已生成SVG头像卡（不是AI生图）' };
    }
  }
  return { ok: true, image_url: svgAvatarCard(p, user.username), source: 'svg_card', fallback: true, note: '未配置模型Key，已生成SVG头像卡（不是AI生图）' };
}
module.exports = { saveVoiceNote, genAvatarImage, svgAvatarCard };
