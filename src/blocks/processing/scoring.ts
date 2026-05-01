import { canonicalizeUrl, safeHostname, companyAliasesFromName, clamp01 } from "./urlUtils";

// ── Page intent classification (generalized for exploratory research) ────────

export const classifyPageIntent = (url = "", title = "", snippet = ""): string => {
  const normalizedUrl = canonicalizeUrl(url).toLowerCase();
  const normalizedText = `${title} ${snippet}`.toLowerCase();
  const hostname = safeHostname(normalizedUrl);
  const pathname = (() => {
    try { return new URL(normalizedUrl).pathname.toLowerCase(); } catch { return ""; }
  })();

  if (/\.pdf($|\?)/.test(normalizedUrl)) return "document_pdf";
  if (/terms|conditions|legal|imprint|privacy|impressum|datenschutz/.test(
    `${normalizedUrl} ${normalizedText}`
  )) return "legal_page";
  if (/doi\.org|pubmed|springer|sciencedirect/.test(hostname)) return "academic_publication";
  if (/linkedin\.com|facebook\.com|instagram\.com|youtube\.com/.test(hostname)) return "media_only";
  if (/crunchbase|pitchbook|wellfound|zoominfo|cbinsights|dealroom/.test(hostname)) return "directory_profile";
  if (pathname === "/" || pathname === "") return "generic_homepage";
  if (/medium\.com|substack\.com/.test(hostname)) return "authored_article";
  if (/\b(interview|q&a|podcast)\b/.test(normalizedText)) return "interview";
  if (/funding|series\s[a-z]|raise|investment|seed\sround/.test(normalizedText)) return "funding_announcement";
  if (/review|comparison|alternative|vs\b/.test(normalizedText)) return "product_review";
  if (/\/blog\/|\/insights\/|\/news\//.test(pathname)) return "company_blog";
  if (/about|team|leadership|people/.test(pathname)) return "company_bio";
  if (/company|portfolio|fund|venture/.test(pathname) || /company|portfolio|venture|fund/.test(normalizedText)) return "company_context";

  return "unknown";
};

// ── Source type scores ─────────���────────────────────────────────────────────

const SOURCE_SCORES: Record<string, number> = {
  interview: 0.47,
  authored_article: 0.45,
  funding_announcement: 0.42,
  company_bio: 0.40,
  company_blog: 0.38,
  product_review: 0.35,
  speaker_page: 0.36,
  company_context: 0.30,
  directory_profile: 0.20,
  generic_homepage: 0.10,
  legal_page: 0.01,
  academic_publication: 0.01,
  media_only: 0.02,
  document_pdf: 0.01,
  unknown: 0.18,
};

export const scoreSourceTypePrior = (sourceType: string): number =>
  SOURCE_SCORES[sourceType] ?? 0.18;

// ── Domain authority tiers ────────────────────────────────────────────────

const HIGH_AUTHORITY_DOMAINS = /crunchbase\.com|dealroom\.co|pitchbook\.com|cbinsights\.com|zoominfo\.com|wellfound\.com/;
const MEDIUM_AUTHORITY_DOMAINS = /linkedin\.com|techcrunch\.com|bloomberg\.com|reuters\.com|ft\.com|wsj\.com|forbes\.com/;

// ── List-article detection ────────────────────────────────────────────────

const LIST_ARTICLE_PATTERN = /\b(top\s+\d+|best\s+\d+|\d+\s*\+?\s*(best|top|leading|biggest|largest|notable|emerging|most)|\d+\s+(companies|firms|funds|startups|investors|vcs|venture)|top\s+(venture|startup|firm|fund|investor|vc|company|companie)|best\s+(venture|startup|firm|fund|investor|vc|company|companie))/i;

// Common article-title words that real entity names almost never contain
const ARTICLE_SIGNAL_WORDS = /\b(how|why|guide|ready|finance|discover|overview|list|ranking|rated)\b/i;

export function isListArticleTitle(title: string): boolean {
  if (LIST_ARTICLE_PATTERN.test(title)) return true;

  // Heuristic: long names (>7 words) containing article signal words are likely titles
  const wordCount = title.trim().split(/\s+/).length;
  if (wordCount > 7 && ARTICLE_SIGNAL_WORDS.test(title)) return true;

  // Titles with colons followed by a long phrase are likely articles
  if (title.includes(":") && wordCount > 6) return true;

  return false;
}

// ── Candidate relevance scoring (generalized) ───────────────────────────────

export function scoreCandidateRelevance(
  candidateName: string,
  entityType: string,
  url: string,
  title: string,
  snippet: string,
  criteria: string[],
): number {
  const haystack = `${canonicalizeUrl(url)} ${title} ${snippet}`.toLowerCase();
  const nameAliases = companyAliasesFromName(candidateName).map((a) => a.toLowerCase());
  const sourceType = classifyPageIntent(url, title, snippet);
  const hostname = safeHostname(url);

  let score = scoreSourceTypePrior(sourceType);

  // Name match — strong signal that this result is about the entity
  if (nameAliases.some((a) => a && a.length > 2 && haystack.includes(a))) {
    score += 0.2;
  }

  // Entity type match
  if (entityType === "vc" && /venture|capital|fund|invest|partner/.test(haystack)) {
    score += 0.1;
  } else if (entityType === "startup" && /startup|founded|seed|series|raise/.test(haystack)) {
    score += 0.1;
  }

  // Criteria match — each matching criterion adds signal
  const criteriaMatches = criteria.filter((c) =>
    c.length > 2 && haystack.includes(c.toLowerCase()),
  );
  score += Math.min(criteriaMatches.length * 0.05, 0.15);

  // Domain authority bonus — structured data sources are higher quality
  if (HIGH_AUTHORITY_DOMAINS.test(hostname)) {
    score += 0.15;
  } else if (MEDIUM_AUTHORITY_DOMAINS.test(hostname)) {
    score += 0.08;
  }

  // List-article penalty — titles like "Top 15 VCs..." are aggregations, not entities
  if (isListArticleTitle(candidateName)) {
    score *= 0.4;
  }

  return clamp01(score);
}
