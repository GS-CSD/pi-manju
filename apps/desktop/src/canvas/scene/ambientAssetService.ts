import {createHash,randomUUID}from'node:crypto';
import {lstat,readFile,writeFile,rename,rm,readdir}from'node:fs/promises';
import path from'node:path';
import {z}from'zod';
import type{AssetCandidate,AssetSearchResult,PbrCacheRecord}from'@jarvis/runtime/videoStudio/browser';
import {safeAssetDirectory,assetKeywords}from'./assetAgentService';
import {ambientAssetBytes,ambientAssetUrl}from'./ambientAssetHttp';
import {selectedAssetZip}from'./assetZip';
import {assetJpeg}from'./assetJpeg';
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const idSchema=z.string().regex(/^[A-Za-z][A-Za-z0-9]{0,79}$/);
const plain=(b:Buffer)=>b.toString('utf8').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
const channels=[['color','Color'],['roughness','Roughness'],['normal','NormalGL']]as const;
function single(infoRaw:Buffer,id:string){const response=JSON.parse(infoRaw.toString('utf8'));const found=response.foundAssets;if(response.numberOfResults!==1||!Array.isArray(found)||found.length!==1||found[0].assetId!==id||found[0].dataType!=='Material'||found[0].shortLink!==`https://ambientcg.com/a/${id}`)throw Error('ACG_ASSET_IDENTITY');return found[0];}
function permitted(license:Buffer){if(!plain(license).includes('All ambientCG assets are provided under the Creative Commons CC0 1.0 Universal License'))throw Error('ACG_LICENSE_UNPROVEN');}
function downloadSpec(asset:any,id:string){const list=asset.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads;const f=Array.isArray(list)?list.find((f:any)=>f.attribute==='2K-JPG'&&f.fileName===`${id}_2K-JPG.zip`):undefined;if(!f||f.filetype!=='zip'||!Number.isSafeInteger(f.size)||f.size<=0||f.size>64*1024*1024||f.downloadLink!==`https://ambientcg.com/get?file=${id}_2K-JPG.zip`)throw Error('ACG_FORMAT_UNSUPPORTED');ambientAssetUrl(f.downloadLink);return f;}
export function createAmbientAssetService(directory:string,fetchBytes=ambientAssetBytes){
 let queue:Promise<unknown>=Promise.resolve(),requests=0;
 const fetch=async(url:string,max:number,signal?:AbortSignal)=>{signal?.throwIfAborted();if(++requests>80)throw Error('ACG_REQUEST_BUDGET');return fetchBytes(url,max,signal);};
 async function file(dir:string,name:string,max:number){const p=path.join(dir,name),s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>max)throw Error('ACG_UNSAFE_CACHE');return readFile(p);}
 async function resolve(key:string){
  const match=/^acg_([A-Za-z][A-Za-z0-9]{0,79})_2k$/.exec(key);if(!match)throw Error('ACG_KEY');const id=match[1],dir=await safeAssetDirectory(path.join(directory,'cache',key),false);
  const record=JSON.parse((await file(dir,'manifest.json',128000)).toString('utf8'))as PbrCacheRecord;
  const proof=record.licenseProof;if(record.key!==key||record.assetId!==`acg_${id}`||record.resolution!=='2k'||record.candidate.site!=='ambientCG'||record.candidate.sourceUrl!==`https://ambientcg.com/a/${id}`||record.candidate.license!=='CC0-1.0'||proof?.provider!=='ambientcg'||record.files.length!==3)throw Error('ACG_CACHE_IDENTITY');
  const info=await file(dir,'asset-info.json',1024*1024),license=await file(dir,'license.html',256000),archive=await file(dir,'source.zip',64*1024*1024);
  if(digest(info)!==proof.assetInfoSha256||digest(license)!==proof.licenseSha256||digest(archive)!==proof.archiveSha256)throw Error('ACG_CACHE_CHANGED');
  permitted(license);const asset=single(info,id),spec=downloadSpec(asset,id);if(archive.length!==spec.size||proof.archiveUrl!==spec.downloadLink)throw Error('ACG_CACHE_IDENTITY');
  const decoded=selectedAssetZip(archive,channels.map(([,suffix])=>`${id}_2K-JPG_${suffix}.jpg`));
  for(const [channel,suffix]of channels){const entry=record.files.find(f=>f.channel===channel);if(!entry||entry.filename!==`${channel}.jpg`)throw Error('ACG_CACHE_IDENTITY');const b=await file(dir,entry.filename,32*1024*1024),original=decoded.get(`${id}_2K-JPG_${suffix}.jpg`)!;if(!b.equals(original)||b.length!==entry.bytes||digest(b)!==entry.sha256)throw Error('ACG_CACHE_CHANGED');assetJpeg(b,2048);}
  return{record,directory:dir};
 }
 async function search(keywords:string[],online:boolean,signal?:AbortSignal):Promise<AssetSearchResult>{
  const translated=assetKeywords(keywords).filter(w=>/^[a-z][a-z -]{1,31}$/.test(w)).slice(0,6);await safeAssetDirectory(directory);
  if(!translated.length)return{keywords,translated,source:'cached-catalogue',candidates:[],skipped:['无法提取受限的通用材质词']};
  const term=translated.join(' '),name='search-'+createHash('sha256').update(term).digest('hex').slice(0,24)+'.json';let raw:Buffer|undefined;
  try{raw=await file(directory,name,1024*1024);}catch{}
  let source:AssetSearchResult['source']='cached-catalogue';
  if(online){const license=await fetch('https://docs.ambientcg.com/license/',256000,signal);permitted(license);const rules=await fetch('https://docs.ambientcg.com/api/',256000,signal);if(!plain(rules).includes('search and download assets using code'))throw Error('ACG_RULES_UNPROVEN');raw=await fetch(`https://ambientcg.com/api/v2/full_json?q=${encodeURIComponent(term)}&type=Material&include=downloadData,tagData,displayData,dimensionsData,mapData&limit=6`,1024*1024,signal);await writeFile(path.join(directory,name),raw);source='live-catalogue';}
  if(!raw)return{keywords,translated,source,candidates:[],skipped:['ambientCG离线无缓存目录']};
  const response=JSON.parse(raw.toString('utf8')),candidates:AssetCandidate[]=[];
  for(const a of Array.isArray(response.foundAssets)?response.foundAssets.slice(0,6):[]){if(!idSchema.safeParse(a.assetId).success||a.dataType!=='Material'||!Array.isArray(a.maps)||!['color','roughness','normal'].every(k=>a.maps.includes(k)))continue;try{downloadSpec(a,a.assetId);}catch{continue;}
   // This three-channel adapter deliberately excludes metallic materials until a
   // separately validated metalness channel is implemented; never silently drop it.
   if(a.maps.includes('metalness'))continue;
   let cached=false;try{await resolve(`acg_${a.assetId}_2k`);cached=true;}catch{}
   candidates.push({id:`acg_${a.assetId}`,name:a.displayName||a.assetId,site:'ambientCG',authors:['ambientCG'],license:'CC0-1.0',licenseUrl:'https://docs.ambientcg.com/license/',sourceUrl:`https://ambientcg.com/a/${a.assetId}`,preview:'',reason:'公开Material目录通用词匹配；2K三通道子集，非视觉评分',cached,dimensions:[a.dimensionX,a.dimensionY,a.dimensionZ].filter(n=>typeof n==='number')});
  }
  return{keywords,translated,source,candidates,skipped:['ambientCG：仅2K Color/Roughness/NormalGL，含金属度或缺通道时跳过；不运行包内内容']};
 }
 async function acquire(assetId:string,online:boolean,signal?:AbortSignal){
  const id=idSchema.parse(assetId.replace(/^acg_/,'')),key=`acg_${id}_2k`;
  const run=async()=>{signal?.throwIfAborted();try{const hit=await resolve(key);signal?.throwIfAborted();return{...hit,cacheHit:true};}catch(error){if(signal?.aborted)throw error;}if(!online)throw Error('ACG_OFFLINE_CACHE_MISS');
   const license=await fetch('https://docs.ambientcg.com/license/',256000,signal);permitted(license);
   const infoUrl=`https://ambientcg.com/api/v2/full_json?id=${id}&include=downloadData,tagData,displayData,dimensionsData,mapData&limit=1`;
   const infoRaw=await fetch(infoUrl,1024*1024,signal),asset=single(infoRaw,id),spec=downloadSpec(asset,id);
   if(!Array.isArray(asset.maps)||asset.maps.includes('metalness')||!['color','roughness','normal'].every(k=>asset.maps.includes(k)))throw Error('ACG_CHANNELS_UNSUPPORTED');
   const cache=await safeAssetDirectory(path.join(directory,'cache'));let used=0;for(const entry of await readdir(cache,{withFileTypes:true})){if(!entry.isDirectory()||entry.isSymbolicLink())throw Error('ACG_UNSAFE_CACHE');for(const name of await readdir(path.join(cache,entry.name))){const s=await lstat(path.join(cache,entry.name,name));if(!s.isFile()||s.isSymbolicLink())throw Error('ACG_UNSAFE_CACHE');used+=s.size;}}if(used+spec.size+96*1024*1024>512*1024*1024)throw Error('ACG_CACHE_BUDGET');
   const archive=await fetch(spec.downloadLink,spec.size,signal);if(archive.length!==spec.size)throw Error('ACG_ARCHIVE_CHANGED');const selected=selectedAssetZip(archive,channels.map(([,suffix])=>`${id}_2K-JPG_${suffix}.jpg`));
   const stage=await safeAssetDirectory(path.join(directory,'staging',randomUUID()));
   try{const record:PbrCacheRecord={key,assetId:`acg_${id}`,resolution:'2k',candidate:{id:`acg_${id}`,name:asset.displayName||id,site:'ambientCG',authors:['ambientCG'],license:'CC0-1.0',licenseUrl:'https://docs.ambientcg.com/license/',sourceUrl:`https://ambientcg.com/a/${id}`,preview:'',reason:'单项官方Material条目+当前全站CC0原文+ZIP CRC/三通道内容校验',cached:true,dimensions:[asset.dimensionX,asset.dimensionY,asset.dimensionZ]},files:[],createdAt:new Date().toISOString(),licenseProof:{provider:'ambientcg',assetInfoUrl:infoUrl,assetInfoSha256:digest(infoRaw),licenseUrl:'https://docs.ambientcg.com/license/',licenseSha256:digest(license),archiveUrl:spec.downloadLink,archiveSha256:digest(archive),statement:'Individually listed public ambientCG Material; current official license grants CC0 for all assets.',verifiedAt:new Date().toISOString()}};
    let bytes=0;for(const [channel,suffix]of channels){const b=selected.get(`${id}_2K-JPG_${suffix}.jpg`)!;assetJpeg(b,2048);bytes+=b.length;if(bytes>64*1024*1024)throw Error('ACG_SIZE_BUDGET');await writeFile(path.join(stage,`${channel}.jpg`),b,{flag:'wx'});record.files.push({channel,filename:`${channel}.jpg`,bytes:b.length,sha256:digest(b),sourceUrl:spec.downloadLink});}
    await writeFile(path.join(stage,'source.zip'),archive,{flag:'wx'});await writeFile(path.join(stage,'asset-info.json'),infoRaw,{flag:'wx'});await writeFile(path.join(stage,'license.html'),license,{flag:'wx'});await writeFile(path.join(stage,'manifest.json'),JSON.stringify(record,null,2),{flag:'wx'});signal?.throwIfAborted();const dest=path.join(cache,key);try{await lstat(dest);throw Error('ACG_CACHE_CONFLICT');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}await rename(stage,dest);return{...await resolve(key),cacheHit:false};
   }finally{await rm(stage,{recursive:true,force:true});}
  };const next=queue.then(run);queue=next.catch(()=>{});return next;
 }
 return{search,acquire,resolve};
}
