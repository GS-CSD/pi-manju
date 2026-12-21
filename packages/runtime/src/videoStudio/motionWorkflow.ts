import {boardCharacters,characterVisual,readCharacter} from './scriptCast';
import {pictureToken,seedanceReferenceLimit,validatePictureTokens} from './libtvCli';
import {parseShotTable,timeShotTable,type ShotTable} from './shotTable';
import {parseTimedPrompt} from './timedPrompt';
import {boardFrame} from './storyboardModeling';
import {storyboardSource,storyboardTable} from './timedShots';
import {shotBranches} from './frameLinks';
import type {StudioAsset,StudioNode,VideoProject} from './model';

export const mentionsLibTV=(s:string)=>/lib[ -]?tv/i.test(s);
export function providerOnly(s:string){
  const text=s.replace(/[\s-]/g,'');
  if(text.length>60 || !/libtv/i.test(text))return false;
  return /^(?:好[，,！。]?|请|那|就|帮我|改为|改用|使用|用|换成|选择|走|通过|采用|按|还是|直接|A[.、，,]?)*libtv(?:的|上|里|面|cli|模型|接口|来|继续|执行|跑|吧|就行|即可|视频|图片|工作流|方案|a|[！!，,。.]|可以)*(?:生成|制作)?[。!！]?$/i.test(text);
}
export const explicitSingle=(s:string)=>/不(?:用|要|需要)(?:做|生成|创建)?(?:分镜|工作流)|跳过(?:分镜|工作流)|只(?:生成|做)(?:一条|一个)(?:视频|片段)/.test(s);
export function needsShotPlan(s:string){
  if(providerOnly(s))return true;
  if(explicitSingle(s))return false;
  if(/工作流|分镜表|按(?:照)?运镜|镜头设计|运镜规则/.test(s))return true;
  if((s.match(/(?:分?镜头?|第)\s*[一二三四五六七八九十\d]+\s*(?:镜|[.、：:])/g)??[]).length>1)return true;
  return (s.match(/\d+(?:\.\d+)?\s*(?:秒|s)?\s*[-–—~～至到]\s*\d+(?:\.\d+)?\s*(?:秒|s)/gi)??[]).length>1;
}
type History={role:string;text:string};
export function previousMotionBrief(history:History[]){
  let guide='';
  for(const m of [...history].reverse()){
    if(m.role==='assistant'){if(!guide)guide=m.text;continue;}
    if(m.role!=='user')continue;
    if(providerOnly(m.text)){guide='';continue;}
    const table=parseShotTable(m.text)??parseTimedPrompt(m.text);
    if(table)return {request:m.text,guide,table};
    return;
  }
}

// Only borrow camera annotations if the assistant's plan aligns exactly with
// the user's entire timeline. The user's visuals and timings stay authoritative.
export function applyMotionGuide(table:ShotTable,guide?:string){
  if(!guide)return;
  let notes;
  try{notes=parseTimedPrompt(guide);}catch{return;}
  if(!notes||notes.rows.length!==table.rows.length||notes.rows.some((r,i)=>r.duration!==table.rows[i].duration))return;
  const rule=table.shared.match(/(?:^|\n)运镜规则[^：:\n]*[：:]\s*([^\n]+)/)?.[1];
  table.rows.forEach((row,i)=>{
    const motion=notes.rows[i].motion;
    if(motion){
      if(!row.motion||row.description.includes(row.motion)||rule?.includes(row.motion))row.motion=motion;
      else if(!row.motion.includes(motion))row.motion=[motion,row.motion].join('。');
    }
    row.framing ||= motion.match(/大特写|特写|近景|中景|大全景|远景|全景|过肩/)?.[0];
  });
}

export type SceneReference={assetId:string;description:string};
export function sceneReferences(video:StudioNode):SceneReference[]{
  const items=video.params.sceneReferences;
  if(items===undefined)return [];
  if(!Array.isArray(items))throw Error('请核对场景参考图。');
  return items.map((item,i)=>{
    if(!item||typeof item!=='object'||Array.isArray(item)||typeof item.assetId!=='string'||
       typeof item.description!=='string'||!item.description.trim())throw Error('请填写场景图 '+(i+1)+' 的描述。');
    return {assetId:item.assetId,description:item.description.trim()};
  });
}

export type OrderedPicture={
  number:number;asset?:StudioAsset;
  uses:{kind:'角色'|'场景'|'分镜';description:string;sequence?:number;start?:number;end?:number}[];
};

