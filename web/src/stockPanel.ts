import { setRow } from "./loader";
import { tintFor } from "./brand";
import { calendarHtml, clockLabel, closeLine, countdown, type EarningsMinute, type EarningsNights, type Event, heroStatsHtml, logoHtml, nightsHtml, soonHtml, stockHeadHtml, stopCaseHtml } from "./stockView";
import { clampCloseMin, DEFAULT_CLOSE_MIN, etToUnix, fetchGaps, fetchStocks, marketStats, stocksSource, type Gaps, type Stock } from "./stocks";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const parts = (now: Date, timeZone?: string): { h: number; m: number; label: string } => {
  const p = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { h: Number(get("hour")), m: Number(get("minute")), label: `${get("hour")}:${get("minute")}` };
};

/** Header and footer clocks, plus the NOW marker on the hours-to-bell ruler. */
function renderClock(): void {
  const now = new Date();
  const ny = parts(now, "America/New_York");
  const local = parts(now);
  const zone = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value ?? "ET";
  const mobile = matchMedia("(max-width: 768px)").matches;
  const bell = mobile ? 90.5 : 74.2;
  const perHour = mobile ? 10.4 : 8.5;
  const x = Math.min(98, Math.max(2, bell + (ny.h + ny.m / 60 - 15) * perHour));
  const needle = document.getElementById("sessionNeedle");
  if (needle) {
    needle.style.left = `${x.toFixed(2)}%`;
    needle.textContent = `NOW ${ny.label}`;
  }
  const bar = document.getElementById("clockBar");
  if (bar) bar.innerHTML = `NY <b>${ny.label}</b> ${zone} · You <b>${local.label}</b>`;
  const foot = document.getElementById("footClock");
  if (foot) foot.textContent = `NY ${ny.label} ${zone} · You ${local.label}`;
}

const banner = (kind: "err" | "info", text: string, action: string): string =>
  `<div class="banner ${kind}" role="${kind === "err" ? "alert" : "status"}"><span class="ic" aria-hidden="true">${kind === "err" ? "!" : "i"}</span>
    <span class="gr">${text}</span><button type="button" class="lnk" data-retry>${action}</button></div>`;

interface Data {
  earnings?: EarningsNights;
  stocks: Stock[];
  gaps: Gaps;
  gapsFailed: boolean;
}

async function loadData(): Promise<Data | undefined> {
  const [stocks, gaps] = await Promise.allSettled([fetchStocks(), fetchGaps()]);
  setRow("schedule", stocks.status === "fulfilled" ? "ok" : "bad", stocks.status === "fulfilled" ? (stocksSource.live ? "ready" : "saved copy") : "failed · retrying in app");
  if (stocks.status === "fulfilled" && !stocksSource.live) {
    const saved = new Date(stocksSource.saved).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    $("stocksSource").textContent = `${stocks.value.length} markets · Phoenix busy, dates saved ${saved}`;
  }
  const g = gaps.status === "fulfilled" ? gaps.value : undefined;
  setRow("gaps", g ? "ok" : "bad", g ? "ready" : "failed · retrying in app");
  if (stocks.status !== "fulfilled") return undefined;
  stocks.value.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return { stocks: stocks.value, gaps: g ?? { generated: "", bySymbol: new Map() }, gapsFailed: !g };
}

async function renderHero(gaps: Gaps, data?: Data): Promise<void> {
  const closeLocal = new Date(etToUnix(new Date().toISOString().slice(0, 10), 16) * 1000);
  $("heroClose").textContent = closeLocal.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const market = marketStats(gaps);
  const load = <T>(file: string): Promise<T | undefined> =>
    fetch(file)
      .then((r) => (r.ok ? (r.json() as Promise<T>) : undefined))
      .catch(() => undefined);
  const [earningsNights, minute] = await Promise.all([load<EarningsNights>("earnings_nights.json"), load<EarningsMinute>("earnings_minute.json")]);
  if (data && earningsNights && !data.earnings) {
    data.earnings = earningsNights;
    lastKey = "";
    $<HTMLSelectElement>("stock").dispatchEvent(new Event("change"));
  }
  if (minute) {
    $("stopCase").innerHTML = stopCaseHtml(minute);
    $("stopCase").hidden = false;
  }
  $("heroStats").innerHTML = market
    ? heroStatsHtml(market, earningsNights, minute)
    : `<li style="grid-column:1/-1">${banner("err", "Overnight history didn't load, so the figures are not shown.", "Retry")}</li>`;
  $("heroStats").classList.add("sk-swap");
}

