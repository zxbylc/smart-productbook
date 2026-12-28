'use strict';
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { ZipArchive } = require('archiver');
const Fastify = require('fastify');
const cookie = require('@fastify/cookie');
const multipart = require('@fastify/multipart');
const { same: sameAccount, norm: normAccount } = require('./lib/account-key.cjs');
const { createPermissionStore, norm } = require('./lib/perm.cjs');

const Database = require('./lib/sqlite.cjs');
const ROOT = __dirname;
const HOST = '127.0.0.1';
const PORT = Number(process.env.PRODUCTBOOK_PORT || 3186);
const ORIGIN = 'http://' + HOST + ':' + PORT;
if (!Number.isInteger(PORT) || PORT < 1024 || PORT > 65535) throw Error('端口无效');
const DATA_DIR = path.resolve(process.env.PRODUCTBOOK_HOME || path.join(os.homedir(), '.smart-productbook'));
const DB_PATH = path.join(DATA_DIR, 'catalog.sqlite');
const STORE_DIR = path.join(DATA_DIR, 'store');
const PUBLIC_DIR = path.join(ROOT,'public');
const MOBILE_BOOK_DIR = path.join(ROOT,'packages','mobile-reader','dist');
const OCCT_DIR = path.dirname(require.resolve('occt-import-js'));
const LOCAL = 'local';
const bootLog = console.info;
fs.mkdirSync(STORE_DIR,{recursive:true});
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 8000');
db.pragma('foreign_keys = ON');
if (db.pragma('user_version')[0].user_version === 0) {
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(ROOT,'lib','schema.sql'),'utf8'));
    if (process.env.PRODUCTBOOK_EMPTY !== '1') require('./lib/demo.cjs')(db, STORE_DIR);
    db.exec('PRAGMA user_version = 1');
  })();
}
const permStore = createPermissionStore({ dbPath:path.join(DATA_DIR,'permissions.sqlite') });
permStore.addAdmin(LOCAL, 'platform');
const org = permStore.getOrg('local') || permStore.createOrg({ id:'local', name:'本地工作室', ownerAccount:LOCAL, source:'platform' });
if (!permStore.getOrgLibrary(org.id)) permStore.setOrgLibrary(org.id, LOCAL, LOCAL);
permStore.ensureDefaultProject({ orgId:org.id, name:'产品库', code:'MAIN', ownerAccount:LOCAL, libraryAccount:LOCAL });
const profile = { account:LOCAL, nickname:'本地用户', role:'admin', status:'active' };
const accountStore = {
  list: () => [profile], find: a => sameAccount(a,LOCAL) ? profile : undefined,
  exists: a => sameAccount(a, LOCAL)
};
const tenant = {
  DEFAULT_ACCOUNT: LOCAL, STORAGE_ROOT: DATA_DIR, STORE_DIR,
  dbFor(account) {
    if (!sameAccount(account,LOCAL)) throw Error('本机只有一个工作区');
    return db;
  },
  currentAccount: () => LOCAL, listAccounts: () => [LOCAL],
  enterAccount(account) { this.dbFor(account); },
  readReleases: () => [], hasReleaseFor: () => false
};
function localUser() { return { user: LOCAL, role:'admin', local:true }; }
function localSync() { return { ok:true, running:false, local:true }; }
const SHARED_DIR = path.join(DATA_DIR,'shared');
const SHARED_FILE = path.join(SHARED_DIR, 'shared.json');
function readSharedItems() {
  try {
    const a = JSON.parse(fs.readFileSync(SHARED_FILE, 'utf8'));
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}
function writeSharedItems(list) {
  try { fs.mkdirSync(SHARED_DIR, { recursive: true }); } catch {}
  try { if (fs.existsSync(SHARED_FILE)) fs.copyFileSync(SHARED_FILE, SHARED_FILE + '.bak-' + Date.now()); } catch {}
  /* 旧记录在下一次写入时补齐新字段并落盘（迁移幂等）。 */
  const normalized = (Array.isArray(list) ? list : []).map(normalizeShare).map((it) => {
    if (it && !it.scopePath) { try { it.scopePath = shareScopePathOf(it); } catch { /* ignore */ } }
    return it;
  });
  fs.writeFileSync(SHARED_FILE, JSON.stringify(normalized, null, 2), 'utf8');
}
function sharedId() { return 'sh_' + crypto.randomBytes(6).toString('hex'); }

function sharedViewer(req) { return { account:LOCAL, nickname:profile.nickname, org:req.permOrg }; }
function sharedProductsOf(scopeType, scopeId) {
  try {
    if (scopeType === 'product') {
      return db.prepare('SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE id=?').all(scopeId);
    }
    if (scopeType === 'category') {
      const ids = db.prepare(`WITH RECURSIVE sub(id) AS (
        SELECT id FROM categories WHERE id=?
        UNION ALL SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
      ) SELECT id FROM sub`).all(scopeId).map((r) => r.id);
      if (!ids.length) return [];
      return db.prepare('SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE categoryId IN (' + ids.map(() => '?').join(',') + ')').all(...ids);
    }
    return db.prepare('SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products').all();
  } catch { return []; }
}
function sharedScopeName(scopeType, scopeId) {
  try {
    if (scopeType === 'product') { const r = db.prepare('SELECT name FROM products WHERE id=?').get(scopeId); return r ? r.name : ''; }
    if (scopeType === 'category') { const r = db.prepare('SELECT name FROM categories WHERE id=?').get(scopeId); return r ? r.name : ''; }
  } catch {}
  return scopeType === 'all' ? '全部产品' : '';
}
function now() { return Date.now(); }
function rid(prefix) { return prefix + crypto.randomBytes(12).toString('hex'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function json(res, status, body) { res.code(status).send(body); }
function safeText(v) { return typeof v === 'string' ? v : ''; }
function parseTags(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  return String(v || '').split(/[,，]/).map((x) => x.trim()).filter(Boolean);
}

function mimeOfExt(ext) {
  const map = {
    '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
    '.pdf': 'application/pdf',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    '.zip': 'application/zip',
    '.txt': 'text/plain; charset=utf-8',
  };
  return map[ext.toLowerCase()] || 'application/octet-stream';
}

function extOf(name, mime) {
  let ext = path.extname(name || '').toLowerCase();
  if (ext) return ext;
  if (mime === 'image/png') return '.png';
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'application/pdf') return '.pdf';
  return '.bin';
}

function checkStorageQuota() { return null; }
const reservedBytes=new Map();
function reserveUpload(bytes){
  const account=tenant.currentAccount('');
  const key=String(account||'').trim().toLowerCase();
  const denied=checkStorageQuota(bytes,account);
  if(denied)throw Object.assign(Error(denied.error),{statusCode:denied.statusCode});
  reservedBytes.set(key,(reservedBytes.get(key)||0)+bytes);
  return ()=>{
    const left=reservedBytes.get(key)-bytes;
    if(left>0)reservedBytes.set(key,left);
    else reservedBytes.delete(key);
  };
}
async function verifyUpload(file,size,sha){
  const stat=await fsp.lstat(file);
  if(!stat.isFile())throw Error('附件路径不是普通文件');
  if(stat.size!==size)return false;
  const hash=crypto.createHash('sha256');
  for await(const buf of fs.createReadStream(file))hash.update(buf);
  return hash.digest('hex')===sha && stat;
}
function sameUpload(file,stat){
  const latest=fs.lstatSync(file,{throwIfNoEntry:false});
  return !!latest && latest.isFile() && latest.dev===stat.dev && latest.ino===stat.ino &&
    latest.size===stat.size && latest.mtimeMs===stat.mtimeMs && latest.ctimeMs===stat.ctimeMs;
}
// Finish all async work before opening the SQLite savepoint. A failed insert
// cannot publish an orphan, and a failed rename rolls the row back.
async function publishUpload(tmp,abs,size,sha,insert){
  const staged=await verifyUpload(tmp,size,sha);
  if(!staged)throw Error('附件写入校验失败，请重试');
  let reuse=false;
  // A second upload can publish the same content during the asynchronous read.
  for(let attempt=0;;attempt++){
    let seen;
    try{seen=await fsp.lstat(abs);reuse=await verifyUpload(abs,size,sha);}
    catch(e){if(e.code!=='ENOENT')throw e;reuse=false;seen=null;}
    if(seen?sameUpload(abs,reuse||seen):!fs.existsSync(abs))break;
    if(attempt>=2)throw Error('附件已变化，请重试');
  }
  if(!sameUpload(tmp,staged))throw Error('暂存附件已变化，请重试');
  const damaged=tmp+'.damaged';
  let linked=false,published=null;
  db.exec('SAVEPOINT publish_asset');
  try{
    insert();
    if(reuse){
      if(!sameUpload(abs,reuse))throw Error('原附件已变化，请重试');
      fs.unlinkSync(tmp);
    }else{
      // Preserve unexpected pre-existing content before atomic repair.
      if(fs.existsSync(abs)){
        if(!fs.lstatSync(abs).isFile())throw Error('附件路径已变化');
        fs.linkSync(abs,damaged);
        linked=true;
      }
      fs.renameSync(tmp,abs);
      published=fs.lstatSync(abs);
    }
    db.exec('RELEASE publish_asset');
  }catch(e){
    let rolledBack=false;
    try{
      db.exec('ROLLBACK TO publish_asset; RELEASE publish_asset');
      rolledBack=true;
    }catch(rollbackError){
      console.warn('[upload] 未确认数据库回退，保留附件',rollbackError.message);
    }
    try{
      if(linked&&!published){
        // Only unlink our extra name when the original still names this inode.
        const a=fs.lstatSync(abs,{bigint:true}),b=fs.lstatSync(damaged,{bigint:true});
        if(a.isFile()&&b.isFile()&&a.ino!==0n&&a.dev===b.dev&&a.ino===b.ino&&b.nlink>1n)
          fs.unlinkSync(damaged);
      }else if(rolledBack&&published&&!linked&&published.ino===staged.ino&&
               published.dev===staged.dev&&sameUpload(abs,published)){
        // A previously missing local copy may already be referenced by another
        // tenant. Keep it on any uncertainty, including an unreadable library.
        const rel=path.relative(STORE_DIR,abs).split(path.sep).join('/');
        if(!storeRelPathIsExternal(rel)&&!storagePathReferenced(rel,[])&&sameUpload(abs,published))
          fs.unlinkSync(abs);
      }
    }catch(cleanupError){
      console.warn('[upload] 保留待核实的附件',cleanupError.message);
    }
    throw e;
  }
}
async function saveUpload(filePart, bucket) {
  const buf = await filePart.toBuffer();
  if (!buf.length) throw new Error('文件内容为空');
  const release=reserveUpload(buf.length);
  let tmp;
  try {
    const ext = extOf(filePart.filename || '', filePart.mimetype);
    const sha = sha256(buf);
    const rel = `${bucket}/${sha}${ext}`;
    const abs = path.join(STORE_DIR, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    tmp=path.join(path.dirname(abs),'.upload-'+crypto.randomUUID()+'.tmp');
    try{await fsp.writeFile(tmp,buf,{flag:'wx',flush:true});}
    catch(e){if(e.code==='EEXIST')tmp=null;throw e;}
    const id = rid('asset_');
    const remoteBackendId = null;
    await publishUpload(tmp,abs,buf.length,sha,()=>{
    db.prepare(
      `INSERT INTO assets(id,kind,originalName,ext,size,mime,sha256,storageRelPath,backend_id,createdAt,createdBy)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(id, bucket === 'docs' ? 'document' : bucket === 'posters' ? 'poster' : 'image', filePart.filename || `upload${ext}`, ext, buf.length, filePart.mimetype || mimeOfExt(ext), sha, rel, remoteBackendId, now(), 'web-admin');
    });
    tmp=null;
    return { id, rel, ext, size: buf.length, sha, mime: filePart.mimetype || mimeOfExt(ext), originalName: filePart.filename || `upload${ext}` };
  } finally {
    release();
    if(tmp)await fsp.unlink(tmp).catch(()=>{});
  }

}

/* 完整项目文件可能很大（整套 CAD 工程/压缩包），采用流式落盘，避免一次性读进内存。 */
async function saveProjectUpload(filePart) {
  const rawName = String(filePart.filename || '').replace(/\\/g, '/');
  const originalName = path.posix.basename(rawName).trim() || 'project-file.bin';
  const ext = extOf(originalName, filePart.mimetype);
  const dir = path.join(STORE_DIR, 'project');
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, '.upload-' + crypto.randomBytes(12).toString('hex') + ext);
  const hash = crypto.createHash('sha256');
  let size = 0;
  try {
    const meter = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    await pipeline(filePart.file, meter, fs.createWriteStream(tmp, { flags: 'wx' }));
    if (filePart.file && filePart.file.truncated) throw new Error('文件超过上传大小限制');
    if (!size) throw new Error('文件内容为空');
    const release=reserveUpload(size);
    try {
      const sha = hash.digest('hex');
      const rel = `project/${sha}${ext}`;
      const abs = path.join(STORE_DIR, rel);
      let remoteBackendId = null;

      const id = rid('asset_');
      await publishUpload(tmp,abs,size,sha,()=>{
      db.prepare(
        `INSERT INTO assets(id,kind,originalName,ext,size,mime,sha256,storageRelPath,backend_id,createdAt,createdBy)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(id, 'project', originalName, ext, size, filePart.mimetype || mimeOfExt(ext), sha, rel, remoteBackendId, now(), 'web-admin');
      });
      return { id, rel, ext, size, sha, mime: filePart.mimetype || mimeOfExt(ext), originalName };
    } finally { release(); }
  } catch (e) {
    try { await fsp.rm(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

function productRow(id) {
  const row = db.prepare(
    `SELECT p.*, c.name AS categoryName FROM products p LEFT JOIN categories c ON c.id=p.categoryId WHERE p.id=?`
  ).get(id);
  if (!row) return null;
  return row;
}

function mapPrice(r) {
  if (!r) return null;
  return {
    priceType: r.priceType,
    amountMinor: r.amountMinor === null ? null : Number(r.amountMinor),
    amountMaxMinor: r.amountMaxMinor === null ? null : Number(r.amountMaxMinor),
    currency: r.currency,
    priceUnit: r.priceUnit,
    taxInclusive: !!r.taxInclusive,
    revision: Number(r.revision),
    reason: r.reason,
    changedBy: r.changedBy,
    createdAt: Number(r.createdAt),
  };
}

function currentPrice(productId) {
  return mapPrice(db.prepare(
    `SELECT * FROM price_revisions WHERE productId=? AND isCurrent=1 ORDER BY revision DESC LIMIT 1`
  ).get(productId));
}


function publishedProductIds() {
  return new Set(db.prepare("SELECT id FROM products WHERE status='published'").all().map(row => row.id));
}
/* 优先当前主模型；否则任一成功转换且有 GLB 的版本，按 version DESC。 */
function productModel(productId) {
  const r = db.prepare(
    `SELECT id,version,engineName,engineVersion,convertStatus,isCurrent,convertedAt,glbAssetId
     FROM model_versions
     WHERE productId=? AND convertStatus='success' AND glbAssetId IS NOT NULL
     ORDER BY isCurrent DESC, version DESC LIMIT 1`
  ).get(productId);
  if (!r) return null;
  const ids = publishedProductIds();
  return {
    id: r.id,
    version: Number(r.version),
    engineName: r.engineName,
    engineVersion: r.engineVersion,
    convertStatus: r.convertStatus,
    isCurrent: !!r.isCurrent,
    convertedAt: r.convertedAt === null ? null : Number(r.convertedAt),
    glbAssetId: r.glbAssetId,
    inPublished: !!(ids && ids.has(productId)),
  };
}

/* 2026-12-20 复核整改 R16：在线三维预览的大模型保护。
 * B2-2744（534MB GLB / JSON 区块 505MB / 678,183 单三角网格）会在 data.json 生成时阻塞主线程 ~54s、
 * 内存冲到 5GB；这里按 GLB 文件大小与 JSON 区块长度做快速上限判断（不解析 JSON），超限则拒绝在线预览，
 * 仍允许下载与查看封面/资料。可用环境变量 PREVIEW_MAX_GLB_MB / PREVIEW_MAX_JSON_MB 调整。 */
const PREVIEW_MAX_GLB_BYTES = Math.max(16, Number(process.env.PREVIEW_MAX_GLB_MB || 250)) * 1048576;
const PREVIEW_MAX_JSON_BYTES = Math.max(4, Number(process.env.PREVIEW_MAX_JSON_MB || 64)) * 1048576;
function glbPreviewSupport(glbAssetId) {
  try {
    const a = glbAssetId ? db.prepare('SELECT storageRelPath,size FROM assets WHERE id=?').get(glbAssetId) : null;
    if (!a) return { supported: false, code: 'NO_GLB', reason: '没有可预览的三维模型' };
    const abs = path.join(STORE_DIR, a.storageRelPath);
    if (!fs.existsSync(abs)) return { supported: false, code: 'MISSING', reason: '模型文件缺失' };
    const size = fs.statSync(abs).size;
    let jsonBytes = 0;
    try {
      const fd = fs.openSync(abs, 'r'); const head = Buffer.alloc(20); fs.readSync(fd, head, 0, 20, 0); fs.closeSync(fd);
      if (head.readUInt32LE(0) === 0x46546C67) jsonBytes = head.readUInt32LE(12);
    } catch { /* 头读取失败按仅大小判断 */ }
    const out = { supported: true, glbBytes: size, jsonBytes };
    if (size > PREVIEW_MAX_GLB_BYTES) {
      out.supported = false; out.code = 'MODEL_FILE_TOO_LARGE';
      out.reason = '模型文件 ' + (size / 1048576).toFixed(0) + 'MB，超过在线预览上限 ' + Math.round(PREVIEW_MAX_GLB_BYTES / 1048576) + 'MB';
    } else if (jsonBytes > PREVIEW_MAX_JSON_BYTES) {
      out.supported = false; out.code = 'MODEL_JSON_TOO_LARGE';
      out.reason = '模型结构数据 ' + (jsonBytes / 1048576).toFixed(0) + 'MB（网格/节点过多），超过在线预览上限 ' + Math.round(PREVIEW_MAX_JSON_BYTES / 1048576) + 'MB';
    }
    return out;
  } catch { return { supported: false, code: 'CHECK_FAILED', reason: '预览检查失败' }; }
}
function previewSupportOf(productId) {
  try {
    const m = productModel(productId);
    if (!m || !m.glbAssetId) return { supported: false, code: 'NO_MODEL', reason: '该产品没有可预览的三维模型' };
    return Object.assign({ modelVersionId: m.id, version: m.version }, glbPreviewSupport(m.glbAssetId));
  } catch { return { supported: false, code: 'CHECK_FAILED', reason: '预览检查失败' }; }
}
/* liveGlbCache 简单 LRU 容量控制（避免超大 GLB 长期驻留内存）；默认上限 900MB。 */
const LIVE_GLB_CACHE_MAX_BYTES = Math.max(64, Number(process.env.PREVIEW_CACHE_MAX_MB || 900)) * 1048576;
function rememberLiveGlb(id, buf) {
  try {
    if (!id || !buf) return;
    liveGlbCache.delete(id);
    liveGlbCache.set(id, buf);
    let total = 0;
    for (const v of liveGlbCache.values()) total += (v && v.length) || 0;
    while (total > LIVE_GLB_CACHE_MAX_BYTES && liveGlbCache.size > 1) {
      const firstKey = liveGlbCache.keys().next().value;
      const firstVal = liveGlbCache.get(firstKey);
      liveGlbCache.delete(firstKey);
      total -= (firstVal && firstVal.length) || 0;
    }
  } catch { /* ignore */ }
}

/* ===== 项目文件（管理端整包下载） =====
 * 汇总管理员手动上传的「完整项目」文件，以及当前主模型、模型源文件、技术资料、海报与封面；
 * 文件必须在 STORE_DIR 内真实存在。客户 Sharing/DownloadPolicy 不参与此接口：它是管理端内部取数，
 * 但仍拒绝 guest 角色。完整项目资料只留在管理端，不进入客户产品书。
 */
const PROJECT_FILE_GROUPS = {
  project: { dir: '00_完整项目', label: '完整项目' },
  model: { dir: '01_三维模型', label: '三维模型' },
  source: { dir: '02_源文件', label: '源文件' },
  document: { dir: '03_技术资料', label: '技术资料' },
  poster: { dir: '04_产品海报', label: '产品海报' },
  cover: { dir: '05_封面', label: '封面图' },
};

function ensureProjectFileSchema() {
  db.exec(`CREATE TABLE IF NOT EXISTS product_project_files (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    assetId TEXT NOT NULL,
    relativePath TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL,
    createdBy TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_product_project_files_product ON product_project_files(productId)');
}

function cleanProjectPathPart(part) {
  return String(part == null ? '' : part)
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .trim()
    .replace(/[.\s]+$/g, '');
}
/** 浏览器多选/目录上传时会带上相对路径；这里同时防御网盘式路径与跨目录遍历。 */
function safeProjectRelativePath(raw, fallback) {
  let src = String(raw == null ? '' : raw).replace(/\\/g, '/').trim();
  if (!src) src = String(fallback == null ? '' : fallback).replace(/\\/g, '/').trim();
  src = src.replace(/^[A-Za-z]:/, '').replace(/^\/+/, '');
  const parts = src.split('/').map(cleanProjectPathPart).filter((p) => p && p !== '.' && p !== '..');
  if (!parts.length) parts.push('项目文件');
  const limited = parts.slice(0, 12).map((p) => p.slice(0, 120));
  while (limited.length > 1 && limited.join('/').length > 300) limited.shift();
  return limited.join('/').slice(-300);
}
function uniqueZipPath(fullPath, used) {
  const dir = path.posix.dirname(fullPath);
  const ext = path.posix.extname(fullPath);
  const stem = path.posix.basename(fullPath, ext);
  let candidate = fullPath;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    candidate = (dir === '.' ? '' : dir + '/') + stem + ' (' + i + ')' + ext;
    i++;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}
/** 完整项目文件被移除/替换后清理只属于它的资产与磁盘文件（同内容文件仍被其它资产引用时保留）。 */
function isMissingSchemaError(e) {
  return /no such (table|column)/i.test(String((e && e.message) || e || ''));
}
/* R01/R02 增量复核加固：引用查询“不确定”时一律按“仍被引用”处理（保留文件），绝不因异常/缺表/账号库不可读而误删。 */
function assetIsReferenced(assetId) {
  if (!assetId) return true;
  const single = [
    ['product_project_files', 'assetId'],
    ['products', 'coverAssetId'],
    ['product_documents', 'assetId'],
    ['product_posters', 'assetId'],
    ['project_cases', 'coverAssetId'],
    ['project_cases', 'videoAssetId'],
    ['case_media', 'assetId'],
    ['company_profile', 'logoAssetId'],
  ];
  for (const [table, column] of single) {
    try {
      if (db.prepare('SELECT 1 FROM ' + table + ' WHERE ' + column + '=? LIMIT 1').get(assetId)) return true;
    } catch (e) {
      if (isMissingSchemaError(e)) continue; /* 可选业务表不存在：跳过 */
      console.warn('[asset-cleanup] 引用检查失败（保留文件）：' + table + '.' + column + ' ' + ((e && e.message) || e));
      return true;
    }
  }
  try {
    if (db.prepare('SELECT 1 FROM model_versions WHERE sourceAssetId=? OR glbAssetId=? LIMIT 1').get(assetId, assetId)) return true;
  } catch (e) {
    if (!isMissingSchemaError(e)) { console.warn('[asset-cleanup] 模型引用检查失败（保留文件）：' + ((e && e.message) || e)); return true; }
    console.warn('[asset-cleanup] model_versions 表不可用（保留文件）');
    return true;
  }
  return false;
}
/* 2026-12-20 复核整改 R01/R02：安全删除资产文件。
 * 1) refs/* 是外部原库（历史来源目录）：只解除关联，不删实体文件，也不删资产登记（便于重新关联）。
 * 2) 即使 realpath 仍在 store 内，也必须确认“全库（含其它账号）已无任何资产记录引用同一物理路径”，才允许物理删除。
 * 3) 删除顺序：先删业务行/资产行（可回滚的 DB 操作），再清理无引用文件；中断最多留下孤儿文件，不会误删共用文件或留下悬空引用。 */
function storeRelPathIsExternal(rel) {
  const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!r) return true;
  if (/^refs(\/|$)/i.test(r)) return true;
  let abs = '';
  try { abs = path.resolve(STORE_DIR, r); } catch { return true; }
  try {
    const storeReal = fs.realpathSync(STORE_DIR);
    if (!fs.existsSync(abs)) return true; /* 已不存在：无需处理 */
    const real = fs.realpathSync(abs);
    const inside = real === storeReal || real.startsWith(storeReal + path.sep);
    return !inside;
  } catch { return true; }
}
/* 相对路径归一化：统一分隔符、折叠重复斜杠、去掉开头 ./、忽略大小写（Windows 路径不区分大小写）。 */
function normalizeStorageRel(rel) {
  return String(rel == null ? '' : rel).replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\.\//, '').replace(/\.\//g, '').toLowerCase();
}
/* 该物理路径是否仍被资产记录引用（当前账号库 + 其它账号库）。
 * R01/R02 增量复核加固：
 *  - 匹配同时按原始文本与归一化路径（大小写/斜杠/./ 变体）；
 *  - excludeIds 只用于当前库（被删资产 id 可能在其它账号库仍存在，不能连带排除）；
 *  - 账号枚举失败 / 任一账号库读取失败 → 返回 true（保留文件），绝不当成“无引用”。 */
function storagePathReferenced(rel, excludeIds) {
  const target = String(rel || '');
  const norm = normalizeStorageRel(target);
  if (!norm) return true;
  const ex = new Set((excludeIds || []).filter(Boolean));
  const NORM_SQL = "lower(replace(replace(replace(replace(storageRelPath, char(92), '/'), '//', '/'), '//', '/'), './', ''))";
  const check = (conn, applyExclude) => {
    try {
      const keep = (r) => !(applyExclude && ex.has(r.id));
      const exact = conn.prepare('SELECT id FROM assets WHERE storageRelPath=?').all(target);
      if (exact.some(keep)) return true;
      const normed = conn.prepare('SELECT id FROM assets WHERE ' + NORM_SQL + '=?').all(norm);
      if (normed.some(keep)) return true;
      return false;
    } catch (e) {
      console.warn('[asset-cleanup] 路径引用检查失败（保留文件）：' + ((e && e.message) || e));
      return null; /* 未知 → 保守保留 */
    }
  };
  const current = check(db, true);
  if (current !== false) return true;
  let accounts = [];
  try { accounts = tenant.listAccounts(); } catch (e) {
    console.warn('[asset-cleanup] 账号枚举失败（保留文件）：' + ((e && e.message) || e)); return true;
  }
  if (!Array.isArray(accounts) || !accounts.length) {
    console.warn('[asset-cleanup] 账号列表为空/不可用（保留文件）'); return true;
  }
  const cur = (() => { try { return tenant.currentAccount(''); } catch { return ''; } })();
  for (const acct of accounts) {
    if (sameAccount(acct, cur)) continue;
    let conn = null;
    try { conn = tenant.dbFor(acct); } catch (e) {
      console.warn('[asset-cleanup] 其它账号库不可读（保留文件）：' + acct + ' ' + ((e && e.message) || e)); return true;
    }
    /* 其它账号库不排除 excludeIds：同一资产 id 可能同时存在于另一账号库 */
    const r = check(conn, false);
    if (r !== false) return true;
  }
  return false;
}
/* 删除一个“已无业务引用”的资产：返回 { removed, fileDeleted, reason }。 */
function deleteAssetRecordAndFileIfOrphan(assetId) {
  if (!assetId) return { removed: false };
  try {
    if (assetIsReferenced(assetId)) return { removed: false, reason: 'referenced' };
    const a = db.prepare('SELECT id,storageRelPath FROM assets WHERE id=?').get(assetId);
    if (!a) return { removed: false };
    const rel = String(a.storageRelPath || '');
    if (storeRelPathIsExternal(rel)) return { removed: false, reason: 'external' };
    db.prepare('DELETE FROM assets WHERE id=?').run(assetId);
    let fileDeleted = false;
    if (!storagePathReferenced(rel, [assetId])) {
      const abs = path.join(STORE_DIR, rel);
      if (fs.existsSync(abs)) {
        try { fs.rmSync(abs, { force: true }); fileDeleted = true; } catch { /* ignore */ }
      }
    }
    return { removed: true, fileDeleted };
  } catch { return { removed: false }; }
}
function removeProjectAssetIfUnused(assetId) {
  if (!assetId) return;
  try { deleteAssetRecordAndFileIfOrphan(assetId); } catch { /* 清理失败不影响已完成的业务操作 */ }
}

function projectFilesInternal(id) {
  const p = productRow(id);
  if (!p) return null;
  ensureProjectFileSchema();
  const model = db.prepare(
    `SELECT sourceAssetId,glbAssetId FROM model_versions
     WHERE productId=? AND convertStatus='success' AND glbAssetId IS NOT NULL
     ORDER BY isCurrent DESC, version DESC LIMIT 1`
  ).get(id);
  const files = [];
  const warnings = [];
  const seen = new Set();
  const add = (assetId, category, meta) => {
    if (!assetId || seen.has(assetId)) return;
    seen.add(assetId);
    const a = db.prepare('SELECT id,originalName,size,mime,storageRelPath FROM assets WHERE id=?').get(assetId);
    if (!a) { warnings.push('资产记录缺失，已跳过：' + String(assetId)); return; }
    const abs = path.join(STORE_DIR, a.storageRelPath);
    if (!abs.startsWith(STORE_DIR) || !fs.existsSync(abs)) { warnings.push('文件缺失，已跳过：' + (a.originalName || a.id)); return; }
    let size = Number(a.size) || 0;
    try { size = fs.statSync(abs).size; } catch { /* keep db size */ }
    if (size <= 0) { warnings.push('空文件已跳过：' + (a.originalName || a.id)); return; }
    const group = PROJECT_FILE_GROUPS[category];
    if (!group) return;
    const extra = meta || {};
    const fileName = extra.fileName || a.originalName || (a.id + (path.extname(a.storageRelPath) || ''));
    const groupLabel = extra.groupLabel || (category === 'source' && !/\.(step|stp)$/i.test(fileName) ? '源文件' : group.label);
    const entry = {
      assetId: a.id,
      category,
      groupLabel,
      fileName,
      sizeBytes: size,
      abs,
    };
    if (category === 'project') {
      entry.relativePath = extra.relativePath || fileName;
      entry.projectFileId = extra.projectFileId || '';
    }
    files.push(entry);
  };

  /* 完整项目排在最前：下载全部时一定随包附带。 */
  db.prepare('SELECT id,assetId,relativePath FROM product_project_files WHERE productId=? ORDER BY sort ASC, createdAt ASC, id ASC').all(id)
    .forEach((row) => {
      const rel = safeProjectRelativePath(row.relativePath, '');
      add(row.assetId, 'project', { relativePath: rel, fileName: path.posix.basename(rel), projectFileId: row.id });
    });

  if (model && model.glbAssetId) add(model.glbAssetId, 'model');
  if (model && model.sourceAssetId) add(model.sourceAssetId, 'source');
  db.prepare('SELECT assetId FROM product_documents WHERE productId=? ORDER BY sort ASC').all(id).forEach((d) => add(d.assetId, 'document'));
  db.prepare('SELECT assetId FROM product_posters WHERE productId=? ORDER BY sort ASC').all(id).forEach((d) => add(d.assetId, 'poster'));
  add(p.coverAssetId, 'cover');
  const totalBytes = files.reduce((n, f) => n + f.sizeBytes, 0);
  return { productId: p.id, productName: p.name, files, totalBytes, warnings };
}

function projectFilesPublic(id) {
  const manifest = projectFilesInternal(id);
  if (!manifest) return null;
  return {
    productId: manifest.productId,
    productName: manifest.productName,
    totalBytes: manifest.totalBytes,
    warnings: manifest.warnings,
    files: manifest.files.map(({ abs, ...f }) => f),
  };
}

function productDetail(id) {
  const p = productRow(id);
  if (!p) return null;
  const params = db.prepare(
    `SELECT id,name,valueText,unit,"group" AS groupName,sort FROM product_parameters WHERE productId=? ORDER BY "group" ASC, sort ASC`
  ).all(id);
  const docs = db.prepare(
    `SELECT d.id,d.name,d.kind,d.version,d.lang,d.downloadable,d.sort,d.assetId,a.originalName,a.size,a.mime
     FROM product_documents d LEFT JOIN assets a ON a.id=d.assetId WHERE d.productId=? ORDER BY d.sort ASC`
  ).all(id);
  const posters = db.prepare(
    `SELECT pp.id,pp.assetId,pp.downloadable,pp.sort,a.originalName,a.size,a.mime
     FROM product_posters pp LEFT JOIN assets a ON a.id=pp.assetId WHERE pp.productId=? ORDER BY pp.sort ASC`
  ).all(id);
  const caseIds = db.prepare(
    `SELECT caseId FROM case_product_relations WHERE productId=? ORDER BY sort,caseId`
  ).all(id).map((r) => r.caseId);
  return {
    ...p,
    tags: (() => { try { return JSON.parse(p.tags || '[]'); } catch { return []; } })(),
    internalNote: String(p.internalNote == null ? '' : p.internalNote),
    downloadPolicy: p.downloadPolicy || 'forbidden',
    caseIds,
    price: currentPrice(id),
    model: productModel(id),
    previewSupport: previewSupportOf(id),
    parameters: params,
    documents: docs,
    posters,
  };
}

const app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024 });
app.register(cookie);
app.register(multipart, { limits: { fileSize: Infinity, files: 12, fields: 16 } });

app.addHook('onRequest', async (req, reply) => {
  const origin = req.headers.origin;
  reply.header('X-Content-Type-Options','nosniff');
  reply.header('X-Frame-Options','SAMEORIGIN');
  reply.header('Referrer-Policy','no-referrer');
  reply.header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; connect-src 'self' blob: data:; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self' data:");
  if (req.headers.host !== HOST + ':' + PORT || (origin && origin !== ORIGIN)
      || ['cross-site','same-site'].includes(req.headers['sec-fetch-site'])
      || (!['GET','HEAD'].includes(req.method) && origin !== ORIGIN)) {
    return reply.code(403).send({ error:'仅允许本地同源访问' });
  }
});
app.addHook('preHandler', async (req) => {
  req.account = req.adminUser = req.libraryAccount = LOCAL;
  req.adminRole = 'admin';
  req.permOrg = { id:org.id, name:org.name, role:'org_owner', account:LOCAL };
  req.permActor = { account:LOCAL, orgId:org.id, orgRole:'org_owner', ip:HOST };
});
/* ---------------- 权限判定辅助（所有写接口必须调用） ---------------- */
function categoryAncestorsIn(conn, categoryId) {
  const id = String(categoryId || '').trim();
  if (!id) return [];
  try {
    return conn.prepare(`WITH RECURSIVE up(id,parentId) AS (
      SELECT id,parentId FROM categories WHERE id=?
      UNION ALL SELECT c.id,c.parentId FROM categories c JOIN up u ON c.id=u.parentId
    ) SELECT id FROM up`).all(id).map((r) => r.id);
  } catch { return []; }
}
function categoryAncestors(categoryId) { return categoryAncestorsIn(db, categoryId); }
function defaultProjectFor(req) {
  return permStore.getDefaultProject(req.permActor && req.permActor.orgId);
}
function defaultResource(req) {
  const p = defaultProjectFor(req);
  return {
    type: 'library',
    id: 'default',
    orgId: req.permActor ? req.permActor.orgId : '',
    projectId: p ? p.id : '',
    ownerAccount: p ? req.libraryAccount || req.account || '' : '',
  };
}
function productResource(req, productId) {
  const id = String(productId || '').trim();
  let row = null;
  try { row = db.prepare('SELECT id,categoryId FROM products WHERE id=?').get(id); } catch { row = null; }
  if (!row) return null;
  const categoryIds = categoryAncestors(row.categoryId);
  const project = permStore.resolveProject({
    orgId: req.permActor ? req.permActor.orgId : '',
    resourceType: 'product', resourceId: id, categoryIds,
  });
  return {
    type: 'product', id, categoryIds,
    orgId: req.permActor ? req.permActor.orgId : '',
    projectId: project ? project.id : '',
    ownerAccount: project ? req.libraryAccount || req.account || '' : '',
  };
}
function requireProductPerm(req, reply, productId, action) {
  const resource = productResource(req, productId);
  if (!resource) { reply.code(404).send({ error: '产品不存在' }); return null; }
  return requirePerm(req, reply, action || 'edit', resource);
}
function categoryResource(req, categoryId) {
  const id = String(categoryId || '').trim();
  if (!id) return null;
  const categoryIds = categoryAncestors(id);
  const project = permStore.resolveProject({
    orgId: req.permActor ? req.permActor.orgId : '',
    resourceType: 'category', resourceId: id, categoryIds,
  });
  return {
    type: 'category', id, categoryIds,
    orgId: req.permActor ? req.permActor.orgId : '',
    projectId: project ? project.id : '',
    ownerAccount: req.libraryAccount || req.account || '',
  };
}
function caseResource(req, caseId) {
  const id = String(caseId || '').trim();
  if (!id) return null;
  const project = permStore.resolveProject({
    orgId: req.permActor ? req.permActor.orgId : '',
    resourceType: 'case', resourceId: id, categoryIds: [],
  });
  return {
    type: 'case', id,
    orgId: req.permActor ? req.permActor.orgId : '',
    projectId: project ? project.id : '',
    ownerAccount: req.libraryAccount || req.account || '',
  };
}
function requirePerm(req, reply, action, resource) {
  const check = permStore.can(req.permActor, action, resource);
  if (check.ok) return check;
  try {
    permStore.audit({
      actor: req.permActor && req.permActor.account,
      action: 'deny:' + action,
      orgId: (resource && resource.orgId) || (req.permActor && req.permActor.orgId) || '',
      projectId: (resource && resource.projectId) || '',
      resourceType: (resource && resource.type) || '',
      resourceId: (resource && resource.id) || '',
      detail: check.reason || '',
      ip: (req.permActor && req.permActor.ip) || '',
    });
  } catch { /* ignore */ }
  reply.code(403).send({ error: check.reason || '无权执行该操作', code: 'PERM_DENIED', action });
  return null;
}
/** 批量接口用：逐个资源判定，任一失败即拒绝。 */
function requireAllPerms(req, reply, action, resources) {
  for (const r of resources || []) {
    if (!r) return null;
    const check = requirePerm(req, reply, action, r);
    if (!check) return null;
  }
  return true;
}

/* ======================= 平台权限 · 账号 / 组织 / 项目 API ======================= */
function requirePlatformAdmin(req, reply) {
  if (permStore.isPlatformAdmin(req.permActor && req.permActor.account)) return true;
  reply.code(403).send({ error: '需要平台管理员', code: 'PERM_DENIED' });
  return false;
}
function orgLibraryDb(orgId) {
  const lib = permStore.getOrgLibrary(orgId);
  if (!lib || !lib.libraryAccount) return null;
  try { return tenant.dbFor(lib.libraryAccount); } catch { return null; }
}
function projectResourceView(req, projectId) {
  const p = permStore.getProject(projectId);
  return {
    type: 'project', id: projectId, projectId,
    orgId: p ? p.orgId : (req.permActor ? req.permActor.orgId : ''),
    ownerAccount: (p && p.libraryAccount) || req.libraryAccount || req.account || '',
  };
}
function projectRoleView(actor, projectId) {
  const m = permStore.getMember(projectId, actor && actor.account);
  if (m) return m.role;
  if (actor && (actor.orgRole === 'org_owner' || actor.orgRole === 'org_admin')) return actor.orgRole;
  return '';
}

function permissionContext(req) {
  const actor = req.permActor;
  const memberships = permStore.orgsForAccount(actor.account);
  const orgs = memberships.map((m) => Object.assign({}, m.org, { role: m.role }));
  let current = null;
  if (req.permOrg) {
    current = orgs.find((o) => o.id === req.permOrg.id) || Object.assign({}, req.permOrg);
  }
  let projects = [];
  let defaultProject = null;
  let library = null;
  if (current) {
    const admin = permStore.isPlatformAdmin(actor.account) || current.role === 'org_owner' || current.role === 'org_admin';
    const list = admin ? permStore.listProjects(current.id) : permStore.listProjects(current.id, { account: actor.account });
    projects = list.map((p) => {
      const myRole = projectRoleView(actor, p.id);
      return Object.assign({}, p, {
        myRole,
        memberCount: permStore.listMembers(p.id).length,
        canManage: permStore.can(actor, 'manage_project', projectResourceView(req, p.id)).ok,
        canEdit: permStore.can(actor, 'edit', projectResourceView(req, p.id)).ok,
      });
    });
    defaultProject = permStore.getDefaultProject(current.id);
    library = permStore.getOrgLibrary(current.id);
  }
  return {
    ok: true,
    account: actor.account,
    identitySource: 'local',
    isPlatformAdmin: permStore.isPlatformAdmin(actor.account),
    isSuperAdmin: permStore.isSuperAdmin(actor.account),
    orgs,
    currentOrg: current,
    projects,
    defaultProject,
    library,
    canManageOrg: current ? permStore.canManageOrg(actor, current.id) : false,
    sync: localSync(),
  };
}
app.get('/api/perm/context', async (req) => permissionContext(req));

app.get('/api/perm/capabilities', async (req) => {
  const actor = req.permActor;
  const orgs = permStore.orgsForAccount(actor.account).map(({ org, role }) => ({ id: org.id, name: org.name, role }));
  const currentOrg = orgs.find((org) => org.id === actor.orgId) || null;
  const project = defaultProjectFor(req);
  const resource = project && projectResourceView(req, project.id);
  const visible = Boolean(resource && permStore.getOrgLibrary(actor.orgId) && permStore.can(actor, 'view', resource).ok);
  const can = (action) => visible && permStore.can(actor, action, resource).ok;
  const edit = can('edit');
  const member = visible && permStore.getMember(project.id, actor.account);
  const pending = Boolean(member && permStore.pendingApplication(project.id, actor.account));
  const share = edit || can('share');
  const manage = can('manage_project');
  return {
    account: norm(actor.account),
    isPlatformAdmin: permStore.isPlatformAdmin(actor.account),
    isSuperAdmin: permStore.isSuperAdmin(actor.account),
    orgs, currentOrg,
    library: {
      projectId: visible ? project.id : null, projectName: visible ? project.name : '',
      projectOwner: visible ? project.ownerAccount : '', role: member?.role || (visible ? currentOrg.role : null),
      visible, canEdit: edit, canDownload: can('download'),
      reason: visible ? permStore.can(actor, 'edit', resource).reason : (currentOrg ? '公司产品库尚未就绪' : '请先加入组织'),
    },
    workspace: { visible: true, canEdit: true },
    orgSpace: { visible: Boolean(currentOrg), canEdit: edit, canManage: manage },
    actions: {
      createProduct: edit, editProduct: edit, importStep: edit, deleteProduct: can('delete'),
      manageCategories: manage, share, exportBook: edit, manageMembers: can('manage_members'),
    },
    apply: { pending, available: visible && member?.role === 'viewer' && !edit && !pending },
  };
});

app.post('/api/perm/apply', async (req, reply) => {
  const { projectId, note } = req.body || {};
  if (!projectId) return reply.code(400).send({ error: '请选择项目' });
  try {
    return { ok: true, item: permStore.applyForEdit(String(projectId), req.permActor, note) };
  } catch (error) { return reply.code(403).send({ error: error.message }); }
});

function canReviewApplications(req, project) {
  return Boolean(project && project.orgId === req.permActor.orgId && project.status === 'active'
    && permStore.can(req.permActor, 'manage_members', projectResourceView(req, project.id)).ok);
}
app.get('/api/perm/applications', async (req, reply) => {
  const { projectId, status = 'pending' } = req.query || {};
  const project = projectId ? permStore.getProject(projectId) : defaultProjectFor(req);
  if (!canReviewApplications(req, project)) return reply.code(403).send({ error: '无权查看该项目的申请' });
  if (!['pending', 'approved', 'rejected'].includes(status)) return reply.code(400).send({ error: '申请状态无效' });
  return { ok: true, items: permStore.listApplications(project.id, status) };
});

app.post('/api/perm/applications/:id/decision', async (req, reply) => {
  const item = permStore.getApplication(req.params.id);
  if (!item || !canReviewApplications(req, permStore.getProject(item.projectId))) {
    return reply.code(403).send({ error: '无权审批该申请' });
  }
  const action = req.body?.action;
  const applicant = accountStore.find(item.account);
  if (action === 'approve' && (!applicant || applicant.status === 'disabled')) {
    return reply.code(409).send({ error: '申请账号不存在或已停用' });
  }
  try {
    return { ok: true, item: permStore.decideApplication(item.id, req.permActor, action) };
  } catch (error) { return reply.code(409).send({ error: error.message }); }
});


app.get('/api/perm/sync-status', async () => localSync());
app.post('/api/perm/sync', async () => localSync());
function externalIdentityReply(reply,what) {
  return reply.code(403).send({ error:'本机单人版不支持' + what });
}
app.get('/api/perm/accounts', async (req, reply) => {
  if (!requirePlatformAdmin(req, reply)) return;
  const q = String((req.query && req.query.search) || '').trim().toLowerCase();
  /* 账号 ↔ 组织成员关系：删号/改名后组织成员可能残留，这里显性列出。 */
  const memberships = [];
  for (const org of permStore.listOrgs()) {
    for (const m of permStore.listOrgMembers(org.id)) {
      if (m.status !== 'active') continue;
      memberships.push({ orgId: org.id, orgName: org.name, account: m.account, role: m.role, status: m.status });
    }
  }
  const byAccount = new Map();
  for (const m of memberships) {
    const key = normAccount(m.account);
    if (!byAccount.has(key)) byAccount.set(key, []);
    byAccount.get(key).push(m);
  }
  const accounts = accountStore.list();
  const known = new Set(accounts.map((u) => normAccount(u.account)));
  const items = accounts
    .filter((u) => !q || u.account.toLowerCase().includes(q) || String(u.nickname || '').toLowerCase().includes(q))
    .map((u) => Object.assign({}, u, {
      platformAdmin: permStore.isPlatformAdmin(u.account),
      superAdmin: permStore.isSuperAdmin(u.account),
      managedBy: 'local',
      orgs: byAccount.get(normAccount(u.account)) || [],
    }));
  const orphanMembers = memberships.filter((m) => !known.has(normAccount(m.account)));
  return { ok: true, items, orphanMembers, managedBy: 'local', readOnly: true };
});

app.post('/api/perm/accounts', async (req, reply) => externalIdentityReply(reply, '账号创建'));
app.patch('/api/perm/accounts/:account', async (req, reply) => externalIdentityReply(reply, '账号修改'));
app.post('/api/perm/accounts/:account/password', async (req, reply) => externalIdentityReply(reply, '密码重置'));
app.delete('/api/perm/accounts/:account', async (req, reply) => externalIdentityReply(reply, '账号删除'));

/* ---------- 平台组织 ---------- */
app.get('/api/perm/orgs', async (req) => {
  const all = permStore.listOrgs();
  const items = permStore.isPlatformAdmin(req.permActor.account)
    ? all
    : all.filter((o) => {
      const m = permStore.getOrgMember(o.id, req.permActor.account);
      return m && m.status === 'active';
    });
  return {
    ok: true,
    items: items.map((o) => Object.assign({}, o, {
      memberCount: permStore.listOrgMembers(o.id).filter((m) => m.status === 'active').length,
      canManage: false,
      managedBy: 'local',
    })),
    managedBy: 'local',
  };
});

app.post('/api/perm/orgs', async (req, reply) => externalIdentityReply(reply, '组织创建'));

app.get('/api/perm/orgs/:id', async (req, reply) => {
  const org = permStore.getOrg(req.params.id);
  if (!org) return reply.code(404).send({ error: '组织不存在' });
  const mine = permStore.getOrgMember(org.id, req.permActor.account);
  if (mine?.status !== 'active' && !permStore.isPlatformAdmin(req.permActor.account)) return reply.code(403).send({ error: '不是该组织成员' });
  return {
    ok: true, org,
    members: permStore.listOrgMembers(org.id),
    canManage: false,
    managedBy: 'local',
    canManageProjects: permStore.canManageOrg(req.permActor, org.id),
    library: permStore.getOrgLibrary(org.id),
    projects: permStore.listProjects(org.id),
  };
});

app.patch('/api/perm/orgs/:id', async (req, reply) => externalIdentityReply(reply, '组织修改'));

app.get('/api/perm/orgs/:id/members', async (req, reply) => {
  const org = permStore.getOrg(req.params.id);
  if (!org) return reply.code(404).send({ error: '组织不存在' });
  if (!permStore.canManageOrg(req.permActor, org.id)) {
    const mine = permStore.getOrgMember(org.id, req.permActor.account);
    if (mine?.status !== 'active') return reply.code(403).send({ error: '不是该组织成员' });
  }
  return { ok: true, items: permStore.listOrgMembers(org.id), managedBy: 'local', canManage: false };
});

app.post('/api/perm/orgs/:id/members', async (req, reply) => externalIdentityReply(reply, '组织成员变更'));
app.patch('/api/perm/orgs/:id/members/:account', async (req, reply) => externalIdentityReply(reply, '组织成员角色变更'));
app.delete('/api/perm/orgs/:id/members/:account', async (req, reply) => externalIdentityReply(reply, '组织成员移除'));
app.post('/api/perm/orgs/:id/owner', async (req, reply) => externalIdentityReply(reply, '组织所有者变更'));

/* ---------- 项目 ---------- */
app.get('/api/perm/projects', async (req, reply) => {
  const orgId = String((req.query && req.query.orgId) || (req.permActor && req.permActor.orgId) || '').trim();
  if (!orgId) return reply.code(400).send({ error: '请先选择组织' });
  const mine = permStore.getOrgMember(orgId, req.permActor.account);
  if (mine?.status !== 'active' && !permStore.isPlatformAdmin(req.permActor.account)) return reply.code(403).send({ error: '不是该组织成员' });
  const admin = permStore.isPlatformAdmin(req.permActor.account) || (mine && (mine.role === 'org_owner' || mine.role === 'org_admin'));
  const list = admin ? permStore.listProjects(orgId) : permStore.listProjects(orgId, { account: req.permActor.account });
  return {
    ok: true,
    items: list.map((p) => Object.assign({}, p, {
      myRole: projectRoleView(req.permActor, p.id),
      memberCount: permStore.listMembers(p.id).length,
      canManage: permStore.can(req.permActor, 'manage_project', projectResourceView(req, p.id)).ok,
    })),
  };
});

app.post('/api/perm/projects', async (req, reply) => {
  const b = req.body || {};
  const orgId = String(b.orgId || (req.permActor && req.permActor.orgId) || '').trim();
  if (!orgId) return reply.code(400).send({ error: '请先选择组织' });
  if (!permStore.canManageOrg(req.permActor, orgId) && !permStore.isPlatformAdmin(req.permActor.account)) {
    return reply.code(403).send({ error: '需要组织管理员' });
  }
  const org = permStore.getOrg(orgId);
  if (!org) return reply.code(404).send({ error: '组织不存在' });
  const lib = permStore.getOrgLibrary(orgId);
  const libraryAccount = String(b.libraryAccount || (lib && lib.libraryAccount) || org.ownerAccount).trim();
  const ownerAccount = String(b.ownerAccount || libraryAccount).trim();
  if (!accountStore.exists(ownerAccount)) return reply.code(400).send({ error: '项目负责人账号不存在' });
  const ownerMember = permStore.getOrgMember(orgId, ownerAccount);
  if (!ownerMember || ownerMember.status !== 'active') {
    return reply.code(400).send({ error: '项目负责人必须是 本地 组织中的启用成员' });
  }
  try {
    const project = permStore.createProject({
      orgId, name: b.name, code: b.code, description: b.description,
      ownerAccount, libraryAccount, isDefault: !!b.isDefault,
      downloadPolicy: b.downloadPolicy, sharePolicy: b.sharePolicy, defaultMemberRole: b.defaultMemberRole,
    });
    if (Array.isArray(b.categoryIds)) {
      const ldb = orgLibraryDb(orgId);
      for (const cid of b.categoryIds) {
        if (!cid) continue;
        try {
          if (ldb && ldb.prepare('SELECT 1 FROM categories WHERE id=?').get(cid)) permStore.mapCategory(project.id, cid, req.permActor.account);
        } catch { /* ignore */ }
      }
    }
    if (b.includeMembers !== false) {
      for (const m of permStore.listOrgMembers(orgId)) {
        if (m.status === 'active') permStore.addMemberIfAbsent(project, m.account, req.permActor.account);
      }
    }
    return { ok: true, project };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '创建项目失败' });
  }
});

app.get('/api/perm/projects/:id', async (req, reply) => {
  const project = permStore.getProject(req.params.id);
  if (!project) return reply.code(404).send({ error: '项目不存在' });
  if (!permStore.can(req.permActor, 'view', projectResourceView(req, project.id)).ok) {
    return reply.code(403).send({ error: '无权查看该项目' });
  }
  return {
    ok: true, project,
    myRole: projectRoleView(req.permActor, project.id),
    members: permStore.listMembers(project.id).map((m) => ({ ...m,
      active: permStore.getOrgMember(project.orgId, m.account)?.status === 'active',
    })),
    categories: permStore.listProjectCategories(project.id),
    resources: permStore.listProjectResources(project.id),
    canManage: permStore.can(req.permActor, 'manage_project', projectResourceView(req, project.id)).ok,
    canManageMembers: permStore.can(req.permActor, 'manage_members', projectResourceView(req, project.id)).ok,
    canEdit: permStore.can(req.permActor, 'edit', projectResourceView(req, project.id)).ok,
  };
});

app.patch('/api/perm/projects/:id', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  try {
    const patch = req.body || {};
    const current = permStore.getProject(req.params.id);
    if (!current) return reply.code(404).send({ error: '项目不存在' });
    if (patch.ownerAccount !== undefined && (!accountStore.exists(patch.ownerAccount)
        || permStore.getOrgMember(current.orgId, patch.ownerAccount)?.status !== 'active')) {
      return reply.code(400).send({ error: '新负责人必须是启用的组织成员' });
    }
    const project = permStore.updateProject(current.id, patch, req.permActor.account);
    return { ok: true, project };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '更新项目失败' });
  }
});

app.post('/api/perm/projects/:id/owner', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  const account = String((req.body && req.body.account) || '').trim();
  if (!account) return reply.code(400).send({ error: '请选择新负责人' });
  const current = permStore.getProject(req.params.id);
  if (!current) return reply.code(404).send({ error: '项目不存在' });
  if (!accountStore.exists(account) || permStore.getOrgMember(current.orgId, account)?.status !== 'active') {
    return reply.code(400).send({ error: '新负责人必须是组织成员' });
  }
  try {
    const project = permStore.updateProject(req.params.id, { ownerAccount: account }, req.permActor.account);
    return { ok: true, project };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '转移负责人失败' });
  }
});

app.get('/api/perm/projects/:id/members', async (req, reply) => {
  if (!permStore.can(req.permActor, 'view', projectResourceView(req, req.params.id)).ok) {
    return reply.code(403).send({ error: '无权查看' });
  }
  return { ok: true, items: permStore.listMembers(req.params.id) };
});

app.post('/api/perm/projects/:id/members', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_members', projectResourceView(req, req.params.id))) return;
  const project = permStore.getProject(req.params.id);
  if (!project) return reply.code(404).send({ error: '项目不存在' });
  const b = req.body || {};
  const account = String(b.account || '').trim();
  if (!accountStore.exists(account)) return reply.code(400).send({ error: '账号不存在' });
  const orgMember = permStore.getOrgMember(project.orgId, account);
  if (!orgMember || orgMember.status !== 'active') return reply.code(400).send({ error: '请先把该账号加入组织' });
  try {
    const member = permStore.addMember(project.id, account, b.role || 'viewer', req.permActor.account);
    return { ok: true, member };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '添加成员失败' });
  }
});

app.patch('/api/perm/projects/:id/members/:account', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_members', projectResourceView(req, req.params.id))) return;
  const project = permStore.getProject(req.params.id);
  if (!project) return reply.code(404).send({ error: '项目不存在' });
  const account = req.params.account;
  if (!accountStore.exists(account) || permStore.getOrgMember(project.orgId, account)?.status !== 'active'
      || !permStore.getMember(project.id, account)) return reply.code(400).send({ error: '请选择启用的项目成员' });
  try {
    const member = permStore.setMemberRole(project.id, account, (req.body && req.body.role) || 'viewer', req.permActor.account);
    return { ok: true, member };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '修改角色失败' });
  }
});

app.delete('/api/perm/projects/:id/members/:account', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_members', projectResourceView(req, req.params.id))) return;
  try {
    const ok = permStore.removeMember(req.params.id, req.params.account, req.permActor.account);
    return { ok };
  } catch (e) {
    return reply.code(400).send({ error: e.message || '移除成员失败' });
  }
});

app.get('/api/perm/projects/:id/categories', async (req, reply) => {
  if (!permStore.can(req.permActor, 'view', projectResourceView(req, req.params.id)).ok) return reply.code(403).send({ error: '无权查看' });
  return { ok: true, items: permStore.listProjectCategories(req.params.id) };
});

app.post('/api/perm/projects/:id/categories', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  const project = permStore.getProject(req.params.id);
  const categoryId = String((req.body && req.body.categoryId) || '').trim();
  if (!categoryId) return reply.code(400).send({ error: '请选择分类' });
  const ldb = orgLibraryDb(project.orgId);
  try {
    if (!ldb || !ldb.prepare('SELECT 1 FROM categories WHERE id=?').get(categoryId)) return reply.code(400).send({ error: '分类不存在' });
  } catch { return reply.code(400).send({ error: '分类不存在' }); }
  permStore.mapCategory(project.id, categoryId, req.permActor.account);
  return { ok: true, categoryId };
});

app.delete('/api/perm/projects/:id/categories/:categoryId', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  const ok = permStore.unmapCategory(req.params.id, req.params.categoryId, req.permActor.account);
  return { ok };
});

app.get('/api/perm/projects/:id/resources', async (req, reply) => {
  if (!permStore.can(req.permActor, 'view', projectResourceView(req, req.params.id)).ok) return reply.code(403).send({ error: '无权查看' });
  return { ok: true, items: permStore.listProjectResources(req.params.id) };
});

app.post('/api/perm/projects/:id/resources', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  const b = req.body || {};
  const type = String(b.resourceType || '').trim();
  const id = String(b.resourceId || '').trim();
  if (!type || !id) return reply.code(400).send({ error: '资源类型与 ID 不能为空' });
  permStore.mapResource(req.params.id, type, id, b.ownerAccount || req.libraryAccount || req.account, req.permActor.account);
  return { ok: true };
});

app.delete('/api/perm/projects/:id/resources/:type/:resourceId', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', projectResourceView(req, req.params.id))) return;
  const ok = permStore.unmapResource(req.params.type, req.params.resourceId, req.permActor.account);
  return { ok };
});

app.get('/api/perm/audit', async (req, reply) => {
  const orgId = String((req.query && req.query.orgId) || (req.permActor && req.permActor.orgId) || '').trim();
  if (!orgId) return reply.code(400).send({ error: '请先选择组织' });
  if (!permStore.canManageOrg(req.permActor, orgId) && !permStore.isPlatformAdmin(req.permActor.account)) {
    return reply.code(403).send({ error: '需要组织管理员' });
  }
  const items = permStore.auditList({
    orgId, projectId: String((req.query && req.query.projectId) || '').trim(),
    actor: String((req.query && req.query.actor) || '').trim(),
    limit: Number((req.query && req.query.limit) || 100),
  });
  return { ok: true, items };
});

// 本机单人版只有一个工作区。
app.get('/api/session', async (req, reply) => {
  const u = localUser();
  return { authenticated: !!u, user: u ? u.user : null, role: u ? u.role : null, authMode: 'local' };
});

app.get('/api/health', async () => ({ ok:true, service:'smart-productbook', version:1 }));
app.get('/api/sync-status', async () => ({...localSync(),locked:false,selected:'live',snapshots:[]}));
app.get('/api/system-info', async () => ({
  version:'1.0.0', productCount:db.prepare('SELECT count(*) AS n FROM products').get().n,
  categoryCount:db.prepare('SELECT count(*) AS n FROM categories').get().n,
  caseCount:db.prepare('SELECT count(*) AS n FROM project_cases').get().n
}));
app.get('/api/profile', async () => ({ ...profile, displayName:profile.nickname, local:true, avatarUrl:'' }));
app.get('/api/audit', async (req) => {
  const limit = Math.min(50, Math.max(1, Number((req.query && req.query.limit) || 20)));
  let rows = [];
  let total = 0;
  try {
    total = db.prepare('SELECT COUNT(*) AS n FROM audit_logs').get().n;
    rows = db.prepare('SELECT id, actor, action, objectType, objectId, at, result FROM audit_logs ORDER BY at DESC LIMIT ?').all(limit);
  } catch {}
  return { total, rows };
});


/* ---------- 分类树辅助：批量移动 / 打散 / 环与深度校验 ----------
 * 深度约定：顶级分类 0，最多 5 级（0..4）。子树高度 = 叶子到自身的最长边数。 */
const CAT_MAX_LEVEL = 4;

function catTree() {
  const rows = db.prepare('SELECT id,parentId,name,sort FROM categories').all();
  const byId = new Map();
  const children = new Map();
  rows.forEach((r) => byId.set(r.id, r));
  rows.forEach((r) => {
    const key = r.parentId || '';
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(r);
  });
  return { rows, byId, children };
}

function catDepthOf(tree, id) {
  let depth = 0;
  let cur = tree.byId.get(id);
  let guard = 0;
  while (cur && cur.parentId && guard++ < 64) { depth += 1; cur = tree.byId.get(cur.parentId); }
  return depth;
}

function catHeightOf(tree, id) {
  let height = 0;
  const stack = [[id, 0]];
  while (stack.length) {
    const [cur, d] = stack.pop();
    if (d > height) height = d;
    (tree.children.get(cur) || []).forEach((c) => stack.push([c.id, d + 1]));
  }
  return height;
}

function catSelfAndDescendants(tree, id) {
  const out = new Set([id]);
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    (tree.children.get(cur) || []).forEach((c) => {
      if (!out.has(c.id)) { out.add(c.id); stack.push(c.id); }
    });
  }
  return out;
}

app.get('/api/categories', async (req) => {
  const rows = db.prepare(
    `SELECT id,parentId,name,sort FROM categories ORDER BY sort ASC, createdAt ASC`
  ).all();
  /* kind：知识库子树标记为 doc，供前端区分「产品分类」与「资料分类」。 */
  let docIds = [];
  try { docIds = kbSubtreeIds(); } catch { /* 知识库未就绪时全部按产品分类返回 */ }
  const docSet = new Set(docIds);
  const countProducts = req.query?.productCounts === '1';
  const counts = countProducts ? new Map(db.prepare('SELECT categoryId, COUNT(*) AS n FROM products GROUP BY categoryId')
    .all().map((row) => [row.categoryId, row.n])) : null;
  return rows.map((r) => ({
    ...r, kind: docSet.has(r.id) ? 'doc' : 'product',
    ...(counts ? { productCount: counts.get(r.id) || 0 } : {}),
  }));
});

app.post('/api/categories', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', defaultResource(req))) return;
  const b = req.body || {};
  const name = safeText(b.name).trim() || '新分类';
  const parentId = safeText(b.parentId).trim() || null;
  if (parentId && !db.prepare('SELECT 1 FROM categories WHERE id=?').get(parentId)) return reply.code(400).send({ error: '父分类不存在' });
  if (parentId) {
    let depth = 0, walkId = parentId, guard = 0;
    while (walkId && guard++ < 20) {
      depth += 1;
      const p = db.prepare('SELECT parentId FROM categories WHERE id=?').get(walkId);
      walkId = p ? p.parentId : null;
    }
    if (depth >= 5) return reply.code(400).send({ error: '分类最多支持 5 级' });
  }
  const dup = db.prepare('SELECT 1 FROM categories WHERE name=? AND IFNULL(parentId,\'\')=IFNULL(?,\'\')').get(name, parentId);
  if (dup) return reply.code(409).send({ error: '同级已有同名分类' });
  const max = db.prepare('SELECT IFNULL(MAX(sort),0) AS m FROM categories').get().m || 0;
  const id = rid('cat_');
  db.prepare('INSERT INTO categories(id,parentId,name,sort,createdAt) VALUES (?,?,?,?,?)').run(id, parentId, name, max + 1, now());

  return db.prepare('SELECT id,parentId,name,sort FROM categories WHERE id=?').get(id);
});

/* 批量移动：把若干分类挂到同一个目标分类下（parentId=null 表示提为顶级）。
 * 校验：目标存在、不能挂到自身/后代、移动后深度 ≤5、目标同级不重名；整批事务。 */
app.post('/api/categories/batch-move', async (req, reply) => {
  const b = req.body || {};
  const ids = Array.from(new Set(
    (Array.isArray(b.ids) ? b.ids : []).map((x) => safeText(x).trim()).filter(Boolean)
  ));
  const parentId = b.parentId === null || b.parentId === undefined || b.parentId === ''
    ? null
    : safeText(b.parentId).trim();
  if (!ids.length) return reply.code(400).send({ error: '请选择要移动的分类' });
  if (ids.length > 200) return reply.code(400).send({ error: '单次最多移动 200 个分类' });
  const tree = catTree();
  const missing = ids.filter((id) => !tree.byId.has(id));
  if (missing.length) return reply.code(404).send({ error: '部分分类不存在' });
  if (parentId) {
    if (!tree.byId.has(parentId)) return reply.code(400).send({ error: '目标分类不存在' });
    for (const id of ids) {
      if (id === parentId) return reply.code(400).send({ error: '不能把分类移动到自身' });
      if (catSelfAndDescendants(tree, id).has(parentId)) {
        return reply.code(400).send({ error: '不能把分类移动到它自己的子分类下' });
      }
    }
    const targetDepth = catDepthOf(tree, parentId);
    for (const id of ids) {
      if (targetDepth + 1 + catHeightOf(tree, id) > CAT_MAX_LEVEL) {
        return reply.code(400).send({ error: '移动后超过 5 级分类上限' });
      }
    }
  } else {
    for (const id of ids) {
      if (catHeightOf(tree, id) > CAT_MAX_LEVEL) return reply.code(400).send({ error: '移动后超过 5 级分类上限' });
    }
  }
  /* 同级重名：目标下已有同名（排除被移动的本身），或本批内部重名。 */
  const targetKids = (tree.children.get(parentId || '') || []).filter((c) => !ids.includes(c.id));
  const existing = new Set(targetKids.map((c) => c.name));
  const seen = new Set();
  const conflicts = [];
  for (const id of ids) {
    const nm = tree.byId.get(id).name;
    if (existing.has(nm) || seen.has(nm)) { if (conflicts.indexOf(nm) < 0) conflicts.push(nm); }
    seen.add(nm);
  }
  if (conflicts.length) {
    return reply.code(409).send({ error: '目标分类下已有同名分类：' + conflicts.join('、'), conflicts });
  }
  const resources = ids.map((id) => categoryResource(req, id));
  if (parentId) resources.push(categoryResource(req, parentId));
  if (resources.some((r) => !r)) return reply.code(404).send({ error: '分类不存在' });
  if (!requireAllPerms(req, reply, 'manage_project', resources)) return;

  const run = db.transaction(() => {
    const maxRow = db.prepare(
      `SELECT IFNULL(MAX(sort),0) AS m FROM categories WHERE IFNULL(parentId,'')=IFNULL(?,'')`
    ).get(parentId);
    let sort = Number(maxRow && maxRow.m) || 0;
    let moved = 0;
    for (const id of ids) {
      sort += 1;
      moved += db.prepare('UPDATE categories SET parentId=?, sort=? WHERE id=?').run(parentId, sort, id).changes;
    }
    return moved;
  });
  const moved = run();

  return { ok: true, moved, parentId };
});

/* 打散（方案 B）：把分类的直属子分类与直属产品上提到它的父级，分类本身保留为空节点。
 * 好处：分类 id 不变，共享/导出里的引用不会断，操作也可逆（把子分类再移回去）。 */
app.post('/api/categories/:id/flatten', async (req, reply) => {
  const id = String(req.params.id || '');
  const cur = db.prepare('SELECT * FROM categories WHERE id=?').get(id);
  if (!cur) return reply.code(404).send({ error: '分类不存在' });
  const tree = catTree();
  const kids = (tree.children.get(id) || []).slice();
  const parentId = cur.parentId || null;
  const includeProducts = !(req.body && req.body.includeProducts === false);

  const resources = [categoryResource(req, id)].concat(kids.map((k) => categoryResource(req, k.id))).filter(Boolean);
  if (!requireAllPerms(req, reply, 'manage_project', resources)) return;

  const targetNames = new Set(
    (tree.children.get(parentId || '') || []).filter((c) => c.id !== id).map((c) => c.name)
  );
  const conflicts = kids.map((k) => k.name).filter((n) => targetNames.has(n));
  if (conflicts.length) {
    return reply.code(409).send({ error: '上级分类下已有同名分类：' + conflicts.join('、'), conflicts });
  }

  const run = db.transaction(() => {
    const maxRow = db.prepare(
      `SELECT IFNULL(MAX(sort),0) AS m FROM categories WHERE IFNULL(parentId,'')=IFNULL(?,'')`
    ).get(parentId);
    let sort = Number(maxRow && maxRow.m) || 0;
    let movedCategories = 0;
    for (const k of kids) {
      sort += 1;
      movedCategories += db.prepare('UPDATE categories SET parentId=?, sort=? WHERE id=?').run(parentId, sort, k.id).changes;
    }
    let movedProducts = 0;
    if (includeProducts) {
      movedProducts = db.prepare('UPDATE products SET categoryId=? WHERE categoryId=?').run(parentId, id).changes;
    }
    return { movedCategories, movedProducts };
  });
  const r = run();

  return {
    ok: true,
    id,
    parentId,
    movedCategories: r.movedCategories,
    movedProducts: r.movedProducts,
    includeProducts,
  };
});

app.put('/api/categories/:id', async (req, reply) => {
  const resource = categoryResource(req, req.params.id);
  if (!resource) return reply.code(404).send({ error: '分类不存在' });
  if (!requirePerm(req, reply, 'manage_project', resource)) return;
  const cur = db.prepare('SELECT * FROM categories WHERE id=?').get(req.params.id);
  if (!cur) return reply.code(404).send({ error: '分类不存在' });
  const b = req.body || {};
  const name = b.name != null ? safeText(b.name).trim() : cur.name;
  if (!name) return reply.code(400).send({ error: '分类名称不能为空' });
  const parentId = b.parentId !== undefined ? (safeText(b.parentId).trim() || null) : cur.parentId;
  if (parentId === cur.id) return reply.code(400).send({ error: '分类不能作为自己的父级' });
  /* 环与深度校验：不能挂到自己的后代下，移动后子树最深不得超过第 5 级。 */
  if (parentId) {
    const tree = catTree();
    if (!tree.byId.has(parentId)) return reply.code(400).send({ error: '目标分类不存在' });
    if (catSelfAndDescendants(tree, cur.id).has(parentId)) return reply.code(400).send({ error: '不能把分类移动到它自己的子分类下' });
    const maxLevel = catDepthOf(tree, parentId) + 1 + catHeightOf(tree, cur.id);
    if (maxLevel > CAT_MAX_LEVEL) return reply.code(400).send({ error: '移动后超过 5 级分类上限' });
  }
  const dup = db.prepare('SELECT 1 FROM categories WHERE name=? AND IFNULL(parentId,\'\')=IFNULL(?,\'\') AND id<>?').get(name, parentId, cur.id);
  if (dup) return reply.code(409).send({ error: '同级已有同名分类' });
  db.prepare('UPDATE categories SET name=?,parentId=? WHERE id=?').run(name, parentId, cur.id);

  return db.prepare('SELECT id,parentId,name,sort FROM categories WHERE id=?').get(cur.id);
});

app.delete('/api/categories/:id', async (req, reply) => {
  const resource = categoryResource(req, req.params.id);
  if (!resource) return reply.code(404).send({ error: '分类不存在' });
  if (!requirePerm(req, reply, 'manage_project', resource)) return;
  const cur = db.prepare('SELECT * FROM categories WHERE id=?').get(req.params.id);
  if (!cur) return reply.code(404).send({ error: '分类不存在' });
  db.prepare('UPDATE products SET categoryId=? WHERE categoryId=?').run(cur.parentId || null, cur.id);
  db.prepare('UPDATE categories SET parentId=? WHERE parentId=?').run(cur.parentId || null, cur.id);
  db.prepare('DELETE FROM categories WHERE id=?').run(cur.id);

  return { ok: true };
});

/* ======================= 知识库（独立入口） =======================
 * 资料仍是 products 表里的记录：凡落在「知识库」分类子树内的产品即视为资料。
 * 根分类 id 记录在 settings(kb.rootCategoryId)，首次识别时按名称「知识库」写入；
 * 之后即使重命名根分类也不影响归属。找不到根分类时知识库为空，
 * 产品列表也不会做任何排除，保证旧库可正常工作。
 */
const KB_ROOT_KEY = 'kb.rootCategoryId';
const KB_UNCAT = 'uncat';
const KB_UNCAT_NAME = '未分类';

function kbRootId() {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key=?').get(KB_ROOT_KEY);
    const cached = row && row.value ? String(row.value).trim() : '';
    if (cached && db.prepare('SELECT 1 FROM categories WHERE id=?').get(cached)) return cached;
  } catch { /* settings 不可用时退回按名称识别 */ }
  try {
    const root = db.prepare(
      `SELECT id FROM categories WHERE IFNULL(parentId,'')='' AND name=? ORDER BY sort ASC, createdAt ASC LIMIT 1`
    ).get('知识库');
    if (!root) return '';
    try {
      db.prepare(
        'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
      ).run(KB_ROOT_KEY, root.id);
    } catch { /* 只读库或旧结构：不影响本次识别 */ }
    return root.id;
  } catch { return ''; }
}

function kbSubtreeIds() {
  const root = kbRootId();
  if (!root) return [];
  try {
    return db.prepare(`WITH RECURSIVE sub(id) AS (
      SELECT id FROM categories WHERE id=?
      UNION ALL
      SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
    ) SELECT id FROM sub`).all(root).map((r) => r.id);
  } catch { return []; }
}

/* 只读版本：共享（可能来自其它账号/组织库）时按 ownerDb 取知识库根与子树，不写 settings。 */
function kbRootIdIn(conn) {
  try {
    const row = conn.prepare('SELECT value FROM settings WHERE key=?').get(KB_ROOT_KEY);
    const cached = row && row.value ? String(row.value).trim() : '';
    if (cached && conn.prepare('SELECT 1 FROM categories WHERE id=?').get(cached)) return cached;
  } catch { /* 忽略 */ }
  try {
    const r = conn.prepare(
      `SELECT id FROM categories WHERE IFNULL(parentId,'')='' AND name=? ORDER BY sort ASC, createdAt ASC LIMIT 1`
    ).get('知识库');
    return r ? r.id : '';
  } catch { return ''; }
}
function kbSubtreeIdsIn(conn) {
  const root = kbRootIdIn(conn);
  if (!root) return [];
  try {
    return conn.prepare(`WITH RECURSIVE sub(id) AS (
      SELECT id FROM categories WHERE id=?
      UNION ALL
      SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
    ) SELECT id FROM sub`).all(root).map((r) => r.id);
  } catch { return []; }
}
function catSubtreeIdsIn(conn, id) {
  if (!id) return [];
  try {
    return conn.prepare(`WITH RECURSIVE sub(id) AS (
      SELECT id FROM categories WHERE id=?
      UNION ALL
      SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
    ) SELECT id FROM sub`).all(id).map((r) => r.id);
  } catch { return []; }
}

function kbTypeRows(ids, root) {
  if (!ids.length) return [];
  const counts = new Map();
  try {
    const rows = db.prepare(
      `SELECT categoryId, COUNT(*) AS n FROM products WHERE categoryId IN (${ids.map(() => '?').join(',')}) GROUP BY categoryId`
    ).all(...ids);
    rows.forEach((r) => counts.set(r.categoryId, r.n));
  } catch { /* 统计失败时按 0 处理 */ }
  let children = [];
  try {
    children = db.prepare(
      `SELECT id,name,sort FROM categories WHERE parentId=? ORDER BY sort ASC, createdAt ASC`
    ).all(root);
  } catch { children = []; }
  const types = children.map((c) => ({ id: c.id, name: c.name, count: counts.get(c.id) || 0 }));
  const uncat = counts.get(root) || 0;
  if (uncat > 0) types.push({ id: KB_UNCAT, name: KB_UNCAT_NAME, count: uncat });
  return types;
}

function kbCoverReady(coverAssetId, relPath) {
  if (!coverAssetId || !relPath) return false;
  try {
    const abs = path.join(STORE_DIR, String(relPath));
    return abs.startsWith(STORE_DIR) && fs.existsSync(abs);
  } catch { return false; }
}

const KB_SRC_UNKNOWN = '未标注来源';
const KB_SRC_OTHER = '__other__';
const KB_SRC_TOP = 8;
function kbSourceOf(note) {
  /* 备注里“原始路径：…SW库\xxx”后常跟换行与“本机访问：…”等说明，只取第一段目录名。 */
  const m = /SW库[\\/]([^\\/\r\n]{1,64})/.exec(String(note || ''));
  if (!m) return '';
  const name = m[1].replace(/^\d+\s*[.、_\-:：]\s*/, '').replace(/[\\/]+$/, '').trim();
  return name.slice(0, 40);
}

/* 把来源聚合成「TOP N + 其他来源」两段，避免下拉里出现几十个长尾项。
 * 返回 { sources, topKeys }：sources 供前端渲染，topKeys 供筛选时判断「其他」。 */
function kbSourceIndex(rows) {
  const counts = new Map();
  rows.forEach((r) => {
    const key = kbSourceOf(r.note) || KB_SRC_UNKNOWN;
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const entries = Array.from(counts.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh'));
  /* 只把出现 ≥2 次的来源放进下拉（最多 8 个），其余长尾统一归到「其他来源」。 */
  const strongCount = entries.filter((e) => e.count >= 2).length;
  const cut = Math.min(strongCount, KB_SRC_TOP);
  const top = entries.slice(0, cut);
  const rest = entries.slice(cut);
  const sources = top.map((e) => ({ key: e.label, label: e.label, count: e.count }));
  if (rest.length) {
    sources.push({
      key: KB_SRC_OTHER,
      label: '其他来源',
      count: rest.reduce((sum, e) => sum + e.count, 0),
      groups: rest.length,
    });
  }
  return { sources, topKeys: top.map((e) => e.label) };
}

function kbItem(row, root) {
  const isRoot = String(row.categoryId || '') === String(root || '');
  return {
    id: row.id,
    name: row.name,
    modelCode: row.modelCode || '',
    intro: row.intro || '',
    categoryId: row.categoryId || '',
    typeId: isRoot ? KB_UNCAT : row.categoryId,
    typeName: isRoot ? KB_UNCAT_NAME : (row.categoryName || KB_UNCAT_NAME),
    src: kbSourceOf(row.internalNote) || KB_SRC_UNKNOWN,
    coverAssetId: row.coverAssetId || '',
    coverOk: kbCoverReady(row.coverAssetId, row.coverRelPath),
    /* 示意图封面（源包内无图时生成）：列表用类型图标代替，避免缩略图糊成一片。 */
    coverPlaceholder: /^placeholder-/i.test(String(row.coverOrigin || '')),
    status: row.status || '',
    downloadPolicy: row.downloadPolicy || 'forbidden',
    updatedAt: Number(row.updatedAt || 0),
    createdAt: Number(row.createdAt || 0),
    createdBy: row.createdBy || '',
    revision: Number(row.revision || 0),
  };
}

app.get('/api/kb/summary', async () => {
  const root = kbRootId();
  const ids = kbSubtreeIds();
  if (!ids.length) {
    return { ok: true, root: '', total: 0, uncategorized: 0, withCover: 0, types: [], recent: [], updatedAt: 0 };
  }
  const where = `p.categoryId IN (${ids.map(() => '?').join(',')})`;
  const agg = db.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN p.categoryId=? THEN 1 ELSE 0 END) AS uncat,
            MAX(p.updatedAt) AS updatedAt,
            MIN(p.createdAt) AS createdAt
     FROM products p WHERE ${where}`
  ).get(root, ...ids) || {};
  /* 封面数按「文件真实存在」统计，避免把仅有 assetId 的记录算成有封面。 */
  let coverReady = 0;
  try {
    const covRows = db.prepare(
      `SELECT p.coverAssetId AS coverAssetId, a.storageRelPath AS rel
       FROM products p LEFT JOIN assets a ON a.id=p.coverAssetId WHERE ${where}`
    ).all(...ids);
    coverReady = covRows.filter((r) => kbCoverReady(r.coverAssetId, r.rel)).length;
  } catch { coverReady = 0; }
  const recent = db.prepare(
    `SELECT p.id,p.name,p.modelCode,p.categoryId,p.coverAssetId,p.status,p.downloadPolicy,p.updatedAt,p.createdAt,p.createdBy,p.revision,p.intro,p.internalNote,
            c.name AS categoryName, a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
     FROM products p LEFT JOIN categories c ON c.id=p.categoryId LEFT JOIN assets a ON a.id=p.coverAssetId
     WHERE ${where} ORDER BY p.updatedAt DESC LIMIT 4`
  ).all(...ids).map((r) => kbItem(r, root));
  /* 来源库分布：一次取全部备注，按解析后的来源名聚合（长尾保序、按数量倒序）。 */
  let sources = [];
  try {
    const srcRows = db.prepare(`SELECT p.internalNote AS note FROM products p WHERE ${where}`).all(...ids);
    sources = kbSourceIndex(srcRows).sources;
  } catch { sources = []; }
  return {
    ok: true,
    root,
    total: Number(agg.total || 0),
    uncategorized: Number(agg.uncat || 0),
    withCover: coverReady,
    updatedAt: Number(agg.updatedAt || 0),
    createdAt: Number(agg.createdAt || 0),
    types: kbTypeRows(ids, root),
    sources,
    recent,
  };
});

app.get('/api/kb/items', async (req) => {
  const root = kbRootId();
  const ids = kbSubtreeIds();
  const q = req.query || {};
  const page = Math.max(1, Number.parseInt(String(q.page === undefined ? '1' : q.page), 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(q.pageSize === undefined ? '12' : q.pageSize), 10) || 12));
  if (!ids.length) return { ok: true, items: [], total: 0, page, pageSize, types: [], root: '' };
  const search = safeText(q.search).trim();
  const type = safeText(q.type).trim() || 'all';
  const src = safeText(q.src).trim();
  const sort = safeText(q.sort).trim() === 'name' ? 'name' : 'updated';
  const where = [`p.categoryId IN (${ids.map(() => '?').join(',')})`];
  const params = ids.slice();
  if (type === KB_UNCAT) {
    where.push('p.categoryId=?'); params.push(root);
  } else if (type !== 'all') {
    if (!ids.includes(type)) return { ok: true, items: [], total: 0, page, pageSize, types: kbTypeRows(ids, root), root };
    where.push('p.categoryId=?'); params.push(type);
  }
  /* 来源库筛选：来源是从备注里解析出来的，先用一次轻量查询把命中 id 找出来再拼 IN。 */
  if (src && src !== 'all') {
    const srcAll = db.prepare(`SELECT p.id AS id, p.internalNote AS note FROM products p WHERE p.categoryId IN (${ids.map(() => '?').join(',')})`).all(...ids);
    const idx = kbSourceIndex(srcAll);
    const keyOf = (r) => kbSourceOf(r.note) || KB_SRC_UNKNOWN;
    const hit = srcAll.filter((r) => (src === KB_SRC_OTHER ? idx.topKeys.indexOf(keyOf(r)) < 0 : keyOf(r) === src)).map((r) => r.id);
    if (!hit.length) return { ok: true, root, items: [], total: 0, page, pageSize, types: kbTypeRows(ids, root), sources: [] };
    where.push(`p.id IN (${hit.map(() => '?').join(',')})`);
    params.push(...hit);
  }
  if (search) {
    where.push(`(p.name LIKE ? OR p.modelCode LIKE ? OR IFNULL(p.intro,'') LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  const whereSql = 'WHERE ' + where.join(' AND ');
  const orderSql = sort === 'name' ? 'ORDER BY p.name COLLATE NOCASE ASC' : 'ORDER BY p.updatedAt DESC';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM products p ${whereSql}`).get(...params).n;
  const rows = db.prepare(
    `SELECT p.id,p.name,p.modelCode,p.intro,p.internalNote,p.categoryId,p.coverAssetId,p.status,p.downloadPolicy,p.updatedAt,p.createdAt,p.createdBy,p.revision,
            c.name AS categoryName, a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
     FROM products p LEFT JOIN categories c ON c.id=p.categoryId LEFT JOIN assets a ON a.id=p.coverAssetId
     ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
  ).all(...params, pageSize, (page - 1) * pageSize);
  return {
    ok: true, root, total, page, pageSize,
    items: rows.map((r) => kbItem(r, root)),
    types: kbTypeRows(ids, root),
  };
});

app.get('/api/kb/items/:id', async (req, reply) => {
  const root = kbRootId();
  const ids = kbSubtreeIds();
  const row = db.prepare(
    `SELECT p.*, c.name AS categoryName, a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
     FROM products p LEFT JOIN categories c ON c.id=p.categoryId LEFT JOIN assets a ON a.id=p.coverAssetId
     WHERE p.id=?`
  ).get(req.params.id);
  if (!row) return reply.code(404).send({ error: '资料不存在' });
  if (!ids.includes(row.categoryId)) return reply.code(404).send({ error: '该记录不属于知识库' });
  let documents = [];
  try {
    documents = db.prepare(
      `SELECT d.id,d.name,d.kind,d.version,d.lang,d.downloadable,d.sort,d.assetId,a.originalName,a.size,a.mime
       FROM product_documents d LEFT JOIN assets a ON a.id=d.assetId
       WHERE d.productId=? ORDER BY d.sort ASC`
    ).all(row.id);
  } catch { documents = []; }
  let siblings = [];
  try {
    siblings = db.prepare(
      `SELECT p.id,p.name,p.modelCode,p.coverAssetId,p.updatedAt,a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin FROM products p
       LEFT JOIN assets a ON a.id=p.coverAssetId
       WHERE p.categoryId=? AND p.id<>? ORDER BY p.updatedAt DESC LIMIT 3`
    ).all(row.categoryId, row.id).map((r) => ({
      id: r.id, name: r.name, modelCode: r.modelCode || '',
      coverAssetId: r.coverAssetId || '',
      coverOk: kbCoverReady(r.coverAssetId, r.coverRelPath),
      updatedAt: Number(r.updatedAt || 0),
    }));
  } catch { siblings = []; }
  let tags = [];
  try { tags = JSON.parse(row.tags || '[]'); } catch { tags = []; }
  return {
    ...kbItem(row, root),
    tags: Array.isArray(tags) ? tags : [],
    internalNote: String(row.internalNote == null ? '' : row.internalNote),
    documents,
    siblings,
  };
});

app.patch('/api/kb/items/:id', async (req, reply) => {
  if (!requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const ids = kbSubtreeIds();
  const row = db.prepare('SELECT id,categoryId FROM products WHERE id=?').get(req.params.id);
  if (!row) return reply.code(404).send({ error: '资料不存在' });
  if (!ids.includes(row.categoryId)) return reply.code(400).send({ error: '该记录不属于知识库' });
  const categoryId = safeText(req.body && req.body.categoryId).trim() || kbRootId();
  if (!ids.includes(categoryId)) return reply.code(400).send({ error: '目标分类不属于知识库' });
  db.prepare('UPDATE products SET categoryId=?,revision=revision+1,updatedAt=? WHERE id=?').run(categoryId, now(), row.id);

  return { ok: true, id: row.id, categoryId };
});

/* 批量归类：一次最多 200 条，要求全部记录都在知识库子树内，目标分类也必须属于知识库。 */
app.post('/api/kb/batch-classify', async (req, reply) => {
  if (!requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids.map((x) => safeText(x).trim()).filter(Boolean) : [];
  if (!ids.length) return reply.code(400).send({ error: '请选择资料' });
  if (ids.length > 200) return reply.code(400).send({ error: '单次最多 200 条' });
  const kbIds = kbSubtreeIds();
  const categoryId = safeText(b.categoryId).trim() || kbRootId();
  if (!kbIds.includes(categoryId)) return reply.code(400).send({ error: '目标分类不属于知识库' });
  const rows = db.prepare(`SELECT id,categoryId FROM products WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
  if (rows.length !== ids.length) return reply.code(404).send({ error: '有记录不存在' });
  const outside = rows.filter((r) => !kbIds.includes(r.categoryId)).length;
  if (outside) return reply.code(400).send({ error: '有 ' + outside + ' 条记录不在知识库中' });
  const run = db.transaction(() => {
    const st = db.prepare('UPDATE products SET categoryId=?,revision=revision+1,updatedAt=? WHERE id=?');
    let n = 0;
    for (const r of rows) n += st.run(categoryId, now(), r.id).changes;
    return n;
  });
  const updated = run();

  return { ok: true, updated, categoryId };
});

/* 归类建议：只给「未分类」的资料出候选，按来源库与名称特征判定，返回分组供前端确认后批量执行。
 * 这里只读，不写库；真正落地仍走 /api/kb/batch-classify。 */
const KB_SUGGEST_RULES = [
  { rx: /自动化软件合集/, type: '软件工具', reason: '来源库「自动化软件合集」', conf: 'high' },
  { rx: /非标设计视频教程/, type: '视频教程', reason: '来源库「非标设计视频教程」', conf: 'high' },
  { rx: /工装夹具模型合集/, type: '其他', reason: '来源库「工装夹具模型合集」· 3D 模型', conf: 'high' },
  { name: /安装包|安装程序|安装版/, type: '软件工具', reason: '名称含「安装包」', conf: 'medium' },
  { name: /视频|教程|动画|讲解/, type: '视频教程', reason: '名称含「视频/教程/动画」', conf: 'medium' },
  { name: /软件|安装包|选型|工具|插件/, type: '软件工具', reason: '名称含「软件/安装包/选型」', conf: 'medium' },
  { name: /图纸|CAD|图框|目录|清单|明细|表格/, type: '图纸资料', reason: '名称含「图纸/CAD/目录」', conf: 'medium' },
  { name: /模型|夹具|设备|机构/, type: '其他', reason: '名称含「模型/夹具/设备」', conf: 'medium' },
];

function kbSuggestOf(item) {
  const src = item.src || '';
  const name = item.name || '';
  for (const rule of KB_SUGGEST_RULES) {
    if (rule.rx && rule.rx.test(src)) return { type: rule.type, reason: rule.reason, conf: rule.conf };
    if (rule.name && rule.name.test(name)) return { type: rule.type, reason: rule.reason, conf: rule.conf };
  }
  return { type: '其他', reason: '无明确来源/名称特征，建议归入「其他」', conf: 'low' };
}

app.get('/api/kb/classify-suggestions', async () => {
  const root = kbRootId();
  const ids = kbSubtreeIds();
  if (!ids.length) return { ok: true, total: 0, groups: [] };
  const rows = db.prepare(
    `SELECT p.id,p.name,p.modelCode,p.internalNote AS note, p.updatedAt
     FROM products p WHERE p.categoryId=? ORDER BY p.updatedAt DESC`
  ).all(root);
  const typeRows = kbTypeRows(ids, root);
  const byName = new Map(typeRows.map((t) => [t.name, t.id]));
  const groups = new Map();
  for (const r of rows) {
    const item = kbItem({ id: r.id, name: r.name, modelCode: r.modelCode, internalNote: r.note, categoryId: root }, root);
    const s = kbSuggestOf(item);
    /* 按「类型 + 置信度 + 规则」分组：低置信的零星条目不会被并进同类型的高置信分组。 */
    const key = s.type + '|' + s.conf + '|' + s.reason;
    const g = groups.get(key) || { typeName: s.type, typeId: byName.get(s.type) || '', conf: s.conf, reason: s.reason, items: [] };
    g.items.push({ id: item.id, name: item.name, modelCode: item.modelCode, src: item.src });
    groups.set(key, g);
  }
  const out = Array.from(groups.values()).sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 };
    return (rank[a.conf] - rank[b.conf]) || (b.items.length - a.items.length);
  });
  return { ok: true, total: rows.length, groups: out };
});

function mapCase(r) {  if (!r) return null;
  let tags = [];
  try { tags = JSON.parse(r.tags || '[]'); } catch { tags = []; }
  return {
    ...r,
    tags: Array.isArray(tags) ? tags : [],
    demoFlag: !!r.demoFlag,
    publicCustomerName: !!r.publicCustomerName,
  };
}
function caseDetail(id) {
  const r = db.prepare(`SELECT * FROM project_cases WHERE id=?`).get(id);
  if (!r) return null;
  const products = db.prepare(`
    SELECT p.id,p.name,p.modelCode,p.coverAssetId
    FROM case_product_relations r JOIN products p ON p.id=r.productId
    WHERE r.caseId=? ORDER BY r.sort`).all(id);
  return { ...mapCase(r), products };
}
app.get('/api/cases', async () => db.prepare(`
  SELECT c.*, (SELECT COUNT(*) FROM case_product_relations r WHERE r.caseId=c.id) AS productCount
  FROM project_cases c ORDER BY c.sort ASC, c.createdAt DESC`).all().map(mapCase));
app.get('/api/cases/:id', async (req, reply) => {
  const c = caseDetail(req.params.id);
  if (!c) return reply.code(404).send({ error: '项目不存在' });
  return c;
});
app.post('/api/cases', async (req, reply) => {
  if (!requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const b = req.body || {};
  const id = rid('case_');
  db.prepare(`INSERT INTO project_cases(id,name,industry,tags,summary,customerRequirement,engineeringDifficulty,solution,deliveryContent,stage,sort,publishStatus,demoFlag,publicCustomerName,createdAt,updatedAt)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id,
    safeText(b.name).trim() || '新非标项目',
    safeText(b.industry).trim(),
    JSON.stringify(parseTags(b.tags)),
    safeText(b.summary),
    safeText(b.customerRequirement),
    safeText(b.engineeringDifficulty),
    safeText(b.solution),
    safeText(b.deliveryContent),
    safeText(b.stage).trim() || '方案设计',
    0,
    ['draft', 'published'].includes(b.publishStatus) ? b.publishStatus : 'draft',
    b.demoFlag ? 1 : 0,
    b.publicCustomerName ? 1 : 0,
    now(), now()
  );

  return caseDetail(id);
});
app.put('/api/cases/:id', async (req, reply) => {
  const resource = caseResource(req, req.params.id);
  if (!resource) return reply.code(404).send({ error: '案例不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const cur = db.prepare('SELECT * FROM project_cases WHERE id=?').get(req.params.id);
  if (!cur) return reply.code(404).send({ error: '项目不存在' });
  const b = req.body || {};
  db.prepare(`UPDATE project_cases SET name=?,industry=?,tags=?,summary=?,customerRequirement=?,engineeringDifficulty=?,solution=?,deliveryContent=?,stage=?,publishStatus=?,demoFlag=?,publicCustomerName=?,updatedAt=? WHERE id=?`).run(
    safeText(b.name).trim() || cur.name,
    safeText(b.industry).trim(),
    JSON.stringify(parseTags(b.tags)),
    safeText(b.summary),
    safeText(b.customerRequirement),
    safeText(b.engineeringDifficulty),
    safeText(b.solution),
    safeText(b.deliveryContent),
    safeText(b.stage).trim() || cur.stage || '方案设计',
    ['draft', 'published'].includes(b.publishStatus) ? b.publishStatus : cur.publishStatus,
    b.demoFlag ? 1 : 0,
    b.publicCustomerName ? 1 : 0,
    now(),
    cur.id
  );

  return caseDetail(cur.id);
});
app.delete('/api/cases/:id', async (req, reply) => {
  const resource = caseResource(req, req.params.id);
  if (!resource) return reply.code(404).send({ error: '案例不存在' });
  if (!requirePerm(req, reply, 'delete', resource)) return;
  const cur = db.prepare('SELECT id FROM project_cases WHERE id=?').get(req.params.id);
  if (!cur) return reply.code(404).send({ error: '项目不存在' });
  db.prepare('DELETE FROM case_product_relations WHERE caseId=?').run(cur.id);
  db.prepare('DELETE FROM case_media WHERE caseId=?').run(cur.id);
  db.prepare('DELETE FROM project_cases WHERE id=?').run(cur.id);
  const shares = readSharedItems();
  const next = shares.filter((it) => !(it.scopeType === 'project' && it.scopeId === cur.id));
  if (next.length !== shares.length) writeSharedItems(next);

  return { ok: true };
});
app.post('/api/cases/:id/cover', async (req, reply) => {
  const resource = caseResource(req, req.params.id);
  if (!resource) return reply.code(404).send({ error: '案例不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const cur = db.prepare('SELECT 1 FROM project_cases WHERE id=?').get(req.params.id);
  if (!cur) return reply.code(404).send({ error: '项目不存在' });
  const part = await readFilePart(req);
  const ext = extOf(part.filename || '', part.mimetype);
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return reply.code(400).send({ error: '封面只支持图片' });
  const a = await saveUpload(part, 'posters');
  db.prepare('UPDATE project_cases SET coverAssetId=?,updatedAt=? WHERE id=?').run(a.id, now(), req.params.id);

  return { ok: true, assetId: a.id };
});

/* 产品列表：支持 search/categoryId(含子分类)/status/downloadPolicy/modelStatus/page/pageSize；
 * 无 page/pageSize 时保持旧的数组返回；条目新增 price/modelStatus/categoryName/revision 等。 */
app.get('/api/products', async (req) => {
  const q = req.query || {};
  const search = safeText(q.search).trim();
  const categoryId = safeText(q.categoryId).trim();
  const status = safeText(q.status).trim();
  const downloadPolicy = safeText(q.downloadPolicy).trim();
  const modelStatus = safeText(q.modelStatus).trim();
  const full = String(q.pageSize) === '0' && q.page === undefined;
  const page = Math.max(1, Number.parseInt(String(q.page === undefined ? '1' : q.page), 10) || 1);
  const pageSize = Math.min(500, Math.max(1, Number.parseInt(String(q.pageSize === undefined ? '48' : q.pageSize), 10) || 48));
  const where = [];
  const params = [];
  /* 知识库资料默认不进入产品列表：
   *   scope=product（默认）= 排除知识库子树；scope=kb = 只看知识库；scope=all / includeKb=1 = 全量。 */
  const scope = safeText(q.scope).trim();
  if (scope !== 'all' && !q.includeKb) {
    const kbIds = kbSubtreeIds();
    if (kbIds.length) {
      if (scope === 'kb') { where.push(`p.categoryId IN (${kbIds.map(() => '?').join(',')})`); params.push(...kbIds); }
      else { where.push(`p.categoryId NOT IN (${kbIds.map(() => '?').join(',')})`); params.push(...kbIds); }
    } else if (scope === 'kb') {
      where.push('0=1');
    }
  }
  const catalogWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const catalogParams = params.slice();
  if (search) {
    where.push(`(p.name LIKE ? OR p.modelCode LIKE ? OR IFNULL(p.productNo,'') LIKE ? OR p.intro LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }
  if (categoryId) {
    /* 选中父分类时包含全部后代分类（与桌面端 products.ts 一致）。 */
    const ids = db.prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT id FROM categories WHERE id=?
         UNION ALL
         SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
       ) SELECT id FROM sub`
    ).all(categoryId).map((r) => r.id);
    if (ids.length) { where.push(`p.categoryId IN (${ids.map(() => '?').join(',')})`); params.push(...ids); }
    else where.push('0=1');
  }
  if (q.uncategorized === '1') where.push("(p.categoryId IS NULL OR p.categoryId='' OR NOT EXISTS (SELECT 1 FROM categories c WHERE c.id=p.categoryId))");
  if (status) { where.push('p.status=?'); params.push(status); }
  if (downloadPolicy) { where.push('p.downloadPolicy=?'); params.push(downloadPolicy); }
  if (modelStatus) {
    /* 与桌面端 products.ts list 口径一致：无模型版本的产品按 queued（待转换）参与筛选。
     * 条目 modelStatus 字段仍返回 none（页面统一映射为「待转换」徽标）。 */
    where.push(`COALESCE((SELECT mv.convertStatus FROM model_versions mv WHERE mv.productId=p.id ORDER BY mv.version DESC LIMIT 1), 'queued')=?`);
    params.push(modelStatus);
  }
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const selectSql = `SELECT p.id,p.name,p.modelCode,p.productNo,p.intro,p.categoryId,p.coverAssetId,p.status,
      p.downloadPolicy,p.revision,p.updatedAt,p.createdBy,c.name AS categoryName,
      COALESCE((SELECT mv.convertStatus FROM model_versions mv WHERE mv.productId=p.id ORDER BY mv.version DESC LIMIT 1), 'none') AS modelStatusRaw
    FROM products p LEFT JOIN categories c ON c.id=p.categoryId
    ${whereSql}
    ORDER BY p.updatedAt DESC, p.id`;
  const enrich = (row) => {
    const { modelStatusRaw, ...rest } = row;
    return { ...rest, price: currentPrice(row.id), modelStatus: modelStatusRaw || 'none' };
  };
  if (full) return db.prepare(selectSql).all(...params).map(enrich);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM products p ${whereSql}`).get(...params).n;
  const rows = db.prepare(selectSql + ' LIMIT ? OFFSET ?').all(...params, pageSize, (page - 1) * pageSize);
  const catalogTotal = whereSql === catalogWhere ? total
    : db.prepare(`SELECT COUNT(*) AS n FROM products p ${catalogWhere}`).get(...catalogParams).n;
  return { items: rows.map(enrich), total, page, pageSize, catalogTotal };
});

app.post('/api/products', async (req, reply) => {
  const b = req.body || {};
  const name = safeText(b.name).trim() || '未命名产品';
  const modelCode = safeText(b.modelCode).trim() || `NEW-${now()}`;
  const categoryId = safeText(b.categoryId).trim() || null;
  if (categoryId && !db.prepare('SELECT 1 FROM categories WHERE id=?').get(categoryId)) {
    return reply.code(400).send({ error: '分类不存在' });
  }
  const explicitProjectId = safeText(b.projectId).trim();
  let project = explicitProjectId ? permStore.getProject(explicitProjectId) : null;
  if (explicitProjectId && !project) return reply.code(400).send({ error: '项目不存在' });
  /* 未指定项目时按产品分类继承项目；这样项目工程师在自己产品线下新建产品不会被默认项目误拒。 */
  if (!project && categoryId) {
    project = permStore.resolveProject({
      orgId: req.permActor.orgId, resourceType: 'category', resourceId: categoryId,
      categoryIds: categoryAncestors(categoryId),
    });
  }
  if (!project) project = defaultProjectFor(req);
  if (!project || project.orgId !== req.permActor.orgId) {
    return reply.code(400).send({ error: '项目不存在或不属于当前组织' });
  }
  const resource = defaultResource(req);
  resource.projectId = project.id;
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const status = ['draft', 'review', 'published', 'archived'].includes(b.status) ? b.status : 'draft';
  const id = rid('prod_');
  db.prepare(
    `INSERT INTO products(id,name,modelCode,productNo,intro,categoryId,tags,coverAssetId,mainModelVersionId,downloadPolicy,
       passwordHash,passwordSalt,internalNote,status,revision,createdAt,updatedAt,createdBy)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id, name, modelCode, safeText(b.productNo).trim() || null, safeText(b.intro), categoryId,
    JSON.stringify(parseTags(b.tags)), null, null, 'forbidden', null, null, safeText(b.internalNote),
    status, 1, now(), now(), 'web-admin'
  );
  permStore.mapResource(project.id, 'product', id, req.libraryAccount || req.account, req.permActor.account);

  return productDetail(id);
});

const BATCH_STATUS_ACTIONS = { publish: 'published', draft: 'draft', archive: 'archived' };
const BATCH_POLICIES = ['forbidden', 'password', 'direct'];

app.post('/api/products/batch', async (req, reply) => {
  const b = req.body || {};
  if (!Array.isArray(b.ids)) return reply.code(400).send({ error: 'ids 必须为数组' });
  const ids = b.ids.map((x) => safeText(x).trim()).filter(Boolean);
  if (!ids.length) return reply.code(400).send({ error: '请选择产品' });
  const resources = ids.map((id) => productResource(req, id));
  if (resources.some((r) => !r)) return reply.code(404).send({ error: '部分产品不存在' });
  if (!requireAllPerms(req, reply, 'edit', resources)) return;
  const action = safeText(b.action).trim();
  let policy = null;
  if (action === 'policy') {
    policy = safeText(b.policy).trim();
    if (!BATCH_POLICIES.includes(policy)) return reply.code(400).send({ error: '请选择下载策略' });
  } else if (!BATCH_STATUS_ACTIONS[action]) {
    return reply.code(400).send({ error: '批量操作类型无效' });
  }
  const tx = db.transaction(() => {
    const setStatus = db.prepare('UPDATE products SET status=?,revision=revision+1,updatedAt=? WHERE id=?');
    const setPolicy = db.prepare('UPDATE products SET downloadPolicy=?,revision=revision+1,updatedAt=? WHERE id=?');
    let updated = 0;
    for (const id of ids) {
      if (!db.prepare('SELECT 1 FROM products WHERE id=?').get(id)) continue;
      const res = action === 'policy' ? setPolicy.run(policy, now(), id) : setStatus.run(BATCH_STATUS_ACTIONS[action], now(), id);
      updated += res.changes;
    }
    return updated;
  });
  const updated = tx();

  const out = { ok: true, updated, action };
  if (policy) out.policy = policy;
  return out;
});

app.get('/api/products/:id', async (req, reply) => {
  const p = productDetail(req.params.id);
  if (!p) return reply.code(404).send({ error: '产品不存在' });
  const resource = productResource(req, p.id);
  const can = (action) => Boolean(req.permActor.orgId && permStore.can(req.permActor, action, resource).ok);
  return { ...p, capabilities: { edit: can('edit'), share: can('share') || can('edit'), delete: can('delete') } };
});

/* 管理端项目文件清单：客户下载策略不阻断内部取数，但 guest 只读角色不可下载。 */
app.get('/api/products/:id/project-files', async (req, reply) => {
  if (String(req.adminRole || '').toLowerCase() === 'guest') return reply.code(403).send({ error: '访客模式不能下载项目文件' });
  try {
    const manifest = projectFilesPublic(req.params.id);
    if (!manifest) return reply.code(404).send({ error: '产品不存在' });
    return manifest;
  } catch (e) {
    return reply.code(400).send({ error: (e && e.message) || '项目文件读取失败' });
  }
});

app.get('/api/products/:id/project-files.zip', async (req, reply) => {
  if (String(req.adminRole || '').toLowerCase() === 'guest') return reply.code(403).send({ error: '访客模式不能下载项目文件' });
  let manifest;
  try {
    manifest = projectFilesInternal(req.params.id);
  } catch (e) {
    return reply.code(400).send({ error: (e && e.message) || '项目文件读取失败' });
  }
  if (!manifest) return reply.code(404).send({ error: '产品不存在' });
  let selected = manifest.files;
  const rawIds = req.query && req.query.ids;
  if (rawIds) {
    const ids = String(Array.isArray(rawIds) ? rawIds.join(',') : rawIds).split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length) selected = manifest.files.filter((f) => ids.includes(f.assetId));
  }
  if (!selected.length) return reply.code(400).send({ error: manifest.files.length ? '请至少选择一个要下载的文件' : '该产品暂无可下载的项目文件' });

  const safeName = String(manifest.productName || '项目').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 60) || '项目';
  const used = new Set();
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.on('warning', (err) => { if (err && err.code !== 'ENOENT') console.warn('[project-files] zip warning', err.message); });
  zip.on('error', (err) => {
    console.error('[project-files] zip failed', err);
    try { reply.raw.destroy(err); } catch { /* ignore */ }
  });
  for (const f of selected) {
    const folder = (PROJECT_FILE_GROUPS[f.category] || { dir: '99_其他' }).dir;
    const relative = f.category === 'project'
      ? safeProjectRelativePath(f.relativePath, f.fileName || f.assetId)
      : safeProjectRelativePath(path.posix.basename(String(f.fileName || f.assetId).replace(/\\/g, '/')), f.assetId);
    /* 已是压缩格式（zip/rar/视频/图片/glb）直接存储，不再二次压缩：大幅减少 CPU 与等待 */
    const _store = /\.(zip|rar|7z|iso|mp4|mkv|avi|mov|jpg|jpeg|png|gif|webp|glb|mp3|flac)$/i.test(String(f.relativePath || f.fileName || ''));
    zip.file(f.abs, { name: uniqueZipPath(folder + '/' + relative, used), store: _store });
  }
  reply.header('content-type', 'application/zip');
  reply.header('cache-control', 'no-store');
  reply.header('content-disposition', `attachment; filename="project-files-${encodeURIComponent(manifest.productId)}.zip"; filename*=UTF-8''${encodeURIComponent(safeName + '-项目文件.zip')}`);
  void zip.finalize();
  return reply.send(zip);
});

/* 上传完整项目：支持单个压缩包、多选文件，或整个项目文件夹（浏览器会带相对路径）。
 * 同一产品下相同相对路径再次上传会替换旧文件，便于修正/更新而不产生重复条目。 */
app.post('/api/products/:id/project-files', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  let part;
  try {
    part = await readFilePart(req);
    const saved = await saveProjectUpload(part);
    ensureProjectFileSchema();
    const rawField = part.fields && part.fields.relativePath;
    const rawRelative = rawField && rawField.value ? String(rawField.value) : saved.originalName;
    const relativePath = safeProjectRelativePath(rawRelative, saved.originalName);
    const existing = db.prepare('SELECT id,assetId FROM product_project_files WHERE productId=? AND relativePath=? COLLATE NOCASE').get(id, relativePath);
    const fileId = existing ? existing.id : rid('ppf_');
    const t = now();
    const actor = (req.permActor && req.permActor.account) || req.adminUser || 'web-admin';
    if (existing) {
      db.prepare('UPDATE product_project_files SET assetId=?, createdAt=?, createdBy=? WHERE id=?').run(saved.id, t, actor, fileId);
      if (existing.assetId && existing.assetId !== saved.id) removeProjectAssetIfUnused(existing.assetId);
    } else {
      db.prepare(
        'INSERT INTO product_project_files(id,productId,assetId,relativePath,sort,createdAt,createdBy) VALUES (?,?,?,?,?,?,?)'
      ).run(fileId, id, saved.id, relativePath, 0, t, actor);
    }
    db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(t, id);
    return {
      ok: true,
      id: fileId,
      assetId: saved.id,
      relativePath,
      fileName: path.posix.basename(relativePath),
      sizeBytes: saved.size,
      replaced: !!existing,
    };
  } catch (e) {
    return reply.code((e && e.statusCode) || 400).send({ error: (e && e.message) || '完整项目上传失败' });
  }
});

app.delete('/api/products/:id/project-files/:fileId', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  ensureProjectFileSchema();
  const row = db.prepare('SELECT id,assetId FROM product_project_files WHERE id=? AND productId=?').get(req.params.fileId, id);
  if (!row) return reply.code(404).send({ error: '完整项目文件不存在' });
  db.prepare('DELETE FROM product_project_files WHERE id=?').run(row.id);
  removeProjectAssetIfUnused(row.assetId);
  db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(now(), id);
  return { ok: true };
});

app.put('/api/products/:id', async (req, reply) => {
  const id = req.params.id;
  const resource = productResource(req, id);
  if (!resource) return reply.code(404).send({ error: '产品不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const cur = productRow(id);
  if (!cur) return reply.code(404).send({ error: '产品不存在' });
  const b = req.body || {};
  /* 可选乐观锁：expectedRevision 与当前 revision 不一致即冲突。 */
  const hasExpected = b.expectedRevision !== undefined && b.expectedRevision !== null;
  const expectedRevision = hasExpected ? Number(b.expectedRevision) : null;
  if (hasExpected) {
    if (!Number.isFinite(expectedRevision)) return reply.code(400).send({ error: '版本号无效' });
    if (expectedRevision !== Number(cur.revision)) {
      return reply.code(409).send({ error: '产品已被他人修改，请刷新后重试', code: 'VERSION_CONFLICT' });
    }
  }
  const name = safeText(b.name).trim();
  if (!name) return reply.code(400).send({ error: '产品名称不能为空' });
  const categoryId = safeText(b.categoryId).trim() || null;
  if (categoryId && !db.prepare('SELECT 1 FROM categories WHERE id=?').get(categoryId)) {
    return reply.code(400).send({ error: '分类不存在' });
  }
  const status = ['draft', 'review', 'published', 'archived'].includes(b.status) ? b.status : cur.status;
  /* internalNote / coverAssetId：未提供时保持原值，coverAssetId 显式 null 表示移除封面。 */
  const internalNote = b.internalNote !== undefined ? safeText(b.internalNote) : String(cur.internalNote == null ? '' : cur.internalNote);
  const coverAssetId = b.coverAssetId !== undefined
    ? (safeText(b.coverAssetId).trim() || null)
    : (cur.coverAssetId || null);
  const sets = `UPDATE products SET name=?,modelCode=?,productNo=?,intro=?,categoryId=?,tags=?,status=?,internalNote=?,coverAssetId=?,revision=revision+1,updatedAt=? WHERE id=?`;
  const args = [
    name,
    safeText(b.modelCode).trim(),
    safeText(b.productNo).trim() || null,
    safeText(b.intro),
    categoryId,
    JSON.stringify(parseTags(b.tags)),
    status,
    internalNote,
    coverAssetId,
    now(),
    id,
  ];
  const res = hasExpected
    ? db.prepare(sets + ' AND revision=?').run(...args, expectedRevision)
    : db.prepare(sets).run(...args);
  if (res.changes === 0) {
    return reply.code(409).send({ error: '产品已被他人修改，请刷新后重试', code: 'VERSION_CONFLICT' });
  }

  return productDetail(id);
});

app.put('/api/products/:id/parameters', async (req, reply) => {
  const id = req.params.id;
  const resource = productResource(req, id);
  if (!resource) return reply.code(404).send({ error: '产品不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const list = Array.isArray(req.body && req.body.parameters) ? req.body.parameters : [];
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM product_parameters WHERE productId=?').run(id);
    const ins = db.prepare(
      `INSERT INTO product_parameters(id,productId,defId,name,valueText,unit,"group",sort) VALUES (?,?,?,?,?,?,?,?)`
    );
    list.forEach((r, i) => {
      if (!r || !String(r.name || '').trim()) return;
      ins.run(rid('param_'), id, null, String(r.name).trim(), safeText(r.valueText), safeText(r.unit), safeText(r.groupName || r.group), i);
    });
    db.prepare('UPDATE products SET revision=revision+1, updatedAt=? WHERE id=?').run(now(), id);
  });
  tx();

  return productDetail(id);
});

const PRICE_TYPES = ['fixed', 'starting', 'range', 'inquiry'];

/* 价格保存：校验口径与桌面端一致；只写 price_revisions，不动 products.revision。 */
app.put('/api/products/:id/price', async (req, reply) => {
  const id = req.params.id;
  const resource = productResource(req, id);
  if (!resource) return reply.code(404).send({ error: '产品不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const b = req.body || {};
  const priceType = safeText(b.priceType).trim();
  if (!PRICE_TYPES.includes(priceType)) return reply.code(400).send({ error: '价格类型无效' });
  const hasAmount = b.amountMinor !== undefined && b.amountMinor !== null;
  const hasAmountMax = b.amountMaxMinor !== undefined && b.amountMaxMinor !== null;
  let amountMinor = hasAmount ? Number(b.amountMinor) : null;
  let amountMaxMinor = hasAmountMax ? Number(b.amountMaxMinor) : null;
  if (priceType === 'inquiry') {
    if (hasAmount || hasAmountMax) return reply.code(400).send({ error: '询价不应填写金额' });
    amountMinor = null;
    amountMaxMinor = null;
  } else {
    if (!hasAmount || !Number.isSafeInteger(amountMinor) || amountMinor < 0) {
      return reply.code(400).send({ error: '固定价/起始价/区间价必须提供金额下限' });
    }
    if (priceType === 'range') {
      if (!hasAmountMax || !Number.isSafeInteger(amountMaxMinor) || amountMaxMinor < 0) {
        return reply.code(400).send({ error: '区间价必须提供金额上限' });
      }
      if (amountMaxMinor < amountMinor) {
        return reply.code(400).send({ error: '区间价上限不能小于下限' });
      }
    }
  }
  const currency = safeText(b.currency).trim() || 'CNY';
  const priceUnit = safeText(b.priceUnit).trim();
  const taxInclusive = b.taxInclusive === undefined || b.taxInclusive === null ? 1 : (b.taxInclusive ? 1 : 0);
  const reason = safeText(b.reason).trim() || '网页端调价';
  const priceId = rid('price_');
  const tx = db.transaction(() => {
    const maxRev = Number(db.prepare('SELECT IFNULL(MAX(revision),0) AS m FROM price_revisions WHERE productId=?').get(id).m || 0);
    db.prepare('UPDATE price_revisions SET isCurrent=0 WHERE productId=?').run(id);
    db.prepare(
      `INSERT INTO price_revisions
       (id,productId,revision,priceType,amountMinor,amountMaxMinor,currency,priceUnit,taxInclusive,
        configDesc,validFrom,validTo,reason,changedBy,isCurrent,createdAt)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`
    ).run(priceId, id, maxRev + 1, priceType, amountMinor, amountMaxMinor, currency, priceUnit, taxInclusive, '', null, null, reason, 'web-admin', now());
  });
  tx();

  return currentPrice(id);
});

app.put('/api/products/:id/cases', async (req, reply) => {
  const id = req.params.id;
  const resource = productResource(req, id);
  if (!resource) return reply.code(404).send({ error: '产品不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const b = req.body || {};
  if (!Array.isArray(b.caseIds)) return reply.code(400).send({ error: 'caseIds 必须为数组' });
  const caseIds = b.caseIds.map((x) => safeText(x).trim()).filter(Boolean);
  for (const cid of caseIds) {
    if (!db.prepare('SELECT 1 FROM project_cases WHERE id=?').get(cid)) {
      return reply.code(400).send({ error: '案例不存在' });
    }
  }
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM case_product_relations WHERE productId=?').run(id);
    const ins = db.prepare('INSERT INTO case_product_relations(id,caseId,productId,sort) VALUES (?,?,?,?)');
    caseIds.forEach((cid, i) => ins.run(rid('cpr_'), cid, id, i));
  });
  tx();

  return { ok: true, caseIds };
});

app.put('/api/products/:id/download-policy', async (req, reply) => {
  const id = req.params.id;
  const resource = productResource(req, id);
  if (!resource) return reply.code(404).send({ error: '产品不存在' });
  if (!requirePerm(req, reply, 'edit', resource)) return;
  const b = req.body || {};
  const policy = safeText(b.policy).trim();
  if (!['forbidden', 'direct', 'password'].includes(policy)) {
    return reply.code(400).send({ error: '下载策略无效' });
  }
  let passwordHash = null;
  let passwordSalt = null;
  if (policy === 'password') {
    const password = safeText(b.password);
    if (password.length < 8 || password.length > 64) {
      return reply.code(400).send({ error: '密码下载策略必须设置 8-64 位下载口令' });
    }
    passwordSalt = crypto.randomBytes(16).toString('hex');
    passwordHash = crypto.scryptSync(password, passwordSalt, 64).toString('hex');
  }
  db.prepare(
    'UPDATE products SET downloadPolicy=?,passwordHash=?,passwordSalt=?,revision=revision+1,updatedAt=? WHERE id=?'
  ).run(policy, passwordHash, passwordSalt, now(), id);

  return { ok: true, downloadPolicy: policy };
});

async function readFilePart(req) {
  const part = await req.file();
  if (!part) throw new Error('未收到文件');
  return part;
}

app.post('/api/products/:id/cover', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  const part = await readFilePart(req);
  const ext = extOf(part.filename || '', part.mimetype);
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return reply.code(400).send({ error: '封面只支持图片' });
  const a = await saveUpload(part, 'posters');
  db.prepare('UPDATE products SET coverAssetId=?,revision=revision+1,updatedAt=? WHERE id=?').run(a.id, now(), id);

  return { ok: true, assetId: a.id };
});

app.delete('/api/products/:id/cover', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  db.prepare('UPDATE products SET coverAssetId=NULL,revision=revision+1,updatedAt=? WHERE id=?').run(now(), id);

  return productDetail(id);
});

/* 网页端导入模型：浏览器已把 STEP/IGES/BREP 本地转成 GLB，和源文件一起上传；
 * 也支持直接传 .glb。成功则写入 model_versions 并设为 current，网页预览立即可用。 */
function saveBufferAsset(buf, filename, kind, mimeOverride, createdBy) {
  const q2 = checkStorageQuota(buf && buf.length);
  if (q2) { const e = new Error(q2.error); e.statusCode = q2.statusCode; throw e; }
  const ext = extOf(filename || '', mimeOverride || '');
  const sha = sha256(buf);
  const rel = `models/${sha}${ext}`;
  const abs = path.join(STORE_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  if (!fs.existsSync(abs)) fs.writeFileSync(abs, buf);
  const id = rid('asset_');

  db.prepare(
    `INSERT INTO assets(id,kind,originalName,ext,size,mime,sha256,storageRelPath,createdAt,createdBy)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(id, kind, filename || `model${ext}`, ext, buf.length, mimeOverride || mimeOfExt(ext), sha, rel, now(), createdBy || 'web-admin');
  return { id, rel, ext, size: buf.length, sha, mime: mimeOverride || mimeOfExt(ext), originalName: filename || `model${ext}` };
}

/* ---------- 服务器端模型转换（后台串行执行，避免用户浏览器大内存压力） ---------- */
const CONVERT_SCRIPT = path.join(ROOT, 'lib', 'convert-step.cjs');
const CONVERT_TMP_DIR = path.join(STORE_DIR, 'models', 'tmp');
const CONVERT_JOBS_DIR = path.join(CONVERT_TMP_DIR, 'jobs');
const convertQueue = [];
let convertActive = 0;
const CONVERT_CONCURRENCY = Number(process.env.PB_CONVERT_CONCURRENCY || 2);

/* R13 整改：转换任务持久化（账号 + 完整输入清单），重启后可恢复；
 * 队列里每个 job 显式携带 account，执行/回写时切到该账号库，避免多账号时落到默认账号。 */
function persistConvertJob(job) {
  if (!job || !job.mvId) return false;
  try {
    const rels = Array.isArray(job.stepRels) && job.stepRels.length ? job.stepRels : (job.stepRel ? [job.stepRel] : []);
    fs.mkdirSync(CONVERT_JOBS_DIR, { recursive: true });
    fs.writeFileSync(path.join(CONVERT_JOBS_DIR, job.mvId + '.json'), JSON.stringify({
      account: job.account || '', productId: job.productId || '', mvId: job.mvId, stepRels: rels, createdAt: now(),
    }), 'utf8');
    return true;
  } catch (e) {
    /* R13 增量复核：清单写失败要留日志（不能静默）；本次转换仍可继续，但重启后只能回退 DB 单一源件 */
    console.warn('[model-convert] 任务清单写入失败（重启后多输入清单可能丢失）：' + job.mvId + ' ' + ((e && e.message) || e));
    return false;
  }
}
function clearConvertJob(mvId) {
  if (!mvId) return;
  try { fs.rmSync(path.join(CONVERT_JOBS_DIR, mvId + '.json'), { force: true }); } catch { /* ignore */ }
}
function readConvertJob(mvId) {
  if (!mvId) return null;
  try { return JSON.parse(fs.readFileSync(path.join(CONVERT_JOBS_DIR, mvId + '.json'), 'utf8')); } catch { return null; }
}
function restoreConvertAccount(job) {
  const acct = job && job.account ? String(job.account) : '';
  if (!acct) return { ok: false, account: '' };
  try { tenant.enterAccount(acct, { actor: 'convert-queue' }); return { ok: true, account: acct }; }
  catch (e) {
    console.warn('[model-convert] 账号上下文切换失败（不回写，保留任务清单）：' + acct + ' ' + ((e && e.message) || e));
    return { ok: false, account: acct };
  }
}

function runNextConversion() {
  if (convertActive >= CONVERT_CONCURRENCY || !convertQueue.length) return;
  const job = convertQueue.shift();
  convertActive++;
  const jobCtx = restoreConvertAccount(job);
  const jobAccount = jobCtx.ok ? jobCtx.account : '';
  const startedAt = now();
  try { fs.mkdirSync(CONVERT_TMP_DIR, { recursive: true }); } catch (e) { /* ignore */ }
  const outGlb = path.join(CONVERT_TMP_DIR, 'conv-' + job.mvId + '.glb');
  const stepRels = (Array.isArray(job.stepRels) && job.stepRels.length ? job.stepRels : (job.stepRel ? [job.stepRel] : [])).filter(Boolean);
  if (!stepRels.length) {
    console.error('[model-convert] 任务缺少输入清单，跳过：' + job.mvId);
    convertActive--;
    clearConvertJob(job.mvId);
    setTimeout(runNextConversion, 50);
    return;
  }
  const stepAbsList = stepRels.map((r) => path.join(STORE_DIR, r));
  const nodeArgs = [CONVERT_SCRIPT, outGlb].concat(stepAbsList);
  /* 直接启动转换子进程（不在转换进程上加地址空间限制：V8/WASM 需要预留大块虚拟内存） */
  const child = spawn(process.execPath, nodeArgs, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let errText = '';
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } }, 480 * 60 * 1000); // 8 小时（大 STEP 转换）
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { errText += d.toString(); });
  let finished = false;
  const finish = (ok, payload) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    let dbUpdated = false;
    try {
      const ctx = jobAccount ? restoreConvertAccount(job) : { ok: false };
      if (!ctx.ok) throw new Error('账号上下文不可用，无法回写（保留任务清单）');
      if (ok && fs.existsSync(outGlb)) {
        const glbBuf = fs.readFileSync(outGlb);
        const glbAsset = saveBufferAsset(glbBuf, 'model.glb', 'glb', 'model/gltf-binary', 'server-convert');
        const t = now();
        const engineName = String((payload && payload.engine) || 'server-wasm'); const engineVersion = engineName.indexOf('native') === 0 ? '7.7.2' : '0.0.23'; db.prepare(`UPDATE model_versions SET glbAssetId=?, convertStatus='success', convertedAt=?, engineName=?, engineVersion=?, error=NULL, isCurrent=1 WHERE id=?`).run(glbAsset.id, t, engineName, engineVersion, job.mvId);
        db.prepare('UPDATE model_versions SET isCurrent=0 WHERE productId=? AND id<>?').run(job.productId, job.mvId);
        db.prepare('UPDATE products SET mainModelVersionId=?, revision=revision+1, updatedAt=? WHERE id=?').run(job.mvId, t, job.productId);
        console.log('[model-convert] 成功', job.mvId, (glbBuf.length / 1048576).toFixed(1) + 'MB', ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
        dbUpdated = true;

      } else {
        const msg = (payload && payload.error) || errText.trim().slice(-500) || '转换进程异常退出';
        db.prepare(`UPDATE model_versions SET convertStatus='failed', error=? WHERE id=?`).run(String(msg).slice(0, 1000), job.mvId);
        console.log('[model-convert] 失败', job.mvId, String(msg).slice(0, 300));
        dbUpdated = true;
      }
    } catch (e) {
      console.error('[model-convert] 更新失败', e && e.message);
    }
    /* R13 增量复核：只有数据库回写成功才清理 sidecar；回写失败/账号上下文失败时保留，重启后仍能带完整输入清单恢复。 */
    if (dbUpdated) clearConvertJob(job.mvId);
    else console.error('[model-convert] 数据库回写失败，保留任务清单以便重启恢复：' + job.mvId);
    try { fs.rmSync(outGlb, { force: true }); } catch (e) { /* ignore */ }
    convertActive--;
    setTimeout(runNextConversion, 50);
  };
  child.on('error', (e) => finish(false, { error: '转换进程启动失败：' + (e && e.message) }));
  child.on('exit', (code) => {
    let payload = null;
    try {
      const lines = String(out).trim().split(/\r?\n/).filter(Boolean);
      payload = JSON.parse(lines.length ? lines[lines.length - 1] : 'null');
    } catch (e) { payload = null; }
    if (payload && payload.ok) finish(true, payload);
    else finish(false, payload || { error: '转换失败（退出码 ' + code + '）' + (errText ? '：' + errText.trim().slice(-300) : '') });
  });
}

function enqueueModelConversion(job) {
  if (!job) return;
  if (!job.account) { try { job.account = tenant.currentAccount(''); } catch { job.account = ''; } }
  if (!persistConvertJob(job)) console.warn('[model-convert] 入队任务未能持久化清单（账号=' + (job.account || '?') + '，输入=' + ((job.stepRels && job.stepRels.length) || (job.stepRel ? 1 : 0)) + '）：' + job.mvId);
  convertQueue.push(job);
  runNextConversion();
}

/* 启动时把各账号库中遗留的 converting 任务重新入队（内存队列在重启后会丢失）。
 * R13：逐账号库扫描，job 带 account 与完整输入清单（优先取持久化 sidecar；没有则退回 DB 的单一源件）。 */
try {
  const seenJobs = new Set();
  let scanComplete = true;
  let accounts = [];
  try { accounts = tenant.listAccounts(); } catch (e) { accounts = []; scanComplete = false; console.warn('[model-convert] 账号枚举失败（保留 task sidecar）：' + ((e && e.message) || e)); }
  if (!Array.isArray(accounts) || !accounts.length) { scanComplete = false; console.warn('[model-convert] 账号列表为空/不可用（保留 task sidecar 不清洗）'); }
  for (const acct of accounts) {
    let conn = null;
    try { conn = tenant.dbFor(acct); } catch (e) { scanComplete = false; console.warn('[model-convert] 恢复扫描：账号库不可读（保留 sidecar）' + acct + ' ' + ((e && e.message) || e)); continue; }
    let pendingRows = [];
    try {
      pendingRows = conn.prepare("SELECT m.id AS mvId, m.productId, a.storageRelPath AS rel FROM model_versions m LEFT JOIN assets a ON a.id = m.sourceAssetId WHERE m.convertStatus='converting' AND m.glbAssetId IS NULL").all();
    } catch (e) { scanComplete = false; pendingRows = []; console.warn('[model-convert] 恢复扫描：查询失败（保留 sidecar）' + acct + ' ' + ((e && e.message) || e)); }
    for (const p of pendingRows) {
      if (seenJobs.has(p.mvId)) continue;
      seenJobs.add(p.mvId);
      const meta = readConvertJob(p.mvId);
      let stepRels = meta && Array.isArray(meta.stepRels) && meta.stepRels.length ? meta.stepRels : (p.rel ? [p.rel] : []);
      if (!stepRels.length) { console.warn('[model-convert] 恢复跳过（无输入清单）：' + acct + ' ' + p.mvId); continue; }
      convertQueue.push({ account: acct, productId: p.productId, mvId: p.mvId, stepRels });
      console.log('[model-convert] 恢复 ' + acct + ' ' + p.mvId + ' 输入=' + stepRels.length);
    }
  }
  /* 仅当所有账号库扫描完整成功时，才清理没有对应 converting 记录的 sidecar；
   * 扫描失败时保留全部清单，避免把尚未读到的账号任务清单删掉（R13 增量复核）。 */
  if (scanComplete) {
    try {
      for (const f of fs.readdirSync(CONVERT_JOBS_DIR)) {
        if (!/\.json$/.test(f)) continue;
        const mvId = f.replace(/\.json$/, '');
        if (!seenJobs.has(mvId)) clearConvertJob(mvId);
      }
    } catch { /* jobs 目录不存在时忽略 */ }
  } else {
    console.warn('[model-convert] 启动扫描不完整，保留全部任务清单 sidecar 不清洗');
  }
  console.log('[model-convert] re-enqueued ' + convertQueue.length);
  for (let i = 0; i < CONVERT_CONCURRENCY; i++) runNextConversion();
} catch (e) { console.error('re-enqueue failed ' + (e && e.message)); }

app.post('/api/products/:id/model', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  const meta = {};
  const stepBufs = [];
  let glbBuf = null; let glbName = '';
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const fname = String(part.filename || '');
        const lower = fname.toLowerCase();
        const isGlb = part.fieldname === 'glb' || lower.endsWith('.glb');
        const buf = await part.toBuffer();
        if (!buf || !buf.length) continue;
        if (isGlb) { if (!glbBuf) { glbBuf = buf; glbName = fname || 'model.glb'; } }
        else if (stepBufs.length < 10) { stepBufs.push({ buf: buf, name: fname || ('model' + (stepBufs.length + 1) + '.step') }); }
      } else if (part.fieldname) {
        meta[part.fieldname] = String(part.value == null ? '' : part.value).slice(0, 2000);
      }
    }
  } catch (e) {
    return reply.code(400).send({ error: '文件读取失败：' + (e && e.message ? e.message : e) });
  }
  if (!stepBufs.length && !glbBuf) return reply.code(400).send({ error: '请选择 STEP / IGES / BREP / GLB 文件' });
  const createdBy = String(req.adminUser || 'web-admin');
  const stepAssets = stepBufs.map((it) => saveBufferAsset(it.buf, it.name, 'step_source', 'model/step', createdBy));
  const stepAsset = stepAssets[0] || null;
  const glbAsset = glbBuf ? saveBufferAsset(glbBuf, glbName || 'model.glb', 'glb', 'model/gltf-binary', createdBy) : null;
  const sourceAsset = stepAsset || glbAsset;
  const status = glbAsset ? 'success' : 'converting';
  const version = Number(db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM model_versions WHERE productId=?').get(id).v) + 1;
  const mvId = rid('mv_');
  const t = now();
  try {
    db.prepare(
      `INSERT INTO model_versions(id,productId,version,sourceAssetId,glbAssetId,convertStatus,sourceSha256,engineName,engineVersion,isCurrent,createdAt,convertedAt,bboxJson,statsJson,error)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(mvId, id, version, sourceAsset.id, glbAsset ? glbAsset.id : null, status, sourceAsset.sha,
      meta.engine || (glbAsset ? 'browser-wasm' : ''), meta.engineVersion || '', status === 'success' ? 1 : 0, t,
      status === 'success' ? t : null, meta.bboxJson || null, meta.statsJson || null, null);
    if (status === 'success') {
      db.prepare('UPDATE model_versions SET isCurrent=0 WHERE productId=? AND id<>?').run(id, mvId);
      db.prepare('UPDATE products SET mainModelVersionId=?,revision=revision+1,updatedAt=? WHERE id=?').run(mvId, t, id);
    }
  } catch (e) {
    return reply.code(500).send({ error: '模型记录写入失败：' + (e && e.message ? e.message : e) });
  }
  if (!glbAsset && stepAssets.length) {
  enqueueModelConversion({ account: req.account || tenant.currentAccount(''), productId: id, mvId: mvId, stepRels: stepAssets.map((a) => a.rel) });
  }

  return {
    ok: true,
    modelVersionId: mvId,
    convertStatus: status,
    stepAssetId: stepAsset ? stepAsset.id : null,
    stepAssetIds: stepAssets.map((a) => a.id),
    glbAssetId: glbAsset ? glbAsset.id : null,
    model: productModel(id),
    message: status === 'success' ? ('模型已导入并保存（v' + version + '）') : 'STEP 已上传，服务器转换中…',
  };
});

app.post('/api/products/:id/publish-book', async (req,reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req,reply,id,'edit')) return;
  db.prepare("UPDATE products SET status='published',updatedAt=? WHERE id=?").run(now(),id);
  return {ok:true,message:'已加入本地阅读器',url:'/productbook-mobile/?product='+encodeURIComponent(id)};
});
app.post('/api/products/:id/model/reconvert', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  const mv = db.prepare(
    `SELECT mv.id, mv.sourceAssetId, a.storageRelPath AS rel, a.sha256 AS sha
     FROM model_versions mv JOIN assets a ON a.id = mv.sourceAssetId
     WHERE mv.productId=? AND (a.storageRelPath LIKE '%.step' OR a.storageRelPath LIKE '%.stp' OR a.storageRelPath LIKE '%.iges' OR a.storageRelPath LIKE '%.igs' OR a.storageRelPath LIKE '%.brep')
     ORDER BY mv.version DESC LIMIT 1`
  ).get(id);
  if (!mv || !mv.sourceAssetId || !mv.rel) return reply.code(400).send({ error: '该产品没有可重新转换的 STEP 原文件，请重新导入模型' });
  const version = Number(db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM model_versions WHERE productId=?').get(id).v) + 1;
  const mvId = rid('mv_');
  const t = now();
  try {
    db.prepare(
      `INSERT INTO model_versions(id,productId,version,sourceAssetId,glbAssetId,convertStatus,sourceSha256,engineName,engineVersion,isCurrent,createdAt,convertedAt,bboxJson,statsJson,error)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(mvId, id, version, mv.sourceAssetId, null, 'converting', mv.sha || '', 'server-wasm', '0.0.23', 0, t, null, null, null, null);
  } catch (e) {
    return reply.code(500).send({ error: '创建转换记录失败：' + (e && e.message ? e.message : e) });
  }
  enqueueModelConversion({ account: req.account || tenant.currentAccount(''), productId: id, mvId: mvId, stepRel: mv.rel });
  return { ok: true, modelVersionId: mvId, version: version, convertStatus: 'converting', message: '已开始重新转换（v' + version + '）' };
});

/* 删除产品：同时从客户静态产品书 data.json 中移除对应条目（一一对应） */
app.delete('/api/products/:id', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'delete')) return;
  try {
    ensureProjectFileSchema();
    const prow = productRow(id);
    if (!prow) return reply.code(404).send({ error: '产品不存在' });
    const mvs = db.prepare('SELECT id,sourceAssetId,glbAssetId FROM model_versions WHERE productId=?').all(id);
    const projectAssets = db.prepare('SELECT assetId FROM product_project_files WHERE productId=?').all(id);
    const docAssets = (() => { try { return db.prepare('SELECT assetId FROM product_documents WHERE productId=?').all(id); } catch { return []; } })();
    const posterAssets = (() => { try { return db.prepare('SELECT assetId FROM product_posters WHERE productId=?').all(id); } catch { return []; } })();
    const candidates = new Set();
    for (const mv of mvs) {
      if (mv.sourceAssetId) candidates.add(mv.sourceAssetId);
      if (mv.glbAssetId) candidates.add(mv.glbAssetId);
    }
    for (const x of projectAssets) if (x.assetId) candidates.add(x.assetId);
    for (const x of docAssets) if (x.assetId) candidates.add(x.assetId);
    for (const x of posterAssets) if (x.assetId) candidates.add(x.assetId);
    if (prow.coverAssetId) candidates.add(prow.coverAssetId);
    /* 先在一个事务里删除数据库记录（产品、模型版本、完整项目、资料、参数、关联），可整体回滚；
       提交后再逐个清理“已无任何引用”的资产与文件。中断最多留下孤儿文件，不会留下悬空引用，也不会误删共用文件。 */
    const delTx = db.transaction(() => {
      for (const t of ['product_project_files', 'product_documents', 'product_posters', 'product_parameters', 'case_product_relations', 'price_revisions']) {
        try { db.prepare('DELETE FROM ' + t + ' WHERE productId=?').run(id); } catch { /* 表不存在时忽略 */ }
      }
      db.prepare('DELETE FROM model_versions WHERE productId=?').run(id);
      db.prepare('DELETE FROM products WHERE id=?').run(id);
    });
    delTx();
    for (const aid of candidates) { try { deleteAssetRecordAndFileIfOrphan(aid); } catch { /* 单个资产清理失败不影响整体 */ } }
  } catch (e) {
    return reply.code(500).send({ error: '删除失败：' + (e && e.message ? e.message : e) });
  }

  return { ok:true, id, deletedStatic:true };
});
app.get('/api/products/:id/model-status', async (req, reply) => {
  const id = req.params.id;
  if (!productRow(id)) return reply.code(404).send({ error: '产品不存在' });
  const r = db.prepare('SELECT id,version,convertStatus,error,glbAssetId,convertedAt,engineName FROM model_versions WHERE productId=? ORDER BY version DESC LIMIT 1').get(id);
  if (!r) return { status: 'none' };
  return {
    status: r.convertStatus,
    modelVersionId: r.id,
    version: Number(r.version),
    error: r.error || null,
    hasModel: !!r.glbAssetId,
    convertedAt: r.convertedAt ? Number(r.convertedAt) : null,
    engineName: r.engineName,
  };
});

