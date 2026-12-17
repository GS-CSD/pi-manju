import {afterEach, expect, it} from 'vitest';
import {mkdtemp, mkdir, writeFile, readFile, rm, symlink, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareProjectFileDeletion} from '../projects/projectDeletionFiles';
import {pathToFileURL} from 'node:url';
const roots:string[]=[];
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
async function setup(){const root=await mkdtemp(path.join(tmpdir(),'project-delete-'));roots.push(root);return root;}
async function put(root:string,file:string){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),'fixture');}
it('deletes only owned files, preserving shared media, external originals and other projects',async()=>{
  const root=await setup(), hash=createHash('sha256').update('p').digest('hex');
  for(const file of ['outputs/p/job/own.mp4','outputs/p/job/shared.png','outputs/q/job/other.png','original.png',`pi-agent/sessions/${hash}/chat.jsonl`,`scene-reviews/${hash}/proof.json`])await put(root,file);
  const plan=await prepareProjectFileDeletion(root,'p',[],['{"uri":"/api/jarvis/studio-image/p/job/shared.png"}']);
  const result=await plan.execute();
  await expect(access(path.join(root,'outputs/p/job/own.mp4'))).rejects.toThrow();
  await expect(access(path.join(root,`pi-agent/sessions/${hash}`))).rejects.toThrow();
  for(const file of ['outputs/p/job/shared.png','outputs/q/job/other.png','original.png'])expect(await readFile(path.join(root,file),'utf8')).toBe('fixture');
  expect(result.warnings.length).toBeGreaterThan(0);
  await (await prepareProjectFileDeletion(root,'p',[],['/api/jarvis/studio-image/p/job/shared.png'])).execute();
});
it('preserves shared references through storage-root aliases and dot-segment file URLs',async()=>{
  const root=await setup(), aliasRoot=await setup();
  await put(root,'outputs/p/job/shared.png');await put(root,'outputs/p/job/second.png');
  const alias=path.join(aliasRoot,'alias');await symlink(root,alias);
  const references=[JSON.stringify({uri:pathToFileURL(path.join(alias,'outputs/p/job/shared.png')).href}),JSON.stringify({uri:pathToFileURL(root).href+'/outputs/p/job/nested/../second.png'})];
  const result=await (await prepareProjectFileDeletion(root,'p',[],references)).execute();
  await access(path.join(root,'outputs/p/job/shared.png'));await access(path.join(root,'outputs/p/job/second.png'));
  expect(result.warnings[0]).toContain('2');
});
it('rejects symlink escapes before deleting any owned content',async()=>{
  const root=await setup(), outside=await setup();await put(root,'outputs/p/a.txt');await put(outside,'keep.txt');
  await symlink(outside,path.join(root,'outputs/p/link'));
  await expect(prepareProjectFileDeletion(root,'p',[],[])).rejects.toThrow();
  expect(await readFile(path.join(root,'outputs/p/a.txt'),'utf8')).toBe('fixture');
  expect(await readFile(path.join(outside,'keep.txt'),'utf8')).toBe('fixture');
  await expect(prepareProjectFileDeletion(root,'../p',[],[])).rejects.toThrow();
});
