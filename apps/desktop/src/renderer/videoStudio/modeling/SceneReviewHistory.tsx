import { useEffect, useState } from 'react';
import { sceneReviewContextKey, mediaReviewContextKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import type { SceneReviewEvidenceDetail, SceneReviewEvidenceSummary } from '../../../canvas/scene/sceneReviewTypes';

function GatewayMetadata({ record }: { record: SceneReviewEvidenceSummary }) {
  const observation = record.observation;
  const sample = observation?.sample;
  return <p>来源：Gateway 提供（非浏览器） · 外部场景未核验 · 完整场景指纹不可用
    {sample ? <> · 镜头 {sample.camera} · 帧索引 {sample.frame}（不是秒，FPS 未知） · {sample.width} × {sample.height} · 仅预览 · 景深{sample.dofIgnored ? '已忽略' : '未标记忽略'} · 运动模糊{sample.motionBlurIgnored ? '已忽略' : '未标记忽略'}</> : ' · 视口 · 镜头与时间未知'}
    {observation?.sampleFingerprint && <> · sampleFingerprint {observation.sampleFingerprint.slice(0, 16)}</>}
    {observation && <> · Gateway {observation.gatewayId.slice(0, 12)} · 会话 {observation.sessionId.slice(0, 12)} · 实例 {observation.instanceId.slice(0, 12)} · 图片 SHA-256 {observation.imageSha256.slice(0, 16)} · 捕获时间 {observation.capturedAt}</>}
  </p>;
}

const statuses = { running: '复核中或中断后未完成', completed: '模型已回复', failed: '复核失败', cancelled: '已取消' };

/** Read-only evidence history; a model response is never promoted to visual acceptance. */
export function SceneReviewHistory({ project, nodeId, bridge, requestId }: {
  project: VideoProject; nodeId: string; bridge?: VideoStudioBridge; requestId?: string;
}) {
  const isMedia = project.graph.nodes.some(node => node.id === nodeId && ['code.video', 'timeline.compose'].includes(node.capabilityId));
  let version: string;
  try { version = isMedia ? mediaReviewContextKey(project, nodeId) : sceneReviewContextKey(project, nodeId); }
  catch { version = JSON.stringify([project.id, nodeId, project.headRevision, project.graph, project.brief, project.assetIndex]); }
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ version: string; records: SceneReviewEvidenceSummary[] }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<{ version: string; value: SceneReviewEvidenceDetail }>();
  const [selectedEvidenceId, setSelectedEvidenceId] = useState('');
  const [detailError, setDetailError] = useState('');
  useEffect(() => {
    let gone = false;
    setDetail(undefined); setDetailError('');
    if (selectedEvidenceId && bridge?.getSceneReviewEvidence) {
      void bridge.getSceneReviewEvidence({ project, nodeId, id: selectedEvidenceId }).then(value => {
        if (!gone) { if (value) setDetail({ version, value }); else setDetailError('留存截图不存在或已不可读取。'); }
      }).catch(() => { if (!gone) setDetailError('留存截图读取失败，请重试。'); });
    }
    return () => { gone = true; };
  }, [bridge, version, selectedEvidenceId, requestId, refresh]);
  useEffect(() => {
    let gone = false;
    if (!bridge?.listSceneReviewEvidence) return;
    setLoading(true); setError('');
    void bridge.listSceneReviewEvidence({ project, nodeId }).then(records => {
      if (!gone) setResult({ version, records });
    }).catch(() => { if (!gone) setError('复核记录读取失败；可重试，当前场景未修改。'); })
      .finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [bridge, version, requestId, refresh]);
  if (!bridge?.listSceneReviewEvidence) return <p role="status">当前服务未接入复核记录存储；本轮记录不会持久保存。</p>;
  const records = result?.version === version ? result.records : [];
  return <section aria-label="场景截图复核记录" className="web-scene-review-history">
    <header><strong>截图与复核记录</strong>{' '}<button type="button" disabled={loading} onClick={() => setRefresh(value => value + 1)}>刷新复核记录</button></header>
    <p>{isMedia ? '记录绑定代码/时间线与实际视频字节摘要。抽样画面不覆盖帧间动作和音频，模型回复不等于整片验收。' : '记录对应留存时的来源与目标。各来源的可信范围见记录说明；外部 Blender 观察未绑定当前计划。模型回复不等于验收通过。'}</p>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">正在读取复核记录…</p>}
    {!loading && !error && !records.length && <p>暂无持久复核记录。</p>}
    <ol>{records.map(record => <li key={record.id}>
      <strong>{record.source === 'blender_gateway' ? '外部 Blender 观察 · 未绑定当前计划' : record.current ? '当前已保存版本' : '已过期 · 场景或目标已变化'}</strong>
      {' · '}{record.source === 'blender_gateway' && !record.parentEvidenceId ? '原始观察 · 尚未模型复核' : record.media && !record.parentEvidenceId ? '视频已解码抽帧 · 尚未模型复核' : statuses[record.status]}{' · '}{record.imageCount} 张截图
      <p>{record.createdAt}{record.model ? ` · ${record.engine ?? 'Agent'} / ${record.model}` : ''}</p>
      {record.media && <p>视频 SHA-256 {record.media.sha256.slice(0, 16)} · {record.media.width} × {record.media.height} · {record.media.durationSeconds.toFixed(2)} 秒 · 采样 {(record.sampleTimes ?? []).map(time => time.toFixed(2)).join(' / ')} 秒</p>}
      {record.source === 'blender_gateway' ? <GatewayMetadata record={record}/> : <p>{record.media ? '来源：浏览器视频抽帧' : '来源：浏览器 WebGL 初始画面，不是 Blender 成片'}</p>}
      {record.source !== 'blender_gateway' && record.capture && <p>采样时刻 · {record.capture.timeSeconds} 秒 · 视角 {record.capture.endpoint}</p>}
      <small>{record.source === 'blender_gateway' ? '计划摘要（非外部场景指纹）' : '场景'} {record.sceneHash.slice(0, 12)} · 画布版本 {record.baseRevision} · 未进行独立视觉验收</small>
      {bridge.getSceneReviewEvidence && <button type="button" onClick={() => setSelectedEvidenceId(record.id)}>查看留存截图</button>}
      {record.analysis?.issues.length ? <ul>{record.analysis.issues.map((issue, index) => <li key={index}>{record.source === 'blender_gateway' ? (record.observation?.sample ? `观察图（帧索引 ${record.observation.sample.frame}，不是秒，FPS 未知）` : '观察图（场景时间未知）') : `${issue.seconds.toFixed(2)} 秒`} · {issue.category} · {issue.detail} — {issue.suggestion}</li>)}</ul> : null}
      {record.summary && <details><summary>查看模型回复摘要（最多 1000 字）</summary><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.summary}</p></details>}
    </li>)}</ol>
    {detailError && <p role="alert">{detailError}</p>}
    {detail?.version === version && <section aria-label="留存场景截图">
      <strong>{detail.value.record.source === 'blender_gateway' ? '外部 Blender 观察 · 未绑定当前计划' : detail.value.record.current ? '当前已保存版本的截图' : '历史截图 · 不适用于当前版本'}</strong>
      {detail.value.record.source === 'blender_gateway' ? <GatewayMetadata record={detail.value.record}/> : <p>浏览器提供的画面，不是可信渲染器证明或成片验收。{detail.value.record.media ? `视频摘要 ${detail.value.record.media.sha256}` : ''}</p>}
      {detail.value.images.map((src, index) => <img key={index} src={src} alt={`场景复核留存截图 ${index + 1}`} style={{ maxWidth: '100%', height: 'auto' }}/>)}
      <button type="button" onClick={() => setSelectedEvidenceId('')}>收起留存截图</button>
    </section>}
  </section>;
}
