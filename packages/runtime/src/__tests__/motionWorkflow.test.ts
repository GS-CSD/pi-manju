import {expect,it} from 'vitest';
import {libtvBoardBindings,createEmptyVideoProject,previousMotionBrief,parseTimedPrompt,promptStoryboard,applyProjectPatch,createVideoStudioCapabilityRegistry,
  planCanvasWorkflow,workflowWaits,resolveCanvasAgentInputs,applyCanvasJobResult,needsShotPlan,providerOnly,
  type DiscoveredModel} from '../videoStudio/browser';
import type {VideoStudioJob} from '../videoStudio/jobs';
const request=`## 视频提示词
### 【镜头控制】
- **分镜**：全程一镜到底，无剪辑。
- **运镜规则（FPV 模式）**：
  升起后俯拍，随后贴地平移。
### 【画面内容】
#### 1. 启动（0-1 秒）
- **灯光**：灯光亮起。
- **镜头**：俯拍。
#### 2. 飞行（1-4 秒）
- **动作**：掠过冰面。
#### 3. 到达（4-5 秒）
- **动作**：落地。
## 配套图像生成提示词
不应混入本镜`;
const guide=`《远航》
| 时间 | 画面 | 运镜 |
|---|---|---|
| 0–1s | 启动 | 高空俯拍 |
| 1–4s | 飞行 | 贴地平移 |
| 4–5s | 到达 | 拉远 |`;
const models:DiscoveredModel[]=['libtv-image-lib-image-2.6-a','libtv-video-star-video2.5'].map((remoteId,i)=>({
  remoteId,connectionId:'libtv-cli-a',displayName:remoteId,rawMetadata:{},discoveredAt:'2026-12-18T00:00:00Z',
  capabilities:[{id:i?'video.generate':'image.generate',verified:true,source:'manifest',operationId:i?'libtv.video':'libtv.image'}]
}));
function build(text=request,notes=guide){
  const p=createEmptyVideoProject({id:'test',createdAt:'2026-12-18T00:00:00Z',initialRevisionId:'r',title:'test',prompt:'test'});
  let seq=0;
  const plan=promptStoryboard(p,text,k=>k+ ++seq,undefined,undefined,{useLibTV:true,models,guide:notes})!;
  if(plan.duplicate)throw Error();
  const next=applyProjectPatch(p,plan.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'new',now:p.createdAt}).project;
  return {plan,next};
}
it('retains the preceding prompt and only supplements camera cues on exactly matching timings',()=>{
  expect(providerOnly('使用libtv的模型')).toBe(true);
  expect(needsShotPlan('用 LibTV 生成一段 5 秒海边跟拍视频')).toBe(false);
  const history=[{role:'user',text:request},{role:'assistant',text:guide}];
  expect(previousMotionBrief(history)).toMatchObject({request,guide});
  expect(previousMotionBrief([...history,{role:'user',text:'另一件事'}])).toBeUndefined();
  const {table}=build().plan;
  expect(table.rows.map(r=>r.duration)).toEqual([1,3,1]);
  expect(table.rows[1]).toMatchObject({motion:'贴地平移',description:expect.stringContaining('掠过冰面')});
  expect(JSON.stringify(table)).not.toContain('不应混入');
  expect(table.shared).toContain('FPV');
  const withoutGuide=build(request,'');
  expect(withoutGuide.plan.table.rows.every(row=>!!row.motion)).toBe(true);
  const first=withoutGuide.next.graph.nodes.find(n=>n.capabilityId==='image.generate')!;
  expect(first.params.prompt).not.toContain('贴地平移');
  expect(build(request,guide.replace('4–5s','4–6s')).plan.table.rows[1].motion).toBe(withoutGuide.plan.table.rows[1].motion);
  expect(()=>parseTimedPrompt(request.replace('1-4 秒','2-4 秒'))).toThrow('空档');
});
it('waits for all ordered pictures before sending the full camera timeline to one continuous video',()=>{
  let {next:p}=build();
  const video=p.graph.nodes.find(n=>n.capabilityId==='video.generate')!;
  const images=p.graph.nodes.filter(n=>n.capabilityId==='image.generate');
  expect(video.params.duration).toBe(5);
  const plan=planCanvasWorkflow(p,undefined,undefined,video.id);
  expect(plan.blockers).toEqual([]);
  expect(plan.executeNodeIds).toEqual([...images.map(n=>n.id),video.id]);
  expect(workflowWaits(p,plan.executeNodeIds).get(video.id)?.size).toBe(3);
  expect(()=>resolveCanvasAgentInputs(p,video.id)).toThrow('第 1 镜');
  for(const n of images){
    p=applyCanvasJobResult(p,n.id,{projectId:p.id,nodeId:n.id,id:'job_'+n.id,status:'succeeded',outputs:[{uri:'https://example.org/'+n.id}],updatedAt:p.createdAt} as VideoStudioJob);
  }
  const inputs=resolveCanvasAgentInputs(p,video.id);
  expect(inputs.image).toHaveLength(3);
  expect(JSON.stringify(inputs.prompt)).toContain('1–4秒');
  expect(JSON.stringify(inputs.prompt)).toContain('贴地平移');
  expect(planCanvasWorkflow(p,undefined,undefined,video.id).executeNodeIds).toEqual([video.id]);
});
it('keeps separate timed clips for normal multi-shot stories',()=>{
  const {next}=build('用 LibTV 生成\n0-4秒 远景\n4-8秒 特写','');
  const clips=next.graph.nodes.filter(n=>n.capabilityId==='video.generate');
  expect(clips).toHaveLength(2);
  expect(clips.every(n=>n.params.chainFromTail&&n.providerBinding?.operationId==='libtv.video')).toBe(true);
});

