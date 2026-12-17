import type {Connection} from '@xyflow/react';

export type StudioConnectionOrigin={nodeId:string;id?:string|null;type:'source'|'target'};
export type StudioPortFeedback='origin'|'valid'|'invalid';

/** Observe the SDK's real drag/click origin, never its per-frame cursor position. */
export function selectStudioConnectionOrigin(state:{connection:{fromHandle:StudioConnectionOrigin|null};connectionClickStartHandle:StudioConnectionOrigin|null}):StudioConnectionOrigin|null {
 const handle=state.connection.fromHandle??state.connectionClickStartHandle;
 return handle?.id ? handle : null;
}
export function sameStudioConnectionOrigin(a:StudioConnectionOrigin|null,b:StudioConnectionOrigin|null):boolean {
 return a===b || Boolean(a&&b&&a.nodeId===b.nodeId&&a.id===b.id&&a.type===b.type);
}
/** Strict direction is an SDK interaction constraint. Business validity comes
 * exclusively from the same validator used by React Flow and final submission. */
export function studioPortFeedback(origin:StudioConnectionOrigin|null,nodeId:string,portId:string,type:'source'|'target',connectable:boolean,allowed?: (connection:Connection)=>boolean):StudioPortFeedback|undefined {
 if(!origin?.id || !connectable)return;
 if(origin.nodeId===nodeId&&origin.id===portId&&origin.type===type)return 'origin';
 if(origin.type===type)return 'invalid';
 if(!allowed)return;
 const connection:Connection=origin.type==='source'
  ? {source:origin.nodeId,sourceHandle:origin.id,target:nodeId,targetHandle:portId}
  : {source:nodeId,sourceHandle:portId,target:origin.nodeId,targetHandle:origin.id};
 return allowed(connection)?'valid':'invalid';
}
export function studioPortFeedbackText(feedback:StudioPortFeedback|undefined):string|undefined {
 return feedback==='origin'?'连线起点；再点可取消点选':feedback==='valid'?'可连接；不代表素材或执行已就绪':feedback==='invalid'?'当前端口不能相连':undefined;
}
