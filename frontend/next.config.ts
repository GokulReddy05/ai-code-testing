import type { NextConfig } from "next";

const config: NextConfig = {
  // @testingtool/core ships TypeScript source; let Next compile it.
  transpilePackages: ["@testingtool/core"],
  reactStrictMode: true,
  // The dev-mode badge covers the bottom of the sidebar, and the demo runs in dev mode.
  devIndicators: false,
};

export default config;
