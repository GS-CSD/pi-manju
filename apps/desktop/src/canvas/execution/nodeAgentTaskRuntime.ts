import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, realpath, rename, rm } from 'node:fs/promises';
import { join, parse, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { NodeAgentTask, NodeAgentTaskAdapter, NodeAgentTaskContext, NodeAgentTaskRuntime, NodeAgentTaskRuntimeOptions, NodeAgentTaskStart } from './nodeAgentTaskTypes';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/).refine(s => s !== '.' && s !== '..');
const uuid = z.string().uuid();
const kind = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const code = z.string().regex(/^(?:FULL_SCENE_|NODE_AGENT_TASK_)[A-Z_]{1,80}$/).max(100);
const phase = z.enum(['creating','rendering','repairing','reviewing','exporting','finished']);
export const nodeAgentTaskPolicySchema = z.object({ maxToolCalls: z.number().int().min(1).max(64), maxModelCalls:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable().optional(), noProgressLimit:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable().optional(), maxRepairs: z.number().int().min(0).max(6), maxDurationMs: z.number().int().min(60_000).max(3_600_000) }).strict();
export const nodeAgentTaskStartSchema = z.object({ projectId:id, nodeId:id, baseRevision:z.string().min(1).max(200), engine:z.enum(['pi','codex','dsh']), model:z.object({provider:z.string().min(1).max(200),id:z.string().min(1).max(500)}).strict(), thinkingLevel:z.enum(['off','minimal','low','medium','high','xhigh','max','auto']).optional(), policy:nodeAgentTaskPolicySchema.extend({maxModelCalls:nodeAgentTaskPolicySchema.shape.maxModelCalls.default(null),noProgressLimit:nodeAgentTaskPolicySchema.shape.noProgressLimit.default(3)}) }).strict();
const lookupSchema = z.object({projectId:id,nodeId:id.optional(),taskId:uuid.optional()}).strict();
export const nodeAgentTaskSchema = z.object({ kind, id:uuid, projectId:id, nodeId:id, baseRevision:z.string().min(1).max(200), currentRevision:z.string().min(1).max(200), status:z.enum(['running','completed','needs_attention','cancelled']), settling:z.boolean().optional(), phase, toolCalls:z.number().int().min(0).max(64), requestLimit:z.literal(3).optional(),modelCalls:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0), repairs:z.number().int().min(0).max(6), policy:nodeAgentTaskPolicySchema, route:z.object({engine:z.enum(['pi','codex','dsh']),provider:z.string().min(1).max(200),modelId:z.string().min(1).max(500),thinkingLevel:z.enum(['off','minimal','low','medium','high','xhigh','max','auto']).optional()}).strict().optional(),history:z.array(z.object({at:z.string().datetime(),phase,code}).strict()).max(64),message:z.string().max(1000).optional(),error:code.optional(),createdAt:z.string().datetime(),updatedAt:z.string().datetime() }).strict();
const agentErrors: Record<string,string> = { AGENT_ENGINE_UNSUPPORTED:'ENGINE_UNSUPPORTED', AGENT_ROUTE_MISMATCH:'MODEL_CHANGED', PI_MODEL_UNAVAILABLE:'MODEL_UNAVAILABLE', PI_MODEL_BUDGET:'MODEL_BUDGET', PI_TIMEOUT:'MODEL_TIMEOUT', PI_UNAVAILABLE:'ENGINE_UNAVAILABLE', PI_NODE_VERSION:'ENGINE_UNAVAILABLE', PI_BUSY:'AGENT_BUSY', PI_CANCELLED:'AGENT_CANCELLED', PI_REPLY_INVALID:'INVALID_AGENT_INPUT', PI_RUNTIME_ERROR:'AGENT_FAILED', CODEX_PROVIDER_ERROR:'PROVIDER_ERROR', DSH_UNAVAILABLE:'ENGINE_UNAVAILABLE', DSH_NODE_VERSION:'ENGINE_UNAVAILABLE', DSH_RUNTIME_ERROR:'AGENT_FAILED' };
export function nodeAgentTaskSafeError(error: unknown, prefix = 'NODE_AGENT_TASK_') {
  const agentCode = (error as {code?:unknown}|null)?.code;
  if (typeof agentCode === 'string' && Object.hasOwn(agentErrors,agentCode)) return `${prefix}${agentErrors[agentCode]}`;
  return error instanceof Error && code.safeParse(error.message).success ? error.message : `${prefix}FAILED`;
}
// Type erasure is confined to the registry: each registered adapter creates and consumes its own state.
type Adapter = NodeAgentTaskAdapter<any, any, any>;
type Runtime = NodeAgentTaskContext<NodeAgentTaskStart, NodeAgentTask, any> & { adapter:Adapter; roleRequests:Set<string>; modelRounds:number; noProgress:number; progressTools:number; repeats:Map<string,number>; serial:Promise<unknown>; timer?:ReturnType<typeof setTimeout>; storageFailed:boolean; drained?:boolean; finalization?:Promise<void>; stopping?:Promise<void> };
export function createNodeAgentTaskRuntime(options: NodeAgentTaskRuntimeOptions): NodeAgentTaskRuntime {
  if(options.requestLimit!==undefined&&options.requestLimit!==3)throw Error('NODE_AGENT_TASK_INVALID_REQUEST_LIMIT');
  const root = resolve(options.directory), tasks = new Map<string,NodeAgentTask>(), active = new Map<string,Runtime>(), starting = new Set<string>(), adapters = new Map<string,Adapter>();
  let writes = Promise.resolve();
  let wireUsed=0, budgetReady:Promise<void>|undefined;
  const budgetFile=join(root,'.isolated-request-budget.jsonl');
  async function initBudget(){
    await directory(root,true);const h=await open(budgetFile,'wx',0o600);
    try{await h.writeFile(JSON.stringify({limit:3,scope:'one-isolated-question'})+'\n');await h.sync();}finally{await h.close();}
  }
  async function reserveWire(r:Runtime){
    if(!r.task.requestLimit)return;
    if(wireUsed>=3)fail('MODEL_BUDGET',r);
    const used=++wireUsed;
    const operation=writes.catch(()=>{}).then(async()=>{const h=await open(budgetFile,'a');try{await h.writeFile(JSON.stringify({used,taskId:r.task.id})+'\n');await h.sync();}finally{await h.close();}});
    writes=operation;try{await operation;}catch{r.storageFailed=true;r.controller.abort();fail('PERSISTENCE_FAILED',r);}
  }
  const prefix = (r?:Runtime) => r?.adapter.errorPrefix ?? 'NODE_AGENT_TASK_';
  function fail(suffix:string, r?:Runtime): never { throw Error(`${prefix(r)}${suffix}`); }
  const folder = (projectId:string) => join(root,id.parse(projectId),'.automation');
  const busy = (projectId?:string) => projectId ? starting.has(projectId) || [...active.values()].some(r=>r.task.projectId===projectId) : starting.size>0 || active.size>0;
  async function directory(path:string, create:boolean) {
    const absolute=resolve(path); let cursor=parse(absolute).root;
    for(const segment of absolute.slice(cursor.length).split(sep).filter(Boolean)) {
      cursor=join(cursor,segment);
      if(create) try {await mkdir(cursor,{mode:0o700});} catch(e) {if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
      const stat=await lstat(cursor);
      if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(cursor)!==cursor)fail('UNSAFE_PATH');
    }
    return absolute;
  }
  async function persist(task:NodeAgentTask) {
    task.updatedAt=new Date().toISOString(); const snapshot=JSON.stringify(task);
    if(Buffer.byteLength(snapshot)>2_000_000)fail('JOURNAL_LIMIT',active.get(task.id));
    const operation=writes.catch(()=>{}).then(async()=>{
      const path=await directory(folder(task.projectId),true), temporary=join(path,`.${randomUUID()}.tmp`);
      const handle=await open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
      try {await handle.writeFile(snapshot);await handle.sync();}finally{await handle.close();}
      try {await directory(path,false);await rename(temporary,join(path,`${task.id}.json`));}finally{await rm(temporary,{force:true}).catch(()=>{});}
    });
    writes=operation;
    try{await operation;}catch{const r=active.get(task.id);if(r){r.storageFailed=true;r.controller.abort();}fail('PERSISTENCE_FAILED',r);}
  }
  async function readJournal(file:string) {
    const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const stat=await handle.stat();if(!stat.isFile()||stat.nlink!==1||stat.size>2_000_000||stat.size<1)fail('INVALID_JOURNAL');
      const buffer=Buffer.alloc(2_000_001);let size=0;
      while(size<buffer.length){const read=await handle.read(buffer,size,buffer.length-size,null);if(!read.bytesRead)break;size+=read.bytesRead;}
      if(size>2_000_000)fail('INVALID_JOURNAL');
      const raw=JSON.parse(buffer.subarray(0,size).toString());
      const taskKind=kind.parse(raw.kind??'blender'), adapter=adapters.get(taskKind);
      if(!adapter)fail('UNKNOWN_KIND');
      // Check the common envelope independently of each domain's strict extension schema.
      if(raw.policy&&raw.policy.maxModelCalls===undefined)raw.policy.maxModelCalls=25;
      nodeAgentTaskSchema.passthrough().parse({...raw,kind:taskKind});
      return {task:adapter.taskSchema.parse({...raw,kind:taskKind}) as NodeAgentTask,adapter};
    }finally{await handle.close();}
  }
  async function loadProject(projectId:string) {
    let path:string;
    try{path=await directory(folder(projectId),false);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
    let count=0;
    for await(const entry of await opendir(path)) {
      if(++count>512)fail('JOURNAL_LIMIT');
      if(!entry.name.endsWith('.json')||!uuid.safeParse(entry.name.slice(0,-5)).success)continue;
      if(entry.isSymbolicLink()||!entry.isFile())fail('UNSAFE_PATH');
      const taskId=entry.name.slice(0,-5);if(tasks.has(taskId))continue;
      const {task,adapter}=await readJournal(join(path,entry.name));
      if(task.id!==taskId||task.projectId!==projectId)fail('INVALID_JOURNAL');
      await adapter.recover(task);
      if(task.status==='running'||task.settling){
        if(task.status==='running'){task.status='needs_attention';task.phase='finished';task.error=`${adapter.errorPrefix??'NODE_AGENT_TASK_'}INTERRUPTED`;}
        task.settling=false;task.message='宿主重启；已停止收尾，未自动重放任何调用或副作用，请核对已提交事实。';
      }
      await persist(task);tasks.set(task.id,task);
    }
  }
  function live(r:Runtime,signal?:AbortSignal) {
    if(r.storageFailed)fail('PERSISTENCE_FAILED',r);
    if(r.controller.signal.aborted||signal?.aborted||r.task.status!=='running')fail('CANCELLED',r);
    if(Date.now()>=r.deadline)fail('TIMEOUT',r);
  }
  async function current(r:Runtime,signal?:AbortSignal) {
    live(r,signal);const stored=await options.getProject(r.task.projectId);live(r,signal);
    if(!stored||stored.version!==r.stored.version||stored.project.headRevision!==r.task.currentRevision||r.adapter.fingerprint(stored.project)!==r.fingerprint)fail('STALE',r);
    r.adapter.validateCurrent?.(r);return stored;
  }
  async function event(r:Runtime,eventCode:string,nextPhase=r.task.phase) {
    code.parse(eventCode);phase.parse(nextPhase);
    r.task.phase=nextPhase;r.task.history.push({at:new Date().toISOString(),phase:nextPhase,code:eventCode});r.task.history=r.task.history.slice(-64);await persist(r.task);
  }
  function stopEffects(r:Runtime):Promise<void> {
    return r.stopping ??= Promise.resolve().then(async () => {
    r.controller.abort();for(const id of r.roleRequests){try{options.cancelAsk(id)}catch{}}try{options.cancelAsk(r.task.id);}catch{/* Late replies remain fenced. */}
    await r.adapter.stopEffects(r);
    });
  }
  async function finish(r:Runtime,status:'cancelled'|'needs_attention',error:string) {
    if(r.task.status!=='running')return;
    r.task.status=status;r.task.phase='finished';r.task.error=error;
    if(error.endsWith('MODEL_BUDGET'))r.task.message=r.task.requestLimit?'隔离测试整题发送额度已用尽，未发出后续请求。':'已达到本任务设置的模型轮次上限，未发出后续请求。';
    if(error.endsWith('NO_PROGRESS'))r.task.message='连续模型轮次没有工具活动，已停止；请核对目标与现有成果后决定下一步。';
    const stopping=stopEffects(r);
    try { await persist(r.task); } finally { await stopping; }
  }
  async function execute(r:Runtime,name:string,args:Record<string,string>,signal:AbortSignal,context:{modelRound:number}) {
    try {
      await current(r,signal);
      if(!r.adapter.tools.some((tool:any)=>tool.name===name))fail('UNKNOWN_TOOL',r);
      reserveTool(r);await event(r,`${prefix(r)}TOOL_RESERVED`);await current(r,signal);
      if(!Number.isSafeInteger(context?.modelRound)||context.modelRound<=0)fail('MODEL_ROUND_REQUIRED',r);
      if(!(context.modelRound>=1&&context.modelRound<=r.modelRounds))fail('MODEL_ROUND_UNRESERVED',r);
      const result=await r.adapter.execute(r,name,args,signal,context);
      if(r.task.status==='running')await current(r,signal);
      await persist(r.task);return result;
    } catch(error) {
      const errorCode=error instanceof z.ZodError||error instanceof SyntaxError?`${prefix(r)}INVALID_ARGUMENTS`:nodeAgentTaskSafeError(error,prefix(r));
      if(r.task.status!=='running')throw Error(errorCode);
      const fatal=!(errorCode.startsWith('FULL_SCENE_AUTOMATION_')||errorCode.startsWith('NODE_AGENT_TASK_'))||/(?:STALE|BUDGET|TIMEOUT|PERSISTENCE|EXECUTION_STOPPED|RENDER_SETTINGS_CHANGED|MOVIE_FAILED|INVALID_IMAGES|RUN_MISSING|MOVIE_MISSING|SCENE_CANCELLED|(?:AUTOMATION|TASK)_FAILED)$/.test(errorCode)||r.controller.signal.aborted||signal.aborted;
      if(fatal){await finish(r,'needs_attention',errorCode);throw Error(errorCode);}
      const key=`${r.fingerprint}/${errorCode}`,count=(r.repeats.get(key)??0)+1;
      if(!name.endsWith('_wait'))r.repeats.set(key,count);
      if(count>=3){await finish(r,'needs_attention',`${prefix(r)}REPEATED_ERROR`);throw Error(`${prefix(r)}REPEATED_ERROR`);}
      await event(r,`${prefix(r)}TOOL_REJECTED`);
      return {error:errorCode,message:errorCode.endsWith('REVIEW_ROUND_REQUIRED')?'本批次调用前模型尚未收到图像；必须在工具图像反馈后的下一模型轮阅读三图，再决定是否接受。':'本工具未完成；保持原目标与输出规格，inspect当前源码后修正，不能声称成功。'};
    }
  }
  function reserveTool(r:Runtime) {
    if(r.task.toolCalls+(r.adapter.workUnits?.(r.task)??0)>=r.task.policy.maxToolCalls)fail('TOOL_BUDGET',r);
    r.task.toolCalls++;
  }
  async function reserveModel(r:Runtime,round:number,signal:AbortSignal) {
    try {
      await current(r,signal);
      if(!Number.isSafeInteger(round)||round!==r.modelRounds+1)fail('MODEL_ROUND_REPLAY',r);
      if(r.task.modelCalls>=Math.min(r.task.policy.maxModelCalls==null?Infinity:r.task.policy.maxModelCalls,r.task.requestLimit??Infinity))fail('MODEL_BUDGET',r);
      const progress=r.task.toolCalls+(r.adapter.workUnits?.(r.task)??0);
      r.noProgress=progress!==r.progressTools?0:r.noProgress;
      r.progressTools=progress;
      if(r.task.policy.noProgressLimit!==null&&r.noProgress>=(r.task.policy.noProgressLimit??3))fail('NO_PROGRESS',r);
      r.noProgress++;
      await reserveWire(r);
      r.modelRounds++;r.task.modelCalls++;
      await event(r,`${prefix(r)}MODEL_RESERVED`);await current(r,signal);
    }catch(error){if(r.task.status==='running')await finish(r,'needs_attention',nodeAgentTaskSafeError(error,prefix(r)));throw Error(nodeAgentTaskSafeError(error,prefix(r)));}
  }
  async function roleSession(r:Runtime,spec:Parameters<NodeAgentTaskContext<any,any,any>['roleSession']>[0]){
    if(!spec.authorized)fail('MODEL_APPROVAL_REQUIRED',r);
    await current(r);
    if(!/^[a-z][a-z0-9_-]{0,59}$/.test(spec.role)||spec.project.id!==r.task.projectId
      ||spec.project.graph.nodes.some(node=>node.id!==r.task.nodeId)||r.roleRequests.size>=2)fail('ROLE_SCOPE',r);
    const requestId=randomUUID();r.roleRequests.add(requestId);
    let rounds=0;
    const serial=<T>(fn:()=>Promise<T>)=>{
      const operation=r.serial.then(fn);r.serial=operation.catch(()=>{});return operation;
    };
    try{
      await spec.onStart?.(requestId);await current(r);
      const reply=await options.runAgent({requestId,project:structuredClone(spec.project),request:spec.request,
        selectedNodeId:r.task.nodeId,...(spec.imageDataUrls?{imageDataUrls:spec.imageDataUrls}:{}),engine:r.input.engine,model:r.input.model,thinkingLevel:r.input.thinkingLevel},{
        ...(r.task.requestLimit?{strictRequestBudget:true}:{}),maxModelCalls:r.task.policy.maxModelCalls??null,tools:structuredClone(spec.tools),timeoutMs:Math.max(1,r.deadline-Date.now()),maxToolCalls:r.task.policy.maxToolCalls,
        beforeModelRequest(round,signal){return serial(async()=>{
          if(round!==rounds+1)fail('MODEL_ROUND_REPLAY',r);
          await reserveModel(r,r.modelRounds+1,AbortSignal.any([r.controller.signal,signal]));rounds++;
        });},
        execute(name,args,signal,context){return serial(async()=>{
          await current(r,signal);
          if(r.controller.signal.aborted||!rounds||context.modelRound!==rounds||!spec.tools.some(t=>t.name===name))fail('ROLE_SCOPE',r);
          reserveTool(r);await event(r,`${prefix(r)}ROLE_TOOL_RESERVED`);
          const result=await spec.execute(name,args);await current(r,signal);return result;
        });}
      });
      await current(r);
      if(reply.engine!==r.input.engine||reply.provider!==r.input.model.provider||reply.model!==r.input.model.id)fail('MODEL_CHANGED',r);
      return reply;
    }finally{r.roleRequests.delete(requestId);}
  }
  function finalize(r:Runtime):Promise<void> {
    if(r.finalization)return r.finalization;
    const operation=(async()=>{
      r.task.settling=false;
      try{await persist(r.task);}catch{r.task.settling=true;r.task.error=`${prefix(r)}PERSISTENCE_FAILED`;return;}
      active.delete(r.task.id);
    })();r.finalization=operation;return operation.finally(()=>{r.finalization=undefined;});
  }
  async function failed(r:Runtime,error:unknown) {
    const routeChanged=(error as {code?:unknown}|null)?.code==='AGENT_ROUTE_MISMATCH'||nodeAgentTaskSafeError(error,prefix(r))===`${prefix(r)}MODEL_CHANGED`;
    if(r.task.status==='completed'&&routeChanged)r.task.status='running';
    if(r.task.status==='running')await finish(r,'needs_attention',r.storageFailed?`${prefix(r)}PERSISTENCE_FAILED`:routeChanged?`${prefix(r)}MODEL_CHANGED`:nodeAgentTaskSafeError(error,prefix(r))).catch(()=>{});
  }
  async function run(r:Runtime) {
    let native:Promise<unknown>|undefined;
    let deliver=false;
    try {
      await current(r);
      if(await r.adapter.runLocal?.(r)){await persist(r.task);return;}
      const aborted=new Promise<never>((_resolve,reject)=>{const abort=()=>reject(Error(`${prefix(r)}CANCELLED`));if(r.controller.signal.aborted)abort();else r.controller.signal.addEventListener('abort',abort,{once:true});});
      native=Promise.resolve().then(()=>{live(r);return options.runAgent({requestId:r.task.id,project:structuredClone(r.stored.project),request:r.adapter.request,imageDataUrls:r.adapter.initialImages?.(r),selectedNodeId:r.task.nodeId,engine:r.input.engine,model:r.input.model,thinkingLevel:r.input.thinkingLevel},{
        ...(r.task.requestLimit?{strictRequestBudget:true}:{}),
        beforeModelRequest(round,signal){const operation=r.serial.then(()=>reserveModel(r,round,signal));r.serial=operation.catch(()=>{});return operation;},
        maxModelCalls:r.task.policy.maxModelCalls??null,tools:structuredClone(r.adapter.tools),timeoutMs:Math.max(1,r.deadline-Date.now()),maxToolCalls:r.task.policy.maxToolCalls,
        execute(name,args,signal,context){const operation=r.serial.then(()=>execute(r,name,args,signal,context));r.serial=operation.catch(()=>{});return operation;}
      });}).then(reply=>{if(reply.engine!==r.input.engine||reply.provider!==r.input.model.provider||reply.model!==r.input.model.id)fail('MODEL_CHANGED',r);});
      await Promise.race([aborted,native]);await r.serial;
      if(r.task.status==='running' && r.adapter.deliveryReady?.(r)){
        await current(r);
        r.task.status='completed';
        deliver=true;
      }
      if(r.task.status==='running')await finish(r,'needs_attention',`${prefix(r)}INCOMPLETE`);
    }catch(error){await failed(r,error);}
    finally {
      // Even after abort/completion, actual native return must verify the route and drain.
      // A killed ask may still own accepted host effects; never release its shared lock early.
      if(native)await native.catch(error=>failed(r,error));
      if(r.timer)clearTimeout(r.timer);
      await r.serial.catch(()=>{});
      // Native rejection/cancel receipts can precede worker/process exit. Keep
      // the shared reservation until the original owners report actual drain.
      try {
        while(options.isAgentBusy()) await new Promise<void>(resolve=>setTimeout(resolve,25));
        await r.stopping;
        await r.adapter.drainEffects?.(r);
      } catch {
        if(r.task.status==='completed'){r.task.status='needs_attention';r.task.phase='finished';}
        r.task.error=`${prefix(r)}DRAIN_FAILED`;
        r.task.message='无法确认已提交操作已退出；保留收尾锁定，请核对原执行服务。';
        await persist(r.task).catch(()=>{});return;
      }
      if (deliver && r.adapter.publish && r.task.status==='completed') {
        try {
          if (r.controller.signal.aborted || r.storageFailed) fail('PUBLISH_INTERRUPTED',r);
          await r.adapter.publish(r);
        } catch (error) {
          r.task.status='needs_attention';
          r.task.error=nodeAgentTaskSafeError(error,prefix(r));
          r.task.message='成片回填未确认，请查看任务记录。原项目和导出文件已保留。';
        }
      }
      r.drained=true;await finalize(r);
    }
  }
  return {
    register(adapter){kind.parse(adapter.kind);if(adapter.errorPrefix&&!/^(?:FULL_SCENE_AUTOMATION_|NODE_AGENT_TASK_)$/.test(adapter.errorPrefix))fail('INVALID_ADAPTER');if(adapters.has(adapter.kind))fail('DUPLICATE_KIND');adapters.set(adapter.kind,adapter);},
    isBusy:busy,
    async start(taskKind,raw) {
      const adapter=adapters.get(kind.parse(taskKind));if(!adapter)fail('UNKNOWN_KIND');
      // Domain confirmation/permissions must be validated before reservation or the first await.
      const input=adapter.parseStart(raw);nodeAgentTaskStartSchema.passthrough().parse(input);
      const startFail=(suffix:string):never=>{throw Error(`${adapter.errorPrefix??'NODE_AGENT_TASK_'}${suffix}`);};
      if(options.requestLimit&&(taskKind!=='creative'||input.engine!=='codex'))startFail('REQUEST_LIMIT_UNSUPPORTED');
      if(options.requestLimit)await (budgetReady??=initBudget());
      // A single native session is shared by ALL project/kind adapters in this instance.
      if(busy()||options.isAgentBusy())startFail('BUSY');starting.add(input.projectId);
      try {
        await loadProject(input.projectId);const stored=await options.getProject(input.projectId);
        if(!stored||stored.project.id!==input.projectId||stored.project.headRevision!==input.baseRevision)startFail('STALE');
        if(options.isAgentBusy())startFail('BUSY');
        await options.assertProjectIdle?.(input.projectId);
        const prepared=await adapter.prepare(input,stored!);
        const now=new Date().toISOString();
        const task=adapter.taskSchema.parse({...prepared.task,kind:taskKind,id:randomUUID(),projectId:input.projectId,nodeId:input.nodeId,baseRevision:input.baseRevision,currentRevision:input.baseRevision,status:prepared.task?.status??'running',settling:!prepared.task?.status||prepared.task.status==='running',phase:prepared.task?.phase??(prepared.task?.status&&prepared.task.status!=='running'?'finished':'rendering'),toolCalls:0,modelCalls:0,repairs:0,policy:nodeAgentTaskStartSchema.shape.policy.parse(input.policy),...(options.requestLimit?{requestLimit:options.requestLimit}:{}),route:{engine:input.engine,provider:input.model.provider,modelId:input.model.id,...(input.thinkingLevel?{thinkingLevel:input.thinkingLevel}:{})},history:[],createdAt:now,updatedAt:now}) as NodeAgentTask;
        const r:Runtime={adapter,task,input,state:prepared.state,controller:new AbortController(),stored:structuredClone(stored!),fingerprint:adapter.fingerprint(stored!.project),roleRequests:new Set(),deadline:Date.now()+input.policy.maxDurationMs,modelRounds:0,noProgress:0,progressTools:0,repeats:new Map(),serial:Promise.resolve(),storageFailed:false,getProject:id=>options.getProject(id),saveProject:input=>options.saveProject(input),updateStored(saved){if(saved.project.id!==r.task.projectId)fail('STALE',r);r.stored=saved;r.fingerprint=adapter.fingerprint(saved.project);r.task.currentRevision=saved.project.headRevision;},reserveTool:()=>reserveTool(r),roleSession:spec=>roleSession(r,spec),current:signal=>current(r,signal),live:signal=>live(r,signal),event:(eventCode,nextPhase)=>event(r,eventCode,nextPhase),persist:()=>persist(r.task),stopEffects:()=>stopEffects(r)};
        tasks.set(task.id,task);active.set(task.id,r);
        try{await persist(task);}catch(error){active.delete(task.id);throw error;}
        if(task.status!=='running'){active.delete(task.id);return structuredClone(task);}
        r.timer=setTimeout(()=>{void (r.task.status==='running' ? finish(r,'needs_attention',`${prefix(r)}TIMEOUT`) : stopEffects(r)).catch(()=>{});},Math.max(1,r.deadline-Date.now()));
        const initial=structuredClone(task);void run(r);return initial;
      }finally{starting.delete(input.projectId);}
    },
    async get(raw) {
      const input=lookupSchema.parse(raw);await loadProject(input.projectId);
      const task=input.taskId?tasks.get(input.taskId):[...tasks.values()].filter(t=>t.projectId===input.projectId&&(!input.nodeId||t.nodeId===input.nodeId)).sort((a,b)=>Number(active.has(b.id))-Number(active.has(a.id))||Number(b.status==='running')-Number(a.status==='running')||b.createdAt.localeCompare(a.createdAt))[0];
      if(task&&(task.projectId!==input.projectId||input.nodeId!==undefined&&task.nodeId!==input.nodeId))fail('INVALID_TARGET');
      const runtime=task&&active.get(task.id);if(runtime?.drained)await finalize(runtime);
      return task&&structuredClone(task);
    },
    async cancel(raw) {
      const input=lookupSchema.extend({nodeId:id,taskId:uuid}).parse(raw);await loadProject(input.projectId);
      const task=tasks.get(input.taskId);if(!task)return undefined;
      if(task.projectId!==input.projectId||task.nodeId!==input.nodeId)fail('INVALID_TARGET');
      const r=active.get(task.id);if(r&&task.status!=='running')await stopEffects(r);else if(r)await finish(r,'cancelled',`${prefix(r)}CANCELLED`);
      return structuredClone(task);
    }
  };
}
