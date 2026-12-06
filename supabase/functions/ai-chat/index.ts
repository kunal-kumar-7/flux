// Flux AI: an HR assistant that can read and change the company's data.
//
// Works with whichever AI provider key is configured (see the shared core
// below): Google Gemini, Anthropic Claude, OpenAI, Groq or OpenRouter. Set ONE
// of these in Supabase → Edge Functions → Secrets:
//   GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, GROQ_API_KEY,
//   OPENROUTER_API_KEY, or AI_API_KEY (provider detected from the key's shape).
// Optional: AI_MODEL to pin a model, AI_PROVIDER / AI_BASE_URL to override.
//
// Security model
// - The caller must be signed in. The function verifies the user's JWT and
//   builds a Supabase client *as that user*, so every read and write goes
//   through the same row-level-security policies as the app itself.
// - No service-role key is used anywhere in this function.
//
// GET on this function is a health check: it reports which provider and model
// would be used and whether the key is accepted, without exposing the key.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

// ---- BEGIN shared AI core (identical in Flux and MedFlow) ----

export type AiTool = { name: string; description: string; parameters: Record<string, unknown>; mutates?: string };
export type ChatTurn = { role: "user" | "assistant"; content: string };
export type ToolResult = { ok: boolean; data?: unknown; error?: string };

type ProviderKind = "gemini" | "anthropic" | "openai";
interface Provider { kind: ProviderKind; name: string; key: string; baseUrl: string; model?: string }

const MAX_TOOL_ROUNDS = 6;
let REQUEST_TIMEOUT_MS = 45_000; // per model call, so a stuck provider can't hang the chat

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

class ProviderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const env = (k: string) => Deno.env.get(k)?.trim() || undefined;

/** Finds the configured key and works out which provider it belongs to. */
export function detectProvider(): Provider | null {
  const sources: [string, string | null][] = [
    ["AI_API_KEY", null], ["GEMINI_API_KEY", "gemini"], ["GOOGLE_API_KEY", "gemini"],
    ["ANTHROPIC_API_KEY", "anthropic"], ["OPENAI_API_KEY", "openai"], ["GROQ_API_KEY", "groq"],
    ["OPENROUTER_API_KEY", "openrouter"],
  ];
  let key: string | undefined, hint: string | null = null;
  for (const [name, h] of sources) { const v = env(name); if (v) { key = v; hint = h; break; } }
  if (!key) return null;

  let name = env("AI_PROVIDER")?.toLowerCase() ?? hint ?? "";
  if (!name) {
    if (key.startsWith("sk-ant-")) name = "anthropic";
    else if (key.startsWith("AIza") || key.startsWith("AQ.")) name = "gemini";
    else if (key.startsWith("gsk_")) name = "groq";
    else if (key.startsWith("sk-or-")) name = "openrouter";
    else name = "openai";
  }
  const model = env("AI_MODEL");
  const custom = env("AI_BASE_URL");
  switch (name) {
    case "gemini": case "google":
      return { kind: "gemini", name: "Google Gemini", key, model, baseUrl: custom ?? "https://generativelanguage.googleapis.com/v1beta" };
    case "anthropic": case "claude":
      return { kind: "anthropic", name: "Anthropic Claude", key, model, baseUrl: custom ?? "https://api.anthropic.com/v1" };
    case "groq":
      return { kind: "openai", name: "Groq", key, model, baseUrl: custom ?? "https://api.groq.com/openai/v1" };
    case "openrouter":
      return { kind: "openai", name: "OpenRouter", key, model, baseUrl: custom ?? "https://openrouter.ai/api/v1" };
    default:
      return { kind: "openai", name: custom ? "OpenAI-compatible" : "OpenAI", key, model, baseUrl: custom ?? "https://api.openai.com/v1" };
  }
}

// ---------- model selection ----------

let cachedModels: { at: number; list: string[] } | null = null;

