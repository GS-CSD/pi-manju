import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {loadSubscriptions} from './subscriptions.mjs';
import {localLoginIdentity,localLoginCredentials} from './local-login-source.mjs';
import {readCodexAccountModels} from '../codex/account-catalog.mjs';
const auth=(account,exp)=>({auth_mode:'chatgpt',tokens:{account_id:account,access_token:'x.'+Buffer.from(JSON.stringify({sub:'user',exp,'https://api.openai.com/auth':{chatgpt_account_id:account}})).toString('base64url')+'.x',refresh_token:'mock-owned-refresh'}});
async function fixture(fn){const directory=await mkdtemp(path.join(tmpdir(),'studio-subscriptions-'));try{const home=path.join(directory,'official-codex');await mkdir(home);await fn(directory,home);}finally{await rm(directory,{recursive:true,force:true});}}
for(const switchAccount of [false,true])test('owned Codex renews expired access before Pi validation; identity switch='+switchAccount,()=>fixture(async(directory,home)=>{
  const file=path.join(home,'auth.json');await writeFile(file,JSON.stringify(auth('account-a',1)));
  const methods=[];
  const startClient=(_directory,{env})=>{
    assert.equal(env.CODEX_HOME,home);
    return {initialize:async()=>{},close:async()=>{},rpc:async(method,args)=>{
      methods.push(method);
      if(method==='account/read'){
        assert.equal(args.refreshToken,true);
        await writeFile(file,JSON.stringify(auth(switchAccount?'account-b':'account-a',Math.floor(Date.now()/1000)+3600)));
        return {account:{type:'chatgpt'}};
      }
      assert.equal(method,'model/list');return {data:[{id:'official-model',displayName:'Model'}],nextCursor:null};
    }};
  };
  const accounts=await loadSubscriptions([{id:'owned',directory,name:'Owned'}],undefined,'owned',{readModels:(runtime,model,officialHome,getGrant)=>readCodexAccountModels(runtime,model,officialHome,getGrant,startClient)});
  assert.deepEqual(methods,['account/read','model/list']);
  if(switchAccount){assert.equal(accounts.length,0);return;}
  assert.equal(accounts.length,1);assert.equal((await accounts[0].getGrant()).chatgptAccountId,'account-a');
  assert.equal(JSON.stringify(accounts).includes('mock-owned-refresh'),false);
  assert.equal(JSON.parse(await readFile(file,'utf8')).tokens.refresh_token,'mock-owned-refresh');
  await writeFile(file,JSON.stringify(auth('account-b',Math.floor(Date.now()/1000)+3600)));
  await assert.rejects(accounts[0].getGrant(),/账号已切换/);
}));
test('identity-only expired read never enables external native credentials or mutates their file',()=>fixture(async(directory,home)=>{
  const file=path.join(home,'auth.json'),raw=JSON.stringify(auth('native',1));await writeFile(file,raw);
  const identity=await localLoginIdentity(home,{allowExpired:true});
  await assert.rejects(localLoginIdentity(home));
  await assert.rejects(localLoginCredentials(home,identity).read('openai-codex'));
  const rows=await loadSubscriptions([{id:'native',directory,native:{directory:home,identity}}],undefined,'native',{readModels:async(_runtime,_model,owned,getGrant)=>{assert.equal(owned,undefined);await getGrant();throw Error('expired grant must fail');}});
  assert.deepEqual(rows,[]);assert.equal(await readFile(file,'utf8'),raw);
}));
test('externally supplied grants never ask Codex to renew or persist their source credentials',async()=>{
  const calls=[];
  await readCodexAccountModels(undefined,undefined,undefined,async()=>({accessToken:'mock',chatgptAccountId:'external'}),()=>({initialize:async()=>{},close:async()=>{},rpc:async(method,args)=>{
    calls.push([method,args]);
    return method==='model/list'?{data:[],nextCursor:null}:{account:{type:'chatgpt'}};
  }}));
  assert.equal(calls.find(([method])=>method==='account/read')[1].refreshToken,false);
});
