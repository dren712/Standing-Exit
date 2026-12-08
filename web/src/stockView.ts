import { clock, duration, pct } from "./format";
import {
  closeBeforeEarnings,
  closeBeforeWeekend,
  DEFAULT_CLOSE_MIN,
  type Gaps,
  type MarketStats,
  type Night,
  nextEarnings,
  nightStats,
  type Stock,
  isTradingDay,
} from "./stocks";

export type Event = "earnings" | "weekend";

const nyTime = (secs: number): string =>
  new Date(secs * 1000).toLocaleString("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const localTime = (secs: number): string =>
  new Date(secs * 1000).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export interface CloseInfo {
  at?: number;
  text: string;
  ny?: string;
  local?: string;
}

/** "3:00 PM" for minutes after midnight. */
export const clockLabel = (m: number): string => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${m >= 720 ? "PM" : "AM"}`;

/** When the plan would close, in both New York time and the user's local time. */
export function closeLine(stock: Stock, event: Event, now: number, atMin = DEFAULT_CLOSE_MIN): CloseInfo {
  if (event === "weekend") {
    const at = closeBeforeWeekend(now, atMin);
    return {
      at,
      ny: `${nyTime(at)} ET`,
      local: localTime(at),
      text: `Closes before the cash market shuts for the weekend.`,
    };
  }
  const e = nextEarnings(stock, now, atMin);
  if (!e) return { text: `Phoenix lists no upcoming earnings date for ${stock.symbol}.` };
  const at = closeBeforeEarnings(e, atMin);
  const when = e.time === "bmo" ? "before the open" : e.time === "amc" ? "after the close" : "time not announced";
  const t = clockLabel(atMin);
  const why = e.time === "amc" ? `at ${t} New York on report day, before the 4 PM bell` : e.time === "bmo" ? `at ${t} New York on the last trading day before the report` : `at ${t} New York on the last trading day before the report, in case it reports before the open`;
  const before = new Date(`${e.date}T12:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  const beforeIso = before.toISOString().slice(0, 10);
  const weekdayHoliday = e.time !== "amc" && before.getUTCDay() !== 0 && before.getUTCDay() !== 6 && !isTradingDay(beforeIso);
  const holiday = weekdayHoliday
    ? ` ${before.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}, ${shortDay(beforeIso)}, is a US market holiday.`
    : "";
  return {
    at,
    ny: `${nyTime(at)} ET`,
    local: localTime(at),
    text: `${stock.name} reports ${shortDay(e.date)} (${when}). The close runs ${why}.${holiday}`,
  };
}

const shortDay = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function gapTableRow(n: Night, margin: number): string {
  const neg = n.move < 0;
  const wiped = Math.abs(n.move) >= margin;
  const extra = wiped ? (neg ? " / Margin wiped" : " / Margin wiped (short)") : "";
  const impact = `${neg ? "Fall avoided (long)" : "Rise missed (long)"}<span class="imp-x">${extra}</span>`;
  return `<tr>
    <td class="num">${shortDay(n.from)} – ${shortDay(n.to)}</td>
    <td class="impact"><i style="background:var(--${neg ? "fall" : "rise"})"></i>${impact}</td>
    <td class="n ${neg ? "c-fall" : "c-rise"}">${pct(n.move, 1)}</td>
  </tr>`;
}

/** Company logo tile with a ticker-initials fallback when the image is missing. */
const logoSrc = (symbol: string): string => (symbol === "SOL" ? "/logos/brand/solana.svg" : `/logos/stocks/${symbol}.png`);

export const logoHtml = (symbol: string, size: "" | "s" | "l" = ""): string =>
  `<i class="lg ${size}${symbol === "SOL" ? " dark" : ""}" aria-hidden="true"><img src="${logoSrc(symbol)}" alt="" loading="lazy" onerror="this.parentElement.dataset.fb='${symbol.slice(0, 2)}';this.remove()" /></i>`;

