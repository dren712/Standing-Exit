# Demo video script (2 minutes 45 seconds)

One take of the app, founder's voice. Record the local build with the mainnet-copy bridge running so the steps run
live; if the bridge fails, the hosted page's "Play recorded run" shows the same run and says it is a recording.
The simulation banner stays on screen. Say "local copy of mainnet, play money" at the start and the end.

| Time | Shot | Say |
|---|---|---|
| 0:00 | Overview: scroll to "Same night, three traders" (INTC chart, three results) | "October 29, 4:01 PM in New York: 5 AM in Seoul. Intel's Phoenix price fell 14% in one minute. Three traders, same $10,000 long. The one who held was liquidated. The one with a stop lost the margin: the first price after the stop was 10% lower. The one with a Standing Exit closed at 3 PM, an hour before the bell, and kept all $1,000. They were asleep." |
| 0:20 | Scroll up to the hero, simulation banner visible | "This is Standing Exit. You hand one narrow right to a program, closing your position and nothing else, without giving up your account. Your Phoenix stock perp then closes before the bell, on the clock or when a World market settles. Everything you'll see runs on a local copy of mainnet with play money." |
| 0:30 | The three figures | "Across 91 reports on Phoenix, an earnings night moves 4 times a normal night: 7% against 1.7%." |
| 0:34 | Scroll through "One engine · four exits" | "One close-only program, four ways out: before earnings, before the weekend, when a World market settles, or as a toggle inside any perps app. Mainnet copy today, mainnet next." |
| 0:44 | Scroll to "Who decides the close" table | "Other tools hold a pre-signed order and a server picks the time. Here the program checks the clock or World's account itself, and can only send a reduce-only close." |
| 0:55 | Protect: click AVGO in the earnings strip; close line shows Dec 9, 3:00 PM New York | "Protect lists all 52 Phoenix stock perps with their earnings dates. Broadcom reports December 9 after the close, so the Time exit closes at 3 PM that day. One signature with Solflare." |
| 1:10 | Protect: switch to News exit, open the World market picker | "Or a News exit: pick a World yes/no market and the result you fear. World has no earnings questions yet, so the demo uses its SOL 5-minute Up or Down market." |
| 1:22 | Mainnet copy: wallet, register, deposit, open AVGO long (steps 1 to 4) | "This is Phoenix's real mainnet program and AVGO market, copied locally. I open a Broadcom long and give the plan its one right: close this position. For the demo the close is 45 seconds away." |
| 1:40 | Step 6: stranger sends the close early, "refused on-chain" | "A stranger's wallet sends the close early. The program refuses it. That refusal is on-chain, not a check in our server." |
| 1:52 | Step 7: bell, keeper closes, position 0 lots | "At the bell our keeper sends the close and the position goes to zero. The program pays nobody, so if our keeper is down, any wallet can send the same close." |
| 2:05 | News exit card: two traders, World market settles, only the matching one closes | "The News exit on a real World market: two traders, opposite sides. World settles it on mainnet, we copy the settled account in, and only the trader whose result came up gets closed. The other is refused." |
| 2:25 | Proof panel: refusals and compute units; terminal `make verify` OK | "The tests run against Phoenix's mainnet bytecode: early calls, strangers, stale prices, wrong markets, non-World accounts, even a fake Phoenix program trying to reuse the plan's signature, are all refused. A close is about 60,000 compute units, so anyone can afford to send it." |
| 2:38 | Overview hero | "Real: Phoenix's program and data, World's market accounts, our program. Not real: the money; nothing is on mainnet yet. Standing Exit: sign once, then sleep." |

## Shot list

1. "Same night, three traders" INTC panel, dark theme, 1440 px wide; hold on the three results.
2. Overview hero with the banner, then the three figures (slow scroll, one pass).
3. "One engine · four exits" cards, one slow pass (Weekend week bar and the Concept mock visible).
4. "Who decides the close" table, held for 4 seconds.
5. Protect, AVGO selected, close line in frame.
6. Protect, News exit tab, World picker open.
7. Mainnet copy steps 1 to 4 (cut the waits).
8. Step 6 refusal, zoomed on the red "refused" line.
9. Step 7 close to 0 lots (keep the bell moment uncut).
10. News exit card result.
11. Proof panel, then terminal with `verify OK: 9 scenarios passed`.
12. Optional 3-second cut: light theme toggle on Overview.

## Before recording

- Start the mainnet copy with `make fork-up` (Surfpool on 8997, bridge on 8787; set `MAINNET_RPC` to the Helius URL), so the mainnet-copy panel runs live.
- Don't record the live close around 5 PM New York: Phoenix refused AVGO orders on the copy just after 5 PM (and one close failed at 4:50 PM). Closes at 2 PM, 4:59 PM and 2 AM New York worked.
- Run `make verify` once so the proof section is current and the terminal shot is real.
- Use a clean browser profile so no old practice plans show.
- Check AVGO's earnings date in Protect on the day; if Phoenix has moved it, say the date on screen.
