// Only for read-only admission/status checks. A start has unknown effects on
// timeout and must never be retried by this helper.
export async function readAdmission<T>(read:()=>Promise<T>, signal:AbortSignal):Promise<T>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  let abort=()=>{};
  try {
    signal.throwIfAborted();
    const interrupted=new Promise<never>((_,reject)=>{
      abort=()=>reject(Error('已取消等待。'));
      signal.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>reject(Error('读取后台状态超时，未启动新任务。')),8000);
    });
    return await Promise.race([read(),interrupted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',abort);
  }
}
