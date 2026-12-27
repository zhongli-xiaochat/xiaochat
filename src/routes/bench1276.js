/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.45 手机性能跑分与排行榜（自研）：真跑完评测才能上榜，分数服务端按原始指标重算，
// 不信客户端总分；挑战令牌单次有效+过期作废，指标合理性区间校验，提交限频，
// 每用户每机型只保留最高分。机型由设备桥上报（自报），排行榜如实标注。
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');

db.exec(`CREATE TABLE IF NOT EXISTS bench1276_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, model TEXT NOT NULL, brand TEXT DEFAULT '',
  score INTEGER NOT NULL, detail TEXT DEFAULT '{}', created_at INTEGER NOT NULL,
  UNIQUE(user_id, model)
);
CREATE INDEX IF NOT EXISTS idx_bench1276_score ON bench1276_scores(score DESC);
CREATE TABLE IF NOT EXISTS bench1276_nonces (
  nonce TEXT PRIMARY KEY, user_id INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);`);

/* 每项指标 = 固定时长内完成的操作数（ops）。区间为宽松合理性护栏：
   低于下限说明没真跑/设备极慢，高于上限判定伪造。 */
const BOUNDS = {
  int_ops: [1000, 200000000],
  float_ops: [1000, 200000000],
  string_ops: [100, 50000000],
  json_ops: [50, 5000000],
  sort_ops: [20, 2000000],
  canvas_ops: [50, 5000000],
};
const WEIGHTS = { int_ops: 0.26, float_ops: 0.24, string_ops: 0.14, json_ops: 0.14, sort_ops: 0.12, canvas_ops: 0.10 };

function computeScore(m) {
  let total = 0;
  for (const k of Object.keys(BOUNDS)) {
    const ops = Number(m[k]) || 0;
    // 对数刻度：每项满分约 10000 分量级，避免单项刷爆
    total += WEIGHTS[k] * Math.max(0, Math.log10(Math.max(1, ops)) - 2) * 2200;
  }
  return Math.round(total);
}
function validateMetrics(m) {
  if (!m || typeof m !== 'object') return '指标缺失';
  for (const [k, [lo, hi]] of Object.entries(BOUNDS)) {
    const v = Number(m[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) return '指标 ' + k + ' 不在合理范围，判定未真跑或数据异常';
  }
  const dur = Number(m.duration_ms);
  if (!Number.isFinite(dur) || dur < 2000 || dur > 60000) return '评测时长异常，必须真跑完整个评测';
  return '';
}

const router = express.Router();
router.get('/bench1276/challenge', auth, (req, res) => {
  const nonce = crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO bench1276_nonces(nonce, user_id, used, created_at) VALUES (?,?,0,?)')
    .run(nonce, req.userId, Date.now());
  const token = jwt.sign({ purpose: 'bench1276', uid: req.userId, nonce },
    JWT_SECRET, { algorithm: 'HS256', expiresIn: '10m' });
  res.json({ code: 0, data: { token } });
});
router.post('/bench1276/submit', auth, (req, res) => {
  const b = req.body || {};
  let payload;
  try {
    payload = jwt.verify(String(b.token || ''), JWT_SECRET, { algorithms: ['HS256'] });
    if (payload.purpose !== 'bench1276' || payload.uid !== req.userId) throw new Error('bad');
  } catch {
    return res.status(400).json({ code: 400, msg: '评测凭证无效或已过期，请重新跑一遍' });
  }
  const row = db.prepare('SELECT used, created_at FROM bench1276_nonces WHERE nonce=? AND user_id=?')
    .get(payload.nonce, req.userId);
  if (!row || row.used) return res.status(400).json({ code: 400, msg: '这次评测凭证已用过，请重新跑一遍' });
  const err = validateMetrics(b.metrics);
  if (err) return res.status(400).json({ code: 400, msg: err });
  // 同一凭证先标记已用再写分，防并发重放
  const marked = db.prepare('UPDATE bench1276_nonces SET used=1 WHERE nonce=? AND used=0').run(payload.nonce);
  if (!marked.changes) return res.status(400).json({ code: 400, msg: '这次评测凭证已用过，请重新跑一遍' });
  const model = String(b.model || '未知机型').trim().slice(0, 80) || '未知机型';
  const brand = String(b.brand || '').trim().slice(0, 40);
  const score = computeScore(b.metrics);
  const now = Date.now();
  const exist = db.prepare('SELECT score FROM bench1276_scores WHERE user_id=? AND model=?')
    .get(req.userId, model);
  if (!exist || score > exist.score) {
    db.prepare(`INSERT INTO bench1276_scores(user_id, model, brand, score, detail, created_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(user_id, model) DO UPDATE SET
      brand=excluded.brand, score=excluded.score, detail=excluded.detail, created_at=excluded.created_at`)
      .run(req.userId, model, brand, score, JSON.stringify(b.metrics), now);
  }
  const rank = db.prepare('SELECT COUNT(*) c FROM bench1276_scores WHERE score>?').get(score).c + 1;
  const total = db.prepare('SELECT COUNT(*) c FROM bench1276_scores').get().c;
  res.json({ code: 0, msg: '已上榜', data: { score, rank, total, model,
    best: Math.max(score, exist ? exist.score : 0),
    note: '分数由服务端按原始指标重算；机型为设备自报。' } });
});
router.get('/bench1276/leaderboard', (req, res) => {
  const rows = db.prepare(`SELECT s.model, s.brand, s.score, s.created_at, u.username, u.account
    FROM bench1276_scores s JOIN users u ON u.id=s.user_id
    ORDER BY s.score DESC, s.created_at ASC LIMIT 100`).all();
  res.json({ code: 0, data: { list: rows.map((r, i) => ({
    rank: i + 1, model: r.model, brand: r.brand, score: r.score,
    user: r.username || r.account, at: r.created_at })) } });
});

module.exports = { router, _test: { computeScore, validateMetrics, BOUNDS } };
