import {createHash} from 'node:crypto';
import {lstat,open,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

// Trust chain: official Blender 4.5.18 Windows x64 ZIP SHA-256, then the
// complete zipfile-generated inventory bytes. Local installer claims are NOT trust.
const ZIP_SHA256='a30713554b8fe83e92114d7792a75cbc5204333b6edd886852c82195572a6c34';
const INVENTORY_SHA256='a5e93d69f4ae06db1c28f006ea1798ad612b49ccb76678a811fc5f04e67bc3da';
const EXE_SHA256='8959b9801e03f57181df777b851119c82259820bc765e43754bffb0468b4254f';
const FOLDER='blender-4.5.18-windows-x64';
const inventoryUrl=new URL('../../../../../tools/blender/official-inventory.json',import.meta.url);
const packagedInventoryUrl=new URL('./blender/official-inventory.json',import.meta.url);

// System-env enables no-bytecode, but must never expose host Python paths.
export function blenderProbeEnvironment(directory:string,source:NodeJS.ProcessEnv=process.env):NodeJS.ProcessEnv {
 const env:NodeJS.ProcessEnv={};
 for(const [key,value] of Object.entries(source))if(/^(SystemRoot|WINDIR|COMSPEC|LANG|LC_ALL)$/i.test(key))env[key]=value;
 const systemRoot=Object.entries(source).find(([key])=>/^SystemRoot$/i.test(key))?.[1];
 if(process.platform==='win32'&&systemRoot)env.PATH=path.join(systemRoot,'System32');
 return {...env,TEMP:directory,TMP:directory,TMPDIR:directory,
  APPDATA:directory,LOCALAPPDATA:directory,USERPROFILE:directory,
  BLENDER_USER_CONFIG:path.join(directory,'config'),BLENDER_USER_SCRIPTS:path.join(directory,'scripts'),
  BLENDER_USER_DATAFILES:path.join(directory,'datafiles'),BLENDER_USER_EXTENSIONS:path.join(directory,'extensions'),
  PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1',PYTHONUSERBASE:directory,
  PYTHONUTF8:'1',OMP_NUM_THREADS:'4',OPENBLAS_NUM_THREADS:'4'};
}
type Member={path:string;size:number;sha256:string;directory:boolean};
// Diagnostics only; never used as a persistent or metadata-only trust cache.
export const portableVerificationMetrics={elapsedMs:0,hashedFiles:0,hashedBytes:0};

async function noLinkedAncestors(location:string):Promise<void> {
 for(let current=path.resolve(location);;){
  const stat=await lstat(current);
  if(stat.isSymbolicLink()||!stat.isDirectory())throw new Error('Linked portable directory');
  const parent=path.dirname(current);if(parent===current)return;current=parent;
 }
}

async function snapshot(root:string):Promise<Map<string,string>> {
 const entries=new Map<string,string>();
 async function visit(directory:string,relative:string):Promise<void>{
  for(const name of await readdir(directory)){
   // Reject Windows aliases, ADS and noncanonical names even on other hosts.
   if(!name||/[\\/:\x00-\x1f]/.test(name)||/[. ]$/.test(name))throw new Error('Invalid portable path');
   const file=path.join(directory,name),stat=await lstat(file,{bigint:true});
   if(stat.isSymbolicLink()||(!stat.isFile()&&!stat.isDirectory())||(stat.isFile()&&stat.nlink!==1n))throw new Error('Linked portable member');
   const key=relative+'/'+name+(stat.isDirectory()?'/':'');
   entries.set(key,[stat.dev,stat.ino,stat.mode,stat.nlink,stat.size,stat.mtimeNs,stat.ctimeNs].join(':'));
   if(stat.isDirectory())await visit(file,relative+'/'+name);
  }
 }
 await visit(root,FOLDER);return entries;
}

// No executable is launched here. Every discovery rechecks the pinned inventory
// and every installed byte; __pycache__ and all other extra members fail closed.
// Writable installations still require a trusted writer: hashing is not an OS
// sandbox and cannot prevent a malicious concurrent writer after this returns.
export async function verifiedPortableBlenders(roots:string[]):Promise<string[]> {
 const started=performance.now(),result:string[]=[];
 portableVerificationMetrics.hashedFiles=0;portableVerificationMetrics.hashedBytes=0;
 try{
  const bytes=await readFile(inventoryUrl).catch(error=>{
   if(error.code!=='ENOENT')throw error;
   return readFile(packagedInventoryUrl);
  });
  if(createHash('sha256').update(bytes).digest('hex')!==INVENTORY_SHA256)return result;
  const inventory=JSON.parse(bytes.toString('utf8'));
  if(inventory.schemaVersion!==1||inventory.version!=='4.5.18'||inventory.zipSha256!==ZIP_SHA256)return result;
  const members:Member[]=inventory.members;
  const expected=new Map(members.filter(m=>m.path!==FOLDER+'/').map(m=>[m.path,m]));
  if(expected.get(FOLDER+'/blender.exe')?.sha256!==EXE_SHA256)return result;
  const candidates=[...new Set(roots.map(root=>path.resolve(root)))];
  for(const root of [...candidates]){
   const entries=await readdir(root,{withFileTypes:true}).catch(()=>[]);
   for(const entry of entries)if(entry.isDirectory()&&/^clean-runtime-\d+$/.test(entry.name))candidates.unshift(path.join(root,entry.name));
  }
  for(const root of [...new Set(candidates)])try{
   const directory=path.join(root,FOLDER);await noLinkedAncestors(directory);
   const before=await snapshot(directory);
   if(before.size!==expected.size||[...before.keys()].some(key=>!expected.has(key)))continue;
   for(const [relative,member] of expected){
    if(member.directory)continue;
    const file=await open(path.join(root,...relative.split('/')),'r');
    try{
     const stat=await file.stat();
     if(!stat.isFile()||stat.nlink!==1||stat.size!==member.size)throw new Error('Portable size mismatch');
     const hash=createHash('sha256');
     for await(const chunk of file.createReadStream({autoClose:false}))hash.update(chunk);
     portableVerificationMetrics.hashedFiles++;portableVerificationMetrics.hashedBytes+=stat.size;
     if(hash.digest('hex')!==member.sha256)throw new Error('Portable hash mismatch');
    }finally{await file.close();}
   }
   await noLinkedAncestors(directory);
   const after=await snapshot(directory);
   if(before.size!==after.size||[...before].some(([key,value])=>after.get(key)!==value))continue;
   result.push(path.join(directory,'blender.exe'));
  }catch{/* Missing, changed or noncanonical installations are not candidates. */}
 }catch{/* Missing or modified packaged inventory disables automatic portable discovery. */}
 finally{portableVerificationMetrics.elapsedMs=performance.now()-started;}
 return result;
}
