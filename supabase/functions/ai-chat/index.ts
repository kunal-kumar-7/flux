import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { messages, action, model } = await req.json();
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    if (action) {
      const result = await handleAction(supabase, action);
      return new Response(JSON.stringify(result), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const [{ data: employees }, { data: attendance }, { data: leaveRequests }, { data: projects }, { data: announcements }] = await Promise.all([
      supabase.from("employees").select("*").limit(50),
      supabase.from("attendance_records").select("*").limit(50),
      supabase.from("leave_requests").select("*").limit(50),
      supabase.from("projects").select("*").limit(50),
      supabase.from("announcements").select("*").limit(20),
    ]);

    const systemPrompt = `You are Flux AI, an intelligent HR assistant for the Flux HR Management Platform. You have real-time access to the company's database.

Current Database State:
- Employees (${employees?.length || 0}): ${JSON.stringify(employees?.slice(0, 10)?.map(e => ({ id: e.id, name: e.first_name + ' ' + e.last_name, role: e.role, dept: e.department, status: e.status, salary: e.salary })))}
- Active Leave Requests: ${JSON.stringify(leaveRequests?.filter(l => l.status === 'pending')?.length || 0)} pending
- Projects: ${JSON.stringify(projects?.map(p => ({ name: p.name, status: p.status, progress: p.progress })))}
- Announcements: ${announcements?.length || 0} total
- Attendance Records: ${attendance?.length || 0} total

You can perform these actions by responding with JSON in a code block:
- Add employee: \`{"action":"add_employee","data":{"first_name":"...","last_name":"...","email":"...","department":"...","role":"..."}}\`
- Update employee: \`{"action":"update_employee","data":{"id":"...","field":"value"}}\`
- Approve/reject leave: \`{"action":"update_leave","data":{"id":"...","status":"approved|rejected"}}\`
- Create announcement: \`{"action":"create_announcement","data":{"title":"...","content":"...","category":"..."}}\`
- Create project: \`{"action":"create_project","data":{"name":"...","description":"...","status":"Planning"}}\`

When users upload CSV/Excel data, analyze it and provide insights. Answer based on real data. Be concise, helpful, and professional. Use markdown formatting.`;

    const selectedModel = model || "google/gemini-3-flash-preview";

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: selectedModel, messages: [{ role: "system", content: systemPrompt }, ...messages], stream: true }),
    });

    if (!response.ok) {
      if (response.status === 429) return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again in a moment." }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (response.status === 402) return new Response(JSON.stringify({ error: "AI credits exhausted. Please add credits to continue." }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      const t = await response.text();
      console.error("AI gateway error:", response.status, t);
      return new Response(JSON.stringify({ error: "AI service temporarily unavailable" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    return new Response(response.body, { headers: { ...corsHeaders, "Content-Type": "text/event-stream" } });
  } catch (e) {
    console.error("chat error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});

async function handleAction(supabase: any, action: any) {
  switch (action.action) {
    case "add_employee": { const { data, error } = await supabase.from("employees").insert(action.data).select().single(); return error ? { success: false, error: error.message } : { success: true, data }; }
    case "update_employee": { const { id, ...updates } = action.data; const { data, error } = await supabase.from("employees").update(updates).eq("id", id).select().single(); return error ? { success: false, error: error.message } : { success: true, data }; }
    case "update_leave": { const { id, status } = action.data; const { data, error } = await supabase.from("leave_requests").update({ status }).eq("id", id).select().single(); return error ? { success: false, error: error.message } : { success: true, data }; }
    case "create_announcement": { const { data, error } = await supabase.from("announcements").insert(action.data).select().single(); return error ? { success: false, error: error.message } : { success: true, data }; }
    case "create_project": { const { data, error } = await supabase.from("projects").insert(action.data).select().single(); return error ? { success: false, error: error.message } : { success: true, data }; }
    default: return { success: false, error: "Unknown action" };
  }
}
