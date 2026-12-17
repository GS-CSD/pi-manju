import {useState} from 'react';
import type {ModelEntry} from './UnifiedModelList';
import {effortLabels,effortValue,preferenceKey,savePreference,usePreferences} from './modelPreferences';

export function ModelSettings({item}:{item:ModelEntry}){
  const id=preferenceKey(item.provider,item.id);
  const prefs=usePreferences()[id];
  const [input,setInput]=useState(String(prefs?.input??''));
  const [output,setOutput]=useState(String(prefs?.output??''));
  const [effort,setEffort]=useState<string>(prefs?.effort??'');
  const [message,setMessage]=useState('');
  const save=(reset:boolean)=>{
    if(reset){setInput('');setOutput('');setEffort('');}
    else if([input,output].some(value=>value && (!Number.isFinite(Number(value))||Number(value)<0))){
      setMessage('请填写非负价格。');return;
    }
    const ok=savePreference(id,reset?{}:{
      input:input===''?undefined:Number(input),output:output===''?undefined:Number(output),effort:effortValue(effort)
    });
    setMessage(ok?(reset?'已恢复目录值':'已保存到当前浏览器'):'无法写入浏览器，请检查存储权限。');
  };
  return <div className="cy-pref" onChange={()=>setMessage('')}>
    {item.kinds.includes('对话')&&<>
      <div className="cy-pref-fields">
        {item.canThink && <label>默认推理强度<select value={effort} onChange={e=>setEffort(e.target.value)}>
          <option value="">跟随 Agent</option>
          {Object.entries(effortLabels).filter(([level])=>!item.efforts?.length||level==='auto'||item.efforts.includes(level)).map(([v,l])=>
            <option key={v} value={v}>{l}</option>)}
        </select></label>}
        <label>输入单价<input type="number" step="any" min="0" value={input} placeholder={String(item.cost?.input??'未提供')} onChange={e=>setInput(e.target.value)}/></label>
        <label>输出单价<input type="number" step="any" min="0" value={output} placeholder={String(item.cost?.output??'未提供')} onChange={e=>setOutput(e.target.value)}/></label>
      </div>
      <p>美元 / 百万 token。自定义单价仅用于本机展示，留空沿用目录值。</p>
      <div className="cy-pref-controls">
        <button type="button" className="cy-button" onClick={()=>save(false)}>保存偏好</button>
        <button type="button" className="cy-button" onClick={()=>save(true)}>恢复目录值</button>
        <span role="status">{message}</span>
      </div>
    </>}
  </div>;
}
