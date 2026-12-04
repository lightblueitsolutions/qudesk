"use client";

import { useState } from "react";
import { SideSheet } from "@/components/ui/side-sheet";
import type { Labels } from "@/lib/labels/format";
import { LocationForm } from "./location-form";

export function AddLocation({ label, idLabel, countryDefault, labels }: { label: string; idLabel: string; countryDefault: string; labels: Labels }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="qd-btn qd-btn--primary qd-btn--sm" onClick={() => setOpen(true)}>{label}</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title={label}>
        {open ? <LocationForm labels={labels} loc={{ address_country: countryDefault }} canDetails canRegional idLabel={idLabel} onSaved={() => setOpen(false)} /> : null}
      </SideSheet>
    </>
  );
}
