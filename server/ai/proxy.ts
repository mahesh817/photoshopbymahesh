/**
 * Natural-language editing proxy. The browser sends a downscaled preview and
 * statistics; nothing is persisted. The LLM output is validated against the
 * shared contract and retried once with the validation error on failure.
 */
import { TRPCError } from "@trpc/server";
import {
  AI_SYSTEM_PROMPT,
  extractJson,
  validateSuggestion,
  type AiRequest,
  type AiSuggestion,
} from "@shared/aiContract";
import { invokeLLM, type Message } from "../_core/llm";

export const AI_MODEL = () => process.env.LUMA_AI_MODEL || "claude-sonnet-4-6";

/* ---- token-bucket rate limiter (per client key) ----------------------- */
const BUCKET_SIZE = 8;
const REFILL_PER_MIN = 6;
const buckets = new Map<string, { tokens: number; at: number }>();

export function takeToken(key: string, now = Date.now()): boolean {
  const b = buckets.get(key) ?? { tokens: BUCKET_SIZE, at: now };
  const refill = ((now - b.at) / 60_000) * REFILL_PER_MIN;
  b.tokens = Math.min(BUCKET_SIZE, b.tokens + refill);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 5000) {
    const oldest = [...buckets.entries()].sort((x, y) => x[1].at - y[1].at).slice(0, 1000);
    oldest.forEach(([k]) => buckets.delete(k));
  }
  return true;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map(p => (p && typeof p === "object" && "text" in p ? String((p as { text: unknown }).text) : ""))
      .join("");
  }
  return "";
}

export async function suggestEdit(req: AiRequest): Promise<{ suggestion: AiSuggestion; model: string; attempts: number }> {
  const userText = [
    `User request: ${req.prompt}`,
    `Image statistics: ${JSON.stringify(req.stats)}`,
    `Current edit values: ${JSON.stringify(req.current)}`,
    "Return only the JSON object.",
  ].join("\n");
  const messages: Message[] = [
    { role: "system", content: AI_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        { type: "text", text: userText },
        { type: "image_url", image_url: { url: req.preview, detail: "low" } },
      ],
    },
  ];
  const model = AI_MODEL();
  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await invokeLLM({ messages, model, max_tokens: 1800 });
    const text = contentText(res.choices?.[0]?.message?.content);
    if (!text) {
      lastError = "empty model output";
    } else {
      try {
        const parsed = extractJson(text);
        const v = validateSuggestion(parsed);
        if (v.ok) return { suggestion: v.value, model, attempts: attempt };
        lastError = v.error;
      } catch (e) {
        lastError = e instanceof Error ? e.message : "unparseable output";
      }
      messages.push({ role: "assistant", content: text });
    }
    messages.push({
      role: "user",
      content: `Your previous reply was invalid (${lastError}). Reply again with ONLY a valid JSON object following the schema.`,
    });
  }
  throw new TRPCError({ code: "BAD_GATEWAY", message: `The AI returned invalid output twice (${lastError}).` });
}
