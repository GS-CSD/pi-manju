import {ShotVisuals,type ShotBinding} from './ShotVisuals';
import {shotVariants} from './shotVariants';
import {useEffect,useRef,useState} from 'react';
import {formatShotTable,parseShotTable,type StudioNode,type ShotTable,type ProjectOperation,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {ShotAssembly} from './ShotAssembly';
import './agentSelection.css';

export function batchTable(board:StudioNode,chosen:number[],motion:string,framing:string,duration:string){
  const table=parseShotTable(String(board.params.prompt));
  if(!table||!board.params.shotScriptId||board.providerBinding||board.outputAssetIds.length)throw Error('请先转为本地可编辑的分镜表。');
  if(!chosen.length||chosen.some(i=>!table.rows[i]))throw Error('请重新选择镜头。');
  if(!motion.trim()&&!framing.trim()&&!duration.trim())throw Error('请至少填写一项变更。');
  if(duration&&(!/^\d+(\.\d{1,3})?$/.test(duration)||Number(duration)<.1||Number(duration)>120))throw Error('时长范围为 0.1 至 120 秒，最多三位小数。');
  for(const i of chosen){
    const row=table.rows[i];
    if(motion.trim())row.motion=motion.trim();
    if(framing.trim())row.framing=framing.trim();
    if(duration)row.duration=Number(duration);
  }
  return {type:'setNodeParams' as const,nodeId:board.id,params:{...board.params,prompt:formatShotTable(table)}};
}

export function linkedBoards(p:VideoProject){
  return p.graph.nodes.filter(n=>n.capabilityId==='storyboard.plan'&&n.params.shotScriptId&&!n.providerBinding&&!n.outputAssetIds.length);
}
import {historyKey,ProjectHistoryBar,type ProjectHistory} from './ProjectHistoryBar';

export function BatchShots({history,bind,project,locked,apply,close,initial}:{
  history?:ProjectHistory;bind?:ShotBinding;project:VideoProject;locked:boolean;apply(ops:ProjectOperation[],label:string):boolean;close():void;initial?:string;
}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close();},[]);
  const boards=linkedBoards(project);
  const [id,setId]=useState(initial??boards[0]?.id);
  const board=boards.find(n=>n.id===id);
  const [selected,setSelected]=useState<number[]>([]);
  const [motion,setMotion]=useState(''),[framing,setFraming]=useState(''),[duration,setDuration]=useState('');
  const [edit,setEdit]=useState<{node:StudioNode;text:string}>();
  const [assembly,setAssembly]=useState(false);
  const [inherit,setInherit]=useState(false);
  const [notice,setNotice]=useState('');
  const children=new Map(project.graph.nodes.filter(n=>n.capabilityId==='storyboard.text'&&n.params.boardId===id).map(n=>[Number(n.params.sequence),n]));
  let table:ShotTable|undefined;
  try{table=parseShotTable(String(board?.params.prompt))??undefined;}catch{/* retain the original document */}
  const rows=table?.rows??[];
  function commit(){
    if(!board||locked)return;
    try{
      const op=edit?{type:'setNodeParams' as const,nodeId:edit.node.id,params:{...edit.node.params,prompt:edit.text.trim()}}:
        batchTable(board,selected,motion,framing,duration);
      if(apply([op],edit?'更新分镜文本节点':'批量修改分镜')){
        setNotice(edit?'文本节点已写回总表。':'已同步 '+selected.length+' 镜及关联节点。');
        setEdit(undefined);setSelected([]);setMotion('');setDuration('');setFraming('');
      }else setNotice('未能应用，请检查分镜和独立修改。');
    }catch(e){setNotice((e as Error).message);}
  }
  const dirty=!!edit||assembly||!!motion||!!framing||!!duration;
  const actions=history&&!locked?{...history,travel:(redo:boolean)=>{setNotice('');setSelected([]);history.travel(redo);}}:undefined;
  return <dialog className="agent-selection batch-shots" aria-label="分镜批改" ref={modal} onCancel={close} onKeyDown={e=>historyKey(e,dirty?undefined:actions)}>
    <header><strong>分镜批改</strong><button type="button" onClick={close}>关闭批改</button></header>
    <ProjectHistoryBar history={actions} dirty={dirty}/>
    {assembly&&table?<ShotAssembly key={project.headRevision} project={project} table={table} locked={locked} apply={apply} back={()=>setAssembly(false)} close={close}/>:<section>
      <select aria-label="本地分镜表"  value={id} onChange={e=>{setId(e.target.value);setInherit(false);setSelected([]);setEdit(undefined);setNotice('');}}>
        {boards.map(n=><option value={n.id} key={n.id}>{n.title}</option>)}
      </select>
      <small>改总表会同步到镜头节点。点「改文本」可从对应文本节点写回总表。不会执行生成。</small>
      {notice&&<p role="status">{notice}</p>}
      {!table?<p role="alert">当前分镜表不可编辑。</p>:<>
        <div><strong>{table.rows.length} 镜 · 共 {Number(table.rows.reduce((v,r)=>v+r.duration,0).toFixed(3))} 秒</strong>
          <button type="button" disabled={!!edit} onClick={()=>setSelected(selected.length===rows.length?[]:rows.map((_,i)=>i))}>{selected.length===rows.length?'取消全选':'全选镜头'}</button></div>
        {board&&bind&&<ShotVisuals key={board.id} project={project} board={board} selected={selected} locked={locked||dirty} bind={bind}/>}
        <button type="button" disabled={!!edit||locked} onClick={()=>setAssembly(true)}>按分镜粗剪</button>
        <label><input type="checkbox" checked={inherit} disabled={!!edit||locked}
          onChange={e=>setInherit(e.target.checked)}/>沿用上一镜已就绪首帧</label>
        <button type="button" disabled={locked||!board||!!edit||!selected.length||selected.length>12} onClick={()=>{
          try{
            if(board&&apply(shotVariants(project,board,selected,inherit),'分镜新版首帧')){
              setNotice('已在画布右侧创建 '+selected.length+' 个待审批草稿，保留原分镜与旧结果。');
              setSelected([]);
            }else setNotice('未创建，请检查分镜和连线。');
          }catch(e){setNotice((e as Error).message);}
        }}>为所选镜头另建首帧草稿</button>
        <small>最多 12 镜。保留当前描述、显式参考和角色连线。新版需重新选模型。勾选后，第二镜起固定上一镜当前画面，缺图会停止整批，不会生成前镜。</small>
        <section className="batch-rows">{table.rows.map((row,i)=>{
          const child=children.get(i+1);
          return <div key={i}>
            <label><input aria-label={'勾选镜头 '+(i+1)} type="checkbox" checked={selected.includes(i)} disabled={!!edit} onChange={e=>setSelected(e.target.checked?[...selected,i]:selected.filter(j=>j!==i))}/>
              {i+1} · {row.description}<br/><small>{row.duration} 秒 · {row.framing||'未设景别'} · {row.motion||'未设运镜'}</small></label>
            {child&&<button type="button" disabled={!!edit||locked} aria-label={'改文本 '+(i+1)} onClick={()=>{setEdit({node:child,text:String(child.params.prompt)});setNotice('');}}>改文本</button>}
          </div>;
        })}</section>
        {edit?<><strong>{edit.node.title}</strong>
          <textarea aria-label="分镜节点文本" rows={3} maxLength={2000} value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/>
          <div><button type="button" onClick={()=>setEdit(undefined)}>取消编辑</button>
          <button type="button" disabled={locked||!edit.text.trim()} onClick={commit}>写回总表</button></div></>:<>
          <small>留空保持原值。改时长会更新后续镜头的起止时间。</small>
          <div><input aria-label="统一景别" maxLength={80} placeholder="景别" value={framing} onChange={e=>setFraming(e.target.value)}/>
            <input aria-label="统一运镜" maxLength={120} placeholder="运镜" value={motion} onChange={e=>setMotion(e.target.value)}/>
            <input aria-label="统一时长" inputMode="decimal" placeholder="秒数" value={duration} onChange={e=>setDuration(e.target.value)}/></div>
          <button type="button" disabled={locked||!selected.length} onClick={commit}>应用到 {selected.length} 镜</button>
        </>}
      </>}
    </section>}
  </dialog>;
}
