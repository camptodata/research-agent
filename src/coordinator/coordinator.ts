import * as readline from "readline";
import {
  LLMClient,
  TaskPlan,
  ClarificationResult,
  BudgetReport,
  ScoredCandidate,
  EnrichedProfile,
  RawCandidate,
} from "../types";
import { BUDGET_DEFAULTS } from "../config";
import { createLLMClient } from "../llm/client";
import { COORDINATOR_SYSTEM, coordinatorDecomposePrompt } from "../llm/prompts";
import { validateTaskPlan, getExecutionOrder } from "./taskPlan";
import { SerpClient } from "../blocks/sources/serp";
import { SpecterClient } from "../blocks/sources/specter";
import { initSharedFirecrawl, FirecrawlWebClient } from "../blocks/sources/web";
import { createLinkedInClient, LinkedInClient } from "../blocks/sources/linkedin";
import { detectGaps } from "../blocks/processing/gapDetector";
import { analyzeCrossEntity } from "../blocks/processing/crossEntityAnalyst";
import { runScout } from "../workers/scout";
import { runAnalyst } from "../workers/analyst";
import { runDeepResearcher } from "../workers/deepResearcher";
import { runProfileBuilder } from "../workers/profileBuilder";
import { runWriter } from "../workers/writer";
import { FIRECRAWL_API_KEY } from "../config";

// ── Coordinator ─────────────────────────────────────────────────────────────

export async function runCoordinator(task: string): Promise<void> {
  const llm = createLLMClient();

  console.log(`\n[Coordinator] Received task: "${task}"\n`);

  // Phase 1: Clarification + plan generation
  const plan = await clarifyAndPlan(task, llm);
  if (!plan) {
    console.error("[Coordinator] Failed to generate task plan.");
    return;
  }

  console.log(`[Coordinator] Plan generated:`);
  console.log(`  Objective: ${plan.objective}`);
  console.log(`  Entity type: ${plan.entityType}`);
  console.log(`  Steps: ${plan.steps.length}`);
  console.log(`  Output: ${plan.outputFormat}\n`);

  // Phase 2: Dispatch
  await dispatch(plan, llm);
}

// ── Clarification phase ─────────────────────────────────────────────────────

async function clarifyAndPlan(
  task: string,
  llm: LLMClient,
): Promise<TaskPlan | null> {
  let currentTask = task;
  const maxRounds = 3;

  for (let round = 0; round < maxRounds; round++) {
    try {
      const result = await llm.askJSON<ClarificationResult>(
        coordinatorDecomposePrompt(currentTask),
        COORDINATOR_SYSTEM,
      );

      if (result.type === "taskPlan" && result.plan) {
        const validation = validateTaskPlan(result.plan);
        if (!validation.valid) {
          console.error("[Coordinator] Invalid plan:", validation.errors);
          return null;
        }
        return result.plan;
      }

      if (result.type === "clarification" && result.question) {
        console.log(`[Coordinator] Clarification needed: ${result.question}`);
        const answer = await askUser(result.question);
        currentTask = `${currentTask}\n\nClarification: "${result.question}" → "${answer}"`;
      }
    } catch (err) {
      console.error(`[Coordinator] Plan generation failed (round ${round + 1}):`, err);
      if (round === maxRounds - 1) return null;
    }
  }

  return null;
}

// ── Dispatch loop ───────────────────────────────────────────────────────────

async function dispatch(plan: TaskPlan, llm: LLMClient): Promise<void> {
  // Initialize budget
  const budget: BudgetReport = {
    llmCalls: { used: 1, max: BUDGET_DEFAULTS.llmCalls }, // 1 used for planning
    serp: { used: 0, max: BUDGET_DEFAULTS.serpQueries },
    firecrawl: { used: 0, max: BUDGET_DEFAULTS.firecrawlCredits },
    linkedin: { used: 0, max: BUDGET_DEFAULTS.linkedinRequests },
    gapLoops: { used: 0, max: BUDGET_DEFAULTS.gapLoops },
    warnings: [],
  };

  // Initialize source clients
  const serp = new SerpClient(BUDGET_DEFAULTS.serpQueries);
  const specter = new SpecterClient();
  const firecrawl = FIRECRAWL_API_KEY
    ? initSharedFirecrawl(BUDGET_DEFAULTS.firecrawlCredits)
    : null;
  let linkedin: LinkedInClient;
  try {
    linkedin = createLinkedInClient();
  } catch {
    linkedin = { scrapeProfile: async () => null, scrapeCompanyPage: async () => null, getRequestsUsed: () => 0 };
  }

  // Execution state
  const stepResults = new Map<number, unknown>();

  // Execute in dependency order
  const layers = getExecutionOrder(plan.steps);

  for (const layer of layers) {
    const results = await Promise.allSettled(
      layer.map((stepIdx) =>
        executeStep(stepIdx, plan, stepResults, llm, budget, serp, specter, firecrawl, linkedin),
      ),
    );

    for (let i = 0; i < layer.length; i++) {
      const stepIdx = layer[i];
      const result = results[i];
      if (result.status === "fulfilled") {
        stepResults.set(stepIdx, result.value);
      } else {
        console.error(`[Coordinator] Step ${stepIdx} failed:`, result.reason);
        budget.warnings.push(`Step ${stepIdx} (${plan.steps[stepIdx].worker}) failed: ${result.reason}`);
      }
    }
  }

  // Print budget summary
  console.log("\n[Coordinator] Budget report:");
  console.log(`  LLM calls: ${budget.llmCalls.used}/${budget.llmCalls.max}`);
  console.log(`  SERP queries: ${budget.serp.used}/${budget.serp.max}`);
  console.log(`  Firecrawl credits: ${budget.firecrawl.used}/${budget.firecrawl.max}`);
  console.log(`  LinkedIn requests: ${budget.linkedin.used}/${budget.linkedin.max}`);
  console.log(`  Gap loops: ${budget.gapLoops.used}/${budget.gapLoops.max}`);
  if (budget.warnings.length > 0) {
    console.log(`  Warnings: ${budget.warnings.length}`);
    for (const w of budget.warnings) {
      console.log(`    - ${w}`);
    }
  }
}

