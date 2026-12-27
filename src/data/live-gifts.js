/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 直播礼物库：整 500 个互不相同的礼物（10 大类 × 10 款式 × 5 版本），程序化组合保证唯一。
// 价格单位为「点券」：默认 ¥1 = 10 点券（points_rate 后台可调），小心心 10 点券起，豪华款到 30 万点券。
// tier 1–5 按价格分档；effect 0 无特效 / 1 小动画 / 2 飘屏 / 3 全屏特效（前端按等级播动画，不依赖外部图片素材）。
const CATS = [
  { key: 'love', name: '爱心小物', icon: '❤️', bases: ['小心心', '大爱心', '爱心气球', '爱心巧克力', '爱心抱枕', '爱心钥匙扣', '爱心手链', '爱心玫瑰', '爱心皇冠', '永恒之心'], subs: ['', '·闪耀', '·梦幻', '·典藏', '·传说'] },
  { key: 'flower', name: '鲜花花束', icon: '💐', bases: ['红玫瑰', '郁金香', '向日葵', '百合花', '薰衣草', '满天星', '樱花束', '牡丹', '蝴蝶兰', '永生花盒'] },
  { key: 'food', name: '美食甜品', icon: '🍰', bases: ['珍珠奶茶', '草莓蛋糕', '冰淇淋', '巧克力盒', '棒棒糖', '草莓塔', '马卡龙', '甜甜圈', '豪华大餐', '满汉全席'] },
  { key: 'pet', name: '萌宠伙伴', icon: '🐱', bases: ['小奶猫', '小奶狗', '垂耳兔', '滚滚熊猫', '小仓鼠', '柯基', '布偶猫', '柴犬', '小企鹅', '独角兽'] },
  { key: 'car', name: '豪华座驾', icon: '🏎', bases: ['幻影', '星辰', '烈焰', '极光', '苍穹', '雷霆', '月影', '鎏金', '曜石', '流云'], subs: ['·小摩托', '·跑车', '·敞篷超跑', '·限量超跑', '·至尊座驾'] },
  { key: 'jewel', name: '珠宝奢华', icon: '💎', bases: ['水晶', '蓝宝石', '红宝石', '祖母绿', '粉钻', '皇冠', '钻戒', '珍珠项链', '金条', '钻石王冠'] },
  { key: 'castle', name: '城堡庄园', icon: '🏰', bases: ['梦幻小屋', '海边别墅', '玫瑰庄园', '星空城堡', '云端宫殿', '水晶城堡', '童话城堡', '皇家宫殿', '天空之城', '永恒王国'] },
  { key: 'star', name: '星空宇宙', icon: '🚀', bases: ['小星星', '月亮船', '流星雨', '银河', '小行星', '宇宙飞船', '星际火箭', '时空之门', '星球城堡', '宇宙之心'] },
  { key: 'fest', name: '节日限定', icon: '🎉', bases: ['小鞭炮', '红灯笼', '圣诞树', '南瓜灯', '月饼礼盒', '烟花秀', '龙舟', '福袋', '年夜饭', '跨年钟声'] },
  { key: 'royal', name: '豪华定制', icon: '👑', bases: ['至尊皇冠', '帝王权杖', '凤凰羽衣', '龙袍', '传国玉玺', '夜明珠', '和氏璧', '九龙宝剑', '凤冠霞帔', '江山社稷图'] },
];
const DEFAULT_SUBS = ['·初见', '·心动', '·闪耀', '·典藏', '·传说'];
// 价格梯度：50 档等比递增，10 → 约 31 万点券（四舍五入到 2 位有效数字，看起来像正经定价）
const LADDER = Array.from({ length: 50 }, (_, j) => {
  const raw = 10 * Math.pow(1.235, j);
  const mag = Math.pow(10, Math.max(0, Math.floor(Math.log10(raw)) - 1));
  return Math.round(raw / mag) * mag;
});
function tierOf(points) { return points >= 30000 ? 5 : points >= 5000 ? 4 : points >= 1000 ? 3 : points >= 100 ? 2 : 1; }
function effectOf(points) { return points >= 30000 ? 3 : points >= 1000 ? 2 : points >= 50 ? 1 : 0; }

const gifts = [];
for (const cat of CATS) {
  const subs = cat.subs || DEFAULT_SUBS;
  let i = 0;
  for (const base of cat.bases) {
    for (const sub of subs) {
      const points = LADDER[i];
      gifts.push({
        id: cat.key + '-' + i,
        name: base + sub,
        category: cat.key, categoryName: cat.name,
        icon: cat.icon,
        points,
        tier: tierOf(points),
        effect: effectOf(points),
      });
      i++;
    }
  }
}
const byId = new Map(gifts.map(g => [g.id, g]));
module.exports = { gifts, byId, CATS: CATS.map(c => ({ key: c.key, name: c.name, icon: c.icon })) };
