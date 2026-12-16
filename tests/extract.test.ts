import { describe, expect, it } from "vitest";
import { buildQueries, cleanLines, extractFromText } from "@/lib/extract";

describe("extractFromText", () => {
  it("Google Maps place card: place name above address, map screen detected", () => {
    const e = extractFromText(
      "Waleed Ventures\n\n12E, 4th Cross, 4th Main, Bannerghatta Rd,\n\nNew Gurappana Palya, Bengaluru, Karnataka 560029\nDirections Start Save Share",
    );
    expect(e.placeName).toBe("Waleed Ventures");
    expect(e.addressLines).toEqual([
      "12E, 4th Cross, 4th Main, Bannerghatta Rd,",
      "New Gurappana Palya, Bengaluru, Karnataka 560029",
    ]);
    expect(e.postalCodes).toEqual(["560029"]);
    expect(e.looksLikeMapScreen).toBe(true);
    expect(buildQueries(e)[0]).toBe(
      "Waleed Ventures, 12E, 4th Cross, 4th Main, Bannerghatta Rd, New Gurappana Palya, Bengaluru, Karnataka 560029",
    );
  });

  it("business name at the start of a one-line address", () => {
    const e = extractFromText("Waleed Ventures 12E, 4th Cross, 4th Main, Bannerghatta Rd, New Gurappana Palya, Bengaluru, Karnataka 560029");
    expect(e.placeName).toBe("Waleed Ventures");
    expect(buildQueries(e)[0]).toBe(
      "Waleed Ventures 12E, 4th Cross, 4th Main, Bannerghatta Rd, New Gurappana Palya, Bengaluru, Karnataka 560029",
    );
  });

  it("GPS camera overlay gives coordinates", () => {
    const e = extractFromText("Koramangala, Bengaluru, Karnataka 560095, India\nLat 12.935215° Long 77.624512°\n16/12/26 02:36 PM GMT +05:30");
    expect(e.coordinates[0].location).toEqual({ lat: 12.935215, lng: 77.624512 });
  });

  it("finds map links, short links and plus codes", () => {
    const e = extractFromText(
      "Check this https://maps.app.goo.gl/AbC123xyz and 7J4VWJPF+3R also WJPF+3R Koramangala https://www.google.com/maps/place/x/@12.93,77.61,17z/data=!3d12.934533!4d77.611239",
    );
    expect(e.shortMapLinks).toEqual(["https://maps.app.goo.gl/AbC123xyz"]);
    expect(e.plusCodes.full).toContain("7J4VWJPF+3R");
    expect(e.plusCodes.short).toContain("WJPF+3R");
    expect(e.coordinates.some((c) => c.format === "maps_url_pin")).toBe(true);
    // Short code is NOT decoded without a town reference
    expect(e.coordinates.every((c) => c.sourceText !== "WJPF+3R")).toBe(true);
  });

  it("drops phone numbers and UI words", () => {
    const lines = cleanLines("Call\nRahul 98450 12345\nDirections\n42 MG Road\n10:45 AM\n78%");
    expect(lines).toEqual(["Rahul", "42 MG Road"]);
  });

  it("detects WhatsApp live location", () => {
    const e = extractFromText("Live location\nStop sharing\n15 min");
    expect(e.apps).toContain("WhatsApp");
    expect(e.looksLikeMapScreen).toBe(true);
    expect(buildQueries(e)).toEqual([]);
  });

  it("falls back to the postal code", () => {
    expect(buildQueries(extractFromText("Pincode 560034"))).toEqual(["560034, India"]);
  });
});
