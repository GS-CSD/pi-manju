import { useId, useRef, useState, type ReactNode } from 'react';

/** Keep panel state mounted while giving the scene the full workspace height. */
export function SceneInspector({ properties, versions, history }: {
  properties: ReactNode; versions?: (active: boolean) => ReactNode; history?: ReactNode;
}) {
  const id = useId();
  const [selected, setSelected] = useState('properties');
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs = [
    { key: 'properties', label: '场景属性' },
    ...(versions ? [{ key: 'versions', label: '版本与优化' }] : []),
    ...(history ? [{ key: 'history', label: '截图与复核' }] : []),
  ];
  const active = tabs.some(tab => tab.key === selected) ? selected : 'properties';
  return <aside className="web-scene-inspector" aria-label="场景检查器">
    <div className="web-scene-inspector-tabs" role="tablist" aria-label="场景检查器面板">
      {tabs.map((tab, index) => <button key={tab.key} type="button" role="tab"
        id={`${id}-${tab.key}-tab`} aria-controls={`${id}-${tab.key}-panel`}
        aria-selected={active === tab.key} tabIndex={active === tab.key ? 0 : -1}
        ref={element => { buttons.current[index] = element; }}
        onClick={() => setSelected(tab.key)} onKeyDown={event => {
          let next: number;
          if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
          else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = tabs.length - 1;
          else return;
          event.preventDefault(); setSelected(tabs[next].key); buttons.current[next]?.focus();
        }}>{tab.label}</button>)}
    </div>
    {tabs.map(tab => <div key={tab.key} className="web-scene-inspector-panel" role="tabpanel"
      id={`${id}-${tab.key}-panel`} aria-labelledby={`${id}-${tab.key}-tab`}
      hidden={active !== tab.key} tabIndex={0}>
      {tab.key === 'properties' ? properties : tab.key === 'versions' ? versions?.(active === 'versions') : history}
    </div>)}
  </aside>;
}
