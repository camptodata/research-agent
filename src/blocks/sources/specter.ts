import axios, { AxiosInstance, AxiosError } from "axios";
import {
  SPECTER_BASE_URL,
  SPECTER_API_KEY,
  SPECTER_RATE_LIMIT,
  SPECTER_CACHE_TTL_MS,
} from "../../config";
import { SpecterCompany, SpecterPerson } from "../../types";

// ── Helpers ─────────────────────────────────────────────────────────────────

function cacheKey(method: string, params: Record<string, unknown>): string {
  return `${method}:${JSON.stringify(params)}`;
}

interface CacheEntry {
  data: unknown;
  ts: number;
}

// ── Raw API response types ──────────────────────────────────────────────────

interface RawSpecterCompanyEnrich {
  id: string;
  organization_name: string;
  description: string | null;
  tagline: string | null;
  founded_year: number | null;
  growth_stage: string | null;
  employee_count: number | null;
  revenue_estimate_usd: number | null;
  founders: string[];
  investors: string[];
  highlights: string[];
  industry: string[] | null;
  tech_verticals: string[][] | null;
  website: { domain: string; url: string; domain_aliases?: string[] } | null;
  hq: { city: string; state: string; country: string; region: string } | null;
  socials: {
    linkedin?: { url: string; follower_count?: number };
    [key: string]: unknown;
  } | null;
  funding: {
    total_funding_usd: number | null;
    last_funding_usd: number | null;
    last_funding_date: string | null;
    last_funding_type: string | null;
    round_count: number;
    round_details: Array<{
      date: string;
      investors: string[];
      type: string;
      raised: number;
    }>;
    post_money_valuation_usd: number | null;
  } | null;
  web: {
    visits: number | null;
    popularity_rank: number | null;
  } | null;
  founder_info: Array<{
    specter_person_id: string;
    full_name: string;
    title: string | null;
    departments: string[];
    seniority: string | null;
  }>;
  news: Array<{
    date: string;
    title: string;
    url: string;
    publisher: string | null;
  }>;
  traction_metrics: Record<string, unknown>;
}

interface RawSpecterCompanySearch {
  name: string;
  id: string;
  domain: string;
  tagline: string;
  founded_year: number;
  hq: { city: string; state: string; country: string; region: string } | null;
}

interface RawSpecterPersonEnrich {
  person_id: string;
  full_name: string;
  linkedin_url: string | null;
  about: string | null;
  tagline: string | null;
  location: string | null;
  highlights: string[];
  skills: string[];
  experience: {
    company_name: string;
    title: string;
    start_date: string | null;
    end_date: string | null;
    is_current: boolean;
  } | null;
  education: {
    name: string;
    degree_title: string | null;
    field_of_study: string | null;
    start_date: string | null;
    end_date: string | null;
  } | null;
  current_position_title: string | null;
  current_position_company_name: string | null;
  past_position_title: string | null;
  past_position_company_name: string | null;
}

// ── Mapping functions ───────────────────────────────────────────────────────

function mapRawCompanyToSpecterCompany(raw: RawSpecterCompanyEnrich): SpecterCompany {
  return {
    id: raw.id,
    name: raw.organization_name,
    domain: raw.website?.domain ?? null,
    linkedin_url: raw.socials?.linkedin?.url ? String(raw.socials.linkedin.url) : null,
    tagline: raw.tagline ?? null,
    description: raw.description ?? null,
    founded_year: raw.founded_year ?? null,
    hq_city: raw.hq?.city ?? null,
    hq_country: raw.hq?.country ?? null,
    growth_stage: raw.growth_stage ?? null,
    sector: raw.industry?.[0] ?? null,
    sub_sector: raw.tech_verticals?.[0]?.[0] ?? null,
    funding: raw.funding
      ? {
          total_raised: raw.funding.total_funding_usd,
          currency: "USD",
          last_funding_type: raw.funding.last_funding_type,
          rounds: (raw.funding.round_details ?? []).map((r) => ({
            date: r.date ?? null,
            type: r.type ?? null,
            amount: r.raised ?? null,
            currency: "USD",
            investors: r.investors ?? [],
          })),
        }
      : null,
    traction_metrics: {
      employee_count: raw.employee_count ?? null,
      employee_growth_6m: null,
      employee_growth_12m: null,
      web_traffic_monthly: raw.web?.visits ?? null,
      web_traffic_growth_3m: null,
      app_downloads: null,
    },
    founder_info: (raw.founder_info ?? []).map((fi) => ({
      name: fi.full_name,
      linkedin_url: null,
      specter_person_id: fi.specter_person_id ?? null,
    })),
    news: raw.news ?? [],
    highlights: raw.highlights ?? [],
    investors: raw.investors ?? [],
  };
}

function mapRawSearchToSpecterCompany(raw: RawSpecterCompanySearch): SpecterCompany {
  return {
    id: raw.id,
    name: raw.name,
    domain: raw.domain ?? null,
    linkedin_url: null,
    tagline: raw.tagline ?? null,
    description: null,
    founded_year: raw.founded_year ?? null,
    hq_city: raw.hq?.city ?? null,
    hq_country: raw.hq?.country ?? null,
    growth_stage: null,
    sector: null,
    sub_sector: null,
    funding: null,
    traction_metrics: null,
    founder_info: [],
    news: [],
    highlights: [],
    investors: [],
  };
}

