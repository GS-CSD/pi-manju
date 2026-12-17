import {codexAccount,codexImagePrefix,codexImageProvider,PROVIDER_PROFILE_SCHEMA_VERSION,type DiscoveredModel} from '@jarvis/runtime/videoStudio/browser';
import type {ProviderConnectionSummary} from '../../../videoStudioService';
import type {PiStudioModel} from '../../../agent/pi/agentService';

/** Derive selectable native routes from Studio's connected subscription catalog only. */
export function codexImageCatalog(catalog:PiStudioModel[] = []) {
  const providers=new Map<string,ProviderConnectionSummary>();
  const models:DiscoveredModel[]=[];
  for(const item of catalog){
    if(!codexAccount(item.provider) || !item.id || item.id==='codex-auto-review' ||
      !(item.engines?.includes('codex') ?? item.engine==='codex'))continue;
    const id=codexImagePrefix+item.provider;
    const {connection,model}=codexImageProvider(id,item.id);
    providers.set(id,{...connection,schemaVersion:PROVIDER_PROFILE_SCHEMA_VERSION,
      name:'Codex Image · '+(item.providerLabel || 'ChatGPT'),credentials:[]});
    models.push({...model,discoveredAt:new Date().toISOString(),displayName:'Codex Image · '+(item.name || item.id)});
  }
  return {providers:[...providers.values()],models};
}
