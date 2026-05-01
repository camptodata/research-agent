import { ScoredCandidate, TaskPlan, GapReport } from "../../types";

// ── Gap Detector: check completeness against TaskPlan.scope ─────────────────

export function detectGaps(
  candidates: ScoredCandidate[],
  plan: TaskPlan,
): GapReport[] {
  const gaps: GapReport[] = [];

  // Count gap — do we have enough candidates?
  if (plan.scope.count) {
    const needed = plan.scope.count;
    const have = candidates.length;
    if (have < needed) {
      const deficit = needed - have;
      gaps.push({
        type: "count",
        description: `Need ${needed} candidates, have ${have} (deficit: ${deficit}).`,
        suggestedQueries: buildCountQueries(plan, deficit),
      });
    }

    // Per-geography count check
    if (plan.scope.geography && plan.scope.geography.length > 1) {
      const perGeo = Math.ceil(needed / plan.scope.geography.length);
      for (const geo of plan.scope.geography) {
        const geoLower = geo.toLowerCase();
        const geoCandidates = candidates.filter((c) => {
          const meta = JSON.stringify(c.rawMetadata).toLowerCase();
          const name = c.name.toLowerCase();
          return meta.includes(geoLower) || name.includes(geoLower);
        });
        if (geoCandidates.length < perGeo) {
          gaps.push({
            type: "count",
            description: `${geo}: need ~${perGeo} candidates, have ${geoCandidates.length}.`,
            suggestedQueries: [
              `${plan.entityType} in ${geo} ${plan.scope.sectors?.join(" ") || ""}`.trim(),
              `top ${plan.entityType}s ${geo} 2024 2025`,
            ],
          });
        }
      }
    }
  }

  // Field gaps — candidates missing critical data
  const lowConfidence = candidates.filter((c) => c.scoreBreakdown.confidence < 0.3);
  if (lowConfidence.length > 0) {
    gaps.push({
      type: "quality",
      description: `${lowConfidence.length} candidates score below 0.3 confidence.`,
      suggestedQueries: lowConfidence.slice(0, 3).map((c) => `"${c.name}" ${plan.entityType}`),
      affectedCandidates: lowConfidence.map((c) => c.id),
    });
  }

  // Candidates with many gaps
  const gappy = candidates.filter((c) => c.gaps.length >= 3);
  if (gappy.length > 0) {
    gaps.push({
      type: "fields",
      description: `${gappy.length} candidates missing 3+ data fields.`,
      suggestedQueries: gappy
        .slice(0, 3)
        .flatMap((c) => c.gaps.slice(0, 2).map((g) => `"${c.name}" ${g}`)),
      affectedCandidates: gappy.map((c) => c.id),
    });
  }

  return gaps;
}

// ── Build targeted queries for count gaps ───────────────────────────────────

function buildCountQueries(plan: TaskPlan, deficit: number): string[] {
  const queries: string[] = [];
  const entity = plan.entityType;
  const sectors = plan.scope.sectors?.join(" OR ") || "";

  if (plan.scope.geography) {
    for (const geo of plan.scope.geography) {
      queries.push(`${entity} ${geo} ${sectors}`.trim());
      queries.push(`top ${entity}s ${geo} 2024 2025`);
    }
  } else {
    queries.push(`${entity} ${sectors} list`.trim());
    queries.push(`best ${entity}s ${sectors} 2024`.trim());
  }

  if (plan.scope.criteria) {
    for (const c of plan.scope.criteria.slice(0, 2)) {
      queries.push(`${entity} ${c}`);
    }
  }

  return queries.slice(0, deficit * 2);
}
