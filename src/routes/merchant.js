/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 商家平台（E）：平台自营大菜品目录 + 商家中心 + 下单/派送/确认收货/评价/退款全闭环 + 20 个商家玩法。
// 资金口径：付款走 wallet.debit(type 'food')，平台自营店货款由 platform_ledger 镜像记入食品专项账户；
// 商家店货款走 wallet.credit(type 'food_income') 进商家本人钱包（账本可查），不重复记平台账。
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const wallet = require('./wallet');
const { safeArr } = require('../utils/safeparse1298'); /* fix1299 脏JSON不500 */
const router = express.Router();
router.use(auth);
/* 菜品/套餐/秒杀单价上限 ¥1000（与装扮定价上限同口径；平台目录菜最高 ¥98）。
   天价菜 + 自买/拼团返利是造币放大器，写入与下单两处都拦（存量天价菜下单即拒）。 */
const MAX_DISH_PRICE_CENTS = 100000;

/* ---------------- 平台自营店铺 ---------------- */
const PLATFORM_SHOPS = [
  ['p0', '老街牛肉面', '外卖'], ['p1', '蜜雪小饮', '外卖'], ['p2', '川香小馆', '外卖'],
  ['p3', '日式便当屋', '团购'], ['p4', '窑烤披萨', '团购'], ['p5', '鲜果切切乐', '外卖'],
  ['p6', '粤式早茶楼', '外卖'], ['p7', '湘味小炒', '外卖'], ['p8', '江南面馆', '外卖'],
  ['p9', '西域烧烤', '外卖'], ['p10', '甜心甜品站', '外卖'], ['p11', '鲁味轩', '团购'],
  ['p12', '徽闽风味馆', '团购'], ['p13', '韩香馆', '外卖'], ['p14', '泰味小馆', '外卖'],
  ['p15', '蜀香火锅', '团购'],
];
const PLAT_PARAMS = { min_order_cents: 0, packing_fee_cents: 100, delivery_fee_cents: 0, newbie_off_cents: 300,
  full_reduce: [{ min_cents: 3000, off_cents: 500 }, { min_cents: 6000, off_cents: 1200 }], notice: '平台自营 · 品质保障', open_hours: '' };
function platShop(key) { const s = PLATFORM_SHOPS.find(x => x[0] === key); return s ? { key: s[0], name: s[1], kind: s[2], owner_id: 0, platform: true, ...PLAT_PARAMS } : null; }
function merchantShop(key) {
  if (!key.startsWith('m')) return null;
  const s = db.prepare("SELECT * FROM food_shops WHERE id=? AND status='approved'").get(Number(key.slice(1)));
  if (!s) return null;
  let fr = []; try { fr = JSON.parse(s.full_reduce || '[]'); } catch {}
  const owner = db.prepare('SELECT official FROM users WHERE id=?').get(s.owner_id);
  return { key, name: s.name, kind: s.kind, owner_id: s.owner_id, platform: false,
    category: s.category || '', location: s.location || '', cover: s.cover || '',
    verified: !!s.verified, verify_expires: s.verify_expires || 0, deposit_cents: s.deposit_cents || 0,
    official: !!(owner && owner.official),
    min_order_cents: s.min_order_cents || 0, packing_fee_cents: s.packing_fee_cents || 0,
    delivery_fee_cents: s.delivery_fee_cents || 0, newbie_off_cents: s.newbie_off_cents || 0,
    full_reduce: fr, notice: s.notice || '', open_hours: s.open_hours || '' };
}
function shopOf(key) { return key.startsWith('p') ? platShop(key) : merchantShop(key); }
function isOpen(shop) {
  if (!shop.open_hours) return true;
  const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(shop.open_hours.trim());
  if (!m) return true;
  const now = new Date(); const cur = now.getHours() * 60 + now.getMinutes();
  const a = Number(m[1]) * 60 + Number(m[2]), b = Number(m[3]) * 60 + Number(m[4]);
  return a <= b ? (cur >= a && cur < b) : (cur >= a || cur < b);
}
function shopStats(key) {
  const r = db.prepare('SELECT COALESCE(SUM(total_cents),0) amt, COUNT(*) cnt FROM meal_orders WHERE shop_key=? AND status IN (\'done\',\'arrived\',\'delivering\')').get(key);
  const f = db.prepare('SELECT COUNT(*) c FROM shop_follows WHERE shop_key=?').get(key).c;
  return { sales: r.cnt, turnover_cents: r.amt, followers: f };
}

