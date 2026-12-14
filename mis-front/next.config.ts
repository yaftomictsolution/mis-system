import type { NextConfig } from "next";
import withPWAInit from "next-pwa";

const APP_CACHE_SEED =
  process.env.APP_BUILD_ID?.trim() ||
  process.env.VERCEL_GIT_COMMIT_SHA?.trim() ||
  process.env.SOURCE_VERSION?.trim() ||
  "local-build";

// Always rotate the offline cache revision for each production build so newly
// deployed pages replace old SW shells even if APP_BUILD_ID is left unchanged.
const APP_CACHE_VERSION = `${APP_CACHE_SEED}-${Date.now()}`;

function normalizePathPrefix(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === "/") return "";
  return `/${trimmed.replace(/^\/+|\/+$/g, "")}`;
}

function buildPrefixedPath(prefix: string, suffix: string): string {
  const normalizedPrefix = normalizePathPrefix(prefix);
  const normalizedSuffix = suffix.startsWith("/") ? suffix : `/${suffix}`;
  return `${normalizedPrefix}${normalizedSuffix}`.replace(/\/{2,}/g, "/");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildUrlPattern(originPattern: string, prefix: string): RegExp {
  return new RegExp(`^${originPattern}${escapeRegExp(prefix)}.*$`, "i");
}

function getApiRuntimeConfig(rawBaseUrl: string | undefined): {
  apiOrigin: string | null;
  apiPrefix: string;
  storagePrefix: string;
} {
  const trimmed = rawBaseUrl?.trim() ?? "";

  if (!trimmed) {
    return {
      apiOrigin: null,
      apiPrefix: "/api/",
      storagePrefix: "/storage/",
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const prefix = normalizePathPrefix(parsed.pathname);
      return {
        apiOrigin: parsed.origin,
        apiPrefix: buildPrefixedPath(prefix, "/api/"),
        storagePrefix: buildPrefixedPath(prefix, "/storage/"),
      };
    } catch {
      return {
        apiOrigin: null,
        apiPrefix: "/api/",
        storagePrefix: "/storage/",
      };
    }
  }

  return {
    apiOrigin: null,
    apiPrefix: buildPrefixedPath(trimmed, "/api/"),
    storagePrefix: buildPrefixedPath(trimmed, "/storage/"),
  };
}

const { apiOrigin, apiPrefix, storagePrefix } = getApiRuntimeConfig(process.env.NEXT_PUBLIC_API_BASE_URL);
const apiUrlPattern = buildUrlPattern(apiOrigin ? escapeRegExp(apiOrigin) : "https?:\\/\\/[^/]+", apiPrefix);
const storageUrlPattern = buildUrlPattern(apiOrigin ? escapeRegExp(apiOrigin) : "https?:\\/\\/[^/]+", storagePrefix);
const SW_ENABLED = process.env.NEXT_PUBLIC_ENABLE_SW === "true";
const SW_ENABLED_IN_DEV = process.env.NEXT_PUBLIC_ENABLE_SW_IN_DEV === "true";

const STATIC_APP_ROUTES = [
  "/",
  "/login",
  "/offline",
  "/account-settings",
  "/accounts",
  "/accounting",
  "/procurement-accounting",
  "/project-costing",
  "/apartment-sale-financial",
  "/apartment-sales",
  "/apartments",
  "/attendance",
  "/crm",
  "/customers",
  "/customers/detail",
  "/customers/new",
  "/documents",
  "/asset-requests",
  "/employees",
  "/expenses",
  "/exchange-rates",
  "/inventory-requests",
  "/inventory-movements",
  "/project-contracts",
  "/purchase-requests",
  "/warehouse-stock",
  "/installments",
  "/inventories",
  "/payroll",
  "/print/apartment-sale-bill",
  "/print/apartment-sale-deed",
  "/projects",
  "/rental-payments",
  "/rentals",
  "/reports",
  "/reports/apartments",
  "/reports/customers",
  "/reports/sales",
  "/reports/installments",
  "/reports/documents",
  "/reports/crm",
  "/reports/employees",
  "/reports/payroll",
  "/reports/accounts",
  "/reports/projects",
  "/reports/project-contracts",
  "/reports/inventory",
  "/reports/material-requests",
  "/reports/purchase-requests",
  "/reports/asset-requests",
  "/reports/rentals",
  "/reports/rental-payments",
  "/user-roles",
  "/users",
];

const STATIC_PWA_ASSETS = [
  "/manifest.json",
  "/favicon-32x32.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
];

const withPWA = withPWAInit({
  dest: "public",
  register: false,
  skipWaiting: true,
  cacheStartUrl: false,
  dynamicStartUrl: false,
  cacheOnFrontEndNav: true,
  disable: !SW_ENABLED || (process.env.NODE_ENV === "development" && !SW_ENABLED_IN_DEV),
  fallbacks: {
    document: "/offline",
  },
  additionalManifestEntries: [...STATIC_APP_ROUTES, ...STATIC_PWA_ASSETS].map((url) => ({
    url,
    revision: APP_CACHE_VERSION,
  })),
  runtimeCaching: [
    {
      // Only cache same-origin app assets. Cross-origin storage files can be blocked by CORS
      // and should not poison the SW cache flow.
      urlPattern: ({ request, url }: { request: Request; url: URL }) =>
        request.method === "GET" &&
        url.origin === location.origin &&
        /\.(?:js|css|woff2|png|jpg|jpeg|svg|ico)$/i.test(url.pathname),
      handler: "CacheFirst",
      options: {
        cacheName: `static-assets-${APP_CACHE_VERSION}`,
        expiration: { maxEntries: 200, maxAgeSeconds: 30 * 24 * 60 * 60 },
      },
    },
    {
      // HTML routes, including route warm requests triggered from client code.
      urlPattern: ({ request, url }: { request: Request; url: URL }) => {
        if (request.destination === "document" || request.mode === "navigate") return true;
        if (request.method !== "GET") return false;
        if (url.origin !== location.origin) return false;
        if (url.pathname.startsWith("/_next/")) return false;
        if (url.pathname.startsWith("/api/")) return false;
        return !/\.[^/]+$/.test(url.pathname);
      },
      handler: "StaleWhileRevalidate",
      options: {
        cacheName: `pages-${APP_CACHE_VERSION}`,
        expiration: { maxEntries: 100, maxAgeSeconds: 7 * 24 * 60 * 60 },
      },
    },
    {
      urlPattern: /\/\?_rsc=|\/_next\/.*\?_rsc=/,
      handler: "StaleWhileRevalidate",
      options: {
        cacheName: `rsc-${APP_CACHE_VERSION}`,
        expiration: { maxEntries: 50, maxAgeSeconds: 7 * 24 * 60 * 60 },
      },
    },
    {
      // Financial snapshots are user-scoped in IndexedDB, never shared HTTP caches.
      urlPattern: buildUrlPattern(apiOrigin ? escapeRegExp(apiOrigin) : "https?:\\/\\/[^/]+", `${apiPrefix}accounting/`),
      handler: "NetworkOnly",
      method: "GET",
      options: {},
    },
    {
      // Backend API GET requests. This works for localhost, same-origin reverse proxies,
      // and production API hosts set through NEXT_PUBLIC_API_BASE_URL.
      urlPattern: apiUrlPattern,
      handler: "NetworkFirst",
      method: "GET",
      options: {
        // Rotate API responses with the frontend build. IndexedDB remains the
        // durable offline data source and is not cleared by this change.
        cacheName: `api-get-${APP_CACHE_VERSION}`,
        expiration: { maxEntries: 200, maxAgeSeconds: 24 * 60 * 60 },
      },
    },
    {
      // Cache backend storage assets after first load so document/image previews survive brief outages.
      urlPattern: storageUrlPattern,
      handler: "StaleWhileRevalidate",
      method: "GET",
      options: {
        cacheName: "backend-storage",
        cacheableResponse: {
          statuses: [0, 200],
        },
        expiration: {
          maxEntries: 150,
          maxAgeSeconds: 7 * 24 * 60 * 60,
        },
      },
    },
  ],
});

const nextConfig: NextConfig = {
  devIndicators: { position: "bottom-right" },
  env: {
    NEXT_PUBLIC_APP_CACHE_VERSION: APP_CACHE_VERSION,
  },
  reactStrictMode: true,
  output: "standalone",
  // Silence Next 16 warning if needed.
  turbopack: {},
};

export default withPWA(nextConfig);
