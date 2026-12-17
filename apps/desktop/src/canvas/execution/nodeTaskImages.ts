import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VideoStudioJob } from '@jarvis/runtime/videoStudio/jobs';
import { validateGatewayCameraPng } from '../scene/blenderGatewayPng';

const fail = (): never => { throw Error('NODE_AGENT_TASK_IMAGE_REVIEW_REQUIRED'); };
/** No remote fetch, arbitrary file read, resize, format substitution or silently dropped outputs. */
export async function captureNodeTaskImages(directory: string, job: VideoStudioJob): Promise<string[]> {
  if (job.status !== 'succeeded' || !job.outputs.length || job.outputs.length > 3) return fail();
  if (![job.projectId, job.id].every(id => /^[A-Za-z0-9][\w.-]{0,199}$/.test(id) && id !== '.' && id !== '..')) return fail();
  const root = path.resolve(directory), jobRoot = path.join(root, job.projectId, job.id);
  let cursor = path.parse(jobRoot).root;
  for (const part of jobRoot.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, part); const stat = await lstat(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(cursor) !== cursor) return fail();
  }
  const images: string[] = [];
  for (const output of job.outputs) {
    if (!output.uri.startsWith('file:') || !output.checksum || !/^[a-f0-9]{64}$/.test(output.checksum)) return fail();
    const url = new URL(output.uri);
    if (url.hostname || url.search || url.hash) return fail();
    const file = fileURLToPath(url);
    if (path.dirname(file) !== jobRoot || !/\.(?:png|jpe?g)$/.test(file)) return fail();
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const before = await handle.stat();
      // Native tool image budget; larger results require the original media review UI.
      if (!before.isFile() || before.nlink !== 1 || before.size < 20 || before.size > 314_900) return fail();
      const bytes = Buffer.alloc(before.size + 1), read = await handle.read(bytes, 0, bytes.length, 0);
      if (read.bytesRead !== before.size) return fail();
      const data = bytes.subarray(0, before.size), after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs || after.nlink !== 1 || await realpath(jobRoot) !== jobRoot || createHash('sha256').update(data).digest('hex') !== output.checksum) return fail();
      let mime: string;
      if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
        validateGatewayCameraPng(data, { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }); mime = 'image/png';
      } else {
        if (data[0] !== 255 || data[1] !== 216 || data[data.length - 2] !== 255 || data[data.length - 1] !== 217) return fail();
        let sizeFound = false;
        for (let at = 2; at + 9 < data.length;) {
          if (data[at] !== 255) return fail();
          const marker = data[at + 1], length = data.readUInt16BE(at + 2);
          if (length < 2 || at + length + 2 > data.length) return fail();
          if ([192, 193, 194].includes(marker)) {
            const height = data.readUInt16BE(at + 5), width = data.readUInt16BE(at + 7);
            if (!width || !height || width > 8192 || height > 8192 || width * height > 16_777_216) return fail();
            sizeFound = true; break;
          }
          at += length + 2;
        }
        if (!sizeFound) return fail(); mime = 'image/jpeg';
      }
      images.push(`data:${mime};base64,${data.toString('base64')}`);
    } finally { await handle.close(); }
  }
  return images;
}
