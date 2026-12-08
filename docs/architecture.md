# Standing Exit: architecture

Standing Exit lets a Phoenix stock-perp trader sign once and leave a **close-only** exit
standing on their position. A small Solana program (the *plan program*) becomes the
position authority of the trader's Phoenix account. It can do exactly one thing with that
authority: send one reduce-only market order that closes the position, and only after the
time the trader chose (Time / Earnings / Weekend exits) or after an official World binary
market the trader chose has settled on the result they picked (News exit). Anyone may
send that close; a keeper bot normally does.

Everything here runs on a **local copy of Solana mainnet** (Surfpool): Phoenix's real
mainnet program and accounts, play money only. Nothing is deployed to mainnet or devnet.

## Components

| Component | Where | What it does | Trusted for |
|---|---|---|---|
| Plan program | `program/` (Rust, pinocchio) | Holds one plan per Phoenix trader account, checks the exit rule, signs the reduce-only close as Phoenix position authority | Everything in "What the program guarantees" |
| Phoenix (Eternal) | mainnet program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`, called by CPI | Holds the position, enforces `ReduceOnly`, delegation, swap lock | Position accounting, order matching |
| World | mainnet program `prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM`, authority `DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg` | Settles binary markets; the plan program reads the settled result from the market account | The result itself |
| Rules | `rules/` (Rust, also built to WASM for the page) | Pure rule maths: time rule, level rule, scheduled close, 0.5% close bound | Same code on chain and in the browser |
| Keeper | `scripts/keeper.py` | Scans all plan accounts, sends the close when one is due, retries | Liveness only (no rights over any position) |
| forklab | `forklab/` (Rust CLI) | Builds and sends Phoenix + plan transactions on the local copy | Demo driver only |
| Bridge | `scripts/fork_demo.py` (:8787) | Local HTTP API for the page's "run it on a copy of mainnet" panel; makes play wallets, drives forklab, runs the keeper | Demo only, binds 127.0.0.1 |
| Fork helpers | `scripts/fork_up.sh`, `scripts/refresh.py`, `scripts/patch_caps.py` | Bring the copy up, keep Phoenix market accounts fresh, enable play traders | Demo only, cheatcodes |
| App + SDK | `web/`, `web/src/sdk/` (Vanilla TS) | Builds the start/end/close instructions, shows plans | Building transactions the wallet then signs |

## On-chain accounts

**Plan** (owned by the plan program, 232 bytes, PDA `["plan", trader_account]`). One per
Phoenix trader account, so one plan per position account; opening a second fails because
the PDA already exists.

| Offset | Field | Notes |
|---|---|---|
| 0 | `owner` | Phoenix trader account authority (the wallet) at open |
| 32 | `trader_account` | Phoenix trader account (Phoenix PDA `["trader", wallet, [pda_index, subaccount_index]]`) |
| 64 | `orderbook` | Phoenix market the plan closes on |
| 96 | `entry_ticks`, `level_ticks`, `start_ts`, `period_secs`, `asset_id` | Rule inputs |
| 136 | `buckets[3]`, `reading_period`, `time_periods` | Price readings for the time/level rules |
| 168 | `status` | 1 ACTIVE, 2 TRIGGERED (rule met, close not complete), 3 CLOSED |
| 169 | `long`, `time_done`, `reason`, `reading_judged`, `bump`, `news_on` | `reason`: 1 time, 2 level, 3 scheduled, 4 news. `news_on`: 0 off, 1 YES, 2 NO |
| 176 | `closed_ts`, `closed_ticks`, `close_at_ts` | `close_at_ts` 0 = no scheduled close |
| 200 | `news_market` | World market for the News exit |

**Phoenix trader account** (owned by Phoenix). The plan program only reads it:
`authority` (wallet), position in lots for the plan's asset, and the
`disable_position_authority_swap` preference bit. Its `position_authority` is set to the
plan PDA by Phoenix `DelegateTrader`, signed by the wallet.

**World market** (owned by World, at least 320 bytes). Read at fixed offsets: discriminator
`[219,190,213,55,0,227,198,154]` (0..8), authority (8..40), settlement slot (176, u64, 0 =
open), YES redemption bps (184, u16: 10000 = YES, 0 = NO, anything else = split).

## Instructions

Data byte 0 is the instruction. "Anyone" means any signer can pay for it; the program, not
the caller, decides whether it does anything.

| # | Name | Who | Accounts | Effect |
|---|---|---|---|---|
| 0 | `OPEN` | owner | owner (signer), plan, trader_account, asset_map, orderbook, system, [World market] | Creates the plan. Requires: signer is the trader account's wallet, a nonzero position on that market, the swap lock on, fresh Phoenix price, valid settings, a scheduled time in the future, and for News an unsettled World market (any result, including split, is refused) |
| 1 | `RECORD` | anyone | plan, asset_map | Stores Phoenix's mark price for the current 10-second slice of the 30 seconds after a period ends (time and level rules) |
| 2 | `ACT` | anyone | plan, Phoenix program, log authority, global config, trader_account, asset_map, orderbook, spline, global trader index.., active trader buffer.. | If a rule is met (or the scheduled time passed), sends one reduce-only market order for the whole position at a 0.5% bound, signed by the plan. Flat or flipped position: marks CLOSED without trading. Partial fill: stays TRIGGERED, can be sent again |
| 3 | `END` | owner | owner (signer), plan | Deletes the plan and returns its rent to the owner. The app puts a wallet-signed Phoenix `DelegateTrader` back to the wallet first, in the same transaction |
| 4 | `TIDY` | anyone | plan, Phoenix program, log, config, owner, trader_account, stop, system | After CLOSED, cancels the owner's Phoenix backup stop so it cannot fire on a later position; rent to owner |
| 5 | `NEWS` | anyone | plan, World market | If the stored World market settled on the chosen result, marks the plan TRIGGERED (reason 4). The close itself is `ACT`, normally in the same transaction |

## Trust model

### What the program guarantees

- **Close-only.** The only order the plan ever signs is Phoenix `PlaceMarketOrder` with
  `OrderFlags::ReduceOnly`, side opposite the stored position, size = current position,
  price bound = Phoenix mark +/- 0.5%. Nothing about the order comes from the caller.
- **Signs only for Phoenix.** `ACT` and `TIDY` refuse (`NotPhoenix`) unless the program
  account passed is Phoenix's canonical id. Before this check, any program passed in that
  slot received the plan's signature and could reuse it on Phoenix; see the report.
- **No early close.** `ACT` re-evaluates the rule from the chain clock and Phoenix's price;
  before the time or the World result, it refuses (`RuleNotMet`).
- **Right market, right position.** The trader account and orderbook must be the stored
  ones; Phoenix accounts must be owned by Phoenix; the plan address must be the PDA for that
  trader account; the price must be at most 25 slots old.
- **World result is World's.** The market must be the stored one, owned by World's
  program, carry World's discriminator and authority, be settled, and match the chosen
  YES/NO. A split (voided) result never closes.
- **Owner-only control.** Only the trader account's wallet can open or end a plan. Only the
  wallet can move position authority (Phoenix `DelegateTrader`). The swap lock stops the
  plan's authority from being used for `SwapNative` on the trader's collateral.
- **Rent goes back to the owner** on `END` and `TIDY`.

### What the program does not guarantee

- **That anyone sends the close.** If nobody sends `ACT`, nothing happens; the position stays
  open with Phoenix's normal margin and liquidation rules.
- **A full fill.** The 0.5% bound protects the trader from a bad price; in a thin book the
  order may fill partly. The plan stays TRIGGERED and the rest can be sent again.
- **Ending a plan restores authority.** `END` itself does not call Phoenix. If a client sends
  `END` without the `DelegateTrader` back to the wallet, the plan account is gone but Phoenix
  still names the plan PDA as position authority; the wallet can delegate back at any time.
- **World keeps the market account.** If World ever closed a market account before the close
  was sent, `NEWS` cannot read the result (`NotWorld`). A News plan with a scheduled time as
  well closes at that time regardless (tested). Today World keeps settled markets: on
  2026-12-07 mainnet had 5,173 World Up/Down markets, 223 settled, the oldest settled at
  slot 428,672,422 (about 50 million slots earlier).

### What the keeper and app do

- **Keeper** (`scripts/keeper.py`): liveness. It finds plans with `getProgramAccounts`
  (data size 232), decides which are due from the chain clock and World account, and sends
  the close through forklab. Its wallet has no rights over any position; a wrong or early
  send is refused on chain and costs only the fee. It retries: early refusals for 120 s
  (clock lag), any other failure or partial fill with a growing pause up to 12 tries.
  Lasting refusals (wrong market, not Phoenix, not World, etc.) stop at once. `NotActive`
  means another caller already closed it. A News plan past its own scheduled time gets the
  plain close. Tries are kept in memory; after a restart it rediscovers every plan from
  chain. It does not send `RECORD` yet, so time/level rule plans need another caller for
  readings.
- **App/SDK**: builds the transactions. Start = Phoenix swap lock + `OPEN` + `DelegateTrader`
  to the plan, one transaction, one signature. End = `DelegateTrader` back to the wallet +
  `END`. The wallet sees and signs every instruction.

## Sequences

### Start plan, then scheduled close (Time / Earnings / Weekend exit)

```mermaid
sequenceDiagram
    actor W as Trader wallet
    participant A as App / SDK
    participant P as Plan program
    participant X as Phoenix
    participant K as Keeper
    W->>A: choose exit time
    A->>W: tx: swap lock + OPEN + DelegateTrader(plan PDA)
    W->>X: UpdateTraderPreferenceBits (swap lock on)
    W->>P: OPEN(period, close_at)
    P->>X: read trader account, asset map (owner = Phoenix)
    P-->>P: checks: wallet signed, position, swap lock, fresh price, close_at in future
    P-->>P: create plan PDA ["plan", trader_account], status ACTIVE
    W->>X: DelegateTrader(position authority = plan PDA)
    loop every 3 s
        K->>P: getProgramAccounts(size 232)
        K-->>K: due if close_at <= chain time
    end
    K->>P: ACT (anyone may send)
    P-->>P: program id == Phoenix? rule met by chain clock?
    P->>X: CPI PlaceMarketOrder ReduceOnly, whole size, mark +/- 0.5%, signed by plan
    X-->>P: filled
    P-->>P: position flat: status CLOSED, reason 3
    Note over K,P: Early ACT: RuleNotMet. Partial fill: stays TRIGGERED, keeper sends again.
