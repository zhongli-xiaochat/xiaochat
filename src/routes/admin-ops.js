/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// (R17) 后台运维增强：一键管理网站 / 异常中心 / 用户兴趣画像与标签 / 批量通知与发金币 /
//       数据导出 / 系统监控 / 敏感词命中 / 注册留存漏斗。挂 /admin/api/ops（须在 admin 主路由前）。
const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const { parseBigIntValue: parseBig1295, clampSafeNumber: clampSafe1295, bigIntText: bigText1295 } = require('../utils/bigint1295');
const { adminAuth, hasPerm, isOwner, permDeniedMsg } = require('../middleware/admin-auth');
const { writeLog } = require('../utils/admin-log');
const exceptions = require('../utils/exceptions');
const { idemMiddleware } = require('../utils/idempotency1289');

const router = express.Router();
const root = path.join(__dirname, '..', '..');
const ok = (res, data) => res.json({ code: 0, msg: '操作成功', data });

db.exec(`CREATE TABLE IF NOT EXISTS user_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, tag TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'auto', score INTEGER DEFAULT 0,
  created_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(user_id, tag, source)
);
CREATE INDEX IF NOT EXISTS idx_user_tags_user ON user_tags(user_id);
CREATE TABLE IF NOT EXISTS user_profile_cache (
  user_id INTEGER PRIMARY KEY, data TEXT NOT NULL, computed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sensitive_hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL, user_id INTEGER DEFAULT 0, scene TEXT DEFAULT '',
  excerpt TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sensitive_hits_at ON sensitive_hits(created_at);`);

/* 权限：画像/标签/敏感词命中需 users 或 content；一键管理/异常/导出需 system；站长全通 */
function needPerm(...perms) {
  return (req, res, next) => {
    if (isOwner(req.admin) || perms.some(p => hasPerm(req.admin, p))) return next();
    return res.status(403).json({ code: 403, msg: permDeniedMsg(perms[0]), perm: perms[0] });
  };
}
const needSystem = needPerm('system');
const needUsers = needPerm('users', 'system');
const needWallet = needPerm('wallet'); // v1.18.9 去 system 兜底 // (v1.15.2) 发币归钱包权限

