import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { analyzeText } from "@/lib/analyze";
import { explainServiceError } from "@/lib/errors";
import { encodeDigipin } from "@/lib/geo/digipin";
import { _clearNominatimForTests } from "@/lib/providers/nominatim";
import { reverseChain } from "@/lib/reverse";
import { searchAll } from "@/lib/search";

// Response shapes follow each provider's published documentation.
const TOMTOM = {
  results: [
    {
      id: "IN/PAD/1",
      type: "Point Address",
      matchConfidence: { score: 0.95 },
      position: { lat: 12.91792, lon: 77.60042 },
      address: { streetNumber: "12E", streetName: "4th Main Road", municipality: "Bengaluru", postalCode: "560029", freeformAddress: "12E 4th Main Road, Bengaluru 560029" },
    },
  ],
};
const LIQ = [
  {
    place_id: "333",
    lat: "12.9180",
    lon: "77.6005",
    display_name: "4th Main Road, New Gurappana Palya, Bengaluru, Karnataka, 560029, India",
    class: "highway",
    type: "residential",
    address: { road: "4th Main Road", suburb: "New Gurappana Palya", city: "Bengaluru", postcode: "560029" },
  },
];
const OPENCAGE = {
  status: { code: 200, message: "OK" },
  results: [{ geometry: { lat: 12.9181, lng: 77.6006 }, formatted: "4th Main Road, Bengaluru 560029, India", confidence: 9, components: { _type: "road", road: "4th Main Road", postcode: "560029" } }],
};
const GEOAPIFY = {
  results: [
    { lat: 12.91795, lon: 77.60045, formatted: "12E, 4th Main Road, Bengaluru 560029", result_type: "building", place_id: "ga1", housenumber: "12E", postcode: "560029", rank: { confidence: 0.9, confidence_building_level: 0.9, match_type: "full_match" } },
  ],
};

function routeFetch(handlers: Record<string, () => Response>) {
  const f = vi.fn(async (url: string | URL) => {
    const u = String(url);
    for (const [k, h] of Object.entries(handlers)) if (u.includes(k)) return h();
    throw new Error(`unexpected fetch ${u.split("?")[0]}`);
  });
  vi.stubGlobal("fetch", f);
  return f;
}
const json = (b: unknown, status = 200) => () => new Response(JSON.stringify(b), { status });
const KEYS = ["OLA_MAPS_API_KEY", "TOMTOM_API_KEY", "LOCATIONIQ_API_KEY", "OPENCAGE_API_KEY", "GEOAPIFY_API_KEY", "NOMINATIM_ENABLED"];

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  _clearNominatimForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of KEYS) delete process.env[k];
});

