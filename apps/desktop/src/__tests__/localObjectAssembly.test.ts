import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {webModelingPlanSchema,type WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {createModelAssetService} from '../canvas/scene/modelAssetService';
import {subjectMentions} from '../canvas/scene/modelSubjects';
import {assembleLocalObjects,objectBounds} from '../canvas/scene/localObjectAssembly';
import {bindCreativeModels} from '../canvas/scene/creativeModelAssets';

const dirs:string[]=[];afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
const empty=()=>webModelingPlanSchema.parse({version:1,objects:[]});
function fixture(){
 const search=vi.fn(async(request:string)=>({words:[request],candidates:request==='armchair'||request==='vase'?[{id:request,name:request,score:6,sourceUrl:'https://polyhaven.com/a/'+request}]:[],source:'offline-catalogue',interpretation:'local-lexical-matching-not-language-model'}));
 const acquire=vi.fn(async(id:string)=>({cacheHit:true,directory:'fixture',record:{key:`phm_${id}_2k`,name:id,authors:['Fixture'],sourceUrl:`https://polyhaven.com/a/${id}`},decoded:{bounds:{min:[-.25,-.2,0],max:[.25,.2,id==='vase'?.44:1.58]},vertices:3,faces:1,primitives:[{name:id,vertices:[[-.25,-.2,0],[.25,-.2,0],[0,.2,id==='vase'?.44:1.58]],faces:[[0,1,2]],uv:[[0,0],[1,0],[.5,1]],material:{color:[.5,.4,.3,1],roughness:.7,metallic:0}}]}}));
 const event=vi.fn(async(..._args:unknown[])=>{}),reserveWork=vi.fn(async()=>{});
 return {models:{search,acquire,resolve:async(key:string)=>acquire(key.slice(4,-3))} as unknown as ReturnType<typeof createModelAssetService>,search,acquire,event,reserveWork,online:false,signal:new AbortController().signal,current:async()=>{}};
}
it('splits the original brief by object category, with noun boundaries and no adjective-only substitutes',()=>{
 expect(subjectMentions('一位成年人物站在木质扶手椅旁，旁边摆放一只陶瓷花瓶，使用摄影棚柔光照明')).toEqual(['person','armchair','vase']);
 expect(subjectMentions('fishermans_hat scandinavian stove')).toEqual([]);
 expect(subjectMentions('human scan')).toEqual(['person']);
});
it.each(['man','human scan','standing adult person'])('cannot select hats or stoves for %s',async request=>{
 const dir=await mkdtemp(path.join(tmpdir(),'subject-match-'));dirs.push(dir);
 await writeFile(path.join(dir,'catalogue.json'),JSON.stringify({fishermans_hat:{type:2,name:'Fishermans Hat',tags:['man','clothing']},scandinavian_stove:{type:2,name:'Scandinavian Stove',tags:['human scan','heater']}}));
 const fetch=vi.fn(async()=>{throw Error('network forbidden')});
 // A candidate labelled human scan is also explicitly a stove, so cannot pass.
 const result=await createModelAssetService(dir,fetch).search(request,false);
 expect(result.candidates).toEqual([]);expect(fetch).not.toHaveBeenCalled();
});
it('combines two real-asset contracts with an original editable adult, closed worker and explicit provenance',async()=>{
 const f=fixture(),base=empty(),plan=await assembleLocalObjects('一位成年人站在扶手椅旁，旁边一只花瓶',base,f);
 expect(f.search.mock.calls.map(c=>c[0])).toEqual(['person','armchair','vase']);expect(f.acquire).toHaveBeenCalledTimes(2);expect(f.reserveWork).toHaveBeenCalledTimes(1);
 const person=plan.objects.filter(o=>o.prompt?.startsWith('local-subject:person;'));
 expect(person.map(o=>o.name)).toEqual(expect.arrayContaining(['subject-person-1-face','subject-person-1-hair','subject-person-1-hands','subject-person-1-trousers','subject-person-1-shoes','subject-person-1-irises']));
 expect(person.every(o=>o.mesh&&o.mesh.vertices.length>50&&!o.surface?.modelMaterial)).toBe(true);
 const bounds=objectBounds(person);expect(bounds.min.z).toBeCloseTo(0,6);expect(bounds.max.z).toBeGreaterThan(1.8);
 for(const id of ['armchair','vase']){const o=plan.objects.find(o=>o.bodyGroup===`subject-${id}-1`)!;expect(o.surface?.modelMaterial?.key).toBe(`phm_${id}_2k`);expect(o.mesh?.uv).toHaveLength(3);expect(objectBounds([o]).min.x).toBeGreaterThan(bounds.max.x);}
 expect(plan.objects.length).toBeLessThanOrEqual(32);expect(Buffer.byteLength(JSON.stringify(plan))).toBeLessThan(1_400_000);
 expect(base.objects).toEqual([]);expect(plan.cameras).toHaveLength(2);
});
it('preserves all existing and locked objects, material bindings, motions, camera and world when appending',async()=>{
 const f=fixture();const original=await assembleLocalObjects('花瓶',empty(),f);
 original.objects[0].locked=true;original.blender!.hdri={key:'phh_art_studio_1k'};
 const before=structuredClone(original);const next=await assembleLocalObjects('保留花瓶，追加一位成人',original,f);
 expect(next.objects.slice(0,before.objects.length)).toEqual(before.objects);
 const {objects:ignored,...settings}=next;const {objects:alsoIgnored,...oldSettings}=before;
 expect(settings).toEqual(oldSettings);expect(original).toEqual(before);
 expect(f.event.mock.calls.some(c=>c[1]==='retained')).toBe(true);
});
it('supports a different missing subject using actual curve geometry and explicit placement',async()=>{
 const f=fixture();const plan=await bindCreativeModels(empty(),[{objectName:'bowl-needed',keywords:['bowl'],location:[2,1,.5],scale:1,rotation:[0,0,.2]}],{...f,event:async()=>{}});
 expect(plan.objects[0]).toMatchObject({location:[2,1,.5],rotation:[0,0,.2],bodyGroup:'bowl-needed'});
 expect(plan.objects[0].mesh!.faces.length).toBeGreaterThan(200);
});
it('preserves explicit model-planned camera and all non-target content while satisfying modelNeeds locally',async()=>{
 const f=fixture(),base=await assembleLocalObjects('花瓶',empty(),f),before=structuredClone(base);
 const plan=await bindCreativeModels(base,[{objectName:'adult-new',keywords:['adult','person'],location:[-1,0,0],scale:.9}],{...f,event:async()=>{}});
 expect(plan.camera).toEqual(base.camera);expect(plan.objects.slice(0,base.objects.length)).toEqual(base.objects);expect(base).toEqual(before);
});
it('reports unsupported subjects and never commits a partial assembly or mutates an existing scene',async()=>{
 const f=fixture(),base=empty();await expect(assembleLocalObjects('植物',base,f)).rejects.toThrow('LOCAL_MODEL_UNSUPPORTED');
 expect(f.event.mock.calls.some(c=>c[1]==='missing')).toBe(true);expect(base.objects).toEqual([]);
});
it.each(['一位成人旁边一只独角兽','两个人物','如果灯亮，才悬浮并旋转的花瓶'])('clarifies unsupported object counts or intent before asset/geometry work: %s',async request=>{
 const f=fixture();await expect(assembleLocalObjects(request,empty(),f)).rejects.toThrow();expect(f.search).not.toHaveBeenCalled();expect(f.reserveWork).not.toHaveBeenCalled();
});
it.each(['MODEL_LICENSE_UNPROVEN','MODEL_CACHE_CHANGED','network unavailable'])('does not turn %s into a successful procedural substitute',async error=>{
 const f=fixture();f.search.mockRejectedValueOnce(Error(error));await expect(assembleLocalObjects('成人',empty(),f)).rejects.toThrow(error);expect(f.reserveWork).not.toHaveBeenCalled();
});
it('reserves shared work before constructing geometry and fails closed on budget rejection',async()=>{
 const f=fixture();f.reserveWork.mockRejectedValueOnce(Error('TOOL_BUDGET'));await expect(assembleLocalObjects('成人',empty(),f)).rejects.toThrow('TOOL_BUDGET');expect(f.event.mock.calls.some(c=>c[1]==='modeled')).toBe(false);
});
it('honors cancellation rather than substituting or publishing a partial subject',async()=>{
 const f=fixture(),controller=new AbortController();f.signal=controller.signal;f.search.mockImplementationOnce(async()=>{controller.abort();controller.signal.throwIfAborted();return {} as never;});await expect(assembleLocalObjects('成人',empty(),f)).rejects.toThrow();expect(f.reserveWork).not.toHaveBeenCalled();
});
it('prefers a validated cached match over a higher-ranked uncached online candidate without downloading',async()=>{
 const f=fixture(),asset=await f.acquire('armchair');f.acquire.mockClear();f.online=true;
 f.search.mockResolvedValueOnce({words:['armchair'],candidates:[{id:'uncached',name:'Armchair',score:12,sourceUrl:'https://polyhaven.com/a/uncached'},{id:'armchair',name:'Armchair',score:6,sourceUrl:'https://polyhaven.com/a/armchair'}],source:'public-model-catalogue',interpretation:'local-lexical-matching-not-language-model'});
 f.models.resolve=vi.fn(async key=>{if(key.includes('uncached'))throw Object.assign(Error('absent'),{code:'ENOENT'});return asset as never;});
 const result=await assembleLocalObjects('扶手椅',empty(),f);
 expect(result.objects[0].surface?.modelMaterial?.key).toBe('phm_armchair_2k');expect(f.acquire).not.toHaveBeenCalled();
});
it('does not hide a corrupted cached match by downloading or generating another object',async()=>{
 const f=fixture();f.models.resolve=vi.fn(async()=>{throw Error('MODEL_CACHE_CHANGED');});
 await expect(assembleLocalObjects('花瓶',empty(),f)).rejects.toThrow('MODEL_CACHE_CHANGED');expect(f.acquire).not.toHaveBeenCalled();expect(f.reserveWork).not.toHaveBeenCalled();
});
it.each(['添加一个花瓶','另一个花瓶','add one vase','another vase'])('adds an explicit new instance without reusing the locked existing instance: %s',async request=>{
 const f=fixture(),base=await assembleLocalObjects('花瓶',empty(),f);base.objects[0].locked=true;
 const before=structuredClone(base),result=await assembleLocalObjects(request,base,f);
 expect(result.objects).toHaveLength(2);expect(result.objects[0]).toEqual(before.objects[0]);expect(result.objects[1].bodyGroup).toBe('subject-vase-2');expect(base).toEqual(before);
 expect(result.objects[1].location[0]).toBeGreaterThan(base.objects[0].location[0]);expect(result.camera).toEqual(base.camera);
});
