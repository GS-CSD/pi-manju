import{expect,it}from'vitest';import{webModelingPlanSchema}from'@jarvis/runtime/videoStudio/browser';import{modelCameraRework}from'../canvas/scene/modelCameraRework';
const plan=()=>webModelingPlanSchema.parse({version:1,camera:{position:[3,-5,2],target:[0,0,1],fov:40},objects:[{name:'real-asset-fixture',shape:'cube',location:[0,0,1]}]});
it.each(['镜头拉近10%','相机拉远20%'])('synchronizes a unique matching named static camera: %s',note=>{
 const p=plan();p.cameras=[{id:'overview',name:'Overview',...p.camera!}];p.activeCameraId='overview';const original=structuredClone(p),updated=modelCameraRework(p,note);expect(updated.cameras![0]).toEqual({...original.cameras![0],position:updated.camera!.position});expect(updated.activeCameraId).toBe('overview');expect(updated.objects).toEqual(original.objects);expect(updated.camera?.target).toEqual(original.camera!.target);expect(p).toEqual(original);
});
it('rejects multiple cameras and inconsistent active selection',()=>{
 const p=plan();p.cameras=[{id:'a',name:'a',...p.camera!},{id:'b',name:'b',...p.camera!}];expect(()=>modelCameraRework(p,'镜头拉近10%')).toThrow('STATIC');p.cameras.pop();p.activeCameraId='b';expect(()=>modelCameraRework(p,'镜头拉近10%')).toThrow('STATIC');
});
it.each([['镜头拉近20%',.8],['相机拉远10%',1.1]]as const)('changes only camera position for an exact finite human instruction %s',(note,factor)=>{const before=plan(),after=modelCameraRework(before,note);expect(after.objects).toEqual(before.objects);expect(after.camera?.target).toEqual(before.camera?.target);expect(after.camera?.fov).toEqual(before.camera?.fov);expect(after.camera?.position).toEqual(before.camera!.position.map((p,a)=>before.camera!.target[a]+(p-before.camera!.target[a])*factor));expect(before).toEqual(plan());});
it.each(['修得更好看','镜头拉近100%','镜头拉近0%','镜头拉近20%，换花瓶','镜头拉近NaN%'])('refuses unsupported or out-of-range instruction %s',note=>expect(()=>modelCameraRework(plan(),note)).toThrow());
it('refuses animated/named cameras rather than dropping tracks',()=>{const p=plan();p.cameras=[{id:'a',name:'moving',position:[3,-5,2],target:[0,0,1]}];expect(()=>modelCameraRework(p,'镜头拉近20%')).toThrow('MODEL_CAMERA_STATIC_REQUIRED');});
