// Pulls location clues out of OCR text from a screenshot. Pure functions, unit-tested.

import { findMapLinks, parseCoordinates, type ParsedCoordinate } from "@/lib/geo/coords";
import { findDigipins } from "@/lib/geo/digipin";
import * as plus from "@/lib/geo/pluscode";

export interface Extracted {
  coordinates: ParsedCoordinate[];
  mapLinks: string[];
  shortMapLinks: string[];
  plusCodes: { full: string[]; short: string[] };
  /** India Post DIGIPINs found in the text (normalised, 10 characters). */
  digipins: string[];
  postalCodes: string[];
  placeName: string | null;
  addressLines: string[];
  landmarks: string[];
  apps: string[];
  mapScreenSignals: string[];
  looksLikeMapScreen: boolean;
}

const APPS: Array<[string, RegExp]> = [
  ["Google Maps", /google\s*maps|directions|\bstart\b.*\bsave\b|add a missing place/i],
  ["Apple Maps", /apple\s*maps|\bget directions\b/i],
  ["WhatsApp", /whatsapp|live location|current location|share live location|stop sharing/i],
  ["Zomato", /zomato/i],
  ["Swiggy", /swiggy|instamart/i],
  ["Pidge", /pidge/i],
  ["Uber", /\buber\b/i],
  ["Ola", /\bola\b|olacabs/i],
  ["Rapido", /rapido/i],
];

const MAP_SIGNALS: Array<[string, RegExp]> = [
  ["navigation words (Directions/Start/Navigate)", /\b(directions|navigate|start|route|re-?centre|recenter)\b/i],
  ["travel time or distance (min / km)", /\b\d+\s?(min|mins|hr|km|m)\b/i],
  ["location-sharing words", /\b(live location|current location|share location|drop pin|dropped pin|your location)\b/i],
  ["delivery-app words (rider, delivery, arriving, OTP)", /\b(rider|delivery partner|delivering|arriving|on the way|picked up|otp)\b/i],
];

// UI words that are never part of an address.
const UI_WORDS =
  /^(directions|start|save|share|call|website|nearby|send to phone|overview|reviews|photos|about|menu|open|closed|open now|closes|opens|navigate|route|steps|cancel|done|ok|back|search here|add a label|copy|more|live location|current location|stop sharing)$/i;

