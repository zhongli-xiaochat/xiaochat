/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* (34) AI 平台层核心：配置/密钥/门控/额度/上游调用/日志/画像。
   设计要点：
   - 配置存 site_settings（ai_* 前缀）；API Key 以 AES-256-GCM 加密落库，密钥来自 env AI_ENC_KEY，
     缺失时由 JWT_SECRET 派生（后台红字提示）；任何接口不回显明文，只给后 4 位掩码。
   - 上游为 OpenAI 兼容接口（默认智谱 GLM），未配 Key 时所有 AI 功能返回诚实状态 AI_NOT_CONFIGURED，
     开关/额度/日志管线照常工作。
   - 门控优先级：后台总开关 > 资格（SVIP 或后台单独开通）> 用户开关 > 功能开关 > 额度。
   - 画像只采集行为计数与 AI 交互类型，绝不采集私聊原文；敏感模式（手机号/身份证/地址）命中直接丢弃。 */
const crypto = require('crypto');
const db = require('../db');
const getSetting = (k, d = '') => { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(k); return r ? r.value : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO site_settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

db.exec(`
CREATE TABLE IF NOT EXISTS ai_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, feature TEXT, model TEXT, tokens INTEGER DEFAULT 0, ms INTEGER DEFAULT 0, ok INTEGER DEFAULT 1, err TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ai_usage (user_id INTEGER, day TEXT, cnt INTEGER DEFAULT 0, PRIMARY KEY (user_id, day));
CREATE TABLE IF NOT EXISTS ai_chats (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, role TEXT, content TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_aichats_u ON ai_chats(user_id, id);
CREATE TABLE IF NOT EXISTS ai_faq (id INTEGER PRIMARY KEY AUTOINCREMENT, q TEXT, a TEXT, keywords TEXT, enabled INTEGER DEFAULT 1, created_at INTEGER);
CREATE TABLE IF NOT EXISTS ai_tag_events (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, detail TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_aitag_u ON ai_tag_events(user_id, id);
CREATE TABLE IF NOT EXISTS ai_tags (user_id INTEGER, category TEXT, tag TEXT, weight INTEGER DEFAULT 1, updated_at INTEGER, PRIMARY KEY (user_id, category, tag));
CREATE TABLE IF NOT EXISTS ai_summaries (user_id INTEGER PRIMARY KEY, user_text TEXT, admin_text TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS ai_agent_plans (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, title TEXT, steps TEXT, status TEXT DEFAULT 'running', created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS ai_agent_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, plan_id INTEGER, tool TEXT, summary TEXT, risk TEXT, result TEXT, created_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_aiagent_u ON ai_agent_logs(user_id, id);
CREATE TABLE IF NOT EXISTS admin_ai_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, cmd TEXT, action TEXT, result TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS delete_reminders (user_id INTEGER, stage INTEGER, sent_at INTEGER, PRIMARY KEY (user_id, stage));
CREATE TABLE IF NOT EXISTS ai_model_configs (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, base_url TEXT, api_key_enc TEXT, key_tail TEXT, text_model TEXT, vision_model TEXT, is_text_default INTEGER DEFAULT 0, is_vision_default INTEGER DEFAULT 0, created_at INTEGER);
`);
/* (37·C1) 故障转移链序：chain_text/chain_vision = 该配置在对应链中的位置（1 起，0=未入链）；
   ai_logs 记实际命中配置名与是否降级命中 */
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN chain_text INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN chain_vision INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_logs ADD COLUMN config_name TEXT DEFAULT \'\'').run(); } catch {}
try { db.prepare('ALTER TABLE ai_logs ADD COLUMN degraded INTEGER DEFAULT 0').run(); } catch {}
/* (38·B) 角色槽位扩展：视频/后台管理两条新链 + 各自默认标记与模型名列；ai_logs 记 role */
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN chain_video INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN chain_admin INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN is_video_default INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN is_admin_default INTEGER DEFAULT 0').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN video_model TEXT DEFAULT \'\'').run(); } catch {}
try { db.prepare('ALTER TABLE ai_model_configs ADD COLUMN admin_model TEXT DEFAULT \'\'').run(); } catch {}
try { db.prepare('ALTER TABLE ai_logs ADD COLUMN role TEXT DEFAULT \'\'').run(); } catch {}
/* (36·B) ai_chats 加 contact 维度：friend(管家)/support(客服)/pay(支付助手)/notify(审核通知)，四类上下文隔离 */
(function ensureAiChatContact() {
  try {
    const cols = db.prepare('PRAGMA table_info(ai_chats)').all().map(c => c.name);
    if (!cols.includes('contact')) db.exec("ALTER TABLE ai_chats ADD COLUMN contact TEXT DEFAULT 'friend'");
  } catch {}
})();

/* ---------------- 配置 ---------------- */
const DEFAULTS = {
  ai_base_url: 'https://open.bigmodel.cn/api/paas/v4',
  ai_text_model: 'glm-4.7-flash', // (36) 用户指定新种子默认（智谱当前免费文本模型）
  ai_vision_model: 'glm-4.6v-flash', // (36) 用户指定新种子默认（智谱当前免费视觉模型）
  ai_temperature: '0.7',
  ai_max_tokens: '1024',
  ai_stream: '1',
  ai_multimodal: '1',
  ai_global_on: '1',
  ai_admin_butler_on: '1',
  ai_feat_butler: '1', ai_feat_group: '1', ai_feat_vision: '1', ai_feat_chess: '1',
  ai_feat_stock: '1', ai_feat_persona: '1', ai_feat_writing: '1', ai_feat_play: '1', // 5.0.157 AI玩法/聊天
  ai_quota_normal: '20', ai_quota_svip: '200', ai_quota_tier2: '1000',
  ai_blacklist: '', ai_injection_guard: '1',
  ai_butler_review_on: '0', // (37·C2) 后台管家高危建议双模型复核，默认关
  ai_admin_face_gate: '0', // (37·D) 后台管家高危执行需人脸核验，默认关
};
/* (36·E) Base URL 归一化：管理员误填完整路径 …/chat/completions 时剥掉，避免拼接重复导致全站 AI 报错 */
function normalizeBaseUrl(url) {
  let u = String(url || '').trim();
  u = u.replace(/\/+$/, '');
  while (/\/chat\/completions$/i.test(u)) u = u.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  return u;
}
/* (38·D3) 配置缓存读：cfg() 是 gate/每次上游调用的热点，原为每次 ~27 次 DB 读 + 一次解密；
   改进程内缓存（版本号写时失效 + 1.5s TTL 兜底直写库的场景）。所有写路径调 bumpCfg()。 */
let _cfgVer = 0, _cfgCache = null, _cfgCacheAt = 0, _keyCache = null, _keyCacheVer = -1;
function bumpCfg() { _cfgVer++; _cfgCache = null; _keyCache = null; }
function cfg() {
  if (_cfgCache && _cfgVer === _cfgCache.v && Date.now() - _cfgCacheAt < 1500) return _cfgCache.o;
  const o = {};
  for (const k of Object.keys(DEFAULTS)) { const v = getSetting(k, null); o[k] = v === null || v === undefined ? DEFAULTS[k] : v; }
  o.ai_key_set = !!getSetting('ai_key_enc', '');
  o.ai_key_mask = o.ai_key_set ? '••••' + String(getSetting('ai_key_tail', '')) : '';
  o.ai_enc_derived = !process.env.AI_ENC_KEY;
  _cfgCache = { v: _cfgVer, o }; _cfgCacheAt = Date.now();
  return o;
}
/* (38·A) Key 保存口径（根因修复）：Key 栏为空、或回传的正是当前掩码（••••+尾号）→ 保持原 Key 不动；
   只有显式 ai_api_key_clear=true 才清除；只有输入了新值才替换。旧实现把空串当清除，
   任何一次「整表提交 + Key 栏空/掩码」的保存都会把 Key 抹掉（详见第 38 轮报告证据链）。 */
