import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OP, PHOENIX, PLAN_LEN, PROGRAM_ID, SYSTEM_PROGRAM, actIx, closeDue, decodePlan, encodeOpen, endPlan, fromBase58,
  newsExit, newsIx, phoenixMarket, planAddress, startPlan, toBase58, toKitInstruction, traderAccount, weekendExit,
  earningsExit, nextReport, readPlan,
} from "./standingExit";

// Recorded mainnet-copy run (web/public/fork-run.json): wallet -> trader account.
const WALLET = "12a5giWuLw18QzxfaYe52mNLaVv4XhiegChBFHYDntX9";
const TRADER = "FGMHZLHVfpbhCPVwNYZQFWMp2cA5W32Z8aXssdLJrYGG";
// `solana find-program-derived-address <program> string:plan pubkey:<TRADER>`
const PLAN = "AWHEP62WK3msj5EJmqPCfsQKQfb1meyqswHVNG8rhyKf";
const WORLD_MARKET = "5h5AskJR3qb2Cbza8SQ3xpaP1jnjKn8sZJNdkrqQCPfx";

const snapshot = {
  exchange: {
    perpAssetMap: "2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC",
    globalTraderIndex: ["HCrPXLByGqRh2szQi3gj7oRdRVBNi1gccAyn4CQCT3HK"],
    activeTraderBuffer: ["2U32rSzzrQS3eVmGHsnbw5kcqKF3wQXpHGd3hMq5YJok"],
  },
  markets: [{ symbol: "AVGO", marketPubkey: "2YrxmiNkyd7ikCorvw2acVyQqRocX9yrvwveX4hxCQZ5", splinePubkey: "83WU7YLWr2rweH3omAPnw5BdKUErxefJrgEgTxvLD7rv" }],
};
const market = phoenixMarket(snapshot, "AVGO");
const metas = (ix: { accounts: { address: string; signer: boolean; writable: boolean }[] }) =>
  ix.accounts.map((a) => [a.address, a.signer, a.writable]);
const le = (n: bigint, bytes: number) => Array.from({ length: bytes }, (_, i) => Number((n >> BigInt(8 * i)) & 0xffn));

describe("addresses", () => {
  it("round-trips base58, including leading zeros", () => {
    expect(toBase58(fromBase58(SYSTEM_PROGRAM))).toBe(SYSTEM_PROGRAM);
    expect(fromBase58(SYSTEM_PROGRAM)).toEqual(new Uint8Array(32));
    expect(toBase58(fromBase58(PHOENIX.program))).toBe(PHOENIX.program);
  });
  it("derives the Phoenix trader account and the plan like the program", async () => {
    expect(await traderAccount(WALLET)).toBe(TRADER);
    expect(await planAddress(TRADER)).toBe(PLAN);
    expect(await planAddress(TRADER, "2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ")).toBe("HjZb1mAEpohXvKUSqW23UqBqzvz97CwpDdiHHn6YuBYy");
  });
});

describe("OPEN encoding", () => {
  it("time exit: 0 | u32 period | u32 0 | u64 0 | i64 close time", () => {
    const at = 1797357600n;
    expect(Array.from(encodeOpen({ kind: "time", closeAt: Number(at) }))).toEqual([
      OP.OPEN, ...le(60n, 4), ...le(0n, 4), ...le(0n, 8), ...le(at, 8),
    ]);
  });
  it("earnings and weekend exits are time exits at 3 PM New York", () => {
    const e = earningsExit({ date: "2026-12-10", time: "amc" });
    expect(e).toEqual({ kind: "time", closeAt: Date.parse("2026-12-10T20:00:00Z") / 1000 });
    const w = weekendExit(Date.parse("2026-12-10T15:00:00Z") / 1000);
    expect(w).toEqual({ kind: "time", closeAt: Date.parse("2026-12-11T20:00:00Z") / 1000 });
  });
  it("news exit: no close time, then World market and 1 YES / 2 NO", () => {
    const yes = encodeOpen(newsExit(WORLD_MARKET, "yes"));
    expect(yes.length).toBe(58);
    expect(Array.from(yes.slice(17, 25))).toEqual(le(0n, 8));
    expect(toBase58(yes.slice(25, 57))).toBe(WORLD_MARKET);
    expect(yes[57]).toBe(1);
    expect(encodeOpen(newsExit(WORLD_MARKET, "no"))[57]).toBe(2);
  });
});

