import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

const TOKEN = 60_000; // Integer credit: each millisecond earns perMinute units.
const OPEN_MS = 30_000;
const MAX_SERIES = 256;

type State = "closed" | "open" | "half-open";
type Gate = {
  perMinute: number;
  credit: number;
  updated: number;
  adaptive: boolean;
  limit: number;
  failures: number;
  openUntil: number;
  probe?: string;
};

/** One instance per scheduler. Pass opaque IDs only, never credentials. */
export class WorkflowFeedback {
  shared?:import('./sharedConnectionLimits').SharedConnectionLimits;
  private readonly hardLimit: number;
  private readonly gates = new Map<string, Gate>();
  private readonly samples = new Map<string, { count: number; mean: number }>();

  constructor(hardLimit: number) {
    if (!Number.isSafeInteger(hardLimit) || hardLimit < 1) throw new RangeError("Invalid hardLimit");
    this.hardLimit = hardLimit;
  }

  private gate(connection: string, now: number): Gate {
    let gate = this.gates.get(connection);
    if (!gate) {
      gate = { perMinute: 0, credit: TOKEN, updated: now, adaptive: false,
        limit: this.hardLimit, failures: 0, openUntil: 0 };
    }
    // Capacity one: idle time cannot fund a burst. Never refill twice on clock rollback.
    if (now > gate.updated) {
      gate.credit = Math.min(TOKEN, gate.credit + (now - gate.updated) * gate.perMinute);
      gate.updated = now;
    }
    return gate;
  }

  configure(connection: string, perMinute: number, adaptive: boolean, now: number): void {
    if (!Number.isInteger(perMinute) || perMinute < 0 || perMinute > 600) throw new RangeError("Invalid perMinute");
    const gate = this.gate(connection, now);
    if(this.shared){
      this.shared.configure(connection,perMinute);
      // The shared debit is made at durable admission, never at both gates.
      perMinute=0;
    }
    gate.perMinute = perMinute;
    if (perMinute || adaptive) this.gates.set(connection, gate);
    else this.gates.delete(connection);
    if (!perMinute) gate.credit = TOKEN;
    gate.adaptive = adaptive;
    if (!adaptive) {
      gate.limit = this.hardLimit;
      gate.failures = gate.openUntil = 0;
      delete gate.probe;
    }
  }

  inspect(connection: string, now: number) {
    const gate = this.gate(connection, now);
    const { perMinute, adaptive, openUntil } = gate;
    const state: State = !openUntil ? "closed" : openUntil > now ? "open" : "half-open";
    const refill = perMinute && gate.credit < TOKEN
      ? gate.updated + Math.ceil((TOKEN - gate.credit) / perMinute) : 0;
    const external=this.shared?.inspect(connection);
    const cooldownUntil = Math.max(openUntil, refill, external?.next??0, external?.cool??0);
    return { connectionId: connection, perMinute:external?.rate??perMinute, adaptive, state,
      limit: state === "half-open" ? 1 : gate.limit,
      ...(cooldownUntil > now ? { cooldownUntil } : {}) };
  }

  /** Only call for an already approved job. Count all active jobs on this connection in busy. */
  take(connection: string, now: number, busy: number, owner = 'default'): boolean {
    const view = this.inspect(connection, now);
    if (view.cooldownUntil !== undefined || !Number.isSafeInteger(busy) || busy < 0 || busy >= view.limit) return false;
    const gate = this.gates.get(connection);
    if (!gate) return true;
    if (gate.probe) return false;
    if (view.state === "half-open") gate.probe = owner;
    if (gate.perMinute) gate.credit = 0;
    return true;
  }

  /** A retry reuses its original remote reservation but still consumes request credit. */
  takeRetry(connection: string, now: number, owner = 'default'): boolean {
    const view = this.inspect(connection, now);
    if (view.cooldownUntil !== undefined) return false;
    const gate = this.gates.get(connection);
    if (!gate) return true;
    if (gate.probe && gate.probe !== owner) return false;
    if (view.state === 'half-open') gate.probe = owner;
    if (gate.perMinute) gate.credit = 0;
    return true;
  }

  limited(connection: string, now: number) {
    const gate = this.gate(connection, now);
    if (gate.adaptive) gate.limit = Math.max(1, Math.floor(gate.limit / 2));
  }

  /** Pair each successful take with exactly one finish, even when no receipt arrives. */
  finish(connection: string, now: number, job: VideoStudioJob | undefined, elapsedMs: number, owner = 'default'): void {
    const gate = this.gate(connection, now);
    const probe = gate.probe === owner;
    if (probe) delete gate.probe;
    const receipt = job?.connectionId === connection ? job : undefined;
    const success = receipt?.status === "succeeded" && !receipt.error &&
      receipt.textCheckpoint?.complete !== false && receipt.outputs.some(output => output.uri.trim() || output.text?.trim());
    if (success && receipt.modelId?.trim() && receipt.operationId.trim() && Number.isFinite(elapsedMs) && elapsedMs > 0) {
      const key = JSON.stringify([connection, receipt.modelId, receipt.operationId]);
      const previous = this.samples.get(key);
      this.samples.delete(key);
      this.samples.set(key, previous
        ? { count: previous.count + 1, mean: previous.mean + 0.25 * (elapsedMs - previous.mean) }
        : { count: 1, mean: elapsedMs });
      if (this.samples.size > MAX_SERIES) this.samples.delete(this.samples.keys().next().value!);
    }

    // Late completions cannot close an open circuit. Cancellation and missing receipts
    // release the probe without treating an unknown outcome as a provider failure.
    if (!gate.adaptive || (gate.openUntil && !probe)) return;
    if (success) {
      gate.failures = gate.openUntil = 0;
      gate.limit = Math.min(this.hardLimit, gate.limit + 1);
    } else if (receipt?.status === "failed") {
      gate.limit = Math.max(1, Math.floor(gate.limit / 2));
      if (++gate.failures >= 3 || probe) gate.openUntil = now + OPEN_MS;
    }
  }

  estimate(connection: string, model: string, operation: string): number | undefined {
    const key = JSON.stringify([connection, model, operation]);
    const sample = this.samples.get(key);
    if (!sample) return undefined;
    this.samples.delete(key);
    this.samples.set(key, sample);
    return sample.count >= 3 ? sample.mean : undefined;
  }
}
