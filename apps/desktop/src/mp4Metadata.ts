/** Bounded ISO-BMFF metadata validation; not a substitute for a real decoder. */
export function readMp4Metadata(bytes: Buffer, maxBytes = 64 * 1024 * 1024): { width: number; height: number; durationSeconds: number; codec: string; frameCount: number } {
  const invalid = () => { throw new Error("MP4 文件无效或缺少 H.264 视频轨道。"); };
  type Box = { type: string; start: number; end: number };
  let count = 0;
  function boxes(start: number, end: number): Box[] {
    const result: Box[] = [];
    while (start < end) {
      if (++count > 10_000 || end - start < 8) invalid();
      let size = bytes.readUInt32BE(start), header = 8;
      if (size === 1) { if (end - start < 16) invalid(); const large = bytes.readBigUInt64BE(start + 8); if (large > BigInt(Number.MAX_SAFE_INTEGER)) invalid(); size = Number(large); header = 16; }
      if (size === 0) size = end - start;
      if (size < header || start + size > end) invalid();
      result.push({ type: bytes.toString("ascii", start + 4, start + 8), start: start + header, end: start + size }); start += size;
    }
    return result;
  }
  if (bytes.length < 32 || bytes.length > Math.min(maxBytes, 128 * 1024 * 1024)) invalid();
  const root = boxes(0, bytes.length), moov = root.find(b => b.type === "moov");
  if (!root.some(b => b.type === "ftyp") || !root.some(b => b.type === "mdat" && b.end > b.start) || !moov) invalid();
  for (const track of boxes(moov!.start, moov!.end).filter(b => b.type === "trak")) {
    const children = boxes(track.start, track.end), mdia = children.find(b => b.type === "mdia"), tkhd = children.find(b => b.type === "tkhd"); if (!mdia || !tkhd) continue;
    const media = boxes(mdia.start, mdia.end), hdlr = media.find(b => b.type === "hdlr"), mdhd = media.find(b => b.type === "mdhd"), minf = media.find(b => b.type === "minf");
    if (!hdlr || hdlr.end - hdlr.start < 12 || bytes.toString("ascii", hdlr.start + 8, hdlr.start + 12) !== "vide") continue;
    if (!mdhd || !minf || tkhd.end - tkhd.start < 84) invalid();
    const version = bytes[mdhd!.start], timeOffset = version === 0 ? 12 : version === 1 ? 20 : -1;
    if (timeOffset < 0 || mdhd!.end - mdhd!.start < timeOffset + (version === 1 ? 12 : 8)) invalid();
    const timescale = bytes.readUInt32BE(mdhd!.start + timeOffset), duration = version === 1 ? Number(bytes.readBigUInt64BE(mdhd!.start + timeOffset + 4)) : bytes.readUInt32BE(mdhd!.start + timeOffset + 4);
    const stbl = boxes(minf!.start, minf!.end).find(b => b.type === "stbl"), stsd = stbl && boxes(stbl.start, stbl.end).find(b => b.type === "stsd");
    if (!stsd || stsd.end - stsd.start < 8) invalid();
    const entries = boxes(stsd!.start + 8, stsd!.end), video = entries.find(b => ["avc1", "avc3"].includes(b.type)); if (!video || video.end - video.start < 78) invalid();
    const width = bytes.readUInt32BE(tkhd!.end - 8) / 65536, height = bytes.readUInt32BE(tkhd!.end - 4) / 65536;
    if (!timescale || !Number.isFinite(duration / timescale) || duration <= 0 || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) invalid();
    const stts = stbl && boxes(stbl.start, stbl.end).find(b => b.type === "stts");
    if (!stts || stts.end - stts.start < 8) invalid();
    const entriesCount = bytes.readUInt32BE(stts!.start + 4);
    if (!entriesCount || entriesCount > 10_000 || stts!.end - stts!.start !== 8 + entriesCount * 8) invalid();
    let frameCount = 0;
    for (let i = 0; i < entriesCount; i++) { const offset = stts!.start + 8 + i * 8; if (!bytes.readUInt32BE(offset + 4)) invalid(); frameCount += bytes.readUInt32BE(offset); }
    if (!Number.isSafeInteger(frameCount) || frameCount <= 0 || frameCount > 1_000_000) invalid();
    return { width, height, durationSeconds: duration / timescale, codec: video!.type, frameCount };
  }
  return invalid();
}
