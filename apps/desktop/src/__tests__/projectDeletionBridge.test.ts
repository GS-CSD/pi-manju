import { removeTestDatabase } from "./removeTestDatabase";
import {afterEach, expect, it, vi} from 'vitest';
import {mkdtemp, mkdir, writeFile, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createProjectDatabase} from '../projectDatabase';
import {withProjectDeletion} from '../projects/projectDeletion';
import type {VideoStudioBridge} from '../videoStudioBridge';
const disposers:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const dispose of disposers.splice(0).reverse())await dispose();});
async function setup(){
 const directory=await mkdtemp(path.join(tmpdir(),'delete-bridge-'));disposers.push(()=>removeTestDatabase(directory));
 const projects=createProjectDatabase(path.join(directory,'projects.sqlite'));disposers.push(()=>projects.close());
 const project=createEmptyVideoProject({id:'p',title:'Delete me',prompt:'test',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
 await projects.save({project,expectedVersion:null,makeActive:true});await mkdir(path.join(directory,'outputs/p'),{recursive:true});await writeFile(path.join(directory,'outputs/p/scene.mp4'),'fixture');
 const submit=vi.fn(), check=vi.fn(), forget=vi.fn();
 const bridge=withProjectDeletion({saveStoredProject:projects.save,loadProjectLibrary:projects.load,submitNode:submit} as unknown as VideoStudioBridge,{directory,projects,execution:{assertProjectDeletable:check,deleteProjectHistory:forget,otherProjectReferences:async()=>[]},isAgentBusy:()=>false});
 return {directory,projects,project,bridge,submit,check,forget,input:{id:'p',expectedVersion:1,confirmationTitle:'Delete me'}};
}
it('prepares local deletion, rejects stale writes, and only finishes after browser acknowledgement',async()=>{
 const s=await setup();
 await s.bridge.deleteStoredProject!(s.input);
 expect(await s.projects.get('p')).toBeUndefined();
 await expect(access(path.join(s.directory,'outputs/p/scene.mp4'))).rejects.toThrow();
 expect((await s.projects.catalog()).projects[0].status).toBe('删除待完成');
 await expect(s.bridge.submitNode({project:s.project,nodeId:'node'})).rejects.toThrow();expect(s.submit).not.toHaveBeenCalled();
 await s.bridge.finishStoredProjectDeletion!(s.input);
 expect((await s.projects.load({projects:[s.project]})).projects).toEqual([]);
 expect((await s.projects.catalog()).total).toBe(0);
});
it('does not touch files when confirmation, version, or active-work checks fail',async()=>{
 const s=await setup();
 await expect(s.bridge.deleteStoredProject!({...s.input,confirmationTitle:'wrong'})).rejects.toThrow();
 await expect(s.bridge.deleteStoredProject!({...s.input,expectedVersion:2})).rejects.toThrow();
 s.check.mockRejectedValue(Error('仍有任务待核对'));
 await expect(s.bridge.deleteStoredProject!(s.input)).rejects.toThrow();
 await access(path.join(s.directory,'outputs/p/scene.mp4'));expect(await s.projects.get('p')).toBeDefined();
});
it('blocks competing requests while deletion is acquiring its guard',async()=>{
 const s=await setup();let release!:()=>void;
 s.check.mockImplementation(()=>new Promise<void>(resolve=>{release=resolve;}));
 const deletion=s.bridge.deleteStoredProject!(s.input);
 await vi.waitFor(()=>expect(release).toBeTypeOf('function'));
 await expect(s.bridge.submitNode({project:s.project,nodeId:'node'})).rejects.toThrow();
 release();await deletion;expect(s.submit).not.toHaveBeenCalled();
});
