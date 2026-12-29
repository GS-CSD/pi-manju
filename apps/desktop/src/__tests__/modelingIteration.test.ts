import { removeTestDatabase } from "./removeTestDatabase";
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {expect,it} from 'vitest';
import {createEmptyVideoProject,sceneReviewContextKey,webModelingPlanSchema,type ProjectPatchProposal} from '@jarvis/runtime/videoStudio/browser';
import {createProjectDatabase} from '../projectDatabase';
import {iterationChanges,iterationSnapshot} from '../renderer/videoStudio/modeling/modelingIteration';

function fixture(){
  const project=createEmptyVideoProject({id:'project',title:'Scene',prompt:'shot',initialRevisionId:'r1',createdAt:new Date().toISOString()});
  const plan=webModelingPlanSchema.parse({version:1,objects:[{name:'机车',shape:'cube'}]});
  project.graph.nodes.push({id:'scene',title:'场景',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:{modelingPlan:plan,note:'keep'},inputs:{},status:'draft',approval:'required',outputAssetIds:[]});
  return {project,plan};
}
it('keeps V2 live while branching from V1 and restores V3 lineage after reopening the database',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'model-versions-'));let db=createProjectDatabase(path.join(dir,'projects.sqlite'));
  try{
    const {project,plan}=fixture();let saved=await db.save({project,expectedVersion:null});
    const scope={projectId:project.id,nodeId:'scene'};
    const [v1]=await db.listModelingVersions(scope);
    project.graph.nodes[0].position.x=5;saved=await db.save({project,expectedVersion:saved.version});
    expect(await db.listModelingVersions(scope)).toHaveLength(1);
    const current={...plan,background:'#222222'};project.graph.nodes[0].params.modelingPlan=current;project.headRevision='r2';
    saved=await db.save({project,expectedVersion:saved.version});
    const base={...scope,...v1,title:'场景',plan,contextKey:sceneReviewContextKey(project,'scene')};
    const request=iterationSnapshot(project,base);expect(request.graph.nodes[0].params.modelingPlan).toEqual(plan);
    const candidate={...plan,background:'#110044'};
    const proposal={baseRevision:'r2',operations:[{type:'setNodeParams',nodeId:'scene',params:{modelingPlan:candidate}}]} satisfies ProjectPatchProposal;
    const {operations,changes}=iterationChanges(project,base,proposal,'改为紫色');
    expect(changes).toContain('背景');expect(project.graph.nodes[0].params.modelingPlan).toEqual(current);
    const op=operations[0];if(op.type!=='setNodeParams')throw Error('unexpected operation');
    expect(op.params.note).toBe('keep');project.graph.nodes[0].params=op.params;
    await db.save({project,expectedVersion:saved.version});await db.close();db=createProjectDatabase(path.join(dir,'projects.sqlite'));
    const versions=await db.listModelingVersions(scope);
    expect(versions.map(v=>[v.version,v.parentVersion])).toEqual([[3,1],[2,1],[1,undefined]]);
    expect(versions[0].request).toBe('改为紫色');expect((await db.getNodeHistoryDetail({projectId:project.id,sequence:v1.sequence}))?.snapshot).toMatchObject({node:{params:{modelingPlan:plan}}});
  }finally{await db.close();await removeTestDatabase(dir);}
});
it('rejects unrelated changes, empty or identical candidates, and stale plans',()=>{
  const {project,plan}=fixture(),base={projectId:project.id,nodeId:'scene',title:'场景',sequence:1,version:1,plan,contextKey:sceneReviewContextKey(project,'scene')};
  const proposal=(ops:ProjectPatchProposal['operations'])=>({baseRevision:'r1',operations:ops});
  for(const ops of [[{type:'removeNode',nodeId:'scene'}],[{type:'setNodeParams',nodeId:'other',params:{modelingPlan:plan}}],[{type:'setNodeParams',nodeId:'scene',params:{modelingPlan:plan}}],[{type:'setNodeParams',nodeId:'scene',params:{modelingPlan:{version:1,objects:[]}}}]] as ProjectPatchProposal['operations'][]){
    expect(()=>iterationChanges(project,base,proposal(ops),'改动')).toThrow();
  }
  project.graph.nodes[0].title='新目标';
  expect(()=>iterationSnapshot(project,base)).toThrow('已变化');
});
