'use strict';

const BASE = location.pathname.startsWith('/webadmin') ? '/webadmin' : '';
const $ = (id) => document.getElementById(id);
const state = { user: '', role: '', products: [], categories: [], current: null, wb: null, caseList: null, route: { key: 'products', search: '' } };

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(msg, isErr) {
  const el = $('toast');
  el.textContent = msg;
  el.style.background = isErr ? 'rgba(160, 30, 30, .95)' : 'rgba(16, 24, 40, .94)';
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2400);
}

/* 游客模式：只读浏览（由游客登录产生，服务端同样强制只读） */
/* 离线三维导出进度条（网页端在浏览器内打包，按步骤推进） */
let _pbOfflineProgressEl = null;
function offlineProgressShow(note) {
  if (!_pbOfflineProgressEl) {
    const box = document.createElement('div');
    box.id = 'pbOfflineProgress';
    box.style.cssText = 'position:fixed;left:50%;bottom:88px;transform:translateX(-50%);z-index:9999;width:420px;max-width:calc(100vw - 40px);background:rgba(19,32,53,.94);color:#eaf2ff;border-radius:12px;padding:12px 16px;box-shadow:0 8px 30px rgba(0,0,0,.28);font-size:12.5px';
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><span id="pbOfflineNote" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span><b id="pbOfflinePct" style="flex:0 0 auto;font-size:13px">0%</b></div>'
      + '<div style="margin-top:9px;height:8px;border-radius:999px;background:rgba(255,255,255,.16);overflow:hidden"><div id="pbOfflineBar" style="height:100%;width:0%;background:linear-gradient(90deg,#4d9dff,#7cc4ff);border-radius:999px;transition:width .25s ease"></div></div>';
    document.body.appendChild(box);
    _pbOfflineProgressEl = box;
  }
  offlineProgressSet(0, note);
  _pbOfflineProgressEl.style.display = 'block';
}
function offlineProgressSet(pct, note) {
  if (!_pbOfflineProgressEl) return;
  const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const bar = document.getElementById('pbOfflineBar');
  const pctEl = document.getElementById('pbOfflinePct');
  const noteEl = document.getElementById('pbOfflineNote');
  if (bar) bar.style.width = p + '%';
  if (pctEl) pctEl.textContent = p + '%';
  if (noteEl && note) noteEl.textContent = note;
}
function offlineProgressDone(note) {
  offlineProgressSet(100, note || '打包完成，正在下载…');
  setTimeout(() => { if (_pbOfflineProgressEl) _pbOfflineProgressEl.style.display = 'none'; }, 900);
}
function offlineProgressHide() {
  if (_pbOfflineProgressEl) _pbOfflineProgressEl.style.display = 'none';
}

