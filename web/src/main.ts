import { createPriceChart } from "./chart";
import type { Line, Mark } from "./chart";
import { BACKUP_GAP, DEFAULT_SYMBOL, NAME, PERIOD_SECS, TIME_PERIODS } from "./config";
import { clock, usd } from "./format";
import { mountForkPanel } from "./forkPanel";
import { mountNewsExit } from "./newsExit";
import { mountNewsPanel } from "./newsPanel";
import { mountLoader, setRow } from "./loader";
import { mountMotion, rollText } from "./motion";
import { mountPicker, showMarket } from "./picker";
import type { Stock } from "./stocks";
import { namedLevels } from "./levels";
import type { LevelId, NamedLevel } from "./levels";
import { mountNav } from "./nav";
import { fetchBars } from "./phoenix";
import type { Bar } from "./phoenix";
import { renderProof } from "./proof";
import { loadRules } from "./rules";
import { simulate } from "./sim";
import type { PlanSpec } from "./sim";
import { mountSample, mountSolflarePanel } from "./solflarePanel";
import { mountStockPanel } from "./stockPanel";
import { mountTheme } from "./theme";
import { mountSurface } from "./surface";
import { mountIntegrate } from "./integrate";
import { mountArtFlow } from "./artFlow";
import { mountFlow } from "./flow";
import { mountGlass } from "./glass";
import { loadPlans, savePlans } from "./store";
import { feeLine, happenLines, outcomeLine, plansHtml, replayTable } from "./views";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const state = {
  symbol: DEFAULT_SYMBOL,
  bars: [] as Bar[],
  long: true,
  levelId: "recent" as LevelId,
  /** Start time of a past period picked on the chart; null means now. */
  picked: null as number | null,
  plans: loadPlans(),
};

const chart = createPriceChart($("chart"), (time) => {
  const i = state.bars.findIndex((b) => b.time === time);
  state.picked = i >= 0 && i < state.bars.length - 2 ? time : null;
  render();
});

/** Index of the period the plan starts after, and the entry price. */
function startPoint(): { index: number; entry: number } {
  const { bars, picked } = state;
  const at = picked === null ? -1 : bars.findIndex((b) => b.time === picked);
  if (at >= 0) return { index: at, entry: bars[at].close };
  const last = bars.length - 1;
  return bars[last].final ? { index: last, entry: bars[last].close } : { index: last - 1, entry: bars[last].close };
}

interface Draft {
  spec: PlanSpec;
  size: number;
  levels: NamedLevel[];
  level: NamedLevel | undefined;
  index: number;
  error: string;
}

function draft(): Draft {
  const { index, entry } = startPoint();
  const { long } = state;
  const levels = namedLevels(state.bars, index, long, entry);
  const useLevel = $<HTMLInputElement>("useLevel").checked;
  const level = useLevel ? (levels.find((l) => l.id === state.levelId && l.usable) ?? levels.find((l) => l.usable)) : undefined;
  const useTime = $<HTMLInputElement>("useTime").checked;
  const size = Number($<HTMLInputElement>("size").value);
  const base = level ? level.price : entry * (long ? 0.98 : 1.02);
  const stop = base * (long ? 1 - BACKUP_GAP : 1 + BACKUP_GAP);
  const spec: PlanSpec = { long, entry, timePeriods: useTime ? TIME_PERIODS : 0, level: level?.price ?? 0, stop };
  let error = "";
  if (!(size >= 10)) error = "Enter a size of at least $10.";
  else if (!useTime && !useLevel) error = "Choose at least one rule.";
  else if (useLevel && !level) error = `No listed level is ${long ? "below" : "above"} the price right now. Use the 3-hour rule alone.`;
  return { spec, size, levels, level, index, error };
}

function renderLevels(d: Draft): void {
  const el = $("levels");
  el.hidden = !$<HTMLInputElement>("useLevel").checked;
  el.innerHTML = d.levels
    .map((l) => {
      const on = l.usable && l.id === d.level?.id;
      return `<button type="button" class="${on ? "on" : ""}" data-level="${l.id}" aria-pressed="${on}" ${l.usable ? "" : "disabled"}>
        <span>${l.label}</span><b>${usd(l.price)}</b></button>`;
    })
    .join("");
}

