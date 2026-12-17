import { z } from 'zod';
import { gatewayCaptureTargetSchema } from './blenderGatewayObservation';
import { parseVideoProject, sceneReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import type { createSceneReviewEvidenceStore } from './sceneReviewEvidence';
import type { createBlenderGatewayClient } from './blenderGatewayClient';
import type { CaptureBlenderEvidenceInput, ReviewBlenderEvidenceInput } from './blenderGatewayTypes';
import type { ShotAnalysisRequest, ShotAnalysisResult } from '../../shotQualityAnalysisService';
import type { VideoStudioBridge } from '../../videoStudioBridge';

const id = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const captureSchema = z.object({ project: z.unknown(), nodeId: id, requestId: id, confirmedLocalCapture: z.literal(true), target: gatewayCaptureTargetSchema.optional() }).strict();
const reviewSchema = z.object({ project: z.unknown(), nodeId: id, requestId: id, evidenceId: z.string().uuid(), connectionId: id, modelId: id, confirmedImageInput: z.literal(true) }).strict();

/** One host service for both engines and UI; never exposes transport to the renderer. */
export function createBlenderGatewayService(options: {
  client: ReturnType<typeof createBlenderGatewayClient>;
  evidence: ReturnType<typeof createSceneReviewEvidenceStore>;
  analyze(input: ShotAnalysisRequest, signal?: AbortSignal): Promise<ShotAnalysisResult>;
}) {
  const active = new Map<string, AbortController>();
  async function scoped<T>(requestId: string, run: (signal: AbortSignal) => Promise<T>) {
    if (active.has(requestId)) throw Error('Gateway request already active');
    const controller = new AbortController(); active.set(requestId, controller);
    try { return await run(controller.signal); } finally { active.delete(requestId); }
  }
  const service = {
    status: () => options.client.status(),
    cancel(requestId: string) { active.get(requestId)?.abort(); options.evidence.cancel(requestId); },
    async capture(value: CaptureBlenderEvidenceInput) {
      const input = captureSchema.parse(value);
      const project = parseVideoProject(input.project);
      sceneReviewContextKey(project, input.nodeId); // Validate scope before any network/image side effect.
      return scoped(input.requestId, async signal => {
        return options.evidence.captureGateway({ ...input, project }, async () => {
          const frame = await options.client.capture(signal, input.target);
          signal.throwIfAborted();
          return frame;
        });
      });
    },
    async review(value: ReviewBlenderEvidenceInput) {
      const input = reviewSchema.parse(value);
      const project = parseVideoProject(input.project);
      sceneReviewContextKey(project, input.nodeId);
      return scoped(input.requestId, signal => options.evidence.reviewGateway({ ...input, project },
        analysis => options.analyze(analysis, signal), observation => options.client.verify(observation, signal)));
    }
  };
  // The same mapping is exercised by HTTP acceptance and mounted by the preview host.
  const bridge = {
    getBlenderGatewayStatus: service.status,
    captureBlenderEvidence: service.capture,
    reviewBlenderEvidence: service.review,
    cancelPiStudioAgent: async (requestId: string) => { service.cancel(requestId); }
  } satisfies Pick<VideoStudioBridge, 'getBlenderGatewayStatus' | 'captureBlenderEvidence' | 'reviewBlenderEvidence' | 'cancelPiStudioAgent'>;
  return { ...service, bridge };
}
