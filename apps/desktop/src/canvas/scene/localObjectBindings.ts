import type {WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {subjectOccurrences,subjectMentions,explicitObjectIds,type ModelSubject} from './modelSubjects';
import type {localSceneIntent} from './localSceneIntent';
type Binding=NonNullable<WebModelingPlan['objectBindings']>[number];
export function originalPrompt(request:string,mentionStart:number,mentionEnd:number,role:Binding['prompts'][number]['role']){
 const before=request.slice(0,mentionStart),start=Math.max(...[',','，',';','；','。','.','!','！','?','？','\n'].map(c=>before.lastIndexOf(c)))+1;
 const suffix=request.slice(mentionEnd),stop=suffix.search(/[,，;；。.!！？?\n]/),end=stop<0?request.length:mentionEnd+stop;
 return {request,start,end,mentionStart,mentionEnd,role};
}
/** Members point back through this index; locked mesh/material records stay byte-identical. */
export function bindingForMember(plan:WebModelingPlan,name:string){return plan.objectBindings?.find(b=>b.memberNames.includes(name));}
export function resolveObjectBindings(request:string,base:WebModelingPlan,intent:ReturnType<typeof localSceneIntent>){
 const fail=():never=>{throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');};
 const bindings:Binding[]=structuredClone(base.objectBindings??[]),selection=new Map<ModelSubject,Binding>(),created=new Map<ModelSubject,Binding>(),mentions=new Map<number,Binding>(),actionTargets=new Map<ModelSubject,string>();
 for(const id of explicitObjectIds(request))if(!base.objectBindings?.some(b=>b.id===id[0]))fail();
 const allocate=(kind:string)=>{let n=1;while(bindings.some(b=>b.id===`object-${kind}-${n}`))n++;return `object-${kind}-${n}`;};
 const groups=new Map<string,typeof base.objects>();
 for(const o of base.objects){const group=o.bodyGroup??o.name;groups.set(group,[...groups.get(group)??[],o]);}
 for(const objects of base.objectBindings===undefined?groups.values():[]){
  if(objects.some(o=>bindings.some(b=>b.memberNames.includes(o.name))))continue;
  const kinds=[...new Set(objects.flatMap(o=>subjectMentions(o.prompt?.match(/^(?:local|cc0)-subject:([^;]+)/)?.[1]??o.name)))];
  for(const kind of kinds){const members=kinds.length===1?objects:objects.filter(o=>subjectMentions(o.name).length===1&&subjectMentions(o.name)[0]===kind);if(members.length)bindings.push({id:allocate(kind),kind,memberNames:members.map(o=>o.name),prompts:[]});}
 }
 const occurrences=subjectOccurrences(request,bindings);
 for(const [i,o]of occurrences.entries()){
  const prefix=request.slice(occurrences[i-1]?.end??0,o.start),candidates=bindings.filter(b=>b.kind===o.kind);
  const ordinal=/(?:第([一二三四五六七八九十]|\d+)(?:只|个|位)?|\b(first|second|third|fourth|\d+(?:st|nd|rd|th)))\s*$/i.exec(prefix);
  const ordinalIndex=ordinal?(ordinal[1]?(/^\d+$/.test(ordinal[1])?Number(ordinal[1]):'一二三四五六七八九十'.indexOf(ordinal[1])+1):({'first':1,'second':2,'third':3,'fourth':4}[ordinal[2].toLowerCase()]??parseInt(ordinal[2])))-1:undefined;
  const byId=candidates.filter(b=>prefix.includes(b.id));
  const explicitNew=!intent.references.has(o.start)&&intent.adds.has(o.kind);
  let binding:Binding|undefined;
  const previous=occurrences[i-1],alias=previous?.kind===o.kind&&/^\s*$/.test(prefix)&&/^(?:adult|human)$/i.test(previous.word);
  if(o.instanceId){binding=bindings.find(b=>b.id===o.instanceId&&b.kind===o.kind);if(!binding)fail();}
  else if(alias)binding=mentions.get(previous.start);
  else if(explicitNew){if(created.has(o.kind))fail();binding={id:allocate(o.kind),kind:o.kind,memberNames:[],prompts:[]};bindings.push(binding);created.set(o.kind,binding);}
  else if(ordinalIndex!==undefined)binding=candidates[ordinalIndex];
  else if(byId.length===1)binding=byId[0];
  else if(intent.references.has(o.start)&&occurrences.slice(0,i).some(p=>p.kind===o.kind))binding=mentions.get(occurrences.slice(0,i).filter(p=>p.kind===o.kind).at(-1)!.start);
  else if(candidates.length===1)binding=candidates[0];
  else if(candidates.length>1)fail();
  else {if(intent.keeps.has(o.kind)||(base.objects.length&&intent.controls.has(o.kind)&&!intent.adds.has(o.kind)))fail();binding={id:allocate(o.kind),kind:o.kind,memberNames:[],prompts:[]};bindings.push(binding);created.set(o.kind,binding);}
  if(!binding)fail();
  // Multiple aliases in one noun phrase describe the same instance.
  mentions.set(o.start,binding!);
  const {start,end}=originalPrompt(request,o.start,o.end,'reference');
  // Keep the history bounded without eventually making an otherwise editable
  // object unusable. The original creation trace remains alongside recent edits.
  if(binding!.prompts.length>=16)binding!.prompts.splice(1,1);
  binding!.prompts.push({request,start,end,mentionStart:o.start,mentionEnd:o.end,role:created.get(o.kind)===binding&&!intent.references.has(o.start)?'new':intent.controls.has(o.kind)&&/悬浮|旋转|接地|float|rotat|ground/i.test(request.slice(start,end))?'edit':'reference'});
  if(intent.controls.has(o.kind)&&/悬浮|漂浮|浮空|旋转|转一圈|转台|接地|落地|贴地|地面|float|levitat|rotat|ground/i.test(request.slice(start,end))){
   const prior=actionTargets.get(o.kind);
   // This finite editor supports one explicitly addressed instance of each
   // kind per operation. Never collapse distinct targets to the last mention.
   if(prior&&prior!==binding!.id)fail();
   actionTargets.set(o.kind,binding!.id);
  }
  const selected=selection.get(o.kind);
  if(intent.controls.has(o.kind)&&selected&&selected.id!==binding!.id&&intent.references.has(o.start)){
   // A later explicit action can target one different existing instance, but
   // two separately targeted actions of the same kind need clarification.
   const clause=request.slice(start,end);if(!/悬浮|旋转|接地|float|rotat|ground/i.test(clause))continue;
  }
  selection.set(o.kind,binding!);
 }
 for(const [kind,id]of actionTargets)selection.set(kind,bindings.find(b=>b.id===id)!);
 for(const [kind,b]of created)if(intent.controls.has(kind)&&selection.get(kind)?.id!==b.id)fail();
 return{bindings,selection,created,mentions,finish(plan:WebModelingPlan,targets:Map<ModelSubject,WebModelingPlan['objects']>){
  for(const [kind,objects]of targets){const b=selection.get(kind);if(!b)fail();if(!b!.memberNames.length)b!.memberNames=objects.map(o=>o.name);}
  plan.objectBindings=bindings;
  if(intent.spatial){const subject=selection.get(intent.spatial.subject)!,anchor=mentions.get(intent.spatial.reference)!;if(!subject||!anchor||subject.id===anchor.id)fail();const r={subjectId:subject.id,relation:intent.spatial.side<0?'leftOf' as const:'rightOf' as const,referenceId:anchor.id};plan.objectRelations=[...(plan.objectRelations??[]).filter(x=>x.subjectId!==r.subjectId),r];}
  return plan;
 }};
}
