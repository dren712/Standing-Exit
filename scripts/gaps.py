"""Measures how much Phoenix stock perps move while the US cash market is shut.

For every equity market and every trading day: the mark price at 15:00 ET
(start of the last cash-session hour, when a scheduled close would run) against
the mark at 10:00 ET on the next trading day. Read-only public Phoenix data.
Writes web/public/gaps.json.
"""
import datetime as dt, json, os, sys, time, urllib.request
from zoneinfo import ZoneInfo

API = "https://perp-api.phoenix.trade"
ET = ZoneInfo("America/New_York")
DAY = 86_400_000
OUT = os.path.join(os.path.dirname(__file__), "..", "web", "public", "gaps.json")

def get(path):
    for attempt in range(4):
        try:
            return json.load(urllib.request.urlopen(API + path, timeout=30))
        except Exception:
            time.sleep(1 + attempt)
    raise RuntimeError(path)

def hourly(symbol, days):
    now = int(time.time() * 1000)
    bars = {}
    for start in range(days, 0, -29):
        frm, to = now - start * DAY, now - max(start - 29, 0) * DAY
        for b in get(f"/v1/candles_v2/{symbol}?timeframe=1h&from={frm}&to={to}")["bars"]:
            if b["isFinal"]:
                bars[b["time"] // 1000] = b["markOpen"]
        time.sleep(0.15)
    return bars

def gaps(bars):
    """(day, close-time mark, next-open mark) for each trading day with both prices."""
    by_et = {dt.datetime.fromtimestamp(t, ET).replace(tzinfo=None): p for t, p in bars.items()}
    days = sorted({k.date() for k in by_et if k.weekday() < 5})
    out = []
    for d, nxt in zip(days, days[1:]):
        a = by_et.get(dt.datetime.combine(d, dt.time(15)))
        b = by_et.get(dt.datetime.combine(nxt, dt.time(10)))
        if a and b:
            out.append((d.isoformat(), nxt.isoformat(), a, b))
    return out

def main(days=180):
    snap = get("/v1/exchange/snapshot")
    stocks = [m for m in snap["markets"] if (m.get("metadata") or {}).get("assetClass") == "equities"]
    result = []
    for m in stocks:
        sym = m["symbol"]
        g = gaps(hourly(sym, days))
        if not g:
            continue
        moves = [(b / a - 1, d, n) for d, n, a, b in g]
        meta = m["metadata"]
        result.append({
            "symbol": sym,
            "name": meta.get("name"),
            "earnings": meta.get("earningsDatesV2") or [],
            "nights": len(moves),
            "moves": [[d, n, round(r, 5)] for r, d, n in moves],
        })
        print(sym, len(moves), "worst", round(min(r for r, _, _ in moves) * 100, 2), flush=True)
    json.dump({"generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
               "method": "mark at 15:00 ET vs next trading day 10:00 ET, Phoenix 1h mark candles",
               "markets": result}, open(OUT, "w"))

if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 180)
