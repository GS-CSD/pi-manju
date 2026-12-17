import { useEffect, useRef, useState } from 'react';
import { mediaReviewContextKey, type DiscoveredModel, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { SceneReviewEvidenceSummary } from '../../../canvas/scene/sceneReviewTypes';
import type { ShotAnalysisResult } from '../../../shotQualityAnalysisService';
import { SceneReviewHistory } from '../modeling/SceneReviewHistory';

/** Reviews stored original media only; model opinions never change acceptance. */
export function MediaEvidencePanel({ project, nodeId, bridge, models, refresh = 0, disabled = false }: {
  project: VideoProject; nodeId: string; bridge?: VideoStudioBridge; models: DiscoveredModel[]; refresh?: number; disabled?: boolean;
}) {
  let scope: string;
  try { scope = mediaReviewContextKey(project, nodeId); } catch { scope = ''; }
  const [settled, setSettled] = useState(0);
  const [records, setRecords] = useState<{ scope: string; refresh: number; values: SceneReviewEvidenceSummary[] }>();
  const [modelKey, setModelKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ scope: string; refresh: number; evidenceId: string; sha256: string; value: ShotAnalysisResult }>();
  const currentView = useRef({ project, refresh });
  currentView.current = { project, refresh };
  const listGeneration = useRef(0);
  const pending = useRef<string>();
  const generation = useRef(0);
  useEffect(() => {
    const token = ++generation.current;
    setBusy(false); setError(''); setResult(undefined); setConfirmed(false);
    return () => {
      if (generation.current === token) generation.current++;
      const requestId = pending.current; pending.current = undefined;
      if (requestId) void bridge?.cancelPiStudioAgent?.(requestId).catch(() => {});
    };
  }, [scope, bridge]);
  useEffect(() => {
    let gone = false;
    const listing = ++listGeneration.current;
    setRecords(undefined);
    if (scope && bridge?.listSceneReviewEvidence) {
      void bridge.listSceneReviewEvidence({ project, nodeId }).then(values => {
        if (!gone && listing === listGeneration.current) setRecords({ scope, refresh, values });
      }).catch(() => { if (!gone) setError('视频证据读取失败，请刷新后重试。'); });
    }
    return () => { gone = true; };
  }, [scope, bridge, refresh, settled]);
  const options = models.filter(model => model.capabilities.some(cap => cap.id === 'chat.completions' && cap.verified && cap.status !== 'rejected'));
  const selected = options.find(model => JSON.stringify([model.connectionId, model.remoteId]) === modelKey);
  const latest = records?.scope === scope && records.refresh === refresh ? records.values.filter(record => record.current && record.status === 'completed' && record.media && !record.parentEvidenceId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] : undefined;
  async function review() {
    if (disabled || pending.current || !scope || !latest || !selected || !confirmed || !bridge?.reviewMediaEvidence || !bridge.listSceneReviewEvidence) return;
    const token = generation.current;
    const requestId = crypto.randomUUID(); pending.current = requestId;
    setBusy(true); setError(''); setResult(undefined);
    try {
      const value = await bridge.reviewMediaEvidence({ project, nodeId, evidenceId: latest.id, requestId,
        connectionId: selected.connectionId, modelId: selected.remoteId, confirmedImageInput: true });
      if (generation.current !== token || pending.current !== requestId) return;
      const view = currentView.current;
      const listing = ++listGeneration.current;
      const values = await bridge.listSceneReviewEvidence({ project: view.project, nodeId });
      if (generation.current !== token || pending.current !== requestId) return;
      if (listing === listGeneration.current) setRecords({ scope, refresh: view.refresh, values });
      const evidence = values.find(record => record.id === value.evidenceId);
      if (evidence?.current && evidence.status === 'completed' && evidence.media && evidence.media.sha256 === latest.media?.sha256) {
        setResult({ scope, refresh, evidenceId: value.evidenceId, sha256: evidence.media.sha256, value });
      } else {
        setError('视频已变化，本轮仅保留历史记录');
      }
    } catch {
      if (generation.current === token && pending.current === requestId) setError('成片抽帧复核失败；未修改视频或验收状态，可查看持久记录。');
    } finally {
      if (generation.current === token && pending.current === requestId) {
        pending.current = undefined; setBusy(false); setSettled(value => value + 1);
      }
    }
  }
  return <section aria-label="成片抽帧复核">
    <p>只发送已留存视频的抽样关键帧，不上传整段视频；模型回复不代表成片验收。</p>
    <label>成片复核模型<select aria-label="成片复核模型" disabled={disabled || busy} value={modelKey} onChange={event => { setModelKey(event.target.value); setConfirmed(false); }}>
      <option value="">选择已验证聊天模型</option>
      {options.map(model => <option key={JSON.stringify([model.connectionId, model.remoteId])} value={JSON.stringify([model.connectionId, model.remoteId])}>{model.displayName} · {model.connectionId}</option>)}
    </select></label>
    <label><input type="checkbox" checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)}/>我确认所选模型支持图片输入，并同意发送留存的关键帧</label>
    <button type="button" disabled={disabled || busy || !latest || !selected || !confirmed || !bridge?.reviewMediaEvidence || !bridge.listSceneReviewEvidence} onClick={() => void review()}>复核最新成片抽帧</button>
    {busy && <p role="status">正在复核成片抽帧…</p>}
    {!latest && <p>暂无当前版本的已完成原始视频证据，请先生成并留存视频。</p>}
    {error && <p role="alert">{error}</p>}
    {result?.scope === scope && result.refresh === refresh && records?.refresh === refresh
      && latest?.media?.sha256 === result.sha256
      && records.values.some(record => record.id === result.evidenceId && record.current) && <div aria-live="polite"><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{result.value.summary}</p>
      <ol>{result.value.issues.map((issue, index) => <li key={index}>{issue.seconds} 秒 · {issue.category} · {issue.severity}<p>{issue.detail}</p><p>{issue.suggestion}</p></li>)}</ol>
      <p>抽样意见仅供参考；未进行独立视觉验收。</p>
    </div>}
    <SceneReviewHistory project={project} nodeId={nodeId} bridge={bridge} requestId={`${refresh}:${settled}`}/>
  </section>;
}
