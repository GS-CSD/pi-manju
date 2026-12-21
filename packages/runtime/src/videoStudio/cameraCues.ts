// Split explicit directions and unambiguous camera clauses at ingestion.
// A prop (推进器), a static angle (俯拍) or an actor approaching the lens
// is not evidence of camera movement. Do not rewrite quoted dialogue.
const cameraLabel=/^(?:运镜|镜头运动|摄影机运动|机位运动)\s*[:：]\s*/;
const standaloneMove=/^(?:缓慢|快速|缓缓|轻微|匀速|平稳|贴地|环绕|向左|向右|向前|向后|垂直|水平|慢|快)*(?:推近|推进|慢推|前推|拉远|后拉|平移|横移|上摇|下摇|左摇|右摇|跟拍|环拍|绕拍|变焦|固定机位|固定镜头)[，,；;。]?$/;
const cameraMove=/^(?:镜头|摄影机|摄像机|相机|机位)(?!前[的方有]|里|中|外|盖|旁|后方)[^，。；！？”“]{0,16}?(?:推进(?!器)|慢推|后撤|推近|推向|拉远|拉开|后拉|后退|前移|平移|横移|升起|升高|下降|上升|变焦|摇移|上摇|下摇|左摇|右摇|环绕|绕拍|跟拍|跟随|固定|静止)/;
export function separateCamera(description:string,motion:string){
  const cues:string[]=[],visual:string[]=[];
  let quoted=false;
  for(const part of description.split(/(?<=[，,。；;！!？?\n])/u)){
    const inside=quoted;
    for(const c of part)if(/[“「『]/.test(c))quoted=true;else if(/[”」』]/.test(c))quoted=false;else if(c==='"')quoted=!quoted;
    const clause=part.trim();
    if(!inside && (cameraLabel.test(clause)||cameraMove.test(clause)||standaloneMove.test(clause))){
      const cue=clause.replace(cameraLabel,'').replace(/[，,；;。]$/,'').trim();
      if(cue)cues.push(cue);
    }else visual.push(part);
  }
  if(!cues.length)return {description,motion};
  const unique=[...new Set(cues)].filter(cue=>!motion.includes(cue)&&!motion.includes(cue.replace(/^(镜头|摄影机|摄像机|相机|机位)/,'')));
  return {description:visual.join('').trim().replace(/[，,；;]$/,''),motion:[motion,...unique].filter(Boolean).join('；')};
}
