/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
'use strict';
/* 统一返奖率护栏（付费玩法）：上限 85% 防配置过松被套利印钞，
 * 下限 30% 防付费期望过低（如转盘付费 ¥100 现金期望 ¥1.08 = 1.08%）劝退。
 * 口径：税前期望返奖 / 售价（单注/单次）。后台保存配置时回算，超界拒绝保存
 * 并明确报错（不静默钳制、不先落库后警告）；关停状态（enabled=0 / 付费关闭）
 * 的配置允许保存以便止血，再次启用时重新校验。免费玩法（售价 0 且有每日
 * 次数上限，如每日祝福抽奖/转盘免费次数）不套此护栏，靠次数上限防刷。 */
const RTP_MIN = 0.30;
const RTP_MAX = 0.85;
const pct = r => (r == null || !Number.isFinite(Number(r))) ? '无法回算' : (Number(r) * 100).toFixed(2) + '%';
function rtpError(label, rate) {
  const e = new Error('返奖率护栏拒绝保存：' + label + ' 回算返奖率 ' + pct(rate) +
    '，须在 30%–85% 之间（上限 85% 防套利、下限 30% 防付费期望过低）。' +
    '请调整售价/奖金/权重/赔率后再保存，本次配置未生效。');
  e.status = 400; e.code = 'RTP_OUT_OF_RANGE'; e.code2 = 'RTP_OUT_OF_RANGE';
  e.return_rate = (rate == null || !Number.isFinite(Number(rate))) ? null : Number(rate);
  e.return_rate_min = RTP_MIN; e.return_rate_max = RTP_MAX;
  return e;
}
/* 回算值在 [30%,85%] 内返回该值，超界/无法回算抛 400（调用方须在落库前调用） */
function assertReturnRate(label, rate) {
  const r = Number(rate);
  if (rate == null || !Number.isFinite(r) || r < RTP_MIN - 1e-12 || r > RTP_MAX + 1e-12) throw rtpError(label, rate);
  return r;
}
const inRange = rate => rate != null && Number.isFinite(Number(rate)) &&
  Number(rate) >= RTP_MIN - 1e-12 && Number(rate) <= RTP_MAX + 1e-12;
/* 存量配置运行时钳制（竞猜等按目标返奖率归一的玩法）：旧值超界也不按超界运行 */
const clampRate = rate => {
  const r = Number(rate);
  return Number.isFinite(r) ? Math.min(RTP_MAX, Math.max(RTP_MIN, r)) : 0.65;
};
/* 权重档位（刮刮乐/即开）：Σ(奖金×权重)/Σ权重/售价；无有效权重或售价<=0 返回 null */
function tierReturn(tiers, priceCents) {
  const list = (Array.isArray(tiers) ? tiers : []).filter(t => t && Number(t.weight) > 0);
  const total = list.reduce((a, t) => a + Number(t.weight), 0);
  if (!total || !(Number(priceCents) > 0)) return null;
  return list.reduce((a, t) => a + Number(t.weight) * Math.max(0, Number(t.prize_cents) || 0), 0) / total / Number(priceCents);
}
module.exports = { RTP_MIN, RTP_MAX, pct, assertReturnRate, inRange, clampRate, tierReturn, rtpError };
