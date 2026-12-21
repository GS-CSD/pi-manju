import {createHash,createHmac,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {z} from 'zod';
import {LIBLIB_BASE,liblibPathAllowed,LiblibInputError} from '@jarvis/runtime/videoStudio/providerHub';
import type {VideoStudioJobRunnerDependencies} from '@jarvis/runtime/videoStudio/jobs';
import type {SecretStore} from './videoStudioSecrets';

const key=z.string().trim().min(1).max(1000).regex(/^\S+$/);
const pair=z.object({provider:z.literal('liblibai'),accessKeyId:key,secretKey:key}).strict();
export function serializeLiblibCredentials(accessKeyId:unknown,secretKey:unknown){
  const result=pair.safeParse({provider:'liblibai',accessKeyId,secretKey});
  if(!result.success)throw new LiblibInputError('请填写有效的 LiblibAI AccessKey 和 SecretKey。');
  return JSON.stringify(result.data);
}
export function createLiblibSigner(secrets:SecretStore):NonNullable<VideoStudioJobRunnerDependencies['signRequest']>{
  const next=new Map<string,number>();
  return async({connection,operation,url,headers,signal})=>{
    signal.throwIfAborted();
    const poll=operation.requestAdapter==='liblib-poll';
    if(!connection.secretRef||connection.manifestId!=='liblibai'||operation.responseAdapter!=='liblib-media'||
       url.origin!==LIBLIB_BASE||url.username||url.password||url.search||url.hash||operation.method!=='POST'||
       !liblibPathAllowed(url.pathname.slice(1),poll))throw Error('Invalid LiblibAI request');
    const credentials=pair.parse(JSON.parse(await secrets.get(connection.secretRef)??'null'));
    // Different Studio connections may share the same API key. Rate limit
    // admissions, not status polls. Sign only after the wait.
    if(!poll){
      const id=createHash('sha256').update(credentials.accessKeyId).digest('hex');
      while(true){
        signal.throwIfAborted();
        const now=Date.now(),wait=(next.get(id)??0)-now;
        if(wait<=0){
          for(const [k,t] of next)if(t<=now)next.delete(k);
          next.set(id,now+1010);break;
        }
        await delay(wait,undefined,{signal});
      }
    }
    signal.throwIfAborted();
    const stamp=String(Date.now()),nonce=randomUUID().replaceAll('-','');
    const signature=createHmac('sha1',credentials.secretKey).update([url.pathname,stamp,nonce].join('&')).digest('base64url');
    url.search=new URLSearchParams({AccessKey:credentials.accessKeyId,Signature:signature,Timestamp:stamp,SignatureNonce:nonce}).toString();
    const signed=new Headers(headers);signed.delete('authorization');
    return signed;
  };
}
