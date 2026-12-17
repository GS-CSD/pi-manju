import { useEffect, useRef, useState } from 'react';
import { sceneReviewContextKey, type DiscoveredModel, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { BlenderGatewayStatus } from '../../../canvas/scene/blenderGatewayTypes';
import type { SceneReviewEvidenceSummary } from '../../../canvas/scene/sceneReviewTypes';
import './blenderGatewayEvidence.css';

function latestOriginal(records: SceneReviewEvidenceSummary[]) {
  return records.filter(record => record.source === 'blender_gateway' && !record.parentEvidenceId && record.status === 'completed')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
}
function sameObservation(record: SceneReviewEvidenceSummary | undefined, original: SceneReviewEvidenceSummary) {
  return record?.source === 'blender_gateway' && Boolean(record.observation && original.observation)
    && record.observation?.imageSha256 === original.observation?.imageSha256
    && record.observation?.stateHash === original.observation?.stateHash
    && record.observation?.sampleFingerprint === original.observation?.sampleFingerprint;
}

/** Explicit, read-only external observations. No reply constitutes scene acceptance. */
export function BlenderGatewayEvidencePanel({ project, nodeId, bridge, models, disabled = false, onEvidenceChanged }: {
  project: VideoProject; nodeId: string; bridge?: VideoStudioBridge; models: DiscoveredModel[]; disabled?: boolean; onEvidenceChanged?: () => void;
}) {
  let projectScope: string;
  try { projectScope = sceneReviewContextKey(project, nodeId); } catch { projectScope = ''; }
  const [cameraSample, setCameraSample] = useState(false);
  const [camera, setCamera] = useState('');
  const [frame, setFrame] = useState('0');
  const expectedFrame = Number(frame);
  const validTarget = !cameraSample || (Boolean(camera.trim()) && frame.trim() !== ''
    && Number.isInteger(expectedFrame) && expectedFrame >= -1e6 && expectedFrame <= 1e6);
  const target = cameraSample && validTarget ? { camera: camera.trim(), expectedFrame } : undefined;
  // Include raw drafts so even invalid edits invalidate pending work.
  const scope = projectScope ? JSON.stringify([projectScope, cameraSample, camera, frame]) : '';
  const [status, setStatus] = useState<{ scope: string; value: BlenderGatewayStatus }>();
  const [records, setRecords] = useState<{ scope: string; values: SceneReviewEvidenceSummary[] }>();
  const [captured, setCaptured] = useState<{ scope: string; evidenceId: string }>();
  const [localConsent, setLocalConsent] = useState(false);
  const [imageConsent, setImageConsent] = useState(false);
  const [modelKey, setModelKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<{ scope: string; text: string; evidenceId: string; original: SceneReviewEvidenceSummary }>();
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<string>();
  const listGeneration = useRef(0);
  const live = useRef({ scope, bridge, onEvidenceChanged });
  live.current = { scope, bridge, onEvidenceChanged };
  useEffect(() => { setStatus(undefined); }, [projectScope, bridge]);
  useEffect(() => {
    setRecords(undefined); setSummary(undefined); setError(''); setCaptured(undefined);
    setLocalConsent(false); setImageConsent(false); setModelKey(''); setBusy(false);
    return () => {
      const requestId = pending.current; pending.current = undefined;
      if (requestId) void bridge?.cancelPiStudioAgent?.(requestId).catch(() => {});
    };
  }, [scope, bridge]);
  useEffect(() => {
    let gone = false;
    const generation = ++listGeneration.current;
    if (scope && bridge?.listSceneReviewEvidence) {
      void bridge.listSceneReviewEvidence({ project, nodeId }).then(values => {
        if (!gone && generation === listGeneration.current) setRecords({ scope, values });
      }).catch(() => { if (!gone && generation === listGeneration.current) setError('Blender 观察记录读取失败，请显式刷新重试。'); });
    }
    return () => { gone = true; };
  }, [scope, bridge, refresh]);
  const options = models.filter(model => model.capabilities.some(cap => cap.id === 'chat.completions' && cap.verified && cap.status !== 'rejected'));
  const selected = options.find(model => JSON.stringify([model.connectionId, model.remoteId]) === modelKey);
  // External observations are deliberately never `current`; the host checks goal and snapshot binding.
  function matchesTarget(record: SceneReviewEvidenceSummary | undefined) {
    if (!record?.observation || !validTarget) return false;
    return target
      ? record.observation.view === 'camera' && record.observation.cameraAndTime === 'gateway_reported'
        && record.observation.sample?.camera === target.camera && record.observation.sample?.frame === target.expectedFrame
      : record.observation.view === 'viewport';
  }
  const candidate = records?.scope === scope ? latestOriginal(records.values) : undefined;
  const latest = captured?.scope === scope && candidate?.id === captured.evidenceId && matchesTarget(candidate) ? candidate : undefined;
  const visibleSummary = summary?.scope === scope && latest?.id === summary.original.id
    && sameObservation(latest, summary.original)
    && records?.values.some(record => record.id === summary.evidenceId && record.status === 'completed'
      && record.parentEvidenceId === latest.id && sameObservation(record, latest)) ? summary : undefined;
  const captureAvailable = status?.scope === projectScope && status.value.configured && status.value.connected && status.value.captureAvailable;
  async function run(action: 'probe' | 'capture' | 'review') {
    if (disabled || pending.current || !scope || !bridge) return;
    if (action === 'probe' && !bridge.getBlenderGatewayStatus) return;
    if (action === 'capture' && (!validTarget || !captureAvailable || !localConsent || !bridge.captureBlenderEvidence || !bridge.listSceneReviewEvidence)) return;
    if (action === 'review' && (!latest || !selected || !imageConsent || !bridge.reviewBlenderEvidence || !bridge.listSceneReviewEvidence)) return;
    const requestId = crypto.randomUUID(); pending.current = requestId;
    const valid = () => pending.current === requestId && live.current.scope === scope && live.current.bridge === bridge;
    ++listGeneration.current;
    setBusy(true); setError(''); setSummary(undefined);
    if (action === 'capture') setCaptured(undefined);
    if (action === 'probe') setStatus(undefined);
    try {
      if (action === 'probe') {
        const value = await bridge.getBlenderGatewayStatus!();
        if (valid()) setStatus({ scope: projectScope, value });
      } else {
        const value = action === 'capture'
          ? await bridge.captureBlenderEvidence!({ project, nodeId, requestId, confirmedLocalCapture: true, ...(target ? { target } : {}) })
          : await bridge.reviewBlenderEvidence!({ project, nodeId, requestId, evidenceId: latest!.id,
            connectionId: selected!.connectionId, modelId: selected!.remoteId, confirmedImageInput: true });
        if (!valid()) return;
        const values = await bridge.listSceneReviewEvidence!({ project, nodeId });
        if (!valid()) return;
        setRecords({ scope, values });
        if (action === 'capture') {
          const original = latestOriginal(values);
          if (original?.id === value.evidenceId && matchesTarget(original)) {
            setCaptured({ scope, evidenceId: value.evidenceId });
          } else setError('Blender 观察与本轮截图或目标不匹配，请显式重新留存截图。');
        }
        if (action === 'review' && 'summary' in value && typeof value.summary === 'string') {
          const original = latestOriginal(values);
          const review = values.find(record => record.id === value.evidenceId);
          if (original?.id === latest!.id && matchesTarget(original) && sameObservation(original, latest!)
            && review?.status === 'completed' && review.parentEvidenceId === original.id && sameObservation(review, original)) {
            setSummary({ scope, text: value.summary, evidenceId: value.evidenceId, original });
          } else setError('Blender 观察已变化，本轮回复仅保留为历史记录。');
        }
        setLocalConsent(false); setImageConsent(false);
      }
    } catch {
      if (valid()) {
        if (action === 'probe') setStatus(undefined);
        setError(action === 'probe' ? 'Gateway 探测失败；截图不可用。' : 'Blender 观察操作失败或来源已变化；未修改场景或验收状态，请查看持久记录。');
      }
    } finally {
      if (valid()) {
        pending.current = undefined; setBusy(false);
        if (action !== 'probe') { setRefresh(value => value + 1); live.current.onEvidenceChanged?.(); }
      }
    }
  }
  function cancel() {
    const requestId = pending.current; pending.current = undefined;
    if (requestId) void bridge?.cancelPiStudioAgent?.(requestId).catch(() => {});
    ++listGeneration.current;
    setBusy(false); setSummary(undefined); setRefresh(value => value + 1);
    live.current.onEvidenceChanged?.();
  }
  return <section className="blender-gateway-evidence" aria-label="Blender Gateway 观察">
    <header className="blender-gateway-intro">
      <strong>Blender 外部观察</strong>
      <p>只读留存截图，按需发送模型；不会修改场景，复核不代表验收。</p>
      <details className="blender-gateway-details">
        <summary>查看完整安全与来源边界</summary>
        <p>仅显式读取外部 Blender 观察；不执行模型提供的 Python、不修改场景对象、不自动重试。外部场景未核验，完整场景指纹不可用；默认视口镜头与时间未知，camera sample 仅为 Gateway 报告，模型回复不等于验收。</p>
      </details>
    </header>
    <section className="blender-gateway-step" aria-label="连接检测">
      <h4><span aria-hidden="true">01</span>连接检测</h4>
      <p>手动检测本地 Gateway；连接可用后才能留存截图。</p>
      <button type="button" disabled={disabled || busy || !scope || !bridge?.getBlenderGatewayStatus} onClick={() => void run('probe')}>探测 Blender Gateway</button>
      {status?.scope === projectScope && <p className="blender-gateway-notice" role="status">{!status.value.configured ? '宿主缺少 Blender Gateway 配置。' : status.value.message}</p>}
    </section>
    <section className="blender-gateway-step" aria-label="本地截图">
      <h4><span aria-hidden="true">02</span>本地截图</h4>
      <p>默认读取当前视口；需要指定镜头时再启用采样。</p>
    <label className="blender-gateway-check"><input type="checkbox" checked={cameraSample} disabled={disabled} onChange={event => setCameraSample(event.target.checked)}/>camera sample（指定镜头采样，显式启用）</label>
    {cameraSample && <div className="blender-gateway-target">
      <label>Camera name<input aria-label="Camera name" value={camera} disabled={disabled} onChange={event => setCamera(event.target.value)}/></label>
      <label>Expected frame<input aria-label="Expected frame" type="number" min={-1e6} max={1e6} step={1} value={frame} disabled={disabled} onChange={event => setFrame(event.target.value)}/></label>
      <p>需手动定位预期帧，不会自动跳帧；采样仅供预览。</p>
      <details className="blender-gateway-details">
        <summary>查看镜头采样限制</summary>
        <p>请手动将 Blender 置于预期帧；不会自动跳帧（seek）。帧不匹配将失败。帧索引不是秒，FPS 未知；仅为预览，景深与运动模糊可能被忽略。</p>
      </details>
      {!validTarget && <p role="alert">必须填写镜头名称，预期帧必须是 -1000000 至 1000000 的整数。</p>}
    </div>}
    <label className="blender-gateway-check"><input type="checkbox" checked={localConsent} disabled={disabled || busy} onChange={event => setLocalConsent(event.target.checked)}/>我同意读取并留存本地 Blender 视口截图</label>
    <button type="button" disabled={disabled || busy || !validTarget || !captureAvailable || !localConsent || !bridge?.captureBlenderEvidence || !bridge.listSceneReviewEvidence} onClick={() => void run('capture')}>留存 Blender 观察截图</button>
    </section>
    <section className="blender-gateway-step" aria-label="模型复核">
      <h4><span aria-hidden="true">03</span>模型复核</h4>
      <p>选择已验证模型，确认后才发送本轮截图。</p>
    <label>Blender 观察复核模型<select aria-label="Blender 观察复核模型" value={modelKey} disabled={disabled || busy} onChange={event => { setModelKey(event.target.value); setImageConsent(false); }}>
      <option value="">选择已验证聊天模型</option>
      {options.map(model => <option key={JSON.stringify([model.connectionId, model.remoteId])} value={JSON.stringify([model.connectionId, model.remoteId])}>{model.displayName} · {model.connectionId}</option>)}
    </select></label>
    <label className="blender-gateway-check"><input type="checkbox" checked={imageConsent} disabled={disabled || busy} onChange={event => setImageConsent(event.target.checked)}/>我确认所选模型支持图片输入，并同意发送留存的 Blender 截图</label>
    {!latest && <p>请在当前目标下显式留存新的 Blender 原始观察后复核；历史观察仅供查阅。</p>}
    <button type="button" disabled={disabled || busy || !latest || !selected || !imageConsent || !bridge?.reviewBlenderEvidence || !bridge.listSceneReviewEvidence} onClick={() => void run('review')}>复核最新 Blender 原始观察</button>
    {visibleSummary && <div className="blender-gateway-result" aria-live="polite"><p>{visibleSummary.text}</p><p>仅为外部观察意见；未进行独立视觉验收。</p></div>}
    </section>
    <footer className="blender-gateway-actions">
    <button type="button" disabled={disabled || busy} onClick={() => { setRecords(undefined); setRefresh(value => value + 1); live.current.onEvidenceChanged?.(); }}>刷新 Blender 观察记录</button>
    {busy && <><p role="status">正在读取 Blender 观察…</p><button type="button" onClick={cancel}>取消 Blender 观察操作</button></>}
    {error && <p role="alert">{error}</p>}
    </footer>
  </section>;
}
