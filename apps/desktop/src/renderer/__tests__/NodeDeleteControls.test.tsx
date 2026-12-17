import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodeInspector } from '../videoStudio/canvas/StudioNodeInspector';
import { nodeTypes } from '../videoStudio/canvas/StudioFlow';

vi.mock('@xyflow/react', () => ({ useStore:()=>null, Handle: () => null, MarkerType: { ArrowClosed: 'arrowclosed' }, Position: { Left: 'left', Right: 'right' } }));
afterEach(cleanup);
const node = { id: 'scene', title: '测试场景', capabilityId: 'model.generate', params: {}, inputs: {}, status: 'draft', outputAssetIds: [] } as unknown as StudioNode;

it('keeps the inspector delete icon accessible, explicit and locked during tasks', () => {
  const remove = vi.fn();
  const props = { node, children: null, connections: null, agent: null, onClose: vi.fn(), onDelete: remove };
  const view = render(<StudioNodeInspector {...props} deleteDisabled/>);
  const button = screen.getByRole('button', { name: '删除节点（Delete / Backspace）' });
  expect(button.textContent).toBe('');
  expect(button.getAttribute('title')).toBe('删除节点，可撤销');
  fireEvent.click(button); expect(remove).not.toHaveBeenCalled();
  view.rerender(<StudioNodeInspector {...props} deleteDisabled={false}/>);
  fireEvent.click(button); expect(remove).toHaveBeenCalledOnce();
});

it('deletes only the clicked node without triggering card opening, while respecting task locks', () => {
  const remove = vi.fn(), open = vi.fn();
  const Card = nodeTypes.studio;
  const data = { node, title: node.title, onDelete: remove, onOpen: open, onInput: vi.fn(), onContinue: vi.fn(), onPromptChange: vi.fn(), timeline: [], nextPorts: [], connectedInputs: [], connectedOutputs: [], incomingCount: 0, outgoingCount: 0, deleteLocked: true };
  const view = render(<div onClick={open}><Card {...({ data, selected: false } as any)}/></div>);
  const button = screen.getByRole('button', { name: `删除节点：${node.title}` });
  expect(button.textContent).toBe('');
  fireEvent.click(button); expect(remove).not.toHaveBeenCalled();
  open.mockClear();
  view.rerender(<div onClick={open}><Card {...({ data: { ...data, deleteLocked: false }, selected: false } as any)}/></div>);
  fireEvent.click(button);
  expect(remove).toHaveBeenCalledOnce(); expect(open).not.toHaveBeenCalled();
});
