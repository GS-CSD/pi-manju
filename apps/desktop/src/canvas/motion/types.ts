export type MotionRenderTask = {
  id: string; projectId: string; nodeId: string; sourceRevision: string; sourceHash: string;
  status: 'running'|'succeeded'|'failed'|'cancelled'|'interrupted'|'stale';
  progress: number; message: string; createdAt: string; updatedAt: string;
  resultRevision?: string; outputAssetId?: string; outputNodeId?: string;
};
export type MotionTaskRef = {projectId:string; taskId?:string};
export type MotionRenderStart = {projectId:string; nodeId:string; baseRevision:string; requestId:string};
