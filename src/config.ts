import * as dotenv from "dotenv";
import * as path from "path";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

// ── LLM Backend ─────────────────────────────────────────────────────────────

export const LLM_BACKEND: "cli" | "api" =
  (process.env.LLM_BACKEND as "cli" | "api") || "cli";

export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || "";

// ── Source API Keys ─────────────────────────────────────────────────────────

export const SERPAPI_KEY = process.env.SERPAPI_KEY || "";
export const FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || "";
export const SPECTER_API_KEY = process.env.SPECTER_API_KEY || "";

// ── Notion (stub) ───────────────────────────────────────────────────────────

export const NOTION_API_KEY = process.env.NOTION_API_KEY || "";

// ── Output Backend ──────────────────────────────────────────────────────────

export const OUTPUT_BACKEND: string = process.env.OUTPUT_BACKEND || "markdown";

// ── Specter ─────────────────────────────────────────────────────────────────

export const SPECTER_BASE_URL = "https://app.tryspecter.com/api/v1";
export const SPECTER_RATE_LIMIT = 15;
export const SPECTER_CACHE_TTL_MS = 30 * 60 * 1000;

// ── SERP ────────────────────────────────────────────────────────────────────

export const SERP_DEFAULTS = { hl: "en", gl: "us", num: 10 };

// ── LinkedIn ────────────────────────────────────────────────────────────────

export const LINKEDIN_LI_AT = process.env.LINKEDIN_LI_AT || "";
export const LINKEDIN_JSESSIONID = process.env.LINKEDIN_JSESSIONID || "";
export const LINKEDIN_RATE_LIMIT = 0.2;
export const LINKEDIN_CACHE_TTL_MS = 60 * 60 * 1000;

// ── Web fetch ───────────────────────────────────────────────────────────────

export const WEB_FETCH_TIMEOUT_MS = 10_000;
export const WEB_FETCH_MAX_BODY_BYTES = 1_000_000;

export const BLOCKED_CONTENT_TYPES = [
  "application/pdf",
  "audio/",
  "video/",
  "image/",
];

// ── Budget defaults ─────────────────────────────────────────────────────────

export const BUDGET_DEFAULTS = {
  llmCalls: 20,
  serpQueries: 50,
  firecrawlCredits: 40,
  linkedinRequests: 10,
  gapLoops: 2,
} as const;

// ── Scoring weights ─────────────────────────────────────────────────────────

export const COMPANY_IDENTITY_WEIGHTS = {
  domainMatch: 0.35,
  companyName: 0.25,
  founderCoOccurrence: 0.20,
  sector: 0.15,
  stage: 0.05,
} as const;

// ── Results directory ───────────────────────────────────────────────────────

export const RESULTS_DIR = path.resolve(__dirname, "../results");
