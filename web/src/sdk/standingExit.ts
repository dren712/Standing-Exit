/**
 * Standing Exit client: builds the instructions a front end needs to offer
 * "Close before earnings" on a Phoenix position. No npm dependencies (close times
 * come from ../stocks); addresses are
 * base58 strings and each instruction is a plain object any Solana library can wrap
 * (see toKitInstruction, or map to web3.js TransactionInstruction in three lines).
 *
 * Same interface as the program (program/src/lib.rs) and forklab/src/main.rs:
 * OPEN=0 RECORD=1 ACT=2 END=3 TIDY=4 NEWS=5.
 *
 * Simulation only: PROGRAM_ID is the address used in the recorded mainnet-copy run.
 * The program is not on mainnet yet; pass programId once it is.
 */
import { closeBeforeEarnings, closeBeforeWeekend, nextEarnings, type Earnings } from "../stocks";

export type Address = string;
export interface AccountMeta { address: Address; signer: boolean; writable: boolean }
export interface Instruction { programId: Address; accounts: AccountMeta[]; data: Uint8Array }

export const PROGRAM_ID: Address = "ARw9MSG1rv1qdt6BZbCWnEpNTNRoneuJzn1kuikqiamk";
export const PHOENIX = {
  program: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
  logAuthority: "GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS",
  globalConfig: "2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ",
} as const;
export const WORLD_PROGRAM: Address = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
export const SYSTEM_PROGRAM: Address = "11111111111111111111111111111111";
const COMPUTE_BUDGET: Address = "ComputeBudget111111111111111111111111111111";

export const OP = { OPEN: 0, RECORD: 1, ACT: 2, END: 3, TIDY: 4, NEWS: 5 } as const;
export const PLAN_LEN = 232;
/** Seconds per rule period; 60 is the program's minimum and what the news plan uses. */
const PERIOD_SECS = 60;
/** Phoenix discriminators: sha256("global:<name>")[..8], as in rise-public/instructions.json. */
const DELEGATE_TRADER = [0x03, 0xa4, 0xc0, 0x6a, 0x77, 0x5b, 0x7a, 0xe0];
const UPDATE_TRADER_PREFERENCE_BITS = [0x03, 0xf9, 0x75, 0x9e, 0xed, 0x1f, 0x5a, 0x99];
const POSITION_AUTHORITY_SWAP = 1;

// ---------- base58 ----------
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function fromBase58(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) throw new Error(`not base58: ${s}`);
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  for (; n > 0n; n >>= 8n) out.unshift(Number(n & 0xffn));
  for (const c of s) if (c === "1") out.unshift(0); else break;
  return Uint8Array.from(out);
}

export function toBase58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  for (; n > 0n; n /= 58n) s = B58[Number(n % 58n)] + s;
  for (const b of bytes) if (b === 0) s = "1" + s; else break;
  return s;
}

function key(a: Address): Uint8Array {
  const b = fromBase58(a);
  if (b.length !== 32) throw new Error(`not a 32-byte address: ${a}`);
  return b;
}

// ---------- program-derived addresses ----------
const P = 2n ** 255n - 19n;
const mod = (a: bigint) => ((a % P) + P) % P;
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  for (b = mod(b); e > 0n; e >>= 1n, b = (b * b) % P) if (e & 1n) r = (r * b) % P;
  return r;
}
const D = mod(-121665n * pow(121666n, P - 2n));

/** True if the 32 bytes decode to an ed25519 point (such an address could have a private key). */
export function isOnCurve(bytes: Uint8Array): boolean {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  const y2 = mod(y * y);
  const x2 = mod((y2 - 1n) * pow(D * y2 + 1n, P - 2n));
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}

async function sha256(parts: Uint8Array[]): Promise<Uint8Array> {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((o, p) => (all.set(p, o), o + p.length), 0);
  return new Uint8Array(await crypto.subtle.digest("SHA-256", all));
}

export async function findProgramAddress(seeds: Uint8Array[], programId: Address): Promise<[Address, number]> {
  const tail = new TextEncoder().encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const h = await sha256([...seeds, Uint8Array.of(bump), key(programId), tail]);
    if (!isOnCurve(h)) return [toBase58(h), bump];
  }
  throw new Error("no program address");
}

const text = (s: string) => new TextEncoder().encode(s);

/** The wallet's Phoenix trader account (PDA index 0, subaccount 0 unless given). */
export async function traderAccount(wallet: Address, pdaIndex = 0, subaccount = 0): Promise<Address> {
  return (await findProgramAddress([text("trader"), key(wallet), Uint8Array.of(pdaIndex, subaccount)], PHOENIX.program))[0];
}

/** One plan per trader account: seeds ["plan", trader account]. */
export async function planAddress(trader: Address, programId: Address = PROGRAM_ID): Promise<Address> {
  return (await findProgramAddress([text("plan"), key(trader)], programId))[0];
}

// ---------- Phoenix accounts ----------
export interface PhoenixMarket {
  symbol: string;
  orderbook: Address;
  spline: Address;
  assetMap: Address;
  traderIndex: Address[];
  traderBuffer: Address[];
}

