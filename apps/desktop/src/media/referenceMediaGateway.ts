import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isPrivateProviderHostname } from '@jarvis/runtime/videoStudio/providerHub';

const route = /^\/api\/jarvis\/reference-media\/([\w-]+)\/(reference_images|reference_videos)\/([a-f0-9]{64}\.(png|jpeg|webp|mp4))$/;
export function publicMediaOrigin(value?: string): string | undefined {
  if (!value?.trim()) return undefined;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || isPrivateProviderHostname(url.hostname)) throw Error('JARVIS_PUBLIC_MEDIA_BASE_URL 必须是公网 HTTPS 源地址（不含路径、查询参数或凭据）。');
  return url.origin;
}
export function createReferenceMediaGateway(options: { directory: string; outputs: string; publicBaseUrl?: string; now?: () => number }) {
  const origin = publicMediaOrigin(options.publicBaseUrl), now = options.now ?? Date.now;
  let secret: Promise<Buffer> | undefined;
  function key(): Promise<Buffer> {
    secret ??= (async () => {
      const file = path.join(options.directory, 'public-media.key');
      await mkdir(options.directory, { recursive: true });
      try { await writeFile(file, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause; }
      const bytes = await readFile(file); if (bytes.length !== 32) throw Error('素材签名密钥无效。'); return bytes;
    })();
    return secret;
  }
  async function signature(pathname: string, expires: string): Promise<string> { return createHmac('sha256', await key()).update(`${pathname}\n${expires}`).digest('hex'); }
  return {
    origin,
    async url(localUri: string): Promise<string> {
      if (!origin) throw Error('未配置服务器公网素材地址。');
      const pathname = localUri.replace(/^\/api\/jarvis\/studio-(?:image|media)\//, '/api/jarvis/reference-media/');
      if (!route.test(pathname)) throw Error('无效的服务器素材地址。');
      const expires = String(Math.floor(now() / 1000) + 3600);
      return `${origin}${pathname}?expires=${expires}&signature=${await signature(pathname, expires)}`;
    },
    async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
      try {
        if (!origin || !['GET', 'HEAD'].includes(request.method ?? '')) throw Error('unavailable');
        const url = new URL(request.url ?? '/', origin), match = route.exec(url.pathname), expires = url.searchParams.get('expires') ?? '', provided = url.searchParams.get('signature') ?? '';
        if (!match || !/^\d{10}$/.test(expires) || Number(expires) <= Math.floor(now() / 1000) || Number(expires) > Math.floor(now() / 1000) + 3600 || !/^[a-f0-9]{64}$/.test(provided)) throw Error('invalid');
        if (!timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(await signature(url.pathname, expires), 'hex'))) throw Error('invalid');
        const root = await realpath(options.outputs), file = await realpath(path.join(root, match[1], match[2], match[3]));
        if (!file.startsWith(root + path.sep)) throw Error('outside root');
        const info = await stat(file); if (!info.isFile() || !info.size || info.size > 32 * 1024 * 1024) throw Error('invalid');
        response.writeHead(200, { 'Content-Type': match[4] === 'mp4' ? 'video/mp4' : `image/${match[4]}`, 'Content-Length': info.size, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        if (request.method === 'HEAD') { response.end(); return; }
        const stream = createReadStream(file); stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response);
      } catch { response.writeHead(404, { 'Cache-Control': 'no-store' }); response.end(); }
    }
  };
}
