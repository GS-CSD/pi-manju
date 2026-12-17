import type { ThreeScenePlan } from '@jarvis/runtime/videoStudio/browser';

export function threeSceneSize(plan:ThreeScenePlan) {
  const long=plan.output.resolution==='1080p'?1920:1280;
  const short=plan.output.resolution==='1080p'?1080:720;
  return plan.output.aspectRatio==='9:16'?{width:short,height:long}:plan.output.aspectRatio==='1:1'?{width:short,height:short}:{width:long,height:short};
}
// Both execution environments use an opaque, network-disabled script sandbox.
// This is source generation only. Never evaluate user code in the host process.
export function threeProgramSetup(plan: ThreeScenePlan) {
  return `  renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
  // WebGL normally just logs shader errors, allowing incomplete frames to be encoded.
  renderer.debug.onShaderError=(gl,linked,vertex,fragment)=>{
    const diagnostic=gl.getProgramInfoLog(linked)||gl.getShaderInfoLog(vertex)||gl.getShaderInfoLog(fragment)||"";
    throw Error("Three.js 着色器编译或链接失败 "+diagnostic.slice(0,600));
  };
  renderer.setPixelRatio(1);renderer.setSize(config.width,config.height,false);
  program=(function(THREE,renderer,width,height){
${plan.script}
  })(THREE,renderer,config.width,config.height);
  if(!program?.scene?.isScene||!program?.camera?.isCamera)throw Error("源码须返回 {scene,camera,update(time)}");
  const draw=time=>{
    program.update?.(time);
    if(renderer.getContext().isContextLost())throw Error("WebGL 上下文已丢失");
    renderer.render(program.scene,program.camera);
  };
`;
}
export function threeMotionHtml(plan: ThreeScenePlan, runtime: string) {
  const config = JSON.stringify(threeSceneSize(plan));
  return `<canvas></canvas><script>${runtime.replace(/<\/script/gi,'<\\/script')}</script><script>
(()=>{
  const canvas=document.querySelector("canvas"), config=${config};
  let renderer,program;
  ${threeProgramSetup(plan)}
  window.renderFrame=draw;
})();</script>`;
}
