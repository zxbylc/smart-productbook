/* ============================================================================
 * 整理分类（全屏弹窗）
 * 背景：分类管理独立页已并入「产品管理」，本文件提供从产品管理左栏进入的整理视图。
 * 入口：products.js 左栏底部「整理分类」按钮 -> window.PB_CAT_MANAGER.open({ onChanged })
 * 约定：分类数据结构与后端 /api/categories（扁平数组）一致；产品计数由 /api/products 汇总。
 *      删除分类时后端会把产品与子分类转移到上级分类，文案与此保持一致。
 * ========================================================================== */
'use strict';

(function () {
  var CAT_API = '/api/categories';
  var PROD_API = '/api/products?pageSize=0';
  var MAX_DEPTH = 5;

  var FOLDER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.2 3.9A2 2 0 0 0 7.5 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ICON_PLUS = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  var ICON_OK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  var ICON_NO = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  var ICON_SEARCH = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>';

  var state = {
    el: null,
    data: null,
    search: '',
    editing: null,
    openCats: new Set(),
    selected: new Set(),
    busy: false,
    onChanged: null,
    onViewUncat: null,
    openedOnce: false,
  };

  /* ------------------------------------------------------------- 基础助手 */
  function PB() { return window.PB || {}; }

  function esc(value) {
    var pb = PB();
    if (typeof pb.esc === 'function') return pb.esc(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function toast(msg, isErr) {
    var pb = PB();
    if (typeof pb.toast === 'function') return pb.toast(msg, isErr);
    if (window.console) console.log('[cat-manager]', msg);
  }

  function api(path, opts) {
    var pb = PB();
    if (typeof pb.api === 'function') return pb.api(path, opts);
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

  /* ---------------------------------------------------------- 数据组装 */
  function buildData(rawCategories, rawProducts) {
    var list = Array.isArray(rawCategories) ? rawCategories.slice() : [];
    var products = Array.isArray(rawProducts) ? rawProducts : [];
    var known = {};
    list.forEach(function (c) { if (c && c.id) known[c.id] = true; });

    var children = {};
    var byId = {};
    function bucket(parentId) {
      var key = parentId == null ? '' : String(parentId);
      if (!children[key]) children[key] = [];
      return children[key];
    }
    list.forEach(function (c) { if (c && c.id) bucket(c.parentId).push(c); });

    var direct = {};
    var categorized = 0;
    products.forEach(function (p) {
      if (p && p.categoryId && known[p.categoryId]) {
        direct[p.categoryId] = (direct[p.categoryId] || 0) + 1;
        categorized += 1;
      }
    });
    var counts = {};
    var seen = {};
    var maxDepth = 0;
    function walk(node, depth) {
      if (!node || !node.id || seen[node.id]) return 0;
      seen[node.id] = true;
      node._depth = depth;
      if (depth > maxDepth) maxDepth = depth;
      byId[node.id] = node;
      var total = direct[node.id] || 0;
      (children[String(node.id)] || []).forEach(function (kid) { total += walk(kid, depth + 1); });
      counts[node.id] = total;
      node._count = total;
      return total;
    }

    var roots = bucket(null).slice();
    // 兜底：父级已删除/缺失的分类也作为顶级展示
    list.forEach(function (c) {
      if (!c || !c.id || c.parentId == null) return;
      if (!known[c.parentId] && !seen[c.id]) roots.push(c);
    });
    roots.forEach(function (node) { walk(node, 1); });
    list.forEach(function (c) { if (c && c.id && !seen[c.id]) walk(c, 1); });

    return {
      list: list,
      children: children,
      byId: byId,
      counts: counts,
      direct: direct,
      roots: roots,
      products: products,
      stats: {
        top: roots.length,
        total: list.length,
        categorized: categorized,
        uncategorized: Math.max(0, products.length - categorized),
        maxDepth: maxDepth,
      },
    };
  }

  function depthOf(id) {
    var node = state.data && state.data.byId[id];
    return node && node._depth ? node._depth : 1;
  }

  /* ------------------------------------------------------------- 渲染 */
  function shellHtml() {
    return '' +
      '<div class="pb-catmgr" role="dialog" aria-modal="true" aria-label="整理分类">' +
      '  <div class="pb-catmgr-head">' +
      '    <div>' +
      '      <div class="pb-catmgr-title">整理分类</div>' +
      '      <div class="pb-catmgr-sub">五级分类树 · 同级不重名 · 改名不影响产品 ID</div>' +
      '    </div>' +
      '    <button type="button" class="pb-catmgr-close" data-cm="close" aria-label="关闭">' + ICON_CLOSE + '</button>' +
      '  </div>' +
      '  <div class="pb-catmgr-tools">' +
      '    <div class="pb-catmgr-search">' + ICON_SEARCH +
      '      <input type="text" id="pbCmSearch" placeholder="搜索分类名称..." autocomplete="off" />' +
      '    </div>' +
      '    <span class="pb-catmgr-tip">同级名称不能重复；删除分类不会删除产品</span>' +
      '    <button type="button" class="pb-btn pb-btn-secondary" data-cm="new-root">' + ICON_PLUS + '新建顶级分类</button>' +
      '  </div>' +
      '  <div class="pb-cm-batch" id="pbCmBatch" hidden>' +
      '    <span>已选 <b id="pbCmSelCount">0</b> 个分类</span>' +
      '    <button type="button" class="pb-btn pb-btn-primary pb-btn-sm" data-cm="move-selected">移动到…</button>' +
      '    <button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-cm="clear-sel">取消选择</button>' +
      '    <span class="pb-cm-batch-hint">会连同其子分类一起移动</span>' +
      '  </div>' +
      '  <div class="pb-catmgr-body">' +
      '    <div class="pb-catmgr-table">' +
      '      <div class="pb-catmgr-thead">' +
      '        <span class="ck"><input type="checkbox" id="pbCmCheckAll" aria-label="全选" /></span>' +
      '        <span class="tw"></span><span class="nm">分类名称</span><span class="num">产品数</span><span class="acts">操作</span>' +
      '      </div>' +
      '      <div class="pb-catmgr-rows" id="pbCmRows"></div>' +
      '    </div>' +
      '    <aside class="pb-catmgr-side" id="pbCmSide"></aside>' +
      '  </div>' +
      '  <div class="pb-catmgr-foot">' +
      '    <span class="pb-catmgr-hint">' + ICON_OK + '修改即时保存，关闭后产品列表自动刷新</span>' +
      '    <span class="pb-catmgr-foot-actions">' +
      '      <button type="button" class="pb-btn pb-btn-ghost" data-cm="close">关闭</button>' +
      '      <button type="button" class="pb-btn pb-btn-primary" data-cm="close">完成</button>' +
      '    </span>' +
      '  </div>' +
      '</div>';
  }

  function sideHtml() {
    var s = state.data ? state.data.stats : { top: 0, total: 0, categorized: 0, uncategorized: 0, maxDepth: 0 };
    return '' +
      '<div class="pb-card pb-cm-side-card">' +
      '  <h4>分类概览</h4>' +
      '  <div class="pb-cm-stats">' +
      '    <span>顶级分类</span><b>' + s.top + '</b>' +
      '    <span>分类总数</span><b>' + s.total + '</b>' +
      '    <span>已归类产品</span><b>' + s.categorized + '</b>' +
      '    <span>最大层级</span><b>' + s.maxDepth + ' / ' + MAX_DEPTH + '</b>' +
      '  </div>' +
      '</div>' +
      '<div class="pb-card pb-cm-side-card">' +
      '  <h4>说明</h4>' +
      '  <div class="pb-cm-note">' +
      '    分类用于产品书目录与产品筛选，最多 <b>' + MAX_DEPTH + ' 级</b>，同级不能重名。<br><br>' +
      '    删除分类<b>不会删除产品</b>：产品与子分类会转移到上级分类，顶级分类的产品转移到「未分类」。<br><br>' +
      '    重命名只改显示名，产品 ID 与分享链接不变。' +
      '  </div>' +
      '</div>' +
      '<div class="pb-card pb-cm-side-card">' +
      '  <h4>未归类产品</h4>' +
      '  <div class="pb-cm-uncat">' +
      '    <b>' + s.uncategorized + '</b>' +
      '    <button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-cm="view-uncat">查看未分类</button>' +
      '  </div>' +
      '  <div class="pb-cm-note" style="margin-top:8px">删除分类后，产品会先落到这里，可随时重新归类。</div>' +
      '</div>';
  }

  function rowHtml(node, depth) {
    var open = state.openCats.has(node.id);
    var hasKids = (state.data.children[String(node.id)] || []).length > 0;
    var pad = 14 + (depth - 1) * 18;
    var count = (state.data.counts[node.id] || 0);
    var direct = (state.data.direct[node.id] || 0);
    var selected = state.selected.has(node.id);
    return '' +
      '<div class="pb-cm-row' + (selected ? ' is-selected' : '') + '" data-cm-id="' + esc(node.id) + '" style="padding-left:' + pad + 'px">' +
      '<label class="pb-cm-check"><input type="checkbox" data-cm-check="' + esc(node.id) + '"' + (selected ? ' checked' : '') + ' aria-label="选择分类" /></label>' +
      (hasKids
        ? '<button type="button" class="pb-cm-twist" data-cm-twist="' + esc(node.id) + '" aria-label="展开/收起">' + (open ? '▾' : '▸') + '</button>'
        : '<span class="pb-cm-twist is-empty"></span>') +
      '<span class="pb-cm-ico">' + FOLDER + '</span>' +
      '<span class="pb-cm-nm" title="' + esc(node.name) + '">' + esc(node.name) + '</span>' +
      '<span class="pb-cm-num">' + count + ' 个产品</span>' +
      '<span class="pb-cm-acts">' +
      ((depth < MAX_DEPTH)
        ? '<button type="button" class="pb-cm-btn" data-cm-act="add" data-cm-on="' + esc(node.id) + '">新建子分类</button>'
        : '') +
      ((hasKids || direct > 0)
        ? '<button type="button" class="pb-cm-btn" data-cm-act="flatten" data-cm-on="' + esc(node.id) + '" title="子分类与直属产品上提到上一级，分类本身保留为空">打散</button>'
        : '') +
      '<button type="button" class="pb-cm-btn" data-cm-act="rename" data-cm-on="' + esc(node.id) + '">重命名</button>' +
      '<button type="button" class="pb-cm-btn danger" data-cm-act="del" data-cm-on="' + esc(node.id) + '">删除</button>' +
      '</span>' +
      '</div>';
  }

  function editRowHtml(depth) {
    var pad = 14 + (depth - 1) * 18;
    return '' +
      '<div class="pb-cm-row is-editing" style="padding-left:' + pad + 'px">' +
      '<span class="pb-cm-twist is-empty"></span>' +
      '<span class="pb-cm-ico">' + FOLDER + '</span>' +
      '<input type="text" class="pb-input pb-cm-edit-input" id="pbCmEditInput" placeholder="输入分类名称" maxlength="40" ' +
      'value="' + esc(state.editing && state.editing.name ? state.editing.name : '') + '" autocomplete="off" />' +
      '<span class="pb-cm-edit-acts">' +
      '<button type="button" class="pb-cm-mini ok" data-cm-act="commit" title="保存">' + ICON_OK + '</button>' +
      '<button type="button" class="pb-cm-mini" data-cm-act="cancel" title="取消">' + ICON_NO + '</button>' +
      '</span>' +
      '</div>';
  }

  function filterState() {
    var q = String(state.search || '').trim().toLowerCase();
    if (!q) return null;
    var keep = new Set();
    var open = new Set();
    function walk(node) {
      var self = String(node.name || '').toLowerCase().indexOf(q) >= 0;
      var childHit = false;
      (state.data.children[String(node.id)] || []).forEach(function (kid) {
        if (walk(kid)) childHit = true;
      });
      if (self || childHit) {
        keep.add(node.id);
        if (childHit) open.add(node.id);
        return true;
      }
      return false;
    }
    state.data.roots.forEach(walk);
    return { keep: keep, open: open };
  }

  function rowsHtml() {
    if (!state.data) return '<div class="pb-cm-empty">加载中…</div>';
    var filter = filterState();
    var html = '';
    var editing = state.editing;

    function renderEdit(underId, depth) {
      if (!editing || editing.mode !== 'new') return '';
      if (String(editing.parentId || '') !== String(underId || '')) return '';
      return editRowHtml(depth);
    }

    // 顶级新建
    html += renderEdit('', 1);

    function walk(nodes, depth) {
      nodes.forEach(function (node) {
        if (filter && !filter.keep.has(node.id)) return;
        var isEditingRename = editing && editing.mode === 'rename' && editing.id === node.id;
        if (isEditingRename) {
          html += editRowHtml(depth);
        } else {
          html += rowHtml(node, depth);
        }
        var open = filter ? filter.open.has(node.id) : state.openCats.has(node.id);
        html += renderEdit(node.id, depth + 1);
        if (open) walk(state.data.children[String(node.id)] || [], depth + 1);
      });
    }
    walk(state.data.roots, 1);

    if (!html.trim()) {
      html = '<div class="pb-cm-empty">' + (state.search ? '没有匹配的分类' : '尚无分类，先新建一个顶级分类') + '</div>';
    }
    return html;
  }

  function ensureDefaultOpen() {
    if (!state.data) return;
    if (!state.openedOnce) {
      state.openedOnce = true;
      state.data.list.forEach(function (c) {
        if ((state.data.children[String(c.id)] || []).length) state.openCats.add(c.id);
      });
    }
  }

  function renderRows() {
    if (!state.el) return;
    var box = state.el.querySelector('#pbCmRows');
    if (!box) return;
    box.innerHTML = rowsHtml();
    syncBatchBar();
    var input = box.querySelector('#pbCmEditInput');
    if (input) {
      setTimeout(function () {
        if (!document.body.contains(input)) return;
        input.focus();
        input.select();
      }, 20);
    }
  }

  function renderSide() {
    if (!state.el) return;
    var box = state.el.querySelector('#pbCmSide');
    if (box) box.innerHTML = sideHtml();
  }

  function renderAll() {
    ensureDefaultOpen();
    renderRows();
    renderSide();
  }

  /* ------------------------------------------------------------- 数据 */
  async function reload(keepEditing) {
    var res = await Promise.all([api(CAT_API), api(PROD_API)]);
    state.data = buildData(res[0], res[1]);
    state.selected.forEach(function (id) { if (!state.data.byId[id]) state.selected.delete(id); });
    if (!keepEditing) state.editing = null;
    renderAll();
  }

  function fail(e) {
    toast((e && e.message) || '操作失败', true);
  }

  async function commitEdit() {
    if (!state.editing || state.busy) return;
    var input = state.el && state.el.querySelector('#pbCmEditInput');
    var name = String((input && input.value) || '').trim();
    if (!name) { toast('分类名称不能为空', true); if (input) input.focus(); return; }
    var editing = state.editing;
    state.busy = true;
    try {
      if (editing.mode === 'new') {
        await api(CAT_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: name, parentId: editing.parentId || null }),
        });
        if (editing.parentId) state.openCats.add(editing.parentId);
        toast('已新建分类「' + name + '」');
      } else {
        await api(CAT_API + '/' + encodeURIComponent(editing.id), {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: name }),
        });
        toast('分类已重命名为「' + name + '」');
      }
      state.editing = null;
      await reload();
      notify();
    } catch (e) {
      fail(e);
    } finally {
      state.busy = false;
    }
  }

  async function removeCategory(id) {
    if (!state.data || state.busy) return;
    var node = state.data.byId[id];
    if (!node) return;
    var hasKids = (state.data.children[String(id)] || []).length > 0;
    var parent = node.parentId ? state.data.byId[node.parentId] : null;
    var target = parent ? '「' + parent.name + '」' : '「未分类」';
    var count = state.data.counts[id] || 0;
    var lines = [];
    if (count) lines.push('该分类（含子分类）下的 <b>' + count + '</b> 个产品会转移到' + target + '。');
    else lines.push('该分类下没有产品。');
    if (hasKids) lines.push('子分类会一并提升到' + target + '。');
    lines.push('产品本身不会被删除。');
    var ok = true;
    if (window.PB_UI && window.PB_UI.confirm) {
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
    state.busy = true;
    try {
      await api(CAT_API + '/' + encodeURIComponent(id), { method: 'DELETE' });
      toast('分类已删除');
      if (state.editing && (state.editing.id === id || state.editing.parentId === id)) state.editing = null;
      await reload();
      notify();
    } catch (e) {
      fail(e);
    } finally {
      state.busy = false;
    }
  }

  function notify() {
    if (typeof state.onChanged === 'function') {
      try { state.onChanged(); } catch (e) { /* ignore */ }
    }
  }

  /* ------------------------------------------- 批量选择 / 批量移动 / 打散 */

  function descendantsOf(id) {
    var out = new Set([id]);
    var stack = [id];
    while (stack.length) {
      var cur = stack.pop();
      (state.data.children[String(cur)] || []).forEach(function (k) {
        if (!out.has(k.id)) { out.add(k.id); stack.push(k.id); }
      });
    }
    return out;
  }

  function selectedBlocked() {
    var blocked = new Set();
    state.selected.forEach(function (id) {
      descendantsOf(id).forEach(function (x) { blocked.add(x); });
    });
    return blocked;
  }

  function syncBatchBar() {
    if (!state.el) return;
    var bar = state.el.querySelector('#pbCmBatch');
    var n = state.selected.size;
    if (bar) bar.hidden = n === 0;
    var c = state.el.querySelector('#pbCmSelCount');
    if (c) c.textContent = String(n);
    var all = state.el.querySelector('#pbCmCheckAll');
    if (all) {
      var boxes = state.el.querySelectorAll('[data-cm-check]');
      var on = 0;
      Array.prototype.forEach.call(boxes, function (b) { if (b.checked) on += 1; });
      all.checked = boxes.length > 0 && on === boxes.length;
      all.indeterminate = on > 0 && on < boxes.length;
    }
  }

  function clearSelection() {
    state.selected.clear();
    if (state.el) {
      Array.prototype.forEach.call(state.el.querySelectorAll('[data-cm-check]'), function (b) {
        b.checked = false;
        var row = b.closest('.pb-cm-row');
        if (row) row.classList.remove('is-selected');
      });
    }
    syncBatchBar();
  }

  function moveOptionsHtml() {
    var blocked = selectedBlocked();
    var html = '<option value="">（顶级分类）</option>';
    function walk(nodes, depth) {
      (nodes || []).forEach(function (n) {
        var dis = blocked.has(n.id) ? ' disabled' : '';
        html += '<option value="' + esc(n.id) + '"' + dis + '>' +
          new Array(depth + 1).join('　') + (depth ? '└ ' : '') + esc(n.name) + '</option>';
        walk(state.data.children[String(n.id)] || [], depth + 1);
      });
    }
    walk(state.data.roots, 0);
    return html;
  }

  function openMoveDialog() {
    if (!state.selected.size || state.busy) return;
    var n = state.selected.size;
    state.moveOpen = true;
    var mask = document.createElement('div');
    mask.className = 'pb-confirm-mask';
    mask.innerHTML =
      '<div class="pb-confirm-card pb-cm-move-card" role="dialog" aria-modal="true">' +
      '  <div class="pb-confirm-title">移动 ' + n + ' 个分类</div>' +
      '  <div class="pb-confirm-body">' +
      '    <div class="pb-confirm-label">目标上级分类</div>' +
      '    <select class="pb-cm-move-select" id="pbCmMoveTarget">' + moveOptionsHtml() + '</select>' +
      '    <div class="pb-confirm-hint">自身与子分类不可选；移动会带走整棵子树，产品随之归属。</div>' +
      '    <div class="pb-cm-move-err" id="pbCmMoveErr" hidden></div>' +
      '  </div>' +
      '  <div class="pb-confirm-foot">' +
      '    <button type="button" class="pb-btn pb-btn-ghost" data-mv="no">取消</button>' +
      '    <button type="button" class="pb-btn pb-btn-primary" data-mv="yes">移动</button>' +
      '  </div>' +
      '</div>';
    document.body.appendChild(mask);
    var sel = mask.querySelector('#pbCmMoveTarget');
    var errBox = mask.querySelector('#pbCmMoveErr');
    var yesBtn = mask.querySelector('[data-mv="yes"]');

    function close() {
      state.moveOpen = false;
      document.removeEventListener('keydown', onDialogKey, true);
      mask.remove();
    }
    function onDialogKey(e) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }
    document.addEventListener('keydown', onDialogKey, true);

    async function submit() {
      if (state.busy) return;
      var parentId = (sel && sel.value) || null;
      state.busy = true;
      if (yesBtn) { yesBtn.disabled = true; yesBtn.textContent = '移动中…'; }
      try {
        var r = await api(CAT_API + '/batch-move', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ids: Array.from(state.selected), parentId: parentId }),
        });
        close();
        toast('已移动 ' + ((r && r.moved) || n) + ' 个分类');
        state.selected.clear();
        await reload();
        notify();
      } catch (e) {
        if (errBox) { errBox.hidden = false; errBox.textContent = (e && e.message) || '移动失败'; }
        if (yesBtn) { yesBtn.disabled = false; yesBtn.textContent = '移动'; }
      } finally {
        state.busy = false;
      }
    }

    mask.addEventListener('click', function (e) {
      if (e.target === mask) { close(); return; }
      var btn = e.target.closest ? e.target.closest('[data-mv]') : null;
      if (!btn) return;
      if (btn.getAttribute('data-mv') === 'no') close();
      else submit();
    });
    if (sel) sel.focus();
  }

  async function flattenCategory(id) {
    if (!state.data || state.busy) return;
    var node = state.data.byId[id];
    if (!node) return;
    var kids = (state.data.children[String(id)] || []).length;
    var direct = state.data.direct[id] || 0;
    if (!kids && !direct) { toast('该分类没有子分类或直属产品，无需打散'); return; }
    var parent = node.parentId ? state.data.byId[node.parentId] : null;
    var target = parent ? '「' + parent.name + '」' : '顶级';
    var html = '<div class="pb-cm-confirm-text">' +
      '将 <b>' + kids + '</b> 个子分类、<b>' + direct + '</b> 个直属产品上提到' + target + '。<br>' +
      '分类「' + esc(node.name) + '」保留为空分类，可再删除或继续使用；子分类与产品 ID 均不变。</div>';
    var ok = (window.PB_UI && window.PB_UI.confirm)
      ? await window.PB_UI.confirm({ title: '打散分类「' + node.name + '」？', html: html, okText: '打散' })
      : window.confirm('打散分类「' + node.name + '」？');
    if (!ok) return;
    state.busy = true;
    try {
      var r = await api(CAT_API + '/' + encodeURIComponent(id) + '/flatten', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      toast('已打散：上提 ' + ((r && r.movedCategories) || 0) + ' 个子分类、' + ((r && r.movedProducts) || 0) + ' 个产品');
      await reload();
      notify();
    } catch (e) {
      fail(e);
    } finally {
      state.busy = false;
    }
  }

  function onChangeSelection(e) {
    var t = e.target;
    if (!t || !state.el) return;
    if (t.id === 'pbCmCheckAll') {
      var on = !!t.checked;
      Array.prototype.forEach.call(state.el.querySelectorAll('[data-cm-check]'), function (b) {
        b.checked = on;
        var id = b.getAttribute('data-cm-check');
        if (on) state.selected.add(id); else state.selected.delete(id);
        var row = b.closest('.pb-cm-row');
        if (row) row.classList.toggle('is-selected', on);
      });
      syncBatchBar();
      return;
    }
    var cb = t.closest ? t.closest('[data-cm-check]') : null;
    if (!cb) return;
    var cid = cb.getAttribute('data-cm-check');
    if (cb.checked) state.selected.add(cid); else state.selected.delete(cid);
    var row2 = cb.closest('.pb-cm-row');
    if (row2) row2.classList.toggle('is-selected', cb.checked);
    syncBatchBar();
  }

  /* ------------------------------------------------------------- 事件 */
  function onMaskClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t === state.el) { close(); return; }

    var twist = t.closest('[data-cm-twist]');
    if (twist) {
      var tid = twist.getAttribute('data-cm-twist');
      if (state.openCats.has(tid)) state.openCats.delete(tid); else state.openCats.add(tid);
      renderRows();
      return;
    }

    var act = t.closest('[data-cm-act]');
    if (act) {
      var kind = act.getAttribute('data-cm-act');
      if (kind === 'cancel') { state.editing = null; renderRows(); return; }
      if (kind === 'commit') { commitEdit(); return; }
      var id = act.getAttribute('data-cm-on');
      if (kind === 'add') {
        if (id) state.openCats.add(id);
        state.editing = { mode: 'new', parentId: id || null, name: '' };
        renderRows();
      } else if (kind === 'rename') {
        var node = state.data.byId[id];
        state.editing = { mode: 'rename', id: id, name: node ? node.name : '' };
        renderRows();
      } else if (kind === 'del') {
        removeCategory(id);
      } else if (kind === 'flatten') {
        flattenCategory(id);
      }
      return;
    }

    var cmd = t.closest('[data-cm]');
    if (!cmd) return;
    var c = cmd.getAttribute('data-cm');
    if (c === 'close') close();
    else if (c === 'move-selected') openMoveDialog();
    else if (c === 'clear-sel') clearSelection();
    else if (c === 'new-root') {
      state.editing = { mode: 'new', parentId: null, name: '' };
      state.search = '';
      var s = state.el && state.el.querySelector('#pbCmSearch');
      if (s) s.value = '';
      renderRows();
    } else if (c === 'view-uncat') {
      var viewUncat = state.onViewUncat;
      close();
      if (typeof viewUncat === 'function') viewUncat();
      else {
        var pb = PB();
        if (pb.navigate) pb.navigate('products');
      }
    }
  }

  function onKeyDown(e) {
    if (!state.el) return;
    if (state.moveOpen) return; // 移动弹窗自己处理 Esc
    if (e.key === 'Escape') {
      if (state.editing) { state.editing = null; renderRows(); return; }
      close();
      return;
    }
    var input = e.target;
    if (input && input.id === 'pbCmEditInput') {
      if (e.key === 'Enter') { e.preventDefault(); commitEdit(); }
    }
  }

  function onSearchInput(e) {
    if (!e.target || e.target.id !== 'pbCmSearch') return;
    state.search = String(e.target.value || '');
    renderRows();
  }

  /* ------------------------------------------------------------- 生命周期 */
  function open(opts) {
    if (state.el) return; // 已打开
    state.onChanged = (opts && opts.onChanged) || null;
    state.onViewUncat = (opts && opts.onViewUncat) || null;
    state.search = '';
    state.editing = null;
    state.busy = false;
    var mask = document.createElement('div');
    mask.className = 'pb-catmgr-mask';
    mask.innerHTML = shellHtml();
    document.body.appendChild(mask);
    state.el = mask;
    mask.addEventListener('click', onMaskClick);
    mask.addEventListener('change', onChangeSelection);
    mask.addEventListener('keydown', onKeyDown);
    mask.addEventListener('input', onSearchInput);
    document.addEventListener('keydown', onKeyDown, true);
    reload().catch(function (e) {
      var box = mask.querySelector('#pbCmRows');
      if (box) box.innerHTML = '<div class="pb-cm-empty">加载失败：' + esc(e && e.message) + '</div>';
    });
  }

  function close() {
    if (!state.el) return;
    document.removeEventListener('keydown', onKeyDown, true);
    state.el.remove();
    state.el = null;
    state.editing = null;
    state.data = null;
    state.openedOnce = false;
    state.selected.clear();
    state.openCats = new Set();
    notify();
    state.onViewUncat = null;
  }

  window.PB_CAT_MANAGER = { open: open, close: close };
})();
