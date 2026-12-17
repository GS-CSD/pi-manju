import {randomUUID} from 'node:crypto';
import {mkdir,open,rename,rm} from 'node:fs/promises';
import path from 'node:path';
import type {z} from 'zod';

// Each host owns its profile. Both preferences use bounded reads and serialized
// read-modify-rename writes. No renderer-provided path or file name is accepted.
export function preferenceStore<T,Change>(directory:string, filename:string,initial:T,
  config:z.ZodType<T>,change:z.ZodType<Change>,apply:(current:T,patch:Change)=>T){
  const maxBytes=4*1024*1024;
  const file=path.join(directory,filename);
  async function load(){
    const handle=await open(file,'r').catch(error=>{
      if(error.code!=='ENOENT')throw error;
      return undefined;
    });
    if(!handle)return initial;
    try{
      const info=await handle.stat();
      if(!info.isFile()||info.size>maxBytes)throw Error('Invalid preferences file');
      return config.parse(JSON.parse(await handle.readFile('utf8')));
    }finally{await handle.close();}
  }
  let pending=Promise.resolve();
  return {
    async read(){await pending;return structuredClone(await load());},
    update(input:Change){
      const operation=pending.then(async()=>{
        const patch=change.parse(input);
        const current=await load();
        const value=apply(current,patch);
        if(value===current)return structuredClone(current);
        const next=config.parse(value);
        const json=JSON.stringify(next)+'\n';
        if(Buffer.byteLength(json)>maxBytes)throw Error('Preferences too large');
        await mkdir(directory,{recursive:true,mode:0o700});
        const tmp=file+'.'+randomUUID()+'.tmp';
        const handle=await open(tmp,'wx',0o600);
        try{
          try {await handle.writeFile(json);await handle.sync();}finally{await handle.close();}
          await rename(tmp,file);
        }finally{await rm(tmp,{force:true}).catch(()=>undefined);}
        return next;
      });
      pending=operation.then(()=>undefined,()=>undefined);
      return operation;
    }
  };
}
