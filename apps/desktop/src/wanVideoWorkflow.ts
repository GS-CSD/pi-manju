export type WanVideoTask = "t2v-A14B" | "i2v-A14B" | "ti2v-5B" | "s2v-14B" | "animate-14B";

type WanRequirementLike = {
  prompt: string;
  durationSeconds?: number;
  aspectRatio?: "16:9" | "9:16" | "1:1";
  style?: string;
  maxAttempts?: number;
  budgetCents?: number;
  wanTaskHint?: WanVideoTask;
};

const WAN_TASKS: WanVideoTask[] = ["t2v-A14B", "i2v-A14B", "ti2v-5B", "s2v-14B", "animate-14B"];

const WAN_TASK_GUIDE: Record<WanVideoTask, string> = {
  "t2v-A14B": "Text-to-video from a prompt; use when no reference image/audio/character motion source is required.",
  "i2v-A14B": "Image-to-video from a reference image plus optional prompt; output aspect follows the input image.",
  "ti2v-5B": "Hybrid text-image-to-video 5B model; efficient 720P path that can run as text-only or image-conditioned.",
  "s2v-14B": "Speech-to-video with reference image, audio or TTS text, and optional pose video.",
  "animate-14B": "Character animation or replacement from preprocessed source video and character/reference assets."
};

const WAN_TASK_MODEL: Record<WanVideoTask, string> = {
  "t2v-A14B": "Wan2.2-T2V-A14B",
  "i2v-A14B": "Wan2.2-I2V-A14B",
  "ti2v-5B": "Wan2.2-TI2V-5B",
  "s2v-14B": "Wan2.2-S2V-14B",
  "animate-14B": "Wan2.2-Animate-14B"
};

const WAN_TASK_SIZES: Record<WanVideoTask, string[]> = {
  "t2v-A14B": ["1280*720", "720*1280", "832*480", "480*832"],
  "i2v-A14B": ["1280*720", "720*1280", "832*480", "480*832"],
  "ti2v-5B": ["1280*704", "704*1280"],
  "s2v-14B": ["1024*704", "704*1024", "1280*720", "720*1280", "832*480", "480*832", "1280*704", "704*1280"],
  "animate-14B": ["1280*720", "720*1280"]
};

const WAN_S2V_HINTS = ["\u8bed\u97f3", "\u97f3\u9891", "\u8bf4\u8bdd", "\u5531\u6b4c", "\u914d\u97f3", "\u53e3\u64ad"];
const WAN_ANIMATE_HINTS = ["\u89d2\u8272\u52a8\u753b", "\u4eba\u7269\u66ff\u6362", "\u52a8\u4f5c\u8fc1\u79fb", "\u59ff\u6001\u9a71\u52a8"];
const WAN_TI2V_HINTS = ["\u6587\u56fe\u751f\u89c6\u9891", "\u56fe\u6587\u751f\u89c6\u9891", "\u6d88\u8d39\u7ea7\u663e\u5361"];
const WAN_I2V_HINTS = ["\u56fe\u751f\u89c6\u9891", "\u53c2\u8003\u56fe", "\u9996\u5e27", "\u5c3e\u5e27"];

function hasWanHint(text: string, hints: readonly string[]): boolean {
  return hints.some(hint => text.includes(hint));
}

export function wanVideoTaskHintFromText(value: string): WanVideoTask {
  const text = value.toLowerCase();

  if (/\b(speech|voice|audio|talking|singing|tts)\b/u.test(text) || hasWanHint(text, WAN_S2V_HINTS)) {
    return "s2v-14B";
  }

  if (/\b(animate|animation|replace character|character replacement|pose driven|motion transfer)\b/u.test(text) || hasWanHint(text, WAN_ANIMATE_HINTS)) {
    return "animate-14B";
  }

  if (/\b(ti2v|text-image-to-video|text image to video|hybrid|4090|consumer gpu)\b/u.test(text) || hasWanHint(text, WAN_TI2V_HINTS)) {
    return "ti2v-5B";
  }

  if (/\b(i2v|image-to-video|image to video|reference image|first frame|last frame)\b/u.test(text) || hasWanHint(text, WAN_I2V_HINTS)) {
    return "i2v-A14B";
  }

  return "t2v-A14B";
}

