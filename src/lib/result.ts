// One result shape for every source, so the dashboard shows the same fields
// whether the point came from a geocoding service or from the screenshot itself.

import type { LatLng } from "@/lib/geo/basics";
import { encodeDigipin } from "@/lib/geo/digipin";

export type ResultSource =
  | "screenshot_coordinates" // lat/lng printed in the screenshot
  | "screenshot_map_link" // pin inside a Google Maps link shown in the screenshot
  | "screenshot_plus_code" // Plus Code shown in the screenshot, decoded mathematically
  | "screenshot_digipin" // India Post DIGIPIN shown in the screenshot or typed, decoded mathematically
  | "geoapify"
  | "ola_maps"
  | "locationiq"
  | "tomtom"
  | "opencage"
  | "nominatim"
  | "manual_adjustment";

export const SOURCE_LABEL: Record<ResultSource, string> = {
  screenshot_coordinates: "Coordinates shown in the screenshot",
  screenshot_map_link: "Pin from a map link in the screenshot",
  screenshot_plus_code: "Plus Code shown in the screenshot",
  screenshot_digipin: "India Post DIGIPIN (decoded exactly)",
  geoapify: "Geoapify Geocoding (OpenStreetMap data)",
  ola_maps: "Ola Maps Geocoding",
  locationiq: "LocationIQ Geocoding (OpenStreetMap data)",
  tomtom: "TomTom Geocoding",
  opencage: "OpenCage Geocoding (open data)",
  nominatim: "OpenStreetMap Nominatim",
  manual_adjustment: "Manually adjusted on the map (unverified)",
};

export type Evidence = "strong" | "moderate" | "weak";

export interface AddressComponent {
  long: string;
  short: string;
  types: string[];
}

export interface LocationResult {
  source: ResultSource;
  location: LatLng;
  formattedAddress: string | null;
  name: string | null;
  placeId: string | null;
  /** Geocoding location_type (ROOFTOP, RANGE_INTERPOLATED, GEOMETRIC_CENTER, APPROXIMATE), or PLACE / SCREENSHOT / MANUAL. */
  resultType: string;
  precision: string;
  types: string[];
  addressComponents: AddressComponent[];
  /** Status of the service call that produced this result, or null when no service was asked. */
  serviceStatus: string | null;
  partialMatch: boolean;
  evidence: Evidence;
  explanation: string[];
  /** For screenshot sources: the exact text the coordinates were read from. */
  readFrom?: string;
  /** India Post DIGIPIN of this point (about a 4 m × 4 m cell), or null outside India. */
  digipin: string | null;
}

/** Fill in the DIGIPIN for a result's point. */
export function withDigipin<T extends Omit<LocationResult, "digipin"> & { digipin?: string | null }>(r: T): LocationResult {
  return { ...r, digipin: encodeDigipin(r.location) } as LocationResult;
}

export const PRECISION_TEXT: Record<string, string> = {
  ROOFTOP: "Rooftop: matched the exact building",
  RANGE_INTERPOLATED: "Range interpolated: estimated between two points on the street",
  GEOMETRIC_CENTER: "Geometric centre: the centre of a road or area",
  APPROXIMATE: "Approximate: only the general area",
  SCREENSHOT: "As shown in the screenshot",
  DIGIPIN: "DIGIPIN cell, about 4 m × 4 m",
  MANUAL: "Set by hand on the map",
};

/** An address a service gave for a point (reverse geocoding), labelled with that service. */
export function fromAddress(r: import("@/lib/address").AddressResult, source: ResultSource, status: string, query: string): LocationResult {
  const lt = r.geometry.location_type;
  const by = SOURCE_LABEL[source];
  const explanation: string[] = [`${by} gave this address for ${query}.`];
  if (lt === "GEOMETRIC_CENTER" || lt === "APPROXIMATE") {
    explanation.push("The address describes the area around the point, not necessarily the exact door.");
  }
  return withDigipin({
    source,
    location: r.geometry.location,
    formattedAddress: r.formatted_address,
    name: null,
    placeId: r.place_id || null,
    resultType: lt,
    precision: PRECISION_TEXT[lt] ?? lt,
    types: r.types ?? [],
    addressComponents: (r.address_components ?? []).map((c) => ({ long: c.long_name, short: c.short_name, types: c.types })),
    serviceStatus: status,
    partialMatch: false,
    evidence: lt === "ROOFTOP" ? "strong" : lt === "RANGE_INTERPOLATED" ? "moderate" : "weak",
    explanation,
  });
}

