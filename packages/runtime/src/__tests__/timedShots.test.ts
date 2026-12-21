import { describe, expect, it, vi } from 'vitest';
import { createDeepSeekTextManifest, applyCanvasJobResult, applyProjectPatch, directVideoShots, createEmptyVideoProject, createMiniMaxImageProviderManifest, createSeedanceProviderManifest,
  createVideoStudioCapabilityRegistry, formatShotTable, planTimedShots, planCanvasWorkflow, readTimedShot, resolveCanvasAgentInputs, splitShotSeconds,
  storyboardOperations, videoDurations, PROVIDER_CONNECTION_SCHEMA_VERSION, type ProjectOperation, type StoryboardRoutes, type StudioNode, type VideoProject } from '../videoStudio/browser';
import { createVideoStudioJobRunner, type ProviderExecutionContext } from '../videoStudio/jobs';

const now = '2026-12-08T00:00:00.000Z';
const caps = createVideoStudioCapabilityRegistry().asValidationMap();
const table = {shared:'雪夜红车',rows:[
  {description:'前轮特写',motion:'缓慢推近',source:'原文秘密',duration:3.5},
  {description:'远处的月球',motion:'快速拉远',source:'第二段',duration:16}
]};
const routes: StoryboardRoutes = {image:{connectionId:'pic',modelId:'image-01',operationId:'image.generate'},
  video:{connectionId:'movie',modelId:'seedance-2-0',operationId:'video.generate'}, adapter:'seedance-video',chainFromTail:false};
function context(role: 'image'|'video'): ProviderExecutionContext {
  const manifest = role === 'image' ? createMiniMaxImageProviderManifest() : createSeedanceProviderManifest();
  const {connectionId,modelId,operationId} = routes[role];
  return {manifest,connection:{schemaVersion:PROVIDER_CONNECTION_SCHEMA_VERSION, id:connectionId,name:'Test',baseUrl:'https://relay.example/v1',manifestId:manifest.id,
    approvedOrigins:['https://relay.example'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},discoveryMode:'manual'},
    model:{connectionId,remoteId:modelId,displayName:modelId,rawMetadata:{},discoveredAt:now,capabilities:[{id:`${role}.generate`,source:'manifest',operationId,verified:true}]}};
}
function base() {
  const p = createEmptyVideoProject({id:'test',title:'分镜',prompt:'完整长文不应发送'.repeat(600),createdAt:now,initialRevisionId:'r0'});
  const node: StudioNode = {id:'board',capabilityId:'storyboard.plan',capabilityVersion:'1',title:'分镜',status:'draft',approval:'required',
    inputs:{},params:{prompt:formatShotTable(table)},position:{x:0,y:0},outputAssetIds:[]};
  p.graph.nodes.push(node);
  return p;
}
let serial = 0;
const id = (prefix:string) => `${prefix}_${++serial}`;
const ops = (p:VideoProject) => storyboardOperations(p,'board',routes,id).operations;
const patch = (p:VideoProject,operations=ops(p)) => applyProjectPatch(p,{baseRevision:p.headRevision,operations},caps,{revisionId:id('rev'),now}).project;
const edit = (prompt:string):ProjectOperation[] => [{type:'setNodeParams',nodeId:'board',params:{prompt}}];

