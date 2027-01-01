import { LIBLIB_MODELS, VIDU_MODELS, JIMENG_MODELS, KLING_MODELS } from '@jarvis/runtime/videoStudio/browser';
import { UnifiedModelList } from './cindy/UnifiedModelList';
import { Check, RefreshCw } from 'lucide-react';
import type { DiscoveredModel } from '@jarvis/runtime/videoStudio/providerHub';
import type { VideoStudioBridge } from '../../../videoStudioBridge';
import { canPresentCatalog, catalogRefreshMessage, type CatalogPresentation } from './catalogPresentation';

type Props = {
  catalogSummary?: CatalogPresentation;
  operationIds?: readonly string[];
  agentModels?:import('../../../agent/pi/agentService').PiStudioModel[];
  brand?:string; providerName?:string; models: DiscoveredModel[];
  defaults: readonly string[];
  chosen: readonly string[];
  onChoose(ids: string[]): void;
  remote: boolean;
  existing: boolean;
  includeMissing: boolean;
  onIncludeMissing(value: boolean): void;
  busy: boolean;
  refresh?: () => void;
  review(input: Parameters<VideoStudioBridge['setModelCapabilityStatus']>[0]): Promise<void>;
};

const names: Record<string, string> = {
  ...LIBLIB_MODELS,
  ...VIDU_MODELS,
  ...KLING_MODELS,
  ...JIMENG_MODELS,
  'image-01': 'Image 01', 'image-01-live': 'Image 01 Live', 'speech-2.8-hd': 'Speech 2.8 HD', 'speech-2.8-turbo': 'Speech 2.8 Turbo',
  'wan2.7-t2v': 'Wan 2.7 文生视频', 'wan2.7-i2v': 'Wan 2.7 图生视频'
};
const capabilities: Record<string, string> = {
  'chat.completions': '文本对话', responses: '对话响应', 'image.generate': '图片生成', 'image.edit': '图片编辑',
  'video.generate': '视频生成', 'audio.tts': '语音合成', 'audio.music': '音乐生成', embedding: '向量化'
};
const display = (id: string, fallback = id) => Object.hasOwn(names, id) ? names[id] : fallback;

