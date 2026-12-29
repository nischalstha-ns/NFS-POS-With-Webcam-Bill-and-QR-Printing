import type { AuthUser, Permission } from "./types";

// Mirrors backend hasPerm() (SEC-001): admins can do everything; a manager
// holds every granular right (discount/returns/reports/inventory/customers/
// orders/purchasing) but not admin-only powers (settings, staff, cancel,
// backup); a franchisor is read-only and only sees reports; a cashier
// needs the named right granted.
export const isAdmin = (user: AuthUser | undefined): boolean => user?.role === "admin";
export const isManager = (user: AuthUser | undefined): boolean => user?.role === "manager";
export const isManagerOrAdmin = (user: AuthUser | undefined): boolean => isAdmin(user) || isManager(user);
export const isFranchisor = (user: AuthUser | undefined): boolean => user?.role === "franchisor";

export function can(user: AuthUser | undefined, perm: Permission): boolean {
  if (!user) return false;
  if (isAdmin(user) || isManager(user)) return true;
  if (isFranchisor(user)) return perm === "reports";
  return user.permissions.includes(perm);
}
