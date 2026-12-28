'use strict';

function norm(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

const VERSION_KEY = 'account_norm_version';
const KEYED = [
  ['org_members', 'org_id', 'joined_at', ['role', 'status']],
  ['project_members', 'project_id', 'added_at', ['role']],
  ['platform_admins', null, 'added_at', []],
  ['super_admins', null, 'added_at', []],
];
const VALUES = [
  ['orgs', 'owner_account'], ['org_members', 'invited_by'],
  ['projects', 'owner_account'], ['project_members', 'added_by'],
  ['project_resources', 'owner_account'],
  ['grants', 'grantee_account'], ['grants', 'created_by'], ['grants', 'approved_by'],
];

function normalizeAccounts(db, apply = false, checkVersion = true) {
  const changes = [];
  const conflicts = [];
  const version = Number(db.prepare('SELECT value FROM meta WHERE key=?').get(VERSION_KEY)?.value || 0);
  if (checkVersion && version === 1) {
    return { version: 1, changes, conflicts };
  }
  for (const [table, scope, age, permissions] of KEYED) {
    const rows = db.prepare('SELECT rowid AS id, * FROM ' + table + ' ORDER BY ' + age + ', rowid').all();
    const groups = new Map();
    for (const row of rows) {
      const key = JSON.stringify([scope && row[scope], norm(row.account)]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const group of groups.values()) {
      const [first, ...duplicates] = group;
      const next = norm(first.account);
      const records = group.map((row) => ({ account: row.account, ...Object.fromEntries(permissions.map((key) => [key, row[key]])) }));
      const detail = { table, scope: scope && first[scope], from: records, to: next };
      if (!next || duplicates.some((row) => permissions.some((key) => row[key] !== first[key]))) {
        conflicts.push(detail);
        continue;
      }
      if (!duplicates.length && next === first.account) continue;
      changes.push(detail);
      if (!apply) continue;
      for (const row of duplicates) db.prepare('DELETE FROM ' + table + ' WHERE rowid=?').run(row.id);
      db.prepare('UPDATE ' + table + ' SET account=? WHERE rowid=?').run(next, first.id);
    }
  }
  for (const [table, column] of VALUES) {
    const rows = db.prepare('SELECT rowid AS id, ' + column + ' AS account FROM ' + table).all();
    for (const row of rows) {
      const next = norm(row.account);
      if (next === row.account) continue;
      changes.push({ table, column, rowId: row.id, from: row.account, to: next });
      if (apply) db.prepare('UPDATE ' + table + ' SET ' + column + '=? WHERE rowid=?').run(next, row.id);
    }
  }
  if (apply) {
    if (conflicts.length) throw new Error('账号角色或状态冲突，迁移已取消');
    db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)').run(VERSION_KEY, '1');
  }
  return { version: apply ? 1 : version, changes, conflicts };
}

module.exports = { norm, normalizeAccounts };
