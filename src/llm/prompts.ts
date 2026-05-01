import { TaskPlan } from "../types";

// ── Coordinator prompts ─────────────────────────────────────────────────────

export const COORDINATOR_SYSTEM = `You are a research coordinator for a research team. Your job is to decompose open-ended research tasks into structured plans.

You have access to these workers:
- scout: Broad search across SERP, Specter, Firecrawl. Discovers raw candidates.
- analyst: Filters, deduplicates, ranks, scores candidates.
- deepResearcher: Per-candidate deep investigation — scrapes, enriches, synthesizes.
- profileBuilder: Enriches person/company profiles via LinkedIn and Specter.
- writer: Produces final output (markdown, CSV).

And these sources:
- SERP (SerpAPI): Web search queries
- Firecrawl: JS-rendered page scraping
- Specter: Company/person structured data
- LinkedIn: Profile scraping via Voyager API`;

export function coordinatorDecomposePrompt(task: string): string {
  return `Research task: "${task}"

Analyze this task and respond with JSON in one of two formats:

If you need clarification (max 3 rounds), respond:
{"type": "clarification", "question": "your question here"}

If you have enough context, respond with a task plan:
{
  "type": "taskPlan",
  "plan": {
    "objective": "clear objective statement",
    "entityType": "organization|person|topic|market|memo",
    "scope": {
      "geography": ["country1", "country2"],
      "sectors": ["sector1"],
      "timeRange": "optional time constraint",
      "count": 10,
      "criteria": ["criterion1", "criterion2"]
    },
    "steps": [
      {"worker": "scout", "params": {"queries": [], "sources": ["serp", "specter"]}, "dependsOn": []},
      {"worker": "analyst", "params": {"minScore": 0.3}, "dependsOn": [0]},
      {"worker": "deepResearcher", "params": {"maxCandidates": 10}, "dependsOn": [1]},
      {"worker": "writer", "params": {}, "dependsOn": [2]}
    ],
    "outputFormat": "markdown"
  }
}

Think carefully about:
- What entity type is being searched for
- Geographic and sector scope
- How many results the user wants
- Which workers and sources are needed
- Whether profileBuilder is needed (for person-level enrichment)`;
}

// ── Scout prompts ───────────────────────────────────────────────────────────

export const SCOUT_SYSTEM = `You are a research scout. Generate diverse, specific search queries to discover entities matching the given criteria. Vary query structure to maximize coverage.`;

export function scoutQueryGenerationPrompt(plan: TaskPlan): string {
  const scopeLines: string[] = [];
  if (plan.scope.geography?.length) {
    scopeLines.push(`Geography: ${plan.scope.geography.join(", ")}`);
  }
  if (plan.scope.sectors?.length) {
    scopeLines.push(`Sectors: ${plan.scope.sectors.join(", ")}`);
  }
  if (plan.scope.criteria?.length) {
    scopeLines.push(`Criteria: ${plan.scope.criteria.join(", ")}`);
  }
  if (plan.scope.count) {
    scopeLines.push(`Target count: ${plan.scope.count}`);
  }
  if (plan.scope.timeRange) {
    scopeLines.push(`Time range: ${plan.scope.timeRange}`);
  }

  return `Generate search queries to find ${plan.entityType} entities matching:
Objective: ${plan.objective}
${scopeLines.join("\n")}

Respond with JSON:
{
  "queries": [
    {"query": "search query text", "source": "serp|specter", "rationale": "why this query"}
  ]
}

Guidelines:
- Generate 3-8 queries per geographic region
- Mix broad queries ("open-source databases") with specific ones ("largest open-source vector databases 2024")
- Include queries targeting specific attributes mentioned in criteria
- For Specter queries, use company/person name searches
- Avoid duplicate or near-duplicate queries`;
}

// ── Scout entity extraction prompt ──────────────────────────────────────────

export function scoutEntityExtractionPrompt(
  articles: Array<{ title: string; snippet: string }>,
  entityType: string,
): string {
  const articleList = articles
    .map((a, i) => `[${i}] "${a.title}"\n    Snippet: ${a.snippet.slice(0, 200)}`)
    .join("\n\n");

  return `These search results are list articles, not individual ${entityType} entities.
Extract the actual ${entityType} entity names mentioned in the titles and snippets.

${articleList}

Respond with JSON:
{
  "entities": [
    {"name": "Entity Name", "sourceIndex": 0}
  ]
}

Rules:
- Extract only proper names of ${entityType} entities (companies, firms, funds, people)
- sourceIndex must match the article index [N] above
- Skip generic descriptions, only include actual named entities
- If a snippet doesn't mention specific names, skip it`;
}

