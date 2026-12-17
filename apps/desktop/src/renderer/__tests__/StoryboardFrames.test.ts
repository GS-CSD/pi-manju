import {it,expect} from 'vitest';
import {createEmptyVideoProject,planShotImages,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {indexStoryboardFrames,frameForRow} from '../videoStudio/canvas/storyboardFrames';
import {codexImageCatalog} from '../videoStudio/providers/codexImageCatalog';

const table={shared:'icy dawn',rows:['truck','sunrise'].map(description=>({description,motion:'pan',duration:4,source:''}))};
function setup(){
  const now='2026-01-01T00:00:00Z';
  const project=createEmptyVideoProject({id:'project',title:'Shots',prompt:'story',initialRevisionId:'r1',createdAt:now});
  for(const {shot,prompt} of planShotImages('board',table,'all').reverse()){
    const id='node'+shot.sequence;
    const frame:StudioNode={id,title:'Frame',capabilityId:'image.generate',capabilityVersion:'1',params:{prompt,timedShot:shot},
      approval:'approved',status:'succeeded',position:{x:0,y:0},inputs:{},outputAssetIds:[id]};
    project.graph.nodes.push(frame);
    project.graph.edges.push({id:'wire'+id,sourceNodeId:'board',sourcePortId:'storyboard',targetNodeId:id,targetPortId:'prompt'});
    project.assetIndex[id]={id,uri:'https://example.invalid/'+id+'.png',name:id,createdAt:now,kind:'image',provenance:{source:'generated',parentAssetIds:[],nodeId:id}};
  }
  const lookup=()=>frameForRow(indexStoryboardFrames(project).get('board'),2,table.shared,table.rows[1]);
  return {project,lookup,node:project.graph.nodes[0]};
}
it('indexes by source and shot, and drops results when the row, shared look, wire or node changes',()=>{
  const {project,lookup,node}=setup();
  const frames=indexStoryboardFrames(project).get('board');
  expect(lookup().asset?.id).toBe('node2');
  expect(frameForRow(frames,1,table.shared,table.rows[0]).asset?.id).toBe('node1');
  expect(frameForRow(frames,2,'new',table.rows[1]).asset).toBeUndefined();
  expect(frameForRow(frames,2,table.shared,table.rows[0]).asset).toBeUndefined();
  node.status='stale';expect(lookup().asset).toBeUndefined();
  node.status='cached';expect(lookup().asset?.id).toBe('node2');
  project.graph.edges[0].sourceNodeId='another';expect(lookup().asset).toBeUndefined();
});
it('never promotes a reference, multiple results, duplicate nodes or a missing asset to a current still',()=>{
  const {project,lookup,node}=setup();
  node.outputAssetIds.push('node1');expect(lookup().asset).toBeUndefined();
  node.outputAssetIds=['node1'];expect(lookup().asset).toBeUndefined();
  node.outputAssetIds=['node2'];
  project.assetIndex.node2.provenance.source='upload';expect(lookup().asset).toBeUndefined();
  project.assetIndex.node2.provenance.source='generated';
  project.graph.nodes.push({...node,id:'other'});expect(lookup().asset).toBeUndefined();
  project.graph.nodes.pop();delete project.assetIndex.node2;expect(lookup().asset).toBeUndefined();
});
it('only presents individual connected Codex accounts, never a relay or pool',()=>{
  const catalog=codexImageCatalog(['studio-chatgpt','studio-chatgpt-pool','studio-config-abc','openai'].map(provider=>({provider,id:'test',name:'Test',engine:'codex'})));
  expect(catalog.providers.map(p=>p.id)).toEqual(['codex-image-studio-chatgpt']);
  expect(catalog.models).toHaveLength(1);
  expect(catalog.models[0].capabilities[0].operationId).toBe('codex.image');
});
