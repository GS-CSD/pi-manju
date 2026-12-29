import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { VideoStudio } from "../videoStudio/VideoStudio";
import { PROJECT_STORAGE_KEY, readProjectHistory, rememberProject } from "../videoStudio/projects/projectHistory";
import * as projectArchives from "../videoStudio/projects/projectArchive";
import * as localAssets from "../videoStudio/localAssetStore";
vi.mock("@xyflow/react", () => ({
  Background: () => null, BackgroundVariant: { Dots: "dots" }, Handle: () => null, MarkerType: { ArrowClosed: "arrowclosed" }, MiniMap: () => null, Position: { Left: "left", Right: "right" },
  ReactFlow: ({ nodes, children, onNodeClick }: { nodes: { id: string; data: { title: string } }[]; children?: React.ReactNode; onNodeClick?(event: React.MouseEvent, node: unknown): void }) => <div data-testid="history-canvas">{nodes.map(node => <button key={node.id} type="button" onClick={event => onNodeClick?.(event, node)}>{node.data.title}</button>)}{children}</div>
}));
const NOW = "2026-09-15T00:00:00Z";
const project = (id: string, title: string) => createEmptyVideoProject({ id, title, prompt: "test", createdAt: NOW, initialRevisionId: "r" });
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });
function bridge() {
  return { listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), listJobs: vi.fn().mockResolvedValue([]), submitNode: vi.fn(), resumeNode: vi.fn(), getJob: vi.fn().mockResolvedValue(undefined), pollJob: vi.fn() };
}
describe("legacy project recovery through the current workspace", () => {
  it("opens the project center without restoring the retired history or fetching examples", async () => {
    const fetch = vi.spyOn(globalThis, "fetch"), service = bridge();
    await act(async () => { render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>); });
    expect(screen.queryByRole('button',{name:'历史记录'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'项目中心'}));
    await screen.findByRole('main',{name:'项目中心'});
    expect(fetch).not.toHaveBeenCalled();expect(service.submitNode).not.toHaveBeenCalled();
    expect(readProjectHistory(localStorage).some(item=>item.id.startsWith('library_'))).toBe(false);
  });
  it("restores a legacy local project without losing paused task IDs or replaying them", async () => {
    const old=project('old','History');old.graph.nodes.push({id:'node',capabilityId:'image.generate',capabilityVersion:'1',title:'Paused task',inputs:{},params:{prompt:'Image'},position:{x:0,y:0},approval:'approved',status:'paused',jobId:'original-job',outputAssetIds:[]});
    localStorage.setItem(PROJECT_STORAGE_KEY,JSON.stringify(old));rememberProject(localStorage,project('current','Current'));
    const service=bridge();render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>);
    await screen.findByRole('button',{name:'Paused task'});
    await waitFor(()=>expect(JSON.parse(localStorage.getItem(PROJECT_STORAGE_KEY)!).graph.nodes[0]).toMatchObject({jobId:'original-job',status:'paused',approval:'approved'}));
    expect(readProjectHistory(localStorage).some(item=>item.id==='current')).toBe(true);
    expect(service.submitNode).not.toHaveBeenCalled();expect(service.resumeNode).not.toHaveBeenCalled();
  });
  it("does not import example archives or write their media on project-center entry", async () => {
    const parse=vi.spyOn(projectArchives,'importProjectArchive'), save=vi.spyOn(localAssets,'saveLocalAssetFiles');
    const fetch=vi.spyOn(globalThis,'fetch');render(<VideoStudio askAi={vi.fn()} providerBridge={bridge() as unknown as VideoStudioBridge}/>);
    fireEvent.click(screen.getByRole('button',{name:'项目中心'}));await screen.findByRole('main',{name:'项目中心'});
    expect(screen.queryByText('导入《异兽迷城》示例')).toBeNull();expect(fetch).not.toHaveBeenCalled();expect(parse).not.toHaveBeenCalled();expect(save).not.toHaveBeenCalled();
  });
  it("leaves the project center without deleting legacy snapshots or starting model work", async () => {
    const old=project('history','History');rememberProject(localStorage,old);const exit=vi.fn(),ask=vi.fn(),service=bridge();
    await act(async()=>{render(<VideoStudio initialProjectCenter onExit={exit} askAi={ask} providerBridge={service as unknown as VideoStudioBridge}/>);});
    fireEvent.click(screen.getByRole('button',{name:'返回启动器'}));expect(exit).toHaveBeenCalledOnce();
    expect(readProjectHistory(localStorage).find(p=>p.id===old.id)).toEqual(old);expect(ask).not.toHaveBeenCalled();expect(service.submitNode).not.toHaveBeenCalled();
  });
  it("does not attach a different job on the same video node after reopening",async()=>{
    const old=project('old','History');
    old.graph.nodes.push({id:'node',capabilityId:'video.generate',capabilityVersion:'1',title:'Video',inputs:{},params:{prompt:'Video'},
      position:{x:0,y:0},approval:'approved',status:'failed',jobId:'original',outputAssetIds:[]});
    localStorage.setItem(PROJECT_STORAGE_KEY,JSON.stringify(old));
    const service=bridge();
    service.getJob.mockResolvedValue({id:'foreign',projectId:'old',nodeId:'node',status:'running',outputs:[]});
    await act(async()=>{render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>);});
    expect(service.getJob).toHaveBeenCalledWith('original');
    expect(JSON.parse(localStorage.getItem(PROJECT_STORAGE_KEY)!).graph.nodes[0].jobId).toBe('original');
    expect(service.submitNode).not.toHaveBeenCalled();
    expect(service.pollJob).not.toHaveBeenCalled();
  });
  it("only queries a recovered retry task until the user explicitly resumes the original job", async () => {
    vi.useFakeTimers();const old=project('old','History');
    old.graph.nodes.push({id:'node',capabilityId:'image.generate',capabilityVersion:'1',title:'Retry task',inputs:{},params:{prompt:'Image'},position:{x:0,y:0},providerBinding:{connectionId:'relay',modelId:'image-model',operationId:'image.generate'},approval:'approved',status:'retrying',jobId:'original-job',outputAssetIds:[]});
    localStorage.setItem(PROJECT_STORAGE_KEY,JSON.stringify(old));
    const service=bridge(),job={id:'original-job',projectId:'old',nodeId:'node',connectionId:'relay',modelId:'image-model',operationId:'image.generate',capabilityId:'image.generate',status:'retrying',createdAt:NOW,updatedAt:NOW,outputs:[],attempts:1,retryCount:1,requestSummary:{bodyFields:[]}};
    service.getJob.mockResolvedValue(job);service.resumeNode.mockResolvedValue({...job,status:'running'});
    render(<VideoStudio askAi={vi.fn()} providerBridge={service as unknown as VideoStudioBridge}/>);
    await act(async()=>{await vi.advanceTimersByTimeAsync(3500);});
    expect(service.getJob).toHaveBeenCalledWith('original-job');expect(service.resumeNode).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByTestId('history-canvas')).getByRole('button',{name:'Retry task'}));
    await act(async()=>{fireEvent.click(screen.getByText('批准继续原任务（可能产生费用）'));});
    expect(service.resumeNode).toHaveBeenCalledOnce();expect(service.resumeNode.mock.calls[0][0]).toMatchObject({jobId:'original-job',nodeId:'node'});expect(service.submitNode).not.toHaveBeenCalled();
  });
});
