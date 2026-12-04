import { describe, expect, it } from "vitest";
import { scanSource, scanText } from "./check-words";

describe("words check", () => {
  it("finds a literal label word in JSX text", () => {
    const f = scanSource("x.tsx", `export const A = () => <p>No one is waiting for this provider</p>;`);
    expect(f.map((x) => x.word)).toEqual(["Provider"]);
  });

  it("finds a literal word in a prose string attribute", () => {
    const f = scanSource("x.tsx", `export const A = () => <input placeholder="Search visitors" />;`);
    expect(f).toHaveLength(1);
  });

  it("allows placeholders through the label helper", () => {
    expect(scanSource("x.tsx", `export const A = ({t}:any) => <p>{t("Book {token}")}</p>;`)).toHaveLength(0);
    expect(scanText("Call next {token} at {counter}")).toBeNull();
  });

  it("skips code keys, class names and imports", () => {
    const src = `import x from "./counter";
      const k = type === "service" ? "front_desk" : "touchpoint";
      export const A = () => <div className="order-1 flex">{k}</div>;`;
    expect(scanSource("x.tsx", src)).toHaveLength(0);
  });

  it("matches multi-word values and plurals", () => {
    expect(scanText("Open the Waiting areas page")).toBe("Waiting areas");
    expect(scanText("Two walk-ins left")).toBe("Walk-ins");
  });

  it("honours an explained exemption", () => {
    expect(scanSource("x.tsx", `export const A = () => <p title="Display order">x</p>; // words-ok: sort order, not a tenant noun`)).toHaveLength(0);
  });
});