// ── Execute a single step ───────────────────────────────────────────────────

async function executeStep(
  stepIdx: number,
  plan: TaskPlan,
  stepResults: Map<number, unknown>,
  llm: LLMClient,
  budget: BudgetReport,
  serp: SerpClient,
  specter: SpecterClient,
  firecrawl: FirecrawlWebClient | null,
  linkedin: LinkedInClient,
): Promise<unknown> {
  const step = plan.steps[stepIdx];
  console.log(`[Coordinator] Running step ${stepIdx}: ${step.worker}`);

  switch (step.worker) {
    case "scout": {
      const result = await runScout(
        { plan, targetedQueries: step.params.queries as string[] | undefined },
        llm,
        budget,
        serp,
        specter,
        firecrawl,
      );
      logWarnings(result.warnings);
      console.log(`  → Scout found ${result.data.length} raw candidates.`);

      return result.data;
    }

    case "analyst": {
      // Get candidates from dependency
      const depIdx = step.dependsOn?.[0];
      const rawCandidates = (depIdx !== undefined ? stepResults.get(depIdx) : []) as RawCandidate[];

      const result = await runAnalyst(
        { candidates: rawCandidates, plan },
        llm,
        budget,
      );
      logWarnings(result.warnings);
      console.log(`  → Analyst scored ${result.data.length} candidates.`);

      // Inject Gap Detector automatically
      const gaps = detectGaps(result.data, plan);
      if (gaps.length > 0 && budget.gapLoops.used < budget.gapLoops.max) {
        console.log(`  → Gap Detector found ${gaps.length} gaps. Re-running Scout...`);
        budget.gapLoops.used++;

        const gapQueries = gaps.flatMap((g) => g.suggestedQueries);
        const scoutResult = await runScout(
          { plan, targetedQueries: gapQueries },
          llm,
          budget,
          serp,
          specter,
          firecrawl,
        );
        logWarnings(scoutResult.warnings);

        // Merge and re-analyze
        const allCandidates = [...rawCandidates, ...scoutResult.data];
        const reResult = await runAnalyst(
          { candidates: allCandidates, plan },
          llm,
          budget,
        );
        logWarnings(reResult.warnings);
        console.log(`  → After gap fill: ${reResult.data.length} candidates.`);
        return reResult.data;
      }

      return result.data;
    }

    case "deepResearcher": {
      const depIdx = step.dependsOn?.[0];
      const candidates = (depIdx !== undefined ? stepResults.get(depIdx) : []) as ScoredCandidate[];

      const result = await runDeepResearcher(
        { candidates, plan, maxCandidates: step.params.maxCandidates as number | undefined },
        llm,
        budget,
        serp,
        specter,
        firecrawl,
      );
      logWarnings(result.warnings);
      console.log(`  → Deep Researcher enriched ${result.data.length} profiles.`);

      // Cross-Entity Analysis (deterministic)
      const crossReport = analyzeCrossEntity(result.data, plan);
      if (crossReport.patterns.length > 0) {
        console.log(`  → Cross-Entity patterns: ${crossReport.patterns.join("; ")}`);
      }
      if (crossReport.outliers.length > 0) {
        console.log(`  → Outliers: ${crossReport.outliers.map((o) => o.name).join(", ")}`);
      }

      return result.data;
    }

    case "profileBuilder": {
      const result = await runProfileBuilder(
        {
          people: step.params.people as Array<{ name: string; linkedinUrl?: string }> | undefined,
          companies: step.params.companies as Array<{ name: string; domain?: string }> | undefined,
        },
        budget,
        specter,
        linkedin,
      );
      logWarnings(result.warnings);
      console.log(`  → Profile Builder: ${result.data.people.length} people, ${result.data.companies.length} companies.`);
      return result.data;
    }

    case "writer": {
      // Find enriched profiles from any prior step (not just direct dependencies)
      let profiles: EnrichedProfile[] = [];
      for (const [, result] of stepResults) {
        if (Array.isArray(result) && result.length > 0 && result[0]?.candidate) {
          profiles = result as EnrichedProfile[];
        }
      }

      const result = await runWriter(
        { profiles, plan },
        llm,
        budget,
      );
      logWarnings(result.warnings);
      console.log(`  → Writer produced ${result.data.length} files:`);
      for (const f of result.data) {
        console.log(`    ${f}`);
      }
      return result.data;
    }

    default:
      throw new Error(`Unknown worker: ${step.worker}`);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function logWarnings(warnings: string[]): void {
  for (const w of warnings) {
    console.warn(`  ⚠ ${w}`);
  }
}

async function askUser(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`> ${question}\n> `, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}
