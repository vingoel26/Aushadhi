// Owner: Rohan (P2 / customer build configuration)
import type { NextConfig } from "next";
const config: NextConfig = {
  transpilePackages: ["@sasta/contracts", "@sasta/ui-tokens"],
  poweredByHeader: false,
  experimental: { cpus: 2 },
};
export default config;
