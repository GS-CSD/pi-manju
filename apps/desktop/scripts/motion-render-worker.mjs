// Private per-job worker. No Studio credentials, existing browser sessions or shell commands.
import {chromium} from 'playwright-core';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';
import {readFile,writeFile,stat,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {once} from 'node:events';
const job=JSON.parse(await readFile(process.argv[2],'utf8'));
const abort=new AbortController();let browser,server,encoder;
let stage='settings';
const progress=(value,message)=>process.send?.({type:'progress',progress:value,message});
const stop=()=>{abort.abort();encoder?.kill('SIGKILL');void server?.kill().finally(()=>process.exit(1));setTimeout(()=>process.exit(1),2000).unref();};
process.on('SIGTERM',stop);process.on('disconnect',stop);
const ffmpeg=job.ffmpeg || ffmpegInstaller.path;
function startEncoder(args){
  abort.signal.throwIfAborted();
  const child=spawn(ffmpeg,['-hide_banner','-loglevel','error','-nostdin',...args],{stdio:['pipe','pipe','pipe']});encoder=child;
  let output='',errors='';child.stdout.on('data',b=>{output=(output+b).slice(-16000);});child.stderr.on('data',b=>{errors=(errors+b).slice(-2000);});
  const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>code===0?resolve(output):reject(Error('MOTION_ENCODING_FAILED')));});
  // A failed encoder must not become an unhandled rejection while the frame is rendering.
  void done.catch(()=>{});child.stdin.on('error',()=>{});
  return {child,done};
}
async function validate(file,frames){
  if((await stat(file)).size>128*1024*1024)throw Error('MOTION_SIZE_LIMIT');
  const {child,done}=startEncoder(['-i',file,'-map','0:v:0','-progress','pipe:1','-f','null','-']);child.stdin.end();
  const log=await done;const counts=[...log.matchAll(/^frame=(\d+)$/gm)];
  if(Number(counts.at(-1)?.[1])!==frames)throw Error('MOTION_FRAME_COUNT_MISMATCH');
}
async function info(file,frames){const bytes=await readFile(file);return {file:path.basename(file),frames,durationSeconds:frames/job.fps,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};}
try{
  if(![24,30,60].includes(job.fps)||!Number.isInteger(job.width)||!Number.isInteger(job.height)||job.width<2||job.height<2||job.width*job.height>1920*1080||job.width%2||job.height%2)throw Error('MOTION_INVALID_SETTINGS');
  await mkdir(job.output,{recursive:true});
  stage='browser';
  server=await chromium.launchServer({headless:true,executablePath:job.chromium,chromiumSandbox:true,args:['--js-flags=--max-old-space-size=256'],timeout:30000});
  browser=await chromium.connect(server.wsEndpoint());
  const context=await browser.newContext({viewport:{width:job.width,height:job.height},serviceWorkers:'block',acceptDownloads:false});
  await context.setOffline(true);
  await context.addInitScript(()=>{for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','Worker','SharedWorker'])Object.defineProperty(window,key,{value:undefined,configurable:false,writable:false});});
  await context.route('**/*',route=>route.abort());
  const total=Math.round(job.shots.reduce((sum,s)=>sum+s.durationSeconds,0)*job.fps);let rendered=0;
  const results=[];
  for(let index=0;index<job.shots.length;index++){
    const shot=job.shots[index];abort.signal.throwIfAborted();
    const count=Math.round((shot.startSeconds+shot.durationSeconds)*job.fps)-Math.round(shot.startSeconds*job.fps);
    stage='sandbox';
    const page=await context.newPage();
    // Commit the parent document before navigating the sandbox to srcdoc.
    // On a fresh about:blank Chromium can crash with SiteInstance::has_site_.
    // Only this one synthetic navigation is fulfilled. All network stays offline.
    const parentUrl='http://studio-motion.invalid/';
    await page.route(parentUrl,route=>route.fulfill({
      contentType:'text/html',
      body:'<!doctype html><iframe sandbox="allow-scripts" style="border:0;width:100%;height:100%"></iframe>'
    }),{times:1});
    await page.goto(parentUrl);
    const policy='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; connect-src \'none\';">';
    // Wait for the srcdoc navigation to commit before accessing the child
    // context. Frame readiness must not depend on headless animation frames.
    const iframe=page.locator('iframe');
    await iframe.evaluate((element,html)=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('MOTION_SANDBOX_TIMEOUT')),10000);
      element.addEventListener('load',()=>{clearTimeout(timer);resolve();},{once:true});
      element.srcdoc='<!doctype html><html><head>'+html.policy+'</head><body>'+html.code+'</body></html>';
    }),{policy,code:shot.html});
    const frame=await iframe.elementHandle().then(element=>element.contentFrame());
    stage='renderFrame';
    await frame.waitForFunction(()=>typeof window.renderFrame==='function',undefined,{timeout:10000,polling:50});
    stage='encoding';
    const file=path.join(job.output,`shot-${index+1}.mp4`);
    const {child,done}=startEncoder(['-y','-f','image2pipe','-vcodec','png','-framerate',String(job.fps),'-i','pipe:0','-an','-vf',`scale=${job.width}:${job.height}:force_original_aspect_ratio=decrease,pad=${job.width}:${job.height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`,'-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-frames:v',String(count),'-fs','134217728','-movflags','+faststart',file]);
    try{
      for(let i=0;i<count;i++){
        abort.signal.throwIfAborted();
        const png=await frame.evaluate(async time=>{await window.renderFrame(time);const c=document.querySelector('canvas');if(!c||!c.width||!c.height||c.width*c.height>1920*1080)throw Error('invalid canvas');return c.toDataURL('image/png').split(',')[1];},i/job.fps);
        if(png.length>12*1024*1024)throw Error('MOTION_FRAME_TOO_LARGE');
        if(!child.stdin.write(Buffer.from(png,'base64')))await Promise.race([once(child.stdin,'drain'),done.then(()=>{throw Error('MOTION_ENCODER_STOPPED');})]);
        rendered++;if(i%12===0)progress(rendered/total*.9,`后台渲染镜头 ${index+1}/${job.shots.length} · ${i+1}/${count} 帧`);
      }
      child.stdin.end();await done;await validate(file,count);results.push(await info(file,count));if(results.reduce((sum,r)=>sum+r.bytes,0)>128*1024*1024)throw Error('MOTION_SIZE_LIMIT');
    }catch(error){child.kill('SIGKILL');throw error;}finally{await page.close();}
  }
  progress(.92,'后台拼接并核对成片帧数');
  await writeFile(path.join(job.output,'concat.txt'),results.map(r=>`file '${r.file}'`).join('\n'));
  const final=path.join(job.output,'final.mp4');const {child,done}=startEncoder(['-y','-f','concat','-safe','1','-i',path.join(job.output,'concat.txt'),'-c','copy','-movflags','+faststart',final]);child.stdin.end();await done;
  await validate(final,total);
  await writeFile(path.join(job.output,'result.json'),JSON.stringify({shots:results,final:await info(final,total)}));
  await browser.close();await server.close();process.removeListener('disconnect',stop);process.send?.({type:'complete'});process.disconnect?.();
}catch{await server?.kill().catch(()=>{});process.send?.({type:'failed',stage});process.exit(1);}
