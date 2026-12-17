import { describe, expect, it } from "vitest";
import {
  createEmptyVideoProject,
  VIDEO_PROJECT_REVISION_SCHEMA_VERSION
} from "../videoStudio/model";
import { parseVideoProject, parseVideoProjectRevision } from "../videoStudio/schema";

function validProject() {
  return createEmptyVideoProject({
    id: "project_schema",
    title: "Schema test",
    prompt: "Validate this project",
    createdAt: "2026-07-10T00:00:00.000Z",
    initialRevisionId: "revision_initial"
  });
}

describe("video project schema", () => {
  it("parses a current project without changing it", () => {
    const project = validProject();
    expect(parseVideoProject(project)).toEqual(project);
  });

  it("rejects unknown future schema versions", () => {
    expect(() => parseVideoProject({ ...validProject(), schemaVersion: "jarvis.video-project.v99" })).toThrow(
      "Unsupported video project schema version"
    );
  });

  it("rejects malformed timing and secret-shaped extra fields", () => {
    const project = { ...validProject(), apiKey: "secret" };
    expect(() => parseVideoProject(project)).toThrow();
  });

  it("rejects secret-shaped fields inside flexible parameters", () => {
    const project = validProject();
    project.graph.nodes = [{
      id: "image",
      capabilityId: "image.generate",
      capabilityVersion: "1",
      title: "Image",
      position: { x: 0, y: 0 },
      inputs: {},
      params: { apiKey: "plaintext-secret" },
      approval: "approved",
      status: "draft",
      outputAssetIds: []
    }];

    expect(() => parseVideoProject(project)).toThrow("Secret-shaped field apiKey is not allowed in video project JSON.");
  });

  it("rejects embedded binary asset URIs", () => {
    const project = validProject();
    project.assetIndex.inline = {
      id: "inline",
      kind: "image",
      name: "Inline image",
      uri: "data:image/png;base64,iVBORw0KGgo=",
      provenance: { source: "generated", parentAssetIds: [] },
      createdAt: "2026-07-10T00:00:00.000Z"
    };

    expect(() => parseVideoProject(project)).toThrow("Asset URI must not embed binary data.");
  });

  it("rejects embedded data URIs inside flexible parameters", () => {
    const project = validProject();
    project.graph.nodes = [{
      id: "image",
      capabilityId: "image.generate",
      capabilityVersion: "1",
      title: "Image",
      position: { x: 0, y: 0 },
      inputs: {},
      params: { sourceImage: "data:image/png;base64,iVBORw0KGgo=" },
      approval: "approved",
      status: "draft",
      outputAssetIds: []
    }];

    expect(() => parseVideoProject(project)).toThrow("Embedded data URI is not allowed in video project JSON.");
  });

  it("rejects secret-shaped fields inside revision operations", () => {
    expect(() => parseVideoProjectRevision({
      schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
      id: "r1",
      projectId: "project_schema",
      parentRevision: "r0",
      createdAt: "2026-07-10T00:01:00.000Z",
      operations: [{ type: "setNodeParams", params: { apiKey: "plaintext-secret" } }]
    })).toThrow("Secret-shaped field apiKey is not allowed in video project JSON.");
  });
});
