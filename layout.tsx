import type { Metadata, Viewport } from "next";
import "@fontsource-variable/manrope";
import "./globals.css";

export const metadata: Metadata = {
  title: "OMNI GeoLocator",
  description: "Exact coordinates from an address, a map link, a DIGIPIN or a location screenshot, for delivery riders in India.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b8a4b" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-dvh font-sans antialiased">{children}</body>
    </html>
  );
}
