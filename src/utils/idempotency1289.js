/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.23.56：跨模块幂等指纹。凭证字段不进指纹；同键换业务参数一律 409。 */
const crypto = require('crypto');
const db = require('../db');

const SECRET_KEYS = new Set([
  'pay_password', 'pay_pin', 'password', 'pin', 'face_proof', 'face_token',
  'captcha', 'captcha_code', 'slider_token', 'sms_code', 'code_token',
  'idem_key', 'idempotency_key', 'client_msg_id', 'request_id', 'payPassword', 'face_ticket', 'idem',
]);
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (SECRET_KEYS.has(k)) continue;
      out[k] = canonical(v[k]);
    }
    return out;
  }
  return v;
}
function fingerprintOf(body) {
  return crypto.createHash('sha256').update(JSON.stringify(canonical(body || {}))).digest('hex');
}
function conflictError() {
  const e = new Error('幂等键已用于不同参数，请刷新后重试');
  e.status = 409; e.code = 'IDEMPOTENCY_CONFLICT';
  return e;
}
function wrapResult(result, body) {
  return { __xc_fp1289: fingerprintOf(body), __xc_body1289: result };
}
function unwrapResult(stored, body) {
  if (stored && typeof stored === 'object' && stored.__xc_fp1289) {
    if (body !== undefined && stored.__xc_fp1289 !== fingerprintOf(body)) throw conflictError();
    return stored.__xc_body1289;
  }
  return stored; // 升级前旧记录无指纹，兼容回放
}
function assertFingerprint(storedFingerprint, body) {
  if (storedFingerprint && body !== undefined && storedFingerprint !== fingerprintOf(body)) throw conflictError();
}

db.exec(`CREATE TABLE IF NOT EXISTS xc_idem1289(
  user_id INTEGER NOT NULL, scope TEXT NOT NULL, idem_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  result_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, scope, idem_key))`);

function keyOf(req) {
  const h = req && req.headers && req.headers['idempotency-key'];
  const b = req && req.body && (req.body.idem_key || req.body.idempotency_key || req.body.idem); /* fix1297 认 body.idem */
  const raw = String(h || b || '').trim();
  /* v1.23.63 刮刮乐幂等键不一致根治：旧彩票页请求层自动生成请求头键、业务代码又在
     请求体生成另一把键，旧逻辑直接 400「幂等键不一致」买不了。统一以请求头键为准，
     并把请求体三字段改写成同一把键，业务层（卡片 idem 前缀等）与中间件回放认同一笔；
     指纹不含幂等字段，同键异参仍 409，不削弱防重复扣款。存量旧客户端部署源码即恢复。 */
  if (raw && req.body && typeof req.body === 'object') {
    /* fix1297 无论键来自头还是体,三字段统一为同一把,业务层只认体字段也不再丢键/异键 */
    req.body.idem_key = raw; req.body.idempotency_key = raw; req.body.idem = raw;
  }
  if (raw && !/^[A-Za-z0-9._:-]{8,128}$/.test(raw)) {
    const e = new Error('幂等键格式不合法'); e.status = 400; throw e;
  }
  return raw;
}

/* HTTP 中间件：原子占位 pending；成功结果落库回放；业务失败释放占位可重试。
   无键请求兼容旧客户端放行（新版前端对目标接口必带键）。 */
