/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 个性装扮商城种子目录（全部原创款名/配色，不复制任何第三方素材款式）。
   图片由并行图片路产出到 public/assets/dressup/，命名约定：
   theme-01..12.jpg / avatar-01..12.jpg / chatbg-01..09.jpg / card-01..09.jpg / float-01..06.png
   气泡/挂件为程序化 SVG（public/assets/dressup/bubble-*.svg / pendant-*.svg），
   字体/进群特效/输入状态/铃声为 meta 参数驱动，商城内 CSS/WebAudio 预览。
   manifest.json（图片路产出，含原创款名与风格）就绪后由 dressup.js 在启动时对齐一次。 */
const CATEGORIES = [
  { key: 'theme', name: '主题' },
  { key: 'bubble', name: '聊天气泡' },
  { key: 'pendant', name: '头像挂件' },
  { key: 'font', name: '字体' },
  { key: 'card', name: '名片' },
  { key: 'entrance', name: '进群特效' },
  { key: 'typing', name: '输入状态' },
  { key: 'chatbg', name: '聊天背景' },
  { key: 'avatar', name: '个性头像' },
  { key: 'ringtone', name: '来电铃声' },
  { key: 'float', name: '浮屏' },
];
const STYLES = [
  { key: 'guofeng', name: '国风' },
  { key: 'sakura', name: '樱粉' },
  { key: 'bamboo', name: '竹绿' },
  { key: 'vermilion', name: '朱红' },
  { key: 'cute', name: '软萌可爱' },
  { key: 'couple', name: '情侣' },
];
/* 每种风格一套原创配色：accent 强调 / bg 浅底 / bubble 气泡底 / text 气泡字 / deep 深色 */
const PALETTES = {
  guofeng:   { accent: '#2e6f6a', bg: '#eef3ee', bubble: '#dcebe2', text: '#21392f', deep: '#173f3a', ring: '#c9a24b' },
  sakura:    { accent: '#e86a9c', bg: '#fdf0f4', bubble: '#fbd9e6', text: '#5c2438', deep: '#8e3a5c', ring: '#f2a7c3' },
  bamboo:    { accent: '#4c9a52', bg: '#eef6ea', bubble: '#d8eed2', text: '#24402a', deep: '#2c5c33', ring: '#8fce7e' },
  vermilion: { accent: '#d94f30', bg: '#fdf1ec', bubble: '#fad9cc', text: '#57241a', deep: '#8f2f1a', ring: '#f0a35e' },
  cute:      { accent: '#f2a541', bg: '#fff6e8', bubble: '#ffe7bd', text: '#5c4214', deep: '#a86e14', ring: '#ffc46b' },
  couple:    { accent: '#7a6fd0', bg: '#f0eefb', bubble: '#ddd7f7', text: '#322a5e', deep: '#4a3f9e', ring: '#b3a8ea' },
  /* manifest 另有清新/暗黑两风格（筛选 chips 按规格只列六种，这两类在推荐/品类页可见） */
  fresh:     { accent: '#3a9bc2', bg: '#ecf6fa', bubble: '#d2ecf5', text: '#1d4256', deep: '#20607e', ring: '#7fcbe0' },
  dark:      { accent: '#8b93b8', bg: '#23242e', bubble: '#34364a', text: '#e8eaf4', deep: '#c9cede', ring: '#6b7299' },
};
const STYLE_NAME_TO_KEY = { '国风': 'guofeng', '樱粉': 'sakura', '竹绿': 'bamboo', '朱红': 'vermilion', '软萌可爱': 'cute', '情侣': 'couple', '清新': 'fresh', '暗黑': 'dark' };
const STYLE_KEY_TO_NAME = Object.fromEntries(Object.entries(STYLE_NAME_TO_KEY).map(([n, k]) => [k, n]));
const STYLE_KEYS = STYLES.map(s => s.key);
const pad = n => String(n).padStart(2, '0');
const styleOf = i => STYLE_KEYS[i % STYLE_KEYS.length];
/* 价格档：¥3 / ¥6 交替；每 9 件里 1 件活动款（免费领） */
const priceOf = i => (i % 2 === 0 ? 300 : 600);
const activityOf = i => (i % 9 === 4 ? 1 : 0);

