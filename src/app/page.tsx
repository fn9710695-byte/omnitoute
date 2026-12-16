"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";
import { Header } from "@/components/Header";
import { ResultPanel } from "@/components/ResultPanel";
import { SearchBox, type SearchHandle } from "@/components/SearchBox";
import { UploadBox, type UploadHandle } from "@/components/UploadBox";
import type { LatLng } from "@/lib/geo/basics";
import { encodeDigipin } from "@/lib/geo/digipin";
import { postJson, type ServiceErr, type LocationResult, type Outcome } from "@/lib/client/types";

const MapPanel = dynamic(() => import("@/components/MapPanel").then((m) => m.MapPanel), { ssr: false });

type Mode = "search" | "upload";

export default function Home() {
  const [mode, setMode] = useState<Mode>("search");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<{ msg: string; service?: ServiceErr } | null>(null);
  const searchRef = useRef<SearchHandle>(null);
  const uploadRef = useRef<UploadHandle>(null);

  const fail = (e: unknown) => {
    const err = e as Error & { service?: ServiceErr };
    setError({ msg: navigator.onLine ? err.message : "You're offline. Reconnect and try again.", service: err.service });
  };

  async function search(text: string) {
    setBusy(true);
    setError(null);
    setProgress("Searching TomTom, LocationIQ, OpenCage and Geoapify…");
    try {
      const r = await postJson<{
        primary: LocationResult | null;
        alternatives: LocationResult[];
        serviceErrors: ServiceErr[];
        notes: string[];
        warnings: string[];
        steps: string[];
        status: string;
      }>("/api/geocode", { address: text });
      setOutcome({ kind: "search", label: text, primary: r.primary, alternatives: r.alternatives, serviceErrors: r.serviceErrors, notes: [...r.warnings, ...r.notes], status: r.status });
    } catch (e) {
      setOutcome(null);
      fail(e);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    setOutcome(null);
    setProgress("Reading text from the screenshot…");
    const slow = setTimeout(() => setProgress("Looking up what was found…"), 2500);
    try {
      const form = new FormData();
      form.append("image", file);
      const r = await fetch("/api/analyze-screenshot", { method: "POST", body: form });
      const j = await r.json().catch(() => ({ error: "The server sent an unreadable reply." }));
      if (!r.ok) throw new Error(j.error ?? `Upload failed (${r.status})`);
      setOutcome({
        kind: "screenshot",
        label: file.name,
        primary: j.primary,
        alternatives: j.alternatives ?? [],
        serviceErrors: j.serviceErrors ?? [],
        notes: j.notes ?? [],
        status: j.status,
        screenshot: {
          ocrText: j.ocrText,
          queries: j.queries ?? [],
          steps: j.steps ?? [],
          warnings: j.warnings ?? [],
          apps: j.extracted?.apps ?? [],
          looksLikeMapScreen: !!j.extracted?.looksLikeMapScreen,
        },
      });
    } catch (e) {
      fail(e);
    } finally {
      clearTimeout(slow);
      setBusy(false);
      setProgress(null);
    }
  }

  // Marker dragged or map tapped: the point is now the user's, and unverified.
  const adjust = useCallback(async (p: LatLng) => {
    setOutcome((o) =>
      o && o.primary
        ? {
            ...o,
            primary: {
              ...o.primary,
              source: "manual_adjustment",
              location: p,
              resultType: "MANUAL",
              precision: "Set by hand on the map",
              evidence: "weak",
              serviceStatus: null,
              placeId: null,
              name: null,
              partialMatch: false,
              readFrom: undefined,
              digipin: encodeDigipin(p),
              explanation: ["You moved the marker by hand. These coordinates are manually adjusted and unverified."],
              formattedAddress: null,
              addressComponents: [],
              types: [],
            },
          }
        : o,
    );
    try {
      const r = await postJson<{ status: string; results: LocationResult[] }>("/api/reverse-geocode", p);
      const top = r.results[0];
      setOutcome((o) =>
        o?.primary && o.primary.source === "manual_adjustment" && o.primary.location.lat === p.lat && o.primary.location.lng === p.lng
          ? { ...o, primary: { ...o.primary, formattedAddress: top?.formattedAddress ?? null, addressComponents: top?.addressComponents ?? [], serviceStatus: r.status } }
          : o,
      );
    } catch {
      /* the coordinates still stand without an address */
    }
  }, []);

  const pickAlternative = useCallback((i: number) => {
    setOutcome((o) => {
      if (!o?.primary) return o;
      const alts = [...o.alternatives];
      const [chosen] = alts.splice(i, 1, o.primary);
      return { ...o, primary: chosen, alternatives: alts };
    });
  }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      <Header active="home" />
      <main className="mx-auto grid w-full max-w-[1400px] flex-1 grid-cols-1 lg:grid-cols-[440px_minmax(0,1fr)]">
        <section className="order-2 space-y-4 p-4 lg:order-1 lg:max-h-[calc(100dvh-65px)] lg:overflow-y-auto">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Find exact coordinates</h1>
            <p className="text-sm text-neutral-600">Search an address or upload a location screenshot. Every result shows where its coordinates came from.</p>
          </div>

          <div role="tablist" className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1 text-sm font-semibold">
            {(["search", "upload"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`min-h-10 rounded-lg ${mode === m ? "bg-white text-omni-dark shadow-sm" : "text-neutral-600"}`}
              >
                {m === "search" ? "Search address" : "Upload screenshot"}
              </button>
            ))}
          </div>

          <div hidden={mode !== "search"}>
            <SearchBox
              ref={searchRef}
              busy={busy}
              onBusy={setBusy}
              onSearch={search}
              onPicked={(r, label, err) => {
                if (err) {
                  setOutcome(null);
                  fail(err);
                } else setOutcome({ kind: "suggestion", label, primary: r, alternatives: [], serviceErrors: [], status: r ? "OK" : "ZERO_RESULTS" });
              }}
            />
          </div>
          <div hidden={mode !== "upload"}>
            <UploadBox ref={uploadRef} busy={busy} onFile={upload} />
          </div>

          {progress && (
            <p className="flex items-center gap-2 text-sm font-medium text-neutral-600" role="status">
              <span className="size-4 animate-spin rounded-full border-2 border-omni border-r-transparent" /> {progress}
            </p>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm">
              <p className="font-semibold text-red-800">{error.service ? `${error.service.apiLabel}: ${error.service.status}` : "Something went wrong"}</p>
              <p className="mt-1 text-neutral-800">{error.msg}</p>
              {error.service?.message && <p className="mt-1 text-red-700">{error.service.message}</p>}
              <a href="/diagnostics" className="mt-2 inline-block font-semibold text-omni underline">
                Run API diagnostics
              </a>
            </div>
          )}

          {outcome ? (
            <ResultPanel
              outcome={outcome}
              onPickAlternative={pickAlternative}
              onSearchAnother={() => {
                setMode("search");
                setOutcome(null);
                setError(null);
                setTimeout(() => searchRef.current?.clear(), 0);
              }}
              onUploadAnother={() => {
                setMode("upload");
                setOutcome(null);
                setError(null);
                setTimeout(() => uploadRef.current?.open(), 0);
              }}
            />
          ) : (
            !busy &&
            !error && (
              <div className="rounded-2xl border border-dashed border-neutral-300 p-5 text-sm text-neutral-600">
                <p className="font-semibold text-neutral-900">No location yet</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>Type a shop, building, street, landmark or postal code and pick a suggestion.</li>
                  <li>Or upload a screenshot from Google Maps, WhatsApp, Zomato, Swiggy, Uber, Ola or Pidge.</li>
                  <li>Screenshots that show coordinates, a map link or a Plus Code give the exact point.</li>
                </ul>
              </div>
            )
          )}
        </section>

        <section className="order-1 h-[46dvh] border-b border-neutral-200 lg:order-2 lg:h-[calc(100dvh-65px)] lg:border-b-0 lg:border-l">
          <MapPanel primary={outcome?.primary ?? null} alternatives={outcome?.alternatives ?? []} onAdjust={adjust} onPickAlternative={pickAlternative} />
        </section>
      </main>
    </div>
  );
}