function getSetting(key, def) {
  const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key);
  return r ? r.value : def;
}
function setSetting(key, value) {
  db.prepare("INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value));
}
const pageOf = req => {
  const p = parseInt(req.query.page || '1'), s = parseInt(req.query.size || '20');
  return { page: Number.isFinite(p) ? Math.max(1, p) : 1, size: Number.isFinite(s) ? Math.min(200, Math.max(1, s)) : 20 };
};

/* ================= 用户兴趣画像 ================= */
// 话题分类词典：从用户自己发出的文本消息里统计命中，算分类得分与高频词
const TOPIC_DICT = {
  '游戏': ['游戏', '王者', '原神', '吃鸡', '英雄联盟', 'lol', 'steam', '抽卡', '副本', '排位', '上分', '开黑', '手游', '电竞', '皮肤', '氪金', '原神', '崩坏', 'minecraft', '我的世界'],
  '学习': ['学习', '考试', '作业', '数学', '英语', '语文', '物理', '化学', '复习', '背单词', '考研', '高考', '上课', '老师', '题目', '公式', '单词', '读书', '笔记'],
  '情感': ['喜欢', '爱你', '想你', '表白', '分手', '对象', '女朋友', '男朋友', '结婚', '恋爱', '心动', '暧昧', '约会', '抱抱', '亲亲', '老婆', '老公'],
  '购物': ['买', '购物', '淘宝', '京东', '拼多多', '快递', '下单', '优惠', '打折', '价格', '多少钱', '包邮', '退款', '商家', '商品', '外卖', '点餐'],
  '工作': ['工作', '加班', '老板', '同事', '工资', '项目', '开会', '上班', '下班', '面试', '简历', '公司', '客户', '方案', '汇报', '出差'],
  '美食': ['好吃', '火锅', '烧烤', '奶茶', '咖啡', '蛋糕', '做饭', '菜谱', '餐厅', '小吃', '零食', '水果', '啤酒', '夜宵', '早餐', '晚餐'],
  '运动': ['跑步', '健身', '篮球', '足球', '游泳', '羽毛球', '瑜伽', '减肥', '锻炼', '骑行', '爬山', '比赛', '球场', '马拉松'],
  '音乐影视': ['音乐', '歌曲', '电影', '电视剧', '追剧', '动漫', '综艺', '演唱会', '歌手', '专辑', '视频', '直播', '小说', '漫画'],
  '科技': ['手机', '电脑', '编程', '代码', '软件', 'ai', '人工智能', '芯片', '数码', '相机', '耳机', '系统', '程序', '网站', '服务器'],
  '金融': ['股票', '基金', '理财', '投资', '贷款', '利息', '存款', '红包', '转账', '钱包', '赚钱', '收益', '行情', '涨停'],
};
const STOP_BIGRAM = new Set(['我们', '你们', '他们', '这个', '那个', '什么', '怎么', '就是', '不是', '没有', '可以', '现在', '今天', '明天', '昨天', '知道', '觉得', '真的', '还是', '已经', '因为', '所以', '但是', '如果', '然后', '这样', '那样', '一个', '一下', '一点', '有点', '哈哈', '嘿嘿', '好的', '好吧', '嗯嗯', '哦哦', '是的', '对的', '我的', '你的', '他的', '她的', '自己', '大家', '时候', '事情', '东西', '感觉', '应该', '可能', '需要', '想要', '还有', '也是', '都是', '不会', '不能', '不要', '不用', '没事', '没关系']);

function computeProfile(uid) {
  const u = db.prepare('SELECT id, account, username, role, status, vip_level, vip_until, growth_value, created_at, last_active_at, signature, location, gender FROM users WHERE id=?').get(uid);
  if (!u) return null;
  const now = Date.now();
  const cnt = (sql, ...a) => { try { return db.prepare(sql).get(...a).c; } catch { return 0; } };
  const msgs = cnt('SELECT COUNT(*) c FROM messages WHERE from_id=?', uid);
  const textMsgs = db.prepare("SELECT content, created_at FROM messages WHERE from_id=? AND type='text' AND content IS NOT NULL ORDER BY id DESC LIMIT 2000").all(uid);
  const moments = cnt('SELECT COUNT(*) c FROM moments WHERE user_id=?', uid);
  const logins = cnt('SELECT COUNT(*) c FROM login_logs WHERE user_id=?', uid);
  const friends = cnt('SELECT COUNT(*) c FROM friends WHERE user_id=?', uid);
  const groups = cnt('SELECT COUNT(*) c FROM group_members WHERE user_id=?', uid);
  const checkins = cnt('SELECT COUNT(*) c FROM checkins WHERE user_id=?', uid);
  const spent = (() => { try { return db.prepare('SELECT COALESCE(SUM(-amount_cents),0) s FROM wallet_txns WHERE user_id=? AND amount_cents<0').get(uid).s; } catch { return 0; } })();
  const balance = (() => { try { const w = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(uid); return w ? w.balance_cents : 0; } catch { return 0; } })();

  // 话题分类打分 + 高频词（词典词 + 中文二元组）
  const topicScore = {}, wordCount = {};
  for (const m of textMsgs) {
    const t = String(m.content || '').toLowerCase();
    for (const [topic, words] of Object.entries(TOPIC_DICT)) {
      for (const w of words) {
        let i = t.indexOf(w), hit = 0;
        while (i >= 0 && hit < 3) { hit++; i = t.indexOf(w, i + w.length); }
        if (hit) { topicScore[topic] = (topicScore[topic] || 0) + hit; wordCount[w] = (wordCount[w] || 0) + hit; }
      }
    }
    const han = t.replace(/[^一-鿿]/g, ' ');
    for (const seg of han.split(/\s+/)) {
      for (let i = 0; i + 2 <= seg.length; i++) {
        const bg = seg.slice(i, i + 2);
        if (!STOP_BIGRAM.has(bg)) wordCount[bg] = (wordCount[bg] || 0) + 1;
      }
    }
  }
  const topics = Object.entries(topicScore).map(([name, score]) => ({ name, score })).sort((a, b) => b.score - a.score);
  const keywords = Object.entries(wordCount).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([word, count]) => ({ word, count }));

  // 活跃时段（消息 + 登录的小时分布）
  const hours = new Array(24).fill(0);
  for (const m of textMsgs) hours[new Date(m.created_at).getHours()]++;
  try {
    for (const r of db.prepare('SELECT created_at FROM login_logs WHERE user_id=? ORDER BY id DESC LIMIT 500').all(uid)) hours[new Date(r.created_at).getHours()]++;
  } catch {}
  const hourTotal = hours.reduce((a, b) => a + b, 0);
  const nightShare = hourTotal ? (hours[0] + hours[1] + hours[2] + hours[3] + hours[4] + hours[5]) / hourTotal : 0;
  const morningShare = hourTotal ? (hours[5] + hours[6] + hours[7] + hours[8]) / hourTotal : 0;
  let peakHour = -1, peakVal = 0;
  hours.forEach((v, h) => { if (v > peakVal) { peakVal = v; peakHour = h; } });

  // 常用功能（daily_activity 打点，没有则用行为计数推断）
  let features = [];
  try {
    features = db.prepare('SELECT feature, COUNT(*) c FROM daily_activity WHERE user_id=? GROUP BY feature ORDER BY c DESC LIMIT 8').all(uid)
      .map(r => ({ name: r.feature, count: r.c }));
  } catch {}
  if (!features.length) {
    features = [
      { name: '聊天', count: msgs }, { name: '动态', count: moments },
      { name: '签到', count: checkins }, { name: '群聊', count: groups },
    ].filter(f => f.count > 0).sort((a, b) => b.count - a.count);
  }
  const activeDays = (() => { try { return db.prepare('SELECT COUNT(DISTINCT day) c FROM daily_activity WHERE user_id=?').get(uid).c; } catch { return 0; } })();

  // 自动标签
  const tags = [];
  const addTag = (tag, score) => tags.push({ tag, score: score || 0 });
  const topTopic = topics[0];
  if (topTopic && topTopic.score >= 5) addTag(topTopic.name + '爱好者', topTopic.score);
  if (topics[1] && topics[1].score >= 8) addTag(topics[1].name + '爱好者', topics[1].score);
  if (nightShare >= 0.25 && hourTotal >= 20) addTag('夜猫子', Math.round(nightShare * 100));
  if (morningShare >= 0.3 && hourTotal >= 20) addTag('早起鸟', Math.round(morningShare * 100));
  if (spent >= 50000) addTag('高消费', Math.round(spent / 100));
  if (msgs >= 500) addTag('话痨活跃', msgs);
  else if (msgs >= 100) addTag('活跃用户', msgs);
  const regDays = u.created_at ? (now - u.created_at) / 86400000 : 0;
  if (msgs < 10 && regDays > 30) addTag('潜水用户', Math.round(regDays));
  if (regDays <= 7) addTag('新用户', Math.round(regDays));
  if (regDays >= 365) addTag('老用户', Math.round(regDays));
  if (friends >= 20) addTag('社交达人', friends);
  if (groups >= 5) addTag('群聊活跃', groups);
  if (moments >= 20) addTag('动态达人', moments);
  if (checkins >= 30) addTag('签到达人', checkins);
  if ((u.vip_level || 0) >= 2) addTag('SVIP会员', 2);
  else if ((u.vip_level || 0) >= 1) addTag('VIP会员', 1);
  if (u.status === 'banned') addTag('已封禁', 0);
  if (u.last_active_at && now - u.last_active_at > 30 * 86400000) addTag('流失风险', Math.round((now - u.last_active_at) / 86400000));

  const data = {
    user: u, msgs, textSampled: textMsgs.length, moments, logins, friends, groups, checkins,
    spent_cents: spent, balance_cents: balance, activeDays,
    topics, keywords, hours, peakHour, features, autoTags: tags,
    computed_at: now,
  };
  db.prepare('INSERT INTO user_profile_cache(user_id, data, computed_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, computed_at=excluded.computed_at')
    .run(uid, JSON.stringify(data), now);
  // 自动标签落库（先清旧 auto，manual 不动）
  db.prepare("DELETE FROM user_tags WHERE user_id=? AND source='auto'").run(uid);
  const ins = db.prepare("INSERT OR IGNORE INTO user_tags(user_id, tag, source, score, created_at) VALUES (?,?,'auto',?,?)");
  for (const t of tags) ins.run(uid, t.tag, t.score, now);
  return data;
}

