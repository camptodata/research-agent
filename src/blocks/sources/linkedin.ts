import axios, { AxiosInstance, AxiosError } from "axios";
import { LinkedInProfile, LinkedInCompanyPage } from "../../types";
import {
  LINKEDIN_LI_AT,
  LINKEDIN_JSESSIONID,
  LINKEDIN_RATE_LIMIT,
  LINKEDIN_CACHE_TTL_MS,
} from "../../config";

// ── Interface ───────────────────────────────────────────────────────────────

export interface LinkedInClient {
  scrapeProfile(url: string): Promise<LinkedInProfile | null>;
  scrapeCompanyPage(url: string): Promise<LinkedInCompanyPage | null>;
  getRequestsUsed(): number;
}

interface CacheEntry {
  data: unknown;
  ts: number;
}

// ── VoyagerLinkedInClient ───────────────────────────────────────────────────

export class VoyagerLinkedInClient implements LinkedInClient {
  private readonly http: AxiosInstance;
  private readonly cache = new Map<string, CacheEntry>();
  private requestCount = 0;
  private readonly minIntervalMs: number;
  private lastRequestTs = 0;

  constructor(opts?: { liAt?: string; jsessionId?: string }) {
    const liAt = opts?.liAt || LINKEDIN_LI_AT;
    const jsessionId = opts?.jsessionId || LINKEDIN_JSESSIONID;

    if (!liAt || !jsessionId) {
      throw new Error(
        "LinkedIn cookies not configured. Set LINKEDIN_LI_AT and LINKEDIN_JSESSIONID in .env",
      );
    }

    const cookieStr = [
      `li_at=${liAt}`,
      `JSESSIONID="${jsessionId}"`,
      "liap=true",
      "lang=v=2&lang=en-us",
    ].join("; ");

    this.http = axios.create({
      baseURL: "https://www.linkedin.com",
      headers: {
        "csrf-token": jsessionId,
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
        accept: "application/vnd.linkedin.normalized+json+2.1",
        "accept-language": "en-US,en;q=0.9",
        "x-li-lang": "en_US",
        "x-restli-protocol-version": "2.0.0",
        cookie: cookieStr,
      },
      timeout: 15_000,
    });

    this.minIntervalMs = 1000 / LINKEDIN_RATE_LIMIT;
  }

  async scrapeProfile(url: string): Promise<LinkedInProfile | null> {
    const slug = extractPersonSlug(url);
    if (!slug) return null;

    const key = `profile:${slug}`;
    const cached = this.getCache<LinkedInProfile>(key);
    if (cached !== undefined) return cached;

    const data = await this.request(`/voyager/api/identity/dash/profiles`, {
      q: "memberIdentity",
      memberIdentity: slug,
      decorationId:
        "com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-93",
    });
    if (!data) {
      this.setCache(key, null);
      return null;
    }

    const profile = parseProfileView(data);
    this.setCache(key, profile);
    return profile;
  }

  async scrapeCompanyPage(url: string): Promise<LinkedInCompanyPage | null> {
    const slug = extractCompanySlug(url);
    if (!slug) return null;

    const key = `company:${slug}`;
    const cached = this.getCache<LinkedInCompanyPage>(key);
    if (cached !== undefined) return cached;

    const data = await this.request(`/voyager/api/organization/companies`, {
      q: "universalName",
      universalName: slug,
    });
    if (!data) {
      this.setCache(key, null);
      return null;
    }

    const company = parseCompanyData(data);
    this.setCache(key, company);
    return company;
  }

  getRequestsUsed(): number {
    return this.requestCount;
  }