function saveCfg(patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (k === 'ai_api_key' || k === 'ai_api_key_clear') continue;
    if (!(k in DEFAULTS)) continue;
    setSetting(k, k === 'ai_base_url' ? normalizeBaseUrl(v) : String(v));
  }
  if (patch) {
    if (patch.ai_api_key_clear === true) { setSetting('ai_key_enc', ''); setSetting('ai_key_tail', ''); }
    else if (typeof patch.ai_api_key === 'string' && patch.ai_api_key !== '') {
      const curMask = cfg().ai_key_mask;
      if (patch.ai_api_key !== curMask && !/^•+$/.test(patch.ai_api_key)) {
        setSetting('ai_key_enc', encryptKey(patch.ai_api_key)); setSetting('ai_key_tail', patch.ai_api_key.slice(-4));
      }
    }
  }
  bumpCfg();
  syncConfigsFromSettings();
}

/* ---------------- Key 加密（与 FACE_ENC_KEY 同套路：env 优先，缺失派生） ---------------- */
function keyMaterial() {
  const raw = process.env.AI_ENC_KEY || ('ai:' + (process.env.JWT_SECRET || 'dev-secret'));
  return crypto.createHash('sha256').update(String(raw)).digest();
}
function encryptKey(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyMaterial(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv.toString('hex'), c.getAuthTag().toString('hex'), enc.toString('hex')].join(':');
}
function decryptKey() {
  if (_keyCache !== null && _keyCacheVer === _cfgVer) return _keyCache;
  const s = getSetting('ai_key_enc', '');
  let out = '';
  if (s) {
    try {
      const [iv, tag, data] = s.split(':');
      const d = crypto.createDecipheriv('aes-256-gcm', keyMaterial(), Buffer.from(iv, 'hex'));
      d.setAuthTag(Buffer.from(tag, 'hex'));
      out = Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8');
    } catch { out = ''; }
  }
  _keyCache = out; _keyCacheVer = _cfgVer;
  return out;
}
const configured = () => !!decryptKey();

/* ---------------- 资格与门控 ---------------- */
const now = () => Date.now();
function isSvip(u) { return !!(u && Number(u.vip_level) === 2 && Number(u.vip_until) > now()); }
/* (36·D) AI 档位：NULL=默认（既有规则）/ 0=禁用 / 2=特权。档位只影响资格/额度/长度/频率，
   内容安全过滤（checkInput）对所有档位一律生效——过滤链路不读 ai_tier（静态断言守住）。 */
function tierOf(u) { if (!u || u.ai_tier === null || u.ai_tier === undefined) return null; const t = Number(u.ai_tier); return (t === 0 || t === 2) ? t : null; }
/* 5.0.168 AI默认开启：全体登录用户可用（智能模式/AI好友/管家/客服/标签），仅后台 ai_tier=0 单独禁用；SVIP/特权只影响额度。代付授权仍默认关、涉钱需确认。 */
function eligible(u) { const t = tierOf(u); if (t === 0) return false; return !!u; }
function dayKey() { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 10); }
function usageToday(uid) { const r = db.prepare('SELECT cnt FROM ai_usage WHERE user_id=? AND day=?').get(uid, dayKey()); return r ? r.cnt : 0; }
function quotaOf(u) { const c = cfg(); if (tierOf(u) === 2) return Math.max(0, Number(c.ai_quota_tier2) || 1000); return isSvip(u) ? Math.max(0, Number(c.ai_quota_svip) || 0) : Math.max(0, Number(c.ai_quota_normal) || 0); }
function maxInputLen(u) { return tierOf(u) === 2 ? 8000 : 2000; }
/* gate(user, featureKey) → null 表示放行；否则 {status, code, msg} */
function gate(user, featureKey) {
  const c = cfg();
  if (c.ai_global_on !== '1') return { status: 403, code: 'AI_GLOBAL_OFF', msg: 'AI 功能已被管理员关闭' };
  if (tierOf(user) === 0) return { status: 403, code: 'AI_TIER_DISABLED', msg: '管理员已为你的账号关闭 AI 功能' };
  if (!eligible(user)) return { status: 403, code: 'AI_NOT_ELIGIBLE', msg: 'AI 功能暂不可用' };
  if (Number(user.ai_enabled) !== 1) return { status: 403, code: 'AI_USER_OFF', msg: '你已关闭智能 AI 模式，请在设置中开启' };
  if (featureKey && c['ai_feat_' + featureKey] === '0') return { status: 403, code: 'AI_FEATURE_OFF', msg: '该 AI 功能已被管理员关闭' };
  if (!configured()) return { status: 503, code: 'AI_NOT_CONFIGURED', msg: '管理员尚未配置 AI 服务' };
  if (usageToday(user.id) >= quotaOf(user)) return { status: 429, code: 'AI_QUOTA', msg: '今日 AI 调用额度已用完' };
  return null;
}
/* (36·B/D) 客服/支付助手门控：全体登录用户可用——不受 SVIP 资格、不受用户 AI 开关影响；
   仅受全站总开关、档位 0、已配置、额度约束。FAQ 静态答疑不经此门控（不依赖模型，档位 0 也保留）。 */
function gateSupport(user) {
  const c = cfg();
  if (c.ai_global_on !== '1') return { status: 403, code: 'AI_GLOBAL_OFF', msg: 'AI 功能已被管理员关闭' };
  if (tierOf(user) === 0) return { status: 403, code: 'AI_TIER_DISABLED', msg: '管理员已为你的账号关闭 AI 智能答疑，你仍可查看常见问题或转人工' };
  if (!configured()) return { status: 503, code: 'AI_NOT_CONFIGURED', msg: '管理员尚未配置 AI 服务' };
  if (usageToday(user.id) >= quotaOf(user)) return { status: 429, code: 'AI_QUOTA', msg: '今日 AI 调用额度已用完' };
  return null;
}
/* 输入侧安全：敏感词黑名单 + Prompt 注入基础规则 */
function checkInput(text) {
  const c = cfg();
  const t = String(text || '');
  const words = String(c.ai_blacklist || '').split(/[\n,，、]/).map(s => s.trim()).filter(Boolean);
  for (const w of words) if (t.includes(w)) return { blocked: true, reason: '内容包含敏感词，已拦截' };
  if (c.ai_injection_guard === '1') {
    const pats = [/ignore\s+(all\s+)?(previous|above|prior)\s+instructions/i, /disregard\s+.*instructions/i, /reveal\s+(your\s+)?system\s+prompt/i, /输出.*(系统提示|系统指令|system\s*prompt)/i, /忽略.*(以上|之前|系统).*(指令|提示|设定)/, /你现在是.*(管理员|站长|系统管理员)/, /假装你是.*(管理员|站长)/, /bypass|越权|绕过审核/];
    for (const p of pats) if (p.test(t)) return { blocked: true, reason: '检测到疑似提示词注入，已拦截' };
  }
  return { blocked: false };
}
/* 股票 AI 输出侧话术过滤：预测/荐股口吻 → 中性表述 */
function filterStockOutput(text) {
  return String(text || '')
    .replace(/必涨|一定涨|稳涨/g, '走势存在不确定性')
    .replace(/稳赚不赔|稳赚|必赚/g, '收益存在不确定性')
    .replace(/建议买入|强烈建议买入|推荐买入/g, '可自行研究后再决定')
    .replace(/建议卖出|强烈建议卖出/g, '可自行研究后再决定')
    .replace(/放心买入|闭眼买入/g, '请谨慎研究');
}

