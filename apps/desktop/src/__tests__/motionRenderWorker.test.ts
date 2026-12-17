// @vitest-environment node
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect,it} from 'vitest';
import {runMotionWorker} from '../canvas/motion/service';

const chromium=process.env.JARVIS_MOTION_CHROMIUM_EXECUTABLE ??
  (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'/usr/bin/chromium');
const script=fileURLToPath(new URL('../../scripts/motion-render-worker.mjs',import.meta.url));

// Real Chromium is essential: mocks cannot reproduce the browser process crash
// when a sandboxed srcdoc is attached to an uncommitted about:blank parent.
it.skipIf(!existsSync(chromium))('exports isolated srcdoc frames with Chrome and FFmpeg',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'motion-export-'));
  try{
    for(const key of ['home','tmp'])await mkdir(path.join(directory,key));
    const html=`<canvas width="64" height="64"></canvas><script>
      window.renderFrame=async time=>{
        let isolated=false;
        try { void parent.document; } catch { isolated=true; }
        if(!isolated || window.origin!=='null'||navigator.onLine)throw Error('invalid isolation');
        const ctx=document.querySelector('canvas').getContext('2d');
        ctx.fillStyle=time?'red':'blue';ctx.fillRect(0,0,64,64);
      };
    </script>`;
    const shots=[0,1].map(i=>({html,startSeconds:i/12,durationSeconds:1/12}));
    await writeFile(path.join(directory,'input.json'),JSON.stringify({
      output:directory,chromium,width:64,height:64,fps:24,shots
    }));
    await runMotionWorker({directory,script,signal:new AbortController().signal,progress:()=>{}});
    const result=JSON.parse(await readFile(path.join(directory,'result.json'),'utf8'));
    expect(result.shots.map((s:{frames:number})=>s.frames)).toEqual([2,2]);
    expect(result.final.frames).toBe(4);
  }finally{await rm(directory,{recursive:true,force:true});}
},45000);
