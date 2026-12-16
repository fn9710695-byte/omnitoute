import { NextResponse } from "next/server";
import { z } from "zod";
import { ServiceError } from "@/lib/errors";
import { reverseChain, SERVICE_SOURCE } from "@/lib/reverse";
import { fromAddress } from "@/lib/result";
import { badRequest, serviceFailure, limited } from "@/lib/server/http";

export const runtime = "nodejs";

const Body = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

/** Address at a point: Geoapify, TomTom, LocationIQ, OpenCage, then Nominatim, whichever are configured. */
export async function POST(req: Request) {
  const tooMany = limited(req, "reverse", 60);
  if (tooMany) return tooMany;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send { lat, lng } as numbers.");
  const p = parsed.data;
  const q = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
  const tries = reverseChain(p.lat, p.lng);
  if (!tries.length) return serviceFailure(new ServiceError("reverse-geocoding", "MISSING_KEY", "No address service is configured", null, "Add LOCATIONIQ_API_KEY, GEOAPIFY_API_KEY, TOMTOM_API_KEY or OPENCAGE_API_KEY in Render → Environment, then redeploy."));
  let lastErr: unknown = null;
  for (const [by, run] of tries) {
    try {
      const r = await run();
      if (r && r.results.length) {
        return NextResponse.json({ status: r.status, by, results: r.results.slice(0, 5).map((g) => fromAddress(g, SERVICE_SOURCE[by], r.status, q)) });
      }
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) return serviceFailure(lastErr);
  return NextResponse.json({ status: "ZERO_RESULTS", by: null, results: [] });
}