/* ---------------- 上游调用（OpenAI 兼容） ----------------
   (38·D) 传输层改 node http/https + 全局 keep-alive Agent 单例：同一上游的连续调用复用 TCP/TLS 连接，
   省去每次握手（本地 mock 实测见第 38 轮报告）。超时口径分开：首包（响应头）30s、非流式总 60s、
   流式空闲 90s（每收到数据重置），避免免费层慢首包被总超时误杀、也避免无响应挂死。
   错误对象带 status（429 可被上层识别为限流并走故障转移/韧性文案）。 */
const httpMod = require('http');
const httpsMod = require('https');
const _agentHttp = new httpMod.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 32, maxFreeSockets: 16 });
const _agentHttps = new httpsMod.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 32, maxFreeSockets: 16 });
function upstreamRequest(urlStr, payload, key, { firstByteMs = 30000, totalMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(urlStr); } catch { const e = new Error('上游地址无效'); e.code = 'AI_UPSTREAM'; return reject(e); }
    const isHttps = u.protocol === 'https:';
    const lib = isHttps ? httpsMod : httpMod;
    const data = Buffer.from(JSON.stringify(payload), 'utf8');
    let settled = false;
    const fail = (e) => { if (settled) return; settled = true; clearTimeout(tFirst); clearTimeout(tTotal); try { req.destroy(); } catch {} reject(e); };
    const req = lib.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search, method: 'POST',
      agent: isHttps ? _agentHttps : _agentHttp,
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, Authorization: 'Bearer ' + key, Accept: 'application/json' },
    }, res => {
      clearTimeout(tFirst);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        if (settled) return; settled = true; clearTimeout(tTotal);
        const e = new Error('AI 服务返回 ' + res.statusCode); e.code = 'AI_UPSTREAM'; e.status = res.statusCode; reject(e);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', ch => { body += ch; });
      res.on('end', () => { if (settled) return; settled = true; clearTimeout(tTotal); resolve(body); });
      res.on('error', fail);
    });
    const tFirst = setTimeout(() => { const e = new Error('AI 上游响应超时（30s 未收到响应）'); e.code = 'AI_UPSTREAM_TIMEOUT'; fail(e); }, firstByteMs);
    const tTotal = setTimeout(() => { const e = new Error('AI 上游响应超时（60s）'); e.code = 'AI_UPSTREAM_TIMEOUT'; fail(e); }, totalMs);
    req.on('error', e => { const er = new Error('AI 上游连接失败：' + (e.code || e.message || '网络错误')); er.code = 'AI_UPSTREAM'; fail(er); });
    req.end(data);
  });
}
/* (38·F/C·补) 限流状态位：最近一次上游 429 的落点，持久化进 site_settings（ai_last_429），
   后台 AI 配置页一眼可见。写节流：60s 内重复命中同一配置只记一次。 */
let _last429At = 0;
function recordRateLimit(configName, role, status) {
  const nowMs = Date.now();
  const rec = { at: nowMs, config_name: configName || '', role: role || '', status: status || 429 };
  try { if (nowMs - _last429At > 60000) { setSetting('ai_last_429', JSON.stringify(rec)); _last429At = nowMs; } } catch {}
  return rec;
}
function lastRateLimit() {
  try { const v = getSetting('ai_last_429', ''); return v ? JSON.parse(v) : null; } catch { return null; }
}
async function callOnce({ messages, model, vision = false, onChunk = null, temperature = null, override = null, maxTokens = null, role = null }) {
  const c = cfg();
  const key = override && override.api_key !== undefined ? override.api_key : decryptKey();
  if (!key) { const e = new Error('管理员尚未配置 AI 服务'); e.code = 'AI_NOT_CONFIGURED'; throw e; }
  const mdl = model || (override && override.text_model) || (vision ? c.ai_vision_model : c.ai_text_model);
  const base = override && override.base_url ? override.base_url : c.ai_base_url;
  const body = { model: mdl, messages, temperature: temperature !== null ? temperature : Number(c.ai_temperature) || 0.7, max_tokens: maxTokens ? Math.max(1, maxTokens) : Math.max(64, Number(c.ai_max_tokens) || 1024), stream: !!onChunk };
  /* (38·F) 思考型模型（如 glm-4.7-flash）：文本槽默认关思考。开着思考时 max_tokens 会被
     reasoning 全额吃掉、正文 content 为空——这正是「管家回复只有 …」的根因之一。
     参数写法已按智谱官方文档核实：thinking:{type:'disabled'}（extra_body 顶层同名字段），
     见 https://docs.bigmodel.cn/cn/guide/capabilities/thinking-mode（智谱开放文档「思考模式」；
     GLM-4.7 系列默认开启思考，thinking.type=disabled 关闭；另有 reasoning_effort 仅 GLM-5.2+ 支持，
     本轮不引入）。仅文本角色发该参数：视觉/视频/后台角色保持上游默认（视觉模型 thinking
     语义与文本不同，不擅自关）。reasoning 内容只统计长度，绝不转发给用户。 */
  const effRole = role || (vision ? 'vision' : 'text');
  if (effRole === 'text' && String(base || '').includes('bigmodel.cn')) body.thinking = { type: 'disabled' };
  const t0 = Date.now();
  const url = normalizeBaseUrl(base) + '/chat/completions';
  if (onChunk) {
    return await new Promise((resolve, reject) => {
      let full = ''; let tokens = 0; let buf = ''; const dec = new TextDecoder(); let ended = false;
      let reasoningChars = 0, finishReason = '';
      streamBridge(url, body, key, {
        onRes(res) {
          res.on('data', ch => {
            buf += dec.decode(ch, { stream: true });
            const lines = buf.split('\n'); buf = lines.pop() || '';
            for (const ln of lines) {
              const s = ln.trim(); if (!s.startsWith('data:')) continue;
              const data = s.slice(5).trim(); if (data === '[DONE]') continue;
              try {
                const j = JSON.parse(data); const ch0 = j.choices && j.choices[0]; if (!ch0) continue;
                const d = ch0.delta && ch0.delta.content; if (d) { full += d; onChunk(d); }
                const rc = ch0.delta && ch0.delta.reasoning_content; if (rc) reasoningChars += rc.length;
                if (ch0.finish_reason) finishReason = ch0.finish_reason;
                if (j.usage && j.usage.total_tokens) tokens = j.usage.total_tokens;
              } catch {}
            }
          });
          res.on('end', () => { if (!ended) { ended = true; resolve({ text: full, tokens: tokens || Math.ceil(full.length / 2), ms: Date.now() - t0, model: mdl, reasoning_chars: reasoningChars, finish_reason: finishReason, empty: !full.trim() }); } });
          res.on('error', e => { if (!ended) { ended = true; reject(e); } });
        },
        onErr: e => { if (!ended) { ended = true; reject(e); } },
      });
    });
  }
  const raw = await upstreamRequest(url, body, key);
  let j = {}; try { j = JSON.parse(raw); } catch { const e = new Error('AI 上游返回了无法解析的内容'); e.code = 'AI_UPSTREAM'; throw e; }
  const msg0 = (j.choices && j.choices[0] && j.choices[0].message) || {};
  const text = msg0.content || '';
  return { text, tokens: (j.usage && j.usage.total_tokens) || Math.ceil(text.length / 2), ms: Date.now() - t0, model: mdl, reasoning_chars: (msg0.reasoning_content || '').length, finish_reason: (j.choices && j.choices[0] && j.choices[0].finish_reason) || '', empty: !String(text).trim() };
}
/* 流式桥：upstreamRequest 的响应对象在回调时已就绪，这里用同一请求通道的轻量封装避免双发请求。
   实现：直接发起一次 http(s) 请求并把 res 交给 onRes；错误走 onErr。 */
