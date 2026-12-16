import "server-only";
// Geoapify (OpenStreetMap-based), per apidocs.geoapify.com OpenAPI specs:
//   GET https://api.geoapify.com/v1/geocode/search?text=&filter=countrycode:in&bias=proximity:lon,lat&format=json&apiKey=
//   GET https://api.geoapify.com/v1/geocode/reverse?lat=&lon=&format=json&apiKey=
//   GET https://api.geoapify.com/v1/geocode/autocomplete?text=&filter=countrycode:in&format=json&apiKey=
// → { results: [{ lat, lon, formatted, address_line1, address_line2, result_type, place_id,
//      housenumber, street, suburb, city, postcode, state, country_code,
//      rank: { confidence, confidence_city_level, confidence_street_level, confidence_building_level, match_type } }] }
// Free plan: 3,000 credits/day; production use on the free plan needs a visible "Powered by Geoapify" link.
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";

const BASE = "https://api.geoapify.com/v1/geocode";
const TIMEOUT_MS = 8000;

export function geoapifyKey(): string | null {
  const k = (process.env.GEOAPIFY_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return k || null;
}

export interface GeoapifyResult {
  lat: number;
  lon: number;
  formatted: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  resultType: string;
  placeId: string | null;
  confidence: number | null;
  confidenceBuilding: number | null;
  confidenceStreet: number | null;
  matchType: string | null;
  components: Array<{ long: string; short: string; types: string[] }>;
}

const PARTS: Array<[string, string]> = [
  ["housenumber", "house_number"],
  ["street", "street"],
  ["suburb", "sub_locality"],
  ["district", "district"],
  ["city", "city"],
  ["county", "county"],
  ["state", "state"],
  ["postcode", "postal_code"],
  ["country", "country"],
];

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function normalizeGeoapify(r: Record<string, any>): GeoapifyResult | null {
  if (typeof r.lat !== "number" || typeof r.lon !== "number") return null;
  return {
    lat: r.lat,
    lon: r.lon,
    formatted: r.formatted ?? null,
    addressLine1: r.address_line1 ?? null,
    addressLine2: r.address_line2 ?? null,
    resultType: r.result_type ?? "unknown",
    placeId: r.place_id ?? null,
    confidence: num(r.rank?.confidence),
    confidenceBuilding: num(r.rank?.confidence_building_level),
    confidenceStreet: num(r.rank?.confidence_street_level),
    matchType: r.rank?.match_type ?? null,
    components: PARTS.flatMap(([k, type]) => (typeof r[k] === "string" && r[k].trim() ? [{ long: r[k], short: r[k], types: [type] }] : [])),
  };
}

async function call(api: ServiceApi, path: string, params: Record<string, string>): Promise<GeoapifyResult[] | null> {
  const key = geoapifyKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, format: "json", lang: "en", apiKey: key });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}?${qs}`, { signal: ctrl.signal, cache: "no-store" });
  } catch (e) {
    const status = (e as Error).name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR";
    throw new ServiceError(api, status, (e as Error).message, null, explainServiceError(api, status));
  } finally {
    clearTimeout(t);
  }
  const text = await res.text();
  if (!res.ok) {
    const status = `HTTP_${res.status}`;
    // Never echo the URL: it carries the key.
    let message = text.slice(0, 200);
    try {
      message = JSON.parse(text).message ?? message;
    } catch {
      /* not JSON */
    }
    throw new ServiceError(api, status, message, res.status, explainServiceError(api, status, message));
  }
  const j = JSON.parse(text || "{}");
  return (j.results ?? []).map(normalizeGeoapify).filter(Boolean) as GeoapifyResult[];
}

export function geoapifySearch(text: string, bias: { lat: number; lng: number } | null) {
  const p: Record<string, string> = { text: text.slice(0, 500), filter: "countrycode:in", limit: "3" };
  if (bias) p.bias = `proximity:${bias.lng},${bias.lat}`;
  return call("geoapify-geocode", "search", p);
}

export function geoapifyReverse(lat: number, lng: number) {
  return call("geoapify-reverse", "reverse", { lat: String(lat), lon: String(lng), limit: "1" });
}

export function geoapifyAutocomplete(text: string, bias: { lat: number; lng: number } | null) {
  const p: Record<string, string> = { text: text.slice(0, 200), filter: "countrycode:in", limit: "6" };
  if (bias) p.bias = `proximity:${bias.lng},${bias.lat}`;
  return call("geoapify-autocomplete", "autocomplete", p);
}
