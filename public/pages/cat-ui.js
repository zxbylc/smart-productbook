/* ============================================================================
 * 通用小型交互层（网页管理端）
 *   PB_UI.confirm({ title, body, html, okText, cancelText, danger }) -> Promise<boolean>
 *   PB_UI.prompt({ title, label, value, placeholder, okText, maxLength }) -> Promise<string|null>
 * 说明：不依赖浏览器原生 confirm/prompt（原生弹窗会阻塞页面，且样式与产品不一致）。
 * 样式见 pages.css 末尾「pb-confirm / pb-prompt」。
 * ========================================================================== */
'use strict';

(function () {
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function closeAndResolve(mask, onKey, resolve, value) {
    mask.remove();
    document.removeEventListener('keydown', onKey, true);
    resolve(value);
  }

  function buildMask(inner) {
    var mask = document.createElement('div');
    mask.className = 'pb-confirm-mask';
    mask.innerHTML = inner;
    document.body.appendChild(mask);
    return mask;
  }

  function confirmDialog(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var mask = buildMask(
        '<div class="pb-confirm-card" role="dialog" aria-modal="true">' +
          '<div class="pb-confirm-title">' + esc(opts.title || '请确认') + '</div>' +
          '<div class="pb-confirm-body">' + (opts.html != null ? opts.html : esc(opts.body || '')) + '</div>' +
          '<div class="pb-confirm-foot">' +
            '<button type="button" class="pb-btn pb-btn-ghost" data-cf="no">' + esc(opts.cancelText || '取消') + '</button>' +
            '<button type="button" class="pb-btn ' + (opts.danger ? 'pb-btn-danger' : 'pb-btn-primary') + '" data-cf="yes">' + esc(opts.okText || '确定') + '</button>' +
          '</div>' +
        '</div>'
      );
      var onKey = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeAndResolve(mask, onKey, resolve, false); }
      };
      mask.addEventListener('click', function (e) {
        if (e.target === mask) { closeAndResolve(mask, onKey, resolve, false); return; }
        var btn = e.target.closest ? e.target.closest('[data-cf]') : null;
        if (!btn) return;
        closeAndResolve(mask, onKey, resolve, btn.getAttribute('data-cf') === 'yes');
      });
      document.addEventListener('keydown', onKey, true);
      var ok = mask.querySelector('[data-cf="yes"]');
      if (ok) ok.focus();
    });
  }

  function promptDialog(opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var value = opts.value == null ? '' : String(opts.value);
      var mask = buildMask(
        '<div class="pb-confirm-card" role="dialog" aria-modal="true">' +
          '<div class="pb-confirm-title">' + esc(opts.title || '请输入') + '</div>' +
          '<div class="pb-confirm-body">' +
            (opts.label ? '<div class="pb-confirm-label">' + esc(opts.label) + '</div>' : '') +
            '<input type="text" class="pb-input pb-confirm-input" id="pbPromptInput" autocomplete="off" maxlength="' + (opts.maxLength || 40) + '" value="' + esc(value) + '" placeholder="' + esc(opts.placeholder || '') + '" />' +
            (opts.hint ? '<div class="pb-confirm-hint">' + esc(opts.hint) + '</div>' : '') +
          '</div>' +
          '<div class="pb-confirm-foot">' +
            '<button type="button" class="pb-btn pb-btn-ghost" data-cf="no">取消</button>' +
            '<button type="button" class="pb-btn pb-btn-primary" data-cf="yes">' + esc(opts.okText || '保存') + '</button>' +
          '</div>' +
        '</div>'
      );
      var input = mask.querySelector('#pbPromptInput');
      var onKey = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); closeAndResolve(mask, onKey, resolve, null); }
        else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); submit(); }
      };
      function submit() {
        var v = String((input && input.value) || '').trim();
        if (!v) { if (input) input.focus(); return; }
        closeAndResolve(mask, onKey, resolve, v);
      }
      mask.addEventListener('click', function (e) {
        if (e.target === mask) { closeAndResolve(mask, onKey, resolve, null); return; }
        var btn = e.target.closest ? e.target.closest('[data-cf]') : null;
        if (!btn) return;
        if (btn.getAttribute('data-cf') === 'yes') submit();
        else closeAndResolve(mask, onKey, resolve, null);
      });
      document.addEventListener('keydown', onKey, true);
      if (input) {
        setTimeout(function () { input.focus(); input.select(); }, 30);
      }
    });
  }

  window.PB_UI = window.PB_UI || {};
  window.PB_UI.confirm = confirmDialog;
  window.PB_UI.prompt = promptDialog;
  window.PB_UI.esc = esc;
})();
