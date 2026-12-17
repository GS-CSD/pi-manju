import {expect,it} from 'vitest';
import {createEmptyVideoProject,threeSceneSchema,modelingScenePlanSchema,sceneReviewPlanKey,applyProjectPatch,createVideoStudioCapabilityRegistry} from '@jarvis/runtime/videoStudio/browser';
import {buildWebSceneDraft} from '../canvas/drafts/webSceneDraft';
import {createPiSystemToolRegistry} from '../agent/tools/systemTools';
import {createWebSceneReview} from '../canvas/drafts/webSceneReview';

const script='const scene=new THREE.Scene();const camera=new THREE.PerspectiveCamera(45,width/height,.1,100);return {scene,camera,update(t){camera.position.z=5;}};';
const source={version:3,kind:'three-program',title:'Code scene',script};
it('validates a distinct code format while retaining old scene versions',()=>{
  expect(threeSceneSchema.parse(source)).toMatchObject({durationSeconds:8,fps:24});
  expect(modelingScenePlanSchema.parse({version:1,objects:[]})).toHaveProperty('objects');
  expect(modelingScenePlanSchema.parse({version:2,kind:'blender-program',title:'B',script:'import bpy'})).toHaveProperty('version',2);
  for(const bad of ['', ' ', 'x\0', '</script>', 'a'.repeat(96001)])expect(threeSceneSchema.safeParse({...source,script:bad}).success).toBe(false);
  expect(sceneReviewPlanKey(source)).not.toBe(sceneReviewPlanKey({...source,script:script+';'}));
});
it('passes long source through the real tool registry and persists a scoped revision of the existing node',async()=>{
  const project=createEmptyVideoProject({id:'p',title:'P',prompt:'goal',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r1'});
  project.graph.nodes.push({id:'scene',title:'Existing',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{prompt:'keep'},status:'draft',approval:'required',outputAssetIds:[]});
  const long={...source,script:script+'\n/*'+'x'.repeat(15000)+'*/'};
  const registry=createPiSystemToolRegistry({studio_web_scene_draft:async(input,ctx)=>buildWebSceneDraft(ctx.project,ctx.sourceRequest!,JSON.parse(input.planJson),input.nodeId||ctx.selectedNodeId)});
  const reply=await registry.execute('studio_web_scene_draft',{planJson:JSON.stringify(long),nodeId:'scene'},{requestId:'request',project,sourceRequest:'write scene',signal:new AbortController().signal});
  const review=createWebSceneReview(project,'write scene');review.capture('studio_web_scene_draft',reply);
  const proposal=JSON.parse(review.text()!);
  const result=applyProjectPatch(project,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r2',now:project.updatedAt});
  expect(result.project.graph.nodes).toHaveLength(1);
  expect(result.project.graph.nodes[0].params).toMatchObject({prompt:'keep',modelingPlan:{script:long.script,version:3}});
  expect(project.graph.nodes[0].params.modelingPlan).toBeUndefined();
  expect(()=>buildWebSceneDraft(project,'write scene',source,'missing')).toThrow();
  const descriptor=registry.list().find(t=>t.name==='studio_web_scene_draft')!;
  expect(descriptor.parameters.required).toEqual(['planJson']);
});
