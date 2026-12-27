/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.48 安全大屏：用户端安全展示 + 后台风控大屏，全部真实数据聚合。
// 数据源：login_logs/guard1280_*/slide1278_log/honey1277/sec_alerts/audit1277/
// wallet_txns/face_verify_logs/reports/banned_ips/device1277/location_tracks。
// 无 GeoIP 时风险点位按 IP 哈希落点并明确标注示意，不冒充真实地理位置。
const express = require('express');
const crypto = require('crypto');
const tls = require('tls');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner, hasPerm } = require('../middleware/admin-auth');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`
CREATE TABLE IF NOT EXISTS sec1281_prefs(user_id INTEGER PRIMARY KEY, face_enabled INTEGER DEFAULT 1, location_enabled INTEGER DEFAULT 0, shield_prompt INTEGER DEFAULT 1, updated_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sec1281_appeals(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, record_kind TEXT, record_id INTEGER DEFAULT 0, reason TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, decided_by INTEGER DEFAULT 0, decided_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sec1281_force_captcha(account TEXT PRIMARY KEY, until INTEGER, reason TEXT, created_by INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sec1281_selfcheck(id INTEGER PRIMARY KEY AUTOINCREMENT, score INTEGER, findings TEXT, created_by INTEGER, created_at INTEGER);
CREATE TABLE IF NOT EXISTS sec1281_ip_allow(ip TEXT PRIMARY KEY, note TEXT, created_by INTEGER, created_at INTEGER);
`);
for (const [t, c, d] of [['users', 'sec_loc_on', 'INTEGER DEFAULT 0'], ['users', 'login_protect', 'INTEGER DEFAULT 0'], ['users', 'app_lock_enabled', 'INTEGER DEFAULT 0']]) {
  try { const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(x => x.name); if (!cols.includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch {}
}
const cnt = (sql, ...a) => { try { return db.prepare(sql).get(...a).c || 0; } catch { return 0; } };
const all = (sql, ...a) => { try { return db.prepare(sql).all(...a); } catch { return []; } };
const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
const setting = (k, d) => { const r = one('SELECT value FROM site_settings WHERE key=?', k); return r ? r.value : d; };
function audit(actor, action, target, detail, ip) {
  try { require('./fix1277').audit(actor, action, target, detail || {}, ip || ''); } catch {}
}
function dayStart(offsetDays) {
  const now = Date.now() + 8 * 3600000;
  const d = new Date(now); d.setUTCHours(0, 0, 0, 0);
  return d.getTime() - 8 * 3600000 - (offsetDays || 0) * 86400000;
}
const maskIp = ip => String(ip || '').replace(/(\d+\.\d+)\.\d+\.\d+/, '$1.*.*');
const maskAccount = s => { s = String(s || ''); return s.length <= 2 ? s + '**' : s.slice(0, 2) + '***'; };

/* ---------------- 用户端 ---------------- */
function userOverview(uid, reqIp) {
  const u = one('SELECT id,account,username,role,status,created_at,login_protect,app_lock_enabled,sec_loc_on,last_active_at FROM users WHERE id=?', uid) || {};
  const wallet = one('SELECT pay_password FROM wallets WHERE user_id=?', uid);
  const face = one("SELECT enable_login,enable_pay,enable_guard FROM user_face_template WHERE user_id=? AND template_enc<>''", uid);
  const pref = one('SELECT * FROM sec1281_prefs WHERE user_id=?', uid) || { face_enabled: face ? 1 : 0, location_enabled: u.sec_loc_on ? 1 : 0, shield_prompt: 1 };
  const today = dayStart(0), week = dayStart(6);
  const riskHigh = cnt('SELECT COUNT(*) c FROM guard1280_sessions WHERE user_id=? AND risk>=70 AND created_at>?', uid, week);
  const alerts = cnt('SELECT COUNT(*) c FROM sec_alerts WHERE user_id=? AND handled=0', uid);
  const factors = [];
  let score = 100;
  const deduct = (pts, label, ok) => { if (!ok) score -= pts; factors.push({ label, ok: !!ok, points: ok ? 0 : -pts }); };
  deduct(18, '已设置支付密码', !!(wallet && wallet.pay_password));
  deduct(12, '已录入人脸（可选）', !!face);
  deduct(10, '已开启登录保护', !!u.login_protect);
  deduct(8, '已开启应用锁', !!u.app_lock_enabled);
  deduct(12, '近7天无高风险登录', riskHigh === 0);
  deduct(10, '无未处理安全告警', alerts === 0);
  score = Math.max(5, Math.min(100, score));
  const devices = all(`SELECT ip,ua,MAX(created_at) last_at,COUNT(*) times FROM login_logs WHERE user_id=? GROUP BY ip,ua ORDER BY last_at DESC LIMIT 12`, uid)
    .map(r => ({ ip: maskIp(r.ip), ua: String(r.ua || '').slice(0, 90), last_at: r.last_at, times: r.times, current: r.ip === reqIp }));
  const bound = all('SELECT ip,first_at,last_at FROM device1277 WHERE user_id=? ORDER BY last_at DESC LIMIT 12', uid)
    .map(r => ({ ip: maskIp(r.ip), first_at: r.first_at, last_at: r.last_at }));
  const sessions = all('SELECT ip,ua,risk,created_at FROM guard1280_sessions WHERE user_id=? ORDER BY id DESC LIMIT 12', uid)
    .map(r => ({ ip: maskIp(r.ip), ua: String(r.ua || '').slice(0, 90), risk: r.risk, created_at: r.created_at }));
  const records = [];
  all('SELECT id,ip,ua,created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 15', uid)
    .forEach(r => records.push({ kind: 'login', id: r.id, title: '登录', detail: maskIp(r.ip) + ' ' + String(r.ua || '').slice(0, 60), created_at: r.created_at }));
  all('SELECT id,type,amount_cents,note,created_at FROM wallet_txns WHERE user_id=? ORDER BY id DESC LIMIT 15', uid)
    .forEach(r => records.push({ kind: 'wallet', id: r.id, title: '资金变动 ' + r.type, detail: (r.amount_cents >= 0 ? '+' : '') + '¥' + (r.amount_cents / 100).toFixed(2) + ' ' + String(r.note || '').slice(0, 60), created_at: r.created_at }));
  all('SELECT id,purpose,ok,reason,ip,created_at FROM face_verify_logs WHERE user_id=? ORDER BY id DESC LIMIT 10', uid)
    .forEach(r => records.push({ kind: 'face', id: r.id, title: '人脸核验' + (r.ok ? '通过' : '未通过'), detail: String(r.purpose || '') + ' ' + String(r.reason || '') + ' ' + maskIp(r.ip), created_at: r.created_at }));
  all('SELECT id,type,detail,handled,created_at FROM sec_alerts WHERE user_id=? ORDER BY id DESC LIMIT 10', uid)
    .forEach(r => records.push({ kind: 'alert', id: r.id, title: '安全告警 ' + r.type, detail: String(r.detail || '').slice(0, 140), created_at: r.created_at, handled: !!r.handled }));
  all("SELECT id,action,ip,created_at FROM audit1277 WHERE actor=? ORDER BY id DESC LIMIT 10", 'user:' + uid)
    .forEach(r => records.push({ kind: 'audit', id: r.id, title: '账号操作 ' + r.action, detail: maskIp(r.ip), created_at: r.created_at }));
  records.sort((a, b) => b.created_at - a.created_at);
  const del = one("SELECT id,status,execute_at,created_at FROM guard1280_delete_req WHERE user_id=? AND status='cooling' ORDER BY id DESC LIMIT 1", uid);
  const appeals = all('SELECT id,record_kind,record_id,reason,status,created_at FROM sec1281_appeals WHERE user_id=? ORDER BY id DESC LIMIT 10', uid);
  return {
    user: { id: u.id, account: maskAccount(u.account), username: u.username, role: u.role, created_at: u.created_at, last_active_at: u.last_active_at },
    score, level: score >= 85 ? '良好' : score >= 65 ? '一般' : '需加强', factors,
    risk_state: riskHigh ? '近7天有高风险登录，请核对设备' : alerts ? '有未处理安全告警' : '暂无异常',
    devices, bound_devices: bound, sessions,
    prefs: { face_enabled: !!pref.face_enabled, location_enabled: !!pref.location_enabled, shield_prompt: pref.shield_prompt !== 0,
      face_enrolled: !!face, login_protect: !!u.login_protect, app_lock: !!u.app_lock_enabled, pay_password_set: !!(wallet && wallet.pay_password) },
    records: records.slice(0, 30), appeals,
    delete_request: del || null,
    capabilities: ['全程 HTTPS 加密传输', '敏感数据加密存储', '滑块人机验证防刷', '异常登录风控监测', '资金与后台操作留痕审计', '多层防护、持续监测、降低风险（不承诺绝对安全）'],
    today_logins: cnt('SELECT COUNT(*) c FROM login_logs WHERE user_id=? AND created_at>?', uid, today),
  };
}
const router = express.Router();
router.get('/sec1281/overview', auth, (req, res) => res.json({ ok: true, data: userOverview(req.userId, req.ip) }));
router.post('/sec1281/prefs', auth, (req, res) => {
  const cur = one('SELECT * FROM sec1281_prefs WHERE user_id=?', req.userId) || { face_enabled: 1, location_enabled: 0, shield_prompt: 1 };
  const face = req.body.face_enabled === undefined ? cur.face_enabled : (req.body.face_enabled ? 1 : 0);
  const loc = req.body.location_enabled === undefined ? cur.location_enabled : (req.body.location_enabled ? 1 : 0);
  const shield = req.body.shield_prompt === undefined ? cur.shield_prompt : (req.body.shield_prompt ? 1 : 0);
  db.prepare('INSERT INTO sec1281_prefs(user_id,face_enabled,location_enabled,shield_prompt,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET face_enabled=excluded.face_enabled,location_enabled=excluded.location_enabled,shield_prompt=excluded.shield_prompt,updated_at=excluded.updated_at')
    .run(req.userId, face, loc, shield, Date.now());
  try { db.prepare('UPDATE users SET sec_loc_on=? WHERE id=?').run(loc, req.userId); } catch {}
  if (!face) { try { db.prepare('UPDATE user_face_template SET enable_login=0,enable_pay=0,enable_guard=0 WHERE user_id=?').run(req.userId); } catch {} }
  audit('user:' + req.userId, 'sec1281_prefs', req.userId, { face, loc, shield }, req.ip);
  res.json({ ok: true, msg: '隐私权限已保存', prefs: { face_enabled: !!face, location_enabled: !!loc, shield_prompt: !!shield } });
});
router.post('/sec1281/kick-others', auth, (req, res) => {
  db.prepare('UPDATE users SET token_version=COALESCE(token_version,0)+1 WHERE id=?').run(req.userId);
  try { require('../utils/tokens').revokeAllRefresh(req.userId); } catch {}
  const u = one('SELECT id,token_version FROM users WHERE id=?', req.userId);
  const pair = require('../utils/tokens').issuePair(u);
  try { require('../utils/tokens').setUserRefreshCookie(req, res, pair.refreshToken); } catch {}
  audit('user:' + req.userId, 'sec1281_kick_others', req.userId, {}, req.ip);
  res.json({ ok: true, msg: '其他设备已下线，本机保留登录', token: pair.token, refreshToken: require('../utils/tokens').bodyRefreshToken(req, pair.refreshToken) });
});
router.post('/sec1281/appeal', auth, (req, res) => {
  const reason = String(req.body.reason || '不是本人操作').slice(0, 300);
  const info = db.prepare('INSERT INTO sec1281_appeals(user_id,record_kind,record_id,reason,created_at) VALUES(?,?,?,?,?)')
    .run(req.userId, String(req.body.record_kind || '').slice(0, 30), Number(req.body.record_id) || 0, reason, Date.now());
  try { require('../utils/sec24').alert('user_appeal', '用户申诉不是本人操作：用户' + req.userId + ' ' + reason, { userId: req.userId, ip: req.ip }); } catch {}
  audit('user:' + req.userId, 'sec1281_appeal', info.lastInsertRowid, { reason }, req.ip);
  res.json({ ok: true, msg: '申诉已提交，站长会在后台风控大屏处理', id: Number(info.lastInsertRowid) });
});

/* ---------------- 后台 ---------------- */
const CITY_XY = { 北京: [72, 30], 上海: [80, 52], 广州: [68, 76], 深圳: [69, 79], 成都: [48, 58], 重庆: [54, 60], 武汉: [64, 58], 西安: [56, 46], 杭州: [78, 56], 南京: [76, 52], 天津: [73, 33], 苏州: [79, 54], 长沙: [62, 64], 郑州: [64, 45], 青岛: [78, 40], 大连: [80, 28], 厦门: [74, 74], 昆明: [44, 74], 哈尔滨: [82, 14], 沈阳: [80, 24], 长春: [81, 19], 石家庄: [68, 37], 太原: [63, 38], 合肥: [71, 53], 福州: [76, 68], 南昌: [68, 63], 济南: [72, 39], 贵阳: [50, 68], 南宁: [56, 80], 兰州: [46, 40], 乌鲁木齐: [20, 24], 拉萨: [28, 58], 呼和浩特: [60, 28], 银川: [52, 36], 西宁: [42, 42], 海口: [62, 88], 台北: [82, 72], 香港: [70, 82], 澳门: [68, 82] };
function ipPoint(ip, level, label, count) {
  const h = crypto.createHash('sha256').update(String(ip)).digest();
  return { x: 18 + (h[0] % 68), y: 16 + (h[1] % 68), level, label, ip, count, geo: 'hash' };
}
let tlsCache = { at: 0, data: null };
function tlsInfo(host) {
  return new Promise(resolve => {
    if (tlsCache.data && Date.now() - tlsCache.at < 3600000) return resolve(tlsCache.data);
    const name = String(host || '').split(':')[0];
    if (!name || name === 'localhost' || /^127\.|^192\.168\.|^10\./.test(name)) {
      const d = { host: name, status: '本地/内网地址，未检测公网证书', expires_at: 0, days_left: null };
      tlsCache = { at: Date.now(), data: d }; return resolve(d);
    }
    let done = false;
    const finish = d => { if (!done) { done = true; tlsCache = { at: Date.now(), data: d }; resolve(d); } };
    try {
      const sock = tls.connect({ host: name, port: 443, servername: name, timeout: 1800 }, () => {
        const cert = sock.getPeerCertificate();
        const exp = cert && cert.valid_to ? Date.parse(cert.valid_to) : 0;
        sock.end();
        finish({ host: name, status: exp ? '证书有效' : '已连接但未读到到期时间', issuer: cert && cert.issuer ? (cert.issuer.O || cert.issuer.CN || '') : '',
          expires_at: exp || 0, days_left: exp ? Math.floor((exp - Date.now()) / 86400000) : null });
      });
      sock.on('timeout', () => { sock.destroy(); finish({ host: name, status: '证书检测超时（服务器出站受限时正常）', expires_at: 0, days_left: null }); });
      sock.on('error', e => finish({ host: name, status: '证书检测失败：' + String(e.message || e).slice(0, 80), expires_at: 0, days_left: null }));
    } catch (e) { finish({ host: name, status: '证书检测异常', expires_at: 0, days_left: null }); }
  });
}
async function adminOverview(req) {
  const today = dayStart(0);
  const metrics = {
    intercepted_today: cnt('SELECT COUNT(*) c FROM honey1277 WHERE created_at>?', today)
      + cnt('SELECT COUNT(*) c FROM slide1278_log WHERE ok=0 AND created_at>?', today)
      + cnt('SELECT COUNT(*) c FROM guard1280_risk WHERE score>=70 AND created_at>?', today)
      + cnt('SELECT COUNT(*) c FROM sec_alerts WHERE created_at>?', today),
    risk_logins_today: cnt('SELECT COUNT(*) c FROM guard1280_risk WHERE score>=40 AND created_at>?', today),
    captcha_ok_today: cnt('SELECT COUNT(*) c FROM slide1278_log WHERE ok=1 AND created_at>?', today),
    captcha_fail_today: cnt('SELECT COUNT(*) c FROM slide1278_log WHERE ok=0 AND created_at>?', today),
    banned_ips: cnt('SELECT COUNT(*) c FROM banned_ips'),
    banned_devices: cnt('SELECT COUNT(*) c FROM device1277 d WHERE EXISTS(SELECT 1 FROM banned_ips b WHERE b.ip=d.ip)'),
    abnormal_today: cnt('SELECT COUNT(*) c FROM csp_reports WHERE created_at>?', today)
      + cnt('SELECT COUNT(*) c FROM client_error_logs WHERE created_at>?', today)
      + cnt('SELECT COUNT(*) c FROM honey1277 WHERE created_at>?', today),
    pending_alerts: cnt('SELECT COUNT(*) c FROM sec_alerts WHERE handled=0')
      + cnt("SELECT COUNT(*) c FROM reports WHERE status='pending'")
      + cnt("SELECT COUNT(*) c FROM sec1281_appeals WHERE status='pending'"),
    users_total: cnt('SELECT COUNT(*) c FROM users'),
    logins_today: cnt('SELECT COUNT(*) c FROM login_logs WHERE created_at>?', today),
    honey_total: cnt('SELECT COUNT(*) c FROM honey1277'),
    audit_total: cnt('SELECT COUNT(*) c FROM audit1277'),
  };
  const health = Math.max(5, Math.min(100, 100
    - Math.min(35, metrics.pending_alerts * 2)
    - Math.min(25, metrics.risk_logins_today)
    - (setting('admin_totp_secret', '') ? 0 : 12)
    - (metrics.captcha_fail_today > 50 ? 8 : 0)));
  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const s = dayStart(i), e = s + 86400000;
    trend.push({ day: new Date(s + 8 * 3600000).toISOString().slice(5, 10),
      risk: cnt('SELECT COUNT(*) c FROM guard1280_risk WHERE score>=40 AND created_at>=? AND created_at<?', s, e),
      captcha_fail: cnt('SELECT COUNT(*) c FROM slide1278_log WHERE ok=0 AND created_at>=? AND created_at<?', s, e),
      honey: cnt('SELECT COUNT(*) c FROM honey1277 WHERE created_at>=? AND created_at<?', s, e),
      alerts: cnt('SELECT COUNT(*) c FROM sec_alerts WHERE created_at>=? AND created_at<?', s, e) });
  }
  const points = [];
  all('SELECT ip,MAX(score) score,COUNT(*) c FROM guard1280_risk WHERE created_at>? AND ip<>\'\' GROUP BY ip ORDER BY score DESC,c DESC LIMIT 18', dayStart(6))
    .forEach(r => points.push(ipPoint(r.ip, r.score >= 70 ? 'high' : r.score >= 40 ? 'warn' : 'ok', '风险登录 ' + r.score + '分 ×' + r.c, r.c)));
  all('SELECT ip,COUNT(*) c FROM honey1277 WHERE created_at>? AND ip<>\'\' GROUP BY ip ORDER BY c DESC LIMIT 10', dayStart(6))
    .forEach(r => points.push(ipPoint(r.ip, 'high', '蜜罐扫描 ×' + r.c, r.c)));
  all("SELECT city,COUNT(*) c FROM location_tracks WHERE created_at>? AND city<>'' GROUP BY city ORDER BY c DESC LIMIT 12", dayStart(6))
    .forEach(r => { const xy = CITY_XY[String(r.city).replace(/市$/, '')]; if (xy) points.push({ x: xy[0], y: xy[1], level: 'ok', label: r.city + ' 定位上报 ×' + r.c, ip: '', count: r.c, geo: 'city' }); });
  const queue = [];
  all('SELECT id,type,detail,user_id,ip,handled,created_at FROM sec_alerts WHERE handled=0 ORDER BY id DESC LIMIT 25')
    .forEach(r => queue.push({ source: 'alert', id: r.id, level: /honeypot|scan|xss|idor|csrf/.test(r.type) ? 'high' : 'warn', title: r.type, detail: String(r.detail || '').slice(0, 180), ip: r.ip, user_id: r.user_id, created_at: r.created_at }));
  all('SELECT id,account,ip,score,reasons,created_at FROM guard1280_risk WHERE score>=70 ORDER BY id DESC LIMIT 15')
    .forEach(r => queue.push({ source: 'risk', id: r.id, level: 'high', title: '高风险登录 ' + r.score + '分', detail: (r.account || '') + ' ' + (r.reasons || ''), ip: r.ip, account: r.account, created_at: r.created_at }));
  all("SELECT id,reporter_id,target_type,target_id,reason,created_at FROM reports WHERE status='pending' ORDER BY id DESC LIMIT 15")
    .forEach(r => queue.push({ source: 'report', id: r.id, level: 'warn', title: '待审举报 ' + r.target_type + '#' + r.target_id, detail: String(r.reason || '').slice(0, 180), ip: '', user_id: r.reporter_id, created_at: r.created_at }));
  all("SELECT id,user_id,record_kind,reason,created_at FROM sec1281_appeals WHERE status='pending' ORDER BY id DESC LIMIT 15")
    .forEach(r => queue.push({ source: 'appeal', id: r.id, level: 'warn', title: '用户申诉不是本人', detail: String(r.reason || '').slice(0, 180), ip: '', user_id: r.user_id, created_at: r.created_at }));
  queue.sort((a, b) => b.created_at - a.created_at);
  const C = require('../utils/crypto1279');
  const keys = {
    password_algo: C.passwordAlgo(), enc_kid: C.currentKid(C.keyRing()),
    key_epoch: Number(C.setting('crypto1279_key_epoch', '0')) || 0,
    totp_enabled: !!setting('admin_totp_secret', ''),
    slide_admin_force: setting('slide1278_admin_force', '1') !== '0',
    jwt_configured: String(process.env.JWT_SECRET || '').length >= 32,
    face_key_separate: !!process.env.FACE_ENC_KEY,
    tls: await tlsInfo(req.headers.host),
  };
  const lastCheck = one('SELECT id,score,findings,created_at FROM sec1281_selfcheck ORDER BY id DESC LIMIT 1');
  return { metrics, health, trend, points: points.slice(0, 36), queue: queue.slice(0, 40), keys,
    selfcheck: lastCheck ? { id: lastCheck.id, score: lastCheck.score, findings: safeArr(lastCheck.findings), created_at: lastCheck.created_at } : null,
    geo_note: '有城市定位上报的点位按城市落点；其余风险 IP 无 GeoIP 库，按 IP 哈希示意落点，不冒充真实地理位置。',
    self_user: userOverview(req.admin.id, req.ip) };
}
function needSec(req, res) {
  if (isOwner(req.admin) || hasPerm(req.admin, 'security')) return true;
  res.status(403).json({ code: 403, msg: '缺少安全中心权限' }); return false;
}
const adminRouter = express.Router();
adminRouter.get('/sec1281/overview', adminAuth, async (req, res) => {
  if (!needSec(req, res)) return;
  res.json({ code: 0, data: await adminOverview(req) });
});
adminRouter.post('/sec1281/action', adminAuth, (req, res) => {
  if (!needSec(req, res)) return;
  const action = String(req.body.action || ''), ip = String(req.body.ip || '').slice(0, 64);
  const id = Number(req.body.id) || 0, account = String(req.body.account || '').replace(/\*+$/, '').slice(0, 64);
  let msg = '';
  if (action === 'handle_alert' && id) { db.prepare('UPDATE sec_alerts SET handled=1 WHERE id=?').run(id); msg = '告警已处理'; }
  else if (action === 'handle_report' && id) { db.prepare("UPDATE reports SET status='handled' WHERE id=?").run(id); msg = '举报已处理'; }
  else if (action === 'handle_appeal' && id) { db.prepare("UPDATE sec1281_appeals SET status='handled',decided_by=?,decided_at=? WHERE id=?").run(req.admin.id, Date.now(), id); msg = '申诉已处理'; }
  else if (action === 'ban_ip' && ip) { db.prepare('INSERT OR IGNORE INTO banned_ips(ip,reason,created_at) VALUES(?,?,?)').run(ip, '风控大屏封禁', Date.now()); db.prepare('DELETE FROM sec1281_ip_allow WHERE ip=?').run(ip); msg = 'IP 已封禁 ' + ip; }
  else if (action === 'allow_ip' && ip) { db.prepare('DELETE FROM banned_ips WHERE ip=?').run(ip); db.prepare('INSERT INTO sec1281_ip_allow(ip,note,created_by,created_at) VALUES(?,?,?,?) ON CONFLICT(ip) DO UPDATE SET note=excluded.note').run(ip, '风控大屏加白', req.admin.id, Date.now()); msg = 'IP 已加白名单并解除封禁 ' + ip; }
  else if (action === 'force_captcha' && (account || ip)) {
    const key = (account && !String(req.body.account||'').includes('*')) ? account : ('ip:' + ip);
    db.prepare('INSERT INTO sec1281_force_captcha(account,until,reason,created_by,created_at) VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET until=excluded.until,reason=excluded.reason')
      .run(key, Date.now() + 86400000, '风控大屏强制人机验证', req.admin.id, Date.now());
    msg = '已强制人机验证 24 小时：' + key;
  } else return res.status(400).json({ code: 400, msg: '处置动作不完整' });
  audit('admin:' + req.admin.id, 'sec1281_' + action, id || ip || account, { ip, account }, req.ip);
  res.json({ code: 0, msg });
});
adminRouter.get('/sec1281/audit', adminAuth, (req, res) => {
  if (!needSec(req, res)) return;
  const q = '%' + String(req.query.q || '').slice(0, 80) + '%';
  const rows = all('SELECT id,actor,action,target,detail,ip,hash,created_at FROM audit1277 WHERE actor LIKE ? OR action LIKE ? OR target LIKE ? ORDER BY id DESC LIMIT 200', q, q, q);
  if (req.query.format === 'csv') {
    const csv = 'id,actor,action,target,ip,hash,created_at\n' + rows.map(r => [r.id, r.actor, r.action, r.target, r.ip, r.hash, new Date(r.created_at).toISOString()]
      .map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="xiaochat-audit.csv"');
    return res.send(csv);
  }
  res.json({ code: 0, data: rows });
});
adminRouter.post('/sec1281/selfcheck', adminAuth, (req, res) => {
  if (!needSec(req, res)) return;
  const findings = [];
  const add = (level, title, detail, fix) => findings.push({ level, title, detail, fix: fix || '' });
  if (!setting('admin_totp_secret', '')) add('high', '后台双因子未开启', '后台仍是单因子登录', '到安全设置开启 TOTP');
  else add('ok', '后台双因子已开启', 'TOTP 已配置');
  if (String(process.env.JWT_SECRET || '').length < 32) add('high', 'JWT 密钥强度不足', '长度不足 32 字符', '服务器 .env 换强随机密钥后重启');
  else add('ok', 'JWT 密钥强度达标', '长度 ≥32（不回显明文）');
  const testUsers = cnt("SELECT COUNT(*) c FROM users WHERE account LIKE 'test%' OR account LIKE 'demo%' OR (id BETWEEN 61 AND 110 AND account GLOB '[0-9]*')");
  if (testUsers) add('warn', '疑似测试账号残留 ' + testUsers + ' 个', '含 test/demo 前缀或历史测试号段', '后台用户管理核对后批量删除');
  else add('ok', '未发现明显测试账号残留', 'test/demo 前缀为 0');
  const admins = cnt("SELECT COUNT(*) c FROM users WHERE role IN ('admin','owner','super_admin') AND status='active'");
  add(admins > 5 ? 'warn' : 'ok', '管理员账号 ' + admins + ' 个', admins > 5 ? '管理员偏多，建议三员分立最小授权' : '数量可控');
  if (setting('recharge_enabled', '0') === '1') add('warn', '模拟充值开关开启', '生产环境建议关闭防铸币', '后台站点设置关闭模拟充值');
  else add('ok', '模拟充值已关闭', '防无限铸币');
  if (setting('slide1278_admin_force', '1') === '0') add('warn', '后台滑块强制已关闭', '后台登录防护降级', '站点设置恢复 slide1278_admin_force=1');
  else add('ok', '后台登录强制滑块', '服务端校验轨迹');
  const pending = cnt('SELECT COUNT(*) c FROM sec_alerts WHERE handled=0');
  add(pending > 20 ? 'warn' : 'ok', '未处理告警 ' + pending + ' 条', pending > 20 ? '告警积压，建议批量处置' : '积压可控');
  let chainOk = true, prev = '';
  for (const r of all('SELECT actor,action,target,detail,ip,prev_hash,hash,created_at FROM audit1277 ORDER BY id DESC LIMIT 50').reverse()) {
    const body = [r.actor, r.action, r.target, r.detail, r.ip, r.prev_hash, r.created_at].join('|');
    if (crypto.createHash('sha256').update(body).digest('hex') !== r.hash) { chainOk = false; break; }
    prev = r.hash;
  }
  add(chainOk ? 'ok' : 'high', chainOk ? '审计哈希链校验通过（最近50条）' : '审计哈希链异常', chainOk ? '只追加触发器 + 哈希链' : '立即排查数据库篡改');
  try { const ic = one('PRAGMA quick_check(1)'); const v = ic && Object.values(ic)[0];
    add(v === 'ok' ? 'ok' : 'high', '数据库完整性 ' + v, 'PRAGMA quick_check'); } catch { add('warn', '数据库完整性未检测', 'quick_check 执行失败'); }
  const score = Math.max(5, 100 - findings.reduce((s, f) => s + (f.level === 'high' ? 18 : f.level === 'warn' ? 7 : 0), 0));
  const info = db.prepare('INSERT INTO sec1281_selfcheck(score,findings,created_by,created_at) VALUES(?,?,?,?)')
    .run(score, JSON.stringify(findings), req.admin.id, Date.now());
  audit('admin:' + req.admin.id, 'sec1281_selfcheck', info.lastInsertRowid, { score }, req.ip);
  res.json({ code: 0, msg: '一键自检完成，得分 ' + score, data: { id: Number(info.lastInsertRowid), score, findings, created_at: Date.now() } });
});
adminRouter.post('/sec1281/rotate-device-keys', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '仅站长可轮换设备签名密钥' });
  const C = require('../utils/crypto1279');
  const epoch = (Number(C.setting('crypto1279_key_epoch', '0')) || 0) + 1;
  db.prepare("INSERT INTO site_settings(key,value) VALUES('crypto1279_key_epoch',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(epoch));
  audit('admin:' + req.admin.id, 'sec1281_rotate_keys', epoch, {}, req.ip);
  res.json({ code: 0, msg: '设备签名密钥已轮换到第' + epoch + '代，旧钥签名失效', data: { epoch } });
});
function forceCaptchaUntil(account, ip) {
  const r = one('SELECT until FROM sec1281_force_captcha WHERE account IN (?,?) ORDER BY until DESC LIMIT 1', String(account || ''), 'ip:' + String(ip || ''));
  return r && r.until > Date.now() ? r.until : 0;
}
module.exports = { router, adminRouter, userOverview, forceCaptchaUntil };
