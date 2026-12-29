import {removeTestDatabase} from './removeTestDatabase';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {expect,it,vi} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {createPiSystemToolRegistry} from '../agent/tools/systemTools';
import {createProjectDatabase} from '../projectDatabase';

it('restores only safe finished calls for the matching project and request after reopening',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'tool-history-')),file=path.join(dir,'projects.sqlite');
  let db=createProjectDatabase(file);
  try{
    const project=createEmptyVideoProject({id:'one',title:'fixture',prompt:'test',createdAt:new Date().toISOString(),initialRevisionId:'r'});
    const registry=createPiSystemToolRegistry({studio_node_get:async()=>({text:'private-output'})},{archive:db.archiveToolCall});
    const call=(requestId:string)=>registry.execute('studio_node_get',{nodeId:'private-input'},{requestId,project,signal:new AbortController().signal});
    await call('pi_request_a');await call('pi_request_b');
    await db.close();db=createProjectDatabase(file);
    const rows=await db.loadToolHistory({projectId:'one',requestId:'pi_request_a'});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({requestId:'pi_request_a',tool:'studio_node_get',status:'completed',durationMs:expect.any(Number),inputSummary:'节点 × 1',outputSummary:'返回结构化结果 · 1 个字段'});
    expect(JSON.stringify(rows)).not.toMatch(/private-input|private-output|execution/);
    expect(await db.loadToolHistory({projectId:'two',requestId:'pi_request_a'})).toEqual([]);
  }finally{await db.close();await removeTestDatabase(dir);}
});
it('preserves the original tool outcome when archiving fails',async()=>{
 const action=vi.fn(async()=>({done:true}));
 const registry=createPiSystemToolRegistry({studio_node_get:action},{archive:async()=>{throw Error('disk full')}});
 const project=createEmptyVideoProject({id:'one',title:'fixture',prompt:'test',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 expect(await registry.execute('studio_node_get',{nodeId:'n'},{requestId:'r',project,signal:new AbortController().signal})).toMatchObject({status:'completed'});
 expect(action).toHaveBeenCalledTimes(1);
 expect(registry.audit('r')[0].archiveFailed).toBe(true);
});

it('summarizes a pending approval, denial and invalid input without exposing raw values',async()=>{
 let decide!:(approved:boolean)=>void;
 const registry=createPiSystemToolRegistry({system_file_search:vi.fn(),studio_node_get:vi.fn()},{
   approve:()=>new Promise(resolve=>{decide=resolve;})
 });
 const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 const ctx={project,requestId:'r',signal:new AbortController().signal};
 const pending=registry.execute('system_file_search',{path:'sensitive/file',query:'secret words'},ctx);
 expect(registry.audit('r')[0]).toMatchObject({status:'awaiting_approval',inputSummary:'工作区路径 × 1，搜索词 × 1'});
 decide(false);await pending;
 expect(registry.audit('r')[0].outputSummary).toBe('未执行，无输出');
 await registry.execute('studio_node_get',{unexpected:'secret words'},ctx);
 expect(JSON.stringify(registry.audit('r'))).not.toMatch(/sensitive\/file|secret words|unexpected/);
});
