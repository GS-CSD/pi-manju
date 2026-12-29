import {request} from 'node:https';
import {resolve4} from 'node:dns/promises';
import {BlockList} from 'node:net';
const denied=new BlockList();
for(const [ip,bits]of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['192.0.0.0',24],['192.0.2.0',24],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]as const)denied.addSubnet(ip,bits);
export function ambientAssetUrl(raw:string){
 const u=new URL(raw);
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)throw Error('ACG_URL_DENIED');
 const api=u.hostname==='ambientcg.com'&&u.pathname==='/api/v2/full_json';
 const docs=u.hostname==='docs.ambientcg.com'&&['/license/','/api/'].includes(u.pathname)&&!u.search;
 const archive=u.hostname==='ambientcg.com'&&u.pathname==='/get'&&/^\?file=[A-Za-z0-9]+_2K-JPG\.zip$/.test(u.search);
 const cdn=u.hostname==='acg-download.struffelproductions.com'&&/^\/file\/ambientCG-Web\/download\/[A-Za-z0-9_]+\/[A-Za-z0-9]+_2K-JPG\.zip$/.test(u.pathname)&&!u.search;
 if(!api&&!docs&&!archive&&!cdn)throw Error('ACG_URL_DENIED');return u;
}
/** One documented download redirect only; all hops are public-IP pinned, no cookies or auth. */
export async function ambientAssetBytes(raw:string,limit:number,signal?:AbortSignal):Promise<Buffer>{
 const original=ambientAssetUrl(raw);
 async function one(u:URL,redirected=false):Promise<Buffer>{
  signal?.throwIfAborted();const ips=await resolve4(u.hostname);signal?.throwIfAborted();
  if(!ips.length||ips.some(ip=>denied.check(ip)))throw Error('ACG_DNS_DENIED');
  const response=await new Promise<Buffer|string>((resolve,reject)=>{
   let finished=false;const timer=setTimeout(()=>q.destroy(Error('timeout')),45000);
   const done=(error?:Error,value?:Buffer|string)=>{if(finished)return;finished=true;clearTimeout(timer);error?reject(error):resolve(value!);};
   const q=request(u,{agent:false,family:4,signal,lookup:(_h,_o,cb)=>cb(null,ips[0],4),headers:{'User-Agent':'CindyStudioAssetAgent/1.0 (https://github.com/makecindy/cindy; local CC0 acquisition)','Accept-Encoding':'identity'}},r=>{
    if(r.statusCode===302&&r.headers.location){r.resume();if(redirected||u.hostname!=='ambientcg.com'||u.pathname!=='/get'){done(Error('ACG_REDIRECT_DENIED'));return;}try{const target=ambientAssetUrl(r.headers.location);if(target.hostname!=='acg-download.struffelproductions.com'||target.pathname.split('/').at(-1)!==u.searchParams.get('file')){done(Error('ACG_REDIRECT_DENIED'));return;}done(undefined,target.href);}catch{done(Error('ACG_REDIRECT_DENIED'));}return;}
    if(r.statusCode!==200||r.headers.location||r.headers['content-encoding']&&r.headers['content-encoding']!=='identity'||Number(r.headers['content-length'])>limit){r.destroy();done(Error(r.statusCode===429?'ACG_RATE_LIMITED':'ACG_HTTP_REJECTED'));return;}
    let n=0;const chunks:Buffer[]=[];r.on('data',(b:Buffer)=>{n+=b.length;if(n>limit){q.destroy();done(Error('ACG_SIZE_BUDGET'));return;}chunks.push(b);});r.on('end',()=>done(undefined,Buffer.concat(chunks)));r.on('error',()=>done(Error('ACG_INTERRUPTED')));
   });q.on('error',()=>done(Error(signal?.aborted?'ACG_CANCELLED':'ACG_NETWORK_FAILED')));q.end();
  });return typeof response==='string'?one(ambientAssetUrl(response),true):response;
 }
 return one(original);
}
