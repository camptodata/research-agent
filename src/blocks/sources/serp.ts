import axios from "axios";
import { SERPAPI_KEY, SERP_DEFAULTS } from "../../config";
import { SerpResult } from "../../types";

// ── API call ────────────────────────────────────────────────────────────────

export async function callSerpApi(query: string): Promise<SerpResult[]> {
  if (!SERPAPI_KEY) {
    console.warn("[SERP] No SERPAPI_KEY configured — skipping query.");
    return [];
  }

  try {
    const response = await axios.get("https://www.searchapi.io/api/v1/search", {
      params: {
        engine: "google",
        q: query,
        api_key: SERPAPI_KEY,
        ...SERP_DEFAULTS,
      },
    });

    const organic: any[] = response.data?.organic_results ?? [];

    return organic.map((r) => ({
      position: r.position,
      title: r.title,
      link: r.link,
      snippet: r.snippet,
      ...(r.displayed_link ? { displayed_link: r.displayed_link } : {}),
    }));
  } catch (err: any) {
    const status = err?.response?.status;
    const msg = err?.response?.data?.error || err?.message || "unknown error";
    console.error(`[SERP] Query failed (${status || "no status"}): ${msg}`);
    return [];
  }
}

// ── Batch search (rate-aware) ───────────────────────────────────────────────

export class SerpClient {
  private queriesUsed = 0;
  private readonly maxQueries: number;

  constructor(maxQueries?: number) {
    this.maxQueries = maxQueries ?? 50;
  }

  hasQuota(): boolean {
    return !!SERPAPI_KEY && this.queriesUsed < this.maxQueries;
  }

  getQueriesUsed(): number {
    return this.queriesUsed;
  }

  async search(query: string): Promise<SerpResult[]> {
    if (!this.hasQuota()) {
      console.warn("[SERP] Quota exhausted — skipping query.");
      return [];
    }

    this.queriesUsed++;
    return callSerpApi(query);
  }

  async searchBatch(queries: string[]): Promise<Map<string, SerpResult[]>> {
    const results = new Map<string, SerpResult[]>();

    for (const query of queries) {
      if (!this.hasQuota()) break;
      const r = await this.search(query);
      results.set(query, r);
      // Small delay between requests
      if (queries.indexOf(query) < queries.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }

    return results;
  }
}
