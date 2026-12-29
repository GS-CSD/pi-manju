// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SharedConnectionLimits, SharedWait } from '../canvas/workflow/sharedConnectionLimits';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'studio-limits-')); });
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

it('only spends a token on successful admission, including after reapplying the policy', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const start = Date.now();
  const first = new SharedConnectionLimits(dir), peer = new SharedConnectionLimits(dir);
  const publish = vi.fn();
  first.configure('a', 60);
  expect(() => first.submit('a', () => { throw Error('rename'); })).toThrow('rename');
  peer.submit('a', publish);
  vi.setSystemTime(start + 500);
  first.configure('a', 60);
  expect(() => first.submit('a', publish)).toThrow(SharedWait);
  peer.submit('b', publish);
  expect(first.snapshot(['a'])[0].nextAt).toBe(start + 1000);
  vi.setSystemTime(start + 1000);
  first.submit('a', publish);
  expect(publish).toHaveBeenCalledTimes(3);
});

it('cancels a waiting query without touching the active claim or blocking a later query', async () => {
  const first = new SharedConnectionLimits(dir), peer = new SharedConnectionLimits(dir);
  const controller = new AbortController();
  let finish!: () => void;
  const held = first.query('a', 'one', 1, () => new Promise<void>(resolve => { finish = resolve; }));
  const read = vi.fn(async () => 1);
  const waiting = peer.query('a', 'two', 1, read, controller.signal);
  try {
    expect(first.snapshot(['a'])[0]).toMatchObject({querying:1, waiting:1});
    controller.abort();
    await expect(waiting).rejects.toMatchObject({name:'AbortError'});
    expect(first.snapshot(['a'])[0]).toMatchObject({querying:1, waiting:0});
    expect(read).not.toHaveBeenCalled();
  } finally { finish(); await held; }
  expect(await peer.query('a', 'two', 1, read)).toBe(1);
  expect(first.snapshot(['a'])[0]).toMatchObject({querying:0, waiting:0});
});

it('caps aggregate queries across separate connections at four', async () => {
  const limits = new SharedConnectionLimits(dir);
  const releases: Array<() => void> = [];
  const active = ['a','b','c','d'].map(id =>
    limits.query(id, id, 1, () => new Promise<void>(resolve => { releases.push(resolve); })));
  const fifth = limits.query('e', 'e', 1, async () => 'ok');
  try {
    expect(limits.snapshot(['e'])[0]).toMatchObject({querying:0,waiting:1});
  } finally { releases.forEach(release => release()); await Promise.all(active); }
  expect(await fifth).toBe('ok');
});
