import type{VideoProject,StudioNode}from'@jarvis/runtime/videoStudio/browser';
/** Provider-neutral preparation only; no synthetic task or submission without a backend. */
export function ImageModelPreparation({project,node,disabled,onParams}:{project:VideoProject;node:StudioNode;disabled:boolean;onParams(params:StudioNode['params']):void}){
 const selected=typeof node.params.reconstructionSourceAssetId==='string'?node.params.reconstructionSourceAssetId:'';
 const images=Object.values(project.assetIndex).filter(a=>a.kind==='image');const source=images.find(a=>a.id===selected);
 return <details className="web-scene-reference" aria-label="图片转3D准备"><summary>参考图片 · 可选{source?' · 已关联':''}</summary><div>
  <label>本项目参考图片<select aria-label="图片转3D参考图" disabled={disabled} value={source?selected:''} onChange={event=>{const params={...node.params};if(event.target.value)params.reconstructionSourceAssetId=event.target.value;else delete params.reconstructionSourceAssetId;onParams(params)}}><option value="">选择已导入或生成的图片</option>{images.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
  <p role="status">{source?'参考图已关联，仅保存在当前项目。':'选择一张图片，作为后续场景设计的参考。'}</p>
  <small>图片重建模型服务尚未接通，当前不会上传图片或生成网格。</small>
 </div></details>
}
