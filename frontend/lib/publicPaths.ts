// Pages that must render without a staff login:
// - "/" landing page (its own HomeAuthRedirect sends signed-in staff to
//   the dashboard; everyone else sees the public page with Sign in /
//   Get started).
// - "/display" customer second screen — on another device it is
//   authenticated by the ?key= link, not by a staff session.
// - "/me/<token>" customer loyalty portal — the signed link is the
//   credential.
const PUBLIC_EXACT = ["/", "/display", "/mobile-scanner"];
const PUBLIC_PREFIXES = ["/me/"];

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.includes(pathname)) return true;
  return PUBLIC_PREFIXES.some(
    (x) => pathname === x.replace(/\/$/, "") || pathname.startsWith(x)
  );
}
