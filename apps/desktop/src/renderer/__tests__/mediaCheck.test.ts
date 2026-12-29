import {it,expect} from 'vitest';
import {boundary,luminance} from '../videoStudio/canvas/mediaCheck';
it('computes brightness and contrast from actual sample values and marks extreme frames',()=>{
 const black=luminance(new Uint8ClampedArray([0,0,0,255]));
 const white=luminance(new Uint8ClampedArray([255,255,255,255]));
 expect(black.warning).toBe('接近全黑');expect(white.warning).toBe('接近全白');
 const two=luminance(new Uint8ClampedArray([0,0,0,255,255,255,255,255]));
 expect(two.mean).toBe(127.5);expect(two.deviation).toBe(127.5);
 expect(boundary(black.pixels,white.pixels).change).toBe(255);
 expect(boundary(two.pixels,two.pixels).advice).toContain('直接切换');
 expect(()=>boundary(black.pixels,two.pixels)).toThrow();
 expect(()=>luminance(new Uint8ClampedArray())).toThrow();
});
