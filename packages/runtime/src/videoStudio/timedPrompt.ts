import {separateCamera} from './cameraCues';
import {formatShotTable,timeShotTable,type ShotTable,type ShotTableRow} from './shotTable';

const range=/^(?:[-*•]\s+)?(?:第?\s*分?镜头?\s*\d+\s*[:：.、|｜]?\s*|第\s*\d+\s*镜\s*[:：.、|｜]?\s*)?[【\[(（]?\s*((?:\d{1,3}:)?\d{1,5}(?:\.\d+)?)\s*(秒|s)?\s*(?:[-–—~～−－]+|至|到)\s*((?:\d{1,3}:)?\d{1,5}(?:\.\d+)?)\s*(秒|s)?\s*([】\])）:：|｜、，,])?\s*(.*)$/i;
const section=/^(?:#{1,6}\s*|【[^】]+】|\[(?!\d)[^\]]+\]|(?:音效|配乐|交付要求|输出要求|技术要求|负面提示词|渲染要求|统一要求|全片要求|输出规格|音频设计)\s*[:：])/;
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
    const labels=l.replace(/([，,；;|｜]\s*|\s+)(?=(?:景别|画面(?:描述)?|镜头描述|运镜|镜头运动|机位|动作与对白|镜头分析|分析)\s*[:：])/g,'\n');
    for(const part of labels.split('\n')){
      const item=/^(景别|画面(?:描述)?|镜头描述|运镜|镜头运动|机位|动作与对白|镜头分析|分析)\s*[:：]\s*(.*)$/.exec(part.trim());
      if(item){
        const key=['机位','镜头运动'].includes(item[1])?'运镜':item[1];
        fields[key]=[fields[key],item[2]].filter(Boolean).join(' ');
      }else if(part.trim())prose.push(part.trim());
    }
  }
  const text=[title,...prose].join(' ');
  const framing=fields['景别']||text.match(/微距特写|大特写|特写|近景|中近景|中景|中远景|全景|大远景|远景|半身|广角|微距|全身|脚部|大特写/)?.[0]||'';
  const explicit=fields['画面']||fields['画面描述']||fields['镜头描述'];
  const visual=[explicit||title,...prose].filter(Boolean).map(line=>separateCamera(line,''));
  const description=visual.map(v=>v.description).filter(Boolean).join(' · ');
  const motion=[...new Set([fields['运镜'],...visual.map(v=>v.motion)].filter(Boolean))].join(' ');
  const action=fields['动作与对白'];
  return {duration,description,...(framing&&{framing:framing==='脚部'?'局部特写':framing}),motion,
    ...(action&&{action}),analysis:fields['镜头分析']||fields['分析']||title||undefined,source};
}

