import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {startCodex} from './client.mjs';

export async function readAccountGrant(runtime, authModel) {
  const auth=(await runtime.getAuth(authModel))?.auth;
  const accessToken=auth?.apiKey;
  if(!accessToken)throw Error('CODEX_PROVIDER_ERROR');
  const payload=JSON.parse(Buffer.from(accessToken.split('.')[1],'base64url').toString());
  const chatgptAccountId=payload['https://api.openai.com/auth']?.chatgpt_account_id;
  if(typeof chatgptAccountId!=='string' || !chatgptAccountId)throw Error('CODEX_PROVIDER_ERROR');
  return {accessToken,chatgptAccountId};
}

// Match Cindy's bounded model/list pagination. A partial catalog cannot select a model.
export async function readCodexAccountModels(runtime, authModel, officialHome, getGrant, startClient = startCodex) {
  const directory=await mkdtemp(path.join(tmpdir(),'studio-codex-catalog-'));
  const client=startClient(directory,{config:{model_provider:'openai',cli_auth_credentials_store:'file'},env:officialHome?{CODEX_HOME:officialHome}:{}});
  const timer=setTimeout(()=>void client.close(),8000);
  try {
    await client.initialize();
    if(!officialHome)await client.rpc('account/login/start',{type:'chatgptAuthTokens',...await (getGrant?getGrant():readAccountGrant(runtime,authModel))});
    if((await client.rpc('account/read',{refreshToken:Boolean(officialHome)})).account?.type!=='chatgpt')throw Error('CODEX_PROVIDER_ERROR');
    const models=new Map(), cursors=new Set();
    let cursor=null;
    for(let page=0;page<100;page++){
      const rows=await client.rpc('model/list',{cursor,includeHidden:false,limit:100});
      if(!Array.isArray(rows.data))break;
      for(const row of rows.data){
        const id=row.model || row.id;
        if(!row.hidden && typeof id==='string' && id.length>0 && id.length<=500)models.set(id,{
          id,name:row.displayName || id,input:row.inputModalities ?? ['text'],reasoning:Boolean(row.supportedReasoningEfforts?.length)
        });
      }
      cursor=rows.nextCursor;
      if(cursor==null || cursor==='')return [...models.values()];
      if(typeof cursor!=='string' || cursors.has(cursor))break;
      cursors.add(cursor);
    }
    throw Error('CODEX_PROVIDER_ERROR');
  } finally {clearTimeout(timer);await client.close();await rm(directory,{recursive:true,force:true,maxRetries:3});}
}
