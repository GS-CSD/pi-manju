import { describe, expect, it } from "vitest";
import { clampEditorSize, EDITOR_LAYOUT_KEY, hasSavedEditorMode, readEditorLayout, saveEditorLayout } from "../videoStudio/editorLayout";

describe("view-only editor layout", () => {
  it("starts timeline projects in editing and empty projects in node creation", () => {
    expect(readEditorLayout(undefined, true).mode).toBe("editing");
    expect(readEditorLayout(undefined, false).mode).toBe("canvas");
  });
  it.each(["broken", "[]", "null", '"editing"'])("ignores malformed saved layout %s", raw => {
    expect(readEditorLayout({ getItem: () => raw }, true)).toEqual(readEditorLayout(undefined, true));
  });
  it("accepts only known modes and finite bounded numeric sizes", () => {
    const layout = readEditorLayout({ getItem: () => JSON.stringify({ mode: "arbitrary", libraryWidth: -100, sidebarWidth: 9000, timelineHeight: "400", token: "ignored" }) }, true);
    expect(layout).toEqual({ mode: "editing", libraryWidth: 200, sidebarWidth: 440, timelineHeight: 260 });
    expect(clampEditorSize("timelineHeight", Infinity)).toBe(160);
    expect(clampEditorSize("libraryWidth", 248.8)).toBe(249);
  });
  it("does not persist automatic startup mode ahead of asynchronous database hydration", () => {
    let raw = ""; const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    saveEditorLayout(storage, readEditorLayout(undefined, false), false);
    expect(hasSavedEditorMode(storage)).toBe(false); expect(readEditorLayout(storage, true).mode).toBe("editing");
    saveEditorLayout(storage, { ...readEditorLayout(storage, true), mode: "canvas" });
    expect(hasSavedEditorMode(storage)).toBe(true); expect(readEditorLayout(storage, true).mode).toBe("canvas");
  });
  it("restores an explicit node-mode preference even when a timeline exists", () => {
    expect(readEditorLayout({ getItem: () => '{"mode":"canvas"}' }, true).mode).toBe("canvas");
  });
  it("uses a separate key, writes no project data and tolerates blocked storage", () => {
    const writes: [string, string][] = [];
    const layout = readEditorLayout(undefined, true);
    saveEditorLayout({ setItem: (key, value) => { writes.push([key, value]); } }, layout);
    expect(writes).toEqual([[EDITOR_LAYOUT_KEY, JSON.stringify(layout)]]);
    expect(() => saveEditorLayout({ setItem: () => { throw Error("quota"); } }, layout)).not.toThrow();
    expect(readEditorLayout({ getItem: () => { throw Error("denied"); } }, false)).toEqual(readEditorLayout(undefined, false));
  });
});
