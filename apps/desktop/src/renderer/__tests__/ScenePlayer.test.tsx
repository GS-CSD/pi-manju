import React from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {createEmptyVideoProject,sceneReviewPlanKey,shotBasis,type StudioNode,type StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {sceneMovie} from '../videoStudio/modeling/sceneMovie';
import {ModelingDialog} from '../videoStudio/modeling/ModelingDialog';
import {FullScenePanel} from '../videoStudio/modeling/FullScenePanel';
import {ThreeScenePanel} from '../videoStudio/modeling/ThreeScenePanel';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function fixture(engine:'Blender'|'Three.js'){
  const project=createEmptyVideoProject({id:'p',title:'Preview',createdAt:'2026-01-01T00:00:00Z',initialRevisionId:'r',prompt:'test'});
  const three=engine==='Three.js';
  const plan={version:three?3:2,kind:three?'three-program':'blender-program',title:'test',script:three?'return {scene,camera};':'import bpy',durationSeconds:12,fps:30,output:{aspectRatio:'16:9',resolution:'1080p'}};
  const node:StudioNode={id:'n',title:'Scene',capabilityId:'model.generate',capabilityVersion:'1',params:{modelingPlan:plan},inputs:{},position:{x:0,y:0},status:'draft',approval:'required',outputAssetIds:[]};
  project.graph.nodes.push(node);
  const asset:StudioAsset={id:'a',name:'Export',kind:'video',createdAt:project.createdAt,uri:'/api/jarvis/studio-media/p/task/scene.mp4',
    provenance:{source:'generated',nodeId:'export',parentAssetIds:[],params:{sourceNodeId:node.id,...(three?{renderEngine:'headless-threejs-ffmpeg',modelingPlan:structuredClone(plan)}:{renderEngine:'blender',planHash:shotBasis(sceneReviewPlanKey(plan))})}}};
  project.assetIndex.a=asset;
  return {project,node,asset,plan};
}
it.each(['Blender','Three.js'] as const)('selects only the current %s video and rejects stale, unrelated and foreign media',engine=>{
  const {project,node,asset,plan}=fixture(engine);
  expect(sceneMovie(project,node)).toBe(asset.uri);
  expect(sceneMovie(project,{...node,id:'other'})).toBeUndefined();
  expect(sceneMovie(project,{...node,params:{modelingPlan:{...plan,script:'changed'}}})).toBeUndefined();
  asset.uri='/api/jarvis/studio-media/other/task/scene.mp4';
  expect(sceneMovie(project,node)).toBeUndefined();
});
it.each(['Blender','Three.js'] as const)('plays the %s export immediately without loading source UI or running a model',engine=>{
  const {project,node,asset,plan}=fixture(engine);
  const fetch=vi.fn(),generate=vi.fn(),close=vi.fn();
  vi.stubGlobal('fetch',fetch);
  render(<ModelingDialog title={node.title} preview={{engine,movie:sceneMovie(project,node)}} onClose={close}>
    {engine==='Blender'?<FullScenePanel project={project} node={node}/>:<ThreeScenePanel value={plan} onSave={vi.fn()} onGenerate={generate} onVideo={vi.fn()}/>}
  </ModelingDialog>);
  const movie=screen.getByLabelText('成片预览') as HTMLVideoElement;
  expect(movie.autoplay&&movie.muted&&movie.loop).toBe(true);
  expect(movie.getAttribute('src')).toBe(asset.uri);
  expect(screen.getByRole('link',{name:'下载 MP4'}).getAttribute('href')).toBe(asset.uri);
  expect(document.querySelector('iframe,textarea,code')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'更多操作'}));
  expect(document.querySelector('textarea,code')).toBeNull();
  fireEvent.keyDown(document,{key:'Escape'});
  expect(screen.queryByLabelText('预览操作')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});
it('auto-starts one opaque Three.js preview without an export or a paid repair',async()=>{
  const {plan}=fixture('Three.js');
  const fetch=vi.fn(async()=>({ok:true,text:async()=>'var THREE={};'})),repair=vi.fn();
  vi.stubGlobal('fetch',fetch);
  render(<ModelingDialog preview={{engine:'Three.js'}} onClose={()=>{}}>
    <ThreeScenePanel value={plan} repair={{label:'test',key:'k',run:repair}} onSave={vi.fn()} onGenerate={vi.fn()} onVideo={vi.fn()}/>
  </ModelingDialog>);
  const frame=await screen.findByTitle('Three.js 场景沙箱');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(fetch).toHaveBeenCalledOnce();
  expect(repair).not.toHaveBeenCalled();
  expect(screen.queryByText('下载源码')).toBeNull();
});
