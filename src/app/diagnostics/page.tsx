"use client";

import { useCallback, useEffect, useState } from "react";
import { Header } from "@/components/Header";

const MAP_STYLE = process.env.NEXT_PUBLIC_MAP_STYLE?.trim().toLowerCase() || "";
const GEOAPIFY_MAP_KEY = process.env.NEXT_PUBLIC_GEOAPIFY_MAP_KEY?.trim() || "";

interface Check {
  label: string;
  ok: boolean;
  status: string;
  httpStatus: number | null;
  message: string;
  hint: string;
  ms: number;
}
type KeyHint = { length: number; endsWith: string } | null;
interface Diag {
  ai: { provider: string; model: string; key: KeyHint } | null;
  ola: KeyHint;
  geoapify: KeyHint;
  locationiq: KeyHint;
  tomtom: KeyHint;
  opencage: KeyHint;
  nominatim: boolean;
  checks: Check[];
  checkedAt: string;
}

const SERVICES: Array<{ key: "ola" | "locationiq" | "geoapify" | "tomtom" | "opencage"; label: string; unset: string; note?: string }> = [
  { key: "ola", label: "Ola Maps (OLA_MAPS_API_KEY)", unset: "Not set. Add an API key from maps.olakrutrim.com → your project → Credentials (100,000 free requests per API a month)." },
  { key: "locationiq", label: "LocationIQ (LOCATIONIQ_API_KEY)", unset: "Not set. Add an access token from my.locationiq.com → Access Tokens (5,000 free requests a day)." },
  { key: "geoapify", label: "Geoapify (GEOAPIFY_API_KEY)", unset: "Not set. Add a key from myprojects.geoapify.com → API Keys (3,000 free credits a day)." },
  { key: "tomtom", label: "TomTom (TOMTOM_API_KEY)", unset: "Not set. Add a key from developer.tomtom.com → Dashboard → Keys (20,000 free geocoding requests a month)." },
  { key: "opencage", label: "OpenCage (OPENCAGE_API_KEY)", unset: "Not set. Add a key from opencagedata.com (2,500 free requests a day, testing only).", note: " The free trial is for testing only." },
];

const FIXES: Array<[string, string]> = [
  ["AI HTTP 401/403", "The AI provider refused the key. Check the key in your host's settings."],
  ["AI HTTP 404 or model error", "Your AI account can't use the default model. Set OPENAI_MODEL, GEMINI_MODEL or ANTHROPIC_MODEL to one it can use."],
  ["AI HTTP 429", "The AI provider's limit or credit is used up. Address search keeps working without AI."],
  ["Ola Maps HTTP 401/403", "The key is wrong or restricted. Copy the API Key (not the client ID or secret) from maps.olakrutrim.com → Credentials into OLA_MAPS_API_KEY, with no website or IP restriction."],
  ["LocationIQ HTTP 401", "The token is wrong, or not active until you confirm your email. Copy it from my.locationiq.com → Access Tokens into LOCATIONIQ_API_KEY."],
  ["LocationIQ HTTP 429", "The free plan's limit was hit: 2 requests a second, or 5,000 a day."],
  ["Geoapify HTTP 401/403", "The key is wrong or restricted. Copy it from myprojects.geoapify.com → API Keys into GEOAPIFY_API_KEY, without website or IP restrictions."],
  ["Geoapify HTTP 429", "The free plan's 3,000 daily credits (5 a second) are used up. Wait until tomorrow or upgrade."],
  ["TomTom HTTP 403", "The key is wrong, or the Search API isn't enabled for it. Check developer.tomtom.com → Dashboard → Keys."],
  ["OpenCage HTTP 401/403", "The key is wrong. Copy it from opencagedata.com → Dashboard into OPENCAGE_API_KEY."],
  ["OpenCage HTTP 402", "The free 2,500 daily requests are used up. It resets at midnight UTC."],
  ["Nominatim HTTP 403/429", "OpenStreetMap's free server limited this app. Turn NOMINATIM_ENABLED off and rely on your keyed services."],
  ["ZERO_RESULTS", "Not an error: the service found no match for the test address."],
];

