import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderConfigDialog } from '../videoStudio/providers/ProviderConfigDialog';
import type { ProviderConnectionSummary } from '../../videoStudioService';

afterEach(cleanup);
const connection:ProviderConnectionSummary={schemaVersion:'jarvis.provider-profile.v2',id:'fixture-a',name:'Fixture A',baseUrl:'https://a.example/v1',manifestId:'custom',discoveryMode:'remote',approvedOrigins:['https://a.example'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},credentials:[{alias:'primary',enabled:true,health:{status:'unknown',failureCount:0}}]};
const failure=()=>Object.assign(new Error('private server details'),{code:'PROVIDER_CATALOG_REFRESH_FAILED'});
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(error:Error)=>void;const promise=new Promise<T>((ok,no)=>{resolve=ok;reject=no;});return {promise,resolve,reject};}
const fixture=()=>({open:true,bridgeAvailable:true,busy:false,models:[],providers:[connection,{...connection,id:'fixture-b',name:'Fixture B'}],onClose:vi.fn(),onDelete:vi.fn(),onDiscover:vi.fn().mockResolvedValue(undefined),onSave:vi.fn().mockResolvedValue(connection),onAddCredential:vi.fn(),onSetCredentialEnabled:vi.fn(),onDeleteCredential:vi.fn(),onSetCapabilityStatus:vi.fn(),onContextChange:vi.fn()});
describe('saved connection with independent catalog refresh',()=>{
 it('navigates after successful creation even if discovery fails, and retries only discovery',async()=>{
   const props={...fixture(),providers:[]};props.onDiscover.mockRejectedValueOnce(failure());
   render(<ProviderConfigDialog {...props} initialTemplateId="deepseek-text"/>);
   fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'fake-key-only'}});
   fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
   expect(await screen.findByText('连接已保存，模型目录读取失败。')).toBeVisible();
   expect(screen.queryByLabelText('连接 API Key')).toBeNull();
   expect(screen.queryByText(/请检查连接配置和服务端/)).toBeNull();
   expect(screen.queryByText('private server details')).toBeNull();
   expect(props.onSave).toHaveBeenCalledOnce();expect(props.onDiscover).toHaveBeenCalledOnce();
   fireEvent.click(screen.getByRole('button',{name:'重试读取模型'}));
   await waitFor(()=>expect(screen.queryByText('连接已保存，模型目录读取失败。')).toBeNull());
   expect(props.onSave).toHaveBeenCalledOnce();expect(props.onDiscover).toHaveBeenCalledTimes(2);
 });
 it('clears credential fields immediately after save resolves, before catalog settles',async()=>{
   const props=fixture(),pending=deferred<void>();props.onDiscover.mockReturnValue(pending.promise);
   render(<ProviderConfigDialog {...props}/>);
   fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
   fireEvent.change(screen.getByLabelText('连接 API Key'),{target:{value:'fake-key-only'}});
   fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
   await waitFor(()=>expect(props.onDiscover).toHaveBeenCalledOnce());
   expect(screen.getByLabelText('连接 API Key')).toHaveValue('');
   await act(async()=>pending.reject(failure()));
   expect(screen.getByText('连接已保存，模型目录读取失败。')).toBeVisible();
   expect(screen.queryByLabelText('连接 API Key')).toBeNull();
   expect(props.onSave).toHaveBeenCalledOnce();
 });
 it('catches direct refresh rejections, exposes refresh-only retry and discards a late retry error on A → B → A',async()=>{
   const props=fixture(),pending=deferred<void>();
   props.onDiscover.mockRejectedValueOnce(failure()).mockReturnValueOnce(pending.promise);
   render(<ProviderConfigDialog {...props}/>);
   fireEvent.click(screen.getByRole('button',{name:'读取模型'}));
   expect(await screen.findByText('模型目录读取失败，请检查连接与账号权限后重试。')).toBeVisible();
   fireEvent.click(screen.getByRole('button',{name:'重试读取模型'}));
   fireEvent.click(screen.getByRole('button',{name:/^Fixture B，/}));
   fireEvent.click(screen.getByRole('button',{name:/^Fixture A，/}));
   await act(async()=>pending.reject(failure()));
   expect(screen.queryByRole('alert')).toBeNull();
   expect(props.onSave).not.toHaveBeenCalled();expect(props.onDiscover).toHaveBeenCalledTimes(2);
 });
 it('does not navigate or show a late automatic discovery failure after closing and reopening',async()=>{
   const props=fixture(),pending=deferred<void>();props.onDiscover.mockReturnValue(pending.promise);
   const view=render(<ProviderConfigDialog {...props}/>);
   fireEvent.click(screen.getByRole('button',{name:'编辑连接'}));
   fireEvent.click(screen.getByRole('button',{name:'保存连接'}));
   await waitFor(()=>expect(props.onDiscover).toHaveBeenCalledOnce());
   view.rerender(<ProviderConfigDialog {...props} open={false}/>);view.rerender(<ProviderConfigDialog {...props}/>);
   await act(async()=>pending.reject(failure()));
   expect(screen.queryByRole('alert')).toBeNull();
   expect(screen.queryByText('连接已保存',{exact:true})).toBeNull();
   expect(props.onSave).toHaveBeenCalledOnce();expect(props.onDiscover).toHaveBeenCalledOnce();
 });
});
