import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { HISTORY_KEY, PROJECT_STORAGE_KEY } from "../videoStudio/projects/projectHistory";
import { useProjectPersistence } from "../videoStudio/projects/useProjectPersistence";
const project = (title: string) => createEmptyVideoProject({ id: "p", title, prompt: "test", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });
describe("debounced project persistence", () => {
  it("coalesces edits and writes only the newest state", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem");
    const { rerender } = renderHook(({ value }) => useProjectPersistence(value), { initialProps: { value: project("first") } });
    rerender({ value: project("second") }); rerender({ value: project("latest") });
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    expect(JSON.parse(localStorage.getItem(PROJECT_STORAGE_KEY)!).title).toBe("latest");
    expect(spy.mock.calls.filter(([key]) => key === HISTORY_KEY)).toHaveLength(1);
  });
  it("flushes immediately on explicit save and does not rewrite unchanged history", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() => useProjectPersistence(project("saved")));
    act(() => { expect(result.current.saveNow()).toBe(true); });
    const calls = spy.mock.calls.length;
    act(() => { result.current.saveNow(); vi.advanceTimersByTime(600); });
    expect(spy.mock.calls.length).toBe(calls);
  });
  it("flushes the latest edit on unmount, not the initial captured project", () => {
    const { rerender, unmount } = renderHook(({ value }) => useProjectPersistence(value), { initialProps: { value: project("first") } });
    rerender({ value: project("last") }); unmount();
    expect(JSON.parse(localStorage.getItem(PROJECT_STORAGE_KEY)!).title).toBe("last");
  });
  it("reports failures and protects against leaving without a successful save", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("quota"); });
    const { result } = renderHook(() => useProjectPersistence(project("unsaved")));
    act(() => { expect(result.current.saveNow()).toBe(false); });
    expect(result.current.projectSaveError).toContain("内存");
    expect(result.current.historySaveError).toContain("失败");
    const event = new Event("beforeunload", { cancelable: true });
    act(() => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });
  it("does not overwrite an unprotected damaged current record", () => {
    localStorage.setItem(PROJECT_STORAGE_KEY, "damaged");
    const { result } = renderHook(() => useProjectPersistence(project("recovered"), false));
    act(() => { expect(result.current.saveNow()).toBe(false); });
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBe("damaged");
  });
});
