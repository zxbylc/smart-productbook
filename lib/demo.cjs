'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const THREE = require('three');

// All geometry and captions are synthetic. One set of primitives drives both views.
const examples = [
  ['皮带输送线','连续送料工位','输送与分拣','保持料盒匀速前进','用两侧导轨约束料盒，松开尾端张紧轮即可换带。','带宽','400','mm'],
  ['滚筒输送台','周转箱缓冲段','输送与分拣','在工位间暂存周转箱','滚筒按区域启停，末端挡停器使料箱逐一放行。','滚筒间距','80','mm'],
  ['双柱升降机','上下层接驳','仓储与搬运','在两层输送线上转移托盘','载台沿双立柱升降，到位后再允许托盘进出。','示意行程','1200','mm'],
  ['巷道堆垛机','货架存取单元','仓储与搬运','按货位取放料箱','行走机构沿巷道定位，升降货叉对齐层板后伸出。','货架层数','3','层'],
  ['码垛单元','纸箱交错码垛','仓储与搬运','让纸箱按层排列','抓手在取料位和托盘之间摆动，每层切换摆放方向。','每层箱数','4','箱'],
  ['桁架机械手','双工位移载','仓储与搬运','让工件跨越两张工作台','横梁上的滑台完成水平移动，升降轴负责取放。','跨距','2000','mm'],
  ['分拣输送机','双出口分流','输送与分拣','将两种规格的包裹分开','在分流点识别料箱，由侧向推板将目标件送入支线。','分流口','2','个'],
  ['分度转盘','环形装配工位','装配与检测','在固定位置完成多道装配','转盘依次转过相同角度，夹具在各工位短暂停留。','分度数','8','位'],
  ['桌面点胶机','平面轮廓点胶','装配与检测','沿工件边缘涂覆胶线','移动横梁带动胶阀沿轮廓行走，拐角处降低进给速度。','演示路径','矩形',''],
  ['视觉检测台','零件外观检测','装配与检测','检查零件表面与方向','相机固定在工件上方，环形光源均匀照明，按位置特征判定方向。','相机数','1','台']
];

function machine(i) {
  const parts = [];
  function part(name,x,y,z,w,h,d,color=0,shape='box',angle=0) {
    const geo = shape==='box' ? new THREE.BoxGeometry(w,h,d) : new THREE.CylinderGeometry(w/2,w/2,h,24);
    if (shape==='roller') geo.rotateX(Math.PI/2);
    geo.rotateY(angle).translate(x,y,z);
    parts.push({ name,geo:geo.toNonIndexed(),color });
  }
  const bar = (x,z,height) => part('立柱',x,height/2,z,5,height,5,1);
  if ([0,1,6].includes(i)) {
    for (const x of [-52,52]) for (const z of [-18,18]) bar(x,z,30);
    for (const z of [-21,21]) part('边梁',0,30,z,132,7,4,2);
    if (i===1) for(let x=-60;x<=60;x+=8) part('滚筒',x,32,0,7,38,7,0,'roller');
    else part('传送带',0,33,0,130,4,38,1);
    for (const x of [-38,10]) part('周转箱',x,43,0,24,16,21,3);
    if (i===6) {
      part('支线',33,30,46,38,8,51,2);
      part('推板',33,42,-14,29,13,4,4);
    }
  } else if ([2,3].includes(i)) {
    part('底座',0,4,0,94,8,45,1);
    for(const x of [-35,35]) bar(x,-12,115);
    part('顶梁',0,114,-12,78,6,9,2);
    part('升降台',0,42,6,76,9,45,2);
    part('货箱',0,57,8,39,21,26,3);
    if(i===3) {
      for (const x of [-36,36]) bar(x,-59,113);
      for(const y of [20,57,94]) part('层板',0,y,-44,73,4,34,0);
      part('托叉',0,46,-18,25,3,44,4);
    }
  } else if (i===4) {
    part('回转底座',-33,7,0,35,14,35,1,'round');
    part('大臂',-33,42,0,15,62,17,3);
    part('关节',-33,72,0,22,22,22,1,'roller');
    part('前臂',0,72,0,73,12,13,3);
    part('吸盘',31,59,0,28,12,28,2,'round');
    part('托盘',34,4,0,60,8,58,1);
    for(const x of [20,48]) for (const z of [-14,14]) part('纸箱',x,18,z,26,20,26,0);
  } else if(i===7) {
    part('机架',0,12,0,84,24,84,1,'round');
    part('工作盘',0,29,0,112,10,112,2,'round');
    part('主轴',0,40,0,24,12,24,0,'round');
    for(let j=0;j<8;j++) {
      const a=j*Math.PI/4;
      part('夹具',41*Math.sin(a),39,41*Math.cos(a),17,10,16,3,'box',a);
    }
  } else {
    const span = i===5 ? 140 : 85;
    part('工作台',0,6,0,span,12,64,1);
    for(const x of [-1,1]) bar(x*(span/2-6),-12,72);
    part('横梁',0,71,-12,span,11,12,2);
    part('滑块',10,66,-2,19,26,10,0);
    part(i===9?'相机':'执行器',10,52,5,12,26,12,1);
    part('工具',10,36,5,i===9?23:7,8,7,3,'round');
    part('工件',10,17,5,33,10,24,4);
    if(i===5) part('待加工件',-41,17,5,30,10,24,0);
  }
  return parts;
}

