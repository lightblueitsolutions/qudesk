"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { SideSheet } from "@/components/ui/side-sheet";
import type { Labels } from "@/lib/labels/format";
import { LocationForm, type OrgRegional } from "./location-form";

export function AddLocation({ label, idLabel, org, users, labels }: { label: string; idLabel: string; org: OrgRegional; users: { id: string; full_name: string }[]; labels: Labels }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="qd-btn qd-btn--primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden />{label}</button>
      <SideSheet open={open} onClose={() => setOpen(false)} title={label}>
        {open ? <LocationForm labels={labels} loc={{ address_country: org.default_country }} org={org} users={users} countryCode={org.default_country_code} canDetails canRegional idLabel={idLabel} onSaved={() => setOpen(false)} /> : null}
      </SideSheet>
    </>
  );
}
