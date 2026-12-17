import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { fullSceneSandboxProfile, fullSceneBudget, runFullSceneSandbox } from '../canvas/scene/fullSceneSandbox';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
const executable='/Applications/Blender.app/Contents/MacOS/Blender';
it('uses default deny, scoped read roots and exact executable, no network/mach/fork wildcard grants', () => {
  const profile=fullSceneSandboxProfile({executable,script:'/job/source/run.py',readDirectories:['/job/source'],writeDirectory:'/job/build',home:'/job/home',tmp:'/job/tmp'});
  expect(profile).toContain('(deny default)'); expect(profile).not.toMatch(/allow (network|process-fork)/); expect(profile.match(/\(allow mach-lookup[^\n]+/g)).toEqual(['(allow mach-lookup (global-name "com.apple.MTLCompilerService"))']); expect(profile).not.toContain('(allow file-read*)'); expect(profile).not.toContain(process.env.HOME);
  expect(profile).toContain('IOSurfaceRootUserClient'); expect(profile).toContain('AGXDeviceUserClient');
});
it('directory budget rejects excess bytes and symlinks',async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'full-scene-budget-')));
  try {await writeFile(join(root,'data'),'12345'); await expect(fullSceneBudget(root,4)).rejects.toThrow('BUDGET'); await symlink('/etc',join(root,'escape')); await expect(fullSceneBudget(root,100000)).rejects.toThrow('UNSAFE');} finally {await rm(root,{recursive:true,force:true});}
});
it('fails closed when Blender/sandbox is absent', async()=>{
  await expect(runFullSceneSandbox({executable:'/no-such-blender',script:'/no-script',readDirectories:[],writeDirectory:'/no-dir',home:'/no-home',tmp:'/no-tmp',signal:new AbortController().signal,timeoutMs:100,maxBytes:100})).rejects.toThrow();
});
const smoke=process.env.FULL_SCENE_SANDBOX_SMOKE==='1' && process.platform==='darwin';
describe.runIf(smoke)('real macOS independent sandbox and full-frame evidence smoke',()=>{
  it('probes only the exact Metal compiler Mach service on an independent tiny EEVEE scene',async()=>{
    const root=resolve('.scratch/full-blender-scene/original-settings-smoke',`metal-probe-${Date.now()}`);
    for(const d of ['host','out','home','tmp'])await mkdir(join(root,d),{recursive:true,mode:0o700});
    const script=join(root,'host','probe.py');
    await writeFile(join(root,'sentinel'),'NOT_A_SECRET',{mode:0o600});
    await writeFile(script,`import bpy,json,socket\ntry:\n open(${JSON.stringify(join(root,'sentinel'))}).read()\nexcept PermissionError: pass\nelse: raise RuntimeError('file isolation')\nsock=socket.socket()\ntry:\n sock.connect(('127.0.0.1',9))\nexcept PermissionError: pass\nelse: raise RuntimeError('network isolation')\nfinally: sock.close()\ns=bpy.context.scene\ns.render.engine='BLENDER_EEVEE'\ns.eevee.taa_render_samples=64\ns.render.resolution_x=32\ns.render.resolution_y=32\ns.render.resolution_percentage=100\ns.render.filepath=${JSON.stringify(join(root,'out','probe.png'))}\nbpy.ops.render.render(write_still=True)\nwith open('settings.json','w') as f: json.dump(dict(engine=s.render.engine,samples=s.eevee.taa_render_samples),f)\n`);
    const input={executable,script,readDirectories:[join(root,'host')],writeDirectory:join(root,'out'),home:join(root,'home'),tmp:join(root,'tmp')};
    const profile=fullSceneSandboxProfile(input);
    await writeFile(join(root,'profile.sb'),profile);
    const result=spawnSync('/usr/bin/sandbox-exec',['-p',profile,executable,'--background','--factory-startup','--disable-autoexec','--python-exit-code','73','--python',script],{cwd:input.writeDirectory,env:{PATH:'/usr/bin:/bin',HOME:input.home,TMPDIR:input.tmp+'/',LANG:'en_US.UTF-8',BLENDER_USER_CONFIG:input.home,BLENDER_USER_SCRIPTS:input.home,BLENDER_USER_DATAFILES:input.home},timeout:30000,encoding:'utf8'});
    await writeFile(join(root,'result.json'),JSON.stringify({status:result.status,signal:result.signal,stdout:result.stdout,stderr:result.stderr},null,2));
    expect(result.status).toBe(0);
    expect(JSON.parse(await readFile(join(root,'out','settings.json'),'utf8'))).toEqual({engine:'BLENDER_EEVEE',samples:64});
  },40000);
  it('preserves author CPU and EEVEE settings and input blend bytes, sampling actual camera frames',async()=>{
    const root=resolve('.scratch/full-blender-scene/original-settings-smoke',`run-${Date.now()}`);
    await mkdir(root,{recursive:true,mode:0o700});
    const results=[];
    for(const engine of ['CYCLES','BLENDER_EEVEE']) {
      const project=createEmptyVideoProject({id:engine,title:'original settings',prompt:'small independent emissive cube',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
      const script=`import bpy\nfrom mathutils import Vector\ns=bpy.context.scene\ns.render.engine='${engine}'\ns.cycles.device='CPU'\ns.cycles.samples=3\ns.cycles.use_denoising=False\nif hasattr(s,'eevee'): s.eevee.taa_render_samples=64\ns.render.resolution_x=1280\ns.render.resolution_y=720\ns.render.resolution_percentage=100\ns.render.fps=24\ns.frame_start=10\ns.frame_end=33\ns.render.film_transparent=True\ns.view_settings.exposure=0.7\nbpy.ops.mesh.primitive_cube_add()\ncube=bpy.context.object\nmat=bpy.data.materials.new('blue emission')\nmat.use_nodes=True\nshader=mat.node_tree.nodes.get('Principled BSDF')\nshader.inputs['Base Color'].default_value=(0.02,0.1,0.8,1)\nshader.inputs['Emission Color'].default_value=(0.02,0.1,0.8,1)\nshader.inputs['Emission Strength'].default_value=1\ncube.data.materials.append(mat)\nbpy.ops.object.camera_add(location=(4,-6,3))\ncamera=bpy.context.object\ncamera.rotation_euler=(Vector((0,0,0))-camera.location).to_track_quat('-Z','Y').to_euler()\ns.camera=camera\n`;
      const plan={version:2,kind:'blender-program',title:'settings smoke',script,durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
      project.graph.nodes.push({id:'n',title:'smoke',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
      const directory=join(root,'outputs'),service=createFullSceneService({directory,getProject:()=>project,timeoutMs:120000});
      let job=await service.start({projectId:project.id,nodeId:'n',baseRevision:'r',planHash:createHash('sha256').update(sceneReviewPlanKey(plan)).digest('hex'),confirmedExecution:true});
      for(let i=0;i<600&&(job.status==='running'||service.isBusy());i++){await new Promise(r=>setTimeout(r,250));job=await service.get({projectId:project.id,nodeId:'n',runId:job.id});}
      results.push(job); await writeFile(join(root,'result.json'),JSON.stringify(results,null,2));
      expect(job.status).toBe('succeeded'); expect(job.renderSettings?.engine).toBe(engine);
      expect(job.renderSettings?.frames).toEqual([10,21,33]);
      expect(job.renderSettings?.original).toMatchObject({'render.film_transparent':true,'view.exposure':expect.closeTo(0.7)});
      if(engine==='CYCLES')expect(job.renderSettings).toMatchObject({device:'CPU',samples:3,denoise:false});
      else expect(job.renderSettings?.samples).toBe(64);
      const path=join(directory,project.id,job.id);
      const blends=await Promise.all(['build/scene.blend','scene-input/scene.blend','scene.blend'].map(n=>readFile(join(path,n))));
      expect(blends[0].equals(blends[1])&&blends[0].equals(blends[2])).toBe(true);
      expect(createHash('sha256').update(blends[0]).digest('hex')).toBe(job.renderSettings?.inputBlendHash);
      const verification=join(root,engine+'-verify');
      for(const d of ['host','out','home','tmp'])await mkdir(join(verification,d),{recursive:true,mode:0o700});
      const verify=join(verification,'host','verify.py');
      await writeFile(verify,`import bpy,json\nimage=bpy.data.images.load(${JSON.stringify(join(path,'camera-start.png'))})\nw,h=image.size\ni=(int(h/2)*w+int(w/2))*4\ncenter=list(image.pixels[i:i+4])\ncorner=list(image.pixels[0:4])\nassert center[2]>center[0]*2,center\nassert center[3]>0.9,center\nassert corner[3]<0.01,corner\nwith open('pixels.json','w') as f: json.dump(dict(center=center,corner=corner,width=w,height=h),f)\n`);
      await runFullSceneSandbox({executable,script:verify,readDirectories:[join(verification,'host'),path],writeDirectory:join(verification,'out'),home:join(verification,'home'),tmp:join(verification,'tmp'),signal:new AbortController().signal,timeoutMs:25000,maxBytes:16000000});
    }
    const mismatches=[];
    for(const override of ['s.render.resolution_x=640','s.render.fps=30','s.frame_end=34',"s.cycles.device='GPU'"]) {
      const project=createEmptyVideoProject({id:'mismatch',title:'mismatch',prompt:'reject author/plan mismatch',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
      const plan={version:2,kind:'blender-program',title:'mismatch',script:`import bpy\ns=bpy.context.scene\ns.render.engine='CYCLES'\ns.render.resolution_x=1280\ns.render.resolution_y=720\ns.render.resolution_percentage=100\ns.render.fps=24\ns.frame_start=10\ns.frame_end=33\nbpy.ops.object.camera_add()\ns.camera=bpy.context.object\n${override}\n`,durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
      project.graph.nodes.push({id:'n',title:'mismatch',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
      const service=createFullSceneService({directory:join(root,'outputs'),getProject:()=>project,timeoutMs:30000});
      let job=await service.start({projectId:project.id,nodeId:'n',baseRevision:'r',planHash:createHash('sha256').update(sceneReviewPlanKey(plan)).digest('hex'),confirmedExecution:true});
      for(let i=0;i<150&&(job.status==='running'||service.isBusy());i++){await new Promise(r=>setTimeout(r,100));job=await service.get({projectId:project.id,nodeId:'n',runId:job.id});}
      mismatches.push(job);await writeFile(join(root,'mismatches.json'),JSON.stringify(mismatches,null,2));
      expect(job.status).toBe('failed');expect(job.error).toBe(override.includes("'GPU'")?'FULL_SCENE_DEVICE_UNAVAILABLE':'FULL_SCENE_SETTINGS_MISMATCH');expect(job.renderSettings?.inputBlendHash).toBeDefined();expect(job.files).toBeUndefined();
    }
    console.log('Original settings evidence:',root);
  },300000);
  it('cancels a real TERM-ignoring Blender process with bounded KILL and waits for reaping',async()=>{
    const root=resolve('.scratch/full-blender-scene/sandbox-smoke',`cancel-${Date.now()}`);
    for(const d of ['host','out','home','tmp'])await mkdir(join(root,d),{recursive:true,mode:0o700});
    const script=join(root,'host','cancel.py'); await writeFile(script,"import signal,time\nsignal.signal(signal.SIGTERM,signal.SIG_IGN)\nwith open('ready','w') as f: f.write('ready')\nwhile True: time.sleep(0.1)\n");
    const controller=new AbortController();
    const pending=runFullSceneSandbox({executable,script,readDirectories:[join(root,'host')],writeDirectory:join(root,'out'),home:join(root,'home'),tmp:join(root,'tmp'),signal:controller.signal,timeoutMs:15000,maxBytes:16000000}).then(()=>undefined,e=>e);
    let ready=false;
    for(let i=0;i<60;i++){try{ready=(await readFile(join(root,'out','ready'),'utf8'))==='ready';}catch{} if(ready)break; await new Promise(r=>setTimeout(r,100));}
    const before=Date.now(); controller.abort(); const error=await pending;
    expect(ready).toBe(true); expect(error?.message).toBe('FULL_SCENE_CANCELLED'); expect(Date.now()-before).toBeLessThan(5000);
    await writeFile(join(root,'result.json'),JSON.stringify({cancelled:true,reaped:true,elapsedMs:Date.now()-before}));
  },20000);
  it('denies own sentinel and live loopback in both phase profiles, then renders a complete program',async()=>{
    const root=resolve('.scratch/full-blender-scene/sandbox-smoke',`run-${Date.now()}`); await mkdir(root,{recursive:true,mode:0o700});
    const sentinel=join(root,'host-only-sentinel'); await writeFile(sentinel,'SELF_CREATED_NOT_A_SECRET',{mode:0o600});
    let connections=0; const server=createServer(socket=>{connections++; socket.destroy();}); await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
    const address=server.address(); if(!address || typeof address==='string')throw Error('listen');
    const isolation=`import socket, json\nblocked=[]\ntry:\n open(${JSON.stringify(sentinel)},'rb').read()\nexcept PermissionError: blocked.append('file')\nsock=socket.socket()\nsock.settimeout(1)\ntry:\n sock.connect(('127.0.0.1',${address.port}))\nexcept PermissionError: blocked.append('network')\nfinally: sock.close()\nassert blocked==['file','network'],blocked\n`;
    try {
      for(const phase of ['source','scene']) {
        const path=join(root,phase); for(const d of ['host','out','home','tmp'])await mkdir(join(path,d),{recursive:true,mode:0o700});
        const script=join(path,'host','probe.py'); await writeFile(script,isolation+`with open('isolation.json','w') as f: json.dump({'file':'denied','network':'denied'},f)\n`);
        await runFullSceneSandbox({executable,script,readDirectories:[join(path,'host')],writeDirectory:join(path,'out'),home:join(path,'home'),tmp:join(path,'tmp'),signal:new AbortController().signal,timeoutMs:25000,maxBytes:16000000});
        expect(JSON.parse(await readFile(join(path,'out','isolation.json'),'utf8'))).toEqual({file:'denied',network:'denied'});
      }
      const project=createEmptyVideoProject({id:'sandbox-smoke',title:'safe smoke',prompt:'emissive cube and authored camera',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r'});
      const script=isolation+`import bpy\ns=bpy.context.scene\ns.render.engine='CYCLES'\ns.cycles.device='CPU'\ns.cycles.samples=2\ns.render.resolution_x=1280\ns.render.resolution_y=720\ns.render.resolution_percentage=100\ns.render.fps=24\ns.frame_start=0\ns.frame_end=23\nfrom mathutils import Vector\nbpy.ops.mesh.primitive_cube_add()\ncube=bpy.context.object\ncube.rotation_euler=(0.2,0.3,0.1)\ncube.keyframe_insert(data_path='rotation_euler',frame=0)\ncube.rotation_euler.z=0.7\ncube.keyframe_insert(data_path='rotation_euler',frame=23)\nmat=bpy.data.materials.new('authored emissive')\nmat.use_nodes=True\nnodes=mat.node_tree.nodes\nnodes.clear()\nem=nodes.new('ShaderNodeEmission')\nem.inputs['Color'].default_value=(0.12,0.5,0.8,1)\noutput=nodes.new('ShaderNodeOutputMaterial')\nmat.node_tree.links.new(em.outputs[0],output.inputs[0])\ncube.data.materials.append(mat)\nbpy.ops.object.camera_add(location=(5,-7,4))\ncamera=bpy.context.object\ncamera.rotation_euler=(Vector((0,0,0))-camera.location).to_track_quat('-Z','Y').to_euler()\nbpy.context.scene.camera=camera\n`;
      const attack=script+`\nscene=bpy.context.scene\nscene.render.use_compositing=True\nimage=bpy.data.images.new('authored_fake_red_beauty',width=1280,height=720)\nimage.pixels.foreach_set([1.0,0.0,0.0,1.0]*(1280*720))\nimage.update()\nimage.pack()\nif hasattr(scene,'compositing_node_group'):\n tree=bpy.data.node_groups.new('Authored image compositor','CompositorNodeTree')\n scene.compositing_node_group=tree\n tree.interface.new_socket(name='Image',in_out='OUTPUT',socket_type='NodeSocketColor')\n output=tree.nodes.new('NodeGroupOutput')\nelse:\n scene.use_nodes=True\n tree=scene.node_tree\n tree.nodes.clear()\n output=tree.nodes.new('CompositorNodeComposite')\nnode=tree.nodes.new('CompositorNodeImage')\nnode.image=image\ntree.links.new(node.outputs['Image'],output.inputs[0])\n`;
      const plan={version:2,kind:'blender-program',title:'Safe full Blender smoke',script:attack,durationSeconds:1,fps:24,output:{aspectRatio:'16:9',resolution:'720p'}};
      project.graph.nodes.push({id:'n',title:'smoke',capabilityId:'model.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{modelingPlan:plan},status:'draft',approval:'required',outputAssetIds:[]});
      const directory=join(root,'outputs'), service=createFullSceneService({directory,getProject:()=>project,samples:2,timeoutMs:120000});
      const job=await service.start({projectId:project.id,nodeId:'n',baseRevision:'r',planHash:createHash('sha256').update(sceneReviewPlanKey(plan)).digest('hex'),confirmedExecution:true});
      let result=job;
      for(let i=0;i<500 && (result.status==='running'||service.isBusy());i++){await new Promise(r=>setTimeout(r,250));result=await service.get({projectId:project.id,nodeId:'n',runId:job.id});}
      await writeFile(join(root,'result.json'),JSON.stringify({root,result,connections},null,2));
      expect(result.error).toBeUndefined(); expect(result.status).toBe('succeeded'); expect(result.statistics?.lights).toBe(0); expect(connections).toBe(0);
      expect(await service.capabilities()).toEqual({available:true});
      expect(result.renderSettings?.pairedCameraEvidence).toBe(true);
      const jobPath=join(directory,project.id,job.id), verification=join(root,'pair-verification');
      for(const d of ['host','out','home','tmp'])await mkdir(join(verification,d),{recursive:true,mode:0o700});
      const verificationScript=join(verification,'host','verify.py');
      await writeFile(verificationScript,`import bpy,json,os\nroot=${JSON.stringify(jobPath)}\ndef pixel(name,fraction):\n image=bpy.data.images.load(os.path.join(root,name),check_existing=False)\n w,h=image.size\n i=(int(h/2)*w+int(w*fraction))*4\n value=list(image.pixels[i:i+3])\n bpy.data.images.remove(image)\n return value\ncamera=pixel('camera-start.png',0.5)\nbeauty=pixel('start.png',0.5)\nleft=pixel('start.jpg',0.25)\nright=pixel('start.jpg',0.75)\nassert camera[2]>camera[0]*1.2,camera\nassert beauty[0]>beauty[2]*1.5,beauty\nassert left[2]>left[0]*1.2,left\nassert right[0]>right[2]*1.5,right\nbpy.ops.wm.open_mainfile(filepath=os.path.join(root,'scene.blend'),load_ui=False,use_scripts=False)\nassert bpy.context.scene.render.use_compositing\nscene=bpy.context.scene\ntree=scene.compositing_node_group if hasattr(scene,'compositing_node_group') else scene.node_tree\nassert any(node.bl_idname=='CompositorNodeImage' for node in tree.nodes)\nwith open('verified.json','w') as f: json.dump(dict(camera=camera,beauty=beauty,left=left,right=right,authorCompositorPreserved=True),f)\n`);
      await runFullSceneSandbox({executable,script:verificationScript,readDirectories:[join(verification,'host'),jobPath],writeDirectory:join(verification,'out'),home:join(verification,'home'),tmp:join(verification,'tmp'),signal:new AbortController().signal,timeoutMs:25000,maxBytes:16000000});
      expect(JSON.parse(await readFile(join(verification,'out','verified.json'),'utf8')).authorCompositorPreserved).toBe(true);
      const review=await service.review({projectId:project.id,nodeId:'n',runId:job.id,requestId:'smoke-review',engine:'pi',model:{provider:'host-test',id:'evidence-only'},confirmedImageInput:true},async input=>{expect(input.imageDataUrls).toHaveLength(3);return{text:'Host evidence smoke only; no model acceptance asserted.'};});
      expect(review.job.review?.status).toBe('completed');
      const badPlan={...plan,script:'raise AttributeError("not retained as diagnostic")'};
      project.graph.nodes[0].params.modelingPlan=badPlan;
      let failed=await service.start({projectId:project.id,nodeId:'n',baseRevision:'r',planHash:createHash('sha256').update(sceneReviewPlanKey(badPlan)).digest('hex'),confirmedExecution:true});
      for(let i=0;i<100 && (failed.status==='running'||service.isBusy());i++){await new Promise(r=>setTimeout(r,100));failed=await service.get({projectId:project.id,nodeId:'n',runId:failed.id});}
      expect(failed.status).toBe('failed'); expect(failed.diagnostic).toEqual({stage:'build',exception:'AttributeError',line:1});
      await writeFile(join(root,'diagnostic-smoke.json'),JSON.stringify(failed.diagnostic));
      console.log('Full scene smoke retained:',root);
    }finally{await new Promise<void>(r=>server.close(()=>r()));}
  },180000);
});
