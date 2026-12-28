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