/** Value label for a bar taller than the chart scale. */
const cutLabel = (move: number, x: number, y: number, plot: number): string =>
  `<text class="cut" x="${Math.min(plot - 24, Math.max(24, x)).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" fill="${move < 0 ? "var(--fall)" : "var(--rise)"}">${pct(move, 1)}</text>`;

const CHART = { W: 744, H: 300, gut: 124, pad: 18 };

/** Every night as one bar, oldest to newest. Threshold labels sit in the right gutter, never on the bars. */
export function nightChartSvg(nights: Night[], margin: number): string {
  const { W, H, gut, pad } = CHART;
  const plot = W - gut;
  const mid = H / 2;
  // Scale is capped at three margins so one outlier night cannot flatten the rest; taller bars are cut and labelled.
  const maxAbs = Math.min(Math.max(...nights.map((n) => Math.abs(n.move)), margin * 1.25), margin * 3);
  const y = (v: number) => mid - (Math.max(-maxAbs, Math.min(maxAbs, v)) / maxAbs) * (mid - pad);
  const step = plot / nights.length;
  const bars = nights
    .map((n, i) => {
      const hit = Math.abs(n.move) >= margin;
      const top = Math.min(y(n.move), mid);
      const h = Math.max(1.5, Math.abs(y(n.move) - mid));
      const fill = hit ? (n.move < 0 ? "var(--fall)" : "var(--rise)") : "var(--text-3)";
      return `<rect class="bar${n.move < 0 ? " dn" : ""}" style="--i:${i}" fill="${fill}" x="${(i * step + step * 0.16).toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(1.5, step * 0.68).toFixed(1)}" height="${h.toFixed(1)}" rx="1"><title>${shortDay(n.from)} – ${shortDay(n.to)}: ${pct(n.move, 1)}</title></rect>${Math.abs(n.move) > maxAbs ? cutLabel(n.move, i * step + step / 2, n.move > 0 ? pad - 6 : H - pad + 14, plot) : ""}`;
    })
    .join("");
  const line = (v: number) => `<line class="thr" x1="0" x2="${plot + 8}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" />`;
  const label = `${Math.round(margin * 100)}%`;
  const tx = plot + 16;
  return `<svg class="nchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Overnight move for each of ${nights.length} nights; dashed lines mark the ${label} margin">
      <line class="zero" x1="0" x2="${plot + 8}" y1="${mid}" y2="${mid}" />${line(margin)}${line(-margin)}
      <text x="${tx}" y="${(y(margin) + 4).toFixed(1)}">+${label}<tspan class="gx"> short wiped</tspan></text>
      <text x="${tx}" y="${mid + 4}">0%</text>
      <text x="${tx}" y="${(y(-margin) + 4).toFixed(1)}">−${label}<tspan class="gx"> long wiped</tspan></text>
      <text x="0" y="${H - 2}">${shortDay(nights[0].from)}</text>
      <text x="${plot}" y="${H - 2}" text-anchor="end">${shortDay(nights[nights.length - 1].to)}</text>
      ${bars}
    </svg>`;
}

const num = (v: string | number): string => `<span class="num">${v}</span>`;

function kpisHtml(s: NonNullable<ReturnType<typeof nightStats>>, leverage: number, hits: number): string {
  const margin = Math.round(100 / leverage);
  return `<div class="kpis">
    <div><span class="cap">Margin at ${leverage}x</span><div class="v">${margin}%</div></div>
    <div><span class="cap">Nights past margin</span><div class="v">${hits} <small>/ ${s.nights}</small></div></div>
    <div><span class="cap">Worst night</span><div class="v c-fall">${pct(s.worst.move, 1)}</div></div>
    <div><span class="cap">Best night</span><div class="v c-rise">${pct(s.best.move, 1)}</div></div>
  </div>`;
}

/** Stock heading for the Protect workspace: logo, ticker, name and the overnight window. */
export const stockHeadHtml = (stock: Stock): string =>
  `${logoHtml(stock.symbol, "l")}<div><div class="nm">${stock.symbol}<span>${stock.name}</span></div>
    <div class="cap" style="margin-top:6px">Each night from the exit time · 3 PM → 10 AM New York · Phoenix limit ${stock.maxLeverage}x</div></div>`;

