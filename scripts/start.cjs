'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync,spawn} = require('node:child_process');
process.chdir(path.join(__dirname, '..'));
const runtime = path.dirname(process.execPath);
process.env.PATH = runtime + path.delimiter + process.env.PATH;
const npm = path.join(runtime,'node_modules','npm','bin','npm-cli.js');
const run = (...args) => execFileSync(process.execPath, args, {stdio:'inherit',windowsHide:true});

async function start() {
  const port = Number(process.env.PRODUCTBOOK_PORT || 3186);
  if (!Number.isInteger(port) || port<1024 || port>65535) throw Error('无效的端口号');
  const url = 'http://127.0.0.1:'+port;
  const checkOnly = process.env.PRODUCTBOOK_CHECK==='1';
  if (!checkOnly) {
    let active;
    try {
      const response = await fetch(url+'/api/health', {redirect:'error',signal:AbortSignal.timeout(1500)});
      active = await response.json();
    } catch {}
    if (active?.service==='smart-productbook') {
      console.log('服务已启动  '+url);
      if(!process.env.PRODUCTBOOK_NO_BROWSER) spawn('explorer.exe',[url],{stdio:'ignore',windowsHide:true}).unref();
      return;
    }
  }
  const stamp='node_modules/.productbook-ready';
  const key=createHash('sha256').update(fs.readFileSync('package-lock.json')).update(process.version+process.arch).digest('hex');
  if (!fs.existsSync(stamp) || fs.readFileSync(stamp,'utf8')!==key ||
      !fs.existsSync('node_modules/vite/bin/vite.js') || !fs.existsSync('node_modules/fastify')) {
    console.log('[2/3] 安装锁定版本的依赖，首次启动可能需要几分钟。');
    run(npm,'ci','--include=dev','--no-fund','--no-audit','--ignore-scripts','--prefer-offline','--registry=https://registry.npmjs.org/');
    fs.writeFileSync(stamp,key);
  }
  console.log('[3/3] 构建阅读器');
  run('node_modules/vite/bin/vite.js','build','packages/mobile-reader');
  if(checkOnly) return;
  console.log('请保留此窗口。按 Ctrl+C 停止服务。');
  if(!process.env.PRODUCTBOOK_NO_BROWSER) process.argv.push('--open');
  require('../server.js');
}
start().catch(err=>{console.error(err.message);process.exitCode=1;});
