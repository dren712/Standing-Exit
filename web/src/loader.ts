/** Loading screen: five status rows, an amber line that fills as they settle, and a handover into the page. */
export type Row = "prices" | "schedule" | "gaps" | "rules" | "bridge";
type RowState = "go" | "ok" | "bad" | "off";

const MIN_MS = 1700;
const MAX_MS = 5000;
/** Rows tick off one at a time, at least this far apart, so the check reads as a sequence. */
const STEP_MS = 260;
const ROWS: Row[] = ["prices", "schedule", "gaps", "rules", "bridge"];
const settled = new Set<Row>();
const started = performance.now();
let finished = false;
let nextAt = started + 300;
let onDone: (() => void) | undefined;

const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
const loader = (): HTMLElement | null => document.getElementById("loader");

/** Updates one status row. "ok", "off" (optional and absent) and "bad" all count as settled: a failure never blocks the page. */
export function setRow(row: Row, state: RowState, text: string): void {
  if (state === "go") {
    if (!settled.has(row)) paint(row, state, text);
    return;
  }
  if (settled.has(row)) return paint(row, state, text);
  settled.add(row);
  const at = Math.max(performance.now(), nextAt);
  nextAt = at + STEP_MS;
  setTimeout(() => {
    paint(row, state, text);
    shown += 1;
    const fill = document.getElementById("loaderFill");
    if (fill) fill.style.transform = `scaleY(${shown / ROWS.length})`;
    if (shown === ROWS.length) schedule();
  }, at - performance.now());
}

let shown = 0;

function paint(row: Row, state: RowState, text: string): void {
  const el = loader()?.querySelector<HTMLElement>(`[data-row="${row}"]`);
  if (el) {
    el.className = state;
    el.lastElementChild!.textContent = text;
  }
}

function schedule(): void {
  const wait = Math.max(250, MIN_MS - (performance.now() - started));
  setTimeout(() => void exit(), wait);
}

/** Moves the line to the hero's bell tick while the page appears underneath. */
function travel(el: HTMLElement): number {
  const line = document.getElementById("loaderLine");
  const bell = document.querySelector<HTMLElement>(".ruler .tk.bell");
  const hero = document.getElementById("hero");
  if (!line || !bell || !hero || still()) return 0;
  const from = line.getBoundingClientRect();
  const to = bell.getBoundingClientRect();
  const bellX = to.left + to.width / 2;
  el.style.setProperty("--tx", `${(bellX - (from.left + from.width / 2)).toFixed(1)}px`);
  el.style.setProperty("--sy", (hero.offsetHeight / Math.max(1, from.height)).toFixed(3));
  return 900;
}

async function exit(): Promise<void> {
  if (finished) return;
  finished = true;
  const el = loader();
  const app = document.getElementById("app");
  const onOverview = document.querySelector("main")?.getAttribute("data-active-view") === "overview";
  await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 300))]);
  app?.removeAttribute("inert");
  let ms = 220;
  if (el) {
    if (onOverview && scrollY < 40) ms = travel(el) || 220;
    el.classList.add(ms > 220 ? "is-exit" : "is-fade");
  }
  requestAnimationFrame(() => document.body.classList.remove("is-loading"));
  onDone?.();
  setTimeout(() => el?.remove(), ms + 60);
}

/** Starts the loader clock. `done` runs once the page is interactive. */
export function mountLoader(done?: () => void): void {
  onDone = done;
  setTimeout(() => void exit(), MAX_MS);
}
