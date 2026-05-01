import * as fs from "fs";
import * as path from "path";
import { WritePayload, EnrichedProfile } from "../../types";
import { RESULTS_DIR } from "../../config";

// ── CSV output writer (pure code block, no LLM) ────────────────────────────

export function writeCsvOutput(payload: WritePayload): string[] {
  const taskSlug = slugify(payload.objective);
  const outputDir = payload.outputPath || path.join(RESULTS_DIR, taskSlug);

  fs.mkdirSync(outputDir, { recursive: true });

  const csvPath = path.join(outputDir, "data.csv");
  const content = profilesToCsv(payload.profiles);
  fs.writeFileSync(csvPath, content, "utf-8");

  return [csvPath];
}

// ── Flatten profiles to CSV ─────────────────────────────────────────────────

function profilesToCsv(profiles: EnrichedProfile[]): string {
  if (profiles.length === 0) return "";

  // Collect all field keys
  const fieldKeys = new Set<string>();
  for (const p of profiles) {
    for (const key of Object.keys(p.fields)) {
      fieldKeys.add(key);
    }
  }

  const baseColumns = ["name", "domain", "score", "sources"];
  const fieldColumns = Array.from(fieldKeys).sort();
  const allColumns = [...baseColumns, ...fieldColumns];

  const rows: string[] = [];

  // Header
  rows.push(allColumns.map(escapeCsv).join(","));

  // Data rows
  for (const profile of profiles) {
    const row = allColumns.map((col) => {
      switch (col) {
        case "name":
          return escapeCsv(profile.candidate.name);
        case "domain":
          return escapeCsv(profile.candidate.domain || "");
        case "score":
          return escapeCsv(profile.candidate.score.toFixed(3));
        case "sources":
          return escapeCsv(profile.candidate.sources.join("; "));
        default: {
          const val = profile.fields[col];
          if (val === null || val === undefined) return "";
          if (typeof val === "object") return escapeCsv(JSON.stringify(val));
          return escapeCsv(String(val));
        }
      }
    });
    rows.push(row.join(","));
  }

  return rows.join("\n");
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function escapeCsv(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
