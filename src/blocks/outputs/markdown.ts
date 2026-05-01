import * as fs from "fs";
import * as path from "path";
import { WritePayload, BudgetReport, EnrichedProfile } from "../../types";
import { RESULTS_DIR } from "../../config";

export function writeMarkdownOutput(
  payload: WritePayload,
  report?: string,
  budgetReport?: BudgetReport,
): string[] {
  const taskSlug = slugify(payload.objective);
  const outputDir = payload.outputPath || path.join(RESULTS_DIR, taskSlug);

  fs.mkdirSync(outputDir, { recursive: true });

  const files: string[] = [];

  // report.md
  const reportContent = report || buildDefaultReport(payload);
  const reportPath = path.join(outputDir, "report.md");
  fs.writeFileSync(reportPath, reportContent, "utf-8");
  files.push(reportPath);

  // data.json
  const dataPath = path.join(outputDir, "data.json");
  fs.writeFileSync(
    dataPath,
    JSON.stringify(
      {
        profiles: payload.profiles,
        taskPlan: payload.taskPlan,
        budget: budgetReport || null,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf-8",
  );
  files.push(dataPath);

  // sources.md
  const sourcesContent = buildSourceAttribution(payload.profiles);
  const sourcesPath = path.join(outputDir, "sources.md");
  fs.writeFileSync(sourcesPath, sourcesContent, "utf-8");
  files.push(sourcesPath);

  return files;
}

// ── Default report (no LLM) ────────────────────────────────────────────────

function buildDefaultReport(payload: WritePayload): string {
  const lines: string[] = [];
  lines.push(`# ${payload.objective}\n`);
  lines.push(`*Generated: ${new Date().toISOString()}*\n`);
  lines.push(`## Summary\n`);
  lines.push(`Found ${payload.profiles.length} ${payload.taskPlan.entityType}(s).\n`);

  // Build table from common fields
  if (payload.profiles.length > 0) {
    const columns = findCommonFields(payload.profiles);
    if (columns.length > 0) {
      lines.push(`## Results\n`);
      lines.push(`| Name | ${columns.join(" | ")} |`);
      lines.push(`| --- | ${columns.map(() => "---").join(" | ")} |`);

      for (const profile of payload.profiles) {
        const values = columns.map((col) => {
          const val = profile.fields[col];
          if (val === null || val === undefined) return "-";
          if (typeof val === "object") return JSON.stringify(val);
          return String(val);
        });
        lines.push(`| ${profile.candidate.name} | ${values.join(" | ")} |`);
      }
    }
  }

  // Individual profiles
  lines.push(`\n## Profiles\n`);
  for (const profile of payload.profiles) {
    lines.push(`### ${profile.candidate.name}\n`);
    if (profile.narrative) {
      lines.push(`${profile.narrative}\n`);
    }
    if (profile.candidate.domain) {
      lines.push(`- **Domain:** ${profile.candidate.domain}`);
    }
    lines.push(`- **Score:** ${profile.candidate.score.toFixed(2)}`);
    lines.push(`- **Sources:** ${profile.candidate.sources.join(", ")}\n`);
  }

  return lines.join("\n");
}

// ── Source attribution ──────────────────────────────────────────────────────

function buildSourceAttribution(profiles: EnrichedProfile[]): string {
  const lines: string[] = [];
  lines.push("# Source Attribution\n");

  for (const profile of profiles) {
    lines.push(`## ${profile.candidate.name}\n`);
    if (profile.sourceAttribution.length === 0) {
      lines.push("No source attribution available.\n");
      continue;
    }
    for (const attr of profile.sourceAttribution) {
      const urlPart = attr.url ? ` ([link](${attr.url}))` : "";
      lines.push(`- **${attr.field}:** ${attr.source}${urlPart}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function findCommonFields(profiles: EnrichedProfile[]): string[] {
  const fieldCounts = new Map<string, number>();
  for (const p of profiles) {
    for (const key of Object.keys(p.fields)) {
      if (p.fields[key] !== null && p.fields[key] !== undefined) {
        fieldCounts.set(key, (fieldCounts.get(key) || 0) + 1);
      }
    }
  }

  return Array.from(fieldCounts.entries())
    .filter(([_, count]) => count >= Math.max(2, profiles.length * 0.3))
    .sort((a, b) => b[1] - a[1])
    .map(([field]) => field)
    .slice(0, 6);
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
