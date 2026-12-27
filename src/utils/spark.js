/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 续火花（仿抖音/ QQ）：好友双方同一天都发过消息 = 当天续上；连续天数累计；
// 每满 10 天，双方各得 1 天 VIP（自动发放，只奖励一次每个里程碑）
const db = require('../db');
const pairKey = (a, b) => Math.min(a, b) + '_' + Math.max(a, b);
const dayStr = (t) => { const d = new Date(t || Date.now()); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function touchSpark(fromId, toId, io) {
  if (!fromId || !toId || fromId === toId) return;
  const today = dayStr();
  const key = pairKey(fromId, toId);
  const [a, b] = [Math.min(fromId, toId), Math.max(fromId, toId)];
  let s = db.prepare('SELECT * FROM sparks WHERE pair_key=?').get(key);
  if (!s) {
    db.prepare('INSERT INTO sparks(pair_key, a, b) VALUES (?,?,?)').run(key, a, b);
    s = db.prepare('SELECT * FROM sparks WHERE pair_key=?').get(key);
  }
  if (fromId === a && s.a_date !== today) db.prepare('UPDATE sparks SET a_date=? WHERE pair_key=?').run(today, key);
  if (fromId === b && s.b_date !== today) db.prepare('UPDATE sparks SET b_date=? WHERE pair_key=?').run(today, key);
  s = db.prepare('SELECT * FROM sparks WHERE pair_key=?').get(key);
  if (s.a_date === today && s.b_date === today && s.last_both !== today) {
    const yesterday = dayStr(Date.now() - 86400000);
    const days = s.last_both === yesterday ? (s.days || 0) + 1 : 1;
    db.prepare('UPDATE sparks SET days=?, last_both=? WHERE pair_key=?').run(days, today, key);
    // 里程碑：每满 10 天送双方各 1 天 VIP
    if (days % 10 === 0 && (s.rewarded_days || 0) < days) {
      db.prepare('UPDATE sparks SET rewarded_days=? WHERE pair_key=?').run(days, key);
      try {
        const { grantVip } = require('../routes/membership');
        [a, b].forEach(uid => {
          grantVip(uid, 1, 1);
          db.prepare('INSERT INTO wallet_alerts(user_id, text, created_at) VALUES (?,?,?)').run(uid, `🔥 你和好友的火花已连续 ${days} 天！奖励 1 天 VIP 已自动发放`, Date.now());
          if (io) io.to('room:user:' + uid).emit('spark:reward', { days, text: `🔥 火花 ${days} 天！+1 天 VIP` });
        });
      } catch {}
    }
    if (io) { io.to('room:user:' + a).emit('spark:update', { peer: b, days }); io.to('room:user:' + b).emit('spark:update', { peer: a, days }); }
    return days;
  }
  return s.days || 0;
}
function sparkOf(a, b) {
  const s = db.prepare('SELECT * FROM sparks WHERE pair_key=?').get(pairKey(a, b));
  const today = dayStr();
  const yesterday = dayStr(Date.now() - 86400000);
  const alive = s && (s.last_both === today || s.last_both === yesterday);
  return s ? { days: alive ? s.days : 0, raw_days: s.days, today_a: s.a_date === today, today_b: s.b_date === today, last_both: s.last_both } : { days: 0 };
}
const REL_TYPES = ['情侣', '爱人', '闺蜜', '兄弟', '姐妹', '同学', '父母', '亲子', '男同', '女同', '朋友'];
/* (38·AE1) 双边类型：须对方确认才生效；其余（同学/父母/亲子/朋友）为单边即时 */
const MUTUAL_TYPES = ['情侣', '爱人', '闺蜜', '兄弟', '姐妹', '男同', '女同'];
function relationOf(a, b) {
  const r = db.prepare("SELECT * FROM relationships WHERE pair_key=? AND (status IS NULL OR status='active')").get(pairKey(a, b));
  return r ? r.type : '';
}
/* 待确认的互相关系：返回 {type, from_id, invite_id} 或 null（direction 由调用方按 from_id 判断） */
function pendingRelOf(a, b) {
  const r = db.prepare("SELECT * FROM relationships WHERE pair_key=? AND status='pending'").get(pairKey(a, b));
  if (!r) return null;
  const inv = db.prepare("SELECT id FROM rel_invites WHERE pair_key=? AND status='pending' ORDER BY id DESC LIMIT 1").get(pairKey(a, b));
  return { type: r.type, from_id: r.set_by, invite_id: inv ? inv.id : 0 };
}
module.exports = { touchSpark, sparkOf, relationOf, pendingRelOf, pairKey, REL_TYPES, MUTUAL_TYPES };
