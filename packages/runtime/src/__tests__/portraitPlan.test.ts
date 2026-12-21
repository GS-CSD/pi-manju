import {it,expect} from 'vitest';
import {portraitPrompt,portraitInstruction,storyboardInput,portraitDraft,portraitBatch,readyPortraits,parseCastAnalysis,parseStoryboardAnalysis,promptStoryboard,planCanvasWorkflow,
  applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,resolveCanvasAgentInputs,shotBranches,
  type ProjectOperation,type VideoProject} from '../videoStudio/browser';

const source='阿梨在窗前。小周在门外。';
let serial=0;
const id=(key:string)=>key+'_'+ ++serial;
const now='2026-12-15T00:00:00Z';
function apply(p:VideoProject,operations:ProjectOperation[]){
  return applyProjectPatch(p,{baseRevision:p.headRevision,operations},createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:id('r'),now}).project;
}
function setup(){
  const base=createEmptyVideoProject({id:'p',title:'Test',prompt:'test',initialRevisionId:'r',createdAt:now});
  const {cast}=parseCastAnalysis(JSON.stringify({analysis:'双人',characters:['阿梨','小周'].map((name,i)=>({name,description:'演员',visual:i?'蓝色':'红色',source:name}))}),source);
  const draft=portraitDraft(base,source,undefined,'分镜',cast,id);
  const project=apply(base,draft.operations);
  const group=String(project.graph.nodes.find(n=>n.params.castScriptId)!.params.castBoardId);
  const {entries,script}=portraitBatch(project,group);
  for(const {picture} of entries)picture.providerBinding={connectionId:'relay',modelId:'image',operationId:'image.generate'};
  function complete(i:number){
    const {picture}=entries[i];
    picture.status='succeeded';picture.outputAssetIds=['still'+i];
    project.assetIndex['still'+i]={id:'still'+i,kind:'image',name:'portrait',uri:'https://cdn.example/'+i+'.png',createdAt:now,provenance:{source:'generated',nodeId:picture.id,parentAssetIds:[]}};
  }
  return {project,group,entries,script,complete};
}
it('isolates the portrait batch, preserves successful images, blocks unknown outcomes and rejects foreign images',()=>{
  const {project,group,entries,complete}=setup();
  project.graph.nodes.push({...entries[0].picture,id:'other',params:{prompt:'other'}});
  const plan=()=>planCanvasWorkflow(project,undefined,undefined,undefined,group);
  expect(plan().blockers).toEqual([]);
  expect(plan().executeNodeIds.sort()).toEqual(entries.map(e=>e.picture.id).sort());
  expect(project.graph.nodes.some(n=>n.capabilityId.startsWith('storyboard.'))).toBe(false);
  complete(0);
  expect(plan().executeNodeIds).toEqual([entries[1].picture.id]);
  expect(()=>readyPortraits(project,group)).toThrow('小周');
  entries[1].picture.status='paused';
  expect(plan().blockers.join('')).toContain('结果未知');
  complete(1);
  project.assetIndex.still1.provenance.nodeId=entries[0].picture.id;
  expect(()=>readyPortraits(project,group)).toThrow('来源不匹配');
});
it('plans after all portraits, reuses the same cards and sends only the pictured actor as the first reference',()=>{
  const {project,group,entries,script,complete}=setup();
  complete(0);complete(1);
  const batch=readyPortraits(project,group);
  const analyzed=parseStoryboardAnalysis(JSON.stringify({analysis:'建立人物',shared:'早上',shots:[
    {characters:['小周'],description:'蓝衣',duration:2,framing:'近景',motion:'推',analysis:'人物',source:'小周'}]}),source,batch.entries.map(e=>e.actor));
  const output=promptStoryboard(project,source,id,undefined,script.id,{portraitGroup:group,analyzed})!;
  if(output.duplicate)throw Error('unexpected');
  const next=apply(project,output.proposal.operations);
  expect(next.graph.nodes.filter(n=>n.capabilityId==='character.design')).toHaveLength(2);
  const first=shotBranches(next,next.graph.nodes.find(n=>n.id===group)!)!.get(1)!;
  const input=resolveCanvasAgentInputs(next,first.image.id);
  expect(input.reference).toEqual([expect.objectContaining({id:'still1'})]);
  expect(JSON.stringify(input.prompt)).not.toContain('阿梨');
  expect(next.graph.nodes.find(n=>n.id===entries[1].picture.id)?.status).toBe('succeeded');
  script.params.prompt='另一份剧本';
  expect(()=>readyPortraits(project,group)).toThrow('剧本');
});

it('keeps edited role descriptions out of shot planning metadata, replaces only legacy auto-copied instructions',()=>{
  const {project,entries}=setup();
  const {card,picture}=entries[0];
  picture.params.prompt=portraitInstruction+String(card.params.characterRole);
  const edited=apply(project,[{type:'setNodeParams',nodeId:card.id,params:{...card.params,characterRole:'侦察员',prompt:'阿梨：防水夹克'}}]);
  const changed=edited.graph.nodes.find(n=>n.id===picture.id)!;
  expect(portraitPrompt(edited,changed)).toBe(portraitInstruction+'\n阿梨\n侦察员\n防水夹克');
  expect(changed.params.prompt).toBe(portraitInstruction);
  const {actor}=portraitBatch(edited,String(card.params.castBoardId)).entries[0];
  expect(JSON.parse(storyboardInput(source,'拍摄',[actor])).已确定角色).toEqual([{编号:'ROLE 01',name:'阿梨'}]);
  const custom={...picture,params:{...picture.params,prompt:'纯白底，展示侧面细节'}};
  expect(portraitPrompt(edited,custom)).toContain('纯白底，展示侧面细节');
});

it('accepts the separate wire fields and rejects a description from the wrong stage',()=>{
  const role={name:'阿梨',characterDescription:'侦察员',visual:'防水夹克',source:'阿梨'};
  const {cast}=parseCastAnalysis(JSON.stringify({analysis:'人物',characters:[role]}),source);
  const shot={duration:2,framing:'近景',shotDescription:'阿梨侧身贴近窗户',characters:['阿梨'],motion:'跟拍',analysis:'引出人物',source:'阿梨'};
  const parse=(data:unknown)=>parseStoryboardAnalysis(JSON.stringify({analysis:'动作',shared:'清晨',shots:[data]}),source,cast);
  expect(parse(shot).table.rows[0].description).toBe(shot.shotDescription);
  expect(()=>parse({...shot,characterDescription:'侦察员'})).toThrow();
  expect(()=>parseCastAnalysis(JSON.stringify({analysis:'人物',characters:[{...role,shotDescription:'推窗'}]}),source)).toThrow();
});
