import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach as after,expect,it,vi} from 'vitest';
import {connectVisibility,visibilityKey} from '../videoStudio/providers/cindy/modelVisibility';
import {UnifiedModelList} from '../videoStudio/providers/cindy/UnifiedModelList';
const id=visibilityKey('p','one');
const legacy='jarvis.provider-model-visibility.v1';
const items=['one','two'].map(id=>({id,name:id,provider:'p',kinds:['对话']}));
const first=()=>screen.getByRole('switch',{name:'显示模型 one'});
const snap=(revision:number,hidden:string[])=>({version:1 as const,revision,hidden});
let detach:(()=>void)|undefined;
after(()=>{cleanup();detach?.();detach=undefined;localStorage.clear();});
it('initializes from valid legacy keys, then uses the host when a stale cache reappears',async()=>{
 localStorage.setItem(legacy,JSON.stringify([id,'bad']));
 const bridge={getModelVisibility:vi.fn().mockResolvedValueOnce(snap(0,[])).mockResolvedValue(snap(2,[])),
  updateModelVisibility:vi.fn().mockResolvedValue(snap(1,[id]))};
 detach=connectVisibility(bridge);
 render(<UnifiedModelList items={items}/>);
 await waitFor(()=>expect(first()).toBeEnabled());
 expect(first()).toHaveAttribute('aria-checked','false');
 expect(bridge.updateModelVisibility).toHaveBeenCalledWith({ids:[id],visible:false,initializeOnly:true});
 expect(localStorage.getItem(legacy)).toBeNull();
 cleanup();detach?.();
 localStorage.setItem(legacy,JSON.stringify([id]));
 detach=connectVisibility(bridge);
 render(<UnifiedModelList items={items}/>);
 await waitFor(()=>expect(first()).toBeEnabled());
 expect(first()).toHaveAttribute('aria-checked','true');
 expect(bridge.updateModelVisibility).toHaveBeenCalledTimes(1);
});
it('keeps the confirmed state when a write fails and reloads the current snapshot on retry',async()=>{
 const bridge={getModelVisibility:vi.fn().mockResolvedValueOnce(snap(1,[])).mockResolvedValue(snap(2,[id])),
  updateModelVisibility:vi.fn().mockRejectedValue(Error('disk full'))};
 detach=connectVisibility(bridge);
 render(<UnifiedModelList items={items}/>);
 await waitFor(()=>expect(first()).toBeEnabled());
 fireEvent.click(first());
 expect(await screen.findByRole('alert')).toHaveTextContent('未能确认保存');
 expect(first()).toHaveAttribute('aria-checked','true');
 fireEvent.click(screen.getByText('重新读取'));
 await waitFor(()=>expect(first()).toHaveAttribute('aria-checked','false'));
 expect(bridge.updateModelVisibility).toHaveBeenCalledOnce();
});
it('ignores a late read belonging to a detached host',async()=>{
 let resolve!:(s:ReturnType<typeof snap>)=>void;
 const drop=connectVisibility({getModelVisibility:()=>new Promise(r=>{resolve=r;}),updateModelVisibility:vi.fn()});
 drop?.();
 detach=connectVisibility({getModelVisibility:async()=>snap(2,[]),updateModelVisibility:vi.fn()});
 render(<UnifiedModelList items={items}/>);
 await waitFor(()=>expect(first()).toBeEnabled());
 resolve(snap(8,[id]));
 await Promise.resolve();
 expect(first()).toHaveAttribute('aria-checked','true');
});
