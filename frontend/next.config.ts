import type { NextConfig } from "next";

const config: NextConfig = {
  // @testingtool/core ships TypeScript source; let Next compile it.
  transpilePackages: ["@testingtool/core"],
  reactStrictMode: true,
};

export default config;
