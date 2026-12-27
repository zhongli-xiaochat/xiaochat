/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 数据库：Node 内置 node:sqlite（零原生编译依赖，适合 2核2G / Docker 部署）
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '../data');
fs.mkdirSync(DATA_DIR, { recursive: true });
/* 5.0.158 待恢复备份应用：管家恢复暂存文件在启动时替换主库（旧库留 pre-restore 副本） */
try {
  const pending158 = path.join(DATA_DIR, 'chat.db.restore-pending');
  const isServer158 = require.main && /server\.js$/.test(require.main.filename || '');
  if (isServer158 && fs.existsSync(pending158)) {
    const cur158 = path.join(DATA_DIR, 'chat.db');
    if (fs.existsSync(cur158)) fs.copyFileSync(cur158, path.join(DATA_DIR, 'chat.db.pre-restore-' + Date.now()));
    for (const suf of ['-wal', '-shm']) { try { fs.unlinkSync(cur158 + suf); } catch {} }
    fs.renameSync(pending158, cur158);
    console.log('[restore158] 已应用待恢复备份');
  }
} catch (e) { console.error('[restore158] 应用待恢复备份失败', e); }
const db = new DatabaseSync(path.join(DATA_DIR, 'chat.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
/* fix1294 大额整数全局防500：node:sqlite 默认读超安全整数直接 RangeError，
   存量天文余额让我的页/钱包/支付整链500。统一 setReadBigInts 后转换：
   安全范围转 Number（旧代码零影响），超范围钳制为安全上限（精确金额路径已 CAST AS TEXT）。 */
(function(){const MAX=9007199254740991n;const conv=v=>typeof v==='number'?(!Number.isFinite(v)?0:v>9007199254740991?9007199254740991:v<-9007199254740991?-9007199254740991:v):typeof v==='bigint'?(v>MAX?9007199254740991:v<-MAX?-9007199254740991:Number(v)):v;
const convRow=r=>{if(r&&typeof r==='object')for(const k in r)r[k]=conv(r[k]);return r;};
const orig=db.prepare.bind(db);
/* fix1299 SUM天文溢出:注册BigInt聚合+prepare统一改写(见 utils/sum-guard1299);
   无aggregate的旧Node自动降级 SUM(CAST AS REAL),同样不抛错 */
const sumGuard=require('./utils/sum-guard1299');const sumBigOk=sumGuard.registerSumBig(db);
db.prepare=function(sql){try{sql=sumGuard.rewriteSumSql(sql,{bigintAvailable:sumBigOk});}catch{}const st=orig(sql);try{st.setReadBigInts(true);}catch{}
 for(const m of ['get','all']){const o=st[m].bind(st);st[m]=(...a)=>{const r=o(...a);return Array.isArray(r)?r.map(convRow):convRow(r);};}
 const orun=st.run.bind(st);st.run=(...a)=>{const r=orun(...a);if(r){r.lastInsertRowid=conv(r.lastInsertRowid);r.changes=conv(r.changes);}return r;};
 if(st.iterate){const oi=st.iterate.bind(st);st.iterate=function*(...a){for(const r of oi(...a))yield convRow(r);};}
 return st;};})();

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account TEXT UNIQUE NOT NULL,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  avatar TEXT, signature TEXT, gender TEXT,
  birthday TEXT, location TEXT,
  presence TEXT DEFAULT 'online',
  presence_text TEXT DEFAULT '',
  role TEXT DEFAULT 'member',
  status TEXT DEFAULT 'active',
  banned_reason TEXT,
  last_active_at INTEGER,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS friend_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, name TEXT NOT NULL, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, friend_id INTEGER, group_id INTEGER, created_at INTEGER,
  UNIQUE(user_id, friend_id)
);
CREATE TABLE IF NOT EXISTS friend_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER, to_id INTEGER, message TEXT,
  status TEXT DEFAULT 'pending', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, avatar TEXT, announcement TEXT DEFAULT '',
  owner_id INTEGER, join_mode TEXT DEFAULT 'approve', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS group_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER, user_id INTEGER, role TEXT DEFAULT 'member',
  muted INTEGER DEFAULT 0, joined_at INTEGER,
  UNIQUE(group_id, user_id)
);
CREATE TABLE IF NOT EXISTS group_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER, user_id INTEGER, message TEXT,
  status TEXT DEFAULT 'pending', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER, to_id INTEGER, type TEXT DEFAULT 'text', content TEXT,
  file_name TEXT, file_size INTEGER, is_read INTEGER DEFAULT 0,
  recalled INTEGER DEFAULT 0, quote_id INTEGER, quote_snapshot TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages_group (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER, from_id INTEGER, type TEXT DEFAULT 'text', content TEXT,
  file_name TEXT, file_size INTEGER,
  mentions TEXT DEFAULT '[]', recalled INTEGER DEFAULT 0,
  quote_id INTEGER, quote_snapshot TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS group_reads (
  user_id INTEGER, group_id INTEGER, last_read_id INTEGER DEFAULT 0,
  PRIMARY KEY (user_id, group_id)
);
CREATE TABLE IF NOT EXISTS albums (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER, name TEXT, is_group INTEGER DEFAULT 0, group_id INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  album_id INTEGER, uploader_id INTEGER, url TEXT, thumbnail TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS photo_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id INTEGER, user_id INTEGER, created_at INTEGER,
  UNIQUE(photo_id, user_id)
);
CREATE TABLE IF NOT EXISTS moments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, content TEXT, images TEXT DEFAULT '[]', videos TEXT DEFAULT '[]',
  visibility TEXT DEFAULT 'public', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS moment_likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  moment_id INTEGER, user_id INTEGER, created_at INTEGER,
  UNIQUE(moment_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT, target_id INTEGER, from_id INTEGER,
  content TEXT, reply_to INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, checkin_date TEXT, note TEXT, created_at INTEGER,
  UNIQUE(user_id, checkin_date)
);
CREATE TABLE IF NOT EXISTS favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, kind TEXT, ref_id INTEGER, snapshot TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS blocked (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, blocked_id INTEGER, created_at INTEGER,
  UNIQUE(user_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS admin_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER, action TEXT, target_type TEXT, target_id INTEGER,
  detail TEXT, ip TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS follows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  follower_id INTEGER, followee_id INTEGER, created_at INTEGER,
  UNIQUE(follower_id, followee_id)
);
CREATE TABLE IF NOT EXISTS invite_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, feature TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1, used_count INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_unlocks (
  user_id INTEGER NOT NULL, feature TEXT NOT NULL, unlocked_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, feature)
);
CREATE TABLE IF NOT EXISTS vault_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
  url TEXT DEFAULT '', snapshot TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL,
  target_type TEXT NOT NULL, target_id INTEGER NOT NULL, reason TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, creator_id INTEGER NOT NULL,
  question TEXT NOT NULL, options TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS poll_votes (
  poll_id INTEGER NOT NULL, user_id INTEGER NOT NULL, option_idx INTEGER NOT NULL,
  PRIMARY KEY(poll_id, user_id)
);
CREATE TABLE IF NOT EXISTS stickers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, url TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pinned_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, scope_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL, pinned_by INTEGER, created_at INTEGER NOT NULL,
  UNIQUE(scope, scope_id, message_id)
);
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY, value TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS sensitive_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT, word TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT, target_id INTEGER NOT NULL, viewer_id INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS login_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, ip TEXT DEFAULT '', ua TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS private_reads (
  user_id INTEGER NOT NULL, peer_id INTEGER NOT NULL, last_read_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, peer_id)
);
CREATE TABLE IF NOT EXISTS group_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  day TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(group_id, user_id, day)
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moments_user ON moments(user_id, id);
CREATE INDEX IF NOT EXISTS idx_moments_vis ON moments(visibility, id);
CREATE INDEX IF NOT EXISTS idx_follows_a ON follows(follower_id);
CREATE INDEX IF NOT EXISTS idx_follows_b ON follows(followee_id);
CREATE INDEX IF NOT EXISTS idx_vault_user ON vault_items(user_id, id);
CREATE INDEX IF NOT EXISTS idx_views_target ON profile_views(target_id, created_at);
CREATE INDEX IF NOT EXISTS idx_login_logs ON login_logs(user_id, id);
CREATE INDEX IF NOT EXISTS idx_photos_album ON photos(album_id);
CREATE INDEX IF NOT EXISTS idx_checkins_user ON checkins(user_id, checkin_date);
CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(from_id, to_id, created_at);
CREATE INDEX IF NOT EXISTS idx_gmsg ON messages_group(group_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments ON comments(target_type, target_id, created_at);
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at);
`);

// 增量迁移：给老库补新列（已存在则跳过）
function addColumn(table, column, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
addColumn('users', 'custom_id', 'TEXT');
addColumn('users', 'public_key', 'TEXT');
addColumn('users', 'vip_until', 'INTEGER DEFAULT 0');
addColumn('users', 'vault_pin', 'TEXT');
addColumn('users', 'vault_pattern', 'TEXT');
addColumn('friends', 'remark', "TEXT DEFAULT ''");
addColumn('friends', 'starred', 'INTEGER DEFAULT 0');
addColumn('groups', 'mute_all', 'INTEGER DEFAULT 0');
addColumn('users', 'vip_level', 'INTEGER DEFAULT 0');
addColumn('users', 'add_friend_mode', "TEXT DEFAULT 'any'");
addColumn('users', 'stranger_msg', 'INTEGER DEFAULT 1');
addColumn('users', 'dm_scope', "TEXT DEFAULT 'friends'"); // 谁能给我发私信 all/friends(默认)/mutual
addColumn('users', 'pinned_moment', 'INTEGER DEFAULT 0');
addColumn('groups', 'invite_code', 'TEXT');
addColumn('groups', 'welcome', "TEXT DEFAULT ''");
addColumn('moments', 'anonymous', 'INTEGER DEFAULT 0');
addColumn('moments', 'views', 'INTEGER DEFAULT 0');
addColumn('messages', 'burn', 'INTEGER DEFAULT 0');
addColumn('messages', 'edited', 'INTEGER DEFAULT 0');
addColumn('messages_group', 'burn', 'INTEGER DEFAULT 0');
addColumn('messages_group', 'edited', 'INTEGER DEFAULT 0');
/* 正式版：消息状态机（sending 仅客户端本地态，不落库；落库 sent → delivered → read）+ 已读时间 */
addColumn('messages', 'status', "TEXT DEFAULT 'sent'");
addColumn('messages', 'read_at', 'INTEGER DEFAULT 0');
addColumn('messages_group', 'status', "TEXT DEFAULT 'sent'");
addColumn('messages_group', 'read_at', 'INTEGER DEFAULT 0');
/* 正式版：后台灵动通知条（Dynamic Island 后端）活动表。user_id 为管理员用户 id，NULL = 全部管理员可见 */
db.exec(`
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  user_id INTEGER,
  type TEXT NOT NULL DEFAULT 'batch',
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  progress REAL NOT NULL DEFAULT -1,
  priority INTEGER NOT NULL DEFAULT 50,
  state TEXT NOT NULL DEFAULT 'running',
  payload TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ttl_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_activities_state ON activities(state, priority DESC, created_at);
