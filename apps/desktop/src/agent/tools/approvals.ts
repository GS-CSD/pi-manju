import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PiToolContext } from "./systemTools";

export type PiToolApproval = {
  id: string; requestId: string; projectId: string; baseRevision: string;
  tool: string; label: string; input: Record<string, string>; createdAt: string; expiresAt: string;
};
export type PiToolApprovalOutcome = { decision: "approved" | "rejected" | "expired" | "cancelled" | "disposed" };
export type PiToolApprovalDecision = { id: string; projectId: string; baseRevision: string; decision: "approve" | "reject" };
const identity = z.string().min(1).max(200);
const decisionSchema = z.object({ id: identity, projectId: identity, baseRevision: identity, decision: z.enum(["approve", "reject"]) }).strict();
const APPROVAL_TTL_MS = 90_000;

/** Trusted UI only: not registered as an executable model tool. */
export function createPiToolApprovals() {
  const pending = new Map<string, { value: PiToolApproval; deadline: number; finish: (decision: PiToolApprovalOutcome["decision"]) => void }>();
  let disposed = false;
  return {
    request(tool: string, label: string, input: Record<string, string>, context: PiToolContext): Promise<PiToolApprovalOutcome> {
      if (disposed) return Promise.resolve({ decision: "disposed" });
      if (context.signal.aborted) return Promise.resolve({ decision: "cancelled" });
      if (pending.size >= 16) throw new Error("Pi approval queue is full");
      const created = Date.now(), deadline = created + APPROVAL_TTL_MS;
      const value: PiToolApproval = { id: randomUUID(), requestId: context.requestId, projectId: context.project.id,
        baseRevision: context.project.headRevision, tool, label, input: structuredClone(input), createdAt: new Date(created).toISOString(), expiresAt: new Date(deadline).toISOString() };
      return new Promise(resolve => {
        const abort = () => finish("cancelled");
        const finish = (decision: PiToolApprovalOutcome["decision"]) => {
          if (!pending.delete(value.id)) return;
          context.signal.removeEventListener("abort", abort); clearTimeout(timer);
          resolve({ decision: context.signal.aborted ? "cancelled" : decision === "approved" && Date.now() >= deadline ? "expired" : decision });
        };
        const timer = setTimeout(() => finish("expired"), APPROVAL_TTL_MS);
        pending.set(value.id, { value, deadline, finish });
        context.signal.addEventListener("abort", abort, { once: true });
        if (context.signal.aborted) finish("cancelled");
      });
    },
    list(projectId: string): PiToolApproval[] {
      if (typeof projectId !== "string" || !projectId) throw new Error("Project ID required");
      for (const item of [...pending.values()]) if (Date.now() >= item.deadline) item.finish("expired");
      return [...pending.values()].filter(item => item.value.projectId === projectId).map(item => structuredClone(item.value));
    },
    resolve(input: PiToolApprovalDecision) {
      const decision = decisionSchema.parse(input);
      const item = pending.get(decision.id);
      if (!item || item.value.projectId !== decision.projectId) throw new Error("Approval missing, expired or belongs to another project");
      if (Date.now() >= item.deadline) { item.finish("expired"); throw new Error("Approval expired"); }
      if (decision.decision === "approve" && item.value.baseRevision !== decision.baseRevision) throw new Error("Canvas changed; reject this request and ask again");
      item.finish(decision.decision === "approve" ? "approved" : "rejected");
    },
    dispose() { disposed = true; for (const item of [...pending.values()]) item.finish("disposed"); },
  };
}
