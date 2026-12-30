import type { NextConfig } from "next";

/**
 * Every workspace page is per-user and authenticated, so there is no static shell
 * worth caching. Cache Components stays off; TanStack Query owns client caching.
 */
const nextConfig: NextConfig = {
  // Native bindings, WASM and drivers load through Node instead of the bundler.
  serverExternalPackages: ["better-sqlite3", "pg", "mysql2", "@electric-sql/pglite"],
  poweredByHeader: false,
  // The floating dev badge covers the sidebar.
  devIndicators: false,
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        // The names change with the contents. They're packed already, so compressing them again would only take time.
        source: "/vendor/downloads/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable, no-transform" }],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
