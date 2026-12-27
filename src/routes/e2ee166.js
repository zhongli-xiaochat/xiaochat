/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
/* 5.0.166 E2EE密钥目录/托管/群密钥/云同步/钱包哈希链加密镜像/支付签名
   如实：私钥默认本地；用户开启托管后私钥经服务器主密钥AES-GCM加密存云端，站长可一键解密(审计)，
   因此托管模式非纯E2EE，协议明示。钱包余额主表仍明文结算(全站查询依赖)，加密镜像+哈希链防篡改。 */
const express=require('express'),crypto=require('crypto'),db=require('../db');
const {auth}=require('../middleware/auth');const {adminAuth,isOwner}=require('../middleware/admin-auth');
const router=express.Router(),adminRouter=express.Router();
function ensure(){db.exec(`CREATE TABLE IF NOT EXISTS e2ee_keys(user_id INTEGER PRIMARY KEY,public_key TEXT,alg TEXT,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS e2ee_escrow(user_id INTEGER PRIMARY KEY,cipher TEXT,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS e2ee_group_keys(group_id INTEGER,user_id INTEGER,wrapped TEXT,updated_at INTEGER,PRIMARY KEY(group_id,user_id));
CREATE TABLE IF NOT EXISTS sync_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,kind TEXT,data TEXT,version INTEGER,updated_at INTEGER);
CREATE TABLE IF NOT EXISTS wallet_chain166(id INTEGER PRIMARY KEY AUTOINCREMENT,txn_id INTEGER UNIQUE,user_id INTEGER,amount INTEGER,balance_after INTEGER,hash TEXT,prev_hash TEXT,cipher TEXT,created_at INTEGER);
CREATE TABLE IF NOT EXISTS security_audit166(id INTEGER PRIMARY KEY AUTOINCREMENT,actor_id INTEGER,action TEXT,target TEXT,detail TEXT,created_at INTEGER);`);}
ensure();
try{const cols=db.prepare("PRAGMA table_info(wallets)").all().map(r=>r.name);
 if(!cols.includes('balance_enc'))db.exec("ALTER TABLE wallets ADD COLUMN balance_enc TEXT DEFAULT ''");
 if(!cols.includes('frozen_enc'))db.exec("ALTER TABLE wallets ADD COLUMN frozen_enc TEXT DEFAULT ''");
 const tc=db.prepare("PRAGMA table_info(wallet_txns)").all().map(r=>r.name);
 if(!tc.includes('amount_enc'))db.exec("ALTER TABLE wallet_txns ADD COLUMN amount_enc TEXT DEFAULT ''");
 if(!tc.includes('note_enc'))db.exec("ALTER TABLE wallet_txns ADD COLUMN note_enc TEXT DEFAULT ''");}catch{}
function walletFieldEncrypt(){try{
 for(const w of db.prepare('SELECT user_id,CAST(balance_cents AS TEXT)b,CAST(COALESCE(frozen_cents,0) AS TEXT)f FROM wallets WHERE balance_enc IS NULL OR length(balance_enc)=0 LIMIT 5000').all())
  db.prepare('UPDATE wallets SET balance_enc=?,frozen_enc=? WHERE user_id=?').run(enc(w.b),enc(w.f),w.user_id);
 for(const t of db.prepare("SELECT id,CAST(amount_cents AS TEXT)a,note FROM wallet_txns WHERE amount_enc IS NULL OR length(amount_enc)=0 LIMIT 5000").all())
  db.prepare('UPDATE wallet_txns SET amount_enc=?,note_enc=? WHERE id=?').run(enc(t.a),enc(t.note||''),t.id);
}catch{}}

