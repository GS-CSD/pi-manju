import {expect,it,vi} from 'vitest';
import {webModelingPlanSchema,sampleWebSceneObjectMotion} from '@jarvis/runtime/videoStudio/browser';
import {assembleLocalObjects,objectBounds} from '../canvas/scene/localObjectAssembly';
const empty=()=>webModelingPlanSchema.parse({version:1,objects:[]});
function fixture(){return {models:{search:vi.fn(async()=>({candidates:[]}))} as never,online:false,signal:new AbortController().signal,current:async()=>{},reserveWork:vi.fn(async()=>{}),event:vi.fn(async()=>{})};}
async function vase(){return assembleLocalObjects('花瓶悬浮',empty(),fixture());}
it.each(['让花瓶接地','花瓶不要悬浮'])('grounds an existing group without changing other axes or posture: %s',async request=>{
 const p=await vase();p.physics!.groundZ=-.3;const before=structuredClone(p),f=fixture(),next=await assembleLocalObjects(request,p,f);
 expect(objectBounds(next.objects).min.z).toBeCloseTo(-.3,12);expect(next.objects[0].location.slice(0,2)).toEqual(p.objects[0].location.slice(0,2));expect(next.objects[0].rotation).toEqual(p.objects[0].rotation);expect(next.objects[0].mesh).toEqual(p.objects[0].mesh);expect(p).toEqual(before);expect(f.models).toHaveProperty('search');expect((f.models as any).search).not.toHaveBeenCalled();
});
it('preserves a kept floating height, including when adding another object',async()=>{
 const p=await vase();p.objects[0].location[2]=1.25;const before=structuredClone(p.objects[0]),next=await assembleLocalObjects('保持花瓶悬浮，添加碗',p,fixture());expect(next.objects[0]).toEqual(before);
 const rotated=await assembleLocalObjects('让花瓶旋转',p,fixture());expect(rotated.objects[0].location[2]).toBe(1.25);expect(rotated.objectMotions![0].keyframes[0].location[2]).toBe(1.25);
});
it('assigns collision-free edit groups to an ungrouped cylinder and preserves unrelated objects',async()=>{
 const p=webModelingPlanSchema.parse({version:1,objects:[{name:'花瓶',shape:'cylinder',location:[1,2,.4],scale:[.2,.2,.4],rotation:[0,0,.2]},{name:'Unrelated',shape:'cube',bodyGroup:'edit-vase-1',locked:true}]}),before=structuredClone(p),next=await assembleLocalObjects('让花瓶旋转',p,fixture());
 expect(next.objects).toHaveLength(2);expect(next.objects[0].bodyGroup).toBe('edit-vase-2');expect(next.objects[1]).toEqual(p.objects[1]);expect(next.objects[0].location).toEqual(p.objects[0].location);expect(next.objects[0].rotation).toEqual(p.objects[0].rotation);expect(sampleWebSceneObjectMotion(next.objectMotions![0],1,4).rotation![2]).toBeCloseTo(Math.PI/2);expect(p).toEqual(before);
});
it('assigns a removed procedural group but refuses a mixed group before work',async()=>{
 const p=await vase();delete p.objects[0].bodyGroup;const next=await assembleLocalObjects('让花瓶旋转',p,fixture());expect(next.objectMotions![0].bodyGroup).toBe(next.objects[0].bodyGroup);
 const mixed=webModelingPlanSchema.parse({version:1,objects:[{name:'花瓶',shape:'cylinder',bodyGroup:'mixed'},{name:'碗',shape:'sphere',bodyGroup:'mixed',locked:true}]}),f=fixture(),before=structuredClone(mixed);
 await expect(assembleLocalObjects('让花瓶旋转',mixed,f)).rejects.toThrow('CLARIFY');expect((f.models as any).search).not.toHaveBeenCalled();expect(mixed).toEqual(before);
});
it.each(['＋','+','＆','&','和','、'])('rejects duplicate new instances despite a kept object or anchor: %s',async separator=>{
 const p=await vase();p.objects[0].locked=true;
 for(const [request,base]of [['保留花瓶，添加碗'+separator+'碗。',p],['花瓶左边放碗'+separator+'碗。',empty()]]as const){const f=fixture();await expect(assembleLocalObjects(request,base,f)).rejects.toThrow('CLARIFY');expect((f.models as any).search).not.toHaveBeenCalled();expect(f.reserveWork).not.toHaveBeenCalled();}
});
it.each(['keep vase, add bowl + bowl','keep vase, add bowl ＋ bowl','keep vase, add bowl ＆ bowl','keep vase, add bowl and bowl','keep vase, add a bowl and another bowl'])('rejects duplicate English new objects: %s',async request=>{
 const p=await vase(),f=fixture();await expect(assembleLocalObjects(request,p,f)).rejects.toThrow('CLARIFY');expect((f.models as any).search).not.toHaveBeenCalled();
});
it.each(['保留花瓶，碗放在花瓶左边','保留花瓶并添加碗','保留花瓶，添加碗','再添加一只花瓶','保留花瓶并再添加一只花瓶'])('retains valid reference/append cases: %s',async request=>{
 const p=await vase();p.objects[0].locked=true;const before=structuredClone(p.objects[0]),next=await assembleLocalObjects(request,p,fixture());expect(next.objects).toHaveLength(2);expect(next.objects[0]).toEqual(before);
});