function tagsOf(uid) {
  return db.prepare('SELECT id, tag, source, score, created_at FROM user_tags WHERE user_id=? ORDER BY source DESC, score DESC, id').all(uid);
}

/* 画像：优先读缓存（6 小时内），?refresh=1 强制重算；查看写审计 */
router.get('/users/:id/profile', adminAuth, needUsers, (req, res) => {
  const uid = Number(req.params.id);
  if (!Number.isInteger(uid) || uid <= 0) return res.status(400).json({ code: 400, msg: '用户 ID 不合法' });
  let data = null;
  if (req.query.refresh !== '1') {
    const c = db.prepare('SELECT data, computed_at FROM user_profile_cache WHERE user_id=?').get(uid);
    if (c && Date.now() - c.computed_at < 6 * 3600000) { try { data = JSON.parse(c.data); } catch {} }
  }
  if (!data) data = computeProfile(uid);
  if (!data) return res.status(404).json({ code: 404, msg: '用户不存在' });
  writeLog(req.admin.id, 'view_user_profile', 'user', uid, {}, req.ip);
  ok(res, { ...data, tags: tagsOf(uid) });
});
router.post('/users/:id/profile/recompute', adminAuth, needUsers, (req, res) => {
  const uid = Number(req.params.id);
  const data = computeProfile(uid);
  if (!data) return res.status(404).json({ code: 404, msg: '用户不存在' });
  writeLog(req.admin.id, 'recompute_user_profile', 'user', uid, {}, req.ip);
  ok(res, { ...data, tags: tagsOf(uid) });
});
/* 全量批量计算（后台任务 + 进度轮询） */
let profileJob = null;
router.post('/profile/recompute-all', adminAuth, needUsers, (req, res) => {
  if (profileJob && profileJob.running) return ok(res, profileJob);
  const ids = db.prepare('SELECT id FROM users ORDER BY id').all().map(r => r.id);
  profileJob = { running: true, total: ids.length, done: 0, started_at: Date.now(), finished_at: 0 };
  writeLog(req.admin.id, 'recompute_all_profiles', 'system', 0, { total: ids.length }, req.ip);
  let i = 0;
  const step = () => {
    const t0 = Date.now();
    while (i < ids.length && Date.now() - t0 < 200) { try { computeProfile(ids[i]); } catch {} i++; profileJob.done = i; }
    if (i < ids.length) setImmediate(step);
    else { profileJob.running = false; profileJob.finished_at = Date.now(); }
  };
  setImmediate(step);
  ok(res, profileJob);
});
router.get('/profile/recompute-all', adminAuth, needUsers, (req, res) => ok(res, profileJob || { running: false, total: 0, done: 0 }));

/* 手动标签增删 */
router.post('/users/:id/tags', adminAuth, needUsers, (req, res) => {
  const uid = Number(req.params.id);
  const tag = String((req.body || {}).tag || '').trim().slice(0, 20);
  if (!tag) return res.status(400).json({ code: 400, msg: '标签不能为空' });
  if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid)) return res.status(404).json({ code: 404, msg: '用户不存在' });
  db.prepare("INSERT OR IGNORE INTO user_tags(user_id, tag, source, score, created_by, created_at) VALUES (?,?,'manual',0,?,?)")
    .run(uid, tag, req.admin.id, Date.now());
  writeLog(req.admin.id, 'add_user_tag', 'user', uid, { tag }, req.ip);
  ok(res, { tags: tagsOf(uid) });
});
router.delete('/users/:id/tags/:tagId', adminAuth, needUsers, (req, res) => {
  const uid = Number(req.params.id), tagId = Number(req.params.tagId);
  const row = db.prepare('SELECT tag, source FROM user_tags WHERE id=? AND user_id=?').get(tagId, uid);
  if (row) {
    db.prepare('DELETE FROM user_tags WHERE id=?').run(tagId);
    writeLog(req.admin.id, 'del_user_tag', 'user', uid, row, req.ip);
  }
  ok(res, { tags: tagsOf(uid) });
});