/* ---------------- 菜品大目录种子（≥1500 道真实菜名） ---------------- */
function hashN(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
function seedCatalog() {
  if (db.prepare('SELECT COUNT(*) c FROM dish_catalog').get().c > 0) return;
  const rows = [];
  const add = (shop, name, cuisine, category, price, kind, sig) => rows.push([shop, name, cuisine, category, price, kind || '外卖', sig ? 1 : 0]);
  // —— 名菜精选（真实名菜，含原 6 家老店的经典菜单，价格与旧版一致保连续性） ——
  const FAMOUS = [
    ['p0', '招牌牛肉面', '面食', '面条', 1800, 1], ['p0', '卤蛋', '小吃', '卤味', 400], ['p0', '凉拌黄瓜', '小吃', '凉菜', 600],
    ['p1', '珍珠奶茶', '饮品', '奶茶', 900, 1], ['p1', '柠檬水', '饮品', '果茶', 500], ['p1', '冰淇淋', '甜品', '冰品', 300],
    ['p2', '麻婆豆腐饭', '川菜', '盖饭', 1600, 1], ['p2', '回锅肉饭', '川菜', '盖饭', 2200], ['p2', '酸辣粉', '川菜', '粉面', 1200],
    ['p3', '照烧鸡便当', '日料', '便当', 2600, 1], ['p3', '鳗鱼饭', '日料', '便当', 3800], ['p3', '味增汤', '日料', '汤品', 800],
    ['p4', '玛格丽特披萨', '西餐', '披萨', 4200, 1], ['p4', '薯条', '西餐', '小吃', 1200], ['p4', '可乐', '饮品', '汽水', 600],
    ['p5', '果切拼盘', '小吃', '果切', 1500, 1], ['p5', '现榨橙汁', '饮品', '果汁', 1300],
    ['p2', '水煮鱼', '川菜', '热菜', 5800, 1], ['p2', '宫保鸡丁', '川菜', '热菜', 3200, 1], ['p2', '鱼香肉丝', '川菜', '热菜', 2800],
    ['p2', '辣子鸡', '川菜', '热菜', 3600], ['p2', '毛血旺', '川菜', '热菜', 4200], ['p2', '夫妻肺片', '川菜', '凉菜', 2600],
    ['p2', '担担面', '川菜', '粉面', 1400], ['p2', '钟水饺', '川菜', '小吃', 1500], ['p2', '龙抄手', '川菜', '小吃', 1300],
    ['p2', '酸菜鱼', '川菜', '热菜', 4600], ['p2', '干锅肥肠', '川菜', '干锅', 3800], ['p2', '口水鸡', '川菜', '凉菜', 2400],
    ['p6', '白切鸡', '粤菜', '热菜', 4200, 1], ['p6', '清蒸鲈鱼', '粤菜', '热菜', 5600, 1], ['p6', '蜜汁叉烧', '粤菜', '烧腊', 3400],
    ['p6', '虾饺皇', '粤菜', '点心', 2200, 1], ['p6', '肠粉', '粤菜', '点心', 1400], ['p6', '凤爪', '粤菜', '点心', 1800],
    ['p6', '艇仔粥', '粤菜', '粥品', 1600], ['p6', '煲仔饭', '粤菜', '煲仔', 2800], ['p6', '老火靓汤', '粤菜', '汤品', 2400],
    ['p6', '烧鹅', '粤菜', '烧腊', 4800], ['p6', '白灼虾', '粤菜', '热菜', 4400], ['p6', '干炒牛河', '粤菜', '粉面', 2400],
    ['p7', '剁椒鱼头', '湘菜', '热菜', 4800, 1], ['p7', '毛氏红烧肉', '湘菜', '热菜', 3800, 1], ['p7', '辣椒炒肉', '湘菜', '热菜', 2600],
    ['p7', '小炒黄牛肉', '湘菜', '热菜', 3600], ['p7', '口味虾', '湘菜', '热菜', 5200], ['p7', '臭豆腐', '湘菜', '小吃', 1200],
    ['p7', '糖油粑粑', '湘菜', '小吃', 1000], ['p7', '腊味合蒸', '湘菜', '蒸菜', 3400], ['p7', '永州血鸭', '湘菜', '热菜', 4200],
    ['p8', '西湖醋鱼', '浙菜', '热菜', 5200, 1], ['p8', '东坡肉', '浙菜', '热菜', 3600, 1], ['p8', '龙井虾仁', '浙菜', '热菜', 5800],
    ['p8', '阳春面', '苏菜', '面条', 1200], ['p8', '大煮干丝', '苏菜', '热菜', 2400], ['p8', '松鼠桂鱼', '苏菜', '热菜', 6800, 1],
    ['p8', '蟹粉小笼', '苏菜', '点心', 2600], ['p8', '狮子头', '苏菜', '热菜', 3200], ['p8', '盐水鸭', '苏菜', '卤味', 3000],
    ['p11', '糖醋鲤鱼', '鲁菜', '热菜', 4600, 1], ['p11', '九转大肠', '鲁菜', '热菜', 4200], ['p11', '葱烧海参', '鲁菜', '热菜', 8800, 1],
    ['p11', '油焖大虾', '鲁菜', '热菜', 5200], ['p11', '德州扒鸡', '鲁菜', '卤味', 3600], ['p11', '煎饼卷大葱', '鲁菜', '小吃', 900],
    ['p12', '佛跳墙', '闽菜', '汤品', 9800, 1], ['p12', '荔枝肉', '闽菜', '热菜', 2800], ['p12', '沙茶面', '闽菜', '粉面', 1800],
    ['p12', '海蛎煎', '闽菜', '小吃', 1600], ['p12', '臭鳜鱼', '徽菜', '热菜', 4600, 1], ['p12', '毛豆腐', '徽菜', '热菜', 1800],
    ['p12', '火腿炖甲鱼', '徽菜', '汤品', 7800], ['p12', '腌笃鲜', '徽菜', '汤品', 3800],
    ['p9', '羊肉串', '烧烤', '烤串', 400, 1], ['p9', '烤羊腿', '烧烤', '烤肉', 6800], ['p9', '大盘鸡', '新疆菜', '热菜', 5600, 1],
    ['p9', '手抓饭', '新疆菜', '主食', 2600], ['p9', '烤包子', '新疆菜', '小吃', 800], ['p9', '馕坑肉', '新疆菜', '烤肉', 5800],
    ['p15', '牛油火锅锅底', '火锅', '锅底', 3800, 1], ['p15', '鸳鸯锅底', '火锅', '锅底', 4200], ['p15', '鲜切牛肉', '火锅', '涮品', 3600],
    ['p15', '毛肚', '火锅', '涮品', 3200], ['p15', '鸭肠', '火锅', '涮品', 2400], ['p15', '虾滑', '火锅', '涮品', 2800],
    ['p15', '黄喉', '火锅', '涮品', 2600], ['p15', '酥肉', '火锅', '小吃', 1800], ['p15', '红糖糍粑', '火锅', '小吃', 1200],
    ['p13', '石锅拌饭', '韩餐', '主食', 2400, 1], ['p13', '部队锅', '韩餐', '锅物', 4200], ['p13', '烤五花肉', '韩餐', '烤肉', 4600],
    ['p13', '泡菜汤', '韩餐', '汤品', 1800], ['p13', '炸鸡', '韩餐', '小吃', 2800], ['p13', '冷面', '韩餐', '粉面', 2000],
    ['p14', '冬阴功汤', '东南亚', '汤品', 3200, 1], ['p14', '海南鸡饭', '东南亚', '主食', 2600, 1], ['p14', '肉骨茶', '东南亚', '汤品', 3400],
    ['p14', '青木瓜沙拉', '东南亚', '凉菜', 1800], ['p14', '咖喱蟹', '东南亚', '热菜', 6800], ['p14', '芒果糯米饭', '东南亚', '甜品', 1600],
    ['p3', '三文鱼寿司', '日料', '寿司', 3600], ['p3', '豚骨拉面', '日料', '粉面', 2800, 1], ['p3', '天妇罗', '日料', '炸物', 3000],
    ['p3', '刺身拼盘', '日料', '刺身', 6800], ['p3', '章鱼小丸子', '日料', '小吃', 1500], ['p3', '日式咖喱饭', '日料', '盖饭', 2400],
    ['p4', '黑椒牛排', '西餐', '牛排', 6800, 1], ['p4', '意式肉酱面', '西餐', '意面', 3200], ['p4', '凯撒沙拉', '西餐', '沙拉', 2200],
    ['p4', '提拉米苏', '西餐', '甜品', 2400], ['p4', '奶油蘑菇汤', '西餐', '汤品', 1800], ['p4', '香煎三文鱼', '西餐', '热菜', 5600],
    ['p10', '杨枝甘露', '甜品', '糖水', 1500, 1], ['p10', '双皮奶', '甜品', '糖水', 1200], ['p10', '芒果班戟', '甜品', '西点', 1600],
    ['p10', '芋圆烧仙草', '甜品', '糖水', 1400], ['p10', '芝士蛋糕', '甜品', '西点', 1800], ['p10', '冰粉', '甜品', '糖水', 900],
    ['p0', '兰州拉面', '面食', '面条', 1500, 1], ['p0', '炸酱面', '面食', '面条', 1600], ['p0', '刀削面', '面食', '面条', 1500],
    ['p0', '热干面', '面食', '面条', 1200], ['p0', '重庆小面', '面食', '面条', 1300], ['p0', '油泼面', '面食', '面条', 1400],
    ['p0', '螺蛳粉', '面食', '粉面', 1600], ['p0', '桂林米粉', '面食', '粉面', 1400], ['p0', '过桥米线', '面食', '粉面', 2200],
    ['p0', '扬州炒饭', '面食', '炒饭', 1800], ['p0', '肉夹馍', '小吃', '面点', 1100], ['p0', '煎饼果子', '小吃', '面点', 1000],
    ['p0', '生煎包', '小吃', '面点', 1500], ['p0', '小笼包', '小吃', '面点', 1600], ['p0', '烤冷面', '小吃', '面点', 1100],
  ];
  FAMOUS.forEach(f => add(f[0], f[1], f[2], f[3], f[4], '外卖', f[5]));
  // —— 程序化组合：真实做法 × 真实食材（菜名均为真实存在的家常/宴席菜式命名法） ——
  const METHODS = [ // [做法, 菜系, 类别, 价系数]
    ['红烧', '苏菜', '热菜', 1.0], ['清蒸', '粤菜', '热菜', 1.15], ['干锅', '川菜', '干锅', 1.05],
    ['香辣', '川菜', '热菜', 1.0], ['蒜蓉', '粤菜', '热菜', 0.95], ['椒盐', '粤菜', '热菜', 0.95],
    ['孜然', '新疆菜', '热菜', 1.0], ['麻辣', '川菜', '热菜', 1.0], ['糖醋', '苏菜', '热菜', 1.0],
    ['鱼香', '川菜', '热菜', 0.95], ['水煮', '川菜', '热菜', 1.1], ['白灼', '粤菜', '热菜', 1.1],
    ['葱爆', '鲁菜', '热菜', 1.0], ['酱爆', '鲁菜', '热菜', 0.95], ['干煸', '川菜', '热菜', 0.95],
    ['盐焗', '粤菜', '热菜', 1.1], ['炭烤', '烧烤', '烤肉', 1.1], ['油焖', '鲁菜', '热菜', 1.05],
    ['香煎', '西餐', '热菜', 1.05], ['爆炒', '湘菜', '热菜', 0.95], ['凉拌', '小吃', '凉菜', 0.7],
    ['酸汤', '黔菜', '汤品', 1.0], ['黑椒', '西餐', '热菜', 1.05], ['蜜汁', '粤菜', '热菜', 1.0],
    ['脆皮', '粤菜', '热菜', 1.1], ['铁板', '西餐', '热菜', 1.1], ['砂锅', '苏菜', '煲仔', 1.0],
    ['香酥', '鲁菜', '热菜', 1.0], ['咖喱', '东南亚', '热菜', 1.05], ['泡椒', '川菜', '热菜', 0.95],
  ];
  const MAINS = [ // [食材, 基础价(分), 适配做法下标范围说明]
    ['排骨', 3200], ['五花肉', 2600], ['牛肉', 3800], ['牛腩', 3600], ['羊肉', 4200], ['鸡翅', 2800],
    ['鸡腿', 2400], ['整鸡', 4600], ['鸭', 3800], ['鲈鱼', 4800], ['草鱼', 3400], ['带鱼', 3200],
    ['大虾', 4600], ['基围虾', 4400], ['螃蟹', 6800], ['蛤蜊', 2400], ['鱿鱼', 3000], ['扇贝', 3600],
    ['生蚝', 3800], ['田鸡', 4200], ['鳝鱼', 4600], ['猪蹄', 3000], ['肥肠', 3200], ['腰花', 3400],
    ['毛肚', 3400], ['鸭血', 1600], ['豆腐', 1400], ['茄子', 1500], ['土豆', 1300], ['四季豆', 1500],
    ['莲藕', 1600], ['山药', 1800], ['玉米', 1200], ['冬瓜', 1200], ['苦瓜', 1400], ['白菜', 1100],
    ['娃娃菜', 1500], ['菠菜', 1200], ['生菜', 1100], ['西兰花', 1600], ['花菜', 1400], ['青椒', 1200],
    ['洋葱', 1100], ['木耳', 1500], ['香菇', 1700], ['金针菇', 1400], ['杏鲍菇', 1600], ['海带', 1200],
    ['豆芽', 1000], ['豆皮', 1300], ['腐竹', 1500], ['粉丝', 1200], ['年糕', 1500], ['腊肉', 3000],
    ['香肠', 2400], ['鸡蛋', 1000], ['皮蛋', 1200], ['咸蛋黄', 1600], ['芋头', 1500], ['南瓜', 1200],
    ['丝瓜', 1300], ['黄瓜', 1000], ['番茄', 1100], ['竹笋', 1800], ['莴笋', 1300], ['秋葵', 1700],
    ['荷兰豆', 1700], ['芦笋', 2200], ['百合', 1900], ['银耳', 1600],
  ];
  const SHOP_BY_CUISINE = { '川菜': 'p2', '粤菜': 'p6', '湘菜': 'p7', '苏菜': 'p8', '鲁菜': 'p11', '闽菜': 'p12',
    '徽菜': 'p12', '浙菜': 'p8', '新疆菜': 'p9', '烧烤': 'p9', '西餐': 'p4', '东南亚': 'p14', '黔菜': 'p2', '小吃': 'p0', '面食': 'p0' };
  const seen = new Set(rows.map(r => r[1]));
  for (const [main, base] of MAINS) {
    METHODS.forEach(([method, cuisine, cat, coef], mi) => {
      const h = hashN(main + method);
      if (h > 0.62) return; // 确定性抽稀：每种食材约 18 种做法
      const name = method + main;
      if (seen.has(name)) return;
      seen.add(name);
      const price = Math.max(600, Math.round(base * coef * (0.85 + h * 0.3) / 100) * 100);
      add(SHOP_BY_CUISINE[cuisine] || 'p0', name, cuisine, cat, price, '外卖', h > 0.55 ? 1 : 0);
    });
    // 汤/煲类
    const soupName = main + '汤';
    if (!seen.has(soupName) && hashN(main + 'soup') < 0.7) { seen.add(soupName); add('p6', soupName, '粤菜', '汤品', Math.round(base * 0.8 / 100) * 100, '外卖', 0); }
    const stewName = main + '炖' + ['土豆', '萝卜', '粉条', '白菜'][Math.floor(hashN(main + 'stew') * 4)];
    if (!seen.has(stewName)) { seen.add(stewName); add('p11', stewName, '鲁菜', '热菜', Math.round(base * 1.05 / 100) * 100, '团购', 0); }
  }
  // —— 饮品/甜品/主食补充线 ——
  const DRINKS = ['珍珠奶茶', '椰椰拿铁', '生椰拿铁', '美式咖啡', '卡布奇诺', '摩卡', '焦糖玛奇朵', '抹茶拿铁', '可可牛奶',
    '鲜橙汁', '西瓜汁', '葡萄汁', '芒果汁', '百香果茶', '金桔柠檬茶', '蜂蜜柚子茶', '酸梅汤', '冬瓜茶', '凉茶',
    '豆浆', '豆奶', '椰汁', '杏仁露', '核桃露', '银耳羹', '绿豆汤', '红豆汤', '姜撞奶', '木瓜牛奶', '杨梅汁', '荔枝冰茶'];
  DRINKS.forEach((n, i) => { if (!seen.has(n)) { seen.add(n); add(i % 3 ? 'p1' : 'p5', n, '饮品', '饮品', 600 + Math.floor(hashN(n) * 1400 / 100) * 100, '外卖', 0); } });
  const DESSERTS = ['提拉米苏', '黑森林蛋糕', '草莓蛋糕', '蓝莓芝士', '抹茶千层', '榴莲千层', '芒果千层', '巧克力慕斯',
    '焦糖布丁', '鸡蛋布丁', '椰汁西米露', '红豆双皮奶', '龟苓膏', '仙草冻', '杏仁豆腐', '芝麻糊', '花生糊', '核桃糊',
    '酒酿圆子', '汤圆', '年糕团', '驴打滚', '艾窝窝', '豌豆黄', '芸豆卷', '糖火烧', '麻团', '蛋挞', '泡芙', '马卡龙', '舒芙蕾'];
  DESSERTS.forEach(n => { if (!seen.has(n)) { seen.add(n); add('p10', n, '甜品', '西点', 900 + Math.floor(hashN(n) * 1800 / 100) * 100, '外卖', 0); } });
  const OPTS = JSON.stringify([{ name: '大份', delta_cents: 500 }, { name: '加辣', delta_cents: 0 }, { name: '加一份米饭', delta_cents: 200 }]);
  const stmt = db.prepare('INSERT INTO dish_catalog(shop_key, name, cuisine, category, price_cents, kind, signature, options_json) VALUES (?,?,?,?,?,?,?,?)');
  rows.forEach(r => stmt.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], OPTS));
  console.log('菜品目录种子完成：', rows.length, '道');
}
try { seedCatalog(); } catch (e) { console.error('菜品目录种子失败', e); }