export interface Snapshot {
  exchange: { perpAssetMap: string; globalTraderIndex: string[]; activeTraderBuffer: string[] };
  markets: { symbol: string; marketPubkey: string; splinePubkey: string; metadata?: { name?: string; earningsDatesV2?: Earnings[] } }[];
}

/** The accounts for one market, from Phoenix's GET /v1/exchange/snapshot. */
export function phoenixMarket(snapshot: Snapshot, symbol: string): PhoenixMarket {
  const m = snapshot.markets.find((x) => x.symbol === symbol);
  if (!m) throw new Error(`no Phoenix market ${symbol}`);
  const e = snapshot.exchange;
  return {
    symbol,
    orderbook: m.marketPubkey,
    spline: m.splinePubkey,
    assetMap: e.perpAssetMap,
    traderIndex: e.globalTraderIndex,
    traderBuffer: e.activeTraderBuffer,
  };
}

// ---------- exits ----------
export type Exit = { kind: "time"; closeAt: number } | { kind: "news"; market: Address; closeOn: "yes" | "no" };

/** 3 PM New York on the report day (the weekday before for a pre-open report). */
export const earningsExit = (report: Earnings, atMin?: number): Exit => ({ kind: "time", closeAt: closeBeforeEarnings(report, atMin) });
/** Friday 3 PM New York, before Phoenix's 8 PM switch to internal pricing. */
export const weekendExit = (nowSecs = Date.now() / 1000, atMin?: number): Exit => ({ kind: "time", closeAt: closeBeforeWeekend(nowSecs, atMin) });
/** The next report on this market whose 3 PM close is still ahead, from the same Phoenix snapshot. */
export function nextReport(snapshot: Snapshot, symbol: string, nowSecs = Date.now() / 1000, atMin?: number): Earnings | undefined {
  const m = snapshot.markets.find((x) => x.symbol === symbol);
  if (!m) throw new Error(`no Phoenix market ${symbol}`);
  return nextEarnings({ symbol, name: m.metadata?.name ?? symbol, earnings: m.metadata?.earningsDatesV2 ?? [], maxLeverage: 0 }, nowSecs, atMin);
}
/** Close when this World binary market settles to the chosen result. */
export const newsExit = (market: Address, closeOn: "yes" | "no"): Exit => ({ kind: "news", market, closeOn });

/** OPEN data: u32 period, u32 time periods (0), u64 level ticks (0), i64 close time; news adds market + 1 YES / 2 NO. */
export function encodeOpen(exit: Exit): Uint8Array {
  const news = exit.kind === "news";
  const out = new Uint8Array(news ? 58 : 25);
  const v = new DataView(out.buffer);
  out[0] = OP.OPEN;
  v.setUint32(1, PERIOD_SECS, true);
  v.setUint32(5, 0, true);
  v.setBigUint64(9, 0n, true);
  v.setBigInt64(17, BigInt(news ? 0 : Math.floor(exit.closeAt)), true);
  if (news) {
    out.set(key(exit.market), 25);
    out[57] = exit.closeOn === "yes" ? 1 : 2;
  }
  return out;
}

const ro = (address: Address): AccountMeta => ({ address, signer: false, writable: false });
const rw = (address: Address): AccountMeta => ({ address, signer: false, writable: true });
const signer = (address: Address, writable: boolean): AccountMeta => ({ address, signer: true, writable });

/** Phoenix DelegateTrader: the position authority becomes `authority`; the wallet itself resets it. */
export function delegateIx(wallet: Address, trader: Address, authority: Address): Instruction {
  return {
    programId: PHOENIX.program,
    accounts: [ro(PHOENIX.program), ro(PHOENIX.logAuthority), ro(PHOENIX.globalConfig), signer(wallet, false), rw(trader), ro(authority)],
    data: Uint8Array.from(DELEGATE_TRADER),
  };
}

/** Phoenix UpdateTraderPreferenceBits: lock (set=false) the position-authority collateral swap. */
export function lockSwapIx(wallet: Address, trader: Address): Instruction {
  return {
    programId: PHOENIX.program,
    accounts: [ro(PHOENIX.program), ro(PHOENIX.logAuthority), ro(PHOENIX.globalConfig), signer(wallet, false), ro(wallet), rw(trader)],
    data: Uint8Array.from([...UPDATE_TRADER_PREFERENCE_BITS, 1, 0, 0, 0, POSITION_AUTHORITY_SWAP, 0]),
  };
}

export interface StartPlan { wallet: Address; market: PhoenixMarket; exit: Exit; programId?: Address }

/** The one transaction the user signs: lock swap, store the rule, hand the plan close-only authority. */
export async function startPlan({ wallet, market, exit, programId = PROGRAM_ID }: StartPlan): Promise<Instruction[]> {
  if (exit.kind === "time" && !(exit.closeAt > Date.now() / 1000)) throw new Error("close time has passed; the program would refuse this plan");
  const trader = await traderAccount(wallet);
  const plan = await planAddress(trader, programId);
  const accounts = [signer(wallet, true), rw(plan), ro(trader), ro(market.assetMap), ro(market.orderbook), ro(SYSTEM_PROGRAM)];
  if (exit.kind === "news") accounts.push(ro(exit.market));
  return [lockSwapIx(wallet, trader), { programId, accounts, data: encodeOpen(exit) }, delegateIx(wallet, trader, plan)];
}

