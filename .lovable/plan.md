

## Production-Grade Flux HR Dashboard Overhaul

This is an enormous request spanning dozens of features. Given practical implementation limits, here is a focused, prioritized plan that delivers maximum impact across the most critical issues.

---

### Phase 1: Core UI/UX Fixes (Highest Priority)

**1. Sidebar Active Indicator Alignment**
- Fix the left white indicator bar in `AppSidebar.tsx` — currently uses `top-1/2 -translate-y-1/2` but is misaligned because it's positioned relative to the button while the `layoutId` background has its own transform. Fix by making the indicator `top-0 bottom-0` with `my-auto` instead of translate hack.

**2. Sidebar Bottom Black Banner**
- The sidebar uses `fixed left-3 top-3 bottom-3` but content overflows creating a dark strip. Fix by ensuring the sidebar uses `min-h-0` with proper flex layout and the bottom section doesn't push past bounds.

**3. TopNav Height & Dropdowns**
- Increase navbar height with `py-3 lg:py-4` using responsive sizing.
- Reduce glassmorphism on dropdowns: change `glass-card` on dropdown menus to use `bg-card/95 backdrop-blur-md` instead of the heavy 40px blur, ensuring WCAG-compliant text contrast.

**4. Modal System Rebuild**
- The existing `ModalPortal` is mostly correct (portal, z-9999, centered). Improve it:
  - Split content area from action buttons so buttons never scroll off-screen (sticky footer pattern).
  - Add `max-h-[85vh]` with `overflow-y-auto` only on the content section, not the whole modal.
  - Ensure all modals (New Goal, New Project, New Post, Import CSV) use this component consistently.

---

### Phase 2: Functional Wiring

**5. Export System (CSV/PDF/Excel)**
- Build a reusable `ExportMenu` dropdown component that offers CSV, Excel (`.xlsx` via sheet generation with tab-separated values), and PDF (using browser print/`window.print()` with styled content) options.
- Wire into Reports, Employees, Payroll, and Attendance export buttons.

**6. CSV Import Fix**
- Ensure the import modal renders correctly via `ModalPortal`.
- Fix file input handling in `EmployeeDirectory` — validate CSV schema, show preview, then insert to Supabase and refetch.
- Provide downloadable CSV template.

**7. Performance Page — New Goal**
- Wire `handleCreateGoal` to insert into `goals` table via Supabase, then refetch.
- Ensure the modal uses `ModalPortal`.

**8. Projects Page — New Project & Details**
- Wire project creation to `projects` table.
- Make project cards clickable to show detail modal with tasks, team, budget, timeline.
- Wire three-dot menu (View Details, Delete).

**9. Payroll — Export & Salary Slip Download**
- Fix `exportPayroll` and `downloadSlip` to use `file-saver` properly with actual data.
- Add format selection (CSV/PDF).

**10. Announcements — New Post, Like, Comment**
- Wire New Post to insert into `announcements` table.
- Wire like/comment buttons to update records via Supabase.

**11. Settings — Save Changes & Add Role**
- Already partially wired to `company_settings`. Ensure all fields persist.
- Wire Add Role to insert into a local state (UI-only roles list within settings, since actual RBAC roles are in `user_roles` table).

**12. Dashboard Quick Actions**
- Already wired via `onNavigate`. Verify they navigate correctly.

**13. Attendance — Calendar Click & Persistence**
- Make calendar days clickable to show a detail panel with check-in/out times.
- Persist check-in/out to `attendance_records` table.

---

### Phase 3: RBAC System

**14. Role-Based Access Control**
- Already have `user_roles` table with `app_role` enum (`admin`, `hr_manager`, `employee`) and `has_role()` function.
- Create a `usePermissions` hook that checks the current user's role and returns permission flags per module.
- Guest users get read-only access to all modules.
- Conditionally render/disable buttons based on role (e.g., only admin/hr can delete employees, only admin can manage roles in Settings).
- Add a Role Management UI in Settings for admins to assign roles to users.

---

### Phase 4: Premium UI Polish

**15. Theme Engine Enhancement**
- Already have HSL-based theme with color picker in Settings. Extend to generate 50-900 color scale variants as CSS variables.
- Ensure all hardcoded `hsl(43 100% 56%)` references in CSS use `hsl(var(--primary))` instead.

**16. Layout System**
- Fix `Index.tsx` content area: use `h-[100dvh]` on the root, proper flex layout to prevent overflow.
- Ensure no horizontal scrollbars anywhere.
- Smooth 300ms transitions on layout mode switch.

**17. AI Chatbot Backend Integration**
- The chatbot already streams from the edge function which has DB access. Verify it works end-to-end.
- Ensure the floating button has correct z-index and doesn't conflict with mobile bottom nav.

---

### Technical Approach

**Files to modify:**
- `src/components/layout/AppSidebar.tsx` — indicator fix, bottom section fix
- `src/components/layout/TopNav.tsx` — height increase, dropdown contrast
- `src/components/ui/modal-portal.tsx` — sticky footer pattern
- `src/pages/Index.tsx` — layout height fix (100dvh)
- `src/index.css` — reduce glass blur on dropdowns, fix hardcoded colors
- `src/pages/PerformancePage.tsx` — wire New Goal to Supabase
- `src/pages/ProjectsPage.tsx` — wire New Project, detail view, delete
- `src/pages/PayrollPage.tsx` — fix export and download
- `src/pages/AnnouncementsPage.tsx` — wire New Post, likes
- `src/pages/ReportsPage.tsx` — multi-format export
- `src/pages/AttendancePage.tsx` — clickable calendar, DB persistence
- `src/pages/SettingsPage.tsx` — ensure all saves work, role management
- `src/components/employees/EmployeeDirectory.tsx` — fix import modal, export formats
- `src/hooks/useTheme.tsx` — generate color scale
- New: `src/hooks/usePermissions.tsx` — RBAC hook
- New: `src/components/ui/ExportMenu.tsx` — reusable export dropdown

**Database:** No schema changes needed — all tables exist. Only data operations (inserts/updates) via Supabase client.

This plan prioritizes fixing broken UI and wiring all buttons to real functionality, then layers RBAC and polish on top.

