import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { manrope, publicSans } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "QuDesk", template: "%s" },
  icons: { icon: "/brand/qudesk-favicon.svg" },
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