/* ================= 一键管理网站 ================= */
function diskInfo() {
  try {
    const st = fs.statfsSync(root);
    return { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
  } catch { return { total: 0, free: 0 }; }
}
function dbSize() {
  try { return fs.statSync(path.join(root, 'data/chat.db')).size; } catch { return 0; }
}
function monitorSnapshot() {
  const mem = process.memoryUsage();
  const disk = diskInfo();
  let online = 0;
  try { online = require('../utils/online').onlineMap.size; } catch {}
  return {
    cpu_cores: os.cpus().length,
    load1: Math.round(os.loadavg()[0] * 100) / 100,
    mem_total: os.totalmem(), mem_free: os.freemem(),
    proc_rss: mem.rss, proc_heap: mem.heapUsed,
    disk_total: disk.total, disk_free: disk.free,
    db_size: dbSize(), online, uptime_sec: Math.round(process.uptime()),
    node: process.version,
  };
}

router.get('/overview', adminAuth, needSystem, (req, res) => {
  const { listBackups } = require('../utils/backup');
  ok(res, {
    maintenance: getSetting('maintenance', '0') === '1',
    register_open: getSetting('register_open', '1') !== '0',
    auto_backup_enabled: getSetting('auto_backup_enabled', '1') !== '0',
    auto_backup_keep: Number(getSetting('auto_backup_keep', '14')) || 14,
    disk_alert_gb: Number(getSetting('disk_alert_gb', '2')) || 2,
    backups: listBackups().slice(0, 30),
    exceptions_open: exceptions.openCount(),
    monitor: monitorSnapshot(),
  });
});

/* 一键备份 / 下载 / 删除 */
router.post('/backup', adminAuth, needSystem, (req, res) => {
  try {
    const { runBackup, listBackups } = require('../utils/backup');
    const keep = Math.max(1, Math.min(100, Number(getSetting('auto_backup_keep', '14')) || 14));
    const dest = runBackup(keep);
    writeLog(req.admin.id, 'oneclick_backup', 'system', 0, { file: path.basename(dest) }, req.ip);
    ok(res, { file: path.basename(dest), backups: listBackups().slice(0, 30) });
  } catch (e) {
    exceptions.recordException('backup', e, 'oneclick-backup');
    res.status(500).json({ code: 500, msg: '备份失败：' + e.message });
  }
});
router.post('/backups/download', adminAuth, needSystem, (req, res) => {
  const name = path.basename(String((req.body || {}).name || ''));
  if (!/^chat-[\d-]+\.db$/.test(name)) return res.status(400).json({ code: 400, msg: '文件名不合法' });
  const file = require('../utils/backup').resolveBackupFile(name); // fix238 有效目录优先，兼容回退 data/backups 的备份
  if (!file) return res.status(404).json({ code: 404, msg: '备份不存在' });
  writeLog(req.admin.id, 'download_backup', 'system', 0, { file: name }, req.ip);
  res.download(file, name);
});
router.post('/backups/delete', adminAuth, needSystem, (req, res) => {
  const name = path.basename(String((req.body || {}).name || ''));
  if (!/^chat-[\d-]+\.db$/.test(name)) return res.status(400).json({ code: 400, msg: '文件名不合法' });
  const file = require('../utils/backup').resolveBackupFile(name); // fix238 同上
  if (file) { try { fs.unlinkSync(file); } catch (e) { return res.status(500).json({ code: 500, msg: '删除备份失败：文件所在目录不可写，请检查服务器目录权限后重试（' + (e.code || e.message) + '）' }); } }
  writeLog(req.admin.id, 'delete_backup', 'system', 0, { file: name }, req.ip);
  const { listBackups } = require('../utils/backup');
  ok(res, { backups: listBackups().slice(0, 30) });
});
/* 定时自动备份配置（每日一份的调度在 server.js，保留份数/开关在此配） */
router.post('/auto-backup-config', adminAuth, needSystem, (req, res) => {
  const b = req.body || {};
  if (b.enabled !== undefined) setSetting('auto_backup_enabled', b.enabled ? '1' : '0');
  if (b.keep !== undefined) setSetting('auto_backup_keep', Math.max(1, Math.min(100, Number(b.keep) || 14)));
  if (b.disk_alert_gb !== undefined) setSetting('disk_alert_gb', Math.max(0.1, Math.min(1000, Number(b.disk_alert_gb) || 2)));
  writeLog(req.admin.id, 'auto_backup_config', 'system', 0, b, req.ip);
  ok(res, {
    auto_backup_enabled: getSetting('auto_backup_enabled', '1') !== '0',
    auto_backup_keep: Number(getSetting('auto_backup_keep', '14')) || 14,
    disk_alert_gb: Number(getSetting('disk_alert_gb', '2')) || 2,
  });
});

/* 一键健康检查：服务/数据库/磁盘/face-svc/关键表/上传目录逐项红绿灯 */
router.post('/health', adminAuth, needSystem, async (req, res) => {
  const checks = [];
  const push = (name, okFlag, detail) => checks.push({ name, ok: !!okFlag, detail: String(detail || '') });
  push('主服务进程', true, 'Node ' + process.version + '，已运行 ' + Math.round(process.uptime() / 60) + ' 分钟');
  try {
    const t0 = Date.now();
    db.prepare('SELECT COUNT(*) c FROM users').get();
    push('数据库读写', true, '查询正常（' + (Date.now() - t0) + 'ms），库文件 ' + (dbSize() / 1048576).toFixed(1) + ' MB');
  } catch (e) { push('数据库读写', false, e.message); exceptions.recordException('health_db', e, 'oneclick-health'); }
  try {
    const tables = ['users', 'messages', 'wallets', 'wallet_txns', 'admin_logs', 'site_settings'];
    const missing = tables.filter(t => !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t));
    push('关键数据表', missing.length === 0, missing.length ? '缺失：' + missing.join('、') : tables.length + ' 张关键表齐全');
  } catch (e) { push('关键数据表', false, e.message); }
  const disk = diskInfo();
  const freeGB = disk.free / 1073741824;
  const threshold = Number(getSetting('disk_alert_gb', '2')) || 2;
  push('磁盘空间', freeGB >= threshold, '剩余 ' + freeGB.toFixed(2) + ' GB / 总量 ' + (disk.total / 1073741824).toFixed(1) + ' GB（告警阈值 ' + threshold + ' GB）');
  if (freeGB < threshold) exceptions.recordException('disk_low', new Error('健康检查发现磁盘剩余仅 ' + freeGB.toFixed(2) + ' GB'), 'oneclick-health');
  await new Promise(resolve => {
    const net = require('net');
    const port = Number(process.env.FACE_SVC_PORT || 3101);
    const sock = net.connect({ host: '127.0.0.1', port, timeout: 2000 });
    sock.on('connect', () => { push('face-svc 人脸服务', true, '127.0.0.1:' + port + ' 连通'); sock.destroy(); resolve(); });
    sock.on('timeout', () => { push('face-svc 人脸服务', false, '探活超时，人脸功能将降级回落密码/邮箱'); sock.destroy(); exceptions.recordException('face_svc', new Error('face-svc 健康检查超时'), 'oneclick-health'); resolve(); });
    sock.on('error', e => { push('face-svc 人脸服务', false, '不可达（' + e.code + '），已尝试自动拉起；人脸功能降级回落密码/邮箱'); exceptions.recordException('face_svc', new Error('face-svc 健康检查不可达：' + e.code), 'oneclick-health'); resolve(); });
  });
  try {
    const up = path.join(root, 'uploads');
    fs.mkdirSync(up, { recursive: true });
    fs.accessSync(up, fs.constants.W_OK);
    push('上传目录', true, 'uploads 可写');
  } catch (e) { push('上传目录', false, e.message); }
  try {
    const { listBackups } = require('../utils/backup');
    const last = listBackups()[0];
    const ageH = last ? (Date.now() - last.mtime) / 3600000 : Infinity;
    push('最近备份', ageH <= 48, last ? last.name + '（' + ageH.toFixed(1) + ' 小时前）' : '从未备份，建议立即一键备份');
  } catch (e) { push('最近备份', false, e.message); }
  push('未处理异常', exceptions.openCount() === 0, exceptions.openCount() ? exceptions.openCount() + ' 条待处理，去「异常中心」查看' : '无待处理异常');
  writeLog(req.admin.id, 'oneclick_health', 'system', 0, { bad: checks.filter(c => !c.ok).map(c => c.name) }, req.ip);
  ok(res, { checks, at: Date.now() });
});

