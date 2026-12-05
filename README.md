<p align="center">
  <img src="public/icon.svg" width="96" height="96" alt="Flux logo" />
</p>

<h1 align="center">Flux</h1>

<p align="center">
  An HR platform for small teams, with an AI assistant built on Claude that can read and act on your people data.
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

A chat panel on every page, powered by **Claude** (Opus 5.5 by default; Sonnet 5.5 and Haiku 5.5 selectable).

- **Grounded in live data.** Claude calls tools to search employees, list leave requests and read projects before answering, instead of guessing.
- **Takes actions.** It can add or update employees, approve or reject leave, post announcements and create projects, then confirms what changed.
- **Can't exceed your permissions.** The `ai-chat` edge function verifies the caller's session and runs every query *as that user*, so Postgres row-level security applies to the assistant exactly as it does to the UI. An employee can't use it to give themselves a raise. No service-role key is involved.
- **Reads files.** Upload a CSV or Excel sheet and ask for totals, outliers or a summary.
- **Streams.** Replies appear token by token.

```
Browser ──(user JWT)──▶ Edge Function ai-chat ──▶ Claude Messages API (tools)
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
2. Add your Anthropic API key from [platform.claude.com](https://platform.claude.com) as a secret named `ANTHROPIC_API_KEY` in **Edge Functions → Secrets**.

## Deploy

Import the repo in Vercel (framework: Vite), add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, and deploy. `vercel.json` handles routing and registers a daily cron that calls `/api/keepalive`, so the free Supabase project never pauses; a GitHub Action does the same every 3 days as a backup.

## Project layout

```
src/pages/            one page per module
src/components/       layout, dashboard widgets, AIChatbot, BrandMark, shadcn/ui
src/integrations/     Supabase client and generated types
supabase/migrations/  schema, policies, triggers, seed data
supabase/functions/   ai-chat (Claude + tools)
api/keepalive.js      Vercel function that pings the database
```

## Status

Flux is a student project built with [Claude Code](https://claude.com/claude-code). Use demo data only.

## License

MIT
