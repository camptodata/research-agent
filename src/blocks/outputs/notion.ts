import { WritePayload } from "../../types";
import { NOTION_API_KEY } from "../../config";
import { writeMarkdownOutput } from "./markdown";

/**
 * Notion output — STUB.
 *
 * Falls through to markdown output until NOTION_API_KEY is configured.
 *
 * Migration steps when NOTION_API_KEY is available:
 * 1. Create Notion Internal Integration (Settings > Connections > Develop/manage integrations)
 * 2. Grant integration access to target page
 * 3. Add NOTION_API_KEY=ntn_xxx to .env
 * 4. npm install @notionhq/client
 * 5. Set OUTPUT_BACKEND=notion in .env
 * 6. Implement writeToNotion() — map WritePayload > Notion blocks
 *
 * Set NOTION_PAGE_ID in .env to point to your target Notion page.
 */

export function writeNotionOutput(payload: WritePayload): string[] {
  if (!NOTION_API_KEY) {
    console.warn("[Notion] NOTION_API_KEY not configured — falling back to markdown.");
    return writeMarkdownOutput(payload);
  }

  // Future: implement writeToNotion()
  // import { Client } from "@notionhq/client";
  // const notion = new Client({ auth: NOTION_API_KEY });
  // Map WritePayload to Notion blocks and create page
  console.warn("[Notion] Integration not yet implemented — falling back to markdown.");
  return writeMarkdownOutput(payload);
}