function wireStrip(): void {
  const strip = $("calendarStrip");
  const next = $<HTMLButtonElement>("stripNext");
  const sync = () => {
    const end = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 4;
    strip.classList.toggle("at-end", end);
    next.disabled = end;
  };
  strip.addEventListener("scroll", sync, { passive: true });
  next.onclick = () => strip.scrollBy({ left: 428, behavior: "smooth" });
  addEventListener("resize", sync);
  sync();
}

function wireProtectBar(): void {
  const ticket = $("ticket");
  $("protectBarBtn").onclick = () => ticket.scrollIntoView({ behavior: "smooth", block: "start" });
  const show = (on: boolean) => {
    $("protectBar").hidden = !on;
    document.body.classList.toggle("has-sticky", on);
  };
  let ticketSeen = false;
  const sync = () => show(document.querySelector("main")?.getAttribute("data-active-view") === "protect" && !ticketSeen);
  new IntersectionObserver(([e]) => {
    ticketSeen = e.isIntersecting;
    sync();
  }).observe(ticket);
  addEventListener("hashchange", sync);
  document.addEventListener("viewchange", sync);
  sync();
}

function failed(retry: () => void): void {
  $("closeLine").textContent = "Phoenix stock data unavailable.";
  $("calendarStrip").innerHTML = banner("err", "Couldn't load the Phoenix stock list and earnings schedule.", "Retry");
  $("calendarStrip").removeAttribute("aria-busy");
  $("stockHead").innerHTML = "";
  $("nights").innerHTML = "";
  $("heroStats").innerHTML = "";
  $("calendarStrip").querySelector<HTMLButtonElement>("[data-retry]")!.onclick = retry;
}

/** The stock-perp section: upcoming earnings board, stock picker, close times, and overnight moves. */
export async function mountStockPanel(defaultSymbol = "AVGO"): Promise<void> {
  renderClock();
  setInterval(renderClock, 30_000);
  addEventListener("resize", renderClock);
  wireProtectBar();
  await start(defaultSymbol);
}

async function start(defaultSymbol: string): Promise<void> {
  const data = await loadData();
  if (!data) return failed(() => void start(defaultSymbol));
  const { stocks } = data;
  const select = $<HTMLSelectElement>("stock");
  select.innerHTML = stocks.map((s) => `<option value="${s.symbol}">${s.symbol} · ${s.name}</option>`).join("");
  select.value = stocks.some((s) => s.symbol === defaultSymbol) ? defaultSymbol : stocks[0].symbol;
  const view: View = { event: "earnings", closeMin: DEFAULT_CLOSE_MIN, leverage: 10, symbol: "" };
  const render = () => renderProtect(data, select, view);
  wireProtect(select, view, render, data);
  render();
  void renderHero(data.gaps, data);
  $("soonStrip").innerHTML = soonHtml(stocks, Date.now() / 1000);
  wireStrip();
  setInterval(render, 30_000);
  document.dispatchEvent(new CustomEvent("stocksready", { detail: stocks }));
}

interface View {
  event: Event;
  closeMin: number;
  leverage: number;
  symbol: string;
}

function renderNights(data: Data, stock: Stock, leverage: number): void {
  const el = $("nights");
  if (!data.gapsFailed) {
    el.innerHTML = nightsHtml(stock, data.gaps, leverage, data.earnings);
    return;
  }
  el.innerHTML = banner("err", `Overnight history for ${stock.symbol} didn't load.`, "Retry");
  el.querySelector<HTMLButtonElement>("[data-retry]")!.onclick = async () => {
    const gaps = await fetchGaps().catch(() => undefined);
    if (!gaps) return;
    data.gaps = gaps;
    data.gapsFailed = false;
    void renderHero(gaps, data);
    $<HTMLSelectElement>("stock").dispatchEvent(new Event("change"));
  };
}

