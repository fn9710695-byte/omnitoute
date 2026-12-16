import "server-only";
// TomTom Search API (developer.tomtom.com):
//   GET https://api.tomtom.com/search/2/geocode/{query}.json?key=&countrySet=IN&lat=&lon=&limit=
//       → { results: [{ id, type: "Point Address"|"Street"|"Geography"|..., matchConfidence: { score 0..1 },
//            position: { lat, lon }, address: { freeformAddress, streetNumber, streetName, municipalitySubdivision,
//            municipality, countrySubdivision, postalCode, country } }] }
//   GET https://api.tomtom.com/search/2/reverseGeocode/{lat},{lon}.json?key=&radius=
//       → { addresses: [{ address: {...}, position: "lat,lon" }] }
//   GET https://api.tomtom.com/search/2/search/{query}.json?key=&typeahead=true&countrySet=IN  (fuzzy search, for suggestions)
// Free: 20,000 geocoding and 20,000 reverse geocoding requests a month (per TomTom's developer pricing).
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";

const BASE = "https://api.tomtom.com/search/2";
const TIMEOUT_MS = 8000;

export function tomtomKey(): string | null {
  const k = (process.env.TOMTOM_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return k || null;
}

export interface TomTomResult {
  lat: number;
  lon: number;
  formatted: string | null;
  main: string | null;
  secondary: string | null;
  type: string;
  matchScore: number | null;
  id: string | null;
  components: Array<{ long: string; short: string; types: string[] }>;
}

const PARTS: Array<[string, string]> = [
  ["streetNumber", "house_number"],
  ["streetName", "street"],
  ["municipalitySubdivision", "sub_locality"],
  ["municipality", "city"],
  ["countrySubdivision", "state"],
  ["postalCode", "postal_code"],
  ["country", "country"],
];

export function normalizeTomTom(r: Record<string, any>): TomTomResult | null {
  let lat: number | null = null;
  let lon: number | null = null;
  if (typeof r?.position === "string") {
    const [a, b] = r.position.split(",").map(Number);
    lat = a;
    lon = b;
  } else if (r?.position) {
    lat = Number(r.position.lat);
    lon = Number(r.position.lon);
  }
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const a = (r.address ?? {}) as Record<string, unknown>;
  const name = typeof r.poi?.name === "string" ? r.poi.name : null;
  const free = typeof a.freeformAddress === "string" ? a.freeformAddress : null;
  return {
    lat,
    lon,
    formatted: name && free ? `${name}, ${free}` : free ?? name,
    main: name ?? (free ? free.split(",")[0] : null),
    secondary: name ? free : free ? free.split(",").slice(1).join(",").trim() : null,
    type: String(r.type ?? (r.address ? "Address" : "unknown")),
    matchScore: typeof r.matchConfidence?.score === "number" ? r.matchConfidence.score : null,
    id: r.id != null ? String(r.id) : null,
    components: PARTS.flatMap(([k, type]) => (typeof a[k] === "string" && (a[k] as string).trim() ? [{ long: a[k] as string, short: a[k] as string, types: [type] }] : [])),
  };
}

async function call(api: ServiceApi, path: string, params: Record<string, string>): Promise<any | null> {
  const key = tomtomKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, key, language: "en-GB" });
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
  let body: any = null;
  try {
    body = JSON.parse(text || "null");
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    const status = `HTTP_${res.status}`;
    // Never echo the URL: it carries the key.
    const message = String(body?.errorText ?? body?.detailedError?.message ?? body?.error?.description ?? text.slice(0, 200));
    throw new ServiceError(api, status, message, res.status, explainServiceError(api, status, message));
  }
  return body ?? {};
}

const bias = (b: { lat: number; lng: number } | null): Record<string, string> => (b ? { lat: String(b.lat), lon: String(b.lng) } : {});

export async function tomtomGeocode(text: string, b: { lat: number; lng: number } | null): Promise<TomTomResult[] | null> {
  const j = await call("tomtom-geocode", `geocode/${encodeURIComponent(text.slice(0, 400))}.json`, { countrySet: "IN", limit: "3", ...bias(b) });
  return j ? ((j.results ?? []) as any[]).map(normalizeTomTom).filter(Boolean) as TomTomResult[] : null;
}

export async function tomtomReverse(lat: number, lng: number): Promise<TomTomResult[] | null> {
  const j = await call("tomtom-reverse", `reverseGeocode/${lat},${lng}.json`, { radius: "100" });
  return j ? ((j.addresses ?? []) as any[]).map(normalizeTomTom).filter(Boolean) as TomTomResult[] : null;
}

export async function tomtomAutocomplete(text: string, b: { lat: number; lng: number } | null): Promise<TomTomResult[] | null> {
  const j = await call("tomtom-autocomplete", `search/${encodeURIComponent(text.slice(0, 200))}.json`, { typeahead: "true", countrySet: "IN", limit: "6", ...bias(b) });
  return j ? ((j.results ?? []) as any[]).map(normalizeTomTom).filter(Boolean) as TomTomResult[] : null;
}