function renderChart(d: Draft): void {
  const lines: Line[] = [{ price: d.spec.entry, title: "Entry", color: "#7C8496" }];
  if (d.spec.level) lines.push({ price: d.spec.level, title: "Your level", color: "#ECE7DA" });
  lines.push({ price: d.spec.stop, title: "Backup stop", color: "#FF6B6B" });
  chart.setLines(lines);
  const marks: Mark[] = [];
  const preview = $("preview");
  preview.hidden = state.picked === null;
  if (state.picked !== null && !d.error) {
    const outcome = simulate(state.bars, d.index, d.spec);
    marks.push({ time: state.picked, text: "Start", color: "#8E9BFF", above: !d.spec.long });
    if (outcome.ending !== "open") {
      const end = state.bars[d.index + outcome.periods].time;
      marks.push({ time: end, text: "Close", color: "#ECE7DA", above: d.spec.long });
    }
    preview.innerHTML = `<span class="ic" aria-hidden="true">i</span><span class="gr">Started ${clock(state.picked + PERIOD_SECS)} at ${usd(d.spec.entry)}, this plan: ${outcomeLine(outcome, d.size)}</span>`;
  }
  chart.setMarks(marks);
}

/** Live, replaying, or stale: the pill beside the price says which. */
function renderMode(live: boolean): void {
  const stale = live && feed.lastOk > 0 && Date.now() - feed.lastOk > STALE_MS;
  const mins = Math.max(1, Math.round((Date.now() - feed.lastOk) / 60_000));
  const mode = $("mode");
  mode.className = `pill ${stale ? "stale" : "dusk"}`;
  mode.innerHTML = stale ? `<i class="dot" style="margin:0" aria-hidden="true"></i>Last update ${mins} min ago` : live ? '<i class="dot" style="margin:0" aria-hidden="true"></i>Live' : `Replaying from ${clock(state.picked! + PERIOD_SECS)}`;
  $("modeHint").hidden = !live;
  $("back").hidden = live;
  $("price").classList.toggle("is-stale", stale);
  if (feed.failures >= 3) return;
  $("replayAlert").innerHTML = stale
    ? '<div class="banner" role="status"><span class="ic" aria-hidden="true">i</span><span class="gr">Live prices paused. Reconnecting to Phoenix…</span></div>'
    : "";
}

function render(): void {
  if (state.bars.length < 3) return;
  const d = draft();
  const live = state.picked === null;
  $("price").classList.remove("is-text");
  rollText($("price"), usd(state.bars[state.bars.length - 1].close));
  renderMode(live);
  $("levelLabel").textContent = `Close if a 15-minute period ends ${state.long ? "below" : "above"} my level`;
  renderLevels(d);
  $("happen").innerHTML = happenLines(d.spec, d.size || 0).map((l) => `<li>${l}</li>`).join("");
  $("fees").textContent = feeLine(d.size || 0);
  $("error").hidden = !d.error;
  $("error").textContent = d.error;
  $<HTMLButtonElement>("start").disabled = Boolean(d.error);
  $("start").textContent = live ? "Start practice plan" : "Start practice plan from this point";
  renderChart(d);
  $("plans").innerHTML = plansHtml(state.plans.filter((p) => (p.symbol ?? "SOL") === state.symbol), state.bars, Date.now() / 1000);
}

function startPlan(): void {
  const d = draft();
  if (d.error) return;
  const id = `${Date.now()}`;
  const startTime = state.bars[d.index].time;
  state.plans = [{ id, spec: d.spec, size: d.size, startTime, levelLabel: d.level?.label ?? "", symbol: state.symbol }, ...state.plans];
  savePlans(state.plans);
  state.picked = null;
  render();
  $("plans").scrollIntoView({ behavior: "smooth", block: "center" });
}

