import axios from "axios";
import { FIRECRAWL_API_KEY, WEB_FETCH_TIMEOUT_MS, WEB_FETCH_MAX_BODY_BYTES, BLOCKED_CONTENT_TYPES } from "../../config";
import { FetchResult } from "../../types";
import {
  extractPrimaryText,
  stripRepeatedWhitespace,
  truncateWords,
  countWords,
  looksBlocked,
} from "../processing/htmlExtract";
import { canonicalizeUrl, safeHostname } from "../processing/urlUtils";

const PREVIEW_WORD_LIMIT = 500;
const PREVIEW_MIN_WORDS = 30;
const FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape";

// ── Firecrawl client ────────────────────────────────────────────────────────

export class FirecrawlWebClient {
  private credits = 0;
  private readonly maxCredits: number;
  private readonly apiKey: string;

  constructor(opts?: { apiKey?: string; maxCredits?: number }) {
    this.apiKey = opts?.apiKey || FIRECRAWL_API_KEY;
    this.maxCredits = opts?.maxCredits ?? 40;
  }

  getCreditsUsed(): number {
    return this.credits;
  }

  hasCredits(): boolean {
    return !!this.apiKey && this.credits < this.maxCredits;
  }

  async scrape(url: string): Promise<{ markdown: string; title: string } | null> {
    if (!this.hasCredits()) return null;

    try {
      const resp = await axios.post(
        FIRECRAWL_SCRAPE_URL,
        { url, formats: ["markdown"], onlyMainContent: true },
        {
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: 30_000,
        },
      );
      this.credits++;

      const data = resp.data;
      if (!data?.success || !data?.data?.markdown) return null;

      return {
        markdown: data.data.markdown,
        title: data.data.metadata?.title || data.data.metadata?.ogTitle || "",
      };
    } catch {
      this.credits++;
      return null;
    }
  }
}

// ── Shared instance ─────────────────────────────────────────────────────────

let _sharedFirecrawl: FirecrawlWebClient | null = null;

export function getSharedFirecrawl(maxCredits?: number): FirecrawlWebClient | null {
  if (!FIRECRAWL_API_KEY) return null;
  if (!_sharedFirecrawl) {
    _sharedFirecrawl = new FirecrawlWebClient({ maxCredits });
  }
  return _sharedFirecrawl;
}

export function initSharedFirecrawl(maxCredits: number): FirecrawlWebClient {
  _sharedFirecrawl = new FirecrawlWebClient({ maxCredits });
  return _sharedFirecrawl;
}

// ── Main fetch function ─────────────────────────────────────────────────────

export async function fetchPageContent(
  url: string,
  firecrawl?: FirecrawlWebClient | null,
): Promise<FetchResult> {
  const normalizedUrl = canonicalizeUrl(url);
  const hostname = safeHostname(normalizedUrl);

  // Skip unsupported hosts
  if (hostname.includes("linkedin.com") || hostname.includes("facebook.com")) {
    return { ok: false, reason: "Social platform — use dedicated client.", excerpt: "", title: "" };
  }

  // Try Firecrawl first
  const fc = firecrawl ?? _sharedFirecrawl;
  if (fc && fc.hasCredits()) {
    const fcResult = await fc.scrape(normalizedUrl);
    if (fcResult && fcResult.markdown) {
      const text = stripRepeatedWhitespace(fcResult.markdown);
      if (!looksBlocked(text) && countWords(text) >= PREVIEW_MIN_WORDS) {
        return {
          ok: true,
          reason: "Extracted via Firecrawl.",
          excerpt: truncateWords(text, PREVIEW_WORD_LIMIT),
          title: fcResult.title,
          usedFirecrawl: true,
        };
      }
    }
  }

  // Fallback: direct axios fetch
  return axiosFetch(normalizedUrl);
}

// ── Axios fallback ──────────────────────────────────────────────────────────

async function axiosFetch(normalizedUrl: string): Promise<FetchResult> {
  let response;
  try {
    response = await axios.get(normalizedUrl, {
      headers: {
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
        "user-agent": "ExploratoryResearchBot/1.0",
      },
      timeout: WEB_FETCH_TIMEOUT_MS,
      maxContentLength: WEB_FETCH_MAX_BODY_BYTES,
      responseType: "text",
      validateStatus: () => true,
    });
  } catch {
    return { ok: false, reason: "Network error during fetch.", excerpt: "", title: "" };
  }

  if (response.status >= 400) {
    return { ok: false, reason: `HTTP ${response.status} during fetch.`, excerpt: "", title: "" };
  }

  const contentType = (response.headers["content-type"] || "").toLowerCase();
  if (BLOCKED_CONTENT_TYPES.some((type) => contentType.startsWith(type) || contentType.includes(type))) {
    return { ok: false, reason: `Unsupported content type: ${contentType}`, excerpt: "", title: "" };
  }

  const body = typeof response.data === "string" ? response.data : String(response.data);
  const extracted = contentType.includes("html")
    ? extractPrimaryText(body)
    : { title: normalizedUrl, text: stripRepeatedWhitespace(body), author: undefined, publishedAt: undefined };

  const cleanedText = stripRepeatedWhitespace(extracted.text || "");

  if (looksBlocked(cleanedText)) {
    return { ok: false, reason: "Page appears blocked or requires authentication.", excerpt: truncateWords(cleanedText, 50), title: extracted.title };
  }

  const excerpt = truncateWords(cleanedText, PREVIEW_WORD_LIMIT);
  if (countWords(excerpt) < PREVIEW_MIN_WORDS) {
    return { ok: false, reason: "Too little readable text.", excerpt, title: extracted.title };
  }

  return { ok: true, reason: "Preview extracted successfully.", excerpt, title: extracted.title };
}
