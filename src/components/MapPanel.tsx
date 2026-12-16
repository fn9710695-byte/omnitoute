"use client";

import type { LatLng } from "@/lib/geo/basics";
import type { LocationResult } from "@/lib/client/types";
import { OpenMap, type OpenMapKind } from "./OpenMap";

/**
 * Which map to draw: Geoapify's map if NEXT_PUBLIC_GEOAPIFY_MAP_KEY is set, else the free
 * OpenStreetMap map (no key). NEXT_PUBLIC_MAP_STYLE=osm forces the free map.
 */
const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE?.trim().toLowerCase() || "";
const GEOAPIFY_MAP_KEY = process.env.NEXT_PUBLIC_GEOAPIFY_MAP_KEY?.trim() || "";
const KIND: OpenMapKind = STYLE !== "osm" && GEOAPIFY_MAP_KEY ? "geoapify" : "osm";

interface Props {
  primary: LocationResult | null;
  alternatives: LocationResult[];
  onAdjust: (p: LatLng) => void;
  onPickAlternative: (i: number) => void;
}

export function MapPanel(props: Props) {
  return <OpenMap kind={KIND} {...props} />;
}
