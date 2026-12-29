import {expect,it}from'vitest';
import {crc32,deflateRawSync}from'node:zlib';
import {selectedAssetZip}from'../canvas/scene/assetZip';
import {ambientAssetUrl}from'../canvas/scene/ambientAssetHttp';
function zip(name='Color.jpg',raw=Buffer.from('image data'),compressed=true){
 const bytes=compressed?deflateRawSync(raw):raw,filename=Buffer.from(name),crc=crc32(raw);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(compressed?8:0,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(filename.length,26);
 const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(compressed?8:0,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(filename.length,28);
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(central.length+filename.length,12);end.writeUInt32LE(local.length+filename.length+bytes.length,16);
 return Buffer.concat([local,filename,bytes,central,filename,end]);
}
it.each([false,true])('only returns requested data in memory, compressed=%s',compressed=>{const raw=Buffer.from('bounded material image'),bytes=zip('Unit_Color.jpg',raw,compressed);expect(selectedAssetZip(bytes,['Unit_Color.jpg']).get('Unit_Color.jpg')).toEqual(raw);expect(()=>selectedAssetZip(bytes,['missing.jpg'])).toThrow('ASSET_ZIP_REJECTED');});
it.each(['../Color.jpg','C:/Color.jpg','dir/Color.jpg','\\Color.jpg','Color..jpg'])('rejects path-shaped archive entries %s',name=>expect(()=>selectedAssetZip(zip(name),[name])).toThrow('ASSET_ZIP_REJECTED'));
it.each(['crc','encrypted','symlink','expanded-budget','multidisk','truncated'])('rejects %s archive before publishing selected bytes',kind=>{
 const bytes=zip(),central=bytes.readUInt32LE(bytes.length-22+16);
 if(kind==='crc'){bytes.writeUInt32LE(1,14);bytes.writeUInt32LE(1,central+16);}
 if(kind==='encrypted'){bytes.writeUInt16LE(1,6);bytes.writeUInt16LE(1,central+8);}
 if(kind==='symlink')bytes.writeUInt32LE(0xa0000000,central+38);
 if(kind==='expanded-budget')bytes.writeUInt32LE(0xffffffff,central+24);
 if(kind==='multidisk')bytes.writeUInt16LE(1,bytes.length-22+4);
 expect(()=>selectedAssetZip(kind==='truncated'?bytes.subarray(0,-1):bytes,['Color.jpg'])).toThrow();
});
it('allows only documented public API/license and bounded download endpoints',()=>{
 for(const url of ['https://ambientcg.com/api/v2/full_json?q=wood&type=Material','https://docs.ambientcg.com/license/','https://ambientcg.com/get?file=Wood099_2K-JPG.zip','https://acg-download.struffelproductions.com/file/ambientCG-Web/download/Wood099_abcdef/Wood099_2K-JPG.zip'])expect(ambientAssetUrl(url).protocol).toBe('https:');
 for(const url of ['http://ambientcg.com/get?file=Wood099_2K-JPG.zip','https://ambientcg.com.evil.invalid/api/v2/full_json','https://ambientcg.com/get?file=../evil.zip','https://ambientcg.com/get?file=Wood099_8K-JPG.zip','https://user:pass@ambientcg.com/api/v2/full_json','https://acg-download.struffelproductions.com/file/ambientCG-Web/download/x/evil.py'])expect(()=>ambientAssetUrl(url)).toThrow();
});
