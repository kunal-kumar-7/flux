// Daily ping (Vercel Cron, see vercel.json) so the free Supabase project never
// sits idle long enough to be paused. It runs one tiny read in Postgres.
export async function GET() {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    return Response.json({ ok: false, error: "Supabase env vars missing" }, { status: 500 });
  }
  const res = await fetch(`${url}/rest/v1/rpc/keepalive`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: "{}",
  });
  const body = await res.json().catch(() => null);
  return Response.json({ ok: res.ok, status: res.status, db: body }, { status: res.ok ? 200 : 502 });
}
