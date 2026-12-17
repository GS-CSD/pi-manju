import { z } from "zod";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { AutonomousControllerInput, AutonomousControllerReply, AutonomousDecision, AutonomousNodeRun, AutonomousTool } from "./autonomousNodeTypes";

const decision = z.object({ toolId: z.string().min(1).max(160), prompt: z.string().trim().min(1).max(4000), rationale: z.string().max(1000) }).strict();
const evaluation = z.object({ verdict: z.enum(["accept", "revise", "review"]), feedback: z.string().min(1).max(1000) }).strict();
class Halt extends Error {
  constructor(readonly status: AutonomousNodeRun["status"], message: string) { super(message); }
}
export type AutonomousLoopDependencies = {
  tools: AutonomousTool[];
  controller(input: AutonomousControllerInput, signal: AbortSignal): Promise<AutonomousControllerReply>;
  execute(decision: AutonomousDecision, signal: AbortSignal): Promise<VideoStudioJob>;
  persist(): Promise<void>; signal: AbortSignal; now(): number;
  controllerTokenReservation: number;
  /** True only when a trusted evaluator actually receives supported media, not just URLs/metadata. */
  evaluationHasMediaEvidence: boolean;
};

/** Private, bounded context per node run. Model output is data, never an executable command. */
export async function runAutonomousNodeLoop(run: AutonomousNodeRun, deps: AutonomousLoopDependencies): Promise<void> {
  let evaluationHasMediaEvidence = deps.evaluationHasMediaEvidence;
  const guard = () => {
    if (deps.now() - run.createdAt >= run.policy.maxDurationMs) throw new Halt("paused", "节点自主运行达到时间上限。");
    if (deps.signal.aborted) throw new Halt("stopped", "已停止后续调用；已提交任务不会自动取消。");
  };
  const reserve = async (effect: "controller" | "generation") => {
    guard();
    const tokens = effect === "controller" ? deps.controllerTokenReservation : 0;
    const cost = effect === "controller" ? run.policy.controllerCallCostMicros : run.policy.generationCostMicros;
    if (run.ledger.reservedTokens + tokens > run.policy.maxTokens || run.ledger.reservedCostMicros + cost > run.policy.maxCostMicros)
      throw new Halt("paused", "预算预留不足，未发起下一次调用。需要重新审批预算。");
    if (effect === "generation" && run.ledger.toolCalls >= run.policy.maxToolCalls)
      throw new Halt("review_required", "已达到生成次数上限，请人工审阅已有结果。");
    run.ledger.reservedTokens += tokens; run.ledger.reservedCostMicros += cost;
    if (effect === "generation") run.ledger.toolCalls++;
    run.pendingEffect = effect;
    await deps.persist(); // Persist intent before every potentially billable effect. Never refund unknown usage.
    guard();
  };
  const control = async (phase: "planning" | "evaluating", outputs: VideoStudioJob["outputs"]) => {
    run.phase = phase;
    await reserve("controller");
    const reply = await deps.controller({ phase, goal: run.goal, tools: structuredClone(deps.tools), history: structuredClone(run.history), outputs: structuredClone(outputs) }, deps.signal);
    if (phase === "evaluating") evaluationHasMediaEvidence = deps.evaluationHasMediaEvidence || reply.mediaEvidence === true;
    delete run.pendingEffect;
    if (!Number.isSafeInteger(reply.totalTokens) || reply.totalTokens < 0)
      throw new Halt("paused", "控制模型未返回可信用量，停止后续调用。");
    run.ledger.reportedTokens += reply.totalTokens;
    if (reply.totalTokens > deps.controllerTokenReservation)
      throw new Halt("paused", "模型报告用量超出预留，停止后续调用；请核对供应商账单。");
    await deps.persist(); guard();
    return reply.value;
  };
  try {
    while (run.ledger.rounds < run.policy.maxRounds) {
      if (run.ledger.toolCalls >= run.policy.maxToolCalls) throw new Halt("review_required", "已达到生成次数上限，不再花费规划预算。");
      guard(); run.ledger.rounds++;
      const plan = decision.parse(await control("planning", []));
      if (!deps.tools.some(tool => tool.id === plan.toolId)) throw new Halt("failed", "规划选择了未批准的工具，已阻止执行。");
      run.history.push({ phase: "planning", summary: plan.rationale });
      run.phase = "executing";
      await reserve("generation");
      const job = await deps.execute(plan, deps.signal);
      if (job.projectId !== run.projectId || job.nodeId !== run.nodeId) throw new Halt("paused", "执行结果身份不匹配，停止自动运行。");
      const previous = run.jobs.findIndex(item => item.id === job.id);
      if (previous < 0) run.jobs.push(job); else run.jobs[previous] = job;
      run.generationInputs.push({ jobId: job.id, prompt: plan.prompt, modelId: deps.tools.find(tool => tool.id === plan.toolId)!.modelId });
      delete run.pendingEffect;
      run.history.push({ phase: "executing", summary: job.status, jobId: job.id });
      await deps.persist();
      if (!["succeeded", "failed", "cancelled"].includes(job.status)) throw new Halt("paused", "原生成任务未结束或结果未知；禁止自动重新提交。");
      guard();
      if (job.status !== "succeeded") throw new Halt("failed", "生成任务失败或取消，保留原任务；未自动切换模型重试。");
      if (!job.outputs.length) throw new Halt("review_required", "供应商声称成功但没有素材，不能通过评估。");
      const result = evaluation.parse(await control("evaluating", job.outputs));
      run.history.push({ phase: "evaluating", summary: result.feedback, jobId: job.id });
      // Do not turn language-only speculation about unseen media into an automated quality gate.
      if (!evaluationHasMediaEvidence || result.verdict === "review")
        throw new Halt("review_required", "元数据评估已完成；实际画面/音频质量需要人工审阅，未自动返工。");
      if (result.verdict === "accept") { run.status = "succeeded"; break; }
    }
    if (run.status === "running") throw new Halt("review_required", "达到规划轮次上限，请人工审阅已有结果。");
  } catch (error) {
    run.status = error instanceof Halt ? error.status : run.pendingEffect ? "paused" : "failed";
    run.message = error instanceof Halt ? error.message : run.pendingEffect
      ? "调用或持久化结果未确认，已停止自动运行；请核对原任务和预算，勿重复提交。"
      : "规划或评估格式无效，已停止自动运行。";
  }
  run.phase = "finished";
  await deps.persist();
}
