import { BACKUP_GAP, FEE_PER_SIDE, HORIZON, LOOKBACK, PERIOD_SECS, TIME_PERIODS } from "./config";
import type { Bar } from "./phoenix";
import { decide } from "./rules";

export interface PlanSpec {
  long: boolean;
  entry: number;
  /** 0 switches the rule off. */
  timePeriods: number;
  /** 0 switches the rule off. */
  level: number;
  /** Ordinary Phoenix stop that fires on touch. 0 for none. */
  stop: number;
}

export type Ending = "time" | "level" | "stop" | "open";

export interface Check {
  time: number;
  price: number;
  note: string;
}

export interface Outcome {
  ending: Ending;
  periods: number;
  exit: number;
  /** Result as a fraction of position size, after fees. */
  result: number;
  checks: Check[];
}

export const resultOf = (spec: PlanSpec, exit: number): number =>
  (spec.long ? exit / spec.entry - 1 : 1 - exit / spec.entry) - 2 * FEE_PER_SIDE;

function touchedStop(spec: PlanSpec, bar: Bar): boolean {
  if (spec.stop === 0) return false;
  return spec.long ? bar.low <= spec.stop : bar.high >= spec.stop;
}

/** Run a plan over finished periods that follow `bars[start]`, for at most `horizon` periods. */
export function simulate(bars: Bar[], start: number, spec: PlanSpec, horizon = Infinity): Outcome {
  const checks: Check[] = [];
  let timeDone = false;
  let last = spec.entry;
  let k = 1;
  for (; k <= horizon; k++) {
    const bar = bars[start + k];
    if (!bar || !bar.final) break;
    const time = bar.time + PERIOD_SECS;
    last = bar.close;
    if (touchedStop(spec, bar)) {
      checks.push({ time, price: spec.stop, note: "Backup stop touched" });
      return { ending: "stop", periods: k, exit: spec.stop, result: resultOf(spec, spec.stop), checks };
    }
    const d = decide(spec.long, spec.entry, spec.timePeriods, spec.level, k, bar.close, timeDone);
    timeDone = d.timeDone;
    if (d.reason) {
      const note = d.reason === "time" ? "Not in profit after the time limit: close" : "Period ended past your level: close";
      checks.push({ time, price: bar.close, note });
      return { ending: d.reason, periods: k, exit: bar.close, result: resultOf(spec, bar.close), checks };
    }
    const passed = spec.timePeriods !== 0 && k === spec.timePeriods;
    checks.push({ time, price: bar.close, note: passed ? "In profit at the time limit: stays open" : "No rule met" });
  }
  return { ending: "open", periods: k - 1, exit: last, result: resultOf(spec, last), checks };
}

export interface Summary {
  trades: number;
  mean: number;
  worst: number;
  spread: number;
}

function summarise(results: number[]): Summary {
  const n = results.length;
  const mean = results.reduce((a, b) => a + b, 0) / n;
  const spread = Math.sqrt(results.reduce((a, b) => a + (b - mean) ** 2, 0) / n);
  return { trades: n, mean, worst: Math.min(...results), spread };
}

/** The level a trader already watches: the low (or high) of the last three hours. */
export function recentLevel(bars: Bar[], i: number, long: boolean): number {
  const window = bars.slice(Math.max(0, i - LOOKBACK + 1), i + 1);
  return long ? Math.min(...window.map((b) => b.low)) : Math.max(...window.map((b) => b.high));
}

export type Variant = "stop" | "time" | "level";

function variantSpec(variant: Variant, long: boolean, entry: number, level: number): PlanSpec {
  const backup = long ? level * (1 - BACKUP_GAP) : level * (1 + BACKUP_GAP);
  if (variant === "level") return { long, entry, timePeriods: 0, level, stop: backup };
  return { long, entry, timePeriods: variant === "time" ? TIME_PERIODS : 0, level: 0, stop: level };
}

/** One trade opened every hour, each ended by its plan or after 24 hours. */
export function replayAll(bars: Bar[], long: boolean, variant: Variant): Summary {
  const results: number[] = [];
  for (let i = LOOKBACK; i + HORIZON < bars.length; i += 4) {
    const entry = bars[i].close;
    const level = recentLevel(bars, i, long);
    if (long ? level >= entry : level <= entry) continue;
    results.push(simulate(bars, i, variantSpec(variant, long, entry, level), HORIZON).result);
  }
  return summarise(results);
}