describe("address search across the five services", () => {
  it("asks every keyed service, keeps each exact point, ranks by evidence (no averaging)", async () => {
    Object.assign(process.env, { TOMTOM_API_KEY: "t-tt", LOCATIONIQ_API_KEY: "t-lq", OPENCAGE_API_KEY: "t-oc", GEOAPIFY_API_KEY: "t-ga", NOMINATIM_ENABLED: "1" });
    const f = routeFetch({
      "api.tomtom.com/search/2/geocode": json(TOMTOM),
      "locationiq.com/v1/search": json(LIQ),
      "api.opencagedata.com": json(OPENCAGE),
      "api.geoapify.com/v1/geocode/search": json(GEOAPIFY),
    });
    const s = await searchAll("12E 4th Main Road Bengaluru 560029", null);
    expect(s.asked).toEqual(["LocationIQ", "TomTom", "OpenCage", "Geoapify"]);
    expect(s.candidates.map((c) => [c.source, c.evidence])).toEqual([
      ["tomtom", "strong"],
      ["geoapify", "strong"],
      ["locationiq", "weak"],
      ["opencage", "weak"],
    ]);
    expect(s.candidates[0].location).toEqual({ lat: 12.91792, lng: 77.60042 }); // exactly TomTom's point
    expect(s.candidates[2].location).toEqual({ lat: 12.918, lng: 77.6005 }); // LocationIQ's string coordinates parsed
    expect(s.candidates[0].digipin).toBe(encodeDigipin(s.candidates[0].location));
    // Nominatim isn't asked when others found something
    expect(f.mock.calls.some((c) => String(c[0]).includes("nominatim"))).toBe(false);
    const urls = f.mock.calls.map((c) => new URL(String(c[0])));
    expect(urls.find((u) => u.host === "api.tomtom.com")!.searchParams.get("countrySet")).toBe("IN");
    expect(urls.find((u) => u.host.endsWith("locationiq.com"))!.searchParams.get("countrycodes")).toBe("in");
    expect(urls.find((u) => u.host === "api.opencagedata.com")!.searchParams.get("countrycode")).toBe("in");
  });

  it("LocationIQ 'Unable to geocode' (404) is no match, not an error", async () => {
    process.env.LOCATIONIQ_API_KEY = "t-lq";
    routeFetch({ "locationiq.com": json({ error: "Unable to geocode" }, 404) });
    const s = await searchAll("nowhere at all", null);
    expect(s.candidates).toEqual([]);
    expect(s.errors).toEqual([]);
  });

  it("a refused key becomes a readable error, and keys are never echoed", async () => {
    Object.assign(process.env, { TOMTOM_API_KEY: "t-tt", LOCATIONIQ_API_KEY: "t-lq" });
    routeFetch({ "api.tomtom.com": json({ errorText: "Developer Inactive" }, 403), "locationiq.com": json({ error: "Invalid key" }, 401) });
    const s = await searchAll("MG Road Bengaluru", null);
    expect(s.errors.map((e) => e.api).sort()).toEqual(["locationiq-geocode", "tomtom-geocode"]);
    expect(JSON.stringify(s.errors)).not.toMatch(/t-tt|t-lq/);
    expect(s.errors.find((e) => e.api === "tomtom-geocode")!.hint).toMatch(/TOMTOM_API_KEY/);
  });

  it("with no key set, says which keys to add", async () => {
    const s = await searchAll("MG Road Bengaluru", null);
    expect(s.errors[0].status).toBe("MISSING_KEY");
    expect(s.errors[0].hint).toMatch(/LOCATIONIQ_API_KEY, GEOAPIFY_API_KEY, TOMTOM_API_KEY or OPENCAGE_API_KEY/);
  });
});