/** Selection only populates a new catalog. It never grants permission to run a model. */
export function ProviderModelCatalog({ catalogSummary,operationIds,agentModels,brand,providerName,models:providedModels, defaults, chosen, onChoose, remote, existing, busy, refresh, review, includeMissing, onIncludeMissing }: Props) {
  const models = canPresentCatalog(catalogSummary) ? providedModels : [];
  const refreshMessage = catalogSummary && catalogRefreshMessage(catalogSummary,models.length > 0);
  const source = catalogSummary?.catalogSource;
  const sourceLabel = source === 'preset' ? '内置预设 · 非接口实时返回' : source === 'manual' ? '手动目录 · 非接口实时返回' : source === 'remote' || catalogSummary?.catalogRefresh?.state === 'success' ? '接口目录' : '已保存目录';
  const hasOperation = (id?:string) => Boolean(id && /^[a-zA-Z0-9_.:-]+$/.test(id) && (!operationIds || operationIds.includes(id)));
  const picking = !models.length && defaults.length > 0;
  const missing = defaults.filter(id => !models.some(m => m.remoteId === id));
  return <section className={models.length?'cy-catalog':'provider-models'} aria-label="连接模型">
    {refreshMessage && <p className="cy-catalog-notice" role="status">{refreshMessage}</p>}
    {models.length > 0 && <p className="cy-catalog-source">{sourceLabel} · 收录不代表账号已开通或能力已确认。</p>}
    {!models.length && <header>
      <div><strong>{remote ? '平台模型' : picking ? '内置模型' : '连接模型'}</strong>
        {picking && <small>已选 {chosen.length} / {defaults.length}</small>}
      </div>
      {refresh && <button type="button" onClick={refresh} disabled={busy}><RefreshCw size={13}/>读取模型</button>}
    </header>}
    {picking ? <>
      <div className="provider-picks">{defaults.map(id => {
        const checked = chosen.includes(id);
        if (existing) return <strong key={id}>{display(id)}</strong>;
        return <button type="button" disabled={busy} key={id} aria-pressed={checked} title={id}
          onClick={() => onChoose(defaults.filter(item => item === id ? !checked : chosen.includes(item)))}>
          <span>{checked && <Check size={12}/>}</span>{display(id)}
        </button>;
      })}</div>
      <p>内置预设，非接口实时返回。保存后，仍需确认账号已开通的能力，才能在节点中选择。</p>
    </> : !models.length ? <p>{remote ? existing ? '尚未读取到模型。请检查账号权限，点击「读取模型」重试。' : '保存连接后自动读取模型列表。' : '此连接没有模型。请从左侧选择对应的官方渠道重新接入。'}</p> : <>
      <UnifiedModelList brand={brand} refresh={refresh} busy={busy} items={models.map(model=>{
        const meta=model.rawMetadata;
        const agent=agentModels?.find(a=>a.id===model.remoteId);
        const windowSize=meta.contextWindow??meta.context_window??meta.context_length??agent?.contextWindow;
        const reasoning=meta.effort && typeof meta.effort==='object' && !Array.isArray(meta.effort) ? meta.effort : {};
        const defaultLevel=meta.defaultEffort??reasoning.default_level??meta.default_reasoning_level;
        const levels=meta.efforts??reasoning.supported_levels;
        const price=meta.discoveredCost ?? meta.cost;
        const cost=price && typeof price==='object' && !Array.isArray(price) ? price : {};
        const kinds=new Set(model.capabilities.map(cap=>cap.id.startsWith('image.')?'图像':cap.id.startsWith('video.')?'视频':
          cap.id==='audio.music'?'音乐':cap.id==='audio.tts'?'语音合成':cap.id.includes('realtime')?'实时语音':'对话'));
        const outputs=meta.output_modalities ?? (typeof meta.modalities==='object' && meta.modalities && !Array.isArray(meta.modalities)?meta.modalities.output:undefined);
        if(Array.isArray(outputs)){
          if(outputs.includes('image'))kinds.add('图像');
          if(outputs.includes('video'))kinds.add('视频');
          if(outputs.includes('audio'))kinds.add(meta.mode==='realtime'?'实时语音':'语音合成');
        }
        if(!kinds.size)kinds.add(meta.mode==='realtime'?'实时语音':'对话');
        const routes = model.capabilities.filter(c => c.operationId || c.source !== 'name-hint' || !model.capabilities.some(item => item.operationId));
        return {id:model.remoteId,name:display(model.remoteId,model.displayName),provider:model.connectionId,providerName,kinds:[...kinds],
          context:typeof windowSize==='number'?windowSize:undefined,
          canThink:!!agent && agent.reasoning!==false,
          efforts:Array.isArray(levels)?levels.filter((l):l is string=>typeof l==='string'):undefined,
          cost:{input:typeof cost.input==='number'?cost.input:undefined,output:typeof cost.output==='number'?cost.output:undefined},
          effort:typeof defaultLevel==='string'?defaultLevel:undefined,
          badge:routes.length===1?<small className="cy-model-state">{!hasOperation(routes[0].operationId)?'无可用操作':routes[0].verified&&routes[0].status!=='rejected'?'已确认':routes[0].status==='rejected'?'已拒绝':'待确认'}</small>:undefined,
          controls:<div>{routes.length ? routes.map(cap => {
            const rejected = cap.status === 'rejected';
            const legalOperation = hasOperation(cap.operationId);
            const confirmed = legalOperation && cap.verified && !rejected;
            const decide = (status: 'confirmed' | 'rejected') => void review({connectionId:model.connectionId, modelId:model.remoteId, capabilityId:cap.id, status});
            return <div className="provider-route" key={`${cap.id}:${cap.operationId}`}>
              <span title={cap.id}>{capabilities[cap.id] ?? cap.id}</span>
              <small className={confirmed ? 'is-confirmed' : ''}>{!legalOperation ? '无可用操作 · 不可执行' : confirmed ? '已确认' : rejected ? '已拒绝' : '待确认'}</small>
              {!confirmed && legalOperation && <button type="button" disabled={busy} aria-label={`确认能力 ${model.remoteId} ${cap.id}`} onClick={() => decide('confirmed')}>确认</button>}
              {!rejected && <button type="button" disabled={busy} aria-label={`拒绝能力 ${model.remoteId} ${cap.id}`} onClick={() => decide('rejected')}>拒绝</button>}
            </div>;
          }) : <small>已收录 · 暂无节点能力</small>}</div>
        };
      })}/>
      {missing.length > 0 && <button type="button" className="cy-button cy-append" disabled={busy} aria-pressed={includeMissing} onClick={() => onIncludeMissing(!includeMissing)}>
        {includeMissing && <Check size={14}/>}{includeMissing ? '保存时添加' : '补充内置模型'}：{missing.map(id => display(id)).join('、')}
      </button>}

    </>}
  </section>;
}
