/** Lists World's open crypto Up/Down markets for the News exit picker. Server-side, because public RPCs refuse this call from browsers. */
const RPC = process.env.WORLD_RPC ?? "https://api.mainnet-beta.solana.com";
const WORLD_PROGRAM = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
const WORLD_AUTHORITY = "DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg";
/** `kind = 1` (price Up/Down) followed by the six-byte feed id, base58-encoded for a memcmp filter. */
const FEEDS: Record<string, string> = { SOL: "Ahg26aJgZ3", BTC: "Ahg29112v3", ETH: "Ahg29M87tH" };
const SLICE = { offset: 176, length: 98 };

export interface OpenMarket {
  address: string;
  asset: string;
  minutes: number;
  closesMs: number;
}

async function forFeed(asset: string, feed: string): Promise<OpenMarket[]> {
  const filters = [{ memcmp: { offset: 8, bytes: WORLD_AUTHORITY } }, { memcmp: { offset: 224, bytes: feed } }];
  const body = { jsonrpc: "2.0", id: 1, method: "getProgramAccounts", params: [WORLD_PROGRAM, { encoding: "base64", dataSlice: SLICE, filters }] };
  const res = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const found = ((await res.json()) as { result?: { pubkey: string; account: { data: [string, string] } }[] }).result ?? [];
  return found.flatMap(({ pubkey, account }) => {
    const v = new DataView(Uint8Array.from(Buffer.from(account.data[0], "base64")).buffer);
    if (v.getBigUint64(0, true) !== 0n) return [];
    const opens = Number(v.getBigInt64(82, true));
    const closesMs = Number(v.getBigInt64(90, true));
    return [{ address: pubkey, asset, minutes: Math.round((closesMs - opens) / 60_000), closesMs }];
  });
}

/** The soonest open market per asset and window length that still has at least two minutes to run. */
export async function listMarkets(now = Date.now()): Promise<OpenMarket[]> {
  const all = (await Promise.all(Object.entries(FEEDS).map(([a, f]) => forFeed(a, f).catch(() => [])))).flat();
  const best = new Map<string, OpenMarket>();
  for (const m of all) {
    if (m.closesMs < now + 120_000) continue;
    const key = `${m.asset}-${m.minutes}`;
    if (!best.has(key) || m.closesMs < best.get(key)!.closesMs) best.set(key, m);
  }
  return [...best.values()].sort((a, b) => a.closesMs - b.closesMs).slice(0, 4);
}

export async function GET(): Promise<Response> {
  const markets = await listMarkets().catch(() => []);
  return new Response(JSON.stringify({ markets }), {
    headers: { "content-type": "application/json", "cache-control": "public, s-maxage=30, stale-while-revalidate=30" },
  });
}
