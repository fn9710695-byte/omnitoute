import Link from "next/link";

export function Header({ active }: { active: "home" | "diagnostics" }) {
  return (
    <header className="border-b border-neutral-200 bg-white">
      <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-omni text-lg font-extrabold text-white">O</span>
          <span>
            <span className="block whitespace-nowrap text-base font-extrabold leading-tight tracking-tight sm:text-lg">
              OMNI <span className="font-semibold">GeoLocator</span>
            </span>
            <span className="block text-xs font-medium text-neutral-500">Deliver • Earn • Grow</span>
          </span>
        </Link>
        <nav className="flex shrink-0 gap-0.5 text-sm font-semibold">
          <Link href="/" className={`rounded-lg px-2.5 py-2 ${active === "home" ? "bg-omni/10 text-omni-dark" : "hover:bg-neutral-100"}`}>
            Locate
          </Link>
          <Link href="/diagnostics" className={`rounded-lg px-2.5 py-2 ${active === "diagnostics" ? "bg-omni/10 text-omni-dark" : "hover:bg-neutral-100"}`}>
            Diagnostics
          </Link>
        </nav>
      </div>
    </header>
  );
}
