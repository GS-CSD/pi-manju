import { createAgentScheduler, type SchedulerDecision, type SchedulerTask } from "@jarvis/runtime/scheduler";
import { isMediaWorkflowRequest } from "../../mediaWorkflowIntent";

export type AgentPlanIntent =
  | "chat_task"
  | "file_task"
  | "research_task"
  | "desktop_task"
  | "media_workflow_task"
  | "image_generation_task";

export type AgentPlanLocale = "zh" | "en";

export type PlannedAgent = {
  id: string;
  label: string;
  role: "root" | "research" | "desktop" | "image" | "verifier";
  status: "queued" | "running" | "waiting" | "completed";
  summary: string;
};

export type AgentPlanEdge = {
  from: string;
  to: string;
};

export type PlannedSkillStatus = "queued" | "running" | "approval_required" | "completed" | "failed";

export type PlannedSkillCall = {
  skillId: string;
  status: PlannedSkillStatus;
};

export type SkillDefinition = {
  id: string;
  name: string;
  permission: "auto" | "approval";
};

export type SkillStat = {
  id: string;
  name: string;
  callCount: number;
  lastStatus: PlannedSkillStatus | null;
  lastCalledAt: string | null;
};

export type SkillStats = Record<string, SkillStat>;

export type AgentPlan = {
  intent: AgentPlanIntent;
  goal: string;
  requiresApproval: boolean;
  agents: PlannedAgent[];
  edges: AgentPlanEdge[];
  skillCalls: PlannedSkillCall[];
  schedulerDecisions: SchedulerDecision[];
};

const SKILL_REGISTRY: Record<string, SkillDefinition> = {
  web_search: {
    id: "web_search",
    name: "Web search",
    permission: "auto"
  },
  ask_model: {
    id: "ask_model",
    name: "Model answer",
    permission: "auto"
  },
  list_path: {
    id: "list_path",
    name: "List path",
    permission: "auto"
  },
  read_file: {
    id: "read_file",
    name: "Read file",
    permission: "auto"
  },
  write_file: {
    id: "write_file",
    name: "Write file",
    permission: "approval"
  },
  open_app: {
    id: "open_app",
    name: "Open app",
    permission: "auto"
  },
  image_generation: {
    id: "image_generation",
    name: "Image generation",
    permission: "auto"
  }
};

const SCHEDULER_AGENTS = [
  {
    id: "root_agent",
    role: "root" as const,
    capabilities: ["chat", "research", "synthesis"] as const,
    priority: 10
  },
  {
    id: "research_agent",
    role: "research" as const,
    capabilities: ["research"] as const,
    fallbackRole: "root" as const,
    priority: 20
  },
  {
    id: "browser_agent",
    role: "browser" as const,
    capabilities: ["research", "browser"] as const,
    fallbackRole: "research" as const,
    priority: 15
  },
  {
    id: "desktop_agent",
    role: "desktop" as const,
    capabilities: ["desktop"] as const,
    fallbackRole: "root" as const,
    priority: 15
  },
  {
    id: "image_agent",
    role: "image" as const,
    capabilities: ["synthesis"] as const,
    fallbackRole: "root" as const,
    priority: 14
  },
  {
    id: "verifier_agent",
    role: "verifier" as const,
    capabilities: ["verify", "research"] as const,
    fallbackRole: "root" as const,
    priority: 12
  }
];

function includesAny(value: string, keywords: string[]): boolean {
  const normalizedValue = value.toLowerCase();
  return keywords.some(keyword => normalizedValue.includes(keyword.toLowerCase()));
}

function isStandaloneImageGenerationRequest(value: string): boolean {
  const normalizedValue = value.trim().toLowerCase();
  if (!normalizedValue || isMediaWorkflowRequest(normalizedValue)) {
    return false;
  }
  if (/(?:video|movie|film|workflow|storyboard|视频|工作流|分镜)/i.test(normalizedValue)) {
    return false;
  }

  return (
    /\b(?:generate|create|draw|make)\b.{0,48}\b(?:image|picture|photo|poster|illustration)\b/i.test(normalizedValue) ||
    /(?:生成|画|绘制|创建).{0,20}(?:图片|图像|照片|海报|插画)/i.test(normalizedValue)
  );
}

function stripAssistantPrefix(prompt: string): string {
  return prompt.trim().replace(/^(?:please|help me|请|帮我|麻烦你)\s+/i, "");
}

