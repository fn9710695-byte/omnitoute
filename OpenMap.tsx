"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { Map as MLMap, Marker, NavigationControl, type StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { LatLng } from "@/lib/geo/basics";
import type { LocationResult } from "@/lib/client/types";

// The map:
//   "osm"      → OpenStreetMap data, free vector tiles from OpenFreeMap (no key, no sign-up)
//   "geoapify" → Geoapify's osm-bright vector style (needs NEXT_PUBLIC_GEOAPIFY_MAP_KEY, a browser key)
// Only the picture comes from these; every location comes from a geocoding service or the screenshot.

export type OpenMapKind = "osm" | "geoapify";

const OSM_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const GEOAPIFY_KEY = process.env.NEXT_PUBLIC_GEOAPIFY_MAP_KEY?.trim() || "";
// Geoapify asks for this credit on maps using its tiles.
const GEOAPIFY_ATTRIBUTION =
  'Powered by <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Geoapify</a> | <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> contributors';

function styleFor(kind: OpenMapKind): string | StyleSpecification {
  if (kind === "geoapify") return `https://maps.geoapify.com/v1/styles/osm-bright/style.json?apiKey=${encodeURIComponent(GEOAPIFY_KEY)}`;
  return OSM_STYLE;
}

interface Props {
  kind: OpenMapKind;
  primary: LocationResult | null;
  alternatives: LocationResult[];
  onAdjust: (p: LatLng) => void;
  onPickAlternative: (i: number) => void;
}

const INDIA: [number, number] = [78.9629, 20.5937];

function pinEl(color: string, label?: string) {
  const el = document.createElement("div");
  el.style.cssText = `width:${label ? 26 : 34}px;height:${label ? 26 : 34}px;border-radius:${label ? "50%" : "50% 50% 50% 0"};background:${color};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:grid;place-items:center;font:700 12px system-ui;color:${label ? "#111" : "#fff"};cursor:${label ? "pointer" : "grab"};${label ? "" : "transform:rotate(-45deg);"}`;
  if (label) el.textContent = label;
  return el;
}

export function OpenMap({ kind, primary, alternatives, onAdjust, onPickAlternative }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const alts = useRef<Marker[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const adjustRef = useRef(onAdjust);
  adjustRef.current = onAdjust;
  const pickRef = useRef(onPickAlternative);
  pickRef.current = onPickAlternative;

  useEffect(() => {
    if (!el.current) return;
    let m: MLMap;
    try {
      m = new MLMap({
        container: el.current,
        style: styleFor(kind),
        center: INDIA,
        zoom: 4,
        attributionControl: kind === "geoapify" ? { compact: true, customAttribution: GEOAPIFY_ATTRIBUTION } : { compact: true },
      });
    } catch {
      setFailed("This browser can't draw the map (WebGL is off). Results and the navigation buttons still work.");
      return;
    }
    m.addControl(new NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => setReady(true));
    m.on("click", (e) => {
      if (pin.current) adjustRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    let loaded = false;
    m.once("load", () => (loaded = true));
    const giveUp = setTimeout(() => {
      if (!loaded)
        setFailed(
          kind === "geoapify"
            ? "The Geoapify map didn't load. Check NEXT_PUBLIC_GEOAPIFY_MAP_KEY, and that this website is allowed for that key."
            : "The map didn't load. Check your internet connection.",
        );
    }, 12000);
    map.current = m;
    return () => {
      clearTimeout(giveUp);
      m.remove();
      map.current = null;
      pin.current = null;
    };
  }, [kind]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    alts.current.forEach((a) => a.remove());
    alts.current = [];
    if (!primary) {
      pin.current?.remove();
      pin.current = null;
      return;
    }
    const manual = primary.source === "manual_adjustment";
    const color = manual ? "#f59e0b" : "#0b8a4b";
    const ll: [number, number] = [primary.location.lng, primary.location.lat];
    if (!pin.current) {
      pin.current = new Marker({ element: pinEl(color), draggable: true, anchor: "bottom" }).setLngLat(ll).addTo(m);
      pin.current.on("dragend", () => {
        const p = pin.current!.getLngLat();
        adjustRef.current({ lat: p.lat, lng: p.lng });
      });
    } else {
      pin.current.setLngLat(ll);
      pin.current.getElement().style.background = color;
    }
    alternatives.forEach((a, i) => {
      const e = pinEl("#ffffff", String(i + 2));
      e.title = `Alternative ${i + 2}: ${a.name ?? a.formattedAddress ?? ""}`;
      e.addEventListener("click", (ev) => {
        ev.stopPropagation();
        pickRef.current(i);
      });
      alts.current.push(new Marker({ element: e }).setLngLat([a.location.lng, a.location.lat]).addTo(m));
    });
    if (!manual) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const opts = { center: ll, zoom: primary.resultType === "APPROXIMATE" ? 14 : 17 };
      if (reduce) m.jumpTo(opts);
      else m.flyTo({ ...opts, duration: 1200 });
    }
  }, [primary, alternatives, ready]);

  if (failed) {
    return (
      <div className="flex h-full min-h-72 flex-col items-center justify-center gap-2 bg-neutral-50 p-6 text-center">
        <p className="text-lg font-semibold">The map isn&rsquo;t available</p>
        <p className="max-w-md text-sm text-neutral-600">{failed}</p>
      </div>
    );
  }
  return (
    <div className="relative h-full min-h-72">
      <div ref={el} className="h-full min-h-72 w-full" aria-label="Map" />
      {!ready && <div className="absolute inset-0 grid place-items-center bg-neutral-50 text-sm font-semibold text-neutral-500">Loading map…</div>}
      {ready && primary && (
        <p className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-3 py-1.5 text-xs font-medium text-white">
          Drag the pin or tap the map to adjust
        </p>
      )}
    </div>
  );
}
