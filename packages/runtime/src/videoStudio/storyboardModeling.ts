import type {StudioAsset,StudioNode,VideoProject} from './model';
import {parseTimedPrompt} from './timedPrompt';
import {parseShotTable,timeShotTable,type ShotTableRow} from './shotTable';
import {readTimedShot,readyShotFrame,shotBasis,shotImagePrompt,matchesImageBasis,storyboardSource,storyboardTable} from './timedShots';

export function uploadedModelFrame(board:StudioNode,row:ShotTableRow,sequence:number,shared:string,project:VideoProject){
  const refs=board.params.shotModelImages;
  if(!refs || typeof refs!=='object'||Array.isArray(refs))return;
  const link=refs[String(sequence)];
  if(!link)return;
  if(typeof link!=='object'||Array.isArray(link)||!matchesImageBasis(link.basis,shared,row)||typeof link.assetId!=='string')
    throw Error('第 '+sequence+' 镜画面已变更，请重新指定建模参考图。');
  const asset=project.assetIndex[link.assetId];
  if(!asset?.uri || asset.kind!=='image'||asset.provenance.source!=='upload')throw Error('第 '+sequence+' 镜建模参考图已失效，请重新上传。');
  return asset;
}

export function modelFrameParams(board:StudioNode,row:ShotTableRow,sequence:number,shared:string,assetId?:string){
  const old=board.params.shotModelImages;
  const refs=old && typeof old==='object'&&!Array.isArray(old)?{...old}:{};
  if(assetId)refs[String(sequence)]={assetId,basis:shotBasis(shotImagePrompt(shared,row))};
  else delete refs[String(sequence)];
  return {...board.params,shotModelImages:refs};
}

export function boardFrame(project:VideoProject,board:StudioNode,table:ReturnType<typeof storyboardTable>,sequence:number){
  const row=table.rows[sequence-1];
  if(!row)throw Error('分镜编号超出当前表格。');
  const upload=uploadedModelFrame(board,row,sequence,table.shared,project);
  if(upload)return upload;
  const generated=readyShotFrame(project,board,table,sequence);
  return generated && project.assetIndex[generated.assetId];
}

/** Walk backwards only as far as the nearest usable image. Never pay for a
 * prior shot already anchored by an upload or an existing generated still. */
export function missingFrameChain(project:VideoProject,boardId:string,targets:number[]){
  const board=project.graph.nodes.find(n=>n.id===boardId);
  if(!board)throw Error('分镜表不存在。');
  const source=storyboardSource(project,board),table=storyboardTable(source.text,source.generated);
  const missing=new Set<number>();
  for(const sequence of targets){
    if(!Number.isInteger(sequence)||sequence<1||sequence>table.rows.length)throw Error('分镜编号无效。');
    for(let n=sequence;n>0&&!missing.has(n);n--){
      if(boardFrame(project,board,table,n))break;
      missing.add(n);
    }
  }
  return [...missing].sort((a,b)=>a-b);
}

export function previousShotImage(project:VideoProject,node:StudioNode){
  const shot=readTimedShot(node);
  if(shot?.role!=='image'||shot.sequence===1)return;
  const board=project.graph.nodes.find(n=>n.id===shot.boardId);
  if(!board)throw Error('分镜表不存在。');
  const source=storyboardSource(project,board);
  const image=boardFrame(project,board,storyboardTable(source.text,source.generated),shot.sequence-1);
  if(!image)throw Error('第 '+(shot.sequence-1)+' 镜首帧尚未就绪，请先补齐前镜。');
  return image;
}

export type SceneBoardInput={boardId:string;sequences:number[];missing:number[];text:string;duration:number;frames:Array<{sequence:number;asset:StudioAsset}>};
/** Read the connected board at authorization, never infer references by asset order. */
export function sceneBoardInput(project:VideoProject,nodeId:string):SceneBoardInput|undefined{
  const node=project.graph.nodes.find(n=>n.id===nodeId);
  if(node?.capabilityId!=='model.generate')return;
  const tag=node.params.storyboardScene;
  const shot=tag&&typeof tag==='object'&&!Array.isArray(tag)?tag:undefined;
  const link=project.graph.edges.find(e=>e.targetNodeId===nodeId&&e.targetPortId==='storyboard'&&e.sourcePortId==='storyboard');
  const expected=shot?.boardId??node.params.storyboardSequence;
  if(expected && link?.sourceNodeId!==expected)throw Error('建模节点的分镜连线已变化，请重新关联分镜表。');
  if(!link)return;
  const board=project.graph.nodes.find(n=>n.id===link.sourceNodeId);
  if(!board)throw Error('分镜表已移除。');
  const source=storyboardSource(project,board);
  if(!expected && !board.params.shotModelImages && !source.generated && !parseShotTable(source.text) && !parseTimedPrompt(source.text))
    throw Error('请先在分镜表导入时间段或填写结构化镜头，不能用生成说明代替分镜。');
  const table=storyboardTable(source.text,source.generated);
  const rows=timeShotTable(table);
  const selected=shot?rows.filter(r=>r.sequence===shot.sequence):rows;
  if(!selected.length)throw Error('原建模镜头已删除，请重新选择。');
  const frames:SceneBoardInput['frames']=[];
  const text=selected.map(row=>{
    const asset=boardFrame(project,board,table,row.sequence);
    if(asset)frames.push({sequence:row.sequence,asset});
    const fps=project.renderSettings.fps;
    const start=shot?0:row.start,end=shot?row.duration:row.end;
    const first=Math.round(start*fps)+1, last=Math.round(end*fps);
    const interval='第 '+row.sequence+' 镜 '+start+'–'+end+' 秒（第 '+first+'–'+last+' 帧）';
    return [interval,row.framing,row.description,row.action&&'动作与对白：'+row.action,row.motion&&'运镜：'+row.motion,row.analysis,asset?'按本镜参考图建模':''].filter(Boolean).join(' · ');
  });
  const guide=['按当前分镜表确定画面、时间和运镜；如旧文字与表格冲突，以此表为准。',table.shared,...text,
    frames.length?'随请求附上第 '+frames.map(f=>f.sequence).join('、')+' 镜参考图，按此顺序从左到右、从上到下阅读。依照对应图片的主体比例、形体、材质和配色建模，保留分镜动作与镜头连续性。':''].filter(Boolean).join('\n');
  const duration=shot?selected[0].duration:rows.at(-1)!.end;
  const sequences=selected.map(r=>r.sequence);
  const available=new Set(frames.map(f=>f.sequence));
  return {boardId:board.id,sequences,missing:sequences.filter(n=>!available.has(n)),text:guide,frames,duration};
}
