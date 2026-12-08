"""Fork only: keeps Phoenix's market accounts on the local copy in step with mainnet.

Surfpool copies an account from mainnet the first time it is read and then keeps
its own version. Phoenix's mark prices and order books move every slot, so without
this the copy goes stale: the plan program refuses closes on a price older than 25
slots, and the 0.5% close bound finds no liquidity in an old book.

Every TICK seconds this copies the perp asset map, plus the order book and spline
of each symbol in SYMBOLS, from MAINNET_RPC (read-only) into FORK_RPC with
surfnet_setAccount.

  MAINNET_RPC=... FORK_RPC=http://127.0.0.1:8997 SYMBOLS=AVGO,SOL python3 scripts/refresh.py
"""
import json, os, time, urllib.request
import base64

LAB = os.environ.get("FORKLAB_DIR", os.path.expanduser("~/forklab"))
FORK = os.environ.get("FORK_RPC", "http://127.0.0.1:8999")
MAINNET = os.environ.get("MAINNET_RPC", "https://api.mainnet-beta.solana.com")
SYMBOLS = os.environ.get("SYMBOLS", "AVGO,SOL").split(",")
TICK = float(os.environ.get("TICK", "3"))


def rpc(url, method, params):
    req = urllib.request.Request(url, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 {"content-type": "application/json"})
    body = json.load(urllib.request.urlopen(req, timeout=20))
    if "error" in body:
        raise RuntimeError(f"{method}: {body['error']}")
    return body["result"]


def accounts():
    with open(os.path.join(LAB, "exchange.json")) as f:
        ex = json.load(f)
    keys = [ex["keys"]["perpAssetMap"]]
    for m in ex["markets"]:
        if m["symbol"] in SYMBOLS:
            keys += [m["marketPubkey"], m["splinePubkey"]]
    return keys


def copy(keys):
    values = rpc(MAINNET, "getMultipleAccounts", [keys, {"encoding": "base64"}])["value"]
    for key, v in zip(keys, values):
        if v:
            rpc(FORK, "surfnet_setAccount", [key, {"lamports": v["lamports"], "data": base64.b64decode(v["data"][0]).hex(),
                                                   "owner": v["owner"], "executable": False}])
    return sum(1 for v in values if v)


if __name__ == "__main__":
    keys = accounts()
    print(f"refreshing {len(keys)} accounts every {TICK}s from mainnet into {FORK}", flush=True)
    while True:
        try:
            n = copy(keys)
            print(f"{time.strftime('%H:%M:%S')} copied {n}/{len(keys)}", flush=True)
        except Exception as e:
            print(f"{time.strftime('%H:%M:%S')} {e}", flush=True)
        time.sleep(TICK)