function versionOf(id: string): number {
  const m = id.match(/(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

/** Ordered list of models to try: the pinned one first, then sensible fallbacks. */
async function candidateModels(p: Provider): Promise<string[]> {
  const pinned = p.model ? [p.model] : [];
  if (p.kind === "anthropic") return [...pinned, "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"];

  if (cachedModels && Date.now() - cachedModels.at < 10 * 60_000) return [...new Set([...pinned, ...cachedModels.list])];

  let discovered: string[] = [];
  try {
    if (p.kind === "gemini") {
      const r = await fetch(`${p.baseUrl}/models?pageSize=1000`, { headers: { "x-goog-api-key": p.key }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new ProviderError(r.status, await r.text());
      const { models = [] } = await r.json() as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
      const ids = models
        .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""))
        .filter((id) => id.startsWith("gemini-") && !/(image|tts|audio|live|embed|vision|robotics|computer|exp|thinking|native|learnlm|8b)/.test(id));
      const rank = (id: string) => {
        const lite = id.includes("lite"), pro = id.includes("pro"), preview = /preview|latest/.test(id);
        // Flash-Lite first: fast, generous free-tier limits, reliable tool use. Bigger models are fallbacks.
        const tier = lite ? 0 : id.includes("flash") ? 1 : pro ? 2 : 3;
        return tier * 1000 + (preview ? 100 : 0) - versionOf(id) * 10;
      };
      discovered = ids.sort((a, b) => rank(a) - rank(b));
      discovered.splice(Math.min(discovered.length, 2), 0, "gemini-flash-latest");
    } else {
      const r = await fetch(`${p.baseUrl}/models`, { headers: { Authorization: `Bearer ${p.key}` }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new ProviderError(r.status, await r.text());
      const { data = [] } = await r.json() as { data?: { id: string }[] };
      const ids = data.map((m) => m.id);
      const prefs = [/gpt-5[\w.-]*mini$/, /gpt-4\.1-mini$/, /gpt-4o-mini$/, /llama-3\.3-70b/, /gpt-oss-120b/, /claude.*sonnet/, /gemini.*flash/, /mini/, /70b/];
      for (const re of prefs) for (const id of ids) if (re.test(id) && !discovered.includes(id)) discovered.push(id);
      if (!discovered.length) discovered = ids.slice(0, 3);
    }
  } catch (e) {
    if (e instanceof ProviderError && (e.status === 401 || e.status === 403)) throw e;
    console.warn("model discovery failed", e);
  }
  if (!discovered.length) discovered = p.kind === "gemini" ? ["gemini-flash-latest", "gemini-2.5-flash", "gemini-flash-lite-latest"] : ["gpt-4o-mini"];
  cachedModels = { at: Date.now(), list: discovered.slice(0, 5) };
  return [...new Set([...pinned, ...cachedModels.list])];
}

// ---------- provider adapters ----------
// Each adapter runs one model turn: it streams visible text through `emit`
// and returns the tool calls the model asked for (empty when it's done).

type ToolCall = { id: string; name: string; args: Record<string, unknown> };

interface Session {
  turn(model: string, emit: (t: string) => void): Promise<ToolCall[]>;
  addResults(results: { call: ToolCall; result: ToolResult }[]): void;
}

async function failFrom(r: Response): Promise<never> {
  const text = await r.text().catch(() => "");
  let message = text;
  try { const j = JSON.parse(text); message = j.error?.message ?? j.message ?? text; } catch { /* keep raw */ }
  throw new ProviderError(r.status, message.slice(0, 500));
}

async function* sseEvents(r: Response): AsyncGenerator<string> {
  const reader = r.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      if (line.startsWith("data:")) yield line.slice(5).trim();
    }
  }
  if (buf.startsWith("data:")) yield buf.slice(5).trim();
}

let geminiStreamOverride: boolean | null = null; // set by the health check to compare modes

function geminiSession(p: Provider, system: string, history: ChatTurn[], tools: AiTool[]): Session {
  type Part = Record<string, unknown>;
  const contents: { role: string; parts: Part[] }[] = history.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  // Gemini rejects OBJECT schemas with no properties, so omit them for no-arg tools.
  const declarations = tools.map(({ name, description, parameters }) =>
    Object.keys((parameters.properties as object) ?? {}).length ? { name, description, parameters } : { name, description });
  return {
    async turn(model, emit) {
      const stream = geminiStreamOverride ?? env("AI_STREAM") !== "0";
      const url = `${p.baseUrl}/models/${encodeURIComponent(model)}:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`;
      const r = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "Content-Type": "application/json", "x-goog-api-key": p.key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          // Gemini 3 thinks deeply by default, which is slow under load; chat needs quick turns.
          ...(/^gemini-3/.test(model) ? { generationConfig: { thinkingConfig: { thinkingLevel: env("AI_THINKING") ?? "low" } } } : {}),
          ...(declarations.length ? { tools: [{ functionDeclarations: declarations }], toolConfig: { functionCallingConfig: { mode: "AUTO" } } } : {}),
        }),
      });
      if (!r.ok) await failFrom(r);
      const parts: Part[] = [];
      let blocked = "";
      const take = (chunk: any) => {
        if (chunk.error) throw new ProviderError(chunk.error.code ?? 500, chunk.error.message ?? "Gemini error");
        if (chunk.promptFeedback?.blockReason) blocked = chunk.promptFeedback.blockReason;
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          parts.push(part);
          if (typeof part.text === "string" && !part.thought) emit(part.text);
        }
      };
      if (stream) {
        for await (const data of sseEvents(r)) {
          if (!data) continue;
          let chunk: any;
          try { chunk = JSON.parse(data); } catch { continue; }
          take(chunk);
        }
      } else {
        take(await r.json());
      }
      if (!parts.length && blocked) emit(`I can't help with that request (${blocked.toLowerCase()}).`);
      if (parts.length) contents.push({ role: "model", parts });
      return parts.filter((pt) => pt.functionCall).map((pt, i) => {
        const fc = pt.functionCall as { id?: string; name: string; args?: Record<string, unknown> };
        return { id: fc.id ?? `call_${i}`, name: fc.name, args: fc.args ?? {}, };
      });
    },
    addResults(results) {
      contents.push({
        role: "user",
        parts: results.map(({ call, result }) => ({
          functionResponse: { ...(call.id.startsWith("call_") ? {} : { id: call.id }), name: call.name, response: result },
        })),
      });
    },
  };
}

