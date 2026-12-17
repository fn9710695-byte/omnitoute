import "server-only";
import { haversineM, type LatLng } from "@/lib/geo/basics";
import { parseCoordinates, type ParsedCoordinate } from "@/lib/geo/coords";
import { decodeDigipin, formatDigipin } from "@/lib/geo/digipin";
import * as plus from "@/lib/geo/pluscode";
import { buildQueries, extractFromText, type Extracted } from "@/lib/extract";
import { expandMapShortLink } from "@/lib/geo/links";
import { ServiceError } from "@/lib/errors";
import { PRECISION_TEXT, SOURCE_LABEL, withDigipin, type LocationResult } from "@/lib/result";
import { reverseChain } from "@/lib/reverse";
import { rankCandidates, searchAll, type ApiErr } from "@/lib/search";
import { aiConfig } from "@/lib/ai/llm";
import { chooseCandidate, understandAddress, type ParsedAddress } from "@/lib/ai/address";

export { rankCandidates } from "@/lib/search";

export interface Analysis {
  ocrText: string;
  extracted: Extracted;
  queries: string[];
  primary: LocationResult | null;
  alternatives: LocationResult[];
  /** What happened, in order, in plain words. */
  steps: string[];
  warnings: string[];
  notes: string[];
  serviceErrors: ApiErr[];
  /** What the AI model (if any) read and chose. It never supplies coordinates. */
  ai?: { provider: string; model: string; parsed: ParsedAddress | null; choice: { index: number | null; reason: string } | null } | null;
}

function describeParsed(p: ParsedAddress): string {
  const parts: Array<[string, string | null]> = [
    ["business", p.businessName],
    ["house", p.houseNumber],
    ["building", p.building],
    ["street", p.street],
    ["area", p.locality],
    ["landmark", p.landmark],
    ["city", p.city],
    ["PIN", p.pincode],
  ];
  return parts.filter(([, v]) => v).map(([k, v]) => `${k} “${v}”`).join(", ") || p.cleaned;
}

/** Drop a repeat of the same service's answer within 15 m (the same answer found by two searches). */
function dedupe(list: LocationResult[]): LocationResult[] {
  const out: LocationResult[] = [];
  for (const c of list) {
    if (!out.some((o) => o.source === c.source && haversineM(o.location, c.location) < 15)) out.push(c);
  }
  return out;
}

const FORMAT_TEXT: Record<ParsedCoordinate["format"], string> = {
  decimal: "latitude/longitude numbers",
  dms: "degrees/minutes/seconds",
  maps_url_pin: "the pin inside a Google Maps link",
  maps_url_query: "a map link with coordinates",
  maps_url_viewport: "the map centre in a Google Maps link (not necessarily the pin)",
  plus_code: "a Plus Code",
};

/** Geoapify's reverse result in the shape the rest of the pipeline uses. */
export { geoapifyAsAddress } from "@/lib/reverse";

/** Add the nearest address to an exact point: Ola Maps, Geoapify, TomTom, LocationIQ, OpenCage, then Nominatim, whichever are configured. Optional; the point stands without it. */
async function addressFor(p: LatLng, errors: ApiErr[], steps: string[]) {
  const tries = reverseChain(p.lat, p.lng);
  for (const [name, run] of tries) {
    try {
      const rev = await run();
      if (rev && rev.results.length) {
        steps.push(`Asked ${name} for the address at these coordinates (status ${rev.status}).`);
        return { ...rev, by: name };
      }
    } catch (e) {
      if (e instanceof ServiceError) errors.push(e.toJSON());
      else throw e;
    }
  }
  steps.push(tries.length ? "No address could be added for this point." : "No address added: no address service is configured.");
  return null;
}

