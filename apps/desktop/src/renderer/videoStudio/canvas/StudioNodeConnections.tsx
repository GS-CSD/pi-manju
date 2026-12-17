import { ArrowDownLeft, ArrowUpRight, Unlink } from 'lucide-react';
import type { CapabilityPort, StudioEdge, StudioNode, VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createVideoStudioCapabilityRegistry, readShotContinuity, continuityReferenceAsset } from '@jarvis/runtime/videoStudio/browser';
import { studioPortLabel, studioStatusLabel } from './studioNodeUi';
import { visibleStudioInputs, studioAcceptedInputKinds, studioAssetKindLabel, studioPortTypeLabel, visibleStudioOutputPorts } from './studioPortPresentation';
import './studioNodeConnections.css';

const registry = createVideoStudioCapabilityRegistry();
const acceptedInputKinds = studioAcceptedInputKinds(registry);
const hasCurrentResult = (node: StudioNode) => node.status === 'succeeded' || node.status === 'cached';

export function StudioNodeConnections({ project, node, disabled, onSelect, onDisconnect, onContinue, onShowResults }: {
  project: VideoProject; node: StudioNode; disabled: boolean; onSelect(id: string): void; onDisconnect(edgeId: string): void;
  onContinue?(portId: string, point: { x: number; y: number }): void; onShowResults?(): void;
}) {
  const capability = registry.get(node.capabilityId, node.capabilityVersion);
  const incoming = project.graph.edges.filter(edge => edge.targetNodeId === node.id);
  const outgoing = project.graph.edges.filter(edge => edge.sourceNodeId === node.id);
  const outputPorts = visibleStudioOutputPorts(capability, node.capabilityId, outgoing.some(edge => edge.sourcePortId === 'timeline'));
  const continuity = readShotContinuity(node);
  const reference = continuityReferenceAsset(project, node);
  const previous = continuity?.prevShotId ? project.graph.nodes.find(item => readShotContinuity(item)?.shotId === continuity.prevShotId) : undefined;
  const next = continuity?.nextShotId ? project.graph.nodes.find(item => readShotContinuity(item)?.shotId === continuity.nextShotId) : undefined;

  function assetRecord(id: string) {
    const asset = project.assetIndex[id];
    return <li key={id}>{asset ? <>{asset.name} · {studioAssetKindLabel(asset.kind)} · 素材记录</> : <>素材记录缺失：{id}</>}</li>;
  }
  function connection(edge: StudioEdge, direction: 'input' | 'output') {
    const other = project.graph.nodes.find(item => item.id === (direction === 'input' ? edge.sourceNodeId : edge.targetNodeId));
    const sourcePort=direction==='input' && other ? registry.get(other.capabilityId,other.capabilityVersion)?.outputPorts.find(port=>port.id===edge.sourcePortId) : undefined;
    const sourceRecords=direction==='input' && other ? other.outputAssetIds.flatMap(id=>{
      const asset=project.assetIndex[id];
      return asset && (!sourcePort || sourcePort.assetKinds.includes(asset.kind)) ? [asset] : [];
    }) : [];
    const missingSourceRecords=direction==='input' && other ? other.outputAssetIds.filter(id=>!project.assetIndex[id]) : [];
    const from = studioPortLabel(edge.sourcePortId), to = studioPortLabel(edge.targetPortId);
    return <div className="studio-io-link" key={edge.id}>
      <button type="button" className="studio-io-open" disabled={!other} onClick={() => other && onSelect(other.id)} aria-label={`打开节点：${other?.title ?? '节点不存在'}`}>
        <strong>{direction === 'input' ? '来源' : '去向'}：{other?.title ?? '节点不存在'}</strong>
        <small>{from === to ? from : `${from} → ${to}`} · {other ? studioStatusLabel(other.status) : '节点不存在'}</small>
        {other && sourceRecords.length>0 && <small>{hasCurrentResult(other)?'上游产物记录':'上游上次记录'}：{sourceRecords.slice(0,3).map(asset=>asset.name).join('、')}{sourceRecords.length>3?` 等 ${sourceRecords.length} 项`:''}</small>}
        {missingSourceRecords.length>0 && <small>上游素材记录缺失：{missingSourceRecords.slice(0,3).join('、')}{missingSourceRecords.length>3?` 等 ${missingSourceRecords.length} 项`:''}</small>}
        {direction === 'input' && other && other.outputAssetIds.length > 0 && !hasCurrentResult(other) ? <small>上游保留上次输出记录</small> : null}
      </button>
      <button type="button" className="studio-io-unlink" aria-label={`断开连线 ${edge.id}`} title="断开连线" disabled={disabled} onClick={() => onDisconnect(edge.id)}><Unlink size={14}/></button>
    </div>;
  }
  function portGroup(portId: string, port: CapabilityPort | undefined, direction: 'input' | 'output') {
    const edges = (direction === 'input' ? incoming : outgoing).filter(edge => (direction === 'input' ? edge.targetPortId : edge.sourcePortId) === portId);
    const bindings = direction === 'input' ? node.inputs[portId] ?? [] : [];
    const records = direction === 'output' && port ? node.outputAssetIds.filter(id => {
      const asset = project.assetIndex[id];
      return asset && port.assetKinds.includes(asset.kind);
    }) : [];
    const label = direction==='input' && node.capabilityId==='storyboard.plan' && portId==='brief' ? '文本' : studioPortLabel(portId);
    return <section className="studio-io-port" key={portId} aria-label={`${direction === 'input' ? '输入' : '输出'}端口：${label}`}>
      <header><strong>{label}</strong><span>{port ? studioPortTypeLabel(port) : '旧端口 · 类型未声明'}</span>{direction === 'input' && port ? <span>{port.required ? '必需' : '可选'}</span> : null}{port?.multiple && <span>可多项</span>}</header>
      <p>{edges.length} 条连线{direction === 'input' ? ` · ${bindings.length} 项直接绑定` : ''}</p>
      {direction === 'input' && !edges.length && !bindings.length ? <p>未连线 / 无直接绑定</p> : null}
      {bindings.length ? <ul className="studio-io-records">{bindings.map((binding, index) => binding.kind === 'literal'
        ? <li key={index}>手填内容</li>
        : <li key={index}>{project.assetIndex[binding.assetId] ? <>直接素材：{project.assetIndex[binding.assetId].name} · {studioAssetKindLabel(project.assetIndex[binding.assetId].kind)}</> : <>素材记录缺失：{binding.assetId}</>}</li>)}</ul> : null}
      {direction === 'output' && port ? records.length ? <ul className="studio-io-records">{records.map(assetRecord)}</ul> : <p>暂无匹配类型的输出记录</p> : null}
      {edges.map(edge => connection(edge, direction))}
      {direction === 'output' && port && onContinue && port.assetKinds.some(kind => acceptedInputKinds.has(kind)) ? <button className="studio-io-action" type="button" disabled={disabled} onClick={event => onContinue(portId, { x: event.clientX, y: event.clientY })}>接续输出：{studioPortLabel(portId)}</button> : null}
    </section>;
  }
  const unclassified = node.outputAssetIds.filter(id => {
    const asset = project.assetIndex[id];
    return !asset || !outputPorts.some(port => port.assetKinds.includes(asset.kind));
  });
  return <section className="studio-node-connections studio-io" aria-label="节点连线">
    <header className="studio-io-heading"><strong>输入与输出</strong><p className="studio-io-hint">已连接不代表素材已生成。</p><details className="studio-io-explanation"><summary>输入说明</summary><p>连线传递上游输出，执行前会检查输入。已连接不代表素材已经生成。首帧、手填参数仍由内容页与原执行链路处理。</p></details></header>
    <section className="studio-io-direction" aria-label="上游输入">
      <header><ArrowDownLeft size={15}/><strong>上游输入</strong><span>{incoming.length} 条连线</span></header>
      {!incoming.length ? <p className="studio-io-empty">暂无上游连接，可从左侧端口接入内容或素材。</p> : null}
      {[...new Set([...visibleStudioInputs(capability, []).map(port => port.id), ...incoming.map(edge => edge.targetPortId), ...Object.keys(node.inputs)])].map(id => portGroup(id, capability?.inputPorts.find(port => port.id === id), 'input'))}
    </section>
    <section className="studio-io-direction" aria-label="下游节点">
      <header><ArrowUpRight size={15}/><strong>下游节点</strong><span>{outgoing.length} 条连线</span></header>
      {!outgoing.length ? <p className="studio-io-empty">暂无下游连接，可从节点的“接续”选择下一步。</p> : null}
      {node.outputAssetIds.length > 0 && !hasCurrentResult(node) ? <p>当前状态：{studioStatusLabel(node.status)} · 以下为上次输出记录</p> : null}
      {[...new Set([...outputPorts.map(port => port.id), ...outgoing.map(edge => edge.sourcePortId)])].map(id => portGroup(id, outputPorts.find(port => port.id === id), 'output'))}
      {unclassified.length ? <section className="studio-io-port" aria-label="未归类输出记录"><strong>未归类输出记录</strong><ul className="studio-io-records">{unclassified.map(assetRecord)}</ul></section> : null}
      {onShowResults ? <button className="studio-io-action" type="button" disabled={!node.outputAssetIds.length} onClick={() => onShowResults()}>查看产物</button> : null}
    </section>
    {continuity ? <section className="studio-io-continuity" aria-label="镜头连续性摘要"><header><strong>镜头连续性</strong><span>镜头 {continuity.sequence} · {continuity.relation}</span></header><div><span>上一镜：{previous?.title ?? continuity.prevShotId ?? '无'}</span><span>下一镜：{next?.title ?? continuity.nextShotId ?? '无'}</span><span>参考视频：{reference?.name ?? (continuity.referenceVideoAssetId ?? '待生成')}</span><span>尾帧：{continuity.previousShotOutFrame ? '已登记' : '未登记'} · 首帧：{continuity.currentShotFirstFrame ? '已登记' : '未登记'}</span></div></section> : null}
  </section>;
}
