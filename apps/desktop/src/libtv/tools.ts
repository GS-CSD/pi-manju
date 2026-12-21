import {orderedInput} from './orderedInput';
import {randomUUID} from 'node:crypto';
import {applyProjectPatch,createVideoStudioCapabilityRegistry,libtvParams,seedanceReferenceLimit,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioExecutionService} from '../videoStudioExecutionService';
import type {PiToolContext,PiToolHandler} from '../agent/tools/systemTools';
import {PiToolError} from '../agent/tools/errors';
import type {LibTVClient} from './client';

export function libtvTools(client:LibTVClient,execution:VideoStudioExecutionService,current:(ctx:PiToolContext)=>Promise<void>):Record<string,PiToolHandler>{
  const used=new Set<string>();
  return {
    studio_libtv_models: async(input)=>{
      const {rows,status}=await client.snapshot();
      if(!status.connectionId)return {loggedIn:false,message:'请在模型与中转配置的 LibTV CLI 页面登录。'};
      const connectionId=status.connectionId;
      const binding=(modelId:string,kind:string)=>({connectionId,modelId,operationId:'libtv.'+kind});
      if(input.modelId){
        const spec=await client.spec(connectionId,input.modelId);
        const route=binding(input.modelId,spec.kind);
        return {...spec,...route,binding:route,...(seedanceReferenceLimit(input.modelId)&&{
          pictureOrder:'imageAssetIdsJson 按数组顺序对应 {{图1}}、{{图2}}，逐张写明用途与描述；禁止手写远端 Node。',
          maxReferenceImages:Math.min(seedanceReferenceLimit(input.modelId)!,spec.modes.image2video?.[1]??spec.modes.mixed2video?.[1]??0)
        })};
      }
      return {connectionId:status.connectionId,models:rows.filter(m=>!input.kind||m.kind===input.kind)
        .map(m=>({...binding(m.remoteId,m.kind),name:m.name,kind:m.kind}))};
    },
    studio_libtv_generate:async(input,context)=>{
      const {project,requestId,signal}=context;
      const ticket=JSON.stringify([project.id,requestId]);
      if(used.has(ticket))throw new PiToolError('libtv_duplicate');
      const {connectionId,modelId,prompt,ratio,resolution,duration}=input;
      const spec=await client.spec(connectionId,modelId);
      const video=spec.kind==='video';
      const refs=orderedInput(input,project);
      if((!video&&duration)||Array.from(prompt).length>spec.maxLength)throw new PiToolError('tool_input_invalid');
      const id='libtv_'+randomUUID();
      const node:StudioNode={id,title:'LibTV · '+spec.name,capabilityId:video?'video.generate':'image.generate',capabilityVersion:'1',
        providerBinding:{connectionId,modelId,operationId:'libtv.'+spec.kind},approval:'required',status:'draft',outputAssetIds:[],
        position:{x:Math.max(-480,...project.graph.nodes.map(n=>n.position.x))+480,y:80},
        inputs:refs.length?{[video?'image':'reference']:refs.map(assetId=>({kind:'asset' as const,assetId}))}:{},
        params:{prompt,...(ratio&&{ratio}),...(video&&{duration:Number(duration||5)}),
          ...(resolution&&{[video?'resolution':'size']:resolution}),...(video&&refs.length>1&&{image_mode:'reference_image'})}};
      libtvParams(spec,node.params,refs.length);
      const next=applyProjectPatch(project,{baseRevision:project.headRevision,operations:[{type:'addNode',node}],summary:'LibTV CLI 创作'},
        createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:'r_'+randomUUID(),now:new Date().toISOString()}).project;
      await client.check(connectionId);
      await current(context);
      signal.throwIfAborted();
      if(used.has(ticket))throw new PiToolError('libtv_duplicate');
      used.add(ticket);
      if(used.size>512)used.delete(used.values().next().value!);
      const run=await execution.startWorkflow({project:next,approvedNodeIds:[id],targetNodeId:id});
      return {id:run.id,projectId:project.id,nodeId:id,status:run.status,model:spec.name,message:'仅已在 Studio 排队，尚未确认 LibTV 已接收。不要宣称视频已提交或生成成功，查询原工作流确认状态，请勿重复调用。'};
    }
  };
}
