import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ModelingVersions } from '../videoStudio/modeling/ModelingVersions';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';

afterEach(cleanup);
const node = { id: 'scene', capabilityId: 'model.generate', params: {} } as StudioNode;
function fixture() {
  const flush = vi.fn().mockResolvedValue(true), choose = vi.fn();
  const bridge = {
    listModelingVersions: vi.fn().mockResolvedValue([{ sequence: 4, version: 2, objects: 1, cameras: 1, createdAt: '2026-12-07T02:00:00Z' }]),
    getNodeHistoryDetail: vi.fn().mockResolvedValue({ projectId: 'project', nodeId: node.id,
      snapshot: { node: { ...node, params: { modelingPlan: { version: 1, objects: [{ name: '主体', shape: 'cube' }] } } } } }),
  };
  return { flush, choose, bridge };
}

describe('embedded scene versions', () => {
  it('loads only when its inspector tab is activated and preserves the explicit baseline action', async () => {
    const f = fixture();
    const props = { bridge: f.bridge as unknown as VideoStudioBridge, projectId: 'project', node, flush: f.flush, blocked: false, onChoose: f.choose };
    const view = render(<ModelingVersions {...props} active={false}/>);
    expect(f.flush).not.toHaveBeenCalled();
    expect(f.bridge.listModelingVersions).not.toHaveBeenCalled();
    view.rerender(<ModelingVersions {...props} active/>);
    await waitFor(() => expect(f.bridge.getNodeHistoryDetail).toHaveBeenCalledWith({ projectId: 'project', sequence: 4 }));
    await waitFor(() => expect((screen.getByRole('button', { name: '基于此版向 Agent 提需求' }) as HTMLButtonElement).disabled).toBe(false));
    expect(f.choose).not.toHaveBeenCalled();
    view.rerender(<ModelingVersions {...props} active blocked/>);
    expect((screen.getByRole('button', { name: '基于此版向 Agent 提需求' }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<ModelingVersions {...props} active/>);
    fireEvent.click(screen.getByRole('button', { name: '基于此版向 Agent 提需求' }));
    expect(f.choose).toHaveBeenCalledWith(expect.objectContaining({ sequence: 4 }), expect.objectContaining({ objects: [expect.objectContaining({ name: '主体' })] }));
  });

  it('does not adopt history for another node in the redesigned panel', async () => {
    const f = fixture();
    f.bridge.getNodeHistoryDetail.mockResolvedValue({ projectId: 'project', nodeId: 'other', snapshot: { node: { ...node, params: { modelingPlan: { version: 1, objects: [] } } } } });
    render(<ModelingVersions bridge={f.bridge as unknown as VideoStudioBridge} projectId="project" node={node} flush={f.flush} blocked={false} active onChoose={f.choose}/>);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', '无法读取该场景版本。');
    expect((screen.getByRole('button', { name: '基于此版向 Agent 提需求' }) as HTMLButtonElement).disabled).toBe(true);
    expect(f.choose).not.toHaveBeenCalled();
  });
});
