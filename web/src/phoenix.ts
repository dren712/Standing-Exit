import { CANDLES_URL } from "./config";

export interface Bar {
  /** Start of the 15-minute period, in seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  final: boolean;
}

interface ApiBar {
  time: number;
  markOpen: number;
  markHigh: number;
  markLow: number;
  markClose: number;
  isFinal: boolean;
}

/** Phoenix mark-price candles for the last `days` days, oldest first. Read-only. */
export async function fetchBars(days: number, symbol: string): Promise<Bar[]> {
  const to = Date.now();
  const from = to - days * 86_400_000;
  const res = await fetch(`${CANDLES_URL}/${symbol}?timeframe=15m&from=${from}&to=${to}`);
  if (!res.ok) throw new Error(`Phoenix price request failed (${res.status})`);
  const body = (await res.json()) as { bars: ApiBar[] };
  return body.bars
    .map((b) => ({
      time: Math.floor(b.time / 1000),
      open: b.markOpen,
      high: b.markHigh,
      low: b.markLow,
      close: b.markClose,
      final: b.isFinal,
    }))
    .sort((a, b) => a.time - b.time);
}
