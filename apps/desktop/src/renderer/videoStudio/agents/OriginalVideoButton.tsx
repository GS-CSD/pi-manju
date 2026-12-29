import {useState} from 'react';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {OriginalVideoQuery,OriginalVideoState} from '../../../originalVideoCheck';

const descriptions:Record<OriginalVideoState,string>={
  succeeded:'原任务已成功，结果已记录。请另行检查产物。',
  failed:'原任务已确认失败。',cancelled:'原任务已取消。',
  pending:'原任务仍在处理，未重新提交。',
  unconfirmed:'结果尚未确认，请勿重复提交。',
  missing:'缺少远端任务号，未发起查询。请人工核对。',
  cooldown:'尚未到下次查询时间，请稍后核对。'
};

export function OriginalVideoButton({bridge,query}:{bridge?:VideoStudioBridge;query:OriginalVideoQuery}){
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  if(!bridge?.checkOriginalVideo)return null;
  async function check(){
    if(busy||!bridge?.checkOriginalVideo)return;
    setBusy(true);setMessage('');
    try{
      const state=await bridge.checkOriginalVideo(query);
      setMessage(descriptions[state]);
    }catch{setMessage('暂时无法核对，请检查原项目、连接和运行中的队列。未重新提交。');}
    finally{setBusy(false);}
  }
  return <section>
    <small>仅按原任务号查询供应商，更新任务日志，不改画布。</small>
    <button type="button" disabled={busy} onClick={()=>void check()}>{busy?'正在核对…':'核对原视频'}</button>
    {message&&<p role="status">{message}</p>}
  </section>;
}
