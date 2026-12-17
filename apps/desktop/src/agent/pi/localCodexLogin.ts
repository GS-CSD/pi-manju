import { execFile } from 'node:child_process';
import {codexExecutable} from '../../../scripts/agent/codex/executable.mjs';

export type LocalCodexLogin = 'chatgpt' | 'api-key' | 'signed-out' | 'unavailable' | 'unknown';
type Output = { code: number | string | null; stdout: string; stderr: string };

// Only the fixed CLI status command is run. Some versions print a masked key to stderr.
function inspect(): Promise<Output> {
  return new Promise(resolve => {
    execFile(codexExecutable(), ['login', 'status'], { timeout: 5000, maxBuffer: 32768, windowsHide: true },
      (error, stdout, stderr) => resolve({code: error ? error.code ?? null : 0, stdout, stderr}));
  });
}

export function createLocalCodexLoginProbe(run = inspect) {
  let pending: Promise<LocalCodexLogin> | undefined;
  return function probe(): Promise<LocalCodexLogin> {
    pending ??= run().then(({code, stdout, stderr}): LocalCodexLogin => {
      if (code === 'ENOENT') return 'unavailable';
      const lines = (stdout+'\n'+stderr).split(/\r?\n/).map(line=>line.trim());
      if (code === 0 && lines.some(line=>/^logged in (using|with) chatgpt\b/i.test(line))) return 'chatgpt';
      if (code === 0 && lines.some(line=>/^logged in (using|with) (an? )?api key\b/i.test(line))) return 'api-key';
      if ((code === 1 || code === 0) && lines.some(line=>/^not logged in[.!]?$/i.test(line))) return 'signed-out';
      return 'unknown';
    }).catch(():'unknown'=>'unknown').finally(()=>{pending=undefined;});
    return pending;
  };
}
