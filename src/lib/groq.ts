// Shared Groq chat-completions client with rate-limit (429) retry/backoff.
//
// Why this exists: the free Groq tier enforces a tokens-per-minute (TPM) cap
// (currently 12,000 TPM on llama-3.3-70b-versatile). Bursty work — e.g.
// drafting 4 platforms × N articles — blows through that cap mid-run and Groq
// returns HTTP 429 with a "try again in Xs" hint. Previously each caller did a
// raw fetch with no retry, so those calls just failed. This client honors the
// server-provided retry hint and backs off, so calls succeed instead.

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

export const GROQ_MODEL = process.env.GROQ_MODEL?.trim() || "llama-3.3-70b-versatile";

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

/**
 * Calls Groq chat-completions and returns the assistant message content.
 * Retries on 429 (rate limit) and 5xx with backoff that honors the server's
 * retry hint. Throws `Groq <status>: <body>` on non-retryable errors or after
 * exhausting retries.
 */
export async function groqChat(opts: GroqChatOpts): Promise<string> {
  const { messages, temperature = 0.7, maxTokens, jsonMode = false } = opts;
  const maxRetries = opts.maxRetries ?? 5;

  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");

  const payload: Record<string, unknown> = { model: GROQ_MODEL, temperature, messages };
  if (maxTokens) payload.max_tokens = maxTokens;
  if (jsonMode) payload.response_format = { type: "json_object" };

  let lastErr = "";
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      const json = (await res.json()) as { choices: { message: { content: string } }[] };
      return json.choices[0]?.message?.content ?? "";
    }

    const body = (await res.text()).slice(0, 300);
    lastErr = `Groq ${res.status}: ${body}`;

    // Only rate-limit (429) and transient server errors (5xx) are worth retrying.
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt === maxRetries) throw new Error(lastErr);

    // Honor the server's hint; otherwise exponential backoff. Cap each wait, add jitter.
    const hinted = retryDelayMs(res, body);
    const base = hinted ?? Math.min(8000, 500 * 2 ** attempt);
    await sleep(Math.min(12000, base) + Math.floor(Math.random() * 400));
  }
  throw new Error(lastErr || "Groq: unknown error");
}
