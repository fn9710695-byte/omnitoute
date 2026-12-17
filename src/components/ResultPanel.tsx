"use client";

import Link from "next/link";
import { useState } from "react";
import type { ServiceErr, LocationResult, Outcome } from "@/lib/client/types";
import { formatDigipin } from "@/lib/geo/digipin";
import { SOURCE_LABEL } from "@/lib/result";

const SERVICE_BADGE: Partial<Record<LocationResult["source"], string>> = {
  geoapify: "Geoapify result",
  ola_maps: "Ola Maps result",
  locationiq: "LocationIQ result",
  tomtom: "TomTom result",
  opencage: "OpenCage result",
  nominatim: "OpenStreetMap result",
};

/** Message the rider sends the customer; the /share page captures the phone's GPS with permission. */
export function AskCustomer() {
  const [state, setState] = useState<string | null>(null);
  const link = typeof window !== "undefined" ? `${window.location.origin}/share` : "/share";
  const message = `Hi, I'm your delivery partner. Please open this link and tap "Share my location" so I can reach your door exactly: ${link}`;
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
      <p className="font-semibold text-amber-900">Need the exact door?</p>
      <p className="mt-0.5 text-amber-900">Ask the customer to share their phone&rsquo;s location. They get a link, tap once, and send back exact coordinates and a DIGIPIN.</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(message)}`}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-11 items-center justify-center rounded-xl bg-omni px-3 font-semibold text-white hover:bg-omni-dark"
        >
          Send on WhatsApp
        </a>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(message);
              setState("Copied");
            } catch {
              setState("Copy blocked");
            }
            setTimeout(() => setState(null), 1500);
          }}
          className="min-h-11 rounded-xl border border-neutral-300 bg-white px-3 font-semibold hover:border-omni"
        >
          {state ?? "Copy message"}
        </button>
      </div>
    </div>
  );
}



const EVIDENCE: Record<LocationResult["evidence"], { text: string; cls: string }> = {
  strong: { text: "Strong evidence", cls: "bg-omni/10 text-omni-dark border-omni/30" },
  moderate: { text: "Moderate evidence: check the pin", cls: "bg-amber-50 text-amber-800 border-amber-300" },
  weak: { text: "Weak evidence: confirm on the map", cls: "bg-red-50 text-red-700 border-red-300" },
};

function useCopy() {
  const [done, setDone] = useState<string | null>(null);
  return {
    done,
    copy: async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setDone(key);
        setTimeout(() => setDone(null), 1500);
      } catch {
        window.prompt("Copy this:", text);
      }
    },
  };
}

export function ServiceErrors({ errors }: { errors: ServiceErr[] }) {
  if (!errors.length) return null;
  const seen = new Set<string>();
  const unique = errors.filter((e) => (seen.has(e.apiLabel + e.status) ? false : (seen.add(e.apiLabel + e.status), true)));
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
      <p className="font-semibold text-red-800">A map service returned an error</p>
      <ul className="mt-2 space-y-2">
        {unique.map((e, i) => (
          <li key={i}>
            <span className="font-semibold">{e.apiLabel}</span>: <code className="rounded bg-white px-1">{e.status}</code>
            {e.httpStatus ? ` (HTTP ${e.httpStatus})` : ""}
            {e.message && <span className="block text-red-700">{e.message}</span>}
            <span className="block text-neutral-800">{e.hint}</span>
          </li>
        ))}
      </ul>
      <Link href="/diagnostics" className="mt-3 inline-block font-semibold text-omni underline">
        Run API diagnostics
      </Link>
    </div>
  );
}

interface Props {
  outcome: Outcome;
  onPickAlternative: (i: number) => void;
  onSearchAnother: () => void;
  onUploadAnother: () => void;
}

export function ResultPanel({ outcome, onPickAlternative, onSearchAnother, onUploadAnother }: Props) {
  const { copy, done } = useCopy();
  const r = outcome.primary;

  const actions = (
    <div className="grid grid-cols-2 gap-2">
      <button onClick={onSearchAnother} className="min-h-11 rounded-xl border border-neutral-300 px-3 text-sm font-semibold hover:border-omni">
        Search another location
      </button>
      <button onClick={onUploadAnother} className="min-h-11 rounded-xl border border-neutral-300 px-3 text-sm font-semibold hover:border-omni">
        Upload another screenshot
      </button>
    </div>
  );

  if (!r) {
    return (
      <section className="space-y-3" aria-live="polite">
        <ServiceErrors errors={outcome.serviceErrors} />
        {!outcome.serviceErrors.length && (
          <div className="rounded-xl border border-neutral-200 p-4">
            <p className="font-semibold">No location found for {outcome.kind === "screenshot" ? "this screenshot" : `“${outcome.label}”`}</p>
            <p className="mt-1 text-sm text-neutral-600">
              {outcome.kind === "screenshot"
                ? "No address, coordinates, map link or place name could be read. Try a sharper screenshot that shows the address, or search it by hand."
                : "Add a locality, city or postal code, or try the shop or building name."}
            </p>
          </div>
        )}
        <Notes items={outcome.notes} />
        <AskCustomer />
        {outcome.screenshot && <ScreenshotDetails info={outcome.screenshot} />}
        {actions}
      </section>
    );
  }

  const lat = r.location.lat.toFixed(6);
  const lng = r.location.lng.toFixed(6);
  const ev = EVIDENCE[r.evidence];
  const fromShot = r.source.startsWith("screenshot_");
  const manual = r.source === "manual_adjustment";
  const exactLabel =
    r.source === "screenshot_digipin" ? "DIGIPIN: exact cell" : outcome.kind === "screenshot" ? "Screenshot-provided coordinates" : "Coordinates you provided";

  return (
    <section className="space-y-4" aria-live="polite">
      <div className="rounded-2xl border border-neutral-200 p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${manual ? "border-amber-300 bg-amber-50 text-amber-800" : fromShot ? "border-black bg-black text-white" : "border-omni/30 bg-omni/10 text-omni-dark"}`}>
            {manual ? "Manually adjusted · unverified" : fromShot ? exactLabel : (SERVICE_BADGE[r.source] ?? "Map service result")}
          </span>
          {!manual && <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${ev.cls}`}>{ev.text}</span>}
        </div>

        <h2 className="mt-3 text-lg font-bold leading-snug">{r.name ?? r.formattedAddress ?? "Address not available"}</h2>
        {r.name && r.formattedAddress && <p className="text-sm text-neutral-600">{r.formattedAddress}</p>}
        {manual && r.formattedAddress && <p className="text-xs text-neutral-500">Nearest known address to the adjusted pin.</p>}

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <div>
            <dt className="text-neutral-500">Latitude</dt>
            <dd className="font-mono text-base font-semibold tabular-nums">{lat}</dd>
          </div>
          <div>
            <dt className="text-neutral-500">Longitude</dt>
            <dd className="font-mono text-base font-semibold tabular-nums">{lng}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-neutral-500">Location precision</dt>
            <dd className="font-medium">{r.precision}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-neutral-500">Source of coordinates</dt>
            <dd className="font-medium">{SOURCE_LABEL[r.source]}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-neutral-500">India Post DIGIPIN</dt>
            <dd className="flex items-center gap-2">
              <span className="font-mono text-base font-semibold tracking-wide">{r.digipin ? formatDigipin(r.digipin) : "Outside India"}</span>
              {r.digipin && (
                <button onClick={() => copy("d", r.digipin!)} className="rounded-lg border border-neutral-300 px-2 py-1 text-xs font-semibold hover:border-omni">
                  {done === "d" ? "Copied" : "Copy"}
                </button>
              )}
            </dd>
          </div>
          {r.readFrom && (
            <div className="col-span-2">
              <dt className="text-neutral-500">{outcome.kind === "screenshot" ? "Read from the screenshot" : "Read from your text"}</dt>
              <dd className="break-all font-mono text-xs">{r.readFrom}</dd>
            </div>
          )}
          <div>
            <dt className="text-neutral-500">Result type</dt>
            <dd className="font-medium">{r.resultType}</dd>
          </div>
          <div>
            <dt className="text-neutral-500">Lookup status</dt>
            <dd className="font-medium">{r.serviceStatus ?? (r.source.startsWith("screenshot") || r.source === "manual_adjustment" ? "No service used for this point" : "OK")}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-neutral-500">Place ID</dt>
            <dd className="break-all font-mono text-xs">{r.placeId ?? "Not available"}</dd>
          </div>
        </dl>

        <div className="mt-4">
          <p className="text-sm font-semibold">Why this result</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-neutral-700">
            {r.explanation.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button onClick={() => copy("c", `${lat},${lng}`)} className="min-h-11 rounded-xl bg-omni px-3 text-sm font-semibold text-white hover:bg-omni-dark">
            {done === "c" ? "Copied" : "Copy coordinates"}
          </button>
          <button
            onClick={() => copy("a", [r.name, r.formattedAddress].filter(Boolean).join(", ") || `${lat},${lng}`)}
            className="min-h-11 rounded-xl border border-neutral-300 px-3 text-sm font-semibold hover:border-omni"
          >
            {done === "a" ? "Copied" : "Copy address"}
          </button>
          <a
            href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=19/${lat}/${lng}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center justify-center rounded-xl border border-neutral-300 px-3 text-sm font-semibold hover:border-omni"
          >
            Open in OpenStreetMap
          </a>
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-11 items-center justify-center rounded-xl border border-neutral-300 px-3 text-sm font-semibold hover:border-omni"
          >
            Directions (Google Maps app)
          </a>
        </div>

        {r.source === "geoapify" && (
          <p className="mt-3 text-xs text-neutral-500">
            <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer" className="underline">
              Powered by Geoapify
            </a>{" "}
            · Map data © OpenStreetMap contributors
          </p>
        )}

        {r.source === "nominatim" && (
          <p className="mt-3 text-xs text-neutral-500">
            Search by OpenStreetMap Nominatim · Data ©{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">
              OpenStreetMap contributors
            </a>
          </p>
        )}
        {r.source === "opencage" && (
          <p className="mt-3 text-xs text-neutral-500">
            Geocoding by{" "}
            <a href="https://opencagedata.com/" target="_blank" rel="noreferrer" className="underline">
              OpenCage
            </a>{" "}
            · Data © OpenStreetMap contributors and others
          </p>
        )}
        {r.source === "locationiq" && (
          <p className="mt-3 text-xs text-neutral-500">
            <a href="https://locationiq.com/" target="_blank" rel="noreferrer" className="underline">
              Search by LocationIQ.com
            </a>{" "}
            · Map data © OpenStreetMap contributors
          </p>
        )}

        {r.addressComponents.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer font-semibold">Address components ({r.addressComponents.length})</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-neutral-500">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Value</th>
                    <th className="py-1 font-medium">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {r.addressComponents.map((c, i) => (
                    <tr key={i} className="border-t border-neutral-100">
                      <td className="py-1 pr-3">{c.long}</td>
                      <td className="py-1 text-neutral-500">{c.types.filter((t) => t !== "political").join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>

      {!manual && r.evidence !== "strong" && <AskCustomer />}

      {outcome.alternatives.length > 0 && (
        <div className="rounded-2xl border border-neutral-200 p-4">
          <p className="font-semibold">Other matches</p>
          <p className="text-xs text-neutral-500">Numbered pins on the map. Tap one to use it instead.</p>
          <ul className="mt-2 divide-y divide-neutral-100">
            {outcome.alternatives.map((a, i) => (
              <li key={i}>
                <button onClick={() => onPickAlternative(i)} className="flex w-full items-start gap-3 py-2.5 text-left hover:bg-neutral-50">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-neutral-400 text-xs font-bold">{i + 2}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{a.name ?? a.formattedAddress}</span>
                    <span className="block text-xs text-neutral-500">
                      {SOURCE_LABEL[a.source]} · {a.resultType}
                      {a.partialMatch ? " · partial match" : ""}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Notes items={outcome.notes} />
      <ServiceErrors errors={outcome.serviceErrors} />
      {outcome.screenshot && <ScreenshotDetails info={outcome.screenshot} />}
      {actions}
    </section>
  );
}

function Notes({ items }: { items?: string[] }) {
  if (!items?.length) return null;
  return (
    <div className="space-y-2">
      {items.map((n, i) => (
        <p key={i} className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
          {n}
        </p>
      ))}
    </div>
  );
}

function ScreenshotDetails({ info }: { info: NonNullable<Outcome["screenshot"]> }) {
  return (
    <div className="space-y-2">
      {info.warnings.map((w, i) => (
        <p key={i} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {w}
        </p>
      ))}
      <details className="rounded-xl border border-neutral-200 p-3 text-sm">
        <summary className="cursor-pointer font-semibold">What was read from the screenshot</summary>
        <div className="mt-2 space-y-2">
          {(info.apps.length > 0 || info.looksLikeMapScreen) && (
            <p className="text-neutral-600">
              {info.looksLikeMapScreen ? "Looks like a map or location screen. " : ""}
              {info.apps.length ? `Signs of: ${info.apps.join(", ")}.` : ""}
            </p>
          )}
          {info.steps.length > 0 && (
            <ul className="list-disc pl-5 text-neutral-700">
              {info.steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
          {info.queries.length > 0 && <p className="text-neutral-600">Searches built: {info.queries.map((q) => `“${q}”`).join("; ")}</p>}
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-neutral-50 p-2 text-xs">{info.ocrText || "(no text found)"}</pre>
        </div>
      </details>
    </div>
  );
}
