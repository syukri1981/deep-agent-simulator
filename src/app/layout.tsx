import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { themeInitScript } from "@/lib/theme";

export const metadata: Metadata = {
  title: { default: "RADOF-Ai — Enterprise workspace", template: "%s · RADOF-Ai" },
  description:
    "A navigable 3D headquarters staffed by AI agents: walk the office, check in visitors, talk to the bots and track the project.",
};

export const viewport: Viewport = {
  themeColor: "#171225",
  width: "device-width",
  initialScale: 1,
};

/** Shared document shell only. Access control belongs to the staff route-group layout. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeInitScript }} /></head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
