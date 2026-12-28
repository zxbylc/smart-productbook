(function () {
  'use strict';
  let PB = null;
  let SPACE = 'personal';
  const esc = (s) => (window.PB ? window.PB.esc(s) : String(s == null ? '' : s));
  const S = {
    ctx: null, folders: [], files: [], shares: [],
    current: '', open: new Set(), selected: new Set(),
    catSearch: '', typeFilter: 'all', shareFilter: 'all', page: 1, pageSize: 24,
    drag: null, dropRow: null, dragGhost: null, moveBusy: false, lastDragEndAt: 0,
  };
  let menuEl = null;
  let creatingProduct = false;
  const UNCAT = '__uncat__';

  const LEVEL_LABEL = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件', transfer: '可转存' };
  const WS_ICON = {
    search: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
    more: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    chevDown: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    chevRight: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    chevLeft: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    box: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h4l1.4 2.6h5.2L16 13h4"/><path d="M6.2 5h11.6l2.2 8v5.2A1.8 1.8 0 0 1 18.2 20H5.8A1.8 1.8 0 0 1 4 18.2V13z"/></svg>',
    folder: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M3 10h18"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
    org: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16"/><path d="M15 9h2a2 2 0 0 1 2 2v10M8 7h3M8 11h3M8 15h3M3 21h18"/></svg>',
    upload: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14"/></svg>',
    filter: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    file: '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
    image: '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    archive: '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><path d="M3 8h18V5a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1z"/><path d="M10 12h4"/></svg>',
    drawing: '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="4" r="1.5"/><path d="M12 5.5V9M6 21l5-12h2l5 12M8 16h8"/></svg>',
    cube: '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
  };
  const CARD_PAGE_SIZE = 24;
  const TYPE_FILTERS = [
    { value: 'all', label: '文件类型' },
    { value: 'image', label: '图片' },
    { value: 'pdf', label: 'PDF' },
    { value: 'office', label: '文档资料' },
    { value: 'archive', label: '压缩包' },
    { value: 'drawing', label: '图纸' },
    { value: 'model', label: '三维模型' },
    { value: 'other', label: '其他' },
  ];
  const SHARE_FILTERS = [
    { value: 'all', label: '共享状态' },
    { value: 'org', label: '已共享到组织空间' },
    { value: 'public', label: '已共享到公共区' },
    { value: 'unshared', label: '未共享' },
  ];
  const FILE_KIND_EXTS = {
    image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tif', 'tiff'],
    pdf: ['pdf'],
    office: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'rtf'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz'],
    drawing: ['dwg', 'dxf'],
    model: ['step', 'stp', 'igs', 'iges', 'brep', 'sldprt', 'sldasm', 'slddrw', 'prt', 'asm', 'catpart', 'catproduct', 'x_t', 'x_b', 'stl', 'obj', 'glb', 'gltf', 'fbx'],
  };
  const KIND_META = {
    image: { label: '图片', icon: WS_ICON.image },
    pdf: { label: 'PDF 文档', icon: WS_ICON.file },
    office: { label: '文档资料', icon: WS_ICON.file },
    archive: { label: '压缩包', icon: WS_ICON.archive },
    drawing: { label: 'CAD 图纸', icon: WS_ICON.drawing },
    model: { label: '三维模型', icon: WS_ICON.cube },
    other: { label: '文件', icon: WS_ICON.file },
  };
  const WS_IMAGE_PREVIEW_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
  const WS_TEXT_PREVIEW_EXTS = new Set(['txt', 'md', 'csv']);
  const WS_DRAG_MIME = 'application/x-pb-file-ids';

  function fmtTime(ts) {
    const n = Number(ts) || 0; if (!n) return '';
    const d = new Date(n); const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function targetLabel(it) { return it.target === 'org' ? '组织空间' : '公共共享区'; }
  function statusLabel(it) {
    if (it.expired || it.effectiveStatus === 'expired') return '已过期';
    return it.status === 'approved' ? '已共享' : it.status === 'pending' ? '待确认' : '已拒绝';
  }
  function scopeLabel(it) {
    if (it.scopeType === 'file') return '文件';
    if (it.scopeType === 'folder') return '分类';
    if (it.scopeType === 'workspace') return it.fileSpace === 'org' ? '组织工作区' : '个人工作区';
    if (it.scopeType === 'filesAll') return it.fileSpace === 'org' ? '全部组织文件' : '全部个人文件';
    if (it.scopeType === 'project') return '非标项目';
  if (it.scopeType === 'product') return '产品';
  if (it.scopeType === 'category') return '产品分类';
  if (it.scopeType === 'kb') return '知识资料';
  if (it.scopeType === 'kbCategory') return '知识库分类';
  if (it.scopeType === 'kbAll') return '全部知识库';
  return '全部产品';
}
  function levelLabel(it) { return LEVEL_LABEL[it.permissionLevel] || '可下载全部文件'; }

  function folderMap() {
    const m = new Map();
    S.folders.forEach((f) => m.set(f.id, f));
    return m;
  }
  function folderPath(id) {
    const m = folderMap(); const names = []; const seen = new Set();
    let cur = id ? m.get(id) : null;
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); names.unshift(cur.name || ''); cur = cur.parentId ? m.get(cur.parentId) : null; }
    return names.filter(Boolean).join(' / ');
  }
  function childrenOf(id) { return S.folders.filter((f) => String(f.parentId || '') === String(id || '')); }
  function subtreeIds(id) {
    const out = []; const stack = [id]; const seen = new Set();
    while (stack.length) {
      const x = stack.pop(); if (!x || seen.has(x)) continue; seen.add(x); out.push(x);
      childrenOf(x).forEach((c) => stack.push(c.id));
    }
    return out;
  }
  function isDescendant(candidateId, parentId) { return subtreeIds(parentId).indexOf(candidateId) >= 0; }
  function isUncategorizedFile(f) { return !f || !f.folderId || !findFolder(f.folderId); }
  function uncatCount() { return S.files.filter(isUncategorizedFile).length; }
  function filesOfCurrent() {
    if (!S.current) return S.files.slice();
    if (S.current === UNCAT) return S.files.filter(isUncategorizedFile);
    const ids = new Set(subtreeIds(S.current));
    return S.files.filter((f) => f.folderId && ids.has(f.folderId));
  }
  function fileCount(id) {
    if (!id) return S.files.length;
    const ids = new Set(subtreeIds(id));
    return S.files.filter((f) => f.folderId && ids.has(f.folderId)).length;
  }
  function childrenCount(id) { return childrenOf(id).length; }
  function findFolder(id) { return S.folders.find((f) => f.id === id) || null; }

  async function load(el) {
    PB = window.PB;
    const arr = await Promise.all([
      PB.api('/api/workspace?space=' + encodeURIComponent(SPACE)),
      PB.api('/api/shared/items?space=mine'),
      PB.api('/api/shared/context').catch(() => null),
    ]);
    S.ctx = Object.assign({}, arr[0] || {}, arr[2] || {});
    S.folders = (arr[0] && arr[0].folders) || [];
    S.files = (arr[0] && arr[0].files) || [];
    S.shares = arr[1] || [];
    if (S.current && S.current !== UNCAT && !findFolder(S.current)) S.current = '';
    if (!S.open.size) S.folders.filter((f) => !f.parentId).forEach((f) => S.open.add(f.id));
    const ids = new Set(S.files.map((f) => f.id));
    Array.from(S.selected).forEach((id) => { if (!ids.has(id)) S.selected.delete(id); });
    paint(el);
  }

  function canEditFiles() {
    return SPACE !== 'org' || window.PB_PERM?.orgSpace?.canEdit === true;
  }

  function canShareFiles() {
    return SPACE !== 'org' || window.PB_PERM?.actions?.share === true;
  }

  function treeHtml() {
    const q = String(S.catSearch || '').trim().toLowerCase();
    const keep = {};
    const forceOpen = {};
    if (q) {
      (function mark(list) {
        let any = false;
        (list || []).forEach((f) => {
          const self = String(f.name || '').toLowerCase().indexOf(q) >= 0;
          const childHit = mark(childrenOf(f.id));
          if (self || childHit) {
            keep[f.id] = true;
            if (childHit) forceOpen[f.id] = true;
            any = true;
          }
        });
        return any;
      })(childrenOf(''));
    }
    let html = '<div class="pb-cat-row is-sys is-root' + (S.current === '' ? ' is-active' : '') + '" data-ws-pick="">'
      + '<span class="pb-cat-twist is-empty"></span>'
      + '<span class="pb-cat-ico">' + WS_ICON.box + '</span>'
      + '<span class="pb-cat-name">全部文件</span>'
      + '<span class="pb-cat-count">' + S.files.length + '</span>'
      + '</div>'
      + '<div class="pb-cat-row is-sys' + (S.current === UNCAT ? ' is-active' : '') + '" data-ws-pick="' + UNCAT + '" title="尚未归入任何分类的文件">'
      + '<span class="pb-cat-twist is-empty"></span>'
      + '<span class="pb-cat-ico">' + WS_ICON.inbox + '</span>'
      + '<span class="pb-cat-name">未分类</span>'
      + '<span class="pb-cat-count">' + uncatCount() + '</span>'
      + '</div>';
    let matches = 0;
    function walk(list, depth) {
      return (list || []).map((f) => {
        if (q && !keep[f.id]) return '';
        matches += 1;
        const kids = childrenOf(f.id);
        const open = q ? !!forceOpen[f.id] : S.open.has(f.id);
        const pad = 5 + (depth - 1) * 18;
        let row = '<div class="pb-cat-row' + (depth === 1 ? ' is-root' : '') + (S.current === f.id ? ' is-active' : '') + '" data-ws-pick="' + esc(f.id) + '" style="padding-left:' + pad + 'px" title="' + esc(folderPath(f.id)) + '">'
          + (kids.length
            ? '<button type="button" class="pb-cat-twist" data-ws-toggle="' + esc(f.id) + '" title="展开/收起" aria-label="展开/收起">' + (open ? WS_ICON.chevDown : WS_ICON.chevRight) + '</button>'
            : '<span class="pb-cat-twist is-empty"></span>')
          + (depth > 1 ? '<span class="pb-cat-ico is-dot"></span>' : '<span class="pb-cat-ico">' + WS_ICON.folder + '</span>')
          + '<span class="pb-cat-name">' + esc(f.name || '') + '</span>'
          + '<span class="pb-cat-count">' + fileCount(f.id) + '</span>'
          + '<span class="pb-cat-acts"><button type="button" class="pb-cat-act" data-folder-menu="' + esc(f.id) + '" title="更多操作" aria-label="更多操作">' + WS_ICON.more + '</button></span>'
          + '</div>';
        if (kids.length && open) row += walk(kids, depth + 1);
        return row;
      }).join('');
    }
    html += '<div class="pb-cat-sep"></div>' + walk(childrenOf(''), 1);
    if (!S.folders.length) html += '<div class="pb-cat-empty">' + (canEditFiles() ? '尚无分类，点右上角 + 新建' : '暂无分类') + '</div>';
    else if (q && matches === 0) html += '<div class="pb-cat-empty">没有匹配的分类</div>';
    return html;
  }

  function fileRows() {
    const files = filesOfCurrent();
    if (!files.length) return '<div class="pb-text-3" style="padding:14px 0">该分类下暂无文件。</div>';
    return files.map((f) => {
      const path = folderPath(f.folderId);
      return '<div class="ws-row" data-file="' + esc(f.id) + '">'
        + (canEditFiles() ? '<input type="checkbox" class="ws-check" data-check-file="' + esc(f.id) + '"' + (S.selected.has(f.id) ? ' checked' : '') + ' title="选择文件" />' : '')
        + '<div class="ws-row-main"><b title="' + esc(f.name) + '">' + esc(f.name) + '</b><span>' + PB.fmtBytes(f.size) + ' · ' + esc(fmtTime(f.createdAt))
        + (path ? ' · ' + esc(path) : '') + '</span></div>'
        + '<div class="ws-row-actions">'
        + (canShareFiles() ? '<button class="pb-btn pb-btn-secondary pb-btn-sm" data-share-file="' + esc(f.id) + '">共享</button>' : '')
        + '<a class="pb-btn pb-btn-ghost pb-btn-sm" href="/api/workspace/files/' + encodeURIComponent(f.id) + '/download">下载</a>'
        + (canEditFiles() ? '<button class="pb-btn pb-btn-ghost pb-btn-sm ws-icon-btn" data-file-menu="' + esc(f.id) + '" title="更多操作">⋯</button>' : '')
        + '</div></div>';
    }).join('');
  }

  function batchHtml() {
    if (!S.selected.size || !canEditFiles()) return '';
    return '<div class="ws-batch"><span>已选 <b>' + S.selected.size + '</b> 项</span>'
      + '<button type="button" class="pb-btn pb-btn-primary pb-btn-sm" data-batch-share>共享所选</button>'
      + '<button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-batch-delete>删除</button>'
      + '<button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-batch-clear>取消</button></div>';
  }

  function shareRows() {
    if (!S.shares.length) return '<div class="pb-text-3" style="padding:10px 0">还没有共享记录。</div>';
    return S.shares.map((it) => '<div class="ws-row">'
      + '<div class="ws-row-main"><b>' + esc(it.title || it.scopeName || '') + '</b><span>'
      + esc(scopeLabel(it)) + ' · ' + esc(levelLabel(it)) + ' · ' + esc(targetLabel(it)) + ' · ' + esc(statusLabel(it))
      + (it.scopePath ? ' · ' + esc(it.scopePath) : '')
      + ' · ' + esc(fmtTime(it.createdAt)) + '</span></div>'
      + '<div class="ws-row-actions">'
      + '<button class="pb-btn pb-btn-ghost pb-btn-sm" data-view-share="' + esc(it.id) + '" data-scope="' + esc(it.scopeType) + '">查看</button>'
      + (it.ownerType === 'user' && S.ctx.org && !it.expired ? '<button class="pb-btn pb-btn-secondary pb-btn-sm" data-convert="' + esc(it.id) + '">转为组织共享</button>' : '')
      + '<button class="pb-btn pb-btn-ghost pb-btn-sm" data-del-share="' + esc(it.id) + '">撤销</button>'
      + '</div></div>').join('');
  }

  /* ---------------- 个人 / 组织文件卡片页（对齐组织空间产品管理布局） ---------------- */
  function fileExt(name) {
    const n = String(name || '');
    const i = n.lastIndexOf('.');
    return i > 0 ? n.slice(i + 1).toLowerCase() : '';
  }
  function fileKind(name) {
    const ext = fileExt(name);
    const keys = Object.keys(FILE_KIND_EXTS);
    for (let i = 0; i < keys.length; i += 1) {
      if (FILE_KIND_EXTS[keys[i]].indexOf(ext) >= 0) return keys[i];
    }
    return 'other';
  }
  function shareIsAlive(it) {
    if (!it || it.status === 'rejected') return false;
    if (it.expired || it.effectiveStatus === 'expired') return false;
    if (it.expiresAt && Number(it.expiresAt) < Date.now()) return false;
    return true;
  }
  function fileShareTargets(fileId) {
    const out = { org: false, pub: false, pending: false };
    (S.shares || []).forEach((it) => {
      if (!it || it.scopeType !== 'file' || String(it.scopeId || '') !== String(fileId) || !shareIsAlive(it)) return;
      if (it.status === 'approved') {
        if (it.target === 'org') out.org = true;
        else if (it.target === 'public') out.pub = true;
      } else if (it.status === 'pending') out.pending = true;
    });
    return out;
  }
  function fileShareState(f) {
    const t = fileShareTargets(f.id);
    if (t.org && t.pub) return { cls: 'is-green', dot: 'var(--pm-green)', label: '已共享 · 组织/公共' };
    if (t.org) return { cls: 'is-green', dot: 'var(--pm-green)', label: '已共享到组织空间' };
    if (t.pub) return { cls: 'is-green', dot: 'var(--pm-green)', label: '已共享到公共区' };
    if (t.pending) return { cls: 'is-blue', dot: 'var(--pm-blue)', label: '共享待确认' };
    return { cls: 'is-gray', dot: '#9aa5b4', label: '未共享' };
  }
  function filteredFiles() {
    let files = filesOfCurrent().slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    if (S.typeFilter !== 'all') files = files.filter((f) => fileKind(f.name) === S.typeFilter);
    if (S.shareFilter !== 'all') {
      files = files.filter((f) => {
        const t = fileShareTargets(f.id);
        if (S.shareFilter === 'org') return t.org;
        if (S.shareFilter === 'public') return t.pub;
        if (S.shareFilter === 'unshared') return !t.org && !t.pub && !t.pending;
        return true;
      });
    }
    return files;
  }
  function cardPageInfo() {
    const files = filteredFiles();
    const pages = Math.max(1, Math.ceil(files.length / CARD_PAGE_SIZE));
    if (!Number.isFinite(S.page) || S.page < 1) S.page = 1;
    if (S.page > pages) S.page = pages;
    const start = (S.page - 1) * CARD_PAGE_SIZE;
    return { files: files.slice(start, start + CARD_PAGE_SIZE), total: files.length, pages, page: S.page };
  }
  function pageNumbers(page, pages) {
    if (pages <= 7) {
      const out = [];
      for (let i = 1; i <= pages; i += 1) out.push(i);
      return out;
    }
    if (page <= 4) return [1, 2, 3, 4, 5, '…', pages];
    if (page >= pages - 3) return [1, '…', pages - 4, pages - 3, pages - 2, pages - 1, pages];
    return [1, '…', page - 1, page, page + 1, '…', pages];
  }
  function syncFileGridCols(el) {
    const grid = el && el.querySelector('#wsFileGrid');
    if (!grid) return;
    const width = grid.clientWidth || 0;
    let cols = 3;
    if (width >= 1400) cols = 4;
    else if (width >= 920) cols = 3;
    else if (width >= 600) cols = 2;
    else if (width > 0) cols = 1;
    grid.style.gridTemplateColumns = 'repeat(' + cols + ', minmax(0, 1fr))';
  }
  let cardResizeBound = false;
  function bindCardResize() {
    if (cardResizeBound) return;
    cardResizeBound = true;
    let timer = null;
    window.addEventListener('resize', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const root = document.querySelector('#pageBody .pb-products-page.ws-cardpage');
        if (root) syncFileGridCols(root);
      }, 120);
    });
  }
  function fileCardHtml(f) {
    const kind = fileKind(f.name);
    const meta = KIND_META[kind] || KIND_META.other;
    const ext = (fileExt(f.name) || '').toUpperCase();
    const folder = folderPath(f.folderId) || '未分类';
    const st = fileShareState(f);
    const checked = S.selected.has(f.id);
    const canEdit = canEditFiles();
    const canShare = canShareFiles();
    const canShareOrg = canShare && SPACE === 'personal' && !!(S.ctx && S.ctx.org);
    const cardTitle = (canEdit ? '拖拽到左侧分类可归类（可先勾选多个）；' : '') + '双击预览文件';
    let actions = '';
    if (canShareOrg) actions += '<button type="button" class="pb-prod-card-orgshare" data-share-org-file="' + esc(f.id) + '" title="共享到组织空间" aria-label="共享文件 ' + esc(f.name || '') + ' 到组织空间">' + WS_ICON.org + '</button>';
    if (canShare) actions += '<button type="button" class="pb-prod-card-share" data-share-file="' + esc(f.id) + '" title="共享文件" aria-label="共享文件 ' + esc(f.name || '') + '">' + WS_ICON.share + '</button>';
    if (canEdit) actions += '<button type="button" class="pb-prod-card-del" data-del-file="' + esc(f.id) + '" title="删除文件" aria-label="删除文件 ' + esc(f.name || '') + '">' + WS_ICON.trash + '</button>';
    return '<article class="pb-prod-card ws-file-card' + (checked ? ' is-checked' : '') + '" data-file="' + esc(f.id) + '"' + (canEdit ? ' draggable="true"' : '') + ' title="' + esc(cardTitle) + '">'
      + '<div class="pb-prod-card-thumb ws-file-thumb tone-' + kind + '">'
      + '<div class="ws-file-art" aria-hidden="true">' + meta.icon + '<b>' + esc(ext || meta.label) + '</b></div>'
      + (canEdit
        ? '<label class="pb-prod-card-check" data-cover-check title="选择文件">'
          + '<input type="checkbox" data-check-file="' + esc(f.id) + '"' + (checked ? ' checked' : '') + ' aria-label="选择 ' + esc(f.name || '') + '" />'
          + '<span class="pb-prod-check-ui"></span></label>'
        : '')
      + '<span class="pb-card-cat is-static" title="' + esc(folder) + '"><span class="cc-leaf">' + esc(folder) + '</span></span>'
      + '</div>'
      + '<div class="pb-prod-card-body">'
      + '<div class="pb-prod-card-titlerow">'
      + '<h3 class="pb-prod-card-title" title="' + esc(f.name || '') + '">' + esc(f.name || '未命名文件') + '</h3>'
      + (actions ? '<div class="pb-prod-card-actions">' + actions + '</div>' : '')
      + '</div>'
      + '<div class="pb-prod-card-meta"><span class="pb-prod-code">' + esc(PB.fmtBytes(f.size || 0)) + '</span></div>'
      + '<div class="pb-prod-source">' + esc(meta.label) + ' · 上传于 ' + esc(fmtTime(f.createdAt)) + '</div>'
      + '<div class="pb-prod-card-foot">'
      + '<span class="pb-prod-state ' + st.cls + '"><i style="background:' + st.dot + '"></i>' + esc(st.label) + '</span>'
      + '<a class="ws-file-download" href="/api/workspace/files/' + encodeURIComponent(f.id) + '/download" title="下载文件">' + WS_ICON.download + '下载</a>'
      + '</div>'
      + '</div>'
      + '</article>';
  }
  function syncSelectionUI(el) {
    if (!el) return;
    const count = S.selected.size;
    const countEl = el.querySelector('#wsSelectedCount');
    if (countEl) {
      countEl.textContent = '已选 ' + count + ' 个';
      countEl.classList.toggle('has-selection', count > 0);
    }
    ['data-ws-batch-share-org', 'data-ws-batch-share', 'data-ws-batch-delete', 'data-ws-batch-clear'].forEach((attr) => {
      Array.prototype.forEach.call(el.querySelectorAll('[' + attr + ']'), (b) => { b.disabled = count === 0; });
    });
    const checks = Array.prototype.slice.call(el.querySelectorAll('[data-check-file]'));
    const ids = checks.map((c) => c.getAttribute('data-check-file'));
    const all = ids.length > 0 && ids.every((id) => S.selected.has(id));
    const some = ids.some((id) => S.selected.has(id));
    const allBox = el.querySelector('[data-ws-check-all]');
    if (allBox) {
      allBox.checked = all;
      allBox.indeterminate = !all && some;
      allBox.disabled = ids.length === 0;
    }
    Array.prototype.forEach.call(el.querySelectorAll('.ws-file-card[data-file]'), (card) => {
      const c = card.querySelector('[data-check-file]');
      if (c) card.classList.toggle('is-checked', c.checked);
    });
  }
  function refreshCatTree(el) {
    const box = el && el.querySelector('#wsCatBody');
    if (box) box.innerHTML = treeHtml();
  }

  /* ---------------- 文件卡片拖拽归类 ---------------- */
  function fileDragIds(primaryId) {
    const ids = [];
    if (S.selected && S.selected.has(primaryId)) S.selected.forEach((id) => { if (id) ids.push(String(id)); });
    else if (primaryId) ids.push(String(primaryId));
    return ids.filter((id, i) => ids.indexOf(id) === i);
  }
  function removeFileDragGhost() {
    if (S.dragGhost && S.dragGhost.parentNode) S.dragGhost.parentNode.removeChild(S.dragGhost);
    S.dragGhost = null;
  }
  function makeFileDragGhost(count) {
    removeFileDragGhost();
    const g = document.createElement('div');
    g.className = 'pb-prod-drag-ghost';
    g.innerHTML = WS_ICON.folder + '<span>移动 ' + count + ' 个文件</span>';
    document.body.appendChild(g);
    S.dragGhost = g;
    return g;
  }
  function setFileDropRow(row) {
    const prev = S.dropRow;
    if (prev && prev !== row) prev.classList.remove('is-drop-target');
    if (row) row.classList.add('is-drop-target');
    S.dropRow = row || null;
  }
  function clearFileDropRow() { setFileDropRow(null); }
  function clearFileDragState(el) {
    const hadDrag = !!S.drag;
    if (el) {
      el.classList.remove('is-dragging-files');
      Array.prototype.forEach.call(el.querySelectorAll('.ws-file-card.is-dragging'), (c) => c.classList.remove('is-dragging'));
    }
    setFileDropRow(null);
    removeFileDragGhost();
    S.drag = null;
    if (hadDrag) S.lastDragEndAt = Date.now();
  }
  function fileTargetLabel(target) {
    if (target === UNCAT) return '未分类';
    return folderPath(target) || '目标分类';
  }
  async function moveFilesToFolder(el, ids, target) {
    if (!canEditFiles()) { PB.toast('当前账号没有编辑文件的权限', true); return; }
    if (S.moveBusy) { PB.toast('正在移动文件，请稍候', true); return; }
    const list = [];
    (ids || []).forEach((id) => {
      id = String(id || '');
      if (id && list.indexOf(id) < 0) list.push(id);
    });
    if (!list.length) return;
    const folderId = target === UNCAT ? null : String(target || '');
    if (folderId && !findFolder(folderId)) { PB.toast('目标分类不存在，请刷新后重试', true); return; }
    const targetName = fileTargetLabel(target);
    S.moveBusy = true;
    if (el) el.classList.add('is-moving-files');
    try {
      const res = await PB.api('/api/workspace/files/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: list, folderId, space: SPACE }),
      });
      const moved = Number(res && res.moved != null ? res.moved : list.length) || 0;
      if (moved) {
        list.forEach((id) => S.selected.delete(id));
        await load(el);
        PB.toast('已移动 ' + moved + ' 个文件到「' + targetName + '」', false);
      } else {
        PB.toast('所选文件已在「' + targetName + '」中', false);
      }
    } catch (e) {
      PB.toast('移动失败：' + ((e && e.message) || e), true);
    } finally {
      S.moveBusy = false;
      if (el && el.isConnected) el.classList.remove('is-moving-files');
    }
  }

  /* ---------------- 文件双击预览 ---------------- */
  function filePreviewType(f) {
    const ext = fileExt(f && f.name);
    if (WS_IMAGE_PREVIEW_EXTS.has(ext)) return 'image';
    if (ext === 'pdf') return 'pdf';
    if (WS_TEXT_PREVIEW_EXTS.has(ext)) return 'text';
    return '';
  }
  function downloadWorkspaceFile(f) {
    if (!f) return;
    const a = document.createElement('a');
    a.href = '/api/workspace/files/' + encodeURIComponent(f.id) + '/download';
    a.download = f.name || '';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { a.remove(); } catch (e) { /* ignore */ } }, 0);
  }
  function openFilePreview(f) {
    if (!f) return;
    const kind = fileKind(f.name);
    const meta = KIND_META[kind] || KIND_META.other;
    const ext = (fileExt(f.name) || '').toUpperCase();
    const folder = folderPath(f.folderId) || '未分类';
    const ptype = filePreviewType(f);
    const inlineUrl = '/api/workspace/files/' + encodeURIComponent(f.id) + '/download?inline=1';
    let stage = '';
    if (ptype === 'image') {
      stage = '<div class="ws-file-preview-stage"><img src="' + inlineUrl + '" alt="' + esc(f.name || '文件预览') + '" /></div>';
    } else if (ptype === 'pdf' || ptype === 'text') {
      stage = '<div class="ws-file-preview-stage is-frame"><iframe class="ws-file-preview-frame" src="' + inlineUrl + '" title="' + esc(f.name || '文件预览') + '"></iframe></div>';
    } else {
      stage = '<div class="ws-file-preview-fallback"><div class="ws-file-preview-ico">' + meta.icon + '</div><b>' + esc(f.name || '未命名文件') + '</b>'
        + '<div>该文件类型暂不支持在线预览，可下载后查看。</div></div>';
    }
    const rows = [
      ['文件名', f.name || '未命名文件'],
      ['文件类型', meta.label + (ext ? ' · ' + ext : '')],
      ['文件大小', PB.fmtBytes(f.size || 0)],
      ['所在分类', folder],
      ['上传时间', fmtTime(f.createdAt)],
      ['共享状态', fileShareState(f).label],
    ];
    const metaHtml = '<div class="ws-file-preview-meta">' + rows.map((r) => '<div><b>' + esc(r[0]) + '</b><span>' + esc(r[1]) + '</span></div>').join('') + '</div>';
    const body = '<div class="ws-file-preview">' + stage + metaHtml + '</div>';
    PB.openModal({
      title: '文件预览',
      body,
      wide: true,
      footer: [
        { text: '下载文件', cls: 'pb-btn pb-btn-secondary', onClick: () => downloadWorkspaceFile(f) },
        { text: '关闭', cls: 'pb-btn pb-btn-primary', onClick: () => PB.closeModal() },
      ],
    });
  }

  function paint(el) {
    const isOrg = SPACE === 'org';
    if (isOrg && !S.ctx.org) {
      el.innerHTML = '<div class="pb-page-body ws-page"><div class="pb-page-head"><div><div class="pb-page-title">组织空间文件</div>'
        + '<div class="pb-page-sub">组织文件仅本组织成员可见</div></div></div>'
        + '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">🏢</div><div>当前未选择组织</div>'
        + '<div class="pb-text-3" style="margin-top:6px">请先在「我的组织」创建或加入组织，并切换为当前组织</div></div></div></div>';
      return;
    }
    const isUncat = S.current === UNCAT;
    const cur = (S.current && !isUncat) ? findFolder(S.current) : null;
    const info = cardPageInfo();
    const canEdit = canEditFiles();
    const canShare = canShareFiles();
    const canShareOrg = canShare && !isOrg && !!(S.ctx && S.ctx.org);
    const canCreateProduct = SPACE === 'personal' && window.PB_PERM?.actions?.createProduct === true;
    const pageTitle = isUncat ? '未分类' : (cur ? folderPath(cur.id) : '全部文件');
    const descHtml = esc(isOrg ? '组织文件独立存放，仅本组织成员可见' : '个人文件独立存放，可共享分类、文件或整个工作区')
      + (S.ctx.org ? ' · 当前组织：' + esc(S.ctx.org.name) : (isOrg ? '' : ' · 个人身份'));
    let actions = '';
    if (canShare) actions += '<button type="button" class="pb-prod-btn is-secondary" data-share-workspace title="共享整个工作区">' + WS_ICON.share + '共享工作区</button>';
    if (canShareOrg) actions += '<button type="button" class="pb-prod-btn is-secondary" data-share-workspace-org title="共享整个工作区到组织空间">' + WS_ICON.org + '共享到组织空间</button>';
    if (canEdit) actions += '<button type="button" class="pb-prod-btn is-secondary" data-new-folder title="' + (isUncat ? '新建顶级分类' : '在当前分类下新建分类') + '">' + WS_ICON.plus + '新建分类</button>';
    if (canCreateProduct) {
      actions += '<button type="button" class="pb-prod-btn is-primary" data-ws-new-product title="新建产品（与组织空间的新建产品一致）">' + WS_ICON.plus + '新建产品</button>';
    } else if (canEdit) {
      actions += '<button type="button" class="pb-prod-btn is-primary" data-upload title="上传文件到当前分类">' + WS_ICON.upload + '上传文件</button>';
    }
    const typeOptions = TYPE_FILTERS.map((x) => '<option value="' + esc(x.value) + '"' + (S.typeFilter === x.value ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('');
    const shareOptions = SHARE_FILTERS.map((x) => '<option value="' + esc(x.value) + '"' + (S.shareFilter === x.value ? ' selected' : '') + '>' + esc(x.label) + '</option>').join('');
    let bulkHtml = '';
    if (canEdit || canShare) {
      bulkHtml = '<div class="pb-prod-bulkbar" id="wsBulkbar">'
        + '<span class="pb-prod-selected" id="wsSelectedCount">已选 0 个</span>'
        + (canShareOrg ? '<button type="button" class="pb-prod-bulk-btn is-primary" data-ws-batch-share-org disabled>' + WS_ICON.org + '<span>共享到组织空间</span></button>' : '')
        + (canShare ? '<button type="button" class="pb-prod-bulk-btn' + (canShareOrg ? '' : ' is-primary') + '" data-ws-batch-share disabled>' + WS_ICON.share + '<span>共享所选</span></button>' : '')
        + (canEdit ? '<button type="button" class="pb-prod-bulk-btn" data-ws-batch-delete disabled>' + WS_ICON.trash + '<span>删除</span></button>' : '')
        + (canEdit ? '<button type="button" class="pb-prod-bulk-btn" data-ws-batch-clear disabled><span>取消</span></button>' : '')
        + '</div>';
    }
    const baseFiles = filesOfCurrent();
    const filtersOn = S.typeFilter !== 'all' || S.shareFilter !== 'all';
    let listHtml = '';
    if (!info.files.length) {
      const filteredEmpty = filtersOn && baseFiles.length > 0;
      listHtml = '<div class="pb-empty pb-prod-empty"><div class="ico">' + (filteredEmpty ? '🔍' : '📄') + '</div><div>'
        + (filteredEmpty ? '没有符合筛选条件的文件' : '该分类下暂无文件。') + '</div>'
        + (filteredEmpty ? '<div class="pb-mt-16"><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-ws-clear-filters>清除筛选</button></div>' : '')
        + '</div>';
    } else {
      const pageBtns = pageNumbers(info.page, info.pages).map((n) => {
        if (n === '…') return '<span class="pb-prod-page-ellipsis">…</span>';
        return '<button type="button" class="pb-prod-page-btn' + (n === info.page ? ' is-current' : '') + '" data-ws-page="' + n + '"' + (n === info.page ? ' aria-current="page"' : '') + '>' + n + '</button>';
      }).join('');
      listHtml = '<div class="pb-prod-grid ws-file-grid" id="wsFileGrid">' + info.files.map(fileCardHtml).join('') + '</div>'
        + '<div class="pb-prod-pager">'
        + '<div class="pb-prod-pager-info">共 <b>' + info.total + '</b> 个文件<i>·</i>每页 ' + CARD_PAGE_SIZE + ' 项</div>'
        + '<div class="pb-prod-pager-btns">'
        + '<button type="button" class="pb-prod-page-arrow" data-ws-page="' + (info.page - 1) + '"' + (info.page <= 1 ? ' disabled' : '') + ' aria-label="上一页">' + WS_ICON.chevLeft + '</button>'
        + pageBtns
        + '<button type="button" class="pb-prod-page-arrow" data-ws-page="' + (info.page + 1) + '"' + (info.page >= info.pages ? ' disabled' : '') + ' aria-label="下一页">' + WS_ICON.chevRight + '</button>'
        + '</div></div>';
    }
    const catMenuTitle = (SPACE === 'personal' && canEdit && canCreateProduct) ? '更多操作（含上传文件）' : '更多操作';
    const catMenuBtn = (canShare || canEdit)
      ? '<button type="button" class="pb-prod-cat-icon" data-ws-root-menu title="' + catMenuTitle + '" aria-label="更多操作">' + WS_ICON.more + '</button>'
      : '';
    const catPlusBtn = canEdit
      ? '<button type="button" class="pb-prod-cat-icon" data-ws-new-root title="新建顶级分类" aria-label="新建顶级分类">' + WS_ICON.plus + '</button>'
      : '';
    el.innerHTML = '<div class="pb-products-page ws-cardpage">'
      + '<div class="pb-prod-head">'
      + '<div class="pb-prod-head-copy">'
      + '<h1 class="pb-prod-title">' + (isOrg ? '组织空间文件' : '个人工作区') + '</h1>'
      + '<div class="pb-prod-sub"><span>' + S.folders.length + '</span> 个分类<i class="pb-prod-sep"></i><span>' + S.files.length + '</span> 个文件<i class="pb-prod-sep"></i><span>' + descHtml + '</span></div>'
      + '</div>'
      + '<div class="pb-prod-head-actions">' + actions + '</div>'
      + '</div>'
      + '<div class="pb-prod-layout">'
      + '<aside class="pb-prod-cats" id="wsCatPanel">'
      + '<div class="pb-prod-cats-head">'
      + '<div class="pb-prod-cats-title">文件分类 <span class="pb-prod-cats-total" id="wsCatTotal">' + S.folders.length + '</span></div>'
      + '<div class="pb-prod-cats-actions">' + catPlusBtn + catMenuBtn + '</div>'
      + '</div>'
      + '<div class="pb-prod-cats-search">' + WS_ICON.search + '<input type="text" id="wsCatSearch" value="' + esc(S.catSearch) + '" placeholder="搜索分类" autocomplete="off" /></div>'
      + '<div class="pb-prod-cat-tree" id="wsCatBody">' + treeHtml() + '</div>'
      + '<div class="pb-prod-cat-foot" id="wsCatFoot"><div class="pb-prod-cat-stats"><b>' + S.folders.length + '</b> 个分类<i>·</i><b>' + S.files.length + '</b> 个文件</div></div>'
      + '</aside>'
      + '<div class="pb-prod-main">'
      + '<div class="pb-prod-toolbar">'
      + '<div class="pb-prod-toolbar-left">'
      + '<h2 class="pb-prod-list-title" id="wsListTitle">' + esc(pageTitle) + '</h2>'
      + '<span class="pb-prod-total" id="wsFileTotal">' + info.total + ' 个</span>'
      + (canEdit ? '<label class="pb-prod-select-all"><input type="checkbox" data-ws-check-all />全选本页</label>' : '')
      + bulkHtml
      + '</div>'
      + '<div class="pb-prod-filters">'
      + '<label class="pb-prod-select-wrap"><select id="wsTypeFilter" aria-label="按文件类型筛选">' + typeOptions + '</select><span class="pb-prod-select-chev">' + WS_ICON.chevDown + '</span></label>'
      + '<label class="pb-prod-select-wrap"><select id="wsShareFilter" aria-label="按共享状态筛选">' + shareOptions + '</select><span class="pb-prod-select-chev">' + WS_ICON.chevDown + '</span></label>'
      + '<button type="button" class="pb-prod-filter-btn" data-ws-clear-filters title="清除搜索与筛选" aria-label="清除搜索与筛选">' + WS_ICON.filter + '</button>'
      + '</div></div>'
      + '<div class="pb-prod-list" id="wsFileList">' + listHtml + '</div>'
      + '</div></div>'
      + '<section class="ws-share-panel"><div class="ws-share-head"><h3>我的共享</h3><span>共享等级 · 目标空间 · 状态</span></div>' + shareRows() + '</section>'
      + '<input type="file" id="wsUploadInput" style="display:none" />'
      + '</div>';
    bind(el);
    bindCardResize();
    syncFileGridCols(el);
    syncSelectionUI(el);
  }

  function closeMenu() {
    if (menuEl && menuEl.parentNode) menuEl.parentNode.removeChild(menuEl);
    menuEl = null;
  }
  function showMenu(anchor, items) {
    closeMenu();
    const m = document.createElement('div');
    m.className = 'ws-menu';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ws-menu-item' + (it.danger ? ' is-danger' : '');
      b.textContent = it.label;
      b.addEventListener('click', (ev) => { ev.stopPropagation(); closeMenu(); it.onClick(); });
      m.appendChild(b);
    });
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    const width = 176;
    m.style.top = Math.min(window.innerHeight - 12, r.bottom + 6) + 'px';
    m.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, r.right - width)) + 'px';
    menuEl = m;
    setTimeout(() => {
      const onDoc = (ev) => {
        if (menuEl && !menuEl.contains(ev.target)) { closeMenu(); document.removeEventListener('click', onDoc, true); }
      };
      document.addEventListener('click', onDoc, true);
    }, 0);
  }

  function bind(el) {
    const root = el.querySelector('.pb-products-page.ws-cardpage') || el;
    const input = document.getElementById('wsUploadInput');
    if (input) {
      Array.prototype.forEach.call(el.querySelectorAll('[data-upload]'), (b) => b.addEventListener('click', () => input.click()));
      input.addEventListener('change', async () => {
        const f = input.files && input.files[0]; if (!f) return;
        try {
          await PB.upload('/api/workspace/files?space=' + encodeURIComponent(SPACE) + (S.current && S.current !== UNCAT ? '&folderId=' + encodeURIComponent(S.current) : ''), f);
          PB.toast('文件已上传', false); await load(el);
        } catch (e) { PB.toast((e && e.message) || '上传失败', true); }
        input.value = '';
      });
    }
    Array.prototype.forEach.call(el.querySelectorAll('[data-new-folder]'), (b) => b.addEventListener('click', () => newFolder(el, S.current === UNCAT ? '' : S.current)));
    const newRoot = el.querySelector('[data-ws-new-root]');
    if (newRoot) newRoot.addEventListener('click', () => newFolder(el, ''));
    const shareWs = el.querySelector('[data-share-workspace]');
    if (shareWs) shareWs.addEventListener('click', () => shareWorkspace(el));
    const shareWsOrg = el.querySelector('[data-share-workspace-org]');
    if (shareWsOrg) shareWsOrg.addEventListener('click', () => shareWorkspace(el, 'org'));
    const newProductBtn = el.querySelector('[data-ws-new-product]');
    if (newProductBtn) newProductBtn.addEventListener('click', () => { void createProductFromWorkspace(newProductBtn); });
    const rootMenu = el.querySelector('[data-ws-root-menu]');
    if (rootMenu) rootMenu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const items = [
        { label: '共享整个工作区', onClick: () => shareWorkspace(el) },
        { label: '共享全部文件', onClick: () => openShare(el, { scopeType: 'filesAll', fileSpace: SPACE }) },
      ];
      if (SPACE === 'personal' && S.ctx.org) items.push({ label: '共享到组织空间', onClick: () => shareWorkspace(el, 'org') });
      if (SPACE === 'personal' && canEditFiles() && window.PB_PERM?.actions?.createProduct === true) {
        items.push({ label: '上传文件', onClick: () => { const up = document.getElementById('wsUploadInput'); if (up) up.click(); } });
      }
      if (canEditFiles()) items.push({ label: '新建顶级分类', onClick: () => newFolder(el, '') });
      showMenu(rootMenu, items);
    });
    const catSearch = el.querySelector('#wsCatSearch');
    if (catSearch) catSearch.addEventListener('input', () => {
      S.catSearch = catSearch.value || '';
      refreshCatTree(el);
    });
    const catBody = el.querySelector('#wsCatBody');
    if (catBody) catBody.addEventListener('click', (ev) => {
      const t = ev.target;
      if (S.lastDragEndAt && Date.now() - S.lastDragEndAt < 260 && t.closest('.pb-cat-row')) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      const toggle = t.closest('[data-ws-toggle]');
      if (toggle) {
        ev.stopPropagation();
        const id = toggle.getAttribute('data-ws-toggle');
        if (S.open.has(id)) S.open.delete(id); else S.open.add(id);
        refreshCatTree(el);
        return;
      }
      const menuBtn = t.closest('[data-folder-menu]');
      if (menuBtn) {
        ev.stopPropagation();
        const id = menuBtn.getAttribute('data-folder-menu');
        const f = findFolder(id); if (!f) return;
        const items = [];
        if (canShareFiles()) items.push({ label: '共享此分类', onClick: () => openShare(el, { scopeType: 'folder', scopeId: id, scopeName: f.name }) });
        if (canEditFiles()) {
          items.push({ label: '新建子分类', onClick: () => newFolder(el, id) });
          items.push({ label: '重命名', onClick: () => renameFolder(el, f) });
          items.push({ label: '移动', onClick: () => moveFolder(el, f) });
          items.push({ label: '删除', danger: true, onClick: () => delFolder(el, f) });
        }
        if (items.length) showMenu(menuBtn, items);
        return;
      }
      const pick = t.closest('[data-ws-pick]');
      if (pick) {
        const id = pick.getAttribute('data-ws-pick') || '';
        S.current = id;
        S.page = 1;
        S.selected.clear();
        paint(el);
      }
    });
    const typeFilter = el.querySelector('#wsTypeFilter');
    if (typeFilter) typeFilter.addEventListener('change', () => {
      S.typeFilter = typeFilter.value || 'all';
      S.page = 1;
      S.selected.clear();
      paint(el);
    });
    const shareFilter = el.querySelector('#wsShareFilter');
    if (shareFilter) shareFilter.addEventListener('change', () => {
      S.shareFilter = shareFilter.value || 'all';
      S.page = 1;
      S.selected.clear();
      paint(el);
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-ws-clear-filters]'), (b) => b.addEventListener('click', () => {
      S.typeFilter = 'all';
      S.shareFilter = 'all';
      S.catSearch = '';
      S.page = 1;
      S.selected.clear();
      paint(el);
    }));
    const allBox = el.querySelector('[data-ws-check-all]');
    if (allBox) allBox.addEventListener('change', () => {
      const checks = Array.prototype.slice.call(el.querySelectorAll('[data-check-file]'));
      checks.forEach((c) => {
        c.checked = allBox.checked;
        const id = c.getAttribute('data-check-file');
        if (allBox.checked) S.selected.add(id); else S.selected.delete(id);
      });
      syncSelectionUI(el);
    });
    const fileList = el.querySelector('#wsFileList');
    if (fileList) {
      fileList.addEventListener('change', (ev) => {
        const t = ev.target;
        if (!t || !t.matches('[data-check-file]')) return;
        const id = t.getAttribute('data-check-file');
        if (t.checked) S.selected.add(id); else S.selected.delete(id);
        syncSelectionUI(el);
      });
      fileList.addEventListener('click', (ev) => {
        const t = ev.target;
        if (S.lastDragEndAt && Date.now() - S.lastDragEndAt < 260) return;
        const orgBtn = t.closest('[data-share-org-file]');
        if (orgBtn) {
          ev.preventDefault(); ev.stopPropagation();
          const id = orgBtn.getAttribute('data-share-org-file');
          const f = S.files.find((x) => x.id === id);
          if (f) openShare(el, { scopeType: 'file', scopeId: id, scopeName: f.name, target: 'org' });
          return;
        }
        const shareBtn = t.closest('[data-share-file]');
        if (shareBtn) {
          ev.preventDefault(); ev.stopPropagation();
          const id = shareBtn.getAttribute('data-share-file');
          const f = S.files.find((x) => x.id === id);
          if (f) openShare(el, { scopeType: 'file', scopeId: id, scopeName: f.name });
          return;
        }
        const delBtn = t.closest('[data-del-file]');
        if (delBtn) {
          ev.preventDefault(); ev.stopPropagation();
          const id = delBtn.getAttribute('data-del-file');
          const f = S.files.find((x) => x.id === id);
          if (f) delFile(el, f);
        }
      });
      fileList.addEventListener('dblclick', (ev) => {
        const t = ev.target;
        if (!t || !t.closest) return;
        if (t.closest('input,button,a,label,[data-cover-check],.ws-file-download')) return;
        const card = t.closest('.ws-file-card[data-file]');
        if (!card) return;
        ev.preventDefault();
        const f = S.files.find((x) => x.id === card.getAttribute('data-file'));
        if (f) openFilePreview(f);
      });
    }
    root.addEventListener('dragstart', (ev) => {
      const t = ev.target;
      if (!t || !t.closest) return;
      const card = t.closest('.ws-file-card[data-file]');
      if (!card) return;
      if (!canEditFiles() || S.moveBusy || S.drag) { ev.preventDefault(); return; }
      if (t.closest('input,button,a,label,[data-cover-check],.ws-file-download')) { ev.preventDefault(); return; }
      const id = card.getAttribute('data-file');
      const ids = fileDragIds(id);
      if (!ids.length) { ev.preventDefault(); return; }
      closeMenu();
      clearFileDragState(root);
      S.drag = { ids, primaryId: id };
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'move';
        try { ev.dataTransfer.setData('text/plain', ids.join(',')); } catch (e) { /* ignore */ }
        try { ev.dataTransfer.setData(WS_DRAG_MIME, ids.join(',')); } catch (e) { /* ignore */ }
        const ghost = makeFileDragGhost(ids.length);
        try { ev.dataTransfer.setDragImage(ghost, 18, 18); } catch (e) { /* ignore */ }
      } else {
        makeFileDragGhost(ids.length);
      }
      root.classList.add('is-dragging-files');
      Array.prototype.forEach.call(root.querySelectorAll('.ws-file-card[data-file]'), (c) => {
        if (ids.indexOf(c.getAttribute('data-file')) >= 0) c.classList.add('is-dragging');
      });
      clearFileDropRow();
    });
    root.addEventListener('dragover', (ev) => {
      if (!S.drag) return;
      const t = ev.target;
      const row = t && t.closest ? t.closest('.pb-cat-row[data-ws-pick]') : null;
      const target = row ? row.getAttribute('data-ws-pick') || '' : '';
      if (!row || !target) { clearFileDropRow(); return; }
      ev.preventDefault();
      if (ev.dataTransfer) { try { ev.dataTransfer.dropEffect = 'move'; } catch (e) { /* ignore */ } }
      setFileDropRow(row);
    });
    root.addEventListener('dragleave', (ev) => {
      if (!S.drag) return;
      const t = ev.target;
      const row = t && t.closest ? t.closest('.pb-cat-row[data-ws-pick]') : null;
      if (!row || S.dropRow !== row) return;
      const related = ev.relatedTarget;
      if (related && row.contains(related)) return;
      clearFileDropRow();
    });
    root.addEventListener('drop', (ev) => {
      if (!S.drag) return;
      const t = ev.target;
      const row = t && t.closest ? t.closest('.pb-cat-row[data-ws-pick]') : null;
      const target = row ? row.getAttribute('data-ws-pick') || '' : '';
      if (!row || !target) { clearFileDropRow(); return; }
      ev.preventDefault();
      ev.stopPropagation();
      const ids = S.drag.ids.slice();
      clearFileDragState(root);
      void moveFilesToFolder(el, ids, target);
    });
    root.addEventListener('dragend', () => { clearFileDragState(root); });
    const pager = el.querySelector('.pb-prod-pager');
    if (pager) pager.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-ws-page]');
      if (!b || b.disabled) return;
      const n = Number(b.getAttribute('data-ws-page')) || 1;
      const max = cardPageInfo().pages;
      if (n < 1 || n > max) return;
      S.page = n;
      S.selected.clear();
      paint(el);
    });
    const bShareOrg = el.querySelector('[data-ws-batch-share-org]');
    if (bShareOrg) bShareOrg.addEventListener('click', () => batchShare(el, 'org'));
    const bShare = el.querySelector('[data-ws-batch-share]');
    if (bShare) bShare.addEventListener('click', () => batchShare(el));
    const bDel = el.querySelector('[data-ws-batch-delete]');
    if (bDel) bDel.addEventListener('click', () => batchDelete(el));
    const bClear = el.querySelector('[data-ws-batch-clear]');
    if (bClear) bClear.addEventListener('click', () => {
      S.selected.clear();
      Array.prototype.forEach.call(el.querySelectorAll('[data-check-file]'), (c) => { c.checked = false; });
      syncSelectionUI(el);
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-del-share]'), (b) => b.addEventListener('click', async () => {
      if (!window.confirm('确定撤销该共享吗？撤销后其他人立即不可见。')) return;
      try { await PB.api('/api/shared/items/' + encodeURIComponent(b.getAttribute('data-del-share')), { method: 'DELETE' }); await load(el); }
      catch (e) { PB.toast((e && e.message) || '撤销失败', true); }
    }));
    Array.prototype.forEach.call(el.querySelectorAll('[data-view-share]'), (b) => b.addEventListener('click', () => {
      const open = typeof PB.openShare === 'function' ? PB.openShare : PB.openSharedDetail;
      open(b.getAttribute('data-view-share'), b.getAttribute('data-scope'), SPACE === 'org' ? 'orgfiles' : 'myfiles');
    }));
    Array.prototype.forEach.call(el.querySelectorAll('[data-convert]'), (b) => {
      b.addEventListener('click', () => {
        const it = S.shares.find((x) => x.id === b.getAttribute('data-convert'));
        if (it) openShare(el, { mode: 'convert', item: it });
      });
    });
  }

  function openShare(el, opts) {
    PB.openShareModal(Object.assign({
      fileSpace: SPACE,
      ownerType: SPACE === 'org' ? 'org' : 'user',
      target: SPACE === 'org' ? 'org' : 'public',
      onDone: () => load(el),
    }, opts || {}));
  }

  function shareWorkspace(el, target) {
    const opts = { scopeType: 'workspace', fileSpace: SPACE };
    if (target) opts.target = target;
    openShare(el, opts);
  }

  function batchShare(el, target) {
    const list = Array.from(S.selected).map((id) => {
      const f = S.files.find((x) => x.id === id);
      return { scopeType: 'file', scopeId: id, name: f ? f.name : id };
    });
    if (!list.length) return;
    const opts = { batch: list, scopeType: 'file', scopeId: list[0].scopeId };
    if (target) opts.target = target;
    openShare(el, opts);
  }

  /** 个人工作区右上角的「新建产品」：与组织空间产品管理页的新建产品保持一致，创建后直接进入编辑工作台。 */
  async function createProductFromWorkspace(btn) {
    if (creatingProduct) return;
    creatingProduct = true;
    if (btn) btn.disabled = true;
    try {
      const res = await PB.api('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '未命名产品', modelCode: 'NEW-' + (Date.now() % 10000) }),
      });
      const id = res && (res.id || (res.data && res.data.id));
      if (!id) throw new Error('新建产品接口返回缺少产品 ID');
      PB.toast('已创建新产品草稿');
      if (typeof PB.enterWorkbench === 'function') await PB.enterWorkbench(id);
      else throw new Error('产品编辑工作台未加载，请刷新后重试');
    } catch (e) {
      if (e && e.status === 404) PB.toast('新建产品接口尚未就绪，请稍后重试', true);
      else PB.toast(e && e.message ? e.message : '新建产品失败', true);
    } finally {
      creatingProduct = false;
      if (btn && btn.isConnected) btn.disabled = false;
    }
  }

  function newFolder(el, parentId) {
    const parentOptions = ['<option value="">（顶级分类）</option>'].concat(S.folders.map((f) =>
      '<option value="' + esc(f.id) + '"' + (String(f.id) === String(parentId || '') ? ' selected' : '') + '>' + esc(folderPath(f.id)) + '</option>')).join('');
    PB.openModal({
      title: '新建分类',
      body: '<div class="shared-form"><div class="shared-form-row"><label>分类名称</label><input id="wsFolderName" maxlength="60" placeholder="例如：2026 年新资料" /></div>'
        + '<div class="shared-form-row"><label>上级分类</label><select id="wsFolderParent">' + parentOptions + '</select></div>'
        + '<div class="pb-text-3" style="font-size:12px">同一上级下分类名称不可重复；分类最多建议 3 级。</div></div>',
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => PB.closeModal() },
        { text: '创建', cls: 'pb-btn pb-btn-primary', onClick: async () => {
          const name = (document.getElementById('wsFolderName') || {}).value || '';
          const pid = (document.getElementById('wsFolderParent') || {}).value || '';
          if (!String(name).trim()) { PB.toast('请输入分类名称', true); return; }
          try {
            await PB.api('/api/workspace/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: String(name).trim(), space: SPACE, parentId: pid || null }) });
            PB.closeModal();
            if (pid) S.open.add(pid);
            await load(el);
            PB.toast('分类已创建', false);
          } catch (e) { PB.toast((e && e.message) || '创建失败', true); }
        } },
      ],
    });
    setTimeout(() => { const n = document.getElementById('wsFolderName'); if (n) n.focus(); }, 40);
  }

  function renameFolder(el, folder) {
    PB.openModal({
      title: '重命名分类',
      body: '<div class="shared-form"><div class="shared-form-row"><label>分类名称</label><input id="wsFolderName" maxlength="60" value="' + esc(folder.name) + '" /></div></div>',
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => PB.closeModal() },
        { text: '保存', cls: 'pb-btn pb-btn-primary', onClick: async () => {
          const name = String((document.getElementById('wsFolderName') || {}).value || '').trim();
          if (!name) { PB.toast('请输入分类名称', true); return; }
          try {
            await PB.api('/api/workspace/folders/' + encodeURIComponent(folder.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
            PB.closeModal(); await load(el); PB.toast('已重命名', false);
          } catch (e) { PB.toast((e && e.message) || '重命名失败', true); }
        } },
      ],
    });
    setTimeout(() => { const n = document.getElementById('wsFolderName'); if (n) { n.focus(); n.select(); } }, 40);
  }

  function moveFolder(el, folder) {
    const blocked = new Set(subtreeIds(folder.id));
    const options = ['<option value="">（顶级分类）</option>'].concat(S.folders.filter((f) => !blocked.has(f.id)).map((f) =>
      '<option value="' + esc(f.id) + '"' + (String(f.id) === String(folder.parentId || '') ? ' selected' : '') + '>' + esc(folderPath(f.id)) + '</option>')).join('');
    PB.openModal({
      title: '移动分类',
      body: '<div class="shared-form"><div class="shared-form-row"><label>移动到</label><select id="wsFolderParent">' + options + '</select></div>'
        + '<div class="pb-text-3" style="font-size:12px">分类不能移动到自身或自己的子分类下；移动后共享关系随分类走。</div></div>',
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => PB.closeModal() },
        { text: '移动', cls: 'pb-btn pb-btn-primary', onClick: async () => {
          const pid = (document.getElementById('wsFolderParent') || {}).value || '';
          try {
            await PB.api('/api/workspace/folders/' + encodeURIComponent(folder.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parentId: pid || null }) });
            PB.closeModal(); if (pid) S.open.add(pid); await load(el); PB.toast('已移动', false);
          } catch (e) { PB.toast((e && e.message) || '移动失败', true); }
        } },
      ],
    });
  }

  async function delFolder(el, folder) {
    if (!window.confirm('删除分类「' + folder.name + '」？分类下必须没有子分类和文件；正在共享的分类需先撤销共享。')) return;
    try {
      await PB.api('/api/workspace/folders/' + encodeURIComponent(folder.id), { method: 'DELETE' });
      if (S.current === folder.id) S.current = '';
      await load(el); PB.toast('分类已删除', false);
    } catch (e) { PB.toast((e && e.message) || '删除失败', true); }
  }

  async function delFile(el, file) {
    if (!window.confirm('删除文件「' + file.name + '」？引用该文件的共享会被一并删除。')) return;
    try {
      await PB.api('/api/workspace/files/' + encodeURIComponent(file.id), { method: 'DELETE' });
      S.selected.delete(file.id);
      await load(el); PB.toast('文件已删除', false);
    } catch (e) { PB.toast((e && e.message) || '删除失败', true); }
  }

  async function batchDelete(el) {
    if (!S.selected.size) return;
    if (!window.confirm('删除所选 ' + S.selected.size + ' 个文件？此操作不可恢复。')) return;
    let okCount = 0; let firstErr = '';
    for (const id of Array.from(S.selected)) {
      try { await PB.api('/api/workspace/files/' + encodeURIComponent(id), { method: 'DELETE' }); okCount += 1; S.selected.delete(id); }
      catch (e) { if (!firstErr) firstErr = (e && e.message) || '删除失败'; }
    }
    await load(el);
    PB.toast(firstErr ? ('已删除 ' + okCount + ' 个，失败：' + firstErr) : ('已删除 ' + okCount + ' 个文件'), !!firstErr);
  }

  async function renderSpace(el, space) {
    SPACE = space === 'org' ? 'org' : 'personal';
    PB = window.PB;
    /* 组织文件同样需要先加入组织：无组织时复用组织空间引导页 */
    if (SPACE === 'org' && (!window.PB_PERM || !window.PB_PERM.currentOrg)) {
      var orgPage = window.PB_PAGES && window.PB_PAGES.orgspace;
      if (orgPage && typeof orgPage.render === 'function') { await orgPage.render(el); return; }
    }
    el.innerHTML = '<div class="pb-empty" style="padding:80px 0"><div>加载中…</div></div>';
    try { await load(el); }
    catch (e) {
      el.innerHTML = '<div class="pb-page-head"><div class="pb-page-title">' + (SPACE === 'org' ? '组织空间文件' : '个人工作区') + '</div></div>'
        + '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">⚠️</div><div>' + esc((e && e.message) || '加载失败') + '</div></div></div>';
    }
  }

  window.PB_PAGES = window.PB_PAGES || {};
  window.PB_PAGES.workspace = { render: function (el) { return renderSpace(el, 'personal'); } };
  window.PB_PAGES.myfiles = window.PB_PAGES.workspace;
  window.PB_PAGES.orgfiles = { render: function (el) { return renderSpace(el, 'org'); } };
})();
