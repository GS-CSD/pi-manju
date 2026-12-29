// @vitest-environment node
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiStudioAgentService } from "../agent/pi/agentService";
import { createPiSystemToolRegistry } from "../agent/tools/systemTools";
import { createPiToolApprovals } from "../agent/tools/approvals";
import { createPiWorkspaceTools } from "../agent/tools/workspaceTools";
let directory: string;
let service: ReturnType<typeof createPiStudioAgentService>;
const project = () => createEmptyVideoProject({ id: "project_pi", title: "Pi test", prompt: "Product ad", initialRevisionId: "rev_pi", createdAt: "2026-09-17T00:00:00.000Z" });
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-pi-test-"));
  const workerPath = path.join(directory, "worker.mjs");
  await writeFile(workerPath, `let data=''; for await(const chunk of process.stdin) data+=chunk; const input=JSON.parse(data); const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
if(input.type==='status') send({type:'status',available:true,configured:true,model:{provider:'test',id:'test',name:'Test'},models:[{provider:'test',id:'test',name:'Test'}],message:'ready'});
else if(input.prompt.includes('等待取消')) setInterval(()=>{},1000);
else if(input.prompt.includes('供应商维护')) send({type:'error',code:'CODEX_HTTP_503',message:'private-token'});
else if(input.prompt.includes('上游断流')) send({type:'error',code:'CODEX_STREAM_INTERRUPTED',message:'private-token'});
else if(input.prompt.includes('错误脱敏')) { process.stderr.write('Authorization: Bearer sk-private-do-not-echo'); send({type:'error',code:'secret-value'}); }
else if(input.prompt.includes('无效方案')) send({type:'result',text:'{"operations":',model:{provider:'test',id:'test'}});
else send({type:'result',text:JSON.stringify({kind:'clarification',message:'当前画布节点已读取\\u2028没有执行生成'}),model:{provider:'test',id:'test'},toolCalls:1});`);
  service = createPiStudioAgentService({ directory, workerPath, sdkPath: path.join(directory, "fake-sdk.js"), nodeExecutable: process.execPath, timeoutMs: 3000 });
});
afterEach(async () => { service.dispose(); await rm(directory, { recursive: true, force: true, maxRetries: 5 }); });
describe("Pi Studio process boundary (fake worker, no live inference)", () => {
  it.each(['pi', 'codex', 'dsh'] as const)('passes the explicit %s engine and verifies the returned route', async engine => {
    const workerPath = path.join(directory, 'engine-worker.mjs');
    await writeFile(workerPath, `let data='';for await(const chunk of process.stdin)data+=chunk;const input=JSON.parse(data);process.stdout.write(JSON.stringify({type:'result',engine:input.engine,model:input.model,text:JSON.stringify({kind:'clarification',message:'Chosen '+input.engine}),toolCalls:0})+'\\n');`);
    const getDshApiKey=vi.fn().mockResolvedValue('isolated-dsh-test-key');
    service = createPiStudioAgentService({directory,workerPath,sdkPath:'fake',nodeExecutable:process.execPath,engineMode:'auto',getDshApiKey});
    const response = await service.ask({requestId:'engine',project:project(),request:'你好',engine,model:{provider:'studio-api-test',id:'chosen'}});
    expect(response).toMatchObject({engine,provider:'studio-api-test',model:'chosen'});
    expect(getDshApiKey).toHaveBeenCalledTimes(engine==='dsh'?1:0);
  });
  it('rejects invalid or model-less explicit engines before requesting any credentials', async () => {
    const getGptConnections=vi.fn();
    service = createPiStudioAgentService({directory,workerPath:'missing',sdkPath:'fake',getGptConnections});
    for(const engine of ['other', 'pi']) await expect(service.ask({requestId:'bad_engine',project:project(),request:'你好',engine} as Parameters<typeof service.ask>[0])).rejects.toMatchObject({code:'AGENT_ENGINE_UNSUPPORTED'});
    expect(getGptConnections).not.toHaveBeenCalled();
  });
  it.each(['engine','provider','id'])('rejects a worker %s substitution without a second inference',async mismatch=>{
    const workerPath=path.join(directory,'wrong-route.mjs');
    await writeFile(workerPath,`let data='';for await(const chunk of process.stdin)data+=chunk;const input=JSON.parse(data);const result={type:'result',engine:input.engine,model:input.model,text:'hello'};${mismatch==='engine'?"result.engine='pi'":`result.model.${mismatch}='substituted'`};process.stdout.write(JSON.stringify(result)+'\\n');`);
    const getGptConnections=vi.fn().mockResolvedValue([]);
    service=createPiStudioAgentService({directory,workerPath,sdkPath:'fake',nodeExecutable:process.execPath,getGptConnections});
    await expect(service.ask({requestId:'wrong',project:project(),request:'你好',engine:'codex',model:{provider:'wanted',id:'wanted'}})).rejects.toMatchObject({code:'AGENT_ROUTE_MISMATCH'});
    expect(getGptConnections).toHaveBeenCalledOnce();
  });
  it.each(['blender', 'three'] as const)('delivers render-aware modeling guidance to the %s worker without changing the user request', async modelingEngine => {
    const workerPath = path.join(directory, 'render-guidance-worker.mjs');
    await writeFile(workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify({request:input.sourceRequest,delivery:input.prompt.includes('渲染交付'),material:input.prompt.includes('材质'),lighting:input.prompt.includes('灯光'),unrendered:input.prompt.includes('尚未渲染'),reference:input.systemPrompt.includes('references/render-delivery.md')})}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 3000 });
    const request = '建模一个有材质、光照和最终渲染的科幻基地';
    const reply = await service.ask({ requestId: 'render_guidance', project: project(), request, modelingEngine });
    const result = JSON.parse(JSON.parse(reply.text).message);
    expect(result.request).toBe(request);
    expect(result).toMatchObject({ delivery: true, material: true, lighting: true, unrendered: true, reference: true });
  });

  it('plans blank modeling goals for the unified task while preserving explicit source-only drafts', async () => {
    const workerPath = path.join(directory, 'blank-modeling-guidance.mjs');
    await writeFile(workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify({request:input.sourceRequest,blank:input.prompt.includes('params 不含 modelingPlan'),sameSession:input.prompt.includes('同一原生会话'),scopedOnly:input.systemPrompt.includes('普通会话没有 studio_scene_create_program 权限'),draftException:input.systemPrompt.includes('只有用户明确要求草案或源码-only 时'),execution:input.execution})}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath });
    for (const request of ['从空白创作冰原卡车，实际看图修改并导出视频', '只要源码-only 草案，不执行']) {
      const reply = await service.ask({ requestId: 'blank_guidance', project: project(), request, modelingEngine: 'blender' });
      const value = JSON.parse(JSON.parse(reply.text).message);
      expect(value.request).toBe(request);
      expect(value).toMatchObject({ blank: true, sameSession: true, scopedOnly: true, draftException: true });
      expect(value.execution).toBeUndefined();
    }
  });

  it('supplies the project Skill to the worker and leaves task selection and clarification to Pi', async () => {
    const workerPath = path.join(directory, 'skill-routing-worker.mjs');
    await writeFile(workerPath, `import { readFileSync } from 'node:fs';let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);
      const body=readFileSync(input.skillPaths[0],'utf8');
      process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:body.includes('name: studio-modeling')?'请明确需要的场景风格':'missing'}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 3000 });
    const reply = await service.ask({ requestId: 'native_skill_route', project: project(), request: '生成一个3D场景' });
    expect(JSON.parse(reply.text).message).toBe('请明确需要的场景风格');
  });
  it.each(['local', undefined] as const)('repairs invalid scene data regardless of modeling preference (%s)', async workflowModeling => {
    const workerPath = path.join(directory, 'preserve-modeling-worker.mjs');
    await writeFile(workerPath, `import { existsSync, writeFileSync } from 'node:fs';
      let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);
      const repaired=existsSync('modeling-attempt');writeFileSync('modeling-attempt','attempted');
      const node={id:repaired?'scene':'video',title:repaired?'3D跟拍':'仅视频',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},params:repaired?{modelingPlan:{version:1,objects:[{name:'hero',shape:'cube',location:[0,0,2],bodyGroup:'hero',scale:[.6,.6,1]}],objectMotions:[{bodyGroup:'hero',easing:'smooth',keyframes:[{at:0,location:[0,0,2]},{at:.5,location:[0,1,1]},{at:1,location:[0,4,1]}]}]}}:{modelingPlan:{version:1,objects:[]}},inputs:{},status:'draft',approval:'required',outputAssetIds:[]};
      const brief={...input.project.brief,objective:input.sourceRequest,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
      const proposal={baseRevision:input.project.headRevision,summary:repaired?'保留建模':'纯视频降级',affectedNodeIds:[node.id],missingInputs:[],operations:[{type:'setBrief',sourceRequest:input.sourceRequest,brief},{type:'addNode',node}]};
      process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify(proposal),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 3000 });
    const reply = await service.ask({ requestId: 'preserve_scene', project: project(), request: '帮我建模一个人从楼梯下来后直行，身后连续跟拍', workflowModeling });
    const proposal = JSON.parse(reply.text);
    expect(proposal.summary).toBe('保留建模');
    expect(proposal.operations.find((operation: { type: string }) => operation.type === 'addNode').node.capabilityId).toBe('model.generate');
  });

  it('repairs invalid scene updates through the generic draft boundary', async () => {
    const current = project();
    current.graph.nodes.push({ id: 'empty_scene', title: '网页动态场景', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [] } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
    const workerPath = path.join(directory, 'repair-empty-scene-worker.mjs');
    await writeFile(workerPath, `import { existsSync, writeFileSync } from 'node:fs';
      let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);const repaired=existsSync('empty-scene-repaired');writeFileSync('empty-scene-repaired','yes');
      const brief={...input.project.brief,objective:input.sourceRequest,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};
      const plan={version:1,objects:[{name:'apple',shape:'apple',location:[0,0,2],bodyType:'dynamic'}]};
      const operations=repaired?[{type:'setBrief',sourceRequest:input.sourceRequest,brief},{type:'setNodeParams',nodeId:'empty_scene',params:{modelingPlan:plan}}]:[{type:'setBrief',sourceRequest:input.sourceRequest,brief},{type:'setNodeParams',nodeId:'empty_scene',params:{modelingPlan:{version:1,objects:[]}}}];
      process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({baseRevision:input.project.headRevision,summary:repaired?'补全空建模节点':'仍为空节点',affectedNodeIds:['empty_scene'],missingInputs:[],operations}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 5000 });
    const reply = await service.ask({ requestId: 'repair_empty_scene', project: current, request: '帮我补全一个苹果的3D建模场景' });
    const proposal = JSON.parse(reply.text);
    expect(proposal.summary).toBe('补全空建模节点');
    expect(proposal.operations.find((operation: { type: string }) => operation.type === 'setNodeParams')).toBeTruthy();
  });

  it('still honors an explicit request to remove an existing scene', async () => {
    const current = project();
    current.graph.nodes.push({ id: 'old_scene', title: '旧场景', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [] } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
    const workerPath = path.join(directory, 'remove-scene-worker.mjs');
    await writeFile(workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);const brief={...input.project.brief,objective:input.sourceRequest,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]};process.stdout.write(JSON.stringify({type:'result',model:{provider:'test',id:'test'},text:JSON.stringify({baseRevision:input.project.headRevision,summary:'移除旧场景',affectedNodeIds:['old_scene'],missingInputs:[],operations:[{type:'setBrief',sourceRequest:input.sourceRequest,brief},{type:'removeNode',nodeId:'old_scene'}]})})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 3000 });
    expect((await service.ask({ requestId: 'remove_scene', project: current, request: '删除建模节点', workflowModeling: 'local' })).text).toContain('移除旧场景');
  });

  it.each(['local', 'disabled'] as const)("passes the explicit %s modeling choice to the planner without changing the source request", async workflowModeling => {
    const workerPath = path.join(directory, 'modeling-choice-worker.mjs');
    await writeFile(workerPath, `let source=''; for await (const chunk of process.stdin) source+=chunk; const input=JSON.parse(source);
      const local=input.prompt.includes('保留本地建模与连续运镜');
      const disabled=input.prompt.includes('用户已明确选择不使用建模');
      process.stdout.write(JSON.stringify({ type:'result', text:JSON.stringify({ kind:'clarification', message:JSON.stringify({local,disabled,request:input.sourceRequest}) }), model:{provider:'test',id:'test'}, toolCalls:0 })+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, timeoutMs: 3000 });
    const request = '查看3D建模与连续跟拍的规划偏好';
    const reply = await service.ask({ requestId: `modeling_${workflowModeling}`, project: project(), request, workflowModeling });
    const response = JSON.parse(JSON.parse(reply.text).message);
    expect(response).toEqual({ local: workflowModeling === 'local', disabled: workflowModeling === 'disabled', request });
  });

  it("round-trips a real host handler through private worker IPC with host-bound project context", async () => {
    const workerPath = path.join(directory, "host-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; JSON.parse(source); process.on('message', message => { if(message.type==='system_tool_result') { process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify(message.result)}),model:{provider:'test',id:'test'},toolCalls:1})+'\\n'); process.disconnect(); } }); process.send({type:'system_tool',id:'host_call',name:'studio_jobs_list',input:{}});`);
    const tools = createPiSystemToolRegistry({ studio_jobs_list: async (_input, ctx) => ({ projectId: ctx.project.id, apiKey: "private-api-key", count: 7 }) });
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, tools, timeoutMs: 3000 });
    const reply = await service.ask({ requestId: "host_query", project: project(), request: "查询真实任务" });
    expect(reply.text).toContain("project_pi"); expect(reply.text).toContain("completed"); expect(reply.text).not.toContain("private-api-key");
    expect(service.toolAudit("host_query")[0]).toMatchObject({ tool: "studio_jobs_list", status: "completed" });
  });
  it("waits for user approval then continues the same worker tool loop with real execution results", async () => {
    const approvals = createPiToolApprovals(); const handler = vi.fn().mockResolvedValue({ cancelled: "job1" });
    const tools = createPiSystemToolRegistry({ studio_job_cancel: handler }, { approve: (...args) => approvals.request(...args) });
    const workerPath = path.join(directory, "approved-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; JSON.parse(source); process.on('message', message => { if(message.type==='system_tool_result') { process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify(message.result)}),model:{provider:'test',id:'test'},toolCalls:1})+'\\n'); process.disconnect(); } }); process.send({type:'system_tool',id:'approved_call',name:'studio_job_cancel',input:{id:'job1'}});`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, tools, timeoutMs: 3000 });
    const pending = service.ask({ requestId: "approve_request", project: project(), request: "取消 job1" });
    await vi.waitFor(() => expect(approvals.list("project_pi")).toHaveLength(1));
    expect(handler).not.toHaveBeenCalled();
    const item = approvals.list("project_pi")[0];
    approvals.resolve({ id: item.id, projectId: "project_pi", baseRevision: "rev_pi", decision: "approve" });
    const reply = await pending;
    expect(handler).toHaveBeenCalledOnce(); expect(reply.text).toContain("cancelled");
    expect(service.toolAudit("approve_request")[0].status).toBe("completed");
  });
  it("returns real approved workspace content to the original worker over IPC", async () => {
    await writeFile(path.join(directory, "note.txt"), "Actual bounded workspace text");
    const approvals = createPiToolApprovals();
    const authorize = vi.fn(async (_capability, _target, _context, operation: () => Promise<unknown>) => operation());
    const tools = createPiSystemToolRegistry(createPiWorkspaceTools({ root: await realpath(directory), authorize }), { approve: (...args) => approvals.request(...args) });
    const workerPath = path.join(directory, "file-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; JSON.parse(source); process.on('message', message => { if(message.type==='system_tool_result') { process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify(message.result)}),model:{provider:'test',id:'test'},toolCalls:1})+'\\n'); process.disconnect(); } }); process.send({type:'system_tool',id:'read_call',name:'system_file_read',input:{path:'note.txt'}});`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, tools, timeoutMs: 3000 });
    const pending = service.ask({ requestId: "workspace_ipc", project: project(), request: "读取 note.txt" });
    await vi.waitFor(() => expect(approvals.list("project_pi")).toHaveLength(1));
    expect(authorize).not.toHaveBeenCalled();
    expect(service.toolAudit("workspace_ipc")[0].status).toBe("awaiting_approval");
    const item = approvals.list("project_pi")[0];
    approvals.resolve({ id: item.id, projectId: "project_pi", baseRevision: "rev_pi", decision: "approve" });
    expect((await pending).text).toContain("Actual bounded workspace text");
    expect(authorize).toHaveBeenCalledOnce();
    expect(service.toolAudit("workspace_ipc")[0]).toMatchObject({ status: "completed", durationMs: expect.any(Number) });
    expect(JSON.stringify(service.toolAudit("workspace_ipc"))).not.toContain("note.txt");
  });
  it("returns approval expiry to the same worker instead of executing or crashing", async () => {
    const handler = vi.fn();
    const tools = createPiSystemToolRegistry({ studio_job_cancel: handler }, { approve: async () => ({ decision: "expired" }) });
    const workerPath = path.join(directory, "expired-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; JSON.parse(source); process.on('message', message => { if(message.type==='system_tool_result') { process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:JSON.stringify(message.result)}),model:{provider:'test',id:'test'},toolCalls:1})+'\\n'); process.disconnect(); } }); process.send({type:'system_tool',id:'expired_call',name:'studio_job_cancel',input:{id:'job1'}});`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, tools, timeoutMs: 3000 });
    const reply = await service.ask({ requestId: "expired_request", project: project(), request: "取消 job1" });
    expect(reply.text).toContain("approval_expired"); expect(handler).not.toHaveBeenCalled();
    expect(service.toolAudit("expired_request")[0].status).toBe("approval_expired");
  });
  it("isolates persistent SDK session directories between projects and restores the same project directory", async () => {
    const workerPath = path.join(directory, "session-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; const input=JSON.parse(source); process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:input.sessionDirectory}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, persistSessions: true });
    const first = await service.ask({ requestId: "session_a", project: project(), request: "会话目录" });
    const other = { ...project(), id: "project_other" };
    const second = await service.ask({ requestId: "session_b", project: other, request: "会话目录" });
    const restored = await service.ask({ requestId: "session_a_again", project: project(), request: "会话目录" });
    const fresh = await service.ask({requestId:"session_new",conversationId:"chat_a",project:project(),request:"会话目录"});
    expect(fresh.text).not.toEqual(first.text);
    expect(fresh.text).toContain("chat_a");
    await expect(service.ask({requestId:"session_bad",conversationId:"../invalid",project:project(),request:"会话目录"})).rejects.toMatchObject({code:"PI_REPLY_INVALID"});
    expect(first.text).toEqual(restored.text); expect(first.text).not.toEqual(second.text);
    expect(first.text).not.toContain("project_pi"); expect(second.text).not.toContain("project_other");
  });
  it("returns only public status and model information", async () => { const status = await service.status(); expect(status.configured).toBe(true); expect(status.models[0].id).toBe("test"); });
  it("passes the selected thinking level into the Pi worker session", async () => {
    const workerPath = path.join(directory, "thinking-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; const input=JSON.parse(source); process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:input.thinkingLevel}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, timeoutMs: 3000 });
    const reply = await service.ask({ requestId: "thinking-level", project: project(), request: "查看节点", thinkingLevel: "low" });
    expect(reply.text).toContain('"message":"low"');
  });
  it("adds the configured Pi runtime model to the planner model context", async () => {
    const getModels = vi.fn().mockResolvedValue([]);
    service = createPiStudioAgentService({ directory, workerPath: path.join(directory, "worker.mjs"), sdkPath: "fake", nodeExecutable: process.execPath, getModels });
    await service.status();
    const result = await service.ask({ requestId: "runtime-model", project: project(), request: "查看节点" });
    expect(result.configured).toBe(true);
    expect(getModels).toHaveBeenCalledOnce();
  });
  it("accepts a clarification and preserves Unicode line separators", async () => { const input = project(); const before = JSON.stringify(input); const result = await service.ask({ requestId: "query", project: input, request: "查看节点" }); expect(result.text).toContain("\u2028"); expect(result.toolCalls).toBe(1); expect(JSON.stringify(input)).toBe(before); });
  it("stops only at the overall timeout when a model never produces a valid proposal", async () => { await expect(service.ask({ requestId: "invalid", project: project(), request: "无效方案" })).rejects.toMatchObject({ code: "PI_TIMEOUT" }); });
  it("keeps repairing until the host accepts a valid proposal", async () => {
    const workerPath = path.join(directory, "repair-worker.mjs");
    await writeFile(workerPath, `let source=''; for await(const chunk of process.stdin) source+=chunk; const input=JSON.parse(source); const send=x=>process.stdout.write(JSON.stringify(x)+'\\n');
const proposal={baseRevision:input.project.headRevision,summary:'修正后的方案',operations:[{type:'setBrief',sourceRequest:input.sourceRequest,brief:{prompt:input.project.brief.prompt,objective:'修正方案',constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]}}],affectedNodeIds:[],missingInputs:[]};
send({type:'result',text:input.prompt.includes('校验')?JSON.stringify(proposal):'{"operations":',model:{provider:'test',id:'test'},toolCalls:0});`);
    service = createPiStudioAgentService({ directory, workerPath, sdkPath: "fake", nodeExecutable: process.execPath, timeoutMs: 10_000 });
    const reply = await service.ask({ requestId: "repair-until-valid", project: project(), request: "修正方案" });
    expect(JSON.parse(reply.text).summary).toBe("修正后的方案");
  });
  it("does not return provider stderr or arbitrary error codes", async () => { await expect(service.ask({ requestId: "error", project: project(), request: "错误脱敏" })).rejects.toMatchObject({ code: "PI_RUNTIME_ERROR" }); });
  it("cancels before worker startup while catalog loading is pending", async () => {
    let release!: () => void;
    const getModels = () => new Promise<[]>(resolve => { release = () => resolve([]); });
    service = createPiStudioAgentService({ directory, workerPath: path.join(directory, "worker.mjs"), sdkPath: "fake", nodeExecutable: process.execPath, getModels });
    const pending = service.ask({ requestId: "pending", project: project(), request: "等待取消" });
    service.cancel("pending"); release();
    await expect(pending).rejects.toMatchObject({ code: "PI_CANCELLED" });
  });
  it("rejects duplicate IDs without replacing the original cancellation handler", async () => {
    let release!: () => void;
    service = createPiStudioAgentService({ directory, workerPath: path.join(directory, "worker.mjs"), sdkPath: "fake", nodeExecutable: process.execPath, getModels: () => new Promise<[]>(resolve => { release = () => resolve([]); }) });
    const pending = service.ask({ requestId: "same", project: project(), request: "等待取消" });
    await expect(service.ask({ requestId: "same", project: project(), request: "查看节点" })).rejects.toMatchObject({ code: "PI_BUSY" });
    service.cancel("same"); release(); await expect(pending).rejects.toMatchObject({ code: "PI_CANCELLED" });
  });
  it("lets a refreshed continuation replace an orphaned planner turn without replacing scoped execution", async () => {
    const refreshWorker = path.join(directory, "refresh-continuation-worker.mjs");
    await writeFile(refreshWorker, `let raw='';for await(const chunk of process.stdin)raw+=chunk;const input=JSON.parse(raw);if(input.requestId==='old_refresh'){setInterval(()=>{},1000)}else process.stdout.write(JSON.stringify({type:'result',text:JSON.stringify({kind:'clarification',message:'已恢复剪辑'}),model:{provider:'test',id:'test'},toolCalls:0})+'\\n');`);
    service = createPiStudioAgentService({ directory, workerPath: refreshWorker, sdkPath: 'fake', nodeExecutable: process.execPath, persistSessions: true, timeoutMs: 3000 });
    const first = service.ask({ requestId: 'old_refresh', project: project(), request: '剪辑一下' });
    const firstOutcome = first.then(() => undefined, error => error);
    await vi.waitFor(() => expect(service.isBusyForTask()).toBe(true));
    const resumed = await service.ask({ requestId: 'new_refresh', project: project(), request: '继续剪辑' });
    expect(resumed.text).toContain('已恢复剪辑');
    await expect(firstOutcome).resolves.toMatchObject({ code: 'PI_CANCELLED' });
    expect(service.isBusyForTask()).toBe(false);
  });
});

it('restricts visual review to read tools and refuses an execution IPC call', async () => {
  const current = project();
  current.graph.nodes.push({ id: 'scene', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [{ name: 'Subject', shape: 'cube' }] } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const handler = vi.fn(); const approve = vi.fn(async () => true);
  const tools = createPiSystemToolRegistry({ studio_job_cancel: handler }, { approve });
  const workerPath = path.join(directory, 'visual-only-worker.mjs');
  await writeFile(workerPath, `let source='';for await(const chunk of process.stdin)source+=chunk;const input=JSON.parse(source);if(!input.visualReview||input.systemTools.some(tool=>tool.policy!=='read'))throw Error('Unexpected visual tool scope');process.send({type:'system_tool',id:'unexpected_execution',name:'studio_job_cancel',input:{id:'job1'}});setInterval(()=>{},1000);`);
  service = createPiStudioAgentService({ directory, workerPath, sdkPath: 'fake', nodeExecutable: process.execPath, tools, timeoutMs: 3000 });
  await expect(service.ask({ requestId: 'visual_only', project: current, request: '截图复核', selectedNodeId: 'scene', visualReview: true, imageDataUrls: ['data:image/png;base64,AAAA'] })).rejects.toMatchObject({ code: 'PI_RUNTIME_ERROR' });
  expect(approve).not.toHaveBeenCalled(); expect(handler).not.toHaveBeenCalled();
});

it('does not load GPT credentials or subscription accounts for an explicit DSH turn',async()=>{
  const workerPath=path.join(directory,'dsh-only.mjs');
  await writeFile(workerPath,`let raw='';for await(const chunk of process.stdin)raw+=chunk;
    const input=JSON.parse(raw);
    process.stdout.write(JSON.stringify({type:'result',engine:input.engine,model:input.model,text:JSON.stringify({kind:'clarification',message:'ok'})})+'\\n');`);
  const getGptConnections=vi.fn().mockRejectedValue(Error('other provider unavailable'));
  const getSubscriptions=vi.fn().mockRejectedValue(Error('unrelated account unavailable'));
  service=createPiStudioAgentService({directory,workerPath,sdkPath:'fake',nodeExecutable:process.execPath,engineMode:'auto',getGptConnections,getSubscriptions,getDshApiKey:async()=>'fixture'});
  const result=await service.ask({requestId:'isolated',project:project(),request:'你好',engine:'dsh',model:{provider:'deepseek',id:'flash'}});
  expect(result.engine).toBe('dsh');
  expect(getGptConnections).not.toHaveBeenCalled();
  expect(getSubscriptions).not.toHaveBeenCalled();
});

it('keeps the newest catalog if an older worker returns late',async()=>{
  const workerPath=path.join(directory,'status-race.mjs');
  await writeFile(workerPath,`let raw='';for await(const chunk of process.stdin)raw+=chunk;
    const id=JSON.parse(raw).dshApiKey;
    process.stdout.write(JSON.stringify({type:'status',available:true,configured:true,models:[{provider:'test',id,name:id}]})+'\\n');`);
  let finish!:(id:string)=>void;
  const firstKey=new Promise<string>(resolve=>{finish=resolve;});
  const getDshApiKey=vi.fn().mockReturnValueOnce(firstKey).mockResolvedValue('new');
  service=createPiStudioAgentService({directory,workerPath,sdkPath:'fake',nodeExecutable:process.execPath,engineMode:'auto',getDshApiKey});
  const old=service.status();
  await vi.waitFor(()=>expect(getDshApiKey).toHaveBeenCalledOnce());
  try {expect((await service.status()).models[0].id).toBe('new');} finally {finish('old');}
  expect((await old).models[0].id).toBe('old');
  expect(service.runtimeModels().map(model=>model.id)).toEqual(['new']);
});

it('reports interrupted Codex streams using only host-owned text',async()=>{
  await expect(service.ask({requestId:'stream',project:project(),request:'上游断流',engine:'codex',model:{provider:'test',id:'test'}}))
    .rejects.toMatchObject({code:'CODEX_STREAM_INTERRUPTED',message:'模型回复中断，未收到完整结果。请先核对工具执行记录再重试。'});
});

it('keeps read-only catalog activity out of the task lock even if two lookups overlap',async()=>{
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  const getDshApiKey=vi.fn().mockReturnValueOnce(wait).mockReturnValueOnce(wait).mockResolvedValue(undefined);
  service=createPiStudioAgentService({directory,workerPath:path.join(directory,'worker.mjs'),sdkPath:'fixture',nodeExecutable:process.execPath,engineMode:'auto',persistSessions:true,getDshApiKey});
  const lookups=[service.status(),service.status()];
  try{
    await vi.waitFor(()=>expect(getDshApiKey).toHaveBeenCalledTimes(2));
    expect(service.isBusyForDeletion()).toBe(true);
    expect(service.isBusyForTask()).toBe(false);
    const request=service.ask({requestId:'status_user_request',project:project(),request:'查看节点'});
    expect(service.isBusyForTask()).toBe(true);
    await expect(request).resolves.toMatchObject({configured:true});
    expect(service.isBusyForTask()).toBe(false);
  }finally{release();await Promise.all(lookups);}
  expect(service.isBusyForDeletion()).toBe(false);
});

it('propagates the service status without raw provider errors',async()=>{
  await expect(service.ask({requestId:'maintenance',project:project(),request:'供应商维护',engine:'codex',model:{provider:'test',id:'test'}}))
    .rejects.toMatchObject({code:'CODEX_HTTP_503',message:'供应商暂时无法处理请求（503）。请稍后继续，已完成的工具未重放。'});
});

describe('Three.js render gate',()=>{
  const bad={ok:false,repairable:true,reason:'Mesh 几何体无效'} as const;
  const initial="const s=new THREE.Scene();s.add(new THREE.Mesh(mat,0));return {scene:s,camera:new THREE.PerspectiveCamera()};";
  async function scene(testThree:NonNullable<Parameters<typeof createPiStudioAgentService>[0]['testThree']>){
    const p=project();
    const plan={version:3,kind:'three-program',title:'Test',script:initial,durationSeconds:2,fps:30,output:{aspectRatio:'16:9',resolution:'720p'}};
    p.graph.nodes.push({id:'scene',title:'Test',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:plan},approval:'required',status:'draft',outputAssetIds:[]});
    const workerPath=path.join(directory,'repair.mjs');
    await writeFile(workerPath,`let raw='';for await(const chunk of process.stdin)raw+=chunk;
      const input=JSON.parse(raw);
      if(input.threeRepair && (input.systemTools.length||input.project.graph.nodes.length||!input.prompt.includes('Mesh 几何体无效')))process.exit(1);
      const text=input.threeRepair?JSON.stringify({edits:[{oldText:'mat,0',newText:'new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()'}]}):JSON.stringify({
        baseRevision:input.project.headRevision,summary:'待运行预览',affectedNodeIds:['scene'],missingInputs:[],
        operations:[{type:'setBrief',sourceRequest:input.sourceRequest,brief:{...input.project.brief,objective:input.sourceRequest,constraints:[],acceptanceCriteria:[],characterCards:[],sceneCards:[]}},
          {type:'setNodeParams',nodeId:'scene',params:input.project.graph.nodes[0].params}]});
      console.log(JSON.stringify({type:'result',text,model:input.model,engine:input.engine,toolCalls:0}));`);
    service=createPiStudioAgentService({directory,workerPath,sdkPath:'fake',nodeExecutable:process.execPath,tools:createPiSystemToolRegistry({}),testThree,timeoutMs:4000});
    return {project:p,request:'生成场景',engine:'codex' as const,model:{provider:'test',id:'chosen'},requestId:'three',selectedNodeId:'scene'};
  }
  it('repairs only the script with no tools and rechecks the same draft before release',async()=>{
    const smoke=vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce({ok:true});
    const input=await scene(smoke);
    const result=JSON.parse((await service.ask({...input,autoRepairThree:true})).text);
    expect(result.summary).toContain('三帧试渲');
    expect(result.operations[1].params.modelingPlan.script).toContain('BoxGeometry');
    expect(smoke).toHaveBeenCalledTimes(2);
    expect(input.project.graph.nodes[0].params.modelingPlan).toMatchObject({script:initial});
  });
  it('does not apply a failing correction or run another planner loop',async()=>{
    const smoke=vi.fn().mockResolvedValue(bad);
    const input=await scene(smoke);
    await expect(service.ask({...input,autoRepairThree:true})).rejects.toMatchObject({code:'THREE_CHECK_FAILED'});
    expect(smoke).toHaveBeenCalledTimes(2);
  });
  it('does not call the model on infrastructure errors or an already working scene',async()=>{
    const smoke=vi.fn().mockResolvedValueOnce({...bad,repairable:false}).mockResolvedValueOnce({ok:true});
    const input={...await scene(smoke),repairThree:true as const};
    await expect(service.ask(input)).rejects.toMatchObject({code:'THREE_CHECK_FAILED'});
    expect((await service.ask(input)).text).toBe(initial);
    expect(smoke).toHaveBeenCalledTimes(2);
  });
  it('does not retry without explicit repair authorization',async()=>{
    const smoke=vi.fn().mockResolvedValue(bad);
    const input=await scene(smoke);
    await expect(service.ask(input)).rejects.toMatchObject({code:'THREE_CHECK_FAILED'});
    expect(smoke).toHaveBeenCalledOnce();
  });
  it('can repair the loaded failed source after a preview error',async()=>{
    const smoke=vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce({ok:true});
    const input=await scene(smoke);
    expect((await service.ask({...input,repairThree:true})).text).toContain('BoxGeometry');
    expect(smoke).toHaveBeenCalledTimes(2);
  });
});

it("sends only the selected full script and direction to an isolated storyboard turn",async()=>{
  const workerPath=path.join(directory,"storyboard.mjs");
  await writeFile(workerPath,`let raw="";for await (const c of process.stdin)raw+=c;
    const i=JSON.parse(raw);
    const text=JSON.stringify({system:i.systemPrompt,prompt:JSON.parse(i.prompt),tools:i.systemTools,session:i.sessionDirectory,nodes:i.project.graph.nodes});
    process.stdout.write(JSON.stringify({type:"result",text,model:i.model,engine:i.engine,toolCalls:0})+"\\n");`);
  service=createPiStudioAgentService({directory,workerPath,sdkPath:"fake",nodeExecutable:process.execPath,persistSessions:true});
  const p=project(), source="天亮\n"+"雨".repeat(21000)+"天黑";
  for(const id of ["old","current"])p.graph.nodes.push({id,title:id,capabilityId:"script.write",capabilityVersion:"1",inputs:{},
    params:{prompt:id==="current"?source:"不应出现在请求中"},status:"draft",approval:"required",outputAssetIds:[],position:{x:0,y:0}});
  const reply=await service.ask({project:p,requestId:"story",engine:"codex",model:{provider:"test",id:"test"},request:"规划",
    selectedNodeId:"current",storyboardAnalysis:{direction:"按叙事重构"},conversation:[{role:"user",text:"过期消息"}]});
  expect(JSON.parse(reply.text)).toEqual({system:expect.stringContaining("叙事转折"),prompt:{创作要求:"按叙事重构",剧本原文:source},tools:[],nodes:[]});
});

it("rejects detached document labels before reaching the model",async()=>{
  await expect(service.ask({project:project(),requestId:"missing_script",engine:"codex",
    model:{provider:"test",id:"test"},request:"《pacific-rim-gundam.md》 按照剧本内容拆分分镜镜头，生成工作流",
    storyboardAnalysis:{direction:"拆分镜头"}})).rejects.toMatchObject({code:"SCRIPT_NOT_ATTACHED"});
});

it('shares a concurrent Studio catalog read and refreshes again after settlement',async()=>{
  const {createStudioAgentService}=await import('../agent/agentService');
  const getGptConnections=vi.fn().mockResolvedValue([]);
  const studio=createStudioAgentService({directory,workerPath:path.join(directory,'worker.mjs'),sdkPath:'fake',nodeExecutable:process.execPath,getGptConnections});
  try{
    const statuses=await Promise.all(Array.from({length:5},()=>studio.status()));
    expect(statuses.every(s=>s.available && s.models.length===1)).toBe(true);
    expect(getGptConnections).toHaveBeenCalledTimes(1);
    await studio.status();
    expect(getGptConnections).toHaveBeenCalledTimes(2);
  }finally{studio.dispose();}
});
