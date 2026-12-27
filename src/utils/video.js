/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 视频转码管线：上传后异步排队转码为多档 MP4（H.264），不阻塞上传响应。
档位按等级封顶：普通 480p / VIP 720p 低码率 / SVIP 720p 高码率；
全员硬顶 720p；只有站长后台白名单用户可发原画（保留原始分辨率作高档）。
播放端按等级选档（前端据 feed meta 的 quality_max/default 选 480/720/原档）。
无 ffmpeg 时降级：原样直存，状态记 skipped，站长后台有醒目提示。 */
const { execFile} = require('child_process');
const fs = require('fs');
const path = require('path');
const db = require('../db');

db.exec(`CREATE TABLE IF NOT EXISTS video_renditions (
id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, src_url TEXT NOT NULL UNIQUE,
url_720 TEXT DEFAULT '', url_480 TEXT DEFAULT '', width INTEGER DEFAULT 0, height INTEGER DEFAULT 0,
tier TEXT DEFAULT 'normal', status TEXT DEFAULT 'pending', error TEXT DEFAULT '',
created_at INTEGER NOT NULL, done_at INTEGER DEFAULT 0
)`);
/* (32) 1080p 档列（老库补列） */
try { db.exec("ALTER TABLE video_renditions ADD COLUMN url_1080 TEXT DEFAULT ''"); } catch {}
/* (33·B) 压缩预设列：eco 省流量(顶档720) / balanced 均衡(1080封顶，默认) / orig 高清原片(顶档=原文件)；note 记跳过原因等 */
try { db.exec("ALTER TABLE video_renditions ADD COLUMN preset TEXT DEFAULT 'balanced'"); } catch {}
try { db.exec("ALTER TABLE video_renditions ADD COLUMN note TEXT DEFAULT ''"); } catch {}
/* (38·AA2) 封面帧列：转码时顺带抽一帧作 poster（JPEG），发现页只加载这张图、绝不拉视频本体 */
try { db.exec("ALTER TABLE video_renditions ADD COLUMN poster_url TEXT DEFAULT ''"); } catch {}

let ffmpegOk = null;
function detectFfmpeg() {
if (process.env.XC_NO_FFMPEG) { ffmpegOk = false; return;}
execFile('ffmpeg', ['-version'], (err) => { ffmpegOk =!err;});
}
detectFfmpeg();
function hasFfmpeg() { return ffmpegOk;}

function getSetting(key, def) {
try { const r = db.prepare('SELECT value FROM site_settings WHERE key=?').get(key); return r? r.value: def;} catch { return def;}
}
/* (32) 后台开关「视频上传压缩」：site_settings.video_compress_on，默认开。关 = 不转码、原文件直存 */
function compressOn32() { return getSetting('video_compress_on', '1') !== '0'; }
function origWhitelist() {
try { return JSON.parse(getSetting('video_orig_whitelist', '[]') || '[]').map(Number);} catch { return [];}
}
/* 发布者档位：orig（白名单原画）/ svip / vip / normal */
function publisherTier(uid) {
if (origWhitelist().includes(Number(uid))) return 'orig';
const { vipLevel} = require('./vip');
const lvl = vipLevel(uid);
return lvl >= 2? 'svip': lvl >= 1? 'vip': 'normal';
}

const queue = [];
let working = false;
const PRESETS33 = ['eco', 'balanced', 'orig'];
function enqueue(srcUrl, userId, preset) {
if (!srcUrl) return;
const tier = publisherTier(userId);
const p = PRESETS33.includes(preset) ? preset : 'balanced';
db.prepare(`INSERT INTO video_renditions (user_id, src_url, tier, status, created_at, preset) VALUES (?,?,?,'pending',?,?)
ON CONFLICT(src_url) DO UPDATE SET tier=excluded.tier, preset=excluded.preset`).run(userId, srcUrl, tier, Date.now(), p);
if (!queue.includes(srcUrl)) queue.push(srcUrl);
pump();
}
function renditionFor(srcUrl) {
if (!srcUrl) return null;
return db.prepare('SELECT * FROM video_renditions WHERE src_url=?').get(srcUrl) || null;
}

