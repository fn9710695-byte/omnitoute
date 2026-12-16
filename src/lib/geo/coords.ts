// Deterministic coordinate extraction from text read off a screenshot
// (or typed by a rider). The AI model only transcribes what it sees; this
// module decides whether those characters really are coordinates.

import { INDIA_CENTER, isValidLatLng, type LatLng } from "./basics";
import * as plus from "./pluscode";


export type CoordinateFormat =
  | "decimal"
  | "dms"
  | "maps_url_pin" // !3d..!4d.. : the exact dropped pin in a Google Maps URL
  | "maps_url_query" // q= / query= / ll= / destination=
  | "maps_url_viewport" // @lat,lng,zoom : map centre, NOT necessarily the pin
  | "plus_code";

export interface ParsedCoordinate {
  location: LatLng;
  format: CoordinateFormat;
  sourceText: string;
  /** Uncertainty caused only by how many digits are shown (rounding), in metres. */
  roundingErrorM: number;
}

const M_PER_DEG = 111_320;

function decimalsOf(n: string): number {
  const i = n.indexOf(".");
  return i < 0 ? 0 : n.length - i - 1;
}

/** Half the grid spacing implied by the number of decimals shown. */
function roundingFromDecimals(latStr: string, lngStr: string): number {
  const d = Math.min(decimalsOf(latStr), decimalsOf(lngStr));
  return Math.round((M_PER_DEG * Math.pow(10, -d) * Math.SQRT2) / 2);
}

/** India sits at lat 6-37, lng 68-98. Use that to fix swapped "lng, lat" pairs. */
function orientForIndia(a: number, b: number): LatLng {
  const looksLat = (v: number) => v >= 6 && v <= 37.5;
  const looksLng = (v: number) => v >= 68 && v <= 98;
  if (looksLng(a) && looksLat(b)) return { lat: b, lng: a };
  return { lat: a, lng: b };
}

function push(out: ParsedCoordinate[], p: ParsedCoordinate) {
  if (!isValidLatLng(p.location)) return;
  const dup = out.find(
    (o) =>
      Math.abs(o.location.lat - p.location.lat) < 1e-6 &&
      Math.abs(o.location.lng - p.location.lng) < 1e-6,
  );
  if (!dup) out.push(p);
  else if (FORMAT_RANK[p.format] < FORMAT_RANK[dup.format]) Object.assign(dup, p);
}

const FORMAT_RANK: Record<CoordinateFormat, number> = {
  maps_url_pin: 0,
  plus_code: 1,
  dms: 2,
  decimal: 3,
  maps_url_query: 4,
  maps_url_viewport: 5,
};