function extractYear(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const year = parseInt(dateStr.slice(0, 4), 10);
  return isNaN(year) ? null : year;
}

function mapRawPersonToSpecterPerson(raw: RawSpecterPersonEnrich): SpecterPerson {
  const experience: SpecterPerson["experience"] = [];
  if (raw.experience) {
    experience.push({
      company: raw.experience.company_name,
      title: raw.experience.title,
      start_date: raw.experience.start_date ?? null,
      end_date: raw.experience.end_date ?? null,
      is_current: raw.experience.is_current,
    });
  }
  if (raw.past_position_title && raw.past_position_company_name) {
    experience.push({
      company: raw.past_position_company_name,
      title: raw.past_position_title,
      start_date: null,
      end_date: null,
      is_current: false,
    });
  }

  const education: SpecterPerson["education"] = [];
  if (raw.education) {
    education.push({
      institution: raw.education.name,
      degree: raw.education.degree_title ?? null,
      field: raw.education.field_of_study ?? null,
      start_year: extractYear(raw.education.start_date),
      end_year: extractYear(raw.education.end_date),
    });
  }

  return {
    id: raw.person_id,
    full_name: raw.full_name,
    linkedin_url: raw.linkedin_url ?? null,
    location: raw.location ?? null,
    headline: raw.tagline ?? null,
    experience,
    education,
    skills: raw.skills ?? [],
    highlights: raw.highlights ?? [],
  };
}

// ── SpecterClient ───────────────────────────────────────────────────────────

export class SpecterClient {
  private readonly http: AxiosInstance;
  private readonly cache = new Map<string, CacheEntry>();
  private credits = 0;
  private readonly minIntervalMs: number;
  private lastRequestTs = 0;

  constructor(opts?: { apiKey?: string }) {
    const apiKey = opts?.apiKey || SPECTER_API_KEY;

    this.http = axios.create({
      baseURL: SPECTER_BASE_URL,
      headers: { "X-API-KEY": apiKey },
      timeout: 15_000,
    });

    this.minIntervalMs = 1000 / SPECTER_RATE_LIMIT;
  }

  async enrichCompany(params: {
    domain?: string;
    linkedinUrl?: string;
  }): Promise<SpecterCompany | null> {
    if (!SPECTER_API_KEY) return null;

    const body: Record<string, string> = {};
    if (params.domain) body.domain = params.domain;
    else if (params.linkedinUrl) body.linkedin_url = params.linkedinUrl;

    const key = cacheKey("POST /companies", body);
    const cached = this.getCache<SpecterCompany>(key);
    if (cached !== undefined) return cached;

    const rawArr = await this.request<RawSpecterCompanyEnrich[]>("POST", "/companies", { data: body });
    const raw = rawArr?.[0] ?? null;
    const data = raw ? mapRawCompanyToSpecterCompany(raw) : null;
    this.credits++;
    this.setCache(key, data);
    return data;
  }

  async searchCompany(query: string): Promise<SpecterCompany[]> {
    if (!SPECTER_API_KEY) return [];

    const key = cacheKey("GET /companies/search", { query });
    const cached = this.getCache<SpecterCompany[]>(key);
    if (cached !== undefined) return cached ?? [];

    const rawArr = await this.request<RawSpecterCompanySearch[]>("GET", "/companies/search", { params: { query } });
    const results = (rawArr ?? []).slice(0, 10).map(mapRawSearchToSpecterCompany);
    this.credits += results.length;
    this.setCache(key, results);
    return results;
  }

  async enrichPerson(linkedinUrl: string): Promise<SpecterPerson | null> {
    if (!SPECTER_API_KEY) return null;

    const body = { linkedin_url: linkedinUrl };
    const key = cacheKey("POST /people", body);
    const cached = this.getCache<SpecterPerson>(key);
    if (cached !== undefined) return cached;

    const raw = await this.request<RawSpecterPersonEnrich>("POST", "/people", { data: body });
    const data = raw ? mapRawPersonToSpecterPerson(raw) : null;
    this.credits++;
    this.setCache(key, data);
    return data;
  }

  getCreditsUsed(): number {
    return this.credits;
  }

  private async request<T>(
    method: "GET" | "POST",
    url: string,
    opts?: { params?: Record<string, unknown>; data?: Record<string, unknown> },
  ): Promise<T | null> {
    await this.throttle();

    try {
      const resp = await this.http.request<T>({
        method,
        url,
        params: opts?.params,
        data: opts?.data,
      });
      return resp.data;
    } catch (err) {
      if (!isAxiosError(err)) throw err;
      if (err.response?.status === 404) return null;
      if (err.response?.status === 429) {
        await delay(2000);
        await this.throttle();
        const retryResp = await this.http.request<T>({
          method,
          url,
          params: opts?.params,
          data: opts?.data,
        });
        return retryResp.data;
      }
      console.error(`[Specter] ${method} ${url} failed:`, err.response?.status, err.message);
      return null;
    }
  }

  private async throttle(): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTs;
    if (elapsed < this.minIntervalMs) {
      await delay(this.minIntervalMs - elapsed);
    }
    this.lastRequestTs = Date.now();
  }

  private getCache<T>(key: string): T | null | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.ts > SPECTER_CACHE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.data as T | null;
  }

  private setCache(key: string, data: unknown): void {
    this.cache.set(key, { data, ts: Date.now() });
  }
}

function isAxiosError(err: unknown): err is AxiosError {
  return (err as AxiosError).isAxiosError === true;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