/* ---------------- 菜品解析（目录/商家菜/套餐/秒杀统一口径） ---------------- */
function dishOf(dishKey) {
  if (dishKey.startsWith('combo:')) {
    const c = db.prepare('SELECT * FROM shop_combos WHERE id=? AND enabled=1').get(Number(dishKey.slice(6)));
    if (!c) return null;
    return { dish_key: dishKey, name: '🍱 ' + c.name, price_cents: c.price_cents, shop_key: c.shop_key, options: [], combo: c };
  }
  if (dishKey.startsWith('c')) {
    const d = db.prepare('SELECT * FROM dish_catalog WHERE id=? AND enabled=1').get(Number(dishKey.slice(1)));
    if (!d) return null;
    return { dish_key: dishKey, name: d.name, price_cents: d.price_cents, shop_key: d.shop_key, cuisine: d.cuisine, category: d.category,
      options: safeArr(d.options_json), catalog: d };
  }
  if (dishKey.startsWith('s')) {
    const d = db.prepare("SELECT * FROM shop_dishes WHERE id=? AND status='on'").get(Number(dishKey.slice(1)));
    if (!d) return null;
    return { dish_key: dishKey, name: d.name, price_cents: d.price_cents, shop_key: 'm' + d.shop_id, category: d.category,
      options: safeArr(d.options_json), shopDish: d };
  }
  return null;
}
function flashOf(dishKey) {
  const now = Date.now();
  return db.prepare('SELECT * FROM flash_sales WHERE dish_key=? AND enabled=1 AND starts_at<=? AND ends_at>? AND sold<stock ORDER BY id DESC').get(dishKey, now, now) || null;
}
function dishRating(d) {
  const sum = d.rating_sum || 0, cnt = d.rating_count || 0;
  return cnt ? Math.round(sum / cnt * 10) / 10 : 0;
}
function pubDish(d, shopKey) {
  const key = d.dish_key || (d.shop_key !== undefined && d.cuisine !== undefined ? 'c' + d.id : 's' + d.id);
  const fl = flashOf(key);
  const jarr = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
  return { dish_key: key, name: d.name, price_cents: d.price_cents, cuisine: d.cuisine || '', category: d.category || '',
    shop_key: d.shop_key || (d.shop_id ? 'm' + d.shop_id : ''), shop_name: '',
    signature: !!d.signature, sales: d.sales || 0, rating: dishRating(d), rating_count: d.rating_count || 0,
    stock: d.stock != null ? d.stock : -1, options: safeArr(d.options_json),
    /* (22) 商家菜扩展字段（目录菜无此数据，给空值保持同构） */
    desc: d.desc || '', orig_price_cents: d.orig_price_cents || 0,
    images: jarr(d.images), video: d.video || '', tags: jarr(d.tags), sort: d.sort || 0, status: d.status || 'on',
    flash: fl ? { id: fl.id, price_cents: fl.price_cents, stock: fl.stock, sold: fl.sold, ends_at: fl.ends_at } : null };
}

/* ---------------- 用户侧：店铺/菜品/榜单 ---------------- */
router.get('/shops', (req, res) => {
  const out = [];
  PLATFORM_SHOPS.forEach(([key, name, kind]) => out.push({ key, name, kind, platform: true, open: true, ...shopStats(key),
    notice: PLAT_PARAMS.notice, min_order_cents: PLAT_PARAMS.min_order_cents, delivery_fee_cents: 0 }));
  const mshops = [];
  db.prepare("SELECT * FROM food_shops WHERE status='approved' ORDER BY id DESC LIMIT 100").all().forEach(s => {
    const sh = merchantShop('m' + s.id);
    mshops.push({ key: 'm' + s.id, name: s.name, kind: s.kind, platform: false, open: isOpen(sh), ...shopStats('m' + s.id),
      verified: !!s.verified, official: sh.official, deposit_cents: s.deposit_cents || 0,
      notice: s.notice || '', min_order_cents: s.min_order_cents || 0, delivery_fee_cents: s.delivery_fee_cents || 0 });
  });
  /* 认证体系排序口径：官方旗舰店置顶 > 认证商家优先 > 其余按新店在前 */
  mshops.sort((a, b) => (b.official - a.official) || (b.verified - a.verified));
  res.json(out.concat(mshops));
});
router.get('/shop/:key', (req, res) => {
  const shop = shopOf(req.params.key);
  if (!shop) return res.status(404).json({ msg: '店铺不存在' });
  const coupons = db.prepare("SELECT * FROM shop_coupons WHERE enabled=1 AND (expires_at=0 OR expires_at>?) AND (shop_key=? OR (scope='platform' AND ?))").all(Date.now(), shop.key, shop.platform ? 1 : 0);
  const combos = db.prepare('SELECT * FROM shop_combos WHERE shop_key=? AND enabled=1').all(shop.key)
    .map(c => ({ dish_key: 'combo:' + c.id, name: '🍱 ' + c.name, price_cents: c.price_cents, items: safeArr(c.dish_keys) }));
  const followed = !!db.prepare('SELECT 1 FROM shop_follows WHERE shop_key=? AND user_id=?').get(shop.key, req.userId);
  res.json({ shop: { ...shop, open: isOpen(shop), ...shopStats(shop.key), followed }, coupons, combos });
});
router.get('/dishes', (req, res) => {
  const { shop_key = '', cuisine = '', category = '', q = '', sort = '', page = 1, size = 30 } = req.query;
  const pg = Math.max(1, Number(page)), sz = Math.min(60, Math.max(1, Number(size)));
  let rows = [];
  const like = q ? '%' + String(q).toLowerCase() + '%' : null;
  if (!shop_key || shop_key.startsWith('p')) {
    const cond = ['enabled=1'], args = [];
    if (shop_key) { cond.push('shop_key=?'); args.push(shop_key); }
    if (cuisine) { cond.push('cuisine=?'); args.push(cuisine); }
    if (category) { cond.push('category=?'); args.push(category); }
    if (like) { cond.push('LOWER(name) LIKE ?'); args.push(like); }
    rows = db.prepare('SELECT * FROM dish_catalog WHERE ' + cond.join(' AND ')).all(...args).map(d => pubDish(d));
  }
  if (!shop_key || shop_key.startsWith('m')) {
    const cond = ["status='on'"], args = [];
    if (shop_key) { cond.push('shop_id=?'); args.push(Number(shop_key.slice(1))); }
    if (category) { cond.push('category=?'); args.push(category); }
    if (like) { cond.push('LOWER(name) LIKE ?'); args.push(like); }
    rows = rows.concat(db.prepare('SELECT * FROM shop_dishes WHERE ' + cond.join(' AND ')).all(...args).map(d => pubDish(d)));
  }
  if (sort === 'price_asc') rows.sort((a, b) => (a.flash ? a.flash.price_cents : a.price_cents) - (b.flash ? b.flash.price_cents : b.price_cents));
  else if (sort === 'price_desc') rows.sort((a, b) => (b.flash ? b.flash.price_cents : b.price_cents) - (a.flash ? a.flash.price_cents : a.price_cents));
  else if (sort === 'sales') rows.sort((a, b) => b.sales - a.sales);
  else if (sort === 'rating') rows.sort((a, b) => b.rating - a.rating || b.rating_count - a.rating_count);
  else rows.sort((a, b) => (b.signature - a.signature) || ((a.sort || 0) - (b.sort || 0)) || (b.sales - a.sales));
  res.json({ total: rows.length, page: pg, items: rows.slice((pg - 1) * sz, pg * sz) });
});
router.get('/catalog/meta', (req, res) => {
  const cuisines = db.prepare('SELECT cuisine, COUNT(*) c FROM dish_catalog WHERE enabled=1 GROUP BY cuisine ORDER BY c DESC').all();
  const cats = db.prepare('SELECT category, COUNT(*) c FROM dish_catalog WHERE enabled=1 GROUP BY category ORDER BY c DESC').all();
  const total = db.prepare('SELECT COUNT(*) c FROM dish_catalog WHERE enabled=1').get().c;
  res.json({ total, cuisines, categories: cats });
});
router.get('/rankings', (req, res) => {
  const type = req.query.type === 'rating' ? 'rating' : 'sales';
  const rows = db.prepare('SELECT * FROM dish_catalog WHERE enabled=1').all().map(d => pubDish(d));
  rows.sort((a, b) => type === 'rating' ? (b.rating - a.rating || b.rating_count - a.rating_count) : (b.sales - a.sales));
  res.json(rows.slice(0, 30));
});
router.post('/shops/:key/follow', (req, res) => {
  const shop = shopOf(req.params.key);
  if (!shop) return res.status(404).json({ msg: '店铺不存在' });
  const ex = db.prepare('SELECT 1 FROM shop_follows WHERE shop_key=? AND user_id=?').get(shop.key, req.userId);
  if (ex) { db.prepare('DELETE FROM shop_follows WHERE shop_key=? AND user_id=?').run(shop.key, req.userId); return res.json({ ok: true, followed: false }); }
  db.prepare('INSERT INTO shop_follows(shop_key, user_id, created_at) VALUES (?,?,?)').run(shop.key, req.userId, Date.now());
  res.json({ ok: true, followed: true });
});

