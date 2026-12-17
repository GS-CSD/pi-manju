import { describe, expect, it } from "vitest";
import { DEFAULT_VISUAL_TRANSFORM as identity } from "@jarvis/runtime/videoStudio/browser";
import { pointerVisualTransform, keyboardVisualTransform, type VisualDrag } from "../videoStudio/editing/visualPointerEdit";

const drag: VisualDrag = {mode:"move", transform:{...identity, rotationDegrees:90, crop:{left:.2,right:0,top:0,bottom:0}},
  start:{x:160,y:90},center:{x:160,y:90},frame:{width:320,height:180}};
describe("visual pointer math",()=>{
  it("moves in screen axes irrespective of rotation and preserves crop",()=>{
    const next=pointerVisualTransform(drag,{x:192,y:108});expect(next).toEqual({...drag.transform,offsetX:.1,offsetY:.1});
    expect(drag.transform.offsetX).toBe(0);
    expect(pointerVisualTransform(drag,{x:5000,y:-5000})).toMatchObject({offsetX:1,offsetY:-1});
  });
  it("scales radially around the unchanged center with bounds",()=>{
    const d={...drag,mode:"scale" as const,start:{x:200,y:120}};
    expect(pointerVisualTransform(d,{x:240,y:150})).toEqual({...drag.transform,scale:2});
    expect(pointerVisualTransform(d,d.center).scale).toBe(.1);
    expect(pointerVisualTransform(d,{x:9999,y:9999}).scale).toBe(4);
    expect(pointerVisualTransform({...d,start:d.center},{x:200,y:200})).toEqual(d.transform);
  });
  it("rotates clockwise without discontinuity at the signed angle boundary",()=>{
    const d={...drag,mode:"rotate" as const,start:{x:160,y:40}};
    expect(pointerVisualTransform(d,{x:210,y:90}).rotationDegrees).toBe(-180);
    expect(pointerVisualTransform(d,d.center)).toEqual(d.transform);
  });
  it("supports exact output-pixel nudges and scale/rotation increments",()=>{
    expect(keyboardVisualTransform(identity,"move","ArrowRight",false,1920,1080)?.offsetX).toBe(1/1920);
    expect(keyboardVisualTransform(identity,"move","ArrowUp",true,1920,1080)?.offsetY).toBe(-10/1080);
    expect(keyboardVisualTransform(identity,"scale","ArrowDown",true,1920,1080)?.scale).toBe(.9);
    expect(keyboardVisualTransform({...identity,rotationDegrees:179},"rotate","ArrowRight",true,1920,1080)?.rotationDegrees).toBe(-171);
    expect(keyboardVisualTransform(identity,"move","a",false,1920,1080)).toBeUndefined();
  });
  it("rejects invalid pointer geometry",()=>{
    expect(()=>pointerVisualTransform({...drag,frame:{width:0,height:180}},{x:0,y:0})).toThrow();
    expect(()=>pointerVisualTransform(drag,{x:NaN,y:0})).toThrow();
  });
});
