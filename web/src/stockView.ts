import { clock, duration, pct } from "./format";
import {
  closeBeforeEarnings,
  closeBeforeWeekend,
  type Gaps,
  type MarketStats,
  type Night,
  nextEarnings,
  nightStats,
  type Stock,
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

/** When the plan would close, in both New York time and the user's local time. */
export function closeLine(stock: Stock, event: Event, now: number): CloseInfo {
  if (event === "weekend") {
    const at = closeBeforeWeekend(now);
    return {
      at,
      ny: `${nyTime(at)} ET`,
      local: localTime(at),
      text: `Closes before the cash market shuts for the weekend.`,
    };
  }
  const e = nextEarnings(stock, now);
  if (!e) return { text: `Phoenix lists no upcoming earnings date for ${stock.symbol}.` };
  const at = closeBeforeEarnings(e);
  const when = e.time === "bmo" ? "before the open" : e.time === "amc" ? "after the close" : "time not announced";
  const why = e.time === "amc" ? "one hour before the closing bell on report day" : e.time === "bmo" ? "one hour before the closing bell the day before" : "the day before, in case it reports before the open";
  return {
    at,
    ny: `${nyTime(at)} ET`,
    local: localTime(at),
    text: `${stock.name} reports ${e.date} (${when}). The close runs ${why}.`,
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
      const fill = hit ? (n.move < 0 ? "var(--fall)" : "var(--rise)") : "rgba(236,231,218,.3)";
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
export function nightsHtml(stock: Stock, gaps: Gaps, leverage = 20): string {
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
  return `
    <p class="h2 gap-lede">At ${num(`${leverage}x`)} your margin is ${num(`${pctMargin}%`)} of position size.
      ${stock.symbol} moved more than that between 3 PM and 10 AM on ${num(hits)} of ${num(s.nights)} nights.</p>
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

function minuteChartSvg(m: EarningsMinute, stop: number): string {
  const W = 720, H = 260, padR = 150, padY = 22;
  const prices = m.bars.flatMap((b) => [b[1], b[2]]);
  const lo = Math.min(...prices), hi = Math.max(...prices, m.exitPrice);
  const x = (i: number) => (i / (m.bars.length - 1)) * (W - padR);
  const y = (p: number) => padY + ((hi - p) / (hi - lo)) * (H - padY * 2);
  const path = m.bars.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(b[2]).toFixed(1)}`).join("");
  const at = m.bars.findIndex((b) => b[0] === m.jumpAt);
  const row = (p: number, cls: string, text: string) =>
    `<line class="${cls}" x1="0" x2="${W - padR + 8}" y1="${y(p).toFixed(1)}" y2="${y(p).toFixed(1)}" /><text class="${cls}" x="${W - padR + 16}" y="${(y(p) + 4).toFixed(1)}">${text}</text>`;
  return `<svg class="mchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${m.symbol} price each minute around its earnings report">
    ${row(m.exitPrice, "ex", `Standing exit ${usd(m.exitPrice)}`)}${row(stop, "st", `Stop-loss set ${usd(stop)}`)}${row(m.jumpTo, "fl", `First price ${usd(m.jumpTo)}`)}
    <path class="px" d="${path}" /><circle class="fl" cx="${x(at).toFixed(1)}" cy="${y(m.jumpTo).toFixed(1)}" r="4" />
    <text x="0" y="${H - 2}">${nyClock(m.bars[0][0])} NY</text><text x="${W - padR}" y="${H - 2}" text-anchor="end">${nyClock(m.bars[m.bars.length - 1][0])}</text>
  </svg>`;
}

/** One real report: where a stop-loss was set, where the price next traded, and where a standing exit had closed. */
export function stopCaseHtml(m: EarningsMinute): string {
  const stop = m.jumpFrom * (1 - STOP_DISTANCE);
  const day = shortDay(m.date);
  return `<span class="label">Why a stop-loss is not enough</span>
    <div class="stopcase-grid">
      <div>
        <h2 class="h1">${m.symbol} fell ${num(`${(Math.abs(m.jump) * 100).toFixed(1)}%`)} in one minute.</h2>
        <p class="lead">${day}, ${nyClock(m.jumpAt)} New York, just after its earnings report. A long with a stop-loss ${Math.round(STOP_DISTANCE * 100)}% below
          the price had it set at ${num(usd(stop))}. The price went from ${num(usd(m.jumpFrom))} straight to ${num(usd(m.jumpTo))}, so no
          trade happened at the stop's price.</p>
        <ul class="cmp">
          <li><span class="cap">Stop-loss at ${usd(stop)}</span><b class="num c-fall">${usd(m.jumpTo)} or worse</b><span class="small">the first price after the jump</span></li>
          <li><span class="cap">Standing exit at 3:00 PM</span><b class="num c-bell">${usd(m.exitPrice)}</b><span class="small">closed an hour before the bell, before the report</span></li>
        </ul>
        <p class="cap">Phoenix 1-minute mark prices. A standing exit also gives up the gain when a report goes well.</p>
      </div>
      ${minuteChartSvg(m, stop)}
    </div>`;
}

export function heroStatsHtml(m: MarketStats, e?: EarningsNights, minute?: EarningsMinute): string {
  const nights = m.nights.toLocaleString("en-US");
  const whole = (v: number): number => Math.round(v * 100);
  const first = e
    ? `<li><div class="fig" data-count="${whole(e.fullMarginEarnings)}" data-suffix="%">${whole(e.fullMarginEarnings)}%</div>
      <p>of earnings nights moved more than the whole margin at the stock's top Phoenix leverage, against
      ${whole(e.fullMarginOther)}% of other nights. Falls hit longs (${whole(e.longWipedEarnings)}%), rises hit shorts (${whole(e.shortWipedEarnings)}%).</p>
      <div class="cap">${e.reports} past reports · ${e.stocks} stocks · 3 PM to 10 AM New York</div></li>`
    : `<li><div class="fig">${(m.share10 * 100).toFixed(1)}%</div><p>of nights moved 10% or more between 3 PM and 10 AM New York,
      the whole margin of a 10x position.</p><div class="cap">${nights} stock-nights</div></li>`;
  const second = minute
    ? `<li><div class="fig c-fall">${pct(minute.jump, 1)}</div>
      <p>in one minute on ${minute.symbol} after its ${shortDay(minute.date)} report. A stop-loss cannot fill inside a jump like that.</p>
      <div class="cap">Phoenix 1-minute mark prices</div></li>`
    : e
      ? `<li><div class="fig">${(e.medianEarnings * 100).toFixed(1)}%</div><p>typical move on an earnings night, against
        ${(e.medianOther * 100).toFixed(1)}% on other nights.</p><div class="cap">${e.reports} past reports</div></li>`
      : "";
  return `
    ${first}
    ${second}
    <li><div class="fig">0</div><p>servers to trust. The order can only close your position, and after the set time any
      wallet can send it.</p><div class="cap">Run against Phoenix's mainnet program on a local copy</div></li>`;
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

export function countdown(at: number | undefined, now: number): string {
  return at ? `In ${duration(at - now)}` : "";
}
