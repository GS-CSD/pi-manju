import type { PiStudioModel, PiStudioStatus } from "../../../agent/pi/agentService";

export type StudioEngine = "pi" | "codex" | "dsh";
export const ENGINE_STORAGE_KEY = "jarvis.videoStudio.agentEngine";
export const CHOICES_STORAGE_KEY = "jarvis.videoStudio.modelChoices.v1";
export const modelKey = (model: Pick<PiStudioModel, "provider" | "id">) => JSON.stringify([model.provider, model.id]);
export const isStudioEngine = (value: unknown): value is StudioEngine => value === "pi" || value === "codex" || value === "dsh";
const engines = ['pi','codex','dsh'] as const;
type Choices = Partial<Record<StudioEngine, string>>;

export function compatibleModels(status: PiStudioStatus | undefined, engine: StudioEngine) {
  return status?.models.filter(model => (model.engines ?? [model.engine ?? status.engine ?? "pi"]).includes(engine)) ?? [];
}
export interface EngineSelection {
  engine: StudioEngine;
  choice: string;
  initialized: boolean;
  explicit: boolean;
  choices: Choices;
}

export function initialEngineSelection(): EngineSelection {
  let saved: string | null = null;
  const choices: Choices = {};
  try {
    saved = localStorage.getItem(ENGINE_STORAGE_KEY);
    const preferences = JSON.parse(localStorage.getItem(CHOICES_STORAGE_KEY) ?? '{}');
    for (const engine of engines) {
      const key = preferences?.[engine];
      if (typeof key === 'string' && key.length <= 2048) choices[engine] = key;
    }
  } catch { /* Corrupt or inaccessible preferences never select a model. */ }
  return { engine: isStudioEngine(saved) ? saved : "pi", choice: "", initialized: false, explicit: isStudioEngine(saved), choices };
}

function available(status: PiStudioStatus | undefined, engine: StudioEngine, choice: string) {
  return choice && compatibleModels(status, engine).some(model => modelKey(model) === choice) ? choice : '';
}

export function reconcileEngineSelection(current: EngineSelection, status: PiStudioStatus): EngineSelection {
  if (!status.available) return current;
  const engine = !current.initialized && !current.explicit ? status.model?.engine ?? status.engine ?? "pi" : current.engine;
  const choices = {...current.choices};
  // Empty is an intentional selection after removal. Never substitute a same-ID model from another supplier.
  for (const key of engines) {
    if (choices[key] !== undefined) choices[key] = available(status, key, choices[key]!);
  }
  const preferred = !current.initialized && status.model ? modelKey(status.model) : current.choice;
  const choice = available(status, engine, choices[engine] ?? preferred);
  return { ...current, engine, initialized: true, choice, choices };
}

export function selectEngineModel(current: EngineSelection, engine: StudioEngine, choice: string, status?: PiStudioStatus) {
  if (current.engine !== engine || !available(status, engine, choice)) return current;
  return {...current, choice, initialized:true, choices:{...current.choices, [engine]:choice}};
}

export function switchEngine(current: EngineSelection, engine: StudioEngine, status?: PiStudioStatus): EngineSelection {
  const choices = {...current.choices};
  if (current.choice) choices[current.engine] = current.choice;
  const choice = available(status, engine, choices[engine] ?? current.choice);
  return { engine, explicit: true, initialized: true, choice, choices };
}
