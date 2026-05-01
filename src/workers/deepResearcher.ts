import {
  LLMClient,
  ScoredCandidate,
  EnrichedProfile,
  TaskPlan,
  WorkerResult,
  BudgetReport,
} from "../types";
import { SerpClient } from "../blocks/sources/serp";
import { SpecterClient } from "../blocks/sources/specter";
import { fetchPageContent, FirecrawlWebClient } from "../blocks/sources/web";
import { DEEP_RESEARCHER_SYSTEM, deepResearcherSynthesizePrompt } from "../llm/prompts";
import { isListArticleTitle } from "../blocks/processing/scoring";

interface DeepResearcherInput {
  candidates: ScoredCandidate[];
  plan: TaskPlan;
  maxCandidates?: number;
}

export async function runDeepResearcher(
  input: DeepResearcherInput,
  llm: LLMClient,
  budget: BudgetReport,
  serp: SerpClient,
  specter: SpecterClient,
  firecrawl: FirecrawlWebClient | null,
): Promise<WorkerResult<EnrichedProfile[]>> {
  const warnings: string[] = [];
  const profiles: EnrichedProfile[] = [];

  const maxCandidates = input.maxCandidates ?? input.plan.scope.count ?? 10;
  const shortlist = input.candidates.slice(0, maxCandidates);

  for (const candidate of shortlist) {
    // Skip list-article candidates — not real entities, waste of budget
    if (isListArticleTitle(candidate.name)) {
      warnings.push(`Skipped list article "${candidate.name}" — not a real entity.`);
      continue;
    }

    try {
      const profile = await enrichCandidate(
        candidate,
        input.plan,
        llm,
        budget,
        serp,
        specter,
        firecrawl,
        warnings,
      );
      profiles.push(profile);
    } catch (err) {
      warnings.push(`Failed to enrich ${candidate.name}: ${err}`);
      // Still include a bare profile
      profiles.push({
        candidate,
        fields: {},
        narrative: null,
        sourceAttribution: [],
      });
    }
  }

  return { ok: true, data: profiles, warnings };
}

// ── Per-candidate enrichment ────────────────────────────────────────────────

async function enrichCandidate(
  candidate: ScoredCandidate,
  plan: TaskPlan,
  llm: LLMClient,
  budget: BudgetReport,
  serp: SerpClient,
  specter: SpecterClient,
  firecrawl: FirecrawlWebClient | null,
  warnings: string[],
): Promise<EnrichedProfile> {
  const scrapedContent: string[] = [];
  const sourceAttribution: EnrichedProfile["sourceAttribution"] = [];

  // 1. Scrape known URLs
  for (const url of candidate.urls.slice(0, 3)) {
    const result = await fetchPageContent(url, firecrawl);
    if (result.usedFirecrawl) budget.firecrawl.used++;
    if (result.ok) {
      scrapedContent.push(`[${result.title}] (${url})\n${result.excerpt}`);
    }
  }

  // 2. Specter enrichment
  let specterData: string | null = null;
  if (candidate.domain) {
    const company = await specter.enrichCompany({ domain: candidate.domain });
    if (company) {
      specterData = JSON.stringify(company, null, 2);
      sourceAttribution.push({ field: "specter_enrichment", source: "Specter API" });
    }
  }

  // 3. Targeted SERP search
  if (serp.hasQuota() && scrapedContent.length < 2) {
    budget.serp.used++;
    const results = await serp.search(`"${candidate.name}" ${plan.entityType}`);
    for (const r of results.slice(0, 3)) {
      const fetched = await fetchPageContent(r.link, firecrawl);
      if (fetched.usedFirecrawl) budget.firecrawl.used++;
      if (fetched.ok) {
        scrapedContent.push(`[${fetched.title}] (${r.link})\n${fetched.excerpt}`);
      }
    }
  }

  // 4. LLM synthesis (1 call per candidate — skip if budget exhausted or enough structured data)
  let fields: Record<string, unknown> = {};
  let narrative: string | null = null;

  if (specterData && scrapedContent.length === 0) {
    // Pure structured data — extract fields directly, no LLM needed
    try {
      const parsed = JSON.parse(specterData);
      fields = extractFieldsFromSpecter(parsed);
      narrative = parsed.description || parsed.tagline || null;
    } catch {
      // Fall through to LLM
    }
  }

  if (
    Object.keys(fields).length < 3 &&
    (scrapedContent.length > 0 || specterData) &&
    budget.llmCalls.used < budget.llmCalls.max
  ) {
    try {
      const criteria = plan.scope.criteria || [];
      const result = await llm.askJSON<{
        fields: Record<string, unknown>;
        narrative: string;
        sourceMapping: Array<{ field: string; source: string; confidence: string }>;
      }>(
        deepResearcherSynthesizePrompt(
          candidate.name,
          plan.entityType,
          scrapedContent,
          specterData,
          criteria,
        ),
        DEEP_RESEARCHER_SYSTEM,
      );
      budget.llmCalls.used++;

      fields = result.fields || {};
      narrative = result.narrative || null;

      for (const mapping of result.sourceMapping || []) {
        sourceAttribution.push({
          field: mapping.field,
          source: mapping.source,
        });
      }
    } catch (err) {
      warnings.push(`LLM synthesis failed for ${candidate.name}: ${err}`);
    }
  } else if (Object.keys(fields).length < 3) {
    warnings.push(`Insufficient data and LLM budget for ${candidate.name}.`);
  }

  return { candidate, fields, narrative, sourceAttribution };
}

// ── Extract fields from Specter data (no LLM) ──────────────────────────────

function extractFieldsFromSpecter(data: any): Record<string, unknown> {
  const fields: Record<string, unknown> = {};

  if (data.name) fields.name = data.name;
  if (data.description) fields.description = data.description;
  if (data.tagline) fields.tagline = data.tagline;
  if (data.founded_year) fields.founded_year = data.founded_year;
  if (data.hq_city) fields.location = `${data.hq_city}, ${data.hq_country || ""}`.trim();
  if (data.growth_stage) fields.stage = data.growth_stage;
  if (data.sector) fields.sector = data.sector;
  if (data.funding?.total_raised) fields.funding_total = data.funding.total_raised;
  if (data.traction_metrics?.employee_count) fields.employee_count = data.traction_metrics.employee_count;
  if (data.highlights?.length) fields.highlights = data.highlights;
  if (data.investors?.length) fields.investors = data.investors;
  if (data.founder_info?.length) {
    fields.key_people = data.founder_info.map((f: any) => f.name);
  }

  return fields;
}
