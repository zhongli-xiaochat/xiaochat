/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
// 官方认证（仿抖音）：个人认证=金色徽章，企业/机构认证=蓝色徽章；每人最多 2 个，后台审核通过才生效
// 第 15 轮（G 项）：申请补材料字段（认证名称/真实姓名/手机号/证件图/营业执照/认证说明/账号链接/驳回原因）
// + 新制申请必填校验与 pending 唯一 + 《官方认证协议》全文接口
const express = require('express');
const db = require('../db');
const { auth } = require('../middleware/auth');
const router = express.Router();
router.use(auth);
const KINDS = {
  personal: { color: 'gold', name: '个人认证' },
  official: { color: 'blue', name: '企业/机构认证' },
};
const addCol = (t, c, def) => { try { db.prepare(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`).run(); } catch {} };
addCol('verify_apps', 'cert_name', "TEXT DEFAULT ''");     // 认证名称
addCol('verify_apps', 'real_name', "TEXT DEFAULT ''");     // 真实姓名 / 企业负责人
addCol('verify_apps', 'phone', "TEXT DEFAULT ''");         // 联系手机号
addCol('verify_apps', 'doc_url', "TEXT DEFAULT ''");       // 证件图
addCol('verify_apps', 'license_url', "TEXT DEFAULT ''");   // 营业执照图（可选）
addCol('verify_apps', 'intro', "TEXT DEFAULT ''");         // 认证说明
addCol('verify_apps', 'account_link', "TEXT DEFAULT ''");  // 官方账号链接
addCol('verify_apps', 'reject_reason', "TEXT DEFAULT ''"); // 驳回原因（后台审核写入）

function myBadges(uid) {
  return db.prepare('SELECT id, kind, color, label FROM verifications WHERE user_id=? ORDER BY id').all(uid);
}
router.get('/me', (req, res) => {
  res.json({
    badges: myBadges(req.userId),
    apps: db.prepare('SELECT * FROM verify_apps WHERE user_id=? ORDER BY id DESC').all(req.userId),
  });
});
router.post('/apply', (req, res) => {
  if (!require('../utils/vip').canUse(req.userId, 'verify')) return res.status(403).json({ msg: '你的认证申请功能已被管理员限制' });
  const kind = String(req.body.kind || '');
  const def = KINDS[kind];
  if (!def) return res.status(400).json({ msg: '认证类型不正确' });
  // 新制申请：带了任一材料字段即按新制校验；纯旧字段（kind/label/reason）走旧流程保持兼容
  const certName = String(req.body.cert_name || '').trim().slice(0, 40);
  const realName = String(req.body.real_name || '').trim().slice(0, 40);
  const phone = String(req.body.phone || '').trim().slice(0, 20);
  const docUrl = String(req.body.doc_url || '').trim().slice(0, 500);
  const licenseUrl = String(req.body.license_url || '').trim().slice(0, 500);
  const intro = String(req.body.intro || '').trim().slice(0, 500);
  const accountLink = String(req.body.account_link || '').trim().slice(0, 300);
  const isNewStyle = !!(certName || realName || phone || docUrl || licenseUrl || intro || accountLink);
  let label = String(req.body.label || '').trim().slice(0, 24);
  if (isNewStyle) {
    if (!certName) return res.status(400).json({ msg: '请填写认证名称' });
    if (!realName) return res.status(400).json({ msg: '请填写真实姓名或负责人姓名' });
    if (!phone) return res.status(400).json({ msg: '请填写联系手机号' });
    if (!intro) return res.status(400).json({ msg: '请填写认证说明' });
    if (!docUrl && !licenseUrl) return res.status(400).json({ msg: '请至少上传一张材料图（证件或营业执照）' });
    if (!label) label = certName.slice(0, 24);
    // 每人只许 1 条新制 pending 申请（旧存量申请 cert_name 为空，不拦）
    const newPending = db.prepare("SELECT COUNT(*) c FROM verify_apps WHERE user_id=? AND status='pending' AND cert_name<>''").get(req.userId).c;
    if (newPending >= 1) return res.status(400).json({ msg: '你已有一条认证申请正在审核中，请等待审核结果' });
  }
  if (!label) return res.status(400).json({ msg: '请填写认证头衔，如：美食博主 / XX公司官方账号' });
  const owned = db.prepare('SELECT COUNT(*) c FROM verifications WHERE user_id=?').get(req.userId).c;
  const pending = db.prepare("SELECT COUNT(*) c FROM verify_apps WHERE user_id=? AND status='pending'").get(req.userId).c;
  if (owned + pending >= 2) return res.status(400).json({ msg: '每个用户最多拥有 2 个官方认证，你已达上限' });
  const dupKind = db.prepare('SELECT id FROM verifications WHERE user_id=? AND kind=?').get(req.userId, kind);
  if (dupKind) return res.status(400).json({ msg: '你已经有这个类型的认证了' });
  const info = db.prepare(`INSERT INTO verify_apps(user_id, kind, color, label, reason, status, created_at,
      cert_name, real_name, phone, doc_url, license_url, intro, account_link)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(req.userId, kind, def.color, label, String(req.body.reason || intro || '').slice(0, 300), 'pending', Date.now(),
      certName, realName, phone, docUrl, licenseUrl, intro, accountLink);
  res.json({ ok: true, id: Number(info.lastInsertRowid), msg: '已提交，等待后台审核' });
});
router.delete('/badge/:id', (req, res) => {
  db.prepare('DELETE FROM verifications WHERE id=? AND user_id=?').run(req.params.id, req.userId);
  res.json({ ok: true });
});

/* ---------- 《官方认证协议》全文 ---------- */
const PROTOCOL_BODY = `
<h4>第一条 定义</h4>
<p>1.1 本协议由申请方（下称"您"）与小聊 XiaoChat 平台运营方（下称"平台"）订立，适用于您在小聊平台申请、使用官方认证标识的全部行为。</p>
<p>1.2 "官方认证"指平台对账号主体身份或资质审核确认后，授予的专属认证标识及相应权益。认证仅表明平台在审核时点对您提交材料的核验结果，不构成平台对您经营行为、内容质量或信用状况的担保。</p>
<h4>第二条 认证类型</h4>
<p>2.1 个人认证：面向创作者、达人及具有特定领域身份的个人用户，授予个人认证标识。</p>
<p>2.2 企业·店铺认证：面向品牌、商家、机构等经营主体，授予企业认证标识，并可关联旗舰店展示等经营类权益。</p>
<h4>第三条 申请条件与材料真实性</h4>
<p>3.1 您应具备与所申请认证类型相符的真实身份或合法资质，账号状态正常且无严重违规记录。</p>
<p>3.2 您提交的认证名称、真实姓名或负责人信息、联系电话、证件、营业执照、认证说明等全部材料必须真实、合法、有效、完整。材料真实性责任由您自行承担；因材料虚假、冒用他人身份或资质引发的全部法律责任与损失由您承担，平台有权依法向您追偿。</p>
<h4>第四条 审核流程</h4>
<p>4.1 平台将在收到完整申请材料后 3 个工作日内完成审核，并通过站内通知告知审核结果。</p>
<p>4.2 材料不完整或不符合要求的，平台可驳回申请并说明原因；您可补充材料后重新提交。</p>
<h4>第五条 认证权益</h4>
<p>通过审核的认证账号可享有：专属认证标识展示、官方话题参与与创建、公告推送、旗舰店展示（限企业·店铺认证）、优先客服等权益。具体权益以平台届时实际提供的功能为准，平台可基于运营需要调整权益内容并公告。</p>
<h4>第六条 义务与禁止行为</h4>
<p>您承诺并不得实施下列行为：（一）冒充他人或虚构身份、资质申请认证；（二）利用认证标识进行虚假宣传、欺诈或误导用户；（三）出售、出租、转让、借用认证账号或认证标识；（四）伪造、变造、仿冒平台认证标识；（五）发布违法违规内容或从事其他违反法律法规及平台规则的行为。</p>
<h4>第七条 平台管理权</h4>
<p>7.1 平台有权对已认证账号进行不定期复核，要求您补充或更新材料。</p>
<p>7.2 出现下列情形之一的，平台有权视情节暂停或撤销认证，且不承担违约责任：（一）提交虚假材料或冒用他人身份、资质；（二）认证主体变更、资质失效或经营状态异常；（三）账号发生买卖、转让或违规使用认证标识；（四）严重违反平台规则或法律法规；（五）其他平台有合理理由认为应当暂停或撤销的情形。</p>
<h4>第八条 标识使用规范</h4>
<p>您应按平台规范使用认证标识，不得自行修改标识的样式、颜色、比例或构成元素，不得在站外以平台名义冒用认证标识进行宣传、背书或经营活动，不得使公众误认为您的站外行为与平台存在关联或经平台认可。</p>
<h4>第九条 个人信息与材料保管</h4>
<p>9.1 您提交的证件、营业执照等申请材料仅用于认证审核与后续复核，平台不会将其用于与认证无关的目的。</p>
<p>9.2 材料保存期限：审核通过的，保存至认证失效后 1 年删除；审核未通过的，自审核结果作出之日起 90 天内删除。</p>
<p>9.3 平台对申请材料采取访问控制等安全措施，仅授权审核相关人员在必要范围内访问，防止材料泄露、篡改或丢失。</p>
<h4>第十条 未成年人</h4>
<p>未满 18 周岁的用户不得申请企业·店铺等经营类认证；未成年人申请个人认证的，应事先取得其监护人的同意，并在监护人指导下使用认证功能。</p>
<h4>第十一条 知识产权</h4>
<p>认证标识及其图形组件、字体、设计等知识产权归平台所有。本协议项下授权仅限您在站内按照平台规范使用认证标识，不构成任何知识产权的转让；未经平台书面许可，您不得复制、改编、注册或以其他方式使用上述标识及组件。</p>
<h4>第十二条 账号注销</h4>
<p>您注销账号的，认证自注销时即时失效，认证标识与相关权益同步终止；您的申请材料将按照本协议第九条约定的保管期限处理，期限届满后删除。</p>
<h4>第十三条 免责</h4>
<p>因不可抗力、网络故障、第三方原因或您自身原因导致的认证服务中断、标识展示异常等，平台在法律允许范围内不承担责任；认证账号发布的内容及经营行为由账号主体自行负责，平台不对认证账号与第三方之间的交易或纠纷承担担保责任。</p>
<h4>第十四条 申诉</h4>
<p>您对审核结果、暂停或撤销决定有异议的，可在收到通知之日起 7 个工作日内通过站内官方客服入口提交申诉并附相关证明材料；平台将在收到申诉后 7 个工作日内反馈处理结果。</p>
<h4>第十五条 协议变更</h4>
<p>平台可根据法律法规及运营需要修订本协议，修订内容将通过站内公告通知。修订生效后您继续使用认证功能的，视为接受修订后的协议；如您不同意修订，可停止使用认证功能或申请取消认证。</p>
<h4>第十六条 法律适用</h4>
<p>本协议的订立、履行与解释适用中华人民共和国法律。因本协议产生的争议，双方应友好协商解决；协商不成的，任何一方可依法向有管辖权的人民法院提起诉讼。</p>
<p style="color:#999;">运营方：小聊 XiaoChat 平台运营方</p>`;
router.get('/protocol', (req, res) => {
  res.json({ title: '官方认证协议', version: 'V1.0', body: PROTOCOL_BODY });
});
module.exports = router;
module.exports.myBadges = myBadges;
