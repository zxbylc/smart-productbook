import * as THREE from 'three';
import { circleThroughThreePoints, type MeasureMode } from './measurementGeometry';

export type SelectionFilter = 'auto' | 'vertex' | 'edge' | 'face' | 'point';
export type LengthUnit = 'mm' | 'cm' | 'm' | 'in';
export type MeasureDimension = 'length' | 'area' | 'angle';
export interface MeasureRow { label: string; value: number; dimension: MeasureDimension; }
export interface MeasureSettings {
  filter: SelectionFilter; unit: LengthUnit; precision: number; showXYZ: boolean;
  showGraphics: boolean; pinned: boolean; snap: boolean; projection: 'none' | 'xy' | 'xz' | 'yz';
}
export const DEFAULT_MEASURE_SETTINGS: MeasureSettings = {
  filter: 'auto', unit: 'mm', precision: 3, showXYZ: true, showGraphics: true, pinned: false, snap: true, projection: 'none',
};
export interface MeasureEntity {
  id: string; label: string; kind: 'point' | 'line' | 'circle' | 'polyline' | 'plane';
  point: THREE.Vector3; vertices: THREE.Vector3[];
  normal?: THREE.Vector3; area?: number; perimeter?: number;
  radius?: number; center?: THREE.Vector3;
}
export interface EngineeringState {
  settings: MeasureSettings;
  selections: { id: string; label: string; kind: string }[];
  rows: MeasureRow[];
  history: { id: number; mode: MeasureMode; title: string; rows: MeasureRow[] }[];
}
export const UNIT_SCALE: Record<LengthUnit, number> = { mm: 1, cm: .1, m: .001, in: 1 / 25.4 };
export function formatMeasureRow(row: MeasureRow, settings: Pick<MeasureSettings, 'unit' | 'precision'>): string {
  const scale = UNIT_SCALE[settings.unit];
  const value = row.value * (row.dimension === 'angle' ? 1 : row.dimension === 'area' ? scale * scale : scale);
  const precision = Math.max(0, Math.min(6, Math.round(settings.precision)));
  return (Math.abs(value) < .5 * 10 ** -precision ? 0 : value).toFixed(precision);
}
export function rowUnit(row: MeasureRow, unit: LengthUnit): string { return row.dimension === 'angle' ? '°' : row.dimension === 'area' ? unit + '²' : unit; }
const lengthRow = (label: string, value: number): MeasureRow => ({ label, value, dimension: 'length' });
const angleRow = (label: string, value: number): MeasureRow => ({ label, value, dimension: 'angle' });
export function pointRows(p: THREE.Vector3, prefix = ''): MeasureRow[] { return ['X', 'Y', 'Z'].map((a, i) => lengthRow(prefix + a, p.getComponent(i))); }
export function distanceRows(a: THREE.Vector3, b: THREE.Vector3, settings: MeasureSettings, label = '距离'): MeasureRow[] {
  const d = b.clone().sub(a), rows = [lengthRow(label, d.length())];
  if (settings.showXYZ) rows.push(...['X','Y','Z'].map((s,i) => lengthRow('Δ' + s, d.getComponent(i))));
  if (settings.projection !== 'none') {
    const axis = settings.projection === 'xy' ? 2 : settings.projection === 'xz' ? 1 : 0;
    const normal = Math.abs(d.getComponent(axis));
    const projected = d.clone().setComponent(axis, 0).length();
    rows.push(lengthRow(settings.projection.toUpperCase() + ' 投影距离', projected), lengthRow('法向分量', normal));
  }
  return rows;
}
export function angleAtVertex(vertex: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number | null {
  const u = a.clone().sub(vertex), v = b.clone().sub(vertex);
  if (u.lengthSq() < 1e-20 || v.lengthSq() < 1e-20) return null;
  return THREE.MathUtils.radToDeg(u.angleTo(v));
}
function acuteAngle(a: THREE.Vector3, b: THREE.Vector3): number { return THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.abs(a.clone().normalize().dot(b.clone().normalize()))))); }
/** 有限线段的最短距离，不把无限延长线距离冒充边间距离。 */
export function closestSegmentPoints(p1: THREE.Vector3, q1: THREE.Vector3, p2: THREE.Vector3, q2: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const d1=q1.clone().sub(p1), d2=q2.clone().sub(p2), r=p1.clone().sub(p2);
  const a=d1.lengthSq(), e=d2.lengthSq(), f=d2.dot(r); let s=0,t=0;
  if (a<=1e-20 && e<=1e-20) return [p1.clone(),p2.clone()];
  if (a<=1e-20) t=THREE.MathUtils.clamp(f/e,0,1);
  else { const c=d1.dot(r); if (e<=1e-20) s=THREE.MathUtils.clamp(-c/a,0,1);
    else { const b=d1.dot(d2), denom=a*e-b*b; if (Math.abs(denom)>1e-12*a*e) s=THREE.MathUtils.clamp((b*f-c*e)/denom,0,1);
      t=(b*s+f)/e; if(t<0){t=0;s=THREE.MathUtils.clamp(-c/a,0,1)}else if(t>1){t=1;s=THREE.MathUtils.clamp((b-c)/a,0,1)} }
  }
  return [p1.clone().addScaledVector(d1,s),p2.clone().addScaledVector(d2,t)];
}
export function measureEntities(entities: readonly MeasureEntity[], settings: MeasureSettings): { rows: MeasureRow[]; note: string; connector?: THREE.Vector3[] } {
  const rows: MeasureRow[]=[];
  if (!entities.length) return {rows,note:'选择一个对象查看尺寸，选择两个对象查看间距或夹角。'};
  if (entities.length===1) {
    const e=entities[0];
    if(e.kind==='point') rows.push(...pointRows(e.point));
    if(e.kind==='line'||e.kind==='polyline') rows.push(lengthRow('长度',e.vertices.slice(1).reduce((s,p,i)=>s+p.distanceTo(e.vertices[i]),0)));
    if(e.kind==='circle'&&e.radius!==undefined&&e.center){ rows.push(lengthRow('直径',2*e.radius),lengthRow('半径',e.radius),lengthRow('圆周长',2*Math.PI*e.radius));if(settings.showXYZ)rows.push(...pointRows(e.center,'圆心 ')); }
    if(e.kind==='plane'){if(e.area!==undefined)rows.push({label:'网格平面面积',value:e.area,dimension:'area'});if(e.perimeter!==undefined)rows.push(lengthRow('边界总周长',e.perimeter));}
    return{rows,note:e.kind==='circle'?'完整闭合圆边拟合；不是 B-rep 精确圆。':e.kind==='plane'?'共面连续三角网格，周长含内孔边界。':'可继续选择第二个对象。'};
  }
  if(entities.length>2){
    if(entities.every(e=>e.kind==='line'||e.kind==='polyline'||e.kind==='circle')){const length=entities.reduce((sum,e)=>sum+(e.kind==='circle'?2*Math.PI*(e.radius??0):e.vertices.slice(1).reduce((s,p,i)=>s+p.distanceTo(e.vertices[i]),0)),0);return{rows:[lengthRow('所选边总长',length)],note:'累计所选边长度；未连接的边不称为闭合周长。'};}
    return{rows,note:'距离/角度请选择两个对象；多选累计仅支持边。'};
  }
  const [a,b]=entities;
  if(a.kind==='point'&&b.kind==='point')return{rows:distanceRows(a.point,b.point,settings),note:'两个选点之间的直线距离。',connector:[a.point,b.point]};
  if(a.kind==='circle'&&b.kind==='circle'&&a.center&&b.center){
    rows.push(...distanceRows(a.center,b.center,settings,'圆心距'));
    if(a.normal&&b.normal&&a.radius!==undefined&&b.radius!==undefined&&Math.abs(a.normal.dot(b.normal))>.999999){
      const delta=b.center.clone().sub(a.center),height=Math.abs(delta.dot(a.normal));
      if(height<=Math.max(a.radius,b.radius,1)*1e-6){const d=delta.length(),ra=a.radius,rb=b.radius;rows.push(lengthRow('两圆边最小距离',Math.max(0,d-ra-rb,Math.abs(ra-rb)-d)),lengthRow('两圆边最大距离',d+ra+rb));}
    }
    return{rows,note:'圆心距基于拟合圆；最小/最大圆边距离仅对共面完整圆显示。',connector:[a.center,b.center]};
  }
  if(a.kind==='plane'&&b.kind==='plane'&&a.normal&&b.normal){
    const angle=acuteAngle(a.normal,b.normal);rows.push(angleRow('平面夹角（锐角）',angle));
    if(angle<1e-4){const distance=Math.abs(b.point.clone().sub(a.point).dot(a.normal));rows.unshift(lengthRow('平行参考平面间距',distance));return{rows,note:'无限参考平面间的垂直距离，不是两个有限面片的最小距离。',connector:[a.point,a.point.clone().addScaledVector(a.normal,b.point.clone().sub(a.point).dot(a.normal))]};}
    return{rows,note:'不平行平面仅显示夹角；不把交线处的零距离作为面片间距。'};
  }
  const point=a.kind==='point'?a:b.kind==='point'?b:null,other=point===a?b:a;
  if(point&&other.kind==='plane'&&other.normal){const signed=point.point.clone().sub(other.point).dot(other.normal),foot=point.point.clone().addScaledVector(other.normal,-signed);return{rows:[lengthRow('点到参考平面垂距',Math.abs(signed))],note:'到无限参考平面的垂距；垂足可能在所选面片以外。',connector:[point.point,foot]};}
  if(point&&other.kind==='line'){const segment=new THREE.Line3(other.vertices[0],other.vertices[other.vertices.length-1]),foot=segment.closestPointToPoint(point.point,true,new THREE.Vector3());return{rows:distanceRows(point.point,foot,settings,'点到有限边最短距离'),note:'垂足超出边时，取最近端点。',connector:[point.point,foot]};}
  if(a.kind==='line'&&b.kind==='line'){
    const [p,q]=closestSegmentPoints(a.vertices[0],a.vertices[a.vertices.length-1],b.vertices[0],b.vertices[b.vertices.length-1]);rows.push(...distanceRows(p,q,settings,'有限边最短距离'),angleRow('边夹角（锐角）',acuteAngle(a.vertices[a.vertices.length-1].clone().sub(a.vertices[0]),b.vertices[b.vertices.length-1].clone().sub(b.vertices[0]))));return{rows,note:'按有限线段计算最近点；角度取 0°–90°。',connector:[p,q]};
  }
  const line=a.kind==='line'?a:b.kind==='line'?b:null,plane=a.kind==='plane'?a:b.kind==='plane'?b:null;
  if(line&&plane?.normal){const d=line.vertices[line.vertices.length-1].clone().sub(line.vertices[0]);rows.push(angleRow('边与平面夹角',90-acuteAngle(d,plane.normal)));return{rows,note:'只计算边与参考平面的夹角。'};}
  return{rows,note:'此对象组合暂不计算最小间距；请改用点到点或点到参考平面。'};
}
/** 完整闭合边界拟合圆：拒绝椭圆、开放圆弧、非共面或不沿圆周有序的折线。 */
export function fitClosedCircle(points: readonly THREE.Vector3[]): ReturnType<typeof circleThroughThreePoints> {
  if(points.length<9)return null;
  const ring=points.slice(0,-1);if(points[0].distanceTo(points[points.length-1])>1e-5*Math.max(1,points[0].distanceTo(points[Math.floor(points.length/2)])))return null;
  const circle=circleThroughThreePoints(ring[0],ring[Math.floor(ring.length/3)],ring[Math.floor(2*ring.length/3)]);if(!circle)return null;
  const tolerance=Math.max(circle.radius*2e-3,1e-6);let sum=0;const vectors=ring.map(p=>p.clone().sub(circle.center));
  for(let i=0;i<vectors.length;i++){const v=vectors[i],next=vectors[(i+1)%vectors.length];if(Math.abs(v.length()-circle.radius)>tolerance||Math.abs(v.dot(circle.normal))>tolerance)return null;const angle=Math.atan2(circle.normal.dot(v.clone().cross(next)),v.dot(next));if(Math.abs(angle)>Math.PI*.75)return null;sum+=angle;}
  return Math.abs(Math.abs(sum)-2*Math.PI)<1e-3?circle:null;
}
