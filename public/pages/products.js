/* ============================================================================
 * 产品管理页（网页管理端）—— owner: page-products
 * 唯一目标文件：web-admin/public/pages/products.js
 * 桌面端唯一 UI 基准：productbook/packages/renderer/src/pages/ProductsPage.tsx
 *   - 页头：产品管理 / 统一管理模型、参数、资料与价格
 *     按钮顺序：批量导入STEP（桌面端提示）· 新建产品（POST 后进入工作台）· 导出产品书（跳 export）
 *   - 布局：300px 分类卡 + 主区（筛选行 + 产品卡片网格 + 分页）+ 右侧预览抽屉
 *   - 分页：桌面源码为固定 48；网页端按「当前列数 × 行数」计算每页条数（约 48 张/页），
 *     保证除最后一页外每页都排满整行（前几页排满，最后一页允许留空）
 *   - 行选中打开预览面板；「编辑产品」/双击进入编辑工作台
 *   - 勾选仅用于选择展示：卡片勾选框 + 「全选本页」，无批量操作栏（与桌面源码一致）
 *   - 桌面专属：批量导入STEP、价格导入 → PB.toast('请在桌面管理端操作', false)
 *
 * 依赖外壳 app.js 提供的 window.PB：
 *   api / pageHead / toast / esc / copyText / fmtBytes / assetUrl / navigate /
 *   enterWorkbench / bookProductPath / state
 * 若个别助手暂未提供，本文件带最小兜底，保证页面不白屏。
 * ========================================================================== */
