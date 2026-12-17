// Turns each geocoding service's error responses into plain explanations and fixes.

export type ServiceApi =
  | "ai"
  | "geocoding"
  | "reverse-geocoding"
  | "autocomplete"
  | "ola-geocode"
  | "ola-reverse"
  | "ola-autocomplete"
  | "geoapify-geocode"
  | "geoapify-reverse"
  | "geoapify-autocomplete"
  | "locationiq-geocode"
  | "locationiq-reverse"
  | "locationiq-autocomplete"
  | "tomtom-geocode"
  | "tomtom-reverse"
  | "tomtom-autocomplete"
  | "opencage-geocode"
  | "opencage-reverse"
  | "nominatim-geocode"
  | "nominatim-reverse";

export const API_LABEL: Record<ServiceApi, string> = {
  ai: "AI address reading",
  geocoding: "Address search",
  "reverse-geocoding": "Address for a point",
  autocomplete: "Suggestions",
  "ola-geocode": "Ola Maps: Geocoding",
  "ola-reverse": "Ola Maps: Reverse Geocoding",
  "ola-autocomplete": "Ola Maps: Autocomplete",
  "geoapify-geocode": "Geoapify: Geocoding",
  "geoapify-reverse": "Geoapify: Reverse Geocoding",
  "geoapify-autocomplete": "Geoapify: Address Autocomplete",
  "locationiq-geocode": "LocationIQ: Geocoding",
  "locationiq-reverse": "LocationIQ: Reverse Geocoding",
  "locationiq-autocomplete": "LocationIQ: Autocomplete",
  "tomtom-geocode": "TomTom: Geocoding",
  "tomtom-reverse": "TomTom: Reverse Geocoding",
  "tomtom-autocomplete": "TomTom: Search suggestions",
  "opencage-geocode": "OpenCage: Geocoding",
  "opencage-reverse": "OpenCage: Reverse Geocoding",
  "nominatim-geocode": "OpenStreetMap Nominatim: Search",
  "nominatim-reverse": "OpenStreetMap Nominatim: Reverse",
};

export class ServiceError extends Error {
  constructor(
    public api: ServiceApi,
    /** e.g. MISSING_KEY, HTTP_401, HTTP_429, TIMEOUT, NETWORK_ERROR. */
    public status: string,
    public serviceMessage: string,
    public httpStatus: number | null,
    public hint: string,
  ) {
    super(`${API_LABEL[api]}: ${status}${serviceMessage ? ` – ${serviceMessage}` : ""}`);
    this.name = "ServiceError";
  }
  toJSON() {
    return { api: this.api, apiLabel: API_LABEL[this.api], status: this.status, message: this.serviceMessage, httpStatus: this.httpStatus, hint: this.hint };
  }
}

const NO_KEY =
  "No geocoding service is set up. Add at least one of OLA_MAPS_API_KEY, LOCATIONIQ_API_KEY, GEOAPIFY_API_KEY, TOMTOM_API_KEY or OPENCAGE_API_KEY (or NOMINATIM_ENABLED=1) in Render → Environment, then redeploy.";

