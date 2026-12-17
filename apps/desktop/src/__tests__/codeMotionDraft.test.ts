import { describe, it, expect } from 'vitest';
import { createEmptyVideoProject, applyProjectPatch, createVideoStudioCapabilityRegistry, codeVideoSource, mediaReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { buildCodeMotionDraft } from '../canvas/drafts/codeMotionDraft';
import { createPiSystemToolRegistry } from '../agent/tools/systemTools';
import { createWebSceneReview } from '../canvas/drafts/webSceneReview';
const project = () => createEmptyVideoProject({id:'qa',title:'QA',prompt:'动画',createdAt:'2026-12-11T00:00:00Z',initialRevisionId:'r1'});
const scene = (durationSeconds=2.833) => ({version:1,kind:'canvas-motion',title:'镜头',durationSeconds,html:'<canvas width="1280" height="720"></canvas><script>window.renderFrame=t=>{document.querySelector("canvas").getContext("2d").fillRect(t,0,10,10)}</script>'});
const plan = (scenes=[scene()]) => JSON.stringify({title:'动画',durationSeconds:scenes.reduce((sum,s)=>sum+s.durationSeconds,0),scenes});
const apply = (p:ReturnType<typeof project>, proposal:ReturnType<typeof buildCodeMotionDraft>['proposal']) => applyProjectPatch(p,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:p.headRevision+'x',now:p.updatedAt}).project;
describe('code motion drafts',()=>{
  it('creates ordered decimal-duration source nodes without claiming rendered assets',()=>{
    const p=project(), before=JSON.stringify(p);
    const draft=buildCodeMotionDraft(p,'动画',plan([scene(),scene(3.167)]));
    const next=apply(p,draft.proposal);
    expect(JSON.stringify(p)).toBe(before);
    expect(next.graph.nodes).toHaveLength(2);
    expect(next.graph.nodes[1].params.motionSequence).toMatchObject({startSeconds:2.833,index:1,durationSeconds:6});
    expect(next.graph.nodes.every(n=>n.status==='draft'&&!n.outputAssetIds.length)).toBe(true);
    expect(Object.keys(next.assetIndex)).toHaveLength(0);
    expect(codeVideoSource(next.graph.nodes[0],next.assetIndex)).toBe(scene().html);
  });
  it('revises the original node and changes evidence identity, retaining unrelated params',()=>{
    const p=apply(project(),buildCodeMotionDraft(project(),'动画',plan()).proposal), node=p.graph.nodes[0];
    node.params.keep='value'; const before=mediaReviewContextKey(p,node.id);
    const changed={...scene(),html:scene().html.replace('10,10','20,20')};
    const next=apply(p,buildCodeMotionDraft(p,'修改',plan([changed]),node.id).proposal);
    expect(next.graph.nodes).toHaveLength(1);expect(next.graph.nodes[0].params.keep).toBe('value');
    expect(mediaReviewContextKey(next,node.id)).not.toBe(before);
    node.status='running';expect(()=>buildCodeMotionDraft(p,'修改',plan([changed]),node.id)).toThrow();
  });
  it('keeps a revised second shot in its original sequence',()=>{
    const p=apply(project(),buildCodeMotionDraft(project(),'动画',plan([scene(2),scene(2)])).proposal);
    const target=p.graph.nodes[1], identity=structuredClone(target.params.motionSequence);
    const next=apply(p,buildCodeMotionDraft(p,'修改第二镜',plan([scene(2)]),target.id).proposal);
    expect(next.graph.nodes[1].params.motionSequence).toEqual(identity);
    expect(identity).toMatchObject({index:1,count:2,startSeconds:2,durationSeconds:4});
  });
  it('rejects gaps, overlong shots, invalid targets and external HTML',()=>{
    const p=project();
    expect(()=>buildCodeMotionDraft(p,'动画',JSON.stringify({title:'动画',durationSeconds:8,scenes:[scene()]}))).toThrow();
    expect(()=>buildCodeMotionDraft(p,'动画',plan([scene(9)]))).toThrow();
    expect(()=>buildCodeMotionDraft(p,'动画',plan(),'missing')).toThrow();
    expect(()=>buildCodeMotionDraft(p,'动画',plan([{...scene(),html:'<canvas></canvas><script src="https://x.test/a.js"></script>'}]))).toThrow();
  });
  it('preserves long authored HTML through the tool envelope and original review pipeline',async()=>{
    const p=project(), long={...scene(),html:scene().html+'<!--'+'a'.repeat(16000)+'-->'};
    const registry=createPiSystemToolRegistry({studio_code_motion_draft:async(input,ctx)=>buildCodeMotionDraft(ctx.project,ctx.sourceRequest!,input.planJson)});
    const output=await registry.execute('studio_code_motion_draft',{planJson:plan([long])},{project:p,sourceRequest:'动画',requestId:'qa',signal:new AbortController().signal});
    const review=createWebSceneReview(p,'动画');review.capture('studio_code_motion_draft',output);
    expect(review.text()).toContain(long.html.replaceAll('"','\\"'));
    const next=apply(p,JSON.parse(review.text()!));expect(codeVideoSource(next.graph.nodes[0],next.assetIndex)).toBe(long.html);
  });
});
