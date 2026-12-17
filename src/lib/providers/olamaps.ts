import "server-only";
// Ola Maps (Krutrim), API-key authentication per maps.olakrutrim.com/docs/auth:
//   GET https://api.olamaps.io/places/v1/geocode?address=&language=English&api_key=
//       → { status, geocodingResults: [Google-style result] }
//   GET https://api.olamaps.io/places/v1/reverse-geocode?latlng=lat,lng&api_key=
//       → { status, results: [Google-style result] }
//   GET https://api.olamaps.io/places/v1/autocomplete?input=&location=lat,lng&api_key=
//       → { status, predictions: [{ description, place_id, geometry: { location: { lat, lng } }, structured_formatting, types }] }
// Free allowance: 100,000 requests per API per month (maps.olakrutrim.com/pricing).
// Field names are read defensively: anything missing is left out rather than guessed.
import type { AddressResult } from "@/lib/address";
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";

const BASE = "https://api.olamaps.io/places/v1";
const TIMEOUT_MS = 8000;

export function olaKey(): string | null {
  const k = (process.env.OLA_MAPS_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return k || null;
}

export interface OlaSuggestion {
  id: string;
  main: string;
  secondary: string;
  location: { lat: number; lng: number } | null;
  type: string;
}

const n = (v: unknown) => {
  const x = typeof v === "string" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
};

/** Ola results follow a Google-style shape; keep only ones with a real point. */
export function normalizeOla(r: Record<string, any>): AddressResult | null {
  const loc = r?.geometry?.location ?? {};
  const lat = n(loc.lat);
  const lng = n(loc.lng ?? loc.lon);
  if (lat == null || lng == null) return null;
  const lt = String(r.geometry?.location_type ?? "APPROXIMATE").toUpperCase();
  return {
    formatted_address: r.formatted_address ?? r.name ?? "",
    place_id: r.place_id ?? "",
    types: Array.isArray(r.types) ? r.types : [],
    geometry: { location: { lat, lng }, location_type: (["ROOFTOP", "RANGE_INTERPOLATED", "GEOMETRIC_CENTER"].includes(lt) ? lt : "APPROXIMATE") as AddressResult["geometry"]["location_type"] },
    address_components: Array.isArray(r.address_components)
      ? r.address_components.map((c: any) => ({ long_name: String(c.long_name ?? ""), short_name: String(c.short_name ?? c.long_name ?? ""), types: Array.isArray(c.types) ? c.types : [] }))
      : [],
  } as AddressResult;
}

async function call(api: ServiceApi, path: string, params: Record<string, string>): Promise<any | null> {
  const key = olaKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, api_key: key });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}?${qs}`, { signal: ctrl.signal, cache: "no-store", headers: { "X-Request-Id": crypto.randomUUID() } });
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
    const message = String(body?.message ?? body?.error_message ?? body?.error ?? text.slice(0, 200));
    throw new ServiceError(api, status, message, res.status, explainServiceError(api, status, message));
  }
  return body ?? {};
}

export async function olaGeocode(address: string, bias: { lat: number; lng: number } | null): Promise<AddressResult[] | null> {
  const p: Record<string, string> = { address: address.slice(0, 500), language: "English" };
  if (bias) p.bounds = `${bias.lat - 0.3},${bias.lng - 0.3}|${bias.lat + 0.3},${bias.lng + 0.3}`;
  const j = await call("ola-geocode", "geocode", p);
  if (!j) return null;
  return ((j.geocodingResults ?? j.results ?? []) as any[]).map(normalizeOla).filter(Boolean).slice(0, 3) as AddressResult[];
}

export async function olaReverse(lat: number, lng: number): Promise<{ status: string; results: AddressResult[] } | null> {
  const j = await call("ola-reverse", "reverse-geocode", { latlng: `${lat},${lng}` });
  if (!j) return null;
  const results = ((j.results ?? []) as any[]).map(normalizeOla).filter(Boolean) as AddressResult[];
  return { status: results.length ? "OK" : "ZERO_RESULTS", results } as import("@/lib/address").AddressOutcome;
}

export async function olaAutocomplete(input: string, bias: { lat: number; lng: number } | null): Promise<OlaSuggestion[] | null> {
  const p: Record<string, string> = { input: input.slice(0, 200) };
  if (bias) p.location = `${bias.lat},${bias.lng}`;
  const j = await call("ola-autocomplete", "autocomplete", p);
  if (!j) return null;
  return ((j.predictions ?? []) as any[]).slice(0, 6).map((s, i) => {
    const lat = n(s?.geometry?.location?.lat);
    const lng = n(s?.geometry?.location?.lng);
    const desc = String(s?.description ?? "");
    return {
      id: String(s?.place_id ?? i),
      main: String(s?.structured_formatting?.main_text ?? desc.split(",")[0] ?? ""),
      secondary: String(s?.structured_formatting?.secondary_text ?? desc.split(",").slice(1).join(",").trim()),
      location: lat != null && lng != null ? { lat, lng } : null,
      type: Array.isArray(s?.types) && s.types.length ? String(s.types[0]) : "place",
    };
  });
}
