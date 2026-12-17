import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordSceneMp4 } from '../videoStudio/modeling/recordSceneMp4';
let instance: FakeRecorder;
class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive'; ondataavailable?: (event: { data: NodeBlob }) => void; onstop?: () => void;
  constructor() { instance = this; }
  start() { this.state = 'recording'; }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new NodeBlob([new Uint8Array([0, 0, 0, 16]), 'ftyp', 'isom']) }); this.onstop?.(); }
}
const stopTrack = vi.fn();
const canvas = { captureStream: () => ({ getTracks: () => [{ stop: stopTrack }] }) } as unknown as HTMLCanvasElement;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('MediaRecorder', FakeRecorder); vi.stubGlobal('Blob', NodeBlob);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible'); stopTrack.mockClear();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
describe('scene MP4 final-frame and cancellation lifecycle', () => {
  it('refuses to record a canvas that does not match the saved output frame', () => {
    expect(() => recordSceneMp4(canvas, new AbortController().signal, 1, { outputSize: { width: 720, height: 1280 } })).toThrow('输出画幅尚未就绪');
  });
  it('renders the final pose before stopping and returns a validated MP4', async () => {
    const beforeStop = vi.fn(), result = recordSceneMp4(canvas, new AbortController().signal, 1, { beforeStop });
    await vi.advanceTimersByTimeAsync(1000);
    expect(beforeStop).toHaveBeenCalledOnce(); expect(instance.state).toBe('recording');
    await vi.advanceTimersByTimeAsync(60);
    expect((await result).type).toBe('video/mp4'); expect(stopTrack).toHaveBeenCalled();
  });
  it('cancels before the final frame without delivering a blob', async () => {
    const controller = new AbortController(), beforeStop = vi.fn(), result = recordSceneMp4(canvas, controller.signal, 1, { beforeStop });
    const rejected = expect(result).rejects.toThrow('导出已取消');
    controller.abort(); await rejected; await vi.advanceTimersByTimeAsync(2000);
    expect(beforeStop).not.toHaveBeenCalled(); expect(stopTrack).toHaveBeenCalled();
  });
  it('cancels recording if the page is hidden instead of exporting throttled playback', async () => {
    const result = recordSceneMp4(canvas, new AbortController().signal, 1);
    const rejected = expect(result).rejects.toThrow('页面已切到后台');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await rejected; expect(instance.state).toBe('inactive');
  });
});
