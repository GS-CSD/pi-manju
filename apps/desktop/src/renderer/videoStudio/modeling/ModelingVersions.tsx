import {useEffect,useState} from 'react';
import {modelingScenePlanSchema,type StudioNode,type ModelingScenePlan} from '@jarvis/runtime/videoStudio/browser';
import type {ModelingVersion} from '../../../projectDatabase';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {ScenePlanEditor} from './ScenePlanEditor';

export function VersionPreview({node,plan}:{node:StudioNode;plan:ModelingScenePlan}) {
  if(plan.version===2||plan.version===3)return <section className="modeling-program-preview" aria-label="场景版本信息">
    <strong>{plan.title}</strong><p>{plan.version===3?'Three.js':'Blender'} · {plan.durationSeconds} 秒 · {plan.fps} fps · {plan.output.resolution}</p>
  </section>;
  return <ScenePlanEditor previewOnly node={{...node,params:{modelingPlan:plan}}} disabled onSave={()=>{}}/>;
}

export function ModelingVersions({bridge,projectId,node,flush,blocked,onChoose,active}:{
  bridge:VideoStudioBridge;projectId:string;node:StudioNode;flush:(active?:boolean)=>Promise<boolean>;blocked:boolean;active?:boolean;
  onChoose:(version:ModelingVersion,plan:ModelingScenePlan)=>void;
}) {
  const [open,setOpen]=useState(false),[rows,setRows]=useState<ModelingVersion[]>([]),[id,setId]=useState(0);
  const [plan,setPlan]=useState<ModelingScenePlan>(),[error,setError]=useState(''),[preview,setPreview]=useState(false);
  const [limit,setLimit]=useState(1),[more,setMore]=useState(false);
  const visible=active??open;
  useEffect(()=>{
    if(!visible)return;
    let live=true;
    setError('');setPlan(undefined);setRows([]);setPreview(false);
    async function load(){
      if(!await flush(false))throw Error('当前项目尚未保存，无法读取版本。');
      const all:ModelingVersion[]=[];
      let page:ModelingVersion[]=[];
      for(let i=0;i<limit;i++){
        page=await bridge.listModelingVersions!({projectId,nodeId:node.id,before:all.at(-1)?.sequence});
        if(!live)return;
        all.push(...page);
        if(page.length<50)break;
      }
      setRows(all);setMore(page.length===50);setId(old=>all.some(r=>r.sequence===old)?old:all[0]?.sequence??0);
    }
    void load().catch(e=>{if(live)setError(e.message)});
    return ()=>{live=false};
  },[visible,limit,bridge,projectId,node.id,flush]);
  useEffect(()=>{
    if(!visible||!rows.some(r=>r.sequence===id))return;
    let live=true;setPlan(undefined);setError('');setPreview(false);
    void bridge.getNodeHistoryDetail!({projectId,sequence:id}).then(detail=>{
      if(!live)return;
      const snapshot=detail?.snapshot as {node?:StudioNode}|undefined;
      if(detail?.nodeId!==node.id||detail.projectId!==projectId||snapshot?.node?.id!==node.id)throw Error('读取的版本与节点不匹配。');
      setPlan(modelingScenePlanSchema.parse(snapshot.node.params.modelingPlan));
    }).catch(()=>{if(live)setError('无法读取该场景版本。');});
    return ()=>{live=false};
  },[visible,rows,id,projectId,node.id,bridge]);
  const selected=rows.find(r=>r.sequence===id);
  const content = <>
    <p className="modeling-versions-intro">选择已保存的场景作为基线，先预览，再向 Agent 提出调整。</p>
    {visible&&<><label>优化基线<select aria-label="优化基线" value={id} onChange={e=>{setPlan(undefined);setId(Number(e.target.value));}}>
      {rows.map((r,i)=><option key={r.sequence} value={r.sequence}>V{r.version}{i===0?' · 最近保存':''}{r.parentVersion? ' ← V'+r.parentVersion:''} · {new Date(r.createdAt).toLocaleString()}</option>)}
    </select></label>
    {more&&<button type="button" onClick={()=>setLimit(n=>n+1)}>加载更早版本</button>}
    {selected&&<p>{plan?.version===3?'Three.js 场景':plan?.version===2?'Blender 场景':`${selected.objects} 个对象 · ${selected.cameras} 个命名机位`}{selected.request?' · '+selected.request:''}</p>}
    {!rows.length&&!error&&<small>仅列出已保存的场景设计。</small>}
    {error&&<p role="alert">{error}</p>}
    <div className="modeling-version-actions"><button type="button" disabled={!plan} onClick={()=>setPreview(!preview)}>{preview?'收起预览':'预览所选版本'}</button>
    <button type="button" disabled={!plan||!selected||blocked} onClick={()=>{if(plan&&selected)onChoose(selected,plan);}}>基于此版向 Agent 提需求</button></div>
    {blocked&&<small>先保存或放弃未保存的编辑，并处理当前任务和待审阅方案。</small>}
    {preview&&plan&&<VersionPreview key={id} node={node} plan={plan}/>}</>}
  </>;
  return active===undefined ? <details className="web-scene-review-details modeling-versions" onToggle={e=>setOpen(e.currentTarget.open)}><summary>建模版本与 Agent 优化</summary>{content}</details>
    : <section className="modeling-versions" aria-label="建模版本与 Agent 优化"><h3>建模版本与 Agent 优化</h3>{content}</section>;
}
