# Standing Exit

**Out before the bell, while you sleep.** A close-only Solana program for Phoenix stock perps. The trader
signs once; the position closes before earnings or the weekend at a time they pick (3 PM New York by default), or when a World
prediction market settles on the result they chose. Nobody, including our keeper, can close it early.

The idea underneath: **you delegate one narrow action, closing, without handing over your account.**

Phoenix's permissions already scope a delegate by action, expiry and number of uses. Standing Exit adds two
more limits: direction (close-only) and condition (only when the chain clock or a World result allows). That
makes it a delegate any app, wallet or agent can be given, and anyone can execute.

**Live app:** [standing-exit.vercel.app](https://standing-exit.vercel.app) (redeploys on every push to `main`)

> **Simulation only.** Prices, earnings dates and leverage limits are live Phoenix data (when Phoenix's API
> is rate-limited the app uses a dated saved copy and says so). Trades run on a local copy of Solana
> mainnet with play funds. The program is not deployed to mainnet and no real trade has been made.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/overview-light.jpg">
  <img alt="Standing Exit: out before the bell, while you sleep" src="docs/screenshots/overview.jpg">
</picture>

## Judges: start here

| To see | Where | Time |
|---|---|---|
| The problem on one real night (Intel, Oct 29) | Overview tab | 30 s |
| An Earnings, Weekend or News exit for any of 52 Phoenix stock perps | Protect tab | 1 min |
| The close on Phoenix's real program: early call refused, then closed to 0 | Mainnet copy tab, "Play recorded run" | 10 s |
| A News exit closed by a real World market result | Mainnet copy tab, News exit card | 10 s |
| Add "Close before earnings" to your own app | Integrate tab, or [For apps](#for-apps-integrate-in-one-transaction) | 2 min |
| How it is built and what it trusts | [docs/architecture.md](docs/architecture.md) | 5 min |
| Everything again on your machine | [Quick start](#quick-start) | 5 min |

## The problem: asleep at the bell

Earnings land just after New York's 4 PM closing bell, while much of the world is asleep. Phoenix
stock perps can be held at 10 to 20x through that minute, and many of the traders holding them are asleep.

On Oct 29 Intel's Phoenix mark price went from $92.37 to $79.20 in one minute after its report. The first
price after a stop at $87.75 was 10% lower. Replaying those prices for a $10,000 long (10x on $1,000): held,
it is liquidated; with that stop, the margin is gone; a Standing Exit at 3 PM would have closed at $91.23 and
kept the $1,000. Standing Exit was built after that night, so this is a replay, not a live trade.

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
4. **Our keeper sends the close once it is due.** `scripts/keeper.py` reads every plan from the chain,
   retries failed or partly filled closes with growing pauses (up to 12 sends), and reports on `/keeper`.
   The instruction is permissionless, so if the keeper is down any wallet can send the same close; the
   sender only pays the fee, and an early or repeated call is refused.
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
  An AI agent you trust only to protect you can get close rights alone, instead of full live signing.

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
`web/public/news-run.json`) and says so. For a live run, bring up the mainnet copy (needs `surfpool`):

```sh
MAINNET_RPC="https://mainnet.helius-rpc.com/?api-key=<your key>" make fork-up
```

`scripts/fork_up.sh` starts Surfpool on `127.0.0.1:8997` reading from `MAINNET_RPC` (the public RPC works
but rate-limits), fetches Phoenix's exchange description, makes throwaway keypairs in `~/forklab` (outside
the repo), deploys the program under a fresh id, then starts `scripts/refresh.py` and the bridge
`scripts/fork_demo.py` on `127.0.0.1:8787`. The dev server (`pnpm dev`) proxies `/fork-api` to it, so the
Mainnet copy tab runs live. No key or wallet is stored
in the repository.

## Architecture

```mermaid
flowchart LR
  subgraph off["Off-chain"]
    APP["Web app or any perps app<br/>TypeScript SDK"]
    W["Trader wallet<br/>Solflare"]
    K["Keeper<br/>scripts/keeper.py"]
  end
  subgraph sol["Solana"]
    SE["Standing Exit program<br/>OPEN · ACT · NEWS · END · TIDY"]
    PDA[("Plan PDA<br/>seeds: plan + trader account")]
    PX["Phoenix program<br/>trader account · order book"]
    WD[("World market account<br/>settled YES / NO")]
  end
  APP -->|"1. builds one transaction"| W
  W -->|"2. lock swap + OPEN + delegate"| SE
  SE -->|"creates"| PDA
  W -.->|"position authority = plan PDA"| PX
  K -->|"3. reads plans"| PDA
  K -->|"4. ACT when due, NEWS on result"| SE
  SE -->|"reads result"| WD
  SE ==>|"5. ReduceOnly close, signed by plan PDA"| PX
```

1. The app (ours, or Phoenix's, or a wallet's) builds the plan with the SDK. Nothing is sent yet.
2. The trader signs one transaction: Phoenix's authority swap is locked, the plan account opens, and
   Phoenix's position authority moves to the plan. Funds and the position stay in the Phoenix account.
3. The keeper reads every plan from the chain every 3 s. There is no database.
4. When the close time passes, or the chosen World market settles, the keeper sends the close. The
   program checks the chain clock and the World account itself, so an early or wrong call is refused.
5. The program signs one Phoenix `ReduceOnly` market order for what is left of the position, at most 0.5%
   from the mark. It can shrink or close the position, never open, grow or flip it, or move funds.

- `program/`: the Solana program (pinocchio). Instructions `OPEN`, `RECORD`, `ACT`, `END`, `TIDY`, `NEWS`;
  one 232-byte plan per Phoenix trader account, seeds `["plan", trader_account]`.
- `rules/`, `rules-wasm/`: the rule checks, shared by the program and the browser.
- `scripts/keeper.py`: reads every plan from the chain and sends due closes and News exits, with retries;
  no database.
- `web/`: the app; `web/src/sdk/` the TypeScript client; `web/api/world-markets.ts` lists open World
  Up/Down markets for the News picker (read-only).
- `forklab/`, `scripts/fork_up.sh`, `scripts/fork_demo.py`, `scripts/refresh.py`: the mainnet copy, its
  driver and the local bridge.
- `program/tests/attacker/`: a test-only fake "Phoenix" used to prove the program refuses it.

Full design and account layouts: [docs/architecture.md](docs/architecture.md).

## Addresses

| What | Address | Network |
|---|---|---|
| Standing Exit program | Not deployed. Recorded run: `ARw9MSG1rv1qdt6BZbCWnEpNTNRoneuJzn1kuikqiamk`; tests and keeper default: `2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ`; `make fork-up` deploys under a fresh id | Local mainnet copy only |
| Plan account | PDA of `["plan", phoenix_trader_account]` under the program, 232 bytes | Local mainnet copy only |
| Phoenix stock-perp program | [`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`](https://solscan.io/account/EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih) | Mainnet (copied into the fork) |
| Phoenix global config | [`2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ`](https://solscan.io/account/2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ) | Mainnet |
| Phoenix trader account | PDA of `["trader", wallet, 0, 0]` under Phoenix (subaccount 0, cross margin) | Mainnet layout |
| World program | [`prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM`](https://solscan.io/account/prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM) | Mainnet |
| World market authority (checked by the program) | [`DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg`](https://solscan.io/account/DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg) | Mainnet |
| World market in the News exit run (SOL Up/Down) | [`5h5AskJR3qb2Cbza8SQ3xpaP1jnjKn8sZJNdkrqQCPfx`](https://solscan.io/account/5h5AskJR3qb2Cbza8SQ3xpaP1jnjKn8sZJNdkrqQCPfx), settled by [this World transaction](https://solscan.io/tx/25ZK1Fje6kdvvjnvnqbVx5BrPnVU8LTdLbqAem4kmxBnEocchbkoAEezpJ2fKo3EWyEhuqEn13TzEuZ93aJ9mG8W) | Mainnet |

Transactions in the recorded runs (`web/public/fork-run.json`, `news-run.json`) were sent on the local copy,
so they are not on any explorer; the app shows their full program logs instead.

## For apps: integrate in one transaction

`web/src/sdk/standingExit.ts` is a TypeScript client with no npm dependencies (it shares the close-time
rules in `web/src/stocks.ts`). Its tests pin every byte and account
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
from `readPlan` so a News plan gets its `NEWS` instruction, dropped once its deadline has passed); `readPlan(rpcUrl, plan, programId)` returns the
plan's status, or `null` once it has ended.

What an integrator needs to know:

- **Program ID.** Not on mainnet; pass `programId` explicitly (see [Addresses](#addresses)).
- **Accounts.** Phoenix trader account `["trader", wallet, 0, 0]` (subaccount 0, cross margin), plus the
  market's orderbook, spline, perp asset map, trader index and trader buffer. `phoenixMarket()` reads
  them from Phoenix's live snapshot (the app's saved `markets.json` does not carry them).
- **The user must hold the position first.** `OPEN` refuses with no position, a passed close time, a
  settled World market, or if the swap lock is off.
- **Close time.** `earningsExit` and `weekendExit` close at 3:00 PM New York by default. Pass minutes after
  midnight New York to pick another time, e.g. `earningsExit(report, 14 * 60 + 30)` for 2:30 PM. The app
  keeps it between 9:30 AM and 3:55 PM; the program accepts any future time and refuses a close before it.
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
- A News plan with no close time depends on World keeping its settled market account; if World closes it
  first, the owner has to `END` the plan. A News plan with a close time still closes then.
- `END` alone does not hand Phoenix's position authority back; the SDK's `endPlan` sends both, and a
  client that sends only `END` leaves the wallet to delegate back itself.
- The keeper's retry state is in memory and restarts from the chain after a restart.
- Not audited. The Phoenix CPI accounts beyond the program, trader account and market are checked by
  Phoenix itself, and World's account layout is read at fixed offsets.

## What the tests show

`make verify` runs 7 rule tests, 9 program tests against Phoenix's mainnet bytecode, 16 keeper tests and
40 app tests, then writes the 9 on-chain scenarios to `web/public/proof.json` for the app's proof panel.

- A stranger's wallet, with no rights of its own, closes the position once a rule is met.
- A scheduled close exits at its time without a price reading, and is refused before it.
- Before the owner hands over the close right, the same call fails; an order that would add to the
  position is rejected by Phoenix.
- Refused: a stranger opening or ending a plan, closing early, a stale price, the wrong market, a duplicate
  reading, acting after the plan ended, opening while the close right could be moved elsewhere.
- A fake program passed in place of Phoenix is refused. Before this check, it could reuse the plan's
  signature to turn a 100-lot long into a 100-lot short; the test runs that exact attack.
- A plan on a World market that has already settled is refused when it is opened.
- A News exit closes once its World market settles on the chosen result; before that, on the other result,
  or on a split result it is refused, and an account not owned by World's program is refused.
- The backup stop survives the handover and is cancelled by the plan after the close; its rent returns.
- Keeper: retries after RPC or Phoenix errors, re-sends partial fills, closes News plans at their close
  time, and treats an already-closed position as done.
- App: close-time logic (DST, holidays, early closes, after-close / pre-open / unknown report times),
  Phoenix fallback, World account checks, Solflare message signing, and the SDK's bytes and accounts.

## The data

- `scripts/markets.py` writes `web/public/markets.json`, the saved Phoenix stock list the app falls back to.
- `scripts/gaps.py` writes `web/public/gaps.json`: 6,007 stock-nights on 52 markets from Phoenix mark prices.
- `scripts/earnings.py` writes the earnings comparison and the Intel minute; past report dates are in
  `research/past_earnings.json` (Nasdaq's public earnings pages).

## Built with

Phoenix's `rise-public` SDK and test fixtures (Ellipsis Labs), World's on-chain markets, pinocchio,
LiteSVM, Surfpool, Helius RPC, Solflare, lightweight-charts. Everything in this repository was written during the hackathon.

## What's next

- **Users:** Phoenix stock-perp traders who hold through earnings, which come every quarter. They arrive
  through apps that add the toggle (Phoenix, wallets, agents), not through our own app.
- **Revenue:** a small fee per close, shared with whoever sends it, so any keeper is paid to run.
- **Path:** an audit funded by prizes or grants, then a capped mainnet beta once Phoenix allows our program
  as position authority.

**Want in?** Fund the audit, take it to mainnet with us, or plug it into your app. Reach me on
[X @DarshanVG712](https://x.com/DarshanVG712), Telegram @DARSHAN_712 or darshangaikwad712@gmail.com.

## Hackathon submission

- **Track:** Solana Perps & Prediction Markets, main track. Wedge: execution for Phoenix stock perps.
- **Built during the hackathon:** all code in this repository. Third-party code is used as libraries only
  and listed under Built with. Tests load Phoenix's mainnet program from its public `rise-public` SDK,
  checked out beside this repo.
- **Live demo:** [standing-exit.vercel.app](https://standing-exit.vercel.app). Simulation only, as above.
- **Why Solana:** the close is a Solana program calling Phoenix in the same transaction, timed by the
  chain clock and reading World's result from its account. No server is trusted with the timing.

## License

MIT, see [LICENSE](LICENSE).
