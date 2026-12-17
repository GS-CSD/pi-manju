import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScenePlanEditor } from '../videoStudio/modeling/ScenePlanEditor';
import type { StudioNode, WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

afterEach(cleanup);
const node: StudioNode = { id: 'scene', title: '场景', capabilityId: 'model.generate', capabilityVersion: '1', params: {}, inputs: {}, outputAssetIds: [], position: { x: 0, y: 0 }, approval: 'required', status: 'draft' };
const camera = { position: [6, -9, 6], target: [0, 0, 0], fov: 40 };

describe('camera panel integration', () => {
  it('creates two shots, switches independently, and only persists on explicit save', () => {
    const save = vi.fn();
    render(<ScenePlanEditor node={node} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增机位' }));
    const firstId = (screen.getByLabelText('当前场景机位') as HTMLSelectElement).value;
    fireEvent.change(screen.getByLabelText('机位名称'), { target: { value: '正面近景' } });
    fireEvent.change(screen.getByLabelText('机位视角 FOV'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: '正面' }));
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增机位' }));
    const secondId = (screen.getByLabelText('当前场景机位') as HTMLSelectElement).value;
    fireEvent.change(screen.getByLabelText('机位名称'), { target: { value: '侧面全景' } });
    fireEvent.change(screen.getByLabelText('机位视角 FOV'), { target: { value: '65' } });
    fireEvent.click(screen.getByRole('button', { name: '侧面' }));
    fireEvent.change(screen.getByLabelText('当前场景机位'), { target: { value: firstId } });
    expect((screen.getByLabelText('机位视角 FOV') as HTMLInputElement).value).toBe('30');
    fireEvent.change(screen.getByLabelText('当前场景机位'), { target: { value: secondId } });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存场景计划（不执行）' }));
    expect(save).toHaveBeenCalledOnce();
    const saved: WebModelingPlan = save.mock.calls[0][0];
    expect(saved.activeCameraId).toBe(secondId);
    expect(saved.cameras).toEqual([
      expect.objectContaining({ id: firstId, name: '正面近景', fov: 30, position: [0, -12, 2] }),
      expect.objectContaining({ id: secondId, name: '侧面全景', fov: 65, position: [12, 0, 2] }),
    ]);
    expect(saved.camera).toEqual({ position: [12, 0, 2], target: [0, 0, 0], fov: 65 });
  });
  it('restores removed shots and FOV on discard, and disables shot changes under execution lock', () => {
    const save = vi.fn(), legacy = { ...node, params: { modelingPlan: { version: 1, objects: [], camera } } };
    const view = render(<ScenePlanEditor node={legacy} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '移除机位' }));
    expect(screen.queryByLabelText('机位名称')).toBeNull();
    fireEvent.change(screen.getByLabelText('机位视角 FOV'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: '放弃未保存调整' }));
    expect((screen.getByLabelText('机位名称') as HTMLInputElement).value).toBe('机位 1');
    expect((screen.getByLabelText('机位视角 FOV') as HTMLInputElement).value).toBe('40');
    expect(save).not.toHaveBeenCalled();
    view.rerender(<ScenePlanEditor node={legacy} disabled={true} onSave={save} />);
    expect((screen.getByLabelText('当前场景机位') as HTMLSelectElement).closest('fieldset')?.disabled).toBe(true);
    expect((screen.getByRole('button', { name: '＋ 新增机位' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('rejects an empty shot name without modifying the saved plan', () => {
    const save = vi.fn();
    render(<ScenePlanEditor node={node} disabled={false} onSave={save} />);
    fireEvent.click(screen.getByRole('button', { name: '＋ 新增机位' }));
    fireEvent.change(screen.getByLabelText('机位名称'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '保存场景计划（不执行）' }));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('cameras.0.name');
  });
});
