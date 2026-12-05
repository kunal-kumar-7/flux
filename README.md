# Flux — HR Management Platform

Flux is a web app for running a company's people operations in one place: employee directory, attendance, leave requests, payroll, performance goals, projects, recruitment, onboarding, documents, announcements and reports, with a built-in AI assistant that can answer questions about your data and make changes for you.

**Live demo: https://flux7x.vercel.app**

## Features

- **Employee directory** with CSV import (template, validation and preview before saving) and CSV/Excel/PDF export.
- **Attendance and leave**: check-ins, attendance records, and leave requests with approve/reject.
- **Payroll** overview and exports.
- **Performance**: goals per employee with progress tracking.
- **Projects** with tasks and progress.
- **Recruitment**: job postings, candidates and interviews.
- **Onboarding** with reusable task templates.
- **Documents**, **announcements**, **requests** and **reports**.
- **Roles**: Admin, HR Manager and Employee, enforced by Postgres row-level security.
- **Flux AI assistant**: a chat panel that reads live company data (employees, leave, projects, announcements) and can act on it, for example adding an employee, approving leave or posting an announcement. It also analyses uploaded CSV/Excel files.

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Framer Motion |
| Backend | Supabase (Postgres, Auth, row-level security, Edge Functions) |
| AI | Supabase Edge Function `ai-chat`, streaming from an OpenAI-compatible chat API |
| Tests | Vitest |
| Hosting | Vercel |

## Project layout

```
src/pages/            one file per module (Employees, Attendance, Payroll, ...)
src/components/       layout, dashboard widgets, AI chatbot, shadcn/ui
src/integrations/     Supabase client and generated types
supabase/migrations/  database schema, policies and seed data
supabase/functions/   ai-chat edge function
```

## Run it locally

1. Create a project at [supabase.com](https://supabase.com) and run the files in `supabase/migrations/` in order in the SQL editor.
2. Create `.env` with your project's values:

   ```sh
   VITE_SUPABASE_URL="https://YOUR-PROJECT.supabase.co"
   VITE_SUPABASE_PUBLISHABLE_KEY="your-anon-key"
   ```

3. For the AI assistant, deploy `supabase/functions/ai-chat` and set its API key secret in Supabase.
4. Install and start:

   ```sh
   npm install
   npm run dev     # local dev server
   npm test        # unit tests
   npm run build   # production build
   ```

## Status

Flux is a student project and a work in progress. Use demo data only.
