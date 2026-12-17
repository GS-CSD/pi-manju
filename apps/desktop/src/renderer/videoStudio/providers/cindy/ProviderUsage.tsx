import {useRef,useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {ProviderModal} from './AddProviderWizard';
import type { VideoStudioBridge } from '../../../../videoStudioBridge';

type Totals = {name:string; count:number; done:number; failed:number; last:string};
export function ProviderUsage({bridge,id}:{bridge?:VideoStudioBridge;id:string}) {
  const [open,setOpen]=useState(false);
  const [stats,setStats]=useState<Totals[]>([]);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const generation=useRef(0);
  if(!bridge?.listJobs)return null;
  async function usage(){
    if(!bridge?.listJobs || loading)return;
    const request=++generation.current;
    setOpen(true);setLoading(true);setError(false);
    try{
      const rows=(await bridge.listJobs()).filter(j=>j.connectionId===id);
      if(request!==generation.current)return;
      const counts=new Map<string,Totals>();
      for(const job of rows){
        const name=job.modelId??job.capabilityId;
        const row=counts.get(name)??{name,count:0,done:0,failed:0,last:''};
        row.count++;
        if(job.status==='succeeded')row.done++;
        if(job.status==='failed')row.failed++;
        if(job.updatedAt>row.last)row.last=job.updatedAt;
        counts.set(name,row);
      }
      setStats([...counts.values()].sort((a,b)=>b.last.localeCompare(a.last)));
    }catch{setError(true);}finally{setLoading(false);}
  }
  return <>
    <button type="button" className="cy-button" disabled={loading} onClick={()=>void usage()}>查看用量</button>
    {open&&<ProviderModal title="本机任务用量" close={()=>setOpen(false)} busy={false}>
      <div className="cy-import">
        <div className="cy-usage-head"><p>按模型汇总当前连接的 Studio 任务，含失败与取消。</p>
          <button type="button" aria-label="刷新用量" disabled={loading} onClick={()=>void usage()}><RefreshCw size={15}/></button></div>
        {loading?<p>正在读取…</p>:error?<p role="alert">任务记录读取失败</p>:!stats.length?<p>暂无任务</p>:
          <table className="cy-local-totals"><thead><tr><th>模型</th><th>总计</th><th>成功</th><th>失败</th><th>其他</th></tr></thead>
            <tbody>{stats.map(r=><tr key={r.name}><td>{r.name}</td><td>{r.count}</td><td>{r.done}</td><td>{r.failed}</td><td>{r.count-r.done-r.failed}</td></tr>)}</tbody>
          </table>}
      </div>
    </ProviderModal>}
  </>;
}
