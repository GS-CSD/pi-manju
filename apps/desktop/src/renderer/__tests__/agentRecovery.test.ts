import {describe,expect,it,vi} from 'vitest';
import {recoverySnapshot} from '../videoStudio/agents/agentRecovery';

const job={projectId:'p',revisionId:'prior',nodeId:'x',remoteTaskId:'private',status:'failed',
  error:{code:'retry_exhausted',message:'private'},updatedAt:'2026-01-01T00:00:00Z'};
const run={projectId:'p',revisionId:'prior',nodeId:'y',updatedAt:100,status:'paused',pendingEffect:'generation',
  policy:{maxRounds:3,maxToolCalls:4},ledger:{rounds:1,toolCalls:2},goal:'private',jobs:[]};

describe('on-demand Agent recovery',()=>{
  it('restricts rows to the project, keeps uncertain failures and never leaks provider content',async()=>{
    const listJobs=vi.fn().mockResolvedValue([job,{...job,status:'succeeded'},{...job,projectId:'other'}]);
    const listAutonomousNodes=vi.fn().mockResolvedValue([run,{...run,projectId:'other'}]);
    const result=await recoverySnapshot({listJobs,listAutonomousNodes},'p');
    expect(listJobs).toHaveBeenCalledWith('p');
    expect(listAutonomousNodes).toHaveBeenCalledWith('p');
    expect(result.rows.map(row=>row.nodeId)).toEqual(['x','y']);
    expect(result.rows[0].summary).toContain('待核对');
    expect(result.rows[0].summary).not.toContain('失败');
    expect(result.rows[0].detail).toContain('远端结果未确认');
    expect(result.rows[1].detail).toContain('受理未确认');
    expect(JSON.stringify(result)).not.toContain('private');
    await expect(recoverySnapshot({listJobs},'')).rejects.toThrow();
    expect(listJobs).toHaveBeenCalledTimes(1);
  });
  it('retains the other source on timeout and prioritizes unsettled runs over newer successes',async()=>{
    vi.useFakeTimers();
    try{
      const pending=recoverySnapshot({listJobs:()=>new Promise(()=>{}),listAutonomousNodes:vi.fn().mockResolvedValue([
        ...Array.from({length:30},()=>({...run,status:'succeeded',pendingEffect:undefined,updatedAt:200})),run])},'p');
      await vi.advanceTimersByTimeAsync(5001);
      const result=await pending;
      expect(result.total).toBe(31);
      expect(result.rows).toHaveLength(20);
      expect(result.rows[0].attention).toBe(true);
      expect(result.warnings).toEqual(['生成记录不可用']);
    }finally{vi.useRealTimers();}
  });
});
