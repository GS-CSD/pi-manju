import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

export class EditError extends Error {}
export async function temporaryEdit<T>(run:(dir:string)=>Promise<T>){
  const dir=await mkdtemp(path.join(tmpdir(),'studio-edit-'));
  try{return await run(dir);}finally{await rm(dir,{recursive:true,force:true});}
}

export async function ffmpeg(dir:string,signal:AbortSignal,args:string[],limit=1024*1024){
  signal.throwIfAborted();
  const bin=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  return promisify(execFile)(bin,['-nostdin','-hide_banner','-nostats','-xerror','-filter_threads','2','-filter_complex_threads','2',...args],
    {cwd:dir,signal,encoding:'buffer',maxBuffer:limit,timeout:240000,killSignal:'SIGKILL',env:{PATH:process.env.PATH}});
}

// Never let a user filename, playlist, protocol or embedded external reference
// choose an input. The caller has staged bytes under a generated relative name.
export function mediaInput(file:string,format:string){
  return ['-protocol_whitelist','file','-threads','1','-f',format,...(format==='mov'?['-enable_drefs','0','-use_absolute_path','0']:[]),'-i',file];
}
