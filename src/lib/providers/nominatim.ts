import "server-only";
// OpenStreetMap Nominatim public server (nominatim.openstreetmap.org). No key, but strict rules
// (operations.osmfoundation.org/policies/nominatim):
//   - at most 1 request per second for the whole app; heavy use is not allowed;
//   - a User-Agent that identifies the app; OpenStreetMap attribution shown;
//   - cache results; no autocomplete / search-as-you-type; no systematic or bulk queries;
//   - must be switchable off without a software update (NOMINATIM_ENABLED); access can be withdrawn.
// So this app uses it only when it is switched on, only as a last resort when no other service
// found anything, never for suggestions, one request at a time, with a cache.
import { ServiceError, explainServiceError, type ServiceApi } from "@/lib/errors";
import { normalizeLocationIq, type LocationIqResult } from "@/lib/providers/locationiq";

const BASE = "https://nominatim.openstreetmap.org";
const TIMEOUT_MS = 8000;
const MIN_GAP_MS = 1100;

export function nominatimEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test((process.env.NOMINATIM_ENABLED ?? "").trim());
}

function userAgent() {
  const site = (process.env.NOMINATIM_CONTACT ?? "").trim().slice(0, 120);
  return `OMNI-GeoLocator/1.0${site ? ` (${site})` : " (rider address lookup)"}`;
}

// One request at a time, at least 1.1 s apart, for this server process.
let queue: Promise<unknown> = Promise.resolve();
let last = 0;
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = last + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      last = Date.now();
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

const cache = new Map<string, { at: number; value: LocationIqResult[] }>();
const CACHE_MS = 24 * 60 * 60 * 1000;
export function _clearNominatimForTests() {
  cache.clear();
  last = 0;
}

async function call(api: ServiceApi, path: string, params: Record<string, string>): Promise<LocationIqResult[] | null> {
  if (!nominatimEnabled()) return null;
  const qs = new URLSearchParams({ ...params, format: "jsonv2", addressdetails: "1", "accept-language": "en" });
  const url = `${BASE}/${path}?${qs}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  return throttled(async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, { signal: ctrl.signal, cache: "no-store", headers: { "User-Agent": userAgent() } });
    } catch (e) {
      const status = (e as Error).name === "AbortError" ? "TIMEOUT" : "NETWORK_ERROR";
      throw new ServiceError(api, status, (e as Error).message, null, explainServiceError(api, status));
    } finally {
      clearTimeout(t);
    }
    const text = await res.text();
    if (!res.ok) {
      const status = `HTTP_${res.status}`;
      throw new ServiceError(api, status, text.slice(0, 200), res.status, explainServiceError(api, status, text.slice(0, 200)));
    }
    let body: any = null;
    try {
      body = JSON.parse(text || "null");
    } catch {
      /* not JSON */
    }
    const list = Array.isArray(body) ? body : body && !body.error ? [body] : [];
    const value = list.map(normalizeLocationIq).filter(Boolean) as LocationIqResult[];
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(url, { at: Date.now(), value });
    return value;
  });
}

export function nominatimSearch(text: string) {
  return call("nominatim-geocode", "search", { q: text.slice(0, 300), countrycodes: "in", limit: "2" });
}

export function nominatimReverse(lat: number, lng: number) {
  return call("nominatim-reverse", "reverse", { lat: String(lat), lon: String(lng) });
}
