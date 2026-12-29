import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { BlenderSceneSettings } from '../videoStudio/modeling/BlenderSceneSettings';

afterEach(cleanup);
const makePlan = () => webModelingPlanSchema.parse({ version: 1, objects: [{ name: '部件', shape: 'cube' }] });
function setup(disabled = false, plan = makePlan()) {
  const onChange = vi.fn();
  const view = render(<BlenderSceneSettings plan={plan} selected={0} disabled={disabled} onChange={onChange} />);
  fireEvent.click(screen.getByText('Blender 场景设置'));
  return { ...view, onChange, plan };
}

describe('B34 Blender scene settings', () => {
  it('does not materialize defaults on mount/open and emits once per actual edit', () => {
    const { onChange, plan, rerender } = setup();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('渲染引擎'), { target: { value: 'cycles' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.blender).toMatchObject({ engine: 'cycles', worldStrength: 1, lights: [] });
    expect(next.objects).toBe(plan.objects);
    expect(plan.blender).toBeUndefined();
    rerender(<BlenderSceneSettings plan={next} selected={0} disabled={false} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('世界亮度'), { target: { value: '2' } });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0].blender.engine).toBe('cycles');
    expect(screen.getByText(/Three 仅提供近似预览/)).toBeTruthy();
  });
  it.each([['世界亮度', '-1'], ['世界亮度', '11'], ['金属度', '1.1'], ['倒角', '-0.1'], ['自发光强度', '6']])('rejects %s=%s', (label, value) => {
    const { onChange } = setup();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  it('adds a valid bounded light and validates energy, coordinates, target and names', () => {
    const { onChange, rerender } = setup();
    fireEvent.click(screen.getByRole('button', { name: '添加灯光' }));
    const next = onChange.mock.calls[0][0];
    expect(webModelingPlanSchema.safeParse(next).success).toBe(true);
    rerender(<BlenderSceneSettings plan={next} selected={0} disabled={false} onChange={onChange} />);
    onChange.mockClear();
    for (const [label, value] of [['灯光 1 能量', '10001'], ['灯光 1 位置 X', '21'], ['灯光 1 尺寸', '0']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.change(screen.getByLabelText('灯光 1 名称'), { target: { value: ' ' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('灯光 1 能量'), { target: { value: '200' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].blender.lights[0].energy).toBe(200);
  });
  it('validates directional targets against the schema', () => {
    const { onChange, rerender } = setup();
    fireEvent.click(screen.getByRole('button', { name: '添加灯光' }));
    const next = onChange.mock.calls[0][0];
    next.blender.lights[0].position = [0, 0, 1];
    rerender(<BlenderSceneSettings plan={next} selected={0} disabled={false} onChange={onChange} />);
    onChange.mockClear();
    fireEvent.change(screen.getByLabelText('灯光 1 目标 Z'), { target: { value: '1' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/设置未应用/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('灯光 1 类型'), { target: { value: 'point' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('enforces the 16 light budget', () => {
    const plan = makePlan();
    plan.blender = { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: 1, ground: true,
      lights: Array.from({ length: 16 }, (_, i) => ({ name: `灯${i}`, type: 'area', color: '#ffffff', energy: 100, position: [1, 2, 3], target: [0, 0, 0], size: 2 })) };
    const { onChange } = setup(false, plan);
    expect((screen.getByRole('button', { name: '添加灯光' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '添加灯光' }));
    expect(onChange).not.toHaveBeenCalled();
  });
  it('updates surface without touching other objects or adding blender defaults', () => {
    const { onChange, plan } = setup();
    fireEvent.change(screen.getByLabelText('金属度'), { target: { value: '.8' } });
    const next = onChange.mock.calls[0][0];
    expect(next.objects[0].surface).toEqual({ metallic: .8, bevel: 0, smooth: true, emission: 0 });
    expect(next.blender).toBeUndefined();
    expect(plan.objects[0].surface).toBeUndefined();
    expect(webModelingPlanSchema.safeParse(next).success).toBe(true);
  });
  it('edits generic coating, scattering and procedural detail on the selected surface only',()=>{
    const {onChange,plan,rerender}=setup();
    fireEvent.change(screen.getByLabelText('表面清漆 / 水膜'),{target:{value:'.25'}});
    const next=onChange.mock.calls[0][0];expect(next.objects[0].surface.coatWeight).toBe(.25);expect(plan.objects[0].surface).toBeUndefined();
    rerender(<BlenderSceneSettings plan={next} selected={0} disabled={false} onChange={onChange}/>);
    fireEvent.click(screen.getByLabelText('程序化微表面（非外部贴图）'));
    const detailed=onChange.mock.calls.at(-1)![0];expect(detailed.objects[0].surface.microstructure).toEqual({scale:250,height:.0002,roughnessVariation:.05});
    rerender(<BlenderSceneSettings plan={detailed} selected={0} disabled={false} onChange={onChange}/>);
    fireEvent.change(screen.getByLabelText('微表面频率'),{target:{value:'900'}});
    expect(onChange.mock.calls.at(-1)![0].objects[0].surface.microstructure.scale).toBe(900);
    onChange.mockClear();fireEvent.change(screen.getByLabelText('次表面权重'),{target:{value:'.5'}});expect(onChange).not.toHaveBeenCalled();
  });
  it('guards all writes while disabled, including synthetic change events', () => {
    const { onChange, container } = setup(true);
    fireEvent.change(screen.getByLabelText('渲染引擎'), { target: { value: 'cycles' } });
    fireEvent.change(screen.getByLabelText('金属度'), { target: { value: '.8' } });
    fireEvent.click(screen.getByRole('button', { name: '添加灯光' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(container.querySelector('fieldset')?.disabled).toBe(true);
  });
  it('edits quality, device, ground and smooth with one callback each', () => {
    const { onChange } = setup();
    fireEvent.change(screen.getByLabelText('渲染质量'), { target: { value: 'final' } });
    expect(onChange.mock.calls.at(-1)?.[0].blender.quality).toBe('final');
    fireEvent.change(screen.getByLabelText('计算设备'), { target: { value: 'gpu' } });
    expect(onChange.mock.calls.at(-1)?.[0].blender.device).toBe('gpu');
    fireEvent.click(screen.getByLabelText('启用地面'));
    expect(onChange.mock.calls.at(-1)?.[0].blender.ground).toBe(false);
    fireEvent.click(screen.getByLabelText('平滑着色'));
    expect(onChange.mock.calls.at(-1)?.[0].objects[0].surface.smooth).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(4);
  });
  it('reflects external normal/history updates without an extra callback', () => {
    const { onChange, plan, rerender } = setup();
    const next = { ...plan, objects: [{ ...plan.objects[0], surface: { metallic: .4, bevel: .2, smooth: false, emission: 2 } }] };
    rerender(<BlenderSceneSettings plan={next} selected={0} disabled={false} onChange={onChange} />);
    expect((screen.getByLabelText('金属度') as HTMLInputElement).value).toBe('0.4');
    expect((screen.getByLabelText('平滑着色') as HTMLInputElement).checked).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});
