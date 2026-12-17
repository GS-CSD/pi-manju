import {ScenePreviewContext,type ScenePreview} from './ScenePlayer';
import type { ReactNode } from "react";
import { Sparkles, Trash2 } from 'lucide-react';
import { StudioNodeDialog } from "../StudioNodeDialog";
import type {StudioNodeAgentAction} from '../canvas/StudioNodeAgentPanel';
export function ModelingDialog({ preview, children, onClose, title = "3D 场景", onDelete, deleteDisabled = false, agentAction }: {
  preview?:Pick<ScenePreview,'engine'|'movie'|'versions'>;children: ReactNode; onClose(): void; title?: string; agentAction?:StudioNodeAgentAction; onDelete?(): void; deleteDisabled?: boolean;
}) {
  if(preview)return <StudioNodeDialog className="scene-player-dialog" label="3D 场景工作台" closeLabel="关闭建模页面" onClose={onClose}>
    <ScenePreviewContext.Provider value={{...preview,title,agentAction,onDelete,deleteDisabled}}>{children}</ScenePreviewContext.Provider>
  </StudioNodeDialog>;
  return <StudioNodeDialog className="studio-modeling-dialog" label="3D 场景工作台" closeLabel="关闭建模页面" onClose={onClose}>
    <header className="studio-modeling-header"><div><span>3D 场景</span><strong>{title}</strong></div>
      {agentAction && <button className="studio-secondary-button" type="button" disabled={agentAction.disabled} aria-label={agentAction.ariaLabel??agentAction.label} title={agentAction.description} onClick={agentAction.onClick}><Sparkles size={16} aria-hidden="true"/></button>}
      {onDelete && <button className="studio-modeling-delete" type="button" aria-label="删除此建模节点" title="删除节点，可撤销" disabled={deleteDisabled} onClick={onDelete}><Trash2 size={16} aria-hidden="true"/></button>}
    </header>
    <div className="studio-modeling-body">{children}</div>
  </StudioNodeDialog>;
}
