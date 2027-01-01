import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiscoveryPreview } from '../videoStudio/providers/cindy/DiscoveryPreview';

afterEach(cleanup);
const input = { address:'https://fixture.example/v1', apiKey:'fake-key', disabled:false };
describe('provider discovery preview states',()=>{
  it('explains disabled discovery without making a request',()=>{
    const discover=vi.fn();
    render(<DiscoveryPreview {...input} disabled discover={discover}/>);
    expect(screen.getByRole('button',{name:'获取模型列表'})).toBeDisabled();
    expect(screen.getByText(/填写地址与 API Key/)).toBeVisible();
    expect(discover).not.toHaveBeenCalled();
  });
  it('announces loading, labels actual results and supports refresh',async()=>{
    let resolve!:(models:{id:string;name:string}[])=>void;
    const discover=vi.fn().mockImplementationOnce(()=>new Promise(r=>{resolve=r;})).mockResolvedValue([]);
    render(<DiscoveryPreview {...input} discover={discover}/>);
    fireEvent.click(screen.getByRole('button',{name:'获取模型列表'}));
    expect(screen.getByRole('status')).toHaveTextContent('正在读取');
    expect(screen.getByRole('button',{name:'正在获取…'})).toBeDisabled();
    await act(async()=>resolve([{id:'fixture-model-id',name:'Fixture model'}]));
    expect(screen.getByText('接口返回 · 已读取 1 个模型')).toBeVisible();
    expect(screen.getByText('fixture-model-id')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'刷新模型列表'}));
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('接口未返回可用模型'));
    expect(discover).toHaveBeenCalledTimes(2);
    expect(discover).toHaveBeenLastCalledWith({baseUrl:input.address,apiKey:input.apiKey});
  });
  it('offers a named retry after failure without displaying server secrets',async()=>{
    const discover=vi.fn().mockRejectedValueOnce(new Error('private-response')).mockResolvedValue([{id:'ok',name:'ok'}]);
    render(<DiscoveryPreview {...input} discover={discover}/>);
    fireEvent.click(screen.getByRole('button',{name:'获取模型列表'}));
    expect(await screen.findByRole('alert')).toHaveTextContent('检查地址和凭据后重试');
    expect(screen.queryByText('private-response')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'重试获取'}));
    expect(await screen.findByText('接口返回 · 已读取 1 个模型')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('discards stale results after changing credentials',async()=>{
    let resolve!:(models:{id:string;name:string}[])=>void;
    const discover=vi.fn(()=>new Promise<{id:string;name:string}[]>(r=>{resolve=r;}));
    const view=render(<DiscoveryPreview {...input} discover={discover}/>);
    fireEvent.click(screen.getByRole('button',{name:'获取模型列表'}));
    view.rerender(<DiscoveryPreview {...input} apiKey="different-fake-key" discover={discover}/>);
    await act(async()=>resolve([{id:'stale-model',name:'stale-model'}]));
    expect(screen.queryByText('stale-model')).toBeNull();
    expect(screen.getByRole('button',{name:'获取模型列表'})).toBeEnabled();
  });
  it.each(['address','save','reopen'] as const)('ignores late success and error after %s invalidation',async boundary=>{
    for(const fails of [false,true]){
      let resolve!:(models:{id:string;name:string}[])=>void;
      let reject!:(error:Error)=>void;
      const discover=vi.fn(()=>new Promise<{id:string;name:string}[]>((ok,no)=>{resolve=ok;reject=no;}));
      let view=render(<DiscoveryPreview {...input} discover={discover}/>);
      fireEvent.click(screen.getByRole('button',{name:'获取模型列表'}));
      if(boundary==='reopen'){
        view.unmount();view=render(<DiscoveryPreview {...input} discover={discover}/>);
      }else if(boundary==='save'){
        view.rerender(<DiscoveryPreview {...input} disabled discover={discover}/>);
        view.rerender(<DiscoveryPreview {...input} discover={discover}/>);
      }else view.rerender(<DiscoveryPreview {...input} address="https://different-fixture.example/v1" discover={discover}/>);
      await act(async()=>{if(fails)reject(new Error('late-failure'));else resolve([{id:'late-old-model',name:'late-old-model'}]);});
      expect(screen.queryByText('late-old-model')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button',{name:'获取模型列表'})).toBeEnabled();
      view.unmount();
    }
  });
});
