import localFont from "next/font/local";

/** The letters of the whole product (D-0490), served by ourselves: no request to a font service. */
export const geist = localFont({ variable: "--font-geist", display: "swap", src: "./fonts/Geist-Variable.woff2", weight: "100 900" });
export const geistMono = localFont({ variable: "--font-geist-mono", display: "swap", src: "./fonts/GeistMono-Variable.woff2", weight: "100 900", preload: false });
