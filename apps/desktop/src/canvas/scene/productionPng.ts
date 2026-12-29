import {createHash} from 'node:crypto';
import {inflateSync,crc32} from 'node:zlib';
/** Validate the actual lossless Blender preview stream, with bounded decompression. */
export function productionPng(bytes:Buffer){
 const invalid=()=>{throw Error('Invalid Blender PNG')};
 if(bytes.length<57||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))invalid();
 let width=0,height=0,stride=0,ended=false;const compressed:Buffer[]=[];
 for(let at=8;at<bytes.length;){
  if(at+12>bytes.length)invalid();
  const size=bytes.readUInt32BE(at),end=at+12+size;
  if(end>bytes.length)invalid();
  const type=bytes.subarray(at+4,at+8).toString('ascii'),data=bytes.subarray(at+8,at+8+size);
  if(crc32(bytes.subarray(at+4,end-4))!==bytes.readUInt32BE(end-4))invalid();
  if(type==='IHDR'){
   if(at!==8||size!==13)invalid();width=data.readUInt32BE(0);height=data.readUInt32BE(4);
   const bits=data[8],channels=data[9]===6?4:data[9]===2?3:0;
   if(!width||!height||width*height>8_000_000||![8,16].includes(bits)||!channels||data[10]||data[11]||data[12])invalid();
   stride=width*channels*(bits/8);
  }else if(type==='IDAT')compressed.push(data);
  else if(type==='IEND'){if(size||end!==bytes.length)invalid();ended=true;}
  at=end;
 }
 if(!stride||!ended||!compressed.length)invalid();
 const pixels=inflateSync(Buffer.concat(compressed),{maxOutputLength:(stride+1)*height});
 if(pixels.length!==(stride+1)*height)invalid();
 for(let row=0;row<height;row++)if(pixels[row*(stride+1)]>4)invalid();
 return {width,height,pngDigest:createHash('sha256').update(bytes).digest('hex')};
}
