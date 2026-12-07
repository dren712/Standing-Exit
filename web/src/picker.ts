/** Searchable market picker for Replay. It drives the hidden #replayMarket select, which keeps the original behaviour. */
import { logoHtml, reportDay, upcomingEarnings } from "./stockView";
import type { Stock } from "./stocks";

interface Item {
  symbol: string;
  name: string;
  note: string;
  group: string;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const SOL: Item = { symbol: "SOL", name: "Solana", note: "", group: "Crypto" };
let stocks: Stock[] = [];
let shown: Item[] = [];
let active = 0;

/** Groups: the Protect stock, upcoming reports by date, the rest A–Z, then crypto. */
function items(query: string): Item[] {
  const protect = $<HTMLSelectElement>("stock").value;
  const upcoming = upcomingEarnings(stocks, Date.now() / 1000);
  const dates = new Map(upcoming.map((u) => [u.stock.symbol, reportDay(u.e.date)]));
  const make = (s: Stock, group: string): Item => ({ symbol: s.symbol, name: s.name, note: dates.get(s.symbol) ?? "", group });
  const first = stocks.filter((s) => s.symbol === protect).map((s) => ({ ...make(s, "From Protect"), note: dates.has(s.symbol) ? `Reports ${dates.get(s.symbol)}` : "" }));
  const soon = upcoming.filter((u) => u.stock.symbol !== protect).map((u) => make(u.stock, "Upcoming earnings"));
  const rest = stocks.filter((s) => s.symbol !== protect && !dates.has(s.symbol)).map((s) => make(s, "All stock perps · A–Z"));
  const all = [...first, ...soon, ...rest, SOL];
  const q = query.trim().toLowerCase();
  return q ? all.filter((i) => i.symbol.toLowerCase().includes(q) || i.name.toLowerCase().includes(q)) : all;
}

function listHtml(list: Item[], current: string): string {
  let group = "";
  return list
    .map((it, i) => {
      const head = it.group !== group ? `<div class="grp" role="presentation">${it.group}</div>` : "";
      group = it.group;
      return `${head}<button type="button" class="it${i === active ? " on" : ""}" role="option" id="mk-${it.symbol}" data-sym="${it.symbol}" aria-selected="${it.symbol === current}" tabindex="-1">${logoHtml(it.symbol)}<b>${it.symbol}</b><span>${it.name}</span><em>${it.note}</em></button>`;
    })
    .join("");
}

function renderList(): void {
  const search = $<HTMLInputElement>("marketSearch");
  shown = items(search.value);
  active = Math.min(active, Math.max(0, shown.length - 1));
  const list = $("marketList");
  list.innerHTML = shown.length
    ? listHtml(shown, $<HTMLSelectElement>("replayMarket").value)
    : `<div class="pop-none" role="status"><span>No Phoenix market matches “${search.value.replace(/[<>&]/g, "")}”.</span><button type="button" class="lnk" data-clear>Clear search</button></div>`;
  $("marketCount").textContent = `${shown.length} of ${stocks.length + 1}`;
  search.setAttribute("aria-activedescendant", shown[active] ? `mk-${shown[active].symbol}` : "");
  list.querySelector(".it.on")?.scrollIntoView({ block: "nearest" });
}

let closeTimer = 0;

/** `instant` is for keyboard closes (Enter, Escape, Tab), which do not animate. */
function close(focus = true, instant = false): void {
  const pop = $("marketPop");
  if (pop.hidden) return;
  $("market").setAttribute("aria-expanded", "false");
  document.querySelector(".pop-scrim")?.remove();
  if (focus) $("market").focus();
  clearTimeout(closeTimer);
  if (instant || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    pop.hidden = true;
    return;
  }
  pop.classList.add("is-closing");
  // The phone sheet slides for 220ms; the desktop popover fades for 100ms.
  const ms = matchMedia("(max-width: 768px)").matches ? 220 : 100;
  closeTimer = window.setTimeout(() => {
    pop.hidden = true;
    pop.classList.remove("is-closing");
  }, ms);
}

function open(viaKey = false): void {
  const pop = $("marketPop");
  clearTimeout(closeTimer);
  pop.classList.remove("is-closing");
  pop.classList.toggle("no-anim", viaKey);
  const search = $<HTMLInputElement>("marketSearch");
  search.value = "";
  active = 0;
  pop.hidden = false;
  $("market").setAttribute("aria-expanded", "true");
  const scrim = document.body.appendChild(document.createElement("div"));
  scrim.className = "pop-scrim";
  scrim.onclick = () => close();
  renderList();
  search.focus();
}

function choose(symbol: string, viaKey = false): void {
  const select = $<HTMLSelectElement>("replayMarket");
  close(true, viaKey);
  if (select.value === symbol) return;
  select.value = symbol;
  select.dispatchEvent(new Event("change"));
}

function onKey(ev: KeyboardEvent): void {
  const step = ev.key === "ArrowDown" ? 1 : ev.key === "ArrowUp" ? -1 : 0;
  if (step && shown.length) {
    ev.preventDefault();
    active = (active + step + shown.length) % shown.length;
    renderList();
  } else if (ev.key === "Enter" && shown[active]) {
    ev.preventDefault();
    choose(shown[active].symbol, true);
  } else if (ev.key === "Escape") {
    ev.preventDefault();
    close(true, true);
  } else if (ev.key === "Tab") close(false, true);
}

/** Shows the chosen market on the button. Called whenever #replayMarket changes. */
export function showMarket(symbol: string): void {
  const stock = stocks.find((s) => s.symbol === symbol);
  $("marketSym").textContent = symbol === "SOL" ? "SOL-PERP" : symbol;
  $("marketName").textContent = symbol === "SOL" ? "Solana" : (stock?.name ?? "");
  $("marketLogo").outerHTML = logoHtml(symbol).replace('class="lg "', 'class="lg" id="marketLogo"');
}

export function mountPicker(list: Stock[]): void {
  stocks = list;
  const button = $("market");
  const search = $<HTMLInputElement>("marketSearch");
  search.placeholder = `Search ${stocks.length} stock perps and SOL`;
  button.onclick = () => ($("marketPop").hidden ? open() : close());
  search.oninput = () => {
    active = 0;
    renderList();
  };
  search.onkeydown = onKey;
  $("marketList").onclick = (ev) => {
    const target = ev.target as HTMLElement;
    if (target.closest("[data-clear]")) {
      search.value = "";
      renderList();
      return search.focus();
    }
    const sym = target.closest<HTMLElement>("[data-sym]")?.dataset.sym;
    if (sym) choose(sym);
  };
  document.addEventListener("pointerdown", (ev) => {
    if (!$("marketPop").hidden && !(ev.target as HTMLElement).closest(".mwrap")) close(false);
  });
  document.addEventListener("keydown", (ev) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test((ev.target as HTMLElement).tagName);
    const onReplay = document.querySelector("main")?.getAttribute("data-active-view") === "replay";
    if (ev.key === "/" && onReplay && !typing) {
      ev.preventDefault();
      if ($("marketPop").hidden) open(true);
    }
  });
}
