import { FEE_PER_SIDE, PERIOD_SECS } from "./config";
import { clock, duration, pct, signedUsd, tone, usd } from "./format";
import type { Bar } from "./phoenix";
import { profitThreshold } from "./rules";
import { replayAll, resultOf, simulate } from "./sim";
import type { Outcome, PlanSpec, Summary, Variant } from "./sim";
import type { PracticePlan } from "./store";

const ENDINGS: Record<Outcome["ending"], string> = {
  time: "Closed by the 3-hour rule",
  level: "Closed by the level rule",
  stop: "Closed by the backup stop",
  open: "Still open",
};

/** Every way the plan can end, in dollars, before anything is started. */
export function happenLines(spec: PlanSpec, size: number): string[] {
  const side = spec.long ? "below" : "above";
  const lines: string[] = [];
  if (spec.timePeriods !== 0) {
    const need = usd(profitThreshold(spec.long, spec.entry));
    lines.push(`After 3 hours, if the price is not ${spec.long ? "above" : "below"} ${need} (your entry plus fees), it closes at the price then.`);
  }
  if (spec.level !== 0) {
    const at = signedUsd(size * resultOf(spec, spec.level));
    lines.push(`If a 15-minute period ends ${side} ${usd(spec.level)}, it closes then: about ${at}, or worse if the price has moved further.`);
  }
  const stop = signedUsd(size * resultOf(spec, spec.stop));
  lines.push(`If the price touches ${usd(spec.stop)} first, Phoenix's own stop closes it: about ${stop}.`);
  lines.push("Otherwise it stays open until you close it yourself.");
  return lines;
}

export const feeLine = (size: number): string =>
  `Fees: about ${usd(size * 2 * FEE_PER_SIDE)} to open and close (0.035% each way, an assumption). Funding and slippage are not included. These rules carry out your decision; they do not make a trade more profitable.`;

export function outcomeLine(outcome: Outcome, size: number): string {
  const result = `<b class="${tone(outcome.result)}">${pct(outcome.result)} (${signedUsd(size * outcome.result)})</b>`;
  if (outcome.ending === "open") return `Still open after ${duration(outcome.periods * PERIOD_SECS)}, now at ${result}.`;
  return `${ENDINGS[outcome.ending]} after ${duration(outcome.periods * PERIOD_SECS)} at ${usd(outcome.exit)}: ${result}.`;
}

function planCard(plan: PracticePlan, bars: Bar[], now: number): string {
  const start = bars.findIndex((b) => b.time === plan.startTime);
  if (start < 0) return "";
  const outcome = simulate(bars, start, plan.spec);
  const open = outcome.ending === "open";
  const next = plan.startTime + (outcome.periods + 2) * PERIOD_SECS;
  const tag = open ? `<span class="tag live">Open, next check in ${duration(next - now)}</span>` : `<span class="tag">Ended</span>`;
  const rules = [plan.spec.timePeriods ? "3-hour rule" : "", plan.spec.level ? `${plan.levelLabel} ${usd(plan.spec.level)}` : ""];
  const checks = outcome.checks.slice(-8).reverse().map((c) => `<li>${clock(c.time)}: ${usd(c.price)}. ${c.note}.</li>`);
  return `<div class="plan">
    <div class="head">
      <div><b>${plan.spec.long ? "Long" : "Short"} ${usd(plan.size, 0)}</b> from ${usd(plan.spec.entry)}${tag}</div>
      <button type="button" class="lnk" data-remove="${plan.id}">Remove</button>
    </div>
    <div class="muted small">${rules.filter(Boolean).join(" · ")} · backup stop ${usd(plan.spec.stop)} · started ${clock(plan.startTime + PERIOD_SECS)}</div>
    <div>${outcomeLine(outcome, plan.size)}</div>
    <details><summary>${outcome.checks.length} checks so far</summary><ul>${checks.join("")}</ul></details>
  </div>`;
}

export function plansHtml(plans: PracticePlan[], bars: Bar[], now: number): string {
  const cards = plans.map((p) => planCard(p, bars, now)).join("");
  return (
    cards ||
    `<div class="empty"><div><div class="t">None yet.</div><p class="small">Start one from the plan form, or click a past period on the chart to start one from there and see it finish straight away.</p></div><button type="button" class="btn sec sm" data-pick-candle>Pick a past candle</button></div>`
  );
}

const ROWS: [Variant, string][] = [
  ["stop", "Ordinary stop only"],
  ["time", "Stop plus the 3-hour rule"],
  ["level", "Level rule with backup stop"],
];

function sideTable(title: string, rows: [string, Summary][]): string {
  const body = rows.map(([name, s]) =>
    `<tr><td>${name}</td><td class="n">${pct(s.worst)}</td><td class="n">${(s.spread * 100).toFixed(2)}%</td><td class="n ${tone(s.mean)}">${pct(s.mean)}</td></tr>`);
  const th = (a: string, b: string) => `<th class="n">${a}<span class="dx"> ${b}</span></th>`;
  return `<div><div class="hist-side-hd"><span class="label">${title}</span><span class="cap num">${rows[0][1].trades} trades</span></div><table>
    <thead><tr><th></th>${th("Worst", "trade")}${th("Spread", "of results")}${th("Average", "trade")}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

export interface Replay {
  html: string;
  reading: string;
}

export function replayTable(bars: Bar[]): Replay {
  const run = (long: boolean): [string, Summary][] => ROWS.map(([v, name]) => [name, replayAll(bars, long, v)]);
  const [long, short] = [run(true), run(false)];
  const narrower = [long, short].every((r) => r[1][1].spread < r[0][1].spread && r[1][1].worst >= r[0][1].worst);
  const reading = narrower
    ? "In this window the 3-hour rule gave a smaller worst loss and a narrower spread of results in both directions. The average moved with the market's direction, so this is steadier results, not extra profit. The level rule's numbers are shown as they are, including where it did worse."
    : "In this window the 3-hour rule did not narrow results in both directions. The numbers are shown as they are.";
  return { html: `<div class="hist-grid">${sideTable("Long", long)}${sideTable("Short", short)}</div>`, reading };
}
