(function () {
  'use strict';
  let PB = null;
  const esc = (s) => (window.PB ? window.PB.esc(s) : String(s == null ? '' : s));
  const S = { ctx: null, items: [] };
  const LEVELS = [
    { v: 'view', label: '仅浏览', rank: 0 },
    { v: 'model', label: '可下载模型', rank: 1 },
    { v: 'download', label: '可下载全部文件', rank: 2 },
    { v: 'transfer', label: '可转存', rank: 3 },
  ];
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
  function card(it) {
    const pending = it.status === 'pending';
    const actions = ['<button class="pb-btn pb-btn-secondary pb-btn-sm" data-view="' + esc(it.id) + '" data-scope="' + esc(it.scopeType) + '">查看资料</button>'];
    if (pending && S.ctx.canApproveOrg) {
      actions.push('<button class="pb-btn pb-btn-primary pb-btn-sm" data-approve="' + esc(it.id) + '">审批通过</button>');
      actions.push('<button class="pb-btn pb-btn-ghost pb-btn-sm" data-reject="' + esc(it.id) + '">拒绝</button>');
    }
    return '<div class="pb-card shared-card"><div class="shared-card-top">' +
      '<span class="pb-tag pb-tag-blue">' + esc(it.ownerName || '组织') + '</span>' +
      '<span class="pb-tag ' + (pending ? 'pb-tag-gray' : 'pb-tag-green') + '">' + (pending ? '待管理员确认' : '已共享') + '</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc(levelLabel(it)) + '</span>' +
      '<span class="shared-scope">' + esc(scopeLabel(it)) + '</span></div>' +
      '<div class="shared-title">' + esc(it.title || it.scopeName || '') + '</div>' +
      (it.scopePath && it.scopePath !== it.title ? '<div class="shared-meta">' + esc(it.scopePath) + '</div>' : '') +
      (it.note ? '<div class="shared-note">' + esc(it.note) + '</div>' : '') +
      '<div class="shared-meta">' + esc(it.createdBy || '') + ' · ' + esc(fmtTime(it.createdAt)) + ' · 共 ' + esc(it.itemCount != null ? it.itemCount : 0) + ' 项'
      + (it.expiresAt ? ' · 到期 ' + esc(fmtTime(it.expiresAt)) : '') + '</div>' +
      '<div class="shared-actions">' + actions.join('') + '</div></div>';
  }

  async function load(el) {
    PB = window.PB;
    S.ctx = await PB.api('/api/shared/context');
    if (!S.ctx.org) { S.items = []; paint(el); return; }
    S.items = await PB.api('/api/shared/items?space=org');
    paint(el);
  }

  function paint(el) {
    if (!S.ctx || !S.ctx.org) {
      el.innerHTML = '<div class="pb-page-body"><div style="max-width:660px;margin:96px auto 0;text-align:center;padding:0 24px">' +
        '<div style="width:78px;height:78px;border-radius:22px;background:#eaf1fe;display:grid;place-items:center;margin:0 auto 22px">' +
        '<svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="#1d70ff" stroke-width="1.6"><path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4M3 21h18"/></svg></div>' +
        '<div style="font-size:24px;font-weight:700;letter-spacing:.3px">还没有加入组织</div>' +
        '<div style="color:#5a6b85;font-size:14px;line-height:1.95;margin-top:12px">「组织空间」用于公司内部共享产品资料、模型与权限。<br>加入组织后，这里会显示组织共享的产品、分类和文件。</div>' +
        '<div style="display:flex;gap:12px;justify-content:center;margin-top:26px">' +
        '<button type="button" class="pb-btn pb-btn-primary pb-btn-lg" data-org-act="create">创建组织</button>' +
        '<button type="button" class="pb-btn pb-btn-ghost pb-btn-lg" data-org-act="join">加入已有组织</button></div>' +
        '<div style="color:#7d8ba1;font-size:12px;margin-top:14px">创建组织的人自动成为该组织所有者；组织由 本地版 组织中心统一管理</div>' +
        '<div style="margin-top:12px"><button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-org-act="refresh">已创建？刷新本页</button></div>' +
        '</div></div>';
      Array.prototype.forEach.call(el.querySelectorAll('[data-org-act]'), function (b) {
        b.addEventListener('click', function () {
          var act = b.getAttribute('data-org-act');
          if (act === 'refresh') { window.location.reload(); return; }
          if (window.PB && typeof window.PB.openOrgPage === 'function') window.PB.openOrgPage();
          else window.open('/org', '_blank', 'noopener');
        });
      });
      return;
    }
    const pending = S.items.filter((x) => x.status === 'pending').length;
    el.innerHTML = '<div class="pb-page-body">' +
      '<div class="pb-page-head"><div><div class="pb-page-title">组织空间 · ' + esc(S.ctx.org.name) + '</div>' +
      '<div class="pb-page-sub">仅本组织成员可见；组织发布需组织所有者/管理员确认，审批时可维持或降级共享等级' +
      (S.ctx.canApproveOrg ? '　·　待确认 ' + pending + ' 条' : '') + '</div></div><div class="pb-page-head-actions"></div></div>' +
      '<div class="shared-list" style="padding:0">' +
      (S.items.length ? S.items.map(card).join('') : '<div class="pb-empty"><div class="ico">📁</div><div>组织暂无共享资料</div>' +
        '<div class="pb-text-3" style="margin-top:6px">从「个人工作区」「组织文件」把分类、文件、项目或产品资料发布到组织空间后，这里才会显示</div></div>') +
      '</div></div>';
    Array.prototype.forEach.call(el.querySelectorAll('[data-view]'), (b) => b.addEventListener('click', () => {
      const open = typeof PB.openShare === 'function' ? PB.openShare : PB.openSharedDetail;
      open(b.getAttribute('data-view'), b.getAttribute('data-scope'), 'orgspace');
    }));
    Array.prototype.forEach.call(el.querySelectorAll('[data-approve]'), (b) => b.addEventListener('click', () => approveModal(el, b.getAttribute('data-approve'))));
    Array.prototype.forEach.call(el.querySelectorAll('[data-reject]'), (b) => b.addEventListener('click', () => decision(el, b.getAttribute('data-reject'), { action: 'reject' })));
  }

  function approveModal(el, id) {
    const it = S.items.find((x) => x.id === id);
    if (!it) return;
    const curRank = (LEVELS.find((x) => x.v === (it.permissionLevel || 'download')) || LEVELS[2]).rank;
    const radios = LEVELS.map((l) => {
      const disabled = l.rank > curRank;
      return '<label class="shared-radio' + (disabled ? ' disabled' : '') + '"><input type="radio" name="approveLevel" value="' + l.v + '"'
        + (l.v === (it.permissionLevel || 'download') ? ' checked' : '') + (disabled ? ' disabled' : '') + '> ' + esc(l.label) + '</label>';
    }).join('');
    PB.openModal({
      title: '审批组织共享',
      body: '<div class="shared-form"><div class="pb-info-bar" style="margin-bottom:12px">发布人申请等级：' + esc(levelLabel(it)) + '。审批时只能维持或降级。</div>'
        + '<div class="shared-form-row"><label>共享等级</label><div class="shared-radios">' + radios + '</div></div>'
        + (it.note ? '<div class="shared-form-row"><label>发布说明</label><div class="pb-text-2" style="font-size:13px">' + esc(it.note) + '</div></div>' : '')
        + '<div class="pb-text-3" style="font-size:12px">仅浏览：可查看详情但不能下载；可下载模型：仅能下载模型文件（STEP / IGS / GLB）；可下载全部文件：可下载资料等全部文件（受发放规则限制）；可转存：可复制到成员自己的工作区。</div></div>',
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => PB.closeModal() },
        { text: '通过并生效', cls: 'pb-btn pb-btn-primary', onClick: () => {
          const elLevel = document.querySelector('input[name="approveLevel"]:checked');
          const permissionLevel = (elLevel && elLevel.value) || it.permissionLevel || 'download';
          PB.closeModal();
          decision(el, id, { action: 'approve', permissionLevel });
        } },
      ],
    });
  }

  async function decision(el, id, body) {
    try {
      await PB.api('/api/shared/items/' + encodeURIComponent(id) + '/decision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      PB.toast(body.action === 'approve' ? '已通过，共享已生效' : '已拒绝', false);
      await load(el);
    } catch (e) { PB.toast((e && e.message) || '操作失败', true); }
  }

  window.PB_PAGES = window.PB_PAGES || {};
  window.PB_PAGES.orgspace = {
    render: async function (el) {
      PB = window.PB;
      el.innerHTML = '<div class="pb-empty" style="padding:80px 0"><div>加载中…</div></div>';
      try { await load(el); } catch (e) {
        el.innerHTML = '<div class="pb-page-head"><div class="pb-page-title">组织空间</div></div>' +
          '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">⚠️</div><div>' + esc((e && e.message) || '加载失败') + '</div></div></div>';
      }
    }
  };
  window.PB_PAGES.orgshare = window.PB_PAGES.orgspace;
})();
