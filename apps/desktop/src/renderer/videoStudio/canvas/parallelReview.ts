import type {Assignment,Answer} from './reviewRules';

// One worker per specialist. No arbitrary worker source, project handles or write access.
export async function parallelReview(tasks:Assignment[],signal:AbortSignal){
  if(signal.aborted||tasks.length!==3)throw Error('会审已取消。');
  const workers:Worker[]=[];
  let timer:ReturnType<typeof setTimeout>|undefined;
  let cancel:()=>void=()=>{};
  try{
    const stopped=new Promise<never>((_,reject)=>{
      cancel=()=>reject(Error('会审已取消。'));
      signal.addEventListener('abort',cancel,{once:true});
      timer=setTimeout(()=>reject(Error('检查超时，请逐项会审。')),10000);
    });
    const results=tasks.map(task=>new Promise<Answer>((resolve,reject)=>{
      const worker=new Worker(new URL('./roleReview.worker.ts',import.meta.url),{type:'module'});
      workers.push(worker);
      worker.onmessage=(event:MessageEvent<Answer>)=>resolve(event.data);
      worker.onerror=worker.onmessageerror=()=>reject(Error('本地并行检查未完成，请逐项会审。'));
      worker.postMessage(task);
    }));
    return await Promise.race([Promise.all(results),stopped]);
  }finally{
    clearTimeout(timer);
    signal.removeEventListener('abort',cancel);
    workers.forEach(worker=>worker.terminate());
  }
}
