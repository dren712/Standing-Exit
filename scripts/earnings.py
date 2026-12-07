"""Earnings nights against other nights on Phoenix stock perps, at each market's real leverage limit.

A report's night is the one that starts at 15:00 ET on the report date (gaps.json). Report dates are in
research/past_earnings.json (Nasdaq's public earnings pages). Also saves one report minute by minute.
Read-only public Phoenix data. Writes web/public/earnings_nights.json and web/public/earnings_minute.json.
"""
import datetime as dt, json, os, statistics, urllib.request

API = "https://perp-api.phoenix.trade"
ROOT = os.path.join(os.path.dirname(__file__), "..")
# Times are UTC. 19:00 UTC was 15:00 in New York that day, the time a standing exit closes.
EXAMPLE = {"symbol": "INTC", "date": "2026-10-29", "exit": "19:00", "from": "19:30", "to": "21:00"}


def get(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "standing-exit"})
    return json.loads(urllib.request.urlopen(req, timeout=30).read())


def share(rows, test):
    return round(sum(1 for r in rows if test(r)) / len(rows), 4)


def nights():
    past = json.load(open(os.path.join(ROOT, "research", "past_earnings.json")))
    gaps = json.load(open(os.path.join(ROOT, "web", "public", "gaps.json")))["markets"]
    lev = {m["symbol"]: m["leverageTiers"][0]["maxLeverage"] for m in get("/v1/exchange/snapshot")["markets"]}
    ev, other = [], []
    for m in gaps:
        dates = set(past.get(m["symbol"], []))
        for start, _end, move in m["moves"]:
            (ev if start in dates else other).append((m["symbol"], start, move, lev[m["symbol"]]))
    full = lambda r: abs(r[2]) >= 1 / r[3]
    return {
        "source": "Report dates from Nasdaq's public earnings-surprise pages; moves from Phoenix 1-hour mark prices, 15:00 ET on the report date to 10:00 ET the next trading day; leverage limits from Phoenix's market list",
        "reports": len(ev),
        "stocks": len({r[0] for r in ev}),
        "medianEarnings": round(statistics.median(abs(r[2]) for r in ev), 4),
        "medianOther": round(statistics.median(abs(r[2]) for r in other), 4),
        "share5Earnings": share(ev, lambda r: abs(r[2]) >= 0.05),
        "share5Other": share(other, lambda r: abs(r[2]) >= 0.05),
        "share10Earnings": share(ev, lambda r: abs(r[2]) >= 0.10),
        "fullMarginEarnings": share(ev, full),
        "fullMarginOther": share(other, full),
        "longWipedEarnings": share(ev, lambda r: r[2] <= -1 / r[3]),
        "shortWipedEarnings": share(ev, lambda r: r[2] >= 1 / r[3]),
        "halfMarginEarnings": share(ev, lambda r: abs(r[2]) >= 0.5 / r[3]),
        "list": sorted([[s, d, m, l] for s, d, m, l in ev], key=lambda r: r[1]),
    }


def minute():
    e = EXAMPLE
    ms = lambda hm: int(dt.datetime.fromisoformat(f"{e['date']}T{hm}:00+00:00").timestamp() * 1000)
    bars = get(f"/v1/candles_v2/{e['symbol']}?timeframe=1m&from={ms(e['from'])}&to={ms(e['to'])}")["bars"]
    rows = [[b["time"] // 1000, b["markOpen"], b["markClose"]] for b in sorted(bars, key=lambda b: b["time"])]
    drop = min(rows, key=lambda r: r[2] / r[1])
    at_exit = get(f"/v1/candles_v2/{e['symbol']}?timeframe=1m&from={ms(e['exit'])}&to={ms(e['exit']) + 60000}")["bars"][0]
    return {"symbol": e["symbol"], "date": e["date"], "source": "Phoenix 1-minute mark prices", "bars": rows,
            "exitAt": ms(e["exit"]) // 1000, "exitPrice": at_exit["markOpen"],
            "jumpAt": drop[0], "jumpFrom": drop[1], "jumpTo": drop[2], "jump": round(drop[2] / drop[1] - 1, 4)}


if __name__ == "__main__":
    n, m = nights(), minute()
    json.dump(n, open(os.path.join(ROOT, "web", "public", "earnings_nights.json"), "w"))
    json.dump(m, open(os.path.join(ROOT, "web", "public", "earnings_minute.json"), "w"))
    print({k: v for k, v in n.items() if k != "list"})
    print({k: v for k, v in m.items() if k != "bars"}, len(m["bars"]))
