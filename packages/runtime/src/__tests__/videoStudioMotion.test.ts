import { describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject, DEFAULT_VISUAL_TRANSFORM, timelineVisualTransformAt, visualMotionSchema, validateStudioTimeline, type TimelineVisualMotion } from "../videoStudio/browser";
import { projectOperationSchema } from "../videoStudio/projectOperationSchema";
import { compileRenderManifest, parseVideoRenderManifest } from "../videoStudio/render";
const end = { offsetX: .5, offsetY: -.25, scale: 2, rotationDegrees: 170 };
function fixture() {
  const p = createEmptyVideoProject({ id:"motion",title:"Motion",prompt:"Test",createdAt:"2026-09-08T00:00:00.000Z",initialRevisionId:"r0" });
  p.assetIndex.a={id:"a",kind:"image",name:"Image",uri:"https://example.test/a.png",checksum:"sha256:motion",createdAt:p.createdAt,provenance:{source:"upload",parentAssetIds:[]}};
  p.timeline.tracks=[{id:"v",title:"Video",kind:"video",exclusive:true}];
  p.timeline.clips=[{id:"c",assetId:"a",trackId:"v",startSeconds:2,sourceInSeconds:5,sourceOutSeconds:9}];
  return p;
}
const apply=(p:ReturnType<typeof fixture>,motion?:TimelineVisualMotion)=>applyProjectPatch(p,{baseRevision:p.headRevision,operations:[projectOperationSchema.parse({type:"setClipMotion",clipId:"c",...(motion?{motion}:{})})]},new Map(),{revisionId:p.headRevision+"n",now:p.createdAt}).project;
describe("two-endpoint visual motion",()=>{
  it("interpolates adjacent intermediate points and preserves endpoint compatibility", () => {
    const motion = { end, keyframes: [{ at: .25, value: { ...end, offsetX: -.5, scale: .5, rotationDegrees: -90 } },
      { at: .75, value: { ...end, offsetX: .25, scale: 1, rotationDegrees: 90 } }] };
    const clip = apply(fixture(), motion).timeline.clips[0];
    expect(clip.visualMotion).toEqual(motion);
    expect(timelineVisualTransformAt(clip, 2.5)).toMatchObject({ offsetX: -.25, scale: .75, rotationDegrees: -45 });
    expect(timelineVisualTransformAt(clip, 3)).toMatchObject(motion.keyframes[0].value);
    expect(timelineVisualTransformAt(clip, 4)).toMatchObject({ offsetX: -.125, scale: .75, rotationDegrees: 0 });
    expect(timelineVisualTransformAt(clip, 5.5)).toMatchObject({ offsetX: .375, scale: 1.5, rotationDegrees: 130 });
    expect(timelineVisualTransformAt(clip, 6)).toMatchObject(end);
  });
  it("validates intermediate time order, count and strict values at the Agent boundary", () => {
    const frame = { at: .5, value: end };
    expect(visualMotionSchema.safeParse({ end, keyframes: [frame] }).success).toBe(true);
    for (const keyframes of [[{ ...frame, at: 0 }], [{ ...frame, at: 1 }], [{ ...frame, at: NaN }], [frame, frame],
      [{ ...frame, at: .8 }, frame], [{ ...frame, value: { ...end, scale: 5 } }], [{ ...frame, extra: 1 }],
      Array.from({ length: 17 }, (_, i) => ({ ...frame, at: (i + 1) / 18 }))]) {
      expect(visualMotionSchema.safeParse({ end, keyframes }).success).toBe(false);
      expect(() => projectOperationSchema.parse({ type: "setClipMotion", clipId: "c", motion: { end, keyframes } })).toThrow();
    }
    expect(visualMotionSchema.safeParse({ end, keyframes: Array.from({ length: 16 }, (_, i) => ({ ...frame, at: (i + 1) / 17 })) }).success).toBe(true);
  });
  it("retains independent intermediate values in the render manifest", () => {
    const p = apply(fixture(), { end, keyframes: [{ at: .5, value: { ...end, rotationDegrees: -90 } }] });
    const manifest = compileRenderManifest(p, p.headRevision);
    expect(manifest.tracks[0].clips[0].visualMotion).toEqual(p.timeline.clips[0].visualMotion);
    const motion = manifest.tracks[0].clips[0].visualMotion!;
    motion.keyframes![0].value.rotationDegrees = 15;
    expect(p.timeline.clips[0].visualMotion!.keyframes![0].value.rotationDegrees).toBe(-90);
    motion.keyframes![0].at = 1; expect(() => parseVideoRenderManifest(manifest)).toThrow();
  });
  it("preserves the static path and clamps motion to clip-local endpoints",()=>{
    const p=fixture();expect(timelineVisualTransformAt(p.timeline.clips[0],4)).toBeUndefined();
    const c=apply(p,{end}).timeline.clips[0];
    expect(timelineVisualTransformAt(c,1)).toEqual({...DEFAULT_VISUAL_TRANSFORM,rotationDegrees:0});
    expect(timelineVisualTransformAt(c,4)).toMatchObject({offsetX:.25,offsetY:-.125,scale:1.5,rotationDegrees:85});
    expect(timelineVisualTransformAt(c,7)).toMatchObject(end);
    expect(c.sourceInSeconds).toBe(5);
  });
  it("interpolates numeric rotation instead of choosing a shortest arc and retains crop",()=>{
    const p=fixture();p.timeline.clips[0].visualTransform={...DEFAULT_VISUAL_TRANSFORM,rotationDegrees:-170,crop:{left:.2,top:.1,right:0,bottom:0}};
    const c=apply(p,{end}).timeline.clips[0];
    expect(timelineVisualTransformAt(c,4)).toMatchObject({rotationDegrees:0,crop:c.visualTransform!.crop});
    expect(p.timeline.clips[0].visualTransform!.rotationDegrees).toBe(-170);
    expect(()=>timelineVisualTransformAt(c,NaN)).toThrow();
  });
  it("validates strict endpoints and preserves motion in manifests",()=>{
    for(const change of [{offsetX:2},{scale:0},{scale:Infinity},{rotationDegrees:181},{crop:{}},{rotationDegrees:undefined}])expect(visualMotionSchema.safeParse({end:{...end,...change}}).success).toBe(false);
    const p=apply(fixture(),{end}),m=compileRenderManifest(p,p.headRevision);
    expect(m.tracks[0].clips[0].visualMotion).toEqual({end});
    m.tracks[0].clips[0].visualMotion!.end.offsetX=0;
    expect(p.timeline.clips[0].visualMotion!.end.offsetX).toBe(.5);
    m.assets[0].kind="audio";m.tracks[0].kind="voice";expect(()=>parseVideoRenderManifest(m)).toThrow(/motion/);
    expect(apply(p).timeline.clips[0].visualMotion).toBeUndefined();
  });
  it("rejects audio, mixed captions and locked tracks atomically",()=>{
    const locked=fixture();locked.timeline.tracks[0].locked=true;expect(()=>apply(locked,{end})).toThrow(/锁定/);
    const audio=fixture();audio.assetIndex.a.kind="audio";audio.timeline.tracks[0].kind="voice";expect(()=>apply(audio,{end})).toThrow(/图片和视频/);
    const caption=fixture();caption.timeline.clips[0].captionText="Caption";expect(()=>apply(caption,{end})).toThrow();
    caption.timeline.clips[0].visualMotion={end};expect(validateStudioTimeline(caption).ok).toBe(false);
    expect(locked.timeline.clips[0].visualMotion).toBeUndefined();
  });
});
