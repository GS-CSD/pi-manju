import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiscoveredModel } from '@jarvis/runtime/videoStudio/providerHub';
import { ProviderModelCatalog } from '../videoStudio/providers/ProviderModelCatalog';
import { ProviderConfigDialog } from '../videoStudio/providers/ProviderConfigDialog';
import type { ProviderConnectionSummary } from '../../videoStudioService';
import type { CatalogPresentation } from '../videoStudio/providers/catalogPresentation';

afterEach(cleanup);
const model:DiscoveredModel={connectionId:'fixture',remoteId:'test-model',displayName:'Test Model',rawMetadata:{},discoveredAt:'2027-01-01T00:00:00Z',capabilities:[{id:'image.generate',operationId:'image.generate',source:'manual',verified:false,status:'suggested'}]};
const fixture=()=>({models:[model],defaults:[],chosen:[],onChoose:vi.fn(),remote:true,existing:true,includeMissing:false,onIncludeMissing:vi.fn(),busy:false,refresh:vi.fn(),review:vi.fn().mockResolvedValue(undefined)});
const attemptedAt='2027-01-02T00:00:00Z',lastSuccessAt='2027-01-01T00:00:00Z';
describe('catalog source and account-scoped refresh presentation',()=>{
  it.each(['empty','error'] as const)('labels a retained catalog as previous results after %s',state=>{
    const props=fixture();
    render(<ProviderModelCatalog {...props} catalogSummary={{catalogRefresh:{state,attemptedAt,lastSuccessAt}}}/>);
    expect(screen.getByRole('status')).toHaveTextContent('不是本次返回结果');
    expect(screen.getByText('Test Model')).toBeVisible();
    expect(props.review).not.toHaveBeenCalled();
  });
  it('does not present old approvals when the account has no successful snapshot',()=>{
    const props=fixture();
    render(<ProviderModelCatalog {...props} models={[{...model,capabilities:[{...model.capabilities[0],verified:true,status:'confirmed'}]}]} catalogSummary={{catalogRefresh:{state:'error',attemptedAt}}}/>);
    expect(screen.getByRole('status')).toHaveTextContent('当前没有此账号可用的成功目录');
    expect(screen.queryByText('Test Model')).toBeNull();
    expect(screen.queryByText('已确认')).toBeNull();
    expect(props.review).not.toHaveBeenCalled();
  });
  it.each(['preset','manual'] as const)('does not call %s models live API results',catalogSource=>{
    render(<ProviderModelCatalog {...fixture()} catalogSummary={{catalogSource}}/>);
    expect(screen.getByText(/非接口实时返回/)).toBeVisible();
  });
  it('retains an explicit capability decision and never approves on discovery alone',()=>{
    const props=fixture();render(<ProviderModelCatalog {...props} operationIds={['image.generate']}/>);
    expect(screen.getByText('待确认')).toBeVisible();expect(props.review).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'配置模型 test-model'}));
    fireEvent.click(screen.getByRole('button',{name:'确认能力 test-model image.generate'}));
    expect(props.review).toHaveBeenCalledWith({connectionId:'fixture',modelId:'test-model',capabilityId:'image.generate',status:'confirmed'});
  });
  it.each([undefined,'unknown.operation','invalid/operation'])('does not claim a model is confirmed without a legal operation (%s)',operationId=>{
    const props=fixture();
    render(<ProviderModelCatalog {...props} operationIds={['image.generate']} models={[{...model,capabilities:[{...model.capabilities[0],operationId,verified:true,status:'confirmed'}]}]}/>);
    expect(screen.getByText('无可用操作')).toBeVisible();
    expect(screen.queryByText('已确认')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'配置模型 test-model'}));
    expect(screen.getByText('无可用操作 · 不可执行')).toBeVisible();
    expect(screen.queryByRole('button',{name:'确认能力 test-model image.generate'})).toBeNull();
    expect(props.review).not.toHaveBeenCalled();
  });
  it('passes optional summary fields through the connection UI and clears old approvals on invalidation',()=>{
    const connection:ProviderConnectionSummary & CatalogPresentation={schemaVersion:'jarvis.provider-profile.v2',id:'fixture',name:'Fixture account',baseUrl:'https://fixture.example',manifestId:'fixture',discoveryMode:'remote',approvedOrigins:['https://fixture.example'],allowPrivateNetwork:false,fixedHeaders:{},fixedQuery:{},credentials:[],catalogSource:'remote',catalogRefresh:{state:'error',attemptedAt,lastSuccessAt}};
    const props={open:true,bridgeAvailable:true,busy:false,providers:[connection],models:[model],onClose:vi.fn(),onDelete:vi.fn(),onDiscover:vi.fn(),onSave:vi.fn(),onAddCredential:vi.fn(),onSetCredentialEnabled:vi.fn(),onDeleteCredential:vi.fn(),onSetCapabilityStatus:vi.fn()};
    const view=render(<ProviderConfigDialog {...props}/>);
    expect(screen.getByText(/不是本次返回结果/)).toBeVisible();
    view.rerender(<ProviderConfigDialog {...props} providers={[{...connection,catalogRefresh:{state:'empty',attemptedAt}}]}/>);
    expect(screen.queryByText('Test Model')).toBeNull();
    expect(screen.queryByText('已确认')).toBeNull();
    expect(screen.getByText(/当前没有此账号可用的成功目录/)).toBeVisible();
  });
});
