import {describe,it,expect} from 'vitest';
import {createWebSceneReview} from '../canvas/drafts/webSceneReview';
import {buildWebSceneDraft} from '../canvas/drafts/webSceneDraft';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';

const project=()=>createEmptyVideoProject({id:'qa',title:'QA',prompt:'QA',createdAt:'2026-11-01T00:00:00Z',initialRevisionId:'r'});
const scene=(name='Ball')=>({version:1,objects:[{name,shape:'sphere'}]});
describe('trusted scene review capture',()=>{
  it('captures only a successful host result and deduplicates identical proposals',()=>{
    const p=project(),review=createWebSceneReview(p,'生成场景');
    const output={status:'completed',result:buildWebSceneDraft(p,'生成场景',scene())};
    review.capture('other',output);expect(review.text()).toBeUndefined();
    review.capture('studio_web_scene_draft',output);review.capture('studio_web_scene_draft',output);
    expect(JSON.parse(review.text()!).operations[1].node.status).toBe('draft');
    expect(p.graph.nodes).toHaveLength(0);
  });
  it('rejects two different valid proposals',()=>{
    const p=project(),review=createWebSceneReview(p,'生成场景');
    for(const name of ['Ball','Other'])review.capture('studio_web_scene_draft',{status:'completed',result:buildWebSceneDraft(p,'生成场景',scene(name))});
    expect(()=>review.text()).toThrow();
  });
  it('keeps the unique valid candidate when a later correction fails',()=>{
    const p=project(),review=createWebSceneReview(p,'生成场景');
    review.capture('studio_web_scene_draft',{status:'completed',result:buildWebSceneDraft(p,'生成场景',scene())});
    const valid=review.text();
    review.capture('studio_web_scene_draft',{status:'failed'});
    review.capture('studio_web_scene_draft',{status:'completed',result:buildWebSceneDraft(p,'另一个请求',scene())});
    expect(review.text()).toBe(valid);
  });
  it('rejects a failed or wrong-request draft when no valid candidate exists',()=>{
    const p=project();
    for(const output of [{status:'failed'},{status:'completed',result:buildWebSceneDraft(p,'另一个请求',scene())}]){
      const review=createWebSceneReview(p,'生成场景');review.capture('studio_web_scene_draft',output);
      expect(()=>review.text()).toThrow();
    }
  });
});
