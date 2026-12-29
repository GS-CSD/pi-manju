import { randomUUID } from "node:crypto";
import { mkdir, open, rm } from "node:fs/promises";
import {renameSync,statSync} from 'node:fs';
import {commitSnapshot} from './jobAdmission';
import path from "node:path";
import { z } from "zod";
import { parseVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

export type CanvasWorkflowStore = { recovered?(runs:CanvasWorkflowRun[]):void; load(): Promise<CanvasWorkflowRun[]>; save(runs: CanvasWorkflowRun[], options?: { immutableSnapshots: true }): Promise<void> };
const LIMIT = 32 * 1024 * 1024;
const recordSchema = z.object({
  id: z.string().min(1), projectId: z.string().min(1), baseRevision: z.string().min(1),
  sequence: z.number().int().nonnegative().optional(),
  activeNodeIds: z.array(z.string()).max(64).optional(),
  scheduling: z.object({ maxActiveNodes: z.number().int().min(1).max(4), maxPerWorkflow: z.number().int().min(1).max(4), maxPerConnection: z.number().int().min(1).max(4) }).strict().optional(),
  status: z.enum(["queued", "running", "stopping", "stopped", "succeeded", "failed", "paused"]),
  plan: z.object({ executeNodeIds: z.array(z.string()), reusedNodeIds: z.array(z.string()), blockers: z.array(z.string()) }).strict(),
  project: z.unknown(), jobs: z.record(z.unknown()), activeNodeId: z.string().optional(), error: z.string().optional(), completedNodeIds: z.array(z.string())
}).strict();

export function parseStoredWorkflows(input: unknown): CanvasWorkflowRun[] {
  const envelope = z.object({ version: z.literal(1), runs: z.array(recordSchema).max(16) }).strict().parse(input);
  const ids = new Set<string>();
  return envelope.runs.map(value => {
    if (ids.has(value.id)) throw new Error("流程存档包含重复记录。"); ids.add(value.id);
    const project = parseVideoProject(value.project);
    const execution = new Set(value.plan.executeNodeIds);
    const nodes = new Set(project.graph.nodes.map(node=>node.id));
    if (value.activeNodeIds && (new Set(value.activeNodeIds).size !== value.activeNodeIds.length
      || value.activeNodeIds.some(id => !execution.has(id)) || value.activeNodeId !== value.activeNodeIds[0])) throw new Error("并行流程活动节点不匹配。");
    if (project.id !== value.projectId || execution.size !== value.plan.executeNodeIds.length
      || value.plan.executeNodeIds.some(id => !nodes.has(id)) || value.plan.reusedNodeIds.some(id=>!nodes.has(id))
      || new Set(value.completedNodeIds).size !== value.completedNodeIds.length
      || value.completedNodeIds.some(id => !execution.has(id)) || (value.activeNodeId && !execution.has(value.activeNodeId))) throw new Error("流程存档与项目节点不匹配。");
    const jobs = Object.fromEntries(Object.entries(value.jobs).map(([nodeId, raw]) => {
      const job = parseVideoStudioJob(raw);
      if (!execution.has(nodeId) || job.nodeId !== nodeId || job.projectId !== project.id) throw new Error("流程任务归属校验失败。");
      return [nodeId, job];
    }));
    if (value.completedNodeIds.some(id => jobs[id]?.status !== "succeeded")) throw new Error("已完成节点缺少成功任务记录。");
    return { ...value, project, jobs } as CanvasWorkflowRun;
  });
}

/** Merge only locally changed runs. Never replace a newer receipt from a peer. */
export function createJsonCanvasWorkflowStore(filePath: string): CanvasWorkflowStore {
  let writes = Promise.resolve();
  // Only opt-in, detached snapshots can be reused by identity. Direct callers
  // may edit a record in place between saves, even without changing sequence.
  const validated = new WeakMap<CanvasWorkflowRun, string>();
  function serialize(runs: CanvasWorkflowRun[], immutable: boolean) {
    if (!immutable) runs=parseStoredWorkflows({version:1,runs});
    if (runs.length > 16) throw new Error("流程记录容量已满。");
    const ids = new Set<string>();
    const rows = runs.map(run => {
      if (ids.has(run.id)) throw new Error("流程存档包含重复记录。");
      ids.add(run.id);
      let row = validated.get(run);
      if (row === undefined) {
        row = JSON.stringify(parseStoredWorkflows({ version: 1, runs: [run] })[0]);
        validated.set(run, row);
      }
      return row;
    });
    return new Map(runs.map((run,i)=>[run.id,rows[i]]));
  }
  type Rows=Map<string,string>;
  let local:Rows=new Map(), base:Rows=new Map();
  let cache:{stamp:string;rows:Rows}|undefined;
  function stamp(stat:{ino:bigint;ctimeNs:bigint;size:bigint}){
    return [stat.ino,stat.ctimeNs,stat.size].join(':');
  }
  function current(){
    try{return stamp(statSync(filePath,{bigint:true}));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return '';throw error;}
  }
  async function read(){
    if(cache&&cache.stamp===current())return cache;
    let file;
    try{file=await open(filePath,'r');}
    catch(error){
      if((error as NodeJS.ErrnoException).code==='ENOENT')return {stamp:'',rows:new Map<string,string>()};
      throw error;
    }
    try{
      const stat=await file.stat({bigint:true});
      if(stat.size>LIMIT)throw Error('流程存档超过 32 MB，请先归档旧项目。');
      const runs=parseStoredWorkflows(JSON.parse(await file.readFile('utf8')));
      return {stamp:stamp(stat),rows:serialize(runs,true)};
    }finally{await file.close();}
  }
  async function publish(next:Rows){
    await mkdir(path.dirname(filePath),{recursive:true});
    for(let attempt=0;attempt<8;attempt++){
      const disk=await read();
      const merged=new Map(disk.rows);
      for(const id of new Set([...local.keys(),...next.keys()])){
        const row=next.get(id);
        if(row===local.get(id))continue;
        if(disk.rows.get(id)!==base.get(id)&&disk.rows.get(id)!==row)
          throw Error('另一窗口已更新流程，未覆盖其记录。');
        if(row===undefined)merged.delete(id);else merged.set(id,row);
      }
      const snapshot='{"version":1,"runs":['+[...merged.values()].join(',')+']}';
      if(merged.size>16||Buffer.byteLength(snapshot)>LIMIT)throw Error('流程存档超过容量，请先归档旧项目。');
      const temp=filePath+'.'+randomUUID()+'.tmp';
      try{
        const file=await open(temp,'wx',0o600);
        try{await file.writeFile(snapshot,'utf8');await file.sync();}finally{await file.close();}
        let committed=false;
        await commitSnapshot(path.dirname(filePath),()=>{
          if(current()!==disk.stamp)return;
          renameSync(temp,filePath);
          cache={stamp:current(),rows:merged};
          committed=true;
        });
        if(!committed)continue;
        for(const id of new Set([...local.keys(),...next.keys()])){
          if(local.get(id)===next.get(id))continue;
          if(next.has(id))base.set(id,next.get(id)!);else base.delete(id);
        }
        local=next;
        return;
      }finally{await rm(temp,{force:true});}
    }
    throw Error('流程存档持续变化，已停止写入。');
  }
  return {
    async load(){
      await writes;
      cache=await read();
      local=new Map(cache.rows);base=new Map(local);
      return [...local.values()].map(row=>JSON.parse(row) as CanvasWorkflowRun);
    },
    // Loading a live peer's journal pauses our view only.
    recovered(runs){local=serialize(runs,false);},
    save(runs,options){
      const next=serialize(runs,!!options?.immutableSnapshots);
      const write=writes.then(()=>publish(next));
      writes=write.catch(()=>{});
      return write;
    }
  };
}
