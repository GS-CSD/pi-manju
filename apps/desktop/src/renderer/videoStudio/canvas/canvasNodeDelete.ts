import type{VideoProject,ProjectOperation}from'@jarvis/runtime/videoStudio/browser';
export function canvasNodeDeleteOperations(project:VideoProject,nodeId:string,locked:boolean):ProjectOperation[]{
 if(locked)throw Error('当前有任务或项目操作，暂不能删除节点');
 if(!project.graph.nodes.some(n=>n.id===nodeId))throw Error('节点已不存在，请刷新选择');
 if(project.graph.nodes.some(n=>['running','queued','retrying','paused'].includes(n.status)))throw Error('请先核对活动任务再删除节点');
 return[{type:'removeNode',nodeId}];
}
