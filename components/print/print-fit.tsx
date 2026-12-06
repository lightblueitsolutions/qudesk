"use client";

import { useEffect } from "react";
import { fitPrintPage } from "@/lib/print/fit-page";

/** Keeps a print page sized as an 80 mm slip when it is opened and printed directly. */
export function PrintFit() {
  useEffect(() => {
    const fit = () => fitPrintPage(document);
    fit();
    void document.fonts?.ready.then(fit);
    window.addEventListener("beforeprint", fit);
    window.addEventListener("load", fit);
    return () => { window.removeEventListener("beforeprint", fit); window.removeEventListener("load", fit); };
  }, []);
  return null;
}
