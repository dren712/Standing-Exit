/** "Run it on a copy of mainnet": drives scripts/fork_demo.py via the local dev server proxy. */
import { LOCAL_BRIDGE } from "./config";
import { setRow } from "./loader";

const BRIDGE = "/fork-api";
const RECHECK_MS = 15_000;

const STEPS: { id: string; label: string; who: string }[] = [
  { id: "wallet", label: "Create local play-money wallet", who: "You" },
  { id: "register", label: "Register trader account on Phoenix", who: "You" },
  { id: "deposit", label: "Deposit 1,000 play USDC collateral", who: "You" },
  { id: "open", label: "Open long AVGO perp (9 base lots)", who: "You" },
  { id: "plan", label: "Authorize Standing Exit to close (close time in 45s)", who: "One signature" },
  { id: "act", label: "Stranger attempts early close", who: "Untrusted wallet" },
];

const REFUSALS: Record<string, string> = {
  "0x6d": "Refused on-chain: the close time has not come yet.",
  "0x68": "Refused on-chain: bad settings.",
};

interface StepResult {
  ok: boolean;
  lines: string[];
  run: { close_at?: number; keeper?: KeeperResult };
}

interface KeeperResult {
  ok: boolean;
  lines: string[];
  position: string;
  at: number;
}

/** Shows what the bot did at the close time, with no click from anyone. */
async function showKeeper(out: HTMLElement, closeAt: number): Promise<boolean> {
  const res = await fetch(`${BRIDGE}/health`);
  const k = ((await res.json()) as { run: StepResult["run"] }).run.keeper;
  if (!k || k.at < closeAt) return false;
  const at = new Date(k.at * 1000).toLocaleTimeString();
  const text = explain("act", { ok: k.ok, lines: k.lines, run: {} });
  out.textContent = k.ok
    ? `${at} · Closed by Standing Exit PDA · ${text} · ${k.position}`
    : `${at} · Keeper found the plan already ended.`;
  out.className = k.ok ? "lg2 good" : "lg2";
  return true;
}

function explain(id: string, r: StepResult): string {
  const sig = r.lines.map((l) => / ok (\w{40,})/.exec(l)?.[1]).find(Boolean);
  const status = r.lines.find((l) => l.includes("status="));
  if (!r.ok) {
    const code = Object.keys(REFUSALS).find((c) => r.lines.some((l) => l.includes(c)));
    return code ? REFUSALS[code] : `Failed: ${r.lines[r.lines.length - 1] ?? "no output"}`;
  }
  if (id === "act" && status?.includes("status=3")) return `Closed by scheduled time · tx ${sig?.slice(0, 12)}…`;
  if (id === "wallet" || id === "register") return `Confirmed · ${r.lines.slice(-1)[0]}`;
  return sig ? `Confirmed · tx ${sig.slice(0, 12)}…` : r.lines.slice(-1)[0];
}

async function post(id: string): Promise<StepResult> {
  const res = await fetch(`${BRIDGE}/step/${id}`, { method: "POST" });
  return (await res.json()) as StepResult;
}