it('binds a single intact storyboard without changing its content or unrelated images',()=>{
  const base=createEmptyVideoProject({id:'test',createdAt:'2026-12-19T00:00:00Z',initialRevisionId:'r',title:'test',prompt:'test'});
  const catalog=models.map((model,i)=>({...model,connectionId:'libtv-cli-'+'1'.repeat(24),
    displayName:i?'LibTV · Kling 4.5 Preview':'LibTV · Seedream 4.6',
    remoteId:i?'libtv-video-kling-v4-5':'libtv-image-jimeng-4.6'}));
  const selection='LibTV Seedream 4.6 制作首帧，LibTV Kling 4.5 Preview 制作视频';
  const apply=createVideoStudioCapabilityRegistry().asValidationMap();
  let seq=0;
  const plan=promptStoryboard(base,request,p=>p+ ++seq)!;
  if(plan.duplicate)throw Error();
  const project=applyProjectPatch(base,plan.proposal,apply,{revisionId:'rev2',now:base.createdAt}).project;
  project.graph.nodes.push({id:'unrelated',capabilityId:'image.generate',capabilityVersion:'1',status:'draft',title:'其他',
    inputs:{},params:{},approval:'required',outputAssetIds:[],position:{x:0,y:0}});
  const draft=libtvBoardBindings(project,catalog,selection)!;
  expect(draft.operations).toHaveLength(4);
  expect(draft.affectedNodeIds).not.toContain('unrelated');
  expect(libtvBoardBindings(project,catalog,'使用seed Dream 4.6生成图片可灵4.5生成视频')).toEqual(draft);
  expect(libtvBoardBindings(project,catalog,selection.replace('4.6','4.60'))).toBeUndefined();
  expect(libtvBoardBindings(project,[...catalog,{...catalog[0],connectionId:'libtv-cli-'+'2'.repeat(24)}],selection)).toBeUndefined();
  expect(libtvBoardBindings(project,catalog.slice(0,1),selection)).toBeUndefined();
  const bound=applyProjectPatch(project,draft,apply,{revisionId:'rev3',now:base.createdAt}).project;
  expect(bound.graph.edges).toEqual(project.graph.edges);
  expect(bound.graph.nodes.map(n=>n.params)).toEqual(project.graph.nodes.map(n=>n.params));
  expect(bound.graph.nodes.filter(n=>n.providerBinding?.operationId==='libtv.image')).toHaveLength(3);
  expect(bound.graph.nodes.filter(n=>n.providerBinding?.operationId==='libtv.video')).toHaveLength(1);
  expect(libtvBoardBindings(bound,catalog,selection)).toBeUndefined();
});

