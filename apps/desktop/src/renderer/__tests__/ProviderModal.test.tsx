import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddProviderWizard, OpenAiAccess, ProviderModal } from '../videoStudio/providers/cindy/AddProviderWizard';

afterEach(cleanup);
describe('provider modal controls',()=>{
  it('keeps a close control when the header also offers a custom action',()=>{
    const close=vi.fn();
    render(<ProviderModal title="选择供应商" busy={false} close={close} action={<button>自定义操作</button>}><p>列表</p></ProviderModal>);
    expect(screen.getByRole('button',{name:'自定义操作'})).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'关闭连接配置'}));
    expect(close).toHaveBeenCalledOnce();
  });
  it('focuses the form and restores the original trigger on unmount',()=>{
    const trigger=document.createElement('button');
    document.body.append(trigger);trigger.focus();
    const view=render(<ProviderModal title="编辑连接" busy={false} close={vi.fn()}><input aria-label="测试凭据"/></ProviderModal>);
    expect(screen.getByLabelText('测试凭据')).toHaveFocus();
    view.unmount();
    expect(trigger).toHaveFocus();trigger.remove();
  });
  it('does not close or change channel while the directory is busy',()=>{
    const choose=vi.fn(),cancel=vi.fn();
    render(<AddProviderWizard choose={choose} cancel={cancel} busy search="" setSearch={vi.fn()}/>);
    expect(screen.getByRole('button',{name:'关闭连接配置'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'没找到？添加自定义'})).toBeDisabled();
    expect(screen.getByRole('button',{name:'取消'})).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
    expect(cancel).not.toHaveBeenCalled();expect(choose).not.toHaveBeenCalled();
  });
  it('disables both account methods when the access chooser is busy',()=>{
    const choose=vi.fn();
    render(<OpenAiAccess choose={choose} back={vi.fn()} cancel={vi.fn()} busy/>);
    expect(screen.getByRole('button',{name:/ChatGPT 订阅/})).toBeDisabled();
    expect(screen.getByRole('button',{name:/OpenAI API/})).toBeDisabled();
    expect(screen.getByRole('button',{name:'取消'})).toBeDisabled();
    expect(choose).not.toHaveBeenCalled();
  });
});
