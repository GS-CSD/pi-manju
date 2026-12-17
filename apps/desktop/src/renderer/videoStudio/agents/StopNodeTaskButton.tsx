import {useRef,useState} from 'react';

export function StopNodeTaskButton({stop}:{stop():Promise<void>}) {
  const pending=useRef(false);
  const [waiting,setWaiting]=useState(false);
  const [error,setError]=useState('');
  async function requestStop(){
    if(pending.current)return;
    pending.current=true;setWaiting(true);setError('');
    try {await stop();}
    catch {setError('停止请求失败，请重试。');}
    finally {pending.current=false;setWaiting(false);}
  }
  return <>
    <button type="button" disabled={waiting} aria-busy={waiting} onClick={()=>void requestStop()}>
      {waiting?'正在发送停止请求…':'停止自动任务'}
    </button>
    {error && <p role="alert">{error}</p>}
  </>;
}