/* ---------- 编辑页「实时预览」：用真实产品书 viewer 渲染（自带工具栏 + 装配树） ---------- */
const liveGlbCache = new Map();


function loadPublishedTemplate() {
  return {schemaVersion:1,viewerMinVersion:'1.0.0',publicationId:'local',scope:'whole',
    title:'智造产品书',createdAt:now(),version:1,demoFlag:false,company:null,
    categories:[],rootCategoryIds:[],products:[],cases:[],
    options:{includeCompany:true,includeCases:true,includePrice:true,includeDocuments:true,
      includePosters:true,documentDownloadDefault:false,posterDownloadDefault:false,
      parameterGroups:null,policyOverride:'forbidden',unifiedPasswordSet:false}};
}
function readGlbJsonChunk(abs) {
  try {
    const fd = fs.openSync(abs, 'r');
    const head = Buffer.alloc(20);
    fs.readSync(fd, head, 0, 20, 0);
    if (head.readUInt32LE(0) !== 0x46546C67) { fs.closeSync(fd); return null; }
    const jsonLen = head.readUInt32LE(12);
    const zbuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, zbuf, 0, jsonLen, 20);
    fs.closeSync(fd);
    return JSON.parse(zbuf.toString('utf8'));
  } catch (e) { return null; }
}
/* 产品书配色（零件没有材质颜色时按顺序分配，和已发布产品书保持同样结构） */
const PART_COLORS = [
  [0.80, 0.12, 0.12], [0.12, 0.30, 0.80], [0.20, 0.62, 0.34], [0.90, 0.62, 0.10],
  [0.55, 0.25, 0.75], [0.10, 0.62, 0.66], [0.90, 0.45, 0.15], [0.45, 0.52, 0.60],
];

