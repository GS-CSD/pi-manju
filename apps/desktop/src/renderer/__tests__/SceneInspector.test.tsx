import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SceneInspector } from '../videoStudio/modeling/SceneInspector';
import { ScenePlanEditor } from '../videoStudio/modeling/ScenePlanEditor';

afterEach(cleanup);

describe('scene inspector workspace', () => {
  it('shows properties first and keeps auxiliary state when changing panels', () => {
    function History() {
      const [value, setValue] = useState('');
      return <input aria-label="历史查询" value={value} onChange={event => setValue(event.target.value)}/>;
    }
    const versions = vi.fn(active => <p>{active ? '版本已激活' : '版本未激活'}</p>);
    render(<SceneInspector properties={<p>对象属性</p>} versions={versions} history={<History/>}/>);
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
    expect(screen.getByRole('tabpanel').textContent).toBe('对象属性');
    expect(versions).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('tab', { name: '截图与复核' }));
    fireEvent.change(screen.getByLabelText('历史查询'), { target: { value: '当前镜头' } });
    fireEvent.click(screen.getByRole('tab', { name: '版本与优化' }));
    expect(versions).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('tabpanel').textContent).toBe('版本已激活');
    fireEvent.click(screen.getByRole('tab', { name: '截图与复核' }));
    expect((screen.getByLabelText('历史查询') as HTMLInputElement).value).toBe('当前镜头');
    const tab = screen.getByRole('tab', { name: '截图与复核' });
    expect(tab.getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id);
  });

  it('supports arrow, Home and End keys with a single tabbable selected tab', () => {
    render(<SceneInspector properties="属性" versions={() => '版本'} history="记录"/>);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[2], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabs[0]);
    fireEvent.keyDown(tabs[0], { key: 'End' });
    expect(document.activeElement).toBe(tabs[2]);
    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
    expect(tabs.map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  it('omits unavailable tabs and falls back to properties when a panel disappears', () => {
    const view = render(<SceneInspector properties="属性" history="记录"/>);
    expect(screen.queryByRole('tab', { name: '版本与优化' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '截图与复核' }));
    view.rerender(<SceneInspector properties="属性"/>);
    expect(screen.getByRole('tabpanel').textContent).toBe('属性');
    expect(screen.getByRole('tab').tabIndex).toBe(0);
  });

  it('preserves unsaved scene edits and locks version actions without saving or running tools', () => {
    const save = vi.fn();
    const versions = vi.fn((blocked: boolean, active: boolean) => <p>{blocked ? '版本动作锁定' : '版本可用'} / {String(active)}</p>);
    render(<ScenePlanEditor node={{ id: 'scene', params: {}, capabilityId: 'model.generate' } as any}
      disabled={false} onSave={save} versionPanel={versions} reviewHistory={<p>复核列表</p>}/>);
    const inspector = screen.getByRole('complementary', { name: '场景检查器' });
    fireEvent.change(screen.getByLabelText('添加场景物体'), { target: { value: 'cube' } });
    fireEvent.change(screen.getByLabelText('location X'), { target: { value: '2' } });
    fireEvent.click(within(inspector).getByRole('tab', { name: '版本与优化' }));
    expect(versions).toHaveBeenLastCalledWith(true, true);
    expect(screen.getByRole('tabpanel').textContent).toContain('版本动作锁定');
    fireEvent.click(within(inspector).getByRole('tab', { name: '截图与复核' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('复核列表');
    fireEvent.click(within(inspector).getByRole('tab', { name: '场景属性' }));
    expect((screen.getByLabelText('location X') as HTMLInputElement).value).toBe('2');
    expect(save).not.toHaveBeenCalled();
  });
});