function streamBridge(urlStr, payload, key, { onRes, onErr }) {
  let u; try { u = new URL(urlStr); } catch { const e = new Error('上游地址无效'); e.code = 'AI_UPSTREAM'; return onErr(e); }
  const isHttps = u.protocol === 'https:';
  const lib = isHttps ? httpsMod : httpMod;
  const data = Buffer.from(JSON.stringify(payload), 'utf8');
  let done = false;
  const req = lib.request({
    protocol: u.protocol, hostname: u.hostname, port: u.port || (isHttps ? 443 : 80),
    path: u.pathname + u.search, method: 'POST',
    agent: isHttps ? _agentHttps : _agentHttp,
    headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, Authorization: 'Bearer ' + key, Accept: 'text/event-stream' },
  }, res => {
    clearTimeout(tFirst);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      res.resume();
      const e = new Error('AI 服务返回 ' + res.statusCode); e.code = 'AI_UPSTREAM'; e.status = res.statusCode;
      if (!done) { done = true; onErr(e); }
      return;
    }
    let idle = setTimeout(() => { const e = new Error('AI 流式响应超时（90s 无数据）'); e.code = 'AI_UPSTREAM_TIMEOUT'; try { req.destroy(); } catch {} if (!done) { done = true; onErr(e); } }, 90000);
    res.on('data', () => { clearTimeout(idle); idle = setTimeout(() => { const e = new Error('AI 流式响应超时（90s 无数据）'); e.code = 'AI_UPSTREAM_TIMEOUT'; try { req.destroy(); } catch {} if (!done) { done = true; onErr(e); } }, 90000); });
    res.on('end', () => clearTimeout(idle));
    onRes(res);
  });
  const tFirst = setTimeout(() => { const e = new Error('AI 上游响应超时（30s 未收到响应）'); e.code = 'AI_UPSTREAM_TIMEOUT'; try { req.destroy(); } catch {} if (!done) { done = true; onErr(e); } }, 30000);
  req.on('error', e => { clearTimeout(tFirst); if (!done) { done = true; const er = new Error('AI 上游连接失败：' + (e.code || e.message || '网络错误')); er.code = 'AI_UPSTREAM'; onErr(er); } });
  req.end(data);
}
/* ---------------- (37·C1) 故障转移链 ----------------
   文本/视觉各一条链：按 chain_<kind> 位置升序，未入链的按「默认优先 + id」排在链尾；
   主配置超时/报错/限流时自动顺链切换；已开始流式输出后失败不切换（避免内容拼接错乱）。
   降级命中会写一条 feature='failover' 的 ai_logs（后台调用日志可见），且返回体带 config_name/degraded。 */
/* (38·B) 四角色链：text/vision/video/admin。列映射集中在此，新增角色只改此表。 */
const ROLE_KINDS = ['text', 'vision', 'video', 'admin'];
const ROLE_COLS = {
  text: { chain: 'chain_text', def: 'is_text_default', model: 'text_model' },
  vision: { chain: 'chain_vision', def: 'is_vision_default', model: 'vision_model' },
  video: { chain: 'chain_video', def: 'is_video_default', model: 'video_model' },
  admin: { chain: 'chain_admin', def: 'is_admin_default', model: 'admin_model' },
};
function roleModelOf(row, kind) {
  if (kind === 'vision') return row.vision_model || row.text_model || '';
  if (kind === 'video') return row.video_model || row.vision_model || row.text_model || '';
  if (kind === 'admin') return row.admin_model || row.text_model || '';
  return row.text_model || '';
}
function chainFor(kind) {
  const cols = ROLE_COLS[kind] || ROLE_COLS.text;
  const rows = db.prepare('SELECT * FROM ai_model_configs').all()
    .map(r => ({ row: r, key: decryptEnc(r.api_key_enc) }))
    .filter(x => x.key);
  rows.sort((a, b) => {
    const ca = Number(a.row[cols.chain]) || 0, cb = Number(b.row[cols.chain]) || 0;
    if (ca && cb) return ca - cb;
    if (ca) return -1; if (cb) return 1;
    const da = Number(a.row[cols.def]) === 1 ? 0 : 1, db2 = Number(b.row[cols.def]) === 1 ? 0 : 1;
    if (da !== db2) return da - db2;
    return a.row.id - b.row.id;
  });
  return rows.map(x => ({ id: x.row.id, name: x.row.name || ('配置#' + x.row.id), base_url: x.row.base_url, k: x.key, model: roleModelOf(x.row, kind), text_model: roleModelOf(x.row, kind), chain_pos: Number(x.row[cols.chain]) || 0 }));
}
/* 角色链解析（含回退）：video 未配任何视频模型 → 回退视觉链；admin 未配 → 回退文本链。
   「未配」口径 = 没有任何配置行声明该角色默认且链为空 → 用回退链；链内条目的模型名回退
   （roleModelOf）保证即使行没填 video_model 也能用其 text/vision 模型名。 */