/** Owner only: give the position authority back to the wallet and close the plan (rent returns to the owner). */
export async function endPlan(wallet: Address, programId: Address = PROGRAM_ID): Promise<Instruction[]> {
  const trader = await traderAccount(wallet);
  const plan = await planAddress(trader, programId);
  return [delegateIx(wallet, trader, wallet), { programId, accounts: [signer(wallet, true), rw(plan)], data: Uint8Array.of(OP.END) }];
}

/** Anyone: the ReduceOnly close. The program refuses it until the rule is met. */
export function actIx(plan: Address, trader: Address, market: PhoenixMarket, programId: Address = PROGRAM_ID): Instruction {
  return {
    programId,
    accounts: [
      rw(plan), ro(PHOENIX.program), ro(PHOENIX.logAuthority), rw(PHOENIX.globalConfig), rw(trader),
      rw(market.assetMap), rw(market.orderbook), rw(market.spline),
      ...market.traderIndex.map(rw), ...market.traderBuffer.map(rw),
    ],
    data: Uint8Array.of(OP.ACT, market.traderIndex.length, market.traderBuffer.length),
  };
}

/** Anyone: marks a news plan due if its World market settled on the chosen result. */
export function newsIx(plan: Address, worldMarket: Address, programId: Address = PROGRAM_ID): Instruction {
  return { programId, accounts: [rw(plan), ro(worldMarket)], data: Uint8Array.of(OP.NEWS) };
}

export function computeUnitLimitIx(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programId: COMPUTE_BUDGET, accounts: [], data };
}

/**
 * What a keeper (or any wallet) sends for a due plan; the signer only pays the fee.
 * Past a News plan's deadline only the plain close is sent: the deadline closes it whatever World did.
 */
export async function closeDue(
  owner: Address, market: PhoenixMarket, plan?: PlanState, programId: Address = PROGRAM_ID, nowSecs = Date.now() / 1000,
): Promise<Instruction[]> {
  const trader = await traderAccount(owner);
  const address = await planAddress(trader, programId);
  const deadlinePassed = plan?.closeAt !== undefined && plan.closeAt <= nowSecs;
  const news = plan?.newsMarket && plan.status === "active" && !deadlinePassed ? [newsIx(address, plan.newsMarket, programId)] : [];
  return [computeUnitLimitIx(1_400_000), ...news, actIx(address, trader, market, programId)];
}

// ---------- plan status ----------
export type Status = "active" | "triggered" | "closed";
export type Reason = "time" | "level" | "scheduled" | "news";
export interface PlanState {
  owner: Address;
  traderAccount: Address;
  orderbook: Address;
  status: Status;
  reason?: Reason;
  long: boolean;
  closeAt?: number;
  closedAt?: number;
  newsMarket?: Address;
  newsCloseOn?: "yes" | "no";
}

const STATUS: Record<number, Status> = { 1: "active", 2: "triggered", 3: "closed" };
const REASON: Record<number, Reason> = { 1: "time", 2: "level", 3: "scheduled", 4: "news" };

/** Decodes the 232-byte plan account (layout: program/src/plan.rs). */
export function decodePlan(data: Uint8Array): PlanState {
  if (data.length < PLAN_LEN) throw new Error("not a plan account");
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const at = (o: number) => toBase58(data.slice(o, o + 32));
  const time = (o: number) => Number(v.getBigInt64(o, true)) || undefined;
  const newsOn = data[174];
  return {
    owner: at(0),
    traderAccount: at(32),
    orderbook: at(64),
    status: STATUS[data[168]] ?? "closed",
    reason: REASON[data[171]],
    long: data[169] === 1,
    closeAt: time(192),
    closedAt: time(176),
    newsMarket: newsOn ? at(200) : undefined,
    newsCloseOn: newsOn === 1 ? "yes" : newsOn === 2 ? "no" : undefined,
  };
}

/** Reads a plan over JSON-RPC; null once the plan has ended (account closed). */
export async function readPlan(rpcUrl: string, plan: Address, programId: Address = PROGRAM_ID): Promise<PlanState | null> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [plan, { encoding: "base64" }] }),
  });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC error: ${body.error.message ?? JSON.stringify(body.error)}`);
  const value = body.result?.value;
  if (!value) return null;
  if (value.owner !== programId) throw new Error(`${plan} is not a Standing Exit plan (owner ${value.owner})`);
  return decodePlan(Uint8Array.from(atob(value.data[0]), (c) => c.charCodeAt(0)));
}

/** @solana/kit shape (AccountRole: 0 readonly, 1 writable, 2 readonly signer, 3 writable signer). */
export function toKitInstruction(ix: Instruction) {
  return {
    programAddress: ix.programId,
    accounts: ix.accounts.map((a) => ({ address: a.address, role: (a.signer ? 2 : 0) + (a.writable ? 1 : 0) })),
    data: ix.data,
  };
}
