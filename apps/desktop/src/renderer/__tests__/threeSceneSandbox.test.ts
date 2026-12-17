import {expect,it} from 'vitest';
import {threeSceneSchema} from '@jarvis/runtime/videoStudio/browser';
import {threeSceneDocument,threeSceneSize} from '../videoStudio/modeling/threeSceneSandbox';
it('runs source after the opaque sandbox CSP with the local library and a bound request identity',()=>{
  const plan=threeSceneSchema.parse({version:3,kind:'three-program',title:'A',script:'return {scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera()};',durationSeconds:3});
  const html=threeSceneDocument(plan,'var THREE={};','request-1');
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('var THREE'));
  expect(html).toContain("connect-src 'none'");
  expect(html).toContain('"requestId":"request-1"');
  expect(html).toContain(plan.script);
  expect(threeSceneSize(plan)).toEqual({width:1280,height:720});
  expect(threeSceneSize({...plan,output:{resolution:'720p',aspectRatio:'9:16'}})).toEqual({width:720,height:1280});
});