// Re-read edits and uploaded overrides immediately before generation.
export function continuousPreview(project:VideoProject,video:StudioNode){
  const board=project.graph.nodes.find(n=>n.id===video.params.continuousBoardId&&n.capabilityId==='storyboard.plan');
  const links=project.graph.edges.filter(e=>e.targetNodeId===video.id);
  if(!board||links.length!==1||links[0].sourceNodeId!==board.id||links[0].sourcePortId!=='storyboard'||links[0].targetPortId!=='prompt')
    throw Error('请恢复连续运镜视频与分镜表的唯一连线。');
  const source=storyboardSource(project,board),table=storyboardTable(source.text,source.generated);
  const rows=timeShotTable(table),branches=shotBranches(project,board);
  if(!branches||branches.size!==rows.length)throw Error('请先同步连续运镜分镜子节点。');
  if(video.params.duration!==rows.at(-1)!.end)throw Error('视频时长与分镜总时长不符，请核对后再运行。');
  const limit=seedanceReferenceLimit(video.providerBinding?.modelId??'');
  if(!limit||video.params.image_mode!=='reference_image'||video.params.first_frame_url||video.params.last_frame_url||
     video.params.firstFrameAssetId!==undefined||Object.values(video.inputs).some(v=>v.length))
    throw Error('连续运镜需要 LibTV Seedance 2.5 或 2.6 的多图参考模式，请在分镜表设置画面。');
  if(!Number.isInteger(video.params.duration)||Number(video.params.duration)<4||Number(video.params.duration)>30)
    throw Error('连续运镜总时长应为 4–30 秒的整数。');

  const pictures:OrderedPicture[]=[];
  const indices=new Map<string,OrderedPicture>();
  // Upload order is first occurrence, also used when an image is reused later.
  // Unknown future stills reserve one slot each until their final URI exists.
  function register(asset:StudioAsset|undefined,use:OrderedPicture['uses'][number]){
    if(asset && (asset.kind!=='image'||!asset.uri))throw Error('参考图片已失效，请重新核对。');
    let picture=asset?indices.get(asset.uri):undefined;
    if(!picture){
      picture={number:pictures.length+1,asset,uses:[]};
      pictures.push(picture);
      if(asset)indices.set(asset.uri,picture);
    }else if(asset?.checksum){
      if(picture.asset?.checksum && picture.asset.checksum!==asset.checksum)throw Error('同一参考图地址有不同的内容校验值，请重新核对。');
      if(!picture.asset?.checksum)picture.asset=asset;
    }
    picture.uses.push(use);
    return picture.number;
  }
  const castByShot=new Map<number,string[]>();
  const guide:string[]=[];
  const actors=boardCharacters(project,board.id).sort((a,b)=>{
    const first=(n:StudioNode)=>readCharacter(n)!.shots[0]??Infinity;
    return first(a)-first(b) || a.id.localeCompare(b.id,'en');
  });
  for(const card of actors){
    const actor=readCharacter(card)!;
    if(!actor.shots.length)continue;
    const portraits=project.graph.nodes.filter(n=>n.capabilityId==='image.generate'&&n.params.portraitOf===card.id&&
      project.graph.edges.some(e=>e.sourceNodeId===card.id&&e.sourcePortId==='card'&&e.targetNodeId===n.id&&e.targetPortId==='prompt'));
    if(!portraits.length&&!card.params.castScriptId)continue;
    const portrait=portraits[0];
    const asset=portrait&&project.assetIndex[portrait.outputAssetIds[0]];
    if(portraits.length!==1||!['succeeded','cached'].includes(portrait.status)||portrait.outputAssetIds.length!==1||
       !asset||asset.provenance.nodeId!==portrait.id)throw Error('请核对「'+actor.name+'」的定妆图，尚未取得唯一有效图片。');
    const look=characterVisual(project,card);
    const description=look.startsWith(actor.name+'：')?look:actor.name+'：'+look;
    const number=register(asset,{kind:'角色',description});
    guide.push(pictureToken(number)+' 角色｜'+description);
    for(const sequence of actor.shots){
      const cast=castByShot.get(sequence)??[];
      cast.push(actor.name+'(图'+number+')');castByShot.set(sequence,cast);
    }
  }
  for(const scene of sceneReferences(video)){
    const asset=project.assetIndex[scene.assetId];
    if(!asset||asset.kind!=='image')throw Error('场景参考图已移除，请重新选择。');
    const number=register(asset,{kind:'场景',description:scene.description});
    guide.push(pictureToken(number)+' 场景｜'+scene.description);
  }
  const timeline:string[]=[];
  const frames=rows.map(row=>{
    const asset=boardFrame(project,board,table,row.sequence);
    const number=register(asset,{kind:'分镜',sequence:row.sequence,start:row.start,end:row.end,description:row.description});
    const cast=castByShot.get(row.sequence);
    timeline.push(['镜'+row.sequence+' '+row.start+'–'+row.end+'秒 · '+pictureToken(number),row.framing,
      cast&&'出场：'+cast.join('、'),'画面：'+row.description,row.action&&'动作与对白：'+row.action,row.motion&&'运镜：'+row.motion].filter(Boolean).join(' · '));
    return {id:branches.get(row.sequence)!.image.id,asset};
  });
  const prompt=[table.shared,guide.length&&'角色图只锁定人物外观，场景图只参考环境和光线，均不占用镜头时长。',...guide,
    '一镜到底，无剪辑。按以下时间段和对应图号连续过渡，不重置机位。',...timeline].filter(Boolean).join('\n');
  const length=Array.from(prompt).length;
  const rawText=[table.shared,...actors.map(n=>n.params.characterName as string),...pictures.flatMap(p=>p.uses.map(u=>u.description)),...rows.flatMap(r=>[r.motion,r.action,r.framing])];
  if(rawText.some(t=>t&&/\{\{\s*(?:图|Node)/i.test(t)))throw Error('图片占位符由系统按上传顺序生成，请从描述中移除手写占位符。');
  validatePictureTokens(prompt,pictures.length);
  const issues:string[]=[];
  if(pictures.length>limit)issues.push('当前共 '+pictures.length+' 张参考图，所选模型最多支持 '+limit+' 张。');
  if(length>1900)issues.push('连续运镜提示词共 '+length+' 字符，请精简至 1900 字符内。');
  return {frames,pictures,prompt,limit,length,issues};
}

export function continuousInput(project:VideoProject,video:StudioNode){
  const plan=continuousPreview(project,video);
  if(plan.issues.length)throw Error(plan.issues.join('\n'));
  return plan;
}
