import type { Metadata } from "next";
import { BareCard } from "@/components/auth/bare-card";
import { NotFoundCard } from "@/components/shell/not-found-card";

export const metadata: Metadata = { title: "This page does not exist" };

/** Every address that belongs to no page. */
export default function NotFound() {
  return <BareCard><NotFoundCard /></BareCard>;
}
