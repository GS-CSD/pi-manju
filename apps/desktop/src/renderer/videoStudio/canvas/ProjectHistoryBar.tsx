import type {KeyboardEvent} from 'react';

export type ProjectHistory = {
  undo?:string;
  redo?:string;
  travel(redo:boolean):void;
};

export function historyKey(e:KeyboardEvent<HTMLElement>,history?:ProjectHistory){
  e.stopPropagation();
  if(!history||e.defaultPrevented||e.nativeEvent.isComposing||e.repeat||e.altKey||!(e.ctrlKey||e.metaKey))return;
  if(e.target instanceof Element&&e.target.closest('input,textarea,select,[role="textbox"],[contenteditable]:not([contenteditable="false"])'))return;
  const key=e.key.toLowerCase();
  if(key!=='z'&&key!=='y')return;
  const redo=key==='y'||e.shiftKey;
  if(redo?!history.redo:!history.undo)return;
  e.preventDefault();
  history.travel(redo);
}

export function ProjectHistoryBar({history,dirty}:{history?:ProjectHistory;dirty?:boolean}){
  if(!history)return null;
  return <section aria-label="项目编辑历史">
    <div>
      <button type="button" disabled={!history.undo||dirty} onClick={()=>history.travel(false)}>撤销{history.undo?' · '+history.undo:''}</button>
      <button type="button" disabled={!history.redo||dirty} onClick={()=>history.travel(true)}>重做{history.redo?' · '+history.redo:''}</button>
    </div>
    <small>{dirty?'请先完成或清空当前输入。':'Ctrl / ⌘ Z 撤销，Ctrl / ⌘ Shift Z 重做。输入框仅撤销文字。'}</small>
  </section>;
}
