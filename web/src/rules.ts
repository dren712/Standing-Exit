import { TICKS_PER_USD } from "./config";

/** The rules crate the on-chain program uses, compiled to WebAssembly. */
interface RulesWasm {
  decide(
    long: number,
    entry: bigint,
    timePeriods: number,
    level: bigint,
    period: number,
    b0: bigint,
    b1: bigint,
    b2: bigint,
    timeDone: number,
  ): number;
  profit_threshold(long: number, entry: bigint): bigint;
  close_bound(long: number, price: bigint): bigint;
}

export type Reason = "time" | "level";

let wasm: RulesWasm | undefined;

export async function loadRules(source: BufferSource | Response | Promise<Response>): Promise<void> {
  const module =
    source instanceof Response || source instanceof Promise
      ? await WebAssembly.instantiateStreaming(source)
      : await WebAssembly.instantiate(source);
  wasm = module.instance.exports as unknown as RulesWasm;
}

const ticks = (usd: number): bigint => BigInt(Math.round(usd * TICKS_PER_USD));

function rules(): RulesWasm {
  if (!wasm) throw new Error("rules not loaded");
  return wasm;
}

export interface Decision {
  reason: Reason | null;
  timeDone: boolean;
}

/** One period-end check. `timePeriods` and `level` are 0 when that rule is off. */
export function decide(
  long: boolean,
  entry: number,
  timePeriods: number,
  level: number,
  period: number,
  price: number,
  timeDone: boolean,
): Decision {
  const p = ticks(price);
  const out = rules().decide(+long, ticks(entry), timePeriods, ticks(level), period, p, p, p, +timeDone);
  const code = out & 0xff;
  return { reason: code === 1 ? "time" : code === 2 ? "level" : null, timeDone: (out & 0x100) !== 0 };
}

/** The price a trade must beat to count as in profit after fees. */
export function profitThreshold(long: boolean, entry: number): number {
  return Number(rules().profit_threshold(+long, ticks(entry))) / TICKS_PER_USD;
}

/** The worst price the program accepts when it closes. */
export function closeBound(long: boolean, price: number): number {
  return Number(rules().close_bound(+long, ticks(price))) / TICKS_PER_USD;
}
