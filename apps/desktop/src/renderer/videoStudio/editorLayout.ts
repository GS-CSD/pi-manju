export type StudioWorkspaceMode = "editing" | "canvas";
export type EditorLayout = { mode: StudioWorkspaceMode; libraryWidth: number; sidebarWidth: number; timelineHeight: number };
export const EDITOR_LAYOUT_KEY = "jarvis.video-studio.editor-layout.v1";
export const EDITOR_PANEL_LIMITS = { libraryWidth: [200, 380], sidebarWidth: [280, 440], timelineHeight: [160, 480] } as const;
export type EditorPanelSize = keyof typeof EDITOR_PANEL_LIMITS;

export function clampEditorSize(key: EditorPanelSize, value: number): number {
  const [min, max] = EDITOR_PANEL_LIMITS[key];
  return Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : min;
}

export function readEditorLayout(storage: Pick<Storage, "getItem"> | undefined, hasTimeline: boolean): EditorLayout {
  const defaults: EditorLayout = { mode: hasTimeline ? "editing" : "canvas", libraryWidth: 248, sidebarWidth: 328, timelineHeight: 260 };
  try {
    const saved: unknown = JSON.parse(storage?.getItem(EDITOR_LAYOUT_KEY) ?? "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return defaults;
    const record = saved as Record<string, unknown>;
    const result = { ...defaults };
    if (record.mode === "editing" || record.mode === "canvas") result.mode = record.mode;
    for (const key of Object.keys(EDITOR_PANEL_LIMITS) as EditorPanelSize[]) {
      if (typeof record[key] === "number" && Number.isFinite(record[key])) result[key] = clampEditorSize(key, record[key] as number);
    }
    return result;
  } catch { return defaults; }
}

export function hasSavedEditorMode(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(EDITOR_LAYOUT_KEY) ?? "null");
    return Boolean(saved && typeof saved === "object" && !Array.isArray(saved) && ["editing", "canvas"].includes((saved as Record<string, unknown>).mode as string));
  } catch { return false; }
}

export function saveEditorLayout(storage: Pick<Storage, "setItem"> | undefined, layout: EditorLayout, persistMode = true): void {
  const { mode: _mode, ...sizes } = layout;
  try { storage?.setItem(EDITOR_LAYOUT_KEY, JSON.stringify(persistMode ? layout : sizes)); } catch { /* View-only preferences must not block editing. */ }
}
