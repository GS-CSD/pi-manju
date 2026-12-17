// @vitest-environment node
import {describe,it,expect,vi} from 'vitest';
import {createImageBlasterProvider} from '../imageBlasterProvider';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createEmptyVideoProject,planImageBlaster} from '@jarvis/runtime/videoStudio/browser';
import {studioSkills} from '../agent/skills/studioSkills';
describe('removed mesh provider fails closed',()=>{
 it('rejects legacy submit/poll/cancel without network or approval',async()=>{
  const fetch=vi.fn(),approve=vi.fn();const provider=createImageBlasterProvider({secrets:createMemorySecretStore(),secretReferences:{fal:'legacy',worldlabs:'world'},approve,fetch});
  await expect(provider.submit({projectId:'p',sourceAssetId:'a',step:{id:'mesh:a',kind:'mesh',provider:'fal',model:'fal-ai/hunyuan3d-v3/image-to-3d',prompt:'Apple',dependsOn:[],params:{}}})).rejects.toThrow(/removed/);
  const task={projectId:'p',stepId:'mesh:a',provider:'fal' as const,requestId:'old',statusUrl:'https://queue.fal.run/old',resultUrl:'https://queue.fal.run/old'};
  await expect(provider.poll(task)).rejects.toThrow(/Removed/);await expect(provider.cancel(task)).rejects.toThrow();expect(fetch).not.toHaveBeenCalled();expect(approve).not.toHaveBeenCalled();
 });
 it('retains scene-world plans but produces no retired-provider steps',()=>{
  const p=createEmptyVideoProject({id:'p',title:'Test',prompt:'Test',createdAt:'2026-10-30T00:00:00Z',initialRevisionId:'r'});p.assetIndex.a={id:'a',name:'Image',kind:'image',uri:'blob:a',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  const config={projectId:'p',sourceAssetId:'a',environmentPrompt:'Room'};const plan=planImageBlaster(p,config);expect(plan.steps).toHaveLength(1);expect(plan.steps[0]).toMatchObject({provider:'worldlabs',dependsOn:[]});expect(()=>planImageBlaster(p,{...config,objects:[{id:'a',prompt:'Apple'}]})).toThrow(/removed/);
  expect(studioSkills.find(s=>s.id==='object-to-3d')?.instructions).toContain('真实网格重建');
 });
});
