import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Runtime migrations are read from disk when the app first accesses its workspace.
  outputFileTracingIncludes: {
    "/*": ["./drizzle/**/*"],
  },
  allowedDevOrigins: [
    "http://localhost:3000",
    'donated-untrue-hydroxide.ngrok-free.dev'
  ],
};

export default nextConfig;