const GEOAPIFY_TYPE_TEXT: Record<string, string> = {
  building: "Building: Geoapify matched the building",
  amenity: "Place: Geoapify matched a named place",
  amenity_name: "Place: Geoapify matched a place by name",
  street: "Street: Geoapify matched the road, not the house",
  postcode: "Postal code area only",
  suburb: "Area only",
  district: "District only",
  city: "City only",
  county: "County only",
  state: "State only",
  country: "Country only",
  unknown: "Unknown match level",
};

/** Geoapify gives a result type, a match type and confidence values (0–1). */
export function fromGeoapify(g: import("@/lib/providers/geoapify").GeoapifyResult, query: string): LocationResult {
  const t = g.resultType;
  const conf = g.confidence ?? 0;
  let evidence: Evidence;
  if ((t === "building" || t === "amenity" || t === "amenity_name") && conf >= 0.8 && (g.confidenceBuilding ?? conf) >= 0.8) evidence = "strong";
  else if (t === "building" || t === "amenity" || t === "amenity_name" || (t === "street" && (g.confidenceStreet ?? conf) >= 0.8)) evidence = "moderate";
  else evidence = "weak";
  const explanation = [
    `Geoapify matched “${query}” as a ${t.replace("_", " ")}${g.matchType ? ` (${g.matchType.replaceAll("_", " ")})` : ""}${g.confidence != null ? ` with confidence ${g.confidence.toFixed(2)}` : ""}.`,
  ];
  if (evidence !== "strong") explanation.push("Geoapify uses OpenStreetMap data, which often lacks Indian house numbers. Confirm or move the marker.");
  return withDigipin({
    source: "geoapify",
    location: { lat: g.lat, lng: g.lon },
    formattedAddress: g.formatted,
    name: null,
    placeId: g.placeId,
    resultType: `${t.toUpperCase()}${g.matchType ? ` / ${g.matchType.toUpperCase()}` : ""}`,
    precision: GEOAPIFY_TYPE_TEXT[t] ?? t,
    types: [t],
    addressComponents: g.components,
    serviceStatus: null,
    partialMatch: g.matchType != null && g.matchType !== "full_match" && g.matchType !== "match_by_building",
    evidence,
    explanation,
  });
}

/** Rough check that a place name appears in what the user typed or the screenshot showed. */
export function nameAppearsIn(name: string | null | undefined, text: string): boolean {
  if (!name) return false;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const words = norm(name).split(" ").filter((w) => w.length > 2 && !["the", "and", "pvt", "ltd", "private", "limited"].includes(w));
  if (!words.length) return false;
  const hay = norm(text);
  const hits = words.filter((w) => hay.includes(w)).length;
  return hits / words.length >= 0.6;
}

const LOCATIONIQ_PLACE_CLASSES = new Set(["building", "amenity", "shop", "office", "tourism", "craft", "healthcare", "leisure"]);

/** LocationIQ uses OpenStreetMap data: never "strong", since Indian house numbers are sparse there. */
export function fromLocationIq(g: import("@/lib/providers/locationiq").LocationIqResult, query: string): LocationResult {
  const isPlace = g.hasHouseNumber || LOCATIONIQ_PLACE_CLASSES.has(g.osmClass) || g.osmType === "house";
  const evidence: Evidence = isPlace ? "moderate" : "weak";
  const explanation = [`LocationIQ matched “${query}” as ${g.osmClass}/${g.osmType}${g.hasHouseNumber ? ", including a house number" : ""}.`];
  explanation.push("LocationIQ uses OpenStreetMap data, which often lacks Indian house numbers. Confirm or move the marker.");
  return withDigipin({
    source: "locationiq",
    location: { lat: g.lat, lng: g.lon },
    formattedAddress: g.formatted,
    name: null,
    placeId: g.placeId ? `liq:${g.placeId}` : null,
    resultType: `${g.osmClass}/${g.osmType}`.toUpperCase(),
    precision: isPlace ? "Building or named place (OpenStreetMap)" : `Area or street: ${g.osmType.replace("_", " ")}`,
    types: [g.osmType],
    addressComponents: g.components,
    serviceStatus: null,
    partialMatch: false,
    evidence,
    explanation,
  });
}

