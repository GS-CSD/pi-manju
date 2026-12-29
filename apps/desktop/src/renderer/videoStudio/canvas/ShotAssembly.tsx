import {useEffect,useRef,useState} from 'react';
import {timeShotTable,type ShotTable,type VideoProject,type ProjectOperation} from '@jarvis/runtime/videoStudio/browser';
import {localVersions} from './canvasEdits';
import {importSubtitleOperations} from '../editing/subtitles';
import {readTimelineMediaDuration} from '../editing/timelineInsert';
import {previewMediaUri} from '../previewMediaUri';

export function assemble(p:VideoProject,table:ShotTable,assets:string[],lines:string[],durations:Map<string,number>):ProjectOperation[]{
  const shots=timeShotTable(table);
  const track='rough_'+crypto.randomUUID();
  const offset=Math.ceil(1000*p.timeline.clips.reduce((end,c)=>Math.max(end,c.startSeconds+c.sourceOutSeconds-c.sourceInSeconds),0));
  const at=(seconds:number)=>(offset+Math.round(seconds*1000))/1000;
  const operations:ProjectOperation[]=[{type:'addTrack',track:{id:track,title:'分镜粗剪',kind:'video',exclusive:true}}];
  const cues=[];
  for(const [i,row] of shots.entries()){
    const asset=p.assetIndex[assets[i]];
    if(!asset||!['image','video'].includes(asset.kind))throw Error('请选择第 '+(i+1)+' 镜的本地素材。');
    const start=at(row.start),end=at(row.end);
    let duration=row.duration;
    if(start+duration>end)duration-=Number.EPSILON*Math.max(1,end);
    if(asset.kind==='video'&&!(Number(durations.get(asset.id))>=row.duration))
      throw Error('第 '+(i+1)+' 镜视频不足 '+row.duration+' 秒，请换素材或缩短镜头。');
    operations.push({type:'addClip',clip:{id:track+'_'+i,trackId:track,assetId:asset.id,startSeconds:start,sourceInSeconds:0,sourceOutSeconds:duration}});
    const text=lines[i]?.trim();
    if(text)cues.push({start,end,text});
  }
  if(cues.length)operations.push(...importSubtitleOperations(p,cues,'分镜对白','lines_'+crypto.randomUUID(),'','sub_'+crypto.randomUUID()));
  return operations;
}

export function ShotAssembly({project,table,locked,apply,back,close}:{
  project:VideoProject;table:ShotTable;locked:boolean;apply(ops:ProjectOperation[],label:string):boolean;back():void;close():void;
}){
  const [assets]=useState(()=>localVersions(project,project.graph.nodes.map(n=>n.id)));
  const [selected,setSelected]=useState<string[]>(()=>table.rows.map(()=>''));
  const [lines,setLines]=useState<string[]>(()=>table.rows.map(()=>''));
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const active=useRef<AbortController>();
  const current=useRef({project,locked,apply});
  current.current={project,locked,apply};
  useEffect(()=>()=>active.current?.abort(),[]);
  async function insert(){
    if(locked||busy)return;
    const job=new AbortController();
    active.current=job;setBusy(true);setError('');
    try{
      const durations=new Map<string,number>();
      for(const id of new Set(selected)){
        const item=assets.find(a=>a.id===id);
        if(!item)throw Error('请为每个镜头选择素材。');
        const src=previewMediaUri(item);
        if(item.kind==='video')durations.set(id,await readTimelineMediaDuration(src,'video',job.signal));
        else{const image=new Image();image.src=src;await image.decode();}
        job.signal.throwIfAborted();
      }
      const live=current.current;
      if(live.locked||live.project.id!==project.id||live.project.headRevision!==project.headRevision||live.project.assetIndex!==project.assetIndex)
        throw Error('项目已更新，请重新核对素材。');
      const ops=assemble(live.project,table,selected,lines,durations);
      if(!live.apply(ops,'分镜粗剪与对白'))throw Error('时间线校验失败，请核对轨道和素材。');
      close();
    }catch(e){if(!job.signal.aborted)setError((e as Error).message);}
    finally{if(!job.signal.aborted)setBusy(false);}
  }
  return <section>
    <strong>分镜粗剪 · {table.rows.length} 镜</strong>
    <small>追加到现有时间线末尾。图片保持整镜，视频从开头裁切。手填对白按镜头起止对齐，留空跳过。不会做语音识别。</small>
    {table.rows.map((row,i)=><section key={i}>
      <b>{i+1} · {row.description} · {row.duration} 秒</b>
      <select aria-label={'画面素材 '+(i+1)} disabled={busy} value={selected[i]} onChange={e=>setSelected(selected.map((v,j)=>j===i?e.target.value:v))}>
        <option value="">选择项目内的图片或视频</option>
        {assets.map((a,index)=><option key={a.id} value={a.id}>{index+1} · {a.name} · {a.kind==='video'?'视频':'图片'}</option>)}
      </select>
      {row.action&&<small>动作与对白原文 · {row.action}</small>}
      <input aria-label={'对白 '+(i+1)} maxLength={500} disabled={busy} placeholder="填写这一镜的对白" value={lines[i]} onChange={e=>setLines(lines.map((v,j)=>j===i?e.target.value:v))}/>
    </section>)}
    {error&&<p role="alert">{error}</p>}
    <div><button type="button" onClick={back}>返回批改</button><button type="button" disabled={busy||locked||selected.includes('')} onClick={()=>void insert()}>{busy?'检查素材…':'追加画面与对白'}</button></div>
  </section>;
}
