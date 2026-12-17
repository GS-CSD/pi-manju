// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, enableProduction, productionGates, reviewProductionStage } from "@jarvis/runtime/videoStudio/browser";
import { exportProjectArchive, importProjectArchive } from "../videoStudio/projects/projectArchive";

describe("portable production checkpoint", () => {
  it("retains the delivery promise and audit trail without granting approval to an imported project", async () => {
    const now = "2026-01-01T00:00:00.000Z";
    let project = enableProduction(createEmptyVideoProject({ id: "managed", title: "Managed", prompt: "Product ad", createdAt: now, initialRevisionId: "initial" }));
    project.budget.limitCents = 0;
    project = reviewProductionStage(project, "brief", "approved", now, "Reviewed");
    expect(productionGates(project)[0].approved).toBe(true);
    const controller = new AbortController();
    const archive = await exportProjectArchive(project, controller.signal, () => {});
    const imported = await importProjectArchive(new Uint8Array(await archive.arrayBuffer()), controller.signal);
    expect(imported.project.id).not.toBe(project.id);
    expect(imported.project.production?.motionRequired).toBe(true);
    expect(imported.project.production?.reviews[0].note).toBe("Reviewed");
    expect(productionGates(imported.project)[0].approved).toBe(false);
  });
});