/* 从 GLB 读取包围盒与统计信息（产品书 viewer 需要 unit/bbox/stats/explodeSupported/hasStep） */
function glbMetaFromGlb(absGlb) {
  const gltf = readGlbJsonChunk(absGlb);
  if (!gltf) return null;
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  let vertexCount = 0;
  let triangleCount = 0;
  for (const mesh of meshes) {
    for (const prim of (mesh.primitives || [])) {
      const posAcc = accessors[prim.attributes && prim.attributes.POSITION];
      if (posAcc) {
        vertexCount += Number(posAcc.count) || 0;
        if (Array.isArray(posAcc.min) && Array.isArray(posAcc.max)) {
          min.x = Math.min(min.x, posAcc.min[0]); min.y = Math.min(min.y, posAcc.min[1]); min.z = Math.min(min.z, posAcc.min[2]);
          max.x = Math.max(max.x, posAcc.max[0]); max.y = Math.max(max.y, posAcc.max[1]); max.z = Math.max(max.z, posAcc.max[2]);
        }
        const idxAcc = accessors[prim.indices];
        if (idxAcc) triangleCount += Math.floor((Number(idxAcc.count) || 0) / 3);
        else if (posAcc) triangleCount += Math.floor((Number(posAcc.count) || 0) / 3);
      }
    }
  }
  if (!Number.isFinite(min.x)) { min.x = min.y = min.z = 0; max.x = max.y = max.z = 0; }
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  const partCount = nodes.filter((n) => typeof n.mesh === 'number').length;
  return {
    bbox: { min, max, size },
    stats: {
      partCount,
      meshCount: meshes.length,
      triangleCount,
      vertexCount,
      materialCount: (gltf.materials || []).length,
    },
  };
}

