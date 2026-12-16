import { readFileSync } from "node:fs";
import { describe, expect, it, vi, afterAll } from "vitest";
vi.mock("server-only", () => ({}));
for (const k of ["LOCATIONIQ_API_KEY", "GEOAPIFY_API_KEY", "TOMTOM_API_KEY", "OPENCAGE_API_KEY", "NOMINATIM_ENABLED"]) delete process.env[k]; // these tests run with no keys on purpose

import { analyzeText } from "@/lib/analyze";
import { ocr, sniffImageType } from "@/lib/ocr";

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

describe("screenshot pipeline (real OCR, no keys)", () => {
  it("validates file types by content", () => {
    expect(sniffImageType(fx("gps-camera.png"))).toBe("image/png");
    expect(sniffImageType(Buffer.from("not an image at all"))).toBeNull();
  });

  it("GPS camera photo → screenshot-provided coordinates, missing key reported, not faked", async () => {
    const { text } = await ocr(fx("gps-camera.png"));
    const a = await analyzeText(text, null);
    expect(a.primary?.source).toBe("screenshot_coordinates");
    expect(a.primary?.location).toEqual({ lat: 12.935215, lng: 77.624512 });
    expect(a.primary?.serviceStatus).toBeNull();
    expect(a.primary?.formattedAddress).toBeNull();
    expect(a.primary?.digipin).toMatch(/^[23456789CJKLMPFT]{10}$/);
    // A missing key only means no address is added; the exact point stands.
    expect(a.serviceErrors).toEqual([]);
    expect(a.steps.join(" ")).toMatch(/No address added/);
  });

  it("map link in screenshot → pin from the link", async () => {
    const { text } = await ocr(fx("shared-map-link.png"));
    const a = await analyzeText(text, null);
    expect(a.primary?.source).toBe("screenshot_map_link");
    expect(a.primary?.location).toEqual({ lat: 12.978412, lng: 77.640843 });
  });

  it("Google Maps place card → queries built, no result without keys, error explained", async () => {
    const { text } = await ocr(fx("google-maps-place.png"));
    const a = await analyzeText(text, null);
    expect(a.extracted.placeName).toBe("Waleed Ventures");
    expect(a.queries[0]).toContain("Waleed Ventures");
    expect(a.queries[0]).toContain("560029");
    expect(a.primary).toBeNull();
    expect(a.serviceErrors.map((e) => e.status)).toContain("MISSING_KEY");
    expect(a.serviceErrors[0].hint).toMatch(/LOCATIONIQ_API_KEY, GEOAPIFY_API_KEY, TOMTOM_API_KEY or OPENCAGE_API_KEY/);
  });

  it("pin-only WhatsApp screen → no pretend location, clear warning", async () => {
    const { text } = await ocr(fx("whatsapp-live-pin-only.png"));
    const a = await analyzeText(text, null);
    expect(a.primary).toBeNull();
    expect(a.extracted.apps).toContain("WhatsApp");
    expect(a.warnings.join(" ")).toMatch(/can't be read from the picture/);
  });
});
