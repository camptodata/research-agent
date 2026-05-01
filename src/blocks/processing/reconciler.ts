import * as crypto from "crypto";
import { RawCandidate, ScoredCandidate } from "../../types";
import { safeHostname, companyAliasesFromName, canonicalizeUrl, clamp01 } from "./urlUtils";
import { isListArticleTitle } from "./scoring";

// ── Deterministic ID ────────────────────────────────────────────────────────

function candidateId(name: string, domain: string | null): string {
  const input = `${name.toLowerCase().trim()}:${(domain || "").toLowerCase().trim()}`;
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 12);
}

// ── Reconciler: dedup + merge across sources ────────────────────────────────

export function reconcileCandidates(raw: RawCandidate[]): ScoredCandidate[] {
  const groups = new Map<string, RawCandidate[]>();

  for (const candidate of raw) {
    const key = findMatchKey(candidate, groups);
    if (key) {
      groups.get(key)!.push(candidate);
    } else {
      const newKey = candidateId(candidate.name, candidate.domain);
      groups.set(newKey, [candidate]);
    }
  }

  return Array.from(groups.entries()).map(([id, members]) => merge(id, members));
}

// ── Find match key ──────────────────────────────────────────────────────────

function findMatchKey(
  candidate: RawCandidate,
  groups: Map<string, RawCandidate[]>,
): string | null {
  const candidateAliases = companyAliasesFromName(candidate.name).map((a) =>
    a.toLowerCase(),
  );
  const candidateDomain = candidate.domain?.toLowerCase() ?? null;

  for (const [key, members] of groups) {
    const representative = members[0];

    // Domain match
    if (candidateDomain && representative.domain) {
      const repDomain = representative.domain.toLowerCase();
      if (candidateDomain === repDomain) return key;
    }

    // Name match
    const repAliases = companyAliasesFromName(representative.name).map((a) =>
      a.toLowerCase(),
    );
    if (candidateAliases.some((a) => repAliases.includes(a))) return key;
  }

  return null;
}

// ── Merge group into ScoredCandidate ────────────────────────────────────────

function merge(id: string, members: RawCandidate[]): ScoredCandidate {
  const primary = members[0];
  const allUrls = members
    .map((m) => m.url)
    .filter((u): u is string => !!u)
    .map(canonicalizeUrl);
  const uniqueUrls = [...new Set(allUrls)];

  const sources = [...new Set(members.map((m) => m.source))];
  const sourceDiversity = clamp01(sources.length / 4); // 4 possible sources

  // Merge raw metadata + preserve snippets and original titles
  const mergedMetadata: Record<string, unknown> = {};
  for (const m of members) {
    Object.assign(mergedMetadata, m.rawMetadata);
  }
  // Preserve all snippets (top-level RawCandidate field, not in rawMetadata)
  mergedMetadata._snippets = members
    .map((m) => m.snippet)
    .filter((s) => s && s.trim().length > 0);
  // Preserve original names from all sources for alias matching
  mergedMetadata._originalNames = [...new Set(members.map((m) => m.name))];

  // Determine best domain
  const domain = primary.domain ??
    (uniqueUrls.length > 0 ? safeHostname(uniqueUrls[0]) : null);

  return {
    id,
    name: pickBestName(members.map((m) => m.name)),
    entityType: primary.entityType,
    urls: uniqueUrls,
    domain,
    score: 0, // Will be scored by Analyst
    scoreBreakdown: {
      relevance: 0,
      confidence: 0,
      sourceDiversity,
    },
    reasons: [],
    sources,
    gaps: [],
    rawMetadata: mergedMetadata,
  };
}

// ── Name selection helper ────────────────────────────────────────────────────

function pickBestName(names: string[]): string {
  // Prefer non-article names; among those, prefer shorter (more likely an entity name)
  const nonArticle = names.filter((n) => !isListArticleTitle(n));
  const pool = nonArticle.length > 0 ? nonArticle : names;
  return pool.reduce((best, name) =>
    name.trim().split(/\s+/).length < best.trim().split(/\s+/).length ? name : best,
  );
}
