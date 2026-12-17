import { describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { localVideoReferenceIds, prepareVideoReferences } from '../videoStudio/prepareVideoReferences';
import { readStudioAssetFile } from '../videoStudio/studioMediaFiles';
import {uploadFirstFrameImage} from '../videoStudio/uploadFirstFrameImage';
vi.mock('../videoStudio/studioMediaFiles',()=>({readStudioAssetFile:vi.fn(async()=>new Blob(['test-mp4'],{type:'video/mp4'}))}));
function fixture() {
  const project=createEmptyVideoProject({id:'p',title:'test',prompt:'test',createdAt:'2026-11-16T00:00:00Z',initialRevisionId:'r'});
  const node:StudioNode={id:'video',title:'video',capabilityId:'video.generate',capabilityVersion:'1',position:{x:0,y:0},params:{},inputs:{video:[{kind:'asset',assetId:'model'}]},approval:'required',status:'draft',outputAssetIds:[]};
  project.graph.nodes.push(node);project.assetIndex.model={id:'model',kind:'video',name:'建模MP4',uri:'blob:local',createdAt:project.createdAt,provenance:{source:'generated',parentAssetIds:[]}};
  const uploadReferenceVideo=vi.fn().mockResolvedValue({assetId:'model',checksum:'a'.repeat(64),localUri:'/api/jarvis/studio-media/p/reference_videos/'+'a'.repeat(64)+'.mp4',mode:'local'});
  const bridge={uploadReferenceVideo} as unknown as VideoStudioBridge;
  return {project,node,bridge,uploadReferenceVideo};
}
describe('preparing actual local video references',()=>{
  it('uploads actual local bytes once and preserves original local URIs',async()=>{
    const f=fixture(), before=JSON.stringify(f.project);const next=await prepareVideoReferences(f.project,['video'],f.bridge);
    expect(f.uploadReferenceVideo).toHaveBeenCalledWith(expect.objectContaining({projectId:'p',assetId:'model',sourceUri:'blob:local',base64:btoa('test-mp4'),approved:true}));
    expect(next.assetIndex.model.checksum).toBe('a'.repeat(64));expect(next.assetIndex.model.uri).toBe('blob:local');expect(JSON.stringify(f.project)).toBe(before);
    expect(f.uploadReferenceVideo.mock.calls[0][0]).not.toHaveProperty('configRevision');
  });
  it('imports image bytes through the local bridge without a storage check',async()=>{
    const checksum='b'.repeat(64);
    const uploadReferenceImage=vi.fn().mockResolvedValue({assetId:'i',checksum,mimeType:'image/png',mode:'local',localUri:'/api/jarvis/studio-image/p/reference_images/'+checksum+'.png'});
    const result=await uploadFirstFrameImage('p',new File(['png'],'first.png',{type:'image/png'}),{uploadReferenceImage} as unknown as VideoStudioBridge,'i');
    expect(result.uri).toContain('reference_images/');
    expect(uploadReferenceImage.mock.calls[0][0]).not.toHaveProperty('configRevision');
  });
  it('does not read or upload files when an explicit remote reference is supplied',async()=>{
    const f=fixture(), reads=vi.mocked(readStudioAssetFile).mock.calls.length;
    f.node.params.reference_video_url='asset://existing';expect(localVideoReferenceIds(f.project,['video'])).toEqual([]);
    expect(await prepareVideoReferences(f.project,['video'],f.bridge)).toBe(f.project);
    expect(f.uploadReferenceVideo).not.toHaveBeenCalled();expect(vi.mocked(readStudioAssetFile).mock.calls.length).toBe(reads);
  });
  it('keeps previous-shot ending-frame scheduling links from becoming unintended MP4 uploads',()=>{
    const f=fixture();f.node.inputs={};f.node.params={continuity:{referenceMode:'ending_frame'},frameGuidedContent:{sourceNodeId:'previous'}};
    f.project.graph.nodes.push({...f.node,id:'previous',params:{},status:'succeeded',outputAssetIds:['model']});
    f.project.graph.edges.push({id:'edge',sourceNodeId:'previous',sourcePortId:'video',targetNodeId:'video',targetPortId:'video'});
    expect(localVideoReferenceIds(f.project,['video'])).toEqual([]);
  });
});