export default function Diagnostics() {
  const [diag, setDiag] = useState<Diag | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/diagnostics", { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setDiag(j);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    run();
  }, [run]);

  const anyKey = !!diag && (diag.ola || diag.locationiq || diag.geoapify || diag.tomtom || diag.opencage || diag.nominatim);

  const Row = ({ label, ok, children }: { label: string; ok: boolean | null; children: React.ReactNode }) => (
    <li className="flex gap-3 border-t border-neutral-100 py-3 first:border-t-0">
      <span className={`mt-1 size-3 shrink-0 rounded-full ${ok === null ? "bg-neutral-300" : ok ? "bg-omni" : "bg-red-600"}`} aria-hidden />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="font-semibold">
          {label} <span className="sr-only">{ok === null ? "not set" : ok ? "working" : "problem"}</span>
        </p>
        <div className="text-sm text-neutral-700">{children}</div>
      </div>
    </li>
  );

  return (
    <div className="min-h-dvh">
      <Header active="diagnostics" />
      <main className="mx-auto max-w-3xl space-y-6 p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">API diagnostics</h1>
            <p className="text-sm text-neutral-600">Live checks against each service you&rsquo;ve set up. Keys are never shown in full.</p>
          </div>
          <button onClick={run} disabled={loading} className="min-h-11 rounded-xl bg-omni px-4 font-semibold text-white disabled:opacity-50">
            {loading ? "Checking…" : "Run checks again"}
          </button>
        </div>

        {err && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Diagnostics failed: {err}</p>}
        {diag && !anyKey && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
            No service is set up yet. Add at least one key in Render → your service → Environment, then redeploy.
          </p>
        )}

        <ul className="rounded-2xl border border-neutral-200 px-4">
          <Row label="AI address reading (OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY)" ok={diag ? (diag.ai ? true : null) : null}>
            {!diag
              ? "Checking…"
              : diag.ai
                ? `${diag.ai.provider}, model ${diag.ai.model}. Key: ${diag.ai.key?.length} characters, ending in “${diag.ai.key?.endsWith}”. It reads and compares addresses; coordinates always come from the map services.`
                : "Not set. Add an AI key to have addresses read into parts, searched more precisely, and the best match picked. Optional."}
          </Row>
          {SERVICES.map((s) => {
            const k = diag?.[s.key];
            return (
              <Row key={s.key} label={s.label} ok={diag ? (k ? true : null) : null}>
                {!diag ? "Checking…" : k ? `Configured: ${k.length} characters, ending in “${k.endsWith}”.${s.note ?? ""}` : s.unset}
              </Row>
            );
          })}
          <Row label="OpenStreetMap Nominatim (NOMINATIM_ENABLED)" ok={diag ? (diag.nominatim ? true : null) : null}>
            {!diag ? (
              "Checking…"
            ) : diag.nominatim ? (
              "On. Used only when no other service finds a match, at most one request a second, never for suggestions."
            ) : (
              <>
                Off. Set NOMINATIM_ENABLED=1 to use it as a last resort. Read its rules first:{" "}
                <a className="underline" href="https://operations.osmfoundation.org/policies/nominatim" target="_blank" rel="noreferrer">
                  Nominatim usage policy
                </a>
                .
              </>
            )}
          </Row>
          {diag?.checks.map((c) => (
            <Row key={c.label} label={c.label} ok={c.ok}>
              <p>
                Status <code className="rounded bg-neutral-100 px-1">{c.status}</code>
                {c.httpStatus ? ` · HTTP ${c.httpStatus}` : ""} · {c.ms} ms
              </p>
              {c.message && <p className="text-red-700">{c.message}</p>}
              <p>{c.hint}</p>
            </Row>
          ))}
          <Row label="Map" ok={true}>
            {MAP_STYLE !== "osm" && GEOAPIFY_MAP_KEY
              ? `Geoapify map (uses NEXT_PUBLIC_GEOAPIFY_MAP_KEY, ending in “${GEOAPIFY_MAP_KEY.slice(-4)}”). If the map is blank, check this website is allowed for that key in your Geoapify project.`
              : "Free OpenStreetMap map (OpenFreeMap). No key needed. Add NEXT_PUBLIC_GEOAPIFY_MAP_KEY to use Geoapify's map."}
          </Row>
        </ul>

        <section className="space-y-3 text-sm text-neutral-800">
          <h2 className="text-lg font-bold">Fixing common errors</h2>
          <dl className="space-y-3">
            {FIXES.map(([t, d]) => (
              <div key={t}>
                <dt className="font-semibold">{t}</dt>
                <dd className="text-neutral-600">{d}</dd>
              </div>
            ))}
          </dl>
          {diag && <p className="text-xs text-neutral-500">Last checked {new Date(diag.checkedAt).toLocaleString()}.</p>}
        </section>
      </main>
    </div>
  );
}