function wire(): void {
  $("brand").textContent = NAME;
  document.title = `${NAME} — Stock-perp protection on Phoenix`;
  $("side").addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest("button");
    if (!button) return;
    state.long = button.dataset.long === "1";
    $("side").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === button));
    render();
  });
  $("form").addEventListener("input", render);
  $("levels").addEventListener("click", (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-level]")?.dataset.level;
    if (!id) return;
    state.levelId = id as LevelId;
    render();
  });
  $("start").addEventListener("click", startPlan);
  $("back").addEventListener("click", () => {
    state.picked = null;
    render();
  });
  $("plans").addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-pick-candle]")) return $("chartWell").scrollIntoView({ behavior: "smooth", block: "center" });
    const id = target.dataset.remove;
    if (!id) return;
    state.plans = state.plans.filter((p) => p.id !== id);
    savePlans(state.plans);
    render();
  });
  $("replayAlert").addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-retry]")) void refresh();
  });
}

const STALE_MS = 60_000;
const feed = { lastOk: 0, failures: 0, loaded: "" };

/** Skeletons for a market whose prices have not arrived; shown only if the wait passes 150ms. */
function showWaiting(symbol: string): void {
  const sk = (w: string, h: number) => `<span class="sk" style="width:${w};height:${h}px"></span>`;
  $("price").innerHTML = sk("210px", 52);
  delete $("price").dataset.text;
  $("levels").innerHTML = ["Recent", "Today", "Yesterday"].map(() => `<button type="button" disabled>${sk("100%", 34)}</button>`).join("");
  $("happen").innerHTML = ["90%", "76%", "84%"].map((w) => `<li class="sk-line">${sk(w, 14)}</li>`).join("");
  $("fees").textContent = "";
  $("plans").innerHTML = sk("100%", 96);
  $("table").innerHTML = `<div class="hist-grid">${sk("100%", 180)}${sk("100%", 180)}</div>`;
  $("reading").textContent = "";
  $("replayMeta").textContent = "";
  $("preview").hidden = true;
  $("chartWell").classList.add("is-loading");
  $("mode").className = "pill";
  $("mode").textContent = "Loading";
  $("modeHint").hidden = false;
  $("modeHint").textContent = `Fetching 30 days of ${symbol} prices from Phoenix…`;
  $<HTMLButtonElement>("start").disabled = true;
  $("start").textContent = `Waiting for ${symbol} prices…`;
}

function showFailure(symbol: string): void {
  $("replayAlert").innerHTML = `<div class="banner err" role="alert"><span class="ic" aria-hidden="true">!</span><span class="gr">Couldn't load Phoenix prices for ${symbol}.</span><button type="button" class="lnk" data-retry>Retry</button></div>`;
  $<HTMLButtonElement>("start").disabled = true;
  if (feed.loaded === symbol) return;
  $("price").classList.add("is-text");
  $("price").textContent = "Phoenix prices unavailable";
  $("mode").className = "pill";
  $("mode").textContent = "Offline";
}

function showLoaded(symbol: string): void {
  const well = $("chartWell");
  well.classList.remove("is-loading");
  $("modeHint").textContent = "Click any past candle to replay your plan from there";
  $("replayAlert").innerHTML = "";
  if (feed.loaded === symbol) return;
  feed.loaded = symbol;
  chart.reset();
  well.classList.remove("is-wipe");
  void well.offsetWidth;
  well.classList.add("is-wipe");
}

async function refresh(): Promise<void> {
  const symbol = state.symbol;
  const waiting = feed.loaded === symbol ? 0 : window.setTimeout(() => symbol === state.symbol && showWaiting(symbol), 150);
  try {
    const bars = await fetchBars(30, symbol);
    clearTimeout(waiting);
    if (symbol !== state.symbol) return;
    feed.lastOk = Date.now();
    feed.failures = 0;
    state.bars = bars;
    showLoaded(symbol);
    chart.setBars(state.bars);
    render();
    setRow("prices", "ok", "ready");
  } catch {
    clearTimeout(waiting);
    if (symbol !== state.symbol) return;
    feed.failures += 1;
    setRow("prices", "bad", "failed · retrying in app");
    if (feed.failures >= 3 || feed.loaded !== symbol) showFailure(symbol);
    else render();
  }
}

