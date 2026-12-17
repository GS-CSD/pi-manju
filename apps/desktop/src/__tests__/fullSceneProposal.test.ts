import { describe, expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { fullSceneReviewPassed, validateFullSceneProposalReply } from '../canvas/scene/fullSceneProposal';
function fixture(){
  const project=createEmptyVideoProject({id:'p',title:'scene',prompt:'goal',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
  project.brief={...project.brief,objective:'original',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
  const plan={version:2,kind:'blender-program',title:'scene',script:'import bpy\nx = 1',durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
  project.graph.nodes.push({id:'n',title:'scene',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{keep:'yes',modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
  const proposal={summary:'repair',baseRevision:'r',operations:[{type:'setBrief',sourceRequest:'request',brief:structuredClone(project.brief)},{type:'setNodeParams',nodeId:'n',params:{modelingPlan:{...plan,script:'import bpy\nx = 2'}}}]};
  const source={nodeId:'n',baseRevision:'r',contextKey:sceneReviewContextKey(project,'n'),request:'request',text:JSON.stringify(proposal)};
  return {project,plan,proposal,source};
}
describe('host-neutral strict full scene proposal validator',()=>{
  it('accepts exactly the source node, preserves omitted params and does not modify the source project',()=>{
    const {project,source}=fixture(),before=JSON.stringify(project);const result=validateFullSceneProposalReply(project,source);
    expect(result.kind).toBe('proposal');if(result.kind==='proposal')expect(result.proposal.operations[1]).toMatchObject({type:'setNodeParams',nodeId:'n',params:{keep:'yes'}});expect(JSON.stringify(project)).toBe(before);
  });
  it.each(['node','brief','otherParams','fps','output','duration','noChange','titleOnly','extraOperation','request','revision'])('rejects %s changes',kind=>{
    const {project,proposal,source,plan}=fixture();
    const json:any=proposal;
    if(kind==='node')json.operations[1].nodeId='other';
    if(kind==='brief')json.operations[0].brief.objective='different';
    if(kind==='otherParams')json.operations[1].params.keep='different';
    if(kind==='fps')json.operations[1].params.modelingPlan.fps=30;
    if(kind==='output')json.operations[1].params.modelingPlan.output={aspectRatio:'1:1',resolution:'720p'};
    if(kind==='duration')json.operations[1].params.modelingPlan.durationSeconds=2;
    if(kind==='noChange')json.operations[1].params.modelingPlan=plan;
    if(kind==='titleOnly')json.operations[1].params.modelingPlan={...plan,title:'new title'};
    if(kind==='extraOperation')json.operations.push({type:'removeNode',nodeId:'n'});
    if(kind==='request')json.operations[0].sourceRequest='other';
    if(kind==='revision')json.baseRevision='old';
    expect(()=>validateFullSceneProposalReply(project,{...source,text:JSON.stringify(json)})).toThrow();
  });
  it('rejects source drift even when the revision string is unchanged',()=>{
    const {project,source}=fixture();project.graph.nodes[0].params.keep='changed';expect(()=>validateFullSceneProposalReply(project,source)).toThrow('STALE');
  });
  it('only recognizes structured clarification acceptance, not arbitrary prose',()=>{
    expect(fullSceneReviewPassed('looks good <FULL_SCENE_REVIEW_PASS>')).toBe(false);
    expect(fullSceneReviewPassed(JSON.stringify({kind:'clarification',message:'需要问问题'}))).toBe(false);
    expect(fullSceneReviewPassed(JSON.stringify({kind:'clarification',message:'无待修问题 <FULL_SCENE_REVIEW_PASS>'}))).toBe(true);
  });
});
