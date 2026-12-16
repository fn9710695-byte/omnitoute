import type { Metadata } from "next";
import { ShareLocation } from "./ShareLocation";

export const metadata: Metadata = {
  title: "Share your delivery location · OMNI",
  description: "Send your exact location to your delivery partner.",
  robots: { index: false },
};

export default function SharePage() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[linear-gradient(180deg,var(--color-omni)_0_35%,#fff_35%)] p-4">
      <ShareLocation />
    </main>
  );
}
