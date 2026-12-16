import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { decodeDigipin, encodeDigipin, findDigipins, formatDigipin } from "@/lib/geo/digipin";
import { haversineM } from "@/lib/geo/basics";

// India Post's official implementation (tests/reference, see DIGIPIN-LICENSE.txt), used as the reference.
const require = createRequire(import.meta.url);
const official = require("./reference/digipin-official.cjs") as {
  getDigiPin(lat: number, lon: number): string;
  getLatLngFromDigiPin(pin: string): { latitude: string; longitude: string };
};

const points: Array<[number, number]> = [
  [12.9716, 77.5946], // Bengaluru
  [12.935215, 77.624512], // Koramangala
  [28.6562, 77.241], // Red Fort area
  [13.11179621, 80.20264269], // example in the official source
  [8.0883, 77.5385], // Kanyakumari
  [34.0837, 74.7973], // Srinagar
];

describe("DIGIPIN matches India Post's official code", () => {
  it.each(points)("encodes %f, %f identically", (lat, lng) => {
    expect(encodeDigipin({ lat, lng })).toBe(official.getDigiPin(lat, lng));
  });
  it.each(points)("decodes %f, %f identically", (lat, lng) => {
    const code = official.getDigiPin(lat, lng);
    const o = official.getLatLngFromDigiPin(code);
    const d = decodeDigipin(code);
    expect(d.center.lat.toFixed(6)).toBe(o.latitude);
    expect(d.center.lng.toFixed(6)).toBe(o.longitude);
    expect(haversineM(d.center, { lat, lng })).toBeLessThan(4);
    expect(d.halfCellM).toBeLessThan(3);
  });
  it("documented example 4T396F42L7 is in Chennai", () => {
    expect(official.getDigiPin(13.11179621, 80.20264269)).toBe("4T396F42L7");
  });
  it("outside India gives null", () => {
    expect(encodeDigipin({ lat: 51.5, lng: -0.12 })).toBeNull();
  });
});

describe("findDigipins", () => {
  it("reads hyphenated and labelled codes", () => {
    const c = official.getDigiPin(12.935215, 77.624512);
    expect(findDigipins(`My DIGIPIN: ${c}`)).toEqual([c]);
    expect(findDigipins(`Address code ${formatDigipin(c)} please`)).toEqual([c]);
  });
  it("ignores phone numbers and random IDs", () => {
    expect(findDigipins("Call 9845012345 or 98450-123-45; order 4P3JK852C9X")).toEqual([]);
    expect(findDigipins("Ref 4P3JK852C9")).toEqual([]); // no label, no hyphens
  });
});
