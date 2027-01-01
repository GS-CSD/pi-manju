import {subjectOccurrences as occurrencesOf, type ModelSubject} from './modelSubjects';

// Fold width only for separator matching. Do not normalize the request or its
// nouns: occurrence offsets and clarification text must refer to the original.
const punctuationForms=[...',、&+;。.!?'].flatMap(char=>
 char>='!'&&char<='~'?[char,String.fromCharCode(char.charCodeAt(0)+0xfee0)]:[char]).join('');
const objectSeparators=new RegExp('(?:以及|还有|和|与|及|站在|旁边|身旁|附近|挨着|伴随|['+punctuationForms+']|\\b(?:and|plus|with|beside|alongside|next to|near)\\b)','i');

/** Inventory validation happens before catalogue or geometry work. This finite
 * local path supports one explicit instance per category in a request. It must
 * reject unknown/count-ambiguous clauses rather than save a partial scene. */
export function localObjectRequests(request:string,references:ReadonlySet<number>=new Set(),bindings:readonly {id:string;kind:string}[] = []){
 const subjectOccurrences=(text:string)=>occurrencesOf(text,bindings);
 const occurrences=subjectOccurrences(request),instances:typeof occurrences=[];
 for(const item of occurrences){
  const previous=instances.at(-1);
  // `adult human person` is one noun phrase; a conjunction, article or repeated
  // noun establishes another instance. Do not deduplicate whole categories.
  if(previous?.kind===item.kind&&/^\s*$/.test(request.slice(previous.end,item.start))
    &&/^(?:adult|human)$/i.test(previous.word)&&/^(?:human|person|man|woman|character)s?$/i.test(item.word)){
   previous.end=item.end;previous.word=item.word;
  }else instances.push({...item});
 }
 const issues:{objectName:string;message:string}[]=[];
 const missing=(name:string,message:string)=>issues.push({objectName:name.slice(0,60),message});
 const metadata=(part:string)=>/^(?:(?:使用|采用|use|using|with|under|in|at)\s*)?(?:摄影棚|柔光|照明|灯光|studio\b|soft\s+light|neutral\s+light)/i.test(part)
   ||/^(?:保留(?:现有|已有|全部)?(?:对象|场景)|保持原场景|展示|显示|keep(?: all)? existing (?:objects|scene))[。.!\s]*$/i.test(part)
   ||/^(?:(?:请勿|不要|禁止|不|避免|do not|don't|no)\s*)?(?:悬浮|漂浮|旋转|接地|落地|放在地面|floating|rotate|rotation|on the ground)[\s。.!]*$/i.test(part);
 const markers=[...request.matchAll(/(?:另(?:外)?一?|[一二两三四五六七八九十百几数\d]+)(?:个|位|名|只|把|张|盏|棵|台|件|座|尊|条)|\b(?:a|an|one|another|two|three|four|five|six|seven|eight|nine|ten|several|multiple|\d+)\s+/gi)];
 for(const [i,marker]of markers.entries()){
  if(occurrences.some(o=>o.instanceId&&marker.index!>=o.start&&marker.index!<o.start+o.instanceId.length))continue;
  if(request[marker.index!-1]==='\u7b2c')continue;
  const chunk=request.slice(marker.index!+marker[0].length,markers[i+1]?.index).split(objectSeparators)[0].trim();
  if(!subjectOccurrences(chunk).length){
   if(!metadata(chunk))missing(chunk||'unresolved','未识别或不能补建的对象：'+(chunk||marker[0]).slice(0,100)+'。未开始素材获取、场景提交或渲染。');
  }else if(!/^(?:(?:另(?:外)?一?|一)(?:个|位|名|只|把|张|盏|棵|台|件|座|尊|条)|a|an|one|another)\s*$/i.test(marker[0])){
   missing(chunk,'数量尚不能完整处理：'+marker[0].trim()+' '+chunk.slice(0,70)+'；本地入口目前每类每次一个明确实例，请分别创建。未制作部分结果。');
  }
 }
 // Explicit list elements also exist without classifiers (person and robot).
 const parts=request.split(objectSeparators).map(s=>s.trim()).filter(Boolean);
 if(parts.length>1)for(const part of parts){
  if(!subjectOccurrences(part).length&&!metadata(part))missing(part,'未识别的列举项：'+part.slice(0,100)+'；请明确该对象，未忽略此项或提交部分场景。');
 }
 for(const kind of new Set(instances.map(i=>i.kind))){
  const matches=instances.filter(i=>i.kind===kind&&!references.has(i.start));
  if(matches.length>1)missing(kind,'明确列举了 '+matches.length+' 个 '+kind+' 实例；本地入口尚不支持同类多实例合并请求，请分别创建。未按类别吞并或保存部分结果。');
 }
 for(const instance of instances){
  if(/^(?:people|adults|persons|humans|characters|chairs|armchairs|vases|bowls|lamps)$/i.test(instance.word))missing(instance.kind,'复数对象数量未确认：'+instance.word+'；请明确数量，未以一件代替多件。');
 }
 if(!instances.length||instances.length>8)missing('unresolved','本地词法无法确认完整对象清单，请分别明确通用对象和数量。');
 return{subjects:instances.map(i=>i.kind) as ModelSubject[],instances,issues:issues.slice(0,8)};
}