function enableGuestMode() {
  if (window.__PB_GUEST_MODE__) return;
  window.__PB_GUEST_MODE__ = true;
  state.role = 'guest';
  state.user = '游客';
  const style = document.createElement('style');
  style.textContent = [
    '#pbGuestBar{position:sticky;top:0;z-index:60;display:flex;align-items:center;gap:10px;padding:8px 14px;background:#fff7e6;border-bottom:1px solid #ffe0a3;color:#8a5b00;font-size:13px;line-height:1.5}',
    '#pbGuestBar b{color:#7a4a00;flex:none}',
    'body.pb-guest-mode .pb-nav-item[data-page="export"],body.pb-guest-mode .pb-nav-item[data-page="settings"],body.pb-guest-mode .pb-nav-item[data-page="cloud"]{display:none!important}',
    'body.pb-guest-mode #sideUserRole{background:#fff1d6;color:#8a5b00}',
    'body.pb-guest-mode [data-act="import-step"],body.pb-guest-mode [data-act="new-product"],body.pb-guest-mode [data-act="export-book"],body.pb-guest-mode [data-act="price-import"],body.pb-guest-mode [data-act="new-category"],body.pb-guest-mode [data-act="edit"],body.pb-guest-mode [data-act="share"],body.pb-guest-mode [data-act="retry-all"],body.pb-guest-mode [data-act="retry"],body.pb-guest-mode [data-shell-action="settings"]{display:none!important}',
  ].join('\n');
  document.head.appendChild(style);
  document.body.classList.add('pb-guest-mode');
  const bar = document.createElement('div');
  bar.id = 'pbGuestBar';
  bar.innerHTML = '<b>游客模式</b><span>只读浏览：可查看产品资料，不能新增 / 编辑 / 导入 / 导出 / 下载。如需维护请联系管理员。</span>';
  document.body.insertBefore(bar, document.body.firstChild);
  ['sideUserName', 'topUserName'].forEach((id) => { const el = document.getElementById(id); if (el) el.textContent = '游客'; });
}
async function api(path, opts = {}) {
  const res = await fetch(BASE + path, { credentials: 'same-origin', ...opts });
  if (res.status === 401) { showLogin(); throw new Error('请先登录'); }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text || '返回内容异常' }; }
  if (!res.ok) {
    const err = new Error((data && data.error) || `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data && data.code;
    err.path = path;
    throw err;
  }
  return data;
}
async function upload(path, file) {
  const fd = new FormData();
  fd.append('file', file);
  return api(path, { method: 'POST', body: fd });
}

function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtTime(ts) {
  const n = Number(ts) || 0; if (!n) return '';
  const d = new Date(n); const p = (x) => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function setUploadProgress(box, { pct, note, state }) {
  if (!box) return;
  box.classList.remove('hidden', 'ok', 'err', 'indeterminate');
  if (state) box.classList.add(state);
  const name = box.querySelector('.up-name');
  const pctEl = box.querySelector('.up-pct');
  const bar = box.querySelector('.up-track i');
  const noteEl = box.querySelector('.up-note');
  if (pct === null || pct === undefined) {
    box.classList.add('indeterminate');
    if (pctEl) pctEl.textContent = '上传中';
  } else {
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    if (pctEl) pctEl.textContent = v + '%';
    if (bar) bar.style.width = v + '%';
  }
  if (noteEl && note) noteEl.textContent = note;
  if (name && !name.textContent) name.textContent = '文件';
}

function uploadWithProgress(path, file, box) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', BASE + path, true);
    xhr.withCredentials = true;
    xhr.timeout = 10 * 60 * 1000;
    const nameEl = box && box.querySelector('.up-name');
    if (nameEl) nameEl.textContent = file.name;
    setUploadProgress(box, { pct: 0, note: '准备上传 · ' + fmtBytes(file.size) });
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) { setUploadProgress(box, { pct: null, note: '已上传 ' + fmtBytes(e.loaded) }); return; }
      const pct = e.total ? (e.loaded / e.total) * 100 : 0;
      setUploadProgress(box, {
        pct,
        note: fmtBytes(e.loaded) + ' / ' + fmtBytes(e.total) + (pct >= 100 ? ' · 上传完成，正在保存…' : ' · 正在上传…'),
      });
    };
    xhr.upload.onload = () => setUploadProgress(box, { pct: 100, note: '上传完成，正在保存…' });
    xhr.onload = () => {
      let data = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = null; }
      if (xhr.status >= 200 && xhr.status < 300) {
        setUploadProgress(box, { pct: 100, note: '上传完成', state: 'ok' });
        setTimeout(() => box && box.classList.add('hidden'), 900);
        resolve(data);
        return;
      }
      if (xhr.status === 401) showLogin();
      const msg = (data && data.error) || (xhr.status === 423 ? '云端已锁定，上传被拒绝' : '上传失败（' + xhr.status + '）');
      setUploadProgress(box, { pct: 100, note: msg, state: 'err' });
      reject(new Error(msg));
    };
    xhr.onerror = () => {
      setUploadProgress(box, { pct: 100, note: '网络中断，上传失败', state: 'err' });
      reject(new Error('网络中断，上传失败'));
    };
    xhr.ontimeout = () => {
      setUploadProgress(box, { pct: 100, note: '上传超时，请重试', state: 'err' });
      reject(new Error('上传超时，请重试'));
    };
    xhr.send(fd);
  });
}

function showLogin() {
  $('app').classList.add('hidden');
  $('login').classList.remove('hidden');
}
function showApp() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
}

function categoryChildren(parentId) {
  return state.categories.filter((c) => (c.parentId || null) === parentId);
}
function productCountInCategory(id) {
  if (!id) return state.products.length;
  const ids = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of state.categories) {
      if (c.parentId && ids.has(c.parentId) && !ids.has(c.id)) { ids.add(c.id); changed = true; }
    }
  }
  return state.products.filter((p) => ids.has(p.categoryId)).length;
}

function statusInfo(status) {
  return {
    published: { text: '已发布', cls: 'pub' },
    draft: { text: '草稿', cls: 'draft' },
    review: { text: '待审核', cls: '' },
    archived: { text: '已归档', cls: '' },
  }[status] || { text: '草稿', cls: 'draft' };
}
function policyInfo(policy) {
  return { direct: '直接下载', password: '密码下载', forbidden: '禁止下载' }[policy] || '禁止下载';
}

async function copyText(text) {
  const t = String(text == null ? '' : text);
  try {
    await navigator.clipboard.writeText(t);
    toast('已复制');
    return true;
  } catch { /* fallthrough: 无剪贴板权限时用兼容方案，避免 window.prompt 阻塞自动化/受限环境 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) { toast('已复制'); return true; }
  } catch { /* ignore */ }
  toast('复制失败，请手动复制', true);
  return false;
}

function publicBookBase() {
  return '/productbook-mobile/index.html';
}


function resetFeatureView() { /* 新外壳下旧页面状态已移除，保留兼容空实现 */ }

async function ensureCatalog(force) {
  if (force || !state.products.length || !state.categories.length) {
    const [p, c] = await Promise.all([api('/api/products?pageSize=0'), api('/api/categories')]);
    state.products = p;
    state.categories = c;
  }
  return { products: state.products, categories: state.categories };
}

function navLabel(key) {
  return {
    products: '产品管理', kb: '知识库', projects: '非标项目', company: '公司资料', permissions: '权限中心',
    workspace: '个人工作区', myfiles: '我的文件', orgspace: '组织空间', orgfiles: '组织文件', orgshare: '组织共享', shared: '公共共享区', export: '导出与预览', cloud: '本地产品书', settings: '系统设置', changelog: '更新日志',
  }[key] || key;
}

function pageHead(opts) {
  const o = opts || {};
  const sub = o.sub ? '<div class="pb-page-sub">' + esc(o.sub) + '</div>' : '';
  return '<div class="pb-page-head"><div><div class="pb-page-title">' + esc(o.title || '') + '</div>' + sub + '</div>'
    + '<div class="pb-page-head-actions" style="display:flex;gap:10px;align-items:center">' + (o.actions || '') + '</div></div>';
}

function openPbModal(opts) {
  const o = opts || {};
  const modal = $('pbModal');
  if (!modal) return;
  $('pbModalTitle').textContent = o.title || '提示';
  $('pbModalBody').innerHTML = o.body || '';
  const box = $('pbModalBox');
  if (box) box.classList.toggle('pb-modal-wide', !!o.wide);
  const foot = $('pbModalFoot');
  foot.innerHTML = '';
  (o.footer || []).forEach((b) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = b.cls || 'pb-btn pb-btn-ghost';
    el.textContent = b.text;
    el.addEventListener('click', () => { try { b.onClick && b.onClick(); } catch (e) { console.error(e); } });
    foot.appendChild(el);
  });
  modal.classList.remove('hidden');
}
function closePbModal() {
  const m = $('pbModal');
  if (m) m.classList.add('hidden');
}

async function navigatePage(key, query) {
  let forcedSpace = '';
  if (key === 'workspace') { key = 'myfiles'; forcedSpace = 'workspace'; }
  if (key === 'orgspace' || key === 'orgfiles' || key === 'orgshare') {
    const hasOrg = !!window.PB_PERM?.currentOrg;
    const fromSpaceBtn = key === 'orgspace';
    forcedSpace = 'orgspace';
    if (!hasOrg) key = 'orgspace';
    else if (fromSpaceBtn) key = 'products';
  }
  if (key === 'myfiles') forcedSpace = 'workspace';
  const valid = ['products', 'kb', 'projects', 'company', 'permissions', 'workspace', 'myfiles', 'orgspace', 'orgfiles', 'orgshare', 'shared', 'export', 'cloud', 'settings', 'changelog'];
  if (!valid.includes(key)) key = 'products';
  let search = '';
  if (typeof query === 'string') search = query;
  else if (query && typeof query.search === 'string') search = query.search;
  const SPACE_PAGES = ['workspace', 'orgspace', 'shared'];
  const SUB_PAGES = ['products', 'kb', 'projects', 'company', 'permissions', 'export', 'cloud', 'settings', 'changelog', 'myfiles', 'orgfiles', 'orgshare'];
  const libraryPages = ['products', 'kb', 'projects', 'company', 'export', 'cloud'];
  const guest = state.role === 'guest';
  /* 共享只读视图：产品共享挂在 products 页、知识库共享挂在 kb 页，顶层导航高亮保持「公共共享区」 */
  const sharedView = (key === 'products' || key === 'kb') && /(?:^|[?&])share=/.test(search);
  if (!sharedView && !guest && libraryPages.includes(key)) {
    key = window.PB_PERM?.library?.visible ? key : 'orgspace';
    forcedSpace = 'orgspace';
  }
  state.route = { key, search };
  let space = forcedSpace || state.space || 'workspace';
  if (SPACE_PAGES.includes(key)) space = key;
  else if (SUB_PAGES.includes(key) && space === 'shared') space = 'workspace';
  if (sharedView) {
    let fromKey = '';
    try { const fromM = /(?:^|[?&])from=([^&]+)/.exec('?' + search); fromKey = fromM ? decodeURIComponent(fromM[1]) : ''; } catch { fromKey = ''; }
    space = fromKey === 'orgspace' ? 'orgspace' : 'shared';
  }
  state.space = space;
  paintPermBanner();
  document.querySelectorAll('#spaceNav [data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === space));
  /* 权限中心属于系统功能，不占用“个人工作区/组织空间”的顶层高亮 */
  if (key === 'permissions') document.querySelectorAll('#spaceNav [data-page]').forEach((b) => b.classList.remove('active'));
  const subMenu = document.getElementById('spaceSubMenu');
  if (subMenu) {
    const showSub = space === 'workspace' || space === 'orgspace';
    subMenu.style.display = showSub ? '' : 'none';
    subMenu.querySelectorAll('[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === key));
    subMenu.querySelectorAll('[data-page]').forEach((b) => {
      if (libraryPages.includes(b.dataset.page)) b.hidden = !guest && space !== 'orgspace';
    });
    const myFilesBtn = subMenu.querySelector('[data-page="myfiles"]');
    if (myFilesBtn) myFilesBtn.style.display = space === 'workspace' ? '' : 'none';
    const orgFilesBtn = subMenu.querySelector('[data-page="orgfiles"]');
    if (orgFilesBtn) orgFilesBtn.style.display = space === 'orgspace' ? '' : 'none';
    const orgShareBtn = subMenu.querySelector('[data-page="orgshare"]');
    if (orgShareBtn) orgShareBtn.style.display = space === 'orgspace' ? '' : 'none';
  }
  const body = $('pageBody');
  if (!body) return;
  body.dataset.page = key;
  const mod = window.PB_PAGES && window.PB_PAGES[key];
  if (!mod || typeof mod.render !== 'function') {
    body.innerHTML = pageHead({ title: navLabel(key), sub: '网页端该页面正在建设中', actions: '' })
      + '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">🚧</div><div>页面建设中，请稍后刷新</div></div></div>';
    return;
  }
  body.innerHTML = '<div class="pb-empty" style="padding:80px 0"><div>加载中…</div></div>';
  try {
    await mod.render(body);
  } catch (e) {
    console.error('[page]', key, e);
    body.innerHTML = pageHead({ title: navLabel(key), sub: '加载失败', actions: '' })
      + '<div class="pb-card pb-card-pad"><div class="pb-empty"><div class="ico">⚠️</div><div>' + esc(e.message || '页面加载失败') + '</div></div></div>';
  }
  const sc = $('pageScroll');
  if (sc) sc.scrollTop = 0;
}

function showBrowser() {
  const wb = $('workbench');
  if (wb) wb.classList.add('hidden');
  const app = $('app');
  if (app) app.classList.remove('hidden');
  PB.navigate('products');
}

function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen();
  } catch { /* ignore */ }
}

async function shellLogout() { window.open('/productbook-mobile/', '_blank', 'noopener'); }

function openViewer3DFor(productId, title) {
  const prev = state.current;
  state.current = { id: productId, name: title || '', modelCode: '' };
  try { open3DViewer(); } finally { state.current = prev; }
}

const SHARE_LEVEL_LABEL = { view: '仅浏览', model: '可下载模型', download: '可下载全部文件', transfer: '可转存' };
/* 产品类共享（含全部产品/分类/项目）：查看资料 = 进入「产品管理」共享只读视图。
 * 文件/文件夹/工作区类共享没有产品网格，仍走原来的清单弹窗。 */
const PRODUCT_SHARE_SCOPES = ['product', 'category', 'project', 'productsAll'];
/* 知识库类共享（单条资料/知识库分类/全部知识库）：查看资料 = 进入「知识库」共享只读视图。 */
const KB_SHARE_SCOPES = ['kb', 'kbCategory', 'kbAll'];
function openShareView(id, scopeType, fromSpace) {
  if (!id) return undefined;
  const t = String(scopeType || '');
  const from = String(fromSpace || 'shared');
  const tail = from && from !== 'shared' ? '&from=' + encodeURIComponent(from) : '';
  if (PRODUCT_SHARE_SCOPES.indexOf(t) >= 0) return navigatePage('products', 'share=' + encodeURIComponent(id) + tail);
  if (KB_SHARE_SCOPES.indexOf(t) >= 0) return navigatePage('kb', 'share=' + encodeURIComponent(id) + tail);
  return openSharedDetailModal(id);
}
/* 公共共享区的「来源切换」条：多个公共共享时，在共享只读视图横幅内提供切换（产品 ↔ 知识库 ↔ …）。 */
function shareTabLabel(it) {
  const t = String((it && it.scopeType) || '');
  const name = (it && (it.scopeName || it.title)) || '';
  if (t === 'productsAll') return '全部产品';
  if (t === 'product') return '产品 · ' + name;
  if (t === 'category') return '产品分类 · ' + name;
  if (t === 'project') return '非标项目 · ' + name;
  if (t === 'kbAll') return '全部知识库';
  if (t === 'kbCategory') return '知识库分类 · ' + name;
  if (t === 'kb') return '知识库 · ' + name;
  if (t === 'file' || t === 'folder' || t === 'filesAll' || t === 'workspace') return '文件 · ' + (name || '共享资料');
  return name || '共享资料';
}
async function attachShareSwitcher(box, shareId, target) {
  if (!box || target !== 'public') return;
  try {
    const items = await api('/api/shared/items?space=public&type=all');
    const list = (items || []).filter((it) => it && (it.status || 'approved') === 'approved' && !it.expired);
    if (list.length < 2) return;
    const rank = (it) => {
      const t = String((it && it.scopeType) || '');
      if (t === 'productsAll') return 0;
      if (['product', 'category', 'project'].indexOf(t) >= 0) return 1;
      if (t === 'kbAll') return 2;
      if (['kbCategory', 'kb'].indexOf(t) >= 0) return 3;
      return 4;
    };
    list.sort((a, b) => rank(a) - rank(b) || (b.createdAt || 0) - (a.createdAt || 0));
    const old = box.querySelector('.pb-share-switch');
    if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.className = 'pb-share-switch';
    wrap.innerHTML = '<span class="pb-share-switch-label">公共共享区</span>' + list.map((it) =>
      '<button type="button" class="pb-share-switch-chip' + (it.id === shareId ? ' is-active' : '') + '" data-sws="' + esc(it.id) + '" data-swst="' + esc(it.scopeType || '') + '">' + esc(shareTabLabel(it)) + '</button>'
    ).join('');
    box.appendChild(wrap);
    wrap.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest('[data-sws]') : null;
      if (!b) return;
      const sid = b.getAttribute('data-sws');
      if (!sid || sid === shareId) return;
      openShareView(sid, b.getAttribute('data-swst'), 'shared');
    });
  } catch { /* 切换条失败不影响共享浏览 */ }
}
async function openSharedDetailModal(id) {
  try {
    const d = await api('/api/shared/items/' + encodeURIComponent(id));
    const it = d.item || {};
    const isKb = KB_SHARE_SCOPES.indexOf(String(it.scopeType || '')) >= 0;
    const files = d.files || [];
    const products = d.products || [];
    const productsTotal = Number(d.productsTotal != null ? d.productsTotal : products.length);
    const productsTruncated = !!d.productsTruncated;
    const folders = d.folders || [];
    const project = d.project || null;
    const expired = !!it.expired || it.effectiveStatus === 'expired';
    const level = it.permissionLevel || d.permissionLevel || 'download';
    const canDownload = !!d.canDownload;
    const canDownloadModel = !!d.canDownloadModel;
    const canTransfer = !!d.canTransfer;
    const canEditLevel = !!d.canEditLevel;
    const fileHtml = files.length
      ? '<div class="shared-detail-sub">文件（' + (d.fileCount != null ? d.fileCount : files.length) + '）</div><div class="shared-file-list">' + files.map((f) =>
          (f.downloadable
            ? '<a class="shared-file" href="/api/shared/items/' + encodeURIComponent(id) + '/file/' + encodeURIComponent(f.id) + '">' +
              esc(f.name) + ' <span>' + fmtBytes(f.size) + '</span></a>'
            : '<span class="shared-file is-locked" title="共享等级不允许下载">' + esc(f.name) + ' <span>' + fmtBytes(f.size) + ' · 仅浏览</span></span>')).join('') + '</div>'
        + (d.filesTruncated ? '<div class="pb-text-3" style="font-size:12px;margin-top:6px">文件较多，仅展示前 500 个。</div>' : '')
      : '';
    const folderHtml = folders.length
      ? '<div class="shared-detail-sub">分类（' + (d.folderCount || folders.length) + '）</div><div class="shared-folder-list">' + folders.slice(0, 40).map((f) =>
          '<span class="shared-folder-chip">📁 ' + esc(f.path || f.name) + ' <i>' + (f.fileCount || 0) + '</i></span>').join('') + '</div>'
        + (folders.length > 40 ? '<div class="pb-text-3" style="font-size:12px;margin-top:6px">仅展示前 40 个分类。</div>' : '')
      : '';
    const projectHtml = project
      ? '<div class="shared-detail-sub">项目信息</div><div class="shared-project-box">'
        + '<div><b>' + esc(project.name || '') + '</b>' + (project.industry ? ' <span class="pb-text-3">' + esc(project.industry) + '</span>' : '') + '</div>'
        + '<div class="pb-text-2" style="font-size:12.5px;margin-top:4px;line-height:1.6">' + esc(project.summary || project.solution || '暂无简介') + '</div>'
        + '</div>'
      : '';
    const prodHtml = productsTotal
      ? '<div class="shared-detail-sub">' + (isKb ? '知识资料' : '产品资料') + '（' + productsTotal + '）</div>' + products.map((p) => {
          const docs = (p.documents || []).map((doc) => (canDownload
            ? '<a class="shared-file" href="/api/shared/items/' + encodeURIComponent(id) + '/assets/' + encodeURIComponent(doc.assetId || '') + '">' + esc(doc.name || doc.originalName || '文件') + (doc.size ? ' <span>' + fmtBytes(doc.size) + '</span>' : '') + '</a>'
            : '<span class="shared-file is-locked">' + esc(doc.name || doc.originalName || '文件') + ' · 仅浏览</span>')).join('');
          return '<div class="shared-product" data-shared-prod="' + esc(p.id || '') + '" style="cursor:pointer" title="点击打开只读产品界面"><div class="shared-product-info"><b>' + esc(p.name || '') + '</b>' +
            (p.modelCode ? '<span>' + esc(p.modelCode) + '</span>' : '') + '</div>' +
            '<div class="shared-product-files">' + (docs || '<span class="pb-text-3">' + (isKb ? '资料附件请在知识库中查看' : '暂无资料文件') + '</span>') + '</div></div>';
        }).join('') + (productsTruncated
          ? '<div class="pb-text-3" style="font-size:12px;margin-top:8px">共 ' + productsTotal + (isKb ? ' 份知识资料' : ' 个产品') + '，仅展示前 ' + products.length + ' 个；请点击「' + (isKb ? '在知识库中查看' : '在产品管理中查看') + '」浏览全部内容。</div>'
          : '')
      : '';
    const owner = it.ownerType === 'org' ? '组织 · ' + it.ownerName : '个人 · ' + it.ownerName;
    const target = it.target === 'org' ? '组织空间' : '公共共享区';
    const statusText = expired ? '已过期' : (it.status === 'approved' ? '已共享' : it.status === 'pending' ? '待确认' : '已拒绝');
    const expiryText = it.expiresAt ? '　到期：' + fmtTime(it.expiresAt) : '';
    const body = '<div class="shared-detail">' +
      '<div class="shared-detail-meta"><span class="pb-tag pb-tag-blue">' + esc(owner) + '</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc(target) + '</span>' +
      '<span class="pb-tag ' + (expired ? 'pb-tag-gray' : 'pb-tag-green') + '">' + esc(statusText) + '</span>' +
      '<span class="pb-tag pb-tag-gray">' + esc((level === 'transfer' && (it.scopeType === 'productsAll' || isKb)) ? '可下载全部文件' : (SHARE_LEVEL_LABEL[level] || '可下载全部文件')) + '</span>' +
      (it.scopePath ? '<span class="pb-text-3" style="font-size:12px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(it.scopePath) + '">' + esc(it.scopePath) + '</span>' : '') +
      '</div>' +
      (canEditLevel ? ('<div class="shared-detail-sub" style="margin-top:12px">共享等级（发布人可调整）</div>'
        + '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
        + '<select id="sdLevelSel" class="pb-input" style="max-width:220px;height:34px">'
        + (isKb ? ['view', 'download'] : ['view', 'model', 'download', 'transfer']).map((lv) => '<option value="' + lv + '"' + (level === lv ? ' selected' : '') + '>' + esc(SHARE_LEVEL_LABEL[lv] || lv) + '</option>').join('')
        + '</select><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="sdLevelSave">保存等级</button>'
        + '<span class="pb-text-3" style="font-size:12px">' + (isKb ? '仅浏览：只能查看知识资料；可下载全部文件：可下载资料附件与全部文件（知识库共享不提供「可下载模型」「可转存」）。' : '可下载模型：仅 STEP / IGS / GLB；可下载全部文件：模型 + 资料 + 海报 + 封面 + 完整项目；可转存：另可转存到工作区。') + '</span></div>') : '') +
      (it.note ? '<p class="shared-note">' + esc(it.note) + '</p>' : '') +
      (expired ? '<div class="pb-info-bar" style="margin-top:10px">该共享已过期，文件与详情不再对其他人开放。</div>' : '') +
      (it.scopeType === 'workspace' ? '<div class="pb-info-bar" style="margin-top:10px">整个工作区共享：动态包含该空间全部分类与文件（含后续新增），共 ' + (d.fileCount || 0) + ' 个文件。</div>' : '') +
      projectHtml + folderHtml + fileHtml + prodHtml +
      (!files.length && !productsTotal && !folders.length && !project ? '<div class="pb-empty"><div class="ico">📦</div><div>该共享下暂无内容</div></div>' : '') +
      ((files.length || canDownloadModel) && !canDownload ? '<div class="pb-text-3" style="font-size:12px;margin-top:10px">' + (canDownloadModel ? '当前共享等级为「可下载模型」：仅模型文件（STEP / IGS / GLB）可下载，资料等其他文件仅可浏览；如需下载全部文件请联系发布人调整等级。' : '当前共享等级为「仅浏览」，不能下载；如需下载请联系发布人调整等级。') + '</div>' : '') +
      (canTransfer && files.length > 50 ? '<div class="pb-text-3" style="font-size:12px;margin-top:10px">该共享文件较多（' + (d.fileCount != null ? d.fileCount : files.length) + ' 个），一键转存仅支持 ≤50 个文件，请直接下载。</div>' : '') +
      expiryText +
      '</div>';
    const footer = [{ text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: closePbModal }];
    if (PRODUCT_SHARE_SCOPES.indexOf(String(it.scopeType || '')) >= 0) {
      footer.push({
        text: '在产品管理中查看', cls: 'pb-btn pb-btn-primary',
        onClick: () => { closePbModal(); openShareView(id, it.scopeType); },
      });
    }
    if (KB_SHARE_SCOPES.indexOf(String(it.scopeType || '')) >= 0) {
      footer.push({
        text: '在知识库中查看', cls: 'pb-btn pb-btn-primary',
        onClick: () => { closePbModal(); openShareView(id, it.scopeType); },
      });
    }
    if (canTransfer && files.length && files.length <= 50) {
      footer.push({
        text: '转存到我的工作区', cls: 'pb-btn pb-btn-secondary', onClick: async () => {
          try {
            const r = await api('/api/shared/items/' + encodeURIComponent(id) + '/transfer', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
            });
            toast('已转存 ' + (r.count || 0) + ' 个文件到个人工作区', false);
            closePbModal();
          } catch (e) { toast((e && e.message) || '转存失败', true); }
        },
      });
    }
    openPbModal({ title: '共享资料 · ' + (it.title || it.scopeName || ''), body: body, wide: true, footer: footer });
    const sdSave = document.getElementById('sdLevelSave');
    if (sdSave) {
      sdSave.addEventListener('click', async () => {
        const sel = document.getElementById('sdLevelSel');
        const want = sel ? sel.value : '';
        if (!want) return;
        try {
          await api('/api/shared/items/' + encodeURIComponent(id) + '/level', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ permissionLevel: want }),
          });
          toast('共享等级已改为「' + (SHARE_LEVEL_LABEL[want] || want) + '」');
          openSharedDetailModal(id);
        } catch (e2) { toast((e2 && e2.message) || '保存失败', true); }
      });
    }
    const mb = document.getElementById('pbModalBody');
    if (mb) {
      Array.prototype.forEach.call(mb.querySelectorAll('[data-shared-prod]'), (el) => {
        el.addEventListener('click', (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest('a')) return;
          ev.preventDefault();
          const pid = el.getAttribute('data-shared-prod');
          if (!pid) return;
          closePbModal();
          if (isKb) { openShareView(id, it.scopeType); return; }
          if (window.PB && typeof window.PB.enterSharedWorkbench === 'function') {
            window.PB.enterSharedWorkbench(id, pid).catch((e2) => toast((e2 && e2.message) || '打开失败', true));
          }
        });
      });
    }
  } catch (e) {
    toast((e && e.message) || '读取共享资料失败', true);
  }
}
/* 「我的组织」页由网关提供：${BASE}/org；网关 root 模式下 BASE 为空 */
function orgPageUrl() {
  const p = (window.location && window.location.pathname) || '';
  const base = p.indexOf('/webadmin') === 0 ? '/webadmin' : '';
  return base + '/org';
}

const PB = {
  api, upload, uploadWithProgress, toast, esc, fmtBytes, copyText,
  state,
  auth: {},
  route: state.route,
  pageHead,
  openModal: openPbModal,
  closeModal: closePbModal,
  navigate: navigatePage,
  ensureCatalog,
  loadPermContext,
  statusInfo,
  policyInfo,
  bookProductPath,
  bookEmbedPath,
  openViewer3D: openViewer3DFor,
  assetUrl: (id) => assetUrl(id),
  logout: shellLogout,
  openBookProduct: (id) => window.open(bookProductPath(id), '_blank', 'noopener'),
  openOrgPage: () => window.open(orgPageUrl(), '_blank', 'noopener'),
  openOrgPageUrl: orgPageUrl,
  openSharedDetail: openSharedDetailModal,
  openShare: openShareView,
  attachShareSwitcher: attachShareSwitcher,
  openShareModal: (opts) => {
    if (window.PBShare && typeof window.PBShare.open === 'function') return window.PBShare.open(opts);
    toast('共享弹窗组件未加载，请刷新页面', true);
    return null;
  },
  enterWorkbench: async (id) => {
    const detail = await api('/api/products/' + encodeURIComponent(id));
    if (!detail.capabilities?.edit) return toast('没有该产品的编辑权限', true);
    await enterWorkbench(detail);
  },
  enterSharedWorkbench: async (shareId, productId) => {
    const d = await api('/api/shared/items/' + encodeURIComponent(shareId) + '/products/' + encodeURIComponent(productId));
    const detail = Object.assign({}, d, {
      __shareId: shareId,
      caseIds: [],
      posters: [],
      capabilities: { edit: false, delete: false, share: false, download: !!d.canDownload },
    });
    if (detail.model) detail.model = Object.assign({ version: '', engineName: '', engineVersion: '', isCurrent: true }, detail.model);
    await enterWorkbench(detail, { readOnly: true, shareId });
  },
};
window.PB = PB;

async function loadShellUser() {
  const name = state.user || 'admin';
  const initial = (name || 'A').slice(0, 1).toUpperCase();
  ['sideUserName', 'topUserName'].forEach((id) => { const el = $(id); if (el) el.textContent = name; });
  ['topAvatar'].forEach((id) => { const el = $(id); if (el) el.textContent = initial; });
  const role = $('sideUserRole');
  if (role) {
    const p = window.PB_PERM;
    if (state.role === 'guest') role.textContent = '游客';
    else if (p && p.isPlatformAdmin) role.textContent = '平台管理员';
    else if (p && p.currentOrg && p.currentOrg.role === 'org_owner') role.textContent = '组织所有者';
    else if (p && p.currentOrg && p.currentOrg.role === 'org_admin') role.textContent = '组织管理员';
    else if (p && p.currentOrg) role.textContent = '成员';
    else role.textContent = '个人';
  }
  try {
    const c = await api('/api/company');
    const comp = $('topCompany');
    if (comp && c && c.name) comp.textContent = c.name;
  } catch { /* ignore */ }
}

function initShell() {
  document.querySelectorAll('#sideMenu .pb-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => { PB.navigate(btn.dataset.page); });
  });
  document.querySelectorAll('[data-shell-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.shellAction;
      if (action === 'settings') PB.navigate('settings');
      else if (action === 'switch') shellLogout();
      else if (action === 'fullscreen') toggleFullscreen();
    });
  });
  const search = $('globalSearch');
  if (search) {
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const q = search.value.trim();
      if (state.route.key === 'products') window.dispatchEvent(new CustomEvent('pb:search', { detail: q }));
      else PB.navigate('products', { search: q });
    });
  }
  const modal = $('pbModal');
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closePbModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('pbModal').classList.contains('hidden')) closePbModal();
  });
}

function paintPermBanner() {
  const c = window.PB_PERM;
  const library = c?.library;
  const bar = $('permReadonlyBar');
  const text = $('permReadonlyText');
  const button = $('permApplyEdit');
  const guest = state.role === 'guest';
  document.body.classList.toggle('pb-perm-readonly', Boolean(c?.currentOrg && !library?.canEdit));
  const inOrg = state.space === 'orgspace';
  const show = !guest && (!c || !c.currentOrg || (inOrg && !library.canEdit));
  bar.hidden = !show;
  button.hidden = !show || !inOrg || !c?.apply?.available;
  if (!show) return;
  if (!c) text.textContent = '权限暂未加载，请刷新页面重试。';
  else if (!library.visible) text.textContent = library.reason + '。';
  else {
    const role = library.role === 'viewer' ? '你在该项目是观察员。' : '';
    const download = library.canDownload ? '可查看和下载。' : '可查看资料。';
    const pending = c.apply.pending ? '编辑权限申请待审批。' : '';
    text.textContent = '「' + library.projectName + '」当前为只读。' + role + download
      + '项目负责人：' + library.projectOwner + '。' + pending;
  }
}

async function loadPermContext() {
  if (state.role === 'guest') return null;
  const previousOrgId = window.PB_PERM?.currentOrg?.id;
  try { window.PB_PERM = await api('/api/perm/capabilities'); }
  catch { window.PB_PERM = null; }
  if (previousOrgId !== window.PB_PERM?.currentOrg?.id) {
    state.products = [];
    state.categories = [];
    state.caseList = null;
  }
  paintPermBanner();
  return window.PB_PERM;
}

function openEditApplication() {
  const context = window.PB_PERM;
  if (!context?.apply?.available) return;
  openPbModal({
    title: '申请编辑权限',
    body: '<label for="permApplyNote">申请说明（选填）</label><textarea class="pb-input" id="permApplyNote" maxlength="300" rows="4" style="width:100%"></textarea>',
    footer: [{ text: '取消', onClick: closePbModal }, {
      text: '提交申请', cls: 'pb-btn pb-btn-primary', onClick: async () => {
        const note = $('permApplyNote');
        if (!note || note.disabled) return;
        note.disabled = true;
        try {
          await api('/api/perm/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projectId: context.library.projectId, note: note.value }) });
          closePbModal();
          await loadPermContext();
          toast('申请已提交');
        } catch (error) { note.disabled = false; toast(error.message, true); }
      },
    }],
  });
}

async function boot() {
  initShell();
  wireWorkbench();
  $('permApplyEdit').addEventListener('click', openEditApplication);
  let refreshing = false;
  const refreshPermissions = async () => {
    if (!state.user || state.role === 'guest' || refreshing) return;
    refreshing = true;
    try {
      const previous = window.PB_PERM;
      const next = await loadPermContext();
      if (['products', 'orgfiles'].includes(state.route.key) && JSON.stringify(previous?.actions) !== JSON.stringify(next?.actions)) {
        await PB.navigate(state.route.key, state.route.search);
      }
    } finally { refreshing = false; }
  };
  window.addEventListener('focus', refreshPermissions);
  setInterval(() => {
    if (!document.hidden && window.PB_PERM?.apply?.pending) void refreshPermissions();
  }, 4000);
  try {
    const s = await api('/api/session');
    if (s && s.authenticated) {
      state.user = s.user || 'admin';
      state.role = s.role || 'user';
      PB.auth = { user: state.user, role: state.role };
      showApp();
      if (String(state.role || '').toLowerCase() === 'guest') enableGuestMode();
      const permissions = await loadPermContext();
      loadShellUser();
      await PB.navigate(state.role === 'guest' ? 'products' : permissions?.currentOrg ? 'orgspace' : 'workspace');
      return;
    }
  } catch { /* fallthrough */ }
  showLogin();
}

boot();


function assetUrl(id) { return BASE + '/api/files/' + encodeURIComponent(id); }

/* =====================================================================
 * 编辑产品工作台（与桌面管理端 ProductEditPage「产品编辑工作台」一致）
 * ===================================================================== */
const WB_STATUS = {
  draft: { text: '草稿', cls: 'pb-tag-blue' },
  review: { text: '审核中', cls: 'pb-tag-blue' },
  published: { text: '已发布', cls: 'pb-tag-green' },
  archived: { text: '已归档', cls: 'pb-tag-gray' },
};
const WB_POLICY = {
  forbidden: { title: '禁止下载', desc: '仅三维查看，不提供 STEP' },
  password: { title: '密码下载', desc: '客户输入密码后下载加密 STEP' },
  direct: { title: '直接下载', desc: '直接提供 STEP 原件下载' },
};
const WB_ICON = {
  file: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  image: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  alert: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
  upload: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/></svg>',
  home: '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>',
  box: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  folder: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.2 3.9A2 2 0 0 0 7.5 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/></svg>',
  dot: '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/></svg>',
  inbox: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h4l1.4 2.6h5.2L16 13h4"/><path d="M6.2 5h11.6l2.2 8v5.2A1.8 1.8 0 0 1 18.2 20H5.8A1.8 1.8 0 0 1 4 18.2V13z"/></svg>',
};
const WB_EMPTY_TAG = '<div class="pb-empty">';
const WB_TABS = ['params', 'documents', 'posters', 'cases', 'publish'];

function parseTagText(text) {
  return String(text || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
}
function wbFormFromDetail(d) {
  return {
    name: d.name || '',
    modelCode: d.modelCode || '',
    productNo: d.productNo || '',
    intro: d.intro || '',
    internalNote: d.internalNote || '',
    categoryId: d.categoryId || '',
    status: d.status || 'draft',
    tagsText: (d.tags || []).join('，'),
  };
}
function bookBaseOrigin() {

  return location.origin;
}
function bookEmbedPath(id) { return '/productbook-mobile/index.html?embed3d=' + encodeURIComponent(id); }
function bookProductPath(id) { return '/productbook-mobile/index.html?product=' + encodeURIComponent(id); }
function bookProductUrl(id) { return bookBaseOrigin() + bookProductPath(id); }
function bookEmbedUrl(id) { return bookBaseOrigin() + bookEmbedPath(id); }
function fmtYuan(minor) {
  if (minor === null || minor === undefined) return '';
  return '¥ ' + Number((Number(minor) / 100).toFixed(2)).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function parseYuanToMinor(text) {
  const t = String(text == null ? '' : text).trim().replace(/[,，\s]/g, '').replace(/^[¥￥$€]/, '');
  if (t === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  const [i, f = ''] = t.split('.');
  return Number(i) * 100 + Number((f + '00').slice(0, 2));
}

async function enterWorkbench(detail, opts) {
  resetFeatureView();
  state.mode = 'editor';
  state.current = detail;
  const readOnly = !!(opts && opts.readOnly);
  const shareId = (opts && opts.shareId) || detail.__shareId || '';
  const wb = {
    detail,
    readOnly,
    shareId,
    downloadScope: readOnly ? (detail.downloadScope || (detail.canDownload ? 'all' : (detail.canDownloadModel ? 'model' : 'none'))) : 'all',
    form: wbFormFromDetail(detail),
    tab: 'params',
    dirty: false,
    selectedCategoryId: detail.categoryId || null,
    openCats: new Set(state.categories.filter((c) => categoryChildren(c.id).length).map((c) => c.id)),
    catSearch: '',
    price: {
      type: (detail.price && detail.price.priceType) || 'inquiry',
      amount: detail.price && detail.price.amountMinor != null ? String(Number(detail.price.amountMinor) / 100) : '',
      amountMax: detail.price && detail.price.amountMaxMinor != null ? String(Number(detail.price.amountMaxMinor) / 100) : '',
      unit: (detail.price && detail.price.priceUnit) || '套',
      tax: !(detail.price && detail.price.taxInclusive === false),
    },
  };
  wb.projectFiles = null;
  wb.projectFilesLoading = true;
  wb.projectFilesError = '';
  wb.paramsEditing = false;
  state.wb = wb;
  void ensureCatalog().then(() => {
    if (state.wb !== wb) return;
    wb.openCats = new Set(state.categories.filter((c) => categoryChildren(c.id).length).map((c) => c.id));
    renderWbCategoryOptions();
    renderWbTree();
  }).catch(() => {});
  if (!state.caseList) { try { state.caseList = await api('/api/cases'); } catch { state.caseList = []; } }
  $('app').classList.add('hidden');
  $('workbench').classList.remove('hidden');
  renderWorkbench();
  applyWbReadOnly();
  void loadWbProjectFiles();
  /* 浏览器后退/鼠标侧键在编辑态会被下面的 popstate 守卫接管；先压入一条编辑态历史，
     避免直接弹出到 本地版 登录页。 */
  try { history.pushState({ pbEditor: true }, '', '#edit=' + encodeURIComponent(detail.id)); } catch { /* ignore */ }
  window.scrollTo(0, 0);
}

/* ---------- 共享资料：只读工作台（与编辑界面一致，仅无编辑权限） ---------- */
function wbAssetUrl(id) {
  const wb = state.wb;
  if (wb && wb.shareId) {
    return BASE + '/api/shared/items/' + encodeURIComponent(wb.shareId) + '/assets/' + encodeURIComponent(id);
  }
  return assetUrl(id);
}
let _wbReadOnlyCssInjected = false;
function ensureWbReadOnlyCss() {
  if (_wbReadOnlyCssInjected) return;
  _wbReadOnlyCssInjected = true;
  const st = document.createElement('style');
  st.id = 'wbReadOnlyCss';
  st.textContent = [
    '#workbench.wb-readonly .pb-client__side{display:none!important}',
    '#workbench.wb-readonly #wbReconvert,#workbench.wb-readonly #wbReplaceModelTop,#workbench.wb-readonly #wbDeleteProduct,#workbench.wb-readonly #wbLockCover,#workbench.wb-readonly #wbPublishBook,#workbench.wb-readonly #wbSave,#workbench.wb-readonly #wbSaveFoot,#workbench.wb-readonly #wbShare,#workbench.wb-readonly #wbModelLink,#workbench.wb-readonly #wbPreview,#workbench.wb-readonly #wbMoreBtn,#workbench.wb-readonly .pb-lock-pill,#workbench.wb-readonly .pb-insp-cover-actions,#workbench.wb-readonly #wbIntroEdit,#workbench.wb-readonly #wbParamsToggle,#workbench.wb-readonly #wbPublishBody,#workbench.wb-readonly #wbCasesBody,#workbench.wb-readonly #wbCasesAcc,#workbench.wb-readonly #wbPublishAcc,#workbench.wb-readonly #wbDocUpload,#workbench.wb-readonly #wbPosterUpload,#workbench.wb-readonly #wbAddParam,#workbench.wb-readonly #wbSaveParams,#workbench.wb-readonly #wbSaveCases,#workbench.wb-readonly #wbSaveInfo,#workbench.wb-readonly #wbReplaceModel,#workbench.wb-readonly [data-wbpolicy],#workbench.wb-readonly #wbDocsBody .pb-edit-check,#workbench.wb-readonly #wbDocsBody [data-wbdocdel],#workbench.wb-readonly #wbDocsBody [data-wbpddel],#workbench.wb-readonly #wbDocsBody .pb-edit-tab-head,#workbench.wb-readonly #wbDocsBody .upload-progress{display:none!important}',
    '#workbench.wb-readonly #wbFilesCard .pb-files-upload,#workbench.wb-readonly #wbFilesCard .pb-files-del,#workbench.wb-readonly #wbFilesCard [data-wbpfdel],#workbench.wb-readonly #wbFilesCard .pb-files-note:not(.is-ro){display:none!important}',
    '#workbench.wb-readonly input:disabled,#workbench.wb-readonly select:disabled{opacity:.92;color:inherit;-webkit-text-fill-color:currentColor}',
    '#workbench.wb-readonly #wbPriceSummary{pointer-events:none}',
    '#workbench.wb-readonly.wb-dl-none #wbOfflineSave{display:none!important}',
  ].join('\n');
  document.head.appendChild(st);
}
/* 只读工作台：拦截一切写操作（按钮已隐藏/输入框已禁用，这里做兜底） */
function wbReadOnlyBlock() {
  const wb = state.wb;
  if (wb && wb.readOnly) { toast('当前为只读查看，不能修改', true); return true; }
  return false;
}
function applyWbReadOnly() {
  const wb = state.wb;
  const box = $('workbench');
  if (!box) return;
  const ro = !!(wb && wb.readOnly);
  box.classList.toggle('wb-readonly', ro);
  box.classList.toggle('wb-dl-none', ro && !!(wb && wb.downloadScope === 'none'));
  document.body.classList.toggle('pb-wb-readonly', ro);
  const backBtn = $('wbBack');
  if (backBtn) {
    if (ro && backBtn.innerHTML.indexOf('返回产品库') >= 0) backBtn.innerHTML = backBtn.innerHTML.replace('返回产品库', '返回共享区');
    else if (!ro && backBtn.innerHTML.indexOf('返回共享区') >= 0) backBtn.innerHTML = backBtn.innerHTML.replace('返回共享区', '返回产品库');
  }
  if (!ro) {
    box.querySelectorAll('input, select, textarea').forEach((el) => { try { el.disabled = false; } catch (e) { /* ignore */ } });
    return;
  }
  ensureWbReadOnlyCss();
  const crumb = box.querySelector('.pb-edit-crumb');
  if (crumb) crumb.innerHTML = '产品书 / <b>查看产品（只读）</b>';
  box.querySelectorAll('input, select, textarea').forEach((el) => { try { el.disabled = true; } catch (e) { /* ignore */ } });
  box.querySelectorAll('[data-wbcat],[data-wbadd],[data-wbtoggle]').forEach((el) => { el.setAttribute('tabindex', '-1'); });
}

function restoreWbHistoryGuard() {
  if (!state.wb) return;
  try { history.pushState({ pbEditor: true }, '', '#edit=' + encodeURIComponent(state.wb.detail.id)); } catch { /* ignore */ }
}

/** 侧键/浏览器后退：先关弹层；否则等同「返回产品库」，有未保存修改时先确认。 */
function onWbHistoryBack() {
  if (!state.wb) return;
  // 有弹层时，后退优先关闭当前弹层，不退出编辑。
  const modal = $('wbModal');
  const priceModal = $('wbPriceModal');
  const preview = $('wbPreviewOverlay');
  const moreMenu = $('wbMoreMenu');
  const hasModal = modal && !modal.classList.contains('hidden');
  const hasPrice = priceModal && !priceModal.classList.contains('hidden');
  const hasPreview = preview && !preview.classList.contains('hidden');
  const hasMore = moreMenu && !moreMenu.classList.contains('hidden');
  if (hasModal || hasPrice || hasPreview || hasMore) {
    if (hasModal && _wbProjectUploading) {
      toast('完整项目正在上传，请等待完成', true);
      restoreWbHistoryGuard();
      return;
    }
    if (hasModal) closeWbModal();
    if (hasPrice) closeWbPriceModal();
    if (hasPreview) closeWbPreview();
    if (hasMore) {
      moreMenu.classList.add('hidden');
      const btn = $('wbMoreBtn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    restoreWbHistoryGuard();
    return;
  }
  if (state.wb.dirty && !confirm('当前有未保存的产品信息，确定返回产品库吗？')) {
    restoreWbHistoryGuard();
    return;
  }
  state.wb.dirty = false;
  exitWorkbench();
}

function exitWorkbench() {
  const wb = state.wb;
  if (wb && wb.dirty) {
    if (!confirm('当前有未保存的产品信息，确定返回产品库吗？')) return;
  }
  const fromShareId = wb && wb.shareId ? wb.shareId : '';
  state.wb = null;
  state.mode = 'browser';
  const box = $('workbench');
  if (box) box.classList.add('hidden');
  closeWbModal();
  closeWbPreview();
  const app = $('app');
  if (app) app.classList.remove('hidden');
  if (fromShareId) PB.navigate('products', 'share=' + encodeURIComponent(fromShareId) + '&from=shared');
  else showBrowser();
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ }
}

function renderWorkbench() {
  const wb = state.wb;
  if (!wb) return;
  renderWbBar();
  renderWbCategoryOptions();
  initPriceInputs();
  renderWbTree();
  renderStage();
  renderCover();
  renderPrice();
  renderWbIntro();
  renderWbFilesCard();
  renderWbTab();
  setWbDirty(wb.dirty);
}
function renderWbBar() {
  const wb = state.wb;
  const canDelete = wb.detail.capabilities?.delete === true;
  document.querySelectorAll('#wbDeleteProduct, [data-wbmore="delete"]').forEach((button) => {
    button.hidden = !canDelete;
    button.style.display = canDelete ? '' : 'none';
  });
  $('wbName').textContent = wb.form.name || '未命名产品';
  const st = WB_STATUS[wb.form.status] || WB_STATUS.draft;
  const badge = $('wbStatus');
  badge.className = 'pb-badge ' + st.cls;
  badge.textContent = st.text;
  const panelStatus = $('wbPanelStatus');
  if (panelStatus) {
    panelStatus.className = 'pb-insp-status is-' + (wb.form.status || 'draft');
    panelStatus.innerHTML = '<i></i>' + esc(st.text);
  }
  const pubSummary = $('wbPublishSummary');
  if (pubSummary) {
    pubSummary.innerHTML = '<i class="pb-insp-green-dot"></i>' + esc(st.text) + ' · ' + (wb.form.status === 'published' ? '客户可见' : '尚未发布');
  }
  $('wbSave').disabled = !wb.dirty;
  const saveFoot = $('wbSaveFoot');
  if (saveFoot) saveFoot.disabled = !wb.dirty;
  $('wbDirty').classList.toggle('hidden', !wb.dirty);
}
/* 分类路径（编辑页「分类」行可直接下拉选择，左侧分类树仍可管理/新建） */
function categoryPathOf(id) {
  const names = [];
  let cur = id ? state.categories.find((c) => c.id === id) : null;
  let guard = 0;
  while (cur && guard++ < 10) {
    names.unshift(cur.name);
    cur = cur.parentId ? state.categories.find((c) => c.id === cur.parentId) : null;
  }
  return names.join(' / ');
}
function renderWbCategoryOptions() {
  const el = $('wbCategoryPath');
  if (el && state.wb && state.wb.readOnly) {
    const path = state.wb.detail.categoryPath || state.wb.detail.categoryName || '';
    el.innerHTML = '<option value="">未分类</option>' + (path ? '<option value="__shared__">' + esc(path) + '</option>' : '');
    el.value = path ? '__shared__' : '';
    el.title = path || '未分类';
    el.classList.toggle('is-empty', !path);
  } else if (el) {
    const id = state.wb ? state.wb.form.categoryId : '';
    const rows = [];
    const walk = (parentId, depth, guard) => {
      if (guard > 8) return;
      categoryChildren(parentId).forEach((c) => {
        rows.push({ id: c.id, label: '\u3000'.repeat(depth) + c.name });
        walk(c.id, depth + 1, guard + 1);
      });
    };
    walk(null, 0, 0);
    const opts = ['<option value="">未分类</option>']
      .concat(rows.map((r) => '<option value="' + esc(r.id) + '">' + esc(r.label) + '</option>'));
    if (!(window.__PB_GUEST_MODE__ || state.role === 'guest')) {
      opts.push('<option value="__new__">＋ 新建顶级分类…</option>');
    }
    el.innerHTML = opts.join('');
    const found = rows.some((r) => r.id === id);
    el.value = found ? id : '';
    el.title = found ? categoryPathOf(id) : '选择产品分类';
    el.classList.toggle('is-empty', !found);
  }
  $('wbNameInput').value = state.wb ? state.wb.form.name : '';
  $('wbModelInput').value = state.wb ? state.wb.form.modelCode : '';
  const statusSelect = $('wbStatusSelect');
  if (statusSelect) statusSelect.value = state.wb ? state.wb.form.status : 'draft';
  const code = $('wbPanelCode');
  if (code) code.textContent = state.wb && state.wb.form.modelCode ? state.wb.form.modelCode : '未填写型号';
  const cat = $('wbPanelCat');
  if (cat) cat.textContent = state.wb
    ? (state.wb.readOnly
      ? (state.wb.detail.categoryPath || state.wb.detail.categoryName || '未分类')
      : ((state.categories.find((c) => c.id === state.wb.form.categoryId) || {}).name || '未分类'))
    : '未分类';
}
function initPriceInputs() {
  const wb = state.wb;
  if (!wb) return;
  const p = wb.price;
  $('wbPriceType').value = p.type;
  $('wbPriceAmount').value = p.amount;
  $('wbPriceAmountMax').value = p.amountMax;
  $('wbPriceUnit').value = p.unit;
  $('wbPriceTax').checked = !!p.tax;
}
function openWbPriceModal() {
  if (wbReadOnlyBlock()) return;
  if (!state.wb) return;
  initPriceInputs();
  const type = $('wbPriceType');
  if (type) state.wb.price.type = type.value;
  renderPrice();
  const modal = $('wbPriceModal');
  if (modal) modal.classList.remove('hidden');
}
function closeWbPriceModal() {
  const modal = $('wbPriceModal');
  if (modal) modal.classList.add('hidden');
}
function wbUncategorizedCount() {
  return (state.products || []).filter((p) => !p.categoryId).length;
}
function renderWbTree() {
  const wb = state.wb;
  const box = $('wbCategoryTree');
  if (!wb || !box) return;
  const q = String(wb.catSearch || '').trim().toLowerCase();
  const selected = wb.form.categoryId || '';
  const rows = [];
  const seen = new Set();
  const pad = (depth) => 8 + depth * 14;
  const iconOf = (depth) => (depth === 0 ? WB_ICON.box : depth === 1 ? WB_ICON.folder : WB_ICON.dot);

  const keep = {};
  const forceOpen = {};
  if (q) {
    const mark = (nodes) => {
      let any = false;
      (nodes || []).forEach((n) => {
        const self = String(n.name || '').toLowerCase().indexOf(q) >= 0;
        const childHit = mark(categoryChildren(n.id));
        if (self || childHit) {
          keep[n.id] = true;
          if (childHit) forceOpen[n.id] = true;
          any = true;
        }
      });
      return any;
    };
    mark(categoryChildren(null));
  }

  rows.push(`<button type="button" class="pb-cat-item pb-cat-sys ${selected ? '' : 'active'}" data-wbcat="">
    <span class="pb-cat-twist-space"></span>
    ${WB_ICON.inbox || WB_ICON.box}
    <span class="pb-cat-name">未分类</span>
    <span class="count">${wbUncategorizedCount()}</span>
  </button>`);

  const renderNodes = (nodes, depth) => {
    (nodes || []).forEach((n) => {
      if (!n || !n.id || seen.has(n.id)) return;
      if (q && !keep[n.id]) return;
      seen.add(n.id);
      const kids = categoryChildren(n.id);
      const open = q ? !!forceOpen[n.id] : wb.openCats.has(n.id);
      rows.push(`<button type="button" class="pb-cat-item ${selected === n.id ? 'active' : ''}" data-wbcat="${esc(n.id)}" style="padding-left:${pad(depth)}px">
        ${kids.length ? `<span class="pb-cat-twist" data-wbtoggle="${esc(n.id)}">${open ? '▾' : '▸'}</span>` : '<span class="pb-cat-twist-space"></span>'}
        ${iconOf(depth)}
        <span class="pb-cat-name">${esc(n.name)}</span>
        <span class="count">${productCountInCategory(n.id)}</span>
        ${depth < 4 ? `<span class="pb-cat-plus" data-wbadd="${esc(n.id)}" title="新建子分类">+</span>` : ''}
      </button>`);
      if (open) renderNodes(kids, depth + 1);
    });
  };
  renderNodes(categoryChildren(null), 0);

  if (q && !Object.keys(keep).length) {
    rows.push('<div class="pb-cat-empty">没有匹配的分类</div>');
  }
  box.innerHTML = rows.join('');
  // 打开编辑页/切换分类后，若当前分类滚出了可视区，滚动到最近位置（不打断点击）
  const activeRow = box.querySelector('.pb-cat-item.active');
  if (activeRow) {
    const br = activeRow.getBoundingClientRect();
    const cr = box.getBoundingClientRect();
    if (br.top < cr.top || br.bottom > cr.bottom) {
      try { activeRow.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }
}
/* 编辑页就地新建分类：建好后直接归到当前产品，省一次跳转 */
async function createWbCategory(parentId) {
  if (wbReadOnlyBlock()) return;
  if (!window.PB_UI || typeof window.PB_UI.prompt !== 'function') {
    toast('组件未加载，请刷新页面', true);
    return;
  }
  const parent = parentId ? state.categories.find((c) => c.id === parentId) : null;
  const name = await window.PB_UI.prompt({
    title: parent ? '在「' + parent.name + '」下新建子分类' : '新建顶级分类',
    label: '分类名称',
    placeholder: '例如：通用机加夹具',
    okText: '创建',
    maxLength: 40,
  });
  if (!name) return;
  try {
    const created = await api('/api/categories', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: name, parentId: parentId || null }),
    });
    state.categories = await api('/api/categories');
    if (state.wb) {
      if (parentId) state.wb.openCats.add(parentId);
      if (created && created.id) {
        state.wb.form.categoryId = created.id;
        state.wb.selectedCategoryId = created.id;
      }
    }
    renderWbCategoryOptions();
    renderWbTree();
    if (state.wb && created && created.id) markWbDirty();
    toast('已新建分类「' + name + '」');
  } catch (e) {
    toast((e && e.message) || '新建分类失败', true);
  }
}

/* 按需加载 model-viewer（编辑页实时三维预览用），全局只加载一次 */
let _modelViewerLoading = null;
function loadModelViewer() {
  if (window.customElements && window.customElements.get('model-viewer')) return Promise.resolve();
  if (_modelViewerLoading) return _modelViewerLoading;
  _modelViewerLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.type = 'module';
    s.src = BASE + '/vendor/model-viewer.min.js';
    s.onload = () => resolve();
    s.onerror = () => { _modelViewerLoading = null; reject(new Error('无法加载三维预览组件')); };
    document.head.appendChild(s);
  });
  return _modelViewerLoading;
}

const WB_EMBED_FIX_CSS = [
  '.pb-embed3d-head{display:none!important}',
  '.pb-embed3d{background:#ECEEF2!important}',
  '.pb-embed3d-stage .pb-viewer{border-radius:0!important}',
  '.pb-tree-overlay{width:240px!important;max-height:60%!important;padding:8px!important;font-size:12.5px!important;color:#1A2233!important}',
  '.pb-tree-overlay .pb-tree-head{gap:8px!important}',
  '.pb-tree-overlay .pb-tree-head .pb-btn{padding:0 10px!important;font-size:12px!important;height:26px!important}',
  '.pb-tree-collapse{padding:2px 7px!important;font-size:11px!important}',
  '.pb-tree-search{height:28px!important;color:#1A2233!important;background:#fff!important}',
  '.pb-tree-search::placeholder{color:#8A97AC!important}',
  '.pb-tree-row,.pb-tree-name{color:#1A2233!important}',
  '.pb-floating-toolbar{max-width:none!important;overflow:visible!important;gap:2px!important;padding:4px 8px!important;bottom:14px!important}',
  '.pb-floating-toolbar button{flex:none!important;padding:6px 10px!important}',
  '.pb-floating-toolbar .pb-tb-label{display:inline!important;white-space:nowrap!important;font-size:11px!important;line-height:1.1!important}',
  '.pb-floating-toolbar .unit{display:inline!important;padding:0 8px!important;font-size:12px!important}',
  '.pb-bbox-chip{top:114px!important;right:12px!important;font-size:11px!important;padding:3px 8px!important}',
  '.pb-stats-chip{display:block!important}',
  '.pb-viewer-fs-fab{right:14px!important;top:150px!important;padding:7px 12px!important;font-size:12px!important}',
  '.pb-explode-panel{right:12px!important;bottom:60px!important;padding:6px 12px!important;font-size:12px!important}',
  '.pb-measure-hint{max-width:none!important;flex-wrap:nowrap!important;font-size:12px!important}',
].join('\n');

function attachWbEmbedStyle(frame) {
  frame.addEventListener('load', () => {
    // 与桌面编辑工作台一致：内嵌页视口较窄，抵消手机版媒体查询；并修正深色主题下的装配树配色。
    try {
      const doc = frame.contentDocument;
      if (!doc) return;
      const st = doc.createElement('style');
      st.textContent = WB_EMBED_FIX_CSS;
      doc.head.appendChild(st);
    } catch (e) { /* 跨域时保持默认 */ }
  });
}

function renderStage() {
  const wb = state.wb;
  const stage = $('wbStage');
  if (!stage) return;
  const model = wb.detail.model;
  /* R16：超大/碎片化模型不加载在线预览（避免浏览器与服务器卡死）；显示原因，仍可下载。 */
  const ps = wb.detail.previewSupport || null;
  const previewBlocked = !!(ps && ps.supported === false && (ps.code === 'MODEL_FILE_TOO_LARGE' || ps.code === 'MODEL_JSON_TOO_LARGE'));
  const previewBlockedHtml = '<div class="pb-edit-model-empty"><div class="ico">🧩</div><strong>模型过大，暂不支持在线预览</strong><span>' + esc((ps && ps.reason) || '') + '。仍可下载 GLB/源文件；如需在线查看，请联系管理员生成轻量预览版。</span></div>';
  if (wb.readOnly && wb.shareId) {
    /* 共享资料：同一套 viewer，走共享作用域（按共享所属账号取模型数据） */
    if (model && model.glbAssetId && previewBlocked) {
      stage.innerHTML = previewBlockedHtml;
    } else if (model && model.glbAssetId) {
      const src = BASE + '/live-preview-share/' + encodeURIComponent(wb.shareId) + '/' + encodeURIComponent(wb.detail.id) + '/index.html?embed3d=' + encodeURIComponent(wb.detail.id);
      stage.innerHTML = `<iframe src="${esc(src)}" title="共享产品三维实时预览" allow="fullscreen"></iframe>
      <div class="wb-live-preview-badge">共享资料 · 只读查看</div>`;
      const frame = stage.querySelector('iframe');
      if (frame) attachWbEmbedStyle(frame);
    } else {
      stage.innerHTML = '<div class="pb-edit-model-empty"><div class="ico">📦</div><strong>该产品没有可显示的三维模型</strong></div>';
    }
    const roLink = $('wbModelLink');
    if (roLink) roLink.disabled = true;
    return;
  }
  if (model && model.glbAssetId && previewBlocked) {
    stage.innerHTML = previewBlockedHtml;
  } else if (model && model.glbAssetId && !model.inPublished) {
    /* 模型已导入、产品书还没发布：走实时预览（真实产品书 viewer，自带底部工具栏 + 装配树） */
    const liveSrc = BASE + '/live-preview/' + encodeURIComponent(wb.detail.id) + '/index.html?embed3d=' + encodeURIComponent(wb.detail.id);
    stage.innerHTML = `<iframe src="${esc(liveSrc)}" title="产品三维实时预览" allow="fullscreen"></iframe>
      <div class="wb-live-preview-badge">实时预览 · 发布产品书后客户可见</div>`;
    const frame = stage.querySelector('iframe');
    if (frame) attachWbEmbedStyle(frame);
  } else if (model) {
    stage.innerHTML = `<iframe src="${esc(bookEmbedPath(wb.detail.id))}" title="产品三维装配视图" allow="fullscreen"></iframe>`;
    const frame = stage.querySelector('iframe');
    if (frame) attachWbEmbedStyle(frame);
  } else {
    stage.innerHTML = `<div class="pb-edit-model-empty">
      <div class="ico">📦</div>
      <strong>该产品还没有可显示的三维模型</strong>
      <span>上传 STEP 并完成转换后，这里将显示装配树与三维预览。</span>
      <button type="button" class="pb-btn pb-btn-primary" data-wb-import="1">${WB_ICON.upload}导入 STEP 模型</button>
    </div>`;
  }
  const btn = $('wbModelLink');
  if (btn) btn.disabled = !wb.detail.model || previewBlocked;
}
function renderCover() {
  const wb = state.wb;
  const thumb = $('wbCoverThumb');
  if (!thumb) return;
  thumb.innerHTML = wb.detail.coverAssetId
    ? `<img src="${esc(wbAssetUrl(wb.detail.coverAssetId))}" alt="产品封面" />`
    : '<span>暂无封面</span>';
  $('wbCoverRemove').classList.toggle('hidden', !wb.detail.coverAssetId);
}
function renderPrice() {
  const wb = state.wb;
  const p = wb.price;
  $('wbPriceAmount').classList.toggle('hidden', p.type === 'inquiry');
  $('wbPriceAmountMax').classList.toggle('hidden', p.type !== 'range');
  const amountField = $('wbPriceAmountField');
  if (amountField) amountField.classList.toggle('hidden', p.type === 'inquiry');
  const maxField = $('wbPriceAmountMaxField');
  if (maxField) maxField.classList.toggle('hidden', p.type !== 'range');
  const cur = wb.detail.price;
  let currentText = '当前已保存：暂无价格';
  let summary = '询价';
  if (cur && cur.priceType !== 'inquiry') {
    const range = cur.priceType === 'range' && cur.amountMaxMinor != null ? ' - ' + fmtYuan(cur.amountMaxMinor) : '';
    currentText = `当前已保存：${fmtYuan(cur.amountMinor)}${range} / ${cur.priceUnit || '套'}`;
    summary = fmtYuan(cur.amountMinor) + range;
  }
  $('wbPriceCurrent').textContent = currentText;
  const priceSummary = $('wbPriceSummary');
  if (priceSummary) {
    const tax = cur ? (cur.taxInclusive ? '含税' : '未税') : '含税';
    priceSummary.innerHTML = esc(summary) + '<small>' + tax + '</small>';
  }
}

function renderWbIntro() {
  const wb = state.wb;
  const el = $('wbIntroText');
  if (!el) return;
  const text = String((wb && wb.form.intro) || '').trim();
  el.textContent = text || '暂无简介，点击“编辑”补充产品卖点与适用场景。';
  el.classList.toggle('is-empty', !text);
}

/* ---------- 项目文件（管理端下载全部 / 选择下载 / 上传完整项目） ---------- */
const WB_FILE_GROUPS = [
  { key: 'project', label: '完整项目', cats: ['project'] },
  { key: 'model', label: 'GLB', cats: ['model'] },
  { key: 'source', label: 'STEP', cats: ['source'] },
  { key: 'document', label: '资料', cats: ['document', 'poster', 'cover'] },
];
let _wbProjectSelection = [];
let _wbProjectUploading = false;
function wbFileGroups(files) {
  return WB_FILE_GROUPS.map((g) => {
    const hit = (files || []).filter((f) => g.cats.includes(f.category));
    let label = g.label;
    if (g.key === 'source' && hit.length) {
      const exts = hit.map((f) => { const m = /\.([a-z0-9]+)$/i.exec(String(f.fileName || '')); return m ? m[1].toLowerCase() : ''; });
      const uniq = Array.from(new Set(exts.filter(Boolean)));
      if (uniq.length === 1 && /^(igs|iges)$/.test(uniq[0])) label = 'IGS';
      else if (uniq.some((e) => !/^(step|stp)$/.test(e))) label = '源文件';
      else label = 'STEP';
    }
    return { key: g.key, label, count: hit.length, bytes: hit.reduce((n, f) => n + (Number(f.sizeBytes) || 0), 0) };
  }).filter((g) => g.count > 0);
}
function wbFileDisplayName(f) {
  if (!f) return '';
  return f.category === 'project' ? (f.relativePath || f.fileName || '') : (f.fileName || f.relativePath || '');
}
function wbHasProjectFiles(wb) {
  return !!(((wb && wb.projectFiles && wb.projectFiles.files) || []).some((f) => f && f.category === 'project'));
}
function wbStepModelFile(manifest) {
  return ((manifest && manifest.files) || []).find((f) => f && f.category === 'source' && /\.(step|stp)$/i.test(String(f.fileName || '')));
}
function wbSourceModelFile(manifest) {
  const files = (manifest && manifest.files) || [];
  return files.find((f) => f && f.category === 'source' && /\.(step|stp)$/i.test(String(f.fileName || '')))
    || files.find((f) => f && f.category === 'source') || null;
}
function wbProjectUploadButtonHtml(hasProject) {
  return '<button type="button" class="pb-files-upload" id="wbProjectUpload">' + WB_ICON.upload
    + '<span>' + (hasProject ? '更新项目文件' : '上传完整项目') + '</span><em>'
    + (hasProject ? '覆盖同名 / 追加文件' : '压缩包 / 多文件 / 文件夹') + '</em></button>';
}
function wbFilesHeadHtml(badgeText, withPick) {
  const pick = withPick
    ? '<button type="button" class="pb-files-pick" id="wbDownloadPick" aria-label="选择项目文件下载" title="选择要下载的项目文件"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1.4 1.4L7 4.8"/><path d="m3 12 1.4 1.4L7 10.8"/><path d="m3 18 1.4 1.4L7 16.8"/></svg></button>'
    : '';
  return `<div class="pb-files-head">
    <span class="pb-files-ico"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M3 10h18"/></svg></span>
    <strong>项目文件</strong>
    <span class="pb-files-badge"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>${badgeText}</span>
    ${pick}
  </div>`;
}
function wbWireFilesCard() {
  const btnAll = $('wbDownloadAll');
  if (btnAll) btnAll.addEventListener('click', () => downloadWbProjectFiles(null));
  const btnPick = $('wbDownloadPick');
  if (btnPick) btnPick.addEventListener('click', openWbFilesPicker);
  const btnStep = $('wbDownloadStep');
  if (btnStep) btnStep.addEventListener('click', downloadWbStepModel);
  const btnUp = $('wbProjectUpload');
  if (btnUp) btnUp.addEventListener('click', openWbProjectUploadModal);
  const retry = $('wbFilesRetry');
  if (retry) retry.addEventListener('click', () => { void loadWbProjectFiles(); });
  document.querySelectorAll('#wbFilesCard [data-wbpfdel]').forEach((b) => {
    b.addEventListener('click', () => { void deleteWbProjectFile(b.dataset.wbpfdel); });
  });
}
async function loadWbProjectFiles() {
  const wb = state.wb;
  if (!wb) return;
  wb.projectFilesLoading = true;
  wb.projectFilesError = '';
  renderWbFilesCard();
  try {
    const pfUrl = (wb.readOnly && wb.shareId)
      ? ('/api/shared/items/' + encodeURIComponent(wb.shareId) + '/products/' + encodeURIComponent(wb.detail.id) + '/project-files')
      : ('/api/products/' + encodeURIComponent(wb.detail.id) + '/project-files');
    wb.projectFiles = await api(pfUrl);
    if (wb.readOnly && wb.projectFiles && wb.projectFiles.downloadScope) wb.downloadScope = wb.projectFiles.downloadScope;
  } catch (e) {
    wb.projectFiles = null;
    wb.projectFilesError = (e && e.message) || '项目文件读取失败';
  } finally {
    wb.projectFilesLoading = false;
    if (state.wb === wb) renderWbFilesCard();
  }
}
function renderWbFilesCard() {
  const wb = state.wb;
  const card = $('wbFilesCard');
  if (!wb || !card) return;
  card.classList.remove('hidden');
  const badgeText = wb.detail.model ? '含 3D 模型' : '项目资料';
  const hasProject = wbHasProjectFiles(wb);
  if (wb.projectFilesLoading) {
    card.innerHTML = wbFilesHeadHtml(badgeText, false) + '<div class="pb-files-placeholder"><span class="pb-spinner"></span>正在汇总项目文件…</div>';
    return;
  }
  if (wb.projectFilesError) {
    card.innerHTML = wbFilesHeadHtml(badgeText, false) + '<div class="pb-files-placeholder is-error"><span>' + esc(wb.projectFilesError) + '</span><button type="button" id="wbFilesRetry">重新读取</button></div>'
      + wbProjectUploadButtonHtml(hasProject);
    wbWireFilesCard();
    return;
  }
  const manifest = wb.projectFiles;
  if (!manifest || !manifest.files || !manifest.files.length) {
    card.innerHTML = wbFilesHeadHtml(badgeText, false) + '<div class="pb-files-placeholder">暂无可下载的项目文件，可先上传完整项目。</div>'
      + wbProjectUploadButtonHtml(false);
    wbWireFilesCard();
    return;
  }
  const roMode = !!wb.readOnly;
  const dlScope = roMode ? (wb.downloadScope || manifest.downloadScope || 'all') : 'all';
  const allFiles = manifest.files || [];
  const fileList = (roMode && dlScope === 'model') ? allFiles.filter((f) => f.isModel || f.downloadable !== false) : allFiles;
  const listBytes = fileList.reduce((n, f) => n + (Number(f.sizeBytes) || 0), 0);
  const chips = wbFileGroups(fileList).map((g) => '<span class="pb-files-chip is-' + g.key + '"><i></i>' + g.label + (g.count > 1 ? ' ×' + g.count : '') + ' ' + fmtBytes(g.bytes) + '</span>').join('');
  const warn = manifest.warnings && manifest.warnings.length ? '<span class="pb-files-warn">' + manifest.warnings.length + ' 个文件缺失</span>' : '';
  const projectFiles = (roMode && dlScope !== 'all') ? [] : allFiles.filter((f) => f.category === 'project');
  const projectList = projectFiles.length
    ? '<div class="pb-files-project-list" aria-label="已上传的完整项目文件">' + projectFiles.map((f) => {
      const name = wbFileDisplayName(f);
      return '<div class="pb-files-project-row"><span class="nm" title="' + esc(name) + '">' + esc(name) + '</span>'
        + '<span class="sz">' + fmtBytes(f.sizeBytes) + '</span>'
        + '<button type="button" class="pb-files-del" data-wbpfdel="' + esc(f.projectFileId || '') + '" title="移除这个完整项目文件"'
        + (f.projectFileId ? '' : ' disabled') + '>移除</button></div>';
    }).join('') + '</div>'
    : '';
  const stepFile = wbSourceModelFile({ files: fileList });
  const srcExt = stepFile ? ((String(stepFile.fileName || '').match(/\.([A-Za-z0-9]+)$/) || [0, '源'])[1] || '').toUpperCase() : '';
  const srcBtnLabel = stepFile ? ((srcExt === 'STEP' || srcExt === 'STP') ? '下载 STEP 模型' : ('下载 ' + srcExt + ' 模型')) : '下载源模型';
  const canStep = !!stepFile && stepFile.downloadable !== false;
  const canAll = !roMode || dlScope === 'all';
  const stepTitle = stepFile ? (canStep ? ('下载源模型（' + esc(stepFile.fileName) + '）') : '当前共享等级不可下载模型文件') : '该产品还没有源模型文件（STEP / IGS）';
  const roNoteText = dlScope === 'all'
    ? '可下载全部文件（含完整项目、三维模型、源文件、资料、海报与封面）'
    : (dlScope === 'model' ? '当前共享仅允许下载模型（STEP / IGS）；资料等其他文件仅可浏览' : '当前共享仅浏览，不能下载文件');
  const lockSvg = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
  card.innerHTML = wbFilesHeadHtml(badgeText, canAll)
    + '<div class="pb-files-sub"><b>' + fileList.length + ' 个文件</b><span class="dot"></span><span>共 ' + fmtBytes((roMode && dlScope !== 'all') ? listBytes : manifest.totalBytes) + '</span>' + warn + '</div>'
    + '<div class="pb-files-chips">' + chips + '</div>'
    + projectList
    + '<div class="pb-files-actions">'
    + '<button type="button" class="pb-files-action" id="wbDownloadStep"' + (canStep ? '' : ' disabled') + ' title="' + stepTitle + '">'
    + '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/></svg>'
    + '<span>' + srcBtnLabel + '</span></button>'
    + (canAll ? ('<button type="button" class="pb-files-action is-primary" id="wbDownloadAll" title="下载完整项目、三维模型、源文件、资料、海报与封面"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 20h16"/></svg><span>下载全部文件</span></button>') : '')
    + '</div>'
    + wbProjectUploadButtonHtml(hasProject)
    + (roMode
      ? ('<div class="pb-files-note is-ro">' + lockSvg + esc(roNoteText) + '</div>')
      : ('<div class="pb-files-note">' + lockSvg + '下载全部会包含完整项目等全部文件；仅管理员可下载</div>'));
  wbWireFilesCard();
}
function downloadWbProjectFiles(ids) {
  const wb = state.wb;
  if (!wb) return;
  if (wb.readOnly && (wb.downloadScope || 'all') !== 'all') {
    toast(wb.downloadScope === 'model' ? '当前共享仅允许下载模型（STEP / IGS），不能下载全部文件' : '当前共享仅浏览，不能下载文件', true);
    return;
  }
  const q = ids && ids.length ? ('?ids=' + encodeURIComponent(ids.join(','))) : '';
  const url = (wb.readOnly && wb.shareId)
    ? (BASE + '/api/shared/items/' + encodeURIComponent(wb.shareId) + '/products/' + encodeURIComponent(wb.detail.id) + '/project-files.zip' + q)
    : (BASE + '/api/products/' + encodeURIComponent(wb.detail.id) + '/project-files.zip' + q);
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已开始打包下载项目文件…', 'info');
}
function downloadWbStepModel() {
  const wb = state.wb;
  const step = wbSourceModelFile(wb && wb.projectFiles);
  if (!step || !step.assetId) { toast('该产品暂无源模型文件（STEP / IGS）', true); return; }
  if (step.downloadable === false) { toast('当前共享等级不可下载该文件', true); return; }
  const url = (wb.readOnly && wb.shareId)
    ? (BASE + '/api/shared/items/' + encodeURIComponent(wb.shareId) + '/products/' + encodeURIComponent(wb.detail.id) + '/project-asset/' + encodeURIComponent(step.assetId) + '?download=1')
    : (BASE + '/api/files/' + encodeURIComponent(step.assetId) + '?download=1');
  const a = document.createElement('a');
  a.href = url;
  a.download = step.fileName || 'model.step';
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('已开始下载 STEP 模型（' + fmtBytes(step.sizeBytes) + '）…', 'info');
}
function openWbFilesPicker() {
  const wb = state.wb;
  const manifest = wb && wb.projectFiles;
  if (!manifest || !manifest.files || !manifest.files.length) { toast('暂无可下载的项目文件', true); return; }
  if (wb && wb.readOnly && (wb.downloadScope || 'all') !== 'all') { toast('当前共享仅允许下载模型（STEP / IGS），不支持选择文件批量下载', true); return; }
  const order = ['project', 'model', 'source', 'document', 'poster', 'cover'];
  const labels = { project: '完整项目', model: '三维模型', source: '源文件', document: '技术资料', poster: '产品海报', cover: '封面图' };
  const groups = order.map((cat) => ({ cat, files: manifest.files.filter((f) => f.category === cat) })).filter((g) => g.files.length);
  const body = '<div class="pb-pick-summary"><label class="pb-edit-check" style="font-size:11px"><input type="checkbox" id="wbPickAll" checked />全选</label><span id="wbPickSummary">已选 ' + manifest.files.length + ' 个文件 · ' + fmtBytes(manifest.totalBytes) + '</span></div>'
    + '<div class="pb-pick-list">' + groups.map((g) => '<div class="pb-pick-group"><div class="pb-pick-group-head">' + esc(labels[g.cat] || g.cat) + '<span>' + g.files.length + '</span></div>'
      + g.files.map((f) => '<label class="pb-pick-row"><input type="checkbox" data-wbpf="' + esc(f.assetId) + '" checked /><span class="pb-pick-name" title="' + esc(wbFileDisplayName(f)) + '">' + esc(wbFileDisplayName(f)) + '</span><span class="pb-pick-size">' + fmtBytes(f.sizeBytes) + '</span></label>').join('')
      + '</div>').join('') + '</div>'
    + '<div style="margin-top:10px;color:#98a4b0;font-size:10px;line-height:1.6">ZIP 内按「完整项目 / 三维模型 / 源文件 / 技术资料 / 产品海报 / 封面」分文件夹存放；完整项目保留上传时的文件夹层级。</div>';
  const syncPick = () => {
    const checks = [...document.querySelectorAll('[data-wbpf]')];
    const selected = checks.filter((c) => c.checked);
    const bytes = selected.reduce((n, c) => {
      const f = manifest.files.find((x) => x.assetId === c.dataset.wbpf);
      return n + (f ? f.sizeBytes : 0);
    }, 0);
    const all = $('wbPickAll');
    if (all) all.checked = selected.length === checks.length;
    const summary = $('wbPickSummary');
    if (summary) summary.textContent = '已选 ' + selected.length + ' 个文件 · ' + fmtBytes(bytes);
  };
  openWbModal('选择要下载的文件', body, [
    { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    {
      text: '下载所选', cls: 'pb-btn pb-btn-primary',
      onClick: () => {
        const ids = [...document.querySelectorAll('[data-wbpf]')].filter((c) => c.checked).map((c) => c.dataset.wbpf);
        if (!ids.length) { toast('请至少选择一个文件', true); return; }
        closeWbModal();
        downloadWbProjectFiles(ids);
      },
    },
  ], true);
  const all = $('wbPickAll');
  if (all) all.addEventListener('change', () => {
    document.querySelectorAll('[data-wbpf]').forEach((c) => { c.checked = all.checked; });
    syncPick();
  });
  document.querySelectorAll('[data-wbpf]').forEach((c) => c.addEventListener('change', syncPick));
  syncPick();
}

/* ---------- 上传完整项目：压缩包 / 多文件 / 整个项目文件夹 ---------- */
function addWbProjectFiles(fileList, fromDir) {
  const picked = fileList ? Array.from(fileList) : [];
  if (!picked.length) return;
  picked.forEach((file) => {
    const rel = String((fromDir && file.webkitRelativePath) || file.name || '项目文件').replace(/\\/g, '/');
    const key = rel.toLowerCase();
    const item = { file, relativePath: rel, key };
    const at = _wbProjectSelection.findIndex((x) => x.key === key);
    if (at >= 0) _wbProjectSelection[at] = item;
    else _wbProjectSelection.push(item);
  });
  renderWbProjectSelection();
}
function syncWbProjectFooter() {
  const btn = document.querySelector('#wbModalFoot .pb-btn-primary');
  if (!btn) return;
  btn.disabled = _wbProjectUploading || !_wbProjectSelection.length;
}
function renderWbProjectSelection() {
  const host = $('wbProjSelection');
  if (!host) return;
  if (!_wbProjectSelection.length) {
    host.innerHTML = '<div class="pb-proj-empty">尚未选择文件</div>';
    syncWbProjectFooter();
    return;
  }
  const total = _wbProjectSelection.reduce((n, it) => n + (Number(it.file.size) || 0), 0);
  host.innerHTML = '<div class="pb-proj-sel-head"><b>已选择 ' + _wbProjectSelection.length + ' 个文件</b><span>' + fmtBytes(total) + '</span>'
    + (_wbProjectUploading ? '' : '<button type="button" id="wbProjClear">清空</button>') + '</div>'
    + '<div class="pb-proj-sel-list">' + _wbProjectSelection.map((it, i) =>
      '<div class="pb-proj-sel-row" title="' + esc(it.relativePath) + '"><span class="nm">' + esc(it.relativePath) + '</span>'
      + '<span class="sz">' + fmtBytes(it.file.size) + '</span>'
      + (_wbProjectUploading ? '' : '<button type="button" data-wbprojrm="' + i + '" title="移除">×</button>')
      + '</div>').join('') + '</div>';
  const clear = $('wbProjClear');
  if (clear) clear.addEventListener('click', () => {
    if (_wbProjectUploading) return;
    _wbProjectSelection = [];
    renderWbProjectSelection();
  });
  host.querySelectorAll('[data-wbprojrm]').forEach((b) => b.addEventListener('click', () => {
    if (_wbProjectUploading) return;
    _wbProjectSelection.splice(Number(b.dataset.wbprojrm), 1);
    renderWbProjectSelection();
  }));
  syncWbProjectFooter();
}
function openWbProjectUploadModal() {
  if (wbReadOnlyBlock()) return;
  if (!state.wb) { toast('请先进入产品编辑', true); return; }
  if (_wbProjectUploading) { toast('完整项目正在上传，请等待完成', true); return; }
  const updating = wbHasProjectFiles(state.wb);
  _wbProjectSelection = [];
  const body = `
    <div class="pb-proj-note">
      <b>${updating ? '更新项目' : '完整项目'}</b>
      <span>${updating
        ? '相同路径的文件会覆盖旧文件，新文件会追加；本次未选中的旧文件会保留。更新后仍随「下载全部文件」一起打包，完整项目仅管理端可见。'
        : '上传后会出现在项目文件卡片，并随「下载全部文件」一起打包下载。完整项目仅管理端可见，不会进入客户产品书。'}</span>
    </div>
    <div class="pb-proj-pick">
      <div class="pb-proj-pick-head"><b>选择完整项目资料</b><span>压缩包、多个文件或整个项目文件夹均可</span></div>
      <div class="pb-proj-pick-actions">
        <button type="button" class="pb-btn pb-btn-secondary" id="wbProjPickFiles">选择文件（可多选）</button>
        <button type="button" class="pb-btn pb-btn-secondary" id="wbProjPickDir">选择项目文件夹</button>
      </div>
      <div class="pb-proj-pick-hint">支持 ZIP / RAR / 7Z 压缩包，以及 SolidWorks、Creo、UG、CAD、BOM、说明书等任意项目文件。选择文件夹时会保留内部目录结构；相同路径再次上传将覆盖旧文件。</div>
    </div>
    <input type="file" id="wbProjFileInput" multiple class="hidden" />
    <input type="file" id="wbProjDirInput" webkitdirectory multiple class="hidden" />
    <div id="wbProjSelection" class="pb-proj-selection"></div>
    <div id="wbProjProgress" class="upload-progress hidden">
      <div class="up-head"><span class="up-name"></span><span class="up-pct">0%</span></div>
      <div class="up-track"><i></i></div>
      <div class="up-note">准备上传…</div>
    </div>`;
  openWbModal(updating ? '更新项目文件' : '上传完整项目', body, [
    { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: () => {
      if (_wbProjectUploading) { toast('完整项目正在上传，请等待完成', true); return; }
      closeWbModal();
    } },
    { text: updating ? '开始更新' : '开始上传', cls: 'pb-btn pb-btn-primary', onClick: () => { void startWbProjectUpload(); } },
  ], true);
  const fileInput = $('wbProjFileInput');
  const dirInput = $('wbProjDirInput');
  const pickFiles = $('wbProjPickFiles');
  const pickDir = $('wbProjPickDir');
  if (pickFiles && fileInput) pickFiles.addEventListener('click', () => fileInput.click());
  if (pickDir && dirInput) pickDir.addEventListener('click', () => dirInput.click());
  if (fileInput) fileInput.addEventListener('change', () => {
    addWbProjectFiles(fileInput.files, false);
    fileInput.value = '';
  });
  if (dirInput) dirInput.addEventListener('change', () => {
    addWbProjectFiles(dirInput.files, true);
    dirInput.value = '';
  });
  renderWbProjectSelection();
}
function uploadWbProjectFile(productId, file, relativePath, box, index, total) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('relativePath', relativePath);
    fd.append('file', file, file.name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', BASE + '/api/products/' + encodeURIComponent(productId) + '/project-files', true);
    xhr.withCredentials = true;
    xhr.timeout = 120 * 60 * 1000;
    const label = (index + 1) + ' / ' + total + ' · ' + relativePath;
    const nameEl = box && box.querySelector('.up-name');
    if (nameEl) nameEl.textContent = label;
    if (box) { box.classList.remove('hidden', 'ok', 'err'); setUploadProgress(box, { pct: 0, note: '准备上传 · ' + fmtBytes(file.size) }); }
    xhr.upload.onprogress = (e) => {
      if (!box) return;
      if (!e.lengthComputable) { setUploadProgress(box, { pct: null, note: label + ' · 已上传 ' + fmtBytes(e.loaded) }); return; }
      const pct = e.total ? (e.loaded / e.total) * 100 : 0;
      setUploadProgress(box, {
        pct,
        note: fmtBytes(e.loaded) + ' / ' + fmtBytes(e.total) + (pct >= 100 ? ' · 上传完成，正在保存…' : ' · 正在上传…'),
      });
    };
    xhr.upload.onload = () => { if (box) setUploadProgress(box, { pct: 100, note: '上传完成，正在保存…' }); };
    xhr.onload = () => {
      let data = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = null; }
      if (xhr.status >= 200 && xhr.status < 300) { resolve(data); return; }
      if (xhr.status === 401) showLogin();
      const msg = (data && data.error) || (xhr.status === 423 ? '云端已锁定，上传被拒绝' : '上传失败（' + xhr.status + '）');
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('网络中断，上传失败'));
    xhr.ontimeout = () => reject(new Error('上传超时，请重试'));
    xhr.send(fd);
  });
}
async function startWbProjectUpload() {
  if (wbReadOnlyBlock()) return;
  if (_wbProjectUploading || !state.wb) return;
  const wb = state.wb;
  const items = _wbProjectSelection.slice();
  if (!items.length) { toast('请先选择要上传的文件或文件夹', true); return; }
  const updating = wbHasProjectFiles(wb);
  const startBtn = document.querySelector('#wbModalFoot .pb-btn-primary');
  _wbProjectUploading = true;
  if (startBtn) { startBtn.disabled = true; startBtn.textContent = '上传中…'; }
  const box = $('wbProjProgress');
  let done = 0;
  try {
    renderWbProjectSelection();
    for (const item of items) {
      await uploadWbProjectFile(wb.detail.id, item.file, item.relativePath, box, done, items.length);
      done++;
    }
    await refreshWbDetail().catch(() => {});
    await loadWbProjectFiles();
    await refreshListQuiet();
    if (box) setUploadProgress(box, { pct: 100, note: updating ? '项目文件已更新' : '完整项目已上传', state: 'ok' });
    _wbProjectSelection = [];
    closeWbModal();
    toast(updating ? ('项目文件已更新：' + done + ' 个文件') : ('完整项目已上传：' + done + ' 个文件，已加入下载全部文件'));
  } catch (err) {
    if (done > 0) {
      await refreshWbDetail().catch(() => {});
      await loadWbProjectFiles();
      await refreshListQuiet();
    }
    _wbProjectSelection = items.slice(done);
    toast((err && err.message) || (updating ? '更新项目文件失败' : '完整项目上传失败'), true);
    if (box) setUploadProgress(box, { pct: 100, note: (err && err.message) || '上传失败', state: 'err' });
  } finally {
    _wbProjectUploading = false;
    renderWbProjectSelection();
    if (startBtn) { startBtn.disabled = !_wbProjectSelection.length; startBtn.textContent = updating ? '开始更新' : '开始上传'; }
  }
}
async function deleteWbProjectFile(fileId) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !fileId) return;
  if (_wbProjectUploading) { toast('完整项目正在上传，请等待完成', true); return; }
  if (!confirm('确定从完整项目中移除这个文件？')) return;
  try {
    await api('/api/products/' + encodeURIComponent(wb.detail.id) + '/project-files/' + encodeURIComponent(fileId), { method: 'DELETE' });
    await refreshWbDetail().catch(() => {});
    await loadWbProjectFiles();
    await refreshListQuiet();
    toast('已移除完整项目文件');
  } catch (err) { toast(err.message || '移除失败', true); }
}
function setWbDirty(dirty) {
  if (!state.wb) return;
  state.wb.dirty = !!dirty;
  $('wbSave').disabled = !state.wb.dirty;
  const footSave = $('wbSaveFoot');
  if (footSave) footSave.disabled = !state.wb.dirty;
  $('wbDirty').classList.toggle('hidden', !state.wb.dirty);
}
function markWbDirty() {
  renderWbBar();
  setWbDirty(true);
  const saveInfo = $('wbSaveInfo');
  if (saveInfo) saveInfo.disabled = false;
}
function wbCurrentTab() { return (state.wb && state.wb.tab) || 'params'; }
function syncWbTabState() {
  const wb = state.wb;
  if (!wb) return;
  if (wb.tab === 'params') {
    const rows = [];
    document.querySelectorAll('#wbParamBody tr').forEach((tr) => {
      rows.push({
        name: ((tr.querySelector('.wbp-name') || {}).value || '').trim(),
        valueText: (tr.querySelector('.wbp-value') || {}).value || '',
        unit: (tr.querySelector('.wbp-unit') || {}).value || '',
        groupName: (tr.querySelector('.wbp-group') || {}).value || '',
      });
    });
    wb.detail.parameters = rows.filter((r) => r.name);
  } else if (wb.tab === 'cases') {
    wb.detail.caseIds = [...document.querySelectorAll('#wbCasesBody [data-wbcase]')].filter((c) => c.checked).map((c) => c.dataset.wbcase);
  }
}
function switchWbTab(tab) {
  if (!state.wb || !WB_TABS.includes(tab)) return;
  syncWbTabState();
  state.wb.tab = tab;
  renderWbTab();
}
function renderWbTab() {
  const wb = state.wb;
  if (!wb) return;
  renderWbParams();
  renderWbDocs();
  renderWbCases();
  renderWbPublish();
}

function renderWbParams() {
  const wb = state.wb;
  if (!wb) return;
  const view = $('wbParamsView');
  const editor = $('wbParamsEditor');
  const toggle = $('wbParamsToggle');
  if (!view || !editor || !toggle) return;
  const params = wb.detail.parameters || [];
  view.classList.toggle('hidden', wb.paramsEditing);
  editor.classList.toggle('hidden', !wb.paramsEditing);
  toggle.textContent = wb.paramsEditing ? '取消' : '编辑';
  if (wb.paramsEditing) {
    editor.innerHTML = '<div class="pb-insp-params-editor">' + wbTabParamsHtml(wb) + '</div>';
    wireWbParamsEditor();
    return;
  }
  if (!params.length) {
    view.innerHTML = '<div class="pb-insp-empty">暂无参数，点击“编辑”添加</div>';
    return;
  }
  const shown = params.slice(0, 5).map((p) => `
    <div class="pb-insp-spec-row">
      <span>${esc(p.name || '未命名参数')}</span>
      <b>${esc(p.valueText || '—')}${p.unit ? '<em>' + esc(p.unit) + '</em>' : ''}</b>
    </div>`).join('');
  const more = params.length > 5 ? '<button type="button" class="pb-insp-more-link" id="wbParamsMore">查看全部 ' + params.length + ' 项</button>' : '';
  view.innerHTML = shown + more;
  const moreBtn = $('wbParamsMore');
  if (moreBtn) moreBtn.addEventListener('click', () => { wb.paramsEditing = true; renderWbParams(); });
}

function wireWbParamsEditor() {
  const root = $('wbParamsEditor');
  if (!root) return;
  root.querySelectorAll('[data-wbpdel]').forEach((b) => b.addEventListener('click', () => {
    const tr = b.closest('tr');
    if (tr) tr.remove();
  }));
  const addBtn = $('wbAddParam');
  if (addBtn) addBtn.addEventListener('click', () => {
    const tbody = $('wbParamBody');
    if (!tbody) {
      const editor = $('wbParamsEditor');
      if (!editor) return;
      editor.innerHTML = '<div class="pb-insp-params-editor">' + wbTabParamsHtml(state.wb).replace('暂无参数，点击“添加”录入', '') + '</div>';
      wireWbParamsEditor();
      return;
    }
    const empty = root.querySelector('.pb-empty');
    if (empty) empty.remove();
    const tr = document.createElement('tr');
    tr.innerHTML = '<td><input class="pb-edit-input wbp-group" value="外形" /></td><td><input class="pb-edit-input wbp-name" /></td><td><input class="pb-edit-input wbp-value" /></td><td><input class="pb-edit-input wbp-unit" /></td><td><button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-wbpdel="new">删除</button></td>';
    tbody.appendChild(tr);
    tr.querySelector('[data-wbpdel]').addEventListener('click', () => tr.remove());
    tr.querySelector('.wbp-name').focus();
  });
  const saveParams = $('wbSaveParams');
  if (saveParams) saveParams.addEventListener('click', () => { void saveWbParams(); });
}

function renderWbDocs() {
  const wb = state.wb;
  if (!wb) return;
  const docs = wb.detail.documents || [];
  const posters = wb.detail.posters || [];
  const summary = $('wbDocsSummary');
  if (summary) summary.textContent = docs.length || posters.length ? `${docs.length} 份说明书 · ${posters.length} 张海报` : '暂无资料与海报';
  const body = $('wbDocsBody');
  if (!body) return;
  body.innerHTML = wbTabDocsHtml(wb) + wbTabPostersHtml(wb);
  wireWbDocsBody();
}

function wireWbDocsBody() {
  const body = $('wbDocsBody');
  if (!body) return;
  const docUp = $('wbDocUpload');
  if (docUp) docUp.addEventListener('click', () => { void uploadWbDoc(); });
  body.querySelectorAll('[data-wbdocdel]').forEach((b) => b.addEventListener('click', () => { void deleteWbDoc(b.dataset.wbdocdel); }));
  body.querySelectorAll('[data-wbdocdl]').forEach((c) => c.addEventListener('change', () => { void setWbDocDownloadable(c.dataset.wbdocdl, c.checked, c); }));
  const posterUp = $('wbPosterUpload');
  if (posterUp) posterUp.addEventListener('click', () => { void uploadWbPoster(); });
  body.querySelectorAll('[data-wbpddel]').forEach((b) => b.addEventListener('click', () => { void deleteWbPoster(b.dataset.wbpddel); }));
  body.querySelectorAll('[data-wbpdldl]').forEach((c) => c.addEventListener('change', () => { void setWbPosterDownloadable(c.dataset.wbpdldl, c.checked, c); }));
  body.querySelectorAll('.upload-progress').forEach((el) => el.classList.add('hidden'));
}

function renderWbCases() {
  const wb = state.wb;
  if (!wb) return;
  const count = (wb.detail.caseIds || []).length;
  const summary = $('wbCasesSummary');
  if (summary) summary.textContent = count ? `已关联 ${count} 个案例` : '未关联案例';
  const body = $('wbCasesBody');
  if (!body) return;
  body.innerHTML = wbTabCasesHtml(wb);
  const save = $('wbSaveCases');
  if (save) save.addEventListener('click', () => { void saveWbCases(); });
}

function renderWbPublish() {
  const wb = state.wb;
  if (!wb) return;
  const st = WB_STATUS[wb.form.status] || WB_STATUS.draft;
  const summary = $('wbPublishSummary');
  if (summary) summary.innerHTML = '<i class="pb-insp-green-dot"></i>' + esc(st.text) + ' · ' + (wb.form.status === 'published' ? '客户可见' : '尚未发布');
  const body = $('wbPublishBody');
  if (!body) return;
  body.innerHTML = wbTabPublishHtml(wb);
  const replaceModel = $('wbReplaceModel');
  if (replaceModel) replaceModel.addEventListener('click', () => pickAndUploadWbModel());
  body.querySelectorAll('[data-wbpolicy]').forEach((b) => b.addEventListener('click', () => { void saveWbPolicy(b.dataset.wbpolicy); }));
  const saveInfo = $('wbSaveInfo');
  if (saveInfo) saveInfo.addEventListener('click', () => { void saveBasicInfo(false); });
}
function wbTabParamsHtml(wb) {
  const params = wb.detail.parameters || [];
  const rows = params.map((p, i) => `
    <tr>
      <td><input class="pb-edit-input wbp-group" value="${esc(p.groupName || p.group || '')}" /></td>
      <td><input class="pb-edit-input wbp-name" value="${esc(p.name || '')}" /></td>
      <td><input class="pb-edit-input wbp-value" value="${esc(p.valueText || '')}" /></td>
      <td><input class="pb-edit-input wbp-unit" value="${esc(p.unit || '')}" /></td>
      <td><button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-wbpdel="${i}">删除</button></td>
    </tr>`).join('');
  return `<div class="pb-edit-tab-head"><strong>结构化参数</strong><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="wbAddParam">${WB_ICON.plus}添加</button></div>
    ${params.length ? '' : '<div class="pb-empty">暂无参数，点击“添加”录入</div>'}
    <table class="pb-param-table pb-edit-param-table"><thead><tr><th>分组</th><th>参数名</th><th>数值</th><th>单位</th><th></th></tr></thead><tbody id="wbParamBody">${rows}</tbody></table>
    <button type="button" class="pb-btn pb-btn-primary" id="wbSaveParams" style="margin-top:12px">保存参数</button>`;
}
function wbTabDocsHtml(wb) {
  const docs = wb.detail.documents || [];
  if (wb.readOnly) {
    const rows = docs.map((d) => {
      const url = wb.shareId ? (BASE + '/api/shared/items/' + encodeURIComponent(wb.shareId) + '/products/' + encodeURIComponent(wb.detail.id) + '/file/' + encodeURIComponent(d.id)) : '';
      const name = d.name || d.originalName || '资料';
      const sub = esc(String(d.kind || 'pdf').toUpperCase()) + ' · v' + esc(d.version || '1') + (d.lang ? ' · ' + esc(d.lang) : '');
      const inner = '<span style="color:var(--pb-blue);flex:none">' + WB_ICON.file + '</span>' +
        '<div class="meta"><div class="nm" title="' + esc(name) + '">' + esc(name) + '</div><div class="sub">' + sub + '</div></div>' +
        (d.downloadable ? '<span class="pb-tag pb-tag-blue">可下载</span>' : '<span class="pb-tag pb-tag-gray">仅浏览</span>');
      return (d.downloadable && url)
        ? '<a class="pb-doc-row" style="text-decoration:none;color:inherit" href="' + esc(url) + '" target="_blank" rel="noopener">' + inner + '</a>'
        : '<div class="pb-doc-row">' + inner + '</div>';
    }).join('');
    return '<div class="pb-edit-tab-head"><strong>说明书 / 资料</strong></div>' + (docs.length ? rows : '<div class="pb-empty">暂无说明书</div>');
  }
  const rows = docs.map((d) => `
    <div class="pb-doc-row">
      <span style="color:var(--pb-blue);flex:none">${WB_ICON.file}</span>
      <div class="meta"><div class="nm" title="${esc(d.name)}">${esc(d.name)}</div>
        <div class="sub">${esc(String(d.kind || 'pdf').toUpperCase())} · v${esc(d.version || '1')} · ${esc(d.lang || '中文')}</div></div>
      <label class="pb-edit-check"><input type="checkbox" data-wbdocdl="${esc(d.id)}" ${d.downloadable ? 'checked' : ''} />可下载</label>
      <button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-wbdocdel="${esc(d.id)}">删除</button>
    </div>`).join('');
  return `<div class="pb-edit-tab-head"><strong>说明书 / 资料</strong><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="wbDocUpload">${WB_ICON.upload}上传</button></div>
    ${docs.length ? rows : '<div class="pb-empty">暂无说明书，支持 PDF / DOCX</div>'}
    <div id="wbDocProgress" class="upload-progress hidden"><div class="up-head"><span class="up-name"></span><span class="up-pct">0%</span></div><div class="up-track"><i></i></div><div class="up-note">正在上传…</div></div>`;
}
function wbTabPostersHtml(wb) {
  if (wb.readOnly) return '';
  const posters = wb.detail.posters || [];
  const rows = posters.map((p) => `
    <div class="pb-doc-row">
      <span style="color:var(--pb-blue);flex:none">${WB_ICON.image}</span>
      <div class="meta"><div class="nm" title="${esc(p.originalName || '')}">${esc(p.originalName || '海报')}</div>
        <div class="sub">${esc(String(p.mime || '图片').split('/').pop().toUpperCase())}</div></div>
      <label class="pb-edit-check"><input type="checkbox" data-wbpdldl="${esc(p.id)}" ${p.downloadable ? 'checked' : ''} />可下载</label>
      <button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-wbpddel="${esc(p.id)}">删除</button>
    </div>`).join('');
  return `<div class="pb-edit-tab-head"><strong>产品海报</strong><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="wbPosterUpload">${WB_ICON.upload}上传</button></div>
    ${posters.length ? rows : '<div class="pb-empty">暂无海报，支持 PNG / JPG / WebP / PDF</div>'}
    <div id="wbPosterProgress" class="upload-progress hidden"><div class="up-head"><span class="up-name"></span><span class="up-pct">0%</span></div><div class="up-track"><i></i></div><div class="up-note">正在上传…</div></div>`;
}
function wbTabCasesHtml(wb) {
  const cases = state.caseList || [];
  const sel = new Set(wb.detail.caseIds || []);
  const rows = cases.map((c) => `
    <label class="pb-edit-case-row"><input type="checkbox" data-wbcase="${esc(c.id)}" ${sel.has(c.id) ? 'checked' : ''} />
      <span class="nm">${esc(c.name)}</span><span class="sub">${esc(c.industry || '')}</span></label>`).join('');
  return `<div class="pb-edit-tab-head"><strong>关联案例</strong><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="wbSaveCases">保存关联</button></div>
    ${cases.length ? rows : '<div class="pb-empty">暂无案例</div>'}`;
}
function wbTabPublishHtml(wb) {
  const model = wb.detail.model;
  const policy = wb.detail.downloadPolicy || 'forbidden';
  const checks = [
    { ok: !!model, text: '主模型已成功转换' },
    { ok: !!wb.form.name.trim(), text: '产品名称已填写' },
    { ok: !!wb.form.modelCode.trim(), text: '产品型号已填写' },
    { ok: (wb.detail.documents || []).length > 0, text: '已关联至少一份资料' },
  ];
  const modelCard = model
    ? `<div class="pb-edit-model-card"><div><b>v${esc(String(model.version))}</b> · ${esc(model.engineName || '')} ${esc(model.engineVersion || '')}</div>
        <div class="pb-text-3">转换状态：${esc(model.convertStatus || '')} · ${model.isCurrent ? '当前主模型' : '历史版本'}</div></div>`
    : '<div class="pb-empty">暂无成功转换的模型</div>';
  const policyHtml = Object.keys(WB_POLICY).map((k) => `
    <button type="button" class="pb-radio-card${policy === k ? ' selected' : ''}" data-wbpolicy="${k}">
      <div class="rc-title">${WB_POLICY[k].title}</div><div class="rc-desc">${WB_POLICY[k].desc}</div>
    </button>`).join('');
  return `<div class="pb-edit-tab-head"><strong>三维模型</strong><button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" id="wbReplaceModel">${WB_ICON.upload}替换主模型</button></div>
    ${modelCard}
    <div class="pb-edit-tab-head" style="margin-top:18px"><strong>STEP 下载策略</strong></div>
    <div class="pb-edit-policy-list">${policyHtml}</div>
    <div class="pb-edit-tab-head" style="margin-top:18px"><strong>发布前检查</strong></div>
    <ul class="pb-check-list pb-edit-checks">${checks.map((c) => `<li class="${c.ok ? 'ok' : 'warn'}">${c.ok ? WB_ICON.check : WB_ICON.alert}${c.text}${c.ok ? '' : ' — 缺失'}</li>`).join('')}</ul>
    <button type="button" class="pb-btn pb-btn-primary" id="wbSaveInfo" style="margin-top:12px"${wb.dirty ? '' : ' disabled'}>保存产品信息</button>`;
}
function wireWbTab(body) {
  if (!body) return;
  body.querySelectorAll('[data-wbpdel]').forEach((b) => b.addEventListener('click', () => {
    const tr = b.closest('tr');
    if (tr) tr.remove();
  }));
  const addBtn = $('wbAddParam');
  if (addBtn) addBtn.addEventListener('click', () => {
    const tbody = $('wbParamBody');
    if (!tbody) {
      $('wbTabBody').innerHTML = wbTabParamsHtml(state.wb).replace('暂无参数，点击“添加”录入', '');
      wireWbTab($('wbTabBody'));
      return;
    }
    const tr = document.createElement('tr');
    tr.innerHTML = '<td><input class="pb-edit-input wbp-group" value="外形" /></td><td><input class="pb-edit-input wbp-name" /></td><td><input class="pb-edit-input wbp-value" /></td><td><input class="pb-edit-input wbp-unit" /></td><td><button type="button" class="pb-btn pb-btn-ghost pb-btn-sm" data-wbpdel="new">删除</button></td>';
    tbody.appendChild(tr);
    tr.querySelector('[data-wbpdel]').addEventListener('click', () => tr.remove());
    tr.querySelector('.wbp-name').focus();
  });
  const saveParams = $('wbSaveParams');
  if (saveParams) saveParams.addEventListener('click', saveWbParams);
  const docUp = $('wbDocUpload');
  if (docUp) docUp.addEventListener('click', uploadWbDoc);
  body.querySelectorAll('[data-wbdocdel]').forEach((b) => b.addEventListener('click', () => deleteWbDoc(b.dataset.wbdocdel)));
  body.querySelectorAll('[data-wbdocdl]').forEach((c) => c.addEventListener('change', () => setWbDocDownloadable(c.dataset.wbdocdl, c.checked, c)));
  const posterUp = $('wbPosterUpload');
  if (posterUp) posterUp.addEventListener('click', uploadWbPoster);
  body.querySelectorAll('[data-wbpddel]').forEach((b) => b.addEventListener('click', () => deleteWbPoster(b.dataset.wbpddel)));
  body.querySelectorAll('[data-wbpdldl]').forEach((c) => c.addEventListener('change', () => setWbPosterDownloadable(c.dataset.wbpdldl, c.checked, c)));
  const saveCases = $('wbSaveCases');
  if (saveCases) saveCases.addEventListener('click', saveWbCases);
  const replaceModel = $('wbReplaceModel');
  if (replaceModel) replaceModel.addEventListener('click', () => pickAndUploadWbModel());
  const wbmpClose = $('wbmpClose');
  if (wbmpClose) wbmpClose.addEventListener('click', () => { const b = $('wbModelProgress'); if (b) b.classList.add('hidden'); });
  const deleteProductBtn = $('wbDeleteProduct');
  if (deleteProductBtn) deleteProductBtn.addEventListener('click', () => deleteWbProduct());
  const lockCoverBtn = $('wbLockCover');
  if (lockCoverBtn) lockCoverBtn.addEventListener('click', () => lockCoverFromStage());
  const publishBookBtn = $('wbPublishBook');
  if (publishBookBtn) publishBookBtn.addEventListener('click', () => publishWbBook());
  const reconvertBtn = $('wbReconvert');
  if (reconvertBtn) reconvertBtn.addEventListener('click', () => reconvertWbModel());
  const replaceModelTop = $('wbReplaceModelTop');
  if (replaceModelTop) replaceModelTop.addEventListener('click', () => pickAndUploadWbModel());
  body.querySelectorAll('[data-wbpolicy]').forEach((b) => b.addEventListener('click', () => saveWbPolicy(b.dataset.wbpolicy)));
  const saveInfo = $('wbSaveInfo');
  if (saveInfo) saveInfo.addEventListener('click', () => saveBasicInfo(false));
}

/* ---------- 保存：基础信息 / 价格 / 参数 / 封面 / 文件 / 案例 / 策略 ---------- */
async function saveBasicInfo(force) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !wb.detail) return;
  const f = wb.form;
  if (!String(f.name || '').trim()) { toast('产品名称不能为空', true); return; }
  const body = {
    name: f.name.trim(),
    modelCode: String(f.modelCode || '').trim(),
    productNo: String(f.productNo || '').trim(),
    intro: f.intro || '',
    categoryId: f.categoryId || null,
    tags: parseTagText(f.tagsText),
    status: f.status,
    internalNote: f.internalNote || '',
  };
  if (!force) body.expectedRevision = wb.detail.revision;
  $('wbSave').disabled = true;
  const footSaveBusy = $('wbSaveFoot');
  if (footSaveBusy) footSaveBusy.disabled = true;
  try {
    const d = await api('/api/products/' + encodeURIComponent(wb.detail.id), {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    wb.detail = { ...wb.detail, ...(d || {}) };
    wb.form = wbFormFromDetail(wb.detail);
    state.current = wb.detail;
    renderWbBar();
    renderWbCategoryOptions();
    renderWbTree();
    renderCover();
    renderPrice();
    renderWbIntro();
    renderWbTab();
    setWbDirty(false);
    await refreshListQuiet();
    toast('产品信息已保存');
  } catch (err) {
    if (err && (err.code === 'VERSION_CONFLICT' || /他人已修改/.test(err.message || ''))) openWbConflict(err);
    else toast(err.message || '保存失败', true);
  } finally {
    if (state.wb) {
      $('wbSave').disabled = !state.wb.dirty;
      const foot = $('wbSaveFoot');
      if (foot) foot.disabled = !state.wb.dirty;
    }
  }
}
async function refreshWbDetail() {
  const wb = state.wb;
  if (!wb) return null;
  const d = await api('/api/products/' + encodeURIComponent(wb.detail.id));
  wb.detail = { ...wb.detail, ...d };
  state.current = wb.detail;
  return wb.detail;
}
async function refreshListQuiet() {
  try { state.products = await api('/api/products?pageSize=0'); if (state.wb) renderWbTree(); } catch { /* ignore */ }
}
async function savePriceWb() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const type = $('wbPriceType').value;
  const unit = $('wbPriceUnit').value.trim() || '套';
  const tax = $('wbPriceTax').checked;
  const body = { priceType: type, amountMinor: null, amountMaxMinor: null, currency: 'CNY', priceUnit: unit, taxInclusive: tax, reason: '网页端调价' };
  if (type !== 'inquiry') {
    const amount = parseYuanToMinor($('wbPriceAmount').value);
    if (amount === null || amount === undefined) { toast(amount === null ? '请填写金额' : '金额格式不正确', true); return; }
    body.amountMinor = amount;
    if (type === 'range') {
      const max = parseYuanToMinor($('wbPriceAmountMax').value);
      if (max === null || max === undefined) { toast('区间价必须填写上限金额', true); return; }
      if (max < amount) { toast('区间价上限不能小于下限', true); return; }
      body.amountMaxMinor = max;
    }
  }
  $('wbPriceSave').disabled = true;
  try {
    const price = await api('/api/products/' + encodeURIComponent(wb.detail.id) + '/price', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    wb.detail.price = price;
    wb.price = {
      type: price.priceType,
      amount: price.amountMinor != null ? String(Number(price.amountMinor) / 100) : '',
      amountMax: price.amountMaxMinor != null ? String(Number(price.amountMaxMinor) / 100) : '',
      unit: price.priceUnit || unit,
      tax: price.taxInclusive !== false,
    };
    initPriceInputs();
    renderPrice();
    closeWbPriceModal();
    toast('价格已保存');
  } catch (err) {
    toast(err.message || '价格保存失败', true);
  } finally {
    $('wbPriceSave').disabled = false;
  }
}
async function saveWbParams() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const rows = [];
  document.querySelectorAll('#wbParamBody tr').forEach((tr) => {
    const name = (tr.querySelector('.wbp-name') || {}).value || '';
    if (!String(name).trim()) return;
    rows.push({
      name: String(name).trim(),
      valueText: (tr.querySelector('.wbp-value') || {}).value || '',
      unit: (tr.querySelector('.wbp-unit') || {}).value || '',
      groupName: (tr.querySelector('.wbp-group') || {}).value || '',
    });
  });
  try {
    await api(`/api/products/${encodeURIComponent(wb.detail.id)}/parameters`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ parameters: rows }),
    });
    await refreshWbDetail();
    wb.paramsEditing = false;
    renderWbTab();
    await refreshListQuiet();
    toast('参数已保存');
  } catch (err) { toast(err.message || '参数保存失败', true); }
}
async function saveWbCases() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const caseIds = [...document.querySelectorAll('#wbCasesBody [data-wbcase]')].filter((c) => c.checked).map((c) => c.dataset.wbcase);
  try {
    await api(`/api/products/${encodeURIComponent(wb.detail.id)}/cases`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ caseIds }),
    });
    wb.detail.caseIds = caseIds;
    renderWbTab();
    toast('关联案例已保存');
  } catch (err) { toast(err.message || '关联保存失败', true); }
}
function pickWbFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.style.position = 'fixed';
    inp.style.left = '-9999px';
    document.body.appendChild(inp);
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0] ? inp.files[0] : null;
      inp.remove();
      resolve(f);
    }, { once: true });
    inp.click();
  });
}
async function uploadWbDoc() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const f = await pickWbFile('.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,image/*');
  if (!f) return;
  const btn = $('wbDocUpload');
  if (btn) btn.disabled = true;
  try {
    await uploadWithProgress(`/api/products/${encodeURIComponent(wb.detail.id)}/documents`, f, $('wbDocProgress'));
    await refreshWbDetail();
    renderWbTab();
    void loadWbProjectFiles();
    await refreshListQuiet();
    toast('说明书上传成功');
  } catch (err) { toast(err.message || '上传失败', true); }
  finally { if (btn) btn.disabled = false; }
}
async function deleteWbDoc(docId) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !docId) return;
  if (!confirm('确定删除这份说明书？')) return;
  try {
    await api(`/api/products/${encodeURIComponent(wb.detail.id)}/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' });
    await refreshWbDetail();
    renderWbTab();
    void loadWbProjectFiles();
    toast('已删除说明书');
  } catch (err) { toast(err.message || '删除失败', true); }
}
async function setWbDocDownloadable(docId, checked, el) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !docId) return;
  try {
    const d = await api(`/api/products/${encodeURIComponent(wb.detail.id)}/documents/${encodeURIComponent(docId)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ downloadable: !!checked }),
    });
    if (d && d.documents) wb.detail.documents = d.documents;
    toast('说明书设置已保存');
  } catch (err) { if (el) el.checked = !checked; toast(err.message || '设置失败', true); }
}
async function uploadWbPoster() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const f = await pickWbFile('image/*,.pdf');
  if (!f) return;
  const btn = $('wbPosterUpload');
  if (btn) btn.disabled = true;
  try {
    await uploadWithProgress(`/api/products/${encodeURIComponent(wb.detail.id)}/posters`, f, $('wbPosterProgress'));
    await refreshWbDetail();
    renderWbTab();
    void loadWbProjectFiles();
    await refreshListQuiet();
    toast('海报上传成功');
  } catch (err) { toast(err.message || '上传失败', true); }
  finally { if (btn) btn.disabled = false; }
}
async function deleteWbPoster(posterId) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !posterId) return;
  if (!confirm('确定删除这张海报？')) return;
  try {
    await api(`/api/products/${encodeURIComponent(wb.detail.id)}/posters/${encodeURIComponent(posterId)}`, { method: 'DELETE' });
    await refreshWbDetail();
    renderWbTab();
    void loadWbProjectFiles();
    toast('已删除海报');
  } catch (err) { toast(err.message || '删除失败', true); }
}
async function setWbPosterDownloadable(posterId, checked, el) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !posterId) return;
  try {
    const d = await api(`/api/products/${encodeURIComponent(wb.detail.id)}/posters/${encodeURIComponent(posterId)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ downloadable: !!checked }),
    });
    if (d && d.posters) wb.detail.posters = d.posters;
    toast('海报设置已保存');
  } catch (err) { if (el) el.checked = !checked; toast(err.message || '设置失败', true); }
}
async function saveWbPolicy(policy) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !WB_POLICY[policy]) return;
  if (policy === 'password') { openWbPasswordModal(); return; }
  try {
    await api(`/api/products/${encodeURIComponent(wb.detail.id)}/download-policy`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy }),
    });
    wb.detail.downloadPolicy = policy;
    renderWbTab();
    toast('下载策略已更新');
  } catch (err) { toast(err.message || '下载策略更新失败', true); }
}
async function saveWbPassword(policy, password) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  await api(`/api/products/${encodeURIComponent(wb.detail.id)}/download-policy`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy, password }),
  });
  wb.detail.downloadPolicy = policy;
  renderWbTab();
  toast('下载策略已更新（已设置下载口令）');
}

