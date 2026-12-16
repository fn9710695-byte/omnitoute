import "server-only";
import { NextResponse } from "next/server";
import { ServiceError } from "@/lib/errors";

// Per-IP fixed-window limiter. In-memory, so each server instance counts separately;
// it stops runaway loops and casual abuse. Each service's own quota is the hard cap.
const windows = new Map<string, { start: number; count: number }>();

export function limited(req: Request, route: string, perMinute: number): NextResponse | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  const key = `${route}:${ip}`;
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start > 60_000) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 5000) for (const [k, v] of windows) if (now - v.start > 60_000) windows.delete(k);
    return null;
  }
  w.count += 1;
  if (w.count <= perMinute) return null;
  const retry = Math.ceil((w.start + 60_000 - now) / 1000);
  return NextResponse.json({ error: "Too many requests. Wait a moment and try again.", code: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(retry) } });
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message, code: "INVALID_INPUT" }, { status: 400 });
}

/** A service error becomes a clear JSON error, never a fake success. */
export function serviceFailure(e: unknown) {
  if (e instanceof ServiceError) {
    const status = e.status === "MISSING_KEY" ? 503 : e.status === "HTTP_429" || e.status === "HTTP_402" ? 429 : 502;
    return NextResponse.json({ error: e.hint, code: e.status, service: e.toJSON() }, { status });
  }
  console.error(e);
  return NextResponse.json({ error: "Something went wrong on the server. Try again.", code: "SERVER_ERROR" }, { status: 500 });
}
