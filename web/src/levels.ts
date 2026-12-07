import type { Bar } from "./phoenix";
import { recentLevel } from "./sim";

export type LevelId = "recent" | "today" | "yesterday";

export interface NamedLevel {
  id: LevelId;
  label: string;
  price: number;
  /** A level must sit on the losing side of the entry price. */
  usable: boolean;
}

const DAY = 86_400;

function extreme(bars: Bar[], long: boolean): number | undefined {
  if (bars.length === 0) return undefined;
  return long ? Math.min(...bars.map((b) => b.low)) : Math.max(...bars.map((b) => b.high));
}

/** Levels a trader already watches, as of `bars[i]`. Days are UTC days. */
export function namedLevels(bars: Bar[], i: number, long: boolean, entry: number): NamedLevel[] {
  const upTo = bars.slice(0, i + 1);
  const day = Math.floor(bars[i].time / DAY) * DAY;
  const word = long ? "low" : "high";
  const candidates: [LevelId, string, number | undefined][] = [
    ["recent", `Last 3 hours' ${word}`, recentLevel(bars, i, long)],
    ["today", `Today's ${word}`, extreme(upTo.filter((b) => b.time >= day), long)],
    ["yesterday", `Yesterday's ${word}`, extreme(upTo.filter((b) => b.time >= day - DAY && b.time < day), long)],
  ];
  return candidates
    .filter((c): c is [LevelId, string, number] => c[2] !== undefined)
    .map(([id, label, price]) => ({ id, label, price, usable: long ? price < entry : price > entry }));
}
