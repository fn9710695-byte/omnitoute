// DIGIPIN: India Post's national addressing grid (with IIT Hyderabad and NRSC/ISRO).
// Port of the official open-source encoder/decoder (github.com/INDIAPOST-gov/digipin, src/digipin.js).
// A 10-character code names a cell of roughly 4 m × 4 m anywhere in India.
// The current official format is a continuous 10-character string; the older
// hyphenated form (XXX-XXX-XXXX) is accepted when reading.

import type { LatLng } from "./basics";

const GRID = [
  ["F", "C", "9", "8"],
  ["J", "3", "2", "7"],
  ["K", "4", "5", "6"],
  ["L", "M", "P", "T"],
];
const BOUNDS = { minLat: 2.5, maxLat: 38.5, minLon: 63.5, maxLon: 99.5 };
const ALPHABET = "23456789CJKLMPFT";

export function inDigipinBounds(p: LatLng): boolean {
  return p.lat >= BOUNDS.minLat && p.lat <= BOUNDS.maxLat && p.lng >= BOUNDS.minLon && p.lng <= BOUNDS.maxLon;
}

/** Latitude/longitude → 10-character DIGIPIN (official algorithm). Null outside India's grid. */
export function encodeDigipin(p: LatLng): string | null {
  if (!inDigipinBounds(p)) return null;
  let { minLat, maxLat, minLon, maxLon } = BOUNDS;
  let out = "";
  for (let level = 1; level <= 10; level++) {
    const latDiv = (maxLat - minLat) / 4;
    const lonDiv = (maxLon - minLon) / 4;
    let row = 3 - Math.floor((p.lat - minLat) / latDiv);
    let col = Math.floor((p.lng - minLon) / lonDiv);
    row = Math.max(0, Math.min(row, 3));
    col = Math.max(0, Math.min(col, 3));
    out += GRID[row][col];
    maxLat = minLat + latDiv * (4 - row);
    minLat = minLat + latDiv * (3 - row);
    minLon = minLon + lonDiv * col;
    maxLon = minLon + lonDiv;
  }
  return out;
}

export function normalizeDigipin(code: string): string | null {
  const c = code.trim().toUpperCase().replace(/[\s-]/g, "");
  return /^[23456789CJKLMPFT]{10}$/.test(c) ? c : null;
}

/** DIGIPIN → centre of its cell, plus the cell's half-diagonal in metres. */
export function decodeDigipin(code: string): { center: LatLng; halfCellM: number } {
  const pin = normalizeDigipin(code);
  if (!pin) throw new Error("Invalid DIGIPIN: it must be 10 characters from 2-9, C, F, J, K, L, M, P, T.");
  let { minLat, maxLat, minLon, maxLon } = BOUNDS;
  for (const ch of pin) {
    let ri = -1;
    let ci = -1;
    for (let r = 0; r < 4 && ri < 0; r++) {
      const c = GRID[r].indexOf(ch);
      if (c >= 0) {
        ri = r;
        ci = c;
      }
    }
    const latDiv = (maxLat - minLat) / 4;
    const lonDiv = (maxLon - minLon) / 4;
    const lat1 = maxLat - latDiv * (ri + 1);
    const lat2 = maxLat - latDiv * ri;
    const lon1 = minLon + lonDiv * ci;
    const lon2 = minLon + lonDiv * (ci + 1);
    minLat = lat1;
    maxLat = lat2;
    minLon = lon1;
    maxLon = lon2;
  }
  const center = { lat: (minLat + maxLat) / 2, lng: (minLon + maxLon) / 2 };
  const hLat = ((maxLat - minLat) * 111_320) / 2;
  const hLng = ((maxLon - minLon) * 111_320 * Math.cos((center.lat * Math.PI) / 180)) / 2;
  return { center, halfCellM: Math.hypot(hLat, hLng) };
}

/** Show a DIGIPIN in readable groups (the stored value stays continuous). */
export function formatDigipin(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3, 6)}-${code.slice(6)}`;
}

/**
 * Find DIGIPINs in free text (OCR or typed). To avoid mistaking phone numbers or
 * order IDs for a DIGIPIN, a match must contain at least two letters AND either use
 * the 3-3-4 hyphen grouping or sit right after the word "DIGIPIN".
 */
export function findDigipins(text: string): string[] {
  const t = text.toUpperCase();
  const out = new Set<string>();
  const C = `[${ALPHABET}]`;
  const hyphenated = new RegExp(`(?<![A-Z0-9])(${C}{3})-(${C}{3})-(${C}{4})(?![A-Z0-9])`, "g");
  const labelled = new RegExp(`DIGI\\s?PIN\\s*[:#-]?\\s*(${C}{3}[\\s-]?${C}{3}[\\s-]?${C}{4})(?![A-Z0-9])`, "g");
  const twoLetters = (s: string) => (s.match(/[CJKLMPFT]/g)?.length ?? 0) >= 2;
  for (const m of t.matchAll(hyphenated)) {
    const code = m[1] + m[2] + m[3];
    if (twoLetters(code)) out.add(code);
  }
  for (const m of t.matchAll(labelled)) {
    const code = normalizeDigipin(m[1]);
    if (code && twoLetters(code)) out.add(code);
  }
  return [...out];
}
