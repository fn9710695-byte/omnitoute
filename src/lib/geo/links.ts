import "server-only";

// No API and no key: this only follows the redirect of a map short link that a rider pasted or screenshotted.
/** Expand a Google Maps short link (maps.app.goo.gl) to its full URL, which carries the pin. Google hosts only. */
export async function expandMapShortLink(link: string): Promise<string | null> {
  let current: URL;
  try {
    current = new URL(link);
  } catch {
    return null;
  }
  const allowed = (h: string) => h === "maps.app.goo.gl" || h === "goo.gl" || /(^|\.)google\.(com|co\.in)$/.test(h);
  for (let i = 0; i < 4; i++) {
    if (current.protocol !== "https:" || !allowed(current.hostname)) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(current, { redirect: "manual", signal: ctrl.signal });
      res.body?.cancel().catch(() => {});
      const loc = res.headers.get("location");
      if (!loc) return i === 0 ? null : current.toString();
      current = new URL(loc, current);
      if (/(^|\.)google\.(com|co\.in)$/.test(current.hostname) && current.hostname !== "consent.google.com") {
        return decodeURIComponent(current.toString());
      }
      if (current.hostname === "consent.google.com") {
        const cont = current.searchParams.get("continue");
        return cont ? decodeURIComponent(cont) : null;
      }
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }
  return null;
}
