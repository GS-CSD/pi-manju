import {afterEach,describe,it,expect,vi} from 'vitest';
import {createEmptyVideoProject,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {motionSequence,renderMotionBatch} from '../videoStudio/codeMotionBatch';
function project():VideoProject {
  const p=createEmptyVideoProject({id:'batch',title:'Batch',prompt:'animation',initialRevisionId:'r1',createdAt:'2026-12-11T00:00:00Z'});
  for(let i=0;i<2;i++)p.graph.nodes.push({id:'shot'+i,title:'shot'+i,capabilityId:'code.video',capabilityVersion:'1',position:{x:i*400,y:0},inputs:{},params:{durationSeconds:2,motionProgram:{version:1,kind:'canvas-motion',title:'shot'+i,durationSeconds:2,html:'<canvas></canvas><script>window.renderFrame=t=>{};</script>'},motionSequence:{id:'sequence',count:2,title:'Batch',index:i,startSeconds:i*2,durationSeconds:4}},status:'draft',approval:'required',outputAssetIds:[]});
  return p;
}
afterEach(()=>{vi.restoreAllMocks();});
function dependencies(){
  let id=0;
  Object.defineProperty(URL,'createObjectURL',{configurable:true,writable:true,value:vi.fn(()=>`blob:fixture-${id++}`)});
  const revoke=vi.fn();Object.defineProperty(URL,'revokeObjectURL',{configurable:true,writable:true,value:revoke});
  return {revoke,record:vi.fn(async()=>new Blob(['mp4'])),duration:vi.fn(async(uri:string):Promise<number>=>uri==='blob:fixture-2'?4:2),hash:vi.fn(async()=> 'a'.repeat(64)),compose:vi.fn(async()=>new Blob(['combined']))};
}
describe('motion batch',()=>{
  it('groups by stable identity, sorts shots and rejects missing or duplicate indexes',()=>{
    const p=project();p.graph.nodes.reverse();expect(motionSequence(p,'shot0').shots.map(s=>s.nodeId)).toEqual(['shot0','shot1']);
    const other=structuredClone(p.graph.nodes[0]);other.id='other';(other.params.motionSequence as any).id='other-sequence';p.graph.nodes.push(other);
    expect(motionSequence(p,'shot0').shots).toHaveLength(2);
    (p.graph.nodes[0].params.motionSequence as any).index=0;expect(()=>motionSequence(p,'shot0')).toThrow();
    p.graph.nodes=p.graph.nodes.filter(n=>n.id==='shot0');expect(()=>motionSequence(p,'shot0')).toThrow('不完整');
  });
  it('rejects changed duration, incomplete legacy sequences and active jobs',()=>{
    const p=project();(p.graph.nodes[0].params.motionProgram as any).durationSeconds=3;expect(()=>motionSequence(p,'shot0')).toThrow();
    const legacy=project();for(const n of legacy.graph.nodes){delete (n.params.motionSequence as any).id;delete (n.params.motionSequence as any).count;}
    expect(motionSequence(legacy,'shot0').shots).toHaveLength(2);legacy.graph.nodes.pop();expect(()=>motionSequence(legacy,'shot0')).toThrow();
    const active=project();active.graph.nodes[1].status='running';expect(()=>motionSequence(active,'shot0')).toThrow('任务');
  });
  it('records every shot in sequence then composes a private timeline without mutating the project',async()=>{
    const p=project(),before=JSON.stringify(p),d=dependencies(),order:string[]=[];
    d.record.mockImplementation(async()=>{order.push('record');return new Blob(['mp4']);});
    d.compose.mockImplementation(async()=>{order.push('compose');return new Blob(['combined']);});
    const result=await renderMotionBatch(p,motionSequence(p,'shot0'),document.createElement('div'),new AbortController().signal,vi.fn(),d);
    expect(order).toEqual(['record','record','compose']);expect(result.shots).toHaveLength(2);expect(result.durationSeconds).toBe(4);
    const scratch=(d.compose.mock.calls as any)[0][0];expect(scratch.timeline.clips.map((c:any)=>c.startSeconds)).toEqual([0,2]);
    expect(JSON.stringify(p)).toBe(before);expect(d.revoke).toHaveBeenCalledTimes(3);
  });
  it('stops on a failed shot and frees temporary media',async()=>{
    const p=project(),d=dependencies();d.record.mockRejectedValueOnce(Error('bad shot'));
    await expect(renderMotionBatch(p,motionSequence(p,'shot0'),document.createElement('div'),new AbortController().signal,vi.fn(),d)).rejects.toThrow('bad shot');expect(d.compose).not.toHaveBeenCalled();
  });
  it('cancellation prevents remaining shots and final composition',async()=>{
    const p=project(),d=dependencies(),abort=new AbortController();d.record.mockImplementation(async()=>{abort.abort();return new Blob(['mp4']);});
    await expect(renderMotionBatch(p,motionSequence(p,'shot0'),document.createElement('div'),abort.signal,vi.fn(),d)).rejects.toThrow();
    expect(d.record).toHaveBeenCalledTimes(1);expect(d.compose).not.toHaveBeenCalled();
  });
  it('rejects accumulated timing drift before composing',async()=>{
    const p=project(),d=dependencies();d.duration.mockResolvedValue(2.2);
    await expect(renderMotionBatch(p,motionSequence(p,'shot0'),document.createElement('div'),new AbortController().signal,vi.fn(),d)).rejects.toThrow('累计');expect(d.compose).not.toHaveBeenCalled();expect(d.revoke).toHaveBeenCalledTimes(2);
  });
});
