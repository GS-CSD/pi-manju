import {afterEach, expect, it, vi} from "vitest";
import {cleanup, fireEvent, render, screen} from "@testing-library/react";
import {ChatScriptDropZone} from "../videoStudio/agents/ChatScriptDropZone";

afterEach(cleanup);
function setup(blocked=false) {
  const onFile=vi.fn(), onError=vi.fn();
  render(<ChatScriptDropZone open blocked={blocked} onFile={onFile} onError={onError}>
    <header>Agent</header><div><p>聊天内容</p></div><textarea aria-label="输入"/>
  </ChatScriptDropZone>);
  return {onFile,onError};
}
const file=new File(["# 剧本"],"剧本.md",{type:"text/markdown"});

it("accepts a file across the entire conversation without opening it in the browser",()=>{
  const {onFile,onError}=setup();
  const dataTransfer={types:["Files"], files:[] as File[],dropEffect:"none"};
  expect(fireEvent.dragEnter(screen.getByText("Agent"),{dataTransfer})).toBe(false);
  expect(screen.getByText("松开上传剧本")).toBeTruthy();
  const message=screen.getByText("聊天内容");
  fireEvent.dragLeave(screen.getByText("Agent"),{relatedTarget:message});
  expect(fireEvent.dragOver(message,{dataTransfer})).toBe(false);
  expect(dataTransfer.dropEffect).toBe("copy");
  dataTransfer.files=[file];
  expect(fireEvent.drop(message,{dataTransfer})).toBe(false);
  expect(screen.queryByText("松开上传剧本")).toBeNull();
  expect(onFile).toHaveBeenCalledOnce(); expect(onFile).toHaveBeenCalledWith(file);
  expect(onError).not.toHaveBeenCalled();
});

it("clears the hover hint on exit and leaves text drops alone",()=>{
  const {onFile,onError}=setup();
  const input=screen.getByLabelText("输入");
  fireEvent.dragOver(input,{dataTransfer:{types:["Files"]}});
  fireEvent.dragLeave(input);
  expect(screen.queryByText("松开上传剧本")).toBeNull();
  const dataTransfer={types:["text/plain"],files:[]};
  expect(fireEvent.dragOver(input,{dataTransfer})).toBe(true);
  expect(fireEvent.drop(input,{dataTransfer})).toBe(true);
  expect(onFile).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it.each([false,true])("does not import multiple documents or interrupt a pending review (blocked=%s)",blocked=>{
  const {onFile,onError}=setup(blocked);
  const dataTransfer={types:["Files"],files:blocked?[file]:[file,file]};
  expect(fireEvent.drop(screen.getByText("Agent"),{dataTransfer})).toBe(false);
  expect(onFile).not.toHaveBeenCalled();
  expect(onError).toHaveBeenCalledWith(expect.stringContaining(blocked?"待审阅":"一份"));
});
