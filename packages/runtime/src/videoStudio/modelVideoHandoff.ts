import type {VideoProject,StudioNode}from'./model';
import type {ProjectOperation}from'./patch';
export function modelVideoHandoff(project:VideoProject,nodeId:string):{node:StudioNode;operations:ProjectOperation[]}{
 const source=project.graph.nodes.find(n=>n.id===nodeId);if(source?.capabilityId!=='model.generate'||source.status!=='succeeded'||source.outputAssetIds.length!==1)throw Error('请先应用已核验的建模GLB');
 const asset=project.assetIndex[source.outputAssetIds[0]];if(!asset||asset.kind!=='model'||!asset.checksum||asset.provenance.nodeId!==source.id)throw Error('原建模资产缺失或不可核验');
 let file:URL;try{file=new URL(asset.uri)}catch{throw Error('建模资产路径无效')};if(file.protocol!=='file:'||file.host||!file.pathname.endsWith('.glb'))throw Error('只支持本地GLB');
 const id=`${source.id}_mp4`;if(project.graph.nodes.some(n=>n.id===id))throw Error('已有对应MP4节点，请选择它核对/渲染，不重复创建');
 const node:StudioNode={id,title:`${source.title} · MP4参考`,capabilityId:'blender.video',capabilityVersion:'1',position:{x:source.position.x+380,y:source.position.y},inputs:{},params:{modelPath:decodeURIComponent(file.pathname),modelAssetId:asset.id,modelAssetChecksum:asset.checksum,width:720,height:720,durationSeconds:4,fps:24,orbitDegrees:120},approval:'required',status:'draft',outputAssetIds:[]};
 return{node,operations:[{type:'addNode',node}]};
}
