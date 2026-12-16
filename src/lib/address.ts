import type { LatLng } from "@/lib/geo/basics";

/** One address line part, e.g. a postcode or street. */
export interface RawAddressComponent {
  long_name: string;
  short_name: string;
  types: string[];
}

/** An address for a point, in one shape for every service. */
export interface AddressResult {
  formatted_address: string;
  place_id: string;
  types: string[];
  geometry: { location: LatLng; location_type: "ROOFTOP" | "RANGE_INTERPOLATED" | "GEOMETRIC_CENTER" | "APPROXIMATE" };
  address_components: RawAddressComponent[];
}

export interface AddressOutcome {
  status: string; // OK | ZERO_RESULTS
  results: AddressResult[];
}
