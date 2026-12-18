import {createHash} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const script=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../scripts/media-codec-worker.mjs');
const threshold=512*1024;
type Encoded={base64:string; checksum:string; threadId:number};
type Decoded={bytes:Uint8Array; checksum:string; threadId:number};

// A bounded, lazy pool. Keep just one payload per worker in transit. Queued
// work stays in the host until an idle worker can take it.
class CodecLane {
  private worker?:Worker;
  private idle?:NodeJS.Timeout;
  private tail=Promise.resolve();
  pending=0;

  run(input:Buffer|string) {
    this.pending++;
    clearTimeout(this.idle);
    const task=this.tail.then(()=>this.dispatch(input));
    const finish=()=>{
      if(--this.pending)return;
      this.worker?.unref();
      this.idle=setTimeout(()=>{
        void this.worker?.terminate();
        this.worker=undefined;
      },15000).unref();
    };
    this.tail=task.then(finish,finish);
    return task;
  }

  private dispatch(input:Buffer|string) {
    return new Promise<Encoded|Decoded>((resolve,reject)=>{
      const worker=this.worker??=new Worker(script,{execArgv:[],env:{}});
      worker.ref();
      const cleanup=()=>{
        worker.off('message',done);
        worker.off('error',failed);
        worker.off('exit',failed);
        clearTimeout(timeout);
      };
      const done=(output:Encoded|Decoded)=>{cleanup();resolve(output);};
      const failed=()=>{
        cleanup();this.worker=undefined;
        void worker.terminate();
        reject(Error('媒体转换线程不可用。'));
      };
      const timeout=setTimeout(failed,30000);
      worker.once('message',done).once('error',failed).once('exit',failed);
      // Retain the original buffer until success for a local-only fallback.
      try{worker.postMessage(input);}catch{failed();}
    });
  }
}
const lanes=[new CodecLane(),new CodecLane()];
function available(){return lanes[0].pending<=lanes[1].pending?lanes[0]:lanes[1];}

export async function encodeImage(bytes:Buffer):Promise<Encoded>{
  if(bytes.length>=threshold){
    try{return await available().run(bytes) as Encoded;}catch{ /* No provider retry. */ }
  }
  return {checksum:createHash('sha256').update(bytes).digest('hex'),base64:bytes.toString('base64'),threadId:0};
}

export async function decodeOutput(base64:string):Promise<Decoded>{
  if(base64.length>=threshold){
    try{return await available().run(base64) as Decoded;}catch{ /* Only retry the local conversion. */ }
  }
  const bytes=Buffer.from(base64,'base64');
  return {bytes,checksum:createHash('sha256').update(bytes).digest('hex'),threadId:0};
}
