import { useEffect, useMemo, useRef, useState } from "react";
import { planImageBlaster, type StudioAsset, type VideoProject, type ImageBlasterArtifact } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { ImageBlasterJob } from "../../imageBlasterJobs";
import type { ImageBlasterStatus } from "../../imageBlasterBridge";
import type { PiToolApproval } from "../../agent/tools/approvals";
import { previewImageUri } from "./previewImageUri";
import "./imageBlaster.css";

const labels: Record<string, string> = { submitting: "等待审批 / 提交中", unknown: "提交结果未知，请核对供应商", queued: "排队中", running: "生成中", downloading: "待下载 / 下载中", succeeded: "已保存本地产物", failed: "生成失败", rejected: "已拒绝审批", "cancel-requested": "已请求取消，仍需查询" };

export function ImageBlasterPanel({ project, bridge, disabled, beforeStart, onImport, onAttach, close }: {
  project: VideoProject; bridge?: VideoStudioBridge; disabled: boolean;
  beforeStart(): Promise<boolean>;
  onImport(asset: StudioAsset): void;
  onAttach(job: ImageBlasterJob, artifact: ImageBlasterArtifact, nodeId: string): void;
  close(): void;
}) {
  const [sourceId, setSourceId] = useState(() => Object.values(project.assetIndex).find(asset => asset.kind === "image" && (asset.uri.startsWith("data:image/png;") || asset.uri.startsWith("file:")))?.id ?? "");
  const [environment, setEnvironment] = useState(project.brief.prompt || "");
  const [objects, setObjects] = useState<{ id: string; prompt: string; soundPrompt?: string }[]>([]);
  const [ambient, setAmbient] = useState("");
  const [faceCount, setFaceCount] = useState(50000);
  const [enablePbr, setEnablePbr] = useState(true);
  const [status, setStatus] = useState<ImageBlasterStatus>();
  const [jobs, setJobs] = useState<ImageBlasterJob[]>([]);
  const [approvals, setApprovals] = useState<PiToolApproval[]>([]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftVersion, setDraftVersion] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [keyProvider, setKeyProvider] = useState<"worldlabs">("worldlabs");
  const [key, setKey] = useState("");
  const [targetNodeId, setTargetNodeId] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const available = Boolean(bridge?.startImageBlaster && bridge.listImageBlasterJobs && bridge.getImageBlasterApprovals && bridge.resolveImageBlasterApproval && bridge.getImageBlasterDraft && bridge.saveImageBlasterDraft);
  const config = useMemo(() => ({ projectId: project.id, sourceAssetId: sourceId, environmentPrompt: environment, objects, ...(ambient.trim() ? { ambientPrompt: ambient } : {}), faceCount, enablePbr }), [project.id, sourceId, environment, objects, ambient, faceCount, enablePbr]);
  const reviewed = useMemo(() => {
    try { return { plan: planImageBlaster(project, config), error: "" }; }
    catch { return { plan: undefined, error: "请选择 PNG 源图，填写环境和对象描述；面数范围 40,000–1,500,000。" }; }
  }, [project, config]);

  async function refresh() {
    if (!bridge?.getImageBlasterStatus || !bridge.listImageBlasterJobs) throw new Error("当前后台没有 Image Blaster 接口，请升级后台；不会自动重启。");
    const [nextStatus, nextJobs] = await Promise.all([bridge.getImageBlasterStatus(), bridge.listImageBlasterJobs(project.id)]);
    if (alive.current) { setStatus(nextStatus); setJobs(nextJobs); }
  }
  useEffect(() => {
    let disposed = false;
    void (async () => {
      await refresh();
      if (!bridge?.getImageBlasterDraft) throw new Error("后台没有计划存储接口。");
      const draft = await bridge.getImageBlasterDraft(project.id);
      if (disposed) return;
      if (draft) {
        setSourceId(draft.config.sourceAssetId); setEnvironment(draft.config.environmentPrompt);
        setObjects(draft.config.objects); setAmbient(draft.config.ambientPrompt ?? ""); setFaceCount(draft.config.faceCount); setEnablePbr(draft.config.enablePbr);
        setDraftVersion(draft.version);
      }
      setDraftLoaded(true);
    })().catch(() => { if (!disposed) setError("无法读取 Image Blaster 后台，请保存项目并确认已启动新版桌面端或 Preview。"); });
    return () => { disposed = true; };
  }, [project.id, bridge]);
  useEffect(() => {
    if (!bridge?.getImageBlasterApprovals) return;
    let disposed = false;
    const load = () => { void bridge.getImageBlasterApprovals!(project.id).then(values => { if (!disposed) setApprovals(values); }).catch(() => undefined); };
    load(); const timer = setInterval(load, 600);
    return () => { disposed = true; clearInterval(timer); };
  }, [project.id, bridge]);

  async function action(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try { await operation(); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "操作失败，请刷新任务核对状态，不要重复付费提交。"); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  async function saveDraft() {
    if (!bridge?.saveImageBlasterDraft) throw new Error("后台没有计划存储接口。");
    const saved = await bridge.saveImageBlasterDraft({ config, expectedVersion: draftVersion });
    if (alive.current) setDraftVersion(saved.version);
  }
  async function importSource(file: File) {
    if (file.size > 512 * 1024 || !file.name.toLowerCase().endsWith(".png")) throw new Error("本期源图导入仅支持 ≤512 KiB 的 PNG，请先缩小图片。");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (Array.from(bytes.slice(0, 8)).join(",") !== "137,80,78,71,13,10,26,10") throw new Error("源文件不是 PNG。");
    const uri = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error("读取 PNG 失败。")); reader.readAsDataURL(new Blob([bytes], { type: "image/png" })); });
    if (!alive.current) return;
    if (!bridge?.importImageBlasterSource || !await beforeStart()) throw new Error("请先保存正式项目，并确认后台支持 PNG 导入。");
    const stored = await bridge.importImageBlasterSource({ projectId: project.id, image: uri });
    if (!alive.current) return;
    const asset = { ...stored, name: file.name };
    onImport(asset); setSourceId(asset.id);
  }
  async function decide(approval: PiToolApproval, decision: "approve" | "reject") {
    try {
      if (decision === "approve" && (disabled || approval.baseRevision !== project.headRevision)) throw new Error("项目已变化或正在执行，请拒绝旧审批。");
      await bridge?.resolveImageBlasterApproval?.({ id: approval.id, projectId: project.id, baseRevision: project.headRevision, decision });
      setApprovals(values => values.filter(item => item.id !== approval.id));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "审批失败。"); }
  }
  const blenderNodes = project.graph.nodes.filter(node => ["blender.render", "blender.video"].includes(node.capabilityId));
  const canClose = !busy && !approvals.length;
  return <div className="studio-add-backdrop" onClick={() => { if (canClose) close(); }}>
    <section className="image-blaster-panel" role="dialog" aria-modal="true" aria-label="Image Blaster 图片转 3D" tabIndex={-1} onClick={event => event.stopPropagation()} onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); if (canClose) close(); }
        if (event.key === "Tab") {
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button,input,textarea,select,summary,[tabindex='0']")].filter(element => !element.matches(":disabled") && element.getClientRects().length);
          const first = controls[0], last = controls.at(-1);
          if (!first) { event.preventDefault(); event.currentTarget.focus(); }
          else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
      }}>
      <header><h2>Image Blaster · 图片 → 3D</h2><button type="button" aria-label="关闭 Image Blaster" autoFocus disabled={!canClose} onClick={close}>×</button></header>
      <p>当前仅保留 World Labs 场景世界入口。物体网格生成服务已移除，GLB建模未配置替代后端；不会自动改用图像或视频模型冒充网格。</p>
      <p>这是独立审批流程，不继承生产看板的报价与预算封顶。请先完成整条生成链路再改项目，否则旧 revision 的依赖不可复用。</p>
      {!available && <p role="alert">后台尚不支持此功能，请升级后端。</p>}
      <details><summary>API Key 与下载域名配置</summary>
        <p>World Labs：{status?.worldlabsConfigured ? "已配置" : "未配置"}。桌面端使用系统加密存储；非 Windows Preview 仅内存保存。</p>
        <fieldset disabled={busy || !bridge?.setImageBlasterKey}><label>Key 服务<select aria-label="Key 服务" value={keyProvider} onChange={event => setKeyProvider(event.target.value as typeof keyProvider)}><option value="worldlabs">World Labs</option></select></label>
          <label>API Key<input aria-label="Image Blaster API Key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} /></label>
          <button type="button" disabled={!key.trim()} onClick={() => void action(async () => { const value = key; setKey(""); await bridge!.setImageBlasterKey!({ provider: keyProvider, key: value }); await refresh(); })}>保存独立 Key</button>
          <button type="button" onClick={() => void action(async () => { setKey(""); await bridge!.setImageBlasterKey!({ provider: keyProvider, key: "" }); await refresh(); })}>清除所选服务 Key</button>
        </fieldset>
        <p>下载白名单：{status?.allowedHosts.join(", ") || "未配置，已禁止付费提交"}。请由主进程设置 JARVIS_IMAGE_BLASTER_ASSET_HOSTS（逗号分隔精确域名），不会自动放行任意 CDN。</p>
      </details>
      <fieldset disabled={disabled || busy || !draftLoaded}>
        <label>源 PNG<select aria-label="Image Blaster 源图" value={sourceId} onChange={event => setSourceId(event.target.value)}><option value="">请选择或导入 PNG</option>{Object.values(project.assetIndex).filter(asset => asset.kind === "image" && (asset.uri.startsWith("data:image/png;") || asset.uri.startsWith("file:"))).map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label>
        <label>导入小 PNG（≤512 KiB）<input aria-label="导入 Image Blaster PNG" type="file" accept="image/png" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void action(() => importSource(file)); }} /></label>
        {project.assetIndex[sourceId] && <img className="image-blaster-source" src={previewImageUri(project.assetIndex[sourceId].uri)} alt="本次 3D 生成源图" />}
        <label>静态环境描述<textarea aria-label="静态环境描述" value={environment} onChange={event => setEnvironment(event.target.value)} /></label>
        <label>模型面数<input aria-label="模型面数" type="number" min={40000} max={1500000} value={faceCount} onChange={event => setFaceCount(Number(event.target.value))} /></label>
        <label><input aria-label="启用 PBR 材质" type="checkbox" checked={enablePbr} onChange={event => setEnablePbr(event.target.checked)} />启用 PBR 材质</label>
        {objects.map((object, index) => <div className="image-blaster-object" key={object.id}>
          <label>动态物体 {index + 1}<input aria-label={`动态物体 ${index + 1}`} value={object.prompt} onChange={event => setObjects(values => values.map(item => item.id === object.id ? { ...item, prompt: event.target.value } : item))} /></label>
          <label>物体音效（可选）<input aria-label={`物体音效 ${index + 1}`} value={object.soundPrompt ?? ""} onChange={event => setObjects(values => values.map(item => item.id === object.id ? { ...item, soundPrompt: event.target.value || undefined } : item))} /></label>
          <button type="button" onClick={() => setObjects(values => values.filter(item => item.id !== object.id))}>移除此物体</button>
        </div>)}
        <button type="button" disabled={objects.length >= 20} onClick={() => setObjects(values => [...values, { id: `object_${crypto.randomUUID()}`, prompt: "" }])}>添加动态物体</button>
        <label>环境循环音效（可选）<input aria-label="环境循环音效" value={ambient} onChange={event => setAmbient(event.target.value)} /></label>
      </fieldset>
      <section aria-label="Image Blaster 分步计划"><h3>分步计划（不会自动执行）</h3>
        <p>描述修改后请保存计划；提交前也会保存。{draftVersion ? `数据库计划版本 ${draftVersion}` : "尚未保存计划"}</p>
        <button type="button" disabled={disabled || busy || !draftLoaded || !reviewed.plan || !available} onClick={() => void action(async () => { if (!await beforeStart()) throw new Error("项目未保存。"); await saveDraft(); })}>保存计划（本地，不生成）</button>
        {reviewed.error && <p>{reviewed.error}</p>}
        {reviewed.plan?.steps.map(step => {
          const matches = (job: ImageBlasterJob) => job.sourceAssetId === sourceId && job.sourceRevision === project.headRevision;
          const prior = jobs.find(job => matches(job) && JSON.stringify(job.step) === JSON.stringify(step));
          const dependencies = step.dependsOn.map(id => jobs.find(job => matches(job) && job.status === "succeeded" && JSON.stringify(job.step) === JSON.stringify(reviewed.plan!.steps.find(item => item.id === id))));
          const ready = dependencies.every(Boolean);
          const keyReady = step.provider === "fal" ? status?.falConfigured : status?.worldlabsConfigured;
          return <article key={step.id}><strong>{step.id} · {step.model}</strong><p>{step.prompt}</p><small>依赖：{step.dependsOn.join(", ") || "源图片 / 文本"} · {prior ? labels[prior.status] : "未提交"}</small>
            <button type="button" disabled={disabled || busy || !draftLoaded || !available || !ready || !keyReady || !status?.allowedHosts.length || Boolean(prior && prior.status !== "rejected")} onClick={() => void action(async () => {
              if (!await beforeStart()) throw new Error("项目未能保存，未开始生成。");
              await saveDraft();
              try { await bridge!.startImageBlaster!({ config, expectedRevision: project.headRevision, stepId: step.id, dependencyJobIds: dependencies.map(job => job!.id) }); }
              finally { await refresh(); }
            })}>审阅并提交 {step.id}</button>
          </article>;
        })}
      </section>
      <section aria-label="Image Blaster 待审批">{approvals.map(approval => <article className="image-blaster-approval" key={approval.id}>
        <h3>{approval.label}</h3><dl>{Object.entries(approval.input).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
        <p>审批 90 秒后过期；源图 / 描述将发送给上列服务，费用未知。</p>
        <button type="button" disabled={disabled || approval.baseRevision !== project.headRevision} onClick={() => void decide(approval, "approve")}>批准此一步上传与付费生成</button>
        <button type="button" autoFocus onClick={() => void decide(approval, "reject")}>拒绝此步骤</button>
      </article>)}</section>
      <section aria-label="Image Blaster 任务"><h3>本项目最近 100 个任务</h3><button type="button" disabled={busy || !available} onClick={() => void action(refresh)}>刷新任务（不提交生成）</button>
        <label>交接目标<select aria-label="Blender 交接目标" disabled={disabled || busy} value={targetNodeId} onChange={event => setTargetNodeId(event.target.value)}><option value="">选择已有 Blender 节点</option>{blenderNodes.map(node => <option key={node.id} value={node.id}>{node.title}</option>)}</select></label>
        {!blenderNodes.length && <p>请先在画布添加 Blender 节点；生成结果已在数据库中保留，可关闭面板后再交接。</p>}
        {jobs.map(job => <article key={job.id}><strong>{job.step.id} · {labels[job.status]}</strong><small>{job.id} · revision {job.sourceRevision}</small>
          {!["succeeded", "failed", "rejected"].includes(job.status) && <><button type="button" disabled={busy} onClick={() => void action(async () => { await bridge!.pollImageBlaster!({ projectId: project.id, id: job.id }); await refresh(); })}>查询 / 下载此任务</button><button type="button" disabled={busy || !job.task || job.task.provider !== "fal" || !job.task.cancelUrl} onClick={() => void action(async () => { await bridge!.cancelImageBlaster!({ projectId: project.id, id: job.id }); await refresh(); })}>请求远端取消（不保证停止计费）</button></>}
          {job.artifacts.map((artifact, index) => <div key={index}><code>{artifact.format} · {artifact.localPath}</code>{artifact.format === "glb" && job.step.kind === "mesh" && <button type="button" disabled={disabled || busy || !targetNodeId} onClick={() => { try { onAttach(job, artifact, targetNodeId); setError(""); } catch (cause) { setError(cause instanceof Error ? cause.message : "交接失败。"); } }}>交给 Blender（不渲染）</button>}</div>)}
        </article>)}
      </section>
      {busy && <p role="status">处理中；如出现审批卡片，请明确批准或拒绝。不会自动重试付费请求。</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  </div>;
}
