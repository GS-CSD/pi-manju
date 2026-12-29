const states = ['ok', 'empty', 'unsupported', 'credentials', 'limited', 'timeout', 'failed'] as const;
export type ProviderProbe = {
  state: typeof states[number];
  elapsedMs: number;
  count?: number;
};

export function validProbeId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id)
    && !id.includes('..') && !Object.hasOwn(Object.prototype, id) && id !== 'prototype';
}

export function publicProbe(result: ProviderProbe): ProviderProbe {
  const {state, elapsedMs, count} = result;
  if (!states.includes(state) || !Number.isSafeInteger(elapsedMs) || elapsedMs < 0 ||
      (state === 'ok' && (!Number.isSafeInteger(count) || !count || count < 1))) {
    throw Error('连接测试结果异常。');
  }
  return state === 'ok' ? {state, elapsedMs, count} : {state, elapsedMs};
}

export function probeError(error: unknown): ProviderProbe['state'] {
  if (error instanceof Error) {
    if (/^Provider secret /.test(error.message)) return 'credentials';
    if (error.message === 'Provider discovery was aborted or timed out.') return 'timeout';
    if ('status' in error) {
      if (error.status === 401 || error.status === 403) return 'credentials';
      if (error.status === 429) return 'limited';
    }
  }
  return 'failed';
}
