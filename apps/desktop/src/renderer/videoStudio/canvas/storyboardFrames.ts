import {storyboardSource,storyboardTable,shotBranches,readTimedShot, shotBasis, shotImagePrompt, matchesImageBasis, type ShotTableRow, type StudioAsset, type StudioNode, type VideoProject} from '@jarvis/runtime/videoStudio/browser';

type Frame = {tail?:boolean;node:StudioNode; basis:string; asset?:StudioAsset; issue?:string};
export type StoryboardFrames = Map<number,Frame>;

export function tailFrameLabel(asset:StudioAsset|undefined){
  const meta=asset?.provenance.params;
  if(meta?.selection==='decoded_last_frame' && typeof meta.frameIndex==='number' &&
     typeof meta.sampledAtSeconds==='number' && meta.frameIndex+1===meta.decodedFrameCount)
    return '原片末帧 · '+meta.decodedFrameCount+'/'+meta.decodedFrameCount+' · '+meta.sampledAtSeconds.toFixed(3)+' 秒';
  return typeof meta?.outSeconds==='number'?'历史剪辑取帧':'上段参考图';
}

/** Never pair by graph order, a reference input or the position of an asset in the project. */
export function indexStoryboardFrames(project:VideoProject,showUploads=false) {
  const boards = new Map<string,StoryboardFrames>();
  const links=new Set(project.graph.edges.flatMap(e=>{
    if(e.sourcePortId==='image'&&e.targetPortId==='reference')return [JSON.stringify([e.sourceNodeId,e.targetNodeId])];
    if(e.sourcePortId==='storyboard'&&e.targetPortId==='prompt')return [JSON.stringify([e.targetNodeId,e.sourceNodeId])];
    return [];
  }));
  for(const board of project.graph.nodes){
    if(!board.params.shotScriptId)continue;
    try{
      for(const {image} of shotBranches(project,board)?.values()??[])links.add(JSON.stringify([image.id,board.id]));
    }catch{/* Missing connections are reported in the board editor. */}
  }
  for (const node of project.graph.nodes) {
    if(node.capabilityId!=='image.generate' || !node.params.timedShot)continue;
    let shot;
    try {shot=readTimedShot(node);} catch {continue;}
    if(shot?.role!=='image')continue;
    const rows=boards.get(shot.boardId) ?? new Map<number,Frame>();
    boards.set(shot.boardId,rows);
    const output=node.outputAssetIds.map(id=>project.assetIndex[id]).filter(asset=>asset?.kind==='image');
    let issue:string|undefined;
    if(rows.has(shot.sequence))issue='首帧节点重复';
    else if(!links.has(JSON.stringify([node.id,shot.boardId])))issue='连线已变更';
    else if(['succeeded','cached'].includes(node.status)){
      if(output.length>1)issue='多张结果待核对';
      else if(!output[0]?.uri)issue='素材缺失';
      else if(output[0].provenance.source!=='generated' || (output[0].provenance.nodeId && output[0].provenance.nodeId!==node.id))issue='来源不符';
    } else issue=({running:'生成中',queued:'排队中',retrying:'重试中',failed:'生成失败',stale:'首帧已过期',paused:'已暂停',cancelled:'已取消'} as Record<string,string>)[node.status] ?? '待生图';
    rows.set(shot.sequence,{node,basis:shot.basis,issue,asset:issue?undefined:output[0]});
  }
  // Direct video branches can have a decoded start frame without an image node.
  const directTables=new Map<string,ReturnType<typeof storyboardTable>>();
  for(const video of project.graph.nodes){
    if(video.capabilityId!=='video.generate'||!video.params.chainFromTail || typeof video.params.tailFrameId!=='string' ||
       !['running','queued','succeeded','cached'].includes(video.status))continue;
    const tag=video.params.timedShot;
    if(!tag||typeof tag!=='object'||Array.isArray(tag)||tag.part!==1)continue;
    const asset=project.assetIndex[video.params.tailFrameId];
    if(asset?.kind!=='image'||asset.provenance.source!=='derived')continue;
    const boardId=String(tag.boardId), sequence=Number(tag.sequence);
    const rows=boards.get(boardId)??new Map<number,Frame>();
    const row=rows.get(sequence);
    if(row)rows.set(sequence,{...row,tail:true,asset,issue:undefined});
    else if(tag.direct){
      try{
        let table=directTables.get(boardId);
        if(!table){
          const board=project.graph.nodes.find(n=>n.id===boardId);
          if(!board)continue;
          const source=storyboardSource(project,board);
          table=storyboardTable(source.text,source.generated);
          directTables.set(boardId,table);
        }
        const entry=table.rows[sequence-1];
        if(!entry)continue;
        rows.set(sequence,{node:video,basis:shotBasis(shotImagePrompt(table.shared,entry)),tail:true,asset});
        boards.set(boardId,rows);
      }catch{continue;}
    }
  }
  if(showUploads)for(const board of project.graph.nodes){
    const refs=board.params.shotModelImages;
    if(board.capabilityId!=='storyboard.plan'||!refs||typeof refs!=='object'||Array.isArray(refs))continue;
    const rows=boards.get(board.id)??new Map<number,Frame>();
    for(const [seq,value] of Object.entries(refs)){
      if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.assetId!=='string'||typeof value.basis!=='string')continue;
      const asset=project.assetIndex[value.assetId];
      if(asset?.kind==='image'&&asset.provenance.source==='upload')rows.set(Number(seq),{node:board,basis:value.basis,asset});
    }
    boards.set(board.id,rows);
  }
  return boards;
}

export function frameForRow(frames:StoryboardFrames|undefined,sequence:number,shared:string,row:ShotTableRow): {issue?:string;node?:StudioNode;asset?:StudioAsset} {
  const frame=frames?.get(sequence);
  if(!frame)return {issue:'待生图'};
  if(!matchesImageBasis(frame.basis,shared,row))return {issue:'首帧已过期'};
  return frame;
}
