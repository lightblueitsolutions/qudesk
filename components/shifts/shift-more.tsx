"use client";

import { Clock, SlidersHorizontal, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { UploadShifts } from "@/components/settings/setup-client";
import { MoreMenu } from "@/components/ui/more-menu";
import { createT, type Labels } from "@/lib/labels/format";
import type { Slot } from "@/lib/shifts/board";
import { ShiftTimesSheet } from "./shift-times";

/** What is done to the board less often: its times, the weekly sheet, and the patterns and holidays in Settings. */
export function ShiftMore({ labels, locationId, slots, savedTimes, messages, sample, settingsTitle }: {
  labels: Labels; locationId: string; slots: Slot[]; savedTimes: number; messages: Record<string, string>; sample: string[][]; settingsTitle: string;
}) {
  const t = useMemo(() => createT(labels), [labels]);
  const [sheet, setSheet] = useState<"times" | "upload" | null>(null);
  const close = () => setSheet(null);
  return (
    <>
      <MoreMenu testId="shift-more">
        <button type="button" role="menuitem" className="qd-menu__item" onClick={() => setSheet("times")} data-testid="shift-times-open"><Clock size={16} aria-hidden />{t("{Shift} times")}</button>
        <button type="button" role="menuitem" className="qd-menu__item" onClick={() => setSheet("upload")}><Upload size={16} aria-hidden />Upload sheet</button>
        <Link role="menuitem" className="qd-menu__item" href="/settings/shift-patterns" title={settingsTitle}><SlidersHorizontal size={16} aria-hidden />Patterns and holidays</Link>
      </MoreMenu>
      {sheet === "times" ? <ShiftTimesSheet labels={labels} locationId={locationId} slots={slots} savedTimes={savedTimes} onClose={close} /> : null}
      {sheet === "upload" ? <UploadShifts locationId={locationId} messages={messages} sample={sample} onClose={close} /> : null}
    </>
  );
}
