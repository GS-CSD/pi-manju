import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { VideoFirstFrameReference } from '../videoStudio/VideoFirstFrameReference';
import { firstFrameSources } from '../videoStudio/firstFrameSources';
const node = (inputs: StudioNode['inputs'] = {}, params: StudioNode['params'] = {}): StudioNode => ({ id: 'video', title: '镜头', capabilityId: 'video.generate', capabilityVersion: '1', position: { x: 400, y: 0 }, inputs, params, approval: 'approved', status: 'draft', outputAssetIds: [] });
function props() {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'P', createdAt: '2026-11-16T00:00:00Z', initialRevisionId: 'r' });
  project.assetIndex.image = { id: 'image', name: '首帧 · 清晨', kind: 'image', uri: 'https://cdn.example/first.png', createdAt: project.createdAt, provenance: { source: 'generated', parentAssetIds: [] } };
  project.assetIndex.second = { ...project.assetIndex.image, id: 'second', name: '第二张图片', uri: 'https://cdn.example/second.png' };
  const target = node(); project.graph.nodes.push({ ...node(), id: 'source', title: '原画参考图', capabilityId: 'image.generate', position: { x: 0, y: 0 }, status: 'succeeded', outputAssetIds: ['image'] }, target);
  project.graph.edges.push({ id: 'e', sourceNodeId: 'source', sourcePortId: 'image', targetNodeId: 'video', targetPortId: 'image' });
  return { project, node: target, onChange: vi.fn(), onUpload: vi.fn().mockResolvedValue(undefined) };
}
describe('direct first-frame source controls', () => {
  it('opens the native file picker directly, including when an upstream image is connected', async () => {
    const p = props(); render(<VideoFirstFrameReference {...p}/>);
    const input = screen.getByLabelText('上传首帧图片') as HTMLInputElement, click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: '本地上传首帧图片' })); expect(click).toHaveBeenCalledOnce(); expect(p.onUpload).not.toHaveBeenCalled();
    const file = new File(['png'], 'start.png', { type: 'image/png' }); fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(p.onUpload).toHaveBeenCalledWith(file)); expect(input).toHaveValue(''); expect(p.onChange).not.toHaveBeenCalled();
  });
  it('preserves the upstream reference after a failed local upload', async () => {
    const p = props(); p.onUpload.mockRejectedValue(Error('本机保存失败')); render(<VideoFirstFrameReference {...p}/>);
    fireEvent.drop(screen.getByLabelText('首帧图片参考'), { dataTransfer: { files: [new File(['png'], 'new.png', { type: 'image/png' })] } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('本机保存失败'));
    expect(screen.getByAltText('首帧：首帧 · 清晨')).toBeVisible(); expect(p.onChange).not.toHaveBeenCalled();
  });
  it('rejects multiple, oversized and invalid files before uploading', () => {
    const p = props(); render(<VideoFirstFrameReference {...p}/>);
    for (const files of [[new File(['a'], 'a.mp4', { type: 'video/mp4' })], [new File([new Uint8Array(128 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })], [new File(['a'], 'a.png'), new File(['b'], 'b.png')]]) {
      fireEvent.drop(screen.getByLabelText('首帧图片参考'), { dataTransfer: { files } }); expect(screen.getByRole('alert')).toBeVisible();
    }
    expect(p.onUpload).not.toHaveBeenCalled();
  });
  it('selects one actual upstream output in a single change, without uploading or changing graph links', () => {
    const p = props(); p.project.graph.nodes[0].outputAssetIds.push('second');
    p.node.params = { first_frame_url: 'https://cdn.example/old.png', duration: 10, image_mode: 'reference_image', continuity: { currentShotFirstFrame: 'old', shotId: 'shot1' } };
    const edges = JSON.stringify(p.project.graph.edges); render(<VideoFirstFrameReference {...p}/>);
    fireEvent.change(screen.getByLabelText('选择上游图片'), { target: { value: JSON.stringify(['source', 'second']) } });
    expect(p.onChange).toHaveBeenCalledOnce();
    expect(p.onChange).toHaveBeenCalledWith({ bindings: [], params: { duration: 10, image_mode: 'first_frame', firstFrameAssetId: 'second', firstFrameSourceNodeId: 'source', continuity: { shotId: 'shot1' } } });
    expect(JSON.stringify(p.project.graph.edges)).toBe(edges); expect(p.onUpload).not.toHaveBeenCalled();
  });
  it('allows picking another available image node, excludes downstream nodes, and disables unfinished outputs', () => {
    const p = props(); p.project.graph.nodes.push({ ...p.project.graph.nodes[0], id: 'available', title: '备选图片', outputAssetIds: ['second'] }, { ...p.project.graph.nodes[0], id: 'later', title: '下游图片', outputAssetIds: ['second'] });
    p.project.graph.edges.push({ id: 'later-edge', sourceNodeId: 'video', sourcePortId: 'video', targetNodeId: 'later', targetPortId: 'reference' });
    expect(firstFrameSources(p.project, p.node).map(item => item.source.id)).toEqual(['source', 'available']);
    p.project.graph.nodes[0].status = 'stale'; render(<VideoFirstFrameReference {...p}/>);
    expect(screen.getByRole('option', { name: '首帧 · 清晨 · 尚未就绪' })).toBeDisabled(); expect(screen.getByRole('option', { name: '第二张图片' })).toBeEnabled();
  });
  it('previews exactly the selected image and clears it without falling back to another connected output', () => {
    const p = props(); p.project.graph.nodes[0].outputAssetIds.push('second'); p.node.params = { image_mode: 'first_frame', firstFrameAssetId: 'second', firstFrameSourceNodeId: 'source' };
    const view = render(<VideoFirstFrameReference {...p}/>); expect(screen.getByAltText('首帧：第二张图片')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '清除首帧图片' })); expect(p.onChange).toHaveBeenCalledWith({ params: { image_mode: 'first_frame', firstFrameAssetId: '' }, bindings: [] });
    p.node.params = { image_mode: 'first_frame', firstFrameAssetId: '' }; view.rerender(<VideoFirstFrameReference {...p}/>); expect(screen.queryByRole('img')).toBeNull();
  });
});
