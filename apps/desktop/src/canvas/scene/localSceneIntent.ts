import {subjectOccurrences as occurrencesOf,type ModelSubject} from './modelSubjects';
import {modelMotionIntent} from './modelMotionIntent';
/** Finite object-scoped instructions. Unsupported scopes stop before asset I/O. */
export function localSceneIntent(request:string,bindings:readonly {id:string;kind:string}[] = []){
 const subjectOccurrences=(text:string)=>occurrencesOf(text,bindings);
 const fail=():never=>{throw Error('NODE_AGENT_TASK_MODEL_OBJECTS_CLARIFY');};
 modelMotionIntent(request,true);
 const occurrences=subjectOccurrences(request),kinds=[...new Set(occurrences.map(x=>x.kind))];
 const controls=new Map<ModelSubject,ReturnType<typeof modelMotionIntent>&{height:'unspecified'|'keep'|'float'|'ground'}>(),adds=new Set<ModelSubject>(),keeps=new Set<ModelSubject>(),references=new Set<number>();
 let operation:'keep'|'add'|undefined;
 for(const [i,o]of occurrences.entries()){
  const prefix=request.slice(occurrences[i-1]?.end??0,o.start);
  if(/[,，;；。.!！？?\n]/.test(prefix))operation=undefined;
  const verbs=[...prefix.matchAll(/保留|\bkeep\b|添加|增加|追加|新增|再添|再加|再放|另(?:加|添|放)|(?:加|添)(?=\s*(?:一|另))|另(?:外)?一|\b(?:add|append|another|additional)\b/gi)];
  if(verbs.length)operation=/保留|keep/i.test(verbs.at(-1)![0])?'keep':'add';
  if(operation==='keep'){references.add(o.start);keeps.add(o.kind);}
  if(operation==='add')adds.add(o.kind);
 }
 for(const clause of request.split(/[,，;；。.!！？?\n]/)){
  if(!/悬浮|漂浮|浮空|旋转|转一圈|转台|接地|落地|贴地|地面|\b(?:float\w*|levitat\w*|rotat\w*|turntable|ground\w*)\b/i.test(clause))continue;
  const targets=[...new Set(subjectOccurrences(clause).map(x=>x.kind))];
  if(!targets.length){if(kinds.length!==1)fail();targets.push(kinds[0]);}
  if(targets.length>1&&!/都|全部|均|\b(?:both|all)\b/i.test(clause))fail();
  const parsed=modelMotionIntent(clause);
  const explicitHeight=/悬浮|漂浮|浮空|接地|落地|贴地|地面|\b(?:float\w*|levitat\w*|ground\w*)\b/i.test(clause);
  const height: 'unspecified'|'keep'|'float'|'ground'=!explicitHeight?'unspecified':/保持|\bkeep\b/i.test(clause)?'keep':parsed.floating?'float':'ground';
  const intent={...parsed,height};
  for(const kind of targets){const prior=controls.get(kind);if(prior&&JSON.stringify(prior)!==JSON.stringify(intent))throw Error('MODEL_MOTION_INTENT_AMBIGUOUS');controls.set(kind,intent);}
 }
 const spatial=occurrences.flatMap((a,i)=>{
  const b=occurrences[i+1];if(!b||a.kind===b.kind)return[];
  const between=request.slice(a.end,b.start),after=request.slice(b.end).split(/[,，;；。.!！？?\n]/)[0];
  const directional=between+after;
  if((/左|\bleft\b/i.test(directional)&&/右|\bright\b/i.test(directional))||(/左|右|\b(?:left|right)\b/i.test(directional)&&/不要|禁止|别|\b(?:not|never|don't)\b/i.test(request.split(/[,，;；。.!！？?\n]/).find(c=>c.includes(a.word)&&c.includes(b.word))??'')))fail();
  if(/左(?:边|侧)?|右(?:边|侧)?/.test(between))return[{subject:b.kind,anchor:a.kind,reference:a.start,side:/左/.test(between)?-1:1}];
  if(/左(?:边|侧)?|右(?:边|侧)?/.test(after)&&/放|置|在|到/.test(between))return[{subject:a.kind,anchor:b.kind,reference:b.start,side:/左/.test(after)?-1:1}];
  if(/\b(?:left|right)\s+of\b/i.test(between))return[{subject:a.kind,anchor:b.kind,reference:b.start,side:/left/i.test(between)?-1:1}];
  return[];
 });
 if(spatial.length>1||(/左|右|\b(?:left|right)\b/i.test(request)&&!spatial.length))fail();
 // Exempt only a concrete reference occurrence, never the whole category.
 for(const o of occurrences){
  if(spatial[0]?.reference===o.start){references.add(o.start);continue;}
  const earlier=occurrences.some(p=>p.kind===o.kind&&p.start<o.start);
  if(!earlier)continue;
  const prefix=request.slice(occurrences.filter(p=>p.end<=o.start).at(-1)?.end??0,o.start);
  const counted=/另|[一二两三四五六七八九十\d](?:个|只|位)|\b(?:a|an|one|another|two)\s*$/i.test(prefix);
  if(counted)continue;
  const clause=request.split(/[,，;；。.!！？?\n]/).find(c=>{const start=request.indexOf(c);return start<=o.start&&start+c.length>=o.end;})??'';
  if(controls.has(o.kind)&&subjectOccurrences(clause).filter(p=>p.kind===o.kind).length===1)references.add(o.start);
 }
 return{controls,adds,keeps,references,spatial:spatial[0]};
}
