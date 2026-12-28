/* 网页端 STEP / IGES / BREP → GLB 转换（浏览器本地 WASM，不上传第三方）
 * 转换在 Web Worker 后台线程里跑：大模型转换时页面不会卡死/无响应。
 * 依赖：
 *   <base>/model-convert-worker.js
 *   <base>/vendor/occt/occt-import-js.js + occt-import-js.wasm
 * 用法：
 *   const glbArrayBuffer = await PBModelConvert.filesToGlb(files, (msg) => console.log(msg));
 *   const glbArrayBuffer = await PBModelConvert.fileToGlb(file, (msg) => console.log(msg));
 */
(function () {
  'use strict';

  /* 兼容根路径与 /webadmin 前缀部署：根据本脚本自身 URL 推导资源根 */
  var SCRIPT_BASE = (function () {
    try {
      var me = document.currentScript;
      if (me && me.src) return me.src.replace(/[^/]*$/, '');
    } catch (e) { /* ignore */ }
    return location.pathname.indexOf('/webadmin') === 0 ? '/webadmin/' : '/';
  })();

  var ASSET_VERSION = '20261226metal';
  var WORKER_URL = SCRIPT_BASE + 'model-convert-worker.js?v=' + ASSET_VERSION;
  var seq = 0;

  function localError(message, code) {
    var err = new Error(message);
    try { err.localConvert = true; if (code) err.code = code; } catch (e) { /* ignore */ }
    return err;
  }

  function readFiles(files, onProgress) {
    var list = files || [];
    var out = [];
    var chain = Promise.resolve();
    list.forEach(function (file, i) {
      chain = chain.then(function () {
        if (onProgress) onProgress('读取文件 ' + (i + 1) + '/' + list.length + '：' + (file.name || ''));
        return file.arrayBuffer().then(function (buf) {
          out.push({ name: String(file.name || ('model' + (i + 1) + '.step')), buffer: buf });
        });
      });
    });
    return chain.then(function () { return out; });
  }

  /**
   * 转换一个或多个模型文件为单个 GLB。
   * @param {File[]} files STEP/IGES/BREP 文件
   * @param {(msg: string) => void} [onProgress] 进度文案回调
   * @param {{timeoutMs?: number}} [opts]
   * @returns {Promise<ArrayBuffer>} GLB 二进制
   */
  function filesToGlb(files, onProgress, opts) {
    var list = (files || []).filter(Boolean);
    var options = opts || {};
    var timeoutMs = Number(options.timeoutMs || 30 * 60 * 1000);
    return new Promise(function (resolve, reject) {
      if (typeof Worker !== 'function') {
        reject(localError('当前浏览器不支持 Web Worker，无法在浏览器本地转换模型', 'WORKER_UNSUPPORTED'));
        return;
      }
      if (!list.length) {
        reject(localError('请选择 STEP / IGES / BREP 文件', 'NO_FILE'));
        return;
      }
      readFiles(list, onProgress).then(function (entries) {
        var id = ++seq;
        var worker;
        try {
          worker = new Worker(WORKER_URL);
        } catch (e) {
          reject(localError('无法启动本地转换线程：' + ((e && e.message) ? e.message : e), 'WORKER_START'));
          return;
        }
        var done = false;
        var timer = setTimeout(function () {
          if (done) return;
          done = true;
          try { worker.terminate(); } catch (e) { /* ignore */ }
          reject(localError('浏览器本地转换超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒），已停止本地转换', 'LOCAL_TIMEOUT'));
        }, timeoutMs);

        function finishOk(glb) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { worker.terminate(); } catch (e) { /* ignore */ }
          resolve(glb);
        }
        function finishErr(message, code) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { worker.terminate(); } catch (e) { /* ignore */ }
          reject(localError(message, code));
        }

        worker.onmessage = function (ev) {
          var d = ev.data || {};
          if (d.id !== id) return;
          if (d.type === 'progress') {
            if (onProgress && d.message) onProgress(String(d.message));
            return;
          }
          if (d.ok && d.glb) finishOk(d.glb);
          else finishErr(d.message || '浏览器本地模型转换失败', 'LOCAL_FAILED');
        };
        worker.onerror = function (ev) {
          finishErr('浏览器本地转换线程异常：' + ((ev && ev.message) || '未知错误'), 'WORKER_ERROR');
        };

        if (onProgress) onProgress('正在初始化浏览器本地转换引擎…');
        try {
          var transfer = entries.map(function (x) { return x.buffer; });
          worker.postMessage({ id: id, files: entries }, transfer);
        } catch (e) {
          finishErr('本地转换线程通信失败：' + ((e && e.message) ? e.message : e), 'WORKER_POST');
        }
      }).catch(function (e) {
        reject(e && e.localConvert ? e : localError((e && e.message) ? e.message : String(e), 'READ_FAILED'));
      });
    });
  }

  /**
   * 单文件兼容入口。
   * @param {File} file
   * @param {(msg: string) => void} [onProgress]
   * @param {{timeoutMs?: number}} [opts]
   * @returns {Promise<ArrayBuffer>}
   */
  function fileToGlb(file, onProgress, opts) {
    return filesToGlb([file], onProgress, opts);
  }

  window.PBModelConvert = {
    filesToGlb: filesToGlb,
    fileToGlb: fileToGlb,
    workerUrl: WORKER_URL,
    assetVersion: ASSET_VERSION
  };
})();