/* (38·AA2) 封面抽帧：从视频取一帧作 poster（JPEG，宽≤720、高≤1280，按 probeDims 显示宽高
 * 等比落框；ffmpeg 解码自带 autorotate，竖拍源抽出来就是正的）。失败返回 ''，绝不阻塞转码；
 * 同一 src 并发只抽一次（posterJobs 去重）。poster 与转码档同目录：<源名>-poster.jpg。 */
function posterPathFor(srcUrl) {
const srcPath = require('./file').resolveUploadPath(String(srcUrl || '')); // (v1.15.1) 防路径穿越
if (!srcPath) return { file: '', url: '' };
const base = srcPath.replace(/\.[^.]+$/, '');
const file = base + '-poster.jpg';
return { file, url: '/uploads/' + path.relative(UPLOAD_ROOT, file).split(path.sep).join('/') };
}
const posterJobs = new Map();
function extractPoster(srcUrl, userId, dims) {
if (!srcUrl || ffmpegOk === false) return Promise.resolve('');
if (posterJobs.has(srcUrl)) return posterJobs.get(srcUrl);
const p = (async () => {
try {
const srcPath = require('./file').resolveUploadPath(String(srcUrl)); // (v1.15.1)
if (!srcPath || !fs.existsSync(srcPath)) return '';
const { file, url } = posterPathFor(srcUrl);
if (fs.existsSync(file) && fs.statSync(file).size > 0) {
db.prepare('UPDATE video_renditions SET poster_url=? WHERE src_url=?').run(url, srcUrl);
return url;
}
let vf;
if (dims && dims.w > 0 && dims.h > 0) {
const s = Math.min(720 / dims.w, 1280 / dims.h, 1);
const tw = Math.max(2, Math.round(dims.w * s / 2) * 2), th = Math.max(2, Math.round(dims.h * s / 2) * 2);
vf = `scale=${tw}:${th}`;
} else vf = `scale='min(720,iw)':-2`;
const shot = (sec) => new Promise((resolve) => {
execFile('ffmpeg', ['-y', '-ss', String(sec), '-i', srcPath, '-frames:v', '1', '-vf', vf, '-q:v', '4', file],
{ timeout: 60000, maxBuffer: 1024 * 1024 }, (err) => {
if (err || !fs.existsSync(file) || fs.statSync(file).size === 0) { try { fs.unlinkSync(file); } catch {} resolve(false); }
else resolve(true);
});
});
let ok = await shot(1);
if (!ok) ok = await shot(0); // 短于 1 秒的视频回退到第 0 秒
if (!ok) return '';
db.prepare('UPDATE video_renditions SET poster_url=? WHERE src_url=?').run(url, srcUrl);
try { const st = fs.statSync(file); db.prepare('INSERT INTO upload_ledger (user_id, url, size, created_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM upload_ledger WHERE user_id=? AND url=?)').run(userId || 0, url, st.size, Date.now(), userId || 0, url); } catch {}
return url;
} catch { return ''; }
})();
posterJobs.set(srcUrl, p);
p.finally(() => { if (posterJobs.get(srcUrl) === p) posterJobs.delete(srcUrl); });
return p;
}
function posterFor(srcUrl) {
if (!srcUrl) return '';
try { const r = db.prepare('SELECT poster_url FROM video_renditions WHERE src_url=?').get(srcUrl); return (r && r.poster_url) || ''; } catch { return ''; }
}

/* (38·J) 显示尺寸探测：改用 ffprobe 结构化输出——存储宽高 × SAR 得采样显示宽高，
 * 再按 rotation 元数据（或 side_data displaymatrix）交换宽高。旧实现用 ffmpeg -i 文本
 * 正则只拿到存储宽高：手机竖拍（存储 1920x1080 + rotate=90）被记成横版，档位判定与
 * 前端定框全错位；SAR≠1 的变形宽银幕源不归一化则被播放器压扁。 */
