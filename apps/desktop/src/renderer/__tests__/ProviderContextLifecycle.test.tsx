import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigDialog } from '../videoStudio/providers/ProviderConfigDialog';
import type { ProviderConnectionSummary } from '../../videoStudioService';

afterEach(cleanup);
const connection:ProviderConnectionSummary={schemaVersion:'jarvis.provider-profile.v2',id:'fixture-a',name:'Fixture A',baseUrl:'https://a.example/v1',manifestId:'custom',discoveryMode:'remote',approvedOrigins:['https://a.example'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},credentials:[{alias:'primary',enabled:true,health:{status:'unknown',failureCount:0}}]};
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(error:Error)=>void;const promise=new Promise<T>((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};}
const fixture=()=>({open:true,bridgeAvailable:true,busy:false,models:[],providers:[connection,{...connection,id:'fixture-b',name:'Fixture B'}],onClose:vi.fn(),onDelete:vi.fn(),onDiscover:vi.fn().mockResolvedValue(undefined),onSave:vi.fn().mockResolvedValue(connection),onAddCredential:vi.fn(),onSetCredentialEnabled:vi.fn(),onDeleteCredential:vi.fn(),onSetCapabilityStatus:vi.fn(),onContextChange:vi.fn()});
const edit=()=>fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
const save=()=>fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
describe('provider context lifecycle',()=>{
 it('notifies for A → B → A, edits and close/reopen, but not ordinary rerenders',()=>{
   const props=fixture();const view=render(<ProviderConfigDialog {...props}/>);
   const initial=props.onContextChange.mock.calls.length;
   view.rerender(<ProviderConfigDialog {...props} busy/>);
   view.rerender(<ProviderConfigDialog {...props}/>);
   expect(props.onContextChange).toHaveBeenCalledTimes(initial);
   fireEvent.click(screen.getByRole('button',{name:/^Fixture B，/}));
   const second=props.onContextChange.mock.calls.length;expect(second).toBeGreaterThan(initial);
   fireEvent.click(screen.getByRole('button',{name:/^Fixture A，/}));
   expect(props.onContextChange.mock.calls.length).toBeGreaterThan(second);
   edit();const opened=props.onContextChange.mock.calls.length;
   fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'fake-never-send'}});
   fireEvent.change(screen.getByLabelText('右侧 Agent 协议'),{target:{value:'anthropic-messages'}});
   expect(props.onContextChange).toHaveBeenCalledTimes(opened+2);
   const beforeClose=props.onContextChange.mock.calls.length;
   view.rerender(<ProviderConfigDialog {...props} open={false}/>);
   view.rerender(<ProviderConfigDialog {...props}/>);
   expect(props.onContextChange.mock.calls.length).toBeGreaterThan(beforeClose);
   expect(props.onContextChange.mock.calls.every(args=>args.length===0)).toBe(true);
 });
 it('notifies for endpoint and both AK/SK fields without sending their values',()=>{
   const props={...fixture(),providers:[]};
   const view=render(<ProviderConfigDialog {...props} initialTemplateId="openai-text"/>);
   let count=props.onContextChange.mock.calls.length;
   fireEvent.change(screen.getByLabelText('API 地址'),{target:{value:'https://fixture.example/v1'}});
   expect(props.onContextChange).toHaveBeenCalledTimes(count+1);
   view.unmount();
   render(<ProviderConfigDialog {...props} initialTemplateId="jimeng"/>);
   count=props.onContextChange.mock.calls.length;
   fireEvent.change(screen.getByLabelText('即梦 Access Key'),{target:{value:'fake-ak'}});
   fireEvent.change(screen.getByLabelText('即梦 Secret Key'),{target:{value:'fake-sk'}});
   expect(props.onContextChange).toHaveBeenCalledTimes(count+2);
   expect(props.onContextChange.mock.calls.every(args=>args.length===0)).toBe(true);
 });
 it.each(['switch','reopen','edit'] as const)('ignores late save success/failure after %s without discovering the old account',async boundary=>{
   for(const failure of [false,true]){
     const props=fixture(),pending=deferred<ProviderConnectionSummary>();props.onSave.mockReturnValue(pending.promise);
     const view=render(<ProviderConfigDialog {...props}/>);edit();save();
     await waitFor(()=>expect(props.onSave).toHaveBeenCalledOnce());
     if(boundary==='switch'){
       fireEvent.click(screen.getByRole('button',{name:'取消'}));
       fireEvent.click(screen.getByRole('button',{name:/^Fixture B，/}));
       fireEvent.click(screen.getByRole('button',{name:/^Fixture A，/}));
     }else if(boundary==='reopen'){
       view.rerender(<ProviderConfigDialog {...props} open={false}/>);view.rerender(<ProviderConfigDialog {...props}/>);
     }else fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'newer-fake'}});
     await act(async()=>{if(failure)pending.reject(new Error('late save failure'));else pending.resolve(connection);});
     expect(props.onDiscover).not.toHaveBeenCalled();
     expect(screen.queryByText('连接已保存',{exact:true})).toBeNull();
     expect(screen.queryByRole('alert')).toBeNull();
     if(boundary==='edit')expect(screen.getByLabelText('连接 API Key')).toHaveValue('newer-fake');
     view.unmount();
   }
 });
 it.each([false,true])('ignores late discovery completion/failure after modal unmount (%s)',async failure=>{
   const props=fixture(),pending=deferred<void>();props.onDiscover.mockReturnValue(pending.promise);
   const view=render(<ProviderConfigDialog {...props}/>);edit();save();
   await waitFor(()=>expect(props.onDiscover).toHaveBeenCalledOnce());
   view.rerender(<ProviderConfigDialog {...props} open={false}/>);view.rerender(<ProviderConfigDialog {...props}/>);
   await act(async()=>{if(failure)pending.reject(new Error('late discovery failure'));else pending.resolve();});
   expect(screen.queryByText('连接已保存',{exact:true})).toBeNull();expect(screen.queryByRole('alert')).toBeNull();
   expect(props.onDiscover).toHaveBeenCalledOnce();
 });
 it('finishes a normal delayed save and discovery once, without invalidating itself during busy rerenders',async()=>{
   const props=fixture(),saving=deferred<ProviderConnectionSummary>(),discovering=deferred<void>();
   props.onSave.mockReturnValue(saving.promise);props.onDiscover.mockReturnValue(discovering.promise);
   const view=render(<ProviderConfigDialog {...props}/>);edit();
   fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'fake-only'}});
   const count=props.onContextChange.mock.calls.length;
   save();view.rerender(<ProviderConfigDialog {...props} busy/>);
   await act(async()=>saving.resolve(connection));
   expect(props.onDiscover).toHaveBeenCalledOnce();expect(props.onContextChange).toHaveBeenCalledTimes(count);
   view.rerender(<ProviderConfigDialog {...props}/>);
   await act(async()=>discovering.resolve());
   expect(props.onSave).toHaveBeenCalledOnce();expect(props.onDiscover).toHaveBeenCalledOnce();
   expect(screen.getByText('连接已保存',{exact:true})).toBeVisible();
   expect(screen.queryByLabelText('连接 API Key')).toBeNull();
 });
});
