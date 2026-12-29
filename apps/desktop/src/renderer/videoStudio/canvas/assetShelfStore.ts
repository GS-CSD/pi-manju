import type {VideoProject,StudioAsset} from '@jarvis/runtime/videoStudio/browser';

export type SharedFile={id:string;name:string;kind:string;file:Blob};
// Explicit copies only. No scan of other project databases or private file paths.
export function shelf(action:'list'|'save'|'remove',item?:SharedFile){
  return new Promise<SharedFile[]>((resolve,reject)=>{
    const request=indexedDB.open('studio.shared.media.v1',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('copies',{keyPath:'id'});
    request.onerror=()=>reject(Error('本机共享库不可用。'));
    request.onsuccess=()=>{
      const db=request.result;
      const tx=db.transaction('copies',action==='list'?'readonly':'readwrite');
      const store=tx.objectStore('copies');
      tx.onabort=tx.onerror=()=>{db.close();reject(Error('共享库操作失败，请检查本机空间。'));};
      if(action==='save'&&item)store.put(item);
      if(action==='remove'&&item)store.delete(item.id);
      const all=store.getAll();
      tx.oncomplete=()=>{db.close();resolve(all.result);};
    };
  });
}

function refers(value:unknown,asset:StudioAsset):boolean{
  if(typeof value==='string')return value===asset.id||value===asset.uri||value.includes('asset:'+asset.id);
  if(value&&typeof value==='object')return Object.entries(value).some(([key,v])=>key===asset.id||refers(v,asset));
  return false;
}
export function assetUses(p:VideoProject,a:StudioAsset){
  const uses:string[]=[];
  if(p.coverAssetId===a.id)uses.push('项目封面');
  if(refers(p.brief,a))uses.push('项目简报或参考卡');
  if(refers(p.graph.styleCards,a))uses.push('风格卡');
  if(refers(p.production,a))uses.push('制作计划');
  for(const n of p.graph.nodes)if(refers(n,a))uses.push('节点 · '+n.title);
  for(const c of p.timeline.clips)if(refers(c,a))uses.push('时间线 · '+c.startSeconds+' 秒');
  for(const other of Object.values(p.assetIndex))if(other.id!==a.id&&refers(other,a))uses.push('派生素材 · '+other.name);
  return uses;
}
export function removeLocalRecord(p:VideoProject,id:string){
  const a=p.assetIndex[id];
  if(!a||a.provenance.source!=='upload'||!a.uri.startsWith('blob:')||assetUses(p,a).length)throw Error('素材不存在、仍被使用或并非本地导入。');
  const assetIndex={...p.assetIndex};delete assetIndex[id];
  return {...p,assetIndex};
}
