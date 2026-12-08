/** Phoenix stock perps: next earnings, the scheduled close time, and past overnight moves. */
const API = "https://perp-api.phoenix.trade";
const ET = "America/New_York";
/** A scheduled close runs at this hour, New York time: an hour before the cash market shuts. */
export const CLOSE_HOUR_ET = 15;

export interface Earnings {
  date: string;
  /** "amc" after the close, "bmo" before the open; Phoenix leaves it empty when the time is not known. */
  time: string | null;
}

export interface Stock {
  symbol: string;
  name: string;
  earnings: Earnings[];
  /** The highest leverage Phoenix allows on this market. */
  maxLeverage: number;
}

export interface Night {
  from: string;
  to: string;
  move: number;
}

export interface Gaps {
  generated: string;
  bySymbol: Map<string, Night[]>;
}

type SnapshotBody = {
  markets: { symbol: string; leverageTiers?: { maxLeverage: number }[]; metadata?: { assetClass?: string; name?: string; earningsDatesV2?: Earnings[] } }[];
};

export function parseStocks(body: SnapshotBody): Stock[] {
  return body.markets
    .filter((m) => m.metadata?.assetClass === "equities")
    .map((m) => ({ symbol: m.symbol, name: m.metadata?.name ?? m.symbol, earnings: m.metadata?.earningsDatesV2 ?? [], maxLeverage: m.leverageTiers?.[0]?.maxLeverage ?? 10 }));
}

/** Where the stock list came from: Phoenix live, or the copy saved by scripts/markets.py when Phoenix is busy. */
export const stocksSource = { live: true, saved: "" };

async function live(): Promise<Stock[]> {
  const res = await fetch(`${API}/v1/exchange/snapshot`);
  if (!res.ok) throw new Error(`Phoenix market list failed (${res.status})`);
  return parseStocks((await res.json()) as SnapshotBody);
}

/** Phoenix's public API answers 429 to bursts: try twice, then use the saved copy so the page still works. */
export async function fetchStocks(): Promise<Stock[]> {
  for (const wait of [0, 1200]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const stocks = await live();
      Object.assign(stocksSource, { live: true, saved: "" });
      return stocks;
    } catch {
      /* fall through to the next try, then the saved copy */
    }
  }
  const res = await fetch("markets.json");
  if (!res.ok) throw new Error("Phoenix market list unavailable");
  const body = (await res.json()) as SnapshotBody & { saved: string };
  Object.assign(stocksSource, { live: false, saved: body.saved });
  return parseStocks(body);
}

export async function fetchGaps(): Promise<Gaps> {
  const res = await fetch("gaps.json");
  if (!res.ok) throw new Error("gaps.json missing");
  const body = (await res.json()) as { generated: string; markets: { symbol: string; moves: [string, string, number][] }[] };
  const bySymbol = new Map(body.markets.map((m) => [m.symbol, m.moves.map(([from, to, move]) => ({ from, to, move }))]));
  return { generated: body.generated, bySymbol };
}

