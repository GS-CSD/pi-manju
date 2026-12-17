import { describe, expect, it } from 'vitest';
import { parseCodeVideoHtml } from '@jarvis/runtime/videoStudio/browser';
import { sandboxHtml } from '../videoStudio/CodeVideoDialog';

describe('code video sandbox envelope', () => {
  it('installs policy before any untrusted script even when head comes later', () => {
    const html = '<!doctype html><script>globalThis["fet"+"ch"]("//example.invalid")</script><head></head><body><canvas></canvas>';
    const secured = sandboxHtml(parseCodeVideoHtml(html));
    expect(secured.indexOf('Content-Security-Policy')).toBeLessThan(secured.indexOf('<script>'));
    expect(secured).toContain("default-src 'none'");
  });
  it('uses the selected supported MIME when creating MediaRecorder', () => {
    const secured = sandboxHtml('<canvas></canvas>', { duration: 4 });
    expect(secured).toContain('mimeType:mime');
    expect(secured).not.toContain('{mimeType,');
  });
});

import { recordCodeVideo } from '../videoStudio/CodeVideoDialog';
it('records in the visible preview and removes the frame on cancellation', async () => {
  const container = document.createElement('div');document.body.append(container);
  const abort = new AbortController();
  const pending = recordCodeVideo('<canvas></canvas>', abort.signal, 2.5, container);
  const frame = container.querySelector('iframe')!;
  expect(frame).toBeTruthy();expect(frame.style.left).not.toBe('-10000px');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  abort.abort();await expect(pending).rejects.toThrow('取消');
  expect(container.querySelector('iframe')).toBeNull();container.remove();
});
