/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 象棋 AI 计算线程：主进程 chess.js 的 worker 池（2 个）派发任务，
 * 搜索不再阻塞事件循环（旧版同步 findHumanMove 在主进程跑 1.5-3.6s，
 * 多局串行互相堵、连自己落子的请求都排队）。
 * 协议：{ id, kind: 'human'|'best', fen, level, opts } -> { id, ok, best } / { id, ok:false, error }
 * best 为纯数据（move/candidates 均为普通对象），可 structured-clone 回主进程。 */
const { parentPort } = require('worker_threads');
const E = require('./chess-engine');

parentPort.on('message', msg => {
  const { id, kind, fen, level, opts } = msg || {};
  try {
    const st = E.parseFen(String(fen || E.START_FEN));
    const best = kind === 'best'
      ? E.findBestMove(st, level, opts || {})
      : E.findHumanMove(st, level, opts || {});
    parentPort.postMessage({ id, ok: true, best: best || null });
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String((e && e.message) || e) });
  }
});
