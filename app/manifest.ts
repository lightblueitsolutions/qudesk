import type { MetadataRoute } from "next";

/**
 * Lets the front desk be installed as an app on the counter PC (06 §5) and lets anyone
 * add QuDesk to a phone home screen. Android needs PNGs (an SVG alone is ignored there);
 * the maskable icon keeps the mark inside the safe zone so launchers can crop it (D-0102).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QuDesk",
    short_name: "QuDesk",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff", // style-ok: the manifest needs a literal colour
    theme_color: "#ffffff", // style-ok: the manifest needs a literal colour
    icons: [
      { src: "/brand/qudesk-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/qudesk-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/qudesk-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/brand/qudesk-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  };
}
