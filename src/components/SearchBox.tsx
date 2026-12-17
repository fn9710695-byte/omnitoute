"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { postJson, type LocationResult } from "@/lib/client/types";

interface Suggestion {
  placeId: string;
  main: string;
  secondary: string;
  /** Suggestions carry their point. */
  location?: { lat: number; lng: number } | null;
  type?: string;
}

export interface SearchHandle {
  focus(): void;
  clear(): void;
}

interface Props {
  busy: boolean;
  onSearch: (text: string) => void;
  onPicked: (r: LocationResult | null, label: string, err?: unknown) => void;
  onBusy: (b: boolean) => void;
}

export const SearchBox = forwardRef<SearchHandle, Props>(function SearchBox({ busy, onSearch, onPicked, onBusy }, ref) {
  const [text, setText] = useState("");
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const [acError, setAcError] = useState<string | null>(null);
  const [provider, setProvider] = useState<string>("");
  const input = useRef<HTMLInputElement>(null);
  const session = useRef<string>(crypto.randomUUID());
  const skip = useRef(false);

  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    clear: () => {
      setText("");
      setItems([]);
      input.current?.focus();
    },
  }));

  // Autocomplete: 300 ms debounce, only from 3 characters, one billing session per search.
  useEffect(() => {
    if (skip.current) {
      skip.current = false;
      return;
    }
    const q = text.trim();
    if (q.length < 3) {
      setItems([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const r = await postJson<{ suggestions: Suggestion[]; provider?: string }>("/api/places-search", { action: "autocomplete", input: q, sessionToken: session.current });
        setItems(r.suggestions);
        setProvider(r.provider ?? "");
        setActive(-1);
        setAcError(null);
      } catch (e) {
        setItems([]);
        setAcError((e as Error).message);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  async function pick(s: Suggestion) {
    const label = s.secondary ? `${s.main}, ${s.secondary}` : s.main;
    skip.current = true;
    setText(label);
    setItems([]);
    // A suggestion without a point: look the text up instead.
    // A suggestion without a point: look the text up instead.
    if (!s.location) {
      onSearch(label);
      return;
    }
    const loc = s.location;
    onBusy(true);
    try {
      const r = await postJson<{ result: LocationResult | null }>("/api/places-search", {
        action: "pick",
        main: s.main,
        secondary: s.secondary,
        type: s.type,
        provider: ({ ol: "Ola Maps", ga: "Geoapify", lq: "LocationIQ", tt: "TomTom" } as Record<string, string>)[s.placeId.slice(0, 2)] ?? "Geoapify",
        lat: loc.lat,
        lng: loc.lng,
      });
      onPicked(r.result, label);
    } catch (e) {
      onPicked(null, label, e);
    } finally {
      onBusy(false);
    }
  }

  function submit() {
    const q = text.trim();
    if (q.length < 2) return;
    setItems([]);
    onSearch(q);
  }

  return (
    <div className="relative">
      <label htmlFor="q" className="mb-1.5 block text-sm font-semibold">
        Address, shop, landmark, postal code, DIGIPIN or map link
      </label>
      <div className="flex gap-2">
        <input
          ref={input}
          id="q"
          type="search"
          value={text}
          autoComplete="off"
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls="q-list"
          aria-activedescendant={active >= 0 ? `q-opt-${active}` : undefined}
          placeholder="e.g. Waleed Ventures, 4th Main, Bannerghatta Rd 560029"
          className="min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base outline-none focus:border-omni focus:ring-2 focus:ring-omni/25"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && items.length) {
              e.preventDefault();
              setActive((a) => Math.min(items.length - 1, a + 1));
            } else if (e.key === "ArrowUp" && items.length) {
              e.preventDefault();
              setActive((a) => Math.max(-1, a - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (active >= 0 && items[active]) pick(items[active]);
              else submit();
            } else if (e.key === "Escape") setItems([]);
          }}
        />
        <button
          onClick={submit}
          disabled={busy || text.trim().length < 2}
          className="min-h-12 shrink-0 rounded-xl bg-omni px-5 font-semibold text-white hover:bg-omni-dark disabled:opacity-50"
        >
          {busy ? "Searching…" : "Search"}
        </button>
      </div>
      {items.length > 0 && (
        <ul id="q-list" role="listbox" className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-lg">
          {items.map((s, i) => (
            <li key={s.placeId} id={`q-opt-${i}`} role="option" aria-selected={i === active}>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
                className={`block w-full px-4 py-2.5 text-left ${i === active ? "bg-omni/10" : "hover:bg-neutral-50"}`}
              >
                <span className="block font-medium">{s.main}</span>
                <span className="block text-sm text-neutral-500">{s.secondary}</span>
              </button>
            </li>
          ))}
          {provider === "Geoapify" ? (
            <li className="px-4 py-1.5 text-right text-[11px] text-neutral-500">
              <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer" className="underline">
                Powered by Geoapify
              </a>
            </li>
          ) : provider === "LocationIQ" ? (
            <li className="px-4 py-1.5 text-right text-[11px] text-neutral-500">
              <a href="https://locationiq.com/" target="_blank" rel="noreferrer" className="underline">
                Search by LocationIQ.com
              </a>
            </li>
          ) : (
            provider && <li className="px-4 py-1.5 text-right text-[11px] text-neutral-400">Suggestions by {provider}</li>
          )}
        </ul>
      )}
      {acError && <p className="mt-1.5 text-xs text-neutral-500">Suggestions unavailable. Press Search to look it up anyway.</p>}
    </div>
  );
});