/** Unix seconds for a New York wall-clock time on `date` (YYYY-MM-DD). */
export function etToUnix(date: string, hour: number, minute = 0): number {
  const guess = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00Z`) / 1000;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
  }).formatToParts(new Date(guess * 1000));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour")) / 1000;
  return guess + (guess - shown) + minute * 60;
}

function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** US market holidays (no cash session) and early-close days (cash closes 1:00 PM ET), from the NYSE calendar. */
const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07",
  "2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18",
  "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const EARLY_CLOSE = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

export const isTradingDay = (date: string): boolean => weekday(date) !== 0 && weekday(date) !== 6 && !HOLIDAYS.has(date);

/** Default close, 3:00 PM ET, as minutes after midnight New York. */
export const DEFAULT_CLOSE_MIN = CLOSE_HOUR_ET * 60;
/** A chosen close time must fall in the cash session: 9:30 AM to 3:55 PM ET. */
export const CLOSE_MIN_RANGE = [9 * 60 + 30, 15 * 60 + 55] as const;
export const clampCloseMin = (m: number): number => Math.min(CLOSE_MIN_RANGE[1], Math.max(CLOSE_MIN_RANGE[0], Math.round(m)));

/** The plan's close time on a day, in minutes: the chosen time, capped at noon on a day the cash market shuts at 1 PM. */
export const closeMinOn = (date: string, atMin = DEFAULT_CLOSE_MIN): number => (EARLY_CLOSE.has(date) ? Math.min(atMin, 12 * 60) : atMin);
const etMinToUnix = (date: string, m: number): number => etToUnix(date, Math.floor(m / 60), m % 60);

/** The last trading day strictly before `date` (skips weekends and US market holidays). */
export function previousWeekday(date: string): string {
  let d = addDays(date, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

const onOrBefore = (date: string): string => (isTradingDay(date) ? date : previousWeekday(date));

/**
 * When a "close before the report" plan closes: 15:00 ET on the last cash session before it.
 * A report with no known time is treated as before the open, so the close can never land after it.
 */
export function closeBeforeEarnings(e: Earnings, atMin = DEFAULT_CLOSE_MIN): number {
  const day = e.time === "amc" ? onOrBefore(e.date) : previousWeekday(e.date);
  return etMinToUnix(day, closeMinOn(day, atMin));
}

/** When a "close before the weekend" plan closes: 15:00 ET on the last trading day of this week (Friday unless it is a holiday). */
export function closeBeforeWeekend(nowSecs: number, atMin = DEFAULT_CLOSE_MIN): number {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ET }).format(new Date(nowSecs * 1000));
  let d = today;
  while (weekday(d) !== 5) d = addDays(d, 1);
  const lastDay = (fri: string) => onOrBefore(fri);
  const first = lastDay(d);
  const at = etMinToUnix(first, closeMinOn(first, atMin));
  if (at > nowSecs) return at;
  const next = lastDay(addDays(d, 7));
  return etMinToUnix(next, closeMinOn(next, atMin));
}

/** The next earnings report still ahead of its close (3:00 PM ET unless another time is chosen), if Phoenix lists one (in any order). */
export function nextEarnings(stock: Stock, nowSecs: number, atMin = DEFAULT_CLOSE_MIN): Earnings | undefined {
  return [...stock.earnings].sort((a, b) => a.date.localeCompare(b.date)).find((e) => closeBeforeEarnings(e, atMin) > nowSecs);
}

export interface NightStats {
  nights: number;
  bigShare: number;
  worst: Night;
  best: Night;
}

/** How often and how far the stock moved between 15:00 ET and 10:00 ET the next trading day. */
export function nightStats(nights: Night[], big = 0.05): NightStats | undefined {
  if (nights.length === 0) return undefined;
  const sorted = [...nights].sort((a, b) => a.move - b.move);
  return {
    nights: nights.length,
    bigShare: nights.filter((n) => Math.abs(n.move) >= big).length / nights.length,
    worst: sorted[0],
    best: sorted[sorted.length - 1],
  };
}

export interface MarketStats {
  nights: number;
  stocks: number;
  share5: number;
  share10: number;
  stocksHit: number;
}

/** Across every stock: how often a night moved at least a 20x margin (5%) or a 10x margin (10%). */
export function marketStats(gaps: Gaps): MarketStats | undefined {
  const all = [...gaps.bySymbol.values()];
  const moves = all.flat().map((n) => Math.abs(n.move));
  if (moves.length === 0) return undefined;
  return {
    nights: moves.length,
    stocks: all.length,
    share5: moves.filter((m) => m >= 0.05).length / moves.length,
    share10: moves.filter((m) => m >= 0.1).length / moves.length,
    stocksHit: all.filter((nights) => nights.some((n) => Math.abs(n.move) >= 0.05)).length,
  };
}
