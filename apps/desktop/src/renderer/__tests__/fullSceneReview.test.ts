import { expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey, type ProjectPatchProposal } from '@jarvis/runtime/videoStudio/browser';
import type { FullSceneReviewResult } from '../../canvas/scene/fullSceneTypes';
import { fullSceneReviewReply } from '../videoStudio/modeling/fullSceneReview';

function setup() {
  const project = createEmptyVideoProject({id:'p',title:'P',prompt:'同一完整场景',createdAt:'now',initialRevisionId:'r1'});
  project.brief={...project.brief,objective:'同一完整场景',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
  const plan = {version:2,kind:'blender-program',title:'Scene',script:'import bpy\n# original',durationSeconds:8,fps:24,output:{resolution:'720p',aspectRatio:'16:9'}};
  project.graph.nodes.push({id:'n',title:'N',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{modelingPlan:plan,keep:'existing'},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  const proposal: ProjectPatchProposal = {baseRevision:'r1',summary:'修正遮挡',operations:[{type:'setBrief',sourceRequest:'Review actual frames',brief:project.brief},{type:'setNodeParams',nodeId:'n',params:{modelingPlan:{...plan,script:'import bpy\n# corrected camera'}}}],affectedNodeIds:['n'],missingInputs:[]};
  const result: FullSceneReviewResult = {request:'Review actual frames',reply:{text:''},job:{id:'run',projectId:'p',nodeId:'n',baseRevision:'r1',planHash:'hash',contextKey:sceneReviewContextKey(project,'n'),createdAt:'now',updatedAt:'now',status:'succeeded',review:{requestId:'review',status:'completed',createdAt:'now'}}};
  const reply = () => {result.reply.text=JSON.stringify(proposal);return fullSceneReviewReply(project,result);};
  return {project,plan,proposal,result,reply};
}
it('keeps actual-render corrections review-only and scoped to the same complete scene',()=>{
  const api=setup(),before=JSON.stringify(api.project),result=api.reply();
  expect(result.kind).toBe('proposal');
  if(result.kind==='proposal')expect(result.proposal.operations[1]).toMatchObject({type:'setNodeParams',nodeId:'n',params:{keep:'existing',modelingPlan:{version:2,script:'import bpy\n# corrected camera'}}});
  expect(JSON.stringify(api.project)).toBe(before);
});
it.each(['project','revision','source','incomplete','job-node'] as const)('rejects stale or incomplete render evidence: %s',change=>{
  const api=setup();
  if(change==='project')api.project.id='other';
  if(change==='revision')api.project.headRevision='r2';
  if(change==='source')api.project.graph.nodes[0].params.modelingPlan={...api.plan,script:'different'};
  if(change==='incomplete')api.result.job.review!.status='failed';
  if(change==='job-node')api.result.job.nodeId='other';
  expect(()=>api.reply()).toThrow();
});
it.each(['node','other-params','brief','no-change','extra-operation'] as const)('rejects unrelated or ineffective corrections: %s',change=>{
  const api=setup(); const op=api.proposal.operations[1];
  if(op.type!=='setNodeParams')throw Error('fixture');
  if(change==='node')op.nodeId='other';
  if(change==='other-params')op.params.keep='changed';
  if(change==='brief'&&api.proposal.operations[0].type==='setBrief')api.proposal.operations[0].brief={...api.project.brief,objective:'替换原需求'};
  if(change==='no-change')op.params.modelingPlan=api.plan;
  if(change==='extra-operation')api.proposal.operations.push({type:'removeNode',nodeId:'unrelated'});
  expect(()=>api.reply()).toThrow();
});
it('records a specific no-change visual conclusion without inventing a correction',()=>{
  const api=setup();api.result.reply.text='三张实际渲染中主体完整；未检查完整动画和音频。';
  expect(fullSceneReviewReply(api.project,api.result)).toEqual({kind:'clarification',message:api.result.reply.text});
});
