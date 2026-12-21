import {expect,it} from "vitest";
import {needsScriptBody,parseStoryboardAnalysis} from "../videoStudio/storyboardAnalysis";

const shot={duration:2,description:"海岸",framing:"全景",motion:"慢推",analysis:"建立空间关系",source:"灯塔"};
const parse=(shots:unknown)=>parseStoryboardAnalysis(JSON.stringify({analysis:"空间关系",shared:"夜景",shots}),"海边有一座灯塔");

it("accepts a JSON encoded list without inventing shots or bypassing evidence checks",()=>{
  expect(parse(JSON.stringify([shot])).table.rows).toEqual([shot]);
  expect(()=>parse(JSON.stringify([{...shot,source:"旧剧本"}]))).toThrow("引用不在本轮剧本");
  expect(()=>parse([{...shot,duration:0}])).toThrow("第 1 镜的 duration");
});
it.each([[undefined,"未返回镜头列表"],[[],"空镜头列表"],[{},"不是数组"],["[bad","不是数组"]])("diagnoses invalid shots (%#)",(shots,message)=>{
  expect(()=>parse(shots)).toThrow(message as string);
});
it("distinguishes script references from authored input",()=>{
  expect(needsScriptBody("《pacific-rim-gundam.md》 按照剧本内容拆分分镜镜头，生成工作流")).toBe(true);
  expect(needsScriptBody("按剧本生成分镜")).toBe(true);
  expect(needsScriptBody("按照剧本生成分镜：灯塔的光穿过海雾")).toBe(false);
});

it('separates camera directions without losing subject actions or speech',()=>{
 const input={...shot,description:'海岸上，推进器点火，镜头缓慢推近。',motion:'缓慢推近',action:'驾驶员说：“准备。”'};
 const parsed=parse([input]).table.rows[0];
 expect(parsed).toMatchObject({description:'海岸上，推进器点火',motion:'缓慢推近',action:input.action});
 expect(parse([{...shot,description:'镜头前的男孩望向海岸，远处推进器点火。'}]).table.rows[0].description).toBe('镜头前的男孩望向海岸，远处推进器点火。');
});
