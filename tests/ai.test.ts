import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { analyzeText } from "@/lib/analyze";
import { understandAddress } from "@/lib/ai/address";
import { aiConfig } from "@/lib/ai/llm";

const KEYS = ["OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "AI_PROVIDER", "AI_ENABLED", "OPENAI_MODEL", "OLA_MAPS_API_KEY", "LOCATIONIQ_API_KEY", "TOMTOM_API_KEY", "OPENCAGE_API_KEY", "GEOAPIFY_API_KEY", "NOMINATIM_ENABLED"];
beforeEach(() => KEYS.forEach((k) => delete process.env[k]));
afterEach(() => {
  vi.unstubAllGlobals();
  KEYS.forEach((k) => delete process.env[k]);
});

const ADDRESS = "12E 4th cross 4th main old gurappanpalya btm 1st stage blr 560029 waleed ventures";
const PARSED = {
  business_name: "Waleed Ventures",
  house_number: "12E",
  building: null,
  street: "4th Cross, 4th Main",
  locality: "New Gurappana Palya, BTM 1st Stage",
  landmark: null,
  city: "Bengaluru",
  state: "Karnataka",
  pincode: "560029",
  cleaned_address: "Waleed Ventures, 12E, 4th Cross, 4th Main, New Gurappana Palya, BTM 1st Stage, Bengaluru 560029",
  // the second query smuggles coordinates; it must be dropped
  search_queries: ["Waleed Ventures, New Gurappana Palya, Bengaluru 560029", "12.9000, 77.6000", "12E 4th Cross 4th Main New Gurappana Palya Bengaluru 560029"],
};
// Ola finds the shop; LocationIQ finds a street in a different PIN code; TomTom finds the area.
const OLA = (q: string) =>
  q.includes("Waleed")
    ? { geocodingResults: [{ formatted_address: "Waleed Ventures, 12E, 4th Cross, New Gurappana Palya, Bengaluru 560029", place_id: "o1", types: ["establishment"], geometry: { location: { lat: 12.9226757, lng: 77.6013888 }, location_type: "APPROXIMATE" }, address_components: [{ long_name: "560029", short_name: "560029", types: ["postal_code"] }] }] }
    : { geocodingResults: [] };
const LIQ = [{ place_id: "9", lat: "12.9300", lon: "77.6100", display_name: "4th Main Road, Somewhere, Bengaluru, 560076", class: "highway", type: "residential", address: { road: "4th Main Road", postcode: "560076" } }];
const TT = { results: [{ id: "t1", type: "Geography", matchConfidence: { score: 0.7 }, position: { lat: 12.921, lon: 77.6 }, address: { freeformAddress: "New Gurappana Palya, Bengaluru 560029", postalCode: "560029" } }] };

function router(opts: { aiFail?: number; chooseIndex?: number | null } = {}) {
  const f = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (u.startsWith("https://api.openai.com/")) {
      if (opts.aiFail) return json({ error: { message: "Incorrect API key provided" } }, opts.aiFail);
      const body = JSON.parse(String(init?.body));
      const isChoose = body.messages[0].content.includes("pick the result");
      const content = isChoose ? { best_index: opts.chooseIndex === undefined ? 0 : opts.chooseIndex, reason: "Names the same business, house and PIN code." } : PARSED;
      return json({ choices: [{ message: { content: JSON.stringify(content) } }] });
    }
    if (u.includes("api.olamaps.io/places/v1/geocode")) return json(OLA(new URL(u).searchParams.get("address") ?? ""));
    if (u.includes("locationiq.com/v1/search")) return json(LIQ);
    if (u.includes("api.tomtom.com/search/2/geocode")) return json(TT);
    throw new Error(`unexpected ${u.split("?")[0]}`);
  });
  vi.stubGlobal("fetch", f);
  return f;
}

