import { useState } from "react";
import { addProductProductionPipeline, enableProduction, productionDeliveryPreflight, productionGates, PRODUCTION_STAGE_TITLES, reviewProductionStage, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { previewImageUri } from "../previewImageUri";
import "./productionBoard.css";

export function ProductionBoard({ project, disabled, close, onChange }: {
  project: VideoProject; disabled: boolean; close(): void; onChange(project: VideoProject): void;
}) {
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const gates = productionGates(project);
  const preflight = productionDeliveryPreflight(project);
  const generated = project.graph.nodes.flatMap(node => node.outputAssetIds.map(id => ({ node, asset: project.assetIndex[id] })))
    .filter(item => item.asset && ["image", "video", "audio"].includes(item.asset.kind));
  const billable = project.graph.nodes.filter(node => node.providerBinding);
  const total = billable.reduce((sum, node) => sum + (project.production?.estimates[node.id] ?? 0), 0);
  const change = (action: () => VideoProject) => {
    if (disabled) return;
    try { onChange(action()); setError(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "无法更新生产计划。"); }
  };
  const configure = (action: (next: VideoProject) => void) => change(() => { const next = structuredClone(project); action(next); return next; });
  return <div className="studio-add-backdrop" onClick={close}>
    <section className="studio-production-board" role="dialog" aria-modal="true" aria-label="生产看板" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
      <header><div><strong>生产看板</strong><p>方案 → 脚本 → 分镜 → 素材审阅 → 剪辑交付</p></div><button type="button" aria-label="关闭生产看板" onClick={close}>×</button></header>
      <p>参考 OpenMontage 的分阶段审批设计，使用 Jarvis 自身执行器；不会启动外部项目或自动调用付费模型。</p>
      {!project.production ? <section><p>当前为普通画布。启用后，审批会绑定内容版本；执行和导出需通过对应阶段检查。</p>
        <button type="button" disabled={disabled} onClick={() => change(() => enableProduction(project))}>启用生产审批</button>
      </section> : <>
        <section aria-label="生产预算与交付约定"><h3>本轮报价与交付约定</h3>
          <p>费用为用户填写的预计金额，不是平台实时价格；本期没有自动扣费核对、预算预留或累计花费封顶。重做前请更新本轮报价。</p>
          <label>本轮预计费用上限（分）<input aria-label="本轮预计费用上限" type="number" min={0} step={1} disabled={disabled} value={project.budget.limitCents ?? ""} onChange={event => configure(next => {
            if (!event.target.value) delete next.budget.limitCents; else next.budget.limitCents = Number(event.target.value);
          })} /></label>
          {billable.map(node => <label key={node.id}>{node.title} · {node.providerBinding?.modelId ?? "未选模型"}<input aria-label={`${node.title}预计费用`} type="number" min={0} step={1} disabled={disabled} value={project.production!.estimates[node.id] ?? ""} placeholder="预计分；免费请明确填 0" onChange={event => configure(next => {
            if (!event.target.value) delete next.production!.estimates[node.id]; else next.production!.estimates[node.id] = Number(event.target.value);
          })} /></label>)}
          <p>已填预计费用合计：{total} 分。Blender 本地渲染不计供应商费用。</p>
          <label><input aria-label="交付必须包含视频素材" type="checkbox" disabled={disabled} checked={project.production.motionRequired} onChange={event => configure(next => { next.production!.motionRequired = event.target.checked; })} />交付必须包含视频素材（不是纯静态图片运镜）</label>
          <label>最低视频素材覆盖率<input aria-label="最低视频素材覆盖率" type="number" min={0} max={100} step={1} disabled={disabled} value={Math.round(project.production.minVideoCoverage * 100)} onChange={event => configure(next => { next.production!.minVideoCoverage = Number(event.target.value) / 100; })} />%</label>
          <small>当前固定导出器：浏览器 MP4。这里只检查时间线素材类型与覆盖，不能证明画面实际运动、无黑帧或音频质量。</small>
        </section>
        <section aria-label="阶段审批"><h3>阶段审批</h3><label>审批备注<input aria-label="审批备注" maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>
          {gates.map((gate, index) => <article className="production-gate" key={gate.stage}>
            <strong>{PRODUCTION_STAGE_TITLES[gate.stage]}</strong><span>{!gate.applicable ? "不适用" : gate.approved ? "当前版本已批准" : gate.ready ? "等待审阅" : "产物或报价未就绪"}</span>
            {gate.stage === "brief" && <pre className="production-review-text">{project.brief.prompt}</pre>}
            {(gate.stage === "script" || gate.stage === "storyboard") && project.graph.nodes.filter(node => gate.stage === "script" ? node.capabilityId === "script.write" : ["storyboard.plan", "character.design", "scene.design"].includes(node.capabilityId)).map(node => <details key={node.id}><summary>{node.title} · 审阅正文</summary><pre className="production-review-text">{!node.providerBinding ? String(node.params.prompt ?? "尚未填写") : node.outputAssetIds.map(id => project.assetIndex[id]?.text ?? "").filter(Boolean).join("\n\n") || "尚无生成正文，请先生成产物。"}</pre></details>)}
            {!!gate.issues.length && <ul>{gate.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
            {gate.applicable && <div><button type="button" disabled={disabled || !gate.ready || gate.approved || gates.slice(0, index).some(item => item.applicable && !item.approved)} onClick={() => change(() => reviewProductionStage(project, gate.stage, "approved", new Date().toISOString(), note))}>批准{PRODUCTION_STAGE_TITLES[gate.stage]}</button>
              <button type="button" disabled={disabled} onClick={() => change(() => reviewProductionStage(project, gate.stage, "rejected", new Date().toISOString(), note))}>退回{PRODUCTION_STAGE_TITLES[gate.stage]}</button></div>}
          </article>)}
        </section>
      </>}
      <section><h3>产品 3D 工作流草稿</h3><p>追加需求、脚本、分镜、Blender MP4 参考和视频节点，保留已有画布。脚本/分镜可手写或绑定模型；Blender 仍需可信 GLB 和手动镜头配置，不能从分镜文字自动建模。</p>
        <button type="button" disabled={disabled} onClick={() => change(() => addProductProductionPipeline(project, `product_${crypto.randomUUID()}`))}>追加产品 3D 流程（不执行）</button>
      </section>
      <section aria-label="素材联系表"><h3>素材联系表 · {generated.length} 项</h3><p>先核对造型、构图、动作和授权，再批准素材阶段；不会自动评判视觉质量。</p>
        <div className="production-contact-sheet">{generated.map(({ node, asset }) => <article key={`${node.id}:${asset.id}`}>
          {asset.kind === "image" ? <img loading="lazy" src={previewImageUri(asset.uri)} alt={asset.name} /> : asset.kind === "video" ? <video controls preload="none" src={asset.uri} aria-label={asset.name} /> : <audio controls preload="none" src={asset.uri} aria-label={asset.name} />}
          <strong>{asset.name}</strong><small>{node.title} · {node.status} · {project.production?.estimates[node.id] === undefined ? "未报价 / 本地" : `${project.production.estimates[node.id]} 分预计`}</small>
        </article>)}</div>
      </section>
      {project.production && <section aria-label="交付预检"><h3>交付预检</h3><p>{preflight.durationSeconds.toFixed(1)} 秒 · 视频素材覆盖 {(preflight.videoCoverage * 100).toFixed(0)}%</p>
        {preflight.ok ? <p>时间线元数据及审批检查通过；成片仍需解码检查与人工验收。</p> : <ul>{preflight.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        <details><summary>审批记录（{project.production.reviews.length}）</summary><ol>{project.production.reviews.map((review, index) => <li key={index}>{review.at} · {PRODUCTION_STAGE_TITLES[review.stage]} · {review.decision === "approved" ? "批准" : "退回"} · {review.note || "无备注"}</li>)}</ol></details>
      </section>}
      {error && <p role="alert">{error}</p>}
    </section>
  </div>;
}
