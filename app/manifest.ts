import type { MetadataRoute } from "next";

/** Lets the front desk be installed as an app on the counter PC (06 §5). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QuDesk",
    short_name: "QuDesk",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff", // style-ok: the manifest needs a literal colour
    theme_color: "#ffffff", // style-ok: the manifest needs a literal colour
    icons: [{ src: "/brand/qudesk-icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
