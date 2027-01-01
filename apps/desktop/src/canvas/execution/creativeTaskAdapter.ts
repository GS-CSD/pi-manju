import {creativeModelNeedSchema,bindCreativeModels} from '../scene/creativeModelAssets';
import {creativeVisualReviewSchema,runCreativeVisualReview} from './creativeVisualReview';
import { BlenderProductionNotEnqueuedError } from '../scene/blenderProductionService';
import {creativeRigSchema,bakeCreativeRig} from '../scene/creativeRig';
import {checkCreativeFrames} from '../scene/creativeFrameChecks';
import {runCreativeRoleGraph} from './creativeRoleGraph';
import {creativeGeometrySchema,produceCreativeBranches} from './creativeBranchPool';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, sceneReviewCanonical, sceneReviewPlanKey, assertProductionNodeAllowed, webModelingPlanSchema, type VideoProject, type BlenderProductionTask, productionPreviewFrameSchema } from '@jarvis/runtime/videoStudio/browser';
import { nodeAgentTaskSchema, nodeAgentTaskStartSchema } from './nodeAgentTaskRuntime';
import type { NodeAgentTaskAdapter, NodeAgentTaskStart } from './nodeAgentTaskTypes';
import type { PiToolDescriptor } from '../../agent/tools/systemTools';
import type { createBlenderProductionService } from '../scene/blenderProductionService';

const role = z.enum(['character','environment','props','lighting','motion']);
const text = z.string().trim().min(1).max(12000);
const branch = z.object({ role, rationale:text,assetNeeds:z.array(z.object({objectName:z.string().min(1).max(100),material:z.string().min(1).max(100),locked:z.boolean().optional()}).strict()).max(8).optional(), plan:webModelingPlanSchema,rig:creativeRigSchema.optional(), source:z.enum(['model','manual','asset']),geometrySource:z.literal('procedural').optional() }).strict();
const direction = z.object({
  intent:text, style:text, coordinateSystem:z.literal('z-up-meters'),
  camera:text, lightDirection:text, dependencies:z.record(z.array(role).max(5)).optional(), qualityGoals:z.array(text).min(1).max(12),
  roles:z.array(role).min(1).max(5)
}).strict().refine(d=>new Set(d.roles).size===d.roles.length);
const productionBranch=branch.extend({geometry:z.array(creativeGeometrySchema).max(8)}).strict();
const roleBranch=branch.extend({modelNeeds:z.array(creativeModelNeedSchema).max(3).optional(),geometry:z.array(creativeGeometrySchema).max(8).optional()}).strict();
const localPlan=z.object({direction,branches:z.array(productionBranch).min(1).max(5)}).strict();
const start = nodeAgentTaskStartSchema.extend({
  parallelRoles:z.boolean().default(false),localPlan:localPlan.optional(),request:z.string().min(1).max(12000).refine(s=>Boolean(s.trim())), authorizedModel:z.boolean(), approvedPreview:z.boolean(),approvedVisualReview:z.boolean().optional(),
  hdriRequest:z.string().trim().min(1).max(100).optional(),
  offlineModels:z.boolean().optional(),
  assetPolicy:z.object({enabled:z.boolean(),online:z.boolean(),provider:z.enum(['polyhaven','ambientcg']).optional(),resolution:z.enum(['2k','4k']).default('2k')}).strict().optional(),
  previousTaskId:z.string().uuid().optional(),
  feedback:z.object({role,note:text,objectNames:z.array(z.string().max(100)).max(32),mode:z.enum(['color','branch']).default('branch'),frames:z.array(z.number().int().min(1).max(240)).max(12)}).strict().optional()
}).strict();
const dossier = z.object({
  request:start.shape.request, source:z.literal('user'), direction:direction.optional(), branches:z.array(branch).max(5),
  basePlanKey:z.string().optional(),assemblyPlanKey:z.string().optional(),
  baseEditKey:z.string().optional(),assemblyEditKey:z.string().optional(),
  failedRoles:z.array(role).max(5).default([]),
  roleErrors:z.record(role,z.enum(['CONTEXT_BUDGET','GEOMETRY_FAILED','TOOL_BUDGET','ROLE_FAILED'])).default({}),
  sample:z.object({id:z.string(),status:z.string(),png:z.string().optional(),blend:z.string().optional(),frames:z.array(productionPreviewFrameSchema).min(1).max(3).optional()}).strict().optional(),
  reworkRound:z.number().int().min(0).max(6).default(0),workUnits:z.number().int().min(0).max(64).default(0),
  branchEvents:z.array(z.object({role:z.string(),phase:z.enum(['started','finished','failed']),at:z.number(),threadId:z.number().int()})).max(64).default([]),
  visualReview:creativeVisualReviewSchema.optional(),visualReviewUnavailable:z.boolean().optional(),
  pixelCheckFailures:z.array(z.object({frame:z.number().int(),code:z.literal('PREVIEW_CHECK_UNAVAILABLE')}).strict()).max(3).optional(),
  pixelChecks:z.array(z.object({frame:z.number().int(),pngDigest:z.string().regex(/^[a-f0-9]{64}$/),source:z.literal('local-decoded-pixels'),aestheticReviewed:z.literal(false),objectLocalization:z.literal(false),width:z.number().int(),height:z.number().int(),meanLuma:z.number().finite(),lumaVariance:z.number().finite(),visibleFraction:z.number().finite(),nearBlackFraction:z.number().finite(),nearWhiteFraction:z.number().finite(),cameraKey:z.string().optional(),issues:z.array(z.object({code:z.string(),message:z.string()})).max(4)}).strict()).max(3).optional(),
  frameChecks:z.object({source:z.literal('geometry-projection'),imageReviewed:z.literal(false),occlusionChecked:z.literal(false),
   frames:z.array(z.number().int()),issues:z.array(z.object({objectName:z.string(),frame:z.number().int(),code:z.enum(['outside_camera','partially_outside_camera'])})).max(96)}).optional(),
  roleSessions:z.array(z.object({role:z.string().regex(/^[a-z][a-z0-9_-]{0,59}$/),requestId:z.string().uuid().optional(),
    status:z.enum(['running','succeeded','failed','blocked','cancelled']),at:z.number(),source:z.literal('model-session')}).strict()).max(32).default([]),
  hdriKey:z.string().regex(/^phh_[a-z0-9][a-z0-9_]{0,99}_1k$/).optional(),
  assetEvents:z.array(z.object({objectName:z.string(),phase:z.string(),message:z.string(),at:z.string(),key:z.string().optional()})).max(64).default([]),
  review:z.literal('awaiting_human'), parent:z.string().uuid().optional(), feedback:start.shape.feedback
}).strict();
export const creativeTaskSchema = nodeAgentTaskSchema.extend({kind:z.literal('creative'),dossier}).strict();
export type CreativeTask = z.infer<typeof creativeTaskSchema>;
export type CreativeStart = Omit<z.infer<typeof start>,'policy'> & {policy:NodeAgentTaskStart['policy']};
const schemas = {
  studio_creative_produce:z.object({branches:z.array(productionBranch).min(1).max(5)}).strict(),
  studio_creative_inspect:z.object({}).strict(),
  studio_creative_direct:direction,
  studio_creative_branch:branch,
  studio_creative_assemble:z.object({}).strict(),
  studio_creative_preview:z.object({}).strict()
};
const tools:PiToolDescriptor[] = Object.keys(schemas).map(name=>({name,label:name,policy:'read',availability:'ready',
 parameters:{type:'object',properties:{data:{type:'string'}},required:['data'],additionalProperties:false}}));
