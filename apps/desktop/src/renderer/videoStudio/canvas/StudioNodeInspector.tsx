import {MediaComposer,type MediaOptions} from './MediaComposer';
import {StoryboardResize} from './StoryboardResize';
import { useId, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Files, FileText, Link2, Maximize2, Minimize2, Settings2, Sparkles, Trash2, X } from 'lucide-react';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodeIcon, nodePresentation, studioNodeKind } from './StudioNodePresentation';
import { studioStatusLabel } from './studioNodeUi';
export type StudioInspectorTab = 'content' | 'connections' | 'agent' | 'results';
const baseTabs: { id: StudioInspectorTab; label: string }[] = [{ id: 'content', label: '内容' }, { id: 'connections', label: '连线' }, { id: 'agent', label: 'Agent' }];
const taskLabels: Record<string, string> = { 'audio.tts': '配音旁白', 'audio.music': '音乐配乐', 'video.generate': '视频生成', 'code.video': '代码视频', 'image.generate': '图片生成', 'image.edit': '图片编辑', 'script.write': '剧本创作', 'storyboard.plan': '分镜编排', 'character.design': '角色设定', 'scene.design': '场景设定', 'brief.input': '文本创作', 'asset.import': '素材查看' };
export function StudioNodeInspector({ media, node, children, connections, agent, prompt, controls, references, model, execution, results, error, onClose, onDelete, deleteDisabled, tab: controlledTab, onTabChange, onExpandedChange }: {
  media?:MediaOptions; node: StudioNode; children: ReactNode; connections: ReactNode; agent: ReactNode;
  prompt?: ReactNode; controls?: ReactNode; references?: ReactNode; model?: ReactNode; execution?: ReactNode; results?: ReactNode; error?: string;
  tab?: StudioInspectorTab; onTabChange?(tab: StudioInspectorTab): void; onExpandedChange?(expanded:boolean): void;
  onClose(): void; onDelete(): void; deleteDisabled: boolean;
}) {
  const [localTab, setLocalTab] = useState<StudioInspectorTab>('content'), [expanded, setExpanded] = useState(false), [settingsOpen, setSettingsOpen] = useState(false), id = useId();
  const storyboard=node.capabilityId.startsWith('storyboard.');
  const settingsButton = useRef<HTMLButtonElement>(null);
  const requestedTab = controlledTab ?? localTab;
  const tab = requestedTab === 'results' && !results ? 'content' : requestedTab;
  const tabs = results ? [...baseTabs, { id: 'results' as const, label: '结果' }] : baseTabs;
  const setTab = (next: StudioInspectorTab) => { setSettingsOpen(false); setLocalTab(next); onTabChange?.(next); };
  if(media&&tab==='content'&&!settingsOpen&&!expanded)return <MediaComposer
    {...{node,options:media,prompt,references,controls,model,execution,error,results,deleteDisabled}}
    close={onClose} remove={onDelete} tab={setTab} settings={()=>setSettingsOpen(true)}
    expand={()=>{setExpanded(true);onExpandedChange?.(true);}}/>;
  return <aside onKeyDown={event => {
    if (event.key === 'Escape' && settingsOpen && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      event.preventDefault(); event.stopPropagation(); setSettingsOpen(false); settingsButton.current?.focus();
    }
  }} aria-label={`${nodePresentation(node).title}编辑面板`} className={`studio-node-inspector studio-node-composer inspector-${studioNodeKind(node.capabilityId)}${expanded ? ' is-expanded' : ''}`}>
    {node.capabilityId==='storyboard.plan'&&!expanded&&<StoryboardResize/>}
    <div className="studio-composer-main">
      <header className="studio-composer-heading">
        <div className="studio-composer-identity">
          <span aria-hidden="true"><StudioNodeIcon node={node}/></span>
          <div className="studio-composer-title"><strong title={node.title}>{node.title}</strong><div className="studio-composer-meta"><span>{taskLabels[node.capabilityId] ?? nodePresentation(node).label}</span><span className={`studio-node-status status-${node.status}`}>{studioStatusLabel(node.status)}</span></div></div>
        </div>
        <nav className="studio-composer-rail" aria-label="节点创作功能">
          <div className="studio-inspector-tabs" role="tablist" aria-label="节点编辑栏目" aria-orientation="horizontal" onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault(); const current = tabs.findIndex(item => item.id === tab), next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (current + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) + tabs.length) % tabs.length;
            setTab(tabs[next].id); event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus();
          }}>{tabs.map(item => <button type="button" key={item.id} role="tab" aria-label={item.label} title={item.label} id={`${id}-${item.id}`} aria-controls={`${id}-${item.id}-panel`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)}>
            {item.id === 'content' ? <FileText size={16}/> : item.id === 'connections' ? <Link2 size={17}/> : item.id === 'results' ? <Files size={17}/> : <Sparkles size={17}/>}
            <span>{item.id === 'content' ? '内容' : item.id === 'connections' ? '连线' : item.id === 'results' ? '结果' : '助手'}</span>
          </button>)}</div>
        </nav>
        <div className="studio-inspector-tools">
          {!storyboard && tab === 'content' && <button ref={settingsButton} aria-label="更多节点参数" aria-expanded={settingsOpen} aria-controls={`${id}-settings`} title="更多参数与镜头连续性" type="button" onClick={() => setSettingsOpen(value => !value)}><Settings2 size={16}/><span>参数</span></button>}
          <button type="button" aria-label={expanded ? '收起创作面板' : '展开创作面板'} title={expanded ? '收起' : '展开'} onClick={() => { const next=!expanded;setExpanded(next);onExpandedChange?.(next); }}>{expanded ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
          <button className="studio-inspector-delete" aria-label="删除节点（Delete / Backspace）" title="删除节点，可撤销" disabled={deleteDisabled} type="button" onClick={onDelete}><Trash2 size={16} aria-hidden="true"/></button>
          <button aria-label="关闭节点详情" title="关闭" type="button" onClick={onClose}><X size={17}/></button>
        </div>
      </header>
      {error && <p className="studio-composer-error" role="alert">{error}</p>}
      <div className="studio-composer-content" role="tabpanel" id={`${id}-content-panel`} aria-labelledby={`${id}-content`} hidden={tab !== 'content'}>
        <div className="studio-composer-fields" hidden={settingsOpen}>
          {media?.tails}
          <div className="studio-composer-workspace">
            {prompt && <div className="studio-composer-prompt">{prompt}</div>}
            {references && <div className="studio-composer-references">{references}{node.capabilityId !== 'video.generate' && <button type="button" className="studio-composer-reference-link" onClick={() => setTab('connections')}><Link2 size={14}/>画布参考</button>}</div>}
          </div>
          {controls && <div className="studio-composer-controls">{controls}</div>}
        </div>
        {!storyboard && (model || execution || results) && <div className="studio-composer-bottom" hidden={settingsOpen}><div className="studio-composer-model">{model}{results && <button className="studio-composer-results" type="button" onClick={() => setTab('results')}>查看结果 <ChevronDown size={12}/></button>}</div><div className="studio-composer-execute">{execution}</div></div>}
        {!storyboard && <details className="studio-composer-settings" id={`${id}-settings`} open={settingsOpen}>
          <summary><Settings2 size={14}/>高级参数<ChevronDown size={13}/></summary>
          <div className="studio-composer-settings-body studio-inspector-panel">
            <div className="inspector-settings-heading"><strong>高级参数</strong><button type="button" onClick={() => {setSettingsOpen(false); settingsButton.current?.focus();}}>返回内容</button></div>
            {children}
          </div>
        </details>}
      </div>
      {results && <div className="studio-composer-secondary studio-inspector-panel" role="tabpanel" id={`${id}-results-panel`} aria-labelledby={`${id}-results`} hidden={tab !== 'results'}>{tab === 'results' ? results : null}</div>}
      <div className="studio-composer-secondary studio-inspector-panel" role="tabpanel" id={`${id}-connections-panel`} aria-labelledby={`${id}-connections`} hidden={tab !== 'connections'}>{connections}</div>
      <div className="studio-composer-secondary studio-inspector-panel" role="tabpanel" id={`${id}-agent-panel`} aria-labelledby={`${id}-agent`} hidden={tab !== 'agent'}>{agent}</div>
    </div>
  </aside>;
}
