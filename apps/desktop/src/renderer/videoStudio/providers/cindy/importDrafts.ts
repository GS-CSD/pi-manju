export type ImportDraft={name:string;url:string;protocol?:'openai-completions'|'openai-responses'|'anthropic-messages'};
type Row=Record<string,unknown>;
function record(value:unknown):Row {
  return value && typeof value==='object' && !Array.isArray(value) ? value as Row : {};
}
function candidates(value:unknown):Array<[string,unknown]> {
  return Array.isArray(value)?value.map(item=>['',item]):Object.entries(record(value));
}
function parseEndpoint(name:unknown, value:Row):ImportDraft|undefined {
  const raw=value.baseUrl??value.baseURL??value.base_url;
  if(typeof raw!=='string'||raw.length>2048)return;
  let url:URL;
  try{url=new URL(raw);}catch{return;}
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||
    (url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))))return;
  const label=typeof name==='string'&&name.trim()?name.trim().slice(0,100):url.hostname;
  const wire=value.protocol??value.wire_api??value.agentProtocol;
  const protocol=wire==='openai-responses'||wire==='responses'?'openai-responses'
    :wire==='anthropic-messages'?'anthropic-messages':wire==='openai-chat'||wire==='openai-completions'?'openai-completions':undefined;
  if(wire!==undefined&&!protocol)return;
  return {name:label,url:url.href.replace(/\/$/,''),...(protocol&&{protocol})};
}

/** Parse public connection fields only. Never spread unknown config, keys, env or headers into Studio. */
export function readConnectionDrafts(value:unknown):ImportDraft[]{
  const obj=record(value);
  const group=obj.providers??obj.connections??obj.provider??obj.model_providers;
  const entries:Array<[string,unknown]>=group!==undefined ? candidates(group) :
    Array.isArray(value)||!['baseUrl','baseURL','base_url','runtimes','endpoints','env','config'].some(k=>k in obj)
      ? candidates(value):[['',value]];
  const result=new Map<string,ImportDraft>();
  for(const [key,item] of entries.slice(0,100)){
    const row=record(item),name=row.name??key;
    const config=record(row.config),env=record(row.env);
    const endpoints=[row,config,record(row.options),
      ...candidates(row.runtimes??config.runtimes).map(([,v])=>record(v)),
      ...candidates(row.endpoints??config.endpoints).map(([,v])=>record(v)),
      {baseUrl:env.ANTHROPIC_BASE_URL,protocol:'anthropic-messages'},
      {baseUrl:env.OPENAI_BASE_URL,protocol:'openai-responses'}];
    for(const endpoint of endpoints){
      const d=parseEndpoint(name||config.name,endpoint);
      if(d)result.set(JSON.stringify(d),d);
      if(result.size>=100)return [...result.values()];
    }
  }
  return [...result.values()];
}

// Only accept simple quoted values in Codex's model_providers.* blocks.
export function readCodexToml(source:string){
  const providers:Row[]=[];
  let row:Row|undefined;
  for (const line of source.split(/\r?\n/)){
    if(line.trim().startsWith('[')) {
      const group=line.match(/^\s*\[model_providers\.([\w-]+)\]\s*(?:#.*)?$/);
      row=group?{name:group[1]}:undefined;
      if(row)providers.push(row);
    }else if(row){
      const pair=line.match(/^\s*(name|wire_api|base_url)\s*=\s*(["'])([^"'\\]*)\2\s*(?:#.*)?$/);
      if(pair)row[pair[1]]=pair[3];
    }
  }
  return readConnectionDrafts(providers);
}
