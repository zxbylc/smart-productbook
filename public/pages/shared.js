(function () {
  'use strict';
  let PB = null;
  const esc = (s) => (window.PB ? window.PB.esc(s) : String(s == null ? '' : s));
  const S = { type: 'all', items: [], ctx: null };
  const LEVEL_LABEL = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件', transfer: '可转存' };

  function fmtTime(ts) {
    const n = Number(ts) || 0; if (!n) return '';
    const d = new Date(n); const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function levelLabel(it) { return LEVEL_LABEL[it.permissionLevel] || '可下载全部文件'; }
  function scopeLabel(it) {
    if (it.scopeType === 'file') return '文件';
    if (it.scopeType === 'folder') return '分类' + (it.scopeName ? ' · ' + it.scopeName : '');
    if (it.scopeType === 'workspace') return it.fileSpace === 'org' ? '组织工作区' : '个人工作区';
    if (it.scopeType === 'filesAll') return it.fileSpace === 'org' ? '全部组织文件' : '全部个人文件';
    if (it.scopeType === 'project') return '非标项目' + (it.scopeName ? ' · ' + it.scopeName : '');
    if (it.scopeType === 'product') return '产品 · ' + (it.scopeName || '');
    if (it.scopeType === 'category') return '产品分类 · ' + (it.scopeName || '');
    if (it.scopeType === 'kb') return '知识资料 · ' + (it.scopeName || '');
    if (it.scopeType === 'kbCategory') return '知识库分类 · ' + (it.scopeName || '');
    if (it.scopeType === 'kbAll') return '全部知识库';
    return '全部产品';
  }
  function sameAccount(a, b) {
    const x = String(a == null ? '' : a).trim().toLowerCase();
    return !!x && x === String(b == null ? '' : b).trim().toLowerCase();
  }
  function card(it) {
    const mine = sameAccount(it.createdBy, S.ctx.account) || sameAccount(it.ownerAccount, S.ctx.account);
    return '<div class="pb-card shared-card"><div class="shared-card-top">' +
      '<span class="pb-tag pb-tag-blue">' + (it.ownerType === 'org' ? '组织 · ' : '个人 · ') + esc(it.ownerName || '') + '</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc(levelLabel(it)) + '</span>' +
      (it.expired ? '<span class="pb-tag pb-tag-gray">已过期</span>' : '') +
      '<span class="shared-scope">' + esc(scopeLabel(it)) + '</span></div>' +
      '<div class="shared-title">' + esc(it.title || it.scopeName || '') + '</div>' +
      (it.scopePath && it.scopePath !== it.title ? '<div class="shared-meta">' + esc(it.scopePath) + '</div>' : '') +
      (it.note ? '<div class="shared-note">' + esc(it.note) + '</div>' : '') +
      '<div class="shared-meta">' + esc(it.createdBy || '') + ' · ' + esc(fmtTime(it.createdAt)) + ' · 共 ' + esc(it.itemCount != null ? it.itemCount : 0) + ' 项'
      + (it.expiresAt ? ' · 到期 ' + esc(fmtTime(it.expiresAt)) : '') + '</div>' +
      '<div class="shared-actions"><button class="pb-btn pb-btn-secondary pb-btn-sm" data-view="' + esc(it.id) + '" data-scope="' + esc(it.scopeType) + '">查看资料</button>' +
      (mine ? '<button class="pb-btn pb-btn-ghost pb-btn-sm" data-del="' + esc(it.id) + '">撤销</button>' : '') +
      '</div></div>';
  }

  async function load(el) {
    PB = window.PB;
    const arr = await Promise.all([
      PB.api('/api/shared/items?space=public&type=' + encodeURIComponent(S.type)),
      PB.api('/api/shared/context').catch(() => null)
    ]);
    S.items = arr[0] || []; S.ctx = arr[1] || { account: '' };
    paint(el);
  }

  function paint(el) {
    const chip = (id, label) => '<button class="shared-chip' + (S.type === id ? ' active' : '') + '" data-type="' + id + '">' + label + '</button>';
    el.innerHTML = '<div class="pb-page-body">' +
      '<div class="pb-page-head"><div><div class="pb-page-title">公共共享区</div>' +
      '<div class="pb-page-sub">所有登录用户可见的共享资料；个人发布免审，组织发布需管理员确认后显示。本区只读，不提供共享入口。</div></div><div class="pb-page-head-actions"></div></div>' +
      '<div class="shared-filters" style="padding-left:0">' + chip('all', '全部') + chip('user', '个人共享') + chip('org', '组织共享') + '</div>' +
      '<div class="shared-list" style="padding:0">' +
      (S.items.length ? S.items.map(card).join('') : '<div class="pb-empty"><div class="ico">🤝</div><div>公共共享区还没有资料</div>' +
        '<div class="pb-text-3" style="margin-top:6px">可在「个人工作区」把分类、文件、项目或产品资料发布到公共空间</div></div>') +
      '</div></div>';
    Array.prototype.forEach.call(el.querySelectorAll('[data-type]'), (b) => b.addEventListener('click', () => { S.type = b.getAttribute('data-type'); load(el); }));
    Array.prototype.forEach.call(el.querySelectorAll('[data-view]'), (b) => b.addEventListener('click', () => {
      const open = typeof PB.openShare === 'function' ? PB.openShare : PB.openSharedDetail;
      open(b.getAttribute('data-view'), b.getAttribute('data-scope'), 'shared');
    }));
    Array.prototype.forEach.call(el.querySelectorAll('[data-del]'), (b) => b.addEventListener('click', async () => {
      if (!window.confirm('确定撤销该共享吗？')) return;
      try { await PB.api('/api/shared/items/' + encodeURIComponent(b.getAttribute('data-del')), { method: 'DELETE' }); await load(el); }
      catch (e) { PB.toast((e && e.message) || '撤销失败', true); }
    }));
  }

  window.PB_PAGES = window.PB_PAGES || {};
  window.PB_PAGES.shared = {
    render: async function (el) {
      PB = window.PB;
      el.innerHTML = '<div class="pb-empty" style="padding:80px 0"><div>加载中…</div></div>';
      try {
        /* 公共共享区：直接进入内部共享只读视图（产品 / 知识库），跳过“共享清单”卡片页面；
           多个公共共享时，视图横幅内提供「公共共享区」切换条（PB.attachShareSwitcher）。 */
        var items = await PB.api('/api/shared/items?space=public&type=all');
        var list = (items || []).filter(function (it) { return it && (it.status || 'approved') === 'approved' && !it.expired; });
        var open = typeof PB.openShare === 'function' ? PB.openShare : PB.openSharedDetail;
        var NAV_SCOPES = ['productsAll', 'product', 'category', 'project', 'kbAll', 'kbCategory', 'kb'];
        var nav = list.filter(function (it) { return NAV_SCOPES.indexOf(String(it.scopeType || '')) >= 0; });
        var rank = function (it) {
          if (it.scopeType === 'productsAll') return 0;
          if (['product', 'category', 'project'].indexOf(it.scopeType) >= 0) return 1;
          if (it.scopeType === 'kbAll') return 2;
          if (['kbCategory', 'kb'].indexOf(it.scopeType) >= 0) return 3;
          return 9;
        };
        nav.sort(function (a, b) { return rank(a) - rank(b) || (b.createdAt || 0) - (a.createdAt || 0); });
        if (list.length === 1) { open(list[0].id, list[0].scopeType, 'shared'); return; }
        if (nav.length) { open(nav[0].id, nav[0].scopeType, 'shared'); return; }
        await load(el);
      } catch (e) {
        el.innerHTML = '<div class="pb-page-head"><div class="pb-page-title">公共共享区</div></div>' +
          '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">⚠️</div><div>' + esc((e && e.message) || '加载失败') + '</div></div></div>';
      }
    }
  };
})();
