import {it,expect,vi} from 'vitest';
import {createOriginalVideoCheck} from '../originalVideoCheck';

it('does not call the provider without a remote id, during cooldown or while cancellation is uncertain',async()=>{
  const query={projectId:'one',nodeId:'vid',jobId:'job'};
  const job={...query,id:'job',capabilityId:'video.generate',status:'paused'};
  const getJob=vi.fn().mockResolvedValueOnce(job)
    .mockResolvedValueOnce({...job,remoteTaskId:'remote',pauseReason:'poll_unconfirmed',nextPollAt:'2099-01-01T00:00:00Z'})
    .mockResolvedValueOnce({...job,remoteTaskId:'remote',pauseReason:'cancellation_outcome_unknown'})
    .mockResolvedValueOnce({...job,remoteTaskId:'remote',pauseReason:'poll_unconfirmed'});
  const pollJob=vi.fn().mockResolvedValue({...job,remoteTaskId:'different'});
  const check=createOriginalVideoCheck({getJob,pollJob});
  expect(await check(query)).toBe('missing');
  expect(await check(query)).toBe('cooldown');
  expect(await check(query)).toBe('unconfirmed');
  expect(pollJob).not.toHaveBeenCalled();
  await expect(check(query)).rejects.toThrow(/标识/);
  expect(pollJob).toHaveBeenCalledWith('job');
});
