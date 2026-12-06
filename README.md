<p align="center">
  <img src="public/icon.svg" width="96" height="96" alt="Flux logo" />
</p>

<h1 align="center">Flux</h1>

<p align="center">
  An HR platform for small teams, with an AI assistant that can read and act on your people data in real time.
  <br /><br />
  <a href="https://flux-hr.vercel.app"><b>Live demo</b></a> ·
  <a href="#run-it-locally">Run locally</a> ·
  <a href="#flux-ai">Flux AI</a>
</p>

![Flux dashboard](docs/dashboard.jpg)

## Why

Small companies run HR out of spreadsheets, chat threads and a payroll tool that doesn't talk to anything. Flux puts employees, attendance, leave, payroll, goals, projects, hiring and onboarding in one app, and lets anyone with the right role ask for what they need in plain English: *"who's on leave next week?"*, *"approve Priya's leave"*, *"post an announcement about Friday's offsite"*.

**Try it:** open the [live demo](https://flux-hr.vercel.app) and choose **Continue as Guest** to browse sample data, or sign up. The first account becomes the workspace admin.

## Features

| Module | What it does |
|---|---|
| Dashboard | Headcount, who's in today, pending approvals, recent activity, upcoming events |
| Employees | Directory with search and filters; CSV import with a template, validation and preview; CSV/Excel/PDF export |
| Attendance | Check-ins and attendance records |
| Requests | Leave requests with approve / reject |
| Payroll | Salary and bonus overview with exports |
| Performance | Goals per employee with progress |
| Projects | Projects with tasks and progress |
| Recruitment | Job postings, candidates and interviews |
| Onboarding | Reusable checklists for new hires |
| Documents | Uploads stored in Supabase Storage |
| Announcements | Company posts with categories and pinning, live-updating |
| Reports | Charts across headcount, departments, attendance and pay |
| Flux AI | Chat assistant that reads live data and makes changes for you (below) |

Installable as a PWA, with a sidebar or top-navigation layout.

## Flux AI

A chat panel on every page. It works with whichever AI key you configure — **Google Gemini, Anthropic Claude, OpenAI, Groq or OpenRouter** — detects the provider from the key, picks a good model automatically and falls back to another model if one hits its rate limit.

- **Grounded in live data.** The model calls tools to search employees, list leave requests and read projects before answering, instead of guessing.
- **Takes actions, live.** "Add Priya Shah to Engineering at $6,000/month", "raise Henry's salary to 5,000", "approve all pending leave": it adds, updates or removes employees, files and decides leave, posts announcements and creates or updates projects. Each step shows in the chat as it runs, and the employee list, dashboard, projects and announcements refresh the moment it changes something.
- **Can't exceed your permissions.** The `ai-chat` edge function verifies the caller's session and runs every query *as that user*, so Postgres row-level security applies to the assistant exactly as it does to the UI. An employee can't use it to give themselves a raise. No service-role key is involved.
- **Reads files.** Upload a CSV or Excel sheet and ask for totals, outliers or a summary.
- **Streams.** Replies appear token by token.

```
Browser ──(user JWT)──▶ Edge Function ai-chat ──▶ Gemini / Claude / OpenAI-compatible API (tools)
                              │
                              └──▶ Supabase as the signed-in user (RLS enforced)
```

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Framer Motion, Recharts |
| Backend | Supabase: Postgres, Auth, row-level security, Realtime, Storage, Edge Functions (Deno) |
| AI | Claude via the Anthropic TypeScript SDK, tool use + streaming |
| Hosting | Vercel (static site, keepalive function, daily cron) |
| Tests | Vitest |

## Run it locally

1. Create a free project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run the files in [`supabase/migrations/`](supabase/migrations) in order. They create 18 tables with row-level security, roles, triggers, a storage bucket and sample employees.
3. Optional: in **Authentication → Sign In / Providers**, turn off **Confirm email** so new accounts can sign in immediately.
4. Copy `.env.example` to `.env` and fill in the project URL and publishable key from **Project Settings → API Keys**.
5. Install and start:

   ```sh
   npm install
   npm run dev     # http://localhost:8080
   npm test        # unit tests
   npm run build   # production build
   ```

### Turn on Flux AI

1. Deploy the function: `supabase functions deploy ai-chat` (or paste `supabase/functions/ai-chat/index.ts` into **Edge Functions → Deploy a new function**).
2. In **Edge Functions → Secrets**, add one AI key: `GEMINI_API_KEY` (from [Google AI Studio](https://aistudio.google.com/apikey), free tier works), or `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`. Optional: `AI_MODEL` to pin a model.
3. Check it: open `https://<project>.supabase.co/functions/v1/ai-chat` in a browser. It reports the provider and model; add `?deep` to make a one-word test call.

## Deploy

Import the repo in Vercel (framework: Vite), add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and deploy. `vercel.json` handles routing and registers a daily cron that calls `/api/keepalive`, so the free Supabase project never pauses; a GitHub Action does the same every 3 days as a backup.

## Project layout

```
src/pages/            one page per module
src/components/       layout, dashboard widgets, AIChatbot, BrandMark, shadcn/ui
src/integrations/     Supabase client and generated types
supabase/migrations/  schema, policies, triggers, seed data
supabase/functions/   ai-chat (multi-provider AI + tools)
api/keepalive.js      Vercel function that pings the database
```

## Status

Flux is a student project built with [Claude Code](https://claude.com/claude-code). Use demo data only.

## License

MIT
