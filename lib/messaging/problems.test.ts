import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createT, resolveLabels } from "@/lib/labels/format";
import { problemText, STATUS_TEXT } from "./problems";

const t = createT(resolveLabels());

describe("why a message was not sent, in plain words", () => {
  it("knows every reason the database can write", () => {
    const dir = path.resolve(__dirname, "../../supabase/migrations");
    const codes = new Set(fs.readdirSync(dir).filter((f) => f.startsWith("20270107")).flatMap((f) => {
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      return [...sql.matchAll(/\berror = '([a-z_]+)'/g)].map((m) => m[1]!);
    }));
    expect(codes.size).toBeGreaterThan(3);
    for (const c of [...codes, "stopped", "no_consent", "no_longer_true", "no_adapter", "template_id_missing"]) {
      expect(t(problemText(c)), c).toMatch(/^[A-Z].*\.$/);
      expect(problemText(c), c).not.toContain("code");
    }
  });
  it("says what a STOP did", () => expect(t(problemText("stopped"))).toMatch(/replied STOP/));
  it("explains the provider's usual refusals and shows the number of the others", () => {
    expect(problemText("whatsapp_132001")).toMatch(/template/i);
    expect(problemText("whatsapp_190")).toMatch(/access token/i);
    expect(problemText("msg91_401")).toMatch(/key/i);
    expect(problemText("whatsapp_555555")).toBe("WhatsApp refused it (code 555555).");
    expect(problemText("msg91_500")).toBe("MSG91 did not take it (code 500).");
    expect(problemText("whatsapp_network")).toBe("WhatsApp did not answer.");
    expect(problemText("msg91_no_answer")).toBe("MSG91 did not say if it was sent, so nobody can say if it arrived.");
    expect(problemText("strange thing")).toBe("It could not be sent.");
  });
  it("has a word for every status", () => expect(Object.keys(STATUS_TEXT).sort()).toEqual(["dropped", "failed", "pending", "sending", "sent"]));
});
