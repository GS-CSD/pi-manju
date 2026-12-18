import { parentPort, threadId } from 'node:worker_threads';
import { createHash } from 'node:crypto';

// Only raw media crosses the thread boundary. No URLs, paths, credentials or
// project objects. A decoded output owns its buffer, which can be transferred.
parentPort.on('message', input => {
  const decode = typeof input === 'string';
  const bytes = decode ? Buffer.from(input, 'base64') : Buffer.from(input.buffer,input.byteOffset,input.byteLength);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  if (decode) parentPort.postMessage({bytes,checksum,threadId},[bytes.buffer]);
  else parentPort.postMessage({base64:bytes.toString('base64'),checksum,threadId});
});
