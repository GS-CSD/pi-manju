import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import { FrameDraftDialog } from '../videoStudio/canvas/FrameDraftDialog';

const storageKey = 'pi-manju.frame-draft.motion-presets.v1';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.removeItem(storageKey);
});

function fixture() {
  const images = Array.from({ length: 9 }, (_, index): StudioAsset => ({
    id: `id${index}`, name: `图片${index}`, kind: 'image', createdAt: '2026-01-01T00:00:00Z',
    uri: `file:///C:/studio/.jarvis-video-studio-preview/outputs/project/node/${index}.png`,
    provenance: { source: 'generated', parentAssetIds: [] },
  }));
  return { images, locked: false, error: '', onCancel: vi.fn(), onCreate: vi.fn() };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const prompt = (n: number) => screen.getByRole<HTMLTextAreaElement>('textbox', { name: `镜头 ${n} 运镜提示词` });

describe('FrameDraftDialog', () => {
  it('preselects the requested frame and preserves individual edits in selection order', () => {
    const props = fixture();
    render(<FrameDraftDialog {...props} initialAssetId="id4"/>);
    expect(screen.getByAltText('首帧：图片4').getAttribute('src')).toBe('/api/jarvis/studio-image/project/node/4.png');
    expect(screen.getByText(/生成视频需另行批准/)).toBeTruthy();
    fireEvent.change(prompt(1), { target: { value: '缓慢上移' } });
    fireEvent.click(button('选择 图片1'));
    fireEvent.click(button('环绕'));
    expect(prompt(2).value).toContain('绕主体');
    const edited = prompt(2).value + '镜头稍微上扬。';
    fireEvent.change(prompt(2), { target: { value: edited } });
    fireEvent.click(button('镜头 1'));
    expect(prompt(1).value).toBe('缓慢上移');
    fireEvent.click(button('镜头 2'));
    expect(prompt(2).value).toBe(edited);
    expect(props.onCreate).not.toHaveBeenCalled();
    fireEvent.click(button('创建 2 个草稿'));
    expect(props.onCreate).toHaveBeenCalledWith([{ assetId: 'id4', prompt: '缓慢上移' }, { assetId: 'id1', prompt: edited }]);
  });

  it('limits selection to eight, renumbers after removal and blocks empty prompts', () => {
    const props = fixture();
    render(<FrameDraftDialog {...props} initialAssetId="missing"/>);
    expect(button('创建 0 个草稿').disabled).toBe(true);
    for (let i = 0; i < 8; i++) fireEvent.click(button(`选择 图片${i}`));
    expect(button('选择 图片8').disabled).toBe(true);
    fireEvent.change(prompt(8), { target: { value: '跟拍' } });
    fireEvent.click(button('取消选择 图片0'));
    expect(prompt(7).value).toBe('跟拍');
    fireEvent.click(button('选择 图片8'));
    fireEvent.change(prompt(8), { target: { value: '   ' } });
    expect(button('创建 8 个草稿').disabled).toBe(true);
    fireEvent.click(button('拉远'));
    expect(button('创建 8 个草稿').disabled).toBe(false);
  });

  it('excludes unavailable images and prevents stale or locked submissions', () => {
    const props = fixture();
    const { rerender } = render(<FrameDraftDialog {...props} initialAssetId="id0" locked error="创建失败"/>);
    expect(screen.getByRole('alert').textContent).toBe('创建失败');
    expect(prompt(1).disabled).toBe(true);
    expect(button('选择 图片1').disabled).toBe(true);
    fireEvent.click(button('创建 1 个草稿'));
    expect(props.onCreate).not.toHaveBeenCalled();
    rerender(<FrameDraftDialog {...props} images={[
      { ...props.images[0], uri: 'javascript:invalid' }, { ...props.images[1], kind: 'video' },
      { ...props.images[2], uri: 'https://example.org/outside.png' },
    ]}/>);
    expect(screen.getByText(/项目中暂无可用图片/)).toBeTruthy();
    expect(button('创建 1 个草稿').disabled).toBe(true);
  });

  it('prevents committing a broken first frame until it is removed', () => {
    const props = fixture();
    render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    fireEvent.error(screen.getByAltText('首帧：图片0'));
    expect(screen.getByRole('alert').textContent).toContain('首帧无法读取');
    fireEvent.click(button('选择 图片1'));
    expect(button('创建 2 个草稿').disabled).toBe(true);
    fireEvent.click(button('取消选择 图片0'));
    expect(button('创建 1 个草稿').disabled).toBe(false);
  });

  it('moves whole shots, keeps the edited image and submits the displayed order', () => {
    const props = fixture();
    render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    expect(button('前移当前镜头').disabled).toBe(true);
    expect(button('后移当前镜头').disabled).toBe(true);
    fireEvent.change(prompt(1), { target: { value: '甲' } });
    fireEvent.click(button('选择 图片1'));
    fireEvent.change(prompt(2), { target: { value: '乙' } });
    fireEvent.click(button('选择 图片2'));
    fireEvent.change(prompt(3), { target: { value: ' 丙 ' } });
    const first = button('镜头 1');
    fireEvent.dragStart(first);
    fireEvent.dragOver(button('镜头 3'));
    fireEvent.drop(button('镜头 3'));
    expect(button('镜头 3')).toBe(first);
    expect(document.activeElement).toBe(first);
    expect(prompt(2).value).toBe(' 丙 ');
    fireEvent.click(button('前移当前镜头'));
    expect(document.activeElement).toBe(button('镜头 1'));
    expect(button('前移当前镜头').disabled).toBe(true);
    fireEvent.click(button('后移当前镜头'));
    fireEvent.keyDown(button('镜头 2'), { key: 'ArrowRight', altKey: true });
    expect(document.activeElement).toBe(button('镜头 3'));
    expect(button('后移当前镜头').disabled).toBe(true);
    expect(screen.getByAltText('首帧：图片2')).toBeTruthy();
    fireEvent.click(button('创建 3 个草稿'));
    expect(props.onCreate).toHaveBeenCalledWith([
      { assetId: 'id1', prompt: '乙' }, { assetId: 'id0', prompt: '甲' }, { assetId: 'id2', prompt: '丙' },
    ]);
  });

  it('supports touch sorting at eight shots and rejects locked changes', () => {
    const props = fixture();
    const { rerender } = render(<FrameDraftDialog {...props}/>);
    for (let i = 0; i < 8; i++) fireEvent.click(button(`选择 图片${i}`));
    const last = button('镜头 8');
    const touch = { touches: [{ clientX: 10, clientY: 10 }] };
    const original = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => button('镜头 1') });
    try {
      fireEvent.touchStart(last, touch);
      fireEvent.touchMove(last, touch);
      fireEvent.touchEnd(last);
    } finally {
      if (original) Object.defineProperty(document, 'elementFromPoint', original);
      else Reflect.deleteProperty(document, 'elementFromPoint');
    }
    expect(button('镜头 1')).toBe(last);
    rerender(<FrameDraftDialog {...props} locked/>);
    expect(button('后移当前镜头').disabled).toBe(true);
    expect(last.draggable).toBe(false);
    fireEvent.keyDown(last, { key: 'ArrowRight', altKey: true });
    expect(button('镜头 1')).toBe(last);
  });

  it('persists named motions and confirms overwrites, replacements and deletion', () => {
    const props = fixture();
    const open = () => render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    const view = open();
    const name = screen.getByLabelText('自定义运镜名称');
    expect(button('保存运镜').disabled).toBe(true);
    fireEvent.change(name, { target: { value: ' 仰拍 ' } });
    fireEvent.change(prompt(1), { target: { value: '从下向上' } });
    fireEvent.click(button('保存运镜'));
    fireEvent.change(name, { target: { value: '仰拍' } });
    fireEvent.change(prompt(1), { target: { value: '向上摇镜' } });
    fireEvent.click(button('保存运镜'));
    fireEvent.click(button('取消覆盖'));
    expect(button('应用运镜 仰拍').title).toBe('从下向上');
    fireEvent.click(button('保存运镜'));
    fireEvent.click(button('确认覆盖'));
    view.unmount();
    const reopened = open();
    fireEvent.change(prompt(1), { target: { value: '原文' } });
    fireEvent.click(button('应用运镜 仰拍'));
    expect(prompt(1).value).toBe('原文');
    fireEvent.click(button('取消替换'));
    fireEvent.click(button('拉远'));
    expect(prompt(1).value).toBe('原文');
    fireEvent.change(prompt(1), { target: { value: '新原文' } });
    expect(screen.queryByText('确认替换')).toBeNull();
    fireEvent.click(button('应用运镜 仰拍'));
    fireEvent.click(button('确认替换'));
    expect(prompt(1).value).toBe('向上摇镜');
    fireEvent.click(button('删除运镜 仰拍'));
    fireEvent.click(button('确认删除'));
    expect(prompt(1).value).toBe('向上摇镜');
    reopened.unmount();
    open();
    expect(screen.queryByText('仰拍')).toBeNull();
  });

  it('protects corrupt storage and reports failed writes without blocking drafts', () => {
    const props = fixture();
    window.localStorage.setItem(storageKey, '[null]');
    const view = render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    expect(screen.getByRole('alert').textContent).toContain('无法读取本地运镜');
    expect(button('保存运镜').disabled).toBe(true);
    expect(window.localStorage.getItem(storageKey)).toBe('[null]');
    view.unmount();
    window.localStorage.removeItem(storageKey);
    render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    vi.spyOn(window.Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    fireEvent.change(screen.getByLabelText('自定义运镜名称'), { target: { value: '测试' } });
    fireEvent.click(button('保存运镜'));
    expect(screen.getByRole('alert').textContent).toContain('无法写入本地存储');
    expect(screen.queryByText('测试')).toBeNull();
    expect(button('创建 1 个草稿').disabled).toBe(false);
  });

  it('cycles keyboard focus, handles Escape and restores focus on unmount', () => {
    const props = fixture();
    const opener = render(<button>打开</button>);
    const trigger = opener.getByText('打开');
    trigger.focus();
    const { unmount } = render(<FrameDraftDialog {...props} initialAssetId="id0"/>);
    const dialog = screen.getByRole('dialog', { name: '首帧视频草稿' });
    expect(document.activeElement).toBe(button('关闭'));
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(button('创建 1 个草稿'));
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(button('关闭'));
    fireEvent.keyDown(prompt(1), { key: 'Escape' });
    expect(props.onCancel).toHaveBeenCalledOnce();
    unmount();
    expect(document.activeElement).toBe(trigger);
  });
});