/* ---------- GLB 读写：把平铺节点包一层根节点，生成产品书需要的完整装配树 ---------- */
function readGlbChunks(absGlb) {
  const buf = fs.readFileSync(absGlb);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546C67) return null;
  const ver = buf.readUInt32LE(4);
  const total = buf.readUInt32LE(8);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  if (jsonType !== 0x4E4F534A) return null;
  const json = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  let off = 20 + jsonLen;
  let bin = null;
  if (off + 8 <= total) {
    const binLen = buf.readUInt32LE(off);
    const binType = buf.readUInt32LE(off + 4);
    if (binType === 0x004E4942) bin = buf.slice(off + 8, off + 8 + binLen);
  }
  return { json, bin, version: ver };
}
function writeGlbChunks(json, bin) {
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jsonPadded = Buffer.alloc(jsonBytes.length + jsonPad, 0x20);
  jsonBytes.copy(jsonPadded);
  let binBuf = bin || Buffer.alloc(0);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binPadded = Buffer.alloc(binBuf.length + binPad, 0);
  binBuf.copy(binPadded);
  const total = 12 + 8 + jsonPadded.length + (binBuf.length ? 8 + binPadded.length : 0);
  const out = Buffer.alloc(total);
  let off = 0;
  const w = (v) => { out.writeUInt32LE(v >>> 0, off); off += 4; };
  w(0x46546C67); w(2); w(total);
  w(jsonPadded.length); w(0x4E4F534A);
  jsonPadded.copy(out, off); off += jsonPadded.length;
  if (binBuf.length) {
    w(binPadded.length); w(0x004E4942);
    binPadded.copy(out, off); off += binPadded.length;
  }
  return out;
}
/* 在 GLB 最前面插入一个「装配」根节点，所有原根节点挂到它下面；返回新的 gltf JSON（bin 不变） */
function wrapGltfWithRoot(json) {
  const nodes = Array.isArray(json.nodes) ? json.nodes : [];
  const childSet = new Set();
  nodes.forEach((n) => { (n.children || []).forEach((c) => childSet.add(c)); });
  const scene = (json.scenes && json.scenes[json.scene || 0]) || (json.scenes && json.scenes[0]) || null;
  let roots = scene && Array.isArray(scene.nodes) && scene.nodes.length
    ? scene.nodes.slice()
    : nodes.map((_, i) => i).filter((i) => !childSet.has(i));
  if (roots.length === 1) {
    /* 已经有单一根节点：把它当作根（若名字为空则补名） */
    const r = nodes[roots[0]] || {};
    if (!r.name) r.name = '装配';
    const out = JSON.parse(JSON.stringify(json));
    out.nodes = nodes;
    return { json: out, rootIndex: roots[0], shifted: false };
  }
  const shiftedNodes = nodes.map((n) => {
    const c = Object.assign({}, n);
    if (Array.isArray(n.children)) c.children = n.children.map((x) => x + 1);
    return c;
  });
  const rootNode = { name: '装配', children: roots.map((x) => x + 1) };
  const newNodes = [rootNode].concat(shiftedNodes);
  const out = JSON.parse(JSON.stringify(json));
  out.nodes = newNodes;
  if (out.scenes && out.scenes.length) {
    out.scenes = out.scenes.map((s, i) => (i === (json.scene || 0) ? Object.assign({}, s, { nodes: [0] }) : s));
  } else {
    out.scenes = [{ nodes: [0] }];
  }
  out.scene = json.scene || 0;
  if (!Number.isInteger(out.scene)) out.scene = 0;
  return { json: out, rootIndex: 0, shifted: true };
}
/* 从（已包根的）gltf 生成产品书装配树：{ root, index, nodeIdToGltf } */
function glbMetaFromGltf(gltf) {
  const accessors = Array.isArray(gltf.accessors) ? gltf.accessors : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  let vertexCount = 0;
  let triangleCount = 0;
  for (const mesh of meshes) {
    for (const prim of (mesh.primitives || [])) {
      const posAcc = accessors[prim.attributes && prim.attributes.POSITION];
      if (!posAcc) continue;
      vertexCount += Number(posAcc.count) || 0;
      if (Array.isArray(posAcc.min) && Array.isArray(posAcc.max)) {
        min.x = Math.min(min.x, posAcc.min[0]); min.y = Math.min(min.y, posAcc.min[1]); min.z = Math.min(min.z, posAcc.min[2]);
        max.x = Math.max(max.x, posAcc.max[0]); max.y = Math.max(max.y, posAcc.max[1]); max.z = Math.max(max.z, posAcc.max[2]);
      }
      const idxAcc = accessors[prim.indices];
      if (idxAcc) triangleCount += Math.floor((Number(idxAcc.count) || 0) / 3);
      else triangleCount += Math.floor((Number(posAcc.count) || 0) / 3);
    }
  }
  if (!Number.isFinite(min.x)) { min.x = min.y = min.z = 0; max.x = max.y = max.z = 0; }
  return {
    bbox: { min, max, size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z } },
    stats: {
      partCount: nodes.filter((n) => typeof n.mesh === 'number').length,
      meshCount: meshes.length,
      triangleCount,
      vertexCount,
      materialCount: (gltf.materials || []).length,
    },
  };
}

