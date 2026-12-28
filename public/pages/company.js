/* 公司资料页（网页管理端）
 * 桌面基准：productbook/packages/renderer/src/pages/CompanyPage.tsx
 * 规格：build_tmp/pages-spec.md 第五节 company / 第七节 PB API 契约
 * 接口：GET/PUT /api/company；POST /api/company/logo（brandLogoAssetId）。
 * 约定：本文件只注册 window.PB_PAGES.company；一切 DOM 操作发生在 render(el) 被调用时。
 */
'use strict';

(function () {
  var COMPANY_API = '/api/company';
  var LOGO_API = '/api/company/logo';
  var IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';

  var state = { el: null, company: null, busy: false };

  /* ================= 公共助手：优先使用外壳 window.PB，缺失时降级（便于单独联调） ================= */
  function PB() { return window.PB || {}; }

  function basePath() {
    return location.pathname.indexOf('/webadmin') === 0 ? '/webadmin' : '';
  }

  function esc(value) {
    var pb = PB();
    if (typeof pb.esc === 'function') return pb.esc(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  async function api(path, opts) {
    var pb = PB();
    if (typeof pb.api === 'function') return pb.api(path, opts);
    var res = await fetch(basePath() + path, Object.assign({ credentials: 'same-origin' }, opts || {}));
    var text = await res.text();
    var data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text || '返回内容异常' }; }
    if (!res.ok) {
      var err = new Error((data && data.error) || ('请求失败（' + res.status + '）'));
      err.status = res.status;
      err.code = data && data.code;
      throw err;
    }
    return data;
  }

  function toast(msg, isErr) {
    var pb = PB();
    if (typeof pb.toast === 'function') return pb.toast(msg, isErr);
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = String(msg == null ? '' : msg);
    el.style.background = isErr ? 'rgba(160, 30, 30, .95)' : 'rgba(16, 24, 40, .94)';
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function pageHead(opts) {
    var pb = PB();
    if (typeof pb.pageHead === 'function') return pb.pageHead(opts);
    return '<div class="pb-page-head"><div><div class="pb-page-title">' + esc(opts.title) + '</div>' +
      '<div class="pb-page-sub">' + esc(opts.sub || '') + '</div></div>' +
      '<div class="pb-page-head-actions">' + (opts.actions || '') + '</div></div>';
  }

  function assetUrl(assetId) {
    var pb = PB();
    if (typeof pb.assetUrl === 'function') return pb.assetUrl(assetId);
    return basePath() + '/api/files/' + encodeURIComponent(assetId);
  }

  function brandPlaceholder() {
    return basePath() + '/logo.svg';
  }

  function uploadFile(path, file) {
    var pb = PB();
    if (typeof pb.uploadWithProgress === 'function') return pb.uploadWithProgress(path, file, null);
    return new Promise(function (resolve, reject) {
      var fd = new FormData();
      fd.append('file', file);
      var xhr = new XMLHttpRequest();
      xhr.open('POST', basePath() + path, true);
      xhr.withCredentials = true;
      xhr.onload = function () {
        var data = null;
        try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch (e) { data = null; }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(data); return; }
        var err = new Error((data && data.error) || ('上传失败（' + xhr.status + '）'));
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = function () { reject(new Error('网络中断，上传失败')); };
      xhr.send(fd);
    });
  }

  /* ================= 数据 ================= */
  function normalize(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    return {
      name: src.name || '',
      intro: src.intro || '',
      serviceScope: src.serviceScope || '',
      capabilities: src.capabilities || '',
      contactPhone: src.contactPhone || '',
      contactEmail: src.contactEmail || '',
      website: src.website || '',
      brandLogoAssetId: src.brandLogoAssetId || null,
    };
  }

  function collect() {
    function val(id) {
      var el = document.getElementById(id);
      return el ? el.value : '';
    }
    return {
      name: val('coName'),
      intro: val('coIntro'),
      serviceScope: val('coScope'),
      capabilities: val('coCap'),
      contactPhone: val('coPhone'),
      contactEmail: val('coEmail'),
      website: val('coWebsite'),
    };
  }

  function applyDraft(draft) {
    if (!draft) return;
    var map = {
      coName: 'name', coIntro: 'intro', coScope: 'serviceScope', coCap: 'capabilities',
      coPhone: 'contactPhone', coEmail: 'contactEmail', coWebsite: 'website',
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el && typeof draft[map[id]] === 'string') el.value = draft[map[id]];
    });
  }

  /* ================= 渲染 ================= */
  function headHtml() {
    return pageHead({
      title: '公司资料',
      sub: '维护公司介绍、服务能力、资质与联系方式；公开字段随产品书导出',
      actions: '<button type="button" class="pb-btn pb-btn-primary" id="coSave">保存公司资料</button>',
    });
  }

  function placeholderLogoHtml() {
    return '<img src="' + esc(brandPlaceholder()) + '" alt="智造产品书 Logo" ' +
      'style="width:48px;height:48px;object-fit:contain;opacity:.9" />';
  }

  function logoBoxHtml(c) {
    if (c.brandLogoAssetId) {
      return '<img src="' + esc(assetUrl(c.brandLogoAssetId)) + '" alt="公司 Logo" data-logo-img="1" ' +
        'style="max-width:90%;max-height:100px;object-fit:contain" />';
    }
    return placeholderLogoHtml();
  }

  function logoCardHtml(c) {
    return '<div class="pb-card pb-card-pad" id="coLogoCard">' +
      '<strong>品牌标识 Logo</strong>' +
      '<div id="coLogoBox" style="height:120px;border:1px dashed var(--pb-border-strong);border-radius:10px;' +
      'display:grid;place-items:center;margin-top:12px;background:var(--pb-workspace);overflow:hidden">' +
      logoBoxHtml(c) + '</div>' +
      '<div class="pb-text-3" style="font-size:12px;margin-top:8px">默认使用统一品牌 Logo；上传后将替换产品书与客户视图中的标识。</div>' +
      '<label class="pb-btn pb-btn-secondary" style="margin-top:12px;width:100%;cursor:pointer">' +
      '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/></svg>' +
      '<span id="coLogoPickText">替换 Logo</span>' +
      '<input type="file" id="coLogoFile" accept="' + IMAGE_ACCEPT + '" style="display:none" />' +
      '</label>' +
      '<div class="pb-text-3" id="coLogoDegraded" style="display:none;font-size:11.5px;margin-top:8px;color:var(--pb-danger);line-height:1.6"></div>' +
      '</div>';
  }

  function pageHtml(c) {
    return '<div class="pb-page-body">' + headHtml() +
      '<div style="display:grid;grid-template-columns:1fr 320px;gap:16px">' +
      '<div class="pb-card pb-card-pad">' +
      '<div class="pb-field"><label>公司名称</label>' +
      '<input class="pb-input" id="coName" autocomplete="off" value="' + esc(c.name) + '" /></div>' +
      '<div class="pb-field"><label>公司简介</label>' +
      '<textarea class="pb-textarea" id="coIntro" rows="3">' + esc(c.intro) + '</textarea></div>' +
      '<div class="pb-field"><label>服务范围</label>' +
      '<textarea class="pb-textarea" id="coScope" rows="2">' + esc(c.serviceScope) + '</textarea></div>' +
      '<div class="pb-field"><label>设计/加工/装配能力</label>' +
      '<textarea class="pb-textarea" id="coCap" rows="2">' + esc(c.capabilities) + '</textarea></div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">' +
      '<div class="pb-field"><label>联系电话</label>' +
      '<input class="pb-input" id="coPhone" autocomplete="off" value="' + esc(c.contactPhone) + '" /></div>' +
      '<div class="pb-field"><label>邮箱</label>' +
      '<input class="pb-input" id="coEmail" autocomplete="off" value="' + esc(c.contactEmail) + '" /></div>' +
      '<div class="pb-field"><label>网站</label>' +
      '<input class="pb-input" id="coWebsite" autocomplete="off" value="' + esc(c.website) + '" /></div>' +
      '</div>' +
      '</div>' +
      logoCardHtml(c) +
      '</div></div>';
  }

  function errorHtml(message) {
    return '<div class="pb-error"><div class="ico">⚠️</div><div style="font-weight:600">加载失败</div>' +
      '<div class="pb-text-3" style="margin-top:6px">' + esc(message) + '</div>' +
      '<button type="button" class="pb-btn pb-btn-secondary pb-btn-sm" style="margin-top:14px" data-company-retry="1">重新加载</button></div>';
  }

  function decorateHead(el) {
    var head = el.querySelector('.pb-page-head');
    if (head) head.style.margin = '0 0 14px';
  }

  function paint() {
    var el = state.el;
    if (!el || !state.company) return;
    el.innerHTML = pageHtml(state.company);
    decorateHead(el);
    bind(el);
  }

  function bind(el) {
    var save = document.getElementById('coSave');
    if (save) save.addEventListener('click', saveCompany);

    var logoFile = document.getElementById('coLogoFile');
    if (logoFile) {
      logoFile.addEventListener('change', function () {
        var file = logoFile.files && logoFile.files[0];
        if (file) uploadLogo(file);
      });
    }

    var logoImg = el.querySelector('[data-logo-img]');
    if (logoImg) {
      logoImg.addEventListener('error', function () {
        var box = document.getElementById('coLogoBox');
        if (box) box.innerHTML = placeholderLogoHtml();
      }, { once: true });
    }
  }

  /* ================= 动作 ================= */
  async function saveCompany() {
    if (state.busy) return;
    state.busy = true;
    var btn = document.getElementById('coSave');
    var label = btn ? btn.textContent : '保存公司资料';
    if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
    try {
      var saved = await api(COMPANY_API, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(collect()),
      });
      state.company = normalize(saved);
      toast('公司资料已保存');
    } catch (e) {
      toast((e && e.message) || '保存公司资料失败', true);
    } finally {
      state.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }

  async function refreshAfterAsset(draft) {
    var raw = await api(COMPANY_API);
    state.company = normalize(raw);
    paint();
    applyDraft(draft);
  }

  function setLogoUploading(on) {
    var text = document.getElementById('coLogoPickText');
    if (text) text.textContent = on ? '正在上传…' : '替换 Logo';
    var label = text && text.parentNode;
    if (label && label.style) {
      label.style.pointerEvents = on ? 'none' : '';
      label.style.opacity = on ? '.6' : '';
    }
  }

  function handleUploadError(err, noteId, fallback) {
    var msg = (err && err.message) || fallback;
    var notReady = !!(err && (err.status === 404 || err.status === 405 || err.status === 501)) ||
      /\b404\b/.test(msg) || /not found|尚未就绪|未就绪/i.test(msg);
    if (notReady) {
      var note = document.getElementById(noteId);
      if (note) {
        note.textContent = '网页端该上传接口尚未就绪，请先在桌面管理端维护；接口就绪后可直接在此上传。';
        note.style.display = 'block';
      }
      toast('上传接口尚未就绪，请在桌面管理端操作', true);
      return;
    }
    toast(msg || fallback, true);
  }

  async function uploadLogo(file) {
    if (state.busy) return;
    var draft = collect();
    state.busy = true;
    setLogoUploading(true);
    try {
      await uploadFile(LOGO_API, file);
      await refreshAfterAsset(draft);
      toast('Logo 已替换');
    } catch (e) {
      handleUploadError(e, 'coLogoDegraded', 'Logo 上传失败');
      var input = document.getElementById('coLogoFile');
      if (input) input.value = '';
    } finally {
      state.busy = false;
      setLogoUploading(false);
    }
  }

  /* ================= 页面入口 ================= */
  async function render(el) {
    if (!el) return;
    state.el = el;
    state.company = null;
    el.innerHTML = '<div class="pb-page-body"><div class="pb-empty"><div class="ico">⏳</div><div>加载中…</div></div></div>';

    try {
      var raw = await api(COMPANY_API);
      if (state.el !== el) return;
      state.company = normalize(raw);
      paint();
    } catch (e) {
      if (state.el !== el) return;
      var message = (e && e.message) || '加载失败';
      el.innerHTML = '<div class="pb-page-body">' + headHtml() +
        '<div class="pb-card pb-card-pad">' + errorHtml(message) + '</div></div>';
      decorateHead(el);
      var retry = el.querySelector('[data-company-retry]');
      if (retry) retry.addEventListener('click', function () { render(el); });
    }
  }

  window.PB_PAGES = window.PB_PAGES || {};
  window.PB_PAGES.company = { render: render };
})();
