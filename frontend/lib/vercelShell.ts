// The Vercel deployment is a frontend/PWA shell only: it has no shop
// database behind it, so it cannot take real sales. Real billing runs
// locally on the shop computer (localhost:1994). The landing page shows
// a clear notice whenever it is being served from that shell — detected
// server-side via Vercel's VERCEL=1 env var (covers custom domains) and
// client-side via the hostname (covers *.vercel.app previews).
export function isVercelShellHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return host === "vercel.app" || host.endsWith(".vercel.app");
}