describe("start and end plan", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-07T21:00:00Z") }));
  afterEach(() => vi.useRealTimers());
  it("one transaction: lock swap, open, delegate to the plan", async () => {
    const [lock, open, delegate] = await startPlan({ wallet: WALLET, market, exit: { kind: "time", closeAt: 1797357600 } });
    expect(lock.programId).toBe(PHOENIX.program);
    expect(Array.from(lock.data)).toEqual([0x03, 0xf9, 0x75, 0x9e, 0xed, 0x1f, 0x5a, 0x99, 1, 0, 0, 0, 1, 0]);
    expect(metas(lock)).toEqual([
      [PHOENIX.program, false, false], [PHOENIX.logAuthority, false, false], [PHOENIX.globalConfig, false, false],
      [WALLET, true, false], [WALLET, false, false], [TRADER, false, true],
    ]);
    expect(open.programId).toBe(PROGRAM_ID);
    expect(metas(open)).toEqual([
      [WALLET, true, true], [PLAN, false, true], [TRADER, false, false],
      [market.assetMap, false, false], [market.orderbook, false, false], [SYSTEM_PROGRAM, false, false],
    ]);
    expect(Array.from(delegate.data)).toEqual([0x03, 0xa4, 0xc0, 0x6a, 0x77, 0x5b, 0x7a, 0xe0]);
    expect(metas(delegate).slice(3)).toEqual([[WALLET, true, false], [TRADER, false, true], [PLAN, false, false]]);
  });
  it("news plan appends the World market account", async () => {
    const [, open] = await startPlan({ wallet: WALLET, market, exit: newsExit(WORLD_MARKET, "no") });
    expect(metas(open)[6]).toEqual([WORLD_MARKET, false, false]);
  });
  it("refuses a time exit whose close has already passed, before the wallet is asked to sign", async () => {
    await expect(startPlan({ wallet: WALLET, market, exit: { kind: "time", closeAt: Date.now() / 1000 - 1 } })).rejects.toThrow(/passed/);
  });
  it("the README flow: next report from the same snapshot, then startPlan", async () => {
    const withDates = {
      ...snapshot,
      markets: [{ ...snapshot.markets[0], metadata: { earningsDatesV2: [{ date: "2027-03-05", time: "amc" }, { date: "2026-12-11", time: "bmo" }, { date: "2026-12-01", time: "amc" }] } }],
    };
    const report = nextReport(withDates, "AVGO");
    expect(report).toEqual({ date: "2026-12-11", time: "bmo" });
    const [, open] = await startPlan({ wallet: WALLET, market: phoenixMarket(withDates, "AVGO"), exit: earningsExit(report!) });
    expect(Number(new DataView(open.data.buffer).getBigInt64(17, true))).toBe(Date.parse("2026-12-10T20:00:00Z") / 1000);
    expect(nextReport(snapshot, "AVGO")).toBeUndefined();
    expect(() => nextReport(snapshot, "NOPE")).toThrow(/no Phoenix market/);
  });
  it("end: authority back to the wallet, then END [owner signer, plan]", async () => {
    const [reset, end] = await endPlan(WALLET);
    expect(metas(reset).slice(3)).toEqual([[WALLET, true, false], [TRADER, false, true], [WALLET, false, false]]);
    expect(Array.from(end.data)).toEqual([OP.END]);
    expect(metas(end)).toEqual([[WALLET, true, true], [PLAN, false, true]]);
  });
});

