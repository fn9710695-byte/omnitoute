# OMNI GeoLocator

**Deliver • Earn • Grow**

Exact coordinates for delivery riders in India, from:

- a typed address, shop name, landmark or PIN code;
- a map link (Google Maps, Apple Maps, short `maps.app.goo.gl` links);
- typed or pasted coordinates (decimal or degrees-minutes-seconds);
- an India Post **DIGIPIN** or a **Plus Code**;
- a **screenshot** of a location (map apps, WhatsApp, Zomato, Swiggy, GPS camera photos), read on the server with OCR.

Every result shows its source, its evidence (strong, moderate or weak) and why. Coordinates found in the text itself (links, typed coordinates, DIGIPIN, Plus Codes) are used exactly. Addresses go to every configured service at once; each answer keeps its own point. **Nothing is ever averaged, and no coordinates are made up.** When no service is sure, the app says so and offers the customer share link.

## AI address reading (optional)

Set one of `OPENAI_API_KEY`, `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` and the app uses that model the way delivery companies use address intelligence:

1. **Read** the address into parts (business, house number, building, street, area, landmark, city, PIN code) and write 1–3 cleaner searches, most specific first.
2. **Search** every map service with the two most specific searches; each answer keeps its own point.
3. **Check PIN codes** (rule-based, no AI): a result in a different PIN code is moved down and marked weak.
4. **Choose**: the model compares the real results' addresses with the address and picks the one that refers to the same place, or says none clearly matches.

The model never outputs coordinates and cannot change them: every point comes from a map service (or from the text itself, for coordinates, links, DIGIPINs and Plus Codes). If the AI call fails, the app searches as before. Addresses are sent to the AI provider you choose, so check your company's rules on sharing customer data. `AI_ENABLED=0` switches it off.

## Geocoding services

| Service | Used for | Free allowance |
|---|---|---|
| [Ola Maps](https://maps.olakrutrim.com/pricing) | search, suggestions, address for a point | 100,000 requests per API a month |
| [LocationIQ](https://locationiq.com/pricing) | search, suggestions, address for a point | 5,000 requests a day, 2 a second |
| [Geoapify](https://www.geoapify.com/pricing) | search, suggestions, address for a point, map | 3,000 credits a day |
| [TomTom](https://developer.tomtom.com) | search, suggestions, address for a point | 20,000 geocoding + 20,000 reverse requests a month |
| [OpenCage](https://opencagedata.com/pricing) | search, address for a point | 2,500 requests a day (free trial is **testing only**) |
| [OpenStreetMap Nominatim](https://operations.osmfoundation.org/policies/nominatim) | last-resort search and address | no key; strict usage policy (below) |

Ranking: evidence first, then Ola Maps, TomTom, Geoapify, LocationIQ, OpenCage, Nominatim. Suggestions while typing come from the first service that answers: Ola Maps, Geoapify, LocationIQ, then TomTom. Addresses for a point: Ola Maps, Geoapify, TomTom, LocationIQ, OpenCage, then Nominatim.

### Nominatim usage policy

Nominatim's public server is free but has strict rules: <https://operations.osmfoundation.org/policies/nominatim>. In short: at most 1 request a second for the whole app, no autocomplete, no bulk or systematic queries, a User-Agent that identifies the app, and OpenStreetMap credit shown. It is **off by default**. When `NOMINATIM_ENABLED=1`, this app asks it only when no other service found a match, never for suggestions, one request at a time at least 1.1 s apart, with a 24-hour cache. Its rules also ask not to send personal data; if your customers' addresses count as personal data under your company's rules, leave it off.

## Features

- Address search across all configured services, each answer with its own point and evidence.
- Suggestions while typing.
- Screenshot reading (Tesseract OCR with image clean-up), then the same exact-first pipeline.
- DIGIPIN for every result (India Post's official algorithm, tested against their reference code).
- Map with tap-to-adjust: Geoapify's map, or the free OpenStreetMap map with no key.
- Customer share link (`/share`): the customer taps once and sends back their phone's GPS position and DIGIPIN over WhatsApp.
- Copy coordinates or address, open in OpenStreetMap, directions in the Google Maps app (a plain link, no API or key).
- `/diagnostics`: live check of every configured key, with the exact error and fix.

## Settings

Set these in **Render → your service → Environment** (or `.env.local` for local development). Never commit keys: the repo can be public.

| Name | Where to get it |
|---|---|
| `OPENAI_API_KEY` / `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` | optional AI address reading; set one (platform.openai.com, aistudio.google.com, console.anthropic.com) |
| `AI_PROVIDER`, `OPENAI_MODEL`, `GEMINI_MODEL`, `ANTHROPIC_MODEL`, `AI_ENABLED` | optional: pick the provider or model, or `AI_ENABLED=0` to switch AI off |
| `OLA_MAPS_API_KEY` | maps.olakrutrim.com → your project → Credentials → **API Key** (not the client ID or secret) |
| `LOCATIONIQ_API_KEY` | my.locationiq.com → Access Tokens (confirm your email first) |
| `GEOAPIFY_API_KEY` | myprojects.geoapify.com → your project → API Keys |
| `TOMTOM_API_KEY` | developer.tomtom.com → Dashboard → Keys |
| `OPENCAGE_API_KEY` | opencagedata.com → Dashboard |
| `NOMINATIM_ENABLED` | `1` to allow Nominatim as a last resort, otherwise leave empty |
| `NOMINATIM_CONTACT` | your website or email, sent to OpenStreetMap in the User-Agent |
| `NEXT_PUBLIC_GEOAPIFY_MAP_KEY` | optional Geoapify browser key for the map; limit it to your website |
| `NEXT_PUBLIC_MAP_STYLE` | optional; `osm` forces the free OpenStreetMap map |

At least one geocoding key is needed for address search. Coordinates, map links, DIGIPINs and Plus Codes work with no key at all.

## Deploy on Render

1. Render → **New → Blueprint** → pick this repo. `render.yaml` sets the build (`npm ci && npm run build`) and start (`npx next start -H 0.0.0.0 -p $PORT`) commands and Node 22.
2. Paste each key when Render asks for it.
3. After the first deploy, open `/diagnostics`.

Or create a **Web Service** by hand with the same build and start commands and `NODE_VERSION=22`.

## Run locally

```bash
npm ci
cp .env.example .env.local   # then fill in your keys
npm run dev                  # http://localhost:3000
npm test                     # unit tests, including real OCR on sample screenshots
```

## API routes

| Route | Does |
|---|---|
| `POST /api/geocode` `{ address, bias? }` | address, link, coordinates, DIGIPIN or Plus Code → ranked results |
| `POST /api/reverse-geocode` `{ lat, lng }` | address for a point |
| `POST /api/places-search` `{ action: "autocomplete", input }` | suggestions while typing |
| `POST /api/analyze-screenshot` (multipart `image`) | OCR, then the same pipeline |
| `GET /api/diagnostics` | live key checks |

## Attribution

The app shows "Search by LocationIQ.com", "Powered by Geoapify" and OpenStreetMap credits next to results from those services, as their free plans require. DIGIPIN encoding is a port of India Post's reference implementation (Apache-2.0, see `tests/reference/DIGIPIN-LICENSE.txt`).