const NAMES = {
  theme: ['青瓷听雨', '樱汀晚风', '竹影清泉', '朱砂落日', '奶油云朵', '双生星轨', '墨山云海', '粉雾茶会', '松针晨光', '红墙雪霁', '软糖游乐园', '月下同舟'],
  bubble: ['云纹小札', '樱瓣便签', '竹节清语', '朱砂印泥', '奶泡圆圆', '星桥私语', '水墨留白', '蜜桃汽水', '青柠薄荷', '落霞信笺', '布丁软软', '蓝莓夜话', '宣纸小窗', '蔷薇耳语', '松风阵阵', '柿柿如意', '棉花糖云', '银河邮差'],
  pendant: ['玉扣流苏', '樱铃小坠', '竹叶青环', '朱砂福结', '熊耳软环', '同心双环', '云纹金边', '花瓣旋环', '松果小帽', '红绳铃铛', '星星发夹', '月亮耳钉'],
  avatar: ['山水少年', '樱下少女', '竹林隐者', '红衣侠客', '奶猫团子', '星空旅人', '茶馆掌柜', '花间信使', '森系画家', '江湖说书人', '软萌烘焙师', '月亮收藏家'],
  chatbg: ['远山云雾', '樱花小径', '竹林听风', '晚霞海堤', '云朵牧场', '星河码头', '水墨江南', '粉色茶园', '晨光森林'],
  card: ['青瓷名片', '樱粉名片', '竹青名片', '朱砂名片', '奶油名片', '星轨名片', '墨韵名片', '蜜桃名片', '松烟名片'],
  float: ['小云朵', '樱花瓣', '小竹笋', '红灯笼', '小星星', '双心结'],
};
const DECORS = ['dot', 'star', 'leaf', 'heart', 'wave', 'moon'];