const fingerprint = (p:VideoProject)=>createHash('sha256').update(sceneReviewCanonical(p)).digest('hex');
const fail = (code:string):never=>{throw Error('NODE_AGENT_TASK_'+code)};
export function composeCreativeBranches(branches:CreativeTask['dossier']['branches']){
 if(!branches.length)fail('DEPENDENCY_MISSING');
    const base=branches[0].plan;
    const objects=new Map<string,typeof base.objects[number]>();
    const motions=new Map<string,NonNullable<typeof base.objectMotions>[number]>();
    const bindings=new Map<string,NonNullable<typeof base.objectBindings>[number]>();
    const relations=new Map<string,NonNullable<typeof base.objectRelations>[number]>();
    for(const b of branches){
     for(const binding of b.plan.objectBindings??[]){
      if(bindings.has(binding.id)&&sceneReviewCanonical(bindings.get(binding.id))!==sceneReviewCanonical(binding))fail('BRANCH_CONFLICT');
      bindings.set(binding.id,binding);
     }
     for(const relation of b.plan.objectRelations??[]){
      const key=relation.subjectId+':'+relation.relation;
      if(relations.has(key)&&sceneReviewCanonical(relations.get(key))!==sceneReviewCanonical(relation))fail('BRANCH_CONFLICT');
      relations.set(key,relation);
     }
     for(const object of b.plan.objects){
      if(objects.has(object.name)&&sceneReviewCanonical(objects.get(object.name))!==sceneReviewCanonical(object))fail('BRANCH_CONFLICT');
      objects.set(object.name,object);
     }
     for(const motion of b.plan.objectMotions??[]){
      if(motions.has(motion.bodyGroup)&&sceneReviewCanonical(motions.get(motion.bodyGroup))!==sceneReviewCanonical(motion))fail('BRANCH_CONFLICT');
      motions.set(motion.bodyGroup,motion);
     }
    }
    // Environment owns settings, lighting owns lights, motion owns animation.
    const env=branches.find(b=>b.role==='environment')?.plan??base;
    const lights=branches.find(b=>b.role==='lighting')?.plan.blender;
    const motion=branches.find(b=>b.role==='motion')?.plan;
    // Each explicit motion field wins; omitted fields inherit independently.
    // Validate the resulting tuple together rather than guessing a selection or
    // silently dropping an inherited/explicit active camera on a partial edit.
    const camera=motion?.camera??env.camera,cameras=motion?.cameras??env.cameras;
    const activeCameraId=motion?.activeCameraId??env.activeCameraId;
    const result=webModelingPlanSchema.safeParse({...env,...(lights?{blender:lights}:{}),
      ...(camera!==undefined?{camera}:{}),...(cameras!==undefined?{cameras}:{}),
      ...(activeCameraId!==undefined?{activeCameraId}:{}),
      ...(bindings.size?{objectBindings:[...bindings.values()]}:{}),...(relations.size?{objectRelations:[...relations.values()]}:{}),
      objectMotions:[...motions.values()],objects:[...objects.values()]});
    if(!result.success){
     if(result.error.issues.some(issue=>issue.path[0]==='activeCameraId'))fail('CAMERA_CONFLICT_ACTIVE_CAMERA_ID');
     if(result.error.issues.some(issue=>issue.path[0]==='camera'))fail('CAMERA_CONFLICT_CAMERA');
     throw result.error;
    }
    return result.data;
}
const planBinding=(plan:unknown)=>plan===undefined?'none':createHash('sha256').update(JSON.stringify(webModelingPlanSchema.parse(plan))).digest('hex');
// Bind editable source data as well as rendered geometry. Human review changes do not
// invalidate a branch, but a different recipe, intent or reference must never roll back.
const editBinding=(node:VideoProject['graph']['nodes'][number])=>{
 const {creativeReview,creativeReviewHistory,...params}=node.params;
 return createHash('sha256').update(sceneReviewCanonical({params,inputs:node.inputs,providerBinding:node.providerBinding})).digest('hex');
};
export function createCreativeTaskAdapter(options:{
 production:ReturnType<typeof createBlenderProductionService>;
 hdris?:ReturnType<typeof import('../scene/hdriAssetService').createHdriAssetService>;
 models?:ReturnType<typeof import('../scene/modelAssetService').createModelAssetService>;
 assets?:ReturnType<typeof import('../scene/assetAgentService').createAssetAgentService>;
 previous(id:string,projectId:string,nodeId:string):Promise<CreativeTask|undefined>;
}):NodeAgentTaskAdapter<CreativeStart,CreativeTask,{sample?:BlenderProductionTask;starting?:Promise<BlenderProductionTask>;assembled?:string;basePlanKey?:string;baseEditKey?:string}> {
 const adapter:NodeAgentTaskAdapter<CreativeStart,CreativeTask,{sample?:BlenderProductionTask;starting?:Promise<BlenderProductionTask>;assembled?:string;basePlanKey?:string;baseEditKey?:string}>= {
  kind:'creative',tools,taskSchema:creativeTaskSchema,parseStart:raw=>start.parse(raw),fingerprint,workUnits:task=>task.dossier.workUnits,
  request:'Use studio_creative_inspect first. Preserve the exact user brief, references and locked objects. Never select a scene or story template by keywords. Explicit per-object needs may use typed host modeling tools with declared procedural provenance. Use direct to declare intent, shared z-up meter coordinates, camera, light and quality goals. Use branch separately for each required role. Data is JSON. Branch plans are validated declarative meshes and primitives only, never Python or external executable code. Inspect existing geometry contracts and state capability gaps honestly. Keep untouched branches byte-identical during targeted rework. Assemble only when all declared branches exist. Preview is an explicitly approved local Blender still, never final delivery or aesthetic approval. Return for human image review. Do not call external tools, silently replace missing assets with primitives, claim autonomous multi-agent parallelism or claim quality passed.',
  async prepare(input,stored){
   const node=stored.project.graph.nodes.find(n=>n.id===input.nodeId);
   if(node?.capabilityId!=='model.generate')fail('INVALID_TARGET');
   const prior=input.previousTaskId?await options.previous(input.previousTaskId,input.projectId,input.nodeId):undefined;
   if(input.previousTaskId&&!prior)fail('INVALID_TARGET');
   if(prior?.status==='running'||prior?.settling)fail('BUSY');
   if(prior&&prior.dossier.request!==input.request)fail('INTENT_CHANGED');
   if(prior&&(prior.dossier.reworkRound+1>input.policy.maxRepairs))fail('REPAIR_BUDGET');
   const currentKey=planBinding(node!.params.modelingPlan),currentEditKey=editBinding(node!);
   if(prior){
    const complete=prior.dossier.direction?.roles.every(r=>prior.dossier.branches.some(b=>b.role===r));
    const parentKey=prior.dossier.assemblyPlanKey??prior.dossier.basePlanKey??(complete?planBinding(composeCreativeBranches(prior.dossier.branches)):undefined);
    if(!parentKey||parentKey!==currentKey)fail('BASE_PLAN_CHANGED');
     const parentEditKey=prior.dossier.assemblyEditKey??prior.dossier.baseEditKey;
     if(!parentEditKey||parentEditKey!==currentEditKey)fail('BASE_PLAN_CHANGED');
   }
   if(input.feedback?.frames.length){
    const sample=prior?.dossier.sample;
    const produced=sample?.frames?.map(f=>f.frame)??(sample?.png?[1]:[]);
    if(sample?.status!=='succeeded'||input.feedback.frames.some(frame=>!produced.includes(frame)))fail('INVALID_REVIEW_LOCATION');
   }
   const inherited=prior?structuredClone(prior.dossier):undefined;
   const d=dossier.parse({...inherited,request:input.request,source:'user',branches:inherited?.branches??[],sample:undefined,visualReview:undefined,visualReviewUnavailable:undefined,pixelChecks:undefined,pixelCheckFailures:undefined,
     basePlanKey:currentKey,assemblyPlanKey:undefined,baseEditKey:currentEditKey,assemblyEditKey:undefined,reworkRound:prior?prior.dossier.reworkRound+1:0,review:'awaiting_human',parent:prior?.id,feedback:input.feedback});
   if(input.feedback&&!d.direction?.roles.includes(input.feedback.role))fail('INVALID_TARGET');
   return {state:{basePlanKey:currentKey,baseEditKey:currentEditKey},task:{dossier:d,...(!input.authorizedModel&&!input.localPlan&&!input.offlineModels?{status:'needs_attention' as const,
     message:'需求已保留。未授权模型调用，尚未生成制作方案或小样。'}:{})}};
  },
  async execute(ctx,name,args,signal){
   const schema=schemas[name as keyof typeof schemas];if(!schema)fail('INVALID_TOOL');
   const data=schema.parse(JSON.parse(args.data));
   await ctx.current(signal);
   const d=ctx.task.dossier;
   if(ctx.task.toolCalls+d.workUnits>ctx.task.policy.maxToolCalls)fail('TOOL_BUDGET');
   if(name==='studio_creative_inspect')return {dossier:d, node:ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId),
     references:ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)?.inputs,
     capability:{arbitraryPython:false,mesh:true,maxObjects:32,parallelModelRoles:false,parallelProceduralWorkers:2,geometry:{lathe:'points are [radius,0,z]',tube:'xyz centerline; optional radii per point [u,v] and smoothSteps 1..8',loft:'z-increasing xyz section centers; radii [width,depth] per point; smoothSteps 1..8; no subject templates',mode:'replace default; append adds geometry to an existing explicit mesh with validated combined budgets, not boolean union',relief:'optional bounded Gaussian displacements {center,spread,offset}, max24; numeric sculpt detail, not a subject template',segments:'8..64',points:'2..128; interpolated output <=12000 vertices/object'},finalRender:false},
     budgets:ctx.task.policy};
   if(name==='studio_creative_produce'){
    const jobs=z.object({branches:z.array(productionBranch).min(1).max(5)}).parse(data).branches;
    if(new Set(jobs.map(j=>j.role)).size!==jobs.length)fail('BRANCH_CONFLICT');
    if(jobs.some(j=>!d.direction?.roles.includes(j.role)||d.feedback&&d.feedback.role!==j.role&&d.branches.some(b=>b.role===j.role)&&!d.failedRoles.includes(j.role)))fail('LOCKED_BRANCH');
    if(ctx.task.toolCalls+d.workUnits+jobs.length>ctx.task.policy.maxToolCalls)fail('TOOL_BUDGET');
    d.workUnits+=jobs.length;d.failedRoles=[...new Set([...d.failedRoles,...jobs.map(j=>j.role)])];
    const result=await produceCreativeBranches(jobs,{signal:AbortSignal.any([signal,ctx.controller.signal]),concurrency:2,
     onEvent:async event=>{d.branchEvents=[...d.branchEvents,event].slice(-64);await ctx.persist();},
     onResult:async(job,meshes)=>{
      const plan=structuredClone(job.plan);
      for(const result of meshes){
       const object=plan.objects.find(o=>o.name===result.objectName);if(!object)fail('INVALID_TARGET');
       const target=object!;
       if(target.locked)fail('LOCKED_OBJECT');
       if(result.mode==='append'){
        const base=target.mesh;if(!base)throw Error('NODE_AGENT_TASK_GEOMETRY_BASE_MESH_REQUIRED');
        const offset=base.vertices.length;
        target.mesh={vertices:[...base.vertices,...result.mesh.vertices] as typeof base.vertices,faces:[...base.faces,...result.mesh.faces.map(face=>face.map(i=>i+offset))]};
       }else target.mesh=result.mesh as typeof target.mesh;
      }
      await adapter.execute(ctx,'studio_creative_branch',{data:JSON.stringify({
       role:job.role,rationale:job.rationale,...(job.assetNeeds?{assetNeeds:job.assetNeeds}:{}),source:job.source,plan,...(job.rig?{rig:job.rig}:{}),geometrySource:'procedural'
      })},signal,{modelRound:0});
     }});
    await ctx.persist();return result;
   }
   if(name==='studio_creative_direct'){
    if(d.parent)fail('LOCKED_DIRECTION');
    d.direction=direction.parse(data);d.branches=[];d.failedRoles=[];
   }else if(name==='studio_creative_branch'){
    let b=branch.parse(data);
    const original=d.branches.find(x=>x.role===b.role);
    if(d.feedback?.mode==='color'){
     if(!original||!d.feedback.objectNames.length)fail('INVALID_TARGET');
     if(b.rig&&sceneReviewCanonical(b.rig)!==sceneReviewCanonical(original?.rig))fail('LOCKED_BRANCH');
     if(original?.rig)b.rig=structuredClone(original.rig);
    }
    if(b.rig){
     const old=d.branches.find(x=>x.role===b.role);
     const bakedColor=d.feedback?.mode==='color'&&old?.rig&&sceneReviewCanonical(old.rig)===sceneReviewCanonical(b.rig)
      &&b.rig.bindings.every(binding=>b.plan.objects.find(o=>o.name===binding.objectName)?.bodyGroup===old.plan.objects.find(o=>o.name===binding.objectName)?.bodyGroup);
     if(!bakedColor)b.plan=bakeCreativeRig(b.plan,b.rig);
    }
    if(b.source!==(ctx.input.offlineModels?'asset':ctx.input.localPlan?'manual':'model'))fail('INVALID_SOURCE');
    if(!d.direction?.roles.includes(b.role))fail('MISSING_DIRECTION');
    if(d.feedback&&d.feedback.role!==b.role&&d.branches.some(x=>x.role===b.role)&&!d.failedRoles.includes(b.role))fail('LOCKED_BRANCH');
    if(d.feedback?.mode==='color'){
      const original=d.branches.find(x=>x.role===b.role);
      if(!original||!d.feedback.objectNames.length)fail('INVALID_TARGET');
      const comparable=(plan:typeof b.plan)=>({...plan,objects:plan.objects.map(o=>
        d.feedback!.objectNames.includes(o.name)?{...o,color:'#000000'}:o)});
      if(sceneReviewCanonical(comparable(original!.plan))!==sceneReviewCanonical(comparable(b.plan)))fail('LOCKED_BRANCH');
       b={...structuredClone(original!),plan:b.plan};
    }
    const locked=ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)?.params.modelingPlan;
    if(locked&&webModelingPlanSchema.safeParse(locked).success){
     for(const object of webModelingPlanSchema.parse(locked).objects.filter(o=>o.locked)){
      const replacement=b.plan.objects.find(o=>o.name===object.name);
      if(replacement&&sceneReviewCanonical(replacement)!==sceneReviewCanonical(object))fail('LOCKED_OBJECT');
     }
    }
    if(ctx.input.assetPolicy?.enabled&&options.assets&&d.feedback?.mode!=='color'){
      const {materialKeywords}=await import('../scene/assetIntent');
      let used=0;
      for(const object of b.plan.objects){
        const need=b.assetNeeds?.find(n=>n.objectName===object.name);
        if(object.locked||object.hidden||object.surface?.modelMaterial||object.surface?.pbr||need?.locked||(b.assetNeeds&&!need)||used>=3)continue;
        const keywords=materialKeywords(need?.material??[object.name,object.prompt??''].join(' '));if(!keywords.length)continue;used++;
        const event=async(phase:string,message:string,key?:string)=>{d.assetEvents=[...d.assetEvents,{objectName:object.name,phase,message,at:new Date().toISOString(),...(key?{key}:{})}].slice(-64);await ctx.persist();};
        await event('search','通用材质词：'+keywords.join(', '));
        try{
          const found=await options.assets.search({projectId:ctx.task.projectId,keywords,online:ctx.input.assetPolicy.online,...(ctx.input.assetPolicy.provider?{provider:ctx.input.assetPolicy.provider}:{})},AbortSignal.any([signal,ctx.controller.signal]));await ctx.current(signal);
          const chosen=found.candidates.find(c=>c.cached)??found.candidates[0];if(!chosen){await event('fallback','无合规适配项，保留原材质');continue;}
          await event('selected',chosen.site+' / '+chosen.name+' / '+chosen.authors.join(', ')+' / '+chosen.license+' / '+chosen.sourceUrl+'；'+chosen.reason);
          let download=await options.assets.start({projectId:ctx.task.projectId,assetId:chosen.id,resolution:chosen.site==='ambientCG'?'2k':ctx.input.assetPolicy.resolution,online:ctx.input.assetPolicy.online});
          try{while(download.status==='downloading'){
            await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(Error('CANCELLED'))};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},500);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()});
            download=await options.assets.get({projectId:ctx.task.projectId,id:download.id});await ctx.current(signal);
          }}finally{if(signal.aborted||ctx.controller.signal.aborted)await options.assets.cancel({projectId:ctx.task.projectId,id:download.id})}
          if(download.status!=='succeeded'||!download.key){await event('fallback',download.message);continue;}
          const metadata=await options.assets.resolve(download.key);await ctx.current(signal);
          const dimension=metadata.record.candidate.dimensions?.[0];
          const tileMeters=Math.max(.02,Math.min(20,dimension&&dimension>0?dimension/(metadata.record.candidate.site==='ambientCG'?100:1000):.4));
          object.surface={metallic:0,bevel:0,smooth:true,...object.surface,pbr:{key:download.key,tileMeters}};
          await event('bound',(download.cacheHit?'已校验缓存命中':'真实CC0原贴图下载校验完成')+'，自动绑定；不自动渲染',download.key);
        }catch(error){if(signal.aborted||ctx.controller.signal.aborted)throw error;await ctx.current(signal);await event('fallback','素材获取失败或站点受限，保留原材质，不自动绕过/重试');}
      }
    }
    const updatedBranches=d.branches.some(x=>x.role===b.role)?d.branches.map(x=>x.role===b.role?b:x):[...d.branches,b];
    if(Buffer.byteLength(JSON.stringify({...ctx.task,dossier:{...d,branches:updatedBranches}}))>1_900_000)fail('LOCAL_MODEL_SIZE_BUDGET');
    d.branches=updatedBranches;d.failedRoles=d.failedRoles.filter(r=>r!==b.role);delete d.roleErrors[b.role];d.sample=undefined;ctx.state.assembled=undefined;
   }else if(name==='studio_creative_assemble'){
    if(d.failedRoles.length||!d.direction||d.direction.roles.some(r=>!d.branches.some(b=>b.role===r)))fail('DEPENDENCY_MISSING');
    d.branches.sort((a,b)=>d.direction!.roles.indexOf(a.role)-d.direction!.roles.indexOf(b.role));
    const plan=composeCreativeBranches(d.branches);
    if(ctx.input.hdriRequest&&!d.hdriKey){
     if(!ctx.input.assetPolicy?.enabled||!options.hdris)fail('HDRI_APPROVAL_REQUIRED');
     const event=async(phase:string,message:string,key?:string)=>{d.assetEvents=[...d.assetEvents,{objectName:'world',phase,message,at:new Date().toISOString(),...(key?{key}:{})}].slice(-64);await ctx.persist();};
     const found=await options.hdris!.search(ctx.input.hdriRequest,ctx.input.assetPolicy!.online,signal);await ctx.current(signal);
     await event('hdri-search','通用环境词：'+found.terms.join(', '));const selected=found.candidates[0];if(!selected)fail('HDRI_NO_MATCH');
     const acquired=await options.hdris!.acquire(selected.id,ctx.input.assetPolicy!.online,signal);await ctx.current(signal);d.hdriKey=acquired.record.key;
     await event('hdri-bound',acquired.record.name+' / '+acquired.record.authors.join(', ')+' / CC0-1.0 / '+acquired.record.sourceUrl+' / '+(acquired.cacheHit?'校验缓存':'真实HDRI获取')+'；世界光照绑定，不等于渲染批准',d.hdriKey);
    }
    if(d.hdriKey){plan.blender={engine:'eevee',quality:'preview',device:'cpu',worldStrength:1,ground:true,lights:[{name:'Key',type:'area',color:'#ffffff',energy:1200,position:[4,-4,8],target:[0,0,0],size:6}],...plan.blender,hdri:{key:d.hdriKey}};}
    d.frameChecks=checkCreativeFrames(plan);
    const stored=await ctx.current(signal),node=stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)!;
    if(ctx.state.basePlanKey!==planBinding(node.params.modelingPlan)||ctx.state.baseEditKey!==editBinding(node))fail('BASE_PLAN_CHANGED');
    const before=webModelingPlanSchema.safeParse(node.params.modelingPlan);
    if(before.success)for(const o of before.data.objects.filter(o=>o.locked)){
      if(!plan.objects.some(n=>sceneReviewCanonical(n)===sceneReviewCanonical(o)))fail('LOCKED_OBJECT');
    }
    const {creativeReview,...retained}=node.params;
    const history=Array.isArray(node.params.creativeReviewHistory)?node.params.creativeReviewHistory:[];
    const project=applyProjectPatch(stored.project,{baseRevision:stored.project.headRevision,summary:'创作分支组装，待小样审阅',
      operations:[{type:'setNodeParams',nodeId:node.id,params:{...retained,...(creativeReview?{creativeReviewHistory:[...history,creativeReview].slice(-32)}:{}),sourceRequest:d.request,creativeRigSpecs:ctx.input.offlineModels&&!ctx.input.previousTaskId?(node.params.creativeRigSpecs??[]):d.branches.filter(b=>b.rig).map(b=>({role:b.role,rig:b.rig!})),modelingPlan:plan}}]},
      createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:randomUUID(),now:new Date().toISOString()}).project;
    const saved=await ctx.saveProject({project,expectedVersion:stored.version});
    ctx.updateStored(saved);d.assemblyEditKey=editBinding(saved.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)!);ctx.state.baseEditKey=d.assemblyEditKey;d.assemblyPlanKey=planBinding(plan);ctx.state.basePlanKey=d.assemblyPlanKey;ctx.state.assembled=sceneReviewPlanKey(plan);await ctx.event('NODE_AGENT_TASK_CREATIVE_ASSEMBLED');
   }else if(name==='studio_creative_preview'){
    if(!ctx.input.approvedPreview)fail('PREVIEW_APPROVAL_REQUIRED');
    if(ctx.state.sample) return d.sample;
    const stored=await ctx.current(signal);
    const plan=webModelingPlanSchema.parse(stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)!.params.modelingPlan);
    assertProductionNodeAllowed(stored.project,ctx.task.nodeId);
    if(ctx.state.assembled!==sceneReviewPlanKey(plan))fail('ASSEMBLY_REQUIRED');
    ctx.state.starting=options.production.start({projectId:ctx.task.projectId,nodeId:ctx.task.nodeId,
      baseRevision:stored.project.headRevision,plan,action:'preview',approved:true,sampleFrames:true},ctx.task.id);
    try { ctx.state.sample=await ctx.state.starting; }
    catch(error) {
     if(error instanceof BlenderProductionNotEnqueuedError){
      ctx.task.message='本机小样未能入队，尚未开始渲染。请检查本地输出目录后手动重试；已保存的制作内容保留。';
      fail('PREVIEW_NOT_ENQUEUED');
     }
     throw error;
    }
    d.sample={id:ctx.state.sample.id,status:ctx.state.sample.status};await ctx.persist();
    if(signal.aborted||ctx.controller.signal.aborted)fail('CANCELLED');
    while(['queued','running'].includes(ctx.state.sample.status)){
      await new Promise<void>((resolve,reject)=>{
       const abort=()=>{clearTimeout(timer);reject(signal.reason)};
       const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},500);
       signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
      });
      ctx.state.sample=await options.production.get({projectId:ctx.task.projectId,id:ctx.state.sample.id})??ctx.state.sample;
      await ctx.current(signal);
    }
    const sample=ctx.state.sample;
    const url=(file:string)=>'/api/jarvis/blender-production/'+encodeURIComponent(ctx.task.projectId)+'/'+encodeURIComponent(sample.id)+'/'+file;
    d.sample={id:sample.id,status:sample.status,png:sample.artifacts?.png?url('preview.png'):undefined,blend:sample.artifacts?.blend?url('project.blend'):undefined,...(sample.artifacts?.frames?{frames:sample.artifacts.frames.map(f=>({...f,png:url(f.frame===1?'preview.png':`preview-${String(f.frame).padStart(4,'0')}.png`)}))}:{})};
    if(sample.status==='succeeded'&&options.production.inspectPreviewPixels){
     d.pixelChecks=[];d.pixelCheckFailures=[];
     for(const frame of sample.artifacts?.frames?.map(f=>f.frame)??[1]){try{const report=await options.production.inspectPreviewPixels({projectId:ctx.task.projectId,id:sample.id,frame});await ctx.current(signal);d.pixelChecks.push(report);}catch(error){await ctx.current(signal);d.pixelCheckFailures.push({frame,code:'PREVIEW_CHECK_UNAVAILABLE'});}}
    }
    if(sample.status==='succeeded'&&ctx.input.approvedVisualReview){
     if(!ctx.input.parallelRoles)fail('VISUAL_REVIEW_SCOPED_SESSION_REQUIRED');
     try{await runCreativeVisualReview(ctx,options.production,plan);}catch(error){await ctx.current(signal);d.visualReviewUnavailable=true;await ctx.event('NODE_AGENT_TASK_VISUAL_REVIEW_UNAVAILABLE');}
    }
    ctx.task.status='needs_attention';ctx.task.message=sample.status==='succeeded'?'小样待人工看图审阅。未批准画质，未正式出片。':'本机小样'+(sample.status==='cancelled'?'已取消':'失败')+'；未发布产物，不可审片。';
   }
   await ctx.event('NODE_AGENT_TASK_CREATIVE_UPDATED');
   return d;
  },
  async stopEffects(ctx){
   const last=new Map(ctx.task.dossier.roleSessions.map(s=>[s.role,s]));
   for(const [role,state] of last)if(state.status==='running')ctx.task.dossier.roleSessions.push({
    role,status:'cancelled',at:Date.now(),requestId:state.requestId,source:'model-session'});
   ctx.task.dossier.roleSessions=ctx.task.dossier.roleSessions.slice(-32);
   await ctx.persist();
   if(ctx.state.starting)try { ctx.state.sample=await ctx.state.starting; }
   catch(error) {
    if(!(error instanceof BlenderProductionNotEnqueuedError))throw error;
    // The owning service rejected before admission; this call owns no queued job or process.
    ctx.task.message='本机小样未能入队，尚未开始渲染。请检查本地输出目录后手动重试；已保存的制作内容保留。';
    await ctx.persist();return;
   }
   if(ctx.state.sample&&['queued','running'].includes(ctx.state.sample.status))
    ctx.state.sample=await options.production.cancel({projectId:ctx.task.projectId,id:ctx.state.sample.id})??ctx.state.sample;
   if(ctx.state.sample){
    // Cancellation owns the terminal receipt; do not retain queued or partial artifacts.
    const sample=await options.production.get({projectId:ctx.task.projectId,id:ctx.state.sample.id})??ctx.state.sample;
    ctx.state.sample=sample;
    ctx.task.dossier.sample={id:sample.id,status:sample.status};
    ctx.task.message=sample.status==='cancelled'?'本机小样已取消；未发布产物，不可审片。':'本机小样停止收尾完成；请核对原任务。';
    await ctx.persist();
   }
  },
  async runLocal(ctx){
   if(ctx.input.offlineModels&&ctx.input.previousTaskId){
    const d=ctx.task.dossier,feedback=ctx.input.feedback,signal=ctx.controller.signal;
    if(ctx.input.authorizedModel||ctx.input.localPlan||ctx.input.hdriRequest||!feedback||feedback.mode!=='branch'||feedback.role!=='props'||feedback.frames.length!==1||d.branches.length!==1||d.branches[0].source!=='asset')fail('MODEL_CAMERA_REWORK_SCOPE');
    const stored=await ctx.current(signal),node=stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)!;
    const review=node.params.creativeReview as Record<string,unknown>|undefined;
    if(!review||review.accepted!==false||review.source!=='human'||review.taskId!==ctx.input.previousTaskId||JSON.stringify(review.frames)!==JSON.stringify(feedback!.frames))fail('MODEL_CAMERA_REWORK_REVIEW_REQUIRED');
    const parent=await options.previous(ctx.input.previousTaskId,ctx.task.projectId,ctx.task.nodeId);await ctx.current(signal);
    if(!parent?.dossier.sample||parent.dossier.sample.status!=='succeeded'||review!.sampleId!==parent.dossier.sample.id||!options.production.verifyPreview)fail('MODEL_CAMERA_REWORK_REVIEW_REQUIRED');
    let proof!:Awaited<ReturnType<typeof options.production.verifyPreview>>;
    try{proof=await options.production.verifyPreview({projectId:ctx.task.projectId,id:parent!.dossier.sample!.id,frame:feedback!.frames[0]},webModelingPlanSchema.parse(node.params.modelingPlan));}catch{await ctx.current(signal);fail('PREVIEW_EVIDENCE_CHANGED');}await ctx.current(signal);
    if(proof.ownerTaskId!==ctx.input.previousTaskId||proof.pngDigest!==review!.imageDigest||proof.planKey!==review!.planKey||proof.frame!==feedback!.frames[0])fail('MODEL_CAMERA_REWORK_REVIEW_REQUIRED');
    const {modelCameraRework}=await import('../scene/modelCameraRework');
    const own=d.branches[0];let plan!:typeof own.plan;
    try{plan=modelCameraRework(own.plan,feedback!.note);}catch(error){const code=error instanceof Error?error.message:'';fail(code==='MODEL_CAMERA_PERCENT_RANGE'?'MODEL_CAMERA_REWORK_RANGE':code==='MODEL_CAMERA_STATIC_REQUIRED'?'MODEL_CAMERA_REWORK_STATIC_REQUIRED':'MODEL_CAMERA_REWORK_INSTRUCTION_UNSUPPORTED');}
    const call=async(name:string,data:unknown)=>{ctx.reserveTool();return adapter.execute(ctx,name,{data:JSON.stringify(data)},signal,{modelRound:0});};
    await call('studio_creative_branch',{...structuredClone(own),plan,rationale:'人工明确镜头指令的有限本地执行；保留真实模型/UV/材质/灯光/动作，不是模型审美返工'});
    await call('studio_creative_assemble',{});
    if(ctx.input.approvedPreview)await call('studio_creative_preview',{});
    ctx.task.status='needs_attention';ctx.task.message='人工镜头指令已局部返工；保留旧版本，'+(d.sample?.status==='succeeded'?'新小样仍待人工审阅。':'尚无成功新小样。')+'达到返工预算时停止，不自动认可。';return true;
   }
   if(ctx.input.offlineModels){
    if(ctx.input.authorizedModel||ctx.input.localPlan||ctx.input.previousTaskId||!options.models||!ctx.input.assetPolicy?.enabled)fail('MODEL_ASSET_MODE_INVALID');
    const node=ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)!;
    const existing=webModelingPlanSchema.safeParse(node.params.modelingPlan);
    if(!existing.success)fail('MODEL_ASSET_INVALID_BASE');
    const base=webModelingPlanSchema.parse(node.params.modelingPlan);
    const signal=ctx.controller.signal,d=ctx.task.dossier;
    const event=async(objectName:string,phase:string,message:string,key?:string)=>{d.assetEvents=[...d.assetEvents,{objectName,phase,message,at:new Date().toISOString(),...(key?{key}:{})}].slice(-64);await ctx.persist();};
    await ctx.current(signal);const {localSceneIntent}=await import('../scene/localSceneIntent');try{localSceneIntent(ctx.input.request,base.objectBindings);}catch(error){fail(error instanceof Error&&error.message==='MODEL_MOTION_INTENT_AMBIGUOUS'?'MODEL_MOTION_INTENT_AMBIGUOUS':'MODEL_OBJECTS_CLARIFY');}
    await event('scene','interpretation','逐对象本地词法与类别匹配；未调用大模型。保留已有对象与锁定材质，无适配缓存时只使用已支持的可信程序建模工具，不能补齐则停止。');
    const {assembleLocalObjects}=await import('../scene/localObjectAssembly');
    const plan=await assembleLocalObjects(ctx.input.request,base,{models:options.models!,online:ctx.input.assetPolicy!.online,signal,current:()=>ctx.current(signal),event,
      reserveWork:async()=>{if(ctx.task.toolCalls+d.workUnits+1>ctx.task.policy.maxToolCalls)fail('TOOL_BUDGET');d.workUnits++;await ctx.persist();}});
    if(sceneReviewPlanKey({...plan,objectBindings:undefined,objectRelations:undefined})===sceneReviewPlanKey({...base,objectBindings:undefined,objectRelations:undefined})){
     ctx.task.status='needs_attention';ctx.task.message='当前场景未产生可执行变化，未保存新版本。请核对现有状态及明确的编辑目标。';return true;
    }
    if(!ctx.input.hdriRequest&&!base.blender?.hdri&&/(?:摄影棚|工作室|\bstudio\b)/i.test(ctx.input.request))ctx.input.hdriRequest='studio';
    const call=async(name:string,data:unknown)=>{ctx.reserveTool();return adapter.execute(ctx,name,{data:JSON.stringify(data)},signal,{modelRound:0});};
    await call('studio_creative_direct',{intent:ctx.input.request,style:'逐对象保留真实资产；缺项明确标注原创本机程序建模',coordinateSystem:'z-up-meters',camera:'按真实包围盒取景',lightDirection:'通用本地素材检查灯光',qualityGoals:['真实资产可编辑与来源可核验'],roles:['props']});
    if(Buffer.byteLength(JSON.stringify({...ctx.task,dossier:{...d,branches:[{role:'props',source:'asset',rationale:'bounded local assembly',assetNeeds:[],plan}]}}))>1_900_000)fail('LOCAL_MODEL_SIZE_BUDGET');
    await call('studio_creative_branch',{role:'props',source:'asset',rationale:'逐对象类别核验、CC0缓存与可信曲线补建，保留已有场景；不是模型推理或任意自然语言规划',assetNeeds:[],plan});
    await call('studio_creative_assemble',{});
    if(ctx.input.approvedPreview)await call('studio_creative_preview',{});
    ctx.task.status='needs_attention';ctx.task.message='逐对象制作已保存；来源见素材事件（真实CC0资产 / 原创本机程序建模）。'+(d.sample?.status==='succeeded'?'本机小样待人工审阅。':'尚无成功小样。')+'本地词法摆场，不代表自由规划/视觉模型已验。';return true;
   }
   if(!ctx.input.localPlan&&ctx.input.parallelRoles&&ctx.input.authorizedModel){
    const d=ctx.task.dossier,signal=ctx.controller.signal;
    const sessionEvent=async(role:string,status:'running'|'succeeded'|'failed'|'blocked',requestId?:string)=>{
     d.roleSessions=[...d.roleSessions,{role,status,requestId,at:Date.now(),source:'model-session' as const}].slice(-32);
     await ctx.persist();
    };
    async function askRole(name:string,dependencies:string[],director=false){
     const project=createEmptyVideoProject({id:ctx.task.projectId,title:name,prompt:d.request,
       createdAt:ctx.task.createdAt,initialRevisionId:ctx.task.currentRevision});
     project.renderSettings=structuredClone(ctx.stored.project.renderSettings);
     const visibleBranches=d.branches.filter(b=>b.role===name||dependencies.includes(b.role));
     const selected=ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId);
     const existing=webModelingPlanSchema.safeParse(selected?.params.modelingPlan);
     const context={role:name,brief:d.request,direction:d.direction,
       dependencies:d.branches.filter(b=>dependencies.includes(b.role)),
       references:{inputs:ctx.stored.project.graph.nodes.find(n=>n.id===ctx.task.nodeId)?.inputs,delivery:'reference IDs only; no image bytes sent'},
       ownVersion:d.branches.find(b=>b.role===name),feedback:d.feedback&&(d.feedback.role===name||dependencies.includes(d.feedback.role))?d.feedback:undefined,frameChecks:d.frameChecks?{...d.frameChecks,issues:d.frameChecks.issues.filter(issue=>visibleBranches.some(b=>b.plan.objects.some(o=>o.name===issue.objectName)))}:undefined,
       lockedObjects:[...new Map([...(existing.success?existing.data.objects.filter(o=>o.locked):[]),...visibleBranches.flatMap(b=>b.plan.objects.filter(o=>o.locked))].map(o=>[o.name,o])).values()]};
     if(JSON.stringify(context).length>14000)fail('CONTEXT_BUDGET');
     project.graph.nodes=[{id:ctx.task.nodeId,title:name,capabilityId:'model.generate',capabilityVersion:'1',
       position:{x:0,y:0},inputs:{},params:{sourceRequest:d.request,creativeContext:JSON.parse(JSON.stringify(context))},
       status:'draft',approval:'required',outputAssetIds:[]}];
     let output:unknown,emitted=false;
     const tools:PiToolDescriptor[]=[{name:'studio_creative_role_emit',label:'提交本角色结构化制作结果，等待宿主校验',
      policy:'read',availability:'ready',parameters:{type:'object',properties:{data:{type:'string'}},required:['data'],additionalProperties:false}}];
     await ctx.roleSession({authorized:ctx.input.authorizedModel,role:name,project,tools,
      onStart:async id=>sessionEvent(name,'running',id),
      request:(director?'Plan the exact user brief. Emit JSON with intent, style, coordinateSystem=z-up-meters, camera, lightDirection, qualityGoals and roles chosen from character/environment/props/lighting/motion. Optional dependencies map roles to prerequisites. Never choose templates by keywords or force realistic physics. Never claim a render or visual review.':
       'Produce only the requested role using the brief and shared contract in creativeContext. Emit JSON {role,rationale,source:"model",plan}. plan is a validated version:1 web modeling scene with objects (max32), shapes sphere/cube/cylinder/cone/torus/apple or explicit mesh vertices/faces, location/rotation XYZ and scale. Optional camera, blender lights, objectMotions. Optional modelNeeds:[{objectName:"unique-prefix",keywords:["generic english object words only"],location:[x,y,z],rotation?:[x,y,z],scale?:0.05..3}] requests real CC0 mesh import through the host, max3. Supply sourceSpan:{start,end} with exact UTF-16 offsets of this object mention in the original creativeContext request when a kind has repeated mentions or cannot be matched locally; do not attach different imports to the same occurrence. Host stores stable instance IDs, original spans and member ownership. Preserve existing objectBindings and objectRelations, IDs and exact original source on non-target branches. Leave these subjects out of plan.objects; never supply asset IDs/URLs, fake downloaded geometry, or render placeholders. Host retains your plan camera/lights/motions and imports measured mesh/UV/material only; if no suitable available asset exists the host can construct supported original editable person/bowl/vase/lamp surfaces using its trusted bounded curve tool (explicit procedural provenance, never a downloaded model); unsupported subjects or permission/network failures fail this role. Optional assetNeeds:[{objectName,material:"generic material description only",locked?:true}] requests the host Asset Agent to search/cache/bind CC0 textures when explicitly enabled. Never provide download URLs or asset IDs. Optional geometry:[{objectName,mode?:"replace"|"append",kind:"lathe"|"tube"|"loft",points:[[x,y,z],...],segments:8..64,radius:0.005..1,radii?:[[u,v],...],smoothSteps?:1..8 (tube transports varying elliptical sections along centerline; loft uses z-increasing horizontal elliptical sections, mandatory radii; radius is tube fallback; optional relief:[{center:[x,y,z],spread:[sx,sy,sz],offset:[dx,dy,dz]}] adds bounded smooth local displacement, max24; preserve detail within 12000 vertices/object)}] requests trusted local curve construction (max8, 2..128 points); lathe points use [radius,0,z]. Geometry references an object in this role. Optional rig:{joints:[{id,parent?,pivot:[x,y,z],rotation:[x,y,z]?,keys:[{at:0..1,rotation:[x,y,z]}]}],bindings:[{objectName,jointId}]} defines max16 acyclic rigid joints and max16 bindings; children inherit parent poses. Pivot and rotation components must be finite within -4..4; keys must have ordered at values covering 0 and 1. This is rigid-part animation, not skinning or a Blender armature. Keep locked objects and non-target branches unchanged. Use schema-valid declarative data, no scripts. During color-only rework preserve baked tracks and editable rig; omitting the rig retains it. Declare quality/asset gaps in rationale. Do not claim to have rendered or seen images. Do not modify other branches.')+'\n<creative_task_context>\n'+JSON.stringify(context)+'\n</creative_task_context>',
      execute:async(name,args)=>{
       if(name!=='studio_creative_role_emit'||emitted)fail('ROLE_SCOPE');
       const raw=JSON.parse(args.data);
       if(director)output=direction.parse(raw);
       else {const b=roleBranch.parse(raw);if(b.role!==context.role||b.source!=='model')fail('ROLE_SCOPE');output=b;}
       emitted=true;return {received:true,qualityApproved:false};
      }});
     if(!emitted)fail('ROLE_OUTPUT_REQUIRED');
     if(director){d.direction=direction.parse(output);await sessionEvent('director','succeeded');}
     else {
      const {geometry,modelNeeds,...b}=roleBranch.parse(output);
      if(modelNeeds?.length){
       if(!ctx.input.assetPolicy?.enabled||!options.models||d.feedback?.mode==='color')fail('MODEL_ASSET_APPROVAL_REQUIRED');
       b.plan=await bindCreativeModels(b.plan,modelNeeds,{models:options.models!,online:ctx.input.assetPolicy!.online,signal,current:()=>ctx.current(signal),sourceRequest:d.request,reserveWork:async()=>{if(ctx.task.toolCalls+d.workUnits+1>ctx.task.policy.maxToolCalls)fail('TOOL_BUDGET');d.workUnits++;await ctx.persist();},event:async(phase,message,key)=>{d.assetEvents=[...d.assetEvents,{objectName:name,phase,message,key,at:new Date().toISOString()}].slice(-64);await ctx.persist();}});
      }
      if(geometry?.length){
       const produced=await adapter.execute(ctx,'studio_creative_produce',{data:JSON.stringify({branches:[{...b,geometry}]})},signal,{modelRound:0}) as {failedRoles:string[]};
       if(produced.failedRoles.length)fail('GEOMETRY_FAILED');
      }
      else await adapter.execute(ctx,'studio_creative_branch',{data:JSON.stringify(b)},signal,{modelRound:0});
     }
    }
    if(!d.direction)await askRole('director',[],true);
    const missing=d.direction!.roles.filter(r=>!d.branches.some(b=>b.role===r));
    const required=[...new Set([...(d.feedback?[d.feedback.role]:[]),...missing,...d.failedRoles])];
    d.failedRoles=[...required];for(const r of required)delete d.roleErrors[r];
    const result=await runCreativeRoleGraph(required.map(r=>({role:r,dependsOn:(d.direction!.dependencies?.[r]??[])
      .filter(dep=>required.includes(dep))})),{signal,
      event:sessionEvent,run:async(r,deps)=>{
       const external=d.direction!.dependencies?.[r]??[];
       if(external.some(dep=>!required.includes(dep)&&(!d.branches.some(b=>b.role===dep)||d.failedRoles.includes(dep))))fail('DEPENDENCY_MISSING');
       try{await askRole(r,[...new Set([...deps,...external])]);}
       catch(error){
        const code=error instanceof Error?error.message:'';
        d.roleErrors[r as z.infer<typeof role>]=code==='NODE_AGENT_TASK_CONTEXT_BUDGET'?'CONTEXT_BUDGET':
         code==='NODE_AGENT_TASK_GEOMETRY_FAILED'?'GEOMETRY_FAILED':code==='NODE_AGENT_TASK_TOOL_BUDGET'?'TOOL_BUDGET':'ROLE_FAILED';
        await ctx.persist();throw error;
       }
      }});
    if(Object.values(result).some(status=>status!=='succeeded')){
     ctx.task.status='needs_attention';ctx.task.message='部分角色会话失败或依赖被阻塞，已保留成功分支，请定向返工。';return true;
    }
    ctx.reserveTool();await adapter.execute(ctx,'studio_creative_assemble',{data:'{}'},signal,{modelRound:0});
    if(ctx.input.approvedPreview){ctx.reserveTool();await adapter.execute(ctx,'studio_creative_preview',{data:'{}'},signal,{modelRound:0});}
    signal.throwIfAborted();ctx.task.status='needs_attention';ctx.task.message='角色会话制作已保存，待真实小样与人工审片。';return true;
   }
   if(!ctx.input.localPlan)return false;
   if(ctx.task.policy.maxToolCalls<5)fail('TOOL_BUDGET');
   if(ctx.input.localPlan.branches.some(b=>b.source!=='manual'))fail('INVALID_TARGET');
   const signal=ctx.controller.signal;
   const localCall=(name:string,data:string)=>{
    ctx.reserveTool();
    return adapter.execute(ctx,name,{data},signal,{modelRound:0});
   };
   if(!ctx.task.dossier.parent)await localCall('studio_creative_direct',JSON.stringify(ctx.input.localPlan.direction));
   else if(sceneReviewCanonical(ctx.task.dossier.direction)!==sceneReviewCanonical(ctx.input.localPlan.direction))fail('LOCKED_DIRECTION');
   const result=await localCall('studio_creative_produce',JSON.stringify({branches:ctx.input.localPlan.branches})) as {failedRoles:string[]};
   if(result.failedRoles.length){ctx.task.status='needs_attention';ctx.task.message='局部分支制作失败，已保留成功分支。';return true;}
   await localCall('studio_creative_assemble','{}');
   if(ctx.input.approvedPreview){await localCall('studio_creative_preview','{}');}
   ctx.controller.signal.throwIfAborted();
   ctx.task.status='needs_attention';ctx.task.message=ctx.task.dossier.sample?.status==='failed'?'本机小样失败，已保留制作分支，未自动重提。':'人工声明式输入已制作，待小样或人工审阅。未调用模型。';return true;
  },
  async recover(task){
   delete task.dossier.pixelChecks;delete task.dossier.pixelCheckFailures;
   if(task.dossier.visualReview){delete task.dossier.visualReview;task.dossier.visualReviewUnavailable=true;}
   // A journal is not an authenticated model receipt. Never restore an opinion
   // from it or replay a paid review automatically; images are rechecked below.
   if(task.dossier.sample){
    const original=await options.production.get({projectId:task.projectId,id:task.dossier.sample.id});
    if(original){
     const root='/api/jarvis/blender-production/'+encodeURIComponent(task.projectId)+'/'+encodeURIComponent(original.id)+'/';
     task.dossier.sample={id:original.id,status:original.status,
      ...(original.artifacts?.png?{png:root+'preview.png'}:{}),...(original.artifacts?.blend?{blend:root+'project.blend'}:{}),...(original.artifacts?.frames?{frames:original.artifacts.frames.map(f=>({...f,png:root+(f.frame===1?'preview.png':`preview-${String(f.frame).padStart(4,'0')}.png`)}))}:{})};
     if(original.status==='succeeded'&&options.production.inspectPreviewPixels){
      task.dossier.pixelChecks=[];task.dossier.pixelCheckFailures=[];
      for(const frame of original.artifacts?.frames?.map(f=>f.frame)??[1]){
       try{task.dossier.pixelChecks.push(await options.production.inspectPreviewPixels({projectId:task.projectId,id:original.id,frame}));}
       catch{task.dossier.pixelCheckFailures.push({frame,code:'PREVIEW_CHECK_UNAVAILABLE'});}
      }
     }
    }
   }
   if(task.status==='running'){task.status='needs_attention';task.message='中断后只恢复记录，请核对原小样任务，不自动重提。';}
  },
 };
 return adapter;
}

