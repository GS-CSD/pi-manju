import {expect,it,vi} from 'vitest';
import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';
import {localObjectRequests} from '../canvas/scene/localObjectRequests';
import {assembleLocalObjects} from '../canvas/scene/localObjectAssembly';
import {buildLocalSubject} from '../canvas/scene/localSubjectModel';
import {surfaceFrontY,seatTubeOnSurface} from '../canvas/scene/localSurfaceAttachment';

it.each([
 '一位成年人和一个机器人','一个机器人和一位成年人','一位成年人和另一位成年人','一名成年人以及另一名成年人',
 '一位成年人和两把木扶手椅','两个人物','2个花瓶','一个花瓶和一个花瓶','一只碗与一只碗',
 'a person and a robot','a robot and one adult','one adult and another adult','an adult person and another person',
 'two adult persons','2 vases','a person with robot','robot and person','person and person','people','chairs',
 '保留现有对象，追加一个机器人','keep existing objects, add a robot','保留花瓶，追加一个碗和一个机器人',
 '成年人、机器人。','机器人、成年人','adult & robot.','robot&adult','adult + robot','robot + adult','保留现有对象，追加成年人、机器人','成年人旁边有机器人','成年人及机器人','a person near robot','one adult standing beside robot',
])('rejects incomplete instance inventories before any search or geometry: %s',async request=>{
 const search=vi.fn(),reserveWork=vi.fn(),event=vi.fn(async()=>{});
 const base=webModelingPlanSchema.parse({version:1,objects:[]}),before=structuredClone(base);
 await expect(assembleLocalObjects(request,base,{models:{search} as never,online:false,signal:new AbortController().signal,current:async()=>{},reserveWork,event})).rejects.toThrow('MODEL_OBJECTS_CLARIFY');
 expect(search).not.toHaveBeenCalled();expect(reserveWork).not.toHaveBeenCalled();expect(base).toEqual(before);expect(event.mock.calls.length).toBeGreaterThan(0);
});
it.each([
 ['一位成年人物站在木质扶手椅旁，旁边摆放一只陶瓷花瓶，使用摄影棚柔光照明',['person','armchair','vase']],
 ['one adult human person beside a wooden armchair and a ceramic vase, under studio soft lighting',['person','armchair','vase']],
 ['保留现有对象，追加一只碗',['bowl']],['一名成人和一只花瓶',['person','vase']],
 ['keep existing objects, add one bowl',['bowl']],['另一把扶手椅',['armchair']],
 ['成年人、扶手椅、花瓶，使用摄影棚柔光照明',['person','armchair','vase']],
 ['adult & vase + soft lighting',['person','vase']],
 ['展示花瓶，不要旋转',['vase']],
])('retains a complete single-instance inventory: %s',(request,subjects)=>{
 const parsed=localObjectRequests(request as string);expect(parsed.issues).toEqual([]);expect(parsed.subjects).toEqual(subjects);
});
it('retains repeated occurrences instead of using a category set as an inventory',()=>{
 const parsed=localObjectRequests('one adult and another adult');expect(parsed.instances).toHaveLength(2);expect(parsed.subjects).toEqual(['person','person']);expect(parsed.issues.some(i=>i.message.includes('2'))).toBe(true);
});
it.each(['&','＆','+','＋',',','，',';','；','.','．','!','！','?','？','、'])('rejects unknown list items for separator %s without partial work',async separator=>{
 for(const [known,unknown]of [['成年人','机器人'],['adult','robot']])for(const reverse of [false,true]){
  const request=(reverse?[unknown,known]:[known,unknown]).join(' '+separator+' ');
  const search=vi.fn(),reserveWork=vi.fn(),event=vi.fn(async()=>{});
  const base=webModelingPlanSchema.parse({version:1,objects:[]}),before=structuredClone(base);
  expect(localObjectRequests(request).issues.some(i=>i.objectName===unknown)).toBe(true);
  await expect(assembleLocalObjects(request,base,{models:{search} as never,online:false,signal:new AbortController().signal,current:async()=>{},reserveWork,event})).rejects.toThrow('MODEL_OBJECTS_CLARIFY');
  expect(search).not.toHaveBeenCalled();expect(reserveWork).not.toHaveBeenCalled();expect(base).toEqual(before);
 }
});
it.each([
 '保留现有对象，追加碗＋机器人。','保留现有对象，追加机器人 ＆ 碗。',
 'keep existing objects, add robot＋bowl','keep existing objects, add bowl ＆ robot',
])('rejects the complete incremental request before touching existing objects: %s',async request=>{
 const search=vi.fn(),reserveWork=vi.fn(),event=vi.fn(async()=>{});
 const base=webModelingPlanSchema.parse({version:1,objects:[{name:'locked-old',shape:'cube',location:[1,2,3],rotation:[0,0,0],scale:[1,1,1],color:'#abcdef',roughness:.42}]}),before=structuredClone(base);
 await expect(assembleLocalObjects(request,base,{models:{search} as never,online:false,signal:new AbortController().signal,current:async()=>{},reserveWork,event})).rejects.toThrow('MODEL_OBJECTS_CLARIFY');
 expect(search).not.toHaveBeenCalled();expect(reserveWork).not.toHaveBeenCalled();expect(base).toEqual(before);
});
it.each([
 ['成年人＋扶手椅＆花瓶，使用摄影棚柔光照明',['person','armchair','vase']],
 ['成年人+扶手椅&花瓶,使用摄影棚柔光照明',['person','armchair','vase']],
 ['adult＋armchair ＆ vase, studio soft lighting',['person','armchair','vase']],
 ['adult+armchair & vase, studio soft lighting',['person','armchair','vase']],
 ['保留现有对象，追加一只碗。',['bowl']],
 ['adult human person, studio soft lighting',['person']],
])('preserves complete objects and modifiers with equivalent list punctuation: %s',(request,subjects)=>{
 const parsed=localObjectRequests(request as string);expect(parsed.issues).toEqual([]);expect(parsed.subjects).toEqual(subjects);
});
it('preserves original noun spelling and UTF-16 locations instead of normalizing the brief',()=>{
 const request='🪴 成年人 ＋ Ｒobot。',parsed=localObjectRequests(request),instance=parsed.instances[0];
 expect(instance.start).toBe(request.indexOf('成年人'));expect(request.slice(instance.start,instance.end)).toBe('成年人');
 expect(parsed.issues.some(i=>i.objectName==='Ｒobot'&&i.message.includes('Ｒobot'))).toBe(true);
});
it('seats all lip rings on the actual face and closes the five independently reported gaps',async()=>{
 const parts=await buildLocalSubject('person','p',new AbortController().signal),face=parts.find(o=>o.name==='p-face')!.mesh!,lips=parts.find(o=>o.name==='p-lips')!.mesh!;
 const back={...lips,vertices:lips.vertices.map(([x,y,z])=>[x,-y,z] as [number,number,number])};
 for(const x of [-.025,-.015,0,.015,.025]){
  const z=1.569-Math.abs(x)*.002/.029,skin=surfaceFrontY(face,x,z),rear=-surfaceFrontY(back,x,z);
  expect(rear-skin).toBeGreaterThan(.0005);expect(rear-skin).toBeLessThan(.0015);
 }
 const offsets=lips.vertices.map(([x,y,z])=>y-surfaceFrontY(face,x,z));
 expect(Math.max(...offsets)).toBeCloseTo(.0012,10);expect(Math.min(...offsets)).toBeCloseTo(-.0018,10);
});
it('does not change the face surface or accept a missing attachment target',()=>{
 const surface={vertices:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1]] as [number,number,number][],faces:[[0,1,2,3]]};
 const before=structuredClone(surface);expect(surfaceFrontY(surface,.03,.02)).toBe(0);expect(surface).toEqual(before);
 expect(()=>surfaceFrontY(surface,2,0)).toThrow('SURFACE_MISSING');expect(()=>seatTubeOnSurface(surface,surface,16)).toThrow('ATTACHMENT_INVALID');
});
