import { describe, expect, it } from "vitest";
import { loadShotQualityPreference, saveShotQualityPreference } from "../videoStudio/shotQualityPreferences";

describe("shot quality preferences", () => {
  it("stores opt-in and result by project and shot without sharing between projects", () => {
    const storage = window.localStorage;
    const saved = saveShotQualityPreference(storage, "p1", "shot1", { enabled: true, connectionId: "deepseek", modelId: "deepseek-flash",
      result: { summary: "服装一致", issues: [] }, resultAssetId: "video1", analyzedAt: "2026-11-15T10:00:00.000Z" });
    expect(saved).toBe(true);
    expect(loadShotQualityPreference(storage, "p1", "shot1")).toMatchObject({ enabled: true, modelId: "deepseek-flash", resultAssetId: "video1" });
    expect(loadShotQualityPreference(storage, "p2", "shot1")).toEqual({ enabled: false });
  });
  it("ignores damaged preference data and handles unavailable storage", () => {
    const storage = window.localStorage; storage.setItem("jarvis.videoStudio.shotQuality.v1", "broken");
    expect(loadShotQualityPreference(storage, "p", "shot")).toEqual({ enabled: false });
    const denied = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    expect(loadShotQualityPreference(denied, "p", "shot")).toEqual({ enabled: false });
    expect(saveShotQualityPreference(denied, "p", "shot", { enabled: true })).toBe(false);
  });
});