function anthropicSession(p: Provider, system: string, history: ChatTurn[], tools: AiTool[]): Session {
  const messages: { role: string; content: unknown }[] = history.map((m) => ({ role: m.role, content: m.content }));
  const toolDefs = tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters }));
  return {
    async turn(model, emit) {
      const r = await fetch(`${p.baseUrl}/messages`, {
        method: "POST",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "Content-Type": "application/json", "x-api-key": p.key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 8000, system, tools: toolDefs, messages, stream: true }),
      });
      if (!r.ok) await failFrom(r);
      const blocks: any[] = [];
      for await (const data of sseEvents(r)) {
        let ev: any;
        try { ev = JSON.parse(data); } catch { continue; }
        if (ev.type === "content_block_start") blocks[ev.index] = { ...ev.content_block, _json: "" };
        else if (ev.type === "content_block_delta") {
          const b = blocks[ev.index];
          if (ev.delta.type === "text_delta") { b.text = (b.text ?? "") + ev.delta.text; emit(ev.delta.text); }
          else if (ev.delta.type === "input_json_delta") b._json += ev.delta.partial_json;
        } else if (ev.type === "error") throw new ProviderError(529, ev.error?.message ?? "Anthropic error");
      }
      const content = blocks.filter(Boolean).map(({ _json, ...b }) => {
        if (b.type === "tool_use") { try { b.input = _json ? JSON.parse(_json) : {}; } catch { b.input = {}; } }
        return b;
      });
      if (content.length) messages.push({ role: "assistant", content });
      return content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input ?? {} }));
    },
    addResults(results) {
      messages.push({
        role: "user",
        content: results.map(({ call, result }) => ({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify(result), is_error: !result.ok })),
      });
    },
  };
}

function openaiSession(p: Provider, system: string, history: ChatTurn[], tools: AiTool[]): Session {
  const messages: Record<string, unknown>[] = [{ role: "system", content: system }, ...history];
  const toolDefs = tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
  return {
    async turn(model, emit) {
      const r = await fetch(`${p.baseUrl}/chat/completions`, {
        method: "POST",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
        body: JSON.stringify({ model, messages, tools: toolDefs, tool_choice: "auto" }),
      });
      if (!r.ok) await failFrom(r);
      const out = await r.json();
      const msg = out.choices?.[0]?.message ?? {};
      if (msg.content) emit(msg.content);
      messages.push({ role: "assistant", content: msg.content ?? "", ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) });
      return (msg.tool_calls ?? []).map((c: any) => {
        let args = {};
        try { args = JSON.parse(c.function.arguments || "{}"); } catch { /* empty */ }
        return { id: c.id, name: c.function.name, args };
      });
    },
    addResults(results) {
      for (const { call, result } of results) messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    },
  };
}

