import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { webModelingPlanSchema, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { SceneAssembly } from '../videoStudio/modeling/SceneAssembly.jsx';
import { buildAssembly, models, nextGroup, readAssembly } from '../videoStudio/modeling/sceneAssembly';

afterEach(cleanup);
type Objects = WebModelingPlan['objects'];
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const append = () => screen.getByText('追加组合模型') as HTMLButtonElement;
const update = () => screen.getByText('更新选中组合') as HTMLButtonElement;
const desk = () => buildAssembly({ kind: 'desk', ...models.desk }, 'asm1_desk_1');

it.each(['desk', 'lamp', 'podium'] as const)('round trips %s with correct bounds at both size limits', kind => {
  const model = models[kind];
  for (const [size, depth, height] of [model.min, model.max]) {
    const params = { kind, size, depth, height, color: '#423422' };
    const objects = buildAssembly(params, nextGroup([], kind));
    const saved = webModelingPlanSchema.parse({ version: 1, objects }).objects;
    expect(Math.min(...objects.map(o => o.location[2] - o.scale[2]))).toBeCloseTo(0);
    expect(Math.max(...objects.map(o => o.location[2] + o.scale[2]))).toBeCloseTo(height);
    expect(Math.max(...objects.map(o => o.scale[0]))).toBeCloseTo(kind === 'desk' ? size / 2 : size);
    saved.forEach((o, i) => {
      expect(o.bodyType).toBe('fixed');
      expect(o.shape).toBe(kind === 'desk' ? 'cube' : 'cylinder');
      expect(readAssembly(saved, i)?.params).toEqual(params);
    });
  }
});

it('previews without editing, appends once with a fresh group and updates translated parts in place', () => {
  const onApply = vi.fn<(objects: Objects, selected: number) => void>();
  const props = { objects: desk(), selected: 2, disabled: false, onApply };
  const { rerender } = render(<SceneAssembly {...props} />);
  fireEvent.click(screen.getByText('示例组合模型（可选）'));
  change('组合宽度', '1.8');
  change('组合深度', '.85');
  change('组合主色', '#463426');
  expect(screen.getByText(/8 个部件 · 1.8 × 0.85/)).toBeTruthy();
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(append());
  expect(onApply).toHaveBeenCalledTimes(1);
  const [objects, index] = onApply.mock.calls[0];
  expect(index).toBe(8);
  expect(objects.slice(0, index)).toEqual(props.objects);
  expect(objects[index].bodyGroup).not.toBe(objects[0].bodyGroup);
  expect(objects[index].color).toBe('#463426');
  for (const o of objects.slice(index)) o.location = [o.location[0] + 3, o.location[1] - 1, o.location[2] + 2];
  objects.splice(10, 0, { ...objects[0], bodyGroup: undefined });
  rerender(<SceneAssembly {...props} objects={objects} selected={12} />);
  change('组合高度', '.95');
  fireEvent.click(update());
  expect(onApply).toHaveBeenCalledTimes(2);
  const [updated, selected] = onApply.mock.calls[1];
  expect(selected).toBe(12);
  expect(updated[10]).toBe(objects[10]);
  expect(updated.length).toBe(objects.length);
  expect(readAssembly(updated, selected)?.params.height).toBe(.95);
  expect(readAssembly(updated, selected)?.origin).toEqual([3, -1, 2]);
});

it('refuses altered, partial, hidden, animated or bound groups, including changes to unselected parts', () => {
  const objects = desk();
  for (const patch of [{ hidden: true }, { locked: true }, { bodyType: 'dynamic' }, { prompt: '手工' },
    { characterCardId: 'hero' }, { friction: .4 }, { name: '改名' }, { rotation: [1, 0, 0] },
    { location: [0, 0, 1] }, { scale: [.8, .38, .03] }, { color: '#eeeeee' }, { keyframes: [] }]) {
    expect(readAssembly([{ ...objects[0], ...patch }, ...objects.slice(1)] as Objects, 3)).toBeUndefined();
  }
  expect(readAssembly(objects.slice(1), 0)).toBeUndefined();
  expect(readAssembly([...objects, objects[0]], 1)).toBeUndefined();
  objects[1].locked = true;
  render(<SceneAssembly objects={objects} selected={2} disabled={false} onApply={vi.fn()} />);
  expect(screen.queryByText('更新选中组合')).toBeNull();
  expect(screen.getByText(/逐件编辑/)).toBeTruthy();
});

it('checks budget, invalid inputs, disabled state and translated bounds', () => {
  const objects = desk();
  while (objects.length < 27) objects.push({ ...objects[0], bodyGroup: undefined });
  const props = { objects, selected: 0, disabled: false, onApply: vi.fn() };
  const { rerender } = render(<SceneAssembly {...props} />);
  expect(append().disabled).toBe(true);
  change('组合模型类型', 'podium');
  expect(append().disabled).toBe(false);
  change('组合半径', '0');
  expect(append().disabled).toBe(true);
  change('组合半径', '.8');
  fireEvent.click(append());
  expect(props.onApply.mock.calls[0][0]).toHaveLength(32);
  rerender(<SceneAssembly {...props} disabled />);
  expect(append().disabled).toBe(true);
  objects.slice(0, 8).forEach(o => { o.location[0] += 19.3; });
  rerender(<SceneAssembly {...props} />);
  change('组合模型类型', 'desk');
  change('组合宽度', '2');
  expect(update().disabled).toBe(true);
});
