import {it,expect} from 'vitest';
import {createEmptyVideoProject,type StudioNode,type DiscoveredModel} from '@jarvis/runtime/videoStudio/browser';
import {quotedCost,relevantModels} from '../videoStudio/canvas/modelAdvice';

it('uses integer micro-units and gives no result for unverifiable input',()=>{
 expect(quotedCost('0.125','3')).toBe('0.375');
 expect(quotedCost('0.1','3')).toBe('0.30');
 for(const rate of ['','NaN','0','1e6','0.0000001','-5'])expect(quotedCost(rate,'3')).toBeUndefined();
});
it('requires verified compatible operations, excludes rejected and unrelated connections',()=>{
 const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 const models:DiscoveredModel[]=['ok','pending','rejected','wrong'].map((remoteId,i)=>({connectionId:'demo',remoteId,displayName:remoteId,rawMetadata:{},discoveredAt:p.createdAt,
 capabilities:[{id:i===3?'audio.tts':'image.generate',verified:i!==1,operationId:'new',status:i===2?'rejected':'confirmed',source:'manual'}]}));
 const n={capabilityId:'image.generate'} as StudioNode;
 expect(relevantModels(p,n,models,new Set(['demo'])).map(c=>c.name)).toEqual(['ok']);
 expect(relevantModels(p,n,models,new Set())).toEqual([]);
});
