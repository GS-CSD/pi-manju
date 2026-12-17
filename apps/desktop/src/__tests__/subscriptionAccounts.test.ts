import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSubscriptionAccounts } from '../agent/pi/subscriptionAccounts';

it('preserves the existing auth directory and independent identities through concurrent adds, grouping, renaming, removal and restart',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'studio-subscriptions-'));
  try {
    const registry=createSubscriptionAccounts(root);
    const original=(await registry.routes())[0];
    expect(original).toMatchObject({id:'studio-chatgpt',directory:root,pooled:false});
    const [a,b]=await Promise.all([registry.add('一号'),registry.add('二号')]);
    const before=(await registry.routes()).find(x=>x.id===a.id)!;
    expect(before.directory).not.toBe(root);
    await registry.update({...a,name:'重命名',pooled:true});
    const reopened=createSubscriptionAccounts(root);
    expect((await reopened.routes()).find(x=>x.id===a.id)).toEqual({...before,name:'重命名',pooled:true});
    expect(await reopened.action('status',b.id)).toEqual({phase:'disconnected'});
    await expect(reopened.action('start','../outside')).rejects.toThrow();
    await reopened.remove(a.id);
    await expect(reopened.action('start',a.id)).rejects.toThrow();
    expect((await reopened.list()).map(x=>x.id)).toEqual([original.id,b.id]);
  } finally {await rm(root,{recursive:true,force:true});}
});

it('keeps explicit choices isolated and assigns pool requests only to eligible opted-in accounts',async()=>{
  const {subscriptionCatalog,selectSubscription,poolProvider}=await import(pathToFileURL(path.resolve('apps/desktop/scripts/agent/pi/subscriptions.mjs')).href);
  const model={id:'gpt-test',provider:'openai-codex'};
  const accounts=['a','b','c'].map(id=>({id,name:id,pooled:id!=='c',models:[model]}));
  expect(subscriptionCatalog(accounts).map((m:{provider:string})=>m.provider)).toEqual([poolProvider,'a','b','c']);
  const desired={id:model.id,provider:poolProvider};
  const picked=selectSubscription(accounts,desired,'p');
  expect(['a','b']).toContain(picked.id);
  expect(selectSubscription([...accounts].reverse(),desired,'p').id).toBe(picked.id);
  expect(selectSubscription(accounts.filter(a=>a.id!==picked.id),desired,'p').id).not.toBe(picked.id);
  expect(selectSubscription(accounts,{...desired,provider:'c'},'p').id).toBe('c');
  expect(selectSubscription(accounts,{...desired,provider:'deleted'},'p')).toBeUndefined();
  expect(selectSubscription(accounts,{...desired,id:'missing'},'p')).toBeUndefined();
});
