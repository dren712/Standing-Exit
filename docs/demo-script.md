# Demo video script (about 2 minutes 30 seconds)

Screen recording of the app on this machine, with the mainnet-copy panel visible. Everything shown is practice or a
private copy of mainnet with play money; the banner stays visible and the voice-over says so at the start and the end.

| Time | On screen | Say |
|---|---|---|
| 0:00 | First screen: banner, headline | "This is Standing Exit. It gets your Phoenix stock perp out before earnings or the weekend, automatically, while you sleep. Everything here is practice or a private copy of mainnet with play money." |
| 0:12 | Stock section, AVGO selected | "Phoenix stock perps trade around the clock, but the stock market doesn't. Earnings land after the close, and a stop-loss fills after the jump." |
| 0:25 | Pick INTC, then back to AVGO; the overnight table | "Across 91 past earnings reports on Phoenix's stock perps, 35% of earnings nights moved more than the whole margin at the stock's top leverage, against 3% of other nights. On October 29 Intel fell 14% in one minute after its report, so a stop-loss had no price to fill at." |
| 0:40 | "Before earnings" line: Broadcom, Dec 9, 3:00pm New York time | "Phoenix publishes each stock's earnings date. Broadcom reports on December 9th after the close, so the plan closes at 3pm that day." |
| 0:50 | Point at "rise missed" rows | "It closes win or lose. It takes out the falls and the rises. It's protection, not a prediction, and we show both." |
| 1:00 | Mainnet-copy panel: create wallet, register, deposit, open AVGO | "Here it is on a copy of Solana mainnet running Phoenix's real program and live AVGO market. Play money only. I open a long Broadcom perp." |
| 1:20 | Start the plan: close in 45 seconds | "One signature starts the plan. For the demo it closes in 45 seconds instead of on report day." |
| 1:28 | Stranger sends the close early: refused | "A stranger's wallet tries to close it early. Our program refuses." |
| 1:40 | After the countdown: stranger sends it again, closed, 0 lots | "Once the time comes, the same stranger closes it. Anyone can. It's a reduce-only order, signed by our program, and the position is now zero." |
| 1:55 | Proof section: refusals and compute units | "The program can only reduce the position. It cannot open trades or move money. It refuses early closes, stale prices, the wrong market, and strangers changing your plan. A close costs about 60,000 compute units, so anyone can afford to send it. That's why this belongs on Solana." |
| 2:15 | "What is real / what is not" | "Real: Phoenix's program and prices, our program, the rule code. Not real: the money, and Phoenix trading permission, which we switched on by hand on the copy. Nothing is on mainnet yet." |
| 2:28 | Headline again | "Standing Exit. Set it once, and it carries itself out." |

## Before recording

- Start the mainnet copy (surfpool on 8999), `SYMBOLS=AVGO python3 ~/forklab/refresh.py 3`, and `make fork-demo`
  with `PLAN_PROGRAM` set, so the mainnet-copy panel appears.
- Run `make verify` once so the proof section is current.
- Use a clean browser profile so no old practice plans show.
- Replace the name in the first and last lines once it is chosen.
