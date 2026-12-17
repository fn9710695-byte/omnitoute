import "server-only";
// AI address understanding, in the spirit of delivery companies' address intelligence:
// the model reads and compares text; coordinates come only from geocoding services.
import { z } from "zod";
import { askJson } from "@/lib/ai/llm";

export interface ParsedAddress {
  businessName: string | null;
  houseNumber: string | null;
  building: string | null;
  street: string | null;
  locality: string | null;
  landmark: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  cleaned: string;
  queries: string[];
}

const S = { type: ["string", "null"] };
const PARSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["business_name", "house_number", "building", "street", "locality", "landmark", "city", "state", "pincode", "cleaned_address", "search_queries"],
  properties: {
    business_name: S,
    house_number: S,
    building: S,
    street: S,
    locality: S,
    landmark: S,
    city: S,
    state: S,
    pincode: S,
    cleaned_address: { type: "string" },
    search_queries: { type: "array", items: { type: "string" } },
  },
};

const Parsed = z.object({
  business_name: z.string().nullable(),
  house_number: z.string().nullable(),
  building: z.string().nullable(),
  street: z.string().nullable(),
  locality: z.string().nullable(),
  landmark: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  pincode: z.string().nullable(),
  cleaned_address: z.string(),
  search_queries: z.array(z.string()),
});

const PARSE_SYSTEM = `You read delivery addresses in India and structure them for map search.
Rules:
- Use only words present in the input, fixing obvious spelling of Indian place names (e.g. "gurappanpalya" -> "Gurappana Palya", "blr" -> "Bengaluru"). Do not invent a business, landmark, area or PIN code that is not in the input.
- Never output coordinates, latitude, longitude, DIGIPIN or Plus Codes.
- pincode: the 6-digit Indian PIN code from the input, or null.
- search_queries: 1 to 3 short searches, most specific first. If there is a business or building name, the first query is "<name>, <locality>, <city> <pincode>". Then the cleaned full address. Then "<street or landmark>, <locality>, <city> <pincode>" if useful.`;

const NUMBERS_LIKE_COORDS = /-?\d{1,3}\.\d{3,}\s*[, ]\s*-?\d{1,3}\.\d{3,}/;
const clean = (s: string | null) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 200) : null;
};

/** Read an address into parts and 1–3 cleaned searches. Throws ServiceError on AI failure. */
export async function understandAddress(text: string): Promise<ParsedAddress> {
  const raw = Parsed.parse(await askJson(PARSE_SYSTEM, `Address text:\n${text.slice(0, 1200)}`, PARSE_SCHEMA));
  const pin = clean(raw.pincode);
  const queries = [...new Set(raw.search_queries.map((q) => q.replace(/\s+/g, " ").trim()).filter((q) => q.length >= 4 && !NUMBERS_LIKE_COORDS.test(q)))].slice(0, 3);
  return {
    businessName: clean(raw.business_name),
    houseNumber: clean(raw.house_number),
    building: clean(raw.building),
    street: clean(raw.street),
    locality: clean(raw.locality),
    landmark: clean(raw.landmark),
    city: clean(raw.city),
    state: clean(raw.state),
    // only keep a PIN code the input really contains
    pincode: pin && /^[1-9]\d{5}$/.test(pin) && text.replace(/\s/g, "").includes(pin) ? pin : null,
    cleaned: (clean(raw.cleaned_address) ?? text).slice(0, 400),
    queries,
  };
}

const CHOOSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["best_index", "reason"],
  properties: { best_index: { type: ["integer", "null"] }, reason: { type: "string" } },
};
const Choice = z.object({ best_index: z.number().int().nullable(), reason: z.string() });

const CHOOSE_SYSTEM = `You compare a delivery address with search results from map services and pick the result that refers to the same place.
Judge only by names, house numbers, streets, localities, landmarks and PIN codes. A result for the named business or building beats a street or area centre. A different PIN code or locality means a different place.
If none clearly matches, return best_index null. Never output coordinates. Keep the reason under 30 words.`;

/** Pick which candidate (by index) best matches the address. Returns null index if none fits. */
export async function chooseCandidate(address: string, candidates: Array<{ label: string; source: string; precision: string }>): Promise<{ index: number | null; reason: string }> {
  const list = candidates.map((c, i) => `${i}. [${c.source}; ${c.precision}] ${c.label}`).join("\n");
  const r = Choice.parse(await askJson(CHOOSE_SYSTEM, `Delivery address:\n${address.slice(0, 600)}\n\nResults:\n${list}`, CHOOSE_SCHEMA));
  const index = r.best_index != null && r.best_index >= 0 && r.best_index < candidates.length ? r.best_index : null;
  return { index, reason: r.reason.replace(/\s+/g, " ").trim().slice(0, 240) };
}
