import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createChatGptAccount } from '../agent/pi/chatGptAccount';

const roots:string[]=[];
afterEach(async()=>{await Promise.all(roots.splice(0).map(r=>rm(r,{recursive:true,force:true})));});
it('polls an isolated device flow, hides expired codes, and disconnects only its Studio identity',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'studio-oauth-'));roots.push(dir);
  let finish!:()=>void, logged=false, calls=0;
  const account=createChatGptAccount(dir,async directory=>({
    listCredentials:async()=>logged?[{providerId:'openai-codex',type:'oauth'}]:[],
    logout:async id=>{expect(id).toBe('openai-codex');logged=false;},
    login:async(id,type,ui)=>{
      calls++;
      expect([directory,id,type]).toEqual([dir,'openai-codex','oauth']);
      expect(await ui.prompt({type:'select',options:[{id:'device_code'}]})).toBe('device_code');
      ui.notify({type:'device_code',verificationUri:'https://auth.openai.com/codex/device',userCode:'TEST-CODE'});
      await new Promise<void>((resolve,reject)=>{finish=resolve;ui.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});
      await writeFile(path.join(dir,'auth.json'),'{}');logged=true;
    }
  }));
  expect(await account.status()).toEqual({phase:'disconnected'});account.start();account.start();
  await vi.waitFor(async()=>expect((await account.status()).userCode).toBe('TEST-CODE'));
  expect(calls).toBe(1);expect(await account.cancel()).toEqual({phase:'disconnected'});
  account.start();await vi.waitFor(async()=>expect((await account.status()).userCode).toBe('TEST-CODE'));
  finish();await vi.waitFor(async()=>expect(await account.status()).toEqual({phase:'connected'}));
  expect(await account.disconnect()).toEqual({phase:'disconnected'});
});