it('numbers linked character portraits, selected scenes and time-ordered frames, sharing duplicate URIs',async()=>{
  const {continuousInput,characterParams,bindPictureTokens,modelFrameParams}=await import('../videoStudio/browser');
  const {next:p,plan}=build();
  const video=p.graph.nodes.find(n=>n.capabilityId==='video.generate')!;
  const board=p.graph.nodes.find(n=>n.id===plan.boardId)!;
  const actor={...board,id:'actor',capabilityId:'character.design',params:characterParams(board.id,
    {name:'阿梨',description:'信使',visual:'白色夹克',shots:[1,3],source:'阿梨'})};
  const portrait={...board,id:'portrait',capabilityId:'image.generate',params:{portraitOf:actor.id},status:'succeeded' as const,outputAssetIds:['face']};
  p.graph.nodes.push(actor,portrait);
  p.graph.edges.push({id:'cast',sourceNodeId:'actor',sourcePortId:'card',targetNodeId:board.id,targetPortId:'characterCards'},
    {id:'toPortrait',sourceNodeId:'actor',sourcePortId:'card',targetNodeId:'portrait',targetPortId:'prompt'});
  for(const id of ['face','scene','first','middle','unused']){
    p.assetIndex[id]={id,name:id,kind:'image',uri:'https://example.com/'+id+'.png',createdAt:p.createdAt,
      provenance:{source:'upload',parentAssetIds:[],...(id==='face'&&{nodeId:'portrait'})}};
  }
  video.params.sceneReferences=[{assetId:'scene',description:'雨夜的冰原，左侧冷光'}];
  const pending=continuousInput(p,video);
  expect(pending.pictures.map(p=>p.asset?.id)).toEqual(['face','scene',undefined,undefined,undefined]);
  expect(pending.prompt).toContain('{{图1}} 角色｜阿梨：白色夹克');
  expect(pending.prompt).toContain('{{图2}} 场景｜雨夜的冰原，左侧冷光');
  for(const [i,id] of ['first','middle','first'].entries())
    board.params=modelFrameParams(board,plan.table.rows[i],i+1,plan.table.shared,id);
  p.graph.nodes.reverse();
  const final=continuousInput(p,video);
  expect(final.pictures.map(p=>p.asset?.id)).toEqual(['face','scene','first','middle']);
  expect(final.prompt).toContain('镜1 0–1秒 · {{图3}}');
  expect(final.prompt).toContain('镜2 1–4秒 · {{图4}}');
  expect(final.prompt).toContain('镜3 4–5秒 · {{图3}}');
  expect(final.prompt.match(/出场：阿梨/g)).toHaveLength(2);
  expect(final.prompt).not.toContain('unused');
  expect(resolveCanvasAgentInputs(p,video.id).image.map(a=>(a as {id:string}).id)).toEqual(['face','scene','first','middle']);
  expect(bindPictureTokens(final.prompt,['a','b','c','d']).match(/\{\{Node c\}\}/g)).toHaveLength(2);
});

it('supports 30 images on Seedance 2.6, enforces Flash limits and refuses to truncate or forge placeholders',async()=>{
  const {continuousInput,bindPictureTokens}=await import('../videoStudio/browser');
  const source='LibTV Seedance 2.6 一镜到底\n'+Array.from({length:30},(_,i)=>i+'-'+(i+1)+'秒 画面：车站'+i+' 运镜：慢推').join('\n');
  const {next:p}=build(source,'');
  const video=p.graph.nodes.find(n=>n.capabilityId==='video.generate')!;
  video.providerBinding={...models[1],operationId:'libtv.video',modelId:'libtv-video-star-video2.6'};
  expect(continuousInput(p,video).pictures).toHaveLength(30);
  video.providerBinding.modelId+='-flash';
  expect(()=>continuousInput(p,video)).toThrow('10 张');
  expect(()=>bindPictureTokens('{{图3}}',['a','b'])).toThrow('没有对应');
  expect(()=>bindPictureTokens('{{图1}}',['a','b'])).toThrow('遗漏');
  expect(()=>bindPictureTokens('{{图1}} {{图2}}',['a','a'])).toThrow('重复');
  expect(()=>bindPictureTokens('{{Node other}}',['a'])).toThrow('远端');
  const {next:long}=build('LibTV 一镜到底\n0-2秒 '+('云'.repeat(1901))+'\n2-5秒 蓝天','');
  expect(()=>continuousInput(long,long.graph.nodes.find(n=>n.capabilityId==='video.generate')!)).toThrow('1900');
});
