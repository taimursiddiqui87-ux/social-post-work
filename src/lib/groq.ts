// Shared Groq chat-completions client with rate-limit (429) retry/backoff and
// model fallback.
//
// Rate limits: the free Groq tier enforces a tokens-per-minute (TPM) cap.
// Bursty work — e.g. drafting 4 platforms × N articles — blows through that cap
// mid-run and Groq returns HTTP 429 with a "try again in Xs" hint. This client
// honors the server-provided retry hint and backs off, so calls succeed.
//
// Model fallback: Groq retires models with little notice. When the configured
// model is rejected as unknown/decommissioned, the client walks FALLBACK_MODELS
// instead of failing every call, and sticks with the first one that answers.

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

export const GROQ_MODEL = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b";

// Tried in order when the configured model no longer exists on Groq.
const FALLBACK_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"];

// Once a model answers, later calls in this runtime start from it directly.
let resolvedModel: string | null = null;

type Role = "system" | "user" | "assistant";
export type GroqMessage = { role: Role; content: string };

interface GroqChatOpts {
  messages: GroqMessage[];
  temperature?: number;
  /** Cap output tokens — lowers TPM pressure and latency. */
  maxTokens?: number;
  /** Force a strict-JSON response (response_format: json_object). */
  jsonMode?: boolean;
  /** Max retries on 429 / 5xx. Default 5. */
  maxRetries?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Groq's retry delay: prefer the Retry-After header, else parse "try again in 3.18s". */
function retryDelayMs(res: Response, body: string): number | null {
  const hdr = res.headers.get("retry-after");
  if (hdr) {
    const s = Number(hdr);
    if (!Number.isNaN(s)) return Math.ceil(s * 1000);
  }
  const m = body.match(/try again in ([\d.]+)\s*s/i);
  if (m) return Math.ceil(parseFloat(m[1]) * 1000);
  return null;
}

/** Groq rejects retired/unknown models with 404 model_not_found or a 400 mentioning decommission. */
function modelGone(status: number, body: string): boolean {
  return (status === 404 || status === 400) && /model_not_found|decommission|does not exist/i.test(body);
}

/**
 * Calls Groq chat-completions and returns the assistant message content.
 * Retries on 429 (rate limit) and 5xx with backoff that honors the server's
 * retry hint; falls through to the next FALLBACK_MODELS entry when the model
 * itself no longer exists. Throws `Groq <status> (<model>): <body>` on
 * non-retryable errors or after exhausting retries.
 */
export async function groqChat(opts: GroqChatOpts): Promise<string> {
  const { messages, temperature = 0.7, maxTokens, jsonMode = false } = opts;
  const maxRetries = opts.maxRetries ?? 5;

  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");

  const candidates = [...new Set([resolvedModel ?? GROQ_MODEL, ...FALLBACK_MODELS])];

  let lastErr = "";
  for (const model of candidates) {
    const payload: Record<string, unknown> = { model, temperature, messages };
    // Reasoning models (gpt-oss, qwen3) spend hidden reasoning tokens out of the
    // same max_tokens budget — without headroom the visible answer gets cut off
    // ("max completion tokens reached before generating a valid document").
    const isReasoning = /gpt-oss|qwen3/i.test(model);
    if (maxTokens) payload.max_tokens = isReasoning ? maxTokens + 1024 : maxTokens;
    if (/^openai\/gpt-oss/.test(model)) payload.reasoning_effort = "low";
    if (jsonMode) payload.response_format = { type: "json_object" };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await fetch(GROQ_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        resolvedModel = model;
        const json = (await res.json()) as { choices: { message: { content: string } }[] };
        return json.choices[0]?.message?.content ?? "";
      }

      const body = (await res.text()).slice(0, 300);
      lastErr = `Groq ${res.status} (${model}): ${body}`;

      // Retired model → try the next candidate instead of failing the call.
      if (modelGone(res.status, body)) break;

      // Retry rate limits (429), transient server errors (5xx), and JSON-mode
      // generations Groq rejected as invalid — a fresh sample usually passes.
      const retryable = res.status === 429 || res.status >= 500 || /json_validate_failed/.test(body);
      if (!retryable || attempt === maxRetries) throw new Error(lastErr);

      // Honor the server's hint; otherwise exponential backoff. Cap each wait, add jitter.
      const hinted = retryDelayMs(res, body);
      const base = hinted ?? Math.min(8000, 500 * 2 ** attempt);
      await sleep(Math.min(12000, base) + Math.floor(Math.random() * 400));
    }
  }
  throw new Error(lastErr || "Groq: no usable model");
}
