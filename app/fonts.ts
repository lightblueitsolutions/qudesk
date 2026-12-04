import localFont from "next/font/local";

/** Self-hosted design-system fonts (no runtime request to a font service). */
export const publicSans = localFont({
  variable: "--font-public-sans",
  display: "swap",
  src: [
    { path: "./fonts/PublicSans-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/PublicSans-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/PublicSans-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/PublicSans-700.woff2", weight: "700", style: "normal" },
  ],
});

export const manrope = localFont({
  variable: "--font-manrope",
  display: "swap",
  src: [
    { path: "./fonts/Manrope-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/Manrope-600.woff2", weight: "600", style: "normal" },
    { path: "./fonts/Manrope-700.woff2", weight: "700", style: "normal" },
    { path: "./fonts/Manrope-800.woff2", weight: "800", style: "normal" },
  ],
});