`);
addColumn('checkins', 'mood', "TEXT DEFAULT ''");
addColumn('albums', 'is_private', 'INTEGER DEFAULT 0');
addColumn('moments', 'location', "TEXT DEFAULT ''");
addColumn('users', 'cover', "TEXT DEFAULT ''");
addColumn('users', 'name_color', "TEXT DEFAULT ''");
db.exec(`CREATE TABLE IF NOT EXISTS banned_ips (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT UNIQUE NOT NULL, reason TEXT DEFAULT '', created_at INTEGER NOT NULL
);`);
addColumn('users', 'presence_mode', "TEXT DEFAULT 'online'");
addColumn('users', 'growth_value', 'INTEGER DEFAULT 0');
addColumn('users', 'last_growth_day', "TEXT DEFAULT ''");
addColumn('users', 'auto_renew_level', 'INTEGER DEFAULT 0');
addColumn('users', 'auto_renew_months', 'INTEGER DEFAULT 0');
addColumn('users', 'eq_frame', "TEXT DEFAULT ''");
addColumn('users', 'eq_title', "TEXT DEFAULT ''");
addColumn('users', 'eq_badge', "TEXT DEFAULT ''");
addColumn('users', 'eq_car', "TEXT DEFAULT ''");
addColumn('users', 'eq_entrance', "TEXT DEFAULT ''");
addColumn('comments', 'pinned', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS gift_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT, buyer_id INTEGER NOT NULL, receiver_id INTEGER NOT NULL,
  level INTEGER NOT NULL, days INTEGER NOT NULL, price_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, claimed_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, item_id TEXT NOT NULL,
  name TEXT NOT NULL, category TEXT NOT NULL, icon TEXT DEFAULT '', qty INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, UNIQUE(user_id, item_id)
);
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(comment_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_items_user ON user_items(user_id);
`);
addColumn('moments', 'boost_until', 'INTEGER DEFAULT 0');
addColumn('moments', 'channel', "TEXT DEFAULT 'moment'"); // 内容分家：moment=朋友圈动态 / kuaishuai=快刷作品（互不同步）
db.exec(`
CREATE TABLE IF NOT EXISTS verify_apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL, color TEXT NOT NULL, label TEXT NOT NULL, reason TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', reviewer INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL, reviewed_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL, color TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_vapps_status ON verify_apps(status);
CREATE INDEX IF NOT EXISTS idx_verif_user ON verifications(user_id);
`);
addColumn('users', 'wallet_frozen', 'INTEGER DEFAULT 0');
addColumn('users', 'credit_score', 'INTEGER DEFAULT 500');
addColumn('users', 'wallet_daily_limit_cents', 'INTEGER DEFAULT 500000');
/* 管理员自定义每日支出限额（分）：NULL 或 0 = 不限，>0 = 该用户每日支出上限。
   自本轮起 debit 只查这一列；用户自设的 wallet_daily_limit_cents 不再产生任何拦截效果（见 wallet.js debitBlockReason）。 */
