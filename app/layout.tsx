import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { manrope, publicSans } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "QuDesk", template: "%s" },
  // Phones need PNGs: iOS ignores SVG for the home screen icon (D-0102).
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/brand/qudesk-favicon.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: { capable: true, title: "QuDesk", statusBarStyle: "default" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The theme is rendered by the server from the saved choice, so there is no flash.
  const theme = (await cookies()).get("qd_theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang="en" data-theme={theme} className={`${publicSans.variable} ${manrope.variable}`}>
      <body className="qd">{children}</body>
    </html>
  );
}
