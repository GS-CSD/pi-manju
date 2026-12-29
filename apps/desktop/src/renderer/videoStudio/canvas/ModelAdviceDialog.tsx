import type {ProviderProbe} from '../../../providerProbe';
import {useEffect,useRef,useState} from 'react';
import type {VideoProject,StudioNode,ProjectOperation,DiscoveredModel} from '@jarvis/runtime/videoStudio/browser';
import type {ProviderConnectionSummary} from '../../../videoStudioService';
import {NodeGenerationControls} from '../NodeGenerationControls';
import {independentMedia} from './mediaPresets';
import {quotedCost,relevantModels} from './modelAdvice';
import './agentSelection.css';

function Quote({node}:{node:StudioNode}){
  const [rate,setRate]=useState(''),[currency,setCurrency]=useState('CNY');
  const [unit,setUnit]=useState('次');
  const [qty,setQty]=useState('1'),[confirmed,setConfirmed]=useState(false);
  const total=confirmed?quotedCost(rate,qty):undefined;
  return <section>
    <strong>单价试算 · {node.providerBinding?.modelId}</strong>
    <small>未获取可核实的自动报价。仅适用于固定单价，按当前型号、规格和账号合同核对后填写。未含阶梯、折扣、税费和重试。</small>
    <div>
      <select aria-label="计价币种" value={currency} onChange={e=>{setCurrency(e.target.value);setConfirmed(false);}}><option>CNY</option><option>USD</option></select>
      <select aria-label="计价单位" value={unit} onChange={e=>{setUnit(e.target.value);setConfirmed(false);setQty(e.target.value==='秒'?String(node.params.duration??''):'1');}}>
        <option>次</option><option>{node.capabilityId==='video.generate'?'秒':'张'}</option>
      </select>
    </div>
    <div><input aria-label="核实单价" placeholder="每单位单价" inputMode="decimal" value={rate} onChange={e=>{setRate(e.target.value);setConfirmed(false);}}/>
      <input aria-label="计费数量" placeholder="数量" inputMode="numeric" value={qty} onChange={e=>setQty(e.target.value)}/></div>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>已核对当前连接和规格的固定单价</label>
    <strong role="status">{total?qty+unit+' · 预计 '+currency+' '+total:'暂无估算，请核实单价与数量'}</strong>
  </section>;
}

import {historyKey,ProjectHistoryBar,type ProjectHistory} from './ProjectHistoryBar';

export function ModelAdviceDialog({history,project,node,providers,models,locked,apply,discover,probe,close}:{
  history?:ProjectHistory;project:VideoProject;node:StudioNode;providers:ProviderConnectionSummary[];models:DiscoveredModel[];
  locked:boolean;apply(ops:ProjectOperation[],label:string):boolean;probe?:(id:string)=>Promise<ProviderProbe>;discover?:(id:string)=>Promise<number>;close():void;
}){
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=modal.current!;el.showModal();return ()=>el.close();},[]);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const choices=relevantModels(project,node,models,new Set(providers.map(p=>p.id)));
  const [id,setId]=useState(node.providerBinding?.connectionId??'');
  const provider=providers.find(p=>p.id===id);
  const eligible=!busy&&!locked&&independentMedia(node)&&node.status==='draft'&&node.approval==='required'&&!node.jobId;
  const current=choices.find(c=>c.binding.connectionId===node.providerBinding?.connectionId&&c.binding.operationId===node.providerBinding.operationId&&c.binding.modelId===node.providerBinding.modelId);
  async function checkConnection(){
    if(!probe||!provider||busy||locked)return;
    setBusy(true);
    setMessage('正在测试连接…');
    try{
      const result=await probe(provider.id);
      const messages:Record<ProviderProbe['state'],string>={
        ok:'目录可读，共 '+result.count+' 个模型。未更新本地目录。',
        empty:'目录可访问，但未返回模型。',
        unsupported:'此连接不支持远端目录测试，未发出请求。',
        credentials:'请核对凭据和目录访问权限。',
        limited:'连接受限流，请稍后再试。',
        timeout:'读取目录超时，请检查网络。',
        failed:'测试失败，请核对接口地址和目录格式。'
      };
      setMessage(messages[result.state]+'（'+result.elapsedMs+' ms）');
    }catch{setMessage('无法完成连接测试。');}
    finally{setBusy(false);}
  }
  async function refresh(){
    if(!discover||!provider||busy)return;
    setBusy(true);setMessage('');
    try{
      const count=await discover(provider.id);
      setMessage('读取到 '+count+' 个模型。目录可能来自缓存，不代表生成接口可用。');
    }catch{setMessage('目录读取失败。请在连接设置中核对权限和配置。');}
    finally{setBusy(false);}
  }
  const dirty=busy;
  const actions=history&&!locked?{...history,travel:(redo:boolean)=>{setMessage('');history.travel(redo);}}:undefined;
  return <dialog className="agent-selection model-advice" aria-label="模型助手" ref={modal} onCancel={close} onKeyDown={e=>historyKey(e,dirty?undefined:actions)}>
    <header><strong>模型助手 · {node.title}</strong><button type="button" onClick={close}>关闭模型助手</button></header>
    <ProjectHistoryBar history={actions} dirty={dirty}/>
    <section>
      <strong>模型目录检查</strong>
      <small>测试连接只读取远端目录，不验证生成权限。检查目录会更新本地列表。两者均可能访问供应商，不发起生成。</small>
      <div><select aria-label="检查连接" value={provider?id:''} disabled={busy} onChange={e=>{setId(e.target.value);setMessage('');}}>
        <option value="">选择连接</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </select></div>
      <div><button type="button" disabled={locked||busy||!probe||!provider||provider.discoveryMode==='manual'||provider.manifestId==='liblibai'}
        onClick={()=>void checkConnection()}>测试连接</button>
      <button type="button" disabled={locked||busy||!discover||!provider||provider.manifestId==='liblibai'} onClick={()=>void refresh()}>检查目录</button></div>
      {provider&&(provider.discoveryMode==='manual'||provider.manifestId==='liblibai')&&<small>此连接使用手动目录，无法测试远端目录。</small>}
      {message&&<small role="status">{message}</small>}
    </section>
    <section>
      <strong>匹配模型</strong><small>只列出已确认、支持此节点的可见模型。本项目同类节点有成功输出的优先。仅待审批草稿可绑定。</small>
      {!choices.length&&<small>暂无已确认的兼容模型。</small>}
      {choices.slice(0,12).map(c=><div key={c.key}>
        <span>{c.name} · {providers.find(p=>p.id===c.binding.connectionId)?.name}<br/><small>{c.count?'同类成功节点 '+c.count+' 个':'能力匹配，暂无成功样本'}</small></span>
        <button type="button" disabled={!eligible||current===c} onClick={()=>apply([{type:'bindProvider',nodeId:node.id,binding:c.binding}],'选择匹配模型')}>{current===c?'已绑定':'绑定草稿'}</button>
      </div>)}
    </section>
    {current&&<section>
      <NodeGenerationControls node={node} project={project} providers={providers} disabled={!eligible}
        onChange={params=>{if(eligible)apply([{type:'setNodeParams',nodeId:node.id,params}],'修改模型参数');}}/>
      <Quote key={current.key+JSON.stringify(node.params)} node={node}/>
    </section>}
  </dialog>;
}
