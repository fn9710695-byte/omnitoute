import "server-only";
import type { AddressOutcome } from "@/lib/address";
import type { GeoapifyResult } from "@/lib/providers/geoapify";
import { geoapifyKey, geoapifyReverse } from "@/lib/providers/geoapify";
import type { LocationIqResult } from "@/lib/providers/locationiq";
import { locationiqKey, locationiqReverse } from "@/lib/providers/locationiq";
import { nominatimEnabled, nominatimReverse } from "@/lib/providers/nominatim";
import { olaKey, olaReverse } from "@/lib/providers/olamaps";
import { opencageKey, opencageReverse } from "@/lib/providers/opencage";
import { tomtomKey, tomtomReverse } from "@/lib/providers/tomtom";

type Rev = AddressOutcome | null;

function osmAsAddress(list: Array<{ formatted: string | null; placeId: string | null; type: string; lat: number; lon: number; components: GeoapifyResult["components"] }> | null): Rev {
  if (!list) return null;
  const results = list
    .filter((g) => g.formatted)
    .map((g) => ({
      formatted_address: g.formatted!,
      place_id: g.placeId ?? "",
      types: [g.type],
      geometry: { location: { lat: g.lat, lng: g.lon }, location_type: "APPROXIMATE" as const },
      address_components: g.components.map((c) => ({ long_name: c.long, short_name: c.short, types: c.types })),
    }));
  return { status: results.length ? "OK" : "ZERO_RESULTS", results };
}

export const geoapifyAsAddress = (list: GeoapifyResult[] | null) => osmAsAddress(list && list.map((g) => ({ ...g, type: g.resultType })));
export const locationiqAsAddress = (list: LocationIqResult[] | null) => osmAsAddress(list && list.map((g) => ({ ...g, type: g.osmType })));

/**
 * Address services for a point, in order: Ola Maps, Geoapify, TomTom, LocationIQ, OpenCage,
 * then Nominatim (only if switched on; tried after the keyed services).
 * Only configured ones are listed. Each returns results in the shared address shape.
 */
export const SERVICE_SOURCE: Record<string, import("@/lib/result").ResultSource> = {
  "Ola Maps": "ola_maps",
  Geoapify: "geoapify",
  TomTom: "tomtom",
  LocationIQ: "locationiq",
  OpenCage: "opencage",
  "OpenStreetMap Nominatim": "nominatim",
};

export function reverseChain(lat: number, lng: number): Array<[string, () => Promise<Rev>]> {
  const tries: Array<[string, () => Promise<Rev>]> = [];
  if (olaKey()) tries.push(["Ola Maps", () => olaReverse(lat, lng)]);
  if (geoapifyKey()) tries.push(["Geoapify", async () => geoapifyAsAddress(await geoapifyReverse(lat, lng))]);
  if (tomtomKey()) tries.push(["TomTom", async () => osmAsAddress((await tomtomReverse(lat, lng))?.map((g) => ({ ...g, placeId: g.id })) ?? null)]);
  if (locationiqKey()) tries.push(["LocationIQ", async () => locationiqAsAddress(await locationiqReverse(lat, lng))]);
  if (opencageKey()) tries.push(["OpenCage", async () => osmAsAddress((await opencageReverse(lat, lng))?.map((g) => ({ ...g, placeId: null })) ?? null)]);
  if (nominatimEnabled()) tries.push(["OpenStreetMap Nominatim", async () => locationiqAsAddress(await nominatimReverse(lat, lng))]);
  return tries;
}