/* ---------- 封面 ---------- */
/* ---------- 网页端导入模型：选文件 → 浏览器本地转 GLB → 上传 ---------- */
let _modelPickerEl = null;
function pickAndUploadWbModel() {
  if (wbReadOnlyBlock()) return;
  if (!state.wb) { toast('请先进入产品编辑', true); return; }
  if (!_modelPickerEl) {
    _modelPickerEl = document.createElement('input');
    _modelPickerEl.type = 'file';
    _modelPickerEl.accept = '.step,.stp,.iges,.igs,.brep,.glb';
    _modelPickerEl.multiple = true;
    _modelPickerEl.style.display = 'none';
    _modelPickerEl.addEventListener('change', () => {
      const picked = _modelPickerEl.files ? Array.from(_modelPickerEl.files) : [];
      _modelPickerEl.value = '';
      if (picked.length) uploadWbModel(picked);
    });
    document.body.appendChild(_modelPickerEl);
  }
  _modelPickerEl.click();
}

/* 上传模型（浏览器本地 WASM 转换优先，失败/不支持时自动回退服务器转换；支持分阶段进度与失败明细） */
/* ---------- 模型导入分阶段进度条 ---------- */
const WB_MODEL_STAGES = ['read', 'upload', 'convert', 'finish'];
const WB_LOCAL_CONVERT_TIMEOUT_MS = 30 * 60 * 1000;
const WB_PROGRESS_MODES = {
  browser: {
    order: ['read', 'convert', 'upload', 'finish'],
    labels: { read: '读取文件', convert: '浏览器转换', upload: '上传模型', finish: '保存/预览' }
  },
  server: {
    order: ['read', 'upload', 'convert', 'finish'],
    labels: { read: '读取文件', upload: '上传到云端', convert: '服务器转换', finish: '保存/预览' }
  },
  direct: {
    order: ['read', 'upload', 'finish'],
    labels: { read: '读取文件', upload: '上传 GLB', finish: '保存/预览' }
  }
};
let wbProgressMode = 'server';
function wbProgressConf() {
  return WB_PROGRESS_MODES[wbProgressMode] || WB_PROGRESS_MODES.server;
}
function wbProgressShow(title, mode) {
  const box = $('wbModelProgress');
  if (!box) return;
  wbProgressMode = (mode && WB_PROGRESS_MODES[mode]) ? mode : 'server';
  const conf = wbProgressConf();
  box.classList.remove('hidden');
  const t = $('wbmpTitle'); if (t) t.textContent = title || '模型导入';
  const n = $('wbmpNote'); if (n) n.textContent = '';
  const c = $('wbmpClose'); if (c) c.classList.add('hidden');
  WB_MODEL_STAGES.forEach((s) => {
    const r = box.querySelector('.wbmp-row[data-stage="' + s + '"]');
    if (!r) return;
    const show = conf.order.indexOf(s) >= 0;
    r.style.display = show ? '' : 'none';
    r.classList.remove('active', 'done', 'failed');
    const bar = r.querySelector('i'); if (bar) bar.style.width = '0%';
    const pct = r.querySelector('.wbmp-pct'); if (pct) pct.textContent = '0%';
    const name = r.querySelector('.wbmp-name');
    if (name && conf.labels[s]) name.textContent = conf.labels[s];
  });
  const rows = box.querySelector('.wbmp-rows');
  if (rows) {
    conf.order.forEach((s) => {
      const r = box.querySelector('.wbmp-row[data-stage="' + s + '"]');
      if (r) rows.appendChild(r);
    });
  }
}
function wbProgressSet(stage, pct, note) {
  const box = $('wbModelProgress');
  if (!box) return;
  const conf = wbProgressConf();
  const idx = conf.order.indexOf(stage);
  if (idx < 0) return;
  conf.order.forEach((s, i) => {
    const r = box.querySelector('.wbmp-row[data-stage="' + s + '"]');
    if (!r) return;
    if (i < idx) {
      r.classList.remove('active', 'failed'); r.classList.add('done');
      const bar = r.querySelector('i'); if (bar) bar.style.width = '100%';
      const p = r.querySelector('.wbmp-pct'); if (p) p.textContent = '100%';
    } else if (i === idx) {
      r.classList.remove('done', 'failed'); r.classList.add('active');
      const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      const bar = r.querySelector('i'); if (bar) bar.style.width = p + '%';
      const pctEl = r.querySelector('.wbmp-pct'); if (pctEl) pctEl.textContent = p + '%';
    }
  });
  if (note) { const n = $('wbmpNote'); if (n) n.textContent = note; }
}
function wbProgressDone(note) {
  const box = $('wbModelProgress');
  if (!box) return;
  wbProgressConf().order.forEach((s) => {
    const r = box.querySelector('.wbmp-row[data-stage="' + s + '"]');
    if (!r) return;
    r.classList.remove('active', 'failed'); r.classList.add('done');
    const bar = r.querySelector('i'); if (bar) bar.style.width = '100%';
    const p = r.querySelector('.wbmp-pct'); if (p) p.textContent = '100%';
  });
  const n = $('wbmpNote'); if (n) n.textContent = note || '完成';
  const c = $('wbmpClose'); if (c) c.classList.remove('hidden');
  setTimeout(() => { const b = $('wbModelProgress'); if (b) b.classList.add('hidden'); }, 8000);
}
function wbProgressFail(stage, msg) {
  const box = $('wbModelProgress');
  if (!box) return;
  const idx = WB_MODEL_STAGES.indexOf(stage);
  if (idx >= 0) {
    const r = box.querySelector('.wbmp-row[data-stage="' + stage + '"]');
    if (r) r.classList.add('failed');
  }
  const n = $('wbmpNote'); if (n) n.textContent = '失败：' + msg;
  const c = $('wbmpClose'); if (c) c.classList.remove('hidden');
}

