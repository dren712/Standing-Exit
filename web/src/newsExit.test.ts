import { describe, expect, it } from "vitest";
import { decodeWorldMarket } from "./newsExit";

function market(settled: boolean, yesBps: number): Uint8Array {
  const d = new Uint8Array(320);
  const v = new DataView(d.buffer);
  if (settled) v.setBigUint64(176, 478_000_000n, true);
  v.setUint16(184, yesBps, true);
  v.setUint16(224, 1, true);
  d.set([0x00, 0x02, 0x8f, 0x80, 0x91, 0x56], 226);
  v.setBigInt64(258, 1_796_663_700_000n, true);
  v.setBigInt64(266, 1_796_664_000_000n, true);
  return d;
}

describe("World market decoding", () => {
  it("reads an open SOL Up/Down window", () => {
    const m = decodeWorldMarket(market(false, 0))!;
    expect(m.settled).toBe(false);
    expect(m.label).toBe("SOL Up or Down, 5-minute window (YES = up)");
    expect(m.closesMs).toBe(1_796_664_000_000);
  });
  it("reads a settled result", () => {
    expect(decodeWorldMarket(market(true, 10_000))).toMatchObject({ settled: true, yesBps: 10_000 });
  });
  it("rejects a short account", () => {
    expect(decodeWorldMarket(new Uint8Array(100))).toBeUndefined();
  });
});
