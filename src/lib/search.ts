import "server-only";
import { haversineM, type LatLng } from "@/lib/geo/basics";
import { ServiceError } from "@/lib/errors";
import { geoapifyKey, geoapifySearch } from "@/lib/providers/geoapify";
import { locationiqKey, locationiqSearch } from "@/lib/providers/locationiq";
import { nominatimEnabled, nominatimSearch } from "@/lib/providers/nominatim";
import { olaGeocode, olaKey } from "@/lib/providers/olamaps";
import { opencageGeocode, opencageKey } from "@/lib/providers/opencage";
import { tomtomGeocode, tomtomKey } from "@/lib/providers/tomtom";
import { fromGeoapify, fromLocationIq, fromNominatim, fromOla, fromOpenCage, fromTomTom, type LocationResult } from "@/lib/result";

export type ApiErr = ReturnType<ServiceError["toJSON"]>;

export interface SearchOutcome {
  candidates: LocationResult[];
  errors: ApiErr[];
  /** Plain-language notes, e.g. why a match was not placed. */
  notes: string[];
  steps: string[];
  /** Which services were asked. */
  asked: string[];
}

export function configuredServices() {
  return {
    ola: !!olaKey(),
    geoapify: !!geoapifyKey(),
    locationiq: !!locationiqKey(),
    tomtom: !!tomtomKey(),
    opencage: !!opencageKey(),
    nominatim: nominatimEnabled(),
  };
}

/**
 * Ask every configured keyed service in parallel (Ola Maps, TomTom, LocationIQ, OpenCage, Geoapify);
 * Nominatim only if none found anything. Every answer is kept separately with its own
 * evidence. Nothing is averaged, and agreement is never treated as proof.
 */
export async function searchAll(query: string, bias: LatLng | null, _placeName: string | null = null): Promise<SearchOutcome> {
  const svc = configuredServices();
  const errors: ApiErr[] = [];
  const notes: string[] = [];
  const steps: string[] = [];
  const candidates: LocationResult[] = [];
  const asked: string[] = [];
  const keep = (e: unknown) => {
    if (e instanceof ServiceError) errors.push(e.toJSON());
    else throw e;
  };

  const jobs: Array<Promise<void>> = [];
  if (svc.ola) {
    asked.push("Ola Maps");
    jobs.push(
      olaGeocode(query, bias).then(
        (list) => {
          const rs = list ?? [];
          steps.push(`Ola Maps returned ${rs.length} match(es).`);
          for (const r of rs) candidates.push(fromOla(r, query));
        },
        keep,
      ),
    );
  }
  if (svc.locationiq) {
    asked.push("LocationIQ");
    jobs.push(
      locationiqSearch(query, bias).then(
        (list) => {
          const rs = list ?? [];
          steps.push(`LocationIQ returned ${rs.length} match(es).`);
          for (const g of rs) candidates.push(fromLocationIq(g, query));
        },
        keep,
      ),
    );
  }
  if (svc.tomtom) {
    asked.push("TomTom");
    jobs.push(
      tomtomGeocode(query, bias).then(
        (list) => {
          const rs = list ?? [];
          steps.push(`TomTom returned ${rs.length} match(es).`);
          for (const g of rs) candidates.push(fromTomTom(g, query));
        },
        keep,
      ),
    );
  }
  if (svc.opencage) {
    asked.push("OpenCage");
    jobs.push(
      opencageGeocode(query, bias).then(
        (list) => {
          const rs = list ?? [];
          steps.push(`OpenCage returned ${rs.length} match(es).`);
          for (const g of rs) candidates.push(fromOpenCage(g, query));
        },
        keep,
      ),
    );
  }
  if (svc.geoapify) {
    asked.push("Geoapify");
    jobs.push(
      geoapifySearch(query, bias).then(
        (list) => {
          const rs = list ?? [];
          steps.push(`Geoapify returned ${rs.length} match(es).`);
          for (const g of rs) candidates.push(fromGeoapify(g, query));
        },
        keep,
      ),
    );
  }
  await Promise.all(jobs);
  // Nominatim's public server allows only light use, so it is asked only when nothing else found a match.
  if (svc.nominatim && !candidates.length) {
    asked.push("OpenStreetMap Nominatim");
    try {
      const rs = (await nominatimSearch(query)) ?? [];
      steps.push(`OpenStreetMap Nominatim returned ${rs.length} match(es).`);
      for (const g of rs) candidates.push(fromNominatim(g, query));
    } catch (e) {
      keep(e);
    }
  }
  if (!asked.length) {
    errors.push(
      new ServiceError(
        "geocoding",
        "MISSING_KEY",
        "No geocoding service is configured",
        null,
        "Add at least one of OLA_MAPS_API_KEY, LOCATIONIQ_API_KEY, GEOAPIFY_API_KEY, TOMTOM_API_KEY or OPENCAGE_API_KEY (or NOMINATIM_ENABLED=1) in Render → Environment, then redeploy.",
      ).toJSON(),
    );
  }
  return { candidates: rankCandidates(candidates), errors, notes, steps, asked };
}

const EVIDENCE_RANK = { strong: 0, moderate: 1, weak: 2 } as const;
const SOURCE_RANK: Record<string, number> = {
  ola_maps: 0, // built on Indian address and place data
  tomtom: 1, // point addresses for many Indian cities
  geoapify: 2,
  locationiq: 3,
  opencage: 4,
  nominatim: 5,
};

/**
 * Order by each result's own evidence, then by service. Near-duplicates (same id or
 * within 15 m) are folded into the better one; no coordinates are ever averaged.
 */
export function rankCandidates(cands: LocationResult[]): LocationResult[] {
  const sorted = [...cands].sort(
    (a, b) =>
      EVIDENCE_RANK[a.evidence] - EVIDENCE_RANK[b.evidence] ||
      (a.partialMatch ? 1 : 0) - (b.partialMatch ? 1 : 0) ||
      (SOURCE_RANK[a.source] ?? 9) - (SOURCE_RANK[b.source] ?? 9),
  );
  const out: LocationResult[] = [];
  for (const c of sorted) {
    if (out.some((o) => (o.placeId && o.placeId === c.placeId) || (o.source === c.source && haversineM(o.location, c.location) < 15))) continue;
    out.push(c);
  }
  return out;
}