/* 一键维护模式 / 注册开关 / 全站公告（复用既有设置与公告表，管理员不受维护模式影响） */
router.post('/maintenance', adminAuth, needSystem, (req, res) => {
  const on = !!(req.body || {}).on;
  setSetting('maintenance', on ? '1' : '0');
  writeLog(req.admin.id, 'oneclick_maintenance', 'system', 0, { on }, req.ip);
  ok(res, { maintenance: on });
});
router.post('/register', adminAuth, needSystem, (req, res) => {
  const open = !!(req.body || {}).open;
  setSetting('register_open', open ? '1' : '0');
  writeLog(req.admin.id, 'oneclick_register', 'system', 0, { open }, req.ip);
  ok(res, { register_open: open });
});
router.post('/announce', adminAuth, needSystem, (req, res) => {
  const content = String((req.body || {}).content || '').trim().slice(0, 500);
  if (!content) return res.status(400).json({ code: 400, msg: '公告内容不能为空' });
  db.prepare('INSERT INTO announcements(content, created_by, created_at) VALUES (?,?,?)').run(content, req.admin.id, Date.now());
  let online = 0;
  try {
    const io = global.__io;
    if (io) { io.emit('broadcast', { text: content, at: Date.now() }); online = require('../utils/online').onlineMap.size; }
  } catch {}
  writeLog(req.admin.id, 'oneclick_announce', 'system', 0, { content }, req.ip);
  ok(res, { online });
});

