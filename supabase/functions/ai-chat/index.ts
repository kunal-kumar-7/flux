// Flux AI: an HR assistant powered by Claude.
//
// Security model
// - The caller must be signed in. The function verifies the user's JWT and
//   builds a Supabase client *as that user*, so every read and write goes
//   through the same row-level-security policies as the app itself. An
//   employee cannot use the assistant to do what the UI would not let them do.
// - No service-role key is used anywhere in this function.
//
// Secrets: set ANTHROPIC_API_KEY in Supabase → Edge Functions → Secrets.

import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"]);
const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_TOOL_ROUNDS = 5;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const tools: Anthropic.Beta.BetaTool[] = [
  {
    name: "search_employees",
    description: "Find employees by name, department, role or status. Returns up to 25 matches with id, name, role, department, status, salary and email. Use it to look up an employee's id before updating them.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Text to match against first name, last name, email, role or department. Empty string lists everyone." },
      },
      required: ["query"],
    },
  },
  {
    name: "add_employee",
    description: "Add a new employee. Needs HR manager or admin rights; the database refuses otherwise.",
    input_schema: {
      type: "object",
      properties: {
        first_name: { type: "string" },
        last_name: { type: "string" },
        email: { type: "string" },
        role: { type: "string", description: "Job title, e.g. 'Frontend Engineer'" },
        department: { type: "string" },
        salary: { type: "number" },
      },
      required: ["first_name", "last_name"],
    },
  },
  {
    name: "update_employee",
    description: "Change fields on an existing employee by id. Only include the fields that change.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Employee UUID from search_employees" },
        role: { type: "string" },
        department: { type: "string" },
        status: { type: "string" },
        salary: { type: "number" },
        performance_score: { type: "integer" },
        manager: { type: "string" },
      },
      required: ["id"],
    },
  },
  {
    name: "list_leave_requests",
    description: "List leave requests, newest first, with the employee's name. Filter by status: pending, approved or rejected.",
    input_schema: {
      type: "object",
      properties: { status: { type: "string", enum: ["pending", "approved", "rejected", "any"] } },
      required: ["status"],
    },
  },
  {
    name: "decide_leave_request",
    description: "Approve or reject one leave request by id.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", enum: ["approved", "rejected"] },
      },
      required: ["id", "status"],
    },
  },
  {
    name: "create_announcement",
    description: "Post a company announcement. Needs HR manager or admin rights.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        category: { type: "string", description: "e.g. Company, HR, Engineering, Event" },
        pinned: { type: "boolean" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "create_project",
    description: "Create a project.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        description: { type: "string" },
        status: { type: "string", enum: ["Planning", "Active", "On Hold", "Completed"] },
        deadline: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["name"],
    },
  },
];

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== "").map((k) => [k, o[k]]));

