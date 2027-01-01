/** Finite local-catalogue controls, not API language planning.
 * Negation covers coordinated actions, never silently reverses prohibitions.
 * Opposite requirements need an explicit correction/contrast; unsupported
 * temporal or conditional instructions require clarification before any I/O. */
export function modelMotionIntent(request:string,controlOnly=false){
 const ambiguous=():never=>{throw Error('MODEL_MOTION_INTENT_AMBIGUOUS');};
 const negator="请勿|切勿|勿|避免|不要|不许|不能|不得|无需|禁止|别|并非|不是|不|无|\\b(?:do not|don't|must not|without|never|not|no|avoid)\\b";
 const actions='悬浮|漂浮|浮空|旋转|转一圈|转台|放在地面|放到地面|置于地面|接地|落地|贴地|在地面|\\b(?:floating|float|levitating|levitate|rotation|rotating|rotate|turntable|grounded|on (?:the )?ground)\\b';
 const normalized=request.toLowerCase();
 // Inspect the entire request before dropping action-free clauses or consuming
 // negators. A condition/sequence can start in a different clause and remains
 // unsupported by this static staging contract regardless of punctuation.
 const unsupportedControl=/如果|假如|倘若|一旦|只要|只有[^]*?才|除非|若|当.+?(?:时|后)|等.+?(?:时|后)|然后|随后|接着|继而|再(?!添|加|放)|\b(?:if|when|unless|until|before|after|first|then|subsequently|once|maybe|whether|either)\b/;
 const firstMarker=normalized.indexOf('先'),replacement=normalized.search(/改为|改成|改口|纠正为|而是/);
 const unresolvedFirst=firstMarker>=0&&(replacement<firstMarker||normalized.indexOf('先',replacement)>=0);
 if(new RegExp(actions).test(normalized)&&(unsupportedControl.test(normalized)||unresolvedFirst))ambiguous();
 if(controlOnly)return{floating:false,rotate:false};
 const positive=/(?:保持|允许|需要|请|继续|明确要|只|\b(?:please|allow|keep|continue|only)\b)/;
 const correction=/^(?:但是|不过|但|然而|而是|改为|改成|改口|纠正为|but|however|instead)$/;
 const controls:Partial<Record<'floating'|'rotate',boolean>>={};
 // Captured separators retain their meaning: punctuation ends negation but
 // cannot turn conflicting controls into a last-word-wins instruction.
 const parts=normalized.split(/([,，。;；!！?？\n]|但是|不过|但|然而|而是|改为|改成|改口|纠正为|\b(?:but|however|instead)\b)/);
 let replacing=false,seenAction=false;
 for(const part of parts){
  if(correction.test(part)){replacing=true;continue;}
  if(/^[,，。;；!！?？\n]$/.test(part))continue;
  const tokens=new RegExp(`${negator}|停止|取消|\\b(?:stop|cease)\\b|${actions}`,'g');
  const matches=[...part.matchAll(tokens)];if(!matches.length)continue;
  if(/如果|若是|可能|也许|是否|要么|\b(?:if|maybe|whether|either)\b/.test(part))ambiguous();
  let negative=false,negations=0,previousEnd=0,afterAction=false;
  const clauseControls:Partial<Record<'floating'|'rotate',boolean>>={};
  for(const match of matches){
   const token=match[0],between=part.slice(previousEnd,match.index);previousEnd=match.index!+token.length;
   if(new RegExp(`^(?:${negator})$`).test(token)){
    if(++negations>1)ambiguous();negative=true;afterAction=false;continue;
   }
   if(/停止|取消|stop|cease/.test(token))ambiguous();
   if(seenAction&&/再|然后|随后|继而|\bthen\b/.test(between))ambiguous();
   if(afterAction&&positive.test(between)){negative=false;negations=0;}
   const ground=/地面|接地|落地|贴地|ground/.test(token);
   if(ground&&negative)ambiguous();
   const axis=ground||!/旋转|转一圈|转台|rotat|turntable/.test(token)?'floating':'rotate';
   const value=ground?false:!negative;
   if(clauseControls[axis]!==undefined&&clauseControls[axis]!==value)ambiguous();
   if(controls[axis]!==undefined&&controls[axis]!==value&&!replacing)ambiguous();
   controls[axis]=value;clauseControls[axis]=value;
   negations=0;afterAction=true;seenAction=true;
  }
  // A correction applies to this following coordinated clause only.
  replacing=false;
 }
 return{floating:controls.floating??false,rotate:controls.rotate??false};
}
