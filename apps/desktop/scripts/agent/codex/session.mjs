import {createTurnRecovery} from './turnRecovery.mjs';
import {startCodex} from './client.mjs';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm, realpath, readFile, stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {studioResponseStream} from './response-stream.mjs';
import {createPinnedProviderFetch} from '../../pinned-provider-fetch.mjs';
import {createResponsesAnthropicHandler} from './vendor/responses-anthropic.mjs';
import {createResponsesChatHandler} from './vendor/responses-chat.mjs';

const beforeConnect=new Set(['EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH',
  'STUDIO_DNS_TIMEOUT','STUDIO_CONNECT_TIMEOUT','STUDIO_CONNECT_FAILED']);
function networkFailure(error){
  // Only inspect bounded, structured causes. Never forward raw provider details.
  for(let i=0;i<3 && error && typeof error==='object';i++,error=error.cause){
    const code=error.code;
    if(typeof code!=='string')continue;
    if(['ENOTFOUND','EAI_AGAIN','STUDIO_DNS_TIMEOUT'].includes(code))return 'CODEX_DNS_FAILED';
    if(beforeConnect.has(code))return 'CODEX_CONNECT_FAILED';
    if(/^(?:ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|UNABLE_TO_|SELF_SIGNED_)/.test(code))return 'CODEX_TLS_FAILED';
    if(['ECONNRESET','EPIPE','ETIMEDOUT','ABORT_ERR'].includes(code))break;
  }
  return 'CODEX_NETWORK_FAILED';
}
function retryAfter(response){
  const value=response.headers.get('retry-after');
  if(!value)return;
  const ms=/^\d+$/.test(value)?Number(value)*1000:Date.parse(value)-Date.now();
  if(Number.isFinite(ms))return Math.max(0,ms);
}

const failure = () => Error('CODEX_PROVIDER_ERROR');