function friendlyError(e: unknown, appName: string): string {
  if (e instanceof ProviderError) {
    if (e.status === 401 || e.status === 403) return `${appName}'s AI key was rejected by the provider. An admin needs to check the key in the Supabase function secrets. (${e.message.slice(0, 160)})`;
    if (e.status === 429) return `${appName} has hit the AI provider's rate limit. Wait a minute and try again.`;
    if (e.status === 400) return `The AI provider rejected the request: ${e.message.slice(0, 200)}`;
    return `The AI provider returned an error (${e.status}). Please try again.`;
  }
  return `${appName} hit an error. Please try again.`;
}

/** Health check used by GET: confirms the key works and which model would be used. */
export async function healthCheck(params: URLSearchParams) {
  if (params.get("stream") === "0") geminiStreamOverride = false;
  if (params.get("stream") === "1") geminiStreamOverride = true;
  const saved = REQUEST_TIMEOUT_MS;
  if (params.get("timeout")) REQUEST_TIMEOUT_MS = Math.min(Number(params.get("timeout")) || saved, 140_000);
  try { return await runHealthCheck(params); } finally { geminiStreamOverride = null; REQUEST_TIMEOUT_MS = saved; }
}

async function runHealthCheck(params: URLSearchParams) {
  const deep = params.has("deep");
  const p = detectProvider();
  if (!p) return { configured: false, error: "No AI key set. Add GEMINI_API_KEY (or another provider's key) to the function secrets." };
  try {
    const pinned = params.get("deep");
    const models = pinned ? [pinned] : await candidateModels(p);
    const result: Record<string, unknown> = { configured: true, provider: p.name, model: models[0], fallbacks: models.slice(1) };
    if (deep) {
      for (const model of models.slice(0, 2)) {
        const started = Date.now();
        try {
          let text = "";
          const s = { gemini: geminiSession, anthropic: anthropicSession, openai: openaiSession }[p.kind](p, "Reply with the single word: ok", [{ role: "user", content: "ping" }], []);
          await s.turn(model, (t) => { text += t; });
          // Tool-use self-test: the model must call a tool and use its result. Touches no data.
          const probe: AiTool = { name: "add_numbers", description: "Adds two numbers and returns the sum.", parameters: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] } };
          const t2 = { gemini: geminiSession, anthropic: anthropicSession, openai: openaiSession }[p.kind](p, "You must use the add_numbers tool for any arithmetic, then reply with just the number.", [{ role: "user", content: "What is 17 + 25?" }], [probe]);
          let answer = "";
          const calls = await t2.turn(model, (t) => { answer += t; });
          if (calls.length) {
            t2.addResults(calls.map((call) => ({ call, result: { ok: true, data: { sum: Number(call.args.a) + Number(call.args.b) } } })));
            answer = "";
            await t2.turn(model, (t) => { answer += t; });
          }
          return { ...result, model, ms: Date.now() - started, reply: text.trim().slice(0, 40), toolCall: calls[0] ? { name: calls[0].name, args: calls[0].args } : null, toolAnswer: answer.trim().slice(0, 40), ok: calls.length > 0 && answer.includes("42") };
        } catch (e) { result[`error_${model}`] = `${Date.now() - started}ms ` + (e instanceof ProviderError ? `${e.status}: ${e.message.slice(0, 160)}` : String(e)); }
      }
      return { ...result, ok: false };
    }
    return { ...result, ok: true };
  } catch (e) {
    return { configured: true, provider: p.name, ok: false, error: e instanceof ProviderError ? `${e.status}: ${e.message.slice(0, 200)}` : String(e) };
  }
}

/**
 * Runs the conversation with tool use and returns an SSE stream in the
 * OpenAI-like shape `data: {choices:[{delta:{content}}]}` that the web client
 * reads. Extra events `data: {"type":"action",...}` tell the client which
 * tables changed so the UI can refresh straight away.
 */