function assemblyTreeFromGltf(gltf) {
  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const scene = (gltf.scenes && gltf.scenes[gltf.scene || 0]) || (gltf.scenes && gltf.scenes[0]) || null;
  const rootIdx = scene && Array.isArray(scene.nodes) && scene.nodes.length ? scene.nodes[0] : 0;
  const index = {};
  const nodeIdToGltf = {};
  const buildNode = (idx, depth) => {
    const n = nodes[idx];
    if (!n) return null;
    const children = (n.children || []).map((c) => buildNode(c, depth + 1)).filter(Boolean);
    const isAssembly = children.length > 0;
    const meshIdx = (typeof n.mesh === 'number') ? n.mesh : null;
    const id = 'n' + idx;
    const node = {
      id,
      name: String(n.name || (isAssembly ? '装配' : ('零件_' + (Object.keys(index).length + 1)))),
      kind: isAssembly ? 'assembly' : 'part',
      visible: true,
      gltfNodeIndex: idx,
      children,
    };
    if (!isAssembly) node.meshNodeIndex = idx;
    index[id] = node;
    nodeIdToGltf[id] = idx;
    return node;
  };
  const root = buildNode(rootIdx, 0);
  if (!root) return null;
  /* 零件颜色：优先用材质颜色，否则按顺序分配 */
  let pi = 0;
  const paint = (n) => {
    if (n.kind === 'part') {
      let color = null;
      try {
        const gl = nodes[n.gltfNodeIndex];
        const meshIdx = gl && gl.mesh;
        const prim = meshIdx != null && gltf.meshes[meshIdx] && gltf.meshes[meshIdx].primitives && gltf.meshes[meshIdx].primitives[0];
        const mat = prim && gltf.materials && gltf.materials[prim.material];
        const c = mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor;
        if (Array.isArray(c) && c.length >= 3) color = c.slice(0, 3);
      } catch (e) { color = null; }
      n.color = color || PART_COLORS[pi % PART_COLORS.length];
      pi++;
    }
    (n.children || []).forEach(paint);
  };
  paint(root);
  return { root, index, nodeIdToGltf };
}
/* 读取并包根，返回 { gltf, bin, buffer, assembly } */
function buildWrappedGlb(absGlb) {
  const chunks = readGlbChunks(absGlb);
  if (!chunks) return null;
  const wrapped = wrapGltfWithRoot(chunks.json);
  const assembly = assemblyTreeFromGltf(wrapped.json);
  if (!assembly) return null;
  const buffer = writeGlbChunks(wrapped.json, chunks.bin);
  return { gltf: wrapped.json, buffer, assembly };
}
function buildLivePreviewContent(productId, opts) {
  const shareId = (opts && opts.shareId) || '';
  const livePrefix = shareId ? ('/live-preview-share/' + encodeURIComponent(shareId) + '/') : '/live-preview/';
  const base = loadPublishedTemplate();
  if (!base) return null;
  const detail = productDetail(productId);
  if (!detail) return null;
  const model = productModel(productId);
  let product = (base.products || []).find((p) => p && p.id === productId) || null;
  if (!product) {
    product = {
      id: detail.id, name: detail.name, modelCode: detail.modelCode, productNo: detail.productNo || null,
      intro: detail.intro || '', categoryId: detail.categoryId || null, breadcrumb: [],
      tags: detail.tags || [], coverRef: null, model: null, parameters: [], documents: [], posters: [],
      price: null, relatedCaseIds: [], downloadPolicy: 'forbidden', version: 1, revision: detail.revision, demoFlag: false,
    };
  }
  product = Object.assign({}, product, {
    id: detail.id,
    name: detail.name,
    modelCode: detail.modelCode,
    intro: detail.intro || product.intro || '',
    revision: detail.revision,
  });
  const coverAsset = detail.coverAssetId ? db.prepare('SELECT * FROM assets WHERE id=?').get(detail.coverAssetId) : null;
  if (coverAsset) {
    product.coverRef = {
      id: coverAsset.id, kind: 'cover', originalName: coverAsset.originalName, size: coverAsset.size,
      mime: coverAsset.mime, sha256: coverAsset.sha256,
      path: shareId ? ('/api/shared/items/' + encodeURIComponent(shareId) + '/assets/' + coverAsset.id) : ('/api/files/' + coverAsset.id),
      downloadable: false,
    };
  }
  const previewLimit = previewSupportOf(productId);
  if (model && model.glbAssetId && previewLimit.supported === false
      && (previewLimit.code === 'MODEL_FILE_TOO_LARGE' || previewLimit.code === 'MODEL_JSON_TOO_LARGE')) {
    /* R16：超大/碎片化模型不在此生成 data.json（避免 5GB 内存与 54s 主线程阻塞），前端按预览支持信息显示提示。 */
    product.model = {
      modelVersionId: model.id,
      version: model.version,
      unsupported: true,
      code: previewLimit.code,
      reason: previewLimit.reason,
      glbRef: null,
      unit: 'mm',
      hasStep: true,
      explodeSupported: false,
      stats: { partCount: 0, meshCount: 0, triangleCount: 0, vertexCount: 0, materialCount: 0 },
      bbox: { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 } },
    };
  } else if (model && model.glbAssetId) {
    const glbAsset = db.prepare('SELECT * FROM assets WHERE id=?').get(model.glbAssetId);
    const glbAbs = glbAsset ? path.join(STORE_DIR, glbAsset.storageRelPath) : '';
    const mvRow = db.prepare('SELECT assemblyJson FROM model_versions WHERE id=?').get(model.id) || {};
    /* 实时预览统一使用「包根 GLB + 由此生成的完整装配树」，确保 gltf 节点索引与装配树完全一致 */
    let assembly = null;
    let modelPath = '/api/files/' + model.glbAssetId;
    let meta = null;
    if (glbAbs) {
      const wrapped = buildWrappedGlb(glbAbs);
      if (wrapped) {
        assembly = wrapped.assembly;
        modelPath = livePrefix + encodeURIComponent(productId) + '/model.glb';
        meta = glbMetaFromGltf(wrapped.gltf);
        rememberLiveGlb(model.id, wrapped.buffer);
      }
    }
    product.model = {
      modelVersionId: model.id,
      version: model.version,
      glbRef: {
        id: model.glbAssetId, kind: 'glb', originalName: (glbAsset && glbAsset.originalName) || 'model.glb',
        size: glbAsset ? glbAsset.size : 0, mime: 'model/gltf-binary',
        sha256: glbAsset ? glbAsset.sha256 : '', path: modelPath, downloadable: false,
      },
      assembly: assembly || undefined,
      unit: 'mm',
      bbox: meta ? meta.bbox : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, size: { x: 0, y: 0, z: 0 } },
      stats: meta ? meta.stats : { partCount: 0, meshCount: 0, triangleCount: 0, vertexCount: 0, materialCount: 0 },
      explodeSupported: true,
      hasStep: true,
    };
  } else {
    product.model = null;
  }
  const data = Object.assign({}, base, { products: [product], title: detail.name || base.title || '产品预览', demoFlag: false });
  return data;
}

app.get('/live-preview/:pid/data.json', async (req, reply) => {
  const lim = previewSupportOf(req.params.pid);
  if (lim && lim.supported === false && (lim.code === 'MODEL_FILE_TOO_LARGE' || lim.code === 'MODEL_JSON_TOO_LARGE')) {
    return reply.code(413).send({ error: lim.reason, code: lim.code, previewSupport: lim });
  }
  const data = buildLivePreviewContent(req.params.pid);
  if (!data) return reply.code(404).send({ error: '预览数据不可用' });
  reply.header('content-type', 'application/json; charset=utf-8');
  reply.header('cache-control', 'no-store');
  return reply.send(JSON.stringify(data));
});
app.get('/live-preview/:pid/model.glb', async (req, reply) => {
  const pid = req.params.pid;
  const lim = previewSupportOf(pid);
  if (lim && lim.supported === false && (lim.code === 'MODEL_FILE_TOO_LARGE' || lim.code === 'MODEL_JSON_TOO_LARGE')) {
    return reply.code(413).send({ error: lim.reason, code: lim.code, previewSupport: lim });
  }
  const model = productModel(pid);
  if (!model || !model.glbAssetId) return reply.code(404).send('no model');
  let buf = liveGlbCache.get(model.id) || null;
  if (!buf) {
    const asset = db.prepare('SELECT storageRelPath FROM assets WHERE id=?').get(model.glbAssetId);
    const abs = asset ? path.join(STORE_DIR, asset.storageRelPath) : '';
    const wrapped = abs ? buildWrappedGlb(abs) : null;
    if (!wrapped) return reply.code(404).send('model convert failed');
    buf = wrapped.buffer;
    rememberLiveGlb(model.id, buf);
  }
  reply.header('content-type', 'model/gltf-binary');
  reply.header('cache-control', 'no-store');
  return reply.send(buf);
});

app.get('/live-preview/:pid', (req, reply) => reply.redirect('/live-preview/' + encodeURIComponent(req.params.pid) + '/index.html'));
app.get('/live-preview/:pid/*', async (req, reply) => {
  const relRaw = req.params['*'] || '';
  if (!relRaw) return reply.redirect('/live-preview/' + encodeURIComponent(req.params.pid) + '/index.html');
  const abs = resolveMobileBookPath(relRaw);
  if (!abs) return reply.code(404).send('not found');
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return reply.code(404).send('not found');
  const ext = path.extname(abs).toLowerCase();
  reply.header('cache-control', 'no-store');
  /* 实时预览嵌入编辑页：跳过产品书宣传板封面，直接进三维 */
  if (ext === '.html') {
    try {
      let html = fs.readFileSync(abs, 'utf8');
      html = html.replace('<html', '<html data-pb-boot-skip');
      reply.header('content-type', 'text/html; charset=utf-8');
      return reply.send(html);
    } catch (e) { /* 回退为静态文件 */ }
  }
  reply.header('content-type', MOBILE_BOOK_MIME[ext] || 'application/octet-stream');
  return reply.send(fs.createReadStream(abs));
});

/* ---------- 共享资料的三维实时预览（/live-preview-share/:id/:pid/...）：同一套 viewer，按共享所属账号取数据 ---------- */
function sharePreviewCtx(req, reply) {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return null;
  const pid = String(req.params.pid || '');
  try {
    const where = shareProductScopeWhere(ctx.it);
    const odb = ownerDbOf(ctx.it);
    const row = odb.prepare(`SELECT p.id FROM products p WHERE p.id=? AND (${where.sql})`).get(pid, ...where.params);
    if (!row) { reply.code(404).send({ error: '该产品不在共享范围内' }); return null; }
  } catch {
    reply.code(404).send({ error: '该产品不在共享范围内' });
    return null;
  }
  return ctx;
}
function shareOwnerAccountOf(it) {
  if (it && it.ownerType === 'org' && it.orgId) {
    const lib = permStore.getOrgLibrary(it.orgId);
    if (lib && lib.libraryAccount) return lib.libraryAccount;
  }
  return (it && (it.ownerAccount || it.createdBy)) || '';
}
app.get('/live-preview-share/:id/:pid/data.json', async (req, reply) => {
  const ctx = sharePreviewCtx(req, reply);
  if (!ctx) return undefined;
  const owner = shareOwnerAccountOf(ctx.it);
  const prev = req.account || '';
  const switched = !!owner && !sameAccount(owner, prev);
  if (switched) tenant.enterAccount(owner, { actor: prev, shareId: ctx.it.id });
  try {
    const lim = previewSupportOf(req.params.pid);
    if (lim && lim.supported === false && (lim.code === 'MODEL_FILE_TOO_LARGE' || lim.code === 'MODEL_JSON_TOO_LARGE')) {
      return reply.code(413).send({ error: lim.reason, code: lim.code, previewSupport: lim });
    }
    const data = buildLivePreviewContent(req.params.pid, { shareId: ctx.it.id });
    if (!data) return reply.code(404).send({ error: '预览数据不可用' });
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('cache-control', 'no-store');
    return reply.send(JSON.stringify(data));
  } finally {
    if (switched) tenant.enterAccount(prev, {});
  }
});
app.get('/live-preview-share/:id/:pid/model.glb', async (req, reply) => {
  const ctx = sharePreviewCtx(req, reply);
  if (!ctx) return undefined;
  const owner = shareOwnerAccountOf(ctx.it);
  const prev = req.account || '';
  const switched = !!owner && !sameAccount(owner, prev);
  if (switched) tenant.enterAccount(owner, { actor: prev, shareId: ctx.it.id });
  try {
    const lim = previewSupportOf(req.params.pid);
    if (lim && lim.supported === false && (lim.code === 'MODEL_FILE_TOO_LARGE' || lim.code === 'MODEL_JSON_TOO_LARGE')) {
      return reply.code(413).send({ error: lim.reason, code: lim.code, previewSupport: lim });
    }
    const model = productModel(req.params.pid);
    if (!model || !model.glbAssetId) return reply.code(404).send('no model');
    let buf = liveGlbCache.get(model.id) || null;
    if (!buf) {
      const asset = db.prepare('SELECT storageRelPath FROM assets WHERE id=?').get(model.glbAssetId);
      const abs = asset ? path.join(STORE_DIR, asset.storageRelPath) : '';
      const wrapped = abs ? buildWrappedGlb(abs) : null;
      if (!wrapped) return reply.code(404).send('model convert failed');
      buf = wrapped.buffer;
      rememberLiveGlb(model.id, buf);
    }
    reply.header('content-type', 'model/gltf-binary');
    reply.header('cache-control', 'no-store');
    return reply.send(buf);
  } finally {
    if (switched) tenant.enterAccount(prev, {});
  }
});
app.get('/live-preview-share/:id/:pid', (req, reply) => reply.redirect('/live-preview-share/' + encodeURIComponent(req.params.id) + '/' + encodeURIComponent(req.params.pid) + '/index.html'));
app.get('/live-preview-share/:id/:pid/*', async (req, reply) => {
  const ctx = sharePreviewCtx(req, reply);
  if (!ctx) return undefined;
  const relRaw = req.params['*'] || '';
  if (!relRaw) return reply.redirect('/live-preview-share/' + encodeURIComponent(req.params.id) + '/' + encodeURIComponent(req.params.pid) + '/index.html');
  const abs = resolveMobileBookPath(relRaw);
  if (!abs) return reply.code(404).send('not found');
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return reply.code(404).send('not found');
  const ext = path.extname(abs).toLowerCase();
  reply.header('cache-control', 'no-store');
  if (ext === '.html') {
    try {
      let html = fs.readFileSync(abs, 'utf8');
      html = html.replace('<html', '<html data-pb-boot-skip');
      reply.header('content-type', 'text/html; charset=utf-8');
      return reply.send(html);
    } catch (e) { /* 回退为静态文件 */ }
  }
  reply.header('content-type', MOBILE_BOOK_MIME[ext] || 'application/octet-stream');
  return reply.send(fs.createReadStream(abs));
});

/* ---------- 共享资料：项目文件清单 / 整包下载 / 单个项目文件下载（受共享等级限制） ---------- */
function shareDownloadCtx(req, reply, need) {
  const ctx = sharePreviewCtx(req, reply);
  if (!ctx) return null;
  const { it, own, expired } = ctx;
  const wantAll = need !== 'model';
  const ok = own || (!expired && (wantAll ? sharePermissionAllows(it, 'download') : sharePermissionAllows(it, 'model')));
  if (!ok) {
    const lvl = SHARE_LEVELS.includes(it.permissionLevel) ? it.permissionLevel : 'download';
    const msg = expired ? '该共享已过期' : (wantAll
      ? (lvl === 'model' ? '该共享仅允许下载模型（STEP / IGS），下载全部文件未开放' : '该共享仅允许浏览，不能下载')
      : '该共享仅允许浏览，不能下载');
    reply.code(403).send({ error: msg });
    return null;
  }
  return ctx;
}
function withShareOwner(it, req, fn) {
  const owner = shareOwnerAccountOf(it);
  const prev = req.account || '';
  const switched = !!owner && !sameAccount(owner, prev);
  if (switched) tenant.enterAccount(owner, { actor: prev, shareId: it.id });
  try { return fn(); } finally { if (switched) tenant.enterAccount(prev, {}); }
}
app.get('/api/shared/items/:id/products/:pid/project-files', async (req, reply) => {
  /* 清单只列文件信息，任何共享等级都可读（真正的下载动作各自校验） */
  const ctx = sharePreviewCtx(req, reply);
  if (!ctx) return undefined;
  const scope = ctx.own ? 'all' : (ctx.expired ? 'none' : shareDownloadScope(ctx.it));
  return withShareOwner(ctx.it, req, () => {
    const manifest = projectFilesPublic(req.params.pid);
    if (!manifest) return reply.code(404).send({ error: '产品不存在' });
    const files = manifest.files.map((f) => Object.assign({}, f, {
      isModel: f.category === 'model' || f.category === 'source',
      downloadable: scope === 'all' ? true : (scope === 'model' && (f.category === 'model' || f.category === 'source')),
    }));
    return Object.assign({}, manifest, { files, downloadScope: scope, canDownloadAll: scope === 'all' });
  });
});
app.get('/api/shared/items/:id/products/:pid/project-asset/:assetId', async (req, reply) => {
  const ctx = shareDownloadCtx(req, reply, 'model');
  if (!ctx) return undefined;
  const scope = ctx.own ? 'all' : (ctx.expired ? 'none' : shareDownloadScope(ctx.it));
  return withShareOwner(ctx.it, req, () => {
    let manifest = null;
    try { manifest = projectFilesInternal(req.params.pid); } catch { manifest = null; }
    if (!manifest) return reply.code(404).send({ error: '产品不存在' });
    const f = manifest.files.find((x) => x.assetId === String(req.params.assetId || ''));
    if (!f || !f.abs) return reply.code(404).send({ error: '文件不在共享范围内' });
    const isModelFile = f.category === 'model' || f.category === 'source';
    if (scope !== 'all' && !(scope === 'model' && isModelFile)) {
      return reply.code(403).send({ error: '该共享仅允许下载模型文件（STEP / IGS）' });
    }
    let st = null;
    try { st = fs.statSync(f.abs); } catch { st = null; }
    if (!st || !st.isFile()) return reply.code(404).send({ error: '文件已丢失' });
    const fname = String(f.fileName || 'file');
    reply.header('content-type', 'application/octet-stream');
    reply.header('content-length', st.size);
    reply.header('cache-control', 'no-store');
    reply.header('content-disposition', 'attachment; filename="' + encodeURIComponent(fname) + '"; filename*=UTF-8\'\'' + encodeURIComponent(fname));
    return reply.send(fs.createReadStream(f.abs));
  });
});
app.get('/api/shared/items/:id/products/:pid/project-files.zip', async (req, reply) => {
  const ctx = shareDownloadCtx(req, reply, 'all');
  if (!ctx) return undefined;
  return withShareOwner(ctx.it, req, () => {
    let manifest;
    try { manifest = projectFilesInternal(req.params.pid); } catch (e) { return reply.code(400).send({ error: (e && e.message) || '项目文件读取失败' }); }
    if (!manifest) return reply.code(404).send({ error: '产品不存在' });
    let selected = manifest.files;
    const rawIds = req.query && req.query.ids;
    if (rawIds) {
      const ids = String(Array.isArray(rawIds) ? rawIds.join(',') : rawIds).split(',').map((s) => s.trim()).filter(Boolean);
      if (ids.length) selected = manifest.files.filter((f) => ids.includes(f.assetId));
    }
    if (!selected.length) return reply.code(400).send({ error: manifest.files.length ? '请至少选择一个要下载的文件' : '该产品暂无可下载的项目文件' });
    const safeName = String(manifest.productName || '项目').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 60) || '项目';
    const used = new Set();
    const zip = new ZipArchive({ zlib: { level: 6 } });
    zip.on('warning', (err) => { if (err && err.code !== 'ENOENT') console.warn('[project-files] zip warning', err.message); });
    zip.on('error', (err) => {
      console.error('[project-files] zip failed', err);
      try { reply.raw.destroy(err); } catch { /* ignore */ }
    });
    for (const f of selected) {
      const folder = (PROJECT_FILE_GROUPS[f.category] || { dir: '99_其他' }).dir;
      const relative = f.category === 'project'
        ? safeProjectRelativePath(f.relativePath, f.fileName || f.assetId)
        : safeProjectRelativePath(path.posix.basename(String(f.fileName || f.assetId).replace(/\\/g, '/')), f.assetId);
      /* 已是压缩格式（zip/rar/视频/图片/glb）直接存储，不再二次压缩：大幅减少 CPU 与等待 */
      const _store = /\.(zip|rar|7z|iso|mp4|mkv|avi|mov|jpg|jpeg|png|gif|webp|glb|mp3|flac)$/i.test(String(f.relativePath || f.fileName || ''));
      zip.file(f.abs, { name: uniqueZipPath(folder + '/' + relative, used), store: _store });
    }
    reply.header('content-type', 'application/zip');
    reply.header('cache-control', 'no-store');
    reply.header('content-disposition', `attachment; filename="project-files-${encodeURIComponent(manifest.productId)}.zip"; filename*=UTF-8''${encodeURIComponent(safeName + '-项目文件.zip')}`);
    void zip.finalize();
    return reply.send(zip);
  });
});