```

### News exit close (World market)

```mermaid
sequenceDiagram
    actor W as Trader wallet
    participant P as Plan program
    participant Wd as World market account
    participant X as Phoenix
    participant K as Keeper
    W->>P: OPEN(..., market, want YES/NO) + DelegateTrader
    P->>Wd: owner = World, discriminator, authority, not settled (any result)
    P-->>P: plan ACTIVE, news_on, news_market stored
    Note over Wd: World settles the market on mainnet
    K->>Wd: getAccountInfo: settlement slot != 0 → due
    K->>P: tx: NEWS + ACT
    P->>Wd: same account? owner/discriminator/authority? settled to the chosen result?
    alt chosen result
        P-->>P: TRIGGERED, reason 4
        P->>X: CPI reduce-only close, signed by plan
        P-->>P: CLOSED
    else other result or split
        P-->>K: RuleNotMet, nothing changes; keeper marks "left open"
    end
    Note over K,P: If the plan also has close_at, after that time the keeper sends plain ACT,<br/>which closes even if the World account is gone.
```

### End plan (owner takes control back)

```mermaid
sequenceDiagram
    actor W as Trader wallet
    participant X as Phoenix
    participant P as Plan program
    W->>X: DelegateTrader(position authority = wallet), wallet-signed
    W->>P: END (owner signer)
    P-->>P: signer == stored owner
    P-->>W: plan lamports returned, account closed
    Note over W,X: Both in one transaction from the SDK (endPlan). After a close,<br/>TIDY (anyone) cancels the owner's backup stop.
