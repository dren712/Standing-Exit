// Solflare: connect, read the wallet's real Phoenix account (read-only), and sign a standing-order
// intent as a message. Nothing here sends a transaction.
import { exitKind, exitWhen } from "./newsExit";
const API = "https://perp-api.phoenix.trade";

interface SolflareProvider {
  isSolflare?: boolean;
  publicKey?: { toString(): string; toBytes(): Uint8Array } | null;
  connect(): Promise<unknown>;
  signMessage(message: Uint8Array, display?: string): Promise<{ signature: Uint8Array } | Uint8Array>;
}

export interface PhoenixPosition {
  symbol: string;
  lots: string;
  entryUsd: string;
}

export interface PhoenixAccount {
  state: string;
  positions: PhoenixPosition[];
}

interface StateBody {
  snapshot: {
    capabilities: { state: string };
    subaccounts: { positions?: { symbol: string; position: { basePositionLots: string; entryPriceUsd: string } }[] }[];
  };
}

export function parseAccount(body: StateBody): PhoenixAccount {
  const positions = body.snapshot.subaccounts.flatMap((s) =>
    (s.positions ?? [])
      .filter((p) => p.position.basePositionLots !== "0")
      .map((p) => ({ symbol: p.symbol, lots: p.position.basePositionLots, entryUsd: p.position.entryPriceUsd })),
  );
  return { state: body.snapshot.capabilities.state, positions };
}

export async function fetchAccount(authority: string): Promise<PhoenixAccount> {
  const res = await fetch(`${API}/v1/trader/state/${authority}`);
  if (!res.ok) throw new Error(`Phoenix account lookup failed (${res.status})`);
  return parseAccount((await res.json()) as StateBody);
}

export function intentText(wallet: string, symbol: string, when: string, origin: string, issued: string): string {
  return [
    `${origin} standing-order intent (not a transaction)`,
    `Wallet: ${wallet}`,
    `Market: ${symbol} perp on Phoenix`,
    `Action: close the full position, reduce-only`,
    `When: ${when}`,
    `Limits: cannot open or increase a position, cannot move collateral`,
    `Issued: ${issued}`,
  ].join("\n");
}

export async function verify(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): Promise<boolean> {
  const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "Ed25519" }, key, signature, message);
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const esc = (s: string): string => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);

function accountHtml(wallet: string, account: PhoenixAccount): string {
  const short = `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
  if (account.state === "uninitialized") {
    return `<p>Connected ${short}. This wallet has no Phoenix account on mainnet, so there is nothing to protect yet.
      You can still sign an intent for the market selected above.</p>`;
  }
  if (!account.positions.length) return `<p>Connected ${short}. Phoenix account found, with no open positions.</p>`;
  const rows = account.positions
    .map((p) => `<li><b>${esc(p.symbol)}</b> ${p.lots.startsWith("-") ? "short" : "long"} ${esc(p.lots)} lots, entry $${esc(p.entryUsd)}</li>`)
    .join("");
  return `<p>Connected ${short}. Open Phoenix positions read from mainnet:</p><ul class="plain">${rows}</ul>`;
}

async function signIntent(provider: SolflareProvider, out: HTMLElement): Promise<void> {
  const wallet = provider.publicKey;
  if (!wallet) return;
  const symbol = (document.getElementById("stock") as HTMLSelectElement).value;
  const text = intentText(wallet.toString(), symbol, exitWhen(), location.host, new Date().toISOString());
  const message = new TextEncoder().encode(text);
  const signed = await provider.signMessage(message, "utf8");
  const signature = signed instanceof Uint8Array ? signed : signed.signature;
  const ok = await verify(wallet.toBytes(), message, signature);
  out.innerHTML = `<pre class="intent">${esc(text)}</pre>
    <p class="${ok ? "good" : "bad"}">${ok ? "Signature verified in this browser" : "Signature did not verify"}</p>
    <p class="mono small sig">${hex(signature)}</p>
    <p class="muted small">This is a signed message, stored nowhere and sent nowhere. It starts no plan on mainnet:
      the program is not deployed there.</p>`;
}

const SAMPLE_WALLET = "Sample wallet (no wallet connected)";

/** The same order a wallet would sign, shown for a made-up position so the flow can be read without Solflare. */
function sampleHtml(): string {
  const select = document.getElementById("stock") as HTMLSelectElement;
  const closeNy = document.getElementById("closeNy")?.textContent ?? "";
  const news = exitKind() === "news";
  const scheduled = !document.getElementById("closeTimes")?.hidden;
  if (!news && !scheduled) return `<p>Phoenix lists no upcoming report for ${esc(select.value)}. Pick "Weekend" or another stock.</p>`;
  const text = intentText(SAMPLE_WALLET, select.value, exitWhen(), location.host, new Date().toISOString());
  const want = document.querySelector<HTMLButtonElement>("#newsWant button.on")?.dataset.want === "yes" ? "YES" : "NO";
  const steps = news
    ? `<li>Until World settles the market, any attempt to close is refused on-chain.</li>
      <li>If it settles ${want}, our keeper sends the close; any wallet can if the keeper is down. Any other result leaves the position open.</li>`
    : `<li>Until ${esc(closeNy)}, any attempt to close is refused on-chain.</li>
      <li>After that, our keeper sends the close; any wallet can if the keeper is down. The position goes to zero and the order ends.</li>`;
  return `<p class="sample-tag">Sample · play position · not signed</p>
    <ul class="plain"><li><b>${esc(select.value)}</b> long, sample position on Phoenix</li></ul>
    <pre class="intent">${esc(text)}</pre>
    <ol class="next">
      <li>With Solflare, you sign this text once. It is a message, not a transaction.</li>
      ${steps}
    </ol>
    <a class="btn txt" href="${news ? "#newsCard" : "#forkCard"}" data-nav="proof">Watch this close run on a mainnet copy →</a>`;
}

export function mountSample(button: HTMLButtonElement, out: HTMLElement): void {
  const show = () => (out.innerHTML = sampleHtml());
  button.onclick = () => {
    show();
    button.textContent = "Sample order shown below";
  };
  const refresh = () => out.innerHTML && setTimeout(show, 0);
  document.getElementById("stock")?.addEventListener("change", refresh);
  document.getElementById("event")?.addEventListener("click", refresh);
  document.getElementById("exitKind")?.addEventListener("exitchange", refresh);
}

export function mountSolflarePanel(connectBtn: HTMLButtonElement, signBtn: HTMLButtonElement, out: HTMLElement, signedOut: HTMLElement): void {
  const fail = (e: unknown) => (out.innerHTML = `<p class="bad">${esc(e instanceof Error ? e.message : String(e))}</p>`);
  connectBtn.onclick = async () => {
    const provider = (window as unknown as { solflare?: SolflareProvider }).solflare;
    if (!provider?.isSolflare) {
      out.innerHTML = `<p>Solflare was not found in this browser. Install it from <a href="https://solflare.com" target="_blank" rel="noreferrer">solflare.com</a> and reload, or try the sample position below.</p>`;
      return;
    }
    try {
      await provider.connect();
      const wallet = provider.publicKey?.toString();
      if (!wallet) throw new Error("Solflare did not return a wallet address");
      out.innerHTML = accountHtml(wallet, await fetchAccount(wallet));
      signBtn.hidden = false;
      signBtn.onclick = () => signIntent(provider, signedOut).catch(fail);
    } catch (e) {
      fail(e);
    }
  };
}
