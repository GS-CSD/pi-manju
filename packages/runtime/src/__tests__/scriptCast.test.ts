import {expect,it} from 'vitest';
import {applyProjectPatch,createEmptyVideoProject,createVideoStudioCapabilityRegistry,formatShotTable,
  parseStoryboardAnalysis,promptStoryboard,resolveCanvasAgentInputs,shotBranches,boardCharacters,
  readCharacter,shotHierarchyOperations,assertTimedShotCurrent,type VideoProject,type ProjectOperation} from '../videoStudio/browser';

const now='2026-12-21T00:00:00Z';
let seq=0;
const id=(kind:string)=>kind+'_'+(++seq);
const apply=(p:VideoProject,operations:ProjectOperation[])=>applyProjectPatch(p,{baseRevision:p.headRevision,operations},
  createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:id('r'),now}).project;
const script='阿梨敲门。老周推窗。窗外雨落。两人对视。';
const characters=[{name:'阿梨',description:'送信人',visual:'红围巾',source:'阿梨敲门'},
  {name:'老周',description:'守夜人',visual:'灰色工装',source:'老周推窗'}];
const shots=[['阿梨'],['老周'],[],['老周','阿梨']].map((characters,i)=>({characters,duration:2,framing:'中景',motion:'慢推',
  analysis:'交代空间',description:script.split('。')[i],source:script.split('。')[i]}));
const report={analysis:'门内与门外',shared:'夜色',characters,shots};
function create(){
  const base=createEmptyVideoProject({id:'p',title:'Test',prompt:'video',initialRevisionId:'r',createdAt:now});
  const analyzed=parseStoryboardAnalysis(JSON.stringify(report),script);
  const result=promptStoryboard(base,script,id,undefined,undefined,{analyzed})!;
  if(result.duplicate)throw Error('unexpected duplicate');
  const project=apply(base,result.proposal.operations);
  const board=project.graph.nodes.find(n=>n.id===result.boardId)!;
  return {project,board,table:result.table};
}
it('rejects invented evidence, duplicate names, and unbound cast references',()=>{
  for(const bad of [
    {...report,characters:[characters[0],characters[0]]},
    {...report,characters:[{...characters[0],source:'上一份剧本'},characters[1]]},
    {...report,shots:[{...shots[0],characters:['陌生人']}]}
  ])expect(()=>parseStoryboardAnalysis(JSON.stringify(bad),script)).toThrow('角色');
});
it('keeps the cast links independent of the shot prompts',()=>{
  const {project,board}=create();
  const actors=boardCharacters(project,board.id);
  expect(actors.map(n=>readCharacter(n)?.shots)).toEqual([[1,4],[2,4]]);
  const branches=shotBranches(project,board)!;
  for(const [sequence,{child,image}] of branches){
    for(const n of [child,image]){
      const links=project.graph.edges.filter(e=>e.targetNodeId===n.id&&e.targetPortId==='characterCards');
      expect(links.map(e=>actors.find(c=>c.id===e.sourceNodeId)?.params.characterName).sort()).toEqual([...shots[sequence-1].characters].sort());
    }
    const prompt=assertTimedShotCurrent(project,image)!.prompt;
    expect(prompt).toBe('中景\n'+shots[sequence-1].description);
    expect(prompt).not.toContain('夜色');
  }
  expect(resolveCanvasAgentInputs(project,branches.get(1)!.image.id).prompt).toEqual([{kind:'text',text:'中景\n阿梨敲门'}]);
});
it('moves the role references when two shots swap positions',()=>{
  const {project,board,table}=create();
  const reordered={...table,rows:[table.rows[1],table.rows[0],...table.rows.slice(2)]};
  const params={...board.params,prompt:formatShotTable(reordered)};
  const next=apply(project,[{type:'setNodeParams',nodeId:board.id,params},...shotHierarchyOperations(project,{...board,params},reordered,id)]);
  const first=shotBranches(next,next.graph.nodes.find(n=>n.id===board.id)!)!.get(1)!;
  const prompt=assertTimedShotCurrent(next,first.image)!.prompt;
  expect(prompt).toBe('中景\n老周推窗');
  const inputs=resolveCanvasAgentInputs(next,first.image.id);
  expect(inputs.characterCards).toEqual([{kind:'text',text:'老周：灰色工装'}]);
  expect(prompt).not.toContain('红围巾');
});

it('edits the shot action without rewriting character identity or wardrobe',()=>{
  const {project,board}=create();
  const original=structuredClone(boardCharacters(project,board.id));
  const {text}=shotBranches(project,board)!.get(1)!;
  const next=apply(project,[{type:'setNodeParams',nodeId:text.id,params:{...text.params,prompt:'阿梨举起信封，背光剪影'}}]);
  const target=next.graph.nodes.find(n=>n.id===board.id)!;
  const frame=shotBranches(next,target)!.get(1)!.image;
  expect(assertTimedShotCurrent(next,frame)?.prompt).toBe('中景\n阿梨举起信封，背光剪影');
  expect(boardCharacters(next,board.id)).toEqual(original);
  const changed=apply(next,[{type:'setNodeParams',nodeId:original[0].id,params:{...original[0].params,characterRole:'旅行者'}}]);
  expect(changed.graph.nodes.find(n=>n.id===target.id)?.params.prompt).toEqual(target.params.prompt);
});