/** Overnight sentence, KPIs, chart and the largest gaps (rises missed shown beside falls avoided). */
export function nightsHtml(stock: Stock, gaps: Gaps, leverage = 20, e?: EarningsNights): string {
  const nights = gaps.bySymbol.get(stock.symbol) ?? [];
  const margin = 1 / leverage;
  const s = nightStats(nights, margin);
  if (!s) return `<p class="small" style="margin-top:36px">No Phoenix price history for ${stock.symbol} yet.</p>`;
  const byMove = [...nights].sort((a, b) => a.move - b.move);
  const sample = [...byMove.slice(0, 3), ...byMove.slice(-3).reverse()].sort(
    (a, b) => Math.abs(b.move) - Math.abs(a.move),
  );
  const rows = sample.map((n) => gapTableRow(n, margin)).join("");
  const hits = nights.filter((n) => Math.abs(n.move) >= margin).length;
  const pctMargin = Math.round(margin * 100);
  const whole = (v: number): number => Math.round(v * 100);
  const biggest = Math.max(Math.abs(s.worst.move), Math.abs(s.best.move));
  // A stock that never crossed its margin on an ordinary night: say so, then say what earnings nights do.
  const quiet = `${stock.symbol}'s largest move between 3 PM and 10 AM in ${num(s.nights)} nights was ${num(`${(biggest * 100).toFixed(1)}%`)},
      ${num(`${whole(biggest / margin)}%`)} of that margin.${e ? ` Earnings nights are different: across Phoenix stock perps, ${num(`${whole(e.fullMarginEarnings)}%`)} of them moved past the whole margin, against ${num(`${whole(e.fullMarginOther)}%`)} of other nights.` : ""}`;
  const lede = hits > 0 ? `${stock.symbol} moved more than that between 3 PM and 10 AM on ${num(hits)} of ${num(s.nights)} nights.` : quiet;
  return `
    <p class="h2 gap-lede">At ${num(`${leverage}x`)} your margin is ${num(`${pctMargin}%`)} of position size.
      ${lede}</p>
    ${kpisHtml(s, leverage, hits)}
    ${nightChartSvg(nights, margin)}
    <p class="cap" style="margin-top:10px">1 bar = 1 night, 3 PM to 10 AM New York (includes the last trading hour and the next open). Coloured bars crossed the ${pctMargin}% margin line.</p>
    <div class="gaps-hd"><h3 class="h3">Largest overnight gaps · 6 months</h3><span class="cap">Rises missed shown beside falls avoided</span></div>
    <table>
      <thead><tr><th style="width:190px">Night</th><th>Impact at ${leverage}x</th><th class="n">Overnight gap</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p class="cap foot-cap">Closing at 3:00 PM New York time removes the jump in both directions, including the rises.
      Protection, not a prediction. A long is hurt only by falls and a short only by rises. Phoenix 1-hour mark prices (15:00 → 10:00 NY), updated ${clock(Date.parse(gaps.generated) / 1000)}.</p>`;
}

/** The three first-screen figures, computed from the same price history the ledger uses. */
export interface EarningsNights {
  reports: number;
  stocks: number;
  medianEarnings: number;
  medianOther: number;
  share5Earnings: number;
  fullMarginEarnings: number;
  fullMarginOther: number;
  longWipedEarnings: number;
  shortWipedEarnings: number;
}

/** One past earnings report, minute by minute. Bars are [unix seconds, mark open, mark close]. */
export interface EarningsMinute {
  symbol: string;
  date: string;
  bars: [number, number, number][];
  exitAt: number;
  exitPrice: number;
  jumpAt: number;
  jumpFrom: number;
  jumpTo: number;
  jump: number;
}

const STOP_DISTANCE = 0.05;
const usd = (v: number): string => `$${v.toFixed(2)}`;
const nyClock = (secs: number): string =>
  new Date(secs * 1000).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });

