import {it,expect} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {assemble} from '../videoStudio/canvas/ShotAssembly';

it('appends a new visual and dialogue track after earlier media, without changing it',()=>{
 const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 p.assetIndex.a={id:'a',name:'a',kind:'video',uri:'blob:a',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
 p.timeline.clips=[{id:'old',assetId:'a',trackId:'old',startSeconds:1,sourceInSeconds:1,sourceOutSeconds:3}];
 const table={shared:'',rows:[1.125,2,1].map(duration=>({duration,description:'shot',motion:'',source:''}))};
 const build=(duration:number)=>assemble(p,table,['a','a','a'],['x','','y'],new Map([['a',duration]]));
 expect(()=>build(1.9)).toThrow('不足');
 const operations=build(2);
 expect(operations.filter(op=>op.type==='addTrack')).toHaveLength(2);
 expect(operations.flatMap(op=>op.type==='addClip'?[op.clip.startSeconds]:[])).toEqual([3,4.125,6.125,3,6.125]);
 expect(p.timeline.clips).toHaveLength(1);
});
