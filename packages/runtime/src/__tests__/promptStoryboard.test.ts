import {it,expect} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,formatShotTable,
  parseTimedPrompt,parseShotTable,promptStoryboard,modelFrameParams,sceneBoardInput,timeShotTable,
  shotBranches,storyboardSource,missingFrameChain,readTimedShot,storyboardOperations,storyboardScenes,resolveCanvasAgentInputs,planCanvasWorkflow,
  type VideoProject,type ProjectOperation} from '../videoStudio/browser';

const text=`【12秒镜头设计】
0—2秒｜核心启动
微距特写胸部反应堆。
镜头缓慢环绕。
2—4.2秒｜机甲觉醒
双眼亮起。
4.2—6.6秒｜全身展开
镜头快速后拉。
6.6—7.45秒｜动力点火
脚部喷流。
7.45—10.54秒｜升空
广角仰拍。
10.54—12秒｜英雄镜头
片名渐隐。
【音效】
立体声音频。`;
let seq=0;
const id=(kind:string)=>kind+'_'+(++seq);
const now='2026-12-15T00:00:00Z';
const apply=(p:VideoProject,operations:ProjectOperation[])=>applyProjectPatch(p,{baseRevision:p.headRevision,operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:id('r'),now}).project;
function create(prefix:string) {
  const base=createEmptyVideoProject({id:'test',title:'Test',prompt:'video',initialRevisionId:'r',createdAt:now});
  const prompt=prefix+'\n'+text;
  const result=promptStoryboard(base,prompt,id)!;
  if(result.duplicate)throw Error('unexpected');
  const project=apply(base,result.proposal.operations);
  const board=project.graph.nodes.find(n=>n.id===result.boardId)!;
  return {project,board,prompt,table:result.table};
}
it('parses decimal clocks without drift or trailing production instructions',()=>{
  const t=parseTimedPrompt(text)!;
  expect(t.rows.map(r=>r.duration)).toEqual([2,2.2,2.4,.85,3.09,1.46]);
  expect(timeShotTable(t).at(-1)?.end).toBe(12);
  expect(t.rows[0].motion).toContain('环绕');
  expect(t.rows[0].description).toContain('反应堆');
  expect(JSON.stringify(t)).not.toContain('立体声音频');
  expect(parseShotTable(formatShotTable(t))).toEqual(t);
  const labeled=parseTimedPrompt('镜头1：00:00–00:03｜景别：近景 运镜：推进 画面：灯塔 镜头分析：开场\n3s-6s 海浪')!;
  expect(labeled.rows[0]).toMatchObject({duration:3,framing:'近景',description:'灯塔',motion:'推进',analysis:'开场'});
});
it('leaves ordinary prose alone and blocks ambiguous timings',()=>{
  expect(parseTimedPrompt('请制作 3-5 秒短片')).toBeUndefined();
  expect(()=>parseTimedPrompt('0-2秒 A\n1-4秒 B')).toThrow('重叠');
  expect(()=>parseTimedPrompt('0-2秒 A\n3-4秒 B')).toThrow('空档');
  expect(()=>parseTimedPrompt('0-2秒 A\n2-2秒 B')).toThrow('晚于');
  expect(()=>parseTimedPrompt(text.replace('12秒镜头设计','15秒镜头设计'))).toThrow('总时长');
});
it('materializes a reusable board, isolated first frames and draft segments before any binding',()=>{
  const {board,project,prompt}=create('制作机甲短片');
  expect(promptStoryboard(project,prompt,id)).toMatchObject({boardId:board.id,duplicate:true});
  const frames=project.graph.nodes.filter(n=>n.capabilityId==='image.generate');
  expect(frames).toHaveLength(6);
  for(const frame of frames){
    expect(frame.position.x+400).toBeLessThan(board.position.x);
    const branch=shotBranches(project,board)!.get(readTimedShot(frame)!.sequence)!;
    expect(branch.image.id).toBe(frame.id);
    expect(branch.text.position.x).toBeLessThan(branch.child.position.x);
    expect(branch.child.position.x).toBeLessThan(board.position.x);
    expect(project.graph.edges.filter(e=>e.sourceNodeId===board.params.shotScriptId).map(e=>e.targetNodeId)).toEqual(expect.arrayContaining([frame.id,branch.text.id]));
    expect(project.graph.edges.some(e=>e.sourceNodeId===board.id && e.targetNodeId===frame.id)).toBe(false);
  }
  expect(project.graph.nodes.filter(n=>n.capabilityId==='video.generate')).toHaveLength(1);
  expect(project.graph.edges.filter(e=>e.sourceNodeId===board.id)).toEqual([expect.objectContaining({targetPortId:'prompt'})]);
  expect(project.graph.nodes.every(n=>!n.providerBinding&&n.approval==='required'&&n.status==='draft')).toBe(true);
  expect(JSON.stringify(resolveCanvasAgentInputs(project,frames[0].id))).not.toContain('英雄镜头');
  const plan=storyboardOperations(project,board.id,{image:{connectionId:'im',modelId:'i',operationId:'image.generate'},video:{connectionId:'vid',modelId:'v',operationId:'video.generate'},adapter:'minimax-h3'},id);
  const synced=apply(project,plan.operations);
  expect(planCanvasWorkflow(synced,board.id).blockers).toEqual([]);
  const pending=planCanvasWorkflow(synced,board.id).executeNodeIds.map(id=>synced.graph.nodes.find(n=>n.id===id)!);
  expect(pending.filter(n=>n.capabilityId==='video.generate')).toHaveLength(6);
  expect(pending.filter(n=>n.capabilityId==='image.generate')).toHaveLength(1);
});
it('uses generated stills then prioritizes per-row uploads in a continuous Blender scene and individual scenes',()=>{
  const {project,board,table}=create('使用 Blender 生成机甲短片');
  const whole=project.graph.nodes.find(n=>n.capabilityId==='model.generate')!;
  const frame=project.graph.nodes.find(n=>readTimedShot(n)?.sequence===2)!;
  frame.outputAssetIds=['still'];frame.status='succeeded';
  project.assetIndex.still={id:'still',kind:'image',name:'still',uri:'https://example.invalid/i.png',provenance:{source:'generated',nodeId:frame.id,parentAssetIds:[]},createdAt:now};
  expect(sceneBoardInput(project,whole.id)?.frames.map(f=>f.asset.id)).toEqual(['still']);
  const upload={...project.assetIndex.still,id:'custom',uri:'/api/jarvis/studio-image/test/reference_images/custom.png',provenance:{source:'upload' as const,parentAssetIds:[]}};
  const updated=apply(project,[{type:'upsertAsset',asset:upload},{type:'setNodeParams',nodeId:board.id,params:modelFrameParams(board,table.rows[1],2,table.shared,'custom')}]);
  expect(updated.graph.nodes.find(n=>n.id===frame.id)?.status).toBe('succeeded');
  const guide=sceneBoardInput(updated,whole.id)!;
  expect(guide.frames.map(f=>f.asset.id)).toEqual(['custom']);
  expect(guide.text).toContain('317–360 帧');
  const split=storyboardScenes(updated,board.id,'all','blender',id);
  const local=apply(updated,split.operations);
  expect(sceneBoardInput(local,split.nodeIds[1])?.frames[0].asset.id).toBe('custom');
  expect(sceneBoardInput(local,split.nodeIds[0])?.frames).toHaveLength(0);
  expect(sceneBoardInput(local,split.nodeIds[1])?.text).not.toContain('片名渐隐');
  delete updated.assetIndex.custom;
  expect(()=>sceneBoardInput(updated,whole.id)).toThrow('失效');
});

