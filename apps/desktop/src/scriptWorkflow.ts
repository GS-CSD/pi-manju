import { createHash } from "node:crypto";
import { z } from "zod";
import { separateCamera,descriptionField,portraitDraft, formatShotTable,planShotImages,shotRowParams,applyProjectPatch, createVideoStudioCapabilityRegistry, type ProjectOperation, type ProjectPatchProposal, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioPatchProposal } from "@jarvis/runtime/videoStudio";
import { scriptSource, validateScriptAnalysis } from "./scriptAnalysis";
const planSchema=z.object({analysis:z.unknown(),shots:z.array(z.preprocess(descriptionField('shotDescription'),z.object({characters:z.array(z.string().trim().min(1).max(200)).max(30).optional(),title:z.string().min(1).max(200),motion:z.string().trim().max(2000).optional(),action:z.string().trim().max(2000).optional(),description:z.string().min(1).max(2000),dialogue:z.string().max(2000),duration:z.number().int().min(2).max(15),lineStart:z.number().int().min(1),lineEnd:z.number().int().min(1),quote:z.string().min(1).max(1500)}).strict())).min(1),musicPrompt:z.string().max(2000)}).strict();
/** Pure compiler: source evidence -> connected review-only graph, never provider execution. */
export function buildScriptWorkflow(project:VideoProject,nodeId:string,selectedNodeId:string|undefined,value:unknown,sourceRequest:string):ProjectPatchProposal {
 const source=scriptSource(project,nodeId,selectedNodeId);
 const validated=validateScriptAnalysis(project,nodeId,selectedNodeId,z.object({analysis:z.unknown()}).parse(value).analysis);
 const rangeStart=validated.report.coveredLineStart,rangeEnd=validated.report.coveredLineEnd;
 const partial=validated.report.scope!=="full";
 const prefix='scriptflow_'+createHash('sha256').update(project.id+project.headRevision+source.hash+JSON.stringify(value)).digest('hex').slice(0,16);
 if(project.graph.nodes.some(n=>n.id.startsWith(prefix+'_')))throw Error("该草案已存在。");
 const ops:ProjectOperation[]=[{type:'setBrief',sourceRequest,brief:{...structuredClone(project.brief),objective:project.brief.objective??'基于指定原剧本规划整套制作流程',constraints:project.brief.constraints??[],acceptanceCriteria:project.brief.acceptanceCriteria??[],characterCards:project.brief.characterCards??[],sceneCards:project.brief.sceneCards??[]}}];const ids:string[]=[];
 // The agent tool may return analysis alone. Never materialize speculative
 // shots from a script that still needs its character images.
 if(validated.report.characters.length){
   const cast=validated.report.characters.map(c=>({name:c.label,description:c.description||c.label,
     visual:c.visual||'外观待定',source:c.evidence.quote,shots:[]}));
   if(new Set(cast.map(c=>c.name)).size!==cast.length)throw Error('角色卡名称重复，请先合并同一角色。');
   const original=project.graph.nodes.find(n=>n.id===nodeId)!;
   let serial=0;
   const proposal=portraitDraft(project,source.lines.slice(rangeStart-1,rangeEnd).join('\n'),
     !partial&&original.capabilityId==='script.write'?nodeId:undefined,sourceRequest,cast,kind=>prefix+'_'+kind+'_'+ ++serial);
   proposal.operations.unshift(ops[0]);
   if(partial)proposal.summary='分批工作流 · 原文'+rangeStart+'–'+rangeEnd+'行（非全剧完成）。'+proposal.summary;
   if(Buffer.byteLength(JSON.stringify(proposal))>45_000)throw Error('角色卡草案过长，请按章节规划。');
   parseVideoStudioPatchProposal(JSON.stringify(proposal),{expectedBaseRevision:project.headRevision,expectedRequest:sourceRequest});
   applyProjectPatch(project,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:project.headRevision+'_preview',now:project.updatedAt});
   return proposal;
 }
 const plan=planSchema.parse(value);
 if(plan.shots.some(s=>s.characters?.length))throw Error('分镜引用了未定义的角色卡。');
 for(const shot of plan.shots)if(shot.lineStart<rangeStart||shot.lineEnd<shot.lineStart||shot.lineEnd>rangeEnd||!source.lines.slice(shot.lineStart-1,shot.lineEnd).join('\n').includes(shot.quote))throw Error("镜头来源与原文不符。");
 for(const shot of plan.shots)if(shot.dialogue.trim()&&!source.lines.slice(shot.lineStart-1,shot.lineEnd).join('\n').includes(shot.dialogue.trim()))throw Error("对白不在镜头引用原文范围内，请勿改写后作为原文配音。");
 const uncovered=source.lines.flatMap((line,index)=>index+1>=rangeStart&&index+1<=rangeEnd&&line.trim()&&!plan.shots.some(shot=>shot.lineStart<=index+1&&shot.lineEnd>=index+1)?[index+1]:[]);
 if(uncovered.length)throw Error(`整体镜头计划遗漏原文行：${uncovered.slice(0,20).join('、')}。请覆盖全文或明确按章节规划。`);
 const x=Math.max(0,...project.graph.nodes.map(n=>n.position.x+440));
 const node=(key:string,capabilityId:string,title:string,params:StudioNode['params']={})=>{const id=prefix+'_'+key;ids.push(id);const manual=createVideoStudioCapabilityRegistry().get(capabilityId)?.manual;ops.push({type:'addNode',node:{id,title,...(manual?{description:manual.purpose}:{}),capabilityId,capabilityVersion:'1',position:{x:x+(ids.length-1)*440,y:100},inputs:{},params,approval:'required',status:'draft',outputAssetIds:[]}});return id};
 const edge=(from:string,sourcePortId:string,to:string,targetPortId:string)=>ops.push({type:'connectPorts',edge:{id:prefix+'_e'+ops.length,sourceNodeId:from,sourcePortId,targetNodeId:to,targetPortId}});
 const brief=node('brief','brief.input','制作需求',{prompt:project.brief.prompt});
 const script=node('script','script.write','原剧本 · 保留原文',{prompt:'保留以下原文范围，不新增情节：\n'+source.lines.slice(rangeStart-1,rangeEnd).join('\n'),sourceNodeId:nodeId,sourceHash:source.hash,sourceLineStart:rangeStart,sourceLineEnd:rangeEnd,partialWorkflow:partial});edge(brief,'brief',script,'brief');
 const scenes=node('scenes','scene.design','场景设定',{prompt:JSON.stringify(validated.report.scenes)});edge(brief,'brief',scenes,'brief');
 const table={shared:'',rows:plan.shots.map(s=>({...separateCamera(s.description,s.motion??''),duration:s.duration,action:[s.action,s.dialogue].filter(Boolean).join('\n'),framing:'',analysis:s.title,source:s.quote}))};
 const storyboard=node('storyboard','storyboard.plan','整体分镜计划',{shotScriptId:script,prompt:formatShotTable(table),scriptAnalysis:JSON.parse(JSON.stringify(validated.report)),sourceHash:source.hash});edge(scenes,'card',storyboard,'sceneCards');
 const stills=planShotImages(storyboard,table,'all');
 const position=(id:string,left:number,top:number)=>{
   for(const op of ops)if(op.type==='addNode'&&op.node.id===id)op.node.position={x:x+left,y:top};
 };
 position(script,460,100);position(scenes,460,540);position(storyboard,1900,100);
 const existingTimeline=project.graph.nodes.find(item=>item.capabilityId==='timeline.compose');
 const timeline=existingTimeline?.id??node('timeline','timeline.compose','剪辑 · 点击进入工作台',{note:'点击打开统一剪辑工作台，编排素材、预览并导出MP4。'});
 if(existingTimeline)ids.push(existingTimeline.id);else position(timeline,3720,100);
 plan.shots.forEach((s,i)=>{const shotId=`${prefix}_shot_${String(i+1).padStart(3,'0')}`,prevShotId=i?`${prefix}_shot_${String(i).padStart(3,'0')}`:undefined,nextShotId=i<plan.shots.length-1?`${prefix}_shot_${String(i+2).padStart(3,'0')}`:undefined;const continuity={shotId,sequence:i+1,...(prevShotId?{prevShotId}:{}),...(nextShotId?{nextShotId}:{}),relation:i?'continuation':'opening',continuityPrompt:i?'承接上一镜的动作、光线和主体位置':'建立全片一致的角色和场景基准'};const sequence=i+1,top=i*840+100,label='镜 '+String(sequence).padStart(2,'0');
 const text=node('text'+i,'storyboard.text',label+' · 文本',{boardId:storyboard,sequence,prompt:table.rows[i].description});
 const image=node('image'+i,'image.generate',s.title+' · 参考图',{prompt:stills[i].prompt,timedShot:stills[i].shot});
 const child=node('child'+i,'storyboard.shot',label+' · 分镜',shotRowParams(storyboard,sequence,table.rows[i]));
 position(text,940,top);position(image,940,top+420);position(child,1420,top+210);
 edge(script,'script',text,'script');edge(script,'script',image,'prompt');
 edge(text,'text',child,'text');edge(image,'image',child,'image');edge(child,'shot',storyboard,'shots');
 edge(scenes,'card',image,'sceneCards');const video=node('video'+i,'video.generate',s.title+' · 视频',{prompt:[table.rows[i].description,s.action,table.rows[i].motion&&'运镜：'+table.rows[i].motion].filter(Boolean).join('\n'),duration:s.duration,scriptEvidence:{sourceNodeId:nodeId,sourceHash:source.hash,lineStart:s.lineStart,lineEnd:s.lineEnd,quote:s.quote},continuity});position(video,2780,top);edge(image,'image',video,'image');edge(storyboard,'storyboard',video,'prompt');if(i){const prevVideo=`${prefix}_video${i-1}`;edge(prevVideo,'video',video,'video');}edge(video,'video',timeline,'media');const quality=node('quality'+i,'quality.evaluate',s.title+' · 质量检查');position(quality,3240,top);edge(video,'video',quality,'asset');if(s.dialogue.trim()){const voice=node('voice'+i,'audio.tts',s.title+' · 配音',{prompt:s.dialogue});const dialogue=node('dialogue'+i,'brief.input',s.title+' · 原文对白',{prompt:s.dialogue});position(dialogue,2320,top+420);position(voice,2780,top+420);edge(dialogue,'brief',voice,'text');edge(voice,'audio',timeline,'media');}});
 if(plan.musicPrompt.trim()){const music=node('music','audio.music','配乐意图',{prompt:plan.musicPrompt});const musicBrief=node('musicbrief','brief.input','配乐需求',{prompt:plan.musicPrompt});edge(musicBrief,'brief',music,'prompt');edge(music,'audio',timeline,'media');}
 const proposal={baseRevision:project.headRevision,summary:`${partial?`分批工作流 · 原文${rangeStart}–${rangeEnd}行（非全剧完成）`:"整体工作流草案"} · ${plan.shots.length}镜；仅规划，不执行`,operations:ops,affectedNodeIds:ids,missingInputs:[...(partial?[`仅覆盖原文${rangeStart}–${rangeEnd}行／全文${source.lines.length}行；其余范围仍待规划，不是全剧完成`]:[]),'各生成节点需选择并验证模型、额度和输入兼容性','角色造型、音色、配乐及分镜仍需人工审核','素材生成后需应用真实结果、编排真实时间线并执行导出检查','质量节点不等于已验收，返修须用户批准；不自动循环重试']};
 if(Buffer.byteLength(JSON.stringify(proposal))>45_000)throw Error("整体草案超过当前工具返回上限；请减少冗长描述或按明确章节规划，不能声称已返回完整草案。");
 parseVideoStudioPatchProposal(JSON.stringify(proposal),{expectedBaseRevision:project.headRevision,expectedRequest:sourceRequest});
 applyProjectPatch(project,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:project.headRevision+'_workflow_check',now:project.updatedAt});return proposal;
}