export function runAgentStream(opts: {
  appName: string;
  system: string;
  history: ChatTurn[];
  tools: AiTool[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      const emit = (text: string) => text && send({ choices: [{ delta: { content: text } }] });
      try {
        const p = detectProvider();
        if (!p) { emit(`⚠️ ${opts.appName} AI isn't configured yet: add GEMINI_API_KEY (or another AI provider key) to the Supabase Edge Function secrets.`); return; }
        const session = { gemini: geminiSession, anthropic: anthropicSession, openai: openaiSession }[p.kind](p, opts.system, opts.history, opts.tools);
        const models = await candidateModels(p);
        let modelIndex = 0;
        send({ type: "meta", provider: p.name, model: models[0] });

        let wroteText = false;
        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
          let calls: ToolCall[] | null = null;
          // Try the preferred model; on quota / availability errors fall back to the next one.
          while (calls === null) {
            let emitted = false;
            try {
              calls = await session.turn(models[modelIndex], (t) => {
                if (!t) return;
                if (!emitted && wroteText) emit("\n\n");
                emitted = true; wroteText = true; emit(t);
              });
            } catch (e) {
              const timedOut = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
              const retryable = timedOut || e instanceof ProviderError && [404, 429, 500, 503, 529].includes(e.status) || (e instanceof ProviderError && e.status === 400 && /model|not found|not supported/i.test(e.message));
              console.warn(`model ${models[modelIndex]} failed`, e);
              if (!retryable || emitted || modelIndex >= models.length - 1) throw e;
              modelIndex++;
              send({ type: "meta", provider: p.name, model: models[modelIndex] });
            }
          }
          if (!calls.length) break;
          if (round === MAX_TOOL_ROUNDS) { emit("\n\n(Stopped after several steps. Ask me to continue if needed.)"); break; }

          const results = [];
          for (const call of calls) {
            const tool = opts.tools.find((t) => t.name === call.name);
            send({ type: "tool", name: call.name, status: "running" });
            let result: ToolResult;
            try { result = tool ? await opts.runTool(call.name, call.args) : { ok: false, error: `Unknown tool ${call.name}` }; }
            catch (e) { result = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
            send({ type: "tool", name: call.name, status: result.ok ? "done" : "error", error: result.error });
            if (result.ok && tool?.mutates) send({ type: "action", table: tool.mutates, tool: call.name });
            results.push({ call, result });
          }
          session.addResults(results);
        }
      } catch (err) {
        console.error("ai error", err);
        emit(`\n\n⚠️ ${friendlyError(err, opts.appName)}`);
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}

/** Parses the request body into a clean chat history (last 20 turns, starting with the user). */
export function parseHistory(body: { messages?: { role: string; content: string }[] }): ChatTurn[] {
  const history = (body.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 20000) }));
  while (history.length && history[0].role !== "user") history.shift();
  return history;
}

// ---- END shared AI core ----

// ---------- Flux tools ----------

const tools: AiTool[] = [
  {
    name: "search_employees",
    description: "Find employees by name, email, role, department or status. Returns up to 50 matches with id, name, role, department, status, salary (monthly, USD), level, manager and email. Always use it to look up an employee's id before updating them.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Text to match. Empty string lists everyone." } },
      required: ["query"],
    },
  },
  {
    name: "add_employee",
    mutates: "employees",
    description: "Add a new employee. Needs HR manager or admin rights; the database refuses otherwise. Salary is monthly in USD.",
    parameters: {
      type: "object",
      properties: {
        first_name: { type: "string" },
        last_name: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        role: { type: "string", description: "Job title, e.g. 'Frontend Engineer'" },
        department: { type: "string" },
        level: { type: "string", description: "Junior, Mid, Senior, Lead…" },
        manager: { type: "string" },
        city: { type: "string" },
        salary: { type: "number", description: "Monthly salary in USD" },
        join_date: { type: "string", description: "YYYY-MM-DD; defaults to today" },
      },
      required: ["first_name", "last_name"],
    },
  },
  {
    name: "update_employee",
    mutates: "employees",
    description: "Change fields on an existing employee by id (salary, role, department, status, etc.). Only include the fields that change. Status is one of active, on-leave, inactive.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Employee UUID from search_employees" },
        first_name: { type: "string" },
        last_name: { type: "string" },
        email: { type: "string" },
        phone: { type: "string" },
        role: { type: "string" },
        department: { type: "string" },
        level: { type: "string" },
        status: { type: "string", enum: ["active", "on-leave", "inactive"] },
        salary: { type: "number", description: "New monthly salary in USD" },
        bonus: { type: "number" },
        performance_score: { type: "integer" },
        manager: { type: "string" },
        city: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "delete_employee",
    mutates: "employees",
    description: "Permanently remove an employee by id. Only do this when the user clearly asks to delete or remove someone. Admin only.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "list_leave_requests",
    description: "List leave requests, newest first, with the employee's name. Filter by status.",
    parameters: {
      type: "object",
      properties: { status: { type: "string", enum: ["pending", "approved", "rejected", "any"] } },
      required: ["status"],
    },
  },
  {
    name: "create_leave_request",
    mutates: "leave_requests",
    description: "File a leave request for an employee (look up their id first).",
    parameters: {
      type: "object",
      properties: {
        employee_id: { type: "string" },
        leave_type: { type: "string", description: "vacation, sick, personal, parental…" },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
        reason: { type: "string" },
      },
      required: ["employee_id", "start_date", "end_date"],
    },
  },
  {
    name: "decide_leave_request",
    mutates: "leave_requests",
    description: "Approve or reject one leave request by id.",
    parameters: {
      type: "object",
      properties: { id: { type: "string" }, status: { type: "string", enum: ["approved", "rejected"] } },
      required: ["id", "status"],
    },
  },
  {
    name: "create_announcement",
    mutates: "announcements",
    description: "Post a company announcement. Needs HR manager or admin rights.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        category: { type: "string", enum: ["Company", "HR", "Events", "Facilities", "Recognition"] },
        pinned: { type: "boolean" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "list_projects",
    description: "List projects with status, progress, deadline and task counts.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "create_project",
    mutates: "projects",
    description: "Create a project.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["Planning", "Active", "On Hold", "Completed"] },
        deadline: { type: "string", description: "YYYY-MM-DD" },
        budget: { type: "number" },
      },
      required: ["name"],
    },
  },
  {
    name: "update_project",
    mutates: "projects",
    description: "Update a project by id: status, progress (0-100), deadline, task counts.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["Planning", "Active", "On Hold", "Completed"] },
        progress: { type: "integer" },
        deadline: { type: "string" },
        tasks_total: { type: "integer" },
        tasks_completed: { type: "integer" },
      },
      required: ["id"],
    },
  },
];

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== "").map((k) => [k, o[k]]));

