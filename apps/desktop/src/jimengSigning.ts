import SignerModule from '@volcengine/openapi/lib/base/sign.js';
import { z } from 'zod';
import type { VideoStudioJobRunnerDependencies } from '@jarvis/runtime/videoStudio/jobs';
import type { SecretStore } from './videoStudioSecrets';
const Signer = typeof SignerModule === 'function' ? SignerModule : (SignerModule as unknown as { default: typeof SignerModule }).default;
const credentialsSchema = z.object({ accessKeyId: z.string().trim().min(1).max(1000), secretKey: z.string().trim().min(1).max(1000) }).strict();
export function serializeJimengCredentials(accessKeyId: unknown, secretKey: unknown): string {
  try { return JSON.stringify(credentialsSchema.parse({ accessKeyId, secretKey })); }
  catch { throw Error('请同时填写有效的火山引擎 Access Key 和 Secret Key。'); }
}
export function createJimengSigner(secrets: SecretStore): NonNullable<VideoStudioJobRunnerDependencies['signRequest']> {
  return async ({ connection, operation, url, headers, body, signal }) => {
    signal.throwIfAborted();
    if (url.origin !== 'https://visual.volcengineapi.com' || url.pathname !== '/' || !['CVSync2AsyncSubmitTask','CVSync2AsyncGetResult'].includes(url.searchParams.get('Action') ?? '')
      || url.searchParams.get('Version') !== '2022-08-31' || !operation.requestAdapter?.startsWith('jimeng-') || typeof body !== 'string') throw Error('即梦签名仅支持官方视觉接口。');
    const secret = connection.secretRef && await secrets.get(connection.secretRef);
    let credentials;
    try { credentials = credentialsSchema.parse(JSON.parse(secret || '')); } catch { throw Error('即梦 AK/SK 未配置或格式无效。'); }
    const values: Record<string,string> = {}; headers.forEach((value,key) => { if(key.toLowerCase() !== 'authorization')values[key]=value; }); values.host = url.host;
    const params = Object.fromEntries(url.searchParams);
    const request = { region: 'cn-north-1', method: operation.method, pathname: url.pathname, params, headers: values, body };
    new Signer(request, 'cv').addAuthorization(credentials);
    signal.throwIfAborted(); return new Headers(request.headers);
  };
}
