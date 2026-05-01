const TRACKING_PARAMS = new Set([
  "fbclid", "gclid", "jobid", "licu", "lipi", "midtoken",
  "trk", "trkinfo", "refid", "ref", "source", "sessionid",
]);

const COMPANY_SUFFIXES =
  /\b(gmbh|mbh|inc|llc|ltd|limited|corp|corporation|co|company|holding|holdings|ag|se|plc|sarl|bv|oy|kg|ug|group)\b/gi;

export const normalizeUrl = (url: string): string => {
  const trimmed = String(url || "").trim();
  if (!trimmed) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  if (/^(www\.|[a-z0-9-]+\.[a-z]{2,})(\/|$)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
};

export const safeHostname = (url: string): string => {
  try {
    return new URL(normalizeUrl(url)).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "unknown";
  }
};

export const canonicalizeUrl = (url: string): string => {
  try {
    const parsed = new URL(normalizeUrl(url));
    parsed.hash = "";
    const kept = new URLSearchParams();
    for (const [key, value] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (!lower.startsWith("utm_") && !TRACKING_PARAMS.has(lower)) {
        kept.append(key, value);
      }
    }
    parsed.search = kept.toString() ? `?${kept.toString()}` : "";
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return normalizeUrl(url);
  }
};

export const companyAliasesFromName = (company: string): string[] => {
  const cleaned = String(company || "")
    .replace(/[.,/]+/g, " ")
    .replace(COMPANY_SUFFIXES, " ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases = [String(company || "").trim(), cleaned]
    .filter(Boolean)
    .filter(
      (value, index, arr) =>
        arr.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index,
    );
  const collapsed = cleaned.replace(/\s+/g, " ").trim();
  const firstTwo = collapsed.split(" ").slice(0, 2).join(" ").trim();
  if (firstTwo && !aliases.some((value) => value.toLowerCase() === firstTwo.toLowerCase())) {
    aliases.push(firstTwo);
  }
  return aliases.slice(0, 3);
};

export const extractDomain = (url: string): string | null => {
  try {
    return new URL(normalizeUrl(url)).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

export const uniqueStrings = (values: string[]): string[] =>
  values.filter(
    (value, index) =>
      values.findIndex((item) => item.toLowerCase() === value.toLowerCase()) === index,
  );

export const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
