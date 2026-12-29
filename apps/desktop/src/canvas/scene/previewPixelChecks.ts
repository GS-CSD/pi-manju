import {inflateSync} from 'node:zlib';
import {productionPng} from './productionPng';

/** Lossless local PNG reconstruction; no network, model or aesthetic judgement. */
export function previewPixelChecks(bytes:Buffer){
 const proof=productionPng(bytes),width=proof.width,height=proof.height;
 const bits=bytes[24],channels=bytes[25]===6?4:3,unit=bits/8,bpp=unit*channels,stride=width*bpp;
 const parts:Buffer[]=[];let transparent:Buffer|undefined;
 for(let at=8;at<bytes.length;){const size=bytes.readUInt32BE(at),type=bytes.toString('ascii',at+4,at+8);if(type==='IDAT')parts.push(bytes.subarray(at+8,at+8+size));if(type==='tRNS'){if(transparent||parts.length||channels!==3||size!==6)throw Error('Unsupported Blender PNG transparency');transparent=bytes.subarray(at+8,at+8+size);if([0,2,4].some(i=>transparent!.readUInt16BE(i)>(bits===8?255:65535)))throw Error('Invalid Blender PNG transparency');}at+=size+12;}
 const filtered=inflateSync(Buffer.concat(parts),{maxOutputLength:(stride+1)*height});
 let previous=Buffer.alloc(stride),dark=0,bright=0,visible=0,sum=0,squared=0;
 const paeth=(a:number,b:number,c:number)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
 for(let y=0;y<height;y++){
  const start=y*(stride+1),filter=filtered[start],row=Buffer.allocUnsafe(stride);
  for(let x=0;x<stride;x++){
   const left=x>=bpp?row[x-bpp]:0,up=previous[x],corner=x>=bpp?previous[x-bpp]:0;
   const predictor=filter===0?0:filter===1?left:filter===2?up:filter===3?Math.floor((left+up)/2):paeth(left,up,corner);
   row[x]=(filtered[start+1+x]+predictor)&255;
  }
  const sample=(offset:number)=>unit===1?row[offset]/255:row.readUInt16BE(offset)/65535;
  for(let x=0;x<width;x++){
   const at=x*bpp;if(channels===4&&sample(at+3*unit)<.01)continue;
   if(transparent&&[0,1,2].every(c=>(unit===1?row[at+c]:row.readUInt16BE(at+c*2))===transparent!.readUInt16BE(c*2)))continue;
   const l=.2126*sample(at)+.7152*sample(at+unit)+.0722*sample(at+2*unit);
   visible++;sum+=l;squared+=l*l;if(l<.015)dark++;if(l>.985)bright++;
  }
  previous=row;
 }
 const total=width*height,mean=visible?sum/visible:0,variance=visible?Math.max(0,squared/visible-mean*mean):0;
 const issues:Array<{code:'transparent_frame'|'near_black_frame'|'near_white_frame'|'low_variation_frame';message:string}>=[];
 if(visible<total*.01)issues.push({code:'transparent_frame',message:'本帧可见像素不足1%；检查透明输出与相机。'});
 else{
  if(dark/visible>.98)issues.push({code:'near_black_frame',message:'本帧98%以上可见像素接近黑色；检查曝光、光源和相机。深色创作可能是有意效果，需人工确认。'});
  if(bright/visible>.98)issues.push({code:'near_white_frame',message:'本帧98%以上可见像素接近白色；检查曝光及世界光强度，需人工确认。'});
  if(variance<.000001)issues.push({code:'low_variation_frame',message:'本帧明暗变化极小；检查是否空画面或纯色背景，不据此判定主体缺失。'});
 }
 return {...proof,source:'local-decoded-pixels' as const,aestheticReviewed:false as const,objectLocalization:false as const,
  visibleFraction:visible/total,meanLuma:mean,lumaVariance:variance,nearBlackFraction:visible?dark/visible:0,nearWhiteFraction:visible?bright/visible:0,issues};
}
