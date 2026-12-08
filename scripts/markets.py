"""Saves Phoenix's stock-perp list (names, earnings dates, top leverage) to web/public/markets.json.

The app reads the live list from Phoenix's public API and falls back to this copy when the API is busy
(it answers 429 to bursts), so the Overview figures and Protect still load. Read-only public data.
"""
import datetime as dt, json, os, urllib.request

API = "https://perp-api.phoenix.trade/v1/exchange/snapshot"
OUT = os.path.join(os.path.dirname(__file__), "..", "web", "public", "markets.json")

body = json.load(urllib.request.urlopen(API, timeout=30))
markets = [
    {
        "symbol": m["symbol"],
        "leverageTiers": (m.get("leverageTiers") or [])[:1],
        "metadata": {k: m["metadata"].get(k) for k in ("assetClass", "name", "earningsDatesV2")},
    }
    for m in body["markets"]
    if (m.get("metadata") or {}).get("assetClass") == "equities"
]
saved = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
with open(OUT, "w") as f:
    json.dump({"saved": saved, "markets": markets}, f, separators=(",", ":"))
print(f"{len(markets)} stock perps -> {OUT}")
