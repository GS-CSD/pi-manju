import {lstat, readdir, readFile, realpath, unlink, rmdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const fail=()=>Error('项目文件归属无法安全确认，未完成删除；请保留备份并检查本地存储。');
const missing=(e:unknown)=>(e as NodeJS.ErrnoException)?.code==='ENOENT';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
/** Only host-owned roots are traversed. Never turn an asset URI into a deletion target. */
export async function prepareProjectFileDeletion(directory:string, id:string, assetIds:string[], references:string[]) {
  if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(id))throw fail();
  const root=await realpath(directory);
  const digest=hash(id);
  const owned=[`outputs/${id}`,`scene-reviews/${digest}`,`pi-agent/sessions/${digest}`,`pi-agent/dsh-attachments/${digest}`];
  const files:string[]=[], folders:string[]=[], warnings:string[]=[];
  let entries=0;
  async function checked(relative:string){
    const segments=relative.split('/');let current=root;
    for(const segment of segments){
      if(!segment || segment==='.' || segment==='..')throw fail();
      current=path.join(current,segment);
      try {if((await lstat(current)).isSymbolicLink())throw fail();}catch(e){if(missing(e))return false;throw e;}
    }
    return true;
  }
  async function walk(relative:string){
    if(++entries>50000)throw fail();
    if(!await checked(relative))return;
    const info=await lstat(path.join(root,relative));
    if(info.isFile()){files.push(relative);return;}
    if(!info.isDirectory())throw fail();
    folders.push(relative);
    for(const name of await readdir(path.join(root,relative)))await walk(`${relative}/${name}`);
  }
  for(const relative of owned)await walk(relative);
  // Binding names have a verifiable project+asset identity; unknown legacy upload
  // receipts remain untouched (they also describe cloud assets, not local bytes).
  for(const assetId of new Set(assetIds))await walk(`media-storage/bindings/${hash(JSON.stringify([id,assetId]))}.json`);
  const text=references.map(raw=>{try{return decodeURIComponent(raw.replace(/\\\//g,'/'));}catch{return raw.replace(/\\\//g,'/');}}).join('\n');
  if(Buffer.byteLength(text)>128*1024*1024)throw fail();
  const candidates=new Set<string>();
  function collect(value:unknown,depth=0){
    if(depth>100)throw fail();
    if(typeof value==='string'){
      candidates.add(value);
      for(const match of value.matchAll(/(?:file:\/\/|\/api\/jarvis\/studio-(?:image|media)\/)[^\s"'<>]+/g)){
        candidates.add(match[0]); candidates.add(match[0].replace(/[),.;\]}]+$/g,''));
      }
    }else if(Array.isArray(value))for(const item of value)collect(item,depth+1);
    else if(value&&typeof value==='object')for(const item of Object.values(value))collect(item,depth+1);
    if(candidates.size>100000)throw fail();
  }
  for(const raw of references){let parsed:unknown;try{parsed=JSON.parse(raw);}catch{parsed=raw;}collect(parsed);}
  const canonical=new Set<string>();
  for(const candidate of candidates){
    let target:string|undefined;
    if(candidate.startsWith('file:')){try{target=fileURLToPath(new URL(candidate));}catch{throw fail();}}
    else if(candidate.startsWith('/api/jarvis/studio-')){
      const pathname=new URL(candidate,'http://local.invalid').pathname;
      const match=/^\/api\/jarvis\/studio-(?:image|media)\/(.+)$/.exec(pathname);
      if(match)try{target=path.resolve(root,'outputs',decodeURIComponent(match[1]));}catch{throw fail();}
    }else if(path.isAbsolute(candidate))target=path.normalize(candidate);
    if(target){canonical.add(target);try{canonical.add(await realpath(target));}catch(e){if(!missing(e)&&(e as NodeJS.ErrnoException).code!=='ENOTDIR')throw fail();}}
  }
  const isShared=(file:string)=>{
    const absolute=path.join(root,file);
    const suffix=file.startsWith('outputs/')?file.slice('outputs/'.length):undefined;
    return canonical.has(absolute)||[absolute,pathToFileURL(absolute).href,...suffix?[`/api/jarvis/studio-image/${suffix}`,`/api/jarvis/studio-media/${suffix}`]:[]].some(value=>text.includes(value));
  };
  const retained=files.filter(isShared);
  if(retained.length)warnings.push(`保留 ${retained.length} 个仍被其他项目或历史引用的本地文件。`);
  return {async execute(){
    for(const file of files.filter(file=>!retained.includes(file))){
      if(!await checked(file))continue;
      const info=await lstat(path.join(root,file));if(!info.isFile())throw fail();
      await unlink(path.join(root,file));
    }
    for(const folder of folders.reverse()){
      if(!await checked(folder))continue;
      try{await rmdir(path.join(root,folder));}catch(e){if(!missing(e)&&(e as NodeJS.ErrnoException).code!=='ENOTEMPTY')throw e;}
    }
    return {warnings};
  }};
}

/** References from private evidence/media receipts: bounded and never follow links. */
export async function otherPrivateFileReferences(directory:string,id:string,assetIds:string[]):Promise<string[]> {
  const root=await realpath(directory), own=hash(id), values:string[]=[];let bytes=0,count=0;
  const bindings=new Set(assetIds.map(assetId=>`${hash(JSON.stringify([id,assetId]))}.json`));
  async function walk(relative:string){
    const file=path.join(root,relative);let info;
    try{
      let ancestor=root;
      for(const part of relative.split('/')){ancestor=path.join(ancestor,part);if((await lstat(ancestor)).isSymbolicLink())throw fail();}
      info=await lstat(file);
    }catch(e){if(missing(e))return;throw e;}
    if(++count>20000||info.isSymbolicLink())throw fail();
    if(info.isDirectory()){for(const name of await readdir(file)){
      if(['scene-reviews','pi-agent/sessions','pi-agent/dsh-attachments'].includes(relative)&&name===own)continue;
      if(relative==='outputs'&&(name===id||name==='autonomous-nodes.json'))continue;
      if(relative==='media-storage/bindings'&&bindings.has(name))continue;
      await walk(`${relative}/${name}`);
    }return;}
    if(!info.isFile())throw fail();
    if(!/\.(json|jsonl|py)$/.test(relative))return;
    bytes+=info.size;if(bytes>64*1024*1024)throw fail();
    values.push(await readFile(file,'utf8'));
  }
  for(const folder of ['scene-reviews','outputs','pi-agent/sessions','pi-agent/dsh-attachments','media-storage/bindings'])await walk(folder);
  return values;
}
