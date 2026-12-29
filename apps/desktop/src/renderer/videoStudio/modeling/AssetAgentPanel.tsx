import{useEffect,useRef,useState}from'react';
import type{AssetCandidate,AssetDownload,AssetSearchResult,WebModelingPlan}from'@jarvis/runtime/videoStudio/browser';
import type{VideoStudioBridge}from'../../../videoStudioBridge';
export function AssetAgentPanel({bridge,projectId,objects,selected,disabled,onApply}:{bridge:VideoStudioBridge;projectId:string;objects:WebModelingPlan['objects'];selected:number;disabled:boolean;onApply(objects:WebModelingPlan['objects']):void}){
 const[provider,setProvider]=useState<'polyhaven'|'ambientcg'>('polyhaven');
 const[online,setOnline]=useState(false),[words,setWords]=useState(''),[result,setResult]=useState<AssetSearchResult>(),[job,setJob]=useState<AssetDownload>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[resolution,setResolution]=useState<'2k'|'4k'>('2k'),[meters,setMeters]=useState(.4),[locked,setLocked]=useState(false);
 const epoch=useRef(0);useEffect(()=>()=>{epoch.current++},[projectId,bridge]);
 useEffect(()=>{if(!job||job.status!=='downloading')return;let gone=false;let timer:ReturnType<typeof setTimeout>;const poll=async()=>{try{const j=await bridge.getFreeAsset!({projectId,id:job.id});if(gone)return;setJob(j);if(j.status==='downloading')timer=setTimeout(poll,750)}catch{if(!gone)setError('下载状态读取失败；请重开后核对缓存，未自动重试。')}};timer=setTimeout(poll,750);return()=>{gone=true;clearTimeout(timer)}},[bridge,projectId,job?.id,job?.status]);
 async function search(){const e=epoch.current;setBusy(true);setError('');try{const r=await bridge.searchFreeAssets!({projectId,keywords:words.split(/[,，]/).map(x=>x.trim()).filter(Boolean),online,provider,refresh:online});if(e===epoch.current)setResult(r)}catch{if(e===epoch.current)setError('检索失败或受限；未绕过站点规则，保留程序化材质。')}finally{if(e===epoch.current)setBusy(false)}}
 async function download(c:AssetCandidate){if(locked)return;const e=epoch.current;setBusy(true);setError('');try{const j=await bridge.downloadFreeAsset!({projectId,assetId:c.id,resolution:provider==='ambientcg'?'2k':resolution,online});if(e===epoch.current)setJob(j)}catch{if(e===epoch.current)setError('下载未开始；离线未命中、许可或预算检查未通过。')}finally{if(e===epoch.current)setBusy(false)}}
 const object=objects[selected],binding=object?.surface?.pbr;
 return <details className="blender-scene-settings"><summary>独立素材 Agent · 免费 CC0</summary>
 <p>Poly Haven / ambientCG · 只发送通用材质词，不发送工程、原始简报或图片。本面板仅处理PBR贴图；真实模型和HDRI请用原创作任务入口。ambientCG目前仅2K非金属三通道，缺通道、许可不明或受限则跳过。</p>
 <label>素材来源<select aria-label="素材来源" value={provider} onChange={e=>{setProvider(e.target.value as 'polyhaven'|'ambientcg');setResult(undefined)}}><option value="polyhaven">Poly Haven</option><option value="ambientcg">ambientCG（2K三通道）</option></select></label>
 <label><input type="checkbox" checked={online} onChange={e=>setOnline(e.target.checked)}/>允许联网检索和获取公开 CC0（关闭后仅缓存）</label>
 <label>对象材质关键词（中英文，逗号分隔）<input aria-label="素材关键词" value={words} maxLength={180} placeholder="皮革, brown leather" onChange={e=>setWords(e.target.value)}/></label>
 <button type="button" disabled={busy||!words.trim()||!bridge.searchFreeAssets} onClick={()=>void search()}>检索 CC0 素材</button>
 <label>素材分辨率<select value={resolution} onChange={e=>setResolution(e.target.value as '2k'|'4k')}><option>2k</option><option>4k</option></select></label>
 <label>每次平铺尺寸（米）<input aria-label="素材平铺尺寸" type="number" min={.02} max={20} step={.02} value={meters} onChange={e=>setMeters(Number(e.target.value))}/></label>
 <label><input type="checkbox" checked={locked} onChange={e=>setLocked(e.target.checked)}/>锁定本面板选用（不更换绑定）</label>
 {result&&<><p>关键词：{result.keywords.join(' / ')} → {result.translated.join(' / ')} · {result.source==='live-catalogue'?'真实联网目录':'缓存目录'}</p>
 {result.candidates.map(c=><article key={c.id} style={{border:'1px solid #45494c',padding:8,marginBlock:8}}>
 <a href={c.sourceUrl} target="_blank" rel="noreferrer">{c.name} · {c.site}</a>
 {online&&c.preview&&<img src={c.preview} alt={c.name+' 官方预览'} referrerPolicy="no-referrer" loading="lazy" style={{width:140,maxWidth:'100%'}}/>}
 <p>{c.authors.join('、')} · <a href={c.licenseUrl} target="_blank" rel="noreferrer">CC0-1.0</a> · {c.cached?'缓存候选':'未下载'}</p><small>{c.reason}</small>
 <button type="button" disabled={busy||locked||job?.status==='downloading'} onClick={()=>void download(c)}>{c.cached?'校验并复用缓存':'自动下载并校验 CC0 PBR'}</button></article>)}
 {result.skipped.map(s=><small key={s}>{s}</small>)}</>}
 {job&&<div role="status"><p>{job.assetId} · {job.status} · {job.message}</p><progress aria-label="素材下载进度" max={1} value={job.progress}/>
 {job.status==='downloading'&&<button type="button" onClick={()=>void bridge.cancelFreeAsset?.({projectId,id:job.id}).then(setJob)}>取消素材下载</button>}
 {job.status==='succeeded'&&<button type="button" disabled={disabled||locked||!object||object.locked||object.hidden||!job.key||Boolean(object?.surface?.modelMaterial)||!Number.isFinite(meters)||meters<.02||meters>20} onClick={()=>onApply(objects.map((o,i)=>i===selected?{...o,surface:{metallic:0,bevel:0,smooth:true,...o.surface,pbr:{key:job.key!,tileMeters:meters}}}:o))}>绑定到选中对象（不渲染）</button>}</div>}
 {object&&<p>目标：{object.name} · {binding?binding.key+' / '+binding.tileMeters+'米':'程序化材质'}。绑定进入场景草稿，可用原撤销/重做，保存后离线追溯。</p>}
 {binding&&<button type="button" disabled={disabled||locked||object.locked||object.hidden} onClick={()=>onApply(objects.map((o,i)=>{if(i!==selected)return o;const{pbr,...surface}=o.surface!;return{...o,surface}}))}>移除 PBR 绑定（可撤销）</button>}
 {error&&<p role="alert">{error}</p>}
 </details>;
}