it('fills just the missing prefix up to an upload and pairs the next row with that exact image',()=>{
  const {project,board,table}=create('使用 Blender 生成机甲短片');
  for(const n of [2,5]){
    const id='upload_'+n;
    project.assetIndex[id]={id,kind:'image',name:id,uri:'https://example.invalid/'+id+'.png',provenance:{source:'upload',parentAssetIds:[]},createdAt:now};
    board.params=modelFrameParams(board,table.rows[n-1],n,table.shared,id);
  }
  expect(missingFrameChain(project,board.id,[4])).toEqual([3,4]);
  expect(missingFrameChain(project,board.id,[5])).toEqual([]);
  const scene=sceneBoardInput(project,project.graph.nodes.find(n=>n.capabilityId==='model.generate')!.id)!;
  expect(scene.missing).toEqual([1,3,4,6]);
  expect(missingFrameChain(project,board.id,scene.missing)).toEqual([1,3,4,6]);
  const node=(sequence:number)=>project.graph.nodes.find(n=>readTimedShot(n)?.sequence===sequence)!;
  expect(resolveCanvasAgentInputs(project,node(3).id).reference).toEqual([expect.objectContaining({id:'upload_2'})]);
  expect(()=>resolveCanvasAgentInputs(project,node(4).id)).toThrow('第 3 镜');
  expect(resolveCanvasAgentInputs(project,node(6).id).reference).toEqual([expect.objectContaining({id:'upload_5'})]);
  expect(()=>planInvalid()).toThrow();
  function planInvalid(){return storyboardOperations(project,board.id,{image:{connectionId:'i',modelId:'m',operationId:'image.generate'},imagesOnly:[3,3]},id);}
});

