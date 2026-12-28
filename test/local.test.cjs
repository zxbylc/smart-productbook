'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');

async function start(t,empty=false) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'productbook-test-'));
  const sock=net.createServer();
  sock.listen(0,'127.0.0.1');
  await once(sock,'listening');
  const port=sock.address().port;
  await new Promise(resolve=>sock.close(resolve));
  const origin='http://127.0.0.1:'+port;
  let proc;
  async function stop(){
    if(proc && proc.exitCode===null && !proc.signalCode) {
      const exit=once(proc,'exit');
      proc.kill();
      await exit;
    }
  }
  t.after(async()=>{await stop();fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});});
  async function launch(){
    proc=spawn(process.execPath,[path.join(__dirname,'..','server.js')],{windowsHide:true,
      env:{...process.env,PRODUCTBOOK_PORT:String(port),PRODUCTBOOK_HOME:temp,PRODUCTBOOK_EMPTY:empty?'1':'0'}});
    let logs='';
    for(const pipe of [proc.stdout,proc.stderr]) pipe.on('data',b=>{logs+=b.toString()});
    for(let i=0;i<150 && proc.exitCode===null;i++) {
      try {
        const res=await fetch(origin+'/api/health');
        if((await res.json()).service==='smart-productbook')return;
      } catch {}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error(logs);
  }
  await launch();
  async function request(route,method='GET',payload) {
    const form=payload instanceof FormData;
    const headers={origin};
    if(payload && !form)headers['content-type']='application/json';
    const res=await fetch(origin+route,{method,headers,body:form?payload:JSON.stringify(payload)});
    if(!res.ok)throw Error(route+' HTTP '+res.status+' '+await res.text());
    return res;
  }
  return {origin,request,json:async(...args)=>(await request(...args)).json(),restart:async()=>{await stop();await launch()}};
}

test('首次启动与 10 个三维案例',async t=>{
  const {json,request,origin}=await start(t);
  for(const route of ['/','/app.js','/pages/local.js','/api/perm/context','/api/categories','/api/company',
    '/api/kb/summary','/api/shared/items','/api/workspace','/api/perm/projects','/api/products','/api/cases',
    '/api/products/demo-01/project-files','/productbook-mobile/','/vendor/occt/occt-import-js.js',
    '/vendor/occt/occt-import-js.wasm','/vendor/model-viewer.min.js']){
    assert.ok((await (await request(route)).arrayBuffer()).byteLength>0,route);
  }
  const book=await json('/productbook-mobile/data.json');
  assert.equal(book.products.length,10);
  assert.equal(book.cases.length,10);
  assert.equal(book.categories.length,3);
  for(const p of book.products){
    assert.equal(p.demoFlag,true);
    assert.ok(p.model.assembly.root.children.length);
    const glb=Buffer.from(await (await request(p.model.glbRef.path)).arrayBuffer());
    assert.equal(glb.toString('ascii',0,4),'glTF');
    assert.equal(glb.readUInt32LE(8),glb.length);
    const cover=await request(p.coverRef.path);
    assert.equal(cover.headers.get('content-type'),'image/png');
    assert.ok(book.cases.some(c=>p.relatedCaseIds.includes(c.id)&&c.relatedProductIds.includes(p.id)));
  }
  const zip=await request('/api/products/demo-01/project-files.zip');
  assert.equal(Buffer.from(await zip.arrayBuffer()).toString('ascii',0,2),'PK');
  assert.equal((await fetch(origin+'/api/products',{method:'POST',headers:{origin:'https://example.invalid'}})).status,403);
  assert.equal((await fetch(origin+'/api/products',{method:'POST'})).status,403);
  assert.equal((await fetch(origin+'/lib/schema.sql')).status,404);
});

test('空库、草稿隔离、上传、发布、重启与删除',async t=>{
  const {json,restart}=await start(t,true);
  const book=()=>json('/productbook-mobile/data.json');
  assert.equal((await book()).products.length,0);
  const p=await json('/api/products','POST',{name:'草稿',modelCode:'SAMPLE-A',internalNote:'only-inside'});
  const route='/api/products/'+p.id;
  assert.equal((await book()).products.length,0);
  await json(route+'/parameters','PUT',{parameters:[{name:'宽度',valueText:'5',unit:'mm'}]});
  const form=new FormData();
  form.append('file',new Blob([Buffer.from('89504e470d0a1a0a','hex')],{type:'image/png'}),'cover.png');
  await json(route+'/cover','POST',form);
  await json(route+'/publish-book','POST');
  await restart();
  const snapshot=await book();
  assert.equal(snapshot.products.length,1);
  assert.ok(snapshot.products[0].coverRef);
  assert.equal(snapshot.products[0].parameters[0].name,'宽度');
  assert.doesNotMatch(JSON.stringify(snapshot),/only-inside|internalNote|passwordHash|passwordSalt|createdBy|storageRelPath/);
  assert.equal((await json(route)).internalNote,'only-inside');
  await json(route,'DELETE');
  assert.equal((await book()).products.length,0);
});