const palette = ['b2c9dc','344c68','2676c9','f6a23b','35a89b'];
function makeGlb(parts) {
  const doc={asset:{version:'2.0',generator:'ProductBook demo'},scene:0,scenes:[{nodes:[]}],
    nodes:[],meshes:[],accessors:[],bufferViews:[],buffers:[],materials:palette.map(hex=>({
      pbrMetallicRoughness:{baseColorFactor:[...new THREE.Color('#'+hex).toArray(),1],metallicFactor:0.2,roughnessFactor:0.53}
    }))};
  const chunks=[];
  let size=0;
  function attribute(attr,bounds={}) {
    const buffer=Buffer.from(attr.array.buffer);
    chunks.push(buffer);
    const index=doc.bufferViews.push({buffer:0,byteOffset:size,byteLength:buffer.length,target:34962})-1;
    doc.accessors.push({bufferView:index,componentType:5126,count:attr.count,type:'VEC3',...bounds});
    size+=buffer.length;
    return index;
  }
  parts.forEach(({name,geo,color},j)=>{
    geo.computeBoundingBox();
    const {min,max}=geo.boundingBox;
    const POSITION=attribute(geo.attributes.position,{min:min.toArray(),max:max.toArray()});
    const NORMAL=attribute(geo.attributes.normal);
    doc.meshes.push({primitives:[{attributes:{POSITION,NORMAL},material:color}]});
    doc.nodes.push({mesh:j,name:name+' '+(j+1)});
    doc.scenes[0].nodes.push(j);
  });
  doc.buffers.push({byteLength:size});
  const json=Buffer.from(JSON.stringify(doc));
  const padded=Buffer.alloc(Math.ceil(json.length/4)*4,32);
  json.copy(padded);
  function words(...nums) {
    const b=Buffer.alloc(4*nums.length);
    nums.forEach((n,j)=>b.writeUInt32LE(n,j*4));
    return b;
  }
  return Buffer.concat([words(0x46546c67,2,28+padded.length+size,padded.length,0x4e4f534a),
    padded,words(size,0x004e4942),...chunks]);
}