function buildSeed() {
  const out = [];
  const push = (category, i, name, image, meta) => {
    const style = styleOf(i);
    out.push({
      sku: category + '-' + pad(i + 1), category, style, name,
      price: priceOf(i), image: image || '', status: 'on', sort: i + 1,
      svip_free: 1, is_activity: activityOf(i),
      meta: { seed: 1, palette: PALETTES[style], ...(meta || {}) },
    });
  };
  NAMES.theme.forEach((n, i) => {
    const p = PALETTES[styleOf(i)];
    push('theme', i, n, '/assets/dressup/theme-' + pad(i + 1) + '.jpg',
      { accent: p.accent, bubble_bg: p.bubble, bubble_text: p.text, bg_tint: p.bg });
  });
  NAMES.bubble.forEach((n, i) => {
    const p = PALETTES[styleOf(i)];
    push('bubble', i, n, '/assets/dressup/bubble-' + pad(i + 1) + '.svg', {
      bg: p.bubble, bg2: p.bg, text: p.text, border: p.accent,
      radius: [18, 14, 22, 10, 26, 16][i % 6], decor: DECORS[i % DECORS.length],
    });
  });
  NAMES.pendant.forEach((n, i) => {
    const p = PALETTES[styleOf(i)];
    push('pendant', i, n, '/assets/dressup/pendant-' + pad(i + 1) + '.svg',
      { ring: p.ring, ring2: p.accent, decor: DECORS[i % DECORS.length] });
  });
  NAMES.avatar.forEach((n, i) => push('avatar', i, n, '/assets/dressup/avatar-' + pad(i + 1) + '.jpg', {}));
  NAMES.chatbg.forEach((n, i) => push('chatbg', i, n, '/assets/dressup/chatbg-' + pad(i + 1) + '.jpg', {}));
  NAMES.card.forEach((n, i) => push('card', i, n, '/assets/dressup/card-' + pad(i + 1) + '.jpg', { dark: i % 3 === 2 }));
  NAMES.float.forEach((n, i) => push('float', i, n, '/assets/dressup/float-' + pad(i + 1) + '.png', { pos: i % 2 ? 'left' : 'right' }));

  const FONTS = [
    ['宣纸楷意', { family: '"Kaiti SC","STKaiti","KaiTi",serif', weight: 600, color: '#374151' }],
    ['樱粉圆体', { family: '"Yuanti SC","PingFang SC",sans-serif', weight: 700, color: '#d64f86' }],
    ['竹青手札', { family: '"Segoe Print","Comic Sans MS","PingFang SC",cursive', weight: 600, color: '#2f6b3a' }],
    ['朱砂粗宋', { family: '"Songti SC","STSong","SimSun",serif', weight: 900, color: '#a83a22' }],
    ['奶油泡泡字', { weight: 800, gradient: 'linear-gradient(90deg,#f2a541,#e86a9c,#7a6fd0)' }],
    ['星轨流光字', { weight: 800, gradient: 'linear-gradient(90deg,#4a3f9e,#e86a9c,#f2a541)' }],
  ];
  FONTS.forEach(([n, css], i) => push('font', i, n, '', { css }));

  const ENTRANCES = [
    ['云纹入场', 'petal'], ['樱瓣飘落', 'petal'], ['竹叶清风', 'sweep'], ['朱砂焰火', 'burst'],
    ['星星闪烁', 'twinkle'], ['极光流转', 'aurora'],
  ];
  ENTRANCES.forEach(([n, anim], i) => {
    const p = PALETTES[styleOf(i)];
    push('entrance', i, n, '', {
      anim, color: p.deep,
      bg: 'linear-gradient(90deg,' + p.bg + ',' + p.bubble + ',' + p.bg + ')', border: p.accent,
      text: '闪亮登场',
    });
  });

  const TYPINGS = [
    ['研墨构思中', '正在研墨构思…'], ['樱花树下打字', '在樱花树下打字…'], ['竹林听风回复', '听着竹风回复中…'],
    ['热血赶稿中', '热血赶稿中…'], ['软萌输入中', '软乎乎地输入中…'], ['与你同步心跳', '心跳同步输入中…'],
  ];
  TYPINGS.forEach(([n, text], i) => push('typing', i, n, '', { text, anim: ['dots', 'wave', 'dots', 'pulse', 'wave', 'pulse'][i] }));

  /* 来电铃声：WebAudio 合成旋律（原创音序，f=频率Hz，t=毫秒，0=休止） */
  const RINGTONES = [
    ['古琴清音', [{ f: 392, t: 320 }, { f: 440, t: 320 }, { f: 523, t: 480 }, { f: 440, t: 320 }, { f: 392, t: 560 }]],
    ['樱花铃', [{ f: 880, t: 160 }, { f: 1046, t: 160 }, { f: 1318, t: 280 }, { f: 1046, t: 160 }, { f: 880, t: 420 }]],
    ['竹笛晨曲', [{ f: 587, t: 240 }, { f: 659, t: 240 }, { f: 784, t: 360 }, { f: 659, t: 240 }, { f: 587, t: 520 }]],
    ['锣鼓报喜', [{ f: 523, t: 140 }, { f: 0, t: 70 }, { f: 523, t: 140 }, { f: 784, t: 260 }, { f: 1046, t: 420 }]],
    ['奶猫叫叫', [{ f: 740, t: 150 }, { f: 660, t: 150 }, { f: 880, t: 240 }, { f: 784, t: 340 }]],
    ['星轨双音', [{ f: 659, t: 200 }, { f: 988, t: 200 }, { f: 784, t: 200 }, { f: 1174, t: 380 }, { f: 988, t: 200 }, { f: 784, t: 460 }]],
  ];
  RINGTONES.forEach(([n, notes], i) => push('ringtone', i, n, '', { notes, wave: i % 2 ? 'triangle' : 'sine' }));

  return out;
}

module.exports = { CATEGORIES, STYLES, PALETTES, STYLE_NAME_TO_KEY, STYLE_KEY_TO_NAME, SEED: buildSeed() };
