const MAX_MODEL_BYTES = 64 * 1024 * 1024;
/** Only self-contained GLB is accepted. No .blend, scripts, external textures or URLs. */
export function validateSelfContainedGlb(bytes: Buffer): void {
  if (bytes.length < 20 || bytes.length > MAX_MODEL_BYTES || bytes.toString("ascii", 0, 4) !== "glTF" || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length) throw new Error("只支持完整的 GLB 2.0 模型（最大 64 MB）。");
  const length = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a || length % 4 || length > bytes.length - 20) throw new Error("GLB JSON 数据无效。");
  const document = JSON.parse(bytes.toString("utf8", 20, 20 + length));
  if (document?.asset?.version !== "2.0") throw new Error("GLB 版本无效。");
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 64) throw new Error("GLB 数据嵌套过深。");
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "uri" && (typeof item !== "string" || !/^data:(image\/(png|jpeg|webp)|application\/octet-stream);base64,[A-Za-z0-9+/]*={0,2}$/.test(item))) throw new Error("GLB 必须内嵌全部资源，禁止外部文件和网络地址。");
      visit(item, depth + 1);
    }
  };
  visit(document);
}

