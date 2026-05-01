// ── Task Plan (Coordinator output) ──────────────────────────────────────────

export interface TaskPlan {
  objective: string;
  entityType: string; // "organization" | "person" | "topic" | "market" | "memo" | etc.
  scope: {
    geography?: string[];
    sectors?: string[];
    timeRange?: string;
    count?: number;
    criteria?: string[];
  };
  steps: TaskStep[];
  outputFormat: "markdown" | "notion" | "csv";
  outputPath?: string;
}

export interface TaskStep {
  worker: "scout" | "analyst" | "deepResearcher" | "profileBuilder" | "writer";
  params: Record<string, unknown>;
  dependsOn?: number[]; // indices of prior steps
}

// ── Scout output ────────────────────────────────────────────────────────────

export interface RawCandidate {
  name: string;
  entityType: string;
  url: string | null;
  domain: string | null;
  snippet: string;
  source: "serp" | "specter" | "firecrawl" | "linkedin";
  sourceQuery: string;
  rawMetadata: Record<string, unknown>;
}

// ── After Reconciler + Analyst ──────────────────────────────────────────────

export interface ScoredCandidate {
  id: string; // deterministic hash of name + domain
  name: string;
  entityType: string;
  urls: string[];
  domain: string | null;
  score: number;
  scoreBreakdown: {
    relevance: number;
    confidence: number;
    sourceDiversity: number;
  };
  reasons: string[];
  sources: string[];
  gaps: string[];
  rawMetadata: Record<string, unknown>;
}

// ── After Deep Researcher ───────────────────────────────────────────────────

export interface EnrichedProfile {
  candidate: ScoredCandidate;
  fields: Record<string, unknown>; // task-dependent structured data
  narrative: string | null;
  sourceAttribution: Array<{
    field: string;
    source: string;
    url?: string;
  }>;
}

// ── Writer input ────────────────────────────────────────────────────────────

export interface WritePayload {
  objective: string;
  profiles: EnrichedProfile[];
  format: "markdown" | "notion" | "csv";
  outputPath: string;
  taskPlan: TaskPlan;
}

// ── Budget tracking ─────────────────────────────────────────────────────────

export interface BudgetReport {
  llmCalls: { used: number; max: number };
  serp: { used: number; max: number };
  firecrawl: { used: number; max: number };
  linkedin: { used: number; max: number };
  gapLoops: { used: number; max: number };
  warnings: string[];
}

// ── Gap Detector ────────────────────────────────────────────────────────────

export interface GapReport {
  type: "count" | "fields" | "quality";
  description: string;
  suggestedQueries: string[];
  affectedCandidates?: string[]; // candidate IDs
}

// ── LLM Client ──────────────────────────────────────────────────────────────

export interface LLMResponse {
  text: string;
  tokensUsed?: number;
}

export interface LLMClient {
  ask(prompt: string, systemPrompt?: string): Promise<LLMResponse>;
  askJSON<T>(prompt: string, systemPrompt?: string): Promise<T>;
}

// ── Coordinator clarification ───────────────────────────────────────────────

export interface ClarificationResult {
  type: "clarification" | "taskPlan";
  question?: string;
  plan?: TaskPlan;
}

// ── Source types ─────────────────────────────────────────────────────────────

export interface SerpResult {
  position: number;
  title: string;
  link: string;
  snippet: string;
  displayed_link?: string;
}

export interface FetchResult {
  ok: boolean;
  reason: string;
  excerpt: string;
  title: string;
  usedFirecrawl?: boolean;
}

// ── Specter types ───────────────────────────────────────────────────────────

export interface SpecterFundingRound {
  date: string | null;
  type: string | null;
  amount: number | null;
  currency: string;
  investors: string[];
}

export interface SpecterTractionMetrics {
  employee_count: number | null;
  employee_growth_6m: number | null;
  employee_growth_12m: number | null;
  web_traffic_monthly: number | null;
  web_traffic_growth_3m: number | null;
  app_downloads: number | null;
}

export interface SpecterCompany {
  id: string;
  name: string;
  domain: string | null;
  linkedin_url: string | null;
  tagline: string | null;
  description: string | null;
  founded_year: number | null;
  hq_city: string | null;
  hq_country: string | null;
  growth_stage: string | null;
  sector: string | null;
  sub_sector: string | null;
  funding: {
    total_raised: number | null;
    currency: string;
    last_funding_type: string | null;
    rounds: SpecterFundingRound[];
  } | null;
  traction_metrics: SpecterTractionMetrics | null;
  founder_info: Array<{
    name: string;
    linkedin_url: string | null;
    specter_person_id: string | null;
  }>;
  news: Array<{
    date: string;
    title: string;
    url: string;
    publisher: string | null;
  }>;
  highlights: string[];
  investors: string[];
}

export interface SpecterPerson {
  id: string;
  full_name: string;
  linkedin_url: string | null;
  location: string | null;
  headline: string | null;
  experience: Array<{
    company: string;
    title: string;
    start_date: string | null;
    end_date: string | null;
    is_current: boolean;
  }>;
  education: Array<{
    institution: string;
    degree: string | null;
    field: string | null;
    start_year: number | null;
    end_year: number | null;
  }>;
  skills: string[];
  highlights: string[];
}

// ── LinkedIn types ──────────────────────────────────────────────────────────

export interface LinkedInProfile {
  name: string;
  headline: string | null;
  location: string | null;
  experience: Array<{
    company: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
  }>;
  education: Array<{
    institution: string;
    degree: string | null;
    field: string | null;
  }>;
}

export interface LinkedInCompanyPage {
  description: string;
  employeeCount: number;
}

// ── Person / Company profiles (Profile Builder output) ──────────────────────

export interface PersonProfile {
  name: string;
  linkedinUrl: string | null;
  headline: string | null;
  location: string | null;
  experience: Array<{
    company: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
  }>;
  education: Array<{
    institution: string;
    degree: string | null;
    field: string | null;
  }>;
  specterData: SpecterPerson | null;
}

export interface CompanyProfile {
  name: string;
  domain: string | null;
  description: string | null;
  sector: string | null;
  stage: string | null;
  fundingTotal: number | null;
  employeeCount: number | null;
  founders: string[];
  specterData: SpecterCompany | null;
  linkedinData: LinkedInCompanyPage | null;
}

// ── Worker result wrapper ───────────────────────────────────────────────────

export interface WorkerResult<T> {
  ok: boolean;
  data: T;
  warnings: string[];
}
