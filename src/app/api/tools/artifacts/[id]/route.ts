import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth/session";
import { getArtifactsDir } from "@/lib/tooling/adapters/media";

const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|mp4)$/;

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
};

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    await requireStaffAccess();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  if (!ARTIFACT_ID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid artifact id" }, { status: 400 });
  }

  const ext = id.split(".").pop()!.toLowerCase();
  const mimeType = MIME_BY_EXT[ext] ?? "application/octet-stream";
  const filePath = path.join(getArtifactsDir(), id);

  try {
    const data = await readFile(filePath);
    const url = new URL(request.url);
    const download = url.searchParams.get("download") === "1";
    const disposition = download ? `attachment; filename="${id}"` : `inline; filename="${id}"`;

    return new NextResponse(data, {
      status: 200,
      headers: {
        "content-type": mimeType,
        "content-disposition": disposition,
        "cache-control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Artifact not found" }, { status: 404 });
  }
}
