import {it,expect} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {alignDialogue,localVoiceClips} from '../videoStudio/editing/dialogue';
const clip={id:'c',assetId:'a',trackId:'t',sourceInSeconds:.5,sourceOutSeconds:2.5,startSeconds:4};
const samples=new Float32Array(300);
samples.fill(.9,0,60);samples.fill(.6,85,120);samples.fill(.7,180,290);
const peaks={minima:new Float32Array(300),maxima:samples,duration:3};
it('uses the actual trim, timeline offset, and combines pauses shorter than the threshold',()=>{
  expect(alignDialogue(peaks,clip,'一\n二',.35)).toEqual([{text:'一',start:4,end:4.7},{text:'二',start:5.3,end:6}]);
  expect(alignDialogue(peaks,clip,'一\n二\n三',.2)).toHaveLength(3);
});
it('stops on silence, brief noise, count mismatches and invalid source bounds',()=>{
  const noise=new Float32Array(300);noise[70]=.5;
  expect(()=>alignDialogue({...peaks,maxima:noise},clip,'一',.35)).toThrow(/0 段/);
  expect(()=>alignDialogue(peaks,clip,'一',.35)).toThrow(/2 段/);
  expect(()=>alignDialogue(peaks,{...clip,sourceOutSeconds:9},'一',.35)).toThrow(/范围/);
});
it('excludes remote and foreign voices before attempting any decode',()=>{
  const p=createEmptyVideoProject({id:'p',title:'P',prompt:'P',initialRevisionId:'r',createdAt:'2026-01-01T00:00:00Z'});
  p.timeline.tracks=[{id:'t',title:'V',kind:'voice',exclusive:true}];
  p.timeline.clips=[clip];
  p.assetIndex.a={id:'a',name:'a',kind:'audio',uri:'https://example.test/a.wav',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
  expect(localVoiceClips(p)).toEqual([]);
  p.assetIndex.a.uri='/api/jarvis/studio-media/foreign/demo/a.wav';
  expect(localVoiceClips(p)).toEqual([]);
  p.assetIndex.a.uri='/api/jarvis/studio-media/p/demo/a.wav';
  expect(localVoiceClips(p)).toEqual([clip]);
});
