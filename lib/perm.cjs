'use strict';

/**
 * 项目级权限核心（独立 SQLite，不修改各账号 productbook.db 结构）
 * -----------------------------------------------------------------
 * 设计要点：
 *  - 组织（org）拥有一个“资料库账号”（library account），组织成员共享该库的只读视图；
 *  - 编辑权只来自项目角色：owner / engineer / viewer；
 *  - 外部被共享人只通过 grants（查看/下载）访问单个资源，不进入项目；
 *  - 平台管理员负责建项目、管成员，不默认获得内容编辑权；
 *  - 超级管理员（break-glass）可越过内容限制，但每次操作都写审计。
 *
 * 这个模块只做“判定与存储”，不依赖 Fastify / HTTP，便于单元测试。
 */

const crypto = require('node:crypto');
const Database = require('./sqlite.cjs');
const { norm, normalizeAccounts } = require('./perm-account-keys.cjs');

const ROLES = ['owner', 'engineer', 'viewer'];
const ROLE_RANK = { viewer: 1, engineer: 2, owner: 3 };
const ACTIONS = ['view', 'download', 'edit', 'delete', 'share', 'manage_members', 'manage_project'];
const GRANT_LEVELS = ['view', 'download'];
const GRANT_STATUS = ['pending', 'approved', 'rejected', 'revoked'];

function uid(prefix) {
  return prefix + crypto.randomBytes(8).toString('hex');
}

