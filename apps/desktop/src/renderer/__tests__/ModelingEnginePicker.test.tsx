import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import type {VideoStudioBridge} from '../../videoStudioBridge';
import {ModelingEnginePicker,useModelingEngine} from '../videoStudio/modeling/ModelingEnginePicker';
afterEach(()=>{cleanup();localStorage.clear()});
function Example({bridge}:{bridge:VideoStudioBridge}){
 const state=useModelingEngine(bridge);
 return <><ModelingEnginePicker state={state}/><output>{state.blocked?'blocked':state.engine}</output></>;
}
it('keeps the explicit JavaScript selection across a successful late probe and remount',async()=>{
 let finish!:(v:unknown)=>void;
 const bridge={renderModelingScene:vi.fn(),getModelingEngineCapabilities:vi.fn(()=>new Promise(r=>{finish=r}))} as unknown as VideoStudioBridge;
 const view=render(<Example bridge={bridge}/>);fireEvent.change(screen.getByLabelText('选择建模引擎'),{target:{value:'three'}});
 await act(async()=>finish({available:true,version:'Blender test',formats:['mp4']}));
 expect(screen.getByRole('combobox')).toHaveProperty('value','three');view.unmount();render(<Example bridge={bridge}/>);
 expect(screen.getByRole('combobox')).toHaveProperty('value','three');
});
it('requires an available Blender for explicit export and rechecks on demand',async()=>{
 const get=vi.fn().mockResolvedValueOnce({available:true,formats:['mp4']}).mockResolvedValueOnce({available:true,formats:['png']});
 const bridge={renderModelingScene:vi.fn(),getModelingEngineCapabilities:get} as unknown as VideoStudioBridge;
 render(<Example bridge={bridge}/>);await waitFor(()=>expect(screen.getByText('blender',{selector:'output'})).toBeTruthy());
 fireEvent.change(screen.getByRole('combobox'),{target:{value:'blender'}});fireEvent.click(screen.getByText('重新检测'));
 await waitFor(()=>expect(screen.getByText(/MP4 导出不可用/)).toBeTruthy());expect(get).toHaveBeenLastCalledWith({refresh:true});
 expect(screen.getByText('blocked',{selector:'output'})).toBeTruthy();fireEvent.change(screen.getByRole('combobox'),{target:{value:'auto'}});
 expect(screen.getByText('three',{selector:'output'})).toBeTruthy();
});
