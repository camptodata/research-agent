import { LLMClient, RawCandidate, TaskPlan, WorkerResult, BudgetReport } from "../types";
import { SerpClient } from "../blocks/sources/serp";
import { SpecterClient } from "../blocks/sources/specter";
import { fetchPageContent, FirecrawlWebClient } from "../blocks/sources/web";
import { extractDomain } from "../blocks/processing/urlUtils";
import { SCOUT_SYSTEM, scoutQueryGenerationPrompt, scoutEntityExtractionPrompt } from "../llm/prompts";
import { isListArticleTitle } from "../blocks/processing/scoring";

interface ScoutInput {
  plan: TaskPlan;
  targetedQueries?: string[]; // For gap-detector re-runs
}

interface QueryPlan {
  queries: Array<{ query: string; source: "serp" | "specter"; rationale: string }>;
}

export async function runScout(
  input: ScoutInput,
  llm: LLMClient,
  budget: BudgetReport,
  serp: SerpClient,
  specter: SpecterClient,
  firecrawl: FirecrawlWebClient | null,
): Promise<WorkerResult<RawCandidate[]>> {
  const warnings: string[] = [];
  const candidates: RawCandidate[] = [];

  // Generate queries via LLM (1 call) — or use targeted queries from gap detector
  let queryPlans: QueryPlan["queries"];

  if (input.targetedQueries && input.targetedQueries.length > 0) {
    queryPlans = input.targetedQueries.map((q) => ({
      query: q,
      source: "serp" as const,
      rationale: "Targeted re-query from gap detector",
    }));
  } else {
    if (budget.llmCalls.used >= budget.llmCalls.max) {
      warnings.push("LLM budget exhausted — using fallback queries.");
      queryPlans = buildFallbackQueries(input.plan);
    } else {
      try {
        const parsed = await llm.askJSON<QueryPlan>(
          scoutQueryGenerationPrompt(input.plan),
          SCOUT_SYSTEM,
        );
        budget.llmCalls.used++;
        queryPlans = parsed.queries || [];
      } catch (err) {
        warnings.push(`LLM query generation failed: ${err}. Using fallback.`);
        queryPlans = buildFallbackQueries(input.plan);
      }
    }
  }

  // Execute SERP queries
  const serpQueries = queryPlans.filter((q) => q.source === "serp");
  for (const q of serpQueries) {
    if (!serp.hasQuota()) {
      warnings.push("SERP quota exhausted.");
      break;
    }
    budget.serp.used++;

    const results = await serp.search(q.query);
    for (const r of results) {
      candidates.push({
        name: extractNameFromTitle(r.title),
        entityType: input.plan.entityType,
        url: r.link,
        domain: extractDomain(r.link),
        snippet: r.snippet,
        source: "serp",
        sourceQuery: q.query,
        rawMetadata: { position: r.position, displayed_link: r.displayed_link },
      });
    }
  }

  // Extract real entity names from list-article candidates via LLM
  const listArticles = candidates.filter((c) => isListArticleTitle(c.name));
  if (listArticles.length > 0 && budget.llmCalls.used < budget.llmCalls.max) {
    try {
      const extracted = await llm.askJSON<{
        entities: Array<{ name: string; sourceIndex: number }>;
      }>(
        scoutEntityExtractionPrompt(
          listArticles.map((c) => ({ title: c.name, snippet: c.snippet })),
          input.plan.entityType,
        ),
        SCOUT_SYSTEM,
      );
      budget.llmCalls.used++;

      for (const entity of extracted.entities || []) {
        const sourceArticle = listArticles[entity.sourceIndex];
        if (!sourceArticle || !entity.name?.trim()) continue;
        candidates.push({
          name: entity.name.trim(),
          entityType: input.plan.entityType,
          url: sourceArticle.url, // link back to the list article
          domain: null, // will be resolved later
          snippet: sourceArticle.snippet,
          source: "serp",
          sourceQuery: sourceArticle.sourceQuery,
          rawMetadata: { extractedFrom: sourceArticle.name },
        });
      }

      // Remove the original list-article candidates — replaced by extracted entities
      const extractedSourceIndices = new Set(
        (extracted.entities || []).map((e) => e.sourceIndex),
      );
      for (const idx of extractedSourceIndices) {
        const article = listArticles[idx];
        if (!article) continue;
        const pos = candidates.indexOf(article);
        if (pos >= 0) candidates.splice(pos, 1);
      }
    } catch (err) {
      warnings.push(`Entity extraction from list articles failed: ${err}`);
    }
  }

  // Execute Specter queries
  const specterQueries = queryPlans.filter((q) => q.source === "specter");
  for (const q of specterQueries) {
    try {
      const results = await specter.searchCompany(q.query);
      for (const r of results) {
        candidates.push({
          name: r.name,
          entityType: input.plan.entityType,
          url: r.domain ? `https://${r.domain}` : null,
          domain: r.domain,
          snippet: r.tagline || r.description || "",
          source: "specter",
          sourceQuery: q.query,
          rawMetadata: {
            specterId: r.id,
            founded_year: r.founded_year,
            hq_country: r.hq_country,
          },
        });
      }
    } catch (err) {
      warnings.push(`Specter search failed for "${q.query}": ${err}`);
    }
  }

  // Optional: Firecrawl site mapping for specific targets
  if (firecrawl && input.plan.scope.criteria?.some((c) => c.includes("site:"))) {
    // Not implemented yet — would use firecrawl map endpoint
  }

  return { ok: true, data: candidates, warnings };
}

// ── Fallback queries when LLM unavailable ───────────────────────────────────

function buildFallbackQueries(
  plan: TaskPlan,
): QueryPlan["queries"] {
  const queries: QueryPlan["queries"] = [];
  const entity = plan.entityType;

  for (const geo of plan.scope.geography || ["global"]) {
    queries.push({
      query: `top ${entity}s ${geo} ${plan.scope.sectors?.join(" ") || ""}`.trim(),
      source: "serp",
      rationale: "Fallback broad query",
    });
    const currentYear = new Date().getFullYear();
    queries.push({
      query: `${entity} ${geo} ${currentYear - 1} ${currentYear}`,
      source: "serp",
      rationale: "Fallback recent query",
    });
    queries.push({
      query: `${geo} ${entity}`,
      source: "specter",
      rationale: "Fallback Specter query",
    });
  }

  return queries;
}

// ── Extract entity name from SERP title ─────────────────────────────────────

function extractNameFromTitle(title: string): string {
  // Remove common suffixes like " - Crunchbase" or " | LinkedIn"
  return title
    .replace(/\s*[-|–—]\s*(Crunchbase|LinkedIn|PitchBook|AngelList|Wellfound|Dealroom|Wikipedia|Forbes|TechCrunch).*$/i, "")
    .replace(/\s*[-|–—]\s*[^-|–—]+$/, "")
    .trim() || title;
}
