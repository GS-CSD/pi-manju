import { z } from "zod";
import type { JsonObject, VideoProject } from "./model";
import type { ProjectPatchProposal } from "./patch";
import { collectDescendantNodeIds } from "./graph";
export const directorMethods = [
  { id: "narrative", title: "叙事短片", guidance: "每镜聚焦一个叙事信息；建立空间关系、动作承接与情绪转折，避免无意义跳轴。" },
  { id: "product", title: "产品广告", guidance: "每镜突出一个产品卖点，明确主体、材质、光线与使用动作；保持品牌和产品形态不变。" },
  { id: "dialogue", title: "人物对白", guidance: "建立人物视线与正反打关系；标注说话人与停顿，保持角色造型、位置和声音一致。" },
] as const;
const text = z.string().trim().max(2000);
export const directorShotSchema = z.object({
  title: z.string().trim().min(1).max(200), duration: z.number().int().min(2).max(15),
  framing: text, action: z.string().trim().min(1).max(4000), camera: text, sound: text,
  characters: text, scene: text, referenceAssetIds: z.array(z.string().min(1).max(200)).max(9),
  sourceAssetId: z.string().max(200).optional(), sourceIn: z.number().finite().min(0).optional(), sourceOut: z.number().finite().min(0).optional(),
}).strict().superRefine((shot, context) => {
  const hasSource = !!shot.sourceAssetId;
  if (hasSource !== (shot.sourceIn !== undefined && shot.sourceOut !== undefined) || !hasSource && (shot.sourceIn !== undefined || shot.sourceOut !== undefined)) context.addIssue({code:"custom",message:"来源素材和起止时间必须成组填写。"});
  if (hasSource && shot.sourceOut! <= shot.sourceIn!) context.addIssue({code:"custom",message:"来源结束时间必须晚于起点。"});
});
export type DirectorShot = z.infer<typeof directorShotSchema>;
export function directorShotPrompt(shotInput: DirectorShot, guidance: string): string {
  const s=directorShotSchema.parse(shotInput);
  if (!guidance.trim() || guidance.length>4000) throw Error("导演方法不能为空且不得超过4000字。");
  return [`导演方法：${guidance.trim()}`,`镜头：${s.title}`,`时长：${s.duration}秒`,s.framing&&`景别/构图：${s.framing}`,`画面/动作：${s.action}`,s.camera&&`运镜：${s.camera}`,s.characters&&`角色一致性：${s.characters}`,s.scene&&`场景一致性：${s.scene}`,s.sound&&`声音意图（不代表当前模型支持声音生成）：${s.sound}`].filter(Boolean).join("\n");
}
export function assertDirectorScope(project: VideoProject, ids: string[]): void {
  for(const id of ids){const n=project.graph.nodes.find(n=>n.id===id);if(!n||n.capabilityId!=="video.generate"||n.jobId)throw Error("只能整理无待核对任务的视频生成节点；请先核对任务。");}
  const affected=new Set([...ids,...collectDescendantNodeIds(project.graph,ids)]);
  if(project.graph.nodes.some(n=>affected.has(n.id)&&["queued","running","retrying"].includes(n.status)))throw Error("选定镜头或下游仍在执行，禁止改动。");
}
export function buildDirectorProposal(project: VideoProject, input: { method: string; shots: DirectorShot[]; targetNodeIds?: string[]; prefix: string }): ProjectPatchProposal {
  if(!/^[\w-]{1,100}$/.test(input.prefix)||!input.shots.length||input.shots.length>24)throw Error("镜头计划支持1–24镜，标识必须有效。");
  const method=z.string().trim().min(1).max(4000).parse(input.method),shots=input.shots.map(s=>directorShotSchema.parse(s));
  const ids=input.targetNodeIds;
  if(ids&&(ids.length!==shots.length||new Set(ids).size!==ids.length))throw Error("整理范围与镜头数量不一致或包含重复节点。");
  if(ids)assertDirectorScope(project,ids);
  const operations:ProjectPatchProposal["operations"]=[];
  shots.forEach((shot,index)=>{
    for(const id of shot.referenceAssetIds){const asset=project.assetIndex[id];if(!asset||asset.kind!=="image")throw Error("参考图必须为本项目已有图片。");}
    if(new Set(shot.referenceAssetIds).size!==shot.referenceAssetIds.length)throw Error("参考图片不能重复。");
    if(shot.sourceAssetId){const asset=project.assetIndex[shot.sourceAssetId];if(!asset||!["video","audio"].includes(asset.kind))throw Error("来源必须为本项目已有音视频。");if(asset.durationSeconds!==undefined&&shot.sourceOut!>asset.durationSeconds)throw Error("来源标注超过已知媒体时长。");}
    const node=ids?project.graph.nodes.find(n=>n.id===ids[index]):undefined;
    if(ids&&(!node||node.capabilityId!=="video.generate"||node.jobId||["running","queued","submitting"].includes(node.status)))throw Error("只能整理无待核对任务的视频生成节点；请先核对任务。");
    const params:JsonObject={...(node?.params??{}),prompt:directorShotPrompt(shot,method),duration:shot.duration,directorShot:JSON.parse(JSON.stringify(shot)),directorMethod:method};
    const nodeId=node?.id??`${input.prefix}_${index+1}`;
    if(!node&&project.graph.nodes.some(n=>n.id===nodeId))throw Error("草案标识已存在，请重新生成预览。");
    if(node)operations.push({type:"setNodeParams",nodeId,params});
    else operations.push({type:"addNode",node:{id:nodeId,title:shot.title,capabilityId:"video.generate",capabilityVersion:"1",position:{x:Math.max(0,...project.graph.nodes.map(n=>n.position.x+440))+index*440,y:100},inputs:{},params,approval:"required",status:"draft",outputAssetIds:[]}});
    if(shot.referenceAssetIds.length)operations.push({type:"setNodeInput",nodeId,portId:"image",bindings:shot.referenceAssetIds.map(assetId=>({kind:"asset" as const,assetId}))});
  });
  return{baseRevision:project.headRevision,summary:`导演镜头草案：${shots.length}镜（仅配置，不执行生成）`,operations};
}
