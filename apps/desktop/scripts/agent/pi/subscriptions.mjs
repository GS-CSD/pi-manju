import {readCodexAccountModels} from '../codex/account-catalog.mjs';
import { createHash } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import {localLoginCredentials, localLoginIdentity} from './local-login-source.mjs';

export const poolProvider = 'studio-chatgpt-pool';

export async function loadSubscriptions(rows, ModelRuntime, selected, {readModels = readCodexAccountModels} = {}) {
  const accounts=[];
  for (const row of rows) {
    if (selected && selected !== row.id && !(selected===poolProvider && row.pooled)) continue;
    const authPath=path.join(row.directory,'auth.json');
    try {
      const officialHome=path.join(row.directory,'official-codex');
      const ownedLogin=!row.native && await access(path.join(officialHome,'auth.json')).then(()=>true,()=>false);
      if(ownedLogin){
        const credentials=localLoginCredentials(officialHome,await localLoginIdentity(officialHome,{allowExpired:true}));
        const models=await readModels(undefined,undefined,officialHome);
        await credentials.read('openai-codex');
        const getGrant=async()=>{const grant=await credentials.read('openai-codex');return {accessToken:grant.access,chatgptAccountId:grant.accountId};};
        accounts.push({...row,officialHome,getGrant,models});continue;
      }
      const credentials=row.native ? localLoginCredentials(row.native.directory,row.native.identity) : undefined;
      if(credentials){
        const getGrant=async()=>{
          const grant=await credentials.read('openai-codex');
          if(!grant?.access || !grant.accountId)throw Error('CODEX_PROVIDER_ERROR');
          return {accessToken:grant.access,chatgptAccountId:grant.accountId};
        };
        const models=await readModels(undefined,undefined,undefined,getGrant);
        accounts.push({...row,getGrant,models});continue;
      }
      await access(authPath);
      const runtime=await ModelRuntime.create({authPath,modelsPath:null,modelsStorePath:path.join(row.directory,'models-store.json'),allowModelNetwork:false});
      if (!(await runtime.listCredentials()).some(c=>c.providerId==='openai-codex' && c.type==='oauth')) continue;
      const authModel={provider:'openai-codex',api:'openai-codex-responses',id:'account',baseUrl:'https://chatgpt.com/backend-api/codex'};
      const models=await readModels(runtime,authModel);
      accounts.push({...row,runtime,models,authModel});
    } catch {
      // An unreadable account cannot serve this request; other identities remain independent.
    }
  }
  return accounts;
}
export function subscriptionCatalog(accounts) {
  const individual=accounts.flatMap(a=>a.models.map(m=>({...m,provider:a.id,providerLabel:a.name})));
  const pooled=new Map();
  for (const a of accounts.filter(a=>a.pooled)) for (const m of a.models) {
    pooled.set(m.id,{...m,provider:poolProvider,providerLabel:'ChatGPT 账号池'});
  }
  return [...pooled.values(),...individual];
}
export function selectSubscription(accounts, desired, projectId) {
  const eligible=accounts.filter(a=>a.models.some(m=>m.id===desired.id));
  if(desired.provider!==poolProvider)return eligible.find(a=>a.id===desired.provider);
  // Rendezvous hashing keeps a project's account stable across restarts, list reordering and renames.
  const rank=id=>createHash('sha256').update(JSON.stringify([projectId,desired.id,id])).digest('hex');
  return eligible.filter(a=>a.pooled).sort((a,b)=>rank(b.id).localeCompare(rank(a.id)))[0];
}
