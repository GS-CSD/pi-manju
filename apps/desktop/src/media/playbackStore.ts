import {createHash, randomUUID} from 'node:crypto';
import {lstat, mkdir, open, realpath, rename, rm} from 'node:fs/promises';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';
import {createPinnedProviderFetch} from '../../scripts/pinned-provider-fetch.mjs';

const limit = 128 * 1024 * 1024;
const types = {mp4:'video/mp4',wav:'audio/wav'} as const;
type Format = keyof typeof types;
const validProject = /^[\w-]{1,160}$/;

export async function writePlayback(outputs:string, projectId:string, format:Format,
  stream:AsyncIterable<Uint8Array>, expected?:string) {
  if (!validProject.test(projectId)) throw Error('Invalid project');
  await mkdir(outputs,{recursive:true});
  let directory=await realpath(outputs);
  for(const part of [projectId,'playback']){
    directory=path.join(directory,part);
    await mkdir(directory,{mode:0o700}).catch(error=>{if(error.code!=='EEXIST')throw error;});
    if(!(await lstat(directory)).isDirectory() || await realpath(directory)!==directory) throw Error('Invalid media directory');
  }
  const tmp=path.join(directory,randomUUID()+'.tmp');
  const handle=await open(tmp,'wx+',0o600);
  const hash=createHash('sha256');
  let size=0;
  try {
    try {
      for await (const part of stream) {
        size+=part.byteLength;
        if(size>limit)throw Error('Playback file too large');
        hash.update(part);
        await handle.writeFile(part);
      }
      const start=Buffer.alloc(12);
      await handle.read(start,0,12,0);
      const valid=format==='mp4'?start.toString('ascii',4,8)==='ftyp':
        start.toString('ascii',0,4)==='RIFF' && start.toString('ascii',8,12)==='WAVE';
      if(size<32 || !valid)throw Error('Invalid playback file');
    }finally{await handle.close();}
    const checksum=hash.digest('hex');
    if(expected && checksum!==expected)throw Error('Playback checksum changed');
    const name=checksum+'.'+format;
    await rename(tmp,path.join(directory,name));
    return '/api/jarvis/studio-media/'+projectId+'/playback/'+name;
  }finally{await rm(tmp,{force:true}).catch(()=>undefined);}
}

export async function storeBrowserPlayback(request:IncomingMessage,response:ServerResponse,outputs:string,expectedHost:string){
  const headers=request.headers;
  if(request.method!=='POST'||headers.host!==expectedHost||headers.origin!=='http://'+expectedHost||
    headers['x-jarvis-studio']!=='1'||headers['sec-fetch-site'] && headers['sec-fetch-site']!=='same-origin'){
    response.writeHead(403);response.end();return;
  }
  const match=/^\/api\/jarvis\/studio-media\/([\w-]{1,160})\/playback\/([a-f0-9]{64})\.(mp4|wav)$/.exec(request.url??'');
  const format=match?.[3] as Format;
  if(!match||headers['content-type']!==types[format]){response.writeHead(400);response.end();return;}
  if(Number(headers['content-length'])>limit){response.writeHead(413);response.end();return;}
  try{
    await writePlayback(outputs,match[1],format,request,match[2]);
    response.writeHead(204);response.end();
  }catch{response.writeHead(400);response.end();}
}

// Only a completed provider job supplies this URL. Never forward credentials or
// follow redirects. A failed cache write leaves the provider receipt intact.
const fetchMedia=createPinnedProviderFetch({publicMedia:true});
export async function cacheVideoOutput(outputs:string,projectId:string,uri:string){
  const response=await fetchMedia(uri,{signal:AbortSignal.timeout(30000),redirect:'error'});
  if(response.status!==200||!response.body||Number(response.headers.get('content-length'))>limit){
    await response.body?.cancel();throw Error('Cannot cache this video');
  }
  return writePlayback(outputs,projectId,'mp4',response.body as unknown as AsyncIterable<Uint8Array>);
}
