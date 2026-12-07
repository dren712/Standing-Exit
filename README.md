# Standing Exit

Scheduled, close-only exits for Phoenix stock perps before earnings.

> Simulation only. Prices, earnings dates and leverage limits are live Phoenix data. The trades run on a
> local copy of mainnet with play funds. Nothing is sent to mainnet and no real trade has been made.

![Standing Exit: out before the bell, while you sleep](docs/screenshots/overview.jpg)

## The problem

Earnings land just after New York's 4 PM closing bell, and the price can jump past a stop-loss in one minute.
On Oct 29 Intel's Phoenix mark price went from $92.37 to $79.20 in one minute after its report, so a stop set
at $87.75 had no price to fill at.

Across 91 past earnings reports on Phoenix stock perps, 35% of earnings nights moved more than the whole
margin at the stock's top Phoenix leverage, against 3% of other nights (`scripts/earnings.py`; a night is
3 PM to 10 AM New York, so it includes the last trading hour and the next open).

![Intel fell 14.3% in one minute after its report; the stop-loss had no price to fill at](docs/screenshots/stop-loss.jpg)

## What it does

The trader schedules their stock perp to close at 3 PM New York time, one hour before the bell. A small
Solana program holds one right: close that one position after that time.

- It cannot open a trade, add to a position or move collateral. The only order it sends is reduce-only.
- A close attempted before the time is refused by the program.
- After the time, any wallet or bot can send the close, so it does not depend on our server.

The cost: when a report goes well, the trader misses the gain too. This is protection, not a prediction.

The program also carries two price rules from earlier in the hackathon (a 3-hour rule and a level rule);
the app's Replay tab shows them on past prices.

## The app

- **Overview:** the problem and the Intel minute.
- **Protect:** pick any of 52 Phoenix stock perps, see its next earnings date, past nights and leverage
  limit, then sign the standing order as a message with Solflare, or try a sample position with no wallet.
- **Mainnet Proof:** the whole run on a local copy of mainnet: create a wallet, register on Phoenix, deposit,
  open AVGO, authorize the close, an early close is refused, a bot closes the position to 0. Without the
  local bridge the tab replays a recorded run (`web/public/fork-run.json`) and says so.
- **Replay:** the rules on past prices for 52 stocks and SOL.

| Protect | Mainnet Proof |
|---|---|
| ![Protect: earnings dates, past nights and the standing order](docs/screenshots/protect.jpg) | ![Mainnet Proof: early close refused, waiting for the close time](docs/screenshots/mainnet-proof.jpg) |

## What is real and what is not

| Real | Not real |
|---|---|
| The Solana program in `program/`, run against Phoenix's mainnet program bytecode (LiteSVM tests, and a Surfpool copy of mainnet fed by Helius RPC) | The funds: play money that exists only on the local copy |
| Prices, earnings dates and leverage limits, read from Phoenix's public API | The program is not deployed to mainnet; Phoenix has no test network |
| Solflare connection, and a message signature verified in the browser | The signature is an off-chain message, not an order; it starts nothing on mainnet |
| The rule code: one crate (`rules/`) is used by the program and, compiled to WebAssembly, by the app | On the local copy, Phoenix's trading permission is switched on by hand (Phoenix approves real traders itself) |

## Check it yourself

```sh
make verify
```

This runs the rule tests, builds the program, runs it against Phoenix's mainnet bytecode, writes
`web/public/proof.json`, and tests and builds the app. It spends nothing.

Needs: Rust with `cargo build-sbf` (platform tools v1.52), the `wasm32-unknown-unknown` target, Node 22,
pnpm, and Phoenix's SDK checked out beside this repo:

```sh
git clone https://github.com/Ellipsis-Labs/rise-public ../rise-public
```

Run the app: `cd web && pnpm install && pnpm dev`.

## What the tests show

- A stranger's wallet, with no rights of its own, closes the position once a rule is met.
- A scheduled close exits at its time without a price reading, and is refused before it.
- Before the owner hands over the close right, the same call fails.
- An order that would add to the position is rejected by Phoenix.
- Refused: a stranger opening or ending a plan, closing early, a stale price, the wrong market, a duplicate
  reading, acting after the plan ended, opening while the close right could be moved elsewhere.
- The backup stop survives the handover and is cancelled by the plan after the close; its rent returns to the owner.

## The data

- `scripts/gaps.py` writes `web/public/gaps.json`: 6,007 stock-nights on 52 markets from Phoenix mark prices.
- `scripts/earnings.py` writes the earnings comparison and the Intel minute. Report dates are in
  `research/past_earnings.json` (Nasdaq's public earnings pages).
- These are past figures on a small sample, not a forecast.

## Layout

- `rules/`: the rules, pure Rust, no dependencies.
- `program/`: the Solana program (pinocchio) and its tests against Phoenix.
- `rules-wasm/`: the rules compiled for the browser.
- `web/`: the practice app (Vite, TypeScript).
- `forklab/`, `scripts/fork_demo.py`: the driver and local bridge for the mainnet-copy run.
- `research/`, `scripts/`: the replay and data scripts.

## Built with

Phoenix's `rise-public` SDK and test fixtures (Ellipsis Labs), pinocchio, LiteSVM, Surfpool, Helius RPC,
Solflare, lightweight-charts.
Everything in this repository was written during the hackathon.
