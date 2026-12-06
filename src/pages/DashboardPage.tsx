import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Users, UserCheck, Calendar, Clock, TrendingUp, Briefcase, ChevronRight, AlertCircle, CheckCircle2, Zap, Award, BarChart3, Cake, Megaphone, FolderKanban, PartyPopper } from "lucide-react";
import { useEmployees } from "@/hooks/useEmployees";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { onDataChanged } from "@/lib/dataEvents";
import { NavItem } from "@/data/mockData";

interface DashboardPageProps {
  onNavigate?: (nav: NavItem) => void;
}

interface LeaveRow { id: string; employee_id: string; leave_type: string; status: string; start_date: string; end_date: string; created_at: string; updated_at: string }
interface ProjectRow { id: string; name: string; status: string | null; deadline: string | null; tasks_total: number | null; tasks_completed: number | null; created_at: string }
interface AnnouncementRow { id: string; title: string; author: string; created_at: string }

const DAY = 86_400_000;

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Next occurrence (today or later) of a yearly date such as a birthday. */
function nextYearly(d: Date, today: Date): Date {
  const next = new Date(today.getFullYear(), d.getMonth(), d.getDate());
  if (next < today) next.setFullYear(today.getFullYear() + 1);
  return next;
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

function useDashboardData(enabled: boolean) {
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);

  const [version, setVersion] = useState(0);
  useEffect(() => onDataChanged(["leave_requests", "projects", "announcements"], () => setVersion(v => v + 1)), []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const [l, p, a] = await Promise.all([
        supabase.from("leave_requests").select("id,employee_id,leave_type,status,start_date,end_date,created_at,updated_at").order("updated_at", { ascending: false }).limit(200),
        supabase.from("projects").select("id,name,status,deadline,tasks_total,tasks_completed,created_at").order("created_at", { ascending: false }).limit(200),
        supabase.from("announcements").select("id,title,author,created_at").order("created_at", { ascending: false }).limit(20),
      ]);
      if (cancelled) return;
      if (!l.error && l.data) setLeaves(l.data as LeaveRow[]);
      if (!p.error && p.data) setProjects(p.data as ProjectRow[]);
      if (!a.error && a.data) setAnnouncements(a.data as AnnouncementRow[]);
    })();
    return () => { cancelled = true; };
  }, [enabled, version]);

  return { leaves, projects, announcements };
}

