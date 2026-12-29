/** Bounded JPEG structural/dimension check before the trusted Blender decoder.
 * This is not a claim of pixel decoding; provider digest and Blender load/pack are also required. */
export function assetJpeg(bytes:Buffer,maximum:number){
 if(bytes.length<16||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw Error('ASSET_IMAGE_INVALID');
 let at=2,found=false;
 while(at<bytes.length-2){if(bytes[at++]!==255)throw Error('ASSET_IMAGE_INVALID');while(bytes[at]===255)at++;const marker=bytes[at++];if(marker===0xda)break;if(marker===0xd9)break;if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;
  if(at+2>bytes.length)throw Error('ASSET_IMAGE_INVALID');const size=bytes.readUInt16BE(at);if(size<2||at+size>bytes.length)throw Error('ASSET_IMAGE_INVALID');
  if([0xc0,0xc1,0xc2].includes(marker)){if(size<8)throw Error('ASSET_IMAGE_INVALID');const h=bytes.readUInt16BE(at+3),w=bytes.readUInt16BE(at+5);if(!w||!h||w>maximum||h>maximum||Math.max(w,h)!==maximum||w*h>18_000_000)throw Error('ASSET_IMAGE_INVALID');found=true;}
  at+=size;
 }
 if(!found)throw Error('ASSET_IMAGE_INVALID');
}