function uploadModelForm(id, fd, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', BASE + '/api/products/' + encodeURIComponent(id) + '/model');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) { data = null; }
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
      else reject(new Error((data && data.error) || ('上传失败（HTTP ' + xhr.status + '）')));
    };
    xhr.onerror = () => reject(new Error('网络错误：上传中断（建议重试，或改用桌面端导入）'));
    xhr.ontimeout = () => reject(new Error('上传超时（网络较慢），可重试'));
    xhr.timeout = 30 * 60 * 1000;
    xhr.send(fd);
  });
}

function showModelImportError(files, stage, err, mode) {
  const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
  const file = list[0] || { name: '模型文件', size: 0 };
  const totalBytes = list.reduce((n, f) => n + (f.size || 0), 0);
  const sizeMb = (totalBytes / 1048576).toFixed(1);
  const msg = (err && err.message) ? err.message : String(err);
  const stageText = stage === 'upload'
    ? '上传阶段'
    : (stage === 'convert' ? (mode === 'browser' ? '浏览器本地转换阶段' : '服务器转换阶段')
      : (stage === 'finish' ? '保存阶段' : '读取/处理阶段'));
  const more = list.length > 1 ? ' 等 ' + list.length + ' 个文件' : '';
  const body = `<div style="line-height:1.8;font-size:13px">
    <div>文件：<b>${esc(file.name)}</b>${more}（合计 ${sizeMb} MB）</div>
    <div>失败环节：<b>${esc(stageText)}</b></div>
    <div style="margin-top:6px;padding:8px 10px;background:#fff2f0;border:1px solid #ffccc7;border-radius:8px;color:#a8071a;word-break:break-all">${esc(msg)}</div>
    <div style="margin-top:10px;color:#475467">说明：网页端模型转换优先在你的浏览器本地完成，不占用服务器 CPU；浏览器不支持、内存不足或本地转换失败时，会自动回退服务器后台转换。
      <br>可以点“重试”再试一次；如果模型本身损坏或过大，建议拆分后导入。</div>
  </div>`;
  openWbModal('模型导入失败', body, [
    { text: '重试', cls: 'pb-btn pb-btn-primary', onClick: () => { closeWbModal(); setTimeout(() => uploadWbModel(list), 100); } },
    { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: () => closeWbModal() },
  ], true);
}

