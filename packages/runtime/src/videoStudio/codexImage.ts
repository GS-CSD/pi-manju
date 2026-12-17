import {PROVIDER_CONNECTION_SCHEMA_VERSION,PROVIDER_MANIFEST_SCHEMA_VERSION, type ProviderConnection, type ProviderManifest, type DiscoveredModel} from './providerModel';

// Reserved, host-resolved identity. No API key, endpoint override or automatic account pooling.
export const codexImagePrefix='codex-image-';
export const codexImageId='studio-codex-image';
export const codexImageOperation='codex.image';
export function codexAccount(id:string) {
  return /^studio-chatgpt(?:-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})?$/.test(id);
}
export function codexImageProvider(connectionId:string, modelId:string){
  if(!connectionId.startsWith(codexImagePrefix)||!codexAccount(connectionId.slice(codexImagePrefix.length))||!modelId||modelId==='codex-auto-review')throw Error('请选择已连接的 Codex 账号与模型。');
  // The URL is only a non-routable schema identity. The runner dispatches to the native worker.
  const origin='https://studio-codex.invalid';
  const connection:ProviderConnection={id:connectionId,name:'Codex Image',schemaVersion:PROVIDER_CONNECTION_SCHEMA_VERSION,
    baseUrl:origin,manifestId:codexImageId,approvedOrigins:[origin],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},discoveryMode:'manual'};
  const manifest:ProviderManifest={schemaVersion:PROVIDER_MANIFEST_SCHEMA_VERSION,id:codexImageId,title:'Codex Image',version:1,
    status:'approved',metadataCapabilityMaps:[],capabilityRules:[],operations:{
      [codexImageOperation]:{id:codexImageOperation,capability:'image.generate',method:'POST',path:'image',requestKind:'json',responseKind:'json',
        requestFields:[{targetPath:'prompt',source:{kind:'variable',path:'prompt'},required:true}],jobMapping:{outputPaths:[]}}
    }};
  const model:DiscoveredModel={connectionId,remoteId:modelId,displayName:modelId,rawMetadata:{},discoveredAt:'1970-01-01T00:00:00Z',
    capabilities:[{id:'image.generate',verified:true,source:'manifest',operationId:codexImageOperation}]};
  return {connection,manifest,model};
}
