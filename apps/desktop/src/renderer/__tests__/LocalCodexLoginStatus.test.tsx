import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { LocalCodexLoginStatus } from '../videoStudio/providers/LocalCodexLoginStatus';

afterEach(()=>{cleanup();vi.useRealTimers()});
it('detects on open and focus, retains the previous observation on error, and stops polling on close',async()=>{
  vi.useFakeTimers();
  const getLocalCodexLogin=vi.fn().mockResolvedValueOnce('chatgpt').mockResolvedValueOnce('unknown').mockResolvedValue('signed-out');
  const {unmount}=render(<LocalCodexLoginStatus bridge={{getLocalCodexLogin} as unknown as VideoStudioBridge}/>);
  await act(async()=>{});
  expect(screen.getByRole('status').textContent).toBe('已检测到 ChatGPT 登录');
  await act(async()=>{fireEvent.focus(window)});
  expect(screen.getByRole('status').textContent).toContain('上次：已检测到 ChatGPT 登录');
  await act(async()=>{await vi.advanceTimersByTimeAsync(30000)});
  expect(screen.getByRole('status').textContent).toBe('Codex 未登录');
  unmount();await vi.advanceTimersByTimeAsync(60000);expect(getLocalCodexLogin).toHaveBeenCalledTimes(3);
});