export const creativeReviewSchema=z.object({
 projectId:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/),nodeId:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/),
 taskId:z.string().uuid(),baseRevision:z.string().min(1).max(200),seenImage:z.literal(true),imageDigest:z.string().regex(/^[a-f0-9]{64}$/),
 accepted:z.boolean(),note:text,objectNames:z.array(z.string().max(100)).max(32),
 frames:z.array(z.number().int().min(1).max(240)).max(12)
}).strict();
export type CreativeReview=z.infer<typeof creativeReviewSchema>;
export async function recordCreativeReview(input:CreativeReview,options:{
 verifyPreview?(input:{projectId:string;id:string;frame?:number},plan:import('@jarvis/runtime/videoStudio/browser').WebModelingPlan):Promise<{ownerTaskId?:string;projectId:string;nodeId:string;id:string;planKey:string;pngDigest:string;frame?:number;cameraKey?:string}>;
 getTask(input:{projectId:string;nodeId:string;taskId:string}):Promise<import('./nodeAgentTaskTypes').NodeAgentTask|undefined>;
 getProject(id:string):Promise<import('../../projectDatabase').StoredStudioProject|undefined>;
 saveProject(input:import('../../projectDatabase').SaveStoredProjectInput):Promise<import('../../projectDatabase').StoredStudioProject>;
}){
 const i=creativeReviewSchema.parse(input),raw=await options.getTask({projectId:i.projectId,nodeId:i.nodeId,taskId:i.taskId}),task=creativeTaskSchema.parse(raw);
 if(task.id!==i.taskId||task.projectId!==i.projectId||task.nodeId!==i.nodeId)fail('INVALID_TARGET');
 if(task.status==='running'||task.settling||task.dossier.sample?.status!=='succeeded')fail('REVIEW_NOT_READY');
 const stored=await options.getProject(i.projectId);
 if(!stored||stored.project.headRevision!==i.baseRevision)fail('STALE');
 const node=stored!.project.graph.nodes.find(n=>n.id===i.nodeId);if(!node)fail('INVALID_TARGET');
 const plan=webModelingPlanSchema.parse(node!.params.modelingPlan);
 if(i.objectNames.some(name=>!plan.objects.some(o=>o.name===name&&!o.hidden))||i.frames.some(f=>f>(plan.durationSeconds??4)*24))fail('INVALID_REVIEW_LOCATION');
 if(task.dossier.pixelCheckFailures?.some(f=>i.frames.includes(f.frame)))fail('REVIEW_CHECK_UNAVAILABLE');
 if(!options.verifyPreview)fail('REVIEW_EVIDENCE_REQUIRED');
 if(task.dossier.sample?.frames&&(i.frames.length!==1||!task.dossier.sample.frames.some(f=>f.frame===i.frames[0])))fail('INVALID_REVIEW_LOCATION');
 const proof=await options.verifyPreview!({projectId:i.projectId,id:task.dossier.sample!.id,...(i.frames.length?{frame:i.frames[0]}:{})},plan);
 if(task.dossier.sample?.frames&&proof.frame!==i.frames[0])fail('INVALID_REVIEW_LOCATION');
 if(i.frames.length>1||i.frames.length&&proof.frame!==undefined&&proof.frame!==i.frames[0])fail('INVALID_REVIEW_LOCATION');
 if(proof.ownerTaskId!==i.taskId||proof.id!==task.dossier.sample!.id||proof.projectId!==i.projectId||proof.nodeId!==i.nodeId
  ||proof.planKey!==planBinding(plan)||proof.pngDigest!==i.imageDigest)fail('REVIEW_EVIDENCE_CHANGED');
 const review={source:'human' as const,accepted:i.accepted,note:i.note,objectNames:i.objectNames,frames:i.frames,
  imageDigest:proof.pngDigest,planKey:proof.planKey,taskId:i.taskId,sampleId:task.dossier.sample!.id,at:new Date().toISOString()};
 const priorReviews=Array.isArray(node!.params.creativeReviewHistory)?node!.params.creativeReviewHistory:[];
 const project=applyProjectPatch(stored!.project,{baseRevision:i.baseRevision,summary:'人工审阅创作小样',
  operations:[{type:'setNodeParams',nodeId:i.nodeId,params:{...node!.params,...(node!.params.creativeReview?{creativeReviewHistory:[...priorReviews,node!.params.creativeReview].slice(-32)}:{}),creativeReview:review}}]},
  createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:randomUUID(),now:review.at}).project;
 const saved=await options.saveProject({project,expectedVersion:stored!.version});
 return {review,baseRevision:saved.project.headRevision};
}
