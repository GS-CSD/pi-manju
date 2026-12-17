import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { parseVideoProject, validateStudioTimeline, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { LocalAssetFile } from "../localAssetStore";
import { MEDIA_BYTE_LIMIT, readStudioAssetFile } from "../studioMediaFiles";

const FORMAT = "jarvis.project-archive.v1";
const MAX_FILES = 500;
type ArchiveAsset = { id: string; path: string; size: number; sha256: string; mimeType: string };
type Manifest = { format: typeof FORMAT; project: VideoProject; assets: ArchiveAsset[] };
async function digest(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("");
}
function portable(project: VideoProject): VideoProject {
  const copy = structuredClone(project);
  copy.providerBindings = {};
  for (const node of copy.graph.nodes) { delete node.providerBinding; delete node.jobId; delete node.lastSuccessfulHash; node.approval = "required"; node.status = node.outputAssetIds.length ? "cached" : "draft"; }
  for (const asset of Object.values(copy.assetIndex)) {
    delete asset.localVideoUri;
    asset.uri = `archive:${asset.id}`;
    delete asset.provenance.sourceUrl;
    delete asset.provenance.providerConnectionId; delete asset.provenance.providerTaskId;
  }
  return copy;
}

export async function exportProjectArchive(project: VideoProject, signal: AbortSignal, progress: (message: string) => void): Promise<Blob> {
  const assets = Object.values(project.assetIndex);
  if (assets.length > MAX_FILES) throw new Error("当前备份最多支持 500 个素材。");
  const files: Record<string, Uint8Array> = {}; const records: ArchiveAsset[] = []; let total = 0;
  for (let index = 0; index < assets.length; index++) {
    signal.throwIfAborted(); const asset = assets[index]; progress(`打包素材 ${index + 1}/${assets.length}：${asset.name}`);
    const blob = await readStudioAssetFile(project.id, asset, signal);
    total += blob.size; if (total > MEDIA_BYTE_LIMIT) throw new Error("当前浏览器备份总大小上限 128 MB，请拆分项目。");
    const bytes = new Uint8Array(await blob.arrayBuffer()); const path = `media/${index}.bin`;
    files[path] = bytes;
    records.push({ id: asset.id, path, size: bytes.length, sha256: await digest(bytes), mimeType: blob.type || "application/octet-stream" });
  }
  signal.throwIfAborted();
  files["manifest.json"] = strToU8(JSON.stringify({ format: FORMAT, project: portable(project), assets: records } satisfies Manifest));
  if (files["manifest.json"].length > 4 * 1024 * 1024) throw new Error("项目描述超过 4 MB。");
  return new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
}

export async function importProjectArchive(bytes: Uint8Array, signal: AbortSignal): Promise<{ project: VideoProject; files: LocalAssetFile[] }> {
  signal.throwIfAborted();
  if (bytes.length > MEDIA_BYTE_LIMIT + 5 * 1024 * 1024) throw new Error("项目包超过大小限制。");
  let size = 0; const names = new Set<string>();
  const files = unzipSync(bytes, { filter(info) {
    if (info.name !== "manifest.json" && !/^media\/\d+\.bin$/.test(info.name)) throw new Error("项目包包含未知路径。");
    if (names.has(info.name) || names.size > MAX_FILES) throw new Error("项目包文件重复或数量超限。");
    names.add(info.name); size += info.originalSize;
    if (!Number.isFinite(size) || size > MEDIA_BYTE_LIMIT + 4 * 1024 * 1024 || (info.name === "manifest.json" && info.originalSize > 4 * 1024 * 1024)) throw new Error("项目包展开大小超限。");
    return true;
  } });
  if (!files["manifest.json"]) throw new Error("缺少项目清单。");
  const manifest = JSON.parse(strFromU8(files["manifest.json"])) as Manifest;
  if (manifest.format !== FORMAT || !Array.isArray(manifest.assets) || manifest.assets.length > MAX_FILES) throw new Error("不支持的项目包格式。");
  const project = portable(parseVideoProject(manifest.project));
  const validation = validateStudioTimeline(project); if (!validation.ok) throw new Error(`时间线校验失败：${validation.errors.join(" ")}`);
  if (manifest.assets.length !== Object.keys(project.assetIndex).length || names.size !== manifest.assets.length + 1) throw new Error("项目包素材数量不一致。");
  project.id = `project_${crypto.randomUUID()}`; project.headRevision = `revision_${crypto.randomUUID()}`; project.updatedAt = new Date().toISOString();
  const records: LocalAssetFile[] = []; const ids = new Set<string>(); const paths = new Set<string>();
  for (const entry of manifest.assets) {
    signal.throwIfAborted();
    if (!entry || typeof entry.id !== "string" || typeof entry.path !== "string" || !/^media\/\d+\.bin$/.test(entry.path) || ids.has(entry.id) || paths.has(entry.path) || !Object.hasOwn(project.assetIndex, entry.id)) throw new Error("无效或重复的素材引用。");
    ids.add(entry.id); paths.add(entry.path); const data = files[entry.path];
    if (!data || data.length !== entry.size || await digest(data) !== entry.sha256 || typeof entry.mimeType !== "string" || entry.mimeType.length > 200) throw new Error("素材损坏或校验和不匹配。");
    records.push({ projectId: project.id, assetId: entry.id, file: new Blob([data], { type: entry.mimeType }) });
    project.assetIndex[entry.id].uri = `blob:restore-${project.id}-${entry.id}`;
  }
  return { project, files: records };
}
