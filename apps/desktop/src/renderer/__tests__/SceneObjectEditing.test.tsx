import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { StudioNode, WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { ScenePlanEditor } from '../videoStudio/modeling/ScenePlanEditor';

afterEach(cleanup);
const node: StudioNode = { id: 'objects', title: 'objects', capabilityId: 'model.generate', capabilityVersion: '1', params: { modelingPlan: { version: 1, objects: [{ name: '方块', shape: 'cube' }] } }, inputs: {}, position: { x: 0, y: 0 }, approval: 'required', status: 'draft', outputAssetIds: [] };

describe('object management in the scene editor', () => {
  it('locks properties, deletion, hiding and clearing while allowing unlock and independent copies', () => {
    const save = vi.fn();
    const view = render(<ScenePlanEditor node={node} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '锁定物体：方块' }));
    expect((screen.getByLabelText('物体名称') as HTMLInputElement).closest('fieldset')?.disabled).toBe(true);
    expect((screen.getByRole('button', { name: '清空场景' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '隐藏物体：方块' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('location X'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '复制选中物体' }));
    expect((screen.getByLabelText('物体名称') as HTMLInputElement).closest('fieldset')?.disabled).toBe(false);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存场景计划（不执行）' }));
    const plan: WebModelingPlan = save.mock.calls[0][0];
    expect(plan.objects).toEqual([
      expect.objectContaining({ name: '方块', locked: true, location: [0, 0, 0] }),
      expect.objectContaining({ name: '方块 副本 1', locked: false, hidden: false, location: [1.5, 0, 0] }),
    ]);
    view.rerender(<ScenePlanEditor node={{ ...node, params: { modelingPlan: JSON.parse(JSON.stringify(plan)) } }} disabled={false} onSave={save} />);
    expect((screen.getByLabelText('物体名称') as HTMLInputElement).value).toBe('方块 副本 1');
  });
  it('saves hidden state, restores it on reopen and can discard later visibility changes', () => {
    const save = vi.fn(), view = render(<ScenePlanEditor node={node} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '隐藏物体：方块' }));
    expect(screen.getByText('全部对象已隐藏')).toBeTruthy();
    expect((screen.getByRole('button', { name: '播放物理模拟' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '导出场景MP4到画布' }) as HTMLButtonElement).disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存场景计划（不执行）' }));
    const saved: WebModelingPlan = save.mock.calls[0][0];
    view.unmount();
    render(<ScenePlanEditor node={{ ...node, params: { modelingPlan: JSON.parse(JSON.stringify(saved)) } }} disabled={false} onSave={save} />);
    expect(screen.getByRole('button', { name: '显示物体：方块' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '显示物体：方块' }));
    fireEvent.click(screen.getByRole('button', { name: '放弃未保存调整' }));
    expect(screen.getByText('全部对象已隐藏')).toBeTruthy();
    expect(save).toHaveBeenCalledOnce();
  });
  it('persists copied compound actions and refuses partial deletion of an action group', () => {
    const save = vi.fn(), grouped = { ...node, params: { modelingPlan: { version: 1, objects: [{ name: '苹果', shape: 'apple', bodyGroup: 'fruit' }, { name: '果梗', shape: 'cylinder', bodyGroup: 'fruit' }], events: [{ time: 1, type: 'impulse', objectGroup: 'fruit', vector: [1, 0, 0] }] } } };
    render(<ScenePlanEditor node={grouped} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '复制整个组合' }));
    fireEvent.change(screen.getByLabelText('选中场景物体'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '删除选中物体' }));
    fireEvent.click(screen.getByRole('button', { name: '删除选中物体' }));
    expect(screen.getByRole('alert').textContent).toContain('不能删除部件');
    fireEvent.click(screen.getByRole('button', { name: '保存场景计划（不执行）' }));
    const saved: WebModelingPlan = save.mock.calls[0][0];
    expect(saved.objects).toHaveLength(4);
    expect(saved.events).toHaveLength(2);
    expect(saved.objects.slice(0,2).every(o=>o.bodyGroup==='fruit')).toBe(true);
    const copied=saved.objects[2].bodyGroup;
    expect(copied).not.toBe('fruit');
    expect(saved.objects[3].bodyGroup).toBe(copied);
    expect(saved.events?.map(e=>e.objectGroup)).toEqual(['fruit',copied]);
  });
});
