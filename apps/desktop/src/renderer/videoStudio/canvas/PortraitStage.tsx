import {useState} from 'react';
import {portraitBatch,type DiscoveredModel,type ProviderBinding,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {NodeImagePreview} from '../NodeImagePreview';

export function pendingPortraitGroups(project:VideoProject){
  const boards=new Set(project.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan'&&n.params.portraitGroup===n.id).map(n=>n.id));
  return [...new Set(project.graph.nodes.flatMap(n=>n.capabilityId==='character.design'&&n.params.castScriptId&&
    typeof n.params.castBoardId==='string'&&!boards.has(n.params.castBoardId)?[n.params.castBoardId]:[]))];
}

export function PortraitStage({project,group,models,disabled,start,open,configure}:{
  project:VideoProject;group:string;models:DiscoveredModel[];disabled:boolean;
  start(binding?:ProviderBinding):void;open(id:string):void;configure():void;
}){
  const [key,setKey]=useState('');
  let batch;
  try{batch=portraitBatch(project,group);}catch(error){return <p role="alert">{(error as Error).message}</p>;}
  const routes=models.flatMap(m=>m.capabilities.flatMap(c=>c.id==='image.generate'&&c.operationId&&c.verified&&c.status!=='rejected'
    ?[{key:JSON.stringify([m.connectionId,m.remoteId,c.operationId]),name:m.displayName||m.remoteId,
      route:{connectionId:m.connectionId,modelId:m.remoteId,operationId:c.operationId}}]:[]));
  const selected=routes.find(r=>r.key===key);
  const missing=batch.entries.filter(e=>!e.asset);
  return <section className="portrait-stage" aria-label="角色定妆图任务">
    <header>角色定妆图 <span>{batch.entries.length-missing.length} / {batch.entries.length}</span></header>
    <small>{batch.script.title}</small>
    <div className="portrait-list">{batch.entries.map(({actor,card,picture,asset},i)=><div key={card.id}>
      <span className="ref-number" aria-label={'角色 '+(i+1)}>{String(i+1).padStart(2,'0')}</span>
      {asset?<NodeImagePreview compact title={actor.name+' 定妆图'} uri={asset.uri}/>:<span>{Array.from(actor.name)[0]}</span>}
      <button type="button" onClick={()=>open(picture.id)}>{actor.name}<small>{asset?'已就绪':
        ({running:'生成中',queued:'排队中',paused:'待核对',retrying:'等待重试',failed:'失败',cancelled:'已取消',stale:'需更新'} as Record<string,string>)[picture.status]??'待生成'}</small></button>
      <button type="button" onClick={()=>open(card.id)} aria-label={'编辑'+actor.name+'的角色描述'}>编辑角色描述</button>
    </div>)}</div>
    {!!missing.length&&(routes.length?<select aria-label="角色图片模型" disabled={disabled} value={key} onChange={e=>setKey(e.target.value)}>
      <option value="">选择定妆图模型</option>
      {routes.map(r=><option key={r.key} value={r.key}>{r.name} · {r.route.connectionId}</option>)}
    </select>:<button type="button" className="studio-secondary-button" onClick={configure}>配置图片模型</button>)}
    <p>全部就绪后，当前 Agent 将读取剧本和角色图规划分镜。生图与分镜分析可能计费，不生成视频。</p>
    <button type="button" className="studio-primary-button" disabled={disabled||!!missing.length&&!selected} onClick={()=>start(selected?.route)}>
      {missing.length?'生成 '+missing.length+' 张定妆图并规划分镜':'用现有角色图规划分镜'}</button>
  </section>;
}