app.post('/api/products/:id/documents', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  const part = await readFilePart(req);
  const a = await saveUpload(part, 'docs');
  const fields = part.fields || {};
  const name = safeText(fields.name && fields.name.value).trim() || a.originalName;
  const kind = safeText(fields.kind && fields.kind.value).trim() || (a.ext === '.pdf' ? 'pdf' : 'doc');
  const version = safeText(fields.version && fields.version.value).trim() || '';
  const lang = safeText(fields.lang && fields.lang.value).trim() || '中文';
  const docId = rid('pdoc_');
  db.prepare(
    `INSERT INTO product_documents(id,productId,assetId,name,kind,version,lang,downloadable,sort)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).run(docId, id, a.id, name, kind, version, lang, 1, 0);
  db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(now(), id);

  return productDetail(id);
});

app.delete('/api/products/:id/documents/:docId', async (req, reply) => {
  if (!requireProductPerm(req, reply, req.params.id, 'edit')) return;
  const d = db.prepare('SELECT * FROM product_documents WHERE id=? AND productId=?').get(req.params.docId, req.params.id);
  if (!d) return reply.code(404).send({ error: '说明书不存在' });
  db.prepare('DELETE FROM product_documents WHERE id=?').run(d.id);
  db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(now(), req.params.id);

  return { ok: true };
});

app.put('/api/products/:id/documents/:docId', async (req, reply) => {
  if (!requireProductPerm(req, reply, req.params.id, 'edit')) return;
  const d = db.prepare('SELECT * FROM product_documents WHERE id=? AND productId=?').get(req.params.docId, req.params.id);
  if (!d) return reply.code(404).send({ error: '说明书不存在' });
  const b = req.body || {};
  const name = b.name !== undefined ? (safeText(b.name).trim() || d.name) : d.name;
  const version = b.version !== undefined ? safeText(b.version).trim() : d.version;
  const lang = b.lang !== undefined ? safeText(b.lang).trim() : d.lang;
  const downloadable = b.downloadable !== undefined ? (b.downloadable ? 1 : 0) : d.downloadable;
  db.prepare('UPDATE product_documents SET name=?,version=?,lang=?,downloadable=? WHERE id=?')
    .run(name, version, lang, downloadable, d.id);

  return productDetail(req.params.id);
});

app.post('/api/products/:id/posters', async (req, reply) => {
  const id = req.params.id;
  if (!requireProductPerm(req, reply, id, 'edit')) return;
  const part = await readFilePart(req);
  const a = await saveUpload(part, 'posters');
  const posterId = rid('pposter_');
  db.prepare('INSERT INTO product_posters(id,productId,assetId,downloadable,sort) VALUES (?,?,?,?,?)').run(posterId, id, a.id, 1, 0);
  db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(now(), id);

  return productDetail(id);
});

app.delete('/api/products/:id/posters/:posterId', async (req, reply) => {
  if (!requireProductPerm(req, reply, req.params.id, 'edit')) return;
  const p = db.prepare('SELECT * FROM product_posters WHERE id=? AND productId=?').get(req.params.posterId, req.params.id);
  if (!p) return reply.code(404).send({ error: '海报不存在' });
  db.prepare('DELETE FROM product_posters WHERE id=?').run(p.id);
  db.prepare('UPDATE products SET revision=revision+1,updatedAt=? WHERE id=?').run(now(), req.params.id);

  return { ok: true };
});

app.put('/api/products/:id/posters/:posterId', async (req, reply) => {
  if (!requireProductPerm(req, reply, req.params.id, 'edit')) return;
  const p = db.prepare('SELECT * FROM product_posters WHERE id=? AND productId=?').get(req.params.posterId, req.params.id);
  if (!p) return reply.code(404).send({ error: '海报不存在' });
  const b = req.body || {};
  const downloadable = b.downloadable !== undefined ? (b.downloadable ? 1 : 0) : p.downloadable;
  db.prepare('UPDATE product_posters SET downloadable=? WHERE id=?').run(downloadable, p.id);

  return productDetail(req.params.id);
});

/* ---------------- 公司资料（含 Logo / 资质图片） ---------------- */
function companyRow() {
  return db.prepare('SELECT * FROM company_profile WHERE id=?').get('company_main') || null;
}
function parseAssetIdList(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : [];
  } catch { return []; }
}
function companyDetail() {
  const cur = companyRow() || {
    id: 'company_main', name: '', brandLogoAssetId: null, intro: '', serviceScope: '', capabilities: '',
    qualificationAssetIds: '[]', contactPhone: '', contactEmail: '', website: '', publicFields: '[]', updatedAt: 0,
  };
  const brandLogoAssetId = cur.brandLogoAssetId || null;
  const qualificationAssetIds = parseAssetIdList(cur.qualificationAssetIds);
  return {
    ...cur,
    brandLogoAssetId,
    brandLogoUrl: brandLogoAssetId ? `/api/files/${encodeURIComponent(brandLogoAssetId)}` : null,
    qualificationAssetIds,
    qualificationUrls: qualificationAssetIds.map((id) => `/api/files/${encodeURIComponent(id)}`),
  };
}
function upsertCompany(fields) {
  const cur = companyRow() || {};
  const pick = (key, fallback) => (fields[key] !== undefined ? safeText(fields[key]) : safeText(fallback));
  const next = {
    name: pick('name', cur.name),
    intro: pick('intro', cur.intro),
    serviceScope: pick('serviceScope', cur.serviceScope),
    capabilities: pick('capabilities', cur.capabilities),
    contactPhone: pick('contactPhone', cur.contactPhone),
    contactEmail: pick('contactEmail', cur.contactEmail),
    website: pick('website', cur.website),
    brandLogoAssetId: fields.brandLogoAssetId !== undefined
      ? (safeText(fields.brandLogoAssetId).trim() || null)
      : (cur.brandLogoAssetId || null),
    qualificationAssetIds: fields.qualificationAssetIds !== undefined
      ? parseAssetIdList(JSON.stringify(fields.qualificationAssetIds))
      : parseAssetIdList(cur.qualificationAssetIds),
  };
  db.prepare(
    `INSERT INTO company_profile(id,name,brandLogoAssetId,intro,serviceScope,capabilities,qualificationAssetIds,contactPhone,contactEmail,website,publicFields,updatedAt)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name,brandLogoAssetId=excluded.brandLogoAssetId,intro=excluded.intro,
       serviceScope=excluded.serviceScope,capabilities=excluded.capabilities,qualificationAssetIds=excluded.qualificationAssetIds,
       contactPhone=excluded.contactPhone,contactEmail=excluded.contactEmail,website=excluded.website,updatedAt=excluded.updatedAt`
  ).run('company_main', next.name, next.brandLogoAssetId || null, next.intro, next.serviceScope, next.capabilities,
    JSON.stringify(next.qualificationAssetIds), next.contactPhone, next.contactEmail, next.website, cur.publicFields || '[]', now());
  return companyDetail();
}
const COMPANY_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];

app.get('/api/company', async () => companyDetail());

app.put('/api/company', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', defaultResource(req))) return;
  const detail = upsertCompany(req.body || {});

  return detail;
});

app.post('/api/company/logo', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', defaultResource(req))) return;
  const part = await readFilePart(req);
  const ext = extOf(part.filename || '', part.mimetype);
  if (!COMPANY_IMAGE_EXTS.includes(ext)) return reply.code(400).send({ error: 'Logo 只支持图片' });
  const a = await saveUpload(part, 'posters');
  const detail = upsertCompany({ brandLogoAssetId: a.id });

  return { ok: true, assetId: a.id, brandLogoAssetId: a.id, brandLogoUrl: detail.brandLogoUrl, company: detail };
});

app.post('/api/company/qualifications', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', defaultResource(req))) return;
  const part = await readFilePart(req);
  const ext = extOf(part.filename || '', part.mimetype);
  if (!COMPANY_IMAGE_EXTS.includes(ext)) return reply.code(400).send({ error: '资质只支持图片' });
  const a = await saveUpload(part, 'posters');
  const cur = companyDetail();
  const qualificationAssetIds = [...cur.qualificationAssetIds, a.id];
  const detail = upsertCompany({ qualificationAssetIds });

  return { ok: true, assetId: a.id, qualificationAssetIds: detail.qualificationAssetIds, qualificationUrls: detail.qualificationUrls };
});

app.delete('/api/company/qualifications/:assetId', async (req, reply) => {
  if (!requirePerm(req, reply, 'manage_project', defaultResource(req))) return;
  const cur = companyDetail();
  const assetId = String(req.params.assetId || '');
  const qualificationAssetIds = cur.qualificationAssetIds.filter((x) => x !== assetId);
  if (qualificationAssetIds.length === cur.qualificationAssetIds.length) {
    return reply.code(404).send({ error: '资质图片不存在' });
  }
  const detail = upsertCompany({ qualificationAssetIds });

  return { ok: true, qualificationAssetIds: detail.qualificationAssetIds, qualificationUrls: detail.qualificationUrls };
});


const WS_ROOT = path.join(DATA_DIR,'workspace');
const WS_JSON = path.join(WS_ROOT, 'workspace.json');
const WS_FILE_DIR = path.join(WS_ROOT, 'files');
const WS_ALLOWED_EXTS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp',
  '.zip', '.rar', '.7z', '.step', '.stp', '.iges', '.igs', '.glb', '.gltf', '.stl', '.dxf', '.dwg']);
/* 可安全内联预览的文件类型；仅用于双击文件卡片预览，其它类型仍按附件下载。 */
const WS_INLINE_MIME = {
  '.pdf': 'application/pdf',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8',
};

const workspaceReads=new WeakMap();
function workspaceError(){
  return Object.assign(Error('工作区索引损坏、不可读或已变化，已停止写入，请检查原文件及备份。'),{statusCode:503});
}
function readWorkspace(){
  let raw;
  try{raw=fs.readFileSync(WS_JSON);}
  catch(e){
    if(e.code!=='ENOENT')throw workspaceError();
    try{
      const names=fs.readdirSync(WS_ROOT);
      if(names.some(k=>k.toLowerCase().startsWith('workspace.json.bak')))throw workspaceError();
      if(names.some(k=>k.toLowerCase()==='files')){
        if(!fs.lstatSync(WS_FILE_DIR).isDirectory())throw workspaceError();
        for(const entry of fs.readdirSync(WS_FILE_DIR,{withFileTypes:true})){
          if(!entry.isDirectory()||entry.isSymbolicLink()||
             fs.readdirSync(path.join(WS_FILE_DIR,entry.name)).length)throw workspaceError();
        }
      }
    }catch(err){if(err.code!=='ENOENT')throw workspaceError();}
    raw=null;
  }
  let ws;
  try{ws=raw===null?{folders:[],files:[]}:JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));}
  catch{throw workspaceError();}
  for(const key of ['files','folders']){
    if(!Array.isArray(ws?.[key]))throw workspaceError();
    const ids=new Set();
    for(const item of ws[key]){
      if(!item||typeof item.id!=='string'||!item.id||ids.has(item.id))throw workspaceError();
      const text=value=>typeof value==='string'&&value.trim().length>0;
      if(!text(item.id)||!text(item.name)||!text(item.ownerAccount))throw workspaceError();
      // Older personal workspaces omit space and orgId.
      if(item.space!=null&&!['personal','org'].includes(item.space))throw workspaceError();
      if(item.space==='org'&&!text(item.orgId))throw workspaceError();
      if(key==='files'){
        if(!Number.isSafeInteger(item.size)||item.size<0||!text(item.storedName)||
           /[\\/\0:]/.test(item.storedName)||['.','..'].includes(item.storedName))throw workspaceError();
      }
      ids.add(item.id);
    }
  }
  workspaceReads.set(ws,raw);
  return ws;
}
function writeWorkspace(ws){
  if(!workspaceReads.has(ws))throw workspaceError();
  const raw=workspaceReads.get(ws);
  fs.mkdirSync(WS_ROOT,{recursive:true});
  const id=Date.now()+'-'+crypto.randomUUID();
  const tmp=WS_JSON+'.'+id+'.tmp';
  try {
    fs.writeFileSync(tmp,JSON.stringify(ws,null,2),{flag:'wx',flush:true});
    if(raw===null)fs.linkSync(tmp,WS_JSON);
    else {
      if(!fs.readFileSync(WS_JSON).equals(raw))throw workspaceError();
      const backup=WS_JSON+'.bak-'+id;
      fs.writeFileSync(backup,raw,{flag:'wx',flush:true});
      if(!fs.readFileSync(backup).equals(raw))throw workspaceError();
      fs.renameSync(tmp,WS_JSON);
    }
    workspaceReads.delete(ws);
  }catch{throw workspaceError();}
  finally{try{fs.unlinkSync(tmp);}catch{}}
}
function wsId(prefix) { return prefix + crypto.randomBytes(6).toString('hex'); }
function wsFilesOf(account) { return readWorkspace().files.filter((f) => sameAccount(f.ownerAccount, account)); }
function wsFileOf(account, id) { return readWorkspace().files.find((f) => sameAccount(f.ownerAccount, account) && f.id === id) || null; }
function wsFolderOf(account, id) { return readWorkspace().folders.find((f) => sameAccount(f.ownerAccount, account) && f.id === id) || null; }
function wsFilesInFolder(account, folderId) { return readWorkspace().files.filter((f) => sameAccount(f.ownerAccount, account) && (folderId ? f.folderId === folderId : !f.folderId)); }

/* 共享范围：file/folder/filesAll（文件）、workspace（整个工作区）、
 * project（非标项目）、product/category/productsAll（产品库）、kb/kbCategory/kbAll（知识库）。 */
const SHARE_ITEM_SCOPES = ['file', 'folder', 'filesAll', 'workspace', 'project', 'product', 'category', 'productsAll', 'kb', 'kbCategory', 'kbAll'];
const KB_SHARE_SCOPES = ['kb', 'kbCategory', 'kbAll'];
const SHARE_LEVELS = ['view', 'model', 'download', 'transfer'];
/* view=仅浏览；model=可下载模型（STEP/IGS/GLB）；download=可下载全部文件；transfer=可转存（含全部文件） */
const SHARE_LEVEL_RANK = { view: 0, model: 1, download: 2, transfer: 3 };

function normalizeShare(it) {
  if (!it || typeof it !== 'object') return it;
  if (!['public', 'org', 'user'].includes(it.target)) it.target = 'public';
  if (!it.targetAccount) it.targetAccount = '';
  if (!it.targetName) it.targetName = '';
  if (!it.projectId) it.projectId = '';
  if (!it.downloadMode) it.downloadMode = 'release'; // 旧共享保持“需发放才能下载”，新共享显式 direct
  if (it.downloadMode !== 'direct') it.downloadMode = 'release';
  if (it.scopeType === 'all') it.scopeType = 'productsAll';
  if (!it.scopeKind || !SHARE_ITEM_SCOPES.includes(it.scopeKind)) it.scopeKind = it.scopeType;
  if (!SHARE_LEVELS.includes(it.permissionLevel)) it.permissionLevel = 'download';
  if (it.expiresAt == null || !Number.isFinite(Number(it.expiresAt))) it.expiresAt = 0;
  if (it.scopePath == null) it.scopePath = '';
  if (!it.fileSpace && ['file', 'folder', 'filesAll', 'workspace'].includes(it.scopeType)) it.fileSpace = 'personal';
  if (!it.fileOrgId) it.fileOrgId = '';
  return it;
}
function readShareItems() { return readSharedItems().map(normalizeShare); }
function shareExpired(it) {
  const t = Number(it && it.expiresAt) || 0;
  return t > 0 && t <= Date.now();
}
function shareEffectiveStatus(it) {
  if (!it) return '';
  const s = it.status || 'approved';
  return s === 'approved' && shareExpired(it) ? 'expired' : s;
}
function sharePermissionAllows(item, action) {
  if (!item) return false;
  const lvl = SHARE_LEVELS.includes(item.permissionLevel) ? item.permissionLevel : 'download';
  if (action === 'view') return true;
  if (action === 'model') return lvl === 'model' || lvl === 'download' || lvl === 'transfer';
  if (action === 'download') return lvl === 'download' || lvl === 'transfer';
  if (action === 'transfer') return lvl === 'transfer' && item.target !== 'user';
  return false;
}
/* 共享下载范围：all=全部文件；model=仅模型（STEP/IGS/GLB）；none=仅浏览 */
function shareDownloadScope(it) {
  if (!it) return 'none';
  const lvl = SHARE_LEVELS.includes(it.permissionLevel) ? it.permissionLevel : 'download';
  if (lvl === 'model') return 'model';
  if (lvl === 'download' || lvl === 'transfer') return 'all';
  return 'none';
}
const SHARE_MODEL_EXT_RE = /\.(step|stp|igs|iges|glb|gltf|stl|3mf)$/i;
function shareFileIsModel(f) {
  if (!f) return false;
  const id = String(f.id || '');
  if (/:glb:/.test(id) || /:src:/.test(id)) return true;
  if (f.category === 'model' || f.category === 'source') return true;
  return SHARE_MODEL_EXT_RE.test(String(f.name || f.fileName || ''));
}
/* 单个共享文件是否允许下载：own 全部；否则按共享等级（全部 / 仅模型） */
function shareDownloadable(it, own, expired, f) {
  if (f && f.downloadable === false) return false;
  if (own) return true;
  if (expired || !it) return false;
  if (sharePermissionAllows(it, 'download')) return true;
  return sharePermissionAllows(it, 'model') && shareFileIsModel(f);
}
function wsFolderInScope(f, space, orgId, account) {
  if (!f) return false;
  const sp = (f.space || 'personal') === 'org' ? 'org' : 'personal';
  if (sp !== space) return false;
  return space === 'org' ? f.orgId === orgId : sameAccount(f.ownerAccount, account);
}
function wsFolderSubtreeIds(ws, rootId, space, orgId, account) {
  const byParent = new Map();
  for (const f of (ws && ws.folders) || []) {
    if (!wsFolderInScope(f, space, orgId, account)) continue;
    const key = f.parentId || '';
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(f.id);
  }
  const out = [];
  const seen = new Set();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const child of byParent.get(id) || []) stack.push(child);
  }
  return out;
}
function wsFolderPath(ws, folderId) {
  if (!folderId) return '';
  const byId = new Map(((ws && ws.folders) || []).map((f) => [f.id, f]));
  const names = [];
  const seen = new Set();
  let cur = byId.get(folderId);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    names.unshift(cur.name || '');
    cur = cur.parentId ? byId.get(cur.parentId) : null;
  }
  return names.filter(Boolean).join(' / ');
}
function wsFolderNameTaken(ws, space, orgId, account, parentId, name, excludeId) {
  const pid = String(parentId || '');
  const key = String(name || '').trim().toLowerCase();
  return ws.folders.some((f) => f.id !== excludeId
    && wsFolderInScope(f, space, orgId, account)
    && String(f.parentId || '') === pid
    && String(f.name || '').trim().toLowerCase() === key);
}
function ownerFilesOf(item) {
  const ws = readWorkspace();
  const account = item.createdBy || item.ownerAccount || '';
  const space = item.fileSpace === 'org' ? 'org' : 'personal';
  const orgId = item.fileOrgId || item.orgId || '';
  const all = ws.files.filter((f) => wsFolderInScope(f, space, orgId, account));
  const t = item.scopeType;
  if (t === 'file') return all.filter((f) => f.id === item.scopeId);
  if (t === 'folder') {
    const ids = new Set(wsFolderSubtreeIds(ws, item.scopeId, space, orgId, account));
    return all.filter((f) => f.folderId && ids.has(f.folderId));
  }
  if (t === 'filesAll' || t === 'workspace') return all;
  return [];
}
function ownerDbOf(item) {
  /* 组织共享统一读组织资料库，避免“由谁发起”导致读到发起人的空个人库。 */
  if (item && item.ownerType === 'org' && item.orgId) {
    const lib = permStore.getOrgLibrary(item.orgId);
    if (lib && lib.libraryAccount) return tenant.dbFor(lib.libraryAccount);
  }
  return tenant.dbFor((item && (item.ownerAccount || item.createdBy)) || tenant.DEFAULT_ACCOUNT);
}
function shareProjectOf(item) {
  if (!item || item.scopeType !== 'project') return null;
  try { return ownerDbOf(item).prepare('SELECT * FROM project_cases WHERE id=?').get(item.scopeId) || null; } catch { return null; }
}
/* R05：公共/组织共享的可见产品 = 已发布 且 非测试记录（modelCode 以 TEST- 开头）；测试项仅管理端可见。 */
function isShareVisibleProduct(row) {
  return !!row && row.status === 'published' && !/^TEST-/i.test(String(row.modelCode || ''));
}
function shareProductsOf(item) {
  const odb = ownerDbOf(item);
  const t = item.scopeType;
  /* R05：公共/组织共享只包含已发布、非测试记录（modelCode 以 TEST- 开头）；草稿/测试项不进入共享目录（管理端仍可见）。 */
  if (t === 'product') { try { return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE id=? AND status='published' AND modelCode NOT LIKE 'TEST-%'").all(item.scopeId); } catch { return []; } }
  if (t === 'category') {
    try {
      const ids = odb.prepare(`WITH RECURSIVE sub(id) AS (
        SELECT id FROM categories WHERE id=?
        UNION ALL SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
      ) SELECT id FROM sub`).all(item.scopeId).map((r) => r.id);
      if (!ids.length) return [];
      return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + ids.map(() => '?').join(',') + ')').all(...ids);
    } catch { return []; }
  }
  if (t === 'project') {
    try {
      const ids = odb.prepare('SELECT productId FROM case_product_relations WHERE caseId=? ORDER BY sort').all(item.scopeId).map((r) => r.productId);
      if (!ids.length) return [];
      return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND id IN (" + ids.map(() => '?').join(',') + ')').all(...ids);
    } catch { return []; }
  }
  if (t === 'kb') { try { return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE id=? AND status='published' AND modelCode NOT LIKE 'TEST-%'").all(item.scopeId); } catch { return []; } }
  if (t === 'kbAll' || t === 'kbCategory') {
    try {
      let ids = kbSubtreeIdsIn(odb);
      if (t === 'kbCategory') { const sub = new Set(catSubtreeIdsIn(odb, item.scopeId)); ids = ids.filter((x) => sub.has(x)); }
      if (!ids.length) return [];
      return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + ids.map(() => '?').join(',') + ')').all(...ids);
    } catch { return []; }
  }
  if (t === 'productsAll') { try { return odb.prepare("SELECT id,name,modelCode,productNo,coverAssetId,categoryId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%'").all(); } catch { return []; } }
  return [];
}
function shareProjectFiles(item) {
  const c = shareProjectOf(item);
  if (!c) return [];
  const out = [];
  if (c.coverAssetId) out.push({ id: 'asset:case-cover:' + c.coverAssetId, assetId: c.coverAssetId, name: (c.name || '项目') + '-封面', size: 0, mime: 'image/*', kind: 'image', downloadable: true });
  if (c.videoAssetId) out.push({ id: 'asset:case-video:' + c.videoAssetId, assetId: c.videoAssetId, name: (c.name || '项目') + '-视频', size: 0, mime: 'video/*', kind: 'video', downloadable: true });
  try {
    const rows = ownerDbOf(item).prepare('SELECT * FROM case_media WHERE caseId=? ORDER BY sort').all(c.id);
    for (const m of rows) {
      if (!m.assetId) continue;
      out.push({
        id: 'asset:case-' + m.id + ':' + m.assetId,
        assetId: m.assetId,
        name: m.title || (m.kind === 'video' ? '项目视频' : '项目文件'),
        size: 0,
        mime: m.kind === 'video' ? 'video/*' : 'application/octet-stream',
        kind: m.kind,
        downloadable: !!m.downloadable,
      });
    }
  } catch { /* 忽略 */ }
  return out;
}
function categoryPathOf(odb, categoryId) {
  if (!categoryId) return '';
  try {
    const rows = odb.prepare('SELECT id,name,parentId FROM categories').all();
    const byId = new Map(rows.map((r) => [r.id, r]));
    const names = [];
    const seen = new Set();
    let cur = byId.get(categoryId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      names.unshift(cur.name || '');
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return names.filter(Boolean).join(' / ');
  } catch { return ''; }
}
function shareScopePathOf(item) {
  const t = item.scopeType;
  const ws = readWorkspace();
  if (t === 'file') {
    const f = ws.files.find((x) => x.id === item.scopeId);
    if (!f) return '';
    const p = f.folderId ? wsFolderPath(ws, f.folderId) : '';
    return (p ? p + ' / ' : '') + (f.name || '');
  }
  if (t === 'folder') return wsFolderPath(ws, item.scopeId);
  if (t === 'filesAll') return item.fileSpace === 'org' ? '全部组织文件' : '全部个人文件';
  if (t === 'workspace') return item.fileSpace === 'org' ? '组织工作区' : '个人工作区';
  if (t === 'project') { const c = shareProjectOf(item); return c ? (c.industry ? c.industry + ' / ' : '') + c.name : ''; }
  if (t === 'category') { const odb = ownerDbOf(item); return categoryPathOf(odb, item.scopeId); }
  if (t === 'product') {
    try {
      const p = ownerDbOf(item).prepare('SELECT name,categoryId FROM products WHERE id=?').get(item.scopeId);
      if (!p) return '';
      const cp = categoryPathOf(ownerDbOf(item), p.categoryId);
      return (cp ? cp + ' / ' : '') + p.name;
    } catch { return ''; }
  }
  if (t === 'kbAll') { try { const odb = ownerDbOf(item); return categoryPathOf(odb, kbRootIdIn(odb)) || '知识库'; } catch { return '知识库'; } }
  if (t === 'kbCategory') return categoryPathOf(ownerDbOf(item), item.scopeId);
  if (t === 'kb') {
    try {
      const odb = ownerDbOf(item);
      const p = odb.prepare('SELECT name,categoryId FROM products WHERE id=?').get(item.scopeId);
      if (!p) return '';
      const cp = categoryPathOf(odb, p.categoryId);
      return (cp ? cp + ' / ' : '') + p.name;
    } catch { return ''; }
  }
  return t === 'productsAll' ? '全部产品' : '';
}
function shareScopeName(item) {
  const t = item.scopeType;
  const odb = ownerDbOf(item);
  if (t === 'file') { const f = readWorkspace().files.find((x) => x.id === item.scopeId); return f ? f.name : '文件'; }
  if (t === 'folder') { const f = readWorkspace().folders.find((x) => x.id === item.scopeId); return f ? f.name : '文件夹'; }
  if (t === 'filesAll') return item.fileSpace === 'org' ? '全部组织文件' : '全部个人文件';
  if (t === 'workspace') return item.fileSpace === 'org' ? '整个组织工作区' : '整个个人工作区';
  if (t === 'project') { const c = shareProjectOf(item); return c ? c.name : '非标项目'; }
  if (t === 'product') { try { const r = odb.prepare('SELECT name FROM products WHERE id=?').get(item.scopeId); return r ? r.name : '产品'; } catch { return '产品'; } }
  if (t === 'category') { try { const r = odb.prepare('SELECT name FROM categories WHERE id=?').get(item.scopeId); return r ? r.name : '分类'; } catch { return '分类'; } }
  if (t === 'kbAll') return '全部知识库';
  if (t === 'kbCategory') { try { const r = odb.prepare('SELECT name FROM categories WHERE id=?').get(item.scopeId); return r ? r.name : '知识库分类'; } catch { return '知识库分类'; } }
  if (t === 'kb') { try { const r = odb.prepare('SELECT name FROM products WHERE id=?').get(item.scopeId); return r ? r.name : '知识资料'; } catch { return '知识资料'; } }
  return '全部产品';
}
function shareCount(item) {
  const t = item.scopeType;
  if (t === 'file' || t === 'folder' || t === 'filesAll' || t === 'workspace') return ownerFilesOf(item).length;
  if (t === 'project') return shareProjectFiles(item).length + shareProductsOf(item).length;
  return shareProductsOf(item).length;
}
function shareFolderList(item) {
  const t = item.scopeType;
  if (t !== 'folder' && t !== 'workspace') return [];
  const ws = readWorkspace();
  const account = item.createdBy || item.ownerAccount || '';
  const space = item.fileSpace === 'org' ? 'org' : 'personal';
  const orgId = item.fileOrgId || item.orgId || '';
  const allowed = new Set(t === 'folder'
    ? wsFolderSubtreeIds(ws, item.scopeId, space, orgId, account)
    : ws.folders.filter((f) => wsFolderInScope(f, space, orgId, account)).map((f) => f.id));
  const files = ws.files.filter((f) => wsFolderInScope(f, space, orgId, account));
  return ws.folders
    .filter((f) => allowed.has(f.id))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN'))
    .map((f) => {
      const sub = new Set(wsFolderSubtreeIds(ws, f.id, space, orgId, account));
      return {
        id: f.id, name: f.name, parentId: f.parentId || '',
        path: wsFolderPath(ws, f.id),
        fileCount: files.filter((x) => x.folderId && sub.has(x.folderId)).length,
      };
    });
}
/* ===== 共享资料 · 产品只读视图（「产品管理」共享浏览模式的数据源） =====
 * 共享可能来自其他账号，产品/分类/文档都必须从共享所有人的库里取，
 * 因此不能复用 /api/products；这里只暴露浏览所需字段，不带内部备注与下载口令。 */
function shareOwnerPriceOf(odb, productId) {
  try {
    return mapPrice(odb.prepare(
      'SELECT * FROM price_revisions WHERE productId=? AND isCurrent=1 ORDER BY revision DESC LIMIT 1'
    ).get(productId));
  } catch { return null; }
}
/* 整表一次取当前价（同产品取最高 revision）。
 * 共享库可能有上千个产品，逐产品查询在 SMB 共享盘上会变成上千次往返（10 秒以上），必须批量取。 */
function shareCurrentPricesOf(odb) {
  const map = new Map();
  try {
    const rows = odb.prepare('SELECT * FROM price_revisions WHERE isCurrent=1 ORDER BY revision DESC').all();
    for (const r of rows) {
      if (!r || map.has(r.productId)) continue;
      map.set(r.productId, mapPrice(r));
    }
  } catch { /* 旧库没有价格表时忽略 */ }
  return map;
}
function shareProductScopeWhere(item) {
  const t = item && item.scopeType;
  const PUB = "p.status='published' AND p.modelCode NOT LIKE 'TEST-%'";
  if (t === 'product') return { sql: 'p.id=? AND ' + PUB, params: [item.scopeId] };
  if (t === 'category') {
    let ids = [];
    try {
      ids = ownerDbOf(item).prepare(`WITH RECURSIVE sub(id) AS (
        SELECT id FROM categories WHERE id=?
        UNION ALL SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id
      ) SELECT id FROM sub`).all(item.scopeId).map((r) => r.id);
    } catch { ids = []; }
    if (!ids.length) return { sql: '0=1', params: [] };
    return { sql: PUB + ' AND p.categoryId IN (' + ids.map(() => '?').join(',') + ')', params: ids };
  }
  if (t === 'project') return { sql: PUB + ' AND p.id IN (SELECT productId FROM case_product_relations WHERE caseId=?)', params: [item.scopeId] };
  if (t === 'kb') return { sql: 'p.id=? AND ' + PUB, params: [item.scopeId] };
  if (t === 'kbAll' || t === 'kbCategory') {
    let ids = [];
    try {
      const odb = ownerDbOf(item);
      ids = kbSubtreeIdsIn(odb);
      if (t === 'kbCategory') { const sub = new Set(catSubtreeIdsIn(odb, item.scopeId)); ids = ids.filter((x) => sub.has(x)); }
    } catch { ids = []; }
    if (!ids.length) return { sql: '0=1', params: [] };
    return { sql: PUB + ' AND p.categoryId IN (' + ids.map(() => '?').join(',') + ')', params: ids };
  }
  if (t === 'productsAll') return { sql: PUB, params: [] };
  return { sql: '0=1', params: [] };
}
/* 只返回与共享产品相关的分类（含祖先、分类共享时含其子树），避免暴露无关分类。 */
function shareCategoryRowsOf(item, products) {
  const odb = ownerDbOf(item);
  let all = [];
  try { all = odb.prepare('SELECT id,parentId,name,sort FROM categories ORDER BY sort ASC, createdAt ASC').all(); }
  catch { return []; }
  if (!all.length) return [];
  if (item.scopeType === 'productsAll') return all;
  const byId = new Map(all.map((c) => [c.id, c]));
  const keep = new Set();
  const pushPath = (id) => {
    let cur = byId.get(id);
    let guard = 0;
    while (cur && guard++ < 12) { keep.add(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : null; }
  };
  (products || []).forEach((p) => { if (p && p.categoryId) pushPath(p.categoryId); });
  if (item.scopeType === 'category' && item.scopeId) {
    pushPath(item.scopeId);
    const seen = new Set();
    const stack = [item.scopeId];
    while (stack.length) {
      const id = stack.pop();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      keep.add(id);
      all.filter((c) => String(c.parentId || '') === String(id)).forEach((c) => stack.push(c.id));
    }
  }
  return all.filter((c) => keep.has(c.id));
}
function shareCatalogOf(item) {
  const empty = { products: [], categories: [], total: 0 };
  const t = item && item.scopeType;
  if (!['product', 'category', 'project', 'productsAll', 'kb', 'kbCategory', 'kbAll'].includes(t)) return empty;
  const odb = ownerDbOf(item);
  const where = shareProductScopeWhere(item);
  let rows = [];
  try {
    rows = odb.prepare(
      `SELECT p.id,p.name,p.modelCode,p.productNo,p.intro,p.categoryId,p.coverAssetId,p.status,
         p.downloadPolicy,p.revision,p.updatedAt,p.createdBy,c.name AS categoryName
       FROM products p LEFT JOIN categories c ON c.id=p.categoryId
       WHERE ${where.sql} ORDER BY p.updatedAt DESC`
    ).all(...where.params);
  } catch { rows = []; }
  /* 模型状态批量取：逐产品相关子查询在 SMB 共享盘上冷启动要十几次往返。
   * R08：当前状态必须与管理端同口径（isCurrent 优先、再按 version 降序），不能只按最高 version 取；
   * 同时另带“最新一次尝试”用于追溯失败记录。 */
  const statusMap = new Map();
  const curVersionMap = new Map();
  const latestAttemptMap = new Map();
  try {
    const mvs = odb.prepare('SELECT productId,convertStatus,version,isCurrent FROM model_versions ORDER BY isCurrent DESC, version DESC').all();
    for (const mv of mvs) {
      if (!mv || !mv.productId) continue;
      if (!statusMap.has(mv.productId)) {
        statusMap.set(mv.productId, mv.convertStatus || 'none');
        curVersionMap.set(mv.productId, Number(mv.version) || 0);
      }
      const cur = latestAttemptMap.get(mv.productId);
      if (!cur || (Number(mv.version) || 0) > (Number(cur.version) || 0)) {
        latestAttemptMap.set(mv.productId, { version: Number(mv.version) || 0, convertStatus: mv.convertStatus || 'none' });
      }
    }
  } catch { /* 无模型表时按 none 处理 */ }
  const prices = shareCurrentPricesOf(odb);
  const products = rows.map((r) => Object.assign({}, r, {
    revision: Number(r.revision) || 0,
    updatedAt: Number(r.updatedAt) || 0,
    modelStatus: statusMap.get(r.id) || 'none',
    currentVersion: curVersionMap.get(r.id) || 0,
    latestAttempt: latestAttemptMap.get(r.id) || null,
    price: prices.get(r.id) || null,
  }));
  const categories = shareCategoryRowsOf(item, products);
  return { products, categories, total: products.length };
}

/* ---- 共享资料 · 知识库只读视图（kb / kbCategory / kbAll） ---- */
/* 知识库的类型（根的直接子分类，按共享范围统计）与来源库分布。 */
function shareKbTypesAndSources(odb, where, root) {
  const types = [];
  try {
    const kids = odb.prepare('SELECT id,name,sort FROM categories WHERE parentId=? ORDER BY sort ASC, createdAt ASC').all(root);
    const cnt = new Map(odb.prepare(`SELECT p.categoryId AS cid, COUNT(*) AS n FROM products p WHERE ${where.sql} GROUP BY p.categoryId`).all(...where.params).map((r) => [r.cid, r.n]));
    for (const k of kids) {
      let n = 0;
      for (const id of catSubtreeIdsIn(odb, k.id)) n += cnt.get(id) || 0;
      if (n > 0) types.push({ id: k.id, name: k.name, count: n });
    }
    const uncat = cnt.get(root) || 0;
    if (uncat > 0) types.push({ id: KB_UNCAT, name: KB_UNCAT_NAME, count: uncat });
  } catch { /* 统计失败按空处理 */ }
  let sources = [];
  try {
    const srcRows = odb.prepare(`SELECT p.internalNote AS note FROM products p WHERE ${where.sql}`).all(...where.params);
    sources = kbSourceIndex(srcRows).sources;
  } catch { sources = []; }
  return { types, sources };
}
function shareKbPerms(it, own, expired) {
  return {
    canDownload: own || (!expired && sharePermissionAllows(it, 'download')),
    canDownloadModel: own || (!expired && sharePermissionAllows(it, 'model')),
    canTransfer: own || (!expired && sharePermissionAllows(it, 'transfer')),
    downloadScope: own ? 'all' : (expired ? 'none' : shareDownloadScope(it)),
    permissionLevel: it.permissionLevel || 'download',
    own: !!own,
  };
}
/* 共享浏览的统一权限校验（与 GET /api/shared/items/:id 口径一致）。 */
function shareViewOf(req, reply) {
  const v = sharedViewer(req);
  const it = readShareItems().find((x) => x.id === req.params.id);
  if (!it) { reply.code(404).send({ error: '共享记录不存在' }); return null; }
  const own = shareIsOwnerOrOrgAdmin(it, v);
  const expired = shareExpired(it);
  if (expired && !own) { reply.code(403).send({ error: '该共享已过期' }); return null; }
  if (!canViewShare(it, v) && !own) { reply.code(403).send({ error: '该共享尚未通过确认' }); return null; }
  return { it, own, expired };
}

function canViewShare(item, v) {
  if (!item) return false;
  if (sameAccount(item.createdBy, v.account) || sameAccount(item.ownerAccount, v.account)) return true;
  if (item.status !== 'approved') return false;
  if (shareExpired(item)) return false;
  if (item.target === 'public') return true;
  if (item.target === 'user') return !!(item.targetAccount && sameAccount(item.targetAccount, v.account));
  if (item.target === 'org') return !!(v.org && v.org.id === item.orgId);
  return false;
}
function isOrgAdmin(v) { return !!(v.org && (v.org.role === 'org_owner' || v.org.role === 'org_admin')); }
function shareIsOwnerOrOrgAdmin(item, v) {
  if (!item || !v) return false;
  if (sameAccount(item.createdBy, v.account) || sameAccount(item.ownerAccount, v.account)) return true;
  if (item.projectId) {
    const check = permStore.can(
      { account: v.account, orgId: v.org && v.org.id, orgRole: v.org && v.org.role },
      'share', { projectId: item.projectId, orgId: item.orgId, ownerAccount: item.ownerAccount || '' }
    );
    if (check.ok) return true;
  }
  return !!(item.ownerType === 'org' && v.org && item.orgId === v.org.id && isOrgAdmin(v));
}
function normalizeShareExpiry(value) {
  if (value === undefined || value === null || value === '') return 0;
  let n = Number(value);
  if (!Number.isFinite(n) && typeof value === 'string') { const d = Date.parse(value); if (Number.isFinite(d)) n = d; }
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}
function buildShareScope(v, b, forced) {
  const src = Object.assign({}, b || {}, forced || {});
  const ownerType = src.ownerType === 'org' ? 'org' : 'user';
  const target = src.target === 'org' ? 'org' : (src.target === 'user' ? 'user' : 'public');
  const targetAccount = String(src.targetAccount || '').trim();
  const targetUser = target === 'user' ? accountStore.find(targetAccount) : null;
  if (target === 'user' && !targetUser) return { error: '被共享账号不存在', code: 400 };
  if (target === 'user' && sameAccount(targetAccount, v.account)) return { error: '不能共享给自己', code: 400 };
  const scopeType = SHARE_ITEM_SCOPES.includes(src.scopeType) ? src.scopeType : 'product';
  let scopeId = String(src.scopeId || '').trim();
  const permissionLevel = SHARE_LEVELS.includes(src.permissionLevel) ? src.permissionLevel : 'download';
  const expiresAt = normalizeShareExpiry(src.expiresAt);
  if (['file', 'folder', 'project', 'product', 'category', 'kb', 'kbCategory'].includes(scopeType) && !scopeId) {
    return { error: '请选择共享目标', code: 400 };
  }
  if (ownerType === 'org' && !v.org) return { error: '尚未选择当前组织，请先在「我的组织」切换组织', code: 400 };
  if (target === 'org' && !v.org) return { error: '发布到组织空间前请先选择当前组织', code: 400 };
  if (expiresAt && expiresAt <= Date.now()) return { error: '到期时间需晚于当前时间', code: 400 };
  /* 组织共享必须读写组织资料库，不能读发起人的个人空库。 */
  const sdb = ownerType === 'org' && v.org ? (orgLibraryDb(v.org.id) || db) : db;
  let fileSpace = '';
  let fileOrgId = '';
  let scopeName = '';
  let scopePath = '';
  let projectId = String(src.projectId || '').trim();
  if (scopeType === 'file' || scopeType === 'folder') {
    const item = scopeType === 'file'
      ? readWorkspace().files.find((f) => f.id === scopeId)
      : readWorkspace().folders.find((f) => f.id === scopeId);
    if (!item) return { error: scopeType === 'file' ? '文件不存在' : '文件夹不存在', code: 400 };
    if (scopeType === 'file' ? !wsFileAccessible(v, item) : !wsFolderAccessible(v, item)) return { error: '无权访问该文件', code: 403 };
    fileSpace = (item.space || 'personal') === 'org' ? 'org' : 'personal';
    fileOrgId = fileSpace === 'org' ? (item.orgId || '') : '';
    if (ownerType === 'user' && fileSpace === 'org') return { error: '组织文件需以组织身份共享', code: 400 };
    if (ownerType === 'org' && fileSpace === 'org' && fileOrgId !== (v.org && v.org.id)) return { error: '只能共享当前组织的文件', code: 403 };
    scopeName = item.name || (scopeType === 'file' ? '文件' : '文件夹');
    scopePath = scopeType === 'folder' ? wsFolderPath(readWorkspace(), scopeId) : shareScopePathOf({ scopeType: 'file', scopeId, fileSpace, fileOrgId, ownerType, orgId: v.org && v.org.id, createdBy: v.account });
  } else if (scopeType === 'filesAll') {
    fileSpace = src.fileSpace === 'org' ? 'org' : 'personal';
    if (fileSpace === 'org' && !v.org) return { error: '尚未选择当前组织', code: 400 };
    fileOrgId = fileSpace === 'org' ? (v.org.id || '') : '';
    scopeName = fileSpace === 'org' ? '全部组织文件' : '全部个人文件';
    scopePath = scopeName;
  } else if (scopeType === 'workspace') {
    fileSpace = src.fileSpace === 'org' ? 'org' : src.fileSpace === 'personal' ? 'personal' : (ownerType === 'org' ? 'org' : 'personal');
    if (fileSpace === 'org' && !v.org) return { error: '共享组织工作区前请先选择当前组织', code: 400 };
    fileOrgId = fileSpace === 'org' ? (v.org.id || '') : '';
    scopeName = fileSpace === 'org' ? '整个组织工作区' : '整个个人工作区';
    scopePath = scopeName;
  } else if (scopeType === 'project') {
    let row = null;
    try { row = sdb.prepare('SELECT id,name,industry FROM project_cases WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return { error: '非标项目不存在', code: 400 };
    scopeName = row.name || '非标项目';
    scopePath = (row.industry ? row.industry + ' / ' : '') + scopeName;
  } else if (scopeType === 'product') {
    let row = null;
    try { row = sdb.prepare('SELECT id,name,categoryId,status,modelCode FROM products WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return { error: '产品不存在', code: 400 };
    if (!isShareVisibleProduct(row)) return { error: '仅已发布且非测试记录的产品可以共享（当前为草稿/归档/测试）', code: 400 };
    scopeName = row.name || '产品';
    scopePath = shareScopePathOf({ scopeType: 'product', scopeId, ownerType, orgId: v.org && v.org.id, createdBy: v.account });
    if (!projectId) {
      const p = permStore.resolveProject({
        orgId: (v.org && v.org.id) || '', resourceType: 'product', resourceId: scopeId,
        categoryIds: categoryAncestorsIn(sdb, row.categoryId),
      });
      projectId = p ? p.id : '';
    }
  } else if (scopeType === 'category') {
    let row = null;
    try { row = sdb.prepare('SELECT id,name FROM categories WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return { error: '分类不存在', code: 400 };
    scopeName = row.name || '分类';
    scopePath = categoryPathOf(sdb, scopeId);
    if (!projectId) {
      const p = permStore.resolveProject({ orgId: (v.org && v.org.id) || '', resourceType: 'category', resourceId: scopeId, categoryIds: categoryAncestorsIn(sdb, scopeId) });
      projectId = p ? p.id : '';
    }
  } else if (scopeType === 'kb' || scopeType === 'kbCategory' || scopeType === 'kbAll') {
    const kbIds = kbSubtreeIdsIn(sdb);
    const kbRoot = kbRootIdIn(sdb);
    if (!kbIds.length || !kbRoot) return { error: '知识库为空或不存在', code: 400 };
    if (scopeType === 'kbAll') {
      scopeId = kbRoot;
      scopeName = '全部知识库';
      scopePath = categoryPathOf(sdb, kbRoot) || '知识库';
    } else if (scopeType === 'kbCategory') {
      let row = null;
      try { row = sdb.prepare('SELECT id,name FROM categories WHERE id=?').get(scopeId); } catch { row = null; }
      if (!row || !kbIds.includes(scopeId)) return { error: '知识库分类不存在', code: 400 };
      scopeName = row.name || '知识库分类';
      scopePath = categoryPathOf(sdb, scopeId);
      if (!projectId) {
        const p = permStore.resolveProject({ orgId: (v.org && v.org.id) || '', resourceType: 'category', resourceId: scopeId, categoryIds: categoryAncestorsIn(sdb, scopeId) });
        projectId = p ? p.id : '';
      }
    } else {
      let row = null;
      try { row = sdb.prepare('SELECT id,name,categoryId,status,modelCode FROM products WHERE id=?').get(scopeId); } catch { row = null; }
      if (!row || !kbIds.includes(row.categoryId)) return { error: '知识资料不存在或不属于知识库', code: 400 };
      if (!isShareVisibleProduct(row)) return { error: '仅已发布且非测试记录的知识资料可以共享（当前为草稿/归档/测试）', code: 400 };
      scopeName = row.name || '知识资料';
      const cp = categoryPathOf(sdb, row.categoryId);
      scopePath = cp ? cp + ' / ' + scopeName : scopeName;
      if (!projectId) {
        const p = permStore.resolveProject({ orgId: (v.org && v.org.id) || '', resourceType: 'product', resourceId: scopeId, categoryIds: categoryAncestorsIn(sdb, row.categoryId) });
        projectId = p ? p.id : '';
      }
    }
  } else if (scopeType === 'productsAll') {
    scopeName = '全部产品';
    scopePath = '全部产品';
  }
  if (!projectId && v.org) {
    const p = permStore.getDefaultProject(v.org.id);
    projectId = p ? p.id : '';
  }
  if (ownerType === 'org' && !v.org) return { error: '尚未选择当前组织', code: 400 };
  return {
    ownerType, target, targetAccount: targetUser ? targetUser.account : targetAccount,
    targetName: targetUser ? (targetUser.nickname || targetUser.account) : '',
    scopeType, scopeId, permissionLevel, expiresAt, projectId,
    downloadMode: src.downloadMode === 'release' ? 'release' : 'direct',
    fileSpace, fileOrgId, scopeName, scopePath,
  };
}

/* ---- 工作区（个人 / 组织） ---- */
function wsFileAccessible(v, file) {
  if (!file) return false;
  if ((file.space || 'personal') === 'org') return !!(v.org && file.orgId === v.org.id);
  return sameAccount(file.ownerAccount, v.account);
}
function wsFolderAccessible(v, folder) {
  if (!folder) return false;
  if ((folder.space || 'personal') === 'org') return !!(v.org && folder.orgId === v.org.id);
  return sameAccount(folder.ownerAccount, v.account);
}
function wsAbsPath(file) {
  const key = String((file.space === 'org' ? file.orgId : file.ownerAccount) || '').replace(/[^A-Za-z0-9_.-]/g, '_');
  return path.join(WS_FILE_DIR, key, file.storedName);
}
function wsSpaceOf(v, space) {
  if (space === 'org') return v.org ? { space: 'org', orgId: v.org.id } : null;
  return { space: 'personal', orgId: '' };
}

app.get('/api/workspace', async (req) => {
  const v = sharedViewer(req);
  const space = String((req.query && req.query.space) || 'personal') === 'org' ? 'org' : 'personal';
  const scope = wsSpaceOf(v, space);
  const ws = readWorkspace();
  if (!scope) return { account: v.account, org: v.org, canApproveOrg: isOrgAdmin(v), space, folders: [], files: [] };
  const match = (x) => (x.space || 'personal') === scope.space && (scope.space === 'org' ? x.orgId === scope.orgId : sameAccount(x.ownerAccount, v.account));
  return {
    account: v.account, org: v.org, canApproveOrg: isOrgAdmin(v), space,
    folders: ws.folders.filter(match),
    files: ws.files.filter(match),
  };
});

app.post('/api/workspace/folders', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const b = req.body || {};
  const scope = wsSpaceOf(v, b.space === 'org' ? 'org' : 'personal');
  if (!scope) return reply.code(400).send({ error: '请先选择当前组织' });
  if (scope.space === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const name = String(b.name || '').trim().slice(0, 60);
  if (!name) return reply.code(400).send({ error: '请输入文件夹名称' });
  const parentId = String(b.parentId || '').trim() || null;
  const ws = readWorkspace();
  if (parentId) {
    const parent = ws.folders.find((f) => f.id === parentId);
    if (!parent || !wsFolderAccessible(v, parent) || (parent.space || 'personal') !== scope.space) return reply.code(400).send({ error: '父文件夹不存在' });
  }
  if (wsFolderNameTaken(ws, scope.space, scope.orgId, v.account, parentId, name)) {
    return reply.code(409).send({ error: '同级已存在同名分类' });
  }
  const folder = { id: wsId('wfld_'), ownerAccount: v.account, orgId: scope.orgId, space: scope.space, name, parentId, createdAt: Date.now() };
  ws.folders.push(folder);
  writeWorkspace(ws);
  return folder;
});

app.patch('/api/workspace/folders/:id', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const ws = readWorkspace();
  const folder = ws.folders.find((f) => f.id === req.params.id);
  if (!folder || !wsFolderAccessible(v, folder)) return reply.code(404).send({ error: '文件夹不存在' });
  if ((folder.space || 'personal') === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  if ((folder.space || 'personal') === 'org' && !sameAccount(folder.ownerAccount, v.account) && !isOrgAdmin(v)) {
    return reply.code(403).send({ error: '无权修改该文件夹' });
  }
  const b = req.body || {};
  const space = (folder.space || 'personal') === 'org' ? 'org' : 'personal';
  const orgId = space === 'org' ? (folder.orgId || '') : '';
  let name = String(folder.name || '');
  if (b.name !== undefined) {
    name = String(b.name || '').trim().slice(0, 60);
    if (!name) return reply.code(400).send({ error: '请输入分类名称' });
  }
  let parentId = folder.parentId || null;
  if (b.parentId !== undefined) {
    const raw = String(b.parentId || '').trim() || null;
    if (raw) {
      const parent = ws.folders.find((f) => f.id === raw);
      if (!parent || !wsFolderAccessible(v, parent) || !wsFolderInScope(parent, space, orgId, folder.ownerAccount)) {
        return reply.code(400).send({ error: '目标父分类不存在或不在同一空间' });
      }
      const subtree = new Set(wsFolderSubtreeIds(ws, folder.id, space, orgId, folder.ownerAccount));
      if (subtree.has(raw)) return reply.code(409).send({ error: '不能移动到自身或子分类下' });
    }
    parentId = raw;
  }
  if (wsFolderNameTaken(ws, space, orgId, folder.ownerAccount, parentId, name, folder.id)) {
    return reply.code(409).send({ error: '同级已存在同名分类' });
  }
  folder.name = name;
  folder.parentId = parentId;
  folder.updatedAt = Date.now();
  writeWorkspace(ws);
  return folder;
});

app.delete('/api/workspace/folders/:id', async (req, reply) => {
  const v = sharedViewer(req);
  const ws = readWorkspace();
  const id = req.params.id;
  const folder = ws.folders.find((f) => f.id === id);
  if (!folder || !wsFolderAccessible(v, folder)) return reply.code(404).send({ error: '文件夹不存在' });
  if ((folder.space || 'personal') === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  if ((folder.space || 'personal') === 'org' && !sameAccount(folder.ownerAccount, v.account) && !isOrgAdmin(v)) return reply.code(403).send({ error: '无权删除该文件夹' });
  const sameScope = (x) => (x.space || 'personal') === (folder.space || 'personal') && (folder.space === 'org' ? x.orgId === folder.orgId : sameAccount(x.ownerAccount, v.account));
  const refShare = readSharedItems().map(normalizeShare).find((it) => it.scopeType === 'folder' && it.scopeId === id && it.status !== 'rejected');
  if (refShare) return reply.code(409).send({ error: '该分类正在共享，请先撤销共享' });
  if (ws.folders.some((f) => sameScope(f) && f.parentId === id)) return reply.code(409).send({ error: '请先删除子文件夹' });
  if (ws.files.some((f) => sameScope(f) && f.folderId === id)) return reply.code(409).send({ error: '请先清空文件夹内的文件' });
  ws.folders = ws.folders.filter((f) => f !== folder);
  writeWorkspace(ws);
  return { ok: true };
});

app.post('/api/workspace/files', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const space = String((req.query && req.query.space) || 'personal') === 'org' ? 'org' : 'personal';
  const scope = wsSpaceOf(v, space);
  if (!scope) return reply.code(400).send({ error: '请先选择当前组织' });
  if (space === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const folderId = String((req.query && req.query.folderId) || '').trim() || null;
  const part = await req.file();
  if (!part) return reply.code(400).send({ error: '未收到文件' });
  const ext = path.extname(part.filename || '').toLowerCase();
  if (!WS_ALLOWED_EXTS.has(ext)) return reply.code(400).send({ error: '不支持的文件类型：' + (ext || '未知') });
  let buf;
  try { buf = await part.toBuffer(); } catch (e) { return reply.code(400).send({ error: '读取文件失败' }); }
  if (!buf.length) return reply.code(400).send({ error: '文件内容为空' });
  if (buf.length > 200 * 1024 * 1024) return reply.code(400).send({ error: '单个文件不能超过 200MB' });
  const ws = readWorkspace();
  if (folderId) {
    const folder = ws.folders.find((f) => f.id === folderId);
    if (!folder || !wsFolderAccessible(v, folder) || (folder.space || 'personal') !== scope.space) return reply.code(400).send({ error: '文件夹不存在' });
  }
  const qws=checkStorageQuota(buf.length,v.account);
  if(qws)return reply.code(qws.statusCode).send({error:qws.error});
  const id = wsId('wfile_');
  const storedName = id + ext;
  const key = (scope.space === 'org' ? scope.orgId : v.account).replace(/[^A-Za-z0-9_.-]/g, '_');
  const dir = path.join(WS_FILE_DIR, key);
  const freshDir=!fs.existsSync(dir);
  let created=false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fd=fs.openSync(path.join(dir,storedName),'wx');
    created=true;
    try{fs.writeFileSync(fd,buf);}finally{fs.closeSync(fd);}
  }catch(e){
    if(created)try{fs.unlinkSync(path.join(dir,storedName));}catch{}
    if(freshDir)try{fs.rmdirSync(dir);}catch{}
    return reply.code(500).send({error:'保存文件失败'});
  }
  const file = {
    id, ownerAccount: v.account, orgId: scope.orgId, space: scope.space, folderId,
    name: String(part.filename || ('文件' + ext)).slice(0, 200),
    size: buf.length, mime: String(part.mimetype || 'application/octet-stream'), storedName, createdAt: Date.now(),
  };
  ws.files.push(file);
  try{writeWorkspace(ws);}catch(e){
    try{fs.unlinkSync(path.join(dir,storedName));}catch{}
    if(freshDir)try{fs.rmdirSync(dir);}catch{}
    throw e;
  }
  return file;
});

/* 批量移动工作区文件到分类（folderId 为空表示移出到未分类）。 */
app.post('/api/workspace/files/move', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const b = req.body || {};
  const rawIds = Array.isArray(b.ids) ? b.ids : [];
  const ids = Array.from(new Set(rawIds.map((x) => String(x || '').trim()).filter(Boolean)));
  if (!ids.length) return reply.code(400).send({ error: '请选择文件' });
  const space = b.space === 'org' ? 'org' : 'personal';
  const scope = wsSpaceOf(v, space);
  if (!scope) return reply.code(400).send({ error: '请先选择当前组织' });
  if (scope.space === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  const folderId = String(b.folderId || '').trim() || null;
  const ws = readWorkspace();
  let folder = null;
  if (folderId) {
    folder = ws.folders.find((f) => f.id === folderId);
    if (!folder || !wsFolderAccessible(v, folder) || (folder.space || 'personal') !== scope.space
      || (scope.space === 'org' && folder.orgId !== scope.orgId)) {
      return reply.code(400).send({ error: '目标分类不存在或不在当前空间' });
    }
  }
  const files = [];
  for (const id of ids) {
    const file = ws.files.find((f) => f.id === id);
    if (!file || !wsFileAccessible(v, file) || (file.space || 'personal') !== scope.space
      || (scope.space === 'org' && file.orgId !== scope.orgId)) {
      return reply.code(404).send({ error: '部分文件不存在或不在当前空间' });
    }
    if (scope.space === 'org' && !sameAccount(file.ownerAccount, v.account) && !isOrgAdmin(v)) {
      return reply.code(403).send({ error: '无权移动该文件' });
    }
    files.push(file);
  }
  let moved = 0;
  const movedIds = [];
  for (const file of files) {
    if ((file.folderId || null) === folderId) continue;
    file.folderId = folderId;
    moved += 1;
    movedIds.push(file.id);
  }
  if (moved) {
    writeWorkspace(ws);
    /* 移动后同步更新文件共享记录中展示的路径（共享关系本身仍按 file id 保留）。 */
    try {
      const shares = readSharedItems();
      let shareChanged = false;
      for (const it of shares) {
        if (!it || it.scopeType !== 'file' || !movedIds.includes(it.scopeId)) continue;
        try {
          it.scopePath = shareScopePathOf({ scopeType: 'file', scopeId: it.scopeId, fileSpace: space, fileOrgId: scope.orgId || '' });
          shareChanged = true;
        } catch { /* ignore */ }
      }
      if (shareChanged) writeSharedItems(shares);
    } catch { /* 共享展示路径失败不影响文件移动 */ }
  }
  return { ok: true, moved, folderId };
});

app.delete('/api/workspace/files/:id', async (req, reply) => {
  const v = sharedViewer(req);
  const ws = readWorkspace();
  const file = ws.files.find((f) => f.id === req.params.id);
  if (!file || !wsFileAccessible(v, file)) return reply.code(404).send({ error: '文件不存在' });
  if ((file.space || 'personal') === 'org' && !requirePerm(req, reply, 'edit', defaultResource(req))) return;
  if ((file.space || 'personal') === 'org' && !sameAccount(file.ownerAccount, v.account) && !isOrgAdmin(v)) return reply.code(403).send({ error: '无权删除该文件' });
  ws.files = ws.files.filter((f) => f !== file);
  writeWorkspace(ws);
  try { fs.unlinkSync(wsAbsPath(file)); } catch {}
  const shares = readSharedItems();
  const next = shares.filter((it) => !(it.scopeType === 'file' && it.scopeId === file.id));
  if (next.length !== shares.length) writeSharedItems(next);
  return { ok: true };
});

app.get('/api/workspace/files/:id/download', async (req, reply) => {
  const v = sharedViewer(req);
  const file = readWorkspace().files.find((f) => f.id === req.params.id);
  if (!file || !wsFileAccessible(v, file)) return reply.code(404).send({ error: '文件不存在' });
    if ((file.space || 'personal') === 'org' && !requirePerm(req, reply, 'download', defaultResource(req))) return;
    const abs = wsAbsPath(file);
    if (!fs.existsSync(abs)) return reply.code(404).send({ error: '文件已丢失' });
    const ext = path.extname(file.name || '').toLowerCase();
    const inlineType = String((req.query && req.query.inline) || '') === '1' ? WS_INLINE_MIME[ext] : '';
    if (inlineType) {
      reply.header('content-type', inlineType);
      reply.header('content-disposition', 'inline');
      reply.header('cache-control', 'no-store');
    } else {
      reply.header('content-type', 'application/octet-stream');
      reply.header('content-disposition', 'attachment; filename="' + encodeURIComponent(file.name) + '"');
    }
    return reply.send(fs.createReadStream(abs));
  });

/* ---- 共享 ---- */
app.get('/api/shared/context', async (req) => {
  const v = sharedViewer(req);
  const members = v.org ? permStore.listOrgMembers(v.org.id).filter((m) => m.status === 'active') : [];
  const accounts = members.map((m) => accountStore.find(m.account)).filter(Boolean).map((u) => ({
    account: u.account, nickname: u.nickname || u.account,
  }));
  return {
    account: v.account, nickname: v.nickname, org: v.org, canApproveOrg: isOrgAdmin(v),
    targetOptions: v.org ? ['user', 'org', 'public'] : ['user', 'public'],
    accounts,
  };
});

app.get('/api/shared/items', async (req) => {
  const v = sharedViewer(req);
  const q = req.query || {};
  const space = String(q.space || (q.tab === 'org' ? 'org' : q.tab === 'mine' ? 'mine' : q.tab === 'inbox' ? 'inbox' : 'public'));
  const type = String(q.type || 'all');
  let list = readShareItems();
  if (space === 'inbox') {
    list = list.filter((it) => it.target === 'user' && sameAccount(it.targetAccount, v.account)
      && it.status === 'approved' && !shareExpired(it));
  } else if (space === 'project') {
    const pid = String(q.projectId || '').trim();
    const project = pid ? permStore.getProject(pid) : null;
    if (!project || !v.org || project.orgId !== v.org.id) return [];
    const canManage = permStore.can(
      { account: v.account, orgId: v.org.id, orgRole: v.org.role },
      'manage_project', { projectId: pid, orgId: v.org.id }
    ).ok;
    list = list.filter((it) => it.projectId === pid);
    if (!canManage) {
      list = list.filter((it) => sameAccount(it.createdBy, v.account) || sameAccount(it.targetAccount, v.account) || (it.status === 'approved' && !shareExpired(it)));
    }
  } else if (space === 'mine') {
    list = list.filter((it) => sameAccount(it.createdBy, v.account) || sameAccount(it.ownerAccount, v.account));
  } else if (space === 'org') {
    if (!v.org) return [];
    list = list.filter((it) => it.target === 'org' && it.orgId === v.org.id);
    if (!isOrgAdmin(v)) list = list.filter((it) => it.status === 'approved' && !shareExpired(it));
    else list = list.filter((it) => it.status !== 'rejected' && !shareExpired(it));
  } else {
    list = list.filter((it) => it.target === 'public' && it.status === 'approved' && !shareExpired(it));
    if (type === 'user' || type === 'org') list = list.filter((it) => it.ownerType === type);
  }
  if (q.projectId) list = list.filter((it) => it.projectId === String(q.projectId));
  return list.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map((it) => Object.assign({}, it, {
    itemCount: shareCount(it),
    scopeName: shareScopeName(it),
    scopePath: it.scopePath || shareScopePathOf(it),
    effectiveStatus: shareEffectiveStatus(it),
    expired: shareExpired(it),
    canDownload: sharePermissionAllows(it, 'download'),
    canDownloadModel: sharePermissionAllows(it, 'model'),
    canTransfer: sharePermissionAllows(it, 'transfer'),
    canDecide: it.status === 'pending' && shareIsOwnerOrOrgAdmin(it, v),
    isOwner: shareIsOwnerOrOrgAdmin(it, v),
  }));
});

app.get('/api/shared/preview', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const q = req.query || {};
  const scopeType = String(q.scopeType || '');
  if (!SHARE_ITEM_SCOPES.includes(scopeType)) return reply.code(400).send({ error: '共享范围无效' });
  const scopeId = String(q.scopeId || '').trim();
  const fileSpace = q.fileSpace === 'org' ? 'org' : 'personal';
  let scopeName = '';
  let scopePath = '';
  let fileCount = 0;
  let folderCount = 0;
  let productCount = 0;
  let mediaCount = 0;
  let kbCount = 0;
  let requiresOrg = false;
  if (scopeType === 'file' || scopeType === 'folder') {
    const ws = readWorkspace();
    const item = scopeType === 'file' ? ws.files.find((f) => f.id === scopeId) : ws.folders.find((f) => f.id === scopeId);
    if (!item) return reply.code(404).send({ error: scopeType === 'file' ? '文件不存在' : '文件夹不存在' });
    if (scopeType === 'file' ? !wsFileAccessible(v, item) : !wsFolderAccessible(v, item)) return reply.code(403).send({ error: '无权访问该文件' });
    const space = (item.space || 'personal') === 'org' ? 'org' : 'personal';
    requiresOrg = space === 'org';
    scopeName = item.name || '';
    scopePath = scopeType === 'folder' ? wsFolderPath(ws, scopeId) : shareScopePathOf({ scopeType: 'file', scopeId, fileSpace: space, fileOrgId: item.orgId || '', createdBy: v.account });
    fileCount = scopeType === 'folder'
      ? ownerFilesOf({ scopeType: 'folder', scopeId, fileSpace: space, fileOrgId: item.orgId || '', createdBy: v.account }).length
      : 1;
    if (scopeType === 'folder') folderCount = wsFolderSubtreeIds(ws, scopeId, space, item.orgId || '', v.account).length;
  } else if (scopeType === 'filesAll' || scopeType === 'workspace') {
    if (scopeType === 'workspace' && fileSpace === 'org' && !v.org) return reply.code(400).send({ error: '尚未选择当前组织' });
    const item = { scopeType, fileSpace, fileOrgId: fileSpace === 'org' ? (v.org && v.org.id) || '' : '', createdBy: v.account };
    requiresOrg = fileSpace === 'org';
    scopeName = scopeType === 'workspace' ? (fileSpace === 'org' ? '整个组织工作区' : '整个个人工作区') : (fileSpace === 'org' ? '全部组织文件' : '全部个人文件');
    scopePath = scopeName;
    fileCount = ownerFilesOf(item).length;
    if (scopeType === 'workspace') {
      const ws = readWorkspace();
      folderCount = ws.folders.filter((f) => wsFolderInScope(f, fileSpace, item.fileOrgId, v.account)).length;
    }
  } else if (scopeType === 'project') {
    let row = null;
    try { row = db.prepare('SELECT id,name,industry FROM project_cases WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return reply.code(404).send({ error: '非标项目不存在' });
    scopeName = row.name || '非标项目';
    scopePath = (row.industry ? row.industry + ' / ' : '') + scopeName;
    mediaCount = shareProjectFiles({ scopeType: 'project', scopeId, createdBy: v.account }).length;
    productCount = shareProductsOf({ scopeType: 'project', scopeId, createdBy: v.account }).length;
    fileCount = mediaCount;
  } else if (scopeType === 'product') {
    let row = null;
    try { row = db.prepare('SELECT id,name,status,modelCode FROM products WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return reply.code(404).send({ error: '产品不存在' });
    if (!isShareVisibleProduct(row)) return reply.code(400).send({ error: '仅已发布且非测试记录的产品可以共享（当前为草稿/归档/测试）' });
    scopeName = row.name || '产品';
    scopePath = shareScopePathOf({ scopeType: 'product', scopeId, createdBy: v.account });
    productCount = 1;
  } else if (scopeType === 'category') {
    let row = null;
    try { row = db.prepare('SELECT id,name FROM categories WHERE id=?').get(scopeId); } catch { row = null; }
    if (!row) return reply.code(404).send({ error: '分类不存在' });
    scopeName = row.name || '分类';
    scopePath = categoryPathOf(db, scopeId);
    productCount = shareProductsOf({ scopeType: 'category', scopeId, createdBy: v.account }).length;
  } else if (scopeType === 'kb' || scopeType === 'kbCategory' || scopeType === 'kbAll') {
    const kbIds = kbSubtreeIdsIn(db);
    const kbRoot = kbRootIdIn(db);
    if (!kbIds.length || !kbRoot) return reply.code(400).send({ error: '知识库为空或不存在' });
    if (scopeType === 'kb') {
      let row = null;
      try { row = db.prepare('SELECT p.id,p.name,p.categoryId,p.status,p.modelCode FROM products p WHERE p.id=?').get(scopeId); } catch { row = null; }
      if (!row || !kbIds.includes(row.categoryId)) return reply.code(404).send({ error: '知识资料不存在或不属于知识库' });
      if (!isShareVisibleProduct(row)) return reply.code(400).send({ error: '仅已发布且非测试记录的知识资料可以共享（当前为草稿/归档/测试）' });
      const cp = categoryPathOf(db, row.categoryId);
      scopeName = row.name || '知识资料';
      scopePath = cp ? cp + ' / ' + scopeName : scopeName;
      kbCount = 1;
    } else if (scopeType === 'kbCategory') {
      let row = null;
      try { row = db.prepare('SELECT id,name FROM categories WHERE id=?').get(scopeId); } catch { row = null; }
      if (!row || !kbIds.includes(scopeId)) return reply.code(404).send({ error: '知识库分类不存在' });
      const sub = new Set(catSubtreeIdsIn(db, scopeId));
      const scoped = kbIds.filter((x) => sub.has(x));
      scopeName = row.name || '知识库分类';
      scopePath = categoryPathOf(db, scopeId);
      if (scoped.length) kbCount = db.prepare("SELECT COUNT(*) AS n FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + scoped.map(() => '?').join(',') + ')').get(...scoped).n;
    } else {
      scopeName = '全部知识库';
      scopePath = categoryPathOf(db, kbRoot) || '知识库';
      kbCount = db.prepare("SELECT COUNT(*) AS n FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + kbIds.map(() => '?').join(',') + ')').get(...kbIds).n;
    }
    productCount = kbCount;
  } else if (scopeType === 'productsAll') {
    scopeName = '全部产品';
    scopePath = '全部产品';
    try { productCount = db.prepare("SELECT COUNT(*) AS n FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%'").get().n; } catch { productCount = 0; }
  }
  if (scopeType === 'project') productCount = shareProductsOf({ scopeType: 'project', scopeId, createdBy: v.account }).length;
  return {
    scopeType, scopeId, scopeName, scopePath, fileSpace,
    fileCount, folderCount, productCount, mediaCount, kbCount,
    itemCount: fileCount + productCount,
    requiresOrg,
    targetOptions: v.org ? ['user', 'org', 'public'] : ['user', 'public'],
  };
});

app.post('/api/shared/items', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const b = req.body || {};
  const scope = buildShareScope(v, b);
  if (scope.error) return reply.code(scope.code || 400).send({ error: scope.error });
  const list = readSharedItems();
  const dup = list.map(normalizeShare).find((it) => it.ownerType === scope.ownerType
    && (scope.ownerType === 'org' ? it.orgId === (v.org && v.org.id) : sameAccount(it.ownerAccount, v.account))
    && it.target === scope.target && normAccount(it.targetAccount) === normAccount(scope.targetAccount)
    && it.scopeType === scope.scopeType && String(it.scopeId || '') === scope.scopeId
    && it.status !== 'rejected' && !shareExpired(it));
  if (dup) return reply.code(409).send({ error: '该范围已经共享过，请在共享列表中查看' });
  const actor = { account: v.account, orgId: v.org && v.org.id, orgRole: v.org && v.org.role };
  const canShare = !!(scope.projectId && permStore.can(actor, 'share', {
    projectId: scope.projectId, orgId: v.org && v.org.id,
  }).ok);
  if (scope.ownerType === 'org') {
    /* 项目负责人/组织管理员可直接共享；项目工程师只能发起待审批共享；观察员/外部人不能共享。 */
    const member = scope.projectId ? permStore.getMember(scope.projectId, v.account) : null;
    const canRequest = !!(member && (member.role === 'engineer' || member.role === 'owner'));
    const orgOverride = !!(v.org && (v.org.role === 'org_owner' || v.org.role === 'org_admin'));
    if (!canShare && !canRequest && !orgOverride) {
      return reply.code(403).send({ error: '需要项目工程师或负责人才能发起共享', code: 'PERM_DENIED' });
    }
  }
  let status = 'pending';
  if (scope.ownerType === 'user') status = 'approved';
  else if (canShare) status = 'approved';
  const item = {
    id: sharedId(),
    ownerType: scope.ownerType,
    ownerAccount: scope.ownerType === 'user' ? v.account : '',
    ownerName: scope.ownerType === 'org' ? (v.org.name || '') : (v.nickname || v.account),
    orgId: (v.org && v.org.id) || '',
    target: scope.target,
    targetAccount: scope.targetAccount || '',
    targetName: scope.targetName || '',
    projectId: scope.projectId || '',
    downloadMode: scope.downloadMode || 'direct',
    scopeType: scope.scopeType,
    scopeKind: scope.scopeType,
    scopeId: scope.scopeId,
    scopeName: scope.scopeName,
    scopePath: scope.scopePath,
    permissionLevel: scope.permissionLevel,
    expiresAt: scope.expiresAt,
    fileSpace: scope.fileSpace,
    fileOrgId: scope.fileOrgId,
    title: String(b.title || '').trim() || scope.scopeName,
    note: String(b.note || '').trim().slice(0, 200),
    status,
    createdBy: v.account,
    createdAt: Date.now(),
    approvedBy: status === 'approved' ? v.account : '',
    approvedAt: status === 'approved' ? Date.now() : 0,
  };
  list.push(item);
  writeSharedItems(list);
  return normalizeShare(item);
});

app.post('/api/shared/items/:id/convert', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.org) return reply.code(400).send({ error: '请先在「我的组织」选择当前组织' });
  const b = req.body || {};
  const list = readSharedItems();
  const it = list.map(normalizeShare).find((x) => x.id === req.params.id);
  if (!it) return reply.code(404).send({ error: '共享记录不存在' });
  if (it.ownerType !== 'user' || !sameAccount(it.createdBy, v.account)) return reply.code(403).send({ error: '只能转换自己的个人共享' });
  const merged = {
    ownerType: 'org',
    target: b.target !== undefined ? b.target : it.target,
    scopeType: b.scopeType !== undefined ? b.scopeType : it.scopeType,
    scopeId: b.scopeId !== undefined ? b.scopeId : it.scopeId,
    fileSpace: b.fileSpace !== undefined ? b.fileSpace : it.fileSpace,
    permissionLevel: b.permissionLevel !== undefined ? b.permissionLevel : it.permissionLevel,
    expiresAt: b.expiresAt !== undefined ? b.expiresAt : it.expiresAt,
  };
  const scope = buildShareScope(v, merged, { ownerType: 'org' });
  if (scope.error) return reply.code(scope.code || 400).send({ error: scope.error });
  const dup = list.map(normalizeShare).find((x) => x.id !== it.id && x.ownerType === 'org'
    && x.orgId === (v.org && v.org.id) && x.target === scope.target
    && x.scopeType === scope.scopeType && String(x.scopeId || '') === scope.scopeId
    && x.status !== 'rejected' && !shareExpired(x));
  if (dup) return reply.code(409).send({ error: '该范围已存在组织共享，请勿重复转换' });
  it.ownerType = 'org';
  it.orgId = v.org.id;
  it.ownerName = v.org.name || '';
  it.target = scope.target;
  it.scopeType = scope.scopeType;
  it.scopeKind = scope.scopeType;
  it.scopeId = scope.scopeId;
  it.scopeName = scope.scopeName;
  it.scopePath = scope.scopePath;
  it.fileSpace = scope.fileSpace;
  it.fileOrgId = scope.fileOrgId;
  it.permissionLevel = scope.permissionLevel;
  it.expiresAt = scope.expiresAt;
  it.status = 'pending';
  it.approvedBy = '';
  it.approvedAt = 0;
  it.title = String(b.title || '').trim() || scope.scopeName;
  it.note = String(b.note !== undefined ? b.note : it.note || '').trim().slice(0, 200);
  it.convertedAt = Date.now();
  writeSharedItems(list);
  return normalizeShare(it);
});

app.post('/api/shared/items/:id/decision', async (req, reply) => {
  const v = sharedViewer(req);
  const b = req.body || {};
  const status = b.action === 'approve' ? 'approved' : (b.action === 'reject' ? 'rejected' : '');
  if (!status) return reply.code(400).send({ error: '参数不正确' });
  const list = readSharedItems();
  const it = list.map(normalizeShare).find((x) => x.id === req.params.id);
  if (!it) return reply.code(404).send({ error: '共享记录不存在' });
  const actor = { account: v.account, orgId: v.org && v.org.id, orgRole: v.org && v.org.role };
  const allowedByProject = !!(it.projectId && permStore.can(actor, 'share', {
    projectId: it.projectId, orgId: it.orgId || (v.org && v.org.id) || '', ownerAccount: it.ownerAccount || '',
  }).ok);
  const allowedByOrg = !!(it.ownerType === 'org' && v.org && it.orgId === v.org.id && isOrgAdmin(v));
  if (!allowedByProject && !allowedByOrg) return reply.code(403).send({ error: '需要项目负责人或组织管理员确认' });
  if (it.status !== 'pending') return reply.code(409).send({ error: '该共享已处理' });
  if (status === 'approved' && shareExpired(it)) return reply.code(409).send({ error: '该共享已过期，请让发布人重新发布' });
  if (status === 'approved' && b.permissionLevel !== undefined) {
    const want = String(b.permissionLevel || '');
    if (!SHARE_LEVELS.includes(want)) return reply.code(400).send({ error: '共享等级无效' });
    const rank = SHARE_LEVEL_RANK;
    if ((rank[want] || 0) > (rank[it.permissionLevel] || 0)) return reply.code(400).send({ error: '审批时只能维持或降级共享等级' });
    it.permissionLevel = want;
  }
  it.status = status;
  it.approvedBy = v.account;
  it.approvedAt = Date.now();
  writeSharedItems(list);
  return Object.assign({}, normalizeShare(it), {
    effectiveStatus: shareEffectiveStatus(it),
    expired: shareExpired(it),
    scopePath: it.scopePath || shareScopePathOf(it),
  });
});

app.delete('/api/shared/items/:id', async (req, reply) => {
  const v = sharedViewer(req);
  const list = readSharedItems();
  const idx = list.findIndex((x) => x.id === req.params.id);
  if (idx < 0) return reply.code(404).send({ error: '共享记录不存在' });
  const it = normalizeShare(list[idx]);
  if (!shareIsOwnerOrOrgAdmin(it, v)) return reply.code(403).send({ error: '无权删除该共享' });
  list.splice(idx, 1);
  writeSharedItems(list);
  return { ok: true };
});

app.get('/api/shared/items/:id/file/:fileId', async (req, reply) => {
  const v = sharedViewer(req);
  const it = readShareItems().find((x) => x.id === req.params.id);
  if (!it || !canViewShare(it, v)) return reply.code(404).send({ error: '共享不存在' });
  const isOwnerOrOrgAdmin = shareIsOwnerOrOrgAdmin(it, v);
  if (shareExpired(it) && !isOwnerOrOrgAdmin) return reply.code(404).send({ error: '共享已过期' });
  const file = sharedItemFiles(it).find((f) => f.id === req.params.fileId);
  if (!file) return reply.code(404).send({ error: '文件不属于该共享' });
  if (!isOwnerOrOrgAdmin && !shareDownloadable(it, false, shareExpired(it), file)) {
    const lvl = SHARE_LEVELS.includes(it.permissionLevel) ? it.permissionLevel : 'download';
    return reply.code(403).send({ error: lvl === 'model' ? '该共享仅允许下载模型文件（STEP / IGS）' : '该共享仅允许浏览，不能下载' });
  }
  /* 新共享（direct）按 permissionLevel 直接放行；旧共享保持“需发放”语义，避免历史数据被无意放宽。 */
  const direct = it.downloadMode === 'direct';
  const granted = direct || tenant.hasReleaseFor(it, tenant.readReleases(), v.account, v.org && v.org.id);
  if (!isOwnerOrOrgAdmin && !granted) {
    return reply.code(403).send({ error: '该文件尚未发放，请联系资料所属用户或所属组织' });
  }
  if (file.downloadable === false) return reply.code(403).send({ error: '该文件未开放下载' });
  const meta = sharedFileAbs(it, file.id);
  if (!meta) return reply.code(404).send({ error: '文件已丢失' });
  reply.header('content-type', meta.mime || 'application/octet-stream');
  reply.header('content-length', meta.size);
  reply.header('content-disposition', 'attachment; filename="' + encodeURIComponent(meta.name) + '"');
  return reply.send(fs.createReadStream(meta.abs));
});

/* 发布人/组织管理员调整已有共享的等级（仅浏览 / 可下载模型 / 可下载全部文件 / 可转存） */
app.post('/api/shared/items/:id/level', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const want = String((req.body || {}).permissionLevel || '');
  if (!SHARE_LEVELS.includes(want)) return reply.code(400).send({ error: '共享等级无效' });
  const list = readSharedItems();
  const it = list.map(normalizeShare).find((x) => x.id === req.params.id);
  if (!it) return reply.code(404).send({ error: '共享记录不存在' });
  if (!shareIsOwnerOrOrgAdmin(it, v)) return reply.code(403).send({ error: '只有发布人或组织管理员可以调整共享等级' });
  if (shareExpired(it)) return reply.code(409).send({ error: '该共享已过期，不能调整等级' });
  it.permissionLevel = want;
  writeSharedItems(list);
  return Object.assign({}, normalizeShare(it), {
    effectiveStatus: shareEffectiveStatus(it),
    expired: shareExpired(it),
  });
});

app.get('/api/shared/items/:id', async (req, reply) => {
  const v = sharedViewer(req);
  const it = readShareItems().find((x) => x.id === req.params.id);
  if (!it) return reply.code(404).send({ error: '共享记录不存在' });
  const own = shareIsOwnerOrOrgAdmin(it, v);
  const orgAdmin = !!(it.ownerType === 'org' && v.org && it.orgId === v.org.id && isOrgAdmin(v));
  const expired = shareExpired(it);
  if (expired && !own && !orgAdmin) return reply.code(403).send({ error: '该共享已过期' });
  if (!canViewShare(it, v) && !own && !orgAdmin) return reply.code(403).send({ error: '该共享尚未通过确认' });
  const canDownload = own || (!expired && sharePermissionAllows(it, 'download'));
  const canDownloadModel = own || (!expired && sharePermissionAllows(it, 'model'));
  const canTransfer = own || (!expired && sharePermissionAllows(it, 'transfer'));
  const downloadScope = own ? 'all' : (expired ? 'none' : shareDownloadScope(it));
  const productDb = ownerDbOf(it);
  const shareProducts = shareProductsOf(it);
  /* 产品型共享：文件是逐个产品派生的；产品多时（如 productsAll 14184 个）不再展开文件清单，
     否则共享清单接口要返回数 MB 数据、页面渲染上万行，直接卡死。 */
  /* 产品/知识库大范围共享不展开派生文件清单（避免上万行卡死）；单条共享（含单条知识资料）展开，
   * 使共享清单/下载/转存与「下载全部文件」口径一致（R07）。 */
  const skipDerivedFiles = String(it.scopeType || '') === 'productsAll'
    || ['kbAll', 'kbCategory'].indexOf(String(it.scopeType || '')) >= 0
    || (['product', 'category', 'project'].indexOf(String(it.scopeType || '')) >= 0 && shareProducts.length > 100);
  const rawFiles = skipDerivedFiles ? [] : sharedItemFiles(it);
  const files = (it.scopeType === 'workspace' ? [] : rawFiles).slice(0, 500).map((f) => ({
    id: f.id,
    name: f.name,
    size: Number(f.size) || 0,
    mime: f.mime || 'application/octet-stream',
    kind: f.kind || (f.wsFile ? 'workspace' : 'asset'),
    category: f.category || '',
    productId: f.productId || '',
    isModel: shareFileIsModel(f),
    downloadable: shareDownloadable(it, own, expired, f),
  }));
  /* 产品列表最多返回前 200 个（总数用 productsTotal 表示），文档也只取这 200 个产品的。 */
  const shownProducts = shareProducts.slice(0, 200);
  /* 文档同样批量取：逐产品查询在 SMB 共享盘上是上千次往返（共享清单要 20 秒以上）。 */
  const docsByProduct = new Map();
  try {
    const ids = shownProducts.map((p) => p.id).filter(Boolean);
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const rows = productDb.prepare(`SELECT d.productId,d.name,d.kind,d.assetId,a.size,a.mime,a.originalName
        FROM product_documents d LEFT JOIN assets a ON a.id=d.assetId
        WHERE d.productId IN (${chunk.map(() => '?').join(',')}) ORDER BY d.sort ASC`).all(...chunk);
      for (const r of rows) {
        if (!docsByProduct.has(r.productId)) docsByProduct.set(r.productId, []);
        docsByProduct.get(r.productId).push({
          name: r.name, kind: r.kind, assetId: r.assetId, size: r.size, mime: r.mime, originalName: r.originalName,
        });
      }
    }
  } catch { /* 文档表缺失时降级为空 */ }
  const products = shownProducts.map((p) => Object.assign({}, p, { documents: docsByProduct.get(p.id) || [] }));
  const folders = shareFolderList(it).slice(0, 500);
  const projectRow = it.scopeType === 'project' ? shareProjectOf(it) : null;
  const project = projectRow ? {
    id: projectRow.id, name: projectRow.name, industry: projectRow.industry || '',
    stage: projectRow.stage || '', summary: projectRow.summary || '',
    customerRequirement: projectRow.customerRequirement || '',
    solution: projectRow.solution || '', coverAssetId: projectRow.coverAssetId || '',
  } : null;
  return {
    item: Object.assign({}, it, {
      scopeName: shareScopeName(it),
      scopePath: it.scopePath || shareScopePathOf(it),
      effectiveStatus: shareEffectiveStatus(it),
      expired,
    }),
    files,
    fileCount: rawFiles.length,
    filesTruncated: it.scopeType !== 'workspace' && rawFiles.length > 500,
    products,
    productsTotal: shareProducts.length,
    productsTruncated: shareProducts.length > shownProducts.length,
    folders,
    folderCount: folders.length,
    project,
    canDownload,
    canDownloadModel,
    canTransfer,
    downloadScope,
    canEditLevel: !!own,
    permissionLevel: it.permissionLevel || 'download',
  };
});

/* ---- 共享资料 · 产品只读视图（「公共共享区 → 查看资料」进入的产品管理界面） ---- */
app.get('/api/shared/items/:id/catalog', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it, own, expired } = ctx;
  const data = shareCatalogOf(it);
  const canDownload = own || (!expired && sharePermissionAllows(it, 'download'));
  const canDownloadModel = own || (!expired && sharePermissionAllows(it, 'model'));
  let scopePath = it.scopePath || '';
  if (!scopePath) { try { scopePath = shareScopePathOf(it); } catch { scopePath = ''; } }
  return {
    item: Object.assign({}, it, {
      scopeName: shareScopeName(it),
      scopePath,
      effectiveStatus: shareEffectiveStatus(it),
      expired,
    }),
    products: data.products,
    categories: data.categories,
    total: data.total,
    canDownload,
    canDownloadModel,
    canTransfer: own || (!expired && sharePermissionAllows(it, 'transfer')),
    downloadScope: own ? 'all' : (expired ? 'none' : shareDownloadScope(it)),
    permissionLevel: it.permissionLevel || 'download',
  };
});

/* ---- 共享资料 · 知识库只读视图（知识库共享）：摘要 / 列表 / 单条详情 ---- */
app.get('/api/shared/items/:id/kb', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it, own, expired } = ctx;
  if (!KB_SHARE_SCOPES.includes(String(it.scopeType || ''))) return reply.code(404).send({ error: '该共享不是知识库共享' });
  const odb = ownerDbOf(it);
  const root = kbRootIdIn(odb);
  const where = shareProductScopeWhere(it);
  if (!root || where.sql === '0=1') return reply.code(404).send({ error: '该共享没有可用的知识库内容' });
  let agg = { total: 0, uncat: 0, updatedAt: 0 };
  try {
    agg = odb.prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN p.categoryId=? THEN 1 ELSE 0 END) AS uncat, MAX(p.updatedAt) AS updatedAt
       FROM products p WHERE ${where.sql}`
    ).get(root, ...where.params) || agg;
  } catch { /* 按 0 处理 */ }
  const ts = shareKbTypesAndSources(odb, where, root);
  const perms = shareKbPerms(it, own, expired);
  return Object.assign({
    item: Object.assign({}, it, {
      scopeName: shareScopeName(it),
      scopePath: it.scopePath || shareScopePathOf(it),
      effectiveStatus: shareEffectiveStatus(it),
      expired,
    }),
    root,
    total: Number(agg.total || 0),
    uncategorized: Number(agg.uncat || 0),
    updatedAt: Number(agg.updatedAt || 0),
    types: ts.types,
    sources: ts.sources,
  }, perms);
});

