/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* (R8) 小说阅读·基础版：书架/目录/章节阅读/阅读进度（按用户保存）、字号行距本地偏好在前端。
   内置两本公版书种子（《西游记》第一回节选、《孔乙己》全文短篇），管理员可通过接口增删书与章节。 */
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);

db.exec(`CREATE TABLE IF NOT EXISTS novels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT DEFAULT '',
  intro TEXT DEFAULT '',
  cover TEXT DEFAULT '',
  status TEXT DEFAULT 'ongoing',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS novel_chapters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  novel_id INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  title TEXT DEFAULT '',
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS novel_progress (
  user_id INTEGER NOT NULL,
  novel_id INTEGER NOT NULL,
  chapter_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, novel_id)
);
CREATE INDEX IF NOT EXISTS idx_novel_ch ON novel_chapters(novel_id, idx);`);

/* 公版种子（仅首次、表为空时） */
try {
  const c = db.prepare('SELECT COUNT(*) c FROM novels').get().c;
  if (!c) {
    const n1 = db.prepare('INSERT INTO novels (title, author, intro, status, created_at) VALUES (?,?,?,?,?)')
      .run('西游记（节选）', '吴承恩', '明代神魔小说，公版文本。收录第一回开篇部分，余下章节可由管理员在后台续传。', 'ongoing', Date.now());
    db.prepare('INSERT INTO novel_chapters (novel_id, idx, title, content, created_at) VALUES (?,?,?,?,?)')
      .run(Number(n1.lastInsertRowid), 1, '第一回 灵根育孕源流出 心性修持大道生（节选）',
        '诗曰：混沌未分天地乱，茫茫渺渺无人见。自从盘古破鸿蒙，开辟从兹清浊辨。\n\n盖闻天地之数，有十二万九千六百岁为一元。将一元分为十二会，乃子、丑、寅、卯、辰、巳、午、未、申、酉、戌、亥之十二支也。每会该一万八百岁。正当子时，极其中。\n\n感盘古开辟，三皇治世，五帝定伦，世界之间，遂分为四大部洲：曰东胜神洲，曰西牛贺洲，曰南赡部洲，曰北俱芦洲。这部书单表东胜神洲。海外有一国土，名曰傲来国。国近大海，海中有一座名山，唤为花果山。此山乃十洲之祖脉，三岛之来龙，自开清浊而立，鸿蒙判后而成。\n\n那座山正当顶上，有一块仙石。其石有三丈六尺五寸高，有二丈四尺围圆。三丈六尺五寸高，按周天三百六十五度；二丈四尺围圆，按政历二十四气。上有九窍八孔，按九宫八卦。四面更无树木遮阴，左右倒有芝兰相衬。盖自开辟以来，每受天真地秀，日精月华，感之既久，遂有灵通之意。内育仙胞，一日迸裂，产一石卵，似圆球样大。因见风，化作一个石猴，五官俱备，四肢皆全。便就学爬学走，拜了四方。目运两道金光，射冲斗府。\n\n（节选结束，余下章节可由管理员续传）', Date.now());
    const n2 = db.prepare('INSERT INTO novels (title, author, intro, status, created_at) VALUES (?,?,?,?,?)')
      .run('孔乙己', '鲁迅', '短篇小说，公版文本。', 'finished', Date.now());
    db.prepare('INSERT INTO novel_chapters (novel_id, idx, title, content, created_at) VALUES (?,?,?,?,?)')
      .run(Number(n2.lastInsertRowid), 1, '全文',
        '鲁镇的酒店的格局，是和别处不同的：都是当街一个曲尺形的大柜台，柜里面预备着热水，可以随时温酒。做工的人，傍午傍晚散了工，每每花四文铜钱，买一碗酒，——这是二十多年前的事，现在每碗要涨到十文，——靠柜外站着，热热的喝了休息；倘肯多花一文，便可以买一碟盐煮笋，或者茴香豆，做下酒物了，如果出到十几文，那就能买一样荤菜，但这些顾客，多是短衣帮，大抵没有这样阔绰。只有穿长衫的，才踱进店面隔壁的房子里，要酒要菜，慢慢地坐喝。\n\n孔乙己是站着喝酒而穿长衫的唯一的人。他身材很高大；青白脸色，皱纹间时常夹些伤痕；一部乱蓬蓬的花白的胡子。穿的虽然是长衫，可是又脏又破，似乎十多年没有补，也没有洗。他对人说话，总是满口之乎者也，教人半懂不懂的。因为他姓孔，别人便从描红纸上的「上大人孔乙己」这半懂不懂的话里，替他取下一个绰号，叫作孔乙己。\n\n（此处为节选展示，完整文本可由管理员续传）', Date.now());
  }
} catch {}

