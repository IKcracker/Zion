import type { NextConfig } from "next";

/**
 * Security headers for every response (ZION-111). No Content-Security-Policy yet: Next injects
 * inline scripts, and a nonce-based policy needs per-request rendering; tracked in SECURITY.md.
 */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
  // The setup guide is the onboarding entry point (ZION-108).
  redirects: async () => [
    { source: "/onboarding", destination: "/docs/getting-started", permanent: false },
  ],
  experimental: {
    agentFeedback: true,
    // Knowledge uploads (10 MB files) go through Server Actions and the auth proxy.
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "11mb",
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
