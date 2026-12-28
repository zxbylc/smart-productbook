'use strict';
/* 统一共享弹窗：工作区 / 分类 / 文件 / 项目 / 产品 / 产品分类共用。
 * 通过 window.PB.openShareModal(opts) 调用；opts:
 *   { scopeType, scopeId, fileSpace, ownerType, target, mode:'convert', item,
 *     batch:[{scopeType,scopeId}], onDone }
 */
(function () {
  const LEVELS = [
    { v: 'view', label: '仅浏览', desc: '可查看详情，不能下载或转存' },
    { v: 'model', label: '可下载模型', desc: '仅可下载模型文件（STEP / IGS / GLB），资料等其他文件仅可浏览' },
    { v: 'download', label: '可下载全部文件', desc: '可下载模型、资料、海报、封面等全部文件（仍受发放规则限制）' },
    { v: 'transfer', label: '可转存', desc: '可下载全部文件，并可转存到自己的空间' },
  ];
  function PB() { return window.PB || {}; }
  function esc(s) { const p = PB(); return p.esc ? p.esc(s) : String(s == null ? '' : s); }
  function api(path, opts) { return PB().api(path, opts); }
  function toast(msg, isErr) { if (PB().toast) PB().toast(msg, isErr === true); }
  function levelLabel(v) { const x = LEVELS.find((l) => l.v === v); return x ? x.label : '可下载全部文件'; }
  function fmtTime(ts) {
    const n = Number(ts) || 0; if (!n) return '';
    const d = new Date(n); const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function toLocalInput(ts) {
    const n = Number(ts) || 0; if (!n) return '';
    const d = new Date(n); const p = (x) => String(x).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function countText(p) {
    const bits = [];
    if (p.kbCount) bits.push(p.kbCount + ' 份资料');
    else {
      if (p.fileCount) bits.push(p.fileCount + ' 个文件');
      if (p.folderCount) bits.push(p.folderCount + ' 个分类');
      if (p.productCount) bits.push(p.productCount + ' 个产品');
    }
    if (!bits.length) bits.push('0 个文件');
    return bits.join('、');
  }

  async function open(opts) {
    const o = opts || {};
    const p = PB();
    if (!p.openModal) { toast('弹窗组件未就绪，请刷新页面', true); return; }
    const isConvert = o.mode === 'convert' && o.item;
    const batch = Array.isArray(o.batch) ? o.batch.filter((x) => x && x.scopeId) : null;
    const first = batch && batch[0];
    const scopeType = o.scopeType || (isConvert ? o.item.scopeType : 'file');
    const scopeId = o.scopeId || (isConvert ? o.item.scopeId : (first ? first.scopeId : ''));
    const fileSpace = o.fileSpace || (isConvert ? o.item.fileSpace : '') || 'personal';
    /* 知识库共享：只有「仅浏览 / 可下载全部文件」两档（无模型、无转存动作） */
    const KB_SCOPES = ['kb', 'kbCategory', 'kbAll'];
    const kbShare = KB_SCOPES.indexOf(String(scopeType)) >= 0
      || (Array.isArray(o.batch) && o.batch.length > 0 && o.batch.every((x) => x && KB_SCOPES.indexOf(String(x.scopeType)) >= 0));
    const ALLOWED_LEVELS = (Array.isArray(o.levels) ? LEVELS.filter((l) => o.levels.indexOf(l.v) >= 0) : null)
      || (kbShare ? LEVELS.filter((l) => l.v === 'view' || l.v === 'download') : LEVELS);
    const LEVEL_DESC = {
      view: kbShare ? '可查看知识资料，不能下载或转存' : LEVELS[0].desc,
      download: kbShare ? '可下载资料附件与全部文件（仍受发放规则限制）' : LEVELS[2].desc,
    };
    const levelDesc = (l) => (l && LEVEL_DESC[l.v]) || (l && l.desc) || '';
    const unit = o.batchUnit || '文件';
    const qty = o.batchQty || '个';
    let ctx = null;
    let preview = null;
    let mine = [];
    let previewError = null;
    try {
      const query = '/api/shared/preview?scopeType=' + encodeURIComponent(scopeType)
        + '&scopeId=' + encodeURIComponent(scopeId)
        + '&fileSpace=' + encodeURIComponent(fileSpace);
      const arr = await Promise.all([
        api('/api/shared/context'),
        batch ? Promise.resolve(null) : api(query).catch((e) => { previewError = e; return null; }),
        (!batch && !isConvert) ? api('/api/shared/items?space=mine').catch(() => []) : Promise.resolve(null),
      ]);
      ctx = arr[0] || {};
      preview = arr[1];
      mine = arr[2] || [];
    } catch (e) {
      toast((e && e.message) || '读取共享范围失败', true);
      return;
    }
    if (!ctx || !ctx.account) { toast('请先登录', true); return; }
    if (!preview && !batch) {
      preview = {
        scopeType, scopeId,
        scopeName: o.scopeName || o.title || (scopeType === 'productsAll' ? '全部产品' : (scopeType === 'kbAll' ? '全部知识库' : '共享资料')),
        scopePath: '', fileCount: 0, folderCount: 0, productCount: 0, mediaCount: 0,
        itemCount: 0, requiresOrg: false, unavailable: true,
      };
    }
    const findExisting = (target) => (mine || []).find((x) => x && x.status !== 'rejected' && !x.expired
      && x.scopeType === scopeType && String(x.scopeId || '') === String(scopeId || '') && x.target === target);
    const hasOrg = !!ctx.org;
    const defaultOwner = isConvert ? 'org' : (o.ownerType || (fileSpace === 'org' ? 'org' : 'user'));
    const defaultTarget = o.target || (isConvert ? (o.item.target || 'public') : (fileSpace === 'org' && hasOrg ? 'org' : 'public'));
    const defaultLevelRaw = (isConvert ? o.item.permissionLevel : o.permissionLevel) || 'download';
    const defaultLevel = ALLOWED_LEVELS.some((l) => l.v === defaultLevelRaw) ? defaultLevelRaw : 'download';
    const DL_LEVEL = LEVELS.find((l) => l.v === 'download') || LEVELS[2];
    const defaultExpires = isConvert ? o.item.expiresAt : o.expiresAt;
    const title = batch ? ('共享所选 ' + batch.length + ' ' + qty + unit) : (isConvert ? (o.item.title || '') : '');
    const note = isConvert ? (o.item.note || '') : '';
    const summaryName = batch ? ('已选择 ' + batch.length + ' ' + qty + unit) : (preview ? preview.scopeName : (o.item && (o.item.scopeName || o.item.title)) || '共享资料');
    const summaryPath = batch ? batch.slice(0, 3).map((x) => x.name || x.scopeName || x.scopeId).join('、') : (preview ? preview.scopePath : (o.item && o.item.scopePath) || '');
    const summaryCounts = batch ? ('共 ' + batch.length + ' ' + qty + unit) : (preview ? (preview.unavailable ? '范围预览暂不可用' : countText(preview)) : '');
    const dialogTitle = o.dialogTitle || (isConvert ? '转为组织共享' : (batch ? ('共享所选' + unit) : '共享资料'));
    const previewWarn = previewError
      ? '<div class="pb-info-bar" style="margin-bottom:12px">范围预览暂不可用（'
        + esc((previewError.status ? 'HTTP ' + previewError.status + ' ' : '') + (previewError.path || '/api/shared/preview'))
        + '），仍可直接发布；若发布仍失败，请重启 3100 服务后刷新页面。</div>'
      : '';
    const levelRadios = ALLOWED_LEVELS.map((l) => '<label class="shared-radio" title="' + esc(levelDesc(l)) + '">'
      + '<input type="radio" name="shareLevel" value="' + l.v + '"' + (l.v === defaultLevel ? ' checked' : '') + '> '
      + esc(l.label) + '</label>').join('');
    const ownerRow = isConvert ? ('<div class="pb-info-bar" style="margin-bottom:12px">个人共享转为组织共享后，需组织所有者/管理员确认。</div>')
      : '<div class="shared-form-row"><label>共享身份</label><div class="shared-radios">'
        + '<label class="shared-radio"><input type="radio" name="shareOwner" value="user"' + (defaultOwner === 'user' ? ' checked' : '') + '> 个人</label>'
        + '<label class="shared-radio' + (hasOrg ? '' : ' disabled') + '"><input type="radio" name="shareOwner" value="org"' + (hasOrg ? '' : ' disabled') + (defaultOwner === 'org' && hasOrg ? ' checked' : '') + '> 组织（' + esc(hasOrg ? ctx.org.name : '未选择组织') + '）</label>'
        + '</div></div>';
    const targetRow = '<div class="shared-form-row"><label>共享到</label><div class="shared-radios">'
      + '<label class="shared-radio' + (hasOrg ? '' : ' disabled') + '"><input type="radio" name="shareTarget" value="org"' + (defaultTarget === 'org' && hasOrg ? ' checked' : '') + (hasOrg ? '' : ' disabled') + '> 组织空间</label>'
      + '<label class="shared-radio"><input type="radio" name="shareTarget" value="public"' + (defaultTarget === 'public' ? ' checked' : '') + '> 公共共享区</label>'
      + '</div></div>';
    const expiryRow = '<div class="shared-form-row"><label>到期时间（留空为长期有效）</label>'
      + '<input type="datetime-local" id="shareExpires" value="' + esc(defaultExpires ? toLocalInput(defaultExpires) : '') + '" />'
      + '<div class="pb-text-3" style="font-size:11.5px;margin-top:4px">到期后自动失效，可在「我的共享」撤销或重新发布。</div></div>';
    const body = '<div class="shared-form share-modal-form">'
      + '<div class="share-scope-card"><div class="share-scope-name">' + esc(summaryName) + '</div>'
      + (summaryPath && summaryPath !== summaryName ? '<div class="share-scope-path" title="' + esc(summaryPath) + '">' + esc(summaryPath) + '</div>' : '')
      + (summaryCounts ? '<div class="share-scope-counts">包含 ' + esc(summaryCounts) + '</div>' : '')
      + '</div>'
      + previewWarn
      + '<div class="pb-info-bar" id="shareExistingHint" style="display:none"></div>'
      + ownerRow + targetRow
      + '<div class="shared-form-row"><label>共享等级</label><div class="shared-radios">' + levelRadios + '</div>'
      + '<div class="pb-text-3" id="shareLevelHint" style="font-size:11.5px;margin-top:5px">' + esc(levelDesc(LEVELS.find((l) => l.v === defaultLevel) || DL_LEVEL)) + '</div></div>'
      + expiryRow
      + '<div class="shared-form-row"><label>标题（选填）</label><input id="shareTitle" maxlength="80" value="' + esc(title) + '" placeholder="例如：2026 新版资料" /></div>'
      + '<div class="shared-form-row"><label>说明（选填）</label><textarea id="shareNote" rows="2" maxlength="200" placeholder="共享用途、版本说明等">' + esc(note) + '</textarea></div>'
      + '<div class="pb-info-bar" id="shareNotice"></div>'
      + '</div>';
    p.openModal({
      title: dialogTitle,
      body,
      wide: true,
      footer: [
        { text: '取消', cls: 'pb-btn pb-btn-ghost', onClick: () => p.closeModal() },
        { text: isConvert ? '转为组织共享' : '发布共享', cls: 'pb-btn pb-btn-primary', onClick: () => { void submit(o, { isConvert, batch, scopeType, scopeId, fileSpace, ctx, preview, mine }); } },
      ],
    });
    const notice = document.getElementById('shareNotice');
    function syncNotice() {
      if (!notice) return;
      const target = (document.querySelector('input[name="shareTarget"]:checked') || {}).value || 'public';
      const ownerEl = document.querySelector('input[name="shareOwner"]:checked');
      const owner = isConvert ? 'org' : ((ownerEl && ownerEl.value) || 'user');
      const lvl = (document.querySelector('input[name="shareLevel"]:checked') || {}).value || 'download';
      const hint = document.getElementById('shareLevelHint');
      const lv = LEVELS.find((x) => x.v === lvl) || DL_LEVEL;
      if (hint) hint.textContent = levelDesc(lv);
      const existingHint = document.getElementById('shareExistingHint');
      if (existingHint) {
        const existing = (!isConvert && !batch) ? findExisting(target) : null;
        if (existing) {
          existingHint.style.display = '';
          existingHint.textContent = '该范围已共享到' + (target === 'org' ? '组织空间' : '公共共享区')
            + '（' + levelLabel(existing.permissionLevel) + '，' + (existing.status === 'pending' ? '待确认' : '已生效')
            + '），无需重复发布；点击「发布共享」将显示现有共享，可去「我的共享」撤销后重新发布。';
        } else {
          existingHint.style.display = 'none';
        }
      }
      if (isConvert) notice.textContent = '转换后将以组织身份发布到' + (target === 'org' ? '组织空间' : '公共共享区') + '，需组织管理员确认后生效。';
      else if (owner === 'org') notice.textContent = '组织发布到' + (target === 'org' ? '组织空间' : '公共共享区') + '，需组织所有者/管理员确认后生效。';
      else if (target === 'org') notice.textContent = '个人发布到组织空间：立即生效，组织成员可见。';
      else notice.textContent = '个人发布到公共共享区：立即生效，所有登录用户可见。';
    }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="shareTarget"],input[name="shareLevel"],input[name="shareOwner"]'), (r) => r.addEventListener('change', syncNotice));
    syncNotice();
    const levelInput = document.querySelector('input[name="shareLevel"][value="' + defaultLevel + '"]');
    if (levelInput) levelInput.checked = true;
    if (!hasOrg) {
      const orgTarget = document.querySelector('input[name="shareTarget"][value="org"]');
      if (orgTarget) orgTarget.checked = false;
      const pub = document.querySelector('input[name="shareTarget"][value="public"]');
      if (pub) pub.checked = true;
    }
    syncNotice();
  }

  function openExistingShare(existing) {
    const p = PB();
    p.closeModal();
    const target = existing.target === 'org' ? '组织空间' : '公共共享区';
    const status = existing.status === 'pending' ? '待确认' : '已生效';
    const body = '<div class="shared-form">'
      + '<div class="pb-info-bar">该范围已经共享过，不能重复发布。可到「我的共享」查看或撤销后重新发布。</div>'
      + '<div class="shared-form-row"><label>共享范围</label><div class="pb-text-2" style="font-size:13px">' + esc(existing.title || existing.scopeName || existing.scopePath || '') + '</div></div>'
      + '<div class="shared-form-row"><label>目标 / 等级 / 状态</label><div class="pb-text-2" style="font-size:13px">'
      + esc(target) + ' · ' + esc(levelLabel(existing.permissionLevel)) + ' · ' + esc(status) + '</div></div>'
      + '<div class="shared-form-row"><label>发布时间</label><div class="pb-text-3" style="font-size:12.5px">' + esc(fmtTime(existing.createdAt)) + '</div></div>'
      + '</div>';
    p.openModal({
      title: '该范围已共享',
      body,
      footer: [
        { text: '关闭', cls: 'pb-btn pb-btn-ghost', onClick: () => p.closeModal() },
        { text: '去我的共享', cls: 'pb-btn pb-btn-primary', onClick: () => {
          p.closeModal();
          if (typeof p.navigate === 'function') p.navigate('myfiles');
          setTimeout(() => {
            const heads = Array.prototype.slice.call(document.querySelectorAll('.ws-card-head h3'));
            const hit = heads.filter((x) => String(x.textContent || '').trim() === '我的共享')[0];
            if (hit) hit.scrollIntoView({ block: 'start' });
          }, 900);
        } },
      ],
    });
    toast('该范围已共享，无需重复发布', false);
  }

  async function submit(o, meta) {
    const p = PB();
    const targetEl = document.querySelector('input[name="shareTarget"]:checked');
    const ownerEl = document.querySelector('input[name="shareOwner"]:checked');
    const levelEl = document.querySelector('input[name="shareLevel"]:checked');
    const target = (targetEl && targetEl.value) || 'public';
    const ownerType = meta.isConvert ? 'org' : ((ownerEl && ownerEl.value) || 'user');
    const permissionLevel = (levelEl && levelEl.value) || 'download';
    const expiresRaw = (document.getElementById('shareExpires') || {}).value || '';
    let expiresAt = 0;
    if (expiresRaw) {
      const ts = new Date(expiresRaw).getTime();
      if (!Number.isFinite(ts)) { toast('到期时间格式不正确', true); return; }
      if (ts <= Date.now()) { toast('到期时间需晚于当前时间', true); return; }
      expiresAt = ts;
    }
    if (ownerType === 'org' && !(meta.ctx && meta.ctx.org)) { toast('请先选择当前组织', true); return; }
    if (target === 'org' && !(meta.ctx && meta.ctx.org)) { toast('发布到组织空间前请先选择当前组织', true); return; }
    const existing = (!meta.isConvert && !meta.batch) ? (meta.mine || []).find((x) => x && x.status !== 'rejected' && !x.expired
      && x.scopeType === meta.scopeType && String(x.scopeId || '') === String(meta.scopeId || '') && x.target === target) : null;
    if (existing) { openExistingShare(existing); return; }
    const base = {
      ownerType, target, permissionLevel, expiresAt,
      title: (document.getElementById('shareTitle') || {}).value || '',
      note: (document.getElementById('shareNote') || {}).value || '',
      fileSpace: meta.fileSpace || 'personal',
    };
    const btn = document.querySelector('#pbModalFoot .pb-btn-primary');
    if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }
    try {
      if (meta.isConvert) {
        await p.api('/api/shared/items/' + encodeURIComponent(o.item.id) + '/convert', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({}, base, {
            scopeType: meta.scopeType, scopeId: meta.scopeId,
          })),
        });
        p.closeModal();
        toast('已转为组织共享，等待管理员确认', false);
      } else {
        const list = meta.batch || [{ scopeType: meta.scopeType, scopeId: meta.scopeId }];
        let okCount = 0;
        let dupCount = 0;
        let firstError = null;
        for (const it of list) {
          try {
            await p.api('/api/shared/items', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(Object.assign({}, base, { scopeType: it.scopeType || meta.scopeType, scopeId: it.scopeId })),
            });
            okCount += 1;
          } catch (e) {
            if (e && e.status === 409) dupCount += 1;
            else if (!firstError) firstError = e;
          }
        }
        if (!okCount && firstError) throw firstError;
        if (!okCount && dupCount) throw new Error('所选范围已经共享过，请在共享列表中查看');
        p.closeModal();
        const msg = '已发布 ' + okCount + ' 个共享' + (dupCount ? '，' + dupCount + ' 个已存在被跳过' : '');
        toast(ownerType === 'org' ? '已提交 ' + okCount + ' 个共享，等待管理员确认' : msg, false);
      }
      if (typeof o.onDone === 'function') { try { await o.onDone(); } catch { /* ignore */ } }
      window.dispatchEvent(new CustomEvent('pb:share-changed'));
    } catch (e) {
      const where = e && e.status ? '（' + e.status + (e.path ? ' ' + e.path : '') + '）' : '';
      toast('共享失败' + where + '：' + ((e && e.message) || '未知错误'), true);
      if (btn) { btn.disabled = false; btn.textContent = meta.isConvert ? '转为组织共享' : '发布共享'; }
    }
  }

  window.PBShare = { open, levelLabel, LEVELS };
})();
