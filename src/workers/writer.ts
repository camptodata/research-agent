import {
  LLMClient,
  WritePayload,
  TaskPlan,
  EnrichedProfile,
  WorkerResult,
  BudgetReport,
} from "../types";
import { writeMarkdownOutput } from "../blocks/outputs/markdown";
import { writeNotionOutput } from "../blocks/outputs/notion";
import { writeCsvOutput } from "../blocks/outputs/csv";
import { WRITER_SYSTEM, writerSynthesizePrompt } from "../llm/prompts";
import { RESULTS_DIR } from "../config";
import * as path from "path";

interface WriterInput {
  profiles: EnrichedProfile[];
  plan: TaskPlan;
}

export async function runWriter(
  input: WriterInput,
  llm: LLMClient,
  budget: BudgetReport,
): Promise<WorkerResult<string[]>> {
  const warnings: string[] = [];
  const outputFiles: string[] = [];

  const taskSlug = input.plan.objective
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

  const outputPath = input.plan.outputPath || path.join(RESULTS_DIR, taskSlug);

  const payload: WritePayload = {
    objective: input.plan.objective,
    profiles: input.profiles,
    format: input.plan.outputFormat,
    outputPath,
    taskPlan: input.plan,
  };

  // For prose-heavy formats (markdown, notion), use LLM synthesis
  const needsProse = input.plan.outputFormat === "markdown" || input.plan.outputFormat === "notion";

  let report: string | undefined;
  if (needsProse && budget.llmCalls.used < budget.llmCalls.max) {
    try {
      const profileData = input.profiles.map((p) => ({
        name: p.candidate.name,
        fields: p.fields,
      }));

      const response = await llm.ask(
        writerSynthesizePrompt(input.plan.objective, profileData, input.plan.entityType),
        WRITER_SYSTEM,
      );
      budget.llmCalls.used++;
      report = response.text;
    } catch (err) {
      warnings.push(`LLM synthesis failed: ${err}. Using default template.`);
    }
  }

  // Write to target format(s)
  switch (input.plan.outputFormat) {
    case "markdown":
      outputFiles.push(...writeMarkdownOutput(payload, report, budget));
      break;
    case "notion":
      outputFiles.push(...writeNotionOutput(payload));
      break;
    case "csv":
      outputFiles.push(...writeCsvOutput(payload));
      // Also write markdown for review
      outputFiles.push(...writeMarkdownOutput(payload, report, budget));
      break;
    default:
      outputFiles.push(...writeMarkdownOutput(payload, report, budget));
  }

  return { ok: true, data: outputFiles, warnings };
}
