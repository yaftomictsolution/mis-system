import { NAV_ITEMS } from "@/config/nav";
import { hasAnyPermission, hasAnyRole, type PermissionRequirement, type RoleRequirement } from "@/lib/permissions";

export type CacheRoute = {
  path: string;
  label: string;
};

type CacheRouteDefinition = CacheRoute & {
  permission?: PermissionRequirement;
  role?: RoleRequirement;
};

function normalizePath(path: string): string {
  if (!path) return "/";
  if (path !== "/" && path.endsWith("/")) return path.slice(0, -1);
  return path;
}

const routeMap = new Map<string, CacheRouteDefinition>();
routeMap.set("/", { path: "/", label: "Dashboard" });

for (const group of NAV_ITEMS) {
  for (const item of group.items) {
    const path = normalizePath(item.path);
    if (!routeMap.has(path)) {
      routeMap.set(path, {
        path,
        label: item.label,
        permission: ("permission" in item ? item.permission : undefined) as PermissionRequirement | undefined,
        role: ("role" in item ? item.role : undefined) as RoleRequirement | undefined,
      });
    }
  }
}

const EXTRA_CACHE_ROUTES: CacheRouteDefinition[] = [
  { path: "/customers/new", label: "New Customer", permission: "customers.view" },
  { path: "/customers/detail", label: "Customer Detail", permission: "customers.view" },
  { path: "/project-contracts", label: "Project Contracts", permission: ["projects.view", "accounts.view"] },
  { path: "/account-settings", label: "Account Settings" },
  { path: "/offline", label: "Offline" },
];

for (const route of EXTRA_CACHE_ROUTES) {
  const normalized = normalizePath(route.path);
  if (!routeMap.has(normalized)) {
    routeMap.set(normalized, {
      path: normalized,
      label: route.label,
      permission: route.permission,
    });
  }
}

const ALL_CACHE_ROUTE_DEFINITIONS = Array.from(routeMap.values());

export function getCacheRoutesForPermissions(permissions: string[] = [], roles: string[] = []): CacheRoute[] {
  return ALL_CACHE_ROUTE_DEFINITIONS
    .filter((route) => {
      const hasPermissionRule = typeof route.permission !== "undefined";
      const hasRoleRule = typeof route.role !== "undefined";
      const matchesPermission = hasAnyPermission(permissions, route.permission);
      const matchesRole = hasAnyRole(roles, route.role);

      if (hasPermissionRule && hasRoleRule) {
        return matchesPermission || matchesRole;
      }

      return matchesPermission && matchesRole;
    })
    .map(({ path, label }) => ({ path, label }));
}

export const CACHE_ROUTES: CacheRoute[] = ALL_CACHE_ROUTE_DEFINITIONS.map(({ path, label }) => ({
  path,
  label,
}));

export const CACHE_ROUTE_PATHS = CACHE_ROUTES.map((route) => route.path);

