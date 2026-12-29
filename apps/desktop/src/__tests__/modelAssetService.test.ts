import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createModelAssetService} from '../canvas/scene/modelAssetService';
const dirs:string[]=[];afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function setup(options:{license?:boolean;invalidGltf?:boolean;malicious?:boolean;corrupt?:boolean}={}){
 const directory=await mkdtemp(path.join(tmpdir(),'model-assets-'));dirs.push(directory);
 const binary=Buffer.alloc(42);[0,0,0,1,0,0,0,1,0].forEach((v,i)=>binary.writeFloatLE(v,i*4));[0,1,2].forEach((v,i)=>binary.writeUInt16LE(v,36+i*2));
 const gltf=Buffer.from(JSON.stringify({asset:{version:'2.0'},scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:[{attributes:{POSITION:0},indices:1}]}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'},{bufferView:1,componentType:5123,count:3,type:'SCALAR'}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:6}],buffers:[{uri:'unit.bin',byteLength:42}],...(options.invalidGltf?{extensionsRequired:['unapproved']}:{})}));
 const url=(f:string)=>`https://dl.polyhaven.org/file/ph-assets/Models/gltf/2k/unit_model/${f}`;
 const declared=(f:string,b:Buffer)=>({url:url(f),size:b.length,md5:createHash('md5').update(b).digest('hex')});
 const info={type:2,name:'Unit Model',authors:{Author:'All'},files_hash:'provider-file-revision',tags:['vase'],categories:['objects']};
 const api={gltf:{'2k':{gltf:{...declared('unit.gltf',gltf),include:{[options.malicious?'../unit.bin':'unit.bin']:declared('unit.bin',binary)}}}}};
 const fetch=vi.fn(async(u:string,_limit:number,signal?:AbortSignal)=>{signal?.throwIfAborted();if(u.endsWith('llms.txt'))return Buffer.from('No key and no signup');if(u.includes('/assets?'))return Buffer.from(JSON.stringify({unit_model:info}));if(u.includes('/info/'))return Buffer.from(JSON.stringify(info));if(u.endsWith('/license'))return Buffer.from(options.license===false?'All rights reserved. CC0 is another license.':'original work of Poly Haven. Our assets are all licensed as CC0');if(u.includes('/files/'))return Buffer.from(JSON.stringify(api));if(u.endsWith('.gltf'))return gltf;if(u.endsWith('.bin'))return options.corrupt?Buffer.alloc(binary.length,1):binary;throw Error('Unexpected URL')});
 return{directory,fetch,service:createModelAssetService(directory,fetch)};
}
it('queries a public directory, verifies real binary mesh bytes and persists reusable offline cache',async()=>{
 const f=await setup();const found=await f.service.search('展示花瓶',true);expect(found.words).toEqual(['vase']);expect(found.candidates[0].id).toBe('unit_model');
 const a=await f.service.acquire(found.candidates[0].id,true);expect(a.cacheHit).toBe(false);expect(a.decoded.vertices).toBe(3);expect(a.record).toMatchObject({sourceUrl:'https://polyhaven.com/a/unit_model',license:'CC0-1.0',authors:['Author']});
 const forbidden=vi.fn(async()=>{throw Error('NETWORK MUST STAY OFF')});const offline=createModelAssetService(f.directory,forbidden);const b=await offline.acquire('unit_model',false);expect(b.cacheHit).toBe(true);expect(b.decoded).toEqual(a.decoded);expect(forbidden).not.toHaveBeenCalled();
 const bin=path.join(b.directory,'unit.bin');const saved=await readFile(bin);saved[0]^=1;await writeFile(bin,saved);await expect(offline.resolve(b.record.key)).rejects.toThrow('MODEL_CACHE_CHANGED');
});
it.each([{license:false},{invalidGltf:true},{malicious:true},{corrupt:true}])('rejects invalid licenses, formats, paths or identity before cache publication: %j',async options=>{
 const f=await setup(options);await expect(f.service.acquire('unit_model',true)).rejects.toThrow();await expect(f.service.resolve('phm_unit_model_2k')).rejects.toThrow();
 if(!options.corrupt)expect(f.fetch.mock.calls.filter(([u])=>u.endsWith('.bin'))).toHaveLength(0);
});
it('does no network on offline miss or already-cancelled acquisition and denies path-shaped IDs',async()=>{
 const f=await setup();await expect(f.service.acquire('unit_model',false)).rejects.toThrow('MODEL_OFFLINE_CACHE_MISS');await expect(f.service.acquire('../escape',true)).rejects.toThrow();await expect(f.service.acquire('unit_model',true,AbortSignal.abort())).rejects.toThrow();expect(f.fetch).not.toHaveBeenCalled();
});
