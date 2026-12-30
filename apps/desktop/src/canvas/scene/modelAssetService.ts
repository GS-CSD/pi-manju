import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { assetBytes, allowedAssetUrl, safeAssetDirectory } from './assetAgentService';
import { assetJpeg } from './assetJpeg';
import {subjectMentions,subjectMatches} from './modelSubjects';
import { decodeModelGltf, modelRelativeFile, parseModelGltf } from './modelGltf';

const idSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_]{0,99}$/);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const MiB = 1024 * 1024;
const fileSchema = z.object({ filename: z.string().max(200), bytes: z.number().int().positive().max(32 * MiB), sha256: z.string().regex(/^[a-f0-9]{64}$/), providerMd5: z.string().regex(/^[a-f0-9]{32}$/), sourceUrl: z.string().max(1000) }).strict();
const recordSchema = z.object({ version: z.literal(1), key: z.string(), assetId: idSchema, format: z.literal('gltf'), resolution: z.literal('2k'),
  name: z.string().min(1).max(300), authors: z.array(z.string().max(200)).max(32), sourceUrl: z.string(), license: z.literal('CC0-1.0'),
  files: z.array(fileSchema).min(2).max(34), createdAt: z.string(), licenseProof: z.object({ infoSha256: z.string().regex(/^[a-f0-9]{64}$/), licenseSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
}).strict();
export type ModelAssetRecord = z.infer<typeof recordSchema>;
const aliases: Record<string, string> = { '椅子': 'chair', '扶手椅': 'armchair', '凳子': 'stool', '桌子': 'table', '书桌': 'desk', '相机': 'camera', '照相机': 'camera', '石头': 'rock', '岩石': 'rock', '花瓶': 'vase', '木桶': 'barrel', '沙发': 'sofa', '长椅': 'bench', '灯笼': 'lantern', '雕像': 'statue', '植物': 'plant', '盆栽': 'potted plant', '箱子': 'crate', '茶壶': 'teapot', '水壶': 'kettle', '头骨': 'skull', '南瓜': 'pumpkin', '面包': 'bread', '工具': 'tool', '帽子': 'hat', '鞋子': 'shoe', '背包': 'backpack', '皮包': 'bag', '树桩': 'stump', '蘑菇': 'mushroom' };
const ignored = new Set('a an the make create render model realistic cc0 please on in at with and of to is one show scene background studio floating float rotate rotation turntable ground neutral dark light small large original editable view angle around me for it'.split(' '));
/** Local lexical intent, not a language/vision model. Does not manufacture geometry. */
export function modelIntentWords(request: string) {
  const words: string[] = request.toLowerCase().match(/[a-z][a-z0-9-]{2,40}/g) ?? [];
  for(const kind of subjectMentions(request)) words.push(kind);
  for (const [term, word] of Object.entries(aliases)) if (request.includes(term)) words.push(...word.split(' '));
  return [...new Set(words.filter(w => !ignored.has(w)))].slice(0, 16);
}
function remoteFile(url: string, id: string) {
  const u = allowedAssetUrl(url);
  if (u.hostname !== 'dl.polyhaven.org' || u.search || !new RegExp(`^/file/ph-assets/Models/(?:gltf|jpg)/(?:1k|2k|4k|8k)/${id}/[A-Za-z0-9_.-]+\\.(?:gltf|bin|jpg)$`).test(u.pathname)) throw Error('MODEL_URL_DENIED');
  return u.href;
}
export function createModelAssetService(directory: string, fetchBytes = assetBytes) {
  let catalogue: Record<string, any> | undefined, queue: Promise<unknown> = Promise.resolve(), requests = 0;
  const fetch = async (url: string, max: number, signal?: AbortSignal) => { signal?.throwIfAborted(); if (++requests > 100) throw Error('MODEL_REQUEST_BUDGET'); return fetchBytes(url, max, signal); };
  const read = async (dir: string, filename: string, max: number) => {
    const p = path.join(dir, filename), stat = await lstat(p);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > max) throw Error('MODEL_UNSAFE_FILE');
    return readFile(p);
  };
  function license(infoRaw: Buffer, licenseRaw: Buffer) {
    const info = JSON.parse(infoRaw.toString('utf8')), policy = licenseRaw.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (info.type !== 2 || !info.files_hash || typeof info.name !== 'string' || !info.authors || !/Our assets are all licensed as\s*CC0/.test(policy) || !policy.includes('original work of Poly Haven')) throw Error('MODEL_LICENSE_UNPROVEN');
    return info;
  }
  async function resolve(key: string) {
    const match = /^phm_([A-Za-z0-9][A-Za-z0-9_]{0,99})_2k$/.exec(key); if (!match) throw Error('MODEL_KEY_INVALID');
    const dir = await safeAssetDirectory(path.join(directory, 'cache', key), false);
    const record = recordSchema.parse(JSON.parse((await read(dir, 'manifest.json', 128000)).toString('utf8')));
    if (record.key !== key || record.assetId !== match[1] || record.sourceUrl !== `https://polyhaven.com/a/${record.assetId}`) throw Error('MODEL_CACHE_ID');
    const infoRaw = await read(dir, 'asset-info.json', 128000), licenseRaw = await read(dir, 'license.html', 256000);
    if (sha(infoRaw) !== record.licenseProof.infoSha256 || sha(licenseRaw) !== record.licenseProof.licenseSha256) throw Error('MODEL_LICENSE_CHANGED');
    const info = license(infoRaw, licenseRaw);
    if (record.name !== info.name || JSON.stringify(record.authors) !== JSON.stringify(Object.keys(info.authors))) throw Error('MODEL_CACHE_ID');
    const files = new Map<string, Buffer>(); let bytes = 0;
    for (const f of record.files) {
      if (f.filename !== 'model.gltf') modelRelativeFile(f.filename);
      remoteFile(f.sourceUrl, record.assetId);
      if (files.has(f.filename)) throw Error('MODEL_DUPLICATE_FILE');
      const b = await read(dir, f.filename, 32 * MiB); bytes += b.length;
      if (bytes > 64 * MiB || b.length !== f.bytes || sha(b) !== f.sha256 || createHash('md5').update(b).digest('hex') !== f.providerMd5) throw Error('MODEL_CACHE_CHANGED');
      if (f.filename.endsWith('.jpg')) assetJpeg(b, 2048);
      files.set(f.filename, b);
    }
    const raw = files.get('model.gltf'); if (!raw) throw Error('MODEL_FILE_MISSING');
    return { record, directory: dir, decoded: decodeModelGltf(raw, files) };
  }
  async function search(request: string, online: boolean, signal?: AbortSignal) {
    const words = modelIntentWords(request); if (!words.length) throw Error('MODEL_INTENT_UNSUPPORTED');
    await safeAssetDirectory(directory);
    if (!catalogue) { try { catalogue = JSON.parse((await read(directory, 'catalogue.json', 4 * MiB)).toString('utf8')); } catch { /* No trusted downloaded catalogue yet. */ } }
    if (!catalogue && online) {
      const guide = await fetch('https://polyhaven.com/llms.txt', 128000, signal);
      if (!guide.toString().includes('No key and no signup')) throw Error('MODEL_RULES_UNVERIFIED');
      const raw = await fetch('https://api.polyhaven.com/assets?type=models', 4 * MiB, signal);
      catalogue = JSON.parse(raw.toString('utf8')); await writeFile(path.join(directory, 'catalogue.json'), raw, { flag: 'w' });
    }
    const candidates = Object.entries(catalogue ?? {}).flatMap(([id, a]) => {
      if (!idSchema.safeParse(id).success || a.type !== 2 || typeof a.name !== 'string') return [];
      const text = [a.name, id.replace(/_/g, ' '), ...(Array.isArray(a.tags) ? a.tags : []), ...(Array.isArray(a.categories) ? a.categories : [])].join(' ').toLowerCase();
      const subjects=subjectMentions(request);
      if(subjects.length&&!subjects.some(kind=>subjectMatches(kind,text)))return [];
      if(subjects.includes('person')&&!subjectMatches('person',a.name+' '+id.replace(/_/g,' ')))return [];
      const tokens=new Set(text.match(/[a-z0-9]+/g)??[]),nameTokens=new Set(a.name.toLowerCase().match(/[a-z0-9]+/g)??[]);
      const score = words.reduce((n, word) => n + (tokens.has(word) ? nameTokens.has(word) ? 6 : 2 : 0), 0);
      return score ? [{ id, name: a.name as string, score, sourceUrl: `https://polyhaven.com/a/${id}` }] : [];
    }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, 8);
    return { words, candidates, source: online ? 'public-model-catalogue' : 'offline-catalogue', interpretation: 'local-lexical-matching-not-language-model' };
  }
  async function acquire(assetId: string, online: boolean, signal?: AbortSignal) {
    idSchema.parse(assetId); const key = `phm_${assetId}_2k`;
    const run = async () => {
      signal?.throwIfAborted();
      try { const hit = await resolve(key); signal?.throwIfAborted(); return { ...hit, cacheHit: true }; } catch (error) { if (signal?.aborted || (error as NodeJS.ErrnoException).code!=='ENOENT') throw error; }
      if (!online) throw Error('MODEL_OFFLINE_CACHE_MISS');
      const infoRaw = await fetch(`https://api.polyhaven.com/info/${assetId}`, 128000, signal), licenseRaw = await fetch('https://polyhaven.com/license', 256000, signal), info = license(infoRaw, licenseRaw);
      const metadata = JSON.parse((await fetch(`https://api.polyhaven.com/files/${assetId}`, 2 * MiB, signal)).toString('utf8'));
      const gltf = metadata.gltf?.['2k']?.gltf;
      if (!gltf || typeof gltf.include !== 'object') throw Error('MODEL_GLTF_UNAVAILABLE');
      const declarations = [{ filename: 'model.gltf', value: gltf }, ...Object.entries(gltf.include).map(([filename, value]) => ({ filename: modelRelativeFile(filename), value: value as any }))];
      let total = 0;
      if (declarations.length > 34) throw Error('MODEL_FILE_BUDGET');
      for (const { filename, value: f } of declarations) {
        if (!Number.isSafeInteger(f.size) || f.size <= 0 || f.size > (filename === 'model.gltf' ? 2 : 32) * MiB || !/^[a-f0-9]{32}$/.test(f.md5)) throw Error('MODEL_SIZE_BUDGET');
        remoteFile(f.url, assetId); total += f.size;
      }
      if (total > 64 * MiB) throw Error('MODEL_SIZE_BUDGET');
      const cache = await safeAssetDirectory(path.join(directory, 'cache')); let used = 0;
      async function size(dir: string, depth = 0): Promise<void> { if (depth > 3) throw Error('MODEL_CACHE_DEPTH'); for (const entry of await readdir(dir, { withFileTypes: true })) { const p = path.join(dir, entry.name), s = await lstat(p); if (s.isSymbolicLink()) throw Error('MODEL_UNSAFE_CACHE'); if (s.isDirectory()) await size(p, depth + 1); else used += s.size; } }
      await size(cache); if (used + total > 512 * MiB) throw Error('MODEL_CACHE_BUDGET');
      const stage = await safeAssetDirectory(path.join(directory, 'staging', randomUUID()));
      try {
        const files = new Map<string, Buffer>(), entries: ModelAssetRecord['files'] = [];
        for (const { filename, value: f } of declarations) {
          signal?.throwIfAborted(); const bytes = await fetch(f.url, f.size, signal);
          if (bytes.length !== f.size || createHash('md5').update(bytes).digest('hex') !== f.md5) throw Error('MODEL_REMOTE_CHANGED');
          if (filename==='model.gltf') {
            const parsed=parseModelGltf(bytes);
            const dependencies=new Set([...parsed.buffers,...(parsed.images??[])].map(file=>file.uri));
            if(dependencies.size!==declarations.length-1||declarations.slice(1).some(file=>!dependencies.has(file.filename)))throw Error('MODEL_DEPENDENCY_MANIFEST');
          }
          if (filename.endsWith('.jpg')) assetJpeg(bytes, 2048);
          files.set(filename, bytes); entries.push({ filename, bytes: bytes.length, sha256: sha(bytes), providerMd5: f.md5, sourceUrl: f.url });
        }
        decodeModelGltf(files.get('model.gltf')!, files); // Validate everything before publishing cache or importing any bytes.
        for (const [filename, bytes] of files) { await safeAssetDirectory(path.dirname(path.join(stage, filename))); await writeFile(path.join(stage, filename), bytes, { flag: 'wx' }); }
        const record = recordSchema.parse({ version: 1, key, assetId, format: 'gltf', resolution: '2k', name: info.name, authors: Object.keys(info.authors), sourceUrl: `https://polyhaven.com/a/${assetId}`, license: 'CC0-1.0', files: entries, createdAt: new Date().toISOString(), licenseProof: { infoSha256: sha(infoRaw), licenseSha256: sha(licenseRaw) } });
        await writeFile(path.join(stage, 'asset-info.json'), infoRaw); await writeFile(path.join(stage, 'license.html'), licenseRaw); await writeFile(path.join(stage, 'manifest.json'), JSON.stringify(record, null, 2));
        signal?.throwIfAborted(); const dest = path.join(cache, key);
        try { await lstat(dest); throw Error('MODEL_CACHE_CONFLICT'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
        await rename(stage, dest); return { ...await resolve(key), cacheHit: false };
      } finally { await rm(stage, { force: true, recursive: true }); }
    };
    const result = queue.then(run); queue = result.catch(() => {}); return result;
  }
  return { search, acquire, resolve };
}
