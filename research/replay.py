"""Replay of the two Standing Exit rules on Phoenix SOL 15-minute candles (read-only API).
No claim of edge: this measures what the rules did, including when they were worse."""
import json, statistics as st, sys, time, urllib.request

API = "https://perp-api.phoenix.trade/v1/candles_v2/SOL?timeframe=15m&from={}&to={}"
FEE = 0.00035          # taker fee per side
BACKUP = 0.009         # backup stop distance beyond the level
LOOKBACK, TIME_N, HORIZON = 12, 12, 96

def fetch(days):
    now = int(time.time()); bars = {}
    for d in range(days):
        a, b = (now - (d + 1) * 86400) * 1000, (now - d * 86400) * 1000
        req = urllib.request.Request(API.format(a, b), headers={"User-Agent": "standing-exit-research"})
        for bar in json.load(urllib.request.urlopen(req, timeout=30))["bars"]:
            if bar.get("isFinal"): bars[bar["time"]] = bar
    return [bars[t] for t in sorted(bars)]

def run(bars, i, use_level_close, use_time):
    entry = bars[i]["markClose"]
    level = min(b["markLow"] for b in bars[i - LOOKBACK + 1:i + 1])
    if level >= entry: return None
    backup = level * (1 - BACKUP)
    for k in range(1, HORIZON + 1):
        b = bars[i + k]
        if use_level_close:
            if b["markLow"] <= backup: return backup / entry - 1 - 2 * FEE, "backup", k
            if b["markClose"] < level: return b["markClose"] / entry - 1 - 2 * FEE, "level", k
        elif b["markLow"] <= level: return level / entry - 1 - 2 * FEE, "touch", k
        if use_time and k == TIME_N and b["markClose"] <= entry * (1 + 2 * FEE):
            return b["markClose"] / entry - 1 - 2 * FEE, "time", k
    return bars[i + HORIZON]["markClose"] / entry - 1 - 2 * FEE, "horizon", HORIZON

def summarise(name, rs):
    p = [r[0] for r in rs]; by = {}
    for r in rs: by[r[1]] = by.get(r[1], 0) + 1
    return {"plan": name, "trades": len(p), "mean_pct": round(100 * st.mean(p), 4),
            "median_pct": round(100 * st.median(p), 4), "worst_pct": round(100 * min(p), 3),
            "stdev_pct": round(100 * st.pstdev(p), 3), "ended_by": by}

def main():
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    bars = fetch(days)
    if len(sys.argv) > 2 and sys.argv[2] == "short":   # a short is a long on the reciprocal price
        bars = [{"markClose": 1 / b["markClose"], "markLow": 1 / b["markHigh"], "time": b["time"]} for b in bars]
    idx = range(LOOKBACK, len(bars) - HORIZON, 4)   # one entry per hour
    plans = {"touch stop only": (False, False), "level rule": (True, False),
             "time rule + touch stop": (False, True), "both rules": (True, True)}
    out = {"bars": len(bars), "first": bars[0]["time"], "last": bars[-1]["time"], "plans": []}
    res = {}
    for name, (lv, tm) in plans.items():
        res[name] = {i: r for i in idx if (r := run(bars, i, lv, tm))}
        out["plans"].append(summarise(name, list(res[name].values())))
    t, l = res["touch stop only"], res["level rule"]
    hit = [i for i in t if t[i][1] == "touch"]
    out["level_vs_touch_when_touched"] = {
        "touched": len(hit), "level_better": sum(l[i][0] > t[i][0] for i in hit),
        "level_worse": sum(l[i][0] < t[i][0] for i in hit),
        "kept_open_to_horizon": sum(l[i][1] == "horizon" for i in hit),
        "mean_diff_pct": round(100 * st.mean(l[i][0] - t[i][0] for i in hit), 4)}
    tm = res["time rule + touch stop"]
    alive = [i for i in tm if tm[i][2] >= TIME_N]
    out["time_rule"] = {"alive_at_3h": len(alive), "closed_by_time": sum(tm[i][1] == "time" for i in alive)}
    print(json.dumps(out, indent=1))

main()