/* 一键钱包对账（只读：余额==账本合计 + 哈希链，与 scripts/reconcile-wallet.js 同口径） */
router.post('/reconcile', adminAuth, needSystem, (req, res) => {
  const txnHash = (prev, uid, type, amount, ts) =>
    crypto.createHash('sha256').update(String(process.env.JWT_SECRET || 'xc') + '|' + prev + '|' + uid + '|' + type + '|' + amount + '|' + ts).digest('hex');
  const diffs = [];
  let users = 0, txns = 0;
  for (const w0 of db.prepare('SELECT user_id, CAST(balance_cents AS TEXT) balance_cents_text FROM wallets').all()) { const w={user_id:w0.user_id,balance_cents:clampSafe1295(w0.balance_cents_text),balance_cents_text:bigText1295(w0.balance_cents_text)}; /* v1.23.41 BigInt安全账本校验 */
    users++;
    const rows = db.prepare('SELECT id, type, amount_cents, created_at, prev_hash, hash FROM wallet_txns WHERE user_id=? ORDER BY id ASC').all(w.user_id);
    let sum = 0n, prev = 'GENESIS', chainBad = 0;
    for (const r of rows) {
      txns++; sum += parseBig1295(r.amount_cents);
      if (r.hash) {
        if (r.prev_hash !== prev) chainBad++;
        else if (txnHash(r.prev_hash, w.user_id, r.type, r.amount_cents, r.created_at) !== r.hash) chainBad++;
        prev = r.hash;
      }
    }
    const balB=parseBig1295(w.balance_cents_text); if (sum !== balB) diffs.push({ user_id: w.user_id, kind: '账实不符', balance_cents: w.balance_cents, balance_cents_text: balB.toString(), ledger_cents: clampSafe1295(sum), ledger_cents_text: sum.toString(), diff_cents: clampSafe1295(balB-sum), diff_cents_text: (balB-sum).toString() });
    if (chainBad) diffs.push({ user_id: w.user_id, kind: '哈希链断裂 ' + chainBad + ' 处', balance_cents: w.balance_cents, ledger_cents: clampSafe1295(sum), ledger_cents_text: sum.toString(), diff_cents: 0 });
  }
  writeLog(req.admin.id, 'oneclick_reconcile', 'system', 0, { users, txns, diffs: diffs.length }, req.ip);
  if (diffs.length) exceptions.recordException('wallet_reconcile', new Error('钱包对账发现 ' + diffs.length + ' 处差异'), 'oneclick-reconcile');
  ok(res, { users, txns, diffs: diffs.slice(0, 100), diff_total: diffs.length });
});

/* 一键清理：先预览将删什么，确认后执行 */
function cleanupPlan() {
  const now = Date.now();
  const { listBackups } = require('../utils/backup');
  const keep = Math.max(1, Number(getSetting('auto_backup_keep', '14')) || 14);
  const oldBackups = listBackups().slice(keep);
  const cnt = (sql, ...a) => { try { return db.prepare(sql).get(...a).c; } catch { return 0; } };
  const items = [
    { key: 'old_backups', label: '超出保留份数（' + keep + ' 份）的旧备份', count: oldBackups.length, bytes: oldBackups.reduce((s, b) => s + b.size, 0) },
    { key: 'login_logs', label: '180 天前的登录日志', count: cnt('SELECT COUNT(*) c FROM login_logs WHERE created_at<?', now - 180 * 86400000) },
    { key: 'admin_logs', label: '365 天前的管理员操作日志', count: cnt('SELECT COUNT(*) c FROM admin_logs WHERE created_at<?', now - 365 * 86400000) },
    { key: 'exceptions', label: '90 天前已处理的异常记录', count: cnt("SELECT COUNT(*) c FROM system_exceptions WHERE status!='open' AND last_at<?", now - 90 * 86400000) },
    { key: 'sensitive_hits', label: '90 天前的敏感词命中记录', count: cnt('SELECT COUNT(*) c FROM sensitive_hits WHERE created_at<?', now - 90 * 86400000) },
  ];
  // 临时文件：data/tmp 与 uploads/tmp 下超过 7 天的文件
  let tmpCount = 0, tmpBytes = 0;
  for (const d of ['data/tmp', 'uploads/tmp']) {
    try {
      for (const f of fs.readdirSync(path.join(root, d))) {
        const st = fs.statSync(path.join(root, d, f));
        if (st.isFile() && now - st.mtimeMs > 7 * 86400000) { tmpCount++; tmpBytes += st.size; }
      }
    } catch {}
  }
  items.push({ key: 'tmp_files', label: '7 天前的临时文件（data/tmp、uploads/tmp）', count: tmpCount, bytes: tmpBytes });
  return items;
}
router.get('/cleanup/preview', adminAuth, needSystem, (req, res) => ok(res, { items: cleanupPlan() }));
router.post('/cleanup', adminAuth, needSystem, (req, res) => {
  const now = Date.now();
  const done = [];
  const run = (label, fn) => { try { done.push({ label, count: fn() }); } catch (e) { done.push({ label, count: 0, error: e.message }); } };
  run('旧备份', () => {
    const { listBackups, resolveBackupFile } = require('../utils/backup'); // fix238 按有效目录定位，删不掉的跳过计数
    const keep = Math.max(1, Number(getSetting('auto_backup_keep', '14')) || 14);
    const olds = listBackups().slice(keep);
    let removed = 0;
    olds.forEach(b => { const f = resolveBackupFile(b.name); if (f) { try { fs.unlinkSync(f); removed++; } catch {} } });
    return removed;
  });
  run('过期登录日志', () => db.prepare('DELETE FROM login_logs WHERE created_at<?').run(now - 180 * 86400000).changes);
  run('过期操作日志', () => db.prepare('DELETE FROM admin_logs WHERE created_at<?').run(now - 365 * 86400000).changes);
  run('已处理异常', () => db.prepare("DELETE FROM system_exceptions WHERE status!='open' AND last_at<?").run(now - 90 * 86400000).changes);
  run('敏感词命中记录', () => db.prepare('DELETE FROM sensitive_hits WHERE created_at<?').run(now - 90 * 86400000).changes);
  run('临时文件', () => {
    let n = 0;
    for (const d of ['data/tmp', 'uploads/tmp']) {
      try {
        for (const f of fs.readdirSync(path.join(root, d))) {
          const fp = path.join(root, d, f);
          const st = fs.statSync(fp);
          if (st.isFile() && now - st.mtimeMs > 7 * 86400000) { fs.unlinkSync(fp); n++; }
        }
      } catch {}
    }
    return n;
  });
  writeLog(req.admin.id, 'oneclick_cleanup', 'system', 0, { done }, req.ip);
  ok(res, { done });
});

