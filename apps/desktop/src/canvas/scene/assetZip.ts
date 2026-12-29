import {inflateRawSync,crc32} from 'node:zlib';
/** Select data entries in memory. Never extract archive paths or execute content. */
export function selectedAssetZip(archive:Buffer,wanted:readonly string[]){
 const fail=():never=>{throw Error('ASSET_ZIP_REJECTED')};
 if(archive.length<22||archive.length>64*1024*1024)fail();
 let end=-1;for(let at=archive.length-22;at>=Math.max(0,archive.length-65557);at--)if(archive.readUInt32LE(at)===0x06054b50&&at+22+archive.readUInt16LE(at+20)===archive.length){end=at;break;}
 if(end<0)fail();
 const count=archive.readUInt16LE(end+10),size=archive.readUInt32LE(end+12),offset=archive.readUInt32LE(end+16);
 if(archive.readUInt16LE(end+4)||archive.readUInt16LE(end+6)||archive.readUInt16LE(end+8)!==count||!count||count>40||offset+size!==end)fail();
 const output=new Map<string,Buffer>(),names=new Set<string>(),regions:Array<[number,number]>=[];let at=offset,total=0;
 for(let i=0;i<count;i++){
  if(at+46>end||archive.readUInt32LE(at)!==0x02014b50)fail();
  const flags=archive.readUInt16LE(at+8),method=archive.readUInt16LE(at+10),crc=archive.readUInt32LE(at+16),compressed=archive.readUInt32LE(at+20),expanded=archive.readUInt32LE(at+24),nameSize=archive.readUInt16LE(at+28),extra=archive.readUInt16LE(at+30),comment=archive.readUInt16LE(at+32),disk=archive.readUInt16LE(at+34),attrs=archive.readUInt32LE(at+38),local=archive.readUInt32LE(at+42);
  if(at+46+nameSize+extra+comment>end||flags&~0x808||![0,8].includes(method)||disk||!nameSize||nameSize>180||expanded>32*1024*1024||compressed>64*1024*1024||(attrs>>>16&0xf000)===0xa000)fail();
  const name=archive.toString('utf8',at+46,at+46+nameSize);
  if(!/^[A-Za-z0-9][A-Za-z0-9_. -]{0,179}$/.test(name)||name.includes('..')||names.has(name.toLowerCase()))fail();names.add(name.toLowerCase());
  total+=expanded;if(total>128*1024*1024||expanded>Math.max(1024*1024,compressed*200))fail();
  if(local+30>offset||archive.readUInt32LE(local)!==0x04034b50||archive.readUInt16LE(local+6)!==flags||archive.readUInt16LE(local+8)!==method||archive.readUInt16LE(local+26)!==nameSize)fail();
  const dataAt=local+30+nameSize+archive.readUInt16LE(local+28),dataEnd=dataAt+compressed;
  if(dataAt>offset||dataEnd>offset||archive.toString('utf8',local+30,local+30+nameSize)!==name)fail();
  if(!(flags&8)&&(archive.readUInt32LE(local+14)!==crc||archive.readUInt32LE(local+18)!==compressed||archive.readUInt32LE(local+22)!==expanded))fail();
  if(regions.some(([a,b])=>local<b&&dataEnd>a))fail();regions.push([local,dataEnd]);
  if(wanted.includes(name)){
   if(!expanded)fail();const bytes=method===0?Buffer.from(archive.subarray(dataAt,dataEnd)):inflateRawSync(archive.subarray(dataAt,dataEnd),{maxOutputLength:expanded});
   if(bytes.length!==expanded||crc32(bytes)!==crc)fail();output.set(name,bytes);
  }
  at+=46+nameSize+extra+comment;
 }
 if(at!==end||output.size!==wanted.length)fail();return output;
}