/** Leverage choices stop at the limit Phoenix sets for this market. */
function renderLeverage(stock: Stock, view: View): void {
  const options = [...new Set([5, 10, stock.maxLeverage])].filter((l) => l <= stock.maxLeverage).sort((a, b) => a - b);
  $("leverage").innerHTML = options
    .map((l) => `<button type="button" data-lev="${l}" class="${l === view.leverage ? "on" : ""}">${l}x${l === stock.maxLeverage ? " max" : ""}</button>`)
    .join("");
}

let lastKey = "";
function renderProtect(data: Data, select: HTMLSelectElement, view: View): void {
  const stock = data.stocks.find((s) => s.symbol === select.value) ?? data.stocks[0];
  const now = Date.now() / 1000;
  const line = closeLine(stock, view.event, now, view.closeMin);
  $("guardTime").textContent = clockLabel(view.closeMin);
  $("closeLine").textContent = line.text;
  $("closeIn").textContent = countdown(line.at, now);
  $("closeNy").textContent = line.ny ?? "—";
  $("closeLocal").textContent = line.local ?? "—";
  $("closeTimes").hidden = !line.at;
  $("protectBarTime").textContent = line.ny ?? "No scheduled report";
  const panel = document.querySelector<HTMLElement>('.view-panel[data-view="protect"]');
  if (panel && stock.symbol !== "SOL") tintFor(panel, stock.symbol);
  if (stock.symbol !== view.symbol) {
    view.symbol = stock.symbol;
    view.leverage = stock.maxLeverage;
  }
  const key = `${stock.symbol}|${view.leverage}|${data.gapsFailed}`;
  if (key === lastKey) return;
  // Same stock, new leverage: only the margin lines move, so the bars do not redraw.
  $("nights").classList.toggle("no-draw", lastKey.startsWith(`${stock.symbol}|`));
  lastKey = key;
  renderLeverage(stock, view);
  $("stockHead").innerHTML = stockHeadHtml(stock);
  $("stockLogo").outerHTML = logoHtml(stock.symbol).replace('class="lg "', 'class="lg" id="stockLogo"');
  renderNights(data, stock, view.leverage);
  const cal = $("calendarStrip");
  const left = cal.scrollLeft;
  cal.innerHTML = calendarHtml(data.stocks, data.gaps, stock.symbol, now);
  cal.removeAttribute("aria-busy");
  cal.scrollLeft = left;
}

/** Close-time presets plus a free time field, kept in the cash session. */
function wireCloseTime(view: View, render: () => void): void {
  const input = $<HTMLInputElement>("closeAt");
  const presets = $("closePreset").querySelectorAll<HTMLButtonElement>("button");
  const set = (m: number) => {
    view.closeMin = clampCloseMin(m);
    const hh = String(Math.floor(view.closeMin / 60)).padStart(2, "0");
    input.value = `${hh}:${String(view.closeMin % 60).padStart(2, "0")}`;
    for (const p of presets) p.classList.toggle("on", Number(p.dataset.min) === view.closeMin);
    render();
  };
  for (const p of presets) p.onclick = () => set(Number(p.dataset.min));
  input.onchange = () => {
    const [h, m] = input.value.split(":").map(Number);
    set(Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : DEFAULT_CLOSE_MIN);
  };
}

function wireProtect(select: HTMLSelectElement, view: View, render: () => void, data: Data): void {
  const setEvent = (next: Event) => {
    view.event = next;
    for (const o of $("event").querySelectorAll<HTMLButtonElement>("button")) o.classList.toggle("on", o.dataset.event === next);
  };
  select.onchange = render;
  wireCloseTime(view, render);
  $("leverage").onclick = (ev) => {
    const lev = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-lev]")?.dataset.lev;
    if (!lev) return;
    view.leverage = Number(lev);
    render();
  };
  for (const b of $("event").querySelectorAll<HTMLButtonElement>("button")) {
    b.onclick = () => {
      setEvent(b.dataset.event as Event);
      render();
    };
  }
  $("calendarStrip").onclick = $("soonStrip").onclick = (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-sym]");
    if (!btn?.dataset.sym || !data.stocks.some((s) => s.symbol === btn.dataset.sym)) return;
    select.value = btn.dataset.sym;
    setEvent("earnings");
    select.dispatchEvent(new Event("change"));
  };
}
