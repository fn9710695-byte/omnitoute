import { NextResponse } from "next/server";
import { z } from "zod";
import { ServiceError } from "@/lib/errors";
import { geoapifyAutocomplete, geoapifyKey } from "@/lib/providers/geoapify";
import { locationiqAutocomplete, locationiqKey } from "@/lib/providers/locationiq";
import { olaAutocomplete, olaKey } from "@/lib/providers/olamaps";
import { tomtomAutocomplete, tomtomKey } from "@/lib/providers/tomtom";
import { withDigipin } from "@/lib/result";
import { badRequest, serviceFailure, limited } from "@/lib/server/http";

export const runtime = "nodejs";

const PROVIDERS = ["Ola Maps", "Geoapify", "LocationIQ", "TomTom"] as const;
const SOURCE = { "Ola Maps": "ola_maps", Geoapify: "geoapify", LocationIQ: "locationiq", TomTom: "tomtom" } as const;

const LatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("autocomplete"), input: z.string().trim().min(3).max(200), sessionToken: z.string().uuid().optional(), bias: LatLng.nullish() }),
  // A suggestion already carries its point; this turns it into a full result.
  z.object({
    action: z.literal("pick"),
    main: z.string().max(200),
    secondary: z.string().max(300),
    type: z.string().max(40).optional(),
    provider: z.enum(PROVIDERS).optional(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
]);

type Sug = { placeId: string; main: string; secondary: string; location: { lat: number; lng: number } | null; type: string };

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Invalid suggestion request.");
  const b = parsed.data;
  // Suggestions fire while typing (debounced in the browser), so they get a higher limit.
  const tooMany = limited(req, `places-${b.action}`, b.action === "autocomplete" ? 120 : 40);
  if (tooMany) return tooMany;
  try {
    if (b.action === "autocomplete") {
      // First configured service that answers wins: Ola Maps, Geoapify, LocationIQ, then TomTom.
      // Nominatim is never used here: its usage policy forbids autocomplete.
      const bias = b.bias ?? null;
      const chain: Array<[(typeof PROVIDERS)[number], () => Promise<Sug[] | null>]> = [];
      if (olaKey()) chain.push(["Ola Maps", async () => (await olaAutocomplete(b.input, bias))?.map((s) => ({ placeId: `ol:${s.id}`, main: s.main, secondary: s.secondary, location: s.location, type: s.type })) ?? null]);
      if (geoapifyKey())
        chain.push([
          "Geoapify",
          async () =>
            (await geoapifyAutocomplete(b.input, bias))?.map((g, i) => ({ placeId: `ga:${g.placeId ?? i}`, main: g.addressLine1 ?? g.formatted ?? "", secondary: g.addressLine2 ?? "", location: { lat: g.lat, lng: g.lon }, type: g.resultType })) ?? null,
        ]);
      if (locationiqKey())
        chain.push([
          "LocationIQ",
          async () =>
            (await locationiqAutocomplete(b.input, bias))?.map((g, i) => ({ placeId: `lq:${g.placeId ?? i}`, main: g.main ?? g.formatted ?? "", secondary: g.secondary ?? "", location: { lat: g.lat, lng: g.lon }, type: g.osmType })) ?? null,
        ]);
      if (tomtomKey())
        chain.push([
          "TomTom",
          async () =>
            (await tomtomAutocomplete(b.input, bias))?.map((g, i) => ({ placeId: `tt:${g.id ?? i}`, main: g.main ?? g.formatted ?? "", secondary: g.secondary ?? "", location: { lat: g.lat, lng: g.lon }, type: g.type })) ?? null,
        ]);
      if (!chain.length) {
        throw new ServiceError("autocomplete", "MISSING_KEY", "No suggestion service is configured", null, "Add OLA_MAPS_API_KEY, GEOAPIFY_API_KEY, LOCATIONIQ_API_KEY or TOMTOM_API_KEY to get suggestions while typing. Press Search to look up an address anyway.");
      }
      let lastErr: unknown = null;
      for (const [provider, run] of chain) {
        try {
          const suggestions = await run();
          if (suggestions && (suggestions.length || provider === chain[chain.length - 1][0])) return NextResponse.json({ status: "OK", provider, suggestions });
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr;
      return NextResponse.json({ status: "OK", provider: chain[chain.length - 1][0], suggestions: [] });
    }

    const provider = b.provider ?? "Geoapify";
    const isPlace = ["building", "amenity", "amenity_name", "house", "poi", "point address", "establishment", "point_of_interest", "premise", "street_address"].includes((b.type ?? "").toLowerCase());
    return NextResponse.json({
      status: "OK",
      result: withDigipin({
        source: SOURCE[provider],
        location: { lat: b.lat, lng: b.lng },
        formattedAddress: [b.main, b.secondary].filter(Boolean).join(", "),
        name: b.main || null,
        placeId: null,
        resultType: "SUGGESTION",
        precision: isPlace ? `${provider}'s listed point for this building or place` : `${provider}'s point for this area or street`,
        types: b.type ? [b.type] : [],
        addressComponents: [],
        serviceStatus: null,
        partialMatch: false,
        evidence: isPlace ? "moderate" : "weak",
        explanation: [
          `You picked the ${provider} suggestion “${b.main}”. The point is ${provider}'s listed location for this ${(b.type || "place").replace("_", " ")}.`,
          "For a big building or area, the door can be some distance away. Drag the pin, or ask the customer for their exact location.",
        ],
      }),
    });
  } catch (e) {
    return serviceFailure(e);
  }
}
