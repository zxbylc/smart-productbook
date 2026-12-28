import * as THREE from 'three';
import { fitClosedCircle, type MeasureEntity, type SelectionFilter } from './engineeringMeasurement';
interface Edge { a: number; b: number; faces: number[]; }
interface Triangle { sourceIds: number[]; ids: number[]; normal: THREE.Vector3; edges: string[]; }
interface Topology { vertices: THREE.Vector3[]; triangles: Triangle[]; edges: Map<string,Edge>; featureEdges: string[]; adjacent: Map<number,string[]>; tolerance: number; }
const keyOf=(a:number,b:number)=>a<b?a+':'+b:b+':'+a;
/** 懒建单个几何的焊接拓扑。上限防止超大合并网格阻塞交互；不把内部三角剖分边当 CAD 边。 */
export class MeshMeasureFeatures {
  private cache=new Map<THREE.BufferGeometry,Topology|null>();
  clear(){this.cache.clear();}
  private store(g:THREE.BufferGeometry,t:Topology|null){
    this.cache.set(g,t);
    let total=[...this.cache.values()].reduce((sum,t)=>sum+(t?.triangles.length??0),0);
    while(this.cache.size>32||total>220000){const oldest=this.cache.keys().next().value!;if(oldest===g)break;total-=this.cache.get(oldest)?.triangles.length??0;this.cache.delete(oldest);}
  }
  private topology(g:THREE.BufferGeometry):Topology|null {
    if(this.cache.has(g)){const t=this.cache.get(g)??null;this.cache.delete(g);this.store(g,t);return t;}
    const pos=g.getAttribute('position'),index=g.index,count=index?index.count:pos?.count??0;
    if(!pos||count/3>150000){this.store(g,null);return null;}
    g.computeBoundingBox();const size=g.boundingBox!.getSize(new THREE.Vector3()).length(),tol=Math.max(size*1e-7,1e-8);
    const vertices:THREE.Vector3[]=[],weld=new Map<string,number>(),mapping:number[]=[];
    for(let i=0;i<pos.count;i++){const p=new THREE.Vector3().fromBufferAttribute(pos,i),key=[p.x,p.y,p.z].map(x=>Math.round(x/tol)).join(',');let id=weld.get(key);if(id===undefined){id=vertices.length;vertices.push(p);weld.set(key,id)}mapping.push(id);}
    const triangles:Triangle[]=[],edges=new Map<string,Edge>();
    for(let i=0;i+2<count;i+=3){const sourceIds=[0,1,2].map(j=>index?index.getX(i+j):i+j),ids=sourceIds.map(id=>mapping[id]);const n=vertices[ids[1]].clone().sub(vertices[ids[0]]).cross(vertices[ids[2]].clone().sub(vertices[ids[0]])).normalize(),keys:string[]=[];
      for(let j=0;j<3;j++){const a=ids[j],b=ids[(j+1)%3],key=keyOf(a,b);keys.push(key);if(a===b)continue;let edge=edges.get(key);if(!edge){edge={a,b,faces:[]};edges.set(key,edge)}edge.faces.push(triangles.length);}
      triangles.push({sourceIds,ids,normal:n,edges:keys});
    }
    const normals=g.getAttribute('normal');
    const featureEdges=[...edges.entries()].filter(([,e])=>{
      if(e.faces.length!==2)return true;
      const a=triangles[e.faces[0]],b=triangles[e.faces[1]];
      if(a.normal.dot(b.normal)<Math.cos(Math.PI/9))return true;
      if(!normals)return false;
      return [e.a,e.b].some(v=>{const na=new THREE.Vector3().fromBufferAttribute(normals,a.sourceIds[a.ids.indexOf(v)]).normalize(),nb=new THREE.Vector3().fromBufferAttribute(normals,b.sourceIds[b.ids.indexOf(v)]).normalize();return na.lengthSq()>0&&nb.lengthSq()>0&&na.dot(nb)<.99999});
    }).map(([k])=>k);
    const adjacent=new Map<number,string[]>();for(const k of featureEdges){const e=edges.get(k)!;for(const v of [e.a,e.b]){const es=adjacent.get(v)??[];es.push(k);adjacent.set(v,es)}}
    const t={vertices,triangles,edges,featureEdges,adjacent,tolerance:tol};this.store(g,t);return t;
  }
  pick(hit:THREE.Intersection,camera:THREE.Camera,rect:{left:number;top:number;width:number;height:number},clientX:number,clientY:number,filter:SelectionFilter):{entity?:MeasureEntity;message?:string}{
    const mesh=hit.object as THREE.Mesh;if(!mesh.isMesh)return{message:'当前对象不是可测量网格。'};
    const matrix=mesh.matrixWorld.clone();if((mesh as THREE.InstancedMesh).isInstancedMesh&&hit.instanceId!==undefined){const local=new THREE.Matrix4();(mesh as THREE.InstancedMesh).getMatrixAt(hit.instanceId,local);matrix.multiply(local);}
    const prefix=mesh.uuid+':'+(hit.instanceId??'')+':',label=mesh.name||'模型';
    const makePoint=(point:THREE.Vector3,id:string)=>({id:prefix+id,kind:'point' as const,label:label+' · '+(id.startsWith('v')?'网格顶点':'表面点'),point,vertices:[point]});
    if(filter==='point')return{entity:makePoint(hit.point.clone(),'p'+hit.point.toArray().map(n=>n.toFixed(6)).join(','))};
    const t=this.topology(mesh.geometry);if(!t)return filter==='auto'?{entity:makePoint(hit.point.clone(),'p'+hit.point.toArray().join(',')),message:'此单网格过大，已改用表面点；可拆分后测量边/面。'}:{message:'此单网格超过 15 万三角面，请改用表面点或手动点选测量。'};
    const world=(id:number)=>t.vertices[id].clone().applyMatrix4(matrix);
    const pNdc=hit.point.clone().project(camera),pxWorld=pNdc.clone().add(new THREE.Vector3(2/rect.width,0,0)).unproject(camera).distanceTo(hit.point);
    const radius=Math.max(pxWorld*12,1e-7),screen=(p:THREE.Vector3)=>{const q=p.clone().project(camera);return new THREE.Vector2(rect.left+(q.x+1)*rect.width/2,rect.top+(1-q.y)*rect.height/2)};
    const mouse=new THREE.Vector2(clientX,clientY);
    if(filter==='auto'||filter==='vertex'){
      let best=-1,dist=12;
      for(let i=0;i<t.vertices.length;i++){if(filter==='auto'&&(t.adjacent.get(i)?.length??0)===2)continue;if(filter==='auto'&&!t.adjacent.has(i))continue;const p=world(i);if(p.distanceTo(hit.point)>radius*1.5)continue;const d=screen(p).distanceTo(mouse);if(d<dist){dist=d;best=i}}
      if(best>=0)return{entity:makePoint(world(best),'v'+best)};
      if(filter==='vertex')return{message:'请靠近可见网格顶点点击（捕捉范围 12 像素）。'};
    }
    if(filter==='auto'||filter==='edge'){
      let best:string|undefined,score=12;
      for(const k of t.featureEdges){const e=t.edges.get(k)!,a=world(e.a),b=world(e.b);const nearest=new THREE.Line3(a,b).closestPointToPoint(hit.point,true,new THREE.Vector3());if(nearest.distanceTo(hit.point)>radius*1.5)continue;
        const sa=screen(a),sb=screen(b),v=sb.clone().sub(sa),f=v.lengthSq()?THREE.MathUtils.clamp(mouse.clone().sub(sa).dot(v)/v.lengthSq(),0,1):0,d=sa.addScaledVector(v,f).distanceTo(mouse);if(d<score){score=d;best=k}}
      if(best){
        const seed=t.edges.get(best)!,visited=new Set([seed.a,seed.b]),left:number[]=[],right:number[]=[];let closed=false;
        for(let side=0;side<2;side++){
          let previous=best,at=side===0?seed.a:seed.b;const tail=side===0?left:right;
          for(let i=0;i<t.featureEdges.length;i++){
            const links=t.adjacent.get(at)??[];if(links.length!==2)break;
            const next=links.find(k=>k!==previous)!,e=t.edges.get(next)!,v=e.a===at?e.b:e.a;
            if(visited.has(v)){if(v===(side===0?seed.b:seed.a))closed=true;break;}
            visited.add(v);tail.push(v);previous=next;at=v;
          }
          if(closed)break;
        }
        const ids=[...left.reverse(),seed.a,seed.b,...right];
        if(closed){const points=[...ids,ids[0]].map(world),circle=fitClosedCircle(points);if(circle)return{entity:{id:prefix+'circle:'+ids.reduce((a,b)=>Math.min(a,b),ids[0]),kind:'circle',label:label+' · 拟合圆边',point:circle.center,vertices:points,normal:circle.normal,center:circle.center,radius:circle.radius}};}
        // 非圆边只合并共线段；不把方形闭环误识别成圆或一条边。
        const chain=[seed.a,seed.b],direction=world(seed.b).sub(world(seed.a)).normalize();
        for(let side=0;side<2;side++){let previous=best;for(let i=0;i<t.featureEdges.length;i++){const at=side===0?chain[0]:chain[chain.length-1],links=t.adjacent.get(at)??[];const candidates=links.filter(k=>k!==previous).filter(k=>{const e=t.edges.get(k)!,v=e.a===at?e.b:e.a;return !chain.includes(v)&&Math.abs(world(v).sub(world(at)).normalize().dot(direction))>.999999});if(candidates.length!==1)break;const next=candidates[0],e=t.edges.get(next)!,v=e.a===at?e.b:e.a;if(side===0)chain.unshift(v);else chain.push(v);previous=next;}}
        const points=chain.map(world);return{entity:{id:prefix+'line:'+Math.min(chain[0],chain[chain.length-1])+':'+Math.max(chain[0],chain[chain.length-1]),label:label+' · 网格直线边',kind:'line',point:points[0].clone().add(points[points.length-1]).multiplyScalar(.5),vertices:points}};
      }
      if(filter==='edge')return{message:'请靠近可见特征边点击；平滑曲面的内部三角边不作为工程边。'};
    }
    const faceIndex=hit.faceIndex??-1,seed=t.triangles[faceIndex];if(!seed)return{message:'无法识别当前网格面。'};
    const featureSet=new Set(t.featureEdges);
    const selected=new Set<number>([faceIndex]),queue=[faceIndex],origin=t.vertices[seed.ids[0]];
    for(let qi=0;qi<queue.length;qi++){for(const k of t.triangles[queue[qi]].edges){for(const f of t.edges.get(k)?.faces??[]){if(selected.has(f))continue;const tri=t.triangles[f];if(tri.normal.dot(seed.normal)>.999999&&tri.ids.every(id=>Math.abs(t.vertices[id].clone().sub(origin).dot(seed.normal))<=t.tolerance*4)){selected.add(f);queue.push(f)}}}}
    const boundary=new Set<string>();let area=0;
    for(const f of selected){const tri=t.triangles[f],pts=tri.ids.map(world);area+=pts[1].clone().sub(pts[0]).cross(pts[2].clone().sub(pts[0])).length()/2;for(const k of tri.edges)if((t.edges.get(k)?.faces.filter(f=>selected.has(f)).length??0)===1)boundary.add(k);}
    if(!boundary.size||[...boundary].some(k=>!featureSet.has(k))){return filter==='auto'?{entity:makePoint(hit.point.clone(),'p'+hit.point.toArray().map(n=>n.toFixed(6)).join(',')),message:'此处为曲面分片，已选表面点；平面过滤器只接受可靠共面区域。'}:{message:'此处不是可靠平面，不能将曲面上的三角面当作 CAD 平面。'};}
    const segments:THREE.Vector3[]=[];let perimeter=0;for(const k of boundary){const e=t.edges.get(k)!,a=world(e.a),b=world(e.b);segments.push(a,b);perimeter+=a.distanceTo(b)}
    const normal=seed.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix));
    return{entity:{id:prefix+'plane:'+queue.reduce((a,b)=>Math.min(a,b),faceIndex),kind:'plane',label:label+' · 网格平面',point:hit.point.clone(),vertices:segments,normal,area,perimeter}};
  }
}