app.get('/api/shared/items/:id/kb/items', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it } = ctx;
  if (!KB_SHARE_SCOPES.includes(String(it.scopeType || ''))) return reply.code(404).send({ error: '该共享不是知识库共享' });
  const odb = ownerDbOf(it);
  const root = kbRootIdIn(odb);
  const where = shareProductScopeWhere(it);
  const q = req.query || {};
  const page = Math.max(1, Number.parseInt(String(q.page === undefined ? '1' : q.page), 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(q.pageSize === undefined ? '12' : q.pageSize), 10) || 12));
  const empty = () => ({ ok: true, root, total: 0, page, pageSize, items: [], types: [] });
  if (!root || where.sql === '0=1') return empty();
  const search = safeText(q.search).trim();
  const type = safeText(q.type).trim() || 'all';
  const src = safeText(q.src).trim();
  const sort = safeText(q.sort).trim() === 'name' ? 'name' : 'updated';
  const whereParts = [`(${where.sql})`];
  const params = where.params.slice();
  if (type === KB_UNCAT) { whereParts.push('p.categoryId=?'); params.push(root); }
  else if (type !== 'all') { whereParts.push('p.categoryId=?'); params.push(type); }
  if (src && src !== 'all') {
    let srcAll = [];
    try { srcAll = odb.prepare(`SELECT p.id AS id, p.internalNote AS note FROM products p WHERE ${where.sql}`).all(...where.params); } catch { srcAll = []; }
    const idx = kbSourceIndex(srcAll);
    const keyOf = (r) => kbSourceOf(r.note) || KB_SRC_UNKNOWN;
    const hit = srcAll.filter((r) => (src === KB_SRC_OTHER ? idx.topKeys.indexOf(keyOf(r)) < 0 : keyOf(r) === src)).map((r) => r.id);
    if (!hit.length) return empty();
    whereParts.push(`p.id IN (${hit.map(() => '?').join(',')})`);
    params.push(...hit);
  }
  if (search) {
    whereParts.push(`(p.name LIKE ? OR p.modelCode LIKE ? OR IFNULL(p.intro,'') LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  const whereSql = 'WHERE ' + whereParts.join(' AND ');
  const orderSql = sort === 'name' ? 'ORDER BY p.name COLLATE NOCASE ASC' : 'ORDER BY p.updatedAt DESC';
  let total = 0;
  let rows = [];
  try {
    total = odb.prepare(`SELECT COUNT(*) AS n FROM products p ${whereSql}`).get(...params).n;
    rows = odb.prepare(
      `SELECT p.id,p.name,p.modelCode,p.intro,p.internalNote,p.categoryId,p.coverAssetId,p.status,p.downloadPolicy,p.updatedAt,p.createdAt,p.createdBy,p.revision,
              c.name AS categoryName, a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
       FROM products p LEFT JOIN categories c ON c.id=p.categoryId LEFT JOIN assets a ON a.id=p.coverAssetId
       ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
    ).all(...params, pageSize, (page - 1) * pageSize);
  } catch { total = 0; rows = []; }
  const ts = shareKbTypesAndSources(odb, where, root);
  return { ok: true, root, total, page, pageSize, items: rows.map((r) => kbItem(r, root)), types: ts.types };
});

