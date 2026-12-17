import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureProcessLogs } from './log-process.mjs';
captureProcessLogs('web');
process.env.JARVIS_DESKTOP_ROOT ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await import('../dist/server/preview-with-ai.mjs');