/* 删除当前产品（同时从客户静态产品书中移除） */
async function deleteWbProduct() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb?.detail.capabilities?.delete) return;
  if (!confirm('删除产品「' + wb.detail.name + '」？') || !confirm('删除后不可恢复，并会同步从客户静态产品书中移除。确定删除？')) return;
  try { await api('/api/products/' + encodeURIComponent(wb.detail.id), { method: 'DELETE' }); toast('产品已删除（客户产品书同步移除）'); setTimeout(() => location.reload(), 600); }
  catch (e) { toast('删除失败：' + ((e && e.message) || e), true); }
}

/* 定图：把当前三维视图截取为产品封面 */
async function lockCoverFromStage() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const stage = $('wbStage');
  const frame = stage ? stage.querySelector('iframe') : null;
  if (!frame) { toast('三维视图还没加载出来，请稍后再试', 'info'); return; }
  try {
    const doc = frame.contentDocument;
    const canvas = doc ? doc.querySelector('canvas') : null;
    if (!canvas) { toast('没找到三维画布，请稍后再试', 'info'); return; }
    const W = 1600, H = 900;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#eef2f8';
    ctx.fillRect(0, 0, W, H);
    const sw = canvas.width, sh = canvas.height;
    const scale = Math.max(W / sw, H / sh);
    const dw = sw * scale, dh = sh * scale;
    ctx.drawImage(canvas, (W - dw) / 2, (H - dh) / 2, dw, dh);
    const dataUrl = out.toDataURL('image/png');
    const bin = atob(dataUrl.split(',')[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const blob = new Blob([u8], { type: 'image/png' });
    const file = new File([blob], 'cover-' + Date.now() + '.png', { type: 'image/png' });
    toast('正在用当前三维视图生成封面…', 'info');
    await uploadWithProgress(`/api/products/${encodeURIComponent(wb.detail.id)}/cover`, file, $('wbCoverProgress'));
    await refreshWbDetail();
    renderCover();
    void loadWbProjectFiles();
    await refreshListQuiet();
    toast('已定图：当前三维视图已设为产品封面');
  } catch (e) {
    console.error('[定图失败]', e);
    toast('定图失败：' + ((e && e.message) || e), true);
  }
}

async function publishWbBook() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  if (!wb.detail.model) { toast('请先导入模型再发布', 'info'); return; }
  if (!confirm('把当前模型发布到本地产品书？\n\n会更新本地阅读器中的该产品内容（完整零件 + 配色）。\n未设置分类的产品不会出现在左侧目录，但仍可通过链接打开。')) return;
  const id = wb.detail.id;
  try {
    toast('正在发布到本地产品书…', 'info');
    const data = await api('/api/products/' + encodeURIComponent(id) + '/publish-book', { method: 'POST' });
    await refreshWbDetail();
    renderWbBar();
    renderWbTab();
    openWbModal('已发布到本地产品书', `<div style="line-height:1.9;font-size:13px">
      <div>${esc(data.message || '发布成功')}</div>
      <div style="margin-top:8px">本机预览链接：<br><a href="${esc(BASE + data.url)}" target="_blank" rel="noopener" style="word-break:break-all">${esc(location.origin + BASE + data.url)}</a></div>
      <div style="margin-top:8px;color:#475467">如果产品还没有分类，左侧目录里看不到它，可以先用上面的链接访问；建议先在右侧设置「分类」再发布。</div>
    </div>`, [{ text: '关闭', cls: 'pb-btn pb-btn-primary', onClick: () => closeWbModal() }], true);
    toast('已发布到本地产品书');
  } catch (err) {
    toast('发布失败：' + ((err && err.message) || err), true);
  }
}

