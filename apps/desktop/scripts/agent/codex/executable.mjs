import path from 'node:path';
import {homedir} from 'node:os';
import {accessSync,readdirSync,statSync,constants} from 'node:fs';
const executable = file => {try{accessSync(file,constants.X_OK);return statSync(file).isFile();}catch{return false;}};
/** Resolve the executable only. Account homes remain explicitly isolated by client.mjs. */
export function codexExecutable({env=process.env,home=homedir(),platform=process.platform}={}) {
  if(env.JARVIS_CODEX_EXECUTABLE)return env.JARVIS_CODEX_EXECUTABLE;
  for(const directory of (env.PATH??'').split(path.delimiter).filter(Boolean)) {
    const file=path.join(directory,platform==='win32'?'codex.exe':'codex');
    if(executable(file))return file;
  }
  if(platform==='darwin') {
    const root=path.join(home,'Library/Application Support/CindyGlobal/codex-package');
    try{
      const versions=readdirSync(root).filter(name=>/^\d+\.\d+\.\d+$/.test(name)).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})).slice(0,128);
      for(const version of versions){const file=path.join(root,version,'bin/codex');if(executable(file))return file;}
    }catch{/* The managed runtime is optional; normal CLI failure stays actionable. */}
  }
  return 'codex';
}
