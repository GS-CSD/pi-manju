import type { IncomingMessage, ServerResponse } from "node:http";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import path from "node:path";
export async function serveStudioLocalMedia(request: IncomingMessage, response: ServerResponse, outputs: string): Promise<void> {
  const match = /^\/api\/jarvis\/studio-media\/([\w-]+)\/([\w-]+)\/([\w-]+\.(?:mp4|wav|glb|blend|png|jpg))$/.exec(request.url ?? "");
  const host = request.headers.host ?? "";
  if (!match || !["GET", "HEAD"].includes(request.method ?? "")) { response.writeHead(400); response.end(); return; }
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host) || request.headers["sec-fetch-site"] === "cross-site" || request.headers.origin && request.headers.origin !== `http://${host}`) { response.writeHead(403); response.end(); return; }
  let pendingHandle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const root = await realpath(outputs);
    let directory = root;
    for (const segment of [match[1], match[2]]) {
      directory = path.join(directory, segment);
      const entry = await lstat(directory);
      if (entry.isSymbolicLink() || !entry.isDirectory() || await realpath(directory) !== directory) throw Error('unsafe media directory');
    }
    const file = path.join(directory, match[3]), info = await lstat(file);
    const limit = match[3].endsWith('.blend') ? 256 : /\.(png|jpg)$/.test(match[3]) ? 32 : 128;
    if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || !info.size || info.size > limit * 1024 * 1024 || await realpath(file) !== file) throw Error("invalid media");
    let start = 0, end = info.size - 1;
    const range = request.headers.range;
    if (range) {
      const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!parts || !parts[1] && !parts[2]) { response.writeHead(416, { "content-range": `bytes */${info.size}` }); response.end(); return; }
      if (parts[1]) { start = Number(parts[1]); if (parts[2]) end = Math.min(end, Number(parts[2])); }
      else start = Math.max(0, info.size - Number(parts[2]));
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) { response.writeHead(416, { "content-range": `bytes */${info.size}` }); response.end(); return; }
    }
    const handle = pendingHandle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const opened = await handle.stat();
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.nlink !== 1 || await realpath(directory) !== directory) { await handle.close(); throw Error('media changed'); }
    const mime = match[3].endsWith('.wav') ? 'audio/wav' : match[3].endsWith('.glb') ? 'model/gltf-binary' : match[3].endsWith('.blend') ? 'application/x-blender' : match[3].endsWith('.png') ? 'image/png' : match[3].endsWith('.jpg') ? 'image/jpeg' : 'video/mp4';
    response.writeHead(range ? 206 : 200, { "content-type": mime, ...(match[3].endsWith('.blend') ? {'content-disposition': `attachment; filename="${match[3]}"`} : {}), "content-length": end - start + 1, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", ...(range ? { "content-range": `bytes ${start}-${end}/${info.size}` } : {}) });
    if (request.method === "HEAD") { await handle.close(); response.end(); return; }
    const stream = handle.createReadStream({ start, end }); pendingHandle = undefined; stream.on("error", () => response.destroy()); response.on("close", () => stream.destroy()); stream.pipe(response);
  } catch { await pendingHandle?.close().catch(() => {}); if (!response.headersSent) { response.writeHead(404); response.end(); } else response.destroy(); }
}
