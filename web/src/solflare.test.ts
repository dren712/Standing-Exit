import { expect, test } from "vitest";
import { intentText, parseAccount, verify } from "./solflarePanel";

test("parseAccount keeps only open positions", () => {
  const row = (symbol: string, lots: string) => ({ symbol, position: { basePositionLots: lots, entryPriceUsd: "100" } });
  const account = parseAccount({
    snapshot: { capabilities: { state: "active" }, subaccounts: [{ positions: [row("AVGO", "9"), row("SOL", "0")] }, {}] },
  });
  expect(account).toEqual({ state: "active", positions: [{ symbol: "AVGO", lots: "9", entryUsd: "100" }] });
});

test("a signed intent verifies and a changed one does not", async () => {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const msg = new TextEncoder().encode(intentText("W", "AVGO", "Wed, Dec 9, 3:00 PM ET", "host", "t"));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, msg));
  expect(await verify(pub, msg, sig)).toBe(true);
  expect(await verify(pub, new TextEncoder().encode("other"), sig)).toBe(false);
});
