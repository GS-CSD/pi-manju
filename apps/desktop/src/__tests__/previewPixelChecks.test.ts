import{expect,it}from'vitest';import{deflateSync,crc32}from'node:zlib';
import{previewPixelChecks}from'../canvas/scene/previewPixelChecks';
function png(value:number,filter:number,bits=8,alpha=255){
 const channels=4,bpp=channels*(bits/8),stride=4*bpp;const raw=Buffer.alloc((stride+1)*4);let previous=Buffer.alloc(stride);
 const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
 for(let y=0;y<4;y++){const row=Buffer.alloc(stride);for(let x=0;x<4;x++)for(let c=0;c<4;c++){const v=c===3?alpha:value;if(bits===8)row[x*bpp+c]=v;else row.writeUInt16BE(v*257,x*bpp+c*2);}const start=y*(stride+1);raw[start]=filter;for(let x=0;x<stride;x++){const l=x>=bpp?row[x-bpp]:0,u=previous[x],c=x>=bpp?previous[x-bpp]:0,p=filter===0?0:filter===1?l:filter===2?u:filter===3?Math.floor((l+u)/2):paeth(l,u,c);raw[start+1+x]=(row[x]-p)&255;}previous=row;}
 function chunk(type:string,bytes:Buffer){const b=Buffer.alloc(bytes.length+12);b.writeUInt32BE(bytes.length,0);b.write(type,4);bytes.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;}
 const h=Buffer.alloc(13);h.writeUInt32BE(4,0);h.writeUInt32BE(4,4);h[8]=bits;h[9]=6;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
it.each([0,1,2,3,4])('decodes actual PNG filter %i rather than inspecting compressed bytes',filter=>{for(const bits of[8,16]){const r=previewPixelChecks(png(127,filter,bits));expect(r.meanLuma).toBeCloseTo(127/255,8);expect(r.source).toBe('local-decoded-pixels');expect(r.aestheticReviewed).toBe(false);expect(r.objectLocalization).toBe(false);expect(r.issues.map(i=>i.code)).toEqual(['low_variation_frame']);}});
it('reports technical black/white/transparent signals without judging requested content',()=>{expect(previewPixelChecks(png(0,4)).issues.map(i=>i.code)).toContain('near_black_frame');expect(previewPixelChecks(png(255,2)).issues.map(i=>i.code)).toContain('near_white_frame');expect(previewPixelChecks(png(127,1,8,0)).issues.map(i=>i.code)).toEqual(['transparent_frame']);});
it.each([8,16])('honors RGB tRNS exact color keys at %i bits without hiding near matches',bits=>{
 function chunk(type:string,data:Buffer){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4);data.copy(b,8);b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;}
 const header=Buffer.alloc(13);header.writeUInt32BE(4);header.writeUInt32BE(4,4);header[8]=bits;header[9]=2;
 const unit=bits/8,raw=Buffer.alloc((1+4*3*unit)*4),key=Buffer.alloc(6),v=bits===8?127:32639;
 for(let c=0;c<3;c++)key.writeUInt16BE(v,c*2);
 for(let y=0;y<4;y++)for(let x=0;x<12;x++){const at=y*(1+12*unit)+1+x*unit;if(unit===1)raw[at]=v;else raw.writeUInt16BE(v,at);}
 const encode=()=>Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('tRNS',key),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 expect(previewPixelChecks(encode()).issues.map(i=>i.code)).toEqual(['transparent_frame']);expect(previewPixelChecks(encode()).visibleFraction).toBe(0);
 if(unit===1)raw[1]++;else raw.writeUInt16BE(v+1,1);
 expect(previewPixelChecks(encode()).visibleFraction).toBe(1/16);
});
it('rejects corrupt stream identity before any pixel claim',()=>{const raw=png(123,0);raw[45]^=1;expect(()=>previewPixelChecks(raw)).toThrow('Invalid Blender PNG');});