it('orders child shots by number and updates only the edited frame prompt and row',()=>{
  const {project,board}=create('使用 Three.js 制作');
  const branches=shotBranches(project,board)!;
  const first=branches.get(1)!,second=branches.get(2)!;
  for(const {image} of [first,second])image.status='succeeded';
  project.graph.edges.reverse();
  const updated=apply(project,[{type:'setNodeParams',nodeId:second.text.id,params:{...second.text.params,prompt:'夜空中的蓝光'}}]);
  const next=updated.graph.nodes.find(n=>n.id===board.id)!;
  const table=parseShotTable(storyboardSource(updated,next).text)!;
  expect(table.rows[1].description).toBe('夜空中的蓝光');
  expect(table.rows[0].description).toContain('反应堆');
  expect(shotBranches(updated,next)!.get(2)!.image.status).toBe('stale');
  expect(shotBranches(updated,next)!.get(2)!.image.params.prompt).toContain('夜空中的蓝光');
  expect(shotBranches(updated,next)!.get(1)!.image).toEqual(first.image);
  expect(resolveCanvasAgentInputs(updated,next.id).shots.map(s=>(s as {sequence:number}).sequence)).toEqual([1,2,3,4,5,6]);
});
it('rejects broken or crossed branches and repairs a disconnected input without duplicating nodes',async()=>{
  const {project,board,table}=create('使用 Blender 制作');
  const {shotHierarchyOperations}=await import('../videoStudio/browser');
  const branches=shotBranches(project,board)!;
  const edge=project.graph.edges.find(e=>e.targetNodeId===branches.get(2)!.child.id&&e.targetPortId==='image')!;
  edge.sourceNodeId=branches.get(1)!.image.id;
  expect(()=>storyboardSource(project,board)).toThrow('错接');
  project.graph.edges=project.graph.edges.filter(e=>e.id!==edge.id);
  expect(()=>storyboardSource(project,board)).toThrow('第 2 镜');
  const ops=shotHierarchyOperations(project,board,table,id);
  expect(ops).toHaveLength(1);
  const restored=apply(project,ops);
  expect(shotBranches(restored,board)?.size).toBe(6);
  expect(shotHierarchyOperations(restored,board,table,id)).toEqual([]);
});
it('sends one aggregate to a single video node and splits it with the selected model',async()=>{
  const {project,board}=create('制作短片');
  const {storyboardVideo}=await import('../videoStudio/browser');
  const result=storyboardVideo(project,board.id,{binding:{connectionId:'v',modelId:'seedance-2-0',operationId:'video.generate'},manifestId:'volcengine-seedance'},id);
  const next=apply(project,result.operations);
  const clips=next.graph.nodes.filter(n=>n.capabilityId==='video.generate');
  expect(clips).toHaveLength(6);
  expect(clips[0].id).toBe(result.nodeId);
  expect(clips.every(n=>next.graph.edges.some(e=>e.sourceNodeId===board.id&&e.targetNodeId===n.id&&e.targetPortId==='prompt'))).toBe(true);
  expect(planCanvasWorkflow(next,board.id).blockers).toEqual([]);
  expect(JSON.stringify(resolveCanvasAgentInputs(next,clips[0].id))).not.toContain('英雄镜头');
});