'use strict';
(function () {
  window.PB_PAGES = window.PB_PAGES || {};

  function allowed(action) {
    return window.PB_PERM?.actions?.[action] === true;
  }

  /* ------------------------------------------------------------------ 常量 */

  /** 每页目标卡片数（桌面端固定 48；网页端按列数取整到整行）。 */
  var PAGE_TARGET = 48;

  /** 产品网格参数：与 renderList() 中 grid-template-columns:repeat(auto-fill,minmax(240px,1fr))、gap:16、padding:16 保持一致。 */
  var GRID_CARD_MIN = 240;
  var GRID_GAP = 16;
  var GRID_SIDE_PADDING = 32;

  /** 取不到网格宽度时的兜底每页条数。 */
  var PAGE_SIZE = PAGE_TARGET;

  var POLICY_STYLE = {
    forbidden: { cls: 'pb-tag-red', label: '禁止下载', icon: 'ban' },
    password: { cls: 'pb-tag-gray', label: '密码下载', icon: 'lock' },
    direct: { cls: 'pb-tag-green', label: '直接下载', icon: 'down' },
    /* 共享资料：下载权限以「共享等级」为准（而不是产品自己的下载策略） */
    'share-download': { cls: 'pb-tag-green', label: '可下载全部文件', icon: 'down' },
    'share-model': { cls: 'pb-tag-green', label: '可下载模型', icon: 'down' }
  };

  var MODEL_STATUS_META = {
    success: { cls: 'pb-tag-green', label: '模型完整', dot: 'var(--pb-success)' },
    queued: { cls: 'pb-tag-gray', label: '待转换', dot: 'var(--pb-text-3)' },
    none: { cls: 'pb-tag-gray', label: '待转换', dot: 'var(--pb-text-3)' },
    pending: { cls: 'pb-tag-gray', label: '待转换', dot: 'var(--pb-text-3)' },
    running: { cls: 'pb-tag-blue', label: '转换中', dot: 'var(--pb-blue)' },
    converting: { cls: 'pb-tag-blue', label: '转换中', dot: 'var(--pb-blue)' },
    failed: { cls: 'pb-tag-red', label: '转换失败', dot: 'var(--pb-danger)' }
  };

  var STATUS_LABEL = { draft: '草稿', review: '审核中', published: '已发布', archived: '已归档' };

  var ICON = {
    upload: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
    download: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>',
    downloadSmall: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>',
    edit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
    lock: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
    file: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
    pdf: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h1.5a1.5 1.5 0 0 1 0 3H8v-3zm0 3v2"/></svg>',
    image: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    /* ---- 分类面板 ---- */
    chevDown: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    chevUp: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>',
    chevRight: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    more: '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h10M4 17h6"/><circle cx="17" cy="12" r="2"/><circle cx="13" cy="17" r="2"/></svg>',
    filter: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
    arrowL: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></svg>',
    arrowR: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    folder: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M3 10h18"/></svg>',
    boxIcon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
    inbox: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 13h4l1.4 2.6h5.2L16 13h4"/><path d="M6.2 5h11.6l2.2 8v5.2A1.8 1.8 0 0 1 18.2 20H5.8A1.8 1.8 0 0 1 4 18.2V13z"/></svg>',
    pencil: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14"/></svg>',
    manage: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  /** 详情缓存（跨渲染复用，减少旧接口兜底时的重复请求）。 */
  var DETAIL_CACHE = new Map();
  /** 发生写操作后需要强制刷新外壳目录缓存（PB.ensureCatalog(true)）。 */
  var CATALOG_DIRTY = false;
  /** 当前渲染视图（异步回调用于丢弃过期结果）。 */
  var current = null;
  /** 顶栏搜索事件监听（每次 render 前移除旧监听，避免累积）。 */
  var searchListener = null;
  /** 共享资料只读视图上下文（share= 路由进入时为 { shareId }，正常产品管理为 null）：
   *  封面/文件等静态地址需要改走共享作用域接口，故保留模块级引用。 */
  var SHARE_CTX = null;

  /* ------------------------------------------------------------- 基础助手 */

  function PB() {
    return window.PB || {};
  }

  function esc(s) {
    var pb = PB();
    if (typeof pb.esc === 'function') return pb.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtNum(n) {
    if (n == null) return '—';
    var v = Number(n);
    if (!isFinite(v)) return '—';
    try { return v.toLocaleString('en-US'); } catch (e) { return String(v); }
  }

  function basePrefix() {
    return location.pathname.indexOf('/webadmin') === 0 ? '/webadmin' : '';
  }

  function api(path, opts) {
    var pb = PB();
    if (typeof pb.api === 'function') return pb.api(path, opts);
    return fetch(basePrefix() + path, Object.assign({ credentials: 'same-origin' }, opts || {})).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text || '返回内容异常' }; }
        if (!res.ok) {
          var err = new Error((data && data.error) || ('请求失败（' + res.status + '）'));
          err.status = res.status;
          err.code = data && data.code;
          throw err;
        }
        return data;
      });
    });
  }

  function toast(msg, isErr) {
    var pb = PB();
    if (typeof pb.toast === 'function') return pb.toast(msg, isErr);
    try { console.log('[products]', msg); } catch (e) { /* ignore */ }
  }

  function fmtBytes(n) {
    var pb = PB();
    if (typeof pb.fmtBytes === 'function') return pb.fmtBytes(n);
    if (n == null || !isFinite(n) || n < 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }

  function assetUrl(id) {
    if (!id) return '';
    if (SHARE_CTX && SHARE_CTX.shareId) {
      return basePrefix() + '/api/shared/items/' + encodeURIComponent(SHARE_CTX.shareId) + '/assets/' + encodeURIComponent(id);
    }
    var pb = PB();
    if (typeof pb.assetUrl === 'function') return pb.assetUrl(id);
    return basePrefix() + '/api/files/' + encodeURIComponent(id);
  }

  function copyText(text) {
    var pb = PB();
    if (typeof pb.copyText === 'function') return pb.copyText(text);
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    window.prompt('复制链接', text);
    return Promise.resolve();
  }

  function navigate(key) {
    var pb = PB();
    if (typeof pb.navigate === 'function') return pb.navigate(key);
    toast('页面导航尚未就绪', true);
  }

  function enterWorkbench(productId) {
    var pb = PB();
    if (!productId) return;
    if (typeof pb.enterWorkbench !== 'function') { toast('编辑工作台尚未就绪', true); return; }
    try {
      var ret = pb.enterWorkbench(productId);
      if (ret && typeof ret.catch === 'function') {
        ret.catch(function (e) { toast(e && e.message ? e.message : '打开编辑工作台失败', true); });
      }
    } catch (e) {
      toast(e && e.message ? e.message : '打开编辑工作台失败', true);
    }
  }

  function bookProductPath(id) {
    var pb = PB();
    if (typeof pb.bookProductPath === 'function') return pb.bookProductPath(id);
    return '/productbook-mobile/index.html?product=' + encodeURIComponent(id);
  }

  function pageHeadHtml(opts) {
    var pb = PB();
    if (typeof pb.pageHead === 'function') return pb.pageHead(opts);
    return '<div class="pb-page-head"><div><div class="pb-page-title">' + esc(opts.title) + '</div>' +
      '<div class="pb-page-sub">' + esc(opts.sub || '') + '</div></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap">' + (opts.actions || '') + '</div></div>';
  }

  function localDate(ts) {
    if (ts == null || !isFinite(ts) || ts <= 0) return '—';
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '—';
    function p2(n) { return String(n).padStart ? String(n).padStart(2, '0') : (n < 10 ? '0' + n : String(n)); }
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  }

  /* --------------------------------------------------------- 展示数据帮助 */

  function modelStatusMeta(status) {
    if (!status) return { cls: 'pb-tag-gray', label: '未知', dot: 'var(--pb-text-3)' };
    return MODEL_STATUS_META[status] || { cls: 'pb-tag-gray', label: status, dot: 'var(--pb-text-3)' };
  }

  function policyMeta(policy) {
    return POLICY_STYLE[policy] || POLICY_STYLE.forbidden;
  }

  /** 桌面价格文案：固定价 X / 起始价 X / 区间 X ~ Y / 询价；无价格为空。 */
  function priceLabelOf(price) {
    if (!price) return '';
    var type = price.priceType || price.type;
    var minor = price.amountMinor;
    if (type === 'inquiry' || minor == null) return '询价';
    if (type === 'fixed') return '固定价 ' + minor;
    if (type === 'starting') return '起始价 ' + minor;
    if (type === 'range') return String(minor) + ' ~ ' + (price.amountMaxMinor != null ? price.amountMaxMinor : '');
    return '';
  }

  /**
   * 列表项有效字段：优先使用列表接口新增字段，缺失时用详情缓存兜底（旧接口兼容）。
   */
  function effective(V, p) {
    var d = (V && V.details.get(p.id)) || null;
    var modelStatus = p.modelStatus != null ? p.modelStatus
      : (d ? (d.modelStatus || (d.model && d.model.convertStatus) || (d.model ? 'success' : 'queued')) : null);
    var policy = p.downloadPolicy != null ? p.downloadPolicy : (d ? d.downloadPolicy : null);
    if (V && V.shareId) {
      var sh = V.share || {};
      var slvl = sh.permissionLevel || 'download';
      if (slvl === 'view') policy = 'forbidden';
      else if (slvl === 'model') policy = 'share-model';
      else policy = 'share-download';
    }
    var price = p.price !== undefined ? p.price : (d ? d.price : undefined);
    var label = p.priceLabel != null ? p.priceLabel : priceLabelOf(price);
    var cover = p.coverUrl || (p.coverAssetId ? assetUrl(p.coverAssetId) : '');
    return { modelStatus: modelStatus, policy: policy || 'forbidden', price: price, priceLabel: label, cover: cover };
  }

  function modelStatusTag(status, badge) {
    var m = modelStatusMeta(status);
    return '<span class="' + (badge ? 'pb-badge ' : 'pb-tag ') + m.cls + '" style="white-space:nowrap">' +
      '<span class="pb-status-dot" style="background:' + m.dot + '"></span>' + esc(m.label) + '</span>';
  }

  function policyTag(policy) {
    var m = policyMeta(policy);
    var icon = '';
    if (m.icon === 'lock') icon = ICON.lock;
    else if (m.icon === 'ban') icon = '<span style="font-weight:700">⊘</span>';
    else if (m.icon === 'down') icon = ICON.downloadSmall;
    return '<span class="pb-tag ' + m.cls + '">' + icon + esc(m.label) + '</span>';
  }

  /* -------------------------------------------------------------- 数据加载 */

  function buildTree(flat) {
    var map = new Map();
    var roots = [];
    (flat || []).forEach(function (c) {
      var node = { id: c.id, parentId: c.parentId || null, name: c.name, sort: c.sort, productCount: c.productCount, children: [] };
      map.set(node.id, node);
    });
    (flat || []).forEach(function (c) {
      var node = map.get(c.id);
      if (!node) return;
      if (node.parentId && map.has(node.parentId)) map.get(node.parentId).children.push(node);
      else roots.push(node);
    });
    return roots;
  }

  function catIdsWithDescendants(V, id) {
    var ids = new Set([id]);
    var changed = true;
    var flat = V.categoriesFlat || [];
    while (changed) {
      changed = false;
      for (var i = 0; i < flat.length; i += 1) {
        var c = flat[i];
        if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); changed = true; }
      }
    }
    return ids;
  }

  function poolRun(items, limit, worker) {
    var list = items.slice();
    var idx = 0;
    var workers = [];
    var n = Math.min(limit, list.length);
    for (var i = 0; i < n; i += 1) workers.push(drain());
    function drain() {
      if (idx >= list.length) return Promise.resolve();
      var item = list[idx];
      idx += 1;
      return Promise.resolve()
        .then(function () { return worker(item); })
        .catch(function () { /* 单条失败不影响其它 */ })
        .then(drain);
    }
    return Promise.all(workers);
  }

  function needsHydration(V, p) {
    if (V.details.has(p.id)) return false;
    if (p.modelStatus != null && p.downloadPolicy != null && p.price !== undefined) return false;
    // 旧接口仅缺价格/权限/模型状态时才需要详情兜底
    return true;
  }

  async function hydrate(V, items) {
    var need = (items || []).filter(function (p) { return p && p.id && needsHydration(V, p); });
    if (!need.length) return;
    await poolRun(need, 8, async function (p) {
      if (V.disposed) return;
      try {
        var d = await api('/api/products/' + encodeURIComponent(p.id));
        if (d && d.id) V.details.set(d.id, d);
        else if (d) V.details.set(p.id, d);
      } catch (e) { /* 无详情权限/网络失败时降级展示 */ }
    });
  }

  async function loadCategories(V) {
    try {
      var data = await api('/api/categories?productCounts=1');
      if (V.disposed) return;
      if (Array.isArray(data)) {
        /* 知识库已拆为独立页面：产品分类树只保留产品分类（kind!=='doc'）。
         * 服务端 /api/products 默认同步排除该子树，两边口径一致。 */
        data = data.filter(function (c) { return c && c.kind !== 'doc'; });
        V.categoriesFlat = data;
        V.catTree = buildTree(data);
        V.catError = null;
      } else {
        V.categoriesFlat = [];
        V.catTree = [];
        V.catError = '分类数据格式异常';
      }
    } catch (e) {
      if (V.disposed) return;
      V.catError = e.message || '分类加载失败';
    }
    V.categoriesLoaded = !V.catError;
    buildCategoryCounts(V);
    ensureDefaultOpenCats(V);
    renderCatPanel(V);
  }

  function buildCategoryCounts(V) {
    var complete = Array.isArray(V.allProducts) &&
      (V.totalProductsAll == null || V.allProducts.length >= V.totalProductsAll);
    var direct = new Map();
    if (complete && V.allProducts) {
      V.allProducts.forEach(function (p) {
        if (p && p.categoryId) direct.set(p.categoryId, (direct.get(p.categoryId) || 0) + 1);
      });
    }
    function walk(node) {
      var childSum = 0;
      (node.children || []).forEach(function (c) { childSum += walk(c); });
      if (complete) {
        node._count = (direct.get(node.id) || 0) + childSum;
        return node._count;
      }
      // 全量产品不可用时：退回服务端聚合计数（若有），否则只显示已知直接计数
      node._count = (node.productCount || 0) + childSum;
      return node._count;
    }
    (V.catTree || []).forEach(walk);
  }

  function ensureDefaultOpenCats(V) {
    if (V.openCatsInit) return;
    V.openCatsInit = true;
    var ids = new Set();
    (V.catTree || []).forEach(function (r) {
      ids.add(r.id);
      (r.children || []).forEach(function (c) { ids.add(c.id); });
    });
    V.openCats = ids;
  }

  async function loadAllProducts(V) {
    try {
      var data = await api('/api/products?pageSize=0');
      if (V.disposed) return;
      if (Array.isArray(data)) {
        V.allProducts = data;
        V.totalProductsAll = data.length;
        V.allProductsComplete = true;
        return;
      }
      if (data && Array.isArray(data.items)) {
        var total = Number(data.total != null ? data.total : data.items.length) || 0;
        V.totalProductsAll = total;
        if (data.items.length >= total) {
          V.allProducts = data.items;
          V.allProductsComplete = true;
        } else {
          V.allProducts = null;
          V.allProductsComplete = false;
        }
        return;
      }
      V.allProducts = [];
      V.totalProductsAll = 0;
      V.allProductsComplete = true;
    } catch (e) {
      if (V.disposed) return;
      V.allProducts = null;
      V.allProductsComplete = false;
    }
  }

  function buildListQuery(V, page, pageSize) {
    var qs = new URLSearchParams();
    qs.set('page', String(page));
    qs.set('pageSize', String(pageSize));
    if (V.keyword) qs.set('search', V.keyword);
    if (V.catFilter === 'uncat') qs.set('uncategorized', '1');
    else if (V.catFilter !== 'all') qs.set('categoryId', V.catFilter);
    if (V.modelFilter !== 'all') qs.set('modelStatus', V.modelFilter);
    if (V.policyFilter !== 'all') qs.set('downloadPolicy', V.policyFilter);
    return '/api/products?' + qs.toString();
  }

  /** 当前产品网格的列数（按真实容器宽度与 CSS 网格规则推算）。 */
  function gridColumns(V) {
    var box = V && V.root ? V.root.querySelector('#pbProductsList') : null;
    var width = box ? box.clientWidth : 0;
    if (!width) return 0;
    // 与新版产品卡视觉宽度对齐：大屏 4 列、中屏 3 列、平板 2 列、手机 1 列。
    if (width >= 1400) return 4;
    if (width >= 920) return 3;
    if (width >= 600) return 2;
    return 1;
  }

  /**
   * “前几页排满、最后一页允许留空”：每页条数 = 列数 × 行数。
   * 行数按每页约 48 张折算；这样 pageSize 一定是列数的整数倍，
   * 除最后一页外，每一页的最后一行都排满，不会在末行右侧空出一格。
   */
  function computePageSize(V) {
    var cols = gridColumns(V);
    if (!cols) return PAGE_SIZE;
    V.gridCols = cols;
    var rows = Math.max(1, Math.round(PAGE_TARGET / cols));
    return cols * rows;
  }

  /** 窗口尺寸变化（列数变化）时，重算每页条数并重载当前页。 */
  function watchViewport(V) {
    if (V.onResize) window.removeEventListener('resize', V.onResize);
    var timer = null;
    V.resizeTimer = null;
    V.onResize = function () {
      if (V.disposed || current !== V) {
        window.removeEventListener('resize', V.onResize);
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        V.resizeTimer = null;
        if (V.disposed || current !== V) return;
        var prevSize = V.pageSize;
        var prevCols = V.gridCols;
        var next = computePageSize(V); // 同时更新 V.gridCols
        if (!next) return;
        if (next === prevSize && V.gridCols === prevCols) return;
        if (next !== prevSize) {
          V.pageSize = next;
          var pages = Math.max(1, Math.ceil((V.total || 0) / next));
          if (V.page > pages) V.page = pages;
          if (V.page < 1) V.page = 1;
          renderList(V);
          loadList(V);
        } else {
          // 每页条数不变、仅列数变化：重画网格即可
          renderList(V);
        }
      }, 180);
      V.resizeTimer = timer;
    };
    window.addEventListener('resize', V.onResize);
  }

  async function loadList(V) {
    var seq = (V.listSeq || 0) + 1;
    V.listSeq = seq;
    V.loading = true;
    V.error = null;
    renderList(V);
    try {
      if (V.disposed || seq !== V.listSeq) return;
      if (V.mode === 'legacy') {
        await loadListLegacy(V, seq);
      } else {
        await loadListNew(V, seq);
      }
    } catch (e) {
      if (V.disposed || seq !== V.listSeq) return;
      V.loading = false;
      V.error = e && e.message ? e.message : '加载失败';
      renderList(V);
    }
  }

  function isOrgSpace() {
    var b = document.querySelector('#spaceNav [data-page="orgspace"]');
    return !!(b && b.classList.contains('active'));
  }
  function creatorLabel(p) {
    var c = p && p.createdBy;
    if (!c) return '公司库';
    if (c === 'web-admin') return '系统导入';
    return c;
  }
  async function loadOrgAttribution(V) {
    V.attr = null;
    if (V.shareId || !isOrgSpace()) return;
    try {
      var list = await api('/api/shared/items?space=org');
      var byProduct = {}, byCategory = {}, all = null;
      (list || []).forEach(function (s) {
        if (s.status !== 'approved') return;
        var owner = s.ownerName || s.createdBy || '成员';
        if (s.scopeType === 'product') byProduct[s.scopeId] = owner;
        else if (s.scopeType === 'category') byCategory[s.scopeId] = owner;
        else if (s.scopeType === 'productsAll') all = owner;
      });
      V.attr = { byProduct: byProduct, byCategory: byCategory, all: all, parent: {} };
      (V.categories || []).forEach(function (c) { V.attr.parent[c.id] = c.parentId; });
    } catch (e) { V.attr = null; }
  }
  function attributionOf(V, p) {
    if (!V.attr) return null;
    if (V.attr.byProduct[p.id]) return V.attr.byProduct[p.id];
    var cid = p.categoryId;
    while (cid) {
      if (V.attr.byCategory[cid]) return V.attr.byCategory[cid];
      cid = V.attr.parent[cid];
    }
    return V.attr.all;
  }

  async function loadListNew(V, seq) {
    var data = await api(buildListQuery(V, V.page, V.pageSize));
    if (V.disposed || seq !== V.listSeq) return;
    if (Array.isArray(data)) {
      // 服务端尚未支持分页参数：降级为旧数组模式
      V.mode = 'legacy';
      V.allProducts = data;
      V.totalProductsAll = data.length;
      V.allProductsComplete = true;
      await loadListLegacy(V, seq);
      return;
    }
    var items = (data && data.items) || [];
    V.items = items;
    V.total = Number(data && data.total != null ? data.total : items.length) || 0;
    V.page = Number((data && data.page) || V.page) || 1;
    V.pageSize = Number((data && data.pageSize) || PAGE_SIZE) || PAGE_SIZE;
    V.loading = false;
    V.error = null;
    V.totalProductsAll = data.catalogTotal ?? V.total;
    if (!V.selectedId && items.length) V.selectedId = items[0].id;
    renderList(V);
    if (V.categoriesLoaded) renderCatPanel(V);
    if (V.selectedId && V.drawerOpen) loadDetail(V, V.selectedId);
    await Promise.all([hydrate(V, items), loadOrgAttribution(V)]);
    if (!V.disposed && seq === V.listSeq) renderList(V);
  }

  async function loadListLegacy(V, seq) {
    if (!V.allProducts) await loadAllProducts(V);
    if (V.disposed || seq !== V.listSeq) return;
    var all = V.allProducts || [];
    // 模型状态/下载权限筛选需要详情字段：旧接口下先补全（仅兜底路径）
    if (V.modelFilter !== 'all' || V.policyFilter !== 'all') {
      await hydrate(V, all);
      if (V.disposed || seq !== V.listSeq) return;
    }
    var filtered = legacyFilter(V, all);
    var total = filtered.length;
    var pageSize = V.pageSize || PAGE_SIZE;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    if (V.page > pages) V.page = pages;
    if (V.page < 1) V.page = 1;
    var start = (V.page - 1) * pageSize;
    var items = filtered.slice(start, start + pageSize);
    await hydrate(V, items);
    if (V.disposed || seq !== V.listSeq) return;
    V.items = items;
    V.total = total;
    V.totalProductsAll = all.length;
    V.loading = false;
    V.error = null;
    await loadOrgAttribution(V);
    if (V.disposed || seq !== V.listSeq) return;
    if (!V.selectedId && items.length) V.selectedId = items[0].id;
    renderList(V);
    if (V.selectedId && V.drawerOpen) loadDetail(V, V.selectedId);
  }

  function legacyFilter(V, all) {
    var kw = String(V.keyword || '').trim().toLowerCase();
    var uncat = V.catFilter === 'uncat';
    var catIds = (V.catFilter !== 'all' && !uncat) ? catIdsWithDescendants(V, V.catFilter) : null;
    return (all || []).filter(function (p) {
      if (!p) return false;
      if (uncat && p.categoryId) return false;
      if (catIds && !catIds.has(p.categoryId)) return false;
      if (kw) {
        var hay = [p.name, p.modelCode, p.productNo, p.intro, p.categoryName, (p.tags || []).join(' ')].join(' ').toLowerCase();
        if (hay.indexOf(kw) < 0) return false;
      }
      var eff = effective(V, p);
      if (V.modelFilter !== 'all' && String(eff.modelStatus || '') !== V.modelFilter) return false;
      if (V.policyFilter !== 'all' && eff.policy !== V.policyFilter) return false;
      return true;
    });
  }

  async function loadDetail(V, id) {
    var seq = (V.detailSeq || 0) + 1;
    V.detailSeq = seq;
    V.detailLoading = true;
    V.detailError = null;
    V.detail = V.details.get(id) || null;
    if (V.detail && V.detail.id === id) {
      V.detailLoading = false;
      renderPreview(V);
      return;
    }
    renderPreview(V);
    try {
      var detailUrl = V.shareId
        ? '/api/shared/items/' + encodeURIComponent(V.shareId) + '/products/' + encodeURIComponent(id)
        : '/api/products/' + encodeURIComponent(id);
      var d = await api(detailUrl);
      if (V.disposed || seq !== V.detailSeq) return;
      if (!d) throw new Error('产品不存在');
      if (!d.id) d.id = id;
      V.details.set(id, d);
      V.detail = d;
      V.detailLoading = false;
      renderPreview(V);
    } catch (e) {
      if (V.disposed || seq !== V.detailSeq) return;
      V.detailLoading = false;
      V.detailError = e && e.message ? e.message : '预览加载失败';
      renderPreview(V);
    }
  }

  /* ---------------------------------------------------------------- 渲染 */

  /* ---- 共享只读视图（公共共享区 → 查看资料）：页头、横幅与只读约束 ---- */
  var SHARE_LEVEL_LABEL = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件', transfer: '可转存' };

  function headActionsHtml(V) {
    if (V && V.shareId) {
      var backLabels = { shared: '返回共享区', orgspace: '返回组织空间', workspace: '返回个人工作区', myfiles: '返回我的文件', orgfiles: '返回组织文件' };
      var backLabel = backLabels[V.backSpace] || backLabels.shared;
      return '<div class="pb-prod-head-actions">' +
        (V.backSpace && V.backSpace !== 'shared' ? '<button type="button" class="pb-prod-btn is-ghost" data-act="back-shared">' + backLabel + '</button>' : '') +
        '<button type="button" class="pb-prod-btn is-secondary" data-act="share-detail">共享清单</button>' +
        '</div>';
    }
    return '<div class="pb-prod-head-actions">' +
      (allowed('importStep') ? '<button type="button" class="pb-prod-btn is-secondary" data-act="import-step">' + ICON.upload + '导入 STEP</button>' : '') +
      (allowed('share') ? '<button type="button" class="pb-prod-btn is-secondary" data-act="share-public-all" title="将全部产品共享到公共共享区">' + ICON.share + '共享到公共区</button>' : '') +
      (allowed('createProduct') ? '<button type="button" class="pb-prod-btn is-primary" data-act="new-product">' + ICON.plus + '新建产品</button>' : '') +
      (allowed('exportBook') || allowed('editProduct') || allowed('share') ? '<span class="pb-prod-menu-wrap">' +
        '<button type="button" class="pb-prod-btn is-icon" data-prod-menu="page" aria-haspopup="true" aria-expanded="false" title="更多操作">' + ICON.more + '</button>' +
        '<div class="pb-prod-menu" id="pbPageMenu" hidden>' +
          (allowed('exportBook') ? '<button type="button" data-act="export-book">' + ICON.download + '<span>导出产品书</span></button>' : '') +
          (allowed('editProduct') ? '<button type="button" data-act="price-import">' + ICON.sliders + '<span>价格导入</span></button>' : '') +
          (allowed('editProduct') ? '<button type="button" data-act="move-selected">' + ICON.folder + '<span>移动所选到分类…</span></button>' : '') +
          (allowed('share') ? '<button type="button" data-act="share-all">' + ICON.share + '<span>分享全部产品</span></button>' : '') +
        '</div></span>' : '') +
      '</div>';
  }

  function headHtml(V) {
    if (V && V.shareId) {
      return '<div class="pb-page-head pb-prod-head">' +
        '<div class="pb-prod-head-copy">' +
          '<h1 class="pb-page-title pb-prod-title">产品管理</h1>' +
          '<div class="pb-page-sub">共享资料 · 只读浏览（来自共享区，不能编辑，下载等级以共享设置为准）</div>' +
        '</div>' + headActionsHtml(V) +
      '</div>';
    }
    return '<div class="pb-page-head pb-prod-head">' +
      '<div class="pb-prod-head-copy">' +
        '<h1 class="pb-page-title pb-prod-title">产品管理</h1>' +
        '<div class="pb-page-sub pb-prod-sub">' +
          '<span id="pbProdHeadTotal">—</span> 个产品' +
          '<i class="pb-prod-sep"></i>' +
          '<span id="pbProdHeadCats">—</span> 个分类' +
          '<i class="pb-prod-sep"></i>' +
          '<span>模型、资料与价格统一管理</span>' +
        '</div>' +
      '</div>' + headActionsHtml(V) +
    '</div>';
  }

  function refreshHeadSub(V, sub) {
    if (!V || !V.root) return;
    var el = V.root.querySelector('.pb-page-sub');
    if (el) el.textContent = String(sub || '');
  }

  function shareDocUrl(V, doc) {
    if (!V || !V.shareId || !V.selectedId || !doc || !doc.id) return '';
    return basePrefix() + '/api/shared/items/' + encodeURIComponent(V.shareId) +
      '/products/' + encodeURIComponent(V.selectedId) + '/file/' + encodeURIComponent(doc.id);
  }

  function renderShareBanner(V) {
    if (!V || !V.root || !V.shareId) return;
    var box = V.root.querySelector('#pbShareBanner');
    if (!box) return;
    var s = V.share || {};
    var it = s.item || {};
    var owner = it.ownerType === 'org'
      ? ('组织 · ' + (it.ownerName || ''))
      : ('个人 · ' + (it.ownerName || it.createdBy || ''));
    var level = SHARE_LEVEL_LABEL[s.permissionLevel] || '可下载全部文件';
    /* 产品型共享（尤其「全部产品」）没有“转存到我的工作区”这个动作，显示为“可下载全部文件”更准确 */
    if (level === '可转存' && it.scopeType === 'productsAll') level = '可下载全部文件';
    var total = Array.isArray(V.allProducts) ? V.allProducts.length : (Number(s.total) || 0);
    box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<span class="pb-tag pb-tag-blue">共享资料</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc(level) + '</span>' +
      '<b style="font-size:13px">' + esc(it.title || it.scopeName || '') + '</b>' +
      '<span style="font-size:12px">共 ' + total + ' 个产品 · 只读浏览：不能新建 / 编辑 / 再共享' +
      (s.canDownload ? '' : (s.permissionLevel === 'model' ? '，仅可下载模型（STEP / IGS）' : '，文件仅可查看不能下载')) + '</span></div>';
    var pbApi = PB();
    if (typeof pbApi.attachShareSwitcher === 'function') {
      try { pbApi.attachShareSwitcher(box, V.shareId, it.target || 'public'); } catch (e) { /* 切换条失败不影响浏览 */ }
    }
  }

  function shellBodyHtml(V) {
    var readOnly = !!(V && V.shareId);
    var catMenu = '<div class="pb-prod-menu" id="pbCatMenu" hidden>' +
      '<button type="button" data-act="expand-all">' + ICON.chevDown + '<span>展开全部</span></button>' +
      '<button type="button" data-act="collapse-all">' + ICON.chevUp + '<span>收起全部</span></button>' +
      (!readOnly && allowed('share') ? '<button type="button" data-act="share-all">' + ICON.share + '<span>分享全部产品</span></button>' : '') +
      (!readOnly && allowed('manageCategories') ? '<button type="button" data-act="manage-cats">' + ICON.manage + '<span>整理分类</span></button>' : '') +
      '</div>';
    return '' +
      (readOnly ? '<div class="pb-info-bar pb-prod-info" id="pbShareBanner">共享资料加载中…</div>' : '') +
      '<div class="pb-prod-layout">' +
      '  <aside class="pb-prod-cats" id="pbCatPanel">' +
      '    <div class="pb-prod-cats-head">' +
      '      <div class="pb-prod-cats-title">产品分类 <span class="pb-prod-cats-total" id="pbCatTotal">—</span></div>' +
      '      <div class="pb-prod-cats-actions">' +
      (readOnly || !allowed('manageCategories') ? '' : '<button type="button" class="pb-prod-cat-icon" data-act="new-root-cat" title="新建顶级分类" aria-label="新建顶级分类">' + ICON.plus + '</button>') +
      '        <span class="pb-prod-menu-wrap">' +
      '          <button type="button" class="pb-prod-cat-icon" data-prod-menu="cat" aria-haspopup="true" aria-expanded="false" title="更多分类操作" aria-label="更多分类操作">' + ICON.more + '</button>' +
      catMenu +
      '        </span>' +
      '      </div>' +
      '    </div>' +
      '    <div class="pb-prod-cats-search">' + ICON.search +
      '      <input type="text" id="pbCatSearch" placeholder="搜索分类" autocomplete="off" />' +
      '    </div>' +
      '    <div id="pbProductsCatBody" class="pb-prod-cat-tree"><div class="pb-cat-loading">分类加载中…</div></div>' +
      '    <div class="pb-prod-cat-foot" id="pbCatFoot"></div>' +
      '  </aside>' +
      '  <div class="pb-prod-main">' +
      '    <div class="pb-prod-toolbar">' +
      '      <div class="pb-prod-toolbar-left">' +
      '        <h2 class="pb-prod-list-title" id="pbProdListTitle">全部产品</h2>' +
      '        <span class="pb-prod-total" id="pbProdTotal">— 个</span>' +
      (readOnly
        ? '<span class="pb-prod-readonly">共享只读</span>'
        : (allowed('editProduct') || allowed('share')) ? '<label class="pb-prod-select-all"><input type="checkbox" data-check-all />全选本页</label>' : '') +
      (!readOnly && (allowed('share') || allowed('editProduct'))
        ? '<div class="pb-prod-bulkbar" id="pbBulkShareBar">' +
            '<span class="pb-prod-selected" id="pbProdSelectedCount">已选 0 个</span>' +
            (allowed('share')
              ? '<button type="button" class="pb-prod-bulk-btn" data-act="share-settings" title="设置一键共享到公共共享区的访问权限与有效期">' + ICON.sliders + '<span>共享设置</span></button>' +
                '<button type="button" class="pb-prod-bulk-btn is-primary" data-act="share-selected" id="pbQuickShare" disabled title="一键共享左上角已勾选的产品到公共共享区">' + ICON.share + '<span>一键共享</span></button>'
              : '') +
            (allowed('editProduct')
              ? '<button type="button" class="pb-prod-bulk-btn" data-act="move-selected" id="pbMoveSelected" disabled title="将已勾选产品移动到指定分类（也可直接拖拽或右键移动）">' + ICON.folder + '<span>移动到分类</span></button>'
              : '') +
          '</div>'
        : '') +
      '      </div>' +
      '      <div class="pb-prod-filters">' +
      '        <label class="pb-prod-select-wrap"><select id="pbProductsModel">' +
      '          <option value="all">模型状态</option><option value="success">模型完整</option><option value="queued">待转换</option>' +
      '          <option value="converting">转换中</option><option value="failed">转换失败</option>' +
      '        </select><span class="pb-prod-select-chev">' + ICON.chevDown + '</span></label>' +
      (V.shareId ? '' : '        <label class="pb-prod-select-wrap"><select id="pbProductsPolicy">' +
      '          <option value="all">下载权限</option><option value="direct">直接下载</option>' +
      '          <option value="password">密码下载</option><option value="forbidden">禁止下载</option>' +
      '        </select><span class="pb-prod-select-chev">' + ICON.chevDown + '</span></label>') +
      '        <button type="button" class="pb-prod-filter-btn" data-act="clear-filters" title="清除搜索与筛选" aria-label="清除搜索与筛选">' + ICON.filter + '</button>' +
      '      </div>' +
      '    </div>' +
      '    <div class="pb-prod-filter-tags" id="pbFilterTags"></div>' +
      '    <div class="pb-prod-list" id="pbProductsList"></div>' +
      '  </div>' +
      '  <div class="pb-preview-panel pb-card pb-card-pad" id="pbProductsPreview" style="display:none"></div>' +
      '</div>' +
      '<div class="pb-drawer-backdrop" id="pbProductsBackdrop" data-act="close-drawer" style="display:none"></div>';
  }

  /* ---------- 分类面板（分类管理已并入本页：搜索 / 行内增删改 / 统计） ---------- */

  function catNumbers(V) {
    var total = V.totalProductsAll;
    var ids = {};
    (V.categoriesFlat || []).forEach(function (c) { if (c && c.id) ids[c.id] = true; });
    var categorized = 0;
    if (V.allProductsComplete && Array.isArray(V.allProducts)) {
      V.allProducts.forEach(function (p) { if (p && p.categoryId && ids[p.categoryId]) categorized += 1; });
    } else {
      var sum = 0;
      (V.catTree || []).forEach(function (r) { sum += (r._count || 0); });
      categorized = Math.min(total, sum);
    }
    var count = 0;
    var maxDepth = 0;
    (function walk(nodes, d) {
      (nodes || []).forEach(function (n) {
        count += 1;
        if (d > maxDepth) maxDepth = d;
        walk(n.children, d + 1);
      });
    })(V.catTree || [], 1);
    return {
      total: total,
      count: count,
      maxDepth: maxDepth,
      categorized: categorized,
      uncategorized: total == null ? null : Math.max(0, total - categorized),
    };
  }

  function updatePageMeta(V, nums) {
    if (!V || !V.root) return;
    var n = nums || catNumbers(V);
    var total = V.totalProductsAll ?? V.total;
    const categoryCount = V.categoriesLoaded || V.share ? n.count : null;
    [['#pbCatTotal', categoryCount], ['#pbProdHeadCats', categoryCount], ['#pbProdHeadTotal', total]].forEach(function (pair) {
      var el = V.root.querySelector(pair[0]);
      if (el) el.textContent = fmtNum(pair[1]);
    });
  }

  function catRowHtml(V, node, depth) {
    var kids = node.children || [];
    var open = V.openCats.has(node.id);
    var active = V.catFilter === node.id;
    var pad = 5 + (depth - 1) * 18;
    return '<div class="pb-cat-row' + (active ? ' is-active' : '') + (depth > 1 ? ' is-child' : ' is-root') + '" data-cat="' + esc(node.id) + '" style="padding-left:' + pad + 'px">' +
      (kids.length
        ? '<button type="button" class="pb-cat-twist" data-cat-twist="' + esc(node.id) + '" title="展开/收起" aria-label="展开/收起">' + (open ? ICON.chevDown : ICON.chevRight) + '</button>'
        : '<span class="pb-cat-twist is-empty"></span>') +
      (depth > 1 ? '<span class="pb-cat-ico is-dot"></span>' : '<span class="pb-cat-ico">' + ICON.folder + '</span>') +
      '<span class="pb-cat-name" title="' + esc(node.name) + '">' + esc(node.name) + '</span>' +
      '<span class="pb-cat-count">' + fmtNum(node._count) + '</span>' +
      (V.shareId || !(allowed('share') || allowed('manageCategories')) ? '' :
        '<span class="pb-cat-acts">' +
        (allowed('share') ? '<button type="button" class="pb-cat-act" data-cat-act="share" data-cat-id="' + esc(node.id) + '" title="共享此分类" aria-label="共享此分类">' + ICON.share + '</button>' : '') +
        (allowed('manageCategories') ?
          (depth < 5 ? '<button type="button" class="pb-cat-act" data-cat-act="add" data-cat-id="' + esc(node.id) + '" title="新建子分类" aria-label="新建子分类">' + ICON.plus + '</button>' : '') +
        '<button type="button" class="pb-cat-act" data-cat-act="rename" data-cat-id="' + esc(node.id) + '" title="重命名" aria-label="重命名">' + ICON.pencil + '</button>' +
        '<button type="button" class="pb-cat-act danger" data-cat-act="del" data-cat-id="' + esc(node.id) + '" title="删除分类" aria-label="删除分类">' + ICON.trash + '</button>' +
        '' : '') + '</span>') +
      '</div>';
  }

  function catEditHtml(V, depth) {
    var pad = 5 + (depth - 1) * 18;
    var name = V.catEdit && V.catEdit.name ? V.catEdit.name : '';
    return '<div class="pb-cat-edit" data-cat-edit="1" style="padding-left:' + pad + 'px">' +
      '<span class="pb-cat-twist is-empty"></span>' +
      (depth > 1 ? '<span class="pb-cat-ico is-dot"></span>' : '<span class="pb-cat-ico">' + ICON.folder + '</span>') +
      '<input type="text" class="pb-cat-edit-input" id="pbCatEditInput" value="' + esc(name) + '" placeholder="输入分类名称" maxlength="40" autocomplete="off" />' +
      '<button type="button" class="pb-cat-mini is-ok" data-cat-act="commit" title="保存（Enter）">' + ICON.check + '</button>' +
      '<button type="button" class="pb-cat-mini" data-cat-act="cancel" title="取消（Esc）">' + ICON.close + '</button>' +
      '</div>';
  }

  function catTreeRows(V) {
    var q = String(V.catSearch || '').trim().toLowerCase();
    var filter = null;
    if (q) {
      var keep = {};
      var forceOpen = {};
      (function walk(nodes) {
        var any = false;
        (nodes || []).forEach(function (n) {
          var self = String(n.name || '').toLowerCase().indexOf(q) >= 0;
          var childHit = walk(n.children);
          if (self || childHit) {
            keep[n.id] = true;
            if (childHit) forceOpen[n.id] = true;
            any = true;
          }
        });
        return any;
      })(V.catTree);
      filter = { keep: keep, open: forceOpen };
    }

    var html = '';
    function renderEdit(parentId, depth) {
      if (!V.catEdit || V.catEdit.mode !== 'new') return '';
      if (String(V.catEdit.parentId || '') !== String(parentId || '')) return '';
      return catEditHtml(V, depth);
    }
    html += renderEdit('', 1);
    function nodes(list, depth) {
      (list || []).forEach(function (n) {
        if (filter && !filter.keep[n.id]) return;
        if (V.catEdit && V.catEdit.mode === 'rename' && V.catEdit.id === n.id) {
          html += catEditHtml(V, depth);
        } else {
          html += catRowHtml(V, n, depth);
        }
        var open = filter ? !!filter.open[n.id] : V.openCats.has(n.id);
        html += renderEdit(n.id, depth + 1);
        if (open) nodes(n.children, depth + 1);
      });
    }
    nodes(V.catTree, 1);
    return html;
  }

  function catFootHtml(nums, V) {
    var stats = '<div class="pb-prod-cat-stats"><b>' + nums.count + '</b> 个分类<i>·</i><b>' + fmtNum(nums.total) + '</b> 个产品</div>';
    if (V && V.shareId) {
      return stats + '<span class="pb-prod-cat-foot-note">只读</span>';
    }
    return stats + (allowed('manageCategories')
      ? '<button type="button" class="pb-prod-cat-manage" data-act="manage-cats">' + ICON.sliders + '整理分类</button>' : '');
  }

  function focusCatEdit(V) {
    if (!V.catEdit || !V.root) return;
    var input = V.root.querySelector('#pbCatEditInput');
    if (!input) return;
    setTimeout(function () {
      if (!input.isConnected) return;
      input.focus();
      input.select();
    }, 20);
  }

  function renderCatPanel(V) {
    if (!V.root) return;
    var box = V.root.querySelector('#pbProductsCatBody');
    var foot = V.root.querySelector('#pbCatFoot');
    if (!box) return;
    if (V.catError) {
      box.innerHTML = '<div class="pb-cat-error">' + esc(V.catError) + '</div>' +
        '<button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-act="retry-all">重试</button>';
      if (foot) foot.innerHTML = '';
      return;
    }
    var nums = catNumbers(V);
    var html = '';
    html += '<div class="pb-cat-row is-sys' + (V.catFilter === 'all' ? ' is-active' : '') + '" data-cat="all">' +
      '<span class="pb-cat-twist is-empty"></span>' +
      '<span class="pb-cat-ico">' + ICON.boxIcon + '</span>' +
      '<span class="pb-cat-name">全部产品</span>' +
      '<span class="pb-cat-count">' + fmtNum(nums.total) + '</span>' +
      '</div>';
    html += '<div class="pb-cat-row is-sys' + (V.catFilter === 'uncat' ? ' is-active' : '') + '" data-cat="uncat">' +
      '<span class="pb-cat-twist is-empty"></span>' +
      '<span class="pb-cat-ico">' + ICON.inbox + '</span>' +
      '<span class="pb-cat-name">未分类</span>' +
      '<span class="pb-cat-count">' + fmtNum(nums.uncategorized) + '</span></div>';
    html += '<div class="pb-cat-sep"></div>';
    var treeHtml = catTreeRows(V);
    html += treeHtml;
    if (!V.catTree.length) html += '<div class="pb-cat-empty">' + (V.shareId ? '该共享下没有分类' : '尚无分类，点右上角 + 新建') + '</div>';
    else if (V.catSearch && !treeHtml) html += '<div class="pb-cat-empty">没有匹配的分类</div>';
    box.innerHTML = html;
    if (foot) foot.innerHTML = catFootHtml(nums, V);
    updatePageMeta(V, nums);
    focusCatEdit(V);
  }

  function pageNumbers(page, pages) {
    if (pages <= 7) {
      var all = [];
      for (var i = 1; i <= pages; i += 1) all.push(i);
      return all;
    }
    if (page <= 4) return [1, 2, 3, 4, 5, '…', pages];
    if (page >= pages - 3) return [1, '…', pages - 4, pages - 3, pages - 2, pages - 1, pages];
    return [1, '…', page - 1, page, page + 1, '…', pages];
  }

  function renderList(V) {
    if (!V.root) return;
    var box = V.root.querySelector('#pbProductsList');
    if (!box) return;
    updatePageMeta(V);
    syncBulkShareControls(V);
    var catLabel = '';
    if (V.catFilter === 'uncat') catLabel = '未分类';
    else if (V.catFilter !== 'all') {
      var catObj = findCat(V, V.catFilter);
      catLabel = catObj ? catObj.name : '';
    }
    var listTitle = V.root.querySelector('#pbProdListTitle');
    if (listTitle) listTitle.textContent = catLabel || '全部产品';
    var totalEl = V.root.querySelector('#pbProdTotal');
    if (totalEl) totalEl.textContent = fmtNum(V.loading ? null : V.total) + ' 个';

    if (V.loading) {
      box.innerHTML = '<div class="pb-prod-skeleton">' +
        Array.from({ length: 8 }).map(function () {
          return '<div class="pb-prod-skeleton-card"><span></span><i></i><b></b><em></em></div>';
        }).join('') + '</div>';
      renderFilterTags(V, catLabel);
      return;
    }
    if (V.error) {
      box.innerHTML = '<div class="pb-empty pb-prod-empty"><div class="ico">⚠</div><div>' + esc(V.error) +
        '</div><div class="pb-mt-16"><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-act="retry">重试</button></div></div>';
      renderFilterTags(V, catLabel);
      return;
    }
    var items = V.items || [];
    if (!items.length) {
      /* 组织空间且组织里确实没有产品：给带组织名的引导，而不是裸空态 */
      var orgCtx = isOrgSpace() ? (window.PB_PERM && window.PB_PERM.currentOrg) : null;
      var noFilter2 = !(V.keyword || V.modelFilter !== 'all' || V.policyFilter !== 'all' || (V.catFilter && V.catFilter !== 'all'));
      if (orgCtx && noFilter2 && !(V.total > 0)) {
        var orgName = orgCtx.name || orgCtx.orgName || '当前组织';
        box.innerHTML = '<div class="pb-empty pb-prod-empty" style="padding:72px 20px">' +
          '<div style="width:64px;height:64px;border-radius:18px;background:#eef4ff;display:grid;place-items:center;margin:0 auto 18px">' +
          '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="#1d70ff" stroke-width="1.6"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg></div>' +
          '<div style="font-size:15px;font-weight:600;color:#2b3a52">「' + esc(orgName) + '」还没有发布任何产品</div>' +
          '<div style="font-size:13px;color:#7d8ba1;margin-top:9px;line-height:1.8">' +
          (allowed('importStep') ? '可通过页面上方的「导入 STEP」添加产品。' : '请联系项目负责人添加产品。') + '</div></div>';
        renderFilterTags(V, catLabel);
        var emptyAll2 = V.root.querySelector('[data-check-all]');
        if (emptyAll2) { emptyAll2.checked = false; emptyAll2.indeterminate = false; }
        return;
      }
      box.innerHTML = '<div class="pb-empty pb-prod-empty"><div class="ico">◫</div><div>没有符合条件的产品</div>' +
        (V.keyword || V.modelFilter !== 'all' || V.policyFilter !== 'all' ? '<div class="pb-mt-16"><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-act="clear-filters">清除筛选</button></div>' : '') +
        '</div>';
      renderFilterTags(V, catLabel);
      var emptyAll = V.root.querySelector('[data-check-all]');
      if (emptyAll) { emptyAll.checked = false; emptyAll.indeterminate = false; }
      return;
    }
    var pageSize = V.pageSize || PAGE_SIZE;
    var pages = Math.max(1, Math.ceil((V.total || 0) / pageSize));
    var allChecked = items.every(function (p) { return V.selected.has(p.id); });
    var someChecked = items.some(function (p) { return V.selected.has(p.id); });
    var canDeleteCard = !V.shareId && allowed('deleteProduct');
    var canShareCard = !V.shareId && allowed('share');
    var canDragCard = !V.shareId && allowed('editProduct');
    var cardShareSummary = canShareCard ? quickShareSummary(readQuickSharePrefs(V)) : '';
    var cards = items.map(function (p) {
      var eff = effective(V, p);
      var active = V.selectedId === p.id;
      var checked = V.selected.has(p.id);
      var src = attributionOf(V, p);
      var sourceHtml = '';
      if (V.shareId) {
        /* 共享资料：卡片上显示分享人 / 组织 */
        var shIt = (V.share && V.share.item) || {};
        var shName = shIt.ownerName || shIt.createdBy || '';
        if (shName) {
          var shTag = (shIt.ownerType === 'org' ? '组织 · ' : '个人 · ') + shName;
          sourceHtml = '<div class="pb-prod-source">由 ' + esc(shTag) + ' 分享</div>';
        }
      } else if (isOrgSpace()) {
        sourceHtml = '<div class="pb-prod-source">' + (src ? '由 ' + esc(src) + ' 共享' : '由 ' + esc(creatorLabel(p)) + ' 制作') + '</div>';
      }
      var m = modelStatusMeta(eff.modelStatus);
      var pm = policyMeta(eff.policy);
      var policyIcon = pm.icon === 'lock' ? ICON.lock : (pm.icon === 'down' ? ICON.downloadSmall : ICON.lock);
      var titleActions = '';
      if (canShareCard) {
        titleActions += '<button type="button" class="pb-prod-card-share" data-quick-share-card="' + esc(p.id) + '" title="共享到公共区（' + esc(cardShareSummary) + '）" aria-label="共享产品 ' + esc(p.name || '') + ' 到公共区">' + ICON.share + '</button>';
      }
      if (canDeleteCard) {
        titleActions += '<button type="button" class="pb-prod-card-del" data-del-card="' + esc(p.id) + '" title="删除产品" aria-label="删除产品 ' + esc(p.name || '') + '">' + ICON.trash + '</button>';
      }
      return '<article class="pb-prod-card' + (active ? ' is-active' : '') + (checked ? ' is-checked' : '') + '" data-pid="' + esc(p.id) + '"' + (canDragCard ? ' draggable="true" title="双击进入编辑；拖拽到左侧分类可归类（可先勾选多个）"' : '') + '>' +
        '<div class="pb-prod-card-thumb">' +
          (eff.cover
            ? '<img src="' + esc(eff.cover) + '" alt="' + esc(p.name || '') + '" loading="lazy" draggable="false" />'
            : '<div class="pb-prod-noimg">暂无产品图</div>') +
          (V.shareId || !(allowed('editProduct') || allowed('share')) ? '' :
            '<label class="pb-prod-card-check" data-cover-check title="选择产品">' +
              '<input type="checkbox" data-check-pid="' + esc(p.id) + '"' + (checked ? ' checked' : '') + ' aria-label="选择 ' + esc(p.name || '产品') + '" />' +
              '<span class="pb-prod-check-ui"></span>' +
            '</label>') +
          '<button type="button" class="pb-prod-card-more" data-more-card="' + esc(p.id) + '" title="查看详情与更多操作" aria-label="查看详情">' + ICON.more + '</button>' +
          catChipHtml(V, p) +
        '</div>' +
        '<div class="pb-prod-card-body">' +
          '<div class="pb-prod-card-titlerow">' +
            '<h3 class="pb-prod-card-title" title="' + esc(p.name || '') + '">' + esc(p.name || '未命名产品') + '</h3>' +
            (titleActions ? '<div class="pb-prod-card-actions">' + titleActions + '</div>' : '') +
          '</div>' +
          '<div class="pb-prod-card-meta">' +
            '<span class="pb-prod-code">' + esc(p.modelCode || '—') + '</span>' +
          '</div>' +
          sourceHtml +
          '<div class="pb-prod-card-foot">' +
            '<span class="pb-prod-state ' + esc(String(m.cls || '').replace('pb-tag-', 'is-')) + '"><i style="background:' + m.dot + '"></i>' + esc(m.label) + '</span>' +
            (eff.priceLabel ? '<span class="pb-prod-price">' + esc(eff.priceLabel) + '</span>' : '') +
            '<span class="pb-prod-policy" title="' + esc(pm.label) + '">' + policyIcon + esc(pm.label) + '</span>' +
          '</div>' +
        '</div>' +
      '</article>';
    }).join('');
    var gridTpl = V.gridCols ? ('repeat(' + V.gridCols + ',minmax(0,1fr))') : 'repeat(4,minmax(0,1fr))';
    var pageBtns = pageNumbers(V.page, pages).map(function (n) {
      if (n === '…') return '<span class="pb-prod-page-ellipsis">…</span>';
      return '<button type="button" class="pb-prod-page-btn' + (n === V.page ? ' is-current' : '') + '" data-goto-page="' + n + '"' +
        (n === V.page ? ' aria-current="page"' : '') + '>' + n + '</button>';
    }).join('');
    box.innerHTML = '' +
      '<div class="pb-prod-grid" style="grid-template-columns:' + gridTpl + '">' + cards + '</div>' +
      '<div class="pb-prod-pager">' +
        '<div class="pb-prod-pager-info">共 <b>' + fmtNum(V.total || 0) + '</b> 个产品<i>·</i>每页 ' + pageSize + ' 项</div>' +
        '<div class="pb-prod-pager-btns">' +
          '<button type="button" class="pb-prod-page-arrow" data-goto-page="' + (V.page - 1) + '"' + (V.page <= 1 ? ' disabled' : '') + ' aria-label="上一页">' + ICON.arrowL + '</button>' +
          pageBtns +
          '<button type="button" class="pb-prod-page-arrow" data-goto-page="' + (V.page + 1) + '"' + (V.page >= pages ? ' disabled' : '') + ' aria-label="下一页">' + ICON.arrowR + '</button>' +
        '</div>' +
      '</div>';
    var checkAll = V.root.querySelector('[data-check-all]');
    if (checkAll) {
      checkAll.checked = !!allChecked;
      checkAll.indeterminate = !allChecked && someChecked;
    }
    renderFilterTags(V, catLabel);
  }

  function renderFilterTags(V, catLabel) {
    if (!V || !V.root) return;
    var el = V.root.querySelector('#pbFilterTags');
    if (!el) return;
    var tags = [];
    if (V.keyword) tags.push('<span class="pb-prod-tag">搜索：' + esc(V.keyword) + '<button type="button" data-act="clear-search" aria-label="清除搜索">' + ICON.close + '</button></span>');
    if (V.modelFilter !== 'all') {
      var mm = modelStatusMeta(V.modelFilter);
      tags.push('<span class="pb-prod-tag">' + esc(mm.label) + '<button type="button" data-act="clear-model-filter" aria-label="清除模型状态筛选">' + ICON.close + '</button></span>');
    }
    if (V.policyFilter !== 'all') {
      tags.push('<span class="pb-prod-tag">' + esc(policyMeta(V.policyFilter).label) + '<button type="button" data-act="clear-policy-filter" aria-label="清除下载权限筛选">' + ICON.close + '</button></span>');
    }
    if (catLabel && catLabel !== '全部产品') {
      tags.push('<span class="pb-prod-tag is-cat">' + esc(catLabel) + '<button type="button" data-act="clear-cat-filter" aria-label="清除分类筛选">' + ICON.close + '</button></span>');
    }
    el.innerHTML = tags.join('');
    el.style.display = tags.length ? 'flex' : 'none';
  }

  function renderPreview(V) {
    if (!V.root) return;
    var box = V.root.querySelector('#pbProductsPreview');
    var backdrop = V.root.querySelector('#pbProductsBackdrop');
    if (!box) return;
    box.classList.toggle('open', !!V.drawerOpen);
    box.style.display = V.drawerOpen ? '' : 'none';
    if (backdrop) backdrop.style.display = V.drawerOpen ? '' : 'none';
    var closeBtn = '<button type="button" class="pb-drawer-close" aria-label="关闭详情" title="关闭详情" data-act="close-drawer">✕</button>';
    if (!V.drawerOpen) { box.innerHTML = closeBtn; return; }
    var d = V.detail;
    if (!d || (V.selectedId && d.id !== V.selectedId)) {
      box.innerHTML = closeBtn + '<div class="pb-empty" style="padding:64px 12px">' +
        (V.detailError ? ('<div class="ico">⚠</div><div>' + esc(V.detailError) + '</div>') : (V.detailLoading ? '加载预览…' : '选择产品查看预览')) +
        '</div>';
      return;
    }
    if (V.shareId) { renderSharePreview(V, box, closeBtn, d); return; }
    var modelStatus = d.modelStatus || (d.model && d.model.convertStatus) || (d.model ? 'success' : 'queued');
    var title = (d.name || '未命名产品') + (d.modelCode ? ' ' + d.modelCode : '');
    var params = (d.parameters || []).slice(0, 6);
    var docs = d.documents || [];
    var canEdit = d.capabilities?.edit === true;
    var canShare = d.capabilities?.share === true;
    var media = d.coverAssetId
      ? '<img src="' + esc(assetUrl(d.coverAssetId)) + '" alt="" style="max-width:100%;max-height:100%;object-fit:contain" />'
      : '<div class="pb-preview-empty"' + (canEdit ? ' data-act="edit" style="cursor:pointer"' : '') + '>' +
      '<span style="display:inline-flex;width:28px;height:28px">' + ICON.image + '</span><span>暂无封面</span>' +
      (canEdit ? '<em>可在「编辑产品」中上传封面，或在三维视图点「定图」</em>' : '') + '</div>';
    var paramsHtml = params.map(function (p) {
      return '<span class="k">' + esc(p.name) + '</span><span class="v">' + esc(p.valueText || '') + (p.unit ? ' ' + esc(p.unit) : '') + '</span>';
    }).join('');
    var docsHtml = docs.map(function (doc) {
      var icon = doc.kind === 'step' ? ICON.file : doc.kind === 'pdf' ? ICON.pdf : ICON.image;
      var size = doc.size != null ? doc.size : (doc.sizeBytes != null ? doc.sizeBytes : null);
      var meta = fmtBytes(size) + ' · ' + localDate(doc.createdAt || doc.updatedAt || null);
      return '<div class="pb-file-row">' + icon +
        '<div class="pb-flex-1"><div style="font-size:13px">' + esc(doc.name || '未命名文件') + '</div>' +
        '<div class="meta">' + esc(meta) + '</div></div>' +
        '<span style="color:var(--pb-text-3);display:inline-flex">' + ICON.downloadSmall + '</span>' +
        '</div>';
    }).join('');
    box.innerHTML = closeBtn +
      '<div class="pb-preview-head">' +
      '<strong class="pb-preview-title" title="' + esc(title) + '">' + esc(title) + '</strong>' +
      modelStatusTag(modelStatus, true) +
      '</div>' +
      '<div class="pb-preview-body">' +
      '<div class="pb-preview-media"><div class="pb-preview-img mt-8" style="margin-top:12px">' + media + '</div></div>' +
      '<div class="pb-preview-info">' +
      '<div style="margin-top:16px;display:flex;justify-content:space-between;align-items:center">' +
      '<strong>基本参数</strong>' + (canEdit ? '<span style="color:var(--pb-blue);cursor:pointer;font-size:13px" data-act="edit">编辑</span>' : '') + '</div>' +
      '<div class="pb-params-grid mt-8">' + paramsHtml + '</div>' +
      '<div class="pb-divider"></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center">' +
      '<strong>相关文件（' + docs.length + '）</strong>' +
      (canEdit ? '<span style="color:var(--pb-blue);cursor:pointer;font-size:13px" data-act="edit">+ 上传文件</span>' : '') + '</div>' +
      docsHtml +
      '</div></div>' +
      '<div class="pb-detail-actions">' +
      (canEdit ? '<button type="button" class="pb-btn pb-btn-primary" data-act="edit">' + ICON.edit + '编辑产品</button>' : '') +
      '<button type="button" class="pb-btn pb-btn-secondary" data-act="preview-book">' + ICON.eye + '只读预览</button>' +
      (canShare ? '<button type="button" class="pb-btn pb-btn-secondary" data-act="share">' + ICON.share + '分享单品</button>' : '') +
      '<button type="button" class="pb-btn pb-btn-secondary" data-act="share-record">' + ICON.share + '共享资料</button>' +
      '</div>';
  }

  /* 共享只读视图的详情抽屉：内容与产品管理一致，但去掉编辑/上传/共享入口，
   * 文件下载走共享作用域接口，且受共享等级（仅浏览/可下载）限制。 */
  function renderSharePreview(V, box, closeBtn, d) {
    var modelStatus = d.modelStatus || (d.model && d.model.convertStatus) || 'none';
    var title = (d.name || '未命名产品') + (d.modelCode ? ' ' + d.modelCode : '');
    var params = (d.parameters || []).slice(0, 6);
    var docs = d.documents || [];
    var canDownload = !!(V.share && V.share.canDownload);
    var media = d.coverAssetId
      ? '<img src="' + esc(assetUrl(d.coverAssetId)) + '" alt="" style="max-width:100%;max-height:100%;object-fit:contain" />'
      : '<div class="pb-preview-empty"><span style="display:inline-flex;width:28px;height:28px">' + ICON.image + '</span><span>暂无封面</span></div>';
    var paramsHtml = params.map(function (p) {
      return '<span class="k">' + esc(p.name) + '</span><span class="v">' + esc(p.valueText || '') + (p.unit ? ' ' + esc(p.unit) : '') + '</span>';
    }).join('');
    var docsHtml = docs.map(function (doc) {
      var icon = doc.kind === 'step' ? ICON.file : doc.kind === 'pdf' ? ICON.pdf : ICON.image;
      var size = doc.size != null ? doc.size : (doc.sizeBytes != null ? doc.sizeBytes : null);
      var meta = fmtBytes(size) + ' · ' + localDate(doc.createdAt || doc.updatedAt || null);
      var inner = icon +
        '<div class="pb-flex-1"><div style="font-size:13px">' + esc(doc.name || '未命名文件') + '</div>' +
        '<div class="meta">' + esc(meta) + '</div></div>' +
        (doc.downloadable
          ? '<span style="color:var(--pb-blue);display:inline-flex">' + ICON.downloadSmall + '</span>'
          : '<span class="pb-tag pb-tag-gray">仅浏览</span>');
      if (doc.downloadable && shareDocUrl(V, doc)) {
        return '<a class="pb-file-row" style="text-decoration:none;color:inherit" href="' + esc(shareDocUrl(V, doc)) + '" target="_blank" rel="noopener">' + inner + '</a>';
      }
      return '<div class="pb-file-row">' + inner + '</div>';
    }).join('');
    box.innerHTML = closeBtn +
      '<div class="pb-preview-head">' +
      '<strong class="pb-preview-title" title="' + esc(title) + '">' + esc(title) + '</strong>' +
      modelStatusTag(modelStatus, true) +
      '</div>' +
      '<div class="pb-preview-body">' +
      '<div class="pb-preview-media"><div class="pb-preview-img mt-8" style="margin-top:12px">' + media + '</div></div>' +
      '<div class="pb-preview-info">' +
      '<div style="margin-top:16px"><strong>基本参数</strong></div>' +
      '<div class="pb-params-grid mt-8">' + (paramsHtml || '<span class="pb-text-3" style="font-size:12.5px">暂无参数</span>') + '</div>' +
      '<div class="pb-divider"></div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center">' +
      '<strong>相关文件（' + docs.length + '）</strong>' +
      '<span class="pb-tag pb-tag-gray">共享资料</span></div>' +
      (docsHtml || '<div class="pb-text-3" style="font-size:12.5px;margin-top:8px">暂无资料文件</div>') +
      '</div></div>' +
      '<div class="pb-detail-actions">' +
      '<button type="button" class="pb-btn pb-btn-primary" data-act="preview-book">' + ICON.eye + '只读预览产品书</button>' +
      '<button type="button" class="pb-btn pb-btn-secondary" data-act="close-drawer">关闭</button>' +
      '</div>' +
      (docs.length && !canDownload ? '<div class="pb-text-3" style="font-size:12px;margin-top:10px">' + (V.share && V.share.permissionLevel === 'model' ? '当前共享等级为「可下载模型」，资料文件不可下载；如需下载请联系发布人调整等级。' : '当前共享等级为「仅浏览」，不能下载文件；如需下载请联系发布人调整等级。') + '</div>' : '');
  }

  /* ---------------------------------------------------------------- 动作 */

  async function refreshCounts(V) {
    await loadCategories(V);
    // 分类可能在「整理分类」里被删掉：筛选条件失效时回到全部产品
    if (V.catFilter !== 'all' && V.catFilter !== 'uncat' && !findCat(V, V.catFilter)) {
      V.catFilter = 'all';
      V.page = 1;
    }
    if (V.mode === 'legacy') {
      await loadAllProducts(V);
      buildCategoryCounts(V);
      renderCatPanel(V);
    }
  }

  /** 产品卡片上的直删按钮：二次确认后调用删除接口，并刷新列表、分类计数与右侧预览。 */
  async function deleteProductFromCard(V, id) {
    if (!V || !id || V.shareId) return;
    if (V.deleting && V.deleting.has(id)) return;
    var p = (V.items || []).filter(function (x) { return x && x.id === id; })[0]
      || (V.details && V.details.get && V.details.get(id)) || {};
    var name = p.name || '未命名产品';
    var ok = true;
    if (window.PB_UI && typeof window.PB_UI.confirm === 'function') {
      ok = await window.PB_UI.confirm({
        title: '删除产品“' + name + '”？',
        html: '<div class="pb-cm-confirm-text">删除后不可恢复，并会同步从客户产品书中移除。<br>该产品的三维模型、源文件、资料及完整项目文件将不再可用。</div>',
        okText: '删除产品',
        danger: true,
      });
    } else {
      ok = window.confirm('删除产品“' + name + '”？\n删除后不可恢复，并会同步从客户产品书中移除。');
    }
    if (!ok) return;
    if (!V.deleting) V.deleting = new Set();
    V.deleting.add(id);
    try {
      await api('/api/products/' + encodeURIComponent(id), { method: 'DELETE' });
      DETAIL_CACHE.delete(id);
      if (V.details && V.details.delete) V.details.delete(id);
      if (V.selected && V.selected.delete) V.selected.delete(id);
      if (V.selectedId === id) {
        V.selectedId = null;
        V.detail = null;
        V.drawerOpen = false;
      }
      var remaining = Math.max(0, Number(V.total || 0) - 1);
      var size = Number(V.pageSize || PAGE_SIZE) || PAGE_SIZE;
      var pages = Math.max(1, Math.ceil(remaining / size));
      if (V.page > pages) V.page = pages;
      CATALOG_DIRTY = true;
      if (PB().ensureCatalog) { try { await PB().ensureCatalog(true); } catch (e) { /* 列表稍后重新拉取 */ } }
      if (current !== V || V.disposed) return;
      await refreshCounts(V);
      if (current !== V || V.disposed) return;
      await loadList(V);
      if (current !== V || V.disposed) return;
      renderPreview(V);
      toast('产品「' + name + '」已删除');
    } catch (e) {
      toast('删除失败：' + ((e && e.message) || e), true);
    } finally {
      if (V.deleting) V.deleting.delete(id);
    }
  }

  async function createProduct(V) {
    try {
      var res = await api('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '未命名产品', modelCode: 'NEW-' + (Date.now() % 10000) })
      });
      var id = res && (res.id || (res.data && res.data.id));
      if (!id) throw new Error('新建产品接口返回缺少产品 ID');
      toast('已创建新产品草稿');
      DETAIL_CACHE.clear();
      CATALOG_DIRTY = true;
      enterWorkbench(id);
    } catch (e) {
      if (e && e.status === 404) toast('新建产品接口尚未就绪（api-dev 扩展中），请稍后重试', true);
      else toast(e && e.message ? e.message : '新建产品失败', true);
    }
  }

  /* ------------------------------------------------------------ 分类维护 */
  function findCat(V, id) {
    var list = V.categoriesFlat || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  /** 分类链路：顶级 → 当前分类（卡片上只取「一级 › 末级」两级） */
  function catChain(V, id) {
    var list = V.categoriesFlat || [];
    var byId = {};
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id) byId[list[i].id] = list[i];
    }
    var out = [];
    var cur = id;
    var guard = 0;
    var seen = {};
    while (cur && byId[cur] && !seen[cur] && guard < 10) {
      seen[cur] = 1;
      out.unshift(byId[cur]);
      cur = byId[cur].parentId;
      guard += 1;
    }
    return out;
  }

  /**
   * 卡片封面左下角的分类角标。
   * 规则：一级 › 末级（中间层省略），完整路径进 title；
   *       点击 / 回车 = 按该分类筛选；未分类显示灰字不可点；共享只读视图不可点。
   */
  function catChipHtml(V, p) {
    var ch = catChain(V, p && p.categoryId);
    if (!ch.length) {
      var fallback = (p && p.categoryName) || '';
      return '<span class="pb-card-cat is-empty"' + (fallback ? ' title="' + esc(fallback) + '"' : '') + '>'
        + esc(fallback || '未分类') + '</span>';
    }
    var leaf = ch[ch.length - 1].name;
    var root = ch.length > 1 ? ch[0].name : '';
    var full = ch.map(function (c) { return c.name; }).join(' / ');
    var clickable = !V.shareId && !!(p && p.categoryId);
    return '<span class="pb-card-cat' + (clickable ? '' : ' is-static') + '"'
      + (clickable ? ' role="button" tabindex="0" data-cat="' + esc(p.categoryId) + '"' : '')
      + ' title="' + esc(full) + (clickable ? '（点击按此分类筛选）' : '') + '"'
      + (clickable ? ' aria-label="分类：' + esc(full) + '，点击按此分类筛选"' : '') + '>'
      + (root ? '<span class="cc-root">' + esc(root) + '</span><span class="cc-sep" aria-hidden="true">›</span>' : '')
      + '<span class="cc-leaf">' + esc(leaf) + '</span>'
      + '</span>';
  }

  function catChildCount(V, id) {    return (V.categoriesFlat || []).filter(function (c) { return c && c.parentId === id; }).length;
  }

  function catCount(V, id) {
    var found = 0;
    (function walk(nodes) {
      (nodes || []).forEach(function (n) {
        if (n.id === id) { found = n._count || 0; return; }
        walk(n.children);
      });
    })(V.catTree);
    return found;
  }

  function startCatEdit(V, editing) {
    V.catEdit = editing;
    renderCatPanel(V);
  }

  async function commitCatEdit(V) {
    if (!V.catEdit || V.catBusy) return;
    var input = V.root && V.root.querySelector('#pbCatEditInput');
    var name = String((input && input.value) || '').trim();
    if (!name) {
      toast('分类名称不能为空', true);
      if (input) input.focus();
      return;
    }
    var editing = V.catEdit;
    V.catBusy = true;
    try {
      if (editing.mode === 'new') {
        await api('/api/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name, parentId: editing.parentId || null }),
        });
        if (editing.parentId) V.openCats.add(editing.parentId);
        toast('已新建分类「' + name + '」');
      } else {
        await api('/api/categories/' + encodeURIComponent(editing.id), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name }),
        });
        toast('分类已重命名为「' + name + '」');
      }
      V.catEdit = null;
      CATALOG_DIRTY = true;
      await refreshCounts(V);
      loadList(V);
    } catch (e) {
      toast((e && e.message) || '保存分类失败', true);
    } finally {
      V.catBusy = false;
    }
  }

  async function removeCategory(V, id) {
    var node = findCat(V, id);
    if (!node || V.catBusy) return;
    var parent = node.parentId ? findCat(V, node.parentId) : null;
    var target = parent ? '「' + parent.name + '」' : '「未分类」';
    var count = catCount(V, id);
    var kids = catChildCount(V, id);
    var lines = [];
    if (count) lines.push('该分类（含子分类）下的 <b>' + count + '</b> 个产品会转移到' + target + '。');
    else lines.push('该分类下没有产品。');
    if (kids) lines.push('其子分类会一并提升到' + target + '。');
    lines.push('产品本身不会被删除。');
    var ok = true;
    if (window.PB_UI && typeof window.PB_UI.confirm === 'function') {
      ok = await window.PB_UI.confirm({
        title: '删除分类“' + node.name + '”？',
        html: '<div class="pb-cm-confirm-text">' + lines.join('<br>') + '</div>',
        okText: '删除分类',
        danger: true,
      });
    } else {
      ok = window.confirm('删除分类“' + node.name + '”？\n' + lines.join('\n').replace(/<[^>]+>/g, ''));
    }
    if (!ok) return;
    V.catBusy = true;
    try {
      await api('/api/categories/' + encodeURIComponent(id), { method: 'DELETE' });
      if (V.catFilter === id) V.catFilter = 'all';
      V.catEdit = null;
      CATALOG_DIRTY = true;
      DETAIL_CACHE.clear();
      toast('分类已删除');
      await refreshCounts(V);
      loadList(V);
    } catch (e) {
      toast((e && e.message) || '删除分类失败', true);
    } finally {
      V.catBusy = false;
    }
  }

  function openCatManager(V) {
    if (!window.PB_CAT_MANAGER || typeof window.PB_CAT_MANAGER.open !== 'function') {
      toast('整理分类组件未加载，请刷新页面', true);
      return;
    }
    window.PB_CAT_MANAGER.open({
      onChanged: function () {
        CATALOG_DIRTY = true;
        if (!V || V.disposed) return;
        refreshCounts(V).then(function () { loadList(V); });
      },
      onViewUncat: function () {
        if (!V || V.disposed) return;
        V.catFilter = 'uncat';
        V.page = 1;
        renderCatPanel(V);
        loadList(V);
      },
    });
  }

  function openBook(id) {
    if (!id) return;
    var path = bookProductPath(id);
    var url = /^https?:\/\//i.test(path) ? path : location.origin + path;
    window.open(url, '_blank', 'noopener');
  }

  function shareOptsBase() {
    return {
      fileSpace: '',
      ownerType: isOrgSpace() ? 'org' : 'user',
      target: isOrgSpace() ? 'org' : 'public',
    };
  }

  function openAllProductsShare(V, extra) {
    var pb = PB();
    if (typeof pb.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    pb.openShareModal(Object.assign({}, shareOptsBase(), extra || {}, {
      scopeType: 'productsAll',
      onDone: function () { return loadOrgAttribution(V).then(function () { renderList(V); }); },
    }));
  }

  function openProductShare(V, id) {
    if (!id) return;
    var pb = PB();
    if (typeof pb.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    var hit = (V.items || []).filter(function (x) { return x.id === id; })[0] || (V.details && V.details.get && V.details.get(id));
    pb.openShareModal(Object.assign({}, shareOptsBase(), {
      scopeType: 'product',
      scopeId: id,
      scopeName: hit && hit.name ? hit.name : '',
      onDone: function () { return loadOrgAttribution(V).then(function () { renderList(V); }); },
    }));
  }

  function openCategoryShare(V, id) {
    if (!id) return;
    var pb = PB();
    if (typeof pb.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    var cat = findCat(V, id);
    pb.openShareModal(Object.assign({}, shareOptsBase(), {
      scopeType: 'category',
      scopeId: id,
      scopeName: cat && cat.name ? cat.name : '',
      onDone: function () { return loadOrgAttribution(V).then(function () { renderList(V); }); },
    }));
  }

  async function shareProduct(id) {
    if (!id) return;
    var path = bookProductPath(id);
    var url = /^https?:\/\//i.test(path) ? path : location.origin + path;
    try {
      var ok = await copyText(url);
      if (ok === false) throw new Error('复制失败');
      toast('已复制单品分享链接');
    } catch (e) {
      toast('复制失败，请手动复制：' + url, true);
    }
  }

  /* ---------------- 批量共享：共享设置 + 一键共享（左上角勾选的产品） ---------------- */
  var QUICK_SHARE_VALIDITIES = {
    forever: { label: '长期有效', ms: 0 },
    '7d': { label: '7 天', ms: 7 * 24 * 3600 * 1000 },
    '30d': { label: '30 天', ms: 30 * 24 * 3600 * 1000 },
    '90d': { label: '90 天', ms: 90 * 24 * 3600 * 1000 }
  };
  var QUICK_SHARE_VALIDITY_ORDER = ['forever', '7d', '30d', '90d'];
  var QUICK_SHARE_LEVEL_LABELS = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件' };

  function quickShareStorageKey() {
    var c = window.PB_PERM || {};
    var acct = c.account || (PB().state && PB().state.user) || 'anonymous';
    return 'pb.products.quickShare.v1:' + acct;
  }
  function readQuickSharePrefs(V) {
    if (V && V.quickSharePrefs) return V.quickSharePrefs;
    var prefs = { permissionLevel: 'download', validity: 'forever' };
    try {
      var saved = JSON.parse(localStorage.getItem(quickShareStorageKey()) || 'null');
      if (saved && ['view', 'model', 'download'].indexOf(saved.permissionLevel) >= 0) prefs.permissionLevel = saved.permissionLevel;
      if (saved && Object.prototype.hasOwnProperty.call(QUICK_SHARE_VALIDITIES, saved.validity)) prefs.validity = saved.validity;
    } catch (e) { /* 隐私模式或设置损坏时回退默认值 */ }
    if (V) V.quickSharePrefs = prefs;
    return prefs;
  }
  function saveQuickSharePrefs(V, prefs) {
    if (V) V.quickSharePrefs = prefs;
    try { localStorage.setItem(quickShareStorageKey(), JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }
  function quickShareSummary(prefs) {
    var level = QUICK_SHARE_LEVEL_LABELS[prefs.permissionLevel] || '可下载全部文件';
    var validity = (QUICK_SHARE_VALIDITIES[prefs.validity] || QUICK_SHARE_VALIDITIES.forever).label;
    return '公共共享区 · ' + level + ' · ' + validity;
  }
  /* 按「共享设置」保存的权限和有效期，把给定产品逐个共享到公共共享区。 */
  async function postQuickShare(V, ids, prefs) {
    var base = shareOptsBase();
    var validity = QUICK_SHARE_VALIDITIES[prefs.validity] || QUICK_SHARE_VALIDITIES.forever;
    var expiresAt = validity.ms ? Date.now() + validity.ms : 0;
    var out = { accepted: 0, pending: 0, dup: 0, failed: 0, succeeded: [], firstError: null };
    for (var i = 0; i < ids.length; i += 1) {
      var id = ids[i];
      try {
        var res = await api('/api/shared/items', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            scopeType: 'product', scopeId: id,
            ownerType: base.ownerType, target: 'public',
            permissionLevel: prefs.permissionLevel, expiresAt: expiresAt
          })
        });
        out.accepted += 1;
        if (res && res.status === 'pending') out.pending += 1;
        out.succeeded.push(id);
      } catch (e) {
        if (e && e.status === 409) { out.dup += 1; out.succeeded.push(id); }
        else { out.failed += 1; if (!out.firstError) out.firstError = e; }
      }
    }
    return out;
  }
  function syncBulkShareControls(V) {
    if (!V || !V.root) return;
    var count = V.selected ? V.selected.size : 0;
    var countEl = V.root.querySelector('#pbProdSelectedCount');
    if (countEl) {
      countEl.textContent = '已选 ' + count + ' 个';
      countEl.classList.toggle('has-selection', count > 0);
    }
    var prefs = readQuickSharePrefs(V);
    var summary = quickShareSummary(prefs);
    Array.prototype.forEach.call(V.root.querySelectorAll('[data-quick-share-card]'), function (b) {
      b.title = '共享到公共区（' + summary + '）';
    });
    var settings = V.root.querySelector('[data-act="share-settings"]');
    if (settings) settings.title = '当前共享设置：' + summary + '（一键共享与卡片共享按钮共用，点击修改）';
    var quick = V.root.querySelector('#pbQuickShare');
    if (quick) {
      var label = quick.querySelector('span');
      if (label) label.textContent = V.bulkSharing ? '共享中…' : '一键共享';
      quick.disabled = !!V.bulkSharing || count === 0;
      quick.title = V.bulkSharing
        ? '正在共享，请稍候…'
        : ('一键共享到公共共享区（' + summary + '）；共享左上角已勾选的 ' + count + ' 个产品');
    }
    var moveSel = V.root.querySelector('#pbMoveSelected');
    if (moveSel) {
      moveSel.disabled = count === 0 || !!V.moveBusy;
      moveSel.title = count > 0
        ? ('将已勾选的 ' + count + ' 个产品移动到指定分类（也可直接拖拽卡片或右键移动）')
        : '请先勾选要移动的产品';
    }
  }
  function openQuickShareSettings(V) {
    if (!V) return;
    var p = PB();
    if (typeof p.openModal !== 'function') { toast('弹窗组件未就绪，请刷新页面', true); return; }
    var prefs = readQuickSharePrefs(V);
    var base = shareOptsBase();
    var orgName = (window.PB_PERM && window.PB_PERM.currentOrg && window.PB_PERM.currentOrg.name) || '当前组织';
    var ownerText = base.ownerType === 'org' ? ('组织 · ' + orgName) : '个人';
    var ownerNote = base.ownerType === 'org'
      ? '以组织身份共享到公共共享区；如你没有直接共享权限，提交后需组织管理员确认。'
      : '以个人身份共享到公共共享区，发布后立即生效。';
    var levelRadios = '<label class="shared-radio"><input type="radio" name="qsLevel" value="model"' + (prefs.permissionLevel === 'model' ? ' checked' : '') + '> 可下载模型</label>' +
      '<label class="shared-radio"><input type="radio" name="qsLevel" value="download"' + (prefs.permissionLevel === 'download' ? ' checked' : '') + '> 可下载全部文件</label>' +
      '<label class="shared-radio"><input type="radio" name="qsLevel" value="view"' + (prefs.permissionLevel === 'view' ? ' checked' : '') + '> 仅浏览</label>';
    var validityOptions = QUICK_SHARE_VALIDITY_ORDER.map(function (key) {
      var v = QUICK_SHARE_VALIDITIES[key];
      return '<option value="' + key + '"' + (prefs.validity === key ? ' selected' : '') + '>' + esc(v.label) + '</option>';
    }).join('');
    var body = '<div class="shared-form pb-quick-share-form">' +
      '<div class="pb-info-bar pb-quick-share-intro">设置保存后，产品卡片上的共享按钮和「一键共享」都会按这里的权限和有效期共享到公共共享区。</div>' +
      '<div class="shared-form-row"><label>共享到</label><div class="pb-text-2" style="font-size:13px">公共共享区</div>' +
        '<div class="pb-text-3" style="font-size:11.5px;margin-top:4px">所有登录用户可见。</div></div>' +
      '<div class="shared-form-row"><label>共享身份</label><div class="pb-text-2" style="font-size:13px">' + esc(ownerText) + '</div>' +
        '<div class="pb-text-3" style="font-size:11.5px;margin-top:4px">' + esc(ownerNote) + '</div></div>' +
      '<div class="shared-form-row"><label>访问权限</label><div class="shared-radios">' + levelRadios + '</div>' +
        '<div class="pb-text-3" id="qsLevelHint" style="font-size:11.5px;margin-top:5px"></div></div>' +
      '<div class="shared-form-row"><label>有效期</label><select id="qsValidity">' + validityOptions + '</select>' +
        '<div class="pb-text-3" style="font-size:11.5px;margin-top:5px">到期后共享自动失效，可在「我的共享」中查看或撤销。</div></div>' +
      '</div>';
    p.openModal({
      title: '共享设置（公共共享区）',
      body: body,
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: function () { p.closeModal(); } },
        { text: '保存设置', cls: 'pb-btn pb-btn-primary', onClick: function () {
          var levelEl = document.querySelector('input[name="qsLevel"]:checked');
          var validityEl = document.getElementById('qsValidity');
          var validity = validityEl && QUICK_SHARE_VALIDITIES[validityEl.value] ? validityEl.value : 'forever';
          var next = {
            permissionLevel: (levelEl && ['view', 'model', 'download'].indexOf(levelEl.value) >= 0) ? levelEl.value : 'download',
            validity: validity
          };
          saveQuickSharePrefs(V, next);
          p.closeModal();
          syncBulkShareControls(V);
          toast('共享设置已保存：' + quickShareSummary(next));
        } },
      ],
    });
    var hint = document.getElementById('qsLevelHint');
    function syncLevelHint() {
      if (!hint) return;
      var current = document.querySelector('input[name="qsLevel"]:checked');
      var v = (current && ['view', 'model', 'download'].indexOf(current.value) >= 0) ? current.value : 'download';
      hint.textContent = v === 'view'
        ? '仅可查看产品资料与三维视图，不能下载文件。'
        : (v === 'model'
          ? '可下载模型（STEP / IGS）与离线三维；资料、海报等其他文件不能下载。'
          : '可下载模型、资料、海报、封面等全部项目文件（含 STEP / IGS）。');
    }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="qsLevel"]'), function (r) {
      r.addEventListener('change', syncLevelHint);
    });
    syncLevelHint();
  }
  async function quickShareSelected(V) {
    if (!V || V.shareId || V.bulkSharing) return;
    if (V.sharingCards && V.sharingCards.size) { toast('正在共享单个产品，请稍候', true); return; }
    if (!allowed('share')) { toast('当前账号没有共享权限', true); return; }
    var ids = V.selected ? Array.from(V.selected) : [];
    if (!ids.length) { toast('请先勾选要共享的产品卡片左上角复选框', true); return; }
    var prefs = readQuickSharePrefs(V);
    V.bulkSharing = true;
    syncBulkShareControls(V);
    var out;
    try { out = await postQuickShare(V, ids, prefs); } finally { V.bulkSharing = false; }
    var accepted = out.accepted, pending = out.pending, dup = out.dup, failed = out.failed;
    var succeeded = out.succeeded, firstError = out.firstError;
    if (succeeded.length) {
      succeeded.forEach(function (pid) { if (V.selected) V.selected.delete(pid); });
      DETAIL_CACHE.clear();
    }
    if (V.disposed || current !== V) return;
    if (succeeded.length) await loadOrgAttribution(V);
    if (V.disposed || current !== V) return;
    renderList(V);
    syncBulkShareControls(V);
    if (succeeded.length) window.dispatchEvent(new CustomEvent('pb:share-changed'));
    if (accepted > 0 && failed === 0) {
      if (pending > 0) toast('已提交 ' + accepted + ' 个产品共享到公共区，等待管理员确认' + (dup ? '，' + dup + ' 个已共享跳过' : ''));
      else toast('已共享 ' + accepted + ' 个产品到公共区（' + (QUICK_SHARE_LEVEL_LABELS[prefs.permissionLevel] || '可下载全部文件') + '）' + (dup ? '，' + dup + ' 个已共享跳过' : ''));
    } else if (accepted > 0) {
      toast('已共享 ' + accepted + ' 个产品' + (pending ? '（' + pending + ' 个待确认）' : '') + (dup ? '，' + dup + ' 个已共享跳过' : '') + '，' + failed + ' 个失败，已保留勾选', true);
    } else if (dup > 0 && failed === 0) {
      toast(dup + ' 个产品此前已共享，已从勾选中移除');
    } else {
      toast('共享失败：' + ((firstError && firstError.message) || (dup ? '所选产品均已共享' : '未知错误')), true);
    }
  }
  /** 产品卡片标题行上的单卡共享按钮：沿用「共享设置」的权限与有效期。 */
  async function quickShareSingle(V, id, btn) {
    if (!V || !id || V.shareId) return;
    if (!allowed('share')) { toast('当前账号没有共享权限', true); return; }
    if (V.bulkSharing) { toast('批量共享进行中，请稍候', true); return; }
    if (!V.sharingCards) V.sharingCards = new Set();
    if (V.sharingCards.has(id)) return;
    var p = (V.items || []).filter(function (x) { return x && x.id === id; })[0]
      || (V.details && V.details.get && V.details.get(id)) || {};
    var name = p.name || '该产品';
    var prefs = readQuickSharePrefs(V);
    V.sharingCards.add(id);
    if (btn) btn.disabled = true;
    var out = null;
    try {
      out = await postQuickShare(V, [id], prefs);
    } finally {
      V.sharingCards.delete(id);
      if (btn && btn.isConnected) btn.disabled = false;
    }
    if (V.disposed || current !== V || !out) return;
    if (out.succeeded.length) {
      if (V.selected) V.selected.delete(id);
      DETAIL_CACHE.clear();
      await loadOrgAttribution(V);
      if (V.disposed || current !== V) return;
      window.dispatchEvent(new CustomEvent('pb:share-changed'));
    }
    renderList(V);
    syncBulkShareControls(V);
    if (out.accepted > 0) {
      if (out.pending > 0) toast('已提交共享「' + name + '」到公共区，等待管理员确认');
      else toast('已共享「' + name + '」到公共区（' + (QUICK_SHARE_LEVEL_LABELS[prefs.permissionLevel] || '可下载全部文件') + '）');
    } else if (out.dup > 0 && out.failed === 0) {
      toast('「' + name + '」此前已共享到公共区，无需重复共享');
    } else {
      toast('共享失败：' + ((out.firstError && out.firstError.message) || '未知错误'), true);
    }
  }

  /* --------------------------------------------------- 产品卡片拖拽归类 */
  var DRAG_MIME = 'application/x-pb-product-ids';

  function canEditProductCard(V) {
    return !!(V && !V.shareId && allowed('editProduct'));
  }

  function canDragProducts(V) {
    return canEditProductCard(V);
  }

  function dragProductIds(V, primaryId) {
    var ids = [];
    if (V && V.selected && V.selected.has(primaryId)) {
      V.selected.forEach(function (id) { if (id) ids.push(String(id)); });
    } else if (primaryId) {
      ids.push(String(primaryId));
    }
    return ids.filter(function (id, i) { return ids.indexOf(id) === i; });
  }

  function dragTargetLabel(V, cat) {
    if (cat === 'uncat') return '未分类';
    var node = findCat(V, cat);
    return node ? node.name : '目标分类';
  }

  function makeDragGhost(V, count) {
    if (V.dragGhost && V.dragGhost.parentNode) V.dragGhost.parentNode.removeChild(V.dragGhost);
    var ghost = document.createElement('div');
    ghost.className = 'pb-prod-drag-ghost';
    ghost.innerHTML = ICON.folder + '<span>移动 ' + count + ' 个产品</span>';
    document.body.appendChild(ghost);
    V.dragGhost = ghost;
    return ghost;
  }

  function removeDragGhost(V) {
    if (V && V.dragGhost && V.dragGhost.parentNode) V.dragGhost.parentNode.removeChild(V.dragGhost);
    if (V) V.dragGhost = null;
  }

  function setDropTarget(V, row) {
    if (!V || !V.root) return;
    var prev = V.dropRow || null;
    if (prev && prev !== row) prev.classList.remove('is-drop-target');
    if (row) row.classList.add('is-drop-target');
    V.dropRow = row || null;
    V.dropCat = row ? row.getAttribute('data-cat') : null;
  }

  function clearDropTarget(V) {
    setDropTarget(V, null);
  }

  function clearDragState(V) {
    if (!V) return;
    var hadDrag = !!V.drag;
    if (V.root) {
      V.root.classList.remove('is-dragging-products');
      Array.prototype.forEach.call(V.root.querySelectorAll('.pb-prod-card.is-dragging'), function (c) { c.classList.remove('is-dragging'); });
    }
    setDropTarget(V, null);
    removeDragGhost(V);
    V.drag = null;
    if (hadDrag) V.lastDragEndAt = Date.now();
  }

  async function reloadAfterCategoryMove(V) {
    await refreshCounts(V);
    if (V.disposed || current !== V) return;
    await loadList(V);
    if (V.disposed || current !== V) return;
    if (V.page > 1 && !(V.items && V.items.length)) {
      var pages = Math.max(1, Math.ceil((V.total || 0) / (V.pageSize || PAGE_SIZE)));
      var next = Math.min(V.page, pages);
      if (next !== V.page) {
        V.page = next;
        await loadList(V);
        if (V.disposed || current !== V) return;
      }
    }
    if (V.drawerOpen && V.selectedId) loadDetail(V, V.selectedId);
  }

  /**
   * 把一批产品移动到目标分类。
   * 复用产品更新接口 PUT /api/products/:id：先取完整详情，保留标签/备注等字段，只改 categoryId。
   * 每个产品只会有一个 categoryId，因此赋予新分类即自动从旧分类移除。
   */
  async function moveProductsToCategory(V, ids, targetCat) {
    if (!V || V.shareId) return;
    if (!allowed('editProduct')) { toast('当前账号没有编辑产品的权限', true); return; }
    if (V.moveBusy) { toast('正在移动产品，请稍候', true); return; }
    var list = [];
    (ids || []).forEach(function (id) {
      id = String(id || '');
      if (id && list.indexOf(id) < 0) list.push(id);
    });
    if (!list.length) return;
    var targetId = targetCat === 'uncat' ? null : String(targetCat || '');
    if (targetId && !findCat(V, targetId)) { toast('目标分类不存在，请刷新后重试', true); return; }
    var targetName = dragTargetLabel(V, targetCat);
    V.moveBusy = true;
    if (V.root) V.root.classList.add('is-moving-products');
    var moved = [];
    var failed = [];
    var same = 0;
    try {
      await poolRun(list, 4, async function (id) {
        try {
          var d = await api('/api/products/' + encodeURIComponent(id));
          if (!d || !d.id) throw new Error('产品不存在');
          if (d.capabilities && d.capabilities.edit === false) throw new Error('没有编辑权限');
          var currentCat = d.categoryId == null ? '' : String(d.categoryId);
          var nextCat = targetId || '';
          if (currentCat === nextCat) { same += 1; return; }
          await api('/api/products/' + encodeURIComponent(id), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: d.name || '未命名产品',
              modelCode: d.modelCode || '',
              productNo: d.productNo || '',
              intro: d.intro || '',
              categoryId: targetId || null,
              tags: Array.isArray(d.tags) ? d.tags : [],
              status: d.status || 'draft',
              internalNote: d.internalNote || '',
              expectedRevision: d.revision,
            }),
          });
          moved.push(id);
        } catch (e) {
          failed.push({ id: id, message: (e && e.message) || '移动失败' });
        }
      });
      if (V.disposed || current !== V) return;
      if (moved.length) {
        CATALOG_DIRTY = true;
        DETAIL_CACHE.clear();
        var failedIds = {};
        failed.forEach(function (f) { failedIds[f.id] = true; });
        list.forEach(function (id) {
          if (!failedIds[id] && V.selected && V.selected.delete) V.selected.delete(id);
        });
        if (PB().ensureCatalog) {
          try { await PB().ensureCatalog(true); } catch (e) { /* 列表加载不受目录缓存影响 */ }
        }
        if (V.disposed || current !== V) return;
        await reloadAfterCategoryMove(V);
        if (V.disposed || current !== V) return;
      }
      if (moved.length) {
        if (failed.length) toast('已移动 ' + moved.length + ' 个产品到「' + targetName + '」，' + failed.length + ' 个失败：' + failed[0].message, true);
        else toast('已移动 ' + moved.length + ' 个产品到「' + targetName + '」');
      } else if (same > 0 && !failed.length) {
        toast('所选产品已在「' + targetName + '」中');
      } else if (failed.length) {
        toast('移动失败：' + failed[0].message, true);
      }
    } finally {
      V.moveBusy = false;
      if (V.root) V.root.classList.remove('is-moving-products');
    }
  }

  /** 分类移动弹窗：drag 之外的菜单/右键移动入口，支持一次移动多选产品。 */
  function openMoveToCategoryModal(V, ids) {
    if (!V || V.shareId || !allowed('editProduct')) return;
    var list = [];
    (ids || []).forEach(function (id) {
      id = String(id || '');
      if (id && list.indexOf(id) < 0) list.push(id);
    });
    if (!list.length) { toast('请先勾选要移动的产品', true); return; }
    var p = PB();
    if (typeof p.openModal !== 'function') { toast('弹窗组件未就绪，请刷新页面', true); return; }
    var options = ['<option value="">请选择目标分类…</option>', '<option value="__uncat__">未分类</option>'];
    (function walk(nodes, depth) {
      (nodes || []).forEach(function (n) {
        options.push('<option value="' + esc(n.id) + '">' + new Array(depth + 1).join('　') + esc(n.name || '') + '</option>');
        walk(n.children, depth + 1);
      });
    })(V.catTree || [], 0);
    var names = list.map(function (id) {
      var prod = (V.items || []).filter(function (x) { return x && x.id === id; })[0]
        || (V.details && V.details.get ? V.details.get(id) : null);
      return prod && prod.name ? prod.name : id;
    });
    var namesText = names.slice(0, 5).join('、') + (names.length > 5 ? ' 等 ' + names.length + ' 个产品' : '');
    var body = '<div class="shared-form">' +
      '<div class="pb-info-bar" style="margin:0 0 12px">将所选 ' + list.length + ' 个产品移动到指定分类；每个产品只属于一个分类，移动后自动从原分类移除。</div>' +
      '<div class="shared-form-row"><label>已选产品</label><div class="pb-text-2" style="font-size:13px;line-height:1.7">' + esc(namesText) + '</div></div>' +
      '<div class="shared-form-row"><label>目标分类</label><select id="pbMoveTargetCat" class="pb-input">' + options.join('') + '</select>' +
      '<div class="pb-text-3" style="font-size:11.5px;margin-top:5px">选择「未分类」可将产品移出当前分类；也可以直接把卡片拖到左侧分类。</div></div>' +
      '</div>';
    p.openModal({
      title: '移动到分类',
      body: body,
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: function () { p.closeModal(); } },
        { text: '移动', cls: 'pb-btn pb-btn-primary', onClick: function () {
          var sel = document.getElementById('pbMoveTargetCat');
          var target = sel ? String(sel.value || '') : '';
          if (!target) { toast('请选择目标分类', true); return; }
          p.closeModal();
          void moveProductsToCategory(V, list, target === '__uncat__' ? 'uncat' : target);
        } },
      ],
    });
  }

  var cardCtxMenu = null;
  function closeCardCtxMenu() {
    if (cardCtxMenu && cardCtxMenu.parentNode) cardCtxMenu.parentNode.removeChild(cardCtxMenu);
    cardCtxMenu = null;
  }
  function openCardCtxMenu(V, x, y, items) {
    closeCardCtxMenu();
    var menu = document.createElement('div');
    menu.className = 'pb-prod-ctxmenu';
    menu.setAttribute('role', 'menu');
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pb-prod-ctxmenu-item' + (it.danger ? ' is-danger' : '');
      b.setAttribute('role', 'menuitem');
      b.innerHTML = (it.icon || '') + '<span>' + esc(it.label) + '</span>';
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        closeCardCtxMenu();
        if (typeof it.onClick === 'function') it.onClick();
      });
      menu.appendChild(b);
    });
    document.body.appendChild(menu);
    var rect = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, x)) + 'px';
    menu.style.top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, y)) + 'px';
    cardCtxMenu = menu;
  }

  /* ------------------------------------------------------------ 事件绑定 */

  function closeProdMenus(V) {
    if (!V || !V.root) return;
    Array.prototype.forEach.call(V.root.querySelectorAll('.pb-prod-menu'), function (m) { m.hidden = true; });
    Array.prototype.forEach.call(V.root.querySelectorAll('[data-prod-menu]'), function (b) { b.setAttribute('aria-expanded', 'false'); });
  }

  function toggleProdMenu(V, key) {
    if (!V || !V.root) return;
    var id = key === 'cat' ? 'pbCatMenu' : 'pbPageMenu';
    var menu = V.root.querySelector('#' + id);
    var btn = V.root.querySelector('[data-prod-menu="' + key + '"]');
    if (!menu) return;
    var willOpen = menu.hidden;
    closeProdMenus(V);
    menu.hidden = !willOpen;
    if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  }

  function bindEvents(V) {
    var root = V.root;

    root.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (V.lastDragEndAt && Date.now() - V.lastDragEndAt < 260 && (t.closest('.pb-prod-card') || t.closest('.pb-cat-row'))) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      /* 双击产品卡片进入编辑：第一次点击已把卡片预览抽屉打开，第二次点击通常落在遮罩/预览面板上。 */
      if (canEditProductCard(V) && V.lastCardClick) {
        var lastClick = V.lastCardClick;
        var clickGap = Date.now() - lastClick.at;
        var nearLast = Math.abs(e.clientX - lastClick.x) <= 28 && Math.abs(e.clientY - lastClick.y) <= 28;
        var onOverlay = !!(t.closest('#pbProductsBackdrop') || t.closest('#pbProductsPreview'));
        if (clickGap >= 0 && clickGap <= 500 && nearLast && onOverlay) {
          V.lastCardClick = null;
          e.preventDefault();
          e.stopPropagation();
          enterWorkbench(lastClick.pid);
          return;
        }
      }

      var menuToggle = t.closest('[data-prod-menu]');
      if (menuToggle) {
        e.stopPropagation();
        toggleProdMenu(V, menuToggle.getAttribute('data-prod-menu'));
        return;
      }
      if (!t.closest('.pb-prod-menu')) closeProdMenus(V);

      var gotoBtn = t.closest('[data-goto-page]');
      if (gotoBtn) {
        e.stopPropagation();
        var nextPage = parseInt(gotoBtn.getAttribute('data-goto-page'), 10);
        var maxPage = Math.max(1, Math.ceil((V.total || 0) / (V.pageSize || PAGE_SIZE)));
        if (!isNaN(nextPage) && nextPage >= 1 && nextPage <= maxPage && nextPage !== V.page) {
          V.page = nextPage;
          loadList(V);
          var scroller = document.getElementById('pageScroll');
          if (scroller) scroller.scrollTop = 0;
        }
        return;
      }

      var catAct = t.closest('[data-cat-act]');
      if (catAct) {
        e.stopPropagation();
        if (V.shareId) return;
        var kind = catAct.getAttribute('data-cat-act');
        var cid = catAct.getAttribute('data-cat-id');
        if (kind === 'cancel') { V.catEdit = null; renderCatPanel(V); return; }
        if (kind === 'commit') { commitCatEdit(V); return; }
        if (kind === 'share-all') { openAllProductsShare(V); return; }
        if (kind === 'share') { openCategoryShare(V, cid); return; }
        if (kind === 'add') {
          if (cid) V.openCats.add(cid);
          startCatEdit(V, { mode: 'new', parentId: cid || null, name: '' });
          return;
        }
        if (kind === 'rename') {
          var catNode = findCat(V, cid);
          startCatEdit(V, { mode: 'rename', id: cid, name: catNode ? catNode.name : '' });
          return;
        }
        if (kind === 'del') { removeCategory(V, cid); return; }
        return;
      }

      var twist = t.closest('[data-cat-twist]');
      if (twist) {
        e.stopPropagation();
        var tid = twist.getAttribute('data-cat-twist');
        if (V.openCats.has(tid)) V.openCats.delete(tid); else V.openCats.add(tid);
        renderCatPanel(V);
        return;
      }

      var coverCheck = t.closest('[data-cover-check]');
      if (coverCheck) { e.stopPropagation(); return; }

      var shareCard = t.closest('[data-share-card]');
      if (shareCard) {
        e.stopPropagation();
        e.preventDefault();
        openProductShare(V, shareCard.getAttribute('data-share-card'));
        return;
      }
      var quickShareCard = t.closest('[data-quick-share-card]');
      if (quickShareCard) {
        e.stopPropagation();
        e.preventDefault();
        quickShareSingle(V, quickShareCard.getAttribute('data-quick-share-card'), quickShareCard);
        return;
      }
      var delCard = t.closest('[data-del-card]');
      if (delCard) {
        e.stopPropagation();
        e.preventDefault();
        deleteProductFromCard(V, delCard.getAttribute('data-del-card'));
        return;
      }
      var moreCard = t.closest('[data-more-card]');
      if (moreCard) {
        e.stopPropagation();
        var mpid = moreCard.getAttribute('data-more-card');
        if (V.shareId && mpid) {
          /* 共享资料：卡片右上角“...”也进入只读工作台，不再弹旧的只读预览抽屉 */
          if (window.PB && typeof window.PB.enterSharedWorkbench === 'function') {
            window.PB.enterSharedWorkbench(V.shareId, mpid).catch(function (err) { toast((err && err.message) || '打开失败', true); });
            return;
          }
        }
        selectProduct(V, mpid, true);
        return;
      }

      // 封面上的分类角标优先：点击直接按该分类筛选，不要冒泡成「打开详情」
      var cardCat = t.closest ? t.closest('.pb-card-cat[data-cat]') : null;
      if (cardCat) {
        var catId = cardCat.getAttribute('data-cat');
        if (catId) {
          if (V.catEdit) V.catEdit = null;
          V.catFilter = catId;
          V.page = 1;
          renderCatPanel(V);
          loadList(V);
          return;
        }
      }

      var card = t.closest('[data-pid]');
      if (card) {
        var pid = card.getAttribute('data-pid');
        if (V.shareId && pid) {
          /* 共享资料：直接进入与编辑界面一致的只读工作台（不再弹只读预览） */
          if (window.PB && typeof window.PB.enterSharedWorkbench === 'function') {
            window.PB.enterSharedWorkbench(V.shareId, pid).catch(function (e) { toast((e && e.message) || '打开失败', true); });
            return;
          }
        }
        if (canEditProductCard(V) && pid) {
          if (V.lastCardClick && V.lastCardClick.pid === pid) {
            var cardGap = Date.now() - V.lastCardClick.at;
            var cardNear = Math.abs(e.clientX - V.lastCardClick.x) <= 28 && Math.abs(e.clientY - V.lastCardClick.y) <= 28;
            if (cardGap >= 0 && cardGap <= 500 && cardNear) {
              V.lastCardClick = null;
              enterWorkbench(pid);
              return;
            }
          }
          V.lastCardClick = { pid: pid, at: Date.now(), x: e.clientX, y: e.clientY };
        } else {
          V.lastCardClick = null;
        }
        selectProduct(V, pid, true);
        return;
      }

      var catBtn = t.closest('[data-cat]');
      if (catBtn) {
        if (V.catEdit) V.catEdit = null;
        V.catFilter = catBtn.getAttribute('data-cat') || 'all';
        V.page = 1;
        renderCatPanel(V);
        loadList(V);
        return;
      }

      var el = t.closest('[data-act]');
      if (!el) return;
      closeProdMenus(V);
      var act = el.getAttribute('data-act');
      handleAction(V, act);
    });

    root.addEventListener('change', function (e) {
      var t = e.target;
      if (!t) return;
      closeProdMenus(V);
      if (t.id === 'pbProductsModel') {
        V.modelFilter = t.value || 'all';
        V.page = 1;
        loadList(V);
        return;
      }
      if (t.id === 'pbProductsPolicy') {
        V.policyFilter = t.value || 'all';
        V.page = 1;
        loadList(V);
        return;
      }
      if (t.hasAttribute && t.hasAttribute('data-check-pid')) {
        var pid = t.getAttribute('data-check-pid');
        if (t.checked) V.selected.add(pid); else V.selected.delete(pid);
        renderList(V);
        return;
      }
      if (t.hasAttribute && t.hasAttribute('data-check-all')) {
        var items = V.items || [];
        if (t.checked) items.forEach(function (p) { V.selected.add(p.id); });
        else items.forEach(function (p) { V.selected.delete(p.id); });
        renderList(V);
      }
    });

    // 分类搜索：即时过滤分类树（输入框在面板头部，重绘只替换树与底部，不会丢焦点）
    root.addEventListener('input', function (e) {
      var t = e.target;
      if (!t || t.id !== 'pbCatSearch') return;
      V.catSearch = String(t.value || '');
      renderCatPanel(V);
    });

    // 行内改名/新建：Enter 保存，Esc 取消
    root.addEventListener('keydown', function (e) {
      var t = e.target;
      // 封面分类角标：Enter / 空格 等价于点击筛选（键盘可达）
      if (t && t.classList && t.classList.contains('pb-card-cat') && t.getAttribute && t.getAttribute('data-cat')) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          if (V.catEdit) V.catEdit = null;
          V.catFilter = t.getAttribute('data-cat');
          V.page = 1;
          renderCatPanel(V);
          loadList(V);
          return;
        }
      }
      if (!t || t.id !== 'pbCatEditInput') return;
      if (e.key === 'Enter') {
        e.preventDefault();
        commitCatEdit(V);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        V.catEdit = null;
        renderCatPanel(V);
      }
    });

    /* 产品卡片右键菜单：打开预览、进入编辑、移动到分类（支持多选） */
    if (!V.shareId) {
      root.addEventListener('contextmenu', function (e) {
        var t = e.target;
        var card = t && t.closest ? t.closest('.pb-prod-card[data-pid]') : null;
        if (!card) return;
        e.preventDefault();
        closeProdMenus(V);
        var pid = card.getAttribute('data-pid');
        if (!pid) return;
        var ids = dragProductIds(V, pid);
        var items = [
          { label: '打开预览', icon: ICON.eye, onClick: function () { selectProduct(V, pid, true); } },
        ];
        if (canEditProductCard(V)) {
          items.push({ label: '编辑产品', icon: ICON.edit, onClick: function () { enterWorkbench(pid); } });
          items.push({
            label: ids.length > 1 ? ('移动 ' + ids.length + ' 个产品到分类…') : '移动到分类…',
            icon: ICON.folder,
            onClick: function () { openMoveToCategoryModal(V, ids); },
          });
        }
        openCardCtxMenu(V, e.clientX, e.clientY, items);
      });
    }

    /* 拖拽产品卡片到左侧分类（可多选后一起拖拽） */
    root.addEventListener('dragstart', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var card = t.closest('.pb-prod-card[data-pid]');
      if (!card) return;
      if (!canDragProducts(V) || V.moveBusy || V.drag) { e.preventDefault(); return; }
      if (t.closest('input,button,a,label,[data-cover-check],[data-more-card]')) { e.preventDefault(); return; }
      var pid = card.getAttribute('data-pid');
      var ids = dragProductIds(V, pid);
      if (!ids.length) { e.preventDefault(); return; }
      closeCardCtxMenu();
      clearDragState(V);
      V.drag = { ids: ids, primaryId: pid };
      closeProdMenus(V);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', ids.join(',')); } catch (err) { /* ignore */ }
        try { e.dataTransfer.setData(DRAG_MIME, ids.join(',')); } catch (err) { /* ignore */ }
        var ghost = makeDragGhost(V, ids.length);
        try { e.dataTransfer.setDragImage(ghost, 18, 18); } catch (err) { /* ignore */ }
      } else {
        makeDragGhost(V, ids.length);
      }
      if (V.root) V.root.classList.add('is-dragging-products');
      Array.prototype.forEach.call(root.querySelectorAll('.pb-prod-card[data-pid]'), function (c) {
        if (ids.indexOf(c.getAttribute('data-pid')) >= 0) c.classList.add('is-dragging');
      });
    });

    root.addEventListener('dragover', function (e) {
      if (!V.drag) return;
      var t = e.target;
      var row = t && t.closest ? t.closest('.pb-cat-row[data-cat]') : null;
      var catId = row ? row.getAttribute('data-cat') : '';
      if (!row || !catId || catId === 'all') { clearDropTarget(V); return; }
      e.preventDefault();
      if (e.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
      }
      setDropTarget(V, row);
    });

    root.addEventListener('dragleave', function (e) {
      if (!V.drag) return;
      var t = e.target;
      var row = t && t.closest ? t.closest('.pb-cat-row[data-cat]') : null;
      if (!row || V.dropRow !== row) return;
      var related = e.relatedTarget;
      if (related && row.contains(related)) return;
      clearDropTarget(V);
    });

    root.addEventListener('drop', function (e) {
      if (!V.drag) return;
      var t = e.target;
      var row = t && t.closest ? t.closest('.pb-cat-row[data-cat]') : null;
      var catId = row ? row.getAttribute('data-cat') : '';
      if (!row || !catId || catId === 'all') { clearDropTarget(V); return; }
      e.preventDefault();
      e.stopPropagation();
      var ids = V.drag.ids.slice();
      clearDragState(V);
      void moveProductsToCategory(V, ids, catId);
    });

    root.addEventListener('dragend', function () {
      clearDragState(V);
    });

    // 页面外点击关闭菜单（菜单在 root 内时，root 的点击逻辑已处理）
    if (V.onDocClick) document.removeEventListener('click', V.onDocClick);
    V.onDocClick = function (e) {
      if (V.disposed || current !== V) {
        document.removeEventListener('click', V.onDocClick);
        V.onDocClick = null;
        return;
      }
      var t = e.target;
      if (t && t.closest && (t.closest('.pb-prod-menu') || t.closest('[data-prod-menu]'))) return;
      if (!(t && t.closest && t.closest('.pb-prod-ctxmenu'))) closeCardCtxMenu();
      closeProdMenus(V);
    };
    document.addEventListener('click', V.onDocClick);

    // Esc 关闭预览抽屉 / 菜单（desktop 一致）
    var onKey = function (e) {
      if (V.disposed || current !== V) {
        document.removeEventListener('keydown', onKey);
        return;
      }
      if (e.key === 'Escape') {
        closeProdMenus(V);
        closeCardCtxMenu();
        if (V.drawerOpen) {
          V.drawerOpen = false;
          renderPreview(V);
        }
      }
    };
    document.addEventListener('keydown', onKey);
    V.onKeyDown = onKey;
  }

  /* 共享只读视图内允许的动作；其余写操作（新建/编辑/共享/导入/导出）一律忽略。 */
  var SHARE_READONLY_ACTS = {
    'close-drawer': 1, 'preview-book': 1, 'retry': 1, 'prev-page': 1, 'next-page': 1,
    'expand-all': 1, 'collapse-all': 1, 'clear-search': 1, 'clear-model-filter': 1,
    'clear-policy-filter': 1, 'clear-cat-filter': 1, 'clear-filters': 1, 'goto-page': 1
  };

  /* ------------------------------------------------ 网页端批量导入 STEP（与桌面端对等） */
  var STEP_MAX = 50;
  var stepImportBusy = false;

  function stepCatOptions(V) {
    var list = (V && V.categoriesFlat) || [];
    if (!list.length) return '<option value="__none__">（无分类，留空）</option>';
    var out = ['<option value="">不归类</option>'];
    list.forEach(function (c) {
      if (!c || !c.id || c.kind === 'doc') return;
      var depth = 0, p = c.parentId;
      var byId = {};
      list.forEach(function (x) { byId[x.id] = x; });
      while (p) { depth++; p = byId[p] ? byId[p].parentId : null; }
      out.push('<option value="' + esc(c.id) + '">' + new Array(depth + 1).join('　') + esc(c.name || '') + '</option>');
    });
    return out.join('');
  }

  function openStepImport(V) {
    var body = '<div style="display:flex;flex-direction:column;gap:14px">' +
      '<div style="font-size:13px;color:#5a6b85">选 STEP / IGES 文件（可多选）。每个文件建一条产品，并优先在<b>你的浏览器本地转换</b>为 GLB 后上传保存（不占用服务器 CPU）；浏览器转换失败时会自动回退服务器后台转换。</div>' +
      '<div style="font-size:12px;color:#8a6d3b">提示：浏览器本地转换期间请保持本页面打开；文件越大耗时越长，模型本身有误或过大时可能回退服务器转换。</div>' +
      '<div><div style="font-size:12px;color:#5a6b85;margin-bottom:6px">模型文件</div>' +
      '<input id="pbStepFiles" type="file" multiple accept=".step,.stp,.igs,.iges,.brep" style="font-size:13px" /></div>' +
      '<div><div style="font-size:12px;color:#5a6b85;margin-bottom:6px">产品分类</div>' +
      '<select id="pbStepCat" class="pb-input">' + stepCatOptions(V) + '</select></div>' +
      '<label style="display:flex;align-items:center;gap:8px;font-size:13px">' +
      '<input id="pbStepPub" type="checkbox" checked /> 导入后直接发布</label>' +
      '<div id="pbStepLog" style="max-height:220px;overflow:auto;font-size:12px;color:#5a6b85;white-space:pre-wrap"></div>' +
      '</div>';
    PB().openModal({
      title: '批量导入 STEP',
      body: body,
      footer: [
        { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: function () { PB().closeModal(); } },
        { text: '开始导入', cls: 'pb-btn pb-btn-primary', onClick: function () { startStepImport(V); } }
      ]
    });
  }

  function stepLog(text, isErr) {
    var box = document.getElementById('pbStepLog');
    if (!box) return;
    var line = document.createElement('div');
    line.style.color = isErr ? '#d64545' : '#5a6b85';
    line.textContent = text;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  async function startStepImport(V) {
    if (stepImportBusy) { toast('正在导入模型，请稍候…', 'info'); return; }
    var input = document.getElementById('pbStepFiles');
    var catSel = document.getElementById('pbStepCat');
    var pubChk = document.getElementById('pbStepPub');
    var files = Array.prototype.slice.call((input && input.files) || []);
    if (!files.length) { toast('请先选择 STEP / IGES 文件', true); return; }
    if (files.length > STEP_MAX) { toast('一次最多 ' + STEP_MAX + ' 个文件，请分批导入', true); return; }
    var catId = catSel ? catSel.value : '';
    if (catId === '__none__') catId = '';
    var okN = 0, failN = 0, t0 = Date.now();
    stepImportBusy = true;
    try {
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        stepLog('（' + (i + 1) + '/' + files.length + '）导入 ' + f.name + '（' + fmtBytes(f.size) + '）…');
        try {
          var base = f.name.replace(/\.[^.]+$/, '') || f.name;
          var body = {
            name: base,
            modelCode: 'IMP-' + Date.now().toString(36).toUpperCase() + '-' + (i + 1),
            intro: '批量导入模型：' + f.name + '（' + fmtBytes(f.size) + '）',
            internalNote: '网页端批量导入 STEP ｜ ' + new Date().toLocaleString() + ' ｜ 源文件 ' + f.name,
            status: (pubChk && pubChk.checked) ? 'published' : 'draft',
            tags: ['SW模型库', '批量导入']
          };
          if (catId) body.categoryId = catId;
          var prod = await api('/api/products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          var pid = prod && (prod.id || (prod.product && prod.product.id));
          if (!pid) throw new Error('创建产品失败');

          var canLocal = !!(window.PBModelConvert && typeof window.PBModelConvert.filesToGlb === 'function');
          var localGlb = null;
          var localErr = null;
          if (canLocal) {
            stepLog('    ↳ 浏览器本地转换中…（不占用服务器 CPU）');
            try {
              localGlb = await window.PBModelConvert.filesToGlb([f], null, { timeoutMs: 30 * 60 * 1000 });
            } catch (convErr) {
              localErr = convErr;
              stepLog('    ↳ 浏览器转换失败，回退服务器转换：' + ((convErr && convErr.message) ? convErr.message : convErr), true);
            }
          }

          var fd = new FormData();
          if (localGlb) {
            var glbName = base + '.glb';
            fd.append('step', f, f.name);
            fd.append('glb', new File([localGlb], glbName, { type: 'model/gltf-binary' }), glbName);
            fd.append('engine', 'browser-wasm');
            fd.append('engineVersion', '0.0.23');
            await api('/api/products/' + encodeURIComponent(pid) + '/model', { method: 'POST', body: fd });
            okN++;
            stepLog('✓ ' + f.name + '（浏览器本地转换并保存）');
          } else {
            fd.append('step', f, f.name);
            fd.append('engine', 'server-wasm');
            fd.append('engineVersion', '0.0.23');
            await api('/api/products/' + encodeURIComponent(pid) + '/model', { method: 'POST', body: fd });
            okN++;
            stepLog('✓ ' + f.name + (localErr ? '（已回退服务器转换）' : '（已排队服务器转换）'));
          }
        } catch (e) {
          failN++;
          stepLog('✗ ' + f.name + '：' + ((e && e.message) || e), true);
        }
      }
      var secs = Math.round((Date.now() - t0) / 1000);
      stepLog('完成：成功 ' + okN + '，失败 ' + failN + '，用时 ' + secs + ' 秒');
      toast('导入完成：成功 ' + okN + (failN ? '，失败 ' + failN : ''), failN > 0);
      if (okN) { loadList(V); refreshCounts(V); }
    } finally {
      stepImportBusy = false;
    }
  }

  function handleAction(V, act) {
    if (V.shareId) {
      if (act === 'share-detail') {
        if (window.PB && typeof window.PB.openSharedDetail === 'function') window.PB.openSharedDetail(V.shareId);
        return;
      }
      if (act === 'back-shared') { navigate(V.backSpace || 'shared'); return; }
      if (act === 'retry-all') { loadShareCatalog(V); return; }
      if (!SHARE_READONLY_ACTS[act]) return;
    }
    switch (act) {
      case 'import-step':
        openStepImport(V);
        break;
      case 'new-product':
        createProduct(V);
        break;
      case 'export-book':
        navigate('export');
        break;
      case 'price-import':
        toast('请在桌面管理端操作', false);
        break;
      case 'expand-all': {
        var ids = new Set();
        (function walk(nodes) { (nodes || []).forEach(function (n) { ids.add(n.id); walk(n.children); }); })(V.catTree);
        V.openCats = ids;
        renderCatPanel(V);
        break;
      }
      case 'collapse-all': {
        V.openCats = new Set();
        renderCatPanel(V);
        break;
      }
      case 'new-root-cat':
        startCatEdit(V, { mode: 'new', parentId: null, name: '' });
        break;
      case 'manage-cats':
        openCatManager(V);
        break;
      case 'clear-search':
        V.keyword = '';
        var gs = document.getElementById('globalSearch');
        if (gs) gs.value = '';
        V.page = 1;
        loadList(V);
        break;
      case 'clear-model-filter':
        V.modelFilter = 'all';
        var mf = V.root && V.root.querySelector('#pbProductsModel');
        if (mf) mf.value = 'all';
        V.page = 1;
        loadList(V);
        break;
      case 'clear-policy-filter':
        V.policyFilter = 'all';
        var pf = V.root && V.root.querySelector('#pbProductsPolicy');
        if (pf) pf.value = 'all';
        V.page = 1;
        loadList(V);
        break;
      case 'clear-cat-filter':
        V.catFilter = 'all';
        V.page = 1;
        renderCatPanel(V);
        loadList(V);
        break;
      case 'clear-filters':
        V.keyword = '';
        V.modelFilter = 'all';
        V.policyFilter = 'all';
        V.catFilter = 'all';
        var gs2 = document.getElementById('globalSearch');
        if (gs2) gs2.value = '';
        ['#pbProductsModel', '#pbProductsPolicy'].forEach(function (sel) {
          var ctl = V.root && V.root.querySelector(sel);
          if (ctl) ctl.value = 'all';
        });
        V.page = 1;
        renderCatPanel(V);
        loadList(V);
        break;
      case 'retry':
        loadList(V);
        break;
      case 'retry-all':
        refreshCounts(V).then(function () { return loadList(V); });
        break;
      case 'prev-page':
        if (V.page > 1) { V.page -= 1; loadList(V); }
        break;
      case 'next-page': {
        var pages = Math.max(1, Math.ceil((V.total || 0) / (V.pageSize || PAGE_SIZE)));
        if (V.page < pages) { V.page += 1; loadList(V); }
        break;
      }
      case 'edit':
        if (V.selectedId) enterWorkbench(V.selectedId);
        break;
      case 'preview-book':
        openBook(V.selectedId);
        break;
      case 'share':
        shareProduct(V.selectedId);
        break;
      case 'share-all':
        openAllProductsShare(V);
        break;
      case 'share-public-all':
        openAllProductsShare(V, { target: 'public', dialogTitle: '共享全部产品到公共区' });
        break;
      case 'share-settings':
        openQuickShareSettings(V);
        break;
      case 'share-selected':
        quickShareSelected(V);
        break;
      case 'move-selected':
        if (!allowed('editProduct')) break;
        if (!V.selected || !V.selected.size) { toast('请先勾选要移动的产品', true); break; }
        openMoveToCategoryModal(V, Array.from(V.selected));
        break;
      case 'share-record':
        openProductShare(V, V.selectedId);
        break;
      case 'close-drawer':
        V.drawerOpen = false;
        renderPreview(V);
        break;
      default:
        break;
    }
  }

  function selectProduct(V, id, openDrawer) {
    if (!id) return;
    V.selectedId = id;
    V.drawerOpen = !!openDrawer;
    V.detail = V.details.get(id) || null;
    V.detailError = null;
    V.detailLoading = !V.detail;
    renderList(V);
    renderPreview(V);
    loadDetail(V, id);
  }

  /* -------------------------------------------------------------- 页面入口 */

  /**
   * 共享资料只读视图：一次拿到「共享范围内的产品 + 相关分类」，
   * 之后筛选/分页/搜索全部在本地完成（不请求当前账号的产品接口）。
   */
  async function loadShareCatalog(V) {
    if (!V || !V.shareId || V.disposed) return;
    V.loading = true;
    V.error = null;
    renderList(V);
    try {
      var data = await api('/api/shared/items/' + encodeURIComponent(V.shareId) + '/catalog');
      if (V.disposed) return;
      data = data || {};
      V.share = data;
      V.allProducts = Array.isArray(data.products) ? data.products : [];
      V.totalProductsAll = V.allProducts.length;
      V.allProductsComplete = true;
      V.categoriesFlat = Array.isArray(data.categories) ? data.categories : [];
      V.catTree = buildTree(V.categoriesFlat);
      V.catError = null;
      V.mode = 'legacy';
      V.loading = false;
      ensureDefaultOpenCats(V);
      buildCategoryCounts(V);
      renderShareBanner(V);
      refreshHeadSub(V, '共享资料 · ' + ((data.item && (data.item.title || data.item.scopeName)) || '') + ' · 只读浏览');
      renderCatPanel(V);
      await loadList(V);
    } catch (e) {
      if (V.disposed) return;
      /* 服务端还是旧版本（无 /catalog 接口）：退回原来的「共享清单」弹窗，避免白屏 */
      var status = Number(e && e.status) || 0;
      if (status === 404 || status === 405) {
        if (window.PB && typeof window.PB.openSharedDetail === 'function') window.PB.openSharedDetail(V.shareId);
        navigate('shared');
        return;
      }
      V.loading = false;
      V.error = (e && e.message) || '共享资料加载失败';
      var box = V.root && V.root.querySelector('#pbShareBanner');
      if (box) box.innerHTML = '共享资料加载失败：' + esc(V.error);
      renderCatPanel(V);
      renderList(V);
    }
  }

  async function render(el) {
    if (!el || !el.appendChild) return;
    /* 组织空间需要先加入组织：无组织时复用组织空间引导页，避免裸空态「0 个产品」 */
    if (isOrgSpace() && window.PB_PERM && !window.PB_PERM.currentOrg) {
      const orgPage = window.PB_PAGES && window.PB_PAGES.orgspace;
      if (orgPage && typeof orgPage.render === 'function') { await orgPage.render(el); return; }
    }
    closeCardCtxMenu();
    if (current) {
      current.disposed = true;
      if (current.searchTimer) clearTimeout(current.searchTimer);
      if (current.resizeTimer) clearTimeout(current.resizeTimer);
      if (current.onResize) {
        window.removeEventListener('resize', current.onResize);
        current.onResize = null;
      }
      if (current.onDocClick) {
        document.removeEventListener('click', current.onDocClick);
        current.onDocClick = null;
      }
      if (current.onKeyDown) {
        document.removeEventListener('keydown', current.onKeyDown);
        current.onKeyDown = null;
      }
    }
    if (searchListener) {
      window.removeEventListener('pb:search', searchListener);
      searchListener = null;
    }
    try { el.dataset.page = 'products'; } catch (e) { /* ignore */ }
    // 外壳路由：share=<共享id> 进入「共享资料只读视图」；否则 search 作为初始关键词
    var routeSearch = '';
    try {
      var pbShell = PB();
      routeSearch = String((pbShell.state && pbShell.state.route && pbShell.state.route.search) || '').trim();
    } catch (e) { /* ignore */ }
    var shareId = '';
    try {
      var sm = /(?:^|[?&])share=([^&]+)/.exec(routeSearch ? '?' + routeSearch : '');
      if (sm) shareId = decodeURIComponent(sm[1]);
    } catch (e) { shareId = ''; }
    var initialSearch = shareId ? '' : routeSearch;
    var backSpace = 'shared';
    if (shareId) {
      try {
        var bs = /(?:^|[?&])from=([^&]+)/.exec('?' + routeSearch);
        var fromKey = bs ? decodeURIComponent(bs[1]) : '';
        if (['orgspace', 'workspace', 'myfiles', 'orgfiles'].indexOf(fromKey) >= 0) backSpace = fromKey;
      } catch (e) { backSpace = 'shared'; }
    }
    if (shareId) SHARE_CTX = { shareId: shareId }; else SHARE_CTX = null;
    var V = {
      el: el,
      root: null,
      disposed: false,
      mode: shareId ? 'legacy' : null,
      shareId: shareId,
      backSpace: backSpace,
      share: null,
      keyword: initialSearch,
      catFilter: 'all',
      catSearch: '',
      catEdit: null,
      catBusy: false,
      deleting: new Set(),
      modelFilter: 'all',
      policyFilter: 'all',
      page: 1,
      pageSize: PAGE_SIZE,
      gridCols: 0,
      items: [],
      total: null,
      categoriesLoaded: false,
      loading: true,
      error: null,
      listSeq: 0,
      detailSeq: 0,
      selected: new Set(),
      selectedId: null,
      drag: null,
      dropCat: null,
      dropRow: null,
      dragGhost: null,
      moveBusy: false,
      lastDragEndAt: 0,
      lastCardClick: null,
      bulkSharing: false,
      sharingCards: new Set(),
      quickSharePrefs: null,
      drawerOpen: false,
      detail: null,
      detailLoading: false,
      detailError: null,
      details: DETAIL_CACHE,
      categoriesFlat: [],
      catTree: [],
      catError: null,
      openCats: new Set(),
      openCatsInit: false,
      allProducts: null,
      allProductsComplete: false,
      totalProductsAll: null,
      searchTimer: null,
      resizeTimer: null,
      onResize: null
    };
    current = V;
    DETAIL_CACHE.clear();

    // 先清空容器，再挂一个独立 root，避免重复 render 时事件重复绑定在复用的 pageBody 上
    el.innerHTML = '';
    var root = document.createElement('div');
    root.className = 'pb-products-page';
    V.root = root;

    root.innerHTML = headHtml(V) + shellBodyHtml(V);
    el.appendChild(root);

    // 每页条数按当前窗口实际列数计算（保证除最后一页外每页排满整行）
    V.pageSize = computePageSize(V);
    watchViewport(V);

    bindEvents(V);

    // 顶栏搜索回车（当前已在 products 页）：立即过滤并在页面显示搜索标签
    searchListener = function (ev) {
      if (V.disposed || current !== V) {
        window.removeEventListener('pb:search', searchListener);
        searchListener = null;
        return;
      }
      var q = ev && ev.detail != null ? String(ev.detail) : '';
      q = q.trim();
      V.keyword = q;
      if (V.searchTimer) { clearTimeout(V.searchTimer); V.searchTimer = null; }
      V.page = 1;
      loadList(V);
    };
    window.addEventListener('pb:search', searchListener);

    renderList(V);
    // 共享只读视图：数据全部来自共享作用域接口，不读当前账号的目录缓存
    if (shareId) { loadShareCatalog(V); return; }
    loadList(V);
    loadCategories(V).then(function () {
      if (!V.disposed && !V.loading) renderList(V);
    });
  }

  window.PB_PAGES.products = {
    render: render
  };
})();
