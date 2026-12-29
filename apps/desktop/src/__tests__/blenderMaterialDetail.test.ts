import{expect,it}from'vitest';
import{webModelingPlanSchema}from'@jarvis/runtime/videoStudio/browser';
import{blenderProductionScript}from'../canvas/scene/blenderProductionScript';
it('keeps old surface defaults and accepts bounded procedural detail without paths or scripts',()=>{
 const base={version:1,objects:[{name:'surface',shape:'sphere',surface:{metallic:0,bevel:0,smooth:true}}]};
 expect(webModelingPlanSchema.parse(base).objects[0].surface).toEqual(base.objects[0].surface);
 const surface={...base.objects[0].surface,coatWeight:.45,coatRoughness:.12,anisotropy:.5,subsurface:.15,microstructure:{scale:250,height:.0002,roughnessVariation:.05}};
 const plan=webModelingPlanSchema.parse({...base,objects:[{...base.objects[0],surface}]});
 const script=blenderProductionScript(plan,'build');
 for(const name of ['ShaderNodeTexNoise','ShaderNodeBump','Coat Weight','Subsurface Weight','Anisotropic',"span.operation = 'MULTIPLY_ADD'","coords.outputs['Object']"])expect(script).toContain(name);
 for(const patch of [{coatWeight:1.1},{subsurface:.31},{microstructure:{scale:0,height:.0001,roughnessVariation:0}},{microstructure:{scale:10,height:.02,roughnessVariation:0}},{microstructure:{scale:10,height:.001,roughnessVariation:0,path:'x'}},{script:'python'}])expect(webModelingPlanSchema.safeParse({...base,objects:[{...base.objects[0],surface:{...surface,...patch}}]}).success).toBe(false);
});
