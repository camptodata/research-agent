import {
  LLMClient,
  RawCandidate,
  ScoredCandidate,
  TaskPlan,
  WorkerResult,
  BudgetReport,
} from "../types";
import { reconcileCandidates } from "../blocks/processing/reconciler";
import { scoreCandidateRelevance } from "../blocks/processing/scoring";
import { ANALYST_SYSTEM, analystClassifyPrompt } from "../llm/prompts";
import { clamp01 } from "../blocks/processing/urlUtils";

interface AnalystInput {
  candidates: RawCandidate[];
  plan: TaskPlan;
}

interface ClassificationResult {
  classifications: Array<{
    index: number;
    include: boolean;
    confidence: number;
    reason: string;
  }>;
}

export async function runAnalyst(
  input: AnalystInput,
  llm: LLMClient,
  budget: BudgetReport,
): Promise<WorkerResult<ScoredCandidate[]>> {
  const warnings: string[] = [];

  // Step 1: Reconcile (dedup + merge) — deterministic, no LLM
  const reconciled = reconcileCandidates(input.candidates);

  // Step 2: Score each candidate — deterministic
  const criteria = input.plan.scope.criteria || [];
  for (const candidate of reconciled) {
    // Use preserved snippets from reconciler (stored in rawMetadata._snippets)
    const snippets = (candidate.rawMetadata._snippets as string[]) || [];
    const combinedSnippet = snippets.join(" ");

    const relevanceScores = candidate.urls.map((url) =>
      scoreCandidateRelevance(
        candidate.name,
        input.plan.entityType,
        url,
        candidate.name, // title — use candidate name as proxy
        combinedSnippet,
        criteria,
      ),
    );
    const bestRelevance =
      relevanceScores.length > 0 ? Math.max(...relevanceScores) : 0.3;

    candidate.scoreBreakdown.relevance = bestRelevance;
    candidate.scoreBreakdown.confidence = computeConfidence(candidate);
    candidate.score = clamp01(
      candidate.scoreBreakdown.relevance * 0.4 +
        candidate.scoreBreakdown.confidence * 0.35 +
        candidate.scoreBreakdown.sourceDiversity * 0.25,
    );

    // Geographic contradiction penalty
    if (input.plan.scope.geography?.length) {
      const geoTerms = input.plan.scope.geography.map((g) => g.toLowerCase());
      const candidateText = `${combinedSnippet} ${candidate.domain || ""} ${
        (candidate.rawMetadata.hq_country as string) || ""
      } ${(candidate.rawMetadata.hq_city as string) || ""} ${
        (candidate.rawMetadata.location as string) || ""
      }`.toLowerCase();

      const contradictionPatterns = [
        /\b(?:based|headquartered|hq)\s+in\s+([a-z][a-z\s]{0,40})/g,
        /\b(?:founded|started)\s+in\s+([a-z][a-z\s]{0,40})/g,
      ];

      let hasContradiction = false;
      for (const pattern of contradictionPatterns) {
        let match;
        while ((match = pattern.exec(candidateText)) !== null) {
          // Take only the first 4 words of the match to avoid capturing non-location text
          const location = match[1].trim().split(/\s+/).slice(0, 4).join(" ");
          if (location.length > 2 && !geoTerms.some((g) => location.includes(g))) {
            hasContradiction = true;
            break;
          }
        }
        if (hasContradiction) break;
      }

      if (hasContradiction) {
        candidate.score *= 0.3;
        candidate.reasons.push("geographic_contradiction");
      }
    }

    // Identify gaps
    candidate.gaps = identifyGaps(candidate, input.plan);
  }

  // Step 3: Sort by score
  reconciled.sort((a, b) => b.score - a.score);

  // Step 4: LLM call for ambiguous candidates (1 call)
  const ambiguous = reconciled.filter(
    (c) => c.score >= 0.15 && c.score <= 0.65 && c.scoreBreakdown.confidence < 0.5,
  );

  if (ambiguous.length > 0 && budget.llmCalls.used < budget.llmCalls.max) {
    try {
      const toClassify = ambiguous.slice(0, 15).map((c) => ({
        name: c.name,
        snippet: ((c.rawMetadata._snippets as string[]) || []).join(" ").slice(0, 300) || "",
        score: c.score,
        gaps: c.gaps,
      }));

      const result = await llm.askJSON<ClassificationResult>(
        analystClassifyPrompt(toClassify, criteria),
        ANALYST_SYSTEM,
      );
      budget.llmCalls.used++;

      for (const classification of result.classifications || []) {
        const candidate = ambiguous[classification.index - 1];
        if (!candidate) continue;

        if (classification.include) {
          candidate.scoreBreakdown.confidence = Math.max(
            candidate.scoreBreakdown.confidence,
            classification.confidence,
          );
          candidate.score = clamp01(
            candidate.scoreBreakdown.relevance * 0.4 +
              candidate.scoreBreakdown.confidence * 0.35 +
              candidate.scoreBreakdown.sourceDiversity * 0.25,
          );
          candidate.reasons.push(classification.reason);
        } else {
          candidate.score = 0;
          candidate.reasons.push(`Excluded: ${classification.reason}`);
        }
      }
    } catch (err) {
      warnings.push(`LLM classification failed: ${err}. Keeping automated scores.`);
    }
  } else if (ambiguous.length > 0) {
    warnings.push(
      `${ambiguous.length} ambiguous candidates not classified — LLM budget exhausted.`,
    );
  }

  // Re-sort after classification
  reconciled.sort((a, b) => b.score - a.score);

  // Filter out zero-score candidates
  const filtered = reconciled.filter((c) => c.score > 0);

  return { ok: true, data: filtered, warnings };
}

