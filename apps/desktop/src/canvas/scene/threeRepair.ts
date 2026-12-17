import {z} from 'zod';
import {threeSceneSchema,type ThreeScenePlan,type ProjectPatchProposal} from '@jarvis/runtime/videoStudio/browser';

const edits=z.object({edits:z.array(z.object({oldText:z.string().min(1),newText:z.string()}).strict()).min(1).max(12)}).strict();
export function repairThreeSource(plan:ThreeScenePlan,response:string):ThreeScenePlan{
  const patch=edits.parse(JSON.parse(response.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\s*\x60\x60\x60$/,'')));
  let script=plan.script;
  for(const {oldText,newText} of patch.edits){
    const index=script.indexOf(oldText);
    if(index<0||index!==script.lastIndexOf(oldText))throw Error('ambiguous edit');
    script=script.slice(0,index)+newText+script.slice(index+oldText.length);
  }
  if(script===plan.script)throw Error('unchanged source');
  return threeSceneSchema.parse({...plan,script});
}

export async function checkThreeDrafts(proposal:ProjectPatchProposal,check:(plan:ThreeScenePlan)=>Promise<ThreeScenePlan>){
  let tested=0,repaired=0;
  for(const op of proposal.operations){
    const params=op.type==='addNode'&&op.node.capabilityId==='model.generate'?op.node.params:op.type==='setNodeParams'?op.params:undefined;
    if(!params?.modelingPlan)continue;
    const parsed=threeSceneSchema.safeParse(params.modelingPlan);
    if(!parsed.success)continue;
    const checked=await check(parsed.data);
    tested++;
    if(checked.script!==parsed.data.script){
      params.modelingPlan=JSON.parse(JSON.stringify(checked));
      repaired++;
    }
  }
  if(!tested)return false;
  proposal.summary='Three.js '+(repaired?'已自动修复并':'')+'通过首、中、末三帧试渲，待审阅';
  proposal.missingInputs=[...(proposal.missingInputs??[]).filter(note=>!note.startsWith('Three.js 源码尚未运行')),'已验证三帧可渲染，尚未验收全片画面或导出 MP4。'];
  return true;
}
