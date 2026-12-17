import {expect,it} from 'vitest';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createSubscriptionAccounts} from '../agent/pi/subscriptionAccounts';
const sample=(user:string, workspace='workspace', exp=Date.now()/1000+3600)=>{
  const claims={'https://api.openai.com/auth':{chatgpt_account_id:workspace,chatgpt_user_id:user},exp:Math.floor(exp)};
  return JSON.stringify({auth_mode:'chatgpt',tokens:{account_id:workspace,access_token:'header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture',refresh_token:'never-copy-fixture'}});
};
it('links only after confirmation, rejects identity drift and replay, and detaches without changing Codex files',async()=>{
  const temp=await mkdtemp(path.join(tmpdir(),'studio-codex-link-'));
  const file=path.join(temp,'auth.json'),root=path.join(temp,'studio');
  try{
    await writeFile(file,sample('alice'));
    const r=createSubscriptionAccounts(root,undefined,temp);
    const first=await r.prepareLocal();
    expect(await r.list()).toHaveLength(1);
    await writeFile(file,sample('bob'));
    await expect(r.linkLocal(first.confirmationId)).rejects.toThrow();
    const next=await r.prepareLocal(),row=await r.linkLocal(next.confirmationId);
    expect(row).toMatchObject({source:'local-codex',linked:true,pooled:false});
    expect(row).not.toHaveProperty('native');
    await expect(r.linkLocal(next.confirmationId)).rejects.toThrow();
    expect((await r.routes()).find(x=>x.id===row.id)?.native?.directory).toBe(temp);
    const otherWorkspace=sample('bob','elsewhere');await writeFile(file,otherWorkspace);
    expect((await r.action('status',row.id)).phase).toBe('failed');
    expect((await r.action('disconnect',row.id)).phase).toBe('disconnected');
    expect(await readFile(file,'utf8')).toBe(otherWorkspace);
    expect(await readFile(path.join(root,'accounts.json'),'utf8')).not.toContain('never-copy-fixture');
    const reopened=createSubscriptionAccounts(root,undefined,temp);
    expect((await reopened.routes()).some(x=>x.id===row.id)).toBe(false);
    await writeFile(file,sample('bob'));const again=await reopened.prepareLocal();
    expect((await reopened.linkLocal(again.confirmationId)).id).toBe(row.id);
  }finally{await rm(temp,{recursive:true,force:true});}
});
it('rejects API keys, unreadable identity and expiring credentials without allocating an account',async()=>{
  const temp=await mkdtemp(path.join(tmpdir(),'studio-codex-invalid-'));
  try{
    const r=createSubscriptionAccounts(path.join(temp,'studio'),undefined,temp);
    for(const input of ['{}','broken',sample('alice','work',Date.now()/1000+10),sample('', 'work'),sample('alice').replace('"chatgpt"','"apikey"')]){
      await writeFile(path.join(temp,'auth.json'),input);await expect(r.prepareLocal()).rejects.toThrow();expect(await r.list()).toHaveLength(1);
    }
  }finally{await rm(temp,{recursive:true,force:true});}
});