app.get('/api/shared/items/:id/kb/items/:pid', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it, own, expired } = ctx;
  if (!KB_SHARE_SCOPES.includes(String(it.scopeType || ''))) return reply.code(404).send({ error: '该共享不是知识库共享' });
  const odb = ownerDbOf(it);
  const root = kbRootIdIn(odb);
  const where = shareProductScopeWhere(it);
  let row = null;
  try {
    row = odb.prepare(
      `SELECT p.*, c.name AS categoryName, a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
       FROM products p LEFT JOIN categories c ON c.id=p.categoryId LEFT JOIN assets a ON a.id=p.coverAssetId
       WHERE p.id=? AND (${where.sql})`
    ).get(req.params.pid, ...where.params);
  } catch { row = null; }
  if (!row || !root || !kbSubtreeIdsIn(odb).includes(row.categoryId)) return reply.code(404).send({ error: '该资料不在共享范围内' });
  const base = kbItem(row, root);
  let documents = [];
  try {
    documents = odb.prepare(
      `SELECT d.id,d.name,d.kind,d.version,d.lang,d.downloadable,d.sort,d.assetId,a.originalName,a.size,a.mime
       FROM product_documents d LEFT JOIN assets a ON a.id=d.assetId WHERE d.productId=? ORDER BY d.sort ASC`
    ).all(row.id);
  } catch { documents = []; }
  let siblings = [];
  try {
    siblings = odb.prepare(
      `SELECT p.id,p.name,p.modelCode,p.coverAssetId,p.updatedAt,a.storageRelPath AS coverRelPath, a.originalName AS coverOrigin
       FROM products p LEFT JOIN assets a ON a.id=p.coverAssetId
       WHERE p.categoryId=? AND p.id<>? AND (${where.sql}) ORDER BY p.updatedAt DESC LIMIT 3`
    ).all(row.categoryId, row.id, ...where.params).map((r) => ({
      id: r.id, name: r.name, modelCode: r.modelCode || '',
      coverAssetId: r.coverAssetId || '',
      coverOk: kbCoverReady(r.coverAssetId, r.coverRelPath),
      updatedAt: Number(r.updatedAt || 0),
    }));
  } catch { siblings = []; }
  let tags = [];
  try { const t = JSON.parse(row.tags || '[]'); tags = Array.isArray(t) ? t : []; } catch { tags = []; }
  const perms = shareKbPerms(it, own, expired);
  return Object.assign({}, base, {
    tags,
    categoryPath: categoryPathOf(odb, row.categoryId),
    documents: documents.map((d) => Object.assign({}, d, { downloadable: perms.canDownload && d.downloadable !== false })),
    siblings,
  }, perms, { shareId: it.id });
});

app.get('/api/shared/items/:id/products/:pid', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it, own, expired } = ctx;
  const where = shareProductScopeWhere(it);
  const odb = ownerDbOf(it);
  let row = null;
  try {
    row = odb.prepare(
      `SELECT p.*, c.name AS categoryName FROM products p LEFT JOIN categories c ON c.id=p.categoryId
       WHERE p.id=? AND (${where.sql})`
    ).get(req.params.pid, ...where.params);
  } catch { row = null; }
  if (!row) return reply.code(404).send({ error: '该产品不在共享范围内' });
  const canDownload = own || (!expired && sharePermissionAllows(it, 'download'));
  const canDownloadModel = own || (!expired && sharePermissionAllows(it, 'model'));
  let parameters = [];
  try {
    parameters = odb.prepare(
      'SELECT id,name,valueText,unit,"group" AS groupName,sort FROM product_parameters WHERE productId=? ORDER BY "group" ASC, sort ASC'
    ).all(row.id);
  } catch { parameters = []; }
  let documents = [];
  try {
    documents = odb.prepare(
      `SELECT d.id,d.name,d.kind,d.version,d.lang,d.downloadable,d.sort,d.assetId,a.originalName,a.size,a.mime
       FROM product_documents d LEFT JOIN assets a ON a.id=d.assetId WHERE d.productId=? ORDER BY d.sort ASC`
    ).all(row.id);
  } catch { documents = []; }
  let mv = null;
  try {
    mv = odb.prepare('SELECT convertStatus,glbAssetId,version,isCurrent FROM model_versions WHERE productId=? ORDER BY isCurrent DESC, version DESC LIMIT 1').get(row.id);
  } catch { mv = null; }
  let latestAttempt = null;
  try {
    const la = odb.prepare('SELECT version,convertStatus FROM model_versions WHERE productId=? ORDER BY version DESC LIMIT 1').get(row.id);
    if (la) latestAttempt = { version: Number(la.version) || 0, convertStatus: la.convertStatus || 'none' };
  } catch { latestAttempt = null; }
  let tags = [];
  try { tags = JSON.parse(row.tags || '[]'); } catch { tags = []; }
  /* 分类完整路径（查看者未必有共享所属账号的分类树，工作台只读模式下用这个显示） */
  let categoryPath = '';
  try {
    const cats = odb.prepare('SELECT id,parentId,name FROM categories').all();
    const byId = new Map(cats.map((c) => [c.id, c]));
    const names = [];
    let cur = byId.get(row.categoryId || '');
    let guard = 0;
    while (cur && guard++ < 12) { names.unshift(cur.name); cur = cur.parentId ? byId.get(cur.parentId) : null; }
    categoryPath = names.join(' / ');
  } catch { categoryPath = ''; }
  return {
    id: row.id,
    name: row.name,
    modelCode: row.modelCode,
    productNo: row.productNo,
    intro: String(row.intro == null ? '' : row.intro),
    categoryId: row.categoryId || '',
    categoryName: row.categoryName || '',
    categoryPath,
    coverAssetId: row.coverAssetId || '',
    status: row.status || 'draft',
    downloadPolicy: row.downloadPolicy || 'forbidden',
    updatedAt: Number(row.updatedAt) || 0,
    tags,
    price: shareOwnerPriceOf(odb, row.id),
    modelStatus: mv ? (mv.convertStatus || 'none') : 'none',
    currentVersion: mv ? (Number(mv.version) || 0) : 0,
    latestAttempt,
    model: mv ? { convertStatus: mv.convertStatus || 'none', glbAssetId: mv.glbAssetId || '', version: Number(mv.version) || 0 } : null,
    previewSupport: previewSupportOf(row.id),
    parameters,
    documents: documents.map((d) => Object.assign({}, d, {
      downloadable: canDownload && d.downloadable !== false,
    })),
    canDownload,
    canDownloadModel,
    downloadScope: own ? 'all' : (expired ? 'none' : shareDownloadScope(it)),
    permissionLevel: it.permissionLevel || 'download',
  };
});

app.get('/api/shared/items/:id/products/:pid/file/:docId', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it, own, expired } = ctx;
  if (!own && (expired || !sharePermissionAllows(it, 'download'))) {
    const lvl = SHARE_LEVELS.includes(it.permissionLevel) ? it.permissionLevel : 'download';
    return reply.code(403).send({ error: lvl === 'model' ? '该共享仅允许下载模型（STEP / IGS），资料文件不可下载' : '该共享仅允许浏览，不能下载' });
  }
  const where = shareProductScopeWhere(it);
  const odb = ownerDbOf(it);
  let doc = null;
  try {
    doc = odb.prepare(
      `SELECT d.* FROM product_documents d JOIN products p ON p.id=d.productId
       WHERE d.id=? AND d.productId=? AND (${where.sql})`
    ).get(req.params.docId, req.params.pid, ...where.params);
  } catch { doc = null; }
  if (!doc) return reply.code(404).send({ error: '文件不存在或不在共享范围内' });
  if (doc.downloadable === false) return reply.code(403).send({ error: '该文件未开放下载' });
  const meta = tenantAssetAbs(it.ownerAccount || it.createdBy, doc.assetId);
  if (!meta) return reply.code(404).send({ error: '文件已丢失' });
  reply.header('content-type', meta.mime || 'application/octet-stream');
  reply.header('content-length', meta.size);
  reply.header('content-disposition', 'attachment; filename="' + encodeURIComponent(meta.name) + '"');
  return reply.send(fs.createReadStream(meta.abs));
});

app.get('/api/shared/items/:id/assets/:assetId', async (req, reply) => {
  const ctx = shareViewOf(req, reply);
  if (!ctx) return undefined;
  const { it } = ctx;
  const where = shareProductScopeWhere(it);
  const odb = ownerDbOf(it);
  const assetId = String(req.params.assetId || '');
  let okVisual = false;
  let okDoc = false;
  try {
    okVisual = !!odb.prepare(`SELECT 1 FROM products p WHERE p.coverAssetId=? AND (${where.sql})`).get(assetId, ...where.params)
      || !!odb.prepare(`SELECT 1 FROM product_posters pp JOIN products p ON p.id=pp.productId WHERE pp.assetId=? AND (${where.sql})`).get(assetId, ...where.params);
    okDoc = !!odb.prepare(`SELECT 1 FROM product_documents d JOIN products p ON p.id=d.productId WHERE d.assetId=? AND (${where.sql})`).get(assetId, ...where.params);
  } catch { okVisual = false; okDoc = false; }
  if (!okVisual && !okDoc) return reply.code(404).send({ error: '资源不存在' });
  /* 资料文件（PDF 等）属于“可下载全部文件”权限；仅浏览/仅模型等级不提供资料直链 */
  if (!okVisual && okDoc) {
    const ownAll = ctx.own || (!ctx.expired && sharePermissionAllows(it, 'download'));
    if (!ownAll) return reply.code(403).send({ error: '该共享仅允许下载模型（STEP / IGS），资料文件不可下载' });
  }
  const meta = tenantAssetAbs(it.ownerAccount || it.createdBy, assetId);
  if (!meta) return reply.code(404).send({ error: '资源已丢失' });
  reply.header('content-type', meta.mime || 'application/octet-stream');
  reply.header('content-length', meta.size);
  reply.header('cache-control', 'private, max-age=300');
  return reply.send(fs.createReadStream(meta.abs));
});

function uniqueWsFileName(ws, space, orgId, account, base) {
  const list = ws.files.filter((f) => wsFolderInScope(f, space, orgId, account));
  const names = new Set(list.map((f) => String(f.name || '').toLowerCase()));
  let name = String(base || '文件').slice(0, 190);
  if (!names.has(name.toLowerCase())) return name;
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, name.length - ext.length) : name;
  for (let i = 1; i < 100; i += 1) {
    const n = stem + ' (转存' + (i > 1 ? ' ' + i : '') + ')' + ext;
    if (!names.has(n.toLowerCase())) return n;
  }
  return stem + ' (转存 ' + Date.now() + ')' + ext;
}

app.post('/api/shared/items/:id/transfer', async (req, reply) => {
  const v = sharedViewer(req);
  if (!v.account) return reply.code(401).send({ error: '请先登录' });
  const it = readShareItems().find((x) => x.id === req.params.id);
  if (!it || !canViewShare(it, v)) return reply.code(404).send({ error: '共享不存在' });
  const own = shareIsOwnerOrOrgAdmin(it, v);
  if (shareExpired(it) && !own) return reply.code(403).send({ error: '共享已过期，不能转存' });
  if (!own && !sharePermissionAllows(it, 'transfer')) return reply.code(403).send({ error: '该共享等级不允许转存' });
  const b = req.body || {};
  const wantOrg = b.space === 'org';
  if (wantOrg && !v.org) return reply.code(400).send({ error: '请先选择当前组织' });
  const target = wantOrg ? { space: 'org', orgId: v.org.id } : { space: 'personal', orgId: '' };
  let files = sharedItemFiles(it);
  if (b.fileId) files = files.filter((f) => f.id === String(b.fileId));
  files = files.filter((f) => f.downloadable !== false);
  if (!files.length) return reply.code(400).send({ error: '该共享没有可转存的文件' });
  if (files.length > 50) return reply.code(400).send({ error: '一次最多转存 50 个文件，请按文件选择' });
  const metas = [];
  let total = 0;
  for (const f of files) {
    const meta = sharedFileAbs(it, f.id);
    if (!meta) continue;
    if (meta.size > 200 * 1024 * 1024) return reply.code(400).send({ error: '单个文件超过 200MB，不能转存' });
    total += meta.size;
    if (total > 500 * 1024 * 1024) return reply.code(400).send({ error: '本次转存超过 500MB，请分批转存' });
    metas.push({ f, meta });
  }
  if (!metas.length) return reply.code(404).send({ error: '文件已丢失' });
  // 转存和上传按同一工作区所有者计费。校验整批后才创建目录，直到写回索引均为同步操作。
  const denied=checkStorageQuota(total,v.account);
  if(denied) return reply.code(denied.statusCode).send({error:denied.error});
  const ws = readWorkspace();
  const key = (target.space === 'org' ? target.orgId : v.account).replace(/[^A-Za-z0-9_.-]/g, '_');
  const dir = path.join(WS_FILE_DIR, key);
  try { fs.mkdirSync(dir, { recursive: true }); } catch { return reply.code(500).send({ error: '创建目录失败' }); }
  const created = [];
  for (const { f, meta } of metas) {
    const ext = path.extname(meta.name || f.name || '') || path.extname(f.name || '');
    const id = wsId('wfile_');
    const storedName = id + ext;
    try { fs.copyFileSync(meta.abs, path.join(dir, storedName)); } catch { continue; }
    const record = {
      id,
      ownerAccount: v.account,
      orgId: target.orgId,
      space: target.space,
      folderId: null,
      name: uniqueWsFileName(ws, target.space, target.orgId, v.account, f.name || meta.name || '文件'),
      size: meta.size,
      mime: meta.mime || 'application/octet-stream',
      storedName,
      createdAt: Date.now(),
      transferredFrom: { shareId: it.id, fileId: f.id },
    };
    ws.files.push(record);
    created.push({ id: record.id, name: record.name, size: record.size, space: record.space });
  }
  if (!created.length) return reply.code(500).send({ error: '转存失败' });
  try{writeWorkspace(ws);}catch(e){for(const r of ws.files.slice(-created.length)){try{fs.unlinkSync(path.join(dir,r.storedName));}catch{}}throw e;}
  return { ok: true, space: target.space, count: created.length, files: created };
});

async function materializeAsset(a) {
  const abs = path.resolve(STORE_DIR,a.storageRelPath);
  return abs.startsWith(STORE_DIR + path.sep) && fs.existsSync(abs) ? abs : null;
}
app.get('/api/files/:assetId', async (req, reply) => {
  const a = db.prepare('SELECT * FROM assets WHERE id=?').get(req.params.assetId);
  if (!a) return reply.code(404).send({ error: '文件不存在' });
  const abs = await materializeAsset(a);
  if (!abs) return reply.code(404).send({ error: '文件不存在' });
  const stat = fs.statSync(abs);
  reply.header('content-security-policy', "default-src 'none'; sandbox");
  reply.header('content-type', mimeOfExt(a.ext));
  reply.header('content-length', stat.size);
  reply.header('cache-control', 'private, max-age=300');
  if (req.query && req.query.download === '1') reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.originalName)}`);
  return reply.send(fs.createReadStream(abs));
});

/* ===== 多账号产品书 + 共享发放 路由 ===== */
function tenantAssetAbs(acct, assetId) {
  try {
    const conn = tenant.dbFor(acct);
    const a = conn.prepare('SELECT * FROM assets WHERE id=?').get(assetId);
    if (!a) return null;
    const abs = path.join(STORE_DIR, a.storageRelPath);
    if (!abs.startsWith(STORE_DIR) || !fs.existsSync(abs)) return null;
    return { abs, size: fs.statSync(abs).size, mime: a.mime || 'application/octet-stream', name: a.originalName || 'file' };
  } catch { return null; }
}
function sharedItemFiles(item) {
  const t = item.scopeType;
  if (t === 'file' || t === 'folder' || t === 'filesAll' || t === 'workspace') {
    return ownerFilesOf(item).map((f) => ({
      id: 'ws:' + f.id, wsFile: f, name: f.name, size: Number(f.size || 0),
      mime: f.mime || 'application/octet-stream', downloadable: true,
    }));
  }
  if (t === 'project') {
    return shareProjectFiles(item).map((f) => {
      const meta = tenantAssetAbs(item.ownerAccount || item.createdBy, f.assetId);
      return meta ? Object.assign({}, f, { name: f.name || meta.name, size: meta.size, mime: meta.mime }) : f;
    });
  }
  const out = [];
  const odb = ownerDbOf(item);
  let products = [];
  try {
    if (t === 'product') products = odb.prepare("SELECT id,name,coverAssetId FROM products WHERE id=? AND status='published' AND modelCode NOT LIKE 'TEST-%'").all(item.scopeId);
    else if (t === 'category') {
      const ids = odb.prepare(`WITH RECURSIVE sub(id) AS (SELECT id FROM categories WHERE id=? UNION ALL SELECT c.id FROM categories c JOIN sub s ON c.parentId=s.id) SELECT id FROM sub`).all(item.scopeId).map((r) => r.id);
      if (ids.length) products = odb.prepare("SELECT id,name,coverAssetId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + ids.map(() => '?').join(',') + ')').all(...ids);
    } else if (t === 'kb') products = odb.prepare("SELECT id,name,coverAssetId FROM products WHERE id=? AND status='published' AND modelCode NOT LIKE 'TEST-%'").all(item.scopeId);
    else if (t === 'kbAll' || t === 'kbCategory') {
      let kids = kbSubtreeIdsIn(odb);
      if (t === 'kbCategory') { const sub = new Set(catSubtreeIdsIn(odb, item.scopeId)); kids = kids.filter((x) => sub.has(x)); }
      if (kids.length) products = odb.prepare("SELECT id,name,coverAssetId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%' AND categoryId IN (" + kids.map(() => '?').join(',') + ')').all(...kids);
    } else if (t === 'productsAll') products = odb.prepare("SELECT id,name,coverAssetId FROM products WHERE status='published' AND modelCode NOT LIKE 'TEST-%'").all();
  } catch { products = []; }
  if (!products.length) return [];
  /* 模型版本 / 文档 / 资源元数据全部批量取：
   * 逐产品、逐资源查询在 SMB 共享盘上是上千次往返，共享清单会卡到分钟级。 */
  const versions = new Map();
  const docsByProduct = new Map();
  const projectsByProduct = new Map();
  try {
    const mvs = odb.prepare('SELECT productId,glbAssetId,sourceAssetId FROM model_versions ORDER BY isCurrent DESC, version DESC').all();
    for (const mv of mvs) if (mv && mv.productId && !versions.has(mv.productId)) versions.set(mv.productId, mv);
  } catch { /* 无模型表时忽略 */ }
  try {
    const docs = odb.prepare('SELECT productId,assetId,name FROM product_documents').all();
    for (const d of docs) {
      if (!d || !d.productId || !d.assetId) continue;
      if (!docsByProduct.has(d.productId)) docsByProduct.set(d.productId, []);
      docsByProduct.get(d.productId).push(d);
    }
  } catch { /* 无文档表时忽略 */ }
  /* R07：完整项目（product_project_files）也纳入共享文件清单，使“共享清单/下载全部文件/转存”口径一致。 */
  try {
    const pfs = odb.prepare('SELECT productId,assetId,relativePath FROM product_project_files ORDER BY sort ASC, createdAt ASC, id ASC').all();
    for (const pf of pfs) {
      if (!pf || !pf.productId || !pf.assetId) continue;
      if (!projectsByProduct.has(pf.productId)) projectsByProduct.set(pf.productId, []);
      projectsByProduct.get(pf.productId).push(pf);
    }
  } catch { /* 无完整项目表时忽略 */ }
  for (const p of products) {
    if (p.coverAssetId) out.push({ id: 'asset:' + p.id + ':cover:' + p.coverAssetId, assetId: p.coverAssetId, name: p.name + '-封面', size: 0, mime: 'image/*', productId: p.id, downloadable: true, category: 'cover' });
    const mv = versions.get(p.id);
    if (mv && mv.glbAssetId) out.push({ id: 'asset:' + p.id + ':glb:' + mv.glbAssetId, assetId: mv.glbAssetId, name: p.name + '-三维模型.glb', size: 0, mime: 'model/gltf-binary', productId: p.id, downloadable: true, category: 'model' });
    if (mv && mv.sourceAssetId) out.push({ id: 'asset:' + p.id + ':src:' + mv.sourceAssetId, assetId: mv.sourceAssetId, name: p.name + '-源模型', size: 0, mime: 'model/step', productId: p.id, downloadable: true, category: 'source' });
    for (const d of docsByProduct.get(p.id) || []) {
      out.push({ id: 'asset:' + p.id + ':doc:' + d.assetId, assetId: d.assetId, name: d.name || '资料', size: 0, mime: 'application/octet-stream', productId: p.id, downloadable: true, category: 'document' });
    }
    for (const pf of projectsByProduct.get(p.id) || []) {
      out.push({ id: 'asset:' + p.id + ':proj:' + pf.assetId, assetId: pf.assetId, name: pf.relativePath || (p.name + '-完整项目'), size: 0, mime: 'application/octet-stream', productId: p.id, downloadable: true, category: 'project' });
    }
  }
  /* 资源元数据批量取（原来逐个 tenantAssetAbs：每次开库 + stat，几百个文件就卡住）。 */
  const assetIds = Array.from(new Set(out.map((f) => f.assetId).filter(Boolean)));
  const assetMap = new Map();
  try {
    for (let i = 0; i < assetIds.length; i += 400) {
      const chunk = assetIds.slice(i, i + 400);
      const rows = odb.prepare('SELECT id,size,mime,originalName FROM assets WHERE id IN (' + chunk.map(() => '?').join(',') + ')').all(...chunk);
      for (const r of rows) assetMap.set(r.id, r);
    }
  } catch { /* 无资源表时保留原样 */ }
  return out.map((f) => {
    const a = assetMap.get(f.assetId);
    if (!a) return f;
    return Object.assign({}, f, { name: f.name || a.originalName, size: Number(a.size) || 0, mime: a.mime || f.mime });
  });
}
function sharedFileAbs(item, fileId) {
  const files = sharedItemFiles(item);
  const f = files.find((x) => x.id === fileId);
  if (!f) return null;
  if (f.wsFile) {
    const abs = wsAbsPath(f.wsFile);
    if (!fs.existsSync(abs)) return null;
    return { abs, size: fs.statSync(abs).size, mime: f.wsFile.mime || 'application/octet-stream', name: f.wsFile.name, downloadable: true };
  }
  const meta = tenantAssetAbs(item.ownerAccount || item.createdBy, f.assetId);
  if (!meta) return null;
  return { abs: meta.abs, size: meta.size, mime: meta.mime, name: meta.name, downloadable: f.downloadable !== false };
}
app.get('/', (req, reply) => sendFile(reply, 'index.html', 'text/html; charset=utf-8'));
app.get('/index.html', (req, reply) => sendFile(reply, 'index.html', 'text/html; charset=utf-8'));
app.get('/app.js', (req, reply) => sendFile(reply, 'app.js', 'application/javascript; charset=utf-8'));
app.get('/style.css', (req, reply) => sendFile(reply, 'style.css', 'text/css; charset=utf-8'));
/* 全页面外壳：页面级样式与 public/pages/*.js 页面模块（文件名白名单，防目录穿越）。 */
app.get('/pages.css', (req, reply) => sendFile(reply, 'pages.css', 'text/css; charset=utf-8'));
/* 知识库页面样式（独立文件，避免影响其它页面）。 */
app.get('/kb.css', (req, reply) => sendFile(reply, 'kb.css', 'text/css; charset=utf-8'));
app.get('/pages/:name', (req, reply) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9_-]+\.js$/i.test(name)) return reply.code(404).send('not found');
  return sendFile(reply, path.join('pages', name), 'application/javascript; charset=utf-8');
});
app.get('/logo.svg', (req, reply) => sendFile(reply, 'brand/logo.png','image/png'));
/* 编辑工作台静态资源：样式 + 深色顶栏 logo（brand 下仅允许安全文件名）。 */
app.get('/workbench.css', (req, reply) => sendFile(reply, 'workbench.css', 'text/css; charset=utf-8'));
app.get('/inspector.css', (req, reply) => sendFile(reply, 'inspector.css', 'text/css; charset=utf-8'));
app.get('/brand/:name', (req, reply) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9._-]+$/i.test(name) || name === '.' || name === '..') return reply.code(404).send('not found');
  const typeMap = { '.png': 'image/png', '.svg': 'image/svg+xml; charset=utf-8' };
  const type = typeMap[path.extname(name).toLowerCase()];
  if (!type) return reply.code(404).send('not found');
  return sendFile(reply, path.join('brand', name), type);
});
/* ---------------- 网页端模型导入（WASM 转换引擎静态资源） ----------------
 * 前端在浏览器里调用 OCCT WASM 把 STEP 转成 GLB；这里只负责提供静态资源。 */


app.get('/model-convert.js', (req, reply) => sendFile(reply, 'model-convert.js', 'application/javascript; charset=utf-8'));
app.get('/model-convert-worker.js', (req, reply) => sendFile(reply, 'model-convert-worker.js', 'application/javascript; charset=utf-8'));

app.get('/vendor/model-viewer.min.js', async (req,reply) =>
  reply.type('text/javascript').send(fs.createReadStream(path.join(ROOT,'node_modules/@google/model-viewer/dist/model-viewer.min.js'))));
app.get('/vendor/occt/:name', (req, reply) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9._-]+$/i.test(name) || name === '.' || name === '..') return reply.code(404).send('not found');
  const abs = path.join(OCCT_DIR, name);
  if (!abs.startsWith(OCCT_DIR)) return reply.code(404).send('not found');
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return reply.code(404).send('not found');
  const lower = name.toLowerCase();
  const type = lower.endsWith('.wasm') ? 'application/wasm'
    : lower.endsWith('.js') ? 'text/javascript; charset=utf-8'
      : lower.endsWith('.txt') ? 'text/plain; charset=utf-8'
        : 'application/octet-stream';
  reply.header('content-type', type);
  reply.header('cache-control', 'public, max-age=86400');
  return reply.send(fs.createReadStream(abs));
});
const MOBILE_BOOK_MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.ttc': 'font/collection',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.ktx2': 'image/ktx2', '.hdr': 'image/vnd.radiance',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.zip': 'application/zip',
};
/* decodeURIComponent → path.resolve，必须落在根目录内；只允许普通文件。 */
function resolveMobileBookPath(relRaw) {
  let rel = String(relRaw == null ? '' : relRaw);
  if (rel.includes('\0')) return null;
  try { rel = decodeURIComponent(rel); } catch { return null; }
  rel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const root = MOBILE_BOOK_DIR;
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

require('./lib/publication.cjs')({app, db, productDetail, caseDetail, companyDetail, buildLivePreviewContent, loadPublishedTemplate});
app.get('/productbook-mobile', (req, reply) => reply.redirect('/productbook-mobile/'));
app.get('/productbook-mobile/*', async (req, reply) => {
  const abs = resolveMobileBookPath(req.params['*']);
  if (!abs) return reply.code(404).send('not found');
  let file = abs;
  let st;
  try { st = fs.statSync(file); } catch { return reply.code(404).send('not found'); }
  if (st.isDirectory()) {
    file = path.join(file, 'index.html');
    try { st = fs.statSync(file); } catch { return reply.code(404).send('not found'); }
  }
  if (!st.isFile()) return reply.code(404).send('not found');
  const ext = path.extname(file).toLowerCase();
  reply.header('content-type', MOBILE_BOOK_MIME[ext] || 'application/octet-stream');
  reply.header('content-length', st.size);
  reply.header('cache-control', (ext === '.html' || ext === '.htm' || ext === '.json' || ext === '.map') ? 'no-store' : 'max-age=300');
  return reply.send(fs.createReadStream(file));
});
function sendFile(reply, name, type) {
  const abs = path.join(PUBLIC_DIR, name);
  if (!fs.existsSync(abs)) return reply.code(404).send('not found');
  reply.header('content-type', type);
  reply.header('cache-control', 'no-store');
  return reply.send(fs.createReadStream(abs));
}

app.setErrorHandler((err, req, reply) => {
  console.error('[web-admin]', err);
  const status = err.statusCode || 400;
  reply.code(status).send({ error: err.message || '操作失败' });
});

console.error('[boot] listen start');

app.listen({host:HOST,port:PORT}).then(() => {
  console.log('智造产品书  ' + ORIGIN);
  console.log('数据目录  ' + DATA_DIR);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('explorer.exe', [ORIGIN], {windowsHide:true,stdio:'ignore'});
    browser.on('error', () => console.log('请在浏览器中打开 ' + ORIGIN));
  }
}).catch(e => { console.error(e.message); process.exitCode = 1; });