const PHONE = /(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b0\d{2,4}[\s-]?\d{6,8}\b/g;
const POSTAL = /\b[1-9]\d{2}\s?\d{3}\b/g;
const ADDRESS_WORDS =
  /\b(road|rd|street|st|main|cross|lane|layout|nagar|block|stage|phase|sector|colony|palya|halli|pura|puram|marg|chowk|circle|apartment|apartments|apts?|floor|flat|tower|building|bldg|house|no\.?|near|opp|opposite|behind|bengaluru|bangalore|mumbai|delhi|chennai|hyderabad|pune|kolkata|karnataka|maharashtra|tamil nadu|telangana|india)\b/i;
const LANDMARK = /\b(near|opp\.?|opposite|behind|next to|beside|in front of|above|below)\b\s+([^,\n]{3,60})/gi;

export function cleanLines(text: string): string[] {
  return text
    .replace(PHONE, " ")
    .split(/\r?\n/)
    .map((l) => l.replace(/[|•·]+/g, " ").replace(/\b(pin\s?code|postal code|pin)\s*[:-]?\s*/gi, "").replace(/\s+/g, " ").trim())
    .filter((l) => l.length >= 3)
    .filter((l) => (l.match(/[a-z]/gi)?.length ?? 0) >= 3 || POSTAL.test(l))
    .filter((l) => !UI_WORDS.test(l))
    .filter((l) => !/^(\d{1,2}[:.]\d{2}\s?(am|pm)?|\d+%|[\d\s:./-]+)$/i.test(l));
}

export function extractFromText(text: string): Extracted {
  const t = text ?? "";
  const all = parseCoordinates(t);
  // Short Plus Codes need a nearby town to decode; they are handled separately with the town name.
  const coordinates = all.filter((c) => c.format !== "plus_code" || plus.isFullCode(c.sourceText));

  const links = findMapLinks(t);
  const mapLinks = links.filter((l) => /google\.[a-z.]+\/maps|maps\.google\.|maps\.apple\.com|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(l));
  const shortMapLinks = mapLinks.filter((l) => /maps\.app\.goo\.gl|goo\.gl\/maps/i.test(l));

  const codes = [...t.toUpperCase().matchAll(/\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3})\b/g)].map((m) => m[1]);
  const plusCodes = {
    full: [...new Set(codes.filter((c) => plus.isFullCode(c)))],
    short: [...new Set(codes.filter((c) => plus.isShortCode(c)))],
  };

  const digipins = findDigipins(t);

  const postalCodes = [...new Set([...t.matchAll(POSTAL)].map((m) => m[0].replace(/\s/g, "")))];

  const lines = cleanLines(t).filter((l) => !/https?:\/\//i.test(l) && !/[23456789CFGHJMPQRVWX]{4,8}\+/i.test(l) && !/\d{1,3}\.\d{4,}/.test(l) && !/digi\s?pin/i.test(l) && !findDigipins(l).length);
  const isAddressy = (l: string) => ADDRESS_WORDS.test(l) || /\b[1-9]\d{5}\b/.test(l) || (l.match(/,/g)?.length ?? 0) >= 2;
  const firstAddr = lines.findIndex(isAddressy);
  const addressLines: string[] = [];
  if (firstAddr >= 0) {
    for (let i = firstAddr; i < lines.length && addressLines.length < 4; i++) {
      if (isAddressy(lines[i]) || (addressLines.length > 0 && /,\s*$/.test(lines[i - 1] ?? ""))) addressLines.push(lines[i]);
      else if (addressLines.length) break;
    }
  }
  // A short title line right above the address (as in Google Maps place cards) is likely the place name.
  let placeName: string | null = null;
  if (firstAddr > 0) {
    const cand = lines[firstAddr - 1];
    if (cand.length <= 60 && !isAddressy(cand) && !/\d{3,}/.test(cand) && !APPS.some(([, re]) => re.test(cand))) placeName = cand;
  }
  // Or a business name at the start of the first address line ("Waleed Ventures 12E, 4th Cross ...").
  if (!placeName && addressLines[0]) {
    const m = addressLines[0].match(/^([A-Za-z][A-Za-z&'. -]{2,40}?)\s+(#?\d+[A-Za-z]?\s*[,/-])/);
    if (m && !ADDRESS_WORDS.test(m[1])) placeName = m[1].trim();
  }

  const landmarks = [...new Set([...t.matchAll(LANDMARK)].map((m) => `${m[1]} ${m[2].trim()}`))].slice(0, 3);
  const apps = APPS.filter(([, re]) => re.test(t)).map(([n]) => n);
  const mapScreenSignals = MAP_SIGNALS.filter(([, re]) => re.test(t)).map(([n]) => n);

  return {
    coordinates,
    mapLinks,
    shortMapLinks,
    plusCodes,
    digipins,
    postalCodes,
    placeName,
    addressLines,
    landmarks,
    apps,
    mapScreenSignals,
    looksLikeMapScreen: mapScreenSignals.length > 0 || apps.some((a) => a !== "Zomato" && a !== "Swiggy"),
  };
}

/** Search queries to try with Google, best first, de-duplicated, at most 3. */
export function buildQueries(e: Extracted): string[] {
  let addr = e.addressLines.join(", ").replace(/(\s*,\s*)+/g, ", ").replace(/^[,\s]+|[,\s]+$/g, "");
  if (/^\d{6}$/.test(addr)) addr = `${addr}, India`;
  const locality = e.addressLines.at(-1) ?? "";
  const q: string[] = [];
  if (e.placeName && addr) q.push(addr.toLowerCase().includes(e.placeName.toLowerCase()) ? addr : `${e.placeName}, ${addr}`);
  if (addr) q.push(addr);
  if (e.placeName && locality) q.push(`${e.placeName}, ${locality}`);
  for (const lm of e.landmarks) if (locality) q.push(`${lm.replace(/^(near|opp\.?|opposite|behind|next to|beside|in front of|above|below)\s+/i, "")}, ${locality}`);
  if (!q.length && e.postalCodes[0]) q.push(`${e.postalCodes[0]}, India`);
  return [...new Set(q.map((s) => s.slice(0, 300)))].slice(0, 3);
}