// A timed heading can start with its title, e.g. "#### 2. 激活（1-4 秒）".
// Keep the existing range parser as the single clock/continuity validator.
function normalizeLine(raw:string){
  const line=raw.trim().replace(/^#{1,6}\s+/,'').replace(/\*\*/g,'');
  const titled=/^(?:(?:第?\s*\d+\s*[.、:：)]|镜头?\s*\d+\s*[.、:：]?)\s*)?([^()（）]{1,100}?)\s*[（(【\[]\s*([\d:.]+\s*(?:秒|s)?\s*(?:[-–—~～−－]+|至|到)\s*[\d:.]+\s*(?:秒|s)?)\s*[）)】\]]\s*[:：]?\s*(.*)$/i.exec(line);
  if(titled)return titled[2]+'｜'+titled[1]+(titled[3]?' '+titled[3]:'');
  if(/^#{1,6}\s+/.test(raw.trim())&&!range.test(line))return raw.trim();
  return line.replace(/^[-*•]\s+/,'').replace(/^镜头\s*[:：]/,'运镜：');
}

function cameraTable(input:string):string|undefined{
  const lines=input.split(/\r?\n/).map(line=>line.trim());
  const header=lines.findIndex(line=>/^\|\s*(?:时间|时段|时间段|时间轴)\s*\|\s*(?:画面(?:描述)?|镜头描述)\s*\|\s*(?:运镜|镜头运动)\s*\|$/.test(line));
  if(header<0)return;
  const rows:string[]=[];
  for(const line of lines.slice(header+1)){
    if(/^\|[\s:|-]+\|$/.test(line))continue;
    if(!line.startsWith('|'))break;
    const cells=line.slice(1,-1).split('|').map(x=>x.trim());
    if(cells.length!==3||!line.endsWith('|')||!range.test(cells[0])||!cells[1])throw Error('请核对运镜表中的时间、画面和运镜。');
    rows.push(cells[0]+'｜画面：'+cells[1]+' 运镜：'+cells[2]);
  }
  if(!rows.length)throw Error('运镜表缺少有效镜头。');
  return rows.join('\n');
}

/** Only authored ranges are interpreted. Provider results must still pass strict table validation. */
export function parseTimedPrompt(input:string):ShotTable|undefined {
  if(!/[–—~～−－至到-]/.test(input))return;
  const compact=cameraTable(input);
  const byTitle=/^\s*#{1,6}\s+.*[（(【\[]\s*\d+[.:\d]*\s*(?:秒|s)?\s*[-–—~～−－至到]/mi.test(input);
  const lines=(compact??input).replace(/\r\n?/g,'\n').replace(/([；;])\s*(?=\d+(?:\.\d+)?\s*(?:秒|s)?\s*[-–—~～至到])/gi,'\n').split('\n').map(normalizeLine);
  const blocks:{start:string;end:string;title:string;body:string[];label:string}[]=[];
  let first=-1;
  for(const [index,line] of lines.entries()){
    if(!line)continue;
    const match=range.exec(line);
    if(match && (match[2]||match[4]||match[1].includes(':')||match[5]||/镜/.test(line.split(match[1])[0]))){
      if(first<0)first=index;
      const heading=match[6].replace(/^\s*[|｜：:、]\s*/,'');
      const labelled=/(?:^|[，,；;|｜\s])(景别|画面(?:描述)?|镜头描述|运镜|镜头运动|机位|动作与对白|镜头分析)\s*[:：]/.test(heading);
      blocks.push({start:match[1],end:match[3],title:labelled?'':heading,body:labelled?[heading]:[],label:match[1]+'–'+match[3]+' 秒'});
    }else if(first>=0){
      if(section.test(line)||/^(-{3,}|___)$/.test(line))break;
      blocks.at(-1)!.body.push(line);
    }
  }
  if(first<0 || blocks.length===1 && !compact && !/分镜|镜头设计|镜头时间|镜头\s*\d|第\d+镜/.test(input))return;
  const intro=lines.slice(0,first);
  if(byTitle){
    const start=intro.findIndex(l=>/^#+\s*(?:视频提示词|创作设定|共同设定)/.test(l));
    if(start>=0)intro.splice(0,start+1);
  }
  const shared=intro.filter(l=>l&&!section.test(l)&&(!byTitle||!/^>|^-{3,}$/.test(l))&&!/^共同设定[:：]?$/.test(l)).join('\n').replace(/^共同设定[:：]\s*/,'');
  let cursor=0;
  const rows=blocks.map(({start,end,title,body,label},i)=>{
    const a=ms(start),b=ms(end);
    if(a!==cursor)throw Error('第 '+(i+1)+' 镜'+(a<cursor?'与上一镜重叠':'前有时间空档')+'，请从 '+cursor/1000+' 秒开始。');
    if(b<=a)throw Error('第 '+(i+1)+' 镜结束时间必须晚于开始时间。');
    cursor=b;
    return describe(title,body,(b-a)/1000,label);
  });
  // If an author supplies one global camera paragraph, allocate its ordered
  // directions to otherwise unspecified phases, without changing any timings.
  const rule=shared.match(/(?:^|\n)运镜规则[^：:\n]*[：:]\s*([^\n]+)/)?.[1];
  if(rule){
    const cues=rule.split(/(?<=[。！？])/).map(c=>c.trim()).filter(Boolean);
    for(const [i,row] of rows.entries()){
      if(!row.motion && cues.length)row.motion=cues[Math.floor(i*cues.length/rows.length)];
    }
  }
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