export function parseCoordinates(text: string, reference: LatLng = INDIA_CENTER): ParsedCoordinate[] {
  const out: ParsedCoordinate[] = [];
  if (!text) return out;
  // OCR-friendly clean-up: unicode primes, commas used as decimal points are NOT handled
  // (ambiguous with separators), so we only normalise symbols.
  const t = text
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″“”]/g, '"')
    .replace(/º|˚/g, "°")
    .replace(/ /g, " ");

  // 1. Google Maps URL pin: ...!3d12.9352!4d77.6245
  for (const m of t.matchAll(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/g)) {
    push(out, {
      location: { lat: +m[1], lng: +m[2] },
      format: "maps_url_pin",
      sourceText: m[0],
      roundingErrorM: roundingFromDecimals(m[1], m[2]),
    });
  }
  // 2. q= / query= / ll= / destination= / daddr=
  for (const m of t.matchAll(
    /[?&](?:q|query|ll|destination|daddr|center)=(?:loc:)?(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/gi,
  )) {
    push(out, {
      location: { lat: +m[1], lng: +m[2] },
      format: "maps_url_query",
      sourceText: m[0].slice(1),
      roundingErrorM: roundingFromDecimals(m[1], m[2]),
    });
  }
  // 3. @lat,lng,zoom (viewport centre)
  for (const m of t.matchAll(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+),\d+(?:\.\d+)?[zm]/g)) {
    push(out, {
      location: { lat: +m[1], lng: +m[2] },
      format: "maps_url_viewport",
      sourceText: m[0],
      roundingErrorM: roundingFromDecimals(m[1], m[2]),
    });
  }

  // 4. DMS: 12°56'06.8"N 77°37'28.2"E  (seconds optional)
  const dms =
    /(\d{1,3})\s*°\s*(\d{1,2})\s*'\s*(?:(\d{1,2}(?:\.\d+)?)\s*"?)?\s*([NS])[\s,;]*(\d{1,3})\s*°\s*(\d{1,2})\s*'\s*(?:(\d{1,2}(?:\.\d+)?)\s*"?)?\s*([EW])/gi;
  for (const m of t.matchAll(dms)) {
    const toDec = (d: string, mi: string, s: string | undefined, hemi: string) =>
      (+d + +mi / 60 + (s ? +s / 3600 : 0)) * (/[SW]/i.test(hemi) ? -1 : 1);
    const secDecimals = Math.min(decimalsOf(m[3] ?? ""), decimalsOf(m[7] ?? ""));
    const stepDeg = m[3] && m[7] ? Math.pow(10, -secDecimals) / 3600 : 1 / 60;
    push(out, {
      location: { lat: toDec(m[1], m[2], m[3], m[4]), lng: toDec(m[5], m[6], m[7], m[8]) },
      format: "dms",
      sourceText: m[0].trim(),
      roundingErrorM: Math.round((M_PER_DEG * stepDeg * Math.SQRT2) / 2),
    });
  }

  // 5. Decimal degrees, many label styles:
  //    "12.935215, 77.624512" | "Lat 12.935215° Long 77.624512°" | "12.9352°N 77.6245°E"
  //    | "Latitude: 12.93 Longitude: 77.62"
  const dec =
    /(?:lat(?:itude)?\s*[:=]?\s*)?(-?\d{1,3}\.\d{2,})\s*°?\s*([NS])?\s*[,;/|\s]\s*(?:l(?:on|ng|ong)(?:gitude)?\s*[:=]?\s*)?(-?\d{1,3}\.\d{2,})\s*°?\s*([EW])?/gi;
  for (const m of t.matchAll(dec)) {
    // Skip pieces already consumed by URL patterns.
    const before = t.slice(Math.max(0, m.index! - 4), m.index!);
    if (/[@=d]$/.test(before) || /!3d|!4d/.test(m[0])) continue;
    let a = +m[1];
    let b = +m[3];
    if (m[2] && /S/i.test(m[2])) a = -Math.abs(a);
    if (m[4] && /W/i.test(m[4])) b = -Math.abs(b);
    const loc = m[2] || m[4] ? { lat: a, lng: b } : orientForIndia(a, b);
    push(out, {
      location: loc,
      format: "decimal",
      sourceText: m[0].trim(),
      roundingErrorM: roundingFromDecimals(m[1], m[3]),
    });
  }

  // 6. Plus codes, full ("7J4VWHHF+2X") or short ("WHHF+2X", recovered near the reference).
  for (const m of t.matchAll(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{0,3})(?=\s|,|$)/gi)) {
    const code = m[1].toUpperCase();
    try {
      const full = plus.isFullCode(code) ? code : plus.recoverNearest(code, reference);
      const d = plus.decode(full);
      push(out, {
        location: d.center,
        format: "plus_code",
        sourceText: code,
        roundingErrorM: Math.round(d.halfCellM),
      });
    } catch {
      /* not a valid code */
    }
  }

  return out.sort((x, y) => FORMAT_RANK[x.format] - FORMAT_RANK[y.format]);
}

/** Parse typed "lat,lng" from a rider. Returns null if it is not a coordinate pair. */
export function parseTypedLatLng(s: string): LatLng | null {
  const m = s.trim().match(/^(-?\d{1,3}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const p = orientForIndia(+m[1], +m[2]);
  return isValidLatLng(p) ? p : null;
}

/** Hosts whose short links we are allowed to expand (to find the pin inside). */
export const EXPANDABLE_MAP_HOSTS = ["maps.app.goo.gl", "goo.gl", "g.co"] as const;

export function findMapLinks(text: string): string[] {
  const links = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) links.add(m[0].replace(/[).,]+$/, ""));
  for (const m of text.matchAll(/\b(maps\.app\.goo\.gl\/[A-Za-z0-9_-]+)/g)) links.add(`https://${m[1]}`);
  return [...links];
}
