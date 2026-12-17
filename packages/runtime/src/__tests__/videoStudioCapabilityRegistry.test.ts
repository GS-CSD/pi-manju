import { describe, expect, it } from "vitest";
import { createVideoStudioCapabilityRegistry } from "../videoStudio/capabilityRegistry";

describe("video studio capability registry", () => {
  it("registers typed media built-ins", () => {
    const registry = createVideoStudioCapabilityRegistry();
    expect(registry.list().map(item => item.definition.id)).toContain("image.generate");
    expect(registry.get("image.generate")?.outputPorts).toContainEqual({
      id: "image", assetKinds: ["image"], multiple: true
    });
    expect(registry.get("image.generate")?.providerOperation).toBe("image.generate");
    expect(registry.isExecutable("image.generate")).toBe(true);
    expect(registry.asValidationMap().has("image.generate@1")).toBe(true);
  });

  it("keeps custom proposals inactive until explicit approval", () => {
    const registry = createVideoStudioCapabilityRegistry();
    const proposal = registry.propose({
      id: "custom.background.remove",
      version: "1",
      title: "Background remove",
      inputPorts: [{ id: "image", assetKinds: ["image"], required: true }],
      outputPorts: [{ id: "image", assetKinds: ["image"] }],
      permissions: ["provider.image"],
      risk: "medium",
      providerOperation: "image.background.remove"
    }, "2026-07-10T00:00:00.000Z");
    expect(proposal.status).toBe("draft");
    expect(registry.isExecutable("custom.background.remove")).toBe(false);
    const approved = registry.approve(
      "custom.background.remove", "1", "user", "2026-07-10T00:01:00.000Z"
    );
    expect(approved.approval).toEqual({
      approver: "user", approvedAt: "2026-07-10T00:01:00.000Z"
    });
    expect(registry.isExecutable("custom.background.remove")).toBe(true);
  });

  it("rejects duplicates, executable input, code fields, and missing provider operations", () => {
    const registry = createVideoStudioCapabilityRegistry();
    const base = {
      id: "custom.remote",
      version: "1",
      title: "Remote",
      inputPorts: [],
      outputPorts: [],
      permissions: ["provider.remote"],
      risk: "high" as const
    };
    expect(() => registry.propose(base, "2026-07-10T00:00:00.000Z"))
      .toThrow("requires a providerOperation");
    expect(() => registry.propose({
      ...base, providerOperation: "remote.run", executable: true
    } as never, "2026-07-10T00:00:00.000Z")).toThrow();
    expect(() => registry.propose({
      ...base, id: "custom.code", providerOperation: "remote.run", javascript: "eval(1)"
    } as never, "2026-07-10T00:00:00.000Z")).toThrow();
    expect(() => registry.propose({
      ...base, id: "image.generate", providerOperation: "remote.run"
    }, "2026-07-10T00:00:00.000Z")).toThrow("already registered");
  });

  it("returns clones so callers cannot activate or rewrite registry state", () => {
    const registry = createVideoStudioCapabilityRegistry();
    const image = registry.get("image.generate");
    if (!image) throw new Error("missing image capability");
    image.title = "mutated";
    expect(registry.get("image.generate")?.title).not.toBe("mutated");
  });

  it("does not accept pre-approved custom seed definitions", () => {
    expect(() => createVideoStudioCapabilityRegistry([{
      id: "custom.seed",
      version: "1",
      title: "Seed",
      inputPorts: [],
      outputPorts: [],
      permissions: [],
      risk: "low"
    }] as never)).toThrow("Custom capabilities must be proposed and approved explicitly.");
  });
});
