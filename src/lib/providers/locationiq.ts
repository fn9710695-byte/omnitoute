import "server-only";
// LocationIQ (OpenStreetMap-based), per docs.locationiq.com:
//   GET https://us1.locationiq.com/v1/search?key=&q=&format=json&countrycodes=in&addressdetails=1
//   GET https://us1.locationiq.com/v1/reverse?key=&lat=&lon=&format=json
//   GET https://api.locationiq.com/v1/autocomplete?key=&q=&countrycodes=in
// → arrays (reverse: one object) of { place_id, lat:"string", lon:"string", display_name, class, type,
//     display_place?, display_address?, address: { house_number, road, suburb, city, state, postcode, ... } }
// Errors: { error } with 401 "Invalid key", 404 "Unable to geocode" (no match), 429 "Rate Limited Second/Minute/Day".
// Free plan: 5,000 requests a day, 2 a second; commercial use needs a visible link to LocationIQ.
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";

const TIMEOUT_MS = 8000;

export function locationiqKey(): string | null {
  const k = (process.env.LOCATIONIQ_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return k || null;
}

export interface LocationIqResult {
  lat: number;
  lon: number;
  formatted: string | null;
  main: string | null;
  secondary: string | null;
  osmClass: string;
  osmType: string;
  placeId: string | null;
  hasHouseNumber: boolean;
  components: Array<{ long: string; short: string; types: string[] }>;
}

const PARTS: Array<[string, string]> = [
  ["house_number", "house_number"],
  ["road", "street"],
  ["neighbourhood", "neighbourhood"],
  ["suburb", "sub_locality"],
  ["city", "city"],
  ["county", "county"],
  ["state", "state"],
  ["postcode", "postal_code"],
  ["country", "country"],
];

export function normalizeLocationIq(r: Record<string, any>): LocationIqResult | null {
  const lat = Number(r?.lat);
  const lon = Number(r?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const a = (r.address ?? {}) as Record<string, unknown>;
  const name = typeof r.display_name === "string" ? r.display_name : null;
  return {
    lat,
    lon,
    formatted: name,
    main: r.display_place ?? (name ? name.split(",")[0] : null),
    secondary: r.display_address ?? (name ? name.split(",").slice(1).join(",").trim() : null),
    osmClass: String(r.class ?? r.category ?? "unknown"), // Nominatim's jsonv2 calls it "category"
    osmType: String(r.type ?? "unknown"),
    placeId: r.place_id != null ? String(r.place_id) : null,
    hasHouseNumber: typeof a.house_number === "string" && a.house_number.trim() !== "",
    components: PARTS.flatMap(([k, type]) => (typeof a[k] === "string" && (a[k] as string).trim() ? [{ long: a[k] as string, short: a[k] as string, types: [type] }] : [])),
  };
}

async function call(api: ServiceApi, url: string, params: Record<string, string>): Promise<LocationIqResult[] | null> {
  const key = locationiqKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, key, format: "json", "accept-language": "en" });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${url}?${qs}`, { signal: ctrl.signal, cache: "no-store" });
  } catch (e) {
    const status = (e as Error).name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR";
    throw new ServiceError(api, status, (e as Error).message, null, explainServiceError(api, status));
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text || "null");
  } catch {
    /* not JSON */
  }
  if (res.status === 404) return []; // "Unable to geocode": no match, not a failure
  if (!res.ok) {
    const status = `HTTP_${res.status}`;
    // Never echo the URL: it carries the key.
    const message = typeof body?.error === "string" ? body.error : text.slice(0, 200);
    throw new ServiceError(api, status, message, res.status, explainServiceError(api, status, message));
  }
  const list = Array.isArray(body) ? body : body ? [body] : [];
  return list.map(normalizeLocationIq).filter(Boolean) as LocationIqResult[];
}

function viewbox(bias: { lat: number; lng: number } | null) {
  // Prefer (not restrict to) about 30 km around the rider.
  if (!bias) return {} as Record<string, string>;
  const d = 0.3;
  return { viewbox: `${bias.lng - d},${bias.lat - d},${bias.lng + d},${bias.lat + d}`, bounded: "0" };
}

export function locationiqSearch(text: string, bias: { lat: number; lng: number } | null) {
  return call("locationiq-geocode", "https://us1.locationiq.com/v1/search", {
    q: text.slice(0, 500),
    countrycodes: "in",
    addressdetails: "1",
    limit: "3",
    ...viewbox(bias),
  });
}

export function locationiqReverse(lat: number, lng: number) {
  return call("locationiq-reverse", "https://us1.locationiq.com/v1/reverse", { lat: String(lat), lon: String(lng), addressdetails: "1" });
}

export function locationiqAutocomplete(text: string, bias: { lat: number; lng: number } | null) {
  return call("locationiq-autocomplete", "https://api.locationiq.com/v1/autocomplete", {
    q: text.slice(0, 200),
    countrycodes: "in",
    limit: "6",
    ...viewbox(bias),
  });
}
