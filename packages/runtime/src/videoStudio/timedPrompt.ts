import {formatShotTable,timeShotTable,type ShotTable,type ShotTableRow} from './shotTable';

const range=/^(?:[-*•]\s+)?(?:第?\s*分?镜头?\s*\d+\s*[:：.、|｜]?\s*|第\s*\d+\s*镜\s*[:：.、|｜]?\s*)?[【\[(（]?\s*((?:\d{1,3}:)?\d{1,5}(?:\.\d+)?)\s*(秒|s)?\s*(?:[-–—~～−－]+|至|到)\s*((?:\d{1,3}:)?\d{1,5}(?:\.\d+)?)\s*(秒|s)?\s*([】\])）:：|｜、，,])?\s*(.*)$/i;
const section=/^(?:#{1,6}\s*|【[^】]+】|\[(?!\d)[^\]]+\]|(?:音效|配乐|交付要求|输出要求|技术要求|负面提示词|渲染要求|统一要求|全片要求|输出规格|音频设计)\s*[:：])/;
const camera=/推近|推镜|推进镜头|拉远|后拉|移镜|平移|摇镜|上摇|下摇|跟拍|跟随|跟镜|环绕|环拍|绕拍|转至|绕至|运镜|固定机位|固定镜头|摄影机|镜头|机位|俯拍|仰拍|航拍|变焦|切换至|特写/;
function ms(text:string){
  const parts=text.split(':');
  const seconds=Number(parts.at(-1));
  if((parts.length===2 && seconds>=60) || /\.\d{4}/.test(text))throw Error('分镜时间格式无效，请使用秒或分:秒，最多三位小数。');
  return (parts.length===2?Number(parts[0])*60000:0)+Math.round(seconds*1000);
}
function describe(title:string,lines:string[],duration:number,source:string):ShotTableRow {
  const fields:Record<string,string>={};
  const prose:string[]=[];
  for(const l of lines){
    const labels=l.replace(/([，,；;|｜]\s*|\s+)(?=(?:景别|画面(?:描述)?|运镜|镜头分析|分析)\s*[:：])/g,'\n');
    for(const part of labels.split('\n')){
      const item=/^(景别|画面(?:描述)?|运镜|镜头分析|分析)\s*[:：]\s*(.*)$/.exec(part.trim());
      if(item)fields[item[1]]=item[2];else if(part.trim())prose.push(part.trim());
    }
  }
  const text=[title,...prose].join(' ');
  const framing=fields['景别']||text.match(/微距特写|大特写|特写|近景|中近景|中景|中远景|全景|大远景|远景|半身|广角|微距|全身|脚部|大特写/)?.[0]||'';
  const action=prose.filter(s=>camera.test(s));
  const visual=prose.filter(s=>!camera.test(s));
  const description=fields['画面']||fields['画面描述']||[title,...(visual.length?visual:prose.slice(0,1))].filter(Boolean).join(' · ')||prose.join(' ');
  const motion=[fields['运镜'],...action].filter(Boolean).join(' ')||(!lines.length && camera.test(title)?title:'');
  return {duration,description,...(framing&&{framing:framing==='脚部'?'局部特写':framing}),motion,analysis:fields['镜头分析']||fields['分析']||title||undefined,source};
}

/** Only authored ranges are interpreted. Provider results must still pass strict table validation. */
export function parseTimedPrompt(input:string):ShotTable|undefined {
  if(!/[–—~～−－至到-]/.test(input))return;
  const lines=input.replace(/\r\n?/g,'\n').replace(/([；;])\s*(?=\d+(?:\.\d+)?\s*(?:秒|s)?\s*[-–—~～至到])/gi,'\n').split('\n').map(l=>l.trim().replace(/^#{1,6}\s+(?=\d|镜头|第)/,'').replace(/^\*\*(.*?)\*\*$/,'$1'));
  const blocks:{start:string;end:string;title:string;body:string[];label:string}[]=[];
  let first=-1;
  for(const [index,line] of lines.entries()){
    if(!line)continue;
    const match=range.exec(line);
    if(match && (match[2]||match[4]||match[1].includes(':')||match[5]||/镜/.test(line.split(match[1])[0]))){
      if(first<0)first=index;
      const heading=match[6].replace(/^\s*[|｜：:、]\s*/,'');
      const labelled=/^(景别|画面|运镜|镜头分析)\s*[:：]/.test(heading);
      blocks.push({start:match[1],end:match[3],title:labelled?'':heading,body:labelled?[heading]:[],label:match[1]+'–'+match[3]+' 秒'});
    }else if(first>=0){
      if(section.test(line))break;
      blocks.at(-1)!.body.push(line);
    }
  }
  if(first<0 || blocks.length===1 && !/分镜|镜头设计|镜头时间|镜头\s*\d|第\d+镜/.test(input))return;
  const intro=lines.slice(0,first);
  const shared=intro.filter(l=>l&&!section.test(l)&&!/^共同设定[:：]?$/.test(l)).join('\n').replace(/^共同设定[:：]\s*/,'');
  let cursor=0;
  const rows=blocks.map(({start,end,title,body,label},i)=>{
    const a=ms(start),b=ms(end);
    if(a!==cursor)throw Error('第 '+(i+1)+' 镜'+(a<cursor?'与上一镜重叠':'前有时间空档')+'，请从 '+cursor/1000+' 秒开始。');
    if(b<=a)throw Error('第 '+(i+1)+' 镜结束时间必须晚于开始时间。');
    cursor=b;
    return describe(title,body,(b-a)/1000,label);
  });
  const total=intro.join('\n').match(/(?:总时长\s*[:：]?\s*|【\s*)(\d+(?:\.\d+)?)\s*秒(?=\s*(?:镜头设计|分镜)|[，。\s】]|$)/);
  if(total && ms(total[1])!==cursor)throw Error('分镜结束于 '+cursor/1000+' 秒，与总时长 '+total[1]+' 秒不符。');
  const table={shared,rows};
  timeShotTable(table);
  return table;
}
export function timedPromptText(input:string){
  const table=parseTimedPrompt(input);
  return table && formatShotTable(table);
}