// ── Confidence computation ──────────────────────────────────────────────────

function computeConfidence(candidate: ScoredCandidate): number {
  let conf = 0;

  // Primary domain gives baseline confidence
  if (candidate.domain) conf += 0.15;

  // Multiple sources = much higher confidence
  conf += candidate.scoreBreakdown.sourceDiversity * 0.2;

  // Multiple unique URLs = more data points (diminishing returns)
  conf += Math.min(candidate.urls.length * 0.06, 0.18);

  // Metadata quality signals — reward structured data, not just key count
  const meta = candidate.rawMetadata;
  if (meta.founded_year || meta.founding_year) conf += 0.08;
  if (meta.funding || meta.funding_total || meta.total_raised) conf += 0.08;
  if (meta.hq_city || meta.hq_country || meta.location) conf += 0.06;
  if (meta.employee_count || meta.traction_metrics) conf += 0.05;
  if (meta.specterId) conf += 0.10; // Specter match = strong structured signal
  if (meta.extractedFrom) conf -= 0.05; // Extracted from list article = less certain

  // Snippet quality — multiple unique snippets = more evidence
  const snippets = (meta._snippets as string[]) || [];
  const uniqueSnippets = new Set(snippets.map((s) => s.slice(0, 80))).size;
  conf += Math.min(uniqueSnippets * 0.04, 0.12);

  return clamp01(conf);
}

// ── Gap identification ──────────────────────────────────────────────────────

function identifyGaps(candidate: ScoredCandidate, plan: TaskPlan): string[] {
  const gaps: string[] = [];

  if (!candidate.domain) gaps.push("missing_domain");
  if (candidate.urls.length === 0) gaps.push("no_urls");
  if (candidate.sources.length === 1) gaps.push("single_source");

  // Entity-type specific gaps
  if (plan.entityType === "vc") {
    if (!candidate.rawMetadata.fund_size) gaps.push("missing_fund_size");
  }
  if (plan.entityType === "startup") {
    if (!candidate.rawMetadata.founded_year) gaps.push("missing_founded_year");
    if (!candidate.rawMetadata.funding) gaps.push("missing_funding");
  }

  return gaps;
}
