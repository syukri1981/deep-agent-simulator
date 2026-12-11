import { NextResponse } from "next/server";
import { z } from "zod";
import { guardSdlcEndpoint } from "@/lib/sdlc-sim/endpoint-guard";

/**
 * Same-origin Gemini proxy for the simulator's optional live mode.
 *
 * The browser never calls a third-party host directly: this keeps the user's API key out of
 * CORS preflights and out of any request they could accidentally log, and lets the endpoint
 * reject non-Gemini hosts so the simulator cannot be pointed at an internal service.
 */

export const dynamic = "force-dynamic";

const Body = z.object({
  baseUrl: z.string().min(1).max(500),
  model: z.string().min(1).max(160),
  apiKey: z.string().min(1).max(400),
  temperature: z.number().min(0).max(2).optional(),
  system: z.string().max(4000).optional(),
  draft: z.string().max(8000).optional(),
  probe: z.boolean().optional(),
  ticket: z
    .object({
      id: z.string().max(80),
      title: z.string().max(400),
      changeType: z.string().max(40),
      riskTier: z.string().max(40),
    })
    .optional(),
});

const TIMEOUT_MS = 20_000;
const MAX_RESPONSE_CHARS = 4000;

export async function POST(req: Request) {
  let parsed: z.infer<typeof Body>;
  try {
    parsed = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const guard = guardSdlcEndpoint(parsed.baseUrl);
  if (!guard.ok) return NextResponse.json({ error: guard.reason }, { status: 400 });

  const url = `${guard.normalizedBase}/models/${encodeURIComponent(parsed.model)}:generateContent`;
  const ticketLine = parsed.ticket
    ? `Ticket ${parsed.ticket.id} · ${parsed.ticket.title} · ${parsed.ticket.changeType} · risk ${parsed.ticket.riskTier}.`
    : "";
  const userText = [ticketLine, parsed.draft ?? ""].filter(Boolean).join("\n\n").slice(0, 7000);

  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": parsed.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: parsed.system ?? "You are a concise assistant." }] },
        contents: [{ role: "user", parts: [{ text: userText }] }],
        generationConfig: {
          temperature: parsed.temperature ?? 0.2,
          maxOutputTokens: parsed.probe ? 24 : 320,
          topP: 0.9,
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const cause = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const message = error instanceof Error && error.name === "TimeoutError"
      ? `The endpoint did not answer within ${TIMEOUT_MS / 1000}s.`
      : `The endpoint could not be reached (${cause.slice(0, 160)}).`;
    return NextResponse.json({ error: message }, { status: 502 });
  }

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => "");
    const safeDetail = detail.slice(0, 400).replace(parsed.apiKey, "[redacted]");
    return NextResponse.json(
      { error: `Gemini returned ${upstream.status}${safeDetail ? `: ${safeDetail}` : ""}` },
      { status: upstream.status === 401 || upstream.status === 403 ? 401 : 502 },
    );
  }

  const payload = (await upstream.json().catch(() => null)) as
    | { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }
    | null;
  const text = payload?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim() ?? "";
  if (!text) return NextResponse.json({ error: "Gemini returned an empty completion." }, { status: 502 });

  return NextResponse.json({ text: text.slice(0, MAX_RESPONSE_CHARS) });
}