/* ---------------- 优惠券 ---------------- */
router.post('/coupons/:id/claim', (req, res) => {
  const c = db.prepare('SELECT * FROM shop_coupons WHERE id=? AND enabled=1').get(req.params.id);
  if (!c) return res.status(404).json({ msg: '优惠券不存在' });
  if (c.expires_at && c.expires_at < Date.now()) return res.status(400).json({ msg: '优惠券已过期' });
  if (c.total > 0 && c.claimed >= c.total) return res.status(400).json({ msg: '优惠券已领完' });
  const info = db.prepare('INSERT OR IGNORE INTO user_coupons(coupon_id, user_id, created_at) VALUES (?,?,?)').run(c.id, req.userId, Date.now());
  if (!info.changes) return res.status(400).json({ msg: '你已经领过这张券了' });
  db.prepare('UPDATE shop_coupons SET claimed=claimed+1 WHERE id=?').run(c.id);
  res.json({ ok: true });
});
router.get('/coupons/mine', (req, res) => {
  res.json(db.prepare(`SELECT uc.*, sc.title, sc.off_cents, sc.min_cents, sc.shop_key, sc.expires_at, sc.scope FROM user_coupons uc
    JOIN shop_coupons sc ON sc.id=uc.coupon_id WHERE uc.user_id=? ORDER BY uc.id DESC`).all(req.userId));
});

