import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  output: "standalone",
  reactStrictMode: true,
  async redirects() {
    return [{ source: "/tags/:slug", destination: "/tags?tag=:slug", permanent: true }];
  },
};

export default nextConfig;
