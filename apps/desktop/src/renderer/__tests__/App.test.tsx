import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, discoverModelsThroughBridge } from "../App";
const mock = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("../videoStudio/VideoStudio", () => ({ VideoStudio: (props: any) => <main aria-label="AI Video Studio test workspace" data-project-center={props.initialProjectCenter}><button onClick={props.onExit}>返回首页</button><button onClick={() => void props.askAi({message:"test",locale:"zh"})}>显式请求</button><span>{props.providerBridge ? "网页桥可用" : "无网页桥"}</span></main> }));
afterEach(() => { cleanup(); delete window.jarvis; localStorage.clear(); vi.restoreAllMocks(); mock.ask.mockReset(); });
describe("web-only application entry", () => {
  it("starts at the creative homepage, not the retired General Agent entry", () => {
    mock.ask.mockResolvedValue({text:"OK",configured:true});window.jarvis={askAi:mock.ask};render(<App/>);
    expect(screen.getByRole("button",{name:"进入项目中心"})).toBeInTheDocument();expect(screen.queryByRole("button",{name:"General Agent"})).not.toBeInTheDocument();expect(mock.ask).not.toHaveBeenCalled();
  });
  it("enters the original Studio and returns without calling a model", () => {
    window.jarvis={askAi:mock.ask};render(<App/>);fireEvent.click(screen.getByRole("button",{name:"进入项目中心"}));expect(screen.getByRole("main",{name:"AI Video Studio test workspace"})).toHaveAttribute("data-project-center","true");fireEvent.click(screen.getByText("返回首页"));expect(screen.getByRole("button",{name:"进入项目中心"})).toBeInTheDocument();expect(mock.ask).not.toHaveBeenCalled();
  });
  it("calls the configured bridge only after explicit user action", async () => {
    mock.ask.mockResolvedValue({text:"OK",configured:true});window.jarvis={askAi:mock.ask};render(<App/>);fireEvent.click(screen.getByRole("button",{name:"进入项目中心"}));fireEvent.click(screen.getByText("显式请求"));await waitFor(()=>expect(mock.ask).toHaveBeenCalledTimes(1));
  });
  it("keeps actual model-discovery bridge validation", async () => {
    const discoverModels=vi.fn().mockResolvedValue([{id:"test-model",name:"Test"}]);window.jarvis={discoverModels};const result=await discoverModelsThroughBridge({baseUrl:"https://example.invalid/v1"});expect(result[0].id).toBe("test-model");expect(discoverModels).toHaveBeenCalledTimes(1);
  });
});
