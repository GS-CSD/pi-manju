import {describe,it,expect} from 'vitest';
import path from 'node:path';
import {blenderProbeEnvironment} from '../canvas/scene/blenderPortable';

describe('Blender isolated Python environment',()=>{
 it('drops inherited Python, startup, Blender and home paths case-insensitively',()=>{
  const env=blenderProbeEnvironment('/private/job',{
   SystemRoot:'C:\\Windows',Path:'host-bin',PYTHONPATH:'host-packages',PythonHome:'host-python',
   PYTHONSTARTUP:'host-startup',PYTHONUSERBASE:'host-site',PYTHONPYCACHEPREFIX:'host-cache',
   HOME:'host-home',USERPROFILE:'host-profile',APPDATA:'host-appdata',
   BLENDER_USER_SCRIPTS:'host-addons',NODE_OPTIONS:'host-options',
  });
  for(const key of ['Path','PYTHONPATH','PythonHome','PYTHONSTARTUP','PYTHONPYCACHEPREFIX','HOME','NODE_OPTIONS'])expect(env[key]).toBeUndefined();
  expect(env.PYTHONDONTWRITEBYTECODE).toBe('1');
  expect(env.PYTHONNOUSERSITE).toBe('1');
  expect(env.PYTHONUSERBASE).toBe('/private/job');
  expect(env.APPDATA).toBe('/private/job');
  expect(env.USERPROFILE).toBe('/private/job');
  expect(env.BLENDER_USER_SCRIPTS).toBe(path.join('/private/job','scripts'));
  expect(env.TEMP).toBe('/private/job');
 });
 it('does not mutate the parent environment',()=>{
  const source={PYTHONPATH:'host',HOME:'home'};
  blenderProbeEnvironment('/private/job',source);
  expect(source).toEqual({PYTHONPATH:'host',HOME:'home'});
 });
});
