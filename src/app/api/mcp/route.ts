import { handleMcpHttpRequest } from "@/lib/tooling/mcp-http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}
