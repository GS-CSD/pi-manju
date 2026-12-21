// Audit text is composed from fixed labels and structural counts only. Never stringify
// arbitrary values or echo user-supplied field names (including invalid inputs).
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const fields: Record<string,string> = {
  modelId:'生成模型',prompt:'创作提示词',imageAssetIdsJson:'参考图',ratio:'画幅',resolution:'分辨率',duration:'时长',kind:'类型',
  nodeId:'节点',id:'目标',jobId:'任务',connectionId:'模型连接',methodId:'导演方法',path:'工作区路径',query:'搜索词',
  proposalJson:'画布方案',planJson:'场景或工作流计划',configJson:'任务配置',analysisJson:'分析结果',shotJson:'镜头设计',nodeIdsJson:'目标节点列表',startLine:'起始行'
};
export function inputSummary(args: Record<string,string>): string {
  const parts=Object.keys(args).map(key=>{
    const label=fields[key]??'参数';
    if(key==='startLine' && /^\d{1,6}$/.test(args[key]))return label+' '+args[key];
    if(key.endsWith('Json')){
      try{
        const value=JSON.parse(args[key]), data=record(value);
        if(key==='nodeIdsJson' && Array.isArray(value))return `目标节点 ${value.length} 个`;
        if(Array.isArray(data.operations))return `画布方案 · ${data.operations.length} 项变更`;
        if(data.version===3&&data.kind==='three-program'&&typeof data.script==='string')return `Three.js 场景代码 · ${data.script.length} 个字符 · 待运行`;
        if(data.version===2&&data.kind==='blender-program'&&typeof data.script==='string')return `完整 Blender 场景程序 · ${data.script.length} 个字符 · 待审阅，未执行`;
        if(Array.isArray(data.scenes))return `代码动画 · ${data.scenes.length} 个镜头 · 尚未渲染`;
        if(Array.isArray(data.objects))return `场景计划 · ${data.objects.length} 个对象`;
      }catch{/* Validation belongs to the tool. */}
      return label+'（已提供）';
    }
    return label+' × 1';
  });
  return parts.join('，')||'无参数';
}

const lists:Record<string,string>={studio_models_list:'模型',studio_models_discover:'模型',studio_assets_list:'素材',studio_project_library:'项目',studio_providers_list:'连接'};
const states:Record<string,string>={running:'执行中',queued:'已排队',succeeded:'已完成',failed:'失败',cancelled:'已取消',paused:'暂停',retrying:'重试中',not_found_in_current_project:'当前项目未找到目标'};
export function outputSummary(tool:string,value:unknown):string {
  if(value==null)return '无返回数据';
  if(Array.isArray(value))return `返回 ${value.length} 项${lists[tool]??'记录'}`;
  const data=record(value),proposal=record(data.proposal);
  if(tool==='studio_editing_match' && Array.isArray(data.clips))return '已取帧 · '+data.clips.length+' 个片段 · 切点候选待复核';
  if(Array.isArray(proposal.operations))return `生成待审阅方案 · ${proposal.operations.length} 项变更`;
  if(typeof data.status==='string' && Object.hasOwn(states,data.status))return states[data.status];
  if(tool==='studio_node_get' && data.node)return '已读取节点'+(Array.isArray(data.edges)?` · ${data.edges.length} 条连线`:'')+(data.inputStatus==='upstream_not_ready'?' · 上游输入未就绪':'');
  if(tool==='studio_project_get'){
    const graph=record(record(data.project).graph);
    if(Array.isArray(graph.nodes)&&Array.isArray(graph.edges))return `${graph.nodes.length} 个节点 · ${graph.edges.length} 条连线`;
  }
  if(tool==='system_file_read' && Number.isSafeInteger(data.bytes))return `已读取 ${data.bytes} 字节${data.truncated===true?' · 内容已截断':''}`;
  const parts:string[]=[];
  for(const [key,label] of Object.entries({entries:'条目',matches:'匹配',executeNodeIds:'待执行节点',blockers:'阻塞项',jobs:'任务',methods:'方法',nodes:'节点',clips:'片段',tracks:'轨道',sourceImages:'参考图',lines:'行'})){
    if(Array.isArray(data[key]))parts.push(`${label} ${data[key].length} 项`);
  }
  if(parts.length)return parts.join(' · ')+(data.truncated===true?' · 结果已截断':'');
  if(typeof data.available==='boolean')return data.available?'当前可用':'当前不可用';
  if(typeof data.connected==='boolean')return data.connected?'已连接':'未连接';
  if(typeof value==='string')return `返回文本 · ${value.length} 个字符`;
  if(typeof value==='object')return `返回结构化结果 · ${Object.keys(data).length} 个字段`;
  return '已返回结果';
}
