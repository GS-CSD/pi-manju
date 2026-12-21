import {useEffect,useMemo,useRef,useState} from 'react';
import {Background,BackgroundVariant,type ReactFlowInstance} from '@xyflow/react';
import {createVideoStudioCapabilityRegistry,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import {CanvasCastPreview} from './CanvasCastPreview';
import {StudioFlowCanvas} from './StudioFlowCanvas';
import {flowNodes,flowEdges,nodeTypes,type StudioFlowNode} from './StudioFlow';

// Opening the preview link must not hydrate an editing session or start the
// autosave, history recovery or generation observers.
type Reader=Pick<VideoStudioBridge,'loadProjectCatalog'|'getStoredProject'|'getVideoTail'>;
export function CastCanvasPage({bridge}:{bridge?:Reader}){
  const [project,setProject]=useState<VideoProject>();
  const [error,setError]=useState('');
  const [open,setOpen]=useState(true);
  const flow=useRef<ReactFlowInstance<StudioFlowNode>>();
  useEffect(()=>{
    let disposed=false;
    async function read(){
      const list=await bridge?.loadProjectCatalog?.({limit:1});
      const id=list?.activeProjectId??list?.projects[0]?.id;
      if(disposed)return;
      const record=id&&await bridge?.getStoredProject?.(id);
      if(!record||record.project.id!==id)throw Error();
      if(!disposed)setProject(record.project);
    }
    void read().catch(()=>{if(!disposed)setError('无法读取当前项目，请在 Studio 中打开项目后重试。');});
    return ()=>{disposed=true;};
  },[bridge]);
  function locate(id:string){
    setOpen(false);
    void flow.current?.fitView({nodes:[{id}],padding:0.35,maxZoom:1});
  }
  const graph=useMemo(()=>project&&{
    nodes:flowNodes(project,createVideoStudioCapabilityRegistry(),{selectedId:'',deleteLocked:true,chainLocked:true,
      onDelete(){},onPromptChange(){},onInput:locate,onOpen:locate,onContinue(){}}),
    edges:flowEdges(project)
  },[project]);
  return <main className="video-studio-workspace canvas-first is-node-editing cast-page">
    <section className="studio-canvas-shell" aria-label="只读项目画布">
      <header className="canvas-view-bar">
        <strong>{project?.title??'Studio'} · 只读画布</strong>
        <button type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>角色预览</button>
        <button type="button" onClick={()=>void flow.current?.fitView({maxZoom:1})}>适应画布</button>
        <a href="./">返回 Studio</a>
      </header>
      {project&&graph?<><StudioFlowCanvas nodes={graph.nodes} edges={graph.edges} nodeTypes={nodeTypes}
        onInit={instance=>{flow.current=instance;}} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
        onNodeClick={(_,node)=>locate(node.id)} deleteKeyCode={null} fitView minZoom={0.04} fitViewOptions={{maxZoom:1}} colorMode="dark">
        <Background color="#2c3038" gap={24} size={1} variant={BackgroundVariant.Dots}/>
      </StudioFlowCanvas>
      {open&&<CanvasCastPreview project={project} getTail={bridge?.getVideoTail} locate={locate} close={()=>setOpen(false)}/>}</>:
        <p role="status">{error||'正在读取画布…'}</p>}
    </section>
  </main>;
}