function probeDims(file) {
return new Promise((resolve) => {
execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio,display_aspect_ratio:stream_tags=rotate:stream_side_data=rotation', '-of', 'json', file], { timeout: 30000 }, (err, stdout) => {
try {
const j = JSON.parse(String(stdout || '{}'));
const st = (j.streams || [])[0];
if (!st || !st.width || !st.height) return resolve({ w: 0, h: 0, storage_w: 0, storage_h: 0, rotation: 0, sar: '1:1' });
let sar = 1;
const sm = String(st.sample_aspect_ratio || '1:1').match(/^(\d+):(\d+)$/);
if (sm && Number(sm[2]) > 0) sar = Number(sm[1]) / Number(sm[2]);
let rot = 0;
if (st.tags && st.tags.rotate) rot = Number(st.tags.rotate) || 0;
if (!rot && Array.isArray(st.side_data_list)) { const sd = st.side_data_list.find(x => x && x.rotation !== undefined); if (sd) rot = Number(sd.rotation) || 0; }
if (!rot && st.side_data && st.side_data.rotation !== undefined) rot = Number(st.side_data.rotation) || 0;
let dw = Math.round(st.width * sar), dh = st.height;
if (Math.abs(rot) % 180 === 90) { const t = dw; dw = dh; dh = t; }
resolve({ w: dw, h: dh, storage_w: st.width, storage_h: st.height, rotation: rot, sar: st.sample_aspect_ratio || '1:1' });
} catch { resolve({ w: 0, h: 0, storage_w: 0, storage_h: 0, rotation: 0, sar: '1:1' }); }
});
});
}
function transcode(src, out, maxW, maxH, bitrateK) {
return new Promise((resolve) => {
/* (37·I3) 必须保宽高比：旧式 min(w,iw):min(h,ih) 在源比例与档位框不一致时把画面拉伸/压扁
   （如竖屏源被压成 854×480）。force_original_aspect_ratio=decrease 只缩不拉、按源比例落框。
   (38·J) 追加 setsar=1：把 SAR≠1 的源按显示比例烘焙成方形像素输出，否则 Web 播放器
   按存储宽高摆框会把变形宽银幕压扁；旋转由 ffmpeg 输入端 autorotate 默认处理
   （解码即按 displaymatrix 转正），输出不再带 rotation 元数据。 */
const vf = `scale=w='min(${maxW},iw)':h='min(${maxH},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`;
execFile('ffmpeg', ['-y', '-i', src, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', bitrateK + 'k', '-maxrate', Math.round(bitrateK * 1.3) + 'k', '-bufsize', Math.round(bitrateK * 2) + 'k', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out],
{ timeout: 600000, maxBuffer: 1024 * 1024}, (err) => {
if (err ||!fs.existsSync(out) || fs.statSync(out).size === 0) { try { fs.unlinkSync(out);} catch {} resolve(false);}
else resolve(true);
});
});
}
const UPLOAD_ROOT = path.join(__dirname, '../../uploads');
async function processOne(srcUrl) {
const row = renditionFor(srcUrl);
if (!row) return;
const rel = srcUrl.replace(/^\/uploads\//, '');
const srcPath = path.join(UPLOAD_ROOT, rel);
if (ffmpegOk === false) {
db.prepare("UPDATE video_renditions SET status='skipped', error='服务器未安装 ffmpeg，已原样直存', done_at=? WHERE src_url=?").run(Date.now(), srcUrl);
return;
}
if (!fs.existsSync(srcPath)) {
db.prepare("UPDATE video_renditions SET status='failed', error='源文件不存在', done_at=? WHERE src_url=?").run(Date.now(), srcUrl);
return;
}
if (!compressOn32()) {
const dimsOff = await probeDims(srcPath);
await extractPoster(srcUrl, row.user_id, dimsOff); // (38·AA2) 不压缩也抽封面帧
db.prepare("UPDATE video_renditions SET status='skipped', error='管理员已关闭视频上传压缩，已原样直存', url_1080=?, width=?, height=?, done_at=? WHERE src_url=?").run(srcUrl, dimsOff.w, dimsOff.h, Date.now(), srcUrl);
return;
}
db.prepare("UPDATE video_renditions SET status='working' WHERE src_url=?").run(srcUrl);
try {
const dims = await probeDims(srcPath);
/* (33·B) 小文件跳过压缩：体积 <1.5MB 且源本身 ≤480p 时，全档转码无收益——跳过转码、原文件即各档内容并标注。
   注意边界：>480p 的小文件仍走正常管线生成真实 480 档（播放端自适应选档依赖 url_480 存在，(32) 基线契约）。 */
try {
const st0 = fs.statSync(srcPath);
if (st0.size < 1.5 * 1024 * 1024 && dims.h > 0 && dims.h <= 480 && /\.(mp4|webm)$/i.test(srcUrl)) {
await extractPoster(srcUrl, row.user_id, dims); // (38·AA2) 小文件跳过转码也抽封面帧
db.prepare("UPDATE video_renditions SET url_1080=?, url_720=?, url_480=?, width=?, height=?, status='done', note='文件较小，已跳过压缩', done_at=? WHERE src_url=?").run(srcUrl, srcUrl, srcUrl, dims.w, dims.h, Date.now(), srcUrl);
return;
}
} catch {}
const base = srcPath.replace(/\.[^.]+$/, '');
const urlOf = (p) => '/uploads/' + path.relative(UPLOAD_ROOT, p).split(path.sep).join('/');
let url720 = '', url480 = '';
/* (32) 1080p 封顶档（全等级）：源超 1080p 压到 1080p（4500k），以内原文件即 1080 档
   (33·B) 预设改档：eco 顶档只到 720；orig 顶档恒为原文件（不下压） */
const preset = PRESETS33.includes(row.preset) ? row.preset : 'balanced';
let url1080 = srcUrl;
if (preset === 'eco') {
const out = base + '-720.mp4';
if (await transcode(srcPath, out, 1280, 720, 1800)) { url720 = urlOf(out); url1080 = url720; }
} else {
if (preset !== 'orig' && (dims.w > 1920 || dims.h > 1080)) {
const out = base + '-1080.mp4';
if (await transcode(srcPath, out, 1920, 1080, 4500)) url1080 = urlOf(out);
}
if (row.tier === 'orig') url720 = srcUrl; // 白名单原画：高档就是原文件本身
else if (row.tier === 'svip' || row.tier === 'vip' || preset === 'orig') {
const out = base + '-720.mp4';
if (await transcode(srcPath, out, 1280, 720, (row.tier === 'svip' || preset === 'orig') ? 2600 : 1300)) url720 = urlOf(out);
}
}
{ const out = base + '-480.mp4'; if (await transcode(srcPath, out, 854, 480, 800)) url480 = urlOf(out);} // (38·P3) 流畅档码率目标 800kbps（700–900 区间）
for (const u of [url720, url480, url1080]) {
if (u && u!== srcUrl) {
try { const st = fs.statSync(path.join(UPLOAD_ROOT, u.replace(/^\/uploads\//, ''))); db.prepare('INSERT INTO upload_ledger (user_id, url, size, created_at) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM upload_ledger WHERE user_id=? AND url=?)').run(row.user_id, u, st.size, Date.now(), row.user_id, u);} catch {}
}
}
db.prepare('UPDATE video_renditions SET url_720=?, url_480=?, url_1080=?, width=?, height=?, status=?, done_at=? WHERE src_url=?')
.run(url720, url480, url1080, dims.w, dims.h, (url720 || url480)? 'done': 'failed', Date.now(), srcUrl);
await extractPoster(srcUrl, row.user_id, dims); // (38·AA2) 转码完成顺带抽封面帧（失败不影响转码结果）
} catch (e) {
db.prepare("UPDATE video_renditions SET status='failed', error=?, done_at=? WHERE src_url=?").run(String(e.message || e).slice(0, 200), Date.now(), srcUrl);
}
}
function pump() {
if (working) return;
const next = queue.shift();
if (!next) return;
working = true;
processOne(next).catch(() => {}).finally(() => { working = false; pump();});
}
/* 启动时把上次未完成的任务重新入队 */
try { db.prepare("SELECT src_url FROM video_renditions WHERE status IN ('pending','working')").all().forEach(r => { if (!queue.includes(r.src_url)) queue.push(r.src_url);}); pump();} catch {}

module.exports = { enqueue, renditionFor, hasFfmpeg, publisherTier, origWhitelist, compressOn32, PRESETS33, extractPoster, posterFor, posterPathFor };
