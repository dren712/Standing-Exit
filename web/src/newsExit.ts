/** Protect: the News exit option. Checks a pasted World market address against mainnet, read-only. */
const RPC = "https://solana-rpc.publicnode.com";
const WORLD_PROGRAM = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
const FEEDS: Record<string, string> = {
  "0002ee6757e8": "BTC",
  "0002fbf9f58e": "ETH",
  "00028f809156": "SOL",
  "0002187b42e9": "HYPE",
  "0002d8a05177": "XRP",
};

export interface WorldMarket {
  settled: boolean;
  yesBps: number;
  kind: number;
  label: string;
  closesMs?: number;
}

/** Decodes the fields the program reads, at the offsets World documents for its market account. */
export function decodeWorldMarket(data: Uint8Array): WorldMarket | undefined {
  if (data.length < 320) return undefined;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const settled = v.getBigUint64(176, true) !== 0n;
  const yesBps = v.getUint16(184, true);
  const kind = v.getUint16(224, true);
  if (kind !== 1) return { settled, yesBps, kind, label: "World yes/no market" };
  const feed = Array.from(data.slice(226, 232), (b) => b.toString(16).padStart(2, "0")).join("");
  const opens = Number(v.getBigInt64(258, true));
  const closesMs = Number(v.getBigInt64(266, true));
  const mins = Math.round((closesMs - opens) / 60_000);
  return { settled, yesBps, kind, closesMs, label: `${FEEDS[feed] ?? "Crypto"} Up or Down, ${mins}-minute window (YES = up)` };
}

const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

async function check(addr: string): Promise<string> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) return `<p class="small bad">That is not a Solana address.</p>`;
  const body = { jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [addr, { encoding: "base64" }] };
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const value = ((await res.json()) as { result?: { value?: { owner: string; data: [string, string] } | null } }).result?.value;
  if (!value) return `<p class="small bad">No account at this address on Solana mainnet. World closes a market's account soon after it settles and pays out.</p>`;
  if (value.owner !== WORLD_PROGRAM) return `<p class="small bad">Not a World market: the program would refuse it.</p>`;
  const m = decodeWorldMarket(b64(value.data[0]));
  if (!m) return `<p class="small bad">Not a World market account.</p>`;
  const link = `<a href="https://solscan.io/account/${esc(addr)}" target="_blank" rel="noreferrer">View on Solscan</a>`;
  if (m.settled) {
    const result = m.yesBps === 10_000 ? "YES" : m.yesBps === 0 ? "NO" : `a split (${m.yesBps / 100}% YES)`;
    return `<p class="small"><b>${esc(m.label)}</b> · already settled ${result}. The program only accepts a market that has not settled yet. ${link}</p>`;
  }
  const when = m.closesMs ? ` · window closes ${new Date(m.closesMs).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : "";
  return `<p class="small good"><b>${esc(m.label)}</b> · open${when}. Read from mainnet just now. ${link}</p>`;
}

interface OpenMarket {
  address: string;
  asset: string;
  minutes: number;
  closesMs: number;
}

const left = (ms: number): string => {
  const s = Math.max(0, Math.round((ms - Date.now()) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Open World markets as one-click choices with a live countdown. Falls back to pasting an address. */
async function mountPicker(pick: (addr: string) => void): Promise<void> {
  const box = document.getElementById("newsPick");
  if (!box) return;
  const markets = await fetch("/api/world-markets")
    .then((r) => (r.ok ? (r.json() as Promise<{ markets: OpenMarket[] }>) : { markets: [] }))
    .then((j) => j.markets)
    .catch(() => [] as OpenMarket[]);
  if (!markets.length) return;
  box.innerHTML = markets
    .map((m) => `<button type="button" class="wm" data-addr="${esc(m.address)}" data-closes="${m.closesMs}">
      <b>${esc(m.asset)} Up or Down</b><span class="cap">${m.minutes}-min window</span><span class="num t">closes in ${left(m.closesMs)}</span></button>`)
    .join("");
  box.hidden = false;
  box.onclick = (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("button[data-addr]");
    if (!b) return;
    for (const o of box.querySelectorAll("button")) o.classList.toggle("on", o === b);
    pick(b.dataset.addr!);
  };
  const tick = setInterval(() => {
    if (!box.isConnected) return clearInterval(tick);
    for (const b of box.querySelectorAll<HTMLButtonElement>("button[data-closes]")) {
      const ms = Number(b.dataset.closes);
      b.querySelector(".t")!.textContent = ms > Date.now() ? `closes in ${left(ms)}` : "window closed";
      b.disabled = ms <= Date.now();
    }
  }, 1000);
}

export const exitKind = (): "time" | "news" =>
  document.querySelector<HTMLButtonElement>("#exitKind button.on")?.dataset.kind === "news" ? "news" : "time";

/** The "When" line of the signed order, for whichever exit type is selected. */
export function exitWhen(): string {
  if (exitKind() === "time") return document.getElementById("closeNy")?.textContent ?? "";
  const addr = (document.getElementById("newsAddr") as HTMLInputElement).value.trim();
  const want = document.querySelector<HTMLButtonElement>("#newsWant button.on")?.dataset.want === "yes" ? "YES" : "NO";
  return `${addr ? `World market ${addr}` : "The World market you pick"} settles ${want}`;
}

export function mountNewsExit(): void {
  const input = document.getElementById("newsAddr") as HTMLInputElement;
  const out = document.getElementById("newsCheck")!;
  const intro = out.innerHTML;
  const changed = () => document.getElementById("exitKind")!.dispatchEvent(new CustomEvent("exitchange", { bubbles: true }));
  const seg = (id: string, attr: string, after?: () => void) => {
    const el = document.getElementById(id)!;
    el.onclick = (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLButtonElement>(`button[data-${attr}]`);
      if (!b) return;
      for (const o of el.querySelectorAll("button")) o.classList.toggle("on", o === b);
      after?.();
      changed();
    };
  };
  seg("exitKind", "kind", () => {
    const news = exitKind() === "news";
    document.getElementById("timeExit")!.hidden = news;
    document.getElementById("newsExit")!.hidden = !news;
  });
  seg("newsWant", "want");
  let seq = 0;
  const run = async () => {
    const addr = input.value.trim();
    changed();
    if (!addr) return void (out.innerHTML = intro);
    const mine = ++seq;
    out.innerHTML = `<p class="small">Reading the market from Solana mainnet…</p>`;
    const html = await check(addr).catch(() => `<p class="small bad">Could not reach Solana mainnet to check this market.</p>`);
    if (mine === seq) out.innerHTML = html;
  };
  input.addEventListener("change", run);
  void mountPicker((addr) => {
    input.value = addr;
    void run();
  });
  input.addEventListener("paste", () => setTimeout(run, 0));
}
