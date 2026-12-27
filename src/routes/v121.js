/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* v1.21：人脸自适应/难例后台 + 开源组件声明与开关 + MOSS 可选模型路由。
   MOSS 双层开关：后台 AI 总开关(econ120_ai_enabled,默认关)+用户个人开关(econ_user_stats.ai_on,默认关)
   + MOSS 自身启用开关(默认关)，任一关不调用。优先 MOSS，失败熔断降级既有模型链(Kimi/智谱等)。
   本地 vLLM 仅配置地址(2核2G 不本地跑大模型)，远程 API 同走 OpenAI 兼容接口。 */
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');
const { adminAuth, isOwner } = require('../middleware/admin-auth');
const face121 = require('../utils/face121');
const aiCore = require('../utils/ai-core');

db.exec(`
CREATE TABLE IF NOT EXISTS moss121_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0,
 scene TEXT DEFAULT '', provider TEXT DEFAULT '', model TEXT DEFAULT '', ok INTEGER DEFAULT 1,
 degraded INTEGER DEFAULT 0, ms INTEGER DEFAULT 0, err TEXT DEFAULT '', created_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS moss121_usage(user_id INTEGER, day TEXT, scene TEXT, cnt INTEGER DEFAULT 0,
 PRIMARY KEY(user_id,day,scene));
`);
const getS = (k, d) => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; };
const setS = (k, v) => db.prepare('INSERT INTO site_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const ok = (res, d) => res.json({ code: 0, msg: '操作成功', data: d });
const fail = (res, e) => res.status(e.status || 400).json({ code: e.status || 400, msg: e.message });
const wrap = fn => async (req, res) => { try { ok(res, await fn(req)); } catch (e) { fail(res, e); } };
const err = (m, s) => Object.assign(new Error(m), { status: s || 400 });

/* ---------- 开源组件清单（已有能力等价接入，不塞大二进制；开关关=前端不加载对应入口） ---------- */
const OSS = [
  { key: 'insightface', name: 'InsightFace（选型参考）', license: 'MIT（模型另见官方）', use: '人脸检测/特征选型参考；当前运行 face-svc 本地模型，未打包其权重', status: 'reference' },
  { key: 'facenet', name: 'FaceNet 思路', license: 'MIT', use: '128维特征向量+欧氏距离比对（现行实现）', status: 'active' },
  { key: 'mtcnn', name: 'MTCNN 思路', license: 'MIT', use: '人脸框/关键点前置过滤（现行 face-svc 等价实现）', status: 'active' },
  { key: 'labelstudio', name: 'Label Studio（思路）', license: 'Apache-2.0', use: '难例池标注审核（后台内置等价页，未引入本体）', status: 'active' },
  { key: 'zxing', name: 'ZXing / jsQR', license: 'Apache-2.0 / MIT', use: '扫码与二维码生成', status: 'active' },
  { key: 'webrtc', name: 'WebRTC', license: 'BSD', use: '音视频通话 P2P', status: 'active' },
  { key: 'echarts', name: 'ECharts 思路', license: 'Apache-2.0', use: '行情/通胀图表（现行 Canvas 等价绘制）', status: 'active' },
  { key: 'ffmpeg', name: 'FFmpeg', license: 'LGPL/GPL（按构建）', use: '视频处理选型参考，未打包二进制', status: 'reference' },
  { key: 'opencv', name: 'OpenCV', license: 'Apache-2.0', use: '图像算法选型参考，未打包', status: 'reference' },
  { key: 'libsodium', name: 'libsodium 思路', license: 'ISC', use: '加密签名（现行 Node crypto 等价）', status: 'active' },
  { key: 'mediapipe', name: 'MediaPipe（人脸网格）', license: 'Apache-2.0', use: '照妖镜原生辅助配置位，未打包模型，当前本地 JS 等价实现', status: 'reference' },
  { key: 'litert', name: 'LiteRT（原 TFLite）', license: 'Apache-2.0', use: '本地 AI 图检测配置位，未打包大模型', status: 'reference' },
  { key: 'gpuimage', name: 'GPUImage', license: 'Apache-2.0', use: '原生 GPU 滤镜配置位，当前 Canvas 滤镜等价实现', status: 'reference' },
  { key: 'toolbox-js', name: '照妖镜工具箱 JS（自研）', license: 'MIT（站内自研）', use: '磨皮/翻拍/压缩链/ELA/噪声/LSB/AI痕迹/反美颜，APK assets/toolbox 离线运行不上传', status: 'active' },
  { key: 'openmoss', name: 'OpenMOSS', license: '代码 Apache-2.0；moss-moon-003 权重 AGPL-3.0，商用/公开部署须按官方报备；新版 VL/TTS/Image 多为 Apache-2.0，上线前核模型卡', use: '可选模型路由（默认关）', status: 'optional' },
  { key: 'just-player-ref', name: 'Just Player（功能参考）', license: 'Unlicense（本体）；Media3 Apache-2.0；FFmpeg/dav1d 等原生解码库协议另计，未打包', use: '视频播放器手势/倍速/画中画/断点续播等功能参考，小聊自研实现，未复制其代码素材商标，未塞其APK二进制', status: 'reference' },
  { key: 'music-ref', name: 'Music 本地播放器（功能参考）', license: '专有/未核实开源协议', use: '睡眠定时/变速/M3U导入导出等功能参考，小聊自研实现，未复制其代码素材商标', status: 'reference' },
  { key: 'maple-stock-ref', name: 'MapleStock 枫叶对战（玩法借鉴）', license: 'MIT（FengYeTrade/MapleStock，声明不完整）', use: '10 只 A 股对战房/90 万模拟资金/倒计时砸盘/买入拉升/富豪榜等玩法参数借鉴；小聊自研实现，未复制其代码、素材与默认口令', status: 'reference' },
  { key: 'vllm', name: 'vLLM', license: 'Apache-2.0', use: '本地部署 MOSS 的推理服务（站长自备 GPU 机器）', status: 'optional' },
];
function ossState() { return OSS.map(o => ({ ...o, enabled: getS('oss121_' + o.key, '1') !== '0' })); }

/* ---------- MOSS 配置 ---------- */
const MOSS_DEFAULTS = { moss121_enabled: '0', moss121_mode: 'remote', moss121_base_url: '', moss121_model: '',
  moss121_vl_model: '', moss121_tts_on: '0', moss121_image_on: '0', moss121_daily_limit: '20',
  moss121_image_daily: '5', moss121_tts_daily: '20', moss121_timeout_ms: '15000', moss121_max_tokens: '800',
  moss121_prompt_war: '你是局势分析助手，客观描述站内模拟战局，不预测确定胜负，不编造数据。',
  moss121_prompt_chat: '你是小聊的 AI 辅助，简洁回答，标注仅供参考。' };
function mossCfg() {
  const o = {}; for (const k of Object.keys(MOSS_DEFAULTS)) o[k.slice(8)] = getS(k, MOSS_DEFAULTS[k]);
  o.enabled = o.enabled === '1'; o.tts_on = o.tts_on === '1'; o.image_on = o.image_on === '1';
  o.key_set = !!getS('moss121_key_enc', ''); o.key_mask = o.key_set ? '••••' + getS('moss121_key_tail', '') : '';
  o.daily_limit = clamp(o.daily_limit, 0, 10000, 20); o.timeout_ms = clamp(o.timeout_ms, 1000, 60000, 15000);
  return o;
}
function mossKey() { try { return aiCore.decryptEnc(getS('moss121_key_enc', '')) || ''; } catch { return ''; } }
/* 熔断：连续失败>=5 熔断3分钟（进程内） */
let mossFails = 0, mossOpenUntil = 0;
function aiGate(uid) {
  if (getS('econ120_ai_enabled', '0') !== '1') throw err('AI 辅助未开启（后台总开关关闭）', 403);
  let on = 0; try { const r = db.prepare('SELECT ai_on FROM econ_user_stats WHERE user_id=?').get(uid); on = r ? r.ai_on : 0; } catch {}
  if (!on) throw err('AI 辅助未开启（请先打开个人开关）', 403);
  if (!mossCfg().enabled) throw err('MOSS 未启用（后台开关关闭）', 403);
}
function dayKey() { return new Date().toISOString().slice(0, 10); }
function quotaCheck(uid, scene, limit) {
  const r = db.prepare('SELECT cnt FROM moss121_usage WHERE user_id=? AND day=? AND scene=?').get(uid, dayKey(), scene);
  if (limit > 0 && r && r.cnt >= limit) throw err('今日该场景额度已用完', 429);
}
function quotaUse(uid, scene) {
  db.prepare('INSERT INTO moss121_usage(user_id,day,scene,cnt) VALUES (?,?,?,1) ON CONFLICT(user_id,day,scene) DO UPDATE SET cnt=cnt+1').run(uid, dayKey(), scene);
}
const SCENES = { war: '战报/局势解读', chat: '聊天辅助', review: '内容审核建议', stock: '行情解读', tts: '语音播报稿', poster: '海报/公告文案' };
async function mossCall(uid, scene, text) {
  aiGate(uid);
  const c = mossCfg();
  if (scene === 'tts' && !c.tts_on) throw err('MOSS-TTS 子开关未开启', 403);
  if (scene === 'poster' && !c.image_on) throw err('MOSS-Image 子开关未开启', 403);
  const limit = scene === 'poster' ? clamp(c.image_daily, 0, 1000, 5) : scene === 'tts' ? clamp(c.tts_daily, 0, 1000, 20) : c.daily_limit;
  quotaCheck(uid, scene, limit);
  const sys = scene === 'war' ? c.prompt_war : c.prompt_chat;
  const messages = [{ role: 'system', content: sys + ' 输出须标注：AI 辅助内容，仅供参考。' }, { role: 'user', content: String(text || '').slice(0, 4000) }];
  const t0 = Date.now(); quotaUse(uid, scene);
  const log = (provider, model, okk, degraded, e) => { try { db.prepare('INSERT INTO moss121_logs(user_id,scene,provider,model,ok,degraded,ms,err,created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(uid, scene, provider, model || '', okk ? 1 : 0, degraded ? 1 : 0, Date.now() - t0, String(e || '').slice(0, 200), Date.now()); } catch {} };
  /* 优先 MOSS（配置了地址+模型且未熔断） */
  if (c.base_url && c.model && Date.now() >= mossOpenUntil) {
    try {
      const r = await Promise.race([
        aiCore.callUpstream({ messages, maxTokens: clamp(c.max_tokens, 64, 4096, 800), override: { base_url: aiCore.normalizeBaseUrl(c.base_url), api_key: mossKey(), text_model: scene === 'review' && c.vl_model ? c.vl_model : c.model } }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('MOSS 超时')), c.timeout_ms)),
      ]);
      if (r && r.text) { mossFails = 0; log('moss', r.model || c.model, true, false); return { text: r.text, provider: 'moss', model: r.model || c.model, degraded: false, note: 'AI 辅助内容，仅供参考' }; }
      throw new Error('MOSS 返回空内容');
    } catch (e) {
      mossFails++; if (mossFails >= 5) { mossOpenUntil = Date.now() + 180000; mossFails = 0; }
      log('moss', c.model, false, false, e.message);
      /* 降级既有模型链 */
      try {
        const r2 = await aiCore.callUpstream({ messages, maxTokens: clamp(c.max_tokens, 64, 4096, 800) });
        if (r2 && r2.text) { log(r2.config_name || 'fallback', r2.model, true, true); return { text: r2.text, provider: r2.config_name || 'fallback', model: r2.model || '', degraded: true, note: 'MOSS 不可用已降级；AI 辅助内容，仅供参考' }; }
      } catch (e2) { log('fallback', '', false, true, e2.message); }
      throw err('MOSS 与备用模型均不可用：' + String(e.message || '').slice(0, 120), 503);
    }
  }
  /* 未配 MOSS 地址：直接走既有链并如实标注 */
  try {
    const r2 = await aiCore.callUpstream({ messages, maxTokens: clamp(c.max_tokens, 64, 4096, 800) });
    if (r2 && r2.text) { log(r2.config_name || 'fallback', r2.model, true, true); return { text: r2.text, provider: r2.config_name || 'fallback', model: r2.model || '', degraded: true, note: 'MOSS 未配置地址，已走备用模型；AI 辅助内容，仅供参考' }; }
    throw new Error('备用模型返回空内容');
  } catch (e) { log('fallback', '', false, true, e.message); throw err('模型不可用：' + String(e.message || '').slice(0, 120), 503); }
}

/* ================= 用户接口 ================= */
const router = express.Router(); router.use(auth);
router.get('/face/state', wrap(req => {
  const p = face121.prefs(req.userId); const c = face121.cfg();
  const hard = db.prepare('SELECT COUNT(*) c FROM face121_hard WHERE user_id=?').get(req.userId).c;
  return { adapt_on: !!p.adapt_on, adapt_global_on: c.adapt_global_on, adapt_count: p.adapt_count || 0,
    hard_optin: !!p.hard_optin, hard_samples: hard, hard_collect_on: c.hard_collect_on,
    liveness_on: c.liveness_on, frames: c.frames, image_policy: c.image_policy,
    note: '难例仅存元数据（距离/质量/光线/姿态），不存原图与特征；默认关，撤回即删。' };
}));
router.post('/face/prefs', wrap(req => {
  const b = req.body || {}; const p = face121.prefs(req.userId);
  if (typeof b.adapt_on === 'boolean') db.prepare('UPDATE face121_prefs SET adapt_on=?,updated_at=? WHERE user_id=?').run(b.adapt_on ? 1 : 0, Date.now(), req.userId);
  if (typeof b.hard_optin === 'boolean') {
    if (b.hard_optin && b.agree !== true) throw err('需单独勾选同意后才能开启难例授权');
    if (b.hard_optin) { db.prepare('UPDATE face121_prefs SET hard_optin=1,hard_consented_at=?,updated_at=? WHERE user_id=?').run(Date.now(), Date.now(), req.userId); face121.audit('user:' + req.userId, 'hard_optin', ''); }
    else { const n = db.prepare('DELETE FROM face121_hard WHERE user_id=?').run(req.userId).changes;
      db.prepare('UPDATE face121_prefs SET hard_optin=0,updated_at=? WHERE user_id=?').run(Date.now(), req.userId);
      face121.audit('user:' + req.userId, 'hard_withdraw', 'deleted ' + n); }
  }
  const p2 = face121.prefs(req.userId);
  return { adapt_on: !!p2.adapt_on, hard_optin: !!p2.hard_optin };
}));
router.post('/face/hard/clear', wrap(req => ({ deleted: db.prepare('DELETE FROM face121_hard WHERE user_id=?').run(req.userId).changes })));
router.get('/oss', wrap(() => ({ items: ossState() })));
router.get('/moss/state', wrap(req => {
  const c = mossCfg();
  let myOn = 0; try { const r = db.prepare('SELECT ai_on FROM econ_user_stats WHERE user_id=?').get(req.userId); myOn = r ? r.ai_on : 0; } catch {}
  return { global_on: getS('econ120_ai_enabled', '0') === '1', my_on: !!myOn, moss_enabled: c.enabled,
    mode: c.mode, model: c.model, configured: !!(c.base_url && c.model), scenes: SCENES,
    tts_on: c.tts_on, image_on: c.image_on, daily_limit: c.daily_limit };
}));
router.post('/moss/call', wrap(async req => {
  const scene = String((req.body || {}).scene || 'chat');
  if (!SCENES[scene]) throw err('场景不正确');
  const text = String((req.body || {}).text || '').trim();
  if (!text) throw err('请输入内容');
  return mossCall(req.userId, scene, text);
}));

/* ================= 后台接口 ================= */
const admin = express.Router(); admin.use(adminAuth);
function ownerOnly(req) { if (!isOwner(req.admin)) throw err('仅站长可操作', 403); }
admin.get('/state', wrap(() => {
  const c = face121.cfg();
  const faceSet = k => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : null; };
  return {
    face: { ...c, pass_dist: Number(faceSet('face_threshold')) || 0.6, strong_dist: Number(faceSet('face_strong_threshold')) || 0.5,
      vote_ratio: Number(faceSet('face_vote_ratio')) || 0.5, retry_max: Number(faceSet('face_retry_max')) || 50,
      lock_minutes: Number(faceSet('face_lock_minutes')) || 1, master_on: faceSet('face_master_on') !== '0' },
    hard: { total: db.prepare('SELECT COUNT(*) c FROM face121_hard').get().c,
      pending: db.prepare("SELECT COUNT(*) c FROM face121_hard WHERE status='pending'").get().c,
      opted_users: db.prepare('SELECT COUNT(*) c FROM face121_prefs WHERE hard_optin=1').get().c,
      rows: db.prepare('SELECT * FROM face121_hard ORDER BY id DESC LIMIT 100').all() },
    models: db.prepare('SELECT * FROM face121_models ORDER BY id DESC LIMIT 50').all(),
    logs: db.prepare('SELECT * FROM face121_logs ORDER BY id DESC LIMIT 100').all(),
    report: (() => { const t = db.prepare("SELECT COUNT(*) c, SUM(result='ok') okc, SUM(result='suspicious') sc FROM face121_logs").get();
      return { total: t.c, ok: t.okc || 0, suspicious: t.sc || 0, pass_rate: t.c ? Math.round((t.okc || 0) / t.c * 1000) / 10 : 0 }; })(),
    oss: ossState(), moss: mossCfg(),
    moss_logs: db.prepare('SELECT * FROM moss121_logs ORDER BY id DESC LIMIT 50').all(),
    ai_global_on: getS('econ120_ai_enabled', '0') === '1',
  };
}));
admin.post('/face/config', wrap(req => {
  ownerOnly(req); const b = req.body || {};
  const setFace = (k, v) => setS(k, v);
  if (b.pass_dist != null) setFace('face_threshold', clamp(b.pass_dist, 0.3, 0.9, 0.6));
  if (b.strong_dist != null) setFace('face_strong_threshold', clamp(b.strong_dist, 0.2, 0.8, 0.5));
  if (b.suspicious_dist != null) face121.set('face121_suspicious_dist', clamp(b.suspicious_dist, 0.61, 1.2, 0.75));
  if (b.vote_ratio != null) setFace('face_vote_ratio', clamp(b.vote_ratio, 0.1, 1, 0.5));
  if (typeof b.liveness_on === 'boolean') face121.set('face121_liveness_on', b.liveness_on ? '1' : '0');
  if (Array.isArray(b.liveness_actions)) { const a = b.liveness_actions.filter(x => ['blink', 'turn', 'mouth'].includes(x)); if (a.length) face121.set('face121_liveness_actions', a.join(',')); }
  if (b.frames != null) face121.set('face121_frames', Math.round(clamp(b.frames, 3, 6, 5)));
  if (typeof b.adapt_global_on === 'boolean') face121.set('face121_adapt_global_on', b.adapt_global_on ? '1' : '0');
  if (typeof b.hard_collect_on === 'boolean') face121.set('face121_hard_collect_on', b.hard_collect_on ? '1' : '0');
  if (['none', 'temp', 'perm'].includes(b.image_policy)) face121.set('face121_image_policy', b.image_policy);
  if (b.retry_max != null) setFace('face_retry_max', Math.round(clamp(b.retry_max, 1, 1000, 50)));
  if (b.lock_minutes != null) setFace('face_lock_minutes', Math.round(clamp(b.lock_minutes, 1, 1440, 1)));
  face121.audit('admin:' + (req.admin.id || ''), 'face_config', JSON.stringify(Object.keys(b)).slice(0, 200));
  return face121.cfg();
}));
admin.post('/face/hard/review', wrap(req => {
  ownerOnly(req); const b = req.body || {};
  const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(Number).filter(Boolean).slice(0, 200);
  if (!ids.length) throw err('请选择难例');
  if (b.action === 'delete') { const n = db.prepare(`DELETE FROM face121_hard WHERE id IN (${ids.map(() => '?').join(',')})`).run(...ids).changes; face121.audit('admin', 'hard_delete', String(n)); return { deleted: n }; }
  const status = b.action === 'approve' ? 'approved' : b.action === 'reject' ? 'rejected' : null;
  if (!status) throw err('动作不正确');
  const label = String(b.label || '').slice(0, 40);
  const n = db.prepare(`UPDATE face121_hard SET status=?,label=? WHERE id IN (${ids.map(() => '?').join(',')})`).run(status, label, ...ids).changes;
  face121.audit('admin', 'hard_' + status, String(n));
  return { updated: n };
}));
admin.get('/face/hard/export', wrap(() => {
  const rows = db.prepare("SELECT id,reason,dist,quality,light,pose,label,created_at FROM face121_hard WHERE status='approved' ORDER BY id LIMIT 1000").all();
  return { count: rows.length, note: '仅元数据清单（无原图/特征），供离线微调前人工复核；训练须在隔离环境进行', rows };
}));
admin.post('/face/model', wrap(req => {
  ownerOnly(req); const b = req.body || {};
  if (b.action === 'create') {
    const version = String(b.version || '').trim().slice(0, 40); if (!version) throw err('填版本号');
    const info = db.prepare('INSERT INTO face121_models(version,name,status,gray_pct,far,frr,samples,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(version, String(b.name || '').slice(0, 60), 'candidate', 0, clamp(b.far, -1, 1, -1), clamp(b.frr, -1, 1, -1),
        Math.round(clamp(b.samples, 0, 1e9, 0)), String(b.note || '').slice(0, 200), Date.now(), Date.now());
    face121.audit('admin', 'model_create', version); return { id: info.lastInsertRowid };
  }
  const id = Number(b.id); const m = db.prepare('SELECT * FROM face121_models WHERE id=?').get(id);
  if (!m) throw err('模型不存在', 404);
  if (b.action === 'gray') { db.prepare("UPDATE face121_models SET status='gray',gray_pct=?,updated_at=? WHERE id=?").run(Math.round(clamp(b.gray_pct, 1, 100, 10)), Date.now(), id); }
  else if (b.action === 'activate') {
    /* 上线门：误识/拒识不得高于当前 active（有数据时） */
    const cur = db.prepare("SELECT * FROM face121_models WHERE status='active' ORDER BY id DESC LIMIT 1").get();
    if (cur && m.far >= 0 && cur.far >= 0 && m.far > cur.far) throw err('新模型误识率高于现行模型，禁止上线');
    if (cur && m.frr >= 0 && cur.frr >= 0 && m.frr > cur.frr) throw err('新模型拒识率高于现行模型，禁止上线');
    db.prepare("UPDATE face121_models SET status='archived',updated_at=? WHERE status='active'").run(Date.now());
    db.prepare("UPDATE face121_models SET status='active',gray_pct=100,updated_at=? WHERE id=?").run(Date.now(), id);
  } else if (b.action === 'rollback') {
    db.prepare("UPDATE face121_models SET status='archived',updated_at=? WHERE status='active'").run(Date.now());
    db.prepare("UPDATE face121_models SET status='active',gray_pct=100,updated_at=? WHERE id=?").run(Date.now(), id);
  } else throw err('动作不正确');
  face121.audit('admin', 'model_' + b.action, m.version);
  return db.prepare('SELECT * FROM face121_models WHERE id=?').get(id);
}));
admin.post('/oss/toggle', wrap(req => {
  ownerOnly(req); const key = String((req.body || {}).key || '');
  if (!OSS.some(o => o.key === key)) throw err('组件不存在');
  setS('oss121_' + key, (req.body || {}).enabled ? '1' : '0');
  return { items: ossState() };
}));
admin.post('/moss/config', wrap(req => {
  ownerOnly(req); const b = req.body || {};
  const map = { mode: v => ['local', 'remote'].includes(v) ? v : null, base_url: v => aiCore.normalizeBaseUrl(String(v).slice(0, 300)),
    model: v => String(v).slice(0, 100), vl_model: v => String(v).slice(0, 100),
    daily_limit: v => Math.round(clamp(v, 0, 10000, 20)), image_daily: v => Math.round(clamp(v, 0, 1000, 5)),
    tts_daily: v => Math.round(clamp(v, 0, 1000, 20)), timeout_ms: v => Math.round(clamp(v, 1000, 60000, 15000)),
    max_tokens: v => Math.round(clamp(v, 64, 4096, 800)),
    prompt_war: v => String(v).slice(0, 500), prompt_chat: v => String(v).slice(0, 500) };
  for (const [k, fn] of Object.entries(map)) if (b[k] != null) { const v = fn(b[k]); if (v != null) setS('moss121_' + k, v); }
  for (const k of ['enabled', 'tts_on', 'image_on']) if (typeof b[k] === 'boolean') setS('moss121_' + k, b[k] ? '1' : '0');
  if (b.api_key_clear === true) { setS('moss121_key_enc', ''); setS('moss121_key_tail', ''); }
  else if (typeof b.api_key === 'string' && b.api_key.trim() && !/^•+$/.test(b.api_key.trim())) {
    /* 复用 ai-core 加密格式：encryptKey 未导出，用同密钥材料自加密并以 decryptEnc 可解的格式存 */
    const keyMat = crypto.createHash('sha256').update(String(process.env.AI_ENC_KEY || ('ai:' + (process.env.JWT_SECRET || 'dev-secret')))).digest();
    const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', keyMat, iv);
    const ct = Buffer.concat([cipher.update(b.api_key.trim(), 'utf8'), cipher.final()]);
    setS('moss121_key_enc', [iv.toString('hex'), cipher.getAuthTag().toString('hex'), ct.toString('hex')].join(':'));
    setS('moss121_key_tail', b.api_key.trim().slice(-4));
  }
  face121.audit('admin', 'moss_config', JSON.stringify(Object.keys(b).filter(k => k !== 'api_key')).slice(0, 200));
  return mossCfg();
}));
admin.post('/moss/test', wrap(async req => {
  ownerOnly(req); const c = mossCfg();
  if (!c.base_url || !c.model) throw err('先填 MOSS 地址与模型名');
  const t0 = Date.now();
  const r = await Promise.race([
    aiCore.callUpstream({ messages: [{ role: 'user', content: '回复：ok' }], maxTokens: 8, override: { base_url: aiCore.normalizeBaseUrl(c.base_url), api_key: mossKey(), text_model: c.model } }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('超时')), c.timeout_ms))]);
  return { ok: true, ms: Date.now() - t0, model: r.model || c.model, reply: String(r.text || '').slice(0, 60) };
}));

module.exports = { userRouter: router, adminRouter: admin, _test: { mossCfg, ossState, aiGate } };