  private async request(
    path: string,
    params?: Record<string, string>,
  ): Promise<any | null> {
    await this.throttle();

    try {
      const resp = await this.http.get(path, { params });
      this.requestCount++;
      return resp.data;
    } catch (err) {
      if (!isAxiosError(err)) throw err;

      if (err.response?.status === 401 || err.response?.status === 403) {
        console.error(
          "\n⚠️  [LinkedIn] 401/403 — session cookies have expired!\n" +
          "   Update LINKEDIN_LI_AT and LINKEDIN_JSESSIONID in .env\n" +
          "   (grab fresh values from browser DevTools → Application → Cookies)\n"
        );
        return null;
      }
      if (err.response?.status === 404) return null;
      if (err.response?.status === 410) {
        console.error(
          "\n⚠️  [LinkedIn] 410 Gone — session cookies have expired!\n" +
          "   Update LINKEDIN_LI_AT and LINKEDIN_JSESSIONID in .env\n"
        );
        return null;
      }
      if (err.response?.status === 429) {
        console.warn("[LinkedIn] Rate limited, waiting 30s...");
        await delay(30_000);
        await this.throttle();
        try {
          const retryResp = await this.http.get(path, { params });
          this.requestCount++;
          return retryResp.data;
        } catch {
          return null;
        }
      }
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
    if (Date.now() - entry.ts > LINKEDIN_CACHE_TTL_MS) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.data as T | null;
  }

  private setCache(key: string, data: unknown): void {
    this.cache.set(key, { data, ts: Date.now() });
  }
}

// ── Stub client ─────────────────────────────────────────────────────────────

export class StubLinkedInClient implements LinkedInClient {
  async scrapeProfile(): Promise<LinkedInProfile | null> {
    return null;
  }
  async scrapeCompanyPage(): Promise<LinkedInCompanyPage | null> {
    return null;
  }
  getRequestsUsed(): number {
    return 0;
  }
}

// ── Factory ─────────────────────────────────────────────────────────────────

export function createLinkedInClient(): LinkedInClient {
  if (LINKEDIN_LI_AT && LINKEDIN_JSESSIONID) {
    return new VoyagerLinkedInClient();
  }
  return new StubLinkedInClient();
}

// ── URL slug extraction ─────────────────────────────────────────────────────

function extractPersonSlug(url: string): string | null {
  const m = url.match(/linkedin\.com\/in\/([^/?#]+)/);
  return m ? m[1].replace(/\/$/, "") : null;
}

function extractCompanySlug(url: string): string | null {
  const m = url.match(/linkedin\.com\/company\/([^/?#]+)/);
  return m ? m[1].replace(/\/$/, "") : null;
}

// ── Voyager response parsing ────────────────────────────────────────────────

function parseProfileView(data: any): LinkedInProfile | null {
  const included: any[] = data?.included;
  if (!Array.isArray(included) || included.length === 0) return null;

  const profileEntity = included.find(
    (e: any) => e.$type && /\.profile\.Profile$/i.test(e.$type) && e.firstName,
  );
  if (!profileEntity) return null;

  const name = [profileEntity.firstName, profileEntity.lastName].filter(Boolean).join(" ");
  if (!name) return null;

  let location: string | null =
    profileEntity.locationName || profileEntity.geoLocationName || null;
  if (!location) {
    const geo = included.find((e: any) => e.$type?.includes("Geo") && e.defaultLocalizedName);
    if (geo) location = geo.defaultLocalizedName;
  }

  const positions = included
    .filter((e: any) => e.$type && /\.profile\.Position$/i.test(e.$type) && e.companyName)
    .map((e: any) => ({
      company: e.companyName || "",
      title: e.title || "",
      startDate: formatDateField(e.dateRange?.start || e.timePeriod?.startDate),
      endDate: formatDateField(e.dateRange?.end || e.timePeriod?.endDate),
    }));

  const education = included
    .filter((e: any) => e.$type && /\.profile\.Education$/i.test(e.$type) && e.schoolName)
    .map((e: any) => ({
      institution: e.schoolName || "",
      degree: e.degreeName || null,
      field: e.fieldOfStudy || null,
    }));

  return { name, headline: profileEntity.headline || null, location, experience: positions, education };
}

function parseCompanyData(data: any): LinkedInCompanyPage | null {
  const elements: any[] = data?.elements || [];
  const included: any[] = data?.included || [];
  const all = [...elements, ...included];

  const entity = all.find(
    (e: any) => e.$type && /company|organization/i.test(e.$type) && (e.description || e.tagline),
  );
  if (!entity) return null;

  return {
    description: entity.description || entity.tagline || "",
    employeeCount: entity.staffCount || entity.staffCountRange?.start || 0,
  };
}

function formatDateField(date: any): string | null {
  if (!date) return null;
  if (date.year && date.month) return `${date.year}-${String(date.month).padStart(2, "0")}`;
  if (date.year) return String(date.year);
  return null;
}

function isAxiosError(err: unknown): err is AxiosError {
  return (err as AxiosError).isAxiosError === true;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
