import { readFileSync } from "node:fs";
import { beforeAll, expect, test } from "vitest";
import type { Bar } from "./phoenix";
import { closeBound, loadRules, profitThreshold } from "./rules";
import { simulate } from "./sim";

beforeAll(async () => {
  await loadRules(readFileSync("public/rules.wasm"));
});

const bars = (closes: number[], lows: number[] = closes): Bar[] =>
  closes.map((close, i) => ({ time: i * 900, open: close, high: close, low: lows[i], close, final: true }));

const flat = (n: number, price: number): number[] => Array.from({ length: n }, () => price);

test("time rule closes a long that is not in profit after 12 periods", () => {
  const out = simulate(bars(flat(20, 100)), 0, { long: true, entry: 100, timePeriods: 12, level: 0, stop: 0 });
  expect([out.ending, out.periods]).toEqual(["time", 12]);
});

test("time rule leaves a long in profit open", () => {
  const out = simulate(bars([100, ...flat(19, 101)]), 0, { long: true, entry: 100, timePeriods: 12, level: 0, stop: 0 });
  expect(out.ending).toBe("open");
});

test("level rule ignores a dip inside the period and closes on a period end below", () => {
  const closes = [100, 99.5, 99.5, 98.9];
  const lows = [100, 98.5, 99.5, 98.9];
  const out = simulate(bars(closes, lows), 0, { long: true, entry: 100, timePeriods: 0, level: 99, stop: 97 });
  expect([out.ending, out.periods, out.exit]).toEqual(["level", 3, 98.9]);
});

test("backup stop fires on touch", () => {
  const out = simulate(bars([100, 99.5], [100, 96.9]), 0, { long: true, entry: 100, timePeriods: 0, level: 99, stop: 97 });
  expect([out.ending, out.exit]).toEqual(["stop", 97]);
});

test("a short mirrors a long", () => {
  const out = simulate(bars([100, 100.5, 101.2]), 0, { long: false, entry: 100, timePeriods: 0, level: 101, stop: 0 });
  expect([out.ending, out.periods]).toEqual(["level", 2]);
});

test("fee threshold and close bound match the program's constants", () => {
  expect(profitThreshold(true, 100)).toBeCloseTo(100.07, 4);
  expect(closeBound(true, 100)).toBeCloseTo(99.5, 4);
  expect(closeBound(false, 100)).toBeCloseTo(100.5, 4);
});