async function reconvertWbModel() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  if (state.wbModelBusy) { toast('正在处理模型，请稍候…', 'info'); return; }
  if (!confirm('用已上传的 STEP 原文件重新转换模型？\n\n会生成一个新的模型版本（重新配色、重新生成几何），约 1~3 分钟。')) return;
  const id = wb.detail.id;
  state.wbModelBusy = true;
  wbProgressShow('重新转换模型');
  wbProgressSet('read', 100, '使用已上传的 STEP 原文件');
  wbProgressSet('upload', 100);
  let timer = null;
  try {
    const data = await api('/api/products/' + encodeURIComponent(id) + '/model/reconvert', { method: 'POST' });
    const t0 = Date.now();
    const estSec = 180;
    timer = setInterval(() => {
      const el = Math.round((Date.now() - t0) / 1000);
      const pct = Math.min(95, Math.round((el / estSec) * 100));
      wbProgressSet('convert', pct, '服务器转换中…已用 ' + el + ' 秒，预计约 ' + estSec + ' 秒');
    }, 1000);
    for (;;) {
      await new Promise((r) => setTimeout(r, 2500));
      let st = null;
      try { st = await api('/api/products/' + encodeURIComponent(id) + '/model-status'); } catch (e) { st = null; }
      if (st && st.status === 'success') { clearInterval(timer); timer = null; wbProgressSet('convert', 100); wbProgressSet('finish', 100); break; }
      if (st && st.status === 'failed') { clearInterval(timer); timer = null; throw new Error(st.error || '重新转换失败'); }
      if (Date.now() - t0 > 120 * 60 * 1000) { clearInterval(timer); timer = null; throw new Error('重新转换超时（超过 120 分钟）'); }
    }
    await refreshWbDetail();
    renderStage();
    renderWbBar();
    renderWbTab();
    void loadWbProjectFiles();
    const mv = state.wb && state.wb.detail.model;
    wbProgressDone('模型已重新转换' + (mv && mv.version ? '（v' + mv.version + '）' : ''));
  } catch (err) {
    if (timer) clearInterval(timer);
    console.error('[重新转换失败]', err);
    wbProgressFail('convert', (err && err.message) ? err.message : String(err));
    toast('重新转换失败：' + ((err && err.message) || err), true);
  } finally {
    state.wbModelBusy = false;
  }
}