// The loopback route belongs to one invocation. Codex receives only the short-lived
// loopback credential. The provider key never enters its environment or config.
export async function runStudioCodex({model, connection, officialAccount, imageOnly=false, tools, instructions, prompt, images, effort, onTool, onModelRequest, outputSchema, onReconnect=()=>{}, signal, recoveryOptions, startClient = startCodex, fetchImpl = createPinnedProviderFetch({connectTimeoutMs:8000}), strictRequestBudget=false}) {
  if (imageOnly && (!officialAccount?.getGrant || officialAccount.officialHome || connection || tools.length ||
      images.length>1 || images.some(url=>typeof url!=='string'||url.length>12_000_000||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)))) throw failure();
  if(strictRequestBudget&&(!onModelRequest||officialAccount))throw Error('AGENT_ENGINE_UNSUPPORTED');
  if (officialAccount && onModelRequest) throw Error('AGENT_ENGINE_UNSUPPORTED');
  const allowed = new Map(tools.map(tool => [tool.name, tool]));
  const lifecycle=new AbortController();
  const recovery=createTurnRecovery({...recoveryOptions,onReconnect,enabled:!imageOnly && !onModelRequest,
    signal:signal?AbortSignal.any([lifecycle.signal,signal]):lifecycle.signal});
  const toolReceipts=new Map();
  const relay = officialAccount ? undefined : createRelay(model, connection, allowed, fetchImpl, onModelRequest, recovery.reportForRequest, Boolean(outputSchema),strictRequestBudget);
  const server = relay?.server;
  const directory = await mkdtemp(path.join(tmpdir(),'studio-codex-'));
  let client;
  try {
    const provider=officialAccount?'openai':'studio';
    // Host tools already enforce per-tool byte/line limits. Codex's smaller
    // default silently head/tail-truncates complete scene source after that check.
    const config = {model_provider:provider, cli_auth_credentials_store:'file',tool_output_token_limit:131072,
      'features.shell_tool':false,'features.unified_exec':false,'features.multi_agent':false,'features.code_mode':false,
      'features.skip_host_skill_discovery':true,web_search:'disabled',project_doc_max_bytes:0};
    if(server){
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      Object.assign(config,{'model_providers.studio.name':'Studio','model_providers.studio.base_url':'http://127.0.0.1:'+server.address().port+'/v1',
        'model_providers.studio.wire_api':'responses','model_providers.studio.env_key':'STUDIO_ROUTE_TOKEN'});
      // Budgeted task RPCs require a fresh host reservation per inference.
      if(onModelRequest)Object.assign(config,{'model_providers.studio.request_max_retries':0,'model_providers.studio.stream_max_retries':0});
    }
    if(imageOnly)config['features.image_generation']=true;
    let imageItem, duplicate=false;
    let grant;
    let threadId, finish, stop;
    const done=new Promise((resolve,reject)=>{finish=resolve;stop=reject;});
    done.catch(()=>{});
    client=startClient(directory,{config,env:relay?{STUDIO_ROUTE_TOKEN:relay.token}:officialAccount.officialHome?{CODEX_HOME:officialAccount.officialHome}:{},onExit:()=>{lifecycle.abort(failure());stop(failure());},
      onRequest:async msg=>{
        if(msg.method==='account/chatgptAuthTokens/refresh' && grant && officialAccount?.getGrant){
          if(msg.params?.previousAccountId!==grant.chatgptAccountId)throw failure();
          const next=await officialAccount.getGrant();
          if(next.chatgptAccountId!==grant.chatgptAccountId || next.accessToken===grant.accessToken)throw failure();
          grant=next;return {...grant,chatgptPlanType:null};
        }
        const p=msg.params, tool=allowed.get(p?.tool);
        if(msg.method!=='item/tool/call' || !threadId || p.threadId!==threadId || !tool) throw failure();
        if(!recovery.accepts(p.turnId))throw failure();
        // Studio tools take a flat record of strings. A recovered turn can
        // repeat a call under a new callId. Return its original receipt.
        const key=JSON.stringify([p.tool,Object.entries(p.arguments??{}).sort(([a],[b])=>a.localeCompare(b))]);
        if(recovery.resuming && toolReceipts.has(key))return toolReceipts.get(key);
        recovery.toolStarted(p.callId);
        const resultPromise=(async()=>{
          onTool(tool.name);
          const result=await tool.execute(p.callId,p.arguments);
          return {success:!result.isError,contentItems:result.content.map(part=>{
            if(part.type==='text')return {type:'inputText',text:part.text};
            if(part.type==='image' && ['image/png','image/jpeg'].includes(part.mimeType) && typeof part.data==='string')return {type:'inputImage',imageUrl:`data:${part.mimeType};base64,${part.data}`};
            throw failure();
          })};
        })().catch(()=>({success:false,contentItems:[{type:'inputText',text:'Studio 工具调用失败'}]}))
          .finally(()=>recovery.toolFinished(p.callId));
        if(!onModelRequest)toolReceipts.set(key,resultPromise);
        return resultPromise;
      },
      onEvent:msg=>{
        if(!threadId || msg.params?.threadId!==threadId)return;
        if(!imageOnly)return recovery.event(msg);
        if(msg.method==='item/completed' && msg.params.item.type==='imageGeneration'){
          if(imageItem && imageItem.id!==msg.params.item.id)duplicate=true;
          imageItem=msg.params.item;
        }
        if(msg.method==='turn/completed'){
          if(msg.params.turn.status!=='completed')stop(failure());
          else finish(!duplicate && imageItem?.status==='completed' && !imageItem.failure ? imageItem : null);
        }
      }});
    await client.initialize();
    const {rpc}=client;
    if(officialAccount){
      if(officialAccount.getGrant){
        grant=await officialAccount.getGrant();
        const login=await rpc('account/login/start',{type:'chatgptAuthTokens',...grant});
        if(login.type!=='chatgptAuthTokens')throw failure();
      }
      if((await rpc('account/read',{refreshToken:false})).account?.type!=='chatgpt')throw failure();
    }
    const thread=await rpc('thread/start',{model,modelProvider:provider,allowProviderModelFallback:false,ephemeral:true,
      cwd:directory, sandbox:'read-only',approvalPolicy:'never',environments:[],baseInstructions:instructions,
      dynamicTools:tools.map(t=>({type:'function',name:t.name,description:t.description,inputSchema:t.parameters,deferLoading:false}))});
    if(thread.model !== model || thread.modelProvider !== provider) throw failure();
    threadId=thread.thread.id;
    const reasoning={off:'none',max:'xhigh',auto:undefined}[effort] ?? (effort==='auto'?undefined:effort);
    const params={threadId,effort:reasoning,...(outputSchema && {outputSchema}),input:[{type:'text',text:prompt,text_elements:[]},...images.map(url=>({type:'image',url}))]};
    if(!imageOnly)return await recovery.run(rpc,params);
    await rpc('turn/start',params);
    const result=await done;
    // Only the native completed image item can supply bytes. Do not resolve model text or URLs.
    if(typeof result?.result==='string' && result.result.length>0 && result.result.length<=24*1024*1024)return result.result;
    if(typeof result?.savedPath==='string'){
      const file=await realpath(result.savedPath);
      const root=path.join(await realpath(directory),'generated_images')+path.sep;
      if(file.startsWith(root)){
        const info=await stat(file);
        if(info.isFile() && info.size<=16*1024*1024)return (await readFile(file)).toString('base64');
      }
    }
    return null;
  } finally {
    lifecycle.abort();
    server?.closeAllConnections(); server?.close(); await client?.close();
    await rm(directory,{recursive:true,force:true,maxRetries:3});
  }
}