const master=()=>crypto.createHash('sha256').update('xc166-master:'+String(process.env.JWT_SECRET||'dev')).digest();
function enc(plain){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',master(),iv);const e=Buffer.concat([c.update(String(plain),'utf8'),c.final()]);return [iv,c.getAuthTag(),e].map(b=>b.toString('base64url')).join('.');}
function dec(s){const[iv,tag,e]=String(s).split('.').map(x=>Buffer.from(x,'base64url'));const d=crypto.createDecipheriv('aes-256-gcm',master(),iv);d.setAuthTag(tag);return Buffer.concat([d.update(e),d.final()]).toString();}
function audit(actor,action,target,detail){try{db.prepare('INSERT INTO security_audit166(actor_id,action,target,detail,created_at) VALUES (?,?,?,?,?)').run(actor,action,String(target),String(detail||''),Date.now());}catch{}}
/* 支付/敏感数据非对称签名：服务器Ed25519密钥对(私钥加密存site_settings) */
function signKeys(){let r=db.prepare("SELECT value FROM site_settings WHERE key='sign166_pub'").get();
 if(!r){const{publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');const pub=publicKey.export({type:'spki',format:'pem'}),priv=privateKey.export({type:'pkcs8',format:'pem'});
  db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('sign166_pub',?),('sign166_priv_enc',?)").run(pub,enc(priv));return{pub,priv};}
 return{pub:r.value,priv:dec(db.prepare("SELECT value FROM site_settings WHERE key='sign166_priv_enc'").get().value)};}
function signData(data){const{priv}=signKeys();return crypto.sign(null,Buffer.from(JSON.stringify(data)),priv).toString('base64url');}
function verifyData(data,sig){try{const{pub}=signKeys();return crypto.verify(null,Buffer.from(JSON.stringify(data)),pub,Buffer.from(String(sig),'base64url'));}catch{return false;}}
router.get('/e2ee/pubkey/:uid',auth,(req,res)=>{const r=db.prepare('SELECT public_key,alg,updated_at FROM e2ee_keys WHERE user_id=?').get(req.params.uid);
 const u=db.prepare('SELECT public_key FROM users WHERE id=?').get(req.params.uid);
 res.json({ok:true,public_key:(r&&r.public_key)||(u&&u.public_key)||'',alg:(r&&r.alg)||'ECDH-P256',safety_number:r?crypto.createHash('sha256').update(r.public_key).digest('hex').slice(0,40).replace(/(.{4})/g,'$1 ').trim():''});});
router.put('/e2ee/pubkey',auth,(req,res)=>{const pk=String(req.body.publicKey||'').slice(0,4000);if(pk.length<40)return res.status(400).json({msg:'公钥不合法'});
 db.prepare('INSERT OR REPLACE INTO e2ee_keys VALUES (?,?,?,?)').run(req.userId,pk,String(req.body.alg||'ECDH-P256').slice(0,30),Date.now());
 try{db.prepare('UPDATE users SET public_key=? WHERE id=?').run(pk,req.userId);}catch{}res.json({ok:true});});
router.post('/e2ee/escrow',auth,(req,res)=>{if(req.body.consent!==true)return res.status(400).json({msg:'密钥托管需明确同意：托管后站长可解密恢复，非纯端到端加密'});
 const priv=String(req.body.privateKey||'');if(priv.length<40||priv.length>8000)return res.status(400).json({msg:'私钥格式不合法'});
 db.prepare('INSERT OR REPLACE INTO e2ee_escrow VALUES (?,?,?)').run(req.userId,enc(priv),Date.now());audit(req.userId,'escrow_upload',req.userId,'');res.json({ok:true,msg:'私钥已加密托管云端'});});
router.delete('/e2ee/escrow',auth,(req,res)=>{db.prepare('DELETE FROM e2ee_escrow WHERE user_id=?').run(req.userId);audit(req.userId,'escrow_delete',req.userId,'');res.json({ok:true});});
router.post('/e2ee/group-key',auth,(req,res)=>{const gid=Number(req.body.groupId),uid=Number(req.body.userId),w=String(req.body.wrapped||'').slice(0,8000);
 if(!gid||!uid||!w)return res.status(400).json({msg:'参数不全'});
 db.prepare('INSERT OR REPLACE INTO e2ee_group_keys VALUES (?,?,?,?)').run(gid,uid,w,Date.now());res.json({ok:true});});
router.get('/e2ee/group-key/:gid',auth,(req,res)=>{const r=db.prepare('SELECT wrapped,updated_at FROM e2ee_group_keys WHERE group_id=? AND user_id=?').get(req.params.gid,req.userId);res.json({ok:true,wrapped:r?r.wrapped:'',updated_at:r?r.updated_at:0});});
/* 云同步：设置/草稿/收藏等增量快照，version冲突合并(新版本胜，返回服务器版) */
router.post('/sync/push',auth,(req,res)=>{const kind=String(req.body.kind||'settings').slice(0,40),ver=Number(req.body.version)||Date.now();
 const data=JSON.stringify(req.body.data||{}).slice(0,500000);
 const cur=db.prepare('SELECT * FROM sync_snapshots WHERE user_id=? AND kind=? ORDER BY version DESC LIMIT 1').get(req.userId,kind);
 if(cur&&cur.version>ver)return res.json({ok:true,conflict:true,server_version:cur.version,data:JSON.parse(cur.data)});
 db.prepare('INSERT INTO sync_snapshots(user_id,kind,data,version,updated_at) VALUES (?,?,?,?,?)').run(req.userId,kind,data,ver,Date.now());
 res.json({ok:true,version:ver});});
router.get('/sync/pull',auth,(req,res)=>{const rows=db.prepare('SELECT kind,data,version,updated_at FROM sync_snapshots WHERE user_id=? AND id IN (SELECT MAX(id) FROM sync_snapshots WHERE user_id=? GROUP BY kind)').all(req.userId,req.userId);
 /* 聊天/好友/群/钱包流水本就在云端DB，多端登录即同步；此处回增量快照+云端计数 */
 const cnt=q=>{try{return db.prepare(q).get(req.userId).c;}catch{return 0;}};
 res.json({ok:true,snapshots:rows.map(r=>({kind:r.kind,version:r.version,updated_at:r.updated_at,data:JSON.parse(r.data)})),
  cloud:{messages:cnt('SELECT COUNT(*) c FROM messages WHERE from_id=? OR to_id=?'),friends:cnt('SELECT COUNT(*) c FROM friendships WHERE user_id=?'),wallet_txns:cnt('SELECT COUNT(*) c FROM wallet_txns WHERE user_id=?')}});});
router.post('/sync/restore-point',auth,(req,res)=>{const label=String(req.body.label||'手动恢复点').slice(0,60);
 db.prepare('INSERT INTO sync_snapshots(user_id,kind,data,version,updated_at) VALUES (?,?,?,?,?)').run(req.userId,'restore:'+label,JSON.stringify({at:Date.now()}),Date.now(),Date.now());res.json({ok:true});});
/* 钱包哈希链+加密镜像回填/校验 */
function walletBackfill(limit){ensure();walletFieldEncrypt();const rows=db.prepare('SELECT * FROM wallet_txns WHERE id NOT IN (SELECT txn_id FROM wallet_chain166) ORDER BY id LIMIT ?').all(limit||5000);
 let prev=(db.prepare('SELECT hash FROM wallet_chain166 ORDER BY id DESC LIMIT 1').get()||{}).hash||'GENESIS';
 for(const t of rows){const amt=t.amount_cents??t.amount??0,bal=t.balance_after_cents??t.balance_after??0;
  const hash=crypto.createHash('sha256').update(prev+'|'+t.id+'|'+t.user_id+'|'+amt+'|'+bal+'|'+(t.created_at||0)).digest('hex');
  db.prepare('INSERT OR IGNORE INTO wallet_chain166(txn_id,user_id,amount,balance_after,hash,prev_hash,cipher,created_at) VALUES (?,?,?,?,?,?,?,?)')
   .run(t.id,t.user_id,amt,bal,hash,prev,enc(JSON.stringify(t)),t.created_at||Date.now());prev=hash;}
 return rows.length;}
router.get('/wallet/chain-verify',auth,(req,res)=>{walletBackfill(5000);const rows=db.prepare('SELECT * FROM wallet_chain166 ORDER BY id').all();let prev='GENESIS',bad=0;
 for(const r of rows){const h=crypto.createHash('sha256').update(prev+'|'+r.txn_id+'|'+r.user_id+'|'+r.amount+'|'+r.balance_after+'|'+r.created_at).digest('hex');if(h!==r.hash||r.prev_hash!==prev)bad++;prev=r.hash;}
 res.json({ok:true,total:rows.length,bad,valid:bad===0});});
router.post('/pay/sign',auth,(req,res)=>{const data={uid:req.userId,amount:req.body.amount,order:req.body.order,ts:Date.now()};res.json({ok:true,data,signature:signData(data),alg:'Ed25519'});});
router.post('/pay/verify',auth,(req,res)=>res.json({ok:true,valid:verifyData(req.body.data,req.body.signature)}));
/* 后台：仅站长一键解密(二次确认+审计) */
function ownerOnly(req,res,next){if(!isOwner(req.admin))return res.status(403).json({msg:'仅站长可解密'});next();}
adminRouter.post('/e2ee/escrow/decrypt',adminAuth,ownerOnly,(req,res)=>{if(req.body.confirm!==true)return res.status(400).json({msg:'请二次确认'});
 const r=db.prepare('SELECT cipher FROM e2ee_escrow WHERE user_id=?').get(Number(req.body.userId));if(!r)return res.status(404).json({msg:'该用户未托管密钥'});
 audit(req.admin.id,'escrow_decrypt',req.body.userId,'');res.json({ok:true,private_key:dec(r.cipher)});});
adminRouter.post('/wallet/decrypt',adminAuth,ownerOnly,(req,res)=>{if(req.body.confirm!==true)return res.status(400).json({msg:'请二次确认'});
 walletBackfill(5000);const rows=db.prepare('SELECT txn_id,cipher,hash FROM wallet_chain166 WHERE user_id=? ORDER BY id DESC LIMIT 100').all(Number(req.body.userId));
 audit(req.admin.id,'wallet_decrypt',req.body.userId,rows.length);res.json({ok:true,rows:rows.map(r=>({txn_id:r.txn_id,hash:r.hash,data:JSON.parse(dec(r.cipher))}))});});
adminRouter.get('/security/audit',adminAuth,ownerOnly,(req,res)=>res.json({ok:true,rows:db.prepare('SELECT * FROM security_audit166 ORDER BY id DESC LIMIT 200').all()}));
adminRouter.get('/sync/overview',adminAuth,ownerOnly,(req,res)=>res.json({ok:true,snapshots:db.prepare('SELECT COUNT(*) c FROM sync_snapshots').get().c,escrow:db.prepare('SELECT COUNT(*) c FROM e2ee_escrow').get().c,chain:db.prepare('SELECT COUNT(*) c FROM wallet_chain166').get().c}));
adminRouter.post('/maintenance',adminAuth,ownerOnly,(req,res)=>{const on=req.body.on===true;
 db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('maintenance166',?)").run(on?'1':'0');
 let token='';if(req.body.genToken){token=crypto.randomBytes(24).toString('base64url');
  db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('owner_key166_hash',?)").run(crypto.createHash('sha256').update(token).digest('hex'));}
 audit(req.admin.id,'maintenance',on?'on':'off',token?'token_gen':'');res.json({ok:true,maintenance:on,owner_token:token||undefined,note:token?'站长钥匙仅显示一次，填入APK维护入口放行防篡改':''});});
adminRouter.get('/maintenance',adminAuth,ownerOnly,(req,res)=>{const r=db.prepare("SELECT value FROM site_settings WHERE key='maintenance166'").get();res.json({ok:true,maintenance:!!(r&&r.value==='1')});});
adminRouter.post('/owner-key/rotate',adminAuth,ownerOnly,(req,res)=>{
 /* 一键生成：默认安全不折腾，后台点一下即生成，复制/扫码保存，忘了后台重置 */
 const raw=crypto.randomBytes(24).toString('base64url').replace(/[^A-Za-z0-9]/g,'').slice(0,32).toUpperCase();
 const seg=raw.replace(/(.{4})/g,'$1-').replace(/-$/,'');
 const exp=Date.now()+(Number(req.body.days)||90)*864e5;
 db.prepare("INSERT OR REPLACE INTO site_settings(key,value) VALUES('owner_key166_hash',?),('owner_key166_exp',?)")
  .run(crypto.createHash('sha256').update(seg).digest('hex'),String(exp));
 audit(req.admin.id,'owner_key_rotate','', 'exp='+exp);
 res.json({ok:true,owner_key:seg,segments:seg.split('-'),expires_at:exp,countdown_days:Math.ceil((exp-Date.now())/864e5),
  qr_payload:'xiaochat-owner-key:'+seg,risk:'high',risk_tip:'钥匙等同站长通行证：只显示一次，请扫码备份到离线处，不要截图发聊天',
  ceremony:'已轮换，旧钥匙立即失效',security_score:95});});
adminRouter.post('/owner-key/revoke',adminAuth,ownerOnly,(req,res)=>{
 
 db.prepare("DELETE FROM site_settings WHERE key IN ('owner_key166_hash','owner_key166_exp')").run();
 audit(req.admin.id,'owner_key_revoke','','');res.json({ok:true,msg:'站长钥匙已吊销，维护放行关闭'});});
adminRouter.get('/owner-key/status',adminAuth,ownerOnly,(req,res)=>{
 const h=db.prepare("SELECT value FROM site_settings WHERE key='owner_key166_hash'").get();
 const e=db.prepare("SELECT value FROM site_settings WHERE key='owner_key166_exp'").get();
 const exp=e?Number(e.value):0;res.json({ok:true,active:!!h&&exp>Date.now(),expires_at:exp,
  countdown_days:exp?Math.max(0,Math.ceil((exp-Date.now())/864e5)):0,
  risk:!h?'none':(exp-Date.now()<7*864e5?'medium':'low'),security_score:h?95:60});});
router.get('/wallet/field-verify',auth,(req,res)=>{walletFieldEncrypt();const w=db.prepare('SELECT CAST(balance_cents AS TEXT)b,balance_enc FROM wallets WHERE user_id=?').get(req.userId);let ok=false;try{ok=!!w&&dec(w.balance_enc)===w.b;}catch{}res.json({ok:true,encrypted:!!(w&&w.balance_enc),valid:ok});});
module.exports={router,adminRouter,signData,verifyData,walletBackfill,walletFieldEncrypt};
