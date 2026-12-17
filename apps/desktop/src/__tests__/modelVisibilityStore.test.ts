import {afterEach,expect,it} from 'vitest';
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createModelVisibilityStore} from '../modelVisibilityStore';

const dirs:string[]=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function setup(){
 const directory=await mkdtemp(path.join(tmpdir(),'visibility-'));dirs.push(directory);
 return {directory,file:path.join(directory,'model-visibility.json'),store:createModelVisibilityStore(directory)};
}
const a=JSON.stringify(['left','gpt-1']),b=JSON.stringify(['right','gpt-1']);
it('persists per-connection changes across restart, merges concurrent updates, and keeps an explicit empty reset',async()=>{
 const {store,directory,file}=await setup();
 expect(await store.read()).toEqual({version:1,revision:0,hidden:[]});
 await Promise.all([store.update({ids:[a,a],visible:false}),store.update({ids:[b],visible:false})]);
 expect((await createModelVisibilityStore(directory).read()).hidden).toEqual([a,b]);
 expect((await store.update({ids:[a],visible:true})).hidden).toEqual([b]);
 await store.update({ids:[a,b],visible:true});
 const restarted=createModelVisibilityStore(directory);
 expect(await restarted.update({ids:[a],visible:false,initializeOnly:true})).toEqual({version:1,revision:4,hidden:[]});
 expect(JSON.parse(await readFile(file,'utf8'))).toEqual(await restarted.read());
 if(process.platform!=='win32')expect((await stat(file)).mode&0o777).toBe(0o600);
});
it('migrates browser choices only once and never crosses host profiles',async()=>{
 const {store}=await setup();
 const first=await store.update({ids:[a],visible:false,initializeOnly:true});
 expect(await store.update({ids:[b],visible:false,initializeOnly:true})).toEqual(first);
 expect((await (await setup()).store.read()).hidden).toEqual([]);
});
it('refuses malformed tuples and unexpected fields and preserves unreadable files',async()=>{
 const {store,file}=await setup();
 for(const key of ['not-json','null','[]','["a"]','["","id"]','["a",1]','["a","b","c"]',JSON.stringify(['p','\n'])]){
   await expect(store.update({ids:[key],visible:false})).rejects.toThrow();
 }
 await expect(store.update({ids:[a],visible:false,path:'x'} as any)).rejects.toThrow();
 await store.update({ids:[a],visible:false});
 await writeFile(file,'broken-json');
 await expect(store.read()).rejects.toThrow();
 await expect(store.update({ids:[a],visible:true})).rejects.toThrow();
 expect(await readFile(file,'utf8')).toBe('broken-json');
});
