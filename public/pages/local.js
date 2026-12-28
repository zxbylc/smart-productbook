(function () {
  'use strict';
  const pages = window.PB_PAGES = window.PB_PAGES || {};
  const open = '<a class="pb-btn pb-btn-primary" target="_blank" rel="noopener" href="/productbook-mobile/">打开阅读器 ↗</a>';
  function panel(title, sub, body, actions = '') {
    return window.PB.pageHead({title,sub,actions}) +
      '<div class="pb-card pb-card-pad" style="line-height:1.9;max-width:920px">' + body + '</div>';
  }
  async function renderBook(el, exporting) {
    const book = await window.PB.api('/productbook-mobile/data.json');
    const esc = window.PB.esc;
    el.innerHTML = panel(exporting ? '导出与预览' : '本地产品书',
      '本机阅读器会在刷新时显示已发布的产品与案例。',
      '<h3>当前版本</h3><p>' + book.products.length + ' 个产品 · ' + book.cases.length +
      ' 个项目案例 · ' + book.categories.length + ' 个分类</p>' +
      '<p>在产品管理中切换发布状态，即可调整阅读器中的产品。草稿、内部备注、账户信息和源工程文件不进入阅读器。</p>' +
      (exporting ? '<h3>导出目录清单</h3><p>清单包含已发布的产品名称、型号和项目名称。请在对外发送前检查内容。清单不含附件、模型或联系方式。</p>' +
        '<button class="pb-btn pb-btn-secondary" id="saveCatalog">下载清单 JSON</button>' : '') +
      '<h3>已发布产品</h3>' + (book.products.map(p=>'<a style="display:block;color:#2563ad" href="/productbook-mobile/?product=' +
        encodeURIComponent(p.id) + '" target="_blank" rel="noopener">' + esc(p.name) + ' · ' + esc(p.modelCode) + '</a>').join('') || '暂无已发布产品'), open);
    if (exporting) el.querySelector('#saveCatalog').onclick = () => {
      const list = {products:book.products.map(({name,modelCode})=>({name,modelCode})), cases:book.cases.map(c=>c.name)};
      const url = URL.createObjectURL(new Blob([JSON.stringify(list,null,2)],{type:'application/json'}));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'catalog.json';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),3000);
    };
  }
  pages.cloud = {render:el=>renderBook(el,false)};
  pages.export = {render:el=>renderBook(el,true)};
  pages.settings = {render(el) {
    el.innerHTML = panel('系统设置','本机单人版',
      '<h3>存储与备份</h3><p>关闭服务后，复制用户主目录下的 <code>.smart-productbook</code> 文件夹即可备份。使用自定义目录时，以启动窗口显示的路径为准。</p>' +
      '<h3>本地访问</h3><p>服务仅监听本机地址。公共共享区、组织空间和发布操作都只在这台电脑上生效。</p>' +
      '<h3>智造产品书</h3><p>创始人　不夜凉城　 ·　MIT License</p>', open);
  }};
  pages.changelog = {render(el) {
    el.innerHTML = panel('更新日志','智造产品书 · 开源版',
      '<h3>v1.0.0</h3><p>新增 Windows 一键启动、本地产品库和三维阅读器。首次启动可体验十个工业设备示例及关联案例。</p>',open);
  }};
})();
