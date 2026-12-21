import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { useStudioChatHistory } from "../videoStudio/agents/useStudioChatHistory";
import type { StudioChatPage } from "../../projectDatabase";
afterEach(cleanup);
const msg = (id: string, sequence = 1) => ({ id, text: id, role: "assistant" as const, sequence, createdAt: "2026-09-15T00:00:00Z" });
const page = (id: string): StudioChatPage => ({ messages: [msg(id)], hasMore: false });
const bridge = (load = vi.fn().mockResolvedValue(page("stored")), append = vi.fn().mockResolvedValue(undefined)) => ({ loadStudioChat: load, appendStudioChat: append } as unknown as VideoStudioBridge);
describe("database chat hydration", () => {
  it("restores history without resaving stored rows or automatically asking Pi", async () => {
    const b = bridge(); const { result } = renderHook(() => useStudioChatHistory(b, "project", true));
    expect(result.current.ready).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.messages.map(m => m.id)).toEqual(["stored"]); expect(b.appendStudioChat).not.toHaveBeenCalled();
    act(() => result.current.setMessages(previous => [...previous, { id: "new", role: "user", text: "hello" }]));
    await waitFor(() => expect(b.appendStudioChat).toHaveBeenCalledWith({ projectId: "project", messages: [{ id: "new", role: "user", text: "hello" }] }));
    await act(async () => { expect(await result.current.flush()).toBe(true); });
    expect(b.appendStudioChat).toHaveBeenCalledOnce();
  });
  it("ignores a late hydration from a previously selected project", async () => {
    let finish!: (page: StudioChatPage) => void;
    const load = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(page("b-stored"));
    const b = bridge(load); const { result, rerender } = renderHook(({ id }) => useStudioChatHistory(b, id, true), { initialProps: { id: "a" } });
    rerender({ id: "b" }); await waitFor(() => expect(result.current.messages[0].id).toBe("b-stored"));
    await act(async () => finish(page("a-stored")));
    expect(result.current.messages[0].id).toBe("b-stored"); expect(b.appendStudioChat).not.toHaveBeenCalled();
  });
  it("keeps failed writes visible and blocks flush until retry succeeds", async () => {
    const append = vi.fn().mockRejectedValue(new Error("disk full")); const b = bridge(undefined, append);
    const { result } = renderHook(() => useStudioChatHistory(b, "a", true)); await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.setMessages(previous => [...previous, { id: "unsaved", role: "user", text: "keep me" }]));
    await waitFor(() => expect(result.current.error).toMatch(/未能保存/));
    expect(result.current.messages.at(-1)?.text).toBe("keep me");
    await act(async () => { expect(await result.current.flush()).toBe(false); });
    append.mockResolvedValue(undefined);
    act(() => result.current.retry()); await waitFor(() => expect(result.current.error).toBe(""));
    await act(async () => { expect(await result.current.flush()).toBe(true); });
  });
  it("refuses to treat a read failure as empty history and supports explicit retry", async () => {
    const load = vi.fn().mockRejectedValue(new Error("database unavailable")); const b = bridge(load);
    const { result } = renderHook(() => useStudioChatHistory(b, "a", true));
    await waitFor(() => expect(result.current.error).toMatch(/读取失败/)); expect(result.current.ready).toBe(false); expect(b.appendStudioChat).not.toHaveBeenCalled();
    load.mockResolvedValue(page("recovered")); act(() => result.current.retry());
    await waitFor(() => expect(result.current.ready).toBe(true)); expect(result.current.messages[0].text).toBe("recovered");
  });
  it("loads older pages without persisting them again", async () => {
    const load = vi.fn().mockResolvedValueOnce({ messages: [msg("recent", 2)], hasMore: true, nextBefore: 2 }).mockResolvedValueOnce(page("old")); const b = bridge(load);
    const { result } = renderHook(() => useStudioChatHistory(b, "a", true)); await waitFor(() => expect(result.current.ready).toBe(true));
    await act(async () => result.current.loadOlder());
    expect(result.current.messages.map(m => m.id)).toEqual(["old", "recent"]); expect(b.appendStudioChat).not.toHaveBeenCalled();
    expect(load).toHaveBeenLastCalledWith({ projectId: "a", before: 2 });
  });
  it("preserves legacy in-memory behavior when the bridge is not connected", () => {
    const { result } = renderHook(() => useStudioChatHistory(undefined, "a", true));
    expect(result.current.ready).toBe(true); expect(result.current.enabled).toBe(false);
    act(() => result.current.setMessages(previous => [...previous, { id: "new", text: "legacy", role: "user" }]));
    expect(result.current.messages.at(-1)?.text).toBe("legacy");
  });
});

it("isolates unsaved in-memory threads and ignores callbacks from the previous one",()=>{
  const {result}=renderHook(()=>useStudioChatHistory(undefined,"test",true));
  const add=result.current.setMessages;
  act(()=>add([{id:"one",role:"user",text:"原始对话"}]));
  act(()=>{expect(result.current.switchConversation("chat_two")).toBe(true);});
  act(()=>add([msg("late")]));
  expect(result.current.messages.map(m=>m.id)).toEqual(["studio_welcome"]);
  act(()=>result.current.setMessages([{id:"two",role:"user",text:"新问题"}]));
  act(()=>{expect(result.current.switchConversation("")).toBe(true);});
  expect(result.current.messages.map(m=>m.id)).toEqual(["one"]);
  expect(result.current.conversations.map(c=>c.title)).toEqual(["新问题","原始对话"]);
});