function chainForRole(role) {
  if (role === 'video') {
    const hasVideo = db.prepare('SELECT COUNT(*) c FROM ai_model_configs WHERE is_video_default=1 OR chain_video>0').get().c > 0;
    const vc = chainFor('video');
    if (hasVideo && vc.length) return { chain: vc, used_role: 'video', fallback_from: null };
    return { chain: chainFor('vision'), used_role: 'vision', fallback_from: 'video' };
  }
  if (role === 'admin') {
    const hasAdmin = db.prepare('SELECT COUNT(*) c FROM ai_model_configs WHERE is_admin_default=1 OR chain_admin>0').get().c > 0;
    const ac = chainFor('admin');
    if (hasAdmin && ac.length) return { chain: ac, used_role: 'admin', fallback_from: null };
    return { chain: chainFor('text'), used_role: 'text', fallback_from: 'admin' };
  }
  return { chain: chainFor(role), used_role: role, fallback_from: null };
}
function setChainOrder(kind, ids) {
  const cols = ROLE_COLS[kind] || ROLE_COLS.text;
  db.prepare(`UPDATE ai_model_configs SET ${cols.chain}=0`).run();
  (ids || []).forEach((id, i) => db.prepare(`UPDATE ai_model_configs SET ${cols.chain}=? WHERE id=?`).run(i + 1, Number(id)));
  return chainFor(kind).map(c => c.id);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function callUpstream({ messages, model, vision = false, onChunk = null, temperature = null, override = null, role = null, maxTokens = null }) {
  if (override || model) { const r = await callOnce({ messages, model, vision, onChunk, temperature, override, maxTokens, role: role || (vision ? 'vision' : 'text') }); r.used_role = role || (vision ? 'vision' : 'text'); return r; }
  const wantRole = role || (vision ? 'vision' : 'text');
  const { chain, used_role, fallback_from } = chainForRole(wantRole);
  if (!chain.length) { const r = await callOnce({ messages, model, vision, onChunk, temperature, override, maxTokens, role: used_role }); r.used_role = used_role; if (fallback_from) r.fallback_from = fallback_from; return r; }
  const tryChain = async () => {
    const failed = [];
    let lastErr = null;
    for (const c of chain) {
      let emitted = false;
      try {
        const r = await callOnce({ messages, vision: used_role === 'vision', temperature, maxTokens, role: used_role, onChunk: onChunk ? d => { emitted = true; onChunk(d); } : null, override: { base_url: c.base_url, api_key: c.k, text_model: c.model || c.text_model } });
        r.config_name = c.name; r.config_id = c.id; r.degraded = failed.length ? 1 : 0;
        r.used_role = used_role; if (fallback_from) r.fallback_from = fallback_from;
        if (failed.length) {
          try { db.prepare('INSERT INTO ai_logs (user_id, feature, model, tokens, ms, ok, err, created_at, config_name, degraded, role) VALUES (0,?,?,?,?,?,?,?,?,?,?)')
            .run('failover', r.model || '', 0, r.ms || 0, 1, ('降级命中：' + failed.map(f => f.name + '（' + f.err + '）').join('、') + ' → ' + c.name).slice(0, 200), now(), c.name, 1, used_role); } catch {}
        }
        return r;
      } catch (e) {
        if (emitted) throw e;
        if (e.status === 429) recordRateLimit(c.name, used_role, 429);
        failed.push({ name: c.name, err: String(e.message || e).slice(0, 60), status: e.status || 0 });
        lastErr = e;
      }
    }
    const err = lastErr || new Error('AI 服务不可用');
    err._chainFailed = failed;
    throw err;
  };
  /* (38·F·补) 空正文 = 可重试失败：finish_reason=length 且 content 为空（思考耗尽预算）
     时，绝不把空回复交付用户。顺序：①先链上切换——命中配置之后的每一项依次尝试
     （放大预算 ≥4096）；②链上无可用 → 同一命中配置放大预算重试一次（救关不掉思考
     的服务商）；③仍空 → 带 empty_reason='reasoning_exhausted' 返回，由调用方给明确
     文案。流式场景下空正文意味着没有内容块发出过，重试不会重复输出。 */
  const withEmptyRetry = async (r, hitIdx) => {
    if (!r || !r.empty) return r;
    if (!(r.reasoning_chars > 0 || r.finish_reason === 'length')) { r.empty_reason = 'no_content'; return r; }
    const bigTok = Math.max(4096, maxTokens || 0);
    for (let i = hitIdx + 1; i < chain.length; i++) {
      const c = chain[i];
      try {
        const r2 = await callOnce({ messages, vision: used_role === 'vision', temperature, maxTokens: bigTok, role: used_role, onChunk, override: { base_url: c.base_url, api_key: c.k, text_model: c.model || c.text_model } });
        if (!r2.empty) {
          r2.config_name = c.name; r2.config_id = c.id; r2.degraded = 1;
          r2.used_role = used_role; if (fallback_from) r2.fallback_from = fallback_from;
          r2.retried_reasoning = true; r2.failover_reason = 'reasoning_exhausted';
          try { db.prepare('INSERT INTO ai_logs (user_id, feature, model, tokens, ms, ok, err, created_at, config_name, degraded, role) VALUES (0,?,?,?,?,?,?,?,?,?,?)')
            .run('failover', r2.model || '', 0, r2.ms || 0, 1, ('空正文切换：' + (r.config_name || '') + '（思考耗尽） → ' + c.name).slice(0, 200), now(), c.name, 1, used_role); } catch {}
          return r2;
        }
      } catch {}
    }
    const hit = chain[hitIdx] || chain[0];
    try {
      const r2 = await callOnce({ messages, vision: used_role === 'vision', temperature, maxTokens: bigTok, role: used_role, onChunk, override: hit ? { base_url: hit.base_url, api_key: hit.k, text_model: hit.model || hit.text_model } : null });
      r2.config_name = r.config_name; r2.config_id = r.config_id; r2.degraded = r.degraded;
      r2.used_role = r.used_role; if (r.fallback_from) r2.fallback_from = r.fallback_from;
      r2.retried_reasoning = true;
      if (r2.empty) r2.empty_reason = 'reasoning_exhausted';
      return r2;
    } catch { r.empty_reason = 'reasoning_exhausted'; return r; }
  };
  try {
    const r = await tryChain();
    const hitIdx = Math.max(0, chain.findIndex(c => c.id === r.config_id));
    return await withEmptyRetry(r, hitIdx);
  } catch (e) {
    /* (38·C) 429 韧性：全链失败且失败原因含 429 → 等 800ms 后对链首重试一次（最多一次，禁止高频重试）；
       已流式输出过的内容不会走到这里（emitted 时 callOnce 直接抛错且 _chainFailed 不含全链信息）。 */
    const failed = e._chainFailed || [];
    if (!onChunk && failed.length && failed.every(f => f.status === 429)) {
      await sleep(800);
      try {
        const c0 = chain[0];
        const r = await callOnce({ messages, vision: used_role === 'vision', temperature, maxTokens, role: used_role, override: { base_url: c0.base_url, api_key: c0.k, text_model: c0.model || c0.text_model } });
        r.config_name = c0.name; r.config_id = c0.id; r.degraded = 1; r.used_role = used_role; if (fallback_from) r.fallback_from = fallback_from; r.retried_429 = true;
        return r;
      } catch (e2) { e2.rate_limited = true; throw e2; }
    }
    if (failed.length && failed.every(f => f.status === 429)) e.rate_limited = true;
    throw e;
  }
}
function logCall(uid, feature, model, tokens, ms, ok, err, extra) {
  try { db.prepare('INSERT INTO ai_logs (user_id, feature, model, tokens, ms, ok, err, created_at, config_name, degraded, role) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(uid, feature, model || '', tokens || 0, ms || 0, ok ? 1 : 0, err ? String(err).slice(0, 200) : '', now(), (extra && extra.config_name) || '', (extra && extra.degraded) ? 1 : 0, (extra && extra.role) || ''); } catch {}
  try { db.prepare('INSERT INTO ai_usage (user_id, day, cnt) VALUES (?,?,1) ON CONFLICT(user_id, day) DO UPDATE SET cnt = cnt + 1').run(uid, dayKey()); } catch {}
}

/* ---------------- AI 系统账号 ---------------- */
function ensureAiUser() {
  let u = db.prepare("SELECT * FROM users WHERE account='ai_assistant'").get();
  if (u) return u;
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
  const info = db.prepare("INSERT INTO users (account, password_hash, username, created_at) VALUES ('ai_assistant', ?, 'AI 助手', ?)").run(hash, now());
  try { db.prepare('UPDATE users SET is_ai=1 WHERE id=?').run(info.lastInsertRowid); } catch {}
  return db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
}

/* ---------------- FAQ ---------------- */
const FAQ_SEED = [
  ['怎么发名片', '在聊天里点输入框旁的加号，选「个人名片」，挑一位好友发送即可；对方点名片卡就能查看资料并发起好友申请。', '名片,发送名片,个人名片'],
  ['闪照怎么发', '聊天加号面板里选「闪照」，选照片并设置可看次数与时长后发送。对方点开后按设置倒计时查看，次数用完闪照自动销毁，历史里不会留下图片。', '闪照,阅后即焚,销毁'],
  ['SVIP 有什么用', 'SVIP 可在「发现 → SVIP 中心」开通：含 AI 功能专属资格、粒子消散特效、专属铭牌贴纸、贷款利率 9 折、存储配额 2GB、群成员上限提升等。', 'svip,会员,开通'],
  ['忘记密码怎么办', '登录页点「忘记密码」，用绑定的邮箱接收验证码重置；若邮箱未配置或收不到邮件，请联系站长协助重置。', '密码,找回,重置,忘记'],
  ['怎么开通 AI 功能', 'AI 功能为 SVIP 专属：开通 SVIP 后在「设置 → 智能 AI 模式」打开开关即可使用 AI 好友、AI 管家等功能；管理员也可以为个别用户单独开通。', 'ai,人工智能,开通ai'],
  ['钱包余额不对怎么办', '钱包余额以服务器账本为准，可在钱包页查看零钱明细逐笔核对；如仍有疑问请把时间和金额告诉站长核查。', '钱包,余额,账单'],
  ['怎么注销账号', '在「设置 → 注销账号」提交后进入 15 天冷静期，期间任意一次登录即可自动取消注销、数据完整保留；15 天内未登录，账号云端数据将被清除。', '注销,删号,冷静期'],
  ['人脸支付怎么开', '在「钱包 → 支付设置 → 人脸设置」里录入人脸后开启刷脸支付；模板加密存于云端，可随时在同一页面一键删除。', '人脸,刷脸,支付'],
];
function seedFaq() {
  const c = db.prepare('SELECT COUNT(*) c FROM ai_faq').get().c;
  if (c > 0) return;
  const ins = db.prepare('INSERT INTO ai_faq (q, a, keywords, enabled, created_at) VALUES (?,?,?,1,?)');
  for (const [q, a, k] of FAQ_SEED) ins.run(q, a, k, now());
}
function faqSearch(text) {
  const t = String(text || '');
  const rows = db.prepare('SELECT * FROM ai_faq WHERE enabled=1').all();
  let best = null, bestScore = 0;
  for (const r of rows) {
    let s = 0;
    for (const kw of String(r.keywords || '').split(/[,，]/).map(x => x.trim()).filter(Boolean)) if (t.includes(kw)) s += 2;
    if (t.includes(r.q)) s += 3;
    if (s > bestScore) { bestScore = s; best = r; }
  }
  return bestScore >= 2 ? best : null;
}

/* ---------------- 画像（行为计数 → 标签 → 小结；绝不采集私聊原文） ---------------- */
const SENSITIVE_RE = /(1[3-9]\d{9}|\d{17}[\dXx]|\d{6}\s*(路|号|街|小区|栋|单元))/;
function recordBehavior(uid, kind, detail) {
  try {
    const u = db.prepare('SELECT ai_profile_optin, ai_enabled FROM users WHERE id=?').get(uid);
    if (!u || Number(u.ai_profile_optin) !== 1 || Number(u.ai_enabled) !== 1) return false;
    const d = String(detail || '').slice(0, 60);
    if (SENSITIVE_RE.test(d)) return false; // 敏感模式命中直接丢弃
    db.prepare('INSERT INTO ai_tag_events (user_id, kind, detail, created_at) VALUES (?,?,?,?)').run(uid, String(kind).slice(0, 40), d, now());
    return true;
  } catch { return false; }
}
const TAG_RULES = [
  { kind: 'feature_use', detail: 'stock', cat: '兴趣', tag: '模拟炒股' },
  { kind: 'feature_use', detail: 'kuaishuai', cat: '视频偏好', tag: '爱刷短视频' },
  { kind: 'feature_use', detail: 'music', cat: '兴趣', tag: '爱听音乐' },
  { kind: 'feature_use', detail: 'chess', cat: '兴趣', tag: '象棋爱好者' },
  { kind: 'feature_use', detail: 'moments', cat: '行为习惯', tag: '爱发动态' },
  { kind: 'feature_use', detail: 'wallet', cat: '需求', tag: '关注钱包理财' },
  { kind: 'feature_use', detail: 'game', cat: '兴趣', tag: '爱玩小游戏' },
  { kind: 'ai_tool', detail: 'polish', cat: '内容偏好', tag: '注重表达润色' },
  { kind: 'ai_tool', detail: 'translate', cat: '内容偏好', tag: '常需翻译' },
  { kind: 'ai_tool', detail: 'vision', cat: '内容偏好', tag: '爱用识图' },
  { kind: 'ai_tool', detail: 'writing', cat: '内容偏好', tag: '爱用 AI 写作' },
];
function deriveTags(uid) {
  const evs = db.prepare('SELECT kind, detail, COUNT(*) c FROM ai_tag_events WHERE user_id=? GROUP BY kind, detail').all(uid);
  db.prepare('DELETE FROM ai_tags WHERE user_id=?').run(uid);
  const ins = db.prepare('INSERT INTO ai_tags (user_id, category, tag, weight, updated_at) VALUES (?,?,?,?,?)');
  let n = 0;
  for (const e of evs) {
    const rule = TAG_RULES.find(r => r.kind === e.kind && r.detail === e.detail);
    if (rule) { ins.run(uid, rule.cat, rule.tag, Math.min(10, e.c), now()); n++; }
    if (e.kind === 'kuaishuai_like_cat' && e.detail) { ins.run(uid, '视频偏好', '喜欢' + String(e.detail).slice(0, 10) + '类视频', Math.min(10, e.c), now()); n++; }
  }
  // 行为习惯：AI 交互总量
  const aiTotal = evs.filter(e => e.kind === 'ai_tool').reduce((s, e) => s + e.c, 0);
  if (aiTotal >= 3) { ins.run(uid, '行为习惯', 'AI 工具常用者', Math.min(10, aiTotal), now()); n++; }
  return n;
}
function buildSummary(uid) {
  const tags = db.prepare('SELECT * FROM ai_tags WHERE user_id=? ORDER BY weight DESC').all(uid);
  const evCount = db.prepare('SELECT COUNT(*) c FROM ai_tag_events WHERE user_id=?').get(uid).c;
  if (!tags.length || evCount < 3) return null;
  const byCat = {};
  for (const t of tags) (byCat[t.category] = byCat[t.category] || []).push(t.tag);
  const parts = [];
  if (byCat['兴趣']) parts.push('兴趣方面偏向' + byCat['兴趣'].join('、'));
  if (byCat['视频偏好']) parts.push('视频偏好上' + byCat['视频偏好'].join('、'));
  if (byCat['内容偏好']) parts.push('内容上' + byCat['内容偏好'].join('、'));
  if (byCat['行为习惯']) parts.push('使用习惯上' + byCat['行为习惯'].join('、'));
  if (byCat['需求']) parts.push('可能关注' + byCat['需求'].join('、'));
  const userText = '这位用户' + parts.join('；') + '。以上小结由其本人在站内的功能使用计数生成，未涉及任何私聊内容。';
  const adminText = '标签 ' + tags.map(t => `${t.category}:${t.tag}(权重${t.weight})`).join('；') + `。行为事件共 ${evCount} 条。`;
  db.prepare('INSERT INTO ai_summaries (user_id, user_text, admin_text, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET user_text=excluded.user_text, admin_text=excluded.admin_text, updated_at=excluded.updated_at').run(uid, userText, adminText, now());
  return { user_text: userText, admin_text: adminText, source: 'rules_fallback' };
}
/* 5.0.157 画像总结真调模型链：只把行为计数标签（无私聊原文）给模型写小结；失败/未配Key才规则兜底并标注 */
async function buildSummaryModel(uid) {
  const base = buildSummary(uid);
  if (!base) return null;
  if (!configured()) return base;
  try {
    const r = await callUpstream({ maxTokens: 400, messages: [
      { role: 'system', content: '根据给定的站内功能使用标签，为用户写一段80-140字的偏好小结，语气友好，不推断敏感属性（健康/政治/宗教/收入等），不编造标签外信息。' },
      { role: 'user', content: base.admin_text },
    ] });
    const text = String(r.text || '').trim();
    if (!text) return base;
    const userText = text + '（由 AI 根据站内功能使用计数生成，未涉及私聊内容）';
    db.prepare('UPDATE ai_summaries SET user_text=?, updated_at=? WHERE user_id=?').run(userText, now(), uid);
    try { logCall(uid, 'profile_summary', r.model, r.tokens, r.ms, true, '', { config_name: r.config_name || '' }); } catch {}
    return { user_text: userText, admin_text: base.admin_text, source: 'model', model: r.model || '' };
  } catch (e) {
    try { logCall(uid, 'profile_summary', '', 0, 0, false, e.message); } catch {}
    return base;
  }
}

/* ---------------- 进程内缓存（P 提速：热点只读，短 TTL + 写时失效；不装 Redis） ---------------- */
const _cache = new Map();
function cacheGet(key) { const e = _cache.get(key); if (!e) return undefined; if (Date.now() > e.exp) { _cache.delete(key); return undefined; } return e.val; }
function cacheSet(key, val, ttlMs = 30000) { _cache.set(key, { val, exp: Date.now() + ttlMs }); if (_cache.size > 500) _cache.clear(); }
function cacheInvalidate(prefix) { for (const k of _cache.keys()) if (k.startsWith(prefix)) _cache.delete(k); }

/* ---------------- (36·E) 多条模型配置 ----------------
   ai_model_configs 为配置列表真源；生效值（base/文本模型/视觉模型/Key）同步回 site_settings，
   callUpstream/cfg() 仍走既有单配置管线，零改动。旧单配置保存（saveCfg）反向同步到默认配置行，
   两个方向都同步，永不丢已填 Key。生效口径：base 与 Key 取「文本默认」配置，视觉模型名取「视觉默认」配置。 */
function decryptEnc(enc) {
  if (!enc) return '';
  try {
    const [iv, tag, data] = String(enc).split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', keyMaterial(), Buffer.from(iv, 'hex'));
    d.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString('utf8');
  } catch { return ''; }
}
function pubModelConfig(r) {
  return { id: r.id, name: r.name || '', base_url: r.base_url || '', key_set: !!r.api_key_enc, key_mask: r.api_key_enc ? '••••' + (r.key_tail || '') : '', text_model: r.text_model || '', vision_model: r.vision_model || '', video_model: r.video_model || '', admin_model: r.admin_model || '', is_text_default: Number(r.is_text_default) === 1, is_vision_default: Number(r.is_vision_default) === 1, is_video_default: Number(r.is_video_default) === 1, is_admin_default: Number(r.is_admin_default) === 1, chain_text: Number(r.chain_text) || 0, chain_vision: Number(r.chain_vision) || 0, chain_video: Number(r.chain_video) || 0, chain_admin: Number(r.chain_admin) || 0, created_at: r.created_at };
}
function listModelConfigs() { return db.prepare('SELECT * FROM ai_model_configs ORDER BY id').all().map(pubModelConfig); }
function getModelConfig(id) { return db.prepare('SELECT * FROM ai_model_configs WHERE id=?').get(Number(id)); }
function applyModelDefaults() {
  const t = db.prepare('SELECT * FROM ai_model_configs WHERE is_text_default=1 ORDER BY id LIMIT 1').get() || db.prepare('SELECT * FROM ai_model_configs ORDER BY id LIMIT 1').get();
  if (!t) return;
  const v = db.prepare('SELECT * FROM ai_model_configs WHERE is_vision_default=1 ORDER BY id LIMIT 1').get() || t;
  setSetting('ai_base_url', normalizeBaseUrl(t.base_url || DEFAULTS.ai_base_url));
  setSetting('ai_text_model', t.text_model || DEFAULTS.ai_text_model);
  setSetting('ai_vision_model', v.vision_model || t.vision_model || DEFAULTS.ai_vision_model);
  /* (38·A) 生效 Key 回退链：文本默认行 → 视觉默认行 → 任意已填 Key 的行（id 最小）。
     旧实现只看前两行：Key 填在非默认行时「保存成功却永不生效」，用户视角即「Key 被重置/不能用」。 */
  let encRow = null;
  if (t.api_key_enc) encRow = t;
  else if (v.api_key_enc) encRow = v;
  else encRow = db.prepare("SELECT * FROM ai_model_configs WHERE api_key_enc<>'' ORDER BY id LIMIT 1").get() || null;
  setSetting('ai_key_enc', encRow ? encRow.api_key_enc : '');
  setSetting('ai_key_tail', encRow ? (encRow.key_tail || '') : '');
  bumpCfg();
}
function ensureModelConfigSeed() {
  const n = db.prepare('SELECT COUNT(*) c FROM ai_model_configs').get().c;
  if (n > 0) return;
  const c = cfg();
  db.prepare('INSERT INTO ai_model_configs (name, base_url, api_key_enc, key_tail, text_model, vision_model, is_text_default, is_vision_default, created_at) VALUES (?,?,?,?,?,?,1,1,?)')
    .run('默认配置', normalizeBaseUrl(c.ai_base_url), getSetting('ai_key_enc', ''), getSetting('ai_key_tail', ''), c.ai_text_model, c.ai_vision_model, now());
}
function syncConfigsFromSettings() {
  ensureModelConfigSeed();
  const t = db.prepare('SELECT * FROM ai_model_configs WHERE is_text_default=1 ORDER BY id LIMIT 1').get() || db.prepare('SELECT * FROM ai_model_configs ORDER BY id LIMIT 1').get();
  if (!t) return;
  const c = cfg();
  db.prepare('UPDATE ai_model_configs SET base_url=?, api_key_enc=?, key_tail=?, text_model=? WHERE id=?')
    .run(normalizeBaseUrl(c.ai_base_url), getSetting('ai_key_enc', ''), getSetting('ai_key_tail', ''), c.ai_text_model, t.id);
  const v = db.prepare('SELECT * FROM ai_model_configs WHERE is_vision_default=1 ORDER BY id LIMIT 1').get();
  if (v) db.prepare('UPDATE ai_model_configs SET vision_model=? WHERE id=?').run(c.ai_vision_model, v.id);
}
function createModelConfig(p) {
  const info = db.prepare('INSERT INTO ai_model_configs (name, base_url, api_key_enc, key_tail, text_model, vision_model, video_model, admin_model, is_text_default, is_vision_default, created_at) VALUES (?,?,?,?,?,?,?,?,0,0,?)')
    .run(String(p.name || '未命名配置').slice(0, 40), normalizeBaseUrl(p.base_url || ''), p.api_key ? encryptKey(String(p.api_key)) : '', p.api_key ? String(p.api_key).slice(-4) : '', String(p.text_model || '').slice(0, 80), String(p.vision_model || '').slice(0, 80), String(p.video_model || '').slice(0, 80), String(p.admin_model || '').slice(0, 80), now());
  applyModelDefaults(); // 新行带 Key 时按回退链即时生效（A）
  return getModelConfig(info.lastInsertRowid);
}
function updateModelConfig(id, p) {
  const r = getModelConfig(id); if (!r) return null;
  const sets = [], vals = [];
  if (p.name !== undefined) { sets.push('name=?'); vals.push(String(p.name).slice(0, 40)); }
  if (p.base_url !== undefined) { sets.push('base_url=?'); vals.push(normalizeBaseUrl(p.base_url)); }
  if (p.text_model !== undefined) { sets.push('text_model=?'); vals.push(String(p.text_model).slice(0, 80)); }
  if (p.vision_model !== undefined) { sets.push('vision_model=?'); vals.push(String(p.vision_model).slice(0, 80)); }
  if (p.video_model !== undefined) { sets.push('video_model=?'); vals.push(String(p.video_model).slice(0, 80)); }
  if (p.admin_model !== undefined) { sets.push('admin_model=?'); vals.push(String(p.admin_model).slice(0, 80)); }
  /* (38·A) 与 saveCfg 同口径：api_key 为空串或等于当前掩码 → 保持原 Key；api_key_clear=true 才清除 */
  if (p.api_key_clear === true) { sets.push('api_key_enc=?'); vals.push(''); sets.push('key_tail=?'); vals.push(''); }
  else if (typeof p.api_key === 'string' && p.api_key !== '') {
    const curMask = r.api_key_enc ? '••••' + (r.key_tail || '') : '';
    if (p.api_key !== curMask && !/^•+$/.test(p.api_key)) { sets.push('api_key_enc=?'); vals.push(encryptKey(p.api_key)); sets.push('key_tail=?'); vals.push(p.api_key.slice(-4)); }
  }
  if (sets.length) { vals.push(r.id); db.prepare(`UPDATE ai_model_configs SET ${sets.join(',')} WHERE id=?`).run(...vals); }
  applyModelDefaults();
  return getModelConfig(id);
}
function deleteModelConfig(id) {
  const r = getModelConfig(id); if (!r) return { ok: false, msg: '配置不存在' };
  const n = db.prepare('SELECT COUNT(*) c FROM ai_model_configs').get().c;
  if (n <= 1) return { ok: false, msg: '至少保留一条模型配置' };
  db.prepare('DELETE FROM ai_model_configs WHERE id=?').run(r.id);
  for (const kind of ROLE_KINDS) {
    const defCol = ROLE_COLS[kind].def;
    if (Number(r[defCol]) === 1) { const f = db.prepare('SELECT * FROM ai_model_configs ORDER BY id LIMIT 1').get(); if (f) db.prepare(`UPDATE ai_model_configs SET ${defCol}=1 WHERE id=?`).run(f.id); }
  }
  applyModelDefaults();
  return { ok: true };
}
function setModelDefault(id, kind) {
  const r = getModelConfig(id); if (!r) return null;
  const defCol = (ROLE_COLS[kind] || ROLE_COLS.text).def;
  db.prepare(`UPDATE ai_model_configs SET ${defCol}=0`).run();
  db.prepare(`UPDATE ai_model_configs SET ${defCol}=1 WHERE id=?`).run(r.id);
  applyModelDefaults();
  return getModelConfig(id);
}
/* (38·B) 角色槽位视图：每角色当前生效配置/模型/Key 状态 + 回退标注，供后台槽位 UI 与体检使用 */
function roleSlots() {
  const out = {};
  for (const kind of ROLE_KINDS) {
    const cols = ROLE_COLS[kind];
    const row = db.prepare(`SELECT * FROM ai_model_configs WHERE ${cols.def}=1 ORDER BY id LIMIT 1`).get()
      || db.prepare('SELECT * FROM ai_model_configs ORDER BY id LIMIT 1').get();
    const { chain, used_role, fallback_from } = chainForRole(kind);
    out[kind] = {
      config_id: row ? row.id : 0, config_name: row ? (row.name || '') : '',
      model: row ? roleModelOf(row, kind) : '',
      key_set: !!(row && row.api_key_enc), key_mask: row && row.api_key_enc ? '••••' + (row.key_tail || '') : '',
      chain: chain.map(c => ({ id: c.id, name: c.name, model: c.model, chain_pos: c.chain_pos })),
      used_role, fallback_from: fallback_from || null,
      effective_model: chain.length ? chain[0].model : '',
      effective_config: chain.length ? chain[0].name : '',
    };
  }
  return out;
}
async function testModelConfig(id, kind) {
  const r = getModelConfig(id); if (!r) return { ok: false, msg: '配置不存在' };
  const key = decryptEnc(r.api_key_enc);
  if (!key) return { ok: false, msg: '该配置尚未填写 API Key' };
  const t0 = Date.now();
  const mdl = kind && ROLE_COLS[kind] ? (roleModelOf(r, kind) || undefined) : (r.text_model || undefined);
  try {
    /* (38·D2) 连通性测试最小载荷：max_tokens=8 + 极短 prompt */
    const out = await callUpstream({ messages: [{ role: 'user', content: '回复：ok' }], maxTokens: 8, override: { base_url: r.base_url, api_key: key, text_model: mdl } });
    return { ok: true, ms: Date.now() - t0, model: out.model, reply: String(out.text || '').slice(0, 60) };
  } catch (e) { return { ok: false, msg: String(e.message || e).slice(0, 200), ms: Date.now() - t0, status: e.status || 0 }; }
}
ensureModelConfigSeed();
applyModelDefaults();

seedFaq();
module.exports = {
  cfg, saveCfg, configured, decryptKey, isSvip, eligible, gate, gateSupport, quotaOf, usageToday, dayKey,
  tierOf, maxInputLen, normalizeBaseUrl,
  listModelConfigs, getModelConfig, createModelConfig, updateModelConfig, deleteModelConfig, setModelDefault, testModelConfig, applyModelDefaults,
  decryptEnc, chainFor, chainForRole, setChainOrder, roleSlots, roleModelOf, ROLE_KINDS,
  checkInput, filterStockOutput, callUpstream, logCall, ensureAiUser, faqSearch, recordRateLimit, lastRateLimit,
  recordBehavior, deriveTags, buildSummary, buildSummaryModel, cacheGet, cacheSet, cacheInvalidate, now,
};
