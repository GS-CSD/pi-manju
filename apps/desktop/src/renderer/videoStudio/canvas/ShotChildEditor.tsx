import {boardCharacters,readCharacter} from '@jarvis/runtime/videoStudio/browser';
import {separateCamera,formatShotTable,storyboardSource,storyboardTable,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {useState} from 'react';
import './shotChild.css';

export function ShotChildEditor({node,project,disabled,apply,open}:{
  node:StudioNode;project:VideoProject;disabled:boolean;apply:(ops:ProjectOperation[],title:string)=>boolean|void;open:(id:string)=>void
}){
  const board=project.graph.nodes.find(n=>n.id===node.params.boardId);
  const sequence=Number(node.params.sequence);
  const [error,setError]=useState('');
  if(!board)return <p role="alert">分镜表已移除，请核对连线。</p>;
  let source;
  try{source=storyboardSource(project,board);}
  catch(e){return <div role="alert">{(e as Error).message}<button type="button" onClick={()=>open(board.id)}>打开总分镜表</button></div>;}
  const table=storyboardTable(source.text,source.generated);
  const row=table.rows[sequence-1];
  if(!row)return <p role="alert">本镜已移除。</p>;
  return <form key={JSON.stringify(row)} className="shot-child-editor" onSubmit={event=>{
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    row.duration=Number(data.get('duration'));
    for(const key of ['description','motion','action','analysis','framing'] as const)row[key]=String(data.get(key)??'');
    try{
      const clean=separateCamera(row.description,row.motion);
      if(!clean.description.trim())throw Error('请单独填写首帧的主体与环境，运镜放在运镜栏。');
      Object.assign(row,clean);
      const prompt=formatShotTable(table);
      if(apply([{type:'setNodeParams',nodeId:board.id,params:{...board.params,prompt}}],'编辑第 '+sequence+' 镜')!==false)setError('');
    }catch(e){setError((e as Error).message);}
  }}>
    <div className="cast-actions">{boardCharacters(project,board.id).filter(n=>readCharacter(n)?.shots.includes(sequence)).map(n=>
      <button type="button" key={n.id} onClick={()=>open(n.id)}>{readCharacter(n)?.name} · 角色卡</button>)}</div>
    <fieldset disabled={disabled}>
      <label>时长（秒）<input name="duration" defaultValue={row.duration} type="number" min=".1" max="120" step=".001" required/></label>
      <label>景别<input name="framing" defaultValue={row.framing}/></label>
      <label>镜头描述<textarea aria-label="镜头描述" placeholder="首帧姿态、表情、环境、构图和光线" name="description" defaultValue={row.description} required/></label>
      <label>运镜<textarea aria-label="运镜" name="motion" placeholder="只写摄影机移动，如从左向右慢移或固定机位" defaultValue={row.motion}/></label>
      <label>动作与对白<textarea aria-label="动作与对白" name="action" placeholder="主体后续动作、原对白和转场" defaultValue={row.action??''}/></label>
      <label>镜头分析<textarea aria-label="镜头分析" name="analysis" defaultValue={row.analysis}/></label>
      <button className="studio-primary-button" type="submit">保存并同步分镜表</button>
      <button type="button" onClick={()=>open(board.id)}>打开总分镜表</button>
    </fieldset>
    {error&&<p role="alert">{error}</p>}
  </form>;
}
