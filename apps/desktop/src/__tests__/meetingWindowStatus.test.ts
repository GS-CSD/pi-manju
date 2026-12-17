import { describe, expect, it, vi } from "vitest";
import { scanMeetingWindowStatusWithRunner } from "../meetingWindowStatus";

describe("meeting window status scanner", () => {
  it("detects an active Feishu meeting window from PowerShell JSON", async () => {
    const runTerminalCommand = vi.fn().mockResolvedValue({
      ok: true,
      command: "scan windows",
      cwd: "C:/workspace",
      stdout: JSON.stringify([
        {
          ProcessName: "Feishu",
          MainWindowTitle: "Product weekly - Feishu Meeting",
          Id: 1001
        }
      ]),
      stderr: "",
      durationMs: 10
    });

    const result = await scanMeetingWindowStatusWithRunner(
      {
        platform: "feishu_meeting",
        meetingId: "vc_123",
        joinUrl: "https://meet.feishu.cn/s/abc"
      },
      runTerminalCommand
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe("in_meeting");
    expect(result.activeWindow?.title).toBe("Product weekly - Feishu Meeting");
    expect(result.signals).toContain("platform_window");
    expect(result.message).toContain("Meeting window detected");
  });

  it("classifies waiting room, rejected, and muted signals from matching windows", async () => {
    const runTerminalCommand = vi.fn().mockResolvedValue({
      ok: true,
      command: "scan windows",
      cwd: "C:/workspace",
      stdout: JSON.stringify([
        {
          ProcessName: "Feishu",
          MainWindowTitle: "Waiting room - muted - host rejected - Feishu Meeting",
          Id: 1002
        }
      ]),
      stderr: "",
      durationMs: 10
    });

    const result = await scanMeetingWindowStatusWithRunner(
      {
        platform: "feishu_meeting",
        meetingId: "vc_123"
      },
      runTerminalCommand
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("rejected");
    expect(result.muted).toBe(true);
    expect(result.signals).toEqual(expect.arrayContaining(["waiting_room", "rejected", "muted"]));
  });
});
