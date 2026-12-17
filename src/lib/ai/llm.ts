import "server-only";
// One small JSON-only interface over OpenAI, Gemini and Anthropic (whichever key is set).
// The model only reads and compares text. It is never asked for, and never trusted with, coordinates.
import { ServiceError, explainServiceError } from "@/lib/errors";

export type AiProvider = "openai" | "gemini" | "anthropic";

const DEFAULT_MODEL: Record<AiProvider, string> = {
  openai: "gpt-6-luna", // a small, low-cost model; override with OPENAI_MODEL
  gemini: "gemini-3.5-flash-lite", // override with GEMINI_MODEL
  anthropic: "claude-haiku-5-5", // override with ANTHROPIC_MODEL
};
const LABEL: Record<AiProvider, string> = { openai: "OpenAI", gemini: "Google Gemini", anthropic: "Anthropic Claude" };
const TIMEOUT_MS = 15000;

const env = (k: string) => (process.env[k] ?? "").trim().replace(/^["']|["']$/g, "");

export function aiConfig(): { provider: AiProvider; model: string; key: string; label: string } | null {
  if (/^(0|off|false|no)$/i.test(env("AI_ENABLED"))) return null;
  const keys: Record<AiProvider, string> = { openai: env("OPENAI_API_KEY"), gemini: env("GEMINI_API_KEY"), anthropic: env("ANTHROPIC_API_KEY") };
  const forced = env("AI_PROVIDER").toLowerCase() as AiProvider;
  const provider = (forced in keys && keys[forced] ? forced : (["openai", "gemini", "anthropic"] as AiProvider[]).find((p) => keys[p])) as AiProvider | undefined;
  if (!provider) return null;
  const model = env(`${provider.toUpperCase()}_MODEL`) || DEFAULT_MODEL[provider];
  return { provider, model, key: keys[provider], label: LABEL[provider] };
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctrl.signal, cache: "no-store" });
  } catch (e) {
    const status = (e as Error).name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR";
    throw new ServiceError("ai", status, (e as Error).message, null, explainServiceError("ai", status));
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  let j: any = null;
  try {
    j = JSON.parse(text || "null");
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const status = `HTTP_${res.status}`;
    // Never echo request headers or URL: they carry the key.
    const message = String(j?.error?.message ?? j?.error?.type ?? text.slice(0, 200));
    throw new ServiceError("ai", status, message, res.status, explainServiceError("ai", status, message));
  }
  return j;
}

function firstJson(s: string): unknown {
  const t = s.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    return JSON.parse(t);
  } catch {
    const i = t.indexOf("{");
    const j = t.lastIndexOf("}");
    if (i >= 0 && j > i) return JSON.parse(t.slice(i, j + 1));
    throw new ServiceError("ai", "BAD_OUTPUT", "The AI model did not return JSON.", null, explainServiceError("ai", "BAD_OUTPUT"));
  }
}

/** Ask the configured model for a JSON object matching `schema`. */
export async function askJson(system: string, user: string, schema: Record<string, unknown>): Promise<unknown> {
  const c = aiConfig();
  if (!c) throw new ServiceError("ai", "MISSING_KEY", "No AI key is set", null, explainServiceError("ai", "MISSING_KEY"));
  if (c.provider === "openai") {
    const j = await post(
      "https://api.openai.com/v1/chat/completions",
      { Authorization: `Bearer ${c.key}` },
      {
        model: c.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema } },
      },
    );
    return firstJson(String(j?.choices?.[0]?.message?.content ?? ""));
  }
  if (c.provider === "gemini") {
    const j = await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(c.model)}:generateContent`,
      { "x-goog-api-key": c.key },
      {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: `${user}\n\nReply with JSON only, matching this JSON Schema:\n${JSON.stringify(schema)}` }] }],
        generationConfig: { responseMimeType: "application/json" },
      },
    );
    return firstJson(String(j?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? "").join("") ?? ""));
  }
  const j = await post(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": c.key, "anthropic-version": "2023-06-01" },
    {
      model: c.model,
      max_tokens: 1200,
      system: `${system}\n\nReply with one JSON object only, matching this JSON Schema:\n${JSON.stringify(schema)}`,
      messages: [{ role: "user", content: user }],
    },
  );
  return firstJson(String(j?.content?.map((b: any) => (b?.type === "text" ? b.text : "")).join("") ?? ""));
}