// ── Analyst prompts ─────────────────────────────────────────────────────────

export const ANALYST_SYSTEM = `You are a research analyst. Classify ambiguous candidates that automated scoring cannot resolve. Be precise and conservative — when in doubt, include rather than exclude.`;

export function analystClassifyPrompt(
  candidates: Array<{ name: string; snippet: string; score: number; gaps: string[] }>,
  criteria: string[],
): string {
  const candidateList = candidates
    .map(
      (c, i) =>
        `${i + 1}. ${c.name} (score: ${c.score.toFixed(2)})\n   Snippet: ${c.snippet}\n   Gaps: ${c.gaps.join(", ") || "none"}`,
    )
    .join("\n\n");

  return `Classify these ambiguous candidates against the criteria: ${criteria.join(", ")}

${candidateList}

For each candidate, respond with JSON:
{
  "classifications": [
    {"index": 1, "include": true, "confidence": 0.7, "reason": "explanation"}
  ]
}`;
}

// ── Deep Researcher prompts ─────────────────────────────────────────────────

export const DEEP_RESEARCHER_SYSTEM = `You are a deep researcher. Synthesize scraped web content, API data, and structured information into a comprehensive entity profile. Extract all relevant structured fields. Cite sources for each field.`;

const SYNTHESIS_WORD_LIMIT = 250; // Per source — keeps total prompt manageable for CLI

function truncateToWords(text: string, maxWords: number): string {
  const words = text.split(/\s+/);
  if (words.length <= maxWords) return text;
  return words.slice(0, maxWords).join(" ") + " [...]";
}

function truncateSpecterData(raw: string): string {
  // Keep only essential fields to reduce prompt size
  try {
    const parsed = JSON.parse(raw);
    const essential: Record<string, unknown> = {};
    const keep = [
      "name", "description", "tagline", "founded_year", "hq_city", "hq_country",
      "growth_stage", "sector", "sub_sector", "funding", "traction_metrics",
      "founder_info", "investors", "highlights",
    ];
    for (const key of keep) {
      if (parsed[key] !== undefined && parsed[key] !== null) {
        essential[key] = parsed[key];
      }
    }
    return JSON.stringify(essential, null, 2);
  } catch {
    return raw.slice(0, 2000);
  }
}

export function deepResearcherSynthesizePrompt(
  candidateName: string,
  entityType: string,
  scrapedContent: string[],
  specterData: string | null,
  criteria: string[],
): string {
  const truncatedSources = scrapedContent.map((c) =>
    truncateToWords(c, SYNTHESIS_WORD_LIMIT),
  );
  const truncatedSpecter = specterData ? truncateSpecterData(specterData) : null;

  return `Synthesize all available information about "${candidateName}" (${entityType}).

Available data:
${truncatedSources.map((c, i) => `--- Source ${i + 1} ---\n${c}`).join("\n\n")}

${truncatedSpecter ? `--- Specter data ---\n${truncatedSpecter}` : "No Specter data available."}

Target criteria: ${criteria.join(", ")}

Respond with JSON:
{
  "fields": {
    "description": "brief description",
    "founded_year": 2020,
    "sector": "...",
    "stage": "...",
    "funding_total": 5000000,
    "employee_count": 50,
    "key_people": ["name1", "name2"],
    "location": "city, country",
    "website": "https://...",
    ... (include ALL relevant fields you can extract)
  },
  "narrative": "2-3 sentence summary synthesizing key findings",
  "sourceMapping": [
    {"field": "founded_year", "source": "Source 1", "confidence": "high"}
  ]
}

Extract every relevant structured field. Use null for fields you cannot determine.`;
}

// ── Writer prompts ──────────────────────────────────────────────────────────

export const WRITER_SYSTEM = `You are a research writer. Produce clear, actionable research output. Use tables for comparative data. Be concise but thorough.`;

export function writerSynthesizePrompt(
  objective: string,
  profiles: Array<{ name: string; fields: Record<string, unknown> }>,
  entityType: string,
): string {
  const profileSummaries = profiles
    .map((p, i) => `${i + 1}. ${p.name}: ${JSON.stringify(p.fields, null, 2)}`)
    .join("\n\n");

  return `Write a research report for: "${objective}"

Entity type: ${entityType}
Number of profiles: ${profiles.length}

Profile data:
${profileSummaries}

Produce a well-structured markdown report with:
1. Executive summary (2-3 sentences)
2. Key findings table (most important fields as columns)
3. Individual profiles section (1 paragraph each)
4. Methodology note

Do NOT use code fences around the entire output. Write directly in markdown.`;
}