describe("AI address reading", () => {
  it("reads the address, searches the clean queries, demotes the wrong PIN code, and keeps the map service's exact point", async () => {
    Object.assign(process.env, { OPENAI_API_KEY: "sk-test", OLA_MAPS_API_KEY: "o", LOCATIONIQ_API_KEY: "l", TOMTOM_API_KEY: "t" });
    const f = router({ chooseIndex: 0 });
    const a = await analyzeText(ADDRESS, null, "text");
    // coordinates in the AI's queries are dropped
    expect(a.queries).not.toContain("12.9000, 77.6000");
    expect(a.queries[0]).toBe("Waleed Ventures, New Gurappana Palya, Bengaluru 560029");
    expect(a.ai?.parsed?.pincode).toBe("560029");
    // the shop's point is exactly Ola's; nothing averaged or invented
    expect(a.primary!.source).toBe("ola_maps");
    expect(a.primary!.location).toEqual({ lat: 12.9226757, lng: 77.6013888 });
    expect(a.primary!.explanation.join(" ")).toMatch(/OpenAI judged this the best match/);
    expect(a.primary!.explanation.join(" ")).toMatch(/PIN code 560029 matches/);
    // the LocationIQ street in 560076 is last and weak
    const last = a.alternatives[a.alternatives.length - 1];
    expect(last.source).toBe("locationiq");
    expect(last.evidence).toBe("weak");
    // no result anywhere carries the AI's smuggled coordinates
    for (const r of [a.primary!, ...a.alternatives]) expect(r.location).not.toEqual({ lat: 12.9, lng: 77.6 });
    // the key goes in the header only
    const aiCall = f.mock.calls.find((c) => String(c[0]).includes("openai"))!;
    expect(String(aiCall[0])).not.toContain("sk-test");
    expect((aiCall[1]!.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
  });

  it("an AI pick in a different PIN code is ignored", async () => {
    Object.assign(process.env, { OPENAI_API_KEY: "sk-test", OLA_MAPS_API_KEY: "o", LOCATIONIQ_API_KEY: "l" });
    router({ chooseIndex: 1 }); // after the PIN check, index 1 is the 560076 street
    const a = await analyzeText(ADDRESS, null, "text");
    expect(a.primary!.source).toBe("ola_maps");
  });

  it("when the AI finds no match, the rider is warned", async () => {
    Object.assign(process.env, { OPENAI_API_KEY: "sk-test", OLA_MAPS_API_KEY: "o", TOMTOM_API_KEY: "t" });
    router({ chooseIndex: null });
    const a = await analyzeText(ADDRESS, null, "text");
    expect(a.warnings.join(" ")).toMatch(/None of the results clearly matches/);
  });

  it("if the AI fails, the address is searched as typed and the error is explained", async () => {
    Object.assign(process.env, { OPENAI_API_KEY: "sk-bad", TOMTOM_API_KEY: "t" });
    router({ aiFail: 401 });
    const a = await analyzeText(ADDRESS, null, "text");
    expect(a.queries[0]).toBe(ADDRESS);
    expect(a.primary!.source).toBe("tomtom");
    const err = a.serviceErrors.find((e) => e.api === "ai")!;
    expect(err.hint).toMatch(/refused the key/);
    expect(JSON.stringify(a)).not.toContain("sk-bad");
  });

  it("a PIN code the input doesn't contain is not kept", async () => {
    process.env.OPENAI_API_KEY = "sk-test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...PARSED, pincode: "560001" }) } }] }))));
    const p = await understandAddress("12E 4th cross old gurappanpalya blr");
    expect(p.pincode).toBeNull();
  });
});

describe("providers", () => {
  it("picks whichever key is set, AI_PROVIDER wins, AI_ENABLED=0 switches off", () => {
    expect(aiConfig()).toBeNull();
    process.env.GEMINI_API_KEY = "g";
    expect(aiConfig()?.provider).toBe("gemini");
    process.env.ANTHROPIC_API_KEY = "a";
    process.env.AI_PROVIDER = "anthropic";
    expect(aiConfig()?.provider).toBe("anthropic");
    process.env.AI_ENABLED = "0";
    expect(aiConfig()).toBeNull();
  });

  it("Gemini: key in x-goog-api-key, JSON read from the reply", async () => {
    process.env.GEMINI_API_KEY = "g-key";
    const f = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(PARSED) }] } }] })));
    vi.stubGlobal("fetch", f);
    const p = await understandAddress(ADDRESS);
    expect(p.businessName).toBe("Waleed Ventures");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("g-key");
  });

  it("Anthropic: key in x-api-key, JSON read even inside a code fence", async () => {
    process.env.ANTHROPIC_API_KEY = "a-key";
    const f = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "```json\n" + JSON.stringify(PARSED) + "\n```" }] })));
    vi.stubGlobal("fetch", f);
    const p = await understandAddress(ADDRESS);
    expect(p.city).toBe("Bengaluru");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("a-key");
    expect(JSON.parse(String(init.body)).model).toBe("claude-haiku-5-5");
  });
});
