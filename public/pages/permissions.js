/* 权限中心：平台自有账号 / 组织 / 项目 / 成员 / 共享 */
(function () {
  'use strict';
  window.PB_PAGES = window.PB_PAGES || {};
  const S = {
    ctx: null, tab: 'overview', projectId: '', detail: null,
    shares: [], inbox: [], accounts: [], orgMembers: [], products: [], categories: [], loading: false,
    accountOrphans: [],
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = (p, o) => window.PB.api(p, o);
  const toast = (m, bad) => window.PB.toast(m, bad);
  function post(p, body) { return api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  function patch(p, body) { return api(p, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  function del(p) { return api(p, { method: 'DELETE' }); }
  function fmtTime(ts) { if (!ts) return '—'; try { return new Date(Number(ts)).toLocaleString('zh-CN', { hour12: false }); } catch { return '—'; } }
  function roleLabel(r) { return ({ owner: '负责人', engineer: '工程师', viewer: '观察员', org_owner: '组织所有者', org_admin: '组织管理员', org_member: '组织成员' })[r] || r || '—'; }
  function statusPill(st) {
    const m = { approved: ['ok', '生效中'], pending: ['warn', '待审批'], rejected: ['danger', '已拒绝'], revoked: ['gray', '已撤销'], expired: ['gray', '已过期'] };
    const v = m[st] || ['gray', st || '—'];
    return '<span class="pm-pill ' + v[0] + '">' + esc(v[1]) + '</span>';
  }
function levelLabel(l) { return ({ view: '仅查看', model: '可下载模型', download: '可下载全部文件', transfer: '可转存' })[l] || '可下载全部文件'; }
function scopeTypeLabel(t) {
  return ({ product: '产品', category: '产品分类', project: '非标项目', productsAll: '全部产品', kb: '知识资料', kbCategory: '知识库分类', kbAll: '全部知识库', file: '文件', folder: '分类', filesAll: '全部文件', workspace: '工作区' })[String(t || '')] || String(t || '');
}

  function ensureCss() {
    if (document.getElementById('pmCss')) return;
    const st = document.createElement('style');
    st.id = 'pmCss';
    st.textContent = `
      .pm-wrap{display:flex;flex-direction:column;gap:14px}
      .pm-tabs{display:flex;gap:24px;border-bottom:1px solid #e6ecf5;padding:0 2px}
      .pm-tab{position:relative;padding:10px 0;font-size:13px;color:#6b7f96;cursor:pointer;background:none;border:0}
      .pm-tab.on{color:#0c1b2e;font-weight:600}
      .pm-tab.on:after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;background:#2f7df7;border-radius:2px}
      .pm-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
      .pm-kpi{background:#fff;border:1px solid #e6ecf5;border-radius:14px;padding:14px 16px;box-shadow:0 6px 18px rgba(16,38,74,.035)}
      .pm-kpi b{display:block;font-size:22px;color:#0c1b2e;font-weight:650;line-height:1.1}
      .pm-kpi span{display:block;font-size:10.5px;color:#8496ac;margin-top:5px}
      .pm-card{background:#fff;border:1px solid #e6ecf5;border-radius:14px;box-shadow:0 8px 22px rgba(16,38,74,.04);overflow:hidden}
      .pm-hd{height:46px;display:flex;align-items:center;justify-content:space-between;padding:0 16px;border-bottom:1px solid #eef2f8}
      .pm-hd h3{margin:0;font-size:12.5px;color:#12233a;font-weight:600}
      .pm-hd .r{font-size:10px;color:#93a3b8}
      .pm-bd{padding:14px 16px}
      .pm-table{width:100%;border-collapse:separate;border-spacing:0}
      .pm-table th{height:34px;padding:0 12px;text-align:left;font-size:9.5px;color:#93a3b8;font-weight:500;border-bottom:1px solid #eef2f8;background:#fbfcfe;white-space:nowrap}
      .pm-table td{height:52px;padding:0 12px;font-size:11.5px;color:#33475f;border-bottom:1px solid #f1f4f9}
      .pm-table tr:last-child td{border-bottom:0}
      .pm-table .main{font-size:11.5px;color:#12233a;font-weight:500}
      .pm-table .sub{display:block;font-size:9px;color:#a3b1c2;margin-top:2px}
      .pm-pill{display:inline-flex;align-items:center;gap:4px;height:21px;padding:0 8px;border-radius:999px;font-size:9.5px;font-weight:500}
      .pm-pill.ok{background:#e7f8f1;color:#0b7f58}
      .pm-pill.warn{background:#fff4e2;color:#a26200}
      .pm-pill.danger{background:#fdecef;color:#b23a52}
      .pm-pill.gray{background:#f1f5fa;color:#647a93}
      .pm-pill.blue{background:#eaf2ff;color:#1e63e9}
      .pm-pill.violet{background:#f0edff;color:#5b4bc4}
      .pm-btn{height:30px;padding:0 11px;border-radius:8px;border:1px solid #dce5f0;background:#fff;color:#33475f;font-size:11px;cursor:pointer}
      .pm-btn.primary{background:#2f7df7;border-color:#2f7df7;color:#fff}
      .pm-btn.danger{color:#b23a52;border-color:#f1ced6;background:#fff8f9}
      .pm-btn.ghost{border-color:transparent;background:transparent;color:#6b7f96}
      .pm-btn:disabled{opacity:.45;cursor:not-allowed}
      .pm-input,.pm-select{height:32px;border:1px solid #dce5f0;border-radius:8px;padding:0 10px;font:inherit;font-size:11px;color:#12233a;background:#fff}
      .pm-input:focus,.pm-select:focus{outline:none;border-color:#2f7df7;box-shadow:0 0 0 3px rgba(47,125,247,.1)}
      .pm-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .pm-projects{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
      .pm-project{border:1px solid #e9eff7;border-radius:12px;padding:14px;background:#fff}
      .pm-project h4{margin:0;font-size:12.5px;color:#12233a}
      .pm-project .m{font-size:9.5px;color:#93a3b8;margin-top:5px;line-height:1.6}
      .pm-project .ops{display:flex;gap:6px;margin-top:10px}
      .pm-empty{padding:34px 16px;text-align:center;color:#93a3b8;font-size:11px}
      .pm-warn{background:#fff9ee;border:1px solid #f3e4c6;color:#8a5a12;border-radius:9px;padding:9px 11px;font-size:10.5px}
      .pm-grid2{display:grid;grid-template-columns:1fr 340px;gap:14px}
      .pm-orgline{display:flex;align-items:center;gap:8px;font-size:10.5px;color:#8496ac}
      .pm-avatar{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:10px;font-weight:600;background:linear-gradient(135deg,#5b9cff,#2f5bd8)}
      .pm-modal-body{display:flex;flex-direction:column;gap:10px;min-width:360px}
      .pm-field{display:flex;flex-direction:column;gap:5px}
      .pm-field label{font-size:10px;color:#6b7f96}
      .pm-note-mini{font-size:9.5px;color:#93a3b8;line-height:1.5}
      .pm-tip{background:#fff;border:1px solid #e6ecf5;border-radius:10px;padding:10px 14px;font-size:10.5px;color:#7b8da3;line-height:1.6}
    `;
    document.head.appendChild(st);
  }

  async function loadContext() {
    S.ctx = await api('/api/perm/context');
    if (S.projectId && !S.ctx.projects?.some((p) => p.id === S.projectId) && S.ctx.defaultProject?.id !== S.projectId) S.projectId = '';
    if (!S.projectId && S.ctx.defaultProject) S.projectId = S.ctx.defaultProject.id;
    if (!S.projectId && S.ctx.projects && S.ctx.projects.length) S.projectId = S.ctx.projects[0].id;
  }

  async function loadProject() {
    if (!S.projectId) { S.detail = null; return; }
    try { S.detail = await api('/api/perm/projects/' + encodeURIComponent(S.projectId)); } catch (e) { S.detail = null; }
  }

  async function loadShares() {
    if (!S.projectId) { S.shares = []; return; }
    try { S.shares = await api('/api/shared/items?space=project&projectId=' + encodeURIComponent(S.projectId)); } catch (e) { S.shares = []; }
  }

  async function loadAccounts() {
    try {
      const r = await api('/api/perm/accounts');
      S.accounts = r.items || [];
      S.accountOrphans = r.orphanMembers || [];
    } catch (e) { S.accounts = []; S.accountOrphans = []; }
  }

  async function loadOrgMembers() {
    const org = S.ctx && S.ctx.currentOrg;
    if (!org) { S.orgMembers = []; return; }
    try { S.orgMembers = (await api('/api/perm/orgs/' + encodeURIComponent(org.id) + '/members')).items || []; } catch (e) { S.orgMembers = []; }
  }

  function head() {
    const ctx = S.ctx || {};
    const org = ctx.currentOrg;
    const sub = org
      ? '组织：' + esc(org.name) + ' · 角色：' + esc(roleLabel(org.role)) + (ctx.isPlatformAdmin ? ' · 平台管理员' : '')
      : '尚未加入组织；账号由 本地版 管理，项目权限单独授予';
    const actions = '<div class="pm-row">'
      + (org && ctx.canManageOrg ? '<button class="pm-btn" data-pm="new-project">新建项目</button>' : '')
      + '<button class="pm-btn primary" data-pm="refresh">刷新</button></div>';
    let switcher = '';
    if (ctx.orgs && ctx.orgs.length > 1) {
      switcher = '<div class="pm-orgline">切换组织 <select class="pm-select" data-pm="switch-org">'
        + ctx.orgs.map((o) => '<option value="' + esc(o.id) + '"' + (org && org.id === o.id ? ' selected' : '') + '>' + esc(o.name) + '</option>').join('')
        + '</select></div>';
    }
    return window.PB.pageHead({ title: '权限中心', sub, actions }) + switcher;
  }

  function tabs() {
    const items = [['overview', '概览'], ['members', '项目与成员'], ['sharing', '共享与审批'], ['inbox', '共享给我'], ['accounts', '账号'], ['org', '组织']];
    return '<div class="pm-tabs">' + items.map(([k, t]) => '<button class="pm-tab' + (S.tab === k ? ' on' : '') + '" data-pm-tab="' + k + '">' + t + '</button>').join('') + '</div>';
  }

  function projectOptions(sel) {
    const list = (S.ctx && S.ctx.projects) || [];
    if (!list.length) return '<option value="">暂无项目</option>';
    return list.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(p.name) + ' · ' + esc(roleLabel(p.myRole)) + '</option>').join('');
  }

  function overview() {
    const ctx = S.ctx || {};
    const projects = ctx.projects || [];
    const activeShares = S.shares.filter((x) => x.effectiveStatus === 'approved').length;
    const pending = S.shares.filter((x) => x.effectiveStatus === 'pending').length;
    const cards = '<div class="pm-kpis">'
      + '<div class="pm-kpi"><b>' + projects.length + '</b><span>项目</span></div>'
      + '<div class="pm-kpi"><b>' + projects.reduce((n, p) => n + (p.memberCount || 0), 0) + '</b><span>项目成员关系</span></div>'
      + '<div class="pm-kpi"><b>' + activeShares + '</b><span>生效共享</span></div>'
      + '<div class="pm-kpi"><b>' + pending + '</b><span>待审批共享</span></div>'
      + '</div>';
    const projectCards = '<div class="pm-card"><div class="pm-hd"><h3>项目</h3><span class="r">只有负责人和工程师能编辑</span></div><div class="pm-bd">'
      + (projects.length ? '<div class="pm-projects">' + projects.map((p) => '<div class="pm-project">'
        + '<h4>' + esc(p.name) + (p.isDefault ? ' <span class="pm-pill blue">默认</span>' : '') + '</h4>'
        + '<div class="m">负责人 ' + esc(p.ownerAccount || '—') + ' · ' + (p.memberCount || 0) + ' 名成员<br>我的角色：' + esc(roleLabel(p.myRole))
        + (p.canEdit ? ' · 可编辑' : ' · 只读') + '</div>'
        + '<div class="ops"><button class="pm-btn" data-pm="sel-project" data-id="' + esc(p.id) + '">成员</button>'
        + '<button class="pm-btn" data-pm="sel-share" data-id="' + esc(p.id) + '">共享</button></div>'
        + '</div>').join('') + '</div>' : '<div class="pm-empty">还没有项目。平台管理员可在组织内新建项目。</div>')
      + '</div></div>';
    const my = '<div class="pm-card"><div class="pm-hd"><h3>我的身份</h3></div><div class="pm-bd">'
      + '<div style="font-size:11px;color:#5b7088;line-height:1.9">账号：<b>' + esc(ctx.account || '') + '</b><br>'
      + '平台管理员：' + (ctx.isPlatformAdmin ? '是' : '否') + '<br>'
      + '当前组织：' + (ctx.currentOrg ? esc(ctx.currentOrg.name) : '个人') + '<br>'
      + '组织角色：' + esc(roleLabel(ctx.currentOrg && ctx.currentOrg.role)) + '</div>'
      + '<div class="pm-note-mini" style="margin-top:10px">编辑权只来自项目角色；组织角色用于管理组织、审批共享，不自动获得编辑权。</div>'
      + '</div></div>';
    return '<div class="pm-wrap">' + cards + '<div class="pm-grid2">' + projectCards + my + '</div></div>';
  }

  function members() {
    const d = S.detail;
    const options = projectOptions(S.projectId);
    if (!d) return '<div class="pm-card"><div class="pm-empty">请选择项目，或先在组织中新建项目。</div></div>';
    const canManage = d.canManage;
    const canManageMembers = d.canManageMembers;
    const defaultControl = canManage ? '<div class="pm-bd pm-row"><label for="pmDefaultRole">自动加入的默认角色</label>'
      + '<select id="pmDefaultRole" class="pm-select" data-pm="default-role">'
      + ['viewer', 'engineer'].map((role) => '<option value="' + role + '"'
        + (d.project.defaultMemberRole === role ? ' selected' : '') + '>' + roleLabel(role) + '</option>').join('')
      + '</select><span class="pm-note-mini">仅对新加入项目的成员生效</span></div>' : '';
    const requests = canManageMembers ? '<div class="pm-card"><div class="pm-hd"><h3>编辑权限申请</h3></div><div class="pm-bd">'
      + (S.applicationError ? '<div class="pm-warn">' + esc(S.applicationError) + '</div>'
        : S.applications.length ? S.applications.map((item) => '<div class="pm-row" style="margin-bottom:8px">'
          + '<b>' + esc(item.account) + '</b><span>' + esc(item.note || '未填写说明') + '</span>'
          + '<button class="pm-btn primary" data-pm="application" data-action="approve" data-id="' + esc(item.id) + '">批准</button>'
          + '<button class="pm-btn" data-pm="application" data-action="reject" data-id="' + esc(item.id) + '">拒绝</button></div>').join('')
          : '<span class="pm-note-mini">没有待审批的编辑权限申请</span>') + '</div></div>' : '';
    const rows = (d.members || []).map((m) => '<tr>'
      + '<td><div class="main">' + esc(m.account) + '</div><span class="sub">' + fmtTime(m.addedAt) + '</span></td>'
      + '<td>' + (m.role === 'owner' ? '<span class="pm-pill blue">负责人</span>' : (canManageMembers && m.active !== false
        ? '<select class="pm-select" data-pm="member-role" data-account="' + esc(m.account) + '">'
          + ['engineer', 'viewer'].map((r) => '<option value="' + r + '"' + (m.role === r ? ' selected' : '') + '>' + roleLabel(r) + '</option>').join('')
          + '</select>' : '<span class="pm-pill ' + (m.role === 'engineer' ? 'violet' : 'gray') + '">' + roleLabel(m.role) + '</span>')) + '</td>'
      + '<td style="color:#93a3b8;font-size:10px">' + (m.role === 'owner' ? '由项目创建时指定' : '可随时调整') + '</td>'
      + '<td style="text-align:right">' + (canManageMembers && m.role !== 'owner' ? '<button class="pm-btn danger" data-pm="member-del" data-account="' + esc(m.account) + '">移除</button>' : '') + '</td>'
      + '</tr>').join('');
    const candidates = (S.orgMembers || []).filter((m) => m.status === 'active' && !(d.members || []).some((x) => x.account === m.account));
    const add = canManageMembers ? '<div class="pm-hd" style="border-top:1px solid #eef2f8;border-bottom:0;height:auto;padding:12px 16px"><div class="pm-row">'
      + '<select class="pm-select" data-pm="add-account">' + (candidates.length ? candidates.map((m) => '<option value="' + esc(m.account) + '">' + esc(m.account) + ' · ' + roleLabel(m.role) + '</option>').join('') : '<option value="">组织内没有可添加账号</option>') + '</select>'
      + '<select class="pm-select" data-pm="add-role"><option value="engineer">工程师</option><option value="viewer" selected>观察员</option></select>'
      + '<button class="pm-btn primary" data-pm="member-add">添加成员</button>'
      + '<span class="pm-note-mini">先加入组织，才能加入项目</span></div></div>' : '';
    const catById = new Map((S.categories || []).map((c) => [c.id, c]));
    const mapped = d.categories || [];
    const chips = mapped.map((id) => {
      const name = (catById.get(id) || {}).name || id;
      return '<span class="pm-pill gray">' + esc(name) + (canManage ? ' <button class="pm-btn ghost" style="height:16px;padding:0 2px;font-size:12px" data-pm="category-del" data-id="' + esc(id) + '">×</button>' : '') + '</span>';
    }).join(' ');
    const available = (S.categories || []).filter((c) => mapped.indexOf(c.id) < 0);
    const scope = '<div class="pm-card"><div class="pm-hd"><h3>项目范围</h3><span class="r">已绑定 ' + mapped.length + ' 个分类</span></div><div class="pm-bd">'
      + '<div class="pm-row">' + (chips || '<span class="pm-note-mini">尚未绑定分类；未命中分类的产品会回退到默认项目。</span>') + '</div>'
      + (canManage ? '<div class="pm-row" style="margin-top:10px"><select class="pm-select" data-pm="add-category">'
        + (available.length ? available.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('') : '<option value="">没有可绑定的分类</option>')
        + '</select><button class="pm-btn primary" data-pm="category-add">绑定分类</button></div>' : '')
      + '<div class="pm-note-mini" style="margin-top:8px">产品按分类继承项目；项目负责人和工程师可编辑本项目范围内的产品。</div></div></div>';
    return '<div class="pm-wrap"><div class="pm-card"><div class="pm-hd"><h3>项目与成员</h3><div class="pm-row">'
      + '<select class="pm-select" data-pm="project-select">' + options + '</select></div></div>'
      + defaultControl + '<table class="pm-table"><thead><tr><th>成员</th><th style="width:150px">项目角色</th><th>说明</th><th style="width:80px"></th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="4"><div class="pm-empty">暂无成员</div></td></tr>') + '</tbody></table>' + add + '</div>' + requests + scope + '</div>';
  }

  function sharing() {
    const options = projectOptions(S.projectId);
    const rows = (S.shares || []).map((it) => {
      const st = it.effectiveStatus || it.status;
      return '<tr>'
        + '<td><div class="main">' + esc(it.scopeName || it.title || it.scopeId) + '</div><span class="sub">' + esc(scopeTypeLabel(it.scopeType)) + ' · ' + esc(it.scopeId || '') + '</span></td>'
        + '<td>' + esc(it.target === 'user' ? (it.targetName || it.targetAccount) : (it.target === 'org' ? '全组织' : '公开链接')) + '</td>'
        + '<td><span class="pm-pill ' + (it.permissionLevel === 'view' ? 'gray' : 'blue') + '">' + levelLabel(it.permissionLevel) + '</span></td>'
        + '<td style="font-size:10px;color:#7b8da3">' + (Number(it.expiresAt) > 0 ? fmtTime(it.expiresAt) : '长期') + '</td>'
        + '<td>' + statusPill(st) + '</td>'
        + '<td style="text-align:right;white-space:nowrap">'
        + (st === 'pending' && it.canDecide ? '<button class="pm-btn primary" data-pm="share-approve" data-id="' + esc(it.id) + '">批准</button> <button class="pm-btn" data-pm="share-reject" data-id="' + esc(it.id) + '">拒绝</button>' : '')
        + (it.isOwner ? ' <button class="pm-btn danger" data-pm="share-revoke" data-id="' + esc(it.id) + '">撤销</button>' : '')
        + '</td></tr>';
    }).join('');
    return '<div class="pm-wrap"><div class="pm-card"><div class="pm-hd"><h3>共享与审批</h3><div class="pm-row">'
      + '<select class="pm-select" data-pm="project-select">' + options + '</select>'
      + '<button class="pm-btn primary" data-pm="new-share">新建共享</button></div></div>'
      + '<table class="pm-table"><thead><tr><th>资源</th><th>共享给</th><th>权限</th><th>到期</th><th>状态</th><th style="width:190px"></th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="6"><div class="pm-empty">该项目还没有共享记录</div></td></tr>') + '</tbody></table></div>'
      + '<div class="pm-tip">被共享人只能查看/下载被授权的单个资源；审批由项目负责人完成，撤销立即失效。旧共享仍可在「公共共享区」查看。</div></div>';
  }

  function inboxView() {
    const rows = (S.inbox || []).map((it) => '<tr>'
      + '<td><div class="main">' + esc(it.scopeName || it.title || it.scopeId) + '</div><span class="sub">' + esc(scopeTypeLabel(it.scopeType)) + '</span></td>'
      + '<td>' + esc(it.ownerName || it.createdBy || '—') + '</td>'
      + '<td><span class="pm-pill ' + (it.permissionLevel === 'view' ? 'gray' : 'blue') + '">' + levelLabel(it.permissionLevel) + '</span></td>'
      + '<td style="font-size:10px;color:#7b8da3">' + (Number(it.expiresAt) > 0 ? fmtTime(it.expiresAt) : '长期') + '</td>'
      + '<td style="text-align:right"><button class="pm-btn primary" data-pm="open-share" data-id="' + esc(it.id) + '" data-scope="' + esc(it.scopeType) + '">打开</button></td></tr>').join('');
    return '<div class="pm-wrap"><div class="pm-card"><div class="pm-hd"><h3>共享给我</h3><span class="r">只读访问，不能编辑</span></div>'
      + '<table class="pm-table"><thead><tr><th>资源</th><th>共享人</th><th>权限</th><th>到期</th><th style="width:80px"></th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="5"><div class="pm-empty">暂时没有共享给你的资源</div></td></tr>') + '</tbody></table></div>'
      + '<div class="pm-tip">被共享人只能查看或下载被授权的单个资源；撤销或到期后立即失效。</div></div>';
  }

  function accounts() {
    const ctx = S.ctx || {};
    if (!ctx.isPlatformAdmin) return '<div class="pm-card"><div class="pm-empty">账号由 本机统一管理；平台管理员可查看账号目录与同步状态。</div></div>';
    const sync = ctx.sync || {};
    const rows = (S.accounts || []).map((u) => '<tr>'
      + '<td><div class="main">' + esc(u.nickname || u.account) + '</div><span class="sub">' + esc(u.account) + '</span></td>'
      + '<td>' + (u.platformAdmin ? '<span class="pm-pill blue">平台管理员</span>' : '<span class="pm-pill gray">普通账号</span>') + '</td>'
      + '<td>' + (u.status === 'disabled' ? '<span class="pm-pill danger">已停用</span>' : '<span class="pm-pill ok">启用</span>') + '</td>'
      + '<td>' + ((u.orgs && u.orgs.length)
        ? u.orgs.map((o) => esc(o.orgName) + ' <span class="pm-pill gray">' + esc(roleLabel(o.role)) + '</span>').join(' ')
        : '<span style="font-size:10px;color:#93a3b8">未加入组织</span>') + '</td>'
      + '<td style="font-size:10px;color:#93a3b8">' + fmtTime(u.lastLoginAt) + '</td>'
      + '<td style="font-size:10px;color:#93a3b8">本地版 用户管理</td></tr>').join('');
    const orphans = S.accountOrphans || [];
    const orphanCard = orphans.length ? ('<div class="pm-card" style="border-color:#f0c9c9;background:#fff7f7"><div class="pm-hd"><h3>组织成员没有对应账号</h3><span class="r">删号或改名后残留</span></div><div class="pm-bd">'
      + '<div class="pm-note-mini">下列组织成员在账号目录（users.json）中找不到对应账号，已按大小写无关比较。删除账号前请先确认其组织关系；残留关系请到 本地版 组织中心移除，或重新创建账号。</div>'
      + '<ul style="margin:8px 0 0 18px;font-size:11px;line-height:1.9">'
      + orphans.map((o) => '<li>' + esc(o.account) + ' · ' + esc(o.orgName) + ' · ' + esc(roleLabel(o.role)) + '</li>').join('')
      + '</ul></div></div>') : '';
    return '<div class="pm-wrap">' + orphanCard
      + '<div class="pm-card"><div class="pm-hd"><h3>平台账号</h3><div class="pm-row">'
      + '<span class="r">由 本机管理 · 平台只读</span>'
      + '<button class="pm-btn" data-pm="sync-local">刷新组织</button>'
      + '<button class="pm-btn" data-pm="refresh">刷新</button></div></div>'
      + '<table class="pm-table"><thead><tr><th>账号</th><th>身份</th><th>状态</th><th>组织</th><th>最近登录</th><th>来源</th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="6"><div class="pm-empty">暂无账号</div></td></tr>') + '</tbody></table>'
      + '<div class="pm-tip" style="margin:12px 16px 16px"><b>账号维护入口：</b>打开 本机 → 用户管理 → 智造产品书账号，新建、停用、重置密码；平台下一次请求立即生效。<br><b>删除或改名之前</b>请先看本页「组织」列：仍在组织里的账号，删掉后会留下无账号的成员关系。</div>'
      + '<div class="pm-note-mini" style="padding:0 16px 14px">上次组织同步：' + esc(sync.lastSyncAt ? fmtTime(sync.lastSyncAt) : '尚未同步') + (sync.lastError ? ' · 失败：' + esc(sync.lastError) : '') + '</div>'
      + '</div></div>';
  }

  async function orgView() {
    const ctx = S.ctx || {};
    const org = ctx.currentOrg;
    if (!org) return '<div class="pm-card"><div class="pm-empty">当前账号未加入组织。组织与成员由 本机的组织中心管理。</div></div>';
    let detail = null;
    try { detail = await api('/api/perm/orgs/' + encodeURIComponent(org.id)); } catch (e) { detail = null; }
    const members = ((detail && detail.members) || []).filter((m) => m.status !== 'removed');
    const rows = members.map((m) => '<tr>'
      + '<td><div class="main">' + esc(m.account) + '</div><span class="sub">' + fmtTime(m.joinedAt) + '</span></td>'
      + '<td>' + (m.role === 'org_owner' ? '<span class="pm-pill blue">所有者</span>' : '<span class="pm-pill gray">' + roleLabel(m.role) + '</span>') + '</td>'
      + '<td>' + (m.status === 'active' ? '<span class="pm-pill ok">启用</span>' : '<span class="pm-pill gray">' + esc(m.status) + '</span>') + '</td>'
      + '<td style="font-size:10px;color:#93a3b8">本地版 组织中心</td></tr>').join('');
    const sync = ctx.sync || {};
    return '<div class="pm-wrap"><div class="pm-card"><div class="pm-hd"><h3>组织成员</h3><div class="pm-row"><span class="r">' + esc(org.name) + ' · ' + members.length + ' 人 · 平台只读</span>'
      + (ctx.isPlatformAdmin ? '<button class="pm-btn" data-pm="sync-local">刷新组织</button>' : '') + '</div></div>'
      + '<table class="pm-table"><thead><tr><th>成员</th><th style="width:150px">组织角色</th><th style="width:90px">状态</th><th>来源</th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="4"><div class="pm-empty">暂无成员</div></td></tr>') + '</tbody></table></div>'
      + '<div class="pm-tip">本机单人模式，组织和成员信息仅保存在本地。</div></div>';
  }

  async function renderContent() {
    const host = document.getElementById('pmContent');
    if (!host) return;
    if (S.tab === 'accounts') await loadAccounts();
    if (S.tab === 'inbox') { try { S.inbox = await api('/api/shared/items?tab=inbox'); } catch (e) { S.inbox = []; } }
    if (S.tab === 'members' || S.tab === 'sharing') {
      await loadProject();
      if (S.tab === 'members') {
        S.applications = [];
        S.applicationError = '';
        if (S.detail?.canManageMembers) {
          try { S.applications = (await api('/api/perm/applications?projectId=' + encodeURIComponent(S.projectId))).items; }
          catch (error) { S.applicationError = error.message; }
        }
      }
      if (S.tab === 'sharing') await loadShares();
      await loadOrgMembers();
      if (!S.categories.length) { try { S.categories = await api('/api/categories'); } catch { S.categories = []; } }
    }
    let html = '';
    if (S.tab === 'overview') { await loadProject(); await loadShares(); html = overview(); }
    else if (S.tab === 'members') html = members();
    else if (S.tab === 'sharing') html = sharing();
    else if (S.tab === 'inbox') html = inboxView();
    else if (S.tab === 'accounts') html = accounts();
    else if (S.tab === 'org') html = await orgView();
    host.innerHTML = html;
  }

  function bind(host) {
    host.querySelectorAll('[data-pm-tab]').forEach((b) => b.addEventListener('click', async () => { S.tab = b.dataset.pmTab; await paint(); }));
    host.querySelectorAll('[data-pm="refresh"]').forEach((b) => b.addEventListener('click', async () => { await loadContext(); await paint(); toast('已刷新'); }));
    host.querySelectorAll('[data-pm="switch-org"]').forEach((s) => s.addEventListener('change', async () => {
      try { await post('/api/perm/context/org', { orgId: s.value }); S.projectId = ''; S.categories = []; await window.PB.loadPermContext(); await loadContext(); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="project-select"]').forEach((s) => s.addEventListener('change', async () => { S.projectId = s.value; await paint(); }));
    host.querySelectorAll('[data-pm="sel-project"]').forEach((b) => b.addEventListener('click', async () => { S.projectId = b.dataset.id; S.tab = 'members'; await paint(); }));
    host.querySelectorAll('[data-pm="sel-share"]').forEach((b) => b.addEventListener('click', async () => { S.projectId = b.dataset.id; S.tab = 'sharing'; await paint(); }));
    host.querySelectorAll('[data-pm="new-project"]').forEach((b) => b.addEventListener('click', openProjectModal));
    host.querySelectorAll('[data-pm="new-share"]').forEach((b) => b.addEventListener('click', openShareModal));
    host.querySelectorAll('[data-pm="open-share"]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.id; const scope = b.dataset.scope || '';
      if (window.PB.openShare && ['product', 'category', 'project', 'productsAll', 'kb', 'kbCategory', 'kbAll'].indexOf(scope) >= 0) window.PB.openShare(id, scope, 'shared');
      else window.PB.openSharedDetail(id);
    }));
    host.querySelectorAll('[data-pm="sync-local"]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        const r = await post('/api/perm/sync', {});
        toast(r.ok ? '已刷新组织 ' + r.appliedOrgs + ' 个、成员 ' + r.appliedMembers + ' 人' : ('同步失败：' + (r.error || '未知错误')), !r.ok);
        await loadContext();
        await paint();
      } catch (e) { toast(e.message, true); }
      finally { b.disabled = false; }
    }));
    host.querySelectorAll('[data-pm="default-role"]').forEach((select) => select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        await patch('/api/perm/projects/' + encodeURIComponent(S.projectId), { defaultMemberRole: select.value });
        toast('默认角色已更新');
      } catch (error) { toast(error.message, true); }
      await paint();
    }));
    host.querySelectorAll('[data-pm="application"]').forEach((button) => button.addEventListener('click', async () => {
      host.querySelectorAll('[data-pm="application"]').forEach((peer) => {
        if (peer.dataset.id === button.dataset.id) peer.disabled = true;
      });
      try {
        await post('/api/perm/applications/' + encodeURIComponent(button.dataset.id) + '/decision', { action: button.dataset.action });
        toast(button.dataset.action === 'approve' ? '已授予工程师权限' : '已拒绝申请');
      } catch (error) { toast(error.message, true); }
      await paint();
    }));
    host.querySelectorAll('[data-pm="member-add"]').forEach((b) => b.addEventListener('click', async () => {
      const acct = (host.querySelector('[data-pm="add-account"]') || {}).value;
      const role = (host.querySelector('[data-pm="add-role"]') || {}).value;
      if (!acct) return toast('没有可添加的账号', true);
      try { await post('/api/perm/projects/' + encodeURIComponent(S.projectId) + '/members', { account: acct, role }); toast('已添加'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="member-role"]').forEach((s) => s.addEventListener('change', async () => {
      try { await patch('/api/perm/projects/' + encodeURIComponent(S.projectId) + '/members/' + encodeURIComponent(s.dataset.account), { role: s.value }); toast('角色已更新'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="member-del"]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('移除成员 ' + b.dataset.account + '？')) return;
      try { await del('/api/perm/projects/' + encodeURIComponent(S.projectId) + '/members/' + encodeURIComponent(b.dataset.account)); toast('已移除'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="category-add"]').forEach((b) => b.addEventListener('click', async () => {
      const sel = host.querySelector('[data-pm="add-category"]');
      const categoryId = sel && sel.value;
      if (!categoryId) return toast('没有可绑定的分类', true);
      try { await post('/api/perm/projects/' + encodeURIComponent(S.projectId) + '/categories', { categoryId }); toast('已绑定'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="category-del"]').forEach((b) => b.addEventListener('click', async () => {
      try { await del('/api/perm/projects/' + encodeURIComponent(S.projectId) + '/categories/' + encodeURIComponent(b.dataset.id)); toast('已解绑'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="share-approve"]').forEach((b) => b.addEventListener('click', async () => {
      try { await post('/api/shared/items/' + encodeURIComponent(b.dataset.id) + '/decision', { action: 'approve' }); toast('已批准'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="share-reject"]').forEach((b) => b.addEventListener('click', async () => {
      try { await post('/api/shared/items/' + encodeURIComponent(b.dataset.id) + '/decision', { action: 'reject' }); toast('已拒绝'); await paint(); } catch (e) { toast(e.message, true); }
    }));
    host.querySelectorAll('[data-pm="share-revoke"]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('撤销后立即失效，确定？')) return;
      try { await del('/api/shared/items/' + encodeURIComponent(b.dataset.id)); toast('已撤销'); await paint(); } catch (e) { toast(e.message, true); }
    }));
  }

  function openProjectModal() {
    const body = '<div class="pm-modal-body">'
      + '<div class="pm-field"><label>项目名称</label><input class="pm-input" id="pmProjName" placeholder="例如：精密传动系列"></div>'
      + '<div class="pm-field"><label>项目负责人账号</label><input class="pm-input" id="pmProjOwner" value="' + esc((S.ctx && S.ctx.account) || '') + '"></div>'
      + '<div class="pm-note-mini">负责人必须是组织成员；新项目默认把组织成员加入为观察员。分类/产品可在项目详情中单独映射。</div></div>';
    window.PB.openModal({ title: '新建项目', body, footer: [
      { text: '取消', onClick: () => window.PB.closeModal() },
      { text: '创建', cls: 'pb-btn pb-btn-primary', onClick: async () => {
        const name = (document.getElementById('pmProjName') || {}).value || '';
        const ownerAccount = (document.getElementById('pmProjOwner') || {}).value || '';
        try { await post('/api/perm/projects', { name: name.trim(), ownerAccount: ownerAccount.trim() }); window.PB.closeModal(); toast('项目已创建'); await loadContext(); await paint(); } catch (e) { toast(e.message, true); }
      } },
    ] });
  }

  async function openShareModal() {
    if (!S.projectId) return toast('请先选择项目', true);
    let products = [];
    try { const r = await api('/api/products?pageSize=200'); products = (r && r.items) || r || []; } catch (e) { products = []; }
    const orgMembers = (S.orgMembers || []).filter((m) => m.status === 'active');
    const body = '<div class="pm-modal-body">'
      + '<div class="pm-field"><label>选择产品</label><select class="pm-select" id="pmShareProduct">'
      + (products.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + ' · ' + esc(p.modelCode || p.productNo || '') + '</option>').join('') || '<option value="">没有可共享产品</option>')
      + '</select></div>'
      + '<div class="pm-field"><label>被共享人账号（组织成员可直接选，外部账号直接输入）</label><input class="pm-input" id="pmShareAccount" list="pmShareAccounts" placeholder="账号">'
      + '<datalist id="pmShareAccounts">' + orgMembers.map((m) => '<option value="' + esc(m.account) + '">' + esc(m.account) + '</option>').join('') + '</datalist></div>'
      + '<div class="pm-field"><label>权限</label><select class="pm-select" id="pmShareLevel"><option value="view">仅查看</option><option value="model">可下载模型</option><option value="download" selected>可下载全部文件</option></select></div>'
      + '<div class="pm-field"><label>有效期</label><select class="pm-select" id="pmShareExpiry"><option value="7">7 天</option><option value="30" selected>30 天</option><option value="90">90 天</option><option value="0">长期</option></select></div>'
      + '<div class="pm-note-mini">工程师发起的共享为待审批，由项目负责人批准；负责人发起立即生效。被共享人不能二次分享。</div></div>';
    window.PB.openModal({ title: '新建共享', body, footer: [
      { text: '取消', onClick: () => window.PB.closeModal() },
      { text: '提交', cls: 'pb-btn pb-btn-primary', onClick: async () => {
        const scopeId = (document.getElementById('pmShareProduct') || {}).value;
        const account = ((document.getElementById('pmShareAccount') || {}).value || '').trim();
        const level = (document.getElementById('pmShareLevel') || {}).value || 'view';
        const days = Number((document.getElementById('pmShareExpiry') || {}).value || 30);
        if (!scopeId) return toast('请选择产品', true);
        if (!account) return toast('请输入被共享人账号', true);
        try {
          await post('/api/shared/items', {
            ownerType: 'org', target: 'user', targetAccount: account, projectId: S.projectId,
            scopeType: 'product', scopeId, permissionLevel: level,
            expiresAt: days > 0 ? Date.now() + days * 86400000 : 0,
          });
          window.PB.closeModal(); toast('共享已提交'); await paint();
        } catch (e) { toast(e.message, true); }
      } },
    ] });
  }

  function openAccountModal() {
    const body = '<div class="pm-modal-body">'
      + '<div class="pm-field"><label>账号</label><input class="pm-input" id="pmAccName" placeholder="2-32 位中文/字母/数字"></div>'
      + '<div class="pm-field"><label>昵称</label><input class="pm-input" id="pmAccNick" placeholder="显示名称"></div>'
      + '<div class="pm-field"><label>初始密码</label><input class="pm-input" id="pmAccPwd" type="password" placeholder="8-64 位"></div>'
      + '<div class="pm-field"><label>身份</label><select class="pm-select" id="pmAccRole"><option value="user" selected>普通账号</option><option value="admin">管理员</option></select></div>'
      + '<div class="pm-field"><label><input type="checkbox" id="pmAccAdmin"> 设为平台管理员（可管理账号/组织/项目）</label></div>'
      + '<div class="pm-field"><label>加入当前组织</label><select class="pm-select" id="pmAccOrg"><option value="">暂不加入</option>'
      + ((S.ctx && S.ctx.currentOrg) ? '<option value="' + esc(S.ctx.currentOrg.id) + '" selected>' + esc(S.ctx.currentOrg.name) + '</option>' : '') + '</select></div></div>';
    window.PB.openModal({ title: '新建平台账号', body, footer: [
      { text: '取消', onClick: () => window.PB.closeModal() },
      { text: '创建', cls: 'pb-btn pb-btn-primary', onClick: async () => {
        try {
          await post('/api/perm/accounts', {
            account: ((document.getElementById('pmAccName') || {}).value || '').trim(),
            nickname: ((document.getElementById('pmAccNick') || {}).value || '').trim(),
            password: ((document.getElementById('pmAccPwd') || {}).value || ''),
            role: ((document.getElementById('pmAccRole') || {}).value || 'user'),
            platformAdmin: !!(document.getElementById('pmAccAdmin') || {}).checked,
            orgId: ((document.getElementById('pmAccOrg') || {}).value || ''),
          });
          window.PB.closeModal(); toast('账号已创建'); await paint();
        } catch (e) { toast(e.message, true); }
      } },
    ] });
  }

  async function paint() {
    ensureCss();
    const body = document.getElementById('pageBody');
    if (!body) return;
    body.innerHTML = '<div class="pm-wrap">' + head() + tabs() + '<div id="pmContent"><div class="pm-empty">加载中…</div></div></div>';
    await renderContent();
    bind(body);
  }

  async function render(body) {
    ensureCss();
    S.loading = true;
    try {
      await loadContext();
      if (S.ctx && S.ctx.currentOrg) await loadOrgMembers();
      await paint();
    } catch (e) {
      body.innerHTML = window.PB.pageHead({ title: '权限中心', sub: '加载失败' })
        + '<div class="pm-card"><div class="pm-empty">' + esc(e.message || '加载失败') + '</div></div>';
    } finally { S.loading = false; }
  }

  window.PB_PAGES.permissions = { render };
})();