function agent(
  id: PlannedAgent["id"],
  label: PlannedAgent["label"],
  role: PlannedAgent["role"],
  summary: PlannedAgent["summary"],
  status: PlannedAgent["status"] = "queued"
): PlannedAgent {
  return {
    id,
    label,
    role,
    status,
    summary
  };
}

function skillCall(skillId: string, status: PlannedSkillStatus = "completed"): PlannedSkillCall {
  return {
    skillId,
    status
  };
}

function schedulerTask(
  id: string,
  title: string,
  requiredCapabilities: SchedulerTask["requiredCapabilities"],
  complexity: SchedulerTask["complexity"] = "light"
): SchedulerTask {
  return {
    id,
    title,
    requiredCapabilities,
    complexity
  };
}

function schedulerTasksForIntent(intent: AgentPlanIntent, goal: string): SchedulerTask[] {
  if (intent === "media_workflow_task") {
    return [
      schedulerTask("route", goal, ["chat"]),
      schedulerTask("answer", goal, ["chat", "synthesis"], "medium")
    ];
  }

  if (intent === "research_task") {
    return [
      schedulerTask("route", goal, ["chat"]),
      schedulerTask("research", goal, ["research"], "medium"),
      schedulerTask("answer", goal, ["synthesis"]),
      schedulerTask("verify", goal, ["verify"])
    ];
  }

  if (intent === "desktop_task" || intent === "file_task") {
    return [
      schedulerTask("route", goal, ["chat"]),
      schedulerTask("desktop", goal, ["desktop"]),
      schedulerTask("verify", goal, ["verify"])
    ];
  }

  if (intent === "image_generation_task") {
    return [
      schedulerTask("route", goal, ["chat"]),
      schedulerTask("image", goal, ["synthesis"]),
      schedulerTask("verify", goal, ["verify"])
    ];
  }

  return [
    schedulerTask("route", goal, ["chat"]),
    schedulerTask("answer", goal, ["synthesis"])
  ];
}

function schedulerDecisionsForIntent(intent: AgentPlanIntent, goal: string): SchedulerDecision[] {
  const scheduler = createAgentScheduler({
    agents: SCHEDULER_AGENTS.map(schedulerAgent => ({
      ...schedulerAgent,
      capabilities: [...schedulerAgent.capabilities]
    }))
  });

  return schedulerTasksForIntent(intent, goal).map(task => scheduler.plan(task));
}

function createAgentPlan(input: Omit<AgentPlan, "schedulerDecisions">): AgentPlan {
  return {
    ...input,
    schedulerDecisions: schedulerDecisionsForIntent(input.intent, input.goal)
  };
}

export function createSkillStats(): SkillStats {
  return Object.fromEntries(
    Object.values(SKILL_REGISTRY).map(skill => [
      skill.id,
      {
        id: skill.id,
        name: skill.name,
        callCount: 0,
        lastStatus: null,
        lastCalledAt: null
      }
    ])
  );
}

