import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {threeMotionHtml,threeSceneSize} from './threeProgram';
import type {ThreeScenePlan} from '@jarvis/runtime/videoStudio/browser';

export type ThreeSmokeResult={ok:true}|{ok:false;reason:string;repairable:boolean};
export type ThreeSmoke=(plan:ThreeScenePlan,signal:AbortSignal)=>Promise<ThreeSmokeResult>;
const infrastructure:ThreeSmokeResult={ok:false,repairable:false,reason:'隔离试渲不可用或已超时，请检查 Chrome 和 WebGL。'};
const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; media-src blob:; base-uri 'none'; form-action 'none'";

// Report host-defined diagnostics and source coordinates only. Never forward
// arbitrary exception text or HTML from the untrusted frame into model prompts.
function diagnostic(error:unknown,firstLine:number,index:number):ThreeSmokeResult{
  const message=error instanceof Error?error.message:'';
  const stack=error instanceof Error?error.stack??'':'';
  if(/WebGL context|WebGL 上下文|WebGL2 is not supported|Target page|browser has been closed/i.test(message))return infrastructure;
  const sites=[...stack.matchAll(/about:srcdoc:(\d+):(\d+)/g)].filter(m=>Number(m[1])>=firstLine).slice(0,2);
  const at=sites.map((m,i)=>(i?'，调用处':'，源码')+'第 '+(Number(m[1])-firstLine+1)+' 行第 '+m[2]+' 列').join('');
  const reason=stack.includes('updateMorphTargets')?'Mesh 几何体无效，检查辅助函数是否漏传 geometry，材质应放在 geometry 后面':
    /SyntaxError/.test(stack)?'JavaScript 语法错误':
    /ReferenceError/.test(stack)?'引用了未定义的变量':
    /着色器/.test(message)?'着色器编译或链接失败':
    /Cannot convert undefined or null to object/.test(message)?'传入了空对象，请检查构造参数':
    /not a function|not a constructor/.test(message)?'调用了不存在的函数或构造器':
    /源码须返回/.test(message)?'缺少有效的 scene 或 camera':'场景代码初始化或绘制异常';
  return {ok:false,reason:'第 '+(index+1)+' 帧'+at+'：'+reason,repairable:true};
}

// Reuse the export program and its opaque frame. No Studio page, account,
// workspace files, network or browser profile are shared with the scene.
export function createThreeSmokeTest(root:string):ThreeSmoke{
  return async(plan,signal)=>{
    let server:Awaited<ReturnType<typeof chromium.launchServer>>|undefined;
    let expired=false;
    const kill=()=>{expired=true;void server?.kill().catch(()=>{});};
    const timer=setTimeout(kill,45000);
    signal.addEventListener('abort',kill,{once:true});
    try{
      signal.throwIfAborted();
      const runtime=await readFile(path.join(root,'dist/renderer/runtime/three-sandbox.js'),'utf8');
      if(!runtime.includes('THREE'))return infrastructure;
      const html=threeMotionHtml(plan,runtime);
      const firstLine=html.slice(0,html.lastIndexOf(plan.script)).split('\n').length;
      const executablePath=process.env.JARVIS_MOTION_CHROMIUM_EXECUTABLE ||
        (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
      server=await chromium.launchServer({executablePath,chromiumSandbox:true,headless:true,timeout:15000,
        env:{PATH:process.env.PATH??'',LANG:'en_US.UTF-8'},args:['--js-flags=--max-old-space-size=256']});
      if(expired)return infrastructure;
      const browser=await chromium.connect(server.wsEndpoint());
      const context=await browser.newContext({viewport:threeSceneSize(plan),offline:true,acceptDownloads:false});
      await context.addInitScript(()=>{for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','Worker','SharedWorker'])Object.defineProperty(window,key,{value:undefined,configurable:false,writable:false});});
      await context.route('**/*',r=>r.abort());
      const page=await context.newPage();
      const url='http://studio-three-check.invalid/';
      await page.route(url,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><iframe sandbox="allow-scripts"></iframe>'}),{times:1});
      await page.goto(url);
      let index=0,problem:ThreeSmokeResult|undefined;
      page.on('pageerror',error=>{problem??=diagnostic(error,firstLine,index);});
      await page.locator('iframe').evaluate((frame,doc)=>{(frame as HTMLIFrameElement).srcdoc=doc;},
        '<!doctype html><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+html);
      const frame=page.frameLocator('iframe');
      await frame.locator('canvas').first().waitFor({state:'attached',timeout:10000});
      const last=plan.durationSeconds*plan.fps-1;
      let visible=false;
      for(index of [0,Math.floor(last/2),last]){
        if(problem)return problem;
        if(expired)return infrastructure;
        try{
          const rendered=await frame.locator('canvas').first().evaluate(async(el,time)=>{
            const canvas=el as HTMLCanvasElement;
            await (window as any).renderFrame(time);
            const sample=document.createElement('canvas');sample.width=64;sample.height=36;
            const ctx=sample.getContext('2d')!;
            ctx.drawImage(canvas,0,0,64,36);
            const pixels=ctx.getImageData(0,0,64,36).data;
            return pixels.some((v,i)=>i%4!==3&&Math.abs(v-pixels[i%4])>2);
          },index/plan.fps,{timeout:12000});
          visible ||= rendered;
        }catch(error){return expired?infrastructure:problem??diagnostic(error,firstLine,index);}
      }
      return problem??(visible?{ok:true}:{ok:false,repairable:true,reason:'首、中、末三帧均为纯色，请检查机位、模型可见性和灯光。'});
    }catch{return infrastructure;}
    finally{
      clearTimeout(timer);signal.removeEventListener('abort',kill);
      await server?.kill().catch(()=>{});
    }
  };
}
