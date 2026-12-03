import { NextResponse, type NextRequest } from "next/server";
import { isAuthDisabled } from "./lib/auth/session-rules";

const STAFF_SESSION_COOKIE = "kirin-session";

/** Public or self-authenticating ingress paths; every other path requires a staff session. */
function isPublicPath(pathname: string): boolean {
  return pathname === "/login" ||
    pathname === "/tour" ||
    pathname === "/tour/gate" ||
    pathname === "/api/health" ||
    pathname === "/api/mcp" ||
    pathname.startsWith("/api/notify/") ||
    // Employee view: the pages self-guard with the employee session; the API returns JSON 401s.
    pathname === "/employee" ||
    pathname.startsWith("/employee/") ||
    pathname.startsWith("/api/employee/") ||
    pathname === "/smart-workstation" ||
    pathname.startsWith("/smart-workstation/") ||
    pathname === "/mod-workspace" ||
    pathname === "/mods-workspace" ||
    pathname.startsWith("/api/smart-workstation/");
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (isPublicPath(pathname) || isAuthDisabled()) return NextResponse.next();

  if (!request.cookies.get(STAFF_SESSION_COOKIE)?.value) {
    const login = request.nextUrl.clone();
    login.pathname = "/login";
    login.search = "";
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico|.*\\.(?:avif|css|gif|glb|ico|jpg|jpeg|js|map|png|svg|webp|woff|woff2|ttf|otf)$).*)"],
};