function wanSizeHint(task: WanVideoTask, aspectRatio?: WanRequirementLike["aspectRatio"]): string {
  if (task === "ti2v-5B") {
    return aspectRatio === "9:16" ? "704*1280" : "1280*704";
  }

  if (task === "s2v-14B") {
    return aspectRatio === "9:16" ? "704*1024" : "1024*704";
  }

  if (aspectRatio === "9:16") {
    return "720*1280";
  }

  if (aspectRatio === "1:1") {
    return task === "animate-14B" ? "1280*720" : "832*480";
  }

  return "1280*720";
}

export function wanVideoCanonicalSpec(requirement?: WanRequirementLike | null): Record<string, unknown> {
  const task = requirement?.wanTaskHint ?? wanVideoTaskHintFromText(requirement?.prompt ?? "");
  return {
    family: "Wan2.2",
    task,
    model: WAN_TASK_MODEL[task],
    sizeHint: wanSizeHint(task, requirement?.aspectRatio),
    supportedTasks: WAN_TASKS,
    supportedSizes: WAN_TASK_SIZES[task],
    inputs: {
      prompt: requirement?.prompt ?? "",
      requiredByTask:
        task === "t2v-A14B"
          ? ["prompt"]
          : task === "i2v-A14B"
            ? ["image"]
            : task === "ti2v-5B"
              ? ["prompt", "optional image"]
              : task === "s2v-14B"
                ? ["image", "audio or tts_text"]
                : ["preprocessed src_root_path"]
    },
    generation: {
      durationSeconds: requirement?.durationSeconds,
      aspectRatio: requirement?.aspectRatio,
      style: requirement?.style,
      maxAttempts: requirement?.maxAttempts,
      budgetCents: requirement?.budgetCents
    }
  };
}

export function wanVideoCapabilityPolicyLines(requirement?: WanRequirementLike | null): string[] {
  return [
    "Wan2.2 capability contract:",
    `Available Wan tasks: ${WAN_TASKS.join(", ")}.`,
    ...WAN_TASKS.map(task => `- ${task}: ${WAN_TASK_GUIDE[task]} Supported sizes: ${WAN_TASK_SIZES[task].join(", ")}.`),
    "You must choose exactly one Wan task based on the user's actual inputs and missing inputs; do not blindly choose t2v when an image, audio, pose, or character replacement intent is present.",
    "Include a top-level `wan` object in Structured output. It is an execution spec, not a fixed workflow template.",
    "The `wan` object must include: family, task, model, size, inputs, promptExtend, inference, commandPreview, missingInputs[], and rationale.",
    "Use Wan argument names where relevant: ckpt_dir, prompt, image, audio, pose_video, src_root_path, size, frame_num, sample_steps, sample_shift, sample_guide_scale, base_seed, offload_model, convert_model_dtype, t5_cpu, dit_fsdp, t5_fsdp, ulysses_size.",
    "Set commandPreview to a safe dry command string that mirrors Wan2.2 generate.py usage, but do not execute it.",
    "Still design workflow.nodes and workflow.edges yourself. Wan task selection is a capability decision, not a node template.",
    requirement ? `Wan canonical hints: ${JSON.stringify(wanVideoCanonicalSpec(requirement))}` : ""
  ].filter(Boolean);
}

export function wanVideoStructuredOutputContractLines(): string[] {
  return [
    "Structured output shape:",
    "{",
    '  "workflow": { "id": "...", "title": "...", "goal": {...}, "nodes": [...], "edges": [...], "wan": {...} },',
    '  "wan": { "family": "Wan2.2", "task": "t2v-A14B|i2v-A14B|ti2v-5B|s2v-14B|animate-14B", "model": "...", "size": "...", "inputs": {...}, "promptExtend": {...}, "inference": {...}, "commandPreview": "...", "missingInputs": [], "rationale": "..." },',
    '  "attempts": [], "artifacts": [], "totalCostCents": 0, "stopReason": "drafted"',
    "}",
    "If required Wan inputs are missing, still return workflow.nodes and set wan.missingInputs with the exact missing assets instead of inventing local file paths."
  ];
}
