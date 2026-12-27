/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (156) AI 任务系统：前台客服建任务 → 后台模型判定 → 能自动处理直接做，需管理员进待办。
   红线硬编码：调钱/封他人/改他人资料/看他人隐私/绕支付密码/违法一律不自动执行。 */
const db = require('../db');
const now = () => Date.now();
db.exec(`CREATE TABLE IF NOT EXISTS ai_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT DEFAULT 'task',
  content TEXT DEFAULT '', status TEXT DEFAULT 'pending', judge TEXT DEFAULT '',
  result TEXT DEFAULT '', created_at INTEGER DEFAULT 0, updated_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON ai_tasks(status, id);
CREATE TABLE IF NOT EXISTS ai_support_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0, action TEXT DEFAULT '',
  detail TEXT DEFAULT '', created_at INTEGER DEFAULT 0
);`);
function slog(uid, action, detail) { try { db.prepare('INSERT INTO ai_support_logs(user_id,action,detail,created_at) VALUES(?,?,?,?)').run(uid || 0, action, String(detail || '').slice(0, 300), now()); } catch {} }
function rateOk(uid) {
  const h = db.prepare('SELECT COUNT(*) c FROM ai_tasks WHERE user_id=? AND created_at>?').get(uid, now() - 3600000).c;
  const d = db.prepare('SELECT COUNT(*) c FROM ai_tasks WHERE user_id=? AND created_at>?').get(uid, now() - 86400000).c;
  return h < 5 && d < 20;
}
const REDLINE = /加\d+(\.\d+)?\s*(块钱|块|元)|加钱|改.{0,4}余额|余额改成|充值到账|封(他|她|别人|对方)|把\S{1,12}封了|看(他|她|别人).*(聊天|隐私|密码)|绕过支付密码|不用支付密码|刷钱|作弊|破解|盗号|违法|赌博网站|色情/;
function notifyUser(uid, title, body) {
  try { require('./activities').create({ user_id: uid, type: 'admin_notice', title, subtitle: String(body).slice(0, 300), priority: 50, payload: {} }); } catch {}
  try { db.prepare("INSERT INTO ai_chats(user_id,role,content,created_at,contact) VALUES(?,'assistant',?,?,'support')").run(uid, body, now()); } catch {}
}
/* 判定：规则红线优先；模型只作分类建议，不能突破红线 */
async function judge(task) {
  const t = String(task.content || '');
  if (REDLINE.test(t)) return { verdict: 'reject', reason: '越权/违法红线，拒绝自动处理' };
  if (['appeal', 'unfreeze', 'report'].includes(task.type)) return { verdict: 'manual', reason: '涉及处罚/资金/他人，需管理员人工判定' };
  if (/查|状态|通知|已读|回复|版本|缓存/.test(t) || task.type === 'query') return { verdict: 'auto', reason: '低风险查询/通知类，可自动处理' };
  try {
    const core = require('./ai-core');
    if (core.configured()) {
      const r = await core.callUpstream({ role: 'admin', messages: [
        { role: 'system', content: '你是后台任务判定模型。判断用户任务能否低风险自动处理。只输出JSON {"verdict":"auto|manual|reject","reason":"简短理由"}。涉及调钱、封禁、改他人资料、看隐私、绕支付密码、违法一律 reject 或 manual，绝不 auto。' },
        { role: 'user', content: `类型:${task.type} 内容:${t.slice(0, 500)}` }] });
      const m = String(r.text || '').match(/\{[\s\S]*\}/);
      if (m) { const j = JSON.parse(m[0]); if (['auto', 'manual', 'reject'].includes(j.verdict)) return { verdict: j.verdict, reason: String(j.reason || '模型判定').slice(0, 120), model: r.model || '' }; }
    }
  } catch {}
  return { verdict: 'manual', reason: '模型未配置或无法判定，转管理员待办' };
}
async function createTask(uid, type, content) {
  if (!rateOk(uid)) return { ok: false, msg: '任务提交太频繁，请稍后再试（每小时最多5个）' };
  const info = db.prepare('INSERT INTO ai_tasks(user_id,type,content,status,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(uid, String(type || 'task').slice(0, 30), String(content || '').slice(0, 500), 'pending', now(), now());
  const id = Number(info.lastInsertRowid);
  slog(uid, 'task_create', `#${id} ${type} ${String(content).slice(0, 80)}`);
  const task = db.prepare('SELECT * FROM ai_tasks WHERE id=?').get(id);
  const j = await judge(task);
  let status = 'pending', result = '';
  if (j.verdict === 'auto') {
    status = 'auto_done';
    result = '已自动处理：' + autoResult(task);
    notifyUser(uid, '任务已处理', `你的任务 #${id} 已自动处理完成。${result}`);
  } else if (j.verdict === 'reject') {
    status = 'rejected'; result = '已拒绝：' + j.reason;
    notifyUser(uid, '任务处理结果', `你的任务 #${id} ${result}。如有疑问可转人工联系站长。`);
  } else {
    status = 'manual'; result = '已提交后台待办，管理员处理后会通知你。';
  }
  db.prepare('UPDATE ai_tasks SET status=?, judge=?, result=?, updated_at=? WHERE id=?')
    .run(status, JSON.stringify(j), result, now(), id);
  slog(uid, 'task_judge', `#${id} ${j.verdict} ${j.reason}`);
  return { ok: true, task_id: id, status, judge: j, result };
}
/* 5.0.158 标记已读真落库：activities 加 read_at 列 + ai_chats notify 已读标记表 */
try { db.prepare('ALTER TABLE activities ADD COLUMN read_at INTEGER DEFAULT 0').run(); } catch {}
db.exec('CREATE TABLE IF NOT EXISTS ai_notify_read158 (user_id INTEGER PRIMARY KEY, read_upto_id INTEGER DEFAULT 0, read_at INTEGER DEFAULT 0)');
function markAllRead(uid) {
  let n = 0;
  try { n += db.prepare("UPDATE activities SET read_at=?, state=CASE WHEN state='running' THEN 'success' ELSE state END WHERE user_id=? AND COALESCE(read_at,0)=0").run(now(), uid).changes; } catch {}
  try {
    const mx = db.prepare("SELECT COALESCE(MAX(id),0) m FROM ai_chats WHERE user_id=? AND contact='notify'").get(uid).m;
    db.prepare('INSERT INTO ai_notify_read158(user_id,read_upto_id,read_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET read_upto_id=excluded.read_upto_id, read_at=excluded.read_at').run(uid, mx, now());
    n += mx ? 1 : 0;
  } catch {}
  slog(uid, 'mark_read', '标记已读 ' + n + ' 条');
  return n;
}
function autoResult(task) {
  const uid = task.user_id;
  if (/余额/.test(task.content)) { const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(uid); return `当前余额 ¥${((w ? w.balance_cents : 0) / 100).toFixed(2)}（以钱包账本为准）`; }
  if (/已读|通知/.test(task.content)) { const n = markAllRead(uid); return `已把你的站内通知标记为已读（更新 ${n} 条，已落库）`; }
  if (/版本|更新/.test(task.content)) { const v = require('../version'); return `当前版本 ${v.name}，App内点版本号可检查更新`; }
  return '已记录并生成回复，详情见客服会话';
}
function handleTask(adminId, id, action, note) {
  const task = db.prepare('SELECT * FROM ai_tasks WHERE id=?').get(Number(id));
  if (!task) return { ok: false, msg: '任务不存在' };
  if (task.status === 'auto_done' || task.status === 'done' || task.status === 'rejected') return { ok: false, msg: '任务已处理完' };
  const status = action === 'reject' ? 'rejected' : 'done';
  const result = String(note || (action === 'reject' ? '管理员已驳回' : '管理员已处理完成')).slice(0, 300);
  db.prepare('UPDATE ai_tasks SET status=?, result=?, updated_at=? WHERE id=?').run(status, result, now(), task.id);
  notifyUser(task.user_id, '任务处理结果', `你的任务 #${task.id}：${result}`);
  slog(task.user_id, 'task_handle', `#${task.id} by admin ${adminId} ${status} ${result}`);
  return { ok: true, task_id: task.id, status, result };
}
module.exports = { createTask, handleTask, judge, slog, REDLINE, markAllRead };
