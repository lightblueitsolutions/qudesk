/** What reaches the printer (D-0288). The browser's frame is stood in for. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/print/fit-page", () => ({ fitPrintPage: () => undefined }));
import { PRINT_FAILED, printHtml, printInFrame } from "@/lib/print/print-frame";

let frame: { onload: (() => Promise<void>) | null; removed: boolean; contentDocument: unknown; [k: string]: unknown };
let print: ReturnType<typeof vi.fn>;
let said: string[];

beforeEach(() => {
  vi.useFakeTimers();
  print = vi.fn();
  said = [];
  frame = { onload: null, removed: false, style: {}, setAttribute: () => undefined, remove() { this.removed = true; }, contentWindow: { focus: () => undefined, print }, contentDocument: null };
  vi.stubGlobal("document", { createElement: () => frame, body: { appendChild: () => undefined } });
  vi.stubGlobal("window", { dispatchEvent: (e: Event) => said.push(e.type) });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const loads = async (page: string | null) => {
  frame.contentDocument = page === null ? null : { fonts: { ready: Promise.resolve() }, querySelector: (s: string) => (page.includes(s.slice(1)) ? {} : null) };
  await frame.onload?.();
};

describe("printing in a frame", () => {
  it("prints a print page once, also when the frame loads again", async () => {
    printInFrame("/print/token/1");
    await loads("<main class=qd-printpage>");
    await loads("<main class=qd-printpage>");
    expect(print).toHaveBeenCalledTimes(1);
    expect(said).toEqual([]);
  });

  it("prints nothing else: it takes the frame away and says so on the screen", async () => {
    for (const page of ["QuDesk cannot be reached right now", null]) {
      frame.removed = false;
      said = [];
      printInFrame("/print/token/1");
      await loads(page);
      expect(print).not.toHaveBeenCalled();
      expect(frame.removed).toBe(true);
      expect(said).toEqual([PRINT_FAILED]);
    }
  });

  it("still prints the token the device made itself while offline", async () => {
    printHtml("<body>7</body>");
    await loads("<body>7</body>");
    expect(print).toHaveBeenCalledTimes(1);
  });
});