function renderReplay(): void {
  if (state.bars.length < 3 || feed.loaded !== state.symbol) return;
  const replay = replayTable(state.bars.filter((b) => b.final));
  $("table").innerHTML = replay.html;
  $("reading").textContent = replay.reading;
  $("replayMeta").textContent = `${clock(state.bars[0].time)} to ${clock(state.bars[state.bars.length - 1].time)}`;
}

/** Prices are only read while Replay is open: the other views never use them, and Phoenix's API rate-limits bursts. */
const replayOpen = (): boolean => document.querySelector("main")?.getAttribute("data-active-view") === "replay";

async function setMarket(symbol: string): Promise<void> {
  state.symbol = symbol;
  state.picked = null;
  state.bars = [];
  feed.failures = 0;
  $<HTMLSelectElement>("replayMarket").value = symbol;
  showMarket(symbol);
  for (const el of document.querySelectorAll("[data-replay-symbol]")) el.textContent = `${symbol}-PERP`;
  if (!replayOpen()) return;
  await refresh();
  renderReplay();
}

/** The replay lists every stock perp plus SOL, and follows the stock chosen in Protect. */
function wireMarkets(stocks: Stock[]): void {
  const stock = $<HTMLSelectElement>("stock");
  const market = $<HTMLSelectElement>("replayMarket");
  market.innerHTML = `${stock.innerHTML}<option value="SOL">SOL · Solana</option>`;
  mountPicker(stocks);
  market.addEventListener("change", () => void setMarket(market.value));
  stock.addEventListener("change", () => void setMarket(stock.value));
  for (const el of document.querySelectorAll("[data-replay-symbol]")) el.textContent = `${state.symbol}-PERP`;
  if (stock.value && stock.value !== state.symbol) void setMarket(stock.value);
  else {
    market.value = state.symbol;
    showMarket(state.symbol);
  }
}

/** Header wallet button: jumps to the order ticket and starts the same Solflare connect as the ticket button. */
function wireWalletChip(go: (view: "protect") => void): void {
  const out = $("solflareOut");
  $("walletChip").addEventListener("click", () => {
    go("protect");
    if (!$("solflareConnect").hidden && !$("walletChip").classList.contains("is-on")) $("solflareConnect").click();
    else $("ticket").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  new MutationObserver(() => {
    const key = /Connected (\S{4}…\S{4})/.exec(out.textContent ?? "");
    $("walletChip").classList.toggle("is-on", Boolean(key));
    $("walletChipLabel").textContent = key ? key[1] : "Connect Solflare";
    $("solflareConnect").hidden = Boolean(key);
  }).observe(out, { childList: true, subtree: true, characterData: true });
}

async function main(): Promise<void> {
  mountLoader();
  wire();
  const go = mountNav();
  mountMotion();
  wireWalletChip(go);
  document.addEventListener("stocksready", (e) => wireMarkets((e as CustomEvent<Stock[]>).detail), { once: true });
  mountTheme();
  mountSurface();
  mountIntegrate();
  mountArtFlow();
  mountFlow();
  mountGlass($("ticket"));
  void mountStockPanel(DEFAULT_SYMBOL);
  mountSolflarePanel(
    $("solflareConnect") as HTMLButtonElement,
    $("solflareSign") as HTMLButtonElement,
    $("solflareOut"),
    $("solflareSigned"),
  );
  mountSample($("sampleBtn") as HTMLButtonElement, $("sampleOut"));
  void mountForkPanel($("forkCard"), $("forkSteps"), $("forkClock"));
  void mountNewsPanel();
  mountNewsExit();
  void renderProof($("proofCard"), $("proofIntro"), $("proof"));
  setRow("rules", "go", "loading");
  const rules = await loadRules(fetch("/rules.wasm")).then(() => true, () => false);
  setRow("rules", rules ? "ok" : "bad", rules ? "ready" : "failed");
  if (!rules) return showFailure(state.symbol);
  const openReplay = async (): Promise<void> => {
    if (!replayOpen() || feed.loaded === state.symbol) return;
    await refresh();
    renderReplay();
  };
  document.addEventListener("viewchange", () => void openReplay());
  if (replayOpen()) await openReplay();
  else setRow("prices", "off", "on Replay");
  setInterval(() => replayOpen() && void refresh(), 20_000);
  setInterval(render, 30_000);
}

void main();
