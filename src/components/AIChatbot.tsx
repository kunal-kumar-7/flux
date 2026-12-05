import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { MessageCircle, X, Send, Maximize2, Minimize2, Bot, User, Loader2, Sparkles, Paperclip, ChevronDown } from "lucide-react";
import ReactMarkdown from "react-markdown";
import Papa from "papaparse";
import { supabase } from "@/integrations/supabase/client";

type Msg = { role: "user" | "assistant"; content: string };

const CHAT_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ai-chat`;

const models = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
];

const AIChatbot = () => {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([
    { role: "assistant", content: "Hi! I'm **Flux AI**, your HR assistant, powered by Claude. Ask me about employees, leave or projects, or tell me what to change, like *\"approve Priya's pending leave\"* or *\"post an announcement about Friday's offsite\"*. You can also upload a CSV or Excel file for me to analyse." },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedModel, setSelectedModel] = useState(models[0].id);
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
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
        body: JSON.stringify({ messages: allMsgs.map(m => ({ role: m.role, content: m.content })), model: selectedModel }),
      });

      if (!resp.ok) {
        const errData = await resp.json().catch(() => null);
        throw new Error(errData?.error || `Error ${resp.status}`);
      }
      if (!resp.body) throw new Error("No response body");

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const upsert = (chunk: string) => {
        assistantSoFar += chunk;
        setMessages(prev => {
          const last = prev[prev.length - 1];
          if (last?.role === "assistant" && prev.length > allMsgs.length) {
            return prev.map((m, i) => i === prev.length - 1 ? { ...m, content: assistantSoFar } : m);
          }
          return [...prev, { role: "assistant", content: assistantSoFar }];
        });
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
          if (!line.startsWith("data: ")) continue;
          const json = line.slice(6).trim();
          if (json === "[DONE]") break;
          try { const parsed = JSON.parse(json); const c = parsed.choices?.[0]?.delta?.content; if (c) upsert(c); } catch {}
        }
      }
      if (buffer.trim()) {
        for (let raw of buffer.split("\n")) {
          if (!raw?.startsWith("data: ")) continue;
          const json = raw.slice(6).trim();
          if (json === "[DONE]") continue;
          try { const parsed = JSON.parse(json); const c = parsed.choices?.[0]?.delta?.content; if (c) upsert(c); } catch {}
        }
      }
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
  const currentModelLabel = models.find(m => m.id === selectedModel)?.label || "Claude";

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
                    <div className="relative">
                      <button onClick={() => setModelDropdownOpen(!modelDropdownOpen)} className="text-muted-foreground text-[10px] font-medium flex items-center gap-1 hover:text-foreground transition-colors">
                        {currentModelLabel} <ChevronDown size={8} />
                      </button>
                      {modelDropdownOpen && (
                        <>
                          <div className="fixed inset-0 z-[110]" onClick={() => setModelDropdownOpen(false)} />
                          <div className="absolute left-0 top-5 w-40 rounded-xl z-[120] p-1" style={{ background: "hsl(228 14% 18% / 0.95)", border: "1px solid hsl(0 0% 100% / 0.08)", boxShadow: "0 8px 32px -4px hsl(228 16% 4% / 0.6)" }}>
                            {models.map(m => (
                              <button key={m.id} onClick={() => { setSelectedModel(m.id); setModelDropdownOpen(false); }}
                                className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${selectedModel === m.id ? "text-primary bg-primary/10" : "text-muted-foreground hover:bg-secondary/40 hover:text-foreground"}`}>
                                {m.label}
                              </button>
                            ))}
                          </div>
                        </>
                      )}
                    </div>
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
                        <div className="prose prose-sm prose-invert max-w-none [&>p]:m-0 [&>ul]:m-0 [&>ol]:m-0 [&>p+p]:mt-2"><ReactMarkdown>{msg.content}</ReactMarkdown></div>
                      ) : msg.content}
                    </div>
                  </motion.div>
                ))}
                {loading && (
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
                    placeholder="Ask about employees, upload files..." className="flex-1 bg-secondary/60 text-foreground text-sm px-4 py-2.5 rounded-xl outline-none border border-border/30 focus:border-primary/50 transition-all placeholder:text-muted-foreground/50" disabled={loading} />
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
