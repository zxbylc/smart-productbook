import React, { useEffect, useState } from 'react';
import type { ViewerEngine, MeasureMode, MeasurementState } from './engine/ViewerEngine';
import { DEFAULT_MEASURE_SETTINGS, formatMeasureRow, rowUnit, type MeasureSettings } from './engine/engineeringMeasurement';
interface Props { state:MeasurementState; engine:ViewerEngine|null; onMode:(mode:MeasureMode)=>void; exploded:boolean; }
const MODES:{mode:MeasureMode;label:string}[]=[{mode:'entities',label:'几何对象'},{mode:'distance',label:'点到点'},{mode:'diameter',label:'三点定圆'},{mode:'perimeter',label:'闭合周长'},{mode:'angle',label:'三点角度'}];
const HINTS:Record<MeasureMode,string>={entities:'直接选择点、直线边、圆边或平面。再点同一对象取消；最多六选。',distance:'依次点选两个位置；继续点选可测下一段，XYZ 为后一点减前一点。',diameter:'沿同一圆周点选三个不共线点；优先使用对象测量直接选完整圆边。',perimeter:'沿轮廓依次点选至少三个点，再闭合计算；包含最后一点到第一点。',angle:'先选角顶点，再选两条角边上的点，得到 0°–180° 夹角。'};
const KINDS:Record<string,string>={point:'点',line:'边',circle:'圆',plane:'面',polyline:'链'};
export function MeasurementPanel({state,engine,onMode,exploded}:Props){
  const [collapsed,setCollapsed]=useState(false),[historyOpen,setHistoryOpen]=useState(false),[copyState,setCopyState]=useState('');
  const detail=state.engineering,settings=detail?.settings??DEFAULT_MEASURE_SETTINGS,rows=detail?.rows??[],selections=detail?.selections??[],history=detail?.history??[];
  const set=(p:Partial<MeasureSettings>)=>engine?.setMeasureSettings(p);
  useEffect(()=>setCopyState(''),[state.result?.value,state.mode,settings.unit,settings.precision,selections.length]);
  const copy=async(text:string)=>{
    let copied=false;
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);copied=true;}}catch{/* 离线文件/系统策略可能限制 Clipboard API，仍尝试用户手势下的原生复制。 */}
    if(!copied){
      const el=document.createElement('textarea');el.value=text;el.style.position='fixed';el.style.opacity='0';
      document.body.append(el);el.select();try{copied=document.execCommand('copy');}catch{/* 明确反馈失败，不假报成功。 */}finally{el.remove();}
    }
    setCopyState(copied?'已复制':'复制失败，请手动选取结果');
  };
  return <section className={'pb-measure-hint pb-tool-panel pb-engineering-measure'+(collapsed?' is-collapsed':'')} role="region" aria-label="测量工具">
    <header className="pb-em-header"><span className="pb-em-icon" aria-hidden="true">⌖</span><strong>测量</strong><span className="pb-em-badge">网格参考</span><button className={settings.pinned?'is-pinned':''} aria-pressed={settings.pinned} title="固定工具窗，Esc 不关闭" onClick={()=>set({pinned:!settings.pinned})}>{settings.pinned?'已固定':'固定'}</button><button title={collapsed?'展开测量面板':'收起测量面板'} aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>{collapsed?'展开':'收起'}</button><button title="退出测量" aria-label="退出测量" onClick={()=>engine?.cancelMeasure()}>×</button></header>
    {!collapsed&&<div className="pb-em-body">
      <div className="pb-em-modes" role="group" aria-label="测量方式">{MODES.map(({mode,label})=><button key={mode} aria-pressed={state.mode===mode} className={state.mode===mode?'on':''} onClick={()=>{onMode(mode);setCopyState('')}}>{label}</button>)}</div>
      {state.mode==='entities'?<label className="pb-em-field"><span>选择过滤器</span><select aria-label="选择过滤器" value={settings.filter} onChange={e=>set({filter:e.target.value as MeasureSettings['filter']})}><option value="auto">自动 · 点 / 边 / 面</option><option value="vertex">网格顶点</option><option value="edge">直线边 / 完整圆边</option><option value="face">平面</option><option value="point">任意表面点</option></select></label>:<label className="pb-em-check"><input type="checkbox" checked={settings.snap} onChange={e=>set({snap:e.target.checked})}/>捕捉附近网格顶点 <span>12 px</span></label>}
      <p className="pb-em-help">{HINTS[state.mode]}</p>
      <div className="pb-em-section-head"><strong>所选对象 <span>{selections.length}{state.mode==='entities'?' / 6':''}</span></strong><button onClick={()=>engine?.clearMeasure()} disabled={!selections.length}>清空选择</button></div>
      <ol className="pb-em-selections" aria-label="所选对象列表">{selections.length?selections.map((s,i)=><li key={s.id}><span className="pb-em-kind">{KINDS[s.kind]??'点'}</span><span title={s.label}><b>{i+1}.</b> {s.label}</span><button title={'移除 '+s.label} aria-label={'移除第 '+(i+1)+' 个对象'} onClick={()=>engine?.removeMeasureSelection(s.id)}>×</button></li>):<li className="pb-em-empty">在模型上选择测量对象</li>}</ol>
      <div className="pb-em-actions"><button disabled={!selections.length} onClick={()=>engine?.undoMeasurePoint()}>撤销上一选</button>{state.mode==='perimeter'&&<button className="primary" disabled={state.pointCount<3||state.complete} onClick={()=>engine?.finishPerimeter()}>闭合并计算</button>}</div>
      <div className="pb-em-section-head"><strong>测量结果</strong><button disabled={!rows.length} onClick={()=>void copy(rows.map(r=>r.label+'\t'+formatMeasureRow(r,settings)+' '+rowUnit(r,settings.unit)).join('\n'))}>复制全部</button></div>
      <div className="pb-em-results" aria-live="polite">{rows.length?<table><thead><tr><th>类型</th><th>数值</th><th>单位</th></tr></thead><tbody>{rows.map((r,i)=><tr key={r.label} className={i===0?'primary':''}><th>{r.label}</th><td><button title={'复制 '+r.label} onClick={()=>void copy(formatMeasureRow(r,settings)+' '+rowUnit(r,settings.unit))}>{formatMeasureRow(r,settings)}</button></td><td>{rowUnit(r,settings.unit)}</td></tr>)}</tbody></table>:<p className="pb-em-empty">{selections.length?'继续选择对象以计算结果':'尚无测量结果'}</p>}</div>
      <div className="pb-em-units"><label>长度单位<select aria-label="测量长度单位" value={settings.unit} onChange={e=>set({unit:e.target.value as MeasureSettings['unit']})}><option value="mm">毫米 mm</option><option value="cm">厘米 cm</option><option value="m">米 m</option><option value="in">英寸 in</option></select></label><label>显示小数位<select aria-label="测量显示小数位" value={settings.precision} onChange={e=>set({precision:Number(e.target.value)})}>{[0,1,2,3,4,5,6].map(n=><option key={n} value={n}>{n} 位</option>)}</select></label></div>
      <div className="pb-em-options"><label><input type="checkbox" checked={settings.showXYZ} onChange={e=>set({showXYZ:e.target.checked})}/>显示 XYZ 分量</label><label><input type="checkbox" checked={settings.showGraphics} onChange={e=>set({showGraphics:e.target.checked})}/>图形区标注</label></div>
      <label className="pb-em-field"><span>投影到模型坐标面</span><select aria-label="测量投影平面" value={settings.projection} onChange={e=>set({projection:e.target.value as MeasureSettings['projection']})}><option value="none">无</option><option value="xy">XY 平面</option><option value="xz">XZ 平面</option><option value="yz">YZ 平面</option></select></label>
      {state.message&&<p className="pb-em-status" role="status">{state.message}</p>}
      {state.complete&&state.mode!=='entities'&&<p className="pb-em-help">测量完成；再次点选可开始下一次。</p>}
      {copyState&&<p className="pb-em-copy-status" role="status">{copyState}</p>}
      <div className="pb-em-section-head"><button className="pb-em-history-toggle" aria-expanded={historyOpen} onClick={()=>setHistoryOpen(!historyOpen)}>{historyOpen?'▾':'▸'} 会话测量历史 <span>{history.length} / 20</span></button>{historyOpen&&<button disabled={!history.length} onClick={()=>engine?.clearMeasureHistory()}>清空历史</button>}</div>
      {historyOpen&&<ol className="pb-em-history">{history.length?history.map(h=><li key={h.id}><button title="恢复此测量快照" onClick={()=>engine?.restoreMeasureHistory(h.id)}><span>#{h.id} {h.title}</span><b>{h.rows[0]?.label} {h.rows[0]&&formatMeasureRow(h.rows[0],settings)} {h.rows[0]&&rowUnit(h.rows[0],settings.unit)}</b></button></li>):<li className="pb-em-empty">本次查看会话暂无历史</li>}</ol>}
      <footer className="pb-em-caution">基于转换后的三角网格，圆边为拟合值，曲线折线周长为近似值；显示小数位不代表 CAD 精度。坐标相对模型原点，与地面基准无关。{exploded&&<strong> 当前爆炸视图含零件位移；改变爆炸量会清空当前选择。</strong>} 历史仅保留本次查看快照。</footer>
    </div>}
  </section>;
}