describe("keeper calls", () => {
  it("act: 2 | index count | buffer count, 8 fixed accounts then index and buffer", () => {
    const ix = actIx(PLAN, TRADER, market);
    expect(Array.from(ix.data)).toEqual([OP.ACT, 1, 1]);
    expect(metas(ix)).toEqual([
      [PLAN, false, true], [PHOENIX.program, false, false], [PHOENIX.logAuthority, false, false],
      [PHOENIX.globalConfig, false, true], [TRADER, false, true], [market.assetMap, false, true],
      [market.orderbook, false, true], [market.spline, false, true],
      [snapshot.exchange.globalTraderIndex[0], false, true], [snapshot.exchange.activeTraderBuffer[0], false, true],
    ]);
  });
  it("news: 5, [plan, World market]; closeDue adds it only for an active news plan", async () => {
    const ix = newsIx(PLAN, WORLD_MARKET);
    expect(Array.from(ix.data)).toEqual([OP.NEWS]);
    expect(metas(ix)).toEqual([[PLAN, false, true], [WORLD_MARKET, false, false]]);
    const state = { ...decodePlan(planBytes({ status: 1, newsOn: 2 })) };
    expect((await closeDue(WALLET, market, state)).map((i) => i.data[0])).toEqual([2, OP.NEWS, OP.ACT]);
    expect((await closeDue(WALLET, market)).map((i) => i.data[0])).toEqual([2, OP.ACT]);
    const withDeadline = { ...state, closeAt: 1_000 };
    expect((await closeDue(WALLET, market, withDeadline, PROGRAM_ID, 999)).map((i) => i.data[0])).toEqual([2, OP.NEWS, OP.ACT]);
    expect((await closeDue(WALLET, market, withDeadline, PROGRAM_ID, 1_000)).map((i) => i.data[0])).toEqual([2, OP.ACT]);
  });
  it("maps to @solana/kit account roles", () => {
    const kit = toKitInstruction(actIx(PLAN, TRADER, market));
    expect(kit.programAddress).toBe(PROGRAM_ID);
    expect(kit.accounts.slice(0, 2).map((a) => a.role)).toEqual([1, 0]);
  });
});

function planBytes({ status, newsOn = 0, reason = 0 }: { status: number; newsOn?: number; reason?: number }): Uint8Array {
  const d = new Uint8Array(PLAN_LEN);
  const v = new DataView(d.buffer);
  d.set(fromBase58(WALLET), 0);
  d.set(fromBase58(TRADER), 32);
  d.set(fromBase58(market.orderbook), 64);
  d[168] = status;
  d[169] = 1;
  d[171] = reason;
  d[174] = newsOn;
  v.setBigInt64(176, status === 3 ? 1797357700n : 0n, true);
  v.setBigInt64(192, newsOn ? 0n : 1797357600n, true);
  if (newsOn) d.set(fromBase58(WORLD_MARKET), 200);
  return d;
}

describe("plan status", () => {
  it("decodes a scheduled plan and a closed one", () => {
    expect(decodePlan(planBytes({ status: 1 }))).toEqual({
      owner: WALLET, traderAccount: TRADER, orderbook: market.orderbook, status: "active", reason: undefined,
      long: true, closeAt: 1797357600, closedAt: undefined, newsMarket: undefined, newsCloseOn: undefined,
    });
    const closed = decodePlan(planBytes({ status: 3, reason: 3 }));
    expect([closed.status, closed.reason, closed.closedAt]).toEqual(["closed", "scheduled", 1797357700]);
  });
  it("decodes a news plan", () => {
    const p = decodePlan(planBytes({ status: 2, newsOn: 1, reason: 4 }));
    expect([p.status, p.reason, p.newsMarket, p.newsCloseOn, p.closeAt]).toEqual(["triggered", "news", WORLD_MARKET, "yes", undefined]);
  });
});

describe("readPlan", () => {
  afterEach(() => vi.unstubAllGlobals());
  const rpc = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
  const b64 = (d: Uint8Array) => btoa(String.fromCharCode(...d));
  it("decodes a plan owned by the program, and null once it is closed", async () => {
    rpc({ result: { value: { owner: PROGRAM_ID, data: [b64(planBytes({ status: 1 })), "base64"] } } });
    expect((await readPlan("http://rpc", PLAN))?.status).toBe("active");
    rpc({ result: { value: null } });
    expect(await readPlan("http://rpc", PLAN)).toBeNull();
  });
  it("refuses an account the program does not own, and surfaces RPC errors", async () => {
    rpc({ result: { value: { owner: SYSTEM_PROGRAM, data: [b64(planBytes({ status: 1 })), "base64"] } } });
    await expect(readPlan("http://rpc", PLAN)).rejects.toThrow(/not a Standing Exit plan/);
    rpc({ error: { code: -32005, message: "node is behind" } });
    await expect(readPlan("http://rpc", PLAN)).rejects.toThrow(/node is behind/);
    rpc({}, 429);
    await expect(readPlan("http://rpc", PLAN)).rejects.toThrow(/429/);
  });
});
