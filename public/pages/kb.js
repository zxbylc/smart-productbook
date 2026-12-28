/* ============================================================================
 * 知识库页（网页管理端）—— public/pages/kb.js
 * 从「产品管理」的分类树中独立出来的一级页面：
 *   左侧导航「知识库」→ 本页；数据来自 /api/kb/*（底层仍是产品库里的「知识库」子树）。
 *   共享只读模式（路由 kb?share=<共享id>）：数据来自 /api/shared/items/<id>/kb*，不能编辑 / 再共享。
 * 交互：搜索 / 类型筛选 / 排序 / 分页 / 详情抽屉 / 抽屉内调整分类 / 共享知识库与单条资料。
 * 依赖外壳 app.js 的 window.PB：api / esc / toast / assetUrl / fmtBytes / enterWorkbench /
 *   openShareModal / openSharedDetail / attachShareSwitcher。
 * ========================================================================== */
'use strict';
(function () {
  window.PB_PAGES = window.PB_PAGES || {};

  var EPS = { pageSize: 12 };

  /* 共享等级：view→仅浏览；model→可下载模型；download/transfer→可下载全部文件（知识库共享仅两档，兼容显示）。 */
  var SHARE_LEVEL_LABEL = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件', transfer: '可下载全部文件' };
  /* 返回按钮文案（与产品管理共享视图一致） */
  var BACK_LABELS = { shared: '返回共享区', orgspace: '返回组织空间', workspace: '返回个人工作区', myfiles: '返回我的文件', orgfiles: '返回组织文件' };

  var S = {
    q: '', type: 'all', src: 'all', sort: 'updated', page: 1, pageSize: EPS.pageSize,
    items: [], total: 0, summary: null, types: [], loading: false, seq: 0, selected: new Set(),
    shareId: '', backSpace: 'shared', share: null,
  };

  var root = null;
  var refs = {};
  var debounceTimer = 0;
  var drawer = null;
  var drawerSeq = 0;
  var drawerKeyHandler = null;
  var pageKeyHandler = null;

  /* ------------------------------------------------------------ 基础助手 */

  function pb() { return window.PB || {}; }

  function esc(s) {
    var p = pb();
    if (typeof p.esc === 'function') return p.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function basePrefix() {
    return location.pathname.indexOf('/webadmin') === 0 ? '/webadmin' : '';
  }

  function isShared() {
    return !!(S && S.shareId);
  }

  /* 共享只读模式下所有读写入口都在 /api/shared/items/<shareId>/ 下 */
  function shareBase() {
    return '/api/shared/items/' + encodeURIComponent(S.shareId);
  }

  function canOpenShareModal() {
    var p = pb();
    return typeof p.openShareModal === 'function';
  }

  function shareLevelLabel(level) {
    return SHARE_LEVEL_LABEL[String(level || '')] || '可下载全部文件';
  }

  function findInSItems(id) {
    var arr = S.items || [];
    for (var i = 0; i < arr.length; i += 1) {
      if (arr[i] && arr[i].id === id) return arr[i];
    }
    return null;
  }

  function api(path, opts) {
    var p = pb();
    if (typeof p.api === 'function') return p.api(path, opts);
    var base = location.pathname.indexOf('/webadmin') === 0 ? '/webadmin' : '';
    return fetch(base + path, Object.assign({ credentials: 'same-origin' }, opts || {})).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text || '返回内容异常' }; }
        if (!res.ok) {
          var err = new Error((data && data.error) || ('请求失败（' + res.status + '）'));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function toast(msg, isErr) {
    var p = pb();
    if (typeof p.toast === 'function') return p.toast(msg, isErr);
    try { console.log('[kb]', msg); } catch (e) { /* ignore */ }
  }

  function assetUrl(id) {
    if (!id) return '';
    if (S.shareId) {
      return basePrefix() + '/api/shared/items/' + encodeURIComponent(S.shareId) + '/assets/' + encodeURIComponent(id);
    }
    var p = pb();
    if (typeof p.assetUrl === 'function') return p.assetUrl(id);
    return '/api/files/' + encodeURIComponent(id);
  }

  function fmtBytes(n) {
    var p = pb();
    if (typeof p.fmtBytes === 'function') return p.fmtBytes(n);
    var v = Number(n) || 0;
    if (!v) return '—';
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function fmtTime(ts) {
    var n = Number(ts) || 0;
    if (!n) return '—';
    var d = new Date(n), now = new Date();
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return '今天 ' + hm;
    var y = new Date(now.getTime() - 86400000);
    if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) return '昨天 ' + hm;
    var md = pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    return d.getFullYear() === now.getFullYear() ? md : d.getFullYear() + '-' + md;
  }

  /* ---------------------------------------------------------------- 图标 */

  var ICON = {
    search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    file: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    box: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M21 8v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><path d="M2 8l2.4-3.6A1.5 1.5 0 0 1 5.7 3.6h12.6a1.5 1.5 0 0 1 1.3.8L22 8"/><path d="M12 11v6M9.5 14.5 12 17l2.5-2.5"/></svg>',
    doc: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 13h6M9 17h4"/></svg>',
    folder: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M3 10h18"/></svg>',
    layers: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="m12 3 8 4.5-8 4.5-8-4.5z"/><path d="m4 12 8 4.5 8-4.5"/><path d="m4 16.5 8 4.5 8-4.5"/></svg>',
    check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M20 6 9 17l-5-5"/></svg>',
    warn: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 9v5M12 17h.01"/><path d="M10.3 3.9 2.6 17a2 2 0 0 0 1.7 3h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
    image: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
    plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    refresh: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
    share: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
    download: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/></svg>',
    close: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };

  function typeMeta(name) {
    var n = String(name || '');
    if (/视频/.test(n)) return { cls: 'purple', thumb: 't-video', icon: ICON.play };
    if (/软件|工具|安装/.test(n)) return { cls: 'amber', thumb: 't-soft', icon: ICON.box };
    if (/图纸|文档|图/.test(n)) return { cls: 'blue', thumb: '', icon: ICON.file };
    if (/未分类/.test(n)) return { cls: 'gray', thumb: 't-other', icon: ICON.folder };
    return { cls: 'gray', thumb: 't-other', icon: ICON.doc };
  }

  function statusLabel(status) {
    if (status === 'published') return '已发布';
    if (status === 'draft') return '草稿';
    return status || '—';
  }

  /* ---------------------------------------------------------------- 骨架 */

  function headActionsHtml() {
    if (isShared()) {
      var backLabel = BACK_LABELS[S.backSpace] || BACK_LABELS.shared;
      return '' +
        (S.backSpace && S.backSpace !== 'shared' ? '<button type="button" class="pb-btn pb-btn-ghost" id="pbkBackShared">' + esc(backLabel) + '</button>' : '') +
        '<button type="button" class="pb-btn pb-btn-secondary" id="pbkShareDetail">共享清单</button>' +
        '<button type="button" class="pb-btn pb-btn-secondary" id="pbkRefresh">' + ICON.refresh + '刷新</button>';
    }
    return '' +
      '<button type="button" class="pb-btn pb-btn-secondary" id="pbkSuggest" hidden>归类建议</button>' +
      '<button type="button" class="pb-btn pb-btn-ghost" id="pbkImport">' + ICON.plus + '批量导入</button>' +
      '<button type="button" class="pb-btn pb-btn-secondary" id="pbkShareAll" hidden>' + ICON.share + '共享知识库</button>' +
      '<button type="button" class="pb-btn pb-btn-secondary" id="pbkRefresh">' + ICON.refresh + '刷新</button>';
  }

  function batchBarHtml() {
    if (isShared()) return '';
    return '' +
      '  <div class="pbk-batch" id="pbkBatch" hidden>' +
      '    <span class="n">已选 <b id="pbkSelCount">0</b> 项</span>' +
      '    <label>归类到 <select id="pbkBatchCat"><option value="">选择目标类型…</option></select></label>' +
      '    <button type="button" class="pb-btn pb-btn-primary pb-btn-sm" id="pbkBatchGo">批量归类</button>' +
      '    <button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="pbkBatchShare" disabled>共享所选</button>' +
      '    <button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" id="pbkBatchClear">取消选择</button>' +
      '    <span class="hint">仅作用于当前页勾选；切换筛选会自动清空</span>' +
      '  </div>';
  }

  function theadHtml() {
    if (isShared()) {
      return '    <div class="pbk-thead">' +
        '      <div>名称</div><div>类型</div><div class="pbk-col-model">型号</div>' +
        '      <div class="pbk-col-time">更新时间</div><div></div>' +
        '    </div>';
    }
    return '    <div class="pbk-thead">' +
      '      <div class="pbk-cbx"><input type="checkbox" id="pbkCheckAll" title="全选本页" aria-label="全选本页"></div>' +
      '      <div>名称</div><div>类型</div><div class="pbk-col-model">型号</div>' +
      '      <div class="pbk-col-time">更新时间</div><div class="pbk-col-perm">下载权限</div><div></div>' +
      '    </div>';
  }

  function shellHtml() {
    return '' +
      '<div class="pbk-page' + (isShared() ? ' is-shared' : '') + '">' +
      '  <div class="pbk-head">' +
      '    <div>' +
      '      <div class="pbk-title">知识库</div>' +
      '      <div class="pbk-sub" id="pbkSub">正在读取资料…</div>' +
      '    </div>' +
      '    <div class="pbk-head-actions">' +
      headActionsHtml() +
      '    </div>' +
      '  </div>' +
      (isShared() ? '  <div class="pb-info-bar pbk-share-banner" id="pbkShareBanner">共享资料加载中…</div>' : '') +
      '  <div class="pbk-stats" id="pbkStats"></div>' +
      '  <div class="pbk-toolbar">' +
      '    <label class="pbk-search" id="pbkSearchBox">' + ICON.search +
      '      <input type="search" id="pbkSearch" placeholder="搜索资料名称、型号、关键词…" autocomplete="off">' +
      '      <button type="button" class="pbk-clear" id="pbkClear" title="清空">' + ICON.close + '</button>' +
      '    </label>' +
      '    <div class="pbk-chips" id="pbkChips"></div>' +
      '    <label class="pbk-select">来源' +
      '      <select id="pbkSrc"><option value="all">全部</option></select>' +
      '    </label>' +
      '    <label class="pbk-select">排序' +
      '      <select id="pbkSort"><option value="updated">最近更新</option><option value="name">名称</option></select>' +
      '    </label>' +
      '  </div>' +
      batchBarHtml() +
      '  <div class="pbk-card">' +
      theadHtml() +
      '    <div id="pbkList"><div class="pbk-loading">加载中…</div></div>' +
      '    <div class="pbk-pager" id="pbkPager" style="display:none"></div>' +
      '  </div>' +
      '</div>';
  }

  /* -------------------------------------------------------------- 渲染 */

  function paintSub(summary) {
    if (!refs.sub) return;
    if (isShared()) {
      var it = (S.share && S.share.item) || {};
      var title = it.title || it.scopeName || '知识库共享';
      refs.sub.innerHTML = '共享资料<span class="pbk-dot"></span>' + esc(title) +
        '<span class="pbk-dot"></span>只读浏览（不能编辑 / 再共享）';
      return;
    }
    if (!summary || !summary.total) {
      refs.sub.innerHTML = '独立管理图纸、视频、软件与文档资料';
      return;
    }
    var covered = summary.total - summary.uncategorized;
    var typeCount = (summary.types || []).filter(function (t) { return t.id !== 'uncat'; }).length;
    refs.sub.innerHTML = '<b>' + summary.total + '</b> 份资料<span class="pbk-dot"></span>' +
      '<b>' + covered + '</b> 已归类<span class="pbk-dot"></span>' +
      '<b>' + typeCount + '</b> 个类型<span class="pbk-dot"></span>' +
      '最近更新 ' + esc(fmtTime(summary.updatedAt));
  }

  function paintStats(summary) {
    if (!refs.stats) return;
    var s = summary || { total: 0, uncategorized: 0, withCover: 0, updatedAt: 0, types: [], sources: [] };
    var covered = Math.max(0, (s.total || 0) - (s.uncategorized || 0));
    var typeCount = (s.types || []).filter(function (t) { return t.id !== 'uncat'; }).length;
    /* 共享摘要不含「有封面」统计，第 4 张卡改为来源库数量（可按来源下拉筛选）。 */
    var lastCard = isShared()
      ? { k: '来源库', v: (s.sources || []).length, u: '个', cls: 'n', icon: ICON.folder, x: (s.sources || []).length ? '可按来源筛选' : '暂无来源信息' }
      : { k: '有封面', v: s.withCover || 0, u: '份', cls: 'n', icon: ICON.image, x: s.total ? Math.round(((s.withCover || 0) / s.total) * 100) + '%' : '—' };
    var cards = [
      { k: '资料总数', v: s.total || 0, u: '份', cls: '', icon: ICON.layers, x: typeCount + ' 个分类' },
      { k: '已归类', v: covered, u: '份', cls: 'g', icon: ICON.check, x: s.total ? Math.round((covered / s.total) * 100) + '%' : '—' },
      { k: '待归类', v: s.uncategorized || 0, u: '份', cls: 'w', icon: ICON.warn, x: (s.uncategorized || 0) ? '建议归类' : '已全部归类' },
      lastCard,
    ];
    refs.stats.innerHTML = cards.map(function (c) {
      return '<div class="pbk-stat">' +
        '<div class="pbk-stat-ico ' + c.cls + '">' + c.icon + '</div>' +
        '<div><div class="pbk-stat-k">' + c.k + '</div>' +
        '<div class="pbk-stat-v">' + c.v + ' <span>' + c.u + '</span></div></div>' +
        '<div class="pbk-stat-x">' + esc(c.x) + '</div>' +
        '</div>';
    }).join('');
  }

  function paintSources(summary) {
    if (!refs.src) return;
    var list = (summary && summary.sources) || [];
    var html = '<option value="all">全部</option>';
    list.forEach(function (s) {
      html += '<option value="' + esc(s.key) + '"' + (S.src === s.key ? ' selected' : '') + '>' +
        esc(s.label) + '（' + s.count + '）</option>';
    });
    refs.src.innerHTML = html;
    if (S.src !== 'all' && !list.some(function (s) { return s.key === S.src; })) S.src = 'all';
    refs.src.value = S.src;
  }

  /* 批量归类：目标类型来自知识库子分类；「未分类」指向知识库根。 */
  function paintBatchCats(summary) {
    if (!refs.batchCat) return;
    var rootId = summary && summary.root;
    var types = ((summary && summary.types) || []).filter(function (t) { return t.id !== 'uncat'; });
    var html = '<option value="">选择目标类型…</option>';
    types.forEach(function (t) { html += '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; });
    if (rootId) html += '<option value="' + esc(rootId) + '">未分类（知识库根）</option>';
    refs.batchCat.innerHTML = html;
  }

  function updateBatchBar() {
    var n = S.selected ? S.selected.size : 0;
    if (refs.batch) refs.batch.hidden = n === 0;
    if (refs.selCount) refs.selCount.textContent = String(n);
    if (refs.batchShare) refs.batchShare.disabled = n === 0;
    var boxes = root ? root.querySelectorAll('#pbkList input[data-id]') : [];
    var allOn = boxes.length > 0;
    Array.prototype.forEach.call(boxes, function (b) {
      var on = S.selected.has(b.getAttribute('data-id'));
      if (b.checked !== on) b.checked = on;
      if (!on) allOn = false;
    });
    if (refs.checkAll) {
      refs.checkAll.checked = allOn && n > 0;
      refs.checkAll.indeterminate = !allOn && n > 0;
    }
  }

  function clearSelection() {
    if (S.selected) S.selected.clear();
    updateBatchBar();
  }

  async function batchClassify() {
    if (isShared()) return;
    var ids = Array.from(S.selected || []);
    if (!ids.length) return;
    var categoryId = refs.batchCat && refs.batchCat.value;
    if (!categoryId) { toast('请先选择目标类型', true); return; }
    if (refs.batchGo) { refs.batchGo.disabled = true; refs.batchGo.textContent = '归类中…'; }
    try {
      var r = await api('/api/kb/batch-classify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids, categoryId: categoryId }),
      });
      toast('已归类 ' + ((r && r.updated) || ids.length) + ' 份资料', false);
      closeDrawer();
      await reloadAll();
    } catch (e) {
      toast((e && e.message) || '批量归类失败', true);
    } finally {
      if (refs.batchGo) { refs.batchGo.disabled = false; refs.batchGo.textContent = '批量归类'; }
    }
  }

  function paintChips(summary) {    if (!refs.chips) return;
    var total = (summary && summary.total) || 0;
    var types = (summary && summary.types) || [];
    var html = '<button type="button" class="pbk-chip' + (S.type === 'all' ? ' on' : '') + '" data-type="all">全部 <b>' + total + '</b></button>';
    types.forEach(function (t) {
      html += '<button type="button" class="pbk-chip' + (S.type === t.id ? ' on' : '') + '" data-type="' + esc(t.id) + '">' +
        esc(t.name) + ' <b>' + t.count + '</b></button>';
    });
    refs.chips.innerHTML = html;
  }

  function highlight(text) {
    var s = esc(text);
    if (!S.q) return s;
    var q = esc(S.q);
    if (!q) return s;
    var idx = s.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return s;
    var end = idx + q.length;
    return s.slice(0, idx) + '<mark>' + s.slice(idx, end) + '</mark>' + s.slice(end);
  }

  function rowHtml(it) {
    var meta = typeMeta(it.typeName);
    var thumbInner = (it.coverOk && !it.coverPlaceholder)
      ? '<img src="' + esc(assetUrl(it.coverAssetId)) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">'
      : meta.icon;
    var sub = [];
    if (it.modelCode) sub.push(it.modelCode);
    if (it.src) sub.push('来源 ' + it.src);
    if (it.intro) sub.push(String(it.intro).slice(0, 32));
    if (!sub.length) sub.push(fmtTime(it.createdAt) + ' 入库');
    var mainCells = '' +
      '<div class="pbk-name">' +
      '  <div class="pbk-thumb ' + meta.thumb + '">' + thumbInner + '</div>' +
      '  <div class="pbk-tt"><div class="pbk-n">' + highlight(it.name) + '</div><div class="pbk-m">' + esc(sub.join(' · ')) + '</div></div>' +
      '</div>' +
      '<div><span class="pbk-tag ' + meta.cls + '">' + esc(it.typeName) + '</span></div>' +
      '<div class="pbk-cell pbk-col-model">' + (it.modelCode ? '<span class="pbk-model">' + esc(it.modelCode) + '</span>' : '<span class="pbk-model ghost">未关联</span>') + '</div>' +
      '<div class="pbk-cell pbk-col-time">' + esc(fmtTime(it.updatedAt)) + '</div>';
    /* 共享只读视图：无勾选框列、无下载权限列（5 列 grid）。 */
    if (isShared()) {
      return '<div class="pbk-row" data-id="' + esc(it.id) + '">' + mainCells +
        '<div style="text-align:right"><button type="button" class="pbk-open">查看</button></div>' +
        '</div>';
    }
    var permCls = it.downloadPolicy === 'forbidden' ? ' off' : '';
    var permText = it.downloadPolicy === 'direct' ? '直接下载' : (it.downloadPolicy === 'password' ? '密码下载' : '禁止下载');
    return '<div class="pbk-row" data-id="' + esc(it.id) + '">' +
      '<div class="pbk-cbx"><input type="checkbox" data-id="' + esc(it.id) + '" aria-label="选择 ' + esc(it.name) + '"></div>' +
      mainCells +
      '<div class="pbk-col-perm"><span class="pbk-perm' + permCls + '"><i></i>' + permText + '</span></div>' +
      '<div style="text-align:right"><button type="button" class="pbk-open">查看</button></div>' +
      '</div>';
  }

  function paintList(resp) {
    if (!refs.list) return;
    var items = (resp && resp.items) || [];
    if (!items.length) {
      var shared = isShared();
      var empty;
      if (S.q) empty = '没有匹配「' + esc(S.q) + '」的资料';
      else if (shared) {
        empty = (S.src && S.src !== 'all') ? '当前来源下还没有知识资料'
          : ((S.type && S.type !== 'all') ? '当前类型下还没有知识资料' : '该共享下还没有知识资料');
      } else {
        empty = (S.src && S.src !== 'all' ? '当前来源下还没有资料' : '当前类型下还没有资料');
      }
      var desc = shared
        ? '共享范围内暂无符合条件的知识资料；当前为只读浏览，可切换类型、来源或搜索条件查看。'
        : '资料来自产品库中的「知识库」分类；可在产品管理中把记录归入知识库分类后自动出现在这里。';
      refs.list.innerHTML = '<div class="pbk-empty"><div class="ico">📚</div><b>' + empty + '</b>' +
        desc + '</div>';
      if (refs.pager) refs.pager.style.display = 'none';
      return;
    }
    refs.list.innerHTML = items.map(rowHtml).join('');
    paintPager(resp);
    updateBatchBar();
  }

  function paintPager(resp) {
    if (!refs.pager) return;
    var total = (resp && resp.total) || 0;
    var pageSize = (resp && resp.pageSize) || S.pageSize;
    var page = (resp && resp.page) || 1;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    S.page = page; S.total = total;
    refs.pager.style.display = '';
    var from = total ? (page - 1) * pageSize + 1 : 0;
    var to = Math.min(total, page * pageSize);
    var nums = [];
    var start = Math.max(1, Math.min(page - 2, pages - 4));
    var end = Math.min(pages, start + 4);
    for (var i = start; i <= end; i += 1) nums.push(i);
    var html = '<div class="pbk-count">共 ' + total + ' 份 · 第 ' + page + '/' + pages + ' 页 · 显示 ' + from + '-' + to + '</div>' +
      '<label class="pbk-size">每页 <select data-pagesize>' +
      [12, 24, 48].map(function (n) { return '<option value="' + n + '"' + (S.pageSize === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') +
      '</select> 条</label>' +
      '<div class="pbk-pages">' +
      '<button type="button" class="pbk-pg" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>‹</button>';
    if (start > 1) html += '<span class="pbk-pg" style="border:0;background:transparent;color:#B9C4D4">…</span>';
    nums.forEach(function (n) {
      html += '<button type="button" class="pbk-pg' + (n === page ? ' on' : '') + '" data-page="' + n + '">' + n + '</button>';
    });
    if (end < pages) html += '<span class="pbk-pg" style="border:0;background:transparent;color:#B9C4D4">…</span>';
    html += '<button type="button" class="pbk-pg" data-page="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>›</button></div>';
    refs.pager.innerHTML = html;
  }

  /* -------------------------------------------------------------- 数据 */

  function summaryPath() {
    return isShared() ? shareBase() + '/kb' : '/api/kb/summary';
  }

  function listPath(qs) {
    return (isShared() ? shareBase() + '/kb/items?' : '/api/kb/items?') + qs;
  }

  function detailPath(id) {
    if (isShared()) return shareBase() + '/kb/items/' + encodeURIComponent(id);
    return '/api/kb/items/' + encodeURIComponent(id);
  }

  function projectFilesPath(pid) {
    return shareBase() + '/products/' + encodeURIComponent(pid) + '/project-files';
  }

  function updateShareAllBtn(summary) {
    if (!refs.shareAll) return;
    var show = !isShared() && canOpenShareModal() && !!(summary && Number(summary.total) > 0);
    refs.shareAll.hidden = !show;
  }

  /* 共享只读横幅：标签 + 共享等级 + 标题 + 数量/只读提示 + 下载权限；切换条由外壳 attachShareSwitcher 追加。 */
  function renderShareBanner() {
    if (!isShared()) return;
    var box = refs.shareBanner || (root && root.querySelector('#pbkShareBanner'));
    if (!box) return;
    var s = S.share || {};
    var it = s.item || {};
    var title = it.title || it.scopeName || '知识库共享';
    var total = Number(s.total) || 0;
    var level = shareLevelLabel(s.permissionLevel || it.permissionLevel);
    var canDownload = !!s.canDownload;
    box.innerHTML = '' +
      '<span class="pb-tag pb-tag-blue">共享资料</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc(level) + '</span>' +
      '<b class="pbk-sb-title" title="' + esc(title) + '">' + esc(title) + '</b>' +
      '<span class="pbk-sb-meta">共 ' + total + ' 份资料 · 只读浏览：不能编辑 / 再共享</span>' +
      '<span class="pbk-sb-perm ' + (canDownload ? 'ok' : 'no') + '">' + (canDownload ? '可下载资料附件' : '资料仅可查看不能下载') + '</span>';
    var p = pb();
    if (typeof p.attachShareSwitcher === 'function') {
      try { p.attachShareSwitcher(box, S.shareId, it.target || 'public'); } catch (e) { /* 切换条失败不影响浏览 */ }
    }
  }

  async function loadSummary() {
    var s = await api(summaryPath());
    S.summary = s;
    if (isShared()) S.share = s;
    paintSub(s);
    paintStats(s);
    paintChips(s);
    paintSources(s);
    if (isShared()) {
      renderShareBanner();
    } else {
      paintBatchCats(s);
      if (refs.suggest) refs.suggest.hidden = !(s && s.uncategorized > 0);
    }
    updateShareAllBtn(s);
    return s;
  }

  async function loadList() {
    var seq = ++S.seq;
    clearSelection();
    var qs = new URLSearchParams();
    qs.set('page', String(S.page));
    qs.set('pageSize', String(S.pageSize));
    qs.set('type', S.type);
    qs.set('sort', S.sort);
    if (S.src && S.src !== 'all') qs.set('src', S.src);
    if (S.q) qs.set('search', S.q);
    if (refs.list && !S.items.length) refs.list.innerHTML = '<div class="pbk-loading">加载中…</div>';
    var resp = await api(listPath(qs.toString()));
    if (seq !== S.seq) return;
    S.items = resp.items || [];
    paintList(resp);
  }

  async function reloadAll() {
    try {
      await Promise.all([loadSummary(), loadList()]);
    } catch (e) {
      var msg = (e && e.message) || (isShared() ? '共享资料加载失败' : '知识库加载失败');
      toast(msg, true);
      if (isShared() && refs.shareBanner) refs.shareBanner.innerHTML = '共享资料加载失败：' + esc(msg);
      if (refs.list) {
        refs.list.innerHTML = '<div class="pbk-empty"><div class="ico">⚠️</div><b>' +
          (isShared() ? '共享资料加载失败' : '加载失败') + '</b>' + esc((e && e.message) || '') + '</div>';
      }
      if (refs.pager) refs.pager.style.display = 'none';
    }
  }

  /* -------------------------------------------------------------- 抽屉 */

  function closeDrawer() {
    drawerSeq += 1;
    if (drawerKeyHandler) { document.removeEventListener('keydown', drawerKeyHandler); drawerKeyHandler = null; }
    if (!drawer) return;
    var nodes = drawer;
    drawer = null;
    nodes.scrim.classList.remove('show');
    nodes.panel.classList.remove('show');
    setTimeout(function () {
      try { nodes.scrim.remove(); nodes.panel.remove(); } catch (e) { /* ignore */ }
    }, 200);
  }

  /* 共享只读模式下的产品文件地址（封面 / 附件 / 文档 / 整包 ZIP）。 */
  function sharedProductUrl(pid, tail) {
    if (!pid) return '';
    return basePrefix() + shareBase() + '/products/' + encodeURIComponent(pid) + (tail || '');
  }

  /* 共享抽屉：资料附件（完整项目文件清单；知识库条目通常只有原始压缩包） */
  function sharedAttachSection(d, pf) {
    if (!pf || pf.__error) {
      return '<div class="pbk-sec">资料附件 <span class="more">读取失败</span></div>' +
        '<div class="pbk-empty" style="padding:18px 0;text-align:left">附件清单读取失败' +
        (pf && pf.message ? '：' + esc(pf.message) : '') + '</div>';
    }
    var files = pf.files || [];
    var total = files.length;
    var totalBytes = Number(pf.totalBytes) || 0;
    var scope = String(pf.downloadScope || d.downloadScope || 'none');
    var canAll = !!pf.canDownloadAll;
    var head = '<div class="pbk-sec">资料附件 <span class="more">' + total + ' 个' +
      (total ? ' · 共 ' + esc(fmtBytes(totalBytes)) : '') + '</span></div>';
    if (!total) return head + '<div class="pbk-empty" style="padding:18px 0;text-align:left">暂无附件文件</div>';
    var rows = files.map(function (f) {
      var name = f.fileName || f.relativePath || f.assetId || '未命名文件';
      var group = f.groupLabel || f.category || '文件';
      var size = fmtBytes(f.sizeBytes);
      var rel = f.relativePath && f.relativePath !== f.fileName ? f.relativePath : '';
      var titleAttr = rel ? ' title="' + esc(rel) + '"' : '';
      if (f.downloadable && f.assetId) {
        var href = sharedProductUrl(d.id, '/project-asset/' + encodeURIComponent(f.assetId));
        return '<a class="pbk-attach-row is-link" href="' + esc(href) + '" download="' + esc(name) + '"' + titleAttr + '>' +
          '<span class="pbk-attach-grp">' + esc(group) + '</span>' +
          '<span class="pbk-attach-name">' + esc(name) + '</span>' +
          '<span class="pbk-attach-size">' + esc(size) + '</span>' +
          '<span class="pbk-attach-act">' + ICON.download + '下载</span></a>';
      }
      return '<div class="pbk-attach-row is-locked"' + titleAttr + '>' +
        '<span class="pbk-attach-grp">' + esc(group) + '</span>' +
        '<span class="pbk-attach-name">' + esc(name) + '</span>' +
        '<span class="pbk-attach-size">' + esc(size) + '</span>' +
        '<span class="pbk-attach-act">仅浏览</span></div>';
    }).join('');
    var notes = '';
    var actions = '';
    if (canAll) {
      actions = '<div class="pbk-attach-actions">' +
        '<a class="pb-btn pb-btn-secondary pb-btn-sm pbk-attach-zip" href="' + esc(sharedProductUrl(d.id, '/project-files.zip')) + '" download>' +
        ICON.download + '下载全部文件（ZIP）</a>' +
        '<span class="pbk-attach-note">共 ' + total + ' 个文件 · ' + esc(fmtBytes(totalBytes)) + '</span></div>';
    } else if (scope === 'none') {
      notes = '<div class="pbk-attach-note">当前共享等级仅浏览，不能下载附件</div>';
    } else {
      notes = '<div class="pbk-attach-note">当前共享等级仅允许下载模型文件，资料附件仅可浏览</div>';
    }
    return head + '<div class="pbk-attach">' + rows + '</div>' + notes + actions;
  }

  /* 共享抽屉：资料文件（product_documents；知识库通常为 0） */
  function sharedDocsSection(d) {
    var docs = d.documents || [];
    if (!docs.length) return '';
    var rows = docs.map(function (f) {
      var name = f.name || f.originalName || '未命名文件';
      var meta = f.kind || '';
      if (f.size) meta += (meta ? ' · ' : '') + fmtBytes(f.size);
      if (f.downloadable && f.id) {
        var href = sharedProductUrl(d.id, '/file/' + encodeURIComponent(f.id));
        return '<a class="pbk-filerow pbk-docrow" href="' + esc(href) + '" download="' + esc(name) + '">' +
          '<span class="fi">' + ICON.file + '</span>' +
          '<span class="fn">' + esc(name) + '</span>' +
          '<span class="fs">' + esc(meta) + '</span>' +
          '<span class="pbk-attach-act">' + ICON.download + '下载</span></a>';
      }
      return '<div class="pbk-filerow">' +
        '<span class="fi">' + ICON.file + '</span>' +
        '<span class="fn">' + esc(name) + '</span>' +
        '<span class="fs">' + esc(meta) + (meta ? ' · ' : '') + '仅浏览</span></div>';
    }).join('');
    return '<div class="pbk-sec">资料文件 <span class="more">' + docs.length + ' 个</span></div>' +
      '<div class="pbk-attach">' + rows + '</div>';
  }

  function buildDrawer(d, opts) {
    opts = opts || {};
    var shared = !!opts.shared || isShared();
    if (drawerKeyHandler) { document.removeEventListener('keydown', drawerKeyHandler); drawerKeyHandler = null; }
    var meta = typeMeta(d.typeName);
    var scrim = document.createElement('div');
    scrim.className = 'pbk-scrim';
    scrim.addEventListener('click', closeDrawer);

    var panel = document.createElement('aside');
    panel.className = 'pbk-drawer' + (shared ? ' is-shared' : '');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', shared ? '共享资料详情' : '资料详情');

    var cover = d.coverOk
      ? '<img src="' + esc(assetUrl(d.coverAssetId)) + '" alt="" onerror="this.parentNode.innerHTML=\'<span>暂无预览图</span>\'">'
      : '<div style="display:grid;place-items:center;gap:6px;color:#9FB0C8"><div>' + meta.icon + '</div><div style="font-size:12px">暂无预览图</div></div>';

    var sims = (d.siblings || []).map(function (s) {
      return '<div class="pbk-sim" data-open="' + esc(s.id) + '">' +
        '<div class="ic">' + (s.coverOk ? '<img src="' + esc(assetUrl(s.coverAssetId)) + '" alt="" onerror="this.remove()">' : meta.icon) + '</div>' +
        '<div class="tx"><b>' + esc(s.name) + '</b><span>' + esc(s.modelCode || '—') + ' · ' + esc(fmtTime(s.updatedAt)) + '</span></div></div>';
    }).join('') || '<div class="pbk-empty" style="padding:14px 0;text-align:left">同类资料暂无其它记录</div>';

    var levelText = shareLevelLabel(d.permissionLevel || (d.downloadScope === 'none' ? 'view' : 'download'));
    var gridHtml;
    var moveHtml = '';
    var docsHtml = '';
    if (shared) {
      var cp = d.categoryPath || '';
      gridHtml = '<div class="pbk-grid2">' +
        '    <div>资料类型<b>' + esc(d.typeName || '—') + '</b></div>' +
        '    <div>关联型号<b>' + esc(d.modelCode || '—') + '</b></div>' +
        '    <div>来源库<b>' + esc(d.src || '—') + '</b></div>' +
        '    <div>所属分类<b title="' + esc(cp) + '">' + esc(cp || '—') + '</b></div>' +
        '    <div>状态<b>' + esc(statusLabel(d.status)) + '</b></div>' +
        '    <div>入库时间<b>' + esc(fmtTime(d.createdAt)) + '</b></div>' +
        '    <div>最近更新<b>' + esc(fmtTime(d.updatedAt)) + '</b></div>' +
        '    <div>共享等级<b>' + esc(levelText) + '</b></div>' +
        '  </div>';
    } else {
      var typeOptions = ((S.summary && S.summary.types) || []).filter(function (t) { return t.id !== 'uncat'; })
        .map(function (t) {
          return '<option value="' + esc(t.id) + '"' + (t.id === d.categoryId ? ' selected' : '') + '>' + esc(t.name) + '</option>';
        }).join('');
      if (S.summary && S.summary.root) {
        typeOptions += '<option value="' + esc(S.summary.root) + '"' + (d.categoryId === S.summary.root ? ' selected' : '') + '>未分类（知识库根）</option>';
      }
      var permText = d.downloadPolicy === 'direct' ? '直接下载' : (d.downloadPolicy === 'password' ? '密码下载' : '禁止下载');
      var docs = (d.documents || []).map(function (f) {
        return '<div class="pbk-filerow"><div class="fi">' + ICON.file + '</div>' +
          '<div class="fn">' + esc(f.name || f.originalName || '未命名文件') + '</div>' +
          '<span class="fs">' + esc(f.kind || '') + (f.size ? ' · ' + fmtBytes(f.size) : '') + '</span></div>';
      }).join('');
      var docsBox = docs || '<div class="pbk-empty" style="padding:18px 0;text-align:left">暂无独立文件记录：该资料以产品记录形式入库，文件可在产品管理中查看。</div>';
      gridHtml = '<div class="pbk-grid2">' +
        '    <div>资料类型<b>' + esc(d.typeName) + '</b></div>' +
        '    <div>关联型号<b>' + esc(d.modelCode || '—') + '</b></div>' +
        '    <div>来源库<b>' + esc(d.src || '—') + '</b></div>' +
        '    <div>资料文件<b>' + ((d.documents || []).length) + ' 个</b></div>' +
        '    <div>下载权限<b>' + esc(permText) + '</b></div>' +
        '    <div>状态<b>' + esc(statusLabel(d.status)) + '</b></div>' +
        '    <div>入库时间<b>' + esc(fmtTime(d.createdAt)) + '</b></div>' +
        '    <div>最近更新<b>' + esc(fmtTime(d.updatedAt)) + '</b></div>' +
        '  </div>';
      moveHtml = '<div class="pbk-move">' +
        '    <label for="pbkMoveSel">所属类型</label>' +
        '    <select id="pbkMoveSel">' + (typeOptions || '<option value="">无可用类型</option>') + '</select>' +
        '    <button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-save-cat="1"' + (typeOptions ? '' : ' disabled') + '>保存归类</button>' +
        '  </div>';
      docsHtml = '<div class="pbk-sec">资料文件 <span class="more">' + ((d.documents || []).length) + ' 个</span></div>' + docsBox;
    }

    var headMeta;
    if (shared) {
      headMeta = '<div class="pbk-dmeta"><span>' + esc(d.modelCode || '未关联型号') + '</span><span>·</span>' +
        '<span>' + esc(fmtTime(d.updatedAt)) + ' 更新</span>' +
        (d.src ? '<span>·</span><span>来源 ' + esc(d.src) + '</span>' : '') + '</div>';
    } else {
      headMeta = '<div class="pbk-dmeta"><span>' + esc(d.modelCode || '未关联型号') + '</span><span>·</span>' +
        '<span>' + esc(d.createdBy || '—') + ' 维护</span><span>·</span><span>' + esc(fmtTime(d.updatedAt)) + ' 更新</span></div>';
    }

    var bodyHtml;
    if (shared) {
      bodyHtml = '  <div class="pbk-cover">' + cover + '</div>' +
        '  ' + gridHtml +
        '  ' + sharedAttachSection(d, opts.files) +
        '  ' + sharedDocsSection(d) +
        '  <div class="pbk-sec">同类资料 <span class="more">最近更新</span></div>' +
        sims;
    } else {
      bodyHtml = '  <div class="pbk-cover">' + cover + '</div>' +
        '  ' + gridHtml +
        '  ' + moveHtml +
        '  ' + docsHtml +
        '  <div class="pbk-sec">同类资料 <span class="more">最近更新</span></div>' +
        sims;
    }

    var footHtml;
    if (shared) {
      footHtml = '<div class="pbk-dfoot">' +
        (d.modelCode ? '  <button type="button" class="pb-btn pb-btn-ghost" data-copy-code="1">复制型号</button>' : '') +
        '  <button type="button" class="pb-btn pb-btn-secondary" data-close="1">关闭</button>' +
        '  <span class="hint">共享只读：不能编辑 / 再共享；下载等级以发布设置为准</span>' +
        '</div>';
    } else {
      footHtml = '<div class="pbk-dfoot">' +
        '  <button type="button" class="pb-btn pb-btn-primary" data-edit="1">编辑资料</button>' +
        (canOpenShareModal() ? '  <button type="button" class="pb-btn pb-btn-secondary" data-share-item="1">共享此条目</button>' : '') +
        '  <button type="button" class="pb-btn pb-btn-secondary" data-copy-link="1">复制链接</button>' +
        (d.modelCode ? '  <button type="button" class="pb-btn pb-btn-ghost" data-copy-code="1">复制型号</button>' : '') +
        '  <button type="button" class="pb-btn pb-btn-ghost" data-close="1">关闭</button>' +
        '  <span class="hint">资料归属由「产品 / 知识库」分类决定</span>' +
        '</div>';
    }

    panel.innerHTML =
      '<div class="pbk-dhead">' +
      '  <div class="top"><span class="pbk-tag ' + meta.cls + '">' + esc(d.typeName || '—') + '</span>' +
      (shared ? '    <span class="pbk-tag gray">只读</span>' : '') +
      '    <span class="pbk-tag gray">修订 ' + (d.revision || 1) + '</span>' +
      '    <button type="button" class="pbk-dclose" data-close="1" title="关闭">' + ICON.close + '</button></div>' +
      '  <div class="pbk-dtitle">' + highlight(d.name) + '</div>' +
      headMeta +
      '</div>' +
      '<div class="pbk-dbody">' + bodyHtml + '</div>' +
      footHtml;

    document.body.appendChild(scrim);
    document.body.appendChild(panel);
    requestAnimationFrame(function () { scrim.classList.add('show'); panel.classList.add('show'); });

    drawer = { scrim: scrim, panel: panel, data: d, itemId: d.id };

    panel.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-close]')) { closeDrawer(); return; }
      var sim = t.closest('[data-open]');
      if (sim) { openDrawer(sim.getAttribute('data-open')); return; }
      var save = t.closest('[data-save-cat]');
      if (save) { saveCategory(); return; }
      if (t.closest('[data-share-item]')) { shareItem(); return; }
      if (t.closest('[data-edit]')) {
        var p = pb();
        if (typeof p.enterWorkbench === 'function') {
          closeDrawer();
          Promise.resolve(p.enterWorkbench(d.id)).catch(function (e) { toast((e && e.message) || '打开失败', true); });
        } else {
          toast('请在产品管理中编辑该资料', false);
        }
        return;
      }
      if (t.closest('[data-copy-link]')) { copyLink(); return; }
      if (t.closest('[data-copy-code]')) { copyTextSafe(d.modelCode).then(function () { toast('型号已复制', false); }); return; }
    });

    drawerKeyHandler = function (ev) { if (ev.key === 'Escape') closeDrawer(); };
    document.addEventListener('keydown', drawerKeyHandler);
  }

  function copyTextSafe(text) {
    var p = pb();
    if (typeof p.copyText === 'function') {
      try { return Promise.resolve(p.copyText(text)); } catch (e) { /* 回退到剪贴板 API */ }
    }
    try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text); } catch (e) { /* ignore */ }
    return Promise.resolve();
  }

  function copyLink() {
    if (!drawer) return;
    var id = drawer.itemId;
    var path = '/productbook-mobile/index.html?product=' + encodeURIComponent(id);
    try { var p = pb(); if (typeof p.bookProductPath === 'function') path = p.bookProductPath(id); } catch (e) { /* ignore */ }
    copyTextSafe(location.origin + path).then(
      function () { toast('链接已复制', false); },
      function () { toast('复制失败', true); }
    );
  }

  /* ------------------------------------------------------------ 共享入口 */

  /* 共享全部知识库（页头「共享知识库」） */
  function shareAllKb() {
    var s = S.summary || {};
    if (!s.root || !(Number(s.total) > 0)) { toast('知识库为空，暂无可共享内容', true); return; }
    var p = pb();
    if (typeof p.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    p.openShareModal({
      scopeType: 'kbAll',
      scopeId: s.root,
      scopeName: '全部知识库',
      dialogTitle: '共享知识库',
      permissionLevel: 'download',
    });
  }

  /* 共享当前抽屉里的单条资料（只读共享视图不显示此入口） */
  function shareItem() {
    if (!drawer || isShared()) return;
    var d = drawer.data || {};
    if (!d.id) return;
    var p = pb();
    if (typeof p.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    p.openShareModal({
      scopeType: 'kb',
      scopeId: d.id,
      scopeName: d.name || '',
      dialogTitle: '共享知识资料',
      permissionLevel: 'download',
    });
  }

  /* 批量共享当前页勾选的资料 */
  function batchShareSelected() {
    if (isShared()) return;
    var ids = Array.from(S.selected || []);
    if (!ids.length) { toast('请先勾选要共享的资料', true); return; }
    var p = pb();
    if (typeof p.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    var batch = ids.map(function (id) {
      var it = findInSItems(id);
      return { scopeType: 'kb', scopeId: id, name: it ? (it.name || '') : '' };
    });
    p.openShareModal({
      scopeType: 'kb',
      scopeId: ids[0],
      scopeName: batch[0] ? batch[0].name : '',
      dialogTitle: '共享所选资料',
      permissionLevel: 'download',
      /* share-modal 模板为「N <batchQty><batchUnit>」：1 条资料（与 dialogTitle「共享所选资料」一致） */
      batchUnit: '资料',
      batchQty: '条',
      batch: batch,
      onDone: function () { clearSelection(); },
    });
  }

  /* ------------------------------------------------------------ 归类建议 */

  var suggestBox = null;

  function closeSuggestions() {
    if (!suggestBox) return;
    var b = suggestBox;
    suggestBox = null;
    try { b.scrim.remove(); b.panel.remove(); } catch (e) { /* ignore */ }
  }

  async function openSuggestions() {
    if (suggestBox) return;
    var data;
    try { data = await api('/api/kb/classify-suggestions'); }
    catch (e) { toast((e && e.message) || '读取归类建议失败', true); return; }
    if (!data || !(data.groups || []).length) { toast('没有需要归类的资料', false); return; }

    var confText = { high: '高置信', medium: '中置信', low: '低置信' };
    var groupsHtml = data.groups.map(function (g, i) {
      var checked = g.conf !== 'low' ? ' checked' : '';
      var names = g.items.slice(0, 4).map(function (x) { return esc(x.name); }).join('、');
      var more = g.items.length > 4 ? ' 等 ' + g.items.length + ' 份' : '';
      return '<label class="pbk-sg">' +
        '<input type="checkbox" data-g="' + i + '"' + checked + (g.typeId ? '' : ' disabled') + '>' +
        '<span class="pbk-sg-main">' +
        '<span class="pbk-sg-head"><span class="pbk-tag ' + typeMeta(g.typeName).cls + '">' + esc(g.typeName) + '</span>' +
        '<b>' + g.items.length + '</b> 份<span class="pbk-sg-rule">' + esc(g.reason) + ' · ' + confText[g.conf] + '</span></span>' +
        '<span class="pbk-sg-items">' + names + more + '</span>' +
        '</span></label>';
    }).join('');

    var scrim = document.createElement('div');
    scrim.className = 'pbk-mscrim';
    var panel = document.createElement('div');
    panel.className = 'pbk-modal';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '归类建议');
    panel.innerHTML =
      '<div class="pbk-mhead"><b>归类建议</b><span>共 ' + data.total + ' 份未分类，按来源库与名称特征分组</span>' +
      '<button type="button" class="pbk-dclose" data-close="1" title="关闭">' + ICON.close + '</button></div>' +
      '<div class="pbk-mbody">' + groupsHtml + '</div>' +
      '<div class="pbk-mfoot"><span class="hint">执行前请核对；低置信分组默认不勾选</span>' +
      '<button type="button" class="pb-btn pb-btn-ghost" data-close="1">取消</button>' +
      '<button type="button" class="pb-btn pb-btn-primary" data-apply="1">应用所选</button></div>';

    document.body.appendChild(scrim);
    document.body.appendChild(panel);
    suggestBox = { scrim: scrim, panel: panel, data: data };
    scrim.addEventListener('click', closeSuggestions);
    panel.addEventListener('click', function (ev) {
      var t = ev.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-close]')) { closeSuggestions(); return; }
      if (t.closest('[data-apply]')) { applySuggestions(); }
    });
  }

  async function applySuggestions() {
    if (!suggestBox) return;
    var groups = suggestBox.data.groups;
    var picked = [];
    Array.prototype.forEach.call(suggestBox.panel.querySelectorAll('input[data-g]'), function (cb) {
      if (!cb.checked) return;
      var g = groups[Number(cb.getAttribute('data-g'))];
      if (g && g.typeId && g.items.length) picked.push(g);
    });
    if (!picked.length) { toast('请先勾选要应用的分组', true); return; }
    var btn = suggestBox.panel.querySelector('[data-apply]');
    if (btn) { btn.disabled = true; btn.textContent = '应用中…'; }
    var ok = 0, failed = 0;
    for (var i = 0; i < picked.length; i += 1) {
      var g = picked[i];
      try {
        var r = await api('/api/kb/batch-classify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: g.items.map(function (x) { return x.id; }), categoryId: g.typeId }),
        });
        ok += (r && r.updated) || g.items.length;
      } catch (e) { failed += g.items.length; }
    }
    closeSuggestions();
    toast(failed ? ('已归类 ' + ok + ' 份，' + failed + ' 份失败') : ('已归类 ' + ok + ' 份'), failed > 0);
    await reloadAll();
  }

  async function saveCategory() {    if (!drawer || isShared()) return;
    var sel = drawer.panel.querySelector('#pbkMoveSel');
    if (!sel || !sel.value) return;
    var btn = drawer.panel.querySelector('[data-save-cat]');
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
      await api('/api/kb/items/' + encodeURIComponent(drawer.itemId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categoryId: sel.value }),
      });
      toast('归类已更新', false);
      closeDrawer();
      await reloadAll();
    } catch (e) {
      toast((e && e.message) || '归类失败', true);
      if (btn) { btn.disabled = false; btn.textContent = '保存归类'; }
    }
  }

  async function openDrawer(id) {
    if (!id) return;
    var seq = ++drawerSeq;
    var shared = isShared();
    try {
      if (shared) {
        /* 共享只读：详情 + 资料附件清单并行读取，再一次性构建抽屉（避免关闭后的异步回写） */
        var pair = await Promise.all([
          api(detailPath(id)),
          api(projectFilesPath(id)).catch(function (e) {
            return { __error: true, message: (e && e.message) || '附件清单读取失败' };
          }),
        ]);
        if (seq !== drawerSeq) return;
        var keepS = drawer;
        if (keepS) { keepS.scrim.remove(); keepS.panel.remove(); drawer = null; }
        buildDrawer(pair[0], { shared: true, files: pair[1] });
        return;
      }
      var d = await api(detailPath(id));
      if (seq !== drawerSeq) return;
      var keep = drawer;
      if (keep) { keep.scrim.remove(); keep.panel.remove(); drawer = null; }
      buildDrawer(d, { shared: false });
    } catch (e) {
      if (seq !== drawerSeq) return;
      toast((e && e.message) || (shared ? '读取共享资料失败' : '读取资料失败'), true);
    }
  }

  /* -------------------------------------------------------------- 事件 */

  function bind() {
    if (refs.search) {
      refs.search.addEventListener('input', function () {
        S.q = refs.search.value.trim();
        if (refs.searchBox) refs.searchBox.classList.toggle('has-value', !!refs.search.value);
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(function () { S.page = 1; loadList().catch(function (e) { toast(e.message, true); }); }, 260);
      });
      refs.search.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          clearTimeout(debounceTimer);
          S.page = 1;
          loadList().catch(function (e) { toast(e.message, true); });
        }
      });
    }
    if (refs.clear) {
      refs.clear.addEventListener('click', function () {
        refs.search.value = '';
        S.q = '';
        refs.searchBox.classList.remove('has-value');
        S.page = 1;
        loadList().catch(function (e) { toast(e.message, true); });
        refs.search.focus();
      });
    }
    if (refs.chips) {
      refs.chips.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-type]');
        if (!b) return;
        S.type = b.getAttribute('data-type');
        S.page = 1;
        paintChips(S.summary);
        loadList().catch(function (e) { toast(e.message, true); });
      });
    }
    if (refs.sort) {
      refs.sort.addEventListener('change', function () {
        S.sort = refs.sort.value === 'name' ? 'name' : 'updated';
        S.page = 1;
        loadList().catch(function (e) { toast(e.message, true); });
      });
    }
    if (refs.src) {
      refs.src.addEventListener('change', function () {
        S.src = refs.src.value || 'all';
        S.page = 1;
        loadList().catch(function (e) { toast(e.message, true); });
      });
    }
    if (refs.list) {
      refs.list.addEventListener('click', function (ev) {
        if (ev.target.closest('.pbk-cbx')) return;
        var row = ev.target.closest('.pbk-row');
        if (!row) return;
        openDrawer(row.getAttribute('data-id'));
      });
      refs.list.addEventListener('change', function (ev) {
        var cb = ev.target.closest('input[data-id]');
        if (!cb) return;
        var id = cb.getAttribute('data-id');
        if (cb.checked) S.selected.add(id); else S.selected.delete(id);
        updateBatchBar();
      });
    }
    if (refs.checkAll) {
      refs.checkAll.addEventListener('change', function () {
        var boxes = root ? root.querySelectorAll('#pbkList input[data-id]') : [];
        Array.prototype.forEach.call(boxes, function (b) {
          var id = b.getAttribute('data-id');
          if (refs.checkAll.checked) S.selected.add(id); else S.selected.delete(id);
        });
        updateBatchBar();
      });
    }
    if (refs.batchGo) refs.batchGo.addEventListener('click', function () { batchClassify(); });
    if (refs.batchClear) refs.batchClear.addEventListener('click', clearSelection);
    if (refs.suggest) refs.suggest.addEventListener('click', function () { openSuggestions(); });
    if (refs.pager) {
      refs.pager.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-page]');
        if (!b || b.disabled) return;
        var n = Number(b.getAttribute('data-page'));
        if (!n || n === S.page) return;
        S.page = n;
        loadList().catch(function (e) { toast(e.message, true); });
        var card = refs.list && refs.list.closest('.pbk-card');
        if (card) card.scrollIntoView({ block: 'nearest' });
      });
      refs.pager.addEventListener('change', function (ev) {
        var sel = ev.target.closest('[data-pagesize]');
        if (!sel) return;
        var n = Number(sel.value) || EPS.pageSize;
        if (n === S.pageSize) return;
        S.pageSize = n;
        S.page = 1;
        loadList().catch(function (e) { toast(e.message, true); });
      });
    }
    if (refs.refresh) {
      refs.refresh.addEventListener('click', function () { reloadAll(); toast('已刷新', false); });
    }
    /* 共享只读视图：返回来源空间 / 共享清单 */
    if (refs.backShared) {
      refs.backShared.addEventListener('click', function () {
        var p = pb();
        if (typeof p.navigate === 'function') p.navigate(S.backSpace || 'shared');
        else toast('无法返回共享区，请从共享区重新进入', true);
      });
    }
    if (refs.shareDetail) {
      refs.shareDetail.addEventListener('click', function () {
        var p = pb();
        if (typeof p.openSharedDetail === 'function') p.openSharedDetail(S.shareId);
        else toast('共享清单暂不可用', true);
      });
    }
    /* 正常模式：页头共享全部知识库 / 批量条共享所选 */
    if (refs.shareAll) refs.shareAll.addEventListener('click', shareAllKb);
    if (refs.batchShare) refs.batchShare.addEventListener('click', batchShareSelected);
  /* ------------------------------------------------ 网页端批量导入资料（与桌面端对等） */
  var IMPORT_MAX = 200;

  function importCatOptions() {
    var types = (S.summary && S.summary.types) || [];
    var out = ['<option value="__root__">未归类（知识库根）</option>'];
    types.forEach(function (t) {
      if (!t || !t.id || t.id === 'uncat') return;
      out.push('<option value="' + esc(t.id) + '">' + esc(t.name || '') + '（' + (t.count || 0) + '）</option>');
    });
    return out.join('');
  }

  function fmtSize(n) {
    var fn = pb().fmtBytes;
    if (typeof fn === 'function') return fn(n);
    return String(n) + ' B';
  }

  function logImport(text, isErr) {
    var box = document.getElementById('pbkImpLog');
    if (!box) return;
    var line = document.createElement('div');
    line.style.color = isErr ? '#d64545' : '#5a6b85';
    line.textContent = text;
    box.appendChild(line);
    box.scrollTop = box.scrollHeight;
  }

  function openImportModal() {
    var body = '<div style="display:flex;flex-direction:column;gap:14px">' +
      '<div style="font-size:13px;color:#5a6b85">选本地文件（可多选）。每个文件建成一条「资料」并作为附件上传，资料名称取文件名。</div>' +
      '<div><div style="font-size:12px;color:#5a6b85;margin-bottom:6px">文件</div>' +
      '<input id="pbkImpFiles" type="file" multiple style="font-size:13px" /></div>' +
      '<div><div style="font-size:12px;color:#5a6b85;margin-bottom:6px">归类</div>' +
      '<select id="pbkImpCat" class="pb-input">' + importCatOptions() + '</select></div>' +
      '<label style="display:flex;align-items:center;gap:8px;font-size:13px">' +
      '<input id="pbkImpCover" type="checkbox" checked /> 图片文件同时设为封面</label>' +
      '<div id="pbkImpLog" style="max-height:220px;overflow:auto;font-size:12px;color:#5a6b85;white-space:pre-wrap"></div>' +
      '</div>';
    pb().openModal({
      title: '批量导入资料',
      body: body,
      footer: [
        { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: function () { pb().closeModal(); } },
        { text: '开始导入', cls: 'pb-btn pb-btn-primary', onClick: function () { startImport(); } }
      ]
    });
  }

  async function ensureKbRoot() {
    var rootId = (S.summary && S.summary.root) || '';
    if (rootId) return rootId;
    var c = await api('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '知识库' })
    });
    return (c && (c.id || c.categoryId)) || '';
  }

  async function startImport() {
    var input = document.getElementById('pbkImpFiles');
    var catSel = document.getElementById('pbkImpCat');
    var coverChk = document.getElementById('pbkImpCover');
    var files = Array.prototype.slice.call((input && input.files) || []);
    if (!files.length) { toast('请先选择文件', true); return; }
    if (files.length > IMPORT_MAX) { toast('一次最多 ' + IMPORT_MAX + ' 个文件，请分批导入', true); return; }
    var catId = '';
    try { catId = await ensureKbRoot(); } catch (e) { toast('准备知识库分类失败：' + ((e && e.message) || e), true); return; }
    if (!catId) { toast('未找到「知识库」分类，且自动创建失败', true); return; }
    if (catSel && catSel.value && catSel.value !== '__root__') catId = catSel.value;

    var okN = 0, failN = 0, t0 = Date.now();
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      logImport('（' + (i + 1) + '/' + files.length + '）导入 ' + f.name + ' …');
      try {
        var base = f.name.replace(/\.[^.]+$/, '') || f.name;
        var prod = await api('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: base,
            modelCode: 'KB-' + Date.now().toString(36).toUpperCase() + '-' + (i + 1),
            categoryId: catId,
            intro: '批量导入：' + f.name + '（' + fmtSize(f.size) + '）',
            internalNote: '网页端批量导入 ｜ ' + new Date().toLocaleString() + ' ｜ 源文件 ' + f.name,
            status: 'published',
            tags: ['知识库', '批量导入']
          })
        });
        var pid = prod && (prod.id || (prod.product && prod.product.id));
        if (!pid) throw new Error('创建资料失败');
        await pb().upload('/api/products/' + encodeURIComponent(pid) + '/documents', f);
        if (coverChk && coverChk.checked && /\.(png|jpe?g|webp|gif)$/i.test(f.name)) {
          try { await pb().upload('/api/products/' + encodeURIComponent(pid) + '/cover', f); } catch (e2) { /* 封面失败不阻断 */ }
        }
        okN++;
        logImport('✓ ' + f.name);
      } catch (e) {
        failN++;
        logImport('✗ ' + f.name + '：' + ((e && e.message) || e), true);
      }
    }
    var secs = Math.round((Date.now() - t0) / 1000);
    logImport('完成：成功 ' + okN + '，失败 ' + failN + '，用时 ' + secs + ' 秒');
    toast('导入完成：成功 ' + okN + (failN ? '，失败 ' + failN : ''), failN > 0);
    if (okN) { try { await reloadAll(); } catch (e) { /* ignore */ } }
  }

    if (refs.importBtn) {
      refs.importBtn.addEventListener('click', function () { openImportModal(); });
    }
    /* 键盘：/ 聚焦搜索；Esc 清空勾选（抽屉打开时由抽屉自己处理） */
    if (pageKeyHandler) document.removeEventListener('keydown', pageKeyHandler);
    pageKeyHandler = function (ev) {
      var tag = String((ev.target && ev.target.tagName) || '').toLowerCase();
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (ev.target && ev.target.isContentEditable);
      if (ev.key === '/' && !typing && !drawer) {
        ev.preventDefault();
        if (refs.search) refs.search.focus();
        return;
      }
      if (ev.key === 'Escape' && !drawer && S.selected && S.selected.size) {
        clearSelection();
      }
    };
    document.addEventListener('keydown', pageKeyHandler);
  }

  /* -------------------------------------------------------------- 入口 */

  window.PB_PAGES.kb = {
    render: async function (el) {
      closeDrawer();
      closeSuggestions();
      if (pageKeyHandler) { document.removeEventListener('keydown', pageKeyHandler); pageKeyHandler = null; }
      if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = 0; }
      /* 外壳路由：kb?share=<共享id>[&from=<来源空间>] 进入「知识库共享只读视图」 */
      var routeSearch = '';
      try {
        var pbShell = pb();
        routeSearch = String((pbShell.state && pbShell.state.route && pbShell.state.route.search) || '').trim();
      } catch (e) { routeSearch = ''; }
      var shareId = '';
      try {
        var sm = /(?:^|[?&])share=([^&]+)/.exec(routeSearch ? '?' + routeSearch : '');
        if (sm) shareId = decodeURIComponent(sm[1]);
      } catch (e) { shareId = ''; }
      var backSpace = 'shared';
      if (shareId) {
        try {
          var bs = /(?:^|[?&])from=([^&]+)/.exec('?' + routeSearch);
          var fromKey = bs ? decodeURIComponent(bs[1]) : '';
          if (['orgspace', 'workspace', 'myfiles', 'orgfiles'].indexOf(fromKey) >= 0) backSpace = fromKey;
        } catch (e) { backSpace = 'shared'; }
      }
      S = {
        q: '', type: 'all', src: 'all', sort: 'updated', page: 1, pageSize: EPS.pageSize,
        items: [], total: 0, summary: null, types: [], loading: false, seq: 0, selected: new Set(),
        shareId: shareId, backSpace: backSpace, share: null,
      };
      root = el;
      try { el.dataset.page = 'kb'; } catch (e) { /* ignore */ }
      el.innerHTML = shellHtml();
      refs = {
        sub: el.querySelector('#pbkSub'),
        shareBanner: el.querySelector('#pbkShareBanner'),
        stats: el.querySelector('#pbkStats'),
        chips: el.querySelector('#pbkChips'),
        search: el.querySelector('#pbkSearch'),
        searchBox: el.querySelector('#pbkSearchBox'),
        clear: el.querySelector('#pbkClear'),
        sort: el.querySelector('#pbkSort'),
        src: el.querySelector('#pbkSrc'),
        list: el.querySelector('#pbkList'),
        pager: el.querySelector('#pbkPager'),
        refresh: el.querySelector('#pbkRefresh'),
        importBtn: el.querySelector('#pbkImport'),
        suggest: el.querySelector('#pbkSuggest'),
        shareAll: el.querySelector('#pbkShareAll'),
        backShared: el.querySelector('#pbkBackShared'),
        shareDetail: el.querySelector('#pbkShareDetail'),
        batch: el.querySelector('#pbkBatch'),
        selCount: el.querySelector('#pbkSelCount'),
        batchCat: el.querySelector('#pbkBatchCat'),
        batchGo: el.querySelector('#pbkBatchGo'),
        batchShare: el.querySelector('#pbkBatchShare'),
        batchClear: el.querySelector('#pbkBatchClear'),
        checkAll: el.querySelector('#pbkCheckAll'),
      };
      bind();
      try {
        var summary = await loadSummary();
        if (!summary || !summary.root || !summary.total) {
          if (isShared()) {
            refs.list.innerHTML = '<div class="pbk-empty"><div class="ico">📚</div>' +
              '<b>该共享下还没有知识资料</b>共享范围内暂无知识资料；当前为只读浏览，可返回共享区查看其它共享。</div>';
            if (refs.pager) refs.pager.style.display = 'none';
            return;
          }
          refs.list.innerHTML = '<div class="pbk-empty"><div class="ico">📚</div>' +
            '<b>知识库还没有资料</b>当前产品库里没有「知识库」分类子树。可在产品管理中把记录归入「知识库」分类，或核对分类表。<br>' +
            '<button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="pbkGoProducts" style="margin-top:12px">前往产品管理</button></div>';
          var go = el.querySelector('#pbkGoProducts');
          if (go) go.addEventListener('click', function () { pb().navigate && pb().navigate('products'); });
          if (refs.pager) refs.pager.style.display = 'none';
          return;
        }
        await loadList();
      } catch (e) {
        var msg = (e && e.message) || '加载失败';
        if (isShared()) {
          if (refs.shareBanner) refs.shareBanner.innerHTML = '共享资料加载失败：' + esc(msg);
          if (refs.sub) refs.sub.textContent = '共享资料加载失败';
          toast(msg, true);
        }
        if (refs.list) {
          refs.list.innerHTML = '<div class="pbk-empty"><div class="ico">⚠️</div><b>' +
            (isShared() ? '共享资料加载失败' : '知识库加载失败') + '</b>' + esc(msg) + '</div>';
        }
        if (refs.pager) refs.pager.style.display = 'none';
      }
    },
  };
})();