const EMPLOYEE_FIELDS = ["first_name", "last_name", "email", "phone", "role", "department", "level", "status", "salary", "bonus", "performance_score", "manager", "city"];

async function runTool(db: SupabaseClient, name: string, input: Record<string, unknown>, author: string): Promise<ToolResult> {
  const done = (data: unknown, error: { message: string } | null): ToolResult =>
    error ? { ok: false, error: error.message } : { ok: true, data };
  const nothing = (what: string): ToolResult => ({ ok: false, error: `No ${what} changed: wrong id, or your role doesn't allow it.` });

  switch (name) {
    case "search_employees": {
      const q = String(input.query ?? "").replace(/[%,()]/g, " ").trim();
      let req = db.from("employees").select("id, first_name, last_name, email, role, department, level, status, salary, manager, performance_score, join_date").order("first_name").limit(50);
      if (q) {
        const words = q.split(/\s+/).filter(Boolean);
        const cols = ["first_name", "last_name", "email", "role", "department", "status"];
        req = req.or(words.flatMap((w) => cols.map((c) => `${c}.ilike.%${w}%`)).join(","));
      }
      const { data, error } = await req;
      return done(data, error);
    }
    case "add_employee": {
      const row = { join_date: new Date().toISOString().slice(0, 10), status: "active", ...pick(input, [...EMPLOYEE_FIELDS, "join_date"]) };
      const { data, error } = await db.from("employees").insert(row).select("id, first_name, last_name, role, department, salary").single();
      return done(data, error);
    }
    case "update_employee": {
      const updates = pick(input, EMPLOYEE_FIELDS);
      if (!Object.keys(updates).length) return { ok: false, error: "No fields to update" };
      const { data, error } = await db.from("employees").update(updates).eq("id", String(input.id)).select("id, first_name, last_name, role, department, status, salary").maybeSingle();
      if (!error && !data) return nothing("employee");
      return done(data, error);
    }
    case "delete_employee": {
      const { data, error } = await db.from("employees").delete().eq("id", String(input.id)).select("id, first_name, last_name").maybeSingle();
      if (!error && !data) return nothing("employee");
      return done(data, error);
    }
    case "list_leave_requests": {
      let req = db.from("leave_requests")
        .select("id, leave_type, start_date, end_date, reason, status, employee:employees!leave_requests_employee_id_fkey(first_name, last_name)")
        .order("created_at", { ascending: false }).limit(50);
      if (input.status && input.status !== "any") req = req.eq("status", String(input.status));
      const { data, error } = await req;
      return done(data, error);
    }
    case "create_leave_request": {
      const row = { leave_type: "vacation", ...pick(input, ["employee_id", "leave_type", "start_date", "end_date", "reason"]) };
      const { data, error } = await db.from("leave_requests").insert(row).select("id, status, start_date, end_date").single();
      return done(data, error);
    }
    case "decide_leave_request": {
      const { data, error } = await db.from("leave_requests").update({ status: input.status, updated_at: new Date().toISOString() }).eq("id", String(input.id)).select("id, status").maybeSingle();
      if (!error && !data) return nothing("leave request");
      return done(data, error);
    }
    case "create_announcement": {
      const row = {
        category: "Company",
        ...pick(input, ["title", "content", "category", "pinned"]),
        author,
        author_initials: author.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
      };
      const { data, error } = await db.from("announcements").insert(row).select("id, title").single();
      return done(data, error);
    }
    case "list_projects": {
      const { data, error } = await db.from("projects").select("id, name, status, progress, deadline, tasks_total, tasks_completed, budget").order("created_at", { ascending: false }).limit(50);
      return done(data, error);
    }
    case "create_project": {
      const row = pick(input, ["name", "description", "status", "deadline", "budget"]);
      const { data, error } = await db.from("projects").insert(row).select("id, name").single();
      return done(data, error);
    }
    case "update_project": {
      const updates = pick(input, ["name", "description", "status", "progress", "deadline", "tasks_total", "tasks_completed"]);
      if (!Object.keys(updates).length) return { ok: false, error: "No fields to update" };
      const { data, error } = await db.from("projects").update({ ...updates, updated_at: new Date().toISOString() }).eq("id", String(input.id)).select("id, name, status, progress").maybeSingle();
      if (!error && !data) return nothing("project");
      return done(data, error);
    }
    default:
      return { ok: false, error: `Unknown tool ${name}` };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method === "GET") return json(await healthCheck(new URL(req.url).searchParams));
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Who is calling? Build a client that acts as them.
  const authHeader = req.headers.get("Authorization") ?? "";
  // Newer projects use publishable keys; fall back to the key the client sent.
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "";
  const db = createClient(Deno.env.get("SUPABASE_URL")!, publicKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await db.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
  if (!user) return json({ error: "Sign in to use Flux AI." }, 401);

  let body: { messages?: { role: string; content: string }[] };
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const history = parseHistory(body);
  if (!history.length) return json({ error: "No message" }, 400);

  const [{ data: roles }, { count: employeeCount }, { count: pendingLeave }, { data: departments }] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", user.id),
    db.from("employees").select("id", { count: "exact", head: true }),
    db.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("employees").select("department"),
  ]);
  const role = roles?.[0]?.role ?? "employee";
  const displayName = (user.user_metadata?.full_name as string) || user.email?.split("@")[0] || "User";
  const deptList = [...new Set((departments ?? []).map((d: { department: string | null }) => d.department).filter(Boolean))].join(", ");

  const system = `You are Flux AI, the assistant inside Flux, an HR platform. You help the signed-in person understand and manage their company's people data, and you can take real actions in the database with your tools.

How to work:
- Read live data with the tools before answering questions about specific people, leave or projects. Never invent ids, names or numbers.
- When asked to change something (add an employee, change a salary, approve leave, post an announcement…), do it right away with the matching tool. To change an existing person, first call search_employees to get their id. If several people match, ask which one.
- If a required detail is missing (e.g. a new employee's last name), ask one short question; otherwise use sensible defaults.
- After a change, confirm in one short sentence exactly what changed (e.g. "Done — Priya Shah's salary is now $6,200/month.").
- If a tool returns an error (often a permissions error), say plainly what happened and who could do it.
- Salaries are monthly, in USD.
- When the user pastes CSV or spreadsheet rows, analyse them directly: totals, outliers, and anything that needs attention.
- Reply in the same language the user writes in (English, Hindi, Hinglish…). Keep answers short; use Markdown tables or bullets when they help.

The user's role is "${role}". Admins and HR managers can add, change and delete employees and post announcements; regular employees mostly can't. The database enforces this, so just try and report the result.

Snapshot: ${employeeCount ?? 0} employees; departments: ${deptList || "none yet"}; ${pendingLeave ?? 0} pending leave requests.
Signed in as ${displayName}. Today is ${new Date().toISOString().slice(0, 10)}.`;

  return runAgentStream({
    appName: "Flux",
    system,
    history,
    tools,
    runTool: (name, args) => runTool(db, name, args, displayName),
  });
});
