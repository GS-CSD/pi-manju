import { describe, expect, it } from "vitest";
import { buildDirectorProposal, directorShotSchema, type DirectorShot } from "../videoStudio/director";
import { createEmptyVideoProject } from "../videoStudio/model";
import { createVideoStudioCapabilityRegistry } from "../videoStudio/capabilityRegistry";
import { applyProjectPatch } from "../videoStudio/patch";
const shot:DirectorShot={title:"镜头一",duration:5,framing:"中景",action:"人物走进房间",camera:"固定",sound:"脚步",characters:"红衣",scene:"室内",referenceAssetIds:[]};
const project=()=>createEmptyVideoProject({id:"p",title:"Test",prompt:"Test",createdAt:"2026-10-30T00:00:00Z",initialRevisionId:"r"});
describe("director plans use the original patch and approval path",()=>{
 it("creates validated draft nodes, persists structured intent and never grants generation approval",()=>{
  const p=project(),before=JSON.stringify(p);const proposal=buildDirectorProposal(p,{method:"一镜一事",shots:[shot],prefix:"d"});const map=createVideoStudioCapabilityRegistry().asValidationMap();const applied=applyProjectPatch(p,proposal,map,{revisionId:"r2",now:p.updatedAt});
  expect(applied.project.graph.nodes[0]).toMatchObject({approval:"required",status:"draft",params:{directorShot:shot,duration:5}});expect(applied.project.graph.nodes[0].providerBinding).toBeUndefined();expect(JSON.stringify(p)).toBe(before);
  expect(()=>applyProjectPatch({...p,headRevision:"new"},proposal,map,{revisionId:"r2",now:p.updatedAt})).toThrow(/revision/);
 });
 it("updates only selected nodes and preserves unrelated parameters, bindings and assets",()=>{
  const p=project();p.graph.nodes=["a","b"].map(id=>({id,title:id,capabilityId:"video.generate",capabilityVersion:"1",position:{x:0,y:0},inputs:{},params:{prompt:"original",resolution:"720p"},approval:"required",status:"draft",outputAssetIds:[]}));
  const proposal=buildDirectorProposal(p,{method:"一镜一事",shots:[shot],targetNodeIds:["a"],prefix:"d"});expect(proposal.operations).toHaveLength(1);expect(proposal.operations[0]).toMatchObject({type:"setNodeParams",nodeId:"a",params:{resolution:"720p"}});
  p.graph.nodes[0].jobId="existing-job";expect(()=>buildDirectorProposal(p,{method:"方法",shots:[shot],targetNodeIds:["a"],prefix:"d"})).toThrow(/核对/);
 });
 it("refuses foreign references, incomplete timestamps and active downstream",()=>{
  const p=project();expect(()=>buildDirectorProposal(p,{method:"方法",shots:[{...shot,referenceAssetIds:["other-project-image"]}],prefix:"d"})).toThrow(/本项目/);
  expect(directorShotSchema.safeParse({...shot,sourceIn:0}).success).toBe(false);expect(directorShotSchema.safeParse({...shot,sourceAssetId:"s",sourceIn:2,sourceOut:1}).success).toBe(false);
  p.graph.nodes=["a","b"].map(id=>({id,title:id,capabilityId:"video.generate",capabilityVersion:"1",position:{x:0,y:0},inputs:{},params:{},approval:"required",status:id==="b"?"running":"draft",outputAssetIds:[]}));p.graph.edges=[{id:"e",sourceNodeId:"a",sourcePortId:"video",targetNodeId:"b",targetPortId:"video"}];
  expect(()=>buildDirectorProposal(p,{method:"方法",shots:[shot],targetNodeIds:["a"],prefix:"d"})).toThrow(/下游/);
 });
});
