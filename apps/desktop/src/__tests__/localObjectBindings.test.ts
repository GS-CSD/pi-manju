import {expect,it,vi} from 'vitest';
import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';
import {assembleLocalObjects,objectBounds} from '../canvas/scene/localObjectAssembly';
import {bindingForMember} from '../canvas/scene/localObjectBindings';
import type {createModelAssetService} from '../canvas/scene/modelAssetService';
import {bindCreativeModels} from '../canvas/scene/creativeModelAssets';
import {composeCreativeBranches} from '../canvas/execution/creativeTaskAdapter';

const empty=()=>webModelingPlanSchema.parse({version:1,objects:[]});
it.each(['让 Object-vase-9 旋转','让 OBJECT-VASE-9 旋转','让 xobject-vase-9 旋转'])('does not resolve ID-like variants by internal noun: %s',async request=>{
 const base=await assembleLocalObjects('花瓶',empty(),fixture()),f=fixture();await expect(assembleLocalObjects(request,base,f)).rejects.toThrow('CLARIFY');expect(f.search).not.toHaveBeenCalled();
});
it.each(['让 object-bowl-1 旋转','只让碗旋转'])('does not re-migrate newly unbound manual objects: %s',async request=>{
 const base=webModelingPlanSchema.parse({version:1,objects:[{name:'subject-bowl-1-ceramic',shape:'cube'}],objectBindings:[],objectRelations:[]}),f=fixture();
 await expect(assembleLocalObjects(request,base,f)).rejects.toThrow('CLARIFY');expect(f.search).not.toHaveBeenCalled();
});
it('resolves arbitrary persisted importer IDs using their stored kind and exact mention',async()=>{
 const f=fixture(),base=await bindCreativeModels(empty(),[{objectName:'part0',keywords:['bowl'],location:[0,0,0],scale:1},{objectName:'part1',keywords:['bowl'],location:[1,0,0],scale:1}],{...f,event:async()=>{}});
 const next=await assembleLocalObjects('让 object-part1-1 旋转',base,fixture());expect(next.objectMotions?.[0].bodyGroup).toBe('part1');expect(next.objects[0]).toEqual(base.objects[0]);
 const p=next.objectBindings![1].prompts.at(-1)!;expect(p.request.slice(p.mentionStart,p.mentionEnd)).toBe('object-part1-1');
});
it('preflights all ambiguous model need categories before any work',async()=>{
 const f=fixture();await expect(bindCreativeModels(empty(),[{objectName:'a',keywords:['bowl'],location:[0,0,0],scale:1,sourceSpan:{start:0,end:3}},{objectName:'b',keywords:['bowl','vase'],location:[1,0,0],scale:1,sourceSpan:{start:2,end:3}}],{...f,event:async()=>{},sourceRequest:'一只碗'})).rejects.toThrow('CLARIFY');expect(f.search).not.toHaveBeenCalled();expect(f.reserveWork).not.toHaveBeenCalled();
});
it.each(['让 object-vase-2 旋转','让object-vase-2 花瓶旋转','rotate object-vase-2'])('selects complete explicit identity: %s',async request=>{
 const a=await assembleLocalObjects('花瓶',empty(),fixture()),both=await assembleLocalObjects('另加一只花瓶',a,fixture()),f=fixture();
 const next=await assembleLocalObjects(request,both,f);expect(next.objects[0]).toEqual(both.objects[0]);expect(next.objectMotions?.[0].bodyGroup).toBe(next.objects[1].bodyGroup);expect(f.search).not.toHaveBeenCalled();
 const p=next.objectBindings![1].prompts.at(-1)!;expect(p.request.slice(p.mentionStart,p.mentionEnd)).toContain('object-vase-2');
});
it.each(['让 object-vase-9 旋转','让object-vase-9旋转','rotate object-vase-10','让 object-vase-1-extra 花瓶旋转'])('rejects stale identity without unique-kind fallback: %s',async request=>{
 const a=await assembleLocalObjects('花瓶',empty(),fixture()),f=fixture();await expect(assembleLocalObjects(request,a,f)).rejects.toThrow('CLARIFY');expect(f.search).not.toHaveBeenCalled();expect(f.reserveWork).not.toHaveBeenCalled();
});
it.each([
 {request:'一只碗',spans:[{start:0,end:3},{start:2,end:3}]},
 {request:'碗和碗',spans:[{start:0,end:3}]},
])('rejects reused or nonunique actual mention before search: $request',async({request,spans})=>{
 const f=fixture();await expect(bindCreativeModels(empty(),spans.map((sourceSpan,i)=>({objectName:'b'+i,keywords:['bowl'],location:[0,0,0] as [number,number,number],scale:1,sourceSpan})),{...f,event:async()=>{},sourceRequest:request})).rejects.toThrow('CLARIFY');expect(f.search).not.toHaveBeenCalled();
});
function fixture(){
 const search=vi.fn(async()=>({candidates:[]}));
 return {models:{search} as unknown as ReturnType<typeof createModelAssetService>,search,online:false,signal:new AbortController().signal,current:async()=>{},event:vi.fn(async()=>{}),reserveWork:vi.fn(async()=>{})};
}
it('anchors the repeated vase reference and the added rotating bowl to distinct stable instances',async()=>{
 const base=await assembleLocalObjects('花瓶',empty(),fixture());base.objects[0].locked=true;
 const before=structuredClone(base),f=fixture(),request='保留花瓶，在花瓶左边加一个碗，只让碗旋转';
 const plan=await assembleLocalObjects(request,base,f);
 const vase=plan.objectBindings!.find(b=>b.kind==='vase')!,bowl=plan.objectBindings!.find(b=>b.kind==='bowl')!;
 expect(vase.id).toBe(base.objectBindings![0].id);expect(vase.prompts.filter(p=>p.request===request).map(p=>p.request.slice(p.mentionStart,p.mentionEnd))).toEqual(['花瓶','花瓶']);
 expect(bowl.id).not.toBe(vase.id);expect(bowl.prompts.map(p=>p.role)).toEqual(['new','edit']);
 expect(plan.objectRelations).toEqual([{subjectId:bowl.id,relation:'leftOf',referenceId:vase.id}]);
 expect(plan.objects[0]).toEqual(before.objects[0]);expect(plan.objects[0].prompt).toBe(before.objects[0].prompt);
 expect(objectBounds(plan.objects.filter(o=>bowl.memberNames.includes(o.name))).max.x).toBeLessThan(objectBounds(base.objects).min.x);
 expect(plan.objectMotions?.map(m=>m.bodyGroup)).toEqual([plan.objects.find(o=>bowl.memberNames.includes(o.name))!.bodyGroup]);
 for(const o of plan.objects)expect(bindingForMember(plan,o.name)?.memberNames).toContain(o.name);
 expect(f.search.mock.calls).toHaveLength(1);expect(base).toEqual(before);
 const reopened=webModelingPlanSchema.parse(JSON.parse(JSON.stringify(plan)));
 expect(reopened.objectRelations).toEqual(plan.objectRelations);expect(reopened.objectBindings).toEqual(plan.objectBindings);
});
it('consumes persisted instance identity when two same-kind objects are edited by ordinal',async()=>{
 const first=await assembleLocalObjects('花瓶',empty(),fixture());
 const both=await assembleLocalObjects('再添加一只花瓶',first,fixture());
 const reopened=webModelingPlanSchema.parse(JSON.parse(JSON.stringify(both))),before=structuredClone(reopened),f=fixture();
 const changed=await assembleLocalObjects('保留第一个花瓶，让第二个花瓶旋转',reopened,f);
 expect(changed.objects[0]).toEqual(before.objects[0]);expect(changed.objectBindings?.map(b=>b.id)).toEqual(before.objectBindings?.map(b=>b.id));
 expect(changed.objectMotions?.map(m=>m.bodyGroup)).toEqual([changed.objects[1].bodyGroup]);expect(f.search).not.toHaveBeenCalled();
 for(const request of ['让花瓶旋转','让第一个花瓶旋转，让第二个花瓶旋转']){
  const no=fixture();await expect(assembleLocalObjects(request,both,no)).rejects.toThrow('CLARIFY');expect(no.search).not.toHaveBeenCalled();expect(no.reserveWork).not.toHaveBeenCalled();
 }
 expect(reopened).toEqual(before);
});
it('resolves the new bowl reference within the current request without touching an existing locked bowl',async()=>{
 const base=await assembleLocalObjects('花瓶和碗',empty(),fixture());for(const o of base.objects)o.locked=true;
 const before=structuredClone(base),f=fixture(),next=await assembleLocalObjects('保留花瓶，在花瓶左边加一个碗，只让碗旋转',base,f);
 expect(next.objects).toHaveLength(3);expect(next.objects.slice(0,2)).toEqual(before.objects);expect(f.search).toHaveBeenCalledTimes(1);
 expect(next.objectMotions?.map(m=>m.bodyGroup)).toEqual([next.objects[2].bodyGroup]);
 expect(next.objectRelations?.[0].subjectId).toBe(next.objectBindings!.find(b=>b.memberNames.includes(next.objects[2].name))!.id);
});
it('keeps compound members and original procedural provenance tied to one parent across reopen',async()=>{
 const plan=await assembleLocalObjects('成年人',empty(),fixture()),binding=plan.objectBindings![0];
 expect(binding.memberNames.length).toBeGreaterThan(10);expect(plan.objects.every(o=>bindingForMember(plan,o.name)?.id===binding.id)).toBe(true);
 expect(plan.objects.every(o=>o.prompt?.startsWith('local-subject:person;'))).toBe(true);
 expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(plan))).objectBindings).toEqual(plan.objectBindings);
});
it('rejects corrupt instance membership, relations and prompt offsets, retaining legacy compatibility',async()=>{
 const plan=await assembleLocalObjects('花瓶',empty(),fixture());
 for(const mutate of [
  (p:typeof plan)=>p.objectBindings!.push(structuredClone(p.objectBindings![0])),
  (p:typeof plan)=>{p.objectBindings![0].memberNames=['ghost'];},
  (p:typeof plan)=>{p.objectBindings![0].prompts[0].end=100;},
  (p:typeof plan)=>{p.objectRelations=[{subjectId:p.objectBindings![0].id,referenceId:'ghost',relation:'leftOf'}];},
 ]){const bad=structuredClone(plan);mutate(bad);expect(webModelingPlanSchema.safeParse(bad).success).toBe(false);}
 const {objectBindings:ignored,...legacy}=plan;expect(webModelingPlanSchema.safeParse(legacy).success).toBe(true);
});
it.each(['保留花瓶，添加碗放在花瓶左边','添加碗放在花瓶左边','把碗添加到花瓶左边','keep vase, add bowl to the left of vase','add bowl to the left of vase'])('binds the add and anchor mentions separately: %s',async request=>{
 const base=await assembleLocalObjects('花瓶',empty(),fixture());base.objects[0].locked=true;const before=structuredClone(base),f=fixture();
 const next=await assembleLocalObjects(request,base,f);
 expect(next.objects).toHaveLength(2);expect(next.objects[0]).toEqual(before.objects[0]);expect(f.search).toHaveBeenCalledTimes(1);
 expect(next.objectRelations?.[0]).toMatchObject({subjectId:next.objectBindings?.find(b=>b.kind==='bowl')?.id,referenceId:base.objectBindings![0].id,relation:'leftOf'});
 const changed=await assembleLocalObjects('只让碗旋转',webModelingPlanSchema.parse(JSON.parse(JSON.stringify(next))),fixture());
 expect(changed.objectMotions?.map(m=>m.bodyGroup)).toEqual([next.objects[1].bodyGroup]);expect(changed.objects[0]).toEqual(before.objects[0]);
});
it.each(['另加一只花瓶','保留花瓶，另加一只花瓶'])('creates one distinct instance for %s',async request=>{
 const base=await assembleLocalObjects('花瓶',empty(),fixture());base.objects[0].locked=true;const f=fixture(),next=await assembleLocalObjects(request,base,f);
 expect(next.objects).toHaveLength(2);expect(next.objects[0]).toEqual(base.objects[0]);expect(new Set(next.objectBindings?.map(b=>b.id)).size).toBe(2);expect(f.search).toHaveBeenCalledTimes(1);
 expect(next.objectBindings![1].prompts[0].request).toBe(request);expect(next.objectBindings![1].prompts[0].role).toBe('new');
});
it.each([[-1,'花瓶悬浮',-.5],[-.25,'花瓶接地',-.25]]as const)('preserves the existing floor %s during first camera setup',async(groundZ,request,minZ)=>{
 const base=webModelingPlanSchema.parse({...empty(),physics:{groundZ,gravity:[0,0,-4]},background:'#123456',durationSeconds:6}),f=fixture(),next=await assembleLocalObjects(request,base,f);
 expect(next.physics).toEqual(base.physics);expect(next.background).toBe(base.background);expect(next.durationSeconds).toBe(6);expect(objectBounds(next.objects).min.z).toBeCloseTo(minZ,10);
 expect(f.event.mock.calls.filter(c=>(c as unknown[])[1]==='geometry-check').map(c=>(c as unknown[])[2]).join(' ')).toContain(request.includes('接地')?'Z='+groundZ:'明确悬浮');
 expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(next))).physics).toEqual(base.physics);
});
it('anchors model needs to exact original spans and rejects ambiguous mapping before I/O',async()=>{
 const f=fixture(),request='一个碗，旁边一个花瓶',plan=await bindCreativeModels(empty(),[{objectName:'bowl-needed',keywords:['bowl'],location:[0,0,0],scale:1}],{...f,event:async()=>{},sourceRequest:request});
 expect(plan.objectBindings![0].prompts[0]).toMatchObject({request,mentionStart:2,mentionEnd:3,role:'new'});expect(plan.objectBindings![0].memberNames).toEqual(plan.objects.map(o=>o.name));
 const no=fixture();await expect(bindCreativeModels(empty(),[{objectName:'v',keywords:['vase'],location:[0,0,0],scale:1}],{...no,event:async()=>{},sourceRequest:'保留花瓶，添加花瓶'})).rejects.toThrow('CLARIFY');expect(no.search).not.toHaveBeenCalled();
});
it('merges branch binding ownership and refuses conflicting stable IDs',async()=>{
 const a=await assembleLocalObjects('花瓶',empty(),fixture()),b=await assembleLocalObjects('碗',empty(),fixture());
 const branches=[{role:'environment',plan:a,source:'asset',rationale:'fixture'},{role:'props',plan:b,source:'asset',rationale:'fixture'}]as Parameters<typeof composeCreativeBranches>[0];
 const merged=composeCreativeBranches(branches);expect(merged.objectBindings).toHaveLength(2);expect(merged.objectBindings!.flatMap(x=>x.memberNames).sort()).toEqual(merged.objects.map(o=>o.name).sort());
 b.objectBindings![0].id=a.objectBindings![0].id;expect(()=>composeCreativeBranches(branches)).toThrow('BRANCH_CONFLICT');
});
it('retains two explicit model-planned instances without category deduplication',async()=>{
 const f=fixture(),request='碗和碗',needs=[{objectName:'bowl-a',keywords:['bowl'],location:[-1,0,0]as [number,number,number],scale:1,sourceSpan:{start:0,end:1}},{objectName:'bowl-b',keywords:['bowl'],location:[1,0,0]as [number,number,number],scale:1,sourceSpan:{start:2,end:3}}];
 const plan=await bindCreativeModels(empty(),needs,{...f,event:async()=>{},sourceRequest:request});
 expect(plan.objectBindings).toHaveLength(2);expect(new Set(plan.objectBindings!.map(b=>b.id)).size).toBe(2);expect(plan.objects.map(o=>o.location[0])).toEqual([-1,1]);
 const edited=await assembleLocalObjects('让第二个碗旋转',webModelingPlanSchema.parse(JSON.parse(JSON.stringify(plan))),fixture());
 expect(edited.objectMotions?.map(m=>m.bodyGroup)).toEqual(['bowl-b']);expect(edited.objects[0]).toEqual(plan.objects[0]);
 const no=fixture();await expect(bindCreativeModels(empty(),[{...needs[0],sourceSpan:{start:0,end:1}}],{...no,event:async()=>{},sourceRequest:'花瓶'})).rejects.toThrow('CLARIFY');expect(no.search).not.toHaveBeenCalled();
});
