import {it,expect} from 'vitest';
import {createEmptyVideoProject,sceneReviewContextKey} from '@jarvis/runtime/videoStudio/browser';
import type {FullSceneAutomationTask} from '../../canvas/scene/fullSceneAutomationTypes';
import {previousSceneFailure,taskFailureMessage} from '../videoStudio/modeling/sceneFailure';

it('keeps the error for the same scene on reopen and retires it only when that scene changes',()=>{
  const project=createEmptyVideoProject({id:'p',title:'Test',initialRevisionId:'r',createdAt:'2026-01-01T00:00:00Z',prompt:'scene'});
  const modelingPlan={version:2,kind:'blender-program',title:'Test',script:'import bpy'};
  project.graph.nodes.push({id:'s',capabilityId:'model.generate',capabilityVersion:'1',title:'scene',position:{x:0,y:0},inputs:{},params:{modelingPlan},approval:'required',status:'draft',outputAssetIds:[]});
  const task={kind:'blender',projectId:'p',nodeId:'s',status:'needs_attention',error:'FULL_SCENE_AUTOMATION_EXECUTION_STOPPED',
    lastRun:{projectId:'p',nodeId:'s',baseRevision:'r',contextKey:sceneReviewContextKey(project,'s'),error:'FULL_SCENE_DEVICE_UNAVAILABLE'}} as FullSceneAutomationTask;
  expect(taskFailureMessage(task)).toContain('设备不可用');
  project.headRevision='reopen';
  project.graph.viewport.x=50;
  expect(previousSceneFailure(project,task)).toBe(false);
  modelingPlan.script+='\n# fix';
  expect(previousSceneFailure(project,task)).toBe(true);
  expect(previousSceneFailure(project,{...task,status:'running'})).toBe(false);
});