function upstreamCode(status){
  if(status===401||status===403)return 'CODEX_AUTH_FAILED';
  if(status===429)return 'CODEX_RATE_LIMIT';
  if(status===408||status===504)return 'CODEX_UPSTREAM_TIMEOUT';
  if(status===502||status===503)return 'CODEX_HTTP_'+status;
  if(status>=500)return 'CODEX_UPSTREAM_UNAVAILABLE';
  return 'CODEX_PROTOCOL_ERROR';
}
function createRelay(model, connection, allowed, fetchImpl, onModelRequest, reportForRequest, structured,strictRequestBudget){
  const token = randomBytes(32).toString('hex');
  const headers = () => ({...connection.apiKey ? {Authorization: 'Bearer ' + connection.apiKey} : {}, ...connection.headers});
  const server = createServer(async (req, res) => {
    const controller = new AbortController();
    const report=reportForRequest();
    let backoff,networkCode;
    const upstreamFetch=async(url,init)=>{
      if(strictRequestBudget)await onModelRequest();
      try{
        const response=await fetchImpl(url,{...init,redirect:'error'});
        backoff=retryAfter(response);
        return response;
      }catch(error){
        networkCode=networkFailure(error);
        report(networkCode);
        throw failure();
      }
    };
    const onUpstreamError=({status,body})=>report(upstreamCode(status),status,body,backoff);
    // This is the Chat Completions wire format, not a claim that a remote model has vision.
    // Unsupported remote models must reject images; never strip them into a text-only review.
    const chat = createResponsesChatHandler({onUpstreamError,upstreamBase: connection.baseUrl, capabilities: {imageInput: 'image_url',passthroughFields:structured ? ['response_format'] : []}, buildHeaders: async () => headers()}, {fetchImpl: upstreamFetch});
    const anthropic = createResponsesAnthropicHandler({onUpstreamError,upstreamBase:connection.baseUrl, buildHeaders:async () => ({
      'anthropic-version':'2023-06-01', ...(connection.provider === 'studio-copilot' ? headers() : connection.apiKey ? {'x-api-key':connection.apiKey} : {})
    })}, {fetchImpl:upstreamFetch});
    res.on('close', () => controller.abort());
    try {
      if (req.method !== 'POST' || req.url !== '/v1/responses' || req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(403).end(); return;
      }
      const chunks = []; let bytes = 0;
      for await (const chunk of req) {
        if ((bytes += chunk.length) > 12 * 1024 * 1024) throw failure();
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (body.model !== model) throw failure();
      // New native runtimes also advertise tools in input.additional_tools.
      // Rebuild both paths from the host registry; native exec/shell wrappers
      // must not bypass Studio's tool allowlist in the protocol translator.
      body.tools = [...allowed.values()].map(tool => ({type:'function',name:tool.name,description:tool.description,parameters:tool.parameters}));
      if (Array.isArray(body.input)) body.input = body.input.filter(item => item?.type !== 'additional_tools');
      const output = studioResponseStream(res,allowed,report,code=>networkCode==='CODEX_TLS_FAILED'?400:code);
      // Trusted model-generation boundary, never inferred from tool-call order.
      try { if(!strictRequestBudget)await onModelRequest?.(); }
      catch {
        // The local budget or host channel refused the request. No upstream
        // was contacted and Codex must not retry a failed reservation.
        report('PI_RUNTIME_ERROR');
        res.writeHead(400).end();return;
      }
      if (connection.api === 'anthropic-messages') {
        await anthropic.handle({parsedBody:body,res:output}); return;
      }
      if (connection.api === 'openai-completions') {
        await chat.handle({parsedBody: body, res:output}); return;
      }
      const response = await upstreamFetch(connection.baseUrl + '/responses', {method:'POST', signal: controller.signal,
        headers:{...headers(), 'content-type':'application/json', accept:'text/event-stream'}, body:JSON.stringify(body)});
      if (!response.ok || !response.body) {
        const status=response.status>=400?response.status:400;
        const reader=response.body?.getReader();
        const chunk=await reader?.read().catch(()=>undefined);
        void reader?.cancel().catch(()=>{});
        onUpstreamError({status,body:new TextDecoder().decode(chunk?.value?.subarray(0,8192))});
        res.writeHead(status).end();return;
      }
      output.writeHead(200);
      for await (const chunk of response.body) if (!output.write(chunk)) break;
      output.end();
    } catch {
      if(!networkCode)report(res.headersSent?'CODEX_STREAM_INTERRUPTED':'CODEX_PROTOCOL_ERROR');
      if (!res.headersSent) res.writeHead(networkCode && networkCode!=='CODEX_TLS_FAILED'?502:400);
      res.end();
    }
  });
  return {server,token};
}