export function generateAgentPlan(prompt: string, locale: AgentPlanLocale): AgentPlan {
  const goal = stripAssistantPrefix(prompt);
  const zh = locale === "zh";

  if (isMediaWorkflowRequest(goal)) {
    return createAgentPlan({
      intent: "media_workflow_task",
      goal,
      requiresApproval: false,
      agents: [
        agent(
          "root_agent",
          "Root Agent",
          "root",
          zh ? "Call ask_model to generate the structured video workflow" : "Calls ask_model to generate the structured video workflow"
        )
      ],
      edges: [],
      skillCalls: [skillCall("ask_model")]
    });
  }

  if (isStandaloneImageGenerationRequest(goal)) {
    return createAgentPlan({
      intent: "image_generation_task",
      goal,
      requiresApproval: false,
      agents: [
        agent("root_agent", "Root Agent", "root", zh ? "Route image request" : "Routes the image generation request"),
        agent("image_agent", "Image Agent", "image", zh ? "Run image generation" : "Runs image generation"),
        agent("verifier_agent", "Verifier Agent", "verifier", zh ? "Normalize image result" : "Normalizes image results")
      ],
      edges: [
        { from: "root_agent", to: "image_agent" },
        { from: "image_agent", to: "verifier_agent" }
      ],
      skillCalls: [skillCall("image_generation")]
    });
  }

  if (includesAny(goal, ["整理", "归类", "项目文件", "桌面上的", "desktop files", "organize", "folder", "file"])) {
    return createAgentPlan({
      intent: "file_task",
      goal,
      requiresApproval: true,
      agents: [
        agent("root_agent", "Root Agent", "root", zh ? "Route local file task" : "Routes the local file task"),
        agent("desktop_agent", "Desktop Agent", "desktop", zh ? "Run safe file or desktop action" : "Runs the safe file or desktop action"),
        agent("verifier_agent", "Verifier Agent", "verifier", zh ? "Verify execution result" : "Verifies the result")
      ],
      edges: [
        { from: "root_agent", to: "desktop_agent" },
        { from: "desktop_agent", to: "verifier_agent" }
      ],
      skillCalls: [skillCall("list_path")]
    });
  }

  if (includesAny(goal, ["新闻", "今天", "实时", "联网", "搜索", "news", "today", "latest", "search"])) {
    return createAgentPlan({
      intent: "research_task",
      goal,
      requiresApproval: false,
      agents: [
        agent("root_agent", "Root Agent", "root", zh ? "Route live-information request" : "Routes the live-information request"),
        agent("research_agent", "Research Agent", "research", zh ? "Search current sources" : "Searches and extracts sources"),
        agent("root_agent", "Root Agent", "root", zh ? "Answer with model synthesis" : "Answers with model synthesis"),
        agent("verifier_agent", "Verifier Agent", "verifier", zh ? "Check answer reliability" : "Checks answer reliability")
      ],
      edges: [
        { from: "root_agent", to: "research_agent" },
        { from: "research_agent", to: "root_agent" },
        { from: "root_agent", to: "verifier_agent" }
      ],
      skillCalls: [skillCall("web_search"), skillCall("ask_model")]
    });
  }

  if (includesAny(goal, ["打开", "启动", "运行", "执行", "open", "launch", "run", "execute"])) {
    return createAgentPlan({
      intent: "desktop_task",
      goal,
      requiresApproval: false,
      agents: [
        agent("root_agent", "Root Agent", "root", zh ? "Route desktop action" : "Routes the desktop action"),
        agent("desktop_agent", "Desktop Agent", "desktop", zh ? "Run safe desktop action" : "Runs the safe desktop action"),
        agent("verifier_agent", "Verifier Agent", "verifier", zh ? "Report execution status" : "Reports execution status")
      ],
      edges: [
        { from: "root_agent", to: "desktop_agent" },
        { from: "desktop_agent", to: "verifier_agent" }
      ],
      skillCalls: [skillCall("open_app")]
    });
  }

  return createAgentPlan({
    intent: "chat_task",
    goal,
    requiresApproval: false,
    agents: [agent("root_agent", "Root Agent", "root", zh ? "Call ask_model directly" : "Calls ask_model directly")],
    edges: [],
    skillCalls: [skillCall("ask_model")]
  });
}

export function formatAgentPlan(plan: AgentPlan, locale: AgentPlanLocale): string {
  const schedulerSummary = plan.schedulerDecisions
    .map(decision => decision.assignments.map(assignment => assignment.agentId).join(" + "))
    .join(" | ");
  const skillSummary = plan.skillCalls.map(call => SKILL_REGISTRY[call.skillId]?.name ?? call.skillId).join(", ");

  if (locale === "en") {
    return [
      "Solution",
      `Goal: ${plan.goal}`,
      `Approval: ${plan.requiresApproval ? "required before local changes" : "not required"}`,
      `Agent orchestration: ${plan.agents.map(agentItem => agentItem.label).join(" -> ")}`,
      `Scheduler: ${schedulerSummary || "no assignments"}`,
      `Skill calls: ${skillSummary}`
    ].join("\n");
  }

  return [
    "Solution",
    `Goal: ${plan.goal}`,
    `Agent orchestration: ${plan.agents.map(agentItem => agentItem.label).join(" -> ")}`,
    `Scheduler: ${schedulerSummary || "no assignments"}`,
    `Skill calls: ${skillSummary}`,
    `Approval: ${plan.requiresApproval ? "required before local changes" : "not required"}`
  ].join("\n");
}

export function recordSkillInvocations(
  stats: SkillStats,
  calls: PlannedSkillCall[],
  timestamp: string
): SkillStats {
  const nextStats: SkillStats = {
    ...stats
  };

  for (const call of calls) {
    const definition = SKILL_REGISTRY[call.skillId] ?? {
      id: call.skillId,
      name: call.skillId,
      permission: "auto" as const
    };
    const previous = nextStats[call.skillId] ?? {
      id: definition.id,
      name: definition.name,
      callCount: 0,
      lastStatus: null,
      lastCalledAt: null
    };

    nextStats[call.skillId] = {
      ...previous,
      name: definition.name,
      callCount: previous.callCount + 1,
      lastStatus: call.status,
      lastCalledAt: timestamp
    };
  }

  return nextStats;
}
