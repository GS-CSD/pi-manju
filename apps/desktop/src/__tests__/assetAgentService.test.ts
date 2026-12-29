import{afterEach,expect,it,vi}from'vitest';import{mkdtemp,rm,readFile,writeFile}from'node:fs/promises';import{tmpdir}from'node:os';import path from'node:path';import{createHash}from'node:crypto';
import{createAssetAgentService,allowedAssetUrl,assetKeywords}from'../canvas/scene/assetAgentService';import{materialKeywords}from'../canvas/scene/assetIntent';
const dirs:string[]=[];afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true})});
async function fixture({policy=true,type=1,redirect=false,corrupt=false}:{policy?:boolean;type?:number;redirect?:boolean;corrupt?:boolean}={}){
 const directory=await mkdtemp(path.join(tmpdir(),'asset-agent-'));dirs.push(directory);
 // Structural JPEG test fixture only. Not a pixel-decoded or real material image.
 const jpeg=Buffer.from([255,216,255,192,0,17,8,8,0,8,0,3,1,17,0,2,17,0,3,17,0,255,218,0,2,0,255,217]);
 const info={type,name:'Unit Leather',authors:{Artist:'All'},tags:['leather','brown'],categories:['leather'],files_hash:'provider-revision',dimensions:[400,400]};
 const files=Object.fromEntries(['Diffuse','Rough','nor_gl'].map((k,i)=>[k,{'2k':{jpg:{size:jpeg.length,md5:createHash('md5').update(jpeg).digest('hex'),url:redirect?'https://evil.invalid/test.jpg':`https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/unit_leather/channel${i}.jpg`}}}]));
 const fetchBytes=vi.fn(async(url:string,_max:number,signal?:AbortSignal,onBytes?:(n:number)=>void)=>{signal?.throwIfAborted();if(url.endsWith('/llms.txt'))return Buffer.from('No key and no signup');if(url.includes('/assets?'))return Buffer.from(JSON.stringify({unit_leather:info}));if(url.includes('/info/'))return Buffer.from(JSON.stringify(info));if(url.endsWith('/license'))return Buffer.from(policy?'original work of Poly Haven staff. Our assets are all licensed as CC0':'CC0 mentioned in an unrelated footer. All rights reserved.');if(url.includes('/files/'))return Buffer.from(JSON.stringify(files));if(url.endsWith('.jpg')){onBytes?.(jpeg.length);return corrupt?Buffer.from('different bytes'):jpeg}throw Error('unexpected '+url)});
 return{directory,fetchBytes,service:createAssetAgentService(directory,fetchBytes),jpeg};
}
async function settle(s:ReturnType<typeof createAssetAgentService>,id:string){let task:any;await vi.waitFor(async()=>{task=await s.get({projectId:'p',id});expect(task.status).not.toBe('downloading')},{timeout:3000});return task;}
it('extracts only generic material taxonomy and rejects arbitrary hosts/URLs',()=>{
 expect(materialKeywords('private actor alice brown satchel, /secret/path')).toEqual(['leather','brown']);expect(materialKeywords('unknown translucent nebula')).toEqual([]);expect(assetKeywords(['皮革'])).toContain('leather');
 for(const url of ['http://api.polyhaven.com/a','https://api.polyhaven.com.evil.invalid/a','https://127.0.0.1/a','https://u:p@api.polyhaven.com/a','https://api.polyhaven.com:444/a','https://evil.invalid/x'])expect(()=>allowedAssetUrl(url)).toThrow();
});
it('downloads only the three declared maps then verifies and reuses cache with network disabled',async()=>{
 const f=await fixture();const found=await f.service.search({projectId:'p',keywords:['皮革'],online:true});expect(found.candidates[0]).toMatchObject({id:'unit_leather',site:'Poly Haven',license:'CC0-1.0'});
 const task=await settle(f.service,(await f.service.start({projectId:'p',assetId:'unit_leather',resolution:'2k',online:true})).id);expect(task.status).toBe('succeeded');expect(f.fetchBytes.mock.calls.filter(([url])=>url.endsWith('.jpg'))).toHaveLength(3);
 const value=await f.service.resolve(task.key);expect(value.record.licenseProof).toMatchObject({assetInfoUrl:'https://api.polyhaven.com/info/unit_leather',licenseUrl:'https://polyhaven.com/license'});expect(value.record.files.map(file=>file.channel)).toEqual(['color','roughness','normal']);
 const calls=f.fetchBytes.mock.calls.length;const offline=await settle(f.service,(await f.service.start({projectId:'p',assetId:'unit_leather',resolution:'2k',online:false})).id);expect(offline).toMatchObject({status:'succeeded',cacheHit:true,key:task.key});expect(f.fetchBytes).toHaveBeenCalledTimes(calls);
 await expect(f.service.get({projectId:'other',id:offline.id})).rejects.toThrow();
 await writeFile(path.join(value.directory,'roughness.jpg'),Buffer.alloc(f.jpeg.length));await expect(f.service.resolve(task.key)).rejects.toThrow('ASSET_CACHE_CHANGED');
});
it.each([{policy:false},{type:0},{redirect:true},{corrupt:true}])('fails closed for noncompliant metadata or bytes: %j',async options=>{
 const f=await fixture(options);const t=await settle(f.service,(await f.service.start({projectId:'p',assetId:'unit_leather',resolution:'2k',online:true})).id);expect(t.status).toBe('failed');expect(t.key).toBeUndefined();
 if(!options.corrupt)expect(f.fetchBytes.mock.calls.filter(([url])=>url.endsWith('.jpg'))).toHaveLength(0);
});
it('does not fetch on offline cache miss or a cancelled queued intention',async()=>{
 const f=await fixture();const offline=await settle(f.service,(await f.service.start({projectId:'p',assetId:'unit_leather',resolution:'2k',online:false})).id);expect(offline.status).toBe('failed');expect(f.fetchBytes).not.toHaveBeenCalled();
 const j=await f.service.start({projectId:'p',assetId:'unit_leather',resolution:'2k',online:true});await f.service.cancel({projectId:'p',id:j.id});const stopped=await settle(f.service,j.id);expect(stopped.status).toBe('cancelled');expect(f.fetchBytes.mock.calls.filter(([url])=>url.endsWith('.jpg'))).toHaveLength(0);
});
