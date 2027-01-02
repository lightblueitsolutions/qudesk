"use client";

import { useState } from "react";
import { NOTHING, pickedOk, type ReasonType } from "@/lib/reasons/types";
import { ReasonPick, useReasons } from "./reason-pick";

/** The reason picker inside a plain form, with the button that needs it: sends `reason_id` and `reason`. */
export default function ReasonField({ type, locationId, label, pending, className }: { type: ReasonType; locationId: string; label: string; pending: boolean; className: string }) {
  const list = useReasons(type, locationId, true);
  const [picked, setPicked] = useState(NOTHING);
  return (
    <div className="flex w-full flex-col items-start gap-3">
      <span className="qd-label">Reason</span>
      <ReasonPick reasons={list} value={picked} onChange={setPicked} />
      <input type="hidden" name="reason_id" value={picked.id ?? ""} />
      <input type="hidden" name="reason" value={picked.note.trim()} />
      <button type="submit" className={className} disabled={pending || !pickedOk(picked, list)}>{label}</button>
    </div>
  );
}
