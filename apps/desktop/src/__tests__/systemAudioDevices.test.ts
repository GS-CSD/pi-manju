import { describe, expect, it, vi } from "vitest";
import { scanSystemAudioDevicesWithRunner } from "../systemAudioDevices";

describe("system audio device scanner", () => {
  it("detects matching virtual input and output devices from PowerShell JSON", async () => {
    const runTerminalCommand = vi.fn().mockResolvedValue({
      ok: true,
      command: "scan audio",
      cwd: "C:/workspace",
      stdout: JSON.stringify([
        {
          Name: "Jarvis Virtual Mic",
          PNPClass: "AudioEndpoint",
          Status: "OK"
        },
        {
          Name: "Jarvis Virtual Speaker",
          PNPClass: "AudioEndpoint",
          Status: "OK"
        }
      ]),
      stderr: "",
      durationMs: 12
    });

    const result = await scanSystemAudioDevicesWithRunner(
      {
        inputDeviceId: "jarvis_virtual_input",
        inputLabel: "Jarvis Virtual Mic",
        outputDeviceId: "jarvis_virtual_output",
        outputLabel: "Jarvis Virtual Speaker"
      },
      runTerminalCommand
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe("detected");
    expect(result.matchedInput?.id).toBe("jarvis_virtual_input");
    expect(result.matchedOutput?.id).toBe("jarvis_virtual_output");
    expect(result.devices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "input", label: "Jarvis Virtual Mic", virtual: true, matched: true }),
        expect.objectContaining({ kind: "output", label: "Jarvis Virtual Speaker", virtual: true, matched: true })
      ])
    );
  });

  it("reports missing devices without marking the scan as failed", async () => {
    const runTerminalCommand = vi.fn().mockResolvedValue({
      ok: true,
      command: "scan audio",
      cwd: "C:/workspace",
      stdout: JSON.stringify([
        {
          Name: "Laptop Speakers",
          PNPClass: "AudioEndpoint",
          Status: "OK"
        }
      ]),
      stderr: "",
      durationMs: 8
    });

    const result = await scanSystemAudioDevicesWithRunner(
      {
        inputDeviceId: "jarvis_virtual_input",
        inputLabel: "Jarvis Virtual Mic",
        outputDeviceId: "jarvis_virtual_output",
        outputLabel: "Jarvis Virtual Speaker"
      },
      runTerminalCommand
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe("missing");
    expect(result.missing).toEqual(["input", "output"]);
    expect(result.message).toContain("Missing system audio devices");
  });
});
