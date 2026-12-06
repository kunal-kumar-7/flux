import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { X, Send, Maximize2, Minimize2, Bot, User, Loader2, Sparkles, Paperclip, CheckCircle2, AlertCircle } from "lucide-react";
import ReactMarkdown from "react-markdown";
import Papa from "papaparse";
import { supabase } from "@/integrations/supabase/client";
import { notifyDataChanged } from "@/lib/dataEvents";

type Step = { name: string; status: "running" | "done" | "error"; error?: string };
type Msg = { role: "user" | "assistant"; content: string; steps?: Step[] };

const CHAT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-chat`;

const STEP_LABELS: Record<string, string> = {
  search_employees: "Looking up employees",
  add_employee: "Adding employee",
  update_employee: "Updating employee",
  delete_employee: "Removing employee",
  list_leave_requests: "Checking leave requests",
  create_leave_request: "Filing leave request",
  decide_leave_request: "Updating leave request",
  create_announcement: "Posting announcement",
  list_projects: "Checking projects",
  create_project: "Creating project",
  update_project: "Updating project",
};

const AIChatbot = () => {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([
    { role: "assistant", content: "Hi! I'm **Flux AI**, your HR assistant, powered by AI. Ask me about employees, leave or projects, or tell me what to change, like *\"add Priya Shah to Engineering at $6,000/month\"*, *\"raise Henry's salary to 5,000\"* or *\"approve all pending leave\"*. You can also upload a CSV or Excel file for me to analyse." },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [modelLabel, setModelLabel] = useState("AI assistant");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [messages]);
  useEffect(() => { if (open && inputRef.current) inputRef.current.focus(); }, [open]);

  const send = async (extraContent?: string) => {
    const content = extraContent || input.trim();
    if (!content || loading) return;
    const userMsg: Msg = { role: "user", content };
    const allMsgs = [...messages, userMsg];
    setMessages(allMsgs);
    setInput("");
    setLoading(true);

    let assistantSoFar = "";
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error("Sign in with an account to use Flux AI. Guest mode can browse but can't talk to the assistant.");
      const resp = await fetch(CHAT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ messages: allMsgs.map(m => ({ role: m.role, content: m.content })) }),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => null);
        throw new Error(errData?.error || `Error ${resp.status}`);
      }
      if (!resp.body) throw new Error("No response body");

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      let steps: Step[] = [];
      const render = () => {
        setMessages(prev => {
          const msg: Msg = { role: "assistant", content: assistantSoFar, steps: [...steps] };
          if (prev.length > allMsgs.length) return [...prev.slice(0, -1), msg];
          return [...prev, msg];
        });
      };
      const handle = (json: string) => {
        if (json === "[DONE]") return;
        let parsed: any;
        try { parsed = JSON.parse(json); } catch { return; }
        const c = parsed.choices?.[0]?.delta?.content;
        if (c) { assistantSoFar += c; render(); return; }
        if (parsed.type === "meta" && parsed.model) setModelLabel(`${parsed.provider} · ${parsed.model}`);
        else if (parsed.type === "tool") {
          const i = steps.findIndex(st => st.name === parsed.name && st.status === "running");
          if (parsed.status === "running") steps = [...steps, { name: parsed.name, status: "running" }];
          else if (i >= 0) steps = steps.map((st, j) => j === i ? { ...st, status: parsed.status, error: parsed.error } : st);
          render();
        } else if (parsed.type === "action") notifyDataChanged(parsed.table);
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          let line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.endsWith("\r")) line = line.slice(0, -1);
          if (line.startsWith("data: ")) handle(line.slice(6).trim());
        }
      }
      if (buffer.startsWith("data: ")) handle(buffer.slice(6).trim());
      if (!assistantSoFar) setMessages(prev => [...prev, { role: "assistant", content: "I received your message but couldn't generate a response. Please try again." }]);
    } catch (err: any) {
      setMessages(prev => [...prev, { role: "assistant", content: `⚠️ ${err.message || "Something went wrong."}` }]);
    } finally { setLoading(false); }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type.includes("csv") || file.name.endsWith(".csv")) {
      Papa.parse(file, {
        header: true, skipEmptyLines: true,
        complete: (results) => {
          const preview = results.data.slice(0, 5);
          const summary = `I've uploaded a CSV file "${file.name}" with ${results.data.length} rows. Here's a preview of the first 5 rows:\n\`\`\`json\n${JSON.stringify(preview, null, 2)}\n\`\`\`\nPlease analyze this data.`;
          send(summary);
        },
      });
    } else if (file.name.endsWith(".xlsx") || file.name.endsWith(".xls")) {
      const XLSX = await import("xlsx");
      const reader = new FileReader();
      reader.onload = (ev) => {
        const wb = XLSX.read(ev.target?.result, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const data = XLSX.utils.sheet_to_json(ws);
        const preview = data.slice(0, 5);
        const summary = `I've uploaded an Excel file "${file.name}" with ${data.length} rows. Here's a preview:\n\`\`\`json\n${JSON.stringify(preview, null, 2)}\n\`\`\`\nPlease analyze this data.`;
        send(summary);
      };
      reader.readAsArrayBuffer(file);
    } else {
      send(`I've uploaded a file: "${file.name}" (${(file.size / 1024).toFixed(1)} KB, type: ${file.type}). Please help me with this file.`);
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const chatSize = expanded ? "fixed inset-4 z-[100] rounded-3xl" : "fixed bottom-24 right-4 lg:bottom-6 lg:right-6 w-[380px] h-[520px] z-[100] rounded-3xl";

  return (
    <>
      <AnimatePresence>
        {!open && (
          <motion.button initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} whileHover={{ scale: 1.1 }} whileTap={{ scale: 0.9 }} onClick={() => setOpen(true)}
            className="fixed bottom-24 right-4 lg:bottom-6 lg:right-6 z-[100] w-14 h-14 rounded-2xl bg-primary text-primary-foreground flex items-center justify-center premium-glow shadow-2xl">
            <Sparkles size={22} />
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {open && (
          <>
            {expanded && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[99]" onClick={() => setExpanded(false)} />}
            <motion.div initial={{ opacity: 0, scale: 0.9, y: 20 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9, y: 20 }}
              transition={{ type: "spring", stiffness: 400, damping: 30 }} className={`${chatSize} glass-card flex flex-col overflow-hidden shadow-2xl`}
              style={{ boxShadow: "0 25px 80px -12px hsl(var(--primary) / 0.15)" }}>

              {/* Header */}
              <div className="flex items-center justify-between p-4 border-b border-border/30">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center"><Bot size={18} className="text-primary" /></div>
                  <div>
                    <h3 className="text-foreground font-semibold text-sm">Flux AI</h3>
                    <p className="text-muted-foreground text-[10px] font-medium truncate max-w-[200px]">{modelLabel}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => setExpanded(!expanded)} className="icon-button w-8 h-8">{expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
                  <button onClick={() => { setOpen(false); setExpanded(false); }} className="icon-button w-8 h-8"><X size={14} /></button>
                </div>
              </div>

              {/* Messages */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
                {messages.map((msg, i) => (
                  <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={`flex gap-2.5 ${msg.role === "user" ? "flex-row-reverse" : ""}`}>
                    <div className={`w-7 h-7 rounded-lg flex-shrink-0 flex items-center justify-center ${msg.role === "assistant" ? "bg-primary/10 text-primary" : "bg-secondary text-muted-foreground"}`}>
                      {msg.role === "assistant" ? <Bot size={14} /> : <User size={14} />}
                    </div>
                    <div className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm ${msg.role === "user" ? "bg-primary text-primary-foreground rounded-br-md" : "bg-secondary/60 text-foreground rounded-bl-md"}`}>
                      {msg.role === "assistant" ? (
                        <>
                          {msg.steps && msg.steps.length > 0 && (
                            <div className={`flex flex-col gap-1 ${msg.content ? "mb-2" : ""}`}>
                              {msg.steps.map((st, j) => (
                                <div key={j} className={`flex items-center gap-1.5 text-[11px] ${st.status === "error" ? "text-destructive" : "text-muted-foreground"}`} title={st.error}>
                                  {st.status === "running" ? <Loader2 size={11} className="animate-spin" /> : st.status === "done" ? <CheckCircle2 size={11} className="text-chart-green" /> : <AlertCircle size={11} />}
                                  {STEP_LABELS[st.name] ?? st.name}{st.status === "error" ? " failed" : ""}
                                </div>
                              ))}
                            </div>
                          )}
                          {msg.content && <div className="prose prose-sm prose-invert max-w-none [&>p]:m-0 [&>ul]:m-0 [&>ol]:m-0 [&>p+p]:mt-2"><ReactMarkdown>{msg.content}</ReactMarkdown></div>}
                        </>
                      ) : msg.content}
                    </div>
                  </motion.div>
                ))}
                {loading && messages[messages.length - 1]?.role === "user" && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Bot size={14} /></div>
                    <div className="bg-secondary/60 rounded-2xl rounded-bl-md px-4 py-3"><Loader2 size={16} className="animate-spin text-muted-foreground" /></div>
                  </motion.div>
                )}
              </div>

              {/* Input */}
              <div className="p-3 border-t border-border/30">
                <div className="flex gap-2">
                  <button onClick={() => fileRef.current?.click()} className="icon-button w-10 h-10 flex-shrink-0" title="Upload file"><Paperclip size={16} /></button>
                  <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,.pdf,.png,.jpg,.jpeg" className="hidden" onChange={handleFileUpload} />
                  <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && send()}
                    placeholder="Ask or tell Flux AI to do something…" className="flex-1 bg-secondary/60 text-foreground text-sm px-4 py-2.5 rounded-xl outline-none border border-border/30 focus:border-primary/50 transition-all placeholder:text-muted-foreground/50" disabled={loading} />
                  <motion.button whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }} onClick={() => send()} disabled={loading || !input.trim()}
                    className="w-10 h-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-50 transition-opacity flex-shrink-0"><Send size={16} /></motion.button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
};

export default AIChatbot;