// Orthographic rasterization. A depth buffer keeps rails behind the cargo.
function cover(parts) {
  const {deflateSync,crc32}=require('node:zlib');
  const width=900,height=528,stride=width*3+1;
  const data=Buffer.alloc(stride*height);
  const depth=new Float32Array(width*height).fill(-Infinity);
  const bounds=new THREE.Box2();
  const rotation=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.46,-0.64,0));
  const faces=[];
  for(const {geo,color} of parts) {
    const {position,normal}=geo.attributes;
    for(let n=0;n<position.count;n+=3) {
      const face=new THREE.Vector3().fromBufferAttribute(normal,n).transformDirection(rotation);
      if(face.z<=0) continue;
      const pts=[0,1,2].map(k=>new THREE.Vector3().fromBufferAttribute(position,n+k).applyMatrix4(rotation));
      pts.forEach(p=>bounds.expandByPoint(new THREE.Vector2(p.x,p.y)));
      const fill=new THREE.Color('#'+palette[color]).multiplyScalar(.67+.52*face.y+.15*face.z).getHex();
      faces.push({pts,fill});
    }
  }
  const center=bounds.getCenter(new THREE.Vector2()),size=bounds.getSize(new THREE.Vector2());
  const scale=Math.min(706/size.x,395/size.y);
  const pixel=(x,y,rgb)=>data.writeUIntBE(rgb,y*stride+x*3+1,3);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const shadow=Math.round(18*Math.exp(-(((x-450)/251)**2+((y-445)/28)**2)));
    pixel(x,y,0xedf3f9-0x010101*shadow);
  }
  for(const {pts,fill} of faces){
    const [a,b,c]=pts.map(p=>({x:450+(p.x-center.x)*scale,y:256-(p.y-center.y)*scale,z:p.z}));
    const det=(b.y-c.y)*(a.x-c.x)+(c.x-b.x)*(a.y-c.y);
    if(Math.abs(det)<1e-6) continue;
    for(let y=Math.ceil(Math.min(a.y,b.y,c.y));y<=Math.max(a.y,b.y,c.y);y++){
      for(let x=Math.ceil(Math.min(a.x,b.x,c.x));x<=Math.max(a.x,b.x,c.x);x++) {
        const u=((b.y-c.y)*(x-c.x)+(c.x-b.x)*(y-c.y))/det;
        const v=((c.y-a.y)*(x-c.x)+(a.x-c.x)*(y-c.y))/det;
        const w=1-u-v;
        if(Math.min(u,v,w)<-1e-6) continue;
        const z=a.z*u+b.z*v+c.z*w, index=y*width+x;
        if(z>depth[index]) {depth[index]=z;pixel(x,y,fill);}
      }
    }
  }
  function uint(n) { const b=Buffer.alloc(4); b.writeUInt32BE(n); return b; }
  function chunk(type,bytes) {
    const body=Buffer.concat([Buffer.from(type),bytes]);
    return Buffer.concat([uint(bytes.length),body,uint(crc32(body))]);
  }
  const header=Buffer.concat([uint(width),uint(height),Buffer.from([8,2,0,0,0])]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]);
}


module.exports = function seed(db,store) {
  const now=Date.now();
  const insert=(table,row)=>{
    const cols=Object.keys(row).map(k=>'"'+k+'"').join(',');
    db.prepare('INSERT INTO '+table+'('+cols+') VALUES ('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row));
  };
  fs.mkdirSync(path.join(store,'demo'),{recursive:true});
  const categories=[...new Set(examples.map(x=>x[2]))];
  categories.forEach((name,i)=>insert('categories',{id:'group-'+i,name,sort:i,createdAt:now}));
  examples.forEach(([name,title,industry,need,solution,key,value,unit],i)=>{
    const code=String(i+1).padStart(2,'0'), id='demo-'+code, caseId='case-'+code, parts=machine(i);
    function asset(ext,mime,kind,bytes) {
      const storageRelPath='demo/'+id+ext,sha256=crypto.createHash('sha256').update(bytes).digest('hex');
      fs.writeFileSync(path.join(store,storageRelPath),bytes);
      const row={id:id+'-'+kind,kind,originalName:id+ext,ext,size:bytes.length,mime,sha256,storageRelPath,createdAt:now,createdBy:'demo'};
      insert('assets',row);
      return row;
    }
    const model=asset('.glb','model/gltf-binary','glb',makeGlb(parts));
    const coverAssetId=asset('.png','image/png','image',cover(parts)).id;
    const common={coverAssetId,createdAt:now,updatedAt:now,status:'published'};
    insert('products',{...common,id,name,modelCode:'DEMO-'+code,intro:solution,tags:JSON.stringify([industry,'演示']),
      categoryId:'group-'+categories.indexOf(industry),mainModelVersionId:id+'-model',createdBy:'demo'});
    insert('model_versions',{id:id+'-model',productId:id,version:1,sourceAssetId:model.id,glbAssetId:model.id,
      convertStatus:'success',sourceSha256:model.sha256,engineName:'ProductBook',isCurrent:1,createdAt:now,convertedAt:now});
    insert('product_parameters',{id:id+'-param',productId:id,name:key,valueText:value,unit,group:'示例参数'});
    insert('project_cases',{id:caseId,name:title,industry,summary:need+'。',customerRequirement:need+'。',solution,
      deliveryContent:name+'示意模型',coverAssetId,stage:'概念演示',publishStatus:'published',demoFlag:1,sort:i,createdAt:now,updatedAt:now});
    insert('case_product_relations',{id:id+'-link',caseId,productId:id});
  });
};
