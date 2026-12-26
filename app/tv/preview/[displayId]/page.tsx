import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { openShell } from "@/lib/context/shell";
import { TvPreview } from "@/components/tv/tv-preview";

export const metadata: Metadata = { title: "QuDesk TV preview" };

/** The TV board as a signed-in manager sees it in Settings (ux-spec 10.8), framed at 1920 x 1080. */
export default async function TvPreviewPage({ params }: PageProps<"/tv/preview/[displayId]">) {
  const shell = await openShell();
  if (shell.kind !== "tenant") redirect("/sign-in");
  const { displayId } = await params;
  return <TvPreview displayId={displayId} />;
}
