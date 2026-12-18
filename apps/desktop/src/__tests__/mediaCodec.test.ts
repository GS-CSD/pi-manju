// @vitest-environment node
import {expect,it} from 'vitest';
import {createHash,randomBytes} from 'node:crypto';
import {decodeOutput,encodeImage} from '../media/mediaCodec';

it('processes independent media on two bounded worker threads and keeps checksums paired',async()=>{
  const inputs=Array.from({length:5},(_,i)=>randomBytes(1024*1024+i));
  const encoded=await Promise.all(inputs.map(encodeImage));
  const decoded=await Promise.all(encoded.map(e=>decodeOutput(e.base64)));
  const threads=new Set([...encoded,...decoded].map(e=>e.threadId));
  expect(threads.has(0)).toBe(false);
  expect(threads.size).toBe(2);
  for(const [i,data] of inputs.entries()){
    expect(encoded[i].checksum).toBe(createHash('sha256').update(data).digest('hex'));
    expect(encoded[i].checksum).toBe(decoded[i].checksum);
    expect(data.equals(decoded[i].bytes)).toBe(true);
    expect(data.toString('base64')).toBe(encoded[i].base64);
  }
});
it('avoids worker startup for tiny payloads',async()=>{
  const small=await encodeImage(Buffer.from('test'));
  expect(small.threadId).toBe(0);
  expect((await decodeOutput(small.base64)).bytes).toEqual(Buffer.from('test'));
});
