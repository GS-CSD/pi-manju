import { sceneReviewCanonical, sceneReviewContextKey, sceneReviewPlanKey, modelingScenePlanSchema,
  type ProjectPatchProposal, type VideoProject, type ModelingScenePlan } from '@jarvis/runtime/videoStudio/browser';

export type IterationBase = { projectId:string; nodeId:string; title:string; sequence:number; version:number; plan:ModelingScenePlan; contextKey:string };
export function assertIterationCurrent(project:VideoProject, base:IterationBase) {
  if(project.id!==base.projectId || !project.graph.nodes.some(n=>n.id===base.nodeId && n.capabilityId==='model.generate') ||
    sceneReviewContextKey(project,base.nodeId)!==base.contextKey)throw Error('当前场景或项目版本已变化，请重新选择优化基线。');
}
export function iterationSnapshot(project:VideoProject,base:IterationBase) {
  assertIterationCurrent(project,base);
  const snapshot=structuredClone(project),node=snapshot.graph.nodes.find(n=>n.id===base.nodeId)!;
  node.params.modelingPlan=JSON.parse(JSON.stringify(base.plan));
  delete node.params.modelingIteration;
  node.outputAssetIds=[];node.status="draft";delete node.jobId;delete node.lastSuccessfulHash;
  return snapshot;
}
export function iterationChanges(project:VideoProject,base:IterationBase,proposal:ProjectPatchProposal,request:string) {
  assertIterationCurrent(project,base);
  const ops=proposal.operations.filter(op=>op.type!=='setBrief');
  if(ops.length!==1||ops[0].type!=='setNodeParams'||ops[0].nodeId!==base.nodeId)
    throw Error('版本迭代只允许修改这个建模节点。');
  const {modelingPlan,...rest}=ops[0].params;
  const current=project.graph.nodes.find(n=>n.id===base.nodeId)!;
  const {modelingPlan:currentPlan,modelingIteration:_lineage,...other}=current.params;
  if(Object.keys(rest).length && sceneReviewCanonical(rest)!==sceneReviewCanonical(other))throw Error('方案包含场景以外的参数修改，请重新生成。');
  const plan=modelingScenePlanSchema.parse(modelingPlan);
  const basePlan=base.plan;
  if(plan.version===1&&!plan.objects.some(o=>!o.hidden))throw Error('优化后的版本没有可见对象。');
  const key=sceneReviewPlanKey(plan);
  if(key===sceneReviewPlanKey(base.plan)||key===sceneReviewPlanKey(currentPlan))throw Error('方案与基线或当前场景相同，没有生成新版本。');
  const changes:string[]=[];
  if(plan.version!==1||basePlan.version!==1){
    if(plan.version!==basePlan.version)changes.push('场景格式');
    if(sceneReviewCanonical(plan)!==sceneReviewCanonical(basePlan))changes.push(plan.version===3?'Three.js 场景代码与输出设置':'完整 Blender 场景与输出设置');
    const operations:ProjectPatchProposal['operations']=[{type:'setNodeParams',nodeId:base.nodeId,params:{
      ...current.params,modelingPlan:JSON.parse(JSON.stringify(plan)),modelingIteration:{id:crypto.randomUUID(),baseSequence:base.sequence,request}
    }}];
    return {operations,changes};
  }
  if(sceneReviewCanonical(plan.objects)!==sceneReviewCanonical(basePlan.objects)){
    const remaining=[...basePlan.objects];
    for(const object of plan.objects){
      const at=remaining.findIndex(previous=>previous.name===object.name);
      if(at<0){changes.push(`新增「${object.name}」`);continue;}
      const [previous]=remaining.splice(at,1);
      if(sceneReviewCanonical(previous)===sceneReviewCanonical(object))continue;
      const fields:string[]=[];
      for(const [label,key] of [['形状','shape'],['位置','location'],['尺寸','scale'],['朝向','rotation'],['粗糙度','roughness']] as const){
        if(sceneReviewCanonical(previous[key])!==sceneReviewCanonical(object[key]))fields.push(label);
      }
      if(previous.color!==object.color)fields.push(`颜色 ${previous.color} → ${object.color}`);
      changes.push(`「${object.name}」${fields.join('、')||'属性变化'}`);
    }
    changes.push(...remaining.map(o=>`移除「${o.name}」`));
    if(!changes.length)changes.push('对象顺序');
  }
  for(const [label,keys] of [['机位与运镜',['camera','cameras','activeCameraId']],['主体运动',['objectMotions','events','physics']],['背景',['background']],['输出设置',['durationSeconds','output']],['标题',['title']]] as const){
    if(keys.some(k=>sceneReviewCanonical(plan[k])!==sceneReviewCanonical(basePlan[k])))changes.push(label);
  }
  const operations:ProjectPatchProposal['operations']=[{type:'setNodeParams',nodeId:base.nodeId,params:{
    ...current.params,modelingPlan:JSON.parse(JSON.stringify(plan)),modelingIteration:{id:crypto.randomUUID(),baseSequence:base.sequence,request}
  }}];
  return {operations,changes};
}