```

## Failure modes

| What fails | What happens | Who can fix it |
|---|---|---|
| Keeper down | No close is sent; position stays open under normal Phoenix rules. Plan stays valid; any wallet (or a restarted keeper) can send `ACT` later | Anyone |
| Keeper sends early / twice / for the wrong plan | Refused on chain (`RuleNotMet`, `NotActive`, `WrongMarket`); fee only | Nobody needs to |
| Caller passes a fake Phoenix program | Refused (`NotPhoenix`). Before the fix it flipped a long into a short (see report) | Fixed |
| Phoenix price older than 25 slots | `StalePrice`; keeper retries with backoff | Phoenix oracle / retry |
| Thin book, partial fill | Plan stays TRIGGERED; keeper sends again | Keeper |
| Phoenix rejects the order (e.g. market paused, Phoenix error) | Transaction fails, nothing changes; keeper retries up to 12 times then reports | Keeper / owner |
| World settles on the other result or split | `RuleNotMet`, position left open as the trader asked | Owner can `END` |
| World market account closed before the close | `NEWS` refused (`NotWorld`); a News plan with a scheduled time closes then; otherwise owner must `END` | Owner |
| Owner sends `END` without delegating back | Plan gone; Phoenix still names the PDA as position authority. Nobody can sign for it (no plan account, program refuses); wallet delegates back | Owner |
| Position changed after open (added, flipped, closed by hand) | `ACT` closes whatever position is there on the same side; flat or flipped is marked CLOSED with no trade | n/a |
| Fork only: stale copied order books | Close bound finds no liquidity; `refresh.py` copies asset map, order book, spline from mainnet every 3 s | Fork helpers |

## Running the mainnet copy

`make fork-up` (or `MAINNET_RPC=<read-only RPC> scripts/fork_up.sh`) brings it all up from
a clean machine, with nothing from the owner's machine:

1. starts Surfpool on 127.0.0.1:8997 reading from `MAINNET_RPC` (Helius recommended; the
   public RPC works but rate-limits);
2. downloads Phoenix's exchange description (`/v1/view/exchange`) to `FORKLAB_DIR/exchange.json`;
3. creates throwaway keypairs in `FORKLAB_DIR` (default `~/forklab`, outside the repo):
   payer, stranger, keeper, and a fresh program id, and airdrops fork SOL;
4. deploys `program/target/deploy/standing_exit.so` (Surfpool caches programs, so each copy
   uses a fresh id, passed on as `PLAN_PROGRAM`);
5. starts `scripts/refresh.py` and the bridge `scripts/fork_demo.py` on :8787.

Each bridge run makes a new play wallet, funds it with fork SOL and fork USDC
(`surfnet_setTokenAccount`), registers it on Phoenix, and switches its trading permissions
on with `scripts/patch_caps.py` (a cheatcode: on mainnet Phoenix approves traders itself).

Program ids: the program declares `2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ` (tests,
forklab and keeper default). The recorded run in `web/public/` and the SDK default use
`ARw9MSG1rv1qdt6BZbCWnEpNTNRoneuJzn1kuikqiamk`, the id that copy was deployed at. A new
copy gets its own id from `fork_up.sh`. None of these is a mainnet deployment.

Checked on 2026-12-08 (IST) with the public mainnet RPC (no Helius key): bring-up,
deploy, register, deposit, open, plan and the stranger's early close (refused, `0x6d`) all
worked. The keeper closed a SOL plan at its time. The AVGO close at 16:5x ET (after the US
session) failed inside Phoenix (`SBF program panicked` in Phoenix's quantities maths) and
left the plan open; cause not found. Recorded runs in `web/public/` were made by the owner
during other hours.

## Path to mainnet

What already holds: the plan only signs reduce-only closes for Phoenix, the rule is
re-checked on chain, the keeper is untrusted, and the owner can always take control back.

What has to happen first, in order:

1. **Audit** the plan program, especially the Phoenix CPI account list, the `END` path and
   the World layout reading. The program-substitution bug in this review shows why.
2. **Phoenix's agreement on delegation.** Phoenix position authority delegation and the
   swap-lock bit are Phoenix features; confirm with Phoenix that a third-party program as
   position authority is supported, which instructions it can sign, and that `ReduceOnly`
   cannot grow a position across the margin and ADL edge cases.
3. **World's agreement on the layout.** The offsets of the World market account are read
   by hand. Get a written layout (or a CPI/view) and a commitment that settled market
   accounts are not closed, or require a scheduled time on every News plan as a backstop.
4. **Make `END` restore authority.** Have `END` itself require (or CPI) the delegation back,
   so no client can leave a dangling PDA authority.
5. **Keeper on real infrastructure.** Run more than one keeper (anyone can), with durable
   retry state, alerts on `gave_up`, priority fees, and `RECORD` for time/level rules.
   Remove `requestAirdrop` and the fork-only cheatcodes.
6. **Upgrade authority** for the program held by a multisig, then frozen once stable.
7. **Launch small.** Stock-perp open interest on Phoenix is about $6.7M today, and World has
   no stock or earnings markets yet; News exits only work on World markets that exist.
