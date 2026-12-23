import { join } from "node:path";
import type { NextConfig } from "next";

export default {
  transpilePackages: ["@refinery/contracts", "@refinery/core", "@refinery/db", "@refinery/ui", "@refinery/agents"],
  serverExternalPackages: ["postgres"],
  turbopack: { root: join(import.meta.dirname, "../..") },
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "same-origin" }] }];
  },
} satisfies NextConfig;
