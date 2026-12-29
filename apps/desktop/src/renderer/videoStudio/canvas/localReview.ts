import {resolveCanvasAgentInputs,type VideoProject,type StudioNode,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {independentMedia} from './mediaPresets';
import {selectionContext} from './agentSelection';

import {reviewRoles,inspectRole,type Assignment,type Answer,type Expert} from './reviewRules';
export {reviewRoles};
type Finding={role:typeof reviewRoles[number];text:string};
type Row={id:string;title:string;blocked:boolean;findings:Finding[];missing:string[];editable:boolean};
export type Review={projectId:string;revision:string;ids:string[];source:string;stage:number;rows:Row[]};

function prompt(n:StudioNode){return typeof n.params.prompt==='string'?n.params.prompt:'';}
function editable(n:StudioNode){
  return Boolean(independentMedia(n)&&n.status==='draft'&&n.approval==='required'&&!n.jobId&&!n.outputAssetIds.length);
}

// Suggestions are local, explicit and derived from matching lines, not a model inference.
export function sharedNotes(p:VideoProject,ids:string[]){
  const {selected}=selectionContext(p,ids);
  if(selected.length<2||selected.length>20)return [];
  const counts=new Map<string,number>();
  for(const n of selected){
    const lines=new Set(prompt(n).split(/[。；\n]/).map(s=>s.trim()));
    for(const line of lines)if(line.length>=4&&line.length<=120&&!line.startsWith('【'))
      counts.set(line,(counts.get(line)??0)+1);
  }
  return [...counts].filter(([text,n])=>n>=2&&!p.brief.constraints?.includes(text)).sort((a,b)=>b[1]-a[1]).slice(0,5);
}

export function startReview(p:VideoProject,ids:string[]):Review{
  const {selected,upstream}=selectionContext(p,ids);
  if(!selected.length||selected.length>20||selected.length!==new Set(ids).size)throw Error('请选择 1 到 20 个有效节点。');
  const scope=selected.map(n=>n.id);
  const members=new Set(scope);
  const outputs=new Set(selected.flatMap(n=>n.outputAssetIds));
  const source=JSON.stringify([p.brief.constraints,p.brief.aspectRatio,selected,
    upstream.map(n=>[n.id,n.status,n.jobId,n.outputAssetIds,n.params]),
    p.timeline.clips.filter(c=>outputs.has(c.assetId??'')),
    p.graph.edges.filter(e=>members.has(e.sourceNodeId)||members.has(e.targetNodeId))]);
  const rows=selected.map(n=>({id:n.id,title:n.title,blocked:false,findings:[],missing:[],editable:editable(n)}));
  return {projectId:p.id,revision:p.headRevision,ids:scope,source,stage:0,rows};
}

export function assignment(p:VideoProject,scope:Review,role:Expert):Assignment{
  const nodes=new Map(p.graph.nodes.map(n=>[n.id,n]));
  const selected=scope.ids.map(id=>nodes.get(id)!);
  if(role===0)return {role,rows:selected.map(n=>{
    try{
      const inputs=resolveCanvasAgentInputs(p,n.id);
      const ratio=n.params.ratio??n.params.aspect_ratio;
      return {id:n.id,ready:true,imageCount:(inputs.image?.length??0)+(inputs.reference?.length??0),
        ratio:typeof ratio==='string'?ratio:undefined,expected:p.brief.aspectRatio,
        blank:!prompt(n).trim()&&!inputs.prompt?.length&&Boolean(independentMedia(n))};
    }catch{return {id:n.id,ready:false,imageCount:0,blank:false};}
  })};
  if(role===1)return {role,notes:p.brief.constraints??[],rows:selected.map(n=>({
    id:n.id,prompt:prompt(n),locks:(n.visualLocks??[]).map(l=>({text:l.text,valid:l.references.every(id=>p.assetIndex[id]?.kind==='image')}))
  }))};
  return {role,rows:selected.map(n=>({
    id:n.id,edges:p.graph.edges.filter(e=>e.sourceNodeId===n.id).length,
    clips:p.timeline.clips.filter(c=>n.outputAssetIds.includes(c.assetId??'')).length,
    outputs:n.outputAssetIds.length,missing:n.outputAssetIds.filter(id=>!p.assetIndex[id]).length
  }))};
}

function assertScope(fresh:Review,prior:Review){
  if(prior.source!==fresh.source||prior.projectId!==fresh.projectId||prior.revision!==fresh.revision||
     JSON.stringify(prior.ids)!==JSON.stringify(fresh.ids))throw Error('项目或选区已变化，请重新会审。');
}

function receive(review:Review,answer:Answer):Review{
  if(answer.role!==review.stage||answer.rows.length!==review.rows.length)throw Error('会审结果不完整。');
  const next=structuredClone(review);
  next.rows.forEach((row,i)=>{
    const finding=answer.rows[i];
    if(finding.id!==row.id)throw Error('会审节点不匹配。');
    row.blocked||=finding.blocked;
    if(finding.missing)row.missing=finding.missing;
    row.findings.push({role:reviewRoles[answer.role],text:finding.text});
  });
  next.stage++;
  return next;
}

export function finishParallel(p:VideoProject,ids:string[],scope:Review,answers:Answer[]){
  const fresh=startReview(p,ids);
  assertScope(fresh,scope);
  if(answers.length!==3)throw Error('会审结果不完整。');
  return answers.slice().sort((a,b)=>a.role-b.role).reduce(receive,fresh);
}

export function nextReview(p:VideoProject,ids:string[],previous?:Review):Review{
  const fresh=startReview(p,ids);
  if(previous)assertScope(fresh,previous);
  const review=previous??fresh;
  if(review.stage>=reviewRoles.length)throw Error('会审已结束。');
  if(review.stage<3)return receive(review,inspectRole(assignment(p,review,review.stage as Expert)));
  const next=structuredClone(review);
  next.stage++;
  for(const row of next.rows){
    row.editable=row.editable&&!row.blocked;
    row.findings.push({role:'导演',text:row.blocked?'暂缓改稿，先修复输入。':!row.editable?'保留原节点，仅供审阅。':
      row.missing.length?'可选择项目约定，预览后补入草稿。':'无需补入项目约定。'});
  }
  return next;
}

export function reviewEdits(p:VideoProject,ids:string[],review:Review,note:string):ProjectOperation[]{
  if(!note||!p.brief.constraints?.includes(note)||review.stage!==reviewRoles.length)throw Error('请完成会审并选择一条当前项目约定。');
  // Re-run all local checks, including input readiness and same-revision receipts.
  let fresh:Review|undefined;
  for(const _ of reviewRoles)fresh=nextReview(p,ids,fresh);
  if(JSON.stringify(fresh)!==JSON.stringify(review))throw Error('会审依据已变化，请重新会审。');
  const ops:ProjectOperation[]=[];
  for(const row of review.rows){
    if(!row.editable||!row.missing.includes(note))continue;
    const n=p.graph.nodes.find(n=>n.id===row.id)!;
    const text=[prompt(n),note].filter(Boolean).join('\n');
    if(text.length>2000)throw Error('追加后描述超过 2000 字，未改动选区。');
    ops.push({type:'setNodeParams',nodeId:n.id,params:{...n.params,prompt:text}});
  }
  if(!ops.length)throw Error('本次没有可以补入此约定的草稿。');
  return ops;
}
