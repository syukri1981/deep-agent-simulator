import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Runtime migrations are read from disk when the app first accesses its workspace.
  outputFileTracingIncludes: {
    "/*": ["./drizzle/**/*"],
  },
  allowedDevOrigins: [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    // Sandboxed live previews are served from {port}-{sandboxId}.e2b.app and must be
    // allowed to load dev assets, otherwise the preview iframe 404s every HMR request.
    "*.e2b.app",
    'donated-untrue-hydroxide.ngrok-free.dev'
  ],
};

export default nextConfig;
