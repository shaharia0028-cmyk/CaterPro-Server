import { env } from "../../config/env.js";

export const isGeminiConfigured = () => Boolean(env.GEMINI_API_KEY);

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/** Calls Gemini. Throws on any problem so the caller can fall back to a database-only answer. */
export async function askGemini(opts: { system: string; history: ChatTurn[]; prompt: string }): Promise<string> {
  const base = (env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/$/, "");
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const res = await fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [
        ...opts.history.map((h) => ({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.content }] })),
        { role: "user", parts: [{ text: opts.prompt }] },
      ],
      generationConfig: { temperature: 0.3, maxOutputTokens: 1500 },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${data?.error?.message ?? "request failed"}`);
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("").trim();
  if (!text) throw new Error("Gemini returned no text");
  return text;
}
