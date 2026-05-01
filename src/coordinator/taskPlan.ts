import { TaskPlan, TaskStep } from "../types";

// ── Validation ──────────────────────────────────────────────────────────────

export function validateTaskPlan(plan: TaskPlan): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!plan.objective) errors.push("Missing objective.");
  if (!plan.entityType) errors.push("Missing entityType.");
  if (!plan.steps || plan.steps.length === 0) errors.push("No steps defined.");
  if (!plan.outputFormat) errors.push("Missing outputFormat.");

  // Validate step references
  for (let i = 0; i < (plan.steps || []).length; i++) {
    const step = plan.steps[i];
    if (!isValidWorker(step.worker)) {
      errors.push(`Step ${i}: invalid worker "${step.worker}".`);
    }
    if (step.dependsOn) {
      for (const dep of step.dependsOn) {
        if (dep < 0 || dep >= i) {
          errors.push(`Step ${i}: invalid dependency on step ${dep}.`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function isValidWorker(worker: string): boolean {
  return ["scout", "analyst", "deepResearcher", "profileBuilder", "writer"].includes(
    worker,
  );
}

// ── Execution order ─────────────────────────────────────────────────────────

export function getExecutionOrder(steps: TaskStep[]): number[][] {
  const layers: number[][] = [];
  const completed = new Set<number>();

  while (completed.size < steps.length) {
    const layer: number[] = [];

    for (let i = 0; i < steps.length; i++) {
      if (completed.has(i)) continue;

      const deps = steps[i].dependsOn || [];
      if (deps.every((d) => completed.has(d))) {
        layer.push(i);
      }
    }

    if (layer.length === 0) {
      // Circular dependency — add remaining
      for (let i = 0; i < steps.length; i++) {
        if (!completed.has(i)) layer.push(i);
      }
      layers.push(layer);
      break;
    }

    layers.push(layer);
    for (const idx of layer) {
      completed.add(idx);
    }
  }

  return layers;
}
