import "server-only";

import { cache } from "react";
import type { getOrganisation, LocationRow } from "@/lib/admin/data";
import { subdivisionName } from "@/lib/regions/subdivisions";
import { allRows } from "@/lib/supabase/all-rows";
import { supabaseServer } from "@/lib/supabase/server";
import { letterheadOf, type Letterhead } from "./letterhead";
import type { HeadData } from "./token-fields";

export interface LetterheadRow { id: string; location_id: string | null; parts: Record<string, unknown> }

export const listLetterheads = cache(async (): Promise<LetterheadRow[]> => {
  const db = await supabaseServer();
  return allRows<LetterheadRow>((a, b) => db.from("letterheads").select("id, location_id, parts").order("id").range(a, b));
});

/** The letterhead of one {location}, or without one the organisation's. Put together the way private.letterhead does it. */
export function letterheadFor(rows: readonly LetterheadRow[], location: string | null): Letterhead {
  const of = (id: string | null) => rows.find((r) => r.location_id === id)?.parts;
  return letterheadOf(of(null), location ? of(location) : undefined);
}

/** What a head and a foot can show, read live from the organisation and the {location} (v8.1 §8.14). */
export const headOf = (org: NonNullable<Awaited<ReturnType<typeof getOrganisation>>>, loc: LocationRow): HeadData => ({
  organisation_name: org.name, organisation_logo: org.logo_path, location_logo: loc.logo_path, location_name: loc.name, local_name: loc.local_name,
  address_line1: loc.address_line1, address_line2: loc.address_line2, address_line3: loc.address_line3, city: loc.city, region: subdivisionName(loc.region),
  postal_code: loc.postal_code, country: loc.address_country, phone: loc.phone, email: loc.email,
  support_name: org.support_name, support_phone: org.support_phone, support_email: org.support_email,
});