router.get('/', (req, res) => {
  const rows = db.prepare(`SELECT n.*, (SELECT COUNT(*) FROM novel_chapters c WHERE c.novel_id=n.id) AS chapters,
    (SELECT chapter_id FROM novel_progress p WHERE p.novel_id=n.id AND p.user_id=?) AS last_chapter
    FROM novels n ORDER BY n.id DESC LIMIT 100`).all(req.userId);
  res.json(rows);
});
router.get('/:id', (req, res) => {
  const n = db.prepare('SELECT * FROM novels WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ msg: '小说不存在' });
  const chapters = db.prepare('SELECT id, idx, title FROM novel_chapters WHERE novel_id=? ORDER BY idx').all(n.id);
  const prog = db.prepare('SELECT chapter_id FROM novel_progress WHERE user_id=? AND novel_id=?').get(req.userId, n.id);
  res.json({ novel: n, chapters, last_chapter: prog ? prog.chapter_id : null });
});
router.get('/:id/chapter/:cid', (req, res) => {
  const ch = db.prepare('SELECT * FROM novel_chapters WHERE id=? AND novel_id=?').get(req.params.cid, req.params.id);
  if (!ch) return res.status(404).json({ msg: '章节不存在' });
  db.prepare('INSERT INTO novel_progress (user_id, novel_id, chapter_id, updated_at) VALUES (?,?,?,?) ON CONFLICT(user_id, novel_id) DO UPDATE SET chapter_id=excluded.chapter_id, updated_at=excluded.updated_at')
    .run(req.userId, Number(req.params.id), ch.id, Date.now());
  const sib = db.prepare('SELECT id, idx, title FROM novel_chapters WHERE novel_id=? ORDER BY idx').all(req.params.id);
  const pos = sib.findIndex(x => x.id === ch.id);
  res.json({ chapter: ch, prev: pos > 0 ? sib[pos - 1] : null, next: pos < sib.length - 1 ? sib[pos + 1] : null, total: sib.length, pos: pos + 1 });
});
/* 管理员/站长维护（role=admin/owner） */
function requireAdminRole(req, res, next) {
  const u = db.prepare('SELECT role FROM users WHERE id=?').get(req.userId);
  if (!u || (u.role !== 'admin' && u.role !== 'owner')) return res.status(403).json({ msg: '仅管理员可维护书库' });
  next();
}
router.post('/', requireAdminRole, (req, res) => {
  const title = String((req.body || {}).title || '').trim().slice(0, 80);
  if (!title) return res.status(400).json({ msg: '书名必填' });
  const info = db.prepare('INSERT INTO novels (title, author, intro, status, created_at) VALUES (?,?,?,?,?)')
    .run(title, String((req.body || {}).author || '').slice(0, 40), String((req.body || {}).intro || '').slice(0, 500), 'ongoing', Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid) });
});
router.post('/:id/chapters', requireAdminRole, (req, res) => {
  const n = db.prepare('SELECT id FROM novels WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ msg: '小说不存在' });
  const title = String((req.body || {}).title || '').slice(0, 120);
  const content = String((req.body || {}).content || '');
  if (!content) return res.status(400).json({ msg: '章节内容必填' });
  const mx = db.prepare('SELECT COALESCE(MAX(idx),0) m FROM novel_chapters WHERE novel_id=?').get(n.id).m;
  const info = db.prepare('INSERT INTO novel_chapters (novel_id, idx, title, content, created_at) VALUES (?,?,?,?,?)').run(n.id, mx + 1, title, content, Date.now());
  res.json({ ok: true, id: Number(info.lastInsertRowid), idx: mx + 1 });
});

module.exports = router;