const DashboardPage = ({ onNavigate }: DashboardPageProps) => {
  const { employees } = useEmployees();
  const { user, isGuest } = useAuth();
  const { leaves, projects, announcements } = useDashboardData(!isGuest);

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const nameById = useMemo(() => new Map(employees.map(e => [e.id, `${e.firstName} ${e.lastName}`])), [employees]);

  const total = employees.length;
  const activeCount = employees.filter(e => e.status === "active").length;
  const onLeaveCount = employees.filter(e => e.status === "on-leave").length;
  const avg = (pick: (e: typeof employees[number]) => number) => total ? employees.reduce((s, e) => s + pick(e), 0) / total : 0;
  const avgHours = avg(e => e.avgWorkTime).toFixed(1);
  const avgPerformance = Math.round(avg(e => e.performanceScore));
  const avgLearning = Math.round(avg(e => e.learningProgress));
  const totalSalary = employees.reduce((a, b) => a + b.salary, 0);
  const newHires = employees.filter(e => { const j = parseDate(e.joinDate); return j && today.getTime() - j.getTime() <= 30 * DAY && j <= today; }).length;

  const pendingLeaves = leaves.filter(l => l.status === "pending");
  const decided = leaves.filter(l => l.status === "approved" || l.status === "rejected");
  const approvalRate = decided.length ? Math.round((decided.filter(l => l.status === "approved").length / decided.length) * 100) : null;
  const tasksTotal = projects.reduce((s, p) => s + (p.tasks_total ?? 0), 0);
  const tasksDone = projects.reduce((s, p) => s + (p.tasks_completed ?? 0), 0);
  const taskCompletion = tasksTotal ? Math.round((tasksDone / tasksTotal) * 100) : null;
  const dueSoon = projects.filter(p => {
    const d = parseDate(p.deadline);
    return d && p.status !== "Completed" && d >= today && d.getTime() - today.getTime() <= 14 * DAY;
  });

  const firstName = isGuest
    ? "there"
    : (user?.user_metadata?.full_name as string | undefined)?.split(" ")[0] || user?.email?.split("@")[0] || "there";

  const stats = [
    { label: "Total Employees", value: String(total), note: newHires ? `+${newHires} in 30 days` : "", icon: Users, color: "text-primary" },
    { label: "Active", value: String(activeCount), note: total ? `${Math.round((activeCount / total) * 100)}% of team` : "", icon: UserCheck, color: "text-chart-green" },
    { label: "On Leave", value: String(onLeaveCount), note: pendingLeaves.length ? `${pendingLeaves.length} pending` : "", icon: Calendar, color: "text-chart-orange" },
    { label: "Avg. Hours / Day", value: `${avgHours}h`, note: "", icon: Clock, color: "text-chart-blue" },
    { label: "Avg. Performance", value: `${avgPerformance}`, note: "out of 100", icon: TrendingUp, color: "text-primary" },
    { label: "Monthly Payroll", value: `$${(totalSalary / 1000).toFixed(1)}k`, note: total ? `$${Math.round(totalSalary / total).toLocaleString()} avg` : "", icon: Briefcase, color: "text-chart-lime" },
  ];

  type Activity = { name: string; action: string; at: string; type: "success" | "warning" | "info" };
  const recentActivity: Activity[] = [
    ...leaves.map(l => ({
      name: nameById.get(l.employee_id) ?? "An employee",
      action: l.status === "pending" ? `requested ${l.leave_type} leave` : `${l.leave_type} leave was ${l.status}`,
      at: l.status === "pending" ? l.created_at : l.updated_at,
      type: (l.status === "approved" ? "success" : l.status === "pending" ? "warning" : "info") as Activity["type"],
    })),
    ...announcements.map(a => ({ name: a.author, action: `posted “${a.title}”`, at: a.created_at, type: "info" as const })),
    ...projects.map(p => ({ name: p.name, action: "project was created", at: p.created_at, type: "info" as const })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);

  type Event = { title: string; date: Date; type: string; icon: typeof Cake };
  const upcomingEvents: Event[] = useMemo(() => {
    const horizon = today.getTime() + 60 * DAY;
    const events: Event[] = [];
    for (const p of projects) {
      const d = parseDate(p.deadline);
      if (d && d >= today && p.status !== "Completed") events.push({ title: `${p.name} deadline`, date: d, type: "Project", icon: FolderKanban });
    }
    for (const l of leaves) {
      const d = parseDate(l.start_date);
      if (d && d >= today && l.status === "approved") events.push({ title: `${nameById.get(l.employee_id) ?? "Employee"} on leave`, date: d, type: "Leave", icon: Calendar });
    }
    for (const e of employees) {
      const dob = parseDate(e.dateOfBirth);
      if (dob) events.push({ title: `${e.firstName} ${e.lastName}'s birthday`, date: nextYearly(dob, today), type: "Birthday", icon: Cake });
      const joined = parseDate(e.joinDate);
      if (joined && joined < today) {
        const next = nextYearly(joined, today);
        const years = next.getFullYear() - joined.getFullYear();
        if (years > 0) events.push({ title: `${e.firstName}'s ${years}-year work anniversary`, date: next, type: "Anniversary", icon: PartyPopper });
      }
    }
    return events.filter(e => e.date.getTime() <= horizon).sort((a, b) => a.date.getTime() - b.date.getTime()).slice(0, 5);
  }, [projects, leaves, employees, nameById, today]);

  const departments = Object.entries(
    employees.reduce((acc, e) => { acc[e.department] = (acc[e.department] || 0) + 1; return acc; }, {} as Record<string, number>),
  ).map(([name, count]) => ({ name, count, pct: Math.round((count / total) * 100) }));

  const quickActions = [
    { label: "Add Employee", icon: Users, color: "bg-primary/10 text-primary", nav: "Employees" as NavItem },
    { label: "Approve Leaves", icon: Calendar, color: "bg-chart-green/10 text-chart-green", nav: "Requests" as NavItem },
    { label: "Run Payroll", icon: Briefcase, color: "bg-chart-orange/10 text-chart-orange", nav: "Payroll" as NavItem },
    { label: "View Reports", icon: BarChart3, color: "bg-chart-blue/10 text-chart-blue", nav: "Reports" as NavItem },
  ];

  const alerts = [
    pendingLeaves.length > 0 && { text: `${pendingLeaves.length} leave request${pendingLeaves.length > 1 ? "s" : ""} waiting for approval`, type: "warning", icon: AlertCircle },
    dueSoon.length > 0 && { text: `${dueSoon.length} project deadline${dueSoon.length > 1 ? "s" : ""} in the next 2 weeks`, type: "info", icon: Clock },
    newHires > 0 && { text: `${newHires} new hire${newHires > 1 ? "s" : ""} in the last 30 days`, type: "success", icon: CheckCircle2 },
    announcements[0] && { text: `Latest: ${announcements[0].title}`, type: "info", icon: Megaphone },
  ].filter(Boolean) as { text: string; type: string; icon: typeof AlertCircle }[];
  if (alerts.length === 0) alerts.push({ text: "Nothing needs your attention right now", type: "success", icon: CheckCircle2 });

  const insights = [
    { label: "Active workforce", value: total ? Math.round((activeCount / total) * 100) : null, color: "bg-chart-green", hint: "employees with active status" },
    { label: "Average performance", value: total ? avgPerformance : null, color: "bg-primary", hint: "mean performance score" },
    { label: "Learning progress", value: total ? avgLearning : null, color: "bg-chart-blue", hint: "mean training completion" },
    { label: "Project task completion", value: taskCompletion, color: "bg-chart-orange", hint: tasksTotal ? `${tasksDone} of ${tasksTotal} tasks done` : "no project tasks yet" },
    { label: "Leave approval rate", value: approvalRate, color: "bg-chart-lime", hint: decided.length ? `${decided.length} decided requests` : "no decided requests yet" },
  ];

  return (
    <div className="flex-1 overflow-y-auto p-2 pb-20 lg:pb-2">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight">{greeting()}, {firstName}</h1>
            <p className="text-muted-foreground text-sm mt-0.5">Here's what's happening with your team today.</p>
          </div>
          <div className="text-xs text-muted-foreground">
            {new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}
          </div>
        </div>

        {/* Alerts */}
        <div className="flex gap-3 overflow-x-auto pb-1 scrollbar-none">
          {alerts.map(({ text, type, icon: Icon }, i) => (
            <motion.div key={text} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.1 }}
              className={`apple-glass-subtle flex items-center gap-2.5 px-4 py-2.5 rounded-xl min-w-fit ${
                type === "warning" ? "text-chart-orange" : type === "success" ? "text-chart-green" : "text-chart-blue"
              }`}>
              <Icon size={14} />
              <span className="text-foreground text-xs font-medium">{text}</span>
            </motion.div>
          ))}
        </div>

        {/* Quick Actions */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {quickActions.map(({ label, icon: Icon, color, nav }, i) => (
            <motion.button key={label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
              whileHover={{ scale: 1.02, y: -2 }} whileTap={{ scale: 0.98 }}
              onClick={() => onNavigate?.(nav)}
              className="flex items-center gap-3 p-3.5 apple-glass-hover cursor-pointer glass-shine">
              <div className={`w-10 h-10 rounded-xl ${color} flex items-center justify-center`}><Icon size={17} /></div>
              <span className="text-foreground text-sm font-medium">{label}</span>
            </motion.button>
          ))}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {stats.map(({ label, value, note, icon: Icon, color }, i) => (
            <motion.div key={label} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="apple-glass-hover p-4">
              <div className="flex items-center justify-between mb-3">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${color}`} style={{ background: 'hsl(228 12% 20% / 0.4)' }}><Icon size={16} /></div>
                {note && <span className="text-[10px] font-medium text-muted-foreground">{note}</span>}
              </div>
              <span className="text-xl font-bold text-foreground">{value}</span>
              <p className="text-muted-foreground text-[10px] mt-0.5">{label}</p>
            </motion.div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="apple-glass p-5 lg:col-span-2">
            <div className="flex items-center justify-between mb-4">
              <span className="section-title">Recent Activity</span>
              <span className="text-muted-foreground text-[10px]">{recentActivity.length} events</span>
            </div>
            {recentActivity.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">
                {isGuest ? "Sign in to see your team's activity." : "No activity yet. Leave requests, announcements and projects will show up here — or ask the AI assistant to create one."}
              </p>
            ) : (
              <div className="space-y-2.5">
                {recentActivity.map(({ name, action, at, type }, i) => (
                  <motion.div key={`${at}-${i}`} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.04 }} className="flex items-center gap-3 p-2 rounded-xl hover:bg-secondary/20 transition-colors group">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold ${
                      type === "success" ? "bg-chart-green/10 text-chart-green" : type === "warning" ? "bg-chart-orange/10 text-chart-orange" : "bg-secondary/40 text-muted-foreground"
                    }`}>{name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-foreground truncate"><span className="font-semibold">{name}</span> <span className="text-muted-foreground">{action}</span></p>
                    </div>
                    <span className="text-muted-foreground text-[10px] whitespace-nowrap">{relativeTime(at)}</span>
                  </motion.div>
                ))}
              </div>
            )}
          </div>

          <div className="apple-glass p-5">
            <span className="section-title">Coming Up</span>
            {upcomingEvents.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Nothing in the next 60 days.</p>
            ) : (
              <div className="space-y-2.5 mt-4">
                {upcomingEvents.map(({ title, date, type, icon: Icon }, i) => (
                  <motion.div key={`${title}-${i}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.08 }} className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-secondary/20 transition-colors group">
                    <div className="w-10 h-10 rounded-xl bg-secondary/30 flex flex-col items-center justify-center">
                      <span className="text-[9px] text-muted-foreground font-medium">{date.toLocaleDateString(undefined, { month: "short" })}</span>
                      <span className="text-sm font-bold text-foreground leading-none">{date.getDate()}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground font-medium truncate">{title}</p>
                      <div className="flex items-center gap-1.5 mt-0.5 text-muted-foreground">
                        <Icon size={10} />
                        <span className="text-[10px]">{type}{date.getTime() === today.getTime() ? " · today" : ""}</span>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
                  </motion.div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Department breakdown */}
        <div className="apple-glass p-5">
          <div className="flex items-center justify-between mb-4">
            <span className="section-title">Department Breakdown</span>
            <span className="text-muted-foreground text-xs">{total} total employees</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            {departments.map(({ name, count, pct }, i) => (
              <motion.div key={name} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="text-center p-3.5 rounded-xl bg-secondary/15 hover:bg-secondary/30 transition-colors">
                <div className="text-xl font-bold text-foreground">{count}</div>
                <div className="text-[10px] text-muted-foreground mt-0.5 truncate">{name}</div>
                <div className="metric-bar mt-2">
                  <motion.div className="metric-bar-fill bg-primary" initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.8, delay: i * 0.1 }} />
                </div>
              </motion.div>
            ))}
          </div>
        </div>

        {/* Top Performers + Workforce Insights */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="apple-glass p-5">
            <span className="section-title flex items-center gap-1.5 mb-4"><Award size={12} /> Top Performers</span>
            <div className="space-y-2">
              {[...employees].sort((a, b) => b.performanceScore - a.performanceScore).slice(0, 5).map((emp, i) => (
                <motion.div key={emp.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.05 }} className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-secondary/20 transition-colors">
                  <span className="text-muted-foreground text-xs font-bold w-4">#{i + 1}</span>
                  <div className="w-8 h-8 rounded-lg bg-secondary/30 flex items-center justify-center text-xs font-bold text-muted-foreground">{emp.firstName[0]}{emp.lastName[0]}</div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground truncate">{emp.firstName} {emp.lastName}</p>
                    <p className="text-[10px] text-muted-foreground">{emp.department}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-14 metric-bar"><motion.div className="metric-bar-fill bg-primary" initial={{ width: 0 }} animate={{ width: `${emp.performanceScore}%` }} transition={{ duration: 0.6, delay: i * 0.1 }} /></div>
                    <span className="text-sm font-bold text-foreground w-8 text-right">{emp.performanceScore}</span>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>

          <div className="apple-glass p-5">
            <span className="section-title flex items-center gap-1.5 mb-4"><Zap size={12} /> Workforce Insights</span>
            <div className="space-y-4">
              {insights.map(({ label, value, color, hint }, i) => (
                <motion.div key={label} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.08 }}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-sm text-foreground">{label} <span className="text-[10px] text-muted-foreground">· {hint}</span></span>
                    <span className="text-sm font-bold text-foreground">{value === null ? "—" : `${value}%`}</span>
                  </div>
                  <div className="metric-bar h-2">
                    <motion.div className={`metric-bar-fill ${color}`} initial={{ width: 0 }} animate={{ width: `${value ?? 0}%` }} transition={{ duration: 0.8, delay: i * 0.1 }} />
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default DashboardPage;
