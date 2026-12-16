// Minimal Open Location Code (Plus Code) encode/decode, following the
// reference algorithm (github.com/google/open-location-code). Enough to read
// codes shown in Google Maps screenshots, including short codes like
// "WHHF+2X Bengaluru", which are recovered against a reference point.

import type { LatLng } from "./basics";

const ALPHABET = "23456789CFGHJMPQRVWX";
const SEPARATOR = "+";
const SEPARATOR_POS = 8;
const PAIR_RESOLUTIONS = [20.0, 1.0, 0.05, 0.0025, 0.000125];
const GRID_ROWS = 5;
const GRID_COLS = 4;
const PAD = "0";

export interface DecodedPlusCode {
  center: LatLng;
  /** Half the diagonal of the code's cell, in metres (rounding uncertainty). */
  halfCellM: number;
  codeLength: number;
}

export function isFullCode(code: string): boolean {
  const c = code.toUpperCase();
  return validShape(c) && c.indexOf(SEPARATOR) === SEPARATOR_POS;
}

export function isShortCode(code: string): boolean {
  const c = code.toUpperCase();
  const sep = c.indexOf(SEPARATOR);
  return validShape(c) && sep >= 0 && sep < SEPARATOR_POS && sep % 2 === 0;
}

function validShape(c: string): boolean {
  const sep = c.indexOf(SEPARATOR);
  if (sep < 0 || sep !== c.lastIndexOf(SEPARATOR) || sep > SEPARATOR_POS) return false;
  const digits = c.replace(SEPARATOR, "").replace(/0+$/, "");
  if (!digits.length) return false;
  for (const ch of digits) if (!ALPHABET.includes(ch)) return false;
  return c.length - sep - 1 !== 1; // a single digit after "+" is invalid
}

export function decode(code: string): DecodedPlusCode {
  const c = code.toUpperCase();
  if (!isFullCode(c)) throw new Error(`Not a full plus code: ${code}`);
  const digits = c.replace(SEPARATOR, "").replace(new RegExp(`${PAD}+$`), "");

  let lat = -90;
  let lng = -180;
  let latSize = 0;
  let lngSize = 0;
  const pairDigits = Math.min(digits.length, 10);
  for (let i = 0; i < pairDigits; i += 2) {
    const res = PAIR_RESOLUTIONS[i / 2];
    lat += ALPHABET.indexOf(digits[i]) * res;
    lng += ALPHABET.indexOf(digits[i + 1]) * res;
    latSize = lngSize = res;
  }
  for (let i = 10; i < digits.length && i < 15; i++) {
    latSize /= GRID_ROWS;
    lngSize /= GRID_COLS;
    const v = ALPHABET.indexOf(digits[i]);
    lat += Math.floor(v / GRID_COLS) * latSize;
    lng += (v % GRID_COLS) * lngSize;
  }
  const center = { lat: Math.min(90, lat + latSize / 2), lng: lng + lngSize / 2 };
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((center.lat * Math.PI) / 180);
  const halfCellM = Math.hypot((latSize * mPerDegLat) / 2, (lngSize * mPerDegLng) / 2);
  return { center, halfCellM, codeLength: digits.length };
}

export function encode(lat: number, lng: number, length = 10): string {
  let la = Math.min(Math.max(lat, -90), 90);
  if (la === 90) la -= 1e-10;
  let ln = ((((lng + 180) % 360) + 360) % 360);
  la += 90;
  let out = "";
  for (let i = 0; i < Math.min(length, 10); i += 2) {
    const res = PAIR_RESOLUTIONS[i / 2];
    const dLat = Math.floor(la / res + 1e-9);
    const dLng = Math.floor(ln / res + 1e-9);
    la -= dLat * res;
    ln -= dLng * res;
    out += ALPHABET[dLat] + ALPHABET[dLng];
    if (out.length === SEPARATOR_POS) out += SEPARATOR;
  }
  if (length > 10) {
    let latRes = PAIR_RESOLUTIONS[4];
    let lngRes = PAIR_RESOLUTIONS[4];
    for (let i = 10; i < length; i++) {
      latRes /= GRID_ROWS;
      lngRes /= GRID_COLS;
      const row = Math.floor(la / latRes + 1e-9);
      const col = Math.floor(ln / lngRes + 1e-9);
      la -= row * latRes;
      ln -= col * lngRes;
      out += ALPHABET[row * GRID_COLS + col];
    }
  }
  return out;
}

/** Recover a short code (e.g. "WHHF+2X") using a nearby reference point. */
export function recoverNearest(shortCode: string, ref: LatLng): string {
  const c = shortCode.toUpperCase();
  if (isFullCode(c)) return c;
  if (!isShortCode(c)) throw new Error(`Not a short plus code: ${shortCode}`);
  const padding = SEPARATOR_POS - c.indexOf(SEPARATOR);
  const resolution = Math.pow(20, 2 - padding / 2);
  const half = resolution / 2;
  const prefix = encode(ref.lat, ref.lng).replace(SEPARATOR, "").slice(0, padding);
  const full = (prefix + c.replace(SEPARATOR, "")).replace(/^(.{8})/, `$1${SEPARATOR}`);
  const { center } = decode(full);
  let { lat, lng } = center;
  if (ref.lat + half < lat && lat - resolution >= -90) lat -= resolution;
  else if (ref.lat - half > lat && lat + resolution <= 90) lat += resolution;
  if (ref.lng + half < lng) lng -= resolution;
  else if (ref.lng - half > lng) lng += resolution;
  const len = c.replace(SEPARATOR, "").length + padding;
  return encode(lat, lng, len);
}
