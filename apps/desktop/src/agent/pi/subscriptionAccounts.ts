import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import os from 'node:os';
import { localLoginIdentity } from '../../../scripts/agent/pi/local-login-source.mjs';
import { createChatGptAccount } from './chatGptAccount';

const legacyId = 'studio-chatgpt';
const account = z.object({
  id: z.string().regex(/^studio-chatgpt(?:-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/),
  name: z.string().trim().min(1).max(80),
  pooled: z.boolean()
}).strict();
const storedAccount=account.extend({native:z.object({identity:z.string().regex(/^[a-f0-9]{64}$/),linked:z.boolean()}).optional()}).strict();
type StoredAccount=z.infer<typeof storedAccount>;
const catalog = z.array(storedAccount).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length);
export type SubscriptionAccount = z.infer<typeof account> & {source?:'local-codex'; linked?:boolean};
function publicAccount({native,...row}:StoredAccount):SubscriptionAccount {
  return native?{...row,source:'local-codex',linked:native.linked}:row;
}

export function createSubscriptionAccounts(root:string, createLogin = createChatGptAccount, nativeDirectory = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(),'.codex'))) {
  let confirmation:{id:string;identity:string;expires:number}|undefined;
  const file = path.join(root,'accounts.json');
  const logins = new Map<string,ReturnType<typeof createChatGptAccount>>();
  let pending:Promise<unknown> = Promise.resolve();
  function serialize<T>(run:()=>Promise<T>):Promise<T> {
    const result=pending.then(run);pending=result.catch(()=>undefined);return result;
  }
  async function read():Promise<StoredAccount[]> {
    try {return catalog.parse(JSON.parse(await readFile(file,'utf8')));}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
      return [{id:legacyId,name:'ChatGPT 订阅',pooled:false}];}
  }
  async function save(rows:StoredAccount[]) {
    await mkdir(root,{recursive:true,mode:0o700});
    const temp=file+'.'+randomUUID()+'.tmp';
    try {await writeFile(temp,JSON.stringify(rows),{mode:0o600});await rename(temp,file);}
    finally{await rm(temp,{force:true});}
  }
  function directory(id:string){return id===legacyId?root:path.join(root,'accounts',id);}
  function login(id:string){
    let result=logins.get(id);
    if(!result){result=createLogin(directory(id));logins.set(id,result);}
    return result;
  }
  function requireAccount(rows:StoredAccount[],id:unknown){
    const row=rows.find(a=>a.id===id);
    if(!row)throw Error('订阅账号已移除或不存在。');return row;
  }
  return {
    list:()=>serialize(async()=>(await read()).map(publicAccount)),
    prepareLocal:()=>serialize(async()=>{
      const identity=await localLoginIdentity(nativeDirectory);
      confirmation={id:randomUUID(),identity,expires:Date.now()+120000};
      return {confirmationId:confirmation.id,accountHint:identity.slice(0,8)};
    }),
    linkLocal:(ticket:string)=>serialize(async()=>{
      const grant=confirmation;confirmation=undefined;
      if(!grant||grant.id!==ticket||Date.now()>=grant.expires||grant.identity!==await localLoginIdentity(nativeDirectory))throw Error('登录状态已变，请重新核实。');
      const rows=await read();
      const row=rows.find(a=>a.native?.identity===grant.identity)??{id:'studio-chatgpt-'+randomUUID(),name:'本机 Codex · '+grant.identity.slice(0,8),pooled:false};
      const next={...row,native:{identity:grant.identity,linked:true}};
      await save([...rows.filter(a=>a.id!==row.id),next]);return publicAccount(next);
    }),
    routes:()=>serialize(async()=>(await read()).filter(row=>!row.native||row.native.linked).map(row=>({
      ...publicAccount(row),directory:directory(row.id),...(row.native?{native:{directory:nativeDirectory,identity:row.native.identity}}:{})
    }))),
    add:(name:string)=>serialize(async()=>{
      const rows=await read();
      const row=account.parse({id:'studio-chatgpt-'+randomUUID(),name,pooled:false});
      await save([...rows,row]);return row;
    }),
    update:(input:{id:string;name:string;pooled:boolean})=>serialize(async()=>{
      const row=account.parse({id:input.id,name:input.name,pooled:input.pooled}),rows=await read();requireAccount(rows,row.id);
      await save(rows.map(old=>old.id===row.id?{...old,...row}:old));return publicAccount({...requireAccount(rows,row.id),...row});
    }),
    remove:(id:string)=>serialize(async()=>{
      const rows=await read();const row=requireAccount(rows,id);
      if(row.native?row.native.linked:(await login(id).status()).phase!=='disconnected')throw Error('请先取消登录或断开该账号。');
      await save(rows.filter(row=>row.id!==id));logins.delete(id);
    }),
    action:(method:'status'|'start'|'cancel'|'disconnect',id=legacyId)=>serialize(async()=>{
      const rows=await read();
      if(method==='status' && id===legacyId && !rows.some(a=>a.id===id))return {phase:'disconnected' as const};
      const row=requireAccount(rows,id);
      if(row.native){
        if(method==='disconnect'){row.native.linked=false;row.pooled=false;await save(rows);}
        if(method==='start')throw Error('请通过本机登录确认入口重新连接。');
        if(!row.native.linked)return {phase:'disconnected' as const};
        const matches=await localLoginIdentity(nativeDirectory).then(id=>id===row.native!.identity,()=>false);
        return {phase:matches?'connected' as const:'failed' as const};
      }
      return login(id)[method]();
    })
  };
}