/* ================= 异常中心 ================= */
router.get('/exceptions', adminAuth, needSystem, (req, res) => {
  const { page, size } = pageOf(req);
  const status = ['open', 'auto_handled', 'resolved'].includes(req.query.status) ? req.query.status : '';
  const where = status ? 'WHERE status=?' : '';
  const args = status ? [status] : [];
  const total = db.prepare('SELECT COUNT(*) c FROM system_exceptions ' + where).get(...args).c;
  const list = db.prepare('SELECT * FROM system_exceptions ' + where + ' ORDER BY last_at DESC LIMIT ? OFFSET ?')
    .all(...args, size, (page - 1) * size);
  const counts = {};
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM system_exceptions GROUP BY status').all()) counts[r.status] = r.c;
  ok(res, { list, total, page, size, counts, open: counts.open || 0 });
});
router.get('/exceptions/count', adminAuth, needSystem, (req, res) => ok(res, { open: exceptions.openCount() }));
router.post('/exceptions/:id/resolve', adminAuth, needSystem, (req, res) => {
  db.prepare("UPDATE system_exceptions SET status='resolved', resolved_at=?, resolved_by=? WHERE id=?")
    .run(Date.now(), req.admin.id, Number(req.params.id));
  writeLog(req.admin.id, 'resolve_exception', 'system', Number(req.params.id), {}, req.ip);
  ok(res, { open: exceptions.openCount() });
});
/* 异常注入测试（站长专用）：验证落库与自动处理链路 */
router.post('/exceptions/test-inject', adminAuth, (req, res) => {
  if (!isOwner(req.admin)) return res.status(403).json({ code: 403, msg: '权限不足：注入测试异常仅超级站长可操作，请找站长处理。' });
  const kind = String((req.body || {}).kind || 'generic');
  const samples = {
    generic: ['test_inject', new Error('测试注入异常（手动验证异常中心链路）')],
    db_busy: ['db', new Error('SQLITE_BUSY: database is locked（测试注入）')],
    face: ['face_svc', new Error('face-svc 不可达（测试注入）')],
  };
  const [type, err] = samples[kind] || samples.generic;
  const id = exceptions.recordException(type, err, 'admin-test-inject by ' + req.admin.id);
  writeLog(req.admin.id, 'test_inject_exception', 'system', id, { kind }, req.ip);
  const row = db.prepare('SELECT * FROM system_exceptions WHERE id=?').get(id);
  ok(res, { exception: row, open: exceptions.openCount() });
});

/* ================= 自选实用功能 ================= */
/* 批量发系统通知（官方私信 from_id=0 + 在线实时推送）/ 批量发金币（走钱包账本） */
function validIds(body) {
const ids = Array.isArray(body && body.ids)? body.ids.map(Number).filter(n => Number.isInteger(n) && n > 0): [];
return [...new Set(ids)].slice(0, 500);
}
router.post('/users/batch-notify', adminAuth, needUsers, (req, res) => {
const ids = validIds(req.body);
const text = String((req.body || {}).text || '').trim().slice(0, 500);
if (!ids.length) return res.status(400).json({ code: 400, msg: '先勾选用户'});
if (!text) return res.status(400).json({ code: 400, msg: '通知内容不能为空'});
const ins = db.prepare("INSERT INTO messages(from_id, to_id, type, content, created_at) VALUES (0,?,'text',?,?)");
let sent = 0;
for (const uid of ids) {
if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid)) continue;
ins.run(uid, '' + text, Date.now());
sent++;
try { if (global.__io) global.__io.to('room:user:' + uid).emit('broadcast', { text: '系统通知：' + text, at: Date.now()});} catch {}
}
writeLog(req.admin.id, 'batch_notify', 'user', 0, { count: sent, text}, req.ip);
ok(res, { count: sent});
});
router.post('/users/batch-coins', adminAuth, needWallet, (req, res, next) => { req.userId = req.admin.id; return idemMiddleware('admin:batch-coins')(req, res, next); }, (req, res) => { // (v1.15.2) 此前 users 权限可批量发币绕过钱包分级
const ids = validIds(req.body);
const yuan = Number((req.body || {}).yuan);
if (!ids.length) return res.status(400).json({ code: 400, msg: '先勾选用户'});
if (!Number.isFinite(yuan) || yuan === 0 || Math.abs(yuan) > 100000) return res.status(400).json({ code: 400, msg: '金额不合法（单人 ±10 万元内）'});
const cents = Math.round(yuan * 100);
/* v1.18.9 审计修复：批量发币不得绕双人复核——非站长单人≥¥500 或批量总额≥¥500
   一律拒绝走单人调整复核；排除自己/管理员/站长目标 */
const { isOwner: isOwnerBO, isAdminUser: isAdminBO } = require('../middleware/admin-auth');
const meBO = db.prepare('SELECT * FROM users WHERE id=?').get(req.admin.id);
if (cents > 0 && !(meBO && isOwnerBO(meBO)) && (cents >= 50000 || cents * ids.length >= 50000))
  return res.status(403).json({ code: 403, msg: '批量发币金额较大，非站长请走单人余额调整双人复核' });
const { credit} = require('./wallet');
/* fix1300 批量发币/扣回+审计+幂等结果同一外层事务:逐人内层 SAVEPOINT 失败只回滚该人,
   成功部分与 idem done 一起提交,重放不重复发币 */
const outData = require('../utils/validate').withTxn(db, () => {
let done = 0, failed = 0;
for (const uid of ids) {
const tgtBO = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
if (!tgtBO || uid === req.admin.id || isAdminBO(tgtBO) || isOwnerBO(tgtBO)) { failed++; continue;}
try { if(cents>0)credit(uid,cents,'admin_grant',0,'','管理员批量发放'); else { const {debit}=require('./wallet'); if(!debit(uid,-cents,'admin_grant',0,'管理员批量扣回')) throw new Error('余额不足'); } done++; } /* v1.23.41 负数扣回修复 */
catch { failed++;}
}
writeLog(req.admin.id, 'batch_coins', 'user', 0, { count: done, failed, yuan}, req.ip);
const data = { count: done, failed};
req.idemTxnFinalize({ code: 0, msg: '操作成功', data }, 200);
return data;
});
ok(res, outData);
});

