import type {VideoStudioBridge} from '../videoStudioBridge';
import type {createProjectDatabase} from '../projectDatabase';
import {prepareProjectFileDeletion, otherPrivateFileReferences} from './projectDeletionFiles';

export type DeleteStoredProjectInput={id:string;expectedVersion:number;confirmationTitle:string};
export type ProjectDeletionResult={id:string;status:'pending_browser_cleanup'|'deleted';warnings:string[]};
export class ProjectDeletionError extends Error {}
const busy=()=>new ProjectDeletionError('仍有操作或任务进行中，请等待结束并核对任务后再删除项目。');
const deleted=()=>new ProjectDeletionError('项目正在删除或已删除，旧页面不能继续读取或写入，请返回项目中心。');

/** One host-owned exclusive gate, shared with every preview request. No model tool
 * exposes deletion; neither caller-supplied paths nor external media are removed. */
export function withProjectDeletion(bridge:VideoStudioBridge,deps:{
  directory:string;projects:ReturnType<typeof createProjectDatabase>;
  execution:{assertProjectDeletable(id:string):Promise<void>;deleteProjectHistory(id:string):Promise<void>;otherProjectReferences(id:string):Promise<string[]>};
  isAgentBusy():boolean;
}):VideoStudioBridge {
  let deleting=false,inFlight=0;
  async function remove(raw:DeleteStoredProjectInput,finish:boolean):Promise<ProjectDeletionResult>{
    if(!raw||Object.keys(raw).some(key=>!['id','expectedVersion','confirmationTitle'].includes(key))||
      typeof raw.id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(raw.id)||!Number.isSafeInteger(raw.expectedVersion)||raw.expectedVersion<1||typeof raw.confirmationTitle!=='string')throw new ProjectDeletionError('删除项目请求无效。');
    if(deleting||inFlight||deps.isAgentBusy())throw busy();
    deleting=true;
    try{
      await deps.execution.assertProjectDeletable(raw.id);
      const record=await deps.projects.deletionSnapshot(raw.id);
      if(!record||record.version!==raw.expectedVersion||record.project.title!==raw.confirmationTitle)throw new ProjectDeletionError('项目名称或版本已变化，未删除；请刷新后重新确认。');
      const assetIds=await deps.projects.deletionAssetIds(raw.id);
      const references=[...await deps.projects.otherProjectReferences(raw.id),...await deps.execution.otherProjectReferences(raw.id),...await otherPrivateFileReferences(deps.directory,raw.id,assetIds)];
      const plan=await prepareProjectFileDeletion(deps.directory,raw.id,assetIds,references);
      await deps.projects.beginDelete(raw);
      // Pending rows remain visible for a retry after disk/browser cleanup errors.
      const result=await plan.execute();
      await deps.execution.deleteProjectHistory(raw.id);
      if(finish)await deps.projects.finishDelete(raw.id);
      return {id:raw.id,status:finish?'deleted':'pending_browser_cleanup',warnings:[...result.warnings,'云端副本、云端上传回执及无法确认归属的旧缓存保留；外部原始文件和另存成片未删除。']};
    }catch(error){
      if(error instanceof ProjectDeletionError)throw error;
      throw new ProjectDeletionError('项目删除未完成：请先核对是否仍有任务、项目版本变化或存储错误，再刷新重试。部分清理可能已完成，未删除共享素材或外部原文件。');
    }finally{deleting=false;}
  }
  const stringProjectMethods=new Set(['getStoredProject','getProjectPiInstance','listJobs','listAutonomousNodes','getPiToolApprovals']);
  const wrapped={...bridge};
  for(const [method,call] of Object.entries(bridge)) {
    if(typeof call!=='function')continue;
    Reflect.set(wrapped,method,async(...args:unknown[])=>{
    const input=args[0];
    if(deleting)throw busy();
    inFlight++;
    try{
      const value=input&&typeof input==='object'?input as {projectId?:unknown;project?:{id?:unknown};id?:unknown}:undefined;
      const projectId=stringProjectMethods.has(method)&&typeof input==='string'?input:
        method==='removeStoredProject'?value?.id:value?.projectId??value?.project?.id;
      if(typeof projectId==='string'&&await deps.projects.isDeleted(projectId))throw deleted();
      return await Reflect.apply(call,bridge,args);
    }finally{inFlight--;}
    });
  }
  return {...wrapped,deleteStoredProject:input=>remove(input,false),finishStoredProjectDeletion:input=>remove(input,true)};
}
