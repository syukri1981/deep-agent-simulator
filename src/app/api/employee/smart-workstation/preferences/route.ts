import { NextResponse } from "next/server";
import { getEmployeeSession } from "@/lib/employee/session";
import { isEmployeeViewEnabled } from "@/lib/employee/flags";
import { saveSmartWorkstationPreferences } from "@/lib/employee/smart-workstation";

export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 80_000;

async function readBoundedJson(request: Request): Promise<{ value?: unknown; tooLarge?: true; invalid?: true }> {
  const reader = request.body?.getReader();
  if (!reader) return { invalid: true };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        return { tooLarge: true };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { value: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { invalid: true };
  } finally {
    reader.releaseLock();
  }
}

export async function PATCH(request: Request) {
  if (!isEmployeeViewEnabled()) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const session = await getEmployeeSession();
  if (!session || session.mustChangePassword) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large." }, { status: 413 });

  const parsed = await readBoundedJson(request);
  if (parsed.tooLarge) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  if (parsed.invalid) return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  const preferences = await saveSmartWorkstationPreferences(session.accountId, parsed.value);
  if (!preferences) return NextResponse.json({ error: "Invalid preferences." }, { status: 400 });
  return NextResponse.json({ preferences }, { headers: { "cache-control": "no-store" } });
}
