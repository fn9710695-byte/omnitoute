"use client";

import { useEffect, useRef, useState } from "react";
import { encodeDigipin, formatDigipin } from "@/lib/geo/digipin";

type State =
  | { kind: "idle" }
  | { kind: "finding"; accuracy: number | null }
  | { kind: "ready"; lat: number; lng: number; accuracy: number }
  | { kind: "error"; message: string };

const GOOD_M = 20;
const MAX_WAIT_S = 25;

/**
 * Customer-facing: asks this phone for its GPS position (the browser shows a permission prompt),
 * waits up to 25 s for ±20 m, then lets the customer send it. Nothing is stored by this page.
 */
export function ShareLocation() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const watch = useRef<number | null>(null);
  const best = useRef<GeolocationPosition | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => stop(), []);

  function stop() {
    if (watch.current != null) navigator.geolocation.clearWatch(watch.current);
    if (timer.current) clearTimeout(timer.current);
    watch.current = null;
  }

  function finish() {
    stop();
    const p = best.current;
    if (p) setState({ kind: "ready", lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy });
    else setState({ kind: "error", message: "Couldn't get your location. Step near a window or outside and try again." });
  }

  function start() {
    if (!("geolocation" in navigator)) {
      setState({ kind: "error", message: "This browser can't share location. Send your location from WhatsApp instead." });
      return;
    }
    best.current = null;
    setState({ kind: "finding", accuracy: null });
    timer.current = setTimeout(finish, MAX_WAIT_S * 1000);
    watch.current = navigator.geolocation.watchPosition(
      (pos) => {
        if (!best.current || pos.coords.accuracy < best.current.coords.accuracy) best.current = pos;
        if (best.current.coords.accuracy <= GOOD_M) finish();
        else setState({ kind: "finding", accuracy: best.current.coords.accuracy });
      },
      (err) => {
        stop();
        setState({
          kind: "error",
          message:
            err.code === err.PERMISSION_DENIED
              ? "Location permission is blocked. Allow location for this site in your browser settings, then try again."
              : "Couldn't get your location. Turn on GPS and try again.",
        });
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: MAX_WAIT_S * 1000 },
    );
  }

  const ready = state.kind === "ready" ? state : null;
  const digipin = ready ? encodeDigipin(ready) : null;
  const link = ready ? `https://www.google.com/maps/search/?api=1&query=${ready.lat.toFixed(6)},${ready.lng.toFixed(6)}` : "";
  const message = ready
    ? `My exact delivery location (accurate to about ${Math.round(ready.accuracy)} m): ${link}${digipin ? `\nDIGIPIN: ${formatDigipin(digipin)}` : ""}`
    : "";

  return (
    <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
      <div className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-xl bg-omni text-lg font-extrabold text-white">O</span>
        <span className="text-sm font-semibold text-neutral-500">OMNI · Deliver • Earn • Grow</span>
      </div>
      <h1 className="mt-4 text-3xl font-extrabold leading-tight tracking-tight">Share your delivery location</h1>
      <p className="mt-2 text-neutral-600">Your delivery partner will come to the exact spot where you are now. Stand at your door or gate for the best result.</p>

      {state.kind === "idle" && (
        <button onClick={start} className="mt-5 min-h-14 w-full rounded-2xl bg-omni text-lg font-bold text-white hover:bg-omni-dark">
          Share my location
        </button>
      )}

      {state.kind === "finding" && (
        <div className="mt-5 flex items-center gap-3 font-semibold" role="status">
          <span className="size-5 animate-ping rounded-full bg-omni" aria-hidden />
          {state.accuracy == null ? "Finding you…" : `Getting more precise: ±${Math.round(state.accuracy)} m`}
        </div>
      )}

      {ready && (
        <div className="mt-5 space-y-3">
          <p>
            Found you, accurate to about <strong>{Math.round(ready.accuracy)} m</strong>.
            {ready.accuracy > 30 && " If you're indoors, step outside and try again for a closer fix."}
          </p>
          {digipin && (
            <p className="rounded-xl bg-neutral-50 px-3 py-2 text-sm">
              Your DIGIPIN: <span className="font-mono text-base font-bold tracking-wide">{formatDigipin(digipin)}</span>
            </p>
          )}
          <a
            href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-14 w-full items-center justify-center rounded-2xl bg-omni text-lg font-bold text-white hover:bg-omni-dark"
          >
            Send on WhatsApp
          </a>
          <button
            onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ text: message });
                else await navigator.clipboard.writeText(message);
              } catch {
                /* cancelled */
              }
            }}
            className="min-h-12 w-full rounded-2xl border border-neutral-300 font-semibold hover:border-omni"
          >
            Share another way
          </button>
          <button onClick={start} className="w-full text-sm font-semibold text-omni underline">
            Try again for a closer fix
          </button>
        </div>
      )}

      {state.kind === "error" && (
        <div className="mt-5 space-y-3">
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{state.message}</p>
          <button onClick={start} className="min-h-12 w-full rounded-2xl bg-omni font-bold text-white">
            Try again
          </button>
        </div>
      )}

      <p className="mt-5 text-xs text-neutral-500">This page doesn&rsquo;t save your location. It only goes to whoever you send it to.</p>
    </div>
  );
}
