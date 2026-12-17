import { inflateSync } from 'node:zlib';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let crc = n;
  for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
const invalid = () => new Error('Invalid gateway camera PNG.');

/** Structural/inflate validation only, not visual correctness or scene attestation.
 * Supports upstream 8-bit RGB/RGBA, noninterlaced PNGs; other encodings fail closed.
 */
export function validateGatewayCameraPng(bytes: Uint8Array, expected: { width: number; height: number }): void {
  if (bytes.byteLength > 315_000) throw invalid();
  validatePng(bytes,expected,1600);
}

export function validateGeneratedPng(bytes: Buffer): void {
  if(bytes.length<33 || bytes.length>16*1024*1024)throw invalid();
  validatePng(bytes,{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},4096);
}

function validatePng(bytes:Uint8Array,expected:{width:number;height:number},limit:number):void {
  if(bytes.byteLength<8)throw invalid();
  const image = Buffer.from(bytes);
  if (!image.subarray(0, 8).equals(signature)) throw invalid();
  if (![expected.width, expected.height].every(value => Number.isInteger(value) && value > 0 && value <= limit)) throw invalid();
  let offset = 8;
  let seenHeader = false;
  let seenPalette = false;
  let seenData = false;
  let dataEnded = false;
  let seenEnd = false;
  let channels = 0;
  const data: Buffer[] = [];
  while (offset < image.length) {
    if (image.length - offset < 12) throw invalid();
    const length = image.readUInt32BE(offset);
    if (length > image.length - offset - 12) throw invalid();
    const type = image.toString('ascii', offset + 4, offset + 8);
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) || image.subarray(offset + 4, offset + 8).some(byte => byte > 127)) throw invalid();
    const payload = image.subarray(offset + 8, offset + 8 + length);
    if (crc32(image.subarray(offset + 4, offset + 8 + length)) !== image.readUInt32BE(offset + 8 + length)) throw invalid();
    if (!seenHeader && type !== 'IHDR') throw invalid();
    if (type === 'IHDR') {
      if (seenHeader || length !== 13 || payload.readUInt32BE(0) !== expected.width || payload.readUInt32BE(4) !== expected.height) throw invalid();
      if (payload[8] !== 8 || ![2, 6].includes(payload[9]) || payload[10] !== 0 || payload[11] !== 0 || payload[12] !== 0) throw invalid();
      channels = payload[9] === 6 ? 4 : 3;
      seenHeader = true;
    } else if (type === 'PLTE') {
      if (seenPalette || seenData || length === 0 || length > 768 || length % 3 !== 0) throw invalid();
      seenPalette = true;
    } else if (type === 'IDAT') {
      if (dataEnded) throw invalid();
      seenData = true;
      data.push(payload);
    } else if (type === 'IEND') {
      if (!seenData || length !== 0 || offset + 12 !== image.length) throw invalid();
      seenEnd = true;
    } else {
      // Unknown critical chunks cannot be interpreted safely. Ancillary data is not evidence.
      if (type[0] === type[0].toUpperCase()) throw invalid();
    }
    if (seenData && type !== 'IDAT') dataEnded = true;
    offset += length + 12;
  }
  if (!seenEnd) throw invalid();
  const rowLength = expected.width * channels + 1;
  const expectedLength = rowLength * expected.height;
  const compressed = Buffer.concat(data);
  // The smaller expected sample size bounds bombs well below the absolute 32 MiB ceiling.
  // Node returns {buffer, engine} with info:true; the installed Node typings omit that overload.
  const inflated = inflateSync(compressed, { maxOutputLength: Math.min(expectedLength, 32 * 1024 * 1024), info: true }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
  if (inflated.engine.bytesWritten !== compressed.length || inflated.buffer.length !== expectedLength) throw invalid();
  for (let row = 0; row < expected.height; row++) if (inflated.buffer[row * rowLength] > 4) throw invalid();
}
