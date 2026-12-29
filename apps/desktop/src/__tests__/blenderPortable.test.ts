import {createHash} from 'node:crypto';
import {cp,mkdir,mkdtemp,readFile,readdir,rm,symlink,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({tamperInventory:false}));
vi.mock('node:fs/promises',async importOriginal=>{
 const actual=await importOriginal<typeof import('node:fs/promises')>();
 return {...actual,readFile:async(...args:Parameters<typeof actual.readFile>)=>{
  const bytes=await actual.readFile(...args);
  if(state.tamperInventory&&String(args[0]).endsWith('official-inventory.json'))return Buffer.from('{}');
  return bytes;
 }};
});
import {portableVerificationMetrics,verifiedPortableBlenders} from '../canvas/scene/blenderPortable';

const folder='blender-4.5.18-windows-x64';
const temporary:string[]=[];
afterEach(async()=>{state.tamperInventory=false;await Promise.all(temporary.splice(0).map(p=>rm(p,{recursive:true,force:true})));});
async function temp(){const root=await mkdtemp(path.join(os.tmpdir(),'portable-test-'));temporary.push(root);return root;}
async function manifest(root:string,relativeExecutable:string,bytes:Buffer){
 await writeFile(path.join(root,'verified-install.json'),JSON.stringify({version:1,zipUrl:'https://download.blender.org/release/Blender4.5/blender-4.5.18-windows-x64.zip',zipSha256:'a'.repeat(64),relativeExecutable,executableSha256:createHash('sha256').update(bytes).digest('hex')}));
}

describe('portable official trust boundary (never launches executables)',()=>{
 it('rejects a forged manifest even when its executable self-hash is correct',async()=>{
  const root=await temp(),bytes=Buffer.from('not an executable');
  await mkdir(path.join(root,folder));await writeFile(path.join(root,folder,'blender.exe'),bytes);
  await manifest(root,folder+'/blender.exe',bytes);
  expect(await verifiedPortableBlenders([root])).toEqual([]);
 });
 it.each(['../blender.exe','C:/blender.exe',folder+'/../../blender.exe','//server/blender.exe'])('does not follow manifest path injection %s',async relative=>{
  const root=await temp();await manifest(root,relative,Buffer.from('untrusted'));
  expect(await verifiedPortableBlenders([root])).toEqual([]);
 });
 it('fails closed on missing directories and modified packaged inventory',async()=>{
  state.tamperInventory=true;
  expect(await verifiedPortableBlenders([await temp()])).toEqual([]);
  expect(portableVerificationMetrics.hashedFiles).toBe(0);
 });
 it('rejects a directory junction without following it',async()=>{
  const root=await temp(),target=await temp();
  await symlink(target,path.join(root,folder),process.platform==='win32'?'junction':'dir');
  expect(await verifiedPortableBlenders([root])).toEqual([]);
 });
});

// Opt-in read-only source; all mutation tests use an isolated copy, never the
// user's installation. No spawn/detectBlender/--version is involved.
it.skipIf(!process.env.PORTABLE_TEST_ROOT)('checks a complete official tree, same-size DLL tampering, extras, links and inventory replacement',async()=>{
 const source=path.resolve(process.env.PORTABLE_TEST_ROOT!),root=await temp();
 await cp(path.join(source,folder),path.join(root,folder),{recursive:true});
 const inventory=JSON.parse(await readFile(new URL('../../../../tools/blender/official-inventory.json',import.meta.url),'utf8'));
 const expected=new Set(inventory.members.map((m:{path:string})=>m.path));
 // Previously run source installations may contain __pycache__. Remove extras
 // only from our disposable copy, never weaken production exact-tree checks.
 async function prune(directory:string,relative:string):Promise<void>{
  for(const entry of await readdir(directory,{withFileTypes:true})){
   const file=path.join(directory,entry.name),key=relative+'/'+entry.name;
   if(!expected.has(key+(entry.isDirectory()?'/':'')))await rm(file,{recursive:true,force:true});
   else if(entry.isDirectory())await prune(file,key);
  }
 }
 await prune(path.join(root,folder),folder);
 const exe=path.join(root,folder,'blender.exe');
 expect(await verifiedPortableBlenders([root])).toEqual([exe]);
 console.info('portable full verification',JSON.stringify(portableVerificationMetrics));
 expect(portableVerificationMetrics.hashedFiles).toBe(5478);
 expect(portableVerificationMetrics.hashedBytes).toBe(923145342);
 state.tamperInventory=true;
 expect(await verifiedPortableBlenders([root])).toEqual([]);state.tamperInventory=false;
 const dll=inventory.members.find((m:{path:string})=>m.path.endsWith('.dll'));
 const dllPath=path.join(root,...dll.path.split('/')),original=await readFile(dllPath),changed=Buffer.from(original);changed[0]^=255;
 await writeFile(dllPath,changed);
 await manifest(root,folder+'/blender.exe',await readFile(exe));
 expect(await verifiedPortableBlenders([root])).toEqual([]);
 await writeFile(dllPath,original);
 for(const name of ['unknown.exe','unknown.dll','unknown.pyd','unknown.py','unknown.txt']){
  const extra=path.join(root,folder,name);await writeFile(extra,'unknown');
  expect(await verifiedPortableBlenders([root])).toEqual([]);await rm(extra);
 }
 const target=await temp(),linkPath=path.join(root,folder,'4.5');
 // Replace an expected directory with a junction, preserving the path name.
 await cp(linkPath,path.join(target,'4.5'),{recursive:true});await rm(linkPath,{recursive:true});
 await symlink(path.join(target,'4.5'),linkPath,process.platform==='win32'?'junction':'dir');
 expect(await verifiedPortableBlenders([root])).toEqual([]);
},120000);
