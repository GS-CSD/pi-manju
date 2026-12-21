import { createPiStudioAgentService } from "./pi/agentService";
/** Both engines share the same host tools, approval, cancellation and draft validation. */
export function createStudioAgentService(options: Parameters<typeof createPiStudioAgentService>[0]) {
  const agent = createPiStudioAgentService({ ...options, engineMode: "auto" });
  // A mount, the picker and other tabs can all ask for the same local catalog.
  // Share only the running probe. A subsequent refresh always reads fresh data.
  let pending: ReturnType<typeof agent.status> | undefined;
  return {
    ...agent,
    status() {
      pending ??= agent.status().finally(() => { pending = undefined; });
      return pending;
    }
  };
}
