import { EnrichedProfile, TaskPlan } from "../../types";

// ── Cross-Entity Analyst: comparative ranking + pattern detection ────────────

export interface CrossEntityReport {
  rankings: Array<{
    candidateId: string;
    name: string;
    rank: number;
    rankingField: string;
    value: unknown;
  }>;
  patterns: string[];
  outliers: Array<{
    candidateId: string;
    name: string;
    reason: string;
  }>;
  dimensionsNeedingInvestigation: string[];
}

export function analyzeCrossEntity(
  profiles: EnrichedProfile[],
  plan: TaskPlan,
): CrossEntityReport {
  const rankings: CrossEntityReport["rankings"] = [];
  const patterns: string[] = [];
  const outliers: CrossEntityReport["outliers"] = [];
  const dimensionsNeedingInvestigation: string[] = [];

  if (profiles.length === 0) {
    return { rankings, patterns, outliers, dimensionsNeedingInvestigation };
  }

  // Determine numeric fields to rank by
  const numericFields = findCommonNumericFields(profiles);

  for (const field of numericFields) {
    const withValues = profiles
      .map((p) => ({ profile: p, value: Number(p.fields[field]) }))
      .filter((x) => !isNaN(x.value) && x.value !== 0)
      .sort((a, b) => b.value - a.value);

    withValues.forEach((item, index) => {
      rankings.push({
        candidateId: item.profile.candidate.id,
        name: item.profile.candidate.name,
        rank: index + 1,
        rankingField: field,
        value: item.value,
      });
    });

    // Check for outliers (values > 3x the median)
    if (withValues.length >= 3) {
      const median = withValues[Math.floor(withValues.length / 2)].value;
      const highOutliers = withValues.filter((x) => x.value > median * 3);
      for (const o of highOutliers) {
        outliers.push({
          candidateId: o.profile.candidate.id,
          name: o.profile.candidate.name,
          reason: `${field} = ${o.value} is 3x+ the median (${median})`,
        });
      }
    }

    // Coverage check
    const coverage = withValues.length / profiles.length;
    if (coverage < 0.5) {
      dimensionsNeedingInvestigation.push(
        `${field}: only ${withValues.length}/${profiles.length} have values`,
      );
    }
  }

  // Detect common patterns in text fields
  const textPatterns = detectTextPatterns(profiles);
  patterns.push(...textPatterns);

  // Geography distribution
  const geoDistribution = detectDistribution(profiles, "location");
  if (geoDistribution) patterns.push(geoDistribution);

  // Sector distribution
  const sectorDistribution = detectDistribution(profiles, "sector");
  if (sectorDistribution) patterns.push(sectorDistribution);

  return { rankings, patterns, outliers, dimensionsNeedingInvestigation };
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function findCommonNumericFields(profiles: EnrichedProfile[]): string[] {
  const fieldCounts = new Map<string, number>();

  for (const p of profiles) {
    for (const [key, value] of Object.entries(p.fields)) {
      if (typeof value === "number" && !isNaN(value)) {
        fieldCounts.set(key, (fieldCounts.get(key) || 0) + 1);
      }
    }
  }

  return Array.from(fieldCounts.entries())
    .filter(([_, count]) => count >= Math.max(2, profiles.length * 0.3))
    .sort((a, b) => b[1] - a[1])
    .map(([field]) => field);
}

function detectTextPatterns(profiles: EnrichedProfile[]): string[] {
  const patterns: string[] = [];
  const stageCounts = new Map<string, number>();

  for (const p of profiles) {
    const stage = String(p.fields.stage || p.fields.growth_stage || "").toLowerCase();
    if (stage) {
      stageCounts.set(stage, (stageCounts.get(stage) || 0) + 1);
    }
  }

  if (stageCounts.size > 0) {
    const dominant = Array.from(stageCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (dominant[1] >= profiles.length * 0.4) {
      patterns.push(`${dominant[1]}/${profiles.length} entities are ${dominant[0]} stage`);
    }
  }

  return patterns;
}

function detectDistribution(
  profiles: EnrichedProfile[],
  field: string,
): string | null {
  const counts = new Map<string, number>();
  for (const p of profiles) {
    const val = String(p.fields[field] || "").toLowerCase().trim();
    if (val) counts.set(val, (counts.get(val) || 0) + 1);
  }
  if (counts.size === 0) return null;

  const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const top3 = sorted.slice(0, 3).map(([k, v]) => `${k} (${v})`).join(", ");
  return `${field} distribution: ${top3}`;
}
