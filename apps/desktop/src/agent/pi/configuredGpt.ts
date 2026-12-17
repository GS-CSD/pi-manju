import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {isPrivateProviderHostname,normalizeProviderBaseUrl} from '@jarvis/runtime/videoStudio/providerHub';
import {discoverAgentHubModels} from '../../modelDiscovery';
import type {StudioGptConnection} from '../../videoStudioService';

export function createConfiguredGptReader(discover = discoverAgentHubModels) {
  // Scope cached IDs and in-flight lookups to the profile, endpoint and credential.
  let cached: { key: string; expires: number; result: Promise<string[] | undefined> } | undefined;
  function catalog(directory: string, baseUrl: string, apiKey: string) {
    const key = createHash('sha256').update(JSON.stringify([path.resolve(directory), baseUrl, apiKey])).digest('hex');
    if (cached?.key === key && cached.expires > Date.now()) return cached.result;
    const result = discover({baseUrl, apiKey}, {cindyCatalog:true}).then(rows => [...new Set(rows.map(row => row.id))]
      .filter(id => id.length > 0 && id.length <= 500 && !/[\u0000-\u001f\u007f]/u.test(id))).catch(() => undefined);
    cached = {key, expires: Date.now() + 60_000, result};
    return result;
  }

/** The compatibility file belongs only to the default desktop profile. Never
 * import credentials from another profile into an isolated Studio data directory. */
return async function readConfiguredGpt(directory:string,desktopRoot:string,selected?:string):Promise<StudioGptConnection|undefined>{
  const filename='.jarvis-model-config.json';
  const files=[path.join(directory,filename)];
  if(path.resolve(directory)===path.resolve(desktopRoot,'.jarvis-video-studio-preview'))files.push(path.join(desktopRoot,filename));
  for(const file of files){
    try{
      const config=JSON.parse(await readFile(file,'utf8'));
      const model=typeof config.model==='string'?config.model.trim():'';
      if(!/^(?:gpt[-.]|chatgpt[-.]|o[1-9](?:$|[-.]))[a-z0-9._-]*$/i.test(model)||typeof config.apiKey!=='string'||!config.apiKey.trim())return;
      const url=new URL(normalizeProviderBaseUrl(config.baseUrl??'https://api.openai.com/v1'));
      if(url.protocol!=='https:' || isPrivateProviderHostname(url.hostname))return;
      const endpoint=url.pathname.replace(/\/+$/,'');
      const responses=endpoint.endsWith('/responses')||(!endpoint.endsWith('/chat/completions')&&url.origin==='https://api.openai.com'&&model.startsWith('gpt-5'));
      url.pathname=/\/(?:responses|chat\/completions)$/.test(endpoint)?endpoint.replace(/\/(?:responses|chat\/completions)$/,''):endpoint.endsWith('/v1')?endpoint:endpoint+'/v1';
      const baseUrl=url.href.replace(/\/+$/,'');
      const provider='studio-config-'+createHash('sha256').update(baseUrl).digest('hex').slice(0,20);
      const ids = await catalog(directory, baseUrl, config.apiKey.trim());
      const models = ids === undefined ? [model] : ids.includes(model) ? [model, ...ids.filter(id => id !== model)] : ids;
      return {provider,name:ids === undefined ? 'GPT · 目录读取失败，使用已保存型号' : 'GPT · 模型配置',baseUrl,api:responses?'openai-responses':'openai-completions',models,
        ...(selected===provider?{apiKey:config.apiKey.trim()}:{})};
    }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')return;}
  }
};
}

export const readConfiguredGpt = createConfiguredGptReader();
