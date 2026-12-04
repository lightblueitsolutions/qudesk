import type { Metadata } from "next";
import { TvScreen } from "@/components/tv/tv-screen";

export const metadata: Metadata = { title: "QuDesk TV" };

/** The display page (06 §8): opened full screen on a TV, a stick or the QuDesk TV app. */
export default function TvPage() {
  return <TvScreen />;
}