/* 数据导出 CSV：钱包流水 / 商城订单（用户 CSV 已有，在看板页） */
function sendCsv(res, filename, header, rows) {
const escCell = v => '"' + String(v?? '').replace(/"/g, '""') + '"';
const body = '﻿' + [header,...rows].map(r => r.map(escCell).join(',')).join('\r\n');
res.setHeader('Content-Type', 'text/csv; charset=utf-8');
res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
res.send(body);
}
const fmtTs = ts => ts? new Date(ts).toLocaleString('zh-CN', { hour12: false}): '';
router.get('/export/wallet.csv', adminAuth, needSystem, (req, res) => {
const rows = db.prepare(`SELECT t.id, t.user_id, u.account, u.username, t.type, t.amount_cents, t.peer_id, t.note, t.created_at
FROM wallet_txns t LEFT JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 50000`).all();
writeLog(req.admin.id, 'export_wallet_csv', 'system', 0, { rows: rows.length}, req.ip);
sendCsv(res, 'wallet-txns.csv', ['流水ID', '用户ID', '账号', '昵称', '类型', '金额(元)', '对方ID', '备注', '时间'],
rows.map(r => [r.id, r.user_id, r.account, r.username, r.type, (r.amount_cents / 100).toFixed(2), r.peer_id, r.note, fmtTs(r.created_at)]));
});
router.get('/export/orders.csv', adminAuth, needSystem, (req, res) => {
let rows = [];
try {
rows = db.prepare(`SELECT o.id, o.user_id, u.account, u.username, o.item_name, o.price_cents, o.status, o.created_at
FROM shop_orders o LEFT JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 50000`).all();
} catch {}
writeLog(req.admin.id, 'export_orders_csv', 'system', 0, { rows: rows.length}, req.ip);
sendCsv(res, 'shop-orders.csv', ['订单ID', '用户ID', '账号', '昵称', '商品', '金额(元)', '状态', '时间'],
rows.map(r => [r.id, r.user_id, r.account, r.username, r.item_name, (r.price_cents / 100).toFixed(2), r.status, fmtTs(r.created_at)]));
});

/* 系统资源监控（手机版可看） */
router.get('/monitor', adminAuth, needSystem, (req, res) => ok(res, monitorSnapshot()));

/* 敏感词命中实时列表 */
router.get('/sensitive-hits', adminAuth, needPerm('content', 'announce', 'system'), (req, res) => {
const { page, size} = pageOf(req);
const total = db.prepare('SELECT COUNT(*) c FROM sensitive_hits').get().c;
const list = db.prepare(`SELECT h.*, u.account, u.username FROM sensitive_hits h
LEFT JOIN users u ON u.id=h.user_id ORDER BY h.id DESC LIMIT? OFFSET?`).all(size, (page - 1) * size);
const top = db.prepare('SELECT word, COUNT(*) c FROM sensitive_hits WHERE created_at>? GROUP BY word ORDER BY c DESC LIMIT 10')
.all(Date.now() - 7 * 86400000);
ok(res, { list, total, page, size, top7d: top});
});

/* 注册与留存漏斗简图数据 */
router.get('/funnel', adminAuth, needPerm('dashboard', 'system'), (req, res) => {
const now = Date.now(), day = 86400000;
const cnt = (sql,...a) => { try { return db.prepare(sql).get(...a).c;} catch { return 0;}};
const registered = cnt('SELECT COUNT(*) c FROM users');
const activated = cnt('SELECT COUNT(DISTINCT from_id) c FROM messages WHERE from_id>0');
const active7 = cnt('SELECT COUNT(*) c FROM users WHERE last_active_at>?', now - 7 * day);
const active30 = cnt('SELECT COUNT(*) c FROM users WHERE last_active_at>?', now - 30 * day);
const vip = cnt('SELECT COUNT(*) c FROM users WHERE vip_level>=1 AND vip_until>?', now);
const reg7 = cnt('SELECT COUNT(*) c FROM users WHERE created_at>?', now - 7 * day);
const reg30 = cnt('SELECT COUNT(*) c FROM users WHERE created_at>?', now - 30 * day);
// 次日留存（昨日注册且今日活跃的比例，样本小的时候仅供参考）
const yStart = new Date(); yStart.setHours(0, 0, 0, 0);
const yReg = cnt('SELECT COUNT(*) c FROM users WHERE created_at>=? AND created_at<?', yStart.getTime() - day, yStart.getTime());
const yBack = cnt('SELECT COUNT(*) c FROM users WHERE created_at>=? AND created_at<? AND last_active_at>=?', yStart.getTime() - day, yStart.getTime(), yStart.getTime());
ok(res, {
steps: [
{ label: '注册用户', count: registered},
{ label: '发过消息（激活）', count: activated},
{ label: '近30天活跃', count: active30},
{ label: '近7天活跃', count: active7},
{ label: '付费会员（VIP/SVIP）', count: vip},
],
reg7, reg30, yesterday_reg: yReg, yesterday_back: yBack,
});
});

module.exports = router;
module.exports.computeProfile = computeProfile;
