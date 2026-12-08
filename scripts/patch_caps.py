"""Fork only: switch on Phoenix trading permissions for a new play-money trader account.

On mainnet Phoenix approves traders itself; on the local copy nobody does, so this
writes the trader account's capability flags directly with Surfpool's
surfnet_setAccount cheatcode. Never point FORK_RPC at a real cluster: the cheatcode
does not exist there and the call fails.

  python3 scripts/patch_caps.py TRADER_ACCOUNT OWNER [FLAGS]

FLAGS defaults to 0x3e (limit, market, risk-increasing, deposit, withdraw). The HOT
bit (0x1) is left off: Phoenix sets it itself when the deposit adds the trader to
its global trader index.
"""
import base64, json, os, struct, sys, urllib.request

RPC = os.environ.get("FORK_RPC", "http://127.0.0.1:8999")
PHOENIX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"
# TraderHeader (phoenix-rise accounts/src/trader/mod.rs): discriminant u64, sequence
# number (u64, u64), key [32], authority [32], then TraderState: collateral i64, flags u32.
AUTHORITY, FLAGS = 56, 96


def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 {"content-type": "application/json"})
    body = json.load(urllib.request.urlopen(req, timeout=20))
    if "error" in body:
        raise SystemExit(f"{method}: {body['error']}")
    return body["result"]


def b58decode(s):
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    n = 0
    for c in s:
        n = n * 58 + alphabet.index(c)
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return b"\0" * (len(s) - len(s.lstrip("1"))) + raw


def main(trader, owner, flags="0x3e"):
    v = rpc("getAccountInfo", [trader, {"encoding": "base64"}])["value"]
    if not v or v["owner"] != PHOENIX:
        raise SystemExit(f"{trader} is not a Phoenix account on {RPC}")
    data = bytearray(base64.b64decode(v["data"][0]))
    if bytes(data[AUTHORITY:AUTHORITY + 32]) != b58decode(owner):
        raise SystemExit(f"{trader} does not belong to {owner}")
    struct.pack_into("<I", data, FLAGS, int(flags, 0))
    rpc("surfnet_setAccount", [trader, {"lamports": v["lamports"], "data": data.hex(), "owner": v["owner"],
                                        "executable": False}])
    print(f"fork only: trader {trader} capability flags set to {flags}")


if __name__ == "__main__":
    main(*sys.argv[1:])