describe("Nominatim (usage policy)", () => {
  it("is off unless switched on", async () => {
    process.env.LOCATIONIQ_API_KEY = "t-lq";
    routeFetch({ "locationiq.com": json([]) });
    const s = await searchAll("Somewhere", null);
    expect(s.asked).toEqual(["LocationIQ"]);
  });

  it("is the last resort, identifies the app, and answers repeats from its cache", async () => {
    Object.assign(process.env, { LOCATIONIQ_API_KEY: "t-lq", NOMINATIM_ENABLED: "1" });
    const NOM = [{ place_id: 9, lat: "12.9", lon: "77.6", display_name: "Somewhere, Bengaluru", category: "place", type: "suburb", address: {} }];
    const f = routeFetch({ "locationiq.com": json([]), "nominatim.openstreetmap.org/search": json(NOM) });
    const s = await searchAll("Somewhere Bengaluru", null);
    expect(s.asked).toEqual(["LocationIQ", "OpenStreetMap Nominatim"]);
    expect(s.candidates[0].source).toBe("nominatim");
    const call = f.mock.calls.find((c) => String(c[0]).includes("nominatim"))! as unknown as [string, RequestInit];
    expect((call[1].headers as Record<string, string>)["User-Agent"]).toMatch(/^OMNI-GeoLocator\//);
    await searchAll("Somewhere Bengaluru", null);
    expect(f.mock.calls.filter((c) => String(c[0]).includes("nominatim")).length).toBe(1);
  });
});

describe("addresses for a point", () => {
  it("order: Geoapify, TomTom, LocationIQ, OpenCage, then Nominatim", () => {
    Object.assign(process.env, { TOMTOM_API_KEY: "a", LOCATIONIQ_API_KEY: "b", OPENCAGE_API_KEY: "c", GEOAPIFY_API_KEY: "d", NOMINATIM_ENABLED: "1" });
    expect(reverseChain(12.9, 77.6).map(([n]) => n)).toEqual(["Geoapify", "TomTom", "LocationIQ", "OpenCage", "OpenStreetMap Nominatim"]);
  });

  it("typed coordinates stay exact; the address comes from the first service that answers", async () => {
    process.env.TOMTOM_API_KEY = "t-tt";
    routeFetch({ "api.tomtom.com/search/2/reverseGeocode": json({ addresses: [{ position: "12.97,77.59", address: { freeformAddress: "MG Road, Bengaluru 560001", postalCode: "560001" } }] }) });
    const a = await analyzeText("12.975600, 77.606600", null, "text");
    expect(a.primary!.location).toEqual({ lat: 12.9756, lng: 77.6066 });
    expect(a.primary!.formattedAddress).toBe("MG Road, Bengaluru 560001");
    expect(a.primary!.explanation.join(" ")).toMatch(/TomTom/);
  });
});

describe("hints", () => {
  it.each([
    ["locationiq-geocode", "HTTP_429", "Rate Limited Day", /5,000/],
    ["locationiq-geocode", "HTTP_401", "Key not active - Please write to hello@locationiq.com", /confirm your email/i],
    ["opencage-geocode", "HTTP_402", "quota exceeded", /2,500/],
    ["tomtom-geocode", "HTTP_403", "", /TOMTOM_API_KEY/],
    ["geoapify-geocode", "HTTP_429", "", /3,000/],
    ["nominatim-geocode", "HTTP_429", "", /1 request a second/],
  ] as const)("%s %s", (api, status, msg, re) => {
    expect(explainServiceError(api, status, msg)).toMatch(re);
  });
});

describe("Ola Maps", () => {
  // Shape per Ola Maps' docs: Google-style results under geocodingResults (forward) and results (reverse).
  const OLA_GEOCODE = {
    status: "ok",
    geocodingResults: [
      {
        formatted_address: "Waleed Ventures, 12E, 4th Cross, 4th Main, New Gurappana Palya, Bengaluru 560029",
        place_id: "ola:abc",
        types: ["establishment"],
        geometry: { location: { lat: 12.9226757, lng: 77.6013888 }, location_type: "rooftop" },
        address_components: [{ long_name: "560029", short_name: "560029", types: ["postal_code"] }],
      },
    ],
  };

  it("is asked with the other services and its exact point ranks first when it is a rooftop match", async () => {
    Object.assign(process.env, { OLA_MAPS_API_KEY: "t-ol", LOCATIONIQ_API_KEY: "t-lq" });
    const f = routeFetch({ "api.olamaps.io/places/v1/geocode": json(OLA_GEOCODE), "locationiq.com/v1/search": json(LIQ) });
    const s = await searchAll("12E 4th Cross 4th Main New Gurappana Palya 560029", null);
    expect(s.asked).toEqual(["Ola Maps", "LocationIQ"]);
    expect(s.candidates.map((c) => [c.source, c.evidence])).toEqual([
      ["ola_maps", "strong"],
      ["locationiq", "weak"],
    ]);
    expect(s.candidates[0].location).toEqual({ lat: 12.9226757, lng: 77.6013888 });
    const ola = new URL(String(f.mock.calls.find((c) => String(c[0]).includes("olamaps"))![0]));
    expect(ola.searchParams.get("api_key")).toBe("t-ol");
    expect(JSON.stringify(s)).not.toContain("t-ol");
  });

  it("is first for addresses of a point", () => {
    Object.assign(process.env, { OLA_MAPS_API_KEY: "a", GEOAPIFY_API_KEY: "b" });
    expect(reverseChain(12.9, 77.6).map(([n]) => n)).toEqual(["Ola Maps", "Geoapify"]);
  });

  it("a refused key explains which value to copy", async () => {
    process.env.OLA_MAPS_API_KEY = "t-ol";
    routeFetch({ "api.olamaps.io": json({ message: "Invalid API key" }, 401) });
    const s = await searchAll("MG Road Bengaluru", null);
    expect(s.errors[0].api).toBe("ola-geocode");
    expect(s.errors[0].hint).toMatch(/API Key \(not the client ID or secret\)/);
  });
});
