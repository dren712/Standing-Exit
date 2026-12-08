# Standing Exit

**Out before the bell, while you sleep.** A close-only Solana program for Phoenix stock perps. The trader
signs once; the position closes at 3 PM New York before earnings or the weekend, or when a World
prediction market settles on the result they chose. Nobody, including our keeper, can close it early.

**Live app:** [standing-exit.vercel.app](https://standing-exit.vercel.app) (may lag this repository; run it
locally for the current build)

> **Simulation only.** Prices, earnings dates and leverage limits are live Phoenix data (when Phoenix's API
> is rate-limited the app uses a dated saved copy and says so). Trades run on a local copy of Solana
> mainnet with play funds. The program is not deployed to mainnet and no real trade has been made.

![Standing Exit: out before the bell, while you sleep](docs/screenshots/overview.jpg)

## Judges: start here

| To see | Where | Time |
|---|---|---|
| The problem on one real night (Intel, Oct 29) | Overview tab | 30 s |
| An Earnings, Weekend or News exit for any of 52 Phoenix stock perps | Protect tab | 1 min |
| The close on Phoenix's real program: early call refused, then closed to 0 | Mainnet copy tab, "Play recorded run" | 10 s |
| A News exit closed by a real World market result | Mainnet copy tab, News exit card | 10 s |
| Add "Close before earnings" to your own app | [For apps](#for-apps-integrate-in-one-transaction) | 2 min |
| Everything again on your machine | [Quick start](#quick-start) | 5 min |

## The problem: asleep at the bell

Earnings land just after New York's 4 PM closing bell: 5 to 6 AM in Seoul, 4 to 5 AM in Singapore. Phoenix
stock perps can be held at 10 to 20x through that minute, and many of the traders holding them are asleep.

On Oct 29 Intel's Phoenix mark price went from $92.37 to $79.20 in one minute after its report. The first
price after a stop at $87.75 was 10% lower. Same $10,000 long (10x on $1,000), three outcomes: held, it is
liquidated; with that stop, the margin is gone; with a Standing Exit at 3 PM, it closed at $91.23 and kept
the $1,000.

Across 91 past earnings reports on Phoenix stock perps, the typical earnings-night move was 7.0%, against
1.7% on other nights (about 4x). At each stock's top Phoenix leverage, 35% of earnings nights moved more
than the whole margin, against 3% of other nights (`scripts/earnings.py`; a night is 3 PM to 10 AM New
York). Past figures on a small sample, not a forecast.

The cost: when a report goes well, the trader misses the gain too. This is protection, not a prediction.

## How it works

1. **One transaction, one signature.** The trader's wallet signs a transaction with three instructions:
   lock Phoenix's position-authority swap, open a plan (a program-derived account holding the exit rule),
   and make that plan the position authority of their Phoenix trader account.
2. **The plan can only close.** The only order it can send is a ReduceOnly market close of that one
   position. It cannot open, add or move collateral.
3. **The program checks the time, not a server.** Before the close time (or before World settles on the
   chosen result) every close is refused on-chain, whoever sends it.
4. **Anyone can send the close once it is due.** Our keeper (`scripts/keeper.py`) does; if it is down, any
   wallet can send the same instruction. The sender only pays the fee.
5. **Owner can end it any time.** `END` gives the position authority back and returns the plan's rent.

| | Server-timed exit | Standing Exit |
|---|---|---|
| Who decides it is time | The operator's server | The Solana program, from the chain clock or World's market account |
| Early close possible | Yes, if the server sends it early | No, refused on-chain |
| What the delegated right can do | Whatever the signed order says | Only a ReduceOnly close of that one position |

**Why Solana.** Phoenix's stock perps already live on Solana, so the plan can hold the close right as a
PDA and sign the ReduceOnly order itself by CPI. World's results are ordinary Solana accounts, so the
program reads them directly instead of trusting an oracle or API of ours. Measured cost: reading the World
result about 2,000 compute units, the close about 60,000 (`web/public/proof.json`, written by `make verify`).

## Four exits, one engine

- **Earnings exit (time):** close at 3 PM New York on the last trading session before the report: the
  report day for an after-close report, the previous trading day for a pre-open report or one with no
  published time. Dates come from Phoenix's API for all 52 stock perps. On NYSE early-close days the close
  moves to noon; holidays are skipped (the app's NYSE calendar covers 2026 and 2027).
- **Weekend exit (time):** close Friday at 3 PM New York (Thursday when Friday is a market holiday).
  Phoenix's `us_equities_extended` calendar switches stock perps to internal pricing from 8 PM Friday to
  8 PM Sunday, inside a band of 1 / max leverage, so the price can jump when outside prices return.
  Both time exits store the same `close_at_ts`; the program does not change.
- **News exit (World):** close when a [World](https://world.xyz) yes/no market settles on the result the
  trader picks. The program reads the result from World's market account (owner must be World's program
  `prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM`, authority `DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg`).
  The other result, a split result or an unsettled market leaves the position open (`program/src/world.rs`).
  World lists no stock or earnings questions today, so the demo uses World's SOL 5-minute Up/Down market on
  a SOL perp. The Overview's "Next with World" section is our wish list, not a World announcement.
- **For apps and agents (concept):** a perps front end, a wallet or a trading agent can offer "Close before
  earnings" as a toggle that creates the same plan, using the TypeScript client below. The Overview's
  Solflare-style toggle is a static mock labelled as a concept, not a partnership.

The program also keeps two earlier price rules (a 3-hour rule and a level rule) shown in the app's Replay
view (`#replay`).

## What is real and what is simulated

| Real | Simulated |
|---|---|
| The Solana program in `program/`, run against Phoenix's mainnet program bytecode (LiteSVM tests, and a Surfpool copy of mainnet fed by Helius RPC) | The funds: play money that exists only on the local copy |
| Prices, earnings dates and leverage limits from Phoenix's public API (saved copy if rate-limited) | The program is not deployed to mainnet; Phoenix has no test network |
| Solflare connection, and a message signature verified in the browser | That signature is an off-chain message, not a transaction; it starts nothing on mainnet |
| One rules crate (`rules/`) used by the program and, compiled to WebAssembly, by the app | On the local copy, Phoenix's trading permission is switched on by hand (Phoenix approves real traders itself) |
| World market accounts and their results, read from World's mainnet markets | World's program does not run on the copy: the market account is copied in from mainnet before and after it settles |

## Quick start

Requirements: Rust with `cargo build-sbf` (Solana/Anza platform tools v1.52), the `wasm32-unknown-unknown`
target, Python 3, Node 22 and pnpm, and Phoenix's SDK checked out beside this repo.

```sh
rustup target add wasm32-unknown-unknown
git clone https://github.com/Ellipsis-Labs/rise-public ../rise-public

# Everything: rule tests, program build + tests against Phoenix's mainnet bytecode,
# keeper tests, app tests and build. Writes web/public/proof.json. Spends nothing.
make verify

# The app on http://localhost:5173
cd web && pnpm install && pnpm dev
```

Without a local bridge the Mainnet copy tab replays the recorded runs (`web/public/fork-run.json`,
`web/public/news-run.json`) and says so. A live run needs a Surfpool mainnet copy with a Helius (or other
mainnet) datasource, the plan program deployed on it, and the bridge `scripts/fork_demo.py` on
`127.0.0.1:8787` (`FORK_RPC`, `PLAN_PROGRAM`, `MAINNET_RPC`, `FORKLAB_DIR`). The bridge also expects local
helper files in `FORKLAB_DIR` (play wallets, `exchange.json`, `patch_caps.py`) that are not in this repo yet.

## Architecture

```
 wallet ──1 tx──► Phoenix: lock swap ─► Standing Exit: OPEN plan PDA ─► Phoenix: delegate to plan
                                                        │
 keeper / any wallet ── NEWS (reads World account) ─────┤
                     └─ ACT ──► program checks clock / World result ──► Phoenix CPI: ReduceOnly close
 web app (Vite + TS) ─► Phoenix API, World accounts, rules.wasm, SDK in web/src/sdk/
```

- `program/`: the Solana program (pinocchio). Instructions `OPEN`, `RECORD`, `ACT`, `END`, `TIDY`, `NEWS`;
  one 232-byte plan per Phoenix trader account, seeds `["plan", trader_account]`.
- `rules/`, `rules-wasm/`: the rule checks, shared by the program and the browser.
- `scripts/keeper.py`: reads every plan from the chain and sends due closes and News exits; no database.
- `web/`: the app; `web/src/sdk/` the TypeScript client; `web/api/world-markets.ts` lists open World
  Up/Down markets for the News picker (read-only).
- `forklab/`, `scripts/fork_demo.py`: driver and local bridge for the mainnet-copy run.

Full design and account layouts: [docs/architecture.md](docs/architecture.md).

## For apps: integrate in one transaction

`web/src/sdk/standingExit.ts` is a dependency-free TypeScript client. Its tests pin every byte and account
to the program's layout and to the recorded run (`web/src/sdk/standingExit.test.ts`). With `@solana/kit`
use `toKitInstruction(ix)`; with `@solana/web3.js`:

```ts
import { Buffer } from "buffer";
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { earningsExit, nextReport, phoenixMarket, startPlan } from "./sdk/standingExit";

const snapshot = await (await fetch("https://perp-api.phoenix.trade/v1/exchange/snapshot")).json();
const report = nextReport(snapshot, "AVGO"); // undefined if Phoenix lists no upcoming report
if (!report) throw new Error("no upcoming AVGO report");

const ixs = await startPlan({
  wallet: owner.toBase58(),                 // the trader's wallet; it must hold the AVGO position
  market: phoenixMarket(snapshot, "AVGO"),
  exit: earningsExit(report),               // or weekendExit(), or newsExit(worldMarket, "yes" | "no")
  programId: STANDING_EXIT_PROGRAM_ID,      // see "Program ID" below
});
const tx = new Transaction().add(...ixs.map((ix) => new TransactionInstruction({
  programId: new PublicKey(ix.programId),
  data: Buffer.from(ix.data),
  keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.address), isSigner: a.signer, isWritable: a.writable })),
})));
await wallet.sendTransaction(tx, connection); // the user's one signature
```

Other calls: `endPlan(wallet, programId)` hands the position back and closes the plan;
`closeDue(owner, market, plan, programId)` builds the keeper's close (any wallet can send it; pass the plan
from `readPlan` so a News plan gets its `NEWS` instruction); `readPlan(rpcUrl, plan, programId)` returns the
plan's status, or `null` once it has ended.

What an integrator needs to know:

- **Program ID.** Not on mainnet. The SDK default `ARw9MSG1rv1qdt6BZbCWnEpNTNRoneuJzn1kuikqiamk` is the
  address used on the local mainnet copy in the recorded run; `program/src/lib.rs` declares
  `2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ` (LiteSVM tests). Pass `programId` explicitly.
- **Accounts.** Phoenix trader account `["trader", wallet, 0, 0]` (subaccount 0, cross margin), plus the
  market's orderbook, spline, perp asset map, trader index and trader buffer. `phoenixMarket()` reads
  them from Phoenix's live snapshot (the app's saved `markets.json` does not carry them).
- **The user must hold the position first.** `OPEN` refuses with no position, a passed close time, a
  settled World market, or if the swap lock is off.
- **A keeper is optional.** The program refuses early calls, so a sender only risks the fee.

**Path to Phoenix.** Phoenix could adopt this natively as a "close at" time or World-market flag on a
position, checked by its own program the way stop-losses are today, with no separate plan account. Until
then a front end can ship the toggle on top of this program. A small fixed builder fee per close, paid to
the front end that opened the plan, would need one program change we have not built. This is a proposal:
Phoenix, World and Solflare have not agreed to anything.

## Limits

- Simulation only: local mainnet copy, play funds, no mainnet deployment.
- One plan per Phoenix trader account at a time; the SDK targets subaccount 0 (cross margin).
- The close is priced at most 0.5% from the mark, so on a fast move it can fill only in part; the plan
  stays triggered and the keeper sends the rest.
- The program refuses prices older than 25 slots, so a close can be delayed until the mark updates.
- World has no stock or earnings markets today; the News exit demo uses SOL Up/Down.
- Stock-perp open interest on Phoenix is small (about $6.7M); this is a tool for that market, not a claim
  of a large one.
- The NYSE holiday table covers 2026 and 2027 and needs a yearly update.

## What the tests show

- A stranger's wallet, with no rights of its own, closes the position once a rule is met.
- A scheduled close exits at its time without a price reading, and is refused before it.
- Before the owner hands over the close right, the same call fails; an order that would add to the
  position is rejected by Phoenix.
- Refused: a stranger opening or ending a plan, closing early, a stale price, the wrong market, a duplicate
  reading, acting after the plan ended, opening while the close right could be moved elsewhere.
- A News exit closes once its World market settles on the chosen result; before that, on the other result,
  or on a split result it is refused, and an account not owned by World's program is refused.
- The backup stop survives the handover and is cancelled by the plan after the close; its rent returns.
- App: close-time logic (DST, holidays, early closes, after-close / pre-open / unknown report times),
  Phoenix fallback, World account checks, Solflare message signing, and the SDK's bytes and accounts.

## The data

- `scripts/markets.py` writes `web/public/markets.json`, the saved Phoenix stock list the app falls back to.
- `scripts/gaps.py` writes `web/public/gaps.json`: 6,007 stock-nights on 52 markets from Phoenix mark prices.
- `scripts/earnings.py` writes the earnings comparison and the Intel minute; past report dates are in
  `research/past_earnings.json` (Nasdaq's public earnings pages).

## Built with

Phoenix's `rise-public` SDK and test fixtures (Ellipsis Labs), pinocchio, LiteSVM, Surfpool, Helius RPC,
Solflare, lightweight-charts. Everything in this repository was written during the hackathon.

## License

MIT, see [LICENSE](LICENSE).
