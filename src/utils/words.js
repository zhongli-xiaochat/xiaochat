/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 违规词拦截（服务端权威判定）：内置词库 + 后台 sensitive_words 自定义词。
// 命中即拒绝落库/广播，调用方返回 ok:false，前端不得显示发送成功。
// 归一化：全半角、大小写、去空格标点分隔、常见 leet 替换，防拆字绕过。
const db = require('../db');
let cache = { at: 0, words: []};
let hitTableReady = false;

const BUILTIN = [
// 辱骂脏话
'傻逼','煞笔','沙比','傻b','他妈的','你妈的','操你妈','草你妈','日你妈','干你娘','草泥马','尼玛','你妈死了','狗娘养的','王八蛋','贱人','婊子','贱货','骚货','滚蛋','去死吧','混蛋','畜生','脑残','白痴','蠢货','废物东西','鸡巴','屌你','操你','日你','fuckyou','motherfucker','asshole','bitch','nigger','faggot',
// 色情招揽
'约炮','裸聊','卖淫','嫖娼','援交','裸照出售','色情直播','成人视频出售','上门服务小姐','兼职模特出台',
// 赌博诈骗灰产
'网络赌博','赌博网站','博彩平台','刷单兼职','杀猪盘','裸贷','信用卡套现','代开发票','办假证','出售银行卡','跑分洗钱','洗钱渠道','诈骗教程','出售身份证','买卖个人信息',
// 毒品枪支危险品
'冰毒出售','海洛因出售','毒品交易','买枪','出售枪支','枪支出售','炸药制作','自制炸弹','迷药出售',
// 暴力威胁与开盒
'杀了你','弄死你','砍死你','炸了你家','人肉开盒','开盒挂人','教你自杀','自杀方法',
];
const PATTERNS = [
/傻[逼比b]/, /[操草日干][你妳]妈/, /他[妈娘]的/, /f+u+c+k/, /s+h+i+t+head/,
];
const BLESSINGS = [
'愿你今天心情晴朗，好事接连发生 🌸',
'愿你被温柔以待，所行皆坦途 🍀',
'愿你平安喜乐，万事顺意 ✨',
'愿你笑口常开，好运常伴 🌈',
'愿你心想事成，日子越过越甜 🍬',
];
function normalize(s) {
return String(s || '').normalize('NFKC').toLowerCase()
.replace(/[0０]/g, 'o').replace(/[1１]/g, 'i').replace(/[3３]/g, 'e')
.replace(/[@＠]/g, 'a').replace(/[$＄]/g, 's')
.replace(/[\s\u3000·•._\-—~*＊#＃/\\|｜:：;；,，.。!！?？'"“”‘’`~()（）\[\]{}<>《》+＝=]/g, '');
}
const BUILTIN_N = BUILTIN.map(normalize);
function ensureHitTable() {
if (hitTableReady) return;
try {
db.exec(`CREATE TABLE IF NOT EXISTS sensitive_hits (
id INTEGER PRIMARY KEY AUTOINCREMENT,
word TEXT NOT NULL, user_id INTEGER DEFAULT 0, scene TEXT DEFAULT '',
excerpt TEXT DEFAULT '', created_at INTEGER NOT NULL
); CREATE INDEX IF NOT EXISTS idx_sensitive_hits_at ON sensitive_hits(created_at);`);
hitTableReady = true;
} catch {}
}
function customWords() {
if (Date.now() - cache.at > 3000) {
try { cache = { at: Date.now(), words: db.prepare('SELECT word FROM sensitive_words').all().map(r => r.word)};}
catch { cache = { at: Date.now(), words: []};}
}
return cache.words;
}
function checkViolation(text, ctx) {
if (!text) return { hit: false};
try { const r = db.prepare("SELECT value FROM site_settings WHERE key='sensitive_block_enabled'").get();
if (r && r.value === '0') return { hit: false};} catch {}
const s = String(text), n = normalize(s);
let hit = null;
const bi = BUILTIN_N.findIndex(w => w && n.includes(w));
if (bi >= 0) hit = BUILTIN[bi];
if (!hit) { const p = PATTERNS.find(re => re.test(n)); if (p) hit = '违规用语';}
if (!hit) hit = customWords().find(w => w && (s.includes(w) || n.includes(normalize(w)))) || null;
if (!hit) return { hit: false};
try {
ensureHitTable();
const excerpt = s.slice(0, 80);
const dup = db.prepare('SELECT id FROM sensitive_hits WHERE word=? AND excerpt=? AND created_at>?')
.get(hit, excerpt, Date.now() - 10 * 60 * 1000);
if (!dup) db.prepare('INSERT INTO sensitive_hits(word, user_id, scene, excerpt, created_at) VALUES (?,?,?,?,?)')
.run(hit, (ctx && ctx.userId) || 0, (ctx && ctx.scene) || '', excerpt, Date.now());
} catch {}
return { hit: true, word: hit};
}
function hitSensitive(text, ctx) { return checkViolation(text, ctx).hit;}
function violationNotice() {
const b = BLESSINGS[Math.floor(Math.random() * BLESSINGS.length)];
return `🚫 这条没有发送成功：内容里有不文明或违规的词语。请文明用语，换个说法再发吧。送你一句祝福：${b}`;
}
module.exports = { hitSensitive, checkViolation, violationNotice, normalize, BUILTIN};
