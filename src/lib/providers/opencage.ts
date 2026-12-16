import "server-only";
// OpenCage Geocoding API (opencagedata.com/api):
//   GET https://api.opencagedata.com/geocode/v1/json?q=&key=&countrycode=in&limit=&no_annotations=1[&proximity=lat,lng]
//   reverse: same endpoint with q="lat+lng"
//   → { status: { code, message }, results: [{ geometry: { lat, lng }, formatted, confidence (0–10),
//        components: { _type, house_number, road, suburb, city, state, postcode, country } }] }
// confidence describes the size of the matched area, not correctness, so it is shown but never treated as proof.
// Errors: 401/403 key, 402 daily quota used up, 429 rate (free trial: 2,500 a day, 1 a second, testing only).
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";

const URL_BASE = "https://api.opencagedata.com/geocode/v1/json";
const TIMEOUT_MS = 8000;

export function opencageKey(): string | null {
  const k = (process.env.OPENCAGE_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return k || null;
}

export interface OpenCageResult {
  lat: number;
  lon: number;
  formatted: string | null;
  type: string;
  confidence: number | null;
  hasHouseNumber: boolean;
  components: Array<{ long: string; short: string; types: string[] }>;
}

const PARTS: Array<[string, string]> = [
  ["house_number", "house_number"],
  ["road", "street"],
  ["neighbourhood", "neighbourhood"],
  ["suburb", "sub_locality"],
  ["city", "city"],
  ["state_district", "district"],
  ["state", "state"],
  ["postcode", "postal_code"],
  ["country", "country"],
];

export function normalizeOpenCage(r: Record<string, any>): OpenCageResult | null {
  const lat = Number(r?.geometry?.lat);
  const lon = Number(r?.geometry?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const c = (r.components ?? {}) as Record<string, unknown>;
  return {
    lat,
    lon,
    formatted: typeof r.formatted === "string" ? r.formatted : null,
    type: String(c._type ?? "unknown"),
    confidence: typeof r.confidence === "number" ? r.confidence : null,
    hasHouseNumber: typeof c.house_number === "string" && c.house_number.trim() !== "",
    components: PARTS.flatMap(([k, type]) => (typeof c[k] === "string" && (c[k] as string).trim() ? [{ long: c[k] as string, short: c[k] as string, types: [type] }] : [])),
  };
}

async function call(api: ServiceApi, params: Record<string, string>): Promise<OpenCageResult[] | null> {
  const key = opencageKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, key, no_annotations: "1", language: "en" });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}?${qs}`, { signal: ctrl.signal, cache: "no-store" });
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
    const message = String(body?.status?.message ?? text.slice(0, 200));
    throw new ServiceError(api, status, message, res.status, explainServiceError(api, status, message));
  }
  return ((body?.results ?? []) as any[]).map(normalizeOpenCage).filter(Boolean) as OpenCageResult[];
}

export function opencageGeocode(text: string, bias: { lat: number; lng: number } | null) {
  const p: Record<string, string> = { q: text.slice(0, 500), countrycode: "in", limit: "3" };
  if (bias) p.proximity = `${bias.lat},${bias.lng}`;
  return call("opencage-geocode", p);
}

export function opencageReverse(lat: number, lng: number) {
  return call("opencage-reverse", { q: `${lat}+${lng}`, limit: "1" });
}
