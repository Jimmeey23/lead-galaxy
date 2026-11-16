import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: { root: process.cwd() },
  experimental: {
    // Keep Turbopack's in-memory cache bounded on low-RAM (8 GB) machines.
    turbopackMemoryLimit: 1024 * 1024 * 1024,
  },
};

export default nextConfig;
