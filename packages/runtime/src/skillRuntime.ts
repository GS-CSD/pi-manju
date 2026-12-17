import type { SkillPackage, SkillRegistry, SkillWorkflowStep } from "./skills";

export type SkillRuntimeInputs = Record<string, unknown>;

export type SkillStepHandlerContext = {
  skill: SkillPackage;
  step: SkillWorkflowStep;
  inputs: SkillRuntimeInputs;
  previousOutputs: SkillStepResult[];
};

export type SkillStepHandler = (context: SkillStepHandlerContext) => Promise<unknown> | unknown;

export type SkillStepResult = {
  stepId: string;
  capability: string;
  status: "completed" | "failed";
  output?: unknown;
  error?: string;
};

export type SkillExecutionResult = {
  skillId: string;
  version?: string;
  status: "completed" | "failed" | "blocked";
  steps: SkillStepResult[];
  error?: string;
};

export type SkillRuntime = {
  run(skillId: string, inputs: SkillRuntimeInputs): Promise<SkillExecutionResult>;
};

export type SkillRuntimeOptions = {
  registry: SkillRegistry;
  handlers: Record<string, SkillStepHandler>;
};

function missingRequiredInput(skill: SkillPackage, inputs: SkillRuntimeInputs): string | undefined {
  const missingField = skill.inputs.find(field => field.required && !(field.name in inputs));
  return missingField?.name;
}

export function createSkillRuntime(options: SkillRuntimeOptions): SkillRuntime {
  return {
    async run(skillId, inputs) {
      const record = options.registry.get(skillId);
      if (!record) {
        return {
          skillId,
          status: "blocked",
          steps: [],
          error: `Skill ${skillId} is not registered.`
        };
      }

      if (!record.active) {
        return {
          skillId,
          version: record.package.version,
          status: "blocked",
          steps: [],
          error: `Skill ${skillId} is not active.`
        };
      }

      const missingInput = missingRequiredInput(record.package, inputs);
      if (missingInput) {
        return {
          skillId,
          version: record.package.version,
          status: "failed",
          steps: [],
          error: `Missing required input: ${missingInput}.`
        };
      }

      const steps: SkillStepResult[] = [];

      for (const step of record.package.workflow) {
        const handler = options.handlers[step.capability];
        if (!handler) {
          const failedStep: SkillStepResult = {
            stepId: step.id,
            capability: step.capability,
            status: "failed",
            error: `No handler registered for capability ${step.capability}.`
          };
          steps.push(failedStep);
          return {
            skillId,
            version: record.package.version,
            status: "failed",
            steps,
            error: failedStep.error
          };
        }

        try {
          const output = await handler({
            skill: record.package,
            step,
            inputs,
            previousOutputs: steps
          });
          steps.push({
            stepId: step.id,
            capability: step.capability,
            status: "completed",
            output
          });
        } catch (error) {
          const failedStep: SkillStepResult = {
            stepId: step.id,
            capability: step.capability,
            status: "failed",
            error: error instanceof Error ? error.message : String(error)
          };
          steps.push(failedStep);
          return {
            skillId,
            version: record.package.version,
            status: "failed",
            steps,
            error: failedStep.error
          };
        }
      }

      return {
        skillId,
        version: record.package.version,
        status: "completed",
        steps
      };
    }
  };
}
