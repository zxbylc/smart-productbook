'use strict';
/* 非标项目页 —— 与桌面管理端 ProjectsPage 同构
 * 文件归属：page-proj-export（task-14 / task-18）。仅通过 window.PB 公共助手访问外壳能力。
 * 契约：window.PB_PAGES.projects = { async render(el) {...} }
 *
 * 列表态：页头 + 案例卡片网格；
 * 详情态（task-18）：与桌面 CaseViewer 一致 —— 整页「项目三维查看」，
 *   顶部 ← 返回 + 标题/副标题 + 上传封面/三维定图(桌面端提示)/编辑项目，
 *   左侧 3D 卡（同源客户产品书 embed3d iframe）+ 右侧 380px 信息卡。
 */
(function () {
  const STAGES = ['方案设计', '详细设计', '制造装配', '已交付'];
  const PUBLISH_OPTIONS = [['draft', '草稿'], ['published', '已发布']];
  const COVER_HINT = '请在桌面管理端操作（三维定图）';
  let CASES = [];
  const TEXT_FIELDS = [
    ['customerRequirement', '客户需求'],
    ['engineeringDifficulty', '工程难点'],
    ['solution', '解决方案'],
    ['deliveryContent', '交付内容'],
  ];
  const PLUS_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

  /* 与 app.js renderStage（产品编辑工作台三维舞台）一致的 iframe 覆写样式：
   * 隐藏内嵌页标题、抵消客户手机版的移动端媒体查询、修正继承深色主题导致的白字白底。 */
  const EMBED_STYLE = [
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

  function PB() { return window.PB || {}; }
  function api(path, opts) { return PB().api(path, opts); }
  function toast(msg, isErr) { const p = PB(); if (p.toast) p.toast(msg, isErr === true); }
  function esc(v) {
    return PB().esc ? PB().esc(v) : String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function assetUrl(id) { return PB().assetUrl ? PB().assetUrl(id) : '/api/files/' + encodeURIComponent(id); }
  function errMsg(e) { return (e && e.message) || String(e || '操作失败'); }
  function allTags(tags) { return (Array.isArray(tags) ? tags : []).filter((t) => String(t || '').trim()); }
  function bookUrl(query) { return '/productbook-mobile/index.html' + (query ? '?' + query : ''); }

  async function loadCases() {
    const r = await api('/api/cases');
    if (Array.isArray(r)) return r;
    if (r && Array.isArray(r.items)) return r.items;
    return [];
  }

  function pageShell(head, inner) {
    return '<div class="pb-page-body pb-projects-page">' + head + inner + '</div>';
  }
  function fixHeadMargin(el) {
    /* 桌面 ProjectsPage 的页头位于 .pb-page-body 内，覆盖 page-head 默认外边距。 */
    const head = el.querySelector('.pb-page-head');
    if (head) { head.style.margin = '0 0 14px'; }
  }
  function loadingHtml(text) {
    return '<div class="pb-page-body"><div class="pb-empty"><div class="ico">◌</div>' + esc(text) + '</div></div>';
  }
  function errorHtml(text) {
    return '<div class="pb-page-body"><div class="pb-empty"><div class="ico">⚠</div>' + esc(text) + '</div></div>';
  }

  /* ---------------- 列表态 ---------------- */

  function cardHtml(c) {
    const tags = allTags(c.tags);
    const cover = c.coverAssetId
      ? '<img src="' + esc(assetUrl(c.coverAssetId)) + '" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block" />'
      : '<div style="height:100%;display:grid;place-items:center;color:#fff;font-size:28px">🤖</div>';
    return '' +
      '<div class="pb-card case-card" data-proj-id="' + esc(c.id) + '" role="button" tabindex="0" aria-label="查看项目 ' + esc(c.name) + '">' +
        '<div style="position:relative;height:180px;background:linear-gradient(135deg,#1C3A66,#0A1D3D);border-radius:12px 12px 0 0;overflow:hidden">' +
          cover +
          '<button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-proj-capture="' + esc(c.id) + '" title="桌面端三维定图" style="position:absolute;right:10px;bottom:10px;background:rgba(255,255,255,.92)">定图</button>' +
        '</div>' +
        '<div class="pb-card-pad">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">' +
            '<strong style="font-size:16px;min-width:0">' + esc(c.name) + '</strong>' +
            (c.demoFlag ? '<span class="pb-badge pb-tag-green" style="flex:none">演示案例</span>' : '') +
          '</div>' +
          '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">' +
            (tags.length ? tags.map((t) => '<span class="pb-tag pb-tag-gray">' + esc(t) + '</span>').join('') : '') +
          '</div>' +
          '<div class="pb-text-2" style="font-size:13px;margin-top:10px;line-height:1.6">' +
            esc(c.summary || c.customerRequirement || '暂无简介') +
          '</div>' +
          '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">' +
            '<button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" data-proj-share="' + esc(c.id) + '">共享</button>' +
            '<button type="button" class="pb-btn pb-btn-primary pb-btn-sm">查看项目 →</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function gridHtml(list) {
    if (!list.length) return '<div class="pb-empty"><div class="ico">▦</div>无非标项目</div>';
    return '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px">' +
      list.map(cardHtml).join('') + '</div>';
  }

  function headHtml() {
    const p = PB();
    const actions = '<button type="button" class="pb-btn pb-btn-primary" data-proj-new>' + PLUS_ICON + '新建非标项目</button>';
    if (p.pageHead) {
      return p.pageHead({
        title: '非标项目展示',
        sub: '从结构设计到整机交付的工程实践；演示案例带统一标识，正式发布前请替换真实授权内容',
        actions,
      });
    }
    return '<div class="pb-page-head"><div><div class="pb-page-title">非标项目展示</div>' +
      '<div class="pb-page-sub">从结构设计到整机交付的工程实践；演示案例带统一标识，正式发布前请替换真实授权内容</div></div>' +
      '<div class="pb-page-head-actions">' + actions + '</div></div>';
  }

  async function render(el) {
    if (!el) return;
    el.dataset.page = 'projects';
    el.innerHTML = loadingHtml('正在加载非标项目…');
    let list;
    try {
      list = await loadCases();
    } catch (e) {
      el.innerHTML = errorHtml('非标项目加载失败：' + errMsg(e));
      return;
    }
    CASES = list;
    el.innerHTML = pageShell(headHtml(), gridHtml(list));
    fixHeadMargin(el);
    bindPage(el);
  }

  function bindPage(el) {
    const newBtn = el.querySelector('[data-proj-new]');
    if (newBtn) newBtn.addEventListener('click', () => openEditor(el, null));

    const card = el.querySelector('.case-card');
    const gridHost = card ? card.parentElement : null;
    if (gridHost) {
      gridHost.addEventListener('click', (ev) => {
        const capture = ev.target.closest('[data-proj-capture]');
        if (capture) { ev.stopPropagation(); toast(COVER_HINT, true); return; }
        const share = ev.target.closest('[data-proj-share]');
        if (share) { ev.stopPropagation(); openProjectShare(el, share.getAttribute('data-proj-share')); return; }
        const hit = ev.target.closest('[data-proj-id]');
        if (hit) openCaseViewer(el, hit.dataset.projId);
      });
      gridHost.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        const hit = ev.target.closest('[data-proj-id]');
        if (!hit) return;
        ev.preventDefault();
        openCaseViewer(el, hit.dataset.projId);
      });
    }
  }

  async function refresh(el) {
    return render(el);
  }

  function isOrgSpace() {
    const b = document.querySelector('#spaceNav [data-page="orgspace"]');
    return !!(b && b.classList.contains('active'));
  }
  function openProjectShare(el, id) {
    if (!id) return;
    const p = PB();
    if (typeof p.openShareModal !== 'function') { toast('共享弹窗未加载，请刷新页面', true); return; }
    const hit = CASES.filter((x) => x.id === id)[0];
    p.openShareModal({
      scopeType: 'project',
      scopeId: id,
      scopeName: hit && hit.name ? hit.name : '',
      fileSpace: '',
      ownerType: isOrgSpace() ? 'org' : 'user',
      target: isOrgSpace() ? 'org' : 'public',
    });
    void el;
  }

  /* ---------------- 项目三维查看（桌面 CaseViewer 同构整页） ---------------- */

  function fieldBlock(label, value) {
    return '<div class="pb-field" style="margin-top:12px;margin-bottom:0">' +
      '<label>' + esc(label) + '</label>' +
      '<div class="pb-text-2" style="font-size:13px;line-height:1.7;white-space:pre-wrap">' + esc(value || '—') + '</div>' +
    '</div>';
  }

  async function openCaseViewer(el, caseId) {
    el.innerHTML = loadingHtml('正在加载项目三维模型…');
    let detail = null;
    try {
      detail = await api('/api/cases/' + encodeURIComponent(caseId));
    } catch (e) {
      el.innerHTML = errorHtml('项目详情加载失败：' + errMsg(e));
      return;
    }
    if (!detail) {
      el.innerHTML = errorHtml('项目不存在');
      return;
    }
    await showCaseViewer(el, detail);
  }

  /* 桌面 CaseViewer：用案例 modelVersionId 在关联产品里找模型版本。
   * 网页端 GET /api/products/:id 只返回单个 model（当前成功模型），没有桌面 productDetail.models 全量列表，
   * 因此：① 优先 exact 匹配（model.id / mainModelVersionId === 案例 modelVersionId）；
   *       ② 有项目级模型且关联产品存在可展示 GLB 模型时，按产品级 embed3d 展示（桌面同款页面结构的可视降级）；
   *       ③ 都没有则给出与桌面一致的占位文案。 */
  async function resolveCaseModel(c) {
    const related = Array.isArray(c.products) ? c.products : [];
    if (!c.modelVersionId) return { productId: null, message: '该项目暂无三维模型' };
    const details = [];
    for (const p of related) {
      try {
        const d = await api('/api/products/' + encodeURIComponent(p.id));
        if (d) details.push(d);
      } catch { /* 忽略单个关联产品读取失败 */ }
    }
    const exact = details.find((d) => (d.model && d.model.id === c.modelVersionId) || d.mainModelVersionId === c.modelVersionId);
    if (exact) return { productId: exact.id, message: '' };
    const withModel = details.find((d) => d.model && d.model.id);
    if (withModel) return { productId: withModel.id, message: '', degraded: true };
    return { productId: null, message: '已关联模型，但关联产品中未找到模型记录' };
  }

  async function showCaseViewer(el, c) {
    if (el !== document.getElementById('pageBody')) return;
    const model = await resolveCaseModel(c);
    if (el !== document.getElementById('pageBody')) return;
    el.innerHTML = caseViewerHtml(c, model);
    bindCaseViewer(el, c, model);
  }

  function caseViewerHtml(c, model) {
    const tags = allTags(c.tags).slice(0, 4);
    const industry = String(c.industry || '').trim();
    const cover = c.coverAssetId
      ? '<img src="' + esc(assetUrl(c.coverAssetId)) + '" alt="项目封面" style="width:100%;border-radius:8px;border:1px solid var(--pb-border);display:block" />'
      : '<div style="height:100px;border-radius:8px;border:1px dashed var(--pb-border);display:grid;place-items:center;color:var(--pb-text-3);font-size:12px">尚未定图</div>';
    const stage = model && model.productId
      ? '<iframe src="' + esc(bookUrl('embed3d=' + encodeURIComponent(model.productId))) + '" title="项目三维装配视图" allow="fullscreen" style="width:100%;height:100%;border:0;display:block"></iframe>'
      : '<div style="height:100%;display:grid;place-items:center;color:var(--pb-text-3);font-size:14px;padding:20px;text-align:center">' +
          esc(model ? model.message : '该项目暂无三维模型') + '</div>';
    const fields = TEXT_FIELDS.map(([k, label]) => fieldBlock(label, c[k])).join('');
    return '' +
      '<div class="pb-page-body pb-case-viewer" style="padding-top:12px">' +
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">' +
          '<button type="button" class="pb-btn pb-btn-ghost" data-case-back>← 返回非标项目</button>' +
          '<div style="flex:1;min-width:0">' +
            '<div class="pb-page-title" style="margin:0;font-size:22px">项目三维查看</div>' +
            '<div class="pb-page-sub" style="margin-top:2px">' + esc(c.name) + '</div>' +
          '</div>' +
          '<button type="button" class="pb-btn pb-btn-secondary" data-case-upload>上传封面</button>' +
          '<button type="button" class="pb-btn pb-btn-secondary" data-case-capture>三维定图</button>' +
          '<button type="button" class="pb-btn pb-btn-secondary" data-case-share>共享项目</button>' +
          '<button type="button" class="pb-btn pb-btn-primary" data-case-edit>编辑项目</button>' +
          '<input type="file" data-case-cover-file accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" />' +
        '</div>' +
        '<div style="display:flex;gap:16px;height:calc(100vh - 170px);min-height:560px">' +
          '<div class="pb-card" data-case-stage style="flex:1;min-width:0;overflow:hidden;padding:0;background:var(--pb-workspace);position:relative">' + stage + '</div>' +
          '<div class="pb-card pb-card-pad" data-case-info style="width:380px;flex:0 0 380px;overflow-y:auto">' +
            '<h2 style="margin:0 0 8px;font-size:20px">' + esc(c.name) + '</h2>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">' +
              (industry ? '<span class="pb-tag pb-tag-gray">' + esc(industry) + '</span>' : '') +
              tags.map((t) => '<span class="pb-tag pb-tag-gray">' + esc(t) + '</span>').join('') +
            '</div>' +
            '<div class="pb-field" style="margin-bottom:14px">' +
              '<label>项目封面</label>' + cover +
              '<div class="pb-text-3" style="font-size:12px;margin-top:6px">可点击“上传封面”选择本地图片，或旋转三维视图后点击“三维定图”。</div>' +
              '<div class="upload-progress hidden" data-case-cover-progress style="display:none">' +
                '<div class="up-head"><span class="up-name"></span><span class="up-pct">0%</span></div>' +
                '<div class="up-track"><i></i></div>' +
                '<div class="up-note">正在上传…</div>' +
              '</div>' +
            '</div>' +
            fields +
            '<div class="pb-divider"></div>' +
            '<button type="button" class="pb-btn pb-btn-ghost" data-case-delete style="color:var(--pb-danger)">删除项目</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function injectEmbedStyles(frame) {
    if (!frame) return;
    const apply = () => {
      try {
        const doc = frame.contentDocument;
        if (!doc) return;
        const st = doc.createElement('style');
        st.textContent = EMBED_STYLE;
        doc.head.appendChild(st);
      } catch { /* 跨域时保持默认 */ }
    };
    frame.addEventListener('load', apply);
    /* 若 iframe 已在监听前完成加载，补一次（同源可直接访问）。 */
    setTimeout(() => { try { if (frame.contentDocument && frame.contentDocument.readyState === 'complete') apply(); } catch { /* ignore */ } }, 600);
  }

  function bindCaseViewer(el, c, model) {
    const back = el.querySelector('[data-case-back]');
    if (back) back.addEventListener('click', () => { render(el); });

    const capture = el.querySelector('[data-case-capture]');
    if (capture) capture.addEventListener('click', () => toast(COVER_HINT, true));

    const edit = el.querySelector('[data-case-edit]');
    if (edit) edit.addEventListener('click', () => openEditor(el, c));

    const shareBtn = el.querySelector('[data-case-share]');
    if (shareBtn) shareBtn.addEventListener('click', () => openProjectShare(el, c.id));

    const del = el.querySelector('[data-case-delete]');
    if (del) del.addEventListener('click', async () => {
      const p = PB();
      const text = '删除非标项目“' + String(c.name || '') + '”？关联产品关系与项目媒体会一并删除，且不可恢复。';
      const ok = p.confirm ? await Promise.resolve(p.confirm(text)) : window.confirm(text);
      if (!ok) return;
      del.disabled = true;
      try {
        await api('/api/cases/' + encodeURIComponent(c.id), { method: 'DELETE' });
        toast('案例已删除');
        await render(el);
      } catch (e) {
        del.disabled = false;
        toast('删除失败：' + errMsg(e), true);
      }
    });

    const uploadBtn = el.querySelector('[data-case-upload]');
    const coverInput = el.querySelector('[data-case-cover-file]');
    if (uploadBtn && coverInput) uploadBtn.addEventListener('click', () => coverInput.click());
    if (coverInput) coverInput.addEventListener('change', async () => {
      const file = coverInput.files && coverInput.files[0];
      if (!file) return;
      const progress = el.querySelector('[data-case-cover-progress]');
      if (progress) progress.style.display = '';
      try {
        await PB().uploadWithProgress('/api/cases/' + encodeURIComponent(c.id) + '/cover', file, progress);
        toast('封面已更新');
        const fresh = await api('/api/cases/' + encodeURIComponent(c.id));
        if (fresh) await showCaseViewer(el, fresh);
      } catch (e) {
        toast('封面上传失败：' + errMsg(e), true);
      }
    });

    const frame = el.querySelector('[data-case-stage] iframe');
    if (frame) injectEmbedStyles(frame);
    void model;
  }

  /* ---------------- 新建 / 编辑项目 ---------------- */

  function optionsHtml(options, current) {
    return options.map(([v, label]) => '<option value="' + esc(v) + '"' + (String(current) === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>').join('');
  }

  function editorBody(f) {
    const tagsText = allTags(f.tags).join(', ');
    return '' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
        '<div class="pb-field"><label>项目名称</label><input class="pb-input" data-f="name" value="' + esc(f.name || '') + '" placeholder="例如：汽车零部件自动装配线" /></div>' +
        '<div class="pb-field"><label>所属行业</label><input class="pb-input" data-f="industry" value="' + esc(f.industry || '') + '" placeholder="例如：汽车/零部件" /></div>' +
      '</div>' +
      '<div class="pb-field"><label>能力标签（逗号分隔）</label><input class="pb-input" data-f="tags" value="' + esc(tagsText) + '" placeholder="例如：机器人、视觉、夹具" /></div>' +
      TEXT_FIELDS.map(([k, label]) =>
        '<div class="pb-field"><label>' + esc(label) + '</label><textarea class="pb-textarea" rows="2" data-f="' + esc(k) + '">' + esc(f[k] || '') + '</textarea></div>'
      ).join('') +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
        '<div class="pb-field"><label>项目阶段</label><select class="pb-select" data-f="stage">' + optionsHtml(STAGES.map((s) => [s, s]), f.stage || '方案设计') + '</select></div>' +
        '<div class="pb-field"><label>发布状态</label><select class="pb-select" data-f="publishStatus">' + optionsHtml(PUBLISH_OPTIONS, f.publishStatus || 'draft') + '</select></div>' +
      '</div>' +
      '<div class="pb-field"><label>项目封面（PNG/JPG/WebP/GIF）</label>' +
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
          '<label class="pb-btn pb-btn-secondary pb-btn-sm" style="cursor:pointer">选择图片' +
            '<input type="file" data-f="coverFile" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none" />' +
          '</label>' +
          '<span class="pb-text-3" data-f="coverName" style="font-size:12px">' +
            (f.coverAssetId ? '当前已设置封面，重新选择保存后替换' : '未选择（保存后上传）') +
          '</span>' +
        '</div>' +
        (f.coverAssetId
          ? '<div style="margin-top:8px"><img src="' + esc(assetUrl(f.coverAssetId)) + '" alt="项目封面" style="max-height:120px;max-width:100%;border-radius:6px;border:1px solid var(--pb-border);display:block" /></div>'
          : '') +
        '<div class="upload-progress hidden" data-f="coverProgress" style="display:none">' +
          '<div class="up-head"><span class="up-name"></span><span class="up-pct">0%</span></div>' +
          '<div class="up-track"><i></i></div>' +
          '<div class="up-note">正在上传…</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:20px;align-items:center;margin-top:4px;flex-wrap:wrap">' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:14px;cursor:pointer"><input type="checkbox" data-f="demoFlag"' + (f.demoFlag ? ' checked' : '') + ' /> 演示案例标识</label>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:14px;cursor:pointer"><input type="checkbox" data-f="publicCustomerName"' + (f.publicCustomerName ? ' checked' : '') + ' /> 公开客户名称</label>' +
      '</div>' +
      '<div class="pb-info-bar" style="margin-top:14px">演示案例会在客户产品书中显示统一演示标识；正式发布前请替换真实授权内容。</div>';
  }

  function modalRoot() {
    /* PB.openModal 渲染到外壳 #pbModal；找不到时退回 document（便于独立调试）。 */
    return document.getElementById('pbModal') || document;
  }

  function readEditor() {
    /* 同步读取：即使弹窗在异步保存期间被关闭，也不会丢失用户输入。 */
    const root = modalRoot();
    const get = (name) => {
      const n = root.querySelector('[data-f="' + name + '"]');
      return n ? n.value : '';
    };
    const checked = (name) => {
      const n = root.querySelector('[data-f="' + name + '"]');
      return !!(n && n.checked);
    };
    const fileNode = root.querySelector('[data-f="coverFile"]');
    const progress = root.querySelector('[data-f="coverProgress"]');
    return {
      fields: {
        name: String(get('name') || '').trim(),
        industry: String(get('industry') || '').trim(),
        tags: String(get('tags') || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        stage: String(get('stage') || '方案设计'),
        customerRequirement: get('customerRequirement'),
        engineeringDifficulty: get('engineeringDifficulty'),
        solution: get('solution'),
        deliveryContent: get('deliveryContent'),
        publishStatus: String(get('publishStatus') || 'draft'),
        demoFlag: checked('demoFlag'),
        publicCustomerName: checked('publicCustomerName'),
      },
      coverFile: fileNode && fileNode.files ? fileNode.files[0] || null : null,
      progressBox: progress,
    };
  }

  function openEditor(el, c) {
    const isEdit = !!(c && c.id);
    const base = isEdit
      ? Object.assign({}, c)
      : { name: '新非标项目', industry: '', tags: [], stage: '方案设计', customerRequirement: '', engineeringDifficulty: '', solution: '', deliveryContent: '', demoFlag: false, publicCustomerName: false, publishStatus: 'draft', summary: '' };
    const p = PB();
    if (!p.openModal) { toast('外壳弹窗助手未就绪，请稍后重试', true); return; }
    p.openModal({
      title: '非标项目编辑',
      body: editorBody(base),
      wide: true,
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => { if (PB().closeModal) PB().closeModal(); } },
        { text: '保存案例', cls: 'pb-btn pb-btn-primary', onClick: () => { void submitEditor(el, isEdit ? base : null); } },
      ],
    });
    const fileInput = modalRoot().querySelector('[data-f="coverFile"]');
    const nameLabel = modalRoot().querySelector('[data-f="coverName"]');
    if (fileInput) fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (nameLabel) nameLabel.textContent = file ? file.name : (base.coverAssetId ? '当前已设置封面，重新选择保存后替换' : '未选择（保存后上传）');
    });
    const first = modalRoot().querySelector('[data-f="name"]');
    if (first) setTimeout(() => { try { first.focus(); first.select(); } catch { /* 忽略 */ } }, 40);
  }

  async function submitEditor(el, existing) {
    const snap = readEditor();
    const payload = Object.assign({}, snap.fields);
    /* PUT /api/cases/:id 为整行覆盖：未在弹窗编辑的简介必须原样带回，避免被清空。 */
    payload.summary = existing && existing.summary ? existing.summary : '';
    const p = PB();
    try {
      let saved = null;
      if (existing && existing.id) {
        saved = await api('/api/cases/' + encodeURIComponent(existing.id), {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        });
      } else {
        saved = await api('/api/cases', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
        });
      }
      const caseId = (existing && existing.id) || (saved && saved.id);
      if (caseId && snap.coverFile) {
        await p.uploadWithProgress('/api/cases/' + encodeURIComponent(caseId) + '/cover', snap.coverFile, snap.progressBox);
      }
      if (p.closeModal) p.closeModal();
      toast('案例已保存');
      await refresh(el);
    } catch (e) {
      toast('保存失败：' + errMsg(e), true);
    }
  }

  window.PB_PAGES = window.PB_PAGES || {};
  window.PB_PAGES.projects = { render: render };
})();
