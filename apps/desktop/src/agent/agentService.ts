import { createPiStudioAgentService } from "./pi/agentService";
/** Both engines share the same host tools, approval, cancellation and draft validation. */
export function createStudioAgentService(options: Parameters<typeof createPiStudioAgentService>[0]) {
  return createPiStudioAgentService({ ...options, engineMode: "auto" });
}