/** TomTom: a point address with a near-perfect text match counts as strong; streets and areas are weak. */
export function fromTomTom(g: import("@/lib/providers/tomtom").TomTomResult, query: string): LocationResult {
  const t = g.type;
  const score = g.matchScore ?? 0;
  const isDoor = t === "Point Address" || t === "POI";
  const evidence: Evidence = isDoor && score >= 0.9 ? "strong" : isDoor || (t === "Street" && score >= 0.9) ? "moderate" : "weak";
  const explanation = [`TomTom matched “${query}” as a ${t}${g.matchScore != null ? ` with match score ${g.matchScore.toFixed(2)}` : ""}.`];
  if (evidence !== "strong") explanation.push("This is not a matched door. Confirm or move the marker.");
  return withDigipin({
    source: "tomtom",
    location: { lat: g.lat, lng: g.lon },
    formattedAddress: g.formatted,
    name: t === "POI" ? g.main : null,
    placeId: g.id ? `tt:${g.id}` : null,
    resultType: t.toUpperCase().replace(/ /g, "_"),
    precision: t === "Point Address" ? "Point address: TomTom matched the building's address" : t === "POI" ? "Place: TomTom's point for this business or place" : `${t}: not a specific door`,
    types: [t],
    addressComponents: g.components,
    serviceStatus: null,
    partialMatch: score > 0 && score < 0.8,
    evidence,
    explanation,
  });
}

/** OpenCage: open data; its confidence measures area size, so a house-level match is at most moderate. */
export function fromOpenCage(g: import("@/lib/providers/opencage").OpenCageResult, query: string): LocationResult {
  const isPlace = g.hasHouseNumber || g.type === "building";
  const evidence: Evidence = isPlace ? "moderate" : "weak";
  return withDigipin({
    source: "opencage",
    location: { lat: g.lat, lng: g.lon },
    formattedAddress: g.formatted,
    name: null,
    placeId: null,
    resultType: g.type.toUpperCase(),
    precision: isPlace ? "Building or house number (open data)" : `Area or street: ${g.type.replace("_", " ")}`,
    types: [g.type],
    addressComponents: g.components,
    serviceStatus: null,
    partialMatch: false,
    evidence,
    explanation: [
      `OpenCage matched “${query}” as ${g.type.replace("_", " ")}${g.confidence != null ? ` (confidence ${g.confidence}/10, which describes how small the matched area is, not whether it's right)` : ""}.`,
      "OpenCage uses open data, which often lacks Indian house numbers. Confirm or move the marker.",
    ],
  });
}

/** Nominatim: same OpenStreetMap data and shape as LocationIQ; labelled separately. */
export function fromNominatim(g: import("@/lib/providers/locationiq").LocationIqResult, query: string): LocationResult {
  const r = fromLocationIq(g, query);
  return {
    ...r,
    source: "nominatim",
    placeId: g.placeId ? `osm:${g.placeId}` : null,
    explanation: [`OpenStreetMap Nominatim matched “${query}” as ${g.osmClass}/${g.osmType}. It was asked only because no other service found a match.`, r.explanation[1]],
  };
}

/** Ola Maps: judged by the location type it reports, like any address result, and labelled as Ola's. */
export function fromOla(r: import("@/lib/address").AddressResult, query: string): LocationResult {
  const base = fromAddress(r, "ola_maps", "OK", query);
  const lt = r.geometry.location_type;
  const explanation = [`Ola Maps matched “${query}” with location type ${lt}.`];
  if (base.evidence !== "strong") explanation.push("The point may be a street or area centre rather than a door. Confirm or move the marker.");
  return { ...base, serviceStatus: null, precision: (PRECISION_TEXT[lt] ?? lt).replace("matched", "Ola Maps matched"), explanation };
}