describe('timed shot graph', () => {
  it('fits adapter steps without short or negative tails', () => {
    for (const [adapter,model] of [['seedance-video','seedance-2.5'],['seedance-video','endpoint'],['jimeng-video',''],['minimax-hailuo',''],['minimax-h3','h3-max'],['wan27-i2v','']] as const) {
      const allowed = videoDurations(adapter,model);
      for (const seconds of [0.1,1.123,3.5,5,6.001,10,10.1,12.01,15.001,16,29.999,30,31,120]) {
        const parts = splitShotSeconds(seconds, allowed);
        expect(parts).toHaveLength(Math.ceil(seconds/allowed.at(-1)!));
        expect(parts.every(s => allowed.includes(s.request) && s.duration > 0 && s.duration <= s.request)).toBe(true);
        expect(parts.reduce((sum,s) => sum+Math.round(s.duration*1000),0)).toBe(Math.round(seconds*1000));
      }
    }
    expect(splitShotSeconds(16, videoDurations('seedance-video','2'))).toEqual([{duration:14,request:14},{duration:2,request:2}]);
    expect(splitShotSeconds(3.5,[5,10])).toEqual([{duration:3.5,request:5}]);
    expect(() => splitShotSeconds(4,[])).toThrow(/时长/);
  });
  it('builds only the requested still, then reuses its node when adding the remaining images and videos', () => {
    const p=base();
    const images = (project:VideoProject, imagesOnly:'all'|number) => storyboardOperations(project,'board',{image:routes.image,imagesOnly},id).operations;
    const second = patch(p,images(p,2));
    expect(second.graph.nodes.map(n=>n.capabilityId)).toEqual(['storyboard.plan','image.generate']);
    const still = second.graph.nodes[1];
    expect(still).toMatchObject({providerBinding:routes.image,params:{prompt:'远处的月球',timedShot:{sequence:2,start:3.5}},status:'draft',approval:'required'});
    expect(planCanvasWorkflow(second,'board',2).blockers.join()).toContain('第 1 镜首帧尚未就绪');
    expect(planCanvasWorkflow(second,'board','all').blockers.join()).toContain('首帧不完整');
    expect(images(second,2)).toEqual([]);
    const all = patch(second,images(second,'all'));
    expect(all.graph.nodes).toHaveLength(3);
    const withVideo=patch(all);
    expect(images(withVideo,'all')).toEqual([]);
    expect(withVideo.graph.edges.filter(e=>e.sourceNodeId===still.id&&e.targetPortId==='image')).toHaveLength(4);
    expect(withVideo.graph.nodes.filter(n=>n.capabilityId==='image.generate')).toHaveLength(2);
    // Creating shot 2 first must not put its 3.5–19.5s clips before the opening clip in the approval list.
    const order = planCanvasWorkflow(withVideo,'board').executeNodeIds.map(key=>readTimedShot(withVideo.graph.nodes.find(n=>n.id===key)!)!);
    expect(order.filter(s=>s.role==='video').map(s=>s.start)).toEqual([0,3.5,8.5,13.5,17.5]);
    expect(order.filter(s=>s.role==='image').map(s=>s.sequence)).toEqual([1,2]);
    const draft=base(); draft.graph.nodes[0].params.prompt='山峰\n';
    expect(planCanvasWorkflow(patch(draft,images(draft,1)),'board',1).blockers).toEqual([]);
    expect(()=>images(draft,'all')).toThrow(/画面描述/);
    expect(()=>images(draft,2)).toThrow(/画面描述/);
  });
  it('creates only unapproved drafts and reuses the same graph without duplicated branches', () => {
    const original = base(), p = patch(original);
    expect(original.graph.nodes).toHaveLength(1);
    expect(p.graph.nodes).toHaveLength(8);
    expect(p.graph.nodes.every(n => n.approval === 'required' && n.status === 'draft')).toBe(true);
    expect(planCanvasWorkflow(p)).toMatchObject({blockers:[],reusedNodeIds:['board']});
    expect(planCanvasWorkflow(p).executeNodeIds).toHaveLength(7);
    expect(ops(p)).toEqual([]);
    expect(() => resolveCanvasAgentInputs(p,p.graph.nodes[2].id)).toThrow(/尚未就绪/);
    expect(p.graph.nodes.slice(1).map(n => readTimedShot(n)?.start)).toEqual([0,0,3.5,3.5,8.5,13.5,17.5]);
  });
  it('runs real adapter serialization with mock HTTP: no brief, table, other row, source or node manual in either request', async () => {
    const p = patch(base()), [,image,video] = p.graph.nodes;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({base_resp:{status_code:0},data:{image_urls:['https://cdn.example/frame.png']}}))
      .mockResolvedValueOnce(Response.json({id:'remote-task'}));
    const runner = createVideoStudioJobRunner({saveJob:vi.fn(),resolveSecret:async ()=>'fixture',fetchImpl,now:()=>now});
    await expect(runner.submit(p,image,context('image'))).rejects.toThrow(/approval/);
    expect(fetchImpl).not.toHaveBeenCalled();
    const result = await runner.submit(p,{...image,approval:'approved'},context('image'));
    expect(result.status,result.error?.message).toBe('succeeded');
    const next = applyCanvasJobResult(p,image.id,result);
    const job = await runner.submit(next,{...video,approval:'approved'},context('video'));
    expect(job.remoteTaskId).toBe('remote-task');
    const bodies = fetchImpl.mock.calls.map(call => JSON.parse(String(call[1]!.body)));
    expect(bodies[0].prompt).toBe('前轮特写');
    expect(bodies[1]).toMatchObject({duration:4,content:[{text:'缓慢推近'},{role:'first_frame',image_url:{url:'https://cdn.example/frame.png'}}]});
    expect(JSON.stringify(bodies)).not.toMatch(/雪夜红车|完整长文|远处的月球|快速拉远|原文秘密|节点说明书|timedShot|镜号/);
    next.graph.nodes[1].outputAssetIds.push(next.graph.nodes[1].outputAssetIds[0]);
    await expect(runner.submit(next,{...video,approval:'approved'},context('video'))).rejects.toThrow(/唯一/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('uses only the current generated table, propagates shared cards and blocks old or malformed replies', () => {
    const p = base(), board = p.graph.nodes[0];
    p.graph.nodes.push({...board,id:'brief',capabilityId:'brief.input',params:{prompt:'全文'}},{...board,id:'card',capabilityId:'character.design',params:{prompt:'角色卡'}});
    p.graph.edges.push({id:'a',sourceNodeId:'brief',sourcePortId:'brief',targetNodeId:board.id,targetPortId:'brief'},
      {id:'b',sourceNodeId:'card',sourcePortId:'card',targetNodeId:board.id,targetPortId:'characterCards'});
    board.status='succeeded'; board.params.prompt='模型输入要求'; board.providerBinding={connectionId:'text'}; board.outputAssetIds=['table'];
    p.assetIndex.table={id:'table',name:'表格',kind:'text',text:formatShotTable(table),uri:'asset://table',createdAt:now,provenance:{source:'generated',parentAssetIds:[]}};
    const next=patch(p), image=next.graph.nodes[3];
    expect(resolveCanvasAgentInputs(next,image.id)).toEqual({prompt:[{kind:'text',text:'前轮特写'}],characterCards:[{kind:'text',text:'角色卡'}]});
    const unbound = patch(next,[{type:'bindProvider',nodeId:'board'},...edit('手工新镜头\n第二个镜头')]);
    expect(unbound.graph.nodes[0]).toMatchObject({status:'draft',outputAssetIds:[]});
    expect(unbound.assetIndex.table.text).toBe(formatShotTable(table));
    expect(ops(unbound).length).toBeGreaterThan(0);
    next.graph.edges = next.graph.edges.filter(e => e.id !== 'b');
    expect(() => ops(next)).toThrow(/角色卡/);
    expect(() => resolveCanvasAgentInputs(next,image.id)).toThrow(/场景卡/);
    next.graph.nodes[0].status='stale';
    expect(() => resolveCanvasAgentInputs(next,image.id)).toThrow(/尚未就绪/);
    p.assetIndex.table.text='失败回复';
    expect(() => ops(p)).toThrow(/六列/);
  });
  it('routes framing into visuals and excludes analysis from both requests and invalidation', () => {
    const draft = base();
    const rows = [{...table.rows[0],framing:'特写',analysis:'强调车速'}];
    draft.graph.nodes[0].params.prompt = formatShotTable({...table,rows});
    const p = patch(draft);
    expect(p.graph.nodes.slice(1).map(n=>n.params.prompt)).toEqual(['特写\n前轮特写','缓慢推近']);
    for (const node of p.graph.nodes.slice(1)) node.status = 'succeeded';
    rows[0].analysis = '修改分析';
    const noteOnly = patch(p,edit(formatShotTable({...table,rows})));
    expect(noteOnly.graph.nodes.slice(1).map(n=>n.status)).toEqual(['succeeded','succeeded']);
    expect(ops(noteOnly)).toEqual([]);
    rows[0].framing = '全景';
    expect(patch(noteOnly,edit(formatShotTable({...table,rows}))).graph.nodes.slice(1).map(n=>n.status)).toEqual(['stale','stale']);
  });
  it('changing one motion invalidates its video alone; local overrides and unknown jobs cannot be overwritten', () => {
    const p=patch(base());
    for(const n of p.graph.nodes.slice(1)) n.status='succeeded';
    const changed=structuredClone(table); changed.rows[0].motion='停住';
    const dirty=patch(p,edit(formatShotTable(changed)));
    expect(dirty.graph.nodes.slice(1).map(n=>n.status)).toEqual(['succeeded','stale','succeeded','succeeded','succeeded','succeeded','succeeded']);
    expect(planCanvasWorkflow(dirty).blockers.join()).toContain('同步节点');
    const synced=patch(dirty);
    expect(synced.graph.nodes[2].params.prompt).toBe('停住');
    expect(ops(synced)).toEqual([]);
    dirty.graph.nodes[2].params.prompt='独立修改';
    expect(() => ops(dirty)).toThrow(/独立修改/);
    dirty.graph.nodes[2].status='paused';
    expect(() => ops(dirty)).toThrow(/原任务/);
  });
  it('keeps completed rows when drafting another shot and repairs a missing first frame without replacing video nodes', () => {
    const p = patch(base());
    for (const n of p.graph.nodes.slice(1)) n.status = 'succeeded';
    const plus = structuredClone(table); plus.rows.push({description:'',duration:5,motion:'',source:''});
    const draft = patch(p,edit(formatShotTable(plus)));
    expect(() => ops(draft)).toThrow(/画面描述/);
    plus.rows[2].description='片尾';
    const added = patch(patch(draft,edit(formatShotTable(plus))));
    expect(added.graph.nodes.slice(1,6).every(n=>n.status==='succeeded')).toBe(true);
    const [,frame,video] = p.graph.nodes;
    const missing = patch(p,[{type:'removeNode',nodeId:frame.id}]);
    const repaired = patch(missing);
    expect(repaired.graph.edges.find(e => e.targetNodeId===video.id)?.sourceNodeId).toBe(repaired.graph.nodes.at(-1)?.id);
    expect(repaired.graph.nodes.find(n=>n.id===video.id)?.status).toBe('stale');
    expect(ops(repaired)).toEqual([]);
  });
  it('submits separate first/last time windows to the video adapter without the neighbouring shots or source',async () => {
    const p=base(), options=videoDurations('seedance-video','seedance-2-0');
    const video:StudioNode={...p.graph.nodes[0],id:'movie',capabilityId:'video.generate',providerBinding:routes.video,params:{prompt:'冷色',resolution:'720p'}};
    p.graph.nodes.push(video);
    p.graph.edges.push({id:'story',sourceNodeId:'board',sourcePortId:'storyboard',targetNodeId:video.id,targetPortId:'prompt'});
    const split = directVideoShots(p,video,options,id)!;
    const next=patch(p,split.operations);
    const plan=planCanvasWorkflow(next,'board');
    expect(plan.blockers).toEqual([]);
    expect(plan.executeNodeIds).toHaveLength(5);
    expect(directVideoShots(next,next.graph.nodes[1],options,id)?.operations).toEqual([]);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({id:'remote-task'}));
    const runner = createVideoStudioJobRunner({saveJob:vi.fn(),resolveSecret:async ()=>'fixture',fetchImpl,now:()=>now});
    for(const key of plan.executeNodeIds) {
      await runner.submit(next,{...next.graph.nodes.find(n=>n.id===key)!,approval:'approved'},context('video'));
    }
    const bodies = fetchImpl.mock.calls.map(call=>JSON.parse(String(call[1]!.body)));
    expect(bodies.map(b=>b.duration)).toEqual([4,5,5,4,2]);
    expect(bodies.every(b=>b.resolution==='720p')).toBe(true);
    expect(bodies[0].content[0].text).toContain('前轮特写');
    expect(bodies[0].content[0].text).not.toContain('远处的月球');
    expect(bodies[1].content[0].text).toContain('0–5 秒');
    expect(bodies.at(-1).content[0].text).toContain('14–16 秒');
    expect(JSON.stringify(bodies.slice(1))).not.toMatch(/前轮特写|原文秘密|第二段|完整长文|分镜表|镜号/);
  });
  it('splits a pasted six-column table, applying only the matching framing, camera and visual to each video', () => {
    const p=base(), video=p.graph.nodes[0];
    const prompt=`| 编号 | 时长 | 景别 | 运镜 | 画面 | 镜头分析 |
| --- | --- | --- | --- | --- | --- |
| 01 | 3.5秒 | 全景 | 固定 | 雪山 | 建立空间 |
| 02 | 6秒 | 特写 | 推近 | 车轮 | 强调速度 |`;
    Object.assign(video,{capabilityId:'video.generate',params:{prompt},providerBinding:routes.video});
    const split=directVideoShots(p,video,[2,3,4,5],id)!;
    const next=patch(p,split.operations);
    const clips=next.graph.nodes.filter(n=>n.capabilityId==='video.generate');
    expect(clips.map(n=>n.params.duration)).toEqual([4,4,2]);
    expect(clips.map(n=>readTimedShot(n)!.start)).toEqual([0,3.5,7.5]);
    expect(clips[0].params.prompt).toBe('全景\n雪山\n固定');
    expect(clips[1].params.prompt).toContain('特写\n车轮\n推近');
    expect(JSON.stringify(clips)).not.toMatch(/建立空间|强调速度|镜头分析/);
    expect(planCanvasWorkflow(next,split.boardId).blockers).toEqual([]);
  });
  it('creates a table locally for a long standalone prompt and skips unrelated short requests', () => {
    const p=base(), video=p.graph.nodes[0], options=videoDurations('seedance-video','seedance-2-0');
    Object.assign(video,{capabilityId:'video.generate',params:{prompt:'沿湖推进',duration:4},providerBinding:routes.video});
    expect(directVideoShots(p,video,options,id)).toBeUndefined();
    video.params.duration=12;
    const split=directVideoShots(p,video,options,id)!;
    expect(p.graph.nodes).toHaveLength(1);
    const staged=patch(p,split.operations);
    expect(planCanvasWorkflow(staged,split.boardId)).toMatchObject({reusedNodeIds:[split.boardId],blockers:[]});
    expect(staged.graph.nodes.filter(n=>n.capabilityId==='video.generate').map(n=>n.params.duration)).toEqual([5,5,2]);
    expect(staged.graph.nodes[0].id).toBe(video.id);
    expect(staged.graph.nodes.find(n=>n.id===split.boardId)?.params.prompt).toContain('沿湖推进');
    video.status='paused';
    expect(()=>directVideoShots(p,video,options,id)).toThrow(/原任务/);
  });
  it('uses the ready connected text, preserves the dependency and refuses to send an obsolete snapshot', () => {
    const p = base(), source=p.graph.nodes[0];
    source.capabilityId='brief.input'; source.params.prompt='横穿山谷';
    const video:StudioNode={...source,id:'v',capabilityId:'video.generate',providerBinding:routes.video,params:{duration:15,prompt:'清晨'}};
    p.graph.nodes.push(video);
    p.graph.edges.push({id:'src',sourceNodeId:source.id,sourcePortId:'brief',targetNodeId:video.id,targetPortId:'prompt'});
    const options=videoDurations('seedance-video',routes.video.modelId);
    const split=directVideoShots(p,video,options,id)!;
    const staged=patch(p,split.operations);
    expect(planCanvasWorkflow(staged,split.boardId).executeNodeIds).toHaveLength(3);
    expect(staged.graph.nodes.filter(n=>n.capabilityId==='video.generate').map(n=>n.params.duration)).toEqual([5,5,5]);
    expect(staged.graph.nodes[1].params.prompt).toContain('清晨\n横穿山谷');
    staged.graph.nodes[0].params.prompt='更改文本';
    expect(()=>resolveCanvasAgentInputs(staged,'v')).toThrow(/上游文本已变化/);
    source.status='stale';
    expect(()=>directVideoShots(p,video,options,id)).toThrow(/已就绪/);
  });
  it('invalidates only the edited direct shot, and blocks automatic reassignment of differing routes', () => {
    const p=base(), board=p.graph.nodes[0]; board.params.prompt='一\n二\n三';
    const video:StudioNode={...board,id:'v',capabilityId:'video.generate',providerBinding:routes.video,params:{}};
    p.graph.nodes.push(video);
    p.graph.edges.push({id:'story',sourceNodeId:'board',sourcePortId:'storyboard',targetNodeId:video.id,targetPortId:'prompt'});
    const split=(p:VideoProject)=>directVideoShots(p,p.graph.nodes[1],[2,3,4,5],id)!;
    const staged=patch(p,split(p).operations);
    for(const n of staged.graph.nodes.slice(1)) {
      n.status='succeeded'; n.outputAssetIds=[n.id]; staged.assetIndex[n.id]={id:n.id,kind:'video',uri:`https://cdn.example/${n.id}`,name:n.id,createdAt:now,provenance:{source:'generated',parentAssetIds:[]}};
    }
    const edited=patch(staged,edit('一\n修改\n三'));
    const resynced=patch(edited,split(edited).operations);
    expect(planCanvasWorkflow(resynced,'board').executeNodeIds).toEqual([resynced.graph.nodes[2].id]);
    staged.graph.nodes[2].providerBinding={...routes.video,connectionId:'other'};
    expect(()=>split(patch(staged,edit('零\n一\n二\n三')))).toThrow(/不同模型/);
  });
  it('handles one hundred shots with a single patch and a reusable workflow', () => {
    const p=base(); p.graph.nodes[0].params.prompt=formatShotTable({...table,rows:Array(100).fill(table.rows[0])});
    const next=patch(p);
    expect(next.graph.nodes.length).toBe(201);
    expect(planCanvasWorkflow(next).executeNodeIds.length).toBe(200);
    expect(ops(next)).toHaveLength(0);
  });
});

it('uses the connected table only for a blank local board and never forwards the whole text to a timed still',()=>{
  const p=base(),board=p.graph.nodes[0];
  const text={...board, id:'text',capabilityId:'brief.input',params:{prompt:formatShotTable(table)}};
  board.params={};
  p.graph.nodes.push(text);
  p.graph.edges.push({id:'text-edge',sourceNodeId:text.id,sourcePortId:'brief',targetNodeId:board.id,targetPortId:'brief'});
  const staged=patch(p);
  const still=staged.graph.nodes.find(n=>n.capabilityId==='image.generate')!;
  expect(still.position.x+400).toBeLessThan(board.position.x);
  expect(staged.graph.edges).toContainEqual(expect.objectContaining({sourceNodeId:still.id,sourcePortId:'image',targetNodeId:board.id,targetPortId:'reference'}));
  const inputs=JSON.stringify(resolveCanvasAgentInputs(staged,still.id));
  expect(inputs).toContain('前轮特写');
  expect(inputs).not.toContain('远处的月球');
  const upstream=staged.graph.nodes.find(n=>n.id==='text')!;
  upstream.params.prompt=formatShotTable({...table,shared:'新设定'});
  expect(resolveCanvasAgentInputs(staged,still.id).prompt).toEqual([{kind:'text',text:'前轮特写'}]);
  upstream.params.prompt=formatShotTable({...table,rows:[{...table.rows[0],description:'换成别的场景'}]});
  expect(()=>resolveCanvasAgentInputs(staged,still.id)).toThrow(/不一致/);
  text.params.prompt='普通剧本，不是表格';
  expect(()=>ops(p)).toThrow();
  board.params.prompt=formatShotTable(table);
  expect(ops(p).length).toBeGreaterThan(0);
});

it('sends upstream text and image nodes to the storyboard model as separate multimodal parts', async()=>{
  const p=base(),board=p.graph.nodes[0];
  const manifest=createDeepSeekTextManifest();
  board.providerBinding={connectionId:'test-chat',modelId:'test-model',operationId:'chat.completions'};
  board.params={prompt:'生成两镜'};board.approval='approved';
  p.graph.nodes.push({...board,id:'text',capabilityId:'brief.input',providerBinding:undefined,params:{prompt:'驶向山脊'}},
    {...board,id:'still',capabilityId:'image.generate',providerBinding:undefined,status:'succeeded',outputAssetIds:['photo']});
  p.assetIndex.photo={id:'photo',kind:'image',name:'雪地车',uri:'https://cdn.example/ice.png',createdAt:now,provenance:{source:'generated',parentAssetIds:[]}};
  const connected=patch(p,[{type:'connectPorts',edge:{id:'t',sourceNodeId:'text',sourcePortId:'brief',targetNodeId:'board',targetPortId:'brief'}},
    {type:'connectPorts',edge:{id:'i',sourceNodeId:'still',sourcePortId:'image',targetNodeId:'board',targetPortId:'reference'}}]);
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValue(Response.json({choices:[{finish_reason:'stop',message:{content:formatShotTable(table)}}]}));
  const runner=createVideoStudioJobRunner({saveJob:vi.fn(),resolveSecret:async()=>'test',fetchImpl,now:()=>now});
  await runner.submit(connected,connected.graph.nodes[0],{manifest,
    connection:{...context('image').connection,id:'test-chat',manifestId:manifest.id},
    model:{connectionId:'test-chat',remoteId:'test-model',displayName:'Test',rawMetadata:{},discoveredAt:now,
      capabilities:[{id:'chat.completions',operationId:'chat.completions',verified:true,source:'manifest'}]}});
  const payload=JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
  expect(payload.messages[1].content).toEqual([{type:'text',text:expect.stringContaining('驶向山脊')},{type:'image_url',image_url:{url:p.assetIndex.photo.uri}}]);
});

it('reserves camera directions and dialogue for the video stage',()=>{
  const script={shared:'',rows:[{duration:5,framing:'中景',description:'阿梨站在窗边',motion:'向右平移',action:'她转身说：“走吧。”',source:''}]};
  const [still,clip]=planTimedShots('board',script,[5]);
  expect(still.prompt).toBe('中景\n阿梨站在窗边');
  expect(clip.prompt).toBe('动作与对白：她转身说：“走吧。”\n运镜：向右平移');
  const [direct]=planTimedShots('board',script,[5],true);
  expect(direct.prompt).toBe(still.prompt+'\n'+clip.prompt);
  script.rows[0].motion='镜头后拉';
  const [same,changed]=planTimedShots('board',script,[5]);
  expect(same).toEqual(still);
  expect(changed.shot.basis).not.toBe(clip.shot.basis);
});
