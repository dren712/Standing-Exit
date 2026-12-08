interface Proof {
  generated: string;
  phoenix_program: string;
  tests: { name: string; passed: boolean }[];
  refusals: string[];
  compute_units: Record<string, number>;
}

const REFUSALS: Record<string, string> = {
  AlreadyRead: "Recording the same price reading twice",
  BadSettings: "Opening a plan with a level on the wrong side of the price, or with no rule",
  NotActive: "Recording or closing after the plan has ended",
  NotOwner: "A stranger opening or ending someone else's plan",
  NotReadingTime: "Recording a price outside the 30 seconds after a period ends",
  RuleNotMet: "Closing before a rule is met, or before World settles the chosen result",
  StalePrice: "Acting on a price that is more than about 10 seconds old",
  SwapNotLocked: "Opening a plan while the close right could be moved elsewhere",
  WrongMarket: "Pointing the program at a different market",
  NoPosition: "Opening a plan with no position",
  NotWorld: "Using a market account that does not belong to World's program",
};

const UNITS: Record<string, string> = {
  open: "Start a plan (with backup stop)",
  record: "Record a price",
  act: "Close the position",
  tidy: "Cancel the backup stop",
  news: "Read a World market result",
};

const sentence = (name: string): string => {
  const words = name.replace(/^\w+::/, "").replace(/_/g, " ").replace(/\bworld\b/g, "World");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function unitsHtml(units: Record<string, number>): string {
  return Object.entries(units)
    .map(([k, v]) => {
      const pct = Math.min(100, (v / 1_400_000) * 100);
      return `<div class="cu"><span>${UNITS[k] ?? k}</span><span class="bar"><i style="width:${pct.toFixed(1)}%"></i></span><span class="num">${v.toLocaleString("en-US")} CU</span></div>`;
    })
    .join("");
}

/** Shows the last result of `make verify`, if the proof file was published with the page. */
export async function renderProof(card: HTMLElement, intro: HTMLElement, body: HTMLElement): Promise<void> {
  const res = await fetch("/proof.json").catch(() => undefined);
  if (!res?.ok) return;
  const proof = (await res.json()) as Proof;
  card.hidden = false;
  intro.textContent = `Results of running the program against a local copy of Phoenix's mainnet program (${proof.phoenix_program}), last run ${proof.generated}. Anyone can repeat this with "make verify". This is a local simulation, not mainnet.`;
  const passed = proof.tests.filter((t) => t.passed).length;
  const tests = proof.tests
    .map((t) => `<li class="${t.passed ? "" : "c-fall"}">${t.passed ? "" : "Failed — "}${sentence(t.name)}</li>`)
    .join("");
  const refusals = proof.refusals.map((r) => `<li>${REFUSALS[r] ?? r}</li>`).join("");
  const failed = proof.tests.length - passed;
  body.innerHTML = `<div class="shown-grid">
      <div><div class="shown-hd"><span class="label">Verified scenarios</span><span class="num c-rise">${passed} passed${failed ? ` · ${failed} failed` : ""}</span></div><ul class="blist ok">${tests}</ul></div>
      <div><div class="shown-hd"><span class="label">Calls the program refused</span><span class="num c-fall">${proof.refusals.length} refused</span></div><ul class="blist no">${refusals}</ul></div>
    </div>
    <div class="cu-box"><span class="label">Compute budget · out of 1,400,000 CU per Solana transaction</span>
    <div class="cu-list">${unitsHtml(proof.compute_units)}</div></div>`;
}
