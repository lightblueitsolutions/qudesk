"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import { Modal } from "@/components/ui/modal";
import type { BookedDialog } from "./booked-dialog";

type Props = ComponentProps<typeof BookedDialog>;

/** Should the screen itself not load, the reference is still told: the visit is booked. */
function JustTheReference({ booked, onClose }: Props) {
  return (
    <Modal open onClose={onClose} size="sm" title="Booked" footer={<button type="button" className="qd-btn qd-btn--primary" onClick={onClose}>Close</button>}>
      <p className="figures text-center text-ref font-bold" data-testid="booking-reference">{booked.reference}</p>
    </Modal>
  );
}

const Screen = lazy(() => import("./booked-dialog").then((x) => ({ default: x.BookedDialog }), () => ({ default: JustTheReference })));

/** The top bar of every page can book, so the screen that follows is loaded only when it is needed. */
export function BookedLater(p: Props) {
  return <Suspense fallback={null}><Screen {...p} /></Suspense>;
}
