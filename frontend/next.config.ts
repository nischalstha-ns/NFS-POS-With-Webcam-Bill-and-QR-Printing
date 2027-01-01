import type { NextConfig } from "next";

// The browser only ever talks to the Next.js origin. All /api/* requests are
// proxied server-side to the backend, so:
//   - cookies are first-party (no cross-origin/SameSite fragility),
//   - there is no CORS to configure,
//   - the app works from ANY device that can reach the frontend (a counter
//     tablet, a phone), not just the machine running the containers.
//
// BACKEND_URL is a *server-side* env var (never shipped to the browser).
// In Docker it's the backend service DNS name; for local dev it defaults to
// localhost:4000.
const BACKEND_URL = process.env.BACKEND_URL || "http://localhost:4000";

// The Windows Store build runs from a read-only install folder, where Next's
// image optimizer cannot create its on-disk cache (.next/cache). Serve the few
// local images as-is there. Docker/CasaOS/dev builds keep optimisation.
const STORE_BUILD = process.env.NODEDR_STORE_BUILD === "1";

// Security headers for the app shell (the backend sets its own for /api).
// CSP notes: Next.js + the theme-init/JSON-LD snippets use inline scripts
// and React inline styles, hence 'unsafe-inline' for script/style (a nonce
// setup would force every page dynamic and break the static PWA shell);
// everything else is locked to this origin. Online product photos come
// only from the Open *Facts image hosts (same allowlist the backend uses
// when fetching them server-side). Camera preview is a MediaStream, not a
// network load. Dev needs 'unsafe-eval' for React Refresh; production
// does not get it.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://images.openfoodfacts.org https://static.openfoodfacts.org https://images.openbeautyfacts.org https://static.openbeautyfacts.org https://images.openproductsfacts.org https://static.openproductsfacts.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: CSP },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Portal/receipt tokens live in URLs; never leak them to third parties.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(self)" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // gzip/brotli for HTML/JS/CSS on the standalone server (default on;
  // stated explicitly so the PWA shell stays small on slow shop Wi-Fi).
  compress: true,
  productionBrowserSourceMaps: false,
  experimental: { optimizePackageImports: ["lucide-react", "recharts"] },
  ...(STORE_BUILD ? { images: { unoptimized: true } } : {}),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: SECURITY_HEADERS,
      },
      {
        // Service worker must never be HTTP-cached, or updates stall.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Content-Type", value: "application/manifest+json" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        // PWA icons/logo: stable names, week-long cache + SW precache.
        source: "/:file(icon-192.png|icon-512.png|icon-maskable-512.png|logo.png|logo.svg)",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
      {
        source: "/offline.html",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
      },
      {
        // Hashed build assets are immutable (Next sets this too; explicit
        // here so the intent survives framework default changes).
        source: "/_next/static/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${BACKEND_URL}/api/:path*`,
      },
      // MCP endpoint for AI agents / storefront automation (API-key auth).
      { source: "/mcp", destination: `${BACKEND_URL}/mcp` },
    ];
  },
};

export default nextConfig;
