// Reads the private LLM endpoint from config.env. The file is parsed, never executed.
import { existsSync, readFileSync } from "node:fs";

export const API_TYPES = ["openai-completions", "openai-responses", "anthropic-messages"] as const;
export type ApiType = (typeof API_TYPES)[number];

export interface EndpointConfig {
  baseUrl: string;
  api: ApiType;
  model: string;
  apiKey: string;
  contextWindow: number;
  maxTokens: number;
  images: boolean;
}

export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(COACH_[A-Z_]+)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive whole number, got "${value}"`);
  return n;
}

export function readConfig(file: string, env: Record<string, string | undefined> = process.env): EndpointConfig {
  const saved = existsSync(file) ? parseEnvFile(readFileSync(file, "utf8")) : {};
  const get = (name: string) => env[name]?.trim() || saved[name];

  const baseUrl = (get("COACH_BASE_URL") ?? "").replace(/\/+$/, "");
  const model = get("COACH_MODEL") ?? "";
  if (!baseUrl || !model) throw new Error("COACH_BASE_URL and COACH_MODEL are required. Run: english-coach setup");
  let protocol = "";
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    // Reported below.
  }
  if (protocol !== "http:" && protocol !== "https:") throw new Error(`COACH_BASE_URL is not an http(s) address: ${baseUrl}`);

  const api = (get("COACH_API") || "openai-completions") as ApiType;
  if (!API_TYPES.includes(api)) throw new Error(`COACH_API must be one of: ${API_TYPES.join(", ")}`);

  return {
    baseUrl,
    api,
    model,
    // Servers without authentication still need a non-empty value to be sent.
    apiKey: get("COACH_API_KEY") || "none",
    contextWindow: positiveInt("COACH_CONTEXT_WINDOW", get("COACH_CONTEXT_WINDOW"), 65536),
    maxTokens: positiveInt("COACH_MAX_TOKENS", get("COACH_MAX_TOKENS"), 8192),
    images: get("COACH_IMAGES") === "1",
  };
}

/** pi expands "$NAME" and runs a leading "!command" in keys, so a literal key must be escaped. */
export function literalKey(key: string): string {
  return key.replace(/\$/g, "$$$$").replace(/^!/, "$$!");
}
