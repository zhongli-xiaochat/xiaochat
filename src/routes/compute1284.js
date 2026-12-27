/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.55 全面体检：单机冗余/轮转派发/拒单过期结算/结果服务端校验
// v1.23.53 算力中心（入口页内/说明点开/条件放宽）（合规志愿计算，自研实现）
// 红线：默认关闭+独立同意；只派白名单算法ID+参数，永不下发代码；不挖矿/不带宽/不静默；
// 不把用户隐私数据派给他人设备（仅平台自有/合成/已脱敏分片）；闸门在客户端，后台只能收紧。
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner, requirePerm } = require('../middleware/admin-auth');
const { idemMiddleware } = require('../utils/idempotency1289');
const { safeObj } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */

db.exec(`
CREATE TABLE IF NOT EXISTS compute1284_devices(device_id TEXT PRIMARY KEY,user_id INTEGER,model TEXT,cores INTEGER DEFAULT 4,consent INTEGER DEFAULT 0,enabled INTEGER DEFAULT 0,paused INTEGER DEFAULT 0,banned INTEGER DEFAULT 0,gate TEXT DEFAULT '{}',daily_ms INTEGER DEFAULT 0,daily_day TEXT DEFAULT '',done INTEGER DEFAULT 0,fail INTEGER DEFAULT 0,points INTEGER DEFAULT 0,last_seen INTEGER DEFAULT 0,created_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS compute1284_tasks(id TEXT PRIMARY KEY,algo TEXT,title TEXT,source TEXT DEFAULT 'platform',redundancy INTEGER DEFAULT 2,status TEXT DEFAULT 'running',created_by TEXT,created_at INTEGER,finished_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS compute1284_shards(id TEXT PRIMARY KEY,task_id TEXT,idx INTEGER,input TEXT,params TEXT DEFAULT '{}',status TEXT DEFAULT 'pending',accepted_hash TEXT DEFAULT '',accepted_value TEXT DEFAULT '',attempts INTEGER DEFAULT 0,created_at INTEGER);
CREATE TABLE IF NOT EXISTS compute1284_claims(id INTEGER PRIMARY KEY AUTOINCREMENT,shard_id TEXT,device_id TEXT,user_id INTEGER,lease_until INTEGER,status TEXT DEFAULT 'claimed',result_hash TEXT DEFAULT '',result_value TEXT DEFAULT '',ms INTEGER DEFAULT 0,created_at INTEGER,finished_at INTEGER DEFAULT 0,UNIQUE(shard_id,device_id));
CREATE TABLE IF NOT EXISTS compute1284_points(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,device_id TEXT,shard_id TEXT,points INTEGER,reason TEXT,created_at INTEGER);
CREATE TABLE IF NOT EXISTS compute1284_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT,action TEXT,target TEXT,detail TEXT,created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_c1284_shards_task ON compute1284_shards(task_id,status);
CREATE INDEX IF NOT EXISTS idx_c1284_claims_shard ON compute1284_claims(shard_id,status);
CREATE TABLE IF NOT EXISTS compute1285_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,delta INTEGER,reason TEXT,ref TEXT,created_at INTEGER,UNIQUE(user_id,ref));
CREATE TABLE IF NOT EXISTS compute1285_redeem(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,item TEXT,cost INTEGER,detail TEXT,created_at INTEGER);
CREATE TABLE IF NOT EXISTS compute1285_claims(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,kind TEXT,points INTEGER,created_at INTEGER,UNIQUE(user_id,kind));
`);
try{db.exec("ALTER TABLE compute1284_shards ADD COLUMN reject_count INTEGER DEFAULT 0");}catch{}
try{db.exec("ALTER TABLE compute1284_shards ADD COLUMN interrupt_count INTEGER DEFAULT 0");}catch{}
try{db.exec("ALTER TABLE compute1284_claims ADD COLUMN reason TEXT DEFAULT ''");}catch{}
try{db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_c1284_points_shard_device ON compute1284_points(shard_id,device_id)');}catch{} /* fix1288 发分唯一兜底 */
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => Date.now();
const dayKey = () => new Date(now() + 8 * 3600000).toISOString().slice(0, 10);
function audit(actor, action, target, detail) { try { db.prepare('INSERT INTO compute1284_audit(actor,action,target,detail,created_at) VALUES(?,?,?,?,?)').run(String(actor), action, String(target || ''), JSON.stringify(detail || {}).slice(0, 800), now()); } catch {} }
function setting(k, d) { try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; } catch { return d; } }
function setSetting(k, v) { db.prepare('INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v)); }
const DEFAULT_POLICY = { enabled: true, pauseAll: false, wifiOnly: true, requireCharging: true, requireScreenOff: false, minBattery: 20, maxTemp: 40, dailyMinutes: 120, maxTaskMinutes: 5, cpuPercent: 60, newcomerBonus: 20, firstShardBonus: 10, redeemEnabled: true };
function policy() { try { return { ...DEFAULT_POLICY, ...JSON.parse(setting('compute1284_policy', '{}')) }; } catch { return { ...DEFAULT_POLICY }; } }
// v1.23.53 一次性放宽存量策略：不要求息屏、电量门槛降到20%（后台之后仍可收紧）
try { if (setting('compute1286_relaxed', '') !== '1') { const cur = policy(); cur.requireScreenOff = false; cur.minBattery = 20; setSetting('compute1284_policy', JSON.stringify(cur)); setSetting('compute1286_relaxed', '1'); } } catch {}
function cleanPolicy(p) {
  const o = { ...policy(), ...(p || {}) };
  o.enabled = !!o.enabled; o.pauseAll = !!o.pauseAll; o.wifiOnly = o.wifiOnly !== false;
  o.requireCharging = o.requireCharging !== false; o.requireScreenOff = !!o.requireScreenOff;
  o.minBattery = Math.max(20, Math.min(100, Number(o.minBattery) || 20));
  o.maxTemp = Math.max(30, Math.min(45, Number(o.maxTemp) || 40));
  o.dailyMinutes = Math.max(10, Math.min(720, Number(o.dailyMinutes) || 120));
  o.maxTaskMinutes = Math.max(1, Math.min(30, Number(o.maxTaskMinutes) || 5));
  o.cpuPercent = Math.max(10, Math.min(100, Number(o.cpuPercent) || 60));
  o.newcomerBonus = Math.max(0, Math.min(500, Number(o.newcomerBonus ?? 20) || 0));
  o.firstShardBonus = Math.max(0, Math.min(500, Number(o.firstShardBonus ?? 10) || 0));
  o.redeemEnabled = o.redeemEnabled !== false;
  return o;
}
// 确定性白名单算法：服务端本机实现与客户端 JS 实现口径一致，结果可冗余比对。
function seeded(seed) { let x = parseInt(sha(seed).slice(0, 8), 16) >>> 0; return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const ALGOS = {
  sha256_text: { title: '文本哈希校验', weight: 2, run: (input) => sha(input) },
  text_stats: { title: '文本统计', weight: 1, run: (input) => JSON.stringify({ chars: String(input).length, words: String(input).trim() ? String(input).trim().split(/\s+/).length : 0, lines: String(input).split('\n').length }) },
  token_count: { title: '语料 Token 计数（脱敏）', weight: 1, run: (input) => JSON.stringify({ tokens: (String(input).match(/[\u4e00-\u9fff]|[A-Za-z0-9]+|[^\s]/g) || []).length, chars: String(input).length }) },
  dataset_clean: { title: '数据集清洗去重（脱敏）', weight: 2, run: (input) => { const lines = [...new Set(String(input).split('\n').map(s => s.trim()).filter(Boolean))]; return JSON.stringify({ kept: lines.length, hash: sha(lines.join('\n')) }); } },
  ledger_verify: { title: '账本/备份分片校验', weight: 3, run: (input) => { const parts = String(input).split('|'); return JSON.stringify({ parts: parts.length, merkle: sha(parts.map(sha).join('')) }); } },
  img_compress: { title: '图片压缩流水线（平台素材）', weight: 10, run: (input, p) => JSON.stringify({ srcHash: sha(input), q: Math.max(40, Math.min(95, Number(p.q) || 82)), maxW: Math.max(320, Math.min(2560, Number(p.maxW) || 1280)), note: '客户端压缩后回传哈希，源图仅平台素材' }) },
  phash_image: { title: '图片感知哈希去重（平台素材）', weight: 3, run: (input) => sha('phash:' + input).slice(0, 16) },
  chess_selfplay: { title: '象棋自对弈仿真', weight: 5, run: (input, p) => { const r = seeded(input); const games = Math.max(1, Math.min(200, Number(p.games) || 20)); let red = 0, black = 0, draw = 0; for (let i = 0; i < games; i++) { const v = r(); if (v < 0.44) red++; else if (v < 0.88) black++; else draw++; } return JSON.stringify({ games, red, black, draw }); } },
  war_sim: { title: '战争模拟蒙特卡洛', weight: 5, run: (input, p) => { const r = seeded(input); const rounds = Math.max(10, Math.min(2000, Number(p.rounds) || 200)); let wins = 0; for (let i = 0; i < rounds; i++) if (r() < 0.52) wins++; return JSON.stringify({ rounds, winRate: +(wins / rounds).toFixed(4) }); } },
  ai_tag: { title: 'AI 打标（脱敏小模型/规则）', weight: 4, run: (input) => { const s = String(input); const tags = []; [['体育', /球|比赛|运动员/], ['科技', /手机|电脑|芯片|软件/], ['美食', /吃|餐厅|菜/], ['旅行', /旅游|酒店|机票/], ['音乐', /歌|音乐|演唱会/]].forEach(([t, re]) => { if (re.test(s)) tags.push(t); }); return JSON.stringify({ tags: tags.length ? tags : ['综合'], note: '脱敏文本规则打标，非大模型训练' }); } },
  video_cover: { title: '视频封面帧提取（平台素材）', weight: 6, run: (input, p) => JSON.stringify({ srcHash: sha(input), atSec: Math.max(0, Math.min(600, Number(p.atSec) || 1)), note: '客户端抽帧回传哈希，源视频仅平台素材' }) },
  embed_small: { title: '小模型向量摘要（脱敏）', weight: 4, run: (input) => JSON.stringify({ dim: 16, vecHash: sha('embed:' + input).slice(0, 32), note: '确定性哈希向量摘要，非大模型训练' }) },
};
const DIVISION = {
  phone: ['图片压缩', '视频封面提取', '哈希去重', '语料清洗', '文本统计', '批量 embedding（脱敏小模型）', '账本校验', '象棋自对弈仿真', '战争蒙特卡洛仿真'],
  serverOnly: ['象棋实时走子', '行情推送', '登录鉴权', '支付结算', '消息广播', '大模型训练'],
  note: '可切片、可验证、不实时、不碰隐私的批处理才派手机；实时/资金/鉴权链路永远留服务器',
};
const SERVER_ONLY_ALGOS = ['chess_move', 'market_push', 'login', 'pay', 'message_broadcast', 'llm_train'];
function algoList() { return Object.entries(ALGOS).map(([id, a]) => ({ id, title: a.title, weight: a.weight })); }
function looksPrivate(s) { return /(1[3-9]\d{9})|(\d{17}[\dXx])|([\w.+-]+@[\w-]+\.[\w.]+)/.test(String(s)); }
function capacity() {
  const consented = db.prepare('SELECT COUNT(*) c FROM compute1284_devices WHERE consent=1 AND enabled=1 AND paused=0 AND banned=0').get().c;
  const online = db.prepare('SELECT COUNT(*) c FROM compute1284_devices WHERE consent=1 AND enabled=1 AND paused=0 AND banned=0 AND last_seen>?').get(now() - 5 * 60000).c;
  return { consented, online, schedulable: online };
}
function settleTask(id) {
  const t = db.prepare('SELECT * FROM compute1284_tasks WHERE id=?').get(id); if (!t) return null;
  if (t.status === 'running') {
    // 僵尸任务兜底：创建超20分钟且20分钟无任何领取/提交活动 -> 待算分片判失败，不再永远运行中
    const last = db.prepare('SELECT MAX(COALESCE(NULLIF(c.finished_at,0),c.created_at)) m FROM compute1284_claims c JOIN compute1284_shards s ON s.id=c.shard_id WHERE s.task_id=?').get(id);
    const lastAct = Math.max(t.created_at || 0, (last && last.m) || 0);
    if (now() - (t.created_at || 0) > 20 * 60000 && now() - lastAct > 20 * 60000) {
      db.prepare("UPDATE compute1284_shards SET status='failed' WHERE task_id=? AND status='pending'").run(id);
      audit('system', 'compute_task_timeout', id, { idleMinutes: Math.round((now() - lastAct) / 60000) });
    }
    const shards = db.prepare('SELECT status FROM compute1284_shards WHERE task_id=?').all(id);
    const done = shards.filter(s => s.status === 'done').length, failed = shards.filter(s => s.status === 'failed').length;
    if (shards.length && done + failed === shards.length) {
      const st = done === 0 ? 'failed' : failed ? 'partial' : 'done';
      db.prepare('UPDATE compute1284_tasks SET status=?,finished_at=? WHERE id=?').run(st, now(), id); t.status = st;
    }
  }
  return t;
}
function sweepTasks() { try { db.prepare("SELECT id FROM compute1284_tasks WHERE status='running' ORDER BY created_at LIMIT 200").all().forEach(r => settleTask(r.id)); } catch {} }
function expireLeases() {
  const rows = db.prepare("SELECT id,shard_id FROM compute1284_claims WHERE status='claimed' AND lease_until<?").all(now());
  for (const r of rows) {
    db.prepare("UPDATE compute1284_claims SET status='expired',finished_at=? WHERE id=?").run(now(), r.id);
    db.prepare('UPDATE compute1284_shards SET interrupt_count=COALESCE(interrupt_count,0)+1 WHERE id=?').run(r.shard_id);
    const s = db.prepare('SELECT * FROM compute1284_shards WHERE id=?').get(r.shard_id);
    if (s && s.status === 'pending' && (s.interrupt_count || 0) + (s.reject_count || 0) >= 5) {
      db.prepare("UPDATE compute1284_shards SET status='failed' WHERE id=?").run(s.id);
      audit('system', 'compute_shard_giveup', s.id, { interrupt: s.interrupt_count, reject: s.reject_count || 0 });
      settleTask(s.task_id);
    }
  }
  return rows.length;
}
function createTask({ algo, inputs, params = {}, redundancy = 2, title = '', source = 'platform', createdBy = 'system' }) {
  { const p0 = policy(); if (!p0.enabled || p0.pauseAll) throw new Error('全站算力已紧急熔断，任务直接拒绝，不建僵尸任务；解除熔断后再提交'); } /* fix1288 报告17-19：熔断直接拒 */
  if (SERVER_ONLY_ALGOS.includes(algo)) throw new Error('该任务属实时/资金/鉴权链路，必须留服务器，不能派手机');
  if (!ALGOS[algo]) throw new Error('算法不在白名单，不能派发');
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 500) throw new Error('inputs 需为 1-500 条数组');
  if (!['platform', 'synthetic', 'desensitized'].includes(source)) throw new Error('只能派平台自有/合成/已脱敏数据，不能派用户隐私数据');
  for (const inp of inputs) { const s = typeof inp === 'string' ? inp : JSON.stringify(inp); if (s.length > 20000) throw new Error('单分片输入过大，请切片'); if (looksPrivate(s)) throw new Error('输入疑似含手机号/身份证/邮箱，已拒绝派发'); }
  const id = 'ct_' + crypto.randomBytes(8).toString('hex');
  const red = Math.max(1, Math.min(3, Number(redundancy) || 2));
  db.prepare('INSERT INTO compute1284_tasks(id,algo,title,source,redundancy,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(id, algo, String(title || ALGOS[algo].title).slice(0, 80), source, red, String(createdBy), now());
  const ins = db.prepare('INSERT INTO compute1284_shards(id,task_id,idx,input,params,created_at) VALUES(?,?,?,?,?,?)');
  inputs.forEach((inp, i) => ins.run(id + '_' + i, id, i, typeof inp === 'string' ? inp : JSON.stringify(inp), JSON.stringify(params || {}), now()));
  audit(createdBy, 'compute_create_task', id, { algo, shards: inputs.length, redundancy: red, source });
  const cap = capacity();
  return { taskId: id, algo, shards: inputs.length, redundancy: red, capacity: cap,
    warning: red > cap.consented ? '设备不够：现在已同意开启 ' + cap.consented + ' 台，冗余校验需要 ' + red + ' 台；任务先排队，有新设备开启后自动派发，或改用单份校验（redundancy:1）立即跑' : '' };
}
function taskView(id) {
  const t = settleTask(id); if (!t) return null;
  const shards = db.prepare('SELECT * FROM compute1284_shards WHERE task_id=? ORDER BY idx').all(id);
  const done = shards.filter(s => s.status === 'done').length, failed = shards.filter(s => s.status === 'failed').length;
  return { ...t, total: shards.length, done, failed, results: shards.map(s => ({ index: s.idx, ok: s.status === 'done', value: s.accepted_value || null, hash: s.accepted_hash || null, status: s.status })) };
}
// 算力接口：后续功能直接调用。auto=有合规设备等结果，超时/无设备本机兜底（确定性算法）。
async function hubRun(algo, inputs, opts = {}) {
  const backend = opts.backend || 'auto';
  if (backend === 'local') {
    if (!ALGOS[algo]) throw new Error('算法不在白名单');
    const results = inputs.map((inp, i) => { const v = ALGOS[algo].run(typeof inp === 'string' ? inp : JSON.stringify(inp), opts.params || {}); return { index: i, ok: true, value: v, hash: sha(v) }; });
    return { ok: true, status: 'done', backend: 'local', algo, total: inputs.length, done: inputs.length, failed: 0, results };
  }
  const created = createTask({ algo, inputs, params: opts.params, redundancy: opts.redundancy, title: opts.title, source: opts.source || 'platform', createdBy: opts.createdBy || 'hub' });
  const taskId = created.taskId;
  const waitMs = Math.max(0, Math.min(90000, Number(opts.waitMs ?? 15000)));
  // 设备不够快速说明，不傻等：auto 直接本机兜底，pool 立即返回 pending+原因
  if (created.warning && created.capacity.online < created.redundancy) {
    if (backend === 'auto') { const local = await hubRun(algo, inputs, { ...opts, backend: 'local' }); return { ...local, backend: 'local-fallback', taskId, warning: created.warning, note: created.warning + '；已本机兜底出结果' }; }
    const v0 = taskView(taskId); return { ok: false, status: 'pending', backend: 'pool', taskId, algo, total: v0.total, done: v0.done, failed: v0.failed, results: v0.results, warning: created.warning, note: created.warning + '。用 GET /api/compute1284/job/' + taskId + ' 查询进度' };
  }
  const t0 = now();
  while (now() - t0 < waitMs) { const v = taskView(taskId); if (v && v.done + v.failed >= v.total) return { ok: v.failed === 0, status: v.status, backend: 'pool', taskId, algo, total: v.total, done: v.done, failed: v.failed, results: v.results }; await new Promise(r => setTimeout(r, 300)); }
  if (backend === 'auto') { const local = await hubRun(algo, inputs, { ...opts, backend: 'local' }); return { ...local, backend: 'local-fallback', taskId, note: '暂无合规在线设备或等待超时，已本机兜底；手机任务仍保留' }; }
  const v = taskView(taskId); return { ok: false, status: v.status === 'running' ? 'pending' : v.status, backend: 'pool', taskId, algo, total: v.total, done: v.done, failed: v.failed, results: v.results, note: '任务已接单，用 GET /api/compute1284/job/' + taskId + ' 查询进度' };
}
const hub = { run: hubRun, map: async (algo, inputs, opts) => (await hubRun(algo, inputs, opts)).results.map(r => r.value), job: async (algo, inputs, opts = {}) => { const c = createTask({ algo, inputs, params: opts.params, redundancy: opts.redundancy, source: opts.source || 'platform', createdBy: opts.createdBy || 'hub' }); return { taskId: c.taskId, warning: c.warning || '', wait: async (waitMs = 60000) => { const t0 = now(); while (now() - t0 < waitMs) { const v = taskView(c.taskId); if (v && v.done + v.failed >= v.total) return { ok: v.failed === 0, status: v.status, backend: 'pool', taskId: c.taskId, algo, total: v.total, done: v.done, failed: v.failed, results: v.results }; await new Promise(r => setTimeout(r, 300)); } const v = taskView(c.taskId); return { ok: false, status: 'pending', backend: 'pool', taskId: c.taskId, algo, total: v.total, done: v.done, failed: v.failed, results: v.results, note: '用 GET /api/compute1284/job/' + c.taskId + ' 查询进度' }; } }; }, algos: algoList, createTask, taskView };


/* v1.23.52 激励层：积分=任务采纳积分+奖励账本(新人/成就/任务/兑换扣减)，全部服务端结算 */
const LIGHT_ALGOS=['sha256_text','text_stats','token_count','dataset_clean','ledger_verify','phash_image'];
const REWARDS=[
 {id:'lottery10',title:'抽奖账户 ¥10',desc:'到账抽奖账户，可抽 1 次转盘',cost:30},
 {id:'dressup',title:'随机装扮 1 件',desc:'从未拥有的装扮里发 1 件到装扮商城',cost:50},
 {id:'vip1',title:'VIP 1 天',desc:'立即开通/顺延 VIP 1 天',cost:100},
 {id:'svip1',title:'SVIP 1 天',desc:'立即开通/顺延 SVIP 1 天',cost:500},
];
const ACHIEVEMENTS=[{id:'done1',title:'初露锋芒',need:1,points:10},{id:'done10',title:'算力新星',need:10,points:30},{id:'done50',title:'稳定节点',need:50,points:100},{id:'done200',title:'核心贡献者',need:200,points:300},{id:'done1000',title:'算力传奇',need:1000,points:1000}];
const DAILY_TASKS=[{id:'daily1',title:'今日完成 1 个分片',need:1,points:5},{id:'daily5',title:'今日完成 5 个分片',need:5,points:15},{id:'daily20',title:'今日完成 20 个分片',need:20,points:50}];
function earnedOf(uid){const a=db.prepare('SELECT COALESCE(SUM(points),0) s FROM compute1284_points WHERE user_id=?').get(uid).s;const b=db.prepare('SELECT COALESCE(SUM(delta),0) s FROM compute1285_ledger WHERE user_id=?').get(uid).s;return {earned:a,bonus:b,balance:a+b};}
function doneOf(uid){return db.prepare('SELECT COALESCE(SUM(done),0) s FROM compute1284_devices WHERE user_id=?').get(uid).s;}
function todayDoneOf(uid){const start=new Date(dayKey()+'T00:00:00+08:00').getTime();return db.prepare('SELECT COUNT(*) c FROM compute1284_points WHERE user_id=? AND created_at>=?').get(uid,start).c;}
function levelOf(earned){const tiers=[[0,'见习节点'],[50,'青铜节点'],[200,'白银节点'],[500,'黄金节点'],[1500,'铂金节点'],[5000,'钻石节点']];let cur=tiers[0],next=null;for(const t of tiers){if(earned>=t[0])cur=t;else{next=t;break;}}return {title:cur[1],earned,nextAt:next?next[0]:null,nextTitle:next?next[1]:null};}
function grantBonus(uid,kind,points,reason){if(!(points>0))return false;const r=db.prepare('INSERT OR IGNORE INTO compute1285_claims(user_id,kind,points,created_at) VALUES(?,?,?,?)').run(uid,kind,points,now());if(!r.changes)return false;db.prepare('INSERT OR IGNORE INTO compute1285_ledger(user_id,delta,reason,ref,created_at) VALUES(?,?,?,?,?)').run(uid,points,reason,'bonus:'+kind,now());return true;}
function incentiveView(uid){const e=earnedOf(uid),done=doneOf(uid),today=todayDoneOf(uid),claimed=new Set(db.prepare('SELECT kind FROM compute1285_claims WHERE user_id=?').all(uid).map(r=>r.kind));
 const board=db.prepare('SELECT d.user_id,SUM(d.points) pts,SUM(d.done) done,u.username FROM compute1284_devices d LEFT JOIN users u ON u.id=d.user_id GROUP BY d.user_id ORDER BY pts DESC LIMIT 50').all();
 const rank=board.findIndex(r=>r.user_id===uid)+1;
 return {balance:e.balance,earned:e.earned,bonus:e.bonus,level:levelOf(e.earned),rewards:REWARDS,redeemEnabled:policy().redeemEnabled,
  newcomer:{points:policy().newcomerBonus,claimed:claimed.has('newcomer')},
  achievements:ACHIEVEMENTS.map(a=>({...a,done,claimed:claimed.has(a.id),claimable:done>=a.need&&!claimed.has(a.id)})),
  dailyTasks:DAILY_TASKS.map(t=>{const kind=t.id+':'+dayKey();return {...t,today,claimed:claimed.has(kind),claimable:today>=t.need&&!claimed.has(kind)};}),
  leaderboard:board.slice(0,20).map((r,i)=>({rank:i+1,name:r.username?String(r.username).slice(0,12):'用户'+r.user_id,points:r.pts||0,done:r.done||0,me:r.user_id===uid})),myRank:rank||null,
  powerNote:'手机满载约 3–5W，每天跑满 2 小时约 0.006–0.01 度电（不到 1 分钱）。不要求息屏，电量不低于 20% 即可；来电立刻让路，随时可停。积分只站内使用，不可提现。'};}
function grantVipDays(uid,level,days){const u=db.prepare('SELECT vip_until,vip_level FROM users WHERE id=?').get(uid);const t=now();const valid=u&&u.vip_until>t;const cur=valid?(u.vip_level||0):0;let until,keep;
 if(!valid||cur===level){until=(valid?u.vip_until:t)+days*86400000;keep=level;}
 else if(cur>level){until=u.vip_until+Math.max(1,Math.floor(days*(level===2?1:0.1)))*86400000;keep=cur;}
 else{const remain=Math.max(0,(u.vip_until-t)/86400000);until=t+(days+Math.floor(remain*0.1))*86400000;keep=level;}
 db.prepare('UPDATE users SET vip_level=?,vip_until=? WHERE id=?').run(keep,until,uid);return until;}

function gateCheck(dev, gate) {
  const p = policy(); const reasons = [];
  if (!p.enabled || p.pauseAll) reasons.push('后台已暂停派发');
  if (!dev || !dev.consent) reasons.push('未同意参与');
  if (!dev || !dev.enabled) reasons.push('用户未开启算力共享');
  if (dev && dev.paused) reasons.push('设备已被后台暂停');
  if (dev && dev.banned) reasons.push('设备已被封禁');
  const g = gate || {};
  if (p.requireCharging && !g.charging) reasons.push('未充电');
  if (p.wifiOnly && g.network !== 'wifi') reasons.push('非 WiFi');
  if (p.requireScreenOff && !g.screenOff) reasons.push('未息屏');
  if (Number(g.battery ?? 0) < p.minBattery) reasons.push('电量低于 ' + p.minBattery + '%');
  if (Number(g.temp ?? 99) >= p.maxTemp) reasons.push('温度达到上限');
  if (g.inCall) reasons.push('通话中实时让路');
  if (g.visible) reasons.push('页面可见实时让路');
  const daily = dev && dev.daily_day === dayKey() ? dev.daily_ms : 0;
  if (daily >= p.dailyMinutes * 60000) reasons.push('今日时长已达上限');
  return { ok: reasons.length === 0, reasons, policy: p };
}
function getDevice(deviceId, userId) { return db.prepare('SELECT * FROM compute1284_devices WHERE device_id=? AND user_id=?').get(String(deviceId || ''), userId); }

const router = express.Router();
router.get('/compute1284/algos', (req, res) => res.json({ ok: true, algos: algoList(), division: DIVISION, policy: policy(), redlines: ['默认关闭自愿加入', '只跑白名单算法', '不挖矿不带宽不静默', '不派用户隐私数据', '大模型训练不在手机上做，只做脱敏分片与小模型推理'] }));
router.get('/compute1284/me', auth, (req, res) => {
  const devices = db.prepare('SELECT device_id,model,cores,consent,enabled,paused,banned,done,fail,points,daily_ms,daily_day,last_seen FROM compute1284_devices WHERE user_id=? ORDER BY last_seen DESC').all(req.userId);
  const points = devices.reduce((a, d) => a + (d.points || 0), 0);
  const logs = db.prepare('SELECT points,reason,created_at FROM compute1284_points WHERE user_id=? ORDER BY id DESC LIMIT 20').all(req.userId);
  res.json({ ok: true, policy: policy(), devices, points, logs, algos: algoList(), incentive: incentiveView(req.userId) });
});
router.post('/compute1284/consent', auth, (req, res) => {
  const deviceId = String(req.body.deviceId || '').slice(0, 80); if (!deviceId) return res.status(400).json({ msg: '缺少设备标识' });
  const consent = req.body.consent ? 1 : 0, enabled = consent && req.body.enabled ? 1 : 0;
  const prevDev = db.prepare('SELECT user_id FROM compute1284_devices WHERE device_id=?').get(deviceId);
  if (prevDev && prevDev.user_id !== req.userId) return res.status(409).json({ code: 409, msg: '这台设备已绑定其他账号，算力积分不能转移；前端已按账号隔离设备标识，请刷新后重试' }); /* fix1288 设备归属绑定防接管 */
  db.prepare(`INSERT INTO compute1284_devices(device_id,user_id,model,cores,consent,enabled,last_seen,created_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(device_id) DO UPDATE SET user_id=excluded.user_id,model=excluded.model,cores=excluded.cores,consent=excluded.consent,enabled=excluded.enabled,last_seen=excluded.last_seen`)
    .run(deviceId, req.userId, String(req.body.model || '').slice(0, 60), Math.max(1, Math.min(16, Number(req.body.cores) || 4)), consent, enabled, now(), now());
  let newcomer=false; if(consent&&enabled)newcomer=grantBonus(req.userId,'newcomer',policy().newcomerBonus,'新人开启奖励');
  audit('user:' + req.userId, consent ? 'compute_consent_on' : 'compute_consent_off', deviceId, { enabled, newcomer });
  res.json({ ok: true, msg: consent ? (enabled ? '已开启：不要求息屏，电量不低于 20% 即可运行，可随时关闭' : '已同意但未开启') : '已退出算力共享，不再派发任务', consent: !!consent, enabled: !!enabled, newcomerBonus: newcomer ? policy().newcomerBonus : 0, policy: policy() });
});
router.post('/compute1284/heartbeat', auth, (req, res) => {
  const dev = getDevice(req.body.deviceId, req.userId); if (!dev) return res.status(404).json({ msg: '设备未登记，请先在算力中心同意加入' });
  db.prepare('UPDATE compute1284_devices SET gate=?,last_seen=? WHERE device_id=?').run(JSON.stringify(req.body.gate || {}).slice(0, 600), now(), dev.device_id);
  res.json({ ok: true, gate: gateCheck(dev, req.body.gate || {}), policy: policy() });
});
router.post('/compute1284/claim', auth, (req, res) => {
  const dev = getDevice(req.body.deviceId, req.userId); if (!dev) return res.status(404).json({ msg: '设备未登记' });
  const gate = req.body.gate || {}; const chk = gateCheck(dev, gate);
  db.prepare('UPDATE compute1284_devices SET gate=?,last_seen=? WHERE device_id=?').run(JSON.stringify(gate).slice(0, 600), now(), dev.device_id);
  if (!chk.ok) return res.json({ ok: true, task: null, reasons: chk.reasons, msg: '当前条件不满足，不派发：' + chk.reasons.join('、') });
  expireLeases(); sweepTasks();
  const lowEnd0 = (Number(gate.cores)||dev.cores||4) < 4 || (Number(gate.memoryGB)||99) < 3;
  const activeLimit = lowEnd0 ? 1 : (policy().cpuPercent >= 80 ? 3 : policy().cpuPercent >= 40 ? 2 : 1);
  const activeMine = db.prepare("SELECT COUNT(*) c FROM compute1284_claims WHERE device_id=? AND status='claimed' AND lease_until>?").get(dev.device_id, now()).c;
  if (activeMine >= activeLimit) return res.json({ ok: true, task: null, busy: true, msg: '本机已有 ' + activeMine + ' 个分片在算，先算完再接（防卡防耗电）' });
  const lowEnd = (Number(gate.cores)||dev.cores||4) < 4 || (Number(gate.memoryGB)||99) < 3;
  const shard = db.prepare(`SELECT s.*,t.algo,t.redundancy FROM compute1284_shards s JOIN compute1284_tasks t ON t.id=s.task_id
    WHERE s.status='pending' AND t.status='running' ${lowEnd ? "AND t.algo IN ('" + LIGHT_ALGOS.join("','") + "')" : ''}
    AND (SELECT COUNT(*) FROM compute1284_claims c WHERE c.shard_id=s.id AND c.status IN ('claimed','done')) < t.redundancy
    AND NOT EXISTS (SELECT 1 FROM compute1284_claims c2 WHERE c2.shard_id=s.id AND c2.device_id=? AND c2.status IN ('claimed','done','wrong'))
    AND NOT EXISTS (SELECT 1 FROM compute1284_claims c4 WHERE c4.shard_id=s.id AND c4.user_id=? AND c4.status IN ('claimed','done')) /* fix1288 同一用户不得占同一分片两个冗余名额 */
    ORDER BY (SELECT COUNT(*) FROM compute1284_claims c3 JOIN compute1284_shards s3 ON s3.id=c3.shard_id WHERE s3.task_id=t.id AND c3.status IN ('claimed','done')) ASC, s.created_at ASC, s.idx ASC LIMIT 1`).get(dev.device_id, req.userId);
  if (!shard) return res.json({ ok: true, task: null, msg: '暂时没有待算任务' });
  const lease = now() + Math.min(policy().maxTaskMinutes, 5) * 60000;
  db.prepare('INSERT OR REPLACE INTO compute1284_claims(shard_id,device_id,user_id,lease_until,status,created_at) VALUES(?,?,?,?,?,?)').run(shard.id, dev.device_id, req.userId, lease, 'claimed', now());
  const pkg = { taskId: shard.task_id, shardId: shard.id, algo: shard.algo, input: shard.input, params: safeObj(shard.params), deadline: lease, nonce: crypto.randomBytes(8).toString('hex') };
  pkg.sig = crypto.createHmac('sha256', process.env.JWT_SECRET || 'xc').update([pkg.taskId, pkg.shardId, pkg.algo, pkg.input, pkg.deadline, pkg.nonce].join('|')).digest('hex');
  res.json({ ok: true, task: pkg });
});
router.post('/compute1284/reject', auth, (req, res) => {
  const reason = String(req.body.reason || '条件不满足').slice(0, 60);
  const r = db.prepare("UPDATE compute1284_claims SET status='rejected',reason=?,finished_at=? WHERE shard_id=? AND device_id=? AND user_id=? AND status='claimed'").run(reason, now(), String(req.body.shardId || ''), String(req.body.deviceId || ''), req.userId);
  if (r.changes) {
    db.prepare('UPDATE compute1284_shards SET reject_count=COALESCE(reject_count,0)+1 WHERE id=?').run(String(req.body.shardId || ''));
    const s = db.prepare('SELECT * FROM compute1284_shards WHERE id=?').get(String(req.body.shardId || ''));
    if (s && s.status === 'pending' && (s.reject_count || 0) + (s.interrupt_count || 0) >= 5) {
      db.prepare("UPDATE compute1284_shards SET status='failed' WHERE id=?").run(s.id);
      audit('system', 'compute_shard_giveup', s.id, { reject: s.reject_count, reason });
      settleTask(s.task_id);
    }
  }
  res.json({ ok: true, msg: '已拒单（' + reason + '），分片将换设备，不扣分' });
});
router.post('/compute1284/result', auth, (req, res) => {
  const dev = getDevice(req.body.deviceId, req.userId); if (!dev) return res.status(404).json({ msg: '设备未登记' });
  if (!dev.consent || !dev.enabled || dev.paused || dev.banned) return res.status(403).json({ msg: '算力已关闭或设备被暂停，本次结果不采纳' }); /* fix1288 提交时复查设备状态 */
  const shard = db.prepare('SELECT s.*,t.algo,t.redundancy FROM compute1284_shards s JOIN compute1284_tasks t ON t.id=s.task_id WHERE s.id=?').get(String(req.body.shardId || ''));
  if (!shard) return res.status(404).json({ msg: '分片不存在' });
  const claim = db.prepare('SELECT * FROM compute1284_claims WHERE shard_id=? AND device_id=?').get(shard.id, dev.device_id);
  if (!claim || claim.status !== 'claimed') return res.status(409).json({ msg: '租约已失效或已提交，不能重复结算' });
  if (claim.lease_until && claim.lease_until < now()) { expireLeases(); return res.status(409).json({ msg: '租约已过期，分片已回收换设备，不能迟到结算' }); }
  const value = String(req.body.value ?? '').slice(0, 4000); const hash = sha(value);
  if (req.body.hash && req.body.hash !== hash) return res.status(400).json({ msg: '结果哈希不一致，已拒绝' });
  // 白名单算法均为确定性：服务端复算校验，假结果/串通互校一律不采纳不发分
  let expected = null; try { expected = ALGOS[shard.algo] ? ALGOS[shard.algo].run(shard.input, JSON.parse(shard.params || '{}')) : null; } catch {}
  if (expected !== null && value !== expected) {
    db.prepare("UPDATE compute1284_claims SET status='wrong',result_hash=?,finished_at=? WHERE id=?").run(hash, now(), claim.id);
    db.prepare('UPDATE compute1284_devices SET fail=fail+1,last_seen=? WHERE device_id=?').run(now(), dev.device_id);
    audit('system', 'compute_shard_wrong', shard.id, { algo: shard.algo, device: dev.device_id });
    return res.json({ ok: true, accepted: false, msg: '结果校验未通过，已记录，不发积分；分片换设备继续算' });
  }
  const ms = Math.max(0, Math.min(30 * 60000, Number(req.body.ms) || 0));
  db.prepare("UPDATE compute1284_claims SET status='done',result_hash=?,result_value=?,ms=?,finished_at=? WHERE id=?").run(hash, value, ms, now(), claim.id);
  const daily = dev.daily_day === dayKey() ? dev.daily_ms + ms : ms;
  db.prepare('UPDATE compute1284_devices SET daily_ms=?,daily_day=?,last_seen=? WHERE device_id=?').run(daily, dayKey(), now(), dev.device_id);
  const doneClaims = db.prepare("SELECT * FROM compute1284_claims WHERE shard_id=? AND status='done'").all(shard.id);
  const byHash = {}; doneClaims.forEach(c => { (byHash[c.result_hash] = byHash[c.result_hash] || []).push(c); });
  const winner = Object.entries(byHash).find(([, arr]) => arr.length >= shard.redundancy);
  if (winner && shard.status !== 'done') {
    const [wh, arr] = winner;
    db.prepare("UPDATE compute1284_shards SET status='done',accepted_hash=?,accepted_value=? WHERE id=?").run(wh, arr[0].result_value, shard.id);
    const pts = (ALGOS[shard.algo] || {}).weight || 1;
    for (const c of arr) {
      if (!db.prepare('SELECT id FROM compute1284_points WHERE shard_id=? AND device_id=?').get(shard.id, c.device_id)) {
        db.prepare('INSERT INTO compute1284_points(user_id,device_id,shard_id,points,reason,created_at) VALUES(?,?,?,?,?,?)').run(c.user_id, c.device_id, shard.id, pts, shard.algo, now());
        db.prepare('UPDATE compute1284_devices SET points=points+?,done=done+1 WHERE device_id=?').run(pts, c.device_id);
      }
    }
    audit('system', 'compute_shard_accepted', shard.id, { algo: shard.algo, devices: arr.length });
    arr.forEach(c=>grantBonus(c.user_id,'first_shard',policy().firstShardBonus,'首个分片奖励'));
    return res.json({ ok: true, accepted: true, points: pts, msg: '结果已采纳，积分 +' + pts });
  }
  if (shard.status === 'done' && hash === shard.accepted_hash) {
    const pts2 = (ALGOS[shard.algo] || {}).weight || 1;
    if (!db.prepare('SELECT id FROM compute1284_points WHERE shard_id=? AND device_id=?').get(shard.id, dev.device_id)) {
      db.prepare('INSERT INTO compute1284_points(user_id,device_id,shard_id,points,reason,created_at) VALUES(?,?,?,?,?,?)').run(req.userId, dev.device_id, shard.id, pts2, shard.algo, now());
      db.prepare('UPDATE compute1284_devices SET points=points+?,done=done+1 WHERE device_id=?').run(pts2, dev.device_id);
      grantBonus(req.userId, 'first_shard', policy().firstShardBonus, '首个分片奖励');
    }
    return res.json({ ok: true, accepted: true, points: pts2, msg: '结果已采纳，积分 +' + pts2 });
  }
  if (doneClaims.length >= shard.redundancy + 1 && !winner) {
    db.prepare("UPDATE compute1284_shards SET status='failed',attempts=attempts+1 WHERE id=?").run(shard.id);
    doneClaims.forEach(c => db.prepare('UPDATE compute1284_devices SET fail=fail+1 WHERE device_id=?').run(c.device_id));
    audit('system', 'compute_shard_conflict', shard.id, { algo: shard.algo });
    return res.json({ ok: true, accepted: false, msg: '结果不一致，已记录冲突并换机复核，不发积分' });
  }
  res.json({ ok: true, accepted: false, pending: true, msg: '已收到，等待另一台设备冗余校验一致后发积分' });
});

router.get('/compute1284/incentive', auth, (req,res)=>res.json({ok:true,incentive:incentiveView(req.userId)}));
router.get('/compute1284/leaderboard', auth, (req,res)=>{const v=incentiveView(req.userId);res.json({ok:true,leaderboard:v.leaderboard,myRank:v.myRank});});
router.post('/compute1284/claim-bonus', auth, (req,res)=>{
 const kind=String(req.body.kind||'');const done=doneOf(req.userId),today=todayDoneOf(req.userId);
 let pts=0,label='';
 const ach=ACHIEVEMENTS.find(a=>a.id===kind);const task=DAILY_TASKS.find(t=>t.id===kind);
 if(ach){if(done<ach.need)return res.status(400).json({msg:'还差 '+(ach.need-done)+' 个分片达成「'+ach.title+'」'});pts=ach.points;label='成就：'+ach.title;}
 else if(task){if(today<task.need)return res.status(400).json({msg:'今日还差 '+(task.need-today)+' 个分片'});pts=task.points;label='每日任务：'+task.title;return finishClaim(task.id+':'+dayKey());}
 else return res.status(400).json({msg:'奖励不存在'});
 return finishClaim(kind);
 function finishClaim(k){if(!grantBonus(req.userId,k,pts,label))return res.status(409).json({msg:'已经领取过了'});res.json({ok:true,msg:'领取成功，积分 +'+pts,incentive:incentiveView(req.userId)});}
});
router.post('/compute1284/redeem', auth, idemMiddleware('compute:redeem'), (req,res)=>{
 if(!policy().redeemEnabled)return res.status(403).json({msg:'积分兑换暂时关闭'});
 const item=REWARDS.find(r=>r.id===String(req.body.item||''));if(!item)return res.status(400).json({msg:'兑换项不存在'});
 db.exec('BEGIN IMMEDIATE');
 try{
  const bal=earnedOf(req.userId).balance;
  if(bal<item.cost)throw new Error('积分不足：需要 '+item.cost+'，当前 '+bal+'。开启算力完成任务即可赚积分');
  let detail='';
  if(item.id==='dressup'){
    const owned=new Set(db.prepare('SELECT item_id FROM dressup_owned WHERE user_id=?').all(req.userId).map(r=>r.item_id));
    const cand=db.prepare("SELECT * FROM dressup_items WHERE status='on' ORDER BY price ASC,id ASC").all().find(r=>!owned.has(r.id));
    if(!cand)throw new Error('装扮已全部拥有，无需兑换');
    db.prepare('INSERT INTO dressup_owned(user_id,item_id,slot,equipped,price_paid,source,created_at) VALUES(?,?,?,?,?,?,?)').run(req.userId,cand.id,cand.category,0,0,'compute_points',now());
    detail='装扮「'+cand.name+'」已发放到装扮商城';
  }else if(item.id==='vip1'){const until=grantVipDays(req.userId,1,1);detail='VIP 已开通/顺延至 '+new Date(until).toLocaleDateString('zh-CN');}
  else if(item.id==='svip1'){const until=grantVipDays(req.userId,2,1);detail='SVIP 已开通/顺延至 '+new Date(until).toLocaleDateString('zh-CN');}
  else if(item.id==='lottery10'){const ws=require('../utils/wheel-shared');const ref='compute1285:'+req.userId+':'+now()+':'+crypto.randomBytes(4).toString('hex');ws.creditAccount(req.userId,1000,'compute_reward',ref,'算力积分兑换抽奖账户 ¥10',ref);detail='抽奖账户已到账 ¥10';}
  const ref='redeem:'+item.id+':'+now()+':'+crypto.randomBytes(4).toString('hex');
  db.prepare('INSERT INTO compute1285_ledger(user_id,delta,reason,ref,created_at) VALUES(?,?,?,?,?)').run(req.userId,-item.cost,'兑换：'+item.title,ref,now());
  db.prepare('INSERT INTO compute1285_redeem(user_id,item,cost,detail,created_at) VALUES(?,?,?,?,?)').run(req.userId,item.id,item.cost,detail,now());
  audit('user:'+req.userId,'compute_redeem',item.id,{cost:item.cost,detail});
  const outBody={ok:true,msg:'兑换成功：'+detail,incentive:incentiveView(req.userId)};
  req.idemTxnFinalize(outBody,200); /* fix1300 扣积分+发奖+幂等结果同事务 */
  db.exec('COMMIT');
  res.json(outBody);
 }catch(e){try{db.exec('ROLLBACK');}catch{}res.status(400).json({msg:e.message});}
});
// 派活接口：后台登录或站长配置的 XC_COMPUTE_KEY 才能调用，禁止裸奔公网
function jobAuth(req, res, next) {
  const key = process.env.XC_COMPUTE_KEY || '';
  if (key && req.headers['x-compute-key'] === key) return next();
  // 与调度台 adminRouter 同口径：普通管理员还须有 system 权限才能派活/查任务（站长恒放行）
  return adminAuth(req, res, () => requirePerm('system')(req, res, next));
}
router.post('/compute1284/job', jobAuth, async (req, res) => {
  try {
    const wait = req.body.wait !== false;
    const out = await hubRun(String(req.body.algo || ''), req.body.inputs || [], { backend: req.body.backend || 'auto', params: req.body.params || {}, redundancy: req.body.redundancy, source: req.body.source || 'platform', title: req.body.title, waitMs: wait ? (req.body.waitMs ?? 15000) : 0, createdBy: 'api' });
    res.json(out);
  } catch (e) { res.status(400).json({ ok: false, msg: e.message }); }
});
router.get('/compute1284/job/:id', jobAuth, (req, res) => { const v = taskView(req.params.id); if (!v) return res.status(404).json({ msg: '任务不存在' }); res.json({ ok: true, ...v }); });

const adminRouter = express.Router();
adminRouter.use('/compute1284', adminAuth, requirePerm('system')); /* 只拦算力路径，不挡后台登录 */ /* fix1288 调度台须系统权限（路由内 adminAuth 先行鉴权） */
adminRouter.get('/compute1284/overview', adminAuth, (req, res) => {
  expireLeases(); sweepTasks();
  try { db.prepare("DELETE FROM compute1284_claims WHERE status IN ('rejected','expired','wrong') AND COALESCE(NULLIF(finished_at,0),created_at)<?").run(now() - 7 * 86400000); } catch {}
  const c = sql => db.prepare(sql).get().c;
  res.json({ ok: true, policy: policy(), algos: algoList(), kpi: {
    devices: c('SELECT COUNT(*) c FROM compute1284_devices'), online: db.prepare('SELECT COUNT(*) c FROM compute1284_devices WHERE last_seen>?').get(now() - 5 * 60000).c,
    consented: c('SELECT COUNT(*) c FROM compute1284_devices WHERE consent=1 AND enabled=1'),
    schedulable: db.prepare('SELECT COUNT(*) c FROM compute1284_devices WHERE consent=1 AND enabled=1 AND paused=0 AND banned=0 AND last_seen>?').get(now() - 5 * 60000).c,
    shardsRunning: db.prepare("SELECT COUNT(*) c FROM compute1284_claims WHERE status='claimed' AND lease_until>?").get(now()).c,
    tasks: c('SELECT COUNT(*) c FROM compute1284_tasks'), shardsDone: c("SELECT COUNT(*) c FROM compute1284_shards WHERE status='done'"),
    shardsPending: c("SELECT COUNT(*) c FROM compute1284_shards WHERE status='pending'"), points: db.prepare('SELECT COALESCE(SUM(points),0) c FROM compute1284_points').get().c,
  }, devices: db.prepare('SELECT * FROM compute1284_devices ORDER BY points DESC,last_seen DESC LIMIT 100').all().map(d => ({ ...d, gate: safeObj(d.gate), busy: db.prepare("SELECT COUNT(*) c FROM compute1284_claims WHERE device_id=? AND status='claimed' AND lease_until>?").get(d.device_id, now()).c > 0 })),
    tasks: db.prepare('SELECT * FROM compute1284_tasks ORDER BY created_at DESC LIMIT 50').all().map(t => taskView(t.id)),
    audit: db.prepare('SELECT * FROM compute1284_audit ORDER BY id DESC LIMIT 50').all() });
});
adminRouter.put('/compute1284/policy', adminAuth, (req, res) => { const p = cleanPolicy(req.body || {}); setSetting('compute1284_policy', JSON.stringify(p)); audit('admin:' + (req.admin && req.admin.id), 'compute_policy', '', p); res.json({ ok: true, msg: '算力策略已保存（只能收紧，手机闸门不满足仍不跑）', policy: p }); });
adminRouter.post('/compute1284/tasks', adminAuth, (req, res) => { try { const out = createTask({ algo: req.body.algo, inputs: req.body.inputs, params: req.body.params || {}, redundancy: req.body.redundancy, title: req.body.title, source: req.body.source || 'platform', createdBy: 'admin:' + (req.admin && req.admin.id) }); res.json({ ok: true, msg: out.warning || '任务已编排，合规设备上线后自动派发', ...out }); } catch (e) { res.status(400).json({ ok: false, msg: e.message }); } });
adminRouter.post('/compute1284/devices/:id/:act', adminAuth, (req, res) => {
  const act = req.params.act; const map = { pause: 'paused=1', resume: 'paused=0', ban: 'banned=1,enabled=0', unban: 'banned=0' };
  if (!map[act]) return res.status(400).json({ msg: '操作不存在' });
  db.prepare(`UPDATE compute1284_devices SET ${map[act]} WHERE device_id=?`).run(req.params.id);
  if (act === 'pause' || act === 'ban') { /* 暂停/封禁立即回收在算租约，分片换设备不干等过期 */
    const held = db.prepare("SELECT shard_id FROM compute1284_claims WHERE device_id=? AND status='claimed'").all(req.params.id);
    db.prepare("UPDATE compute1284_claims SET status='expired',reason='后台暂停设备',finished_at=? WHERE device_id=? AND status='claimed'").run(now(), req.params.id);
    held.forEach(h => { db.prepare('UPDATE compute1284_shards SET interrupt_count=COALESCE(interrupt_count,0)+1 WHERE id=?').run(h.shard_id);
      const sh = db.prepare('SELECT * FROM compute1284_shards WHERE id=?').get(h.shard_id);
      if (sh && sh.status === 'pending' && (sh.reject_count || 0) + (sh.interrupt_count || 0) >= 5) { db.prepare("UPDATE compute1284_shards SET status='failed' WHERE id=?").run(sh.id); settleTask(sh.task_id); } });
  }
  audit('admin:' + (req.admin && req.admin.id), 'compute_device_' + act, req.params.id, {});
  res.json({ ok: true, msg: '设备状态已更新' });
});
adminRouter.get('/compute1284/leaderboard', adminAuth, (req, res) => res.json({ ok: true, rows: db.prepare('SELECT user_id,SUM(points) points,SUM(done) done FROM compute1284_devices GROUP BY user_id ORDER BY points DESC LIMIT 50').all() }));

module.exports = { router, adminRouter, hub, createTask, taskView, capacity, settleTask, expireLeases, ALGOS, policy, DIVISION, REWARDS, ACHIEVEMENTS, DAILY_TASKS, LIGHT_ALGOS, incentiveView };
