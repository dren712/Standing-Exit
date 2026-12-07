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

export async function fetchStocks(): Promise<Stock[]> {
  const res = await fetch(`${API}/v1/exchange/snapshot`);
  if (!res.ok) throw new Error(`Phoenix market list failed (${res.status})`);
  const body = (await res.json()) as {
    markets: { symbol: string; leverageTiers?: { maxLeverage: number }[]; metadata?: { assetClass?: string; name?: string; earningsDatesV2?: Earnings[] } }[];
  };
  return body.markets
    .filter((m) => m.metadata?.assetClass === "equities")
    .map((m) => ({ symbol: m.symbol, name: m.metadata?.name ?? m.symbol, earnings: m.metadata?.earningsDatesV2 ?? [], maxLeverage: m.leverageTiers?.[0]?.maxLeverage ?? 10 }));
}

export async function fetchGaps(): Promise<Gaps> {
  const res = await fetch("gaps.json");
  if (!res.ok) throw new Error("gaps.json missing");
  const body = (await res.json()) as { generated: string; markets: { symbol: string; moves: [string, string, number][] }[] };
  const bySymbol = new Map(body.markets.map((m) => [m.symbol, m.moves.map(([from, to, move]) => ({ from, to, move }))]));
  return { generated: body.generated, bySymbol };
}

/** Unix seconds for a New York wall-clock time on `date` (YYYY-MM-DD). */
export function etToUnix(date: string, hour: number): number {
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
  return guess + (guess - shown);
}

function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The last weekday strictly before `date`. */
export function previousWeekday(date: string): string {
  let d = addDays(date, -1);
  while (weekday(d) === 0 || weekday(d) === 6) d = addDays(d, -1);
  return d;
}

/**
 * When a "close before the report" plan closes: 15:00 ET on the last cash session before it.
 * A report with no known time is treated as before the open, so the close can never land after it.
 */
export function closeBeforeEarnings(e: Earnings): number {
  const day = e.time === "amc" ? e.date : previousWeekday(e.date);
  return etToUnix(day, CLOSE_HOUR_ET);
}

/** When a "close before the weekend" plan closes: 15:00 ET on the coming Friday. */
export function closeBeforeWeekend(nowSecs: number): number {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ET }).format(new Date(nowSecs * 1000));
  let d = today;
  while (weekday(d) !== 5) d = addDays(d, 1);
  const at = etToUnix(d, CLOSE_HOUR_ET);
  return at > nowSecs ? at : etToUnix(addDays(d, 7), CLOSE_HOUR_ET);
}

/** The next earnings report still ahead of a 15:00 ET close, if Phoenix lists one. */
export function nextEarnings(stock: Stock, nowSecs: number): Earnings | undefined {
  return stock.earnings.find((e) => closeBeforeEarnings(e) > nowSecs);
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