async function uploadWbModel(input) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  if (state.wbModelBusy) { toast('正在导入模型，请稍候…', 'info'); return; }
  const files = (Array.isArray(input) ? input : [input]).filter(Boolean);
  if (!files.length) return;
  const first = files[0];
  const name = String(first.name || '模型');
  const lower = name.toLowerCase();
  const allGlb = files.every((x) => /\.glb$/i.test(x.name || ''));
  const isGlb = allGlb && files.length === 1;
  const totalBytes = files.reduce((n, x) => n + (x.size || 0), 0);
  const sizeMb = totalBytes / 1048576;
  const canLocal = !isGlb && !!(window.PBModelConvert && typeof window.PBModelConvert.filesToGlb === 'function');
  if (!isGlb && sizeMb > 30) {
    const label = files.length > 1 ? ('已选择 ' + files.length + ' 个文件（合计 ' + sizeMb.toFixed(1) + ' MB）') : ('该模型 ' + sizeMb.toFixed(1) + ' MB');
    const how = canLocal
      ? '将在你的浏览器本地转换，不占用服务器 CPU。转换期间请保持本页面打开；文件越大耗时越长，若浏览器内存不足或转换失败，会自动回退服务器转换。'
      : '将上传到服务器后台转换。';
    const go = confirm(label + '，' + how + (canLocal && sizeMb > 350 ? '\n\n注意：文件超过 350MB，浏览器本地转换可能需要较长时间，存在内存不足失败的风险。' : '') + '\n\n继续吗？');
    if (!go) { toast('已取消', 'info'); return; }
  }
  const id = wb.detail.id;
  const title = files.length > 1 ? ('模型合并导入：' + files.length + ' 个文件（合计 ' + sizeMb.toFixed(1) + ' MB）') : ('模型导入：' + name + '（' + sizeMb.toFixed(1) + ' MB）');
  let mode = isGlb ? 'direct' : (canLocal ? 'browser' : 'server');
  let stage = 'read';
  let localGlb = null;
  let localConverted = false;
  let localError = null;
  let localSeconds = 0;
  state.wbModelBusy = true;
  wbProgressShow(title, mode);
  wbProgressSet('read', 100, '文件已读取');
  try {
    /* 优先在操作者浏览器本地转换，服务器只负责接收结果和保存 */
    if (!isGlb && canLocal) {
      stage = 'convert';
      const t0 = Date.now();
      const estSec = Math.max(20, Math.round(sizeMb * 3) + 20);
      let lastMsg = '';
      let timer = null;
      wbProgressSet('convert', 5, '浏览器本地转换中…（本机 CPU 计算，不占用服务器）');
      timer = setInterval(() => {
        const elapsed = Math.round((Date.now() - t0) / 1000);
        const pct = Math.min(95, 5 + Math.round((elapsed / estSec) * 90));
        wbProgressSet('convert', pct, '浏览器本地转换中…已用 ' + elapsed + ' 秒' + (lastMsg ? ' · ' + lastMsg : ''));
      }, 1000);
      try {
        localGlb = await window.PBModelConvert.filesToGlb(files, (msg) => { lastMsg = String(msg || ''); }, { timeoutMs: WB_LOCAL_CONVERT_TIMEOUT_MS });
        localConverted = true;
        localSeconds = Math.round((Date.now() - t0) / 1000);
        if (timer) { clearInterval(timer); timer = null; }
        wbProgressSet('convert', 100, '浏览器本地转换完成（' + localSeconds + ' 秒）');
      } catch (e) {
        if (timer) { clearInterval(timer); timer = null; }
        localError = e;
        console.warn('[模型导入] 浏览器本地转换失败，回退服务器转换：', e);
        mode = 'server';
        stage = 'read';
        wbProgressShow(title, 'server');
        wbProgressSet('read', 100, '浏览器本地转换失败，已回退服务器转换');
        wbProgressSet('upload', 0, '准备上传源文件…');
        toast('浏览器本地转换失败，已回退服务器转换：' + (((e && e.message) ? e.message : String(e)).slice(0, 100)), true);
      }
    }

    const fd = new FormData();
    let uploadNote = '';
    if (isGlb) {
      fd.append('glb', first, name);
      fd.append('engine', 'direct-glb');
      fd.append('engineVersion', '');
      uploadNote = '正在上传 GLB…';
    } else if (localConverted) {
      files.forEach((x) => fd.append('file', x, String(x.name || 'model.step')));
      const glbFile = new File([localGlb], 'model.glb', { type: 'model/gltf-binary' });
      fd.append('glb', glbFile, glbFile.name);
      fd.append('engine', 'browser-wasm');
      fd.append('engineVersion', '0.0.23');
      uploadNote = '正在上传源文件与 GLB…';
    } else {
      files.forEach((x) => fd.append('file', x, String(x.name || 'model.step')));
      fd.append('engine', 'server-wasm');
      fd.append('engineVersion', '0.0.23');
      uploadNote = '正在上传源文件…';
    }
    stage = 'upload';
    wbProgressSet('upload', 0, uploadNote);
    let upPct = -1;
    const data = await uploadModelForm(id, fd, (p) => {
      const v = Math.round(p * 100);
      if (v >= upPct) { upPct = v; wbProgressSet('upload', v, uploadNote + v + '%'); }
    });
    if (data && data.convertStatus === 'converting') {
      stage = 'convert';
      if (mode !== 'server') {
        mode = 'server';
        wbProgressShow(title, 'server');
        wbProgressSet('read', 100);
        wbProgressSet('upload', 100, '已上传，等待服务器转换');
      }
      wbProgressSet('upload', 100);
      const t0 = Date.now();
      const estSec = Math.max(20, Math.round(sizeMb * (sizeMb > 150 ? 4.2 : 2.6)) + 20);
      let timer = setInterval(() => {
        const elapsed = Math.round((Date.now() - t0) / 1000);
        const pct = Math.min(95, Math.round((elapsed / estSec) * 100));
        wbProgressSet('convert', pct, '服务器转换中…已用 ' + elapsed + ' 秒，预计约 ' + estSec + ' 秒');
      }, 1000);
      try {
        for (;;) {
          await new Promise((r) => setTimeout(r, 2500));
          let st = null;
          try { st = await api('/api/products/' + encodeURIComponent(id) + '/model-status'); } catch (e) { st = null; }
          const elapsed = Math.round((Date.now() - t0) / 1000);
          if (st && st.status === 'success') { clearInterval(timer); timer = null; wbProgressSet('convert', 100, '服务器转换完成（' + elapsed + ' 秒）'); break; }
          if (st && st.status === 'failed') { clearInterval(timer); timer = null; throw new Error(st.error || '服务器转换失败'); }
          if (elapsed > 120 * 60) { clearInterval(timer); timer = null; throw new Error('服务器转换超时（超过 120 分钟）'); }
        }
      } catch (e) { if (timer) clearInterval(timer); throw e; }
      stage = 'finish';
      wbProgressSet('finish', 100, '正在刷新预览…');
    } else {
      wbProgressSet('upload', 100);
      if (mode === 'server') wbProgressSet('convert', 100);
      stage = 'finish';
      wbProgressSet('finish', 100);
    }
    await refreshWbDetail();
    renderStage();
    renderWbBar();
    renderWbTab();
    void loadWbProjectFiles();
    const mv = state.wb && state.wb.detail && state.wb.detail.model;
    const modeNote = localConverted ? ' · 浏览器本地转换' : (!isGlb && mode === 'server' ? ' · 服务器转换' : '');
    wbProgressDone('模型已导入并保存' + (mv && mv.version ? '（v' + mv.version + '）' : '') + modeNote);
  } catch (err) {
    console.error('[模型导入失败]', stage, err);
    let displayErr = err;
    if (localError) {
      const localMsg = (localError && localError.message) ? localError.message : String(localError);
      const serverMsg = (err && err.message) ? err.message : String(err);
      displayErr = new Error('浏览器本地转换失败（' + localMsg.slice(0, 200) + '）；回退服务器后：' + serverMsg);
    }
    const errMsg = (displayErr && displayErr.message) ? displayErr.message : String(displayErr);
    const failStage = stage === 'finish' ? (mode === 'direct' ? 'upload' : 'convert') : stage;
    wbProgressFail(failStage, errMsg);
    showModelImportError(files, stage, displayErr, mode);
  } finally {
    state.wbModelBusy = false;
  }
}
async function uploadWbCover(file) {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !file) return;
  const input = $('wbCoverFile');
  if (input) input.disabled = true;
  try {
    await uploadWithProgress(`/api/products/${encodeURIComponent(wb.detail.id)}/cover`, file, $('wbCoverProgress'));
    await refreshWbDetail();
    renderCover();
    void loadWbProjectFiles();
    await refreshListQuiet();
    toast('封面已更新');
  } catch (err) { toast(err.message || '封面上传失败', true); }
  finally { if (input) { input.disabled = false; input.value = ''; } }
}
async function removeWbCover() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb || !wb.detail.coverAssetId) return;
  try {
    const d = await api(`/api/products/${encodeURIComponent(wb.detail.id)}/cover`, { method: 'DELETE' });
    if (d && d.id) wb.detail = { ...wb.detail, ...d };
    else wb.detail.coverAssetId = null;
    renderCover();
    void loadWbProjectFiles();
    await refreshListQuiet();
    toast('已移除封面');
  } catch (err) { toast(err.message || '移除封面失败', true); }
}

/* ---------- 工作台弹窗 ---------- */
const WB_MODAL_TITLES = {};
function openWbModal(title, bodyHtml, buttons, wide) {
  $('wbModalTitle').textContent = title || '提示';
  $('wbModalBody').innerHTML = bodyHtml || '';
  const box = $('wbModalBox');
  box.classList.toggle('pb-modal-wide', !!wide);
  const foot = $('wbModalFoot');
  foot.innerHTML = '';
  (buttons || []).forEach((b) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = b.cls || 'pb-btn pb-btn-ghost';
    el.textContent = b.text;
    el.addEventListener('click', () => { try { b.onClick && b.onClick(); } catch (e) { console.error(e); } });
    foot.appendChild(el);
  });
  $('wbModal').classList.remove('hidden');
  const first = $('wbModalBody').querySelector('input, textarea');
  if (first) setTimeout(() => first.focus(), 40);
}
function closeWbModal() {
  const m = $('wbModal');
  if (m) m.classList.add('hidden');
}
function openWbBasicsModal() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const f = wb.form;
  const body = `
    <div class="pb-field"><label>产品编号</label><input class="pb-input" id="wbEditProductNo" value="${esc(f.productNo)}" /></div>
    <div class="pb-field"><label>产品简介（客户可见）</label><textarea class="pb-textarea" id="wbEditIntro" rows="3">${esc(f.intro)}</textarea></div>
    <div class="pb-field"><label>标签（逗号分隔）</label><input class="pb-input" id="wbEditTags" value="${esc(f.tagsText)}" /></div>
    <div class="pb-field"><label>内部备注（仅管理员可见，不导出）</label><textarea class="pb-textarea" id="wbEditInternalNote" rows="2">${esc(f.internalNote)}</textarea></div>`;
  openWbModal('基础资料与内部备注', body, [
    { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    {
      text: '完成', cls: 'pb-btn pb-btn-primary',
      onClick: () => {
        wb.form.productNo = $('wbEditProductNo').value;
        wb.form.intro = $('wbEditIntro').value;
        wb.form.tagsText = $('wbEditTags').value;
        wb.form.internalNote = $('wbEditInternalNote').value;
        renderWbIntro();
        closeWbModal();
        markWbDirty();
        toast('修改已写入编辑区，点击顶部“保存修改”生效', 'info');
      },
    },
  ]);
}
function openWbModelLinkModal() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  if (!wb.detail.model) { toast('该产品还没有可显示的三维模型', true); return; }
  const mobile = bookEmbedUrl(wb.detail.id);
  const local = location.origin + bookEmbedPath(wb.detail.id);
  const body = `
    <div class="pb-info-bar" style="font-size:13px;line-height:1.7">客户用手机 / 平板打开下面的链接即可查看当前产品的三维视图；电脑需保持运行且链接所在站点可访问。</div>
    <div class="pb-field" style="margin-top:12px"><label>手机 / 平板链接</label><input class="pb-input" id="wbMobileLinkInput" readonly value="${esc(mobile)}" onfocus="this.select()" /></div>
    <div class="pb-field"><label>本机测试链接</label><input class="pb-input" id="wbLocalLinkInput" readonly value="${esc(local)}" onfocus="this.select()" /></div>
    <div class="pb-info-bar" style="margin-top:12px;border:1px solid rgba(77,157,255,.38);background:rgba(77,157,255,.08)">
      <div style="font-size:13px;line-height:1.7"><b>离线 HTML（推荐发给客户）：</b>把当前产品的三维预览保存为一个单独的 HTML 文件，<b>与在线查看器完全一致</b>（装配树、旋转 / 平移 / 缩放 / 标准视图 / 剖切 / 测量 / 地面网格 / 阴影 / 显示 / 全屏、爆炸展示、零件统计），模型与查看器全部内嵌；<b>无需网络、无需服务器、电脑关机也能看</b>。发到手机或平板后用浏览器打开即可。</div>
    </div>
    <div class="pb-text-3" style="font-size:12px;line-height:1.7;margin-top:8px">提示：上面的链接与客户产品书使用同一套只读三维 Viewer；若产品未发布或云端静态书尚未同步，客户可能看不到最新模型。离线 HTML 文件大小取决于模型，一般 2–200MB。</div>`;
  openWbModal('三维预览链接（手机 / 平板）', body, [
    { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    { text: '复制本机测试链接', cls: 'pb-btn pb-btn-secondary', onClick: () => copyText(local) },
    { text: '复制手机链接', cls: 'pb-btn pb-btn-secondary', onClick: () => copyText(mobile) },
    { text: '保存离线三维 HTML', cls: 'pb-btn pb-btn-primary', onClick: () => { void saveOfflineModelHtml(); } },
  ], true);
}

