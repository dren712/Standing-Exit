/** Mainnet copy tab: the News exit run on a real World market. Live through the local bridge, else the recording. */
import { LOCAL_BRIDGE } from "./config";

const BRIDGE = "/fork-api";

interface Trader {
  name: "long" | "short";
  want: "yes" | "no";
  position?: string;
  closed?: boolean | null;
  position_after?: string | null;
}
export interface NewsRun {
  stage: "setup" | "waiting" | "keeper" | "done" | "failed";
  started: number;
  market?: string;
  closes_ms?: number;
  yes_bps?: number;
  /** World authority's settle transaction; the market account itself is closed soon after. */
  settle_tx?: string;
  events: { at: number; ok: boolean; text: string }[];
  traders: Trader[];
}

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const time = (t: number): string => new Date(t * 1000).toLocaleTimeString();
const lots = (s?: string | null): string => (s ? s.replace(/^.*lots:\s*/, "") : "…");

function setPill(tone: "rise" | "dusk" | "", text: string): void {
  const el = $("newsPill");
  el.className = `pill ${tone}`.trim();
  el.innerHTML = `${tone ? '<i class="dot" aria-hidden="true"></i>' : ""}${esc(text)}`;
}

function tradersHtml(n: NewsRun): string {
  const row = (t: Trader): string => {
    const state = t.closed === true ? `<b class="c-rise">Closed</b>` : t.closed === false ? `<b>Still open</b>` : `<span class="t3">Waiting for World</span>`;
    return `<div class="nt ${t.closed ? "is-closed" : ""}">
      <span class="cap">Trader ${t.name === "long" ? "A · long SOL" : "B · short SOL"}</span>
      <strong>Close if World settles ${t.want.toUpperCase()}</strong>
      <span class="num">${lots(t.position)} → ${t.position_after ? lots(t.position_after) : "…"} lots</span>
      ${state}
    </div>`;
  };
  return n.traders.map(row).join("");
}

function marketHtml(n: NewsRun): string {
  if (!n.market) return "";
  const short = `${n.market.slice(0, 4)}…${n.market.slice(-4)}`;
  const closes = n.closes_ms ? ` · window closed ${time(n.closes_ms / 1000)}` : "";
  const settled = n.settle_tx ? ` · <a href="https://solscan.io/tx/${esc(n.settle_tx)}" target="_blank" rel="noreferrer">World's settlement transaction</a>` : "";
  return `World market ${short} on mainnet${closes}${settled}`;
}

function render(n: NewsRun, shown = n.events.length): void {
  const events = n.events.slice(0, shown);
  $("newsLog").innerHTML = events
    .map((e, i) => {
      const gap = i ? e.at - events[i - 1].at : 0;
      const wait = gap > 30 ? `<li class="gap">${Math.round(gap / 60)} min later</li>` : "";
      return `${wait}<li class="${e.ok ? "" : "bad"}"><span class="num">${time(e.at)}</span><span>${esc(e.text)}</span></li>`;
    })
    .join("");
  $("newsTraders").innerHTML = tradersHtml(shown < n.events.length ? { ...n, traders: n.traders.map((t) => ({ ...t, closed: null, position_after: null })) } : n);
  $("newsMarket").innerHTML = marketHtml(n);
}

async function live(): Promise<NewsRun | undefined> {
  if (!LOCAL_BRIDGE) return undefined;
  try {
    const res = await fetch(`${BRIDGE}/news`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return undefined;
    return ((await res.json()) as { news: NewsRun }).news;
  } catch {
    return undefined;
  }
}

const STAGE: Record<NewsRun["stage"], string> = {
  setup: "Setting up both traders",
  waiting: "Waiting for World to settle the market",
  keeper: "Keeper bot sending the exits",
  done: "Run finished",
  failed: "Run failed",
};

function goLive(play: HTMLButtonElement, first: NewsRun): void {
  play.disabled = false;
  const poll = async (): Promise<void> => {
    const n = await live();
    if (!n) return;
    if (n.events?.length) render(n);
    const busy = ["setup", "waiting", "keeper"].includes(n.stage);
    setPill(busy ? "dusk" : "rise", n.stage ? STAGE[n.stage] : "Ready on local fork");
    play.disabled = busy;
    if (busy) setTimeout(poll, 2000);
    else if (n.stage) play.textContent = "Run again on the next window";
  };
  play.onclick = async () => {
    play.disabled = true;
    await fetch(`${BRIDGE}/step/news`, { method: "POST" });
    void poll();
  };
  if (first.events?.length) render(first);
  void poll();
  setPill("rise", first.stage ? STAGE[first.stage] : "Ready on local fork");
}

/** Shows the recorded run, revealing its log in order with the long wait for World shortened. */
async function replay(play: HTMLButtonElement, rec: NewsRun): Promise<void> {
  play.disabled = true;
  for (let i = 1; i <= rec.events.length; i++) {
    render(rec, i);
    setPill("dusk", `Recorded run · ${STAGE[i === rec.events.length ? "done" : i > 5 ? "waiting" : "setup"]}`);
    await new Promise((r) => setTimeout(r, 1100));
  }
  setPill("", `Recorded run · ${new Date(rec.started * 1000).toLocaleDateString(undefined, { dateStyle: "medium" })}`);
  play.disabled = false;
  play.textContent = "Play recorded run again";
}

export async function mountNewsPanel(): Promise<void> {
  const play = $("newsPlay") as HTMLButtonElement;
  const n = await live();
  if (n) return goLive(play, n);
  const rec = (await fetch("/news-run.json").then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined)) as NewsRun | undefined;
  if (!rec) {
    setPill("", "Needs the local fork bridge");
    return;
  }
  render(rec);
  setPill("", `Recorded run · ${new Date(rec.started * 1000).toLocaleDateString(undefined, { dateStyle: "medium" })}`);
  play.textContent = "Play recorded run";
  play.disabled = false;
  play.onclick = () => void replay(play, rec);
}
