import { expect, it, vi } from 'vitest';
import { createLocalCodexLoginProbe } from '../agent/pi/localCodexLogin';

it.each([
  [0,'Logged in using ChatGPT','chatgpt'],[0,'Logged in using an API key - sk-unit','api-key'],
  [1,'Not logged in','signed-out'],['ENOENT','','unavailable'],
  [1,'Failed to read credentials','unknown'],[null,'Logged in using ChatGPT','unknown'],
  [0,'unrecognized output containing private data','unknown']
] as const)('maps status %s without exposing the CLI response',async(code,stderr,state)=>{
  expect(await createLocalCodexLoginProbe(async()=>({code,stderr,stdout:''}))()).toBe(state);
});
it('shares overlapping checks and observes a logout on the next check',async()=>{
  let finish!:()=>void;
  const run=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{finish=()=>resolve({code:0,stdout:'Logged in using ChatGPT',stderr:''});}))
    .mockResolvedValueOnce({code:1,stdout:'Not logged in',stderr:''});
  const probe=createLocalCodexLoginProbe(run);
  const first=probe(),second=probe();finish();expect(await Promise.all([first,second])).toEqual(['chatgpt','chatgpt']);
  expect(await probe()).toBe('signed-out');expect(run).toHaveBeenCalledTimes(2);
});