addColumn('users', 'admin_daily_limit_cents', 'INTEGER DEFAULT NULL');
addColumn('users', 'email', 'TEXT');
addColumn('users', 'email_verified', 'INTEGER DEFAULT 0');
addColumn('users', 'email_notice', 'INTEGER DEFAULT 1');
addColumn('users', 'birthday', "TEXT DEFAULT ''");

db.exec(`
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, principal_cents INTEGER NOT NULL,
  repaid_cents INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
  borrowed_at INTEGER NOT NULL, due_at INTEGER NOT NULL, overdue_days INTEGER NOT NULL DEFAULT 0,
  source TEXT DEFAULT 'self', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL,
  reason TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_block_marks (user_id INTEGER NOT NULL, feature TEXT NOT NULL, PRIMARY KEY(user_id, feature));
CREATE TABLE IF NOT EXISTS savings_jars (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL,
  goal_cents INTEGER NOT NULL DEFAULT 0, saved_cents INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fin_holdings (
  user_id INTEGER PRIMARY KEY, amount_cents INTEGER NOT NULL DEFAULT 0, earned_cents INTEGER NOT NULL DEFAULT 0, last_settle INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS split_bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER NOT NULL, title TEXT NOT NULL,
  total_cents INTEGER NOT NULL, per_cents INTEGER NOT NULL, members TEXT NOT NULL, paid TEXT DEFAULT '[]',
  status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS space_likes (
  owner_id INTEGER NOT NULL, liker_id INTEGER NOT NULL, PRIMARY KEY(owner_id, liker_id)
);
CREATE TABLE IF NOT EXISTS daily_spins (user_id INTEGER NOT NULL, day TEXT NOT NULL, prize TEXT DEFAULT '', PRIMARY KEY(user_id, day));
CREATE TABLE IF NOT EXISTS solitaire (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, title TEXT NOT NULL, entries TEXT DEFAULT '[]', created_by INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loans_user ON loans(user_id, status);
`);
addColumn('moments', 'story_until', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS bottles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, content TEXT NOT NULL,
  picked_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, picked_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bottle_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bottle_id INTEGER NOT NULL, from_id INTEGER NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS whispers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  content TEXT NOT NULL, reply_to INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feature_flags (
  fkey TEXT PRIMARY KEY, name TEXT NOT NULL, rollout INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS honeypot_words (word TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS honeypot_hits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, word TEXT NOT NULL, snippet TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_ops (
  id INTEGER PRIMARY KEY AUTOINCREMENT, op_type TEXT NOT NULL, payload TEXT NOT NULL,
  requester INTEGER NOT NULL, status TEXT DEFAULT 'pending', created_at INTEGER NOT NULL, handled_by INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_bottles_pick ON bottles(picked_by, id);
CREATE INDEX IF NOT EXISTS idx_whispers_to ON whispers(to_id, id);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS user_blocks (
  user_id INTEGER NOT NULL, feature TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(user_id, feature)
);
`);
addColumn('messages', 'extra', "TEXT DEFAULT ''");
addColumn('messages_group', 'extra', "TEXT DEFAULT ''");
addColumn('users', 'token_version', 'INTEGER DEFAULT 0');
addColumn('users', 'comment_mode', "TEXT DEFAULT 'all'");
addColumn('favorites', 'fav_tag', "TEXT DEFAULT ''");
addColumn('favorites', 'fav_note', "TEXT DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL, scope TEXT NOT NULL DEFAULT 'private', user_id INTEGER NOT NULL, emoji TEXT NOT NULL,
  PRIMARY KEY(message_id, scope, user_id)
);
CREATE TABLE IF NOT EXISTS scheduled_moments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, content TEXT DEFAULT '', title TEXT DEFAULT '',
  tags TEXT DEFAULT '[]', visibility TEXT DEFAULT 'public', publish_at INTEGER NOT NULL, done INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS group_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, message_id INTEGER NOT NULL, by_id INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_ann_acks (
  group_id INTEGER NOT NULL, user_id INTEGER NOT NULL, ann_hash TEXT NOT NULL, PRIMARY KEY(group_id, user_id, ann_hash)
);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL, done INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feedbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, content TEXT NOT NULL, status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_to ON messages(to_id, id);
CREATE INDEX IF NOT EXISTS idx_msg_from ON messages(from_id, id);
CREATE INDEX IF NOT EXISTS idx_gmsg ON messages_group(group_id, id);
CREATE INDEX IF NOT EXISTS idx_mlike ON moment_likes(moment_id);
CREATE INDEX IF NOT EXISTS idx_comments_t ON comments(target_type, target_id, id);
`);
addColumn('groups', 'announcement', "TEXT DEFAULT ''");
addColumn('groups', 'join_approval', 'INTEGER DEFAULT 0');
addColumn('announcements', 'image', "TEXT DEFAULT ''");
addColumn('announcements', 'pinned_top', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS deleted_friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, friend_id INTEGER NOT NULL, deleted_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_mutes (
  group_id INTEGER NOT NULL, user_id INTEGER NOT NULL, until INTEGER NOT NULL, PRIMARY KEY(group_id, user_id)
);
CREATE TABLE IF NOT EXISTS chains (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, creator_id INTEGER NOT NULL,
  title TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chain_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, chain_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  content TEXT DEFAULT '', created_at INTEGER NOT NULL, UNIQUE(chain_id, user_id)
);
CREATE TABLE IF NOT EXISTS roam_data (
  user_id INTEGER NOT NULL, rkey TEXT NOT NULL, rvalue TEXT DEFAULT '', PRIMARY KEY(user_id, rkey)
);
CREATE INDEX IF NOT EXISTS idx_chains_group ON chains(group_id);
`);
try {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-16000; PRAGMA temp_store=MEMORY; PRAGMA mmap_size=67108864; PRAGMA busy_timeout=5000;');
} catch {}
addColumn('users', 'banned_until', 'INTEGER DEFAULT 0');
addColumn('announcements', 'starts_at', 'INTEGER DEFAULT 0');
addColumn('announcements', 'ends_at', 'INTEGER DEFAULT 0');
addColumn('moments', 'official_pin', 'INTEGER DEFAULT 0');
db.exec(`CREATE INDEX IF NOT EXISTS idx_msg_from_to ON messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS idx_gmsg ON messages_group(group_id, id);
CREATE INDEX IF NOT EXISTS idx_gmembers_user ON group_members(user_id);
`);
addColumn('users', 'net_status', "TEXT DEFAULT ''");
addColumn('users', 'mood', "TEXT DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS wallets (
  user_id INTEGER PRIMARY KEY, balance_cents INTEGER NOT NULL DEFAULT 0,
  pay_password TEXT DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS wallet_txns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, type TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, peer_id INTEGER DEFAULT 0, ref TEXT DEFAULT '',
  note TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_txns_user ON wallet_txns(user_id, id);
CREATE TABLE IF NOT EXISTS transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, note TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS redpackets (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sender_id INTEGER NOT NULL,
  chat_kind TEXT NOT NULL, target_id INTEGER NOT NULL,
  mode TEXT NOT NULL DEFAULT 'lucky', total_cents INTEGER NOT NULL, count INTEGER NOT NULL,
  remaining_cents INTEGER NOT NULL, remaining_count INTEGER NOT NULL,
  blessing TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS redpacket_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT, packet_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(packet_id, user_id)
);
`);
addColumn('users', 'loan_rate_bp', 'INTEGER');            // 个人利率覆盖（万分比，8000=80%）
addColumn('users', 'loan_term_days', 'INTEGER');          // 个人期限覆盖（天）
addColumn('users', 'loan_limit_cents', 'INTEGER');        // 个人额度覆盖（分）
addColumn('users', 'loan_code_limit_cents', 'INTEGER');   // 邀请码解锁的额度（分）
addColumn('users', 'loan_frozen', 'INTEGER DEFAULT 0');   // 贷款逾期冻结账户
addColumn('loans', 'rate_bp', 'INTEGER DEFAULT 3000');    // 本笔利率快照（万分比，2026-12-05 起默认 3000=30%/分钟）
addColumn('users', 'particle_dissolve_harmony', 'INTEGER DEFAULT 0'); // SVIP 粒子消散总开关（1=开）
addColumn('users', 'particle_level', 'INTEGER DEFAULT 2');            // 粒子强度 0关 1弱 2均衡 3强
addColumn('loans', 'term_days', 'INTEGER DEFAULT 10');    // 本笔期限快照（天）
db.exec(`
CREATE TABLE IF NOT EXISTS gift_effects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, scene TEXT DEFAULT 'friend',
  anim TEXT DEFAULT 'hearts', blessing TEXT DEFAULT '', price_cents INTEGER DEFAULT 5200,
  enabled INTEGER DEFAULT 1, sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS loan_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, limit_cents INTEGER NOT NULL,
  max_uses INTEGER DEFAULT 0, used_count INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sparks (
  pair_key TEXT PRIMARY KEY, a INTEGER NOT NULL, b INTEGER NOT NULL, days INTEGER DEFAULT 0,
  last_both TEXT DEFAULT '', a_date TEXT DEFAULT '', b_date TEXT DEFAULT '', rewarded_days INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS relationships (
  pair_key TEXT PRIMARY KEY, a INTEGER NOT NULL, b INTEGER NOT NULL, type TEXT NOT NULL,
  set_by INTEGER DEFAULT 0, created_at INTEGER NOT NULL, status TEXT DEFAULT 'active'
);
`);
try { db.prepare("ALTER TABLE relationships ADD COLUMN status TEXT DEFAULT 'active'").run(); } catch {}
/* (38·AE1) 关系邀请：互相关系须对方确认才生效；拒绝后同对同类型冷却 24h */
db.exec(`
CREATE TABLE IF NOT EXISTS rel_invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pair_key TEXT NOT NULL, from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL, type TEXT NOT NULL, status TEXT DEFAULT 'pending',
  created_at INTEGER NOT NULL, decided_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS shop_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, item_id TEXT NOT NULL,
  item_name TEXT DEFAULT '', price_cents INTEGER NOT NULL, status TEXT DEFAULT 'pending',
  due_at INTEGER NOT NULL, created_at INTEGER NOT NULL, paid_at INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_shop_orders_user ON shop_orders(user_id, status);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS stock_bias (
  code TEXT PRIMARY KEY, drift_bp INTEGER DEFAULT 0, limit_pct REAL DEFAULT 0, since INTEGER DEFAULT 0, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_accounts (
  user_id INTEGER PRIMARY KEY, cash_cents INTEGER DEFAULT 0, debt_cents INTEGER DEFAULT 0,
  frozen INTEGER DEFAULT 0, opened_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_holdings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  shares INTEGER NOT NULL, avg_cost_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1, margin_cents INTEGER DEFAULT 0,
  UNIQUE(user_id, code_key, leverage)
);
CREATE TABLE IF NOT EXISTS stock_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL, side TEXT NOT NULL,
  shares INTEGER NOT NULL, price_cents INTEGER NOT NULL, amount_cents INTEGER NOT NULL, leverage INTEGER DEFAULT 1,
  pnl_cents INTEGER DEFAULT 0, note TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stock_holdings_user ON stock_holdings(user_id);
CREATE INDEX IF NOT EXISTS idx_stock_trades_user ON stock_trades(user_id, id);
CREATE TABLE IF NOT EXISTS ious (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, note TEXT DEFAULT '', due_at INTEGER NOT NULL, status TEXT DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shared_jars (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER NOT NULL,
  balance_cents INTEGER DEFAULT 0, target_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS save_challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, week_no INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(user_id, week_no)
);
CREATE TABLE IF NOT EXISTS private_pins (
  pair_key TEXT PRIMARY KEY, msg_id INTEGER NOT NULL, pinned_by INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS scheduled_msgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  content TEXT NOT NULL, send_at INTEGER NOT NULL, sent INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS earn_tasks_done (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, task_key TEXT NOT NULL,
  day TEXT NOT NULL, reward_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(user_id, task_key, day)
);
CREATE TABLE IF NOT EXISTS job_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, publisher_id INTEGER NOT NULL, title TEXT NOT NULL,
  detail TEXT DEFAULT '', reward_cents INTEGER NOT NULL, taker_id INTEGER DEFAULT 0,
  status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS idle_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL, name TEXT NOT NULL,
  price_cents INTEGER NOT NULL, buyer_id INTEGER DEFAULT 0, status TEXT DEFAULT 'on', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT DEFAULT 'expense',
  amount_cents INTEGER NOT NULL, category TEXT DEFAULT '其他', note TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dingtou_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, code_key TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, shares INTEGER DEFAULT 0, active INTEGER DEFAULT 1, last_run INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS crowdfunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT, creator_id INTEGER NOT NULL, title TEXT NOT NULL, story TEXT DEFAULT '',
  goal_cents INTEGER NOT NULL, raised_cents INTEGER DEFAULT 0, status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auctions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, seller_id INTEGER NOT NULL, name TEXT NOT NULL,
  start_cents INTEGER NOT NULL, top_cents INTEGER DEFAULT 0, top_bidder INTEGER DEFAULT 0,
  ends_at INTEGER NOT NULL, status TEXT DEFAULT 'open', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS auction_bids (
  id INTEGER PRIMARY KEY AUTOINCREMENT, auction_id INTEGER NOT NULL, bidder_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS live_rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT, host_id INTEGER NOT NULL, title TEXT NOT NULL,
  status TEXT DEFAULT 'live', viewers INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS live_msgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL, user_id INTEGER NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS food_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, shop TEXT NOT NULL, items TEXT NOT NULL,
  total_cents INTEGER NOT NULL, kind TEXT DEFAULT '外卖', status TEXT DEFAULT '已下单', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dating_cards (
  user_id INTEGER PRIMARY KEY, bio TEXT DEFAULT '', looking TEXT DEFAULT '', updated_at INTEGER NOT NULL, photo TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS dating_likes (
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(from_id, to_id)
);
CREATE TABLE IF NOT EXISTS wallet_idem (
  idem_key TEXT PRIMARY KEY, user_id INTEGER NOT NULL, result TEXT DEFAULT '', created_at INTEGER NOT NULL
);
`);
addColumn('users', 'dating_on', 'INTEGER DEFAULT 0');
addColumn('dating_cards', 'photo', "TEXT DEFAULT ''");
addColumn('users', 'region', "TEXT DEFAULT ''");
addColumn('users', 'risk_score', 'INTEGER DEFAULT 0');
addColumn('users', 'interests', "TEXT DEFAULT ''");
addColumn('users', 'age', 'INTEGER DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS risk_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
  points INTEGER DEFAULT 0, detail TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_risk_user ON risk_events(user_id, id);
CREATE INDEX IF NOT EXISTS idx_live_msgs_room ON live_msgs(room_id, id);
CREATE INDEX IF NOT EXISTS idx_food_orders_user ON food_orders(user_id, id);
CREATE INDEX IF NOT EXISTS idx_earn_user_day ON earn_tasks_done(user_id, day);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON job_tasks(status, id);
CREATE INDEX IF NOT EXISTS idx_idle_status ON idle_items(status, id);
CREATE TABLE IF NOT EXISTS dating_passes (
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_crowd_status ON crowdfunds(status, id);
`);
addColumn('idle_items', 'desc', "TEXT DEFAULT ''");       // 闲置市场重做：商品描述
addColumn('idle_items', 'media', "TEXT DEFAULT '[]'");    // 闲置市场重做：媒体 JSON [{url,type}]
addColumn('idle_items', 'category', "TEXT DEFAULT '其他'"); // 闲置市场重做：分类
addColumn('idle_items', 'src_ref', "TEXT DEFAULT ''");    // 闲置市场重做：来源仓库物品 item_id（下架可退回仓库）
db.exec(`
CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, kind TEXT NOT NULL,
  state TEXT DEFAULT '{}', turn_user INTEGER DEFAULT 0, status TEXT DEFAULT 'playing', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS food_shops (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER DEFAULT 0, name TEXT NOT NULL,
  items TEXT NOT NULL DEFAULT '[]', kind TEXT DEFAULT '外卖', status TEXT DEFAULT 'approved', created_at INTEGER NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS dating_prefs (
  user_id INTEGER PRIMARY KEY, answers TEXT DEFAULT '{}', pref_region TEXT DEFAULT '', hidden TEXT DEFAULT '[]', updated_at INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS dating_super (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, day TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dating_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pay_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
  note TEXT DEFAULT '', status TEXT DEFAULT 'pending', created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS intimate_grants (
  id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, friend_id INTEGER NOT NULL, limit_cents INTEGER NOT NULL,
  used_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE(owner_id, friend_id)
);
CREATE TABLE IF NOT EXISTS moment_favs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, moment_id INTEGER NOT NULL, created_at INTEGER NOT NULL, UNIQUE(user_id, moment_id)
);
CREATE TABLE IF NOT EXISTS moment_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, content TEXT DEFAULT '', images TEXT DEFAULT '[]', created_at INTEGER NOT NULL
);
`);
addColumn('moments', 'mentions', "TEXT DEFAULT '[]'");
addColumn('moments', 'pinned', 'INTEGER DEFAULT 0');
addColumn('moments', 'visible_to', "TEXT DEFAULT ''");
addColumn('moments', 'exclude', "TEXT DEFAULT ''");
addColumn('moments', 'is_article', 'INTEGER DEFAULT 0');
addColumn('users', 'live_video', "TEXT DEFAULT ''");      // f24 实况头像的视频部分
addColumn('moments', 'live_video', "TEXT DEFAULT ''");    // f24 动态实况照片的视频部分（静图仍存 images[0]）
addColumn('groups', 'live_video', "TEXT DEFAULT ''");     // f24 群封面实况的视频部分（静图仍存 avatar）
addColumn('users', 'moments_days', 'INTEGER DEFAULT 0');
addColumn('users', 'stealth_visit', 'INTEGER DEFAULT 0');
addColumn('users', 'hide_read', 'INTEGER DEFAULT 0');
addColumn('users', 'wallet_lock', 'INTEGER DEFAULT 0');
addColumn('users', 'budget_cents', 'INTEGER DEFAULT 0');
addColumn('users', 'fin_auto', 'INTEGER DEFAULT 0');
addColumn('admin_logs', 'prev_hash', "TEXT DEFAULT ''");
addColumn('admin_logs', 'hash', "TEXT DEFAULT ''");
addColumn('polls', 'anonymous', 'INTEGER DEFAULT 0');
addColumn('friends', 'tags', "TEXT DEFAULT ''");
addColumn('friends', 'remark_note', "TEXT DEFAULT ''");
db.exec(`
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT DEFAULT '',
  content TEXT DEFAULT '', tags TEXT DEFAULT '', pinned INTEGER DEFAULT 0,
  share_token TEXT DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS group_todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id INTEGER NOT NULL, creator_id INTEGER NOT NULL,
  title TEXT NOT NULL, done_by TEXT DEFAULT '[]', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, pinned, id);
`);
addColumn('wallets', 'pay_fails', 'INTEGER DEFAULT 0');
addColumn('wallets', 'pay_locked_until', 'INTEGER DEFAULT 0');
addColumn('wallet_txns', 'prev_hash', "TEXT DEFAULT ''");
addColumn('wallet_txns', 'hash', "TEXT DEFAULT ''");
addColumn('transfers', 'paid_cents', 'INTEGER');              // 转账优惠：发送方实付（NULL=旧数据按全额）
addColumn('transfers', 'discount_cents', 'INTEGER DEFAULT 0'); // 转账优惠：平台补贴额
addColumn('wallets', 'frozen_cents', 'INTEGER NOT NULL DEFAULT 0'); // 虚拟支付三余额：冻结
addColumn('wallets', 'pending_cents', 'INTEGER NOT NULL DEFAULT 0'); // 虚拟支付三余额：待入账
addColumn('transfers', 'fee_cents', 'INTEGER DEFAULT 0'); // 转账手续费（后台可配，默认 0）
addColumn('transfers', 'vpay_order_no', "TEXT DEFAULT ''"); // 虚拟支付订单号
db.exec('CREATE INDEX IF NOT EXISTS idx_users_vip ON users(vip_until)');
db.exec('CREATE INDEX IF NOT EXISTS idx_transfers_from ON transfers(from_id, created_at)');
db.exec('CREATE INDEX IF NOT EXISTS idx_txns_user_time ON wallet_txns(user_id, created_at)');
addColumn('moments', 'title', "TEXT DEFAULT ''");
addColumn('moments', 'tags', "TEXT DEFAULT '[]'");
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_custom_id ON users(custom_id) WHERE custom_id IS NOT NULL');
// 邀请码扩玩法：时限 + 各类型面额参数 + 防重复兑换记录
addColumn('invite_codes', 'expires_at', 'INTEGER DEFAULT 0');   // 0=永久有效
addColumn('invite_codes', 'days', 'INTEGER DEFAULT 0');         // VIP/SVIP 码的会员天数
addColumn('invite_codes', 'amount_cents', 'INTEGER DEFAULT 0'); // 余额码金额（分）
addColumn('invite_codes', 'points', 'INTEGER DEFAULT 0');       // 点券码点券数
addColumn('invite_codes', 'growth', 'INTEGER DEFAULT 0');       // 成长值码成长值
db.exec(`CREATE TABLE IF NOT EXISTS invite_redemptions (
  code_id INTEGER NOT NULL, user_id INTEGER NOT NULL, redeemed_at INTEGER NOT NULL,
  PRIMARY KEY(code_id, user_id)
);`);
addColumn('users', 'storage_quota_override', 'INTEGER');
// 管理员细粒度权限（站长给每个管理员按模块开关；无任何记录=历史默认全权限，写过即按记录来）
db.exec(`CREATE TABLE IF NOT EXISTS admin_permissions (
  admin_id INTEGER NOT NULL, perm TEXT NOT NULL,
  PRIMARY KEY(admin_id, perm)
);`);

/* ================================================================
   本轮（沉浸式 + 液态玻璃 + 商家平台 + 平台分账 + 热搜 + 音乐）新表
   ================================================================ */
// F. 平台实时分账：只追加、不可改不可删（触发器在 DB 层直接拦截 UPDATE/DELETE），
//    余额永远由流水汇总得出，没有可改的余额字段；后台只有查看/导出接口，没有改账入口。
db.exec(`
CREATE TABLE IF NOT EXISTS platform_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account TEXT NOT NULL,              -- food/lottery/mall/membership/live/loan/stock
  direction INTEGER NOT NULL,         -- +1 平台收 / -1 平台付
  amount_cents INTEGER NOT NULL,      -- 恒为正数，方向看 direction
  user_id INTEGER DEFAULT 0,          -- 关联用户
  ref TEXT DEFAULT '',                -- 关联单号/业务键
  note TEXT DEFAULT '',               -- 买了什么
  src_txn_id INTEGER DEFAULT 0,       -- 来源 wallet_txns.id（镜像对账用）
  prev_hash TEXT DEFAULT '', hash TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pledger_acc ON platform_ledger(account, id);
CREATE INDEX IF NOT EXISTS idx_pledger_user ON platform_ledger(user_id, id);
CREATE TRIGGER IF NOT EXISTS trg_pledger_no_update BEFORE UPDATE ON platform_ledger
  BEGIN SELECT RAISE(ABORT, 'platform_ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_pledger_no_delete BEFORE DELETE ON platform_ledger
  BEGIN SELECT RAISE(ABORT, 'platform_ledger is append-only'); END;
`);
// C3. 资讯：后台发布的官方资讯（行情异动/热门动态由接口实时拼装，不落库造假）
db.exec(`
CREATE TABLE IF NOT EXISTS news_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT DEFAULT '',
  kind TEXT DEFAULT '公告', created_by INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
`);
// D. 音乐：用户上传曲库 + 同步歌词（lrc 原文）
db.exec(`
CREATE TABLE IF NOT EXISTS songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  title TEXT NOT NULL, artist TEXT DEFAULT '', url TEXT NOT NULL,
  lrc TEXT DEFAULT '', plays INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_songs_user ON songs(user_id, id);
`);
// G. 热搜：站内真实行为事件（搜索/点击/浏览/评论）+ 后台置顶
db.exec(`
CREATE TABLE IF NOT EXISTS hot_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER DEFAULT 0,
  kind TEXT NOT NULL,                 -- stock/moment/news/dish/query
  target_key TEXT NOT NULL,           -- 业务键，如 A:600519 / moment:12 / 菜名
  title TEXT DEFAULT '',              -- 标题快照（展示用，来源为站内真实内容）
  action TEXT NOT NULL,               -- search/click/view/comment
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hot_time ON hot_events(created_at, kind);
CREATE INDEX IF NOT EXISTS idx_hot_target ON hot_events(target_key, created_at);
CREATE TABLE IF NOT EXISTS hot_pins (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, target_key TEXT NOT NULL,
  title TEXT NOT NULL, sort INTEGER DEFAULT 0, created_by INTEGER DEFAULT 0,
  expires_at INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
`);
// E. 商家平台：菜品大目录（平台自营）+ 商家自有菜品 + 统一订单 + 菜品评价 + 营销
db.exec(`
CREATE TABLE IF NOT EXISTS dish_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL,  -- p0..pN 平台店铺
  name TEXT NOT NULL, cuisine TEXT DEFAULT '', category TEXT DEFAULT '',
  price_cents INTEGER NOT NULL, kind TEXT DEFAULT '外卖',
  signature INTEGER DEFAULT 0, sales INTEGER DEFAULT 0,
  rating_sum INTEGER DEFAULT 0, rating_count INTEGER DEFAULT 0,
  options_json TEXT DEFAULT '',       -- 规格/加料 [{name, delta_cents}]
  enabled INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_dish_shop ON dish_catalog(shop_key, id);
CREATE INDEX IF NOT EXISTS idx_dish_cat ON dish_catalog(cuisine, category);
CREATE TABLE IF NOT EXISTS shop_dishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id INTEGER NOT NULL,  -- food_shops.id
  name TEXT NOT NULL, category TEXT DEFAULT '', price_cents INTEGER NOT NULL,
  stock INTEGER DEFAULT -1,           -- -1 不限量
  signature INTEGER DEFAULT 0, status TEXT DEFAULT 'on',  -- on/off
  options_json TEXT DEFAULT '',
  sales INTEGER DEFAULT 0, rating_sum INTEGER DEFAULT 0, rating_count INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopdish_shop ON shop_dishes(shop_id, id);
CREATE TABLE IF NOT EXISTS meal_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
  shop_key TEXT NOT NULL,             -- pN 平台店 / m<food_shops.id> 商家店
  shop_name TEXT DEFAULT '', owner_id INTEGER DEFAULT 0,
  items_json TEXT NOT NULL,           -- [{dish_key,name,price_cents,qty,options}]
  goods_cents INTEGER NOT NULL, packing_cents INTEGER DEFAULT 0, delivery_cents INTEGER DEFAULT 0,
  discount_cents INTEGER DEFAULT 0, total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'delivering',  -- paid/delivering/arrived/done/refund_pending/refunded/cancelled
  deliver_secs INTEGER DEFAULT 10, deliver_at INTEGER DEFAULT 0, accepted_at INTEGER DEFAULT 0,
  confirmed_at INTEGER DEFAULT 0, refund_reason TEXT DEFAULT '', refund_reply TEXT DEFAULT '',
  promo TEXT DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meal_user ON meal_orders(user_id, id);
CREATE INDEX IF NOT EXISTS idx_meal_owner ON meal_orders(owner_id, id);
`);
addColumn('meal_orders', 'refund_pending_at', 'INTEGER DEFAULT 0'); // (38·AD) 退款待处理开始时间：48h 超时自动通过的依据
db.exec(`
CREATE TABLE IF NOT EXISTS dish_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, dish_key TEXT NOT NULL,  -- c<catalog id> / s<shop_dishes id>
  dish_name TEXT DEFAULT '', user_id INTEGER NOT NULL, order_id INTEGER DEFAULT 0,
  shop_key TEXT DEFAULT '', stars INTEGER NOT NULL, content TEXT DEFAULT '',
  reply TEXT DEFAULT '', reward_cents INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_review_dish ON dish_reviews(dish_key, id);
CREATE TABLE IF NOT EXISTS shop_coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL,
  title TEXT NOT NULL, off_cents INTEGER NOT NULL, min_cents INTEGER DEFAULT 0,
  total INTEGER DEFAULT 0, claimed INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1,
  expires_at INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT, coupon_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  used_order_id INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(coupon_id, user_id)
);
CREATE TABLE IF NOT EXISTS flash_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL, dish_key TEXT NOT NULL,
  dish_name TEXT DEFAULT '', price_cents INTEGER NOT NULL, stock INTEGER DEFAULT 0, sold INTEGER DEFAULT 0,
  starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_combos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL, name TEXT NOT NULL,
  dish_keys TEXT DEFAULT '[]', price_cents INTEGER NOT NULL, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_promos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL, code TEXT NOT NULL,
  off_cents INTEGER DEFAULT 0, pct_off INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1, created_at INTEGER NOT NULL,
  UNIQUE(shop_key, code)
);
CREATE TABLE IF NOT EXISTS groupbuy_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_key TEXT NOT NULL, dish_key TEXT NOT NULL, dish_name TEXT DEFAULT '',
  need INTEGER DEFAULT 2, normal_cents INTEGER NOT NULL, group_cents INTEGER NOT NULL,
  status TEXT DEFAULT 'open', expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS groupbuy_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  order_id INTEGER DEFAULT 0, settled INTEGER DEFAULT 0, created_at INTEGER NOT NULL,
  UNIQUE(session_id, user_id)
);
CREATE TABLE IF NOT EXISTS shop_follows (
  shop_key TEXT NOT NULL, user_id INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(shop_key, user_id)
);
CREATE TABLE IF NOT EXISTS stock_watch (
  user_id INTEGER NOT NULL, stock_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY(user_id, stock_key)
);
`);
// 商家店铺经营参数（挂在 food_shops 上）
addColumn('food_shops', 'notice', "TEXT DEFAULT ''");              // 店内公告
addColumn('food_shops', 'min_order_cents', 'INTEGER DEFAULT 0');   // 起送价
addColumn('food_shops', 'packing_fee_cents', 'INTEGER DEFAULT 0'); // 打包费
addColumn('food_shops', 'delivery_fee_cents', 'INTEGER DEFAULT 0');// 配送费
addColumn('food_shops', 'open_hours', "TEXT DEFAULT ''");          // 营业时间 "09:00-21:00"，空=全天
addColumn('food_shops', 'full_reduce', "TEXT DEFAULT ''");         // 满减 JSON [{min_cents, off_cents}]
addColumn('food_shops', 'newbie_off_cents', 'INTEGER DEFAULT 0');  // 新客立减
/* (22) 商家入驻重做：分类/位置/封面/资质材料/驳回原因；菜品多图视频与分类表；商家平台消息（审核结果同步） */
addColumn('verify_apps', 'reject_reason', "TEXT DEFAULT ''"); // (22) 官方认证驳回原因（原为 review 时懒 ALTER，收口到此）
addColumn('food_shops', 'category', "TEXT DEFAULT ''");       // 入驻分类：餐饮/饮品/甜品/商超
addColumn('food_shops', 'location', "TEXT DEFAULT ''");       // 门店位置
addColumn('food_shops', 'cover', "TEXT DEFAULT ''");          // 店铺封面图 URL
addColumn('food_shops', 'materials', "TEXT DEFAULT '[]'");    // 资质材料图片 JSON 数组
addColumn('food_shops', 'video', "TEXT DEFAULT ''");          // 门店视频 URL
addColumn('food_shops', 'reject_reason', "TEXT DEFAULT ''");  // 最近一次驳回原因
addColumn('food_shops', 'updated_at', 'INTEGER DEFAULT 0');
addColumn('shop_dishes', 'desc', "TEXT DEFAULT ''");          // 菜品描述
addColumn('shop_dishes', 'orig_price_cents', 'INTEGER DEFAULT 0'); // 原价（划线价，0=无）
addColumn('shop_dishes', 'images', "TEXT DEFAULT '[]'");      // 多图 JSON 数组
addColumn('shop_dishes', 'video', "TEXT DEFAULT ''");         // 菜品视频 URL（封面取首帧由前端 poster 处理）
addColumn('shop_dishes', 'tags', "TEXT DEFAULT '[]'");        // 标签 JSON：招牌/辣/新品…
addColumn('shop_dishes', 'sort', 'INTEGER DEFAULT 0');        // 排序（拖动调序）
addColumn('meal_orders', 'remark', "TEXT DEFAULT ''");        // (22) 下单备注
db.exec(`
CREATE TABLE IF NOT EXISTS dish_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id INTEGER NOT NULL,  -- food_shops.id
  name TEXT NOT NULL, sort INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dishcat_shop ON dish_categories(shop_id, sort, id);
CREATE TABLE IF NOT EXISTS shop_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,  -- 收件人（商家本人）
  kind TEXT NOT NULL DEFAULT 'review',  -- review 入驻审核 / verify 认证审核 / system
  title TEXT NOT NULL, body TEXT DEFAULT '', ref_id INTEGER DEFAULT 0,
  is_read INTEGER DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shopmsg_user ON shop_messages(user_id, id);
`);
/* ---------- (34) AI 平台 / 注销冷静期 ---------- */
addColumn('users', 'ai_enabled', 'INTEGER DEFAULT 1'); // (34) 智能 AI 模式（用户开关，多端同步）
addColumn('users', 'ai_grant', 'INTEGER DEFAULT 1'); // 5.0.168 AI默认开启：注册即有AI资格（后台可单独禁用 ai_tier=0）
addColumn('users', 'ai_profile_optin', 'INTEGER DEFAULT 1'); // 5.0.168 画像标签默认开（设置可关；仅脱敏统计）
addColumn('users', 'ai_persona', "TEXT DEFAULT ''"); // (34) AI 好友人设偏好
addColumn('users', 'ai_pay_on', 'INTEGER DEFAULT 0'); // (34) AI 代付授权（默认关）
addColumn('users', 'ai_pay_single', 'INTEGER DEFAULT 0'); // (34) AI 代付单笔上限（分）
addColumn('users', 'ai_pay_daily', 'INTEGER DEFAULT 0'); // (34) AI 代付每日上限（分）
addColumn('users', 'pending_delete_at', 'INTEGER DEFAULT 0'); // (34) 注销冷静期到期时间戳（0=未申请）
addColumn('users', 'delete_reason', "TEXT DEFAULT ''"); // (34) 注销原因
addColumn('users', 'svip_remind_at', 'INTEGER DEFAULT 0'); // (34) SVIP 到期提醒已发送标记
addColumn('users', 'is_ai', 'INTEGER DEFAULT 0'); // (36) AI 系统账号标记（第 34 轮 ensureAiUser 的 UPDATE 此前因列不存在静默失败，本轮补实）
addColumn('users', 'ai_tier', 'INTEGER'); // (36) AI 档位：NULL=默认 / 0=禁用 / 2=特权（后台可控）
addColumn('users', 'ai_butler_hidden', 'INTEGER DEFAULT 0'); // (36) 用户在消息列表隐藏「我的 AI 管家」入口
/* ---------- (34) 高频查询索引（会话列表/消息分页/好友/动态/账单） ---------- */
db.exec(`CREATE INDEX IF NOT EXISTS idx_msg_group ON messages_group(group_id, id);
CREATE INDEX IF NOT EXISTS idx_friends_u ON friends(user_id, friend_id);
CREATE INDEX IF NOT EXISTS idx_moments_u ON moments(user_id, created_at);`);

/* ---------- (R1) 聊天闭环可靠性：会话内 seq 增量同步 + 青少年模式 ---------- */
addColumn('messages', 'seq', 'INTEGER DEFAULT 0');       // 私聊会话（双方一对）内递增序号，断线后按 afterSeq 补拉
addColumn('messages_group', 'seq', 'INTEGER DEFAULT 0'); // 群内递增序号
addColumn('users', 'teen_mode', 'INTEGER DEFAULT 0');    // 青少年模式（后端强制：22:30–次日06:00 禁聊/禁支付类操作）
addColumn('users', 'py_full', "TEXT DEFAULT ''");        // (R4) 昵称拼音全拼索引（搜索用，懒回填）
addColumn('users', 'py_init', "TEXT DEFAULT ''");        // (R4) 昵称拼音首字母索引
addColumn('groups', 'py_full', "TEXT DEFAULT ''");       // (R4) 群名拼音索引
addColumn('groups', 'py_init', "TEXT DEFAULT ''");
db.exec(`CREATE INDEX IF NOT EXISTS idx_msg_seq ON messages(from_id, to_id, seq);
CREATE INDEX IF NOT EXISTS idx_gmsg_seq ON messages_group(group_id, seq);`);

/* ---------- (R5) 班级群 + 公告已读 + 作业（设计有、原代码无，本轮新建） ---------- */
db.exec(`
CREATE TABLE IF NOT EXISTS classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  grade TEXT DEFAULT '',
  subject TEXT DEFAULT '',
  teacher_id INTEGER NOT NULL,
  group_id INTEGER DEFAULT 0,
  invite_code TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS class_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT DEFAULT 'student',
  joined_at INTEGER NOT NULL,
  UNIQUE(class_id, user_id)
);
CREATE TABLE IF NOT EXISTS class_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  title TEXT DEFAULT '',
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS class_announcement_reads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  read_at INTEGER NOT NULL,
  UNIQUE(announcement_id, user_id)
);
CREATE TABLE IF NOT EXISTS homeworks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT DEFAULT '',
  due_at INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS homework_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  homework_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  content TEXT DEFAULT '',
  attachments TEXT DEFAULT '[]',
  status TEXT DEFAULT 'submitted',
  score INTEGER,
  comment TEXT DEFAULT '',
  submitted_at INTEGER NOT NULL,
  graded_at INTEGER DEFAULT 0,
  UNIQUE(homework_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_class_members_c ON class_members(class_id);
CREATE INDEX IF NOT EXISTS idx_class_ann_c ON class_announcements(class_id, id);
CREATE INDEX IF NOT EXISTS idx_hw_c ON homeworks(class_id, id);
CREATE INDEX IF NOT EXISTS idx_hw_sub_h ON homework_submissions(homework_id);
`);

/* ---------- (v1.9.0) 高频查询索引：未读统计/导出时间范围/群消息 ----------
   既有 (from_id,to_id,id) 等索引已覆盖会话历史分页；本轮补：
   - 私聊未读按伙伴统计 (to_id,is_read,from_id)
   - 导出/统计按时间范围 (from_id,created_at)/(to_id,created_at)/(group_id,created_at)
   - 群内按发送者过滤 (group_id,from_id,id)
   全部 IF NOT EXISTS，存量库启动时一次性建好，之后零成本。 */
db.exec(`CREATE INDEX IF NOT EXISTS idx_msg_unread_partner ON messages(to_id, is_read, from_id, id);
CREATE INDEX IF NOT EXISTS idx_msg_from_time ON messages(from_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_msg_to_time ON messages(to_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_gmsg_group_time ON messages_group(group_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_gmsg_group_from ON messages_group(group_id, from_id, id);`);

/* (性能优化10) 冗余索引清理：以下 4 个与既有索引完全重复或被前缀覆盖，
   每条写入都要多维护一份 B-tree。EXPLAIN 已确认替代索引覆盖对应查询：
   - idx_msg_priv(from_id,to_id,id) ≡ idx_msg_from_to 同列同序（完全重复）
   - idx_wtxn_u(user_id,created_at) ≡ idx_txns_user_time 同列同序（完全重复）
   - idx_friends_user(user_id) 被 idx_friends_u(user_id,friend_id) 前缀覆盖
   - idx_msg_to_read(to_id,is_read) 被 idx_msg_unread_partner(to_id,is_read,from_id,id) 前缀覆盖
   建语句已删；存量库在此 DROP（替代索引在上方已建好，顺序安全）。 */
db.exec(`DROP INDEX IF EXISTS idx_msg_priv;
DROP INDEX IF EXISTS idx_wtxn_u;
DROP INDEX IF EXISTS idx_friends_user;
DROP INDEX IF EXISTS idx_msg_to_read;`);

module.exports = db;
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
