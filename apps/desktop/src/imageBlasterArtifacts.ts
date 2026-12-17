import { request } from "node:https";
import { resolve4 } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { mkdir, realpath, writeFile, rename, rm } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateSelfContainedGlb } from "./glbValidation";
import type { ImageBlasterArtifact, StudioAsset } from "@jarvis/runtime/videoStudio/browser";

export type RemoteBlasterArtifact = { format: "png" | "glb" | "spz" | "mp3"; url: string };
const MAX_BYTES = 64 * 1024 * 1024;
const denied = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) denied.addSubnet(network, prefix, "ipv4");

export function validateBlasterArtifactUrl(value: string, allowedHosts: readonly string[]): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || isIP(url.hostname) || !allowedHosts.includes(url.hostname)) throw new Error("Image Blaster artifact host is not approved.");
  return url;
}

/** HTTPS with public IPv4 DNS pinning, no redirects, cookies or authorization headers. */
export async function downloadBlasterBytes(url: URL, signal?: AbortSignal): Promise<Buffer> {
  if (signal?.aborted) throw new Error("Image Blaster download cancelled.");
  const addresses = await resolve4(url.hostname);
  if (!addresses.length || addresses.some(address => !isIP(address) || denied.check(address, "ipv4"))) throw new Error("Image Blaster download resolved to a non-public address.");
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const req = request(url, {
      method: "GET", agent: false, family: 4, signal,
      // DNS cannot change between validation and connection. TLS still verifies hostname.
      lookup: (_hostname, _options, callback) => callback(null, addresses[0], 4),
      headers: { Accept: "application/octet-stream", "Accept-Encoding": "identity" }
    }, response => {
      if (response.statusCode !== 200 || Number(response.headers["content-length"] ?? 0) > MAX_BYTES || response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") {
        response.destroy(); req.destroy(new Error("download rejected")); return;
      }
      const chunks: Buffer[] = []; let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) req.destroy(new Error("download too large"));
        else chunks.push(chunk);
      });
      response.on("error", () => req.destroy(new Error("download interrupted")));
      response.on("end", () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
    });
    req.on("error", () => { clearTimeout(timer); reject(new Error("Image Blaster download failed or cancelled.")); });
    timer = setTimeout(() => req.destroy(new Error("download timeout")), 30000);
    req.end();
  });
}

export function validateBlasterArtifact(bytes: Buffer, format: RemoteBlasterArtifact["format"]) {
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error("Invalid Image Blaster artifact size.");
  if (format === "glb") { validateSelfContainedGlb(bytes); return; }
  if (format === "png") {
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) || bytes.toString("ascii", 12, 16) !== "IHDR" || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20) || bytes.readUInt32BE(16) > 16384 || bytes.readUInt32BE(20) > 16384) throw new Error("Invalid Image Blaster PNG header.");
    return;
  }
  if (format === "mp3") {
    if (bytes.length < 4 || !(bytes.toString("ascii", 0, 3) === "ID3" || bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) throw new Error("Invalid Image Blaster MP3 header.");
    return;
  }
  const raw = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes, { maxOutputLength: MAX_BYTES }) : bytes;
  if (raw.length < 16 || raw.toString("ascii", 0, 4) !== "NGSP") throw new Error("Invalid Image Blaster SPZ header.");
}

/** Private output root, generated names, bounded downloads and atomic publication.
 * transport injection is for trusted host tests only, never renderer input.
 */
export function createImageBlasterArtifactStore(options: { root: string; allowedHosts: readonly string[]; transport?: typeof downloadBlasterBytes }) {
  const hosts = [...options.allowedHosts];
  async function projectRoot(projectId: string) {
    if (!/^[\w-]+$/.test(projectId)) throw new Error("Invalid Image Blaster project ID.");
    await mkdir(options.root, { recursive: true, mode: 0o700 });
    const root = await realpath(options.root);
    const directory = path.join(root, projectId);
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
    if (await realpath(directory) !== directory) throw new Error("Image Blaster output directory is a symlink.");
    return directory;
  }
  return {
    async importPng(projectId: string, bytes: Buffer): Promise<StudioAsset> {
      if (bytes.length > 512 * 1024) throw new Error("Image Blaster source PNG exceeds 512 KiB.");
      validateBlasterArtifact(bytes, "png");
      const root = await projectRoot(projectId);
      const id = `blast_source_${randomUUID()}`;
      const directory = path.join(root, id);
      await mkdir(directory, { mode: 0o700 });
      const file = path.join(directory, "source.png");
      try { await writeFile(file, bytes, { mode: 0o600, flag: "wx" }); }
      catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
      return { id, kind: "image", name: "Image Blaster 源图", uri: pathToFileURL(file).href, checksum: createHash("sha256").update(bytes).digest("hex"), mimeType: "image/png", createdAt: new Date().toISOString(), provenance: { source: "upload", parentAssetIds: [] } };
    },
    async download(projectId: string, jobId: string, stepId: string, artifacts: RemoteBlasterArtifact[], signal?: AbortSignal): Promise<(ImageBlasterArtifact & { checksum: string })[]> {
      if (!/^[\w-]+$/.test(projectId) || !/^blast_[a-f0-9-]+$/.test(jobId) || !artifacts.length || artifacts.length > 20) throw new Error("Invalid Image Blaster download request.");
      // Validate the entire batch before downloading any file.
      const urls = artifacts.map(artifact => validateBlasterArtifactUrl(artifact.url, hosts));
      const projectDirectory = await projectRoot(projectId);
      // A fresh staging directory per attempt avoids following preexisting job symlinks.
      const staging = path.join(projectDirectory, `${jobId}_${randomUUID()}`);
      await mkdir(staging, { mode: 0o700 });
      const outputs: (ImageBlasterArtifact & { checksum: string })[] = [];
      try {
        for (let index = 0; index < artifacts.length; index++) {
          if (signal?.aborted) throw new Error("Image Blaster download cancelled.");
          const artifact = artifacts[index];
          const bytes = await (options.transport ?? downloadBlasterBytes)(urls[index], signal);
          validateBlasterArtifact(bytes, artifact.format);
          const localPath = path.join(staging, `${index}.${artifact.format}`);
          await writeFile(`${localPath}.part`, bytes, { mode: 0o600, flag: "wx" });
          await rename(`${localPath}.part`, localPath);
          outputs.push({ stepId, format: artifact.format, localPath, checksum: createHash("sha256").update(bytes).digest("hex") });
        }
        if (signal?.aborted) throw new Error("Image Blaster download cancelled.");
        return outputs;
      } catch (error) { await rm(staging, { recursive: true, force: true }); throw error; }
    }
  };
}