/** Work out what went wrong and how to fix it. */
export function explainServiceError(api: ServiceApi, status: string, message = ""): string {
  const m = message.toLowerCase();
  if (status === "MISSING_KEY" && api !== "ai") return NO_KEY;
  if (api === "ai") {
    if (status === "MISSING_KEY") return "No AI key is set. Add OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY to let AI read and compare addresses. Address search still works without it.";
    if (status === "HTTP_401" || status === "HTTP_403") return "The AI provider refused the key. Check OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY in your host's settings, then redeploy.";
    if (status === "HTTP_404" || m.includes("model")) return "The AI provider doesn't offer that model to this key. Set OPENAI_MODEL, GEMINI_MODEL or ANTHROPIC_MODEL to a model your account can use.";
    if (status === "HTTP_429") return "The AI provider's rate limit or credit was used up. Address search still works without AI; check your plan or billing with the AI provider.";
    if (status === "BAD_OUTPUT") return "The AI model's answer couldn't be read, so it was ignored. Address search still works.";
    if (status === "TIMEOUT" || status === "NETWORK_ERROR") return "The AI provider didn't answer in time, so it was skipped. Address search still works.";
    return "The AI step failed and was skipped. Address search still works.";
  }
  if (api.startsWith("ola-")) {
    if (status === "HTTP_429") return "Ola Maps' rate limit or free monthly allowance (100,000 requests per API) was reached. Wait, or raise the limit in the Ola Maps console.";
    if (status === "HTTP_401" || status === "HTTP_403" || m.includes("api key") || m.includes("unauthor")) {
      return "Ola Maps refused the key. In maps.olakrutrim.com → your project → Credentials, copy the API Key (not the client ID or secret) into OLA_MAPS_API_KEY, then redeploy. Remove any website or IP restriction from this key.";
    }
    return simple("Ola Maps", "OLA_MAPS_API_KEY", "maps.olakrutrim.com → your project → Credentials → API Key", "100,000 requests per API a month", status, m);
  }
  if (api.startsWith("geoapify-")) {
    if (status === "HTTP_429") return "Geoapify's daily credits or rate limit (free plan: 3,000 a day, 5 a second) were used up. Wait, or upgrade the plan.";
    return simple("Geoapify", "GEOAPIFY_API_KEY", "myprojects.geoapify.com → your project → API Keys (no website or IP restriction on this server key)", "3,000 credits a day", status, m);
  }
  if (api.startsWith("locationiq-")) {
    if (m.includes("not active")) return "LocationIQ says this token isn't active yet. Confirm your email from LocationIQ's sign-up message, then try again.";
    if (status === "HTTP_429") {
      return m.includes("day") ? "LocationIQ's free daily limit (5,000 requests) is used up. It resets tomorrow." : "LocationIQ's per-second limit (2 a second on the free plan) was hit. Try again in a moment.";
    }
    return simple("LocationIQ", "LOCATIONIQ_API_KEY", "my.locationiq.com → Access Tokens", "5,000 a day, 2 a second", status, m);
  }
  if (api.startsWith("tomtom-")) {
    return simple("TomTom", "TOMTOM_API_KEY", "developer.tomtom.com → Dashboard → Keys", "20,000 geocoding and 20,000 reverse geocoding requests a month", status, m);
  }
  if (api.startsWith("opencage-")) {
    if (status === "HTTP_402") return "OpenCage's free daily quota (2,500 requests) is used up. It resets at midnight UTC. Note the free trial is for testing only.";
    return simple("OpenCage", "OPENCAGE_API_KEY", "opencagedata.com → Dashboard → Geocoding API", "2,500 requests a day, 1 a second", status, m);
  }
  if (api.startsWith("nominatim-")) {
    if (status === "HTTP_403" || status === "HTTP_429") {
      return "Nominatim's public server refused or slowed this app (its limit is 1 request a second for the whole app, and heavy use isn't allowed). Rely on your keyed services, or turn NOMINATIM_ENABLED off.";
    }
    if (status === "TIMEOUT" || status === "NETWORK_ERROR") return "Couldn't reach Nominatim. Your other services still answer.";
    return "Unexpected response from Nominatim. Your other services still answer.";
  }
  return status === "ZERO_RESULTS" ? "Not an error: no service found a match. Add the area, city or PIN code." : `Unexpected response (${status}).`;
}

function simple(name: string, envVar: string, where: string, free: string, status: string, m: string): string {
  if (status === "TIMEOUT") return `${name} didn't respond in time. Try again; the other services still answer.`;
  if (status === "NETWORK_ERROR") return `The server couldn't reach ${name}. Check outbound internet access.`;
  if (status === "HTTP_401" || status === "HTTP_403" || m.includes("key")) return `${name} refused the key. Copy it from ${where} into ${envVar}, then redeploy.`;
  if (status === "HTTP_429") return `${name}'s free limit was reached (${free}). Wait, then try again.`;
  if (status === "HTTP_400") return `${name} said the request was invalid. Check the address text.`;
  if (status.startsWith("HTTP_5")) return `${name} had a server problem. Try again later; the other services still answer.`;
  return `Unexpected response from ${name}.`;
}
