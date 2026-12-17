import { NextResponse } from "next/server";
import { API_LABEL, ServiceError, type ServiceApi } from "@/lib/errors";
import { limited } from "@/lib/server/http";
import { aiConfig } from "@/lib/ai/llm";
import { understandAddress } from "@/lib/ai/address";
import { geoapifyAutocomplete, geoapifyKey, geoapifyReverse, geoapifySearch } from "@/lib/providers/geoapify";
import { locationiqAutocomplete, locationiqKey, locationiqReverse, locationiqSearch } from "@/lib/providers/locationiq";
import { nominatimEnabled, nominatimSearch } from "@/lib/providers/nominatim";
import { olaAutocomplete, olaGeocode, olaKey, olaReverse } from "@/lib/providers/olamaps";
import { opencageGeocode, opencageKey } from "@/lib/providers/opencage";
import { tomtomAutocomplete, tomtomGeocode, tomtomKey, tomtomReverse } from "@/lib/providers/tomtom";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Check {
  api: ServiceApi;
  label: string;
  ok: boolean;
  status: string;
  httpStatus: number | null;
  message: string;
  hint: string;
  ms: number;
}

async function check(api: ServiceApi, fn: () => Promise<string>): Promise<Check> {
  const t0 = Date.now();
  try {
    const status = await fn();
    return { api, label: API_LABEL[api], ok: status === "OK", status, httpStatus: 200, message: "", hint: status === "OK" ? "Working." : "Answered, but found nothing for the test address.", ms: Date.now() - t0 };
  } catch (e) {
    if (e instanceof ServiceError) {
      return { api, label: API_LABEL[api], ok: false, status: e.status, httpStatus: e.httpStatus, message: e.serviceMessage, hint: e.hint, ms: Date.now() - t0 };
    }
    return { api, label: API_LABEL[api], ok: false, status: "SERVER_ERROR", httpStatus: null, message: (e as Error).message, hint: "Unexpected server error.", ms: Date.now() - t0 };
  }
}

/** Shows only whether a key is set and its last 4 characters, never the key. */
function keyHint(k: string | null) {
  return k ? { length: k.length, endsWith: k.slice(-4) } : null;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ADDRESS = "MG Road, Bengaluru 560001";
const POINT = [12.9756, 77.6066] as const;

export async function GET(req: Request) {
  const tooMany = limited(req, "diagnostics", 6);
  if (tooMany) return tooMany;
  const ai = aiConfig();
  const ol = olaKey();
  const ga = geoapifyKey();
  const lq = locationiqKey();
  const tt = tomtomKey();
  const oc = opencageKey();
  const nom = nominatimEnabled();
  const jobs: Array<Promise<Check | Check[]>> = [];
  if (ai) jobs.push(check("ai", async () => ((await understandAddress("12E 4th cross 4th main old gurappanpalya btm 1st stage blr 560029")).queries.length ? "OK" : "ZERO_RESULTS")));
  if (ol) {
    jobs.push(
      check("ola-geocode", async () => ((await olaGeocode(ADDRESS, null))?.length ? "OK" : "ZERO_RESULTS")),
      check("ola-reverse", async () => ((await olaReverse(...POINT))?.results.length ? "OK" : "ZERO_RESULTS")),
      check("ola-autocomplete", async () => ((await olaAutocomplete("Koramangala", null))?.length ? "OK" : "ZERO_RESULTS")),
    );
  }
  if (ga) {
    jobs.push(
      check("geoapify-geocode", async () => ((await geoapifySearch(ADDRESS, null))?.length ? "OK" : "ZERO_RESULTS")),
      check("geoapify-reverse", async () => ((await geoapifyReverse(...POINT))?.length ? "OK" : "ZERO_RESULTS")),
      check("geoapify-autocomplete", async () => ((await geoapifyAutocomplete("Koramangala", null))?.length ? "OK" : "ZERO_RESULTS")),
    );
  }
  if (tt) {
    jobs.push(
      check("tomtom-geocode", async () => ((await tomtomGeocode(ADDRESS, null))?.length ? "OK" : "ZERO_RESULTS")),
      check("tomtom-reverse", async () => ((await tomtomReverse(...POINT))?.length ? "OK" : "ZERO_RESULTS")),
      check("tomtom-autocomplete", async () => ((await tomtomAutocomplete("Koramangala", null))?.length ? "OK" : "ZERO_RESULTS")),
    );
  }
  // LocationIQ's free plan allows 2 requests a second: these run one after another.
  if (lq) {
    jobs.push(
      (async () => {
        const out: Check[] = [];
        out.push(await check("locationiq-geocode", async () => ((await locationiqSearch(ADDRESS, null))?.length ? "OK" : "ZERO_RESULTS")));
        await pause(600);
        out.push(await check("locationiq-reverse", async () => ((await locationiqReverse(...POINT))?.length ? "OK" : "ZERO_RESULTS")));
        await pause(600);
        out.push(await check("locationiq-autocomplete", async () => ((await locationiqAutocomplete("Koramangala", null))?.length ? "OK" : "ZERO_RESULTS")));
        return out;
      })(),
    );
  }
  // OpenCage's trial and Nominatim's server each allow 1 request a second: one check each.
  if (oc) jobs.push(check("opencage-geocode", async () => ((await opencageGeocode(ADDRESS, null))?.length ? "OK" : "ZERO_RESULTS")));
  if (nom) jobs.push(check("nominatim-geocode", async () => ((await nominatimSearch("MG Road, Bengaluru"))?.length ? "OK" : "ZERO_RESULTS")));

  const checks = (await Promise.all(jobs)).flat();
  return NextResponse.json({
    ai: ai ? { provider: ai.label, model: ai.model, key: keyHint(ai.key) } : null,
    ola: keyHint(ol),
    geoapify: keyHint(ga),
    locationiq: keyHint(lq),
    tomtom: keyHint(tt),
    opencage: keyHint(oc),
    nominatim: nom,
    checks,
    checkedAt: new Date().toISOString(),
  });
}
