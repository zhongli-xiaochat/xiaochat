/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// v1.23.49 解码补强：格式探测 / 转码降级 / 字幕提取 / 音轨选择
// 硬件解码由设备 WebView/浏览器决定（前端 mediaCapabilities 探测 powerEfficient），
// 服务端不假装硬件解码；特殊编码走 ffmpeg 转 H.264+AAC / MP3，无 ffmpeg 如实 503。
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { auth } = require('../middleware/auth');
const { resolveUploadPath, normalizeUploadUrl, UPLOAD_ROOT } = require('../utils/file');

const router = express.Router();
router.use('/decode1282', auth); // 只拦本模块，勿误伤公开版本接口

const VIDEO_EXT = new Set(['mp4','m4v','mov','webm','mkv','avi','wmv','flv','rm','rmvb','ts','m2ts','mts','3gp','3gpp','mpg','mpeg','ogv','f4v','vob','asf','divx','m2v','mxf']);
const AUDIO_EXT = new Set(['mp3','m4a','aac','ogg','oga','opus','flac','wav','wma','ape','aiff','aif','alac','amr','awb','mid','midi','mka','dsf','dff','wv','tta','mp2','ac3','dts','eac3']);
const WEB_VIDEO = new Set(['h264','vp8','vp9','av1']); // hevc 视设备而定，前端 canPlayType 决定
const WEB_AUDIO = new Set(['aac','mp3','opus','vorbis','flac','pcm_s16le','pcm_s24le','alac']);
const BLOCKED = /(^|\/)(flash|private|face|face-photos|quarantine)(\/|$)/i;

let ffmpegOk = null, ffprobeOk = null;
execFile('ffmpeg', ['-version'], e => { ffmpegOk = !e; });
execFile('ffprobe', ['-version'], e => { ffprobeOk = !e; });

