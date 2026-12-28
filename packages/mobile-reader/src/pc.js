/* 智造产品书 · PC 版 桌面端交互增强
   - 加载完成后淡出启动层
   - Ctrl+F 聚焦产品搜索
   - 右下角 PC 操作提示（F11 / 滚轮 / 右键拖动）
   - 全屏状态变化时同步提示 */
(function () {
  'use strict';

  if (window.__PB_EMBED__ || new URLSearchParams(location.search).has('embed3d')) { document.getElementById('pcSplash')?.remove(); return; }
  var splash = document.getElementById('pcSplash');
  var root = document.getElementById('root');

  function hideSplash() {
    if (!splash) return;
    splash.classList.add('is-hide');
    window.setTimeout(function () {
      if (splash && splash.parentNode) splash.parentNode.removeChild(splash);
      splash = null;
    }, 520);
  }

  function bookRendered() {
    return !!(root && root.querySelector('.pb-client, .pb-topbar, .pb-product-grid, .pb-list-head'));
  }
  if (root && window.MutationObserver) {
    var mo = new MutationObserver(function () {
      if (bookRendered()) {
        hideSplash();
        mo.disconnect();
      }
    });
    mo.observe(root, { childList: true, subtree: true });
    window.setTimeout(function () {
      hideSplash();
    }, 20000);
  } else {
    window.setTimeout(hideSplash, 600);
  }

  // Ctrl+F / Cmd+F：聚焦产品搜索框
  document.addEventListener('keydown', function (e) {
    if (!(e.ctrlKey || e.metaKey) || String(e.key).toLowerCase() !== 'f') return;
    var input = document.querySelector('.pb-search-bar input, .pb-list-head input, input[placeholder*="搜索"]');
    if (!input) return;
    e.preventDefault();
    input.focus();
    if (input.select) input.select();
  });

  // 右下角 PC 操作提示：只出现一次，8 秒后自动收起
  function showHint() {
    try {
      if (window.localStorage && localStorage.getItem('pb-pc-hint') === '0') return;
    } catch (e) { /* ignore */ }
    var el = document.createElement('div');
    el.className = 'pc-hint';
    el.innerHTML =
      '<span><b>F11</b> 全屏 · <b>Ctrl+F</b> 搜索 · 三维视图支持<b>滚轮缩放</b>与<b>右键拖动</b></span>' +
      '<button class="pc-hint-close" title="关闭提示" aria-label="关闭提示">✕</button>';
    document.body.appendChild(el);
    var close = function () {
      el.classList.add('is-hide');
      try { localStorage.setItem('pb-pc-hint', '0'); } catch (e) { /* ignore */ }
      window.setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 420);
    };
    var btn = el.querySelector('.pc-hint-close');
    if (btn) btn.addEventListener('click', close);
    window.setTimeout(close, 8000);
  }

  if (window.setTimeout) window.setTimeout(showHint, 1800);


  // 图片缺失/加载失败时隐藏破图，保留卡片占位背景
  document.addEventListener(
    'error',
    function (e) {
      var t = e.target;
      if (!t || t.tagName !== 'IMG') return;
      t.style.visibility = 'hidden';
      try {
        var box = t.closest('.pb-pcard__cover, .pb-case-card__cover, .pb-gallery__main, .pb-detail__stage');
        if (box) box.classList.add('pc-img-missing');
      } catch (err) { /* ignore */ }
    },
    true,
  );
  // 记录数据模式，供运维排查（在线/本地）
  try {
    window.__PB_PC__ = { mode: 'pc', startedAt: new Date().toISOString() };
  } catch (e) { /* ignore */ }
})();
