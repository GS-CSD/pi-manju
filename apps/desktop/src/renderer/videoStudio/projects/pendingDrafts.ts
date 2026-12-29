import {parseVideoProject,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {SaveStoredProjectInput,StoredStudioProject} from '../../../projectDatabase';
import {isBrowserProjectDeleted} from './projectDeletionMarker';

export const DATABASE_PENDING_KEY='jarvis.videoStudio.pendingDatabase.v1';
export const draftPrefix='jarvis.videoStudio.pendingDatabase.v2:';
export const projectPrefix=(id:string)=>draftPrefix+encodeURIComponent(id)+':';
export type Draft={key:string;raw:string;project:VideoProject;expectedVersion:number|null;time?:string;session?:string};

export function readDrafts(){
  const drafts:Draft[]=[];
  let unreadable=false;
  const keys=[DATABASE_PENDING_KEY];
  for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    if(key?.startsWith(draftPrefix))keys.push(key);
  }
  for(const key of keys){
    const raw=localStorage.getItem(key);
    if(raw===null)continue;
    try{
      const data=JSON.parse(raw);
      const project=parseVideoProject(data.project);
      const {expectedVersion,session,time,token}=data;
      if(expectedVersion!==null&&(!Number.isSafeInteger(expectedVersion)||expectedVersion<1))throw Error();
      if(key!==DATABASE_PENDING_KEY && (typeof session!=='string'||!session||typeof token!=='string'||!token||
          key!==projectPrefix(project.id)+session+':'+token||typeof time!=='string'||!Number.isFinite(Date.parse(time))))throw Error();
      if(!isBrowserProjectDeleted(project.id))drafts.push({key,raw,project,expectedVersion,
        ...(key===DATABASE_PENDING_KEY?{}:{time,session})});
    }catch{unreadable=true;}
  }
  return {drafts:drafts.sort((a,b)=>(b.time??'').localeCompare(a.time??'')),unreadable};
}

export function confirmed(record:StoredStudioProject, project:VideoProject){
  return record.version>0 && record.project.id===project.id &&
    JSON.stringify(parseVideoProject(record.project))===JSON.stringify(parseVideoProject(project));
}

export function clearExact(draft:Draft){
  if(localStorage.getItem(draft.key)===draft.raw)localStorage.removeItem(draft.key);
}

// Never inherit sessionStorage. A duplicated tab has a cloned sessionStorage but
// must not be able to overwrite the opener's edits. Each snapshot has a unique
// address so an acknowledgement cannot remove its successor (including A-B-A).
export class DraftWriter {
  readonly session=crypto.randomUUID();
  private current=new Map<string,Draft>();
  write(input:SaveStoredProjectInput){
    const id=input.project.id;
    if(isBrowserProjectDeleted(id))return;
    const prior=this.current.get(id);
    if(prior&&prior.expectedVersion===input.expectedVersion&&JSON.stringify(prior.project)===JSON.stringify(input.project)
       &&localStorage.getItem(prior.key)===prior.raw)return prior;
    const token=crypto.randomUUID(),time=new Date().toISOString(),session=this.session;
    const key=projectPrefix(id)+session+':'+token;
    const raw=JSON.stringify({...input,session,time,token});
    localStorage.setItem(key,raw);
    const draft={...input,key,raw,time,session};
    this.current.set(id,draft);
    // Replace only this document's previous autosave after the new write succeeds.
    if(prior)clearExact(prior);
    return draft;
  }
  acknowledge(draft:Draft){
    clearExact(draft);
    if(this.current.get(draft.project.id)===draft)this.current.delete(draft.project.id);
  }
}
