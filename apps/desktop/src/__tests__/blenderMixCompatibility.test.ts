// @vitest-environment node
import {expect,it} from 'vitest';
import {existsSync} from 'node:fs';
import {mkdir,mkdtemp,readFile,realpath,rm,stat,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fullSceneBuildScript} from '../canvas/scene/fullSceneTemplates';
import {runFullSceneSandbox} from '../canvas/scene/fullSceneSandbox';

const executable='/Applications/Blender.app/Contents/MacOS/Blender';
async function build(source:string){
  const root=await realpath(await mkdtemp(join(tmpdir(),'studio-mix-')));
  try{
    const [src,output,home,tmp]=['source','output','home','tmp'].map(d=>join(root,d));
    for(const dir of [src,output,home,tmp])await mkdir(dir);
    const program=join(src,'approved.py'),script=join(src,'build.py'),blend=join(output,'scene.blend');
    await writeFile(program,source);
    await writeFile(script,fullSceneBuildScript(program,blend));
    try {
      await runFullSceneSandbox({executable,script,readDirectories:[src],writeDirectory:output,home,tmp,signal:new AbortController().signal,timeoutMs:30000,maxBytes:384*1024*1024});
    } catch (e) {
      const diag=await readFile(join(output,'diagnostic.json'),'utf8').catch(()=>undefined);
      if(diag)return JSON.parse(diag);
      throw e;
    }
    expect(await readFile(program,'utf8')).toBe(source);
    return {built:(await stat(blend)).size>0};
  }finally{await rm(root,{recursive:true,force:true});}
}
const testBlender=it.skipIf(process.platform!=='darwin'||!existsSync(executable));
testBlender('builds legacy compositor color mixes and animation on the installed Blender without rendering',async()=>{
  const source=`import bpy
t=bpy.data.node_groups.new('test','CompositorNodeTree')
N=t.nodes.new
a=N('CompositorNodeMixRGB');a.blend_type='MULTIPLY';a.inputs[0].default_value=.24
b=t.nodes.new(type='CompositorNodeMixRGB')
t.links.new(a.outputs[0],b.inputs[1])
b.inputs[2].default_value=(0,0,0,1)
b.inputs[0].keyframe_insert('default_value',frame=347)
assert a.outputs[0].type=='RGBA' and b.inputs[1].is_linked
assert b.inputs[2].type=='RGBA' and a.inputs[0].type=='VALUE'
assert a.blend_type=='MULTIPLY' and abs(a.inputs[0].default_value-.24)<.001
assert len(t.nodes)==2
assert str('CompositorNodeMixRGB')=='CompositorNodeMixRGB'
assert 'CompositorNodeMixRGB' in 'CompositorNodeMixRGB'
`;
  expect(await build(source)).toEqual({built:true});
},40000);

testBlender('keeps the approved source line on unrelated failures',async()=>{
  expect(await build("import bpy\nt=bpy.data.node_groups.new('test','CompositorNodeTree')\nt.nodes.new('CompositorNodeMixRGB')\nraise RuntimeError('private')")).toEqual({exception:'RuntimeError',line:4});
},40000);
