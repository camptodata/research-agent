export const stripRepeatedWhitespace = (text: string): string =>
  text.replace(/\s+/g, " ").trim();

export const countWords = (text: string): number => {
  const matches = stripRepeatedWhitespace(text).match(/\b[\p{L}\p{N}'-]+\b/gu);
  return matches ? matches.length : 0;
};

export const truncateWords = (text: string, maxWords: number): string =>
  stripRepeatedWhitespace(text).split(" ").filter(Boolean).slice(0, maxWords).join(" ");

const htmlToPlainText = (html: string): string =>
  stripRepeatedWhitespace(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<header[\s\S]*?<\/header>/gi, " ")
      .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
      .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
      .replace(/<aside[\s\S]*?<\/aside>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'"),
  );

const extractTitleFromHtml = (html: string): string => {
  const metaMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i);
  if (metaMatch?.[1]) return stripRepeatedWhitespace(metaMatch[1]);
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return titleMatch?.[1] ? stripRepeatedWhitespace(titleMatch[1]) : "";
};

const stripBoilerplate = (text: string): string => {
  const cleaned = stripRepeatedWhitespace(text)
    .replace(/skip to (content|main content|navigation)/gi, " ")
    .replace(/cookie(s)?( policy)?/gi, " ")
    .replace(/accept all( cookies)?/gi, " ")
    .replace(/privacy policy/gi, " ")
    .replace(/terms of service/gi, " ")
    .replace(/sign up|log in|login|subscribe now/gi, " ")
    .replace(/cart \d+/gi, " ");
  return stripRepeatedWhitespace(cleaned);
};

export interface ExtractedText {
  title: string;
  text: string;
  author: string | undefined;
  publishedAt: string | undefined;
}

export const extractPrimaryText = (html: string): ExtractedText => ({
  title: extractTitleFromHtml(html),
  text: stripBoilerplate(htmlToPlainText(html)),
  author: undefined,
  publishedAt: undefined,
});

export const looksBlocked = (text: string): boolean =>
  /enable javascript|sign in|subscribe to continue|access denied|captcha|verify you are human/i.test(
    text,
  );