function createPermissionStore(opts) {
  const o = opts || {};
  const db = new Database(o.dbPath || ':memory:');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 8000');
  db.pragma('foreign_keys = ON');

  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()) {
    const accountMigration = normalizeAccounts(db);
    if (accountMigration.conflicts.length || accountMigration.changes.length) {
      db.close();
      throw new Error('权限库需要账号迁移，请先运行 normalize-accounts.cjs --dry-run');
    }
  }

  db.function('pb_account_key', { deterministic: true }, norm);
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orgs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      owner_account TEXT NOT NULL,
      join_mode TEXT NOT NULL DEFAULT 'approval',
      source TEXT NOT NULL DEFAULT 'external',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_members (
      org_id TEXT NOT NULL,
      account TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('org_owner','org_admin','org_member')),
      status TEXT NOT NULL DEFAULT 'active',
      invited_by TEXT NOT NULL DEFAULT '',
      joined_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (org_id, account)
    );
    CREATE INDEX IF NOT EXISTS idx_org_members_account ON org_members(account, status);
    CREATE TABLE IF NOT EXISTS org_libraries (
      org_id TEXT PRIMARY KEY,
      library_account TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      library_account TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      owner_account TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      download_policy TEXT NOT NULL DEFAULT 'members',
      share_policy TEXT NOT NULL DEFAULT 'approval',
      default_member_role TEXT NOT NULL DEFAULT 'viewer' CHECK (default_member_role IN ('viewer','engineer')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_one_default
      ON projects(org_id) WHERE is_default = 1;
    CREATE TABLE IF NOT EXISTS project_members (
      project_id TEXT NOT NULL,
      account TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner','engineer','viewer')),
      added_by TEXT NOT NULL DEFAULT '',
      added_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, account)
    );
    CREATE TABLE IF NOT EXISTS project_member_exclusions (
      project_id TEXT NOT NULL,
      account TEXT NOT NULL,
      PRIMARY KEY (project_id, account)
    );
    CREATE TABLE IF NOT EXISTS perm_applications (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      account TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      decided_by TEXT NOT NULL DEFAULT '',
      decided_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_perm_app_one_pending
      ON perm_applications(project_id,account) WHERE status='pending';
    CREATE TABLE IF NOT EXISTS project_categories (
      project_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      PRIMARY KEY (project_id, category_id)
    );
    CREATE TABLE IF NOT EXISTS project_resources (
      project_id TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      owner_account TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (resource_type, resource_id)
    );
    CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL,
      project_id TEXT NOT NULL DEFAULT '',
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      resource_name TEXT NOT NULL DEFAULT '',
      grantee_account TEXT NOT NULL,
      grantee_name TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL CHECK (level IN ('view','download')),
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      approved_by TEXT NOT NULL DEFAULT '',
      approved_at INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_grants_grantee ON grants(grantee_account, status);
    CREATE INDEX IF NOT EXISTS idx_grants_project ON grants(project_id, status);
    CREATE TABLE IF NOT EXISTS platform_admins (
      account TEXT PRIMARY KEY,
      added_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS super_admins (
      account TEXT PRIMARY KEY,
      added_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS perm_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      org_id TEXT NOT NULL DEFAULT '',
      project_id TEXT NOT NULL DEFAULT '',
      resource_type TEXT NOT NULL DEFAULT '',
      resource_id TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_perm_audit_at ON perm_audit(at);
  `);
  /* 旧库升级：组织来源标记，默认按 外部 投影处理。 */
  try { db.exec("ALTER TABLE orgs ADD COLUMN source TEXT NOT NULL DEFAULT 'external'"); } catch { /* 已存在 */ }

  if (!db.pragma('table_info(projects)').some((c) => c.name === 'default_member_role')) {
    db.exec("ALTER TABLE projects ADD COLUMN default_member_role TEXT NOT NULL DEFAULT 'viewer' CHECK (default_member_role IN ('viewer','engineer'))");
  }
  function now() { return Date.now(); }

  function audit(entry) {
    try {
      db.prepare(`INSERT INTO perm_audit(at,actor,action,org_id,project_id,resource_type,resource_id,detail,ip)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(
        now(),
        norm(entry && entry.actor),
        String((entry && entry.action) || ''),
        String((entry && entry.orgId) || ''),
        String((entry && entry.projectId) || ''),
        String((entry && entry.resourceType) || ''),
        String((entry && entry.resourceId) || ''),
        String((entry && entry.detail) || ''),
        String((entry && entry.ip) || '')
      );
    } catch { /* 审计失败不影响主流程 */ }
  }

  /* ---------------- 组织资料库 ---------------- */
  function setOrgLibrary(orgId, libraryAccount, actor) {
    const id = String(orgId || '').trim();
    const acct = String(libraryAccount || '').trim();
    if (!id || !acct) throw new Error('orgId/libraryAccount 不能为空');
    db.prepare(`INSERT INTO org_libraries(org_id,library_account,updated_at) VALUES(?,?,?)
      ON CONFLICT(org_id) DO UPDATE SET library_account=excluded.library_account, updated_at=excluded.updated_at`)
      .run(id, acct, now());
    audit({ actor, action: 'org.library.set', orgId: id, detail: acct });
    return { orgId: id, libraryAccount: acct };
  }
  function getOrgLibrary(orgId) {
    const r = db.prepare('SELECT * FROM org_libraries WHERE org_id=?').get(String(orgId || ''));
    return r ? { orgId: r.org_id, libraryAccount: r.library_account, updatedAt: r.updated_at } : null;
  }
  function listOrgLibraries() {
    return db.prepare('SELECT * FROM org_libraries ORDER BY updated_at DESC').all()
      .map((r) => ({ orgId: r.org_id, libraryAccount: r.library_account, updatedAt: r.updated_at }));
  }

  /* ---------------- 管理员 ---------------- */
  function addAdmin(account, kind) {
    const acct = norm(account);
    if (!acct) return false;
    const table = kind === 'super' ? 'super_admins' : 'platform_admins';
    db.prepare(`INSERT INTO ${table}(account,added_at) VALUES(?,?) ON CONFLICT(account) DO NOTHING`).run(acct, now());
    return true;
  }
  function removeAdmin(account, kind) {
    const table = kind === 'super' ? 'super_admins' : 'platform_admins';
    return db.prepare(`DELETE FROM ${table} WHERE account=?`).run(norm(account)).changes > 0;
  }
  function isSuperAdmin(account) {
    return !!db.prepare('SELECT 1 FROM super_admins WHERE account=?').get(norm(account));
  }
  function isPlatformAdmin(account) {
    return isSuperAdmin(account) || !!db.prepare('SELECT 1 FROM platform_admins WHERE account=?').get(norm(account));
  }

  /* ---------------- 组织（外部 组织中心投影） ---------------- */
  function rowToOrg(r) {
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      status: r.status,
      ownerAccount: r.owner_account,
      joinMode: r.join_mode,
      source: r.source || 'external',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }
  function getOrg(id) {
    return rowToOrg(db.prepare('SELECT * FROM orgs WHERE id=?').get(String(id || '')));
  }
  function findOrgByName(name) {
    return rowToOrg(db.prepare('SELECT * FROM orgs WHERE name=? LIMIT 1').get(String(name || '')));
  }
  function listOrgs() {
    return db.prepare('SELECT * FROM orgs ORDER BY created_at ASC').all().map(rowToOrg);
  }
  function createOrg(input) {
    const b = input || {};
    const name = String(b.name || '').trim().slice(0, 60);
    const owner = norm(b.ownerAccount);
    if (!name) throw new Error('组织名称不能为空');
    if (!owner) throw new Error('组织所有者不能为空');
    const id = String(b.id || uid('org_'));
    const t = now();
    const slug = String(b.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40);
    db.transaction(() => {
      db.prepare(`INSERT INTO orgs(id,name,slug,status,owner_account,join_mode,source,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(id, name, slug, 'active', owner,
        ['open', 'invite', 'approval'].includes(b.joinMode) ? b.joinMode : 'approval',
        b.source === 'platform' ? 'platform' : 'external', t, t);
      db.prepare(`INSERT INTO org_members(org_id,account,role,status,invited_by,joined_at,updated_at)
        VALUES (?,?,?,?,?,?,?)`).run(id, owner, 'org_owner', 'active', owner, t, t);
    })();
    audit({ actor: owner, action: 'org.create', orgId: id, detail: name });
    return getOrg(id);
  }
  function updateOrg(id, patch, actor) {
    const org = getOrg(id);
    if (!org) throw new Error('组织不存在');
    const b = patch || {};
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : org.name;
    if (!name) throw new Error('组织名称不能为空');
    db.prepare(`UPDATE orgs SET name=?,slug=?,status=?,join_mode=?,updated_at=? WHERE id=?`).run(
      name,
      b.slug !== undefined ? String(b.slug).trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40) : org.slug,
      b.status === 'disabled' ? 'disabled' : (b.status === 'active' ? 'active' : org.status),
      ['open', 'invite', 'approval'].includes(b.joinMode) ? b.joinMode : org.joinMode,
      now(), id
    );
    audit({ actor, action: 'org.update', orgId: id, detail: JSON.stringify(b).slice(0, 400) });
    return getOrg(id);
  }
  function transferOrgOwner(orgId, newOwner, actor) {
    const org = getOrg(orgId);
    if (!org) throw new Error('组织不存在');
    const acct = norm(newOwner);
    const m = getOrgMember(orgId, acct);
    if (!m || m.status !== 'active') throw new Error('新所有者必须是组织成员');
    const t = now();
    db.transaction(() => {
      db.prepare(`UPDATE org_members SET role='org_admin', updated_at=? WHERE org_id=? AND account=?`).run(t, orgId, org.ownerAccount);
      db.prepare(`UPDATE org_members SET role='org_owner', updated_at=? WHERE org_id=? AND account=?`).run(t, orgId, acct);
      db.prepare(`UPDATE orgs SET owner_account=?, updated_at=? WHERE id=?`).run(acct, t, orgId);
    })();
    audit({ actor, action: 'org.owner.transfer', orgId, detail: acct });
    return getOrg(orgId);
  }
  function orgsForAccount(account) {
    const rows = db.prepare(`SELECT o.*, m.role AS member_role, m.status AS member_status
      FROM org_members m JOIN orgs o ON o.id=m.org_id
      WHERE m.account=? AND m.status='active' AND o.status='active'
      ORDER BY m.joined_at ASC`).all(norm(account));
    return rows.map((r) => ({ org: rowToOrg(r), role: r.member_role, status: r.member_status }));
  }
  function getOrgMember(orgId, account) {
    const r = db.prepare('SELECT * FROM org_members WHERE org_id=? AND account=?')
      .get(String(orgId || ''), norm(account));
    return r ? { orgId: r.org_id, account: r.account, role: r.role, status: r.status, invitedBy: r.invited_by, joinedAt: r.joined_at, updatedAt: r.updated_at } : null;
  }
  function listOrgMembers(orgId) {
    const rows = db.prepare(`SELECT * FROM org_members WHERE org_id=? ORDER BY
      CASE role WHEN 'org_owner' THEN 0 WHEN 'org_admin' THEN 1 ELSE 2 END, joined_at ASC`).all(String(orgId || ''));
    return rows.map((r) => ({ orgId: r.org_id, account: r.account, role: r.role, status: r.status, invitedBy: r.invited_by, joinedAt: r.joined_at }));
  }
  function addOrgMember(orgId, account, role, actor, status) {
    const org = getOrg(orgId);
    if (!org) throw new Error('组织不存在');
    const acct = norm(account);
    const r = ['org_owner', 'org_admin', 'org_member'].includes(role) ? role : 'org_member';
    if (!acct) throw new Error('账号不能为空');
    if (r === 'org_owner') throw new Error('请通过转移所有者变更');
    const t = now();
    db.prepare(`INSERT INTO org_members(org_id,account,role,status,invited_by,joined_at,updated_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(org_id,account) DO UPDATE SET role=excluded.role,status=excluded.status,updated_at=excluded.updated_at`).run(
      orgId, acct, r, status === 'pending' ? 'pending' : 'active', norm(actor), t, t
    );
    audit({ actor, action: 'org.member.add', orgId, detail: acct + ':' + r + ':' + (status || 'active') });
    return getOrgMember(orgId, acct);
  }
  function setOrgRole(orgId, account, role, actor) {
    const m = getOrgMember(orgId, account);
    if (!m) throw new Error('成员不存在');
    if (m.role === 'org_owner') throw new Error('请先转移组织所有者');
    return addOrgMember(orgId, account, role, actor, m.status);
  }
  function removeOrgMember(orgId, account, actor) {
    const org = getOrg(orgId);
    if (!org) throw new Error('组织不存在');
    if (norm(account) === org.ownerAccount) throw new Error('不能移除组织所有者');
    const changes = db.prepare(`UPDATE org_members SET status='removed', updated_at=? WHERE org_id=? AND account=?`)
      .run(now(), orgId, norm(account)).changes;
    if (changes) audit({ actor, action: 'org.member.remove', orgId, detail: norm(account) });
    return changes > 0;
  }
  /* 以下仅供 外部 组织中心同步使用；平台 API 不暴露这些写操作。 */
  function upsertOrgExternal(input) {
    const b = input || {};
    const id = String(b.id || '').trim();
    const name = String(b.name || '').trim().slice(0, 60);
    const owner = norm(b.ownerAccount);
    if (!id || !name) throw new Error('组织 id/name 不能为空');
    const t = now();
    const slug = String(b.slug || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40);
    const status = b.status === 'disabled' ? 'disabled' : 'active';
    const joinMode = ['open', 'invite', 'approval'].includes(b.joinMode) ? b.joinMode : 'approval';
    const existing = getOrg(id);
    if (existing) {
      db.prepare(`UPDATE orgs SET name=?,slug=?,status=?,owner_account=?,join_mode=?,source='external',updated_at=? WHERE id=?`)
        .run(name, slug, status, owner || existing.ownerAccount, joinMode, t, id);
    } else {
      db.prepare(`INSERT INTO orgs(id,name,slug,status,owner_account,join_mode,source,created_at,updated_at)
        VALUES (?,?,?,?,?,?,'external',?,?)`).run(id, name, slug, status, owner, joinMode, t, t);
    }
    return getOrg(id);
  }
  function upsertOrgMemberExternal(orgId, account, role, status) {
    const id = String(orgId || '').trim();
    const acct = norm(account);
    if (!id || !acct) return null;
    const r = ['org_owner', 'org_admin', 'org_member'].includes(role) ? role : 'org_member';
    const st = ['active', 'pending', 'removed', 'rejected'].includes(status) ? status : 'removed';
    const t = now();
    db.prepare(`INSERT INTO org_members(org_id,account,role,status,invited_by,joined_at,updated_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(org_id,account) DO UPDATE SET role=excluded.role,status=excluded.status,updated_at=excluded.updated_at
      WHERE org_members.role<>excluded.role OR org_members.status<>excluded.status`)
      .run(id, acct, r, st, 'external-sync', t, t);
    return getOrgMember(id, acct);
  }
  function pruneOrgMembers(orgId, keepAccounts) {
    const keep = Array.from(new Set((keepAccounts || []).map(norm).filter(Boolean)));
    if (!keep.length) {
      return db.prepare(`UPDATE org_members SET status='removed',updated_at=? WHERE org_id=? AND status='active'`)
        .run(now(), String(orgId)).changes;
    }
    const ph = keep.map(() => '?').join(',');
    return db.prepare(`UPDATE org_members SET status='removed',updated_at=? WHERE org_id=? AND status='active' AND account NOT IN (${ph})`)
      .run(now(), String(orgId), ...keep).changes;
  }
  function disableOrgsNotIn(orgIds) {
    const keep = Array.from(new Set((orgIds || []).map(String)));
    if (!keep.length) return 0;
    const ph = keep.map(() => '?').join(',');
    return db.prepare(`UPDATE orgs SET status='disabled',updated_at=? WHERE source='external' AND status='active' AND id NOT IN (${ph})`)
      .run(now(), ...keep).changes;
  }
  function setMeta(key, value) {
    db.prepare(`INSERT INTO meta(key,value) VALUES(?,?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(String(key), String(value));
  }
  function getMeta(key) {
    const r = db.prepare('SELECT value FROM meta WHERE key=?').get(String(key));
    return r ? r.value : '';
  }
  function canManageOrg(actor, orgId) {
    const a = actor || {};
    if (isSuperAdmin(a.account) || isPlatformAdmin(a.account)) return true;
    const m = getOrgMember(orgId, a.account);
    return !!(m && m.status === 'active' && (m.role === 'org_owner' || m.role === 'org_admin'));
  }

  /* ---------------- 项目 ---------------- */
  function rowToProject(r) {
    if (!r) return null;
    return {
      id: r.id,
      orgId: r.org_id,
      libraryAccount: r.library_account,
      name: r.name,
      code: r.code,
      description: r.description,
      ownerAccount: r.owner_account,
      isDefault: !!r.is_default,
      status: r.status,
      downloadPolicy: r.download_policy,
      sharePolicy: r.share_policy,
      defaultMemberRole: r.default_member_role,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  function getProject(id) {
    return rowToProject(db.prepare('SELECT * FROM projects WHERE id=?').get(String(id || '')));
  }

  function listProjects(orgId, opts) {
    const o = opts || {};
    let rows;
    if (o.account) {
      rows = db.prepare(`SELECT p.* FROM projects p
        LEFT JOIN project_members m ON m.project_id=p.id AND m.account=?
        WHERE p.org_id=? AND p.status='active' AND (m.account IS NOT NULL OR p.owner_account=?)
        ORDER BY p.is_default DESC, p.created_at ASC`).all(norm(o.account), String(orgId || ''), norm(o.account));
    } else {
      rows = db.prepare(`SELECT * FROM projects WHERE org_id=? AND status='active'
        ORDER BY is_default DESC, created_at ASC`).all(String(orgId || ''));
    }
    return rows.map(rowToProject);
  }

  function getDefaultProject(orgId) {
    return rowToProject(db.prepare("SELECT * FROM projects WHERE org_id=? AND is_default=1 AND status='active' LIMIT 1").get(String(orgId || '')));
  }

  function createProject(input) {
    const b = input || {};
    const orgId = String(b.orgId || '').trim();
    const name = String(b.name || '').trim();
    const owner = norm(b.ownerAccount);
    const library = String(b.libraryAccount || '').trim();
    if (!orgId || !name || !owner || !library) throw new Error('orgId/name/ownerAccount/libraryAccount 不能为空');
    const isDefault = !!b.isDefault;
    const defaultMemberRole = memberDefault(b.defaultMemberRole, 'viewer');
    return db.transaction(() => {
      if (isDefault) {
        db.prepare('UPDATE projects SET is_default=0, updated_at=? WHERE org_id=? AND is_default=1').run(now(), orgId);
      }
      const id = String(b.id || uid('proj_'));
      const t = now();
      db.prepare(`INSERT INTO projects(id,org_id,library_account,name,code,description,owner_account,is_default,status,
        download_policy,share_policy,default_member_role,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id, orgId, library, name,
        String(b.code || '').slice(0, 40),
        String(b.description || '').slice(0, 500),
        owner, isDefault ? 1 : 0,
        b.status === 'archived' ? 'archived' : 'active',
        ['members', 'engineers', 'none'].includes(b.downloadPolicy) ? b.downloadPolicy : 'members',
        ['approval', 'open', 'closed'].includes(b.sharePolicy) ? b.sharePolicy : 'approval',
        defaultMemberRole, t, t
      );
      db.prepare(`INSERT INTO project_members(project_id,account,role,added_by,added_at) VALUES(?,?,?,?,?)
        ON CONFLICT(project_id,account) DO UPDATE SET role='owner'`).run(id, owner, 'owner', owner, t);
      audit({ actor: owner, action: 'project.create', orgId, projectId: id, detail: name });
      return getProject(id);
    })();
  }

  function ensureDefaultProject(input) {
    const b = input || {};
    const orgId = String(b.orgId || '').trim();
    const existing = rowToProject(db.prepare('SELECT * FROM projects WHERE org_id=? AND is_default=1').get(orgId));
    if (existing) return existing;
    return createProject(Object.assign({}, b, { isDefault: true }));
  }

  function memberDefault(role, fallback) {
    if (role === undefined) return fallback;
    if (role !== 'viewer' && role !== 'engineer') throw new Error('默认成员角色无效');
    return role;
  }

  function updateProject(id, patch, actor) {
    const p = getProject(id);
    if (!p) throw new Error('项目不存在');
    const b = patch || {};
    const name = b.name !== undefined ? String(b.name).trim().slice(0, 80) : p.name;
    if (!name) throw new Error('项目名称不能为空');
    const owner = b.ownerAccount !== undefined ? norm(b.ownerAccount) : p.ownerAccount;
    if (!owner) throw new Error('负责人账号不能为空');
    const defaultMemberRole = memberDefault(b.defaultMemberRole, p.defaultMemberRole);
    const t = now();
    db.transaction(() => {
      db.prepare(`UPDATE projects SET name=?,code=?,description=?,owner_account=?,status=?,download_policy=?,share_policy=?,default_member_role=?,updated_at=?
        WHERE id=?`).run(
        name,
        b.code !== undefined ? String(b.code).slice(0, 40) : p.code,
        b.description !== undefined ? String(b.description).slice(0, 500) : p.description,
        owner,
        b.status === 'archived' ? 'archived' : (b.status === 'active' ? 'active' : p.status),
        ['members', 'engineers', 'none'].includes(b.downloadPolicy) ? b.downloadPolicy : p.downloadPolicy,
        ['approval', 'open', 'closed'].includes(b.sharePolicy) ? b.sharePolicy : p.sharePolicy,
        defaultMemberRole, t, id
      );
      if (owner !== p.ownerAccount) {
        db.prepare(`INSERT INTO project_members(project_id,account,role,added_by,added_at) VALUES(?,?,?,?,?)
          ON CONFLICT(project_id,account) DO UPDATE SET role='owner'`).run(id, owner, 'owner', norm(actor), t);
        db.prepare(`UPDATE project_members SET role='engineer' WHERE project_id=? AND account=? AND role='owner'`)
          .run(id, p.ownerAccount);
      }
    })();
    audit({ actor, action: 'project.update', orgId: p.orgId, projectId: id, detail: JSON.stringify(b).slice(0, 500) });
    return getProject(id);
  }

  function archiveProject(id, actor) {
    const p = getProject(id);
    if (!p) return false;
    db.prepare(`UPDATE projects SET status='archived', updated_at=? WHERE id=?`).run(now(), id);
    audit({ actor, action: 'project.archive', orgId: p.orgId, projectId: id });
    return true;
  }

  /* ---------------- 项目成员 ---------------- */
  function listMembers(projectId) {
    const rows = db.prepare(`SELECT m.*, p.org_id FROM project_members m JOIN projects p ON p.id=m.project_id
      WHERE m.project_id=? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'engineer' THEN 1 ELSE 2 END, m.added_at ASC`)
      .all(String(projectId || ''));
    return rows.map((r) => ({
      projectId: r.project_id,
      account: r.account,
      role: r.role,
      addedBy: r.added_by,
      addedAt: r.added_at,
    }));
  }

  function getMember(projectId, account) {
    const r = db.prepare('SELECT * FROM project_members WHERE project_id=? AND account=?')
      .get(String(projectId || ''), norm(account));
    return r ? { projectId: r.project_id, account: r.account, role: r.role, addedBy: r.added_by, addedAt: r.added_at } : null;
  }

  function addMember(projectId, account, role, actor) {
    const p = getProject(projectId);
    if (!p) throw new Error('项目不存在');
    const acct = norm(account);
    const r = String(role || '').trim();
    if (!acct) throw new Error('账号不能为空');
    if (!ROLES.includes(r)) throw new Error('角色无效');
    if (r === 'owner') throw new Error('请通过转移负责人变更 owner');
    if (acct === p.ownerAccount) throw new Error('请先转移项目负责人');
    db.transaction(() => {
      db.prepare(`INSERT INTO project_members(project_id,account,role,added_by,added_at) VALUES(?,?,?,?,?)
        ON CONFLICT(project_id,account) DO UPDATE SET role=excluded.role,added_by=excluded.added_by`)
        .run(projectId, acct, r, norm(actor), now());
      db.prepare('DELETE FROM project_member_exclusions WHERE project_id=? AND account=?').run(projectId, acct);
      audit({ actor, action: 'member.add', orgId: p.orgId, projectId, detail: acct + ':' + r });
    })();
    return getMember(projectId, acct);
  }

  function addMemberIfAbsent(project, account, actor) {
    const acct = norm(account);
    if (!acct || project.status !== 'active' || acct === project.ownerAccount) return false;
    const result = db.prepare(`INSERT INTO project_members(project_id,account,role,added_by,added_at)
      SELECT ?,?,?,?,? WHERE NOT EXISTS (
        SELECT 1 FROM project_member_exclusions WHERE project_id=? AND account=?
      ) ON CONFLICT(project_id,account) DO NOTHING`)
      .run(project.id, acct, project.defaultMemberRole, norm(actor), now(), project.id, acct);
    return result.changes > 0;
  }

  function removeMember(projectId, account, actor) {
    const p = getProject(projectId);
    if (!p) throw new Error('项目不存在');
    if (norm(account) === p.ownerAccount) throw new Error('不能移除项目负责人，请先转移负责人');
    const acct = norm(account);
    return db.transaction(() => {
      const changes = db.prepare('DELETE FROM project_members WHERE project_id=? AND account=?').run(projectId, acct).changes;
      if (changes) {
        db.prepare('INSERT OR IGNORE INTO project_member_exclusions(project_id,account) VALUES(?,?)').run(projectId, acct);
        db.prepare(`UPDATE perm_applications SET status='rejected',decided_by=?,decided_at=?
          WHERE project_id=? AND account=? AND status='pending'`).run(norm(actor), now(), projectId, acct);
        audit({ actor, action: 'member.remove', orgId: p.orgId, projectId, detail: acct });
      }
      return changes > 0;
    })();
  }

  function setMemberRole(projectId, account, role, actor) {
    return addMember(projectId, account, role, actor);
  }

  /* ---------------- 编辑权限申请 ---------------- */
  const applicationRow = (r) => r && ({
    id: r.id, orgId: r.org_id, projectId: r.project_id, account: r.account,
    note: r.note, status: r.status, decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
  });
  function pendingApplication(projectId, account) {
    return applicationRow(db.prepare(`SELECT * FROM perm_applications
      WHERE project_id=? AND account=? AND status='pending'`).get(projectId, norm(account)));
  }
  function listApplications(projectId, status) {
    return db.prepare(`SELECT a.* FROM perm_applications a
      WHERE a.project_id=? AND a.status=? ORDER BY a.created_at DESC`).all(projectId, status).map(applicationRow);
  }
  function getApplication(id) {
    return applicationRow(db.prepare('SELECT * FROM perm_applications WHERE id=?').get(id));
  }
  function applyForEdit(projectId, actor, note) {
    return db.transaction(() => {
      const p = getProject(projectId);
      const account = norm(actor.account);
      if (!p || p.status !== 'active' || actor.orgId !== p.orgId
          || getOrgMember(p.orgId, account)?.status !== 'active' || getMember(projectId, account)?.role !== 'viewer'
          || can(actor, 'edit', { projectId }).ok) throw new Error('只有在职项目观察员可以申请编辑权限');
      const existing = pendingApplication(projectId, account);
      if (existing) return existing;
      const id = uid('pa_');
      db.prepare(`INSERT INTO perm_applications(id,org_id,project_id,account,note,created_at) VALUES(?,?,?,?,?,?)`)
        .run(id, p.orgId, projectId, account, String(note || '').trim().slice(0, 300), now());
      audit({ actor: account, action: 'application.submit', orgId: p.orgId, projectId, detail: id });
      return getApplication(id);
    }).immediate();
  }
  function decideApplication(id, actor, action) {
    return db.transaction(() => {
      const item = getApplication(id);
      if (!item || item.status !== 'pending') throw new Error('申请不存在或已处理');
      const { projectId, orgId, account } = item;
      const p = getProject(projectId);
      if (!p || p.status !== 'active' || actor.orgId !== orgId || !can(actor, 'manage_members', { projectId }).ok) {
        throw new Error('无权审批该项目');
      }
      if (action !== 'approve' && action !== 'reject') throw new Error('审批动作无效');
      if (action === 'approve') {
        const member = getMember(projectId, account);
        if (getOrgMember(orgId, account)?.status !== 'active' || !member) throw new Error('申请人已离开组织或项目');
        if (member.role === 'viewer') addMember(projectId, account, 'engineer', actor.account);
      }
      db.prepare(`UPDATE perm_applications SET status=?,decided_by=?,decided_at=? WHERE id=?`)
        .run(action === 'approve' ? 'approved' : 'rejected', norm(actor.account), now(), id);
      audit({ actor: actor.account, action: 'application.' + action, orgId, projectId, detail: id });
      return getApplication(id);
    }).immediate();
  }

  /* ---------------- 资源归属 ---------------- */
  function mapCategory(projectId, categoryId, actor) {
    const p = getProject(projectId);
    if (!p) throw new Error('项目不存在');
    db.prepare(`INSERT INTO project_categories(project_id,category_id) VALUES(?,?)
      ON CONFLICT(project_id,category_id) DO NOTHING`).run(projectId, String(categoryId || ''));
    audit({ actor, action: 'project.category.map', orgId: p.orgId, projectId, detail: String(categoryId) });
    return true;
  }
  function unmapCategory(projectId, categoryId, actor) {
    const p = getProject(projectId);
    const changes = db.prepare('DELETE FROM project_categories WHERE project_id=? AND category_id=?')
      .run(projectId, String(categoryId || '')).changes;
    if (p && changes) audit({ actor, action: 'project.category.unmap', orgId: p.orgId, projectId, detail: String(categoryId) });
    return changes > 0;
  }
  function listProjectCategories(projectId) {
    return db.prepare('SELECT category_id FROM project_categories WHERE project_id=?').all(String(projectId || ''))
      .map((r) => r.category_id);
  }

  function listProjectResources(projectId) {
    return db.prepare('SELECT * FROM project_resources WHERE project_id=? ORDER BY created_at DESC')
      .all(String(projectId || '')).map((r) => ({
        projectId: r.project_id, resourceType: r.resource_type, resourceId: r.resource_id,
        ownerAccount: r.owner_account, createdAt: r.created_at,
      }));
  }

  function mapResource(projectId, resourceType, resourceId, ownerAccount, actor) {
    const p = getProject(projectId);
    if (!p) throw new Error('项目不存在');
    db.prepare(`INSERT INTO project_resources(project_id,resource_type,resource_id,owner_account,created_at)
      VALUES(?,?,?,?,?) ON CONFLICT(resource_type,resource_id) DO UPDATE SET project_id=excluded.project_id,
      owner_account=excluded.owner_account`).run(projectId, String(resourceType || ''), String(resourceId || ''), norm(ownerAccount), now());
    audit({ actor, action: 'project.resource.map', orgId: p.orgId, projectId, resourceType, resourceId });
    return true;
  }
  function unmapResource(resourceType, resourceId, actor) {
    const r = db.prepare('SELECT * FROM project_resources WHERE resource_type=? AND resource_id=?')
      .get(String(resourceType || ''), String(resourceId || ''));
    const changes = db.prepare('DELETE FROM project_resources WHERE resource_type=? AND resource_id=?')
      .run(String(resourceType || ''), String(resourceId || '')).changes;
    if (r && changes) audit({ actor, action: 'project.resource.unmap', resourceType, resourceId });
    return changes > 0;
  }

  /**
   * 找到资源所属项目。
   * @param {object} input {orgId, resourceType, resourceId, categoryIds:[...]} categoryIds 从最具体到根。
   */
  function resolveProject(input) {
    const b = input || {};
    const orgId = String(b.orgId || '');
    const resourceType = String(b.resourceType || '');
    const resourceId = String(b.resourceId || '');
    if (resourceType && resourceId) {
      const r = db.prepare(`SELECT p.* FROM project_resources m JOIN projects p ON p.id=m.project_id
        WHERE m.resource_type=? AND m.resource_id=? AND p.status='active' LIMIT 1`)
        .get(resourceType, resourceId);
      if (r) return rowToProject(r);
    }
    const cats = Array.isArray(b.categoryIds) ? b.categoryIds.map(String) : [];
    for (const cid of cats) {
      const r = db.prepare(`SELECT p.* FROM project_categories pc JOIN projects p ON p.id=pc.project_id
        WHERE pc.category_id=? AND p.status='active' AND p.org_id=? ORDER BY p.created_at ASC LIMIT 1`).get(cid, orgId);
      if (r) return rowToProject(r);
    }
    if (b.fallbackDefault !== false) return getDefaultProject(orgId);
    return null;
  }

  /* ---------------- 判定 ---------------- */
  function roleOf(projectId, actor) {
    const m = getMember(projectId, actor && actor.account);
    if (m) return m.role;
    if (actor && actor.orgRole === 'org_owner') return 'org_owner';
    if (actor && actor.orgRole === 'org_admin') return 'org_admin';
    return null;
  }

  /**
   * 判定入口。
   * actor: {account, orgId, orgRole, ip}
   * resource: {type,id,projectId,orgId,ownerAccount}
   * 返回 {ok, role, reason}
   */
  function can(actor, action, resource) {
    const a = actor || {};
    const r = resource || {};
    const acct = norm(a.account);
    if (!acct) return { ok: false, role: null, reason: '未登录' };
    if (!ACTIONS.includes(action)) return { ok: false, role: null, reason: '未知动作' };
    if (isSuperAdmin(acct)) return { ok: true, role: 'super_admin', reason: 'super' };

    const projectId = String(r.projectId || '');
    const project = projectId ? getProject(projectId) : null;
    /* 组织边界：非平台管理员不能跨组织操作项目（组织管理员也不行）。 */
    if (project && a.orgId && String(project.orgId) !== String(a.orgId) && !isPlatformAdmin(acct)) {
      return { ok: false, role: null, reason: '项目不属于当前组织' };
    }
    if (project && (!a.orgId || (project.status !== 'active' && action !== 'manage_project')) && !isPlatformAdmin(acct)) {
      return { ok: false, role: null, reason: '需要加入有效组织和项目' };
    }
    const role = project && project.orgId === a.orgId ? roleOf(project.id, a) : null;

    if (action === 'view') {
      if (isPlatformAdmin(acct)) return { ok: true, role: 'platform_admin', reason: 'platform admin' };
      if (project && a.orgId && project.orgId === a.orgId) return { ok: true, role: role || 'org_member', reason: 'org member' };
      if (r.orgId && a.orgId && r.orgId === a.orgId) return { ok: true, role: role || 'org_member', reason: 'org member' };
      if (!project && r.ownerAccount && norm(r.ownerAccount) === acct) return { ok: true, role: 'owner', reason: 'owner' };
      return { ok: false, role, reason: '不在组织/项目内' };
    }

    if (action === 'manage_project') {
      if (isPlatformAdmin(acct)) return { ok: true, role: 'platform_admin', reason: 'platform admin' };
      if (a.orgRole === 'org_owner' || a.orgRole === 'org_admin') return { ok: true, role: a.orgRole, reason: 'org admin' };
      if (role === 'owner') return { ok: true, role, reason: 'project owner' };
      return { ok: false, role, reason: '需要项目负责人或组织管理员' };
    }

    if (!project) {
      if (r.ownerAccount && norm(r.ownerAccount) === acct) {
        if (['edit', 'delete', 'share'].includes(action)) return { ok: true, role: 'owner', reason: 'resource owner' };
        if (action === 'download') return { ok: true, role: 'owner', reason: 'resource owner' };
      }
      return { ok: false, role, reason: '资源未归属项目' };
    }

    if (!role) {
      if (isPlatformAdmin(acct) && ['share'].includes(action)) return { ok: true, role: 'platform_admin', reason: 'platform admin' };
      return { ok: false, role: null, reason: '不是项目成员' };
    }

    const rank = ROLE_RANK[role] || 0;
    switch (action) {
      case 'download': {
        if (rank >= ROLE_RANK.engineer) return { ok: true, role, reason: 'engineer+' };
        if (role === 'viewer') {
          if (project.downloadPolicy === 'members') return { ok: true, role, reason: 'members download' };
          return { ok: false, role, reason: '项目仅允许工程师下载' };
        }
        return { ok: false, role, reason: '无下载权限' };
      }
      case 'edit':
        return rank >= ROLE_RANK.engineer
          ? { ok: true, role, reason: 'engineer+' }
          : { ok: false, role, reason: '需要项目工程师' };
      case 'delete':
        return role === 'owner'
          ? { ok: true, role, reason: 'owner' }
          : { ok: false, role, reason: '需要项目负责人' };
      case 'share':
        if (role === 'owner') return { ok: true, role, reason: 'owner' };
        if (isPlatformAdmin(acct) || a.orgRole === 'org_owner' || a.orgRole === 'org_admin') {
          return { ok: true, role: role || 'org_admin', reason: 'org admin override' };
        }
        return { ok: false, role, reason: '需要项目负责人' };
      case 'manage_members':
        if (role === 'owner') return { ok: true, role, reason: 'owner' };
        if (isPlatformAdmin(acct) || a.orgRole === 'org_owner' || a.orgRole === 'org_admin') {
          return { ok: true, role: role || 'org_admin', reason: 'org admin override' };
        }
        return { ok: false, role, reason: '需要项目负责人' };
      default:
        return { ok: false, role, reason: '未知动作' };
    }
  }

  /* ---------------- 共享授权（指定人） ---------------- */
  function grantActive(g, at) {
    if (!g || g.status !== 'approved') return false;
    const t = at || now();
    return !(Number(g.expires_at) > 0 && Number(g.expires_at) <= t);
  }
  function grantRow(g) {
    if (!g) return null;
    const expired = Number(g.expires_at) > 0 && Number(g.expires_at) <= now();
    return {
      id: g.id,
      orgId: g.org_id,
      projectId: g.project_id,
      resourceType: g.resource_type,
      resourceId: g.resource_id,
      resourceName: g.resource_name,
      granteeAccount: g.grantee_account,
      granteeName: g.grantee_name,
      level: g.level,
      status: expired && g.status === 'approved' ? 'expired' : g.status,
      rawStatus: g.status,
      note: g.note,
      createdBy: g.created_by,
      approvedBy: g.approved_by,
      approvedAt: g.approved_at,
      expiresAt: g.expires_at,
      createdAt: g.created_at,
      updatedAt: g.updated_at,
      expired,
    };
  }

  function createGrant(input) {
    const b = input || {};
    const orgId = String(b.orgId || '');
    const resourceType = String(b.resourceType || '');
    const resourceId = String(b.resourceId || '');
    const grantee = norm(b.granteeAccount);
    const level = GRANT_LEVELS.includes(b.level) ? b.level : 'view';
    const createdBy = norm(b.createdBy);
    if (!orgId || !resourceType || !resourceId || !grantee || !createdBy) throw new Error('共享参数不完整');
    const projectId = String(b.projectId || '');
    let status = 'pending';
    if (b.autoApprove) status = 'approved';
    const id = uid('pg_');
    const t = now();
    db.prepare(`INSERT INTO grants(id,org_id,project_id,resource_type,resource_id,resource_name,grantee_account,
      grantee_name,level,status,note,created_by,approved_by,approved_at,expires_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, orgId, projectId, resourceType, resourceId,
      String(b.resourceName || '').slice(0, 200),
      grantee, String(b.granteeName || '').slice(0, 80),
      level, status, String(b.note || '').slice(0, 300), createdBy,
      status === 'approved' ? createdBy : '',
      status === 'approved' ? t : 0,
      Number(b.expiresAt) > 0 ? Number(b.expiresAt) : 0,
      t, t
    );
    audit({ actor: createdBy, action: 'grant.create', orgId, projectId, resourceType, resourceId, detail: grantee + ':' + level });
    return grantRow(db.prepare('SELECT * FROM grants WHERE id=?').get(id));
  }

  function listGrants(filter) {
    const f = filter || {};
    const where = [];
    const params = [];
    if (f.orgId) { where.push('org_id=?'); params.push(String(f.orgId)); }
    if (f.projectId) { where.push('project_id=?'); params.push(String(f.projectId)); }
    if (f.granteeAccount) { where.push('grantee_account=?'); params.push(norm(f.granteeAccount)); }
    if (f.status) { where.push('status=?'); params.push(String(f.status)); }
    if (f.resourceType) { where.push('resource_type=?'); params.push(String(f.resourceType)); }
    if (f.resourceId) { where.push('resource_id=?'); params.push(String(f.resourceId)); }
    const rows = db.prepare('SELECT * FROM grants' + (where.length ? ' WHERE ' + where.join(' AND ') : '')
      + ' ORDER BY created_at DESC').all(...params);
    return rows.map(grantRow);
  }

  function getGrant(id) {
    return grantRow(db.prepare('SELECT * FROM grants WHERE id=?').get(String(id || '')));
  }

  function decideGrant(id, actor, action, level) {
    const g = db.prepare('SELECT * FROM grants WHERE id=?').get(String(id || ''));
    if (!g) throw new Error('共享不存在');
    if (g.status !== 'pending') throw new Error('该共享已处理');
    const a = actor || {};
    const acct = norm(a.account);
    if (!acct) throw new Error('未登录');
    let allowed = isSuperAdmin(acct);
    if (!allowed) {
      const p = g.project_id ? getProject(g.project_id) : null;
      if (p) {
        const role = roleOf(p.id, a);
        allowed = role === 'owner' || (a.orgRole === 'org_owner' || a.orgRole === 'org_admin');
      } else {
        allowed = a.orgRole === 'org_owner' || a.orgRole === 'org_admin';
      }
    }
    if (!allowed) throw new Error('无权审批该共享');
    const t = now();
    const status = action === 'approve' ? 'approved' : 'rejected';
    let nextLevel = g.level;
    if (status === 'approved' && level !== undefined) {
      if (!GRANT_LEVELS.includes(level)) throw new Error('共享等级无效');
      if (GRANT_LEVELS.indexOf(level) > GRANT_LEVELS.indexOf(g.level)) throw new Error('审批时只能维持或降级共享等级');
      nextLevel = level;
    }
    db.prepare(`UPDATE grants SET status=?,level=?,approved_by=?,approved_at=?,updated_at=? WHERE id=?`)
      .run(status, nextLevel, acct, status === 'approved' ? t : 0, t, g.id);
    audit({ actor: acct, action: 'grant.' + action, orgId: g.org_id, projectId: g.project_id, resourceType: g.resource_type, resourceId: g.resource_id, detail: g.grantee_account });
    return getGrant(g.id);
  }

  function revokeGrant(id, actor) {
    const g = db.prepare('SELECT * FROM grants WHERE id=?').get(String(id || ''));
    if (!g) return false;
    const a = actor || {};
    let allowed = isSuperAdmin(a.account);
    if (!allowed) {
      const p = g.project_id ? getProject(g.project_id) : null;
      if (p) allowed = roleOf(p.id, a) === 'owner' || a.orgRole === 'org_owner' || a.orgRole === 'org_admin';
      else allowed = a.orgRole === 'org_owner' || a.orgRole === 'org_admin' || g.created_by === norm(a.account);
    }
    if (!allowed) throw new Error('无权撤销该共享');
    db.prepare(`UPDATE grants SET status='revoked', updated_at=? WHERE id=?`).run(now(), g.id);
    audit({ actor: a.account, action: 'grant.revoke', orgId: g.org_id, projectId: g.project_id, resourceType: g.resource_type, resourceId: g.resource_id, detail: g.grantee_account });
    return true;
  }

  /** 查某个账号对某资源是否有一条有效授权；返回最高等级。 */
  function findGrant(account, resourceType, resourceId, at) {
    const rows = db.prepare(`SELECT * FROM grants WHERE grantee_account=? AND resource_type=? AND resource_id=?
      AND status='approved' ORDER BY CASE level WHEN 'download' THEN 1 ELSE 0 END DESC, id DESC`)
      .all(norm(account), String(resourceType || ''), String(resourceId || ''));
    for (const g of rows) {
      if (grantActive(g, at)) return grantRow(g);
    }
    return null;
  }

  function canAccessGrant(account, resourceType, resourceId, action, at) {
    const g = findGrant(account, resourceType, resourceId, at);
    if (!g) return { ok: false, grant: null, reason: '无共享授权' };
    if (action === 'view') return { ok: true, grant: g, reason: 'grant view' };
    if (action === 'download') {
      return g.level === 'download'
        ? { ok: true, grant: g, reason: 'grant download' }
        : { ok: false, grant: g, reason: '仅允许查看' };
    }
    return { ok: false, grant: g, reason: '共享授权不允许该操作' };
  }

  /* ---------------- 统计/列表 ---------------- */
  function stats(orgId) {
    const p = db.prepare(`SELECT COUNT(*) n FROM projects WHERE org_id=? AND status='active'`).get(String(orgId || '')).n;
    const m = db.prepare(`SELECT COUNT(*) n FROM project_members m JOIN projects p ON p.id=m.project_id WHERE p.org_id=?`).get(String(orgId || '')).n;
    const g = db.prepare(`SELECT COUNT(*) n FROM grants WHERE org_id=? AND status='approved'`).get(String(orgId || '')).n;
    const pending = db.prepare(`SELECT COUNT(*) n FROM grants WHERE org_id=? AND status='pending'`).get(String(orgId || '')).n;
    return { projects: p, members: m, activeGrants: g, pendingGrants: pending };
  }

  function auditList(filter) {
    const f = filter || {};
    const where = [];
    const params = [];
    if (f.orgId) { where.push('org_id=?'); params.push(String(f.orgId)); }
    if (f.projectId) { where.push('project_id=?'); params.push(String(f.projectId)); }
    if (f.actor) { where.push('pb_account_key(actor)=?'); params.push(norm(f.actor)); }
    const limit = Math.min(500, Math.max(1, Number(f.limit) || 100));
    const rows = db.prepare('SELECT * FROM perm_audit' + (where.length ? ' WHERE ' + where.join(' AND ') : '')
      + ' ORDER BY id DESC LIMIT ?').all(...params, limit);
    return rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, orgId: r.org_id, projectId: r.project_id, resourceType: r.resource_type, resourceId: r.resource_id, detail: r.detail, ip: r.ip }));
  }

  function close() { try { db.close(); } catch { /* ignore */ } }

  return {
    db,
    audit,
    setOrgLibrary, getOrgLibrary, listOrgLibraries,
    addAdmin, removeAdmin, isSuperAdmin, isPlatformAdmin,
    createOrg, getOrg, findOrgByName, listOrgs, updateOrg, transferOrgOwner,
    orgsForAccount, getOrgMember, listOrgMembers, addOrgMember, setOrgRole, removeOrgMember, canManageOrg,
    upsertOrgExternal, upsertOrgMemberExternal, pruneOrgMembers, disableOrgsNotIn, setMeta, getMeta,
    createProject, ensureDefaultProject, getProject, listProjects, getDefaultProject, updateProject, archiveProject,
    listMembers, getMember, addMember, addMemberIfAbsent, removeMember, setMemberRole,
    pendingApplication, getApplication, listApplications, applyForEdit, decideApplication,
    mapCategory, unmapCategory, listProjectCategories,
    mapResource, unmapResource, resolveProject, listProjectResources,
    roleOf, can,
    createGrant, listGrants, getGrant, decideGrant, revokeGrant, findGrant, canAccessGrant,
    stats, auditList, close,
  };
}

module.exports = {
  createPermissionStore,
  norm,
  ROLES,
  ROLE_RANK,
  ACTIONS,
  GRANT_LEVELS,
  GRANT_STATUS,
};