/** `kind` decides the wording: text read from a screenshot, or typed by the user. */
export async function analyzeText(ocrText: string, bias: LatLng | null, kind: "screenshot" | "text" = "screenshot"): Promise<Analysis> {
  const steps: string[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  const serviceErrors: ApiErr[] = [];
  const extracted = extractFromText(ocrText);
  const where = kind === "screenshot" ? "visible in the screenshot" : "in the text you entered";

  // 1) Expand any short Google Maps links; their full form carries the pin.
  let coords = [...extracted.coordinates];
  for (const link of extracted.shortMapLinks.slice(0, 2)) {
    const full = await expandMapShortLink(link).catch(() => null);
    if (full) {
      const found = parseCoordinates(full);
      steps.push(found.length ? `Opened the short link ${link} and found coordinates in it.` : `Opened the short link ${link}, but it had no coordinates.`);
      coords.push(...found);
    } else steps.push(`Couldn't open the short link ${link}.`);
  }
  coords = coords.filter((c) => c.format !== "plus_code" || plus.isFullCode(c.sourceText));

  // 2) Coordinates shown directly.
  if (coords.length) {
    const best = coords[0];
    const source = best.format.startsWith("maps_url") ? "screenshot_map_link" : best.format === "plus_code" ? "screenshot_plus_code" : "screenshot_coordinates";
    const explanation = [`Read from ${FORMAT_TEXT[best.format]} ${where}: “${best.sourceText}”. No geocoding service was used to find this point.`];
    let evidence: LocationResult["evidence"] = "strong";
    if (best.format === "maps_url_viewport") {
      evidence = "moderate";
      explanation.push("This is where the map was centred, which may not be the pin. Confirm it on the map.");
    }
    if (best.roundingErrorM > 30) {
      evidence = best.roundingErrorM > 200 ? "weak" : "moderate";
      explanation.push(`The numbers shown are rounded, so the point can be off by about ${best.roundingErrorM} m.`);
    }
    if (kind === "screenshot" && /gps|lat\s*-?\d/i.test(ocrText) && best.format === "decimal") {
      explanation.push("If this is a GPS camera photo, the coordinates mark where the photo was taken.");
    }
    const others = coords.slice(1).filter((c) => haversineM(c.location, best.location) > 30);
    if (others.length) warnings.push(`There are ${others.length + 1} different coordinate sets. Check which one is right.`);

    const rev = await addressFor(best.location, serviceErrors, steps);
    const top = rev?.results[0];
    if (top && extracted.postalCodes.length) {
      const pin = top.address_components.find((c) => c.types.includes("postal_code"))?.long_name;
      if (pin && !extracted.postalCodes.includes(pin)) {
        warnings.push(`The text mentions postal code ${extracted.postalCodes.join(", ")}, but the coordinates are in ${pin}.`);
        if (evidence === "strong") evidence = "moderate";
      }
    }
    const primary = withDigipin({
      source,
      location: best.location,
      formattedAddress: top?.formatted_address ?? null,
      name: null,
      placeId: top?.place_id ?? null,
      resultType: "SCREENSHOT",
      precision: PRECISION_TEXT.SCREENSHOT,
      types: top?.types ?? [],
      addressComponents: (top?.address_components ?? []).map((c) => ({ long: c.long_name, short: c.short_name, types: c.types })),
      serviceStatus: rev?.status ?? null,
      partialMatch: false,
      evidence,
      explanation: top ? [...explanation, `The address shown is ${rev!.by}'s nearest address to these coordinates.`] : explanation,
      readFrom: best.sourceText,
    });
    return { ocrText, extracted, queries: [], primary, alternatives: [], steps: [`Found ${FORMAT_TEXT[best.format]}.`, ...steps], warnings, notes, serviceErrors };
  }

  // 3) India Post DIGIPIN: decoded exactly, no service needed.
  if (extracted.digipins.length) {
    const code = extracted.digipins[0];
    const d = decodeDigipin(code);
    steps.push(`Found the DIGIPIN ${formatDigipin(code)} and decoded it.`);
    const rev = await addressFor(d.center, serviceErrors, steps);
    const top = rev?.results[0];
    if (extracted.digipins.length > 1) warnings.push(`There are ${extracted.digipins.length} DIGIPINs. The first one is used.`);
    const primary = withDigipin({
      source: "screenshot_digipin",
      location: d.center,
      formattedAddress: top?.formatted_address ?? null,
      name: null,
      placeId: top?.place_id ?? null,
      resultType: "DIGIPIN",
      precision: PRECISION_TEXT.DIGIPIN,
      types: top?.types ?? [],
      addressComponents: (top?.address_components ?? []).map((c) => ({ long: c.long_name, short: c.short_name, types: c.types })),
      serviceStatus: rev?.status ?? null,
      partialMatch: false,
      evidence: "strong",
      explanation: [
        `Decoded from the India Post DIGIPIN ${formatDigipin(code)} ${where}, using India Post's official method. The point is the centre of a cell about ${Math.round(d.halfCellM * 2)} m across.`,
        ...(top ? [`The address shown is ${rev!.by}'s nearest address to this point.`] : []),
      ],
      readFrom: formatDigipin(code),
    });
    return { ocrText, extracted, queries: [], primary, alternatives: [], steps, warnings, notes, serviceErrors };
  }

  // 4) Short Plus Code + a town name: decode against the town's location.
  if (extracted.plusCodes.short.length && extracted.addressLines.length) {
    const code = extracted.plusCodes.short[0];
    const town = extracted.addressLines.at(-1)!;
    try {
      const ref = await searchAll(town, bias, null);
      const refHit = ref.candidates[0];
      const refLoc = refHit?.location;
      const refBy = refHit ? SOURCE_LABEL[refHit.source] : "";
      if (refLoc) {
        const full = plus.recoverNearest(code, refLoc);
        const d = plus.decode(full);
        steps.push(`Decoded the Plus Code ${code} using the location of “${town}” from ${refBy}.`);
        const primary = withDigipin({
          source: "screenshot_plus_code",
          location: d.center,
          formattedAddress: null,
          name: null,
          placeId: null,
          resultType: "SCREENSHOT",
          precision: PRECISION_TEXT.SCREENSHOT,
          types: [],
          addressComponents: [],
          serviceStatus: null,
          partialMatch: false,
          evidence: "strong",
          explanation: [
            `Decoded from the Plus Code ${code} ${where} (full code ${full}). The code covers an area about ${Math.round(d.halfCellM * 2)} m across.`,
            `${refBy} was used only to locate “${town}”, which a short Plus Code needs.`,
          ],
          readFrom: code,
        });
        return { ocrText, extracted, queries: [], primary, alternatives: [], steps, warnings, notes, serviceErrors };
      }
    } catch (e) {
      if (e instanceof ServiceError) serviceErrors.push(e.toJSON());
      else throw e;
    }
  }

  // 5) Address, place name, landmark or postal code: ask the geocoding services.
  const baseQueries = kind === "text" ? [ocrText.trim().replace(/\s+/g, " ").slice(0, 400)] : buildQueries(extracted);
  if (!baseQueries.length) {
    if (extracted.looksLikeMapScreen) {
      warnings.push(
        "This looks like a map or location screen, but it shows no address, coordinates or link. The exact pin position can't be read from the picture. Search the address by hand, or ask the sender for a location link.",
      );
    }
    return { ocrText, extracted, queries: baseQueries, primary: null, alternatives: [], steps: ["No address, coordinates, link or place name could be read."], warnings, notes, serviceErrors, ai: null };
  }

  // 5a) If an AI key is set, let the model read the address into parts and cleaner searches.
  //     It never supplies coordinates: every point below comes from a geocoding service.
  const ai = aiConfig();
  let parsed: ParsedAddress | null = null;
  const addressText = kind === "text" ? baseQueries[0] : [extracted.placeName, ...extracted.addressLines].filter(Boolean).join(", ") || baseQueries[0];
  if (ai) {
    try {
      parsed = await understandAddress(addressText);
      steps.push(`${ai.label} read the address as: ${describeParsed(parsed)}.`);
    } catch (e) {
      if (e instanceof ServiceError) serviceErrors.push(e.toJSON() as ApiErr);
      notes.push("The AI step was skipped, so the address was searched as typed.");
    }
  }
  const queries = [...new Set([...(parsed?.queries ?? []), ...baseQueries])].slice(0, 3);

  // 5b) Search. With AI, the two most specific searches are both run (one after the other, to respect
  //     the services' per-second limits) and their answers kept side by side; nothing is averaged.
  let s = await searchAll(queries[0], bias, extracted.placeName);
  steps.push(`Searched ${s.asked.join(", ") || "no service"} for “${queries[0]}”.`, ...s.steps);
  if (queries[1] && (parsed || !s.candidates.length)) {
    const s2 = await searchAll(queries[1], bias, extracted.placeName);
    steps.push(`${s.candidates.length ? "Also searched" : "Nothing found, so searched again"} for “${queries[1]}”.`, ...s2.steps);
    s = { ...s2, candidates: dedupe([...s.candidates, ...s2.candidates]), errors: [...s.errors, ...s2.errors], notes: [...s.notes, ...s2.notes] };
    s.candidates = rankCandidates(s.candidates);
  }
  serviceErrors.push(...s.errors);
  notes.push(...s.notes);

  // 5c) PIN code check (no AI): a result in a different PIN code is a different place.
  const pin = parsed?.pincode ?? extracted.postalCodes[0] ?? null;
  if (pin && s.candidates.length) {
    const ok: LocationResult[] = [];
    const off: LocationResult[] = [];
    for (const c of s.candidates) {
      const cp = c.addressComponents.find((a) => a.types.includes("postal_code"))?.long.replace(/\s/g, "");
      if (cp && cp !== pin) {
        c.evidence = "weak";
        c.explanation.push(`This result is in PIN code ${cp}, but the address says ${pin}, so it is probably a different place.`);
        off.push(c);
      } else {
        if (cp === pin) c.explanation.push(`PIN code ${pin} matches the address.`);
        ok.push(c);
      }
    }
    if (off.length) steps.push(`Moved ${off.length} result(s) with a different PIN code to the end.`);
    s.candidates = [...ok, ...off];
  }

  // 5d) With AI: ask the model which real result refers to the same place. It can only reorder.
  let aiChoice: { index: number | null; reason: string } | null = null;
  if (ai && parsed && s.candidates.length > 1) {
    try {
      const pool = s.candidates.slice(0, 8);
      aiChoice = await chooseCandidate(
        parsed.cleaned,
        pool.map((c) => ({ label: [c.name, c.formattedAddress].filter(Boolean).join(", ") || "(no address)", source: SOURCE_LABEL[c.source], precision: c.precision })),
      );
      if (aiChoice.index != null) {
        const pick = pool[aiChoice.index];
        const samePinProblem = pick.explanation.some((x) => x.includes("probably a different place"));
        if (!samePinProblem) {
          s.candidates = [pick, ...s.candidates.filter((c) => c !== pick)];
          pick.explanation.push(`${ai.label} judged this the best match for the address: ${aiChoice.reason} The point itself is ${SOURCE_LABEL[pick.source]}'s, unchanged.`);
          steps.push(`${ai.label} compared ${pool.length} results and picked the ${SOURCE_LABEL[pick.source]} result.`);
        }
      } else {
        steps.push(`${ai.label} compared the results and found none that clearly matches the address: ${aiChoice.reason}`);
        warnings.push("None of the results clearly matches this address. Check the pin on the map, or ask the customer for their location.");
      }
    } catch (e) {
      if (e instanceof ServiceError) serviceErrors.push(e.toJSON() as ApiErr);
    }
  }

  const primary = s.candidates[0] ?? null;
  if (primary && kind === "screenshot") {
    if (extracted.looksLikeMapScreen && !extracted.addressLines.length) {
      primary.evidence = "weak";
      primary.explanation.push("The screenshot is a map with a pin; this result comes from the text around it, not the pin's exact position. Confirm on the map.");
    }
    primary.explanation.unshift("Found by searching with text read from the screenshot.");
  }
  return { ocrText, extracted, queries, primary, alternatives: s.candidates.slice(1, 6), steps, warnings, notes, serviceErrors, ai: ai ? { provider: ai.label, model: ai.model, parsed, choice: aiChoice } : null };
}