/* ---------------- 价格计算（预览与下单同一口径） ---------------- */
function priceOrder(uid, shopKey, items, opts = {}) {
  const shop = shopOf(shopKey);
  if (!shop) return { error: '店铺不存在' };
  if (!isOpen(shop)) return { error: '店铺已打烊（营业时间 ' + shop.open_hours + '）' };
  if (!Array.isArray(items) || !items.length) return { error: '购物车是空的' };
  if (items.length > 50) return { error: '购物车行数过多（上限 50 行）' };
  /* 重复行合并（同菜品+同选项集）后再校验库存/秒杀：旧版逐行校验，
     库存 5 时两行各买 5 都能过、库存扣成负数。options 上限 8 且去重，
     防重复选项叠加价/超长数组放大计算。 */
  const merged = new Map();
  for (const it of items) {
    if (!it || typeof it !== 'object') return { error: '购物车行不合法' };
    const rawOpts = Array.isArray(it.options) ? it.options : [];
    if (rawOpts.length > 8) return { error: '单品选项过多（上限 8 个）' };
    const opts = [...new Set(rawOpts.map(x => String(x)))];
    const qty = Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1)));
    const key = String(it.dish_key || '') + '|' + [...opts].sort().join('\u0001');
    const prev = merged.get(key);
    if (prev) prev.qty += qty;
    else merged.set(key, { dish_key: it.dish_key, qty, options: opts });
  }
  items = [...merged.values()];
  for (const it of items) if (it.qty > 99) return { error: '单品数量过多（上限 99 份）' };
  const u = db.prepare('SELECT vip_level, vip_until FROM users WHERE id=?').get(uid);
  const vipLv = u && u.vip_until > Date.now() ? (u.vip_level || 0) : 0;
  const lines = [];
  let goods = 0;
  for (const it of items) {
    const d = dishOf(String(it.dish_key || ''));
    if (!d) return { error: '有菜品已下架：' + (it.dish_key || '') };
    if (d.shop_key !== shopKey) return { error: '不能跨店下单：' + d.name };
    const qty = Math.max(1, Math.min(99, Math.floor(Number(it.qty) || 1)));
    let unit = d.price_cents;
    let flash = null;
    if (!d.combo) { flash = flashOf(d.dish_key); if (flash) { unit = flash.price_cents; if (flash.stock - flash.sold < qty) return { error: '秒杀库存不足：' + d.name }; } }
    if (!Number.isInteger(unit) || unit <= 0 || unit > MAX_DISH_PRICE_CENTS) return { error: '菜品价格不合法（须为 ¥0.01–¥1000）：' + d.name };
    let optDelta = 0; const optNames = [];
    for (const on of (Array.isArray(it.options) ? it.options : [])) {
      const o = (d.options || []).find(x => x.name === on);
      /* 选项加价钳制 0–上限：存量负 delta 不能把行价打成负数 */
      if (o) { optDelta += Math.max(0, Math.min(MAX_DISH_PRICE_CENTS, Math.floor(Number(o.delta_cents) || 0))); optNames.push(o.name); }
    }
    if (d.shopDish && d.shopDish.stock >= 0 && d.shopDish.stock < qty) return { error: '库存不足：' + d.name };
    const lineTotal = (unit + optDelta) * qty;
    goods += lineTotal;
    lines.push({ dish_key: d.dish_key, name: d.name, price_cents: unit + optDelta, qty, options: optNames, flash_id: flash ? flash.id : 0 });
  }
  if (goods < (shop.min_order_cents || 0)) return { error: '未达到起送价 ¥' + ((shop.min_order_cents || 0) / 100).toFixed(2) };
  const discounts = [];
  let rest = goods;
  if (vipLv) { const off = Math.floor(goods * (vipLv >= 2 ? 0.10 : 0.05)); if (off > 0) { discounts.push({ label: vipLv >= 2 ? 'SVIP 会员价 9 折' : 'VIP 会员价 95 折', off_cents: off }); rest -= off; } }
  const tiers = (shop.full_reduce || []).filter(t => goods >= t.min_cents).sort((a, b) => b.off_cents - a.off_cents);
  if (tiers[0]) { discounts.push({ label: `满 ¥${(tiers[0].min_cents / 100).toFixed(0)} 减 ¥${(tiers[0].off_cents / 100).toFixed(0)}`, off_cents: tiers[0].off_cents }); rest -= tiers[0].off_cents; }
  const firstHere = !db.prepare("SELECT id FROM meal_orders WHERE user_id=? AND shop_key=? AND status NOT IN ('refunded','cancelled')").get(uid, shopKey);
  if (firstHere && shop.newbie_off_cents > 0) { discounts.push({ label: '新客立减', off_cents: shop.newbie_off_cents }); rest -= shop.newbie_off_cents; }
  let couponUsed = null;
  if (opts.coupon_id) {
    const uc = db.prepare(`SELECT uc.*, sc.off_cents, sc.min_cents, sc.shop_key, sc.expires_at, sc.scope FROM user_coupons uc JOIN shop_coupons sc ON sc.id=uc.coupon_id
      WHERE uc.id=? AND uc.user_id=? AND uc.used_order_id=0`).get(opts.coupon_id, uid);
    if (!uc) return { error: '优惠券不可用' };
    if (uc.shop_key !== shopKey && !(uc.scope === 'platform' && shop.platform)) return { error: '这张券不是这家店的' };
    if (uc.expires_at && uc.expires_at < Date.now()) return { error: '优惠券已过期' };
    if (goods < uc.min_cents) return { error: '未达到优惠券门槛' };
    discounts.push({ label: '优惠券', off_cents: uc.off_cents }); rest -= uc.off_cents; couponUsed = uc;
  }
  if (opts.promo_code) {
    const p = db.prepare('SELECT * FROM shop_promos WHERE shop_key=? AND code=? AND enabled=1').get(shopKey, String(opts.promo_code).trim());
    if (!p) return { error: '优惠码无效' };
    const off = p.pct_off ? Math.floor(rest * p.pct_off / 100) : p.off_cents;
    if (off > 0) { discounts.push({ label: '优惠码 ' + p.code, off_cents: off }); rest -= off; }
  }
  const discountTotal = discounts.reduce((s, d) => s + d.off_cents, 0);
  const total = Math.max(0, rest) + (shop.packing_fee_cents || 0) + (shop.delivery_fee_cents || 0);
  return { shop, lines, goods_cents: goods, discounts, discount_cents: Math.min(discountTotal, goods),
    packing_cents: shop.packing_fee_cents || 0, delivery_cents: shop.delivery_fee_cents || 0, total_cents: total, couponUsed };
}
router.post('/order/preview', (req, res) => {
  const r = priceOrder(req.userId, String(req.body.shop_key || ''), req.body.items, req.body);
  if (r.error) return res.status(400).json({ msg: r.error });
  res.json({ goods_cents: r.goods_cents, discounts: r.discounts, packing_cents: r.packing_cents, delivery_cents: r.delivery_cents, total_cents: r.total_cents, lines: r.lines });
});
function createMealOrder(uid, calc, opts = {}) {
  const shop = calc.shop;
  const deliverSecs = opts.preorder_secs ? Math.max(60, Math.min(3600, Math.floor(opts.preorder_secs))) : 8 + Math.floor(Math.random() * 8);
  const autoDeliver = shop.platform || opts.auto_accept;
  const info = db.prepare(`INSERT INTO meal_orders(user_id, shop_key, shop_name, owner_id, items_json, goods_cents, packing_cents, delivery_cents, discount_cents, total_cents, status, deliver_secs, deliver_at, accepted_at, promo, remark, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid, shop.key, shop.name, shop.owner_id, JSON.stringify(calc.lines),
    calc.goods_cents, calc.packing_cents, calc.delivery_cents, calc.discount_cents, calc.total_cents,
    autoDeliver ? 'delivering' : 'paid', deliverSecs, autoDeliver ? Date.now() + deliverSecs * 1000 : 0, autoDeliver ? Date.now() : 0,
    opts.promo_code || '', String(opts.remark || '').slice(0, 200), Date.now());
  const orderId = Number(info.lastInsertRowid);
  for (const ln of calc.lines) {
    if (ln.flash_id) {
      const u = db.prepare('UPDATE flash_sales SET sold=sold+? WHERE id=? AND sold+?<=stock').run(ln.qty, ln.flash_id, ln.qty);
      if (!u.changes) throw new Error('秒杀库存不足：' + ln.name);
    }
    if (ln.dish_key.startsWith('c')) db.prepare('UPDATE dish_catalog SET sales=sales+? WHERE id=?').run(ln.qty, Number(ln.dish_key.slice(1)));
    if (ln.dish_key.startsWith('s')) {
      const u = db.prepare("UPDATE shop_dishes SET sales=sales+?, stock=CASE WHEN stock>=0 THEN stock-? ELSE stock END WHERE id=? AND (stock<0 OR stock>=?)")
        .run(ln.qty, ln.qty, Number(ln.dish_key.slice(1)), ln.qty);
      if (!u.changes) throw new Error('库存不足：' + ln.name);
    }
  }
  if (calc.couponUsed) db.prepare('UPDATE user_coupons SET used_order_id=? WHERE id=?').run(orderId, calc.couponUsed.id);
  return orderId;
}
router.post('/order', (req, res) => {
  const calc = priceOrder(req.userId, String(req.body.shop_key || ''), req.body.items, req.body);
  if (calc.error) return res.status(400).json({ msg: calc.error });
  const shop = calc.shop;
  if (!shop.platform && shop.owner_id === req.userId) return res.status(400).json({ msg: '不能购买自己店铺的商品' });
  const pw = wallet.verifyPayAuth(req.userId, calc.total_cents, req); // 优惠券抵扣后实付验密，实付 0 不验
  if (!pw.ok) return wallet.payAuthFail(res, pw);
  const note = `${shop.kind}：${shop.name}（${calc.lines.map(l => l.name + '×' + l.qty).join('、').slice(0, 60)}）`;
  let orderId;
  db.exec('BEGIN IMMEDIATE');
  try {
    /* 事务内复算：预览/验密与落单之间库存/秒杀可能被并发订单吃掉，
       复算不过或总价变化直接拒绝（不按旧价超卖）。 */
    const recheck = priceOrder(req.userId, String(req.body.shop_key || ''), req.body.items, req.body);
    if (recheck.error || recheck.total_cents !== calc.total_cents) {
      db.exec('ROLLBACK');
      return res.status(400).json({ msg: recheck.error || '价格或库存已变化，请重新确认订单' });
    }
    if (!wallet.debit(req.userId, calc.total_cents, 'food', shop.owner_id, '', note)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ msg: wallet.debitFailMsg(req.userId, calc.total_cents, 'food') });
    }
    if (!shop.platform) wallet.credit(shop.owner_id, calc.total_cents, 'food_income', req.userId, '', '店铺收入：' + shop.name);
    orderId = createMealOrder(req.userId, calc, req.body);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    if (/库存不足/.test(e.message || '')) return res.status(400).json({ msg: e.message });
    throw e;
  }
  res.json({ ok: true, orderId, total_cents: calc.total_cents, status: shop.platform ? 'delivering' : 'paid' });
});

/* ---------------- 订单全链：派送/确认/退款/评价 ---------------- */
function pubOrder(o, viewer) {
  let status = o.status;
  if (status === 'delivering' && o.deliver_at && Date.now() >= o.deliver_at) status = 'arrived';
  return { ...o, status, items: safeArr(o.items_json), mine: o.user_id === viewer };
}
router.get('/orders/mine', (req, res) => {
  try { sweepRefundTimeouts(); } catch {} // (38·AD) 进列表时顺手扫过期退款（48h 自动通过）
  res.json(db.prepare('SELECT * FROM meal_orders WHERE user_id=? ORDER BY id DESC LIMIT 50').all(req.userId).map(o => pubOrder(o, req.userId)));
});
router.get('/orders/:id', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=?').get(req.params.id);
  if (!o || (o.user_id !== req.userId && o.owner_id !== req.userId)) return res.status(404).json({ msg: '订单不存在' });
  if (o.status === 'delivering' && o.deliver_at && Date.now() >= o.deliver_at) db.prepare("UPDATE meal_orders SET status='arrived' WHERE id=?").run(o.id);
  res.json(pubOrder(db.prepare('SELECT * FROM meal_orders WHERE id=?').get(o.id), req.userId));
});
router.post('/orders/:id/confirm', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!o) return res.status(404).json({ msg: '订单不存在' });
  const eff = o.status === 'delivering' && o.deliver_at && Date.now() >= o.deliver_at ? 'arrived' : o.status;
  if (eff !== 'arrived') return res.status(400).json({ msg: '还没送达，不能确认收货' });
  db.prepare("UPDATE meal_orders SET status='done', confirmed_at=? WHERE id=?").run(Date.now(), o.id);
  res.json({ ok: true });
});
router.post('/orders/:id/cancel', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!o) return res.status(404).json({ msg: '订单不存在' });
  if (o.status !== 'paid') return res.status(400).json({ msg: '商家已接单，请走退款申请' });
  const r = doRefund(o, '用户取消（商家未接单）');
  if (!r.ok) return res.status(400).json({ msg: r.msg || '退款失败，请稍后重试' });
  res.json({ ok: true });
});
/* (38·AD) 退款状态机：申请→待商家处理（refund_pending）→商家同意才真退款 / 拒绝（填理由）→
   买家可申请平台介入；商家 48h 未处理 → 平台自动通过。平台自营单（shop_key 以 p 开头）按既有
   设计提交即自动退，但申请前须明示（客户端 refundOrder 弹确认文案）。 */
const REFUND_TIMEOUT_MS = 48 * 3600000;
function refundAudit(actorId, action, detail) {
  try { require('../utils/sec24').audit(actorId, action, detail); } catch {}
}
/* 返回 { ok:true } / { ok:false, code, msg }，调用方必须处理失败，禁止假装退款成功。
   资金顺序与站内扫码退款一致：先扣店主、扣成功再付买家；店主余额不足则整单回滚、
   订单保持原状态待重试，绝不先付买家再忽略扣回失败（凭空造币）。 */
function doRefund(o, reason, actorId) {
  // 原子 + 幂等：同一事务内重读订单，已退过的订单绝不重复 credit
  db.exec('BEGIN IMMEDIATE');
  try {
    const cur = db.prepare('SELECT * FROM meal_orders WHERE id=?').get(o.id);
    if (!cur || cur.status === 'refunded') { db.exec('ROLLBACK'); return { ok: false, code: 'already_refunded', msg: '该订单已退款' }; }
    // 拼团已返差价的订单退款须扣回差价，防成团返现后全额退款重复提取补贴
    let gbDiff = 0;
    try {
      const gm = db.prepare(`SELECT s.normal_cents,s.group_cents FROM groupbuy_members m
        JOIN groupbuy_sessions s ON s.id=m.session_id WHERE m.order_id=? AND m.settled=1`).get(cur.id);
      if (gm) gbDiff = Math.max(0, gm.normal_cents - gm.group_cents);
    } catch {}
    const refundAmt = Math.max(0, cur.total_cents - gbDiff);
    if (cur.owner_id && !wallet.debit(cur.owner_id, refundAmt, 'food_refund_out', cur.user_id, 'meal' + cur.id, '订单退款扣回：' + cur.shop_name)) {
      db.exec('ROLLBACK');
      refundAudit(actorId || 0, 'refund_failed', '订单 #' + cur.id + ' 退款失败：商家余额不足，订单保持 ' + cur.status + ' 待重试');
      return { ok: false, code: 'owner_insufficient', msg: '退款失败：商家钱包余额不足，无法扣回货款。订单已保留待处理，商家充值后可重试退款' };
    }
    wallet.credit(cur.user_id, refundAmt, 'food_refund', cur.owner_id, 'meal' + cur.id, '外卖退款：' + cur.shop_name + (gbDiff ? '（已扣拼团返差价 ¥' + (gbDiff / 100).toFixed(2) + '）' : '') + (reason ? '（' + reason + '）' : ''));
    const items = JSON.parse(cur.items_json || '[]');
    for (const ln of items) {
      if (ln.dish_key.startsWith('c')) db.prepare('UPDATE dish_catalog SET sales=MAX(0, sales-?) WHERE id=?').run(ln.qty, Number(ln.dish_key.slice(1)));
      if (ln.dish_key.startsWith('s')) db.prepare("UPDATE shop_dishes SET sales=MAX(0, sales-?), stock=CASE WHEN stock>=0 THEN stock+? ELSE stock END WHERE id=?").run(ln.qty, ln.qty, Number(ln.dish_key.slice(1)));
    }
    db.prepare("UPDATE meal_orders SET status='refunded' WHERE id=?").run(cur.id);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  refundAudit(actorId || 0, 'refund_done', '订单 #' + o.id + ' 退款 ' + (o.total_cents / 100).toFixed(2) + ' 元（' + (reason || '') + '）');
  return { ok: true };
}
/* 48h 超时自动通过：time-injectable 供测试；买家/商家列表接口每次进入时顺手扫一遍（只扫过期行） */
function sweepRefundTimeouts(now) {
  const t = now || Date.now();
  const due = db.prepare("SELECT * FROM meal_orders WHERE status='refund_pending' AND refund_pending_at>0 AND refund_pending_at+?<=?").all(REFUND_TIMEOUT_MS, t);
  let n = 0;
  for (const o of due) {
    try { const r = doRefund(o, '商家 48 小时未处理，平台自动通过', 0); if (r.ok) n++; else console.error('[refund38] 超时自动退未完成 #' + o.id, r.msg); } catch (e) { console.error('[refund38] 超时自动退失败 #' + o.id, e && e.message); }
  }
  return { swept: n };
}
router.sweepRefundTimeouts = sweepRefundTimeouts;
router.post('/orders/:id/refund', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!o) return res.status(404).json({ msg: '订单不存在' });
  if (o.status === 'refund_pending') return res.json({ ok: true, auto: false, already: true, note: '已提交过，等待商家处理' });
  if (o.status === 'refunded') return res.status(400).json({ msg: '该订单已退款' });
  if (!['paid', 'delivering', 'arrived'].includes(o.status)) return res.status(400).json({ msg: '当前状态不能申请退款' });
  if (o.shop_key.startsWith('p') && o.status !== 'arrived') { // 已送达不自动全额退，走商家/平台审核防白嫖
    const r = doRefund(o, String(req.body.reason || '用户申请退款'), 0);
    if (!r.ok) return res.status(400).json({ msg: r.msg || '退款失败，请稍后重试' });
    refundAudit(0, 'refund_platform_auto', '平台自营订单 #' + o.id + ' 提交即自动退款');
    return res.json({ ok: true, auto: true, note: '平台自营订单提交后自动退款' });
  }
  db.prepare("UPDATE meal_orders SET status='refund_pending', refund_reason=?, refund_pending_at=? WHERE id=?").run(String(req.body.reason || '').slice(0, 200), Date.now(), o.id);
  refundAudit(req.userId, 'refund_apply', '订单 #' + o.id + ' 申请退款，等待商家处理（48 小时未处理自动通过）');
  res.json({ ok: true, auto: false, timeout_hours: 48 });
});
/* 买家被拒后申请平台介入：进既有工单/反馈通道，平台侧可在反馈队列看到订单号 */
router.post('/orders/:id/refund-escalate', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=? AND user_id=?').get(req.params.id, req.userId);
  if (!o) return res.status(404).json({ msg: '订单不存在' });
  if (!o.refund_reply) return res.status(400).json({ msg: '商家尚未拒绝过这笔退款，无法申请平台介入' });
  if (['refunded', 'refund_pending'].includes(o.status)) return res.status(400).json({ msg: '当前状态不能申请平台介入' });
  const info = db.prepare("INSERT INTO feedbacks(user_id, content, status, category, media, title, created_at) VALUES (?,?,'submitted','other','[]',?,?)")
    .run(req.userId, '【退款平台介入】订单 #' + o.id + '（' + o.shop_name + '，实付 ' + (o.total_cents / 100).toFixed(2) + ' 元）商家拒绝退款，理由：' + o.refund_reply + '。买家申请平台介入处理。', '退款平台介入 · 订单 #' + o.id, Date.now());
  refundAudit(req.userId, 'refund_escalate', '订单 #' + o.id + ' 申请平台介入，工单 #' + Number(info.lastInsertRowid));
  res.json({ ok: true, feedback_id: Number(info.lastInsertRowid) });
});
router.post('/reviews', (req, res) => {
  const dishKey = String(req.body.dish_key || '');
  const d = dishOf(dishKey);
  if (!d) return res.status(404).json({ msg: '菜品不存在' });
  const stars = Math.max(1, Math.min(5, Math.floor(Number(req.body.stars) || 5)));
  const content = String(req.body.content || '').slice(0, 300);
  const orderId = Number(req.body.order_id) || 0;
  const bought = db.prepare("SELECT id, items_json FROM meal_orders WHERE user_id=? AND status='done'").all(req.userId)
    .some(o => { try { return JSON.parse(o.items_json).some(l => l.dish_key === dishKey); } catch { return false; } });
  if (!bought) return res.status(403).json({ msg: '确认收货后才能评价这道菜' });
  if (db.prepare('SELECT id FROM dish_reviews WHERE dish_key=? AND user_id=?').get(dishKey, req.userId)) return res.status(400).json({ msg: '你已经评价过这道菜了' });
  let reward = 0;
  if (content.trim().length >= 10) { reward = 50; wallet.credit(req.userId, reward, 'review_reward', 0, '', '评价有礼：认真评价奖励'); }
  const info = db.prepare('INSERT INTO dish_reviews(dish_key, dish_name, user_id, order_id, shop_key, stars, content, reward_cents, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(dishKey, d.name, req.userId, orderId, d.shop_key, stars, content, reward, Date.now());
  if (dishKey.startsWith('c')) db.prepare('UPDATE dish_catalog SET rating_sum=rating_sum+?, rating_count=rating_count+1 WHERE id=?').run(stars, Number(dishKey.slice(1)));
  if (dishKey.startsWith('s')) db.prepare('UPDATE shop_dishes SET rating_sum=rating_sum+?, rating_count=rating_count+1 WHERE id=?').run(stars, Number(dishKey.slice(1)));
  res.json({ ok: true, id: Number(info.lastInsertRowid), reward_cents: reward });
});
router.get('/dishes/key/:key', (req, res) => {
  const d = dishOf(String(req.params.key));
  if (!d) return res.status(404).json({ msg: '菜品不存在' });
  const shop = shopOf(d.shop_key);
  const raw = d.catalog || d.shopDish || {};
  const jarr = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
  res.json({ ...d, options: d.options || [], flash: flashOf(d.dish_key), shop_name: shop ? shop.name : '', rating: d.catalog || d.shopDish ? dishRating(raw) : 0, rating_count: raw.rating_count || 0, sales: raw.sales || 0, signature: !!raw.signature,
    desc: raw.desc || '', orig_price_cents: raw.orig_price_cents || 0, images: jarr(raw.images), video: raw.video || '', tags: jarr(raw.tags) });
});
router.get('/dishes/:key/reviews', (req, res) => {
  res.json(db.prepare(`SELECT r.*, u.username FROM dish_reviews r LEFT JOIN users u ON u.id=r.user_id
    WHERE r.dish_key=? ORDER BY r.id DESC LIMIT 50`).all(req.params.key));
});

/* ---------------- 拼团（付原价，成团返差价） ---------------- */
router.get('/groupbuy', (req, res) => {
  const now = Date.now();
  /* 已满员但差价未结清的团（商家余额不足待重试）先重试结算，满员团不因过期被误杀 */
  db.prepare("SELECT id FROM groupbuy_sessions WHERE status='open'").all().forEach(s => { try { settleGroupbuy(s.id); } catch {} });
  db.prepare(`UPDATE groupbuy_sessions SET status='expired' WHERE status='open' AND expires_at<?
    AND (SELECT COUNT(*) FROM groupbuy_members WHERE session_id=groupbuy_sessions.id) < need`).run(now);
  const cond = ['1=1'], args = [];
  if (req.query.dish_key) { cond.push('dish_key=?'); args.push(String(req.query.dish_key)); }
  const rows = db.prepare('SELECT * FROM groupbuy_sessions WHERE ' + cond.join(' AND ') + ' ORDER BY id DESC LIMIT 30').all(...args);
  res.json(rows.map(s => ({ ...s, joined: db.prepare('SELECT COUNT(*) c FROM groupbuy_members WHERE session_id=?').get(s.id).c,
    mine: !!db.prepare('SELECT id FROM groupbuy_members WHERE session_id=? AND user_id=?').get(s.id, req.userId) })));
});
/* 成团差价资金来源：平台店由平台补贴；商家店由店主承担（先扣店主、扣成功再返成员，
   与退款同序）。店主余额不足时该成员保持未结清、团保持 open 待重试，绝不凭空返现；
   存量自买成员（店主本人参团）不返差价。 */
function settleGroupbuy(sessionId) {
  const s = db.prepare('SELECT * FROM groupbuy_sessions WHERE id=?').get(sessionId);
  if (!s || s.status !== 'open') return { settled: false };
  const total = db.prepare('SELECT COUNT(*) c FROM groupbuy_members WHERE session_id=?').get(sessionId).c;
  if (total < s.need) return { settled: false };
  const members = db.prepare('SELECT * FROM groupbuy_members WHERE session_id=? AND settled=0').all(sessionId);
  const diff = s.normal_cents - s.group_cents;
  const shop = shopOf(s.shop_key);
  let pending = 0;
  for (const m of members) {
    if (diff > 0 && !(shop && !shop.platform && m.user_id === shop.owner_id)) {
      if (shop && !shop.platform &&
          !wallet.debit(shop.owner_id, diff, 'food_back_out', m.user_id, 'gb' + sessionId, '拼团差价商家承担：' + s.dish_name)) {
        pending++;
        continue;
      }
      wallet.credit(m.user_id, diff, 'food_back', shop && !shop.platform ? shop.owner_id : 0, 'gb' + sessionId, '拼团成团返差价：' + s.dish_name);
    }
    db.prepare('UPDATE groupbuy_members SET settled=1 WHERE id=?').run(m.id);
  }
  if (!pending) db.prepare("UPDATE groupbuy_sessions SET status='done' WHERE id=?").run(sessionId);
  return { settled: !pending, pending };
}
/* 参团共用：按原价下单付款 → 入团 → 满员结算退差价。发起人也是成员 1（发起即参团）。 */
function joinGroupbuySession(s, uid, payPassword, req) {
  if (db.prepare('SELECT id FROM groupbuy_members WHERE session_id=? AND user_id=?').get(s.id, uid)) return { error: '你已经在这个团里了' };
  const calc = priceOrder(uid, s.shop_key, [{ dish_key: s.dish_key, qty: 1 }], {});
  if (calc.error) return { error: calc.error };
  const shop = calc.shop;
  if (!shop.platform && shop.owner_id === uid) return { error: '店主不能参加自己店铺的拼团' };
  const pw = wallet.verifyPayAuth(uid, calc.total_cents, req || { body: { pay_password: payPassword } });
  if (!pw.ok) return { error: pw.msg, code: 'PAY_PW', pay_code: pw.code };
  let orderId, settle = { settled: false };
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!wallet.debit(uid, calc.total_cents, 'food', shop.owner_id, '', '拼团下单：' + s.dish_name)) {
      db.exec('ROLLBACK');
      return { error: wallet.debitFailMsg(uid, calc.total_cents, 'food') };
    }
    if (!shop.platform) wallet.credit(shop.owner_id, calc.total_cents, 'food_income', uid, '', '店铺收入：' + shop.name);
    orderId = createMealOrder(uid, calc, { auto_accept: true });
    db.prepare('INSERT INTO groupbuy_members(session_id, user_id, order_id, created_at) VALUES (?,?,?,?)').run(s.id, uid, orderId, Date.now());
    settle = settleGroupbuy(s.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    if (/库存不足/.test(e.message || '')) return { error: e.message };
    throw e;
  }
  const joined = db.prepare('SELECT COUNT(*) c FROM groupbuy_members WHERE session_id=?').get(s.id).c;
  return { ok: true, orderId, joined, need: s.need, settled: joined >= s.need && settle.settled };
}
router.post('/groupbuy/start', (req, res) => {
  const d = dishOf(String(req.body.dish_key || ''));
  if (!d || d.combo) return res.status(404).json({ msg: '菜品不存在' });
  if (!Number.isInteger(d.price_cents) || d.price_cents <= 0 || d.price_cents > MAX_DISH_PRICE_CENTS) return res.status(400).json({ msg: '菜品价格不合法（须为 ¥0.01–¥1000）' });
  const gbShop = shopOf(d.shop_key);
  if (gbShop && !gbShop.platform && gbShop.owner_id === req.userId) return res.status(400).json({ msg: '店主不能在自己店铺发起拼团' });
  const need = Math.max(2, Math.min(5, Math.floor(Number(req.body.need) || 2)));
  const group = Math.floor(d.price_cents * 0.85);
  const info = db.prepare('INSERT INTO groupbuy_sessions(shop_key, dish_key, dish_name, need, normal_cents, group_cents, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(d.shop_key, d.dish_key, d.name, need, d.price_cents, group, Date.now() + 30 * 60000, Date.now());
  const session = db.prepare('SELECT * FROM groupbuy_sessions WHERE id=?').get(Number(info.lastInsertRowid));
  /* 带支付密码发起 = 发起人直接付款入团（成员 1）；不带 = 只建团（兼容旧调用） */
  if (req.body.pay_password) {
    const j = joinGroupbuySession(session, req.userId, req.body.pay_password, req);
    if (j.error) return res.status(400).json({ msg: j.error, code: j.code, pay_code: j.pay_code });
    return res.json({ ok: true, session_id: session.id, group_cents: group, ...j });
  }
  res.json({ ok: true, session_id: session.id, group_cents: group });
});
router.post('/groupbuy/:id/join', (req, res) => {
  const s = db.prepare("SELECT * FROM groupbuy_sessions WHERE id=? AND status='open'").get(req.params.id);
  if (!s) return res.status(404).json({ msg: '拼团不存在或已结束' });
  if (s.expires_at < Date.now()) return res.status(400).json({ msg: '拼团已过期' });
  const j = joinGroupbuySession(s, req.userId, req.body.pay_password, req);
  if (j.error) return res.status(400).json({ msg: j.error, code: j.code, pay_code: j.pay_code });
  res.json(j);
});

/* ---------------- 商家中心（店主本人，审核通过的店） ---------------- */
function myShop(req, res) {
  const s = db.prepare("SELECT * FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(Number(req.params.id || req.body.shop_id || 0), req.userId);
  if (!s) { res.status(404).json({ msg: '店铺不存在或未通过审核' }); return null; }
  return s;
}
router.get('/center/overview', (req, res) => {
  const shops = db.prepare("SELECT * FROM food_shops WHERE owner_id=? ORDER BY id DESC").all(req.userId);
  const out = shops.map(s => {
    const key = 'm' + s.id;
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const today = db.prepare("SELECT COUNT(*) c, COALESCE(SUM(total_cents),0) amt FROM meal_orders WHERE shop_key=? AND created_at>=? AND status NOT IN ('refunded','cancelled')").get(key, today0.getTime());
    const pendingOrders = db.prepare("SELECT COUNT(*) c FROM meal_orders WHERE shop_key=? AND status='paid'").get(key).c;
    const pendingRefunds = db.prepare("SELECT COUNT(*) c FROM meal_orders WHERE shop_key=? AND status='refund_pending'").get(key).c;
    return { ...s, key, today_orders: today.c, today_income_cents: today.amt, pending_orders: pendingOrders, pending_refunds: pendingRefunds, ...shopStats(key) };
  });
  const bal = db.prepare('SELECT balance_cents FROM wallets WHERE user_id=?').get(req.userId);
  res.json({ shops: out, wallet_balance_cents: bal ? bal.balance_cents : 0 });
});
router.post('/center/shops/:id/settings', (req, res) => {
  const s = myShop(req, res); if (!s) return;
  const b = req.body;
  const fr = Array.isArray(b.full_reduce) ? b.full_reduce.filter(t => Number(t.min_cents) > 0 && Number(t.off_cents) > 0)
    .map(t => ({ min_cents: Math.floor(Number(t.min_cents)), off_cents: Math.floor(Number(t.off_cents)) })).slice(0, 5) : null;
  db.prepare(`UPDATE food_shops SET notice=?, min_order_cents=?, packing_fee_cents=?, delivery_fee_cents=?, open_hours=?, newbie_off_cents=?${fr ? ', full_reduce=?' : ''} WHERE id=?`)
    .run(...(fr
      ? [String(b.notice || '').slice(0, 100), Math.max(0, Math.floor(Number(b.min_order_cents) || 0)), Math.max(0, Math.floor(Number(b.packing_fee_cents) || 0)), Math.max(0, Math.floor(Number(b.delivery_fee_cents) || 0)), String(b.open_hours || '').slice(0, 20), Math.max(0, Math.floor(Number(b.newbie_off_cents) || 0)), JSON.stringify(fr), s.id]
      : [String(b.notice || '').slice(0, 100), Math.max(0, Math.floor(Number(b.min_order_cents) || 0)), Math.max(0, Math.floor(Number(b.packing_fee_cents) || 0)), Math.max(0, Math.floor(Number(b.delivery_fee_cents) || 0)), String(b.open_hours || '').slice(0, 20), Math.max(0, Math.floor(Number(b.newbie_off_cents) || 0)), s.id]));
  res.json({ ok: true });
});
router.get('/center/shops/:id/dishes', (req, res) => {
  const s = myShop(req, res); if (!s) return;
  res.json(db.prepare('SELECT * FROM shop_dishes WHERE shop_id=? ORDER BY id DESC').all(s.id).map(d => pubDish(d)));
});
function dishFields22(b, d) { // (22) 菜品扩展字段统一清洗（POST/PUT 共用）
  const jarr = (v, max, len) => Array.isArray(v) ? v.map(x => String(x).slice(0, len || 300)).filter(Boolean).slice(0, max) : null;
  return {
    desc: b.desc != null ? String(b.desc).slice(0, 200) : (d ? d.desc || '' : ''),
    orig_price_cents: b.orig_price_cents != null ? Math.min(MAX_DISH_PRICE_CENTS, Math.max(0, Math.floor(Number(b.orig_price_cents) || 0))) : (d ? d.orig_price_cents || 0 : 0),
    images: b.images != null ? JSON.stringify(jarr(b.images, 9) || []) : (d ? d.images || '[]' : '[]'),
    video: b.video != null ? String(b.video).slice(0, 300) : (d ? d.video || '' : ''),
    tags: b.tags != null ? JSON.stringify(jarr(b.tags, 6, 10) || []) : (d ? d.tags || '[]' : '[]'),
    sort: b.sort != null ? Math.floor(Number(b.sort) || 0) : (d ? d.sort || 0 : 0),
    category: b.category != null ? String(b.category).slice(0, 20) : (d ? d.category || '' : ''),
  };
}
router.post('/center/shops/:id/dishes', (req, res) => {
  const s = myShop(req, res); if (!s) return;
  const name = String(req.body.name || '').trim().slice(0, 40);
  const price = Math.floor(Number(req.body.price_cents) || 0);
  if (!name || price <= 0) return res.status(400).json({ msg: '菜名和价格必填' });
  if (price > MAX_DISH_PRICE_CENTS) return res.status(400).json({ msg: '菜品价格不能超过 ¥1000' });
  const f = dishFields22(req.body, null);
  const options = Array.isArray(req.body.options) ? req.body.options.slice(0, 8)
    .map(o => ({ name: String((o && o.name) || '').slice(0, 20), delta_cents: Math.max(0, Math.min(MAX_DISH_PRICE_CENTS, Math.floor(Number(o && o.delta_cents) || 0))) }))
    .filter(o => o.name) : [];
  const info = db.prepare('INSERT INTO shop_dishes(shop_id, name, category, price_cents, stock, signature, options_json, desc, orig_price_cents, images, video, tags, sort, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(s.id, name, f.category, price,
      req.body.stock != null ? Math.max(-1, Math.floor(Number(req.body.stock))) : -1,
      req.body.signature ? 1 : 0, JSON.stringify(options),
      f.desc, f.orig_price_cents, f.images, f.video, f.tags, f.sort, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.put('/center/dishes/:id', (req, res) => {
  const d = db.prepare('SELECT * FROM shop_dishes WHERE id=?').get(req.params.id);
  if (!d) return res.status(404).json({ msg: '菜品不存在' });
  const s = db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(d.shop_id, req.userId);
  if (!s) return res.status(403).json({ msg: '无权操作' });
  const b = req.body;
  if (b.price_cents != null && Math.floor(Number(b.price_cents)) > MAX_DISH_PRICE_CENTS) return res.status(400).json({ msg: '菜品价格不能超过 ¥1000' });
  const f = dishFields22(b, d);
  db.prepare('UPDATE shop_dishes SET name=?, price_cents=?, stock=?, signature=?, status=?, category=?, desc=?, orig_price_cents=?, images=?, video=?, tags=?, sort=? WHERE id=?')
    .run(String(b.name != null ? b.name : d.name).slice(0, 40),
      b.price_cents != null ? Math.max(1, Math.floor(Number(b.price_cents))) : d.price_cents,
      b.stock != null ? Math.max(-1, Math.floor(Number(b.stock))) : d.stock,
      b.signature != null ? (b.signature ? 1 : 0) : d.signature,
      b.status === 'off' ? 'off' : (b.status === 'on' ? 'on' : d.status),
      f.category, f.desc, f.orig_price_cents, f.images, f.video, f.tags, f.sort, d.id);
  res.json({ ok: true });
});
/* (22) 菜品分类管理：多分类、无数量限制；老店第一次读取时把既有菜品的分类名补种进分类表（老数据不丢） */
router.get('/center/shops/:id/categories', (req, res) => {
  const s = myShop(req, res); if (!s) return;
  let rows = db.prepare('SELECT * FROM dish_categories WHERE shop_id=? ORDER BY sort, id').all(s.id);
  if (!rows.length) {
    const names = db.prepare("SELECT DISTINCT category FROM shop_dishes WHERE shop_id=? AND category<>''").all(s.id).map(r => r.category);
    names.forEach((n, i) => db.prepare('INSERT INTO dish_categories(shop_id, name, sort, created_at) VALUES (?,?,?,?)').run(s.id, n, i, Date.now()));
    rows = db.prepare('SELECT * FROM dish_categories WHERE shop_id=? ORDER BY sort, id').all(s.id);
  }
  const counts = {};
  db.prepare('SELECT category, COUNT(*) c FROM shop_dishes WHERE shop_id=? GROUP BY category').all(s.id).forEach(r => { counts[r.category] = r.c; });
  res.json(rows.map(r => ({ ...r, dish_count: counts[r.name] || 0 })));
});
router.post('/center/shops/:id/categories', (req, res) => {
  const s = myShop(req, res); if (!s) return;
  const name = String(req.body.name || '').trim().slice(0, 20);
  if (!name) return res.status(400).json({ msg: '分类名必填' });
  if (db.prepare('SELECT id FROM dish_categories WHERE shop_id=? AND name=?').get(s.id, name)) return res.status(400).json({ msg: '已有这个分类' });
  const mx = db.prepare('SELECT COALESCE(MAX(sort),-1) m FROM dish_categories WHERE shop_id=?').get(s.id).m;
  const info = db.prepare('INSERT INTO dish_categories(shop_id, name, sort, created_at) VALUES (?,?,?,?)').run(s.id, name, mx + 1, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.put('/center/categories/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM dish_categories WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ msg: '分类不存在' });
  const s = db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(c.shop_id, req.userId);
  if (!s) return res.status(403).json({ msg: '无权操作' });
  const name = String(req.body.name || '').trim().slice(0, 20);
  if (name && name !== c.name) { // 改名同步刷到菜品上，两边不脱节
    db.prepare('UPDATE dish_categories SET name=? WHERE id=?').run(name, c.id);
    db.prepare('UPDATE shop_dishes SET category=? WHERE shop_id=? AND category=?').run(name, c.shop_id, c.name);
  }
  if (req.body.sort != null) db.prepare('UPDATE dish_categories SET sort=? WHERE id=?').run(Math.floor(Number(req.body.sort) || 0), c.id);
  res.json({ ok: true });
});
router.delete('/center/categories/:id', (req, res) => {
  const c = db.prepare('SELECT * FROM dish_categories WHERE id=?').get(req.params.id);
  if (!c) return res.status(404).json({ msg: '分类不存在' });
  const s = db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(c.shop_id, req.userId);
  if (!s) return res.status(403).json({ msg: '无权操作' });
  db.prepare('DELETE FROM dish_categories WHERE id=?').run(c.id);
  db.prepare("UPDATE shop_dishes SET category='' WHERE shop_id=? AND category=?").run(c.shop_id, c.name); // 菜品不删，只摘分类
  res.json({ ok: true });
});
/* (22) 商家「消息与申请」收口：平台消息（审核结果由后台处理时写入，与审核中心同一条记录两边同步）
   + 我的申请记录（入驻申请=food_shops 本行、认证申请=merchant_verifies 本行，状态同源不另记） */
router.get('/center/messages', (req, res) => {
  const rows = db.prepare('SELECT * FROM shop_messages WHERE user_id=? ORDER BY id DESC LIMIT 100').all(req.userId);
  const unread = db.prepare('SELECT COUNT(*) c FROM shop_messages WHERE user_id=? AND is_read=0').get(req.userId).c;
  res.json({ messages: rows, unread });
});
router.post('/center/messages/read', (req, res) => {
  db.prepare('UPDATE shop_messages SET is_read=1 WHERE user_id=?').run(req.userId);
  res.json({ ok: true });
});
router.get('/center/applications', (req, res) => {
  const shops = db.prepare('SELECT id, name, kind, category, status, reject_reason, created_at, updated_at FROM food_shops WHERE owner_id=? ORDER BY id DESC').all(req.userId)
    .map(s => ({ kind: 'shop', kind_label: '商家入驻', id: s.id, title: s.name, status: s.status, reason: s.reject_reason || '', created_at: s.created_at, updated_at: s.updated_at || s.created_at }));
  const vers = db.prepare('SELECT * FROM merchant_verifies WHERE user_id=? ORDER BY id DESC').all(req.userId)
    .map(v => ({ kind: 'verify', kind_label: '商家认证', id: v.id, title: '商家认证申请', status: v.status, reason: v.reason || '', created_at: v.created_at, updated_at: v.reviewed_at || v.created_at }));
  res.json([...shops, ...vers].sort((a, b) => b.created_at - a.created_at));
});
router.delete('/center/dishes/:id', (req, res) => {
  const d = db.prepare('SELECT * FROM shop_dishes WHERE id=?').get(req.params.id);
  if (!d) return res.status(404).json({ msg: '菜品不存在' });
  const s = db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(d.shop_id, req.userId);
  if (!s) return res.status(403).json({ msg: '无权操作' });
  db.prepare('DELETE FROM shop_dishes WHERE id=?').run(d.id);
  res.json({ ok: true });
});
router.get('/center/orders', (req, res) => {
  try { sweepRefundTimeouts(); } catch {} // (38·AD) 商家进单列表时同样扫过期退款
  const shops = db.prepare("SELECT id FROM food_shops WHERE owner_id=? AND status='approved'").all(req.userId).map(s => 'm' + s.id);
  if (!shops.length) return res.json([]);
  const ph = shops.map(() => '?').join(',');
  const rows = db.prepare(`SELECT * FROM meal_orders WHERE shop_key IN (${ph}) ORDER BY id DESC LIMIT 100`).all(...shops);
  res.json(rows.map(o => { const u = db.prepare('SELECT username FROM users WHERE id=?').get(o.user_id); return { ...pubOrder(o, req.userId), buyer_name: u ? u.username : '' }; }));
});
router.post('/center/orders/:id/accept', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=?').get(req.params.id);
  if (!o || o.owner_id !== req.userId) return res.status(404).json({ msg: '订单不存在' });
  if (o.status !== 'paid') return res.status(400).json({ msg: '订单不是待接单状态' });
  db.prepare("UPDATE meal_orders SET status='delivering', accepted_at=?, deliver_at=? WHERE id=?")
    .run(Date.now(), Date.now() + (o.deliver_secs || 10) * 1000, o.id);
  res.json({ ok: true });
});
router.post('/center/orders/:id/refund-decide', (req, res) => {
  const o = db.prepare('SELECT * FROM meal_orders WHERE id=?').get(req.params.id);
  if (!o || o.owner_id !== req.userId) return res.status(404).json({ msg: '订单不存在' });
  if (o.status !== 'refund_pending') return res.status(400).json({ msg: '没有待处理的退款' });
  const reply = String(req.body.reply || '').slice(0, 200);
  if (req.body.approve) {
    const r = doRefund(o, o.refund_reason, req.userId);
    if (!r.ok) return res.status(400).json({ msg: r.msg || '退款失败，请稍后重试', refunded: false });
    db.prepare('UPDATE meal_orders SET refund_reply=? WHERE id=?').run(reply || '商家已同意退款', o.id);
    return res.json({ ok: true, refunded: true });
  }
  if (!reply) return res.status(400).json({ msg: '拒绝退款必须填写理由' });
  const back = !o.accepted_at ? 'paid' : (o.deliver_at && Date.now() >= o.deliver_at ? 'arrived' : 'delivering');
  db.prepare('UPDATE meal_orders SET status=?, refund_reply=? WHERE id=?').run(back, reply, o.id);
  refundAudit(req.userId, 'refund_reject', '订单 #' + o.id + ' 商家拒绝退款，理由：' + reply + '（买家可申请平台介入）');
  res.json({ ok: true, refunded: false });
});
router.get('/center/reviews', (req, res) => {
  const shops = db.prepare("SELECT id FROM food_shops WHERE owner_id=? AND status='approved'").all(req.userId).map(s => 'm' + s.id);
  if (!shops.length) return res.json([]);
  const ph = shops.map(() => '?').join(',');
  res.json(db.prepare(`SELECT r.*, u.username FROM dish_reviews r LEFT JOIN users u ON u.id=r.user_id
    WHERE r.shop_key IN (${ph}) ORDER BY r.id DESC LIMIT 100`).all(...shops));
});
router.post('/center/reviews/:id/reply', (req, res) => {
  const r = db.prepare('SELECT * FROM dish_reviews WHERE id=?').get(req.params.id);
  if (!r) return res.status(404).json({ msg: '评价不存在' });
  const s = db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(Number(String(r.shop_key).slice(1)), req.userId);
  if (!s) return res.status(403).json({ msg: '无权操作' });
  db.prepare('UPDATE dish_reviews SET reply=? WHERE id=?').run(String(req.body.reply || '').slice(0, 300), r.id);
  res.json({ ok: true });
});
router.get('/center/income', (req, res) => {
  res.json(db.prepare("SELECT * FROM wallet_txns WHERE user_id=? AND type IN ('food_income','food_refund_out','food_back_out') ORDER BY id DESC LIMIT 100").all(req.userId));
});
/* 营销工具：券/秒杀/套餐/优惠码（shop_key 必须是我自己的店） */
function ownShopKey(req, res) {
  const key = String(req.body.shop_key || '');
  const s = key.startsWith('m') ? db.prepare("SELECT * FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(Number(key.slice(1)), req.userId) : null;
  if (!s) { res.status(403).json({ msg: '只能给自己的店设置' }); return null; }
  return key;
}
router.post('/center/coupons', (req, res) => {
  const key = ownShopKey(req, res); if (!key) return;
  const info = db.prepare('INSERT INTO shop_coupons(shop_key, title, off_cents, min_cents, total, expires_at, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(key, String(req.body.title || '店铺券').slice(0, 30), Math.max(1, Math.floor(Number(req.body.off_cents) || 0)),
      Math.max(0, Math.floor(Number(req.body.min_cents) || 0)), Math.max(0, Math.floor(Number(req.body.total) || 0)),
      Number(req.body.expires_at) || 0, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/center/flash', (req, res) => {
  const key = ownShopKey(req, res); if (!key) return;
  const d = dishOf(String(req.body.dish_key || ''));
  if (!d || d.shop_key !== key) return res.status(400).json({ msg: '菜品不属于这家店' });
  if (Math.floor(Number(req.body.price_cents) || 0) > MAX_DISH_PRICE_CENTS) return res.status(400).json({ msg: '秒杀价格不能超过 ¥1000' });
  const mins = Math.max(5, Math.min(1440, Math.floor(Number(req.body.mins) || 60)));
  const info = db.prepare('INSERT INTO flash_sales(shop_key, dish_key, dish_name, price_cents, stock, starts_at, ends_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(key, d.dish_key, d.name, Math.max(1, Math.floor(Number(req.body.price_cents) || 0)), Math.max(1, Math.floor(Number(req.body.stock) || 10)),
      Date.now(), Date.now() + mins * 60000, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/center/combos', (req, res) => {
  const key = ownShopKey(req, res); if (!key) return;
  const keys = Array.isArray(req.body.dish_keys) ? req.body.dish_keys.map(String).slice(0, 6) : [];
  if (keys.length < 2) return res.status(400).json({ msg: '套餐至少选 2 道菜' });
  for (const k of keys) { const d = dishOf(k); if (!d || d.shop_key !== key) return res.status(400).json({ msg: '套餐里有不属于本店的菜' }); }
  if (Math.floor(Number(req.body.price_cents) || 0) > MAX_DISH_PRICE_CENTS) return res.status(400).json({ msg: '套餐价格不能超过 ¥1000' });
  const info = db.prepare('INSERT INTO shop_combos(shop_key, name, dish_keys, price_cents, created_at) VALUES (?,?,?,?,?)')
    .run(key, String(req.body.name || '超值套餐').slice(0, 30), JSON.stringify(keys), Math.max(1, Math.floor(Number(req.body.price_cents) || 0)), Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/center/promos', (req, res) => {
  const key = ownShopKey(req, res); if (!key) return;
  const code = String(req.body.code || '').trim().slice(0, 20);
  if (!code) return res.status(400).json({ msg: '优惠码不能为空' });
  try {
    db.prepare('INSERT INTO shop_promos(shop_key, code, off_cents, pct_off, created_at) VALUES (?,?,?,?,?)')
      .run(key, code, Math.max(0, Math.floor(Number(req.body.off_cents) || 0)), Math.max(0, Math.min(90, Math.floor(Number(req.body.pct_off) || 0))), Date.now());
  } catch { return res.status(400).json({ msg: '这个优惠码已经有了' }); }
  res.json({ ok: true });
});
router.get('/center/marketing/:key', (req, res) => {
  const key = req.params.key;
  const s = key.startsWith('m') ? db.prepare("SELECT id FROM food_shops WHERE id=? AND owner_id=? AND status='approved'").get(Number(key.slice(1)), req.userId) : null;
  if (!s) return res.status(403).json({ msg: '无权查看' });
  res.json({
    coupons: db.prepare('SELECT * FROM shop_coupons WHERE shop_key=? ORDER BY id DESC').all(key),
    flash: db.prepare('SELECT * FROM flash_sales WHERE shop_key=? ORDER BY id DESC').all(key),
    combos: db.prepare('SELECT * FROM shop_combos WHERE shop_key=? ORDER BY id DESC').all(key),
    promos: db.prepare('SELECT * FROM shop_promos WHERE shop_key=? ORDER BY id DESC').all(key),
  });
});

module.exports = router;
module.exports.PLATFORM_SHOPS = PLATFORM_SHOPS;
module.exports.shopOf = shopOf;
