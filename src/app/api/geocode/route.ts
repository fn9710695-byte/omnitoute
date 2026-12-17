import { NextResponse } from "next/server";
import { z } from "zod";
import { analyzeText } from "@/lib/analyze";
import { badRequest, limited } from "@/lib/server/http";

export const runtime = "nodejs";

const Body = z.object({
  address: z.string().trim().min(2).max(400),
  bias: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullish(),
});

/**
 * Address → coordinates.
 * Typed coordinates, map links, Plus Codes and DIGIPINs are decoded exactly.
 * Anything else goes to every configured service (TomTom, LocationIQ, OpenCage, Geoapify) in parallel;
 * each answer is listed with its own evidence. Nothing is averaged.
 */
export async function POST(req: Request) {
  const tooMany = limited(req, "geocode", 30);
  if (tooMany) return tooMany;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send { address } with 2–400 characters.");
  const { address, bias } = parsed.data;
  const a = await analyzeText(address, bias ?? null, "text");

  // Every service failed and nothing exact was found: report the errors, never an empty success.
  if (!a.primary && a.serviceErrors.length && !a.notes.length) {
    const first = a.serviceErrors[0];
    const status = first.status === "MISSING_KEY" ? 503 : 502;
    return NextResponse.json({ error: first.hint, code: first.status, service: first, serviceErrors: a.serviceErrors }, { status });
  }
  return NextResponse.json({
    query: address,
    primary: a.primary,
    alternatives: a.alternatives,
    serviceErrors: a.serviceErrors,
    notes: a.notes,
    warnings: a.warnings,
    steps: a.steps,
    ai: a.ai ?? null,
    status: a.primary ? "OK" : "ZERO_RESULTS",
  });
}
