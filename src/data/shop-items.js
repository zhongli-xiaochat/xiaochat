/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 商城虚拟商品库：500 个互不相同的商品（10 大类 × 50 个），程序化组合保证唯一
// effect: frame/title/badge/car/entrance = 可装备展示；growth = 成长加速包（购买即生效）；
// bubble = 气泡皮肤（装备后改气泡色）；rename = 改名卡（背包里使用）；collect = 收藏展示
const CATS = [
  { key: 'car', name: '豪华座驾', icon: '🏎', effect: 'car', bases: ['幻影', '星辰', '烈焰', '极光', '苍穹', '雷霆', '月影', '鎏金', '曜石', '流云'], subs: ['GT 跑车', '敞篷超跑', '限量版超跑', '电动旗舰', '赛道版'], desc: '装备后展示在个人主页，入场自带座驾光效' },
  { key: 'badge', name: '荣誉勋章', icon: '🏅', effect: 'badge', bases: ['星耀', '王者', '传奇', '守护', '先锋', '荣耀', '至尊', '不朽', '晨曦', '破晓'], subs: ['勋章·壹', '勋章·贰', '勋章·叁', '勋章·肆', '勋章·伍'], desc: '装备后挂在昵称旁，彰显荣誉身份' },
  { key: 'frame', name: '头像框', icon: '🖼', effect: 'frame', bases: ['蔷薇', '星河', '霓虹', '冰晶', '烈焰', '樱花', '鎏金', '极光', '猫耳', '皇冠'], subs: ['头像框·流光', '头像框·幻彩', '头像框·典藏', '头像框·限定', '头像框·传说'], desc: '装备后头像外圈点亮专属光环' },
  { key: 'bubble', name: '聊天气泡', icon: '💬', effect: 'bubble', bases: ['蜜桃', '薄荷', '星空', '奶油', '葡萄', '海洋', '落日', '樱花', '柠檬', '曜夜'], subs: ['气泡皮肤·柔光', '气泡皮肤·果冻', '气泡皮肤·幻彩', '气泡皮肤·典藏', '气泡皮肤·传说'], colors: ['#ffd9e8', '#c8f4de', '#cfd8ff', '#fff1c9', '#e6ccff', '#bfe8ff', '#ffc9a3', '#ffd3e4', '#fdf3a7', '#3a3f58'], desc: '装备后聊天里你的气泡换成这个颜色' },
  { key: 'title', name: '专属称号', icon: '👑', effect: 'title', bases: ['江湖', '星辰', '月下', '云端', '深海', '荒漠', '极光', '鎏金', '不朽', '传说'], subs: ['行者', '领主', '诗人', '猎手', '守护者'], desc: '装备后称号展示在主页昵称下方' },
  { key: 'entrance', name: '入场特效', icon: '✨', effect: 'entrance', bases: ['星尘', '花瓣', '流光', '极光', '焰火', '雪落', '霓虹', '鎏金', '幻蝶', '雷霆'], subs: ['入场特效·初现', '入场特效·绽放', '入场特效·华丽', '入场特效·典藏', '入场特效·传说'], desc: '装备后进入聊天时昵称带入场光效标识' },
  { key: 'growth', name: '成长加速包', icon: '🚀', effect: 'growth', bases: ['青铜', '白银', '黄金', '铂金', '钻石', '星耀', '王者', '传奇', '至尊', '永恒'], subs: ['加速包·小', '加速包·中', '加速包·大', '加速包·豪华', '加速包·至尊'], points: [30, 60, 90, 150, 300], desc: '购买立即增加成长值，等级蹭蹭涨' },
  { key: 'rename', name: '改名道具', icon: '🎫', effect: 'rename', bases: ['随心', '闪耀', '典藏', '限定', '传说', '星河', '月影', '鎏金', '极光', '幻彩'], subs: ['改名卡·普通', '改名卡·闪耀', '改名卡·典藏', '改名卡·限定', '改名卡·传说'], desc: '在背包中使用，可修改一次小聊号' },
  { key: 'sticker', name: '表情专辑', icon: '🧸', effect: 'collect', bases: ['萌猫', '柴犬', '企鹅', '熊猫', '兔子', '恐龙', '独角兽', '仓鼠', '柯基', '布偶'], subs: ['表情专辑·上', '表情专辑·下', '表情专辑·典藏', '表情专辑·夏日', '表情专辑·冬日'], desc: '收藏向表情专辑，展示在主页藏品柜' },
  { key: 'cover', name: '空间装扮', icon: '🌌', effect: 'collect', bases: ['星河', '极光', '樱花', '深海', '落日', '雪山', '霓虹', '田园', '云端', '幻夜'], subs: ['主页装扮·清新', '主页装扮·梦幻', '主页装扮·典藏', '主页装扮·限定', '主页装扮·传说'], desc: '收藏向主页装扮，展示在主页藏品柜' },
];
const RARITY = [
  { name: '普通', mult: 1 }, { name: '稀有', mult: 2 }, { name: '史诗', mult: 4 },
  { name: '传说', mult: 8 }, { name: '典藏', mult: 15 },
];
const items = [];
for (const cat of CATS) {
  let i = 0;
  for (const base of cat.bases) {
    for (const sub of cat.subs) {
      const rarity = RARITY[i % RARITY.length];
      const item = {
        id: cat.key + '-' + i,
        name: base + '·' + sub,
        category: cat.key, categoryName: cat.name,
        icon: cat.icon, effect: cat.effect,
        rarity: rarity.name,
        price_cents: Math.round((cat.effect === 'growth' ? 300 : 500) * rarity.mult * (1 + (i % 5) * 0.2)) * 5, // 全场价格 ×5（老大定价）
        desc: cat.desc,
      };
      if (cat.effect === 'growth') item.growth_points = cat.points[i % cat.points.length] * (1 + Math.floor(i / cat.points.length));
      if (cat.effect === 'bubble') item.color = cat.colors[cat.bases.indexOf(base)];
      items.push(item);
      i++;
    }
  }
}
module.exports = items;
