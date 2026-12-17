import { describe, expect, it } from "vitest";
import { extractArtifacts } from "../renderer/agentStrategy";
import type { ToolContext } from "../llm";

describe("agent workspace artifact extraction", () => {
  it("extracts model-designed workflow graphs from structured tool result data", () => {
    const result = {
      ok: true,
      workflow: {
        id: "agent_workflow_1",
        title: "Coffee launch workflow",
        goal: {
          prompt: "coffee product ad",
          durationSeconds: 12,
          aspectRatio: "16:9",
          maxAttempts: 2,
          budgetCents: 200
        },
        nodes: [
          {
            id: "brief_intake",
            title: "Brief intake",
            kind: "analysis",
            detail: "Extract the target audience and launch angle.",
            metadata: {
              order: 1
            }
          },
          {
            id: "visual_research",
            title: "Visual research",
            kind: "research",
            detail: "Pick references for the product mood."
          },
          {
            id: "prompt_pack",
            title: "Prompt pack",
            kind: "generation",
            detail: "Create prompts for the selected model stack."
          },
          {
            id: "publish_package",
            title: "Publish package",
            kind: "delivery",
            detail: "Return assets, captions, and metadata."
          }
        ],
        edges: [
          { from: "brief_intake", to: "visual_research" },
          { from: "brief_intake", to: "prompt_pack" },
          { from: "visual_research", to: "prompt_pack" },
          { from: "prompt_pack", to: "publish_package" }
        ]
      },
      wan: {
        family: "Wan2.2",
        task: "t2v-A14B",
        model: "Wan2.2-T2V-A14B",
        size: "1280*720",
        inputs: {
          prompt: "coffee product ad"
        },
        promptExtend: {
          enabled: true
        },
        inference: {
          offload_model: true,
          sample_steps: 40
        },
        commandPreview: "python generate.py --task t2v-A14B --size 1280*720 --prompt \"coffee product ad\"",
        missingInputs: [],
        rationale: "Text-only request fits Wan2.2 text-to-video."
      },
      attempts: [
        {
          attempt: 1,
          stage: "prompt_pack",
          status: "passed",
          qualityScore: 0.92
        }
      ],
      artifacts: [
        {
          id: "prompt_pack_json",
          kind: "text",
          url: "memory://agent_workflow_1/prompt-pack.json"
        }
      ],
      totalCostCents: 0,
      stopReason: "completed"
    };
    const toolResults: Array<ToolContext & { data?: unknown }> = [
      {
        label: "ask_model completed",
        content: "Structured output was too large for the display text.",
        data: result
      }
    ];

    const artifacts = extractArtifacts("Structured workflow generated.", toolResults);

    const workflow = artifacts.find(artifact => artifact.kind === "workflow")?.workflow;
    expect(workflow?.nodes.map(node => node.id)).toEqual(["brief_intake", "visual_research", "prompt_pack", "publish_package"]);
    expect(workflow?.edges).toEqual([
      { from: "brief_intake", to: "visual_research" },
      { from: "brief_intake", to: "prompt_pack" },
      { from: "visual_research", to: "prompt_pack" },
      { from: "prompt_pack", to: "publish_package" }
    ]);
    expect(workflow).toMatchObject({
      id: "agent_workflow_1",
      stopReason: "completed",
      totalCostCents: 0,
      attempts: [
        expect.objectContaining({
          stage: "prompt_pack",
          status: "passed"
        })
      ],
      artifacts: [
        expect.objectContaining({
          kind: "text"
        })
      ],
      wan: expect.objectContaining({
        family: "Wan2.2",
        task: "t2v-A14B",
        model: "Wan2.2-T2V-A14B",
        size: "1280*720",
        commandPreview: expect.stringContaining("generate.py")
      })
    });
    expect(workflow?.wan?.inputs).toEqual({ prompt: "coffee product ad" });
    expect(workflow?.wan?.inference).toEqual({ offload_model: true, sample_steps: 40 });
  });

  it("does not synthesize workflow nodes from legacy media plan fields", () => {
    const toolResults: Array<ToolContext & { data?: unknown }> = [
      {
        label: "ask_model completed",
        content: "Structured output was too large for the display text.",
        data: {
          plan: {
            id: "legacy_media_plan",
            script: "old script",
            shots: [{ id: "shot_1", description: "old shot" }],
            template: "old template"
          }
        }
      }
    ];

    const artifacts = extractArtifacts("Structured workflow generated.", toolResults);

    expect(artifacts.find(artifact => artifact.kind === "workflow")).toBeUndefined();
  });
});
