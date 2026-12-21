// @vitest-environment node
import {describe,it,expect} from 'vitest';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {temporaryEdit} from '../canvas/editing/ffmpeg';
import {inspectFrames} from '../canvas/editing/frameQuality';
import {renderOfflineTimeline} from '../canvas/editing/offlineTimeline';
import {matchCuts} from '../canvas/editing/matchCuts';
import {writePlayback} from '../media/playbackStore';
import {prepareEditingReview} from '../renderer/videoStudio/editing/prepareEditingReview';
import {planEditing} from '../canvas/editing/planEditing';

const bin=process.env.JARVIS_MOTION_FFMPEG_EXECUTABLE||createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
const signal=new AbortController().signal;
function project(){
  const p=createEmptyVideoProject({id:'p',title:'Cut',prompt:'Cut',initialRevisionId:'r',createdAt:'2026-12-20T00:00:00Z'});
  p.renderSettings={...p.renderSettings,width:320,height:180,fps:24};
  p.timeline={fps:24,tracks:[{id:'v',kind:'video',title:'Video',exclusive:true}],clips:[]};
  p.graph.nodes.push({id:'edit',capabilityId:'timeline.compose',capabilityVersion:'1',inputs:{},params:{},outputAssetIds:[],approval:'required',position:{x:0,y:0},status:'draft',title:'Edit'});
  for(const [i,id] of ['a','b'].entries()){
    p.assetIndex[id]={id,name:id,kind:'video',uri:'blob:'+id,createdAt:p.createdAt,provenance:{source:'generated',nodeId:id,parentAssetIds:[]}};
    p.timeline.clips.push({id,assetId:id,trackId:'v',startSeconds:i*.5,sourceInSeconds:i*.5,sourceOutSeconds:i*.5+.5});
  }
  return p;
}

describe('offline frame editing',()=>{
  it('separates intentional cut boundaries, possible jumps, near-identical frames and missing timestamps',()=>{
    const result=inspectFrames(Uint8Array.from([10,11,11,99,100,101,170,171,172]),1,[0,1,2,3,4,5,6,7,9],1,new Set([6]));
    expect(result).toMatchObject({duplicate:[2],jump:[3],abrupt:[6],timing:[8]});
  });
  it('decodes the actual frames, keeps motion and sound, and never reuses the first frame on a cut',async()=>temporaryEdit(async dir=>{
    const p=project();
    const movie=path.join(dir,'source.mp4');
    execFileSync(bin,['-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1','-f','lavfi','-i','sine=duration=1:frequency=440','-c:a','aac','-c:v','libx264','-threads','1',movie]);
    const bytes=await readFile(movie),media=new Map([['a',bytes],['b',bytes]]);
    p.timeline.clips[1].visualMotion={end:{offsetX:0,offsetY:0,rotationDegrees:0,scale:1.03}};
    const out=await renderOfflineTimeline(p,media,signal);
    expect(out.report.frames).toBe(24);
    expect(out.report.timing.count).toBe(0);
    expect(out.report.duplicate.count).toBe(0);
    expect(out.bytes.includes(Buffer.from('mp4a'))).toBe(true);
    // The two consecutive clips must retain the same gain on either side of the cut.
    const exported=path.join(dir,'mixed.mp4');
    await writeFile(exported,out.bytes);
    const pcm=execFileSync(bin,['-loglevel','error','-i',exported,'-map','0:a','-ar','48000','-f','f32le','pipe:1']);
    for(const start of [0.1,0.65]){
      let energy=0;
      for(let i=0;i<9600;i++)energy+=pcm.readFloatLE(8*(start*48000+i))**2;
      // 1/8 full-scale mono sine, converted to stereo at -3 dB per channel.
      expect(Math.sqrt(energy/9600)).toBeCloseTo(0.0625,2);
    }
    const uri=await writePlayback(dir,p.id,'mp4',(async function*(){yield bytes;})());
    for(const a of Object.values(p.assetIndex))a.localVideoUri=uri;
    const result=await matchCuts(dir,p,undefined,signal);
    expect(result.cuts).toHaveLength(2);
    expect(result.imageDataUrls[0]).toMatch(/^data:image\/jpeg;base64,\/9j/);
    const plan=planEditing(p,{cutsJson:JSON.stringify(result.cuts)},true);
    const review=await prepareEditingReview(p,plan.editing,signal);
    expect(review.proposal.summary).toContain('1.00 秒');
    p.timeline.tracks[0].locked=true;
    expect(()=>planEditing(p,{cutsJson:JSON.stringify(result.cuts)},true)).toThrow();
    p.assetIndex.a.localVideoUri=uri.replace('/p/','/other/');
    await expect(matchCuts(dir,p,undefined,signal)).rejects.toThrow();
    p.timeline.clips[1].sourceOutSeconds=2;
    await expect(renderOfflineTimeline(p,media,signal)).rejects.toThrow(/时长/);
  }),15000);
  it('renders stills, a leading gap, overlaid captions and mixed audio',async()=>{
    const p=project();
    const png=execFileSync(bin,['-loglevel','error','-f','lavfi','-i','color=yellow:size=320x180','-frames:v','1','-f','image2pipe','-c:v','png','pipe:1']);
    const audio=execFileSync(bin,['-loglevel','error','-f','lavfi','-i','sine=duration=2','-f','wav','pipe:1']);
    p.assetIndex.a.kind='image';p.assetIndex.b.kind='audio';
    p.timeline.tracks.push({id:'voice',kind:'voice',title:'Voice',exclusive:true});
    p.timeline.clips[0].startSeconds=.25;p.timeline.clips[1].trackId='voice';
    p.assetIndex.sub={...p.assetIndex.a,id:'sub',kind:'caption'};
    p.timeline.tracks.push({id:'cc',kind:'caption',title:'CC',exclusive:true});
    p.timeline.clips.push({id:'sub',assetId:'sub',trackId:'cc',startSeconds:.5,sourceInSeconds:0,sourceOutSeconds:.25,captionText:'test'});
    const out=await renderOfflineTimeline(p,new Map([['a',png],['b',audio],['caption:sub',png]]),signal);
    expect(out.report.frames).toBe(24);
    expect(out.report.duplicate.count).toBeGreaterThan(0);
  });
});
