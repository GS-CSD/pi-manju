import {expect,it} from 'vitest';
import {createEmptyVideoProject,type StudioNode,videoProjectSchema} from '@jarvis/runtime/videoStudio/browser';
import {applySettings,mediaSettings,templateDraft} from '../videoStudio/canvas/mediaPresets';

const source={capabilityId:'image.generate',params:{size:'1024x1024',prompt:'private',resolution:'file:///secret',seed:5,assetId:'test'}};
const project=createEmptyVideoProject({id:'demo',title:'Demo',prompt:'demo',createdAt:'2026-01-01T00:00:00.000Z',initialRevisionId:'r'});
const template={...source,id:'t',title:'square'};
it('round-trips presentation fields without allowing extra template data',()=>{
 const p=structuredClone(project);
 const draft=templateDraft(template,p,{x:0,y:0});
 draft.canvasWidth=520;
 p.graph.nodes.push(draft);
 p.graph.mediaTemplates=[{...template,...mediaSettings(source)}];
 expect(videoProjectSchema.parse(p)).toEqual(p);
 p.graph.mediaTemplates[0].params.prompt='private';
 expect(videoProjectSchema.safeParse(p).success).toBe(false);
 delete p.graph.mediaTemplates[0].params.prompt;
 draft.canvasWidth=99999;
 expect(videoProjectSchema.safeParse(p).success).toBe(false);
});
it('creates a detached draft with allowed settings only',()=>{
 const node=templateDraft(template,project,{x:40,y:80});
 expect(node.params).toEqual({size:'1024x1024',prompt:''});
 expect(node).toMatchObject({approval:'required',status:'draft',inputs:{},outputAssetIds:[]});
 expect(node.providerBinding).toBeUndefined();expect(node.jobId).toBeUndefined();
 expect(()=>templateDraft({...template,capabilityId:'other'},project,{x:0,y:0})).toThrow();
});
it('only copies settings to an independent matching draft',()=>{
 const draft=templateDraft({...template,params:{}},project,{x:0,y:0});
 draft.params.prompt='keep';
 expect(applySettings(draft,source).params).toEqual({prompt:'keep',size:'1024x1024'});
 for(const change of [{jobId:'job'},{status:'succeeded'},{approval:'approved'},{capabilityId:'video.generate'},{params:{portraitOf:'a'}}] as Partial<StudioNode>[])
   expect(()=>applySettings({...draft,...change},source)).toThrow();
 expect(mediaSettings({capabilityId:'video.generate',params:{duration:5,ratio:'16:9',fps:Infinity,prompt:'no'}}).params).toEqual({duration:5,ratio:'16:9'});
});
