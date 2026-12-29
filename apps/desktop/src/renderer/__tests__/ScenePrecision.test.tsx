import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
// Explicit JSX resolution avoids matching scenePrecision.ts on Windows.
import { ScenePrecision } from '../videoStudio/modeling/ScenePrecision.jsx';
import { applyPrecision } from '../videoStudio/modeling/scenePrecision';
import { createSceneGeometry } from '../videoStudio/modeling/sceneGeometry';

const make = (): WebModelingPlan['objects'] => {
  const part = { name: '底座', shape: 'cube', bodyGroup: 'pair', color: '#abcdef', roughness: .4,
    scale: [1, 1, 1], rotation: [0, 0, 0], location: [.2, -.3, 2.4], friction: .7, prompt: '保留' } satisfies WebModelingPlan['objects'][number];
  return [part, { ...part, name: '把手', location: [1.3, 2, 4] },
    { ...part, name: '参照', bodyGroup: undefined, locked: true, location: [3, 4, 5] }];
};
const selection = () => ({ objects: make(), selected: 1, group: true, motions: undefined });
afterEach(cleanup);

it('changes only the selected part by default and applies one immutable group edit per click', () => {
  const objects = make(), onApply = vi.fn();
  render(<ScenePrecision objects={objects} selected={1} disabled={false} motions={undefined} onApply={onApply} />);
  fireEvent.click(screen.getByText('精确工具'));
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change('偏移 X', '2'); change('偏移 Y', '-1'); change('偏移 Z', '3');
  fireEvent.click(screen.getByText('应用偏移'));
  expect(onApply.mock.calls[0][0][0]).toBe(objects[0]);
  expect(onApply.mock.calls[0][0][1].location).toEqual([3.3, 1, 7]);
  change('操作范围', 'group'); change('网格步长', '1');
  fireEvent.click(screen.getByText('贴网格'));
  const snapped = onApply.mock.calls[1][0];
  expect(snapped[0].location).toEqual([0, 0, 2]);
  expect(snapped[1].location).toEqual([1.1, 2.3, 3.6]);
  change('材质预设', '2'); fireEvent.click(screen.getByText('应用材质'));
  expect(onApply).toHaveBeenCalledTimes(3);
  const colored = onApply.mock.calls[2][0];
  for (const i of [0, 1]) expect(colored[i]).toEqual({ ...objects[i], color: '#df5044', roughness: .18 });
  expect(colored[2]).toBe(objects[2]);
  expect(objects).toEqual(make());
});

it('applies group offsets once, with no history entry for overflow or disabled edits', () => {
  const objects = make(), onApply = vi.fn();
  const props = { objects, selected: 0, motions: undefined, onApply };
  const { rerender } = render(<ScenePrecision {...props} disabled={false} />);
  fireEvent.click(screen.getByText('精确工具'));
  fireEvent.change(screen.getByLabelText('操作范围'), { target: { value: 'group' } });
  const x = screen.getByLabelText('偏移 X');
  const button = screen.getByText('应用偏移');
  fireEvent.change(x, { target: { value: '19' } });
  fireEvent.click(button);
  expect(screen.getByRole('alert').textContent).toContain('未应用');
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.change(x, { target: { value: '1' } });
  fireEvent.click(button);
  expect(onApply.mock.calls[0][0].map((o: typeof objects[number]) => o.location[0])).toEqual([1.2, 2.3, 3]);
  rerender(<ScenePrecision {...props} disabled />);
  fireEvent.click(button);
  expect(onApply).toHaveBeenCalledTimes(1);
});

it('uses visible original indices, including read-only references, and seats the group on top', async () => {
  const objects = make(), onApply = vi.fn();
  objects.unshift({ ...objects[2], name: '隐藏', hidden: true });
  render(<ScenePrecision objects={objects} selected={2} disabled={false} motions={undefined} onApply={onApply} />);
  fireEvent.click(screen.getByText('精确工具'));
  fireEvent.change(screen.getByLabelText('操作范围'), { target: { value: 'group' } });
  const select = screen.getByLabelText('对齐参照') as HTMLSelectElement;
  expect([...select.options].map(o => o.value)).toEqual(['', '3']);
  fireEvent.change(select, { target: { value: '3' } });
  const button = screen.getByText('贴顶') as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  expect(onApply.mock.calls[0][0].map((o: typeof objects[number]) => o.location[2])).toEqual([5, 7, 8.6, 5]);
});

it('rejects protected members, motion groups, invalid steps and overflow without partial edits', () => {
  const s = selection();
  expect(() => applyPrecision(s, { type: 'offset', delta: [19, 0, 0] })).toThrow('-20');
  expect(s.objects).toEqual(make());
  for (const step of [NaN, Infinity, 0, -1]) expect(() => applyPrecision(s, { type: 'snap', step })).toThrow('步长');
  for (const flag of ['hidden', 'locked'] as const) {
    const protectedGroup = selection();
    protectedGroup.objects[0][flag] = true;
    expect(() => applyPrecision(protectedGroup, { type: 'material', preset: 0 })).toThrow('锁定');
  }
  for (const group of [true, false]) expect(() => applyPrecision({ ...s, group,
    motions: [{ bodyGroup: 'pair', easing: 'linear', keyframes: [] }] }, { type: 'ground' })).toThrow('运动轨迹');
  expect(applyPrecision(s, { type: 'offset', delta: [0, 0, 0] })).toBe(s.objects);
});

it.each(['sphere', 'cube', 'cone', 'apple', 'torus', 'cylinder'] as const)('matches precise mesh bounds for rotated, scaled %s', async shape => {
  const T = await import('three');
  const s = selection();
  s.group = false;
  const item = s.objects[1];
  item.shape = shape; item.scale = [2, .3, 1.7]; item.rotation = [.72, -.28, .55];
  const mesh = new T.Mesh(createSceneGeometry(T, shape), new T.MeshBasicMaterial());
  mesh.rotation.set(...item.rotation); mesh.scale.fromArray(item.scale); mesh.position.fromArray(item.location);
  const box = new T.Box3().setFromObject(mesh, true);
  const grounded = applyPrecision(s, { type: 'ground' }, T);
  expect(grounded[1].location[2]).toBeCloseTo(item.location[2] - box.min.z, 10);
  for (const axis of [0, 1, 2] as const) {
    const result = applyPrecision(s, { type: 'align', axis, reference: 2 }, T);
    expect(result[1].location[axis]).toBeCloseTo(item.location[axis] + s.objects[2].location[axis] - box.getCenter(new T.Vector3()).getComponent(axis), 10);
  }
  mesh.geometry.dispose(); mesh.material.dispose();
});