/** `narrow` is the phone drawing: taller, with the price labels inside the plot. */
function minuteChartSvg(m: EarningsMinute, stop: number, narrow = false): string {
  const W = narrow ? 640 : 1200, H = narrow ? 460 : 400, padR = narrow ? 0 : 190, padT = narrow ? 48 : 30, padB = narrow ? 56 : 44;
  const id = narrow ? "n" : "w";
  const plot = W - padR;
  const prices = m.bars.flatMap((b) => [b[1], b[2]]);
  const lo = Math.min(...prices), hi = Math.max(...prices, m.exitPrice);
  const x = (i: number) => (i / (m.bars.length - 1)) * plot;
  const y = (p: number) => padT + ((hi - p) / (hi - lo)) * (H - padT - padB);
  const path = m.bars.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(b[2]).toFixed(1)}`).join("");
  const at = m.bars.findIndex((b) => b[0] === m.jumpAt);
  const row = (p: number, cls: string, text: string) =>
    narrow
      ? `<line class="${cls}" x1="0" x2="${plot}" y1="${y(p).toFixed(1)}" y2="${y(p).toFixed(1)}" /><text class="${cls}" x="${plot}" y="${(y(p) - 9).toFixed(1)}" text-anchor="end">${text}</text>`
      : `<line class="${cls}" x1="0" x2="${plot + 8}" y1="${y(p).toFixed(1)}" y2="${y(p).toFixed(1)}" /><text class="${cls}" x="${plot + 18}" y="${(y(p) + 4).toFixed(1)}">${text}</text>`;
  const gapTop = y(Math.max(stop, m.jumpTo)), gapH = Math.abs(y(m.jumpTo) - y(stop));
  // The band the mark skipped in one minute: between the stop and the next minute's price.
  const gap = stop > m.jumpTo
    ? `<rect class="gap" x="0" y="${gapTop.toFixed(1)}" width="${plot}" height="${gapH.toFixed(1)}" fill="url(#mgap${id})" />
       <text class="gapt" x="${(x(at) + 18).toFixed(1)}" y="${(gapTop + gapH / 2 + (narrow ? 14 : 4)).toFixed(1)}">skipped in one minute</text>`
    : "";
  return `<svg class="mchart ${narrow ? "narrow" : "wide"}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${m.symbol} price each minute around its earnings report">
    <defs>
      <linearGradient id="marea${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--paper)" stop-opacity=".16" /><stop offset="1" style="stop-color:var(--paper)" stop-opacity="0" /></linearGradient>
      <pattern id="mgap${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="rgba(255,107,107,.07)" /><line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,107,107,.28)" stroke-width="1.5" style="stroke-dasharray:none" /></pattern>
    </defs>
    ${gap}
    <line class="rep" x1="${x(at).toFixed(1)}" x2="${x(at).toFixed(1)}" y1="${padT - 12}" y2="${H - padB + 6}" /><text class="rep" x="${(x(at) - 10).toFixed(1)}" y="${padT - (narrow ? 22 : 14)}" text-anchor="end">Report · ${nyClock(m.jumpAt)}</text>
    ${row(m.exitPrice, "ex", `Standing exit ${usd(m.exitPrice)}`)}${row(stop, "st", `Stop-loss set ${usd(stop)}`)}${row(m.jumpTo, "fl", `First price ${usd(m.jumpTo)}`)}
    <g class="px"><path class="ar" fill="url(#marea${id})" d="${path}L${plot} ${H - padB}L0 ${H - padB}Z" /><path d="${path}" /></g>
    <circle class="fl halo" cx="${x(at).toFixed(1)}" cy="${y(m.jumpTo).toFixed(1)}" r="11" /><circle class="fl" cx="${x(at).toFixed(1)}" cy="${y(m.jumpTo).toFixed(1)}" r="4.5" />
    <text x="0" y="${H - 12}">${nyClock(m.bars[0][0])} NY</text><text x="${plot}" y="${H - 12}" text-anchor="end">${nyClock(m.bars[m.bars.length - 1][0])}</text>
  </svg>`;
}

const MARGIN = 1_000, LEVERAGE = 10;
const clockIn = (secs: number, timeZone?: string): string =>
  new Date(secs * 1000).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });

/** What is left of $1,000 margin at 10x on a long held from the 3 PM price, if it sells at `price` (fees left out). */
const marginLeft = (m: EarningsMinute, price: number): number => Math.max(0, MARGIN + MARGIN * LEVERAGE * (price / m.exitPrice - 1));

/** One real report, as three traders with the same long: held, a stop-loss, and a standing exit at 3 PM. */
export function stopCaseHtml(m: EarningsMinute): string {
  const stop = m.jumpFrom * (1 - STOP_DISTANCE);
  const day = shortDay(m.date);
  const past = (stop - m.jumpTo) / stop;
  const held = marginLeft(m, m.jumpTo);
  return `<div class="stopcase-hd">
      <div>
        <span class="label">Replay: same night, three traders</span>
        <h2 class="tt">${m.symbol} fell ${(Math.abs(m.jump) * 100).toFixed(1)}% in one minute. <span>The first price after the stop was ${Math.round(past * 100)}% lower.</span></h2>
      </div>
      <p class="lead">${day}, ${nyClock(m.jumpAt)} New York, just after its earnings report: ${num(clockIn(m.jumpAt, "Asia/Seoul"))} in Seoul,
        ${num(clockIn(m.jumpAt))} where you are. Replaying Phoenix's prices, three traders each hold a ${num(`$${(MARGIN * LEVERAGE).toLocaleString("en-US")}`)} long
        (${LEVERAGE}x on ${num(`$${MARGIN.toLocaleString("en-US")}`)}). The mark went from ${num(usd(m.jumpFrom))} to ${num(usd(m.jumpTo))} in one minute,
        straight through a stop set ${Math.round(STOP_DISTANCE * 100)}% below at ${num(usd(stop))}.</p>
    </div>
    <div class="stopcase-card">
      <div class="stopcase-top">${logoHtml(m.symbol)}<b class="num">${m.symbol}</b><span class="cap">${day} · Phoenix 1-minute mark price</span></div>
      ${minuteChartSvg(m, stop)}${minuteChartSvg(m, stop, true)}
      <ul class="cmp three">
        <li class="bad"><span class="cap">Held through the report</span><b class="num c-fall">${held ? usd(held) : "Liquidated"}</b><span class="small">asleep, no exit set</span></li>
        <li class="bad"><span class="cap">Stop-loss at ${usd(stop)}</span><b class="num c-fall">${held ? usd(held) : "Margin gone"}</b><span class="small">first price after the jump: ${usd(m.jumpTo)}</span></li>
        <li class="good"><span class="cap">Standing Exit at 3:00 PM</span><b class="num c-bell">$${MARGIN.toLocaleString("en-US")} kept</b><span class="small">would have closed at ${usd(m.exitPrice)}, an hour before the bell</span></li>
      </ul>
    </div>
    <p class="cap stopcase-note">A replay on Phoenix 1-minute mark prices, not a live trade; each position measured from the 3:00 PM mark, fees and funding left out. A standing exit also gives up the gain when a report goes well.</p>`;
}

export function heroStatsHtml(m: MarketStats, e?: EarningsNights, minute?: EarningsMinute): string {
  const nights = m.nights.toLocaleString("en-US");
  const whole = (v: number): number => Math.round(v * 100);
  const first = e
    ? `<li><div class="fig" data-count="${e.medianEarnings / e.medianOther}" data-from="1" data-decimals="1" data-suffix="x">${Math.round(e.medianEarnings / e.medianOther)}x</div>
      <p>the typical move on an earnings night: ${(e.medianEarnings * 100).toFixed(1)}%, against ${(e.medianOther * 100).toFixed(1)}% on other nights.</p>
      <div class="cap">${e.reports} reports on ${e.stocks} stocks, 3 PM to 10 AM New York</div></li>`
    : `<li><div class="fig">${(m.share10 * 100).toFixed(1)}%</div><p>of nights moved 10% or more between 3 PM and 10 AM New York,
      the whole margin of a 10x position.</p><div class="cap">${nights} stock-nights</div></li>`;
  const second = minute
    ? `<li><div class="fig c-fall" data-count="${minute.jump * 100}" data-decimals="1" data-suffix="%">${pct(minute.jump, 1)}</div>
      <p>in one minute on ${minute.symbol}, just after its ${shortDay(minute.date)} report.</p>
      <div class="cap">Phoenix 1-minute mark prices</div></li>`
    : "";
  const third = e
    ? `<li><div class="fig" data-count="${whole(e.fullMarginEarnings)}" data-suffix="%">${whole(e.fullMarginEarnings)}%</div>
      <p>of earnings nights moved past the whole margin at the stock's top Phoenix leverage. On other nights: ${whole(e.fullMarginOther)}%.</p>
      <div class="cap">At top leverage, falls hit longs ${whole(e.longWipedEarnings)}% of the time and rises hit shorts ${whole(e.shortWipedEarnings)}%</div></li>`
    : "";
  return `
    ${first}
    ${second}
    ${third}`;
}

export interface Upcoming {
  stock: Stock;
  e: NonNullable<ReturnType<typeof nextEarnings>>;
}

/** Stocks with a scheduled report, soonest first. */
export function upcomingEarnings(stocks: Stock[], now: number): Upcoming[] {
  return stocks
    .map((s) => ({ stock: s, e: nextEarnings(s, now) }))
    .filter((x): x is Upcoming => Boolean(x.e))
    .sort((a, b) => closeBeforeEarnings(a.e) - closeBeforeEarnings(b.e));
}

export const reportDay = (iso: string): string => shortDay(iso);

/** Upcoming earnings cards across the Phoenix stock perps, soonest first. */
export function calendarHtml(stocks: Stock[], gaps: Gaps, selected: string, now: number): string {
  const upcoming = upcomingEarnings(stocks, now).slice(0, 12);
  if (!upcoming.length) return `<p class="small">Phoenix lists no upcoming earnings dates right now. Pick any stock in the order ticket.</p>`;
  return upcoming
    .map(({ stock, e }) => {
      const stats = nightStats(gaps.bySymbol.get(stock.symbol) ?? []);
      const worst = stats ? `<span class="t3">worst </span><span class="num c-fall">${pct(stats.worst.move, 1)}</span>` : `<span class="t3">New listing</span>`;
      const on = stock.symbol === selected;
      const when = e.time === "bmo" ? "Pre-open" : e.time === "amc" ? "After close" : "Time TBA";
      return `<button type="button" class="ec${on ? " on" : ""}" data-sym="${stock.symbol}" aria-pressed="${on}">
        ${logoHtml(stock.symbol)}<span><b>${stock.symbol}</b><i>${stock.name}</i></span><span class="d">${shortDay(e.date)}</span>
        <span class="f"><span>${when}</span><span>${worst}</span></span>
      </button>`;
    })
    .join("");
}

/** The next few Phoenix reports for the Overview, each with its 3 PM New York close. */
export function soonHtml(stocks: Stock[], now: number): string {
  return upcomingEarnings(stocks, now)
    .slice(0, 6)
    .map(({ stock, e }) => {
      const at = closeBeforeEarnings(e);
      return `<a class="soon-c" href="#stockCard" data-nav="protect" data-sym="${stock.symbol}">
        ${logoHtml(stock.symbol)}<b class="num">${stock.symbol}</b><span class="d">${shortDay(e.date)}</span>
        <span class="cap">Close ${shortDay(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(at * 1000)))} · ${nyClock(at).replace(":00", "")} NY</span>
      </a>`;
    })
    .join("");
}

export function countdown(at: number | undefined, now: number): string {
  return at ? `In ${duration(at - now)}` : "";
}

