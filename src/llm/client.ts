import { spawn } from "child_process";
import { writeFileSync, unlinkSync, mkdtempSync, rmdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { LLM_BACKEND, ANTHROPIC_API_KEY } from "../config";
import { LLMClient, LLMResponse } from "../types";

const CLI_TIMEOUT_MS = 120_000; // 120s max per LLM call

// ── CLI Client (uses claude --print) ────────────────────────────────────────

class CLIClient implements LLMClient {
  private async runClaude(prompt: string, systemPrompt?: string): Promise<string> {
    const tmp = mkdtempSync(join(tmpdir(), "claude-llm-"));
    const systemFile = systemPrompt ? join(tmp, "system.txt") : null;

    try {
      if (systemPrompt && systemFile) {
        writeFileSync(systemFile, systemPrompt, "utf-8");
      }

      const args = ["--print", "--output-format", "text"];
      if (systemFile) {
        args.push("--system-prompt-file", systemFile);
      }

      return await new Promise<string>((resolve, reject) => {
        const child = spawn("claude", args, {
          shell: process.platform === "win32",
          stdio: ["pipe", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        let killed = false;

        const timer = setTimeout(() => {
          killed = true;
          child.kill();
          reject(new Error(`claude --print timed out after ${CLI_TIMEOUT_MS / 1000}s`));
        }, CLI_TIMEOUT_MS);

        child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
        child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

        child.on("error", (err) => {
          clearTimeout(timer);
          reject(new Error(`claude spawn failed: ${err.message}`));
        });

        child.on("close", (code) => {
          clearTimeout(timer);
          if (killed) return;
          if (code !== 0) {
            reject(new Error(`claude --print exited ${code}: ${stderr}`));
            return;
          }
          resolve(stdout.trim());
        });

        child.stdin.write(prompt);
        child.stdin.end();
      });
    } finally {
      try { if (systemFile) unlinkSync(systemFile); } catch {}
      try { rmdirSync(tmp); } catch {}
    }
  }

  async ask(prompt: string, systemPrompt?: string): Promise<LLMResponse> {
    const text = await this.runClaude(prompt, systemPrompt);
    return { text };
  }

  async askJSON<T>(prompt: string, systemPrompt?: string): Promise<T> {
    const jsonSystemPrompt = [
      systemPrompt || "",
      "CRITICAL: You MUST respond with valid JSON only. No preamble, no markdown, no code fences, no explanation. Start with { and end with }.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const raw = await this.runClaude(prompt, jsonSystemPrompt);

    // Extract JSON — handle prose wrapping or code fences
    let cleaned = raw;
    cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "");
    const jsonStart = cleaned.indexOf("{");
    const jsonEnd = cleaned.lastIndexOf("}");
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      cleaned = cleaned.slice(jsonStart, jsonEnd + 1);
    }

    return JSON.parse(cleaned) as T;
  }
}

// ── API Client (stub — Anthropic SDK) ───────────────────────────────────────

class APIClient implements LLMClient {
  async ask(prompt: string, systemPrompt?: string): Promise<LLMResponse> {
    void ANTHROPIC_API_KEY;
    void systemPrompt;
    throw new Error(
      "API client not yet implemented. Set LLM_BACKEND=cli or install @anthropic-ai/sdk and implement.",
    );
  }

  async askJSON<T>(prompt: string, systemPrompt?: string): Promise<T> {
    const response = await this.ask(prompt, systemPrompt);
    return JSON.parse(response.text) as T;
  }
}

// ── Factory ─────────────────────────────────────────────────────────────────

export function createLLMClient(): LLMClient {
  if (LLM_BACKEND === "api") {
    return new APIClient();
  }
  return new CLIClient();
}