function serializeResult(status, body) {
  const j = JSON.stringify({ status, body });
  return j.length <= 2000000 ? j : JSON.stringify({ status, body: { ok: true, idempotent: true, msg: '已提交成功，结果过大请查订单确认' } });
}
function idemMiddleware(scope) {
  return (req, res, next) => {
    /* fix1299 同事务落库钩子：无键时为 no-op，业务可无条件调用。
       有键时业务须在 withTxn 提交前以最终响应体调用，幂等 done 与扣款/建单
       同一事务提交或回滚，消除「已扣款、结果未落库」崩溃窗口。 */
    req.idemTxnFinalize = () => false;
    let key;
    try { key = keyOf(req); } catch (e) { return res.status(e.status || 400).json({ ok: false, code: e.status || 400, msg: e.message }); }
    if (!key || !req.userId) return next();
    const scopeKey = typeof scope === 'function' ? scope(req) : scope;
    const fp = fingerprintOf(req.body || {});
    const t = Date.now();
    let inserted = false;
    try {
      const info = db.prepare(`INSERT OR IGNORE INTO xc_idem1289(user_id,scope,idem_key,fingerprint,status,created_at,updated_at)
        VALUES(?,?,?,?,'pending',?,?)`).run(req.userId, scopeKey, key, fp, t, t);
      inserted = info.changes > 0;
    } catch (e) { return next(e); }
    if (!inserted) {
      const row = db.prepare('SELECT * FROM xc_idem1289 WHERE user_id=? AND scope=? AND idem_key=?')
        .get(req.userId, scopeKey, key);
      if (!row) return next();
      if (row.fingerprint !== fp) {
        return res.status(409).json({ ok: false, code: 409, msg: '幂等键已用于不同参数，请刷新后重试' });
      }
      if (row.status === 'pending') {
        /* fix1297 pending 永不按时间删除重跑:已扣款但结果未落库时删占位重试=重复扣款。
           与钱包幂等同口径长期 409 查账单确认;占位由清理任务过期。 */
        return res.status(409).json({ ok: false, code: 409, msg: '相同请求正在处理或已提交，请勿重复提交，稍后查账单确认结果' });
      }
      let saved = null;
      try { saved = JSON.parse(row.result_json || ''); } catch {}
      if (!saved || typeof saved !== 'object' || saved.body === undefined) {
        return res.status(409).json({ ok: false, code: 409, msg: '该请求已提交成功，结果过大无法回放，请查账单/订单确认，勿重复提交', idempotent: true });
      }
      /* fix1299 重放标记顶层+data 内双写，与业务层 idempotent:true 同口径 */
      const body = saved.body && typeof saved.body === 'object'
        ? { ...saved.body, idempotent: true,
            ...(saved.body.data && typeof saved.body.data === 'object' && !Array.isArray(saved.body.data)
              ? { data: { ...saved.body.data, idempotent: true } } : {}) }
        : saved.body;
      return res.status(saved.status || 200).json(body);
    }
    req.idemTxnFinalize = (body, status) => {
      const st = Number.isInteger(status) && status > 0 ? status : 200;
      const info = db.prepare(`UPDATE xc_idem1289 SET status='done',result_json=?,updated_at=?
        WHERE user_id=? AND scope=? AND idem_key=? AND status='pending'`)
        .run(serializeResult(st, body), Date.now(), req.userId, scopeKey, key);
      return info.changes > 0;
    };
    let finalized = false;
    const origJson = res.json.bind(res);
    res.json = (body) => {
      if (!finalized) {
        finalized = true;
        /* fix1299 已由业务事务内 finalize 落 done：不重复写（也不误删） */
        try {
          const row = db.prepare('SELECT status FROM xc_idem1289 WHERE user_id=? AND scope=? AND idem_key=?')
            .get(req.userId, scopeKey, key);
          if (row && row.status === 'done') return origJson(body);
        } catch {}
        const status = res.statusCode || 200;
        const failed = status >= 400 || (body && (body.ok === false || (body.code != null && body.code !== 0 && body.code !== '0')));
        try {
          if (failed) {
            db.prepare('DELETE FROM xc_idem1289 WHERE user_id=? AND scope=? AND idem_key=?')
              .run(req.userId, scopeKey, key);
          } else {
            db.prepare(`UPDATE xc_idem1289 SET status='done',result_json=?,updated_at=?
              WHERE user_id=? AND scope=? AND idem_key=?`)
              .run(serializeResult(status, body), Date.now(), req.userId, scopeKey, key); /* fix1297 不再截断JSON致回放空体 */
          }
        } catch {}
      }
      return origJson(body);
    };
    res.on('finish', () => {
      if (finalized) return;
      finalized = true;
      try {
        const row = db.prepare('SELECT status FROM xc_idem1289 WHERE user_id=? AND scope=? AND idem_key=?')
          .get(req.userId, scopeKey, key);
        if (row && row.status === 'done') return; /* fix1299 同事务已落库 */
        if ((res.statusCode || 200) >= 400) {
          db.prepare('DELETE FROM xc_idem1289 WHERE user_id=? AND scope=? AND idem_key=?')
            .run(req.userId, scopeKey, key);
        } else {
          db.prepare(`UPDATE xc_idem1289 SET status='done',result_json=?,updated_at=?
            WHERE user_id=? AND scope=? AND idem_key=?`)
            .run(JSON.stringify({ status: res.statusCode || 200, body: { ok: true } }), Date.now(), req.userId, scopeKey, key);
        }
      } catch {}
    });
    return next();
  };
}

module.exports = { canonical, fingerprintOf, conflictError, wrapResult, unwrapResult, assertFingerprint, keyOf, idemMiddleware };