async function runTool(db: SupabaseClient, name: string, input: Record<string, unknown>, author: string) {
  const done = (data: unknown, error: { message: string } | null) =>
    error ? { ok: false, error: error.message } : { ok: true, data };

  switch (name) {
    case "search_employees": {
      const q = String(input.query ?? "").replace(/[%,()]/g, " ").trim();
      let req = db.from("employees").select("id, first_name, last_name, email, role, department, status, salary, performance_score").limit(25);
      if (q) req = req.or(`first_name.ilike.%${q}%,last_name.ilike.%${q}%,email.ilike.%${q}%,role.ilike.%${q}%,department.ilike.%${q}%`);
      const { data, error } = await req;
      return done(data, error);
    }
    case "add_employee": {
      const row = pick(input, ["first_name", "last_name", "email", "role", "department", "salary"]);
      const { data, error } = await db.from("employees").insert(row).select("id, first_name, last_name").single();
      return done(data, error);
    }
    case "update_employee": {
      const updates = pick(input, ["role", "department", "status", "salary", "performance_score", "manager"]);
      if (!Object.keys(updates).length) return { ok: false, error: "No fields to update" };
      const { data, error } = await db.from("employees").update(updates).eq("id", String(input.id)).select("id, first_name, last_name").maybeSingle();
      if (!error && !data) return { ok: false, error: "No employee updated: wrong id, or you don't have permission." };
      return done(data, error);
    }
    case "list_leave_requests": {
      let req = db.from("leave_requests")
        .select("id, leave_type, start_date, end_date, reason, status, employees!leave_requests_employee_id_fkey(first_name, last_name)")
        .order("created_at", { ascending: false }).limit(25);
      if (input.status && input.status !== "any") req = req.eq("status", String(input.status));
      const { data, error } = await req;
      return done(data, error);
    }
    case "decide_leave_request": {
      const { data, error } = await db.from("leave_requests").update({ status: input.status }).eq("id", String(input.id)).select("id, status").maybeSingle();
      if (!error && !data) return { ok: false, error: "No leave request updated: wrong id, or you don't have permission." };
      return done(data, error);
    }
    case "create_announcement": {
      const row = {
        ...pick(input, ["title", "content", "category", "pinned"]),
        author,
        author_initials: author.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
      };
      const { data, error } = await db.from("announcements").insert(row).select("id, title").single();
      return done(data, error);
    }
    case "create_project": {
      const row = pick(input, ["name", "description", "status", "deadline"]);
      const { data, error } = await db.from("projects").insert(row).select("id, name").single();
      return done(data, error);
    }
    default:
      return { ok: false, error: `Unknown tool ${name}` };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "Flux AI is not configured yet: add ANTHROPIC_API_KEY to the Supabase Edge Function secrets." }, 503);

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

  let body: { messages?: { role: string; content: string }[]; model?: string };
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  const history = (body.messages ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.slice(0, 20000) }));
  while (history.length && history[0].role !== "user") history.shift();
  if (!history.length) return json({ error: "No message" }, 400);

  const model = MODELS.has(body.model ?? "") ? body.model! : DEFAULT_MODEL;

  const [{ data: roles }, { count: employeeCount }, { count: pendingLeave }, { data: projects }] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", user.id),
    db.from("employees").select("id", { count: "exact", head: true }),
    db.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    db.from("projects").select("name, status, progress").limit(20),
  ]);
  const role = roles?.[0]?.role ?? "employee";
  const displayName = (user.user_metadata?.full_name as string) || user.email?.split("@")[0] || "User";

  const system = `You are Flux AI, the assistant inside Flux, an HR platform. You help the signed-in person understand and manage their company's people data.

Use the tools to read live data before answering questions about specific people, leave or projects; don't guess ids or numbers. When asked to change something, do it with the matching tool, then confirm in one short sentence what changed. If a tool returns an error (often a permissions error), tell the user plainly what happened and who could do it instead.

The user's role is "${role}". Admins and HR managers can add or change employees and post announcements; employees mostly can't. The database enforces this, so just try and report the result.

When the user pastes CSV or spreadsheet rows, analyse them directly: totals, outliers, and anything that needs attention.

Keep answers short and use Markdown tables or bullet lists when they help.

Snapshot: ${employeeCount ?? 0} employees, ${pendingLeave ?? 0} pending leave requests, projects: ${JSON.stringify(projects ?? [])}.
Signed in as ${displayName}. Today is ${new Date().toISOString().slice(0, 10)}.`;

  const anthropic = new Anthropic({ apiKey });
  const encoder = new TextEncoder();

  // Stream back in the "data: {choices:[{delta:{content}}]}" shape the web
  // client already understands.
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (text: string) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`));

      const messages: Anthropic.Beta.BetaMessageParam[] = [...history];
      try {
        for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
          const s = anthropic.beta.messages.stream({
            model,
            max_tokens: 16000,
            system,
            tools,
            messages,
            output_config: { effort: "low" },
            ...(model === "claude-haiku-5-5"
              ? {}
              : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
          } as Anthropic.Beta.MessageCreateParamsStreaming);

          for await (const event of s) {
            if (event.type === "content_block_delta" && event.delta.type === "text_delta") emit(event.delta.text);
          }
          const final = await s.finalMessage();

          if (final.stop_reason === "refusal") { emit("\n\nI can't help with that request."); break; }
          if (final.stop_reason !== "tool_use") break;

          messages.push({ role: "assistant", content: final.content });
          const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
          for (const block of final.content) {
            if (block.type !== "tool_use") continue;
            const result = await runTool(db, block.name, (block.input ?? {}) as Record<string, unknown>, displayName);
            results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(result), is_error: !result.ok });
          }
          messages.push({ role: "user", content: results });
          emit("\n\n");
        }
      } catch (err) {
        console.error("ai-chat error", err);
        const msg = err instanceof Anthropic.RateLimitError
          ? "Flux AI is busy right now. Try again in a moment."
          : err instanceof Anthropic.AuthenticationError
            ? "Flux AI's API key is invalid. An admin needs to update ANTHROPIC_API_KEY."
            : "Flux AI hit an error. Please try again.";
        emit(`\n\n⚠️ ${msg}`);
      } finally {
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: { ...corsHeaders, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
});
