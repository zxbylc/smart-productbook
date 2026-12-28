'use strict';

/**
 * 账号键比较（共享/工作区等 JSON 存储用）。
 *
 * 背景：账号来源分两处——登录账号（users.json，保留注册时的原始拼写，如 Example）
 * 与组织/权限投影（统一小写，如 example）。SQLite 权限库已在写入与查询两侧归一化，
 * 但 shared.json / workspace.json 仍保存原始字符串，若直接 `===` 比较，大小写不同
 * 的同一账号会互相看不到共享、拿不到自己的文件。
 *
 * 约定：只做比较，不改写已存数据（展示仍用原始拼写）；新写入的 targetAccount 会
 * 通过 accountStore 归一到注册拼写。
 */

function norm(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function same(a, b) {
  const x = norm(a);
  return !!x && x === norm(b);
}

module.exports = { norm, same };