/* 大模型的 ArrayBuffer 转 base64：分块拼接，避免栈溢出 */
function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/* 生成单文件离线三维预览 HTML：与在线产品书同一套 Viewer（含装配树 / 工具栏 / 爆炸 / 测量） */
function buildOfflineViewerHtml(opts) {
  const css = String((opts && opts.css) || '');
  const viewerJs = String((opts && opts.viewerJs) || '');
  const data = (opts && opts.data) || {};
  const title = String((opts && opts.title) || '产品三维预览');
  const productId = String((opts && opts.productId) || '');
  const safeTitle = title.replace(/[<>&]/g, '');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${safeTitle} · 三维预览</title>
<style>${css}
/* 离线单文件兜底：确保装配树文字颜色正确（避免嵌入模式继承白色字） */
.pb-tree-overlay,.pb-tree-row,.pb-tree-name{color:#1A2233!important}.pb-tree-row.active,.pb-tree-row.active .pb-tree-name{color:#1D70FF!important}
</style>
</head>
<body>
<div id="root"></div>
<script>window.__PB_DATA__=${JSON.stringify(data).replace(/</g,'\\u003c')};window.__PB_EMBED__=${JSON.stringify(productId)};</script>
<script type="module">${viewerJs}</script>
</body></html>`;
}

/* 保存离线三维 HTML：读取实时预览数据 + 模型 + 在线查看器资源，打包成单个 HTML */
async function saveOfflineModelHtml() {
  const wb = state.wb;
  if (!wb) return;
  const pid = wb.detail.id;
  const base = location.pathname.replace(/[^/]*$/, '');
  const previewBase = (wb.readOnly && wb.shareId)
    ? (base + 'live-preview-share/' + encodeURIComponent(wb.shareId) + '/' + encodeURIComponent(pid) + '/')
    : (base + 'live-preview/' + encodeURIComponent(pid) + '/');
  const name = (wb.detail.name || '产品三维预览').trim();
  const code = (wb.detail.modelCode || '').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  offlineProgressShow('准备离线三维…');
  try {
    /* 1) 实时预览数据：包含装配树、包围盒、零件统计 */
    offlineProgressSet(8, '读取三维预览数据…');
    await sleep(20);
    const dataRes = await fetch(previewBase + 'data.json', { credentials: 'same-origin' });
    if (!dataRes.ok) throw new Error('读取三维预览数据失败（HTTP ' + dataRes.status + '）');
    const full = await dataRes.json();
    const product = (full.products || [])[0];
    if (!product || !product.model || !product.model.glbRef || !product.model.glbRef.path) throw new Error('该产品没有可用的三维模型');

    /* 2) 模型 GLB → data URI 内嵌 */
    offlineProgressSet(25, '读取三维模型…');
    await sleep(20);
    const glbRes = await fetch(previewBase + 'model.glb', { credentials: 'same-origin' });
    if (!glbRes.ok) throw new Error('读取三维模型失败（HTTP ' + glbRes.status + '）');
    const glbBuf = await glbRes.arrayBuffer();
    if (!glbBuf || glbBuf.byteLength < 20) throw new Error('三维模型数据为空');
    if (glbBuf.byteLength > 200 * 1024 * 1024) throw new Error('模型超过 200MB，不适合打成单个 HTML；请先压缩模型或改用在线预览链接');
    offlineProgressSet(42, '模型编码内嵌（' + Math.round(glbBuf.byteLength / 1048576) + ' MB）…');
    await sleep(20);
    product.model.glbRef.path = 'data:model/gltf-binary;base64,' + bufToBase64(glbBuf);

    /* 3) 在线查看器资源（与产品书完全同一套） */
    offlineProgressSet(62, '读取三维查看器资源…');
    await sleep(20);
    const pageRes = await fetch(previewBase + 'index.html', { credentials: 'same-origin' });
    if (!pageRes.ok) throw new Error('读取三维查看器入口失败（HTTP ' + pageRes.status + '）');
    const bookHtml = await pageRes.text();
    const jsMatch = /<script[^>]+src="\.?\/?([^"]*assets\/[^"]+\.js)"/.exec(bookHtml);
    const cssMatch = /href="\.?\/?([^"]*assets\/[^"]+\.css)"/.exec(bookHtml);
    if (!jsMatch || !cssMatch) throw new Error('未找到三维查看器资源，请确认产品书已生成');
    const assetBase = previewBase;
    const cssRes = await fetch(assetBase + cssMatch[1].replace(/^\.\//, ''), { credentials: 'same-origin' });
    const jsRes = await fetch(assetBase + jsMatch[1].replace(/^\.\//, ''), { credentials: 'same-origin' });
    if (!cssRes.ok || !jsRes.ok) throw new Error('读取三维查看器资源失败（HTTP ' + (cssRes.ok ? jsRes.status : cssRes.status) + '）');
    let viewerJs = await jsRes.text();
    const css = await cssRes.text();

    /* 4) 把 data.json 读取与入口参数改为内联，实现离线单文件（兼容新旧查看器） */
    offlineProgressSet(78, '注入离线数据与入口参数…');
    await sleep(20);
    const fetchAnchor = 'await fetch("./data.json",{cache:"no-cache"})';
    /* 新查看器已原生支持 window.__PB_DATA__ / window.__PB_EMBED__，无需再改压缩代码；
       旧查看器仍按原有锚点注入，保持离线导出兼容。 */
    if (!viewerJs.includes('window.__PB_DATA__')) {
      if (!viewerJs.includes(fetchAnchor)) throw new Error('三维查看器版本与离线导出不匹配，请更新产品书管理端');
      viewerJs = viewerJs.replace(fetchAnchor, 'await Promise.resolve({ok:true,json:async()=>window.__PB_DATA__})');
    }
    if (!viewerJs.includes('window.__PB_EMBED__')) {
      const embedAnchors = [
        'const gL=new URLSearchParams(window.location.search),ZC=gL.get("embed3d")',
        'const vL=new URLSearchParams(window.location.search),JC=vL.get("embed3d")',
      ];
      const embedAnchor = embedAnchors.find((a) => viewerJs.includes(a));
      if (!embedAnchor) throw new Error('三维查看器版本与离线导出不匹配，请更新产品书管理端');
      const forcedEmbed = embedAnchor.replace(/=(\w+)\.get\("embed3d"\)/, '=(window.__PB_EMBED__||$1.get("embed3d"))');
      viewerJs = viewerJs.replace(embedAnchor, forcedEmbed);
    }

    /* 5) 只保留当前产品，去掉无关的分类 / 案例，减小体积 */
    offlineProgressSet(90, '生成离线 HTML 文件…');
    await sleep(20);
    const slim = {
      schemaVersion: full.schemaVersion || 1,
      title: product.name || name,
      company: full.company || {},
      categories: [],
      products: [product],
      cases: [],
    };
    const html = buildOfflineViewerHtml({ css: css, viewerJs: viewerJs, data: slim, title: product.name || name, productId: product.id });
    const safe = (name + (code ? '_' + code : '')).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safe + '_三维预览.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    offlineProgressDone('离线三维 HTML 已生成，正在下载…');
    toast('离线三维 HTML 已保存：与在线查看器一致，发到手机 / 平板后无网也能交互查看');
  } catch (err) {
    offlineProgressHide();
    toast((err && err.message) || '生成离线三维 HTML 失败', true);
  }
}
function openWbShareModal() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const url = bookProductUrl(wb.detail.id);
  const body = `
    <div class="pb-info-bar" style="font-size:13px;line-height:1.7">把下面链接直接发给客户，即可打开该产品的只读页面。</div>
    <div class="pb-field" style="margin-top:12px"><label>单品分享链接</label><input class="pb-input" id="wbShareLinkInput" readonly value="${esc(url)}" onfocus="this.select()" /></div>`;
  openWbModal('分享单品', body, [
    { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    { text: '打开链接', cls: 'pb-btn pb-btn-secondary', onClick: () => window.open(url, '_blank', 'noopener') },
    { text: '复制链接', cls: 'pb-btn pb-btn-primary', onClick: () => copyText(url) },
  ], true);
}
function openWbConflict(err) {
  openWbModal('版本冲突：检测到他人已修改', `
    <div style="color:var(--pb-text-2);font-size:14px">${esc((err && err.message) || '产品已被他人修改')}</div>
    <div class="pb-info-bar" style="margin-top:12px">建议先“载入最新版”合并修改，或确需覆盖时显式确认。</div>`,
  [
    { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    {
      text: '载入最新版', cls: 'pb-btn pb-btn-ghost',
      onClick: async () => {
        closeWbModal();
        try {
          await refreshWbDetail();
          state.wb.form = wbFormFromDetail(state.wb.detail);
          state.wb.price = { type: (state.wb.detail.price && state.wb.detail.price.priceType) || 'inquiry', amount: '', amountMax: '', unit: '套', tax: true };
          state.wb.dirty = false;
          renderWorkbench();
          toast('已载入最新版本，请重新编辑', 'info');
        } catch (e) { toast(e.message || '载入失败', true); }
      },
    },
    { text: '强制覆盖（当前修订号）', cls: 'pb-btn pb-btn-primary', onClick: () => { closeWbModal(); saveBasicInfo(true); } },
  ]);
}
function openWbPasswordModal() {
  const body = `
    <div class="pb-field"><label>下载口令（8-64 个字符）</label><input class="pb-input" id="wbPasswordInput" type="text" autocomplete="off" /></div>
    <div class="pb-text-3" style="font-size:12px;line-height:1.7">设置后客户需输入该口令才能下载 STEP 文件；口令只保存哈希，不存明文。</div>`;
  openWbModal('设置 STEP 下载口令', body, [
    { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: closeWbModal },
    {
      text: '保存', cls: 'pb-btn pb-btn-primary',
      onClick: async () => {
        const pwd = $('wbPasswordInput').value;
        if (!pwd || pwd.length < 8 || pwd.length > 64) { toast('口令长度需为 8-64 个字符', true); return; }
        try { closeWbModal(); await saveWbPassword('password', pwd); }
        catch (e) { toast(e.message || '设置失败', true); }
      },
    },
  ]);
}

/* ---------- 客户视图预览 ---------- */
function openWbPreview() {
  if (wbReadOnlyBlock()) return;
  const wb = state.wb;
  if (!wb) return;
  const overlay = $('wbPreviewOverlay');
  const frame = $('wbPreviewFrame');
  frame.src = bookProductPath(wb.detail.id);
  overlay.classList.remove('hidden');
}
function closeWbPreview() {
  const overlay = $('wbPreviewOverlay');
  if (!overlay || overlay.classList.contains('hidden')) return;
  overlay.classList.add('hidden');
  const frame = $('wbPreviewFrame');
  if (frame) frame.src = 'about:blank';
}

/* ---------- 工作台事件 ---------- */
function wireWorkbench() {
  const wbRoot = $('workbench');
  if (!wbRoot) return;
  if (!window.__pbWbHistoryGuardInstalled) {
    window.__pbWbHistoryGuardInstalled = true;
    window.addEventListener('popstate', onWbHistoryBack);
  }
  $('wbBack').addEventListener('click', exitWorkbench);
  $('wbSave').addEventListener('click', () => saveBasicInfo(false));
  $('wbModelLink').addEventListener('click', openWbModelLinkModal);
  const wbOfflineSave = $('wbOfflineSave');
  if (wbOfflineSave) wbOfflineSave.addEventListener('click', () => { void saveOfflineModelHtml(); });
  $('wbPreview').addEventListener('click', openWbPreview);
  $('wbPreviewBack').addEventListener('click', closeWbPreview);
  $('wbShare').addEventListener('click', openWbShareModal);
  const saveFoot = $('wbSaveFoot');
  if (saveFoot) saveFoot.addEventListener('click', () => { void saveBasicInfo(false); });
  const introEdit = $('wbIntroEdit');
  if (introEdit) introEdit.addEventListener('click', openWbBasicsModal);
  const paramsToggle = $('wbParamsToggle');
  if (paramsToggle) paramsToggle.addEventListener('click', () => {
    if (!state.wb) return;
    state.wb.paramsEditing = !state.wb.paramsEditing;
    renderWbParams();
  });
  const priceSummary = $('wbPriceSummary');
  if (priceSummary) priceSummary.addEventListener('click', openWbPriceModal);
  const priceCancel = $('wbPriceCancel');
  if (priceCancel) priceCancel.addEventListener('click', closeWbPriceModal);
  const priceModal = $('wbPriceModal');
  if (priceModal) priceModal.addEventListener('click', (e) => { if (e.target === priceModal) closeWbPriceModal(); });
  const moreBtn = $('wbMoreBtn');
  const moreMenu = $('wbMoreMenu');
  if (moreBtn && moreMenu) {
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      moreMenu.classList.toggle('hidden');
      moreBtn.setAttribute('aria-expanded', moreMenu.classList.contains('hidden') ? 'false' : 'true');
    });
    moreMenu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-wbmore]');
      if (!b) return;
      moreMenu.classList.add('hidden');
      moreBtn.setAttribute('aria-expanded', 'false');
      if (b.dataset.wbmore === 'basics') openWbBasicsModal();
      else if (b.dataset.wbmore === 'preview') openWbPreview();
      else if (b.dataset.wbmore === 'delete') void deleteWbProduct();
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#wbMoreMenu,#wbMoreBtn')) {
        moreMenu.classList.add('hidden');
        moreBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }
  const accPairs = [['wbDocsHead', 'wbDocsAcc'], ['wbCasesHead', 'wbCasesAcc'], ['wbPublishHead', 'wbPublishAcc']];
  accPairs.forEach(([headId, accId]) => {
    const head = $(headId);
    const acc = $(accId);
    if (!head || !acc) return;
    head.addEventListener('click', () => {
      const open = acc.classList.toggle('is-open');
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      const body = acc.querySelector('.pb-insp-acc-body');
      if (body) body.classList.toggle('hidden', !open);
    });
  });
  ['wbReconvert', 'wbReplaceModelTop', 'wbDeleteProduct', 'wbLockCover', 'wbPublishBook', 'wbmpClose'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', () => {
      if (id === 'wbReconvert') void reconvertWbModel();
      else if (id === 'wbReplaceModelTop') pickAndUploadWbModel();
      else if (id === 'wbDeleteProduct') void deleteWbProduct();
      else if (id === 'wbLockCover') void lockCoverFromStage();
      else if (id === 'wbPublishBook') void publishWbBook();
      else if (id === 'wbmpClose') { const b = $('wbModelProgress'); if (b) b.classList.add('hidden'); }
    });
  });
  $('wbNameInput').addEventListener('input', () => {
    if (!state.wb) return;
    state.wb.form.name = $('wbNameInput').value;
    $('wbName').textContent = state.wb.form.name || '未命名产品';
    markWbDirty();
  });
  $('wbModelInput').addEventListener('input', () => {
    if (!state.wb) return;
    state.wb.form.modelCode = $('wbModelInput').value;
    const code = $('wbPanelCode');
    if (code) code.textContent = state.wb.form.modelCode || '未填写型号';
    markWbDirty();
  });
  $('wbStatusSelect').addEventListener('change', () => {
    if (!state.wb) return;
    state.wb.form.status = $('wbStatusSelect').value;
    markWbDirty();
  });
  $('wbCategoryPath').addEventListener('change', () => {
    if (!state.wb) return;
    const select = $('wbCategoryPath');
    const id = select.value;
    if (id === '__new__') {
      select.value = state.wb.form.categoryId || '';
      void createWbCategory(null);
      return;
    }
    state.wb.form.categoryId = id || '';
    state.wb.selectedCategoryId = id || null;
    let cur = id ? state.categories.find((c) => c.id === id) : null;
    let guard = 0;
    while (cur && cur.parentId && guard++ < 12) {
      state.wb.openCats.add(cur.parentId);
      cur = state.categories.find((c) => c.id === cur.parentId);
    }
    renderWbCategoryOptions();
    renderWbTree();
    markWbDirty();
  });
  $('wbCoverFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) uploadWbCover(f);
  });
  $('wbCoverRemove').addEventListener('click', removeWbCover);
  $('wbPriceType').addEventListener('change', () => {
    if (!state.wb) return;
    state.wb.price.type = $('wbPriceType').value;
    renderPrice();
  });
  $('wbPriceSave').addEventListener('click', savePriceWb);
  $('wbCategoryTree').addEventListener('click', (e) => {
    if (!state.wb) return;
    const addBtn = e.target.closest('[data-wbadd]');
    if (addBtn) {
      e.stopPropagation();
      createWbCategory(addBtn.getAttribute('data-wbadd'));
      return;
    }
    const toggle = e.target.closest('[data-wbtoggle]');
    if (toggle) {
      e.stopPropagation();
      const id = toggle.dataset.wbtoggle;
      if (state.wb.openCats.has(id)) state.wb.openCats.delete(id);
      else state.wb.openCats.add(id);
      renderWbTree();
      return;
    }
    const item = e.target.closest('[data-wbcat]');
    if (!item) return;
    const id = item.dataset.wbcat || '';
    state.wb.form.categoryId = id;
    state.wb.selectedCategoryId = id || null;
    renderWbCategoryOptions();
    renderWbTree();
    markWbDirty();
  });
  const wbCatSearchInput = $('wbCatSearch');
  if (wbCatSearchInput) {
    wbCatSearchInput.addEventListener('input', () => {
      if (!state.wb) return;
      state.wb.catSearch = wbCatSearchInput.value;
      renderWbTree();
    });
  }
  const wbCatAddRoot = $('wbCatAddRoot');
  if (wbCatAddRoot) wbCatAddRoot.addEventListener('click', () => createWbCategory(null));
  wbRoot.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-wb-nav]');
    if (!nav) return;
    if (nav.dataset.wbNav === 'products') exitWorkbench();
    else toast('编辑产品时请先保存并返回产品库', 'info');
  });
  $('wbStage').addEventListener('click', (e) => {
    if (e.target.closest('[data-wb-import]')) pickAndUploadWbModel();
  });
  $('wbModal').addEventListener('click', (e) => {
    if (e.target !== $('wbModal')) return;
    if (_wbProjectUploading) { toast('完整项目正在上传，请等待完成', true); return; }
    closeWbModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('wbModal').classList.contains('hidden')) {
      if (_wbProjectUploading) { toast('完整项目正在上传，请等待完成', true); return; }
      closeWbModal();
    }
    else if (!$('wbPreviewOverlay').classList.contains('hidden')) closeWbPreview();
  });
}


/* 三维查看（复用手机版同一套 ReadOnlyViewer） */
function open3DViewer() {
  if (!state.current) { toast('请先选择产品', true); return; }
  const modal = $('viewerModal');
  const frame = $('viewerFrame');
  const loading = $('viewerLoading');
  $('viewerTitle').textContent = [state.current.name, state.current.modelCode].filter(Boolean).join(' · ');
  loading.classList.remove('hidden');
  frame.onload = () => { setTimeout(() => loading.classList.add('hidden'), 400); };
  frame.src = bookEmbedPath(state.current.id) + '&t=' + Date.now();
  modal.classList.remove('hidden');
}
function close3DViewer() {
  const modal = $('viewerModal');
  const frame = $('viewerFrame');
  modal.classList.add('hidden');
  frame.onload = null;
  frame.src = 'about:blank';
}

$('viewerClose').addEventListener('click', close3DViewer);
$('viewerModal').addEventListener('click', (e) => { if (e.target === $('viewerModal')) close3DViewer(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('viewerModal').classList.contains('hidden')) close3DViewer(); });