function extOf(url) { const m = String(url || '').split('?')[0].toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
function kindOf(url) { const e = extOf(url); return VIDEO_EXT.has(e) ? 'video' : AUDIO_EXT.has(e) ? 'audio' : ''; }
function safeFile(url) {
  const norm = normalizeUploadUrl(String(url || ''));
  if (!norm || BLOCKED.test(norm)) return null;
  const file = resolveUploadPath(norm);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return { norm, file };
}
function probeFile(file) {
  return new Promise(resolve => {
    if (ffprobeOk === false) return resolve(null);
    execFile('ffprobe', ['-v','error','-show_entries','stream=index,codec_type,codec_name,width,height,channels,sample_rate:stream_tags=language,title:format=format_name,duration,bit_rate','-of','json',file],
      { timeout: 20000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve(null);
        try { resolve(JSON.parse(String(stdout || '{}'))); } catch { resolve(null); }
      });
  });
}
function classify(url, probe) {
  const kind = kindOf(url);
  const streams = (probe && probe.streams) || [];
  const v = streams.filter(s => s.codec_type === 'video');
  const a = streams.filter(s => s.codec_type === 'audio');
  const sub = streams.filter(s => s.codec_type === 'subtitle');
  const reasons = [];
  let need = false;
  if (!kind) reasons.push('未知扩展名，需探测后决定');
  if (kind === 'video') {
    if (!['mp4','m4v','webm','mov'].includes(extOf(url))) { need = true; reasons.push('容器 ' + extOf(url).toUpperCase() + ' 浏览器通常不能直播'); }
    if (v.length && !WEB_VIDEO.has(v[0].codec_name) && v[0].codec_name !== 'hevc') { need = true; reasons.push('视频编码 ' + v[0].codec_name + ' 需转 H.264'); }
    if (v.length && v[0].codec_name === 'hevc') reasons.push('HEVC/H.265 是否硬解由设备决定，不支持时自动转码');
    if (a.length && !WEB_AUDIO.has(a[0].codec_name)) { need = true; reasons.push('音频编码 ' + a[0].codec_name + ' 需转 AAC'); }
  }
  if (kind === 'audio') {
    if (!['mp3','m4a','aac','ogg','opus','flac','wav'].includes(extOf(url))) { need = true; reasons.push('音频格式 ' + extOf(url).toUpperCase() + ' 需转 MP3'); }
    if (a.length && !WEB_AUDIO.has(a[0].codec_name)) { need = true; reasons.push('音频编码 ' + a[0].codec_name + ' 需转码'); }
  }
  return {
    kind, ext: extOf(url), need_transcode: need, reasons,
    duration: probe && probe.format ? Number(probe.format.duration) || 0 : 0,
    format: probe && probe.format ? probe.format.format_name || '' : '',
    video_tracks: v.map(s => ({ index: s.index, codec: s.codec_name, width: s.width || 0, height: s.height || 0 })),
    audio_tracks: a.map((s, i) => ({ index: s.index, order: i, codec: s.codec_name, channels: s.channels || 0, sample_rate: Number(s.sample_rate) || 0, language: (s.tags && s.tags.language) || '', title: (s.tags && s.tags.title) || '' })),
    subtitle_tracks: sub.map((s, i) => ({ index: s.index, order: i, codec: s.codec_name, language: (s.tags && s.tags.language) || '', title: (s.tags && s.tags.title) || '' })),
  };
}

router.get('/decode1282/capabilities', (req, res) => {
  res.json({ ok: true, ffmpeg: ffmpegOk, ffprobe: ffprobeOk,
    video_ext: [...VIDEO_EXT], audio_ext: [...AUDIO_EXT],
    note: '硬件解码由设备决定，前端用 mediaCapabilities 探测；不支持的编码服务端转码降级，无 ffmpeg 时如实提示不假装能播。' });
});

router.post('/decode1282/probe', async (req, res) => {
  const s = safeFile(req.body && req.body.url);
  if (!s) return res.status(400).json({ ok: false, msg: '只能探测站内上传的音视频文件' });
  const probe = await probeFile(s.file);
  res.json({ ok: true, url: s.norm, probed: !!probe, ffmpeg: ffmpegOk, ...classify(s.norm, probe) });
});

// 转码队列：2 核 2G 只跑 1 个，缓存命中直接回
const jobs = new Map(); const queue = []; let working = false;
function outPathFor(file, kind, audioOrder) {
  const h = crypto.createHash('sha256').update(file + '|' + fs.statSync(file).size + '|' + audioOrder).digest('hex').slice(0, 16);
  const dir = path.join(UPLOAD_ROOT, 'decode1282'); fs.mkdirSync(dir, { recursive: true });
  const name = h + (kind === 'audio' ? '.mp3' : '.mp4');
  return { file: path.join(dir, name), url: '/uploads/decode1282/' + name };
}
function runJob(job) {
  return new Promise(resolve => {
    const args = job.kind === 'audio'
      ? ['-y','-i',job.src,'-vn','-map','0:a:' + job.audioOrder,'-c:a','libmp3lame','-b:a','192k',job.out]
      : ['-y','-i',job.src,'-map','0:v:0','-map','0:a:' + job.audioOrder + '?',
         '-vf',"scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
         '-c:v','libx264','-preset','veryfast','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','160k','-movflags','+faststart',job.out];
    execFile('ffmpeg', args, { timeout: 900000, maxBuffer: 1024 * 1024 }, err => {
      if (err || !fs.existsSync(job.out) || !fs.statSync(job.out).size) {
        try { fs.unlinkSync(job.out); } catch {}
        job.status = 'failed'; job.msg = '转码失败：这个编码服务器也解不了，已如实保留原文件可下载';
      } else { job.status = 'done'; job.msg = '已转成通用格式'; }
      resolve();
    });
  });
}
async function pump() {
  if (working) return; working = true;
  while (queue.length) { const j = queue.shift(); j.status = 'working'; await runJob(j); }
  working = false;
}
router.post('/decode1282/transcode', async (req, res) => {
  const s = safeFile(req.body && req.body.url);
  if (!s) return res.status(400).json({ ok: false, msg: '只能转码站内上传的音视频文件' });
  const kind = kindOf(s.norm);
  if (!kind) return res.status(400).json({ ok: false, msg: '不是可识别的音视频格式' });
  if (ffmpegOk === false) return res.status(503).json({ ok: false, msg: '服务器未安装 ffmpeg，这个格式暂时转不了，可下载原文件用本地播放器打开' });
  const audioOrder = Math.max(0, Math.min(15, Number(req.body.audio_order) || 0));
  const out = outPathFor(s.file, kind, audioOrder);
  if (fs.existsSync(out.file) && fs.statSync(out.file).size > 0)
    return res.json({ ok: true, status: 'done', url: out.url, cached: true, msg: '已是通用格式' });
  const key = out.url;
  let job = jobs.get(key);
  if (!job || job.status === 'failed') {
    job = { src: s.file, out: out.file, url: out.url, kind, audioOrder, status: 'pending', msg: '排队转码中' };
    jobs.set(key, job); queue.push(job); pump();
  }
  res.json({ ok: true, status: job.status, url: job.url, msg: job.msg });
});
router.get('/decode1282/status', (req, res) => {
  const url = String(req.query.url || '');
  if (!url.startsWith('/uploads/decode1282/')) return res.status(400).json({ ok: false, msg: '参数不对' });
  const file = resolveUploadPath(url);
  if (file && fs.existsSync(file) && fs.statSync(file).size > 0) return res.json({ ok: true, status: 'done', url });
  const job = jobs.get(url);
  if (!job) return res.json({ ok: true, status: 'unknown', url, msg: '还没有转码任务' });
  res.json({ ok: true, status: job.status, url, msg: job.msg });
});

// 字幕提取为 WebVTT（文本字幕轨；图形字幕 PGS/VobSub 转不了，如实 422）
router.post('/decode1282/subtitle', async (req, res) => {
  const s = safeFile(req.body && req.body.url);
  if (!s) return res.status(400).json({ ok: false, msg: '只能提取站内视频字幕' });
  if (ffmpegOk === false) return res.status(503).json({ ok: false, msg: '服务器未安装 ffmpeg，字幕提取不了' });
  const order = Math.max(0, Math.min(15, Number(req.body.order) || 0));
  const probe = await probeFile(s.file);
  const subs = ((probe && probe.streams) || []).filter(x => x.codec_type === 'subtitle');
  if (!subs[order]) return res.status(404).json({ ok: false, msg: '这个视频没有该字幕轨' });
  if (['hdmv_pgs_subtitle','dvd_subtitle','dvb_subtitle'].includes(subs[order].codec_name))
    return res.status(422).json({ ok: false, msg: '这是图形字幕（' + subs[order].codec_name + '），转不成文字字幕，不假装支持' });
  const h = crypto.createHash('sha256').update(s.file + '|sub|' + order).digest('hex').slice(0, 16);
  const dir = path.join(UPLOAD_ROOT, 'decode1282'); fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, h + '.vtt'), url = '/uploads/decode1282/' + h + '.vtt';
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return res.json({ ok: true, url, cached: true });
  execFile('ffmpeg', ['-y','-i',s.file,'-map','0:s:' + order,'-c:s','webvtt',out], { timeout: 120000 }, err => {
    if (err || !fs.existsSync(out) || !fs.statSync(out).size) { try { fs.unlinkSync(out); } catch {} return res.status(422).json({ ok: false, msg: '字幕提取失败' }); }
    res.json({ ok: true, url });
  });
});

module.exports = { router, classify, kindOf, VIDEO_EXT, AUDIO_EXT };