async function reachable(): Promise<boolean> {
  if (!LOCAL_BRIDGE) return false;
  try {
    const res = await fetch(`${BRIDGE}/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return false;
    return Boolean(((await res.json()) as { ok?: boolean }).ok);
  } catch {
    return false;
  }
}

const stepHtml = (s: (typeof STEPS)[number], i: number, live: boolean): string => `<li class="todo">
    <span class="n" data-node="${s.id}">${i + 1}</span>
    <div>
      <button type="button" class="tt" data-step="${s.id}" ${live && !i ? "" : "disabled"}>${s.label}<span class="pill">${s.who}</span></button>
      <div class="lg2" id="out-${s.id}"></div>
    </div>
    <span class="st" data-st="${s.id}"></span>
  </li>`;

/** The seven steps. Offline they stay visible as a preview; nothing can be clicked. */
function renderSteps(list: HTMLElement, live: boolean): void {
  list.innerHTML =
    STEPS.map((s, i) => stepHtml(s, i, live)).join("") +
    `<li class="todo keeper">
      <span class="n" data-node="keeper">7</span>
      <div>
        <div class="tt">Keeper bot executes ReduceOnly close at the close time<span class="pill">No user click</span></div>
        <div class="lg2" id="out-keeper">Our keeper waits for the close time and sends the close. If it is down, any wallet can send the same close.</div>
      </div>
      <span class="st" data-st="keeper"></span>
    </li>`;
}

function setPill(clockEl: HTMLElement, tone: "rise" | "dusk" | "", text: string): void {
  clockEl.className = `pill ${tone}`.trim();
  clockEl.innerHTML = `${tone ? '<i class="dot" aria-hidden="true"></i>' : ""}${text}`;
}

function mark(list: HTMLElement, id: string, state: "done" | "rej" | "wait" | "todo", status: string): void {
  const node = list.querySelector<HTMLElement>(`[data-node="${id}"]`);
  const li = node?.closest("li");
  if (!node || !li) return;
  li.classList.remove("done", "rej", "wait", "todo", "refused", "bell", "is-now");
  li.classList.add(state);
  if (state === "rej") li.classList.add("refused");
  const n = [...list.children].indexOf(li) + 1;
  node.textContent = state === "done" ? "✓" : state === "rej" ? "✕" : String(n);
  const st = list.querySelector<HTMLElement>(`[data-st="${id}"]`);
  if (st) st.textContent = status;
}

interface Run {
  closeAt: number;
  authAt: number;
  keeperShown: number;
}

function stepRunner(list: HTMLElement, buttons: HTMLButtonElement[], state: Run) {
  return async (b: HTMLButtonElement, i: number): Promise<boolean> => {
    b.disabled = true;
    b.closest("li")?.classList.add("is-now");
    const stepId = b.dataset.step!;
    const out = document.getElementById(`out-${stepId}`)!;
    const line = out.appendChild(document.createElement("div"));
    line.textContent = "Sending…";
    const r = await post(stepId);
    if (r.run.close_at) {
      state.closeAt = r.run.close_at;
      state.authAt = Date.now() / 1000;
      mark(list, "keeper", "wait", "Waiting for bell");
    }
    const pos = stepId === "act" && r.ok ? (await post("position")).lines.slice(-1)[0] : "";
    const at = new Date().toLocaleTimeString();
    line.textContent = `${at} · ${[explain(stepId, r), pos].filter(Boolean).join(" · ")}`;
    line.className = r.ok ? "good" : "bad";
    const refused = !r.ok && Object.keys(REFUSALS).some((c) => r.lines.some((l) => l.includes(c)));
    mark(list, stepId, r.ok ? "done" : "rej", r.ok ? "Confirmed" : refused ? "Refused" : "Failed");
    if (!r.ok) b.disabled = false;
    else if (buttons[i + 1]) buttons[i + 1].disabled = false;
    return r.ok;
  };
}

function wirePlay(play: HTMLButtonElement, list: HTMLElement, buttons: HTMLButtonElement[], run: ReturnType<typeof stepRunner>): void {
  play.disabled = false;
  play.onclick = async () => {
    play.disabled = true;
    for (const s of STEPS) mark(list, s.id, "todo", "");
    mark(list, "keeper", "todo", "");
    for (const o of list.querySelectorAll('[id^="out-"]:not(#out-keeper)')) o.textContent = "";
    for (const [i, b] of buttons.entries()) {
      b.scrollIntoView({ block: "nearest", behavior: "smooth" });
      if (!(await run(b, i))) break;
      await new Promise((r) => setTimeout(r, 900));
    }
    play.textContent = "Waiting for the bell…";
  };
}

const mmss = (secs: number): string => `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;

/** Twice a second: countdown, track fill, and the keeper's result once the bell has passed. */
function tick(list: HTMLElement, clockEl: HTMLElement, play: HTMLButtonElement | null, state: Run): void {
  const keeperOut = document.getElementById("out-keeper")!;
  const fill = document.getElementById("forkFill");
  const { closeAt } = state;
  const left = closeAt - Math.floor(Date.now() / 1000);
  if (closeAt && left <= 0 && state.keeperShown !== closeAt) {
    void showKeeper(keeperOut, closeAt).then((done) => {
      if (!done) return;
      state.keeperShown = closeAt;
      mark(list, "keeper", "done", "Closed on time");
      keeperOut.closest("li")?.classList.add("bell");
      if (play) {
        play.disabled = false;
        play.textContent = "Play full run again";
      }
    });
  }
  if (closeAt && fill) {
    const span = Math.max(1, closeAt - state.authAt);
    fill.style.transform = `scaleX(${Math.min(1, Math.max(0, 1 - left / span)).toFixed(3)})`;
  }
  if (closeAt && left > 0 && state.keeperShown !== closeAt) {
    const st = list.querySelector<HTMLElement>('[data-st="keeper"]');
    if (st) st.textContent = `Bell in ${mmss(left)}`;
  }
  const text = closeAt ? (left > 0 ? `Close time in ${left}s` : "Close time reached") : "Ready on local fork";
  if (clockEl.textContent !== text) setPill(clockEl, "rise", text);
}

function goLive(card: HTMLElement, list: HTMLElement, clockEl: HTMLElement): void {
  card.hidden = false;
  card.classList.remove("is-offline");
  const offline = document.getElementById("forkOffline");
  if (offline) offline.hidden = true;
  renderSteps(list, true);
  const state: Run = { closeAt: 0, authAt: 0, keeperShown: 0 };
  const buttons = [...list.querySelectorAll<HTMLButtonElement>("button[data-step]")];
  const run = stepRunner(list, buttons, state);
  buttons.forEach((b, i) => {
    b.onclick = () => void run(b, i);
  });
  const play = document.getElementById("forkPlay") as HTMLButtonElement | null;
  if (play) wirePlay(play, list, buttons, run);
  setInterval(() => tick(list, clockEl, play, state), 500);
}

interface Recording {
  recorded_at: number;
  close_at: number;
  auth_t: number;
  steps: { id: string; t: number; result: StepResult }[];
  keeper: { t: number; result: KeeperResult };
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Replays one recorded step with its real result text. */
function showRecordedStep(list: HTMLElement, step: Recording["steps"][number], at: number): void {
  const out = document.getElementById(`out-${step.id}`)!;
  const r = step.result;
  const line = out.appendChild(document.createElement("div"));
  line.textContent = `${new Date(at * 1000).toLocaleTimeString()} · ${explain(step.id, r)}`;
  line.className = r.ok ? "good" : "bad";
  mark(list, step.id, r.ok ? "done" : "rej", r.ok ? "Confirmed" : "Refused");
}

/** Seconds the recorded run takes to play; the real run took about a minute. */
const REPLAY_SECS = 10;

/** Plays the recording sped up: six steps, the wait, then the keeper's close. */
async function playRecording(list: HTMLElement, clockEl: HTMLElement, rec: Recording): Promise<void> {
  renderSteps(list, false);
  const fill = document.getElementById("forkFill");
  const keeperOut = document.getElementById("out-keeper")!;
  const speed = Math.max(1, rec.keeper.t / REPLAY_SECS);
  const start = Date.now();
  const elapsed = (): number => ((Date.now() - start) / 1000) * speed;
  if (fill) fill.style.transform = "scaleX(0)";
  for (const step of rec.steps) {
    list.querySelector(`[data-node="${step.id}"]`)?.closest("li")?.classList.add("is-now");
    await pause((Math.max(0, step.t - elapsed()) / speed) * 1000 + 250);
    showRecordedStep(list, step, rec.recorded_at + step.t);
  }
  mark(list, "keeper", "wait", "Waiting for bell");
  while (elapsed() < rec.keeper.t) {
    const left = Math.ceil(rec.keeper.t - elapsed());
    setPill(clockEl, "dusk", `Recorded run · ${Math.round(speed)}× speed · close time in ${left}s`);
    const st = list.querySelector<HTMLElement>('[data-st="keeper"]');
    if (st) st.textContent = `Bell in ${mmss(left)}`;
    if (fill) fill.style.transform = `scaleX(${Math.min(1, Math.max(0, (elapsed() - rec.auth_t) / (rec.keeper.t - rec.auth_t))).toFixed(3)})`;
    await pause(100);
  }
  if (fill) fill.style.transform = "scaleX(1)";
  const k = rec.keeper.result;
  keeperOut.textContent = `${new Date(k.at * 1000).toLocaleTimeString()} · Closed by Standing Exit PDA · ${explain("act", { ok: k.ok, lines: k.lines, run: {} })} · ${k.position}`;
  keeperOut.className = "lg2 good";
  mark(list, "keeper", "done", "Closed on time");
  keeperOut.closest("li")?.classList.add("bell");
}

/** No bridge (the hosted page): offer the last recorded run instead of dead steps. */
async function offerRecording(card: HTMLElement, list: HTMLElement, clockEl: HTMLElement, note: HTMLElement | null): Promise<boolean> {
  const res = await fetch("/fork-run.json").catch(() => null);
  if (!res?.ok) return false;
  const rec = (await res.json()) as Recording;
  const day = new Date(rec.recorded_at * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const idle = `Recorded run · ${day}`;
  setPill(clockEl, "dusk", idle);
  card.classList.remove("is-offline");
  const text = note?.querySelector(".gr");
  if (text) text.textContent = `This is a recording of a real run made on ${day} against a local copy of Solana mainnet. Nothing is sent from this page. To run it live, start the fork bridge from the repository.`;
  const play = document.getElementById("forkPlay") as HTMLButtonElement | null;
  if (!play) return true;
  play.disabled = false;
  play.textContent = `Play recorded run · ~${REPLAY_SECS}s`;
  const hint = document.querySelector<HTMLElement>(".runbar .cap");
  if (hint) hint.textContent = "The 45-second wait is sped up";
  document.getElementById("forkRecheck")?.setAttribute("hidden", "");
  play.onclick = async () => {
    play.disabled = true;
    await playRecording(list, clockEl, rec);
    setPill(clockEl, "dusk", idle);
    play.disabled = false;
    play.textContent = "Play recorded run again";
  };
  return true;
}

/** Shows the designed bridge-offline state and re-checks every 15 seconds until the bridge answers. */
export async function mountForkPanel(card: HTMLElement, list: HTMLElement, clockEl: HTMLElement): Promise<void> {
  renderSteps(list, false);
  const offline = document.getElementById("forkOffline");
  const recheck = document.getElementById("forkRecheck") as HTMLButtonElement | null;
  let live = false;
  let recorded = false;
  const check = async (): Promise<void> => {
    if (live) return;
    if (recheck) recheck.textContent = "Checking…";
    const ok = await reachable();
    if (recheck) recheck.textContent = "Check again";
    setRow("bridge", ok ? "ok" : "off", ok ? "ready" : LOCAL_BRIDGE ? "offline · optional" : "recorded run");
    if (live) return;
    if (!ok) {
      if (offline) offline.hidden = false;
      if (!recorded) {
        setPill(clockEl, "", "Local fork not detected");
        recorded = await offerRecording(card, list, clockEl, offline);
      }
      return;
    }
    live = true;
    clearInterval(timer);
    goLive(card, list, clockEl);
  };
  const timer = LOCAL_BRIDGE ? setInterval(() => void check(), RECHECK_MS) : undefined;
  if (LOCAL_BRIDGE) void keeperStatus();
  if (recheck) recheck.onclick = () => void check();
  await check();
}

interface KeeperSummary {
  running: boolean;
  plans: number;
  watching: number;
  watching_news: number;
  closed: number;
  next_close_at?: number;
  error?: string;
}

/** One line from the keeper's status feed: what it is watching on the local copy right now. */
async function keeperStatus(): Promise<void> {
  const el = document.getElementById("keeperLine");
  if (!el) return;
  const k = await fetch(`${BRIDGE}/keeper`, { signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : {}) as Promise<{ keeper?: KeeperSummary }>)
    .then((j) => j.keeper)
    .catch(() => undefined);
  if (!k?.running) return;
  const next = k.next_close_at ? ` · next close ${new Date(k.next_close_at * 1000).toLocaleTimeString()}` : "";
  el.textContent = `Keeper running · watching ${k.watching} plans (${k.watching_news} News exits)${next} · ${k.closed} closed${k.error ? " · last error: " + k.error : ""}`;
  el.hidden = false;
  setTimeout(() => void keeperStatus(), 10_000);
}
