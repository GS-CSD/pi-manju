import {it,expect} from 'vitest';
import {createEmptyVideoProject,type StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {assetUses,removeLocalRecord} from '../videoStudio/canvas/assetShelfStore';

it('protects cover, downstream provenance, cards, locked prompts, inputs and clips',()=>{
 const p=createEmptyVideoProject({id:'demo',title:'demo',prompt:'demo',createdAt:new Date().toISOString(),initialRevisionId:'r'});
 const asset:StudioAsset={id:'item',name:'still',uri:'blob:test',kind:'image',createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
 p.assetIndex.item=asset;
 expect(removeLocalRecord(p,'item').assetIndex.item).toBeUndefined();expect(p.assetIndex.item).toBe(asset);
 p.coverAssetId='item';
 p.assetIndex.other={...asset,id:'other',uri:'blob:next',provenance:{source:'derived',parentAssetIds:['item']}};
 p.brief.sceneCards=[{id:'scene',label:'dawn',description:'dawn',visualAnchors:[],referenceAssetIds:['item']}];
 p.graph.nodes.push({id:'n',title:'source',capabilityId:'image.generate',capabilityVersion:'1',position:{x:0,y:0},inputs:{reference:[{kind:'asset',assetId:'item'}]},params:{},status:'draft',approval:'required',outputAssetIds:[]});
 p.timeline.clips.push({id:'clip',trackId:'track',assetId:'item',startSeconds:0,sourceInSeconds:0,sourceOutSeconds:3});
 expect(assetUses(p,asset)).toHaveLength(5);
 expect(()=>removeLocalRecord(p,'item')).toThrow();
 expect(()=>removeLocalRecord(p,'other')).toThrow();
});
