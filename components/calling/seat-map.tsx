import type { Band } from "@/lib/derivations/bracket-fill";

/**
 * Seat map (ux-spec 6.28): 10 seats a row; occupied seats in the hall's fill-band colour;
 * people over capacity drawn as an extra row with dashed borders.
 */
export function SeatMap({ occupied, seats, band }: { occupied: number; seats: number; band: Band }) {
  const over = Math.max(0, occupied - seats);
  const extra = over ? Math.ceil(over / 10) * 10 : 0;
  const cells = Array.from({ length: seats + extra }, (_, i) => {
    if (i >= seats) return i - seats < over ? `qd-seat qd-seat--over qd-seat--${band}` : "qd-seat qd-seat--over";
    return i < occupied ? `qd-seat qd-seat--${band}` : "qd-seat";
  });
  return (
    <div className="qd-seats" role="img" aria-label={`${occupied} of ${seats} seats taken`}>
      {cells.map((c, i) => <span key={i} className={c} />)}
    </div>
  );
}
