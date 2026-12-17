// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createPiStudioTools } from "../agent/pi/tools";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
describe("current canvas Agent director host calls",()=>{
 it("returns a review-only patch for the host-selected node and refuses model-selected scope expansion",async()=>{
  const project=createEmptyVideoProject({id:"p",title:"Test",prompt:"Test",createdAt:"2026-10-30T00:00:00Z",initialRevisionId:"r"});project.graph.nodes=["a","b"].map(id=>({id,title:id,capabilityId:"video.generate",capabilityVersion:"1",position:{x:0,y:0},inputs:{},params:{prompt:"original",resolution:"720p"},approval:"required",status:"draft",outputAssetIds:[]}));
  const before=JSON.stringify(project);const tools=createPiStudioTools({} as Parameters<typeof createPiStudioTools>[0]);const context={project,requestId:"r",sourceRequest:"优化当前镜头",selectedNodeId:"a",signal:new AbortController().signal};
  const methods=await tools.execute("studio_director_methods",{},context);expect(methods).toMatchObject({status:"completed"});
  const input={nodeId:"a",methodId:"narrative",shotJson:JSON.stringify({title:"推门",duration:5,framing:"中景",action:"推门",camera:"固定",sound:"",characters:"",scene:"",referenceAssetIds:[]})};
  const result=await tools.execute("studio_director_draft",input,context);expect(result).toMatchObject({status:"completed",result:{reviewOnly:true,applied:false,executed:false,proposal:{baseRevision:"r",operations:[{type:"setBrief",sourceRequest:"优化当前镜头"},{type:"setNodeParams",nodeId:"a",params:{resolution:"720p"}}]}}});expect(JSON.stringify(project)).toBe(before);
  expect(await tools.execute("studio_director_draft",{...input,nodeId:"b"},context)).toMatchObject({status:"failed"});
  expect(await tools.execute("studio_director_draft",input,{...context,selectedNodeId:undefined})).toMatchObject({status:"failed"});
  expect(tools.list().find(t=>t.name==="studio_director_draft")?.parameters).toMatchObject({properties:{shotJson:{maxLength:16000}}});tools.approvals.dispose();
 });
});
