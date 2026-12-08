import { afterEach, describe, expect, it, vi } from "vitest";
import { closeBeforeEarnings, closeBeforeWeekend, etToUnix, fetchStocks, nextEarnings, nightStats, previousWeekday, stocksSource } from "./stocks";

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

describe("Phoenix stock list", () => {
  const body = { saved: "2026-12-07T20:31Z", markets: [{ symbol: "AVGO", leverageTiers: [{ maxLeverage: 20 }], metadata: { assetClass: "equities", name: "Broadcom", earningsDatesV2: [] } }, { symbol: "SOL", metadata: { assetClass: "crypto" } }] };
  const json = (status: number) => new Response(JSON.stringify(body), { status });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the saved copy and says so when Phoenix answers 429", async () => {
    const fetch = vi.fn((url: string) => Promise.resolve(json(url === "markets.json" ? 200 : 429)));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("setTimeout", (fn: () => void) => fn());
    const stocks = await fetchStocks();
    expect(stocks.map((s) => s.symbol)).toEqual(["AVGO"]);
    expect(stocksSource).toEqual({ live: false, saved: "2026-12-07T20:31Z" });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("reads Phoenix live when it answers", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(200))));
    expect((await fetchStocks())[0]).toMatchObject({ symbol: "AVGO", name: "Broadcom", maxLeverage: 20 });
    expect(stocksSource.live).toBe(true);
  });
});

describe("Overview reporting-soon strip", () => {
  it("lists the next reports with their 3 PM New York close", async () => {
    const { soonHtml } = await import("./stockView");
    const stock = (symbol: string, date: string, time: "amc" | "bmo") => ({ symbol, name: symbol, maxLeverage: 10, earnings: [{ date, time }] });
    const now = Date.parse("2026-12-07T20:00:00Z") / 1000;
    const html = soonHtml([stock("ORCL", "2026-12-14", "amc"), stock("AVGO", "2026-12-09", "amc"), stock("MU", "2026-12-23", "bmo")], now);
    expect(html.indexOf("AVGO")).toBeLessThan(html.indexOf("ORCL"));
    expect(html).toContain("Close Dec 9 · 3 PM NY");
    expect(html).toContain("Close Dec 22 · 3 PM NY");
  });
});

describe("market holidays", () => {
  it("steps a close off a holiday onto the last trading day", () => {
    expect(closeBeforeEarnings({ date: "2027-01-19", time: "bmo" })).toBe(etToUnix("2027-01-15", 15));
    expect(closeBeforeEarnings({ date: "2027-01-18", time: "amc" })).toBe(etToUnix("2027-01-15", 15));
    expect(previousWeekday("2026-12-28")).toBe("2026-12-24");
  });
  it("closes at noon on a 1 PM early-close day", () => {
    expect(closeBeforeEarnings({ date: "2026-12-28", time: "bmo" })).toBe(etToUnix("2026-12-24", 12));
  });
  it("closes before a holiday Friday weekend on Thursday", () => {
    const monday = etToUnix("2026-12-21", 10);
    expect(closeBeforeWeekend(monday)).toBe(etToUnix("2026-12-24", 12));
    const thursdayAfterClose = etToUnix("2026-12-24", 13);
    expect(closeBeforeWeekend(thursdayAfterClose)).toBe(etToUnix("2026-12-31", 15));
  });
});


describe("next report", () => {
  it("picks the earliest report still ahead of its close, whatever order Phoenix lists them in", () => {
    const stock = { symbol: "X", name: "X", maxLeverage: 10, earnings: [
      { date: "2027-02-24", time: "amc" }, { date: "2026-12-14", time: "amc" }, { date: "2026-12-03", time: "bmo" },
    ] };
    const now = Date.parse("2026-12-07T21:00:00Z") / 1000;
    expect(nextEarnings(stock, now)).toEqual({ date: "2026-12-14", time: "amc" });
    expect(nextEarnings(stock, etToUnix("2026-12-14", 15))).toEqual({ date: "2027-02-24", time: "amc" });
  });

  it("uses a chosen close time, capped at noon on early-close days", () => {
    expect(closeBeforeEarnings({ date: "2026-12-09", time: "amc" }, 14 * 60 + 15)).toBe(etToUnix("2026-12-09", 14, 15));
    expect(closeBeforeEarnings({ date: "2026-12-28", time: "bmo" }, 10 * 60)).toBe(etToUnix("2026-12-24", 10));
    expect(closeBeforeEarnings({ date: "2026-12-28", time: "bmo" }, 15 * 60 + 45)).toBe(etToUnix("2026-12-24", 12));
    expect(closeBeforeWeekend(etToUnix("2026-12-03", 12), 9 * 60 + 30)).toBe(etToUnix("2026-12-04", 9, 30));
  });
});
