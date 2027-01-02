import { describe, expect, it } from "vitest";
import { formatTimeOf } from "@/lib/time/clock";
import { slipTimes } from "./slip-times";

const time = (iso: string) => formatTimeOf(iso, "Asia/Kolkata", "12h");
const all = { received: true, ready: true };
const at = (hhmmss: string) => `2026-12-04T${hhmmss}+05:30`;

describe("times on the pickup slip", () => {
  it("shows received, ready and the time between them, also for a job that skipped the timed stage", () => {
    expect(slipTimes({ opened_at: at("14:53:00"), ready_at: at("15:18:00"), shows_durations: true }, time, all))
      .toEqual([`Received ${time(at("14:53:00"))}`, `Ready ${time(at("15:18:00"))}`, "Took 25 min"]);
  });

  it("agrees with the two printed clock times, whatever the seconds were", () => {
    const took = (a: string, b: string) => slipTimes({ opened_at: at(a), ready_at: at(b), shows_durations: true }, time, all).at(-1);
    expect(took("14:53:50", "15:18:10")).toBe("Took 25 min");
    expect(took("14:53:10", "14:53:55")).toBe("Took under 1 min");
    expect(took("09:00:00", "11:10:00")).toBe("Took 2 h 10 min");
    expect(took("09:00:00", "10:00:00")).toBe("Took 1 h");
  });

  it("leaves the last line out when the switch is off or the job is not ready", () => {
    expect(slipTimes({ opened_at: at("14:53:00"), ready_at: at("15:18:00"), shows_durations: false }, time, all)).toHaveLength(2);
    expect(slipTimes({ opened_at: at("14:53:00"), ready_at: null, shows_durations: true }, time, all)).toEqual([`Received ${time(at("14:53:00"))}`]);
  });

  it("prints only the lines that the pipeline shows", () => {
    const d = { opened_at: at("14:53:00"), ready_at: at("15:18:00"), shows_durations: true };
    expect(slipTimes(d, time, { received: false, ready: true })).toEqual([`Ready ${time(at("15:18:00"))}`, "Took 25 min"]);
    expect(slipTimes(d, time, { received: true, ready: false })).toEqual([`Received ${time(at("14:53:00"))}`, "Took 25 min"]);
  });
});
