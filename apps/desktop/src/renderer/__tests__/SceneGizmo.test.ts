import {expect,it,vi} from 'vitest';
import {GridHelper,Mesh,Group} from 'three';
import type {TransformControls} from 'three/addons/controls/TransformControls.js';
import {webModelingPlanSchema} from '@jarvis/runtime/videoStudio/browser';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {PerspectiveCamera} from 'three';
import {createSceneGizmo,finishTransform,type GizmoSettings} from '../videoStudio/modeling/SceneGizmo';

function fixture(orbit?:OrbitControls){
 const objects=webModelingPlanSchema.parse({version:1,objects:[
  {name:'orbit',shape:'torus',bodyGroup:'free',bodyType:'fixed',location:[0,0,3]},
  {name:'wing',shape:'cone',bodyGroup:'free',bodyType:'fixed',location:[1,2,4]}
 ]}).objects;
 const meshes=objects.map(o=>{const mesh=new Mesh();mesh.position.fromArray(o.location);mesh.scale.fromArray(o.scale);return mesh;});
 const listeners=new Map<string,()=>void>(),helper=new Group(),element=orbit?.domElement??document.createElement('canvas');
 const transform={dragging:false,axis:null as string|null,domElement:element,disconnect:vi.fn(),connect:vi.fn(),setMode:vi.fn(),setTranslationSnap:vi.fn(),setRotationSnap:vi.fn(),setScaleSnap:vi.fn(),setSize:vi.fn(),attach:vi.fn(),detach:vi.fn(),getHelper:()=>helper,pointerUp:vi.fn(),
  addEventListener:(name:string,fn:()=>void)=>listeners.set(name,fn),removeEventListener:vi.fn()};
 const toolsRef:{current:GizmoSettings}={current:{mode:'translate',group:true,step:.25,snap:true,clean:false}};
 const grid=new GridHelper(),controls=orbit??{enabled:true},update=vi.fn(),setError=vi.fn();let blocked=false;
 const gizmo=createSceneGizmo({transform:transform as unknown as TransformControls,controls,objects,meshes,selected:1,grid,toolsRef,motions:undefined,blocked:()=>blocked,update,setError});
 return {gizmo,transform,controls,objects,meshes,helper,element,toolsRef,grid,update,setError,emit:(name:string)=>listeners.get(name)?.(),block:()=>{blocked=true}};
}
it('uses first member as group anchor and commits the group exactly once',()=>{
 const f=fixture();f.gizmo.sync(false);expect(f.transform.attach).toHaveBeenCalledWith(f.meshes[0]);
 expect(f.transform.setTranslationSnap).toHaveBeenCalledWith(.25);expect(f.transform.setRotationSnap).toHaveBeenCalledWith(Math.PI/12);
 f.emit('mouseDown');f.meshes[0].position.x=.5;f.emit('objectChange');expect(f.meshes[1].position.toArray()).toEqual([1.5,2,4]);
 expect(f.update).not.toHaveBeenCalled();f.emit('mouseUp');f.emit('mouseUp');
 expect(f.update).toHaveBeenCalledOnce();expect(f.update.mock.calls[0][0][1].location).toEqual([1.5,2,4]);f.gizmo.dispose();
});
it('hides all editing aids for export independently of clean-view setting and restores afterwards',()=>{
 const f=fixture();f.gizmo.sync(false);expect(f.grid.visible).toBe(true);expect(f.helper.visible).toBe(true);
 f.gizmo.sync(true);expect(f.grid.visible).toBe(false);expect(f.helper.visible).toBe(false);
 f.gizmo.sync(false);expect(f.grid.visible).toBe(true);expect(f.helper.visible).toBe(true);
 f.toolsRef.current={...f.toolsRef.current,clean:true};f.gizmo.sync(false);expect(f.helper.visible).toBe(false);expect(f.grid.visible).toBe(false);f.gizmo.dispose();
});
it('cancels interrupted gestures and restores all members without writing history',()=>{
 const f=fixture();f.gizmo.sync(false);f.emit('mouseDown');f.meshes[0].position.z=5;f.emit('objectChange');
 f.element.dispatchEvent(new Event('pointercancel'));expect(f.meshes[0].position.z).toBe(3);expect(f.meshes[1].position.z).toBe(4);
 f.emit('mouseUp');expect(f.update).not.toHaveBeenCalled();f.gizmo.dispose();
});
it('Z-only transforms retain exact draft X/Y after a float32 reset, including a companion at X=20',()=>{
 const f=fixture();f.objects[0].location=[.28,-.07,1.83];f.objects[1].location=[20,-.07,2.14];
 f.meshes[0].position.set(Math.fround(.28),Math.fround(-.07),2.1);
 const result=finishTransform({objects:f.objects,selected:1,group:true,motions:undefined},'translate',f.meshes[0],'Z');
 expect(result[0].location).toEqual([.28,-.07,2.1]);
 expect(result[1].location[0]).toBe(20);expect(result[1].location[1]).toBe(-.07);expect(result[1].location[2]).toBeCloseTo(2.41);
 expect(result[0].rotation).toBe(f.objects[0].rotation);expect(result[0].scale).toBe(f.objects[0].scale);
 f.objects[1].location[2]=19.99;
 expect(()=>finishTransform({objects:f.objects,selected:1,group:true,motions:undefined},'translate',f.meshes[0],'Z')).toThrow('位置');
 expect(f.objects[1].location[2]).toBe(19.99);f.gizmo.dispose();
});
it('does not let float32 noise move inactive axes during the live gesture',()=>{
 const f=fixture();f.objects[0].location=[.28,-.07,1.83];f.objects[1].location=[20,-.07,2.14];
 f.gizmo.sync(false);f.transform.axis='Z';f.emit('mouseDown');
 f.meshes[0].position.set(Math.fround(.28),Math.fround(-.07),2.1);f.emit('objectChange');
 expect(f.meshes[0].position.x).toBe(.28);expect(f.meshes[1].position.x).toBe(20);
 f.emit('mouseUp');expect(f.update).toHaveBeenCalledOnce();expect(f.update.mock.calls[0][0][1].location[0]).toBe(20);f.gizmo.dispose();
});
it('lets OrbitControls finish the cancelled pointer and start the next one-finger gesture normally',()=>{
 const canvas=document.createElement('canvas');document.body.append(canvas);
 canvas.setPointerCapture=vi.fn();canvas.releasePointerCapture=vi.fn();
 const orbit=new OrbitControls(new PerspectiveCamera(),canvas),ended=vi.fn();orbit.addEventListener('end',ended);
 const f=fixture(orbit);
 function touch(type:string,id:number){const e=new Event(type,{bubbles:true});Object.assign(e,{pointerId:id,pointerType:'touch',pageX:50,pageY:50,clientX:50,clientY:50});canvas.dispatchEvent(e);}
 f.gizmo.sync(false);touch('pointerdown',1);f.emit('mouseDown');
 f.meshes[0].position.z=5;f.emit('objectChange');touch('pointercancel',1);
 expect(ended).toHaveBeenCalledOnce();expect(f.update).not.toHaveBeenCalled();expect(f.meshes[0].position.z).toBe(3);
 touch('pointerdown',2);touch('pointerup',2);expect(ended).toHaveBeenCalledTimes(2);
 expect(f.transform.axis).toBe(null);expect(f.transform.disconnect).toHaveBeenCalledOnce();
 f.gizmo.dispose();orbit.dispose();canvas.remove();
});
it('rejects over-limit group moves atomically and never writes during an execution lock',()=>{
 const f=fixture();f.gizmo.sync(false);f.emit('mouseDown');f.meshes[0].position.x=20;f.emit('objectChange');f.emit('mouseUp');
 expect(f.update).not.toHaveBeenCalled();expect(f.setError).toHaveBeenCalledWith(expect.stringContaining('位置'));expect(f.meshes[1].position.x).toBe(1);
 f.emit('mouseDown');f.meshes[0].position.z=5;f.block();f.emit('mouseUp');expect(f.update).not.toHaveBeenCalled();expect(f.meshes[0].position.z).toBe(3);f.gizmo.dispose();
});
