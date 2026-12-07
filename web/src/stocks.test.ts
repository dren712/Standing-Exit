import { describe, expect, it } from "vitest";
import { closeBeforeEarnings, closeBeforeWeekend, etToUnix, nightStats, previousWeekday } from "./stocks";

describe("stock close times", () => {
  it("converts New York time in winter and summer", () => {
    expect(etToUnix("2026-12-09", 15)).toBe(Date.parse("2026-12-09T20:00:00Z") / 1000);
    expect(etToUnix("2026-07-14", 15)).toBe(Date.parse("2026-07-14T19:00:00Z") / 1000);
  });

  it("closes on the report day for after-close reports and the day before for pre-open ones", () => {
    expect(closeBeforeEarnings({ date: "2026-12-09", time: "amc" })).toBe(etToUnix("2026-12-09", 15));
    expect(closeBeforeEarnings({ date: "2026-12-14", time: "bmo" })).toBe(etToUnix("2026-12-11", 15));
    expect(previousWeekday("2026-12-07")).toBe("2026-12-04");
  });

  it("treats a report with no known time as before the open", () => {
    expect(closeBeforeEarnings({ date: "2026-12-14", time: null })).toBe(etToUnix("2026-12-11", 15));
  });

  it("closes before the weekend on the coming Friday, or next Friday once it has passed", () => {
    const thursday = Date.parse("2026-12-03T20:00:00Z") / 1000;
    expect(closeBeforeWeekend(thursday)).toBe(etToUnix("2026-12-04", 15));
    const fridayEvening = Date.parse("2026-12-04T23:00:00Z") / 1000;
    expect(closeBeforeWeekend(fridayEvening)).toBe(etToUnix("2026-12-11", 15));
  });

  it("summarises overnight moves", () => {
    const s = nightStats([
      { from: "a", to: "b", move: -0.08 },
      { from: "b", to: "c", move: 0.01 },
      { from: "c", to: "d", move: 0.06 },
      { from: "d", to: "e", move: -0.02 },
    ]);
    expect(s?.bigShare).toBe(0.5);
    expect(s?.worst.move).toBe(-0.08);
    expect(s?.best.move).toBe(0.06);
    expect(nightStats([])).toBeUndefined();
  });
});