it('uses the selected script node and connects every pair without duplicating its source',()=>{
  const p=createEmptyVideoProject({id:'source',title:'Test',prompt:'test',initialRevisionId:'r',createdAt:now});
  p.graph.nodes.push({id:'screenplay',capabilityId:'script.write',title:'剧本',capabilityVersion:'1',params:{prompt:text},
    inputs:{},position:{x:50,y:100},status:'draft',approval:'required',outputAssetIds:[]});
  const result=promptStoryboard(p,text,id,undefined,'screenplay')!;
  if(result.duplicate)throw Error('unexpected duplicate');
  const next=apply(p,result.proposal.operations);
  expect(next.graph.nodes.filter(n=>n.capabilityId==='script.write')).toHaveLength(1);
  expect(next.graph.edges.filter(e=>e.sourceNodeId==='screenplay')).toHaveLength(12);
  const board=next.graph.nodes.find(n=>n.id===result.boardId)!;
  expect(shotBranches(next,board)?.size).toBe(6);
  expect(next.graph.nodes.every(n=>!n.providerBinding && !n.jobId)).toBe(true);
});

it('uses a Markdown table inside a script, honors the current direction, and rejects multiple tables',()=>{
  const p=createEmptyVideoProject({id:'test',title:'Test',prompt:'video',initialRevisionId:'r',createdAt:now});
  const table='| 时间 | 画面 | 运镜 |\n|---|---|---|\n|0-2s|灯塔|上摇|\n|2-5s|海浪|后拉|';
  const source='# 《灯塔》\n共同设定：夜色\n\n'+table+'\n\n## 配乐\n安静';
  p.graph.nodes.push({id:'script',capabilityId:'script.write',capabilityVersion:'1',inputs:{},params:{prompt:source},title:'灯塔',status:'draft',approval:'required',position:{x:0,y:0},outputAssetIds:[]});
  const result=promptStoryboard(p,source,id,undefined,'script',{direction:'使用 LibTV 一镜到底'})!;
  if(result.duplicate)throw Error('unexpected duplicate');
  expect(result.table.shared).toBe('夜色');
  expect(result.table.rows.map(row=>row.motion)).toEqual(['上摇','后拉']);
  const next=apply(p,result.proposal.operations);
  expect(next.graph.nodes.filter(n=>n.capabilityId==='video.generate')).toHaveLength(1);
  expect(next.graph.nodes.find(n=>n.capabilityId==='video.generate')?.params.duration).toBe(5);
  expect(()=>promptStoryboard(p,source+'\n'+table,id,undefined,'script')).toThrow('多张分镜表');
});
it('keeps motion out of the first frame for both inline and titled script imports',()=>{
  const t=parseTimedPrompt('#### 1. 雨夜（0-2 秒）\n阿梨站在门前，摄影机向右平移。\n动作与对白：她抬手敲门\n#### 2. 室内（2-4 秒）\n镜头描述：老周在窗边 运镜：固定机位')!;
  expect(t.rows[0]).toMatchObject({motion:'摄影机向右平移',action:'她抬手敲门'});
  expect(t.rows[0].description).not.toContain('平移');
  expect(t.rows[1]).toMatchObject({description:'老周在窗边',motion:'固定机位'});
  expect(parseShotTable(formatShotTable(t))).toEqual(t);
  const inline=parseTimedPrompt('0-2秒 阿梨抬头 运镜：缓慢拉远\n2-4秒 天空')!;
  expect(inline.rows[0]).toMatchObject({description:'阿梨抬头',motion:'缓慢拉远'});
});
